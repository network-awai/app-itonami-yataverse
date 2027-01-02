// Worker HTTP surface for bounded, read-only, basis-pinned Ontology visualization,
// canonical graph export, and SQL/SPARQL querying on https://yataverse.com/.
//
// Top-level visualization routes:
//   GET  /                               -> Yataverse landing + immediate Ontology Viewer entry
//                                           (with ?cid=<bafy...>, loads & renders that verified snapshot)
//   GET  /ontology, GET /ontology/viewer -> Interactive Ontology Viewer HTML (?cid=<bafy...>&format=html|svg|json)
//   GET  /ontology/graph                 -> Canonical graph model (?cid=<bafy...>&format=json|dag-cbor)
//   POST /ontology/sql                   -> Read-only SQL SELECT against pinned CID or seeded snapshot
//   POST /ontology/sparql                -> Read-only SPARQL / EDN algebra against pinned CID or seeded snapshot
//
// Versioned Semantic UI operation routes (/ontology/v1/):
//   GET  /ontology/v1/schema             -> Semantic UI noun.verb operation catalog & schemas
//   GET  /ontology/v1/inspect/<cid>      -> ontology.inspect for a verified DAG-CBOR snapshot CID
//   GET  /ontology/v1/view/<cid>         -> Semantic UI HTML/SVG/JSON viewer (?format=html|svg|json)
//   POST /ontology/v1/ops/<operation>    -> invoke noun.verb operation (read-only)
//   GET  /ontology/v1/position-maps      -> RID catalog of canonical positioning maps (AWAI-4234)
//   GET  /ontology/v1/position-maps/<rid> -> full validated map + projection (400 invalid RID / 404 unknown)
//   GET  /ontology/v1/position-map?rid=...&axisSetRid=...&basis=... -> query-string variant
//   GET  /ontology/position-map[/<rid>]  -> React + deck.gl viewer (SVG fallback)
//   GET  /ontology/position-map/app.js|app.css -> viewer assets
//
// Reads blocks strictly through the Worker's readPublicBlock pipeline (5-block root+children
// closure matching verifyOntologySnapshot), enforces READ_DENY_CIDS 451 / 503 fail-closed
// across every route (including seeded & stateless CARs), and enforces strict DoS bounds.

import { WORKER_SNAPSHOT_LIMITS } from '../../src/osdk/snapshot-limits.mts';
import crypto from 'node:crypto';
import { parseCid, verifyBlock, CODEC_DAG_CBOR, SHA2_256 } from '../../src/cid.mts';
import { verifyWritableBlock } from '../../src/block.mts';
import { DagCborError } from '../../src/dag-cbor.mts';
import { CarError } from '../../src/car.mts';
import {
  ONTOLOGY_SNAPSHOT_SCHEMA,
  checkOntologyFacts,
  checkSnapshotBudget,
  checkPackedFacts,
  checkSnapshotStorage,
  snapshotPayloadBudget,
  fromDagCborSafe,
  ontologySnapshotRootLinks,
  verifyOntologySnapshot,
  ROW_PROVENANCE,
  attachProvenance,
  OntologyError,
} from '../../src/ontology.mts';
import { SqlError } from '../../src/ontology-sql.mts';
import { SparqlError } from '../../src/ontology-sparql.mts';
import {
  VIEWER_CLIENT_SCRIPT,
  getOntologySchema,
  getOperationSpec,
  invokeOntologyOperation,
  renderOntologyViewer,
  buildOntologyGraph,
  encodeOntologyGraphDagCbor,
  renderYataverseHomeHtml,
  createDefaultOntologySnapshot,
} from '../../src/ontology-viewer.mts';
import { DENY_INVALID_ERROR } from './read-deny.mts';
import {
  createCloudflareEdgeSegmentCache,
  type EdgeSegmentCache,
} from './b2-range.mts';
import { FOUNDRY_ONTOLOGIES_PATH, handleFoundryOntology } from './foundry-ontology.mts';
import { POSITION_MAP_CATALOG, getPositionMapDetail, positionMapCatalogEntry } from '../../ontology/position-map/position-map.mts';
import { renderPositionMapSvgFallback } from '../../web/generated/position-map-assets.generated.mts';
import { renderPositionMapSvgFallbackForMap } from '../../web/src/position-map/svg-fallback.mts';
import { buildAtgLayout, isAtgLayoutMode, ATG_LAYOUT_DECLARATION } from '../../ontology/atg-layout/atg-layout.mts';
import { VIEWER_SQL_WORKER_JS } from '../../web/generated/viewer-assets.generated.mts';
import { handleCatalogWiki, isCatalogWikiRoute } from './catalog-wiki.mts';
import { isKeishichoTwinRoute, handleKeishichoTwin } from './keishicho-twin.mts';
import { isHyakkaLiveRoute, handleHyakkaLive } from './hyakka-live.mts';
import { isAppStoreSyncRoute, handleAppStoreSync } from './app-store-sync.mts';
import {
  KINYU_HOJIN_MAP_DATA_PATH,
  KINYU_HOJIN_MAP_JSON_ALIAS,
  handleKinyuHojinMap,
  isKinyuHojinMapRoute,
} from './kinyu-hojin-map.mts';
import { isPrivateTwinRoute, handlePrivateTwin } from './private-twin.mts';
import { encodeCarV1, CAR_CONTENT_TYPE } from '../../src/car.mts';
import { YATAVERSE_BASEMAP_MANIFEST } from '../../ontology/geo-basemap/basemap-manifest.mts';
import {
  evaluateCosmicScaleFrame,
  isCosmicScaleId,
  parseStrictCosmicTime,
} from '../../ontology/cosmic-frame/cosmic-ephemeris.mts';
import {
  COSMIC_CATALOG_MANIFEST,
  normalizeCatalogScaleToken,
  selectCatalogsForActiveScale,
} from '../../ontology/cosmic-frame/cosmic-catalog-manifest.mts';
import {
  L0_DOMAIN_SHARDS_MANIFEST,
  selectL0DomainShardsByDomain,
} from '../../ontology/geo-domains/l0-domain-shards-manifest.mts';
import {
  REALTIME_MANIFEST_PATH,
  REALTIME_SNAPSHOT_PATH,
  handleRealtimeTelemetry,
  isRealtimeTelemetryRoute,
} from './realtime-telemetry.mts';
import {
  ACTIVITY_LEDGER_PATH,
  handleActivityLedger,
  isActivityLedgerRoute,
} from './activity-ledger.mts';
import {
  SUB_EARTH_BUILDINGS_INDEX_PATH,
  SUB_EARTH_BUILDING_BIM_PATH,
  SUB_EARTH_BUILDING_BIM_PREFIX,
  SUB_EARTH_BUILDING_LIFECYCLE_PATH,
  SUB_EARTH_BUILDING_LIFECYCLE_PREFIX,
  SUB_EARTH_DYNAMIC_SNAPSHOT_PATH,
  SUB_EARTH_GLOBAL_WEATHER_PATH,
  SUB_EARTH_GLOBAL_WEATHER_PREFIX,
  SUB_EARTH_OBJECT_PATH,
  SUB_EARTH_OBJECT_PREFIX,
  SUB_EARTH_REGIONS_MANIFEST_PATH,
  SUB_EARTH_REGION_PREFIX,
  SUB_EARTH_TILES_MANIFEST_PATH,
  handleSubEarth,
  isSubEarthRoute,
} from './sub-earth.mts';
import { renderEarthMapSvgString } from '../../web/src/earth-map/svg-fallback.mts';
import { SPA_HTML, SPA_MAP_HTML, SPA_JS, SPA_CSS, SPA_VIEWER_HTML, SPA_POSITION_MAP_HTML, SPA_WORKBENCH_HTML } from '../../web/generated/spa-assets.generated.mts';
import {
  applyReadOnlyCorsHeaders,
  handleReadOnlyCorsPreflight,
  isAllowedBrowserOrigin,
} from '../../src/osdk/cors.mts';

export const ONTOLOGY_PREFIX = '/ontology/v1/';
export const EARTH_MAP_PATH = '/ontology/map';
export const EARTH_MAP_ALIAS_PATH = '/map';
export const GEO_BASEMAP_MANIFEST_PATH = '/ontology/v1/geo/basemap-manifest';
export const GEO_DOMAIN_SHARDS_MANIFEST_PATH = '/ontology/v1/geo/domain-shards-manifest';
export const COSMIC_FRAME_PATH = '/ontology/v1/cosmic/frame';
export const COSMIC_CATALOG_MANIFEST_PATH = '/ontology/v1/cosmic/catalog-manifest';
export const POSITION_MAP_PATH = '/ontology/position-map';
export const VIEWER_PATH = '/ontology/viewer';
export const TENSOR_LAYOUT_PATH = '/ontology/v1/tensor-layout';
export const MAX_OP_BODY_BYTES = 256 * 1024;
export const SNAPSHOT_CACHE_HEADER = 'yataverse-snapshot-cache';
export const ONTOLOGY_CACHE_HITS_HEADER = 'yataverse-ontology-cache-hits';
export const ONTOLOGY_CACHE_MISSES_HEADER = 'yataverse-ontology-cache-misses';
export const ONTOLOGY_BLOCK_CACHE_CONTROL = 'public, max-age=31536000, immutable';
const HEADER_ONTOLOGY_CACHE_CID = 'x-yataverse-cid';
export const SNAPSHOT_CACHE_MAX_ENTRIES = 8;
export const SNAPSHOT_CACHE_MAX_BYTES = 32 * 1024 * 1024;
export const ONTOLOGY_FETCH_DEFAULT_CONCURRENCY = 6;
export const ONTOLOGY_FETCH_MIN_CONCURRENCY = 1;
export const ONTOLOGY_FETCH_MAX_CONCURRENCY = 6;
const DAG_CBOR_CT = 'application/vnd.ipld.dag-cbor';

/** Production default for bare ontology routes. Pinned CIDs still load explicitly. */
export const DEFAULT_ONTOLOGY_BASIS_CID = 'bafyreiaeuorhqpwue6kob7vofskgcillcu5zjmhu4fhxgqwz6jwuvgmjsu';

const COMPOSITE_SHARD_TABLE = 'Msc2020Shard';

export { FOUNDRY_SNAPSHOT_LIMITS, WORKER_SNAPSHOT_LIMITS } from '../../src/osdk/snapshot-limits.mts';

export const WORKER_SQL_LIMITS = Object.freeze({
  maxQueryBytes: 8 * 1024,
  maxScanRows: 20_000,
  maxResultRows: 10_000,
  maxOutputBytes: 4 * 1024 * 1024,
});

export const WORKER_SPARQL_LIMITS = Object.freeze({
  maxQueryBytes: 8 * 1024,
  maxScanSteps: 50_000,
  maxSolutions: 500,
  maxOutputBytes: 256 * 1024,
});

// Bounded module-level LRU cache of verified immutable snapshots keyed by (storeScope, basisCid, limitsSignature).
// Content-addressed snapshots are immutable; READ_DENY_CIDS is re-checked on every cache hit.
const snapshotCache = new Map();
let snapshotCacheBytes = 0;
let snapshotCacheHits = 0;
let snapshotCacheMisses = 0;

function limitsSignature(limits) {
  return [
    limits.maxObjectTypes ?? '',
    limits.maxConnectors ?? '',
    limits.maxFacts ?? '',
    limits.maxQuads ?? '',
    limits.maxJoins ?? '',
    limits.maxJoinedRows ?? '',
    limits.maxBranches ?? '',
    limits.maxBranchEdits ?? '',
    limits.maxBlocks ?? '',
    limits.maxBytes ?? '',
  ].join(':');
}

function cacheGet(key) {
  const entry = snapshotCache.get(key);
  if (!entry) return null;
  snapshotCache.delete(key);
  snapshotCache.set(key, entry);
  snapshotCacheHits += 1;
  return entry;
}

function cacheSet(key, entry) {
  // Charge the logical source as well as the retained compressed bytes.
  entry.weight = entry.bytes + (entry.packedFacts?.size ?? 0);
  if (entry.weight > SNAPSHOT_CACHE_MAX_BYTES) return;
  const existing = snapshotCache.get(key);
  if (existing) {
    snapshotCacheBytes -= existing.weight;
    snapshotCache.delete(key);
  }
  while (
    snapshotCache.size > 0
    && (snapshotCache.size >= SNAPSHOT_CACHE_MAX_ENTRIES || snapshotCacheBytes + entry.weight > SNAPSHOT_CACHE_MAX_BYTES)
  ) {
    const oldestKey = snapshotCache.keys().next().value;
    const oldest = snapshotCache.get(oldestKey);
    snapshotCache.delete(oldestKey);
    snapshotCacheBytes -= oldest.weight;
  }
  snapshotCache.set(key, entry);
  snapshotCacheBytes += entry.weight;
}

export function clearSnapshotCache() {
  snapshotCache.clear();
  snapshotCacheBytes = 0;
  snapshotCacheHits = 0;
  snapshotCacheMisses = 0;
}

export function getSnapshotCacheStats() {
  return {
    entries: snapshotCache.size,
    bytes: snapshotCacheBytes,
    hits: snapshotCacheHits,
    misses: snapshotCacheMisses,
    maxEntries: SNAPSHOT_CACHE_MAX_ENTRIES,
    maxBytes: SNAPSHOT_CACHE_MAX_BYTES,
  };
}

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-store',
};

const VIEWER_SCRIPT_SHA256 = crypto.createHash('sha256').update(VIEWER_CLIENT_SCRIPT, 'utf8').digest('base64');
const BASE_CSP = "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; style-src 'unsafe-inline'; img-src 'self' data:;";
export const HOME_CSP = `${BASE_CSP} script-src 'none';`;
export const VIEWER_CSP = `${BASE_CSP} script-src 'sha256-${VIEWER_SCRIPT_SHA256}'; connect-src 'self';`;
export const VIEWER_APP_CSP =
  "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://yataverse.com;";
export const POSITION_MAP_CSP =
  "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://yataverse.com;";
export const WORKBENCH_CSP =
  "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://yataverse.com;";
export const SVG_CSP = "default-src 'none'; base-uri 'none'; frame-ancestors 'none';";
export const SPA_CSP =
  "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; worker-src 'self'; connect-src 'self' https://yataverse.com;";
export const SPA_PATH = '/app';

const jsonRes = (status, body, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extra } });

const failRes = (status, error, detail, extra = {}) =>
  jsonRes(status, { ok: false, error, ...(detail ? { detail } : {}) }, extra);

class LoaderHttpError extends Error {
  constructor(status, code, headers = {}) {
    super(code);
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

export function isOntologyRoute(pathname) {
  return pathname === '/'
    || isCatalogWikiRoute(pathname)
    || isKeishichoTwinRoute(pathname)
    || pathname === '/app'
    || pathname.startsWith('/app/')
    || pathname === EARTH_MAP_PATH
    || pathname === EARTH_MAP_PATH + '/'
    || pathname === EARTH_MAP_PATH + '/app.js'
    || pathname === EARTH_MAP_PATH + '/app.css'
    || pathname === EARTH_MAP_ALIAS_PATH
    || pathname === EARTH_MAP_ALIAS_PATH + '/'
    || pathname === '/ontology'
    || pathname === '/ontology/'
    || pathname === '/ontology/viewer'
    || pathname === '/ontology/viewer/app.js'
    || pathname === '/ontology/viewer/app.css'
    || pathname === '/ontology/viewer/sql-worker.js'
    || pathname === '/ontology/v1/snapshot-car'
    || pathname === POSITION_MAP_PATH
    || pathname.startsWith(POSITION_MAP_PATH + '/')
    || isKinyuHojinMapRoute(pathname)
    || pathname === '/ontology/workbench'
    || pathname === '/ontology/workbench/'
    || pathname === '/ontology/workbench/app.js'
    || pathname === '/ontology/workbench/app.css'
    || isPrivateTwinRoute(pathname)
    || pathname === '/ontology/graph'
    || pathname === '/ontology/sql'
    || pathname === '/ontology/sparql'
    || pathname.startsWith(ONTOLOGY_PREFIX)
    || pathname === FOUNDRY_ONTOLOGIES_PATH
    || pathname.startsWith(FOUNDRY_ONTOLOGIES_PATH + '/');
}

/**
 * Canonical synthetic internal URL for an immutable CIDv1 sha2-256 ontology block.
 * Strictly rejects CIDv0, non-sha2-256, malformed strings, or mutable names.
 */
export function ontologyBlockCacheUrl(cid: string): string {
  const parsed = parseCid(cid);
  if (!parsed || parsed.version !== 1 || parsed.hashCode !== SHA2_256) {
    throw new LoaderHttpError(400, 'invalid-basis-cid');
  }
  return `https://ontology-cache.yataverse.internal/v1/block/${cid}`;
}

function isEdgeCacheLike(candidate: unknown): candidate is EdgeSegmentCache {
  return Boolean(
    candidate
    && typeof (candidate as EdgeSegmentCache).match === 'function'
    && typeof (candidate as EdgeSegmentCache).put === 'function',
  );
}

/**
 * Resolve optional L0 Edge Cache seam for immutable public ontology blocks:
 * 1. Env opt-out (`ONTOLOGY_DISABLE_EDGE_CACHE=1|true`) -> null
 * 2. Explicit `storeCtx.edgeCache` (null/false disables; `{ match, put }` injects cache/mock)
 * 3. Explicit `storeCtx.deps?.edgeCache` (matches `snapshot-v2.mts` `deps.edgeCache` convention)
 * 4. Default `caches.default` via `createCloudflareEdgeSegmentCache()` (null in Node)
 */
export function resolveOntologyEdgeCache(storeCtx, limits = WORKER_SNAPSHOT_LIMITS): EdgeSegmentCache | null {
  // Only cache immutable public v1 snapshots; never let Foundry objectPayload
  // / authorized API loads populate or read the public v1 edge cache.
  if (limits && typeof limits === 'object' && 'objectPayload' in limits && limits.objectPayload) {
    return null;
  }
  const disabled = storeCtx?.env?.ONTOLOGY_DISABLE_EDGE_CACHE;
  if (disabled === true || disabled === '1' || disabled === 'true') {
    return null;
  }
  if (storeCtx && 'edgeCache' in storeCtx) {
    const candidate = storeCtx.edgeCache;
    if (candidate === null || candidate === false) return null;
    if (isEdgeCacheLike(candidate)) return candidate;
  }
  const deps = storeCtx?.deps;
  if (deps && 'edgeCache' in deps) {
    const candidate = deps.edgeCache;
    if (candidate === null || candidate === false) return null;
    if (isEdgeCacheLike(candidate)) return candidate;
  }
  try {
    return createCloudflareEdgeSegmentCache();
  } catch {
    return null;
  }
}

/**
 * Resolve bounded per-request fetch concurrency for immutable ontology block and
 * composite-shard reads. Clamped to [1, 6] to match Cloudflare Workers' 6
 * simultaneous outgoing connection limit and stay safely under subrequest caps.
 */
export function resolveOntologyFetchConcurrency(storeCtx): number {
  const raw = storeCtx?.fetchConcurrency
    ?? storeCtx?.deps?.fetchConcurrency
    ?? storeCtx?.env?.ONTOLOGY_FETCH_CONCURRENCY;
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    return ONTOLOGY_FETCH_DEFAULT_CONCURRENCY;
  }
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(n)) {
    return ONTOLOGY_FETCH_DEFAULT_CONCURRENCY;
  }
  return Math.max(ONTOLOGY_FETCH_MIN_CONCURRENCY, Math.min(ONTOLOGY_FETCH_MAX_CONCURRENCY, Math.trunc(n)));
}

interface ConcurrencyLimiter {
  readonly limit: number;
  run<T>(fn: () => Promise<T>): Promise<T>;
}

function createConcurrencyLimiter(limit: number): ConcurrencyLimiter {
  const max = Math.max(ONTOLOGY_FETCH_MIN_CONCURRENCY, Math.min(ONTOLOGY_FETCH_MAX_CONCURRENCY, Math.trunc(limit)));
  let active = 0;
  const waiters: Array<() => void> = [];
  const acquire = (): Promise<void> => {
    if (active < max) {
      active += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      waiters.push(() => {
        active += 1;
        resolve();
      });
    });
  };
  const release = () => {
    active -= 1;
    const next = waiters.shift();
    if (next) next();
  };
  return {
    limit: max,
    async run<T>(fn: () => Promise<T>): Promise<T> {
      await acquire();
      try {
        return await fn();
      } finally {
        release();
      }
    },
  };
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const cap = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  const errors = new Array<unknown>(items.length);
  const failed = new Uint8Array(items.length);
  let nextIndex = 0;
  let stopDispatch = false;

  const runWorker = async () => {
    for (;;) {
      if (stopDispatch) return;
      const index = nextIndex;
      if (index >= items.length) return;
      nextIndex += 1;
      try {
        results[index] = await worker(items[index], index);
      } catch (err) {
        errors[index] = err;
        failed[index] = 1;
        stopDispatch = true;
        return;
      }
    }
  };

  await Promise.all(Array.from({ length: cap }, () => runWorker()));
  for (let i = 0; i < items.length; i += 1) {
    if (failed[i]) throw errors[i];
  }
  return results;
}

type RawBlockOutcome =
  | { kind: 'ok'; bytes: Uint8Array; fromEdgeCache: boolean }
  | { kind: 'absent' }
  | { kind: 'denied'; status: number; code: string }
  | { kind: 'error'; status: number; code: string };

interface LoadSession {
  readonly concurrency: number;
  readonly limiter: ConcurrencyLimiter;
  readonly blockFetches: Map<string, Promise<RawBlockOutcome>>;
  readonly edgePutCids: Set<string>;
}

function createLoadSession(storeCtx): LoadSession {
  const concurrency = resolveOntologyFetchConcurrency(storeCtx);
  return {
    concurrency,
    limiter: createConcurrencyLimiter(concurrency),
    blockFetches: new Map(),
    edgePutCids: new Set(),
  };
}

function createLoadMeta() {
  return {
    cache: null as 'hit' | 'miss' | null,
    edgeCacheHits: 0,
    edgeCacheMisses: 0,
  };
}

function recordLruOutcome(metaOut, outcome: 'hit' | 'miss') {
  if (!metaOut) return;
  if (outcome === 'miss') {
    metaOut.cache = 'miss';
  } else if (metaOut.cache === null) {
    metaOut.cache = 'hit';
  }
}

function recordEdgeHit(metaOut) {
  if (!metaOut) return;
  metaOut.edgeCacheHits = (metaOut.edgeCacheHits ?? 0) + 1;
}

function recordEdgeMiss(metaOut) {
  if (!metaOut) return;
  metaOut.edgeCacheMisses = (metaOut.edgeCacheMisses ?? 0) + 1;
}

function cacheTelemetryHeaders(metaOut, { includeEdgeCounts = false } = {}) {
  const headers: Record<string, string> = {};
  if (metaOut?.cache) {
    headers[SNAPSHOT_CACHE_HEADER] = metaOut.cache;
  }
  if (includeEdgeCounts || (metaOut && ((metaOut.edgeCacheHits ?? 0) > 0 || (metaOut.edgeCacheMisses ?? 0) > 0))) {
    headers[ONTOLOGY_CACHE_HITS_HEADER] = String(metaOut?.edgeCacheHits ?? 0);
    headers[ONTOLOGY_CACHE_MISSES_HEADER] = String(metaOut?.edgeCacheMisses ?? 0);
  }
  return headers;
}

async function readBoundedResponseBytes(res: Response, maxBytes: number): Promise<Uint8Array | null> {
  const declaredRaw = res.headers.get('content-length');
  if (declaredRaw !== null) {
    const trimmed = declaredRaw.trim();
    if (!/^\d{1,15}$/.test(trimmed)) {
      await res.body?.cancel?.().catch(() => {});
      return null;
    }
    const declared = Number(trimmed);
    if (!Number.isSafeInteger(declared) || declared > maxBytes) {
      await res.body?.cancel?.().catch(() => {});
      return null;
    }
  }
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.length <= maxBytes ? buf : null;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      total += chunk.length;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(chunk);
    }
  } catch {
    await reader.cancel().catch(() => {});
    return null;
  }
  if (declaredRaw !== null && total !== Number(declaredRaw.trim())) {
    return null;
  }
  if (chunks.length === 1) return chunks[0];
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

async function readEdgeCachedBlock(
  edgeCache: EdgeSegmentCache,
  cid: string,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const keyUrl = ontologyBlockCacheUrl(cid);
  let res: Response | undefined;
  try {
    res = await edgeCache.match(keyUrl);
  } catch {
    return null;
  }
  if (!res) return null;
  if (res.status !== 200) {
    await res.body?.cancel?.().catch(() => {});
    return null;
  }
  const taggedCid = res.headers.get(HEADER_ONTOLOGY_CACHE_CID);
  if (taggedCid !== null && taggedCid !== cid) {
    await res.body?.cancel?.().catch(() => {});
    return null;
  }
  const bytes = await readBoundedResponseBytes(res, maxBytes);
  if (!bytes) return null;
  // Fail-closed SHA-256 / CID check against corrupt or tampered edge cache entries.
  // A mismatch falls back to B2 and self-heals on valid verified readback.
  if (!verifyBlock(cid, bytes)) return null;
  return bytes;
}

async function putEdgeCachedBlock(
  edgeCache: EdgeSegmentCache,
  cid: string,
  bytes: Uint8Array,
): Promise<void> {
  const keyUrl = ontologyBlockCacheUrl(cid);
  // Clone bytes into a detached Uint8Array copy so Response consumption never mutates caller buffers.
  const response = new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      'content-type': DAG_CBOR_CT,
      'content-length': String(bytes.length),
      'cache-control': ONTOLOGY_BLOCK_CACHE_CONTROL,
      etag: `"${cid}"`,
      [HEADER_ONTOLOGY_CACHE_CID]: cid,
    },
  });
  try {
    await edgeCache.put(keyUrl, response);
  } catch {
    // Best-effort cache write: verified snapshot read still succeeds.
  }
}

/** Fail-closed check for a list of CIDs against READ_DENY_CIDS. */
function assertCidsAllowed(cids, storeCtx) {
  if (storeCtx.readDenyInvalid) {
    throw new LoaderHttpError(503, DENY_INVALID_ERROR, storeCtx.denyHeaders);
  }
  if (typeof storeCtx.readDenied !== 'function') return;
  for (const cid of cids) {
    const denied = storeCtx.readDenied(cid);
    if (denied) throw new LoaderHttpError(denied[0], denied[1], storeCtx.denyHeaders);
  }
}

/**
 * Load and verify the ontology snapshot root and declared DAG-CBOR child blocks from store.
 * Consistent with verifyOntologySnapshot closure policy: does NOT traverse external parentBasis
 * chains, enforces READ_DENY_CIDS on root, all child CIDs, and parentBasis (when declared),
 * performs 1x SHA-256 + 1x canonical DAG-CBOR decode per block, and caches verified immutable
 * snapshots in a bounded LRU keyed by (storeScope, basisCid, limitsSignature).
 */
export async function loadSnapshotFromStore(cid, storeCtx, limits = WORKER_SNAPSHOT_LIMITS, metaOut = null) {
  return loadSnapshotFromStoreWithSession(cid, storeCtx, limits, metaOut, null);
}

async function loadSnapshotFromStoreWithSession(
  cid,
  storeCtx,
  limits = WORKER_SNAPSHOT_LIMITS,
  metaOut = null,
  sessionInput: LoadSession | null = null,
) {
  if (storeCtx.readDenyInvalid) {
    throw new LoaderHttpError(503, DENY_INVALID_ERROR, storeCtx.denyHeaders);
  }
  const parsed = parseCid(cid);
  if (!parsed || parsed.version !== 1 || parsed.codec !== CODEC_DAG_CBOR || parsed.hashCode !== SHA2_256) {
    throw new LoaderHttpError(400, 'invalid-basis-cid');
  }
  assertCidsAllowed([cid], storeCtx);
  if (!storeCtx.hasStore) throw new LoaderHttpError(503, 'store-not-configured');

  const cacheKey = `${storeCtx.storeScope ?? 'default'}|${cid}|${limitsSignature(limits)}`;
  const cached = cacheGet(cacheKey);
  if (cached) {
    assertCidsAllowed(cached.allCids, storeCtx);
    // Recheck admission limits for this route so
    // public and Foundry reads can share verified blocks without sharing limits.
    const budget = snapshotPayloadBudget(limits, cached.snapshot.blockCids);
    checkSnapshotStorage(budget, cached.bytes, cached.projectionBytes);
    checkSnapshotBudget(budget, cached.bytes, cached.quadCount, cached.packedRdf, cached.packedFacts);
    checkPackedFacts(budget, cached.packedFacts);
    checkOntologyFacts(cached.factCount, limits, budget);
    recordLruOutcome(metaOut, 'hit');
    return cached.snapshot;
  }
  snapshotCacheMisses += 1;
  recordLruOutcome(metaOut, 'miss');

  const session = sessionInput ?? createLoadSession(storeCtx);
  const edgeCache = resolveOntologyEdgeCache(storeCtx, limits);
  const pendingEdgePuts: Array<{ cid: string; bytes: Uint8Array }> = [];

  const fetchOne = async (targetCid: string, isRoot: boolean, maxReadBytes: number): Promise<Uint8Array> => {
    // Enforce READ_DENY_CIDS strictly BEFORE any session dedup lookup, edge cache lookup, or B2 fetch.
    assertCidsAllowed([targetCid], storeCtx);
    if (maxReadBytes < 0) throw new OntologyError('limit-exceeded', `maxBytes (${maxReadBytes})`);

    const fetchKey = `${targetCid}|${edgeCache ? '1' : '0'}|${maxReadBytes}`;
    const existing = session.blockFetches.get(fetchKey);
    let outcome: RawBlockOutcome;
    if (existing) {
      // Never hold a concurrency limiter slot while awaiting a deduplicated fetch.
      outcome = await existing;
      if (outcome.kind === 'ok' && edgeCache) {
        recordEdgeHit(metaOut);
      }
    } else {
      const promise: Promise<RawBlockOutcome> = session.limiter.run(async (): Promise<RawBlockOutcome> => {
        // Re-check READ_DENY_CIDS defensively before any I/O.
        assertCidsAllowed([targetCid], storeCtx);
        if (edgeCache) {
          const cachedBytes = await readEdgeCachedBlock(edgeCache, targetCid, maxReadBytes);
          if (cachedBytes !== null) {
            return { kind: 'ok', bytes: cachedBytes, fromEdgeCache: true };
          }
        }
        const r = await storeCtx.readPublicBlock(targetCid);
        if (r.denied) return { kind: 'denied', status: r.error[0], code: r.error[1] };
        if (r.error) return { kind: 'error', status: r.error[0], code: r.error[1] };
        if (r.absent) return { kind: 'absent' };
        return { kind: 'ok', bytes: r.bytes, fromEdgeCache: false };
      });
      session.blockFetches.set(fetchKey, promise);
      outcome = await promise;
      if (outcome.kind === 'ok' && outcome.fromEdgeCache) {
        recordEdgeHit(metaOut);
      } else if (edgeCache) {
        recordEdgeMiss(metaOut);
      }
    }

    if (outcome.kind === 'denied') throw new LoaderHttpError(outcome.status, outcome.code, storeCtx.denyHeaders);
    if (outcome.kind === 'error') throw new LoaderHttpError(outcome.status, outcome.code);
    if (outcome.kind === 'absent') {
      throw new LoaderHttpError(isRoot ? 404 : 502, isRoot ? 'ontology-snapshot-not-found' : `closure-incomplete:${targetCid}`);
    }
    if (outcome.bytes.length > maxReadBytes) throw new OntologyError('limit-exceeded', `maxBytes (${maxReadBytes})`);
    if (edgeCache && !outcome.fromEdgeCache && !session.edgePutCids.has(targetCid)) {
      pendingEdgePuts.push({ cid: targetCid, bytes: outcome.bytes });
    }
    return outcome.bytes;
  };
  const verify = (targetCid: string, bytes: Uint8Array) => {
    const verified = verifyWritableBlock(targetCid, bytes);
    if (verified.error) throw new LoaderHttpError(400, `invalid-block:${verified.error}`);
    return { ...verified, bytes };
  };

  const rootBytes = await fetchOne(cid, true, limits.maxBytes);
  const rootVerified = verify(cid, rootBytes);
  let rootDecoded;
  try { rootDecoded = fromDagCborSafe(rootVerified.value); }
  catch (e) {
    if (e instanceof DagCborError) throw new LoaderHttpError(400, `not-canonical-dag-cbor:${e.code}`);
    throw e;
  }
  if (!rootDecoded || typeof rootDecoded !== 'object' || rootDecoded.schema !== ONTOLOGY_SNAPSHOT_SCHEMA || rootDecoded.version !== 1) {
    throw new OntologyError('invalid-snapshot-schema', String(rootDecoded?.schema));
  }

  const { children, parentBasisCid } = ontologySnapshotRootLinks(rootDecoded);
  const childCids = [...new Set(Object.values(children))];
  const deniedCheckCids = parentBasisCid ? [...childCids, parentBasisCid] : childCids;
  assertCidsAllowed(deniedCheckCids, storeCtx);

  const blocks = new Map([[cid, rootBytes]]);
  const preverified = new Map<string, ReturnType<typeof verify> & { decodedSafe?: unknown }>();
  preverified.set(cid, { ...rootVerified, decodedSafe: rootDecoded });
  const budget = snapshotPayloadBudget(limits, children);
  let totalBytes = rootBytes.length;
  let projectionBytes = 0;
  checkSnapshotStorage(budget, totalBytes, 0);
  const dedicated = Object.values(children).filter(child => child === children.quads).length === 1;
  const childCidsToFetch = childCids.filter((childCid) => !blocks.has(childCid));
  const fetchedChildren = await mapWithConcurrency(
    childCidsToFetch,
    session.concurrency,
    (childCid) => fetchOne(childCid, false, budget.maxBytes),
  );
  for (let i = 0; i < childCidsToFetch.length; i += 1) {
    const childCid = childCidsToFetch[i];
    const b = fetchedChildren[i];
    totalBytes += b.length;
    if (dedicated && childCid === children.quads) projectionBytes = b.length;
    checkSnapshotStorage(budget, totalBytes, projectionBytes);
    blocks.set(childCid, b);
    // Leave the large arrays to the verifier's incremental decoder.
    if (childCid === children.quads || (budget !== limits && childCid === children.facts)) continue;
    preverified.set(childCid, verify(childCid, b));
  }
  const snapshot = verifyOntologySnapshot(blocks, {
    rootCid: cid,
    expectedBasisCid: cid,
    limits,
    preverified,
  });
  const packedFacts = snapshot.packedFacts && { ...snapshot.packedFacts };
  if (packedFacts) {
    assertCidsAllowed([packedFacts.contentCid], storeCtx);
    deniedCheckCids.push(packedFacts.contentCid);
  }
  const packedRdf = snapshot.packedRdf && { ...snapshot.packedRdf };
  if (packedRdf) {
    assertCidsAllowed([packedRdf.contentCid], storeCtx);
    deniedCheckCids.push(packedRdf.contentCid);
  }
  if (edgeCache && pendingEdgePuts.length > 0) {
    const seen = new Set<string>();
    const toPut = pendingEdgePuts.filter((entry) => {
      if (seen.has(entry.cid) || session.edgePutCids.has(entry.cid)) return false;
      seen.add(entry.cid);
      return true;
    });
    if (toPut.length > 0) {
      assertCidsAllowed(toPut.map((entry) => entry.cid), storeCtx);
      for (const entry of toPut) session.edgePutCids.add(entry.cid);
      await mapWithConcurrency(
        toPut,
        session.concurrency,
        (entry) => session.limiter.run(() => putEdgeCachedBlock(edgeCache, entry.cid, entry.bytes)),
      );
    }
  }
  cacheSet(cacheKey, {
    snapshot, packedRdf, packedFacts,
    projectionBytes: packedRdf ? projectionBytes : 0,
    factCount: snapshot.stats.facts, quadCount: snapshot.stats.quads,
    bytes: totalBytes,
    allCids: [cid, ...deniedCheckCids],
  });
  return snapshot;
}

/**
 * Materialize a small root snapshot's verified shard references into the SQL
 * table catalog. Every shard is loaded through the same public block path and
 * worker limits, so READ_DENY_CIDS and content verification remain fail-closed.
 */
export async function materializeComposedSnapshot(snapshot, storeCtx, metaOut = null) {
  return materializeComposedSnapshotWithSession(snapshot, storeCtx, metaOut, null);
}

async function materializeComposedSnapshotWithSession(
  snapshot,
  storeCtx,
  metaOut = null,
  sessionInput: LoadSession | null = null,
) {
  const shardTable = snapshot.datasetTables?.[COMPOSITE_SHARD_TABLE];
  if (!shardTable || !Array.isArray(shardTable.rows) || shardTable.rows.length === 0) return snapshot;
  assertCidsAllowed([], storeCtx);
  const shardRefs: Array<{ basisCid: string; tableName: string; tableKey: string }> = [];
  for (const ref of shardTable.rows) {
    const basisCid = String(ref?.basisCid ?? '');
    const tableName = String(ref?.tableName ?? '');
    if (!basisCid || !tableName) throw new LoaderHttpError(400, 'invalid-composite-shard');
    assertCidsAllowed([basisCid], storeCtx);
    assertValidDagCborBasisCid(basisCid);
    shardRefs.push({ basisCid, tableName, tableKey: tableName.toLowerCase() });
  }
  const session = sessionInput ?? createLoadSession(storeCtx);
  const uniqueShardCids = [...new Set(shardRefs.map((ref) => ref.basisCid))];
  const loadedShards = await mapWithConcurrency(
    uniqueShardCids,
    session.concurrency,
    (basisCid) => loadSnapshotFromStoreWithSession(basisCid, storeCtx, WORKER_SNAPSHOT_LIMITS, metaOut, session),
  );
  const shardsByCid = new Map(uniqueShardCids.map((basisCid, idx) => [basisCid, loadedShards[idx]]));
  const composedTables = new Map();
  for (const ref of shardRefs) {
    const shard = shardsByCid.get(ref.basisCid);
    const table = shard.tables?.get(ref.tableKey);
    if (!table) throw new LoaderHttpError(400, 'composite-shard-table-missing');
    const current = composedTables.get(ref.tableKey);
    if (!current) {
      composedTables.set(ref.tableKey, {
        name: table.name,
        rows: [...table.rows],
        columnMap: new Map(table.columnMap),
        columnTypes: table.columnTypes,
        tableKind: 'dataset',
      });
    } else {
      if (JSON.stringify([...current.columnMap.entries()]) !== JSON.stringify([...table.columnMap.entries()])) {
        throw new LoaderHttpError(400, 'composite-shard-schema-mismatch');
      }
      if (current.rows.length + table.rows.length > WORKER_SNAPSHOT_LIMITS.maxFacts) {
        throw new LoaderHttpError(400, 'composite-shard-row-limit');
      }
      current.rows.push(...table.rows);
    }
  }
  const tables = new Map(snapshot.tables);
  for (const [tableName, table] of composedTables) tables.set(tableName, table);
  for (const mapping of snapshot.joinMappings ?? []) {
    const left = tables.get(String(mapping.leftType).toLowerCase());
    const right = tables.get(String(mapping.rightType).toLowerCase());
    if (!left || !right) continue;
    if (!composedTables.has(String(mapping.leftType).toLowerCase()) && !composedTables.has(String(mapping.rightType).toLowerCase())) continue;
    const lk = mapping.leftKey.replace(/[./-]/g, '_');
    const rk = mapping.rightKey.replace(/[./-]/g, '_');
    const rightIndex = new Map();
    for (const row of right.rows) {
      const value = row[rk];
      if (value === undefined || value === null) continue;
      const key = String(value);
      const bucket = rightIndex.get(key) ?? [];
      bucket.push(row);
      rightIndex.set(key, bucket);
    }
    const joined = [];
    for (const leftRow of left.rows) {
      const leftValue = leftRow[lk];
      const matches = leftValue !== undefined && leftValue !== null ? rightIndex.get(String(leftValue)) ?? [] : [];
      if (matches.length === 0) {
        if (mapping.kind !== 'left') continue;
        const row = {};
        for (const [key, value] of Object.entries(leftRow)) row[`${mapping.leftType}_${key}`] = value;
        const provenance = leftRow[ROW_PROVENANCE];
        joined.push(attachProvenance(row, [...(provenance?.sources ?? [null])], [...(provenance?.jurisdictions ?? [null])]));
        continue;
      }
      for (const rightRow of matches) {
        const row = {};
        for (const [key, value] of Object.entries(leftRow)) row[`${mapping.leftType}_${key}`] = value;
        for (const [key, value] of Object.entries(rightRow)) row[`${mapping.rightType}_${key}`] = value;
        const leftProvenance = leftRow[ROW_PROVENANCE];
        const rightProvenance = rightRow[ROW_PROVENANCE];
        joined.push(attachProvenance(
          row,
          [...(leftProvenance?.sources ?? [null]), ...(rightProvenance?.sources ?? [null])],
          [...(leftProvenance?.jurisdictions ?? [null]), ...(rightProvenance?.jurisdictions ?? [null])],
        ));
      }
    }
    const columnMap = new Map();
    for (const row of joined) {
      for (const key of Object.keys(row)) {
        const lower = key.toLowerCase();
        if (!columnMap.has(lower)) columnMap.set(lower, key);
      }
    }
    tables.set(String(mapping.name).toLowerCase(), {
      name: mapping.name,
      rows: joined,
      columnMap,
      tableKind: 'dataset',
    });
  }
  return Object.defineProperties({}, {
    ...Object.getOwnPropertyDescriptors(snapshot),
    tables: { value: tables, enumerable: true, configurable: true },
  });
}

async function resolveSnapshotByQuery(cidParam, storeCtx, metaOut = null, session: LoadSession | null = null) {
  if (!cidParam) {
    const defaultBasisCid = storeCtx.defaultBasisCid ?? DEFAULT_ONTOLOGY_BASIS_CID;
    const seeded = createDefaultOntologySnapshot();
    if (defaultBasisCid === seeded.basisCid) {
      assertCidsAllowed([...seeded.blocks.keys()], storeCtx);
      return { snapshot: seeded, isSeededDefault: true, immutable: false };
    }
    const snapshot = await loadSnapshotFromStoreWithSession(defaultBasisCid, storeCtx, WORKER_SNAPSHOT_LIMITS, metaOut, session);
    return { snapshot, isSeededDefault: false, immutable: false };
  }
  const seeded = createDefaultOntologySnapshot();
  if (cidParam === seeded.basisCid) {
    assertCidsAllowed([...seeded.blocks.keys()], storeCtx);
    return { snapshot: seeded, isSeededDefault: true, immutable: false };
  }
  const snapshot = await loadSnapshotFromStoreWithSession(cidParam, storeCtx, WORKER_SNAPSHOT_LIMITS, metaOut, session);
  return { snapshot, isSeededDefault: false, immutable: true };
}

function errorToResponse(e) {
  if (e instanceof LoaderHttpError) return failRes(e.status, e.code, null, e.headers);
  if (e instanceof DagCborError) return failRes(400, `dag-cbor-${e.code}`);
  if (e instanceof CarError) return failRes(400, `car-${e.code}`, e.message);
  if (e instanceof OntologyError || e instanceof SqlError || e instanceof SparqlError) {
    const status = (e.code === 'unknown-operation') ? 404
      : (e.code === 'scan-limit-exceeded' || e.code === 'result-limit-exceeded' || e.code === 'solution-limit-exceeded' || e.code === 'output-size-exceeded' || e.code === 'limit-exceeded') ? 422
      : 400;
    return failRes(status, e.code, e.detail);
  }
  throw e;
}

function viewerResponse(rendered, format, snapshot, head, immutable) {
  const cacheControl = immutable ? 'public, max-age=31536000, immutable' : 'public, max-age=300';
  if (format === 'html') {
    return new Response(head ? null : rendered.html, {
      status: 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'content-security-policy': VIEWER_CSP,
        'cache-control': cacheControl,
        etag: `"${snapshot.basisCid}.html"`,
      },
    });
  }
  if (format === 'svg') {
    return new Response(head ? null : rendered.svg, {
      status: 200,
      headers: {
        'content-type': 'image/svg+xml; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'content-security-policy': SVG_CSP,
        'cache-control': cacheControl,
        etag: `"${snapshot.basisCid}.svg"`,
      },
    });
  }
  return new Response(head ? null : JSON.stringify(rendered), {
    status: 200,
    headers: { ...JSON_HEADERS, 'cache-control': cacheControl, etag: `"${snapshot.basisCid}.json"` },
  });
}

function workerOpContext(storeCtx, extra = {}, metaOut = null, session: LoadSession | null = null) {
  return {
    limits: WORKER_SNAPSHOT_LIMITS,
    sqlLimits: WORKER_SQL_LIMITS,
    sparqlLimits: WORKER_SPARQL_LIMITS,
    checkBlockCids: (cids) => assertCidsAllowed(cids, storeCtx),
    loadSnapshot: (cid) => loadSnapshotFromStoreWithSession(cid, storeCtx, WORKER_SNAPSHOT_LIMITS, metaOut, session),
    ...extra,
  };
}

// AWAI-4614: fail fast on malformed direct-query input BEFORE any snapshot load.
// handleDirectQuery used to materialize the default basis (B2 fetches + DAG-CBOR
// verification + composite-shard materialization) and only then let
// invokeOntologyOperation reject unknown fields or a missing query, so a cold
// invalid POST /ontology/sql paid the full cold-snapshot cost (measured live
// at 11.7-16.7 s on 2026-12-21). This pre-check mirrors the operation specs in
// src/ontology-viewer.mts (allowed fields, required/mutually-exclusive query
// carriers, basisCid shape, and the engine empty/oversized query guards) and
// raises the same OntologyError codes invokeOntologyOperation would raise, so
// the HTTP status and error body are unchanged. invokeOntologyOperation still
// re-validates everything downstream; this only moves the ordering.
const DIRECT_QUERY_FIELDS = {
  'ontology.query_sql': new Set(['basisCid', 'carBase64', 'query', 'jurisdiction', 'allowedSources', 'limits']),
  'ontology.query_sparql': new Set(['basisCid', 'carBase64', 'query', 'algebraEdn', 'algebra', 'jurisdiction', 'allowedSources', 'limits']),
};

function assertValidDagCborBasisCid(cid) {
  const parsed = parseCid(cid);
  if (!parsed || parsed.version !== 1 || parsed.codec !== CODEC_DAG_CBOR || parsed.hashCode !== SHA2_256) {
    throw new LoaderHttpError(400, 'invalid-basis-cid');
  }
}

function validateDirectQueryInput(operation, input, requestedCid) {
  const allowed = DIRECT_QUERY_FIELDS[operation];
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) throw new OntologyError('unknown-input-field', `${operation}.${key}`);
  }
  if (input.basisCid !== undefined && input.basisCid !== null && typeof input.basisCid !== 'string') {
    throw new OntologyError('invalid-input-type', `${operation}.basisCid must be a string`);
  }
  if (typeof requestedCid === 'string' && requestedCid) assertValidDagCborBasisCid(requestedCid);
  if (operation === 'ontology.query_sql') {
    if (input.query === undefined || input.query === null) {
      throw new OntologyError('missing-required-field', 'ontology.query_sql.query');
    }
    if (typeof input.query !== 'string') {
      throw new OntologyError('invalid-input-type', 'ontology.query_sql.query must be a string');
    }
    if (!input.query.trim()) throw new OntologyError('sql-empty', 'SQL query must be a non-empty string');
    if (Buffer.byteLength(input.query, 'utf8') > WORKER_SQL_LIMITS.maxQueryBytes) {
      throw new OntologyError('sql-query-too-large', `exceeds ${WORKER_SQL_LIMITS.maxQueryBytes} bytes`);
    }
  } else {
    if (input.query !== undefined && typeof input.query !== 'string') {
      throw new OntologyError('invalid-input-type', 'ontology.query_sparql.query must be a string');
    }
    if (input.algebraEdn !== undefined && typeof input.algebraEdn !== 'string') {
      throw new OntologyError('invalid-input-type', 'ontology.query_sparql.algebraEdn must be a string');
    }
    if (input.algebra !== undefined && (input.algebra === null || typeof input.algebra !== 'object' || Array.isArray(input.algebra))) {
      throw new OntologyError('invalid-input-type', 'ontology.query_sparql.algebra must be an object');
    }
    const carriers = [
      typeof input.query === 'string',
      typeof input.algebraEdn === 'string',
      Boolean(input.algebra && typeof input.algebra === 'object'),
    ].filter(Boolean).length;
    if (carriers !== 1) {
      throw new OntologyError('invalid-sparql-arguments', 'provide exactly one of query, algebraEdn, or algebra');
    }
    if (typeof input.query === 'string') {
      if (!input.query.trim()) throw new OntologyError('sparql-empty', 'SPARQL query must be a non-empty string');
      if (Buffer.byteLength(input.query, 'utf8') > WORKER_SPARQL_LIMITS.maxQueryBytes) {
        throw new OntologyError('sparql-query-too-large', `exceeds ${WORKER_SPARQL_LIMITS.maxQueryBytes} bytes`);
      }
    }
    if (typeof input.algebraEdn === 'string') {
      if (!input.algebraEdn.trim()) throw new OntologyError('sparql-empty', 'EDN algebra must be a non-empty string');
      if (Buffer.byteLength(input.algebraEdn, 'utf8') > WORKER_SPARQL_LIMITS.maxQueryBytes) {
        throw new OntologyError('sparql-query-too-large', `EDN algebra exceeds ${WORKER_SPARQL_LIMITS.maxQueryBytes} bytes`);
      }
    }
  }
}

async function handleDirectQuery(request, operation, storeCtx) {
  if (request.method !== 'POST') {
    return failRes(405, 'method-not-allowed', null, { allow: 'POST' });
  }
  const raw = await storeCtx.readCapped(request, MAX_OP_BODY_BYTES);
  if (!raw) return failRes(413, 'body-too-large');
  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch { return failRes(400, 'body-not-json'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return failRes(400, 'invalid-operation-input', 'body must be a JSON object');
  }
  if (body.cid !== undefined && body.basisCid !== undefined && body.cid !== body.basisCid) {
    return failRes(400, 'conflicting-cid-parameters', 'cid and basisCid must match when both are provided');
  }
  const opInput = { ...body };
  const requestedCid = opInput.cid ?? opInput.basisCid ?? null;
  delete opInput.cid;
  if (requestedCid && !opInput.basisCid) opInput.basisCid = requestedCid;

  try {
    // AWAI-4614: validate before resolveSnapshotByQuery/materializeComposedSnapshot
    // (and before the lazy loadSnapshot path) so malformed input costs zero B2
    // fetches even on a cold isolate. Errors map through errorToResponse below.
    validateDirectQueryInput(operation, opInput, requestedCid);
    const seeded = createDefaultOntologySnapshot();
    const useSeeded = !opInput.carBase64 && requestedCid === seeded.basisCid;
    const cacheMeta = createLoadMeta();
    const loadSession = createLoadSession(storeCtx);
    let snapshot = null;
    if (!opInput.carBase64 && !requestedCid) {
      snapshot = await materializeComposedSnapshotWithSession(
        (await resolveSnapshotByQuery(null, storeCtx, cacheMeta, loadSession)).snapshot,
        storeCtx,
        cacheMeta,
        loadSession,
      );
    } else if (useSeeded) {
      snapshot = seeded;
    }
    const context = snapshot
      ? workerOpContext(storeCtx, { snapshot }, cacheMeta, loadSession)
      : workerOpContext(storeCtx, operation === 'ontology.query_sql' && !opInput.carBase64 && requestedCid
        ? {
            loadSnapshot: async (cid) => {
              const loaded = await loadSnapshotFromStoreWithSession(cid, storeCtx, WORKER_SNAPSHOT_LIMITS, cacheMeta, loadSession);
              return loaded.datasetTables?.[COMPOSITE_SHARD_TABLE]
                ? materializeComposedSnapshotWithSession(loaded, storeCtx, cacheMeta, loadSession)
                : loaded;
            },
          }
        : {}, cacheMeta, loadSession);
    const res = await invokeOntologyOperation(operation, opInput, context);
    const extraHeaders = cacheTelemetryHeaders(cacheMeta, { includeEdgeCounts: true });
    return jsonRes(200, res, extraHeaders);
  } catch (e) {
    return errorToResponse(e);
  }
}

function ontologyReadOnlyCorsMethods(pathname) {
  if (
    pathname === '/ontology/sql'
    || pathname === '/ontology/sparql'
    || /^\/ontology\/v1\/ops\/[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/.test(pathname)
  ) {
    return 'POST';
  }
  if (
    pathname === '/ontology/graph'
    || pathname === '/ontology/v1/schema'
    || pathname === '/ontology/v1/tensor-layout'
    || pathname === '/ontology/v1/snapshot-car'
    || pathname === GEO_BASEMAP_MANIFEST_PATH
    || pathname === GEO_DOMAIN_SHARDS_MANIFEST_PATH
    || pathname === REALTIME_MANIFEST_PATH
    || pathname === REALTIME_SNAPSHOT_PATH
    || pathname === ACTIVITY_LEDGER_PATH
    || pathname === SUB_EARTH_TILES_MANIFEST_PATH
    || pathname === SUB_EARTH_DYNAMIC_SNAPSHOT_PATH
    || pathname === SUB_EARTH_OBJECT_PATH
    || pathname.startsWith(SUB_EARTH_OBJECT_PREFIX)
    || pathname === SUB_EARTH_BUILDINGS_INDEX_PATH
    || pathname === SUB_EARTH_BUILDING_BIM_PATH
    || pathname.startsWith(SUB_EARTH_BUILDING_BIM_PREFIX)
    || pathname === SUB_EARTH_BUILDING_LIFECYCLE_PATH
    || pathname.startsWith(SUB_EARTH_BUILDING_LIFECYCLE_PREFIX)
    || pathname === SUB_EARTH_REGIONS_MANIFEST_PATH
    || pathname.startsWith(SUB_EARTH_REGION_PREFIX)
    || pathname === SUB_EARTH_GLOBAL_WEATHER_PATH
    || pathname.startsWith(SUB_EARTH_GLOBAL_WEATHER_PREFIX)
    || pathname === COSMIC_FRAME_PATH
    || pathname === '/ontology/v1/position-maps'
    || pathname === '/ontology/v1/position-map'
    || /^\/ontology\/v1\/position-maps\/.+$/.test(pathname)
    || pathname === KINYU_HOJIN_MAP_DATA_PATH
    || pathname === KINYU_HOJIN_MAP_JSON_ALIAS
    || /^\/ontology\/v1\/inspect\/[A-Za-z0-9]+$/.test(pathname)
  ) {
    return 'GET, HEAD';
  }
  return null;
}

export async function handleOntology(request, url, storeCtx) {
  // Fail-closed on malformed READ_DENY_CIDS across EVERY ontology route (including seeded/schema).
  if (storeCtx.readDenyInvalid) {
    return failRes(503, DENY_INVALID_ERROR, null, storeCtx.denyHeaders);
  }

  const pathname = url.pathname;
  const corsMethods = ontologyReadOnlyCorsMethods(pathname);
  const origin = request.headers.get('origin');
  if (corsMethods !== null) {
    if (request.method === 'OPTIONS') {
      return handleReadOnlyCorsPreflight(request, corsMethods, storeCtx.foundryBrowserOrigin);
    }
    if (origin !== null && !isAllowedBrowserOrigin(origin, storeCtx.foundryBrowserOrigin)) {
      return failRes(403, 'origin-not-allowed', 'Origin is not in the Yataverse CORS allowlist', { vary: 'Origin' });
    }
  }
  const response = await handleOntologyInner(request, url, storeCtx);
  return (corsMethods !== null && origin !== null)
    ? applyReadOnlyCorsHeaders(response, origin)
    : response;
}

async function handleOntologyInner(request, url, storeCtx) {
  const pathname = url.pathname;
  const head = request.method === 'HEAD';

  // AWAI-4650: unified public domain catalog + Object Wiki (isolated hook).
  if (isCatalogWikiRoute(pathname)) {
    if (isHyakkaLiveRoute(pathname)) { try { const hyakkaRes = await handleHyakkaLive(request, url, storeCtx.env ?? {}, storeCtx.deps ?? {}, storeCtx.snapshotV2Store ?? null); if (hyakkaRes) return hyakkaRes; } catch { /* fall through to catalog handling */ } }
    if (isAppStoreSyncRoute(pathname)) { try { const syncRes = await handleAppStoreSync(request, url, storeCtx.env ?? {}, storeCtx.deps ?? {}, storeCtx.snapshotV2Store ?? null, { readCapped: storeCtx.readCapped, readStoredBlock: storeCtx.readPublicBlock }); if (syncRes) return syncRes; } catch { /* fall through to catalog handling */ } }
    const wikiRes = await handleCatalogWiki(request, url, {
      env: storeCtx.env ?? {},
      deps: storeCtx.deps ?? {},
      store: storeCtx.snapshotV2Store ?? null,
      loadOntologySnapshot: storeCtx.hasStore
        ? (cid: string) => loadSnapshotFromStore(cid, storeCtx, WORKER_SNAPSHOT_LIMITS)
        : undefined,
    });
    if (wikiRes) return wikiRes;
  }

  // JUN-1879: Keishicho Sosa Twin interactive digital-twin view (/ontology/keishicho).
  if (isKeishichoTwinRoute(pathname)) {
    const twinRes = handleKeishichoTwin(request, url);
    if (twinRes) return twinRes;
  }

  if (pathname === FOUNDRY_ONTOLOGIES_PATH || pathname.startsWith(FOUNDRY_ONTOLOGIES_PATH + '/')) {
    try {
      return handleFoundryOntology(request, url, {
        json: jsonRes,
        assertAllowed(cids, { omitDenied = false } = {}) {
          try { assertCidsAllowed(cids, storeCtx); }
          catch (error) {
            if (omitDenied && error instanceof LoaderHttpError && error.status === 451) return false;
            throw error;
          }
          return true;
        },
      });
    } catch (error) { return errorToResponse(error); }
  }

  // AWAI-4754: live real-time public-domain telemetry (/ontology/v1/realtime/*).
  if (isRealtimeTelemetryRoute(pathname)) {
    const realtimeRes = await handleRealtimeTelemetry(request, url, storeCtx);
    if (realtimeRes) return realtimeRes;
  }

  // AWAI-5252: stateless Bot / Collector Activity & Commit DAG ledger (/ontology/v1/activity/ledger).
  if (isActivityLedgerRoute(pathname)) {
    const activityRes = await handleActivityLedger(request, url, storeCtx);
    if (activityRes) return activityRes;
  }

  // AWAI-4800: Sub-Earth Tokyo Station / Marunouchi tiles & 7-hop graph (/ontology/v1/sub-earth/*).
  if (isSubEarthRoute(pathname)) {
    const subEarthRes = await handleSubEarth(request, url, storeCtx);
    if (subEarthRes) return subEarthRes;
  }

  // JUN-1882: E2EE Private-Twin x Public-Twin Local JOIN view (/ontology/private-twin).
  if (isPrivateTwinRoute(pathname)) {
    const privateTwinRes = handlePrivateTwin(request, url);
    if (privateTwinRes) return privateTwinRes;
  }

  // 1. GET / -> Yataverse landing + immediate Ontology Viewer entry (or ?cid=<bafy...> viewer)
  if (pathname === '/') {
    if (request.method !== 'GET' && !head) {
      return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    }
    const cidParam = url.searchParams.get('cid');
    if (cidParam) {
      const format = url.searchParams.get('format')
        ?? ((request.headers.get('accept') ?? '').includes('application/json') ? 'json' : 'html');
      if (!['html', 'svg', 'json'].includes(format)) {
        return failRes(400, 'invalid-view-format', 'expected html, svg, or json');
      }
      try {
        const snapshot = await loadSnapshotFromStore(cidParam, storeCtx);
        const rendered = renderOntologyViewer(snapshot, { format, apiBase: '/ontology/v1' });
        return viewerResponse(rendered, format, snapshot, head, true);
      } catch (e) { return errorToResponse(e); }
    }
    try {
      const defaultSnapshot = (await resolveSnapshotByQuery(null, storeCtx)).snapshot;
      const schema = getOntologySchema();
      const accept = (request.headers.get('accept') ?? '').toLowerCase();
      if (url.searchParams.get('format') === 'json' || (accept.includes('application/json') && !accept.includes('text/html'))) {
        const payload = JSON.stringify({
          ok: true,
          service: 'yataverse-bytes',
          defaultBasisCid: defaultSnapshot.basisCid,
          routes: {
            map: '/ontology/map',
            basemapManifest: '/ontology/v1/geo/basemap-manifest',
            geoDomainShardsManifest: '/ontology/v1/geo/domain-shards-manifest',
            realtimeManifest: '/ontology/v1/realtime/manifest',
            realtimeSnapshot: '/ontology/v1/realtime/snapshot',
            activityLedger: ACTIVITY_LEDGER_PATH,
            subEarthTilesManifest: SUB_EARTH_TILES_MANIFEST_PATH,
            subEarthDynamicSnapshot: SUB_EARTH_DYNAMIC_SNAPSHOT_PATH,
            subEarthObject: SUB_EARTH_OBJECT_PATH,
            subEarthBuildingsIndex: SUB_EARTH_BUILDINGS_INDEX_PATH,
            subEarthBuildingBim: SUB_EARTH_BUILDING_BIM_PATH,
            subEarthBuildingLifecycle: SUB_EARTH_BUILDING_LIFECYCLE_PATH,
            subEarthRegionsManifest: SUB_EARTH_REGIONS_MANIFEST_PATH,
            subEarthRegion: SUB_EARTH_REGION_PREFIX,
            subEarthGlobalWeather: SUB_EARTH_GLOBAL_WEATHER_PATH,
            cosmicFrame: '/ontology/v1/cosmic/frame',
            cosmicCatalogManifest: '/ontology/v1/cosmic/catalog-manifest',
            viewer: '/ontology/viewer',
            keishicho: '/ontology/keishicho',
            workbench: '/ontology/workbench',
            graph: '/ontology/graph',
            sql: '/ontology/sql',
            sparql: '/ontology/sparql',
            schema: '/ontology/v1/schema',
            health: '/health',
            kinyuHojinMap: '/ontology/kinyu-hojin-map',
            privateTwin: '/ontology/private-twin',
          },
          schema,
        });
        return new Response(head ? null : payload, {
          status: 200,
          headers: { ...JSON_HEADERS, 'cache-control': 'public, max-age=300' },
        });
      }
      const html = renderYataverseHomeHtml(defaultSnapshot, { schema });
      return new Response(head ? null : html, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'x-content-type-options': 'nosniff',
          'content-security-policy': HOME_CSP,
          'cache-control': 'public, max-age=300',
        },
      });
    } catch (e) { return errorToResponse(e); }
  }

  // 1b. GET /app (+ /app/app.js|app.css) — AWAI-4649 unified shared SPA shell.
  // Same bundle serves /ontology/viewer, /ontology/position-map and
  // /ontology/workbench so deck.gl/react ship once (single SPA_JS/SPA_CSS).
  if (pathname === SPA_PATH || pathname === SPA_PATH + '/') {
    if (request.method !== 'GET' && !head) return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    return new Response(head ? null : SPA_HTML, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'content-security-policy': SPA_CSP, 'cache-control': 'public, max-age=300' } });
  }
  if (pathname === SPA_PATH + '/app.js') {
    if (request.method !== 'GET' && !head) return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    return new Response(head ? null : SPA_JS, { status: 200, headers: { 'content-type': 'application/javascript; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'public, max-age=300' } });
  }
  if (pathname === SPA_PATH + '/app.css') {
    if (request.method !== 'GET' && !head) return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    return new Response(head ? null : SPA_CSS, { status: 200, headers: { 'content-type': 'text/css; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'public, max-age=300' } });
  }

  // 2. GET /ontology | /ontology/ | /ontology/viewer (AWAI-4615 ATG observatory;
  // classic Semantic HTML stays at ?format=html, SVG at ?format=svg, JSON via Accept.)
  if (pathname === '/ontology' || pathname === '/ontology/' || pathname === '/ontology/viewer') {
    if (request.method !== 'GET' && !head) {
      return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    }
    const cidParam = url.searchParams.get('cid');
    const activeLayersParam = url.searchParams.has('activeLayers')
      ? url.searchParams.get('activeLayers').split(',').map((s) => s.trim()).filter(Boolean)
      : undefined;
    const format = url.searchParams.get('format')
      ?? ((request.headers.get('accept') ?? '').includes('application/json') ? 'json' : 'html');
    if (!['html', 'svg', 'json', 'app'].includes(format)) {
      return failRes(400, 'invalid-view-format', 'expected html, svg, or json');
    }
    // Browser HTML requests (Accept: text/html) get the ATG React/deck.gl app.
    // Requests without an HTML Accept (tests, curl, API clients) keep the
    // classic Semantic HTML viewer, preserving its CSP/screen-state contracts.
    // Explicit ?format=html|svg|json always selects the classic viewer.
    const acceptHeader = (request.headers.get('accept') ?? '').toLowerCase();
    if (!url.searchParams.get('format') && acceptHeader.includes('text/html')) {
      return new Response(head ? null : SPA_VIEWER_HTML, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'content-security-policy': SPA_CSP, 'cache-control': 'public, max-age=300' } });
    }
    try {
      const { snapshot, isSeededDefault, immutable } = await resolveSnapshotByQuery(cidParam, storeCtx);
      const rendered = renderOntologyViewer(snapshot, {
        format: format === 'app' ? 'html' : format,
        apiBase: '/ontology/v1',
        isSeededDefault,
        ...(activeLayersParam !== undefined ? { activeLayers: activeLayersParam } : {}),
      });
      return viewerResponse(rendered, format === 'app' ? 'html' : format, snapshot, head, immutable);
    } catch (e) { return errorToResponse(e); }
  }
  if (pathname === '/ontology/viewer/app.js') {
    if (request.method !== 'GET' && !head) return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    return new Response(head ? null : SPA_JS, { status: 200, headers: { 'content-type': 'application/javascript; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'public, max-age=300' } });
  }
  if (pathname === '/ontology/viewer/app.css') {
    if (request.method !== 'GET' && !head) return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    return new Response(head ? null : SPA_CSS, { status: 200, headers: { 'content-type': 'text/css; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'public, max-age=300' } });
  }

  // AWAI-4640: self-hosted client SQL Web Worker (worker-src 'self').
  if (pathname === '/ontology/viewer/sql-worker.js') {
    if (request.method !== 'GET' && !head) return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    return new Response(head ? null : VIEWER_SQL_WORKER_JS, { status: 200, headers: { 'content-type': 'application/javascript; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'public, max-age=300' } });
  }

  // AWAI-4640: immutable edge-cacheable snapshot CAR for client-side SQL.
  // Zero server SQL compute: bytes verified once, then served from edge cache.
  if (pathname === '/ontology/v1/snapshot-car') {
    if (request.method !== 'GET' && !head) return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    const cidParam = url.searchParams.get('cid') ?? url.searchParams.get('basisCid');
    try {
      if (cidParam) assertValidDagCborBasisCid(cidParam);
      const { snapshot, immutable } = await resolveSnapshotByQuery(cidParam, storeCtx);
      const blocks = snapshot.blockList && snapshot.blockList.length ? snapshot.blockList : [...snapshot.blocks.entries()].map(([cid, bytes]) => ({ cid, bytes }));
      assertCidsAllowed(blocks.map((b) => b.cid), storeCtx);
      const carBytes = encodeCarV1([snapshot.basisCid], blocks);
      return new Response(head ? null : carBytes, {
        status: 200,
        headers: { 'content-type': CAR_CONTENT_TYPE, 'content-length': String(carBytes.length), 'x-content-type-options': 'nosniff', 'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'public, max-age=300', etag: '"' + snapshot.basisCid + '"', 'yataverse-basis-cid': snapshot.basisCid },
      });
    } catch (e) { return errorToResponse(e); }
  }

  // 2b. GET /ontology/workbench (+ app.js / app.css static assets)
  if (pathname === '/ontology/workbench' || pathname === '/ontology/workbench/') {
    if (request.method !== 'GET' && !head) {
      return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    }
    return new Response(head ? null : SPA_WORKBENCH_HTML, {
      status: 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'content-security-policy': SPA_CSP,
        'cache-control': 'public, max-age=300',
      },
    });
  }
  if (pathname === '/ontology/workbench/app.js') {
    if (request.method !== 'GET' && !head) {
      return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    }
    return new Response(head ? null : SPA_JS, {
      status: 200,
      headers: {
        'content-type': 'application/javascript; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'cache-control': 'public, max-age=300',
      },
    });
  }
  if (pathname === '/ontology/workbench/app.css') {
    if (request.method !== 'GET' && !head) {
      return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    }
    return new Response(head ? null : SPA_CSS, {
      status: 200,
      headers: {
        'content-type': 'text/css; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'cache-control': 'public, max-age=300',
      },
    });
  }

  // 3. GET /ontology/graph
  if (pathname === '/ontology/graph') {
    if (request.method !== 'GET' && !head) {
      return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    }
    const cidParam = url.searchParams.get('cid');
    const activeLayersParam = url.searchParams.has('activeLayers')
      ? url.searchParams.get('activeLayers').split(',').map((s) => s.trim()).filter(Boolean)
      : undefined;
    const accept = (request.headers.get('accept') ?? '').toLowerCase();
    const format = url.searchParams.get('format') ?? (accept.includes(DAG_CBOR_CT) ? 'dag-cbor' : 'json');
    if (format !== 'json' && format !== 'dag-cbor') {
      return failRes(400, 'invalid-graph-format', 'expected json or dag-cbor');
    }
    const maxNodesRaw = url.searchParams.get('maxNodes');
    const maxNodes = maxNodesRaw ? Number(maxNodesRaw) : 64;
    if (!Number.isInteger(maxNodes) || maxNodes < 1 || maxNodes > 500) {
      return failRes(400, 'invalid-max-nodes', 'maxNodes must be an integer between 1 and 500');
    }
    try {
      const cacheMeta = createLoadMeta();
      const { snapshot, immutable } = await resolveSnapshotByQuery(cidParam, storeCtx, cacheMeta);
      const graph = buildOntologyGraph(snapshot, {
        maxNodes,
        includeRdfSubjects: url.searchParams.get('includeRdfSubjects') === 'true',
        ...(activeLayersParam !== undefined ? { activeLayers: activeLayersParam } : {}),
      });
      const { cid: graphCid, bytes: cborBytes } = encodeOntologyGraphDagCbor(graph);
      assertCidsAllowed([graphCid], storeCtx);
      const cacheControl = immutable ? 'public, max-age=31536000, immutable' : 'public, max-age=300';
      const telemetryHeaders = cacheTelemetryHeaders(cacheMeta, { includeEdgeCounts: true });
      if (format === 'dag-cbor') {
        return new Response(head ? null : cborBytes, {
          status: 200,
          headers: {
            'content-type': DAG_CBOR_CT,
            'content-length': String(cborBytes.length),
            'x-content-type-options': 'nosniff',
            'cache-control': cacheControl,
            etag: `"${graphCid}"`,
            'yataverse-graph-cid': graphCid,
            ...telemetryHeaders,
          },
        });
      }
      const payload = JSON.stringify({
        ok: true,
        operation: 'ontology.graph',
        basisCid: snapshot.basisCid,
        graphCid,
        result: { ...graph, graphCid },
      });
      return new Response(head ? null : payload, {
        status: 200,
        headers: {
          ...JSON_HEADERS,
          'cache-control': cacheControl,
          etag: `"${graphCid}"`,
          'yataverse-graph-cid': graphCid,
          ...telemetryHeaders,
        },
      });
    } catch (e) { return errorToResponse(e); }
  }

  // 4. POST /ontology/sql & POST /ontology/sparql
  if (pathname === '/ontology/sql') {
    return handleDirectQuery(request, 'ontology.query_sql', storeCtx);
  }
  if (pathname === '/ontology/sparql') {
    return handleDirectQuery(request, 'ontology.query_sparql', storeCtx);
  }

  // AWAI-4717: GET /ontology/map and /map (Earth-Map-First SPA shell + ?format=svg fallback)
  if (
    pathname === EARTH_MAP_PATH
    || pathname === EARTH_MAP_PATH + '/'
    || pathname === EARTH_MAP_ALIAS_PATH
    || pathname === EARTH_MAP_ALIAS_PATH + '/'
  ) {
    if (request.method !== 'GET' && !head) return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    if (url.searchParams.get('format') === 'svg') {
      const svg = renderEarthMapSvgString({ theme: url.searchParams.get('theme') === 'night' ? 'night' : 'paper' });
      return new Response(head ? null : svg, {
        status: 200,
        headers: {
          'content-type': 'image/svg+xml; charset=utf-8',
          'x-content-type-options': 'nosniff',
          'content-security-policy': SVG_CSP,
          'cache-control': 'public, max-age=300',
        },
      });
    }
    return new Response(head ? null : SPA_MAP_HTML, {
      status: 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'content-security-policy': SPA_CSP,
        'cache-control': 'public, max-age=300',
      },
    });
  }
  if (pathname === EARTH_MAP_PATH + '/app.js') {
    if (request.method !== 'GET' && !head) return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    return new Response(head ? null : SPA_JS, { status: 200, headers: { 'content-type': 'application/javascript; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'public, max-age=300' } });
  }
  if (pathname === EARTH_MAP_PATH + '/app.css') {
    if (request.method !== 'GET' && !head) return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    return new Response(head ? null : SPA_CSS, { status: 200, headers: { 'content-type': 'text/css; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'public, max-age=300' } });
  }

  // 4b. GET /ontology/position-map viewer (+ app.js / app.css) and /ontology/v1/position-maps API (AWAI-4234)
  if (pathname === POSITION_MAP_PATH || pathname === POSITION_MAP_PATH + '/') {
    if (request.method !== 'GET' && !head) return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    if (url.searchParams.get('format') === 'svg') {
      const fullMap = POSITION_MAP_CATALOG[0];
      if (!fullMap) return failRes(404, 'position-map-not-found', 'no position map catalogued');
      const svg = renderPositionMapSvgFallbackForMap(fullMap, url.searchParams.get('axisSetRid') ?? url.searchParams.get('axisSetId') ?? undefined);
      return new Response(head ? null : svg, { status: 200, headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'x-content-type-options': 'nosniff', 'content-security-policy': SVG_CSP, 'cache-control': 'public, max-age=300' } });
    }
    return new Response(head ? null : SPA_POSITION_MAP_HTML, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'content-security-policy': SPA_CSP, 'cache-control': 'public, max-age=300' } });
  }

  // 4c. AWAI-4715: Financial, corporate & payment rails world map (/ontology/kinyu-hojin-map)
  if (isKinyuHojinMapRoute(pathname)) {
    const mapRes = await handleKinyuHojinMap(request, url, storeCtx);
    if (mapRes) return mapRes;
  }
  if (pathname.startsWith(POSITION_MAP_PATH + '/')) {
    const rest = pathname.slice(POSITION_MAP_PATH.length + 1);
    if (request.method !== 'GET' && !head) return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    if (rest === 'app.js') return new Response(head ? null : SPA_JS, { status: 200, headers: { 'content-type': 'application/javascript; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'public, max-age=300' } });
    if (rest === 'app.css') return new Response(head ? null : SPA_CSS, { status: 200, headers: { 'content-type': 'text/css; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'public, max-age=300' } });
    let rid = rest;
    try { rid = decodeURIComponent(rest); } catch { return failRes(400, 'invalid-rid', 'malformed RID encoding'); }
    const detail = getPositionMapDetail(rid, { axisSetRef: url.searchParams.get('axisSetRid') ?? url.searchParams.get('axisSetId') ?? undefined, basis: url.searchParams.get('basis') ?? undefined });
    if (detail.status === 400) return failRes(400, detail.error, detail.detail);
    if (detail.status === 404) return failRes(404, detail.error, detail.detail);
    const accept = (request.headers.get('accept') ?? '').toLowerCase();
    if (url.searchParams.get('format') === 'svg' || (!url.searchParams.get('format') && accept.includes('image/svg+xml'))) {
      const fullMap = POSITION_MAP_CATALOG.find((m) => m.rid === rid || m.mapId === rid);
      const svg = fullMap
        ? renderPositionMapSvgFallbackForMap(fullMap, url.searchParams.get('axisSetRid') ?? url.searchParams.get('axisSetId') ?? undefined)
        : renderPositionMapSvgFallback(detail.body);
      return new Response(head ? null : svg, { status: 200, headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'x-content-type-options': 'nosniff', 'content-security-policy': SVG_CSP, 'cache-control': 'public, max-age=300' } });
    }
    if (url.searchParams.get('format') === 'json' || accept.includes('application/json')) {
      return jsonRes(200, detail.body, { 'cache-control': 'public, max-age=300' });
    }
    return new Response(head ? null : SPA_POSITION_MAP_HTML, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'content-security-policy': SPA_CSP, 'cache-control': 'public, max-age=300' } });
  }

  // 4c. AWAI-4715: Financial, corporate & payment rails world map (/ontology/kinyu-hojin-map)
  if (isKinyuHojinMapRoute(pathname)) {
    const mapRes = await handleKinyuHojinMap(request, url, storeCtx);
    if (mapRes) return mapRes;
  }

  // 5. Versioned /ontology/v1/* Semantic UI operation routes
  if (!pathname.startsWith(ONTOLOGY_PREFIX)) return failRes(404, 'not-found');
  const path = pathname.slice(ONTOLOGY_PREFIX.length);

  if (path === 'schema') {
    if (request.method !== 'GET' && !head) {
      return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    }
    const body = JSON.stringify(getOntologySchema());
    return new Response(head ? null : body, {
      status: 200,
      headers: { ...JSON_HEADERS, 'cache-control': 'public, max-age=300' },
    });
  }

  // AWAI-4615: GET /ontology/v1/tensor-layout (ATG-inspired deterministic layout)
  if (path === 'tensor-layout') {
    if (request.method !== 'GET' && !head) return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    const modeParam = url.searchParams.get('mode') ?? 'hilbert-3d';
    if (!isAtgLayoutMode(modeParam)) return failRes(400, 'invalid-mode', 'mode must be hilbert-3d, mean-width-relaxed, adelic-shells, or layered-tensor');
    const maxNodesRaw = url.searchParams.get('maxNodes');
    const maxNodes = maxNodesRaw ? Number(maxNodesRaw) : 64;
    if (!Number.isInteger(maxNodes) || maxNodes < 1 || maxNodes > 500) return failRes(400, 'invalid-max-nodes', 'maxNodes must be an integer between 1 and 500');
    const positionMapRid = url.searchParams.get('positionMapRid');
    const basisCidParam = url.searchParams.get('basisCid') ?? url.searchParams.get('cid');
    if (positionMapRid) {
      let rid = positionMapRid;
      try { rid = decodeURIComponent(positionMapRid); } catch { return failRes(400, 'invalid-rid', 'malformed RID encoding'); }
      const detail = getPositionMapDetail(rid, { axisSetRef: url.searchParams.get('axisSetRid') ?? url.searchParams.get('axisSetId') ?? undefined, basis: basisCidParam ?? undefined });
      if (detail.status === 400) return failRes(400, detail.error, detail.detail);
      if (detail.status === 404) return failRes(404, detail.error, detail.detail);
      const fullMap = POSITION_MAP_CATALOG.find((m) => m.rid === rid || m.mapId === rid);
      if (!fullMap) return failRes(404, 'position-map-not-found', 'unknown position map');
      try {
        const layout = buildAtgLayout({ positionMap: fullMap, axisSetRef: url.searchParams.get('axisSetRid') ?? url.searchParams.get('axisSetId') ?? undefined, mode: modeParam });
        return new Response(head ? null : JSON.stringify({ ok: true, operation: 'ontology.tensor_layout', declaration: ATG_LAYOUT_DECLARATION, result: layout }), { status: 200, headers: { ...JSON_HEADERS, 'cache-control': 'public, max-age=300' } });
      } catch (e) { return failRes(400, 'invalid-tensor-layout', e instanceof Error ? e.message : String(e)); }
    }
    try {
      const { snapshot, immutable } = await resolveSnapshotByQuery(basisCidParam, storeCtx);
      const graph = buildOntologyGraph(snapshot, { maxNodes });
      const layout = buildAtgLayout({ graph, mode: modeParam });
      const cacheControl = immutable ? 'public, max-age=31536000, immutable' : 'public, max-age=300';
      return new Response(head ? null : JSON.stringify({ ok: true, operation: 'ontology.tensor_layout', basisCid: snapshot.basisCid, declaration: ATG_LAYOUT_DECLARATION, result: layout }), { status: 200, headers: { ...JSON_HEADERS, 'cache-control': cacheControl, etag: '"' + snapshot.basisCid + '.' + modeParam + '"' } });
    } catch (e) { return errorToResponse(e); }
  }

  if (path === 'geo/basemap-manifest') {
    if (request.method !== 'GET' && !head) return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    return new Response(head ? null : JSON.stringify(YATAVERSE_BASEMAP_MANIFEST), {
      status: 200,
      headers: { ...JSON_HEADERS, 'cache-control': 'public, max-age=300' },
    });
  }

  // AWAI-4754: GET /ontology/v1/geo/domain-shards-manifest?domain=...
  if (path === 'geo/domain-shards-manifest') {
    if (request.method !== 'GET' && !head) return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    try {
      assertCidsAllowed(L0_DOMAIN_SHARDS_MANIFEST.shards.map((s) => s.cid), storeCtx);
    } catch (e) {
      return errorToResponse(e);
    }
    const rawDomain = url.searchParams.get('domain');
    let selectedDomain: string | null = null;
    let selectedShards = L0_DOMAIN_SHARDS_MANIFEST.shards;
    if (rawDomain !== null && rawDomain.trim() !== '') {
      const matched = selectL0DomainShardsByDomain(L0_DOMAIN_SHARDS_MANIFEST, rawDomain);
      if (!matched) {
        return failRes(400, 'invalid-domain-shard', 'domain must match geospatial (chikyu-kukan), kinyu-kessai (financial-corridors), or corporate (hojin-chishiki)');
      }
      selectedDomain = rawDomain.trim().toLowerCase();
      selectedShards = matched;
    }
    const body = JSON.stringify({
      ok: true,
      ...L0_DOMAIN_SHARDS_MANIFEST,
      activeDomain: selectedDomain,
      selectedShards,
    });
    return new Response(head ? null : body, {
      status: 200,
      headers: { ...JSON_HEADERS, 'cache-control': 'public, max-age=300' },
    });
  }

  // AWAI-4751: GET /ontology/v1/cosmic/catalog-manifest?scale=L0|L1|L2|L3|L4
  if (path === 'cosmic/catalog-manifest') {
    if (request.method !== 'GET' && !head) return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    const rawScale = url.searchParams.get('scale');
    let activeScale: string | null = null;
    let selectedCatalogs = COSMIC_CATALOG_MANIFEST.catalogs;
    if (rawScale !== null && rawScale.trim() !== '') {
      const normalized = normalizeCatalogScaleToken(rawScale);
      if (!normalized) {
        return failRes(400, 'invalid-cosmic-scale', 'scale must be L0..L4 or earth, earth-moon, solar-system, milky-way, cosmos');
      }
      activeScale = normalized;
      selectedCatalogs = selectCatalogsForActiveScale(COSMIC_CATALOG_MANIFEST, normalized);
    }
    const body = JSON.stringify({
      ok: true,
      ...COSMIC_CATALOG_MANIFEST,
      activeScale,
      selectedCatalogs,
    });
    return new Response(head ? null : body, {
      status: 200,
      headers: { ...JSON_HEADERS, 'cache-control': 'public, max-age=300' },
    });
  }

  // AWAI-4749: GET /ontology/v1/cosmic/frame?scale=<id>&t=<iso-or-ms>
  // Evaluates STRICTLY the single requested cosmic scale (0 inactive-scale compute, 0 external hosts).
  if (path === 'cosmic/frame') {
    if (request.method !== 'GET' && !head) return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    const rawScale = url.searchParams.get('scale');
    const scale = rawScale === null || rawScale.trim() === '' ? 'earth' : rawScale.trim().toLowerCase();
    if (!isCosmicScaleId(scale)) {
      return failRes(400, 'invalid-cosmic-scale', 'scale must be earth, earth-moon, solar-system, milky-way, or cosmos');
    }
    const rawTime = url.searchParams.get('t');
    let epochMs = Date.now();
    if (rawTime !== null && rawTime.trim() !== '') {
      const parsedTime = parseStrictCosmicTime(rawTime);
      if (parsedTime === null) {
        return failRes(400, 'invalid-cosmic-time', 't must be a valid ISO-8601 timestamp or finite epoch ms');
      }
      epochMs = parsedTime;
    }
    const ledgerObservedAt = new Date(Date.now()).toISOString();
    const frameResult = evaluateCosmicScaleFrame(scale, epochMs, { ledgerObservedAt });
    const body = JSON.stringify({
      ok: true,
      schema: 'yataverse.ontology.cosmic-frame/v1',
      externalHosts: [],
      ...frameResult,
    });
    return new Response(head ? null : body, {
      status: 200,
      headers: { ...JSON_HEADERS, 'cache-control': 'public, max-age=60' },
    });
  }

  if (path === 'position-maps') {
    if (request.method !== 'GET' && !head) return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    const body = JSON.stringify({ ok: true, schema: 'yataverse.ontology.position-map-catalog/v1', maps: POSITION_MAP_CATALOG.map(positionMapCatalogEntry), proposalOnly: true, grantsAuthority: false });
    return new Response(head ? null : body, { status: 200, headers: { ...JSON_HEADERS, 'cache-control': 'public, max-age=300' } });
  }

  if (path === 'position-map') {
    if (request.method !== 'GET' && !head) return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    const rid = url.searchParams.get('rid') ?? url.searchParams.get('mapId');
    if (!rid) return failRes(400, 'invalid-rid', 'rid query parameter is required');
    const detail = getPositionMapDetail(rid, { axisSetRef: url.searchParams.get('axisSetRid') ?? url.searchParams.get('axisSetId') ?? undefined, basis: url.searchParams.get('basis') ?? undefined });
    if (detail.status === 400) return failRes(400, detail.error, detail.detail);
    if (detail.status === 404) return failRes(404, detail.error, detail.detail);
    return new Response(head ? null : JSON.stringify(detail.body), { status: 200, headers: { ...JSON_HEADERS, 'cache-control': 'public, max-age=300' } });
  }

  const positionMapMatch = /^position-maps\/(.+)$/.exec(path);
  if (positionMapMatch) {
    if (request.method !== 'GET' && !head) return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    let rid = positionMapMatch[1];
    try { rid = decodeURIComponent(positionMapMatch[1]); } catch { return failRes(400, 'invalid-rid', 'malformed RID encoding'); }
    const detail = getPositionMapDetail(rid, { axisSetRef: url.searchParams.get('axisSetRid') ?? url.searchParams.get('axisSetId') ?? undefined, basis: url.searchParams.get('basis') ?? undefined });
    if (detail.status === 400) return failRes(400, detail.error, detail.detail);
    if (detail.status === 404) return failRes(404, detail.error, detail.detail);
    return new Response(head ? null : JSON.stringify(detail.body), { status: 200, headers: { ...JSON_HEADERS, 'cache-control': 'public, max-age=300' } });
  }

  const inspectMatch = /^inspect\/([A-Za-z0-9]+)$/.exec(path);
  if (inspectMatch) {
    if (request.method !== 'GET' && !head) {
      return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    }
    try {
      const snapshot = await loadSnapshotFromStore(inspectMatch[1], storeCtx);
      const res = await invokeOntologyOperation('ontology.inspect', { basisCid: snapshot.basisCid }, workerOpContext(storeCtx, { snapshot }));
      const body = JSON.stringify(res);
      return new Response(head ? null : body, {
        status: 200,
        headers: { ...JSON_HEADERS, 'cache-control': 'public, max-age=31536000, immutable', etag: `"${snapshot.basisCid}"` },
      });
    } catch (e) { return errorToResponse(e); }
  }

  const viewMatch = /^view\/([A-Za-z0-9]+)$/.exec(path);
  if (viewMatch) {
    if (request.method !== 'GET' && !head) {
      return failRes(405, 'method-not-allowed', null, { allow: 'GET, HEAD' });
    }
    const format = url.searchParams.get('format')
      ?? ((request.headers.get('accept') ?? '').includes('application/json') ? 'json' : 'html');
    if (!['html', 'svg', 'json'].includes(format)) {
      return failRes(400, 'invalid-view-format', 'expected html, svg, or json');
    }
    try {
      const snapshot = await loadSnapshotFromStore(viewMatch[1], storeCtx);
      const rendered = renderOntologyViewer(snapshot, { format, apiBase: '/ontology/v1' });
      return viewerResponse(rendered, format, snapshot, head, true);
    } catch (e) { return errorToResponse(e); }
  }

  const opMatch = /^ops\/([a-z][a-z0-9_]*\.[a-z][a-z0-9_]*)$/.exec(path);
  if (opMatch) {
    if (request.method !== 'POST') {
      return failRes(405, 'method-not-allowed', null, { allow: 'POST' });
    }
    const operation = opMatch[1];
    if (!getOperationSpec(operation)) return failRes(404, 'unknown-operation', operation);
    const raw = await storeCtx.readCapped(request, MAX_OP_BODY_BYTES);
    if (!raw) return failRes(413, 'body-too-large');
    let body;
    try { body = JSON.parse(raw.toString('utf8')); } catch { return failRes(400, 'body-not-json'); }
    try {
      const cacheMeta = createLoadMeta();
      const res = await invokeOntologyOperation(operation, body, workerOpContext(storeCtx, {}, cacheMeta));
      const extraHeaders = cacheTelemetryHeaders(cacheMeta);
      return jsonRes(200, res, extraHeaders);
    } catch (e) { return errorToResponse(e); }
  }

  return failRes(404, 'not-found');
}
