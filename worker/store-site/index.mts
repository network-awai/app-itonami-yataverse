// store-site: serves store.itonami.app from a verified B2-backed root with a pinned floor (AWAI-4412).
//
// The name plane (../src/names.mts) takes the root from the _dnslink TXT record. Changing that record needs a
// Cloudflare token with Zone:DNS:Edit, which we do not hold; attaching a Worker route does not.
// By default this Worker reads the latest verified `storeSiteRoot` from the B2-backed
// `https://yataverse.com/api/v1/app-store-sync` snapshot (bounded timeout, 60s plain-object cache),
// independently verifies the UnixFS directory and `site-manifest.json` over `${READ_ORIGIN}/ipfs/<cid>`
// with `verifyBlock`, enforces `pointerSequence >= MIN_POINTER_SEQUENCE`, and fails closed to `env.SITE_ROOT`
// on any error, downgrade, missing manifest, or mismatch.
//
// Blocks come from the public bytes plane and are used only when they hash to their CID. No secret, no state.
import crypto from 'node:crypto';
import { CODEC_DAG_PB, SHA2_256, parseCid, verifyBlock } from '../../src/cid.mts';
import { readFile, resolvePath } from '../../src/unixfs.mts';
import { clearNameCache, handleName } from '../src/names.mts';

export const HOST = 'store.itonami.app';
export const READ_ORIGIN = 'https://yataverse.com';
export const MAX_BLOCK_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
const DEFAULT_SYNC_TIMEOUT_MS = 5_000;
const MAX_SYNC_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 512 * 1024;
const MAX_MANIFEST_BLOCKS = 16;
const DEFAULT_ROOT_CACHE_TTL_MS = 60_000;
const FALLBACK_CACHE_TTL_MS = 15_000;
const HEX_64_RE = /^[0-9a-f]{64}$/;
const REV_HEX_RE = /^[0-9a-f]{7,64}$/i;

export type Env = {
  SITE_ROOT: string;
  MIN_POINTER_SEQUENCE?: string;
  SYNC_API_URL?: string;
  PINNED_ONLY?: string;
  ROOT_CACHE_TTL_MS?: string;
  SYNC_TIMEOUT_MS?: string;
  NAME_PLANE_MAX_FILE_BLOCKS?: string;
};

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
export type BlockReadResult = { bytes: Buffer } | { absent: true } | { error: [number, string] };
export type ResolvedSiteRoot = {
  cid: string;
  source: 'pinned' | 'b2-latest';
  pointerSequence: number | null;
  catalogRevision: number | null;
  fallbackReason: string | null;
};

// Plain-object isolate cache only (never store Promises or Responses across requests).
let rootCache: { cacheKey: string; expiresAtMs: number; value: ResolvedSiteRoot } | null = null;

/** For tests: forget cached dynamic site-root resolution. */
export function clearStoreSiteRootCache(): void {
  rootCache = null;
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function isTruthyFlag(v: string | undefined): boolean {
  return v !== undefined && /^(1|true|yes|on)$/i.test(v.trim());
}

function parseFloor(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return 0;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return Number.POSITIVE_INFINITY;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n >= 0 ? n : Number.POSITIVE_INFINITY;
}

function boundedInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function parseAllowedSyncUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.origin !== READ_ORIGIN) return null;
    if (parsed.pathname !== '/api/v1/app-store-sync') return null;
    return parsed;
  } catch {
    return null;
  }
}

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

/** The bytes plane's answer in the form `handleName` reads: bytes, absent, or an error; never unchecked bytes. */
export async function readBlock(cid: string, fetchImpl: Fetch): Promise<BlockReadResult> {
  let res: Response;
  try {
    res = await fetchImpl(`${READ_ORIGIN}/ipfs/${cid}`, {
      headers: { accept: 'application/vnd.ipld.raw' },
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 404) {
      await res.body?.cancel();
      return { absent: true };
    }
    if (res.status !== 200 || Number(res.headers.get('content-length') ?? 0) > MAX_BLOCK_BYTES) {
      await res.body?.cancel();
      return { error: [502, `block-read-failed-${res.status}`] };
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_BLOCK_BYTES || !verifyBlock(cid, bytes)) {
      return { error: [502, 'block-does-not-match-cid'] };
    }
    return { bytes };
  } catch {
    return { error: [504, 'block-read-timeout'] };
  }
}

async function readResponseBytesCapped(res: Response, maxBytes: number): Promise<Uint8Array | null> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel();
    return null;
  }
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.byteLength > maxBytes ? null : buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

function pinnedFallback(env: Env, floor: number, reason: string): ResolvedSiteRoot {
  return {
    cid: env.SITE_ROOT,
    source: 'pinned',
    pointerSequence: Number.isFinite(floor) && floor > 0 ? floor : null,
    catalogRevision: null,
    fallbackReason: reason,
  };
}

function cacheAndReturn(cacheKey: string, nowMs: number, ttlMs: number, value: ResolvedSiteRoot): ResolvedSiteRoot {
  rootCache = { cacheKey, expiresAtMs: nowMs + ttlMs, value };
  return value;
}

export async function resolveSiteRoot(
  env: Env,
  fetchImpl: Fetch,
  readBlockMemo: (cid: string) => Promise<BlockReadResult>,
  nowMs: number = Date.now(),
): Promise<ResolvedSiteRoot> {
  const floor = parseFloor(env.MIN_POINTER_SEQUENCE);
  if (isTruthyFlag(env.PINNED_ONLY)) {
    return pinnedFallback(env, floor, 'pinned-only');
  }
  if (!env.SYNC_API_URL || !env.SYNC_API_URL.trim()) {
    return pinnedFallback(env, floor, 'sync-url-not-configured');
  }
  if (!Number.isFinite(floor)) {
    return pinnedFallback(env, floor, 'invalid-min-pointer-sequence');
  }
  const syncUrl = parseAllowedSyncUrl(env.SYNC_API_URL.trim());
  if (!syncUrl) {
    return pinnedFallback(env, floor, 'sync-url-disallowed');
  }

  const cacheKey = `${env.SITE_ROOT}|${env.MIN_POINTER_SEQUENCE ?? ''}|${syncUrl.toString()}|${env.PINNED_ONLY ?? ''}`;
  if (rootCache && rootCache.cacheKey === cacheKey && nowMs < rootCache.expiresAtMs) {
    return rootCache.value;
  }

  const ttlMs = boundedInt(env.ROOT_CACHE_TTL_MS, DEFAULT_ROOT_CACHE_TTL_MS, 5_000, 300_000);
  const syncTimeoutMs = boundedInt(env.SYNC_TIMEOUT_MS, DEFAULT_SYNC_TIMEOUT_MS, 1_000, 10_000);
  const fallback = (reason: string) =>
    cacheAndReturn(cacheKey, nowMs, FALLBACK_CACHE_TTL_MS, pinnedFallback(env, floor, reason));

  let payload: unknown;
  try {
    const res = await fetchImpl(syncUrl.toString(), {
      method: 'GET',
      headers: { accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(syncTimeoutMs),
    });
    if (res.status !== 200) {
      await res.body?.cancel();
      return fallback(`sync-http-${res.status}`);
    }
    const rawBytes = await readResponseBytesCapped(res, MAX_SYNC_RESPONSE_BYTES);
    if (!rawBytes) return fallback('sync-response-too-large');
    payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBytes));
  } catch {
    return fallback('sync-fetch-or-json-failed');
  }

  if (!isPlainRecord(payload)) return fallback('sync-payload-not-object');
  if (payload.ok !== true || payload.schema !== 'awai.app-store-sync.v1') {
    return fallback('sync-schema-mismatch');
  }
  if (payload.snapshotSource !== 'b2-latest') {
    return fallback('sync-source-not-b2-latest');
  }

  const root = payload.storeSiteRoot;
  if (!isPlainRecord(root)) return fallback('missing-store-site-root');
  if (typeof root.cid !== 'string') return fallback('invalid-root-cid');
  const parsedCid = parseCid(root.cid);
  if (!parsedCid || parsedCid.version !== 1 || parsedCid.codec !== CODEC_DAG_PB || parsedCid.hashCode !== SHA2_256) {
    return fallback('root-cid-not-v1-dag-pb-sha256');
  }
  const claimedSeq = root.pointerSequence;
  const claimedRev = root.catalogRevision;
  if (typeof claimedSeq !== 'number' || !Number.isSafeInteger(claimedSeq) || claimedSeq < floor) {
    return fallback('pointer-sequence-below-floor');
  }
  if (typeof claimedRev !== 'number' || !Number.isSafeInteger(claimedRev) || claimedRev < 0) {
    return fallback('invalid-catalog-revision');
  }
  if (root.manifestSha256 !== undefined && (typeof root.manifestSha256 !== 'string' || !HEX_64_RE.test(root.manifestSha256))) {
    return fallback('invalid-manifest-sha256');
  }
  if (root.appCount !== undefined && (typeof root.appCount !== 'number' || !Number.isSafeInteger(root.appCount) || root.appCount < 1)) {
    return fallback('invalid-app-count');
  }
  if (root.sourceRevision !== undefined && (typeof root.sourceRevision !== 'string' || !REV_HEX_RE.test(root.sourceRevision))) {
    return fallback('invalid-source-revision');
  }

  // Independently verify the UnixFS directory and `site-manifest.json` from verified bytes-plane blocks.
  const load = async (cid: string): Promise<Buffer | null> => {
    const r = await readBlockMemo(cid);
    if ('error' in r) throw new Error(r.error[1]);
    return 'absent' in r ? null : r.bytes;
  };
  try {
    const dir = await resolvePath(root.cid, [], load);
    if (!dir || dir.node.type !== 'directory') return fallback('dynamic-root-not-directory');
    const entryNames = new Set((dir.node.entries ?? []).map((e: { name: string }) => e.name));
    if (!entryNames.has('index.html') || !entryNames.has('site-manifest.json')) {
      return fallback('dynamic-root-missing-required-files');
    }
    const manifestEntry = await resolvePath(root.cid, ['site-manifest.json'], load);
    if (!manifestEntry || manifestEntry.node.type !== 'file') {
      return fallback('dynamic-manifest-not-file');
    }
    const manifestBytes = await readFile(manifestEntry.node, load, {
      maxBlocks: MAX_MANIFEST_BLOCKS,
      maxBytes: MAX_MANIFEST_BYTES,
    });
    if (typeof root.manifestSha256 === 'string' && sha256Hex(manifestBytes) !== root.manifestSha256) {
      return fallback('manifest-sha256-mismatch');
    }
    const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes));
    if (!isPlainRecord(manifest)) return fallback('manifest-not-object');
    if (manifest.schema !== 'awai.store-site.v1') return fallback('manifest-schema-mismatch');
    if (manifest.pointerSequence !== claimedSeq || (manifest.pointerSequence as number) < floor) {
      return fallback('manifest-pointer-sequence-mismatch');
    }
    if (manifest.catalogRevision !== claimedRev) {
      return fallback('manifest-catalog-revision-mismatch');
    }
    if (!Array.isArray(manifest.apps) || manifest.apps.length < 1) {
      return fallback('manifest-apps-empty');
    }
    if (typeof root.appCount === 'number' && manifest.apps.length !== root.appCount) {
      return fallback('manifest-app-count-mismatch');
    }
    if (typeof root.sourceRevision === 'string' && manifest.sourceRevision !== root.sourceRevision) {
      return fallback('manifest-source-revision-mismatch');
    }
  } catch {
    return fallback('dynamic-root-verification-failed');
  }

  return cacheAndReturn(cacheKey, nowMs, ttlMs, {
    cid: root.cid,
    source: 'b2-latest',
    pointerSequence: claimedSeq,
    catalogRevision: claimedRev,
    fallbackReason: null,
  });
}

export async function handle(
  request: Request,
  env: Env,
  fetchImpl: Fetch,
  deps?: { now?: () => Date },
): Promise<Response> {
  const url = new URL(request.url);
  url.hostname = HOST; // also under the workers.dev address used to look at a root before the route points here
  url.port = '';
  const nowFn = deps?.now ?? (() => new Date());

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const answer = { Status: 0, Answer: [{ type: 16, data: `"dnslink=/ipfs/${env.SITE_ROOT}"` }] };
    const nameDeps = { now: nowFn, fetchImpl: async () => Response.json(answer) };
    return handleName(request, url, env, nameDeps, (cid: string) => readBlock(cid, fetchImpl));
  }

  // Per-request memoization avoids double-fetching blocks verified during root resolution.
  const blockMemo = new Map<string, { bytes: Buffer } | { absent: true }>();
  const memoReadBlock = async (cid: string): Promise<BlockReadResult> => {
    const hit = blockMemo.get(cid);
    if (hit) return hit;
    const res = await readBlock(cid, fetchImpl);
    if (!('error' in res)) blockMemo.set(cid, res);
    return res;
  };

  const resolved = await resolveSiteRoot(env, fetchImpl, memoReadBlock, nowFn().getTime());
  const answer = { Status: 0, Answer: [{ type: 16, data: `"dnslink=/ipfs/${resolved.cid}"` }] };
  const nameDeps = { now: nowFn, fetchImpl: async () => Response.json(answer) };
  // Ensure names.mts never serves a stale cached CID after a dynamic root update or fallback.
  clearNameCache();
  const res = await handleName(request, url, env, nameDeps, memoReadBlock);

  const headers = new Headers(res.headers);
  headers.set('x-store-site-root', resolved.cid);
  headers.set('x-store-site-root-source', resolved.source);
  if (resolved.pointerSequence !== null) {
    headers.set('x-store-site-pointer-sequence', String(resolved.pointerSequence));
  }
  const body = res.status === 204 || res.status === 304 || request.method === 'HEAD' ? null : res.body;
  return new Response(body, { status: res.status, statusText: res.statusText, headers });
}

export default { fetch: (request: Request, env: Env) => handle(request, env, (u, i) => fetch(u, i)) };
