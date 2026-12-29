/**
 * AWAI-4820 (Slice 2C): Deterministic restore drill (full + incremental chain
 * verification + `git fsck --full --strict`), Ontology SQL `git_mirror_restore_drills`
 * projection, and `kotoba-b2-metadata-contract/v1` Nekko binding validator.
 *
 * Zero JVM ed25519, `kbb`, or `rclone` dependency.
 *
 * Erasable TypeScript only (Node 22/24/26 native strip-types).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseCar } from './car.mts';
import { buildOntologySnapshot, verifyOntologySnapshot } from './ontology.mts';
import { executeSql } from './ontology-sql.mts';
import { WORKER_SNAPSHOT_LIMITS } from './osdk/snapshot-limits.mts';
import { packCarV2 } from './snapshot-v2/carv2.mts';
import {
  DEFAULT_MAX_CHAIN_DEPTH,
  GIT_MIRROR_NEKKO_PROTOCOL,
  GIT_MIRROR_ONTOLOGY_CONNECTOR,
  GIT_MIRROR_SQL_LIMITS,
  GitMirrorError,
  LocalGitMirrorStore,
  applyBundleChainToBareRepo,
  assertMirrorScope,
  isCanonicalCidV1,
  sha256Hex,
  sha256Json,
  unpackAndVerifyBundleFromCarV2,
  type GitMirrorManifest,
  type NekkoProjection,
} from './git-mirror.mts';
import {
  readB2Car,
  readB2Index,
  readB2ManifestChain,
  type B2ObjectTransport,
} from './git-mirror-b2.mts';

export const GIT_MIRROR_RESTORE_DRILL_SCHEMA = 'yataverse.git-mirror.restore-drill/v1' as const;
export const GIT_MIRROR_NEKKO_BINDINGS_SCHEMA = 'yataverse.git-mirror.nekko-bindings/v1' as const;

const MAX_CAR_BLOCKS = 100_000;
const ALLOWED_NEKKO_KEYS = new Set(['protocol', 'rid', 'ridStatus', 'sigrefCid']);
const FORBIDDEN_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function fail(code: string, detail?: string): never {
  throw new GitMirrorError(code, detail);
}

// ── Deterministic Sampling & Restore Drill ───────────────────────────────────

export function selectDeterministicSample(
  repos: readonly string[],
  seed: string,
  sampleSize: number,
): string[] {
  if (!Number.isSafeInteger(sampleSize) || sampleSize < 0) {
    fail('drill-invalid-sample-size', `sampleSize must be >= 0, got ${String(sampleSize)}`);
  }
  const scored = repos.map((repo) => ({
    repo,
    score: sha256Hex(`${seed}\0${repo.toLowerCase()}`),
  }));
  scored.sort((a, b) => (a.score < b.score ? -1 : a.score > b.score ? 1 : a.repo < b.repo ? -1 : a.repo > b.repo ? 1 : 0));
  return scored.slice(0, sampleSize).map((x) => x.repo);
}

export type RestoreDrillSource =
  | { readonly kind: 'local'; readonly storeDir: string }
  | { readonly kind: 'b2'; readonly transport: B2ObjectTransport; readonly indexCid?: string };

export interface RestoreDrillEntry {
  readonly drillId: string;
  readonly runId: string;
  readonly seed: string;
  readonly sourceBackend: 'local' | 'b2';
  readonly repoFullName: string;
  readonly org: string;
  readonly manifestCid: string | null;
  readonly carCid: string | null;
  readonly bundleSha256: string | null;
  readonly chainLength: number;
  readonly maxChainDepth: number;
  readonly headSha: string | null;
  readonly refsDigest: string | null;
  readonly carCidVerified: boolean;
  readonly bundleSha256Verified: boolean;
  readonly fsckVerified: boolean;
  readonly headMatch: boolean;
  readonly refsDigestMatch: boolean;
  readonly passed: boolean;
  readonly failureCode: string | null;
  readonly failureDetail: string | null;
  readonly drilledAt: string;
  readonly b2BackedOnly: true;
  readonly r2Used: false;
  readonly piiExcluded: true;
}

export interface RestoreDrillReceipt {
  readonly schema: typeof GIT_MIRROR_RESTORE_DRILL_SCHEMA;
  readonly ok: boolean;
  readonly runId: string;
  readonly seed: string;
  readonly sourceBackend: 'local' | 'b2';
  readonly sampleSize: number;
  readonly maxChainDepth: number;
  readonly drilledAt: string;
  readonly summary: {
    readonly total: number;
    readonly passed: number;
    readonly failed: number;
    readonly passRate: number;
    readonly oldestVerifiedDrill: string | null;
    readonly failedCids: readonly string[];
  };
  readonly drills: readonly RestoreDrillEntry[];
  readonly b2BackedOnly: true;
  readonly r2Used: false;
  readonly piiExcluded: true;
  readonly inputsDigest: string;
  readonly receiptDigest: string;
}

export interface RunRestoreDrillOptions {
  readonly source: RestoreDrillSource;
  readonly seed: string;
  readonly sampleSize?: number;
  readonly repos?: readonly string[];
  readonly maxChainDepth?: number;
  readonly scratchDir?: string;
  readonly drilledAt?: string;
  readonly runId?: string;
}

function sanitizeDetail(message: string): string {
  return message
    .replace(/\b(?:ghp_|gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/gi, '[REDACTED]')
    .replace(/\bAWS4-HMAC-SHA256\b[^\s]*/gi, '[REDACTED]')
    .slice(0, 240);
}

export async function runRestoreDrill(opts: RunRestoreDrillOptions): Promise<RestoreDrillReceipt> {
  const maxChainDepth = opts.maxChainDepth ?? DEFAULT_MAX_CHAIN_DEPTH;
  if (!Number.isSafeInteger(maxChainDepth) || maxChainDepth < 1) {
    fail('invalid-max-chain-depth', `maxChainDepth must be >= 1, got ${String(maxChainDepth)}`);
  }
  const drilledAt = opts.drilledAt ?? new Date().toISOString();
  const seed = opts.seed.trim() || 'default-seed';
  const sourceBackend = opts.source.kind;

  const repoEntries = new Map<string, { repoFullName: string; org: string; latestManifestCid: string; latestCarCid: string | null }>();
  let localStore: LocalGitMirrorStore | null = null;
  let b2Transport: B2ObjectTransport | null = null;

  if (opts.source.kind === 'local') {
    localStore = new LocalGitMirrorStore(opts.source.storeDir);
    const idx = localStore.readIndex();
    for (const [k, v] of Object.entries(idx.repos)) {
      repoEntries.set(k.toLowerCase(), {
        repoFullName: v.repoFullName,
        org: v.org,
        latestManifestCid: v.latestManifestCid,
        latestCarCid: null,
      });
    }
  } else {
    b2Transport = opts.source.transport;
    const idxState = await readB2Index(b2Transport, opts.source.indexCid);
    if (!idxState.index) {
      fail('b2-index-missing', 'No B2 snapshot index found for restore drill');
    }
    for (const [k, v] of Object.entries(idxState.index.repos)) {
      repoEntries.set(k.toLowerCase(), {
        repoFullName: v.repoFullName,
        org: v.org,
        latestManifestCid: v.latestManifestCid,
        latestCarCid: v.latestCarCid,
      });
    }
  }

  let targets: string[];
  if (opts.repos && opts.repos.length > 0) {
    targets = opts.repos.map((r) => r.trim());
  } else {
    const allNames = [...repoEntries.values()].map((e) => e.repoFullName);
    const sampleSize = opts.sampleSize ?? Math.min(3, allNames.length);
    targets = selectDeterministicSample(allNames, seed, sampleSize);
  }

  const runId = opts.runId ?? `drill-${sha256Json({ seed, sourceBackend, targets, drilledAt }).slice(0, 12)}`;
  const scratchRoot = opts.scratchDir ? path.resolve(opts.scratchDir) : os.tmpdir();
  fs.mkdirSync(scratchRoot, { recursive: true, mode: 0o700 });

  const drills: RestoreDrillEntry[] = [];

  for (const targetRepo of targets) {
    const entry = repoEntries.get(targetRepo.toLowerCase());
    const org = entry?.org ?? (targetRepo.includes('/') ? targetRepo.split('/')[0].toLowerCase() : 'unknown');
    const drillId = `${runId}:${targetRepo.toLowerCase()}`;
    let manifestCid: string | null = entry?.latestManifestCid ?? null;
    let carCid: string | null = entry?.latestCarCid ?? null;
    let bundleSha256: string | null = null;
    let chainLength = 0;
    let headSha: string | null = null;
    let refsDigest: string | null = null;
    let carCidVerified = false;
    let bundleSha256Verified = false;
    let fsckVerified = false;
    let headMatch = false;
    let refsDigestMatch = false;

    const tmpDir = fs.mkdtempSync(path.join(scratchRoot, 'yataverse-restore-drill-'));
    try {
      if (!entry) fail('repo-not-in-store', `Repository not found in index: ${targetRepo}`);

      let chain: { cid: string; manifest: GitMirrorManifest }[];
      if (localStore) {
        chain = localStore.getManifestChain(entry.latestManifestCid);
      } else {
        chain = await readB2ManifestChain(b2Transport as B2ObjectTransport, entry.latestManifestCid, maxChainDepth);
      }
      chainLength = chain.length;
      if (chain.length > maxChainDepth) {
        fail('drill-chain-depth-exceeded', `Chain length ${chain.length} exceeds maxChainDepth ${maxChainDepth}`);
      }

      const tip = chain[chain.length - 1];
      manifestCid = tip.cid;
      carCid = tip.manifest.carCid;
      bundleSha256 = tip.manifest.bundleSha256;

      const verifiedChain: { cid: string; manifest: GitMirrorManifest; bundleBytes: Uint8Array }[] = [];
      for (const step of chain) {
        carCid = step.manifest.carCid;
        bundleSha256 = step.manifest.bundleSha256;
        const carBytes = localStore
          ? localStore.getCar(step.manifest.carCid)
          : await readB2Car(b2Transport as B2ObjectTransport, step.manifest.carCid);
        const bundleBytes = unpackAndVerifyBundleFromCarV2(carBytes, {
          carCid: step.manifest.carCid,
          bundleSha256: step.manifest.bundleSha256,
          bundleBytes: step.manifest.bundleBytes,
        });
        verifiedChain.push({ cid: step.cid, manifest: step.manifest, bundleBytes });
      }
      carCidVerified = true;
      bundleSha256Verified = true;
      carCid = tip.manifest.carCid;
      bundleSha256 = tip.manifest.bundleSha256;

      const restored = applyBundleChainToBareRepo(path.join(tmpDir, 'repo.git'), verifiedChain);
      fsckVerified = true;
      headSha = restored.headSha;
      refsDigest = restored.refsDigest;
      headMatch = restored.headSha === tip.manifest.headSha;
      refsDigestMatch = restored.refsDigest === tip.manifest.refsDigest;

      drills.push({
        drillId,
        runId,
        seed,
        sourceBackend,
        repoFullName: tip.manifest.repoFullName,
        org: tip.manifest.org,
        manifestCid,
        carCid,
        bundleSha256,
        chainLength,
        maxChainDepth,
        headSha,
        refsDigest,
        carCidVerified,
        bundleSha256Verified,
        fsckVerified,
        headMatch,
        refsDigestMatch,
        passed: headMatch && refsDigestMatch && fsckVerified && carCidVerified && bundleSha256Verified,
        failureCode: null,
        failureDetail: null,
        drilledAt,
        b2BackedOnly: true,
        r2Used: false,
        piiExcluded: true,
      });
    } catch (err) {
      const code = err instanceof GitMirrorError ? err.code : 'drill-error';
      const detail = sanitizeDetail(err instanceof Error ? err.message : String(err));
      drills.push({
        drillId,
        runId,
        seed,
        sourceBackend,
        repoFullName: entry?.repoFullName ?? targetRepo,
        org,
        manifestCid,
        carCid,
        bundleSha256,
        chainLength,
        maxChainDepth,
        headSha,
        refsDigest,
        carCidVerified,
        bundleSha256Verified,
        fsckVerified,
        headMatch,
        refsDigestMatch,
        passed: false,
        failureCode: code,
        failureDetail: detail,
        drilledAt,
        b2BackedOnly: true,
        r2Used: false,
        piiExcluded: true,
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  const passed = drills.filter((d) => d.passed).length;
  const failed = drills.length - passed;
  const passRate = drills.length === 0 ? 1 : passed / drills.length;
  const passedDates = drills.filter((d) => d.passed).map((d) => d.drilledAt).sort();
  const failedCids = drills
    .filter((d) => !d.passed && (d.carCid || d.manifestCid))
    .map((d) => (d.carCid ?? d.manifestCid) as string);

  const summary = {
    total: drills.length,
    passed,
    failed,
    passRate,
    oldestVerifiedDrill: passedDates.length > 0 ? passedDates[0] : null,
    failedCids,
  };
  const inputsDigest = sha256Json({
    schema: GIT_MIRROR_RESTORE_DRILL_SCHEMA,
    seed,
    sourceBackend,
    targets,
    maxChainDepth,
  });
  const receiptDigest = sha256Json({
    schema: GIT_MIRROR_RESTORE_DRILL_SCHEMA,
    runId,
    drilledAt,
    summary,
    drills,
    inputsDigest,
  });

  return {
    schema: GIT_MIRROR_RESTORE_DRILL_SCHEMA,
    ok: failed === 0,
    runId,
    seed,
    sourceBackend,
    sampleSize: targets.length,
    maxChainDepth,
    drilledAt,
    summary,
    drills,
    b2BackedOnly: true,
    r2Used: false,
    piiExcluded: true,
    inputsDigest,
    receiptDigest,
  };
}

// ── Ontology SQL Projection (`git_mirror_restore_drills`) ────────────────────

export const GIT_MIRROR_DRILL_OBJECT_TYPE = {
  id: 'git_mirror_restore_drills',
  name: 'Git Mirror Restore Drill',
  key: ['id'],
  titleProperty: 'drillId',
  attributes: {
    drillId: 'string',
    runId: 'string',
    seed: 'string',
    sourceBackend: 'string',
    repoFullName: 'string',
    org: 'string',
    manifestCid: 'string',
    carCid: 'string',
    bundleSha256: 'string',
    chainLength: 'long',
    maxChainDepth: 'long',
    headSha: 'string',
    refsDigest: 'string',
    carCidVerified: 'boolean',
    bundleSha256Verified: 'boolean',
    fsckVerified: 'boolean',
    headMatch: 'boolean',
    refsDigestMatch: 'boolean',
    passed: 'boolean',
    failureCode: 'string',
    failureDetail: 'string',
    drilledAt: 'string',
    b2BackedOnly: 'boolean',
    r2Used: 'boolean',
    piiExcluded: 'boolean',
  },
} as const;

export const GIT_MIRROR_DRILL_CANNED_QUERIES = Object.freeze({
  drillSummary:
    'SELECT COUNT(*) AS totalDrills, SUM(CASE WHEN passed = TRUE THEN 1 ELSE 0 END) AS passedDrills, SUM(CASE WHEN passed = FALSE THEN 1 ELSE 0 END) AS failedDrills, 1.0 * SUM(CASE WHEN passed = TRUE THEN 1 ELSE 0 END) / COUNT(*) AS passRate, MIN(CASE WHEN passed = TRUE THEN drilledAt ELSE NULL END) AS oldestVerifiedDrill, MAX(CASE WHEN passed = TRUE THEN drilledAt ELSE NULL END) AS newestVerifiedDrill FROM git_mirror_restore_drills',
  failedCids:
    'SELECT drillId, repoFullName, manifestCid, carCid, failureCode, drilledAt FROM git_mirror_restore_drills WHERE passed = FALSE ORDER BY drilledAt DESC, repoFullName ASC',
  allDrills:
    'SELECT drillId, repoFullName, sourceBackend, manifestCid, carCid, chainLength, passed, failureCode, drilledAt FROM git_mirror_restore_drills ORDER BY drilledAt DESC, repoFullName ASC',
});

export interface RestoreDrillOntologySnapshotResult {
  readonly basisCid: string;
  readonly carBytes: Uint8Array;
  readonly rowCount: number;
  readonly snapshot: ReturnType<typeof verifyOntologySnapshot>;
}

export function buildRestoreDrillOntologySnapshot(
  drills: readonly RestoreDrillEntry[],
): RestoreDrillOntologySnapshotResult {
  const attrs = Object.keys(GIT_MIRROR_DRILL_OBJECT_TYPE.attributes);
  const facts: Record<string, unknown>[] = drills.map((d) => {
    const row: Record<string, unknown> = {
      id: `git_mirror_restore_drills:${d.drillId}`,
      connectorId: `${GIT_MIRROR_ONTOLOGY_CONNECTOR}.git_mirror_restore_drills`,
    };
    const rec = d as unknown as Record<string, unknown>;
    for (const a of attrs) row[a] = rec[a] ?? null;
    return row;
  });

  const snap = buildOntologySnapshot(
    {
      id: 'yataverse-git-mirror-drills',
      includeDefaults: false,
      objectTypes: [
        {
          id: GIT_MIRROR_DRILL_OBJECT_TYPE.id,
          name: GIT_MIRROR_DRILL_OBJECT_TYPE.name,
          key: [...GIT_MIRROR_DRILL_OBJECT_TYPE.key],
          titleProperty: GIT_MIRROR_DRILL_OBJECT_TYPE.titleProperty,
          attributes: { ...GIT_MIRROR_DRILL_OBJECT_TYPE.attributes },
        },
      ],
      connectors: [
        {
          id: `${GIT_MIRROR_ONTOLOGY_CONNECTOR}.git_mirror_restore_drills`,
          name: 'Git Mirror Restore Drill',
          objectType: 'git_mirror_restore_drills',
          status: 'implemented',
        },
      ],
      facts,
    },
    { limits: WORKER_SNAPSHOT_LIMITS },
  );

  const v1 = parseCar(snap.carBytes, { maxBlocks: MAX_CAR_BLOCKS });
  const v1Blocks = v1.blocks.map((b) => {
    if (typeof b.cid !== 'string') fail('snapshot-car-block-invalid', 'expected string CIDv1 in ontology snapshot CAR');
    return { cid: b.cid, bytes: b.bytes };
  });
  const packed = packCarV2(v1.roots, v1Blocks);
  const verified = verifyOntologySnapshot(packed.archiveBytes, {
    limits: WORKER_SNAPSHOT_LIMITS,
    expectedBasisCid: snap.basisCid,
  });

  return {
    basisCid: snap.basisCid,
    carBytes: packed.archiveBytes,
    rowCount: drills.length,
    snapshot: verified,
  };
}

export function executeRestoreDrillSql(
  snapshot: ReturnType<typeof verifyOntologySnapshot>,
  sql: string,
): { columns: string[]; rows: Record<string, unknown>[]; rowCount: number } {
  const res = executeSql(snapshot, sql, {
    hardLimits: GIT_MIRROR_SQL_LIMITS,
    limits: GIT_MIRROR_SQL_LIMITS,
  }) as { columns: string[]; rows: Record<string, unknown>[]; rowCount: number };
  return { columns: res.columns, rows: res.rows, rowCount: res.rowCount };
}

// ── Nekko Projection Contract Validator (kotoba-b2-metadata-contract/v1) ─────

export interface ValidatedNekkoBindingEntry {
  readonly repoFullName: string;
  readonly optionalNekkoProjection: NekkoProjection;
}

export interface NekkoBindingsValidationReceipt {
  readonly schema: typeof GIT_MIRROR_NEKKO_BINDINGS_SCHEMA;
  readonly ok: true;
  readonly protocol: typeof GIT_MIRROR_NEKKO_PROTOCOL;
  readonly nekkoRidDistinctFromRadicle: true;
  readonly note: string;
  readonly counts: {
    readonly total: number;
    readonly mapped: number;
    readonly unmapped: number;
  };
  readonly bindings: readonly ValidatedNekkoBindingEntry[];
  readonly inputsDigest: string;
  readonly receiptDigest: string;
}

function validateStrictNekkoProjection(repoFullName: string, raw: unknown): NekkoProjection {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    fail('nekko-binding-invalid', `${repoFullName}: optionalNekkoProjection must be an object`);
  }
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_PROTO_KEYS.has(key) || !ALLOWED_NEKKO_KEYS.has(key)) {
      fail('nekko-unknown-field', `${repoFullName}: unknown or forbidden field '${key}'`);
    }
  }
  if (obj.protocol !== GIT_MIRROR_NEKKO_PROTOCOL) {
    fail('nekko-invalid-protocol', `${repoFullName}: expected protocol ${GIT_MIRROR_NEKKO_PROTOCOL}`);
  }
  const ridStatus = obj.ridStatus;
  if (ridStatus !== 'unmapped' && ridStatus !== 'mapped') {
    fail('nekko-invalid-rid-status', `${repoFullName}: ridStatus must be 'unmapped' or 'mapped'`);
  }

  const rid = obj.rid;
  const sigrefCid = obj.sigrefCid;

  if (typeof rid === 'string' && rid.trim().toLowerCase().startsWith('rad:')) {
    fail(
      'nekko-radicle-rid-mismatch',
      `${repoFullName}: Nekko rid (genesis block CIDv1) != Radicle rad:z... identity hash`,
    );
  }
  if (typeof sigrefCid === 'string' && sigrefCid.trim().toLowerCase().startsWith('rad:')) {
    fail(
      'nekko-radicle-rid-mismatch',
      `${repoFullName}: sigrefCid must be a canonical CIDv1, not a Radicle identifier`,
    );
  }

  if (ridStatus === 'unmapped') {
    if (rid !== null) {
      fail('nekko-status-mismatch', `${repoFullName}: ridStatus='unmapped' requires rid=null`);
    }
    if (sigrefCid !== null) {
      fail('nekko-status-mismatch', `${repoFullName}: ridStatus='unmapped' requires sigrefCid=null`);
    }
  } else {
    if (typeof rid !== 'string' || !rid.trim() || !isCanonicalCidV1(rid)) {
      fail('nekko-invalid-cid', `${repoFullName}: ridStatus='mapped' requires a non-empty canonical CIDv1 rid`);
    }
    if (sigrefCid !== null && (typeof sigrefCid !== 'string' || !sigrefCid.trim() || !isCanonicalCidV1(sigrefCid))) {
      fail('nekko-invalid-cid', `${repoFullName}: sigrefCid must be null or a canonical CIDv1`);
    }
  }

  return {
    protocol: GIT_MIRROR_NEKKO_PROTOCOL,
    rid: rid as string | null,
    ridStatus,
    sigrefCid: sigrefCid as string | null,
  };
}

export function validateNekkoBindings(
  input: unknown,
  opts: { optInOrgs?: readonly string[] } = {},
): NekkoBindingsValidationReceipt {
  const entries: { repoFullName: string; raw: unknown }[] = [];

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    fail('nekko-bindings-invalid', 'Bindings input must be a JSON object');
  }
  const obj = input as Record<string, unknown>;
  if (Array.isArray(obj.bindings)) {
    for (const item of obj.bindings) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        fail('nekko-bindings-invalid', 'Each entry in bindings[] must be an object');
      }
      const rec = item as Record<string, unknown>;
      if (typeof rec.repoFullName !== 'string') {
        fail('nekko-bindings-invalid', 'Each bindings[] item must have repoFullName');
      }
      entries.push({ repoFullName: rec.repoFullName, raw: rec.optionalNekkoProjection });
    }
  } else {
    for (const [repoFullName, raw] of Object.entries(obj)) {
      if (FORBIDDEN_PROTO_KEYS.has(repoFullName)) {
        fail('nekko-unknown-field', `Forbidden key '${repoFullName}'`);
      }
      entries.push({ repoFullName, raw });
    }
  }

  const seen = new Set<string>();
  const validated: ValidatedNekkoBindingEntry[] = [];
  let mapped = 0;
  let unmapped = 0;

  for (const entry of entries) {
    const scope = assertMirrorScope({
      repoFullName: entry.repoFullName,
      optInOrgs: opts.optInOrgs,
    });
    const key = scope.repoFullName.toLowerCase();
    if (seen.has(key)) fail('nekko-duplicate-repo', `Duplicate repo binding: ${scope.repoFullName}`);
    seen.add(key);

    const proj = validateStrictNekkoProjection(scope.repoFullName, entry.raw);
    if (proj.ridStatus === 'mapped') mapped += 1;
    else unmapped += 1;
    validated.push({
      repoFullName: scope.repoFullName,
      optionalNekkoProjection: proj,
    });
  }

  validated.sort((a, b) => (a.repoFullName < b.repoFullName ? -1 : a.repoFullName > b.repoFullName ? 1 : 0));

  const counts = { total: validated.length, mapped, unmapped };
  const inputsDigest = sha256Json({ protocol: GIT_MIRROR_NEKKO_PROTOCOL, bindings: validated });
  const receiptDigest = sha256Json({
    schema: GIT_MIRROR_NEKKO_BINDINGS_SCHEMA,
    ok: true,
    counts,
    inputsDigest,
  });

  return {
    schema: GIT_MIRROR_NEKKO_BINDINGS_SCHEMA,
    ok: true,
    protocol: GIT_MIRROR_NEKKO_PROTOCOL,
    nekkoRidDistinctFromRadicle: true,
    note: 'Nekko rid (genesis block CIDv1) is distinct from Radicle rad:z... identity hashes; zero JVM ed25519, kbb, or rclone dependency',
    counts,
    bindings: validated,
    inputsDigest,
    receiptDigest,
  };
}
