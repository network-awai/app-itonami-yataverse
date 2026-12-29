import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  GIT_MIRROR_CANNED_QUERIES,
  GIT_MIRROR_MANIFEST_SCHEMA,
  GIT_MIRROR_NEKKO_PROTOCOL,
  GitMirrorError,
  LocalGitMirrorStore,
  buildGitMirrorOntologySnapshot,
  collectGitHubOrgInventory,
  executeGitMirrorSql,
  inspectGitRepo,
  packBundleToCarV2,
  restoreMirrorRepo,
  staleReposQuery,
  syncLocalRepo,
  unpackAndVerifyBundleFromCarV2,
  validateMirrorScope,
  verifyMirrorRepo,
} from '../src/git-mirror.mts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(HERE, '../scripts/git-mirror-sync.mts');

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

function initScratchRepo(root: string, name: string, fileContent: string): string {
  const repoDir = path.join(root, name);
  fs.mkdirSync(repoDir, { recursive: true });
  git(repoDir, ['init', '-b', 'main']);
  fs.writeFileSync(path.join(repoDir, 'README.md'), fileContent, 'utf8');
  git(repoDir, ['add', 'README.md']);
  git(repoDir, ['commit', '-m', 'initial commit']);
  return repoDir;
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

test('scope validator enforces owned-org allowlist, exclusions, SSRF and secret-free URLs', () => {
  assert.equal(validateMirrorScope({ repoFullName: 'network-awai/app-itonami-yataverse' }).ok, true);
  assert.equal(validateMirrorScope({ repoFullName: 'cloud-itonami/itonami' }).ok, true);
  assert.equal(
    validateMirrorScope({
      repoFullName: 'network-awai/app-itonami-yataverse',
      cloneUrl: 'https://github.com/network-awai/app-itonami-yataverse.git',
    }).ok,
    true,
  );

  // Opt-in owned orgs rejected by default, accepted with explicit optInOrgs.
  assert.equal(validateMirrorScope({ repoFullName: 'kotoba-lang/kotoba' }).ok, false);
  assert.equal(validateMirrorScope({ repoFullName: 'kotoba-lang/kotoba', optInOrgs: ['kotoba-lang'] }).ok, true);
  assert.equal(validateMirrorScope({ repoFullName: 'com-junkawasaki/west-manifest' }).ok, false);
  assert.equal(validateMirrorScope({ repoFullName: 'com-junkawasaki/west-manifest', optInOrgs: ['com-junkawasaki'] }).ok, true);

  // Explicitly excluded repo stays rejected even with optInOrgs.
  const ludo = validateMirrorScope({ repoFullName: 'kotoba-lang/hikari-baito-ludo', optInOrgs: ['kotoba-lang'] });
  assert.equal(ludo.ok, false);
  if (!ludo.ok) assert.equal(ludo.code, 'scope-denied-repo');

  // External orgs, GFTD, and mithril rejected fail-closed.
  for (const badRepo of ['octocat/hello-world', 'gftd/app', 'gftdcojp/repo', 'mithril/core', 'MITHRIL2/service', 'network-awai/gftd-mirror']) {
    const r = validateMirrorScope({ repoFullName: badRepo, optInOrgs: ['kotoba-lang', 'com-junkawasaki'] });
    assert.equal(r.ok, false, `expected reject for ${badRepo}`);
  }
  assert.equal(validateMirrorScope({ repoFullName: 'octocat/hello-world', optInOrgs: ['octocat'] }).ok, false);

  // Non-HTTPS, SSRF, port 8788, *.gftd.*, and credential-bearing URLs rejected.
  const syntheticClassicPrefix = ['gh', 'p_'].join('');
  const syntheticFinePrefix = ['github', '_pat_'].join('');
  const badUrls = [
    'http://github.com/network-awai/repo.git',
    'https://127.0.0.1/network-awai/repo.git',
    'https://169.254.169.254/latest/meta-data',
    'https://localhost:8788/network-awai/repo.git',
    'https://api.gftd.example/network-awai/repo.git',
    'https://github.com:8788/network-awai/repo.git',
    'https://user:pass@github.com/network-awai/repo.git',
    `https://${syntheticClassicPrefix}1234567890abcdefghij@github.com/network-awai/repo.git`,
    `https://github.com/network-awai/repo.git?token=${syntheticFinePrefix}abc`,
    'https://github.com/cloud-itonami/other-repo.git',
  ];
  for (const cloneUrl of badUrls) {
    const r = validateMirrorScope({ repoFullName: 'network-awai/repo', cloneUrl });
    assert.equal(r.ok, false, `expected reject for URL ${cloneUrl}`);
  }
});

test('E2E full -> incremental -> skip -> force-push fallback -> maxChainDepth fallback', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'git-mirror-e2e-'));
  try {
    const repoDir = initScratchRepo(tmp, 'src', 'hello v1\n');
    const storeDir = path.join(tmp, 'store');
    const repoFullName = 'network-awai/scratch-mirror';

    // 1. Initial full sync
    const s1 = syncLocalRepo({
      repoPath: repoDir,
      repoFullName,
      storeDir,
      execute: true,
      maxChainDepth: 3,
      recordedAt: '2026-12-28T00:00:00.000Z',
    });
    assert.equal(s1.action, 'full');
    assert.equal(s1.manifest?.schema, GIT_MIRROR_MANIFEST_SCHEMA);
    assert.equal(s1.manifest?.sourceOfTruth, 'github');
    assert.equal(s1.manifest?.b2BackedOnly, true);
    assert.equal(s1.manifest?.r2Used, false);
    assert.equal(s1.manifest?.piiExcluded, true);
    assert.equal(s1.manifest?.parentManifestCid, null);
    assert.deepEqual(s1.manifest?.baseRefs, []);
    assert.equal(s1.manifest?.optionalNekkoProjection.protocol, GIT_MIRROR_NEKKO_PROTOCOL);
    assert.equal(s1.manifest?.optionalNekkoProjection.ridStatus, 'unmapped');
    assert.equal(s1.manifest?.optionalNekkoProjection.rid, null);
    assert.ok(s1.bytesWritten > 0);

    const v1 = verifyMirrorRepo({ storeDir, repoFullName, restoreCheck: true });
    assert.equal(v1.chainLength, 1);

    const restore1 = path.join(tmp, 'restore-1.git');
    const r1 = restoreMirrorRepo({ storeDir, targetDir: restore1, repoFullName, execute: true });
    assert.equal(r1.fsckVerified, true);
    const state1 = inspectGitRepo(repoDir);
    assert.equal(r1.headSha, state1.headSha);
    assert.equal(r1.refsDigest, state1.refsDigest);

    // 2. Second commit + tag -> incremental bundle with baseRefs prereq
    fs.writeFileSync(path.join(repoDir, 'README.md'), 'hello v2\n', 'utf8');
    git(repoDir, ['add', 'README.md']);
    git(repoDir, ['commit', '-m', 'second commit']);
    git(repoDir, ['tag', 'v0.2.0']);

    const s2 = syncLocalRepo({
      repoPath: repoDir,
      repoFullName,
      storeDir,
      execute: true,
      maxChainDepth: 3,
      recordedAt: '2026-12-28T01:00:00.000Z',
    });
    assert.equal(s2.action, 'incremental');
    assert.equal(s2.manifest?.parentManifestCid, s1.manifestCid);
    assert.deepEqual(s2.manifest?.baseRefs, [state1.headSha]);

    const v2 = verifyMirrorRepo({ storeDir, repoFullName, restoreCheck: true });
    assert.equal(v2.chainLength, 2);

    const state2 = inspectGitRepo(repoDir);
    const restore2 = path.join(tmp, 'restore-2.git');
    const r2 = restoreMirrorRepo({ storeDir, targetDir: restore2, repoFullName, execute: true });
    assert.equal(r2.headSha, state2.headSha);
    assert.equal(r2.refsDigest, state2.refsDigest);
    assert.equal(git(restore2, ['tag', '-l']).trim(), 'v0.2.0');

    // 3. Unchanged repo -> idempotent skip (0 new bytes)
    const s3 = syncLocalRepo({
      repoPath: repoDir,
      repoFullName,
      storeDir,
      execute: true,
      maxChainDepth: 3,
      recordedAt: '2026-12-28T02:00:00.000Z',
    });
    assert.equal(s3.action, 'skip');
    assert.equal(s3.bytesWritten, 0);
    assert.equal(s3.manifestCid, s2.manifestCid);

    // 4. Non-fast-forward / force-push rewrite -> automatic fallback to full
    git(repoDir, ['reset', '--hard', 'HEAD~1']);
    fs.writeFileSync(path.join(repoDir, 'README.md'), 'hello rewritten\n', 'utf8');
    git(repoDir, ['add', 'README.md']);
    git(repoDir, ['commit', '-m', 'rewritten history']);

    const s4 = syncLocalRepo({
      repoPath: repoDir,
      repoFullName,
      storeDir,
      execute: true,
      maxChainDepth: 3,
      recordedAt: '2026-12-28T03:00:00.000Z',
    });
    assert.equal(s4.action, 'full');
    assert.equal(s4.plan.reason, 'non-fast-forward-or-force-push');
    assert.equal(s4.manifest?.parentManifestCid, null);
    assert.deepEqual(s4.manifest?.baseRefs, []);

    const state4 = inspectGitRepo(repoDir);
    const restore4 = path.join(tmp, 'restore-4.git');
    const r4 = restoreMirrorRepo({ storeDir, targetDir: restore4, repoFullName, execute: true });
    assert.equal(r4.chainLength, 1);
    assert.equal(r4.headSha, state4.headSha);
    assert.equal(r4.refsDigest, state4.refsDigest);

    // 5. Chain depth cap reached -> fallback to full
    fs.writeFileSync(path.join(repoDir, 'README.md'), 'commit depth 2\n', 'utf8');
    git(repoDir, ['add', 'README.md']);
    git(repoDir, ['commit', '-m', 'depth 2']);
    const s5 = syncLocalRepo({ repoPath: repoDir, repoFullName, storeDir, execute: true, maxChainDepth: 2, recordedAt: '2026-12-28T04:00:00.000Z' });
    assert.equal(s5.action, 'incremental');

    fs.writeFileSync(path.join(repoDir, 'README.md'), 'commit depth 3\n', 'utf8');
    git(repoDir, ['add', 'README.md']);
    git(repoDir, ['commit', '-m', 'depth 3']);
    const s6 = syncLocalRepo({ repoPath: repoDir, repoFullName, storeDir, execute: true, maxChainDepth: 2, recordedAt: '2026-12-28T05:00:00.000Z' });
    assert.equal(s6.action, 'full');
    assert.equal(s6.plan.reason, 'max-chain-depth-reached');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('corrupt CARv2 bytes, tampered manifest CID, and bundle sha256 mismatch fail closed', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'git-mirror-corrupt-'));
  try {
    const repoDir = initScratchRepo(tmp, 'src', 'integrity payload\n');
    const storeDir = path.join(tmp, 'store');
    const repoFullName = 'cloud-itonami/integrity-repo';

    const syncRes = syncLocalRepo({
      repoPath: repoDir,
      repoFullName,
      storeDir,
      execute: true,
      recordedAt: '2026-12-28T00:00:00.000Z',
    });
    const store = new LocalGitMirrorStore(storeDir);

    // Flip 1 byte in stored CARv2 -> car-cid-mismatch
    const carFile = store.carPath(syncRes.carCid!);
    const originalCar = fs.readFileSync(carFile);
    const badCar = Buffer.from(originalCar);
    badCar[badCar.length - 1] ^= 0xff;
    fs.writeFileSync(carFile, badCar);
    assert.throws(
      () => verifyMirrorRepo({ storeDir, repoFullName }),
      (err: unknown) => err instanceof GitMirrorError && err.code === 'car-cid-mismatch',
    );
    fs.writeFileSync(carFile, originalCar);

    // Flip 1 byte in stored manifest -> manifest-cid-mismatch
    const manifestFile = store.manifestPath(syncRes.manifestCid!);
    const originalManifest = fs.readFileSync(manifestFile);
    const badManifest = Buffer.from(originalManifest);
    badManifest[Math.floor(badManifest.length / 2)] ^= 0x01;
    fs.writeFileSync(manifestFile, badManifest);
    assert.throws(
      () => verifyMirrorRepo({ storeDir, repoFullName }),
      (err: unknown) => err instanceof GitMirrorError && err.code === 'manifest-cid-mismatch',
    );
    fs.writeFileSync(manifestFile, originalManifest);

    // Repack valid CARv2 with different bundleSha256 -> bundle-sha256-mismatch
    const fakePacked = packBundleToCarV2(new TextEncoder().encode('tampered-bundle-bytes'));
    assert.throws(
      () =>
        unpackAndVerifyBundleFromCarV2(fakePacked.carBytes, {
          carCid: fakePacked.carCid,
          bundleSha256: syncRes.manifest!.bundleSha256,
          bundleBytes: fakePacked.bundleBytes,
        }),
      (err: unknown) => err instanceof GitMirrorError && err.code === 'bundle-sha256-mismatch',
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Ontology SQL exposes git_mirror_repos and git_mirror_snapshots and refuses DDL', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'git-mirror-sql-'));
  try {
    const storeDir = path.join(tmp, 'store');
    const repoA = initScratchRepo(tmp, 'alpha', 'alpha v1\n');
    const repoB = initScratchRepo(tmp, 'beta', 'beta v1\n');

    const a1 = syncLocalRepo({ repoPath: repoA, repoFullName: 'network-awai/alpha', storeDir, execute: true, recordedAt: '2026-12-20T00:00:00.000Z' });
    fs.writeFileSync(path.join(repoA, 'README.md'), 'alpha v2\n', 'utf8');
    git(repoA, ['add', 'README.md']);
    git(repoA, ['commit', '-m', 'alpha v2']);
    const a2 = syncLocalRepo({ repoPath: repoA, repoFullName: 'network-awai/alpha', storeDir, execute: true, recordedAt: '2026-12-28T00:00:00.000Z' });
    const b1 = syncLocalRepo({ repoPath: repoB, repoFullName: 'cloud-itonami/beta', storeDir, execute: true, recordedAt: '2026-12-21T00:00:00.000Z' });

    const expectedTotalBytes = a1.manifest!.bundleBytes + a2.manifest!.bundleBytes + b1.manifest!.bundleBytes;
    const projected = buildGitMirrorOntologySnapshot(storeDir);
    assert.equal(projected.repoCount, 2);
    assert.equal(projected.snapshotCount, 3);

    const coverage = executeGitMirrorSql(projected.snapshot, GIT_MIRROR_CANNED_QUERIES.coverageSummary);
    assert.equal(coverage.rowCount, 2);
    assert.deepEqual(
      coverage.rows.map((r) => ({ org: r.org, repoCount: r.repoCount, snapshotCount: r.snapshotCount })),
      [
        { org: 'cloud-itonami', repoCount: 1, snapshotCount: 1 },
        { org: 'network-awai', repoCount: 1, snapshotCount: 2 },
      ],
    );

    const totals = executeGitMirrorSql(projected.snapshot, GIT_MIRROR_CANNED_QUERIES.totalBytes);
    assert.equal(totals.rows[0].snapshotCount, 3);
    assert.equal(totals.rows[0].totalBundleBytes, expectedTotalBytes);

    const integrity = executeGitMirrorSql(projected.snapshot, GIT_MIRROR_CANNED_QUERIES.integrityStatus);
    assert.equal(integrity.rows[0].integrityStatus, 'verified');
    assert.equal(integrity.rows[0].repoCount, 2);

    const stale = executeGitMirrorSql(projected.snapshot, staleReposQuery('2026-12-25T00:00:00.000Z'));
    assert.equal(stale.rowCount, 1);
    assert.equal(stale.rows[0].repoFullName, 'cloud-itonami/beta');

    const joined = executeGitMirrorSql(
      projected.snapshot,
      'SELECT r.repoFullName, s.bundleKind, s.carCid FROM git_mirror_repos r JOIN git_mirror_snapshots s ON r.latestManifestCid = s.manifestCid ORDER BY r.repoFullName',
    );
    assert.equal(joined.rowCount, 2);
    assert.equal(joined.rows[0].bundleKind, 'full');
    assert.equal(joined.rows[1].bundleKind, 'incremental');

    assert.throws(() => executeGitMirrorSql(projected.snapshot, 'DROP TABLE git_mirror_repos'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('inventory aggregates org metadata counts with policy exclusions', () => {
  const result = collectGitHubOrgInventory({
    orgs: ['network-awai', 'cloud-itonami'],
    observedAt: '2026-12-28T00:00:00.000Z',
    fetcher: (org) =>
      org === 'network-awai'
        ? [
            { full_name: 'network-awai/a', archived: false, disabled: false, private: false, fork: false, size: 120, pushed_at: '2026-12-27T00:00:00Z' },
            { full_name: 'network-awai/b', archived: true, disabled: false, private: true, fork: false, size: 50, pushed_at: '2026-10-01T00:00:00Z' },
          ]
        : [
            { full_name: 'cloud-itonami/c', archived: false, disabled: true, private: false, fork: true, size: 10, pushed_at: '2026-09-01T00:00:00Z' },
            { full_name: 'cloud-itonami/gftd-blocked', archived: false, disabled: false, private: true, fork: false, size: 20, pushed_at: '2026-12-20T00:00:00Z' },
          ],
  });
  assert.equal(result.totals.total, 4);
  assert.equal(result.totals.active, 2);
  assert.equal(result.totals.archived, 1);
  assert.equal(result.totals.disabled, 1);
  assert.equal(result.totals.eligible, 2);
  assert.equal(result.totals.excluded, 2);
  assert.equal(result.fullTextBytesHeld, 0);
  assert.equal(result.b2BackedOnly, true);
  assert.equal(result.r2Used, false);
});

test('CLI defaults to validate-only, blocks live B2 writes, and runs local E2E', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'git-mirror-cli-'));
  try {
    const repoDir = initScratchRepo(tmp, 'cli-repo', 'cli v1\n');
    const storeDir = path.join(tmp, 'store');
    const targetDir = path.join(tmp, 'restored.git');

    // Live B2 flag refused fail-closed in Slice 1
    const blocked = runCliSubprocess(['sync-local', '--repo-path', repoDir, '--repo', 'network-awai/cli-repo', '--store-dir', storeDir, '--b2-live', '--format', 'json']);
    assert.equal(blocked.status, 1);
    assert.equal(blocked.json.code, 'slice2-b2-live-write-disabled');

    // Default sync-local is validate-only and writes nothing
    const dry = runCliSubprocess(['sync-local', '--repo-path', repoDir, '--repo', 'network-awai/cli-repo', '--store-dir', storeDir, '--format', 'json']);
    assert.equal(dry.status, 0);
    assert.equal(dry.json.mode, 'validate-only');
    assert.equal(dry.json.bytesWritten, 0);
    assert.equal(fs.existsSync(storeDir), false);
    assert.match(String(dry.json.inputsDigest), /^[0-9a-f]{64}$/);
    assert.match(String(dry.json.receiptDigest), /^[0-9a-f]{64}$/);

    // Execute local sync, verify, SQL, restore
    const synced = runCliSubprocess(['sync-local', '--repo-path', repoDir, '--repo', 'network-awai/cli-repo', '--store-dir', storeDir, '--execute', '--format', 'json']);
    assert.equal(synced.status, 0);
    assert.equal(synced.json.action, 'full');

    const verified = runCliSubprocess(['verify', '--store-dir', storeDir, '--repo', 'network-awai/cli-repo', '--format', 'json']);
    assert.equal(verified.status, 0);
    assert.equal(verified.json.ok, true);

    const sql = runCliSubprocess(['sql', '--store-dir', storeDir, '--canned', 'coverageSummary', '--format', 'json']);
    assert.equal(sql.status, 0);
    assert.equal(sql.json.rowCount, 1);

    const restored = runCliSubprocess(['restore', '--store-dir', storeDir, '--target-dir', targetDir, '--repo', 'network-awai/cli-repo', '--execute', '--format', 'json']);
    assert.equal(restored.status, 0);
    assert.equal(restored.json.fsckVerified, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('restore never starts background Git maintenance, which would repack while fsck reads the packs', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'git-mirror-maintenance-'));
  const trace = path.join(tmp, 'trace.log');
  const before = process.env.GIT_TRACE;
  try {
    const repoPath = initScratchRepo(tmp, 'src', 'hello\n');
    const storeDir = path.join(tmp, 'store');
    const repoFullName = 'network-awai/scratch-mirror';
    syncLocalRepo({ repoPath, repoFullName, storeDir, execute: true, recordedAt: '2026-12-28T00:00:00.000Z' });
    process.env.GIT_TRACE = trace;
    restoreMirrorRepo({ storeDir, targetDir: path.join(tmp, 'restore.git'), repoFullName, execute: true });
    const log = fs.readFileSync(trace, 'utf8');
    assert.match(log, /fetch/);
    assert.doesNotMatch(log, /maintenance run|gc --auto/);
  } finally {
    if (before === undefined) delete process.env.GIT_TRACE;
    else process.env.GIT_TRACE = before;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
