// AWAI-4755: Scale-gated same-origin client loader for live Yataverse real-time telemetry ontology
// (GET /ontology/v1/realtime/snapshot?scale=L0|L1|L2).
// Zero external browser hosts, zero node:* imports, fail-closed host & schema validation.
import type { CosmicScaleId } from '../../../ontology/cosmic-frame/cosmic-ephemeris.mts';
import {
  REALTIME_TELEMETRY_SCHEMA,
  propagateGpToSubsatellite,
  refreshRealtimeSnapshotFreshness,
  type EarthEventObject,
  type OrbitalStationObject,
  type RealtimeFreshnessMode,
  type RealtimeOntologyLink,
  type RealtimeSourceStatus,
  type RealtimeTelemetrySnapshot,
  type SeismicEventObject,
  type SpaceWeatherObservationObject,
} from '../../../ontology/realtime/realtime-telemetry-ontology.mts';
import type { TemporalLayerId } from '../sql-worker/temporal-datasets.mts';
import { isPrivateOrLoopbackHost } from '../../../src/private-host.mts';

export type RealtimeScaleToken = 'L0' | 'L1' | 'L2';

export interface LoadedRealtimeTelemetry {
  readonly fetched: boolean;
  readonly scale: CosmicScaleId;
  readonly scaleToken: RealtimeScaleToken | null;
  readonly url: string | null;
  readonly snapshot: RealtimeTelemetrySnapshot | null;
  readonly freshness: RealtimeFreshnessMode | null;
  readonly observedAt: string | null;
  readonly isStale: boolean;
  readonly liveFeedCount: number;
  readonly fallbackFeedCount: number;
  readonly unavailableFeedCount: number;
  readonly liveObservedAt: string | null;
  readonly liveAgeSec: number | null;
  readonly fallbackObservedAt: string | null;
  readonly pinnedFallbackCid: string | null;
  readonly snapshotVersion: string | null;
  readonly etag: string | null;
  readonly objectCount: number;
  readonly linkCount: number;
  readonly sources: readonly RealtimeSourceStatus[];
  readonly seismicEvents: readonly SeismicEventObject[];
  readonly earthEvents: readonly EarthEventObject[];
  readonly spaceWeather: SpaceWeatherObservationObject | null;
  readonly orbitalStations: readonly OrbitalStationObject[];
  readonly links: readonly RealtimeOntologyLink[];
  readonly skippedReason: 'scale-gated-l3-l4' | 'inactive-l0-layer' | null;
}

export interface LoadRealtimeTelemetryOptions {
  readonly scale: CosmicScaleId;
  readonly temporalLayer?: TemporalLayerId;
  readonly baseUrl?: string;
  readonly forceRefresh?: boolean;
  readonly fetchImpl?: typeof fetch;
}

const memoryCache = new Map<string, LoadedRealtimeTelemetry>();

export function resolveSameOriginRealtimeSnapshotUrl(
  scaleToken: RealtimeScaleToken,
  baseUrl = '',
): string {
  const path = '/ontology/v1/realtime/snapshot?scale=' + scaleToken;
  const trimmedBase = baseUrl.trim();
  if (!trimmedBase) return path;

  let parsed: URL;
  try {
    parsed = new URL(trimmedBase);
  } catch {
    throw new Error('realtime-loader-url-rejected: invalid baseUrl');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('realtime-loader-url-rejected: baseUrl must use https');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('realtime-loader-url-rejected: baseUrl must not include credentials, query, or hash');
  }
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrLoopbackHost(host)) {
    throw new Error('realtime-loader-url-rejected: private or loopback baseUrl forbidden');
  }
  if (host !== 'yataverse.com' && !host.endsWith('.yataverse.com')) {
    throw new Error('realtime-loader-url-rejected: external host forbidden (' + host + ')');
  }
  return parsed.origin + path;
}

export function clearRealtimeTelemetryLoaderCache(): void {
  memoryCache.clear();
}

function emptyResult(
  scale: CosmicScaleId,
  skippedReason: 'scale-gated-l3-l4' | 'inactive-l0-layer',
): LoadedRealtimeTelemetry {
  return {
    fetched: false,
    scale,
    scaleToken: null,
    url: null,
    snapshot: null,
    freshness: null,
    observedAt: null,
    isStale: false,
    liveFeedCount: 0,
    fallbackFeedCount: 0,
    unavailableFeedCount: 0,
    liveObservedAt: null,
    liveAgeSec: null,
    fallbackObservedAt: null,
    pinnedFallbackCid: null,
    snapshotVersion: null,
    etag: null,
    objectCount: 0,
    linkCount: 0,
    sources: [],
    seismicEvents: [],
    earthEvents: [],
    spaceWeather: null,
    orbitalStations: [],
    links: [],
    skippedReason,
  };
}

function splitSnapshotObjects(snapshot: RealtimeTelemetrySnapshot): {
  seismicEvents: SeismicEventObject[];
  earthEvents: EarthEventObject[];
  spaceWeather: SpaceWeatherObservationObject | null;
  orbitalStations: OrbitalStationObject[];
} {
  const seismicEvents: SeismicEventObject[] = [];
  const earthEvents: EarthEventObject[] = [];
  let spaceWeather: SpaceWeatherObservationObject | null = null;
  const orbitalStations: OrbitalStationObject[] = [];

  for (const obj of snapshot.objects) {
    if (obj.type === ':realtime/SeismicEvent') seismicEvents.push(obj);
    else if (obj.type === ':realtime/EarthEvent') earthEvents.push(obj);
    else if (obj.type === ':realtime/SpaceWeatherObservation') spaceWeather = obj;
    else if (obj.type === ':realtime/OrbitalStation') orbitalStations.push(obj);
  }
  seismicEvents.sort((a, b) => (b.magnitude - a.magnitude) || b.occurredAt.localeCompare(a.occurredAt));
  earthEvents.sort((a, b) => b.eventDate.localeCompare(a.eventDate));
  orbitalStations.sort((a, b) => {
    const aPri = a.noradCatId === 25544 || a.noradCatId === 48274 ? 0 : 1;
    const bPri = b.noradCatId === 25544 || b.noradCatId === 48274 ? 0 : 1;
    return (aPri - bPri) || (a.noradCatId - b.noradCatId);
  });

  return { seismicEvents, earthEvents, spaceWeather, orbitalStations };
}

export async function loadRealtimeTelemetryForScale(
  opts: LoadRealtimeTelemetryOptions,
): Promise<LoadedRealtimeTelemetry> {
  const { scale, temporalLayer, baseUrl = '', forceRefresh = false } = opts;

  if (scale === 'milky-way' || scale === 'cosmos') {
    return emptyResult(scale, 'scale-gated-l3-l4');
  }
  if (scale === 'earth' && temporalLayer !== 'realtime') {
    return emptyResult(scale, 'inactive-l0-layer');
  }

  const scaleToken: RealtimeScaleToken = scale === 'earth'
    ? 'L0'
    : scale === 'earth-moon'
      ? 'L1'
      : 'L2';

  const url = resolveSameOriginRealtimeSnapshotUrl(scaleToken, baseUrl);
  const useCache = !opts.fetchImpl;
  const cacheKey = url;

  if (useCache && !forceRefresh && memoryCache.has(cacheKey)) {
    return memoryCache.get(cacheKey)!;
  }

  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const res = await fetchImpl(url, {
    method: 'GET',
    credentials: 'omit',
    headers: { accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error('realtime-snapshot-fetch-failed: status=' + res.status);
  }
  const parsed = await res.json() as Partial<RealtimeTelemetrySnapshot> & { ok?: boolean };
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('realtime-snapshot-invalid: expected JSON object');
  }
  if (parsed.schema !== REALTIME_TELEMETRY_SCHEMA) {
    throw new Error('realtime-snapshot-invalid: unexpected schema ' + String(parsed.schema));
  }
  if (!Array.isArray(parsed.objects) || !Array.isArray(parsed.links)) {
    throw new Error('realtime-snapshot-invalid: objects/links arrays required');
  }
  if (
    !Array.isArray(parsed.externalBrowserHostsRequired)
    || parsed.externalBrowserHostsRequired.length !== 0
  ) {
    throw new Error('realtime-snapshot-invalid: externalBrowserHostsRequired must be empty');
  }

  const rawSnapshot = parsed as RealtimeTelemetrySnapshot;
  const hasSummaryFields =
    typeof rawSnapshot.liveFeedCount === 'number'
    && typeof rawSnapshot.fallbackFeedCount === 'number'
    && typeof rawSnapshot.unavailableFeedCount === 'number';
  const snapshot = hasSummaryFields
    ? {
        ...rawSnapshot,
        sources: Array.isArray(rawSnapshot.sources) ? rawSnapshot.sources : [],
      }
    : refreshRealtimeSnapshotFreshness(rawSnapshot, Date.now());
  const etag = res.headers?.get?.('etag') ?? null;
  const snapshotVersion = typeof snapshot.snapshotVersion === 'string' && snapshot.snapshotVersion.length > 0
    ? snapshot.snapshotVersion
    : etag
      ? etag.replace(/^W\//, '').replace(/^"|"$/g, '')
      : null;
  const split = splitSnapshotObjects(snapshot);
  const result: LoadedRealtimeTelemetry = {
    fetched: true,
    scale,
    scaleToken,
    url,
    snapshot,
    freshness: snapshot.freshness,
    observedAt: snapshot.observedAt,
    isStale: Boolean(snapshot.isStale),
    liveFeedCount: snapshot.liveFeedCount,
    fallbackFeedCount: snapshot.fallbackFeedCount,
    unavailableFeedCount: snapshot.unavailableFeedCount,
    liveObservedAt: snapshot.liveObservedAt ?? null,
    liveAgeSec: typeof snapshot.liveAgeSec === 'number' ? snapshot.liveAgeSec : null,
    fallbackObservedAt: snapshot.fallbackObservedAt ?? null,
    pinnedFallbackCid: snapshot.pinnedFallbackCid ?? null,
    snapshotVersion,
    etag,
    objectCount: snapshot.objects.length,
    linkCount: snapshot.links.length,
    sources: Array.isArray(snapshot.sources) ? snapshot.sources : [],
    seismicEvents: split.seismicEvents,
    earthEvents: split.earthEvents,
    spaceWeather: split.spaceWeather,
    orbitalStations: split.orbitalStations,
    links: snapshot.links,
    skippedReason: null,
  };

  if (useCache) {
    memoryCache.set(cacheKey, result);
  }
  return result;
}

export type RealtimeLabelAnchor = 'start' | 'middle' | 'end';
export type RealtimeLabelBaseline = 'top' | 'center' | 'bottom';

export interface RealtimeLabelPlacement {
  readonly offset: [number, number];
  readonly textAnchor: RealtimeLabelAnchor;
  readonly baseline: RealtimeLabelBaseline;
}

export interface PickClearRealtimeLabelPlacementInput {
  readonly lon: number;
  readonly lat: number;
  readonly clearRadiusPx: number;
  readonly obstacles: ReadonlyArray<{ readonly lon: number; readonly lat: number }>;
  readonly placedLabels: ReadonlyArray<{ readonly lon: number; readonly lat: number }>;
  readonly avoidVector?: { readonly dLon: number; readonly dLat: number } | null;
  readonly maxClusterObstacles?: number;
}

/**
 * Truncate a label cleanly at a word boundary and append "…" when shortened,
 * preventing dangling single-letter stubs (e.g., "Prescribed Burn R…").
 */
export function truncateLabelWordBoundary(text: string, maxLen = 18): string {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (clean.length <= maxLen) return clean;
  const hardLimit = Math.max(1, maxLen - 1);
  const slice = clean.slice(0, hardLimit);
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace >= Math.floor(hardLimit * 0.45) ? slice.slice(0, lastSpace) : slice;
  return cut.replace(/[\s,;:–-]+$/, '') + '…';
}

function wrapLonDelta(a: number, b: number): number {
  let d = a - b;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

/**
 * Deterministically pick the clearest of 4 cardinal label slots around a globe marker
 * so labels dodge rings/halos, neighboring marker clusters, placed labels, and active
 * cascade arcs. Returns null when maxClusterObstacles is specified and exceeded.
 */
export function pickClearRealtimeLabelPlacement(
  input: PickClearRealtimeLabelPlacementInput,
): RealtimeLabelPlacement | null {
  const pad = Math.max(6, Math.round(input.clearRadiusPx)) + 10;
  const candidates: Array<{
    readonly placement: RealtimeLabelPlacement;
    readonly probeLon: number;
    readonly probeLat: number;
    readonly dirLon: number;
    readonly dirLat: number;
  }> = [
    {
      placement: { offset: [0, -pad], textAnchor: 'middle', baseline: 'bottom' },
      probeLon: input.lon,
      probeLat: Math.min(85, input.lat + 6),
      dirLon: 0,
      dirLat: 1,
    },
    {
      placement: { offset: [0, pad], textAnchor: 'middle', baseline: 'top' },
      probeLon: input.lon,
      probeLat: Math.max(-85, input.lat - 6),
      dirLon: 0,
      dirLat: -1,
    },
    {
      placement: { offset: [pad, 0], textAnchor: 'start', baseline: 'center' },
      probeLon: input.lon + 10,
      probeLat: input.lat,
      dirLon: 1,
      dirLat: 0,
    },
    {
      placement: { offset: [-pad, 0], textAnchor: 'end', baseline: 'center' },
      probeLon: input.lon - 10,
      probeLat: input.lat,
      dirLon: -1,
      dirLat: 0,
    },
  ];

  const avoidVec = input.avoidVector ?? null;
  const avoidLen = avoidVec ? Math.hypot(avoidVec.dLon, avoidVec.dLat) : 0;

  let bestScore = Infinity;
  let bestObstacles = Infinity;
  let bestPlacement: RealtimeLabelPlacement | null = null;

  for (const cand of candidates) {
    let obstacleHits = 0;
    for (const obs of input.obstacles) {
      if (Math.abs(wrapLonDelta(obs.lon, input.lon)) < 0.15 && Math.abs(obs.lat - input.lat) < 0.15) {
        continue;
      }
      if (
        Math.abs(wrapLonDelta(obs.lon, cand.probeLon)) < 12
        && Math.abs(obs.lat - cand.probeLat) < 6
      ) {
        obstacleHits += 1;
      }
    }

    let placedHits = 0;
    for (const pl of input.placedLabels) {
      if (
        Math.abs(wrapLonDelta(pl.lon, cand.probeLon)) < 14
        && Math.abs(pl.lat - cand.probeLat) < 7
      ) {
        placedHits += 1;
      }
    }

    let avoidPenalty = 0;
    if (avoidVec && avoidLen > 0.01) {
      const dot = (avoidVec.dLon / avoidLen) * cand.dirLon + (avoidVec.dLat / avoidLen) * cand.dirLat;
      if (dot > 0.25) avoidPenalty = dot * 12;
    }

    const score = obstacleHits * 3 + placedHits * 40 + avoidPenalty;
    if (score < bestScore) {
      bestScore = score;
      bestObstacles = obstacleHits;
      bestPlacement = cand.placement;
    }
  }

  if (
    input.maxClusterObstacles !== undefined
    && bestObstacles > input.maxClusterObstacles
  ) {
    return null;
  }
  return bestPlacement;
}

export function computeOrbitalGroundTrack(
  station: OrbitalStationObject,
  atEpochMs: number,
  halfSpanMinutes = 42,
  stepMinutes = 3,
): Array<Array<[number, number]>> {
  const safeStep = Math.max(1, stepMinutes);
  const safeHalf = Math.max(safeStep, halfSpanMinutes);
  const segments: Array<Array<[number, number]>> = [];
  let current: Array<[number, number]> = [];
  let prevLon: number | null = null;

  for (let m = -safeHalf; m <= safeHalf; m += safeStep) {
    const sampleMs = atEpochMs + m * 60_000;
    const pos = propagateGpToSubsatellite(station.gp, sampleMs);
    if (!Number.isFinite(pos.lat) || !Number.isFinite(pos.lon)) continue;
    if (prevLon !== null && Math.abs(pos.lon - prevLon) > 180) {
      if (current.length >= 2) segments.push(current);
      current = [];
    }
    current.push([pos.lon, pos.lat]);
    prevLon = pos.lon;
  }
  if (current.length >= 2) segments.push(current);
  return segments;
}
