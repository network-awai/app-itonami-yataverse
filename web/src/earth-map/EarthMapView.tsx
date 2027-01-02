// AWAI-4717 + AWAI-4734 + AWAI-4749: Yataverse Earth-Map-First & Cosmic-Scale Hierarchical Twin
// (L0 Earth → L4 Cosmos). Scale-gated lazy LOD ensures L1–L4 perform ZERO L0 Natural Earth /ipfs
// fetch or airport/route triangulation, and L0 performs ZERO L1–L4 orbit/galaxy/cosmos compute.
// Uses deck.gl 9.4.2 (_GlobeView 3D Globe default on L0, MapView 2D toggle, OrbitView on L1–L4).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ComponentType, ReactElement } from 'react';
import { getBasemapLayer } from '../../../ontology/geo-basemap/basemap-manifest.mts';
import {
  COSMIC_REFERENCE_FRAMES,
  COSMIC_SCALES,
  evaluateCosmicScaleFrame,
  parseCosmicTimeParam,
  type CosmicScaleId,
} from '../../../ontology/cosmic-frame/cosmic-ephemeris.mts';
import {
  SUB_EARTH_GRAPH_DOMAINS,
  traverseTokyoStationOntology,
  type SubEarthGraphDomain,
  type SubEarthSemanticGraphPayload,
} from '../../../ontology/sub-earth/tokyo-station-ontology.mts';
import {
  DYNAMIC_MOBILITY_GRAPH_DOMAINS,
  mergeSubEarthSemanticGraphs,
  traverseUnifiedSubEarthOntology,
  type DynamicMobilityGraphDomain,
} from '../../../ontology/sub-earth/seamless-mobility-ontology.mts';
import { isWebGlAvailable } from '../atg/observatory.js';
import { jewelColorForSite } from '../atg/theme.mjs';
import { useSpaShell } from '../spa/shell-context.js';
import type { YataversePlatformAdapter } from '../spa/platform-adapter.mjs';
import type { YataverseSpaRouteId } from '../spa/router.mjs';
import {
  EARTH_MAP_SQL_PRESETS,
  getUnanchoredConceptualDomains,
  materializeGeoDatasets,
  type GeoAirportRow,
  type GeoDomainAnchorRow,
  type GeoRouteRow,
} from '../sql-worker/geo-datasets.mts';
import {
  FORECAST_SPAN_MAX_MS,
  FORECAST_SPAN_MIN_MS,
  LINEAGE_SPAN_MAX_MS,
  LINEAGE_SPAN_MIN_MS,
  evaluateForecastsAtEpoch,
  filterLineageAtEpoch,
  interpolateGeotimeTracksAtEpoch,
  materializeTemporalDatasets,
  parseTemporalLayerParam,
  type EvaluatedForecastRow,
  type InterpolatedGeotimeTrack,
  type TemporalLayerId,
  type TemporalLineageThinkerRow,
} from '../sql-worker/temporal-datasets.mts';
import { loadVerifiedBasemapLayer, type LoadedBasemapLayer } from './basemap-loader.mts';
import {
  loadCosmicCatalogForScale,
  type LoadedCosmicCatalog,
} from './cosmic-catalog-loader.mts';
import {
  CosmicScaleScene,
  listCosmicSelectableObjects,
  type SelectedCosmicObject,
} from './CosmicScaleScene.js';
import {
  buildGeodesicCirclePolygon,
  matchesWithinBoundingBox,
  matchesWithinDistanceOf,
  normalizeLon,
  type GeoBoundingBox,
} from './geo-filters-browser.mts';
import { renderEarthMapSvgString } from './svg-fallback.mts';
import {
  DEFAULT_EARTH_MAP_PROJECTION,
  parseEarthMapProjection,
  type EarthMapProjectionMode,
} from './projection-mode.mts';
import {
  REALTIME_GLOBAL_HUBS,
  type EarthEventObject,
  type OrbitalStationObject,
  type SeismicEventObject,
} from '../../../ontology/realtime/realtime-telemetry-ontology.mts';
import {
  SUB_EARTH_SCALE_FRAMES,
  UNIFIED_SCALES,
  computeEntryGlobeZoom,
  computeEntryOrbitZoomOffset,
  computeEntrySubEarthZoom,
  estimateViewSpanKmFromGlobeZoom,
  estimateViewSpanKmFromOrbitZoom,
  estimateViewSpanKmFromSubEarthZoom,
  isSubEarthViewScale,
  parseAutoZoomParam,
  parseSubEarthFocusParam,
  parseUnifiedScaleParam,
  resolveContinuousZoomScale,
  type SubEarthViewScaleId,
  type UnifiedScaleId,
} from './continuous-scale-zoom.mts';
import {
  loadSubEarthGeometryForScale,
  loadTokyoSemanticGraphOnDemand,
  type L2PlateauBuilding,
  type L3StreetObject,
  type LoadSubEarthGeometryResult,
} from './sub-earth-loader.mts';
import {
  GlobalSubEarthScene,
  type DynamicOverlayToggles,
  type SubEarthCameraTelemetry,
} from './SubEarthTokyoScene.js';
import {
  SEAMLESS_BAND_SPEC_MAP,
  SEAMLESS_SCALE_BANDS,
  bandToCosmicScale,
  bandToLegacyUnifiedScale,
  isDynamicOverlayBand,
  isGlobeBand,
  isPersistentMapBand,
  legacyUnifiedScaleToBand,
  parseSeamlessScaleParam,
  resolveSeamlessZoomScale,
  type SeamlessScaleBandId,
} from './seamless-scale-controller.mts';
import {
  loadDynamicMobilitySnapshot,
  loadSeamlessTilesForBand,
  type DynamicSnapshotApiResponse,
  type SeamlessLoadedTiles,
} from './dynamic-mobility-loader.mts';
import { DYNAMIC_MOBILITY_SQL_PRESETS } from '../sql-worker/dynamic-mobility-datasets.mts';
import {
  BUILDING_BIM_SQL_PRESETS,
  GLOBAL_BIM_SQL_PRESETS,
} from '../sql-worker/building-bim-datasets.mts';
import {
  isValidPilotBuildingId,
  type BuildingsIndexPayload,
  type PilotBuildingId,
  type SingleBuildingBimPackPayload,
} from '../../../ontology/sub-earth/building-bim-lifecycle-ontology.mts';
import {
  loadBuildingsIndexForScale,
  loadSingleBuildingBimPack,
  resolvePilotBuildingIdFromFocus,
  shouldFetchBuildingsIndexForBand,
  type BimStoreyFilterId,
} from './building-bim-loader.mts';
import {
  FALLBACK_COUNTRY_SAMPLE_COORDS,
  GLOBAL_BUILDING_SHORT_LABELS,
  GLOBAL_CITY_UI_DESCRIPTORS,
  GLOBAL_FALLBACK_REGION_ID,
  GLOBAL_FLAGSHIP_REGIONS,
  GLOBAL_SWITCHER_ORDER,
  computeBuildingHeroCamera,
  getGlobalRegionDescriptor,
  getGlobalRegionForBuilding,
  isValidGlobalInternationalBuildingId,
  isValidGlobalInternationalRegionId,
  loadGlobal195CountriesBridge,
  loadGlobalRegionBuildingsIndex,
  loadGlobalRegionWeather,
  loadGlobalSingleBuildingBim,
  parseGlobalBuildingParam,
  parseGlobalRegionParam,
  type Global195CountriesBridgePayload,
  type GlobalBuildingId,
  type GlobalBuildingIndexEntry,
  type GlobalBuildingRecord,
  type GlobalFlagshipRegionId,
  type GlobalRegionOrFallbackId,
  type GlobalWeatherApiResponse,
} from './global-region-loader.mts';
import {
  BuildingBimDrawer,
  type BuildingBimDrawerTabId,
} from './BuildingBimDrawer.js';
import {
  evaluateSubEarthVertexWhatIf,
  isBuildingVertexScenario,
  isGlobalVertexScenario,
  parseSubEarthVertexParam,
  type SubEarthVertexScenarioId,
} from './sub-earth-vertex-whatif.mts';
import {
  computeOrbitalGroundTrack,
  loadRealtimeTelemetryForScale,
  pickClearRealtimeLabelPlacement,
  truncateLabelWordBoundary,
  type LoadedRealtimeTelemetry,
  type RealtimeLabelAnchor,
  type RealtimeLabelBaseline,
} from './realtime-telemetry-loader.mts';
import {
  loadL0DomainShards,
  parseDomainFilterParam,
  type L0DomainFilterId,
  type L0DomainShardEntity,
  type L0DomainShardLink,
  type LoadedL0DomainShardsResult,
} from './l0-domain-shards-loader.mts';
import {
  HOJIN_SHIJO_SOURCE_META,
  buildHojinShijoGlobeOverlay,
  parseHojinShijoOverlayParams,
  type HojinOverlayPoint,
  type ShijoOverlayCountry,
  type ShijoOverlayVenue,
} from './hojin-shijo-overlay.mts';
import {
  KESHIKI_AUTHORITY_NOTICE,
  KESHIKI_INK_WASHI_PALETTE,
  buildKeshikiImageryOverlay,
  type KeshikiOverlayObjectNode,
} from './keshiki-imagery-overlay.mts';
import {
  KESHIKI_L0_OVERLAY_BUNDLE,
  KESHIKI_L0_OVERLAY_DATA_ORIGIN,
} from './keshiki-l0-fixture.mts';
import {
  buildSyntheticPopulationGlobeOverlay,
  parseSyntheticPopulationOverlayParams,
  type SynthPopCountryPoint,
} from './synthetic-population-overlay.mts';
import {
  buildDashedGreatCircleSegments,
  evaluateCosmicVertexWhatIf,
  parseVertexScenarioParam,
  type CosmicVertexScenarioId,
} from './cosmic-vertex-whatif.mts';
import { TimelineBar } from './TimelineBar.js';
import { evaluateVertexScenario, type VertexToggleId } from './vertex-scenario.mts';
import {
  createDisabledHorizonSlotState,
  createEmptyLivingMapExtensionRegistry,
  type LivingBotIngestArc,
  type LivingMapExtensionRegistry,
} from './living-map-contracts.mts';
import {
  LIVING_REPLAY_WINDOW_MS,
  LIVING_RIPPLE_DURATION_MS,
  LIVING_RIPPLE_MAX_ACTIVE,
  buildActivityEntrySqlCell,
  buildBotStreamHookFromLedger,
  buildDottedTrackSegments,
  buildPointClickSqlCell,
  computeBotArcPulseDots,
  diffActivityLedgerEntries,
  diffDynamicSnapshots,
  diffRealtimeSnapshots,
  evaluateActiveInkRipples,
  extractRealtimeFeedFreshnessRows,
  filterActivityEntriesForReplay,
  findNearestReplayCheckpoint,
  formatActivityTimeHHMM,
  formatShortHeadChip,
  isFeedFallback,
  resolveFeedProvenance,
  type ActiveInkRippleFrame,
  type BotArcPulseDot,
  type LivingRippleEvent,
} from './living-map.mts';
import { loadActivityLedger } from './activity-ledger-loader.mts';
import type {
  ActivityLedgerEntry,
  ActivityLedgerResponse,
} from '../../../ontology/realtime/activity-ledger-ontology.mts';

type MapPresetId = 'global-aviation-anchors' | 'japan-corridors' | 'domain-anchors' | 'all-airports';
type SpatialFilterMode = 'all' | 'viewport' | 'radius';
type GlobeViewState = {
  longitude: number;
  latitude: number;
  zoom: number;
  transitionDuration?: number;
  transitionInterpolator?: unknown;
};

type SelectedEarthObject =
  | { kind: 'airport'; id: string; data: GeoAirportRow }
  | { kind: 'domain'; id: string; data: GeoDomainAnchorRow }
  | { kind: 'route'; id: string; data: GeoRouteRow }
  | { kind: 'lineage'; id: string; data: TemporalLineageThinkerRow & { readonly isContemporaneous: boolean } }
  | { kind: 'forecast'; id: string; data: EvaluatedForecastRow }
  | { kind: 'geotime'; id: string; data: InterpolatedGeotimeTrack }
  | { kind: 'seismic'; id: string; data: SeismicEventObject }
  | { kind: 'eonet'; id: string; data: EarthEventObject }
  | { kind: 'station'; id: string; data: OrbitalStationObject }
  | { kind: 'domain-entity'; id: string; data: L0DomainShardEntity }
  | { kind: 'hojin-point'; id: string; data: HojinOverlayPoint }
  | { kind: 'synthpop-country'; id: string; data: SynthPopCountryPoint }
  | { kind: 'shijo-venue'; id: string; data: ShijoOverlayVenue }
  | { kind: 'shijo-country'; id: string; data: ShijoOverlayCountry }
  | { kind: 'keshiki-object'; id: string; data: KeshikiOverlayObjectNode }
  | {
      kind: 'country';
      id: string;
      data: {
        iso: string;
        name: string;
        continent: string;
        wikidataId: string;
        popEst: number | null;
        airportCount: number;
        lat: number;
        lon: number;
      };
    };

type CosmicCatalogState =
  | { status: 'idle'; catalog: null; error: null }
  | { status: 'loading'; catalog: null; error: null }
  | { status: 'ready'; catalog: LoadedCosmicCatalog; error: null }
  | { status: 'error'; catalog: null; error: string };

type RealtimeLoadState =
  | { status: 'idle'; data: null; error: null }
  | { status: 'loading'; data: LoadedRealtimeTelemetry | null; error: null }
  | { status: 'ready'; data: LoadedRealtimeTelemetry; error: null }
  | { status: 'error'; data: LoadedRealtimeTelemetry | null; error: string };

type DomainShardsLoadState =
  | { status: 'idle'; data: null; error: null }
  | { status: 'loading'; data: LoadedL0DomainShardsResult | null; error: null }
  | { status: 'ready'; data: LoadedL0DomainShardsResult; error: null }
  | { status: 'error'; data: LoadedL0DomainShardsResult | null; error: string };

const REALTIME_HUB_BY_ID = new Map(REALTIME_GLOBAL_HUBS.map((h) => [h.id, h] as const));
const PRIORITY_DOMAIN_LABEL_IDS = new Set([
  'chk-suez', 'chk-malacca', 'chk-panama', 'chk-hormuz',
  'port-singapore', 'port-rotterdam',
  'payrail:fedwire', 'payrail:bojnet', 'payrail:pix',
  'hc:gleif-lei', 'hc:sec-edgar', 'hc:nta-houjin-bangou',
  'ks-kuni-JP', 'ks-kuni-US', 'ks-kuni-GB', 'ks-kuni-DE', 'ks-kuni-SG', 'ks-kuni-AU',
  'mpd-l0-hq',
]);

type DeckLayersMap = Record<string, new (props: Record<string, unknown>) => unknown>;
type DeckCoreMap = Record<string, unknown>;

type BasemapLoadState =
  | { status: 'idle'; layer: null; error: null; featureCount: 0 }
  | { status: 'loading'; layer: null; error: null; featureCount: 0 }
  | { status: 'ready'; layer: LoadedBasemapLayer; error: null; featureCount: number }
  | { status: 'error'; layer: null; error: string; featureCount: 0 };

const EMPTY_AIRPORTS: readonly GeoAirportRow[] = [];
const EMPTY_ROUTES: readonly GeoRouteRow[] = [];
const EMPTY_ANCHORS: readonly GeoDomainAnchorRow[] = [];

type SqlTelemetry = {
  elapsedMs: number;
  rowCount: number;
  bytesFetched: number;
  serverSqlCalls: 0;
};

type SqlResultState = {
  columns: string[];
  rows: Array<Record<string, unknown>>;
  telemetry: SqlTelemetry | null;
  error: string | null;
  busy: boolean;
};

const PRIORITY_HUB_IDENTS = new Set([
  'RJTT', 'RJAA', 'RJBB', 'RJCC', 'RJFF', 'ROAH',
  'WSSS', 'VHHH', 'RKSI', 'RCTP', 'YSSY', 'OMDB',
  'EGLL', 'EDDF', 'LFPG', 'LSGG', 'KJFK', 'KIAD', 'KSFO',
]);

const TOKYO_QUICK_FOCUS_ITEMS = [
  { value: 'ri.ontology.yataverse.sub-earth.vehicle-toei-bus-to05', label: '都営バス 都05-1 (TransitVehicle · PII非保持)' },
  { value: 'ri.ontology.yataverse.sub-earth.vehicle-hyp-yaesu-dump', label: '八重洲大型ダンプ [hypothesis]' },
  { value: 'ri.ontology.yataverse.sub-earth.vehicle-hyp-sotobori-ev-truck', label: '外堀通り配送EV [hypothesis]' },
  { value: 'ri.ontology.yataverse.sub-earth.ug-yaechika', label: '八重洲地下街・ヤエチカ (Underground)' },
  { value: 'ri.ontology.yataverse.sub-earth.event-tokyo-intl-forum-expo', label: '東京国際フォーラム催事 (Event)' },
  { value: 'ri.ontology.yataverse.sub-earth.flow-mesh-marunouchi', label: '丸の内 250m 人流メッシュ (k≥15)' },
  { value: 'ri.ontology.yataverse.sub-earth.weather-jma-tokyo-44132', label: '東京気象観測 AMeDAS 44132 (気象庁)' },
  { value: 'ri.ontology.yataverse.sub-earth.bldg-tokyo-station-marunouchi', label: '東京駅丸の内駅舎 (Building)' },
  { value: 'ri.ontology.yataverse.sub-earth.site-yaesu-2-mid', label: '八重洲二丁目中地区再開発工事帯 (Site)' },
  { value: 'ri.ontology.yataverse.sub-earth.site-sotobori-paving', label: '外堀通り無電柱化・舗装補修工事帯 (Site)' },
  { value: 'ri.ontology.yataverse.sub-earth.equip-yaesu-crane-01', label: 'タワークレーン #1 [hypothesis]' },
  { value: 'ri.ontology.yataverse.sub-earth.sign-sotobori-lane-closure', label: '工事中車線減少標識 (Sign)' },
  { value: 'ri.ontology.yataverse.sub-earth.statute-rta-art77', label: '道路交通法 第77条 (Statute)' },
  { value: 'ri.ontology.yataverse.sub-earth.tender-sotobori-2026', label: '外堀通り無電柱化調達案件 (Tender)' },
] as const;

const DYNAMIC_DOMAIN_LABELS: Readonly<Record<DynamicMobilityGraphDomain, string>> = Object.freeze({
  'space-3d': '① 空間 3D / 地下街',
  construction: '② 工事・許認可',
  procurement: '③ 公共調達 Tender',
  'commodity-unspsc': '④ UNSPSC v26 物品・部品',
  corporate: '⑤ 製造 OEM・法人番号企業',
  'legal-statute': '⑥ 関係法令 (e-Gov)',
  weather: '気象 (JMA)',
  'urban-event': '催事・規制',
  'human-flow': '人流 (k≥15)',
  traffic: '道路交通量',
  'mobility-vehicle': '車両 (PII非保持)',
  'vehicle-model': '車種モデル',
  'vehicle-recall': 'リコール参照',
});

const DYNAMIC_DOMAIN_COLORS: Readonly<Record<DynamicMobilityGraphDomain, string>> = Object.freeze({
  'space-3d': '#334155',
  construction: '#b93815',
  procurement: '#1d4ed8',
  'commodity-unspsc': '#b45309',
  corporate: '#0f766e',
  'legal-statute': '#6d28d9',
  weather: '#0891b2',
  'urban-event': '#7c3aed',
  'human-flow': '#c2410c',
  traffic: '#d9480f',
  'mobility-vehicle': '#0f766e',
  'vehicle-model': '#1e40af',
  'vehicle-recall': '#b91c1c',
});

const SUB_EARTH_DOMAIN_LABELS: Readonly<Record<SubEarthGraphDomain, string>> = Object.freeze({
  'space-3d': '① 空間 3D',
  construction: '② 工事・許認可',
  procurement: '③ 公共調達 Tender',
  'commodity-unspsc': '④ UNSPSC v26 物品・重機',
  corporate: '⑤ 製造業者・法人番号企業',
  'legal-statute': '⑥ 道路交通法・建築基準法等',
});

const SUB_EARTH_DOMAIN_COLORS: Readonly<Record<SubEarthGraphDomain, string>> = Object.freeze({
  'space-3d': '#334155',
  construction: '#b93815',
  procurement: '#1d4ed8',
  'commodity-unspsc': '#b45309',
  corporate: '#0f766e',
  'legal-statute': '#6d28d9',
});

const EMPTY_SUB_EARTH_BUILDINGS: readonly L2PlateauBuilding[] = [];
const EMPTY_SUB_EARTH_STREETS: readonly L3StreetObject[] = [];

const QUICK_FOCUS_ITEMS = [
  { value: 'airport:RJTT', label: 'HND · Tokyo Haneda (RJTT)' },
  { value: 'airport:RJAA', label: 'NRT · Tokyo Narita (RJAA)' },
  { value: 'airport:RJBB', label: 'KIX · Kansai (RJBB)' },
  { value: 'airport:RJFF', label: 'FUK · Fukuoka (RJFF)' },
  { value: 'airport:WSSS', label: 'SIN · Singapore Changi (WSSS)' },
  { value: 'airport:EGLL', label: 'LHR · London Heathrow (EGLL)' },
  { value: 'airport:KJFK', label: 'JFK · New York (KJFK)' },
  { value: 'domain:corporate', label: 'Domain · Corporate (Tokyo)' },
  { value: 'domain:medical', label: 'Domain · Medical (Geneva)' },
  { value: 'domain:wikipedia-hyakka', label: 'Domain · Hyakka (San Francisco)' },
  { value: 'domain:crypto-sanctions', label: 'Domain · Crypto & Sanctions (DC)' },
  { value: 'domain:geospatial', label: 'Domain · Geospatial (London)' },
] as const;

const COUNTRIES_META = getBasemapLayer('ne_50m_admin_0_countries')!;
const ROADS_META = getBasemapLayer('ne_10m_roads')!;

// Split globe ocean into a 12×6 quad grid so _GlobeView never clips or earcut-inverts polar rings.
const GLOBE_OCEAN_TILES: Array<{ polygon: [number, number][] }> = (() => {
  const tiles: Array<{ polygon: [number, number][] }> = [];
  const lonStep = 30;
  const latStep = 30;
  for (let lon = -180; lon < 180; lon += lonStep) {
    for (let lat = -90; lat < 90; lat += latStep) {
      const lat0 = Math.max(-89.9, lat);
      const lat1 = Math.min(89.9, lat + latStep);
      const lon1 = lon + lonStep;
      tiles.push({
        polygon: [
          [lon, lat0],
          [lon1, lat0],
          [lon1, lat1],
          [lon, lat1],
          [lon, lat0],
        ],
      });
    }
  }
  return tiles;
})();

const GRATICULE_PATHS: Array<{ path: [number, number][] }> = (() => {
  const lines: Array<{ path: [number, number][] }> = [];
  for (let lon = -180; lon <= 180; lon += 30) {
    const path: [number, number][] = [];
    for (let lat = -85; lat <= 85; lat += 5) path.push([lon, lat]);
    lines.push({ path });
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const path: [number, number][] = [];
    for (let lon = -180; lon <= 180; lon += 5) path.push([lon, lat]);
    lines.push({ path });
  }
  return lines;
})();

function countryIsoFromProps(props: Record<string, unknown>): string {
  const a2 = typeof props.ISO_A2 === 'string' ? props.ISO_A2 : '';
  if (a2 && a2 !== '-99') return a2;
  const a2Eh = typeof props.ISO_A2_EH === 'string' ? props.ISO_A2_EH : '';
  if (a2Eh && a2Eh !== '-99') return a2Eh;
  const fips = typeof props.FIPS_10 === 'string' ? props.FIPS_10 : '';
  return fips && fips !== '-99' ? fips : 'ZZ';
}

function approxViewportBbox(
  vs: { longitude: number; latitude: number; zoom: number },
  size: { w: number; h: number },
): GeoBoundingBox {
  const worldPx = 512 * Math.pow(2, Math.max(0, vs.zoom));
  const lonSpan = Math.min(359.8, (size.w / worldPx) * 360);
  const latSpan = Math.min(179.6, (size.h / worldPx) * 200);
  const west = normalizeLon(vs.longitude - lonSpan / 2);
  const east = normalizeLon(vs.longitude + lonSpan / 2);
  const south = Math.max(-90, vs.latitude - latSpan / 2);
  const north = Math.min(90, vs.latitude + latSpan / 2);
  return { west, south, east, north };
}

function selectedCoords(sel: SelectedEarthObject | null): { lat: number; lon: number } | null {
  if (!sel) return null;
  if (sel.kind === 'route') return { lat: sel.data.origin_lat, lon: sel.data.origin_lon };
  if (sel.kind === 'geotime') return { lat: sel.data.current_lat, lon: sel.data.current_lon };
  return { lat: sel.data.lat, lon: sel.data.lon };
}

export interface EarthMapViewProps {
  readonly adapter?: YataversePlatformAdapter;
  readonly onNavigateSpa?: (routeId: YataverseSpaRouteId) => void;
  readonly livingExtensions?: LivingMapExtensionRegistry;
}

export function EarthMapView(props: EarthMapViewProps): ReactElement {
  const shell = useSpaShell();
  const theme = shell.theme;
  const isNight = theme === 'night';
  const apiBaseUrl = props.adapter?.apiBaseUrl ?? '';
  const livingExtensions = props.livingExtensions ?? createEmptyLivingMapExtensionRegistry();
  const [reducedMotion, setReducedMotion] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );
  const [livingPulseEnabled, setLivingPulseEnabled] = useState<boolean>(() =>
    !(typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false),
  );
  const [nowLocked, setNowLocked] = useState<boolean>(true);
  const [freshnessMatrixOpen, setFreshnessMatrixOpen] = useState<boolean>(true);
  const [showBotArcs, setShowBotArcs] = useState<boolean>(true);
  const [botLedgerOpen, setBotLedgerOpen] = useState<boolean>(true);
  const [selectedBotEntryId, setSelectedBotEntryId] = useState<string | null>(null);
  const [activityRefreshNonce, setActivityRefreshNonce] = useState<number>(0);
  const [activityLedgerState, setActivityLedgerState] = useState<{
    readonly status: 'idle' | 'loading' | 'ready' | 'error';
    readonly data: ActivityLedgerResponse | null;
    readonly etag: string | null;
    readonly lastHttpStatus: 200 | 304 | null;
    readonly error: string | null;
  }>({ status: 'idle', data: null, etag: null, lastHttpStatus: null, error: null });
  const [livingClockMs, setLivingClockMs] = useState<number>(() => Date.now());
  const [livingDelta, setLivingDelta] = useState<{
    readonly added: number;
    readonly updated: number;
    readonly head: string | null;
    readonly lastChangedFeeds: readonly string[];
    readonly ripples: readonly LivingRippleEvent[];
  }>({ added: 0, updated: 0, head: null, lastChangedFeeds: [], ripples: [] });
  const [dynamicDelta, setDynamicDelta] = useState<{
    readonly added: number;
    readonly updated: number;
    readonly head: string | null;
  }>({ added: 0, updated: 0, head: null });
  const [dynamicRefreshNonce, setDynamicRefreshNonce] = useState<number>(0);
  const prevRealtimeRef = useRef<LoadedRealtimeTelemetry | null>(null);
  const prevDynamicRef = useRef<DynamicSnapshotApiResponse | null>(null);
  const prevActivityRef = useRef<ActivityLedgerResponse | null>(null);
  const activityEtagRef = useRef<string | null>(null);
  const fetchedActivityUrlsRef = useRef<Set<string>>(new Set());
  const flashClearTimerRef = useRef<number | null>(null);
  const lastSyncedSqlTargetRef = useRef<string | null>(null);

  const [activeScaleBand, setActiveScaleBand] = useState<SeamlessScaleBandId>(() =>
    typeof window !== 'undefined'
      ? parseSeamlessScaleParam(window.location.search, window.location.hash)
      : 'L0',
  );
  const [activeScale, setActiveScale] = useState<UnifiedScaleId>(() =>
    typeof window !== 'undefined'
      ? bandToLegacyUnifiedScale(parseSeamlessScaleParam(window.location.search, window.location.hash))
      : 'earth',
  );
  const [handoffDissolving, setHandoffDissolving] = useState(false);
  const handoffTimerRef = useRef<number | null>(null);
  const persistentMapViewMountsRef = useRef<number>(0);
  const [cameraCommandNonce, setCameraCommandNonce] = useState<number>(0);
  const [cameraCommandTarget, setCameraCommandTarget] = useState<{
    longitude: number;
    latitude: number;
    zoom: number;
    pitch: number;
    bearing: number;
    animate?: boolean;
  } | null>(null);
  const [subEarthCamTelemetry, setSubEarthCamTelemetry] = useState<SubEarthCameraTelemetry>({
    zoom: 15.85,
    pitch: 0,
    bearing: 0,
    longitude: 139.7668,
    latitude: 35.6810,
    buildingElevationScale: 0,
    primaryBand: 'L0',
    log10Km: 3.9,
  });
  const [dynamicOverlays, setDynamicOverlays] = useState<DynamicOverlayToggles>({
    weather: true,
    events: true,
    humanFlow: true,
    underground: true,
    traffic: true,
    vehicles: true,
  });
  const [seamlessTiles, setSeamlessTiles] = useState<SeamlessLoadedTiles>({
    l05: null,
    lMinus05: null,
    lMinus1: null,
    lMinus15: null,
    lMinus2: null,
    lMinus25: null,
    lMinus3: null,
  });
  const seamlessTilesRef = useRef<SeamlessLoadedTiles>(seamlessTiles);
  seamlessTilesRef.current = seamlessTiles;
  const fetchedSeamlessTileBandsRef = useRef<Set<string>>(new Set());
  const subEarthFetchCountRef = useRef<number>(0);
  const [dynamicSnapshot, setDynamicSnapshot] = useState<DynamicSnapshotApiResponse | null>(null);
  const [dynamicSnapshotStatus, setDynamicSnapshotStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const dynamicSnapshotFetchedRef = useRef<boolean>(false);
  const [temporalLayer, setTemporalLayer] = useState<TemporalLayerId>(() =>
    typeof window !== 'undefined'
      ? parseTemporalLayerParam(window.location.search, window.location.hash)
      : 'aviation',
  );
  const [anchorEpochMs, setAnchorEpochMs] = useState<number>(() => Math.floor(Date.now() / 1000) * 1000);
  const [epochMs, setEpochMs] = useState<number>(() => {
    const base = Math.floor(Date.now() / 1000) * 1000;
    if (typeof window === 'undefined') return base;
    const initLayer = parseTemporalLayerParam(window.location.search, window.location.hash);
    const fallback = initLayer === 'lineage'
      ? Date.parse('1687-07-05T00:00:00Z')
      : initLayer === 'forecast'
        ? Date.parse('2028-06-01T00:00:00Z')
        : base;
    return parseCosmicTimeParam(window.location.search, fallback, window.location.hash);
  });
  const [playing, setPlaying] = useState(false);
  const [playbackRateSecPerSec, setPlaybackRateSecPerSec] = useState<number>(() => {
    const initScale = typeof window !== 'undefined'
      ? parseUnifiedScaleParam(window.location.search, window.location.hash)
      : 'earth';
    return isSubEarthViewScale(initScale)
      ? COSMIC_REFERENCE_FRAMES.earth.defaultPlaybackRateSecPerSec
      : COSMIC_REFERENCE_FRAMES[initScale].defaultPlaybackRateSecPerSec;
  });
  const [showDayNight, setShowDayNight] = useState(true);
  const [showCorridorPhase, setShowCorridorPhase] = useState(true);
  const [selectedCosmic, setSelectedCosmic] = useState<SelectedCosmicObject | null>(null);
  const [cosmicResetNonce, setCosmicResetNonce] = useState(0);
  const [cosmicCatalogState, setCosmicCatalogState] = useState<CosmicCatalogState>({
    status: 'idle',
    catalog: null,
    error: null,
  });
  const fetchedCosmicUrlsRef = useRef<Set<string>>(new Set());
  const fetchedRealtimeUrlsRef = useRef<Set<string>>(new Set());
  const fetchedDomainShardUrlsRef = useRef<Set<string>>(new Set());
  const basemapFetchedRef = useRef<boolean>(false);
  const lastScaleSwitchAtRef = useRef<number>(0);
  const transitionTimerRef = useRef<number | null>(null);
  const vertexCenteredKeyRef = useRef<string | null>(null);
  const pendingSqlResolversRef = useRef<Map<number, (msg: Record<string, unknown>) => void>>(new Map());

  const [autoZoom, setAutoZoom] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? parseAutoZoomParam(window.location.search, window.location.hash)
      : true,
  );
  const [zoomTransitionLabel, setZoomTransitionLabel] = useState<string | null>(null);
  const [cosmicEntryZoomOffset, setCosmicEntryZoomOffset] = useState<number>(0);
  const [domainFilter, setDomainFilter] = useState<L0DomainFilterId>(() =>
    typeof window !== 'undefined'
      ? parseDomainFilterParam(window.location.search, window.location.hash)
      : 'all',
  );
  const [showHojinOverlay, setShowHojinOverlay] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? parseHojinShijoOverlayParams(window.location.search, window.location.hash).showHojin
      : false,
  );
  const [showShijoOverlay, setShowShijoOverlay] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? parseHojinShijoOverlayParams(window.location.search, window.location.hash).showShijo
      : false,
  );
  const [showKeshikiOverlay, setShowKeshikiOverlay] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const raw = window.location.search + '&' + window.location.hash.replace(/^[#?]/, '');
    return /(?:[?&]|^)keshiki=1(?:&|$)|(?:[?&]|^)overlay=[^&]*keshiki/.test(raw);
  });
  const [synthPopParams] = useState(() =>
    typeof window !== 'undefined'
      ? parseSyntheticPopulationOverlayParams(window.location.search, window.location.hash)
      : { enabled: false, indicatorId: 'demo.population-total', year: '2024', geoTier: 'country' as const },
  );
  const [realtimeRefreshNonce, setRealtimeRefreshNonce] = useState<number>(0);
  const [realtimeState, setRealtimeState] = useState<RealtimeLoadState>({
    status: 'idle',
    data: null,
    error: null,
  });
  const [domainShardsState, setDomainShardsState] = useState<DomainShardsLoadState>({
    status: 'idle',
    data: null,
    error: null,
  });

  const isEarthScale = isGlobeBand(activeScaleBand);
  const isSubEarthScale = isPersistentMapBand(activeScaleBand);
  const isDynamicBandActive = isDynamicOverlayBand(activeScaleBand);
  const macroActiveScale: CosmicScaleId = bandToCosmicScale(activeScaleBand);
  const ledgerObservedAt = useMemo(() => new Date(anchorEpochMs).toISOString(), [anchorEpochMs]);

  // Sub-Earth Phase 4B strict lazy state (ZERO fetches on L0..L4; L-4 graph loaded strictly on demand).
  const [subEarthEntryZoom, setSubEarthEntryZoom] = useState<number | null>(null);
  const [subEarthGeoState, setSubEarthGeoState] = useState<{
    status: 'idle' | 'loading' | 'ready' | 'error';
    data: LoadSubEarthGeometryResult | null;
    error: string | null;
  }>({ status: 'idle', data: null, error: null });
  const [subEarthGraphState, setSubEarthGraphState] = useState<{
    status: 'idle' | 'loading' | 'ready' | 'error';
    graph: SubEarthSemanticGraphPayload | null;
    tileCid: string | null;
    tileUrl: string | null;
    error: string | null;
  }>({ status: 'idle', graph: null, tileCid: null, tileUrl: null, error: null });
  const [focusedSubEarthRid, setFocusedSubEarthRid] = useState<string | null>(() =>
    typeof window !== 'undefined'
      ? parseSubEarthFocusParam(window.location.search, window.location.hash)
      : null,
  );
  const [subEarthSelectedMeta, setSubEarthSelectedMeta] = useState<{
    label: string;
    kind: string;
    building?: L2PlateauBuilding;
    streetObj?: L3StreetObject;
  } | null>(null);
  const [subEarthVertexScenario, setSubEarthVertexScenario] = useState<SubEarthVertexScenarioId | null>(() =>
    typeof window !== 'undefined'
      ? parseSubEarthVertexParam(window.location.search, window.location.hash)
      : null,
  );
  const [subEarthSqlRowCount, setSubEarthSqlRowCount] = useState<number>(0);
  const fetchedSubEarthTileUrlsRef = useRef<Set<string>>(new Set());
  const semanticGraphFetchedRef = useRef<boolean>(false);
  const subEarthGraphPromiseRef = useRef<Promise<SubEarthSemanticGraphPayload | null> | null>(null);

  // Phase 6B + 7B Worldwide single-region / single-building lazy BIM state
  // (L4..L0 = 0 fetches; L-0.5..L-2 = ONLY 1 active city index + weather; L-2.5..L-3 = ONLY 1 selected building BIM).
  const [activeRegionId, setActiveRegionId] = useState<GlobalRegionOrFallbackId>(() =>
    typeof window !== 'undefined'
      ? parseGlobalRegionParam(window.location.search, window.location.hash)
      : 'jp-tokyo-marunouchi',
  );
  const [buildingsIndex, setBuildingsIndex] = useState<BuildingsIndexPayload | null>(null);
  const [globalRegionIndexByRegion, setGlobalRegionIndexByRegion] = useState<Record<string, readonly GlobalBuildingIndexEntry[]>>({});
  const [globalWeatherByRegion, setGlobalWeatherByRegion] = useState<Record<string, GlobalWeatherApiResponse>>({});
  const [global195Bridge, setGlobal195Bridge] = useState<Global195CountriesBridgePayload | null>(null);
  const [fallbackCountryQuery, setFallbackCountryQuery] = useState<string>('');
  const [fallbackCountryIso2, setFallbackCountryIso2] = useState<string>('DE');
  const [selectedBimBuildingId, setSelectedBimBuildingId] = useState<GlobalBuildingId | null>(() =>
    typeof window !== 'undefined'
      ? parseGlobalBuildingParam(window.location.search, window.location.hash)
      : null,
  );
  const [activeBimPack, setActiveBimPack] = useState<SingleBuildingBimPackPayload | null>(null);
  const [activeGlobalBuilding, setActiveGlobalBuilding] = useState<GlobalBuildingRecord | null>(null);
  const [bimPackStatus, setBimPackStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [bimPackError, setBimPackError] = useState<string | null>(null);
  const [bimStoreyFilter, setBimStoreyFilter] = useState<BimStoreyFilterId>('all');
  const [bimShowMep, setBimShowMep] = useState<boolean>(true);
  const [bimDrawerTab, setBimDrawerTab] = useState<BuildingBimDrawerTabId>('bim-mep');
  const bimIndexFetchedRef = useRef<boolean>(false);
  const bimLoadedBuildingIdsRef = useRef<Set<string>>(new Set());
  const globalLoadedRegionIdsRef = useRef<Set<GlobalFlagshipRegionId>>(new Set());
  const bimFetchCountRef = useRef<number>(0);

  // Strict scale-gated L0 data materialization: ZERO airport/route/temporal work when viewing L1–L4.
  const geoData = useMemo(() => (isEarthScale ? materializeGeoDatasets() : null), [isEarthScale]);
  const unanchoredDomains = useMemo(() => (isEarthScale ? getUnanchoredConceptualDomains() : []), [isEarthScale]);
  const airportsList = geoData?.geo_airports ?? EMPTY_AIRPORTS;
  const routesList = geoData?.geo_routes ?? EMPTY_ROUTES;
  const domainAnchorsList = geoData?.geo_domain_anchors ?? EMPTY_ANCHORS;

  const evalEpochMs = isEarthScale ? Math.floor(epochMs / 1000) * 1000 : epochMs;
  const temporalData = useMemo(() => (isEarthScale ? materializeTemporalDatasets() : null), [isEarthScale]);
  const lineageState = useMemo(
    () => (isEarthScale && temporalLayer === 'lineage' && temporalData
      ? filterLineageAtEpoch(temporalData.temporal_lineage_thinkers, temporalData.temporal_lineage_links, evalEpochMs)
      : null),
    [isEarthScale, temporalLayer, temporalData, evalEpochMs],
  );
  const forecastState = useMemo(
    () => (isEarthScale && temporalLayer === 'forecast' && temporalData
      ? evaluateForecastsAtEpoch(temporalData.temporal_world_twin_forecasts, evalEpochMs)
      : null),
    [isEarthScale, temporalLayer, temporalData, evalEpochMs],
  );
  const geotimeTracks = useMemo(
    () => (isEarthScale && temporalLayer === 'geotime' && temporalData
      ? interpolateGeotimeTracksAtEpoch(temporalData.temporal_geotime_tracks, evalEpochMs)
      : null),
    [isEarthScale, temporalLayer, temporalData, evalEpochMs],
  );

  const airportsByIdent = useMemo(
    () => (isEarthScale ? new Map(airportsList.map((a) => [a.ident, a] as const)) : new Map<string, GeoAirportRow>()),
    [isEarthScale, airportsList],
  );
  const routesByAirport = useMemo(() => {
    const map = new Map<string, GeoRouteRow[]>();
    if (!isEarthScale) return map;
    for (const r of routesList) {
      const a = map.get(r.origin_ident) ?? [];
      a.push(r);
      map.set(r.origin_ident, a);
      const b = map.get(r.dest_ident) ?? [];
      b.push(r);
      map.set(r.dest_ident, b);
    }
    return map;
  }, [isEarthScale, routesList]);
  const airportCountByIso = useMemo(() => {
    const counts = new Map<string, number>();
    if (!isEarthScale) return counts;
    for (const a of airportsList) {
      counts.set(a.iso, (counts.get(a.iso) ?? 0) + 1);
    }
    return counts;
  }, [isEarthScale, airportsList]);

  // Evaluate STRICTLY the single active cosmic scale (4 inactive scales skipped!).
  const cosmicFrame = useMemo(
    () => evaluateCosmicScaleFrame(macroActiveScale, evalEpochMs, { ledgerObservedAt }),
    [macroActiveScale, evalEpochMs, ledgerObservedAt],
  );
  const cosmicSelectables = useMemo(
    () => (isEarthScale || isSubEarthScale ? [] : listCosmicSelectableObjects(cosmicFrame)),
    [isEarthScale, isSubEarthScale, cosmicFrame],
  );

  const [preset, setPreset] = useState<MapPresetId>('global-aviation-anchors');
  const [projection, setProjection] = useState<EarthMapProjectionMode>(() =>
    typeof window !== 'undefined'
      ? parseEarthMapProjection(window.location.search, window.location.hash)
      : DEFAULT_EARTH_MAP_PROJECTION,
  );
  const [spatialFilter, setSpatialFilter] = useState<SpatialFilterMode>('all');
  const [layersOpen, setLayersOpen] = useState(false);
  const [showCountries, setShowCountries] = useState(true);
  const [showGraticule, setShowGraticule] = useState(true);
  const [showAirports, setShowAirports] = useState(true);
  const [showRoutes, setShowRoutes] = useState(true);
  const [showDomainAnchors, setShowDomainAnchors] = useState(true);
  const [showRoads, setShowRoads] = useState(false);

  const [selected, setSelected] = useState<SelectedEarthObject | null>(null);
  const [cosmicVertexScenario, setCosmicVertexScenario] = useState<CosmicVertexScenarioId | null>(() =>
    typeof window !== 'undefined'
      ? parseVertexScenarioParam(window.location.search, window.location.hash)
      : null,
  );
  const [seismicRadiusKm, setSeismicRadiusKm] = useState<number>(1500);
  const [vertexOpen, setVertexOpen] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? parseVertexScenarioParam(window.location.search, window.location.hash) !== null
        || parseSubEarthVertexParam(window.location.search, window.location.hash) !== null
      : false,
  );
  const [vertexTab, setVertexTab] = useState<'aviation' | 'cosmic'>(() => {
    if (typeof window === 'undefined') return 'aviation';
    const v = parseVertexScenarioParam(window.location.search, window.location.hash);
    const l = parseTemporalLayerParam(window.location.search, window.location.hash);
    const s = parseUnifiedScaleParam(window.location.search, window.location.hash);
    return v !== null || l === 'realtime' || l === 'domains' || (s !== 'earth' && !isSubEarthViewScale(s)) ? 'cosmic' : 'aviation';
  });
  const [vertexToggles, setVertexToggles] = useState<VertexToggleId[]>([]);
  const [sqlOpen, setSqlOpen] = useState(false);
  const [sqlText, setSqlText] = useState<string>(EARTH_MAP_SQL_PRESETS[0]!.sql);
  const [sqlState, setSqlState] = useState<SqlResultState>({
    columns: [],
    rows: [],
    telemetry: null,
    error: null,
    busy: false,
  });

  const [countriesState, setCountriesState] = useState<BasemapLoadState>(() => {
    const initBand = typeof window !== 'undefined'
      ? parseSeamlessScaleParam(window.location.search, window.location.hash)
      : 'L0';
    return {
      status: isGlobeBand(initBand) || isPersistentMapBand(initBand) ? 'loading' : 'idle',
      layer: null,
      error: null,
      featureCount: 0,
    };
  });
  const [roadsState, setRoadsState] = useState<BasemapLoadState>({
    status: 'idle',
    layer: null,
    error: null,
    featureCount: 0,
  });

  const [webGlFailed, setWebGlFailed] = useState(false);
  const [DeckGLComponent, setDeckGLComponent] = useState<ComponentType<Record<string, unknown>> | null>(null);
  const [layersModule, setLayersModule] = useState<DeckLayersMap | null>(null);
  const [coreModule, setCoreModule] = useState<DeckCoreMap | null>(null);

  const [mapViewState, setMapViewState] = useState({ longitude: 118, latitude: 24, zoom: 1.95, pitch: 0, bearing: 0 });
  const [globeViewState, setGlobeViewState] = useState<GlobeViewState>(() => {
    if (typeof window !== 'undefined') {
      const initLayer = parseTemporalLayerParam(window.location.search, window.location.hash);
      if (initLayer === 'lineage') return { longitude: 18, latitude: 42, zoom: 2.0 };
      if (initLayer === 'forecast') return { longitude: 105, latitude: 26, zoom: 1.5 };
      if (initLayer === 'realtime') return { longitude: 148, latitude: 8, zoom: 1.45 };
      if (initLayer === 'domains') return { longitude: 48, latitude: 24, zoom: 1.35 };
    }
    return { longitude: 132, latitude: 24, zoom: 1.85 };
  });
  const [canvasSize, setCanvasSize] = useState({ w: 1440, h: 858 });

  const hostRef = useRef<HTMLDivElement | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const seqRef = useRef(0);

  const activeViewState = projection === 'globe' ? globeViewState : mapViewState;
  const webGlOk = !webGlFailed && (typeof document === 'undefined' || isWebGlAvailable());

  // Keep projection, scale, layer, and time synced with browser back/forward or hash changes.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onNav = () => {
      setProjection(parseEarthMapProjection(window.location.search, window.location.hash));
      const nextBand = parseSeamlessScaleParam(window.location.search, window.location.hash);
      setActiveScaleBand(nextBand);
      const nextScale = bandToLegacyUnifiedScale(nextBand);
      setActiveScale(nextScale);
      const nextLayer = parseTemporalLayerParam(window.location.search, window.location.hash);
      setTemporalLayer(nextLayer);
      setPlaybackRateSecPerSec(
        isSubEarthViewScale(nextScale)
          ? COSMIC_REFERENCE_FRAMES.earth.defaultPlaybackRateSecPerSec
          : COSMIC_REFERENCE_FRAMES[nextScale].defaultPlaybackRateSecPerSec,
      );
      const nextTime = parseCosmicTimeParam(window.location.search, anchorEpochMs, window.location.hash);
      setEpochMs(nextTime);
      setFocusedSubEarthRid(parseSubEarthFocusParam(window.location.search, window.location.hash));
      setActiveRegionId(parseGlobalRegionParam(window.location.search, window.location.hash));
      setSelectedBimBuildingId(parseGlobalBuildingParam(window.location.search, window.location.hash));
      const nextSubVtx = parseSubEarthVertexParam(window.location.search, window.location.hash);
      if (nextSubVtx) {
        setSubEarthVertexScenario(nextSubVtx);
        setVertexOpen(true);
      }
    };
    window.addEventListener('popstate', onNav);
    window.addEventListener('hashchange', onNav);
    return () => {
      window.removeEventListener('popstate', onNav);
      window.removeEventListener('hashchange', onNav);
    };
  }, [anchorEpochMs]);

  // Unified throttled timeline playback (~15 fps).
  useEffect(() => {
    if (!playing) return;
    let rafId = 0;
    let lastTs = performance.now();
    const tick = (ts: number) => {
      const dtMs = ts - lastTs;
      if (dtMs >= 66) {
        lastTs = ts;
        const deltaMs = (dtMs / 1000) * playbackRateSecPerSec * 1000;
        setEpochMs((prev) => prev + deltaMs);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, playbackRateSecPerSec]);

  const switchScaleBand = useCallback((
    nextBand: SeamlessScaleBandId,
    opts?: { viaZoom?: boolean; direction?: 'in' | 'out'; reason?: string; preserveCamera?: boolean },
  ) => {
    const prevBand = activeScaleBand;
    const prevIsGlobe = isGlobeBand(prevBand);
    const nextIsGlobe = isGlobeBand(nextBand);
    const prevIsMap = isPersistentMapBand(prevBand);
    const nextIsMap = isPersistentMapBand(nextBand);

    if (nextBand === 'L-4') {
      void ensureTokyoSemanticGraph();
      if (!focusedSubEarthRid) {
        setFocusedSubEarthRid('ri.ontology.yataverse.sub-earth.vehicle-toei-bus-to05');
      }
      return;
    }

    lastScaleSwitchAtRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const spec = SEAMLESS_BAND_SPEC_MAP[nextBand];
    const nextScale = bandToLegacyUnifiedScale(nextBand);

    // Seamless 260ms opacity cross-dissolve on Globe <-> persistent MapView handoff!
    if ((prevIsGlobe && nextIsMap) || (prevIsMap && nextIsGlobe)) {
      setHandoffDissolving(true);
      if (handoffTimerRef.current !== null) window.clearTimeout(handoffTimerRef.current);
      handoffTimerRef.current = window.setTimeout(() => setHandoffDissolving(false), 260);
    }

    setActiveScaleBand(nextBand);
    setActiveScale(nextScale);

    if (nextBand === 'L0.5') {
      setGlobeViewState((s) => ({
        longitude: s.longitude || 138,
        latitude: s.latitude || 28,
        zoom: 0.55,
      }));
    } else if (nextBand === 'L0' && opts?.viaZoom && opts.direction) {
      const entryZoom = computeEntryGlobeZoom(opts.direction);
      setGlobeViewState((s) => ({ ...s, zoom: entryZoom }));
      setCosmicEntryZoomOffset(0);
    } else if (nextIsMap && !opts?.preserveCamera) {
      if (activeRegionId === 'jp-tokyo-marunouchi') {
        setCameraCommandTarget({
          longitude: spec.defaultCenter[0],
          latitude: spec.defaultCenter[1],
          zoom: spec.nominalZoom,
          pitch: spec.targetPitchDeg,
          bearing: spec.targetBearingDeg,
          animate: prevIsMap,
        });
      } else {
        const ui = GLOBAL_CITY_UI_DESCRIPTORS[activeRegionId];
        setCameraCommandTarget({
          longitude: ui.center[0],
          latitude: ui.center[1],
          zoom: activeRegionId === 'global-195-fallback' ? 3.3 : (nextBand === 'L-0.5' ? 6.2 : ui.overviewZoom),
          pitch: activeRegionId === 'global-195-fallback' ? 0 : spec.targetPitchDeg,
          bearing: activeRegionId === 'global-195-fallback' ? 0 : spec.targetBearingDeg,
          animate: prevIsMap,
        });
      }
      setCameraCommandNonce((n) => n + 1);
    } else if (!nextIsMap && !nextIsGlobe && opts?.viaZoom && opts.direction) {
      setCosmicEntryZoomOffset(computeEntryOrbitZoomOffset(nextScale === 'earth' ? 'earth-moon' : nextScale as Exclude<CosmicScaleId, 'earth'>, opts.direction));
    }

    if (opts?.viaZoom) {
      setZoomTransitionLabel('Zoom → ' + spec.label);
      if (transitionTimerRef.current !== null) window.clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = window.setTimeout(() => setZoomTransitionLabel(null), 2200);
    }

    setPlaybackRateSecPerSec(
      nextIsMap || nextBand === 'L0.5'
        ? COSMIC_REFERENCE_FRAMES.earth.defaultPlaybackRateSecPerSec
        : COSMIC_REFERENCE_FRAMES[nextScale === 'tokyo-city' || nextScale === 'tokyo-district' || nextScale === 'tokyo-street' ? 'earth' : nextScale].defaultPlaybackRateSecPerSec,
    );

    setSelected(null);
    setSelectedCosmic(null);
    if (!nextIsMap) {
      setFocusedSubEarthRid(null);
      setSubEarthSelectedMeta(null);
      setSelectedBimBuildingId(null);
      setActiveBimPack(null);
      setActiveGlobalBuilding(null);
    }
    if (nextBand === 'L3' || nextBand === 'L4') {
      setVertexOpen(false);
    } else if (!nextIsMap && !nextIsGlobe) {
      setVertexTab('cosmic');
    }
    setLayersOpen(false);

    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        if (nextBand === 'L0') url.searchParams.delete('scale');
        else url.searchParams.set('scale', nextBand);
        if (nextBand !== 'L-2.5' && nextBand !== 'L-3') {
          url.searchParams.delete('building');
        }
        if (!nextIsMap) {
          url.searchParams.delete('region');
        } else if (activeRegionId !== 'jp-tokyo-marunouchi') {
          url.searchParams.set('region', activeRegionId);
        }
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      } catch { /* ignore history errors */ }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeScaleBand, activeRegionId, focusedSubEarthRid]);

  const switchGlobalRegion = useCallback((
    nextRegionId: GlobalRegionOrFallbackId,
    opts?: { readonly band?: SeamlessScaleBandId; readonly buildingId?: GlobalBuildingId | null },
  ) => {
    const ui = GLOBAL_CITY_UI_DESCRIPTORS[nextRegionId];
    const targetBand: SeamlessScaleBandId = opts?.band
      ?? (opts?.buildingId ? 'L-2.5' : (isPersistentMapBand(activeScaleBand) ? activeScaleBand : 'L-2'));
    const nextBuildingId: GlobalBuildingId | null = opts?.buildingId !== undefined
      ? opts.buildingId
      : nextRegionId === 'global-195-fallback'
        ? null
        : (selectedBimBuildingId !== null && (targetBand === 'L-2.5' || targetBand === 'L-3')
          ? ui.defaultBuildingId
          : null);

    setActiveRegionId(nextRegionId);
    setFocusedSubEarthRid(null);
    setSubEarthSelectedMeta(null);
    setSelected(null);
    setSelectedCosmic(null);
    setSelectedBimBuildingId(nextBuildingId);
    setActiveBimPack(null);
    setActiveGlobalBuilding(null);
    setBimStoreyFilter('all');
    if (nextRegionId !== 'jp-tokyo-marunouchi' && vertexOpen && subEarthVertexScenario && !isGlobalVertexScenario(subEarthVertexScenario)) {
      setSubEarthVertexScenario('carbon-mandate-ll97-epbd');
    }

    if (!isPersistentMapBand(activeScaleBand) || targetBand !== activeScaleBand) {
      const prevIsGlobe = isGlobeBand(activeScaleBand);
      if (prevIsGlobe) {
        setHandoffDissolving(true);
        if (handoffTimerRef.current !== null) window.clearTimeout(handoffTimerRef.current);
        handoffTimerRef.current = window.setTimeout(() => setHandoffDissolving(false), 260);
      }
      setActiveScaleBand(targetBand);
      setActiveScale(bandToLegacyUnifiedScale(targetBand));
    }

    const spec = SEAMLESS_BAND_SPEC_MAP[targetBand];
    if (nextRegionId === 'jp-tokyo-marunouchi') {
      setCameraCommandTarget({
        longitude: spec.defaultCenter[0],
        latitude: spec.defaultCenter[1],
        zoom: spec.nominalZoom,
        pitch: spec.targetPitchDeg,
        bearing: spec.targetBearingDeg,
        animate: false,
      });
    } else if (nextRegionId === 'global-195-fallback') {
      const fbCoord = FALLBACK_COUNTRY_SAMPLE_COORDS[fallbackCountryIso2] ?? FALLBACK_COUNTRY_SAMPLE_COORDS.DE!;
      setCameraCommandTarget({
        longitude: fbCoord.lon,
        latitude: fbCoord.lat,
        zoom: 3.3,
        pitch: 0,
        bearing: 0,
        animate: false,
      });
    } else {
      setCameraCommandTarget({
        longitude: ui.center[0],
        latitude: ui.center[1],
        zoom: targetBand === 'L-0.5' ? 6.2 : ui.overviewZoom,
        pitch: targetBand === 'L-0.5' ? 0 : 48,
        bearing: -16,
        animate: false,
      });
    }
    setCameraCommandNonce((n) => n + 1);

    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('scale', targetBand);
        if (nextRegionId === 'jp-tokyo-marunouchi') url.searchParams.delete('region');
        else url.searchParams.set('region', nextRegionId);
        if (nextBuildingId) url.searchParams.set('building', nextBuildingId);
        else url.searchParams.delete('building');
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      } catch { /* ignore history errors */ }
    }
  }, [activeScaleBand, selectedBimBuildingId, vertexOpen, subEarthVertexScenario, fallbackCountryIso2]);

  const switchScale = useCallback((
    nextScale: UnifiedScaleId,
    opts?: { viaZoom?: boolean; direction?: 'in' | 'out'; reason?: string },
  ) => {
    switchScaleBand(legacyUnifiedScaleToBand(nextScale), opts);
  }, [switchScaleBand]);

  const switchTemporalLayer = useCallback((nextLayer: TemporalLayerId) => {
    setTemporalLayer(nextLayer);
    setSelected(null);
    setSelectedCosmic(null);
    setVertexOpen(false);
    if (nextLayer === 'realtime' || nextLayer === 'domains') {
      setVertexTab('cosmic');
    } else if (nextLayer === 'aviation') {
      setVertexTab('aviation');
    }
    if (nextLayer === 'lineage') {
      setEpochMs(Date.parse('1687-07-05T00:00:00Z'));
      setPlaybackRateSecPerSec(31_557_600);
      setGlobeViewState((s) => ({ ...s, longitude: 18, latitude: 42, zoom: 2.0 }));
    } else if (nextLayer === 'forecast') {
      setEpochMs(Date.parse('2028-06-01T00:00:00Z'));
      setPlaybackRateSecPerSec(2_592_000);
      setGlobeViewState((s) => ({ ...s, longitude: 105, latitude: 26, zoom: 1.5 }));
    } else if (nextLayer === 'geotime') {
      const nowMs = Math.floor(Date.now() / 1000) * 1000;
      setEpochMs(nowMs);
      setPlaybackRateSecPerSec(3_600);
      setGlobeViewState((s) => ({ ...s, longitude: 120, latitude: 28, zoom: 1.65 }));
    } else if (nextLayer === 'realtime') {
      setGlobeViewState((s) => ({ ...s, longitude: 148, latitude: 8, zoom: 1.45 }));
      setPlaybackRateSecPerSec(COSMIC_REFERENCE_FRAMES.earth.defaultPlaybackRateSecPerSec);
    } else if (nextLayer === 'domains') {
      setGlobeViewState((s) => ({ ...s, longitude: 48, latitude: 24, zoom: 1.35 }));
      setPlaybackRateSecPerSec(COSMIC_REFERENCE_FRAMES.earth.defaultPlaybackRateSecPerSec);
    } else {
      setPlaybackRateSecPerSec(COSMIC_REFERENCE_FRAMES.earth.defaultPlaybackRateSecPerSec);
    }
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        if (nextLayer === 'aviation') url.searchParams.delete('layer');
        else url.searchParams.set('layer', nextLayer);
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      } catch { /* ignore history errors */ }
    }
  }, []);

  // Observe container dimensions for viewport bbox calculation.
  useEffect(() => {
    const el = hostRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setCanvasSize({ w: Math.round(rect.width), h: Math.round(rect.height) });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Load deck.gl chunks lazily (already bundled in SPA; dynamic import keeps startup clean).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [reactMod, layersMod, coreMod] = await Promise.all([
          import('@deck.gl/react'),
          import('@deck.gl/layers'),
          import('@deck.gl/core'),
        ]);
        if (cancelled) return;
        setDeckGLComponent(() => (reactMod as unknown as { DeckGL: ComponentType<Record<string, unknown>> }).DeckGL);
        setLayersModule(layersMod as unknown as DeckLayersMap);
        setCoreModule(coreMod as unknown as DeckCoreMap);
      } catch {
        if (!cancelled) setWebGlFailed(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // STRICTLY load and SHA-256 verify Natural Earth 1:50m ONLY on L0 Earth or Sub-Earth persistent MapView.
  // Direct loads of ?scale=earth-moon|solar-system|milky-way|cosmos perform ZERO /ipfs basemap fetch.
  useEffect(() => {
    if ((!isEarthScale && !isSubEarthScale) || countriesState.status === 'ready') return;
    let cancelled = false;
    basemapFetchedRef.current = true;
    setCountriesState((prev) => (prev.status === 'loading' ? prev : { status: 'loading', layer: null, error: null, featureCount: 0 }));
    void loadVerifiedBasemapLayer('ne_50m_admin_0_countries', { baseUrl: apiBaseUrl })
      .then((layer) => {
        if (!cancelled) setCountriesState({ status: 'ready', layer, error: null, featureCount: layer.featureCount });
      })
      .catch((err) => {
        if (!cancelled) {
          setCountriesState({
            status: 'error',
            layer: null,
            error: err instanceof Error ? err.message : String(err),
            featureCount: 0,
          });
        }
      });
    return () => { cancelled = true; };
  }, [isEarthScale, isSubEarthScale, countriesState.status, apiBaseUrl]);

  // STRICTLY lazy-load self-hosted /ipfs astronomical catalog ONLY for L2/L3/L4.
  // L0 (earth) and L1 (earth-moon) perform ZERO cosmic catalog fetches.
  useEffect(() => {
    if (activeScale !== 'solar-system' && activeScale !== 'milky-way' && activeScale !== 'cosmos') {
      setCosmicCatalogState({ status: 'idle', catalog: null, error: null });
      return;
    }
    let cancelled = false;
    setCosmicCatalogState({ status: 'loading', catalog: null, error: null });
    void loadCosmicCatalogForScale(activeScale, { baseUrl: apiBaseUrl })
      .then((result) => {
        for (const u of result.fetchedUrls) fetchedCosmicUrlsRef.current.add(u);
        if (!cancelled) {
          if (result.catalog) {
            setCosmicCatalogState({ status: 'ready', catalog: result.catalog, error: null });
          } else {
            setCosmicCatalogState({ status: 'idle', catalog: null, error: null });
          }
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setCosmicCatalogState({
            status: 'error',
            catalog: null,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      });
    return () => { cancelled = true; };
  }, [activeScale, apiBaseUrl]);

  // Load Natural Earth 1:10m roads strictly on demand when on L0 Earth and toggled on.
  useEffect(() => {
    if (!isEarthScale || !showRoads || roadsState.status === 'ready') return;
    let cancelled = false;
    setRoadsState((prev) => (prev.status === 'loading' ? prev : { status: 'loading', layer: null, error: null, featureCount: 0 }));
    void loadVerifiedBasemapLayer('ne_10m_roads', { baseUrl: apiBaseUrl })
      .then((layer) => {
        if (!cancelled) setRoadsState({ status: 'ready', layer, error: null, featureCount: layer.featureCount });
      })
      .catch((err) => {
        if (!cancelled) {
          setRoadsState({
            status: 'error',
            layer: null,
            error: err instanceof Error ? err.message : String(err),
            featureCount: 0,
          });
        }
      });
    return () => { cancelled = true; };
  }, [isEarthScale, showRoads, roadsState.status, apiBaseUrl]);

  // Keyboard shortcuts: Cmd/Ctrl+J toggles SQL drawer, Escape closes top popover/drawer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setSqlOpen((prev) => {
          const next = !prev;
          if (next) setLayersOpen(false);
          return next;
        });
      } else if (e.key === 'Escape') {
        if (layersOpen) setLayersOpen(false);
        else if (sqlOpen) setSqlOpen(false);
        else if (vertexOpen) setVertexOpen(false);
        else if (selectedCosmic) setSelectedCosmic(null);
        else setSelected(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [layersOpen, sqlOpen, vertexOpen, selectedCosmic]);

  // Respect OS prefers-reduced-motion preference dynamically.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => {
      setReducedMotion(e.matches);
      if (e.matches) setLivingPulseEnabled(false);
    };
    setReducedMotion(mq.matches);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    return undefined;
  }, []);

  // Calm throttled (~15 fps) animation clock strictly on L0 realtime when living motion is active.
  useEffect(() => {
    const active = isEarthScale && temporalLayer === 'realtime' && livingPulseEnabled && !reducedMotion;
    if (!active || typeof requestAnimationFrame === 'undefined') return;
    let rafId = 0;
    let lastEmit = 0;
    const tick = (ts: number) => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        rafId = requestAnimationFrame(tick);
        return;
      }
      if (ts - lastEmit >= 66) {
        lastEmit = ts;
        setLivingClockMs(Date.now());
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isEarthScale, temporalLayer, livingPulseEnabled, reducedMotion]);

  // Calm 60s background refresh strictly for active live surfaces while NOW-locked and visible.
  useEffect(() => {
    if (!livingPulseEnabled || !nowLocked || reducedMotion || typeof window === 'undefined') return;
    const wantsRt = isEarthScale && temporalLayer === 'realtime';
    const wantsTokyo = isDynamicBandActive && activeRegionId === 'jp-tokyo-marunouchi';
    if (!wantsRt && !wantsTokyo) return;
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (wantsRt) {
        setRealtimeRefreshNonce((n) => n + 1);
        setActivityRefreshNonce((n) => n + 1);
      } else if (wantsTokyo) {
        setDynamicRefreshNonce((n) => n + 1);
        setActivityRefreshNonce((n) => n + 1);
      }
    }, 60_000);
    return () => window.clearInterval(id);
  }, [livingPulseEnabled, nowLocked, reducedMotion, isEarthScale, temporalLayer, isDynamicBandActive, activeRegionId]);

  useEffect(() => () => {
    if (flashClearTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(flashClearTimerRef.current);
    }
  }, []);

  // STRICTLY lazy-load real-time telemetry ONLY when L0 layer==='realtime', OR L1/L2 space weather.
  // L0 Aviation/Lineage/Forecast/GeoTime/Domains and L3/L4 perform ZERO realtime fetches.
  useEffect(() => {
    const wantsRealtime =
      (activeScale === 'earth' && temporalLayer === 'realtime')
      || activeScale === 'earth-moon'
      || activeScale === 'solar-system';
    if (!wantsRealtime) {
      return;
    }
    let cancelled = false;
    setRealtimeState((prev) => ({ status: 'loading', data: prev.data, error: null }));
    void loadRealtimeTelemetryForScale({
      scale: activeScale,
      temporalLayer,
      baseUrl: apiBaseUrl,
      forceRefresh: realtimeRefreshNonce > 0,
    })
      .then((res) => {
        if (res.url) fetchedRealtimeUrlsRef.current.add(res.url);
        if (!cancelled) {
          const nowMs = Date.now();
          const diff = diffRealtimeSnapshots(prevRealtimeRef.current, res, nowMs);
          prevRealtimeRef.current = res;
          setLivingClockMs(nowMs);
          setLivingDelta((prev) => {
            const activeOld = prev.ripples.filter((rp) => nowMs - rp.bornAtMs < LIVING_RIPPLE_DURATION_MS);
            const mergedRipples = [...activeOld, ...diff.ripples].slice(-LIVING_RIPPLE_MAX_ACTIVE);
            return {
              added: diff.initialLoad ? 0 : prev.added + diff.addedIds.length,
              updated: diff.initialLoad ? 0 : prev.updated + diff.updatedIds.length,
              head: diff.currentHead,
              lastChangedFeeds: diff.changedFeedIds,
              ripples: mergedRipples,
            };
          });
          if (diff.changedFeedIds.length > 0 && typeof window !== 'undefined') {
            if (flashClearTimerRef.current !== null) window.clearTimeout(flashClearTimerRef.current);
            flashClearTimerRef.current = window.setTimeout(() => {
              setLivingDelta((prev) => (prev.lastChangedFeeds.length > 0 ? { ...prev, lastChangedFeeds: [] } : prev));
            }, 1200);
          }
          setRealtimeState({ status: 'ready', data: res, error: null });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setRealtimeState((prev) => ({
            status: 'error',
            data: prev.data,
            error: err instanceof Error ? err.message : String(err),
          }));
        }
      });
    return () => { cancelled = true; };
  }, [activeScale, temporalLayer, apiBaseUrl, realtimeRefreshNonce]);

  // STRICTLY lazy-load Phase 2 Bot / Collector Activity & Commit DAG ledger ONLY on active L0 realtime or Sub-Earth Tokyo.
  // L1-L4 and non-realtime L0 layers perform ZERO activity ledger fetches.
  useEffect(() => {
    const wantsGlobeLedger = activeScale === 'earth' && temporalLayer === 'realtime';
    const wantsTokyoLedger = isDynamicBandActive && activeRegionId === 'jp-tokyo-marunouchi';
    if (!wantsGlobeLedger && !wantsTokyoLedger) return;
    let cancelled = false;
    const scaleParam = wantsTokyoLedger ? 'tokyo' : 'L0';
    setActivityLedgerState((prev) => ({
      ...prev,
      status: prev.data ? 'ready' : 'loading',
      error: null,
    }));
    void loadActivityLedger({
      scale: scaleParam,
      windowMin: 360,
      baseUrl: apiBaseUrl,
      ifNoneMatch: activityRefreshNonce > 0 ? activityEtagRef.current : null,
      previous: prevActivityRef.current,
    })
      .then((res) => {
        fetchedActivityUrlsRef.current.add(res.url);
        if (cancelled) return;
        activityEtagRef.current = res.etag;
        if (res.status === 'not-modified') {
          setActivityLedgerState((prev) => ({
            ...prev,
            status: 'ready',
            etag: res.etag,
            lastHttpStatus: 304,
            error: null,
          }));
          return;
        }
        const nowMs = Date.now();
        const diff = diffActivityLedgerEntries(prevActivityRef.current, res.data, nowMs);
        prevActivityRef.current = res.data;
        if (diff.ripples.length > 0) {
          setLivingClockMs(nowMs);
          setLivingDelta((prev) => {
            const activeOld = prev.ripples.filter((rp) => nowMs - rp.bornAtMs < LIVING_RIPPLE_DURATION_MS);
            return {
              ...prev,
              ripples: [...activeOld, ...diff.ripples].slice(-LIVING_RIPPLE_MAX_ACTIVE),
            };
          });
        }
        setActivityLedgerState({
          status: 'ready',
          data: res.data,
          etag: res.etag,
          lastHttpStatus: 200,
          error: null,
        });
      })
      .catch((err) => {
        if (!cancelled) {
          setActivityLedgerState((prev) => ({
            ...prev,
            status: 'error',
            error: err instanceof Error ? err.message : String(err),
          }));
        }
      });
    return () => { cancelled = true; };
  }, [activeScale, temporalLayer, isDynamicBandActive, activeRegionId, apiBaseUrl, activityRefreshNonce]);

  const isLivingReplaySurface =
    (isEarthScale && temporalLayer === 'realtime')
    || (isDynamicBandActive && activeRegionId === 'jp-tokyo-marunouchi');

  const horizonSlot = useMemo(() => createDisabledHorizonSlotState(), []);

  const visibleBotEntries = useMemo(() => {
    const raw = activityLedgerState.data?.entries ?? [];
    return filterActivityEntriesForReplay(raw, epochMs, nowLocked);
  }, [activityLedgerState.data, epochMs, nowLocked]);

  const botEntriesById = useMemo(() => {
    const m = new Map<string, ActivityLedgerEntry>();
    for (const e of activityLedgerState.data?.entries ?? []) m.set(e.entryId, e);
    return m;
  }, [activityLedgerState.data]);

  const selectedBotEntry = useMemo(
    () => (selectedBotEntryId ? (botEntriesById.get(selectedBotEntryId) ?? null) : null),
    [selectedBotEntryId, botEntriesById],
  );

  const effectiveBotStreamHook = useMemo(() => {
    if (livingExtensions.botStream) return livingExtensions.botStream;
    return buildBotStreamHookFromLedger(activityLedgerState.data, {
      enabled: showBotArcs && isLivingReplaySurface,
      replayEpochMs: epochMs,
      maxConcurrentArcs: 12,
    });
  }, [livingExtensions.botStream, activityLedgerState.data, showBotArcs, isLivingReplaySurface, epochMs]);

  const activeBotArcs = useMemo<readonly LivingBotIngestArc[]>(() => {
    if (!effectiveBotStreamHook.enabled || !showBotArcs || !isLivingReplaySurface) return [];
    return effectiveBotStreamHook.getArcs({
      activeScaleBand,
      projection,
      theme,
      epochMs,
      nowLocked,
      livingMotionEnabled: livingPulseEnabled,
      reducedMotion,
      phaseSec: livingClockMs / 1000,
    });
  }, [
    effectiveBotStreamHook,
    showBotArcs,
    isLivingReplaySurface,
    activeScaleBand,
    projection,
    theme,
    epochMs,
    nowLocked,
    livingPulseEnabled,
    reducedMotion,
    livingClockMs,
  ]);

  const nearestReplayCheckpoint = useMemo(() => {
    if (!isLivingReplaySurface || nowLocked) return null;
    return findNearestReplayCheckpoint(activityLedgerState.data?.checkpoints ?? [], epochMs);
  }, [isLivingReplaySurface, nowLocked, activityLedgerState.data, epochMs]);

  // STRICTLY lazy-load L0 multi-domain /ipfs shards ONLY when activeScale === 'earth' && temporalLayer === 'domains'.
  useEffect(() => {
    if (activeScale !== 'earth' || temporalLayer !== 'domains') {
      return;
    }
    let cancelled = false;
    setDomainShardsState((prev) => ({ status: 'loading', data: prev.data, error: null }));
    void loadL0DomainShards({
      scale: activeScale,
      temporalLayer,
      domainFilter,
      baseUrl: apiBaseUrl,
    })
      .then((res) => {
        for (const u of res.fetchedShardUrls) fetchedDomainShardUrlsRef.current.add(u);
        if (!cancelled) {
          setDomainShardsState({ status: 'ready', data: res, error: null });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setDomainShardsState((prev) => ({
            status: 'error',
            data: prev.data,
            error: err instanceof Error ? err.message : String(err),
          }));
        }
      });
    return () => { cancelled = true; };
  }, [activeScale, temporalLayer, domainFilter, apiBaseUrl]);

  // STRICTLY lazy-load 14-band bridge + Tokyo Sub-Earth geometry tiles:
  // - L0, L1..L4: ZERO fetches.
  // - L0.5: ONLY bridge-l05-orbital-atmosphere (1.1 KiB).
  // - L-0.5..L-3: ONLY when activeRegionId === 'jp-tokyo-marunouchi' (5 other cities = 0 Tokyo fetches!).
  useEffect(() => {
    if (activeScaleBand === 'L0' || activeScaleBand === 'L1' || activeScaleBand === 'L2' || activeScaleBand === 'L3' || activeScaleBand === 'L4') {
      return;
    }
    if (activeScaleBand !== 'L0.5' && activeRegionId !== 'jp-tokyo-marunouchi') {
      return;
    }
    let cancelled = false;
    setSubEarthGeoState((prev) => ({ status: 'loading', data: prev.data, error: null }));
    void loadSeamlessTilesForBand({
      band: activeScaleBand,
      baseUrl: apiBaseUrl,
      existing: seamlessTilesRef.current,
    })
      .then((res) => {
        if (activeScaleBand !== 'L0.5') {
          globalLoadedRegionIdsRef.current.add('jp-tokyo-marunouchi');
        }
        for (const u of res.fetchedTileUrls) {
          if (!fetchedSubEarthTileUrlsRef.current.has(u)) {
            fetchedSubEarthTileUrlsRef.current.add(u);
            subEarthFetchCountRef.current += 1;
          }
        }
        for (const b of res.fetchedTileBands) fetchedSeamlessTileBandsRef.current.add(b);
        if (!cancelled) {
          setSeamlessTiles(res.tiles);
          const featureCount =
            (res.tiles.lMinus05?.regionalAnchors.length ?? 0)
            + (res.tiles.lMinus05?.shinkansenTrunks.length ?? 0)
            + (res.tiles.lMinus1?.roadArteries.length ?? 0)
            + (res.tiles.lMinus1?.railCorridors.length ?? 0)
            + (res.tiles.lMinus15?.humanFlowMeshes.length ?? 0)
            + (res.tiles.lMinus2?.buildings.length ?? 0)
            + (res.tiles.lMinus25?.undergroundPassages.length ?? 0)
            + (res.tiles.lMinus3?.objects.length ?? 0);
          setSubEarthGeoState({
            status: 'ready',
            data: {
              fetched: res.fetched,
              scale: bandToLegacyUnifiedScale(activeScaleBand),
              fetchedUrls: res.fetchedUrls,
              fetchedTileUrls: res.fetchedTileUrls,
              verifiedTileIds: res.verifiedTileIds as never,
              allTwoPinVerified: res.allTwoPinVerified,
              l1: res.tiles.lMinus1 ? { entry: { id: 'tokyo-l1-city-corridors' } as never, verified: true, payload: res.tiles.lMinus1 } : null,
              l2: res.tiles.lMinus2 ? { entry: { id: 'tokyo-l2-plateau-buildings' } as never, verified: true, payload: res.tiles.lMinus2 } : null,
              l3: res.tiles.lMinus3 ? { entry: { id: 'tokyo-l3-street-objects' } as never, verified: true, payload: res.tiles.lMinus3 } : null,
              piiGateBadgeStatus: res.piiGateBadgeStatus,
              activeFeatureCount: featureCount,
            },
            error: null,
          });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setSubEarthGeoState((prev) => ({
            status: 'error',
            data: prev.data,
            error: err instanceof Error ? err.message : String(err),
          }));
        }
      });
    return () => { cancelled = true; };
  }, [activeScaleBand, activeRegionId, apiBaseUrl]);

  // STRICTLY lazy-load live JMA + dynamic urban/mobility snapshot ONLY in Tokyo L-1.5..L-3 (ZERO fetches on L0..L4 or non-Tokyo cities!).
  useEffect(() => {
    if (!isDynamicBandActive || activeRegionId !== 'jp-tokyo-marunouchi') return;
    if (dynamicSnapshotFetchedRef.current && dynamicRefreshNonce === 0) return;
    let cancelled = false;
    const isRefresh = dynamicSnapshotFetchedRef.current && dynamicRefreshNonce > 0;
    if (!isRefresh) setDynamicSnapshotStatus('loading');
    void loadDynamicMobilitySnapshot({ baseUrl: apiBaseUrl, mode: 'live', forceRefresh: isRefresh })
      .then((snap) => {
        globalLoadedRegionIdsRef.current.add('jp-tokyo-marunouchi');
        if (!dynamicSnapshotFetchedRef.current) {
          dynamicSnapshotFetchedRef.current = true;
          subEarthFetchCountRef.current += 1;
        }
        if (!cancelled) {
          const diff = diffDynamicSnapshots(prevDynamicRef.current, snap, Date.now());
          prevDynamicRef.current = snap;
          setDynamicDelta((prev) => ({
            added: diff.initialLoad ? 0 : prev.added + diff.addedCount,
            updated: diff.initialLoad ? 0 : prev.updated + diff.updatedCount,
            head: diff.currentHead,
          }));
          setDynamicSnapshot(snap);
          setDynamicSnapshotStatus('ready');
        }
      })
      .catch(() => {
        if (!cancelled && !isRefresh) setDynamicSnapshotStatus('error');
      });
    return () => { cancelled = true; };
  }, [isDynamicBandActive, activeRegionId, apiBaseUrl, dynamicRefreshNonce]);

  // STRICTLY lazy-load Tokyo 1.2 KiB buildings-index ONLY when Tokyo is active at L-2..L-4.
  useEffect(() => {
    if (activeRegionId !== 'jp-tokyo-marunouchi') return;
    if (!shouldFetchBuildingsIndexForBand(activeScaleBand)) return;
    if (buildingsIndex) return;
    let cancelled = false;
    void loadBuildingsIndexForScale({ band: activeScaleBand, baseUrl: apiBaseUrl })
      .then((res) => {
        if (res.fetched) {
          bimFetchCountRef.current += 1;
        }
        if (res.index) {
          bimIndexFetchedRef.current = true;
          globalLoadedRegionIdsRef.current.add('jp-tokyo-marunouchi');
          if (!cancelled) setBuildingsIndex(res.index);
        }
      })
      .catch(() => { /* leave non-fatal indicator off */ });
    return () => { cancelled = true; };
  }, [activeScaleBand, activeRegionId, buildingsIndex, apiBaseUrl]);

  // STRICTLY lazy-load ONLY the 1 active international flagship city's buildings-index + live weather on L-0.5..L-3
  // (keeps all 5 OTHER flagship regions strictly at 0 bytes!).
  useEffect(() => {
    if (!isSubEarthScale || !isValidGlobalInternationalRegionId(activeRegionId)) return;
    let cancelled = false;
    const region = activeRegionId;

    if (!globalRegionIndexByRegion[region]) {
      void loadGlobalRegionBuildingsIndex({ band: activeScaleBand, regionId: region, baseUrl: apiBaseUrl })
        .then((res) => {
          if (res.index) {
            globalLoadedRegionIdsRef.current.add(region);
            if (!cancelled) {
              setGlobalRegionIndexByRegion((prev) => ({ ...prev, [region]: res.index!.buildings }));
            }
          }
        })
        .catch(() => { /* non-fatal index fetch error */ });
    }
    if (!globalWeatherByRegion[region]) {
      void loadGlobalRegionWeather({ band: activeScaleBand, regionId: region, mode: 'live', baseUrl: apiBaseUrl })
        .then((res) => {
          if (res.data) {
            globalLoadedRegionIdsRef.current.add(region);
            if (!cancelled) {
              setGlobalWeatherByRegion((prev) => ({ ...prev, [region]: res.data! }));
            }
          }
        })
        .catch(() => { /* non-fatal weather fetch error */ });
    }
    return () => { cancelled = true; };
  }, [isSubEarthScale, activeScaleBand, activeRegionId, apiBaseUrl, globalRegionIndexByRegion, globalWeatherByRegion]);

  // STRICTLY lazy-load ONLY the tiny 3.5 KiB 195-country universal bridge when activeRegionId === 'global-195-fallback'
  // (loads ZERO flagship city packs!).
  useEffect(() => {
    if (!isSubEarthScale || activeRegionId !== GLOBAL_FALLBACK_REGION_ID) return;
    if (global195Bridge) return;
    let cancelled = false;
    void loadGlobal195CountriesBridge({ band: activeScaleBand, baseUrl: apiBaseUrl })
      .then((res) => {
        if (!cancelled && res.bridge) setGlobal195Bridge(res.bridge);
      })
      .catch(() => { /* non-fatal */ });
    return () => { cancelled = true; };
  }, [isSubEarthScale, activeScaleBand, activeRegionId, global195Bridge, apiBaseUrl]);

  // STRICTLY lazy-load ONLY the 1 selected building BIM pack at L-2.5..L-3 (Tokyo OR any of the 5 international cities; 0 packs on L4..L-2!).
  useEffect(() => {
    if ((activeScaleBand !== 'L-2.5' && activeScaleBand !== 'L-3') || !selectedBimBuildingId) {
      setActiveBimPack(null);
      setActiveGlobalBuilding(null);
      setBimPackStatus('idle');
      setBimPackError(null);
      return;
    }
    let cancelled = false;
    setBimPackStatus('loading');
    setBimPackError(null);

    if (activeRegionId === 'jp-tokyo-marunouchi' && isValidPilotBuildingId(selectedBimBuildingId)) {
      setActiveGlobalBuilding(null);
      void loadSingleBuildingBimPack({
        band: activeScaleBand,
        buildingId: selectedBimBuildingId,
        baseUrl: apiBaseUrl,
      })
        .then((res) => {
          if (cancelled) return;
          if (res.fetched && !res.fromCache) {
            bimFetchCountRef.current += 1;
          }
          if (res.pack) {
            globalLoadedRegionIdsRef.current.add('jp-tokyo-marunouchi');
            bimLoadedBuildingIdsRef.current.add(res.pack.buildingId);
            setActiveBimPack(res.pack);
            setBimPackStatus('ready');
            setFocusedSubEarthRid(null);
            setSubEarthSelectedMeta(null);
            if (workerRef.current) {
              workerRef.current.postMessage({
                type: 'update-building-bim-datasets',
                buildingBimPack: res.pack,
                globalBuildingRecord: null,
              });
            }
            const cam = computeBuildingHeroCamera({
              lon: res.pack.lon,
              lat: res.pack.lat,
              heightMeters: res.pack.heightMeters,
              band: activeScaleBand,
            });
            setCameraCommandTarget({ ...cam, animate: true });
            setCameraCommandNonce((n) => n + 1);
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setBimPackStatus('error');
            setBimPackError(err instanceof Error ? err.message : String(err));
          }
        });
    } else if (
      isValidGlobalInternationalRegionId(activeRegionId)
      && isValidGlobalInternationalBuildingId(selectedBimBuildingId)
    ) {
      setActiveBimPack(null);
      void loadGlobalSingleBuildingBim({
        band: activeScaleBand,
        regionId: activeRegionId,
        buildingId: selectedBimBuildingId,
        baseUrl: apiBaseUrl,
      })
        .then((res) => {
          if (cancelled) return;
          if (res.fetched && !res.fromCache) {
            bimFetchCountRef.current += 1;
          }
          if (res.building) {
            globalLoadedRegionIdsRef.current.add(activeRegionId);
            bimLoadedBuildingIdsRef.current.add(res.building.buildingId);
            setActiveGlobalBuilding(res.building);
            setBimPackStatus('ready');
            setFocusedSubEarthRid(null);
            setSubEarthSelectedMeta(null);
            if (res.regionPack) {
              setGlobalRegionIndexByRegion((prev) =>
                prev[activeRegionId] ? prev : { ...prev, [activeRegionId]: res.regionPack!.buildingsIndex },
              );
            }
            if (workerRef.current) {
              workerRef.current.postMessage({
                type: 'update-building-bim-datasets',
                buildingBimPack: null,
                globalBuildingRecord: res.building,
              });
            }
            const cam = computeBuildingHeroCamera({
              lon: res.building.lon,
              lat: res.building.lat,
              heightMeters: res.building.heightMeters,
              band: activeScaleBand,
            });
            setCameraCommandTarget({ ...cam, animate: false });
            setCameraCommandNonce((n) => n + 1);
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setBimPackStatus('error');
            setBimPackError(err instanceof Error ? err.message : String(err));
          }
        });
    } else {
      setActiveBimPack(null);
      setActiveGlobalBuilding(null);
      setBimPackStatus('idle');
    }

    return () => { cancelled = true; };
  }, [activeScaleBand, activeRegionId, selectedBimBuildingId, apiBaseUrl]);

  // Spawn self-hosted client SQL Web Worker with mount-geo (0 network calls, 0 server SQL).
  const ensureSqlWorker = useCallback((): Worker | null => {
    if (typeof Worker === 'undefined') return null;
    if (workerRef.current) return workerRef.current;
    const w = new Worker('/ontology/viewer/sql-worker.js', { type: 'module' });
    workerRef.current = w;
    w.addEventListener('message', (event: MessageEvent) => {
      const msg = event.data as Record<string, unknown>;
      if (msg.type === 'result') {
        const seq = Number(msg.seq ?? 0);
        const resolver = pendingSqlResolversRef.current.get(seq);
        if (resolver) {
          pendingSqlResolversRef.current.delete(seq);
          resolver(msg);
        }
        const t = (msg.telemetry ?? {}) as Record<string, unknown>;
        setSqlState({
          columns: Array.isArray(msg.columns) ? (msg.columns as string[]) : [],
          rows: Array.isArray(msg.rows) ? (msg.rows as Array<Record<string, unknown>>) : [],
          telemetry: {
            elapsedMs: Number(t.elapsedMs ?? 0),
            rowCount: Number(msg.rowCount ?? 0),
            bytesFetched: Number(t.bytesFetched ?? 0),
            serverSqlCalls: 0,
          },
          error: null,
          busy: false,
        });
      } else if (msg.type === 'error') {
        const seq = Number(msg.seq ?? 0);
        const resolver = pendingSqlResolversRef.current.get(seq);
        if (resolver) {
          pendingSqlResolversRef.current.delete(seq);
          resolver(msg);
        }
        setSqlState((s) => ({
          ...s,
          error: String(msg.detail ?? msg.code ?? 'SQL error'),
          busy: false,
        }));
      }
    });
    w.postMessage({
      type: 'mount-geo',
      realtimeSnapshot: realtimeState.data?.snapshot ?? null,
      domainEntities: domainShardsState.data?.entities ?? [],
      domainLinks: domainShardsState.data?.links ?? [],
      semanticGraph: subEarthGraphState.graph ?? null,
      dynamicSnapshot: dynamicSnapshot ?? null,
      buildingBimPack: activeBimPack ?? null,
      globalBuildingRecord: activeGlobalBuilding ?? null,
    });
    return w;
  }, [realtimeState.data?.snapshot, domainShardsState.data?.entities, domainShardsState.data?.links, subEarthGraphState.graph, dynamicSnapshot, activeBimPack, activeGlobalBuilding]);

  useEffect(() => {
    if (!workerRef.current) return;
    workerRef.current.postMessage({
      type: 'update-phase3-datasets',
      realtimeSnapshot: realtimeState.data?.snapshot ?? null,
      domainEntities: domainShardsState.data?.entities ?? [],
      domainLinks: domainShardsState.data?.links ?? [],
    });
  }, [realtimeState.data?.snapshot, domainShardsState.data?.entities, domainShardsState.data?.links]);

  useEffect(() => {
    if (!workerRef.current || !subEarthGraphState.graph) return;
    workerRef.current.postMessage({
      type: 'update-sub-earth-datasets',
      semanticGraph: subEarthGraphState.graph,
    });
  }, [subEarthGraphState.graph]);

  useEffect(() => {
    if (!workerRef.current || !dynamicSnapshot) return;
    workerRef.current.postMessage({
      type: 'update-dynamic-mobility-datasets',
      dynamicSnapshot,
    });
  }, [dynamicSnapshot]);

  useEffect(() => {
    if (!workerRef.current) return;
    workerRef.current.postMessage({
      type: 'update-building-bim-datasets',
      buildingBimPack: activeBimPack ?? null,
      globalBuildingRecord: activeGlobalBuilding ?? null,
    });
  }, [activeBimPack, activeGlobalBuilding]);

  const runClientSqlAsync = useCallback((sql: string): Promise<Record<string, unknown>> => {
    const w = ensureSqlWorker();
    if (!w) {
      setSqlState((s) => ({ ...s, error: 'Web Worker unavailable in this environment', busy: false }));
      return Promise.resolve({ type: 'error', detail: 'Web Worker unavailable', serverSqlCalls: 0 });
    }
    const seq = ++seqRef.current;
    setSqlState((s) => ({ ...s, busy: true, error: null }));
    return new Promise((resolve) => {
      pendingSqlResolversRef.current.set(seq, resolve);
      w.postMessage({ type: 'query', seq, sql });
    });
  }, [ensureSqlWorker]);

  const runClientSql = useCallback((sql: string) => {
    void runClientSqlAsync(sql);
  }, [runClientSqlAsync]);

  // Stage 2 on-demand L-4 semantic graph loader (ONLY called on click, ?focus=<rid>, or Sub-Earth Vertex open).
  const ensureTokyoSemanticGraph = useCallback(async (): Promise<SubEarthSemanticGraphPayload | null> => {
    if (subEarthGraphState.graph) return subEarthGraphState.graph;
    if (subEarthGraphPromiseRef.current) return subEarthGraphPromiseRef.current;
    setSubEarthGraphState((prev) => ({ ...prev, status: 'loading', error: null }));
    const p = loadTokyoSemanticGraphOnDemand({ baseUrl: apiBaseUrl })
      .then((res) => {
        semanticGraphFetchedRef.current = true;
        setSubEarthGraphState({
          status: 'ready',
          graph: res.graph,
          tileCid: res.tile.cid,
          tileUrl: res.tileUrl,
          error: null,
        });
        const w = ensureSqlWorker();
        if (w) {
          w.postMessage({ type: 'update-sub-earth-datasets', semanticGraph: res.graph });
        }
        return res.graph;
      })
      .catch((err) => {
        subEarthGraphPromiseRef.current = null;
        setSubEarthGraphState((prev) => ({
          ...prev,
          status: 'error',
          error: err instanceof Error ? err.message : String(err),
        }));
        return null;
      });
    subEarthGraphPromiseRef.current = p;
    return p;
  }, [apiBaseUrl, subEarthGraphState.graph, ensureSqlWorker]);

  // Run Client SQL neighborhood query whenever Tokyo L-4 graph is ready and a Sub-Earth object is focused
  // (skip while manual SQL Drawer is open or non-Tokyo region active).
  useEffect(() => {
    if (!isSubEarthScale || activeRegionId !== 'jp-tokyo-marunouchi' || sqlOpen) return;
    if (!focusedSubEarthRid && !(vertexOpen && subEarthVertexScenario && !isGlobalVertexScenario(subEarthVertexScenario))) return;
    let cancelled = false;
    void ensureTokyoSemanticGraph().then((graph) => {
      if (cancelled || !graph) return;
      const w = ensureSqlWorker();
      if (!w) return;
      w.postMessage({ type: 'update-sub-earth-datasets', semanticGraph: graph });
      const sql = focusedSubEarthRid
        ? `SELECT rid, domain, kotoba_type, label_ja, epistemic_status FROM sub_earth_objects ORDER BY domain ASC LIMIT 100`
        : `SELECT rid, domain, label_ja, law_id, article_ref FROM sub_earth_objects WHERE domain = 'legal-statute' ORDER BY rid ASC LIMIT 20`;
      void runClientSqlAsync(sql).then((msg) => {
        if (!cancelled && typeof msg.rowCount === 'number') {
          setSubEarthSqlRowCount(msg.rowCount);
        }
      });
    });
    return () => { cancelled = true; };
  }, [isSubEarthScale, sqlOpen, focusedSubEarthRid, vertexOpen, subEarthVertexScenario, ensureTokyoSemanticGraph, ensureSqlWorker, runClientSqlAsync]);

  const handleSelectBimBuilding = useCallback((id: GlobalBuildingId | null) => {
    setSelected(null);
    setSelectedCosmic(null);
    setSelectedBimBuildingId(id);
    if (id) {
      const ownerRegion = getGlobalRegionForBuilding(id);
      if (ownerRegion && ownerRegion.regionId !== activeRegionId) {
        setActiveRegionId(ownerRegion.regionId);
      }
      if (activeScaleBand !== 'L-2.5' && activeScaleBand !== 'L-3') {
        setActiveScaleBand('L-2.5');
        setActiveScale(bandToLegacyUnifiedScale('L-2.5'));
      }
      setFocusedSubEarthRid(null);
      setSubEarthSelectedMeta(null);
      setBimStoreyFilter('all');
    } else {
      setActiveBimPack(null);
      setActiveGlobalBuilding(null);
    }
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        if (id) {
          const ownerRegion = getGlobalRegionForBuilding(id);
          url.searchParams.set('building', id);
          if (ownerRegion && ownerRegion.regionId !== 'jp-tokyo-marunouchi') {
            url.searchParams.set('region', ownerRegion.regionId);
          } else {
            url.searchParams.delete('region');
          }
          if (activeScaleBand !== 'L-2.5' && activeScaleBand !== 'L-3') {
            url.searchParams.set('scale', 'L-2.5');
          }
        } else {
          url.searchParams.delete('building');
        }
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      } catch { /* ignore history errors */ }
    }
  }, [activeRegionId, activeScaleBand]);

  const handleSelectSubEarthObject = useCallback((
    rid: string,
    meta?: { label: string; kind: string; building?: L2PlateauBuilding; streetObj?: L3StreetObject },
  ) => {
    const bimMatch = resolvePilotBuildingIdFromFocus(rid);
    if (bimMatch && (activeScaleBand === 'L-2.5' || activeScaleBand === 'L-3')) {
      handleSelectBimBuilding(bimMatch);
      return;
    }
    setSelected(null);
    setSelectedCosmic(null);
    setSelectedBotEntryId(null);
    setFocusedSubEarthRid(rid);
    setSubEarthSelectedMeta(meta ?? null);
    void ensureTokyoSemanticGraph();
  }, [activeScaleBand, handleSelectBimBuilding, ensureTokyoSemanticGraph]);

  useEffect(() => {
    if (sqlOpen && sqlState.rows.length === 0 && !sqlState.busy && !sqlState.error) {
      runClientSql(sqlText);
    }
  }, [sqlOpen, sqlState.rows.length, sqlState.busy, sqlState.error, sqlText, runClientSql]);

  useEffect(() => {
    return () => {
      if (transitionTimerRef.current !== null) window.clearTimeout(transitionTimerRef.current);
      if (handoffTimerRef.current !== null) window.clearTimeout(handoffTimerRef.current);
      try { workerRef.current?.terminate(); } catch { /* ignore */ }
      workerRef.current = null;
    };
  }, []);

  const buildGlobeTransition = useCallback((): Pick<GlobeViewState, 'transitionDuration' | 'transitionInterpolator'> => {
    const LinearInterpolator = coreModule?.LinearInterpolator as
      | (new (opts?: string[] | Record<string, unknown>) => unknown)
      | undefined;
    if (!LinearInterpolator) return {};
    return {
      transitionDuration: 450,
      transitionInterpolator: new LinearInterpolator(['longitude', 'latitude', 'zoom']),
    };
  }, [coreModule]);

  const focusPreset = useCallback((nextPreset: MapPresetId) => {
    setPreset(nextPreset);
    if (nextPreset === 'japan-corridors') {
      setShowAirports(true);
      setShowRoutes(true);
      setShowDomainAnchors(false);
      setMapViewState({ longitude: 136.5, latitude: 35.6, zoom: 4.5, pitch: 0, bearing: 0 });
      setGlobeViewState({ longitude: 136.5, latitude: 35.6, zoom: 3.1, ...buildGlobeTransition() });
    } else if (nextPreset === 'domain-anchors') {
      setShowAirports(false);
      setShowRoutes(false);
      setShowDomainAnchors(true);
      setMapViewState({ longitude: 32, latitude: 30, zoom: 1.55, pitch: 0, bearing: 0 });
      setGlobeViewState({ longitude: 45, latitude: 30, zoom: 1.25, ...buildGlobeTransition() });
    } else if (nextPreset === 'all-airports') {
      setShowAirports(true);
      setShowRoutes(false);
      setShowDomainAnchors(true);
      setMapViewState({ longitude: 12, latitude: 20, zoom: 1.35, pitch: 0, bearing: 0 });
      setGlobeViewState({ longitude: 20, latitude: 20, zoom: 1.15, ...buildGlobeTransition() });
    } else {
      setShowAirports(true);
      setShowRoutes(true);
      setShowDomainAnchors(true);
      setMapViewState({ longitude: 118, latitude: 24, zoom: 1.95, pitch: 0, bearing: 0 });
      setGlobeViewState({ longitude: 132, latitude: 24, zoom: 1.85, ...buildGlobeTransition() });
    }
  }, [buildGlobeTransition]);

  const focusObjectByKey = useCallback((key: string) => {
    if (!key) return;
    const colon = key.indexOf(':');
    if (colon < 0) return;
    const kind = key.slice(0, colon);
    const id = key.slice(colon + 1);
    setSelectedCosmic(null);
    if (kind === 'global-city') {
      const targetRegion = id as GlobalRegionOrFallbackId;
      if (targetRegion in GLOBAL_CITY_UI_DESCRIPTORS) {
        switchGlobalRegion(targetRegion, { band: 'L-2' });
      }
      return;
    }
    if (kind === 'airport') {
      const a = airportsByIdent.get(id);
      if (!a) return;
      setSelected({ kind: 'airport', id: a.ident, data: a });
      setMapViewState((s) => ({ ...s, longitude: a.lon, latitude: a.lat, zoom: Math.max(s.zoom, 3.2) }));
      setGlobeViewState((s) => ({ longitude: a.lon, latitude: a.lat, zoom: Math.max(s.zoom, 1.85), ...buildGlobeTransition() }));
    } else if (kind === 'domain') {
      const d = domainAnchorsList.find((x) => x.domain_id === id);
      if (!d) return;
      setSelected({ kind: 'domain', id: d.domain_id, data: d });
      setMapViewState((s) => ({ ...s, longitude: d.lon, latitude: d.lat, zoom: Math.max(s.zoom, 2.6) }));
      setGlobeViewState((s) => ({ longitude: d.lon, latitude: d.lat, zoom: Math.max(s.zoom, 1.85), ...buildGlobeTransition() }));
    } else if (kind === 'route') {
      const r = routesList.find((x) => x.route_id === id);
      if (!r) return;
      setSelected({ kind: 'route', id: r.route_id, data: r });
      const dLon = normalizeLon(r.dest_lon - r.origin_lon);
      const midLon = normalizeLon(r.origin_lon + dLon / 2);
      const midLat = (r.origin_lat + r.dest_lat) / 2;
      setMapViewState((s) => ({ ...s, longitude: midLon, latitude: midLat }));
      setGlobeViewState((s) => ({ longitude: midLon, latitude: midLat, zoom: Math.max(s.zoom, 1.85), ...buildGlobeTransition() }));
    } else if (kind === 'domain-entity') {
      const ent = activeDomainShardsData?.entities.find((x) => x.id === id);
      if (!ent) return;
      setSelected({ kind: 'domain-entity', id: ent.id, data: ent });
      setGlobeViewState((s) => ({ longitude: ent.lon, latitude: ent.lat, zoom: Math.max(s.zoom, 1.85), ...buildGlobeTransition() }));
    } else if (kind === 'country') {
      const countryAirports = airportsList
        .filter((a) => a.iso === id)
        .sort((a, b) => b.route_degree - a.route_degree);
      const hub = countryAirports[0];
      if (!hub) return;
      const feature = countriesState.status === 'ready'
        ? countriesState.layer.geojson.features.find((f) => countryIsoFromProps(f.properties ?? {}) === id)
        : undefined;
      const props = feature?.properties ?? {};
      setSelected({
        kind: 'country',
        id,
        data: {
          iso: id,
          name: String(props.NAME_EN ?? props.NAME ?? props.ADMIN ?? hub.country_name),
          continent: String(props.CONTINENT ?? '—'),
          wikidataId: String(props.WIKIDATAID ?? '—'),
          popEst: typeof props.POP_EST === 'number' ? props.POP_EST : null,
          airportCount: airportCountByIso.get(id) ?? countryAirports.length,
          lon: hub.lon,
          lat: hub.lat,
        },
      });
      setMapViewState((s) => ({ ...s, longitude: hub.lon, latitude: hub.lat, zoom: Math.max(s.zoom, 2.8) }));
      setGlobeViewState((s) => ({ longitude: hub.lon, latitude: hub.lat, zoom: Math.max(s.zoom, 1.85), ...buildGlobeTransition() }));
    }
  }, [airportsByIdent, airportCountByIso, buildGlobeTransition, countriesState, airportsList, domainAnchorsList, routesList, switchGlobalRegion]);

  const radiusCenter = selectedCoords(selected) ?? { lat: 35.549678, lon: 139.786958 };
  const viewportBbox = useMemo(
    () => approxViewportBbox(activeViewState, canvasSize),
    [activeViewState, canvasSize],
  );

  const passesSpatialFilter = useCallback((lat: number, lon: number): boolean => {
    if (spatialFilter === 'viewport') return matchesWithinBoundingBox({ lat, lon }, viewportBbox);
    if (spatialFilter === 'radius') return matchesWithinDistanceOf({ lat, lon }, radiusCenter, 1500, 'KILOMETERS');
    return true;
  }, [spatialFilter, viewportBbox, radiusCenter]);

  const filteredAirports = useMemo(() => {
    if (!isEarthScale) return [];
    const base = preset === 'japan-corridors'
      ? airportsList.filter((a) => a.iso === 'JP' || a.route_degree > 0)
      : preset === 'all-airports'
        ? airportsList
        : airportsList.filter((a) => a.route_degree > 0 || a.airport_type === 'large_airport');
    return base.filter((a) => passesSpatialFilter(a.lat, a.lon));
  }, [isEarthScale, airportsList, preset, passesSpatialFilter]);

  const filteredRoutes = useMemo(() => {
    if (!isEarthScale) return [];
    const base = preset === 'japan-corridors'
      ? routesList.filter((r) => r.route_kind === 'domestic-jp' || r.route_kind === 'international-jp')
      : routesList;
    if (spatialFilter === 'all') return base;
    return base.filter((r) => (
      passesSpatialFilter(r.origin_lat, r.origin_lon)
      || passesSpatialFilter(r.dest_lat, r.dest_lon)
    ));
  }, [isEarthScale, routesList, preset, spatialFilter, passesSpatialFilter]);

  const filteredAnchors = useMemo(
    () => (isEarthScale ? domainAnchorsList.filter((d) => passesSpatialFilter(d.lat, d.lon)) : []),
    [isEarthScale, domainAnchorsList, passesSpatialFilter],
  );

  // Realtime telemetry & L0 domain shards active slices (strictly scale-gated).
  const activeRealtimeData = (activeScale === 'earth' && temporalLayer === 'realtime')
    || activeScale === 'earth-moon'
    || activeScale === 'solar-system'
    ? realtimeState.data
    : null;
  const activeDomainShardsData = activeScale === 'earth' && temporalLayer === 'domains'
    ? domainShardsState.data
    : null;
  const hojinShijoOverlay = useMemo(
    () => buildHojinShijoGlobeOverlay({
      activeScale: isEarthScale ? 'L0-earth-surface' : activeScale,
      showHojin: showHojinOverlay,
      showShijo: showShijoOverlay,
      projectionMode: projection,
      theme,
      selectedId: selected?.id ?? null,
    }),
    [isEarthScale, activeScale, showHojinOverlay, showShijoOverlay, projection, theme, selected],
  );
  const keshikiImageryOverlay = useMemo(
    () => buildKeshikiImageryOverlay({
      activeScale: isEarthScale && showKeshikiOverlay ? 'L0-earth-surface' : activeScale,
      bundle: isEarthScale && showKeshikiOverlay ? KESHIKI_L0_OVERLAY_BUNDLE : undefined,
      projectionMode: projection,
      theme,
      selectedObjectId: selected?.kind === 'keshiki-object' ? selected.data.objectId : null,
    }),
    [isEarthScale, showKeshikiOverlay, activeScale, projection, theme, selected],
  );
  const synthPopOverlay = useMemo(
    () => buildSyntheticPopulationGlobeOverlay({
      activeScale: isEarthScale ? 'L0-earth-surface' : activeScale,
      enabled: synthPopParams.enabled,
      indicatorId: synthPopParams.indicatorId,
      year: synthPopParams.year,
      geoTier: synthPopParams.geoTier,
      projectionMode: projection,
      theme,
    }),
    [isEarthScale, activeScale, synthPopParams, projection, theme],
  );

  const activeSpaceWeatherLine = useMemo<string | null>(() => {
    if (activeScale !== 'earth-moon' && activeScale !== 'solar-system') return null;
    const sw = activeRealtimeData?.spaceWeather;
    if (!sw) return realtimeState.status === 'loading' ? 'NOAA SWPC: loading…' : null;
    const kpTxt = sw.kpIndex !== null ? 'Kp ' + sw.kpIndex.toFixed(1) : 'Kp —';
    const windTxt = sw.solarWindSpeedKmS !== null ? Math.round(sw.solarWindSpeedKmS) + ' km/s' : '— km/s';
    const xrayTxt = sw.xrayClass ?? '—';
    const stnTxt = activeScale === 'earth-moon' && activeRealtimeData
      ? ' · ' + activeRealtimeData.orbitalStations.length + ' stn'
      : '';
    return 'SWPC ' + kpTxt + ' (' + sw.gScale + ') · ' + windTxt + ' · ' + xrayTxt + stnTxt;
  }, [activeScale, activeRealtimeData, realtimeState.status]);

  const eastAsiaGeoFeatures = useMemo(() => {
    if (countriesState.status !== 'ready') return null;
    const wanted = new Set(['JP', 'KR', 'KP', 'CN', 'TW', 'RU']);
    return countriesState.layer.geojson.features.filter((f) => {
      const iso = countryIsoFromProps((f.properties ?? {}) as Record<string, unknown>);
      return wanted.has(iso);
    }) as unknown as ReadonlyArray<Record<string, unknown>>;
  }, [countriesState]);

  const subEarthActiveBuildings = isSubEarthScale ? (seamlessTiles.lMinus2?.buildings ?? EMPTY_SUB_EARTH_BUILDINGS) : EMPTY_SUB_EARTH_BUILDINGS;
  const subEarthActiveStreetObjects = isSubEarthScale ? (seamlessTiles.lMinus3?.objects ?? EMPTY_SUB_EARTH_STREETS) : EMPTY_SUB_EARTH_STREETS;

  const subEarthVertexResult = useMemo(() => {
    if (!isSubEarthScale || !vertexOpen) return null;
    const defaultScenario: SubEarthVertexScenarioId = activeRegionId === 'jp-tokyo-marunouchi'
      ? (activeBimPack ? 'building-flood-substation-bi' : 'compound-rain-event-roadwork')
      : 'carbon-mandate-ll97-epbd';
    return evaluateSubEarthVertexWhatIf({
      scenarioId: subEarthVertexScenario ?? defaultScenario,
      graph: subEarthGraphState.graph,
      buildings: subEarthActiveBuildings,
      streetObjects: subEarthActiveStreetObjects,
      dynamicSnapshot,
      buildingBimPack: activeBimPack,
      globalBuildingRecord: activeGlobalBuilding,
      activeRegionId,
    });
  }, [isSubEarthScale, vertexOpen, subEarthVertexScenario, subEarthGraphState.graph, subEarthActiveBuildings, subEarthActiveStreetObjects, dynamicSnapshot, activeBimPack, activeGlobalBuilding, activeRegionId]);

  const unifiedSubEarthGraph = useMemo(
    () => mergeSubEarthSemanticGraphs(subEarthGraphState.graph, dynamicSnapshot?.graph ?? null),
    [subEarthGraphState.graph, dynamicSnapshot],
  );

  const subEarthTraversal = useMemo(() => {
    if (!isSubEarthScale || !focusedSubEarthRid) return null;
    if (unifiedSubEarthGraph.nodes.length === 0) return null;
    const direct = traverseUnifiedSubEarthOntology(unifiedSubEarthGraph, focusedSubEarthRid, 7);
    if (direct) return direct;
    const streetMatch = subEarthActiveStreetObjects.find((o) => o.rid === focusedSubEarthRid);
    if (streetMatch?.semanticNodeRid) {
      return traverseUnifiedSubEarthOntology(unifiedSubEarthGraph, streetMatch.semanticNodeRid, 7);
    }
    if (streetMatch?.siteRid) {
      return traverseUnifiedSubEarthOntology(unifiedSubEarthGraph, streetMatch.siteRid, 7);
    }
    if (streetMatch?.roadRid) {
      return traverseUnifiedSubEarthOntology(unifiedSubEarthGraph, streetMatch.roadRid, 7);
    }
    const bldgMatch = subEarthActiveBuildings.find((b) => b.rid === focusedSubEarthRid);
    if (bldgMatch?.streetFrontageRoadRid) {
      return traverseUnifiedSubEarthOntology(unifiedSubEarthGraph, bldgMatch.streetFrontageRoadRid, 7);
    }
    return null;
  }, [isSubEarthScale, focusedSubEarthRid, unifiedSubEarthGraph, subEarthActiveStreetObjects, subEarthActiveBuildings]);

  const activeCosmicScenarioId: CosmicVertexScenarioId = cosmicVertexScenario
    ?? (temporalLayer === 'domains'
      ? 'corridor-reroute'
      : activeScale === 'earth-moon' || activeScale === 'solar-system'
        ? 'geomagnetic-storm-g4'
        : 'seismic-hub-stress');

  const cosmicVertexResult = useMemo(() => {
    if (isSubEarthScale || activeScale === 'milky-way' || activeScale === 'cosmos') return null;
    return evaluateCosmicVertexWhatIf({
      scenarioId: activeCosmicScenarioId,
      seismicEvents: activeRealtimeData?.seismicEvents ?? [],
      orbitalStations: activeRealtimeData?.orbitalStations ?? [],
      spaceWeather: activeRealtimeData?.spaceWeather ?? null,
      domainEntities: activeDomainShardsData?.entities ?? [],
      domainLinks: activeDomainShardsData?.links ?? [],
      radiusKm: seismicRadiusKm,
      selectedEntityId: selected?.kind === 'domain-entity' ? selected.id : null,
    });
  }, [
    isSubEarthScale,
    activeScale,
    activeCosmicScenarioId,
    activeRealtimeData,
    livingClockMs,
    livingDelta.ripples,
    livingPulseEnabled,
    reducedMotion,
    showBotArcs,
    activeBotArcs,
    botEntriesById,
    selectedBotEntryId,
    selectedBotEntry,
    activeDomainShardsData,
    seismicRadiusKm,
    selected,
  ]);

  // Smoothly focus the 3D Globe once when a Vertex scenario activates so its cascade arcs are centered.
  useEffect(() => {
    if (!isEarthScale || !vertexOpen || vertexTab !== 'cosmic' || !cosmicVertexResult) return;
    if (cosmicVertexResult.scenarioId === 'seismic-hub-stress' && temporalLayer === 'realtime' && !activeRealtimeData) {
      return; // wait for live USGS epicenter before centering
    }
    const key = cosmicVertexResult.scenarioId + ':' + cosmicVertexResult.epicenter.id;
    if (vertexCenteredKeyRef.current === key) return;
    vertexCenteredKeyRef.current = key;
    const targetLon = cosmicVertexResult.epicenter.lon;
    const targetLat = cosmicVertexResult.epicenter.lat;
    const targetZoom = cosmicVertexResult.scenarioId === 'geomagnetic-storm-g4' ? 1.45 : 1.75;
    setGlobeViewState((s) => ({
      ...s,
      longitude: targetLon,
      latitude: Math.max(-55, Math.min(62, targetLat)),
      zoom: targetZoom,
    }));
  }, [isEarthScale, vertexOpen, vertexTab, cosmicVertexResult, temporalLayer, activeRealtimeData]);

  // Expose live read-only telemetry probe + deterministic continuous-zoom proof hook for CDP verification.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const activeTemporalCount = isEarthScale
      ? temporalLayer === 'lineage'
        ? (lineageState?.activeThinkers.length ?? 0)
        : temporalLayer === 'forecast'
          ? (forecastState?.items.length ?? 0)
          : temporalLayer === 'geotime'
            ? (geotimeTracks?.length ?? 0)
            : temporalLayer === 'realtime'
              ? (activeRealtimeData?.objectCount ?? 0)
              : temporalLayer === 'domains'
                ? (activeDomainShardsData?.entityCount ?? 0)
                : (filteredAirports.length + filteredAnchors.length)
      : 0;
    const totalTemporalCount = isEarthScale
      ? temporalLayer === 'lineage'
        ? (lineageState?.totalThinkers ?? 0)
        : temporalLayer === 'forecast'
          ? (forecastState?.items.length ?? 0)
          : temporalLayer === 'geotime'
            ? (geotimeTracks?.length ?? 0)
            : temporalLayer === 'realtime'
              ? (activeRealtimeData?.objectCount ?? 0)
              : temporalLayer === 'domains'
                ? (activeDomainShardsData?.entityCount ?? 0)
                : (airportsList.length + domainAnchorsList.length)
      : 0;
    const loadedFlagshipIds = [...globalLoadedRegionIdsRef.current];
    const activeGlobalWeather = isSubEarthScale
      ? (activeRegionId === 'jp-tokyo-marunouchi'
        ? (dynamicSnapshot?.freshness ?? null)
        : (globalWeatherByRegion[activeRegionId]?.freshness ?? null))
      : null;
    const probePayload = {
      activeScale,
      activeScaleBand,
      activeRegionId: isSubEarthScale ? activeRegionId : null,
      activeJurisdiction: isSubEarthScale ? GLOBAL_CITY_UI_DESCRIPTORS[activeRegionId].jurisdiction : null,
      globalLoadedRegionIds: loadedFlagshipIds,
      globalInactiveRegionsSkipped: Math.max(0, GLOBAL_FLAGSHIP_REGIONS.length - loadedFlagshipIds.length),
      globalWeatherFreshness: activeGlobalWeather,
      global195BridgeLoaded: global195Bridge !== null,
      activePitch: isSubEarthScale ? Math.round(subEarthCamTelemetry.pitch * 10) / 10 : 0,
      buildingElevationScale: isSubEarthScale ? subEarthCamTelemetry.buildingElevationScale : 0,
      persistentMapViewMounts: persistentMapViewMountsRef.current,
      fetchedTileBands: [...fetchedSeamlessTileBandsRef.current],
      dynamicSnapshotFetched: dynamicSnapshotFetchedRef.current,
      dynamicSnapshotFreshness: dynamicSnapshot?.freshness ?? null,
      subEarthFetchCount: subEarthFetchCountRef.current,
      temporalLayer,
      epochMs: evalEpochMs,
      autoZoom,
      zoomTransitionLabel,
      basemapFetched: basemapFetchedRef.current,
      basemapStatus: countriesState.status,
      basemapSha256Verified: countriesState.status === 'ready',
      catalogStatus: cosmicCatalogState.status,
      catalogSha256Verified: cosmicCatalogState.status === 'ready',
      activeCatalogId: cosmicCatalogState.status === 'ready' ? cosmicCatalogState.catalog.id : null,
      activeCatalogCid: cosmicCatalogState.status === 'ready' ? cosmicCatalogState.catalog.cid : null,
      activeCatalogFeatureCount: cosmicCatalogState.status === 'ready' ? cosmicCatalogState.catalog.featureCount : 0,
      fetchedCosmicCatalogUrls: [...fetchedCosmicUrlsRef.current],
      skippedCatalogCount:
        activeScale === 'solar-system' || activeScale === 'milky-way' || activeScale === 'cosmos' ? 2 : 3,
      realtimeFetched: fetchedRealtimeUrlsRef.current.size > 0,
      realtimeStatus: activeRealtimeData ? realtimeState.status : 'idle',
      realtimeUrls: [...fetchedRealtimeUrlsRef.current],
      realtimeFreshness: activeRealtimeData?.freshness ?? null,
      realtimeObservedAt: activeRealtimeData?.observedAt ?? null,
      realtimeLiveObservedAt: activeRealtimeData?.liveObservedAt ?? null,
      realtimeLiveFeedCount: activeRealtimeData?.liveFeedCount ?? 0,
      realtimeFallbackFeedCount: activeRealtimeData?.fallbackFeedCount ?? 0,
      realtimeHead: livingDelta.head,
      realtimeDeltaAdded: livingDelta.added,
      realtimeDeltaUpdated: livingDelta.updated,
      livingPulseEnabled,
      livingReducedMotion: reducedMotion,
      livingNowLocked: nowLocked,
      livingBotHookEnabled: Boolean(effectiveBotStreamHook.enabled),
      livingBotArcsVisible: showBotArcs && activeBotArcs.length > 0,
      livingBotArcCount: activeBotArcs.length,
      livingActivityFetched: fetchedActivityUrlsRef.current.size > 0,
      livingActivityStatus: activityLedgerState.status,
      livingActivityHttpStatus: activityLedgerState.lastHttpStatus,
      livingActivityEtag: activityLedgerState.etag,
      livingActivityEntryCount: activityLedgerState.data?.entries.length ?? 0,
      livingSelectedBotEntryId: selectedBotEntryId,
      livingLatentHookEnabled: Boolean(livingExtensions.latentForecast?.enabled),
      realtimeObjectCount: activeRealtimeData?.objectCount ?? 0,
      realtimeLinkCount: activeRealtimeData?.linkCount ?? 0,
      realtimeSourceStatuses: activeRealtimeData?.sources ?? [],
      domainShardsFetched: fetchedDomainShardUrlsRef.current.size,
      domainShardsStatus: activeDomainShardsData ? domainShardsState.status : 'idle',
      domainShardUrls: [...fetchedDomainShardUrlsRef.current],
      verifiedDomainShardIds: activeDomainShardsData?.verifiedShardIds ?? [],
      domainShardsSha256Verified: activeDomainShardsData?.allTwoPinVerified ?? false,
      domainEntityCount: activeDomainShardsData?.entityCount ?? 0,
      domainLinkCount: activeDomainShardsData?.linkCount ?? 0,
      subEarthTilesFetched: fetchedSubEarthTileUrlsRef.current.size,
      subEarthTileUrls: [...fetchedSubEarthTileUrlsRef.current],
      verifiedSubEarthTileIds: isSubEarthScale ? (subEarthGeoState.data?.verifiedTileIds ?? []) : [],
      subEarthSha256Verified: isSubEarthScale && subEarthGeoState.status === 'ready' && Boolean(subEarthGeoState.data?.allTwoPinVerified),
      subEarthStatus: isSubEarthScale ? subEarthGeoState.status : 'idle',
      semanticGraphFetched: semanticGraphFetchedRef.current,
      semanticGraphStatus: subEarthGraphState.status,
      semanticGraphSha256Verified: subEarthGraphState.status === 'ready',
      semanticGraphCid: subEarthGraphState.tileCid,
      activeSubEarthFeatureCount: isSubEarthScale ? (subEarthGeoState.data?.activeFeatureCount ?? 0) : 0,
      piiGateBadgeStatus: isSubEarthScale ? (subEarthGeoState.data?.piiGateBadgeStatus ?? null) : null,
      subEarthSqlRowCount,
      focusedSubEarthRid,
      subEarthTraversalDomains: subEarthTraversal?.domainsReached ?? [],
      subEarthVertexScenarioId: isSubEarthScale && vertexOpen ? (subEarthVertexScenario ?? 'roadwork-art77') : null,
      bimIndexFetched: bimIndexFetchedRef.current,
      bimLoadedBuildingIds: [...bimLoadedBuildingIdsRef.current],
      bimFetchedBuildingIds: [...bimLoadedBuildingIdsRef.current],
      bimFetchCount: bimFetchCountRef.current,
      selectedBimBuildingId,
      activeStoreyFilter: bimStoreyFilter,
      bimShowMep,
      bimElementCount: (activeGlobalBuilding?.bimElements.length ?? activeBimPack?.bimElements.length) ?? 0,
      bimMepCount: (activeGlobalBuilding?.equipmentAssets.length ?? activeBimPack?.equipmentAssets.length) ?? 0,
      bimE2eeSlotCount: activeGlobalBuilding
        ? activeGlobalBuilding.contracts.filter((c) => c.visibilityTier === 'private-e2ee').length
        : activeBimPack
          ? activeBimPack.contracts.filter((c) => c.visibilityTier === 'private-e2ee').length
          : 0,
      bimServerSqlCalls: 0,
      vertexOpen,
      vertexScenarioId: isSubEarthScale && vertexOpen
        ? (subEarthVertexScenario ?? 'roadwork-art77')
        : vertexOpen && vertexTab === 'cosmic'
          ? activeCosmicScenarioId
          : null,
      vertexProposalOnly: isSubEarthScale
        ? (subEarthVertexResult?.proposalOnly ?? true)
        : (cosmicVertexResult?.proposalOnly ?? true),
      serverSqlCalls: 0,
      externalHosts: [],
      activeTemporalCount,
      totalTemporalCount,
      observedCount: forecastState?.observedCount ?? 0,
      hypothesisCount: forecastState?.hypothesisCount ?? 0,
    };
    const w = window as unknown as Record<string, unknown>;
    w.__YATAVERSE_COSMIC_PROBE__ = probePayload;
    w.__YATAVERSE_CDP_PROOF__ = probePayload;
    w.__yataverseCosmicProof = {
      getState: () => probePayload,
      simulateZoomSpanKm: (spanKm: number) => {
        const res = resolveContinuousZoomScale({
          currentScale: activeScale,
          viewSpanKm: spanKm,
        });
        if (autoZoom && res.changed && res.direction !== 'hold') {
          switchScale(res.nextScale, { viaZoom: true, direction: res.direction, reason: res.reason });
        }
        return res;
      },
      simulateSeamlessSpanKm: (spanKm: number) => {
        const res = resolveSeamlessZoomScale({
          currentBand: activeScaleBand,
          viewSpanKm: spanKm,
        });
        if (autoZoom && res.changed && res.direction !== 'hold') {
          switchScaleBand(res.nextBand, { viaZoom: true, direction: res.direction, reason: res.reason });
        }
        return res;
      },
      setAutoZoom: (enabled: boolean) => setAutoZoom(Boolean(enabled)),
      setScale: (s: UnifiedScaleId) => switchScale(s),
      setScaleBand: (b: SeamlessScaleBandId) => switchScaleBand(b),
      setOverlayToggle: (key: keyof DynamicOverlayToggles, value: boolean) => {
        setDynamicOverlays((prev) => ({ ...prev, [key]: Boolean(value) }));
      },
      openSqlDrawer: (open: boolean, presetSql?: string) => {
        setSqlOpen(Boolean(open));
        if (presetSql) {
          setSqlText(presetSql);
          const w = ensureSqlWorker();
          if (w && (activeBimPack || activeGlobalBuilding)) {
            w.postMessage({
              type: 'update-building-bim-datasets',
              buildingBimPack: activeBimPack ?? null,
              globalBuildingRecord: activeGlobalBuilding ?? null,
            });
          }
          void runClientSqlAsync(presetSql);
        }
      },
      selectRegion: (rId: GlobalRegionOrFallbackId, opts?: { band?: SeamlessScaleBandId; buildingId?: GlobalBuildingId | null }) =>
        switchGlobalRegion(rId, opts),
      selectGlobalBuilding: (rId: GlobalRegionOrFallbackId, bId: GlobalBuildingId | null, band: SeamlessScaleBandId = 'L-2.5') =>
        switchGlobalRegion(rId, { band, buildingId: bId }),
      selectFallbackCountry: (iso2: string) => setFallbackCountryIso2(iso2.toUpperCase()),
      selectBimBuilding: (id: GlobalBuildingId | null) => handleSelectBimBuilding(id),
      setBimStoreyFilter: (f: BimStoreyFilterId) => setBimStoreyFilter(f),
      setBimShowMep: (show: boolean) => setBimShowMep(Boolean(show)),
      setBimDrawerTab: (tab: BuildingBimDrawerTabId) => setBimDrawerTab(tab),
      openBuildingVertex: (scn: SubEarthVertexScenarioId) => {
        setSubEarthVertexScenario(scn);
        setVertexOpen(true);
      },
      setTemporalLayer: (l: TemporalLayerId) => switchTemporalLayer(l),
      setDomainFilter: (f: L0DomainFilterId) => setDomainFilter(f),
      focusSubEarthRid: (rid: string) => handleSelectSubEarthObject(rid),
      openSubEarthVertex: (scn: SubEarthVertexScenarioId) => {
        setSubEarthVertexScenario(scn);
        setVertexOpen(true);
        void ensureTokyoSemanticGraph();
      },
      openVertexScenario: (scn: CosmicVertexScenarioId) => {
        setCosmicVertexScenario(scn);
        setVertexTab('cosmic');
        setVertexOpen(true);
      },
      runSql: (sql: string) => runClientSqlAsync(sql),
    };
  }, [
    activeScale,
    activeScaleBand,
    subEarthCamTelemetry,
    dynamicSnapshot,
    switchScaleBand,
    temporalLayer,
    evalEpochMs,
    autoZoom,
    zoomTransitionLabel,
    isEarthScale,
    isSubEarthScale,
    countriesState.status,
    cosmicCatalogState,
    realtimeState.status,
    domainShardsState.status,
    activeRealtimeData,
    livingClockMs,
    livingDelta.ripples,
    livingPulseEnabled,
    reducedMotion,
    showBotArcs,
    activeBotArcs,
    botEntriesById,
    selectedBotEntryId,
    selectedBotEntry,
    activeDomainShardsData,
    subEarthGeoState,
    subEarthGraphState,
    subEarthSqlRowCount,
    focusedSubEarthRid,
    subEarthTraversal,
    subEarthVertexScenario,
    subEarthVertexResult,
    lineageState,
    forecastState,
    geotimeTracks,
    filteredAirports.length,
    filteredAnchors.length,
    airportsList.length,
    domainAnchorsList.length,
    vertexOpen,
    vertexTab,
    activeCosmicScenarioId,
    cosmicVertexResult,
    switchScale,
    switchTemporalLayer,
    handleSelectSubEarthObject,
    handleSelectBimBuilding,
    ensureSqlWorker,
    ensureTokyoSemanticGraph,
    runClientSqlAsync,
    selectedBimBuildingId,
    activeBimPack,
    activeGlobalBuilding,
    activeRegionId,
    globalWeatherByRegion,
    global195Bridge,
    switchGlobalRegion,
    bimStoreyFilter,
    bimShowMep,
  ]);

  const scenario = useMemo(() => {
    if (!isEarthScale) return null;
    const anchorKind =
      selected && (selected.kind === 'airport' || selected.kind === 'domain' || selected.kind === 'route' || selected.kind === 'country')
        ? selected.kind
        : 'airport';
    const anchorId =
      selected && (selected.kind === 'airport' || selected.kind === 'domain' || selected.kind === 'route' || selected.kind === 'country')
        ? selected.id
        : 'RJTT';
    return evaluateVertexScenario({
      anchorKind,
      anchorId,
      toggles: vertexToggles,
      airports: airportsList,
      routes: routesList,
      domainAnchors: domainAnchorsList,
    });
  }, [isEarthScale, selected, vertexToggles, airportsList, routesList, domainAnchorsList]);

  const impactedRouteSet = useMemo(() => new Set(scenario?.impactedRouteIds ?? []), [scenario]);
  const impactedAirportSet = useMemo(() => new Set(scenario?.impactedAirportIdents ?? []), [scenario]);

  const toggleVertexFlag = useCallback((flag: VertexToggleId) => {
    setVertexToggles((prev) => (prev.includes(flag) ? prev.filter((x) => x !== flag) : [...prev, flag]));
  }, []);

  // Curated zoom-aware non-overlapping labels (avoids piling labels in Tokyo).
  const mapLabels = useMemo(() => {
    if (!isEarthScale) return [];
    const zoom = activeViewState.zoom;
    const minSpacingDeg = zoom >= 5 ? 1.0 : zoom >= 3.5 ? 3.5 : zoom >= 2.2 ? 9.5 : 16;
    const placed: Array<{ lon: number; lat: number }> = [];
    const items: Array<{ id: string; text: string; lon: number; lat: number; kind: 'hub' | 'domain' | 'selected' | 'celestial' }> = [];
    const tryPlace = (id: string, text: string, lon: number, lat: number, kind: 'hub' | 'domain' | 'selected' | 'celestial', force = false) => {
      if (!force && placed.some((p) => Math.abs(p.lon - lon) < minSpacingDeg && Math.abs(p.lat - lat) < minSpacingDeg * 0.6)) {
        return;
      }
      placed.push({ lon, lat });
      items.push({ id, text, lon, lat, kind });
    };

    if (showDayNight && temporalLayer !== 'realtime' && temporalLayer !== 'domains' && cosmicFrame.data.kind === 'earth') {
      tryPlace('cel:sun', '☉ Sun', cosmicFrame.data.subsolar.lon, cosmicFrame.data.subsolar.lat, 'celestial', true);
      tryPlace('cel:moon', '☾ ' + cosmicFrame.data.sublunar.phaseLabel, cosmicFrame.data.sublunar.lon, cosmicFrame.data.sublunar.lat, 'celestial', true);
    }

    if (
      selected
      && selected.kind !== 'route'
      && selected.kind !== 'lineage'
      && selected.kind !== 'forecast'
      && selected.kind !== 'geotime'
      && selected.kind !== 'seismic'
      && selected.kind !== 'eonet'
      && selected.kind !== 'station'
      && selected.kind !== 'domain-entity'
      && selected.kind !== 'hojin-point'
      && selected.kind !== 'synthpop-country'
      && selected.kind !== 'shijo-venue'
      && selected.kind !== 'shijo-country'
      && selected.kind !== 'keshiki-object'
    ) {
      const label = selected.kind === 'airport'
        ? (selected.data.iata ?? selected.data.ident)
        : selected.kind === 'domain'
          ? selected.data.domain_id
          : selected.data.iso;
      tryPlace('sel:' + selected.id, label, selected.data.lon, selected.data.lat, 'selected', true);
    }

    if (temporalLayer === 'aviation' && showAirports) {
      for (const a of filteredAirports) {
        if (!PRIORITY_HUB_IDENTS.has(a.ident)) continue;
        tryPlace('ap:' + a.ident, a.iata ?? a.ident, a.lon, a.lat, 'hub');
      }
    }
    if (temporalLayer === 'aviation' && showDomainAnchors) {
      for (const d of filteredAnchors) {
        tryPlace('dm:' + d.domain_id, d.domain_id, d.lon, d.lat, 'domain');
      }
    }
    return items;
  }, [isEarthScale, temporalLayer, activeViewState.zoom, showDayNight, cosmicFrame, filteredAirports, filteredAnchors, selected, showAirports, showDomainAnchors]);

  const deckLayers = useMemo(() => {
    if (!isEarthScale || !DeckGLComponent || !layersModule) return [];
    const L = layersModule;
    const SolidPolygonLayer = L.SolidPolygonLayer;
    const PathLayer = L.PathLayer;
    const GeoJsonLayer = L.GeoJsonLayer;
    const PolygonLayer = L.PolygonLayer;
    const ArcLayer = L.ArcLayer;
    const ScatterplotLayer = L.ScatterplotLayer;
    const TextLayer = L.TextLayer;
    const built: unknown[] = [];

    // 1. Ocean sphere tiles in 3D Globe view so continents sit cleanly on a visible globe.
    if (projection === 'globe' && SolidPolygonLayer) {
      built.push(new SolidPolygonLayer({
        id: 'earth-globe-ocean',
        data: GLOBE_OCEAN_TILES,
        getPolygon: (d: { polygon: [number, number][] }) => d.polygon,
        getFillColor: isNight ? [13, 21, 38, 255] : [224, 221, 210, 255],
        pickable: false,
        updateTriggers: { getFillColor: [isNight] },
      }));
    }

    // 2. 30° Graticule
    if (showGraticule && PathLayer) {
      built.push(new PathLayer({
        id: 'earth-graticule',
        data: GRATICULE_PATHS,
        getPath: (d: { path: [number, number][] }) => d.path,
        getColor: isNight ? [42, 52, 74, 150] : [214, 208, 194, 190],
        getWidth: 1,
        widthUnits: 'pixels',
        pickable: false,
      }));
    }

    // 3. Self-hosted Natural Earth 1:50m Admin 0 Countries (/ipfs two-pin verified)
    if (showCountries && countriesState.status === 'ready' && GeoJsonLayer) {
      built.push(new GeoJsonLayer({
        id: 'earth-ne-50m-countries',
        data: countriesState.layer.geojson,
        filled: true,
        stroked: true,
        pickable: true,
        autoHighlight: true,
        highlightColor: isNight ? [54, 72, 108, 220] : [214, 204, 186, 220],
        getFillColor: isNight ? [26, 34, 50, 255] : projection === 'globe' ? [246, 243, 236, 255] : [234, 228, 216, 255],
        getLineColor: isNight ? [68, 82, 110, 240] : projection === 'globe' ? [150, 143, 130, 245] : [173, 165, 150, 235],
        lineWidthUnits: 'pixels',
        getLineWidth: 0.9,
        lineWidthMinPixels: 0.7,
        onClick: (info: { object?: { properties?: Record<string, unknown> }; coordinate?: [number, number] }) => {
          const props = info.object?.properties;
          if (!props) return;
          const iso = countryIsoFromProps(props);
          const name = String(props.NAME_EN ?? props.NAME ?? props.ADMIN ?? iso);
          const coord = info.coordinate ?? [Number(props.LABEL_X ?? 0), Number(props.LABEL_Y ?? 0)];
          setSelected({
            kind: 'country',
            id: iso,
            data: {
              iso,
              name,
              continent: String(props.CONTINENT ?? '—'),
              wikidataId: String(props.WIKIDATAID ?? '—'),
              popEst: typeof props.POP_EST === 'number' ? props.POP_EST : null,
              airportCount: airportCountByIso.get(iso) ?? 0,
              lon: Number.isFinite(coord[0]) ? coord[0]! : 0,
              lat: Number.isFinite(coord[1]) ? coord[1]! : 0,
            },
          });
        },
        updateTriggers: { getFillColor: [isNight, projection], getLineColor: [isNight, projection] },
      }));
    }

    // 4. Optional on-demand Natural Earth 1:10m Roads (/ipfs two-pin verified)
    if (showRoads && roadsState.status === 'ready' && GeoJsonLayer) {
      built.push(new GeoJsonLayer({
        id: 'earth-ne-10m-roads',
        data: roadsState.layer.geojson,
        filled: false,
        stroked: true,
        pickable: false,
        getLineColor: isNight ? [120, 130, 154, 110] : [156, 146, 130, 130],
        lineWidthUnits: 'pixels',
        getLineWidth: 0.7,
      }));
    }

    // 4b. Archival Day/Night Terminator wash + hairline + Sun/Moon subpoints (60s quantized cache)
    if (showDayNight && cosmicFrame.data.kind === 'earth') {
      const earthData = cosmicFrame.data;
      if (projection === 'globe' && SolidPolygonLayer) {
        built.push(new SolidPolygonLayer({
          id: 'earth-night-terminator-patches',
          data: earthData.nightHemispherePatches,
          getPolygon: (d: { polygon: ReadonlyArray<[number, number]> }) =>
            d.polygon.map(([lon, lat]) => [lon, lat, 85_000]),
          getFillColor: isNight ? [4, 7, 16, 138] : [32, 42, 72, 62],
          parameters: { depthWriteEnabled: false },
          pickable: false,
          updateTriggers: { getFillColor: [isNight] },
        }));
      } else if (projection === '2d' && PolygonLayer) {
        built.push(new PolygonLayer({
          id: 'earth-night-terminator-2d',
          data: [{ polygon: earthData.nightHemispherePolygon.geometry.coordinates[0] }],
          getPolygon: (d: { polygon: ReadonlyArray<[number, number]> }) => d.polygon,
          filled: true,
          stroked: false,
          getFillColor: isNight ? [4, 7, 16, 128] : [32, 42, 72, 56],
          pickable: false,
          updateTriggers: { getFillColor: [isNight] },
        }));
      }
      if (PathLayer) {
        built.push(new PathLayer({
          id: 'earth-terminator-line',
          data: [{
            path: projection === 'globe'
              ? earthData.terminatorLine.map(([lon, lat]) => [lon, lat, 92_000])
              : earthData.terminatorLine,
          }],
          getPath: (d: { path: ReadonlyArray<number[]> }) => d.path,
          getColor: isNight ? [148, 163, 184, 175] : [64, 76, 102, 135],
          getWidth: 1.35,
          widthUnits: 'pixels',
          pickable: false,
        }));
      }
      if (ScatterplotLayer) {
        const subpoints = [
          {
            id: 'subsolar',
            lon: earthData.subsolar.lon,
            lat: earthData.subsolar.lat,
            color: isNight ? [253, 224, 71, 245] : [217, 119, 6, 245],
            halo: isNight ? [251, 191, 36, 70] : [217, 119, 6, 55],
          },
          {
            id: 'sublunar',
            lon: earthData.sublunar.lon,
            lat: earthData.sublunar.lat,
            color: isNight ? [226, 232, 240, 240] : [71, 85, 105, 235],
            halo: isNight ? [203, 213, 225, 58] : [71, 85, 105, 42],
          },
        ];
        built.push(new ScatterplotLayer({
          id: 'earth-subpoints-halo',
          data: subpoints,
          getPosition: (p: { lon: number; lat: number }) =>
            projection === 'globe' ? [p.lon, p.lat, 35_000] : [p.lon, p.lat],
          radiusUnits: 'pixels',
          getRadius: 14,
          getFillColor: (p: { halo: [number, number, number, number] }) => p.halo,
          pickable: false,
        }));
        built.push(new ScatterplotLayer({
          id: 'earth-subpoints',
          data: subpoints,
          getPosition: (p: { lon: number; lat: number }) =>
            projection === 'globe' ? [p.lon, p.lat, 35_000] : [p.lon, p.lat],
          radiusUnits: 'pixels',
          getRadius: 6.5,
          getFillColor: (p: { color: [number, number, number, number] }) => p.color,
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: 1.5,
          getLineColor: isNight ? [11, 14, 22, 235] : [247, 245, 240, 245],
          pickable: true,
          onClick: (info: { object?: { id: string } }) => {
            if (!info.object) return;
            const isSun = info.object.id === 'subsolar';
            setSelected(null);
            setSelectedCosmic({
              id: info.object.id,
              name: isSun ? 'Subsolar Point (☉ Sun)' : `Sublunar Point (☾ ${earthData.sublunar.phaseLabel})`,
              objectType: isSun ? 'SubsolarPoint' : 'SublunarPoint',
              rid: `ri.ontology.yataverse.cosmic.earth.${info.object.id}`,
              frameId: 'ITRF-WGS84',
              scale: 'earth',
              epistemicStatus: 'analytical-kepler',
              coordinatesLabel: isSun
                ? `${earthData.subsolar.lat.toFixed(2)}°, ${earthData.subsolar.lon.toFixed(2)}°`
                : `${earthData.sublunar.lat.toFixed(2)}°, ${earthData.sublunar.lon.toFixed(2)}°`,
              metrics: isSun
                ? [
                    ['Declination', `${earthData.subsolar.declinationDeg.toFixed(2)}°`],
                    ['Right Ascension', `${earthData.subsolar.rightAscensionDeg.toFixed(2)}°`],
                    ['GMST', `${earthData.gmstDeg.toFixed(2)}°`],
                    ['Terminator Bucket', `${earthData.terminatorBucket} (60s quantized)`],
                  ]
                : [
                    ['Lunar Distance', `${Math.round(earthData.sublunar.distanceKm).toLocaleString('en-US')} km`],
                    ['Phase', `${earthData.sublunar.phaseLabel} (${earthData.sublunar.illuminationPct.toFixed(1)}%)`],
                    ['Lunar Age', `${earthData.sublunar.lunarAgeDays.toFixed(2)} d`],
                    ['Tidal Index', `${earthData.sublunar.tidalAlignmentIndex.toFixed(3)} (1=spring)`],
                  ],
              note: isSun
                ? 'Analytical NOAA solar zenith subpoint driving the 60s quantized terminator.'
                : 'Analytical ELP2000 lunar subpoint and spring/neap tidal alignment index.',
              provenance: 'ontology/cosmic-frame/cosmic-ephemeris.mts (analytical-kepler)',
              childScale: null,
              parentScale: 'earth-moon',
            });
          },
        }));
      }
    }

    // 5. Palantir withinDistanceOf 1500 km geodesic radius ring
    if (spatialFilter === 'radius' && PolygonLayer) {
      const ring = buildGeodesicCirclePolygon(radiusCenter, 1_500_000, 64);
      if (ring.length > 0) {
        built.push(new PolygonLayer({
          id: 'earth-radius-ring',
          data: [{ polygon: ring }],
          getPolygon: (d: { polygon: [number, number][] }) => d.polygon,
          filled: true,
          stroked: true,
          getFillColor: isNight ? [249, 115, 22, 26] : [185, 56, 21, 20],
          getLineColor: isNight ? [249, 115, 22, 210] : [185, 56, 21, 210],
          lineWidthUnits: 'pixels',
          getLineWidth: 1.5,
          pickable: false,
        }));
      }
    }

    // 6. Aviation Corridors (only in aviation temporal layer)
    if (temporalLayer === 'aviation' && showRoutes && ArcLayer) {
      built.push(new ArcLayer({
        id: 'earth-routes-arcs',
        data: filteredRoutes,
        greatCircle: true,
        numSegments: 48,
        getHeight: projection === 'globe' ? 0.25 : 0.35,
        getSourcePosition: (r: GeoRouteRow) => [r.origin_lon, r.origin_lat],
        getTargetPosition: (r: GeoRouteRow) => [r.dest_lon, r.dest_lat],
        getSourceColor: (r: GeoRouteRow) => {
          if (impactedRouteSet.has(r.route_id)) return isNight ? [251, 146, 60, 245] : [185, 56, 21, 235];
          if (selected?.kind === 'route' && selected.id === r.route_id) return [185, 56, 21, 245];
          return isNight ? [96, 165, 250, 95] : [29, 78, 216, 115];
        },
        getTargetColor: (r: GeoRouteRow) => {
          if (impactedRouteSet.has(r.route_id)) return isNight ? [245, 158, 11, 245] : [217, 119, 6, 235];
          if (selected?.kind === 'route' && selected.id === r.route_id) return [185, 56, 21, 245];
          return isNight ? [45, 212, 191, 95] : [15, 118, 110, 120];
        },
        getWidth: (r: GeoRouteRow) => {
          if (impactedRouteSet.has(r.route_id)) return 2.8;
          if (selected?.kind === 'route' && selected.id === r.route_id) return 3.2;
          return r.carrier_count >= 3 ? 1.55 : 0.95;
        },
        widthUnits: 'pixels',
        pickable: true,
        onClick: (info: { object?: GeoRouteRow }) => {
          if (info.object) setSelected({ kind: 'route', id: info.object.route_id, data: info.object });
        },
        updateTriggers: {
          getSourceColor: [isNight, impactedRouteSet, selected?.id],
          getTargetColor: [isNight, impactedRouteSet, selected?.id],
          getWidth: [impactedRouteSet, selected?.id],
        },
      }));
    }

    // 7. Airports (real kuko.json coordinates, aviation layer only)
    if (temporalLayer === 'aviation' && showAirports && ScatterplotLayer) {
      built.push(new ScatterplotLayer({
        id: 'earth-airports',
        data: filteredAirports,
        getPosition: (a: GeoAirportRow) => [a.lon, a.lat],
        radiusUnits: 'pixels',
        getRadius: (a: GeoAirportRow) => {
          if (selected?.kind === 'airport' && selected.id === a.ident) return 8.2;
          if (impactedAirportSet.has(a.ident)) return 6.2;
          if (a.route_degree >= 15) return 5.5;
          if (a.route_degree >= 4) return 4.0;
          return 2.6;
        },
        getFillColor: (a: GeoAirportRow) => {
          if (selected?.kind === 'airport' && selected.id === a.ident) return isNight ? [249, 115, 22, 255] : [185, 56, 21, 255];
          if (impactedAirportSet.has(a.ident)) return isNight ? [251, 146, 60, 245] : [185, 56, 21, 235];
          if (a.route_degree >= 12) return isNight ? [249, 115, 22, 240] : [185, 56, 21, 235];
          return isNight ? [96, 165, 250, 215] : [29, 78, 216, 220];
        },
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: 1.1,
        getLineColor: isNight ? [11, 14, 22, 230] : [247, 245, 240, 240],
        pickable: true,
        onClick: (info: { object?: GeoAirportRow }) => {
          if (!info.object) return;
          setSelected({ kind: 'airport', id: info.object.ident, data: info.object });
          if (projection === 'globe') {
            setGlobeViewState((s) => ({
              longitude: info.object!.lon,
              latitude: info.object!.lat,
              zoom: s.zoom,
              ...buildGlobeTransition(),
            }));
          }
        },
        updateTriggers: {
          getRadius: [selected?.id, impactedAirportSet],
          getFillColor: [isNight, selected?.id, impactedAirportSet],
        },
      }));
    }

    // 7b. Analytical corridor temporal phase markers (NOT live ADS-B positions)
    if (temporalLayer === 'aviation' && showRoutes && showCorridorPhase && filteredRoutes.length > 0 && ScatterplotLayer) {
      const phaseCycle = (((epochMs / (6 * 3_600_000)) % 1) + 1) % 1;
      const topCorridors = filteredRoutes.slice(0, 12).map((r, idx) => {
        const u = (phaseCycle + idx / 12) % 1;
        const dLon = normalizeLon(r.dest_lon - r.origin_lon);
        return {
          route_id: r.route_id,
          label: `${r.origin_iata} → ${r.dest_iata}`,
          lon: normalizeLon(r.origin_lon + dLon * u),
          lat: r.origin_lat + (r.dest_lat - r.origin_lat) * u,
        };
      });
      built.push(new ScatterplotLayer({
        id: 'earth-corridor-phase',
        data: topCorridors,
        getPosition: (p: { lon: number; lat: number }) => [p.lon, p.lat],
        radiusUnits: 'pixels',
        getRadius: 3.4,
        getFillColor: isNight ? [251, 191, 36, 235] : [185, 56, 21, 225],
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: 1,
        getLineColor: isNight ? [11, 14, 22, 220] : [247, 245, 240, 230],
        pickable: true,
      }));
    }

    // 8. Verified Catalog Domain Anchors (aviation layer only)
    if (temporalLayer === 'aviation' && showDomainAnchors && ScatterplotLayer) {
      built.push(new ScatterplotLayer({
        id: 'earth-domain-anchors-halo',
        data: filteredAnchors,
        getPosition: (d: GeoDomainAnchorRow) => [d.lon, d.lat],
        radiusUnits: 'pixels',
        getRadius: 12,
        getFillColor: (d: GeoDomainAnchorRow) => {
          const c = jewelColorForSite({ id: d.domain_id }, theme).rgb;
          return [c[0], c[1], c[2], 46];
        },
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: 1.2,
        getLineColor: (d: GeoDomainAnchorRow) => {
          const c = jewelColorForSite({ id: d.domain_id }, theme).rgb;
          return [c[0], c[1], c[2], 190];
        },
        pickable: false,
        updateTriggers: { getFillColor: [theme], getLineColor: [theme] },
      }));
      built.push(new ScatterplotLayer({
        id: 'earth-domain-anchors-core',
        data: filteredAnchors,
        getPosition: (d: GeoDomainAnchorRow) => [d.lon, d.lat],
        radiusUnits: 'pixels',
        getRadius: 5.5,
        getFillColor: (d: GeoDomainAnchorRow) => jewelColorForSite({ id: d.domain_id }, theme).rgb,
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: 1.4,
        getLineColor: isNight ? [11, 14, 22, 240] : [247, 245, 240, 250],
        pickable: true,
        onClick: (info: { object?: GeoDomainAnchorRow }) => {
          if (!info.object) return;
          setSelected({ kind: 'domain', id: info.object.domain_id, data: info.object });
          if (projection === 'globe') {
            setGlobeViewState((s) => ({
              longitude: info.object!.lon,
              latitude: info.object!.lat,
              zoom: s.zoom,
              ...buildGlobeTransition(),
            }));
          }
        },
        updateTriggers: { getFillColor: [theme] },
      }));
    }

    // 8b. Historical Intellectual Lineage Layer (intellectual-lineage snapshot at t_phys)
    if (temporalLayer === 'lineage' && lineageState) {
      if (ArcLayer && lineageState.activeLinks.length > 0) {
        built.push(new ArcLayer({
          id: 'earth-lineage-arcs',
          data: lineageState.activeLinks,
          greatCircle: true,
          numSegments: 36,
          getHeight: projection === 'globe' ? 0.28 : 0.36,
          getSourcePosition: (l: { from_lon: number; from_lat: number }) => [l.from_lon, l.from_lat],
          getTargetPosition: (l: { to_lon: number; to_lat: number }) => [l.to_lon, l.to_lat],
          getSourceColor: isNight ? [251, 146, 60, 140] : [185, 56, 21, 140],
          getTargetColor: isNight ? [148, 163, 184, 125] : [22, 22, 20, 120],
          getWidth: 1.5,
          widthUnits: 'pixels',
          pickable: false,
        }));
      }
      if (ScatterplotLayer && lineageState.activeThinkers.length > 0) {
        built.push(new ScatterplotLayer({
          id: 'earth-lineage-nodes-halo',
          data: lineageState.activeThinkers.filter((t) => t.isContemporaneous),
          getPosition: (t: { lon: number; lat: number }) => [t.lon, t.lat],
          radiusUnits: 'pixels',
          getRadius: 13,
          getFillColor: isNight ? [249, 115, 22, 58] : [185, 56, 21, 44],
          pickable: false,
        }));
        built.push(new ScatterplotLayer({
          id: 'earth-lineage-nodes',
          data: lineageState.activeThinkers,
          getPosition: (t: { lon: number; lat: number }) => [t.lon, t.lat],
          radiusUnits: 'pixels',
          getRadius: (t: { shisouka_id: string; isContemporaneous: boolean; is_core_five: boolean }) =>
            selected?.id === t.shisouka_id ? 9.5 : t.isContemporaneous ? 6.8 : t.is_core_five ? 6.0 : 4.8,
          getFillColor: (t: { isContemporaneous: boolean }) =>
            t.isContemporaneous
              ? (isNight ? [249, 115, 22, 250] : [185, 56, 21, 245])
              : (isNight ? [203, 213, 225, 225] : [22, 22, 20, 225]),
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: 1.4,
          getLineColor: isNight ? [11, 14, 22, 235] : [247, 245, 240, 245],
          pickable: true,
          onClick: (info: { object?: TemporalLineageThinkerRow & { readonly isContemporaneous: boolean } }) => {
            if (info.object) setSelected({ kind: 'lineage', id: info.object.shisouka_id, data: info.object });
          },
        }));
      }
      if (TextLayer && lineageState.activeThinkers.length > 0) {
        const sortedThinkers = [...lineageState.activeThinkers].sort(
          (a, b) => Number(b.isContemporaneous) - Number(a.isContemporaneous) || Number(b.is_core_five) - Number(a.is_core_five) || b.birth_year - a.birth_year,
        );
        const placed: Array<{ lon: number; lat: number }> = [];
        const labelRows = [];
        for (const t of sortedThinkers) {
          const isForceHot = t.isContemporaneous || selected?.id === t.shisouka_id;
          if (!isForceHot && placed.some((p) => Math.abs(p.lon - t.lon) < 12 && Math.abs(p.lat - t.lat) < 5)) {
            continue;
          }
          placed.push({ lon: t.lon, lat: t.lat });
          let offset: [number, number] = [0, -15];
          let textAnchor: 'start' | 'middle' | 'end' = 'middle';
          if (t.shisouka_id === 'isaac-newton') { offset = [-12, -16]; textAnchor = 'end'; }
          else if (t.shisouka_id === 'john-locke') { offset = [-12, 16]; textAnchor = 'end'; }
          else if (t.shisouka_id === 'gottfried-wilhelm-leibniz') { offset = [14, 4]; textAnchor = 'start'; }
          labelRows.push({
            id: t.shisouka_id,
            lon: t.lon,
            lat: t.lat,
            text: t.name_en.replace('Classic of Poetry (Shijing)', 'Shijing').replace('Gottfried Wilhelm Leibniz', 'Leibniz'),
            hot: t.isContemporaneous,
            offset,
            textAnchor,
          });
        }
        built.push(new TextLayer({
          id: 'earth-lineage-labels',
          data: labelRows,
          characterSet: 'auto',
          getPosition: (d: { lon: number; lat: number }) => [d.lon, d.lat],
          getText: (d: { text: string }) => d.text,
          getSize: (d: { hot: boolean }) => (d.hot ? 11.2 : 9.8),
          getColor: (d: { hot: boolean }) =>
            d.hot
              ? (isNight ? [253, 186, 116, 250] : [185, 56, 21, 250])
              : (isNight ? [226, 232, 240, 230] : [22, 22, 20, 225]),
          getPixelOffset: (d: { offset: [number, number] }) => d.offset,
          getTextAnchor: (d: { textAnchor: 'start' | 'middle' | 'end' }) => d.textAnchor,
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          fontWeight: 600,
          outlineWidth: 3.5,
          outlineColor: isNight ? [11, 14, 22, 235] : [247, 245, 240, 240],
          parameters: { depthCompare: 'always', depthWriteEnabled: false },
          pickable: false,
        }));
      }
    }

    // 8c. World-Twin Forecast Layer (observed outcomes = solid sumi vs forecast hypotheses = vermilion rings)
    if (temporalLayer === 'forecast' && forecastState) {
      const observedItems = forecastState.items.filter((x) => x.epistemic_state === 'observed-outcome');
      const hypothesisItems = forecastState.items.filter((x) => x.epistemic_state === 'forecast-hypothesis');
      if (ScatterplotLayer) {
        if (observedItems.length > 0) {
          built.push(new ScatterplotLayer({
            id: 'earth-forecast-observed',
            data: observedItems,
            getPosition: (f: EvaluatedForecastRow) => [f.lon, f.lat],
            radiusUnits: 'pixels',
            getRadius: (f: EvaluatedForecastRow) => (selected?.id === f.forecast_id ? 10 : 7.2),
            getFillColor: isNight ? [226, 232, 240, 245] : [22, 22, 20, 245],
            stroked: true,
            lineWidthUnits: 'pixels',
            getLineWidth: 1.5,
            getLineColor: isNight ? [11, 14, 22, 240] : [247, 245, 240, 245],
            pickable: true,
            onClick: (info: { object?: EvaluatedForecastRow }) => {
              if (info.object) setSelected({ kind: 'forecast', id: info.object.forecast_id, data: info.object });
            },
          }));
        }
        if (hypothesisItems.length > 0) {
          built.push(new ScatterplotLayer({
            id: 'earth-forecast-hypothesis-outer',
            data: hypothesisItems,
            getPosition: (f: EvaluatedForecastRow) => [f.lon, f.lat],
            radiusUnits: 'pixels',
            getRadius: (f: EvaluatedForecastRow) => (selected?.id === f.forecast_id ? 18 : 14),
            filled: true,
            stroked: true,
            lineWidthUnits: 'pixels',
            getLineWidth: 2.2,
            getFillColor: isNight ? [249, 115, 22, 36] : [185, 56, 21, 28],
            getLineColor: isNight ? [249, 115, 22, 245] : [185, 56, 21, 245],
            pickable: true,
            onClick: (info: { object?: EvaluatedForecastRow }) => {
              if (info.object) setSelected({ kind: 'forecast', id: info.object.forecast_id, data: info.object });
            },
          }));
          built.push(new ScatterplotLayer({
            id: 'earth-forecast-hypothesis-dot',
            data: hypothesisItems,
            getPosition: (f: EvaluatedForecastRow) => [f.lon, f.lat],
            radiusUnits: 'pixels',
            getRadius: 4.0,
            getFillColor: isNight ? [249, 115, 22, 250] : [185, 56, 21, 250],
            pickable: false,
          }));
        }
      }
      if (TextLayer) {
        const orderedForecasts = [...forecastState.items].sort(
          (a, b) =>
            Number(b.forecast_id === selected?.id) - Number(a.forecast_id === selected?.id)
            || Number(b.epistemic_state === 'forecast-hypothesis') - Number(a.epistemic_state === 'forecast-hypothesis'),
        );
        const placedF: Array<{ lon: number; lat: number }> = [];
        const forecastLabels = [];
        for (const f of orderedForecasts) {
          if (selected?.id !== f.forecast_id && placedF.some((p) => Math.abs(p.lon - f.lon) < 18 && Math.abs(p.lat - f.lat) < 10)) {
            continue;
          }
          placedF.push({ lon: f.lon, lat: f.lat });
          let offset: [number, number] = [0, -20];
          let textAnchor: 'start' | 'middle' | 'end' = 'middle';
          if (f.region_label.startsWith('Beijing')) {
            offset = [-14, -2];
            textAnchor = 'end';
          } else if (f.region_label.startsWith('Tokyo /')) {
            offset = [4, -22];
            textAnchor = 'middle';
          }
          forecastLabels.push({ row: f, offset, textAnchor });
        }
        built.push(new TextLayer({
          id: 'earth-forecast-labels',
          data: forecastLabels,
          characterSet: 'auto',
          getPosition: (d: { row: EvaluatedForecastRow }) => [d.row.lon, d.row.lat],
          getText: (d: { row: EvaluatedForecastRow }) => {
            const f = d.row;
            const p = f.predicted_probability !== null ? `${Math.round(f.predicted_probability)}%` : '—';
            const tag = f.epistemic_state === 'observed-outcome' ? `● ${f.outcome_result ?? 'obs'}` : `◎ hyp ${p}`;
            const region = f.region_label.split(' / ')[0]!.replace(' Hub', '');
            return `${region} · ${tag}`;
          },
          getSize: 10.2,
          getColor: (d: { row: EvaluatedForecastRow }) =>
            d.row.epistemic_state === 'forecast-hypothesis'
              ? (isNight ? [253, 186, 116, 250] : [185, 56, 21, 250])
              : (isNight ? [226, 232, 240, 240] : [22, 22, 20, 240]),
          getPixelOffset: (d: { offset: [number, number] }) => d.offset,
          getTextAnchor: (d: { textAnchor: 'start' | 'middle' | 'end' }) => d.textAnchor,
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          fontWeight: 600,
          outlineWidth: 3.5,
          outlineColor: isNight ? [11, 14, 22, 235] : [247, 245, 240, 240],
          parameters: { depthCompare: 'always', depthWriteEnabled: false },
          pickable: false,
        }));
      }
    }

    // 8d. GeoTime Great-Circle Track Layer (analytical-track, never claiming live ADS-B)
    if (temporalLayer === 'geotime' && geotimeTracks) {
      if (ArcLayer) {
        built.push(new ArcLayer({
          id: 'earth-geotime-corridors',
          data: geotimeTracks,
          greatCircle: true,
          numSegments: 48,
          getHeight: projection === 'globe' ? 0.2 : 0.28,
          getSourcePosition: (t: InterpolatedGeotimeTrack) => [t.origin_lon, t.origin_lat],
          getTargetPosition: (t: InterpolatedGeotimeTrack) => [t.dest_lon, t.dest_lat],
          getSourceColor: (t: InterpolatedGeotimeTrack) =>
            t.corridor_kind === 'maritime'
              ? (isNight ? [45, 212, 191, 125] : [15, 118, 110, 125])
              : (isNight ? [96, 165, 250, 130] : [29, 78, 216, 130]),
          getTargetColor: (t: InterpolatedGeotimeTrack) =>
            t.corridor_kind === 'maritime'
              ? (isNight ? [45, 212, 191, 125] : [15, 118, 110, 125])
              : (isNight ? [251, 146, 60, 130] : [185, 56, 21, 130]),
          getWidth: 1.4,
          widthUnits: 'pixels',
          pickable: false,
        }));
      }
      if (PathLayer) {
        built.push(new PathLayer({
          id: 'earth-geotime-trails',
          data: geotimeTracks,
          getPath: (t: InterpolatedGeotimeTrack) => t.trail,
          getColor: (t: InterpolatedGeotimeTrack) =>
            t.corridor_kind === 'maritime'
              ? (isNight ? [45, 212, 191, 225] : [15, 118, 110, 225])
              : (isNight ? [251, 191, 36, 235] : [185, 56, 21, 235]),
          getWidth: 2.8,
          widthUnits: 'pixels',
          pickable: false,
        }));
      }
      if (ScatterplotLayer) {
        built.push(new ScatterplotLayer({
          id: 'earth-geotime-markers',
          data: geotimeTracks,
          getPosition: (t: InterpolatedGeotimeTrack) => [t.current_lon, t.current_lat],
          radiusUnits: 'pixels',
          getRadius: (t: InterpolatedGeotimeTrack) => (selected?.id === t.track_id ? 8.5 : 5.8),
          getFillColor: (t: InterpolatedGeotimeTrack) =>
            t.corridor_kind === 'maritime'
              ? (isNight ? [45, 212, 191, 250] : [15, 118, 110, 250])
              : (isNight ? [249, 115, 22, 250] : [185, 56, 21, 250]),
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: 1.5,
          getLineColor: isNight ? [11, 14, 22, 240] : [247, 245, 240, 245],
          pickable: true,
          onClick: (info: { object?: InterpolatedGeotimeTrack }) => {
            if (info.object) setSelected({ kind: 'geotime', id: info.object.track_id, data: info.object });
          },
        }));
      }
      if (TextLayer) {
        built.push(new TextLayer({
          id: 'earth-geotime-labels',
          data: geotimeTracks,
          characterSet: 'auto',
          getPosition: (t: InterpolatedGeotimeTrack) => [t.current_lon, t.current_lat],
          getText: (t: InterpolatedGeotimeTrack) => t.label.replace(' Maritime', '').replace(' Corridor', ''),
          getSize: 9.8,
          getColor: isNight ? [236, 240, 246, 240] : [22, 22, 20, 240],
          getPixelOffset: [0, -14],
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          fontWeight: 600,
          outlineWidth: 3.5,
          outlineColor: isNight ? [11, 14, 22, 235] : [247, 245, 240, 240],
          parameters: { depthCompare: 'always', depthWriteEnabled: false },
          pickable: false,
        }));
      }
    }

    // 8e. Live Real-Time Ontology Layer (USGS Seismic, NASA EONET, CelesTrak Stations, Hub Links)
    // Visually separates pinned-fallback tracks (ochre dotted + "(補完)") from solid live feeds
    // and adds calm breathing halos + expanding ink ripples on diff updates.
    if (temporalLayer === 'realtime' && activeRealtimeData) {
      const quakes = activeRealtimeData.seismicEvents;
      const eonets = activeRealtimeData.earthEvents;
      const stations = activeRealtimeData.orbitalStations;
      const featuredStations = stations.slice(0, 6);
      const usgsFallback = isFeedFallback(activeRealtimeData.sources, 'usgs-earthquakes');
      const eonetFallback = isFeedFallback(activeRealtimeData.sources, 'nasa-eonet');
      const celestrakFallback = isFeedFallback(activeRealtimeData.sources, 'celestrak-stations');
      const motionOn = livingPulseEnabled && !reducedMotion;

      if (ArcLayer) {
        const hubArcs: Array<{
          id: string;
          fromLon: number;
          fromLat: number;
          toLon: number;
          toLat: number;
          kind: 'seismic' | 'eonet' | 'station';
          isFallback: boolean;
        }> = [];
        for (const q of quakes.slice(0, 14)) {
          const hub = REALTIME_HUB_BY_ID.get(q.nearestHubId);
          if (hub) hubArcs.push({ id: q.id, fromLon: q.lon, fromLat: q.lat, toLon: hub.lon, toLat: hub.lat, kind: 'seismic', isFallback: usgsFallback });
        }
        for (const ev of eonets.slice(0, 10)) {
          const hub = REALTIME_HUB_BY_ID.get(ev.nearestHubId);
          if (hub) hubArcs.push({ id: ev.id, fromLon: ev.lon, fromLat: ev.lat, toLon: hub.lon, toLat: hub.lat, kind: 'eonet', isFallback: eonetFallback });
        }
        for (const st of featuredStations.slice(0, 2)) {
          const hub = REALTIME_HUB_BY_ID.get(st.nearestHubId);
          if (hub) hubArcs.push({ id: st.id, fromLon: st.lon, fromLat: st.lat, toLon: hub.lon, toLat: hub.lat, kind: 'station', isFallback: celestrakFallback });
        }
        if (hubArcs.length > 0) {
          built.push(new ArcLayer({
            id: 'earth-realtime-hub-links',
            data: hubArcs,
            greatCircle: true,
            numSegments: 32,
            getHeight: projection === 'globe' ? 0.14 : 0.22,
            getSourcePosition: (a: { fromLon: number; fromLat: number }) => [a.fromLon, a.fromLat],
            getTargetPosition: (a: { toLon: number; toLat: number }) => [a.toLon, a.toLat],
            getSourceColor: (a: { kind: string; isFallback: boolean }) =>
              a.isFallback
                ? (isNight ? [217, 160, 74, 92] : [156, 107, 31, 88])
                : a.kind === 'seismic'
                  ? (isNight ? [249, 115, 22, 105] : [185, 56, 21, 90])
                  : a.kind === 'eonet'
                    ? (isNight ? [251, 191, 36, 95] : [180, 83, 9, 85])
                    : (isNight ? [96, 165, 250, 125] : [29, 78, 216, 110]),
            getTargetColor: isNight ? [148, 163, 184, 55] : [87, 83, 78, 55],
            getWidth: 1.0,
            widthUnits: 'pixels',
            pickable: false,
          }));
        }

        // AWAI-5252 Phase 2: Restrained indigo Bot / Collector great-circle update arcs
        if (showBotArcs && activeBotArcs.length > 0) {
          built.push(new ArcLayer({
            id: 'earth-living-bot-arcs',
            data: activeBotArcs,
            greatCircle: true,
            numSegments: 36,
            getHeight: projection === 'globe' ? 0.24 : 0.30,
            getSourcePosition: (a: LivingBotIngestArc) => [a.fromLon, a.fromLat],
            getTargetPosition: (a: LivingBotIngestArc) => [a.toLon, a.toLat],
            getSourceColor: (a: LivingBotIngestArc) => {
              const entry = botEntriesById.get(a.id);
              const isSel = selectedBotEntryId === a.id;
              if (entry?.provenance === 'pinned-fallback') {
                return isNight ? [217, 160, 74, isSel ? 235 : 135] : [156, 107, 31, isSel ? 230 : 122];
              }
              return isNight ? [126, 192, 224, isSel ? 245 : 155] : [44, 95, 124, isSel ? 240 : 148];
            },
            getTargetColor: (a: LivingBotIngestArc) => {
              const isSel = selectedBotEntryId === a.id;
              return isNight ? [126, 192, 224, isSel ? 215 : 85] : [44, 95, 124, isSel ? 205 : 74];
            },
            getWidth: (a: LivingBotIngestArc) => (selectedBotEntryId === a.id ? 2.6 : 1.5),
            widthUnits: 'pixels',
            pickable: true,
            onClick: (info: { object?: LivingBotIngestArc }) => {
              if (info.object) setSelectedBotEntryId(info.object.id);
            },
            updateTriggers: {
              getSourceColor: [selectedBotEntryId, isNight, botEntriesById],
              getTargetColor: [selectedBotEntryId, isNight],
              getWidth: [selectedBotEntryId],
            },
          }));
        }
      }

      if (PathLayer) {
        const trackSegments: Array<{ id: string; path: Array<[number, number] | [number, number, number]> }> = [];
        for (const st of stations.filter((s) => s.noradCatId === 25544 || s.noradCatId === 48274)) {
          const segs = computeOrbitalGroundTrack(st, anchorEpochMs, 42, 3);
          for (let i = 0; i < segs.length; i += 1) {
            const rawPath: Array<[number, number] | [number, number, number]> = projection === 'globe'
              ? segs[i]!.map(([lon, lat]) => [lon, lat, 55_000] as [number, number, number])
              : segs[i]!;
            if (celestrakFallback) {
              const dotted = buildDottedTrackSegments(rawPath, 2);
              for (let j = 0; j < dotted.length; j += 1) {
                trackSegments.push({ id: st.id + '-fb-' + i + '-' + j, path: dotted[j]! });
              }
            } else {
              trackSegments.push({ id: st.id + '-seg-' + i, path: rawPath });
            }
          }
        }
        if (trackSegments.length > 0) {
          built.push(new PathLayer({
            id: 'earth-realtime-station-tracks',
            data: trackSegments,
            getPath: (d: { path: Array<[number, number] | [number, number, number]> }) => d.path,
            getColor: celestrakFallback
              ? (isNight ? [217, 160, 74, 195] : [156, 107, 31, 185])
              : (isNight ? [96, 165, 250, 165] : [29, 78, 216, 150]),
            getWidth: celestrakFallback ? 1.45 : 1.6,
            widthUnits: 'pixels',
            pickable: false,
          }));
        }
      }

      if (ScatterplotLayer) {
        if (quakes.length > 0 && motionOn && !usgsFallback) {
          const phaseSec = livingClockMs / 1000;
          built.push(new ScatterplotLayer({
            id: 'earth-living-breathing-halos',
            data: quakes,
            getPosition: (q: SeismicEventObject) => [q.lon, q.lat],
            radiusUnits: 'pixels',
            getRadius: (q: SeismicEventObject) => {
              const baseR = Math.max(7, Math.min(20, (q.magnitude - 1.5) * 3.8));
              const beat = (Math.sin(phaseSec * 2.1 + q.lon * 0.25) + 1) * 0.5;
              return baseR + 2.5 + beat * 5.2;
            },
            filled: false,
            stroked: true,
            lineWidthUnits: 'pixels',
            getLineWidth: 1.0,
            getLineColor: (q: SeismicEventObject) => {
              const beat = (Math.sin(phaseSec * 2.1 + q.lon * 0.25) + 1) * 0.5;
              const alpha = Math.round(40 + (1 - beat) * 78);
              return isNight ? [249, 115, 22, alpha] : [181, 71, 47, alpha];
            },
            pickable: false,
            updateTriggers: { getRadius: [livingClockMs], getLineColor: [livingClockMs, isNight] },
          }));
        }

        if (motionOn && livingDelta.ripples.length > 0) {
          const activeRipples = evaluateActiveInkRipples(livingDelta.ripples, livingClockMs);
          if (activeRipples.length > 0) {
            built.push(new ScatterplotLayer({
              id: 'earth-living-ink-ripples',
              data: activeRipples,
              getPosition: (rp: ActiveInkRippleFrame) => [rp.lon, rp.lat],
              radiusUnits: 'pixels',
              getRadius: (rp: ActiveInkRippleFrame) => rp.radiusPx,
              filled: false,
              stroked: true,
              lineWidthUnits: 'pixels',
              getLineWidth: 1.8,
              getLineColor: (rp: ActiveInkRippleFrame) =>
                rp.kind === 'added'
                  ? (isNight ? [249, 115, 22, rp.alpha] : [181, 71, 47, rp.alpha])
                  : (isNight ? [125, 211, 252, rp.alpha] : [44, 95, 124, rp.alpha]),
              pickable: false,
              updateTriggers: { getRadius: [livingClockMs], getLineColor: [livingClockMs, isNight] },
            }));
          }
        }

        if (showBotArcs && motionOn && activeBotArcs.length > 0) {
          const botDots = computeBotArcPulseDots(activeBotArcs, botEntriesById, livingClockMs / 1000);
          if (botDots.length > 0) {
            built.push(new ScatterplotLayer({
              id: 'earth-living-bot-pulses',
              data: botDots,
              getPosition: (d: BotArcPulseDot) => [d.lon, d.lat],
              radiusUnits: 'pixels',
              getRadius: (d: BotArcPulseDot) => (selectedBotEntryId === d.entryId ? 4.8 : 3.2),
              getFillColor: (d: BotArcPulseDot) =>
                d.provenance === 'pinned-fallback'
                  ? (isNight ? [217, 160, 74, 210] : [156, 107, 31, 200])
                  : (isNight ? [126, 192, 224, 220] : [44, 95, 124, 215]),
              stroked: true,
              lineWidthUnits: 'pixels',
              getLineWidth: 0.9,
              getLineColor: isNight ? [11, 14, 22, 210] : [250, 246, 238, 230],
              pickable: false,
              updateTriggers: { getPosition: [livingClockMs], getRadius: [selectedBotEntryId] },
            }));
          }
        }

        if (showBotArcs && selectedBotEntry) {
          built.push(new ScatterplotLayer({
            id: 'earth-living-bot-highlight-ring',
            data: [selectedBotEntry],
            getPosition: (e: ActivityLedgerEntry) => [e.targetCoord.lon, e.targetCoord.lat],
            radiusUnits: 'pixels',
            getRadius: 18,
            filled: false,
            stroked: true,
            lineWidthUnits: 'pixels',
            getLineWidth: 2.0,
            getLineColor: isNight ? [126, 192, 224, 235] : [44, 95, 124, 225],
            pickable: false,
          }));
        }

        if (quakes.length > 0) {
          built.push(new ScatterplotLayer({
            id: 'earth-realtime-seismic-rings',
            data: quakes,
            getPosition: (q: SeismicEventObject) => [q.lon, q.lat],
            radiusUnits: 'pixels',
            getRadius: (q: SeismicEventObject) => Math.max(6, Math.min(20, (q.magnitude - 1.5) * 3.8)),
            filled: true,
            stroked: true,
            lineWidthUnits: 'pixels',
            getLineWidth: (q: SeismicEventObject) => (selected?.id === q.id ? 2.5 : 1.5),
            getFillColor: usgsFallback
              ? (isNight ? [217, 160, 74, 34] : [156, 107, 31, 28])
              : (isNight ? [249, 115, 22, 42] : [185, 56, 21, 32]),
            getLineColor: usgsFallback
              ? (isNight ? [217, 160, 74, 215] : [156, 107, 31, 215])
              : (isNight ? [249, 115, 22, 235] : [185, 56, 21, 225]),
            pickable: true,
            onClick: (info: { object?: SeismicEventObject }) => {
              if (info.object) {
                setSelectedBotEntryId(null);
                setSelected({ kind: 'seismic', id: info.object.id, data: info.object });
              }
            },
          }));
          built.push(new ScatterplotLayer({
            id: 'earth-realtime-seismic-cores',
            data: quakes,
            getPosition: (q: SeismicEventObject) => [q.lon, q.lat],
            radiusUnits: 'pixels',
            getRadius: (q: SeismicEventObject) => Math.max(2.6, Math.min(6.2, q.magnitude * 0.95)),
            getFillColor: usgsFallback
              ? (isNight ? [217, 160, 74, 230] : [156, 107, 31, 235])
              : (isNight ? [249, 115, 22, 248] : [185, 56, 21, 245]),
            pickable: false,
          }));
        }

        if (eonets.length > 0) {
          built.push(new ScatterplotLayer({
            id: 'earth-realtime-eonet',
            data: eonets,
            getPosition: (ev: EarthEventObject) => [ev.lon, ev.lat],
            radiusUnits: 'pixels',
            getRadius: (ev: EarthEventObject) => (selected?.id === ev.id ? 9.0 : 5.4),
            getFillColor: eonetFallback
              ? (isNight ? [217, 160, 74, 195] : [156, 107, 31, 195])
              : (isNight ? [251, 191, 36, 220] : [180, 83, 9, 220]),
            stroked: true,
            lineWidthUnits: 'pixels',
            getLineWidth: 1.3,
            getLineColor: isNight ? [11, 14, 22, 230] : [247, 245, 240, 240],
            pickable: true,
            onClick: (info: { object?: EarthEventObject }) => {
              if (info.object) {
                setSelectedBotEntryId(null);
                setSelected({ kind: 'eonet', id: info.object.id, data: info.object });
              }
            },
          }));
        }

        if (featuredStations.length > 0) {
          built.push(new ScatterplotLayer({
            id: 'earth-realtime-stations-halo',
            data: featuredStations,
            getPosition: (st: OrbitalStationObject) =>
              projection === 'globe' ? [st.lon, st.lat, 55_000] : [st.lon, st.lat],
            radiusUnits: 'pixels',
            getRadius: (st: OrbitalStationObject) => (st.noradCatId === 25544 || st.noradCatId === 48274 ? 13 : 8),
            getFillColor: celestrakFallback
              ? (isNight ? [217, 160, 74, 48] : [156, 107, 31, 38])
              : (isNight ? [96, 165, 250, 56] : [29, 78, 216, 40]),
            stroked: true,
            lineWidthUnits: 'pixels',
            getLineWidth: 1.3,
            getLineColor: celestrakFallback
              ? (isNight ? [217, 160, 74, 220] : [156, 107, 31, 215])
              : (isNight ? [96, 165, 250, 230] : [29, 78, 216, 220]),
            pickable: false,
          }));
          built.push(new ScatterplotLayer({
            id: 'earth-realtime-stations',
            data: featuredStations,
            getPosition: (st: OrbitalStationObject) =>
              projection === 'globe' ? [st.lon, st.lat, 55_000] : [st.lon, st.lat],
            radiusUnits: 'pixels',
            getRadius: (st: OrbitalStationObject) =>
              selected?.id === st.id ? 8.5 : (st.noradCatId === 25544 || st.noradCatId === 48274 ? 6.0 : 4.2),
            getFillColor: celestrakFallback
              ? (isNight ? [217, 160, 74, 235] : [156, 107, 31, 235])
              : (isNight ? [129, 140, 248, 250] : [67, 56, 202, 245]),
            stroked: true,
            lineWidthUnits: 'pixels',
            getLineWidth: 1.4,
            getLineColor: isNight ? [11, 14, 22, 240] : [247, 245, 240, 245],
            pickable: true,
            onClick: (info: { object?: OrbitalStationObject }) => {
              if (info.object) {
                setSelectedBotEntryId(null);
                setSelected({ kind: 'station', id: info.object.id, data: info.object });
              }
            },
          }));
        }
      }

      if (TextLayer) {
        const allRealtimeObstacles: Array<{ lon: number; lat: number }> = [
          ...quakes.map((q) => ({ lon: q.lon, lat: q.lat })),
          ...eonets.map((ev) => ({ lon: ev.lon, lat: ev.lat })),
          ...featuredStations.map((st) => ({ lon: st.lon, lat: st.lat })),
        ];
        const placedRt: Array<{ lon: number; lat: number }> = [];
        const rtLabels: Array<{
          id: string;
          lon: number;
          lat: number;
          alt: number;
          text: string;
          color: [number, number, number, number];
          offset: [number, number];
          textAnchor: RealtimeLabelAnchor;
          baseline: RealtimeLabelBaseline;
        }> = [];
        const tryRtLabel = (
          id: string,
          lon: number,
          lat: number,
          alt: number,
          text: string,
          color: [number, number, number, number],
          clearRadiusPx: number,
          minDeg = 14,
          avoidVector: { dLon: number; dLat: number } | null = null,
          maxClusterObstacles?: number,
        ) => {
          if (placedRt.some((p) => Math.abs(p.lon - lon) < minDeg && Math.abs(p.lat - lat) < minDeg * 0.55)) {
            return;
          }
          const placement = pickClearRealtimeLabelPlacement({
            lon,
            lat,
            clearRadiusPx,
            obstacles: allRealtimeObstacles,
            placedLabels: placedRt,
            avoidVector,
            maxClusterObstacles,
          });
          if (!placement) return;
          placedRt.push({ lon, lat });
          rtLabels.push({
            id,
            lon,
            lat,
            alt,
            text,
            color,
            offset: placement.offset,
            textAnchor: placement.textAnchor,
            baseline: placement.baseline,
          });
        };

        for (const st of stations.filter((s) => s.noradCatId === 25544 || s.noradCatId === 48274)) {
          const shortName = st.noradCatId === 25544 ? 'ISS' : 'CSS';
          tryRtLabel(
            st.id,
            st.lon,
            st.lat,
            60_000,
            shortName + ' · ' + Math.round(st.altitudeKm) + 'km' + (celestrakFallback ? ' (補完)' : ''),
            celestrakFallback
              ? (isNight ? [252, 211, 77, 245] : [122, 82, 19, 250])
              : (isNight ? [147, 197, 253, 250] : [30, 58, 138, 250]),
            15,
            12,
          );
        }
        const activeSeismicVertex = vertexOpen && vertexTab === 'cosmic' && cosmicVertexResult?.scenarioId === 'seismic-hub-stress'
          ? cosmicVertexResult
          : null;
        for (const q of quakes.slice(0, 6)) {
          const placeShort = q.place.includes(' of ') ? q.place.split(' of ').pop()!.split(',')[0]! : q.place.slice(0, 16);
          const ringR = Math.ceil(Math.max(6, Math.min(20, (q.magnitude - 1.5) * 3.8)));
          const isVertexEpicenter = Boolean(
            activeSeismicVertex
            && Math.abs(q.lon - activeSeismicVertex.epicenter.lon) < 0.2
            && Math.abs(q.lat - activeSeismicVertex.epicenter.lat) < 0.2,
          );
          const firstArc = isVertexEpicenter ? activeSeismicVertex?.cascadeArcs[0] ?? null : null;
          const avoidVector = firstArc
            ? { dLon: firstArc.toLon - q.lon, dLat: firstArc.toLat - q.lat }
            : null;
          tryRtLabel(
            q.id,
            q.lon,
            q.lat,
            10_000,
            'M' + q.magnitude.toFixed(1) + ' · ' + placeShort,
            isNight ? [253, 186, 116, 250] : [185, 56, 21, 250],
            ringR,
            16,
            avoidVector,
          );
        }
        for (const ev of eonets.slice(0, 4)) {
          const evShort = truncateLabelWordBoundary(ev.title, 18);
          tryRtLabel(
            ev.id,
            ev.lon,
            ev.lat,
            10_000,
            evShort,
            isNight ? [253, 224, 71, 240] : [146, 64, 14, 245],
            8,
            20,
            null,
            2,
          );
        }
        if (rtLabels.length > 0) {
          built.push(new TextLayer({
            id: 'earth-realtime-labels',
            data: rtLabels,
            characterSet: 'auto',
            getPosition: (d: { lon: number; lat: number; alt: number }) =>
              projection === 'globe' ? [d.lon, d.lat, d.alt] : [d.lon, d.lat],
            getText: (d: { text: string }) => d.text,
            getSize: 9.8,
            getColor: (d: { color: [number, number, number, number] }) => d.color,
            getPixelOffset: (d: { offset: [number, number] }) => d.offset,
            getTextAnchor: (d: { textAnchor: RealtimeLabelAnchor }) => d.textAnchor,
            getAlignmentBaseline: (d: { baseline: RealtimeLabelBaseline }) => d.baseline,
            background: true,
            getBackgroundColor: isNight ? [11, 14, 22, 205] : [247, 245, 240, 224],
            backgroundPadding: [4, 1.5, 4, 1.5],
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontWeight: 700,
            parameters: { depthCompare: 'always', depthWriteEnabled: false },
            pickable: false,
            updateTriggers: { getColor: [isNight], getBackgroundColor: [isNight] },
          }));
        }
      }
    }

    // 8f. Multi-Domain L0 /ipfs Shards Layer (Chikyu-Kukan, Kinyu-Kessai, Hojin-Chishiki)
    if (temporalLayer === 'domains' && activeDomainShardsData) {
      const dColor = (key: string, alpha: number): [number, number, number, number] => {
        if (key === 'kinyu-kessai') return isNight ? [251, 146, 60, alpha] : [185, 56, 21, alpha];
        if (key === 'hojin-chishiki') return isNight ? [129, 140, 248, alpha] : [67, 56, 202, alpha];
        if (key === 'kokusai-cyber-sousa') return isNight ? [45, 212, 191, alpha] : [15, 118, 110, alpha];
        if (key === 'keishicho-sosa-twin') return isNight ? [251, 191, 36, alpha] : [180, 83, 9, alpha];
        return isNight ? [148, 163, 184, alpha] : [51, 65, 85, alpha];
      };
      if (ArcLayer && activeDomainShardsData.links.length > 0) {
        built.push(new ArcLayer({
          id: 'earth-domain-shard-links',
          data: activeDomainShardsData.links,
          greatCircle: true,
          numSegments: 36,
          getHeight: projection === 'globe' ? 0.2 : 0.28,
          getSourcePosition: (l: L0DomainShardLink) => [l.fromLon, l.fromLat],
          getTargetPosition: (l: L0DomainShardLink) => [l.toLon, l.toLat],
          getSourceColor: (l: L0DomainShardLink) => dColor(l.domainKey, 150),
          getTargetColor: (l: L0DomainShardLink) => dColor(l.domainKey, 120),
          getWidth: (l: L0DomainShardLink) => (l.domainKey === 'kinyu-kessai' ? 1.8 : 1.2),
          widthUnits: 'pixels',
          pickable: false,
        }));
      }
      if (ScatterplotLayer && activeDomainShardsData.entities.length > 0) {
        built.push(new ScatterplotLayer({
          id: 'earth-domain-shard-entities',
          data: activeDomainShardsData.entities,
          getPosition: (e: L0DomainShardEntity) => [e.lon, e.lat],
          radiusUnits: 'pixels',
          getRadius: (e: L0DomainShardEntity) =>
            selected?.id === e.id ? 8.5 : (PRIORITY_DOMAIN_LABEL_IDS.has(e.id) ? 5.6 : 3.8),
          getFillColor: (e: L0DomainShardEntity) => dColor(e.domainKey, 235),
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: 1.2,
          getLineColor: isNight ? [11, 14, 22, 235] : [247, 245, 240, 245],
          pickable: true,
          onClick: (info: { object?: L0DomainShardEntity }) => {
            if (info.object) setSelected({ kind: 'domain-entity', id: info.object.id, data: info.object });
          },
        }));
      }
      if (TextLayer && activeDomainShardsData.entities.length > 0) {
        const domainLabelOffsets: Record<string, {
          offset: [number, number];
          textAnchor: RealtimeLabelAnchor;
          baseline: RealtimeLabelBaseline;
        }> = {
          'port-rotterdam': { offset: [-14, -22], textAnchor: 'end', baseline: 'bottom' },
          'chk-suez': { offset: [-10, 10], textAnchor: 'end', baseline: 'top' },
          'chk-hormuz': { offset: [10, -12], textAnchor: 'start', baseline: 'bottom' },
          'chk-malacca': { offset: [0, 12], textAnchor: 'middle', baseline: 'top' },
          'payrail:bojnet': { offset: [10, 10], textAnchor: 'start', baseline: 'top' },
        };
        const placedDom: Array<{ lon: number; lat: number }> = [];
        const domLabels = [];
        for (const e of activeDomainShardsData.entities) {
          if (!PRIORITY_DOMAIN_LABEL_IDS.has(e.id) && selected?.id !== e.id) continue;
          if (selected?.id !== e.id && placedDom.some((p) => Math.abs(p.lon - e.lon) < 15 && Math.abs(p.lat - e.lat) < 8)) {
            continue;
          }
          placedDom.push({ lon: e.lon, lat: e.lat });
          const placement = domainLabelOffsets[e.id] ?? {
            offset: [0, -14] as [number, number],
            textAnchor: 'middle' as RealtimeLabelAnchor,
            baseline: 'bottom' as RealtimeLabelBaseline,
          };
          const shortName = e.name
            .replace('BOJ-NET Bank of Japan', 'BOJ-NET')
            .replace('Fedwire Funds Service', 'Fedwire')
            .replace('Port of ', '')
            .replace('Strait of ', '')
            .split(' (')[0]!;
          domLabels.push({
            id: e.id,
            lon: e.lon,
            lat: e.lat,
            text: shortName,
            color: dColor(e.domainKey, 250),
            offset: placement.offset,
            textAnchor: placement.textAnchor,
            baseline: placement.baseline,
          });
        }
        if (domLabels.length > 0) {
          built.push(new TextLayer({
            id: 'earth-domain-shard-labels',
            data: domLabels,
            characterSet: 'auto',
            getPosition: (d: { lon: number; lat: number }) => [d.lon, d.lat],
            getText: (d: { text: string }) => d.text,
            getSize: 9.8,
            getColor: (d: { color: [number, number, number, number] }) => d.color,
            getPixelOffset: (d: { offset: [number, number] }) => d.offset,
            getTextAnchor: (d: { textAnchor: RealtimeLabelAnchor }) => d.textAnchor,
            getAlignmentBaseline: (d: { baseline: RealtimeLabelBaseline }) => d.baseline,
            background: true,
            getBackgroundColor: isNight ? [11, 14, 22, 208] : [247, 245, 240, 226],
            backgroundPadding: [4, 1.5, 4, 1.5],
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontWeight: 700,
            parameters: { depthCompare: 'always', depthWriteEnabled: false },
            pickable: false,
            updateTriggers: { getColor: [isNight], getBackgroundColor: [isNight] },
          }));
        }
      }
    }

    // 8f-bis. AWAI-5052 Toggleable L0 Overlays: hojin-chishiki (1,568 pts / 53 arcs) & shijo-chishiki (23 venues / 31 countries / 8 arcs)
    if (hojinShijoOverlay.active) {
      for (const desc of hojinShijoOverlay.layers) {
        if (desc.layerType === 'ArcLayer' && ArcLayer) {
          built.push(new ArcLayer({
            id: desc.id,
            data: desc.data,
            ...desc.props,
          }));
        } else if (desc.layerType === 'ScatterplotLayer' && ScatterplotLayer) {
          built.push(new ScatterplotLayer({
            id: desc.id,
            data: desc.data,
            ...desc.props,
            pickable: desc.pickable,
            onClick: (info: { object?: unknown }) => {
              if (!info.object) return;
              if (desc.id === 'hojin-l0-entity-points') {
                const pt = info.object as HojinOverlayPoint;
                setSelected({ kind: 'hojin-point', id: pt.pointId, data: pt });
              } else if (desc.id === 'shijo-l0-market-venues') {
                const v = info.object as ShijoOverlayVenue;
                setSelected({ kind: 'shijo-venue', id: v.venueId, data: v });
              } else if (desc.id === 'shijo-l0-country-clusters') {
                const c = info.object as ShijoOverlayCountry;
                setSelected({ kind: 'shijo-country', id: c.iso2, data: c });
              }
            },
          }));
        }
      }
    }

    // 8f-bis-2. AWAI-5056 Wave 4 Toggleable L0 Overlay: synthetic-population country aggregates (graded points, apex rids)
    if (synthPopOverlay.active) {
      for (const desc of synthPopOverlay.layers) {
        if (desc.layerType === 'ScatterplotLayer' && ScatterplotLayer) {
          built.push(new ScatterplotLayer({
            id: desc.id,
            data: desc.data,
            ...desc.props,
            pickable: desc.pickable,
            onClick: (info: { object?: unknown }) => {
              if (!info.object) return;
              const pt = info.object as SynthPopCountryPoint;
              setSelected({ kind: 'synthpop-country', id: pt.pointId, data: pt });
            },
          }));
        }
      }
    }

    // 8f-ter. AWAI-5209 Toggleable L0 Overlay: keshiki (lazy L0 imagery, default globe-3d, zero external tile APIs)
    if (keshikiImageryOverlay.active) {
      for (const desc of keshikiImageryOverlay.layers) {
        if (desc.layerType === 'PolygonLayer' && PolygonLayer) {
          built.push(new PolygonLayer({
            id: desc.id,
            data: desc.data,
            ...desc.props,
            pickable: desc.pickable,
          }));
        } else if (desc.layerType === 'ArcLayer' && ArcLayer) {
          built.push(new ArcLayer({
            id: desc.id,
            data: desc.data,
            ...desc.props,
            pickable: desc.pickable,
          }));
        } else if (desc.layerType === 'ScatterplotLayer' && ScatterplotLayer) {
          built.push(new ScatterplotLayer({
            id: desc.id,
            data: desc.data,
            ...desc.props,
            pickable: desc.pickable,
            onClick: (info: { object?: unknown }) => {
              if (!info.object) return;
              if (desc.id === 'keshiki-l0-detected-objects') {
                const obj = info.object as KeshikiOverlayObjectNode;
                setSelected({ kind: 'keshiki-object', id: obj.objectId, data: obj });
              }
            },
          }));
        }
      }
    }

    // 8g. Cosmic & Realtime Vertex What-if Globe Overlay (dashed vermilion 1-hop cascade arcs)
    if (vertexOpen && vertexTab === 'cosmic' && cosmicVertexResult) {
      if (PolygonLayer && cosmicVertexResult.radiusKm !== null) {
        const ring = buildGeodesicCirclePolygon(
          { lat: cosmicVertexResult.epicenter.lat, lon: cosmicVertexResult.epicenter.lon },
          cosmicVertexResult.radiusKm * 1000,
          64,
        );
        if (ring.length > 0) {
          built.push(new PolygonLayer({
            id: 'earth-cosmic-vertex-radius',
            data: [{ polygon: ring }],
            getPolygon: (d: { polygon: [number, number][] }) =>
              projection === 'globe' ? d.polygon.map(([lon, lat]) => [lon, lat, 30_000]) : d.polygon,
            filled: true,
            stroked: true,
            getFillColor: isNight ? [249, 115, 22, 34] : [185, 56, 21, 24],
            getLineColor: isNight ? [249, 115, 22, 235] : [185, 56, 21, 225],
            lineWidthUnits: 'pixels',
            getLineWidth: 2.0,
            parameters: { depthWriteEnabled: false },
            pickable: false,
          }));
        }
      }
      if (PathLayer && cosmicVertexResult.cascadeArcs.length > 0) {
        const dashedPaths: Array<{ id: string; path: Array<[number, number, number]> }> = [];
        for (const arc of cosmicVertexResult.cascadeArcs) {
          const segs = buildDashedGreatCircleSegments(
            arc.fromLon,
            arc.fromLat,
            arc.toLon,
            arc.toLat,
            projection === 'globe' ? 180_000 : 0,
          );
          for (let i = 0; i < segs.length; i += 1) {
            dashedPaths.push({ id: arc.id + '-d-' + i, path: segs[i]! });
          }
        }
        built.push(new PathLayer({
          id: 'earth-cosmic-vertex-cascade-arcs',
          data: dashedPaths,
          getPath: (d: { path: Array<[number, number, number]> }) => d.path,
          getColor: isNight ? [251, 146, 60, 245] : [185, 56, 21, 245],
          getWidth: 2.4,
          widthUnits: 'pixels',
          parameters: { depthCompare: 'always', depthWriteEnabled: false },
          pickable: false,
        }));
      }
      if (ScatterplotLayer && cosmicVertexResult.stressedNodes.length > 0) {
        built.push(new ScatterplotLayer({
          id: 'earth-cosmic-vertex-stressed-nodes',
          data: cosmicVertexResult.stressedNodes,
          getPosition: (n: { lon: number; lat: number }) =>
            projection === 'globe' ? [n.lon, n.lat, 45_000] : [n.lon, n.lat],
          radiusUnits: 'pixels',
          getRadius: (n: { hop: number; stressScore: number }) =>
            n.hop === 0 ? 18 : Math.max(7, Math.min(15, 5 + n.stressScore / 10)),
          filled: true,
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: 2.2,
          getFillColor: (n: { hop: number }) =>
            n.hop === 0
              ? (isNight ? [249, 115, 22, 95] : [185, 56, 21, 70])
              : (isNight ? [251, 191, 36, 48] : [185, 56, 21, 36]),
          getLineColor: isNight ? [249, 115, 22, 250] : [185, 56, 21, 250],
          parameters: { depthCompare: 'always', depthWriteEnabled: false },
          pickable: false,
        }));
      }
    }

    // 8b. L0.5 Orbital & Synoptic Atmosphere shell over _GlobeView (0 Sub-Earth tiles)
    if (activeScaleBand === 'L0.5' && seamlessTiles.l05 && PathLayer) {
      const shellRings = seamlessTiles.l05.orbitalShells.map((sh) => {
        const altM = sh.band === 'LEO' ? 420_000 : sh.band === 'MEO-IGSO' ? 1_450_000 : 2_350_000;
        const inc = (sh.inclinationDeg * Math.PI) / 180;
        const pts: Array<[number, number, number]> = [];
        for (let i = 0; i <= 72; i += 1) {
          const t = (i / 72) * Math.PI * 2;
          const lon = ((t * 180) / Math.PI + (sh.subLonDeg ?? sh.centralLonDeg ?? 138)) % 360;
          const normLon = lon > 180 ? lon - 360 : lon;
          const lat = (Math.sin(t) * Math.sin(inc) * 180) / Math.PI;
          pts.push([normLon, Math.max(-85, Math.min(85, lat)), altM]);
        }
        return { sh, path: pts };
      });
      built.push(new PathLayer({
        id: 'bridge-l05-orbital-rings',
        data: shellRings,
        getPath: (d: { path: Array<[number, number, number]> }) => d.path,
        getColor: (d: { sh: { band: string } }) =>
          d.sh.band === 'GEO' ? [29, 78, 216, 220] : d.sh.band === 'LEO' ? [217, 119, 6, 230] : [15, 118, 110, 220],
        getWidth: 2,
        widthUnits: 'pixels',
        pickable: false,
      }));
      built.push(new PathLayer({
        id: 'bridge-l05-synoptic-fronts',
        data: [...seamlessTiles.l05.synopticFrontZones, ...seamlessTiles.l05.typhoonCorridors],
        getPath: (d: { coords: ReadonlyArray<readonly [number, number]> }) => d.coords.map(([lon, lat]) => [lon, lat, 120_000]),
        getColor: [8, 145, 178, 210],
        getWidth: 2.2,
        widthUnits: 'pixels',
        pickable: false,
      }));
    }

    // 8h. Phase 7B Static 6-City Global BIM Hub Markers on L0 Globe (ZERO extra network fetches on L0!)
    if (temporalLayer === 'aviation' && ScatterplotLayer) {
      built.push(new ScatterplotLayer({
        id: 'earth-global-bim-hubs-halo',
        data: GLOBAL_FLAGSHIP_REGIONS,
        getPosition: (r: { center: { lon: number; lat: number } }) => [r.center.lon, r.center.lat],
        radiusUnits: 'pixels',
        getRadius: 11,
        filled: true,
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: 1.5,
        getFillColor: isNight ? [251, 191, 36, 48] : [180, 83, 9, 34],
        getLineColor: isNight ? [251, 191, 36, 235] : [180, 83, 9, 235],
        pickable: false,
      }));
      built.push(new ScatterplotLayer({
        id: 'earth-global-bim-hubs',
        data: GLOBAL_FLAGSHIP_REGIONS,
        getPosition: (r: { center: { lon: number; lat: number } }) => [r.center.lon, r.center.lat],
        radiusUnits: 'pixels',
        getRadius: 5.5,
        getFillColor: isNight ? [251, 191, 36, 250] : [180, 83, 9, 250],
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: 1.6,
        getLineColor: isNight ? [11, 14, 22, 245] : [247, 245, 240, 250],
        pickable: true,
        onClick: (info: { object?: { regionId: GlobalFlagshipRegionId } }) => {
          if (info.object) switchGlobalRegion(info.object.regionId, { band: 'L-2' });
        },
      }));
    }

    // 9. Selection halo ring
    const selPt = selectedCoords(selected);
    if (selPt && ScatterplotLayer) {
      built.push(new ScatterplotLayer({
        id: 'earth-selection-ring',
        data: [{ lon: selPt.lon, lat: selPt.lat }],
        getPosition: (d: { lon: number; lat: number }) => [d.lon, d.lat],
        radiusUnits: 'pixels',
        getRadius: 15,
        filled: false,
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: 2,
        getLineColor: isNight ? [249, 115, 22, 245] : [185, 56, 21, 245],
        pickable: false,
      }));
    }

    // 10. Crisp non-overlapping priority labels
    if (TextLayer && mapLabels.length > 0) {
      built.push(new TextLayer({
        id: 'earth-labels',
        data: mapLabels,
        characterSet: 'auto',
        getPosition: (d: { lon: number; lat: number }) => [d.lon, d.lat],
        getText: (d: { text: string }) => d.text,
        getSize: (d: { kind: string }) => (d.kind === 'selected' ? 13 : d.kind === 'celestial' ? 11 : 10.5),
        getColor: (d: { kind: string; id: string }) => {
          if (d.kind === 'selected') return isNight ? [253, 186, 116, 255] : [185, 56, 21, 255];
          if (d.id === 'cel:sun') return isNight ? [253, 224, 71, 250] : [180, 83, 9, 250];
          if (d.id === 'cel:moon') return isNight ? [226, 232, 240, 245] : [51, 65, 85, 245];
          return isNight ? [236, 240, 246, 240] : [22, 22, 20, 235];
        },
        getPixelOffset: [0, -14],
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontWeight: 600,
        outlineWidth: 3.5,
        outlineColor: isNight ? [11, 14, 22, 235] : [247, 245, 240, 235],
        pickable: false,
        updateTriggers: { getColor: [isNight] },
      }));
    }

    return built;
  }, [
    isEarthScale,
    temporalLayer,
    DeckGLComponent,
    layersModule,
    projection,
    isNight,
    theme,
    showGraticule,
    showCountries,
    showRoads,
    showDayNight,
    showCorridorPhase,
    showAirports,
    showRoutes,
    showDomainAnchors,
    countriesState,
    roadsState,
    cosmicFrame,
    epochMs,
    lineageState,
    forecastState,
    geotimeTracks,
    activeRealtimeData,
    livingClockMs,
    livingDelta.ripples,
    livingPulseEnabled,
    reducedMotion,
    showBotArcs,
    activeBotArcs,
    botEntriesById,
    selectedBotEntryId,
    selectedBotEntry,
    activeDomainShardsData,
    hojinShijoOverlay,
    synthPopOverlay,
    keshikiImageryOverlay,
    anchorEpochMs,
    vertexOpen,
    vertexTab,
    cosmicVertexResult,
    spatialFilter,
    radiusCenter,
    filteredRoutes,
    filteredAirports,
    filteredAnchors,
    impactedRouteSet,
    impactedAirportSet,
    selected,
    mapLabels,
    airportCountByIso,
    buildGlobeTransition,
    switchGlobalRegion,
    activeScaleBand,
    seamlessTiles.l05,
  ]);

  const deckViews = useMemo(() => {
    if (!coreModule) return undefined;
    const MapView = coreModule.MapView as (new (opts: Record<string, unknown>) => unknown) | undefined;
    const GlobeView = coreModule._GlobeView as (new (opts: Record<string, unknown>) => unknown) | undefined;
    if (projection === 'globe' && GlobeView) return [new GlobeView({ id: 'globe', resolution: 10 })];
    if (MapView) return [new MapView({ id: 'map', repeat: true })];
    return undefined;
  }, [coreModule, projection]);

  const headerControls = isSubEarthScale ? (
    <>
      {activeRegionId === 'jp-tokyo-marunouchi' ? (
        <select
          aria-label="Focus Tokyo Station object"
          data-testid="sub-earth-focus-select"
          defaultValue=""
          onChange={(e) => {
            if (e.target.value) handleSelectSubEarthObject(e.target.value);
            e.target.value = '';
          }}
        >
          <option value="">Inspect Tokyo Station object…</option>
          {TOKYO_QUICK_FOCUS_ITEMS.map((item) => (
            <option key={item.value} value={item.value}>{item.label}</option>
          ))}
        </select>
      ) : (
        <select
          aria-label="Focus Global BIM landmark"
          data-testid="sub-earth-focus-select"
          defaultValue=""
          onChange={(e) => {
            const val = e.target.value;
            if (val.startsWith('region:')) {
              switchGlobalRegion(val.slice(7) as GlobalRegionOrFallbackId, { band: 'L-2' });
            } else if (val) {
              handleSelectBimBuilding(val as GlobalBuildingId);
            }
            e.target.value = '';
          }}
        >
          <option value="">
            {activeRegionId === GLOBAL_FALLBACK_REGION_ID
              ? 'Inspect 195 Nations Bridge…'
              : 'Inspect ' + GLOBAL_CITY_UI_DESCRIPTORS[activeRegionId].cityNameEn + ' BIM…'}
          </option>
          {GLOBAL_FLAGSHIP_REGIONS.map((r) => (
            <optgroup key={r.regionId} label={GLOBAL_CITY_UI_DESCRIPTORS[r.regionId].globeAnchorLabel}>
              {r.buildingIds.map((bId) => (
                <option key={bId} value={bId}>{GLOBAL_BUILDING_SHORT_LABELS[bId]}</option>
              ))}
            </optgroup>
          ))}
        </select>
      )}
      <span className="atg-plane-status" data-testid="execution-plane-badge">
        <i className="atg-plane-dot" aria-hidden="true" />
        CLIENT SQL · 0 server calls
      </span>
    </>
  ) : isEarthScale ? (
    <>
      <select
        aria-label="Earth Map preset"
        data-testid="earth-preset-select"
        value={preset}
        onChange={(e) => focusPreset(e.target.value as MapPresetId)}
      >
        <option value="global-aviation-anchors">Global Aviation &amp; Anchors</option>
        <option value="japan-corridors">Japan Corridors</option>
        <option value="domain-anchors">Catalog Domain Anchors</option>
        <option value="all-airports">All Airports</option>
      </select>
      <select
        aria-label="Focus object"
        data-testid="earth-focus-select"
        defaultValue=""
        onChange={(e) => {
          focusObjectByKey(e.target.value);
          e.target.value = '';
        }}
      >
        <option value="">Focus hub / domain…</option>
        <optgroup label="Global 6-City BIM Hubs (Sub-Earth)">
          {GLOBAL_FLAGSHIP_REGIONS.map((r) => (
            <option key={r.regionId} value={'global-city:' + r.regionId}>
              {GLOBAL_CITY_UI_DESCRIPTORS[r.regionId].globeAnchorLabel}
            </option>
          ))}
        </optgroup>
        <optgroup label="Global Hubs & Domains">
          {QUICK_FOCUS_ITEMS.map((item) => (
            <option key={item.value} value={item.value}>{item.label}</option>
          ))}
        </optgroup>
      </select>
      <span className="atg-plane-status" data-testid="execution-plane-badge">
        <i className="atg-plane-dot" aria-hidden="true" />
        CLIENT SQL · 0 server calls
      </span>
    </>
  ) : (
    <>
      <select
        aria-label="Focus cosmic object"
        data-testid="cosmic-focus-select"
        defaultValue=""
        onChange={(e) => {
          const id = e.target.value;
          const found = cosmicSelectables.find((o) => o.id === id);
          if (found) setSelectedCosmic(found);
          e.target.value = '';
        }}
      >
        <option value="">{'Inspect ' + cosmicFrame.frame.shortLabel + ' object…'}</option>
        {cosmicSelectables.map((item) => (
          <option key={item.id} value={item.id}>{item.name}</option>
        ))}
      </select>
      <span className="atg-plane-status" data-testid="execution-plane-badge">
        <i className="atg-plane-dot" aria-hidden="true" />
        CLIENT SQL · 0 server calls
      </span>
    </>
  );

  // Build Object View link lists (outbound + inbound).
  const objectLinks = useMemo(() => {
    if (!isEarthScale || !selected) return { outbound: [] as Array<{ label: string; key: string }>, inbound: [] as Array<{ label: string; key: string }> };
    if (selected.kind === 'airport') {
      const incident = routesByAirport.get(selected.data.ident) ?? [];
      const outbound = incident.slice(0, 8).map((r) => {
        const peer = r.origin_ident === selected.data.ident ? r.dest_ident : r.origin_ident;
        const peerIata = r.origin_ident === selected.data.ident ? r.dest_iata : r.origin_iata;
        return { label: peerIata + ' (' + Math.round(r.distance_km) + ' km)', key: 'airport:' + peer };
      });
      const inbound = domainAnchorsList
        .filter((d) => d.hub_ident === selected.data.ident || (selected.data.iso === 'JP' && d.iso === 'JP'))
        .slice(0, 6)
        .map((d) => ({ label: d.domain_id, key: 'domain:' + d.domain_id }));
      return { outbound, inbound };
    }
    if (selected.kind === 'domain') {
      const outbound = selected.data.hub_ident
        ? [{ label: selected.data.hub_ident, key: 'airport:' + selected.data.hub_ident }]
        : [];
      const inbound = domainAnchorsList
        .filter((d) => d.domain_id !== selected.data.domain_id && d.iso === selected.data.iso)
        .slice(0, 6)
        .map((d) => ({ label: d.domain_id, key: 'domain:' + d.domain_id }));
      return { outbound, inbound };
    }
    if (selected.kind === 'route') {
      return {
        outbound: [
          { label: selected.data.origin_iata + ' · ' + selected.data.origin_name, key: 'airport:' + selected.data.origin_ident },
          { label: selected.data.dest_iata + ' · ' + selected.data.dest_name, key: 'airport:' + selected.data.dest_ident },
        ],
        inbound: [{ label: 'aviation domain', key: 'domain:aviation' }],
      };
    }
    if (selected.kind === 'seismic' || selected.kind === 'eonet' || selected.kind === 'station') {
      const hub = REALTIME_HUB_BY_ID.get(selected.data.nearestHubId);
      const outbound: Array<{ label: string; key: string }> = hub
        ? [{ label: 'near-hub: ' + hub.icao + ' (' + Math.round(selected.data.nearestHubDistanceKm) + ' km)', key: 'airport:' + hub.icao }]
        : [];
      const inbound = selected.kind === 'station' && activeRealtimeData?.spaceWeather
        ? [{ label: 'monitored-by: NOAA SWPC (' + activeRealtimeData.spaceWeather.gScale + ')', key: '' }]
        : [];
      return { outbound, inbound };
    }
    if (selected.kind === 'domain-entity') {
      const shardLinks = activeDomainShardsData?.links ?? [];
      const outbound = shardLinks
        .filter((l) => l.fromId === selected.data.id || l.toId === selected.data.id)
        .slice(0, 6)
        .map((l) => ({
          label: (l.fromId === selected.data.id ? l.toLabel : l.fromLabel) + (l.currencyPair ? ' · ' + l.currencyPair : ''),
          key: 'domain-entity:' + (l.fromId === selected.data.id ? l.toId : l.fromId),
        }));
      return { outbound, inbound: [] as Array<{ label: string; key: string }> };
    }
    if (selected.kind !== 'country') return { outbound: [], inbound: [] };
    const localAirports = airportsList
      .filter((a) => a.iso === selected.data.iso)
      .slice(0, 8)
      .map((a) => ({ label: a.iata ?? a.ident, key: 'airport:' + a.ident }));
    const localDomains = domainAnchorsList
      .filter((d) => d.iso === selected.data.iso)
      .map((d) => ({ label: d.domain_id, key: 'domain:' + d.domain_id }));
    return { outbound: localAirports, inbound: localDomains };
  }, [isEarthScale, selected, routesByAirport, airportsList, domainAnchorsList, activeRealtimeData, activeDomainShardsData]);

  const activeFallbackCountryEntry = useMemo(() => {
    if (!global195Bridge) return null;
    return global195Bridge.countries.find((c) => c.iso2 === fallbackCountryIso2)
      ?? global195Bridge.countries.find((c) => c.iso2 === 'DE')
      ?? global195Bridge.countries[0]
      ?? null;
  }, [global195Bridge, fallbackCountryIso2]);

  const filteredFallbackCountries = useMemo(() => {
    if (!global195Bridge) return [];
    const q = fallbackCountryQuery.trim().toLowerCase();
    if (!q) {
      const sampleOrder = ['DE', 'BR', 'EG', 'KE', 'IN', 'KR', 'AE', 'CH', 'CA', 'MX', 'NL', 'ES', 'IT', 'ZA', 'NZ', 'VA', 'PS'];
      const prioritized = sampleOrder
        .map((iso) => global195Bridge.countries.find((c) => c.iso2 === iso))
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
      return prioritized;
    }
    return global195Bridge.countries
      .filter((c) => c.nameEn.toLowerCase().includes(q) || c.iso2.toLowerCase().includes(q) || c.m49.includes(q))
      .slice(0, 24);
  }, [global195Bridge, fallbackCountryQuery]);

  const bimDrawerVisible = activeRegionId !== GLOBAL_FALLBACK_REGION_ID
    && (activeScaleBand === 'L-2.5' || activeScaleBand === 'L-3')
    && selectedBimBuildingId !== null;
  const matchedL2BimBuildingId = focusedSubEarthRid ? resolvePilotBuildingIdFromFocus(focusedSubEarthRid) : null;

  const fallback195Card = isSubEarthScale && activeRegionId === GLOBAL_FALLBACK_REGION_ID ? (
    <aside
      className="yv-earth-object-drawer yv-sub-earth-drawer yv-bim-drawer"
      data-testid="global-195-bridge-card"
      aria-label="195-Country Universal Bridge"
    >
      <div className="yv-bim-drawer-header">
        <div className="yv-earth-drawer-head">
          <span className="yv-earth-type-badge">:sekai-bim/CountryBridge · 195 Nations</span>
          <button
            type="button"
            className="atg-icon-close"
            aria-label="Return to Tokyo Hub"
            onClick={() => switchGlobalRegion('jp-tokyo-marunouchi', { band: 'L-2' })}
          >
            ×
          </button>
        </div>
        <h2>195-Country Universal BIM Bridge</h2>
        <p className="yv-earth-rid">UN M49 / ISO 3166-1 · 193 Members + 2 Observers (VA, PS)</p>
        <div className="yv-sub-earth-badges" style={{ marginBottom: '0.45rem' }}>
          <span className="yv-sub-earth-ok" data-testid="bridge-195-sha256-badge">
            {global195Bridge ? '2-pin SHA-256 ✓ (3.5 KiB gz)' : 'verifying 3.5 KiB bridge…'}
          </span>
          <span className="yv-sub-earth-ok">
            {`Flagship loaded: ${globalLoadedRegionIdsRef.current.size} / 6`}
          </span>
        </div>
      </div>

      <div className="yv-bim-tab-body">
        <p className="yv-earth-sec-title">Universal Interoperability Contract</p>
        <table className="yv-earth-infobox">
          <tbody>
            <tr><th>BIM / Info Mgmt</th><td>ISO 19650 · IFC 4.3</td></tr>
            <tr><th>MEP / Commodity</th><td>Brick Schema 1.3 · UNSPSC v26</td></tr>
            <tr><th>Corporate ID</th><td>ISO 17442 GLEIF LEI (mod-97)</td></tr>
            <tr><th>Spatial Tiling</th><td>Overture Maps Buildings + H3</td></tr>
          </tbody>
        </table>

        {activeFallbackCountryEntry ? (
          <>
            <p className="yv-earth-sec-title">Active Non-Flagship Country Route</p>
            <div className="yv-bim-card-item" data-testid="bridge-195-active-country">
              <div className="yv-bim-card-top">
                <span className="yv-bim-ifc-chip">{`${activeFallbackCountryEntry.iso2} · M49 ${activeFallbackCountryEntry.m49}`}</span>
                <strong>{activeFallbackCountryEntry.nameEn}</strong>
                <span className="yv-sub-earth-mono">{activeFallbackCountryEntry.unStatus}</span>
              </div>
              <p className="yv-bim-mini-note">
                {`Macro Region: ${activeFallbackCountryEntry.macroRegion} · Nearest Flagship Hub: ${GLOBAL_CITY_UI_DESCRIPTORS[activeFallbackCountryEntry.hubRegionId].globeAnchorLabel}`}
              </p>
            </div>
          </>
        ) : null}

        <p className="yv-earth-sec-title" style={{ marginTop: '0.45rem' }}>
          {`UN 195-Country Lookup (${global195Bridge?.countryCount ?? 195} states)`}
        </p>
        <input
          type="search"
          className="yv-bridge-195-search"
          data-testid="bridge-195-search"
          value={fallbackCountryQuery}
          placeholder="Search ISO2 / M49 / Country (e.g. Germany, DE, Brazil, Egypt, Kenya)…"
          onChange={(e) => setFallbackCountryQuery(e.target.value)}
        />
        <div className="yv-bridge-195-list">
          {filteredFallbackCountries.map((c) => {
            const active = c.iso2 === fallbackCountryIso2;
            const hubLabel = GLOBAL_CITY_UI_DESCRIPTORS[c.hubRegionId].switcherLabel;
            return (
              <button
                key={c.iso2}
                type="button"
                className={active ? 'yv-bridge-country-row yv-bridge-country-row-active' : 'yv-bridge-country-row'}
                onClick={() => {
                  setFallbackCountryIso2(c.iso2);
                  const pt = FALLBACK_COUNTRY_SAMPLE_COORDS[c.iso2];
                  if (pt) {
                    setCameraCommandTarget({ longitude: pt.lon, latitude: pt.lat, zoom: 3.6, pitch: 0, bearing: 0, animate: true });
                    setCameraCommandNonce((n) => n + 1);
                  }
                }}
              >
                <span><strong>{`${c.iso2} · ${c.nameEn}`}</strong>{` (M49 ${c.m49})`}</span>
                <span className="yv-sub-earth-mono">{`→ ${hubLabel}`}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="yv-earth-action-grid yv-bim-drawer-footer">
        <button
          type="button"
          className="yv-earth-action-btn yv-earth-action-primary"
          data-testid="bridge-195-jump-nearest-hub"
          onClick={() => {
            const hubId = activeFallbackCountryEntry?.hubRegionId ?? 'fr-paris-ladefense';
            const ui = GLOBAL_CITY_UI_DESCRIPTORS[hubId];
            switchGlobalRegion(hubId, { band: 'L-2.5', buildingId: ui.defaultBuildingId });
          }}
        >
          {`Jump → ${GLOBAL_CITY_UI_DESCRIPTORS[activeFallbackCountryEntry?.hubRegionId ?? 'fr-paris-ladefense'].switcherLabel}`}
        </button>
        <button
          type="button"
          className="yv-earth-action-btn"
          data-testid="bridge-195-jump-tokyo"
          onClick={() => switchGlobalRegion('jp-tokyo-marunouchi', { band: 'L-2' })}
        >
          Tokyo Parity
        </button>
        <a
          className="yv-earth-action-btn"
          href="/wiki?domain=sekai-tatemono-bim&id=iso19650-gleif-lei-195-crosswalk"
        >
          Wiki →
        </a>
      </div>
    </aside>
  ) : null;

  const activeLivingSqlCell = useMemo(() => {
    if (selectedBotEntry) {
      return buildActivityEntrySqlCell(selectedBotEntry);
    }
    if (isEarthScale && selected) {
      const sources = activeRealtimeData?.sources ?? [];
      if (selected.kind === 'seismic') {
        return buildPointClickSqlCell({
          kind: 'seismic',
          id: selected.data.id,
          title: selected.data.title,
          sources,
        });
      }
      if (selected.kind === 'eonet') {
        return buildPointClickSqlCell({
          kind: 'eonet',
          id: selected.data.id,
          title: selected.data.title,
          sources,
        });
      }
      if (selected.kind === 'station') {
        return buildPointClickSqlCell({
          kind: 'station',
          id: selected.data.id,
          name: selected.data.name,
          epoch: selected.data.epoch,
          sources,
        });
      }
      return null;
    }
    if (isSubEarthScale && focusedSubEarthRid && activeRegionId === 'jp-tokyo-marunouchi') {
      const ep = (subEarthTraversal?.root.epistemicStatus ?? subEarthSelectedMeta?.streetObj?.epistemicStatus) === 'hypothesis'
        ? 'hypothesis' as const
        : 'observed' as const;
      return buildPointClickSqlCell({
        kind: 'sub-earth',
        rid: focusedSubEarthRid,
        label: subEarthTraversal?.root.labelJa ?? subEarthSelectedMeta?.label ?? focusedSubEarthRid,
        epistemicStatus: ep,
        dynamicFreshness: dynamicSnapshot?.freshness ?? null,
      });
    }
    return null;
  }, [selectedBotEntry, isEarthScale, selected, activeRealtimeData, isSubEarthScale, focusedSubEarthRid, activeRegionId, subEarthTraversal, subEarthSelectedMeta, dynamicSnapshot?.freshness]);

  // Keep SQL drawer text synchronized when clicking a new point (never overwrites manual edits).
  useEffect(() => {
    if (!activeLivingSqlCell) {
      lastSyncedSqlTargetRef.current = null;
      return;
    }
    if (lastSyncedSqlTargetRef.current === activeLivingSqlCell.rid) return;
    lastSyncedSqlTargetRef.current = activeLivingSqlCell.rid;
    setSqlText(activeLivingSqlCell.sql);
    if (sqlOpen) {
      runClientSql(activeLivingSqlCell.sql);
    }
  }, [activeLivingSqlCell, sqlOpen, runClientSql]);

  const livingSqlCellView = activeLivingSqlCell ? (
    <section className="yv-living-sql-cell" data-testid="living-sql-delta-cell" aria-label="Ontology SQL delta cell">
      <div className="yv-living-sql-head">
        <span>Ontology SQL 差分セル</span>
        <span
          className={
            activeLivingSqlCell.provenance === 'pinned-fallback'
              ? 'yv-living-prov-badge yv-living-prov-fallback'
              : activeLivingSqlCell.provenance === 'hypothesis'
                ? 'yv-living-prov-badge yv-living-prov-hypothesis'
                : 'yv-living-prov-badge'
          }
          data-testid="living-sql-provenance"
        >
          {activeLivingSqlCell.provenanceLabel}
        </span>
      </div>
      <pre className="yv-living-sql-pre">{activeLivingSqlCell.sql}</pre>
      <div className="yv-living-sql-meta">
        <span>{activeLivingSqlCell.note} · 0 server SQL calls</span>
        <button
          type="button"
          className="yv-earth-link-chip"
          data-testid="living-sql-run-btn"
          onClick={() => {
            setSqlText(activeLivingSqlCell.sql);
            setSqlOpen(true);
            runClientSql(activeLivingSqlCell.sql);
          }}
        >
          {'SQL 実行 ▷'}
        </button>
      </div>
    </section>
  ) : null;

  const subEarthObjectView = fallback195Card ? fallback195Card : bimDrawerVisible ? (
    <BuildingBimDrawer
      pack={activeBimPack}
      globalBuilding={activeGlobalBuilding}
      status={bimPackStatus}
      error={bimPackError}
      activeTab={bimDrawerTab}
      onChangeTab={setBimDrawerTab}
      onClose={() => handleSelectBimBuilding(null)}
      onOpenVertexScenario={(scn) => {
        setSubEarthVertexScenario(scn);
        setVertexOpen(true);
      }}
      onRun8HopSql={() => {
        const sql = activeGlobalBuilding ? GLOBAL_BIM_SQL_PRESETS[0]!.sql : BUILDING_BIM_SQL_PRESETS[0]!.sql;
        setSqlOpen(true);
        setSqlText(sql);
        const w = ensureSqlWorker();
        if (w && (activeBimPack || activeGlobalBuilding)) {
          w.postMessage({
            type: 'update-building-bim-datasets',
            buildingBimPack: activeBimPack ?? null,
            globalBuildingRecord: activeGlobalBuilding ?? null,
          });
        }
        void runClientSqlAsync(sql);
      }}
    />
  ) : isSubEarthScale && focusedSubEarthRid ? (
    <aside className="yv-earth-object-drawer yv-sub-earth-drawer" data-testid="earth-object-view" aria-label="Sub-Earth 7-Hop Object View">
      <div className="yv-earth-drawer-head">
        <span className="yv-earth-type-badge">
          {subEarthTraversal?.root.kotobaType ?? subEarthSelectedMeta?.kind ?? 'SubEarthObject'}
        </span>
        <button
          type="button"
          className="atg-icon-close"
          aria-label="Close Object View"
          onClick={() => {
            setFocusedSubEarthRid(null);
            setSubEarthSelectedMeta(null);
          }}
        >
          ×
        </button>
      </div>
      <h2>
        {subEarthTraversal?.root.labelJa
          ?? subEarthSelectedMeta?.building?.nameJa
          ?? subEarthSelectedMeta?.streetObj?.labelJa
          ?? subEarthSelectedMeta?.label
          ?? focusedSubEarthRid.split('.').pop()}
      </h2>
      <p className="yv-earth-rid">{focusedSubEarthRid}</p>
      <div className="yv-sub-earth-badges" style={{ marginBottom: '0.42rem' }}>
        <span
          className={
            (subEarthTraversal?.root.epistemicStatus ?? subEarthSelectedMeta?.streetObj?.epistemicStatus) === 'hypothesis'
              ? 'yv-epistemic-badge yv-epistemic-hypothesis'
              : 'yv-epistemic-badge yv-epistemic-observed'
          }
          data-testid="sub-earth-epistemic-badge"
        >
          {(subEarthTraversal?.root.epistemicStatus ?? subEarthSelectedMeta?.streetObj?.epistemicStatus) === 'hypothesis'
            ? 'hypothesis · observedPromotionForbidden'
            : 'observed'}
        </span>
        <span className="yv-sub-earth-ok">
          {subEarthGraphState.status === 'ready' ? '2-pin SHA-256 ✓' : subEarthGraphState.status === 'error' ? 'L-4 ERR' : 'L-4 loading…'}
        </span>
        <span className="yv-epistemic-badge">
          {subEarthGeoState.data?.piiGateBadgeStatus ?? 'redacted-verified'}
        </span>
      </div>

      {subEarthTraversal?.root.epistemicStatus === 'hypothesis' && subEarthTraversal.root.falsifiers ? (
        <ul className="yv-falsifier-list">
          {subEarthTraversal.root.falsifiers.map((f) => (
            <li key={f}>{'Falsifier: ' + f}</li>
          ))}
        </ul>
      ) : null}

      <table className="yv-earth-infobox">
        <tbody>
          {subEarthTraversal?.root.labelEn ? (
            <tr><th>English</th><td>{subEarthTraversal.root.labelEn}</td></tr>
          ) : null}
          {subEarthTraversal?.root.unspscCode ? (
            <tr><th>UNSPSC v26</th><td>{subEarthTraversal.root.unspscCode}</td></tr>
          ) : null}
          {subEarthTraversal?.root.corporateNumber ? (
            <tr><th>法人番号 (NTA)</th><td>{subEarthTraversal.root.corporateNumber}</td></tr>
          ) : null}
          {subEarthTraversal?.root.lawId ? (
            <tr><th>e-Gov LawId</th><td>{`${subEarthTraversal.root.lawId} (${subEarthTraversal.root.articleRef ?? ''})`}</td></tr>
          ) : null}
          {subEarthSelectedMeta?.building ? (
            <>
              <tr><th>PLATEAU GML</th><td>{subEarthSelectedMeta.building.plateauGmlId}</td></tr>
              <tr><th>Height / Floors</th><td>{`${subEarthSelectedMeta.building.heightMeters}m · ${subEarthSelectedMeta.building.floorsAboveGround}F (${subEarthSelectedMeta.building.zoningCode})`}</td></tr>
            </>
          ) : null}
          <tr>
            <th>Client SQL</th>
            <td>{`${subEarthSqlRowCount} rows · 0 server SQL calls`}</td>
          </tr>
          <tr>
            <th>Summary</th>
            <td>{subEarthTraversal?.root.summary ?? 'On-demand L-4 semantic graph loading…'}</td>
          </tr>
        </tbody>
      </table>

      {subEarthTraversal ? (
        <div data-testid="sub-earth-6domain-hops">
          <p className="yv-earth-sec-title" style={{ marginTop: '0.4rem' }}>
            {`7-Hop Cross-Domain Graph (${subEarthTraversal.visitedNodes.length} nodes · ${subEarthTraversal.domainsReached.length} domains)`}
          </p>
          {DYNAMIC_MOBILITY_GRAPH_DOMAINS.map((domainKey) => {
            const items = subEarthTraversal.visitedNodes.filter((v) => v.node.domain === domainKey);
            if (items.length === 0) return null;
            const ordered = domainKey === 'legal-statute'
              ? [...items].sort((a, b) => {
                  const score = (rid: string) =>
                    rid.endsWith('statute-rvva-art63-2') ? 0
                      : rid.endsWith('statute-vcl-art3') ? 1
                        : rid.endsWith('statute-rta-art77') ? 2
                          : 3;
                  return score(a.node.rid) - score(b.node.rid);
                })
              : domainKey === 'construction' || domainKey === 'mobility-vehicle'
                ? [...items].sort((a, b) => (a.node.epistemicStatus === 'hypothesis' ? 0 : 1) - (b.node.epistemicStatus === 'hypothesis' ? 0 : 1))
                : items;
            const visible = ordered.slice(0, 2);
            const moreCount = Math.max(0, ordered.length - visible.length);
            return (
              <div key={domainKey} className="yv-hop-domain-group" data-testid={'hop-domain-' + domainKey}>
                <div className="yv-hop-domain-title">
                  <span style={{ color: DYNAMIC_DOMAIN_COLORS[domainKey] }}>
                    {DYNAMIC_DOMAIN_LABELS[domainKey]}
                  </span>
                  <span className="yv-sub-earth-mono">{moreCount > 0 ? `${items.length} (+${moreCount})` : items.length}</span>
                </div>
                <div className="yv-earth-link-chips">
                  {visible.map(({ hop, node }) => (
                    <button
                      key={node.rid}
                      type="button"
                      className="yv-earth-link-chip"
                      title={`${node.summary} (${node.kotobaType})`}
                      onClick={() => handleSelectSubEarthObject(node.rid, { label: node.labelJa, kind: node.kotobaType })}
                    >
                      <span className={node.epistemicStatus === 'hypothesis' ? 'yv-hop-badge yv-hop-badge-hyp' : 'yv-hop-badge'}>
                        {'H' + hop}
                      </span>
                      {node.labelJa.length > 20 ? node.labelJa.slice(0, 19) + '…' : node.labelJa}
                      {node.corporateNumber ? ' [' + node.corporateNumber.slice(0, 4) + '…]' : ''}
                      {node.unspscCode && !node.labelJa.includes(node.unspscCode) ? ' [' + node.unspscCode + ']' : ''}
                      {node.lawId && node.articleRef ? ' (' + node.articleRef + ')' : ''}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : subEarthGraphState.status === 'error' ? (
        <p className="yv-earth-pop-note" style={{ color: '#b93815' }}>{subEarthGraphState.error}</p>
      ) : null}

      <div className="yv-earth-action-grid">
        {matchedL2BimBuildingId && activeScaleBand === 'L-2' ? (
          <button
            type="button"
            className="yv-earth-action-btn yv-earth-action-primary"
            data-testid="open-bim-slice-l25"
            onClick={() => {
              switchScaleBand('L-2.5');
              handleSelectBimBuilding(matchedL2BimBuildingId);
            }}
          >
            3D BIM スライス (L-2.5)
          </button>
        ) : (
          <button
            type="button"
            className="yv-earth-action-btn yv-earth-action-primary"
            data-testid="object-open-vertex"
            onClick={() => {
              setSubEarthVertexScenario('compound-rain-event-roadwork');
              setVertexOpen(true);
              void ensureTokyoSemanticGraph();
            }}
          >
            複合 What-if
          </button>
        )}
        <a
          className="yv-earth-action-btn"
          data-testid="object-open-wiki"
          href={subEarthTraversal?.wikiUrl
            ? subEarthTraversal.wikiUrl
            : '/wiki?domain=' + (
                /vehicle|weather|flow-mesh|ridership-|ug-|event-|traffic-|recall-/.test(focusedSubEarthRid)
                  ? 'tokyo-dynamic-mobility'
                  : 'tokyo-station-twin'
              ) + '&rid=' + encodeURIComponent(focusedSubEarthRid)}
        >
          {'Open in Object Wiki →'}
        </a>
      </div>
      {livingSqlCellView}
    </aside>
  ) : null;

  const objectView = isSubEarthScale ? subEarthObjectView : selectedCosmic ? (
    <aside className="yv-earth-object-drawer" data-testid="earth-object-view" aria-label="Object View">
      <div className="yv-earth-drawer-head">
        <span className="yv-earth-type-badge">{selectedCosmic.objectType}</span>
        <button type="button" className="atg-icon-close" aria-label="Close Object View" onClick={() => setSelectedCosmic(null)}>×</button>
      </div>
      <h2>{selectedCosmic.name}</h2>
      <p className="yv-earth-rid">{selectedCosmic.rid}</p>
      <table className="yv-earth-infobox">
        <tbody>
          <tr><th>Frame</th><td>{selectedCosmic.frameId}</td></tr>
          <tr><th>Coordinates</th><td>{selectedCosmic.coordinatesLabel}</td></tr>
          <tr><th>Epistemic</th><td><span className="yv-epistemic-badge">{selectedCosmic.epistemicStatus}</span></td></tr>
          <tr><th>t_phys</th><td>{cosmicFrame.formattedTime}</td></tr>
          <tr><th>t_ledger</th><td>{ledgerObservedAt.slice(0, 19) + 'Z'}</td></tr>
          {selectedCosmic.metrics.map(([k, v]) => (
            <tr key={k}><th>{k}</th><td>{v}</td></tr>
          ))}
          {selectedCosmic.ipfsCid ? (
            <tr>
              <th>/ipfs Block</th>
              <td>
                <span className="yv-catalog-verified-badge">
                  {'SHA-256 ✓ (2-pin)'}
                </span>
                <div style={{ fontSize: '0.62rem', marginTop: '0.18rem', wordBreak: 'break-all' }}>
                  {selectedCosmic.ipfsUrl ?? ('/ipfs/' + selectedCosmic.ipfsCid)}
                </div>
              </td>
            </tr>
          ) : null}
          <tr><th>Provenance</th><td>{selectedCosmic.provenance}</td></tr>
        </tbody>
      </table>
      <p className="yv-earth-pop-note">{selectedCosmic.note}</p>
      <div className="yv-earth-action-grid">
        {selectedCosmic.childScale ? (
          <button
            type="button"
            className="yv-earth-action-btn yv-earth-action-primary"
            data-testid="cosmic-zoom-in-btn"
            onClick={() => switchScale(selectedCosmic.childScale!)}
          >
            {'Zoom In → ' + COSMIC_REFERENCE_FRAMES[selectedCosmic.childScale].label}
          </button>
        ) : null}
        {selectedCosmic.parentScale ? (
          <button
            type="button"
            className="yv-earth-action-btn"
            data-testid="cosmic-zoom-out-btn"
            onClick={() => switchScale(selectedCosmic.parentScale!)}
          >
            {'Zoom Out → ' + COSMIC_REFERENCE_FRAMES[selectedCosmic.parentScale].label}
          </button>
        ) : null}
        <button
          type="button"
          className="yv-earth-action-btn"
          data-testid="cosmic-return-earth-btn"
          onClick={() => {
            setProjection('globe');
            switchScale('earth');
          }}
        >
          Return to Earth 3D
        </button>
      </div>
    </aside>
  ) : selected ? (
    <aside className="yv-earth-object-drawer" data-testid="earth-object-view" aria-label="Object View">
      <div className="yv-earth-drawer-head">
        <span className="yv-earth-type-badge">
          {selected.kind === 'airport'
            ? 'Airport'
            : selected.kind === 'route'
              ? 'AviationCorridor'
              : selected.kind === 'domain'
                ? 'DomainAnchor'
                : selected.kind === 'lineage'
                  ? 'Shisouka · Lineage'
                  : selected.kind === 'forecast'
                    ? (selected.data.epistemic_state === 'observed-outcome' ? 'ObservedOutcome' : 'ForecastHypothesis')
                    : selected.kind === 'geotime'
                      ? 'GeoTimeTrack'
                      : selected.kind === 'seismic'
                        ? ':realtime/SeismicEvent'
                        : selected.kind === 'eonet'
                          ? ':realtime/EarthEvent'
                          : selected.kind === 'station'
                            ? ':realtime/OrbitalStation'
                            : selected.kind === 'domain-entity'
                              ? selected.data.domainKey + ' · ' + selected.data.entityType
                              : selected.kind === 'synthpop-country'
                                ? 'synthetic-population · ' + selected.data.indicatorId
                                : selected.kind === 'hojin-point'
                                ? 'hojin-chishiki · ' + selected.data.entityKind
                                : selected.kind === 'shijo-venue'
                                  ? 'shijo-chishiki · ' + selected.data.kind
                                  : selected.kind === 'shijo-country'
                                    ? 'shijo-chishiki · country-issuer-cluster'
                                    : selected.kind === 'keshiki-object'
                                      ? 'keshiki · DetectedObjectHypothesis'
                                      : 'Country'}
        </span>
        <button type="button" className="atg-icon-close" aria-label="Close Object View" onClick={() => setSelected(null)}>×</button>
      </div>
      <h2>
        {selected.kind === 'airport'
          ? selected.data.name
          : selected.kind === 'route'
            ? selected.data.origin_iata + ' ↔ ' + selected.data.dest_iata
            : selected.kind === 'domain'
              ? selected.data.display_name
              : selected.kind === 'lineage'
                ? selected.data.name_en
                : selected.kind === 'forecast'
                  ? selected.data.region_label
                  : selected.kind === 'geotime'
                    ? selected.data.label
                    : selected.kind === 'seismic'
                      ? selected.data.title
                      : selected.kind === 'eonet'
                        ? selected.data.title
                        : selected.kind === 'station'
                          ? selected.data.name
                          : selected.kind === 'domain-entity'
                            ? selected.data.name
                            : selected.kind === 'hojin-point'
                              ? selected.data.name
                              : selected.kind === 'shijo-venue'
                                ? selected.data.name + ' (' + selected.data.mic + ')'
                                : selected.kind === 'shijo-country'
                                  ? selected.data.name + ' (' + selected.data.iso2 + ')'
                                  : selected.kind === 'keshiki-object'
                                    ? selected.data.objectClass + ' (' + selected.data.objectId + ')'
                                    : selected.data.name}
      </h2>
      <p className="yv-earth-rid">
        {'ri.ontology.yataverse.' + selected.kind + '.' + selected.id}
      </p>
      <table className="yv-earth-infobox">
        <tbody>
          {selected.kind === 'airport' ? (
            <>
              <tr><th>IATA / ICAO</th><td>{(selected.data.iata ?? '—') + ' / ' + (selected.data.icao ?? '—')}</td></tr>
              <tr><th>Location</th><td>{selected.data.city ? selected.data.city + ', ' + selected.data.country_name : selected.data.country_name}</td></tr>
              <tr><th>WGS-84</th><td>{selected.data.lat.toFixed(4) + ', ' + selected.data.lon.toFixed(4)}</td></tr>
              <tr><th>Type</th><td>{selected.data.airport_type}</td></tr>
              <tr><th>Corridors</th><td>{selected.data.route_degree}</td></tr>
              <tr><th>Provenance</th><td>ontology/koku-sekai/kuko.json</td></tr>
            </>
          ) : selected.kind === 'route' ? (
            <>
              <tr><th>Origin</th><td>{selected.data.origin_iata + ' (' + selected.data.origin_ident + ')'}</td></tr>
              <tr><th>Destination</th><td>{selected.data.dest_iata + ' (' + selected.data.dest_ident + ')'}</td></tr>
              <tr><th>Great Circle</th><td>{selected.data.distance_km.toFixed(1) + ' km'}</td></tr>
              <tr><th>Carriers</th><td>{selected.data.carrier_count + ' (' + selected.data.carriers + ')'}</td></tr>
              <tr><th>Kind</th><td>{selected.data.route_kind}</td></tr>
              <tr><th>Provenance</th><td>ontology/koku-sekai/koro-jp.json</td></tr>
            </>
          ) : selected.kind === 'domain' ? (
            <>
              <tr><th>Anchor</th><td>{selected.data.anchor_label}</td></tr>
              <tr><th>Anchor Kind</th><td>{selected.data.anchor_kind}</td></tr>
              <tr><th>WGS-84</th><td>{selected.data.lat.toFixed(4) + ', ' + selected.data.lon.toFixed(4)}</td></tr>
              <tr><th>Queryability</th><td>{selected.data.queryability}</td></tr>
              <tr><th>Entities</th><td>{selected.data.entity_count !== null ? selected.data.entity_count.toLocaleString('en-US') : 'unmeasured'}</td></tr>
              <tr><th>Source Ref</th><td>{selected.data.source_ref}</td></tr>
            </>
          ) : selected.kind === 'lineage' ? (
            <>
              <tr><th>Name (JA)</th><td>{selected.data.name_ja}</td></tr>
              <tr><th>Lineage</th><td>{selected.data.primary_keifu_id}</td></tr>
              <tr><th>validFrom / To</th><td>{`${selected.data.birth_year} → ${selected.data.death_year ?? 'present'}`}</td></tr>
              <tr><th>Status @ t_phys</th><td><span className={selected.data.isContemporaneous ? 'yv-epistemic-badge yv-epistemic-hypothesis' : 'yv-epistemic-badge yv-epistemic-observed'}>{selected.data.isContemporaneous ? 'contemporaneous' : 'transmitted-heritage'}</span></td></tr>
              <tr><th>Region</th><td>{`${selected.data.region_label} (${selected.data.coord_basis})`}</td></tr>
              <tr><th>Contribution</th><td>{selected.data.core_contribution}</td></tr>
              <tr><th>Snapshot CID</th><td><span className="yv-catalog-verified-badge">{selected.data.basis_cid.slice(0, 14) + '… ✓'}</span></td></tr>
            </>
          ) : selected.kind === 'forecast' ? (
            <>
              <tr><th>Question</th><td>{selected.data.question}</td></tr>
              <tr><th>Epistemic</th><td><span className={selected.data.epistemic_state === 'forecast-hypothesis' ? 'yv-epistemic-badge yv-epistemic-hypothesis' : 'yv-epistemic-badge yv-epistemic-observed'}>{selected.data.epistemic_state}</span></td></tr>
              <tr><th>Predicted</th><td>{selected.data.predicted_probability !== null ? `${selected.data.predicted_probability}%` : 'unmeasured'}{selected.data.predicted_value !== null ? ` (val ${selected.data.predicted_value})` : ''}</td></tr>
              <tr><th>Outcome</th><td>{selected.data.outcome_result ?? 'open-awaiting-outcome'}{selected.data.numeric_delta !== null ? ` · Δ=${selected.data.numeric_delta}` : ''}</td></tr>
              <tr><th>Brier</th><td>{selected.data.brier_contribution !== null ? selected.data.brier_contribution.toFixed(4) : 'null (unscored)'}</td></tr>
              <tr><th>JUN-1876</th><td>{`${selected.data.jun1876_status} · proposalOnly`}</td></tr>
              <tr><th>validFrom / To</th><td>{`${new Date(selected.data.valid_from_ms).toISOString().slice(0, 10)} → ${new Date(selected.data.horizon_ms).toISOString().slice(0, 10)}`}</td></tr>
              <tr><th>Snapshot CID</th><td><span className="yv-catalog-verified-badge">{selected.data.basis_cid.slice(0, 14) + '…'}</span></td></tr>
            </>
          ) : selected.kind === 'geotime' ? (
            <>
              <tr><th>Corridor</th><td>{`${selected.data.origin_label} → ${selected.data.dest_label}`}</td></tr>
              <tr><th>Kind</th><td>{selected.data.corridor_kind}</td></tr>
              <tr><th>Position @ t_phys</th><td>{`${selected.data.current_lat.toFixed(3)}, ${selected.data.current_lon.toFixed(3)}`}</td></tr>
              <tr><th>Phase</th><td>{`${Math.round(selected.data.phase * 100)}% (${selected.data.distance_km.toLocaleString('en-US')} km)`}</td></tr>
              <tr><th>Provenance</th><td>analytical-track (NOT live ADS-B)</td></tr>
            </>
          ) : selected.kind === 'seismic' ? (
            <>
              <tr><th>Magnitude</th><td>{'M ' + selected.data.magnitude.toFixed(2)}</td></tr>
              <tr><th>Depth</th><td>{selected.data.depthKm !== null ? selected.data.depthKm.toFixed(1) + ' km' : 'unmeasured'}</td></tr>
              <tr><th>WGS-84</th><td>{selected.data.lat.toFixed(4) + ', ' + selected.data.lon.toFixed(4)}</td></tr>
              <tr><th>Nearest Hub</th><td>{selected.data.nearestHubId + ' (' + Math.round(selected.data.nearestHubDistanceKm) + ' km)'}</td></tr>
              <tr><th>Occurred At</th><td>{selected.data.occurredAt.slice(0, 19) + 'Z'}</td></tr>
              <tr><th>Provenance</th><td>{resolveFeedProvenance(activeRealtimeData?.sources ?? [], 'usgs-earthquakes') === 'pinned-fallback' ? 'pinned-fallback (補完)' : 'observed (live)'}</td></tr>
              <tr><th>License</th><td>{selected.data.license}</td></tr>
            </>
          ) : selected.kind === 'eonet' ? (
            <>
              <tr><th>Category</th><td>{selected.data.categoryTitle}</td></tr>
              <tr><th>WGS-84</th><td>{selected.data.lat.toFixed(4) + ', ' + selected.data.lon.toFixed(4)}</td></tr>
              <tr><th>Magnitude</th><td>{selected.data.magnitudeValue !== null ? `${selected.data.magnitudeValue} ${selected.data.magnitudeUnit ?? ''}` : '—'}</td></tr>
              <tr><th>Nearest Hub</th><td>{selected.data.nearestHubId + ' (' + Math.round(selected.data.nearestHubDistanceKm) + ' km)'}</td></tr>
              <tr><th>Observed At</th><td>{selected.data.eventDate.slice(0, 19) + 'Z'}</td></tr>
              <tr><th>Provenance</th><td>{resolveFeedProvenance(activeRealtimeData?.sources ?? [], 'nasa-eonet') === 'pinned-fallback' ? 'pinned-fallback (補完)' : 'observed (live)'}</td></tr>
              <tr><th>License</th><td>{selected.data.license}</td></tr>
            </>
          ) : selected.kind === 'station' ? (
            <>
              <tr><th>NORAD ID</th><td>{selected.data.noradCatId + ' (' + selected.data.objectId + ')'}</td></tr>
              <tr><th>Sub-satellite</th><td>{selected.data.lat.toFixed(3) + ', ' + selected.data.lon.toFixed(3)}</td></tr>
              <tr><th>Altitude</th><td>{selected.data.altitudeKm.toFixed(1) + ' km'}</td></tr>
              <tr><th>Velocity</th><td>{selected.data.velocityKmS.toFixed(3) + ' km/s · T=' + selected.data.periodMinutes.toFixed(1) + 'm'}</td></tr>
              <tr><th>Nearest Hub</th><td>{selected.data.nearestHubId + ' (' + Math.round(selected.data.nearestHubDistanceKm) + ' km)'}</td></tr>
              <tr><th>Provenance</th><td>{resolveFeedProvenance(activeRealtimeData?.sources ?? [], 'celestrak-stations') === 'pinned-fallback' ? `pinned-fallback (補完 · ${selected.data.epoch.slice(0, 10)})` : 'observed (live)'}</td></tr>
              <tr><th>Propagated At</th><td>{selected.data.propagatedAt.slice(0, 19) + 'Z'}</td></tr>
              <tr><th>License</th><td>{selected.data.license}</td></tr>
            </>
          ) : selected.kind === 'domain-entity' ? (
            <>
              <tr><th>Domain</th><td>{selected.data.domainKey + ' (' + selected.data.shardId + ')'}</td></tr>
              <tr><th>Entity Type</th><td>{selected.data.entityType}</td></tr>
              <tr><th>Region / Code</th><td>{selected.data.region + (selected.data.jurisdiction ? ' · ' + selected.data.jurisdiction : '') + (selected.data.currency ? ' · ' + selected.data.currency : '')}</td></tr>
              <tr><th>WGS-84</th><td>{selected.data.lat.toFixed(4) + ', ' + selected.data.lon.toFixed(4)}</td></tr>
              <tr><th>Coord Precision</th><td>{selected.data.coordinatePrecision}</td></tr>
              <tr><th>License</th><td>{selected.data.license}</td></tr>
              <tr><th>Source Ref</th><td>{selected.data.sourceRef}</td></tr>
            </>
          ) : selected.kind === 'synthpop-country' ? (
            <>
              <tr><th>Domain</th><td>{'synthetic-population (' + selected.data.indicatorId + ')'}</td></tr>
              <tr><th>Country</th><td>{selected.data.name + ' (' + selected.data.iso2 + ')'}</td></tr>
              <tr><th>Value</th><td>{selected.data.value.toLocaleString('en-US') + ' ' + selected.data.unit + ' · ' + selected.data.year}</td></tr>
              <tr><th>WGS-84</th><td>{selected.data.lat.toFixed(4) + ', ' + selected.data.lon.toFixed(4) + ' (country centroid)'}</td></tr>
              <tr><th>Aggregate RID</th><td title={selected.data.aggregateRid}>{selected.data.aggregateRid}</td></tr>
              <tr><th>Epistemic</th><td>{selected.data.epistemicStatus}</td></tr>
            </>
          ) : selected.kind === 'hojin-point' ? (
            <>
              <tr><th>Domain</th><td>{'hojin-chishiki (' + selected.data.entityKind + ')'}</td></tr>
              <tr><th>Entity ID</th><td>{selected.data.entityId}</td></tr>
              <tr><th>Location</th><td>{(selected.data.city ? selected.data.city + ', ' : '') + selected.data.country}</td></tr>
              <tr><th>WGS-84</th><td>{selected.data.lat.toFixed(4) + ', ' + selected.data.lon.toFixed(4) + ' (' + selected.data.coordPrecision + ')'}</td></tr>
              <tr><th>Source</th><td>{selected.data.source}</td></tr>
              <tr><th>Epistemic</th><td>{selected.data.epistemicStatus}</td></tr>
              <tr><th>License</th><td>{selected.data.license + ' (' + selected.data.licenseDisposition + ')'}</td></tr>
              <tr><th>Source SHA-256</th><td title={selected.data.sourceSha256}>{selected.data.sourceSha256.slice(0, 16) + '…'}</td></tr>
              <tr><th>B2 / Head</th><td>{HOJIN_SHIJO_SOURCE_META.hojin.b2OntologyCid.slice(0, 14) + '… · seq 1 (seq 2 pending)'}</td></tr>
            </>
          ) : selected.kind === 'shijo-venue' ? (
            <>
              <tr><th>Domain</th><td>{'shijo-chishiki (' + selected.data.kind + ')'}</td></tr>
              <tr><th>MIC / ID</th><td>{selected.data.mic + ' / ' + selected.data.venueId}</td></tr>
              <tr><th>Location</th><td>{selected.data.city + ', ' + selected.data.countryIso2}</td></tr>
              <tr><th>WGS-84</th><td>{selected.data.lat.toFixed(4) + ', ' + selected.data.lon.toFixed(4) + ' (' + selected.data.coordSource + ')'}</td></tr>
              <tr><th>Entities / Events</th><td>{selected.data.entityCount.toLocaleString('en-US') + ' / ' + selected.data.eventCount.toLocaleString('en-US')}</td></tr>
              <tr><th>Epistemic</th><td>{selected.data.epistemicStatus}</td></tr>
              <tr><th>Source SHA-256</th><td title={selected.data.sourceSha256}>{selected.data.sourceSha256.slice(0, 16) + '…'}</td></tr>
              <tr><th>B2 / Head</th><td>{HOJIN_SHIJO_SOURCE_META.shijo.b2OntologyCid.slice(0, 14) + '… · seq 1 (seq 2 pending)'}</td></tr>
            </>
          ) : selected.kind === 'shijo-country' ? (
            <>
              <tr><th>Domain</th><td>shijo-chishiki (country-issuer-cluster)</td></tr>
              <tr><th>ISO</th><td>{selected.data.iso2 + ' / ' + selected.data.iso3}</td></tr>
              <tr><th>Issuers</th><td>{selected.data.issuerCount.toLocaleString('en-US')}</td></tr>
              <tr><th>WGS-84</th><td>{selected.data.lat.toFixed(4) + ', ' + selected.data.lon.toFixed(4) + ' (' + selected.data.coordSource + ')'}</td></tr>
              <tr><th>Epistemic</th><td>{selected.data.epistemicStatus}</td></tr>
              <tr><th>Source SHA-256</th><td title={selected.data.sourceSha256}>{selected.data.sourceSha256.slice(0, 16) + '…'}</td></tr>
              <tr><th>B2 / Head</th><td>{HOJIN_SHIJO_SOURCE_META.shijo.b2OntologyCid.slice(0, 14) + '… · seq 1 (seq 2 pending)'}</td></tr>
            </>
          ) : selected.kind === 'keshiki-object' ? (
            <>
              <tr><th>Domain</th><td>{'keshiki (' + selected.data.sceneModality + ')'}</td></tr>
              <tr><th>Scene ID</th><td>{selected.data.sceneId}</td></tr>
              <tr><th>Detector</th><td>{selected.data.detectorId}</td></tr>
              <tr><th>Confidence</th><td>{selected.data.confidence === null ? 'unmeasured' : Math.round(selected.data.confidence * 100) + '%'}</td></tr>
              <tr><th>WGS-84</th><td>{selected.data.lat.toFixed(4) + ', ' + selected.data.lon.toFixed(4)}</td></tr>
              <tr><th>Scale / LOD</th><td>{selected.data.scaleLevel + ' (eagerLoadSubEarth=false)'}</td></tr>
              <tr><th>Epistemic</th><td>{selected.data.epistemicStatus + ' (observedPromotion=' + selected.data.observedPromotion + ')'}</td></tr>
              <tr><th>Falsifiers</th><td>{String(selected.data.falsifiers.length) + ' declared'}</td></tr>
              <tr><th>Data Origin</th><td>{selected.data.dataOrigin}</td></tr>
              <tr><th>Guardrail</th><td>{KESHIKI_AUTHORITY_NOTICE}</td></tr>
            </>
          ) : (
            <>
              <tr><th>ISO</th><td>{selected.data.iso}</td></tr>
              <tr><th>Continent</th><td>{selected.data.continent}</td></tr>
              <tr><th>Wikidata</th><td>{selected.data.wikidataId}</td></tr>
              <tr><th>Pop. Est.</th><td>{selected.data.popEst !== null ? selected.data.popEst.toLocaleString('en-US') : '—'}</td></tr>
              <tr><th>Airports</th><td>{selected.data.airportCount}</td></tr>
              <tr><th>Basemap</th><td>{'/ipfs/' + COUNTRIES_META.cid.slice(0, 14) + '… ✓'}</td></tr>
            </>
          )}
          <tr><th>t_phys</th><td>{cosmicFrame.formattedTime}</td></tr>
          <tr><th>t_ledger</th><td>{ledgerObservedAt.slice(0, 10) + ' (catalog snapshot)'}</td></tr>
          {selected.kind === 'airport' || selected.kind === 'route' ? (
            <tr><th>geotimeSeries</th><td>analytical-phase (no live ADS-B)</td></tr>
          ) : null}
        </tbody>
      </table>

      {objectLinks.outbound.length > 0 ? (
        <>
          <p className="yv-earth-sec-title">Outbound [[Links]]</p>
          <div className="yv-earth-link-chips">
            {objectLinks.outbound.map((link) => (
              <button key={link.key + link.label} type="button" className="yv-earth-link-chip" onClick={() => focusObjectByKey(link.key)}>
                {'[[' + link.label + ']]'}
              </button>
            ))}
          </div>
        </>
      ) : null}

      {objectLinks.inbound.length > 0 ? (
        <>
          <p className="yv-earth-sec-title">What Links Here</p>
          <div className="yv-earth-link-chips">
            {objectLinks.inbound.map((link) => (
              <button key={link.key + link.label} type="button" className="yv-earth-link-chip" onClick={() => focusObjectByKey(link.key)}>
                {'[[' + link.label + ']]'}
              </button>
            ))}
          </div>
        </>
      ) : null}

      <div className="yv-earth-action-grid">
        <button
          type="button"
          className="yv-earth-action-btn yv-earth-action-primary"
          data-testid="object-open-vertex"
          onClick={() => {
            setVertexOpen(true);
            setSqlOpen(false);
          }}
        >
          Open Vertex (What-if)
        </button>
        <button
          type="button"
          className="yv-earth-action-btn"
          data-testid="object-filter-radius"
          onClick={() => setSpatialFilter((prev) => (prev === 'radius' ? 'all' : 'radius'))}
        >
          {spatialFilter === 'radius' ? 'Clear 1500 km' : 'Filter 1500 km'}
        </button>
        <a
          className="yv-earth-action-btn"
          href="/ontology/viewer?preset=catalog-bridges"
          onClick={(e) => {
            if (props.onNavigateSpa) {
              e.preventDefault();
              props.onNavigateSpa('observatory');
            }
          }}
        >
          Inspect in ATG 3D
        </a>
        <a
          className="yv-earth-action-btn"
          data-testid="object-open-wiki"
          href={selected.kind === 'airport'
            ? selected.data.wiki_href
            : selected.kind === 'domain'
              ? selected.data.wiki_href
              : selected.kind === 'seismic'
                ? '/wiki?domain=realtime-telemetry&type=SeismicEvent&id=' + encodeURIComponent(selected.data.id)
                : selected.kind === 'eonet'
                  ? '/wiki?domain=realtime-telemetry&type=EarthEvent&id=' + encodeURIComponent(selected.data.id)
                  : selected.kind === 'station'
                    ? '/wiki?domain=realtime-telemetry&type=OrbitalStation&id=' + encodeURIComponent(selected.data.id)
                    : selected.kind === 'domain-entity'
                      ? selected.data.wikiHref
                      : selected.kind === 'hojin-point'
                        ? '/wiki?domain=corporate&q=' + encodeURIComponent(selected.data.name)
                        : selected.kind === 'shijo-venue'
                          ? '/wiki?domain=kinyu-kessai&q=' + encodeURIComponent(selected.data.mic)
                          : selected.kind === 'shijo-country'
                            ? '/wiki?domain=sekai&q=' + encodeURIComponent(selected.data.iso2)
                            : selected.kind === 'keshiki-object'
                              ? '/wiki?domain=keshiki&type=DetectedObjectHypothesis&id=' + encodeURIComponent(selected.data.objectId)
                              : '/wiki'}
        >
          {'Open in Object Wiki →'}
        </a>
      </div>
      {livingSqlCellView}
    </aside>
  ) : null;

  const subEarthVertexPanel = isSubEarthScale && vertexOpen && subEarthVertexResult ? (
    <aside
      className={bimDrawerVisible
        ? 'yv-earth-vertex-panel yv-sub-earth-vertex-panel yv-sub-earth-vertex-panel-bim'
        : (isDynamicBandActive || activeRegionId !== 'jp-tokyo-marunouchi')
          ? 'yv-earth-vertex-panel yv-sub-earth-vertex-panel yv-sub-earth-vertex-panel-dynamic'
          : 'yv-earth-vertex-panel yv-sub-earth-vertex-panel'}
      data-testid="earth-vertex-panel"
      aria-label="Global Multi-Jurisdiction Compound Vertex What-if"
    >
      <div className="yv-earth-drawer-head">
        <span className="yv-earth-type-badge">
          {activeRegionId !== 'jp-tokyo-marunouchi'
            ? `Vertex · ${GLOBAL_CITY_UI_DESCRIPTORS[activeRegionId].jurisdiction} Compliance What-if`
            : isBuildingVertexScenario(subEarthVertexResult.scenarioId)
              ? 'Vertex · Building Lifecycle What-if'
              : 'Vertex · Urban & Compliance'}
        </span>
        <button type="button" className="atg-icon-close" aria-label="Close Vertex panel" onClick={() => setVertexOpen(false)}>×</button>
      </div>
      <div className="yv-proposal-badge" data-testid="vertex-proposal-badge">
        proposalOnly · grantsAuthority: false (Data != Authority)
      </div>
      <h3>{subEarthVertexResult.title}</h3>
      <p className="yv-earth-pop-note" style={{ marginTop: 0, marginBottom: '0.45rem' }}>{subEarthVertexResult.subtitle}</p>
      <div className="yv-earth-whatif-row">
        {(activeRegionId !== 'jp-tokyo-marunouchi'
          ? ([
              ['hurricane-coastal-surge-bi', '高潮・豪雨×地下変電×BI'],
              ['carbon-mandate-ll97-epbd', '炭素規制 LL97/EPBD/NABERS'],
              ['elevator-recall-statutory-audit', '昇降機×法定点検×免責'],
            ] as const)
          : ([
              ['building-flood-substation-bi', '浸水1.5m×地下変電×BI'],
              ['building-elevator-recall-art12', '昇降機リコール×12条免責'],
              ['building-zeb-retrofit-valuation', 'ZEB改修×路線価×NOI'],
              ['compound-rain-event-roadwork', '豪雨×フォーラム×工事'],
              ['weight-recall-audit', '重量制限×リコール'],
              ['roadwork-art77', '道路交通法 77条'],
              ['supplier-halt', 'UNSPSC 供給停止'],
              ['permit-audit', '建築・建設業法'],
            ] as const)
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            data-testid={'vertex-sub-earth-' + id}
            className={subEarthVertexResult.scenarioId === id ? 'yv-earth-whatif-btn yv-earth-whatif-btn-on' : 'yv-earth-whatif-btn'}
            aria-pressed={subEarthVertexResult.scenarioId === id}
            onClick={() => {
              setSubEarthVertexScenario(id);
              if (!isBuildingVertexScenario(id)) {
                void ensureTokyoSemanticGraph();
              }
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {subEarthVertexResult.buildingWhatIf ? (
        <div className="yv-bim-vertex-status-row" data-testid="bim-vertex-risk-summary">
          <span className={'yv-bim-risk-badge yv-bim-risk-' + subEarthVertexResult.buildingWhatIf.riskLevel}>
            {`riskLevel: ${subEarthVertexResult.buildingWhatIf.riskLevel}`}
          </span>
          <span className="yv-sub-earth-mono">
            {`影響契約 ${subEarthVertexResult.buildingWhatIf.impactedContractIds.length}件 · 強調階層: ${subEarthVertexResult.buildingWhatIf.highlightedStoreyTiers.join(', ')}`}
          </span>
        </div>
      ) : null}
      {subEarthVertexResult.buildingWhatIf && subEarthVertexResult.buildingWhatIf.insuranceExclusionWarnings.length > 0 ? (
        <div className="yv-bim-vertex-warning" data-testid="bim-vertex-exclusion-warning">
          {subEarthVertexResult.buildingWhatIf.insuranceExclusionWarnings.slice(0, 2).map((w) => (
            <div key={w}>{'⚠ ' + w}</div>
          ))}
        </div>
      ) : null}
      <div className="yv-earth-delta-strip">
        <div className="yv-earth-delta-cell yv-earth-delta-cell-hot">
          <span>{subEarthVertexResult.metrics.primaryLabel}</span>
          <b>{subEarthVertexResult.metrics.primaryCount}</b>
        </div>
        <div className="yv-earth-delta-cell yv-earth-delta-cell-hot">
          <span>{subEarthVertexResult.metrics.secondaryLabel}</span>
          <b>{subEarthVertexResult.metrics.secondaryCount}</b>
        </div>
        <div className="yv-earth-delta-cell yv-earth-delta-cell-hot">
          <span>適用法令</span>
          <b>{subEarthVertexResult.metrics.statuteCount}</b>
        </div>
        <div className="yv-earth-delta-cell">
          <span>関係法人</span>
          <b>{subEarthVertexResult.metrics.corporateCount}</b>
        </div>
      </div>
      {subEarthVertexResult.governingStatutes.length > 0 ? (
        <>
          <p className="yv-earth-sec-title">
            {activeRegionId === 'jp-tokyo-marunouchi'
              ? 'Governing Statutes (e-Gov Verified)'
              : `Governing Statutes (${GLOBAL_CITY_UI_DESCRIPTORS[activeRegionId].jurisdiction} Verified)`}
          </p>
          <ul className="yv-stressed-list">
            {subEarthVertexResult.governingStatutes.slice(0, 5).map((s) => (
              <li key={s.rid}>
                <span>{s.labelJa}</span>
                <span className="yv-stressed-score">{s.lawId ?? s.articleRef ?? ''}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {subEarthVertexResult.affectedCorporates.length > 0 ? (
        <>
          <p className="yv-earth-sec-title">
            {activeRegionId === 'jp-tokyo-marunouchi'
              ? 'Contractors / Manufacturers (NTA Corporate Number)'
              : 'Contractors / OEMs / Insurers (ISO 17442 GLEIF LEI)'}
          </p>
          <div className="yv-earth-link-chips">
            {subEarthVertexResult.affectedCorporates.map((c) => (
              <button
                key={c.rid}
                type="button"
                className="yv-earth-link-chip"
                onClick={() => {
                  if (activeRegionId === 'jp-tokyo-marunouchi') {
                    handleSelectSubEarthObject(c.rid, { label: c.labelJa, kind: c.kotobaType });
                  }
                }}
              >
                {c.labelJa + (c.corporateNumber ? ' · ' + c.corporateNumber : '')}
              </button>
            ))}
          </div>
        </>
      ) : null}
      <ul className="yv-earth-rules">
        {subEarthVertexResult.explanationRules.map((rule) => (
          <li key={rule}>{rule}</li>
        ))}
      </ul>
    </aside>
  ) : null;

  const vertexPanel = isSubEarthScale ? subEarthVertexPanel : vertexOpen && (activeScale === 'earth' || activeScale === 'earth-moon' || activeScale === 'solar-system') ? (
    <aside
      className={isEarthScale ? 'yv-earth-vertex-panel' : 'yv-earth-vertex-panel yv-earth-vertex-panel-cosmic'}
      data-testid="earth-vertex-panel"
      aria-label="Vertex What-if Graph"
    >
      <div className="yv-earth-drawer-head">
        <span className="yv-earth-type-badge">Vertex · What-if</span>
        <button type="button" className="atg-icon-close" aria-label="Close Vertex panel" onClick={() => setVertexOpen(false)}>×</button>
      </div>
      <div className="yv-proposal-badge" data-testid="vertex-proposal-badge">
        proposalOnly · deterministic simulation
      </div>
      {isEarthScale ? (
        <div className="yv-vertex-tabs">
          <button
            type="button"
            className={vertexTab === 'cosmic' ? 'yv-earth-whatif-btn yv-earth-whatif-btn-on' : 'yv-earth-whatif-btn'}
            onClick={() => setVertexTab('cosmic')}
          >
            Cosmic / Realtime
          </button>
          <button
            type="button"
            className={vertexTab === 'aviation' ? 'yv-earth-whatif-btn yv-earth-whatif-btn-on' : 'yv-earth-whatif-btn'}
            onClick={() => setVertexTab('aviation')}
          >
            Aviation Hubs
          </button>
        </div>
      ) : null}

      {vertexTab === 'cosmic' && cosmicVertexResult ? (
        <>
          <h3>{cosmicVertexResult.title}</h3>
          <div className="yv-earth-whatif-row">
            {([
              ['seismic-hub-stress', 'Seismic Stress'],
              ['geomagnetic-storm-g4', 'G4 Storm'],
              ['corridor-reroute', 'Corridor Reroute'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                data-testid={'vertex-cosmic-' + id}
                className={activeCosmicScenarioId === id ? 'yv-earth-whatif-btn yv-earth-whatif-btn-on' : 'yv-earth-whatif-btn'}
                aria-pressed={activeCosmicScenarioId === id}
                onClick={() => {
                  vertexCenteredKeyRef.current = null;
                  setCosmicVertexScenario(id);
                }}
              >
                {label}
              </button>
            ))}
          </div>
          {activeCosmicScenarioId === 'seismic-hub-stress' ? (
            <div className="yv-earth-whatif-row" style={{ marginTop: '0.2rem' }}>
              {[750, 1500, 3000].map((r) => (
                <button
                  key={r}
                  type="button"
                  className={seismicRadiusKm === r ? 'yv-temporal-epoch-chip yv-earth-btn-active' : 'yv-temporal-epoch-chip'}
                  onClick={() => setSeismicRadiusKm(r)}
                >
                  {r + ' km'}
                </button>
              ))}
            </div>
          ) : null}
          <p className="yv-earth-pop-note" style={{ marginBottom: '0.45rem' }}>
            {cosmicVertexResult.epicenter.label + ' · ' + cosmicVertexResult.epicenter.magnitudeLabel}
          </p>
          <div className="yv-earth-delta-strip">
            <div className="yv-earth-delta-cell yv-earth-delta-cell-hot">
              <span>{cosmicVertexResult.metrics.primaryLabel}</span>
              <b>{cosmicVertexResult.metrics.primaryCount}</b>
            </div>
            <div className="yv-earth-delta-cell yv-earth-delta-cell-hot">
              <span>{cosmicVertexResult.metrics.cascadeLabel}</span>
              <b>{cosmicVertexResult.metrics.cascadeCount}</b>
            </div>
            <div className="yv-earth-delta-cell yv-earth-delta-cell-hot">
              <span>Max Stress</span>
              <b>{Math.round(cosmicVertexResult.metrics.maxStressScore)}</b>
            </div>
            <div className="yv-earth-delta-cell">
              <span>Radius km</span>
              <b>{cosmicVertexResult.radiusKm ?? '—'}</b>
            </div>
          </div>
          <ul className="yv-stressed-list">
            {cosmicVertexResult.stressedNodes.slice(0, 5).map((n) => (
              <li key={n.id}>
                <span>{(n.hop === 0 ? '● ' : '↳ ') + n.label}</span>
                <span className="yv-stressed-score">{n.stressScore.toFixed(0)}</span>
              </li>
            ))}
          </ul>
          <ul className="yv-earth-rules">
            {cosmicVertexResult.explanationRules.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
        </>
      ) : scenario ? (
        <>
          <h3>{scenario.anchorLabel}</h3>
          <svg className="yv-earth-vertex-svg" viewBox="0 0 368 196" role="img" aria-label="Directed Vertex impact graph">
            <defs>
              <marker id="yv-vtx-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
                <path d="M 0 0 L 8 4 L 0 8 z" fill={isNight ? '#94a3b8' : '#57534e'} />
              </marker>
              <marker id="yv-vtx-arrow-hot" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
                <path d="M 0 0 L 8 4 L 0 8 z" fill={isNight ? '#f97316' : '#b93815'} />
              </marker>
            </defs>
            {scenario.graphEdges.map((edge) => {
              const from = scenario.graphNodes.find((n) => n.id === edge.from);
              const to = scenario.graphNodes.find((n) => n.id === edge.to);
              if (!from || !to) return null;
              const stroke = edge.impacted
                ? (isNight ? '#f97316' : '#b93815')
                : (isNight ? '#64748b' : '#8c8578');
              return (
                <line
                  key={edge.id}
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  stroke={stroke}
                  strokeWidth={edge.impacted ? 2 : 1.15}
                  strokeDasharray={edge.impacted ? '4 3' : undefined}
                  markerEnd={edge.impacted ? 'url(#yv-vtx-arrow-hot)' : 'url(#yv-vtx-arrow)'}
                />
              );
            })}
            {scenario.graphNodes.map((node) => {
              const fill = node.impacted
                ? (isNight ? '#f97316' : '#b93815')
                : node.kind === 'hub'
                  ? (isNight ? '#60a5fa' : '#1d4ed8')
                  : node.kind === 'domain'
                    ? (isNight ? '#a78bfa' : '#6d28d9')
                    : node.kind === 'country'
                      ? (isNight ? '#34d399' : '#15803d')
                      : (isNight ? '#334155' : '#fbfaf7');
              const textFill = node.impacted || node.kind === 'hub' || node.kind === 'domain' || node.kind === 'country'
                ? '#f7f5f0'
                : (isNight ? '#f3f4f6' : '#161614');
              const w = Math.max(52, node.shortLabel.length * 6.5 + 14);
              return (
                <g
                  key={node.id}
                  style={{ cursor: node.focusKind && node.focusId ? 'pointer' : 'default' }}
                  onClick={() => {
                    if (node.focusKind && node.focusId) {
                      focusObjectByKey(node.focusKind + ':' + node.focusId);
                    }
                  }}
                >
                  <rect
                    x={node.x - w / 2}
                    y={node.y - 11}
                    width={w}
                    height={22}
                    rx={3}
                    fill={fill}
                    stroke={isNight ? '#cbd5e1' : '#161614'}
                    strokeWidth={node.kind === 'hub' ? 1.5 : 0.9}
                  />
                  <text
                    x={node.x}
                    y={node.y + 3.5}
                    textAnchor="middle"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontSize="8.5"
                    fontWeight="700"
                    fill={textFill}
                  >
                    {node.shortLabel}
                  </text>
                </g>
              );
            })}
          </svg>

          <div className="yv-earth-whatif-row">
            <button
              type="button"
              data-testid="vertex-toggle-hub-disruption"
              className={vertexToggles.includes('hub-disruption') ? 'yv-earth-whatif-btn yv-earth-whatif-btn-on' : 'yv-earth-whatif-btn'}
              aria-pressed={vertexToggles.includes('hub-disruption')}
              onClick={() => toggleVertexFlag('hub-disruption')}
            >
              Hub Disruption
            </button>
            <button
              type="button"
              data-testid="vertex-toggle-corridor-cap"
              className={vertexToggles.includes('corridor-cap-50pct') ? 'yv-earth-whatif-btn yv-earth-whatif-btn-on' : 'yv-earth-whatif-btn'}
              aria-pressed={vertexToggles.includes('corridor-cap-50pct')}
              onClick={() => toggleVertexFlag('corridor-cap-50pct')}
            >
              Corridor Cap 50%
            </button>
            <button
              type="button"
              data-testid="vertex-toggle-cross-domain"
              className={vertexToggles.includes('cross-domain-ripple') ? 'yv-earth-whatif-btn yv-earth-whatif-btn-on' : 'yv-earth-whatif-btn'}
              aria-pressed={vertexToggles.includes('cross-domain-ripple')}
              onClick={() => toggleVertexFlag('cross-domain-ripple')}
            >
              Cross-Domain Ripple
            </button>
          </div>

          <div className="yv-earth-delta-strip">
            <div className={'yv-earth-delta-cell' + (scenario.metrics.affectedRoutes > 0 ? ' yv-earth-delta-cell-hot' : '')}>
              <span>Affected Routes</span>
              <b>{scenario.metrics.affectedRoutes}</b>
            </div>
            <div className={'yv-earth-delta-cell' + (scenario.metrics.affectedAirports > 0 ? ' yv-earth-delta-cell-hot' : '')}>
              <span>Airports</span>
              <b>{scenario.metrics.affectedAirports}</b>
            </div>
            <div className="yv-earth-delta-cell">
              <span>Dist. Δ km</span>
              <b>{'+' + Math.round(scenario.metrics.totalDistanceDeltaKm)}</b>
            </div>
            <div className="yv-earth-delta-cell">
              <span>Linked Domains</span>
              <b>{scenario.metrics.linkedDomainsCount}</b>
            </div>
          </div>

          <ul className="yv-earth-rules">
            {scenario.explanationRules.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
          <p className="yv-earth-pop-note">{'Scenario ID: ' + scenario.scenarioId + ' · diffs: ' + scenario.diffEntries.length}</p>
        </>
      ) : null}
    </aside>
  ) : null;

  const sqlDrawer = sqlOpen ? (
    <section
      className={isSubEarthScale && (focusedSubEarthRid || bimDrawerVisible || activeRegionId === GLOBAL_FALLBACK_REGION_ID) ? 'yv-earth-sql-drawer yv-earth-sql-drawer-split' : 'yv-earth-sql-drawer'}
      data-testid="earth-sql-drawer"
      aria-label="Client Geo SQL drawer"
    >
      <div className="yv-earth-drawer-head">
        <span className="yv-earth-pop-title" style={{ margin: 0 }}>
          Notebook Cell · Browser Web Worker SQL (0 server SQL calls · 0 external hosts)
        </span>
        <button type="button" className="atg-icon-close" aria-label="Close SQL drawer" onClick={() => setSqlOpen(false)}>×</button>
      </div>
      <div className="yv-earth-whatif-row" style={{ marginTop: '0.2rem' }}>
        {(activeGlobalBuilding && isSubEarthScale
          ? GLOBAL_BIM_SQL_PRESETS
          : activeBimPack && isSubEarthScale
            ? [...BUILDING_BIM_SQL_PRESETS, ...GLOBAL_BIM_SQL_PRESETS.slice(2), ...DYNAMIC_MOBILITY_SQL_PRESETS]
            : isSubEarthScale
              ? [...GLOBAL_BIM_SQL_PRESETS.slice(2), ...DYNAMIC_MOBILITY_SQL_PRESETS, ...EARTH_MAP_SQL_PRESETS.slice(0, 2)]
              : [...EARTH_MAP_SQL_PRESETS, ...GLOBAL_BIM_SQL_PRESETS.slice(2)]
        ).map((p) => (
          <button
            key={p.id}
            type="button"
            data-testid={'sql-preset-' + p.id}
            className="yv-earth-link-chip"
            onClick={() => {
              setSqlText(p.sql);
              const w = ensureSqlWorker();
              if (w && (activeBimPack || activeGlobalBuilding)) {
                w.postMessage({
                  type: 'update-building-bim-datasets',
                  buildingBimPack: activeBimPack ?? null,
                  globalBuildingRecord: activeGlobalBuilding ?? null,
                });
              }
              runClientSql(p.sql);
            }}
          >
            {p.label}
          </button>
        ))}
        <button
          type="button"
          className="yv-earth-action-btn yv-earth-action-primary"
          style={{ padding: '0.18rem 0.58rem' }}
          disabled={sqlState.busy}
          onClick={() => runClientSql(sqlText)}
        >
          {sqlState.busy ? 'Running…' : 'Run ▷'}
        </button>
      </div>
      <textarea
        value={sqlText}
        onChange={(e) => setSqlText(e.target.value)}
        aria-label="Client Geo SQL query"
      />
      {sqlState.error ? <p style={{ color: 'var(--yv-shu, #b93815)', fontSize: '0.74rem', margin: '0.35rem 0 0' }}>{sqlState.error}</p> : null}
      {sqlState.rows.length > 0 ? (
        <div className="yv-earth-sql-table-wrap">
          <table>
            <thead>
              <tr>{sqlState.columns.map((c) => <th key={c}>{c}</th>)}</tr>
            </thead>
            <tbody>
              {sqlState.rows.slice(0, 30).map((row, idx) => (
                <tr key={idx}>
                  {sqlState.columns.map((c) => (
                    <td key={c}>{row[c] === null || row[c] === undefined ? '' : String(row[c])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="yv-earth-pop-note">
        {sqlState.telemetry
          ? `${sqlState.telemetry.rowCount} rows · ${sqlState.telemetry.elapsedMs} ms · ${sqlState.telemetry.bytesFetched} B · 0 server SQL calls`
          : 'Ready · geo_airports, geo_routes, geo_domain_anchors'}
      </p>
    </section>
  ) : null;

  const totalVisibleObjects = (showAirports ? filteredAirports.length : 0) + (showDomainAnchors ? filteredAnchors.length : 0);
  const totalVisibleArcs = showRoutes ? filteredRoutes.length : 0;
  const activeFrameMeta = cosmicFrame.frame;

  return (
    <main
      className="yv-earth-root"
      data-testid="earth-map-view"
      data-theme={theme}
      data-active-scale={activeScale}
      data-active-scale-band={activeScaleBand}
      data-active-region={isSubEarthScale ? activeRegionId : ''}
      data-persistent-mapview-mounts={String(persistentMapViewMountsRef.current)}
      data-temporal-layer={temporalLayer}
      data-projection={projection}
      data-basemap-verified={String(countriesState.status === 'ready')}
      data-basemap-fetched={String(basemapFetchedRef.current)}
      data-basemap-status={countriesState.status}
      data-basemap-cid={COUNTRIES_META.cid}
      data-basemap-features={String(countriesState.featureCount)}
      data-catalog-status={cosmicCatalogState.status}
      data-catalog-verified={String(cosmicCatalogState.status === 'ready')}
      data-catalog-id={cosmicCatalogState.status === 'ready' ? cosmicCatalogState.catalog.id : ''}
      data-catalog-features={String(cosmicCatalogState.status === 'ready' ? cosmicCatalogState.catalog.featureCount : 0)}
      data-fetched-cosmic-urls={[...fetchedCosmicUrlsRef.current].join(',')}
      data-lod-skipped-scales={String(cosmicFrame.computeBudgetReceipt.skippedScalesCount)}
      data-lod-computed-modules={cosmicFrame.computeBudgetReceipt.computedModules.join(',')}
      data-lod-skipped-modules={cosmicFrame.computeBudgetReceipt.skippedModules.join(',')}
      data-epistemic-status={cosmicFrame.computeBudgetReceipt.epistemicStatus}
      data-selected-id={selectedCosmic?.id ?? selected?.id ?? ''}
      data-hojin-overlay={String(showHojinOverlay)}
      data-shijo-overlay={String(showShijoOverlay)}
      data-keshiki-overlay={String(showKeshikiOverlay)}
      data-vertex-open={String(vertexOpen)}
      data-affected-routes={String(scenario?.metrics.affectedRoutes ?? 0)}
    >
      {shell.inSpaShell && shell.headerRightTarget
        ? createPortal(headerControls, shell.headerRightTarget)
        : (
          <header className="yv-earth-standalone-bar">
            <strong>Yataverse · Cosmic Twin</strong>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>{headerControls}</div>
          </header>
        )}

      <div className="yv-cosmic-top-row">
        <nav className="yv-cosmic-scale-bar" data-testid="cosmic-scale-bar" aria-label="14-band continuous scale switcher">
          {([
            ['L-3', 'scale-btn-tokyo-street', 'L-3'],
            ['L-2.5', 'scale-btn-L-2.5', 'L-2.5'],
            ['L-2', 'scale-btn-tokyo-district', 'L-2'],
            ['L-1.5', 'scale-btn-L-1.5', 'L-1.5'],
            ['L-1', 'scale-btn-tokyo-city', 'L-1'],
            ['L-0.5', 'scale-btn-L-0.5', 'L-0.5'],
            ['L0', 'scale-btn-earth', 'L0 Earth'],
            ['L0.5', 'scale-btn-L0.5', 'L0.5'],
            ['L1', 'scale-btn-earth-moon', 'L1'],
            ['L2', 'scale-btn-solar-system', 'L2'],
            ['L3', 'scale-btn-milky-way', 'L3'],
            ['L4', 'scale-btn-cosmos', 'L4'],
          ] as const).map(([bandId, testId, btnLabel]) => {
            const isCurrent = activeScaleBand === bandId;
            return (
              <button
                key={bandId}
                type="button"
                data-testid={testId}
                title={SEAMLESS_BAND_SPEC_MAP[bandId].label}
                className={isCurrent ? 'yv-cosmic-scale-btn yv-cosmic-scale-btn-active' : 'yv-cosmic-scale-btn'}
                aria-pressed={isCurrent}
                onClick={() => switchScaleBand(bandId)}
              >
                {btnLabel}
              </button>
            );
          })}
          <span className="yv-temporal-sep" aria-hidden="true" />
          <span className="yv-seamless-readout-pill" data-testid="seamless-readout-pill">
            {isSubEarthScale
              ? `${activeScaleBand} · ${Math.round(subEarthCamTelemetry.pitch)}° · 3D ${Math.round(subEarthCamTelemetry.buildingElevationScale * 100)}%`
              : `${activeScaleBand} · 0°`}
          </span>
          <button
            type="button"
            data-testid="auto-zoom-toggle"
            className={autoZoom ? 'yv-autozoom-btn yv-autozoom-btn-on' : 'yv-autozoom-btn'}
            aria-pressed={autoZoom}
            onClick={() => setAutoZoom((v) => !v)}
          >
            {autoZoom ? 'Auto' : 'Manual'}
          </button>
        </nav>
        {zoomTransitionLabel ? (
          <span className="yv-zoom-transition-pill" data-testid="zoom-transition-pill">
            {zoomTransitionLabel}
          </span>
        ) : null}
      </div>

      {isSubEarthScale ? (
        <nav className="yv-global-city-bar" data-testid="global-city-switcher-bar" aria-label="Global flagship city switcher">
          {GLOBAL_SWITCHER_ORDER.map((rId) => {
            const ui = GLOBAL_CITY_UI_DESCRIPTORS[rId];
            const active = activeRegionId === rId;
            const isFb = rId === GLOBAL_FALLBACK_REGION_ID;
            return (
              <button
                key={rId}
                type="button"
                data-testid={'city-switch-' + rId}
                aria-pressed={active}
                title={`${ui.globeAnchorLabel} · ${ui.carbonCodeShort}`}
                className={
                  'yv-global-city-btn'
                  + (isFb ? ' yv-global-city-btn-fallback' : '')
                  + (active ? ' yv-global-city-btn-active' : '')
                }
                onClick={() => switchGlobalRegion(rId)}
              >
                {ui.switcherLabel}
              </button>
            );
          })}
        </nav>
      ) : null}

      {isSubEarthScale && activeRegionId === 'jp-tokyo-marunouchi' && isDynamicBandActive ? (
        <div className="yv-dynamic-overlay-bar" data-testid="dynamic-overlay-bar" role="toolbar" aria-label="Dynamic urban and mobility overlays">
          <button
            type="button"
            className="yv-weather-pill"
            data-testid="jma-weather-pill"
            onClick={() => handleSelectSubEarthObject('ri.ontology.yataverse.sub-earth.weather-jma-tokyo-44132', { label: '東京気象観測 AMeDAS 44132', kind: ':weather/JmaObservation' })}
          >
            <span>
              {dynamicSnapshot
                ? `気象庁 東京 ${dynamicSnapshot.weather.tempC ?? '—'}°C · 風 ${dynamicSnapshot.weather.windSpeedMs ?? '—'}m/s · 降水 ${dynamicSnapshot.weather.precipitationMmH ?? 0}mm/h`
                : dynamicSnapshotStatus === 'error' ? '気象庁 (fallback unavailable)' : '気象庁 東京 loading…'}
            </span>
            {dynamicSnapshot ? (
              <span className={dynamicSnapshot.freshness === 'live-jma-edge' ? 'yv-weather-fresh' : 'yv-weather-fresh yv-weather-fresh-fallback'}>
                {dynamicSnapshot.freshness}
              </span>
            ) : null}
          </button>
          <span className="yv-temporal-sep" aria-hidden="true" />
          {([
            ['weather', '雨天'],
            ['events', 'イベント'],
            ['humanFlow', '人流 k≥15'],
            ['underground', '地下街'],
            ['traffic', '交通量'],
            ['vehicles', '車両'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              data-testid={'overlay-toggle-' + key}
              aria-pressed={dynamicOverlays[key]}
              className={dynamicOverlays[key] ? 'yv-overlay-toggle-btn yv-overlay-toggle-btn-on' : 'yv-overlay-toggle-btn'}
              onClick={() => setDynamicOverlays((prev) => ({ ...prev, [key]: !prev[key] }))}
            >
              {label}
            </button>
          ))}
          <span className="yv-temporal-sep" aria-hidden="true" />
          <span className="yv-living-tokyo-delta" data-testid="tokyo-living-delta-chip">
            <span>{'HEAD ' + formatShortHeadChip(dynamicDelta.head)}</span>
            <span className="yv-living-delta-chip">{'+' + dynamicDelta.added + ' / ~' + dynamicDelta.updated}</span>
          </span>
          <button
            type="button"
            data-testid="living-toggle-bot-arcs"
            aria-pressed={showBotArcs}
            className={showBotArcs ? 'yv-living-arc-toggle yv-living-arc-toggle-on' : 'yv-living-arc-toggle'}
            onClick={() => setShowBotArcs((v) => !v)}
          >
            <span className="yv-living-arc-swatch" aria-hidden="true" />
            {'Bots アーク'}
          </button>
          <button
            type="button"
            className="yv-temporal-epoch-chip"
            data-testid="tokyo-refresh-btn"
            onClick={() => {
              setDynamicRefreshNonce((n) => n + 1);
              setActivityRefreshNonce((n) => n + 1);
            }}
          >
            {'↻'}
          </button>
        </div>
      ) : null}

      {isSubEarthScale && isValidGlobalInternationalRegionId(activeRegionId) ? (
        <div className="yv-dynamic-overlay-bar" data-testid="global-weather-bar" role="toolbar" aria-label="Regional live weather and landmark buildings">
          {(() => {
            const wResp = globalWeatherByRegion[activeRegionId];
            const ui = GLOBAL_CITY_UI_DESCRIPTORS[activeRegionId];
            const desc = getGlobalRegionDescriptor(activeRegionId)!;
            return (
              <>
                <span className="yv-weather-pill" data-testid="global-weather-pill">
                  <span>
                    {wResp
                      ? `Open-Meteo ${ui.switcherLabel} ${wResp.weather.tempC ?? '—'}°C · ${wResp.weather.conditionText}`
                      : `Open-Meteo ${ui.switcherLabel} loading…`}
                  </span>
                  {wResp ? (
                    <span className={wResp.freshness === 'live-open-meteo-edge' ? 'yv-weather-fresh' : 'yv-weather-fresh yv-weather-fresh-fallback'}>
                      {wResp.freshness}
                    </span>
                  ) : null}
                </span>
                <span className="yv-temporal-sep" aria-hidden="true" />
                {desc.buildingIds.map((bId) => (
                  <button
                    key={bId}
                    type="button"
                    data-testid={'global-bldg-quick-' + bId}
                    aria-pressed={selectedBimBuildingId === bId}
                    className={selectedBimBuildingId === bId ? 'yv-overlay-toggle-btn yv-overlay-toggle-btn-on' : 'yv-overlay-toggle-btn'}
                    onClick={() => handleSelectBimBuilding(bId)}
                  >
                    {GLOBAL_BUILDING_SHORT_LABELS[bId]}
                  </button>
                ))}
              </>
            );
          })()}
        </div>
      ) : null}

      {isSubEarthScale && activeRegionId === GLOBAL_FALLBACK_REGION_ID ? (
        <div className="yv-dynamic-overlay-bar" data-testid="global-195-bar" role="toolbar" aria-label="195-Country universal fallback status">
          <span className="yv-weather-pill">
            <span>195 Nations Universal Bridge · ISO 19650 / IFC 4.3 / GLEIF LEI</span>
            <span className="yv-weather-fresh">0 city packs</span>
          </span>
          <span className="yv-temporal-sep" aria-hidden="true" />
          <span className="yv-sub-earth-mono">{`Selected: ${activeFallbackCountryEntry?.nameEn ?? 'Germany'} (${fallbackCountryIso2})`}</span>
        </div>
      ) : null}

      {isEarthScale ? (
        <div className="yv-temporal-layer-bar" data-testid="temporal-layer-bar" role="toolbar" aria-label="Earth temporal domain layers">
          {([
            ['aviation', 'Aviation'],
            ['lineage', 'Lineage'],
            ['forecast', 'Forecast'],
            ['geotime', 'GeoTime'],
            ['realtime', 'Realtime'],
            ['domains', 'Domains'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              data-testid={'temporal-layer-' + id}
              aria-pressed={temporalLayer === id}
              className={temporalLayer === id ? 'yv-temporal-layer-btn yv-temporal-layer-btn-active' : 'yv-temporal-layer-btn'}
              onClick={() => switchTemporalLayer(id)}
            >
              {label}
            </button>
          ))}
          <span className="yv-temporal-sep" aria-hidden="true" />
          <button
            type="button"
            data-testid="overlay-chip-hojin"
            aria-pressed={showHojinOverlay}
            className={showHojinOverlay ? 'yv-temporal-epoch-chip yv-earth-btn-active' : 'yv-temporal-epoch-chip'}
            onClick={() => setShowHojinOverlay((v) => !v)}
          >
            Hojin 1,568
          </button>
          <button
            type="button"
            data-testid="overlay-chip-shijo"
            aria-pressed={showShijoOverlay}
            className={showShijoOverlay ? 'yv-temporal-epoch-chip yv-earth-btn-active' : 'yv-temporal-epoch-chip'}
            onClick={() => setShowShijoOverlay((v) => !v)}
          >
            Shijo 23
          </button>
          <button
            type="button"
            data-testid="overlay-chip-keshiki"
            aria-pressed={showKeshikiOverlay}
            className={showKeshikiOverlay ? 'yv-temporal-epoch-chip yv-earth-btn-active' : 'yv-temporal-epoch-chip'}
            onClick={() => setShowKeshikiOverlay((v) => !v)}
          >
            Keshiki L0
          </button>
          {temporalLayer === 'realtime' ? (
            <>
              <span className="yv-temporal-sep" aria-hidden="true" />
              {activeRealtimeData ? (
                <>
                  <span
                    className={
                      activeRealtimeData.freshness === 'live-edge-collected'
                        ? 'yv-realtime-live-badge'
                        : activeRealtimeData.liveFeedCount > 0
                          ? 'yv-realtime-live-badge yv-realtime-live-badge-ok-partial'
                          : 'yv-realtime-live-badge yv-realtime-live-badge-fallback'
                    }
                    data-testid="realtime-freshness-badge"
                  >
                    {activeRealtimeData.freshness === 'live-edge-collected'
                      ? `LIVE · ${activeRealtimeData.liveFeedCount}/${activeRealtimeData.sources.length || 4}`
                      : activeRealtimeData.liveFeedCount > 0
                        ? `LIVE ${activeRealtimeData.liveFeedCount}/${activeRealtimeData.sources.length || 4} · ${activeRealtimeData.fallbackFeedCount} 補完`
                        : 'PINNED · IPFS'}
                  </span>
                  <span className="yv-temporal-count" data-testid="realtime-telemetry-strip">
                    {((activeRealtimeData.liveObservedAt ?? activeRealtimeData.observedAt)
                      ? (activeRealtimeData.liveObservedAt ?? activeRealtimeData.observedAt)!.slice(11, 16) + 'Z · '
                      : '')
                      + (activeRealtimeData.spaceWeather
                        ? 'Kp ' + (activeRealtimeData.spaceWeather.kpIndex !== null ? activeRealtimeData.spaceWeather.kpIndex.toFixed(1) : '—')
                          + ' ' + activeRealtimeData.spaceWeather.gScale
                          + (activeRealtimeData.spaceWeather.solarWindSpeedKmS !== null
                            ? ' · ' + Math.round(activeRealtimeData.spaceWeather.solarWindSpeedKmS) + ' km/s'
                            : '')
                          + ' · '
                        : '')
                      + 'USGS ' + activeRealtimeData.seismicEvents.length
                      + ' · EONET ' + activeRealtimeData.earthEvents.length
                      + ' · Stn ' + activeRealtimeData.orbitalStations.length
                      + (isFeedFallback(activeRealtimeData.sources, 'celestrak-stations') ? ' (補完)' : '')}
                  </span>
                </>
              ) : (
                <span className="yv-temporal-count" data-testid="realtime-telemetry-strip">
                  {realtimeState.status === 'error' ? 'Telemetry error' : 'Loading live snapshot…'}
                </span>
              )}
              <button
                type="button"
                className="yv-temporal-epoch-chip"
                data-testid="realtime-refresh-btn"
                onClick={() => setRealtimeRefreshNonce((n) => n + 1)}
              >
                {'↻ Refresh'}
              </button>
            </>
          ) : null}
          {temporalLayer === 'domains' ? (
            <>
              <span className="yv-temporal-sep" aria-hidden="true" />
              {([
                ['all', 'All'],
                ['chikyu-kukan', 'Chikyu-Kukan'],
                ['kinyu-kessai', 'Kinyu-Kessai'],
                ['hojin-chishiki', 'Hojin-Chishiki'],
                ['kokusai-cyber-sousa', 'Kokusai-Cyber'],
                ['keishicho-sosa-twin', 'Keishicho-MPD'],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  data-testid={'domain-filter-' + id}
                  aria-pressed={domainFilter === id}
                  className={domainFilter === id ? 'yv-temporal-epoch-chip yv-earth-btn-active' : 'yv-temporal-epoch-chip'}
                  onClick={() => setDomainFilter(id)}
                >
                  {label}
                </button>
              ))}
              {activeDomainShardsData ? (
                <span className="yv-temporal-count" data-testid="domain-shards-count">
                  {activeDomainShardsData.entityCount + ' obj · ' + activeDomainShardsData.linkCount + ' links'}
                </span>
              ) : (
                <span className="yv-temporal-count" data-testid="domain-shards-count">
                  {domainShardsState.status === 'error' ? 'Shard error' : 'Verifying shards…'}
                </span>
              )}
            </>
          ) : null}
          {temporalLayer === 'lineage' && lineageState ? (
            <>
              <span className="yv-temporal-sep" aria-hidden="true" />
              <span className="yv-temporal-count" data-testid="lineage-active-count">
                {`Active at t_phys: ${lineageState.activeThinkers.length} / ${lineageState.totalThinkers}`}
              </span>
              <span className="yv-temporal-sep" aria-hidden="true" />
              {([
                ['400 BCE', '-000400-01-01T00:00:00Z'],
                ['1687', '1687-07-05T00:00:00Z'],
                ['1950', '1950-01-01T00:00:00Z'],
                ['2026', '2026-12-29T00:00:00Z'],
              ] as const).map(([label, iso]) => (
                <button
                  key={label}
                  type="button"
                  className="yv-temporal-epoch-chip"
                  onClick={() => setEpochMs(Date.parse(iso))}
                >
                  {label}
                </button>
              ))}
            </>
          ) : null}
          {temporalLayer === 'forecast' && forecastState ? (
            <>
              <span className="yv-temporal-sep" aria-hidden="true" />
              <span className="yv-temporal-count" data-testid="forecast-active-count">
                {`● ${forecastState.observedCount} obs · ◎ ${forecastState.hypothesisCount} hyp`}
              </span>
              <span className="yv-temporal-sep" aria-hidden="true" />
              {([
                ['2026-12', '2026-12-28T00:00:00Z'],
                ['2027-06', '2027-06-01T00:00:00Z'],
                ['2028-06', '2028-06-01T00:00:00Z'],
              ] as const).map(([label, iso]) => (
                <button
                  key={label}
                  type="button"
                  className="yv-temporal-epoch-chip"
                  onClick={() => setEpochMs(Date.parse(iso))}
                >
                  {label}
                </button>
              ))}
            </>
          ) : null}
          {temporalLayer === 'geotime' && geotimeTracks ? (
            <>
              <span className="yv-temporal-sep" aria-hidden="true" />
              <span className="yv-temporal-count" data-testid="geotime-active-count">
                {`${geotimeTracks.length} corridors · analytical-track`}
              </span>
            </>
          ) : null}
        </div>
      ) : null}

      {!vertexOpen && isEarthScale && temporalLayer === 'lineage' && lineageState ? (
        <div className="yv-temporal-legend-pill" data-testid="lineage-legend-pill">
          <span style={{ color: isNight ? '#fb923c' : '#b93815', fontWeight: 700 }}>{`● Living (${lineageState.livingCount})`}</span>
          <span>{`● Transmitted heritage (${lineageState.activeThinkers.length - lineageState.livingCount})`}</span>
          <span style={{ color: 'var(--yv-muted, #57534e)' }}>intellectual-lineage snapshot</span>
        </div>
      ) : null}
      {!vertexOpen && isEarthScale && temporalLayer === 'forecast' && forecastState ? (
        <div className="yv-temporal-legend-pill" data-testid="forecast-legend-pill">
          <span style={{ fontWeight: 700 }}>{`● Observed Outcome (${forecastState.observedCount})`}</span>
          <span style={{ color: isNight ? '#fb923c' : '#b93815', fontWeight: 700 }}>{`◎ Forecast Hypothesis (${forecastState.hypothesisCount})`}</span>
          <span style={{ color: 'var(--yv-muted, #57534e)' }}>
            {`Brier: ${forecastState.brierMean !== null ? forecastState.brierMean.toFixed(3) : 'null'} · proposalOnly`}
          </span>
        </div>
      ) : null}
      {!vertexOpen && isEarthScale && temporalLayer === 'geotime' ? (
        <div className="yv-temporal-legend-pill" data-testid="geotime-legend-pill">
          <span style={{ color: isNight ? '#fb923c' : '#b93815', fontWeight: 700 }}>● Aviation</span>
          <span style={{ color: isNight ? '#2dd4bf' : '#0f766e', fontWeight: 700 }}>● Maritime</span>
          <span style={{ color: 'var(--yv-muted, #57534e)' }}>analytical-track (not live ADS-B)</span>
        </div>
      ) : null}
      {!vertexOpen && isEarthScale && temporalLayer === 'realtime' ? (
        <div className="yv-temporal-legend-pill" data-testid="realtime-legend-pill">
          <span style={{ color: isNight ? '#fb923c' : '#b93815', fontWeight: 700 }}>◎ USGS Seismic</span>
          <span style={{ color: isNight ? '#fbbf24' : '#b45309', fontWeight: 700 }}>● NASA EONET</span>
          <span style={{ color: activeRealtimeData && isFeedFallback(activeRealtimeData.sources, 'celestrak-stations') ? (isNight ? '#fcd34d' : '#7a5213') : (isNight ? '#93c5fd' : '#4338ca'), fontWeight: 700 }}>
            {activeRealtimeData && isFeedFallback(activeRealtimeData.sources, 'celestrak-stations') ? '··· 補完軌道' : '● Orbital Stations'}
          </span>
          <button
            type="button"
            data-testid="living-toggle-bot-arcs"
            aria-pressed={showBotArcs}
            className={showBotArcs ? 'yv-living-arc-toggle yv-living-arc-toggle-on' : 'yv-living-arc-toggle'}
            onClick={() => setShowBotArcs((v) => !v)}
          >
            <span className="yv-living-arc-swatch" aria-hidden="true" />
            {'Bots アーク'}
          </button>
          <span style={{ color: 'var(--yv-muted, #57534e)' }}>same-origin · 0 external hosts</span>
        </div>
      ) : null}
      {!vertexOpen && isLivingReplaySurface && !nowLocked ? (
        <div className="yv-living-replay-ribbon" data-testid="living-replay-ribbon" role="status">
          {nearestReplayCheckpoint
            ? `REPLAY · ${nearestReplayCheckpoint.offsetMin}m · ${formatShortHeadChip(nearestReplayCheckpoint.commitHead)} (${nearestReplayCheckpoint.entryCount} entries)`
            : 'REPLAY · -6h historical view'}
        </div>
      ) : null}
      {!vertexOpen && isEarthScale && temporalLayer === 'realtime' && activeRealtimeData ? (() => {
        const feedRows = extractRealtimeFeedFreshnessRows(activeRealtimeData.sources, livingClockMs);
        const pulseLive = livingPulseEnabled && !reducedMotion && activeRealtimeData.liveFeedCount > 0;
        const botCard = (
          <aside className="yv-living-bot-card" data-testid="living-bot-ledger" aria-label="Bot activity and commit ledger">
            <div className="yv-living-card-head">
              <span className="yv-living-head-left">
                <span className="yv-living-arc-swatch" aria-hidden="true" />
                <span>{'[03] Bot 更新・台帳ヘッド履歴'}</span>
              </span>
              <span className="yv-living-bot-head-controls">
                <span className="yv-living-bot-count" data-testid="living-bot-count">
                  {activityLedgerState.data
                    ? `${activityLedgerState.data.summary.activeCollectorCount} bots`
                    : activityLedgerState.status === 'error' ? 'err' : '…'}
                </span>
                <button
                  type="button"
                  className="yv-living-card-toggle"
                  aria-expanded={botLedgerOpen}
                  onClick={() => setBotLedgerOpen((v) => !v)}
                >
                  {botLedgerOpen ? '−' : '+'}
                </button>
              </span>
            </div>
            {activityLedgerState.data ? (
              <div className="yv-living-head-meta">
                <span data-testid="living-bot-head-chip">{'DAG ' + formatShortHeadChip(activityLedgerState.data.head.cid)}</span>
                <span data-testid="living-bot-http-status">
                  {activityLedgerState.lastHttpStatus ? `HTTP ${activityLedgerState.lastHttpStatus}` : 'ready'}
                </span>
              </div>
            ) : null}
            {botLedgerOpen ? (
              <div className="yv-living-bot-log" data-testid="living-bot-log">
                {visibleBotEntries.length > 0 ? visibleBotEntries.map((entry) => {
                  const isSel = selectedBotEntryId === entry.entryId;
                  const cls =
                    'yv-living-bot-entry'
                    + (entry.provenance === 'pinned-fallback'
                      ? ' yv-living-bot-entry-fallback'
                      : entry.provenance === 'bot-commit'
                        ? ' yv-living-bot-entry-commit'
                        : '')
                    + (isSel ? ' yv-living-bot-entry-selected' : '');
                  return (
                    <button
                      key={entry.entryId}
                      type="button"
                      data-testid={'living-bot-entry-' + entry.entryId}
                      className={cls}
                      aria-pressed={isSel}
                      onClick={() => setSelectedBotEntryId(isSel ? null : entry.entryId)}
                      title={`${entry.actor} · ${entry.provenance} · ${entry.commitHead}`}
                    >
                      <span className="yv-living-bot-t">{formatActivityTimeHHMM(entry.observedAt)}</span>
                      <span className="yv-living-bot-msg">
                        {`${entry.actor}: +${entry.delta.added} / ~${entry.delta.updated}`}
                      </span>
                      <span className="yv-living-bot-cid">{formatShortHeadChip(entry.commitHead)}</span>
                    </button>
                  );
                }) : (
                  <p className="yv-living-note">
                    {activityLedgerState.status === 'loading'
                      ? '台帳ヘッドを取得中…'
                      : activityLedgerState.status === 'error'
                        ? '台帳の読み込みに失敗しました。'
                        : '選択時刻の履歴エントリはありません。'}
                  </p>
                )}
              </div>
            ) : null}
            {selectedBotEntry && !selected ? livingSqlCellView : null}
          </aside>
        );
        return (
          <div className="yv-living-notebook-stack" data-testid="living-notebook-stack">
            <aside className="yv-living-freshness-card" data-testid="living-freshness-matrix" aria-label="Per-feed freshness matrix">
              <div className="yv-living-card-head">
                <span className="yv-living-head-left">
                  <span
                    className={
                      activeRealtimeData.liveFeedCount > 0
                        ? (pulseLive ? 'yv-living-dot yv-living-dot-live yv-living-dot-live-pulse' : 'yv-living-dot yv-living-dot-live')
                        : 'yv-living-dot yv-living-dot-fallback'
                    }
                  />
                  <span>{`[01] ソース別鮮度 (${activeRealtimeData.liveFeedCount} live / ${activeRealtimeData.fallbackFeedCount} fallback)`}</span>
                </span>
                <button
                  type="button"
                  className="yv-living-card-toggle"
                  aria-expanded={freshnessMatrixOpen}
                  onClick={() => setFreshnessMatrixOpen((v) => !v)}
                >
                  {freshnessMatrixOpen ? '−' : '+'}
                </button>
              </div>
              <div className="yv-living-head-meta">
                <span data-testid="living-head-chip">{'HEAD ' + formatShortHeadChip(livingDelta.head)}</span>
                <span className="yv-living-delta-chip" data-testid="living-delta-counter">
                  {'+' + livingDelta.added + ' / ~' + livingDelta.updated}
                </span>
              </div>
              {freshnessMatrixOpen ? (
                <>
                  <ul className="yv-living-feed-list">
                    {feedRows.map((row) => {
                      const isFb = row.status === 'pinned-fallback';
                      const isUnavail = row.status === 'unavailable';
                      const flash = livingDelta.lastChangedFeeds.includes(row.feedId);
                      return (
                        <li
                          key={row.feedId}
                          data-testid={'living-feed-row-' + row.feedId}
                          className={flash ? 'yv-living-feed-row yv-living-feed-row-flash' : 'yv-living-feed-row'}
                          title={row.note ?? (isFb ? 'pinned-fallback' : 'observed')}
                        >
                          <span
                            className={
                              isUnavail
                                ? 'yv-living-dot yv-living-dot-unavailable'
                                : isFb
                                  ? 'yv-living-dot yv-living-dot-fallback'
                                  : 'yv-living-dot yv-living-dot-live'
                            }
                          />
                          <span className="yv-living-feed-name">{row.shortLabel}</span>
                          <span className="yv-living-feed-count">{row.objectCount}</span>
                          <span className={isFb ? 'yv-living-age yv-living-age-fallback' : 'yv-living-age'}>
                            {row.ageLabel}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  {activeRealtimeData.fallbackFeedCount > 0 && activeRealtimeData.liveFeedCount > 0 ? (
                    <p className="yv-living-note">
                      {'補完中ソースは破点・黄土色で分離表示し、稼働中の live ソース鮮度は独立評価しています。'}
                    </p>
                  ) : null}
                </>
              ) : null}
            </aside>
            {botCard}
          </div>
        );
      })() : null}
      {!vertexOpen && isDynamicBandActive && activeRegionId === 'jp-tokyo-marunouchi' && activityLedgerState.data ? (
        <aside className="yv-living-bot-card yv-living-bot-card-subearth" data-testid="living-bot-ledger" aria-label="Bot activity and commit ledger">
          <div className="yv-living-card-head">
            <span className="yv-living-head-left">
              <span className="yv-living-arc-swatch" aria-hidden="true" />
              <span>{'[03] Bot 更新・台帳ヘッド履歴'}</span>
            </span>
            <span className="yv-living-bot-head-controls">
              <span className="yv-living-bot-count" data-testid="living-bot-count">
                {`${activityLedgerState.data.summary.activeCollectorCount} bots`}
              </span>
              <button
                type="button"
                className="yv-living-card-toggle"
                aria-expanded={botLedgerOpen}
                onClick={() => setBotLedgerOpen((v) => !v)}
              >
                {botLedgerOpen ? '−' : '+'}
              </button>
            </span>
          </div>
          {botLedgerOpen ? (
            <div className="yv-living-bot-log" data-testid="living-bot-log">
              {visibleBotEntries.map((entry) => {
                const isSel = selectedBotEntryId === entry.entryId;
                const cls =
                  'yv-living-bot-entry'
                  + (entry.provenance === 'pinned-fallback'
                    ? ' yv-living-bot-entry-fallback'
                    : entry.provenance === 'bot-commit'
                      ? ' yv-living-bot-entry-commit'
                      : '')
                  + (isSel ? ' yv-living-bot-entry-selected' : '');
                return (
                  <button
                    key={entry.entryId}
                    type="button"
                    data-testid={'living-bot-entry-' + entry.entryId}
                    className={cls}
                    aria-pressed={isSel}
                    onClick={() => setSelectedBotEntryId(isSel ? null : entry.entryId)}
                    title={`${entry.actor} · ${entry.provenance} · ${entry.commitHead}`}
                  >
                    <span className="yv-living-bot-t">{formatActivityTimeHHMM(entry.observedAt)}</span>
                    <span className="yv-living-bot-msg">
                      {`${entry.actor}: +${entry.delta.added} / ~${entry.delta.updated}`}
                    </span>
                    <span className="yv-living-bot-cid">{formatShortHeadChip(entry.commitHead)}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
          {selectedBotEntry && !focusedSubEarthRid ? livingSqlCellView : null}
        </aside>
      ) : null}
      {!vertexOpen && isEarthScale && temporalLayer === 'domains' ? (
        <div className="yv-temporal-legend-pill" data-testid="domains-legend-pill">
          <span style={{ color: isNight ? '#cbd5e1' : '#334155', fontWeight: 700 }}>● Chikyu-Kukan</span>
          <span style={{ color: isNight ? '#fb923c' : '#b93815', fontWeight: 700 }}>● Kinyu-Kessai</span>
          <span style={{ color: isNight ? '#a5b4fc' : '#4338ca', fontWeight: 700 }}>● Hojin-Chishiki</span>
          <span style={{ color: isNight ? '#2dd4bf' : '#0f766e', fontWeight: 700 }}>● Kokusai-Cyber</span>
          <span style={{ color: isNight ? '#fbbf24' : '#b45309', fontWeight: 700 }}>● Keishicho-MPD</span>
          <span style={{ color: 'var(--yv-ok, #15803d)', fontWeight: 700 }}>
            {activeDomainShardsData?.allTwoPinVerified ? '2-pin SHA-256 ✓' : 'verifying…'}
          </span>
        </div>
      ) : null}

      {!vertexOpen && isEarthScale && (showHojinOverlay || showShijoOverlay) ? (
        <div className="yv-temporal-legend-pill" data-testid="hojin-shijo-legend-pill">
          {showHojinOverlay ? (
            <span style={{ color: isNight ? '#60a5fa' : '#1d4ed8', fontWeight: 700 }}>
              {'● Hojin-Chishiki (1,568 pts · 53 arcs)'}
            </span>
          ) : null}
          {showShijoOverlay ? (
            <span style={{ color: isNight ? '#f97316' : '#b93815', fontWeight: 700 }}>
              {'● Shijo-Chishiki (23 venues · 31 countries · 8 arcs)'}
            </span>
          ) : null}
          <span style={{ color: 'var(--yv-muted, #57534e)' }}>observed · 0 external hosts</span>
        </div>
      ) : null}

      {!vertexOpen && isEarthScale && showKeshikiOverlay ? (
        <div
          className="yv-temporal-legend-pill"
          data-testid="keshiki-imagery-legend-pill"
          style={showHojinOverlay || showShijoOverlay ? { bottom: '4.75rem' } : undefined}
        >
          <span style={{ color: KESHIKI_INK_WASHI_PALETTE[theme].cobaltHex, fontWeight: 700 }}>
            {'■ Keshiki L0 (' + keshikiImageryOverlay.computedScenes + ' scenes · ' + keshikiImageryOverlay.computedObjects + ' hyp · ' + keshikiImageryOverlay.computedPlateauLinks + ' lazy PLATEAU)'}
          </span>
          <span style={{ color: KESHIKI_INK_WASHI_PALETTE[theme].vermilionHex, fontWeight: 700 }}>
            HYPOTHESIS
          </span>
          <span style={{ color: KESHIKI_INK_WASHI_PALETTE[theme].mutedHex }}>
            {KESHIKI_L0_OVERLAY_DATA_ORIGIN + ' · eagerLoadSubEarth=false · 0 external hosts'}
          </span>
        </div>
      ) : null}

      <div className={handoffDissolving ? 'yv-earth-canvas yv-handoff-dissolving' : 'yv-earth-canvas'} ref={hostRef}>
        {isEarthScale ? (
          webGlOk ? (
            DeckGLComponent && deckViews ? (
              <DeckGLComponent
                key={projection}
                views={deckViews}
                viewState={activeViewState}
                onViewStateChange={(params: { viewState: Record<string, number> }) => {
                  const vs = params.viewState;
                  const nextZoom = Number(vs.zoom ?? (projection === 'globe' ? 1.85 : 1.95));
                  if (projection === 'globe') {
                    setGlobeViewState({
                      longitude: Number(vs.longitude ?? 132),
                      latitude: Number(vs.latitude ?? 24),
                      zoom: nextZoom,
                    });
                  } else {
                    setMapViewState({
                      longitude: Number(vs.longitude ?? 118),
                      latitude: Number(vs.latitude ?? 24),
                      zoom: nextZoom,
                      pitch: Number(vs.pitch ?? 0),
                      bearing: Number(vs.bearing ?? 0),
                    });
                  }
                  const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
                  if (autoZoom && nowPerf - lastScaleSwitchAtRef.current > 450) {
                    const spanKm = estimateViewSpanKmFromGlobeZoom(nextZoom, Math.min(canvasSize.w, canvasSize.h));
                    const resolution = resolveSeamlessZoomScale({ currentBand: activeScaleBand, viewSpanKm: spanKm });
                    if (resolution.changed && resolution.direction !== 'hold') {
                      switchScaleBand(resolution.nextBand, { viaZoom: true, direction: resolution.direction, reason: resolution.reason });
                    }
                  }
                }}
                controller={{ doubleClickZoom: true, minZoom: -1.5, maxZoom: 12 }}
                layers={deckLayers}
                getTooltip={(info: { object?: Record<string, unknown>; layer?: { id?: string } }) => {
                  const obj = info.object;
                  if (!obj) return null;
                  if (info.layer?.id === 'earth-global-bim-hubs') {
                    const r = obj as { cityNameEn?: string; countryIso2?: string; regionId?: string };
                    return { text: `${String(r.cityNameEn ?? '')} (${String(r.countryIso2 ?? '')}) · 3D BIM Flagship Hub (click to zoom in)` };
                  }
                  if (info.layer?.id === 'earth-airports') {
                    const a = obj as unknown as GeoAirportRow;
                    return { text: (a.iata ? a.iata + ' · ' : '') + a.name + ' (' + a.route_degree + ' corridors)' };
                  }
                  if (info.layer?.id === 'earth-domain-anchors-core') {
                    const d = obj as unknown as GeoDomainAnchorRow;
                    return { text: d.display_name + ' — ' + d.anchor_label };
                  }
                  if (info.layer?.id === 'earth-routes-arcs') {
                    const r = obj as unknown as GeoRouteRow;
                    return { text: r.origin_iata + ' ↔ ' + r.dest_iata + ' · ' + r.distance_km.toFixed(0) + ' km · ' + r.carrier_count + ' carrier(s)' };
                  }
                  if (info.layer?.id === 'earth-corridor-phase') {
                    return { text: String(obj.label ?? '') + ' · analytical-phase (not live ADS-B)' };
                  }
                  if (info.layer?.id === 'earth-subpoints') {
                    return { text: obj.id === 'subsolar' ? 'Subsolar Point (☉ Sun)' : 'Sublunar Point (☾ Moon)' };
                  }
                  if (info.layer?.id === 'earth-ne-50m-countries') {
                    const props = (obj.properties ?? {}) as Record<string, unknown>;
                    return { text: String(props.NAME_EN ?? props.NAME ?? props.ADMIN ?? '') };
                  }
                  if (info.layer?.id === 'earth-lineage-nodes') {
                    const t = obj as unknown as TemporalLineageThinkerRow;
                    return { text: `${t.name_en} (${t.birth_year}–${t.death_year ?? 'present'})` };
                  }
                  if (info.layer?.id === 'earth-forecast-observed' || info.layer?.id === 'earth-forecast-hypothesis-outer') {
                    const f = obj as unknown as EvaluatedForecastRow;
                    return { text: `${f.region_label} · ${f.epistemic_state} (${f.predicted_probability ?? '—'}%)` };
                  }
                  if (info.layer?.id === 'earth-geotime-markers') {
                    const g = obj as unknown as InterpolatedGeotimeTrack;
                    return { text: `${g.label} · analytical-track (${Math.round(g.phase * 100)}%)` };
                  }
                  if (info.layer?.id === 'earth-realtime-seismic-rings') {
                    const q = obj as unknown as SeismicEventObject;
                    return { text: `${q.title} · depth ${q.depthKm ?? '—'} km (USGS)` };
                  }
                  if (info.layer?.id === 'earth-realtime-eonet') {
                    const ev = obj as unknown as EarthEventObject;
                    return { text: `${ev.title} · ${ev.categoryTitle} (NASA EONET)` };
                  }
                  if (info.layer?.id === 'earth-realtime-stations') {
                    const st = obj as unknown as OrbitalStationObject;
                    const fbTag = activeRealtimeData && isFeedFallback(activeRealtimeData.sources, 'celestrak-stations')
                      ? ' · pinned-fallback (補完)'
                      : '';
                    return { text: `${st.name} · ${Math.round(st.altitudeKm)} km · ${st.velocityKmS.toFixed(2)} km/s${fbTag}` };
                  }
                  if (info.layer?.id === 'earth-domain-shard-entities') {
                    const e = obj as unknown as L0DomainShardEntity;
                    return { text: `${e.name} · ${e.domainKey} (${e.entityType}, ${e.coordinatePrecision})` };
                  }
                  if (info.layer?.id === 'hojin-l0-entity-points') {
                    const p = obj as unknown as HojinOverlayPoint;
                    return { text: `${p.name} · hojin-chishiki (${p.entityKind}, ${p.country}, ${p.coordPrecision})` };
                  }
                  if (info.layer?.id === 'shijo-l0-market-venues') {
                    const v = obj as unknown as ShijoOverlayVenue;
                    return { text: `${v.name} (${v.mic}) · ${v.entityCount.toLocaleString('en-US')} entities` };
                  }
                  if (info.layer?.id === 'shijo-l0-country-clusters') {
                    const c = obj as unknown as ShijoOverlayCountry;
                    return { text: `${c.name} (${c.iso2}) · ${c.issuerCount.toLocaleString('en-US')} issuers` };
                  }
                  return null;
                }}
                onError={() => setWebGlFailed(true)}
              />
            ) : (
              <div className="yv-earth-status-pill" data-testid="webgl-initializing">
                Initializing WebGL canvas…
              </div>
            )
          ) : (
            <div className="yv-earth-svg-wrap" data-testid="earth-svg-fallback">
              <img
                alt="Yataverse Earth Map SVG fallback"
                src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(renderEarthMapSvgString({ theme }))}
                style={{ width: '100%', height: 'auto', display: 'block', border: '1px solid var(--yv-rule, #d9d4c7)' }}
              />
            </div>
          )
        ) : isSubEarthScale ? (
          <GlobalSubEarthScene
            key="persistent-sub-earth-mapview"
            activeBand={activeScaleBand}
            activeRegionId={activeRegionId}
            theme={theme}
            webGlOk={webGlOk}
            DeckGLComponent={DeckGLComponent}
            layersModule={layersModule}
            coreModule={coreModule}
            japanGeoFeatures={eastAsiaGeoFeatures}
            worldGeoFeatures={
              countriesState.status === 'ready'
                ? (countriesState.layer.geojson.features as unknown as ReadonlyArray<Record<string, unknown>>)
                : null
            }
            lMinus05Data={seamlessTiles.lMinus05}
            l1Data={seamlessTiles.lMinus1}
            lMinus15Data={seamlessTiles.lMinus15}
            l2Data={seamlessTiles.lMinus2}
            lMinus25Data={seamlessTiles.lMinus25}
            l3Data={seamlessTiles.lMinus3}
            dynamicSnapshot={dynamicSnapshot}
            overlays={dynamicOverlays}
            status={subEarthGeoState.status}
            error={subEarthGeoState.error}
            verifiedTileIds={subEarthGeoState.data?.verifiedTileIds ?? []}
            piiGateBadgeStatus={subEarthGeoState.data?.piiGateBadgeStatus ?? null}
            selectedRid={focusedSubEarthRid}
            vertexOpen={vertexOpen}
            sqlOpen={sqlOpen}
            vertexHighlight={subEarthVertexResult}
            cameraCommandNonce={cameraCommandNonce}
            cameraCommandTarget={cameraCommandTarget}
            buildingsIndex={buildingsIndex}
            globalBuildingsIndex={isValidGlobalInternationalRegionId(activeRegionId) ? (globalRegionIndexByRegion[activeRegionId] ?? null) : null}
            selectedBimBuildingId={selectedBimBuildingId}
            activeBimPack={activeBimPack}
            activeGlobalBuilding={activeGlobalBuilding}
            fallbackCountryIso2={fallbackCountryIso2}
            fallbackNearestHubId={activeFallbackCountryEntry?.hubRegionId ?? 'fr-paris-ladefense'}
            loadedFlagshipRegionCount={globalLoadedRegionIdsRef.current.size}
            bimStoreyFilter={bimStoreyFilter}
            bimShowMep={bimShowMep}
            livingMotionEnabled={livingPulseEnabled}
            reducedMotion={reducedMotion}
            showBotArcs={showBotArcs}
            botArcs={activeBotArcs}
            botEntriesById={botEntriesById}
            selectedBotEntryId={selectedBotEntryId}
            onSelectBotEntry={(id) => setSelectedBotEntryId((prev) => (prev === id ? null : id))}
            onSelectRegion={(rId) => switchGlobalRegion(rId, { band: 'L-2' })}
            onSelectBimBuilding={handleSelectBimBuilding}
            onChangeBimStoreyFilter={setBimStoreyFilter}
            onToggleBimShowMep={() => setBimShowMep((v) => !v)}
            onSelectBimMepAsset={() => {
              setBimDrawerTab('bim-mep');
            }}
            onPersistentMapViewMount={() => {
              persistentMapViewMountsRef.current += 1;
            }}
            onCameraTelemetryChange={(t) => {
              setSubEarthCamTelemetry(t);
              if (!t.isUserZoom) return;
              const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
              if (!autoZoom || nowPerf - lastScaleSwitchAtRef.current <= 800) return;
              const resolution = resolveSeamlessZoomScale({
                currentBand: activeScaleBand,
                viewSpanKm: Math.pow(10, t.log10Km),
              });
              if (resolution.changed && resolution.direction !== 'hold') {
                switchScaleBand(resolution.nextBand, {
                  viaZoom: true,
                  direction: resolution.direction,
                  reason: resolution.reason,
                  preserveCamera: true,
                });
              }
            }}
            onSelectObject={handleSelectSubEarthObject}
            onWebGlError={() => setWebGlFailed(true)}
          />
        ) : (
          <CosmicScaleScene
            frameResult={cosmicFrame}
            theme={theme}
            webGlOk={webGlOk}
            DeckGLComponent={DeckGLComponent}
            layersModule={layersModule}
            coreModule={coreModule}
            selectedId={selectedCosmic?.id ?? null}
            resetNonce={cosmicResetNonce}
            entryZoomOffset={cosmicEntryZoomOffset}
            spaceWeatherLine={activeSpaceWeatherLine}
            onOrbitZoomChange={(z, fitZ) => {
              const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
              if (!autoZoom || nowPerf - lastScaleSwitchAtRef.current <= 450) return;
              const spanKm = estimateViewSpanKmFromOrbitZoom(macroActiveScale === 'earth' ? 'earth-moon' : macroActiveScale, z, fitZ);
              const resolution = resolveContinuousZoomScale({ currentScale: activeScale, viewSpanKm: spanKm });
              if (resolution.changed && resolution.direction !== 'hold') {
                switchScale(resolution.nextScale, { viaZoom: true, direction: resolution.direction, reason: resolution.reason });
              }
            }}
            catalog={cosmicCatalogState.catalog}
            catalogStatus={cosmicCatalogState.status}
            catalogError={cosmicCatalogState.error}
            onSelectObject={(obj) => {
              setSelected(null);
              setSelectedCosmic(obj);
            }}
            onWebGlError={() => setWebGlFailed(true)}
          />
        )}
      </div>

      {isEarthScale && countriesState.status === 'loading' ? (
        <div className="yv-earth-status-pill" data-testid="basemap-status">
          Verifying /ipfs Natural Earth 1:50m SHA-256…
        </div>
      ) : isEarthScale && countriesState.status === 'error' ? (
        <div className="yv-earth-status-pill yv-earth-status-pill-error" role="alert" data-testid="basemap-status">
          {'Basemap check failed: ' + countriesState.error}
        </div>
      ) : null}

      <TimelineBar
        activeScale={activeScale}
        activeScaleBand={activeScaleBand}
        epochMs={epochMs}
        anchorEpochMs={anchorEpochMs}
        formattedTime={cosmicFrame.formattedTime}
        ledgerObservedAt={ledgerObservedAt}
        playing={playing}
        playbackRateSecPerSec={playbackRateSecPerSec}
        computeBudgetReceipt={cosmicFrame.computeBudgetReceipt}
        sliderMinMs={
          isEarthScale && temporalLayer === 'lineage'
            ? LINEAGE_SPAN_MIN_MS
            : isEarthScale && temporalLayer === 'forecast'
              ? FORECAST_SPAN_MIN_MS
              : isLivingReplaySurface
                ? anchorEpochMs - LIVING_REPLAY_WINDOW_MS
                : undefined
        }
        sliderMaxMs={
          isEarthScale && temporalLayer === 'lineage'
            ? LINEAGE_SPAN_MAX_MS
            : isEarthScale && temporalLayer === 'forecast'
              ? FORECAST_SPAN_MAX_MS
              : isLivingReplaySurface
                ? anchorEpochMs
                : undefined
        }
        onTogglePlay={() => setPlaying((p) => !p)}
        onChangeRate={(rate) => setPlaybackRateSecPerSec(rate)}
        nowLocked={nowLocked}
        replayMode={isLivingReplaySurface}
        replayCommitLabel={nearestReplayCheckpoint ? formatShortHeadChip(nearestReplayCheckpoint.commitHead) : null}
        horizonSlot={isLivingReplaySurface ? horizonSlot : null}
        livingPulseEnabled={livingPulseEnabled}
        reducedMotion={reducedMotion}
        onToggleLivingPulse={() => {
          if (reducedMotion) return;
          setLivingPulseEnabled((v) => !v);
        }}
        onScrubEpochMs={(ms) => {
          setNowLocked(false);
          setEpochMs(ms);
        }}
        onResetNow={() => {
          const nowMs = Math.floor(Date.now() / 1000) * 1000;
          setNowLocked(true);
          setAnchorEpochMs(nowMs);
          setEpochMs(nowMs);
          setActivityRefreshNonce((n) => n + 1);
        }}
      />

      {/* Bottom-left compact control dock */}
      <div className="yv-earth-dock" data-testid="earth-map-dock" role="toolbar" aria-label="Earth Map controls">
        {isEarthScale ? (
          <>
            <button
              type="button"
              data-testid="map-proj-3d"
              className={projection === 'globe' ? 'yv-earth-btn yv-earth-btn-active' : 'yv-earth-btn'}
              aria-pressed={projection === 'globe'}
              onClick={() => setProjection('globe')}
            >
              3D Globe
            </button>
            <button
              type="button"
              data-testid="map-proj-2d"
              className={projection === '2d' ? 'yv-earth-btn yv-earth-btn-active' : 'yv-earth-btn'}
              aria-pressed={projection === '2d'}
              onClick={() => setProjection('2d')}
            >
              2D Map
            </button>
            <span className="yv-earth-dock-sep" aria-hidden="true" />
            <div className="yv-earth-layers-wrap">
              <button
                type="button"
                className={layersOpen ? 'yv-earth-btn yv-earth-btn-active' : 'yv-earth-btn'}
                aria-expanded={layersOpen}
                onClick={() => setLayersOpen((v) => !v)}
              >
                Layers ▾
              </button>
              {layersOpen ? (
                <div className="yv-earth-layers-popover" data-testid="earth-layers-popover">
                  <div className="yv-earth-pop-sec">
                    <p className="yv-earth-pop-title">Yataverse /ipfs Basemap (0 External APIs)</p>
                    <div className="yv-earth-pop-list">
                      <label className="yv-earth-pop-check">
                        <span className="yv-earth-pop-check-left">
                          <input type="checkbox" checked={showCountries} onChange={(e) => setShowCountries(e.target.checked)} />
                          Countries 1:50m
                        </span>
                        <span className="yv-earth-pin-ok">{countriesState.status === 'ready' ? 'SHA-256 ✓' : '…'}</span>
                      </label>
                      <label className="yv-earth-pop-check">
                        <span className="yv-earth-pop-check-left">
                          <input type="checkbox" checked={showGraticule} onChange={(e) => setShowGraticule(e.target.checked)} />
                          30° Graticule
                        </span>
                      </label>
                      <label className="yv-earth-pop-check">
                        <span className="yv-earth-pop-check-left">
                          <input type="checkbox" checked={showDayNight} onChange={(e) => setShowDayNight(e.target.checked)} />
                          Day/Night &amp; Moon
                        </span>
                        <span className="yv-earth-pop-note" style={{ margin: 0 }}>60s cache</span>
                      </label>
                      <label className="yv-earth-pop-check">
                        <span className="yv-earth-pop-check-left">
                          <input type="checkbox" checked={showRoads} onChange={(e) => setShowRoads(e.target.checked)} />
                          Roads 1:10m (on-demand)
                        </span>
                        <span className="yv-earth-pop-note" style={{ margin: 0 }}>
                          {showRoads
                            ? roadsState.status === 'ready' ? '✓' : roadsState.status === 'error' ? 'err' : 'loading'
                            : Math.round(ROADS_META.gzipBytes / 1024 / 1024 * 10) / 10 + ' MB'}
                        </span>
                      </label>
                    </div>
                    <p className="yv-earth-pop-note">
                      {'/ipfs/' + COUNTRIES_META.cid.slice(0, 16) + '… · ' + COUNTRIES_META.license}
                    </p>
                  </div>
                  <div className="yv-earth-pop-sec">
                    <p className="yv-earth-pop-title">Ontology Layers</p>
                    <div className="yv-earth-pop-list">
                      <label className="yv-earth-pop-check">
                        <span className="yv-earth-pop-check-left">
                          <input type="checkbox" checked={showAirports} onChange={(e) => setShowAirports(e.target.checked)} />
                          {'Airports (' + filteredAirports.length + ')'}
                        </span>
                      </label>
                      <label className="yv-earth-pop-check">
                        <span className="yv-earth-pop-check-left">
                          <input type="checkbox" checked={showRoutes} onChange={(e) => setShowRoutes(e.target.checked)} />
                          {'Corridors (' + filteredRoutes.length + ')'}
                        </span>
                      </label>
                      <label className="yv-earth-pop-check">
                        <span className="yv-earth-pop-check-left">
                          <input type="checkbox" checked={showCorridorPhase} onChange={(e) => setShowCorridorPhase(e.target.checked)} />
                          Corridor Phase (analytical)
                        </span>
                      </label>
                      <label className="yv-earth-pop-check">
                        <span className="yv-earth-pop-check-left">
                          <input type="checkbox" checked={showDomainAnchors} onChange={(e) => setShowDomainAnchors(e.target.checked)} />
                          {'Domain Anchors (' + filteredAnchors.length + ')'}
                        </span>
                      </label>
                      <label className="yv-earth-pop-check">
                        <span className="yv-earth-pop-check-left">
                          <input type="checkbox" data-testid="overlay-toggle-hojin" checked={showHojinOverlay} onChange={(e) => setShowHojinOverlay(e.target.checked)} />
                          Hojin-Chishiki (1,568 pts · 53 arcs)
                        </span>
                      </label>
                      <label className="yv-earth-pop-check">
                        <span className="yv-earth-pop-check-left">
                          <input type="checkbox" data-testid="overlay-toggle-shijo" checked={showShijoOverlay} onChange={(e) => setShowShijoOverlay(e.target.checked)} />
                          Shijo-Chishiki (23 venues · 8 arcs)
                        </span>
                      </label>
                      <label className="yv-earth-pop-check">
                        <span className="yv-earth-pop-check-left">
                          <input type="checkbox" data-testid="overlay-toggle-keshiki" checked={showKeshikiOverlay} onChange={(e) => setShowKeshikiOverlay(e.target.checked)} />
                          Keshiki L0 Imagery (hypothesis · lazy LOD)
                        </span>
                      </label>
                    </div>
                  </div>
                  <div className="yv-earth-pop-sec">
                    <p className="yv-earth-pop-title">Conceptual Domains (ATG-Only)</p>
                    <div className="yv-earth-conceptual-list">
                      {unanchoredDomains.map((d) => (
                        <a key={d.domain_id} className="yv-earth-conceptual-chip" href={d.atg_href}>
                          {d.domain_id}
                        </a>
                      ))}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
            <span className="yv-earth-dock-sep" aria-hidden="true" />
            <button
              type="button"
              className={spatialFilter === 'all' ? 'yv-earth-btn yv-earth-btn-active' : 'yv-earth-btn'}
              aria-pressed={spatialFilter === 'all'}
              onClick={() => setSpatialFilter('all')}
            >
              All
            </button>
            <button
              type="button"
              className={spatialFilter === 'viewport' ? 'yv-earth-btn yv-earth-btn-active' : 'yv-earth-btn'}
              aria-pressed={spatialFilter === 'viewport'}
              onClick={() => setSpatialFilter('viewport')}
            >
              BBox
            </button>
            <button
              type="button"
              className={spatialFilter === 'radius' ? 'yv-earth-btn yv-earth-btn-active' : 'yv-earth-btn'}
              aria-pressed={spatialFilter === 'radius'}
              onClick={() => setSpatialFilter('radius')}
            >
              1500km
            </button>
            <span className="yv-earth-dock-sep" aria-hidden="true" />
            <button
              type="button"
              data-testid="vertex-toggle"
              aria-label="Toggle Vertex What-if graph"
              className={vertexOpen ? 'yv-earth-btn yv-earth-btn-vertex yv-earth-btn-active' : 'yv-earth-btn yv-earth-btn-vertex'}
              aria-pressed={vertexOpen}
              onClick={() => {
                setVertexOpen((prev) => {
                  const next = !prev;
                  if (next) setSqlOpen(false);
                  return next;
                });
              }}
            >
              Vertex
            </button>
          </>
        ) : isSubEarthScale ? (
          <>
            <button
              type="button"
              className="yv-earth-btn"
              onClick={() => {
                if (activeGlobalBuilding) {
                  setCameraCommandTarget({
                    ...computeBuildingHeroCamera({
                      lon: activeGlobalBuilding.lon,
                      lat: activeGlobalBuilding.lat,
                      heightMeters: activeGlobalBuilding.heightMeters,
                      band: activeScaleBand,
                    }),
                    animate: true,
                  });
                } else if (activeBimPack) {
                  setCameraCommandTarget({
                    ...computeBuildingHeroCamera({
                      lon: activeBimPack.lon,
                      lat: activeBimPack.lat,
                      heightMeters: activeBimPack.heightMeters,
                      band: activeScaleBand,
                    }),
                    animate: true,
                  });
                } else if (activeRegionId !== 'jp-tokyo-marunouchi') {
                  const ui = GLOBAL_CITY_UI_DESCRIPTORS[activeRegionId];
                  setCameraCommandTarget({
                    longitude: ui.center[0],
                    latitude: ui.center[1],
                    zoom: activeRegionId === GLOBAL_FALLBACK_REGION_ID ? 3.3 : ui.overviewZoom,
                    pitch: activeRegionId === GLOBAL_FALLBACK_REGION_ID ? 0 : 48,
                    bearing: activeRegionId === GLOBAL_FALLBACK_REGION_ID ? 0 : -16,
                    animate: true,
                  });
                } else {
                  const spec = SEAMLESS_BAND_SPEC_MAP[activeScaleBand];
                  setCameraCommandTarget({
                    longitude: spec.defaultCenter[0],
                    latitude: spec.defaultCenter[1],
                    zoom: spec.nominalZoom,
                    pitch: spec.targetPitchDeg,
                    bearing: spec.targetBearingDeg,
                    animate: true,
                  });
                }
                setCameraCommandNonce((n) => n + 1);
              }}
            >
              Reset View
            </button>
            <span className="yv-earth-dock-sep" aria-hidden="true" />
            {(() => {
              const bandIdx = SEAMLESS_SCALE_BANDS.indexOf(activeScaleBand);
              const innerBand = bandIdx > 1 ? SEAMLESS_SCALE_BANDS[bandIdx - 1] : null;
              const outerBand = bandIdx >= 0 && bandIdx < SEAMLESS_SCALE_BANDS.length - 1 ? SEAMLESS_SCALE_BANDS[bandIdx + 1] : null;
              return (
                <>
                  {innerBand && isPersistentMapBand(innerBand) ? (
                    <button
                      type="button"
                      className="yv-earth-btn"
                      onClick={() => switchScaleBand(innerBand)}
                    >
                      {'Zoom In · ' + SEAMLESS_BAND_SPEC_MAP[innerBand].shortLabel}
                    </button>
                  ) : null}
                  {outerBand ? (
                    <button
                      type="button"
                      className="yv-earth-btn"
                      onClick={() => switchScaleBand(outerBand)}
                    >
                      {'Zoom Out · ' + SEAMLESS_BAND_SPEC_MAP[outerBand].shortLabel}
                    </button>
                  ) : null}
                </>
              );
            })()}
            <span className="yv-earth-dock-sep" aria-hidden="true" />
            <button
              type="button"
              data-testid="vertex-toggle"
              aria-label="Toggle Tokyo Station Compliance Vertex What-if"
              className={vertexOpen ? 'yv-earth-btn yv-earth-btn-vertex yv-earth-btn-active' : 'yv-earth-btn yv-earth-btn-vertex'}
              aria-pressed={vertexOpen}
              onClick={() => {
                setVertexOpen((prev) => {
                  const next = !prev;
                  if (next) {
                    if (activeRegionId === 'jp-tokyo-marunouchi') {
                      setSubEarthVertexScenario((cur) => cur ?? (activeBimPack ? 'building-flood-substation-bi' : 'roadwork-art77'));
                      void ensureTokyoSemanticGraph();
                    } else {
                      setSubEarthVertexScenario((cur) => (cur && isGlobalVertexScenario(cur) ? cur : 'carbon-mandate-ll97-epbd'));
                    }
                    setSqlOpen(false);
                  }
                  return next;
                });
              }}
            >
              Vertex
            </button>
            <span className="yv-earth-dock-sep" aria-hidden="true" />
            <button
              type="button"
              className="yv-earth-btn yv-earth-btn-vertex"
              onClick={() => {
                setProjection('globe');
                switchScale('earth');
              }}
            >
              L0 Earth 3D
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="yv-earth-btn"
              onClick={() => setCosmicResetNonce((n) => n + 1)}
            >
              Reset View
            </button>
            <span className="yv-earth-dock-sep" aria-hidden="true" />
            {activeFrameMeta.childScale ? (
              <button
                type="button"
                className="yv-earth-btn"
                onClick={() => switchScale(activeFrameMeta.childScale!)}
              >
                {'Zoom In · ' + COSMIC_REFERENCE_FRAMES[activeFrameMeta.childScale].shortLabel}
              </button>
            ) : null}
            {activeFrameMeta.parentScale ? (
              <button
                type="button"
                className="yv-earth-btn"
                onClick={() => switchScale(activeFrameMeta.parentScale!)}
              >
                {'Zoom Out · ' + COSMIC_REFERENCE_FRAMES[activeFrameMeta.parentScale].shortLabel}
              </button>
            ) : null}
            {(activeScale === 'earth-moon' || activeScale === 'solar-system') ? (
              <>
                <span className="yv-earth-dock-sep" aria-hidden="true" />
                <button
                  type="button"
                  data-testid="vertex-toggle"
                  aria-label="Toggle Vertex What-if graph"
                  className={vertexOpen ? 'yv-earth-btn yv-earth-btn-vertex yv-earth-btn-active' : 'yv-earth-btn yv-earth-btn-vertex'}
                  aria-pressed={vertexOpen}
                  onClick={() => {
                    setVertexTab('cosmic');
                    setVertexOpen((prev) => !prev);
                  }}
                >
                  Vertex
                </button>
              </>
            ) : null}
            <span className="yv-earth-dock-sep" aria-hidden="true" />
            <button
              type="button"
              className="yv-earth-btn yv-earth-btn-vertex"
              onClick={() => {
                setProjection('globe');
                switchScale('earth');
              }}
            >
              L0 Earth 3D
            </button>
          </>
        )}
      </div>

      {/* Bottom-center compact Sumi telemetry capsule */}
      <div className="yv-earth-capsule-wrap">
        <button
          type="button"
          className="yv-earth-capsule"
          data-testid="earth-sql-capsule"
          aria-expanded={sqlOpen}
          onClick={() => {
            setSqlOpen((prev) => {
              const next = !prev;
              if (next) setLayersOpen(false);
              return next;
            });
          }}
        >
          <span>{isEarthScale ? (activeScaleBand === 'L0.5' ? 'L0.5 Orbit' : 'Earth Map') : isSubEarthScale ? SEAMLESS_BAND_SPEC_MAP[activeScaleBand].label : activeFrameMeta.label}</span>
          <span className="atg-capsule-sep">|</span>
          <span className="atg-capsule-cmd">SQL ⌘J</span>
          <span className="atg-capsule-sep">|</span>
          {isSubEarthScale ? (
            <span>
              {activeRegionId === 'jp-tokyo-marunouchi'
                ? `${subEarthGeoState.data?.activeFeatureCount ?? 0} feat · `
                : `${GLOBAL_CITY_UI_DESCRIPTORS[activeRegionId].switcherLabel} · `}
              <span className={subEarthGeoState.status === 'ready' || activeRegionId !== 'jp-tokyo-marunouchi' ? 'yv-earth-capsule-ok' : undefined}>
                {subEarthGeoState.status === 'ready' || activeRegionId !== 'jp-tokyo-marunouchi' ? '2-pin SHA-256 ✓ · 0 external hosts' : 'Verifying…'}
              </span>
            </span>
          ) : isEarthScale ? (
            <span>
              {temporalLayer === 'lineage' && lineageState
                ? `${lineageState.activeThinkers.length} / ${lineageState.totalThinkers} thinkers · `
                : temporalLayer === 'forecast' && forecastState
                  ? `${forecastState.observedCount} obs · ${forecastState.hypothesisCount} hyp · `
                  : temporalLayer === 'geotime' && geotimeTracks
                    ? `${geotimeTracks.length} tracks · `
                    : temporalLayer === 'realtime' && activeRealtimeData
                      ? `${activeRealtimeData.objectCount} live · ${activeRealtimeData.linkCount} links · `
                      : temporalLayer === 'domains' && activeDomainShardsData
                        ? `${activeDomainShardsData.entityCount} obj · ${activeDomainShardsData.linkCount} links · `
                        : `${totalVisibleObjects} obj · ${totalVisibleArcs} arcs · `}
              <span
                className={
                  temporalLayer === 'domains'
                    ? (activeDomainShardsData?.allTwoPinVerified ? 'yv-earth-capsule-ok' : undefined)
                    : (countriesState.status === 'ready' ? 'yv-earth-capsule-ok' : undefined)
                }
              >
                {temporalLayer === 'domains'
                  ? (activeDomainShardsData?.allTwoPinVerified ? '2-pin SHA-256 ✓' : 'Shards …')
                  : (countriesState.status === 'ready' ? 'Basemap SHA-256 ✓' : 'Basemap …')}
              </span>
            </span>
          ) : (
            <span>
              {activeFrameMeta.frameId + ' · '}
              <span className="yv-earth-capsule-ok">
                {activeRealtimeData?.spaceWeather && (activeScale === 'earth-moon' || activeScale === 'solar-system')
                  ? 'SWPC ' + activeRealtimeData.spaceWeather.gScale + ' · 0 external hosts'
                  : '0 external hosts'}
              </span>
            </span>
          )}
        </button>
      </div>

      {vertexPanel}
      {objectView}
      {sqlDrawer}
    </main>
  );
}
