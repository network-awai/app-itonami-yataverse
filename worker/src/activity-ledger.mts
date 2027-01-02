// AWAI-5252: Stateless read-only Bot / Collector Activity & Commit DAG Worker route.
//   GET|HEAD /ontology/v1/activity/ledger[?scale=all|L0|L1|L2|tokyo|sub-earth][&window=6h][&mode=pinned]
//
// Zero Durable Objects (ADR-0031), zero R2 (r2Used: false), zero PII (piiExcluded: true),
// ADR-0093 zero secrets/host tokens/private IPs. Supports RFC 9110 ETag / If-None-Match (304)
// conditional polling and Cloudflare caches.default (120s TTL).
import {
  buildActivityLedgerResponse,
  matchesIfNoneMatch,
  normalizeActivityScaleFilter,
  normalizeActivityWindowMin,
  type ActivityBotHealthSummary,
  type ActivityLedgerDynamicInput,
  type ActivityLedgerScaleFilter,
} from '../../ontology/realtime/activity-ledger-ontology.mts';
import {
  REALTIME_SNAPSHOT_MANIFEST,
  type RealtimeTelemetrySnapshot,
} from '../../ontology/realtime/realtime-telemetry-ontology.mts';
import { SEAMLESS_MOBILITY_MANIFEST } from '../../ontology/sub-earth/seamless-mobility-manifest.mts';
import { createCloudflareEdgeSegmentCache, type EdgeSegmentCache } from './b2-range.mts';
import {
  BOT_STATUS_LATEST_OBJECT_KEY,
  validateBotStatusLatest,
  type BotStatusStore,
} from './bot-status-latest.mts';
import { DENY_INVALID_ERROR } from './read-deny.mts';
import {
  REALTIME_SNAPSHOT_PATH,
  handleRealtimeTelemetry,
  type RealtimeStoreCtx,
} from './realtime-telemetry.mts';
import {
  SUB_EARTH_DYNAMIC_SNAPSHOT_PATH,
  handleSubEarth,
  type SubEarthStoreCtx,
} from './sub-earth.mts';

export const ACTIVITY_LEDGER_PATH = '/ontology/v1/activity/ledger' as const;
export const ACTIVITY_LEDGER_EDGE_CACHE_TTL_SEC = 120 as const;
export const ACTIVITY_LEDGER_CACHE_CONTROL = 'public, max-age=60, stale-while-revalidate=300' as const;

const HEADER_CACHED_AT_MS = 'x-yataverse-activity-cached-at';
const HEADER_CACHE_STATUS = 'yataverse-activity-cache';
const BOT_STATUS_MAX_BYTES = 64 * 1024;

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'x-content-type-options': 'nosniff',
  vary: 'Accept-Encoding',
} as const;

export interface ActivityLedgerStoreCtx extends RealtimeStoreCtx, SubEarthStoreCtx {
  readonly readCapped?: (source: Request | Response, cap: number) => Promise<Uint8Array | null>;
  readonly snapshotV2Store?: (BotStatusStore & Record<string, unknown>) | null;
}

export function isActivityLedgerRoute(pathname: string): boolean {
  return pathname === ACTIVITY_LEDGER_PATH;
}

function isEdgeCacheLike(candidate: unknown): candidate is EdgeSegmentCache {
  return Boolean(
    candidate
    && typeof (candidate as EdgeSegmentCache).match === 'function'
    && typeof (candidate as EdgeSegmentCache).put === 'function',
  );
}

function resolveActivityEdgeCache(storeCtx?: ActivityLedgerStoreCtx): EdgeSegmentCache | null {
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

function getNowMs(storeCtx?: ActivityLedgerStoreCtx): number {
  const n = storeCtx?.deps?.now?.();
  if (n instanceof Date && Number.isFinite(n.getTime())) return n.getTime();
  return Date.now();
}

function checkReadDeny(storeCtx?: ActivityLedgerStoreCtx): Response | null {
  if (storeCtx?.readDenyInvalid) {
    return new Response(JSON.stringify({ ok: false, error: DENY_INVALID_ERROR }), {
      status: 503,
      headers: { ...JSON_HEADERS, 'cache-control': 'no-store', ...(storeCtx.denyHeaders ?? {}) },
    });
  }
  if (typeof storeCtx?.readDenied === 'function') {
    for (const cid of [
      REALTIME_SNAPSHOT_MANIFEST.pinnedFallback.cid,
      SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.cid,
    ]) {
      const denied = storeCtx.readDenied(cid);
      if (denied) {
        return new Response(JSON.stringify({ ok: false, error: denied[1], cid }), {
          status: denied[0],
          headers: { ...JSON_HEADERS, 'cache-control': 'no-store', ...(storeCtx.denyHeaders ?? {}) },
        });
      }
    }
  }
  return null;
}

async function readSafeBotHealthSummary(storeCtx?: ActivityLedgerStoreCtx): Promise<ActivityBotHealthSummary | undefined> {
  // Strictly aggregate counts only: zero hostnames, zero bot timer names, zero free text (ADR-0093).
  const store = storeCtx?.snapshotV2Store;
  const readCapped = storeCtx?.readCapped;
  if (!store || typeof store.getAyatoriObject !== 'function' || typeof readCapped !== 'function') {
    return undefined;
  }
  try {
    const res = await store.getAyatoriObject(BOT_STATUS_LATEST_OBJECT_KEY);
    if (res.status !== 200) {
      await res.body?.cancel?.().catch(() => {});
      return undefined;
    }
    const bytes = await readCapped(res, BOT_STATUS_MAX_BYTES);
    if (!bytes) return undefined;
    const parsed = validateBotStatusLatest(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
    if (typeof parsed === 'string') return undefined;
    let okCount = 0;
    let failingCount = 0;
    let waitingOrPausedCount = 0;
    for (const b of parsed.bots) {
      if (b.health === 'ok') okCount += 1;
      else if (b.health === 'failing' || b.health === 'stuck' || b.health === 'late') failingCount += 1;
      else waitingOrPausedCount += 1;
    }
    return {
      reportedCount: parsed.bots.length,
      okCount,
      failingCount,
      waitingOrPausedCount,
      lastSupervisorAt: parsed.at,
      hasStateCopyHead: parsed.stateCopy !== null,
    };
  } catch {
    return undefined;
  }
}

async function loadRealtimeSnapshotForLedger(
  scale: ActivityLedgerScaleFilter,
  mode: string | null,
  storeCtx?: ActivityLedgerStoreCtx,
): Promise<RealtimeTelemetrySnapshot | null> {
  if (scale === 'tokyo' || scale === 'sub-earth') return null;
  const qs = new URLSearchParams();
  if (scale === 'L0' || scale === 'L1' || scale === 'L2') qs.set('scale', scale);
  if (mode === 'pinned') qs.set('mode', 'pinned');
  const query = qs.toString();
  const internalUrl = new URL(`https://yataverse.com${REALTIME_SNAPSHOT_PATH}${query ? '?' + query : ''}`);
  try {
    const res = await handleRealtimeTelemetry(new Request(internalUrl.toString()), internalUrl, storeCtx);
    if (!res || res.status !== 200) {
      await res?.body?.cancel?.().catch(() => {});
      return null;
    }
    const parsed = await res.json() as RealtimeTelemetrySnapshot & { ok?: boolean };
    if (!parsed || !Array.isArray(parsed.objects) || !Array.isArray(parsed.sources)) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function loadDynamicInputForLedger(
  scale: ActivityLedgerScaleFilter,
  mode: string | null,
  storeCtx?: ActivityLedgerStoreCtx,
): Promise<ActivityLedgerDynamicInput | null> {
  if (scale === 'L1' || scale === 'L2') return null;
  const internalUrl = new URL(
    `https://yataverse.com${SUB_EARTH_DYNAMIC_SNAPSHOT_PATH}${mode === 'pinned' ? '?mode=pinned' : ''}`,
  );
  try {
    const res = await handleSubEarth(new Request(internalUrl.toString()), internalUrl, storeCtx);
    if (!res || res.status !== 200) {
      await res?.body?.cancel?.().catch(() => {});
      return null;
    }
    const p = await res.json() as {
      ok?: boolean;
      freshness?: 'live-jma-edge' | 'pinned-ipfs-fallback';
      observedAt?: string;
      snapshotVersion?: string | null;
      pinnedFallbackCid?: string;
      weather?: { rid?: string; tempC?: number | null; windSpeedMs?: number | null } | null;
      humanFlowMeshes?: Array<{ kAnonymityMin?: number }>;
      stationRidershipFlows?: Array<{ kAnonymityMin?: number }>;
      trafficLinks?: unknown[];
    };
    if (!p || p.ok !== true) return null;
    const minK = [...(p.humanFlowMeshes ?? []), ...(p.stationRidershipFlows ?? [])]
      .map((x) => (typeof x?.kAnonymityMin === 'number' ? x.kAnonymityMin : 15))
      .reduce((acc, v) => Math.min(acc, v), 15);
    return {
      freshness: p.freshness === 'live-jma-edge' ? 'live-jma-edge' : 'pinned-ipfs-fallback',
      observedAt: typeof p.observedAt === 'string' ? p.observedAt : SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.observedAt,
      snapshotVersion: typeof p.snapshotVersion === 'string' ? p.snapshotVersion : null,
      pinnedFallbackCid: typeof p.pinnedFallbackCid === 'string' ? p.pinnedFallbackCid : SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.cid,
      weatherTempC: typeof p.weather?.tempC === 'number' ? p.weather.tempC : null,
      weatherWindSpeedMs: typeof p.weather?.windSpeedMs === 'number' ? p.weather.windSpeedMs : null,
      weatherRid: typeof p.weather?.rid === 'string' ? p.weather.rid : null,
      humanFlowMeshCount: Array.isArray(p.humanFlowMeshes) ? p.humanFlowMeshes.length : 0,
      stationRidershipCount: Array.isArray(p.stationRidershipFlows) ? p.stationRidershipFlows.length : 0,
      trafficLinkCount: Array.isArray(p.trafficLinks) ? p.trafficLinks.length : 0,
      kAnonymityMin: minK,
    };
  } catch {
    return null;
  }
}

function cacheKeyUrl(scale: ActivityLedgerScaleFilter, windowMin: number, mode: string | null): string {
  const m = mode === 'pinned' ? 'pinned' : 'live';
  return `https://activity-cache.yataverse.internal/v1/ledger/${scale}/${windowMin}/${m}/${REALTIME_SNAPSHOT_MANIFEST.pinnedFallback.cid}`;
}

function buildNotModifiedResponse(etag: string, cacheStatus: 'hit' | 'miss'): Response {
  return new Response(null, {
    status: 304,
    headers: {
      etag,
      'cache-control': ACTIVITY_LEDGER_CACHE_CONTROL,
      'x-content-type-options': 'nosniff',
      vary: 'Accept-Encoding',
      [HEADER_CACHE_STATUS]: cacheStatus,
    },
  });
}

export async function handleActivityLedger(
  request: Request,
  url: URL,
  storeCtx?: ActivityLedgerStoreCtx,
): Promise<Response | null> {
  if (!isActivityLedgerRoute(url.pathname)) return null;

  const denyRes = checkReadDeny(storeCtx);
  if (denyRes) return denyRes;

  const head = request.method === 'HEAD';
  if (request.method !== 'GET' && !head) {
    return new Response(JSON.stringify({ ok: false, error: 'method-not-allowed' }), {
      status: 405,
      headers: { ...JSON_HEADERS, 'cache-control': 'no-store', allow: 'GET, HEAD' },
    });
  }

  const rawScale = url.searchParams.get('scale');
  const scale = normalizeActivityScaleFilter(rawScale);
  if (!scale) {
    return new Response(JSON.stringify({
      ok: false,
      error: 'invalid-activity-scale',
      detail: 'scale must be all, L0, L1, L2, tokyo, or sub-earth',
    }), {
      status: 400,
      headers: { ...JSON_HEADERS, 'cache-control': 'no-store' },
    });
  }
  const windowMin = normalizeActivityWindowMin(url.searchParams.get('window'));
  const modeParam = url.searchParams.get('mode');
  const mode = modeParam === 'pinned' ? 'pinned' : null;
  const ifNoneMatch = request.headers.get('if-none-match');
  const nowMs = getNowMs(storeCtx);
  const edgeCache = resolveActivityEdgeCache(storeCtx);
  const key = cacheKeyUrl(scale, windowMin, mode);

  if (edgeCache) {
    try {
      const cached = await edgeCache.match(key);
      if (cached && cached.status === 200) {
        const cachedAtRaw = cached.headers.get(HEADER_CACHED_AT_MS);
        const cachedAtMs = cachedAtRaw ? Number(cachedAtRaw) : 0;
        const cachedEtag = cached.headers.get('etag');
        if (
          Number.isFinite(cachedAtMs)
          && nowMs - cachedAtMs >= 0
          && nowMs - cachedAtMs < ACTIVITY_LEDGER_EDGE_CACHE_TTL_SEC * 1000
          && cachedEtag
        ) {
          if (matchesIfNoneMatch(ifNoneMatch, cachedEtag)) {
            await cached.body?.cancel?.().catch(() => {});
            return buildNotModifiedResponse(cachedEtag, 'hit');
          }
          const body = await cached.text();
          return new Response(head ? null : body, {
            status: 200,
            headers: {
              ...JSON_HEADERS,
              'cache-control': ACTIVITY_LEDGER_CACHE_CONTROL,
              etag: cachedEtag,
              [HEADER_CACHE_STATUS]: 'hit',
            },
          });
        }
        await cached.body?.cancel?.().catch(() => {});
      }
    } catch {
      // Degrade cleanly on edge cache errors.
    }
  }

  const [realtimeSnapshot, dynamicInput, botHealth] = await Promise.all([
    loadRealtimeSnapshotForLedger(scale, mode, storeCtx),
    loadDynamicInputForLedger(scale, mode, storeCtx),
    readSafeBotHealthSummary(storeCtx),
  ]);

  const ledger = buildActivityLedgerResponse({
    realtimeSnapshot,
    dynamicInput,
    scale,
    windowMin,
    nowMs,
    botHealth,
  });
  const etag = ledger.head.etag;
  const body = JSON.stringify(ledger);

  if (edgeCache) {
    try {
      await edgeCache.put(key, new Response(body, {
        status: 200,
        headers: {
          ...JSON_HEADERS,
          'cache-control': ACTIVITY_LEDGER_CACHE_CONTROL,
          etag,
          [HEADER_CACHED_AT_MS]: String(nowMs),
        },
      }));
    } catch {
      // Best-effort stateless cache write.
    }
  }

  if (matchesIfNoneMatch(ifNoneMatch, etag)) {
    return buildNotModifiedResponse(etag, 'miss');
  }

  return new Response(head ? null : body, {
    status: 200,
    headers: {
      ...JSON_HEADERS,
      'cache-control': ACTIVITY_LEDGER_CACHE_CONTROL,
      etag,
      [HEADER_CACHE_STATUS]: 'miss',
    },
  });
}
