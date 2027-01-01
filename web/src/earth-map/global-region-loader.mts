// AWAI-5134: Strict worldwide zero-waste lazy region & single-building BIM loader,
// deep-link URL parsers, unified 6-city BIM normalizer, city cartographic backdrops
// (zero external tiles), and Murakumo Qwen4 multilingual city/carbon-mandate UI metadata.
// - L4..L0: ZERO fetches to regions-manifest, region/*, buildings-index, building-bim/*,
//   global-weather/*, or any region/BIM /ipfs CID.
// - L-0.5..L-2: ONLY the 1 active region's buildings-index + live weather (5 other cities = 0 B);
//   non-flagship coordinates resolve global-195-fallback (3.5 KiB 195-country bridge only).
// - L-2.5..L-3: ONLY the 1 selected building's verified BIM + 9-domain lifecycle (cached in memory).
// Zero node:* imports, zero DOM globals, zero external hosts, Node 22/24/26 strip-types compatible.
import { GLOBAL_BUILDING_TWIN_MANIFEST } from '../../../ontology/sub-earth/global-building-twin-manifest.mts';
import {
  GLOBAL_ALL_BUILDING_IDS,
  GLOBAL_FALLBACK_REGION_ID,
  GLOBAL_FLAGSHIP_REGIONS,
  GLOBAL_FLAGSHIP_REGION_IDS,
  GLOBAL_INTERNATIONAL_BUILDING_IDS,
  GLOBAL_INTERNATIONAL_REGION_IDS,
  getGlobalRegionDescriptor,
  getGlobalRegionForBuilding,
  isValidGlobalBuildingId,
  isValidGlobalFlagshipRegionId,
  isValidGlobalInternationalBuildingId,
  isValidGlobalInternationalRegionId,
  resolveGlobalRegionForPoint,
  validateGlobal195Bridge,
  validateGlobalRegionPack,
  verifyGlobalBlockTwoPin,
  type Global195CountriesBridgePayload,
  type GlobalBuildingIndexEntry,
  type GlobalBuildingRecord,
  type GlobalBuildingId,
  type GlobalCityWeatherObservation,
  type GlobalCurrencyCode,
  type GlobalFlagshipRegionId,
  type GlobalInternationalBuildingId,
  type GlobalInternationalRegionId,
  type GlobalManifestBlockPin,
  type GlobalRegionOrFallbackId,
  type GlobalRegionPackPayload,
} from '../../../ontology/sub-earth/global-building-twin-ontology.mts';
import type {
  BuildingContractRecord,
  BuildingEquipmentAsset,
  BuildingPhotoSourceRef,
  BuildingStoreySlice,
  PhotoReconstructedBimElement,
  PilotBuildingId,
  SingleBuildingBimPackPayload,
} from '../../../ontology/sub-earth/building-bim-lifecycle-ontology.mts';
import { resolveSameOriginSubEarthTileUrl } from '../../../ontology/sub-earth/tokyo-station-ontology.mts';
import {
  BIM_MEP_CATEGORY_META,
  PILOT_BUILDING_SHORT_LABELS,
  isMepAssetVisibleInStoreyFilter,
  resolvePilotBuildingIdFromFocus,
  type BimStoreyFilterId,
} from './building-bim-loader.mts';
import type { SeamlessScaleBandId } from './seamless-scale-controller.mts';
import type { SubEarthLoaderIoOptions } from './sub-earth-loader.mts';

// Murakumo Qwen4-35B-A3B multilingual city & carbon-mandate caption offload (dan node, 9.8s, $0 marginal)
export const PHASE7B_MURAKUMO_UI_PROMPT_SHA256 =
  '2f50de2650a46efc4850c2026837cea401e68b02d9dbb076abdaac4be4113781' as const;

export type GlobalJurisdictionCode =
  | 'JP'
  | 'US-NYC'
  | 'GB-ENG'
  | 'FR-EU'
  | 'SG'
  | 'AU-NSW'
  | 'GLOBAL-195';

export interface GlobalCityBackdropWaterPoly {
  readonly id: string;
  readonly label: string;
  readonly polygon: ReadonlyArray<readonly [number, number]>;
}

export interface GlobalCityBackdropWaterway {
  readonly id: string;
  readonly label: string;
  readonly widthPx: number;
  readonly path: ReadonlyArray<readonly [number, number]>;
}

export interface GlobalCityContextBlock {
  readonly id: string;
  readonly heightM: number;
  readonly polygon: ReadonlyArray<readonly [number, number]>;
}

export interface GlobalCityUiDescriptor {
  readonly regionId: GlobalRegionOrFallbackId;
  readonly countryIso2: string;
  readonly jurisdiction: GlobalJurisdictionCode;
  readonly switcherLabel: string;
  readonly globeAnchorLabel: string;
  readonly cityNameEn: string;
  readonly cityNameJa: string;
  readonly captionJa: string;
  readonly captionEn: string;
  readonly carbonCodeShort: string;
  readonly hazardAgencyShort: string;
  readonly statutoryCodeShort: string;
  readonly currency: GlobalCurrencyCode | 'USD';
  readonly center: readonly [lon: number, lat: number];
  readonly overviewZoom: number;
  readonly defaultBuildingId: GlobalBuildingId | null;
  readonly contextCountryIsos: readonly string[];
}

export const GLOBAL_CITY_UI_DESCRIPTORS: Readonly<Record<GlobalRegionOrFallbackId, GlobalCityUiDescriptor>> = Object.freeze({
  'jp-tokyo-marunouchi': Object.freeze({
    regionId: 'jp-tokyo-marunouchi',
    countryIso2: 'JP',
    jurisdiction: 'JP',
    switcherLabel: 'Tokyo JP',
    globeAnchorLabel: 'Tokyo · Marunouchi (JP)',
    cityNameEn: 'Tokyo · Marunouchi',
    cityNameJa: '東京・丸の内・八重洲',
    captionJa: '丸之内 東京 高層 省エネ基準',
    captionEn: 'Marunouchi Tokyo High-Rise Energy Code',
    carbonCodeShort: '改正省エネ法 / ZEB',
    hazardAgencyShort: 'MLIT / J-SHIS 荒川・神田水害',
    statutoryCodeShort: '建築基準法 第12条 / 消防法',
    currency: 'JPY',
    center: Object.freeze([139.7668, 35.6810] as const),
    overviewZoom: 15.1,
    defaultBuildingId: 'marunouchi-building',
    contextCountryIsos: Object.freeze(['JP', 'KR', 'KP', 'CN', 'TW', 'RU'] as const),
  }),
  'us-nyc-midtown': Object.freeze({
    regionId: 'us-nyc-midtown',
    countryIso2: 'US',
    jurisdiction: 'US-NYC',
    switcherLabel: 'NYC US',
    globeAnchorLabel: 'New York · Midtown (US)',
    cityNameEn: 'New York City',
    cityNameJa: 'ニューヨーク・マンハッタン',
    captionJa: 'ミッドタウン NYC LL97 炭素規制',
    captionEn: 'Midtown NYC LL97 Carbon Cap',
    carbonCodeShort: 'NYC LL97 (Carbon Cap)',
    hazardAgencyShort: 'FEMA NFHL Coastal Surge (Zone AE)',
    statutoryCodeShort: 'NYC LL11 (FISP) / IBC / NFPA',
    currency: 'USD',
    center: Object.freeze([-73.9985, 40.7332] as const),
    overviewZoom: 12.85,
    defaultBuildingId: 'one-world-trade-center',
    contextCountryIsos: Object.freeze(['US', 'CA'] as const),
  }),
  'gb-london-city': Object.freeze({
    regionId: 'gb-london-city',
    countryIso2: 'GB',
    jurisdiction: 'GB-ENG',
    switcherLabel: 'London GB',
    globeAnchorLabel: 'London · City (GB)',
    cityNameEn: 'London City',
    cityNameJa: 'ロンドン・シティ / カナリーワーフ',
    captionJa: 'ロンドン シティ 省エネ 基準',
    captionEn: 'London City Energy Performance',
    carbonCodeShort: 'UK MEES EPC / SECR',
    hazardAgencyShort: 'UK EA Thames Tidal Flood Barrier',
    statutoryCodeShort: 'UK BSA 2022 (Golden Thread)',
    currency: 'GBP',
    center: Object.freeze([-0.0620, 51.5092] as const),
    overviewZoom: 12.95,
    defaultBuildingId: '22-bishopsgate',
    contextCountryIsos: Object.freeze(['GB', 'IE', 'FR', 'BE', 'NL'] as const),
  }),
  'fr-paris-ladefense': Object.freeze({
    regionId: 'fr-paris-ladefense',
    countryIso2: 'FR',
    jurisdiction: 'FR-EU',
    switcherLabel: 'Paris FR',
    globeAnchorLabel: 'Paris · La Défense (FR)',
    cityNameEn: 'Paris La Défense',
    cityNameJa: 'パリ・ラ・デファンス',
    captionJa: 'ラ・デファンス 炭素 規制',
    captionEn: 'La Défense Carbon Regulation',
    carbonCodeShort: 'EU EPBD / Décret Tertiaire',
    hazardAgencyShort: 'Géorisques PPRI Seine Flood Basin',
    statutoryCodeShort: 'France CCH IGH R146 / Eurocodes',
    currency: 'EUR',
    center: Object.freeze([2.2439, 48.8889] as const),
    overviewZoom: 14.35,
    defaultBuildingId: 'tour-first',
    contextCountryIsos: Object.freeze(['FR', 'GB', 'BE', 'DE', 'CH', 'ES', 'IT'] as const),
  }),
  'sg-singapore-marina': Object.freeze({
    regionId: 'sg-singapore-marina',
    countryIso2: 'SG',
    jurisdiction: 'SG',
    switcherLabel: 'Singapore SG',
    globeAnchorLabel: 'Singapore · Marina Bay (SG)',
    cityNameEn: 'Singapore Marina Bay',
    cityNameJa: 'シンガポール・マリーナベイ',
    captionJa: 'マリーナベイ 省エネ 基準',
    captionEn: 'Marina Bay Energy Efficiency',
    carbonCodeShort: 'BCA Green Mark 2021',
    hazardAgencyShort: 'PUB Coastal Protection & Drainage',
    statutoryCodeShort: 'BCA Building Control Act (PSI)',
    currency: 'SGD',
    center: Object.freeze([103.8502, 1.2804] as const),
    overviewZoom: 14.45,
    defaultBuildingId: 'capitaspring',
    contextCountryIsos: Object.freeze(['SG', 'MY', 'ID'] as const),
  }),
  'au-sydney-cbd': Object.freeze({
    regionId: 'au-sydney-cbd',
    countryIso2: 'AU',
    jurisdiction: 'AU-NSW',
    switcherLabel: 'Sydney AU',
    globeAnchorLabel: 'Sydney · CBD (AU)',
    cityNameEn: 'Sydney CBD',
    cityNameJa: 'シドニー CBD・バランガルー',
    captionJa: 'シドニー CBD 省エネ 基準',
    captionEn: 'Sydney CBD Energy Efficiency',
    carbonCodeShort: 'AU NCC 2022 / NABERS',
    hazardAgencyShort: 'NSW SES Coastal Surge & Wind',
    statutoryCodeShort: 'NSW EP&A AFSS / NCC 2022',
    currency: 'AUD',
    center: Object.freeze([151.2072, -33.8636] as const),
    overviewZoom: 14.55,
    defaultBuildingId: 'salesforce-tower-sydney',
    contextCountryIsos: Object.freeze(['AU', 'NZ'] as const),
  }),
  'global-195-fallback': Object.freeze({
    regionId: 'global-195-fallback',
    countryIso2: 'DE',
    jurisdiction: 'GLOBAL-195',
    switcherLabel: '195 Nations',
    globeAnchorLabel: '195 Nations · Universal Bridge',
    cityNameEn: '195 Nations Universal Bridge',
    cityNameJa: '世界195か国 ユニバーサル橋渡し',
    captionJa: 'ISO 19650 / IFC 4.3 / GLEIF LEI 195か国標準',
    captionEn: 'ISO 19650 / IFC 4.3 / GLEIF LEI Universal Frame',
    carbonCodeShort: 'ISO 19650 / IFC 4.3',
    hazardAgencyShort: 'Regional Hub Routing (0 city packs loaded)',
    statutoryCodeShort: 'ISO 17442 GLEIF LEI / Overture H3',
    currency: 'USD',
    center: Object.freeze([13.405, 52.52] as const),
    overviewZoom: 3.3,
    defaultBuildingId: null,
    contextCountryIsos: Object.freeze([] as const),
  }),
});

export const GLOBAL_SWITCHER_ORDER: readonly GlobalRegionOrFallbackId[] = Object.freeze([
  'jp-tokyo-marunouchi',
  'us-nyc-midtown',
  'gb-london-city',
  'fr-paris-ladefense',
  'sg-singapore-marina',
  'au-sydney-cbd',
  'global-195-fallback',
] as const);

export const GLOBAL_BUILDING_SHORT_LABELS: Readonly<Record<GlobalBuildingId, string>> = Object.freeze({
  ...PILOT_BUILDING_SHORT_LABELS,
  'one-world-trade-center': 'One WTC 541m',
  'empire-state-building': 'Empire State 381m',
  '30-hudson-yards': '30 Hudson Yards 387m',
  '22-bishopsgate': '22 Bishopsgate 278m',
  'the-shard': 'The Shard 310m',
  'one-canada-square': 'One Canada Sq 235m',
  'tour-first': 'Tour First 231m',
  'tour-majunga': 'Tour Majunga 194m',
  'tour-hekla': 'Tour Hekla 220m',
  'mbfc-tower-3': 'MBFC Tower 3 245m',
  'capitaspring': 'CapitaSpring 280m',
  'guoco-tower': 'Guoco Tower 290m',
  'salesforce-tower-sydney': 'Salesforce Tower 263m',
  'crown-sydney-barangaroo': 'Crown Sydney 271m',
  'chifley-tower': 'Chifley Tower 244m',
});

// Sample reference coordinates for non-flagship UN states on the 195-Country Bridge MapView
export const FALLBACK_COUNTRY_SAMPLE_COORDS: Readonly<Record<string, {
  readonly city: string;
  readonly lat: number;
  readonly lon: number;
}>> = Object.freeze({
  DE: Object.freeze({ city: 'Berlin', lat: 52.52, lon: 13.405 }),
  BR: Object.freeze({ city: 'São Paulo', lat: -23.5505, lon: -46.6333 }),
  EG: Object.freeze({ city: 'Cairo', lat: 30.0444, lon: 31.2357 }),
  KE: Object.freeze({ city: 'Nairobi', lat: -1.2921, lon: 36.8219 }),
  IN: Object.freeze({ city: 'Mumbai', lat: 19.076, lon: 72.8777 }),
  KR: Object.freeze({ city: 'Seoul', lat: 37.5665, lon: 126.978 }),
  AE: Object.freeze({ city: 'Dubai', lat: 25.2048, lon: 55.2708 }),
  CH: Object.freeze({ city: 'Zurich', lat: 47.3769, lon: 8.5417 }),
  CA: Object.freeze({ city: 'Toronto', lat: 43.6532, lon: -79.3832 }),
  MX: Object.freeze({ city: 'Mexico City', lat: 19.4326, lon: -99.1332 }),
  ZA: Object.freeze({ city: 'Johannesburg', lat: -26.2041, lon: 28.0473 }),
  NL: Object.freeze({ city: 'Amsterdam', lat: 52.3676, lon: 4.9041 }),
  ES: Object.freeze({ city: 'Madrid', lat: 40.4168, lon: -3.7038 }),
  IT: Object.freeze({ city: 'Milan', lat: 45.4642, lon: 9.19 }),
  SE: Object.freeze({ city: 'Stockholm', lat: 59.3293, lon: 18.0686 }),
  NZ: Object.freeze({ city: 'Auckland', lat: -36.8485, lon: 174.7633 }),
});

// Pure WGS84 architectural river/harbor water geometry for the 5 international flagship cities (0 external tiles!)
export const INTERNATIONAL_CITY_WATER_BACKDROPS: Readonly<Record<
  GlobalInternationalRegionId,
  {
    readonly waterPolygons: readonly GlobalCityBackdropWaterPoly[];
    readonly waterways: readonly GlobalCityBackdropWaterway[];
    readonly gridHalfLonDeg: number;
    readonly gridHalfLatDeg: number;
    readonly gridStepLonDeg: number;
    readonly gridStepLatDeg: number;
  }
>> = Object.freeze({
  'us-nyc-midtown': Object.freeze({
    waterPolygons: Object.freeze([
      Object.freeze({
        id: 'nyc-hudson-river',
        label: 'Hudson River',
        polygon: Object.freeze([
          [-74.036, 40.680], [-74.0195, 40.701], [-74.0172, 40.715], [-74.0130, 40.735],
          [-74.0085, 40.755], [-73.9980, 40.778], [-74.0180, 40.782], [-74.0300, 40.755],
          [-74.0360, 40.720], [-74.0460, 40.685], [-74.036, 40.680],
        ] as const),
      }),
      Object.freeze({
        id: 'nyc-east-river',
        label: 'East River & Upper Bay',
        polygon: Object.freeze([
          [-74.014, 40.698], [-74.002, 40.703], [-73.989, 40.709], [-73.974, 40.722],
          [-73.972, 40.742], [-73.963, 40.762], [-73.949, 40.776], [-73.941, 40.766],
          [-73.956, 40.746], [-73.962, 40.722], [-73.979, 40.704], [-73.998, 40.694],
          [-74.020, 40.680], [-74.014, 40.698],
        ] as const),
      }),
    ] as const),
    waterways: Object.freeze([] as const),
    gridHalfLonDeg: 0.048,
    gridHalfLatDeg: 0.048,
    gridStepLonDeg: 0.0028,
    gridStepLatDeg: 0.0022,
  }),
  'gb-london-city': Object.freeze({
    waterPolygons: Object.freeze([
      Object.freeze({
        id: 'london-thames-basin',
        label: 'River Thames',
        polygon: Object.freeze([
          [-0.125, 51.506], [-0.105, 51.509], [-0.088, 51.5082], [-0.072, 51.5055],
          [-0.056, 51.5028], [-0.042, 51.5070], [-0.028, 51.5082], [-0.014, 51.5015],
          [-0.002, 51.4950], [0.014, 51.5025], [0.014, 51.4985], [-0.002, 51.4910],
          [-0.017, 51.4978], [-0.030, 51.5045], [-0.044, 51.5032], [-0.058, 51.4995],
          [-0.074, 51.5025], [-0.090, 51.5055], [-0.107, 51.5062], [-0.125, 51.503],
          [-0.125, 51.506],
        ] as const),
      }),
    ] as const),
    waterways: Object.freeze([
      Object.freeze({
        id: 'london-canary-dock',
        label: 'West India Docks',
        widthPx: 8,
        path: Object.freeze([[-0.027, 51.5062], [-0.017, 51.5065], [-0.011, 51.5062]] as const),
      }),
    ] as const),
    gridHalfLonDeg: 0.068,
    gridHalfLatDeg: 0.030,
    gridStepLonDeg: 0.0036,
    gridStepLatDeg: 0.0022,
  }),
  'fr-paris-ladefense': Object.freeze({
    waterPolygons: Object.freeze([
      Object.freeze({
        id: 'paris-seine-loop',
        label: 'River Seine',
        polygon: Object.freeze([
          [2.212, 48.868], [2.228, 48.874], [2.244, 48.8825], [2.256, 48.8875],
          [2.268, 48.8965], [2.282, 48.9055], [2.286, 48.9030], [2.272, 48.8940],
          [2.260, 48.8850], [2.248, 48.8800], [2.231, 48.8715], [2.216, 48.8655],
          [2.212, 48.868],
        ] as const),
      }),
    ] as const),
    waterways: Object.freeze([
      Object.freeze({
        id: 'paris-axe-historique',
        label: 'Axe Historique Esplanade',
        widthPx: 5,
        path: Object.freeze([[2.232, 48.8926], [2.2439, 48.8891], [2.262, 48.8837]] as const),
      }),
    ] as const),
    gridHalfLonDeg: 0.036,
    gridHalfLatDeg: 0.024,
    gridStepLonDeg: 0.0025,
    gridStepLatDeg: 0.0018,
  }),
  'sg-singapore-marina': Object.freeze({
    waterPolygons: Object.freeze([
      Object.freeze({
        id: 'sg-marina-bay-basin',
        label: 'Marina Bay & Singapore Strait',
        polygon: Object.freeze([
          [103.8528, 1.2872], [103.8582, 1.2880], [103.8602, 1.2825], [103.8568, 1.2785],
          [103.8592, 1.2725], [103.8760, 1.2660], [103.8760, 1.2580], [103.8340, 1.2580],
          [103.8340, 1.2695], [103.8465, 1.2715], [103.8542, 1.2752], [103.8562, 1.2798],
          [103.8535, 1.2842], [103.8528, 1.2872],
        ] as const),
      }),
    ] as const),
    waterways: Object.freeze([
      Object.freeze({
        id: 'sg-singapore-river',
        label: 'Singapore River',
        widthPx: 6,
        path: Object.freeze([[103.840, 1.290], [103.846, 1.2882], [103.8515, 1.2868], [103.8545, 1.2862]] as const),
      }),
    ] as const),
    gridHalfLonDeg: 0.030,
    gridHalfLatDeg: 0.025,
    gridStepLonDeg: 0.0022,
    gridStepLatDeg: 0.0020,
  }),
  'au-sydney-cbd': Object.freeze({
    waterPolygons: Object.freeze([
      Object.freeze({
        id: 'sydney-harbour-port-jackson',
        label: 'Sydney Harbour (Port Jackson)',
        polygon: Object.freeze([
          [151.186, -33.854], [151.201, -33.858], [151.205, -33.857], [151.2095, -33.8602],
          [151.2135, -33.8562], [151.224, -33.856], [151.236, -33.848], [151.236, -33.838],
          [151.186, -33.838], [151.186, -33.854],
        ] as const),
      }),
      Object.freeze({
        id: 'sydney-darling-harbour',
        label: 'Darling Harbour / Barangaroo',
        polygon: Object.freeze([
          [151.1965, -33.857], [151.2002, -33.8595], [151.2004, -33.8685], [151.2012, -33.8755],
          [151.1972, -33.8755], [151.1955, -33.8665], [151.1965, -33.857],
        ] as const),
      }),
    ] as const),
    waterways: Object.freeze([] as const),
    gridHalfLonDeg: 0.028,
    gridHalfLatDeg: 0.024,
    gridStepLonDeg: 0.0022,
    gridStepLatDeg: 0.0019,
  }),
});

/** Deterministic subtle context massing blocks around each international landmark so 3D scenes feel grounded. */
export function buildCityUrbanContextBlocks(
  buildings: readonly GlobalBuildingIndexEntry[],
): readonly GlobalCityContextBlock[] {
  const out: GlobalCityContextBlock[] = [];
  const offsets: readonly (readonly [number, number, number, number, number])[] = [
    [-95, -45, 22, 18, 62],
    [95, -52, 24, 20, 78],
    [-85, 88, 20, 24, 54],
    [88, 84, 26, 20, 88],
    [0, -108, 30, 18, 48],
    [0, 110, 28, 18, 66],
  ];
  for (const b of buildings) {
    const mPerDegLat = 110_950;
    const mPerDegLon = 111_320 * Math.cos((b.lat * Math.PI) / 180);
    offsets.forEach(([dx, dy, hw, hh, h], idx) => {
      const cx = b.lon + dx / mPerDegLon;
      const cy = b.lat + dy / mPerDegLat;
      const dlx = hw / mPerDegLon;
      const dly = hh / mPerDegLat;
      out.push({
        id: `${b.buildingId}-ctx-${idx}`,
        heightM: h,
        polygon: [
          [cx - dlx, cy - dly],
          [cx + dlx, cy - dly],
          [cx + dlx, cy + dly],
          [cx - dlx, cy + dly],
          [cx - dlx, cy - dly],
        ],
      });
    });
  }
  return out;
}

export function buildCityGridPaths(regionId: GlobalInternationalRegionId): ReadonlyArray<{ path: [number, number][] }> {
  const ui = GLOBAL_CITY_UI_DESCRIPTORS[regionId];
  const cfg = INTERNATIONAL_CITY_WATER_BACKDROPS[regionId];
  const [cLon, cLat] = ui.center;
  const lines: Array<{ path: [number, number][] }> = [];
  for (let lon = cLon - cfg.gridHalfLonDeg; lon <= cLon + cfg.gridHalfLonDeg; lon += cfg.gridStepLonDeg) {
    lines.push({ path: [[lon, cLat - cfg.gridHalfLatDeg], [lon, cLat + cfg.gridHalfLatDeg]] });
  }
  for (let lat = cLat - cfg.gridHalfLatDeg; lat <= cLat + cfg.gridHalfLatDeg; lat += cfg.gridStepLatDeg) {
    lines.push({ path: [[cLon - cfg.gridHalfLonDeg, lat], [cLon + cfg.gridHalfLonDeg, lat]] });
  }
  return lines;
}

export function buildCityGroundPlate(regionId: GlobalInternationalRegionId): ReadonlyArray<[number, number]> {
  const ui = GLOBAL_CITY_UI_DESCRIPTORS[regionId];
  const cfg = INTERNATIONAL_CITY_WATER_BACKDROPS[regionId];
  const [cLon, cLat] = ui.center;
  const padLon = cfg.gridHalfLonDeg * 1.45;
  const padLat = cfg.gridHalfLatDeg * 1.45;
  return [
    [cLon - padLon, cLat - padLat],
    [cLon + padLon, cLat - padLat],
    [cLon + padLon, cLat + padLat],
    [cLon - padLon, cLat + padLat],
    [cLon - padLon, cLat - padLat],
  ];
}

/** Dynamic hero framing zoom so tall supertalls (e.g. 541m One WTC) fit cleanly inside 1440×900 without top clipping. */
export function computeBuildingHeroCamera(input: {
  readonly lon: number;
  readonly lat: number;
  readonly heightMeters: number;
  readonly band: SeamlessScaleBandId;
}): {
  readonly longitude: number;
  readonly latitude: number;
  readonly zoom: number;
  readonly pitch: number;
  readonly bearing: number;
} {
  const { lon, lat, heightMeters, band } = input;
  const isL3 = band === 'L-3';
  let zoom = isL3 ? 16.05 : 15.85;
  let lonShift = 0.00058;
  let latShift = 0.00018;
  if (heightMeters >= 450) {
    zoom = isL3 ? 15.15 : 14.95;
    lonShift = 0.00145;
    latShift = 0.00045;
  } else if (heightMeters >= 340) {
    zoom = isL3 ? 15.45 : 15.25;
    lonShift = 0.00110;
    latShift = 0.00032;
  } else if (heightMeters >= 240) {
    zoom = isL3 ? 15.72 : 15.52;
    lonShift = 0.00088;
    latShift = 0.00024;
  }
  return {
    longitude: lon + lonShift,
    latitude: lat + latShift,
    zoom,
    pitch: 54,
    bearing: -24,
  };
}

// ── Deep-Link URL Parsers (Backward Compatible with Phase 6B!) ──────────────

function extractQueryString(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  const qIdx = trimmed.indexOf('?');
  if (qIdx >= 0) {
    const afterQ = trimmed.slice(qIdx + 1);
    const hIdx = afterQ.indexOf('#');
    return hIdx >= 0 ? afterQ.slice(0, hIdx) : afterQ;
  }
  if (trimmed.includes('=')) {
    const hIdx = trimmed.indexOf('#');
    return hIdx >= 0 ? trimmed.slice(0, hIdx) : trimmed;
  }
  return '';
}

const REGION_ALIASES: Readonly<Record<string, GlobalRegionOrFallbackId>> = Object.freeze({
  'jp-tokyo-marunouchi': 'jp-tokyo-marunouchi',
  tokyo: 'jp-tokyo-marunouchi',
  jp: 'jp-tokyo-marunouchi',
  'us-nyc-midtown': 'us-nyc-midtown',
  nyc: 'us-nyc-midtown',
  'new-york': 'us-nyc-midtown',
  us: 'us-nyc-midtown',
  'gb-london-city': 'gb-london-city',
  london: 'gb-london-city',
  gb: 'gb-london-city',
  uk: 'gb-london-city',
  'fr-paris-ladefense': 'fr-paris-ladefense',
  paris: 'fr-paris-ladefense',
  fr: 'fr-paris-ladefense',
  'sg-singapore-marina': 'sg-singapore-marina',
  singapore: 'sg-singapore-marina',
  sg: 'sg-singapore-marina',
  'au-sydney-cbd': 'au-sydney-cbd',
  sydney: 'au-sydney-cbd',
  au: 'au-sydney-cbd',
  'global-195-fallback': 'global-195-fallback',
  '195': 'global-195-fallback',
  global: 'global-195-fallback',
});

export function resolveGlobalBuildingIdFromToken(raw: string | null | undefined): GlobalBuildingId | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const tokyoMatch = resolvePilotBuildingIdFromFocus(trimmed);
  if (tokyoMatch) return tokyoMatch;
  const low = trimmed.toLowerCase();
  if (isValidGlobalBuildingId(low)) return low;
  const withoutBim = low.endsWith('-bim') ? low.slice(0, -4) : low;
  if (isValidGlobalBuildingId(withoutBim)) return withoutBim;
  const prefix = 'ri.ontology.yataverse.sub-earth.global-bldg-';
  if (low.startsWith(prefix)) {
    const slug = low.slice(prefix.length);
    if (isValidGlobalBuildingId(slug)) return slug;
  }
  return null;
}

export function parseGlobalBuildingParam(searchOrUrl = '', hash = ''): GlobalBuildingId | null {
  const fromSearch = resolveGlobalBuildingIdFromToken(
    new URLSearchParams(extractQueryString(searchOrUrl)).get('building'),
  );
  if (fromSearch) return fromSearch;
  if (hash) {
    const qIdx = hash.indexOf('?');
    if (qIdx >= 0) {
      const fromHash = resolveGlobalBuildingIdFromToken(
        new URLSearchParams(hash.slice(qIdx + 1)).get('building'),
      );
      if (fromHash) return fromHash;
    }
  }
  const focus = new URLSearchParams(extractQueryString(searchOrUrl)).get('focus');
  return resolveGlobalBuildingIdFromToken(focus);
}

export function parseGlobalRegionParam(searchOrUrl = '', hash = ''): GlobalRegionOrFallbackId {
  const readParam = (qs: string): string | null => new URLSearchParams(qs).get('region');
  const raw = readParam(extractQueryString(searchOrUrl))
    ?? (hash && hash.includes('?') ? readParam(hash.slice(hash.indexOf('?') + 1)) : null);
  if (raw) {
    const mapped = REGION_ALIASES[raw.trim().toLowerCase()];
    if (mapped) return mapped;
  }
  const bldg = parseGlobalBuildingParam(searchOrUrl, hash);
  if (bldg) {
    const desc = getGlobalRegionForBuilding(bldg);
    if (desc) return desc.regionId;
  }
  return 'jp-tokyo-marunouchi';
}

export function resolveGlobalWikiDeepLink(primaryKey: string): string {
  const pk = primaryKey.trim().toLowerCase();
  if (
    pk === 'iso19650-gleif-lei-195-crosswalk'
    || pk === 'iso-19650-gleif-lei-crosswalk'
    || pk === 'global-195-country-fallback'
  ) {
    return '/ontology/map?region=global-195-fallback&scale=L-2';
  }
  if (pk === 'global-carbon-building-safety-statutes') {
    return '/ontology/map?region=us-nyc-midtown&scale=L-2.5&building=one-world-trade-center&vertex=carbon-mandate-ll97-epbd';
  }
  const bldg = resolveGlobalBuildingIdFromToken(pk);
  if (bldg) {
    const region = getGlobalRegionForBuilding(bldg);
    if (region) {
      return '/ontology/map?region=' + encodeURIComponent(region.regionId)
        + '&scale=L-2.5&building=' + encodeURIComponent(bldg);
    }
  }
  return '/ontology/map?region=us-nyc-midtown&scale=L-2.5&building=one-world-trade-center';
}

// ── Strict Scale-Gated Lazy Loaders (Zero Waste: L4..L0 = 0, L-0.5..L-2 = 1 city only) ──

export function shouldFetchGlobalRegionForBand(band: SeamlessScaleBandId): boolean {
  return band === 'L-0.5'
    || band === 'L-1'
    || band === 'L-1.5'
    || band === 'L-2'
    || band === 'L-2.5'
    || band === 'L-3'
    || band === 'L-4';
}

export function shouldFetchGlobalBimForBand(band: SeamlessScaleBandId): boolean {
  return band === 'L-2.5' || band === 'L-3' || band === 'L-4';
}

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

function resolveSameOriginGlobalEndpoint(relativePath: string, baseUrl = ''): string {
  const trimmedBase = baseUrl.trim();
  if (!trimmedBase) return relativePath;
  let parsed: URL;
  try {
    parsed = new URL(trimmedBase);
  } catch {
    throw new Error('global-region-url-rejected: invalid baseUrl');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('global-region-url-rejected: baseUrl must use https');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('global-region-url-rejected: baseUrl must not include credentials, query, or hash');
  }
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrLoopbackHost(host)) {
    throw new Error('global-region-url-rejected: private or loopback baseUrl forbidden');
  }
  if (host !== 'yataverse.com' && !host.endsWith('.yataverse.com')) {
    throw new Error('global-region-url-rejected: external host forbidden (' + host + ')');
  }
  return parsed.origin + relativePath;
}

export function resolveSameOriginGlobalRegionIndexUrl(regionId: GlobalRegionOrFallbackId, baseUrl = ''): string {
  return resolveSameOriginGlobalEndpoint(
    '/ontology/v1/sub-earth/region/' + encodeURIComponent(regionId) + '/buildings-index',
    baseUrl,
  );
}

export function resolveSameOriginGlobalWeatherUrl(
  regionId: GlobalFlagshipRegionId,
  mode: 'live' | 'pinned' = 'live',
  baseUrl = '',
): string {
  const suffix = mode === 'pinned' ? '?mode=pinned' : '';
  return resolveSameOriginGlobalEndpoint(
    '/ontology/v1/sub-earth/global-weather/' + encodeURIComponent(regionId) + suffix,
    baseUrl,
  );
}

export function resolveSameOriginGlobalBuildingBimApiUrl(
  regionId: GlobalFlagshipRegionId,
  buildingId: GlobalBuildingId,
  baseUrl = '',
): string {
  return resolveSameOriginGlobalEndpoint(
    '/ontology/v1/sub-earth/region/' + encodeURIComponent(regionId) + '/building-bim/' + encodeURIComponent(buildingId),
    baseUrl,
  );
}

export function resolveSameOriginGlobalBuildingLifecycleApiUrl(
  regionId: GlobalFlagshipRegionId,
  buildingId: GlobalBuildingId,
  baseUrl = '',
): string {
  return resolveSameOriginGlobalEndpoint(
    '/ontology/v1/sub-earth/region/' + encodeURIComponent(regionId) + '/building-lifecycle/' + encodeURIComponent(buildingId),
    baseUrl,
  );
}

export function getPinnedGlobalRegionPackPin(regionId: GlobalInternationalRegionId): GlobalManifestBlockPin {
  const pin = GLOBAL_BUILDING_TWIN_MANIFEST.regionPacks.find((p) => p.regionId === regionId);
  if (!pin) throw new Error('global-region-pack-unpinned: ' + regionId);
  return pin;
}

async function defaultDecompressGzip(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('global-region-decompress-unsupported: DecompressionStream gzip unavailable');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('gzip'));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

async function defaultSha256Hex(bytes: Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error('global-region-sha256-unsupported: crypto.subtle unavailable');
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

export interface GlobalRegionBuildingsIndexResponse {
  readonly ok?: true;
  readonly regionId: GlobalInternationalRegionId;
  readonly basisCid?: string;
  readonly basisUrl?: string;
  readonly embedsFullBim: false;
  readonly buildingCount: number;
  readonly buildings: readonly GlobalBuildingIndexEntry[];
}

export interface GlobalWeatherApiResponse {
  readonly ok?: true;
  readonly regionId: GlobalFlagshipRegionId;
  readonly freshness: 'live-jma-edge' | 'live-open-meteo-edge' | 'pinned-ipfs-fallback';
  readonly observedAt: string;
  readonly ageSec?: number;
  readonly isStale?: boolean;
  readonly fallbackReason?: string | null;
  readonly externalBrowserHostsRequired: readonly [];
  readonly weather: GlobalCityWeatherObservation;
}

const cachedRegionIndices = new Map<string, GlobalRegionBuildingsIndexResponse>();
const cachedRegionWeathers = new Map<string, GlobalWeatherApiResponse>();
const cachedRegionPacks = new Map<string, GlobalRegionPackPayload>();
let cached195Bridge: { readonly url: string; readonly bridge: Global195CountriesBridgePayload } | null = null;

export function clearGlobalRegionLoaderCache(): void {
  cachedRegionIndices.clear();
  cachedRegionWeathers.clear();
  cachedRegionPacks.clear();
  cached195Bridge = null;
}

/**
 * Load lightweight 3-building index for ONLY the 1 active international flagship region.
 * L4..L0 perform ZERO fetches.
 */
export async function loadGlobalRegionBuildingsIndex(
  opts: SubEarthLoaderIoOptions & {
    readonly band: SeamlessScaleBandId;
    readonly regionId: GlobalInternationalRegionId;
  },
): Promise<{
  readonly fetched: boolean;
  readonly fromCache: boolean;
  readonly index: GlobalRegionBuildingsIndexResponse | null;
  readonly url: string | null;
}> {
  if (!shouldFetchGlobalRegionForBand(opts.band)) {
    return { fetched: false, fromCache: false, index: null, url: null };
  }
  const pin = getPinnedGlobalRegionPackPin(opts.regionId);
  const url = resolveSameOriginGlobalRegionIndexUrl(opts.regionId, opts.baseUrl ?? '');
  const useCache = !opts.fetchImpl;
  if (useCache && cachedRegionIndices.has(url)) {
    return { fetched: false, fromCache: true, index: cachedRegionIndices.get(url)!, url };
  }
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const res = await fetchImpl(url, { credentials: 'omit' });
  if (!res.ok) throw new Error('global-region-index-fetch-failed: ' + opts.regionId + ' status=' + res.status);
  const json = (await res.json()) as Record<string, unknown>;
  if (!json || typeof json !== 'object' || json.embedsFullBim !== false || !Array.isArray(json.buildings)) {
    throw new Error('global-region-index-invalid: ' + opts.regionId);
  }
  if (json.basisCid !== undefined && json.basisCid !== pin.cid) {
    throw new Error('global-region-index-pin-drift: ' + opts.regionId);
  }
  if (json.containsNaturalPersonPii === true || json.containsRawContractText === true) {
    throw new Error('global-region-index-policy-violation: ' + opts.regionId);
  }
  for (const b of json.buildings as Array<Record<string, unknown>>) {
    if ('bimElements' in b || 'lifecycleGraph' in b) {
      throw new Error('global-region-index-policy-violation: index must not embed full BIM');
    }
  }
  const typed = json as unknown as GlobalRegionBuildingsIndexResponse;
  if (useCache) cachedRegionIndices.set(url, typed);
  return { fetched: true, fromCache: false, index: typed, url };
}

/**
 * Load live regional weather for ONLY the 1 active flagship city via same-origin
 * /ontology/v1/sub-earth/global-weather/:regionId (zero external browser hosts!).
 * L4..L0 perform ZERO fetches.
 */
export async function loadGlobalRegionWeather(
  opts: {
    readonly band: SeamlessScaleBandId;
    readonly regionId: GlobalFlagshipRegionId;
    readonly mode?: 'live' | 'pinned';
    readonly baseUrl?: string;
    readonly fetchImpl?: typeof fetch;
  },
): Promise<{
  readonly fetched: boolean;
  readonly fromCache: boolean;
  readonly data: GlobalWeatherApiResponse | null;
  readonly url: string | null;
}> {
  if (!shouldFetchGlobalRegionForBand(opts.band)) {
    return { fetched: false, fromCache: false, data: null, url: null };
  }
  const url = resolveSameOriginGlobalWeatherUrl(opts.regionId, opts.mode ?? 'live', opts.baseUrl ?? '');
  const useCache = !opts.fetchImpl;
  if (useCache && cachedRegionWeathers.has(url)) {
    return { fetched: false, fromCache: true, data: cachedRegionWeathers.get(url)!, url };
  }
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const res = await fetchImpl(url, { credentials: 'omit' });
  if (!res.ok) throw new Error('global-weather-fetch-failed: ' + opts.regionId + ' status=' + res.status);
  const json = (await res.json()) as Record<string, unknown>;
  if (!json || typeof json !== 'object' || !json.weather) {
    throw new Error('global-weather-invalid: ' + opts.regionId);
  }
  if (!Array.isArray(json.externalBrowserHostsRequired) || json.externalBrowserHostsRequired.length !== 0) {
    throw new Error('global-weather-policy-violation: externalBrowserHostsRequired must be empty');
  }
  const typed = json as unknown as GlobalWeatherApiResponse;
  if (useCache) cachedRegionWeathers.set(url, typed);
  return { fetched: true, fromCache: false, data: typed, url };
}

/**
 * Load ONLY the tiny 3.5 KiB 195-country universal bridge /ipfs/<cid> block
 * (2-pin SHA-256 verified) when activeRegionId === 'global-195-fallback'.
 * Loads 0 flagship city packs! L4..L0 perform ZERO fetches.
 */
export async function loadGlobal195CountriesBridge(
  opts: SubEarthLoaderIoOptions & { readonly band: SeamlessScaleBandId },
): Promise<{
  readonly fetched: boolean;
  readonly fromCache: boolean;
  readonly bridge: Global195CountriesBridgePayload | null;
  readonly url: string | null;
  readonly verified: boolean;
}> {
  if (!shouldFetchGlobalRegionForBand(opts.band)) {
    return { fetched: false, fromCache: false, bridge: null, url: null, verified: false };
  }
  const pin = GLOBAL_BUILDING_TWIN_MANIFEST.countriesBridgeBlock;
  const resolvedUrl = resolveSameOriginSubEarthTileUrl(pin.url, opts.baseUrl ?? '');
  const useCache = !opts.fetchImpl && !opts.decompressGzip && !opts.sha256Hex;
  if (useCache && cached195Bridge?.url === resolvedUrl) {
    return { fetched: false, fromCache: true, bridge: cached195Bridge.bridge, url: resolvedUrl, verified: true };
  }
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const decompressGzip = opts.decompressGzip ?? defaultDecompressGzip;
  const sha256Hex = opts.sha256Hex ?? defaultSha256Hex;

  const res = await fetchImpl(resolvedUrl, { credentials: 'omit' });
  if (!res.ok) throw new Error('global-195-bridge-fetch-failed: status=' + res.status);
  const gzBytes = new Uint8Array(await res.arrayBuffer());
  const compSha = await sha256Hex(gzBytes);
  const rawBytes = await decompressGzip(gzBytes);
  const rawSha = await sha256Hex(rawBytes);
  verifyGlobalBlockTwoPin(gzBytes, rawBytes, pin, compSha, rawSha);
  const parsed = JSON.parse(new TextDecoder().decode(rawBytes)) as Global195CountriesBridgePayload;
  validateGlobal195Bridge(parsed);
  if (useCache) cached195Bridge = { url: resolvedUrl, bridge: parsed };
  return { fetched: true, fromCache: false, bridge: parsed, url: resolvedUrl, verified: true };
}

/**
 * Strict single-region / single-building lazy BIM loader for international cities:
 * - L4..L-2 or buildingId=null -> 0 fetches.
 * - L-2.5..L-4 -> fetches ONLY the active city's 2-pin SHA-256 verified /ipfs/<cid> pack,
 *   caches it in memory (0 duplicate fetches on re-select), and returns ONLY the 1 selected building.
 * - Leaves ALL 5 other flagship regions strictly at 0 bytes!
 */
export async function loadGlobalSingleBuildingBim(
  opts: SubEarthLoaderIoOptions & {
    readonly band: SeamlessScaleBandId;
    readonly regionId: GlobalInternationalRegionId;
    readonly buildingId: GlobalInternationalBuildingId | null;
  },
): Promise<{
  readonly fetched: boolean;
  readonly fromCache: boolean;
  readonly building: GlobalBuildingRecord | null;
  readonly regionPack: GlobalRegionPackPayload | null;
  readonly pin: GlobalManifestBlockPin | null;
  readonly url: string | null;
  readonly verified: boolean;
}> {
  if (!shouldFetchGlobalBimForBand(opts.band) || !opts.buildingId) {
    return { fetched: false, fromCache: false, building: null, regionPack: null, pin: null, url: null, verified: false };
  }
  const desc = getGlobalRegionDescriptor(opts.regionId);
  if (!desc || !(desc.buildingIds as readonly string[]).includes(opts.buildingId)) {
    throw new Error(`global-building-region-mismatch: ${opts.buildingId} not in ${opts.regionId}`);
  }
  const pin = getPinnedGlobalRegionPackPin(opts.regionId);
  const resolvedUrl = resolveSameOriginSubEarthTileUrl(pin.url, opts.baseUrl ?? '');
  const cacheKey = resolvedUrl + '|' + pin.cid;
  const useCache = !opts.fetchImpl && !opts.decompressGzip && !opts.sha256Hex;
  if (useCache && cachedRegionPacks.has(cacheKey)) {
    const pack = cachedRegionPacks.get(cacheKey)!;
    const building = pack.buildings.find((b) => b.buildingId === opts.buildingId) ?? null;
    return { fetched: false, fromCache: true, building, regionPack: pack, pin, url: resolvedUrl, verified: true };
  }

  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const decompressGzip = opts.decompressGzip ?? defaultDecompressGzip;
  const sha256Hex = opts.sha256Hex ?? defaultSha256Hex;

  const res = await fetchImpl(resolvedUrl, { credentials: 'omit' });
  if (!res.ok) throw new Error('global-region-pack-fetch-failed: ' + opts.regionId + ' status=' + res.status);
  const gzBytes = new Uint8Array(await res.arrayBuffer());
  const compSha = await sha256Hex(gzBytes);
  const rawBytes = await decompressGzip(gzBytes);
  const rawSha = await sha256Hex(rawBytes);
  verifyGlobalBlockTwoPin(gzBytes, rawBytes, pin, compSha, rawSha);
  const parsed = JSON.parse(new TextDecoder().decode(rawBytes)) as GlobalRegionPackPayload;
  validateGlobalRegionPack(parsed);
  if (useCache) cachedRegionPacks.set(cacheKey, parsed);
  const building = parsed.buildings.find((b) => b.buildingId === opts.buildingId) ?? null;
  if (!building) throw new Error('global-building-not-found-in-pack: ' + opts.buildingId);
  return { fetched: true, fromCache: false, building, regionPack: parsed, pin, url: resolvedUrl, verified: true };
}

// ── Unified 3D BIM & MEP Placement Adapter (All 6 Cities / 18 Buildings) ────

export interface UnifiedBimEquipmentRow {
  readonly assetId: string;
  readonly buildingId: string;
  readonly labelPrimary: string;
  readonly labelSecondary: string;
  readonly category: BuildingEquipmentAsset['category'];
  readonly brickClass: string;
  readonly unspscCode: string;
  readonly manufacturerName: string;
  readonly manufacturerLei: string | null;
  readonly manufacturerNationalId: string | null;
  readonly floorLocation: string;
  readonly usefulLifeYears: number;
  readonly backupFuelHours?: number;
  readonly activeRecallNoticeId?: string;
  readonly localStatutoryCodeRef: string;
  readonly nextInspectionDueIso?: string;
  readonly inspectionOverdue: boolean;
  readonly epistemicStatus: 'observed' | 'hypothesis';
}

export interface UnifiedBimMepPlacement {
  readonly asset: UnifiedBimEquipmentRow;
  readonly lon: number;
  readonly lat: number;
  readonly zBaseM: number;
  readonly heightM: number;
  readonly radiusM: number;
  readonly color: readonly [number, number, number];
  readonly hex: string;
  readonly shortLabel: string;
  readonly isUnderground: boolean;
  readonly tierKind: BuildingStoreySlice['tierKind'];
}

export interface UnifiedBuildingBimScenePack {
  readonly kind: 'tokyo' | 'global';
  readonly regionId: GlobalFlagshipRegionId;
  readonly jurisdiction: GlobalJurisdictionCode;
  readonly buildingId: GlobalBuildingId;
  readonly buildingRid: string;
  readonly phase4BuildingRid?: string;
  readonly externalCatalogId: string;
  readonly namePrimary: string;
  readonly nameSecondary: string;
  readonly address: string;
  readonly lat: number;
  readonly lon: number;
  readonly footprint: readonly (readonly [number, number])[];
  readonly heightMeters: number;
  readonly envelopeHeightMeters: number;
  readonly floorsAboveGround: number;
  readonly floorsBelowGround: number;
  readonly grossFloorAreaSqm: number;
  readonly completionYear: number;
  readonly structureType: string;
  readonly zoningCode: string;
  readonly districtEnergyConnected: boolean;
  readonly photoSources: readonly BuildingPhotoSourceRef[];
  readonly bimStoreys: readonly BuildingStoreySlice[];
  readonly bimElements: readonly PhotoReconstructedBimElement[];
  readonly resiliencePromptSha256: string;
  readonly resilienceFloodNote: string;
  readonly equipmentAssets: readonly UnifiedBimEquipmentRow[];
  readonly contracts: readonly BuildingContractRecord[];
  readonly tokyoPack?: SingleBuildingBimPackPayload;
  readonly globalBuilding?: GlobalBuildingRecord;
}

function formatNationalId(org: {
  readonly secCik?: string;
  readonly ukCompaniesHouse?: string;
  readonly frSiren?: string;
  readonly sgUen?: string;
  readonly auAbn?: string;
  readonly jpNtaCorporateNumber13?: string;
}): string | null {
  if (org.jpNtaCorporateNumber13) return 'NTA ' + org.jpNtaCorporateNumber13;
  if (org.secCik) return 'SEC ' + org.secCik;
  if (org.ukCompaniesHouse) return 'UK CH ' + org.ukCompaniesHouse;
  if (org.frSiren) return 'SIREN ' + org.frSiren;
  if (org.sgUen) return 'UEN ' + org.sgUen;
  if (org.auAbn) return 'ABN ' + org.auAbn;
  return null;
}

export function normalizeTokyoPackToUnified(pack: SingleBuildingBimPackPayload): UnifiedBuildingBimScenePack {
  return {
    kind: 'tokyo',
    regionId: 'jp-tokyo-marunouchi',
    jurisdiction: 'JP',
    buildingId: pack.buildingId,
    buildingRid: pack.buildingRid,
    phase4BuildingRid: pack.phase4BuildingRid,
    externalCatalogId: pack.plateauGmlId,
    namePrimary: pack.nameJa,
    nameSecondary: pack.nameEn,
    address: pack.addressJa,
    lat: pack.lat,
    lon: pack.lon,
    footprint: pack.footprint,
    heightMeters: pack.heightMeters,
    envelopeHeightMeters: pack.plateauHeightMeters,
    floorsAboveGround: pack.floorsAboveGround,
    floorsBelowGround: pack.floorsBelowGround,
    grossFloorAreaSqm: pack.grossFloorAreaSqm,
    completionYear: pack.completionYear,
    structureType: pack.structureTypeJa,
    zoningCode: pack.zoningCode,
    districtEnergyConnected: pack.dhcConnected,
    photoSources: pack.photoSources,
    bimStoreys: pack.bimStoreys,
    bimElements: pack.bimElements,
    resiliencePromptSha256: pack.photoHypothesisResilienceNotes.promptSha256,
    resilienceFloodNote: pack.photoHypothesisResilienceNotes.floodBcp,
    equipmentAssets: pack.equipmentAssets.map((e) => ({
      assetId: e.assetId,
      buildingId: e.buildingId,
      labelPrimary: e.labelJa,
      labelSecondary: e.labelEn,
      category: e.category,
      brickClass: e.brickClass,
      unspscCode: e.unspscCode,
      manufacturerName: e.manufacturerNameJa,
      manufacturerLei: null,
      manufacturerNationalId: e.manufacturerCorporateNumber ? 'NTA ' + e.manufacturerCorporateNumber : null,
      floorLocation: e.floorLocation,
      usefulLifeYears: e.usefulLifeYears,
      backupFuelHours: e.backupFuelHours,
      activeRecallNoticeId: e.activeRecallNoticeId,
      localStatutoryCodeRef: e.statutoryInspectionKind,
      nextInspectionDueIso: e.nextInspectionDueIso,
      inspectionOverdue: e.inspectionOverdue,
      epistemicStatus: e.epistemicStatus,
    })),
    contracts: pack.contracts,
    tokyoPack: pack,
  };
}

export function normalizeGlobalBuildingToUnified(b: GlobalBuildingRecord): UnifiedBuildingBimScenePack {
  const ui = GLOBAL_CITY_UI_DESCRIPTORS[b.regionId];
  return {
    kind: 'global',
    regionId: b.regionId,
    jurisdiction: ui.jurisdiction,
    buildingId: b.buildingId,
    buildingRid: b.buildingRid,
    externalCatalogId: b.overtureBuildingId,
    namePrimary: b.nameEn,
    nameSecondary: b.nameLocal,
    address: b.address,
    lat: b.lat,
    lon: b.lon,
    footprint: b.footprint,
    heightMeters: b.heightMeters,
    envelopeHeightMeters: b.heightMeters,
    floorsAboveGround: b.floorsAboveGround,
    floorsBelowGround: b.floorsBelowGround,
    grossFloorAreaSqm: b.grossFloorAreaSqm,
    completionYear: b.completionYear,
    structureType: b.structureTypeEn,
    zoningCode: b.zoningCode,
    districtEnergyConnected: b.districtEnergyConnected,
    photoSources: b.photoSources,
    bimStoreys: b.bimStoreys,
    bimElements: b.bimElements,
    resiliencePromptSha256: b.photoHypothesisResilienceNotes.promptSha256,
    resilienceFloodNote: b.photoHypothesisResilienceNotes.floodOrHazardBcp,
    equipmentAssets: b.equipmentAssets.map((e) => ({
      assetId: e.assetId,
      buildingId: e.buildingId,
      labelPrimary: e.labelEn,
      labelSecondary: e.labelLocal,
      category: e.category,
      brickClass: e.brickClass,
      unspscCode: e.unspscCode,
      manufacturerName: e.manufacturer.legalName,
      manufacturerLei: e.manufacturer.lei,
      manufacturerNationalId: formatNationalId(e.manufacturer),
      floorLocation: e.floorLocation,
      usefulLifeYears: e.usefulLifeYears,
      backupFuelHours: e.backupFuelHours,
      activeRecallNoticeId: e.activeRecallNoticeId,
      localStatutoryCodeRef: e.localStatutoryCodeRef,
      nextInspectionDueIso: e.nextInspectionDueIso,
      inspectionOverdue: e.inspectionOverdue,
      epistemicStatus: e.epistemicStatus,
    })),
    contracts: b.contracts,
    globalBuilding: b,
  };
}

function localOffsetToLngLat(
  centerLon: number,
  centerLat: number,
  dxMeters: number,
  dyMeters: number,
  bearingDeg = 17,
): readonly [number, number] {
  const mPerDegLat = 110_950;
  const mPerDegLon = 111_320 * Math.cos((centerLat * Math.PI) / 180);
  const rad = (bearingDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rx = dxMeters * cos - dyMeters * sin;
  const ry = dxMeters * sin + dyMeters * cos;
  return [centerLon + rx / mPerDegLon, centerLat + ry / mPerDegLat] as const;
}

export function computeUnifiedBimMepPlacements(
  pack: UnifiedBuildingBimScenePack,
  filter: BimStoreyFilterId,
): readonly UnifiedBimMepPlacement[] {
  const undergroundSlice = pack.bimStoreys.find((s) => s.tierKind === 'underground');
  const rooftopSlice = pack.bimStoreys.find((s) => s.tierKind === 'rooftop-mech');
  const baseUnderZ = undergroundSlice?.elevationMinM ?? -20;
  const roofBaseZ = rooftopSlice?.elevationMinM ?? (pack.heightMeters - 12);
  const roofTopZ = rooftopSlice?.elevationMaxM ?? pack.heightMeters;
  const isTokyo = pack.kind === 'tokyo';
  const bearingDeg = isTokyo ? 17 : 0;

  // Adapt MEP spread radius to each building's actual footprint size so columns stay cleanly inside the slab.
  let maxHalfSpanM = 22;
  if (pack.footprint.length > 0) {
    const mPerDegLat = 110_950;
    const mPerDegLon = 111_320 * Math.cos((pack.lat * Math.PI) / 180);
    let minD = Infinity;
    for (const [flon, flat] of pack.footprint) {
      const dx = Math.abs(flon - pack.lon) * mPerDegLon;
      const dy = Math.abs(flat - pack.lat) * mPerDegLat;
      const span = Math.max(dx, dy);
      if (span > 4 && span < minD) minD = span;
    }
    if (Number.isFinite(minD)) maxHalfSpanM = Math.max(12, Math.min(24, minD * 0.78));
  }
  const scale = isTokyo ? 1 : maxHalfSpanM / 20;

  const out: UnifiedBimMepPlacement[] = [];
  for (const asset of pack.equipmentAssets) {
    if (!isMepAssetVisibleInStoreyFilter({ floorLocation: asset.floorLocation } as BuildingEquipmentAsset, filter)) {
      continue;
    }
    const meta = BIM_MEP_CATEGORY_META[asset.category];
    let dx = 0;
    let dy = 0;
    let zBaseM = 0;
    let heightM = 12;
    let radiusM = 4.2;
    let isUnderground = false;
    let tierKind: BuildingStoreySlice['tierKind'] = 'mechanical-transfer';

    switch (asset.category) {
      case 'elevator':
        dx = 0;
        dy = 0;
        zBaseM = filter === 'underground' ? baseUnderZ + 2 : 0;
        heightM = filter === 'underground' ? Math.abs(baseUnderZ) - 2 : Math.max(24, roofBaseZ - 2);
        radiusM = 5.6;
        isUnderground = filter === 'underground';
        tierKind = 'office-tower';
        break;
      case 'fire-suppression':
        dx = 9.5 * scale;
        dy = -9.5 * scale;
        zBaseM = filter === 'underground' ? baseUnderZ + 4 : 0;
        heightM = filter === 'underground' ? Math.abs(baseUnderZ) - 4 : Math.max(24, roofBaseZ - 8);
        radiusM = 2.8;
        isUnderground = filter === 'underground';
        tierKind = 'podium-retail';
        break;
      case 'hvac-chiller':
        dx = -6.5 * scale;
        dy = 10.5 * scale;
        zBaseM = roofBaseZ;
        heightM = Math.max(10, roofTopZ - roofBaseZ + 4);
        radiusM = 5.2;
        isUnderground = false;
        tierKind = 'rooftop-mech';
        break;
      case 'dhc-heat':
        dx = -12.5 * scale;
        dy = -10.5 * scale;
        zBaseM = baseUnderZ + 5;
        heightM = 8;
        radiusM = 4.4;
        isUnderground = true;
        tierKind = 'underground';
        break;
      case 'cubicle-power':
        dx = 12.5 * scale;
        dy = 11.5 * scale;
        zBaseM = baseUnderZ;
        heightM = 9;
        radiusM = 4.8;
        isUnderground = true;
        tierKind = 'underground';
        break;
      case 'backup-generator':
        dx = -12.5 * scale;
        dy = 11.5 * scale;
        zBaseM = baseUnderZ + 3;
        heightM = 9;
        radiusM = 4.6;
        isUnderground = true;
        tierKind = 'underground';
        break;
      case 'water-pump':
        dx = 13.5 * scale;
        dy = -13.5 * scale;
        zBaseM = baseUnderZ;
        heightM = 7.5;
        radiusM = 3.9;
        isUnderground = true;
        tierKind = 'underground';
        break;
      case 'telecom-mdf':
        dx = 0;
        dy = 16.5 * scale;
        zBaseM = baseUnderZ + 8;
        heightM = 7;
        radiusM = 3.6;
        isUnderground = true;
        tierKind = 'underground';
        break;
    }

    const [lon, lat] = localOffsetToLngLat(pack.lon, pack.lat, dx, dy, bearingDeg);
    const intlShortByCategory: Record<BuildingEquipmentAsset['category'], string> = {
      elevator: 'Express Lift Bank',
      'hvac-chiller': 'HVAC Chiller Plant',
      'cubicle-power': 'HV Substation',
      'backup-generator': 'Emergency Gen',
      'fire-suppression': 'Fire Sprinkler',
      'water-pump': 'Flood Sump Pump',
      'dhc-heat': 'District Thermal',
      'telecom-mdf': 'Telecom / BEMS',
    };
    const intlLabel = intlShortByCategory[asset.category] ?? asset.labelSecondary;
    const shortLabel = isTokyo
      ? (asset.inspectionOverdue ? `${meta.shortJa} [要12条点検]` : meta.shortJa)
      : (asset.inspectionOverdue ? `${intlLabel} [OVERDUE]` : intlLabel);
    out.push({
      asset,
      lon,
      lat,
      zBaseM,
      heightM,
      radiusM,
      color: meta.color,
      hex: meta.hex,
      shortLabel,
      isUnderground,
      tierKind,
    });
  }
  return out;
}

export {
  GLOBAL_ALL_BUILDING_IDS,
  GLOBAL_FALLBACK_REGION_ID,
  GLOBAL_FLAGSHIP_REGIONS,
  GLOBAL_FLAGSHIP_REGION_IDS,
  GLOBAL_INTERNATIONAL_BUILDING_IDS,
  GLOBAL_INTERNATIONAL_REGION_IDS,
  getGlobalRegionDescriptor,
  getGlobalRegionForBuilding,
  isValidGlobalBuildingId,
  isValidGlobalFlagshipRegionId,
  isValidGlobalInternationalBuildingId,
  isValidGlobalInternationalRegionId,
  resolveGlobalRegionForPoint,
};
export type {
  Global195CountriesBridgePayload,
  GlobalBuildingId,
  GlobalBuildingIndexEntry,
  GlobalBuildingRecord,
  GlobalCityWeatherObservation,
  GlobalFlagshipRegionId,
  GlobalInternationalBuildingId,
  GlobalInternationalRegionId,
  GlobalRegionOrFallbackId,
  GlobalRegionPackPayload,
  PilotBuildingId,
};
