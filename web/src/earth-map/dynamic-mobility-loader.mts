// AWAI-5045: Strict scale-gated lazy browser loader for Phase 5B seamless bridge tiles
// (L0.5, L-0.5, L-1.5, L-2.5), Phase 4A Tokyo Station tiles (L-1, L-2, L-3), and
// same-origin live JMA + dynamic urban/mobility snapshot (/ontology/v1/sub-earth/dynamic-snapshot).
// Zero node:* imports, zero DOM globals, zero external browser hosts, fail-closed 2-pin SHA-256.
import {
  SEAMLESS_MOBILITY_MANIFEST,
  UNIFIED_SUB_EARTH_TILES,
} from '../../../ontology/sub-earth/seamless-mobility-manifest.mts';
import {
  HUMAN_FLOW_K_ANONYMITY_MIN,
  validateDynamicMobilityGraphNode,
  validateDynamicVehicleRecord,
  validateHumanFlowCollection,
  verifySeamlessTileTwoPin,
  type DynamicMobilityGraphEdge,
  type DynamicMobilityGraphNode,
  type DynamicMobilityGraphPayload,
  type DynamicVehicleRecord,
  type HumanFlowMeshCell,
  type JmaTokyoWeatherObservation,
  type RoadLinkTelemetry,
  type StationRidershipFlow,
  type UndergroundPassageRecord,
  type UnifiedSubEarthTileEntry,
  type UrbanEventRecord,
  type VehicleModelRecord,
  type VehiclePartComponentRecord,
  type VehicleRecallNoticeRecord,
} from '../../../ontology/sub-earth/seamless-mobility-ontology.mts';
import { resolveSameOriginSubEarthTileUrl } from '../../../ontology/sub-earth/tokyo-station-ontology.mts';
import type { SeamlessScaleBandId } from './seamless-scale-controller.mts';
import type {
  SubEarthL1CityPayload,
  SubEarthL2BuildingsPayload,
  SubEarthL3StreetPayload,
  SubEarthLoaderIoOptions,
} from './sub-earth-loader.mts';
import { isPrivateOrLoopbackHost } from '../../../src/private-host.mts';

export interface BridgeOrbitalShell {
  readonly rid: string;
  readonly nameJa: string;
  readonly nameEn: string;
  readonly band: string;
  readonly altitudeKm: number;
  readonly inclinationDeg: number;
  readonly noradRef?: string;
  readonly centralLonDeg?: number;
  readonly subLonDeg?: number;
}

export interface BridgeGeoLine {
  readonly rid: string;
  readonly nameJa: string;
  readonly nameEn: string;
  readonly season?: string;
  readonly operatorRid?: string;
  readonly coords: ReadonlyArray<readonly [number, number]>;
}

export interface BridgeL05OrbitalPayload {
  readonly schema: 'yataverse.sub-earth-bridge.l05-orbital-atmosphere/v1';
  readonly tileId: 'bridge-l05-orbital-atmosphere';
  readonly scaleId: 'L0.5';
  readonly orbitalShells: readonly BridgeOrbitalShell[];
  readonly synopticFrontZones: readonly BridgeGeoLine[];
  readonly typhoonCorridors: readonly BridgeGeoLine[];
}

export interface BridgeJapanAnchor {
  readonly rid: string;
  readonly nameJa: string;
  readonly nameEn: string;
  readonly region: string;
  readonly lat: number;
  readonly lon: number;
  readonly isHub: boolean;
}

export interface BridgeRegionCorridor {
  readonly rid: string;
  readonly nameJa: string;
  readonly nameEn: string;
  readonly bbox: readonly [number, number, number, number];
}

export interface BridgeLMinus05JapanPayload {
  readonly schema: 'yataverse.sub-earth-bridge.l-05-japan-archipelago/v1';
  readonly tileId: 'bridge-l-05-japan-archipelago';
  readonly scaleId: 'L-0.5';
  readonly regionalAnchors: readonly BridgeJapanAnchor[];
  readonly shinkansenTrunks: readonly BridgeGeoLine[];
  readonly expressways: readonly BridgeGeoLine[];
  readonly regionCorridors: readonly BridgeRegionCorridor[];
}

export interface BridgeWardEntry {
  readonly rid: string;
  readonly code: string;
  readonly nameJa: string;
  readonly nameEn: string;
  readonly center: readonly [number, number];
}

export interface BridgeEventVenue {
  readonly rid: string;
  readonly nameJa: string;
  readonly nameEn: string;
  readonly lat: number;
  readonly lon: number;
  readonly capacity: number;
  readonly ward: string;
}

export interface BridgeMassingEnvelope {
  readonly rid: string;
  readonly nameJa: string;
  readonly maxHeightM: number;
  readonly avgHeightM: number;
  readonly polygon: ReadonlyArray<readonly [number, number]>;
}

export interface BridgeLMinus15WardPayload {
  readonly schema: 'yataverse.sub-earth-bridge.l-15-central-tokyo-ward/v1';
  readonly tileId: 'bridge-l-15-central-tokyo-ward';
  readonly scaleId: 'L-1.5';
  readonly kAnonymityMin: number;
  readonly individualTrackingForbidden: boolean;
  readonly wards: readonly BridgeWardEntry[];
  readonly humanFlowMeshes: readonly HumanFlowMeshCell[];
  readonly eventVenues: readonly BridgeEventVenue[];
  readonly districtMassingEnvelopes: readonly BridgeMassingEnvelope[];
}

export interface BridgeLMinus25UndergroundPayload {
  readonly schema: 'yataverse.sub-earth-bridge.l-25-tokyo-block-underground/v1';
  readonly tileId: 'bridge-l-25-tokyo-block-underground';
  readonly scaleId: 'L-2.5';
  readonly weatherShiftNote?: string;
  readonly undergroundPassages: readonly UndergroundPassageRecord[];
  readonly intersections: ReadonlyArray<{
    readonly rid: string;
    readonly nameJa: string;
    readonly lat: number;
    readonly lon: number;
    readonly polygon: ReadonlyArray<readonly [number, number]>;
  }>;
  readonly busStops: ReadonlyArray<{
    readonly rid: string;
    readonly nameJa: string;
    readonly routes: readonly string[];
    readonly lat: number;
    readonly lon: number;
  }>;
  readonly loadingAndParkingBays: ReadonlyArray<{
    readonly rid: string;
    readonly nameJa: string;
    readonly kind: string;
    readonly lat: number;
    readonly lon: number;
  }>;
  readonly buildingEquipmentPins: ReadonlyArray<{
    readonly rid: string;
    readonly nameJa: string;
    readonly equipmentKind: string;
    readonly lat: number;
    readonly lon: number;
  }>;
}

export interface DynamicSnapshotApiResponse {
  readonly ok?: true;
  readonly schema: string;
  readonly region: string;
  readonly freshness: 'live-jma-edge' | 'pinned-ipfs-fallback';
  readonly snapshotVersion?: string | null;
  readonly etag?: string | null;
  readonly observedAt: string;
  readonly ageSec?: number;
  readonly isStale?: boolean;
  readonly maxStaleSec: number;
  readonly jmaFallbackReason?: string | null;
  readonly pinnedFallbackCid?: string;
  readonly pinnedFallbackUrl?: string;
  readonly kAnonymityMin: number;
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

export interface SeamlessLoadedTiles {
  readonly l05: BridgeL05OrbitalPayload | null;
  readonly lMinus05: BridgeLMinus05JapanPayload | null;
  readonly lMinus1: SubEarthL1CityPayload | null;
  readonly lMinus15: BridgeLMinus15WardPayload | null;
  readonly lMinus2: SubEarthL2BuildingsPayload | null;
  readonly lMinus25: BridgeLMinus25UndergroundPayload | null;
  readonly lMinus3: SubEarthL3StreetPayload | null;
}

export interface LoadSeamlessTilesResult {
  readonly fetched: boolean;
  readonly band: SeamlessScaleBandId;
  readonly fetchedUrls: readonly string[];
  readonly fetchedTileUrls: readonly string[];
  readonly fetchedTileBands: readonly string[];
  readonly verifiedTileIds: readonly string[];
  readonly allTwoPinVerified: boolean;
  readonly piiGateBadgeStatus: 'redacted-verified' | 'not-applicable-cadastre' | null;
  readonly tiles: SeamlessLoadedTiles;
}

const verifiedEntryCache = new Map<string, { entry: UnifiedSubEarthTileEntry; payload: unknown }>();
const dynamicSnapshotCache = new Map<string, DynamicSnapshotApiResponse>();

export function clearDynamicMobilityLoaderCache(): void {
  verifiedEntryCache.clear();
  dynamicSnapshotCache.clear();
}

function resolveSameOriginEndpoint(relativePath: string, baseUrl = ''): string {
  const trimmedBase = baseUrl.trim();
  if (!trimmedBase) return relativePath;
  let parsed: URL;
  try {
    parsed = new URL(trimmedBase);
  } catch {
    throw new Error('seamless-url-rejected: invalid baseUrl');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('seamless-url-rejected: baseUrl must use https');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('seamless-url-rejected: baseUrl must not include credentials, query, or hash');
  }
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrLoopbackHost(host)) {
    throw new Error('seamless-url-rejected: private or loopback baseUrl forbidden');
  }
  if (host !== 'yataverse.com' && !host.endsWith('.yataverse.com')) {
    throw new Error('seamless-url-rejected: external host forbidden (' + host + ')');
  }
  return parsed.origin + relativePath;
}

export function resolveSameOriginSeamlessManifestUrl(
  scaleToken: string,
  baseUrl = '',
): string {
  const params = new URLSearchParams({ scale: scaleToken });
  return resolveSameOriginEndpoint('/ontology/v1/sub-earth/tiles-manifest?' + params.toString(), baseUrl);
}

export function resolveSameOriginDynamicSnapshotUrl(
  mode: 'live' | 'pinned' = 'live',
  baseUrl = '',
): string {
  const suffix = mode === 'pinned' ? '?mode=pinned' : '';
  return resolveSameOriginEndpoint('/ontology/v1/sub-earth/dynamic-snapshot' + suffix, baseUrl);
}

async function defaultDecompressGzip(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('seamless-decompress-unsupported: DecompressionStream gzip unavailable');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('gzip'));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

async function defaultSha256Hex(bytes: Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error('seamless-sha256-unsupported: crypto.subtle unavailable');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy);
  const view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

function pinnedTileById(id: string): UnifiedSubEarthTileEntry {
  const found = UNIFIED_SUB_EARTH_TILES.find((t) => t.id === id);
  if (!found) throw new Error('seamless-tile-unpinned: ' + id);
  return found;
}

function desiredTileIdsForBand(band: SeamlessScaleBandId): readonly string[] {
  switch (band) {
    case 'L0.5':
      return ['bridge-l05-orbital-atmosphere'];
    case 'L-0.5':
      return ['bridge-l-05-japan-archipelago'];
    case 'L-1':
      return ['tokyo-l1-city-corridors', 'bridge-l-05-japan-archipelago'];
    case 'L-1.5':
      return ['bridge-l-15-central-tokyo-ward', 'tokyo-l1-city-corridors', 'tokyo-l2-plateau-buildings'];
    case 'L-2':
      return ['tokyo-l2-plateau-buildings', 'bridge-l-15-central-tokyo-ward', 'bridge-l-25-tokyo-block-underground', 'tokyo-l1-city-corridors'];
    case 'L-2.5':
      return ['bridge-l-25-tokyo-block-underground', 'tokyo-l2-plateau-buildings', 'bridge-l-15-central-tokyo-ward', 'tokyo-l1-city-corridors'];
    case 'L-3':
      return ['tokyo-l3-street-objects', 'bridge-l-25-tokyo-block-underground', 'tokyo-l2-plateau-buildings', 'tokyo-l1-city-corridors'];
    default:
      return [];
  }
}

async function fetchAndVerifyUnifiedTile(
  entry: UnifiedSubEarthTileEntry,
  opts: SubEarthLoaderIoOptions,
  useCache: boolean,
): Promise<{ payload: unknown; url: string; fromCache: boolean }> {
  const resolvedUrl = resolveSameOriginSubEarthTileUrl(entry.url, opts.baseUrl ?? '');
  const cacheKey = resolvedUrl + '|' + entry.cid;
  if (useCache && verifiedEntryCache.has(cacheKey)) {
    return {
      payload: verifiedEntryCache.get(cacheKey)!.payload,
      url: resolvedUrl,
      fromCache: true,
    };
  }
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const decompressGzip = opts.decompressGzip ?? defaultDecompressGzip;
  const sha256Hex = opts.sha256Hex ?? defaultSha256Hex;

  const res = await fetchImpl(resolvedUrl, { credentials: 'omit' });
  if (!res.ok) {
    throw new Error('seamless-tile-fetch-failed: ' + entry.id + ' status=' + res.status);
  }
  const gzBytes = new Uint8Array(await res.arrayBuffer());
  const compSha = await sha256Hex(gzBytes);
  if (gzBytes.byteLength !== entry.compressedBytes) {
    throw new Error(`seamless-compressed-length-mismatch: ${entry.id} expected=${entry.compressedBytes} got=${gzBytes.byteLength}`);
  }
  if (compSha.toLowerCase() !== entry.compressedSha256) {
    throw new Error(`seamless-compressed-sha256-mismatch: ${entry.id}`);
  }
  const rawBytes = await decompressGzip(gzBytes);
  const rawSha = await sha256Hex(rawBytes);
  verifySeamlessTileTwoPin(gzBytes, rawBytes, entry, compSha, rawSha);
  const parsed = JSON.parse(new TextDecoder().decode(rawBytes)) as unknown;
  if (entry.id === 'tokyo-l3-street-objects') {
    const p = parsed as { piiGateStatus?: string };
    if (entry.piiGateStatus !== 'redacted-verified' || p.piiGateStatus !== 'redacted-verified') {
      throw new Error('seamless-pii-gate-rejected: L-3 tile must be redacted-verified');
    }
  }
  if (useCache) {
    verifiedEntryCache.set(cacheKey, { entry, payload: parsed });
  }
  return { payload: parsed, url: resolvedUrl, fromCache: false };
}

/**
 * Reconstruct the normalized DynamicMobilityGraphPayload directly from the HTTP
 * /ontology/v1/sub-earth/dynamic-snapshot JSON response so unified 7-hop client
 * traversal works completely locally with zero extra network requests.
 */
export function synthesizeDynamicGraphFromSnapshot(
  raw: Omit<DynamicSnapshotApiResponse, 'graph'> & { readonly graph?: DynamicMobilityGraphPayload },
): DynamicMobilityGraphPayload {
  if (raw.graph && Array.isArray(raw.graph.nodes) && Array.isArray(raw.graph.edges)) {
    return raw.graph;
  }
  const nodes: DynamicMobilityGraphNode[] = [];
  const w = raw.weather;
  if (w) {
    nodes.push({
      rid: w.rid,
      domain: 'weather',
      kotobaType: w.kotobaType,
      labelJa: `東京気象観測 AMeDAS ${w.stationId}（気象庁）`,
      labelEn: 'JMA Tokyo Weather Observation (AMeDAS 44132)',
      summary: `${w.weatherText ?? '気象観測'} / 気温 ${w.tempC ?? 'unmeasured'}°C / 降水 ${w.precipitationMmH ?? 'unmeasured'}mm/h / 風速 ${w.windSpeedMs ?? 'unmeasured'}m/s`,
      lat: 35.6917,
      lon: 139.75,
      wikiPath: '/objects/tokyo-dynamic-mobility/JmaObservation/jma-tokyo-44132',
      epistemicStatus: 'observed',
      piiExcluded: true,
      sourceRef: w.sourceUrl,
      license: 'Public Official Data (JMA)',
    });
  }
  for (const ev of raw.events ?? []) {
    nodes.push({
      rid: ev.rid,
      domain: 'urban-event',
      kotobaType: ev.kotobaType,
      labelJa: ev.labelJa,
      labelEn: ev.labelEn,
      summary: `${ev.venueJa} / ${ev.scheduleRule} / 想定 ${ev.expectedAttendance}`,
      lat: ev.lat,
      lon: ev.lon,
      validFrom: ev.validFrom,
      validTo: ev.validTo,
      epistemicStatus: 'observed',
      piiExcluded: true,
      sourceRef: 'tokyo-dynamic-mobility-events',
      license: 'Public Official Reference (commercialOk)',
    });
  }
  for (const m of raw.humanFlowMeshes ?? []) {
    nodes.push({
      rid: m.rid,
      domain: 'human-flow',
      kotobaType: m.kotobaType,
      labelJa: `${m.districtJa} 250m 人流メッシュ（k>=15）`,
      labelEn: `${m.districtEn} 250m Anonymized Pedestrian Mesh`,
      summary: `匿名集計 ${m.aggregateCount} / k>=${m.kAnonymityMin} / 地下割合 ${m.undergroundSharePct}%（個人追跡なし）`,
      lat: m.lat,
      lon: m.lon,
      wikiPath: m.rid.endsWith('marunouchi')
        ? '/objects/tokyo-dynamic-mobility/PedestrianMeshDensity/marunouchi-yaesu-mesh'
        : undefined,
      epistemicStatus: 'observed',
      piiExcluded: true,
      sourceRef: 'mlit-stat-baseline',
      license: 'Aggregated k>=15 Baseline (commercialOk, piiExcluded=true)',
    });
  }
  for (const ug of raw.undergroundPassages ?? []) {
    nodes.push({
      rid: ug.rid,
      domain: 'space-3d',
      kotobaType: ug.kotobaType,
      labelJa: ug.labelJa,
      labelEn: ug.labelEn,
      summary: `${ug.connectedStationArea}（深度 ${ug.depthMeters}m / 荒天時退避対応）`,
      lat: ug.coords[0]?.[1],
      lon: ug.coords[0]?.[0],
      wikiPath: ug.rid.endsWith('ug-yaechika')
        ? '/objects/tokyo-dynamic-mobility/UndergroundPassage/yaechika-underground'
        : undefined,
      epistemicStatus: 'observed',
      piiExcluded: true,
      sourceRef: 'tokyo-underground-network',
      license: 'Open Spatial Reference (commercialOk)',
    });
  }
  for (const tl of raw.trafficLinks ?? []) {
    nodes.push({
      rid: tl.rid,
      domain: 'traffic',
      kotobaType: tl.kotobaType,
      labelJa: tl.labelJa,
      labelEn: `Road Link Telemetry (${tl.direction})`,
      summary: `交通量 ${tl.volumeVehPerHour} 台/h・平均 ${tl.avgSpeedKmH}km/h・大型車 ${tl.heavyVehicleRatioPct}%`,
      lat: tl.lat,
      lon: tl.lon,
      epistemicStatus: 'observed',
      piiExcluded: true,
      sourceRef: 'mlit-stat-baseline',
      license: 'Public Traffic Statistical Baseline (commercialOk)',
    });
  }
  for (const v of raw.vehicles ?? []) {
    if (v.epistemicStatus === 'hypothesis') {
      nodes.push({
        rid: v.rid,
        domain: 'mobility-vehicle',
        kotobaType: v.kotobaType,
        labelJa: v.labelJa,
        labelEn: v.labelEn,
        summary: v.summary ?? 'CV detected vehicle hypothesis (plate PII redacted).',
        lat: v.lat,
        lon: v.lon,
        epistemicStatus: 'hypothesis',
        observedPromotionForbidden: true,
        proposalOnly: true,
        grantsAuthority: false,
        dataEqualsAuthority: false,
        verdictProhibited: true,
        detectedFromStreetView: true,
        falsifiers: v.falsifiers,
        promptSha256: v.promptSha256 ?? null,
        piiExcluded: true,
        sourceRef: v.sourceRef,
        license: 'Derived Hypothesis Metadata (zero raw imagery, zero plate PII)',
      });
    } else {
      nodes.push({
        rid: v.rid,
        domain: 'mobility-vehicle',
        kotobaType: v.kotobaType,
        labelJa: v.labelJa,
        labelEn: v.labelEn,
        summary: `公共交通車両（ナンバー非保持・${v.speedKmH}km/h）`,
        lat: v.lat,
        lon: v.lon,
        wikiPath: v.rid.endsWith('vehicle-toei-bus-to05')
          ? '/objects/tokyo-dynamic-mobility/TransitVehicle/toei-bus-to05-hino-hev'
          : undefined,
        epistemicStatus: 'observed',
        piiExcluded: true,
        sourceRef: v.sourceRef,
        license: 'Public Transit Metadata (commercialOk, piiExcluded=true)',
      });
    }
  }
  for (const vm of raw.vehicleModels ?? []) {
    nodes.push({
      rid: vm.rid,
      domain: 'vehicle-model',
      kotobaType: vm.kotobaType,
      labelJa: vm.labelJa,
      labelEn: vm.labelEn,
      summary: `${vm.modelCode} / ${vm.powertrain} / GVW ${vm.gvwTons}t / L=${vm.lengthM}m W=${vm.widthM}m H=${vm.heightM}m`,
      epistemicStatus: 'observed',
      piiExcluded: true,
      sourceRef: 'mlit-vehicle-spec-ref',
      license: 'Public Vehicle Specification Metadata (commercialOk)',
    });
  }
  for (const rc of raw.recalls ?? []) {
    nodes.push({
      rid: rc.rid,
      domain: 'vehicle-recall',
      kotobaType: rc.kotobaType,
      labelJa: rc.labelJa,
      labelEn: `MLIT Recall Ref (${rc.recallRef})`,
      summary: rc.summaryJa,
      wikiPath: rc.rid.endsWith('recall-hino-brake-ref')
        ? '/objects/tokyo-dynamic-mobility/RecallNotice/mlit-recall-rvva-art63-2'
        : undefined,
      epistemicStatus: 'observed',
      piiExcluded: true,
      sourceRef: 'mlit-recall-public-ref',
      license: 'Public MLIT Recall System Reference (commercialOk)',
    });
  }
  for (const p of raw.parts ?? []) {
    nodes.push({
      rid: p.rid,
      domain: 'commodity-unspsc',
      kotobaType: p.kotobaType,
      labelJa: p.labelJa,
      labelEn: p.labelEn,
      summary: p.unspscHierarchy,
      unspscCode: p.unspscCode,
      epistemicStatus: 'observed',
      piiExcluded: true,
      sourceRef: 'unspsc-v26-ref',
      license: 'UNSPSC v26 Reference Metadata (commercialOk)',
    });
  }
  for (const c of raw.corporates ?? []) nodes.push(c);
  for (const s of raw.statutes ?? []) nodes.push(s);
  for (const n of nodes) validateDynamicMobilityGraphNode(n);
  return {
    nodes,
    edges: [...(raw.links ?? [])],
  };
}

/**
 * Strict scale-gated loader for 14-band bridge + Phase 4A spatial tiles:
 * - L0, L1..L4: 0 fetches.
 * - L0.5: ONLY bridge-l05-orbital-atmosphere (1.1 KiB).
 * - L-0.5: ONLY bridge-l-05-japan-archipelago (1.3 KiB).
 * - L-1..L-3: active-band + adjacent/parent backdrop tiles only.
 * - NEVER fetches tokyo-l4-semantic-graph (stays strictly on-demand in Stage 2).
 */
export async function loadSeamlessTilesForBand(
  opts: SubEarthLoaderIoOptions & {
    readonly band: SeamlessScaleBandId;
    readonly existing?: Partial<SeamlessLoadedTiles>;
  },
): Promise<LoadSeamlessTilesResult> {
  const tileIds = desiredTileIdsForBand(opts.band);
  const tiles: {
    l05: BridgeL05OrbitalPayload | null;
    lMinus05: BridgeLMinus05JapanPayload | null;
    lMinus1: SubEarthL1CityPayload | null;
    lMinus15: BridgeLMinus15WardPayload | null;
    lMinus2: SubEarthL2BuildingsPayload | null;
    lMinus25: BridgeLMinus25UndergroundPayload | null;
    lMinus3: SubEarthL3StreetPayload | null;
  } = {
    l05: opts.existing?.l05 ?? null,
    lMinus05: opts.existing?.lMinus05 ?? null,
    lMinus1: opts.existing?.lMinus1 ?? null,
    lMinus15: opts.existing?.lMinus15 ?? null,
    lMinus2: opts.existing?.lMinus2 ?? null,
    lMinus25: opts.existing?.lMinus25 ?? null,
    lMinus3: opts.existing?.lMinus3 ?? null,
  };

  if (tileIds.length === 0) {
    return {
      fetched: false,
      band: opts.band,
      fetchedUrls: [],
      fetchedTileUrls: [],
      fetchedTileBands: [],
      verifiedTileIds: [],
      allTwoPinVerified: false,
      piiGateBadgeStatus: null,
      tiles,
    };
  }

  const useCache = !opts.fetchImpl && !opts.decompressGzip && !opts.sha256Hex;
  const fetchedUrls: string[] = [];
  const fetchedTileUrls: string[] = [];
  const fetchedTileBands: string[] = [];
  const verifiedTileIds: string[] = [];
  let piiBadge: 'redacted-verified' | 'not-applicable-cadastre' = 'not-applicable-cadastre';

  const entries = tileIds.map(pinnedTileById);
  const results = await Promise.all(
    entries.map(async (entry) => ({
      entry,
      loaded: await fetchAndVerifyUnifiedTile(entry, opts, useCache),
    })),
  );

  for (const { entry, loaded } of results) {
    fetchedUrls.push(loaded.url);
    fetchedTileUrls.push(loaded.url);
    fetchedTileBands.push(entry.scaleId);
    verifiedTileIds.push(entry.id);
    if (entry.piiGateStatus === 'redacted-verified') piiBadge = 'redacted-verified';
    if (entry.id === 'bridge-l05-orbital-atmosphere') tiles.l05 = loaded.payload as BridgeL05OrbitalPayload;
    else if (entry.id === 'bridge-l-05-japan-archipelago') tiles.lMinus05 = loaded.payload as BridgeLMinus05JapanPayload;
    else if (entry.id === 'tokyo-l1-city-corridors') tiles.lMinus1 = loaded.payload as SubEarthL1CityPayload;
    else if (entry.id === 'bridge-l-15-central-tokyo-ward') tiles.lMinus15 = loaded.payload as BridgeLMinus15WardPayload;
    else if (entry.id === 'tokyo-l2-plateau-buildings') tiles.lMinus2 = loaded.payload as SubEarthL2BuildingsPayload;
    else if (entry.id === 'bridge-l-25-tokyo-block-underground') tiles.lMinus25 = loaded.payload as BridgeLMinus25UndergroundPayload;
    else if (entry.id === 'tokyo-l3-street-objects') tiles.lMinus3 = loaded.payload as SubEarthL3StreetPayload;
  }

  return {
    fetched: true,
    band: opts.band,
    fetchedUrls,
    fetchedTileUrls,
    fetchedTileBands,
    verifiedTileIds,
    allTwoPinVerified: true,
    piiGateBadgeStatus: piiBadge,
    tiles,
  };
}

/**
 * Fetch and strictly validate the same-origin dynamic urban & mobility snapshot.
 * ONLY called by UI when entering L-1.5..L-3 (NEVER on L0..L4 or L-0.5/L-1!).
 */
export async function loadDynamicMobilitySnapshot(
  opts: {
    readonly baseUrl?: string;
    readonly mode?: 'live' | 'pinned';
    readonly forceRefresh?: boolean;
    readonly fetchImpl?: typeof fetch;
  } = {},
): Promise<DynamicSnapshotApiResponse> {
  const mode = opts.mode ?? 'live';
  const url = resolveSameOriginDynamicSnapshotUrl(mode, opts.baseUrl ?? '');
  const useCache = !opts.fetchImpl;
  if (useCache && !opts.forceRefresh && dynamicSnapshotCache.has(url)) {
    return dynamicSnapshotCache.get(url)!;
  }
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const res = await fetchImpl(url, { credentials: 'omit' });
  if (!res.ok) {
    throw new Error('dynamic-snapshot-fetch-failed: status=' + res.status);
  }
  const json = (await res.json()) as Record<string, unknown>;
  if (!json || typeof json !== 'object') {
    throw new Error('dynamic-snapshot-invalid: expected object');
  }
  if (!Array.isArray(json.externalBrowserHostsRequired) || json.externalBrowserHostsRequired.length !== 0) {
    throw new Error('dynamic-snapshot-policy-violation: externalBrowserHostsRequired must be empty');
  }
  if (
    typeof json.kAnonymityMin !== 'number'
    || json.kAnonymityMin < HUMAN_FLOW_K_ANONYMITY_MIN
    || json.individualTrackingForbidden !== true
    || json.containsPrivatePlatePii !== false
  ) {
    throw new Error('dynamic-snapshot-privacy-violation: k>=15 / plate-redaction invariants failed');
  }
  if (json.pinnedFallbackCid && json.pinnedFallbackCid !== SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.cid) {
    throw new Error('dynamic-snapshot-pin-drift: pinnedFallbackCid mismatch');
  }
  validateHumanFlowCollection((json.humanFlowMeshes ?? []) as HumanFlowMeshCell[]);
  for (const v of (json.vehicles ?? []) as DynamicVehicleRecord[]) {
    validateDynamicVehicleRecord(v);
  }
  const raw = json as unknown as Omit<DynamicSnapshotApiResponse, 'graph'> & {
    readonly graph?: DynamicMobilityGraphPayload;
  };
  const synthesized = synthesizeDynamicGraphFromSnapshot(raw);
  const etag = res.headers?.get?.('etag') ?? null;
  const verified: DynamicSnapshotApiResponse = {
    ...raw,
    etag,
    snapshotVersion: typeof raw.snapshotVersion === 'string' && raw.snapshotVersion.length > 0
      ? raw.snapshotVersion
      : etag
        ? etag.replace(/^W\//, '').replace(/^"|"$/g, '')
        : null,
    graph: synthesized,
  };
  if (useCache) dynamicSnapshotCache.set(url, verified);
  return verified;
}
