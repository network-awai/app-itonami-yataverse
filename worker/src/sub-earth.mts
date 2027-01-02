// AWAI-4800 + AWAI-5044: Read-only Worker API for Sub-Earth Tokyo Station / Marunouchi
// - GET|HEAD /ontology/v1/sub-earth/tiles-manifest (8 spatial tiles: L0.5, L-0.5, L-1, L-1.5, L-2, L-2.5, L-3, L-4; strict L0..L4 -> 0 tiles)
// - GET|HEAD /ontology/v1/sub-earth/dynamic-snapshot (live JMA Tokyo weather edge merge + 300s stateless caches.default + 2-pin /ipfs fallback)
// - GET|HEAD /ontology/v1/sub-earth/object/:rid (unified 7-hop cross-domain graph traversal across Phase 4A + Phase 5A nodes)
// Zero Durable Object migrations (ADR-0031), stateless B2 block read + bounded LRU cache.
import crypto from 'node:crypto';
import { gunzipSync as fflateGunzipSync } from 'fflate';
import { TOKYO_STATION_SUB_EARTH_MANIFEST } from '../../ontology/sub-earth/tokyo-station-manifest.mts';
import {
  SUB_EARTH_OBJECT_GRAPH_SCHEMA,
  parseBboxParam,
  verifySubEarthTileTwoPin,
  type SubEarthBbox,
  type SubEarthSemanticGraphPayload,
} from '../../ontology/sub-earth/tokyo-station-ontology.mts';
import {
  SEAMLESS_MOBILITY_MANIFEST,
  UNIFIED_SUB_EARTH_TILES,
} from '../../ontology/sub-earth/seamless-mobility-manifest.mts';
import {
  JMA_AMEDAS_LATEST_TIME_URL,
  JMA_AMEDAS_TOKYO_STATION_ID,
  JMA_TOKYO_FORECAST_URL,
  JMA_TOKYO_WARNING_URL,
  assertAllowlistedJmaUrl,
  buildJmaAmedasPointUrl,
  computeDynamicFreshness,
  mergeSubEarthSemanticGraphs,
  normalizeJmaTokyoWeather,
  normalizeUnifiedSubEarthScaleToken,
  selectUnifiedSubEarthTilesForFrustum,
  traverseUnifiedSubEarthOntology,
  verifySeamlessTileTwoPin,
  type DynamicUrbanSnapshotPayload,
  type JmaTokyoWeatherObservation,
} from '../../ontology/sub-earth/seamless-mobility-ontology.mts';
import {
  BUILDING_BIM_LIFECYCLE_MANIFEST,
} from '../../ontology/sub-earth/building-bim-lifecycle-manifest.mts';
import {
  BUILDING_LIFECYCLE_GRAPH_SCHEMA,
  evaluateBuildingCompoundWhatIf,
  isValidPilotBuildingId,
  planSingleBuildingLazyBimLoad,
  traverseBuildingLifecycleGraph,
  verifyBuildingBimBlockTwoPin,
  type BuildingsIndexPayload,
  type SingleBuildingBimPackPayload,
} from '../../ontology/sub-earth/building-bim-lifecycle-ontology.mts';
import {
  GLOBAL_BUILDING_TWIN_MANIFEST,
} from '../../ontology/sub-earth/global-building-twin-manifest.mts';
import {
  GLOBAL_FALLBACK_REGION_ID,
  GLOBAL_LIFECYCLE_GRAPH_SCHEMA,
  GLOBAL_WEATHER_MAX_STALE_SEC,
  GLOBAL_WEATHER_SCHEMA,
  assertAllowlistedOpenMeteoUrl,
  buildOpenMeteoCityUrl,
  evaluateGlobalCompoundWhatIf,
  getGlobalRegionDescriptor,
  isValidGlobalFlagshipRegionId,
  isValidGlobalInternationalRegionId,
  normalizeOpenMeteoCityWeather,
  resolveGlobalRegionForPoint,
  traverseGlobalBuildingLifecycleGraph,
  verifyGlobalBlockTwoPin,
  type Global195CountriesBridgePayload,
  type GlobalCityWeatherObservation,
  type GlobalInternationalRegionId,
  type GlobalRegionPackPayload,
  type GlobalRegionsManifestPayload,
} from '../../ontology/sub-earth/global-building-twin-ontology.mts';
import { createCloudflareEdgeSegmentCache, type EdgeSegmentCache } from './b2-range.mts';
import { DENY_INVALID_ERROR } from './read-deny.mts';

export const SUB_EARTH_TILES_MANIFEST_PATH = '/ontology/v1/sub-earth/tiles-manifest' as const;
export const SUB_EARTH_DYNAMIC_SNAPSHOT_PATH = '/ontology/v1/sub-earth/dynamic-snapshot' as const;
export const SUB_EARTH_OBJECT_PATH = '/ontology/v1/sub-earth/object' as const;
export const SUB_EARTH_OBJECT_PREFIX = '/ontology/v1/sub-earth/object/' as const;
export const SUB_EARTH_BUILDINGS_INDEX_PATH = '/ontology/v1/sub-earth/buildings-index' as const;
export const SUB_EARTH_BUILDING_BIM_PATH = '/ontology/v1/sub-earth/building-bim' as const;
export const SUB_EARTH_BUILDING_BIM_PREFIX = '/ontology/v1/sub-earth/building-bim/' as const;
export const SUB_EARTH_BUILDING_LIFECYCLE_PATH = '/ontology/v1/sub-earth/building-lifecycle' as const;
export const SUB_EARTH_BUILDING_LIFECYCLE_PREFIX = '/ontology/v1/sub-earth/building-lifecycle/' as const;
export const SUB_EARTH_REGIONS_MANIFEST_PATH = '/ontology/v1/sub-earth/regions-manifest' as const;
export const SUB_EARTH_REGION_PREFIX = '/ontology/v1/sub-earth/region/' as const;
export const SUB_EARTH_GLOBAL_WEATHER_PATH = '/ontology/v1/sub-earth/global-weather' as const;
export const SUB_EARTH_GLOBAL_WEATHER_PREFIX = '/ontology/v1/sub-earth/global-weather/' as const;
export const SUB_EARTH_CACHE_CONTROL = 'public, max-age=300' as const;
export const SUB_EARTH_DYNAMIC_CACHE_CONTROL = 'public, max-age=300, stale-while-revalidate=600' as const;
export const SUB_EARTH_DYNAMIC_EDGE_CACHE_TTL_SEC = 300 as const;
export const SUB_EARTH_JMA_TIMEOUT_MS = 4_500 as const;
export const SUB_EARTH_OPEN_METEO_TIMEOUT_MS = 4_500 as const;

const HEADER_DYNAMIC_CACHED_AT_MS = 'x-yataverse-sub-earth-dynamic-cached-at';
const HEADER_DYNAMIC_CACHE_STATUS = 'yataverse-sub-earth-dynamic-cache';

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'x-content-type-options': 'nosniff',
} as const;

const RID_SEGMENT_RE = /^ri\.ontology\.yataverse\.sub-earth\.[a-z0-9][a-z0-9-]{0,95}$/;
const BUILDING_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const GRAPH_CACHE_MAX_ENTRIES = 4;

export interface SubEarthStoreCtx {
  readonly hasStore?: boolean;
  readonly storeScope?: string;
  readonly env?: Record<string, unknown>;
  readonly edgeCache?: EdgeSegmentCache | null | false;
  readonly deps?: {
    readonly edgeCache?: EdgeSegmentCache | null | false;
    readonly fetchImpl?: typeof fetch;
    readonly realtimeFetchImpl?: typeof fetch;
    readonly jmaFetchImpl?: typeof fetch;
    readonly openMeteoFetchImpl?: typeof fetch;
    readonly now?: () => Date;
  };
  readonly readDenyInvalid?: boolean;
  readonly readDenied?: (cid: string) => [number, string] | null;
  readonly denyHeaders?: Record<string, string>;
  readonly readPublicBlock?: (cid: string) => Promise<{
    readonly bytes?: Uint8Array;
    readonly absent?: boolean;
    readonly denied?: boolean;
    readonly error?: [number, string];
  }>;
}

const graphCache = new Map<string, SubEarthSemanticGraphPayload>();
const dynamicSnapshotCache = new Map<string, DynamicUrbanSnapshotPayload>();
const buildingsIndexCache = new Map<string, BuildingsIndexPayload>();
const buildingPackCache = new Map<string, SingleBuildingBimPackPayload>();
const globalRegionsManifestCache = new Map<string, GlobalRegionsManifestPayload>();
const global195BridgeCache = new Map<string, Global195CountriesBridgePayload>();
const globalRegionPackCache = new Map<string, GlobalRegionPackPayload>();

export function clearSubEarthGraphCache(): void {
  graphCache.clear();
  dynamicSnapshotCache.clear();
  buildingsIndexCache.clear();
  buildingPackCache.clear();
  globalRegionsManifestCache.clear();
  global195BridgeCache.clear();
  globalRegionPackCache.clear();
}

export function isSubEarthRoute(pathname: string): boolean {
  return pathname === SUB_EARTH_TILES_MANIFEST_PATH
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
    || pathname.startsWith(SUB_EARTH_GLOBAL_WEATHER_PREFIX);
}

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function jsonRes(status: number, body: unknown, cacheControl: string = SUB_EARTH_CACHE_CONTROL, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, 'cache-control': cacheControl, ...extra },
  });
}

function failRes(status: number, error: string, detail?: string, extra: Record<string, string> = {}): Response {
  return jsonRes(status, { ok: false, error, ...(detail ? { detail } : {}) }, 'no-store', extra);
}

function checkReadDeny(cids: readonly string[], storeCtx?: SubEarthStoreCtx): Response | null {
  if (storeCtx?.readDenyInvalid) {
    return failRes(503, DENY_INVALID_ERROR, undefined, storeCtx.denyHeaders ?? {});
  }
  if (typeof storeCtx?.readDenied === 'function') {
    for (const cid of cids) {
      const denied = storeCtx.readDenied(cid);
      if (denied) {
        return failRes(denied[0], denied[1], cid, storeCtx.denyHeaders ?? {});
      }
    }
  }
  return null;
}

function isEdgeCacheLike(candidate: unknown): candidate is EdgeSegmentCache {
  return Boolean(
    candidate
    && typeof (candidate as EdgeSegmentCache).match === 'function'
    && typeof (candidate as EdgeSegmentCache).put === 'function',
  );
}

function resolveDynamicEdgeCache(storeCtx?: SubEarthStoreCtx): EdgeSegmentCache | null {
  const disabled = storeCtx?.env?.ONTOLOGY_DISABLE_EDGE_CACHE;
  if (disabled === true || disabled === '1' || disabled === 'true') return null;
  if (storeCtx && 'edgeCache' in storeCtx) {
    if (storeCtx.edgeCache === null || storeCtx.edgeCache === false) return null;
    if (isEdgeCacheLike(storeCtx.edgeCache)) return storeCtx.edgeCache;
  }
  if (storeCtx?.deps && 'edgeCache' in storeCtx.deps) {
    if (storeCtx.deps.edgeCache === null || storeCtx.deps.edgeCache === false) return null;
    if (isEdgeCacheLike(storeCtx.deps.edgeCache)) return storeCtx.deps.edgeCache;
  }
  try {
    return createCloudflareEdgeSegmentCache();
  } catch {
    return null;
  }
}

function getNowMs(storeCtx?: SubEarthStoreCtx): number {
  const n = storeCtx?.deps?.now?.();
  if (n instanceof Date && Number.isFinite(n.getTime())) return n.getTime();
  return Date.now();
}

function resolveJmaFetch(storeCtx?: SubEarthStoreCtx): typeof fetch {
  if (typeof storeCtx?.deps?.jmaFetchImpl === 'function') return storeCtx.deps.jmaFetchImpl;
  if (typeof storeCtx?.deps?.realtimeFetchImpl === 'function') return storeCtx.deps.realtimeFetchImpl;
  if (typeof storeCtx?.deps?.fetchImpl === 'function') return storeCtx.deps.fetchImpl;
  return (input, init) => fetch(input, init);
}

function resolveOpenMeteoFetch(storeCtx?: SubEarthStoreCtx): typeof fetch {
  if (typeof storeCtx?.deps?.openMeteoFetchImpl === 'function') return storeCtx.deps.openMeteoFetchImpl;
  if (typeof storeCtx?.deps?.jmaFetchImpl === 'function') return storeCtx.deps.jmaFetchImpl;
  if (typeof storeCtx?.deps?.realtimeFetchImpl === 'function') return storeCtx.deps.realtimeFetchImpl;
  if (typeof storeCtx?.deps?.fetchImpl === 'function') return storeCtx.deps.fetchImpl;
  return (input, init) => fetch(input, init);
}

async function fetchLiveOpenMeteoWeather(
  regionId: GlobalInternationalRegionId,
  fetchFn: typeof fetch,
  nowMs: number,
  timeoutMs: number = SUB_EARTH_OPEN_METEO_TIMEOUT_MS,
): Promise<{ readonly weather: GlobalCityWeatherObservation | null; readonly reason: string | null }> {
  const region = getGlobalRegionDescriptor(regionId);
  if (!region) return { weather: null, reason: 'unknown-region' };
  const safeUrl = assertAllowlistedOpenMeteoUrl(buildOpenMeteoCityUrl(region.center.lat, region.center.lon));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(safeUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'user-agent': 'yataverse-sub-earth-edge/1.0',
        accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (res.status !== 200) {
      await res.body?.cancel?.().catch(() => {});
      return { weather: null, reason: 'open-meteo-http-' + res.status };
    }
    const raw = JSON.parse(await res.text());
    const weather = normalizeOpenMeteoCityWeather({
      regionId,
      raw,
      fallbackObservedAt: new Date(nowMs).toISOString(),
    });
    if (!weather) return { weather: null, reason: 'open-meteo-empty-observation' };
    return { weather, reason: null };
  } catch (err) {
    return { weather: null, reason: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

function parseIncludeSemantic(raw: string | null): boolean | null | 'invalid' {
  if (raw === null || raw.trim() === '') return null;
  const v = raw.trim().toLowerCase();
  if (v === '1' || v === 'true') return true;
  if (v === '0' || v === 'false') return false;
  return 'invalid';
}

function parseMaxHops(raw: string | null): number | 'invalid' {
  if (raw === null || raw.trim() === '') return 7;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return 'invalid';
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 1 || n > 7) return 'invalid';
  return n;
}

async function fetchJmaAllowlisted(
  rawUrl: string,
  fetchFn: typeof fetch,
  parseAs: 'json' | 'text',
  timeoutMs: number = SUB_EARTH_JMA_TIMEOUT_MS,
): Promise<unknown> {
  const safeUrl = assertAllowlistedJmaUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(safeUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'user-agent': 'yataverse-sub-earth-edge/1.0',
        accept: parseAs === 'json' ? 'application/json' : 'text/plain',
      },
      signal: controller.signal,
    });
    if (res.status !== 200) {
      await res.body?.cancel?.().catch(() => {});
      throw new Error('jma-http-' + res.status);
    }
    const text = await res.text();
    if (parseAs === 'text') return text;
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLiveJmaWeather(
  fetchFn: typeof fetch,
  nowMs: number,
): Promise<{ readonly weather: JmaTokyoWeatherObservation | null; readonly reason: string | null }> {
  try {
    const [forecastRes, latestTimeRes, warningRes] = await Promise.allSettled([
      fetchJmaAllowlisted(JMA_TOKYO_FORECAST_URL, fetchFn, 'json'),
      fetchJmaAllowlisted(JMA_AMEDAS_LATEST_TIME_URL, fetchFn, 'text'),
      fetchJmaAllowlisted(JMA_TOKYO_WARNING_URL, fetchFn, 'json'),
    ]);
    const latestTimeText = latestTimeRes.status === 'fulfilled' && typeof latestTimeRes.value === 'string'
      ? latestTimeRes.value.trim()
      : null;
    let amedasPointRaw: unknown = null;
    if (latestTimeText) {
      try {
        const pointUrl = buildJmaAmedasPointUrl(latestTimeText, JMA_AMEDAS_TOKYO_STATION_ID);
        amedasPointRaw = await fetchJmaAllowlisted(pointUrl, fetchFn, 'json');
      } catch {
        amedasPointRaw = null;
      }
    }
    const weather = normalizeJmaTokyoWeather({
      forecastRaw: forecastRes.status === 'fulfilled' ? forecastRes.value : null,
      amedasPointRaw,
      warningRaw: warningRes.status === 'fulfilled' ? warningRes.value : null,
      latestTimeText,
      fallbackObservedAt: new Date(nowMs).toISOString(),
    });
    if (!weather) {
      const reasons: string[] = [];
      if (forecastRes.status === 'rejected') reasons.push('forecast-failed');
      if (latestTimeRes.status === 'rejected') reasons.push('amedas-time-failed');
      if (amedasPointRaw === null) reasons.push('amedas-point-unavailable');
      return { weather: null, reason: reasons.length > 0 ? reasons.join(',') : 'jma-empty-observation' };
    }
    return { weather, reason: null };
  } catch (err) {
    return { weather: null, reason: err instanceof Error ? err.message : String(err) };
  }
}

async function loadVerifiedSemanticGraph(
  storeCtx?: SubEarthStoreCtx,
): Promise<
  | { readonly ok: true; readonly graph: SubEarthSemanticGraphPayload; readonly cid: string; readonly url: string }
  | { readonly ok: false; readonly absent?: boolean; readonly response: Response }
> {
  const graphTile = TOKYO_STATION_SUB_EARTH_MANIFEST.tiles.find((t) => t.id === 'tokyo-l4-semantic-graph');
  if (!graphTile) {
    return { ok: false, response: failRes(503, 'semantic-graph-tile-unconfigured') };
  }
  const denyRes = checkReadDeny([graphTile.cid], storeCtx);
  if (denyRes) return { ok: false, response: denyRes };

  if (!storeCtx?.hasStore || typeof storeCtx.readPublicBlock !== 'function') {
    return { ok: false, response: failRes(503, 'store-not-configured') };
  }

  const cacheKey = `${storeCtx.storeScope ?? 'default'}|${graphTile.cid}`;
  const cached = graphCache.get(cacheKey);
  if (cached) {
    graphCache.delete(cacheKey);
    graphCache.set(cacheKey, cached);
    return { ok: true, graph: cached, cid: graphTile.cid, url: graphTile.url };
  }

  const blockRes = await storeCtx.readPublicBlock(graphTile.cid);
  if (blockRes.denied && blockRes.error) {
    return { ok: false, response: failRes(blockRes.error[0], blockRes.error[1], graphTile.cid, storeCtx.denyHeaders ?? {}) };
  }
  if (blockRes.error) {
    return { ok: false, response: failRes(blockRes.error[0], blockRes.error[1], graphTile.cid) };
  }
  if (blockRes.absent || !blockRes.bytes) {
    return { ok: false, absent: true, response: failRes(502, 'semantic-graph-block-missing', graphTile.cid) };
  }

  let graph: SubEarthSemanticGraphPayload;
  try {
    const compressedBytes = blockRes.bytes;
    const rawBytes = new Uint8Array(fflateGunzipSync(compressedBytes));
    verifySubEarthTileTwoPin(
      compressedBytes,
      rawBytes,
      graphTile,
      sha256Hex(compressedBytes),
      sha256Hex(rawBytes),
    );
    const parsed = JSON.parse(new TextDecoder().decode(rawBytes)) as SubEarthSemanticGraphPayload;
    if (!parsed || !Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
      throw new Error('semantic-graph-shape-invalid');
    }
    graph = parsed;
  } catch (err) {
    return {
      ok: false,
      response: failRes(502, 'semantic-graph-verification-failed', err instanceof Error ? err.message : String(err)),
    };
  }

  while (graphCache.size >= GRAPH_CACHE_MAX_ENTRIES) {
    const oldestKey = graphCache.keys().next().value;
    if (oldestKey === undefined) break;
    graphCache.delete(oldestKey);
  }
  graphCache.set(cacheKey, graph);
  return { ok: true, graph, cid: graphTile.cid, url: graphTile.url };
}

async function loadVerifiedDynamicSnapshot(
  storeCtx?: SubEarthStoreCtx,
): Promise<
  | { readonly ok: true; readonly snapshot: DynamicUrbanSnapshotPayload; readonly cid: string; readonly url: string }
  | { readonly ok: false; readonly absent?: boolean; readonly response: Response }
> {
  const dsEntry = SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot;
  const denyRes = checkReadDeny([dsEntry.cid], storeCtx);
  if (denyRes) return { ok: false, response: denyRes };

  if (!storeCtx?.hasStore || typeof storeCtx.readPublicBlock !== 'function') {
    return { ok: false, response: failRes(503, 'store-not-configured') };
  }

  const cacheKey = `${storeCtx.storeScope ?? 'default'}|${dsEntry.cid}`;
  const cached = dynamicSnapshotCache.get(cacheKey);
  if (cached) {
    dynamicSnapshotCache.delete(cacheKey);
    dynamicSnapshotCache.set(cacheKey, cached);
    return { ok: true, snapshot: cached, cid: dsEntry.cid, url: dsEntry.url };
  }

  const blockRes = await storeCtx.readPublicBlock(dsEntry.cid);
  if (blockRes.denied && blockRes.error) {
    return { ok: false, response: failRes(blockRes.error[0], blockRes.error[1], dsEntry.cid, storeCtx.denyHeaders ?? {}) };
  }
  if (blockRes.error) {
    return { ok: false, response: failRes(blockRes.error[0], blockRes.error[1], dsEntry.cid) };
  }
  if (blockRes.absent || !blockRes.bytes) {
    return { ok: false, absent: true, response: failRes(502, 'dynamic-snapshot-block-missing', dsEntry.cid) };
  }

  let snapshot: DynamicUrbanSnapshotPayload;
  try {
    const compressedBytes = blockRes.bytes;
    const rawBytes = new Uint8Array(fflateGunzipSync(compressedBytes));
    verifySeamlessTileTwoPin(
      compressedBytes,
      rawBytes,
      dsEntry,
      sha256Hex(compressedBytes),
      sha256Hex(rawBytes),
    );
    const parsed = JSON.parse(new TextDecoder().decode(rawBytes)) as DynamicUrbanSnapshotPayload;
    if (!parsed || !parsed.weather || !parsed.graph || !Array.isArray(parsed.graph.nodes) || !Array.isArray(parsed.graph.edges)) {
      throw new Error('dynamic-snapshot-shape-invalid');
    }
    snapshot = parsed;
  } catch (err) {
    return {
      ok: false,
      response: failRes(502, 'dynamic-snapshot-verification-failed', err instanceof Error ? err.message : String(err)),
    };
  }

  while (dynamicSnapshotCache.size >= GRAPH_CACHE_MAX_ENTRIES) {
    const oldestKey = dynamicSnapshotCache.keys().next().value;
    if (oldestKey === undefined) break;
    dynamicSnapshotCache.delete(oldestKey);
  }
  dynamicSnapshotCache.set(cacheKey, snapshot);
  return { ok: true, snapshot, cid: dsEntry.cid, url: dsEntry.url };
}

async function loadVerifiedBuildingsIndex(
  storeCtx?: SubEarthStoreCtx,
): Promise<
  | { readonly ok: true; readonly index: BuildingsIndexPayload; readonly cid: string; readonly url: string }
  | { readonly ok: false; readonly response: Response }
> {
  const entry = BUILDING_BIM_LIFECYCLE_MANIFEST.indexBlock;
  const denyRes = checkReadDeny([entry.cid], storeCtx);
  if (denyRes) return { ok: false, response: denyRes };

  if (!storeCtx?.hasStore || typeof storeCtx.readPublicBlock !== 'function') {
    return { ok: false, response: failRes(503, 'store-not-configured') };
  }

  const cacheKey = `${storeCtx.storeScope ?? 'default'}|${entry.cid}`;
  const cached = buildingsIndexCache.get(cacheKey);
  if (cached) {
    buildingsIndexCache.delete(cacheKey);
    buildingsIndexCache.set(cacheKey, cached);
    return { ok: true, index: cached, cid: entry.cid, url: entry.url };
  }

  const blockRes = await storeCtx.readPublicBlock(entry.cid);
  if (blockRes.denied && blockRes.error) {
    return { ok: false, response: failRes(blockRes.error[0], blockRes.error[1], entry.cid, storeCtx.denyHeaders ?? {}) };
  }
  if (blockRes.error) {
    return { ok: false, response: failRes(blockRes.error[0], blockRes.error[1], entry.cid) };
  }
  if (blockRes.absent || !blockRes.bytes) {
    return { ok: false, response: failRes(502, 'buildings-index-block-missing', entry.cid) };
  }

  let parsed: BuildingsIndexPayload;
  try {
    const compressedBytes = blockRes.bytes;
    const rawBytes = new Uint8Array(fflateGunzipSync(compressedBytes));
    verifyBuildingBimBlockTwoPin(compressedBytes, rawBytes, entry, sha256Hex(compressedBytes), sha256Hex(rawBytes));
    const candidate = JSON.parse(new TextDecoder().decode(rawBytes)) as BuildingsIndexPayload;
    if (!candidate || !Array.isArray(candidate.buildings)) {
      throw new Error('buildings-index-shape-invalid');
    }
    parsed = candidate;
  } catch (err) {
    return {
      ok: false,
      response: failRes(502, 'buildings-index-verification-failed', err instanceof Error ? err.message : String(err)),
    };
  }

  while (buildingsIndexCache.size >= GRAPH_CACHE_MAX_ENTRIES) {
    const oldestKey = buildingsIndexCache.keys().next().value;
    if (oldestKey === undefined) break;
    buildingsIndexCache.delete(oldestKey);
  }
  buildingsIndexCache.set(cacheKey, parsed);
  return { ok: true, index: parsed, cid: entry.cid, url: entry.url };
}

async function loadVerifiedBuildingPack(
  buildingId: string,
  storeCtx?: SubEarthStoreCtx,
): Promise<
  | { readonly ok: true; readonly pack: SingleBuildingBimPackPayload; readonly cid: string; readonly url: string; readonly compressedBytes: number }
  | { readonly ok: false; readonly response: Response }
> {
  const entry = BUILDING_BIM_LIFECYCLE_MANIFEST.buildingPacks.find((p) => p.buildingId === buildingId);
  if (!entry) {
    return { ok: false, response: failRes(404, 'unknown-building-id', 'no pilot building found for: ' + buildingId) };
  }
  const denyRes = checkReadDeny([entry.cid], storeCtx);
  if (denyRes) return { ok: false, response: denyRes };

  if (!storeCtx?.hasStore || typeof storeCtx.readPublicBlock !== 'function') {
    return { ok: false, response: failRes(503, 'store-not-configured') };
  }

  const cacheKey = `${storeCtx.storeScope ?? 'default'}|${entry.cid}`;
  const cached = buildingPackCache.get(cacheKey);
  if (cached) {
    buildingPackCache.delete(cacheKey);
    buildingPackCache.set(cacheKey, cached);
    return { ok: true, pack: cached, cid: entry.cid, url: entry.url, compressedBytes: entry.compressedBytes };
  }

  const blockRes = await storeCtx.readPublicBlock(entry.cid);
  if (blockRes.denied && blockRes.error) {
    return { ok: false, response: failRes(blockRes.error[0], blockRes.error[1], entry.cid, storeCtx.denyHeaders ?? {}) };
  }
  if (blockRes.error) {
    return { ok: false, response: failRes(blockRes.error[0], blockRes.error[1], entry.cid) };
  }
  if (blockRes.absent || !blockRes.bytes) {
    return { ok: false, response: failRes(502, 'building-bim-pack-missing', entry.cid) };
  }

  let parsed: SingleBuildingBimPackPayload;
  try {
    const compressedBytes = blockRes.bytes;
    const rawBytes = new Uint8Array(fflateGunzipSync(compressedBytes));
    verifyBuildingBimBlockTwoPin(compressedBytes, rawBytes, entry, sha256Hex(compressedBytes), sha256Hex(rawBytes));
    const candidate = JSON.parse(new TextDecoder().decode(rawBytes)) as SingleBuildingBimPackPayload;
    if (!candidate || candidate.buildingId !== buildingId || !candidate.lifecycleGraph) {
      throw new Error('building-bim-pack-shape-invalid');
    }
    parsed = candidate;
  } catch (err) {
    return {
      ok: false,
      response: failRes(502, 'building-bim-pack-verification-failed', err instanceof Error ? err.message : String(err)),
    };
  }

  while (buildingPackCache.size >= GRAPH_CACHE_MAX_ENTRIES) {
    const oldestKey = buildingPackCache.keys().next().value;
    if (oldestKey === undefined) break;
    buildingPackCache.delete(oldestKey);
  }
  buildingPackCache.set(cacheKey, parsed);
  return { ok: true, pack: parsed, cid: entry.cid, url: entry.url, compressedBytes: entry.compressedBytes };
}

function extractBuildingIdParam(pathname: string, basePath: string, prefix: string, url: URL): string | null | 'slash' {
  if (pathname === basePath) return url.searchParams.get('buildingId');
  if (pathname.startsWith(prefix)) {
    const encoded = pathname.slice(prefix.length);
    if (!encoded || encoded.includes('/')) return 'slash';
    try {
      return decodeURIComponent(encoded);
    } catch {
      return 'slash';
    }
  }
  return null;
}

function parseLifecycleMaxHops(raw: string | null): number | 'invalid' {
  if (raw === null || raw.trim() === '') return 8;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return 'invalid';
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 1 || n > 8) return 'invalid';
  return n;
}

function dynamicCacheKeyUrl(mode: 'live' | 'pinned'): string {
  return `https://sub-earth-cache.yataverse.internal/v1/dynamic-snapshot/${mode}/${SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.cid}`;
}

function globalWeatherCacheKeyUrl(regionId: string, mode: 'live' | 'pinned', pinnedCid: string): string {
  return `https://sub-earth-cache.yataverse.internal/v1/global-weather/${regionId}/${mode}/${pinnedCid}`;
}

async function loadVerifiedGlobalRegionsManifest(
  storeCtx?: SubEarthStoreCtx,
): Promise<
  | { readonly ok: true; readonly manifest: GlobalRegionsManifestPayload; readonly cid: string; readonly url: string }
  | { readonly ok: false; readonly response: Response }
> {
  const entry = GLOBAL_BUILDING_TWIN_MANIFEST.regionsManifestBlock;
  const denyRes = checkReadDeny([entry.cid], storeCtx);
  if (denyRes) return { ok: false, response: denyRes };

  if (!storeCtx?.hasStore || typeof storeCtx.readPublicBlock !== 'function') {
    return { ok: false, response: failRes(503, 'store-not-configured') };
  }

  const cacheKey = `${storeCtx.storeScope ?? 'default'}|${entry.cid}`;
  const cached = globalRegionsManifestCache.get(cacheKey);
  if (cached) {
    globalRegionsManifestCache.delete(cacheKey);
    globalRegionsManifestCache.set(cacheKey, cached);
    return { ok: true, manifest: cached, cid: entry.cid, url: entry.url };
  }

  const blockRes = await storeCtx.readPublicBlock(entry.cid);
  if (blockRes.denied && blockRes.error) {
    return { ok: false, response: failRes(blockRes.error[0], blockRes.error[1], entry.cid, storeCtx.denyHeaders ?? {}) };
  }
  if (blockRes.error) {
    return { ok: false, response: failRes(blockRes.error[0], blockRes.error[1], entry.cid) };
  }
  if (blockRes.absent || !blockRes.bytes) {
    return { ok: false, response: failRes(502, 'global-regions-manifest-missing', entry.cid) };
  }

  let parsed: GlobalRegionsManifestPayload;
  try {
    const compressedBytes = blockRes.bytes;
    const rawBytes = new Uint8Array(fflateGunzipSync(compressedBytes));
    verifyGlobalBlockTwoPin(compressedBytes, rawBytes, entry, sha256Hex(compressedBytes), sha256Hex(rawBytes));
    const candidate = JSON.parse(new TextDecoder().decode(rawBytes)) as GlobalRegionsManifestPayload;
    if (!candidate || !Array.isArray(candidate.regions)) {
      throw new Error('global-regions-manifest-shape-invalid');
    }
    parsed = candidate;
  } catch (err) {
    return {
      ok: false,
      response: failRes(502, 'global-regions-manifest-verification-failed', err instanceof Error ? err.message : String(err)),
    };
  }

  while (globalRegionsManifestCache.size >= GRAPH_CACHE_MAX_ENTRIES) {
    const oldestKey = globalRegionsManifestCache.keys().next().value;
    if (oldestKey === undefined) break;
    globalRegionsManifestCache.delete(oldestKey);
  }
  globalRegionsManifestCache.set(cacheKey, parsed);
  return { ok: true, manifest: parsed, cid: entry.cid, url: entry.url };
}

async function loadVerifiedGlobal195Bridge(
  storeCtx?: SubEarthStoreCtx,
): Promise<
  | { readonly ok: true; readonly bridge: Global195CountriesBridgePayload; readonly cid: string; readonly url: string }
  | { readonly ok: false; readonly response: Response }
> {
  const entry = GLOBAL_BUILDING_TWIN_MANIFEST.countriesBridgeBlock;
  const denyRes = checkReadDeny([entry.cid], storeCtx);
  if (denyRes) return { ok: false, response: denyRes };

  if (!storeCtx?.hasStore || typeof storeCtx.readPublicBlock !== 'function') {
    return { ok: false, response: failRes(503, 'store-not-configured') };
  }

  const cacheKey = `${storeCtx.storeScope ?? 'default'}|${entry.cid}`;
  const cached = global195BridgeCache.get(cacheKey);
  if (cached) {
    global195BridgeCache.delete(cacheKey);
    global195BridgeCache.set(cacheKey, cached);
    return { ok: true, bridge: cached, cid: entry.cid, url: entry.url };
  }

  const blockRes = await storeCtx.readPublicBlock(entry.cid);
  if (blockRes.denied && blockRes.error) {
    return { ok: false, response: failRes(blockRes.error[0], blockRes.error[1], entry.cid, storeCtx.denyHeaders ?? {}) };
  }
  if (blockRes.error) {
    return { ok: false, response: failRes(blockRes.error[0], blockRes.error[1], entry.cid) };
  }
  if (blockRes.absent || !blockRes.bytes) {
    return { ok: false, response: failRes(502, 'global-195-bridge-missing', entry.cid) };
  }

  let parsed: Global195CountriesBridgePayload;
  try {
    const compressedBytes = blockRes.bytes;
    const rawBytes = new Uint8Array(fflateGunzipSync(compressedBytes));
    verifyGlobalBlockTwoPin(compressedBytes, rawBytes, entry, sha256Hex(compressedBytes), sha256Hex(rawBytes));
    const candidate = JSON.parse(new TextDecoder().decode(rawBytes)) as Global195CountriesBridgePayload;
    if (!candidate || !Array.isArray(candidate.countries)) {
      throw new Error('global-195-bridge-shape-invalid');
    }
    parsed = candidate;
  } catch (err) {
    return {
      ok: false,
      response: failRes(502, 'global-195-bridge-verification-failed', err instanceof Error ? err.message : String(err)),
    };
  }

  while (global195BridgeCache.size >= GRAPH_CACHE_MAX_ENTRIES) {
    const oldestKey = global195BridgeCache.keys().next().value;
    if (oldestKey === undefined) break;
    global195BridgeCache.delete(oldestKey);
  }
  global195BridgeCache.set(cacheKey, parsed);
  return { ok: true, bridge: parsed, cid: entry.cid, url: entry.url };
}

async function loadVerifiedGlobalRegionPack(
  regionId: GlobalInternationalRegionId,
  storeCtx?: SubEarthStoreCtx,
): Promise<
  | { readonly ok: true; readonly pack: GlobalRegionPackPayload; readonly cid: string; readonly url: string; readonly compressedBytes: number }
  | { readonly ok: false; readonly response: Response }
> {
  const entry = GLOBAL_BUILDING_TWIN_MANIFEST.regionPacks.find((p) => p.regionId === regionId);
  if (!entry) {
    return { ok: false, response: failRes(404, 'unknown-region-id', 'no region pack found for: ' + regionId) };
  }
  const denyRes = checkReadDeny([entry.cid], storeCtx);
  if (denyRes) return { ok: false, response: denyRes };

  if (!storeCtx?.hasStore || typeof storeCtx.readPublicBlock !== 'function') {
    return { ok: false, response: failRes(503, 'store-not-configured') };
  }

  const cacheKey = `${storeCtx.storeScope ?? 'default'}|${entry.cid}`;
  const cached = globalRegionPackCache.get(cacheKey);
  if (cached) {
    globalRegionPackCache.delete(cacheKey);
    globalRegionPackCache.set(cacheKey, cached);
    return { ok: true, pack: cached, cid: entry.cid, url: entry.url, compressedBytes: entry.compressedBytes };
  }

  const blockRes = await storeCtx.readPublicBlock(entry.cid);
  if (blockRes.denied && blockRes.error) {
    return { ok: false, response: failRes(blockRes.error[0], blockRes.error[1], entry.cid, storeCtx.denyHeaders ?? {}) };
  }
  if (blockRes.error) {
    return { ok: false, response: failRes(blockRes.error[0], blockRes.error[1], entry.cid) };
  }
  if (blockRes.absent || !blockRes.bytes) {
    return { ok: false, response: failRes(502, 'global-region-pack-missing', entry.cid) };
  }

  let parsed: GlobalRegionPackPayload;
  try {
    const compressedBytes = blockRes.bytes;
    const rawBytes = new Uint8Array(fflateGunzipSync(compressedBytes));
    verifyGlobalBlockTwoPin(compressedBytes, rawBytes, entry, sha256Hex(compressedBytes), sha256Hex(rawBytes));
    const candidate = JSON.parse(new TextDecoder().decode(rawBytes)) as GlobalRegionPackPayload;
    if (!candidate || candidate.regionId !== regionId || !Array.isArray(candidate.buildings)) {
      throw new Error('global-region-pack-shape-invalid');
    }
    parsed = candidate;
  } catch (err) {
    return {
      ok: false,
      response: failRes(502, 'global-region-pack-verification-failed', err instanceof Error ? err.message : String(err)),
    };
  }

  while (globalRegionPackCache.size >= GRAPH_CACHE_MAX_ENTRIES) {
    const oldestKey = globalRegionPackCache.keys().next().value;
    if (oldestKey === undefined) break;
    globalRegionPackCache.delete(oldestKey);
  }
  globalRegionPackCache.set(cacheKey, parsed);
  return { ok: true, pack: parsed, cid: entry.cid, url: entry.url, compressedBytes: entry.compressedBytes };
}

function parseOptionalFiniteCoord(raw: string | null): number | null | 'invalid' {
  if (raw === null || raw.trim() === '') return null;
  const n = Number(raw.trim());
  if (!Number.isFinite(n)) return 'invalid';
  return n;
}

function formatTokyoBuildingBimResponse(
  loaded: { readonly pack: SingleBuildingBimPackPayload; readonly cid: string; readonly url: string; readonly compressedBytes: number },
  extra: Record<string, unknown> = {},
) {
  const p = loaded.pack;
  return {
    ok: true,
    schema: p.schema,
    basisCid: loaded.cid,
    basisUrl: loaded.url,
    scaleGate: planSingleBuildingLazyBimLoad('L-3', p.buildingId, loaded.compressedBytes),
    buildingId: p.buildingId,
    buildingRid: p.buildingRid,
    phase4BuildingRid: p.phase4BuildingRid,
    plateauGmlId: p.plateauGmlId,
    nameJa: p.nameJa,
    nameEn: p.nameEn,
    addressJa: p.addressJa,
    lat: p.lat,
    lon: p.lon,
    footprint: p.footprint,
    heightMeters: p.heightMeters,
    plateauHeightMeters: p.plateauHeightMeters,
    floorsAboveGround: p.floorsAboveGround,
    floorsBelowGround: p.floorsBelowGround,
    grossFloorAreaSqm: p.grossFloorAreaSqm,
    completionYear: p.completionYear,
    structureTypeJa: p.structureTypeJa,
    usageClass: p.usageClass,
    zoningCode: p.zoningCode,
    dhcConnected: p.dhcConnected,
    frontageRoadRid: p.frontageRoadRid,
    observedAt: p.observedAt,
    payloadRetentionMode: p.payloadRetentionMode,
    commercialOk: p.commercialOk,
    licenseVerified: p.licenseVerified,
    piiExcluded: p.piiExcluded,
    containsNaturalPersonPii: p.containsNaturalPersonPii,
    containsRawContractText: p.containsRawContractText,
    publicSummaryOnly: p.publicSummaryOnly,
    r2Used: p.r2Used,
    b2BackedOnly: p.b2BackedOnly,
    proposalOnly: true,
    grantsAuthority: false,
    photoSources: p.photoSources,
    bimStoreys: p.bimStoreys,
    bimElements: p.bimElements,
    photoHypothesisResilienceNotes: p.photoHypothesisResilienceNotes,
    equipmentAssets: p.equipmentAssets,
    statutoryInspections: p.statutoryInspections,
    ...extra,
  };
}

function formatTokyoBuildingLifecycleResponse(
  loaded: { readonly pack: SingleBuildingBimPackPayload; readonly cid: string; readonly url: string; readonly compressedBytes: number },
  maxHops: number,
  extra: Record<string, unknown> = {},
) {
  const p = loaded.pack;
  const traversal = traverseBuildingLifecycleGraph(p.lifecycleGraph, p.buildingRid, maxHops);
  if (!traversal) return null;
  const backupGenHours = p.equipmentAssets.find((e) => e.category === 'backup-generator')?.backupFuelHours ?? 48;
  const compoundRiskSummary = {
    proposalOnly: true as const,
    grantsAuthority: false as const,
    scenarios: {
      floodSubstationBi: evaluateBuildingCompoundWhatIf({
        scenario: 'flood-substation-bi',
        buildingId: p.buildingId,
        floodDepthMeters: 0.8,
        backupGenHours,
        affectedEquipment: p.equipmentAssets,
        insurancePolicies: p.insurancePolicies,
        contracts: p.contracts,
      }),
      elevatorRecallOverdueInspection: evaluateBuildingCompoundWhatIf({
        scenario: 'elevator-recall-overdue-inspection',
        buildingId: p.buildingId,
        affectedEquipment: p.equipmentAssets,
        insurancePolicies: p.insurancePolicies,
        contracts: p.contracts,
      }),
      zebRetrofitValuation: evaluateBuildingCompoundWhatIf({
        scenario: 'zeb-retrofit-valuation',
        buildingId: p.buildingId,
        affectedEquipment: p.equipmentAssets,
        insurancePolicies: p.insurancePolicies,
        contracts: p.contracts,
        capexYen: 120_000_000,
        expectedNoiDeltaPercent: 0.2,
      }),
    },
  };
  return {
    ok: true,
    schema: BUILDING_LIFECYCLE_GRAPH_SCHEMA,
    basisCid: loaded.cid,
    basisUrl: loaded.url,
    scaleGate: planSingleBuildingLazyBimLoad('L-4', p.buildingId, loaded.compressedBytes),
    buildingId: p.buildingId,
    buildingRid: p.buildingRid,
    phase4BuildingRid: p.phase4BuildingRid,
    nameJa: p.nameJa,
    nameEn: p.nameEn,
    addressJa: p.addressJa,
    observedAt: p.observedAt,
    payloadRetentionMode: p.payloadRetentionMode,
    commercialOk: p.commercialOk,
    licenseVerified: p.licenseVerified,
    piiExcluded: p.piiExcluded,
    containsNaturalPersonPii: p.containsNaturalPersonPii,
    containsRawContractText: p.containsRawContractText,
    publicSummaryOnly: p.publicSummaryOnly,
    r2Used: p.r2Used,
    b2BackedOnly: p.b2BackedOnly,
    proposalOnly: true,
    grantsAuthority: false,
    domains: {
      bimStructure: { photoSources: p.photoSources, storeys: p.bimStoreys, elements: p.bimElements, resilienceNotes: p.photoHypothesisResilienceNotes },
      mepEquipment: p.equipmentAssets,
      aecSupplyChain: p.aecSupplyChain,
      landValuationRights: p.ownershipValuation,
      propertyManagementMaintenance: { parties: p.propertyManagement, statutoryInspections: p.statutoryInspections },
      tenantOccupancy: p.tenantAnchors,
      contractsLeasesSla: p.contracts,
      insuranceHazardPml: p.insurancePolicies,
      esgStatutes: { certifications: p.esgCertifications, statutes: p.statutes },
    },
    traversal,
    compoundRiskSummary,
    ...extra,
  };
}

export async function handleSubEarth(
  request: Request,
  url: URL,
  storeCtx?: SubEarthStoreCtx,
): Promise<Response | null> {
  const pathname = url.pathname;
  if (!isSubEarthRoute(pathname)) return null;

  const head = request.method === 'HEAD';
  if (request.method !== 'GET' && !head) {
    return failRes(405, 'method-not-allowed', 'GET, HEAD only', { allow: 'GET, HEAD' });
  }

  // 1. GET|HEAD /ontology/v1/sub-earth/tiles-manifest (8 tiles across L0.5..L-4; strict L0..L4 -> 0 tiles)
  if (pathname === SUB_EARTH_TILES_MANIFEST_PATH) {
    const denyRes = checkReadDeny(UNIFIED_SUB_EARTH_TILES.map((t) => t.cid), storeCtx);
    if (denyRes) return denyRes;

    const rawScale = url.searchParams.get('scale');
    let activeScale: string | null = null;
    if (rawScale !== null && rawScale.trim() !== '') {
      const normalized = normalizeUnifiedSubEarthScaleToken(rawScale);
      if (!normalized) {
        return failRes(400, 'invalid-sub-earth-scale', 'scale must be L0.5, L-0.5, L-1, L-1.5, L-2, L-2.5, L-3, L-4, or L0..L4');
      }
      activeScale = normalized.scale;
    }

    const rawBbox = url.searchParams.get('bbox');
    let bbox: SubEarthBbox | null = null;
    if (rawBbox !== null && rawBbox.trim() !== '') {
      bbox = parseBboxParam(rawBbox);
      if (!bbox) {
        return failRes(400, 'invalid-bbox', 'bbox must be minLon,minLat,maxLon,maxLat with valid non-inverted WGS84 coordinates');
      }
    }

    const includeSemantic = parseIncludeSemantic(url.searchParams.get('includeSemantic'));
    if (includeSemantic === 'invalid') {
      return failRes(400, 'invalid-include-semantic', 'includeSemantic must be 0, 1, true, or false');
    }

    const selectedTiles = selectUnifiedSubEarthTilesForFrustum(UNIFIED_SUB_EARTH_TILES, {
      scale: activeScale,
      bbox,
      includeSemantic: includeSemantic ?? undefined,
    });

    const body = JSON.stringify({
      ok: true,
      ...TOKYO_STATION_SUB_EARTH_MANIFEST,
      totalSpatialTiles: UNIFIED_SUB_EARTH_TILES.length,
      bridgeScaleCount: SEAMLESS_MOBILITY_MANIFEST.bridgeTiles.length,
      dynamicSnapshotPath: SUB_EARTH_DYNAMIC_SNAPSHOT_PATH,
      activeScale,
      requestedBbox: bbox,
      includeSemantic,
      tiles: selectedTiles,
    });
    return new Response(head ? null : body, {
      status: 200,
      headers: { ...JSON_HEADERS, 'cache-control': SUB_EARTH_CACHE_CONTROL },
    });
  }

  // 2. GET|HEAD /ontology/v1/sub-earth/dynamic-snapshot (?mode=pinned)
  if (pathname === SUB_EARTH_DYNAMIC_SNAPSHOT_PATH) {
    const dsEntry = SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot;
    const denyRes = checkReadDeny([dsEntry.cid], storeCtx);
    if (denyRes) return denyRes;

    const mode: 'live' | 'pinned' = url.searchParams.get('mode') === 'pinned' ? 'pinned' : 'live';
    const nowMs = getNowMs(storeCtx);
    const edgeCache = resolveDynamicEdgeCache(storeCtx);
    const key = dynamicCacheKeyUrl(mode);

    if (edgeCache) {
      try {
        const cached = await edgeCache.match(key);
        if (cached && cached.status === 200) {
          const cachedAtRaw = cached.headers.get(HEADER_DYNAMIC_CACHED_AT_MS);
          const cachedAtMs = cachedAtRaw ? Number(cachedAtRaw) : 0;
          if (Number.isFinite(cachedAtMs) && nowMs - cachedAtMs >= 0 && nowMs - cachedAtMs < SUB_EARTH_DYNAMIC_EDGE_CACHE_TTL_SEC * 1000) {
            const text = await cached.text();
            const parsed = JSON.parse(text) as Record<string, unknown>;
            const obsIso = typeof parsed.observedAt === 'string' ? parsed.observedAt : dsEntry.observedAt;
            const fm = computeDynamicFreshness(obsIso, nowMs);
            const version = typeof parsed.snapshotVersion === 'string'
              ? parsed.snapshotVersion
              : 'dyn-' + sha256Hex(new TextEncoder().encode(JSON.stringify({
                freshness: parsed.freshness,
                observedAt: obsIso,
                pinnedFallbackCid: dsEntry.cid,
              }))).slice(0, 16);
            const body = JSON.stringify({ ...parsed, snapshotVersion: version, ageSec: fm.ageSec, isStale: fm.isStale });
            return new Response(head ? null : body, {
              status: 200,
              headers: {
                ...JSON_HEADERS,
                'cache-control': SUB_EARTH_DYNAMIC_CACHE_CONTROL,
                etag: `W/"${version}"`,
                [HEADER_DYNAMIC_CACHE_STATUS]: 'hit',
              },
            });
          }
          await cached.body?.cancel?.().catch(() => {});
        }
      } catch {
        // Degrade cleanly on cache errors.
      }
    }

    const loaded = await loadVerifiedDynamicSnapshot(storeCtx);
    if (!loaded.ok) return loaded.response;
    const pinned = loaded.snapshot;

    let weather = pinned.weather;
    let freshness: 'live-jma-edge' | 'pinned-ipfs-fallback' = 'pinned-ipfs-fallback';
    let observedAt = pinned.observedAt;
    let jmaFallbackReason: string | null = mode === 'pinned' ? 'pinned-mode-requested' : null;

    if (mode === 'live') {
      const liveRes = await fetchLiveJmaWeather(resolveJmaFetch(storeCtx), nowMs);
      if (liveRes.weather) {
        weather = liveRes.weather;
        freshness = 'live-jma-edge';
        observedAt = liveRes.weather.observedAt;
        jmaFallbackReason = null;
      } else {
        jmaFallbackReason = liveRes.reason ?? 'jma-unavailable';
      }
    }

    const fm = computeDynamicFreshness(observedAt, nowMs);
    const snapshotVersion = 'dyn-' + sha256Hex(new TextEncoder().encode(JSON.stringify({
      freshness,
      observedAt,
      pinnedFallbackCid: dsEntry.cid,
      tempC: weather.tempC,
      windSpeedMs: weather.windSpeedMs,
      precipitationMmH: weather.precipitationMmH,
      meshes: pinned.humanFlowMeshes.length,
      ridership: pinned.stationRidershipFlows.length,
      traffic: pinned.trafficLinks.length,
      vehicles: pinned.vehicles.length,
    }))).slice(0, 16);
    const body = JSON.stringify({
      ok: true,
      schema: pinned.schema,
      region: pinned.region,
      freshness,
      snapshotVersion,
      observedAt,
      ageSec: fm.ageSec,
      isStale: fm.isStale,
      maxStaleSec: pinned.maxStaleSec,
      jmaFallbackReason,
      pinnedFallbackCid: dsEntry.cid,
      pinnedFallbackUrl: dsEntry.url,
      payloadRetentionMode: 'commercial-ok-body',
      commercialOk: true,
      licenseVerified: true,
      piiExcluded: true,
      r2Used: false,
      b2BackedOnly: true,
      kAnonymityMin: pinned.kAnonymityMin,
      individualTrackingForbidden: true,
      containsPrivatePlatePii: false,
      externalBrowserHostsRequired: [],
      weather,
      events: pinned.events,
      humanFlowMeshes: pinned.humanFlowMeshes,
      stationRidershipFlows: pinned.stationRidershipFlows,
      trafficLinks: pinned.trafficLinks,
      vehicles: pinned.vehicles,
      vehicleModels: pinned.vehicleModels,
      recalls: pinned.recalls,
      parts: pinned.parts,
      corporates: pinned.corporates,
      statutes: pinned.statutes,
      undergroundPassages: pinned.undergroundPassages,
      links: pinned.links,
    });

    if (edgeCache) {
      try {
        await edgeCache.put(key, new Response(body, {
          status: 200,
          headers: {
            ...JSON_HEADERS,
            'cache-control': SUB_EARTH_DYNAMIC_CACHE_CONTROL,
            etag: `W/"${snapshotVersion}"`,
            [HEADER_DYNAMIC_CACHED_AT_MS]: String(nowMs),
          },
        }));
      } catch {
        // Best-effort edge cache write.
      }
    }

    return new Response(head ? null : body, {
      status: 200,
      headers: {
        ...JSON_HEADERS,
        'cache-control': SUB_EARTH_DYNAMIC_CACHE_CONTROL,
        etag: `W/"${snapshotVersion}"`,
        [HEADER_DYNAMIC_CACHE_STATUS]: 'miss',
      },
    });
  }

  // 2b. GET|HEAD /ontology/v1/sub-earth/buildings-index (lightweight L-2 3-building index + /ipfs pointers)
  if (pathname === SUB_EARTH_BUILDINGS_INDEX_PATH) {
    const loaded = await loadVerifiedBuildingsIndex(storeCtx);
    if (!loaded.ok) return loaded.response;
    const body = JSON.stringify({
      ok: true,
      basisCid: loaded.cid,
      basisUrl: loaded.url,
      buildingCount: loaded.index.buildings.length,
      scaleGatePlanL2: planSingleBuildingLazyBimLoad('L-2', null),
      proposalOnly: true,
      grantsAuthority: false,
      ...loaded.index,
    });
    return new Response(head ? null : body, {
      status: 200,
      headers: { ...JSON_HEADERS, 'cache-control': SUB_EARTH_CACHE_CONTROL },
    });
  }

  // 2c. GET|HEAD /ontology/v1/sub-earth/building-bim/:buildingId (lazy single-building BIM + MEP + inspections)
  if (pathname === SUB_EARTH_BUILDING_BIM_PATH || pathname.startsWith(SUB_EARTH_BUILDING_BIM_PREFIX)) {
    const buildingId = extractBuildingIdParam(pathname, SUB_EARTH_BUILDING_BIM_PATH, SUB_EARTH_BUILDING_BIM_PREFIX, url);
    if (buildingId === 'slash' || !buildingId || !BUILDING_SLUG_RE.test(buildingId)) {
      return failRes(400, 'invalid-building-id', 'buildingId must be a valid lowercase slug');
    }
    if (!isValidPilotBuildingId(buildingId)) {
      return failRes(404, 'unknown-building-id', 'no pilot building found for: ' + buildingId);
    }
    const loaded = await loadVerifiedBuildingPack(buildingId, storeCtx);
    if (!loaded.ok) return loaded.response;
    const p = loaded.pack;
    const body = JSON.stringify({
      ok: true,
      schema: p.schema,
      basisCid: loaded.cid,
      basisUrl: loaded.url,
      scaleGate: planSingleBuildingLazyBimLoad('L-3', buildingId, loaded.compressedBytes),
      buildingId: p.buildingId,
      buildingRid: p.buildingRid,
      phase4BuildingRid: p.phase4BuildingRid,
      plateauGmlId: p.plateauGmlId,
      nameJa: p.nameJa,
      nameEn: p.nameEn,
      addressJa: p.addressJa,
      lat: p.lat,
      lon: p.lon,
      footprint: p.footprint,
      heightMeters: p.heightMeters,
      plateauHeightMeters: p.plateauHeightMeters,
      floorsAboveGround: p.floorsAboveGround,
      floorsBelowGround: p.floorsBelowGround,
      grossFloorAreaSqm: p.grossFloorAreaSqm,
      completionYear: p.completionYear,
      structureTypeJa: p.structureTypeJa,
      usageClass: p.usageClass,
      zoningCode: p.zoningCode,
      dhcConnected: p.dhcConnected,
      frontageRoadRid: p.frontageRoadRid,
      observedAt: p.observedAt,
      payloadRetentionMode: p.payloadRetentionMode,
      commercialOk: p.commercialOk,
      licenseVerified: p.licenseVerified,
      piiExcluded: p.piiExcluded,
      containsNaturalPersonPii: p.containsNaturalPersonPii,
      containsRawContractText: p.containsRawContractText,
      publicSummaryOnly: p.publicSummaryOnly,
      r2Used: p.r2Used,
      b2BackedOnly: p.b2BackedOnly,
      proposalOnly: true,
      grantsAuthority: false,
      photoSources: p.photoSources,
      bimStoreys: p.bimStoreys,
      bimElements: p.bimElements,
      photoHypothesisResilienceNotes: p.photoHypothesisResilienceNotes,
      equipmentAssets: p.equipmentAssets,
      statutoryInspections: p.statutoryInspections,
    });
    return new Response(head ? null : body, {
      status: 200,
      headers: { ...JSON_HEADERS, 'cache-control': SUB_EARTH_CACHE_CONTROL },
    });
  }

  // 2d. GET|HEAD /ontology/v1/sub-earth/building-lifecycle/:buildingId (unified 8-hop 9-domain graph + compound risk summary)
  if (pathname === SUB_EARTH_BUILDING_LIFECYCLE_PATH || pathname.startsWith(SUB_EARTH_BUILDING_LIFECYCLE_PREFIX)) {
    const buildingId = extractBuildingIdParam(pathname, SUB_EARTH_BUILDING_LIFECYCLE_PATH, SUB_EARTH_BUILDING_LIFECYCLE_PREFIX, url);
    if (buildingId === 'slash' || !buildingId || !BUILDING_SLUG_RE.test(buildingId)) {
      return failRes(400, 'invalid-building-id', 'buildingId must be a valid lowercase slug');
    }
    const maxHops = parseLifecycleMaxHops(url.searchParams.get('maxHops'));
    if (maxHops === 'invalid') {
      return failRes(400, 'invalid-max-hops', 'maxHops must be an integer between 1 and 8');
    }
    if (!isValidPilotBuildingId(buildingId)) {
      return failRes(404, 'unknown-building-id', 'no pilot building found for: ' + buildingId);
    }
    const loaded = await loadVerifiedBuildingPack(buildingId, storeCtx);
    if (!loaded.ok) return loaded.response;
    const p = loaded.pack;
    const traversal = traverseBuildingLifecycleGraph(p.lifecycleGraph, p.buildingRid, maxHops);
    if (!traversal) {
      return failRes(502, 'building-lifecycle-root-missing', p.buildingRid);
    }
    const backupGenHours = p.equipmentAssets.find((e) => e.category === 'backup-generator')?.backupFuelHours ?? 48;
    const compoundRiskSummary = {
      proposalOnly: true as const,
      grantsAuthority: false as const,
      scenarios: {
        floodSubstationBi: evaluateBuildingCompoundWhatIf({
          scenario: 'flood-substation-bi',
          buildingId: p.buildingId,
          floodDepthMeters: 0.8,
          backupGenHours,
          affectedEquipment: p.equipmentAssets,
          insurancePolicies: p.insurancePolicies,
          contracts: p.contracts,
        }),
        elevatorRecallOverdueInspection: evaluateBuildingCompoundWhatIf({
          scenario: 'elevator-recall-overdue-inspection',
          buildingId: p.buildingId,
          affectedEquipment: p.equipmentAssets,
          insurancePolicies: p.insurancePolicies,
          contracts: p.contracts,
        }),
        zebRetrofitValuation: evaluateBuildingCompoundWhatIf({
          scenario: 'zeb-retrofit-valuation',
          buildingId: p.buildingId,
          affectedEquipment: p.equipmentAssets,
          insurancePolicies: p.insurancePolicies,
          contracts: p.contracts,
          capexYen: 120_000_000,
          expectedNoiDeltaPercent: 0.2,
        }),
      },
    };
    const body = JSON.stringify({
      ok: true,
      schema: BUILDING_LIFECYCLE_GRAPH_SCHEMA,
      basisCid: loaded.cid,
      basisUrl: loaded.url,
      scaleGate: planSingleBuildingLazyBimLoad('L-4', buildingId, loaded.compressedBytes),
      buildingId: p.buildingId,
      buildingRid: p.buildingRid,
      phase4BuildingRid: p.phase4BuildingRid,
      nameJa: p.nameJa,
      nameEn: p.nameEn,
      addressJa: p.addressJa,
      observedAt: p.observedAt,
      payloadRetentionMode: p.payloadRetentionMode,
      commercialOk: p.commercialOk,
      licenseVerified: p.licenseVerified,
      piiExcluded: p.piiExcluded,
      containsNaturalPersonPii: p.containsNaturalPersonPii,
      containsRawContractText: p.containsRawContractText,
      publicSummaryOnly: p.publicSummaryOnly,
      r2Used: p.r2Used,
      b2BackedOnly: p.b2BackedOnly,
      proposalOnly: true,
      grantsAuthority: false,
      domains: {
        bimStructure: { photoSources: p.photoSources, storeys: p.bimStoreys, elements: p.bimElements, resilienceNotes: p.photoHypothesisResilienceNotes },
        mepEquipment: p.equipmentAssets,
        aecSupplyChain: p.aecSupplyChain,
        landValuationRights: p.ownershipValuation,
        propertyManagementMaintenance: { parties: p.propertyManagement, statutoryInspections: p.statutoryInspections },
        tenantOccupancy: p.tenantAnchors,
        contractsLeasesSla: p.contracts,
        insuranceHazardPml: p.insurancePolicies,
        esgStatutes: { certifications: p.esgCertifications, statutes: p.statutes },
      },
      traversal,
      compoundRiskSummary,
    });
    return new Response(head ? null : body, {
      status: 200,
      headers: { ...JSON_HEADERS, 'cache-control': SUB_EARTH_CACHE_CONTROL },
    });
  }

  // 2e. GET|HEAD /ontology/v1/sub-earth/regions-manifest (?lat=&lon=&scale=)
  if (pathname === SUB_EARTH_REGIONS_MANIFEST_PATH) {
    const lat = parseOptionalFiniteCoord(url.searchParams.get('lat'));
    const lon = parseOptionalFiniteCoord(url.searchParams.get('lon'));
    if (lat === 'invalid' || lon === 'invalid') {
      return failRes(400, 'invalid-spatial-point', 'lat and lon must be finite numbers');
    }
    const rawScale = url.searchParams.get('scale');
    let spatialRoute;
    try {
      spatialRoute = resolveGlobalRegionForPoint({ lat, lon, scale: rawScale });
    } catch (err) {
      return failRes(400, 'invalid-spatial-router-query', err instanceof Error ? err.message : String(err));
    }

    const loaded = await loadVerifiedGlobalRegionsManifest(storeCtx);
    if (!loaded.ok) return loaded.response;
    const body = JSON.stringify({
      ok: true,
      basisCid: loaded.cid,
      basisUrl: loaded.url,
      proposalOnly: true,
      grantsAuthority: false,
      activeRegionId: spatialRoute.activeRegionId,
      activeRegion: spatialRoute.activeRegion,
      matchedKind: spatialRoute.matchedKind,
      lazySkipped: spatialRoute.lazySkipped,
      nearestFlagshipRegionId: spatialRoute.nearestFlagshipRegionId,
      reusesPhase6TokyoBlocks: spatialRoute.reusesPhase6TokyoBlocks,
      spatialRoute,
      ...loaded.manifest,
    });
    return new Response(head ? null : body, {
      status: 200,
      headers: { ...JSON_HEADERS, 'cache-control': SUB_EARTH_CACHE_CONTROL },
    });
  }

  // 2f. GET|HEAD /ontology/v1/sub-earth/region/:regionId/{buildings-index|building-bim/:buildingId|building-lifecycle/:buildingId}
  if (pathname.startsWith(SUB_EARTH_REGION_PREFIX)) {
    const rest = pathname.slice(SUB_EARTH_REGION_PREFIX.length);
    const segments = rest.split('/');
    if (segments.length < 2 || segments.length > 3 || segments.some((s) => s.length === 0)) {
      return failRes(400, 'invalid-region-route', 'expected /region/:regionId/(buildings-index|building-bim/:buildingId|building-lifecycle/:buildingId)');
    }
    let regionId: string;
    let action: string;
    let rawBuildingId: string | null = null;
    try {
      regionId = decodeURIComponent(segments[0]!);
      action = decodeURIComponent(segments[1]!);
      if (segments.length === 3) rawBuildingId = decodeURIComponent(segments[2]!);
    } catch {
      return failRes(400, 'invalid-region-route', 'malformed path encoding');
    }

    if (!BUILDING_SLUG_RE.test(regionId)) {
      return failRes(400, 'invalid-region-id', 'regionId must be a valid lowercase slug');
    }

    if (action === 'buildings-index' && segments.length === 2) {
      if (regionId === 'jp-tokyo-marunouchi') {
        const loaded = await loadVerifiedBuildingsIndex(storeCtx);
        if (!loaded.ok) return loaded.response;
        const body = JSON.stringify({
          ok: true,
          regionId: 'jp-tokyo-marunouchi',
          reusesPhase6TokyoBlocks: true,
          basisCid: loaded.cid,
          basisUrl: loaded.url,
          buildingCount: loaded.index.buildings.length,
          scaleGatePlanL2: planSingleBuildingLazyBimLoad('L-2', null),
          proposalOnly: true,
          grantsAuthority: false,
          ...loaded.index,
        });
        return new Response(head ? null : body, {
          status: 200,
          headers: { ...JSON_HEADERS, 'cache-control': SUB_EARTH_CACHE_CONTROL },
        });
      }
      if (regionId === GLOBAL_FALLBACK_REGION_ID) {
        const loaded = await loadVerifiedGlobal195Bridge(storeCtx);
        if (!loaded.ok) return loaded.response;
        const body = JSON.stringify({
          ok: true,
          regionId: GLOBAL_FALLBACK_REGION_ID,
          reusesPhase6TokyoBlocks: false,
          basisCid: loaded.cid,
          basisUrl: loaded.url,
          embedsFullBim: false,
          buildingCount: 0,
          buildings: [],
          proposalOnly: true,
          grantsAuthority: false,
          ...loaded.bridge,
        });
        return new Response(head ? null : body, {
          status: 200,
          headers: { ...JSON_HEADERS, 'cache-control': SUB_EARTH_CACHE_CONTROL },
        });
      }
      if (!isValidGlobalInternationalRegionId(regionId)) {
        return failRes(404, 'unknown-region-id', 'no region found for: ' + regionId);
      }
      const loaded = await loadVerifiedGlobalRegionPack(regionId, storeCtx);
      if (!loaded.ok) return loaded.response;
      const body = JSON.stringify({
        ok: true,
        regionId,
        reusesPhase6TokyoBlocks: false,
        basisCid: loaded.cid,
        basisUrl: loaded.url,
        region: loaded.pack.region,
        observedAt: loaded.pack.observedAt,
        scaleGate: 'L-2-summary-only',
        embedsFullBim: false,
        buildingCount: loaded.pack.buildingsIndex.length,
        scaleGatePlanL2: planSingleBuildingLazyBimLoad('L-2', null),
        payloadRetentionMode: loaded.pack.payloadRetentionMode,
        commercialOk: loaded.pack.commercialOk,
        licenseVerified: loaded.pack.licenseVerified,
        piiExcluded: loaded.pack.piiExcluded,
        containsNaturalPersonPii: loaded.pack.containsNaturalPersonPii,
        containsRawContractText: loaded.pack.containsRawContractText,
        r2Used: loaded.pack.r2Used,
        b2BackedOnly: loaded.pack.b2BackedOnly,
        proposalOnly: true,
        grantsAuthority: false,
        buildings: loaded.pack.buildingsIndex,
      });
      return new Response(head ? null : body, {
        status: 200,
        headers: { ...JSON_HEADERS, 'cache-control': SUB_EARTH_CACHE_CONTROL },
      });
    }

    if (action === 'building-bim' && segments.length === 3) {
      if (!rawBuildingId || !BUILDING_SLUG_RE.test(rawBuildingId)) {
        return failRes(400, 'invalid-building-id', 'buildingId must be a valid lowercase slug');
      }
      if (regionId === 'jp-tokyo-marunouchi') {
        if (!isValidPilotBuildingId(rawBuildingId)) {
          return failRes(404, 'unknown-building-id', 'no Tokyo pilot building found for: ' + rawBuildingId);
        }
        const loaded = await loadVerifiedBuildingPack(rawBuildingId, storeCtx);
        if (!loaded.ok) return loaded.response;
        const body = JSON.stringify(formatTokyoBuildingBimResponse(loaded, {
          regionId: 'jp-tokyo-marunouchi',
          reusesPhase6TokyoBlocks: true,
        }));
        return new Response(head ? null : body, {
          status: 200,
          headers: { ...JSON_HEADERS, 'cache-control': SUB_EARTH_CACHE_CONTROL },
        });
      }
      if (!isValidGlobalInternationalRegionId(regionId)) {
        return failRes(404, 'unknown-region-id', 'no flagship region found for: ' + regionId);
      }
      const loaded = await loadVerifiedGlobalRegionPack(regionId, storeCtx);
      if (!loaded.ok) return loaded.response;
      const b = loaded.pack.buildings.find((item) => item.buildingId === rawBuildingId);
      if (!b) {
        return failRes(404, 'unknown-building-id', `building ${rawBuildingId} not found in region ${regionId}`);
      }
      const body = JSON.stringify({
        ok: true,
        schema: loaded.pack.schema,
        regionId,
        reusesPhase6TokyoBlocks: false,
        basisCid: loaded.cid,
        basisUrl: loaded.url,
        scaleGate: planSingleBuildingLazyBimLoad('L-3', b.buildingId, loaded.compressedBytes),
        buildingId: b.buildingId,
        buildingRid: b.buildingRid,
        overtureBuildingId: b.overtureBuildingId,
        nameEn: b.nameEn,
        nameLocal: b.nameLocal,
        address: b.address,
        lat: b.lat,
        lon: b.lon,
        footprint: b.footprint,
        heightMeters: b.heightMeters,
        floorsAboveGround: b.floorsAboveGround,
        floorsBelowGround: b.floorsBelowGround,
        grossFloorAreaSqm: b.grossFloorAreaSqm,
        completionYear: b.completionYear,
        structureTypeEn: b.structureTypeEn,
        usageClass: b.usageClass,
        zoningCode: b.zoningCode,
        districtEnergyConnected: b.districtEnergyConnected,
        observedAt: b.observedAt,
        payloadRetentionMode: b.payloadRetentionMode,
        commercialOk: b.commercialOk,
        licenseVerified: b.licenseVerified,
        piiExcluded: b.piiExcluded,
        containsNaturalPersonPii: b.containsNaturalPersonPii,
        containsRawContractText: b.containsRawContractText,
        publicSummaryOnly: b.publicSummaryOnly,
        r2Used: b.r2Used,
        b2BackedOnly: b.b2BackedOnly,
        proposalOnly: true,
        grantsAuthority: false,
        photoSources: b.photoSources,
        bimStoreys: b.bimStoreys,
        bimElements: b.bimElements,
        photoHypothesisResilienceNotes: b.photoHypothesisResilienceNotes,
        equipmentAssets: b.equipmentAssets,
        statutoryInspections: b.statutoryInspections,
      });
      return new Response(head ? null : body, {
        status: 200,
        headers: { ...JSON_HEADERS, 'cache-control': SUB_EARTH_CACHE_CONTROL },
      });
    }

    if (action === 'building-lifecycle' && segments.length === 3) {
      if (!rawBuildingId || !BUILDING_SLUG_RE.test(rawBuildingId)) {
        return failRes(400, 'invalid-building-id', 'buildingId must be a valid lowercase slug');
      }
      const maxHops = parseLifecycleMaxHops(url.searchParams.get('maxHops'));
      if (maxHops === 'invalid') {
        return failRes(400, 'invalid-max-hops', 'maxHops must be an integer between 1 and 8');
      }
      if (regionId === 'jp-tokyo-marunouchi') {
        if (!isValidPilotBuildingId(rawBuildingId)) {
          return failRes(404, 'unknown-building-id', 'no Tokyo pilot building found for: ' + rawBuildingId);
        }
        const loaded = await loadVerifiedBuildingPack(rawBuildingId, storeCtx);
        if (!loaded.ok) return loaded.response;
        const formatted = formatTokyoBuildingLifecycleResponse(loaded, maxHops, {
          regionId: 'jp-tokyo-marunouchi',
          reusesPhase6TokyoBlocks: true,
        });
        if (!formatted) return failRes(502, 'building-lifecycle-root-missing', loaded.pack.buildingRid);
        return new Response(head ? null : JSON.stringify(formatted), {
          status: 200,
          headers: { ...JSON_HEADERS, 'cache-control': SUB_EARTH_CACHE_CONTROL },
        });
      }
      if (!isValidGlobalInternationalRegionId(regionId)) {
        return failRes(404, 'unknown-region-id', 'no flagship region found for: ' + regionId);
      }
      const loaded = await loadVerifiedGlobalRegionPack(regionId, storeCtx);
      if (!loaded.ok) return loaded.response;
      const b = loaded.pack.buildings.find((item) => item.buildingId === rawBuildingId);
      if (!b) {
        return failRes(404, 'unknown-building-id', `building ${rawBuildingId} not found in region ${regionId}`);
      }
      const traversal = traverseGlobalBuildingLifecycleGraph(b.lifecycleGraph, b.buildingRid, maxHops);
      if (!traversal) return failRes(502, 'building-lifecycle-root-missing', b.buildingRid);
      const backupGenHours = b.equipmentAssets.find((e) => e.category === 'backup-generator')?.backupFuelHours ?? 48;
      const compoundRiskSummary = {
        proposalOnly: true as const,
        grantsAuthority: false as const,
        scenarios: {
          floodCoastalPowerBi: evaluateGlobalCompoundWhatIf({
            scenario: 'flood-coastal-power-bi',
            regionId,
            buildingId: b.buildingId,
            hazardSeverityLevel: 0.8,
            backupGenHours,
            affectedEquipment: b.equipmentAssets,
            insurancePolicies: b.insurancePolicies,
            contracts: b.contracts,
            statutes: b.statutes,
          }),
          liftRecallOverdueInspection: evaluateGlobalCompoundWhatIf({
            scenario: 'lift-recall-overdue-inspection',
            regionId,
            buildingId: b.buildingId,
            affectedEquipment: b.equipmentAssets,
            insurancePolicies: b.insurancePolicies,
            contracts: b.contracts,
            statutes: b.statutes,
          }),
          netzeroCarbonRetrofitCompliance: evaluateGlobalCompoundWhatIf({
            scenario: 'netzero-carbon-retrofit-compliance',
            regionId,
            buildingId: b.buildingId,
            affectedEquipment: b.equipmentAssets,
            insurancePolicies: b.insurancePolicies,
            contracts: b.contracts,
            statutes: b.statutes,
          }),
        },
      };
      const body = JSON.stringify({
        ok: true,
        schema: GLOBAL_LIFECYCLE_GRAPH_SCHEMA,
        regionId,
        reusesPhase6TokyoBlocks: false,
        basisCid: loaded.cid,
        basisUrl: loaded.url,
        scaleGate: planSingleBuildingLazyBimLoad('L-4', b.buildingId, loaded.compressedBytes),
        buildingId: b.buildingId,
        buildingRid: b.buildingRid,
        overtureBuildingId: b.overtureBuildingId,
        nameEn: b.nameEn,
        nameLocal: b.nameLocal,
        address: b.address,
        observedAt: b.observedAt,
        payloadRetentionMode: b.payloadRetentionMode,
        commercialOk: b.commercialOk,
        licenseVerified: b.licenseVerified,
        piiExcluded: b.piiExcluded,
        containsNaturalPersonPii: b.containsNaturalPersonPii,
        containsRawContractText: b.containsRawContractText,
        publicSummaryOnly: b.publicSummaryOnly,
        r2Used: b.r2Used,
        b2BackedOnly: b.b2BackedOnly,
        proposalOnly: true,
        grantsAuthority: false,
        domains: {
          bimStructure: { photoSources: b.photoSources, storeys: b.bimStoreys, elements: b.bimElements, resilienceNotes: b.photoHypothesisResilienceNotes },
          mepEquipment: b.equipmentAssets,
          aecSupplyChain: b.aecSupplyChain,
          landValuationRights: b.ownershipValuation,
          propertyManagementMaintenance: { parties: b.propertyManagement, statutoryInspections: b.statutoryInspections },
          tenantOccupancy: b.tenantAnchors,
          contractsLeasesSla: b.contracts,
          insuranceHazardPml: b.insurancePolicies,
          esgStatutes: { certifications: b.esgCertifications, statutes: b.statutes },
        },
        traversal,
        compoundRiskSummary,
      });
      return new Response(head ? null : body, {
        status: 200,
        headers: { ...JSON_HEADERS, 'cache-control': SUB_EARTH_CACHE_CONTROL },
      });
    }

    return failRes(404, 'unknown-region-action', 'supported actions: buildings-index, building-bim/:id, building-lifecycle/:id');
  }

  // 2g. GET|HEAD /ontology/v1/sub-earth/global-weather/:regionId (?mode=pinned)
  if (pathname === SUB_EARTH_GLOBAL_WEATHER_PATH || pathname.startsWith(SUB_EARTH_GLOBAL_WEATHER_PREFIX)) {
    const regionId = extractBuildingIdParam(pathname, SUB_EARTH_GLOBAL_WEATHER_PATH, SUB_EARTH_GLOBAL_WEATHER_PREFIX, url)
      ?? url.searchParams.get('regionId');
    if (regionId === 'slash' || !regionId || !BUILDING_SLUG_RE.test(regionId)) {
      return failRes(400, 'invalid-region-id', 'regionId must be a valid lowercase slug');
    }
    if (!isValidGlobalFlagshipRegionId(regionId)) {
      return failRes(404, 'unknown-region-id', 'no flagship weather region found for: ' + regionId);
    }

    const mode: 'live' | 'pinned' = url.searchParams.get('mode') === 'pinned' ? 'pinned' : 'live';
    const nowMs = getNowMs(storeCtx);
    const edgeCache = resolveDynamicEdgeCache(storeCtx);
    const pinnedPinCid = regionId === 'jp-tokyo-marunouchi'
      ? SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.cid
      : GLOBAL_BUILDING_TWIN_MANIFEST.regionPacks.find((p) => p.regionId === regionId)!.cid;
    const denyRes = checkReadDeny([pinnedPinCid], storeCtx);
    if (denyRes) return denyRes;

    const key = globalWeatherCacheKeyUrl(regionId, mode, pinnedPinCid);
    if (edgeCache) {
      try {
        const cached = await edgeCache.match(key);
        if (cached && cached.status === 200) {
          const cachedAtRaw = cached.headers.get(HEADER_DYNAMIC_CACHED_AT_MS);
          const cachedAtMs = cachedAtRaw ? Number(cachedAtRaw) : 0;
          if (Number.isFinite(cachedAtMs) && nowMs - cachedAtMs >= 0 && nowMs - cachedAtMs < SUB_EARTH_DYNAMIC_EDGE_CACHE_TTL_SEC * 1000) {
            const parsed = JSON.parse(await cached.text()) as Record<string, unknown>;
            const obsIso = typeof parsed.observedAt === 'string' ? parsed.observedAt : GLOBAL_BUILDING_TWIN_MANIFEST.observedAt;
            const fm = computeDynamicFreshness(obsIso, nowMs, GLOBAL_WEATHER_MAX_STALE_SEC);
            const body = JSON.stringify({ ...parsed, ageSec: fm.ageSec, isStale: fm.isStale });
            return new Response(head ? null : body, {
              status: 200,
              headers: {
                ...JSON_HEADERS,
                'cache-control': SUB_EARTH_DYNAMIC_CACHE_CONTROL,
                [HEADER_DYNAMIC_CACHE_STATUS]: 'hit',
              },
            });
          }
          await cached.body?.cancel?.().catch(() => {});
        }
      } catch {
        // Degrade cleanly on edge cache error.
      }
    }

    let weather: GlobalCityWeatherObservation;
    let freshness: 'live-jma-edge' | 'live-open-meteo-edge' | 'pinned-ipfs-fallback' = 'pinned-ipfs-fallback';
    let fallbackReason: string | null = mode === 'pinned' ? 'pinned-mode-requested' : null;
    let pinnedFallbackCid: string;
    let pinnedFallbackUrl: string;

    if (regionId === 'jp-tokyo-marunouchi') {
      const loaded = await loadVerifiedDynamicSnapshot(storeCtx);
      if (!loaded.ok) return loaded.response;
      pinnedFallbackCid = loaded.cid;
      pinnedFallbackUrl = loaded.url;
      let jmaObs = loaded.snapshot.weather;
      if (mode === 'live') {
        const liveRes = await fetchLiveJmaWeather(resolveJmaFetch(storeCtx), nowMs);
        if (liveRes.weather) {
          jmaObs = liveRes.weather;
          freshness = 'live-jma-edge';
          fallbackReason = null;
        } else {
          fallbackReason = liveRes.reason ?? 'jma-unavailable';
        }
      }
      weather = {
        schema: GLOBAL_WEATHER_SCHEMA,
        rid: jmaObs.rid,
        regionId: 'jp-tokyo-marunouchi',
        cityNameEn: 'Tokyo',
        countryIso2: 'JP',
        kotobaType: ':weather/GlobalCityObservation',
        provider: 'jma-www-jma-go-jp',
        observedAt: jmaObs.observedAt,
        tempC: jmaObs.tempC,
        humidityPct: jmaObs.humidityPct,
        pressureHpa: jmaObs.pressureHpa,
        precipitationMmH: jmaObs.precipitationMmH,
        windSpeedMs: jmaObs.windSpeedMs,
        windDirectionDeg: jmaObs.windDirection16 !== null ? jmaObs.windDirection16 * 22.5 : null,
        gustMs: jmaObs.gustMs,
        wmoWeatherCode: null,
        conditionText: jmaObs.weatherText ?? 'Observed (JMA)',
        hazardAdvisoryFlag: jmaObs.rainShiftToUndergroundRecommended,
        epistemicStatus: 'observed',
        dataOrigin: freshness === 'live-jma-edge' ? 'jma-public-bosai-json' : 'pinned-ipfs-baseline',
        license: 'Japan Meteorological Agency Public Bosai JSON (www.jma.go.jp)',
        commercialOk: true,
        licenseVerified: true,
        piiExcluded: true,
        externalBrowserHostsRequired: [],
        sourceUrl: jmaObs.sourceUrl,
      };
    } else {
      const loaded = await loadVerifiedGlobalRegionPack(regionId, storeCtx);
      if (!loaded.ok) return loaded.response;
      pinnedFallbackCid = loaded.cid;
      pinnedFallbackUrl = loaded.url;
      weather = loaded.pack.weatherBaseline;
      if (mode === 'live') {
        const liveRes = await fetchLiveOpenMeteoWeather(regionId, resolveOpenMeteoFetch(storeCtx), nowMs);
        if (liveRes.weather) {
          weather = liveRes.weather;
          freshness = 'live-open-meteo-edge';
          fallbackReason = null;
        } else {
          fallbackReason = liveRes.reason ?? 'open-meteo-unavailable';
        }
      }
    }

    const fm = computeDynamicFreshness(weather.observedAt, nowMs, GLOBAL_WEATHER_MAX_STALE_SEC);
    const body = JSON.stringify({
      ok: true,
      schema: GLOBAL_WEATHER_SCHEMA,
      regionId,
      freshness,
      observedAt: weather.observedAt,
      ageSec: fm.ageSec,
      isStale: fm.isStale,
      maxStaleSec: GLOBAL_WEATHER_MAX_STALE_SEC,
      fallbackReason,
      pinnedFallbackCid,
      pinnedFallbackUrl,
      payloadRetentionMode: 'commercial-ok-body',
      commercialOk: true,
      licenseVerified: true,
      piiExcluded: true,
      r2Used: false,
      b2BackedOnly: true,
      externalBrowserHostsRequired: [],
      weather,
    });

    if (edgeCache) {
      try {
        await edgeCache.put(key, new Response(body, {
          status: 200,
          headers: {
            ...JSON_HEADERS,
            'cache-control': SUB_EARTH_DYNAMIC_CACHE_CONTROL,
            [HEADER_DYNAMIC_CACHED_AT_MS]: String(nowMs),
          },
        }));
      } catch {
        // Best-effort edge cache write.
      }
    }

    return new Response(head ? null : body, {
      status: 200,
      headers: {
        ...JSON_HEADERS,
        'cache-control': SUB_EARTH_DYNAMIC_CACHE_CONTROL,
        [HEADER_DYNAMIC_CACHE_STATUS]: 'miss',
      },
    });
  }

  // 3. GET|HEAD /ontology/v1/sub-earth/object/:rid or ?rid=...&maxHops=7
  let rawRid: string | null = null;
  if (pathname === SUB_EARTH_OBJECT_PATH) {
    rawRid = url.searchParams.get('rid');
  } else if (pathname.startsWith(SUB_EARTH_OBJECT_PREFIX)) {
    const encoded = pathname.slice(SUB_EARTH_OBJECT_PREFIX.length);
    if (!encoded || encoded.includes('/')) {
      return failRes(400, 'invalid-sub-earth-rid', 'rid segment is required and must not contain slashes');
    }
    try {
      rawRid = decodeURIComponent(encoded);
    } catch {
      return failRes(400, 'invalid-sub-earth-rid', 'malformed rid encoding');
    }
  }

  if (!rawRid || !RID_SEGMENT_RE.test(rawRid)) {
    return failRes(400, 'invalid-sub-earth-rid', 'rid must match ri.ontology.yataverse.sub-earth.<slug>');
  }

  const maxHops = parseMaxHops(url.searchParams.get('maxHops'));
  if (maxHops === 'invalid') {
    return failRes(400, 'invalid-max-hops', 'maxHops must be an integer between 1 and 7');
  }

  // Fail closed on READ_DENY_CIDS for both L-4 graph and dynamic snapshot CIDs.
  const l4Tile = TOKYO_STATION_SUB_EARTH_MANIFEST.tiles.find((t) => t.id === 'tokyo-l4-semantic-graph');
  const denyBoth = checkReadDeny(
    [...(l4Tile ? [l4Tile.cid] : []), SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.cid],
    storeCtx,
  );
  if (denyBoth) return denyBoth;

  const [loadedL4, loadedDyn] = await Promise.all([
    loadVerifiedSemanticGraph(storeCtx),
    loadVerifiedDynamicSnapshot(storeCtx),
  ]);

  // Any hard error / 2-pin verification failure fails closed immediately.
  if (!loadedL4.ok && !loadedL4.absent) return loadedL4.response;
  if (!loadedDyn.ok && !loadedDyn.absent) return loadedDyn.response;
  if (!loadedL4.ok && !loadedDyn.ok) return loadedL4.response;

  const mergedGraph = mergeSubEarthSemanticGraphs(
    loadedL4.ok ? loadedL4.graph : null,
    loadedDyn.ok ? loadedDyn.snapshot.graph : null,
  );

  const traversal = traverseUnifiedSubEarthOntology(mergedGraph, rawRid, maxHops);
  if (!traversal) {
    return failRes(404, 'unknown-sub-earth-object', 'no object found for rid: ' + rawRid);
  }

  const body = JSON.stringify({
    ok: true,
    schema: SUB_EARTH_OBJECT_GRAPH_SCHEMA,
    basisCid: loadedL4.ok ? loadedL4.cid : loadedDyn.ok ? loadedDyn.cid : null,
    basisUrl: loadedL4.ok ? loadedL4.url : loadedDyn.ok ? loadedDyn.url : null,
    ...(loadedDyn.ok ? { dynamicBasisCid: loadedDyn.cid, dynamicBasisUrl: loadedDyn.url } : {}),
    proposalOnly: true,
    grantsAuthority: false,
    ...traversal,
  });
  return new Response(head ? null : body, {
    status: 200,
    headers: { ...JSON_HEADERS, 'cache-control': SUB_EARTH_CACHE_CONTROL },
  });
}
