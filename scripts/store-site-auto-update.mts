#!/usr/bin/env node
// Verified store-site root resolver & optional awai-os build/pack/upload helper
// (zero DNS token, AWAI-4412 / AWAI-3758 / codex:app-store-sync).
//
// Usage:
//   node scripts/store-site-auto-update.mts verify --cid <cid> --seq <n> --rev <n> [--source-rev <hex>] [--endpoint URL]
//   node scripts/store-site-auto-update.mts build-upload --awai-os-dir <dir> --seq <n> --rev <n> [--source-rev <hex>] [--endpoint URL] [--correspondence-json PATH] [--work-dir DIR] [--refresh-git]
//
// Zero .sh/.mjs, zero R2 (r2Used=false), zero secrets logged (ADR-0093).
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CAR_CONTENT_TYPE } from '../src/car.mts';
import { CODEC_DAG_PB, SHA2_256, parseCid, verifyBlock } from '../src/cid.mts';
import { packFiles, readFile as readUnixfsFile, resolvePath, siteCars } from '../src/unixfs.mts';
import {
  APP_STORE_SYNC_SCHEMA,
  parseStoreSiteManifest,
  validateStoreSiteRoot,
  type AppStoreSyncSiteRoot,
  type AppStoreSyncSnapshot,
  type AppStoreSyncStorePointer,
  type AppSyncStatus,
  type ParsedPointerEnvelope,
  type ParsedStoreSiteManifest,
  type StoreSiteRootSource,
} from '../ontology/app-store-sync/app-store-sync.mts';

export const STORE_SITE_RECEIPT_SCHEMA = 'awai.store-sync-receipt.v1' as const;
export const ITONAMI_CLOUD_APP_URL_RE =
  /^https:\/\/itonami\.cloud\/(?:app|cloud-itonami|kotoba-lang)\/[a-z0-9][a-z0-9._-]*\/$/;

export type StoreSiteCorrespondenceEntry = {
  appId: string;
  url: string;
  relationType: 'exact-match' | 'classification-only';
  source: string;
};

export type StoreSiteCorrespondencePayload = {
  schema: typeof APP_STORE_SYNC_SCHEMA;
  entries: StoreSiteCorrespondenceEntry[];
};

const DEFAULT_ENDPOINT = 'https://yataverse.com';
const DEFAULT_WORK_DIR = '/Volumes/Extreme SSD/261201-development/.tmp/store-site-auto-update';
const MAX_BLOCK_BYTES = 8 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 512 * 1024;
const MAX_MANIFEST_BLOCKS = 16;
const TIMEOUT_MS = 15_000;

export type ExpectedStoreRelease = {
  pointerSequence: number;
  catalogRevision: number;
  sourceRevision?: string | null;
};

export type VerifyStoreSiteRootResult =
  | { ok: true; siteRoot: AppStoreSyncSiteRoot }
  | { ok: false; reason: string };

export type StoreSiteRootResolution = {
  siteRoot: AppStoreSyncSiteRoot | null;
  action:
    | 'explicit-verified'
    | 'live-matches-repo'
    | 'receipt-verified'
    | 'built-and-uploaded'
    | 'preserved-live-fallback'
    | 'none';
  reason: string;
  attempts: string[];
};

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function assertHttpsOrigin(endpoint: string): URL {
  const parsed = new URL(endpoint);
  if (parsed.protocol !== 'https:') throw new Error(`endpoint-must-be-https:${parsed.protocol}`);
  if (parsed.username || parsed.password) throw new Error('endpoint-credentials-refused');
  return parsed;
}

function isCanonicalDagPbCidV1(cid: string): boolean {
  const parsed = parseCid(cid);
  return Boolean(parsed && parsed.version === 1 && parsed.codec === CODEC_DAG_PB && parsed.hashCode === SHA2_256);
}

async function readVerifiedBlock(
  endpoint: URL,
  cid: string,
  fetchImpl: typeof fetch,
): Promise<Buffer | null> {
  const res = await fetchImpl(new URL(`/ipfs/${cid}`, endpoint).toString(), {
    method: 'GET',
    headers: { accept: 'application/vnd.ipld.raw' },
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404) {
    await res.body?.cancel?.().catch(() => {});
    return null;
  }
  if (res.status !== 200) {
    await res.body?.cancel?.().catch(() => {});
    throw new Error(`block-read-http-${res.status}`);
  }
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (Number.isFinite(declared) && declared > MAX_BLOCK_BYTES) {
    await res.body?.cancel?.().catch(() => {});
    throw new Error('block-too-large');
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > MAX_BLOCK_BYTES || !verifyBlock(cid, bytes)) {
    throw new Error('block-does-not-match-cid');
  }
  return bytes;
}

/**
 * Independently verify a published `store-site` UnixFS root CID on Yataverse:
 * - CID must be canonical CIDv1 / dag-pb / sha2-256
 * - Every fetched block must verify against its CID digest
 * - Directory must contain `index.html` and `site-manifest.json`
 * - `site-manifest.json` must parse as `awai.store-site.v1` and match `expected`
 */
export async function verifyStoreSiteRootOnYataverse(opts: {
  cid: string;
  expected: ExpectedStoreRelease;
  endpoint?: string;
  source: StoreSiteRootSource;
  nowIso?: string;
  fetchImpl?: typeof fetch;
}): Promise<VerifyStoreSiteRootResult> {
  const { cid, expected, source } = opts;
  const endpointStr = opts.endpoint ?? DEFAULT_ENDPOINT;
  const nowIso = opts.nowIso ?? new Date().toISOString();
  const fetchImpl = opts.fetchImpl ?? fetch;

  if (!isCanonicalDagPbCidV1(cid)) {
    return { ok: false, reason: 'invalid-cid-shape' };
  }
  let base: URL;
  try {
    base = assertHttpsOrigin(endpointStr);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }

  const blockMemo = new Map<string, Buffer | null>();
  const load = async (blockCid: string): Promise<Buffer | null> => {
    if (blockMemo.has(blockCid)) return blockMemo.get(blockCid) ?? null;
    const bytes = await readVerifiedBlock(base, blockCid, fetchImpl);
    blockMemo.set(blockCid, bytes);
    return bytes;
  };

  try {
    const dir = await resolvePath(cid, [], load);
    if (!dir || dir.node.type !== 'directory') {
      return { ok: false, reason: 'root-not-directory' };
    }
    const entryNames = new Set((dir.node.entries ?? []).map((e: { name: string }) => e.name));
    if (!entryNames.has('index.html') || !entryNames.has('site-manifest.json')) {
      return { ok: false, reason: 'root-missing-index-or-manifest' };
    }
    const manifestEntry = await resolvePath(cid, ['site-manifest.json'], load);
    if (!manifestEntry || manifestEntry.node.type !== 'file') {
      return { ok: false, reason: 'site-manifest-not-file' };
    }
    const manifestBytes = await readUnixfsFile(manifestEntry.node, load, {
      maxBlocks: MAX_MANIFEST_BLOCKS,
      maxBytes: MAX_MANIFEST_BYTES,
    });
    const manifestSha256 = sha256Hex(manifestBytes);
    const parsedJson = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes));
    const manifest = parseStoreSiteManifest(parsedJson);
    if (manifest.pointerSequence !== expected.pointerSequence) {
      return {
        ok: false,
        reason: `pointer-sequence-mismatch:got=${manifest.pointerSequence},expected=${expected.pointerSequence}`,
      };
    }
    if (manifest.catalogRevision !== expected.catalogRevision) {
      return {
        ok: false,
        reason: `catalog-revision-mismatch:got=${manifest.catalogRevision},expected=${expected.catalogRevision}`,
      };
    }
    if (expected.sourceRevision && manifest.sourceRevision !== expected.sourceRevision) {
      return {
        ok: false,
        reason: `source-revision-mismatch:got=${manifest.sourceRevision},expected=${expected.sourceRevision}`,
      };
    }
    if (manifest.apps.length < 1) {
      return { ok: false, reason: 'manifest-apps-empty' };
    }
    const siteRoot: AppStoreSyncSiteRoot = {
      cid,
      pointerSequence: manifest.pointerSequence,
      catalogRevision: manifest.catalogRevision,
      sourceRevision: manifest.sourceRevision,
      manifestSha256,
      appCount: manifest.apps.length,
      verifiedAt: nowIso,
      source,
    };
    const errs = validateStoreSiteRoot(siteRoot);
    if (errs.length > 0) {
      return { ok: false, reason: `site-root-invalid:${errs.join(',')}` };
    }
    return { ok: true, siteRoot };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

export function extractCandidateCidFromReceipt(receiptPath: string): string | null {
  try {
    if (!fs.existsSync(receiptPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as Record<string, unknown>;
    const publish = parsed && typeof parsed.publish === 'object' && parsed.publish !== null
      ? (parsed.publish as Record<string, unknown>)
      : null;
    const rootCid = publish && typeof publish.rootCid === 'string' ? publish.rootCid.trim() : '';
    return rootCid && isCanonicalDagPbCidV1(rootCid) ? rootCid : null;
  } catch {
    return null;
  }
}

/**
 * Project an `awai.app-store-sync.v1` snapshot into the `{ schema, entries }` contract
 * accepted by `network-awai/awai-os/store/site/correspondence.mts`.
 */
export function buildStoreSiteCorrespondencePayload(
  snapshot: Pick<AppStoreSyncSnapshot, 'correspondences' | 'cloudSiteApps'>,
): StoreSiteCorrespondencePayload {
  const cloudBySiteKey = new Map<string, { org?: string; repository_url?: string | null; app_url?: string | null }>();
  for (const row of snapshot.cloudSiteApps) {
    if (row && typeof row.site_key === 'string' && row.site_key) {
      cloudBySiteKey.set(row.site_key, row);
    }
  }

  type Candidate = StoreSiteCorrespondenceEntry & { siteKey: string };
  const chosen = new Map<string, Candidate>();
  const isBetter = (next: Candidate, prev: Candidate): boolean => {
    const nextExact = next.relationType === 'exact-match';
    const prevExact = prev.relationType === 'exact-match';
    if (nextExact !== prevExact) return nextExact;
    const nextAppOrg = next.siteKey.startsWith('app/');
    const prevAppOrg = prev.siteKey.startsWith('app/');
    if (nextAppOrg !== prevAppOrg) return nextAppOrg;
    return next.siteKey.localeCompare(prev.siteKey) < 0;
  };

  for (const corr of snapshot.correspondences) {
    if (!corr || (corr.relation_type !== 'exact-match' && corr.relation_type !== 'classification-only')) {
      continue;
    }
    const appId = typeof corr.package_id === 'string' ? corr.package_id.trim() : '';
    const siteKey = typeof corr.site_key === 'string' ? corr.site_key.trim() : '';
    if (!appId || !siteKey) continue;

    const cloud = cloudBySiteKey.get(siteKey);
    if (!cloud) continue;
    const candidateUrls = [cloud.repository_url, cloud.app_url];
    const url = candidateUrls.find(
      (u): u is string => typeof u === 'string' && ITONAMI_CLOUD_APP_URL_RE.test(u),
    );
    if (!url) continue;

    const next: Candidate = {
      appId,
      url,
      relationType: corr.relation_type,
      source: 'app-store-sync-snapshot',
      siteKey,
    };
    const prev = chosen.get(appId);
    if (!prev || isBetter(next, prev)) {
      chosen.set(appId, next);
    }
  }

  const entries: StoreSiteCorrespondenceEntry[] = [...chosen.values()]
    .sort((a, b) => a.appId.localeCompare(b.appId))
    .map(({ appId, url, relationType, source }) => ({ appId, url, relationType, source }));

  return {
    schema: APP_STORE_SYNC_SCHEMA,
    entries,
  };
}

/**
 * Ensure `--correspondence-json` points at a file in `{ schema, entries }` shape expected by
 * `awai-os/store/site/build.mjs`, normalizing full `AppStoreSyncSnapshot` JSON files into a
 * temporary file inside `workRoot`.
 */
export function prepareCorrespondenceJsonPath(
  sourcePath: string,
  workRoot: string,
): { path: string; cleanup: boolean } {
  const resolved = path.resolve(sourcePath);
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  } catch {
    return { path: resolved, cleanup: false };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { path: resolved, cleanup: false };
  }
  const obj = parsed as Record<string, unknown>;
  if (Array.isArray(obj.entries) || Array.isArray(obj.rows) || Array.isArray(obj.mappings)) {
    return { path: resolved, cleanup: false };
  }
  if (
    obj.schema === APP_STORE_SYNC_SCHEMA
    && Array.isArray(obj.correspondences)
    && Array.isArray(obj.cloudSiteApps)
  ) {
    fs.mkdirSync(workRoot, { recursive: true });
    const payload = buildStoreSiteCorrespondencePayload({
      correspondences: obj.correspondences as AppStoreSyncSnapshot['correspondences'],
      cloudSiteApps: obj.cloudSiteApps as AppStoreSyncSnapshot['cloudSiteApps'],
    });
    const tmpPath = path.join(workRoot, `correspondence-${process.pid}-${Date.now()}.json`);
    fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    return { path: tmpPath, cleanup: true };
  }
  return { path: resolved, cleanup: false };
}

/**
 * Atomically write a verified `awai.store-sync-receipt.v1` receipt (`0600`) so `last-receipt.json`
 * stays current with the live or freshly built B2-backed `storeSiteRoot`.
 */
export function writeVerifiedStoreSiteReceipt(opts: {
  receiptPath: string;
  siteRoot: AppStoreSyncSiteRoot;
  action: StoreSiteRootResolution['action'];
  reason: string;
  syncStatus?: AppSyncStatus;
  storePointer?: AppStoreSyncStorePointer | null;
  nowIso?: string;
}) {
  const errs = validateStoreSiteRoot(opts.siteRoot);
  if (errs.length > 0) {
    throw new Error(`cannot-write-invalid-store-site-receipt:${errs.join(',')}`);
  }
  const evaluatedAt = opts.nowIso ?? opts.siteRoot.verifiedAt;
  const body = {
    schema: STORE_SITE_RECEIPT_SCHEMA,
    evaluatedAt,
    dryRun: false,
    syncStatus: opts.syncStatus ?? 'in-sync',
    pointerSequence: opts.siteRoot.pointerSequence,
    catalogRevision: opts.siteRoot.catalogRevision,
    sourceRevision: opts.siteRoot.sourceRevision,
    repo: {
      pointerSequence: opts.storePointer?.repoPointerSeq ?? opts.siteRoot.pointerSequence,
      catalogRevision: opts.storePointer?.repoCatalogRev ?? opts.siteRoot.catalogRevision,
      sourceRevision: opts.storePointer?.repoSourceRevision ?? opts.siteRoot.sourceRevision,
      pointerIssuedAt: opts.storePointer?.repoPointerIssuedAt ?? null,
      pointerExpiresAt: opts.storePointer?.repoPointerExpiresAt ?? null,
      appsCount: opts.siteRoot.appCount,
      development: opts.storePointer?.liveSiteDevelopment ?? true,
    },
    live: {
      pointerSequence: opts.storePointer?.liveSitePointerSeq ?? opts.siteRoot.pointerSequence,
      catalogRevision: opts.storePointer?.liveSiteRev ?? opts.siteRoot.catalogRevision,
      sourceRevision: opts.storePointer?.liveSiteSourceRevision ?? opts.siteRoot.sourceRevision,
      appsCount: opts.siteRoot.appCount,
    },
    storeSiteRoot: opts.siteRoot,
    publish: {
      executed: true,
      ok: true,
      mode: 'b2-auto-root',
      action: opts.action,
      reason: opts.reason,
      rootCid: opts.siteRoot.cid,
      manifestSha256: opts.siteRoot.manifestSha256,
      appCount: opts.siteRoot.appCount,
      source: opts.siteRoot.source,
      storageBackend: 'backblaze-b2',
      r2Used: false,
    },
    requiresOwner: false,
    ownerAction: null,
  };
  const receiptSha256 = sha256Hex(Buffer.from(JSON.stringify(body), 'utf8'));
  const receipt = { ...body, receiptSha256 };
  const resolved = path.resolve(opts.receiptPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true, mode: 0o700 });
  const tmpPath = `${resolved}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(tmpPath, 0o600);
  fs.renameSync(tmpPath, resolved);
  return receipt;
}

function collectFilesRecursive(rootDir: string, prefix = ''): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const entries = fs.readdirSync(rootDir, { withFileTypes: true }).sort((a: fs.Dirent, b: fs.Dirent) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(rootDir, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      for (const [k, v] of collectFilesRecursive(full, rel)) out.set(k, v);
    } else if (entry.isFile()) {
      out.set(rel, fs.readFileSync(full));
    }
  }
  return out;
}

/**
 * Build the static site from a local `network-awai/awai-os` checkout (`store/site/build.mjs`),
 * verify all built file digests, pack into UnixFS CARs, upload missing CARs to Yataverse,
 * and independently verify readback over `/ipfs/<root>`.
 */
export async function buildAndUploadStoreSiteFromAwaiOs(opts: {
  awaiOsDir: string;
  endpoint?: string;
  writeToken?: string | null;
  expected: ExpectedStoreRelease;
  correspondenceSnapshotPath?: string | null;
  buildNowEpochSeconds?: number | null;
  workDir?: string;
  refreshGit?: boolean;
  nowIso?: string;
  fetchImpl?: typeof fetch;
}): Promise<VerifyStoreSiteRootResult> {
  const endpointStr = opts.endpoint ?? DEFAULT_ENDPOINT;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const nowIso = opts.nowIso ?? new Date().toISOString();
  const buildScript = path.join(opts.awaiOsDir, 'store/site/build.mjs');
  if (!fs.existsSync(buildScript)) {
    return { ok: false, reason: 'awai-os-build-script-missing' };
  }

  let base: URL;
  try {
    base = assertHttpsOrigin(endpointStr);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }

  if (opts.refreshGit) {
    try {
      execFileSync('git', ['-C', opts.awaiOsDir, 'fetch', '--depth', '1', 'origin', 'main'], {
        stdio: 'pipe',
        timeout: 60_000,
      });
      execFileSync('git', ['-C', opts.awaiOsDir, 'checkout', '--detach', 'FETCH_HEAD'], {
        stdio: 'pipe',
        timeout: 30_000,
      });
    } catch (err) {
      return { ok: false, reason: `awai-os-git-refresh-failed:${err instanceof Error ? err.message : String(err)}` };
    }
  }

  const workRoot = opts.workDir ?? DEFAULT_WORK_DIR;
  fs.mkdirSync(workRoot, { recursive: true });
  const buildDir = path.join(workRoot, `build-${process.pid}-${Date.now()}`);
  fs.rmSync(buildDir, { recursive: true, force: true });

  let preparedCorrespondence: { path: string; cleanup: boolean } | null = null;
  try {
    const args = ['store/site/build.mjs', '--out', buildDir];
    if (
      typeof opts.buildNowEpochSeconds === 'number'
      && Number.isSafeInteger(opts.buildNowEpochSeconds)
      && opts.buildNowEpochSeconds > 0
    ) {
      args.push('--now', String(opts.buildNowEpochSeconds));
    }
    if (opts.correspondenceSnapshotPath && fs.existsSync(opts.correspondenceSnapshotPath)) {
      preparedCorrespondence = prepareCorrespondenceJsonPath(opts.correspondenceSnapshotPath, workRoot);
      args.push('--correspondence-json', preparedCorrespondence.path);
    }
    execFileSync(process.execPath, args, {
      cwd: opts.awaiOsDir,
      stdio: 'pipe',
      timeout: 120_000,
    });

    const files = collectFilesRecursive(buildDir);
    const manifestBytes = files.get('site-manifest.json');
    if (!files.has('index.html') || !manifestBytes) {
      return { ok: false, reason: 'built-site-missing-index-or-manifest' };
    }
    const manifestRaw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes)) as Record<string, unknown>;
    const manifest = parseStoreSiteManifest(manifestRaw);
    if (manifest.pointerSequence !== opts.expected.pointerSequence) {
      return {
        ok: false,
        reason: `built-pointer-sequence-mismatch:got=${manifest.pointerSequence},expected=${opts.expected.pointerSequence}`,
      };
    }
    if (manifest.catalogRevision !== opts.expected.catalogRevision) {
      return {
        ok: false,
        reason: `built-catalog-revision-mismatch:got=${manifest.catalogRevision},expected=${opts.expected.catalogRevision}`,
      };
    }
    if (opts.expected.sourceRevision && manifest.sourceRevision !== opts.expected.sourceRevision) {
      return {
        ok: false,
        reason: `built-source-revision-mismatch:got=${manifest.sourceRevision},expected=${opts.expected.sourceRevision}`,
      };
    }
    if (manifestRaw.files && typeof manifestRaw.files === 'object' && !Array.isArray(manifestRaw.files)) {
      for (const [name, expectedSha] of Object.entries(manifestRaw.files as Record<string, unknown>)) {
        const bytes = files.get(name);
        if (!bytes || typeof expectedSha !== 'string' || sha256Hex(bytes) !== expectedSha.toLowerCase()) {
          return { ok: false, reason: `built-file-sha256-mismatch:${name}` };
        }
      }
    }

    const packed = packFiles(files);
    const rootCid = packed.root;
    const cars = siteCars(packed.blocks);

    // Probe first so repeated runs stay idempotent even without write credentials.
    let present = false;
    try {
      const probe = await fetchImpl(new URL(`/ipfs/${rootCid}`, base).toString(), {
        method: 'GET',
        headers: { accept: 'application/vnd.ipld.raw' },
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      present = probe.status === 200;
      await probe.body?.cancel?.().catch(() => {});
    } catch {
      present = false;
    }

    if (!present) {
      const token = opts.writeToken?.trim() ?? '';
      if (!token) {
        return { ok: false, reason: 'write-token-required-for-car-upload' };
      }
      for (const batch of cars) {
        const post = await fetchImpl(new URL('/ipfs/', base).toString(), {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': CAR_CONTENT_TYPE,
          },
          body: new Uint8Array(batch.car),
          signal: AbortSignal.timeout(30_000),
        });
        await post.body?.cancel?.().catch(() => {});
        if (post.status !== 200 && post.status !== 201) {
          return { ok: false, reason: `car-upload-failed-http-${post.status}` };
        }
      }
    }

    return await verifyStoreSiteRootOnYataverse({
      cid: rootCid,
      expected: opts.expected,
      endpoint: endpointStr,
      source: 'gad-built-verified',
      nowIso,
      fetchImpl,
    });
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  } finally {
    fs.rmSync(buildDir, { recursive: true, force: true });
    if (preparedCorrespondence?.cleanup) {
      fs.rmSync(preparedCorrespondence.path, { force: true });
    }
  }
}

export async function resolveVerifiedStoreSiteRoot(opts: {
  endpoint?: string;
  explicitRootCid?: string | null;
  liveHeaderRootCid?: string | null;
  liveManifest: ParsedStoreSiteManifest | null;
  repoPointer: ParsedPointerEnvelope | null;
  repoCatalogRevision: number | null;
  receiptPath?: string | null;
  allowAutoBuildUpload?: boolean;
  awaiOsDir?: string | null;
  refreshGit?: boolean;
  writeToken?: string | null;
  correspondenceSnapshotPath?: string | null;
  workDir?: string;
  nowIso?: string;
  fetchImpl?: typeof fetch;
}): Promise<StoreSiteRootResolution> {
  const endpoint = opts.endpoint ?? DEFAULT_ENDPOINT;
  const nowIso = opts.nowIso ?? new Date().toISOString();
  const fetchImpl = opts.fetchImpl ?? fetch;
  const attempts: string[] = [];

  const repoExpected: ExpectedStoreRelease | null =
    opts.repoPointer && opts.repoCatalogRevision !== null
      ? {
          pointerSequence: opts.repoPointer.sequence,
          catalogRevision: opts.repoCatalogRevision,
          sourceRevision: opts.repoPointer.revision || null,
        }
      : null;

  // 1. Explicit root CID supplied via CLI flag.
  if (opts.explicitRootCid && repoExpected) {
    const res = await verifyStoreSiteRootOnYataverse({
      cid: opts.explicitRootCid,
      expected: repoExpected,
      endpoint,
      source: 'receipt-verified',
      nowIso,
      fetchImpl,
    });
    if (res.ok) {
      return { siteRoot: res.siteRoot, action: 'explicit-verified', reason: 'ok', attempts };
    }
    attempts.push(`explicit:${res.reason}`);
  }

  // 2. Live served root already matches repo pointer & catalog.
  const liveMatchesRepo = Boolean(
    opts.liveManifest
    && repoExpected
    && opts.liveManifest.pointerSequence === repoExpected.pointerSequence
    && opts.liveManifest.catalogRevision === repoExpected.catalogRevision
    && (!repoExpected.sourceRevision || opts.liveManifest.sourceRevision === repoExpected.sourceRevision),
  );
  if (liveMatchesRepo && opts.liveHeaderRootCid && repoExpected) {
    const res = await verifyStoreSiteRootOnYataverse({
      cid: opts.liveHeaderRootCid,
      expected: repoExpected,
      endpoint,
      source: 'live-verified',
      nowIso,
      fetchImpl,
    });
    if (res.ok) {
      return { siteRoot: res.siteRoot, action: 'live-matches-repo', reason: 'ok', attempts };
    }
    attempts.push(`live-matches-repo:${res.reason}`);
  }

  // 3. Candidate root CID recorded in an existing sync receipt (e.g. gad last-receipt.json).
  if (opts.receiptPath && repoExpected) {
    const receiptCid = extractCandidateCidFromReceipt(opts.receiptPath);
    if (receiptCid) {
      const res = await verifyStoreSiteRootOnYataverse({
        cid: receiptCid,
        expected: repoExpected,
        endpoint,
        source: 'receipt-verified',
        nowIso,
        fetchImpl,
      });
      if (res.ok) {
        return { siteRoot: res.siteRoot, action: 'receipt-verified', reason: 'ok', attempts };
      }
      attempts.push(`receipt:${res.reason}`);
    } else {
      attempts.push('receipt:no-valid-cid');
    }
  }

  // 4. Auto-build + UnixFS pack + CAR upload from awai-os when repo is ahead of live.
  const repoDiffersFromLive = Boolean(
    repoExpected
    && (
      !opts.liveManifest
      || repoExpected.pointerSequence > opts.liveManifest.pointerSequence
      || repoExpected.catalogRevision > opts.liveManifest.catalogRevision
      || (repoExpected.sourceRevision && opts.liveManifest.sourceRevision !== repoExpected.sourceRevision)
    ),
  );
  if (opts.allowAutoBuildUpload && opts.awaiOsDir && repoExpected && repoDiffersFromLive) {
    const res = await buildAndUploadStoreSiteFromAwaiOs({
      awaiOsDir: opts.awaiOsDir,
      endpoint,
      writeToken: opts.writeToken,
      expected: repoExpected,
      correspondenceSnapshotPath: opts.correspondenceSnapshotPath,
      workDir: opts.workDir,
      refreshGit: opts.refreshGit,
      nowIso,
      fetchImpl,
    });
    if (res.ok) {
      return { siteRoot: res.siteRoot, action: 'built-and-uploaded', reason: 'ok', attempts };
    }
    attempts.push(`build-upload:${res.reason}`);
  }

  // 5. Preserve currently-live verified root so storeSiteRoot stays monotonic and valid.
  if (opts.liveHeaderRootCid && opts.liveManifest) {
    const liveExpected: ExpectedStoreRelease = {
      pointerSequence: opts.liveManifest.pointerSequence,
      catalogRevision: opts.liveManifest.catalogRevision,
      sourceRevision: opts.liveManifest.sourceRevision || null,
    };
    const res = await verifyStoreSiteRootOnYataverse({
      cid: opts.liveHeaderRootCid,
      expected: liveExpected,
      endpoint,
      source: 'live-verified',
      nowIso,
      fetchImpl,
    });
    if (res.ok) {
      return {
        siteRoot: res.siteRoot,
        action: 'preserved-live-fallback',
        reason: attempts.length > 0 ? attempts.join(';') : 'repo-not-ahead-or-auto-build-disabled',
        attempts,
      };
    }
    attempts.push(`preserve-live:${res.reason}`);
  }

  return {
    siteRoot: null,
    action: 'none',
    reason: attempts.length > 0 ? attempts.join(';') : 'no-verified-root-available',
    attempts,
  };
}

function parseCliArgs(argv: string[]) {
  const pos: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      if (key === 'refresh-git') {
        flags[key] = true;
      } else {
        flags[key] = argv[i + 1] ?? '';
        i += 1;
      }
    } else {
      pos.push(arg);
    }
  }
  return { pos, flags };
}

async function main() {
  const { pos, flags } = parseCliArgs(process.argv.slice(2));
  const cmd = pos[0] ?? 'verify';
  const endpoint = typeof flags.endpoint === 'string' && flags.endpoint ? flags.endpoint : DEFAULT_ENDPOINT;
  const seq = Number(flags.seq);
  const rev = Number(flags.rev);
  const sourceRev = typeof flags['source-rev'] === 'string' && flags['source-rev'] ? flags['source-rev'] : null;

  if (!Number.isSafeInteger(seq) || seq < 0 || !Number.isSafeInteger(rev) || rev < 0) {
    throw new Error('--seq and --rev must be non-negative integers');
  }

  if (cmd === 'verify') {
    const cid = typeof flags.cid === 'string' ? flags.cid.trim() : '';
    if (!cid) throw new Error('--cid is required for verify');
    const res = await verifyStoreSiteRootOnYataverse({
      cid,
      expected: { pointerSequence: seq, catalogRevision: rev, sourceRevision: sourceRev },
      endpoint,
      source: 'receipt-verified',
    });
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    if (!res.ok) process.exitCode = 1;
    return;
  }

  if (cmd === 'build-upload') {
    const awaiOsDir = typeof flags['awai-os-dir'] === 'string' ? flags['awai-os-dir'] : '';
    if (!awaiOsDir) throw new Error('--awai-os-dir is required for build-upload');
    let buildNowEpochSeconds: number | null = null;
    if (typeof flags.now === 'string' && flags.now.trim()) {
      const parsedNow = Number(flags.now.trim());
      if (!Number.isSafeInteger(parsedNow) || parsedNow <= 0) {
        throw new Error('--now must be a positive safe integer epoch seconds value');
      }
      buildNowEpochSeconds = parsedNow;
    }
    const receiptOut =
      typeof flags['receipt-out'] === 'string' && flags['receipt-out'].trim()
        ? flags['receipt-out'].trim()
        : null;
    const res = await buildAndUploadStoreSiteFromAwaiOs({
      awaiOsDir,
      endpoint,
      writeToken: process.env.YATAVERSE_WRITE_TOKEN ?? null,
      expected: { pointerSequence: seq, catalogRevision: rev, sourceRevision: sourceRev },
      correspondenceSnapshotPath:
        typeof flags['correspondence-json'] === 'string' && flags['correspondence-json']
          ? flags['correspondence-json']
          : null,
      buildNowEpochSeconds,
      workDir: typeof flags['work-dir'] === 'string' && flags['work-dir'] ? flags['work-dir'] : DEFAULT_WORK_DIR,
      refreshGit: Boolean(flags['refresh-git']),
    });
    if (res.ok && receiptOut) {
      writeVerifiedStoreSiteReceipt({
        receiptPath: receiptOut,
        siteRoot: res.siteRoot,
        action: 'built-and-uploaded',
        reason: 'ok',
        nowIso: res.siteRoot.verifiedAt,
      });
    }
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    if (!res.ok) process.exitCode = 1;
    return;
  }

  throw new Error(`unknown command: ${cmd} (expected verify or build-upload)`);
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main().catch((err) => {
    process.stderr.write(`store-site-auto-update error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
