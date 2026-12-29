// AWAI-4755: Scale-gated same-origin client loader for live Yataverse real-time telemetry ontology
// (GET /ontology/v1/realtime/snapshot?scale=L0|L1|L2).
// Zero external browser hosts, zero node:* imports, fail-closed host & schema validation.
import type { CosmicScaleId } from '../../../ontology/cosmic-frame/cosmic-ephemeris.mts';
import {
  REALTIME_TELEMETRY_SCHEMA,
  propagateGpToSubsatellite,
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

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === 'localhost'
    || host.endsWith('.local')
    || host.endsWith('.internal')
    || host === '0.0.0.0'
    || host === '::1'
    || host === '[::1]'
    || host === '169.254.169.254'
  ) {
    return true;
  }
  return /^127\./.test(host)
    || /^10\./.test(host)
    || /^192\.168\./.test(host)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(host);
}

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

  const snapshot = parsed as RealtimeTelemetrySnapshot;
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
