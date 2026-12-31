// AWAI-5044: Pure Phase 5A contracts for 14-band seamless bridge /ipfs spatial tiles
// (L0.5, L-0.5, L-1.5, L-2.5) and dynamic urban/mobility ontology:
// live JMA weather SSRF allowlist & normalizer, k>=15 human-flow privacy gate,
// PII-redacted vehicle & CV hypothesis epistemic gate, NTA corporate check digits,
// 2-pin /ipfs manifest verification, and unified 7-hop cross-domain graph traversal.
// Zero node:* imports, zero DOM globals, Node 22/24/26 strip-types compatible.
import {
  SUB_EARTH_GRAPH_DOMAINS,
  bboxesIntersect,
  isValidNtaCorporateNumber,
  normalizeSubEarthScaleToken,
  validateBbox,
  type MacroScaleId,
  type SubEarthBbox,
  type SubEarthGraphDomain,
  type SubEarthGraphEdge,
  type SubEarthGraphNode,
  type SubEarthScaleId,
  type SubEarthSemanticGraphPayload,
  type SubEarthTileManifestEntry,
} from './tokyo-station-ontology.mts';

export const SEAMLESS_BRIDGE_MANIFEST_SCHEMA = 'yataverse.sub-earth-seamless-bridge-manifest/v1' as const;
export const DYNAMIC_URBAN_SNAPSHOT_SCHEMA = 'yataverse.sub-earth-dynamic-urban-snapshot/v1' as const;
export const MAX_BRIDGE_TILE_GZIP_BYTES = 25 * 1024;
export const MAX_DYNAMIC_SNAPSHOT_GZIP_BYTES = 30 * 1024;
export const HUMAN_FLOW_K_ANONYMITY_MIN = 15 as const;
export const DYNAMIC_WEATHER_MAX_STALE_SEC = 1800 as const;

export const PHASE5_MURAKUMO_HYPOTHESIS_PROMPT_SHA256 =
  '814370b2f66530692b0d5e3441b86d4184f72ab1ec49d4d50fc3d448bc0070ee' as const;

export const JMA_ALLOWED_HOSTS = Object.freeze(['www.jma.go.jp'] as const);
export const JMA_AMEDAS_TOKYO_STATION_ID = '44132' as const;
export const JMA_TOKYO_FORECAST_URL = 'https://www.jma.go.jp/bosai/forecast/data/forecast/130000.json' as const;
export const JMA_AMEDAS_LATEST_TIME_URL = 'https://www.jma.go.jp/bosai/amedas/data/latest_time.txt' as const;
export const JMA_TOKYO_WARNING_URL = 'https://www.jma.go.jp/bosai/warning/data/warning/130000.json' as const;

export const GLOBAL_ORBITAL_BBOX: SubEarthBbox = Object.freeze([-180, -85, 180, 85] as const);
export const JAPAN_ARCHIPELAGO_BBOX: SubEarthBbox = Object.freeze([128, 30, 146, 46] as const);
export const CENTRAL_TOKYO_WARD_BBOX: SubEarthBbox = Object.freeze([139.72, 35.65, 139.81, 35.72] as const);
export const TOKYO_BLOCK_UNDERGROUND_BBOX: SubEarthBbox = Object.freeze([139.758, 35.675, 139.774, 35.687] as const);

export const BRIDGE_SCALES = Object.freeze(['L0.5', 'L-0.5', 'L-1.5', 'L-2.5'] as const);
export type BridgeScaleId = (typeof BRIDGE_SCALES)[number];

export const ALL_SUB_EARTH_SPATIAL_SCALES = Object.freeze([
  'L0.5',
  'L-0.5',
  'L-1',
  'L-1.5',
  'L-2',
  'L-2.5',
  'L-3',
  'L-4',
] as const);
export type UnifiedSubEarthScaleId = (typeof ALL_SUB_EARTH_SPATIAL_SCALES)[number];

export const BRIDGE_TILE_IDS = Object.freeze([
  'bridge-l05-orbital-atmosphere',
  'bridge-l-05-japan-archipelago',
  'bridge-l-15-central-tokyo-ward',
  'bridge-l-25-tokyo-block-underground',
] as const);
export type BridgeTileId = (typeof BRIDGE_TILE_IDS)[number];

export type DynamicMobilityGraphDomain =
  | SubEarthGraphDomain
  | 'weather'
  | 'urban-event'
  | 'human-flow'
  | 'traffic'
  | 'mobility-vehicle'
  | 'vehicle-model'
  | 'vehicle-recall';

// Preserve SUB_EARTH_GRAPH_DOMAINS order first for Phase 4A backward compatibility.
export const DYNAMIC_MOBILITY_GRAPH_DOMAINS: readonly DynamicMobilityGraphDomain[] = Object.freeze([
  ...SUB_EARTH_GRAPH_DOMAINS,
  'weather',
  'urban-event',
  'human-flow',
  'traffic',
  'mobility-vehicle',
  'vehicle-model',
  'vehicle-recall',
] as const);

export interface BridgeTileManifestEntry {
  readonly id: BridgeTileId;
  readonly scaleId: BridgeScaleId;
  readonly tileKind: 'geometry-3d';
  readonly h3Resolution: number;
  readonly h3Index: string;
  readonly bbox: SubEarthBbox;
  readonly cid: string;
  readonly url: string;
  readonly encoding: 'gzip';
  readonly mediaType: 'application/json';
  readonly compressedBytes: number;
  readonly compressedSha256: string;
  readonly rawBytes: number;
  readonly rawSha256: string;
  readonly featureCount: number;
  readonly linkCount: number;
  readonly piiGateStatus: 'not-applicable-cadastre' | 'redacted-verified';
  readonly payloadRetentionMode: 'commercial-ok-body';
  readonly license: string;
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly b2BackedOnly: true;
  readonly sourceProvenance: string;
  readonly receiptCid: string;
}

export type UnifiedSubEarthTileEntry = SubEarthTileManifestEntry | BridgeTileManifestEntry;

export interface DynamicSnapshotManifestEntry {
  readonly id: 'tokyo-dynamic-mobility-snapshot';
  readonly schema: typeof DYNAMIC_URBAN_SNAPSHOT_SCHEMA;
  readonly cid: string;
  readonly url: string;
  readonly encoding: 'gzip';
  readonly mediaType: 'application/json';
  readonly compressedBytes: number;
  readonly compressedSha256: string;
  readonly rawBytes: number;
  readonly rawSha256: string;
  readonly entityCount: number;
  readonly linkCount: number;
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly observedAt: string;
  readonly payloadRetentionMode: 'commercial-ok-body';
  readonly license: string;
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly b2BackedOnly: true;
  readonly kAnonymityMin: typeof HUMAN_FLOW_K_ANONYMITY_MIN;
  readonly individualTrackingForbidden: true;
  readonly containsPrivatePlatePii: false;
  readonly sourceProvenance: string;
  readonly receiptCid: string;
}

export interface SeamlessMobilityManifest {
  readonly schemaVersion: typeof SEAMLESS_BRIDGE_MANIFEST_SCHEMA;
  readonly version: string;
  readonly region: 'tokyo-station-seamless-14band';
  readonly observedAt: string;
  readonly storagePlane: 'yataverse-ipfs-b2';
  readonly payloadRetentionMode: 'commercial-ok-body';
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly b2BackedOnly: true;
  readonly externalTileHostsAllowed: readonly [];
  readonly runtimeExternalRequestsAllowed: false;
  readonly allowedLiveWeatherHosts: readonly ['www.jma.go.jp'];
  readonly externalBrowserHostsRequired: readonly [];
  readonly bridgeTiles: readonly BridgeTileManifestEntry[];
  readonly dynamicSnapshot: DynamicSnapshotManifestEntry;
}

export interface JmaTokyoWeatherObservation {
  readonly rid: string;
  readonly kotobaType: ':weather/JmaObservation';
  readonly stationId: string;
  readonly stationNameJa: string;
  readonly publishingOffice: string;
  readonly observedAt: string;
  readonly forecastReportedAt: string | null;
  readonly tempC: number | null;
  readonly humidityPct: number | null;
  readonly pressureHpa: number | null;
  readonly precipitationMmH: number | null;
  readonly precipitation10mMm: number | null;
  readonly windSpeedMs: number | null;
  readonly windDirection16: number | null;
  readonly gustMs: number | null;
  readonly weatherCode: string | null;
  readonly weatherText: string | null;
  readonly windForecastText: string | null;
  readonly forecastMinMaxTempC: readonly string[];
  readonly warningLevel: 'none' | 'advisory' | 'warning' | 'emergency';
  readonly warningTexts: readonly string[];
  readonly rainShiftToUndergroundRecommended: boolean;
  readonly epistemicStatus: 'observed';
  readonly dataOrigin: 'jma-public-bosai-json' | 'jma-baseline-snapshot';
  readonly piiExcluded: true;
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly sourceUrl: string;
}

export interface HumanFlowMeshCell {
  readonly rid: string;
  readonly kotobaType: ':flow/PedestrianMeshDensity';
  readonly districtJa: string;
  readonly districtEn: string;
  readonly ward: string;
  readonly meshSizeMeters: 250;
  readonly lat: number;
  readonly lon: number;
  readonly polygon: readonly (readonly [number, number])[];
  readonly aggregateCount: number;
  readonly densityPerSqM: number;
  readonly suppressed?: boolean;
  readonly kAnonymityMin: number;
  readonly individualTrackingForbidden: boolean;
  readonly undergroundSharePct: number;
  readonly dataOrigin: 'mlit-stat-baseline';
  readonly piiExcluded: boolean;
  readonly epistemicStatus: 'observed';
}

export interface StationRidershipFlow {
  readonly rid: string;
  readonly kotobaType: ':flow/StationRidershipFlow';
  readonly stationNameJa: string;
  readonly operatorRid: string;
  readonly dailyPassengersEstimate: number;
  readonly peakHourSharePct: number;
  readonly kAnonymityMin: number;
  readonly individualTrackingForbidden: boolean;
  readonly dataOrigin: 'mlit-stat-baseline';
  readonly piiExcluded: boolean;
  readonly epistemicStatus: 'observed';
}

export interface UrbanEventRecord {
  readonly rid: string;
  readonly kotobaType: ':event/PublicEvent' | ':event/StreetRegulation';
  readonly labelJa: string;
  readonly labelEn: string;
  readonly venueJa: string;
  readonly lat: number;
  readonly lon: number;
  readonly validFrom: string;
  readonly validTo: string;
  readonly scheduleRule: string;
  readonly expectedAttendance: number;
  readonly linkedMeshRids: readonly string[];
  readonly linkedRoadLinkRids: readonly string[];
  readonly linkedStatuteRids: readonly string[];
  readonly epistemicStatus: 'observed';
  readonly piiExcluded: true;
}

export interface RoadLinkTelemetry {
  readonly rid: string;
  readonly kotobaType: ':traffic/RoadLinkTelemetry';
  readonly labelJa: string;
  readonly roadRid: string;
  readonly direction: string;
  readonly lat: number;
  readonly lon: number;
  readonly volumeVehPerHour: number;
  readonly avgSpeedKmH: number;
  readonly heavyVehicleRatioPct: number;
  readonly congestionIndex: number;
  readonly weightLimitTons: number;
  readonly laneClosureActive: boolean;
  readonly linkedStatuteRids: readonly string[];
  readonly dataOrigin: 'mlit-stat-baseline';
  readonly epistemicStatus: 'observed';
  readonly piiExcluded: true;
}

export interface DynamicVehicleRecord {
  readonly rid: string;
  readonly kotobaType: ':mobility/TransitVehicle' | ':keshiki/DetectedVehicleHypothesis';
  readonly labelJa: string;
  readonly labelEn: string;
  readonly vehicleClass: 'bus' | 'rail' | 'shinkansen' | 'ev-shuttle' | 'dump-truck' | 'ev-delivery-truck';
  readonly modelRid: string;
  readonly operatorRid: string;
  readonly roadLinkRid: string | null;
  readonly lat: number;
  readonly lon: number;
  readonly headingDeg: number;
  readonly speedKmH: number;
  readonly piiPlateRedacted: boolean;
  readonly containsPrivatePlatePii: boolean;
  readonly detectedByCv?: boolean;
  readonly epistemicStatus: 'observed' | 'hypothesis';
  readonly observedPromotionForbidden?: true;
  readonly proposalOnly?: true;
  readonly grantsAuthority?: false;
  readonly dataEqualsAuthority?: false;
  readonly verdictProhibited?: true;
  readonly falsifiers?: readonly string[];
  readonly promptSha256?: string;
  readonly summary?: string;
  readonly piiExcluded: boolean;
  readonly sourceRef: string;
}

export interface VehicleModelRecord {
  readonly rid: string;
  readonly kotobaType: ':vehicle/VehicleModel';
  readonly labelJa: string;
  readonly labelEn: string;
  readonly modelCode: string;
  readonly oemCorporateRid: string;
  readonly powertrain: 'HEV' | 'BEV' | 'EMU' | 'ICE';
  readonly lengthM: number;
  readonly widthM: number;
  readonly heightM: number;
  readonly gvwTons: number;
  readonly co2GPerKm: number;
  readonly exceedsGeneralHeightLimit: boolean;
  readonly partRids: readonly string[];
  readonly recallRids: readonly string[];
  readonly statuteRids: readonly string[];
  readonly epistemicStatus: 'observed';
  readonly piiExcluded: true;
}

export interface VehicleRecallNoticeRecord {
  readonly rid: string;
  readonly kotobaType: ':vehicle/RecallNotice';
  readonly recallRef: string;
  readonly labelJa: string;
  readonly modelRid: string;
  readonly oemCorporateRid: string;
  readonly partRid: string;
  readonly issuedDate: string;
  readonly severity: 'advisory' | 'remedy-required';
  readonly summaryJa: string;
  readonly statuteRid: string;
  readonly dataOrigin: 'mlit-recall-public-ref';
  readonly epistemicStatus: 'observed';
  readonly piiExcluded: true;
}

export interface VehiclePartComponentRecord {
  readonly rid: string;
  readonly kotobaType: ':vehicle/PartComponent';
  readonly unspscCode: string;
  readonly unspscHierarchy: string;
  readonly labelJa: string;
  readonly labelEn: string;
  readonly supplierCorporateRid: string;
  readonly epistemicStatus: 'observed';
  readonly piiExcluded: true;
}

export interface UndergroundPassageRecord {
  readonly rid: string;
  readonly kotobaType: ':geo/UndergroundPassage';
  readonly labelJa: string;
  readonly labelEn: string;
  readonly depthMeters: number;
  readonly connectedStationArea: string;
  readonly weatherShelterCapable: boolean;
  readonly coords: readonly (readonly [number, number])[];
  readonly linkedMeshRids: readonly string[];
  readonly epistemicStatus: 'observed';
  readonly piiExcluded: true;
}

export interface DynamicMobilityGraphNode {
  readonly rid: string;
  readonly domain: DynamicMobilityGraphDomain;
  readonly kotobaType: string;
  readonly labelJa: string;
  readonly labelEn: string;
  readonly summary: string;
  readonly epistemicStatus: 'observed' | 'hypothesis';
  readonly observedPromotionForbidden?: true;
  readonly proposalOnly?: true;
  readonly grantsAuthority?: false;
  readonly dataEqualsAuthority?: false;
  readonly verdictProhibited?: true;
  readonly detectedFromStreetView?: boolean;
  readonly falsifiers?: readonly string[];
  readonly promptSha256?: string | null;
  readonly piiExcluded: true;
  readonly sourceRef: string;
  readonly license: string;
  readonly lon?: number;
  readonly lat?: number;
  readonly corporateNumber?: string;
  readonly unspscCode?: string;
  readonly lawId?: string;
  readonly lawNumber?: string;
  readonly articleRef?: string;
  readonly patentRef?: string;
  readonly wikiPath?: string;
  readonly validFrom?: string;
  readonly validTo?: string;
}

export interface DynamicMobilityGraphEdge {
  readonly id: string;
  readonly fromRid: string;
  readonly toRid: string;
  readonly linkType: string;
  readonly relationKind: string;
  readonly labelJa: string;
  readonly epistemicStatus: 'observed' | 'hypothesis';
  readonly observedPromotionForbidden?: true;
  readonly sourceRef: string;
}

export interface DynamicMobilityGraphPayload {
  readonly nodes: readonly DynamicMobilityGraphNode[];
  readonly edges: readonly DynamicMobilityGraphEdge[];
}

export interface DynamicUrbanSnapshotPayload {
  readonly schema: typeof DYNAMIC_URBAN_SNAPSHOT_SCHEMA;
  readonly region: 'tokyo-station-seamless-14band';
  readonly observedAt: string;
  readonly maxStaleSec: typeof DYNAMIC_WEATHER_MAX_STALE_SEC;
  readonly payloadRetentionMode: 'commercial-ok-body';
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly b2BackedOnly: true;
  readonly kAnonymityMin: typeof HUMAN_FLOW_K_ANONYMITY_MIN;
  readonly individualTrackingForbidden: true;
  readonly containsPrivatePlatePii: false;
  readonly externalBrowserHostsRequired: readonly [];
  readonly weather: JmaTokyoWeatherObservation;
  readonly events: readonly UrbanEventRecord[];
  readonly humanFlowMeshes: readonly HumanFlowMeshCell[];
  readonly stationRidershipFlows: readonly StationRidershipFlow[];
  readonly trafficLinks: readonly RoadLinkTelemetry[];
  readonly vehicles: readonly DynamicVehicleRecord[];
  readonly vehicleModels: readonly VehicleModelRecord[];
  readonly recalls: readonly VehicleRecallNoticeRecord[];
  readonly parts: readonly VehiclePartComponentRecord[];
  readonly corporates: readonly DynamicMobilityGraphNode[];
  readonly statutes: readonly DynamicMobilityGraphNode[];
  readonly undergroundPassages: readonly UndergroundPassageRecord[];
  readonly links: readonly DynamicMobilityGraphEdge[];
  readonly graph: DynamicMobilityGraphPayload;
}

export interface UnifiedSubEarthGraph {
  readonly nodes: readonly (SubEarthGraphNode | DynamicMobilityGraphNode)[];
  readonly edges: readonly (SubEarthGraphEdge | DynamicMobilityGraphEdge)[];
}

export interface UnifiedVisitedNode {
  readonly hop: number;
  readonly node: SubEarthGraphNode | DynamicMobilityGraphNode;
}

export interface UnifiedTraversedEdge {
  readonly hop: number;
  readonly direction: 'outbound' | 'inbound';
  readonly edge: SubEarthGraphEdge | DynamicMobilityGraphEdge;
}

export interface UnifiedTraversalResult {
  readonly root: SubEarthGraphNode | DynamicMobilityGraphNode;
  readonly maxHops: number;
  readonly visitedNodes: readonly UnifiedVisitedNode[];
  readonly traversedEdges: readonly UnifiedTraversedEdge[];
  readonly domainsReached: readonly DynamicMobilityGraphDomain[];
  readonly observedCount: number;
  readonly hypothesisCount: number;
  readonly governingStatutes: readonly (SubEarthGraphNode | DynamicMobilityGraphNode)[];
  readonly wikiUrl: string | null;
}

export interface SeamlessMobilityWikiAnchor {
  readonly objectType:
    | 'JmaObservation'
    | 'PedestrianMeshDensity'
    | 'UndergroundPassage'
    | 'TransitVehicle'
    | 'StatuteArticle'
    | 'RecallNotice';
  readonly kotobaType: string;
  readonly primaryKey: string;
  readonly semanticRid: string;
  readonly title: string;
  readonly summary: string;
  readonly status: 'observed' | 'hypothesis';
  readonly properties: readonly { readonly name: string; readonly value: string }[];
}

export interface SeamlessMobilityWikiAnchorLink {
  readonly fromType: SeamlessMobilityWikiAnchor['objectType'];
  readonly fromPk: string;
  readonly toDomain: string;
  readonly toType: string;
  readonly toPk: string;
  readonly toTitle: string;
  readonly linkType: string;
  readonly relationKind: string;
  readonly crossDomain: boolean;
  readonly evidenceStatus: 'observed' | 'hypothesis' | 'schema-bridge';
}

const RAW_CID_RE = /^bafkrei[a-z2-7]{52}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const H3_INDEX_RE = /^[0-9a-f]{15}$/;
const VALID_BRIDGE_IDS = new Set<string>(BRIDGE_TILE_IDS);
const VALID_BRIDGE_SCALES = new Set<string>(BRIDGE_SCALES);
const VALID_DYNAMIC_DOMAINS = new Set<string>(DYNAMIC_MOBILITY_GRAPH_DOMAINS);
const INDIVIDUAL_TRACKING_RE = /user[_-]?id|device[_-]?id|imsi|imei|mac[_-]?address|individual[_-]?trajectory|personal[_-]?track/i;
const JP_LICENSE_PLATE_RE = /[品川練馬足立世田谷杉並江東横浜大阪名古屋札幌福岡]\s*\d{2,3}\s*[あ-んア-ン]\s*\d{1,4}/;
const RAW_PLATE_FIELD_RE = /license[_-]?plate|raw[_-]?plate|number[_-]?plate|owner[_-]?home/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isPositiveSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function extractJmaPairValue(pair: unknown): number | null {
  if (!Array.isArray(pair) || pair.length === 0) return null;
  return asFiniteNumber(pair[0]);
}

function isIpLiteralOrInternalHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (
    h.length === 0
    || h === 'localhost'
    || h.endsWith('.localhost')
    || h.endsWith('.local')
    || h.endsWith('.internal')
    || h === '0.0.0.0'
    || h === '::1'
    || h === '[::1]'
    || h.startsWith('[')
    || h.includes(':')
    || h === '169.254.169.254'
  ) {
    return true;
  }
  if (/^\d+$/.test(h) || /^0x[0-9a-f]+$/.test(h)) return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(h)) return true;
  return /^127\./.test(h)
    || /^10\./.test(h)
    || /^192\.168\./.test(h)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(h)
    || /^169\.254\./.test(h)
    || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h)
    || /^0\./.test(h);
}

/**
 * Strict SSRF allowlist validator for Japan Meteorological Agency (JMA) public bosai JSON.
 * HTTPS-only, host === www.jma.go.jp, zero credentials, zero IP literals or non-443 ports.
 */
export function assertAllowlistedJmaUrl(rawUrl: string): URL {
  if (typeof rawUrl !== 'string' || rawUrl.trim() !== rawUrl || rawUrl.length === 0) {
    throw new Error('jma-url-rejected: url must be a trimmed non-empty string');
  }
  if (rawUrl.includes('\\') || /\s/.test(rawUrl)) {
    throw new Error('jma-url-rejected: illegal whitespace or backslash');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('jma-url-rejected: malformed url');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('jma-url-rejected: only https:// is allowed');
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('jma-url-rejected: credentials forbidden');
  }
  if (parsed.port !== '' && parsed.port !== '443') {
    throw new Error('jma-url-rejected: non-443 port forbidden');
  }
  const host = parsed.hostname.toLowerCase();
  if (host.endsWith('.') || isIpLiteralOrInternalHost(host)) {
    throw new Error('jma-url-rejected: private, loopback, metadata, or IP-literal host forbidden');
  }
  if (host !== 'www.jma.go.jp') {
    throw new Error('jma-url-rejected: host not in JMA allowlist (' + host + ')');
  }
  return parsed;
}

// Self-check static JMA URLs on module load.
assertAllowlistedJmaUrl(JMA_TOKYO_FORECAST_URL);
assertAllowlistedJmaUrl(JMA_AMEDAS_LATEST_TIME_URL);
assertAllowlistedJmaUrl(JMA_TOKYO_WARNING_URL);

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function buildJmaAmedasPointUrl(latestTimeText: string, stationId: string = JMA_AMEDAS_TOKYO_STATION_ID): string {
  if (!/^\d{5}$/.test(stationId)) {
    throw new Error('jma-station-id-invalid: expected 5-digit station id');
  }
  const trimmed = latestTimeText.trim();
  const parsedMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedMs)) {
    throw new Error('jma-latest-time-invalid: cannot parse ' + trimmed.slice(0, 48));
  }
  const jst = new Date(parsedMs + 9 * 3600 * 1000);
  const yyyy = String(jst.getUTCFullYear());
  const mm = pad2(jst.getUTCMonth() + 1);
  const dd = pad2(jst.getUTCDate());
  const h3 = pad2(Math.floor(jst.getUTCHours() / 3) * 3);
  const url = `https://www.jma.go.jp/bosai/amedas/data/point/${stationId}/${yyyy}${mm}${dd}_${h3}.json`;
  assertAllowlistedJmaUrl(url);
  return url;
}

function parseJstKeyToIso(key: string): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(key);
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+09:00`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function computeDynamicFreshness(
  observedAtIso: string,
  nowMs: number,
  maxStaleSec: number = DYNAMIC_WEATHER_MAX_STALE_SEC,
): { readonly ageSec: number; readonly isStale: boolean } {
  const obsMs = Date.parse(observedAtIso);
  if (!Number.isFinite(obsMs)) {
    return { ageSec: 0, isStale: true };
  }
  const ageSec = Math.max(0, Math.round((nowMs - obsMs) / 1000));
  const futureSkew = obsMs > nowMs + 60_000;
  return { ageSec, isStale: futureSkew || ageSec > maxStaleSec };
}

export interface NormalizeJmaWeatherInput {
  readonly forecastRaw: unknown;
  readonly amedasPointRaw: unknown;
  readonly warningRaw?: unknown;
  readonly latestTimeText?: string | null;
  readonly fallbackObservedAt?: string;
}

export function normalizeJmaTokyoWeather(input: NormalizeJmaWeatherInput): JmaTokyoWeatherObservation | null {
  let latestEntry: Record<string, unknown> | null = null;
  let amedasObservedIso: string | null = null;
  if (isRecord(input.amedasPointRaw)) {
    const keys = Object.keys(input.amedasPointRaw).filter((k) => /^\d{14}$/.test(k)).sort();
    const lastKey = keys.length > 0 ? keys[keys.length - 1]! : null;
    if (lastKey && isRecord(input.amedasPointRaw[lastKey])) {
      latestEntry = input.amedasPointRaw[lastKey] as Record<string, unknown>;
      amedasObservedIso = parseJstKeyToIso(lastKey);
    }
  }

  let publishingOffice = '気象庁';
  let forecastReportedAt: string | null = null;
  let weatherCode: string | null = null;
  let weatherText: string | null = null;
  let windForecastText: string | null = null;
  let forecastMinMaxTempC: string[] = [];

  if (Array.isArray(input.forecastRaw) && isRecord(input.forecastRaw[0])) {
    const f0 = input.forecastRaw[0] as Record<string, unknown>;
    if (typeof f0.publishingOffice === 'string' && f0.publishingOffice.trim()) {
      publishingOffice = f0.publishingOffice.trim();
    }
    if (typeof f0.reportDatetime === 'string' && Number.isFinite(Date.parse(f0.reportDatetime))) {
      forecastReportedAt = new Date(Date.parse(f0.reportDatetime)).toISOString();
    }
    const ts = Array.isArray(f0.timeSeries) ? f0.timeSeries : [];
    const ts0 = isRecord(ts[0]) ? ts[0] : null;
    const areas0 = ts0 && Array.isArray(ts0.areas) ? ts0.areas : [];
    const tokyoArea = areas0.find((a) => isRecord(a) && isRecord(a.area) && a.area.code === '130010') as Record<string, unknown> | undefined;
    if (tokyoArea) {
      if (Array.isArray(tokyoArea.weatherCodes) && typeof tokyoArea.weatherCodes[0] === 'string') {
        weatherCode = tokyoArea.weatherCodes[0];
      }
      if (Array.isArray(tokyoArea.weathers) && typeof tokyoArea.weathers[0] === 'string') {
        weatherText = tokyoArea.weathers[0].replace(/　+/g, ' ').trim();
      }
      if (Array.isArray(tokyoArea.winds) && typeof tokyoArea.winds[0] === 'string') {
        windForecastText = tokyoArea.winds[0].replace(/　+/g, ' ').trim();
      }
    }
    const ts2 = isRecord(ts[2]) ? ts[2] : null;
    const areas2 = ts2 && Array.isArray(ts2.areas) ? ts2.areas : [];
    const tokyoTemps = areas2.find((a) => isRecord(a) && isRecord(a.area) && a.area.code === '44132') as Record<string, unknown> | undefined;
    if (tokyoTemps && Array.isArray(tokyoTemps.temps)) {
      forecastMinMaxTempC = tokyoTemps.temps.filter((v): v is string => typeof v === 'string' && v.trim() !== '');
    }
  }

  let warningLevel: JmaTokyoWeatherObservation['warningLevel'] = 'none';
  const warningTexts: string[] = [];
  if (isRecord(input.warningRaw) && Array.isArray(input.warningRaw.areaTypes)) {
    const cityType = input.warningRaw.areaTypes.find((at) => {
      if (!isRecord(at) || !Array.isArray(at.areas)) return false;
      return at.areas.some((a) => isRecord(a) && a.code === '1310100');
    }) as Record<string, unknown> | undefined;
    const chiyoda = cityType && Array.isArray(cityType.areas)
      ? cityType.areas.find((a) => isRecord(a) && a.code === '1310100') as Record<string, unknown> | undefined
      : undefined;
    if (chiyoda && Array.isArray(chiyoda.warnings)) {
      for (const w of chiyoda.warnings) {
        if (!isRecord(w)) continue;
        const status = typeof w.status === 'string' ? w.status : '';
        if (status === '解除' || status.includes('なし')) continue;
        const code = typeof w.code === 'string' ? w.code : '';
        if (code) warningTexts.push(status ? `${code}:${status}` : code);
        const codeNum = Number(code);
        if (Number.isInteger(codeNum) && codeNum >= 32) {
          warningLevel = 'emergency';
        } else if (Number.isInteger(codeNum) && codeNum >= 2 && codeNum < 10 && warningLevel !== 'emergency') {
          warningLevel = 'warning';
        } else if (code && warningLevel === 'none') {
          warningLevel = 'advisory';
        }
      }
    }
  }

  const tempC = latestEntry ? extractJmaPairValue(latestEntry.temp) : null;
  const humidityPct = latestEntry ? extractJmaPairValue(latestEntry.humidity) : null;
  const pressureHpa = latestEntry
    ? (extractJmaPairValue(latestEntry.normalPressure) ?? extractJmaPairValue(latestEntry.pressure))
    : null;
  const precipitationMmH = latestEntry ? extractJmaPairValue(latestEntry.precipitation1h) : null;
  const precipitation10mMm = latestEntry ? extractJmaPairValue(latestEntry.precipitation10m) : null;
  const windSpeedMs = latestEntry ? extractJmaPairValue(latestEntry.wind) : null;
  const windDirection16 = latestEntry ? extractJmaPairValue(latestEntry.windDirection) : null;
  const gustMs = latestEntry ? extractJmaPairValue(latestEntry.gust) : null;

  if (tempC === null && weatherText === null && precipitationMmH === null && windSpeedMs === null) {
    return null;
  }

  const latestTimeIso = input.latestTimeText && Number.isFinite(Date.parse(input.latestTimeText.trim()))
    ? new Date(Date.parse(input.latestTimeText.trim())).toISOString()
    : null;
  const observedAt = amedasObservedIso ?? latestTimeIso ?? forecastReportedAt ?? input.fallbackObservedAt ?? new Date(0).toISOString();

  const rainShiftToUndergroundRecommended =
    (precipitationMmH !== null && precipitationMmH >= 0.5)
    || (precipitation10mMm !== null && precipitation10mMm > 0)
    || (tempC !== null && tempC >= 33)
    || warningLevel === 'warning'
    || warningLevel === 'emergency';

  return {
    rid: 'ri.ontology.yataverse.sub-earth.weather-jma-tokyo-44132',
    kotobaType: ':weather/JmaObservation',
    stationId: JMA_AMEDAS_TOKYO_STATION_ID,
    stationNameJa: '東京（千代田区北の丸公園）',
    publishingOffice,
    observedAt,
    forecastReportedAt,
    tempC,
    humidityPct,
    pressureHpa,
    precipitationMmH,
    precipitation10mMm,
    windSpeedMs,
    windDirection16,
    gustMs,
    weatherCode,
    weatherText,
    windForecastText,
    forecastMinMaxTempC,
    warningLevel,
    warningTexts,
    rainShiftToUndergroundRecommended,
    epistemicStatus: 'observed',
    dataOrigin: 'jma-public-bosai-json',
    piiExcluded: true,
    commercialOk: true,
    licenseVerified: true,
    sourceUrl: JMA_TOKYO_FORECAST_URL,
  };
}

// ── Scale Normalization & Unified Frustum Selector (14-band compatible) ──

export type UnifiedNormalizedScaleToken =
  | { readonly kind: 'bridge'; readonly scale: BridgeScaleId }
  | { readonly kind: 'sub-earth'; readonly scale: SubEarthScaleId }
  | { readonly kind: 'macro'; readonly scale: MacroScaleId };

export function normalizeUnifiedSubEarthScaleToken(raw: string | null | undefined): UnifiedNormalizedScaleToken | null {
  if (typeof raw !== 'string') return null;
  const tok = raw.trim().toLowerCase();
  if (!tok) return null;
  if (tok === 'l0.5' || tok === 'orbital-atmosphere' || tok === 'atmosphere' || tok === 'synoptic') {
    return { kind: 'bridge', scale: 'L0.5' };
  }
  if (tok === 'l-0.5' || tok === 'japan' || tok === 'archipelago' || tok === 'national') {
    return { kind: 'bridge', scale: 'L-0.5' };
  }
  if (tok === 'l-1.5' || tok === 'central-tokyo' || tok === 'ward' || tok === 'wards') {
    return { kind: 'bridge', scale: 'L-1.5' };
  }
  if (tok === 'l-2.5' || tok === 'underground' || tok === 'block-underground' || tok === 'yaechika') {
    return { kind: 'bridge', scale: 'L-2.5' };
  }
  return normalizeSubEarthScaleToken(raw);
}

export interface SelectUnifiedSubEarthTilesOptions {
  readonly scale?: string | null;
  readonly bbox?: SubEarthBbox | null;
  readonly includeSemantic?: boolean;
}

export function selectUnifiedSubEarthTilesForFrustum(
  tiles: readonly UnifiedSubEarthTileEntry[],
  opts: SelectUnifiedSubEarthTilesOptions = {},
): readonly UnifiedSubEarthTileEntry[] {
  let requestedScale: UnifiedNormalizedScaleToken | null = null;
  if (opts.scale !== undefined && opts.scale !== null && opts.scale.trim() !== '') {
    requestedScale = normalizeUnifiedSubEarthScaleToken(opts.scale);
    if (!requestedScale) {
      throw new Error('invalid-sub-earth-scale: ' + opts.scale);
    }
    if (requestedScale.kind === 'macro') {
      return [];
    }
  }

  const queryBbox = opts.bbox ? validateBbox(opts.bbox, { allowDegenerate: true }) : null;
  const includeSemantic = opts.includeSemantic;

  return tiles.filter((tile) => {
    if (queryBbox && !bboxesIntersect(tile.bbox, queryBbox)) {
      return false;
    }
    if (requestedScale && (requestedScale.kind === 'bridge' || requestedScale.kind === 'sub-earth')) {
      if (tile.scaleId === requestedScale.scale) return true;
      if (includeSemantic === true && tile.scaleId === 'L-4') return true;
      return false;
    }
    if (includeSemantic === false && tile.scaleId === 'L-4') {
      return false;
    }
    return true;
  });
}

// ── Manifest & 2-Pin Validators ──

function validateCommonPinFields(entry: Record<string, unknown>, label: string, maxGzBytes: number): void {
  const cid = entry.cid;
  if (typeof cid !== 'string' || !RAW_CID_RE.test(cid)) {
    throw new Error('seamless-manifest-invalid: invalid raw CIDv1 for ' + label);
  }
  const url = entry.url;
  if (
    typeof url !== 'string'
    || /https?:/i.test(url)
    || url.includes('//')
    || url.includes('..')
    || url.includes('?')
    || url.includes('#')
    || url !== '/ipfs/' + cid
  ) {
    throw new Error('seamless-manifest-invalid: url must equal /ipfs/<cid> for ' + label);
  }
  if (entry.encoding !== 'gzip' || entry.mediaType !== 'application/json') {
    throw new Error('seamless-manifest-invalid: expected gzipped json for ' + label);
  }
  if (!isPositiveSafeInt(entry.compressedBytes) || entry.compressedBytes >= maxGzBytes) {
    throw new Error(`seamless-manifest-invalid: compressedBytes must be in (0, ${maxGzBytes}) for ${label}`);
  }
  if (!isPositiveSafeInt(entry.rawBytes)) {
    throw new Error('seamless-manifest-invalid: invalid rawBytes for ' + label);
  }
  if (typeof entry.compressedSha256 !== 'string' || !SHA256_HEX_RE.test(entry.compressedSha256)) {
    throw new Error('seamless-manifest-invalid: invalid compressedSha256 for ' + label);
  }
  if (typeof entry.rawSha256 !== 'string' || !SHA256_HEX_RE.test(entry.rawSha256)) {
    throw new Error('seamless-manifest-invalid: invalid rawSha256 for ' + label);
  }
  if (
    entry.payloadRetentionMode !== 'commercial-ok-body'
    || entry.commercialOk !== true
    || entry.licenseVerified !== true
    || entry.piiExcluded !== true
    || entry.r2Used !== false
    || entry.b2BackedOnly !== true
  ) {
    throw new Error('seamless-manifest-invalid: license/storage/privacy flags violated for ' + label);
  }
}

export function validateSeamlessMobilityManifest(manifest: unknown): SeamlessMobilityManifest {
  if (!isRecord(manifest)) throw new Error('seamless-manifest-invalid: expected object');
  if (manifest.schemaVersion !== SEAMLESS_BRIDGE_MANIFEST_SCHEMA) {
    throw new Error('seamless-manifest-invalid: unexpected schemaVersion ' + String(manifest.schemaVersion));
  }
  if (manifest.storagePlane !== 'yataverse-ipfs-b2') {
    throw new Error('seamless-manifest-invalid: storagePlane must be yataverse-ipfs-b2');
  }
  if (
    manifest.payloadRetentionMode !== 'commercial-ok-body'
    || manifest.commercialOk !== true
    || manifest.licenseVerified !== true
    || manifest.piiExcluded !== true
    || manifest.r2Used !== false
    || manifest.b2BackedOnly !== true
  ) {
    throw new Error('seamless-manifest-invalid: top-level storage/license/privacy invariants violated');
  }
  if (!Array.isArray(manifest.externalTileHostsAllowed) || manifest.externalTileHostsAllowed.length !== 0) {
    throw new Error('seamless-manifest-invalid: externalTileHostsAllowed must be empty');
  }
  if (!Array.isArray(manifest.externalBrowserHostsRequired) || manifest.externalBrowserHostsRequired.length !== 0) {
    throw new Error('seamless-manifest-invalid: externalBrowserHostsRequired must be empty');
  }
  if (manifest.runtimeExternalRequestsAllowed !== false) {
    throw new Error('seamless-manifest-invalid: runtimeExternalRequestsAllowed must be false');
  }
  if (
    !Array.isArray(manifest.allowedLiveWeatherHosts)
    || manifest.allowedLiveWeatherHosts.length !== 1
    || manifest.allowedLiveWeatherHosts[0] !== 'www.jma.go.jp'
  ) {
    throw new Error('seamless-manifest-invalid: allowedLiveWeatherHosts must be [www.jma.go.jp]');
  }
  if (!Array.isArray(manifest.bridgeTiles) || manifest.bridgeTiles.length !== 4) {
    throw new Error('seamless-manifest-invalid: bridgeTiles must contain exactly 4 tiles');
  }
  const seenIds = new Set<string>();
  const seenScales = new Set<string>();
  for (const tile of manifest.bridgeTiles) {
    if (!isRecord(tile)) throw new Error('seamless-manifest-invalid: bridge tile must be object');
    const id = tile.id;
    const scaleId = tile.scaleId;
    if (typeof id !== 'string' || !VALID_BRIDGE_IDS.has(id) || seenIds.has(id)) {
      throw new Error('seamless-manifest-invalid: invalid or duplicate bridge tile id ' + String(id));
    }
    if (typeof scaleId !== 'string' || !VALID_BRIDGE_SCALES.has(scaleId) || seenScales.has(scaleId)) {
      throw new Error('seamless-manifest-invalid: invalid or duplicate bridge scaleId ' + String(scaleId));
    }
    seenIds.add(id);
    seenScales.add(scaleId);
    if (tile.tileKind !== 'geometry-3d') {
      throw new Error('seamless-manifest-invalid: bridge tileKind must be geometry-3d for ' + id);
    }
    if (!isPositiveSafeInt(tile.h3Resolution) || tile.h3Resolution > 15) {
      throw new Error('seamless-manifest-invalid: invalid h3Resolution for ' + id);
    }
    if (typeof tile.h3Index !== 'string' || !H3_INDEX_RE.test(tile.h3Index)) {
      throw new Error('seamless-manifest-invalid: invalid h3Index for ' + id);
    }
    validateBbox(tile.bbox, { allowDegenerate: false });
    validateCommonPinFields(tile, id, MAX_BRIDGE_TILE_GZIP_BYTES);
    if (!isPositiveSafeInt(tile.featureCount)) {
      throw new Error('seamless-manifest-invalid: invalid featureCount for ' + id);
    }
    if (typeof tile.linkCount !== 'number' || !Number.isInteger(tile.linkCount) || tile.linkCount < 0) {
      throw new Error('seamless-manifest-invalid: invalid linkCount for ' + id);
    }
  }
  if (!isRecord(manifest.dynamicSnapshot)) {
    throw new Error('seamless-manifest-invalid: dynamicSnapshot required');
  }
  const ds = manifest.dynamicSnapshot;
  if (ds.id !== 'tokyo-dynamic-mobility-snapshot' || ds.schema !== DYNAMIC_URBAN_SNAPSHOT_SCHEMA) {
    throw new Error('seamless-manifest-invalid: dynamicSnapshot id/schema mismatch');
  }
  if (
    ds.kAnonymityMin !== HUMAN_FLOW_K_ANONYMITY_MIN
    || ds.individualTrackingForbidden !== true
    || ds.containsPrivatePlatePii !== false
  ) {
    throw new Error('seamless-manifest-invalid: dynamicSnapshot privacy gates violated');
  }
  validateCommonPinFields(ds, 'tokyo-dynamic-mobility-snapshot', MAX_DYNAMIC_SNAPSHOT_GZIP_BYTES);
  return manifest as unknown as SeamlessMobilityManifest;
}

export function verifySeamlessTileTwoPin(
  compressedBytes: Uint8Array,
  rawBytes: Uint8Array,
  expected: {
    readonly compressedBytes: number;
    readonly compressedSha256: string;
    readonly rawBytes: number;
    readonly rawSha256: string;
  },
  actualCompressedSha256Hex: string,
  actualRawSha256Hex: string,
): { readonly ok: true } {
  if (compressedBytes.byteLength !== expected.compressedBytes) {
    throw new Error(
      'seamless-compressed-length-mismatch: expected ' + expected.compressedBytes + ', got ' + compressedBytes.byteLength,
    );
  }
  if (!SHA256_HEX_RE.test(expected.compressedSha256) || actualCompressedSha256Hex.toLowerCase() !== expected.compressedSha256) {
    throw new Error(
      'seamless-compressed-sha256-mismatch: expected ' + expected.compressedSha256 + ', got ' + actualCompressedSha256Hex,
    );
  }
  if (rawBytes.byteLength !== expected.rawBytes) {
    throw new Error(
      'seamless-raw-length-mismatch: expected ' + expected.rawBytes + ', got ' + rawBytes.byteLength,
    );
  }
  if (!SHA256_HEX_RE.test(expected.rawSha256) || actualRawSha256Hex.toLowerCase() !== expected.rawSha256) {
    throw new Error(
      'seamless-raw-sha256-mismatch: expected ' + expected.rawSha256 + ', got ' + actualRawSha256Hex,
    );
  }
  return { ok: true };
}

// ── Human Flow Privacy Gate (k >= 15) ──

export function validateHumanFlowMeshCell(cell: HumanFlowMeshCell): void {
  if (!cell || typeof cell !== 'object') {
    throw new Error('human-flow-invalid: expected object');
  }
  if (cell.individualTrackingForbidden !== true) {
    throw new Error('human-flow-privacy-violation: individualTrackingForbidden must be true for ' + cell.rid);
  }
  if (cell.piiExcluded !== true) {
    throw new Error('human-flow-privacy-violation: piiExcluded must be true for ' + cell.rid);
  }
  if (!Number.isInteger(cell.kAnonymityMin) || cell.kAnonymityMin < HUMAN_FLOW_K_ANONYMITY_MIN) {
    throw new Error('human-flow-privacy-violation: kAnonymityMin must be >= 15 for ' + cell.rid);
  }
  if (!Number.isInteger(cell.aggregateCount) || cell.aggregateCount < 0) {
    throw new Error('human-flow-privacy-violation: aggregateCount must be non-negative integer for ' + cell.rid);
  }
  if (cell.aggregateCount > 0 && cell.aggregateCount < cell.kAnonymityMin) {
    throw new Error(`human-flow-k-anonymity-violation: non-zero cell ${cell.rid} has aggregateCount=${cell.aggregateCount} < ${cell.kAnonymityMin}`);
  }
  if (cell.aggregateCount === 0 && cell.suppressed !== true) {
    throw new Error('human-flow-privacy-violation: zero cell must be marked suppressed=true for ' + cell.rid);
  }
  const serialized = JSON.stringify(cell);
  if (INDIVIDUAL_TRACKING_RE.test(serialized)) {
    throw new Error('human-flow-privacy-violation: individual tracking token found in ' + cell.rid);
  }
}

export function validateHumanFlowCollection(cells: readonly HumanFlowMeshCell[]): void {
  if (!Array.isArray(cells) || cells.length === 0) {
    throw new Error('human-flow-invalid: expected non-empty array');
  }
  for (const cell of cells) {
    validateHumanFlowMeshCell(cell);
  }
}

// ── Vehicle Privacy & Epistemic Gate ──

export function validateDynamicVehicleRecord(vehicle: DynamicVehicleRecord): void {
  if (!vehicle || typeof vehicle !== 'object') {
    throw new Error('vehicle-invalid: expected object');
  }
  if (vehicle.piiPlateRedacted !== true || vehicle.containsPrivatePlatePii !== false || vehicle.piiExcluded !== true) {
    throw new Error('vehicle-pii-violation: private license plate PII guard failed for ' + vehicle.rid);
  }
  const rawText = JSON.stringify(vehicle);
  if (JP_LICENSE_PLATE_RE.test(rawText) || RAW_PLATE_FIELD_RE.test(rawText)) {
    throw new Error('vehicle-pii-violation: raw license plate token detected in ' + vehicle.rid);
  }
  const isCv = vehicle.kotobaType === ':keshiki/DetectedVehicleHypothesis' || vehicle.detectedByCv === true;
  if (isCv) {
    if (vehicle.epistemicStatus !== 'hypothesis') {
      throw new Error('vehicle-epistemic-violation: CV vehicle cannot be promoted to observed: ' + vehicle.rid);
    }
    if (
      vehicle.observedPromotionForbidden !== true
      || vehicle.proposalOnly !== true
      || vehicle.grantsAuthority !== false
      || vehicle.dataEqualsAuthority !== false
      || vehicle.verdictProhibited !== true
    ) {
      throw new Error('vehicle-epistemic-violation: hypothesis guardrails incomplete for ' + vehicle.rid);
    }
    if (!Array.isArray(vehicle.falsifiers) || vehicle.falsifiers.length === 0 || vehicle.falsifiers.some((f) => typeof f !== 'string' || f.trim().length === 0)) {
      throw new Error('vehicle-epistemic-violation: CV hypothesis requires non-empty falsifiers for ' + vehicle.rid);
    }
    if (typeof vehicle.promptSha256 !== 'string' || !SHA256_HEX_RE.test(vehicle.promptSha256)) {
      throw new Error('vehicle-epistemic-violation: CV hypothesis requires valid promptSha256 for ' + vehicle.rid);
    }
  }
}

export function validateDynamicMobilityGraphNode(node: DynamicMobilityGraphNode): void {
  if (!node || typeof node !== 'object') {
    throw new Error('dynamic-node-invalid: expected object');
  }
  if (!VALID_DYNAMIC_DOMAINS.has(node.domain)) {
    throw new Error('dynamic-node-invalid: unknown domain ' + String(node.domain));
  }
  if (node.piiExcluded !== true) {
    throw new Error('dynamic-node-pii-violation: piiExcluded must be true for ' + node.rid);
  }
  const text = node.labelJa + ' ' + node.labelEn + ' ' + node.summary;
  if (JP_LICENSE_PLATE_RE.test(text) || INDIVIDUAL_TRACKING_RE.test(text)) {
    throw new Error('dynamic-node-pii-violation: forbidden PII or plate pattern in ' + node.rid);
  }
  if (node.corporateNumber !== undefined && !isValidNtaCorporateNumber(node.corporateNumber)) {
    throw new Error('dynamic-node-invalid-jcn: invalid NTA corporate number for ' + node.rid);
  }
  const isCv = node.kotobaType === ':keshiki/DetectedVehicleHypothesis' || node.detectedFromStreetView === true;
  if (isCv && node.epistemicStatus !== 'hypothesis') {
    throw new Error('dynamic-node-epistemic-violation: CV detection cannot be observed: ' + node.rid);
  }
  if (node.epistemicStatus === 'hypothesis') {
    if (
      node.observedPromotionForbidden !== true
      || node.proposalOnly !== true
      || node.grantsAuthority !== false
      || node.dataEqualsAuthority !== false
      || node.verdictProhibited !== true
    ) {
      throw new Error('dynamic-node-epistemic-violation: hypothesis guardrails incomplete for ' + node.rid);
    }
    if (!Array.isArray(node.falsifiers) || node.falsifiers.length === 0 || node.falsifiers.some((f) => typeof f !== 'string' || f.trim().length === 0)) {
      throw new Error('dynamic-node-epistemic-violation: hypothesis requires non-empty falsifiers for ' + node.rid);
    }
    if (node.promptSha256 !== undefined && node.promptSha256 !== null && !SHA256_HEX_RE.test(node.promptSha256)) {
      throw new Error('dynamic-node-epistemic-violation: invalid promptSha256 for ' + node.rid);
    }
  }
}

// ── Unified 7-Hop Graph Merger & Traversal ──

export function mergeSubEarthSemanticGraphs(
  baseGraph: SubEarthSemanticGraphPayload | null,
  dynamicGraph: DynamicMobilityGraphPayload | null,
): UnifiedSubEarthGraph {
  const nodeMap = new Map<string, SubEarthGraphNode | DynamicMobilityGraphNode>();
  if (baseGraph) {
    for (const n of baseGraph.nodes) {
      nodeMap.set(n.rid, n);
    }
  }
  if (dynamicGraph) {
    for (const n of dynamicGraph.nodes) {
      if (!nodeMap.has(n.rid)) {
        nodeMap.set(n.rid, n);
      }
    }
  }
  const edgeMap = new Map<string, SubEarthGraphEdge | DynamicMobilityGraphEdge>();
  if (baseGraph) {
    for (const e of baseGraph.edges) {
      edgeMap.set(`base:${e.id}:${e.fromRid}:${e.toRid}`, e);
    }
  }
  if (dynamicGraph) {
    for (const e of dynamicGraph.edges) {
      const key = `${e.fromRid}|${e.toRid}|${e.linkType}`;
      let duplicate = false;
      for (const existing of edgeMap.values()) {
        if (`${existing.fromRid}|${existing.toRid}|${existing.linkType}` === key) {
          duplicate = true;
          break;
        }
      }
      if (!duplicate) {
        edgeMap.set(`dyn:${e.id}:${e.fromRid}:${e.toRid}`, e);
      }
    }
  }
  return {
    nodes: [...nodeMap.values()],
    edges: [...edgeMap.values()],
  };
}

export function traverseUnifiedSubEarthOntology(
  graph: UnifiedSubEarthGraph,
  rootRid: string,
  maxHops = 7,
): UnifiedTraversalResult | null {
  const hops = Math.min(7, Math.max(1, Math.trunc(maxHops)));
  const nodeByRid = new Map<string, SubEarthGraphNode | DynamicMobilityGraphNode>();
  for (const node of graph.nodes) {
    nodeByRid.set(node.rid, node);
  }
  const root = nodeByRid.get(rootRid);
  if (!root) return null;

  type AdjEntry = {
    readonly neighborRid: string;
    readonly direction: 'outbound' | 'inbound';
    readonly edge: SubEarthGraphEdge | DynamicMobilityGraphEdge;
  };
  const adj = new Map<string, AdjEntry[]>();
  for (const edge of graph.edges) {
    if (!nodeByRid.has(edge.fromRid) || !nodeByRid.has(edge.toRid)) continue;
    let outList = adj.get(edge.fromRid);
    if (!outList) { outList = []; adj.set(edge.fromRid, outList); }
    outList.push({ neighborRid: edge.toRid, direction: 'outbound', edge });

    let inList = adj.get(edge.toRid);
    if (!inList) { inList = []; adj.set(edge.toRid, inList); }
    inList.push({ neighborRid: edge.fromRid, direction: 'inbound', edge });
  }
  for (const list of adj.values()) {
    list.sort((a, b) => a.edge.id.localeCompare(b.edge.id));
  }

  const visitedHop = new Map<string, number>([[rootRid, 0]]);
  const queue: string[] = [rootRid];
  const visitedNodes: UnifiedVisitedNode[] = [{ hop: 0, node: root }];
  const seenEdgeIds = new Set<string>();
  const traversedEdges: UnifiedTraversedEdge[] = [];

  for (let q = 0; q < queue.length; q += 1) {
    const currentRid = queue[q]!;
    const currentHop = visitedHop.get(currentRid)!;
    if (currentHop >= hops) continue;
    const neighbors = adj.get(currentRid) ?? [];
    for (const item of neighbors) {
      const nextHop = currentHop + 1;
      const edgeKey = `${item.edge.id}|${item.edge.fromRid}|${item.edge.toRid}`;
      if (!seenEdgeIds.has(edgeKey)) {
        seenEdgeIds.add(edgeKey);
        traversedEdges.push({ hop: nextHop, direction: item.direction, edge: item.edge });
      }
      if (!visitedHop.has(item.neighborRid)) {
        visitedHop.set(item.neighborRid, nextHop);
        visitedNodes.push({ hop: nextHop, node: nodeByRid.get(item.neighborRid)! });
        queue.push(item.neighborRid);
      }
    }
  }

  const domainSet = new Set<DynamicMobilityGraphDomain>();
  let observedCount = 0;
  let hypothesisCount = 0;
  const governingStatutes: (SubEarthGraphNode | DynamicMobilityGraphNode)[] = [];
  for (const entry of visitedNodes) {
    domainSet.add(entry.node.domain as DynamicMobilityGraphDomain);
    if (entry.node.epistemicStatus === 'observed') observedCount += 1;
    else hypothesisCount += 1;
    if (entry.node.domain === 'legal-statute') {
      governingStatutes.push(entry.node);
    }
  }
  governingStatutes.sort((a, b) => a.rid.localeCompare(b.rid));
  const domainsReached = DYNAMIC_MOBILITY_GRAPH_DOMAINS.filter((d) => domainSet.has(d));

  return {
    root,
    maxHops: hops,
    visitedNodes,
    traversedEdges,
    domainsReached,
    observedCount,
    hypothesisCount,
    governingStatutes,
    wikiUrl: root.wikiPath ?? null,
  };
}

// ── Featured Wiki Anchors & Cross-Domain Links (AWAI-5044) ──

export const SEAMLESS_MOBILITY_WIKI_FEATURED_ANCHORS: readonly SeamlessMobilityWikiAnchor[] = Object.freeze([
  Object.freeze({
    objectType: 'JmaObservation',
    kotobaType: ':weather/JmaObservation',
    primaryKey: 'jma-tokyo-44132',
    semanticRid: 'ri.ontology.yataverse.sub-earth.weather-jma-tokyo-44132',
    title: '東京気象観測 AMeDAS 44132（気象庁・北の丸公園）',
    summary: 'Edge-collected Japan Meteorological Agency (気象庁) live Tokyo weather observation via strict www.jma.go.jp HTTPS allowlist with stateless 300s cache and 2-pin /ipfs fallback. Triggers rain/heat shift guidance toward Yaechika and Marunouchi underground passages.',
    status: 'observed',
    properties: Object.freeze([
      { name: 'kotobaType', value: ':weather/JmaObservation' },
      { name: 'semanticRid', value: 'ri.ontology.yataverse.sub-earth.weather-jma-tokyo-44132' },
      { name: 'stationId', value: '44132' },
      { name: 'forecastAreaCode', value: '130000' },
      { name: 'allowedHost', value: 'www.jma.go.jp' },
      { name: 'externalBrowserHostsRequired', value: '[]' },
    ]),
  }),
  Object.freeze({
    objectType: 'PedestrianMeshDensity',
    kotobaType: ':flow/PedestrianMeshDensity',
    primaryKey: 'marunouchi-yaesu-mesh',
    semanticRid: 'ri.ontology.yataverse.sub-earth.flow-mesh-marunouchi',
    title: '丸の内・八重洲 250m 人流メッシュ（k>=15 匿名化集計）',
    summary: 'Anonymized 250m urban pedestrian mesh covering Marunouchi, Otemachi, Yaesu, Nihonbashi, Ginza, and Hibiya (mlit-stat-baseline). Strictly enforces kAnonymityMin=15 and individualTrackingForbidden=true with zero personal identifiers.',
    status: 'observed',
    properties: Object.freeze([
      { name: 'kotobaType', value: ':flow/PedestrianMeshDensity' },
      { name: 'semanticRid', value: 'ri.ontology.yataverse.sub-earth.flow-mesh-marunouchi' },
      { name: 'meshSizeMeters', value: '250' },
      { name: 'kAnonymityMin', value: '15' },
      { name: 'individualTrackingForbidden', value: 'true' },
      { name: 'dataOrigin', value: 'mlit-stat-baseline' },
    ]),
  }),
  Object.freeze({
    objectType: 'UndergroundPassage',
    kotobaType: ':geo/UndergroundPassage',
    primaryKey: 'yaechika-underground',
    semanticRid: 'ri.ontology.yataverse.sub-earth.ug-yaechika',
    title: '八重洲地下街（ヤエチカ）・東京駅地下連絡通路網',
    summary: 'L-2.5 underground pedestrian network (Yaechika, Marunouchi Central Underground, Gyoko Underground Gallery, Otemachi Underground Passage, Gransta Tokyo) absorbing surface pedestrian flow during rain, strong wind, or heat events.',
    status: 'observed',
    properties: Object.freeze([
      { name: 'kotobaType', value: ':geo/UndergroundPassage' },
      { name: 'semanticRid', value: 'ri.ontology.yataverse.sub-earth.ug-yaechika' },
      { name: 'scaleBand', value: 'L-2.5' },
      { name: 'weatherShelterCapable', value: 'true' },
      { name: 'coordinates', value: '35.6806, 139.7704' },
    ]),
  }),
  Object.freeze({
    objectType: 'TransitVehicle',
    kotobaType: ':mobility/TransitVehicle',
    primaryKey: 'toei-bus-to05-hino-hev',
    semanticRid: 'ri.ontology.yataverse.sub-earth.vehicle-toei-bus-to05',
    title: '都営バス 都05-1 系統 / 日野ブルーリボンハイブリッド（2SG-HL2ANBP）',
    summary: 'Public transit bus operating the Tokyo Station Marunouchi South Exit corridor (piiPlateRedacted=true, containsPrivatePlatePii=false). Traverses 7 hops to VehicleModel (2SG-HL2ANBP), MLIT RecallNotice, UNSPSC v26 parts, Hino/Denso/Bridgestone NTA-verified corporates, and Road Transport Vehicle Act Art. 63-2.',
    status: 'observed',
    properties: Object.freeze([
      { name: 'kotobaType', value: ':mobility/TransitVehicle' },
      { name: 'semanticRid', value: 'ri.ontology.yataverse.sub-earth.vehicle-toei-bus-to05' },
      { name: 'modelCode', value: '2SG-HL2ANBP' },
      { name: 'oemCorporateNumber', value: '8013401000626' },
      { name: 'piiPlateRedacted', value: 'true' },
      { name: 'containsPrivatePlatePii', value: 'false' },
    ]),
  }),
  Object.freeze({
    objectType: 'StatuteArticle',
    kotobaType: ':legal/StatuteArticle',
    primaryKey: 'vehicle-restriction-order-art3',
    semanticRid: 'ri.ontology.yataverse.sub-earth.statute-vcl-art3',
    title: '車両制限令 第3条（車両の幅・重量・高さの最高限度）',
    summary: 'e-Gov verified LawId 336CO0000000265 (昭和三十六年政令第二百六十五号). Sets general roadway limits (width 2.5m, gross weight 20t, height 3.8m, length 12m) linking RoadLinkTelemetry corridors, heavy dump trucks, and transit buses.',
    status: 'observed',
    properties: Object.freeze([
      { name: 'kotobaType', value: ':legal/StatuteArticle' },
      { name: 'semanticRid', value: 'ri.ontology.yataverse.sub-earth.statute-vcl-art3' },
      { name: 'lawId', value: '336CO0000000265' },
      { name: 'lawNumber', value: '昭和三十六年政令第二百六十五号' },
      { name: 'articleRef', value: '第3条' },
    ]),
  }),
  Object.freeze({
    objectType: 'RecallNotice',
    kotobaType: ':vehicle/RecallNotice',
    primaryKey: 'mlit-recall-rvva-art63-2',
    semanticRid: 'ri.ontology.yataverse.sub-earth.recall-hino-brake-ref',
    title: '国交省リコール制度・道路運送車両法 第63条の2（改善措置届出）',
    summary: 'Public MLIT recall system metadata reference anchored in Road Transport Vehicle Act Art. 63-2 (e-Gov LawId 326AC0000000185, 昭和二十六年法律第百八十五号). Links OEMs, UNSPSC safety parts (brake/battery/ECU), and operating fleet models.',
    status: 'observed',
    properties: Object.freeze([
      { name: 'kotobaType', value: ':vehicle/RecallNotice' },
      { name: 'semanticRid', value: 'ri.ontology.yataverse.sub-earth.recall-hino-brake-ref' },
      { name: 'lawId', value: '326AC0000000185' },
      { name: 'lawNumber', value: '昭和二十六年法律第百八十五号' },
      { name: 'articleRef', value: '第63条の2' },
      { name: 'dataOrigin', value: 'mlit-recall-public-ref' },
    ]),
  }),
]);

export const SEAMLESS_MOBILITY_WIKI_ANCHOR_LINKS: readonly SeamlessMobilityWikiAnchorLink[] = Object.freeze([
  Object.freeze({
    fromType: 'JmaObservation',
    fromPk: 'jma-tokyo-44132',
    toDomain: 'tokyo-dynamic-mobility',
    toType: 'UndergroundPassage',
    toPk: 'yaechika-underground',
    toTitle: '八重洲地下街（ヤエチカ）・東京駅地下連絡通路網',
    linkType: 'weather-shifts-flow-to',
    relationKind: 'rain-heat-shelter-route',
    crossDomain: false,
    evidenceStatus: 'observed',
  }),
  Object.freeze({
    fromType: 'JmaObservation',
    fromPk: 'jma-tokyo-44132',
    toDomain: 'tokyo-dynamic-mobility',
    toType: 'PedestrianMeshDensity',
    toPk: 'marunouchi-yaesu-mesh',
    toTitle: '丸の内・八重洲 250m 人流メッシュ（k>=15 匿名化集計）',
    linkType: 'weather-affects-mesh',
    relationKind: 'affects-pedestrian-flow',
    crossDomain: false,
    evidenceStatus: 'observed',
  }),
  Object.freeze({
    fromType: 'PedestrianMeshDensity',
    fromPk: 'marunouchi-yaesu-mesh',
    toDomain: 'tokyo-dynamic-mobility',
    toType: 'UndergroundPassage',
    toPk: 'yaechika-underground',
    toTitle: '八重洲地下街（ヤエチカ）・東京駅地下連絡通路網',
    linkType: 'mesh-connected-to-underground',
    relationKind: 'weather-adaptive-corridor',
    crossDomain: false,
    evidenceStatus: 'observed',
  }),
  Object.freeze({
    fromType: 'TransitVehicle',
    fromPk: 'toei-bus-to05-hino-hev',
    toDomain: 'tokyo-dynamic-mobility',
    toType: 'RecallNotice',
    toPk: 'mlit-recall-rvva-art63-2',
    toTitle: '国交省リコール制度・道路運送車両法 第63条の2',
    linkType: 'vehicle-subject-to-recall-regime',
    relationKind: 'recall-check-ref',
    crossDomain: false,
    evidenceStatus: 'observed',
  }),
  Object.freeze({
    fromType: 'TransitVehicle',
    fromPk: 'toei-bus-to05-hino-hev',
    toDomain: 'tokyo-dynamic-mobility',
    toType: 'StatuteArticle',
    toPk: 'vehicle-restriction-order-art3',
    toTitle: '車両制限令 第3条（車両の幅・重量・高さの最高限度）',
    linkType: 'vehicle-restricted-by',
    relationKind: 'dimension-weight-limit',
    crossDomain: false,
    evidenceStatus: 'observed',
  }),
  Object.freeze({
    fromType: 'TransitVehicle',
    fromPk: 'toei-bus-to05-hino-hev',
    toDomain: 'corporate',
    toType: 'CorporateEntity',
    toPk: 'corporateentity-root',
    toTitle: 'CorporateEntity (hojin-chishiki schema)',
    linkType: 'vehicle-oem-in-corporate',
    relationKind: 'manufactured-by',
    crossDomain: true,
    evidenceStatus: 'schema-bridge',
  }),
  Object.freeze({
    fromType: 'UndergroundPassage',
    fromPk: 'yaechika-underground',
    toDomain: 'tokyo-station-twin',
    toType: 'Building',
    toPk: 'tokyo-station-marunouchi',
    toTitle: '東京駅丸の内駅舎 (Tokyo Station Marunouchi Building)',
    linkType: 'underground-connects-station',
    relationKind: 'subsurface-link',
    crossDomain: true,
    evidenceStatus: 'observed',
  }),
  Object.freeze({
    fromType: 'StatuteArticle',
    fromPk: 'vehicle-restriction-order-art3',
    toDomain: 'legal',
    toType: 'Statute',
    toPk: 'statute-root',
    toTitle: 'Statute (horei-shihou schema)',
    linkType: 'mobility-statute-in-legal',
    relationKind: 'article-of',
    crossDomain: true,
    evidenceStatus: 'schema-bridge',
  }),
  Object.freeze({
    fromType: 'RecallNotice',
    fromPk: 'mlit-recall-rvva-art63-2',
    toDomain: 'legal',
    toType: 'Statute',
    toPk: 'statute-root',
    toTitle: 'Statute (horei-shihou schema)',
    linkType: 'recall-grounded-in-legal',
    relationKind: 'statutory-basis',
    crossDomain: true,
    evidenceStatus: 'schema-bridge',
  }),
]);
