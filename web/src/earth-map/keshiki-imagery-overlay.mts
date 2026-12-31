// Keshiki Wave 2C: Browser-safe deck.gl _GlobeView L0 Imagery Overlay Adapter
// (codex:AWAI-5027 / parent AWAI-5022 / item:1754).
//
// Strictly browser-safe: ZERO `node:*` imports (direct or transitive),
// ZERO external host fetches, ZERO DOM globals required.
// Compatible with `web/tsconfig.json` and Node 22/24/26 strip-types.
//
// Cosmic-Scale Lazy LOD:
//   `buildKeshikiImageryOverlay({ activeScale, bundle?, getBundle? })`
//   returns `{ active: false, layers: [], loadedScaleLevels: [], eagerLoadSubEarth: false }`
//   IMMEDIATELY when `activeScale !== "L0-earth-surface"` — before touching `bundle`
//   or invoking `getBundle`. PLATEAU L-1..L-3 links are strictly lazy reference
//   descriptors (`eagerLoadSubEarth: false`, `payloadLoaded: false`).
//
// Palette: Sumi & Washi monochrome + jewel accents per AWAI-4700.
// Data != Authority: proposalOnly=true, grantsAuthority=false, dataEqualsAuthority=false,
// epistemicStatus="hypothesis", observedPromotion="forbidden", verdictProhibited=true.
import type { CosmicScaleId } from '../../../ontology/cosmic-frame/cosmic-ephemeris.mts';
import { YATAVERSE_BASEMAP_MANIFEST } from '../../../ontology/geo-basemap/basemap-manifest.mts';
import { TOKYO_STATION_SUB_EARTH_MANIFEST } from '../../../ontology/sub-earth/tokyo-station-manifest.mts';
import {
  TOKYO_STATION_CENTER,
  TOKYO_STATION_WIKI_FEATURED_ANCHORS,
  bboxesIntersect,
  type SubEarthBbox,
} from '../../../ontology/sub-earth/tokyo-station-ontology.mts';
import { JEWEL_PALETTE_NIGHT, JEWEL_PALETTE_PAPER, type YataverseTheme } from '../atg/theme.mts';
import { DEFAULT_EARTH_MAP_PROJECTION, type EarthMapProjectionMode } from './projection-mode.mts';
import { SUB_EARTH_SCALE_FRAMES, type UnifiedScaleId } from './continuous-scale-zoom.mts';

export const KESHIKI_OVERLAY_SCHEMA_VERSION = 'awai.keshiki.l0-globe-overlay.v1' as const;
export const KESHIKI_OVERLAY_ACTIVE_SCALE = 'L0-earth-surface' as const;
export const KESHIKI_OVERLAY_DEFAULT_PROJECTION = 'globe-3d' as const;
export const KESHIKI_OVERLAY_BASEMAP_MODE = 'yataverse-ipfs-self-hosted' as const;
export const KESHIKI_OVERLAY_RID_PREFIX = 'ri.ontology.yataverse.ontology.keshiki.' as const;
export const KESHIKI_AUTHORITY_NOTICE = 'Data != Authority (proposalOnly=true, grantsAuthority=false, verdictProhibited=true)' as const;

export const KESHIKI_OVERLAY_GUARDRAILS = Object.freeze({
  schemaVersion: 'awai.keshiki.imagery.v1' as const,
  defaultProjection: KESHIKI_OVERLAY_DEFAULT_PROJECTION,
  scaleLevel: KESHIKI_OVERLAY_ACTIVE_SCALE,
  loadedScaleLevels: Object.freeze([KESHIKI_OVERLAY_ACTIVE_SCALE] as const),
  eagerLoadSubEarth: false as const,
  basemapMode: KESHIKI_OVERLAY_BASEMAP_MODE,
  proposalOnly: true as const,
  grantsAuthority: false as const,
  dataEqualsAuthority: false as const,
  executionEnabled: false as const,
  epistemicStatus: 'hypothesis' as const,
  observedPromotion: 'forbidden' as const,
  verdictProhibited: true as const,
  piiExcluded: true as const,
  fullTextBytesHeld: 0 as const,
  b2Compatible: true as const,
  b2BackedOnly: true as const,
  r2Used: false as const,
  durableObjectsUsed: false as const,
  externalApisUsed: false as const,
  externalHosts: Object.freeze([] as const),
});

export type KeshikiOverlayGuardrails = typeof KESHIKI_OVERLAY_GUARDRAILS;
export type KeshikiRgba = readonly [number, number, number, number];

export interface KeshikiThemePalette {
  readonly inkHex: string;
  readonly inkRgba: KeshikiRgba;
  readonly washiHex: string;
  readonly washiRgba: KeshikiRgba;
  readonly mutedHex: string;
  readonly mutedRgba: KeshikiRgba;
  readonly cobaltHex: string;
  readonly cobaltRgba: KeshikiRgba;
  readonly cobaltFillRgba: KeshikiRgba;
  readonly vermilionHex: string;
  readonly vermilionRgba: KeshikiRgba;
  readonly vermilionFillRgba: KeshikiRgba;
  readonly tealHex: string;
  readonly tealRgba: KeshikiRgba;
  readonly tealFillRgba: KeshikiRgba;
  readonly ochreHex: string;
  readonly ochreRgba: KeshikiRgba;
  readonly ochreFillRgba: KeshikiRgba;
}

export const KESHIKI_INK_WASHI_PALETTE: Readonly<Record<YataverseTheme, KeshikiThemePalette>> = Object.freeze({
  paper: Object.freeze({
    inkHex: '#161614',
    inkRgba: Object.freeze([22, 22, 20, 245] as const),
    washiHex: '#f7f5f0',
    washiRgba: Object.freeze([247, 245, 240, 245] as const),
    mutedHex: '#57534e',
    mutedRgba: Object.freeze([87, 83, 78, 190] as const),
    cobaltHex: JEWEL_PALETTE_PAPER.cobalt.hex,
    cobaltRgba: Object.freeze([...JEWEL_PALETTE_PAPER.cobalt.rgb] as const),
    cobaltFillRgba: Object.freeze([29, 78, 216, 26] as const),
    vermilionHex: JEWEL_PALETTE_PAPER.vermilion.hex,
    vermilionRgba: Object.freeze([...JEWEL_PALETTE_PAPER.vermilion.rgb] as const),
    vermilionFillRgba: Object.freeze([185, 56, 21, 34] as const),
    tealHex: JEWEL_PALETTE_PAPER.teal.hex,
    tealRgba: Object.freeze([...JEWEL_PALETTE_PAPER.teal.rgb] as const),
    tealFillRgba: Object.freeze([15, 118, 110, 32] as const),
    ochreHex: JEWEL_PALETTE_PAPER.ochre.hex,
    ochreRgba: Object.freeze([...JEWEL_PALETTE_PAPER.ochre.rgb] as const),
    ochreFillRgba: Object.freeze([180, 83, 9, 36] as const),
  }),
  night: Object.freeze({
    inkHex: '#e2e8f0',
    inkRgba: Object.freeze([226, 232, 240, 245] as const),
    washiHex: '#0b0e16',
    washiRgba: Object.freeze([11, 14, 22, 245] as const),
    mutedHex: '#94a3b8',
    mutedRgba: Object.freeze([148, 163, 184, 190] as const),
    cobaltHex: JEWEL_PALETTE_NIGHT.cobalt.hex,
    cobaltRgba: Object.freeze([...JEWEL_PALETTE_NIGHT.cobalt.rgb] as const),
    cobaltFillRgba: Object.freeze([96, 165, 250, 34] as const),
    vermilionHex: JEWEL_PALETTE_NIGHT.vermilion.hex,
    vermilionRgba: Object.freeze([...JEWEL_PALETTE_NIGHT.vermilion.rgb] as const),
    vermilionFillRgba: Object.freeze([249, 115, 22, 42] as const),
    tealHex: JEWEL_PALETTE_NIGHT.teal.hex,
    tealRgba: Object.freeze([...JEWEL_PALETTE_NIGHT.teal.rgb] as const),
    tealFillRgba: Object.freeze([45, 212, 191, 38] as const),
    ochreHex: JEWEL_PALETTE_NIGHT.ochre.hex,
    ochreRgba: Object.freeze([...JEWEL_PALETTE_NIGHT.ochre.rgb] as const),
    ochreFillRgba: Object.freeze([251, 191, 36, 40] as const),
  }),
});

// ── Structurally Compatible Input Types (zero node:* transitive imports) ────

export interface KeshikiOverlaySceneInput {
  readonly sceneId: string;
  readonly modality: string;
  readonly sourceId: string;
  readonly sourceLicense: string;
  readonly commercialOk: boolean;
  readonly licenseVerified: boolean;
  readonly scaleLevel: string;
  readonly lat: number;
  readonly lon: number;
  readonly bboxJson: string;
  readonly capturedAt: string;
  readonly recordedAt: string;
  readonly cloudCoverPct: number | null;
  readonly gsdMeters: number | null;
  readonly piiGateStatus: string;
  readonly b2PackCid: string | null;
  readonly sha256Digest: string;
  readonly dataOrigin: string;
}

export interface KeshikiOverlayObjectInput {
  readonly objectId: string;
  readonly sceneId: string;
  readonly objectClass: string;
  readonly scaleLevel: string;
  readonly lat: number;
  readonly lon: number;
  readonly bboxJson: string;
  readonly confidence: number | null;
  readonly detectorId: string;
  readonly epistemicStatus: string;
  readonly observedPromotion: string;
  readonly verdictProhibited: boolean;
  readonly proposalOnly: boolean;
  readonly grantsAuthority: boolean;
  readonly dataEqualsAuthority: boolean;
  readonly executionEnabled?: boolean;
  readonly piiExcluded?: boolean;
  readonly fullTextBytesHeld?: number;
  readonly falsifiersJson: string;
  readonly inputsDigest: string;
}

export interface KeshikiOverlayDeltaInput {
  readonly deltaId: string;
  readonly beforeSceneId: string;
  readonly afterSceneId: string;
  readonly changeKind: string;
  readonly validFrom: string;
  readonly validTo: string;
  readonly magnitudeScore: number | null;
  readonly spectralDeltaNdvi: number | null;
  readonly spectralDeltaNdbi: number | null;
  readonly spectralDeltaNdwi: number | null;
  readonly epistemicStatus: string;
  readonly observedPromotion: string;
  readonly verdictProhibited: boolean;
  readonly falsifiersJson: string;
}

export interface KeshikiOverlayReconstructionInput {
  readonly artifactId: string;
  readonly sceneGroupId: string;
  readonly method: string;
  readonly splatCount: number | null;
  readonly format: string;
  readonly executionPlane: string;
  readonly b2ManifestCid: string | null;
  readonly archiveSha256: string;
  readonly piiGateStatus: string;
  readonly legacyOriginRef: string | null;
  readonly epistemicStatus: string;
  readonly observedPromotion: string;
  readonly verdictProhibited: boolean;
  readonly falsifiersJson: string;
}

export interface KeshikiOverlayEntityLinkInput {
  readonly linkId: string;
  readonly objectId: string;
  readonly targetDomain: string;
  readonly targetEntityId: string;
  readonly relationKind: string;
  readonly epistemicStatus: string;
  readonly observedPromotion: string;
  readonly verdictProhibited: boolean;
  readonly falsifiersJson: string;
  readonly promptSha256: string | null;
  readonly evidenceDigest: string;
}

export interface KeshikiOverlayBundleInput {
  readonly scenes: readonly KeshikiOverlaySceneInput[];
  readonly detectedObjects: readonly KeshikiOverlayObjectInput[];
  readonly changeDeltas: readonly KeshikiOverlayDeltaInput[];
  readonly reconstructions: readonly KeshikiOverlayReconstructionInput[];
  readonly entityLinks: readonly KeshikiOverlayEntityLinkInput[];
  readonly sourceAudits?: readonly Record<string, unknown>[];
}

// ── Projected Overlay Items & deck.gl Layer Descriptors ─────────────────────

export interface KeshikiOverlaySceneFootprint {
  readonly id: string;
  readonly sceneId: string;
  readonly rid: string;
  readonly modality: string;
  readonly sourceId: string;
  readonly scaleLevel: typeof KESHIKI_OVERLAY_ACTIVE_SCALE;
  readonly lat: number;
  readonly lon: number;
  readonly position: readonly [number, number];
  readonly bbox: SubEarthBbox;
  readonly footprintPolygon: readonly (readonly [number, number])[];
  readonly capturedAt: string;
  readonly cloudCoverPct: number | null;
  readonly gsdMeters: number | null;
  readonly piiGateStatus: string;
  readonly dataOrigin: string;
  readonly detectedObjectCount: number;
  readonly linkedPlateauCount: number;
}

export interface KeshikiOverlayEntityLinkItem {
  readonly linkId: string;
  readonly targetDomain: string;
  readonly targetEntityId: string;
  readonly relationKind: string;
  readonly epistemicStatus: 'hypothesis';
  readonly observedPromotion: 'forbidden';
  readonly verdictProhibited: true;
  readonly falsifiers: readonly string[];
  readonly promptSha256: string | null;
  readonly evidenceDigest: string;
}

export interface KeshikiOverlayObjectNode {
  readonly id: string;
  readonly objectId: string;
  readonly sceneId: string;
  readonly rid: string;
  readonly objectClass: string;
  readonly detectorId: string;
  readonly sceneModality: string;
  readonly scenePiiGateStatus: string;
  readonly scaleLevel: typeof KESHIKI_OVERLAY_ACTIVE_SCALE;
  readonly lat: number;
  readonly lon: number;
  readonly position: readonly [number, number];
  readonly bbox: SubEarthBbox;
  readonly confidence: number | null;
  readonly dataOrigin: string;
  readonly capturedAt: string;
  readonly epistemicBadge: 'HYPOTHESIS';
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
  readonly entityLinks: readonly KeshikiOverlayEntityLinkItem[];
  readonly inputsDigest: string;
}

export interface KeshikiOverlayChangeDelta {
  readonly id: string;
  readonly deltaId: string;
  readonly beforeSceneId: string;
  readonly afterSceneId: string;
  readonly changeKind: string;
  readonly sourcePosition: readonly [number, number];
  readonly targetPosition: readonly [number, number];
  readonly validFrom: string;
  readonly validTo: string;
  readonly magnitudeScore: number | null;
  readonly spectralDeltaNdvi: number | null;
  readonly spectralDeltaNdbi: number | null;
  readonly spectralDeltaNdwi: number | null;
  readonly epistemicBadge: 'HYPOTHESIS';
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

export interface KeshikiOverlayReconstructionAnchor {
  readonly id: string;
  readonly artifactId: string;
  readonly sceneGroupId: string;
  readonly method: string;
  readonly splatCount: number | null;
  readonly format: string;
  readonly executionPlane: string;
  readonly piiGateStatus: string;
  readonly legacyOriginRef: string | null;
  readonly lat: number;
  readonly lon: number;
  readonly position: readonly [number, number];
  readonly epistemicBadge: 'HYPOTHESIS';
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

export interface KeshikiOverlayPlateauMarker {
  readonly descriptorId: string;
  readonly sourceSceneId: string;
  readonly sourceModality: string;
  readonly sourceScaleLevel: typeof KESHIKI_OVERLAY_ACTIVE_SCALE;
  readonly position: readonly [number, number];
  readonly targetAnchorPosition: readonly [number, number];
  readonly targetRegion: 'tokyo-station-marunouchi';
  readonly targetTileId: string;
  readonly requiresScaleTransitionTo: 'L-1' | 'L-2' | 'L-3';
  readonly targetViewScale: 'tokyo-city' | 'tokyo-district' | 'tokyo-street';
  readonly targetTileCid: string;
  readonly targetTileIpfsPath: string;
  readonly targetTileCompressedSha256: string;
  readonly targetTileRawSha256: string;
  readonly targetTileReceiptCid: string;
  readonly targetFeaturedAnchorRids: readonly string[];
  readonly spatialJoinKind: 'direct-bbox-intersection' | 'tokyo-bay-corridor-proximity';
  readonly eagerLoadSubEarth: false;
  readonly payloadLoaded: false;
  readonly epistemicBadge: 'HYPOTHESIS';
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

export interface KeshikiDeckLayerDescriptor {
  readonly id: string;
  readonly layerType: 'PolygonLayer' | 'ScatterplotLayer' | 'ArcLayer';
  readonly deckView: '_GlobeView' | 'MapView';
  readonly theme: YataverseTheme;
  readonly pickable: true;
  readonly data:
    | readonly KeshikiOverlaySceneFootprint[]
    | readonly KeshikiOverlayObjectNode[]
    | readonly KeshikiOverlayChangeDelta[]
    | readonly KeshikiOverlayReconstructionAnchor[]
    | readonly KeshikiOverlayPlateauMarker[];
  readonly props: Readonly<Record<string, unknown>>;
}

export interface KeshikiPlateauTransitionRequest {
  readonly targetScale: 'L-1' | 'L-2' | 'L-3';
  readonly targetViewScale: 'tokyo-city' | 'tokyo-district' | 'tokyo-street';
  readonly targetFrameId: string;
  readonly targetTileId: string;
  readonly targetTileCid: string;
  readonly targetTileIpfsPath: string;
  readonly targetTileCompressedSha256: string;
  readonly targetTileRawSha256: string;
  readonly twoPinVerificationRequired: true;
  readonly eagerLoadSubEarth: false;
  readonly payloadLoaded: false;
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
}

export interface KeshikiObjectViewCardDescriptor {
  readonly objectType: 'DetectedObjectHypothesis';
  readonly rid: string;
  readonly objectId: string;
  readonly sceneId: string;
  readonly title: string;
  readonly epistemicBanner: Readonly<{
    readonly badge: 'HYPOTHESIS';
    readonly status: 'hypothesis';
    readonly observedPromotion: 'forbidden';
    readonly dataEqualsAuthority: false;
    readonly authorityNotice: typeof KESHIKI_AUTHORITY_NOTICE;
    readonly accentHex: string;
  }>;
  readonly geoAnchor: Readonly<{
    readonly lat: number;
    readonly lon: number;
    readonly scaleLevel: typeof KESHIKI_OVERLAY_ACTIVE_SCALE;
    readonly modality: string;
    readonly piiGateStatus: string;
  }>;
  readonly detectionMeta: Readonly<{
    readonly objectClass: string;
    readonly detectorId: string;
    readonly dataOrigin: string;
    readonly capturedAt: string;
    readonly confidence: number | null;
    readonly confidenceLabel: string;
    readonly cloudCoverPct: number | null;
    readonly gsdMeters: number | null;
  }>;
  readonly entityLinks: readonly KeshikiOverlayEntityLinkItem[];
  readonly relatedChangeDeltas: readonly KeshikiOverlayChangeDelta[];
  readonly plateauCrossScaleLinks: readonly KeshikiOverlayPlateauMarker[];
  readonly falsifiers: readonly string[];
  readonly guardrails: KeshikiOverlayGuardrails;
}

export interface BuildKeshikiImageryOverlayInput {
  readonly activeScale: string;
  readonly bundle?: KeshikiOverlayBundleInput;
  readonly getBundle?: () => KeshikiOverlayBundleInput;
  readonly projectionMode?: EarthMapProjectionMode;
  readonly theme?: YataverseTheme;
  readonly selectedObjectId?: string | null;
  readonly plateauCorridorRadiusKm?: number;
}

export interface KeshikiImageryOverlayInactiveResult {
  readonly schemaVersion: typeof KESHIKI_OVERLAY_SCHEMA_VERSION;
  readonly active: false;
  readonly activeScale: string;
  readonly requiredScale: typeof KESHIKI_OVERLAY_ACTIVE_SCALE;
  readonly loadedScaleLevels: readonly [];
  readonly eagerLoadSubEarth: false;
  readonly defaultProjection: typeof KESHIKI_OVERLAY_DEFAULT_PROJECTION;
  readonly projectionMode: EarthMapProjectionMode;
  readonly deckView: '_GlobeView' | 'MapView';
  readonly basemapMode: typeof KESHIKI_OVERLAY_BASEMAP_MODE;
  readonly basemapIpfsPaths: readonly string[];
  readonly theme: YataverseTheme;
  readonly layers: readonly [];
  readonly computedScenes: 0;
  readonly computedObjects: 0;
  readonly computedDeltas: 0;
  readonly computedReconstructions: 0;
  readonly computedPlateauLinks: 0;
  readonly scenes: readonly [];
  readonly objects: readonly [];
  readonly changeDeltas: readonly [];
  readonly reconstructions: readonly [];
  readonly plateauLinks: readonly [];
  readonly objectViewCard: null;
  readonly guardrails: KeshikiOverlayGuardrails;
}

export interface KeshikiImageryOverlayActiveResult {
  readonly schemaVersion: typeof KESHIKI_OVERLAY_SCHEMA_VERSION;
  readonly active: true;
  readonly activeScale: typeof KESHIKI_OVERLAY_ACTIVE_SCALE;
  readonly requiredScale: typeof KESHIKI_OVERLAY_ACTIVE_SCALE;
  readonly loadedScaleLevels: readonly [typeof KESHIKI_OVERLAY_ACTIVE_SCALE];
  readonly eagerLoadSubEarth: false;
  readonly defaultProjection: typeof KESHIKI_OVERLAY_DEFAULT_PROJECTION;
  readonly projectionMode: EarthMapProjectionMode;
  readonly deckView: '_GlobeView' | 'MapView';
  readonly basemapMode: typeof KESHIKI_OVERLAY_BASEMAP_MODE;
  readonly basemapIpfsPaths: readonly string[];
  readonly theme: YataverseTheme;
  readonly layers: readonly KeshikiDeckLayerDescriptor[];
  readonly computedScenes: number;
  readonly computedObjects: number;
  readonly computedDeltas: number;
  readonly computedReconstructions: number;
  readonly computedPlateauLinks: number;
  readonly scenes: readonly KeshikiOverlaySceneFootprint[];
  readonly objects: readonly KeshikiOverlayObjectNode[];
  readonly changeDeltas: readonly KeshikiOverlayChangeDelta[];
  readonly reconstructions: readonly KeshikiOverlayReconstructionAnchor[];
  readonly plateauLinks: readonly KeshikiOverlayPlateauMarker[];
  readonly objectViewCard: KeshikiObjectViewCardDescriptor | null;
  readonly guardrails: KeshikiOverlayGuardrails;
}

export type KeshikiImageryOverlayResult =
  | KeshikiImageryOverlayInactiveResult
  | KeshikiImageryOverlayActiveResult;

// ── Browser-Safe Constants & Fail-Closed Validators ─────────────────────────

const BASEMAP_IPFS_PATHS: readonly string[] = Object.freeze(
  YATAVERSE_BASEMAP_MANIFEST.layers.map((layer) => layer.yataversePath),
);

const TOKYO_BAY_TO_STATION_CORRIDOR_BBOX: SubEarthBbox = Object.freeze([139.7, 35.52, 139.84, 35.695] as const);
const DEFAULT_PLATEAU_CORRIDOR_RADIUS_KM = 16;
const EARTH_RADIUS_KM = 6371.0088;
const DEG_TO_RAD = Math.PI / 180;

const STREETVIEW_MODALITIES = new Set(['streetview-panorama', 'streetview-perspective']);
const STREETVIEW_ALLOWED_PII = new Set(['metadata-only', 'redacted-verified']);
const ALL_ALLOWED_PII = new Set(['metadata-only', 'redacted-verified', 'not-applicable-orbital']);

const PINNED_PLATEAU_TILES = Object.freeze(
  TOKYO_STATION_SUB_EARTH_MANIFEST.tiles.filter(
    (t) => t.scaleId === 'L-1' || t.scaleId === 'L-2' || t.scaleId === 'L-3',
  ),
);

const PLATEAU_VIEW_SCALE_BY_ID = Object.freeze({
  'L-1': 'tokyo-city' as const,
  'L-2': 'tokyo-district' as const,
  'L-3': 'tokyo-street' as const,
});

const PLATEAU_ANCHOR_RIDS_BY_SCALE = Object.freeze({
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

const FEATURED_ANCHOR_RIDS = new Set(TOKYO_STATION_WIKI_FEATURED_ANCHORS.map((a) => a.semanticRid));
for (const scale of ['L-1', 'L-2', 'L-3'] as const) {
  for (const rid of PLATEAU_ANCHOR_RIDS_BY_SCALE[scale]) {
    if (!FEATURED_ANCHOR_RIDS.has(rid)) {
      throw new Error(`keshiki-overlay-unpinned-anchor: ${rid}`);
    }
  }
}

const FORBIDDEN_VERDICT_KEYS = new Set([
  'verdict',
  'guilt',
  'guiltscore',
  'accusationscore',
  'fraudscore',
  'fraudconfirmed',
  'culpability',
  'criminalintent',
  'malfeasancescore',
  'intentverdict',
  'liabilityscore',
  'sanctiondecision',
  'prosecutionscore',
]);
const FORBIDDEN_VERDICT_RE = /verdict|guilt|accusation|fraud|culpab|malfeasance|indict|prosecut/i;

const FORBIDDEN_PII_KEYS = new Set([
  'email',
  'emailaddress',
  'phone',
  'phonenumber',
  'mobilenumber',
  'ssn',
  'socialsecuritynumber',
  'mynumber',
  'mynumbercard',
  'nationalid',
  'passportnumber',
  'streetaddress',
  'homeaddress',
  'fullname',
  'patientname',
  'personname',
  'birthdate',
  'dateofbirth',
  'ipaddress',
  'creditcard',
  'bankaccount',
  'pii',
  'personaldata',
  'piipayload',
  'rawface',
  'rawfaceflag',
  'facedetected',
  'facebbox',
  'faceembedding',
  'faceencoding',
  'biometricid',
  'licenseplate',
  'platenumber',
  'rawplate',
  'rawplateflag',
  'unblurredface',
  'unblurredplate',
  'unblurredfaces',
  'unblurredplates',
  'hasunblurredface',
  'hasunblurredplate',
  'rawfacespresent',
  'rawplatespresent',
]);
const FORBIDDEN_PII_RE = /(?:^|[_-])(?:email|phone|mobile|ssn|mynumber|passport|patient|birthdate|dob|bankaccount|creditcard|personaldata|piipayload|raw_?face|raw_?plate|license_?plate|face_?bbox|face_?embedding|face_?encoding|unblurred_?faces?|unblurred_?plates?|biometric)(?:$|[_-])/i;

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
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

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertNoForbiddenKeys(value: unknown, pathPrefix = '$'): void {
  const visit = (node: unknown, currentPath: string, depth: number): void => {
    if (depth > 16 || node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        visit(node[i], `${currentPath}[${i}]`, depth + 1);
      }
      return;
    }
    const obj = node as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      const lower = key.toLowerCase();
      if (key !== 'verdictProhibited' && (FORBIDDEN_VERDICT_KEYS.has(lower) || FORBIDDEN_VERDICT_RE.test(key))) {
        throw new Error(`keshiki-overlay-forbidden-verdict-field: ${currentPath}.${key}`);
      }
      if (
        key !== 'piiExcluded'
        && key !== 'piiGateStatus'
        && (FORBIDDEN_PII_KEYS.has(lower) || FORBIDDEN_PII_RE.test(key))
      ) {
        throw new Error(`keshiki-overlay-forbidden-pii-field: ${currentPath}.${key}`);
      }
      visit(obj[key], `${currentPath}.${key}`, depth + 1);
    }
  };
  visit(value, pathPrefix, 0);
}

function parseNonEmptyFalsifiers(raw: unknown, path: string): readonly string[] {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new Error(`keshiki-overlay-empty-falsifiers: ${path}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`keshiki-overlay-invalid-falsifiers-json: ${path}`);
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error(`keshiki-overlay-empty-falsifiers: ${path}`);
  }
  const items: string[] = [];
  for (let i = 0; i < parsed.length; i += 1) {
    const entry = parsed[i];
    if (typeof entry !== 'string' || entry.trim().length === 0) {
      throw new Error(`keshiki-overlay-invalid-falsifier-entry: ${path}[${i}]`);
    }
    items.push(entry.trim());
  }
  return Object.freeze(items);
}

function parseBbox(raw: unknown, lat: number, lon: number, path: string): SubEarthBbox {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new Error(`keshiki-overlay-invalid-bbox: ${path}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`keshiki-overlay-invalid-bbox: ${path}`);
  }
  if (!Array.isArray(parsed) || parsed.length !== 4 || !parsed.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    throw new Error(`keshiki-overlay-invalid-bbox: ${path}`);
  }
  const [minLon, minLat, maxLon, maxLat] = parsed as [number, number, number, number];
  if (minLon < -180 || maxLon > 180 || minLon > maxLon || minLat < -90 || maxLat > 90 || minLat > maxLat) {
    throw new Error(`keshiki-overlay-invalid-bbox: ${path}`);
  }
  if (lon < minLon || lon > maxLon || lat < minLat || lat > maxLat) {
    throw new Error(`keshiki-overlay-point-outside-bbox: ${path}`);
  }
  return Object.freeze([minLon, minLat, maxLon, maxLat] as const);
}

function assertCommonRecordGuards(record: Record<string, unknown>, path: string): void {
  if (record.proposalOnly !== undefined && record.proposalOnly !== true) {
    throw new Error(`keshiki-overlay-invalid-guardrail: ${path}.proposalOnly must be true`);
  }
  if (record.grantsAuthority !== undefined && record.grantsAuthority !== false) {
    throw new Error(`keshiki-overlay-invalid-guardrail: ${path}.grantsAuthority must be false`);
  }
  if (record.dataEqualsAuthority !== undefined && record.dataEqualsAuthority !== false) {
    throw new Error(`keshiki-overlay-invalid-guardrail: ${path}.dataEqualsAuthority must be false`);
  }
  if (record.executionEnabled !== undefined && record.executionEnabled !== false) {
    throw new Error(`keshiki-overlay-invalid-guardrail: ${path}.executionEnabled must be false`);
  }
  if (record.verdictProhibited !== undefined && record.verdictProhibited !== true) {
    throw new Error(`keshiki-overlay-invalid-guardrail: ${path}.verdictProhibited must be true`);
  }
  if (record.piiExcluded !== undefined && record.piiExcluded !== true) {
    throw new Error(`keshiki-overlay-invalid-guardrail: ${path}.piiExcluded must be true`);
  }
  if (record.fullTextBytesHeld !== undefined && record.fullTextBytesHeld !== 0) {
    throw new Error(`keshiki-overlay-invalid-guardrail: ${path}.fullTextBytesHeld must be 0`);
  }
  if (record.r2Used !== undefined && record.r2Used !== false) {
    throw new Error(`keshiki-overlay-invalid-guardrail: ${path}.r2Used must be false`);
  }
  if (record.durableObjectsUsed !== undefined && record.durableObjectsUsed !== false) {
    throw new Error(`keshiki-overlay-invalid-guardrail: ${path}.durableObjectsUsed must be false`);
  }
  if (record.scaleLevel !== undefined && record.scaleLevel !== KESHIKI_OVERLAY_ACTIVE_SCALE) {
    throw new Error(`keshiki-l0-scale-rejected: ${path}.scaleLevel must be ${KESHIKI_OVERLAY_ACTIVE_SCALE}`);
  }
  if (record.piiGateStatus === 'unblurred-rejected') {
    throw new Error(`keshiki-overlay-pii-gate-failed: ${path}.piiGateStatus unblurred-rejected`);
  }
}

function assertNullableFinite(value: unknown, path: string, bounds?: { min?: number; max?: number; gtMin?: number }): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`keshiki-overlay-invalid-number: ${path} must be finite number or null`);
  }
  if (bounds?.min !== undefined && value < bounds.min) {
    throw new Error(`keshiki-overlay-invalid-number: ${path} out of range`);
  }
  if (bounds?.gtMin !== undefined && value <= bounds.gtMin) {
    throw new Error(`keshiki-overlay-invalid-number: ${path} out of range`);
  }
  if (bounds?.max !== undefined && value > bounds.max) {
    throw new Error(`keshiki-overlay-invalid-number: ${path} out of range`);
  }
  return value;
}

function bboxToPolygonRing(bbox: SubEarthBbox): readonly (readonly [number, number])[] {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  return Object.freeze([
    Object.freeze([minLon, minLat] as const),
    Object.freeze([maxLon, minLat] as const),
    Object.freeze([maxLon, maxLat] as const),
    Object.freeze([minLon, maxLat] as const),
    Object.freeze([minLon, minLat] as const),
  ] as const);
}

function validateAndProjectOverlayBundle(
  raw: unknown,
  plateauCorridorRadiusKm: number,
): {
  readonly scenes: readonly KeshikiOverlaySceneFootprint[];
  readonly objects: readonly KeshikiOverlayObjectNode[];
  readonly changeDeltas: readonly KeshikiOverlayChangeDelta[];
  readonly reconstructions: readonly KeshikiOverlayReconstructionAnchor[];
  readonly plateauLinks: readonly KeshikiOverlayPlateauMarker[];
} {
  if (!isPlainRecord(raw)) {
    throw new Error('keshiki-overlay-invalid-bundle: expected plain object');
  }
  assertNoForbiddenKeys(raw);

  const scenesRaw = Array.isArray(raw.scenes) ? raw.scenes : null;
  const objectsRaw = Array.isArray(raw.detectedObjects) ? raw.detectedObjects : null;
  const deltasRaw = Array.isArray(raw.changeDeltas) ? raw.changeDeltas : null;
  const reconsRaw = Array.isArray(raw.reconstructions) ? raw.reconstructions : null;
  const linksRaw = Array.isArray(raw.entityLinks) ? raw.entityLinks : null;
  if (!scenesRaw || !objectsRaw || !deltasRaw || !reconsRaw || !linksRaw) {
    throw new Error('keshiki-overlay-invalid-bundle: all 5 collections are required arrays');
  }

  const sceneById = new Map<string, { raw: KeshikiOverlaySceneInput; bbox: SubEarthBbox }>();
  for (let i = 0; i < scenesRaw.length; i += 1) {
    const s = scenesRaw[i];
    const p = `scenes[${i}]`;
    if (!isPlainRecord(s)) throw new Error(`keshiki-overlay-invalid-bundle: ${p} must be an object`);
    if (s.scaleLevel !== KESHIKI_OVERLAY_ACTIVE_SCALE) {
      throw new Error(`keshiki-l0-scale-rejected: ${p}.scaleLevel must be ${KESHIKI_OVERLAY_ACTIVE_SCALE}`);
    }
    assertCommonRecordGuards(s, p);
    if (typeof s.sceneId !== 'string' || !s.sceneId.trim() || sceneById.has(s.sceneId)) {
      throw new Error(`keshiki-overlay-invalid-bundle: ${p}.sceneId invalid or duplicate`);
    }
    if (typeof s.modality !== 'string' || !s.modality.trim()) {
      throw new Error(`keshiki-overlay-invalid-bundle: ${p}.modality required`);
    }
    if (typeof s.piiGateStatus !== 'string' || !s.piiGateStatus.trim()) {
      throw new Error(`keshiki-overlay-pii-gate-failed: ${p}.piiGateStatus missing`);
    }
    if (STREETVIEW_MODALITIES.has(s.modality)) {
      if (!STREETVIEW_ALLOWED_PII.has(s.piiGateStatus)) {
        throw new Error(`keshiki-overlay-pii-gate-failed: ${p} street-view requires redacted-verified or metadata-only`);
      }
    } else if (!ALL_ALLOWED_PII.has(s.piiGateStatus)) {
      throw new Error(`keshiki-overlay-pii-gate-failed: ${p}.piiGateStatus invalid`);
    }
    if (typeof s.lat !== 'number' || !Number.isFinite(s.lat) || s.lat < -90 || s.lat > 90 || typeof s.lon !== 'number' || !Number.isFinite(s.lon) || s.lon < -180 || s.lon > 180) {
      throw new Error(`keshiki-overlay-invalid-bundle: ${p} invalid lat/lon`);
    }
    assertNullableFinite(s.cloudCoverPct, `${p}.cloudCoverPct`, { min: 0, max: 100 });
    assertNullableFinite(s.gsdMeters, `${p}.gsdMeters`, { gtMin: 0 });
    const bbox = parseBbox(s.bboxJson, s.lat, s.lon, `${p}.bboxJson`);
    sceneById.set(s.sceneId, { raw: s as unknown as KeshikiOverlaySceneInput, bbox });
  }

  const objectIds = new Set<string>();
  const objectCountByScene = new Map<string, number>();
  const validObjectsRaw: Array<{ raw: KeshikiOverlayObjectInput; bbox: SubEarthBbox; falsifiers: readonly string[] }> = [];
  for (let i = 0; i < objectsRaw.length; i += 1) {
    const o = objectsRaw[i];
    const p = `detectedObjects[${i}]`;
    if (!isPlainRecord(o)) throw new Error(`keshiki-overlay-invalid-bundle: ${p} must be an object`);
    if (o.scaleLevel !== KESHIKI_OVERLAY_ACTIVE_SCALE) {
      throw new Error(`keshiki-l0-scale-rejected: ${p}.scaleLevel must be ${KESHIKI_OVERLAY_ACTIVE_SCALE}`);
    }
    assertCommonRecordGuards(o, p);
    if (typeof o.objectId !== 'string' || !o.objectId.trim() || objectIds.has(o.objectId)) {
      throw new Error(`keshiki-overlay-invalid-bundle: ${p}.objectId invalid or duplicate`);
    }
    if (typeof o.sceneId !== 'string' || !sceneById.has(o.sceneId)) {
      throw new Error(`keshiki-overlay-invalid-bundle: ${p}.sceneId unknown`);
    }
    if (o.epistemicStatus !== 'hypothesis' || o.observedPromotion !== 'forbidden') {
      throw new Error(`keshiki-overlay-observed-promotion-forbidden: ${p}`);
    }
    if (o.verdictProhibited !== true || o.proposalOnly !== true || o.grantsAuthority !== false || o.dataEqualsAuthority !== false) {
      throw new Error(`keshiki-overlay-invalid-guardrail: ${p} missing mandatory authority flags`);
    }
    if (typeof o.lat !== 'number' || !Number.isFinite(o.lat) || o.lat < -90 || o.lat > 90 || typeof o.lon !== 'number' || !Number.isFinite(o.lon) || o.lon < -180 || o.lon > 180) {
      throw new Error(`keshiki-overlay-invalid-bundle: ${p} invalid lat/lon`);
    }
    assertNullableFinite(o.confidence, `${p}.confidence`, { min: 0, max: 1 });
    const bbox = parseBbox(o.bboxJson, o.lat, o.lon, `${p}.bboxJson`);
    const falsifiers = parseNonEmptyFalsifiers(o.falsifiersJson, `${p}.falsifiersJson`);
    objectIds.add(o.objectId);
    objectCountByScene.set(o.sceneId, (objectCountByScene.get(o.sceneId) ?? 0) + 1);
    validObjectsRaw.push({ raw: o as unknown as KeshikiOverlayObjectInput, bbox, falsifiers });
  }

  const linksByObject = new Map<string, KeshikiOverlayEntityLinkItem[]>();
  for (let i = 0; i < linksRaw.length; i += 1) {
    const k = linksRaw[i];
    const p = `entityLinks[${i}]`;
    if (!isPlainRecord(k)) throw new Error(`keshiki-overlay-invalid-bundle: ${p} must be an object`);
    assertCommonRecordGuards(k, p);
    if (typeof k.objectId !== 'string' || !objectIds.has(k.objectId)) {
      throw new Error(`keshiki-overlay-invalid-bundle: ${p}.objectId unknown`);
    }
    if (k.epistemicStatus !== 'hypothesis' || k.observedPromotion !== 'forbidden' || k.verdictProhibited !== true) {
      throw new Error(`keshiki-overlay-observed-promotion-forbidden: ${p}`);
    }
    const falsifiers = parseNonEmptyFalsifiers(k.falsifiersJson, `${p}.falsifiersJson`);
    const list = linksByObject.get(k.objectId) ?? [];
    list.push(Object.freeze({
      linkId: String(k.linkId),
      targetDomain: String(k.targetDomain),
      targetEntityId: String(k.targetEntityId),
      relationKind: String(k.relationKind),
      epistemicStatus: 'hypothesis' as const,
      observedPromotion: 'forbidden' as const,
      verdictProhibited: true as const,
      falsifiers,
      promptSha256: (k.promptSha256 as string | null) ?? null,
      evidenceDigest: String(k.evidenceDigest),
    }));
    linksByObject.set(k.objectId, list);
  }

  const changeDeltas: KeshikiOverlayChangeDelta[] = [];
  for (let i = 0; i < deltasRaw.length; i += 1) {
    const d = deltasRaw[i];
    const p = `changeDeltas[${i}]`;
    if (!isPlainRecord(d)) throw new Error(`keshiki-overlay-invalid-bundle: ${p} must be an object`);
    assertCommonRecordGuards(d, p);
    if (d.epistemicStatus !== 'hypothesis' || d.observedPromotion !== 'forbidden' || d.verdictProhibited !== true) {
      throw new Error(`keshiki-overlay-observed-promotion-forbidden: ${p}`);
    }
    const beforeScene = typeof d.beforeSceneId === 'string' ? sceneById.get(d.beforeSceneId) : undefined;
    const afterScene = typeof d.afterSceneId === 'string' ? sceneById.get(d.afterSceneId) : undefined;
    if (!beforeScene || !afterScene || d.beforeSceneId === d.afterSceneId) {
      throw new Error(`keshiki-overlay-invalid-bundle: ${p} invalid scene refs`);
    }
    const falsifiers = parseNonEmptyFalsifiers(d.falsifiersJson, `${p}.falsifiersJson`);
    changeDeltas.push(Object.freeze({
      id: `keshiki-delta:${String(d.deltaId)}`,
      deltaId: String(d.deltaId),
      beforeSceneId: beforeScene.raw.sceneId,
      afterSceneId: afterScene.raw.sceneId,
      changeKind: String(d.changeKind),
      sourcePosition: Object.freeze([beforeScene.raw.lon, beforeScene.raw.lat] as const),
      targetPosition: Object.freeze([afterScene.raw.lon, afterScene.raw.lat] as const),
      validFrom: String(d.validFrom),
      validTo: String(d.validTo),
      magnitudeScore: assertNullableFinite(d.magnitudeScore, `${p}.magnitudeScore`, { min: 0, max: 1 }),
      spectralDeltaNdvi: assertNullableFinite(d.spectralDeltaNdvi, `${p}.spectralDeltaNdvi`, { min: -2, max: 2 }),
      spectralDeltaNdbi: assertNullableFinite(d.spectralDeltaNdbi, `${p}.spectralDeltaNdbi`, { min: -2, max: 2 }),
      spectralDeltaNdwi: assertNullableFinite(d.spectralDeltaNdwi, `${p}.spectralDeltaNdwi`, { min: -2, max: 2 }),
      epistemicBadge: 'HYPOTHESIS' as const,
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
    }));
  }
  changeDeltas.sort((a, b) => compareStrings(a.deltaId, b.deltaId));

  const sortedScenesEntries = [...sceneById.values()].sort((a, b) =>
    compareStrings(a.raw.sceneId, b.raw.sceneId),
  );
  const plateauLinks: KeshikiOverlayPlateauMarker[] = [];
  const plateauCountByScene = new Map<string, number>();
  for (const entry of sortedScenesEntries) {
    const s = entry.raw;
    const eligible = STREETVIEW_MODALITIES.has(s.modality)
      ? new Set(['L-2', 'L-3'])
      : new Set(['L-1', 'L-2']);
    const distKm = haversineDistanceKm(s.lat, s.lon, TOKYO_STATION_CENTER.lat, TOKYO_STATION_CENTER.lon);
    const inCorridor =
      bboxesIntersect(entry.bbox, TOKYO_BAY_TO_STATION_CORRIDOR_BBOX)
      && distKm <= plateauCorridorRadiusKm;
    let count = 0;
    for (const tile of PINNED_PLATEAU_TILES) {
      if (!eligible.has(tile.scaleId)) continue;
      const direct = bboxesIntersect(entry.bbox, tile.bbox);
      if (!direct && !inCorridor) continue;
      const scaleId = tile.scaleId as 'L-1' | 'L-2' | 'L-3';
      plateauLinks.push(Object.freeze({
        descriptorId: `plateau-link:${s.sceneId}:${tile.id}`,
        sourceSceneId: s.sceneId,
        sourceModality: s.modality,
        sourceScaleLevel: KESHIKI_OVERLAY_ACTIVE_SCALE,
        position: Object.freeze([s.lon, s.lat] as const),
        targetAnchorPosition: Object.freeze([TOKYO_STATION_CENTER.lon, TOKYO_STATION_CENTER.lat] as const),
        targetRegion: 'tokyo-station-marunouchi' as const,
        targetTileId: tile.id,
        requiresScaleTransitionTo: scaleId,
        targetViewScale: PLATEAU_VIEW_SCALE_BY_ID[scaleId],
        targetTileCid: tile.cid,
        targetTileIpfsPath: tile.url,
        targetTileCompressedSha256: tile.compressedSha256,
        targetTileRawSha256: tile.rawSha256,
        targetTileReceiptCid: tile.receiptCid,
        targetFeaturedAnchorRids: PLATEAU_ANCHOR_RIDS_BY_SCALE[scaleId],
        spatialJoinKind: direct ? 'direct-bbox-intersection' as const : 'tokyo-bay-corridor-proximity' as const,
        eagerLoadSubEarth: false as const,
        payloadLoaded: false as const,
        epistemicBadge: 'HYPOTHESIS' as const,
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
      count += 1;
    }
    plateauCountByScene.set(s.sceneId, count);
  }
  plateauLinks.sort((a, b) => compareStrings(a.descriptorId, b.descriptorId));

  const scenes: KeshikiOverlaySceneFootprint[] = sortedScenesEntries.map((entry) => {
    const s = entry.raw;
    return Object.freeze({
      id: `keshiki-scene:${s.sceneId}`,
      sceneId: s.sceneId,
      rid: `${KESHIKI_OVERLAY_RID_PREFIX}scene.${s.sceneId}`,
      modality: s.modality,
      sourceId: s.sourceId,
      scaleLevel: KESHIKI_OVERLAY_ACTIVE_SCALE,
      lat: s.lat,
      lon: s.lon,
      position: Object.freeze([s.lon, s.lat] as const),
      bbox: entry.bbox,
      footprintPolygon: bboxToPolygonRing(entry.bbox),
      capturedAt: s.capturedAt,
      cloudCoverPct: s.cloudCoverPct ?? null,
      gsdMeters: s.gsdMeters ?? null,
      piiGateStatus: s.piiGateStatus,
      dataOrigin: s.dataOrigin,
      detectedObjectCount: objectCountByScene.get(s.sceneId) ?? 0,
      linkedPlateauCount: plateauCountByScene.get(s.sceneId) ?? 0,
    });
  });

  const objects: KeshikiOverlayObjectNode[] = validObjectsRaw
    .sort((a, b) => compareStrings(a.raw.objectId, b.raw.objectId))
    .map(({ raw: o, bbox, falsifiers }) => {
      const scene = sceneById.get(o.sceneId)!.raw;
      const entityLinks = (linksByObject.get(o.objectId) ?? []).sort((a, b) =>
        compareStrings(a.linkId, b.linkId),
      );
      return Object.freeze({
        id: `keshiki-object:${o.objectId}`,
        objectId: o.objectId,
        sceneId: o.sceneId,
        rid: `${KESHIKI_OVERLAY_RID_PREFIX}object.${o.objectId}`,
        objectClass: o.objectClass,
        detectorId: o.detectorId,
        sceneModality: scene.modality,
        scenePiiGateStatus: scene.piiGateStatus,
        scaleLevel: KESHIKI_OVERLAY_ACTIVE_SCALE,
        lat: o.lat,
        lon: o.lon,
        position: Object.freeze([o.lon, o.lat] as const),
        bbox,
        confidence: o.confidence ?? null,
        dataOrigin: scene.dataOrigin,
        capturedAt: scene.capturedAt,
        epistemicBadge: 'HYPOTHESIS' as const,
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
        entityLinks: Object.freeze(entityLinks),
        inputsDigest: o.inputsDigest,
      });
    });

  const anchorLat = sortedScenesEntries.length > 0
    ? roundTo(sortedScenesEntries.reduce((acc, e) => acc + e.raw.lat, 0) / sortedScenesEntries.length, 6)
    : roundTo(TOKYO_STATION_CENTER.lat, 6);
  const anchorLon = sortedScenesEntries.length > 0
    ? roundTo(sortedScenesEntries.reduce((acc, e) => acc + e.raw.lon, 0) / sortedScenesEntries.length, 6)
    : roundTo(TOKYO_STATION_CENTER.lon, 6);

  const reconstructions: KeshikiOverlayReconstructionAnchor[] = [];
  for (let i = 0; i < reconsRaw.length; i += 1) {
    const r = reconsRaw[i];
    const p = `reconstructions[${i}]`;
    if (!isPlainRecord(r)) throw new Error(`keshiki-overlay-invalid-bundle: ${p} must be an object`);
    assertCommonRecordGuards(r, p);
    if (typeof r.piiGateStatus !== 'string' || !ALL_ALLOWED_PII.has(r.piiGateStatus)) {
      throw new Error(`keshiki-overlay-pii-gate-failed: ${p}.piiGateStatus invalid`);
    }
    if (r.epistemicStatus !== 'hypothesis' || r.observedPromotion !== 'forbidden' || r.verdictProhibited !== true) {
      throw new Error(`keshiki-overlay-observed-promotion-forbidden: ${p}`);
    }
    if (r.splatCount !== null && (typeof r.splatCount !== 'number' || !Number.isInteger(r.splatCount) || r.splatCount < 0)) {
      throw new Error(`keshiki-overlay-invalid-number: ${p}.splatCount must be non-negative integer or null`);
    }
    const falsifiers = parseNonEmptyFalsifiers(r.falsifiersJson, `${p}.falsifiersJson`);
    reconstructions.push(Object.freeze({
      id: `keshiki-recon:${String(r.artifactId)}`,
      artifactId: String(r.artifactId),
      sceneGroupId: String(r.sceneGroupId),
      method: String(r.method),
      splatCount: (r.splatCount as number | null) ?? null,
      format: String(r.format),
      executionPlane: String(r.executionPlane),
      piiGateStatus: r.piiGateStatus,
      legacyOriginRef: (r.legacyOriginRef as string | null) ?? null,
      lat: anchorLat,
      lon: anchorLon,
      position: Object.freeze([anchorLon, anchorLat] as const),
      epistemicBadge: 'HYPOTHESIS' as const,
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
    }));
  }
  reconstructions.sort((a, b) => compareStrings(a.artifactId, b.artifactId));

  return {
    scenes: Object.freeze(scenes),
    objects: Object.freeze(objects),
    changeDeltas: Object.freeze(changeDeltas),
    reconstructions: Object.freeze(reconstructions),
    plateauLinks: Object.freeze(plateauLinks),
  };
}

// ── Public Scale Bridge, Lazy Transition Hook, Object View & Overlay Builder ─

/** Maps UnifiedScaleId (`tokyo-street`..`cosmos`) to Keshiki scaleLevel token. */
export function unifiedScaleToKeshikiScaleLevel(
  scale: UnifiedScaleId | CosmicScaleId,
): 'L-3' | 'L-2' | 'L-1' | 'L0-earth-surface' | 'L1-earth-moon' | 'L2-solar-system' | 'L3-milky-way' | 'L4-cosmos' {
  if (scale === 'tokyo-street') return 'L-3';
  if (scale === 'tokyo-district') return 'L-2';
  if (scale === 'tokyo-city') return 'L-1';
  if (scale === 'earth') return 'L0-earth-surface';
  if (scale === 'earth-moon') return 'L1-earth-moon';
  if (scale === 'solar-system') return 'L2-solar-system';
  if (scale === 'milky-way') return 'L3-milky-way';
  return 'L4-cosmos';
}

/**
 * Pure proposal-only scale-transition descriptor for navigating from an L0
 * Keshiki marker to a pinned PLATEAU L-1..L-3 tile. Performs ZERO I/O.
 */
export function requestPlateauScaleTransition(
  descriptor: Pick<
    KeshikiOverlayPlateauMarker,
    | 'requiresScaleTransitionTo'
    | 'targetViewScale'
    | 'targetTileId'
    | 'targetTileCid'
    | 'targetTileIpfsPath'
    | 'targetTileCompressedSha256'
    | 'targetTileRawSha256'
  >,
): KeshikiPlateauTransitionRequest {
  const frame = SUB_EARTH_SCALE_FRAMES[descriptor.targetViewScale];
  return Object.freeze({
    targetScale: descriptor.requiresScaleTransitionTo,
    targetViewScale: descriptor.targetViewScale,
    targetFrameId: frame.frameId,
    targetTileId: descriptor.targetTileId,
    targetTileCid: descriptor.targetTileCid,
    targetTileIpfsPath: descriptor.targetTileIpfsPath,
    targetTileCompressedSha256: descriptor.targetTileCompressedSha256,
    targetTileRawSha256: descriptor.targetTileRawSha256,
    twoPinVerificationRequired: true as const,
    eagerLoadSubEarth: false as const,
    payloadLoaded: false as const,
    proposalOnly: true as const,
    grantsAuthority: false as const,
    dataEqualsAuthority: false as const,
  });
}

/** Builds a Palantir-compatible Object View card descriptor for a Keshiki object hypothesis. */
export function buildKeshikiObjectViewCard(
  obj: KeshikiOverlayObjectNode,
  scene: KeshikiOverlaySceneFootprint,
  deltas: readonly KeshikiOverlayChangeDelta[],
  plateauLinks: readonly KeshikiOverlayPlateauMarker[],
  theme: YataverseTheme = 'paper',
): KeshikiObjectViewCardDescriptor {
  const palette = KESHIKI_INK_WASHI_PALETTE[theme];
  const relatedChangeDeltas = deltas.filter(
    (d) => d.beforeSceneId === obj.sceneId || d.afterSceneId === obj.sceneId,
  );
  const scenePlateauLinks = plateauLinks.filter((p) => p.sourceSceneId === obj.sceneId);

  return Object.freeze({
    objectType: 'DetectedObjectHypothesis' as const,
    rid: obj.rid,
    objectId: obj.objectId,
    sceneId: obj.sceneId,
    title: `${obj.objectClass} (${obj.objectId})`,
    epistemicBanner: Object.freeze({
      badge: 'HYPOTHESIS' as const,
      status: 'hypothesis' as const,
      observedPromotion: 'forbidden' as const,
      dataEqualsAuthority: false as const,
      authorityNotice: KESHIKI_AUTHORITY_NOTICE,
      accentHex: palette.vermilionHex,
    }),
    geoAnchor: Object.freeze({
      lat: obj.lat,
      lon: obj.lon,
      scaleLevel: KESHIKI_OVERLAY_ACTIVE_SCALE,
      modality: obj.sceneModality,
      piiGateStatus: obj.scenePiiGateStatus,
    }),
    detectionMeta: Object.freeze({
      objectClass: obj.objectClass,
      detectorId: obj.detectorId,
      dataOrigin: obj.dataOrigin,
      capturedAt: obj.capturedAt,
      confidence: obj.confidence,
      confidenceLabel: obj.confidence === null ? 'unmeasured' : `${Math.round(obj.confidence * 100)}%`,
      cloudCoverPct: scene.cloudCoverPct,
      gsdMeters: scene.gsdMeters,
    }),
    entityLinks: obj.entityLinks,
    relatedChangeDeltas: Object.freeze(relatedChangeDeltas),
    plateauCrossScaleLinks: Object.freeze(scenePlateauLinks),
    falsifiers: obj.falsifiers,
    guardrails: KESHIKI_OVERLAY_GUARDRAILS,
  });
}

/**
 * Scale-gated browser-safe deck.gl `_GlobeView` overlay builder for Keshiki L0 imagery.
 *
 * Returns `{ active: false, layers: [], loadedScaleLevels: [], eagerLoadSubEarth: false }`
 * immediately whenever `activeScale !== "L0-earth-surface"` (zero reads, zero compute).
 */
export function buildKeshikiImageryOverlay(
  input: BuildKeshikiImageryOverlayInput,
): KeshikiImageryOverlayResult {
  const projectionMode: EarthMapProjectionMode = input.projectionMode ?? DEFAULT_EARTH_MAP_PROJECTION;
  const deckView: '_GlobeView' | 'MapView' = projectionMode === 'globe' ? '_GlobeView' : 'MapView';
  const theme: YataverseTheme = input.theme ?? 'paper';

  // Strict Cosmic-Scale Lazy LOD short-circuit: ZERO bundle reads & ZERO compute off L0.
  if (input.activeScale !== KESHIKI_OVERLAY_ACTIVE_SCALE) {
    return Object.freeze({
      schemaVersion: KESHIKI_OVERLAY_SCHEMA_VERSION,
      active: false as const,
      activeScale: input.activeScale,
      requiredScale: KESHIKI_OVERLAY_ACTIVE_SCALE,
      loadedScaleLevels: Object.freeze([] as const),
      eagerLoadSubEarth: false as const,
      defaultProjection: KESHIKI_OVERLAY_DEFAULT_PROJECTION,
      projectionMode,
      deckView,
      basemapMode: KESHIKI_OVERLAY_BASEMAP_MODE,
      basemapIpfsPaths: BASEMAP_IPFS_PATHS,
      theme,
      layers: Object.freeze([] as const),
      computedScenes: 0 as const,
      computedObjects: 0 as const,
      computedDeltas: 0 as const,
      computedReconstructions: 0 as const,
      computedPlateauLinks: 0 as const,
      scenes: Object.freeze([] as const),
      objects: Object.freeze([] as const),
      changeDeltas: Object.freeze([] as const),
      reconstructions: Object.freeze([] as const),
      plateauLinks: Object.freeze([] as const),
      objectViewCard: null,
      guardrails: KESHIKI_OVERLAY_GUARDRAILS,
    });
  }

  const rawBundle = input.bundle ?? input.getBundle?.();
  if (!rawBundle) {
    throw new Error('keshiki-overlay-missing-bundle: L0 overlay requires bundle or getBundle');
  }

  const radiusKm = input.plateauCorridorRadiusKm ?? DEFAULT_PLATEAU_CORRIDOR_RADIUS_KM;
  if (typeof radiusKm !== 'number' || !Number.isFinite(radiusKm) || radiusKm < 0) {
    throw new Error('keshiki-overlay-invalid-radius: plateauCorridorRadiusKm must be non-negative finite number');
  }

  const { scenes, objects, changeDeltas, reconstructions, plateauLinks } =
    validateAndProjectOverlayBundle(rawBundle, radiusKm);
  const palette = KESHIKI_INK_WASHI_PALETTE[theme];

  const layers: KeshikiDeckLayerDescriptor[] = [
    Object.freeze({
      id: 'keshiki-l0-scene-footprints',
      layerType: 'PolygonLayer' as const,
      deckView,
      theme,
      pickable: true as const,
      data: scenes,
      props: Object.freeze({
        filled: true,
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: 1.5,
        getFillColor: palette.cobaltFillRgba,
        getLineColor: palette.cobaltRgba,
        getPolygon: (s: KeshikiOverlaySceneFootprint) => s.footprintPolygon,
      }),
    }),
    Object.freeze({
      id: 'keshiki-l0-detected-objects',
      layerType: 'ScatterplotLayer' as const,
      deckView,
      theme,
      pickable: true as const,
      data: objects,
      props: Object.freeze({
        radiusUnits: 'pixels',
        filled: true,
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: 1.75,
        getFillColor: palette.inkRgba,
        getLineColor: (o: KeshikiOverlayObjectNode) => (
          o.confidence === null ? palette.mutedRgba : palette.vermilionRgba
        ),
        getPosition: (o: KeshikiOverlayObjectNode) => o.position,
        getRadius: (o: KeshikiOverlayObjectNode) => (
          input.selectedObjectId === o.objectId
            ? 8
            : o.confidence === null
              ? 6
              : 5 + Math.round(o.confidence * 5)
        ),
        epistemicBadge: 'HYPOTHESIS',
      }),
    }),
    Object.freeze({
      id: 'keshiki-l0-change-deltas',
      layerType: 'ArcLayer' as const,
      deckView,
      theme,
      pickable: true as const,
      data: changeDeltas,
      props: Object.freeze({
        greatCircle: projectionMode === 'globe',
        widthUnits: 'pixels',
        getSourcePosition: (d: KeshikiOverlayChangeDelta) => d.sourcePosition,
        getTargetPosition: (d: KeshikiOverlayChangeDelta) => d.targetPosition,
        getWidth: (d: KeshikiOverlayChangeDelta) => (
          d.magnitudeScore === null ? 1.5 : 1.5 + Math.round(d.magnitudeScore * 2)
        ),
        getSourceColor: palette.vermilionRgba,
        getTargetColor: palette.inkRgba,
        epistemicBadge: 'HYPOTHESIS',
      }),
    }),
    Object.freeze({
      id: 'keshiki-l0-3dgs-reconstructions',
      layerType: 'ScatterplotLayer' as const,
      deckView,
      theme,
      pickable: true as const,
      data: reconstructions,
      props: Object.freeze({
        radiusUnits: 'pixels',
        filled: true,
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: 2,
        getFillColor: palette.tealFillRgba,
        getLineColor: palette.tealRgba,
        getPosition: (r: KeshikiOverlayReconstructionAnchor) => r.position,
        getRadius: 12,
        epistemicBadge: 'HYPOTHESIS',
      }),
    }),
    Object.freeze({
      id: 'keshiki-l0-plateau-cross-scale-markers',
      layerType: 'ScatterplotLayer' as const,
      deckView,
      theme,
      pickable: true as const,
      data: plateauLinks,
      props: Object.freeze({
        radiusUnits: 'pixels',
        filled: true,
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: 2,
        getFillColor: palette.ochreFillRgba,
        getLineColor: palette.ochreRgba,
        getPosition: (p: KeshikiOverlayPlateauMarker) => p.position,
        getRadius: (p: KeshikiOverlayPlateauMarker) => (
          p.requiresScaleTransitionTo === 'L-3'
            ? 8
            : p.requiresScaleTransitionTo === 'L-2'
              ? 10
              : 12
        ),
        eagerLoadSubEarth: false,
        payloadLoaded: false,
        epistemicBadge: 'HYPOTHESIS',
      }),
    }),
  ];

  let targetObj: KeshikiOverlayObjectNode | null = null;
  if (input.selectedObjectId === null) {
    targetObj = null;
  } else if (typeof input.selectedObjectId === 'string') {
    targetObj = objects.find((o) => o.objectId === input.selectedObjectId) ?? null;
  } else {
    targetObj = objects[0] ?? null;
  }
  const targetScene = targetObj ? scenes.find((s) => s.sceneId === targetObj.sceneId) ?? null : null;
  const objectViewCard = targetObj && targetScene
    ? buildKeshikiObjectViewCard(targetObj, targetScene, changeDeltas, plateauLinks, theme)
    : null;

  return Object.freeze({
    schemaVersion: KESHIKI_OVERLAY_SCHEMA_VERSION,
    active: true as const,
    activeScale: KESHIKI_OVERLAY_ACTIVE_SCALE,
    requiredScale: KESHIKI_OVERLAY_ACTIVE_SCALE,
    loadedScaleLevels: Object.freeze([KESHIKI_OVERLAY_ACTIVE_SCALE] as const),
    eagerLoadSubEarth: false as const,
    defaultProjection: KESHIKI_OVERLAY_DEFAULT_PROJECTION,
    projectionMode,
    deckView,
    basemapMode: KESHIKI_OVERLAY_BASEMAP_MODE,
    basemapIpfsPaths: BASEMAP_IPFS_PATHS,
    theme,
    layers: Object.freeze(layers),
    computedScenes: scenes.length,
    computedObjects: objects.length,
    computedDeltas: changeDeltas.length,
    computedReconstructions: reconstructions.length,
    computedPlateauLinks: plateauLinks.length,
    scenes,
    objects,
    changeDeltas,
    reconstructions,
    plateauLinks,
    objectViewCard,
    guardrails: KESHIKI_OVERLAY_GUARDRAILS,
  });
}
