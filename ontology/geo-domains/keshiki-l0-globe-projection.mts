// Keshiki Wave 2C: Pure L0 Earth-Surface 3D GlobeView Projection
// and Lazy PLATEAU L-1..L-3 Spatial Join Bridge Descriptors
// (codex:AWAI-5027 / parent AWAI-5022 / item:1754).
//
// Strictly gated to `scaleLevel === "L0-earth-surface"` (Cosmic-Scale Lazy LOD).
// Any non-L0 scaleLevel input or record fails closed immediately.
// PLATEAU L-1..L-3 cross-scale links are read-only lazy reference descriptors
// (`eagerLoadSubEarth: false`, `loadedScaleLevels: ["L0-earth-surface"]`);
// sub-earth and macro payloads are never loaded or computed eagerly.
//
// Reuses `src/ontology/keshiki-schema.mts`, `src/keshiki/fixture.mts`,
// `ontology/geo-basemap/basemap-manifest.mts`, and pinned Tokyo Station
// PLATEAU references (`ontology/sub-earth/tokyo-station-manifest.mts`).
// Zero external hosts, zero network calls, zero verdict/PII fields.
//
// Node 22/24/26 strip-types compatible (no enum, no namespace, no parameter properties).
import {
  KESHIKI_ALLOWED_SCALE_LEVEL,
  KESHIKI_GUARDRAILS,
  KESHIKI_ONTOLOGY_ID,
  KESHIKI_ONTOLOGY_RID,
  KESHIKI_SCHEMA_VERSION,
  KESHIKI_STREETVIEW_ALLOWED_PII_STATUSES,
  KESHIKI_STREETVIEW_MODALITIES,
  assertNoForbiddenVerdictOrPiiFields,
  canonicalJsonStringify,
  sha256Prefixed,
  validateBboxJson,
  validateFalsifiersJson,
  validateKeshikiBundle,
  type ChangeDetectionDelta,
  type DetectedObjectHypothesis,
  type ImagerySceneObservation,
  type ImageryToEntityLink,
  type KeshikiBundle,
  type KeshikiChangeKind,
  type KeshikiDataOrigin,
  type KeshikiExecutionPlane,
  type KeshikiModality,
  type KeshikiObjectClass,
  type KeshikiPiiGateStatus,
  type KeshikiReconstructionFormat,
  type KeshikiReconstructionMethod,
  type KeshikiRelationKind,
  type KeshikiTargetDomain,
  type SurfaceReconstructionArtifact,
  type ValidationIssue,
} from '../../src/ontology/keshiki-schema.mts';
import {
  FIXTURE_RECORDED_AT,
  KESHIKI_SYNTHETIC_FIXTURE,
  buildKeshikiFixtureBundle,
} from '../../src/keshiki/fixture.mts';
import { YATAVERSE_BASEMAP_MANIFEST } from '../geo-basemap/basemap-manifest.mts';
import { TOKYO_STATION_SUB_EARTH_MANIFEST } from '../sub-earth/tokyo-station-manifest.mts';
import {
  TOKYO_STATION_BBOX,
  TOKYO_STATION_CENTER,
  TOKYO_STATION_WIKI_FEATURED_ANCHORS,
  bboxesIntersect,
  type SubEarthBbox,
  type SubEarthTileManifestEntry,
} from '../sub-earth/tokyo-station-ontology.mts';

export const KESHIKI_L0_PROJECTION_SCHEMA = 'awai.keshiki.l0-globe-projection.v1' as const;
export const KESHIKI_L0_SCALE_LEVEL = KESHIKI_ALLOWED_SCALE_LEVEL;
export const KESHIKI_L0_DEFAULT_PROJECTION = 'globe-3d' as const;
export const KESHIKI_L0_DEFAULT_DECK_VIEW = '_GlobeView' as const;
export const KESHIKI_L0_FRAME_ID = 'ITRF-WGS84' as const;
export const KESHIKI_L0_BASEMAP_MODE = 'yataverse-ipfs-self-hosted' as const;
export const TOKYO_BAY_TO_STATION_CORRIDOR_BBOX = Object.freeze([139.7, 35.52, 139.84, 35.695] as const);
export const DEFAULT_PLATEAU_CORRIDOR_RADIUS_KM = 16 as const;
export const PLATEAU_BRIDGE_SCALES = Object.freeze(['L-1', 'L-2', 'L-3'] as const);

export type PlateauBridgeScaleId = (typeof PLATEAU_BRIDGE_SCALES)[number];
export type PlateauTargetTileId =
  | 'tokyo-l1-city-corridors'
  | 'tokyo-l2-plateau-buildings'
  | 'tokyo-l3-street-objects';
export type PlateauTargetViewScale = 'tokyo-city' | 'tokyo-district' | 'tokyo-street';

export const KESHIKI_L0_GUARDRAILS = Object.freeze({
  ...KESHIKI_GUARDRAILS,
  defaultProjection: KESHIKI_L0_DEFAULT_PROJECTION,
  defaultDeckView: KESHIKI_L0_DEFAULT_DECK_VIEW,
  basemapMode: KESHIKI_L0_BASEMAP_MODE,
  loadedScaleLevels: Object.freeze([KESHIKI_L0_SCALE_LEVEL] as const),
  eagerLoadSubEarth: false as const,
  externalApisUsed: false as const,
  externalHosts: Object.freeze([] as const),
});

export type KeshikiL0GlobeGuardrails = typeof KESHIKI_L0_GUARDRAILS;

const PLATEAU_VIEW_SCALE_BY_ID: Readonly<Record<PlateauBridgeScaleId, PlateauTargetViewScale>> = Object.freeze({
  'L-1': 'tokyo-city',
  'L-2': 'tokyo-district',
  'L-3': 'tokyo-street',
});

const PLATEAU_ANCHOR_RIDS_BY_SCALE: Readonly<Record<PlateauBridgeScaleId, readonly string[]>> = Object.freeze({
  'L-1': Object.freeze([
    'ri.ontology.yataverse.sub-earth.bldg-tokyo-station-marunouchi',
    'ri.ontology.yataverse.sub-earth.site-sotobori-paving',
  ] as const),
  'L-2': Object.freeze([
    'ri.ontology.yataverse.sub-earth.bldg-tokyo-station-marunouchi',
    'ri.ontology.yataverse.sub-earth.site-yaesu-2-mid',
  ] as const),
  'L-3': Object.freeze([
    'ri.ontology.yataverse.sub-earth.site-yaesu-2-mid',
    'ri.ontology.yataverse.sub-earth.equip-yaesu-crane-01',
  ] as const),
});

const FEATURED_ANCHOR_RID_SET = new Set(TOKYO_STATION_WIKI_FEATURED_ANCHORS.map((a) => a.semanticRid));
for (const scale of PLATEAU_BRIDGE_SCALES) {
  for (const rid of PLATEAU_ANCHOR_RIDS_BY_SCALE[scale]) {
    if (!FEATURED_ANCHOR_RID_SET.has(rid)) {
      throw new Error(`keshiki-plateau-anchor-unpinned: missing featured anchor RID ${rid} for ${scale}`);
    }
  }
}

const PINNED_PLATEAU_TILES: readonly SubEarthTileManifestEntry[] = Object.freeze(
  TOKYO_STATION_SUB_EARTH_MANIFEST.tiles.filter(
    (tile) => tile.scaleId === 'L-1' || tile.scaleId === 'L-2' || tile.scaleId === 'L-3',
  ),
);

const PINNED_PLATEAU_TILE_BY_ID = new Map<string, SubEarthTileManifestEntry>(
  PINNED_PLATEAU_TILES.map((tile) => [tile.id, tile] as const),
);

const BASEMAP_LAYER_REFS: readonly KeshikiBasemapLayerRef[] = Object.freeze(
  YATAVERSE_BASEMAP_MANIFEST.layers.map((layer) => Object.freeze({
    id: layer.id,
    label: layer.label,
    cid: layer.cid,
    yataversePath: layer.yataversePath,
    encoding: layer.encoding,
    mediaType: layer.mediaType,
  })),
);

const IPFS_PATH_RE = /^\/ipfs\/bafkrei[a-z2-7]{52}$/;
const EARTH_RADIUS_KM = 6371.0088;
const DEG_TO_RAD = Math.PI / 180;
const COORD_EPSILON = 1e-6;

export interface KeshikiBasemapLayerRef {
  readonly id: string;
  readonly label: string;
  readonly cid: string;
  readonly yataversePath: string;
  readonly encoding: 'gzip';
  readonly mediaType: 'application/geo+json';
}

export interface KeshikiGlobeSceneFootprint {
  readonly id: string;
  readonly sceneId: string;
  readonly rid: string;
  readonly modality: KeshikiModality;
  readonly sourceId: string;
  readonly sourceLicense: string;
  readonly commercialOk: boolean;
  readonly licenseVerified: boolean;
  readonly scaleLevel: typeof KESHIKI_L0_SCALE_LEVEL;
  readonly lat: number;
  readonly lon: number;
  readonly position: readonly [number, number];
  readonly ecefUnit: readonly [number, number, number];
  readonly bbox: readonly [number, number, number, number];
  readonly footprintPolygon: readonly (readonly [number, number])[];
  readonly capturedAt: string;
  readonly recordedAt: string;
  readonly cloudCoverPct: number | null;
  readonly gsdMeters: number | null;
  readonly piiGateStatus: KeshikiPiiGateStatus;
  readonly b2PackCid: string | null;
  readonly sha256Digest: string;
  readonly dataOrigin: KeshikiDataOrigin;
  readonly detectedObjectCount: number;
  readonly linkedPlateauCount: number;
}

export interface KeshikiGlobeEntityLinkItem {
  readonly linkId: string;
  readonly targetDomain: KeshikiTargetDomain;
  readonly targetEntityId: string;
  readonly relationKind: KeshikiRelationKind;
  readonly epistemicStatus: 'hypothesis';
  readonly observedPromotion: 'forbidden';
  readonly verdictProhibited: true;
  readonly falsifiers: readonly string[];
  readonly promptSha256: string | null;
  readonly evidenceDigest: string;
}

export interface KeshikiGlobeObjectNode {
  readonly id: string;
  readonly objectId: string;
  readonly sceneId: string;
  readonly rid: string;
  readonly objectClass: KeshikiObjectClass;
  readonly detectorId: string;
  readonly sceneModality: KeshikiModality;
  readonly scenePiiGateStatus: KeshikiPiiGateStatus;
  readonly scaleLevel: typeof KESHIKI_L0_SCALE_LEVEL;
  readonly lat: number;
  readonly lon: number;
  readonly position: readonly [number, number];
  readonly ecefUnit: readonly [number, number, number];
  readonly bbox: readonly [number, number, number, number];
  readonly confidence: number | null;
  readonly dataOrigin: KeshikiDataOrigin;
  readonly capturedAt: string;
  readonly epistemicStatus: 'hypothesis';
  readonly observedPromotion: 'forbidden';
  readonly verdictProhibited: true;
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
  readonly executionEnabled: false;
  readonly piiExcluded: true;
  readonly fullTextBytesHeld: 0;
  readonly falsifiers: readonly string[];
  readonly entityLinks: readonly KeshikiGlobeEntityLinkItem[];
  readonly inputsDigest: string;
}

export interface KeshikiGlobeChangeDelta {
  readonly id: string;
  readonly deltaId: string;
  readonly beforeSceneId: string;
  readonly afterSceneId: string;
  readonly changeKind: KeshikiChangeKind;
  readonly beforeModality: KeshikiModality;
  readonly afterModality: KeshikiModality;
  readonly sourcePosition: readonly [number, number];
  readonly targetPosition: readonly [number, number];
  readonly fromLat: number;
  readonly fromLon: number;
  readonly toLat: number;
  readonly toLon: number;
  readonly distanceKm: number;
  readonly sameLocationDelta: boolean;
  readonly greatCircle: true;
  readonly validFrom: string;
  readonly validTo: string;
  readonly magnitudeScore: number | null;
  readonly spectralDeltaNdvi: number | null;
  readonly spectralDeltaNdbi: number | null;
  readonly spectralDeltaNdwi: number | null;
  readonly epistemicStatus: 'hypothesis';
  readonly observedPromotion: 'forbidden';
  readonly verdictProhibited: true;
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly fullTextBytesHeld: 0;
  readonly falsifiers: readonly string[];
}

export interface KeshikiGlobeReconstructionAnchor {
  readonly id: string;
  readonly artifactId: string;
  readonly sceneGroupId: string;
  readonly method: KeshikiReconstructionMethod;
  readonly splatCount: number | null;
  readonly format: KeshikiReconstructionFormat;
  readonly executionPlane: KeshikiExecutionPlane;
  readonly b2ManifestCid: string | null;
  readonly archiveSha256: string;
  readonly piiGateStatus: KeshikiPiiGateStatus;
  readonly legacyOriginRef: string | null;
  readonly lat: number;
  readonly lon: number;
  readonly position: readonly [number, number];
  readonly ecefUnit: readonly [number, number, number];
  readonly bbox: readonly [number, number, number, number];
  readonly epistemicStatus: 'hypothesis';
  readonly observedPromotion: 'forbidden';
  readonly verdictProhibited: true;
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly fullTextBytesHeld: 0;
  readonly falsifiers: readonly string[];
}

export interface PlateauCrossScaleLinkDescriptor {
  readonly descriptorId: string;
  readonly sourceSceneId: string;
  readonly sourceModality: KeshikiModality;
  readonly sourceObjectIds: readonly string[];
  readonly sourceScaleLevel: typeof KESHIKI_L0_SCALE_LEVEL;
  readonly sourcePosition: readonly [number, number];
  readonly sourceBbox: SubEarthBbox;
  readonly targetRegion: 'tokyo-station-marunouchi';
  readonly targetTileId: PlateauTargetTileId;
  readonly requiresScaleTransitionTo: PlateauBridgeScaleId;
  readonly targetViewScale: PlateauTargetViewScale;
  readonly targetTileCid: string;
  readonly targetTileIpfsPath: string;
  readonly targetTileH3Resolution: number;
  readonly targetTileH3Index: string;
  readonly targetTileBbox: SubEarthBbox;
  readonly targetAnchorPosition: readonly [number, number];
  readonly targetTileCompressedSha256: string;
  readonly targetTileRawSha256: string;
  readonly targetTileReceiptCid: string;
  readonly targetTilePiiGateStatus: 'redacted-verified' | 'not-applicable-cadastre';
  readonly targetFeaturedAnchorRids: readonly string[];
  readonly spatialJoinKind: 'direct-bbox-intersection' | 'tokyo-bay-corridor-proximity';
  readonly directBboxOverlap: boolean;
  readonly corridorBufferApplied: boolean;
  readonly distanceToTileCenterKm: number;
  readonly eagerLoadSubEarth: false;
  readonly payloadLoaded: false;
  readonly epistemicStatus: 'hypothesis';
  readonly observedPromotion: 'forbidden';
  readonly verdictProhibited: true;
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly fullTextBytesHeld: 0;
  readonly falsifiers: readonly string[];
}

export interface KeshikiGeoJsonFeature {
  readonly type: 'Feature';
  readonly id: string;
  readonly geometry:
    | { readonly type: 'Point'; readonly coordinates: readonly [number, number] }
    | { readonly type: 'LineString'; readonly coordinates: readonly (readonly [number, number])[] }
    | { readonly type: 'Polygon'; readonly coordinates: readonly (readonly (readonly [number, number])[])[] };
  readonly properties: Readonly<Record<string, unknown>>;
}

export interface KeshikiGeoJsonFeatureCollection {
  readonly type: 'FeatureCollection';
  readonly features: readonly KeshikiGeoJsonFeature[];
}

export interface KeshikiL0GlobeInitialViewState {
  readonly longitude: number;
  readonly latitude: number;
  readonly zoom: number;
  readonly resolution: number;
}

export interface KeshikiL0GlobeSummary {
  readonly sceneCount: number;
  readonly objectCount: number;
  readonly changeDeltaCount: number;
  readonly reconstructionCount: number;
  readonly entityLinkCount: number;
  readonly plateauLinkCount: number;
  readonly plateauLinksByScale: Readonly<{
    readonly 'L-1': number;
    readonly 'L-2': number;
    readonly 'L-3': number;
  }>;
  readonly directPlateauIntersectionCount: number;
  readonly corridorProximityLinkCount: number;
  readonly unmeasuredCloudCoverCount: number;
  readonly unmeasuredGsdCount: number;
  readonly unmeasuredConfidenceCount: number;
  readonly unmeasuredSpectralDeltaCount: number;
  readonly unmeasuredSplatCount: number;
  readonly modalities: readonly KeshikiModality[];
  readonly objectClasses: readonly KeshikiObjectClass[];
  readonly plateauTileIds: readonly PlateauTargetTileId[];
}

export interface KeshikiL0GlobeProjectionResult {
  readonly schemaVersion: typeof KESHIKI_L0_PROJECTION_SCHEMA;
  readonly keshikiSchemaVersion: typeof KESHIKI_SCHEMA_VERSION;
  readonly ontologyId: typeof KESHIKI_ONTOLOGY_ID;
  readonly ontologyRid: typeof KESHIKI_ONTOLOGY_RID;
  readonly defaultProjection: typeof KESHIKI_L0_DEFAULT_PROJECTION;
  readonly defaultDeckView: typeof KESHIKI_L0_DEFAULT_DECK_VIEW;
  readonly scaleLevel: typeof KESHIKI_L0_SCALE_LEVEL;
  readonly loadedScaleLevels: readonly [typeof KESHIKI_L0_SCALE_LEVEL];
  readonly eagerLoadSubEarth: false;
  readonly frameId: typeof KESHIKI_L0_FRAME_ID;
  readonly basemapMode: typeof KESHIKI_L0_BASEMAP_MODE;
  readonly basemapLayers: readonly KeshikiBasemapLayerRef[];
  readonly scenes: readonly KeshikiGlobeSceneFootprint[];
  readonly objects: readonly KeshikiGlobeObjectNode[];
  readonly changeDeltas: readonly KeshikiGlobeChangeDelta[];
  readonly reconstructions: readonly KeshikiGlobeReconstructionAnchor[];
  readonly plateauLinks: readonly PlateauCrossScaleLinkDescriptor[];
  readonly geojson: KeshikiGeoJsonFeatureCollection;
  readonly initialViewState: KeshikiL0GlobeInitialViewState;
  readonly summary: KeshikiL0GlobeSummary;
  readonly guardrails: KeshikiL0GlobeGuardrails;
  readonly inputsDigest: string;
  readonly projectionDigest: string;
}

export interface ProjectKeshikiL0GlobeInput {
  readonly scaleLevel?: unknown;
  readonly bundle: KeshikiBundle;
  readonly plateauCorridorRadiusKm?: number;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function latLonToEcefUnit(lat: number, lon: number): readonly [number, number, number] {
  const latRad = lat * DEG_TO_RAD;
  const lonRad = lon * DEG_TO_RAD;
  const cosLat = Math.cos(latRad);
  return Object.freeze([
    roundTo(cosLat * Math.cos(lonRad), 6),
    roundTo(cosLat * Math.sin(lonRad), 6),
    roundTo(Math.sin(latRad), 6),
  ] as const);
}

function haversineDistanceKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const dLat = (bLat - aLat) * DEG_TO_RAD;
  const dLon = (bLon - aLon) * DEG_TO_RAD;
  const lat1 = aLat * DEG_TO_RAD;
  const lat2 = bLat * DEG_TO_RAD;
  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLon * sinDLon;
  const c = 2 * Math.atan2(Math.sqrt(Math.min(1, h)), Math.sqrt(Math.max(0, 1 - h)));
  return roundTo(EARTH_RADIUS_KM * c, 2);
}

function bboxToPolygonRing(
  bbox: readonly [number, number, number, number],
): readonly (readonly [number, number])[] {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  return Object.freeze([
    Object.freeze([minLon, minLat] as const),
    Object.freeze([maxLon, minLat] as const),
    Object.freeze([maxLon, maxLat] as const),
    Object.freeze([minLon, maxLat] as const),
    Object.freeze([minLon, minLat] as const),
  ] as const);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isStreetviewModality(modality: KeshikiModality): boolean {
  return KESHIKI_STREETVIEW_MODALITIES.includes(
    modality as (typeof KESHIKI_STREETVIEW_MODALITIES)[number],
  );
}

function eligiblePlateauScalesForModality(modality: KeshikiModality): readonly PlateauBridgeScaleId[] {
  if (isStreetviewModality(modality)) {
    return Object.freeze(['L-2', 'L-3'] as const);
  }
  return Object.freeze(['L-1', 'L-2'] as const);
}

function computeInitialViewState(
  scenes: readonly KeshikiGlobeSceneFootprint[],
  objects: readonly KeshikiGlobeObjectNode[],
): KeshikiL0GlobeInitialViewState {
  const points = objects.length > 0 ? objects : scenes;
  if (points.length === 0) {
    return Object.freeze({
      longitude: TOKYO_STATION_CENTER.lon,
      latitude: TOKYO_STATION_CENTER.lat,
      zoom: 10.5,
      resolution: 10,
    });
  }
  let sumX = 0;
  let sumY = 0;
  let sumLat = 0;
  for (const pt of points) {
    const lonRad = pt.lon * DEG_TO_RAD;
    sumX += Math.cos(lonRad);
    sumY += Math.sin(lonRad);
    sumLat += pt.lat;
  }
  const meanLon =
    Math.hypot(sumX, sumY) > 1e-6
      ? (Math.atan2(sumY, sumX) * 180) / Math.PI
      : points[0]!.lon;
  const meanLat = Math.max(-85, Math.min(85, sumLat / points.length));
  return Object.freeze({
    longitude: roundTo(meanLon, 4),
    latitude: roundTo(meanLat, 4),
    zoom: 10.5,
    resolution: 10,
  });
}

function computeProjectionDigest(payload: Omit<KeshikiL0GlobeProjectionResult, 'projectionDigest'>): string {
  return sha256Prefixed(canonicalJsonStringify(payload));
}

/** Fail-closed L0-earth-surface gate (Cosmic-Scale Lazy LOD directive). */
export function assertKeshikiL0ScaleLevel(
  scaleLevel: unknown,
): asserts scaleLevel is typeof KESHIKI_L0_SCALE_LEVEL {
  if (scaleLevel !== KESHIKI_L0_SCALE_LEVEL) {
    throw new Error(
      `keshiki-l0-scale-rejected: only "${KESHIKI_L0_SCALE_LEVEL}" is allowed, got ${JSON.stringify(scaleLevel)}`,
    );
  }
}

function scanBundleScaleLevels(bundle: unknown): void {
  if (!isPlainRecord(bundle)) return;
  if ('scaleLevel' in bundle && bundle.scaleLevel !== undefined) {
    assertKeshikiL0ScaleLevel(bundle.scaleLevel);
  }
  const collections = [
    'scenes',
    'detectedObjects',
    'changeDeltas',
    'reconstructions',
    'entityLinks',
    'sourceAudits',
  ] as const;
  for (const name of collections) {
    const arr = bundle[name];
    if (!Array.isArray(arr)) continue;
    for (let i = 0; i < arr.length; i += 1) {
      const item = arr[i];
      if (!isPlainRecord(item)) continue;
      if (
        name === 'scenes'
        || name === 'detectedObjects'
        || ('scaleLevel' in item && item.scaleLevel !== undefined)
      ) {
        if (item.scaleLevel !== KESHIKI_L0_SCALE_LEVEL) {
          throw new Error(
            `keshiki-l0-scale-rejected: ${name}[${i}].scaleLevel must be "${KESHIKI_L0_SCALE_LEVEL}", got ${JSON.stringify(item.scaleLevel)}`,
          );
        }
      }
    }
  }
}

function parseFalsifiersOrThrow(raw: string, context: string): readonly string[] {
  const parsed = validateFalsifiersJson(raw, context);
  if (!parsed.ok) {
    throw new Error(`keshiki-l0-projection-invalid: ${context}: ${parsed.issue.message}`);
  }
  return Object.freeze([...parsed.items]);
}

function buildReconstructionAnchorGeometry(
  scenes: readonly ImagerySceneObservation[],
): {
  readonly lat: number;
  readonly lon: number;
  readonly bbox: readonly [number, number, number, number];
} {
  if (scenes.length === 0) {
    return {
      lat: roundTo(TOKYO_STATION_CENTER.lat, 6),
      lon: roundTo(TOKYO_STATION_CENTER.lon, 6),
      bbox: TOKYO_STATION_BBOX,
    };
  }
  let sumLat = 0;
  let sumLon = 0;
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const s of scenes) {
    sumLat += s.lat;
    sumLon += s.lon;
    const bbox = validateBboxJson(s.bboxJson, { lat: s.lat, lon: s.lon }, `${s.sceneId}.bboxJson`);
    if (bbox.ok) {
      minLon = Math.min(minLon, bbox.bbox[0]);
      minLat = Math.min(minLat, bbox.bbox[1]);
      maxLon = Math.max(maxLon, bbox.bbox[2]);
      maxLat = Math.max(maxLat, bbox.bbox[3]);
    }
  }
  return {
    lat: roundTo(sumLat / scenes.length, 6),
    lon: roundTo(sumLon / scenes.length, 6),
    bbox: Object.freeze([
      roundTo(minLon, 6),
      roundTo(minLat, 6),
      roundTo(maxLon, 6),
      roundTo(maxLat, 6),
    ] as const),
  };
}

/**
 * Pure deterministic projection of a validated KeshikiBundle into an L0
 * Earth-surface 3D GlobeView (`_GlobeView` / `globe-3d`) overlay with lazy
 * PLATEAU L-1..L-3 spatial join bridge descriptors (`eagerLoadSubEarth: false`).
 */
export function projectKeshikiL0Globe(
  input: ProjectKeshikiL0GlobeInput,
): KeshikiL0GlobeProjectionResult {
  if (input.scaleLevel !== undefined) {
    assertKeshikiL0ScaleLevel(input.scaleLevel);
  }
  const plateauCorridorRadiusKm = input.plateauCorridorRadiusKm ?? DEFAULT_PLATEAU_CORRIDOR_RADIUS_KM;
  if (typeof plateauCorridorRadiusKm !== 'number' || !Number.isFinite(plateauCorridorRadiusKm) || plateauCorridorRadiusKm < 0) {
    throw new Error(
      `keshiki-l0-projection-invalid: plateauCorridorRadiusKm must be a non-negative finite number, got ${JSON.stringify(plateauCorridorRadiusKm)}`,
    );
  }

  scanBundleScaleLevels(input.bundle);

  const forbiddenIssues = assertNoForbiddenVerdictOrPiiFields(input.bundle);
  if (forbiddenIssues.length > 0) {
    throw new Error(
      `keshiki-l0-projection-invalid: ${forbiddenIssues[0]!.path}: ${forbiddenIssues[0]!.code} (${forbiddenIssues[0]!.message})`,
    );
  }

  const validation = validateKeshikiBundle(input.bundle);
  if (!validation.ok) {
    const summary = validation.issues
      .slice(0, 8)
      .map((i) => `${i.path}: ${i.code} (${i.message})`)
      .join('; ');
    throw new Error(`keshiki-l0-projection-invalid: ${summary}`);
  }

  const bundle = validation.value;

  // Explicit fail-closed street-view PII gate verification prior to projection.
  for (const s of bundle.scenes) {
    if (!s.piiGateStatus) {
      throw new Error(`keshiki-l0-projection-invalid: ${s.sceneId}.piiGateStatus is required`);
    }
    if (
      isStreetviewModality(s.modality)
      && !KESHIKI_STREETVIEW_ALLOWED_PII_STATUSES.includes(
        s.piiGateStatus as (typeof KESHIKI_STREETVIEW_ALLOWED_PII_STATUSES)[number],
      )
    ) {
      throw new Error(
        `keshiki-l0-projection-invalid: ${s.sceneId}: unblurred or invalid street-view piiGateStatus ${JSON.stringify(s.piiGateStatus)}`,
      );
    }
  }
  for (const r of bundle.reconstructions) {
    if (!r.piiGateStatus) {
      throw new Error(`keshiki-l0-projection-invalid: ${r.artifactId}.piiGateStatus is required`);
    }
  }

  const sortedScenesRaw = [...bundle.scenes].sort((a, b) => compareStrings(a.sceneId, b.sceneId));
  const sortedObjectsRaw = [...bundle.detectedObjects].sort((a, b) => compareStrings(a.objectId, b.objectId));
  const sortedDeltasRaw = [...bundle.changeDeltas].sort((a, b) => compareStrings(a.deltaId, b.deltaId));
  const sortedReconsRaw = [...bundle.reconstructions].sort((a, b) => compareStrings(a.artifactId, b.artifactId));
  const sortedLinksRaw = [...bundle.entityLinks].sort((a, b) => compareStrings(a.linkId, b.linkId));

  const sceneById = new Map<string, ImagerySceneObservation>();
  const sceneBboxById = new Map<string, SubEarthBbox>();
  const objectIdsByScene = new Map<string, string[]>();
  for (const s of sortedScenesRaw) {
    sceneById.set(s.sceneId, s);
    const bboxRes = validateBboxJson(s.bboxJson, { lat: s.lat, lon: s.lon }, `${s.sceneId}.bboxJson`);
    if (!bboxRes.ok) {
      throw new Error(`keshiki-l0-projection-invalid: ${s.sceneId}.bboxJson invalid`);
    }
    sceneBboxById.set(s.sceneId, Object.freeze([...bboxRes.bbox] as const) as SubEarthBbox);
    objectIdsByScene.set(s.sceneId, []);
  }

  const linksByObject = new Map<string, KeshikiGlobeEntityLinkItem[]>();
  for (const link of sortedLinksRaw) {
    const falsifiers = parseFalsifiersOrThrow(link.falsifiersJson, `${link.linkId}.falsifiersJson`);
    const list = linksByObject.get(link.objectId) ?? [];
    list.push(Object.freeze({
      linkId: link.linkId,
      targetDomain: link.targetDomain,
      targetEntityId: link.targetEntityId,
      relationKind: link.relationKind,
      epistemicStatus: 'hypothesis' as const,
      observedPromotion: 'forbidden' as const,
      verdictProhibited: true as const,
      falsifiers,
      promptSha256: link.promptSha256 ?? null,
      evidenceDigest: link.evidenceDigest,
    }));
    linksByObject.set(link.objectId, list);
  }

  const objects: KeshikiGlobeObjectNode[] = [];
  for (const o of sortedObjectsRaw) {
    const parentScene = sceneById.get(o.sceneId);
    if (!parentScene) {
      throw new Error(`keshiki-l0-projection-invalid: dangling sceneId ${o.sceneId} on ${o.objectId}`);
    }
    const bboxRes = validateBboxJson(o.bboxJson, { lat: o.lat, lon: o.lon }, `${o.objectId}.bboxJson`);
    if (!bboxRes.ok) {
      throw new Error(`keshiki-l0-projection-invalid: ${o.objectId}.bboxJson invalid`);
    }
    const falsifiers = parseFalsifiersOrThrow(o.falsifiersJson, `${o.objectId}.falsifiersJson`);
    objectIdsByScene.get(o.sceneId)!.push(o.objectId);
    const entityLinks = Object.freeze([...(linksByObject.get(o.objectId) ?? [])]);
    objects.push(Object.freeze({
      id: `keshiki-object:${o.objectId}`,
      objectId: o.objectId,
      sceneId: o.sceneId,
      rid: `${KESHIKI_ONTOLOGY_RID}.object.${o.objectId}`,
      objectClass: o.objectClass,
      detectorId: o.detectorId,
      sceneModality: parentScene.modality,
      scenePiiGateStatus: parentScene.piiGateStatus,
      scaleLevel: KESHIKI_L0_SCALE_LEVEL,
      lat: o.lat,
      lon: o.lon,
      position: Object.freeze([o.lon, o.lat] as const),
      ecefUnit: latLonToEcefUnit(o.lat, o.lon),
      bbox: Object.freeze([...bboxRes.bbox] as const),
      confidence: o.confidence ?? null,
      dataOrigin: parentScene.dataOrigin,
      capturedAt: parentScene.capturedAt,
      epistemicStatus: 'hypothesis' as const,
      observedPromotion: 'forbidden' as const,
      verdictProhibited: true as const,
      proposalOnly: true as const,
      grantsAuthority: false as const,
      dataEqualsAuthority: false as const,
      executionEnabled: false as const,
      piiExcluded: true as const,
      fullTextBytesHeld: 0 as const,
      falsifiers,
      entityLinks,
      inputsDigest: o.inputsDigest,
    }));
  }

  // Lazy PLATEAU L-1..L-3 cross-scale spatial join descriptors (zero sub-earth payload loads).
  const plateauLinks: PlateauCrossScaleLinkDescriptor[] = [];
  const plateauCountByScene = new Map<string, number>();
  for (const s of sortedScenesRaw) {
    const sceneBbox = sceneBboxById.get(s.sceneId)!;
    const eligibleScales = new Set<string>(eligiblePlateauScalesForModality(s.modality));
    const distanceToTileCenterKm = haversineDistanceKm(
      s.lat,
      s.lon,
      TOKYO_STATION_CENTER.lat,
      TOKYO_STATION_CENTER.lon,
    );
    const inCorridor =
      bboxesIntersect(sceneBbox, TOKYO_BAY_TO_STATION_CORRIDOR_BBOX)
      && distanceToTileCenterKm <= plateauCorridorRadiusKm;
    let sceneLinkCount = 0;

    for (const tile of PINNED_PLATEAU_TILES) {
      if (!eligibleScales.has(tile.scaleId)) continue;
      const directBboxOverlap = bboxesIntersect(sceneBbox, tile.bbox);
      if (!directBboxOverlap && !inCorridor) continue;
      const scaleId = tile.scaleId as PlateauBridgeScaleId;
      const sourceObjectIds = Object.freeze([...(objectIdsByScene.get(s.sceneId) ?? [])].sort(compareStrings));
      const spatialJoinKind = directBboxOverlap
        ? 'direct-bbox-intersection' as const
        : 'tokyo-bay-corridor-proximity' as const;
      plateauLinks.push(Object.freeze({
        descriptorId: `plateau-link:${s.sceneId}:${tile.id}`,
        sourceSceneId: s.sceneId,
        sourceModality: s.modality,
        sourceObjectIds,
        sourceScaleLevel: KESHIKI_L0_SCALE_LEVEL,
        sourcePosition: Object.freeze([s.lon, s.lat] as const),
        sourceBbox: sceneBbox,
        targetRegion: 'tokyo-station-marunouchi' as const,
        targetTileId: tile.id as PlateauTargetTileId,
        requiresScaleTransitionTo: scaleId,
        targetViewScale: PLATEAU_VIEW_SCALE_BY_ID[scaleId],
        targetTileCid: tile.cid,
        targetTileIpfsPath: tile.url,
        targetTileH3Resolution: tile.h3Resolution,
        targetTileH3Index: tile.h3Index,
        targetTileBbox: tile.bbox,
        targetAnchorPosition: Object.freeze([TOKYO_STATION_CENTER.lon, TOKYO_STATION_CENTER.lat] as const),
        targetTileCompressedSha256: tile.compressedSha256,
        targetTileRawSha256: tile.rawSha256,
        targetTileReceiptCid: tile.receiptCid,
        targetTilePiiGateStatus: tile.piiGateStatus,
        targetFeaturedAnchorRids: PLATEAU_ANCHOR_RIDS_BY_SCALE[scaleId],
        spatialJoinKind,
        directBboxOverlap,
        corridorBufferApplied: !directBboxOverlap,
        distanceToTileCenterKm,
        eagerLoadSubEarth: false as const,
        payloadLoaded: false as const,
        epistemicStatus: 'hypothesis' as const,
        observedPromotion: 'forbidden' as const,
        verdictProhibited: true as const,
        proposalOnly: true as const,
        grantsAuthority: false as const,
        dataEqualsAuthority: false as const,
        piiExcluded: true as const,
        r2Used: false as const,
        fullTextBytesHeld: 0 as const,
        falsifiers: Object.freeze([
          `Reject link if scene ${s.sceneId} orthorectified footprint falls outside ${tile.id} corridor after re-projection.`,
          `Require two-pin SHA-256 verification before loading ${scaleId} tile ${tile.cid} on explicit scale transition.`,
        ]),
      }));
      sceneLinkCount += 1;
    }
    plateauCountByScene.set(s.sceneId, sceneLinkCount);
  }
  plateauLinks.sort((a, b) => compareStrings(a.descriptorId, b.descriptorId));

  const scenes: KeshikiGlobeSceneFootprint[] = sortedScenesRaw.map((s) => {
    const bbox = sceneBboxById.get(s.sceneId)!;
    return Object.freeze({
      id: `keshiki-scene:${s.sceneId}`,
      sceneId: s.sceneId,
      rid: `${KESHIKI_ONTOLOGY_RID}.scene.${s.sceneId}`,
      modality: s.modality,
      sourceId: s.sourceId,
      sourceLicense: s.sourceLicense,
      commercialOk: s.commercialOk,
      licenseVerified: s.licenseVerified,
      scaleLevel: KESHIKI_L0_SCALE_LEVEL,
      lat: s.lat,
      lon: s.lon,
      position: Object.freeze([s.lon, s.lat] as const),
      ecefUnit: latLonToEcefUnit(s.lat, s.lon),
      bbox,
      footprintPolygon: bboxToPolygonRing(bbox),
      capturedAt: s.capturedAt,
      recordedAt: s.recordedAt,
      cloudCoverPct: s.cloudCoverPct ?? null,
      gsdMeters: s.gsdMeters ?? null,
      piiGateStatus: s.piiGateStatus,
      b2PackCid: s.b2PackCid ?? null,
      sha256Digest: s.sha256Digest,
      dataOrigin: s.dataOrigin,
      detectedObjectCount: (objectIdsByScene.get(s.sceneId) ?? []).length,
      linkedPlateauCount: plateauCountByScene.get(s.sceneId) ?? 0,
    });
  });

  const changeDeltas: KeshikiGlobeChangeDelta[] = sortedDeltasRaw.map((d) => {
    const beforeScene = sceneById.get(d.beforeSceneId);
    const afterScene = sceneById.get(d.afterSceneId);
    if (!beforeScene || !afterScene) {
      throw new Error(`keshiki-l0-projection-invalid: dangling scene ref on delta ${d.deltaId}`);
    }
    const falsifiers = parseFalsifiersOrThrow(d.falsifiersJson, `${d.deltaId}.falsifiersJson`);
    const distanceKm = haversineDistanceKm(
      beforeScene.lat,
      beforeScene.lon,
      afterScene.lat,
      afterScene.lon,
    );
    const sameLocationDelta =
      Math.abs(beforeScene.lat - afterScene.lat) <= COORD_EPSILON
      && Math.abs(beforeScene.lon - afterScene.lon) <= COORD_EPSILON;
    return Object.freeze({
      id: `keshiki-delta:${d.deltaId}`,
      deltaId: d.deltaId,
      beforeSceneId: d.beforeSceneId,
      afterSceneId: d.afterSceneId,
      changeKind: d.changeKind,
      beforeModality: beforeScene.modality,
      afterModality: afterScene.modality,
      sourcePosition: Object.freeze([beforeScene.lon, beforeScene.lat] as const),
      targetPosition: Object.freeze([afterScene.lon, afterScene.lat] as const),
      fromLat: beforeScene.lat,
      fromLon: beforeScene.lon,
      toLat: afterScene.lat,
      toLon: afterScene.lon,
      distanceKm,
      sameLocationDelta,
      greatCircle: true as const,
      validFrom: d.validFrom,
      validTo: d.validTo,
      magnitudeScore: d.magnitudeScore ?? null,
      spectralDeltaNdvi: d.spectralDeltaNdvi ?? null,
      spectralDeltaNdbi: d.spectralDeltaNdbi ?? null,
      spectralDeltaNdwi: d.spectralDeltaNdwi ?? null,
      epistemicStatus: 'hypothesis' as const,
      observedPromotion: 'forbidden' as const,
      verdictProhibited: true as const,
      proposalOnly: true as const,
      grantsAuthority: false as const,
      dataEqualsAuthority: false as const,
      piiExcluded: true as const,
      r2Used: false as const,
      fullTextBytesHeld: 0 as const,
      falsifiers,
    });
  });

  const anchorGeom = buildReconstructionAnchorGeometry(sortedScenesRaw);
  const reconstructions: KeshikiGlobeReconstructionAnchor[] = sortedReconsRaw.map((r) => {
    const falsifiers = parseFalsifiersOrThrow(r.falsifiersJson, `${r.artifactId}.falsifiersJson`);
    return Object.freeze({
      id: `keshiki-recon:${r.artifactId}`,
      artifactId: r.artifactId,
      sceneGroupId: r.sceneGroupId,
      method: r.method,
      splatCount: r.splatCount ?? null,
      format: r.format,
      executionPlane: r.executionPlane,
      b2ManifestCid: r.b2ManifestCid ?? null,
      archiveSha256: r.archiveSha256,
      piiGateStatus: r.piiGateStatus,
      legacyOriginRef: r.legacyOriginRef ?? null,
      lat: anchorGeom.lat,
      lon: anchorGeom.lon,
      position: Object.freeze([anchorGeom.lon, anchorGeom.lat] as const),
      ecefUnit: latLonToEcefUnit(anchorGeom.lat, anchorGeom.lon),
      bbox: anchorGeom.bbox,
      epistemicStatus: 'hypothesis' as const,
      observedPromotion: 'forbidden' as const,
      verdictProhibited: true as const,
      proposalOnly: true as const,
      grantsAuthority: false as const,
      dataEqualsAuthority: false as const,
      piiExcluded: true as const,
      r2Used: false as const,
      fullTextBytesHeld: 0 as const,
      falsifiers,
    });
  });

  // Deterministic GeoJSON FeatureCollection strictly at L0-earth-surface.
  const features: KeshikiGeoJsonFeature[] = [];
  for (const s of scenes) {
    features.push(Object.freeze({
      type: 'Feature' as const,
      id: s.id,
      geometry: Object.freeze({
        type: 'Polygon' as const,
        coordinates: Object.freeze([s.footprintPolygon] as const),
      }),
      properties: Object.freeze({
        featureKind: 'scene-footprint',
        sceneId: s.sceneId,
        modality: s.modality,
        scaleLevel: s.scaleLevel,
        capturedAt: s.capturedAt,
        cloudCoverPct: s.cloudCoverPct,
        gsdMeters: s.gsdMeters,
        piiGateStatus: s.piiGateStatus,
        dataOrigin: s.dataOrigin,
        detectedObjectCount: s.detectedObjectCount,
        linkedPlateauCount: s.linkedPlateauCount,
      }),
    }));
  }
  for (const o of objects) {
    features.push(Object.freeze({
      type: 'Feature' as const,
      id: o.id,
      geometry: Object.freeze({
        type: 'Point' as const,
        coordinates: o.position,
      }),
      properties: Object.freeze({
        featureKind: 'detected-object-hypothesis',
        objectId: o.objectId,
        sceneId: o.sceneId,
        objectClass: o.objectClass,
        scaleLevel: o.scaleLevel,
        confidence: o.confidence,
        epistemicStatus: o.epistemicStatus,
        observedPromotion: o.observedPromotion,
        verdictProhibited: o.verdictProhibited,
        proposalOnly: o.proposalOnly,
        grantsAuthority: o.grantsAuthority,
        dataEqualsAuthority: o.dataEqualsAuthority,
        falsifierCount: o.falsifiers.length,
        entityLinkCount: o.entityLinks.length,
      }),
    }));
  }
  for (const d of changeDeltas) {
    const geometry = d.sameLocationDelta
      ? Object.freeze({
          type: 'Point' as const,
          coordinates: d.sourcePosition,
        })
      : Object.freeze({
          type: 'LineString' as const,
          coordinates: Object.freeze([d.sourcePosition, d.targetPosition] as const),
        });
    features.push(Object.freeze({
      type: 'Feature' as const,
      id: d.id,
      geometry,
      properties: Object.freeze({
        featureKind: 'change-detection-delta',
        deltaId: d.deltaId,
        changeKind: d.changeKind,
        scaleLevel: KESHIKI_L0_SCALE_LEVEL,
        validFrom: d.validFrom,
        validTo: d.validTo,
        magnitudeScore: d.magnitudeScore,
        spectralDeltaNdvi: d.spectralDeltaNdvi,
        spectralDeltaNdbi: d.spectralDeltaNdbi,
        spectralDeltaNdwi: d.spectralDeltaNdwi,
        epistemicStatus: d.epistemicStatus,
        observedPromotion: d.observedPromotion,
        verdictProhibited: d.verdictProhibited,
      }),
    }));
  }
  for (const r of reconstructions) {
    features.push(Object.freeze({
      type: 'Feature' as const,
      id: r.id,
      geometry: Object.freeze({
        type: 'Point' as const,
        coordinates: r.position,
      }),
      properties: Object.freeze({
        featureKind: 'surface-reconstruction-anchor',
        artifactId: r.artifactId,
        method: r.method,
        splatCount: r.splatCount,
        format: r.format,
        executionPlane: r.executionPlane,
        piiGateStatus: r.piiGateStatus,
        scaleLevel: KESHIKI_L0_SCALE_LEVEL,
        epistemicStatus: r.epistemicStatus,
        observedPromotion: r.observedPromotion,
      }),
    }));
  }
  for (const p of plateauLinks) {
    features.push(Object.freeze({
      type: 'Feature' as const,
      id: p.descriptorId,
      geometry: Object.freeze({
        type: 'Point' as const,
        coordinates: p.sourcePosition,
      }),
      properties: Object.freeze({
        featureKind: 'plateau-cross-scale-link',
        descriptorId: p.descriptorId,
        sourceSceneId: p.sourceSceneId,
        sourceScaleLevel: p.sourceScaleLevel,
        targetTileId: p.targetTileId,
        requiresScaleTransitionTo: p.requiresScaleTransitionTo,
        targetTileIpfsPath: p.targetTileIpfsPath,
        spatialJoinKind: p.spatialJoinKind,
        eagerLoadSubEarth: p.eagerLoadSubEarth,
        payloadLoaded: p.payloadLoaded,
        epistemicStatus: p.epistemicStatus,
        observedPromotion: p.observedPromotion,
      }),
    }));
  }

  const modalities = [...new Set(scenes.map((s) => s.modality))].sort(compareStrings) as KeshikiModality[];
  const objectClasses = [...new Set(objects.map((o) => o.objectClass))].sort(compareStrings) as KeshikiObjectClass[];
  const plateauTileIds = [...new Set(plateauLinks.map((p) => p.targetTileId))].sort(compareStrings) as PlateauTargetTileId[];

  const summary: KeshikiL0GlobeSummary = Object.freeze({
    sceneCount: scenes.length,
    objectCount: objects.length,
    changeDeltaCount: changeDeltas.length,
    reconstructionCount: reconstructions.length,
    entityLinkCount: sortedLinksRaw.length,
    plateauLinkCount: plateauLinks.length,
    plateauLinksByScale: Object.freeze({
      'L-1': plateauLinks.filter((p) => p.requiresScaleTransitionTo === 'L-1').length,
      'L-2': plateauLinks.filter((p) => p.requiresScaleTransitionTo === 'L-2').length,
      'L-3': plateauLinks.filter((p) => p.requiresScaleTransitionTo === 'L-3').length,
    }),
    directPlateauIntersectionCount: plateauLinks.filter((p) => p.directBboxOverlap).length,
    corridorProximityLinkCount: plateauLinks.filter((p) => p.corridorBufferApplied).length,
    unmeasuredCloudCoverCount: scenes.filter((s) => s.cloudCoverPct === null).length,
    unmeasuredGsdCount: scenes.filter((s) => s.gsdMeters === null).length,
    unmeasuredConfidenceCount: objects.filter((o) => o.confidence === null).length,
    unmeasuredSpectralDeltaCount: changeDeltas.filter(
      (d) =>
        d.spectralDeltaNdvi === null
        || d.spectralDeltaNdbi === null
        || d.spectralDeltaNdwi === null,
    ).length,
    unmeasuredSplatCount: reconstructions.filter((r) => r.splatCount === null).length,
    modalities: Object.freeze(modalities),
    objectClasses: Object.freeze(objectClasses),
    plateauTileIds: Object.freeze(plateauTileIds),
  });

  const inputsDigest = sha256Prefixed(canonicalJsonStringify({
    keshikiSchemaVersion: KESHIKI_SCHEMA_VERSION,
    plateauCorridorRadiusKm,
    basemapCids: BASEMAP_LAYER_REFS.map((l) => l.cid),
    plateauTileCids: PINNED_PLATEAU_TILES.map((t) => ({ id: t.id, cid: t.cid })),
    bundle: {
      sourceAudits: [...bundle.sourceAudits].sort((a, b) => compareStrings(a.auditId, b.auditId)),
      scenes: sortedScenesRaw,
      detectedObjects: sortedObjectsRaw,
      changeDeltas: sortedDeltasRaw,
      reconstructions: sortedReconsRaw,
      entityLinks: sortedLinksRaw,
    },
  }));

  const digestPayload: Omit<KeshikiL0GlobeProjectionResult, 'projectionDigest'> = {
    schemaVersion: KESHIKI_L0_PROJECTION_SCHEMA,
    keshikiSchemaVersion: KESHIKI_SCHEMA_VERSION,
    ontologyId: KESHIKI_ONTOLOGY_ID,
    ontologyRid: KESHIKI_ONTOLOGY_RID,
    defaultProjection: KESHIKI_L0_DEFAULT_PROJECTION,
    defaultDeckView: KESHIKI_L0_DEFAULT_DECK_VIEW,
    scaleLevel: KESHIKI_L0_SCALE_LEVEL,
    loadedScaleLevels: Object.freeze([KESHIKI_L0_SCALE_LEVEL] as const),
    eagerLoadSubEarth: false as const,
    frameId: KESHIKI_L0_FRAME_ID,
    basemapMode: KESHIKI_L0_BASEMAP_MODE,
    basemapLayers: BASEMAP_LAYER_REFS,
    scenes: Object.freeze(scenes),
    objects: Object.freeze(objects),
    changeDeltas: Object.freeze(changeDeltas),
    reconstructions: Object.freeze(reconstructions),
    plateauLinks: Object.freeze(plateauLinks),
    geojson: Object.freeze({
      type: 'FeatureCollection' as const,
      features: Object.freeze(features),
    }),
    initialViewState: computeInitialViewState(scenes, objects),
    summary,
    guardrails: KESHIKI_L0_GUARDRAILS,
    inputsDigest,
  };

  return Object.freeze({
    ...digestPayload,
    projectionDigest: computeProjectionDigest(digestPayload),
  });
}

/** Deterministic synthetic Tokyo Bay / Haneda L0 projection with lazy PLATEAU L-1..L-3 links. */
export function projectKeshikiFixtureL0Globe(): KeshikiL0GlobeProjectionResult {
  return projectKeshikiL0Globe({
    scaleLevel: KESHIKI_L0_SCALE_LEVEL,
    bundle: buildKeshikiFixtureBundle(),
  });
}

export { FIXTURE_RECORDED_AT, KESHIKI_SYNTHETIC_FIXTURE };

function validateFalsifiersArray(value: unknown, path: string, issues: ValidationIssue[]): void {
  if (!Array.isArray(value) || value.length === 0) {
    issues.push({ code: 'empty-falsifiers', path, message: 'falsifiers must be a non-empty array of strings' });
    return;
  }
  for (let i = 0; i < value.length; i += 1) {
    const entry = value[i];
    if (typeof entry !== 'string' || entry.trim().length === 0) {
      issues.push({ code: 'invalid-falsifier-entry', path: `${path}[${i}]`, message: 'each falsifier must be a non-empty string' });
    }
  }
}

/** Fail-closed validator for serialized or runtime KeshikiL0GlobeProjectionResult objects. */
export function validateKeshikiL0GlobeProjection(
  result: unknown,
): { ok: true; issues: [] } | { ok: false; issues: ValidationIssue[] } {
  if (!isPlainRecord(result)) {
    return {
      ok: false,
      issues: [{ code: 'invalid-projection', path: '$', message: 'projection result must be a plain object' }],
    };
  }
  const issues: ValidationIssue[] = [...assertNoForbiddenVerdictOrPiiFields(result)];

  if (result.schemaVersion !== KESHIKI_L0_PROJECTION_SCHEMA) {
    issues.push({ code: 'invalid-schema-version', path: 'schemaVersion', message: `expected ${KESHIKI_L0_PROJECTION_SCHEMA}` });
  }
  if (result.keshikiSchemaVersion !== KESHIKI_SCHEMA_VERSION) {
    issues.push({ code: 'invalid-keshiki-schema-version', path: 'keshikiSchemaVersion', message: `expected ${KESHIKI_SCHEMA_VERSION}` });
  }
  if (result.defaultProjection !== KESHIKI_L0_DEFAULT_PROJECTION) {
    issues.push({ code: 'invalid-default-projection', path: 'defaultProjection', message: `expected ${KESHIKI_L0_DEFAULT_PROJECTION}` });
  }
  if (result.defaultDeckView !== KESHIKI_L0_DEFAULT_DECK_VIEW) {
    issues.push({ code: 'invalid-default-deck-view', path: 'defaultDeckView', message: `expected ${KESHIKI_L0_DEFAULT_DECK_VIEW}` });
  }
  if (result.scaleLevel !== KESHIKI_L0_SCALE_LEVEL) {
    issues.push({ code: 'keshiki-l0-scale-rejected', path: 'scaleLevel', message: `scaleLevel must be ${KESHIKI_L0_SCALE_LEVEL}` });
  }
  if (result.eagerLoadSubEarth !== false) {
    issues.push({ code: 'eager-sub-earth-forbidden', path: 'eagerLoadSubEarth', message: 'must be false' });
  }
  if (
    !Array.isArray(result.loadedScaleLevels)
    || result.loadedScaleLevels.length !== 1
    || result.loadedScaleLevels[0] !== KESHIKI_L0_SCALE_LEVEL
  ) {
    issues.push({ code: 'keshiki-l0-scale-rejected', path: 'loadedScaleLevels', message: `must be exactly ["${KESHIKI_L0_SCALE_LEVEL}"]` });
  }
  if (result.frameId !== KESHIKI_L0_FRAME_ID) {
    issues.push({ code: 'invalid-frame-id', path: 'frameId', message: `expected ${KESHIKI_L0_FRAME_ID}` });
  }
  if (result.basemapMode !== KESHIKI_L0_BASEMAP_MODE) {
    issues.push({ code: 'invalid-basemap-mode', path: 'basemapMode', message: `expected ${KESHIKI_L0_BASEMAP_MODE}` });
  }

  const basemapLayers = Array.isArray(result.basemapLayers) ? result.basemapLayers : null;
  if (!basemapLayers || basemapLayers.length === 0) {
    issues.push({ code: 'invalid-basemap-layers', path: 'basemapLayers', message: 'must be non-empty array' });
  } else {
    for (let i = 0; i < basemapLayers.length; i += 1) {
      const layer = basemapLayers[i];
      if (!isPlainRecord(layer) || typeof layer.yataversePath !== 'string' || !IPFS_PATH_RE.test(layer.yataversePath)) {
        issues.push({ code: 'external-basemap-forbidden', path: `basemapLayers[${i}].yataversePath`, message: 'must match /ipfs/bafkrei...' });
      }
    }
  }

  const guardrails = result.guardrails;
  if (!isPlainRecord(guardrails)) {
    issues.push({ code: 'missing-guardrails', path: 'guardrails', message: 'guardrails object is required' });
  } else {
    if (guardrails.scaleLevel !== KESHIKI_L0_SCALE_LEVEL) issues.push({ code: 'keshiki-l0-scale-rejected', path: 'guardrails.scaleLevel', message: `must be ${KESHIKI_L0_SCALE_LEVEL}` });
    if (guardrails.defaultProjection !== KESHIKI_L0_DEFAULT_PROJECTION) issues.push({ code: 'invalid-default-projection', path: 'guardrails.defaultProjection', message: `must be ${KESHIKI_L0_DEFAULT_PROJECTION}` });
    if (guardrails.defaultDeckView !== KESHIKI_L0_DEFAULT_DECK_VIEW) issues.push({ code: 'invalid-default-deck-view', path: 'guardrails.defaultDeckView', message: `must be ${KESHIKI_L0_DEFAULT_DECK_VIEW}` });
    if (guardrails.basemapMode !== KESHIKI_L0_BASEMAP_MODE) issues.push({ code: 'invalid-basemap-mode', path: 'guardrails.basemapMode', message: `must be ${KESHIKI_L0_BASEMAP_MODE}` });
    if (guardrails.eagerLoadSubEarth !== false) issues.push({ code: 'eager-sub-earth-forbidden', path: 'guardrails.eagerLoadSubEarth', message: 'must be false' });
    if (
      !Array.isArray(guardrails.loadedScaleLevels)
      || guardrails.loadedScaleLevels.length !== 1
      || guardrails.loadedScaleLevels[0] !== KESHIKI_L0_SCALE_LEVEL
    ) {
      issues.push({ code: 'keshiki-l0-scale-rejected', path: 'guardrails.loadedScaleLevels', message: `must be ["${KESHIKI_L0_SCALE_LEVEL}"]` });
    }
    if (guardrails.proposalOnly !== true) issues.push({ code: 'proposal-only-required', path: 'guardrails.proposalOnly', message: 'must be true' });
    if (guardrails.grantsAuthority !== false) issues.push({ code: 'grants-authority-forbidden', path: 'guardrails.grantsAuthority', message: 'must be false' });
    if (guardrails.dataEqualsAuthority !== false) issues.push({ code: 'data-equals-authority-forbidden', path: 'guardrails.dataEqualsAuthority', message: 'must be false' });
    if (guardrails.executionEnabled !== false) issues.push({ code: 'execution-enabled-forbidden', path: 'guardrails.executionEnabled', message: 'must be false' });
    if (guardrails.epistemicStatus !== 'hypothesis') issues.push({ code: 'observed-promotion-forbidden', path: 'guardrails.epistemicStatus', message: 'must be hypothesis' });
    if (guardrails.observedPromotion !== 'forbidden') issues.push({ code: 'observed-promotion-forbidden', path: 'guardrails.observedPromotion', message: 'must be forbidden' });
    if (guardrails.verdictProhibited !== true) issues.push({ code: 'verdict-prohibited-required', path: 'guardrails.verdictProhibited', message: 'must be true' });
    if (guardrails.piiExcluded !== true) issues.push({ code: 'pii-excluded-required', path: 'guardrails.piiExcluded', message: 'must be true' });
    if (guardrails.fullTextBytesHeld !== 0) issues.push({ code: 'full-text-bytes-forbidden', path: 'guardrails.fullTextBytesHeld', message: 'must be 0' });
    if (guardrails.b2Compatible !== true) issues.push({ code: 'b2-compatible-required', path: 'guardrails.b2Compatible', message: 'must be true' });
    if (guardrails.b2BackedOnly !== true) issues.push({ code: 'b2-backed-only-required', path: 'guardrails.b2BackedOnly', message: 'must be true' });
    if (guardrails.durableObjectsUsed !== false) issues.push({ code: 'durable-objects-forbidden', path: 'guardrails.durableObjectsUsed', message: 'must be false' });
    if (guardrails.r2Used !== false) issues.push({ code: 'r2-used-forbidden', path: 'guardrails.r2Used', message: 'must be false' });
    if (guardrails.externalApisUsed !== false) issues.push({ code: 'external-apis-forbidden', path: 'guardrails.externalApisUsed', message: 'must be false' });
    if (!Array.isArray(guardrails.externalHosts) || guardrails.externalHosts.length !== 0) {
      issues.push({ code: 'external-hosts-forbidden', path: 'guardrails.externalHosts', message: 'must be empty' });
    }
  }

  const scenes = Array.isArray(result.scenes) ? result.scenes : null;
  if (!scenes) {
    issues.push({ code: 'invalid-scenes', path: 'scenes', message: 'scenes must be an array' });
  } else {
    for (let i = 0; i < scenes.length; i += 1) {
      const s = scenes[i];
      const p = `scenes[${i}]`;
      if (!isPlainRecord(s)) {
        issues.push({ code: 'invalid-scene', path: p, message: 'scene must be an object' });
        continue;
      }
      if (s.scaleLevel !== KESHIKI_L0_SCALE_LEVEL) issues.push({ code: 'keshiki-l0-scale-rejected', path: `${p}.scaleLevel`, message: `must be ${KESHIKI_L0_SCALE_LEVEL}` });
      if (typeof s.piiGateStatus !== 'string' || s.piiGateStatus.length === 0 || s.piiGateStatus === 'unblurred-rejected') {
        issues.push({ code: 'streetview-pii-gate-failed', path: `${p}.piiGateStatus`, message: 'invalid or unblurred piiGateStatus' });
      }
      if (
        isStreetviewModality(s.modality as KeshikiModality)
        && !KESHIKI_STREETVIEW_ALLOWED_PII_STATUSES.includes(s.piiGateStatus as (typeof KESHIKI_STREETVIEW_ALLOWED_PII_STATUSES)[number])
      ) {
        issues.push({ code: 'streetview-pii-gate-failed', path: `${p}.piiGateStatus`, message: 'street-view requires redacted-verified or metadata-only' });
      }
    }
  }

  const objects = Array.isArray(result.objects) ? result.objects : null;
  if (!objects) {
    issues.push({ code: 'invalid-objects', path: 'objects', message: 'objects must be an array' });
  } else {
    for (let i = 0; i < objects.length; i += 1) {
      const o = objects[i];
      const p = `objects[${i}]`;
      if (!isPlainRecord(o)) {
        issues.push({ code: 'invalid-object', path: p, message: 'object must be an object' });
        continue;
      }
      if (o.scaleLevel !== KESHIKI_L0_SCALE_LEVEL) issues.push({ code: 'keshiki-l0-scale-rejected', path: `${p}.scaleLevel`, message: `must be ${KESHIKI_L0_SCALE_LEVEL}` });
      if (o.epistemicStatus !== 'hypothesis') issues.push({ code: 'observed-promotion-forbidden', path: `${p}.epistemicStatus`, message: 'must be hypothesis' });
      if (o.observedPromotion !== 'forbidden') issues.push({ code: 'observed-promotion-forbidden', path: `${p}.observedPromotion`, message: 'must be forbidden' });
      if (o.verdictProhibited !== true) issues.push({ code: 'verdict-prohibited-required', path: `${p}.verdictProhibited`, message: 'must be true' });
      if (o.proposalOnly !== true) issues.push({ code: 'proposal-only-required', path: `${p}.proposalOnly`, message: 'must be true' });
      if (o.grantsAuthority !== false) issues.push({ code: 'grants-authority-forbidden', path: `${p}.grantsAuthority`, message: 'must be false' });
      if (o.dataEqualsAuthority !== false) issues.push({ code: 'data-equals-authority-forbidden', path: `${p}.dataEqualsAuthority`, message: 'must be false' });
      if (o.executionEnabled !== false) issues.push({ code: 'execution-enabled-forbidden', path: `${p}.executionEnabled`, message: 'must be false' });
      if (o.piiExcluded !== true) issues.push({ code: 'pii-excluded-required', path: `${p}.piiExcluded`, message: 'must be true' });
      if (o.fullTextBytesHeld !== 0) issues.push({ code: 'full-text-bytes-forbidden', path: `${p}.fullTextBytesHeld`, message: 'must be 0' });
      validateFalsifiersArray(o.falsifiers, `${p}.falsifiers`, issues);
    }
  }

  const changeDeltas = Array.isArray(result.changeDeltas) ? result.changeDeltas : null;
  if (!changeDeltas) {
    issues.push({ code: 'invalid-deltas', path: 'changeDeltas', message: 'changeDeltas must be an array' });
  } else {
    for (let i = 0; i < changeDeltas.length; i += 1) {
      const d = changeDeltas[i];
      const p = `changeDeltas[${i}]`;
      if (!isPlainRecord(d)) {
        issues.push({ code: 'invalid-delta', path: p, message: 'delta must be an object' });
        continue;
      }
      if (d.epistemicStatus !== 'hypothesis') issues.push({ code: 'observed-promotion-forbidden', path: `${p}.epistemicStatus`, message: 'must be hypothesis' });
      if (d.observedPromotion !== 'forbidden') issues.push({ code: 'observed-promotion-forbidden', path: `${p}.observedPromotion`, message: 'must be forbidden' });
      if (d.verdictProhibited !== true) issues.push({ code: 'verdict-prohibited-required', path: `${p}.verdictProhibited`, message: 'must be true' });
      if (d.proposalOnly !== true) issues.push({ code: 'proposal-only-required', path: `${p}.proposalOnly`, message: 'must be true' });
      if (d.grantsAuthority !== false) issues.push({ code: 'grants-authority-forbidden', path: `${p}.grantsAuthority`, message: 'must be false' });
      if (d.dataEqualsAuthority !== false) issues.push({ code: 'data-equals-authority-forbidden', path: `${p}.dataEqualsAuthority`, message: 'must be false' });
      if (d.piiExcluded !== true) issues.push({ code: 'pii-excluded-required', path: `${p}.piiExcluded`, message: 'must be true' });
      if (d.r2Used !== false) issues.push({ code: 'r2-used-forbidden', path: `${p}.r2Used`, message: 'must be false' });
      if (d.fullTextBytesHeld !== 0) issues.push({ code: 'full-text-bytes-forbidden', path: `${p}.fullTextBytesHeld`, message: 'must be 0' });
      validateFalsifiersArray(d.falsifiers, `${p}.falsifiers`, issues);
    }
  }

  const reconstructions = Array.isArray(result.reconstructions) ? result.reconstructions : null;
  if (!reconstructions) {
    issues.push({ code: 'invalid-reconstructions', path: 'reconstructions', message: 'reconstructions must be an array' });
  } else {
    for (let i = 0; i < reconstructions.length; i += 1) {
      const r = reconstructions[i];
      const p = `reconstructions[${i}]`;
      if (!isPlainRecord(r)) {
        issues.push({ code: 'invalid-reconstruction', path: p, message: 'reconstruction must be an object' });
        continue;
      }
      if (r.piiGateStatus === 'unblurred-rejected' || typeof r.piiGateStatus !== 'string' || r.piiGateStatus.length === 0) {
        issues.push({ code: 'streetview-pii-gate-failed', path: `${p}.piiGateStatus`, message: 'invalid or unblurred piiGateStatus' });
      }
      if (r.epistemicStatus !== 'hypothesis') issues.push({ code: 'observed-promotion-forbidden', path: `${p}.epistemicStatus`, message: 'must be hypothesis' });
      if (r.observedPromotion !== 'forbidden') issues.push({ code: 'observed-promotion-forbidden', path: `${p}.observedPromotion`, message: 'must be forbidden' });
      if (r.verdictProhibited !== true) issues.push({ code: 'verdict-prohibited-required', path: `${p}.verdictProhibited`, message: 'must be true' });
      if (r.proposalOnly !== true) issues.push({ code: 'proposal-only-required', path: `${p}.proposalOnly`, message: 'must be true' });
      if (r.grantsAuthority !== false) issues.push({ code: 'grants-authority-forbidden', path: `${p}.grantsAuthority`, message: 'must be false' });
      if (r.dataEqualsAuthority !== false) issues.push({ code: 'data-equals-authority-forbidden', path: `${p}.dataEqualsAuthority`, message: 'must be false' });
      if (r.piiExcluded !== true) issues.push({ code: 'pii-excluded-required', path: `${p}.piiExcluded`, message: 'must be true' });
      if (r.r2Used !== false) issues.push({ code: 'r2-used-forbidden', path: `${p}.r2Used`, message: 'must be false' });
      if (r.fullTextBytesHeld !== 0) issues.push({ code: 'full-text-bytes-forbidden', path: `${p}.fullTextBytesHeld`, message: 'must be 0' });
      validateFalsifiersArray(r.falsifiers, `${p}.falsifiers`, issues);
    }
  }

  const plateauLinks = Array.isArray(result.plateauLinks) ? result.plateauLinks : null;
  if (!plateauLinks) {
    issues.push({ code: 'invalid-plateau-links', path: 'plateauLinks', message: 'plateauLinks must be an array' });
  } else {
    for (let i = 0; i < plateauLinks.length; i += 1) {
      const link = plateauLinks[i];
      const p = `plateauLinks[${i}]`;
      if (!isPlainRecord(link)) {
        issues.push({ code: 'invalid-plateau-link', path: p, message: 'plateau link must be an object' });
        continue;
      }
      const pinnedTile = typeof link.targetTileId === 'string'
        ? PINNED_PLATEAU_TILE_BY_ID.get(link.targetTileId)
        : undefined;
      if (!pinnedTile) {
        issues.push({ code: 'unpinned-plateau-tile', path: `${p}.targetTileId`, message: `unknown or non-L-1..L-3 tileId ${JSON.stringify(link.targetTileId)}` });
      } else {
        if (link.targetTileCid !== pinnedTile.cid) issues.push({ code: 'plateau-cid-mismatch', path: `${p}.targetTileCid`, message: `expected ${pinnedTile.cid}` });
        if (link.targetTileIpfsPath !== pinnedTile.url) issues.push({ code: 'plateau-ipfs-path-mismatch', path: `${p}.targetTileIpfsPath`, message: `expected ${pinnedTile.url}` });
        if (link.requiresScaleTransitionTo !== pinnedTile.scaleId) issues.push({ code: 'plateau-scale-mismatch', path: `${p}.requiresScaleTransitionTo`, message: `expected ${pinnedTile.scaleId}` });
        if (link.targetTileCompressedSha256 !== pinnedTile.compressedSha256) issues.push({ code: 'plateau-sha-mismatch', path: `${p}.targetTileCompressedSha256`, message: 'compressedSha256 mismatch' });
        if (link.targetTileRawSha256 !== pinnedTile.rawSha256) issues.push({ code: 'plateau-sha-mismatch', path: `${p}.targetTileRawSha256`, message: 'rawSha256 mismatch' });
        if (link.targetTileReceiptCid !== pinnedTile.receiptCid) issues.push({ code: 'plateau-receipt-mismatch', path: `${p}.targetTileReceiptCid`, message: 'receiptCid mismatch' });
        if (link.targetTileH3Index !== pinnedTile.h3Index) issues.push({ code: 'plateau-h3-mismatch', path: `${p}.targetTileH3Index`, message: 'h3Index mismatch' });
        if (link.targetTileH3Resolution !== pinnedTile.h3Resolution) issues.push({ code: 'plateau-h3-mismatch', path: `${p}.targetTileH3Resolution`, message: 'h3Resolution mismatch' });
      }
      if (link.sourceScaleLevel !== KESHIKI_L0_SCALE_LEVEL) issues.push({ code: 'keshiki-l0-scale-rejected', path: `${p}.sourceScaleLevel`, message: `must be ${KESHIKI_L0_SCALE_LEVEL}` });
      if (link.eagerLoadSubEarth !== false) issues.push({ code: 'eager-sub-earth-forbidden', path: `${p}.eagerLoadSubEarth`, message: 'must be false' });
      if (link.payloadLoaded !== false) issues.push({ code: 'eager-sub-earth-forbidden', path: `${p}.payloadLoaded`, message: 'must be false' });
      if (link.epistemicStatus !== 'hypothesis') issues.push({ code: 'observed-promotion-forbidden', path: `${p}.epistemicStatus`, message: 'must be hypothesis' });
      if (link.observedPromotion !== 'forbidden') issues.push({ code: 'observed-promotion-forbidden', path: `${p}.observedPromotion`, message: 'must be forbidden' });
      if (link.verdictProhibited !== true) issues.push({ code: 'verdict-prohibited-required', path: `${p}.verdictProhibited`, message: 'must be true' });
      if (link.proposalOnly !== true) issues.push({ code: 'proposal-only-required', path: `${p}.proposalOnly`, message: 'must be true' });
      if (link.grantsAuthority !== false) issues.push({ code: 'grants-authority-forbidden', path: `${p}.grantsAuthority`, message: 'must be false' });
      if (link.dataEqualsAuthority !== false) issues.push({ code: 'data-equals-authority-forbidden', path: `${p}.dataEqualsAuthority`, message: 'must be false' });
      if (link.piiExcluded !== true) issues.push({ code: 'pii-excluded-required', path: `${p}.piiExcluded`, message: 'must be true' });
      if (link.r2Used !== false) issues.push({ code: 'r2-used-forbidden', path: `${p}.r2Used`, message: 'must be false' });
      if (link.fullTextBytesHeld !== 0) issues.push({ code: 'full-text-bytes-forbidden', path: `${p}.fullTextBytesHeld`, message: 'must be 0' });
      validateFalsifiersArray(link.falsifiers, `${p}.falsifiers`, issues);
    }
  }

  if (
    scenes
    && objects
    && changeDeltas
    && reconstructions
    && plateauLinks
    && basemapLayers
    && isPlainRecord(guardrails)
    && isPlainRecord(result.geojson)
    && isPlainRecord(result.initialViewState)
    && isPlainRecord(result.summary)
    && typeof result.inputsDigest === 'string'
  ) {
    const expectedDigest = computeProjectionDigest({
      schemaVersion: KESHIKI_L0_PROJECTION_SCHEMA,
      keshikiSchemaVersion: KESHIKI_SCHEMA_VERSION,
      ontologyId: KESHIKI_ONTOLOGY_ID,
      ontologyRid: KESHIKI_ONTOLOGY_RID,
      defaultProjection: KESHIKI_L0_DEFAULT_PROJECTION,
      defaultDeckView: KESHIKI_L0_DEFAULT_DECK_VIEW,
      scaleLevel: KESHIKI_L0_SCALE_LEVEL,
      loadedScaleLevels: [KESHIKI_L0_SCALE_LEVEL],
      eagerLoadSubEarth: false,
      frameId: KESHIKI_L0_FRAME_ID,
      basemapMode: KESHIKI_L0_BASEMAP_MODE,
      basemapLayers: basemapLayers as KeshikiBasemapLayerRef[],
      scenes: scenes as KeshikiGlobeSceneFootprint[],
      objects: objects as KeshikiGlobeObjectNode[],
      changeDeltas: changeDeltas as KeshikiGlobeChangeDelta[],
      reconstructions: reconstructions as KeshikiGlobeReconstructionAnchor[],
      plateauLinks: plateauLinks as PlateauCrossScaleLinkDescriptor[],
      geojson: result.geojson as unknown as KeshikiGeoJsonFeatureCollection,
      initialViewState: result.initialViewState as unknown as KeshikiL0GlobeInitialViewState,
      summary: result.summary as unknown as KeshikiL0GlobeSummary,
      guardrails: guardrails as unknown as KeshikiL0GlobeGuardrails,
      inputsDigest: result.inputsDigest,
    });
    if (result.projectionDigest !== expectedDigest) {
      issues.push({
        code: 'projection-digest-mismatch',
        path: 'projectionDigest',
        message: `expected ${expectedDigest}, got ${String(result.projectionDigest)}`,
      });
    }
  } else {
    issues.push({ code: 'missing-digest-inputs', path: 'projectionDigest', message: 'projection missing fields required for digest verification' });
  }

  return issues.length === 0 ? { ok: true, issues: [] } : { ok: false, issues };
}
