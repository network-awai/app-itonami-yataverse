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
import { createCloudflareEdgeSegmentCache, type EdgeSegmentCache } from './b2-range.mts';
import { DENY_INVALID_ERROR } from './read-deny.mts';

export const SUB_EARTH_TILES_MANIFEST_PATH = '/ontology/v1/sub-earth/tiles-manifest' as const;
export const SUB_EARTH_DYNAMIC_SNAPSHOT_PATH = '/ontology/v1/sub-earth/dynamic-snapshot' as const;
export const SUB_EARTH_OBJECT_PATH = '/ontology/v1/sub-earth/object' as const;
export const SUB_EARTH_OBJECT_PREFIX = '/ontology/v1/sub-earth/object/' as const;
export const SUB_EARTH_CACHE_CONTROL = 'public, max-age=300' as const;
export const SUB_EARTH_DYNAMIC_CACHE_CONTROL = 'public, max-age=300, stale-while-revalidate=600' as const;
export const SUB_EARTH_DYNAMIC_EDGE_CACHE_TTL_SEC = 300 as const;
export const SUB_EARTH_JMA_TIMEOUT_MS = 4_500 as const;

const HEADER_DYNAMIC_CACHED_AT_MS = 'x-yataverse-sub-earth-dynamic-cached-at';
const HEADER_DYNAMIC_CACHE_STATUS = 'yataverse-sub-earth-dynamic-cache';

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'x-content-type-options': 'nosniff',
} as const;

const RID_SEGMENT_RE = /^ri\.ontology\.yataverse\.sub-earth\.[a-z0-9][a-z0-9-]{0,95}$/;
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

export function clearSubEarthGraphCache(): void {
  graphCache.clear();
  dynamicSnapshotCache.clear();
}

export function isSubEarthRoute(pathname: string): boolean {
  return pathname === SUB_EARTH_TILES_MANIFEST_PATH
    || pathname === SUB_EARTH_DYNAMIC_SNAPSHOT_PATH
    || pathname === SUB_EARTH_OBJECT_PATH
    || pathname.startsWith(SUB_EARTH_OBJECT_PREFIX);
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

function dynamicCacheKeyUrl(mode: 'live' | 'pinned'): string {
  return `https://sub-earth-cache.yataverse.internal/v1/dynamic-snapshot/${mode}/${SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.cid}`;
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
    const body = JSON.stringify({
      ok: true,
      schema: pinned.schema,
      region: pinned.region,
      freshness,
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
