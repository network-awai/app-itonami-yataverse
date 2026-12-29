import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { rawCid } from '../src/cid.mts';
import {
  DEFAULT_MAX_CHAIN_DEPTH,
  GIT_MIRROR_MANIFEST_SCHEMA,
  GIT_MIRROR_NEKKO_PROTOCOL,
  GitMirrorError,
  LocalGitMirrorStore,
  defaultNekkoProjection,
  encodeGitMirrorManifest,
  inspectGitRepo,
  packBundleToCarV2,
  syncLocalRepo,
  type GitMirrorManifest,
} from '../src/git-mirror.mts';
import {
  B2CredentialsMissingError,
  DEFAULT_B2_BUCKET,
  DEFAULT_B2_ENDPOINT,
  DEFAULT_B2_PREFIX,
  createSigV4B2Transport,
  resolveB2MirrorCredentials,
  syncRepoToB2,
  uploadSnapshotToB2,
  validateB2Bucket,
  validateB2Endpoint,
  validateB2ObjectKey,
  validateB2Prefix,
  type B2MirrorCredentials,
  type B2ObjectTransport,
} from '../src/git-mirror-b2.mts';
import {
  loadAllowlistFile,
  planDeltaSync,
  type DeltaIndexedRepoState,
} from '../src/git-mirror-delta.mts';
import {
  GIT_MIRROR_DRILL_CANNED_QUERIES,
  buildRestoreDrillOntologySnapshot,
  executeRestoreDrillSql,
  runRestoreDrill,
  selectDeterministicSample,
  validateNekkoBindings,
} from '../src/git-mirror-drill.mts';
import { validateGadInstallPlan } from '../scripts/git-mirror-gad-install.mts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(HERE, '../scripts/git-mirror-sync.mts');
const OPS_DIR = path.resolve(HERE, '../ops/git-mirror');

function git(repoDir: string, args: readonly string[]): string {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY']) {
    delete env[k];
  }
  return execFileSync('git', ['-C', repoDir, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], {
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function initScratchRepo(root: string, name: string, content: string): string {
  const repoDir = path.join(root, name);
  fs.mkdirSync(repoDir, { recursive: true });
  git(repoDir, ['init', '-b', 'main']);
  fs.writeFileSync(path.join(repoDir, 'README.md'), content, 'utf8');
  git(repoDir, ['add', 'README.md']);
  git(repoDir, ['commit', '-m', 'initial commit']);
  return repoDir;
}

function makeSyntheticCreds(): B2MirrorCredentials {
  return {
    endpoint: DEFAULT_B2_ENDPOINT,
    region: 'us-west-004',
    bucket: DEFAULT_B2_BUCKET,
    prefix: DEFAULT_B2_PREFIX,
    keyId: 'SYNTHETIC_KEY_ID_DO_NOT_USE',
    secret: 'SYNTHETIC_SECRET_DO_NOT_USE',
    source: 'synthetic-test',
  };
}

interface MockS3Options {
  readonly return501OnConditional?: boolean;
  readonly force412OnPut?: boolean;
  readonly corruptCarReadback?: boolean;
  readonly corruptManifestReadback?: boolean;
}

function createMockB2Fetch(opts: MockS3Options = {}) {
  const objects = new Map<string, { bytes: Uint8Array; etag: string }>();
  const trace: { method: string; key: string; auth: string; amzDate: string; contentSha: string; ifNoneMatch: string | null; ifMatch: string | null }[] = [];
  let seq = 0;

  const extractKey = (urlStr: string): string => {
    const u = new URL(urlStr);
    const prefix = `/${DEFAULT_B2_BUCKET}/${DEFAULT_B2_PREFIX}`;
    assert.equal(u.pathname.startsWith(prefix), true, `unexpected B2 URL path: ${u.pathname}`);
    return u.pathname.slice(prefix.length);
  };

  const fetchFn = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const hdrs = new Headers(init?.headers);
    const key = extractKey(urlStr);
    const auth = hdrs.get('authorization') ?? '';
    const amzDate = hdrs.get('x-amz-date') ?? '';
    const contentSha = hdrs.get('x-amz-content-sha256') ?? '';
    const ifNoneMatch = hdrs.get('if-none-match');
    const ifMatch = hdrs.get('if-match');

    assert.match(auth, /^AWS4-HMAC-SHA256 /);
    assert.match(amzDate, /^\d{8}T\d{6}Z$/);
    assert.match(contentSha, /^[0-9a-f]{64}$/);
    trace.push({ method, key, auth, amzDate, contentSha, ifNoneMatch, ifMatch });

    if (method === 'HEAD') {
      const rec = objects.get(key);
      if (!rec) return new Response(null, { status: 404 });
      return new Response(null, {
        status: 200,
        headers: {
          'content-length': String(rec.bytes.length),
          etag: rec.etag,
        },
      });
    }
    if (method === 'GET') {
      const rec = objects.get(key);
      if (!rec) return new Response(null, { status: 404 });
      let out = rec.bytes.slice();
      if (opts.corruptCarReadback && key.startsWith('cars/')) {
        out[out.length - 1] ^= 0xff;
      }
      if (opts.corruptManifestReadback && key.startsWith('manifests/')) {
        out[Math.floor(out.length / 2)] ^= 0x01;
      }
      return new Response(out, {
        status: 200,
        headers: {
          'content-length': String(out.length),
          etag: rec.etag,
        },
      });
    }
    if (method === 'PUT') {
      if (opts.force412OnPut && key === 'index/latest.json') {
        return new Response(null, { status: 412 });
      }
      if (opts.return501OnConditional && (ifNoneMatch !== null || ifMatch !== null)) {
        return new Response(null, { status: 501 });
      }
      if (ifNoneMatch === '*' && objects.has(key)) {
        return new Response(null, { status: 412 });
      }
      if (ifMatch !== null && objects.get(key)?.etag !== ifMatch) {
        return new Response(null, { status: 412 });
      }
      const rawBody = init?.body;
      const bodyBytes: Uint8Array = rawBody instanceof Uint8Array
        ? new Uint8Array(rawBody)
        : rawBody instanceof ArrayBuffer
          ? new Uint8Array(rawBody.slice(0))
          : new Uint8Array(0);
      seq += 1;
      const etag = `"etag-${seq}"`;
      objects.set(key, { bytes: bodyBytes, etag });
      return new Response(null, { status: 200, headers: { etag } });
    }
    return new Response(null, { status: 405 });
  }) as typeof fetch;

  return { fetchFn, objects, trace };
}

function makeFixtureSnapshot(repoFullName = 'network-awai/sample-repo') {
  const packed = packBundleToCarV2(new TextEncoder().encode('synthetic-git-bundle-bytes-v1'));
  const headSha = '1'.repeat(40);
  const refsDigest = '2'.repeat(64);
  const manifest: GitMirrorManifest = {
    schema: GIT_MIRROR_MANIFEST_SCHEMA,
    repoFullName,
    org: repoFullName.split('/')[0].toLowerCase(),
    sourceOfTruth: 'github',
    bundleKind: 'full',
    parentManifestCid: null,
    headSha,
    defaultBranch: 'main',
    refsDigest,
    baseRefs: [],
    bundleSha256: packed.bundleSha256,
    bundleBytes: packed.bundleBytes,
    carCid: packed.carCid,
    b2BackedOnly: true,
    r2Used: false,
    piiExcluded: true,
    recordedAt: '2026-12-29T00:00:00.000Z',
    optionalNekkoProjection: defaultNekkoProjection(),
  };
  const encodedManifest = encodeGitMirrorManifest(manifest);
  return { packed, manifest: encodedManifest.manifest, manifestCid: encodedManifest.cid, manifestBytes: encodedManifest.bytes };
}

function runCliSubprocess(args: readonly string[]): { status: number; json: Record<string, unknown>; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [CLI_PATH, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    status: res.status ?? 1,
    json: JSON.parse(res.stdout) as Record<string, unknown>,
    stdout: res.stdout,
    stderr: res.stderr,
  };
}

// ── 1. Slice 2A: B2 SigV4 Transport, Guards, Ordering & CAS ──────────────────

test('B2 transport enforces exact upload ordering, SigV4 headers, and idempotent skip', async () => {
  const creds = makeSyntheticCreds();
  const mock = createMockB2Fetch();
  const transport = createSigV4B2Transport(creds, { fetchFn: mock.fetchFn, now: () => new Date('2026-12-29T00:00:00.000Z') });
  const fx = makeFixtureSnapshot();

  assert.equal('deleteObject' in transport, false);

  const res = await uploadSnapshotToB2(transport, {
    carCid: fx.packed.carCid,
    carBytes: fx.packed.carBytes,
    manifestCid: fx.manifestCid,
    manifestBytes: fx.manifestBytes,
    manifest: fx.manifest,
    chainDepth: 1,
    lastRefNames: ['refs/heads/main'],
    pushedAt: '2026-12-29T00:00:00.000Z',
    updatedAt: '2026-12-29T00:00:00.000Z',
  });

  assert.equal(res.carStatus, 'uploaded');
  assert.equal(res.manifestStatus, 'uploaded');
  assert.equal(res.casMode, 'conditional-etag');
  assert.equal(res.prevIndexCid, null);
  assert.equal(res.sequence, 1);
  assert.equal(res.readbackVerified, true);

  const sequence = mock.trace.map((t) => `${t.method} ${t.key.split('/')[0] === 'index' && t.key.endsWith('latest.json') ? 'latest' : t.key.split('/')[0]}`);
  assert.deepEqual(sequence, [
    'HEAD cars',
    'PUT cars',
    'HEAD cars',
    'GET cars',
    'HEAD manifests',
    'PUT manifests',
    'HEAD manifests',
    'GET manifests',
    'GET latest',
    'HEAD index',
    'PUT index',
    'HEAD index',
    'GET index',
    'PUT latest',
    'GET latest',
  ]);

  // Re-uploading the exact same CARv2 and manifest skips duplicate PUTs.
  mock.trace.length = 0;
  const res2 = await uploadSnapshotToB2(transport, {
    carCid: fx.packed.carCid,
    carBytes: fx.packed.carBytes,
    manifestCid: fx.manifestCid,
    manifestBytes: fx.manifestBytes,
    manifest: fx.manifest,
    chainDepth: 1,
    lastRefNames: ['refs/heads/main'],
    pushedAt: '2026-12-29T00:00:00.000Z',
    updatedAt: '2026-12-29T00:01:00.000Z',
  });
  assert.equal(res2.carStatus, 'skipped-existing');
  assert.equal(res2.manifestStatus, 'skipped-existing');
  assert.equal(res2.prevIndexCid, res.indexCid);
  assert.equal(res2.sequence, 2);
  assert.equal(
    mock.trace.some((t) => t.method === 'PUT' && (t.key.startsWith('cars/') || t.key.startsWith('manifests/'))),
    false,
  );
});

test('B2 transport aborts fail-closed when CARv2 or manifest readback hash mismatches', async () => {
  const fx = makeFixtureSnapshot();

  // CARv2 mismatch -> manifest and index MUST NOT be uploaded.
  const badCarMock = createMockB2Fetch({ corruptCarReadback: true });
  const badCarTransport = createSigV4B2Transport(makeSyntheticCreds(), { fetchFn: badCarMock.fetchFn });
  await assert.rejects(
    () =>
      uploadSnapshotToB2(badCarTransport, {
        carCid: fx.packed.carCid,
        carBytes: fx.packed.carBytes,
        manifestCid: fx.manifestCid,
        manifestBytes: fx.manifestBytes,
        manifest: fx.manifest,
        chainDepth: 1,
        lastRefNames: ['refs/heads/main'],
      }),
    (err: unknown) => err instanceof GitMirrorError && err.code === 'b2-readback-cid-mismatch',
  );
  assert.equal(
    badCarMock.trace.some((t) => t.method === 'PUT' && (t.key.startsWith('manifests/') || t.key.startsWith('index/'))),
    false,
  );

  // Manifest mismatch -> index MUST NOT be uploaded.
  const badManMock = createMockB2Fetch({ corruptManifestReadback: true });
  const badManTransport = createSigV4B2Transport(makeSyntheticCreds(), { fetchFn: badManMock.fetchFn });
  await assert.rejects(
    () =>
      uploadSnapshotToB2(badManTransport, {
        carCid: fx.packed.carCid,
        carBytes: fx.packed.carBytes,
        manifestCid: fx.manifestCid,
        manifestBytes: fx.manifestBytes,
        manifest: fx.manifest,
        chainDepth: 1,
        lastRefNames: ['refs/heads/main'],
      }),
    (err: unknown) => err instanceof GitMirrorError && err.code === 'b2-readback-cid-mismatch',
  );
  assert.equal(
    badManMock.trace.some((t) => t.method === 'PUT' && t.key.startsWith('index/')),
    false,
  );
});

test('B2 guards reject non-HTTPS, SSRF, custom ports, gftd, R2, wrong bucket, and prefix escape', () => {
  const badEndpoints = [
    'http://s3.us-west-004.backblazeb2.com',
    'https://127.0.0.1',
    'https://169.254.169.254',
    'https://10.0.0.1',
    'https://localhost',
    'https://[::1]',
    'https://s3.us-west-004.backblazeb2.com:8788',
    'https://s3.gftd.backblazeb2.com',
    'https://4da88288dc30d9ee257f319d3c33ecf0.r2.cloudflarestorage.com',
    'https://user:pass@s3.us-west-004.backblazeb2.com',
  ];
  for (const ep of badEndpoints) {
    assert.throws(() => validateB2Endpoint(ep), (err: unknown) => err instanceof GitMirrorError, `expected reject for ${ep}`);
  }
  assert.equal(validateB2Endpoint(DEFAULT_B2_ENDPOINT).region, 'us-west-004');
  assert.equal(validateB2Bucket('yataverse-blocks'), 'yataverse-blocks');
  assert.throws(() => validateB2Bucket('other-bucket'), (err: unknown) => err instanceof GitMirrorError && err.code === 'b2-bucket-not-allowed');
  assert.throws(() => validateB2Prefix('ipld/other/'), (err: unknown) => err instanceof GitMirrorError && err.code === 'b2-key-outside-prefix');
  assert.throws(() => validateB2Prefix('../ipld/git-mirror/'), (err: unknown) => err instanceof GitMirrorError && err.code === 'b2-prefix-invalid');

  for (const badKey of ['../secret', 'cars/../../etc/passwd', '%2e%2e/x', '/leading-slash', 'cars//double']) {
    assert.throws(() => validateB2ObjectKey(DEFAULT_B2_PREFIX, badKey), (err: unknown) => err instanceof GitMirrorError, `expected reject for key ${badKey}`);
  }
});

test('missing B2 credentials fail closed without leaking env secret values', () => {
  const decoySecret = 'SUPER_SECRET_DECOY_VALUE_DO_NOT_LEAK_99182';
  let caught: unknown = null;
  try {
    resolveB2MirrorCredentials({
      env: {
        YATAVERSE_GIT_MIRROR_B2_KEY_ID: decoySecret,
        // Intentionally omit app key.
      },
      allowDefaultConfigFile: false,
    });
  } catch (err) {
    caught = err;
  }
  if (!(caught instanceof B2CredentialsMissingError)) {
    throw new Error(`expected B2CredentialsMissingError, got ${String(caught)}`);
  }
  assert.equal(caught.code, 'b2-credentials-missing');
  assert.equal((caught.message + (caught.stack ?? '')).includes(decoySecret), false);
});

test('B2 HTTP 501 conditional PutObject falls back to check-then-write; 412 fails closed', async () => {
  const fx = makeFixtureSnapshot();

  const mock501 = createMockB2Fetch({ return501OnConditional: true });
  const transport501 = createSigV4B2Transport(makeSyntheticCreds(), { fetchFn: mock501.fetchFn });
  const res501 = await uploadSnapshotToB2(transport501, {
    carCid: fx.packed.carCid,
    carBytes: fx.packed.carBytes,
    manifestCid: fx.manifestCid,
    manifestBytes: fx.manifestBytes,
    manifest: fx.manifest,
    chainDepth: 1,
    lastRefNames: ['refs/heads/main'],
    updatedAt: '2026-12-29T00:00:00.000Z',
  });
  assert.equal(res501.casMode, 'b2-501-check-then-write');
  assert.equal(res501.readbackVerified, true);

  const mock412 = createMockB2Fetch({ force412OnPut: true });
  const transport412 = createSigV4B2Transport(makeSyntheticCreds(), { fetchFn: mock412.fetchFn });
  await assert.rejects(
    () =>
      uploadSnapshotToB2(transport412, {
        carCid: fx.packed.carCid,
        carBytes: fx.packed.carBytes,
        manifestCid: fx.manifestCid,
        manifestBytes: fx.manifestBytes,
        manifest: fx.manifest,
        chainDepth: 1,
        lastRefNames: ['refs/heads/main'],
      }),
    (err: unknown) => err instanceof GitMirrorError && err.code === 'b2-cas-conflict',
  );
});

// ── 2. Slice 2B: Delta Planner & Allowlist ───────────────────────────────────

test('delta planner skips unchanged, queues updates, caps batch, stops at rate-limit floor, and enforces maxChainDepth', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'git-mirror-delta-'));
  try {
    const indexed: Record<string, DeltaIndexedRepoState> = {
      'network-awai/unchanged': {
        repoFullName: 'network-awai/unchanged',
        pushedAt: '2026-12-28T10:00:00.000Z',
        refsDigest: 'a'.repeat(64),
        defaultBranch: 'main',
        chainDepth: 2,
        latestManifestCid: rawCid(new Uint8Array([1])),
      },
      'network-awai/advanced': {
        repoFullName: 'network-awai/advanced',
        pushedAt: '2026-12-28T10:00:00.000Z',
        refsDigest: 'b'.repeat(64),
        defaultBranch: 'main',
        chainDepth: 3,
        latestManifestCid: rawCid(new Uint8Array([2])),
      },
      'network-awai/depth-capped': {
        repoFullName: 'network-awai/depth-capped',
        pushedAt: '2026-12-28T10:00:00.000Z',
        refsDigest: 'c'.repeat(64),
        defaultBranch: 'main',
        chainDepth: DEFAULT_MAX_CHAIN_DEPTH,
        latestManifestCid: rawCid(new Uint8Array([3])),
      },
    };

    const repos = [
      { full_name: 'network-awai/unchanged', pushed_at: '2026-12-28T10:00:00.000Z', default_branch: 'main', refsDigest: 'a'.repeat(64), size: 10 },
      { full_name: 'network-awai/advanced', pushed_at: '2026-12-29T00:00:00.000Z', default_branch: 'main', size: 20 },
      { full_name: 'network-awai/depth-capped', pushed_at: '2026-12-29T01:00:00.000Z', default_branch: 'main', size: 30 },
      { full_name: 'network-awai/new-one', pushed_at: '2026-12-29T02:00:00.000Z', default_branch: 'main', size: 40 },
      { full_name: 'cloud-itonami/new-two', pushed_at: '2026-12-29T03:00:00.000Z', default_branch: 'main', size: 50 },
    ];

    const plan = planDeltaSync({
      repos,
      indexedRepos: indexed,
      maxRepos: 3,
      maxChainDepth: DEFAULT_MAX_CHAIN_DEPTH,
      rateLimit: { limit: 5000, remaining: 502, resetEpochSeconds: null },
      rateLimitFloor: 500,
      observedAt: '2026-12-29T04:00:00.000Z',
    });

    assert.equal(plan.summary.unchangedSkipped, 1);
    assert.equal(plan.summary.selectedForSync, 2);
    assert.equal(plan.stoppedByRateLimit, true);
    assert.equal(plan.summary.deferredRateLimit, 2);
    assert.equal(plan.summary.deferredBatchLimit, 0);

    const batchCap = planDeltaSync({
      repos,
      indexedRepos: indexed,
      maxRepos: 2,
      maxChainDepth: DEFAULT_MAX_CHAIN_DEPTH,
      rateLimit: { limit: 5000, remaining: 4000, resetEpochSeconds: null },
      rateLimitFloor: 500,
      observedAt: '2026-12-29T04:00:00.000Z',
    });
    assert.equal(batchCap.summary.selectedForSync, 2);
    assert.equal(batchCap.stoppedByRateLimit, false);
    assert.equal(batchCap.summary.deferredBatchLimit, 2);
    assert.equal(batchCap.summary.deferredRateLimit, 0);

    const depthCheck = planDeltaSync({
      repos: [{ full_name: 'network-awai/depth-capped', pushed_at: '2026-12-29T01:00:00.000Z', default_branch: 'main', size: 30 }],
      indexedRepos: indexed,
      maxRepos: 5,
      maxChainDepth: DEFAULT_MAX_CHAIN_DEPTH,
      rateLimit: { limit: 5000, remaining: 4000, resetEpochSeconds: null },
    });
    assert.equal(depthCheck.selected[0].expectedBundleKind, 'full');
    assert.equal(depthCheck.selected[0].reason, 'max-chain-depth-reached');

    const canary = planDeltaSync({
      repos,
      indexedRepos: indexed,
      allowlistRepos: ['network-awai/advanced'],
      maxRepos: 10,
      rateLimit: { limit: 5000, remaining: 4000, resetEpochSeconds: null },
    });
    assert.deepEqual(canary.selected.map((d) => d.repoFullName), ['network-awai/advanced']);
    assert.equal(canary.summary.allowlistSkipped, 4);

    // Allowlist file loader rejects forbidden repos fail-closed.
    const badAllow = path.join(tmp, 'bad-allowlist.txt');
    fs.writeFileSync(badAllow, '# comment\nnetwork-awai/ok\nkotoba-lang/hikari-baito-ludo\n', 'utf8');
    assert.throws(
      () => loadAllowlistFile(badAllow, ['kotoba-lang']),
      (err: unknown) => err instanceof GitMirrorError && err.code === 'scope-denied-repo',
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ── 3. Slice 2C: Restore Drill E2E & Ontology SQL ────────────────────────────

test('restore drill E2E passes on local + mocked B2 chains and records tampered archive failure in SQL', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'git-mirror-drill-'));
  try {
    const repoDir = initScratchRepo(tmp, 'repo', 'drill v1\n');
    const storeDir = path.join(tmp, 'store');
    const repoFullName = 'network-awai/drill-e2e';

    const s1 = syncLocalRepo({ repoPath: repoDir, repoFullName, storeDir, execute: true, recordedAt: '2026-12-28T00:00:00.000Z' });
    fs.writeFileSync(path.join(repoDir, 'README.md'), 'drill v2\n', 'utf8');
    git(repoDir, ['add', 'README.md']);
    git(repoDir, ['commit', '-m', 'second commit']);
    const s2 = syncLocalRepo({ repoPath: repoDir, repoFullName, storeDir, execute: true, recordedAt: '2026-12-29T00:00:00.000Z' });
    assert.equal(s1.action, 'full');
    assert.equal(s2.action, 'incremental');

    const tipState = inspectGitRepo(repoDir);

    // Deterministic sampling returns identical order for same seed.
    const names = ['network-awai/a', 'network-awai/b', 'network-awai/c', 'cloud-itonami/d', 'cloud-itonami/e'];
    assert.deepEqual(selectDeterministicSample(names, 'seed-42', 3), selectDeterministicSample(names, 'seed-42', 3));

    // Local drill PASS.
    const localDrill = await runRestoreDrill({
      source: { kind: 'local', storeDir },
      seed: 'seed-42',
      sampleSize: 1,
      drilledAt: '2026-12-29T02:00:00.000Z',
    });
    assert.equal(localDrill.ok, true);
    assert.equal(localDrill.summary.passed, 1);
    assert.equal(localDrill.drills[0].chainLength, 2);
    assert.equal(localDrill.drills[0].fsckVerified, true);
    assert.equal(localDrill.drills[0].headSha, tipState.headSha);
    assert.equal(localDrill.drills[0].refsDigest, tipState.refsDigest);

    // Mocked B2 E2E (syncRepoToB2 full + incremental -> restore drill from B2).
    const mock = createMockB2Fetch();
    const b2Transport: B2ObjectTransport = createSigV4B2Transport(makeSyntheticCreds(), { fetchFn: mock.fetchFn });
    const repoB2Dir = initScratchRepo(tmp, 'repo-b2', 'b2 v1\n');
    await syncRepoToB2({
      repoFullName: 'cloud-itonami/b2-drill',
      repoPath: repoB2Dir,
      execute: true,
      transport: b2Transport,
      recordedAt: '2026-12-28T00:00:00.000Z',
    });
    fs.writeFileSync(path.join(repoB2Dir, 'README.md'), 'b2 v2\n', 'utf8');
    git(repoB2Dir, ['add', 'README.md']);
    git(repoB2Dir, ['commit', '-m', 'b2 second']);
    await syncRepoToB2({
      repoFullName: 'cloud-itonami/b2-drill',
      repoPath: repoB2Dir,
      execute: true,
      transport: b2Transport,
      recordedAt: '2026-12-29T00:00:00.000Z',
    });
    const b2TipState = inspectGitRepo(repoB2Dir);

    const b2Drill = await runRestoreDrill({
      source: { kind: 'b2', transport: b2Transport },
      seed: 'seed-b2',
      sampleSize: 1,
      drilledAt: '2026-12-29T03:00:00.000Z',
    });
    assert.equal(b2Drill.ok, true);
    assert.equal(b2Drill.drills[0].chainLength, 2);
    assert.equal(b2Drill.drills[0].headSha, b2TipState.headSha);
    assert.equal(b2Drill.drills[0].refsDigest, b2TipState.refsDigest);

    // Tamper 1 byte in local store CARv2 -> drill fails closed and records failure row.
    const localStore = new LocalGitMirrorStore(storeDir);
    const carPath = localStore.carPath(s2.carCid!);
    const orig = fs.readFileSync(carPath);
    const tampered = Buffer.from(orig);
    tampered[tampered.length - 1] ^= 0xff;
    fs.writeFileSync(carPath, tampered);

    const failedDrill = await runRestoreDrill({
      source: { kind: 'local', storeDir },
      seed: 'seed-fail',
      sampleSize: 1,
      drilledAt: '2026-12-29T04:00:00.000Z',
    });
    assert.equal(failedDrill.ok, false);
    assert.equal(failedDrill.summary.failed, 1);
    assert.equal(failedDrill.drills[0].passed, false);
    assert.equal(failedDrill.drills[0].failureCode, 'car-cid-mismatch');
    assert.deepEqual(failedDrill.summary.failedCids, [s2.carCid]);

    // Ontology SQL over combined drill rows.
    const snap = buildRestoreDrillOntologySnapshot([...localDrill.drills, ...b2Drill.drills, ...failedDrill.drills]);
    const summarySql = executeRestoreDrillSql(snap.snapshot, GIT_MIRROR_DRILL_CANNED_QUERIES.drillSummary);
    assert.equal(summarySql.rows[0].totalDrills, 3);
    assert.equal(summarySql.rows[0].passedDrills, 2);
    assert.equal(summarySql.rows[0].failedDrills, 1);
    assert.equal(summarySql.rows[0].oldestVerifiedDrill, '2026-12-29T02:00:00.000Z');

    const failedSql = executeRestoreDrillSql(snap.snapshot, GIT_MIRROR_DRILL_CANNED_QUERIES.failedCids);
    assert.equal(failedSql.rowCount, 1);
    assert.equal(failedSql.rows[0].carCid, s2.carCid);
    assert.equal(failedSql.rows[0].failureCode, 'car-cid-mismatch');

    const allSql = executeRestoreDrillSql(snap.snapshot, GIT_MIRROR_DRILL_CANNED_QUERIES.allDrills);
    assert.equal(allSql.rowCount, 3);

    assert.throws(() => executeRestoreDrillSql(snap.snapshot, 'DROP TABLE git_mirror_restore_drills'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ── 4. Slice 2C: Nekko Projection Contract Validator ─────────────────────────

test('nekko projection validator accepts valid unmapped/mapped CIDv1 and rejects invalid or Radicle IDs', () => {
  const validRid = rawCid(new TextEncoder().encode('nekko-genesis-block'));
  const validSigref = rawCid(new TextEncoder().encode('nekko-sigref-event'));

  const ok = validateNekkoBindings({
    'network-awai/unmapped-repo': {
      protocol: GIT_MIRROR_NEKKO_PROTOCOL,
      rid: null,
      ridStatus: 'unmapped',
      sigrefCid: null,
    },
    'cloud-itonami/mapped-repo': {
      protocol: GIT_MIRROR_NEKKO_PROTOCOL,
      rid: validRid,
      ridStatus: 'mapped',
      sigrefCid: validSigref,
    },
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.nekkoRidDistinctFromRadicle, true);
  assert.deepEqual(ok.counts, { total: 2, mapped: 1, unmapped: 1 });

  // Invalid CIDv1 rejected.
  assert.throws(
    () =>
      validateNekkoBindings({
        'network-awai/bad-cid': { protocol: GIT_MIRROR_NEKKO_PROTOCOL, rid: 'not-a-cid', ridStatus: 'mapped', sigrefCid: null },
      }),
    (err: unknown) => err instanceof GitMirrorError && err.code === 'nekko-invalid-cid',
  );

  // Radicle rad:z... rejected explicitly.
  assert.throws(
    () =>
      validateNekkoBindings({
        'network-awai/radicle-id': { protocol: GIT_MIRROR_NEKKO_PROTOCOL, rid: 'rad:z3gqcJUoA1n9HaHKufZS5FCSGazv5', ridStatus: 'mapped', sigrefCid: null },
      }),
    (err: unknown) => err instanceof GitMirrorError && err.code === 'nekko-radicle-rid-mismatch',
  );

  // ridStatus consistency enforced.
  assert.throws(
    () =>
      validateNekkoBindings({
        'network-awai/inconsistent-1': { protocol: GIT_MIRROR_NEKKO_PROTOCOL, rid: null, ridStatus: 'mapped', sigrefCid: null },
      }),
    (err: unknown) => err instanceof GitMirrorError && err.code === 'nekko-invalid-cid',
  );
  assert.throws(
    () =>
      validateNekkoBindings({
        'network-awai/inconsistent-2': { protocol: GIT_MIRROR_NEKKO_PROTOCOL, rid: validRid, ridStatus: 'unmapped', sigrefCid: null },
      }),
    (err: unknown) => err instanceof GitMirrorError && err.code === 'nekko-status-mismatch',
  );
  assert.throws(
    () =>
      validateNekkoBindings({
        'network-awai/inconsistent-3': { protocol: GIT_MIRROR_NEKKO_PROTOCOL, rid: null, ridStatus: 'unmapped', sigrefCid: validSigref },
      }),
    (err: unknown) => err instanceof GitMirrorError && err.code === 'nekko-status-mismatch',
  );

  // Unknown field and disallowed org rejected.
  assert.throws(
    () =>
      validateNekkoBindings({
        'network-awai/extra': { protocol: GIT_MIRROR_NEKKO_PROTOCOL, rid: null, ridStatus: 'unmapped', sigrefCid: null, extra: true },
      }),
    (err: unknown) => err instanceof GitMirrorError && err.code === 'nekko-unknown-field',
  );
  assert.throws(
    () =>
      validateNekkoBindings(
        {
          'kotoba-lang/hikari-baito-ludo': { protocol: GIT_MIRROR_NEKKO_PROTOCOL, rid: null, ridStatus: 'unmapped', sigrefCid: null },
        },
        { optInOrgs: ['kotoba-lang'] },
      ),
    (err: unknown) => err instanceof GitMirrorError && err.code === 'scope-denied-repo',
  );
});

// ── 5. Slice 2B: gad Systemd Installer & CLI Subcommands ─────────────────────

test('git-mirror-gad-install validates checked-in templates with zero .sh/.mjs and zero secrets', () => {
  const res = validateGadInstallPlan({ checkTemplates: true, templatesDir: OPS_DIR });
  assert.equal(res.ok, true);
  assert.equal(res.mode, 'validate-only');
  assert.equal(res.zeroShellOrMjs, true);
  assert.equal(res.zeroEmbeddedSecrets, true);
  assert.equal(res.templatesMatched, true);
  assert.doesNotMatch(res.serviceUnit + res.timerUnit, /\.(?:sh|mjs)\b/i);

  assert.throws(
    () => validateGadInstallPlan({ scratchDir: '/' }),
    (err: unknown) => err instanceof GitMirrorError && err.code === 'gad-unsafe-path',
  );
  assert.throws(
    () => validateGadInstallPlan({ scratchDir: '/Users/dev/tmp' }),
    (err: unknown) => err instanceof GitMirrorError && err.code === 'gad-macos-path-forbidden',
  );
});

test('CLI Slice 2 subcommands: sync-b2 validate-only default, missing target rejected, restore-drill, nekko-bind', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'git-mirror-slice2-cli-'));
  try {
    // sync-b2 defaults to validate-only
    const dry = runCliSubprocess(['sync-b2', '--repo', 'network-awai/app-reviewer', '--format', 'json']);
    assert.equal(dry.status, 0);
    assert.equal(dry.json.mode, 'validate-only');
    assert.equal(dry.json.bytesUploaded, 0);

    // sync-b2 validate-only rejects SSRF endpoints fail-closed
    const ssrf = runCliSubprocess(['sync-b2', '--repo', 'network-awai/app-reviewer', '--endpoint', 'https://127.0.0.1', '--format', 'json']);
    assert.equal(ssrf.status, 1);
    assert.equal(ssrf.json.code, 'b2-ssrf-host-rejected');

    // sync-b2 --execute without target fails closed
    const noTarget = runCliSubprocess(['sync-b2', '--execute', '--format', 'json']);
    assert.equal(noTarget.status, 1);
    assert.equal(noTarget.json.code, 'sync-b2-target-required');

    // nekko-bind inline unmapped passes
    const nb = runCliSubprocess(['nekko-bind', '--repo', 'network-awai/app-reviewer', '--rid-status', 'unmapped', '--format', 'json']);
    assert.equal(nb.status, 0);
    assert.equal(nb.json.ok, true);
    assert.equal(nb.json.nekkoRidDistinctFromRadicle, true);

    // restore-drill CLI against local store
    const repoDir = initScratchRepo(tmp, 'cli-drill', 'cli drill v1\n');
    const storeDir = path.join(tmp, 'store');
    syncLocalRepo({ repoPath: repoDir, repoFullName: 'network-awai/cli-drill', storeDir, execute: true, recordedAt: '2026-12-29T00:00:00.000Z' });
    const drill = runCliSubprocess(['restore-drill', '--store-dir', storeDir, '--seed', 'cli-seed', '--sample-size', '1', '--format', 'json']);
    assert.equal(drill.status, 0);
    assert.equal(drill.json.ok, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
