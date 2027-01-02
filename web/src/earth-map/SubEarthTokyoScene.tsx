// AWAI-4801 + AWAI-5045: Single persistent deck.gl 9.4.2 MapView across L-0.5 <-> L-3
// (Japan Archipelago -> Tokyo Metro -> Central Tokyo / 250m Flow -> PLATEAU 3D -> Block/Underground -> Street/Vehicles).
// Zero scene teardown, continuous pitch ramp (0° -> 18° -> 38° -> 52° -> 58° -> 64°),
// 0.35 log10 smoothstep cross-fade, smooth 3D building rise (0 -> 1), persistent parent backdrop
// (Japan, Tokyo Bay, Sumida/Nihonbashi rivers, rail corridors, Imperial Palace moat), and all 6
// dynamic urban/mobility overlays (JMA weather, events, k>=15 flow, underground, traffic, vehicles).
// ZERO external map tiles, ZERO node:* imports, ZERO external network requests.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentType, ReactElement } from 'react';
import type { YataverseTheme } from '../atg/theme.mjs';
import type {
  DynamicVehicleRecord,
  HumanFlowMeshCell,
  RoadLinkTelemetry,
  UndergroundPassageRecord,
  UrbanEventRecord,
} from '../../../ontology/sub-earth/seamless-mobility-ontology.mts';
import {
  JAPAN_ARCHIPELAGO_COASTLINE_POLYGONS,
  SEAMLESS_BAND_SPEC_MAP,
  SUMIDA_NIHONBASHI_WATERWAYS,
  TOKYO_BAY_WATER_POLYGON,
  computeSeamlessScaleBlend,
  viewSpanKmFromMapZoom,
  type SeamlessScaleBandId,
} from './seamless-scale-controller.mts';
import type {
  BridgeGeoLine,
  BridgeJapanAnchor,
  BridgeLMinus05JapanPayload,
  BridgeLMinus15WardPayload,
  BridgeLMinus25UndergroundPayload,
  DynamicSnapshotApiResponse,
} from './dynamic-mobility-loader.mts';
import type {
  L1RailCorridor,
  L1RoadArtery,
  L1ZoningDistrict,
  L2PlateauBuilding,
  L3StreetObject,
  L3StreetViewScene,
  SubEarthL1CityPayload,
  SubEarthL2BuildingsPayload,
  SubEarthL3StreetPayload,
} from './sub-earth-loader.mts';
import type {
  BuildingStoreySlice,
  BuildingsIndexPayload,
  SingleBuildingBimPackPayload,
} from '../../../ontology/sub-earth/building-bim-lifecycle-ontology.mts';
import {
  BIM_STOREY_FILTER_IDS,
  BIM_STOREY_FILTER_LABELS,
  BIM_TIER_BILINGUAL_TOOLTIPS,
  filterBimStoreysBySlice,
  scaleFootprintAroundCenter,
  type BimStoreyFilterId,
} from './building-bim-loader.mts';
import {
  FALLBACK_COUNTRY_SAMPLE_COORDS,
  GLOBAL_BUILDING_SHORT_LABELS,
  GLOBAL_CITY_UI_DESCRIPTORS,
  GLOBAL_FLAGSHIP_REGIONS,
  INTERNATIONAL_CITY_WATER_BACKDROPS,
  buildCityGridPaths,
  buildCityGroundPlate,
  buildCityUrbanContextBlocks,
  computeUnifiedBimMepPlacements,
  getGlobalRegionDescriptor,
  isValidGlobalInternationalRegionId,
  normalizeGlobalBuildingToUnified,
  normalizeTokyoPackToUnified,
  type GlobalBuildingId,
  type GlobalBuildingIndexEntry,
  type GlobalBuildingRecord,
  type GlobalFlagshipRegionId,
  type GlobalRegionOrFallbackId,
  type UnifiedBimEquipmentRow,
  type UnifiedBimMepPlacement,
  type UnifiedBuildingBimScenePack,
} from './global-region-loader.mts';
import type { SubEarthVertexWhatIfResult } from './sub-earth-vertex-whatif.mts';
import {
  TOKYO_TRAFFIC_LINK_POLYLINES,
  computeBotArcPulseDots,
  computeJmaWindDriftVectors,
  computeTokyoHumanFlowBreathing,
  computeTokyoRidershipCorridors,
  computeTokyoRidershipFlowParticles,
  computeTokyoTrafficFlowParticles,
  type BotArcPulseDot,
  type TokyoFlowDot,
  type TokyoHumanFlowBreathRing,
  type TokyoRidershipCorridor,
} from './living-map.mts';
import type { LivingBotIngestArc } from './living-map-contracts.mts';
import type { ActivityLedgerEntry } from '../../../ontology/realtime/activity-ledger-ontology.mts';

type DeckLayersMap = Record<string, new (props: Record<string, unknown>) => unknown>;
type DeckCoreMap = Record<string, unknown>;

export interface DynamicOverlayToggles {
  readonly weather: boolean;
  readonly events: boolean;
  readonly humanFlow: boolean;
  readonly underground: boolean;
  readonly traffic: boolean;
  readonly vehicles: boolean;
}

export interface SubEarthCameraTelemetry {
  readonly zoom: number;
  readonly pitch: number;
  readonly bearing: number;
  readonly longitude: number;
  readonly latitude: number;
  readonly buildingElevationScale: number;
  readonly primaryBand: SeamlessScaleBandId;
  readonly log10Km: number;
  readonly isUserZoom?: boolean;
}

export interface SubEarthTokyoSceneProps {
  readonly activeBand: SeamlessScaleBandId;
  readonly activeRegionId?: GlobalRegionOrFallbackId;
  readonly theme: YataverseTheme;
  readonly webGlOk: boolean;
  readonly DeckGLComponent: ComponentType<Record<string, unknown>> | null;
  readonly layersModule: DeckLayersMap | null;
  readonly coreModule: DeckCoreMap | null;
  readonly japanGeoFeatures?: ReadonlyArray<Record<string, unknown>> | null;
  readonly worldGeoFeatures?: ReadonlyArray<Record<string, unknown>> | null;
  readonly lMinus05Data: BridgeLMinus05JapanPayload | null;
  readonly l1Data: SubEarthL1CityPayload | null;
  readonly lMinus15Data: BridgeLMinus15WardPayload | null;
  readonly l2Data: SubEarthL2BuildingsPayload | null;
  readonly lMinus25Data: BridgeLMinus25UndergroundPayload | null;
  readonly l3Data: SubEarthL3StreetPayload | null;
  readonly dynamicSnapshot: DynamicSnapshotApiResponse | null;
  readonly overlays: DynamicOverlayToggles;
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
  readonly error: string | null;
  readonly verifiedTileIds: readonly string[];
  readonly piiGateBadgeStatus: 'redacted-verified' | 'not-applicable-cadastre' | null;
  readonly selectedRid: string | null;
  readonly vertexOpen: boolean;
  readonly sqlOpen?: boolean;
  readonly vertexHighlight: SubEarthVertexWhatIfResult | null;
  readonly cameraCommandNonce: number;
  readonly cameraCommandTarget?: {
    readonly longitude: number;
    readonly latitude: number;
    readonly zoom: number;
    readonly pitch: number;
    readonly bearing: number;
    readonly animate?: boolean;
  } | null;
  readonly buildingsIndex?: BuildingsIndexPayload | null;
  readonly globalBuildingsIndex?: readonly GlobalBuildingIndexEntry[] | null;
  readonly selectedBimBuildingId?: GlobalBuildingId | null;
  readonly activeBimPack?: SingleBuildingBimPackPayload | null;
  readonly activeGlobalBuilding?: GlobalBuildingRecord | null;
  readonly fallbackCountryIso2?: string;
  readonly fallbackNearestHubId?: GlobalFlagshipRegionId;
  readonly loadedFlagshipRegionCount?: number;
  readonly bimStoreyFilter?: BimStoreyFilterId;
  readonly bimShowMep?: boolean;
  readonly livingMotionEnabled?: boolean;
  readonly reducedMotion?: boolean;
  readonly showBotArcs?: boolean;
  readonly botArcs?: readonly LivingBotIngestArc[];
  readonly botEntriesById?: ReadonlyMap<string, ActivityLedgerEntry>;
  readonly selectedBotEntryId?: string | null;
  readonly onSelectBotEntry?: (entryId: string) => void;
  readonly onSelectRegion?: (regionId: GlobalRegionOrFallbackId) => void;
  readonly onSelectBimBuilding?: (id: GlobalBuildingId | null) => void;
  readonly onChangeBimStoreyFilter?: (filter: BimStoreyFilterId) => void;
  readonly onToggleBimShowMep?: () => void;
  readonly onSelectBimMepAsset?: (asset: UnifiedBimEquipmentRow) => void;
  readonly onPersistentMapViewMount?: () => void;
  readonly onCameraTelemetryChange?: (t: SubEarthCameraTelemetry) => void;
  readonly onSelectObject: (rid: string, meta?: { label: string; kind: string; building?: L2PlateauBuilding; streetObj?: L3StreetObject }) => void;
  readonly onWebGlError: () => void;
}
export type GlobalSubEarthSceneProps = SubEarthTokyoSceneProps;

interface SubEarthViewState {
  longitude: number;
  latitude: number;
  zoom: number;
  pitch: number;
  bearing: number;
  transitionDuration?: number;
  transitionInterpolator?: unknown;
}

const PLATE_BOUNDS = {
  minLon: 138.85,
  minLat: 35.15,
  maxLon: 140.55,
  maxLat: 36.25,
};

const DRAFTING_PLATE_POLY: ReadonlyArray<[number, number]> = [
  [PLATE_BOUNDS.minLon, PLATE_BOUNDS.minLat],
  [PLATE_BOUNDS.maxLon, PLATE_BOUNDS.minLat],
  [PLATE_BOUNDS.maxLon, PLATE_BOUNDS.maxLat],
  [PLATE_BOUNDS.minLon, PLATE_BOUNDS.maxLat],
  [PLATE_BOUNDS.minLon, PLATE_BOUNDS.minLat],
];

// Global sea plate for persistent MapView so zero dark canvas void appears anywhere on Earth.
const GLOBAL_SEA_PLATE_POLY: ReadonlyArray<[number, number]> = [
  [-179.9, -84],
  [179.9, -84],
  [179.9, 84],
  [-179.9, 84],
  [-179.9, -84],
];

// Wide Pacific/Japan backdrop sea plate for L-0.5 so zero dark canvas void appears.
const JAPAN_SEA_PLATE_POLY: ReadonlyArray<[number, number]> = [
  [118, 22],
  [156, 22],
  [156, 50],
  [118, 50],
  [118, 22],
];

// Tokyo Imperial Palace moat architectural reference band west of Marunouchi.
const IMPERIAL_MOAT_POLY: ReadonlyArray<[number, number]> = [
  [139.7495, 35.6730],
  [139.7568, 35.6745],
  [139.7592, 35.6805],
  [139.7604, 35.6870],
  [139.7590, 35.6908],
  [139.7510, 35.6915],
  [139.7475, 35.6820],
  [139.7495, 35.6730],
];

const ARCHITECTURAL_GRID_PATHS: ReadonlyArray<{ path: [number, number][] }> = (() => {
  const lines: Array<{ path: [number, number][] }> = [];
  const dLon = 0.0022;
  const dLat = 0.0018;
  for (let lon = 139.71; lon <= 139.83; lon += dLon) {
    lines.push({ path: [[lon, 35.63], [lon, 35.73]] });
  }
  for (let lat = 35.63; lat <= 35.73; lat += dLat) {
    lines.push({ path: [[139.71, lat], [139.83, lat]] });
  }
  return lines;
})();

const REGIONAL_GRID_PATHS: ReadonlyArray<{ path: [number, number][] }> = (() => {
  const lines: Array<{ path: [number, number][] }> = [];
  for (let lon = 126; lon <= 148; lon += 2) {
    lines.push({ path: [[lon, 25], [lon, 47]] });
  }
  for (let lat = 26; lat <= 46; lat += 2) {
    lines.push({ path: [[124, lat], [150, lat]] });
  }
  return lines;
})();

const TRAFFIC_LINK_POLYLINES = TOKYO_TRAFFIC_LINK_POLYLINES;

const PRIORITY_L2_BUILDING_SLUGS = new Set([
  'bldg-tokyo-station-marunouchi',
  'bldg-marubiru',
  'bldg-shin-marubiru',
  'bldg-jp-tower-kitte',
  'bldg-grantokyo-north',
  'bldg-midtown-yaesu',
  'bldg-yaesu-2-mid-redev-tower',
  'bldg-torch-tower-block',
  'bldg-otemachi-fin-city-north',
]);

const SHORT_BUILDING_LABELS: Readonly<Record<string, string>> = Object.freeze({
  'bldg-tokyo-station-marunouchi': '東京駅丸の内駅舎 45m',
  'bldg-marubiru': '丸ビル 179m',
  'bldg-shin-marubiru': '新丸ビル 198m',
  'bldg-jp-tower-kitte': 'JPタワー / KITTE 200m',
  'bldg-grantokyo-north': 'グラントウキョウ N 205m',
  'bldg-midtown-yaesu': 'ミッドタウン八重洲 240m',
  'bldg-yaesu-2-mid-redev-tower': '八重洲二丁目中地区 227m',
  'bldg-torch-tower-block': 'Torch Tower 街区 385m',
  'bldg-otemachi-fin-city-north': '大手町FC ノース 154m',
});

const SHORT_POSE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  'scene-marunouchi-square': '丸の内中央口',
  'scene-gyoko-dori': '行幸通り',
  'scene-naka-dori': '丸の内仲通り',
  'scene-yaesu-sotobori': '外堀通り・八重洲口',
  'scene-yaesu-2-redev': '八重洲二丁目再開発',
});

function ridSlug(rid: string): string {
  const parts = rid.split('.');
  return parts[parts.length - 1] ?? rid;
}

function a255(alpha01: number): number {
  return Math.max(0, Math.min(255, Math.round(alpha01 * 255)));
}

function buildZoningPolygon(d: L1ZoningDistrict): Array<[number, number]> {
  const [cx, cy] = d.center;
  let hw = 0.0021;
  let hh = 0.00145;
  if (d.rid.endsWith('zone-yaesu-1-2')) {
    hw = 0.0028;
    hh = 0.0034;
  } else if (d.rid.endsWith('zone-otemachi-1') || d.rid.endsWith('zone-otemachi-2')) {
    hw = 0.0024;
    hh = 0.0017;
  }
  const rad = (16 * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const raw: Array<[number, number]> = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
    [-hw, -hh],
  ];
  return raw.map(([dx, dy]) => [
    cx + dx * cos - dy * sin * 0.82,
    cy + dx * sin * 1.12 + dy * cos,
  ]);
}

function buildRectAround(lon: number, lat: number, halfW: number, halfH: number, bearingDeg = 17): Array<[number, number]> {
  const mPerDegLat = 110_950;
  const mPerDegLon = 111_320 * Math.cos((lat * Math.PI) / 180);
  const rad = (bearingDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const pts: Array<[number, number]> = [
    [-halfW, -halfH],
    [halfW, -halfH],
    [halfW, halfH],
    [-halfW, halfH],
    [-halfW, -halfH],
  ];
  return pts.map(([dx, dy]) => [
    lon + (dx * cos - dy * sin) / mPerDegLon,
    lat + (dx * sin + dy * cos) / mPerDegLat,
  ]);
}

function buildCameraConePolygon(scene: L3StreetViewScene, rangeMeters = 64): Array<[number, number]> {
  const mPerDegLat = 110_950;
  const mPerDegLon = 111_320 * Math.cos((scene.lat * Math.PI) / 180);
  const headingRad = ((90 - scene.headingDeg) * Math.PI) / 180;
  const halfFov = ((scene.fovDeg ?? 70) * 0.36 * Math.PI) / 180;
  const pts: Array<[number, number]> = [[scene.lon, scene.lat]];
  const steps = 6;
  for (let i = 0; i <= steps; i += 1) {
    const a = headingRad - halfFov + (2 * halfFov * i) / steps;
    pts.push([
      scene.lon + (Math.cos(a) * rangeMeters) / mPerDegLon,
      scene.lat + (Math.sin(a) * rangeMeters) / mPerDegLat,
    ]);
  }
  pts.push([scene.lon, scene.lat]);
  return pts;
}

function buildDashedCircleSegments(
  lon: number,
  lat: number,
  radiusMeters: number,
  altMeters = 4,
  dashCount = 12,
): Array<{ path: Array<[number, number, number]> }> {
  const mPerDegLat = 110_950;
  const mPerDegLon = 111_320 * Math.cos((lat * Math.PI) / 180);
  const segs: Array<{ path: Array<[number, number, number]> }> = [];
  const step = (Math.PI * 2) / dashCount;
  for (let i = 0; i < dashCount; i += 1) {
    const a0 = i * step;
    const a1 = a0 + step * 0.56;
    const am = (a0 + a1) / 2;
    segs.push({
      path: [
        [lon + (Math.cos(a0) * radiusMeters) / mPerDegLon, lat + (Math.sin(a0) * radiusMeters) / mPerDegLat, altMeters],
        [lon + (Math.cos(am) * radiusMeters) / mPerDegLon, lat + (Math.sin(am) * radiusMeters) / mPerDegLat, altMeters],
        [lon + (Math.cos(a1) * radiusMeters) / mPerDegLon, lat + (Math.sin(a1) * radiusMeters) / mPerDegLat, altMeters],
      ],
    });
  }
  return segs;
}

function buildDashedPolylineSegments(
  coords: ReadonlyArray<readonly [number, number]>,
  altMeters = 6,
  dashMeters = 26,
  gapMeters = 18,
): Array<{ path: Array<[number, number, number]> }> {
  const out: Array<{ path: Array<[number, number, number]> }> = [];
  for (let i = 0; i < coords.length - 1; i += 1) {
    const [lon0, lat0] = coords[i]!;
    const [lon1, lat1] = coords[i + 1]!;
    const meanLat = (lat0 + lat1) / 2;
    const dx = (lon1 - lon0) * 111_320 * Math.cos((meanLat * Math.PI) / 180);
    const dy = (lat1 - lat0) * 110_950;
    const len = Math.hypot(dx, dy);
    if (len < 1) continue;
    const stride = dashMeters + gapMeters;
    for (let s = 0; s < len; s += stride) {
      const t0 = s / len;
      const t1 = Math.min(1, (s + dashMeters) / len);
      out.push({
        path: [
          [lon0 + (lon1 - lon0) * t0, lat0 + (lat1 - lat0) * t0, altMeters],
          [lon0 + (lon1 - lon0) * t1, lat0 + (lat1 - lat0) * t1, altMeters],
        ],
      });
    }
  }
  return out;
}

function buildingColor(
  b: L2PlateauBuilding,
  isNight: boolean,
  isHighlighted: boolean,
  isSelected: boolean,
  translucent: boolean,
  alphaMul: number,
): [number, number, number, number] {
  const baseAlpha = translucent ? (isHighlighted || isSelected ? 225 : 145) : 244;
  const alpha = Math.max(0, Math.min(255, Math.round(baseAlpha * alphaMul)));
  if (isSelected) return [225, 58, 22, alpha];
  if (isHighlighted) return [214, 48, 22, alpha];
  if (b.usageClass === 'station-heritage') {
    return isNight ? [196, 86, 62, alpha] : [166, 70, 50, alpha];
  }
  if (b.hasActiveConstruction || b.usageClass.includes('redevelopment')) {
    return isNight ? [234, 88, 42, alpha] : [185, 56, 21, alpha];
  }
  const t = Math.max(0, Math.min(1, (b.heightMeters - 50) / 200));
  if (isNight) {
    return [
      Math.round(58 + 54 * t),
      Math.round(68 + 60 * t),
      Math.round(88 + 72 * t),
      alpha,
    ];
  }
  return [
    Math.round(236 - 56 * t),
    Math.round(231 - 52 * t),
    Math.round(220 - 44 * t),
    alpha,
  ];
}

function trafficColor(congestionIndex: number, laneClosure: boolean, isHighlighted: boolean): [number, number, number, number] {
  if (isHighlighted) return [185, 56, 21, 255];
  if (laneClosure || congestionIndex >= 0.6) return [217, 72, 15, 240];
  if (congestionIndex >= 0.45) return [202, 138, 4, 232];
  return [15, 118, 110, 220];
}

function flowMeshColor(density: number, rainShiftActive: boolean): [number, number, number, number] {
  const t = Math.max(0, Math.min(1, (density - 0.1) / 0.24));
  if (rainShiftActive) {
    return [
      Math.round(14 + 34 * t),
      Math.round(116 + 52 * t),
      Math.round(144 + 78 * t),
      Math.round(92 + 95 * t),
    ];
  }
  return [
    Math.round(217 - 32 * t),
    Math.round(148 - 92 * t),
    Math.round(56 - 35 * t),
    Math.round(84 + 98 * t),
  ];
}

function projectToApproxScreen(
  lon: number,
  lat: number,
  altMeters: number,
  vs: SubEarthViewState,
  width: number,
  height: number,
): [number, number] | null {
  const worldPx = 512 * Math.pow(2, vs.zoom);
  const cosLat = Math.cos((vs.latitude * Math.PI) / 180);
  const dx0 = ((lon - vs.longitude) / 360) * worldPx;
  const dy0 = -((lat - vs.latitude) / (360 * cosLat)) * worldPx;
  const rad = (-vs.bearing * Math.PI) / 180;
  const rx = dx0 * Math.cos(rad) - dy0 * Math.sin(rad);
  const ry = dx0 * Math.sin(rad) + dy0 * Math.cos(rad);
  const pitchRad = (vs.pitch * Math.PI) / 180;
  const pxPerMeter = worldPx / (40_075_016 * cosLat);
  const sy = ry * Math.cos(pitchRad) - altMeters * pxPerMeter * Math.sin(pitchRad);
  const x = width / 2 + rx;
  const y = height / 2 + sy;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return [x, y];
}

export function GlobalSubEarthScene(props: GlobalSubEarthSceneProps): ReactElement {
  const {
    activeBand,
    activeRegionId = 'jp-tokyo-marunouchi',
    theme,
    webGlOk,
    DeckGLComponent,
    layersModule,
    coreModule,
    japanGeoFeatures,
    worldGeoFeatures = null,
    lMinus05Data,
    l1Data,
    lMinus15Data,
    l2Data,
    lMinus25Data,
    l3Data,
    dynamicSnapshot,
    overlays,
    status,
    error,
    verifiedTileIds,
    piiGateBadgeStatus,
    selectedRid,
    vertexOpen,
    sqlOpen = false,
    vertexHighlight,
    cameraCommandNonce,
    cameraCommandTarget,
    buildingsIndex = null,
    globalBuildingsIndex = null,
    selectedBimBuildingId = null,
    activeBimPack = null,
    activeGlobalBuilding = null,
    fallbackCountryIso2 = 'DE',
    fallbackNearestHubId = 'fr-paris-ladefense',
    loadedFlagshipRegionCount = 0,
    bimStoreyFilter = 'all',
    bimShowMep = true,
    livingMotionEnabled = true,
    reducedMotion = false,
    showBotArcs = true,
    botArcs = [],
    botEntriesById,
    selectedBotEntryId = null,
    onSelectBotEntry,
    onSelectRegion,
    onSelectBimBuilding,
    onChangeBimStoreyFilter,
    onToggleBimShowMep,
    onSelectBimMepAsset,
    onPersistentMapViewMount,
    onCameraTelemetryChange,
    onSelectObject,
    onWebGlError,
  } = props;

  const isTokyoRegion = activeRegionId === 'jp-tokyo-marunouchi';
  const isFallback195 = activeRegionId === 'global-195-fallback';
  const isIntlCity = isValidGlobalInternationalRegionId(activeRegionId);
  const activeRegionUi = GLOBAL_CITY_UI_DESCRIPTORS[activeRegionId];
  const activeFlagshipDesc = isTokyoRegion || isIntlCity ? getGlobalRegionDescriptor(activeRegionId) : undefined;

  const isNight = theme === 'night';
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 1440, h: 858 });
  const [activePoseRid, setActivePoseRid] = useState<string | null>(null);
  const manualPitchOverrideRef = useRef<boolean>(false);
  const mountedReportedRef = useRef<boolean>(false);
  const lastUserZoomRef = useRef<boolean>(false);
  const tweenRafRef = useRef<number | null>(null);
  const viewStateRef = useRef<SubEarthViewState | null>(null);

  const cancelTween = () => {
    if (tweenRafRef.current !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(tweenRafRef.current);
      tweenRafRef.current = null;
    }
  };

  const animateCameraTo = (target: SubEarthViewState, durationMs = 360) => {
    cancelTween();
    const start = viewStateRef.current ?? target;
    if (typeof requestAnimationFrame === 'undefined' || durationMs <= 0) {
      setViewState(target);
      return;
    }
    const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const tick = (now: number) => {
      const elapsed = Math.max(0, now - startTime);
      const rawT = Math.min(1, elapsed / durationMs);
      const t = 1 - Math.pow(1 - rawT, 3);
      lastUserZoomRef.current = false;
      setViewState({
        longitude: start.longitude + (target.longitude - start.longitude) * t,
        latitude: start.latitude + (target.latitude - start.latitude) * t,
        zoom: start.zoom + (target.zoom - start.zoom) * t,
        pitch: start.pitch + (target.pitch - start.pitch) * t,
        bearing: start.bearing + (target.bearing - start.bearing) * t,
      });
      if (rawT < 1) {
        tweenRafRef.current = requestAnimationFrame(tick);
      } else {
        tweenRafRef.current = null;
      }
    };
    tweenRafRef.current = requestAnimationFrame(tick);
  };

  useEffect(() => () => cancelTween(), []);

  const [viewState, setViewState] = useState<SubEarthViewState>(() => {
    if (cameraCommandTarget) {
      return {
        longitude: cameraCommandTarget.longitude,
        latitude: cameraCommandTarget.latitude,
        zoom: cameraCommandTarget.zoom,
        pitch: cameraCommandTarget.pitch,
        bearing: cameraCommandTarget.bearing,
      };
    }
    if (!isTokyoRegion) {
      return {
        longitude: activeRegionUi.center[0],
        latitude: activeRegionUi.center[1],
        zoom: activeRegionUi.overviewZoom,
        pitch: isFallback195 ? 0 : (activeBand === 'L-0.5' ? 0 : 48),
        bearing: isFallback195 ? 0 : -16,
      };
    }
    const spec = SEAMLESS_BAND_SPEC_MAP[activeBand];
    return {
      longitude: spec.defaultCenter[0],
      latitude: spec.defaultCenter[1],
      zoom: spec.nominalZoom,
      pitch: spec.targetPitchDeg,
      bearing: spec.targetBearingDeg,
    };
  });

  viewStateRef.current = viewState;

  // Notify parent ONCE on real mount of the single persistent MapView.
  useEffect(() => {
    if (!mountedReportedRef.current) {
      mountedReportedRef.current = true;
      onPersistentMapViewMount?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live continuous blend state derived from the current camera zoom (zero scene teardown!).
  const liveBlend = useMemo(() => {
    const spanKm = viewSpanKmFromMapZoom(viewState.zoom);
    return computeSeamlessScaleBlend(spanKm);
  }, [viewState.zoom]);

  useEffect(() => {
    const isUser = lastUserZoomRef.current;
    lastUserZoomRef.current = false;
    onCameraTelemetryChange?.({
      zoom: viewState.zoom,
      pitch: viewState.pitch,
      bearing: viewState.bearing,
      longitude: viewState.longitude,
      latitude: viewState.latitude,
      buildingElevationScale: liveBlend.buildingElevationScale,
      primaryBand: liveBlend.primaryBand,
      log10Km: liveBlend.log10Km,
      isUserZoom: isUser,
    });
  }, [viewState, liveBlend, onCameraTelemetryChange]);

  // Explicit smooth fly-to command (triggered ONLY by scale button / reset / initial handoff).
  useEffect(() => {
    if (cameraCommandNonce === 0) return;
    const spec = SEAMLESS_BAND_SPEC_MAP[activeBand];
    const target = cameraCommandTarget ?? {
      longitude: spec.defaultCenter[0],
      latitude: spec.defaultCenter[1],
      zoom: spec.nominalZoom,
      pitch: spec.targetPitchDeg,
      bearing: spec.targetBearingDeg,
      animate: true,
    };
    manualPitchOverrideRef.current = false;
    lastUserZoomRef.current = false;
    setActivePoseRid(null);
    const distDeg = Math.hypot(target.longitude - viewState.longitude, target.latitude - viewState.latitude);
    const shouldAnimate = Boolean(target.animate) && Math.abs(target.zoom - viewState.zoom) <= 3.0 && distDeg < 1.5;
    const goal: SubEarthViewState = {
      longitude: target.longitude,
      latitude: target.latitude,
      zoom: target.zoom,
      pitch: target.pitch,
      bearing: target.bearing,
    };
    if (shouldAnimate) {
      animateCameraTo(goal, 340);
    } else {
      cancelTween();
      setViewState(goal);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraCommandNonce]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setSize({ w: Math.round(rect.width), h: Math.round(rect.height) });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const flyToPose = (scene: L3StreetViewScene) => {
    setActivePoseRid(scene.rid);
    manualPitchOverrideRef.current = true;
    const headingRad = ((90 - scene.headingDeg) * Math.PI) / 180;
    const offsetLon = scene.lon + Math.cos(headingRad) * 0.00075;
    const offsetLat = scene.lat + Math.sin(headingRad) * 0.00055;
    animateCameraTo({
      longitude: offsetLon,
      latitude: offsetLat,
      zoom: 17.45,
      pitch: 66,
      bearing: scene.headingDeg,
    }, 380);
    onSelectObject(scene.rid, { label: scene.labelJa, kind: scene.kotobaType, streetObj: scene });
  };

  const streetViewScenes = useMemo<L3StreetViewScene[]>(() => {
    if (!l3Data) return [];
    return l3Data.objects.filter(
      (o): o is L3StreetViewScene => o.kotobaType === ':keshiki/StreetViewScene',
    );
  }, [l3Data]);

  const highlightedRoads = useMemo(() => new Set(vertexHighlight?.impactedRoadRids ?? []), [vertexHighlight]);
  const highlightedBuildings = useMemo(() => new Set(vertexHighlight?.impactedBuildingRids ?? []), [vertexHighlight]);
  const highlightedSites = useMemo(() => new Set(vertexHighlight?.impactedSiteRids ?? []), [vertexHighlight]);
  const highlightedUndergrounds = useMemo(() => new Set(vertexHighlight?.impactedUndergroundRids ?? []), [vertexHighlight]);
  const highlightedVehicles = useMemo(() => new Set(vertexHighlight?.impactedVehicleRids ?? []), [vertexHighlight]);
  const highlightedEvents = useMemo(() => new Set(vertexHighlight?.impactedEventRids ?? []), [vertexHighlight]);
  const highlightedTraffic = useMemo(() => new Set(vertexHighlight?.impactedTrafficLinkRids ?? []), [vertexHighlight]);

  const rainScenarioActive =
    (vertexOpen && vertexHighlight?.scenarioId === 'compound-rain-event-roadwork')
    || Boolean(dynamicSnapshot?.weather.rainShiftToUndergroundRecommended);

  const flowMeshes = useMemo<readonly HumanFlowMeshCell[]>(
    () => dynamicSnapshot?.humanFlowMeshes ?? lMinus15Data?.humanFlowMeshes ?? [],
    [dynamicSnapshot, lMinus15Data],
  );
  const undergroundPassages = useMemo<readonly UndergroundPassageRecord[]>(
    () => dynamicSnapshot?.undergroundPassages ?? lMinus25Data?.undergroundPassages ?? [],
    [dynamicSnapshot, lMinus25Data],
  );
  const trafficLinks = useMemo<readonly RoadLinkTelemetry[]>(
    () => dynamicSnapshot?.trafficLinks ?? [],
    [dynamicSnapshot],
  );
  const urbanEvents = useMemo<readonly UrbanEventRecord[]>(
    () => dynamicSnapshot?.events ?? [],
    [dynamicSnapshot],
  );
  const vehicles = useMemo<readonly DynamicVehicleRecord[]>(
    () => dynamicSnapshot?.vehicles ?? [],
    [dynamicSnapshot],
  );

  // Smooth fade weights derived continuously from viewState.zoom (with persistent parent backdrop >= 0.22).
  const wJapan = activeBand === 'L-0.5' ? 1 : Math.max(liveBlend.bandWeights['L-0.5'], 0.24);
  const wL1 = activeBand === 'L-1' ? 1 : Math.max(liveBlend.bandWeights['L-1'], activeBand === 'L-0.5' ? 0 : 0.24);
  const wL15 = activeBand === 'L-1.5' ? 1 : Math.max(liveBlend.bandWeights['L-1.5'], activeBand === 'L-0.5' ? 0 : 0.18);
  const wBuildings = liveBlend.buildingElevationScale > 0.02
    ? Math.max(0.55, Math.min(1, liveBlend.buildingElevationScale * 1.15))
    : 0;
  const wUnderground = activeBand === 'L-2.5' || activeBand === 'L-3'
    ? 1
    : Math.max(liveBlend.bandWeights['L-2.5'], activeBand === 'L-2' ? 0.65 : 0);
  const wStreet = activeBand === 'L-3' ? 1 : liveBlend.bandWeights['L-3'];
  const isShowDynamic = activeBand === 'L-1.5' || activeBand === 'L-2' || activeBand === 'L-2.5' || activeBand === 'L-3' || liveBlend.log10Km <= 0.72;

  // Calm throttled (~15 fps) animation phase strictly for Tokyo dynamic layers when motion is active.
  const [flowPhaseSec, setFlowPhaseSec] = useState<number>(0);
  useEffect(() => {
    const animate = isTokyoRegion && isShowDynamic && livingMotionEnabled && !reducedMotion && activeBand !== 'L-0.5';
    if (!animate || typeof requestAnimationFrame === 'undefined') return;
    let rafId = 0;
    let startTs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let lastEmit = 0;
    const tick = (ts: number) => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        rafId = requestAnimationFrame(tick);
        return;
      }
      if (ts - lastEmit >= 66) {
        lastEmit = ts;
        setFlowPhaseSec((ts - startTs) / 1000);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isTokyoRegion, isShowDynamic, livingMotionEnabled, reducedMotion, activeBand]);

  const ridershipFlows = useMemo(
    () => dynamicSnapshot?.stationRidershipFlows ?? [],
    [dynamicSnapshot],
  );
  const ridershipCorridors = useMemo(
    () => computeTokyoRidershipCorridors(ridershipFlows),
    [ridershipFlows],
  );

  const unifiedBimPack = useMemo<UnifiedBuildingBimScenePack | null>(() => {
    if (isTokyoRegion && activeBimPack) return normalizeTokyoPackToUnified(activeBimPack);
    if (isIntlCity && activeGlobalBuilding) return normalizeGlobalBuildingToUnified(activeGlobalBuilding);
    return null;
  }, [isTokyoRegion, isIntlCity, activeBimPack, activeGlobalBuilding]);

  const bimControlBarVisible = !isFallback195 && (activeBand === 'L-2.5' || activeBand === 'L-3') && selectedBimBuildingId !== null;
  const bimMepPlacements = useMemo<readonly UnifiedBimMepPlacement[]>(() => {
    if (!unifiedBimPack || !bimShowMep || !bimControlBarVisible) return [];
    return computeUnifiedBimMepPlacements(unifiedBimPack, bimStoreyFilter);
  }, [unifiedBimPack, bimShowMep, bimControlBarVisible, bimStoreyFilter]);

  const intlCityGridPaths = useMemo(
    () => (isIntlCity ? buildCityGridPaths(activeRegionId) : []),
    [isIntlCity, activeRegionId],
  );
  const intlCityGroundPlate = useMemo(
    () => (isIntlCity ? buildCityGroundPlate(activeRegionId) : []),
    [isIntlCity, activeRegionId],
  );
  const intlContextBlocks = useMemo(
    () => (isIntlCity && globalBuildingsIndex ? buildCityUrbanContextBlocks(globalBuildingsIndex) : []),
    [isIntlCity, globalBuildingsIndex],
  );

  const highlightedBimTiers = useMemo(
    () => new Set(vertexOpen ? (vertexHighlight?.buildingWhatIf?.highlightedStoreyTiers ?? []) : []),
    [vertexOpen, vertexHighlight],
  );
  const highlightedBimCategories = useMemo(
    () => new Set(vertexOpen ? (vertexHighlight?.buildingWhatIf?.highlightedEquipmentCategories ?? []) : []),
    [vertexOpen, vertexHighlight],
  );

  // Collision-guarded floating pill labels respecting all UI overlays at 1440×900.
  const labels = useMemo(() => {
    const raw: Array<{ id: string; text: string; lon: number; lat: number; alt: number; priority: number; kind: string }> = [];

    if (isFallback195) {
      for (const r of GLOBAL_FLAGSHIP_REGIONS) {
        raw.push({
          id: 'hub-' + r.regionId,
          text: `${GLOBAL_CITY_UI_DESCRIPTORS[r.regionId].switcherLabel} · 3 BIM`,
          lon: r.center.lon,
          lat: r.center.lat,
          alt: 0,
          priority: r.regionId === fallbackNearestHubId ? 11 : 8,
          kind: r.regionId === fallbackNearestHubId ? 'hub' : 'bim',
        });
      }
      const fbCoord = FALLBACK_COUNTRY_SAMPLE_COORDS[fallbackCountryIso2] ?? FALLBACK_COUNTRY_SAMPLE_COORDS.DE!;
      raw.push({
        id: 'fallback-target',
        text: `${fbCoord.city} (${fallbackCountryIso2}) · 195-Nation Bridge`,
        lon: fbCoord.lon,
        lat: fbCoord.lat,
        alt: 0,
        priority: 12,
        kind: 'underground',
      });
    } else if (bimControlBarVisible && unifiedBimPack) {
      raw.push({
        id: 'bim-hero-label',
        text: `${GLOBAL_BUILDING_SHORT_LABELS[unifiedBimPack.buildingId]} · ◎ HYPOTHESIS BIM`,
        lon: unifiedBimPack.lon,
        lat: unifiedBimPack.lat,
        alt: unifiedBimPack.heightMeters + 18,
        priority: 12,
        kind: 'hypothesis',
      });
      if (bimShowMep) {
        for (const p of bimMepPlacements) {
          const isHot = p.asset.inspectionOverdue || highlightedBimCategories.has(p.asset.category);
          raw.push({
            id: 'bim-mep-lbl-' + p.asset.assetId,
            text: p.shortLabel,
            lon: p.lon,
            lat: p.lat,
            alt: p.isUnderground ? p.zBaseM + p.heightM + 4 : p.zBaseM + p.heightM + 6,
            priority: isHot ? 11 : p.asset.category === 'cubicle-power' || p.asset.category === 'backup-generator' ? 9 : 7,
            kind: isHot ? 'site' : p.isUnderground ? 'underground' : 'vehicle',
          });
        }
      }
    } else if (isIntlCity && globalBuildingsIndex) {
      for (const b of globalBuildingsIndex) {
        raw.push({
          id: 'intl-bldg-' + b.buildingId,
          text: `${GLOBAL_BUILDING_SHORT_LABELS[b.buildingId]} · BIM`,
          lon: b.lon,
          lat: b.lat,
          alt: b.heightMeters + 22,
          priority: 10,
          kind: 'bim',
        });
      }
    } else if (activeBand === 'L-0.5' && lMinus05Data) {
      for (const a of lMinus05Data.regionalAnchors) {
        raw.push({
          id: a.rid,
          text: a.isHub ? `${a.nameJa}（Tokyo Hub）` : a.nameJa,
          lon: a.lon,
          lat: a.lat,
          alt: 0,
          priority: a.isHub ? 10 : 6,
          kind: a.isHub ? 'hub' : 'zone',
        });
      }
    } else if (activeBand === 'L-1' && l1Data) {
      for (const r of l1Data.roadArteries) {
        const mid = r.coords[Math.floor(r.coords.length / 2)]!;
        raw.push({ id: r.rid, text: r.nameJa, lon: mid[0], lat: mid[1], alt: 16, priority: 4, kind: 'road' });
      }
      const railMain = l1Data.railCorridors[0];
      if (railMain) {
        const mid = railMain.coords[Math.floor(railMain.coords.length / 2)]!;
        raw.push({ id: railMain.rid, text: 'JR 山手・新幹線軸', lon: mid[0] + 0.0005, lat: mid[1] + 0.0004, alt: 28, priority: 7, kind: 'rail' });
      }
    } else if (activeBand === 'L-1.5') {
      if (overlays.humanFlow) {
        for (const m of flowMeshes) {
          raw.push({
            id: m.rid,
            text: `${m.districtJa} ${(m.aggregateCount / 1000).toFixed(1)}k (k≥15)`,
            lon: m.lon,
            lat: m.lat,
            alt: 58,
            priority: m.rid.endsWith('marunouchi') || m.rid.endsWith('yaesu') ? 8 : 5,
            kind: 'flow',
          });
        }
      }
      if (overlays.events) {
        for (const ev of urbanEvents) {
          if (ev.expectedAttendance >= 3000) {
            raw.push({
              id: ev.rid,
              text: `★ ${ev.venueJa}`,
              lon: ev.lon,
              lat: ev.lat,
              alt: 95,
              priority: 9,
              kind: 'event',
            });
          }
        }
      }
    } else if ((activeBand === 'L-2' || activeBand === 'L-2.5') && l2Data) {
      if (overlays.underground && activeBand === 'L-2.5') {
        for (const ug of undergroundPassages) {
          const mid = ug.coords[Math.floor(ug.coords.length / 2)]!;
          raw.push({
            id: ug.rid,
            text: `⬡ ${ug.labelJa.replace(/（.*）/, '')}`,
            lon: mid[0],
            lat: mid[1],
            alt: 24,
            priority: ug.rid.endsWith('ug-yaechika') ? 9 : 6,
            kind: 'underground',
          });
        }
      }
      for (const b of l2Data.buildings) {
        const slug = ridSlug(b.rid);
        if (!PRIORITY_L2_BUILDING_SLUGS.has(slug) && b.rid !== selectedRid) continue;
        const bimIdxMatch = buildingsIndex?.buildings.find((e) => e.phase4BuildingRid === b.rid);
        const labelText = bimIdxMatch
          ? `${SHORT_BUILDING_LABELS[slug] ?? b.nameJa} · BIM`
          : (SHORT_BUILDING_LABELS[slug] ?? `${b.nameJa} ${Math.round(b.heightMeters)}m`);
        raw.push({
          id: b.rid,
          text: labelText,
          lon: b.lon,
          lat: b.lat,
          alt: b.heightMeters * Math.max(0.25, liveBlend.buildingElevationScale) + 18,
          priority: b.rid === selectedRid ? 10 : bimIdxMatch ? 9 : highlightedBuildings.has(b.rid) ? 8 : b.usageClass === 'station-heritage' ? 7 : 4,
          kind: bimIdxMatch ? 'bim' : 'landmark',
        });
      }
    } else if (activeBand === 'L-3') {
      if (overlays.vehicles) {
        for (const v of vehicles) {
          raw.push({
            id: v.rid,
            text: v.epistemicStatus === 'hypothesis'
              ? `◎ HYPOTHESIS · ${v.labelJa.replace(/ \[hypothesis\]/, '')}`
              : `${v.labelJa.replace(/（.*）/, '')}`,
            lon: v.lon,
            lat: v.lat,
            alt: v.epistemicStatus === 'hypothesis' ? 32 : 20,
            priority: v.epistemicStatus === 'hypothesis' ? 10 : v.rid.endsWith('toei-bus-to05') ? 9 : 7,
            kind: v.epistemicStatus === 'hypothesis' ? 'hypothesis' : 'vehicle',
          });
        }
      }
      if (l3Data) {
        for (const o of l3Data.objects) {
          if (o.epistemicStatus === 'hypothesis') {
            raw.push({
              id: o.rid,
              text: `◎ HYPOTHESIS · ${o.labelJa.replace(/八重洲再開発|外堀通り|丸の内北口/g, '').trim()}`,
              lon: o.lon,
              lat: o.lat,
              alt: 46,
              priority: 8,
              kind: 'hypothesis',
            });
          } else if (o.kotobaType === ':kensetsu/ConstructionSite') {
            raw.push({ id: o.rid, text: o.labelJa, lon: o.lon, lat: o.lat, alt: 16, priority: 6, kind: 'site' });
          }
        }
      }
    }

    raw.sort((a, b) => b.priority - a.priority);
    const placed: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    const avoidLeftX = vertexOpen ? 444 : bimControlBarVisible ? 560 : 410;
    const avoidTopLeftY = vertexOpen
      ? size.h - 110
      : bimControlBarVisible
        ? 272
        : (activeBand === 'L-3' ? 236 : 196);
    const avoidRightX = selectedRid || bimControlBarVisible || isFallback195 ? size.w - 432 : size.w - 18;
    const avoidBottomY = sqlOpen ? size.h - 442 : size.h - 110;
    const result: Array<{ id: string; text: string; position: [number, number, number]; kind: string }> = [];

    for (const c of raw) {
      const pt = projectToApproxScreen(c.lon, c.lat, c.alt, viewState, size.w, size.h);
      if (!pt) continue;
      const [sx, sy] = pt;
      const estW = Math.max(76, c.text.length * 8.4 + 16);
      const estH = 22;
      const box = { x1: sx - estW / 2, y1: sy - estH / 2, x2: sx + estW / 2, y2: sy + estH / 2 };
      if (box.x1 < 18 || box.x2 > size.w - 18 || box.y1 < 126 || box.y2 > avoidBottomY) continue;
      if (box.x1 < avoidLeftX && box.y1 < avoidTopLeftY) continue;
      if ((selectedRid || bimControlBarVisible || isFallback195) && box.x2 > avoidRightX) continue;
      const collides = placed.some(
        (b) => !(box.x2 + 6 < b.x1 || box.x1 - 6 > b.x2 || box.y2 + 4 < b.y1 || box.y1 - 4 > b.y2),
      );
      if (collides) continue;
      placed.push(box);
      result.push({ id: c.id, text: c.text, position: [c.lon, c.lat, c.alt], kind: c.kind });
    }
    return result;
  }, [activeBand, isFallback195, isIntlCity, fallbackCountryIso2, fallbackNearestHubId, globalBuildingsIndex, lMinus05Data, l1Data, l2Data, l3Data, flowMeshes, undergroundPassages, urbanEvents, vehicles, overlays, selectedRid, highlightedBuildings, viewState, size, vertexOpen, sqlOpen, liveBlend.buildingElevationScale, bimControlBarVisible, unifiedBimPack, bimShowMep, bimMepPlacements, highlightedBimCategories, buildingsIndex]);

  const deckLayers = useMemo(() => {
    if (!DeckGLComponent || !layersModule) return [];
    const L = layersModule;
    const SolidPolygonLayer = L.SolidPolygonLayer;
    const PolygonLayer = L.PolygonLayer;
    const PathLayer = L.PathLayer;
    const ArcLayer = L.ArcLayer;
    const ScatterplotLayer = L.ScatterplotLayer;
    const ColumnLayer = L.ColumnLayer;
    const TextLayer = L.TextLayer;
    const built: unknown[] = [];

    // 1. Continuous Geographic Sea + Verified Natural Earth 1:50m Countries + Regional Drafting Plate (0 external tiles!)
    const GeoJsonLayer = L.GeoJsonLayer;
    const hasNaturalEarthJp = Boolean(GeoJsonLayer && japanGeoFeatures && japanGeoFeatures.length > 0);
    const hasNaturalEarthWorld = Boolean(GeoJsonLayer && worldGeoFeatures && worldGeoFeatures.length > 0);

    if (isTokyoRegion) {
      if (SolidPolygonLayer) {
        built.push(new SolidPolygonLayer({
          id: 'seamless-sea-plate',
          data: [{ polygon: JAPAN_SEA_PLATE_POLY }],
          getPolygon: (d: { polygon: [number, number][] }) => d.polygon,
          getFillColor: isNight ? [9, 14, 24, 255] : [221, 229, 232, 255],
          pickable: false,
        }));

        if (!hasNaturalEarthJp) {
          built.push(new SolidPolygonLayer({
            id: 'seamless-japan-land',
            data: JAPAN_ARCHIPELAGO_COASTLINE_POLYGONS,
            getPolygon: (d: { polygon: [number, number][] }) => d.polygon,
            getFillColor: isNight ? [20, 26, 38, 255] : [244, 240, 231, 255],
            pickable: false,
          }));
        }

        if (activeBand !== 'L-0.5') {
          built.push(new SolidPolygonLayer({
            id: 'sub-earth-ground-plate',
            data: [{ polygon: DRAFTING_PLATE_POLY }],
            getPolygon: (d: { polygon: [number, number][] }) => d.polygon,
            getFillColor: isNight ? [15, 20, 31, 255] : [243, 239, 230, 255],
            pickable: false,
          }));
          built.push(new SolidPolygonLayer({
            id: 'sub-earth-tokyo-bay',
            data: [TOKYO_BAY_WATER_POLYGON],
            getPolygon: (d: { polygon: [number, number][] }) => d.polygon,
            getFillColor: isNight ? [17, 30, 48, 240] : [206, 221, 226, 235],
            pickable: false,
          }));
          built.push(new SolidPolygonLayer({
            id: 'sub-earth-imperial-moat',
            data: [{ polygon: IMPERIAL_MOAT_POLY }],
            getPolygon: (d: { polygon: [number, number][] }) => d.polygon,
            getFillColor: isNight ? [22, 35, 52, 220] : [206, 221, 224, 215],
            pickable: false,
          }));
        }
      }

      if (hasNaturalEarthJp && GeoJsonLayer && japanGeoFeatures) {
        built.push(new GeoJsonLayer({
          id: 'seamless-japan-natural-earth',
          data: { type: 'FeatureCollection', features: japanGeoFeatures },
          filled: true,
          stroked: true,
          getFillColor: (f: { properties?: Record<string, unknown> }) => {
            const iso = String(f.properties?.ISO_A2 ?? f.properties?.ISO_A2_EH ?? '');
            if (iso === 'JP') return isNight ? [24, 32, 46, 255] : [246, 242, 233, 255];
            return isNight ? [16, 21, 32, 200] : [233, 229, 219, 210];
          },
          getLineColor: (f: { properties?: Record<string, unknown> }) => {
            const iso = String(f.properties?.ISO_A2 ?? f.properties?.ISO_A2_EH ?? '');
            if (iso === 'JP') return isNight ? [148, 163, 184, 220] : [105, 98, 86, 220];
            return isNight ? [71, 85, 105, 140] : [168, 162, 152, 150];
          },
          lineWidthUnits: 'pixels',
          getLineWidth: (f: { properties?: Record<string, unknown> }) => {
            const iso = String(f.properties?.ISO_A2 ?? f.properties?.ISO_A2_EH ?? '');
            return iso === 'JP' ? 1.4 : 0.8;
          },
          pickable: false,
        }));
      }

      if (PathLayer) {
        built.push(new PathLayer({
          id: 'seamless-regional-grid',
          data: REGIONAL_GRID_PATHS,
          getPath: (d: { path: [number, number][] }) => d.path,
          getColor: isNight ? [56, 70, 96, a255(activeBand === 'L-0.5' ? 0.35 : 0.14)] : [168, 178, 182, a255(activeBand === 'L-0.5' ? 0.42 : 0.16)],
          getWidth: 1,
          widthUnits: 'pixels',
          pickable: false,
        }));
        if (!hasNaturalEarthJp && (activeBand === 'L-0.5' || liveBlend.log10Km > 1.8)) {
          built.push(new PathLayer({
            id: 'seamless-japan-coastline-stroke',
            data: JAPAN_ARCHIPELAGO_COASTLINE_POLYGONS,
            getPath: (d: { polygon: [number, number][] }) => d.polygon,
            getColor: isNight ? [100, 116, 139, 215] : [115, 108, 96, 210],
            getWidth: 1.4,
            widthUnits: 'pixels',
            pickable: false,
          }));
        }
        if (activeBand !== 'L-0.5') {
          built.push(new PathLayer({
            id: 'sub-earth-waterways',
            data: SUMIDA_NIHONBASHI_WATERWAYS,
            getPath: (d: { path: [number, number][] }) => d.path,
            getColor: isNight ? [30, 58, 92, 200] : [166, 198, 210, 215],
            getWidth: (d: { id: string }) => (d.id === 'sumida-river' ? 7 : 3),
            widthUnits: 'pixels',
            capRounded: true,
            pickable: false,
          }));
          built.push(new PathLayer({
            id: 'sub-earth-drafting-grid',
            data: ARCHITECTURAL_GRID_PATHS,
            getPath: (d: { path: [number, number][] }) => d.path,
            getColor: isNight ? [42, 52, 72, 95] : [215, 209, 196, 128],
            getWidth: 1,
            widthUnits: 'pixels',
            pickable: false,
          }));
        }
      }
    } else {
      // International Flagship City or 195-Country Universal Bridge Backdrop (Natural Earth 1:50m + Architectural Urban Grid)
      // Sea color is provided by the container CSS background (zero 360° coplanar quad z-fighting in WebGL!).
      if ((isFallback195 || activeBand === 'L-0.5') && hasNaturalEarthWorld && GeoJsonLayer && worldGeoFeatures) {
        const highlightIso = isFallback195 ? fallbackCountryIso2 : activeRegionUi.countryIso2;
        built.push(new GeoJsonLayer({
          id: 'global-natural-earth-countries',
          data: { type: 'FeatureCollection', features: worldGeoFeatures },
          filled: true,
          stroked: true,
          getFillColor: (f: { properties?: Record<string, unknown> }) => {
            const iso = String(f.properties?.ISO_A2 ?? f.properties?.ISO_A2_EH ?? '');
            if (isFallback195 && iso === highlightIso) {
              return isNight ? [120, 53, 15, 235] : [238, 212, 196, 255];
            }
            if (iso === highlightIso) {
              return isNight ? [24, 32, 46, 255] : [245, 241, 232, 255];
            }
            return isNight ? [16, 22, 34, 225] : [234, 230, 220, 235];
          },
          getLineColor: (f: { properties?: Record<string, unknown> }) => {
            const iso = String(f.properties?.ISO_A2 ?? f.properties?.ISO_A2_EH ?? '');
            if (iso === highlightIso) return isNight ? [249, 115, 22, 235] : [146, 64, 14, 225];
            return isNight ? [71, 85, 105, 180] : [148, 140, 128, 195];
          },
          lineWidthUnits: 'pixels',
          getLineWidth: (f: { properties?: Record<string, unknown> }) => {
            const iso = String(f.properties?.ISO_A2 ?? f.properties?.ISO_A2_EH ?? '');
            return iso === highlightIso ? 1.8 : 0.9;
          },
          pickable: false,
          updateTriggers: { getFillColor: [isNight, highlightIso, isFallback195], getLineColor: [isNight, highlightIso] },
        }));
      }

      if (isIntlCity) {
        const cityWater = INTERNATIONAL_CITY_WATER_BACKDROPS[activeRegionId];
        if (SolidPolygonLayer && activeBand !== 'L-0.5') {
          built.push(new SolidPolygonLayer({
            id: 'global-city-ground-plate',
            data: [{ polygon: intlCityGroundPlate.map(([lon, lat]) => [lon, lat, 0] as [number, number, number]) }],
            getPolygon: (d: { polygon: [number, number, number][] }) => d.polygon,
            getFillColor: isNight ? [15, 20, 31, 255] : [244, 240, 231, 255],
            pickable: false,
          }));
          if (cityWater.waterPolygons.length > 0) {
            built.push(new SolidPolygonLayer({
              id: 'global-city-water-polygons',
              data: cityWater.waterPolygons.map((w) => ({
                ...w,
                polygon3d: w.polygon.map(([lon, lat]) => [lon, lat, 0.2] as [number, number, number]),
              })),
              getPolygon: (d: { polygon3d: [number, number, number][] }) => d.polygon3d,
              getFillColor: isNight ? [17, 34, 56, 245] : [196, 216, 224, 245],
              pickable: false,
            }));
          }
        }
        if (PathLayer && activeBand !== 'L-0.5') {
          if (cityWater.waterways.length > 0) {
            built.push(new PathLayer({
              id: 'global-city-waterways',
              data: cityWater.waterways.map((w) => ({
                ...w,
                path3d: w.path.map(([lon, lat]) => [lon, lat, 0.35] as [number, number, number]),
              })),
              getPath: (d: { path3d: [number, number, number][] }) => d.path3d,
              getColor: isNight ? [30, 58, 92, 215] : [162, 196, 210, 230],
              getWidth: (d: { widthPx: number }) => d.widthPx,
              widthUnits: 'pixels',
              capRounded: true,
              pickable: false,
            }));
          }
          built.push(new PathLayer({
            id: 'global-city-drafting-grid',
            data: intlCityGridPaths.map((g) => ({
              path3d: g.path.map(([lon, lat]) => [lon, lat, 0.5] as [number, number, number]),
            })),
            getPath: (d: { path3d: [number, number, number][] }) => d.path3d,
            getColor: isNight ? [42, 52, 72, 105] : [206, 200, 186, 152],
            getWidth: 1,
            widthUnits: 'pixels',
            pickable: false,
          }));
        }

        // Urban architectural context massing blocks (grounding the 3 flagship towers cleanly)
        if (PolygonLayer && intlContextBlocks.length > 0 && activeBand !== 'L-0.5') {
          const hasSlice = bimControlBarVisible && Boolean(unifiedBimPack);
          built.push(new PolygonLayer({
            id: 'global-city-context-blocks',
            data: intlContextBlocks,
            getPolygon: (d: { polygon: ReadonlyArray<readonly [number, number]> }) => d.polygon,
            extruded: true,
            filled: true,
            stroked: true,
            opacity: hasSlice ? 0.24 : 0.42,
            getElevation: (d: { heightM: number }) => d.heightM,
            getFillColor: isNight ? [48, 58, 76, 175] : [224, 219, 208, 190],
            getLineColor: isNight ? [100, 116, 139, 130] : [148, 140, 128, 145],
            lineWidthUnits: 'pixels',
            getLineWidth: 0.8,
            pickable: false,
          }));
        }

        // 3 Iconic Extruded 3D Landmark Buildings + BIM Badges/Beacons
        if (globalBuildingsIndex && globalBuildingsIndex.length > 0) {
          const hasActiveBimSlice = bimControlBarVisible && Boolean(unifiedBimPack);
          const visibleLandmarks = hasActiveBimSlice
            ? globalBuildingsIndex.filter((b) => b.buildingId !== unifiedBimPack!.buildingId)
            : globalBuildingsIndex;

          if (PolygonLayer && visibleLandmarks.length > 0) {
            built.push(new PolygonLayer({
              id: 'global-city-landmark-buildings',
              data: visibleLandmarks,
              getPolygon: (d: GlobalBuildingIndexEntry) => d.footprint,
              extruded: true,
              wireframe: false,
              filled: true,
              stroked: true,
              opacity: hasActiveBimSlice ? 0.55 : 0.92,
              material: { ambient: 0.54, diffuse: 0.64, shininess: 18, specularColor: [248, 244, 236] },
              getElevation: (d: GlobalBuildingIndexEntry) => d.heightMeters,
              getFillColor: (d: GlobalBuildingIndexEntry) => {
                const isSel = d.buildingId === selectedBimBuildingId;
                if (isSel) return [214, 58, 22, 242];
                const t = Math.max(0, Math.min(1, (d.heightMeters - 180) / 360));
                if (isNight) return [Math.round(78 + 46 * t), Math.round(96 + 52 * t), Math.round(126 + 58 * t), 238];
                return [Math.round(218 - 44 * t), Math.round(212 - 38 * t), Math.round(198 - 28 * t), 245];
              },
              getLineColor: (d: GlobalBuildingIndexEntry) =>
                d.buildingId === selectedBimBuildingId ? [185, 56, 21, 255] : isNight ? [203, 213, 225, 220] : [45, 42, 38, 225],
              lineWidthUnits: 'pixels',
              getLineWidth: 1.5,
              pickable: true,
              autoHighlight: true,
              highlightColor: [225, 84, 34, 215],
              onClick: (info: { object?: GlobalBuildingIndexEntry }) => {
                if (info.object) onSelectBimBuilding?.(info.object.buildingId);
              },
              updateTriggers: { getFillColor: [isNight, selectedBimBuildingId] },
            }));
          }

          if (PathLayer && visibleLandmarks.length > 0) {
            const rings = visibleLandmarks.flatMap((b) => {
              const collar = scaleFootprintAroundCenter(b.footprint, b.lon, b.lat, 1.18);
              return [
                { entry: b, path: b.footprint.map(([lon, lat]) => [lon, lat, b.heightMeters + 4]), roof: true },
                { entry: b, path: collar.map(([lon, lat]) => [lon, lat, 3.5]), roof: false },
              ];
            });
            built.push(new PathLayer({
              id: 'global-city-landmark-rings',
              data: rings,
              getPath: (d: { path: Array<[number, number, number]> }) => d.path,
              getWidth: (d: { roof: boolean }) => (d.roof ? 3.5 : 2.6),
              widthUnits: 'pixels',
              getColor: (d: { roof: boolean }) => (d.roof ? [180, 83, 9, 245] : [14, 116, 144, 225]),
              parameters: { depthCompare: 'always', depthWriteEnabled: false },
              pickable: true,
              onClick: (info: { object?: { entry: GlobalBuildingIndexEntry } }) => {
                if (info.object) onSelectBimBuilding?.(info.object.entry.buildingId);
              },
            }));
          }

          if (ScatterplotLayer && visibleLandmarks.length > 0) {
            built.push(new ScatterplotLayer({
              id: 'global-city-landmark-beacons',
              data: visibleLandmarks,
              getPosition: (b: GlobalBuildingIndexEntry) => [b.lon, b.lat, b.heightMeters + 10],
              radiusUnits: 'pixels',
              getRadius: 9,
              getFillColor: [180, 83, 9, 245],
              stroked: true,
              getLineColor: [247, 245, 240, 255],
              lineWidthUnits: 'pixels',
              getLineWidth: 2,
              parameters: { depthCompare: 'always', depthWriteEnabled: false },
              pickable: true,
              onClick: (info: { object?: GlobalBuildingIndexEntry }) => {
                if (info.object) onSelectBimBuilding?.(info.object.buildingId);
              },
            }));
          }
        }
      }

      if (isFallback195) {
        const fbCoord = FALLBACK_COUNTRY_SAMPLE_COORDS[fallbackCountryIso2] ?? FALLBACK_COUNTRY_SAMPLE_COORDS.DE!;
        const nearestHub = getGlobalRegionDescriptor(fallbackNearestHubId) ?? GLOBAL_FLAGSHIP_REGIONS[0]!;
        if (PathLayer) {
          built.push(new PathLayer({
            id: 'global-195-bridge-link',
            data: [{
              path: [
                [fbCoord.lon, fbCoord.lat, 0],
                [(fbCoord.lon + nearestHub.center.lon) / 2, (fbCoord.lat + nearestHub.center.lat) / 2 + 2.2, 0],
                [nearestHub.center.lon, nearestHub.center.lat, 0],
              ],
            }],
            getPath: (d: { path: [number, number, number][] }) => d.path,
            getWidth: 2.6,
            widthUnits: 'pixels',
            getColor: [185, 56, 21, 235],
            pickable: false,
          }));
        }
        if (ScatterplotLayer) {
          built.push(new ScatterplotLayer({
            id: 'global-195-flagship-hubs',
            data: GLOBAL_FLAGSHIP_REGIONS,
            getPosition: (r: { center: { lon: number; lat: number } }) => [r.center.lon, r.center.lat, 0],
            radiusUnits: 'pixels',
            getRadius: (r: { regionId: string }) => (r.regionId === fallbackNearestHubId ? 11 : 7.5),
            getFillColor: (r: { regionId: string }) => (r.regionId === fallbackNearestHubId ? [185, 56, 21, 250] : [29, 78, 216, 235]),
            stroked: true,
            getLineColor: [247, 245, 240, 255],
            lineWidthUnits: 'pixels',
            getLineWidth: 2,
            pickable: true,
            onClick: (info: { object?: { regionId: GlobalFlagshipRegionId } }) => {
              if (info.object) onSelectRegion?.(info.object.regionId);
            },
          }));
          built.push(new ScatterplotLayer({
            id: 'global-195-target-pin',
            data: [{ lon: fbCoord.lon, lat: fbCoord.lat, city: fbCoord.city, iso2: fallbackCountryIso2 }],
            getPosition: (d: { lon: number; lat: number }) => [d.lon, d.lat, 0],
            radiusUnits: 'pixels',
            getRadius: 10,
            getFillColor: [8, 145, 178, 250],
            stroked: true,
            getLineColor: [247, 245, 240, 255],
            lineWidthUnits: 'pixels',
            getLineWidth: 2.2,
            pickable: true,
          }));
        }
      }
    }

    // 2. L-0.5 Japan Archipelago Trunk Lines & Regional Hubs (Tokyo ONLY; persists softly beneath Tokyo!)
    if (isTokyoRegion && lMinus05Data && PathLayer) {
      built.push(new PathLayer({
        id: 'bridge-l-05-expressways',
        data: lMinus05Data.expressways,
        getPath: (d: BridgeGeoLine) => d.coords.map(([lon, lat]) => [lon, lat, 2]),
        getColor: isNight ? [148, 163, 184, a255(0.75 * wJapan)] : [120, 113, 108, a255(0.72 * wJapan)],
        getWidth: activeBand === 'L-0.5' ? 2.4 : 1.3,
        widthUnits: 'pixels',
        pickable: activeBand === 'L-0.5',
        onClick: (info: { object?: BridgeGeoLine }) => {
          if (info.object) onSelectObject(info.object.rid, { label: info.object.nameJa, kind: 'Expressway' });
        },
      }));
      built.push(new PathLayer({
        id: 'bridge-l-05-shinkansen',
        data: lMinus05Data.shinkansenTrunks,
        getPath: (d: BridgeGeoLine) => d.coords.map(([lon, lat]) => [lon, lat, 4]),
        getColor: (d: BridgeGeoLine) => {
          if (d.rid.includes('tokaido')) return [29, 78, 216, a255(0.9 * wJapan)];
          if (d.rid.includes('tohoku')) return [21, 128, 61, a255(0.88 * wJapan)];
          return [185, 56, 21, a255(0.82 * wJapan)];
        },
        getWidth: activeBand === 'L-0.5' ? 3.5 : 1.8,
        widthUnits: 'pixels',
        capRounded: true,
        pickable: activeBand === 'L-0.5',
        onClick: (info: { object?: BridgeGeoLine }) => {
          if (info.object) onSelectObject(info.object.rid, { label: info.object.nameJa, kind: 'ShinkansenTrunk' });
        },
      }));
    }
    if (isTokyoRegion && activeBand === 'L-0.5' && lMinus05Data && ScatterplotLayer) {
      built.push(new ScatterplotLayer({
        id: 'bridge-l-05-anchors',
        data: lMinus05Data.regionalAnchors,
        getPosition: (d: BridgeJapanAnchor) => [d.lon, d.lat, 8],
        radiusUnits: 'pixels',
        getRadius: (d: BridgeJapanAnchor) => (d.isHub ? 10 : 6),
        getFillColor: (d: BridgeJapanAnchor) => (d.isHub ? [185, 56, 21, 250] : [29, 78, 216, 235]),
        stroked: true,
        getLineColor: isNight ? [15, 23, 42, 255] : [247, 245, 240, 255],
        lineWidthUnits: 'pixels',
        getLineWidth: 2,
        pickable: true,
        onClick: (info: { object?: BridgeJapanAnchor }) => {
          if (info.object) onSelectObject(info.object.rid, { label: info.object.nameJa, kind: 'RegionalHub' });
        },
      }));
    }

    // 3. Persistent L-1 Tokyo City Corridors (zoning + roads + rails; softly kept beneath L-2..L-3)
    if (isTokyoRegion && l1Data && activeBand !== 'L-0.5') {
      if (PolygonLayer) {
        built.push(new PolygonLayer({
          id: 'sub-earth-l1-zoning',
          data: l1Data.zoningDistricts,
          getPolygon: (d: L1ZoningDistrict) => buildZoningPolygon(d),
          filled: true,
          stroked: true,
          getFillColor: (d: L1ZoningDistrict) => {
            const alpha = a255((activeBand === 'L-1' ? 0.56 : 0.14) * wL1);
            if (d.rid.endsWith('zone-yaesu-1-2')) return isNight ? [90, 48, 38, alpha] : [235, 216, 206, alpha];
            if (d.ward === '千代田区' && d.nameJa.includes('大手町')) return isNight ? [36, 52, 76, alpha] : [223, 228, 226, alpha];
            return isNight ? [44, 52, 66, alpha] : [232, 226, 212, alpha];
          },
          getLineColor: isNight ? [100, 116, 139, a255(0.55 * wL1)] : [148, 140, 128, a255(0.58 * wL1)],
          getLineWidth: 1,
          lineWidthUnits: 'pixels',
          pickable: activeBand === 'L-1',
          onClick: (info: { object?: L1ZoningDistrict }) => {
            if (info.object) onSelectObject(info.object.rid, { label: info.object.nameJa, kind: 'ZoningDistrict' });
          },
        }));
      }
      if (PathLayer) {
        built.push(new PathLayer({
          id: 'sub-earth-l1-roads',
          data: l1Data.roadArteries,
          getPath: (d: L1RoadArtery) => d.coords.map(([lon, lat]) => [lon, lat, 1.5]),
          getWidth: (d: L1RoadArtery) => Math.max(3, Math.round(d.widthMeters / 7)),
          widthUnits: 'pixels',
          capRounded: true,
          jointRounded: true,
          getColor: (d: L1RoadArtery) => {
            if (highlightedRoads.has(d.rid) || d.rid === selectedRid) return [185, 56, 21, 245];
            return isNight ? [148, 163, 184, a255(0.8 * wL1)] : [118, 112, 102, a255(0.75 * wL1)];
          },
          pickable: activeBand === 'L-1',
          onClick: (info: { object?: L1RoadArtery }) => {
            if (info.object) onSelectObject(info.object.rid, { label: info.object.nameJa, kind: ':geo/RoadSegment' });
          },
          updateTriggers: { getColor: [isNight, selectedRid, vertexHighlight?.scenarioId, wL1] },
        }));
        built.push(new PathLayer({
          id: 'sub-earth-l1-rails',
          data: l1Data.railCorridors,
          getPath: (d: L1RailCorridor) => d.coords.map(([lon, lat]) => [lon, lat, 4]),
          getWidth: activeBand === 'L-1' ? 3.5 : 2.1,
          widthUnits: 'pixels',
          getColor: (d: L1RailCorridor) => {
            const alpha = a255((activeBand === 'L-1' ? 0.92 : 0.34) * wL1);
            if (d.rid.includes('shinkansen')) return [29, 78, 216, alpha];
            if (d.rid.includes('yamanote')) return [21, 128, 61, alpha];
            if (d.rid.includes('chuo')) return [194, 65, 12, alpha];
            return [185, 56, 21, alpha];
          },
          pickable: activeBand === 'L-1',
          onClick: (info: { object?: L1RailCorridor }) => {
            if (info.object) onSelectObject(info.object.rid, { label: info.object.nameJa, kind: 'RailCorridor' });
          },
        }));
      }
    }

    // 4. Optional rain/wind atmospheric wash overlay when Weather toggle is ON
    if (isTokyoRegion && isShowDynamic && overlays.weather && rainScenarioActive && PolygonLayer) {
      built.push(new PolygonLayer({
        id: 'dynamic-weather-rain-tint',
        data: [{ polygon: [[139.735, 35.655], [139.798, 35.655], [139.798, 35.708], [139.735, 35.708], [139.735, 35.655]] }],
        getPolygon: (d: { polygon: [number, number][] }) => d.polygon,
        filled: true,
        stroked: true,
        getFillColor: isNight ? [14, 116, 144, 42] : [14, 116, 144, 24],
        getLineColor: [14, 116, 144, 110],
        getLineWidth: 1.2,
        lineWidthUnits: 'pixels',
        pickable: false,
      }));
    }

    // 5. L-1.5..L-2.5 Human Flow k>=15 Anonymized 250m Mesh (Polygon + rising columns)
    if (isTokyoRegion && isShowDynamic && overlays.humanFlow && flowMeshes.length > 0 && activeBand !== 'L-0.5') {
      const flowAlpha = activeBand === 'L-1.5' ? 1 : activeBand === 'L-2' ? 0.55 : 0.28;
      if (PolygonLayer) {
        built.push(new PolygonLayer({
          id: 'dynamic-human-flow-mesh',
          data: flowMeshes,
          getPolygon: (d: HumanFlowMeshCell) => d.polygon,
          filled: true,
          stroked: true,
          getFillColor: (d: HumanFlowMeshCell) => {
            const c = flowMeshColor(d.densityPerSqM, rainScenarioActive);
            return [c[0], c[1], c[2], Math.round(c[3] * flowAlpha)];
          },
          getLineColor: rainScenarioActive
            ? [14, 116, 144, a255(0.8 * flowAlpha)]
            : [185, 56, 21, a255(0.65 * flowAlpha)],
          getLineWidth: 1.2,
          lineWidthUnits: 'pixels',
          pickable: true,
          onClick: (info: { object?: HumanFlowMeshCell }) => {
            if (info.object) {
              onSelectObject(info.object.rid, {
                label: `${info.object.districtJa} 250m 人流メッシュ (k≥${info.object.kAnonymityMin})`,
                kind: ':flow/PedestrianMeshDensity',
              });
            }
          },
          updateTriggers: { getFillColor: [rainScenarioActive, flowAlpha] },
        }));
      }
      if (ColumnLayer && activeBand === 'L-1.5') {
        built.push(new ColumnLayer({
          id: 'dynamic-human-flow-columns',
          data: flowMeshes,
          diskResolution: 6,
          radius: 42,
          extruded: true,
          getPosition: (d: HumanFlowMeshCell) => [d.lon, d.lat],
          getElevation: (d: HumanFlowMeshCell) => Math.max(25, Math.round(d.densityPerSqM * 580)),
          getFillColor: (d: HumanFlowMeshCell) => {
            const c = flowMeshColor(d.densityPerSqM, rainScenarioActive);
            return [c[0], c[1], c[2], Math.round(c[3] * 0.72)];
          },
          pickable: true,
          onClick: (info: { object?: HumanFlowMeshCell }) => {
            if (info.object) {
              onSelectObject(info.object.rid, {
                label: `${info.object.districtJa} 250m 人流メッシュ (k≥${info.object.kAnonymityMin})`,
                kind: ':flow/PedestrianMeshDensity',
              });
            }
          },
        }));
      }
    }

    // 6. Traffic Volume Color-Coded Road Links
    if (isTokyoRegion && isShowDynamic && overlays.traffic && trafficLinks.length > 0 && PathLayer && activeBand !== 'L-0.5') {
      const roadAlpha = activeBand === 'L-1.5' ? 0.8 : 1;
      built.push(new PathLayer({
        id: 'dynamic-traffic-links',
        data: trafficLinks,
        getPath: (d: RoadLinkTelemetry) => {
          const slug = ridSlug(d.rid);
          const poly = TRAFFIC_LINK_POLYLINES[slug] ?? [[d.lon - 0.0009, d.lat - 0.0004], [d.lon + 0.0009, d.lat + 0.0004]];
          return poly.map(([lon, lat]) => [lon, lat, 3.5]);
        },
        getWidth: (d: RoadLinkTelemetry) => {
          const isHot = highlightedTraffic.has(d.rid) || highlightedRoads.has(d.roadRid) || d.laneClosureActive;
          return isHot ? 8 : Math.max(4, Math.min(7, d.volumeVehPerHour / 320));
        },
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
        getColor: (d: RoadLinkTelemetry) => {
          const isHot = highlightedTraffic.has(d.rid) || highlightedRoads.has(d.roadRid) || d.rid === selectedRid;
          const c = trafficColor(d.congestionIndex, d.laneClosureActive, isHot);
          return [c[0], c[1], c[2], Math.round(c[3] * roadAlpha)];
        },
        pickable: true,
        onClick: (info: { object?: RoadLinkTelemetry }) => {
          if (info.object) onSelectObject(info.object.rid, { label: info.object.labelJa, kind: ':traffic/RoadLinkTelemetry' });
        },
        updateTriggers: { getColor: [selectedRid, vertexHighlight?.scenarioId, roadAlpha] },
      }));
    }

    // 6b. Calm Living Flow Animations (k>=15 aggregate human-flow breathing, station ridership, traffic dots, JMA wind drift)
    if (isTokyoRegion && isShowDynamic && activeBand !== 'L-0.5') {
      const flowActive = livingMotionEnabled && !reducedMotion;
      if (overlays.humanFlow && flowMeshes.length > 0 && ScatterplotLayer && flowActive) {
        const breathRings = computeTokyoHumanFlowBreathing(flowMeshes, flowPhaseSec);
        if (breathRings.length > 0) {
          built.push(new ScatterplotLayer({
            id: 'dynamic-human-flow-breathing',
            data: breathRings,
            getPosition: (d: TokyoHumanFlowBreathRing) => [d.lon, d.lat, 8],
            radiusUnits: 'meters',
            getRadius: (d: TokyoHumanFlowBreathRing) => d.radiusM,
            filled: false,
            stroked: true,
            lineWidthUnits: 'pixels',
            getLineWidth: 1.4,
            getLineColor: (d: TokyoHumanFlowBreathRing) =>
              rainScenarioActive
                ? [14, 116, 144, d.alpha]
                : (isNight ? [232, 134, 98, d.alpha] : [181, 71, 47, d.alpha]),
            parameters: { depthCompare: 'always', depthWriteEnabled: false },
            pickable: false,
            updateTriggers: { getRadius: [flowPhaseSec], getLineColor: [flowPhaseSec, rainScenarioActive, isNight] },
          }));
        }
      }
      if (overlays.humanFlow && ridershipCorridors.length > 0) {
        if (PathLayer) {
          built.push(new PathLayer({
            id: 'dynamic-ridership-corridors',
            data: ridershipCorridors,
            getPath: (d: TokyoRidershipCorridor) => d.path,
            getWidth: activeBand === 'L-1.5' ? 3.0 : 2.2,
            widthUnits: 'pixels',
            capRounded: true,
            getColor: (d: TokyoRidershipCorridor) => {
              if (d.rid === selectedRid) return [185, 56, 21, 245];
              if (d.colorKey === 'shinkansen') return isNight ? [96, 165, 250, 145] : [44, 95, 124, 145];
              if (d.colorKey === 'metro') return isNight ? [251, 146, 60, 138] : [181, 71, 47, 138];
              return isNight ? [148, 163, 184, 132] : [34, 32, 29, 118];
            },
            parameters: { depthCompare: 'always', depthWriteEnabled: false },
            pickable: true,
            onClick: (info: { object?: TokyoRidershipCorridor }) => {
              if (info.object) {
                onSelectObject(info.object.rid, {
                  label: `${info.object.stationNameJa} (${info.object.directionLabel})`,
                  kind: ':flow/StationRidershipFlow',
                });
              }
            },
          }));
        }
        if (ScatterplotLayer && flowActive) {
          const riderDots = computeTokyoRidershipFlowParticles(ridershipFlows, flowPhaseSec);
          if (riderDots.length > 0) {
            built.push(new ScatterplotLayer({
              id: 'dynamic-ridership-flow-dots',
              data: riderDots,
              getPosition: (d: TokyoFlowDot) => [d.lon, d.lat, d.alt],
              radiusUnits: 'pixels',
              getRadius: 3.1,
              getFillColor: (d: TokyoFlowDot) => {
                if (d.colorKey === 'shinkansen') return isNight ? [125, 211, 252, 225] : [44, 95, 124, 215];
                if (d.colorKey === 'metro') return isNight ? [253, 186, 116, 220] : [181, 71, 47, 210];
                return isNight ? [226, 232, 240, 215] : [34, 32, 29, 195];
              },
              stroked: true,
              lineWidthUnits: 'pixels',
              getLineWidth: 0.9,
              getLineColor: isNight ? [11, 14, 22, 180] : [249, 246, 238, 220],
              parameters: { depthCompare: 'always', depthWriteEnabled: false },
              pickable: true,
              onClick: (info: { object?: TokyoFlowDot }) => {
                if (info.object) {
                  onSelectObject(info.object.rid, {
                    label: info.object.label,
                    kind: ':flow/StationRidershipFlow',
                  });
                }
              },
              updateTriggers: { getPosition: [flowPhaseSec] },
            }));
          }
        }
      }
      if (overlays.traffic && trafficLinks.length > 0 && ScatterplotLayer && flowActive) {
        const trafficDots = computeTokyoTrafficFlowParticles(trafficLinks, TRAFFIC_LINK_POLYLINES, flowPhaseSec);
        if (trafficDots.length > 0) {
          built.push(new ScatterplotLayer({
            id: 'dynamic-traffic-flow-dots',
            data: trafficDots,
            getPosition: (d: TokyoFlowDot) => [d.lon, d.lat, d.alt],
            radiusUnits: 'pixels',
            getRadius: 2.6,
            getFillColor: (d: TokyoFlowDot) => {
              if (d.colorKey === 'congested') return isNight ? [251, 146, 60, 235] : [181, 71, 47, 225];
              if (d.colorKey === 'moderate') return isNight ? [250, 204, 21, 220] : [156, 107, 31, 215];
              return isNight ? [94, 234, 212, 215] : [61, 107, 79, 210];
            },
            stroked: true,
            lineWidthUnits: 'pixels',
            getLineWidth: 0.8,
            getLineColor: isNight ? [15, 23, 42, 180] : [250, 246, 238, 220],
            parameters: { depthCompare: 'always', depthWriteEnabled: false },
            pickable: false,
            updateTriggers: { getPosition: [flowPhaseSec] },
          }));
        }
      }
      if (overlays.weather && dynamicSnapshot?.weather && PathLayer && flowActive) {
        const windSegs = computeJmaWindDriftVectors(dynamicSnapshot.weather, flowPhaseSec);
        if (windSegs.length > 0) {
          built.push(new PathLayer({
            id: 'dynamic-weather-wind-vectors',
            data: windSegs,
            getPath: (d: { path: ReadonlyArray<readonly [number, number, number]> }) => d.path,
            getWidth: 1.25,
            widthUnits: 'pixels',
            capRounded: true,
            getColor: isNight ? [125, 178, 208, 128] : [44, 95, 124, 118],
            parameters: { depthCompare: 'always', depthWriteEnabled: false },
            pickable: false,
            updateTriggers: { getPath: [flowPhaseSec] },
          }));
        }
      }

      // AWAI-5252 Phase 2: Restrained indigo Bot / Collector arcs over Tokyo Station
      if (showBotArcs && botArcs.length > 0 && ArcLayer) {
        built.push(new ArcLayer({
          id: 'sub-earth-living-bot-arcs',
          data: botArcs,
          greatCircle: false,
          numSegments: 28,
          getHeight: 0.35,
          getSourcePosition: (a: LivingBotIngestArc) => [a.fromLon, a.fromLat, 24],
          getTargetPosition: (a: LivingBotIngestArc) => [a.toLon, a.toLat, 24],
          getSourceColor: (a: LivingBotIngestArc) => {
            const entry = botEntriesById?.get(a.id);
            const isSel = selectedBotEntryId === a.id;
            if (entry?.provenance === 'pinned-fallback') {
              return isNight ? [217, 160, 74, isSel ? 235 : 140] : [156, 107, 31, isSel ? 230 : 128];
            }
            return isNight ? [126, 192, 224, isSel ? 245 : 155] : [44, 95, 124, isSel ? 240 : 145];
          },
          getTargetColor: (a: LivingBotIngestArc) => {
            const isSel = selectedBotEntryId === a.id;
            return isNight ? [126, 192, 224, isSel ? 210 : 88] : [44, 95, 124, isSel ? 200 : 78];
          },
          getWidth: (a: LivingBotIngestArc) => (selectedBotEntryId === a.id ? 2.6 : 1.45),
          widthUnits: 'pixels',
          pickable: true,
          onClick: (info: { object?: LivingBotIngestArc }) => {
            if (info.object && onSelectBotEntry) onSelectBotEntry(info.object.id);
          },
          updateTriggers: { getSourceColor: [selectedBotEntryId, isNight], getTargetColor: [selectedBotEntryId, isNight], getWidth: [selectedBotEntryId] },
        }));

        if (ScatterplotLayer && flowActive && botEntriesById) {
          const dots = computeBotArcPulseDots(botArcs, botEntriesById, flowPhaseSec);
          if (dots.length > 0) {
            built.push(new ScatterplotLayer({
              id: 'sub-earth-living-bot-pulses',
              data: dots,
              getPosition: (d: BotArcPulseDot) => [d.lon, d.lat, 38],
              radiusUnits: 'pixels',
              getRadius: (d: BotArcPulseDot) => (selectedBotEntryId === d.entryId ? 4.4 : 3.2),
              getFillColor: (d: BotArcPulseDot) =>
                d.provenance === 'pinned-fallback'
                  ? (isNight ? [217, 160, 74, 215] : [156, 107, 31, 205])
                  : (isNight ? [126, 192, 224, 225] : [44, 95, 124, 215]),
              stroked: true,
              lineWidthUnits: 'pixels',
              getLineWidth: 0.9,
              getLineColor: isNight ? [15, 23, 42, 200] : [250, 246, 238, 220],
              parameters: { depthCompare: 'always', depthWriteEnabled: false },
              pickable: false,
              updateTriggers: { getPosition: [flowPhaseSec] },
            }));
          }
        }
      }
    }

    // 7. Smooth Rising L-2 / L-3 Extruded 3D PLATEAU Buildings (elevationScale: 0 -> 1!)
    // When a BIM building is selected at L-2.5..L-3, exclude its opaque box so stacked 3D storey slices shine cleanly.
    if (isTokyoRegion && l2Data && PolygonLayer && wBuildings > 0.02 && activeBand !== 'L-0.5') {
      const hasActiveBimSlice = bimControlBarVisible && Boolean(activeBimPack);
      const filteredBuildings = hasActiveBimSlice
        ? l2Data.buildings.filter((b) => b.rid !== activeBimPack!.phase4BuildingRid)
        : l2Data.buildings;
      const isTranslucent = activeBand === 'L-3' || hasActiveBimSlice;
      built.push(new PolygonLayer({
        id: 'sub-earth-plateau-buildings',
        data: filteredBuildings,
        getPolygon: (d: L2PlateauBuilding) => d.footprint,
        extruded: true,
        wireframe: false,
        filled: true,
        stroked: true,
        opacity: hasActiveBimSlice ? 0.30 : (isTranslucent ? 0.36 : Math.max(0.55, wBuildings)),
        material: {
          ambient: 0.56,
          diffuse: 0.65,
          shininess: 18,
          specularColor: [248, 244, 236],
        },
        getElevation: (d: L2PlateauBuilding) => d.heightMeters,
        elevationScale: Math.max(0.08, liveBlend.buildingElevationScale),
        getFillColor: (d: L2PlateauBuilding) =>
          buildingColor(d, isNight, highlightedBuildings.has(d.rid), d.rid === selectedRid, isTranslucent, wBuildings),
        getLineColor: (d: L2PlateauBuilding) => {
          if (highlightedBuildings.has(d.rid) || d.rid === selectedRid) return [185, 56, 21, 255];
          if (d.hasActiveConstruction) return [145, 36, 12, 235];
          return isNight ? [148, 163, 184, 155] : [87, 83, 78, 175];
        },
        lineWidthUnits: 'pixels',
        getLineWidth: isTranslucent ? 0.8 : 1.15,
        pickable: true,
        autoHighlight: true,
        highlightColor: [225, 84, 34, 210],
        onClick: (info: { object?: L2PlateauBuilding }) => {
          if (info.object) {
            onSelectObject(info.object.rid, { label: info.object.nameJa, kind: ':geo/Building', building: info.object });
          }
        },
        updateTriggers: {
          getFillColor: [isNight, selectedRid, vertexHighlight?.scenarioId, isTranslucent, Math.round(wBuildings * 10)],
          elevationScale: [Math.round(liveBlend.buildingElevationScale * 20)],
        },
      }));
    }

    // 7b. L-2 / Unselected BIM-Ready Landmark Rings (Sumi & Washi land-price / PML indicators; 0 pack fetch at L-2!)
    if (
      isTokyoRegion
      && buildingsIndex
      && (activeBand === 'L-2' || ((activeBand === 'L-2.5' || activeBand === 'L-3') && !selectedBimBuildingId))
    ) {
      const idxEntries = buildingsIndex.buildings;
      if (PathLayer) {
        const ringPaths = idxEntries.flatMap((b) => {
          const elev = b.heightMeters * Math.max(0.25, liveBlend.buildingElevationScale) + 3;
          const collarPoly = scaleFootprintAroundCenter(b.footprint, b.lon, b.lat, 1.16);
          return [
            { entry: b, path: b.footprint.map(([lon, lat]) => [lon, lat, elev]), roof: true },
            { entry: b, path: collarPoly.map(([lon, lat]) => [lon, lat, 3.5]), roof: false },
          ];
        });
        built.push(new PathLayer({
          id: 'bim-index-landmark-rings',
          data: ringPaths,
          getPath: (d: { path: Array<[number, number, number]> }) => d.path,
          getWidth: (d: { roof: boolean }) => (d.roof ? 3.5 : 2.6),
          widthUnits: 'pixels',
          getColor: (d: { roof: boolean }) => (d.roof ? [180, 83, 9, 245] : [14, 116, 144, 225]),
          parameters: { depthCompare: 'always', depthWriteEnabled: false },
          pickable: true,
          onClick: (info: { object?: { entry: BuildingsIndexPayload['buildings'][number] } }) => {
            if (!info.object) return;
            if (activeBand === 'L-2') {
              onSelectObject(info.object.entry.phase4BuildingRid, { label: info.object.entry.nameJa, kind: ':geo/Building' });
            } else {
              onSelectBimBuilding?.(info.object.entry.buildingId);
            }
          },
        }));
      }
      if (ScatterplotLayer) {
        built.push(new ScatterplotLayer({
          id: 'bim-index-landmark-beacons',
          data: idxEntries,
          getPosition: (b: BuildingsIndexPayload['buildings'][number]) => [
            b.lon,
            b.lat,
            b.heightMeters * Math.max(0.25, liveBlend.buildingElevationScale) + 8,
          ],
          radiusUnits: 'pixels',
          getRadius: 9,
          getFillColor: [180, 83, 9, 245],
          stroked: true,
          getLineColor: [247, 245, 240, 255],
          lineWidthUnits: 'pixels',
          getLineWidth: 2,
          parameters: { depthCompare: 'always', depthWriteEnabled: false },
          pickable: true,
          onClick: (info: { object?: BuildingsIndexPayload['buildings'][number] }) => {
            if (!info.object) return;
            if (activeBand === 'L-2') {
              onSelectObject(info.object.phase4BuildingRid, { label: info.object.nameJa, kind: ':geo/Building' });
            } else {
              onSelectBimBuilding?.(info.object.buildingId);
            }
          },
        }));
      }
    }

    // 7c. Selected Single-Building 3D Storey BIM Slice & Underground B4-B1 Cutaway + MEP Equipment (ALL 6 Cities!)
    if (bimControlBarVisible && unifiedBimPack) {
      const visibleStoreys = filterBimStoreysBySlice(unifiedBimPack.bimStoreys, bimStoreyFilter);
      const underStorey = visibleStoreys.find((s) => s.tierKind === 'underground');
      const aboveStoreys = visibleStoreys.filter((s) => s.tierKind !== 'underground');

      const tierScale = (kind: BuildingStoreySlice['tierKind']): number => {
        if (kind === 'underground') return 1.07;
        if (kind === 'podium-retail') return 1.0;
        if (kind === 'mechanical-transfer') return 0.96;
        if (kind === 'office-tower') return 0.93;
        return 0.84;
      };

      const tierColor = (kind: BuildingStoreySlice['tierKind'], highlighted: boolean, subIdx = 0): [number, number, number, number] => {
        if (highlighted) return [220, 38, 38, kind === 'underground' ? 215 : (subIdx % 2 === 0 ? 185 : 210)];
        if (kind === 'underground') return isNight ? [14, 116, 144, 195] : [12, 102, 130, 192];
        if (kind === 'podium-retail') return isNight ? [184, 108, 48, 228] : [176, 98, 42, 228];
        if (kind === 'mechanical-transfer') return isNight ? [56, 70, 90, 244] : [42, 54, 72, 242];
        if (kind === 'office-tower') {
          if (isNight) return subIdx % 2 === 0 ? [96, 114, 138, 168] : [68, 84, 108, 184];
          return subIdx % 2 === 0 ? [126, 146, 170, 182] : [92, 112, 138, 194];
        }
        return isNight ? [42, 52, 68, 244] : [28, 34, 44, 244];
      };

      const tierLineColor = (kind: BuildingStoreySlice['tierKind'], highlighted: boolean): [number, number, number, number] => {
        if (highlighted) return [127, 29, 29, 255];
        if (kind === 'underground') return [6, 182, 212, 255];
        if (kind === 'podium-retail') return [120, 53, 15, 250];
        if (kind === 'mechanical-transfer') return [15, 23, 42, 255];
        if (kind === 'office-tower') return isNight ? [226, 232, 240, 225] : [30, 41, 59, 235];
        return [15, 23, 42, 255];
      };

      // Subsurface B4-B1 stepped slabs (drawn cleanly beneath ground plane with cyan floor outlines!)
      if (underStorey && PolygonLayer) {
        const isHotUnder = highlightedBimTiers.has('underground');
        const fpUnder = scaleFootprintAroundCenter(unifiedBimPack.footprint, unifiedBimPack.lon, unifiedBimPack.lat, 1.1);
        const levels = Math.max(2, Math.min(5, unifiedBimPack.floorsBelowGround || 4));
        const totalDepth = Math.abs(underStorey.elevationMaxM - underStorey.elevationMinM);
        const stepH = totalDepth / levels;
        const basementSlabs = Array.from({ length: levels }, (_, idx) => {
          const zBase = underStorey.elevationMinM + idx * stepH;
          return {
            slice: underStorey,
            floorName: `B${levels - idx}F`,
            polygon: fpUnder.map(([lon, lat]) => [lon, lat, zBase] as [number, number, number]),
            elevation: Math.max(1.8, stepH - 0.8),
            highlighted: isHotUnder,
            idx,
          };
        });
        built.push(new PolygonLayer({
          id: 'bim-underground-slabs',
          data: basementSlabs,
          getPolygon: (d: { polygon: [number, number, number][] }) => d.polygon,
          extruded: true,
          filled: true,
          stroked: true,
          wireframe: false,
          getElevation: (d: { elevation: number }) => d.elevation,
          getFillColor: (d: { highlighted: boolean; idx: number }) => tierColor('underground', d.highlighted, d.idx),
          getLineColor: (d: { highlighted: boolean }) => tierLineColor('underground', d.highlighted),
          lineWidthUnits: 'pixels',
          getLineWidth: 2,
          parameters: { depthCompare: 'always', depthWriteEnabled: false },
          pickable: true,
          onClick: () => onSelectBimBuilding?.(unifiedBimPack.buildingId),
          updateTriggers: { getFillColor: [isHotUnder, isNight], getLineColor: [isHotUnder] },
        }));

        if (PathLayer) {
          built.push(new PathLayer({
            id: 'bim-basement-pit-collar',
            data: [{ path: fpUnder.map(([lon, lat]) => [lon, lat, 1.0]) }],
            getPath: (d: { path: number[][] }) => d.path,
            getWidth: 3.4,
            widthUnits: 'pixels',
            getColor: isHotUnder ? [220, 38, 38, 255] : [6, 182, 212, 250],
            parameters: { depthCompare: 'always', depthWriteEnabled: false },
            pickable: false,
          }));
        }
      }

      // Above-ground extruded 3D storey slabs (alternating architectural sub-bands for crisp monograph contrast)
      if (aboveStoreys.length > 0 && PolygonLayer) {
        type AboveSlabItem = {
          slice: BuildingStoreySlice;
          polygon: [number, number, number][];
          elevation: number;
          highlighted: boolean;
          subIdx: number;
        };
        const aboveItems: AboveSlabItem[] = [];
        const ribPaths: Array<{ path: [number, number, number][]; highlighted: boolean }> = [];
        for (const sl of aboveStoreys) {
          const isHot = highlightedBimTiers.has(sl.tierKind);
          const fp = scaleFootprintAroundCenter(unifiedBimPack.footprint, unifiedBimPack.lon, unifiedBimPack.lat, tierScale(sl.tierKind));
          const span = Math.max(2, sl.elevationMaxM - sl.elevationMinM);
          if (sl.tierKind === 'office-tower' && span > 36) {
            const subBands = Math.max(4, Math.min(10, Math.round(span / 32)));
            const bandH = span / subBands;
            for (let i = 0; i < subBands; i += 1) {
              const zb = sl.elevationMinM + i * bandH;
              aboveItems.push({
                slice: sl,
                polygon: fp.map(([lon, lat]) => [lon, lat, zb]),
                elevation: Math.max(3, bandH - 2.2),
                highlighted: isHot,
                subIdx: i,
              });
              ribPaths.push({
                path: fp.map(([lon, lat]) => [lon, lat, zb + bandH - 2.2]),
                highlighted: isHot,
              });
            }
          } else {
            aboveItems.push({
              slice: sl,
              polygon: fp.map(([lon, lat]) => [lon, lat, sl.elevationMinM]),
              elevation: Math.max(2, span - 1.2),
              highlighted: isHot,
              subIdx: 0,
            });
            ribPaths.push({
              path: fp.map(([lon, lat]) => [lon, lat, sl.elevationMaxM - 1.2]),
              highlighted: isHot,
            });
          }
        }
        built.push(new PolygonLayer({
          id: 'bim-above-ground-slabs',
          data: aboveItems,
          getPolygon: (d: AboveSlabItem) => d.polygon,
          extruded: true,
          filled: true,
          stroked: true,
          wireframe: false,
          material: { ambient: 0.44, diffuse: 0.42, shininess: 8, specularColor: [215, 215, 210] },
          getElevation: (d: AboveSlabItem) => d.elevation,
          getFillColor: (d: AboveSlabItem) => tierColor(d.slice.tierKind, d.highlighted, d.subIdx),
          getLineColor: (d: AboveSlabItem) => tierLineColor(d.slice.tierKind, d.highlighted),
          lineWidthUnits: 'pixels',
          getLineWidth: 1.7,
          pickable: true,
          onClick: () => onSelectBimBuilding?.(unifiedBimPack.buildingId),
          updateTriggers: {
            getFillColor: [isNight, vertexHighlight?.scenarioId, bimStoreyFilter, unifiedBimPack.buildingId],
            getLineColor: [isNight, vertexHighlight?.scenarioId, bimStoreyFilter, unifiedBimPack.buildingId],
          },
        }));

        if (PathLayer && ribPaths.length > 0) {
          built.push(new PathLayer({
            id: 'bim-storey-ribs',
            data: ribPaths,
            getPath: (d: { path: [number, number, number][] }) => d.path,
            getWidth: 2.0,
            widthUnits: 'pixels',
            getColor: (d: { highlighted: boolean }) => (d.highlighted ? [153, 27, 27, 255] : isNight ? [226, 232, 240, 220] : [22, 22, 20, 215]),
            pickable: false,
          }));
        }
      }

      // Observed PLATEAU/Overture outer envelope solid Sumi wireframe (distinguishes observed shell vs hypothesis BIM!)
      if (PathLayer) {
        const fpObs = unifiedBimPack.footprint;
        const hObs = unifiedBimPack.envelopeHeightMeters;
        const envPaths: Array<{ path: [number, number, number][] }> = [
          { path: fpObs.map(([lon, lat]) => [lon, lat, 0.5]) },
          { path: fpObs.map(([lon, lat]) => [lon, lat, hObs]) },
        ];
        for (let i = 0; i < Math.min(4, fpObs.length); i += 1) {
          const [lon, lat] = fpObs[i]!;
          envPaths.push({ path: [[lon, lat, 0.5], [lon, lat, hObs]] });
        }
        built.push(new PathLayer({
          id: 'bim-observed-envelope',
          data: envPaths,
          getPath: (d: { path: [number, number, number][] }) => d.path,
          getWidth: 2.2,
          widthUnits: 'pixels',
          getColor: isNight ? [247, 245, 240, 200] : [22, 22, 20, 210],
          pickable: false,
        }));
      }

      // MEP Equipment 3D Columns, Underground X-Ray Columns, Alert Rings & Beacons
      if (bimShowMep && bimMepPlacements.length > 0) {
        const underMep = bimMepPlacements.filter((p) => p.isUnderground);
        const aboveMep = bimMepPlacements.filter((p) => !p.isUnderground);
        const alertMep = bimMepPlacements.filter(
          (p) => p.asset.inspectionOverdue || highlightedBimCategories.has(p.asset.category),
        );

        if (ColumnLayer && underMep.length > 0) {
          built.push(new ColumnLayer({
            id: 'bim-mep-underground-columns',
            data: underMep,
            diskResolution: 8,
            radius: 3.4,
            extruded: true,
            getPosition: (d: UnifiedBimMepPlacement) => [d.lon, d.lat, d.zBaseM],
            getElevation: (d: UnifiedBimMepPlacement) => d.heightM,
            getFillColor: (d: UnifiedBimMepPlacement) => {
              const hot = d.asset.inspectionOverdue || highlightedBimCategories.has(d.asset.category);
              return hot ? [220, 38, 38, 250] : [d.color[0], d.color[1], d.color[2], 242];
            },
            stroked: true,
            getLineColor: [247, 245, 240, 245],
            lineWidthUnits: 'pixels',
            getLineWidth: 1.2,
            parameters: { depthCompare: 'always', depthWriteEnabled: false },
            pickable: true,
            onClick: (info: { object?: UnifiedBimMepPlacement }) => {
              if (info.object) onSelectBimMepAsset?.(info.object.asset);
            },
          }));
        }

        if (ColumnLayer && aboveMep.length > 0) {
          built.push(new ColumnLayer({
            id: 'bim-mep-columns',
            data: aboveMep,
            diskResolution: 8,
            radius: 3.2,
            extruded: true,
            getPosition: (d: UnifiedBimMepPlacement) => [d.lon, d.lat, d.zBaseM],
            getElevation: (d: UnifiedBimMepPlacement) => d.heightM,
            getFillColor: (d: UnifiedBimMepPlacement) => {
              const hot = d.asset.inspectionOverdue || highlightedBimCategories.has(d.asset.category);
              return hot ? [220, 38, 38, 232] : [d.color[0], d.color[1], d.color[2], 222];
            },
            stroked: true,
            getLineColor: [247, 245, 240, 235],
            lineWidthUnits: 'pixels',
            getLineWidth: 1.2,
            pickable: true,
            onClick: (info: { object?: UnifiedBimMepPlacement }) => {
              if (info.object) onSelectBimMepAsset?.(info.object.asset);
            },
          }));
        }

        if (PathLayer && alertMep.length > 0) {
          const alertRings = alertMep.flatMap((d) =>
            buildDashedCircleSegments(
              d.lon,
              d.lat,
              Math.max(12, d.radiusM * 2.8),
              d.isUnderground ? d.zBaseM + d.heightM : d.zBaseM + d.heightM * 0.55,
              12,
            ).map((s) => ({ ...s, assetId: d.asset.assetId })),
          );
          built.push(new PathLayer({
            id: 'bim-mep-alert-rings',
            data: alertRings,
            getPath: (d: { path: [number, number, number][] }) => d.path,
            getWidth: 3.4,
            widthUnits: 'pixels',
            getColor: [220, 38, 38, 255],
            parameters: { depthCompare: 'always', depthWriteEnabled: false },
            pickable: false,
          }));
        }

        if (ScatterplotLayer) {
          built.push(new ScatterplotLayer({
            id: 'bim-mep-beacons',
            data: bimMepPlacements,
            getPosition: (d: UnifiedBimMepPlacement) => [d.lon, d.lat, d.zBaseM + d.heightM + 2],
            radiusUnits: 'pixels',
            getRadius: (d: UnifiedBimMepPlacement) => (d.asset.inspectionOverdue || highlightedBimCategories.has(d.asset.category) ? 9.5 : 6.5),
            getFillColor: (d: UnifiedBimMepPlacement) => {
              const hot = d.asset.inspectionOverdue || highlightedBimCategories.has(d.asset.category);
              return hot ? [220, 38, 38, 255] : [d.color[0], d.color[1], d.color[2], 255];
            },
            stroked: true,
            getLineColor: [247, 245, 240, 255],
            lineWidthUnits: 'pixels',
            getLineWidth: 2,
            parameters: { depthCompare: 'always', depthWriteEnabled: false },
            pickable: true,
            onClick: (info: { object?: UnifiedBimMepPlacement }) => {
              if (info.object) onSelectBimMepAsset?.(info.object.asset);
            },
          }));
        }
      }
    }

    // 8. Underground Passages (Yaechika / Marunouchi / Gyoko / Otemachi / Gransta — Tokyo ONLY)
    if (isTokyoRegion && isShowDynamic && overlays.underground && undergroundPassages.length > 0 && wUnderground > 0.05 && PathLayer) {
      const ugSegments = undergroundPassages.flatMap((ug) => {
        const hot = highlightedUndergrounds.has(ug.rid) || rainScenarioActive || ug.rid === selectedRid;
        return buildDashedPolylineSegments(ug.coords, 8, hot ? 34 : 26, 16).map((seg) => ({
          ...seg,
          passage: ug,
          hot,
        }));
      });
      built.push(new PathLayer({
        id: 'dynamic-underground-passages',
        data: ugSegments,
        getPath: (d: { path: Array<[number, number, number]> }) => d.path,
        getWidth: (d: { hot: boolean }) => (d.hot ? 7.5 : 5.5),
        widthUnits: 'pixels',
        capRounded: true,
        getColor: (d: { hot: boolean; passage: UndergroundPassageRecord }) => {
          if (d.passage.rid === selectedRid) return [225, 58, 22, 255];
          if (d.hot) return [8, 145, 178, a255(0.95 * wUnderground)];
          return [30, 64, 175, a255(0.84 * wUnderground)];
        },
        parameters: { depthCompare: 'always', depthWriteEnabled: false },
        pickable: true,
        onClick: (info: { object?: { passage: UndergroundPassageRecord } }) => {
          if (info.object) {
            onSelectObject(info.object.passage.rid, {
              label: info.object.passage.labelJa,
              kind: ':geo/UndergroundPassage',
            });
          }
        },
        updateTriggers: { getColor: [selectedRid, rainScenarioActive, vertexHighlight?.scenarioId, wUnderground] },
      }));
    }

    // 9. Events Venue Markers & Attendance Rings (Tokyo ONLY)
    if (isTokyoRegion && isShowDynamic && overlays.events && urbanEvents.length > 0 && activeBand !== 'L-0.5') {
      if (PathLayer) {
        const evRings = urbanEvents.map((ev) => ({
          ev,
          path: buildDashedCircleSegments(ev.lon, ev.lat, Math.max(38, Math.min(180, Math.sqrt(ev.expectedAttendance) * 2.2)), 10, 14),
        })).flatMap((item) => item.path.map((s) => ({ ...s, ev: item.ev })));
        built.push(new PathLayer({
          id: 'dynamic-event-rings',
          data: evRings,
          getPath: (d: { path: Array<[number, number, number]> }) => d.path,
          getWidth: (d: { ev: UrbanEventRecord }) => (highlightedEvents.has(d.ev.rid) ? 3.5 : 2.2),
          widthUnits: 'pixels',
          getColor: (d: { ev: UrbanEventRecord }) =>
            highlightedEvents.has(d.ev.rid) || d.ev.rid === selectedRid
              ? [185, 56, 21, 250]
              : [124, 58, 237, 235],
          parameters: { depthCompare: 'always', depthWriteEnabled: false },
          pickable: false,
        }));
      }
      if (ScatterplotLayer) {
        built.push(new ScatterplotLayer({
          id: 'dynamic-event-pins',
          data: urbanEvents,
          getPosition: (d: UrbanEventRecord) => [d.lon, d.lat, 14],
          radiusUnits: 'pixels',
          getRadius: (d: UrbanEventRecord) => (highlightedEvents.has(d.rid) || d.rid === selectedRid ? 11 : 7.5),
          getFillColor: (d: UrbanEventRecord) => (highlightedEvents.has(d.rid) ? [185, 56, 21, 250] : [124, 58, 237, 240]),
          stroked: true,
          getLineColor: [247, 245, 240, 255],
          lineWidthUnits: 'pixels',
          getLineWidth: 2,
          parameters: { depthCompare: 'always', depthWriteEnabled: false },
          pickable: true,
          onClick: (info: { object?: UrbanEventRecord }) => {
            if (info.object) onSelectObject(info.object.rid, { label: info.object.labelJa, kind: info.object.kotobaType });
          },
        }));
      }
    }

    // 10. L-3 Street 3D Objects (construction sites, street-view poses, cranes — Tokyo ONLY)
    if (isTokyoRegion && l3Data && wStreet > 0.05 && activeBand !== 'L-0.5') {
      const constructionSites = l3Data.objects.filter((o) => o.kotobaType === ':kensetsu/ConstructionSite');
      const signs = l3Data.objects.filter((o) => o.kotobaType === ':geo/TrafficSign');
      const signals = l3Data.objects.filter((o) => o.kotobaType === ':geo/TrafficSignal');
      const equipment = l3Data.objects.filter((o) => o.epistemicStatus === 'hypothesis');

      if (PolygonLayer && constructionSites.length > 0) {
        built.push(new PolygonLayer({
          id: 'sub-earth-l3-construction-zones',
          data: constructionSites,
          getPolygon: (d: L3StreetObject) =>
            buildRectAround(d.lon, d.lat, d.rid.includes('yaesu-2') ? 46 : 24, d.rid.includes('yaesu-2') ? 60 : 52, 17),
          filled: true,
          stroked: true,
          extruded: true,
          getElevation: 3.5,
          getFillColor: (d: L3StreetObject) =>
            highlightedSites.has(d.rid) || d.rid === selectedRid ? [185, 56, 21, 130] : [185, 56, 21, 78],
          getLineColor: [185, 56, 21, 250],
          getLineWidth: 2.2,
          lineWidthUnits: 'pixels',
          pickable: true,
          onClick: (info: { object?: L3StreetObject }) => {
            if (info.object) onSelectObject(info.object.rid, { label: info.object.labelJa, kind: info.object.kotobaType, streetObj: info.object });
          },
        }));
      }
      if (PolygonLayer && streetViewScenes.length > 0) {
        built.push(new PolygonLayer({
          id: 'sub-earth-l3-streetview-cones',
          data: streetViewScenes,
          getPolygon: (s: L3StreetViewScene) => buildCameraConePolygon(s, 72),
          filled: true,
          stroked: true,
          getFillColor: (s: L3StreetViewScene) =>
            activePoseRid === s.rid ? [29, 78, 216, 115] : [29, 78, 216, 48],
          getLineColor: [29, 78, 216, 230],
          getLineWidth: 1.4,
          lineWidthUnits: 'pixels',
          pickable: true,
          onClick: (info: { object?: L3StreetViewScene }) => {
            if (info.object) flyToPose(info.object);
          },
        }));
      }
      if (ColumnLayer && equipment.length > 0) {
        built.push(new ColumnLayer({
          id: 'sub-earth-l3-equipment-masts',
          data: equipment,
          diskResolution: 6,
          radius: 5.5,
          extruded: true,
          getPosition: (d: L3StreetObject) => [d.lon, d.lat],
          getElevation: (d: L3StreetObject) => (d.rid.includes('crane') ? 48 : d.rid.includes('lift') ? 18 : 12),
          getFillColor: [217, 119, 6, 235],
          getLineColor: [185, 56, 21, 255],
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: 1.5,
          pickable: true,
          onClick: (info: { object?: L3StreetObject }) => {
            if (info.object) onSelectObject(info.object.rid, { label: info.object.labelJa, kind: info.object.kotobaType, streetObj: info.object });
          },
        }));
      }
      if (PathLayer && equipment.length > 0) {
        const hypEquipRings = equipment.flatMap((d) =>
          buildDashedCircleSegments(d.lon, d.lat, 22, 6, 10).map((s) => ({ ...s, obj: d })),
        );
        built.push(new PathLayer({
          id: 'sub-earth-l3-hypothesis-rings',
          data: hypEquipRings,
          getPath: (d: { path: Array<[number, number, number]> }) => d.path,
          getWidth: 2.5,
          widthUnits: 'pixels',
          getColor: [217, 119, 6, 250],
          parameters: { depthCompare: 'always', depthWriteEnabled: false },
          pickable: false,
        }));
      }
      if (ScatterplotLayer) {
        built.push(new ScatterplotLayer({
          id: 'sub-earth-l3-signs',
          data: [...signs, ...signals],
          getPosition: (d: L3StreetObject) => [d.lon, d.lat, 11],
          radiusUnits: 'pixels',
          getRadius: 5.5,
          getFillColor: (d: L3StreetObject) => (d.kotobaType === ':geo/TrafficSignal' ? [15, 118, 110, 245] : [29, 78, 216, 245]),
          stroked: true,
          getLineColor: [247, 245, 240, 250],
          lineWidthUnits: 'pixels',
          getLineWidth: 1.5,
          pickable: true,
          onClick: (info: { object?: L3StreetObject }) => {
            if (info.object) onSelectObject(info.object.rid, { label: info.object.labelJa, kind: info.object.kotobaType, streetObj: info.object });
          },
        }));
      }
    }

    // 11. Dynamic Mobility Vehicles (Observed Transit + PII-redacted CV Hypothesis dashed ring — Tokyo ONLY)
    if (isTokyoRegion && isShowDynamic && overlays.vehicles && vehicles.length > 0 && activeBand !== 'L-0.5') {
      const obsVehicles = vehicles.filter((v) => v.epistemicStatus === 'observed');
      const hypVehicles = vehicles.filter((v) => v.epistemicStatus === 'hypothesis');

      if (ColumnLayer && hypVehicles.length > 0) {
        built.push(new ColumnLayer({
          id: 'dynamic-vehicles-hypothesis-bars',
          data: hypVehicles,
          diskResolution: 8,
          radius: 7,
          extruded: true,
          getPosition: (v: DynamicVehicleRecord) => [v.lon, v.lat],
          getElevation: 24,
          getFillColor: (v: DynamicVehicleRecord) => (highlightedVehicles.has(v.rid) || v.rid === selectedRid ? [185, 56, 21, 250] : [217, 119, 6, 240]),
          stroked: true,
          getLineColor: [146, 64, 14, 255],
          lineWidthUnits: 'pixels',
          getLineWidth: 2,
          pickable: true,
          onClick: (info: { object?: DynamicVehicleRecord }) => {
            if (info.object) onSelectObject(info.object.rid, { label: info.object.labelJa, kind: info.object.kotobaType });
          },
        }));
      }
      if (PathLayer && hypVehicles.length > 0) {
        const hypVehRings = hypVehicles.flatMap((v) =>
          buildDashedCircleSegments(v.lon, v.lat, 28, 7, 10).map((s) => ({ ...s, vehicle: v })),
        );
        built.push(new PathLayer({
          id: 'dynamic-vehicles-hypothesis-rings',
          data: hypVehRings,
          getPath: (d: { path: Array<[number, number, number]> }) => d.path,
          getWidth: 3.2,
          widthUnits: 'pixels',
          getColor: (d: { vehicle: DynamicVehicleRecord }) =>
            highlightedVehicles.has(d.vehicle.rid) || d.vehicle.rid === selectedRid
              ? [185, 56, 21, 255]
              : [217, 119, 6, 255],
          parameters: { depthCompare: 'always', depthWriteEnabled: false },
          pickable: false,
        }));
      }
      if (ScatterplotLayer) {
        built.push(new ScatterplotLayer({
          id: 'dynamic-vehicles-observed',
          data: obsVehicles,
          getPosition: (v: DynamicVehicleRecord) => [v.lon, v.lat, 12],
          radiusUnits: 'pixels',
          getRadius: (v: DynamicVehicleRecord) => (highlightedVehicles.has(v.rid) || v.rid === selectedRid ? 11 : 8.5),
          getFillColor: (v: DynamicVehicleRecord) => {
            if (highlightedVehicles.has(v.rid) || v.rid === selectedRid) return [185, 56, 21, 255];
            if (v.vehicleClass === 'shinkansen') return [29, 78, 216, 250];
            if (v.vehicleClass === 'rail') return [21, 128, 61, 250];
            return [15, 118, 110, 250];
          },
          stroked: true,
          getLineColor: [247, 245, 240, 255],
          lineWidthUnits: 'pixels',
          getLineWidth: 2,
          parameters: { depthCompare: 'always', depthWriteEnabled: false },
          pickable: true,
          onClick: (info: { object?: DynamicVehicleRecord }) => {
            if (info.object) onSelectObject(info.object.rid, { label: info.object.labelJa, kind: info.object.kotobaType });
          },
        }));
      }
    }

    // 12. Collision-guarded floating pill labels
    if (TextLayer && labels.length > 0) {
      built.push(new TextLayer({
        id: 'sub-earth-labels',
        data: labels,
        characterSet: 'auto',
        getPosition: (d: { position: [number, number, number] }) => d.position,
        getText: (d: { text: string }) => d.text,
        getSize: (d: { kind: string }) => (d.kind === 'landmark' || d.kind === 'hypothesis' || d.kind === 'hub' ? 11.5 : 10.2),
        getColor: (d: { kind: string }) => {
          if (d.kind === 'hypothesis') return [146, 64, 14, 255];
          if (d.kind === 'bim') return [120, 53, 15, 255];
          if (d.kind === 'site' || d.kind === 'hub') return [185, 56, 21, 255];
          if (d.kind === 'underground') return [8, 145, 178, 255];
          if (d.kind === 'event') return [109, 40, 217, 255];
          if (d.kind === 'vehicle') return [15, 118, 110, 255];
          if (d.kind === 'flow') return [146, 64, 14, 255];
          if (d.kind === 'rail') return [21, 128, 61, 255];
          return isNight ? [243, 244, 246, 255] : [22, 22, 20, 255];
        },
        background: true,
        getBackgroundColor: (d: { kind: string }) => {
          if (d.kind === 'hypothesis') return [254, 243, 199, 246];
          if (d.kind === 'bim') return [255, 251, 235, 248];
          if (d.kind === 'underground') return [236, 254, 255, 244];
          if (d.kind === 'event') return [245, 243, 255, 244];
          if (d.kind === 'vehicle') return [240, 253, 250, 244];
          if (d.kind === 'site') return [254, 226, 226, 242];
          return isNight ? [15, 23, 42, 230] : [247, 245, 240, 240];
        },
        getBorderColor: (d: { kind: string }) => {
          if (d.kind === 'hypothesis' || d.kind === 'bim') return [180, 83, 9, 245];
          if (d.kind === 'underground') return [8, 145, 178, 240];
          if (d.kind === 'event') return [124, 58, 237, 235];
          if (d.kind === 'vehicle') return [15, 118, 110, 235];
          if (d.kind === 'site' || d.kind === 'hub') return [185, 56, 21, 240];
          return isNight ? [71, 85, 105, 200] : [217, 212, 199, 235];
        },
        getBorderWidth: 1,
        backgroundPadding: [5, 2, 5, 2],
        fontFamily: 'system-ui, -apple-system, "Hiragino Sans", "Yu Gothic", ui-monospace, Menlo, sans-serif',
        fontWeight: 600,
        parameters: { depthCompare: 'always', depthWriteEnabled: false },
        pickable: false,
      }));
    }

    return built;
  }, [
    DeckGLComponent,
    layersModule,
    isTokyoRegion,
    isIntlCity,
    isFallback195,
    activeRegionId,
    activeRegionUi,
    fallbackCountryIso2,
    fallbackNearestHubId,
    japanGeoFeatures,
    worldGeoFeatures,
    intlCityGridPaths,
    intlCityGroundPlate,
    intlContextBlocks,
    globalBuildingsIndex,
    activeBand,
    lMinus05Data,
    l1Data,
    l2Data,
    l3Data,
    flowMeshes,
    ridershipFlows,
    ridershipCorridors,
    dynamicSnapshot?.weather,
    undergroundPassages,
    trafficLinks,
    livingMotionEnabled,
    reducedMotion,
    showBotArcs,
    botArcs,
    botEntriesById,
    selectedBotEntryId,
    onSelectBotEntry,
    flowPhaseSec,
    urbanEvents,
    vehicles,
    overlays,
    rainScenarioActive,
    streetViewScenes,
    activePoseRid,
    isNight,
    selectedRid,
    highlightedRoads,
    highlightedBuildings,
    highlightedSites,
    highlightedUndergrounds,
    highlightedVehicles,
    highlightedEvents,
    highlightedTraffic,
    vertexHighlight?.scenarioId,
    labels,
    wJapan,
    wL1,
    wBuildings,
    wUnderground,
    wStreet,
    liveBlend.buildingElevationScale,
    liveBlend.log10Km,
    isShowDynamic,
    onSelectObject,
    onSelectRegion,
    buildingsIndex,
    selectedBimBuildingId,
    activeBimPack,
    unifiedBimPack,
    bimControlBarVisible,
    bimStoreyFilter,
    bimShowMep,
    bimMepPlacements,
    highlightedBimTiers,
    highlightedBimCategories,
    onSelectBimBuilding,
    onSelectBimMepAsset,
  ]);

  const deckViews = useMemo(() => {
    const MapView = coreModule?.MapView as (new (opts: Record<string, unknown>) => unknown) | undefined;
    if (!MapView) return undefined;
    return [new MapView({ id: 'tokyo-sub-earth', repeat: false })];
  }, [coreModule]);

  return (
    <div
      className="yv-sub-earth-scene"
      ref={containerRef}
      data-testid="sub-earth-tokyo-scene"
      style={!isTokyoRegion ? { background: isNight ? '#090e18' : '#dae3e8' } : undefined}
    >
      {webGlOk && DeckGLComponent && deckViews ? (
        <DeckGLComponent
          views={deckViews}
          viewState={viewState}
          onViewStateChange={(params: { viewState: SubEarthViewState; interactionState?: { isRotating?: boolean; isZooming?: boolean; isDragging?: boolean; isPanning?: boolean } }) => {
            const vs = params.viewState;
            const interaction = params.interactionState;
            if (interaction?.isZooming || interaction?.isDragging || interaction?.isRotating || interaction?.isPanning) {
              cancelTween();
            }
            if (interaction?.isRotating) {
              manualPitchOverrideRef.current = true;
            }
            const nextZoom = Number(vs.zoom ?? 15.85);
            const zoomMoved = Math.abs(nextZoom - viewState.zoom) > 0.01;
            lastUserZoomRef.current = Boolean(interaction?.isZooming && zoomMoved);
            const spanKm = viewSpanKmFromMapZoom(nextZoom);
            const autoBlend = computeSeamlessScaleBlend(spanKm);
            const nextPitch = manualPitchOverrideRef.current
              ? Number(vs.pitch ?? autoBlend.cameraPitchDeg)
              : autoBlend.cameraPitchDeg;
            setViewState({
              longitude: Number(vs.longitude ?? 139.7668),
              latitude: Number(vs.latitude ?? 35.6810),
              zoom: nextZoom,
              pitch: nextPitch,
              bearing: Number(vs.bearing ?? -18),
            });
          }}
          controller={{ doubleClickZoom: true, minZoom: isFallback195 ? 2.0 : 4.5, maxZoom: 19.5, maxPitch: 72 }}
          layers={deckLayers}
          getTooltip={(info: { object?: Record<string, unknown>; layer?: { id?: string } }) => {
            const obj = info.object;
            if (!obj) return null;
            const lid = info.layer?.id ?? '';
            if (lid === 'global-city-landmark-buildings' || lid === 'global-city-landmark-beacons' || lid === 'global-city-landmark-rings') {
              const entry = (obj.entry ?? obj) as GlobalBuildingIndexEntry;
              return {
                text: `${entry.nameEn} · ${entry.heightMeters}m (${entry.floorsAboveGround}F) · LEI ${entry.ownerLei} · Click for 3D BIM`,
              };
            }
            if (lid === 'global-195-flagship-hubs') {
              const r = obj as { cityNameEn?: string; regionId?: string };
              return { text: `${String(r.cityNameEn ?? '')} (${String(r.regionId ?? '')}) · Click to open 3D BIM hub` };
            }
            if (lid === 'global-195-target-pin') {
              return { text: `${String(obj.city ?? '')} (${String(obj.iso2 ?? '')}) · 195-Country Universal Bridge` };
            }
            if (lid === 'sub-earth-plateau-buildings') {
              return { text: `${String(obj.nameJa ?? '')} · ${String(obj.heightMeters ?? '')}m (${String(obj.zoningCode ?? '')})` };
            }
            if (lid === 'bim-index-landmark-beacons' || lid === 'bim-index-landmark-rings') {
              const entry = (obj.entry ?? obj) as BuildingsIndexPayload['buildings'][number];
              const priceMan = Math.round(entry.landPriceYenPerSqm / 10_000).toLocaleString();
              return {
                text: `${entry.nameJa} · 公示地価参考 ${priceMan}万円/m² · PML ${entry.pmlPercent}%`
                  + (activeBand === 'L-2' ? '（L-2.5 で 3D BIM 読込）' : '（クリックで 3D BIM 読込）'),
              };
            }
            if (lid === 'bim-above-ground-slabs' || lid === 'bim-underground-slabs') {
              const sl = obj.slice as BuildingStoreySlice | undefined;
              const tip = sl ? (isTokyoRegion ? BIM_TIER_BILINGUAL_TOOLTIPS[sl.tierKind]?.ja : BIM_TIER_BILINGUAL_TOOLTIPS[sl.tierKind]?.en) : '';
              return sl ? { text: `${isTokyoRegion ? sl.labelJa : sl.labelEn} (${sl.elevationMinM}m–${sl.elevationMaxM}m) · ${tip} · ◎ HYPOTHESIS` } : null;
            }
            if (lid === 'bim-mep-columns' || lid === 'bim-mep-underground-columns' || lid === 'bim-mep-beacons') {
              const p = obj as unknown as UnifiedBimMepPlacement;
              return p?.asset
                ? { text: `${p.asset.labelPrimary} · UNSPSC ${p.asset.unspscCode} · ${p.asset.floorLocation}${p.asset.inspectionOverdue ? ' [OVERDUE!]' : ''}` }
                : null;
            }
            if (lid === 'dynamic-human-flow-mesh' || lid === 'dynamic-human-flow-columns') {
              return { text: `${String(obj.districtJa ?? '')} 250m: ${String(obj.aggregateCount ?? '')}人 (k≥${String(obj.kAnonymityMin ?? 15)} 匿名集計・地下割合 ${String(obj.undergroundSharePct ?? 0)}%)` };
            }
            if (lid === 'dynamic-ridership-corridors') {
              return { text: `${String(obj.stationNameJa ?? '')} · ${String(obj.directionLabel ?? '')} (${Math.round(Number(obj.dailyPassengersEstimate ?? 0) / 1000)}k人/日 · k≥${String(obj.kAnonymityMin ?? 15)} 匿名集計)` };
            }
            if (lid === 'dynamic-ridership-flow-dots') {
              return { text: `${String(obj.label ?? '')} · ${String(obj.metricLabel ?? '')}` };
            }
            if (lid === 'dynamic-traffic-links') {
              return { text: `${String(obj.labelJa ?? '')} · ${String(obj.volumeVehPerHour ?? '')}台/h · ${String(obj.avgSpeedKmH ?? '')}km/h · 大型車 ${String(obj.heavyVehicleRatioPct ?? '')}%` };
            }
            if (lid === 'dynamic-underground-passages') {
              const p = obj.passage as UndergroundPassageRecord | undefined;
              return p ? { text: `${p.labelJa}（深度 ${p.depthMeters}m · 雨天退避対応）` } : null;
            }
            if (lid === 'dynamic-vehicles-observed') {
              return { text: `${String(obj.labelJa ?? '')} · PII Gate: ナンバー非保持 ✓` };
            }
            if (lid === 'dynamic-vehicles-hypothesis-bars') {
              return { text: `${String(obj.labelJa ?? '')} [◎ HYPOTHESIS · PII redacted]` };
            }
            if (lid === 'dynamic-event-pins') {
              return { text: `${String(obj.labelJa ?? '')} · 想定 ${String(obj.expectedAttendance ?? 0).toLocaleString()}名` };
            }
            if (lid.startsWith('bridge-l-05-')) {
              return { text: String(obj.nameJa ?? '') };
            }
            if (lid.startsWith('sub-earth-l3-')) {
              const ep = obj.epistemicStatus === 'hypothesis' ? ' [◎ HYPOTHESIS]' : '';
              return { text: `${String(obj.labelJa ?? '')}${ep}` };
            }
            if (lid.startsWith('sub-earth-l1-')) {
              return { text: String(obj.nameJa ?? obj.label ?? '') };
            }
            return null;
          }}
          onError={() => onWebGlError()}
        />
      ) : (
        <div className="yv-earth-status-pill">Initializing persistent Sub-Earth 3D MapView…</div>
      )}

      {/* Compact Sumi & Washi BIM Storey & Layer Control Bar (Works for ALL 6 flagship cities at L-2.5..L-3!) */}
      {bimControlBarVisible && selectedBimBuildingId && activeFlagshipDesc ? (
        <div className="yv-bim-control-bar" data-testid="bim-control-bar" role="toolbar" aria-label="Single-building BIM storey and MEP controls">
          <div className="yv-bim-control-row">
            {activeFlagshipDesc.buildingIds.map((bId) => {
              const active = selectedBimBuildingId === bId;
              return (
                <button
                  key={bId}
                  type="button"
                  data-testid={'bim-switch-' + bId}
                  aria-pressed={active}
                  className={active ? 'yv-bim-pill-btn yv-bim-pill-btn-active' : 'yv-bim-pill-btn'}
                  onClick={() => onSelectBimBuilding?.(bId)}
                >
                  {GLOBAL_BUILDING_SHORT_LABELS[bId]}
                </button>
              );
            })}
            <button
              type="button"
              data-testid="bim-close-btn"
              className="yv-bim-pill-btn"
              onClick={() => onSelectBimBuilding?.(null)}
            >
              閉じる
            </button>
            <span className="yv-temporal-sep" aria-hidden="true" />
            <button
              type="button"
              data-testid="bim-mep-toggle"
              aria-pressed={bimShowMep}
              className={bimShowMep ? 'yv-bim-pill-btn yv-bim-pill-btn-mep' : 'yv-bim-pill-btn'}
              onClick={() => onToggleBimShowMep?.()}
            >
              設備 MEP
            </button>
            <span className="yv-bim-epistemic-pill" title="Observed outer envelope vs photo-reconstructed hypothesis interior BIM">
              ◎ HYPOTHESIS (写真再構成)
            </span>
          </div>
          <div className="yv-bim-control-row">
            {BIM_STOREY_FILTER_IDS.map((fid) => {
              const active = bimStoreyFilter === fid;
              return (
                <button
                  key={fid}
                  type="button"
                  data-testid={'bim-storey-' + fid}
                  aria-pressed={active}
                  className={active ? 'yv-bim-slice-btn yv-bim-slice-btn-active' : 'yv-bim-slice-btn'}
                  onClick={() => onChangeBimStoreyFilter?.(fid)}
                >
                  {BIM_STOREY_FILTER_LABELS[fid]}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* L-3 Street Pose Selector bar (Tokyo only; hidden while a BIM building is selected) */}
      {isTokyoRegion && activeBand === 'L-3' && streetViewScenes.length > 0 && !bimControlBarVisible ? (
        <div className="yv-street-pose-bar yv-street-pose-bar-dynamic" data-testid="street-pose-selector" role="toolbar" aria-label="Street camera poses">
          {streetViewScenes.map((scene) => {
            const slug = ridSlug(scene.rid);
            const active = activePoseRid === scene.rid;
            return (
              <button
                key={scene.rid}
                type="button"
                data-testid={'pose-btn-' + slug}
                className={active ? 'yv-street-pose-btn yv-street-pose-btn-active' : 'yv-street-pose-btn'}
                onClick={() => flyToPose(scene)}
              >
                {SHORT_POSE_LABELS[slug] ?? scene.labelJa}
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Top-left Legend / Verification Card (clears city/weather/BIM bars & hidden when Vertex panel is open) */}
      {!vertexOpen ? (
        <div
          className={
            bimControlBarVisible
              ? 'yv-sub-earth-legend yv-sub-earth-legend-bim'
              : isTokyoRegion && activeBand === 'L-3'
                ? 'yv-sub-earth-legend yv-sub-earth-legend-street'
                : (isTokyoRegion ? (activeBand === 'L-1.5' || activeBand === 'L-2' || activeBand === 'L-2.5') : true)
                  ? 'yv-sub-earth-legend yv-sub-earth-legend-dynamic'
                  : 'yv-sub-earth-legend'
          }
          data-testid="sub-earth-legend"
        >
          <strong>
            {isFallback195
              ? `195 Nations Universal Bridge · ISO 19650 / IFC 4.3 / GLEIF LEI`
              : isIntlCity
                ? `${activeBand} ${activeRegionUi.cityNameEn} (${activeRegionUi.jurisdiction}) · ${activeRegionUi.carbonCodeShort}`
                : activeBand === 'L-0.5'
                  ? 'L-0.5 Japan Archipelago · 新幹線・高速幹線 (persistent MapView)'
                  : activeBand === 'L-1'
                    ? 'L-1 Tokyo Metro Corridors · 丸の内・大手町・八重洲'
                    : activeBand === 'L-1.5'
                      ? 'L-1.5 Central Tokyo · k≥15 匿名人流・催事・3D立ち上がり'
                      : activeBand === 'L-2'
                        ? 'L-2 PLATEAU 3D Buildings (32 bldgs · continuous backdrop)'
                        : activeBand === 'L-2.5'
                          ? 'L-2.5 Tokyo Block · 地下街（ヤエチカ等）・道路交通量'
                          : 'L-3 Street 3D · 車両（PII非保持 / ◎ HYPOTHESIS）・工事帯'}
          </strong>
          <div className="yv-sub-earth-badges">
            <span className="yv-sub-earth-ok" data-testid="sub-earth-sha256-badge">
              {verifiedTileIds.length > 0 || !isTokyoRegion ? '2-pin SHA-256 ✓' : status === 'error' ? 'SHA-256 ERR' : 'verifying…'}
            </span>
            <span className="yv-sub-earth-ok" data-testid="sub-earth-pii-badge">
              {isFallback195
                ? (loadedFlagshipRegionCount === 0
                  ? '0 flagship packs loaded · 195 UN states'
                  : `${loadedFlagshipRegionCount}/6 flagship cached · 0 extra loaded · 195 UN states`)
                : isIntlCity
                  ? 'Single-region lazy · 5 cities 0 B · 0 external hosts'
                  : activeBand === 'L-1.5' || activeBand === 'L-2.5'
                    ? 'k≥15 匿名集計・個人追跡なし'
                    : activeBand === 'L-3' || piiGateBadgeStatus === 'redacted-verified'
                      ? 'PII Gate: ナンバー非保持 ✓'
                      : '0 external hosts'}
            </span>
            <span className="yv-sub-earth-mono">
              {`pitch ${Math.round(viewState.pitch)}° · 3D ${Math.round((isIntlCity ? 1 : liveBlend.buildingElevationScale) * 100)}%`}
            </span>
          </div>
          {isIntlCity ? (
            <div className="yv-sub-earth-swatch-row">
              <span><i style={{ background: '#0c6682' }} />地下 B4–B1</span>
              <span><i style={{ background: '#b0622a' }} />低層ポディウム</span>
              <span><i style={{ background: '#5c708a' }} />高層ガラスオフィス</span>
              <span><i style={{ background: '#b45309' }} />BIM 対象棟</span>
            </div>
          ) : isFallback195 ? (
            <div className="yv-sub-earth-swatch-row">
              <span><i style={{ background: '#0891b2' }} />対象国/都市</span>
              <span><i style={{ background: '#b93815' }} />最寄り Flagship Hub</span>
              <span><i style={{ background: '#1d4ed8' }} />世界6大拠点 (18 BIM)</span>
            </div>
          ) : activeBand === 'L-1.5' ? (
            <div className="yv-sub-earth-swatch-row">
              <span><i style={{ background: rainScenarioActive ? '#0891b2' : '#d97706' }} />250m 匿名人流</span>
              <span><i style={{ background: '#7c3aed' }} />催事会場</span>
              <span><i style={{ background: '#1d4ed8' }} />新幹線・鉄道軸</span>
            </div>
          ) : activeBand === 'L-2' || activeBand === 'L-2.5' ? (
            <div className="yv-sub-earth-swatch-row">
              <span><i style={{ background: '#a64632' }} />丸の内駅舎</span>
              <span><i style={{ background: '#0891b2' }} />地下通路</span>
              <span><i style={{ background: '#d9480f' }} />混雑道路</span>
              <span><i style={{ background: '#0f766e' }} />順調道路</span>
            </div>
          ) : activeBand === 'L-3' ? (
            <div className="yv-sub-earth-swatch-row">
              <span><i style={{ background: '#0f766e' }} />公共交通 (PII非保持)</span>
              <span><i style={{ background: '#d97706' }} />◎ HYPOTHESIS (破線)</span>
              <span><i style={{ background: '#b93815' }} />工事帯</span>
              <span><i style={{ background: '#0891b2' }} />地下通路</span>
            </div>
          ) : null}
          {error ? <span style={{ color: '#b93815' }}>{error}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

export const SubEarthTokyoScene = GlobalSubEarthScene;
