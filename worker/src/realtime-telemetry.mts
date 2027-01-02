// AWAI-4754: Edge-collected live real-time Earth & space telemetry Worker route
// with stateless Cloudflare caches.default (180s TTL, zero DO changes), strict
// HTTPS SSRF allowlist, and seamless 2-pin /ipfs/<cid> fallback.
// Zero external browser hosts required (externalBrowserHostsRequired: []).
import crypto from 'node:crypto';
import { gunzipSync as fflateGunzipSync } from 'fflate';
import {
  REALTIME_FEED_CONTRACTS,
  REALTIME_SNAPSHOT_MANIFEST,
  assertAllowlistedRealtimeUrl,
  buildRealtimeTelemetrySnapshot,
  feedIdsForScale,
  filterRealtimeSnapshotByScale,
  normalizeCelestrakStations,
  normalizeNasaEonet,
  normalizeNoaaSwpc,
  normalizeRealtimeScaleToken,
  normalizeUsgsEarthquakes,
  parseUtcTimestampMs,
  refreshRealtimeSnapshotFreshness,
  verifyRealtimeTwoPin,
  type RealtimeFeedId,
  type RealtimeFreshnessMode,
  type RealtimeOntologyObject,
  type RealtimeScale,
  type RealtimeSourceStatus,
  type RealtimeTelemetrySnapshot,
} from '../../ontology/realtime/realtime-telemetry-ontology.mts';
import { createCloudflareEdgeSegmentCache, type EdgeSegmentCache } from './b2-range.mts';
import { DENY_INVALID_ERROR } from './read-deny.mts';

export const REALTIME_MANIFEST_PATH = '/ontology/v1/realtime/manifest' as const;
export const REALTIME_SNAPSHOT_PATH = '/ontology/v1/realtime/snapshot' as const;
export const REALTIME_EDGE_CACHE_TTL_SEC = 180 as const;
export const REALTIME_UPSTREAM_TIMEOUT_MS = 4_500 as const;
export const REALTIME_SNAPSHOT_CACHE_CONTROL = 'public, max-age=180, stale-while-revalidate=600' as const;
export const REALTIME_MANIFEST_CACHE_CONTROL = 'public, max-age=300' as const;

const HEADER_CACHED_AT_MS = 'x-yataverse-realtime-cached-at';
const HEADER_CACHE_STATUS = 'yataverse-realtime-cache';

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'x-content-type-options': 'nosniff',
} as const;

export interface RealtimeStoreCtx {
  readonly hasStore?: boolean;
  readonly env?: Record<string, unknown>;
  readonly deps?: {
    readonly edgeCache?: EdgeSegmentCache | null | false;
    readonly fetchImpl?: typeof fetch;
    readonly realtimeFetchImpl?: typeof fetch;
    readonly now?: () => Date;
  };
  readonly edgeCache?: EdgeSegmentCache | null | false;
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

export function isRealtimeTelemetryRoute(pathname: string): boolean {
  return pathname === REALTIME_MANIFEST_PATH || pathname === REALTIME_SNAPSHOT_PATH;
}

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function computeRealtimeSnapshotVersion(
  scale: RealtimeScale | 'all',
  freshness: RealtimeFreshnessMode,
  sources: readonly RealtimeSourceStatus[],
  objects: readonly RealtimeOntologyObject[],
): string {
  const payload = JSON.stringify({
    scale,
    freshness,
    sources: sources.map((s) => [s.feedId, s.status, s.observedAt, s.objectCount]),
    objects: objects.map((o) => [
      o.id,
      o.type,
      'occurredAt' in o
        ? o.occurredAt
        : 'eventDate' in o
          ? o.eventDate
          : 'observedAt' in o
            ? o.observedAt
            : o.epoch,
    ]),
  });
  return 'rt-' + sha256Hex(new TextEncoder().encode(payload)).slice(0, 16);
}

function isEdgeCacheLike(candidate: unknown): candidate is EdgeSegmentCache {
  return Boolean(
    candidate
    && typeof (candidate as EdgeSegmentCache).match === 'function'
    && typeof (candidate as EdgeSegmentCache).put === 'function',
  );
}

function resolveRealtimeEdgeCache(storeCtx?: RealtimeStoreCtx): EdgeSegmentCache | null {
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

function checkReadDenyForPinned(storeCtx?: RealtimeStoreCtx): Response | null {
  if (storeCtx?.readDenyInvalid) {
    return new Response(JSON.stringify({ ok: false, error: DENY_INVALID_ERROR }), {
      status: 503,
      headers: { ...JSON_HEADERS, 'cache-control': 'no-store', ...(storeCtx.denyHeaders ?? {}) },
    });
  }
  if (typeof storeCtx?.readDenied === 'function') {
    const cid = REALTIME_SNAPSHOT_MANIFEST.pinnedFallback.cid;
    const denied = storeCtx.readDenied(cid);
    if (denied) {
      return new Response(JSON.stringify({ ok: false, error: denied[1], cid }), {
        status: denied[0],
        headers: { ...JSON_HEADERS, 'cache-control': 'no-store', ...(storeCtx.denyHeaders ?? {}) },
      });
    }
  }
  return null;
}

function getNowMs(storeCtx?: RealtimeStoreCtx): number {
  const n = storeCtx?.deps?.now?.();
  if (n instanceof Date && Number.isFinite(n.getTime())) return n.getTime();
  return Date.now();
}

function resolveUpstreamFetch(storeCtx?: RealtimeStoreCtx): typeof fetch {
  if (typeof storeCtx?.deps?.realtimeFetchImpl === 'function') {
    return storeCtx.deps.realtimeFetchImpl;
  }
  if (typeof storeCtx?.deps?.fetchImpl === 'function') {
    return storeCtx.deps.fetchImpl;
  }
  return (input, init) => fetch(input, init);
}

async function fetchAllowlistedWithTimeout(
  url: string,
  fetchFn: typeof fetch,
  timeoutMs = REALTIME_UPSTREAM_TIMEOUT_MS,
): Promise<unknown> {
  const safeUrl = assertAllowlistedRealtimeUrl(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(safeUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'user-agent': 'yataverse-realtime-edge/1.0',
        accept: 'application/json,text/plain;q=0.9',
      },
      signal: controller.signal,
    });
    if (res.status !== 200) {
      await res.body?.cancel?.().catch(() => {});
      throw new Error('upstream-http-' + res.status);
    }
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  } finally {
    clearTimeout(timer);
  }
}

async function loadPinnedFallbackSnapshot(storeCtx?: RealtimeStoreCtx): Promise<RealtimeTelemetrySnapshot | null> {
  if (!storeCtx?.hasStore || typeof storeCtx.readPublicBlock !== 'function') {
    return null;
  }
  const pf = REALTIME_SNAPSHOT_MANIFEST.pinnedFallback;
  let blockRes: Awaited<ReturnType<NonNullable<RealtimeStoreCtx['readPublicBlock']>>>;
  try {
    blockRes = await storeCtx.readPublicBlock(pf.cid);
  } catch {
    return null;
  }
  if (blockRes.denied || blockRes.error || blockRes.absent || !blockRes.bytes) {
    return null;
  }
  try {
    const compressedBytes = blockRes.bytes;
    const rawBytes = new Uint8Array(fflateGunzipSync(compressedBytes));
    verifyRealtimeTwoPin(
      compressedBytes,
      rawBytes,
      pf,
      sha256Hex(compressedBytes),
      sha256Hex(rawBytes),
    );
    const parsed = JSON.parse(new TextDecoder().decode(rawBytes)) as RealtimeTelemetrySnapshot;
    if (!parsed || !Array.isArray(parsed.objects)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function getContract(feedId: RealtimeFeedId) {
  return REALTIME_FEED_CONTRACTS.find((c) => c.id === feedId)!;
}

function extractFallbackForFeed(
  pinned: RealtimeTelemetrySnapshot | null,
  feedId: RealtimeFeedId,
): { objects: RealtimeOntologyObject[]; observedAt: string | null } {
  if (!pinned) return { objects: [], observedAt: null };
  const objects = pinned.objects.filter((o) => o.sourceFeed === feedId);
  const src = pinned.sources.find((s) => s.feedId === feedId);
  return {
    objects,
    observedAt: src?.observedAt ?? pinned.observedAt ?? null,
  };
}

async function collectLiveWithFallback(
  scale: RealtimeScale | null,
  mode: string | null,
  storeCtx?: RealtimeStoreCtx,
): Promise<RealtimeTelemetrySnapshot> {
  const nowMs = getNowMs(storeCtx);
  const pf = REALTIME_SNAPSHOT_MANIFEST.pinnedFallback;
  const activeFeeds = feedIdsForScale(scale);

  if (mode === 'pinned') {
    const pinned = await loadPinnedFallbackSnapshot(storeCtx);
    if (pinned) {
      const filtered = filterRealtimeSnapshotByScale(
        {
          ...pinned,
          freshness: 'pinned-ipfs-fallback',
          pinnedFallbackCid: pf.cid,
          pinnedFallbackUrl: pf.url,
          sources: pinned.sources.map((s) => ({
            ...s,
            status: s.objectCount > 0 ? 'pinned-fallback' : 'unavailable',
          })),
        },
        scale,
        nowMs,
      );
      return filtered;
    }
    return buildRealtimeTelemetrySnapshot({
      objects: [],
      sources: activeFeeds.map((feedId) => ({
        feedId,
        status: 'unavailable',
        objectCount: 0,
        observedAt: null,
        note: 'pinned-block-unavailable',
      })),
      observedAt: pf.observedAt,
      nowMs,
      freshness: 'pinned-ipfs-fallback',
      scale: scale ?? 'all',
      pinnedFallbackCid: pf.cid,
      snapshotVersion: computeRealtimeSnapshotVersion(scale ?? 'all', 'pinned-ipfs-fallback', activeFeeds.map((feedId) => ({
        feedId,
        status: 'unavailable',
        objectCount: 0,
        observedAt: null,
        note: 'pinned-block-unavailable',
      })), []),
    });
  }

  const fetchFn = resolveUpstreamFetch(storeCtx);
  const results = await Promise.all(activeFeeds.map(async (feedId): Promise<{
    feedId: RealtimeFeedId;
    objects: RealtimeOntologyObject[];
    observedAt: string | null;
    status: 'live' | 'unavailable';
    note: string | null;
  }> => {
    const contract = getContract(feedId);
    if (feedId === 'usgs-earthquakes') {
      try {
        const raw = await fetchAllowlistedWithTimeout(contract.urls[0]!, fetchFn);
        const items = normalizeUsgsEarthquakes(raw, 40);
        if (items.length === 0) return { feedId, objects: [], observedAt: null, status: 'unavailable', note: 'zero-features' };
        return { feedId, objects: items, observedAt: new Date(nowMs).toISOString(), status: 'live', note: null };
      } catch (err) {
        return { feedId, objects: [], observedAt: null, status: 'unavailable', note: err instanceof Error ? err.message : 'fetch-failed' };
      }
    }
    if (feedId === 'nasa-eonet') {
      try {
        const raw = await fetchAllowlistedWithTimeout(contract.urls[0]!, fetchFn);
        const items = normalizeNasaEonet(raw, 35);
        if (items.length === 0) return { feedId, objects: [], observedAt: null, status: 'unavailable', note: 'zero-events' };
        return { feedId, objects: items, observedAt: new Date(nowMs).toISOString(), status: 'live', note: null };
      } catch (err) {
        return { feedId, objects: [], observedAt: null, status: 'unavailable', note: err instanceof Error ? err.message : 'fetch-failed' };
      }
    }
    if (feedId === 'noaa-swpc') {
      const [kpRes, windRes, xrayRes] = await Promise.allSettled([
        fetchAllowlistedWithTimeout(contract.urls[0]!, fetchFn),
        fetchAllowlistedWithTimeout(contract.urls[1]!, fetchFn),
        fetchAllowlistedWithTimeout(contract.urls[2]!, fetchFn),
      ]);
      const kpRaw = kpRes.status === 'fulfilled' ? kpRes.value : null;
      const windRaw = windRes.status === 'fulfilled' ? windRes.value : null;
      const xrayRaw = xrayRes.status === 'fulfilled' ? xrayRes.value : null;
      const obs = normalizeNoaaSwpc(kpRaw, windRaw, xrayRaw, new Date(nowMs).toISOString());
      if (!obs) {
        return { feedId, objects: [], observedAt: null, status: 'unavailable', note: 'all-noaa-subfeeds-failed' };
      }
      const notes: string[] = [];
      if (kpRes.status === 'rejected') notes.push('kp-fallback-null');
      if (windRes.status === 'rejected') notes.push('wind-fallback-null');
      if (xrayRes.status === 'rejected') notes.push('xray-fallback-null');
      return {
        feedId,
        objects: [obs],
        observedAt: obs.observedAt,
        status: 'live',
        note: notes.length > 0 ? notes.join(',') : null,
      };
    }
    try {
      const raw = await fetchAllowlistedWithTimeout(contract.urls[0]!, fetchFn);
      const items = normalizeCelestrakStations(raw, nowMs, 20);
      if (items.length === 0) return { feedId, objects: [], observedAt: null, status: 'unavailable', note: 'zero-stations' };
      return { feedId, objects: items, observedAt: new Date(nowMs).toISOString(), status: 'live', note: null };
    } catch (err) {
      return { feedId, objects: [], observedAt: null, status: 'unavailable', note: err instanceof Error ? err.message : 'fetch-failed' };
    }
  }));

  const anyFailed = results.some((r) => r.status !== 'live');
  const pinned = anyFailed ? await loadPinnedFallbackSnapshot(storeCtx) : null;

  const objects: RealtimeOntologyObject[] = [];
  const sources: RealtimeSourceStatus[] = [];
  let liveFeeds = 0;
  let fallbackFeeds = 0;

  for (const r of results) {
    if (r.status === 'live') {
      objects.push(...r.objects);
      sources.push({
        feedId: r.feedId,
        status: 'live',
        objectCount: r.objects.length,
        observedAt: r.observedAt,
        note: r.note,
      });
      liveFeeds += 1;
    } else {
      const fb = extractFallbackForFeed(pinned, r.feedId);
      if (fb.objects.length > 0) {
        objects.push(...fb.objects);
        sources.push({
          feedId: r.feedId,
          status: 'pinned-fallback',
          objectCount: fb.objects.length,
          observedAt: fb.observedAt,
          note: r.note,
        });
        fallbackFeeds += 1;
      } else {
        sources.push({
          feedId: r.feedId,
          status: 'unavailable',
          objectCount: 0,
          observedAt: null,
          note: r.note,
        });
      }
    }
  }

  let freshness: RealtimeFreshnessMode = 'pinned-ipfs-fallback';
  if (liveFeeds === activeFeeds.length) {
    freshness = 'live-edge-collected';
  } else if (liveFeeds > 0) {
    freshness = 'partial-live-with-ipfs-fallback';
  }

  // Honest observedAt: when live feeds are present, reflect the latest live observation so
  // a single pinned-fallback feed never marks live feeds stale (fallback freshness stays separated
  // per source and via fallbackFeedCount / fallbackObservedAt / hasFallbackFeeds).
  let observedAt = new Date(nowMs).toISOString();
  if (liveFeeds === 0) {
    observedAt = pinned?.observedAt ?? pf.observedAt;
  } else {
    let latestLiveMs = -Infinity;
    for (const s of sources) {
      if (s.status !== 'live' || !s.observedAt) continue;
      const ms = parseUtcTimestampMs(s.observedAt);
      if (ms !== null && ms >= latestLiveMs) {
        latestLiveMs = ms;
        observedAt = s.observedAt;
      }
    }
  }

  const effectiveScale = scale ?? 'all';
  const snapshotVersion = computeRealtimeSnapshotVersion(effectiveScale, freshness, sources, objects);

  return buildRealtimeTelemetrySnapshot({
    objects,
    sources,
    observedAt,
    nowMs,
    freshness,
    scale: effectiveScale,
    pinnedFallbackCid: pf.cid,
    snapshotVersion,
  });
}

function cacheKeyUrl(scale: RealtimeScale | null, mode: string | null): string {
  const s = scale ?? 'all';
  const m = mode === 'pinned' ? 'pinned' : 'live';
  return `https://realtime-cache.yataverse.internal/v1/snapshot/${s}/${m}/${REALTIME_SNAPSHOT_MANIFEST.pinnedFallback.cid}`;
}

export async function handleRealtimeTelemetry(
  request: Request,
  url: URL,
  storeCtx?: RealtimeStoreCtx,
): Promise<Response | null> {
  const pathname = url.pathname;
  if (!isRealtimeTelemetryRoute(pathname)) return null;

  const denyRes = checkReadDenyForPinned(storeCtx);
  if (denyRes) return denyRes;

  const head = request.method === 'HEAD';
  if (request.method !== 'GET' && !head) {
    return new Response(JSON.stringify({ ok: false, error: 'method-not-allowed' }), {
      status: 405,
      headers: { ...JSON_HEADERS, 'cache-control': 'no-store', allow: 'GET, HEAD' },
    });
  }

  if (pathname === REALTIME_MANIFEST_PATH) {
    const body = JSON.stringify({
      ok: true,
      ...REALTIME_SNAPSHOT_MANIFEST,
    });
    return new Response(head ? null : body, {
      status: 200,
      headers: { ...JSON_HEADERS, 'cache-control': REALTIME_MANIFEST_CACHE_CONTROL },
    });
  }

  // GET|HEAD /ontology/v1/realtime/snapshot
  const rawScale = url.searchParams.get('scale');
  let scale: RealtimeScale | null = null;
  if (rawScale !== null && rawScale.trim() !== '') {
    scale = normalizeRealtimeScaleToken(rawScale);
    if (!scale) {
      return new Response(JSON.stringify({
        ok: false,
        error: 'invalid-realtime-scale',
        detail: 'scale must be L0, L1, L2, earth, earth-moon, or solar-system',
      }), {
        status: 400,
        headers: { ...JSON_HEADERS, 'cache-control': 'no-store' },
      });
    }
  }
  const modeParam = url.searchParams.get('mode');
  const mode = modeParam === 'pinned' ? 'pinned' : null;
  const nowMs = getNowMs(storeCtx);
  const edgeCache = resolveRealtimeEdgeCache(storeCtx);
  const key = cacheKeyUrl(scale, mode);

  if (edgeCache) {
    try {
      const cached = await edgeCache.match(key);
      if (cached && cached.status === 200) {
        const cachedAtRaw = cached.headers.get(HEADER_CACHED_AT_MS);
        const cachedAtMs = cachedAtRaw ? Number(cachedAtRaw) : 0;
        if (Number.isFinite(cachedAtMs) && nowMs - cachedAtMs >= 0 && nowMs - cachedAtMs < REALTIME_EDGE_CACHE_TTL_SEC * 1000) {
          const text = await cached.text();
          // Recompute dynamic per-feed and summary freshness honestly on cache hit.
          const parsed = JSON.parse(text) as RealtimeTelemetrySnapshot & { ok: true };
          const refreshed = refreshRealtimeSnapshotFreshness(parsed, nowMs);
          const version = refreshed.snapshotVersion
            ?? computeRealtimeSnapshotVersion(refreshed.scale, refreshed.freshness, refreshed.sources, refreshed.objects);
          const body = JSON.stringify({ ...refreshed, ok: true, snapshotVersion: version });
          return new Response(head ? null : body, {
            status: 200,
            headers: {
              ...JSON_HEADERS,
              'cache-control': REALTIME_SNAPSHOT_CACHE_CONTROL,
              etag: `W/"${version}"`,
              [HEADER_CACHE_STATUS]: 'hit',
            },
          });
        }
        await cached.body?.cancel?.().catch(() => {});
      }
    } catch {
      // Degrade cleanly on cache errors.
    }
  }

  const snapshot = await collectLiveWithFallback(scale, mode, storeCtx);
  const version = snapshot.snapshotVersion
    ?? computeRealtimeSnapshotVersion(snapshot.scale, snapshot.freshness, snapshot.sources, snapshot.objects);
  const body = JSON.stringify({ ok: true, ...snapshot, snapshotVersion: version });

  if (edgeCache) {
    try {
      await edgeCache.put(key, new Response(body, {
        status: 200,
        headers: {
          ...JSON_HEADERS,
          'cache-control': REALTIME_SNAPSHOT_CACHE_CONTROL,
          etag: `W/"${version}"`,
          [HEADER_CACHED_AT_MS]: String(nowMs),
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
      'cache-control': REALTIME_SNAPSHOT_CACHE_CONTROL,
      etag: `W/"${version}"`,
      [HEADER_CACHE_STATUS]: 'miss',
    },
  });
}
