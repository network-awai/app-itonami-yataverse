// AWAI-4754: Pure live real-time Earth & space telemetry ontology, SSRF allowlist,
// deterministic normalizers, Keplerian GP sub-satellite propagator, and pinned /ipfs manifest.
// Zero node:* imports, zero DOM globals, Node 22/24/26 strip-types compatible.
// Complies with live-external-egress-standing (commercial-ok-body, B2-backed only, r2Used=false).
import { computeGmstDegrees, epochMsToJulianDate } from '../cosmic-frame/cosmic-ephemeris.mts';
import { isPrivateOrLoopbackHost } from '../../src/private-host.mts';

export const REALTIME_TELEMETRY_SCHEMA = 'yataverse.realtime-telemetry-snapshot/v1' as const;
export const REALTIME_MANIFEST_SCHEMA = 'yataverse.realtime-telemetry-manifest/v1' as const;
export const REALTIME_MAX_STALE_SEC = 1800 as const;

export const REALTIME_ALLOWED_HOSTS = Object.freeze([
  'earthquake.usgs.gov',
  'eonet.gsfc.nasa.gov',
  'services.swpc.noaa.gov',
  'celestrak.org',
] as const);

export type RealtimeAllowedHost = (typeof REALTIME_ALLOWED_HOSTS)[number];

export const REALTIME_FEED_IDS = Object.freeze([
  'usgs-earthquakes',
  'nasa-eonet',
  'noaa-swpc',
  'celestrak-stations',
] as const);

export type RealtimeFeedId = (typeof REALTIME_FEED_IDS)[number];

export const REALTIME_SCALES = Object.freeze(['L0', 'L1', 'L2'] as const);
export type RealtimeScale = (typeof REALTIME_SCALES)[number];

export const REALTIME_OBJECT_TYPES = Object.freeze([
  ':realtime/SeismicEvent',
  ':realtime/EarthEvent',
  ':realtime/SpaceWeatherObservation',
  ':realtime/OrbitalStation',
] as const);

export type RealtimeObjectType = (typeof REALTIME_OBJECT_TYPES)[number];

export const REALTIME_LINK_TYPES = Object.freeze([
  ':realtime/near-hub',
  ':realtime/affects-scale',
  ':realtime/orbits-over',
] as const);

export type RealtimeLinkType = (typeof REALTIME_LINK_TYPES)[number];

export interface RealtimeFeedContract {
  readonly id: RealtimeFeedId;
  readonly label: string;
  readonly publisher: string;
  readonly objectType: RealtimeObjectType;
  readonly urls: readonly string[];
  readonly host: RealtimeAllowedHost;
  readonly scales: readonly RealtimeScale[];
  readonly license: string;
  readonly payloadRetentionMode: 'commercial-ok-body';
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly b2BackedOnly: true;
  readonly maxStaleSec: typeof REALTIME_MAX_STALE_SEC;
}

export const REALTIME_FEED_CONTRACTS: readonly RealtimeFeedContract[] = Object.freeze([
  Object.freeze({
    id: 'usgs-earthquakes',
    label: 'USGS M2.5+ Earthquakes (24h GeoJSON)',
    publisher: 'US Geological Survey',
    objectType: ':realtime/SeismicEvent',
    urls: Object.freeze(['https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson'] as const),
    host: 'earthquake.usgs.gov',
    scales: Object.freeze(['L0'] as const),
    license: 'Public Domain (US Government — USGS)',
    payloadRetentionMode: 'commercial-ok-body',
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    r2Used: false,
    b2BackedOnly: true,
    maxStaleSec: REALTIME_MAX_STALE_SEC,
  }),
  Object.freeze({
    id: 'nasa-eonet',
    label: 'NASA EONET Open Natural Events (v3)',
    publisher: 'NASA Earth Observatory',
    objectType: ':realtime/EarthEvent',
    urls: Object.freeze(['https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=35'] as const),
    host: 'eonet.gsfc.nasa.gov',
    scales: Object.freeze(['L0'] as const),
    license: 'Public Domain (US Government — NASA)',
    payloadRetentionMode: 'commercial-ok-body',
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    r2Used: false,
    b2BackedOnly: true,
    maxStaleSec: REALTIME_MAX_STALE_SEC,
  }),
  Object.freeze({
    id: 'noaa-swpc',
    label: 'NOAA SWPC Kp, Solar Wind & GOES X-Ray',
    publisher: 'NOAA Space Weather Prediction Center',
    objectType: ':realtime/SpaceWeatherObservation',
    urls: Object.freeze([
      'https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json',
      'https://services.swpc.noaa.gov/json/rtsw/rtsw_wind_1m.json',
      'https://services.swpc.noaa.gov/json/goes/primary/xrays-6-hour.json',
    ] as const),
    host: 'services.swpc.noaa.gov',
    scales: Object.freeze(['L0', 'L1', 'L2'] as const),
    license: 'Public Domain (US Government — NOAA)',
    payloadRetentionMode: 'commercial-ok-body',
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    r2Used: false,
    b2BackedOnly: true,
    maxStaleSec: REALTIME_MAX_STALE_SEC,
  }),
  Object.freeze({
    id: 'celestrak-stations',
    label: 'CelesTrak Space Stations GP Elements',
    publisher: 'NASA / USSPACECOM via CelesTrak',
    objectType: ':realtime/OrbitalStation',
    urls: Object.freeze(['https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=json'] as const),
    host: 'celestrak.org',
    scales: Object.freeze(['L0', 'L1'] as const),
    license: 'Public Domain (US Government GP Elements via CelesTrak)',
    payloadRetentionMode: 'commercial-ok-body',
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    r2Used: false,
    b2BackedOnly: true,
    maxStaleSec: REALTIME_MAX_STALE_SEC,
  }),
] as const);

const REALTIME_ALLOWED_HOST_SET = new Set<string>(REALTIME_ALLOWED_HOSTS);
const RAW_CID_RE = /^bafkrei[a-z2-7]{52}$/;
const IPFS_PATH_RE = /^\/ipfs\/bafkrei[a-z2-7]{52}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

// ── SSRF Allowlist Validator (fail-closed) ──

export function assertAllowlistedRealtimeUrl(rawUrl: string): URL {
  if (typeof rawUrl !== 'string' || rawUrl.trim() !== rawUrl || rawUrl.length === 0) {
    throw new Error('realtime-url-rejected: url must be a trimmed non-empty string');
  }
  if (rawUrl.includes('\\') || /\s/.test(rawUrl)) {
    throw new Error('realtime-url-rejected: illegal whitespace or backslash in url');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('realtime-url-rejected: malformed url');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('realtime-url-rejected: only https:// is allowed');
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('realtime-url-rejected: credentials in url are forbidden');
  }
  if (parsed.port !== '' && parsed.port !== '443') {
    throw new Error('realtime-url-rejected: non-443 port forbidden');
  }
  const host = parsed.hostname.toLowerCase();
  if (host.endsWith('.') || isPrivateOrLoopbackHost(host)) {
    throw new Error('realtime-url-rejected: private, loopback, metadata, or IP-literal host forbidden (' + host + ')');
  }
  if (!REALTIME_ALLOWED_HOST_SET.has(host)) {
    throw new Error('realtime-url-rejected: host not in allowlist (' + host + ')');
  }
  return parsed;
}

// Validate every contract URL fail-closed on module load.
for (const contract of REALTIME_FEED_CONTRACTS) {
  for (const url of contract.urls) {
    assertAllowlistedRealtimeUrl(url);
  }
}

// ── Global Regional Hubs & Haversine Distance ──

export interface RealtimeGlobalHub {
  readonly id: string;
  readonly label: string;
  readonly icao: string;
  readonly iso: string;
  readonly lat: number;
  readonly lon: number;
}

export const REALTIME_GLOBAL_HUBS: readonly RealtimeGlobalHub[] = Object.freeze([
  Object.freeze({ id: 'tokyo', label: 'Tokyo (RJTT)', icao: 'RJTT', iso: 'JP', lat: 35.5497, lon: 139.787 }),
  Object.freeze({ id: 'singapore', label: 'Singapore (WSSS)', icao: 'WSSS', iso: 'SG', lat: 1.3502, lon: 103.994 }),
  Object.freeze({ id: 'sydney', label: 'Sydney (YSSY)', icao: 'YSSY', iso: 'AU', lat: -33.9461, lon: 151.1772 }),
  Object.freeze({ id: 'mumbai', label: 'Mumbai (VABB)', icao: 'VABB', iso: 'IN', lat: 19.0887, lon: 72.8679 }),
  Object.freeze({ id: 'dubai', label: 'Dubai (OMDB)', icao: 'OMDB', iso: 'AE', lat: 25.2528, lon: 55.3644 }),
  Object.freeze({ id: 'johannesburg', label: 'Johannesburg (FAOR)', icao: 'FAOR', iso: 'ZA', lat: -26.1392, lon: 28.246 }),
  Object.freeze({ id: 'frankfurt', label: 'Frankfurt (EDDF)', icao: 'EDDF', iso: 'DE', lat: 50.0267, lon: 8.5584 }),
  Object.freeze({ id: 'london', label: 'London (EGLL)', icao: 'EGLL', iso: 'GB', lat: 51.4707, lon: -0.4599 }),
  Object.freeze({ id: 'new-york', label: 'New York (KJFK)', icao: 'KJFK', iso: 'US', lat: 40.6398, lon: -73.7789 }),
  Object.freeze({ id: 'san-francisco', label: 'San Francisco (KSFO)', icao: 'KSFO', iso: 'US', lat: 37.6198, lon: -122.3748 }),
  Object.freeze({ id: 'honolulu', label: 'Honolulu (PHNL)', icao: 'PHNL', iso: 'US', lat: 21.3187, lon: -157.9225 }),
  Object.freeze({ id: 'anchorage', label: 'Anchorage (PANC)', icao: 'PANC', iso: 'US', lat: 61.1744, lon: -149.9964 }),
  Object.freeze({ id: 'mexico-city', label: 'Mexico City (MMMX)', icao: 'MMMX', iso: 'MX', lat: 19.4363, lon: -99.0721 }),
  Object.freeze({ id: 'sao-paulo', label: 'Sao Paulo (SBGR)', icao: 'SBGR', iso: 'BR', lat: -23.4356, lon: -46.4731 }),
] as const);

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const EARTH_MEAN_RADIUS_KM = 6371.0088;
const EARTH_EQUATORIAL_RADIUS_KM = 6378.137;
const EARTH_MU_KM3_S2 = 398_600.4418;
const EARTH_J2 = 1.08262668e-3;

function round(value: number, digits: number): number {
  const f = Math.pow(10, digits);
  return Math.round(value * f) / f;
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD;
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLon / 2);
  const a = s1 * s1 + Math.cos(lat1 * DEG_TO_RAD) * Math.cos(lat2 * DEG_TO_RAD) * s2 * s2;
  return round(2 * EARTH_MEAN_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(Math.max(0, a)))), 1);
}

export function findNearestHub(lat: number, lon: number): { hub: RealtimeGlobalHub; distanceKm: number } {
  let best = REALTIME_GLOBAL_HUBS[0]!;
  let bestDist = haversineKm(lat, lon, best.lat, best.lon);
  for (let i = 1; i < REALTIME_GLOBAL_HUBS.length; i += 1) {
    const candidate = REALTIME_GLOBAL_HUBS[i]!;
    const dist = haversineKm(lat, lon, candidate.lat, candidate.lon);
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }
  return { hub: best, distanceKm: bestDist };
}

// ── UTC Timestamp & Freshness Helpers ──

export function parseUtcTimestampMs(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const bareIso = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2}(?:\.\d+)?)$/.exec(trimmed);
  const normalized = bareIso ? bareIso[1]! + 'T' + bareIso[2]! + 'Z' : trimmed;
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

export function computeFreshnessMetadata(
  observedAtIso: string,
  nowMs: number,
  maxStaleSec = REALTIME_MAX_STALE_SEC,
): { readonly ageSec: number; readonly isStale: boolean } {
  const obsMs = parseUtcTimestampMs(observedAtIso);
  if (obsMs === null) {
    return { ageSec: 0, isStale: true };
  }
  const ageSec = Math.max(0, Math.round((nowMs - obsMs) / 1000));
  const futureSkew = obsMs > nowMs + 60_000;
  return {
    ageSec,
    isStale: futureSkew || ageSec > maxStaleSec,
  };
}

// ── Typed Ontology Objects & Links ──

export interface SeismicEventObject {
  readonly id: string;
  readonly type: ':realtime/SeismicEvent';
  readonly sourceFeed: 'usgs-earthquakes';
  readonly title: string;
  readonly magnitude: number;
  readonly place: string;
  readonly lat: number;
  readonly lon: number;
  readonly depthKm: number | null;
  readonly occurredAt: string;
  readonly tsunamiAlert: boolean;
  readonly alertLevel: string | null;
  readonly nearestHubId: string;
  readonly nearestHubDistanceKm: number;
  readonly sourceUrl: string | null;
  readonly provenanceKind: 'public-domain-telemetry';
  readonly license: string;
}

export interface EarthEventObject {
  readonly id: string;
  readonly type: ':realtime/EarthEvent';
  readonly sourceFeed: 'nasa-eonet';
  readonly title: string;
  readonly categoryId: string;
  readonly categoryTitle: string;
  readonly lat: number;
  readonly lon: number;
  readonly eventDate: string;
  readonly magnitudeValue: number | null;
  readonly magnitudeUnit: string | null;
  readonly nearestHubId: string;
  readonly nearestHubDistanceKm: number;
  readonly sourceUrl: string | null;
  readonly provenanceKind: 'public-domain-telemetry';
  readonly license: string;
}

export type NoaaGScale = 'G0' | 'G1' | 'G2' | 'G3' | 'G4' | 'G5' | 'unmeasured';

export interface SpaceWeatherObservationObject {
  readonly id: string;
  readonly type: ':realtime/SpaceWeatherObservation';
  readonly sourceFeed: 'noaa-swpc';
  readonly observedAt: string;
  readonly kpIndex: number | null;
  readonly kpTimeTag: string | null;
  readonly gScale: NoaaGScale;
  readonly solarWindSpeedKmS: number | null;
  readonly solarWindDensityCm3: number | null;
  readonly solarWindTimeTag: string | null;
  readonly xrayFluxWm2: number | null;
  readonly xrayClass: string | null;
  readonly xrayEnergyBand: string | null;
  readonly xrayTimeTag: string | null;
  readonly affectedScales: readonly RealtimeScale[];
  readonly provenanceKind: 'public-domain-telemetry';
  readonly license: string;
}

export interface OrbitalStationGpElements {
  readonly epoch: string;
  readonly meanMotionRevPerDay: number;
  readonly eccentricity: number;
  readonly inclinationDeg: number;
  readonly raanDeg: number;
  readonly argPericenterDeg: number;
  readonly meanAnomalyDeg: number;
}

export interface OrbitalStationObject {
  readonly id: string;
  readonly type: ':realtime/OrbitalStation';
  readonly sourceFeed: 'celestrak-stations';
  readonly noradCatId: number;
  readonly objectId: string;
  readonly name: string;
  readonly epoch: string;
  readonly propagatedAt: string;
  readonly lat: number;
  readonly lon: number;
  readonly altitudeKm: number;
  readonly velocityKmS: number;
  readonly periodMinutes: number;
  readonly gp: OrbitalStationGpElements;
  readonly nearestHubId: string;
  readonly nearestHubDistanceKm: number;
  readonly provenanceKind: 'public-domain-telemetry';
  readonly license: string;
}

export type RealtimeOntologyObject =
  | SeismicEventObject
  | EarthEventObject
  | SpaceWeatherObservationObject
  | OrbitalStationObject;

export interface RealtimeOntologyLink {
  readonly id: string;
  readonly type: RealtimeLinkType;
  readonly fromId: string;
  readonly fromType: RealtimeObjectType;
  readonly toId: string;
  readonly toDomain: 'geospatial' | 'aviation' | 'cosmic-frame';
  readonly toType: string;
  readonly distanceKm: number | null;
  readonly label: string;
}

export type RealtimeFeedProvenance = 'observed' | 'pinned-fallback' | 'unavailable';

export interface RealtimeSourceStatus {
  readonly feedId: RealtimeFeedId;
  readonly status: 'live' | 'pinned-fallback' | 'unavailable';
  readonly objectCount: number;
  readonly observedAt: string | null;
  readonly ageSec?: number | null;
  readonly isStale?: boolean;
  readonly provenance?: RealtimeFeedProvenance;
  readonly note: string | null;
}

export type RealtimeFreshnessMode =
  | 'live-edge-collected'
  | 'partial-live-with-ipfs-fallback'
  | 'pinned-ipfs-fallback';

export interface RealtimeTelemetrySnapshot {
  readonly schema: typeof REALTIME_TELEMETRY_SCHEMA;
  readonly observedAt: string;
  readonly ageSec: number;
  readonly isStale: boolean;
  readonly maxStaleSec: typeof REALTIME_MAX_STALE_SEC;
  readonly freshness: RealtimeFreshnessMode;
  readonly scale: RealtimeScale | 'all';
  readonly payloadRetentionMode: 'commercial-ok-body';
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly b2BackedOnly: true;
  readonly externalBrowserHostsRequired: readonly [];
  readonly pinnedFallbackCid: string | null;
  readonly pinnedFallbackUrl: string | null;
  readonly liveFeedCount: number;
  readonly fallbackFeedCount: number;
  readonly unavailableFeedCount: number;
  readonly liveObjectCount: number;
  readonly fallbackObjectCount: number;
  readonly liveObservedAt: string | null;
  readonly liveAgeSec: number | null;
  readonly fallbackObservedAt: string | null;
  readonly hasLiveFeeds: boolean;
  readonly hasFallbackFeeds: boolean;
  readonly snapshotVersion?: string | null;
  readonly sources: readonly RealtimeSourceStatus[];
  readonly objectCount: number;
  readonly linkCount: number;
  readonly objects: readonly RealtimeOntologyObject[];
  readonly links: readonly RealtimeOntologyLink[];
}

// ── Normalizer Helpers ──

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function asFiniteNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function slugId(prefix: string, raw: string): string {
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  return prefix + (cleaned || 'unknown');
}

function sanitizePublicHttpsLink(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !u.password ? u.toString() : null;
  } catch {
    return null;
  }
}

export function kpToNoaaGScale(kp: number | null): NoaaGScale {
  if (kp === null || !Number.isFinite(kp) || kp < 0) return 'unmeasured';
  if (kp >= 9) return 'G5';
  if (kp >= 8) return 'G4';
  if (kp >= 7) return 'G3';
  if (kp >= 6) return 'G2';
  if (kp >= 5) return 'G1';
  return 'G0';
}

export function xrayFluxToClass(fluxWm2: number | null): string | null {
  if (fluxWm2 === null || !Number.isFinite(fluxWm2) || fluxWm2 <= 0) return null;
  if (fluxWm2 >= 1e-4) return 'X' + round(fluxWm2 / 1e-4, 1).toFixed(1);
  if (fluxWm2 >= 1e-5) return 'M' + round(fluxWm2 / 1e-5, 1).toFixed(1);
  if (fluxWm2 >= 1e-6) return 'C' + round(fluxWm2 / 1e-6, 1).toFixed(1);
  if (fluxWm2 >= 1e-7) return 'B' + round(fluxWm2 / 1e-7, 1).toFixed(1);
  return 'A' + round(fluxWm2 / 1e-8, 1).toFixed(1);
}

// ── 1. USGS Earthquakes Normalizer ──

export function normalizeUsgsEarthquakes(raw: unknown, maxItems = 40): SeismicEventObject[] {
  if (!isRecord(raw) || !Array.isArray(raw.features)) return [];
  const items: SeismicEventObject[] = [];
  const seen = new Set<string>();
  for (const feat of raw.features) {
    if (!isRecord(feat)) continue;
    const props = isRecord(feat.properties) ? feat.properties : null;
    const geom = isRecord(feat.geometry) ? feat.geometry : null;
    if (!props || !geom || geom.type !== 'Point' || !Array.isArray(geom.coordinates)) continue;
    const lon = asFiniteNumber(geom.coordinates[0]);
    const lat = asFiniteNumber(geom.coordinates[1]);
    const depthKmRaw = asFiniteNumber(geom.coordinates[2]);
    const mag = asFiniteNumber(props.mag);
    const timeMs = parseUtcTimestampMs(props.time);
    if (lon === null || lat === null || mag === null || timeMs === null) continue;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const rawId = typeof feat.id === 'string' && feat.id ? feat.id : String(timeMs) + '-' + lat + '-' + lon;
    const id = slugId('usgs-', rawId);
    if (seen.has(id)) continue;
    seen.add(id);
    const { hub, distanceKm } = findNearestHub(lat, lon);
    const place = typeof props.place === 'string' && props.place.trim() ? props.place.trim() : 'Unlabeled location';
    items.push({
      id,
      type: ':realtime/SeismicEvent',
      sourceFeed: 'usgs-earthquakes',
      title: typeof props.title === 'string' && props.title.trim() ? props.title.trim() : 'M ' + round(mag, 1) + ' - ' + place,
      magnitude: round(mag, 2),
      place,
      lat: round(lat, 4),
      lon: round(lon, 4),
      depthKm: depthKmRaw !== null ? round(depthKmRaw, 2) : null,
      occurredAt: new Date(timeMs).toISOString(),
      tsunamiAlert: props.tsunami === 1 || props.tsunami === true,
      alertLevel: typeof props.alert === 'string' ? props.alert : null,
      nearestHubId: hub.id,
      nearestHubDistanceKm: distanceKm,
      sourceUrl: sanitizePublicHttpsLink(props.url),
      provenanceKind: 'public-domain-telemetry',
      license: 'Public Domain (US Government — USGS)',
    });
  }
  items.sort((a, b) => (b.magnitude - a.magnitude) || b.occurredAt.localeCompare(a.occurredAt) || a.id.localeCompare(b.id));
  return items.slice(0, Math.max(1, maxItems));
}

// ── 2. NASA EONET Normalizer ──

function extractEonetCoords(geomEntry: Record<string, unknown>): { lat: number; lon: number } | null {
  const type = geomEntry.type;
  const coords = geomEntry.coordinates;
  if (!Array.isArray(coords)) return null;
  if (type === 'Point') {
    const lon = asFiniteNumber(coords[0]);
    const lat = asFiniteNumber(coords[1]);
    if (lon === null || lat === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return { lat, lon };
  }
  if (type === 'Polygon' && Array.isArray(coords[0])) {
    let sumLat = 0;
    let sumLon = 0;
    let count = 0;
    for (const pt of coords[0]) {
      if (!Array.isArray(pt)) continue;
      const lon = asFiniteNumber(pt[0]);
      const lat = asFiniteNumber(pt[1]);
      if (lon === null || lat === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
      sumLat += lat;
      sumLon += lon;
      count += 1;
    }
    if (count > 0) return { lat: sumLat / count, lon: sumLon / count };
  }
  return null;
}

export function normalizeNasaEonet(raw: unknown, maxItems = 35): EarthEventObject[] {
  if (!isRecord(raw) || !Array.isArray(raw.events)) return [];
  const items: EarthEventObject[] = [];
  const seen = new Set<string>();
  for (const ev of raw.events) {
    if (!isRecord(ev)) continue;
    const rawId = typeof ev.id === 'string' && ev.id.trim() ? ev.id.trim() : '';
    const title = typeof ev.title === 'string' && ev.title.trim() ? ev.title.trim() : '';
    if (!rawId || !title || !Array.isArray(ev.geometry) || ev.geometry.length === 0) continue;
    let bestGeom: Record<string, unknown> | null = null;
    let bestDateMs = -Infinity;
    let bestCoords: { lat: number; lon: number } | null = null;
    for (const g of ev.geometry) {
      if (!isRecord(g)) continue;
      const coords = extractEonetCoords(g);
      const dateMs = parseUtcTimestampMs(g.date);
      if (!coords || dateMs === null) continue;
      if (dateMs >= bestDateMs) {
        bestDateMs = dateMs;
        bestGeom = g;
        bestCoords = coords;
      }
    }
    if (!bestGeom || !bestCoords || !Number.isFinite(bestDateMs)) continue;
    const id = slugId('eonet-', rawId);
    if (seen.has(id)) continue;
    seen.add(id);
    const cats = Array.isArray(ev.categories) && isRecord(ev.categories[0]) ? ev.categories[0] : null;
    const categoryId = cats && typeof cats.id === 'string' ? cats.id : 'uncategorized';
    const categoryTitle = cats && typeof cats.title === 'string' ? cats.title : 'Natural Event';
    const { hub, distanceKm } = findNearestHub(bestCoords.lat, bestCoords.lon);
    items.push({
      id,
      type: ':realtime/EarthEvent',
      sourceFeed: 'nasa-eonet',
      title,
      categoryId,
      categoryTitle,
      lat: round(bestCoords.lat, 4),
      lon: round(bestCoords.lon, 4),
      eventDate: new Date(bestDateMs).toISOString(),
      magnitudeValue: asFiniteNumber(bestGeom.magnitudeValue),
      magnitudeUnit: typeof bestGeom.magnitudeUnit === 'string' ? bestGeom.magnitudeUnit : null,
      nearestHubId: hub.id,
      nearestHubDistanceKm: distanceKm,
      sourceUrl: sanitizePublicHttpsLink(ev.link),
      provenanceKind: 'public-domain-telemetry',
      license: 'Public Domain (US Government — NASA)',
    });
  }
  items.sort((a, b) => b.eventDate.localeCompare(a.eventDate) || a.id.localeCompare(b.id));
  return items.slice(0, Math.max(1, maxItems));
}

// ── 3. NOAA SWPC Space Weather Normalizer ──

function extractLatestKp(kpRaw: unknown): { kp: number | null; timeTag: string | null; timeMs: number | null } {
  if (!Array.isArray(kpRaw) || kpRaw.length === 0) {
    return { kp: null, timeTag: null, timeMs: null };
  }
  let bestKp: number | null = null;
  let bestTag: string | null = null;
  let bestMs = -Infinity;

  // Format A: array of objects (current live NOAA SWPC format)
  if (isRecord(kpRaw[0])) {
    for (const row of kpRaw) {
      if (!isRecord(row)) continue;
      const kp = asFiniteNumber(row.Kp ?? row.kp ?? row.kp_index);
      const ms = parseUtcTimestampMs(row.time_tag);
      if (kp === null || ms === null) continue;
      if (ms >= bestMs) {
        bestMs = ms;
        bestKp = round(kp, 2);
        bestTag = new Date(ms).toISOString();
      }
    }
    return { kp: bestKp, timeTag: bestTag, timeMs: Number.isFinite(bestMs) ? bestMs : null };
  }

  // Format B: header row + string arrays (legacy NOAA SWPC format)
  if (Array.isArray(kpRaw[0])) {
    const header = kpRaw[0].map((c) => String(c).toLowerCase());
    const timeIdx = header.indexOf('time_tag');
    const kpIdx = header.indexOf('kp');
    if (timeIdx < 0 || kpIdx < 0) return { kp: null, timeTag: null, timeMs: null };
    for (let i = 1; i < kpRaw.length; i += 1) {
      const row = kpRaw[i];
      if (!Array.isArray(row)) continue;
      const kp = asFiniteNumber(row[kpIdx]);
      const ms = parseUtcTimestampMs(row[timeIdx]);
      if (kp === null || ms === null) continue;
      if (ms >= bestMs) {
        bestMs = ms;
        bestKp = round(kp, 2);
        bestTag = new Date(ms).toISOString();
      }
    }
    return { kp: bestKp, timeTag: bestTag, timeMs: Number.isFinite(bestMs) ? bestMs : null };
  }

  return { kp: null, timeTag: null, timeMs: null };
}

function extractLatestSolarWind(windRaw: unknown): {
  speedKmS: number | null;
  densityCm3: number | null;
  timeTag: string | null;
  timeMs: number | null;
} {
  if (!Array.isArray(windRaw)) {
    return { speedKmS: null, densityCm3: null, timeTag: null, timeMs: null };
  }
  let bestSpeed: number | null = null;
  let bestDensity: number | null = null;
  let bestTag: string | null = null;
  let bestMs = -Infinity;
  for (const row of windRaw) {
    if (!isRecord(row)) continue;
    if (row.active === false) continue;
    const speed = asFiniteNumber(row.proton_speed ?? row.speed);
    const ms = parseUtcTimestampMs(row.time_tag);
    if (speed === null || ms === null) continue;
    if (ms >= bestMs) {
      bestMs = ms;
      bestSpeed = round(speed, 1);
      const density = asFiniteNumber(row.proton_density ?? row.density);
      bestDensity = density !== null ? round(density, 2) : null;
      bestTag = new Date(ms).toISOString();
    }
  }
  return {
    speedKmS: bestSpeed,
    densityCm3: bestDensity,
    timeTag: bestTag,
    timeMs: Number.isFinite(bestMs) ? bestMs : null,
  };
}

function extractLatestXray(xrayRaw: unknown): {
  fluxWm2: number | null;
  energyBand: string | null;
  timeTag: string | null;
  timeMs: number | null;
} {
  if (!Array.isArray(xrayRaw)) {
    return { fluxWm2: null, energyBand: null, timeTag: null, timeMs: null };
  }
  let bestLong: { flux: number; band: string; tag: string; ms: number } | null = null;
  let bestAny: { flux: number; band: string | null; tag: string; ms: number } | null = null;
  for (const row of xrayRaw) {
    if (!isRecord(row)) continue;
    const flux = asFiniteNumber(row.flux);
    const ms = parseUtcTimestampMs(row.time_tag);
    if (flux === null || flux <= 0 || ms === null) continue;
    const band = typeof row.energy === 'string' ? row.energy : null;
    const tag = new Date(ms).toISOString();
    if (!bestAny || ms >= bestAny.ms) {
      bestAny = { flux, band, tag, ms };
    }
    if (band === '0.1-0.8nm' && (!bestLong || ms >= bestLong.ms)) {
      bestLong = { flux, band, tag, ms };
    }
  }
  const chosen = bestLong ?? bestAny;
  if (!chosen) return { fluxWm2: null, energyBand: null, timeTag: null, timeMs: null };
  return {
    fluxWm2: chosen.flux,
    energyBand: chosen.band,
    timeTag: chosen.tag,
    timeMs: chosen.ms,
  };
}

export function normalizeNoaaSwpc(
  kpRaw: unknown,
  windRaw: unknown,
  xrayRaw: unknown,
  fallbackObservedAt?: string,
): SpaceWeatherObservationObject | null {
  const kp = extractLatestKp(kpRaw);
  const wind = extractLatestSolarWind(windRaw);
  const xray = extractLatestXray(xrayRaw);
  if (kp.kp === null && wind.speedKmS === null && xray.fluxWm2 === null) {
    return null;
  }
  const candidateTimes = [kp.timeMs, wind.timeMs, xray.timeMs].filter((t): t is number => t !== null);
  const observedAtMs = candidateTimes.length > 0
    ? Math.max(...candidateTimes)
    : parseUtcTimestampMs(fallbackObservedAt) ?? Date.now();
  return {
    id: 'noaa-swpc-latest',
    type: ':realtime/SpaceWeatherObservation',
    sourceFeed: 'noaa-swpc',
    observedAt: new Date(observedAtMs).toISOString(),
    kpIndex: kp.kp,
    kpTimeTag: kp.timeTag,
    gScale: kpToNoaaGScale(kp.kp),
    solarWindSpeedKmS: wind.speedKmS,
    solarWindDensityCm3: wind.densityCm3,
    solarWindTimeTag: wind.timeTag,
    xrayFluxWm2: xray.fluxWm2,
    xrayClass: xrayFluxToClass(xray.fluxWm2),
    xrayEnergyBand: xray.energyBand,
    xrayTimeTag: xray.timeTag,
    affectedScales: Object.freeze(['L0', 'L1', 'L2'] as const),
    provenanceKind: 'public-domain-telemetry',
    license: 'Public Domain (US Government — NOAA)',
  };
}

// ── 4. CelesTrak Space Stations Keplerian GP Normalizer & Propagator ──

function wrapDeg360(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

function wrapDeg180(deg: number): number {
  return wrapDeg360(deg + 180) - 180;
}

export function propagateGpToSubsatellite(
  gp: OrbitalStationGpElements,
  atEpochMs: number,
): { lat: number; lon: number; altitudeKm: number; velocityKmS: number; periodMinutes: number } {
  const epochMs = parseUtcTimestampMs(gp.epoch) ?? atEpochMs;
  const dtSec = (atEpochMs - epochMs) / 1000;
  const nRadSec = (gp.meanMotionRevPerDay * 2 * Math.PI) / 86_400;
  const aKm = Math.cbrt(EARTH_MU_KM3_S2 / (nRadSec * nRadSec));
  const e = Math.max(0, Math.min(0.9, gp.eccentricity));
  const incRad = gp.inclinationDeg * DEG_TO_RAD;
  const pKm = aKm * (1 - e * e);

  // First-order J2 secular nodal precession and apsidal rotation.
  const j2Factor = 1.5 * EARTH_J2 * Math.pow(EARTH_EQUATORIAL_RADIUS_KM / pKm, 2) * nRadSec;
  const raanDotRadSec = -j2Factor * Math.cos(incRad);
  const argpDotRadSec = j2Factor * (2 - 2.5 * Math.sin(incRad) * Math.sin(incRad));

  const raanRad = gp.raanDeg * DEG_TO_RAD + raanDotRadSec * dtSec;
  const argpRad = gp.argPericenterDeg * DEG_TO_RAD + argpDotRadSec * dtSec;
  let meanAnomRad = (gp.meanAnomalyDeg * DEG_TO_RAD + nRadSec * dtSec) % (2 * Math.PI);
  if (meanAnomRad < 0) meanAnomRad += 2 * Math.PI;

  // Solve Kepler's equation E - e sin(E) = M via Newton-Raphson.
  let E = meanAnomRad;
  for (let i = 0; i < 6; i += 1) {
    E -= (E - e * Math.sin(E) - meanAnomRad) / (1 - e * Math.cos(E));
  }
  const cosE = Math.cos(E);
  const sinE = Math.sin(E);
  const rKm = aKm * (1 - e * cosE);
  const trueAnomRad = Math.atan2(Math.sqrt(1 - e * e) * sinE, cosE - e);
  const uRad = argpRad + trueAnomRad;

  const cosO = Math.cos(raanRad);
  const sinO = Math.sin(raanRad);
  const cosU = Math.cos(uRad);
  const sinU = Math.sin(uRad);
  const cosI = Math.cos(incRad);
  const sinI = Math.sin(incRad);

  const xEci = rKm * (cosO * cosU - sinO * sinU * cosI);
  const yEci = rKm * (sinO * cosU + cosO * sinU * cosI);
  const zEci = rKm * (sinU * sinI);

  const raDeg = Math.atan2(yEci, xEci) * RAD_TO_DEG;
  const decDeg = Math.asin(Math.max(-1, Math.min(1, zEci / rKm))) * RAD_TO_DEG;
  const gmstDeg = computeGmstDegrees(epochMsToJulianDate(atEpochMs));
  const lon = wrapDeg180(raDeg - gmstDeg);
  const velocityKmS = Math.sqrt(Math.max(0, EARTH_MU_KM3_S2 * (2 / rKm - 1 / aKm)));

  return {
    lat: round(decDeg, 3),
    lon: round(lon, 3),
    altitudeKm: round(rKm - EARTH_EQUATORIAL_RADIUS_KM, 1),
    velocityKmS: round(velocityKmS, 3),
    periodMinutes: round(1440 / gp.meanMotionRevPerDay, 2),
  };
}

function parseTleStationsText(text: string): Array<Record<string, unknown>> {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  const records: Array<Record<string, unknown>> = [];
  for (let i = 0; i + 2 < lines.length; i += 1) {
    const l1 = lines[i + 1]!;
    const l2 = lines[i + 2]!;
    if (!l1.startsWith('1 ') || !l2.startsWith('2 ')) continue;
    const name = lines[i]!;
    const noradCatId = Number(l1.slice(2, 7).trim());
    const epochYear2 = Number(l1.slice(18, 20));
    const epochDay = Number(l1.slice(20, 32));
    const year = epochYear2 < 57 ? 2000 + epochYear2 : 1900 + epochYear2;
    const epochMs = Date.UTC(year, 0, 1) + (epochDay - 1) * 86_400_000;
    records.push({
      OBJECT_NAME: name,
      OBJECT_ID: l1.slice(9, 17).trim(),
      EPOCH: new Date(epochMs).toISOString(),
      NORAD_CAT_ID: noradCatId,
      INCLINATION: Number(l2.slice(8, 16)),
      RA_OF_ASC_NODE: Number(l2.slice(17, 25)),
      ECCENTRICITY: Number('0.' + l2.slice(26, 33).trim()),
      ARG_OF_PERICENTER: Number(l2.slice(34, 42)),
      MEAN_ANOMALY: Number(l2.slice(43, 51)),
      MEAN_MOTION: Number(l2.slice(52, 63)),
    });
    i += 2;
  }
  return records;
}

const PRIORITY_NORAD_IDS = new Set([25544, 48274]);

function stationCanonicalId(name: string, noradCatId: number): string {
  if (noradCatId === 25544) return 'iss-25544';
  if (noradCatId === 48274) return 'css-48274';
  return slugId('sat-', name.split(/\s+/)[0] + '-' + String(noradCatId));
}

export function normalizeCelestrakStations(
  raw: unknown,
  atEpochMs: number,
  maxItems = 20,
): OrbitalStationObject[] {
  const rows: unknown[] = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? parseTleStationsText(raw)
      : [];
  if (rows.length === 0) return [];
  const propagatedAt = new Date(atEpochMs).toISOString();
  const items: OrbitalStationObject[] = [];
  const seen = new Set<number>();

  for (const row of rows) {
    if (!isRecord(row)) continue;
    const noradCatId = asFiniteNumber(row.NORAD_CAT_ID);
    const meanMotion = asFiniteNumber(row.MEAN_MOTION);
    const eccentricity = asFiniteNumber(row.ECCENTRICITY);
    const inclination = asFiniteNumber(row.INCLINATION);
    const raan = asFiniteNumber(row.RA_OF_ASC_NODE);
    const argp = asFiniteNumber(row.ARG_OF_PERICENTER);
    const meanAnom = asFiniteNumber(row.MEAN_ANOMALY);
    const epochMs = parseUtcTimestampMs(row.EPOCH);
    if (
      noradCatId === null
      || meanMotion === null
      || meanMotion <= 0
      || eccentricity === null
      || inclination === null
      || raan === null
      || argp === null
      || meanAnom === null
      || epochMs === null
    ) {
      continue;
    }
    const intNorad = Math.round(noradCatId);
    if (seen.has(intNorad)) continue;
    seen.add(intNorad);
    const name = typeof row.OBJECT_NAME === 'string' && row.OBJECT_NAME.trim()
      ? row.OBJECT_NAME.trim()
      : 'NORAD-' + String(intNorad);
    const objectId = typeof row.OBJECT_ID === 'string' && row.OBJECT_ID.trim()
      ? row.OBJECT_ID.trim()
      : String(intNorad);
    const gp: OrbitalStationGpElements = {
      epoch: new Date(epochMs).toISOString(),
      meanMotionRevPerDay: meanMotion,
      eccentricity,
      inclinationDeg: inclination,
      raanDeg: raan,
      argPericenterDeg: argp,
      meanAnomalyDeg: meanAnom,
    };
    const pos = propagateGpToSubsatellite(gp, atEpochMs);
    if (!Number.isFinite(pos.lat) || !Number.isFinite(pos.lon) || !Number.isFinite(pos.altitudeKm)) continue;
    const { hub, distanceKm } = findNearestHub(pos.lat, pos.lon);
    items.push({
      id: stationCanonicalId(name, intNorad),
      type: ':realtime/OrbitalStation',
      sourceFeed: 'celestrak-stations',
      noradCatId: intNorad,
      objectId,
      name,
      epoch: gp.epoch,
      propagatedAt,
      lat: pos.lat,
      lon: pos.lon,
      altitudeKm: pos.altitudeKm,
      velocityKmS: pos.velocityKmS,
      periodMinutes: pos.periodMinutes,
      gp,
      nearestHubId: hub.id,
      nearestHubDistanceKm: distanceKm,
      provenanceKind: 'public-domain-telemetry',
      license: 'Public Domain (US Government GP Elements via CelesTrak)',
    });
  }

  items.sort((a, b) => {
    const pa = PRIORITY_NORAD_IDS.has(a.noradCatId) ? 0 : 1;
    const pb = PRIORITY_NORAD_IDS.has(b.noradCatId) ? 0 : 1;
    if (pa !== pb) return pa - pb;
    return a.noradCatId - b.noradCatId;
  });
  return items.slice(0, Math.max(1, maxItems));
}

// ── Link Builder ──

export function buildRealtimeLinks(objects: readonly RealtimeOntologyObject[]): RealtimeOntologyLink[] {
  const links: RealtimeOntologyLink[] = [];
  for (const obj of objects) {
    if (obj.type === ':realtime/SeismicEvent' || obj.type === ':realtime/EarthEvent') {
      links.push({
        id: 'link:near-hub:' + obj.id + ':' + obj.nearestHubId,
        type: ':realtime/near-hub',
        fromId: obj.id,
        fromType: obj.type,
        toId: obj.nearestHubId,
        toDomain: 'geospatial',
        toType: 'GeoFeature',
        distanceKm: obj.nearestHubDistanceKm,
        label: obj.title + ' near ' + obj.nearestHubId,
      });
    } else if (obj.type === ':realtime/SpaceWeatherObservation') {
      for (const scale of ['L0', 'L1', 'L2'] as const) {
        const label = scale === 'L0' ? 'L0 Earth' : scale === 'L1' ? 'L1 Earth-Moon' : 'L2 Solar System';
        links.push({
          id: 'link:affects-scale:' + obj.id + ':' + scale,
          type: ':realtime/affects-scale',
          fromId: obj.id,
          fromType: obj.type,
          toId: scale,
          toDomain: 'cosmic-frame',
          toType: 'CosmicReferenceFrame',
          distanceKm: null,
          label: 'Space weather affects ' + label,
        });
      }
    } else if (obj.type === ':realtime/OrbitalStation') {
      links.push({
        id: 'link:orbits-over:' + obj.id + ':L0',
        type: ':realtime/orbits-over',
        fromId: obj.id,
        fromType: obj.type,
        toId: 'L0',
        toDomain: 'cosmic-frame',
        toType: 'CosmicReferenceFrame',
        distanceKm: obj.altitudeKm,
        label: obj.name + ' orbits L0 Earth / L1 Earth-Moon',
      });
      links.push({
        id: 'link:orbits-over:' + obj.id + ':' + obj.nearestHubId,
        type: ':realtime/orbits-over',
        fromId: obj.id,
        fromType: obj.type,
        toId: obj.nearestHubId,
        toDomain: 'aviation',
        toType: 'Airport',
        distanceKm: obj.nearestHubDistanceKm,
        label: obj.name + ' nearest ground hub ' + obj.nearestHubId,
      });
    }
  }
  return links;
}

// ── Snapshot Builder & Scale Filter ──

export function normalizeRealtimeScaleToken(raw: string | null | undefined): RealtimeScale | null {
  if (typeof raw !== 'string') return null;
  const tok = raw.trim().toLowerCase();
  if (tok === 'l0' || tok === 'earth') return 'L0';
  if (tok === 'l1' || tok === 'earth-moon' || tok === 'moon') return 'L1';
  if (tok === 'l2' || tok === 'solar-system' || tok === 'solar') return 'L2';
  return null;
}

export function feedIdsForScale(scale: RealtimeScale | null): readonly RealtimeFeedId[] {
  if (scale === 'L2') return Object.freeze(['noaa-swpc'] as const);
  if (scale === 'L1') return Object.freeze(['noaa-swpc', 'celestrak-stations'] as const);
  return REALTIME_FEED_IDS;
}

export function normalizeRealtimeSourcesFreshness(
  sources: readonly RealtimeSourceStatus[],
  nowMs: number,
  maxStaleSec = REALTIME_MAX_STALE_SEC,
): RealtimeSourceStatus[] {
  return sources.map((s) => {
    const provenance: RealtimeFeedProvenance = s.status === 'live'
      ? 'observed'
      : s.status === 'pinned-fallback'
        ? 'pinned-fallback'
        : 'unavailable';
    const parsedMs = s.observedAt ? parseUtcTimestampMs(s.observedAt) : null;
    if (parsedMs === null || !s.observedAt) {
      return {
        ...s,
        ageSec: null,
        isStale: true,
        provenance,
      };
    }
    const fm = computeFreshnessMetadata(s.observedAt, nowMs, maxStaleSec);
    return {
      ...s,
      ageSec: fm.ageSec,
      isStale: s.status !== 'live' || fm.isStale,
      provenance,
    };
  });
}

export function refreshRealtimeSnapshotFreshness(
  snapshot: RealtimeTelemetrySnapshot,
  nowMs: number,
  maxStaleSec = REALTIME_MAX_STALE_SEC,
): RealtimeTelemetrySnapshot {
  const normalizedSources = normalizeRealtimeSourcesFreshness(
    Array.isArray(snapshot.sources) ? snapshot.sources : [],
    nowMs,
    maxStaleSec,
  );
  let liveFeedCount = 0;
  let fallbackFeedCount = 0;
  let unavailableFeedCount = 0;
  let liveObjectCount = 0;
  let fallbackObjectCount = 0;
  let liveObservedAt: string | null = null;
  let liveObservedMs = -Infinity;
  let fallbackObservedAt: string | null = null;
  let fallbackObservedMs = Infinity;

  for (const s of normalizedSources) {
    const ms = s.observedAt ? parseUtcTimestampMs(s.observedAt) : null;
    if (s.status === 'live') {
      liveFeedCount += 1;
      liveObjectCount += s.objectCount;
      if (ms !== null && s.observedAt && ms >= liveObservedMs) {
        liveObservedMs = ms;
        liveObservedAt = s.observedAt;
      }
    } else if (s.status === 'pinned-fallback') {
      fallbackFeedCount += 1;
      fallbackObjectCount += s.objectCount;
      if (ms !== null && s.observedAt && ms <= fallbackObservedMs) {
        fallbackObservedMs = ms;
        fallbackObservedAt = s.observedAt;
      }
    } else {
      unavailableFeedCount += 1;
    }
  }

  if (normalizedSources.length === 0 && snapshot.freshness === 'live-edge-collected') {
    liveObservedAt = snapshot.observedAt;
  }

  const liveAgeSec = liveObservedAt
    ? computeFreshnessMetadata(liveObservedAt, nowMs, maxStaleSec).ageSec
    : null;

  let observedAt = snapshot.observedAt;
  if (liveFeedCount > 0 && liveObservedAt !== null) {
    observedAt = liveObservedAt;
  } else if (normalizedSources.length > 0) {
    observedAt = fallbackObservedAt ?? snapshot.observedAt;
  }

  const freshnessMeta = computeFreshnessMetadata(observedAt, nowMs, maxStaleSec);

  return {
    ...snapshot,
    observedAt,
    ageSec: freshnessMeta.ageSec,
    isStale: freshnessMeta.isStale,
    liveFeedCount,
    fallbackFeedCount,
    unavailableFeedCount,
    liveObjectCount,
    fallbackObjectCount,
    liveObservedAt,
    liveAgeSec,
    fallbackObservedAt,
    hasLiveFeeds: liveFeedCount > 0,
    hasFallbackFeeds: fallbackFeedCount > 0,
    sources: normalizedSources,
  };
}

export function buildRealtimeTelemetrySnapshot(input: {
  readonly objects: readonly RealtimeOntologyObject[];
  readonly sources: readonly RealtimeSourceStatus[];
  readonly observedAt: string;
  readonly nowMs?: number;
  readonly freshness: RealtimeFreshnessMode;
  readonly scale?: RealtimeScale | 'all';
  readonly pinnedFallbackCid?: string | null;
  readonly snapshotVersion?: string | null;
}): RealtimeTelemetrySnapshot {
  const nowMs = input.nowMs ?? Date.now();
  const links = buildRealtimeLinks(input.objects);
  const pinnedCid = input.pinnedFallbackCid ?? null;
  const base: RealtimeTelemetrySnapshot = {
    schema: REALTIME_TELEMETRY_SCHEMA,
    observedAt: input.observedAt,
    ageSec: 0,
    isStale: false,
    maxStaleSec: REALTIME_MAX_STALE_SEC,
    freshness: input.freshness,
    scale: input.scale ?? 'all',
    payloadRetentionMode: 'commercial-ok-body',
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    r2Used: false,
    b2BackedOnly: true,
    externalBrowserHostsRequired: Object.freeze([] as const),
    pinnedFallbackCid: pinnedCid,
    pinnedFallbackUrl: pinnedCid ? '/ipfs/' + pinnedCid : null,
    liveFeedCount: 0,
    fallbackFeedCount: 0,
    unavailableFeedCount: 0,
    liveObjectCount: 0,
    fallbackObjectCount: 0,
    liveObservedAt: null,
    liveAgeSec: null,
    fallbackObservedAt: null,
    hasLiveFeeds: false,
    hasFallbackFeeds: false,
    ...(input.snapshotVersion !== undefined ? { snapshotVersion: input.snapshotVersion } : {}),
    sources: input.sources,
    objectCount: input.objects.length,
    linkCount: links.length,
    objects: input.objects,
    links,
  };
  return refreshRealtimeSnapshotFreshness(base, nowMs);
}

export function filterRealtimeSnapshotByScale(
  snapshot: RealtimeTelemetrySnapshot,
  scale: RealtimeScale | null,
  nowMs = Date.now(),
): RealtimeTelemetrySnapshot {
  if (!scale || scale === 'L0') {
    return refreshRealtimeSnapshotFreshness({
      ...snapshot,
      scale: scale ?? 'all',
      externalBrowserHostsRequired: Object.freeze([] as const),
    }, nowMs);
  }
  const allowedFeeds = new Set<RealtimeFeedId>(feedIdsForScale(scale));
  const objects = snapshot.objects.filter((o) => allowedFeeds.has(o.sourceFeed));
  const objectIds = new Set(objects.map((o) => o.id));
  const links = snapshot.links.filter((l) => objectIds.has(l.fromId));
  const sources = snapshot.sources.filter((s) => allowedFeeds.has(s.feedId));
  return refreshRealtimeSnapshotFreshness({
    ...snapshot,
    scale,
    externalBrowserHostsRequired: Object.freeze([] as const),
    sources,
    objectCount: objects.length,
    linkCount: links.length,
    objects,
    links,
  }, nowMs);
}

// ── Pinned Fallback Manifest & Featured Wiki Anchors ──

export interface RealtimePinnedFallbackEntry {
  readonly cid: string;
  readonly url: string;
  readonly encoding: 'gzip';
  readonly mediaType: 'application/json';
  readonly compressedBytes: number;
  readonly compressedSha256: string;
  readonly rawBytes: number;
  readonly rawSha256: string;
  readonly objectCount: number;
  readonly linkCount: number;
  readonly observedAt: string;
  readonly receiptCid: string;
}

export interface RealtimeTelemetryManifest {
  readonly schemaVersion: typeof REALTIME_MANIFEST_SCHEMA;
  readonly version: string;
  readonly storagePlane: 'yataverse-ipfs-b2';
  readonly payloadRetentionMode: 'commercial-ok-body';
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly b2BackedOnly: true;
  readonly externalBrowserHostsRequired: readonly [];
  readonly allowedUpstreamHosts: readonly RealtimeAllowedHost[];
  readonly maxStaleSec: typeof REALTIME_MAX_STALE_SEC;
  readonly objectTypes: readonly RealtimeObjectType[];
  readonly linkTypes: readonly RealtimeLinkType[];
  readonly feeds: readonly RealtimeFeedContract[];
  readonly pinnedFallback: RealtimePinnedFallbackEntry;
}

export interface RealtimeWikiFeaturedAnchor {
  readonly objectType: 'SeismicEvent' | 'EarthEvent' | 'SpaceWeatherObservation' | 'OrbitalStation';
  readonly kotobaType: RealtimeObjectType;
  readonly primaryKey: string;
  readonly title: string;
  readonly summary: string;
  readonly nearestHubId: string | null;
  readonly properties: readonly { readonly name: string; readonly value: string }[];
}

// Updated immediately by Step 2B `scripts/realtime-telemetry-ingest.mts --execute`.
export const REALTIME_SNAPSHOT_MANIFEST: RealtimeTelemetryManifest = Object.freeze({
  schemaVersion: REALTIME_MANIFEST_SCHEMA,
  version: '2026-12-29.1',
  storagePlane: 'yataverse-ipfs-b2',
  payloadRetentionMode: 'commercial-ok-body',
  commercialOk: true,
  licenseVerified: true,
  piiExcluded: true,
  r2Used: false,
  b2BackedOnly: true,
  externalBrowserHostsRequired: Object.freeze([] as const),
  allowedUpstreamHosts: REALTIME_ALLOWED_HOSTS,
  maxStaleSec: REALTIME_MAX_STALE_SEC,
  objectTypes: REALTIME_OBJECT_TYPES,
  linkTypes: REALTIME_LINK_TYPES,
  feeds: REALTIME_FEED_CONTRACTS,
  pinnedFallback: Object.freeze({
    cid: 'bafkreig7foj3uurujf2a2sfljosfytgk2lpz3qyqw52bchktac7zqxdjv4',
    url: '/ipfs/bafkreig7foj3uurujf2a2sfljosfytgk2lpz3qyqw52bchktac7zqxdjv4',
    encoding: 'gzip',
    mediaType: 'application/json',
    compressedBytes: 10737,
    compressedSha256: 'df2b93ba523449740d48ab4ba45c4ccad2df9dc310b774111d5300bf985c69af',
    rawBytes: 81834,
    rawSha256: 'f73b8b951a38cefade9808501c4ec4d4f902f25c133b32baf44ea5c1c169e8cf',
    objectCount: 88,
    linkCount: 107,
    observedAt: '2026-12-29T06:18:33.668Z',
    receiptCid: 'bafyreifw5gvh3ingvp3fmvzv4z56xa2kdz4y7dde7bifanxgbuwdlu3uaa',
  }),
});

export const REALTIME_WIKI_FEATURED_ANCHORS: readonly RealtimeWikiFeaturedAnchor[] = Object.freeze([
  Object.freeze({
    objectType: 'OrbitalStation',
    kotobaType: ':realtime/OrbitalStation',
    primaryKey: 'iss-25544',
    title: 'ISS (ZARYA) — NORAD 25544',
    summary: 'International Space Station tracked via NASA/USSPACECOM GP elements (CelesTrak). Pinned snapshot position: 50.532 N, -63.782 E, altitude 417.4 km (nearest hub: new-york, 1344.7 km).',
    nearestHubId: 'new-york',
    properties: Object.freeze([
      { name: 'kotobaType', value: ':realtime/OrbitalStation' },
      { name: 'noradCatId', value: '25544' },
      { name: 'objectId', value: '1998-067A' },
      { name: 'altitudeKm', value: '417.4' },
      { name: 'velocityKmS', value: '7.658' },
      { name: 'periodMinutes', value: '92.9' },
      { name: 'nearestHubId', value: 'new-york' },
      { name: 'epoch', value: '2026-12-28T16:02:23.882Z' },
    ]),
  }),
  Object.freeze({
    objectType: 'OrbitalStation',
    kotobaType: ':realtime/OrbitalStation',
    primaryKey: 'css-48274',
    title: 'CSS (TIANHE) — NORAD 48274',
    summary: 'Tiangong / CSS Tianhe core module tracked via NASA/USSPACECOM GP elements (CelesTrak). Pinned snapshot position: 34.395 N, 74.909 E, altitude 390.2 km (nearest hub: mumbai, 1713.9 km).',
    nearestHubId: 'mumbai',
    properties: Object.freeze([
      { name: 'kotobaType', value: ':realtime/OrbitalStation' },
      { name: 'noradCatId', value: '48274' },
      { name: 'objectId', value: '2021-035A' },
      { name: 'altitudeKm', value: '390.2' },
      { name: 'velocityKmS', value: '7.673' },
      { name: 'periodMinutes', value: '92.34' },
      { name: 'nearestHubId', value: 'mumbai' },
      { name: 'epoch', value: '2026-12-28T22:22:29.459Z' },
    ]),
  }),
  Object.freeze({
    objectType: 'SpaceWeatherObservation',
    kotobaType: ':realtime/SpaceWeatherObservation',
    primaryKey: 'noaa-swpc-latest',
    title: 'NOAA SWPC Space Weather Observation (Latest)',
    summary: 'Real-time planetary Kp, solar wind plasma, and GOES primary X-ray flux affecting L0 Earth, L1 Earth-Moon, and L2 Solar System. Pinned snapshot: Kp 3.67 (G0), wind 455.7 km/s, X-ray B4.0 (0.1-0.8nm).',
    nearestHubId: null,
    properties: Object.freeze([
      { name: 'kotobaType', value: ':realtime/SpaceWeatherObservation' },
      { name: 'kpIndex', value: '3.67' },
      { name: 'gScale', value: 'G0' },
      { name: 'solarWindSpeedKmS', value: '455.7' },
      { name: 'solarWindDensityCm3', value: '2.49' },
      { name: 'xrayClass', value: 'B4.0' },
      { name: 'xrayEnergyBand', value: '0.1-0.8nm' },
      { name: 'observedAt', value: '2026-12-29T06:15:00.000Z' },
    ]),
  }),
  Object.freeze({
    objectType: 'SeismicEvent',
    kotobaType: ':realtime/SeismicEvent',
    primaryKey: 'usgs-us7000u8z1',
    title: 'M 5.6 - 295 km E of Levuka, Fiji',
    summary: 'Featured live-pinned USGS M2.5+ earthquake event (:realtime/SeismicEvent) at -17.9939, -177.8961, depth 618.71 km, alert green (nearest hub: sydney, 3543 km).',
    nearestHubId: 'sydney',
    properties: Object.freeze([
      { name: 'kotobaType', value: ':realtime/SeismicEvent' },
      { name: 'magnitude', value: '5.6' },
      { name: 'depthKm', value: '618.71' },
      { name: 'alertLevel', value: 'green' },
      { name: 'nearestHubId', value: 'sydney' },
      { name: 'nearestHubDistanceKm', value: '3543' },
      { name: 'occurredAt', value: '2026-12-28T07:08:44.591Z' },
    ]),
  }),
  Object.freeze({
    objectType: 'EarthEvent',
    kotobaType: ':realtime/EarthEvent',
    primaryKey: 'eonet-eonet_27376',
    title: 'Tropical Cyclone 08P (NASA EONET)',
    summary: 'Featured live-pinned NASA EONET open severe storm event (:realtime/EarthEvent) at -15.3, -148.9, magnitude 35 kts (nearest hub: honolulu, 4189.1 km).',
    nearestHubId: 'honolulu',
    properties: Object.freeze([
      { name: 'kotobaType', value: ':realtime/EarthEvent' },
      { name: 'categoryId', value: 'severeStorms' },
      { name: 'categoryTitle', value: 'Severe Storms' },
      { name: 'magnitudeValue', value: '35 kts' },
      { name: 'nearestHubId', value: 'honolulu' },
      { name: 'nearestHubDistanceKm', value: '4189.1' },
      { name: 'eventDate', value: '2026-12-25T06:00:00.000Z' },
    ]),
  }),
]);

export function validateRealtimeManifest(manifest: unknown): RealtimeTelemetryManifest {
  if (!isRecord(manifest)) throw new Error('realtime-manifest-invalid: expected object');
  if (manifest.schemaVersion !== REALTIME_MANIFEST_SCHEMA) {
    throw new Error('realtime-manifest-invalid: unexpected schemaVersion');
  }
  if (!Array.isArray(manifest.externalBrowserHostsRequired) || manifest.externalBrowserHostsRequired.length !== 0) {
    throw new Error('realtime-manifest-invalid: externalBrowserHostsRequired must be empty');
  }
  if (manifest.r2Used !== false || manifest.b2BackedOnly !== true || manifest.piiExcluded !== true) {
    throw new Error('realtime-manifest-invalid: storage/privacy invariants violated');
  }
  if (manifest.commercialOk !== true || manifest.licenseVerified !== true) {
    throw new Error('realtime-manifest-invalid: license invariants violated');
  }
  if (manifest.payloadRetentionMode !== 'commercial-ok-body') {
    throw new Error('realtime-manifest-invalid: payloadRetentionMode must be commercial-ok-body');
  }
  if (!Array.isArray(manifest.feeds) || manifest.feeds.length !== 4) {
    throw new Error('realtime-manifest-invalid: expected 4 allowlisted feeds');
  }
  for (const feed of manifest.feeds) {
    if (!isRecord(feed) || !Array.isArray(feed.urls) || feed.urls.length === 0) {
      throw new Error('realtime-manifest-invalid: invalid feed entry');
    }
    for (const u of feed.urls) {
      assertAllowlistedRealtimeUrl(String(u));
    }
  }
  if (!isRecord(manifest.pinnedFallback)) {
    throw new Error('realtime-manifest-invalid: pinnedFallback required');
  }
  const pf = manifest.pinnedFallback;
  if (typeof pf.cid !== 'string' || !RAW_CID_RE.test(pf.cid)) {
    throw new Error('realtime-manifest-invalid: invalid pinnedFallback cid');
  }
  if (typeof pf.url !== 'string' || !IPFS_PATH_RE.test(pf.url) || pf.url !== '/ipfs/' + pf.cid) {
    throw new Error('realtime-manifest-invalid: pinnedFallback url must equal /ipfs/<cid>');
  }
  if (pf.encoding !== 'gzip' || pf.mediaType !== 'application/json') {
    throw new Error('realtime-manifest-invalid: pinnedFallback must be gzipped json');
  }
  if (
    typeof pf.compressedBytes !== 'number' || !Number.isInteger(pf.compressedBytes) || pf.compressedBytes <= 0
    || typeof pf.rawBytes !== 'number' || !Number.isInteger(pf.rawBytes) || pf.rawBytes <= 0
    || typeof pf.objectCount !== 'number' || !Number.isInteger(pf.objectCount) || pf.objectCount <= 0
    || typeof pf.linkCount !== 'number' || !Number.isInteger(pf.linkCount) || pf.linkCount <= 0
  ) {
    throw new Error('realtime-manifest-invalid: pinnedFallback counts must be positive integers');
  }
  if (typeof pf.compressedSha256 !== 'string' || !SHA256_HEX_RE.test(pf.compressedSha256)) {
    throw new Error('realtime-manifest-invalid: invalid compressedSha256');
  }
  if (typeof pf.rawSha256 !== 'string' || !SHA256_HEX_RE.test(pf.rawSha256)) {
    throw new Error('realtime-manifest-invalid: invalid rawSha256');
  }
  return manifest as unknown as RealtimeTelemetryManifest;
}

export function verifyRealtimeTwoPin(
  compressedBytes: Uint8Array,
  rawBytes: Uint8Array,
  expected: Pick<RealtimePinnedFallbackEntry, 'compressedBytes' | 'compressedSha256' | 'rawBytes' | 'rawSha256'>,
  actualCompressedSha256Hex: string,
  actualRawSha256Hex: string,
): { readonly ok: true } {
  if (compressedBytes.byteLength !== expected.compressedBytes) {
    throw new Error(
      'realtime-compressed-length-mismatch: expected ' + expected.compressedBytes + ', got ' + compressedBytes.byteLength,
    );
  }
  if (!SHA256_HEX_RE.test(expected.compressedSha256) || actualCompressedSha256Hex.toLowerCase() !== expected.compressedSha256) {
    throw new Error(
      'realtime-compressed-sha256-mismatch: expected ' + expected.compressedSha256 + ', got ' + actualCompressedSha256Hex,
    );
  }
  if (rawBytes.byteLength !== expected.rawBytes) {
    throw new Error(
      'realtime-raw-length-mismatch: expected ' + expected.rawBytes + ', got ' + rawBytes.byteLength,
    );
  }
  if (!SHA256_HEX_RE.test(expected.rawSha256) || actualRawSha256Hex.toLowerCase() !== expected.rawSha256) {
    throw new Error(
      'realtime-raw-sha256-mismatch: expected ' + expected.rawSha256 + ', got ' + actualRawSha256Hex,
    );
  }
  return { ok: true };
}

validateRealtimeManifest(REALTIME_SNAPSHOT_MANIFEST);
