// AWAI-5133: Pure Phase 7A contracts for Worldwide 6 Flagship Cities (18 Total BIM Buildings)
// + 195-Country Universal Bridge /ipfs Data Plane, Global Spatial Router,
// ISO 17442 GLEIF LEI / SIREN / ABN / SEC CIK / Companies House / ACRA UEN / NTA JCN validators,
// SSRF-allowlisted Open-Meteo live weather normalizer, 8-hop global lifecycle graph,
// and fail-closed PII / Tier 3 E2EE / epistemic separation validators.
// Zero node:* imports, zero DOM globals, Node 22/24/26 strip-types compatible.
import { isValidNtaCorporateNumber, type SubEarthBbox } from './tokyo-station-ontology.mts';
import { normalizeUnifiedSubEarthScaleToken } from './seamless-mobility-ontology.mts';
import {
  BUILDING_LIFECYCLE_DOMAINS,
  PHASE6_PILOT_BUILDING_IDS,
  planSingleBuildingLazyBimLoad,
  traverseBuildingLifecycleGraph,
  validateContractVisibilityBoundary,
  validatePhotoBimElement,
  type BuildingContractRecord,
  type BuildingLifecycleDomainId,
  type BuildingLifecycleGraphEdge,
  type BuildingLifecycleGraphNode,
  type BuildingLifecycleGraphPayload,
  type BuildingLifecycleTraversalResult,
  type BuildingPhotoSourceRef,
  type BuildingStoreySlice,
  type DataVisibilityTier,
  type InsurancePolicyKind,
  type OwnerEntityKind,
  type PhotoReconstructedBimElement,
  type ValidationResult,
} from './building-bim-lifecycle-ontology.mts';

export const GLOBAL_BIM_MANIFEST_SCHEMA = 'yataverse.sub-earth-global-bim-manifest/v1' as const;
export const GLOBAL_REGIONS_MANIFEST_BLOCK_SCHEMA = 'yataverse.sub-earth-global-regions-manifest/v1' as const;
export const GLOBAL_195_BRIDGE_SCHEMA = 'yataverse.sub-earth-global-195-bridge/v1' as const;
export const GLOBAL_REGION_PACK_SCHEMA = 'yataverse.sub-earth-global-region-pack/v1' as const;
export const GLOBAL_LIFECYCLE_GRAPH_SCHEMA = 'yataverse.sub-earth-global-building-lifecycle-graph/v1' as const;
export const GLOBAL_WEATHER_SCHEMA = 'yataverse.sub-earth-global-weather/v1' as const;

export const MAX_GLOBAL_REGIONS_MANIFEST_GZIP_BYTES = 4 * 1024;
export const MAX_GLOBAL_195_BRIDGE_GZIP_BYTES = 16 * 1024;
export const MAX_GLOBAL_REGION_PACK_GZIP_BYTES = 64 * 1024;
export const GLOBAL_WEATHER_MAX_STALE_SEC = 1800 as const;

export const PHASE7_MURAKUMO_BIM_PROMPT_SHA256 =
  '72cbd334c724c0a550b424aff0c0cc99eb6dd321dc6ec1afa55e23026c8ef097' as const;

export const OPEN_METEO_ALLOWED_HOSTS = Object.freeze(['api.open-meteo.com'] as const);
export const GLOBAL_WEATHER_ALLOWED_HOSTS = Object.freeze(['www.jma.go.jp', 'api.open-meteo.com'] as const);

export const GLOBAL_FLAGSHIP_REGION_IDS = Object.freeze([
  'jp-tokyo-marunouchi',
  'us-nyc-midtown',
  'gb-london-city',
  'fr-paris-ladefense',
  'sg-singapore-marina',
  'au-sydney-cbd',
] as const);
export type GlobalFlagshipRegionId = (typeof GLOBAL_FLAGSHIP_REGION_IDS)[number];

export const GLOBAL_INTERNATIONAL_REGION_IDS = Object.freeze([
  'us-nyc-midtown',
  'gb-london-city',
  'fr-paris-ladefense',
  'sg-singapore-marina',
  'au-sydney-cbd',
] as const);
export type GlobalInternationalRegionId = (typeof GLOBAL_INTERNATIONAL_REGION_IDS)[number];

export const GLOBAL_FALLBACK_REGION_ID = 'global-195-fallback' as const;
export type GlobalRegionOrFallbackId = GlobalFlagshipRegionId | typeof GLOBAL_FALLBACK_REGION_ID;

export const GLOBAL_INTERNATIONAL_BUILDING_IDS = Object.freeze([
  'one-world-trade-center',
  'empire-state-building',
  '30-hudson-yards',
  '22-bishopsgate',
  'the-shard',
  'one-canada-square',
  'tour-first',
  'tour-majunga',
  'tour-hekla',
  'mbfc-tower-3',
  'capitaspring',
  'guoco-tower',
  'salesforce-tower-sydney',
  'crown-sydney-barangaroo',
  'chifley-tower',
] as const);
export type GlobalInternationalBuildingId = (typeof GLOBAL_INTERNATIONAL_BUILDING_IDS)[number];

export const GLOBAL_ALL_BUILDING_IDS = Object.freeze([
  ...PHASE6_PILOT_BUILDING_IDS,
  ...GLOBAL_INTERNATIONAL_BUILDING_IDS,
] as const);
export type GlobalBuildingId = (typeof GLOBAL_ALL_BUILDING_IDS)[number];

export type GlobalCurrencyCode = 'JPY' | 'USD' | 'GBP' | 'EUR' | 'SGD' | 'AUD';

export interface GlobalRegionDescriptor {
  readonly regionId: GlobalFlagshipRegionId;
  readonly countryIso2: 'JP' | 'US' | 'GB' | 'FR' | 'SG' | 'AU';
  readonly unM49: string;
  readonly cityNameEn: string;
  readonly cityNameLocal: string;
  readonly districtEn: string;
  readonly currency: GlobalCurrencyCode;
  readonly center: { readonly lat: number; readonly lon: number };
  readonly bbox: SubEarthBbox;
  readonly h3Index: string;
  readonly timezone: string;
  readonly buildingCodeFrame: string;
  readonly hazardFramework: string;
  readonly corporateRegistry: string;
  readonly landRegistry: string;
  readonly weatherProvider: 'jma-www-jma-go-jp' | 'open-meteo-api';
  readonly buildingIds: readonly GlobalBuildingId[];
  readonly reusesPhase6TokyoBlocks: boolean;
}

export const GLOBAL_FLAGSHIP_REGIONS: readonly GlobalRegionDescriptor[] = Object.freeze([
  Object.freeze({
    regionId: 'jp-tokyo-marunouchi',
    countryIso2: 'JP',
    unM49: '392',
    cityNameEn: 'Tokyo',
    cityNameLocal: '東京・丸の内・八重洲',
    districtEn: 'Marunouchi / Yaesu',
    currency: 'JPY',
    center: Object.freeze({ lat: 35.681236, lon: 139.767125 }),
    bbox: Object.freeze([139.756, 35.674, 139.776, 35.689] as const),
    h3Index: '862f5a32fffffff',
    timezone: 'Asia/Tokyo',
    buildingCodeFrame: 'Building Standards Act (Art. 12) / Fire Service Act / Energy Conservation Act',
    hazardFramework: 'MLIT Hazard Map / Arakawa-Kanda Flood & Tokyo Inland Earthquake PML',
    corporateRegistry: 'NTA 13-digit Corporate Number (JCN) + GLEIF LEI',
    landRegistry: 'MLIT PLATEAU / Land Price Benchmark / NTA Rosenka',
    weatherProvider: 'jma-www-jma-go-jp',
    buildingIds: PHASE6_PILOT_BUILDING_IDS,
    reusesPhase6TokyoBlocks: true,
  }),
  Object.freeze({
    regionId: 'us-nyc-midtown',
    countryIso2: 'US',
    unM49: '840',
    cityNameEn: 'New York City',
    cityNameLocal: 'New York City (Manhattan)',
    districtEn: 'Lower Manhattan / Midtown / Hudson Yards',
    currency: 'USD',
    center: Object.freeze({ lat: 40.7484, lon: -73.9857 }),
    bbox: Object.freeze([-74.030, 40.700, -73.965, 40.770] as const),
    h3Index: '862a1072fffffff',
    timezone: 'America/New_York',
    buildingCodeFrame: 'IBC / NFPA / NYC Local Law 11 (FISP) & Local Law 97 (Carbon Cap)',
    hazardFramework: 'FEMA NFHL Coastal Surge & Flood Zones (AE/VE) + ASCE 7 Wind/Seismic',
    corporateRegistry: 'US SEC EDGAR CIK + GLEIF LEI (ISO 17442)',
    landRegistry: 'NYC DCP MapPLUTO / ACRIS Parcel Cadastre',
    weatherProvider: 'open-meteo-api',
    buildingIds: Object.freeze(['one-world-trade-center', 'empire-state-building', '30-hudson-yards'] as const),
    reusesPhase6TokyoBlocks: false,
  }),
  Object.freeze({
    regionId: 'gb-london-city',
    countryIso2: 'GB',
    unM49: '826',
    cityNameEn: 'London',
    cityNameLocal: 'London (City / Southwark / Canary Wharf)',
    districtEn: 'City of London & Canary Wharf',
    currency: 'GBP',
    center: Object.freeze({ lat: 51.5145, lon: -0.0828 }),
    bbox: Object.freeze([-0.115, 51.495, 0.005, 51.530] as const),
    h3Index: '86195da4fffffff',
    timezone: 'Europe/London',
    buildingCodeFrame: 'UK Building Safety Act 2022 (Golden Thread) / Regulatory Reform (Fire Safety) Order / MEES EPC',
    hazardFramework: 'UK Environment Agency Thames Tidal Flood Barrier & Surface Water Zones',
    corporateRegistry: 'UK Companies House + GLEIF LEI (ISO 17442)',
    landRegistry: 'HM Land Registry INSPIRE Index Polygons & Commercial Price Paid',
    weatherProvider: 'open-meteo-api',
    buildingIds: Object.freeze(['22-bishopsgate', 'the-shard', 'one-canada-square'] as const),
    reusesPhase6TokyoBlocks: false,
  }),
  Object.freeze({
    regionId: 'fr-paris-ladefense',
    countryIso2: 'FR',
    unM49: '250',
    cityNameEn: 'Paris La Defense',
    cityNameLocal: 'Paris La Défense (Puteaux / Courbevoie)',
    districtEn: 'La Défense Business District',
    currency: 'EUR',
    center: Object.freeze({ lat: 48.8889, lon: 2.2439 }),
    bbox: Object.freeze([2.220, 48.878, 2.265, 48.902] as const),
    h3Index: '861fb466fffffff',
    timezone: 'Europe/Paris',
    buildingCodeFrame: 'Eurocodes / EU EPBD / Code de la construction et de l habitation (IGH) / Décret Tertiaire',
    hazardFramework: 'Géorisques PPRI Seine Flood Basin & European Heatwave Envelope Resilience',
    corporateRegistry: 'INSEE SIRENE (9-digit Luhn) + GLEIF LEI (ISO 17442)',
    landRegistry: 'DGFiP DVF (Demandes de Valeurs Foncières) & IGN BD TOPO',
    weatherProvider: 'open-meteo-api',
    buildingIds: Object.freeze(['tour-first', 'tour-majunga', 'tour-hekla'] as const),
    reusesPhase6TokyoBlocks: false,
  }),
  Object.freeze({
    regionId: 'sg-singapore-marina',
    countryIso2: 'SG',
    unM49: '702',
    cityNameEn: 'Singapore Marina Bay',
    cityNameLocal: 'Singapore (Marina Bay / Raffles Place / Tanjong Pagar)',
    districtEn: 'Marina Bay & Downtown Core',
    currency: 'SGD',
    center: Object.freeze({ lat: 1.2804, lon: 103.8501 }),
    bbox: Object.freeze([103.835, 1.268, 103.870, 1.298] as const),
    h3Index: '866520dbfffffff',
    timezone: 'Asia/Singapore',
    buildingCodeFrame: 'BCA Building Control Act (Periodic Structural Inspection) / Fire Safety Act / BCA Green Mark',
    hazardFramework: 'PUB Coastal Protection & Tropical Monsoon Flash-Flood Drainage + Wet-Bulb Cooling Load',
    corporateRegistry: 'ACRA UEN + GLEIF LEI (ISO 17442)',
    landRegistry: 'URA Master Plan & SLA Cadastral Parcels',
    weatherProvider: 'open-meteo-api',
    buildingIds: Object.freeze(['mbfc-tower-3', 'capitaspring', 'guoco-tower'] as const),
    reusesPhase6TokyoBlocks: false,
  }),
  Object.freeze({
    regionId: 'au-sydney-cbd',
    countryIso2: 'AU',
    unM49: '036',
    cityNameEn: 'Sydney CBD',
    cityNameLocal: 'Sydney CBD (Circular Quay / Barangaroo / Chifley Square)',
    districtEn: 'Sydney Central Business District',
    currency: 'AUD',
    center: Object.freeze({ lat: -33.8642, lon: 151.2089 }),
    bbox: Object.freeze([151.190, -33.880, 151.225, -33.850] as const),
    h3Index: '86be08cdfffffff',
    timezone: 'Australia/Sydney',
    buildingCodeFrame: 'Australia National Construction Code (NCC) / NABERS / NSW Environmental Planning & Assessment Act',
    hazardFramework: 'NSW Coastal Wind/Harbour Surge, Urban Heatwave & Bushfire Smoke HVAC Filtration',
    corporateRegistry: 'ABN (11-digit mod-89) / ASIC ACN + GLEIF LEI (ISO 17442)',
    landRegistry: 'NSW Spatial Digital Twin & Valuer General Land Values',
    weatherProvider: 'open-meteo-api',
    buildingIds: Object.freeze(['salesforce-tower-sydney', 'crown-sydney-barangaroo', 'chifley-tower'] as const),
    reusesPhase6TokyoBlocks: false,
  }),
]);

// ── Algorithmic Official Registry Check-Digit & Format Validators ────────────

const RAW_CID_RE = /^bafkrei[a-z2-7]{52}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const UNSPSC8_RE = /^\d{8}$/;
const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const PHONE_RE = /(?:\+\d{1,3}[-\s]?)?\(?\d{2,4}\)?[-\s]\d{3,4}[-\s]\d{3,4}/;
const LEI_RE = /^[0-9A-Z]{18}[0-9]{2}$/;
const SEC_CIK_RE = /^\d{10}$/;
const UK_CH_RE = /^(?:\d{8}|(?:SC|NI|OC|SO|NC|FC|LP|SL|R0|RC|IP|SP|RS|GE|SE|SG|SZ|SF|AC|ZC|BR|NL|OE)\d{6})$/;
const SG_UEN_RE = /^(?:\d{8}[A-Z]|\d{9}[A-Z]|[TSR]\d{2}[A-Z]{2}\d{4}[A-Z])$/;
const FLAGSHIP_REGION_SET = new Set<string>(GLOBAL_FLAGSHIP_REGION_IDS);
const INTL_REGION_SET = new Set<string>(GLOBAL_INTERNATIONAL_REGION_IDS);
const INTL_BUILDING_SET = new Set<string>(GLOBAL_INTERNATIONAL_BUILDING_IDS);
const ALL_BUILDING_SET = new Set<string>(GLOBAL_ALL_BUILDING_IDS);
const LIFECYCLE_DOMAIN_SET = new Set<string>(BUILDING_LIFECYCLE_DOMAINS);

const ABN_WEIGHTS = Object.freeze([10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19] as const);

/** ISO 17442 GLEIF LEI 20-char MOD-97-10 check-digit verification. */
export function isValidGleifLei(value: unknown): boolean {
  if (typeof value !== 'string' || !LEI_RE.test(value)) return false;
  let digits = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    digits += code >= 48 && code <= 57 ? value[i]! : String(code - 55);
  }
  let rem = 0;
  for (let i = 0; i < digits.length; i += 1) {
    rem = (rem * 10 + (digits.charCodeAt(i) - 48)) % 97;
  }
  return rem === 1;
}

/** France INSEE SIREN 9-digit Luhn check-digit verification. */
export function isValidFrenchSiren(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const clean = value.replace(/\s+/g, '');
  if (!/^\d{9}$/.test(clean) || /^0{9}$/.test(clean)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i += 1) {
    let d = clean.charCodeAt(i) - 48;
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** Australia Business Number (ABN) 11-digit mod-89 check-digit verification. */
export function isValidAustralianAbn(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const clean = value.replace(/\s+/g, '');
  if (!/^\d{11}$/.test(clean) || clean[0] === '0') return false;
  let sum = 0;
  for (let i = 0; i < 11; i += 1) {
    const d = (clean.charCodeAt(i) - 48) - (i === 0 ? 1 : 0);
    sum += d * ABN_WEIGHTS[i]!;
  }
  return sum % 89 === 0;
}

/** US SEC EDGAR 10-digit zero-padded CIK format check. */
export function isValidUsSecCik(value: unknown): boolean {
  return typeof value === 'string' && SEC_CIK_RE.test(value) && value !== '0000000000';
}

/** UK Companies House 8-character registration number format check. */
export function isValidUkCompaniesHouseNumber(value: unknown): boolean {
  return typeof value === 'string' && UK_CH_RE.test(value.trim().toUpperCase());
}

/** Singapore ACRA Unique Entity Number (UEN) format check. */
export function isValidSingaporeUen(value: unknown): boolean {
  return typeof value === 'string' && SG_UEN_RE.test(value.trim().toUpperCase());
}

export { isValidNtaCorporateNumber };

export interface GlobalCorporateIdentifierRef {
  readonly lei: string;
  readonly legalName: string;
  readonly countryIso2: string;
  readonly secCik?: string;
  readonly ukCompaniesHouse?: string;
  readonly frSiren?: string;
  readonly sgUen?: string;
  readonly auAbn?: string;
  readonly jpNtaCorporateNumber13?: string;
}

export function validateGlobalCorporateIdentifier(ref: GlobalCorporateIdentifierRef): ValidationResult {
  const errors: string[] = [];
  if (!ref || typeof ref !== 'object') return { ok: false, errors: ['corporate identifier must be object'] };
  if (!isValidGleifLei(ref.lei)) errors.push(`invalid GLEIF LEI mod-97: ${String(ref.lei)}`);
  if (typeof ref.legalName !== 'string' || ref.legalName.trim().length === 0) errors.push('legalName required');
  if (typeof ref.countryIso2 !== 'string' || !/^[A-Z]{2}$/.test(ref.countryIso2)) errors.push('countryIso2 must be ISO-2');
  if (ref.secCik !== undefined && !isValidUsSecCik(ref.secCik)) errors.push(`invalid SEC CIK: ${ref.secCik}`);
  if (ref.ukCompaniesHouse !== undefined && !isValidUkCompaniesHouseNumber(ref.ukCompaniesHouse)) {
    errors.push(`invalid UK Companies House: ${ref.ukCompaniesHouse}`);
  }
  if (ref.frSiren !== undefined && !isValidFrenchSiren(ref.frSiren)) errors.push(`invalid FR SIREN Luhn: ${ref.frSiren}`);
  if (ref.sgUen !== undefined && !isValidSingaporeUen(ref.sgUen)) errors.push(`invalid SG UEN: ${ref.sgUen}`);
  if (ref.auAbn !== undefined && !isValidAustralianAbn(ref.auAbn)) errors.push(`invalid AU ABN mod-89: ${ref.auAbn}`);
  if (ref.jpNtaCorporateNumber13 !== undefined && !isValidNtaCorporateNumber(ref.jpNtaCorporateNumber13)) {
    errors.push(`invalid JP NTA JCN: ${ref.jpNtaCorporateNumber13}`);
  }
  return { ok: errors.length === 0, errors };
}

export function isValidGlobalFlagshipRegionId(value: unknown): value is GlobalFlagshipRegionId {
  return typeof value === 'string' && FLAGSHIP_REGION_SET.has(value);
}

export function isValidGlobalInternationalRegionId(value: unknown): value is GlobalInternationalRegionId {
  return typeof value === 'string' && INTL_REGION_SET.has(value);
}

export function isValidGlobalBuildingId(value: unknown): value is GlobalBuildingId {
  return typeof value === 'string' && ALL_BUILDING_SET.has(value);
}

export function isValidGlobalInternationalBuildingId(value: unknown): value is GlobalInternationalBuildingId {
  return typeof value === 'string' && INTL_BUILDING_SET.has(value);
}

export function getGlobalRegionDescriptor(regionId: string): GlobalRegionDescriptor | undefined {
  return GLOBAL_FLAGSHIP_REGIONS.find((r) => r.regionId === regionId);
}

export function getGlobalRegionForBuilding(buildingId: string): GlobalRegionDescriptor | undefined {
  return GLOBAL_FLAGSHIP_REGIONS.find((r) => (r.buildingIds as readonly string[]).includes(buildingId));
}

// ── Global Spatial Router (0-byte L0..L4 macro gate -> single active region) ──

const MACRO_SCALE_SET = new Set(['L0', 'L0.5', 'L1', 'L2', 'L2.5', 'L3', 'L3.5', 'L4']);
const SUB_EARTH_SCALE_SET = new Set(['L-0.5', 'L-1', 'L-1.5', 'L-2', 'L-2.5', 'L-3', 'L-4']);

export interface GlobalSpatialRouteQuery {
  readonly lat?: number | null;
  readonly lon?: number | null;
  readonly scale?: string | null;
}

export interface GlobalSpatialRouteResult {
  readonly ok: true;
  readonly requestedScale: string | null;
  readonly requestedPoint: { readonly lat: number; readonly lon: number } | null;
  readonly activeRegionId: GlobalRegionOrFallbackId | null;
  readonly activeRegion: GlobalRegionDescriptor | null;
  readonly matchedKind: 'macro-zero-byte' | 'flagship' | 'global-195-fallback' | 'untargeted';
  readonly lazySkipped: boolean;
  readonly inactiveRegionsByteBudget: 0;
  readonly nearestFlagshipRegionId: GlobalFlagshipRegionId | null;
  readonly reusesPhase6TokyoBlocks: boolean;
  readonly reason: string;
}

function pointInBbox(lat: number, lon: number, bbox: SubEarthBbox): boolean {
  return lon >= bbox[0] && lon <= bbox[2] && lat >= bbox[1] && lat <= bbox[3];
}

function haversineApproxKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function findNearestFlagshipRegion(lat: number, lon: number): GlobalRegionDescriptor {
  let best = GLOBAL_FLAGSHIP_REGIONS[0]!;
  let bestDist = Infinity;
  for (const r of GLOBAL_FLAGSHIP_REGIONS) {
    const d = haversineApproxKm(lat, lon, r.center.lat, r.center.lon);
    if (d < bestDist) {
      bestDist = d;
      best = r;
    }
  }
  return best;
}

export function resolveGlobalRegionForPoint(query: GlobalSpatialRouteQuery): GlobalSpatialRouteResult {
  const rawScale = query.scale?.trim() ?? '';
  let normalizedScale: string | null = null;
  if (rawScale !== '') {
    const token = normalizeUnifiedSubEarthScaleToken(rawScale);
    if (token) {
      normalizedScale = token.scale;
    } else if (MACRO_SCALE_SET.has(rawScale.toUpperCase())) {
      normalizedScale = rawScale.toUpperCase();
    } else {
      throw new Error('invalid-spatial-scale: expected L0..L4 or L-0.5..L-4');
    }
  }

  const hasLat = query.lat !== undefined && query.lat !== null;
  const hasLon = query.lon !== undefined && query.lon !== null;
  if (hasLat !== hasLon) {
    throw new Error('invalid-spatial-point: both lat and lon are required when targeting a point');
  }
  let point: { readonly lat: number; readonly lon: number } | null = null;
  if (hasLat && hasLon) {
    if (!Number.isFinite(query.lat) || !Number.isFinite(query.lon)) {
      throw new Error('invalid-spatial-point: lat and lon must be finite numbers');
    }
    if (query.lat! < -90 || query.lat! > 90 || query.lon! < -180 || query.lon! > 180) {
      throw new Error('invalid-spatial-point: lat must be [-90,90] and lon [-180,180]');
    }
    point = { lat: query.lat!, lon: query.lon! };
  }

  // Strict 0-byte gate on macro scales L0..L4
  if (normalizedScale !== null && MACRO_SCALE_SET.has(normalizedScale)) {
    return {
      ok: true,
      requestedScale: normalizedScale,
      requestedPoint: point,
      activeRegionId: null,
      activeRegion: null,
      matchedKind: 'macro-zero-byte',
      lazySkipped: true,
      inactiveRegionsByteBudget: 0,
      nearestFlagshipRegionId: point ? findNearestFlagshipRegion(point.lat, point.lon).regionId : null,
      reusesPhase6TokyoBlocks: false,
      reason: `scale ${normalizedScale} is in macro band L0..L4 (zero-byte region gate)`,
    };
  }

  if (!point) {
    return {
      ok: true,
      requestedScale: normalizedScale,
      requestedPoint: null,
      activeRegionId: null,
      activeRegion: null,
      matchedKind: 'untargeted',
      lazySkipped: true,
      inactiveRegionsByteBudget: 0,
      nearestFlagshipRegionId: null,
      reusesPhase6TokyoBlocks: false,
      reason: 'manifest summary mode (pass lat, lon, and sub-earth scale L-0.5..L-4 to resolve active region)',
    };
  }

  // If scale omitted with point, default to sub-earth resolution; if provided, must be sub-earth.
  if (normalizedScale !== null && !SUB_EARTH_SCALE_SET.has(normalizedScale)) {
    return {
      ok: true,
      requestedScale: normalizedScale,
      requestedPoint: point,
      activeRegionId: null,
      activeRegion: null,
      matchedKind: 'macro-zero-byte',
      lazySkipped: true,
      inactiveRegionsByteBudget: 0,
      nearestFlagshipRegionId: findNearestFlagshipRegion(point.lat, point.lon).regionId,
      reusesPhase6TokyoBlocks: false,
      reason: 'unrecognized scale outside sub-earth bands (fail-closed zero-byte)',
    };
  }

  for (const r of GLOBAL_FLAGSHIP_REGIONS) {
    if (pointInBbox(point.lat, point.lon, r.bbox)) {
      return {
        ok: true,
        requestedScale: normalizedScale ?? 'L-2',
        requestedPoint: point,
        activeRegionId: r.regionId,
        activeRegion: r,
        matchedKind: 'flagship',
        lazySkipped: false,
        inactiveRegionsByteBudget: 0,
        nearestFlagshipRegionId: r.regionId,
        reusesPhase6TokyoBlocks: r.reusesPhase6TokyoBlocks,
        reason: `matched flagship region ${r.regionId} (${r.cityNameEn}) with zero bytes loaded for 5 inactive regions`,
      };
    }
  }

  const nearest = findNearestFlagshipRegion(point.lat, point.lon);
  return {
    ok: true,
    requestedScale: normalizedScale ?? 'L-2',
    requestedPoint: point,
    activeRegionId: GLOBAL_FALLBACK_REGION_ID,
    activeRegion: null,
    matchedKind: 'global-195-fallback',
    lazySkipped: false,
    inactiveRegionsByteBudget: 0,
    nearestFlagshipRegionId: nearest.regionId,
    reusesPhase6TokyoBlocks: false,
    reason: `outside 6 flagship bounding boxes; routed to 195-country universal fallback (nearest flagship hub: ${nearest.regionId})`,
  };
}

// ── Open-Meteo SSRF Allowlist & Regional Live Weather Normalizer ─────────────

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

export function assertAllowlistedOpenMeteoUrl(rawUrl: string): URL {
  if (typeof rawUrl !== 'string' || rawUrl.trim() !== rawUrl || rawUrl.length === 0) {
    throw new Error('open-meteo-url-rejected: url must be trimmed non-empty string');
  }
  if (rawUrl.includes('\\') || /\s/.test(rawUrl)) {
    throw new Error('open-meteo-url-rejected: illegal whitespace or backslash');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('open-meteo-url-rejected: malformed url');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('open-meteo-url-rejected: only https:// is allowed');
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('open-meteo-url-rejected: credentials forbidden');
  }
  if (parsed.port !== '' && parsed.port !== '443') {
    throw new Error('open-meteo-url-rejected: non-443 port forbidden');
  }
  const host = parsed.hostname.toLowerCase();
  if (host.endsWith('.') || isIpLiteralOrInternalHost(host)) {
    throw new Error('open-meteo-url-rejected: private, loopback, metadata, or IP host forbidden');
  }
  if (host !== 'api.open-meteo.com') {
    throw new Error('open-meteo-url-rejected: host not in Open-Meteo allowlist (' + host + ')');
  }
  return parsed;
}

export function buildOpenMeteoCityUrl(lat: number, lon: number): string {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    throw new Error('open-meteo-coords-invalid');
  }
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=temperature_2m,relative_humidity_2m,precipitation,rain,weather_code,surface_pressure,wind_speed_10m,wind_direction_10m,wind_gusts_10m&wind_speed_unit=ms&timezone=UTC`;
  assertAllowlistedOpenMeteoUrl(url);
  return url;
}

export interface GlobalCityWeatherObservation {
  readonly schema: typeof GLOBAL_WEATHER_SCHEMA;
  readonly rid: string;
  readonly regionId: GlobalFlagshipRegionId;
  readonly cityNameEn: string;
  readonly countryIso2: string;
  readonly kotobaType: ':weather/GlobalCityObservation';
  readonly provider: 'jma-www-jma-go-jp' | 'open-meteo-api';
  readonly observedAt: string;
  readonly tempC: number | null;
  readonly humidityPct: number | null;
  readonly pressureHpa: number | null;
  readonly precipitationMmH: number | null;
  readonly windSpeedMs: number | null;
  readonly windDirectionDeg: number | null;
  readonly gustMs: number | null;
  readonly wmoWeatherCode: number | null;
  readonly conditionText: string;
  readonly hazardAdvisoryFlag: boolean;
  readonly epistemicStatus: 'observed';
  readonly dataOrigin: 'jma-public-bosai-json' | 'open-meteo-public-ccby' | 'pinned-ipfs-baseline';
  readonly license: string;
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly externalBrowserHostsRequired: readonly [];
  readonly sourceUrl: string;
}

function wmoCodeToCondition(code: number | null): string {
  if (code === null) return 'Unknown';
  if (code === 0) return 'Clear sky';
  if (code === 1 || code === 2 || code === 3) return 'Mainly clear / Partly cloudy';
  if (code === 45 || code === 48) return 'Fog';
  if (code >= 51 && code <= 57) return 'Drizzle';
  if (code >= 61 && code <= 67) return 'Rain';
  if (code >= 71 && code <= 77) return 'Snow';
  if (code >= 80 && code <= 82) return 'Rain showers';
  if (code >= 85 && code <= 86) return 'Snow showers';
  if (code >= 95 && code <= 99) return 'Thunderstorm';
  return `WMO code ${code}`;
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function normalizeOpenMeteoCityWeather(input: {
  readonly regionId: GlobalInternationalRegionId;
  readonly raw: unknown;
  readonly fallbackObservedAt?: string;
}): GlobalCityWeatherObservation | null {
  const region = getGlobalRegionDescriptor(input.regionId);
  if (!region) return null;
  if (!input.raw || typeof input.raw !== 'object' || Array.isArray(input.raw)) return null;
  const obj = input.raw as Record<string, unknown>;
  const cur = obj.current;
  if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return null;
  const c = cur as Record<string, unknown>;

  const tempC = finiteOrNull(c.temperature_2m);
  const humidityPct = finiteOrNull(c.relative_humidity_2m);
  const pressureHpa = finiteOrNull(c.surface_pressure);
  const precipitationMmH = finiteOrNull(c.precipitation) ?? finiteOrNull(c.rain);
  const windSpeedMs = finiteOrNull(c.wind_speed_10m);
  const windDirectionDeg = finiteOrNull(c.wind_direction_10m);
  const gustMs = finiteOrNull(c.wind_gusts_10m);
  const wmoWeatherCode = finiteOrNull(c.weather_code);

  if (tempC === null && pressureHpa === null && windSpeedMs === null) return null;

  let observedAt = input.fallbackObservedAt ?? new Date(0).toISOString();
  if (typeof c.time === 'string' && c.time.trim().length > 0) {
    const rawTime = c.time.trim();
    const withZ = /(?:Z|[+-]\d{2}:\d{2})$/.test(rawTime) ? rawTime : `${rawTime}:00.000Z`;
    const ms = Date.parse(withZ);
    if (Number.isFinite(ms)) observedAt = new Date(ms).toISOString();
  }

  const hazardAdvisoryFlag =
    (precipitationMmH !== null && precipitationMmH >= 5)
    || (gustMs !== null && gustMs >= 18)
    || (tempC !== null && (tempC >= 35 || tempC <= -10))
    || (wmoWeatherCode !== null && wmoWeatherCode >= 95);

  return {
    schema: GLOBAL_WEATHER_SCHEMA,
    rid: `ri.ontology.yataverse.sub-earth.weather-${region.regionId}`,
    regionId: region.regionId,
    cityNameEn: region.cityNameEn,
    countryIso2: region.countryIso2,
    kotobaType: ':weather/GlobalCityObservation',
    provider: 'open-meteo-api',
    observedAt,
    tempC,
    humidityPct,
    pressureHpa,
    precipitationMmH,
    windSpeedMs,
    windDirectionDeg,
    gustMs,
    wmoWeatherCode,
    conditionText: wmoCodeToCondition(wmoWeatherCode),
    hazardAdvisoryFlag,
    epistemicStatus: 'observed',
    dataOrigin: 'open-meteo-public-ccby',
    license: 'Open-Meteo Public Weather API (CC BY 4.0 / WMO public meteorological data)',
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    externalBrowserHostsRequired: [],
    sourceUrl: buildOpenMeteoCityUrl(region.center.lat, region.center.lon),
  };
}

// ── Global 9-Domain Building Twin & 195-Country Bridge Contracts ─────────────

export interface GlobalBuildingStatuteEntry {
  readonly key: string;
  readonly jurisdiction: 'US-NYC' | 'GB-ENG' | 'FR-EU' | 'SG' | 'AU-NSW';
  readonly statuteId: string;
  readonly title: string;
  readonly authority: string;
  readonly relevantProvisions: string;
  readonly domainScope: 'building-safety' | 'fire' | 'carbon-esg' | 'lease-property' | 'insurance-liability' | 'hazard-zoning';
  readonly sourceUrl: string;
}

export interface GlobalPhotoResilienceNotes {
  readonly floodOrHazardBcp: string;
  readonly statutoryInspectionCompliance: string;
  readonly carbonNetZeroRetrofit: string;
  readonly epistemicStatus: 'hypothesis';
  readonly observedPromotionForbidden: true;
  readonly promptSha256: string;
}

export interface GlobalEquipmentAsset {
  readonly assetId: string;
  readonly buildingId: GlobalInternationalBuildingId;
  readonly labelEn: string;
  readonly labelLocal: string;
  readonly category:
    | 'elevator'
    | 'hvac-chiller'
    | 'dhc-heat'
    | 'cubicle-power'
    | 'backup-generator'
    | 'fire-suppression'
    | 'water-pump'
    | 'telecom-mdf';
  readonly brickClass: string;
  readonly unspscCode: string;
  readonly manufacturer: GlobalCorporateIdentifierRef;
  readonly floorLocation: string;
  readonly usefulLifeYears: number;
  readonly backupFuelHours?: number;
  readonly activeRecallNoticeId?: string;
  readonly localStatutoryCodeRef: string;
  readonly nextInspectionDueIso: string;
  readonly inspectionOverdue: boolean;
  readonly epistemicStatus: 'observed' | 'hypothesis';
}

export interface GlobalAecSupplyChainEntry {
  readonly entryId: string;
  readonly role: 'developer' | 'architect-design' | 'general-contractor' | 'inspection-body' | 'renovation-milestone';
  readonly organization: GlobalCorporateIdentifierRef;
  readonly milestoneYear: number;
  readonly scopeSummary: string;
  readonly epistemicStatus: 'observed' | 'public-record';
}

export interface GlobalOwnershipValuation {
  readonly buildingId: GlobalInternationalBuildingId;
  readonly regionId: GlobalInternationalRegionId;
  readonly ownerKind: OwnerEntityKind;
  readonly ownerEntity?: GlobalCorporateIdentifierRef;
  readonly ownerDisplayLabel: string;
  readonly coOwners?: readonly {
    readonly entity: GlobalCorporateIdentifierRef;
    readonly roleLabel: string;
  }[];
  readonly containsNaturalPersonPii: boolean;
  readonly currency: GlobalCurrencyCode;
  readonly assessedLandValuePerSqm: number;
  readonly valuationRefYear: number;
  readonly landRegistrySource: string;
  readonly pmlPercent: number;
  readonly noiYieldPercent: number;
  readonly valuationBasisStatus: 'observed' | 'hypothesis';
  readonly titleRight:
    | 'freehold-fee-simple'
    | 'long-leasehold'
    | 'co-ownership-strata'
    | 'reit-trust-beneficiary'
    | 'public-authority-ground-lease';
}

export interface GlobalPropertyManagementParty {
  readonly partyId: string;
  readonly role: 'AM' | 'PM' | 'BM' | 'MEP-specialist' | 'elevator-maintenance';
  readonly organization: GlobalCorporateIdentifierRef;
  readonly scopeSummary: string;
  readonly epistemicStatus: 'observed' | 'hypothesis';
}

export interface GlobalStatutoryInspectionRecord {
  readonly inspectionId: string;
  readonly statuteId: string;
  readonly provisionRef: string;
  readonly labelEn: string;
  readonly frequencyLabel: string;
  readonly statusLabel: 'scheduled' | 'due-soon' | 'overdue-simulated-check';
  readonly epistemicStatus: 'observed' | 'hypothesis';
}

export interface GlobalTenantAnchor {
  readonly tenantId: string;
  readonly organization?: GlobalCorporateIdentifierRef;
  readonly displayName: string;
  readonly industryCodeScheme: 'NAICS' | 'UK-SIC' | 'NAF' | 'SSIC' | 'ANZSIC';
  readonly industryCode: string;
  readonly sectorLabel: string;
  readonly floorTier: string;
  readonly epistemicStatus: 'observed' | 'public-record';
}

export interface GlobalInsuranceRecord {
  readonly policyId: string;
  readonly buildingId: GlobalInternationalBuildingId;
  readonly labelEn: string;
  readonly kind: InsurancePolicyKind;
  readonly visibilityTier: DataVisibilityTier;
  readonly insurer: GlobalCorporateIdentifierRef;
  readonly excludesUninspectedEquipment: boolean;
  readonly pmlPercent?: number;
  readonly coversFlood: boolean;
  readonly coversBusinessInterruption: boolean;
  readonly hazardNoteEn: string;
}

export interface GlobalEsgCertification {
  readonly certId: string;
  readonly scheme: 'LEED' | 'ENERGY-STAR' | 'BREEAM' | 'NABERS-UK' | 'HQE' | 'BBC-Effinergie' | 'BCA-Green-Mark' | 'NABERS-AU' | 'Green-Star-AU' | 'GHG-Scope123';
  readonly ratingOrStage: string;
  readonly referenceYear: number;
  readonly notes: string;
  readonly epistemicStatus: 'observed' | 'hypothesis';
}

export interface GlobalBuildingIndexEntry {
  readonly buildingId: GlobalInternationalBuildingId;
  readonly regionId: GlobalInternationalRegionId;
  readonly buildingRid: string;
  readonly overtureBuildingId: string;
  readonly nameEn: string;
  readonly nameLocal: string;
  readonly address: string;
  readonly lat: number;
  readonly lon: number;
  readonly footprint: readonly (readonly [number, number])[];
  readonly heightMeters: number;
  readonly floorsAboveGround: number;
  readonly floorsBelowGround: number;
  readonly grossFloorAreaSqm: number;
  readonly completionYear: number;
  readonly zoningCode: string;
  readonly currency: GlobalCurrencyCode;
  readonly assessedLandValuePerSqm: number;
  readonly pmlPercent: number;
  readonly ownerLei: string;
}

export interface GlobalBuildingRecord {
  readonly buildingId: GlobalInternationalBuildingId;
  readonly regionId: GlobalInternationalRegionId;
  readonly buildingRid: string;
  readonly overtureBuildingId: string;
  readonly nameEn: string;
  readonly nameLocal: string;
  readonly address: string;
  readonly lat: number;
  readonly lon: number;
  readonly footprint: readonly (readonly [number, number])[];
  readonly heightMeters: number;
  readonly floorsAboveGround: number;
  readonly floorsBelowGround: number;
  readonly grossFloorAreaSqm: number;
  readonly completionYear: number;
  readonly structureTypeEn: string;
  readonly usageClass: string;
  readonly zoningCode: string;
  readonly districtEnergyConnected: boolean;
  readonly observedAt: string;
  readonly payloadRetentionMode: 'commercial-ok-body';
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly containsNaturalPersonPii: false;
  readonly containsRawContractText: false;
  readonly publicSummaryOnly: true;
  readonly r2Used: false;
  readonly b2BackedOnly: true;
  readonly photoSources: readonly BuildingPhotoSourceRef[];
  readonly bimStoreys: readonly BuildingStoreySlice[];
  readonly bimElements: readonly PhotoReconstructedBimElement[];
  readonly photoHypothesisResilienceNotes: GlobalPhotoResilienceNotes;
  readonly equipmentAssets: readonly GlobalEquipmentAsset[];
  readonly aecSupplyChain: readonly GlobalAecSupplyChainEntry[];
  readonly ownershipValuation: GlobalOwnershipValuation;
  readonly propertyManagement: readonly GlobalPropertyManagementParty[];
  readonly statutoryInspections: readonly GlobalStatutoryInspectionRecord[];
  readonly tenantAnchors: readonly GlobalTenantAnchor[];
  readonly contracts: readonly BuildingContractRecord[];
  readonly insurancePolicies: readonly GlobalInsuranceRecord[];
  readonly esgCertifications: readonly GlobalEsgCertification[];
  readonly statutes: readonly GlobalBuildingStatuteEntry[];
  readonly lifecycleGraph: GlobalLifecycleGraphPayload;
}

export interface GlobalLifecycleGraphPayload {
  readonly schema: typeof GLOBAL_LIFECYCLE_GRAPH_SCHEMA;
  readonly regionId: GlobalInternationalRegionId;
  readonly buildingId: GlobalInternationalBuildingId;
  readonly nodes: readonly BuildingLifecycleGraphNode[];
  readonly edges: readonly BuildingLifecycleGraphEdge[];
}

export interface GlobalRegionPackPayload {
  readonly schema: typeof GLOBAL_REGION_PACK_SCHEMA;
  readonly regionId: GlobalInternationalRegionId;
  readonly region: GlobalRegionDescriptor;
  readonly observedAt: string;
  readonly payloadRetentionMode: 'commercial-ok-body';
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly containsNaturalPersonPii: false;
  readonly containsRawContractText: false;
  readonly publicSummaryOnly: true;
  readonly r2Used: false;
  readonly b2BackedOnly: true;
  readonly weatherBaseline: GlobalCityWeatherObservation;
  readonly buildingsIndex: readonly GlobalBuildingIndexEntry[];
  readonly buildings: readonly GlobalBuildingRecord[];
}

export interface GlobalCountryBridgeEntry {
  readonly iso2: string;
  readonly m49: string;
  readonly nameEn: string;
  readonly unStatus: 'member' | 'observer';
  readonly macroRegion: 'africa' | 'americas' | 'asia' | 'europe' | 'oceania';
  readonly hubRegionId: GlobalFlagshipRegionId;
}

export interface Global195CountriesBridgePayload {
  readonly schema: typeof GLOBAL_195_BRIDGE_SCHEMA;
  readonly observedAt: string;
  readonly countryCount: 195;
  readonly unMemberCount: 193;
  readonly unObserverCount: 2;
  readonly payloadRetentionMode: 'commercial-ok-body';
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly b2BackedOnly: true;
  readonly commonFrame: {
    readonly informationManagementStandard: 'ISO 19650';
    readonly bimSchema: 'IFC 4.3';
    readonly mepOntology: 'Brick Schema 1.3';
    readonly commodityTaxonomy: 'UNSPSC v26';
    readonly corporateIdentifier: 'ISO 17442 GLEIF LEI';
    readonly spatialTilingContract: 'Overture Maps Buildings + H3';
  };
  readonly countries: readonly GlobalCountryBridgeEntry[];
}

export interface GlobalRegionsManifestPointerEntry {
  readonly regionId: GlobalFlagshipRegionId;
  readonly countryIso2: string;
  readonly cityNameEn: string;
  readonly currency: GlobalCurrencyCode;
  readonly center: { readonly lat: number; readonly lon: number };
  readonly bbox: SubEarthBbox;
  readonly h3Index: string;
  readonly buildingCount: number;
  readonly buildingIds: readonly GlobalBuildingId[];
  readonly reusesPhase6TokyoBlocks: boolean;
  readonly packCid: string;
  readonly packUrl: string;
  readonly packCompressedBytes: number;
  readonly weatherProvider: 'jma-www-jma-go-jp' | 'open-meteo-api';
}

export interface GlobalRegionsManifestPayload {
  readonly schema: typeof GLOBAL_REGIONS_MANIFEST_BLOCK_SCHEMA;
  readonly observedAt: string;
  readonly flagshipRegionCount: 6;
  readonly totalFlagshipBuildings: 18;
  readonly fallbackCountryCount: 195;
  readonly embedsFullBim: false;
  readonly inactiveRegionsByteBudget: 0;
  readonly payloadRetentionMode: 'commercial-ok-body';
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly containsNaturalPersonPii: false;
  readonly containsRawContractText: false;
  readonly r2Used: false;
  readonly b2BackedOnly: true;
  readonly fallbackBridgeCid: string;
  readonly fallbackBridgeUrl: string;
  readonly fallbackBridgeCompressedBytes: number;
  readonly regions: readonly GlobalRegionsManifestPointerEntry[];
}

export interface GlobalManifestBlockPin {
  readonly id: string;
  readonly regionId?: GlobalInternationalRegionId;
  readonly kind: 'global-regions-manifest' | 'global-195-countries-bridge' | 'global-region-pack';
  readonly schema:
    | typeof GLOBAL_REGIONS_MANIFEST_BLOCK_SCHEMA
    | typeof GLOBAL_195_BRIDGE_SCHEMA
    | typeof GLOBAL_REGION_PACK_SCHEMA;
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

export interface GlobalBuildingTwinManifest {
  readonly schemaVersion: typeof GLOBAL_BIM_MANIFEST_SCHEMA;
  readonly version: string;
  readonly observedAt: string;
  readonly flagshipRegionCount: 6;
  readonly totalFlagshipBuildings: 18;
  readonly fallbackCountryCount: 195;
  readonly storagePlane: 'yataverse-ipfs-b2';
  readonly payloadRetentionMode: 'commercial-ok-body';
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly containsNaturalPersonPii: false;
  readonly containsRawContractText: false;
  readonly r2Used: false;
  readonly b2BackedOnly: true;
  readonly externalTileHostsAllowed: readonly [];
  readonly runtimeExternalRequestsAllowed: false;
  readonly allowedLiveWeatherHosts: readonly ['www.jma.go.jp', 'api.open-meteo.com'];
  readonly externalBrowserHostsRequired: readonly [];
  readonly tokyoPhase6ReuseNote: string;
  readonly regionsManifestBlock: GlobalManifestBlockPin;
  readonly countriesBridgeBlock: GlobalManifestBlockPin;
  readonly regionPacks: readonly GlobalManifestBlockPin[];
}

// ── Multi-Jurisdiction Compound What-If (proposalOnly=true, grantsAuthority=false) ──

export interface GlobalCompoundWhatIfInput {
  readonly scenario:
    | 'flood-coastal-power-bi'
    | 'lift-recall-overdue-inspection'
    | 'netzero-carbon-retrofit-compliance';
  readonly regionId: GlobalInternationalRegionId;
  readonly buildingId: GlobalInternationalBuildingId;
  readonly hazardSeverityLevel?: number;
  readonly backupGenHours?: number;
  readonly affectedEquipment: readonly GlobalEquipmentAsset[];
  readonly insurancePolicies: readonly GlobalInsuranceRecord[];
  readonly contracts: readonly BuildingContractRecord[];
  readonly statutes: readonly GlobalBuildingStatuteEntry[];
}

export interface GlobalCompoundWhatIfResult {
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly regionId: GlobalInternationalRegionId;
  readonly buildingId: GlobalInternationalBuildingId;
  readonly scenario: string;
  readonly riskLevel: 'low' | 'elevated' | 'critical';
  readonly triggeredStatuteIds: readonly string[];
  readonly insuranceExclusionWarnings: readonly string[];
  readonly impactedContractIds: readonly string[];
  readonly summaryNotes: readonly string[];
}

export function evaluateGlobalCompoundWhatIf(input: GlobalCompoundWhatIfInput): GlobalCompoundWhatIfResult {
  const triggered = new Set<string>();
  const warnings: string[] = [];
  const impacted = new Set<string>();
  const notes: string[] = [];
  let riskLevel: 'low' | 'elevated' | 'critical' = 'low';

  const byScope = (scope: GlobalBuildingStatuteEntry['domainScope']) =>
    input.statutes.filter((s) => s.domainScope === scope).map((s) => s.statuteId);

  if (input.scenario === 'flood-coastal-power-bi') {
    const severity = input.hazardSeverityLevel ?? 0.8;
    const hasPower = input.affectedEquipment.some((e) => e.category === 'cubicle-power');
    const shortBackup = input.backupGenHours !== undefined && input.backupGenHours < 24;
    if (severity >= 0.5) {
      for (const id of [...byScope('hazard-zoning'), ...byScope('building-safety'), ...byScope('fire')]) triggered.add(id);
      notes.push(`regional hazard severity ${severity}m triggered flood/coastal BCP check in ${input.regionId}`);
      if (!input.insurancePolicies.some((p) => p.coversFlood)) warnings.push('no policy covers flood/storm surge');
      if (!input.insurancePolicies.some((p) => p.coversBusinessInterruption || p.kind === 'business-interruption')) {
        warnings.push('no policy covers business interruption (BI)');
      }
      for (const c of input.contracts) {
        if (c.forceMajeureRentRelief || c.maintenanceSlaHours !== undefined) impacted.add(c.contractId);
      }
    }
    if (input.affectedEquipment.some((e) => e.inspectionOverdue)) {
      for (const p of input.insurancePolicies) {
        if (p.excludesUninspectedEquipment) warnings.push(`policy ${p.policyId} excludes uninspected equipment`);
      }
    }
    if (severity >= 1.0 || (hasPower && (shortBackup || warnings.length > 0))) riskLevel = 'critical';
    else if (severity >= 0.5 || shortBackup) riskLevel = 'elevated';
  } else if (input.scenario === 'lift-recall-overdue-inspection') {
    const recalled = input.affectedEquipment.filter((e) => Boolean(e.activeRecallNoticeId));
    const overdue = input.affectedEquipment.filter((e) => e.inspectionOverdue);
    if (recalled.length > 0 || overdue.length > 0) {
      for (const id of [...byScope('building-safety'), ...byScope('insurance-liability')]) triggered.add(id);
      notes.push(`recalled=${recalled.length}, overdue=${overdue.length} in ${input.regionId}`);
      if (overdue.length > 0) {
        for (const p of input.insurancePolicies) {
          if (p.excludesUninspectedEquipment) warnings.push(`policy ${p.policyId} excludes overdue uninspected assets`);
        }
      }
      for (const c of input.contracts) {
        if (c.maintenanceSlaHours !== undefined || c.form === 'fm-full-maintenance' || c.form === 'pog-maintenance') {
          impacted.add(c.contractId);
        }
      }
    }
    if ((recalled.length > 0 && overdue.length > 0) || (overdue.length > 0 && warnings.length > 0)) riskLevel = 'critical';
    else if (recalled.length > 0 || overdue.length > 0) riskLevel = 'elevated';
  } else {
    for (const id of [...byScope('carbon-esg'), ...byScope('building-safety')]) triggered.add(id);
    notes.push(`carbon compliance & net-zero retrofit pathway evaluated for ${input.regionId}`);
    if (!input.insurancePolicies.some((p) => p.kind === 'car-ear-construction')) {
      warnings.push('net-zero retrofit CAPEX lacks CAR/EAR construction policy coverage');
    }
    for (const c of input.contracts) {
      if (c.form === 'ppa-energy' || c.form === 'design-build' || c.form === 'fm-full-maintenance') impacted.add(c.contractId);
    }
    riskLevel = warnings.length > 0 ? 'elevated' : 'low';
  }

  return {
    proposalOnly: true,
    grantsAuthority: false,
    regionId: input.regionId,
    buildingId: input.buildingId,
    scenario: input.scenario,
    riskLevel,
    triggeredStatuteIds: [...triggered],
    insuranceExclusionWarnings: warnings,
    impactedContractIds: [...impacted],
    summaryNotes: notes,
  };
}

export function traverseGlobalBuildingLifecycleGraph(
  graph: GlobalLifecycleGraphPayload,
  rootRid: string,
  maxHops = 8,
): BuildingLifecycleTraversalResult | null {
  return traverseBuildingLifecycleGraph(
    graph as unknown as BuildingLifecycleGraphPayload,
    rootRid,
    maxHops,
  );
}

// ── Fail-Closed Validators ───────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isPositiveSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

export function validateGlobalOwnerPiiAndCorporate(owner: GlobalOwnershipValuation): ValidationResult {
  const errors: string[] = [];
  if (!owner || typeof owner !== 'object') return { ok: false, errors: ['owner must be object'] };
  if (owner.containsNaturalPersonPii === true) errors.push('containsNaturalPersonPii must be false');
  if (owner.ownerDisplayLabel.trim().length === 0) errors.push('ownerDisplayLabel required');
  if (EMAIL_RE.test(owner.ownerDisplayLabel) || PHONE_RE.test(owner.ownerDisplayLabel)) {
    errors.push('ownerDisplayLabel must not contain raw email or phone');
  }
  if (owner.ownerKind === 'natural-person-redacted') {
    if (owner.ownerEntity !== undefined) errors.push('natural-person-redacted owner must not carry corporate entity');
  } else {
    if (!owner.ownerEntity) errors.push('corporate/trust owner requires verified ownerEntity with GLEIF LEI');
    else {
      const r = validateGlobalCorporateIdentifier(owner.ownerEntity);
      if (!r.ok) errors.push(...r.errors);
    }
  }
  if (owner.coOwners) {
    for (const co of owner.coOwners) {
      const r = validateGlobalCorporateIdentifier(co.entity);
      if (!r.ok) errors.push(`coOwner ${co.entity.legalName}: ${r.errors.join(', ')}`);
    }
  }
  if (!Number.isFinite(owner.pmlPercent) || owner.pmlPercent < 0 || owner.pmlPercent > 100) {
    errors.push('pmlPercent must be within [0, 100]');
  }
  return { ok: errors.length === 0, errors };
}

export function validateGlobalEquipmentAsset(asset: GlobalEquipmentAsset): ValidationResult {
  const errors: string[] = [];
  if (!UNSPSC8_RE.test(asset.unspscCode)) errors.push(`invalid UNSPSC v26: ${asset.unspscCode}`);
  const corp = validateGlobalCorporateIdentifier(asset.manufacturer);
  if (!corp.ok) errors.push(...corp.errors);
  if (!Number.isFinite(asset.usefulLifeYears) || asset.usefulLifeYears <= 0) errors.push('usefulLifeYears must be positive');
  return { ok: errors.length === 0, errors };
}

export function validateGlobalInsurancePolicy(pol: GlobalInsuranceRecord): ValidationResult {
  const errors: string[] = [];
  const corp = validateGlobalCorporateIdentifier(pol.insurer);
  if (!corp.ok) errors.push(...corp.errors);
  if (pol.pmlPercent !== undefined && (!Number.isFinite(pol.pmlPercent) || pol.pmlPercent < 0 || pol.pmlPercent > 100)) {
    errors.push('pmlPercent must be within [0, 100]');
  }
  return { ok: errors.length === 0, errors };
}

export function validateGlobalBuildingRecord(b: GlobalBuildingRecord): void {
  if (!isValidGlobalInternationalBuildingId(b.buildingId)) {
    throw new Error('global-bldg-invalid: unknown buildingId ' + String(b.buildingId));
  }
  if (!isValidGlobalInternationalRegionId(b.regionId)) {
    throw new Error('global-bldg-invalid: unknown regionId ' + String(b.regionId));
  }
  if (
    b.payloadRetentionMode !== 'commercial-ok-body'
    || b.commercialOk !== true
    || b.licenseVerified !== true
    || b.piiExcluded !== true
    || b.containsNaturalPersonPii !== false
    || b.containsRawContractText !== false
    || b.publicSummaryOnly !== true
    || b.r2Used !== false
    || b.b2BackedOnly !== true
  ) {
    throw new Error('global-bldg-invalid: privacy/license/B2 invariants violated for ' + b.buildingId);
  }
  for (const photo of b.photoSources) {
    if (!photo.sourcePhotoLicenseVerified || !photo.commercialOk || !photo.piiRedacted) {
      throw new Error('global-bldg-invalid: photo check failed ' + photo.photoRefId);
    }
  }
  for (const el of b.bimElements) {
    const r = validatePhotoBimElement(el);
    if (!r.ok) throw new Error(`global-bim-el-invalid (${el.elementId}): ${r.errors.join('; ')}`);
    if (el.epistemicStatus === 'hypothesis' && el.promptSha256 !== PHASE7_MURAKUMO_BIM_PROMPT_SHA256) {
      throw new Error(`global-bim-el-prompt-sha (${el.elementId}): expected ${PHASE7_MURAKUMO_BIM_PROMPT_SHA256}`);
    }
  }
  if (b.photoHypothesisResilienceNotes.promptSha256 !== PHASE7_MURAKUMO_BIM_PROMPT_SHA256) {
    throw new Error(`global-resilience-prompt-sha (${b.buildingId})`);
  }
  for (const eq of b.equipmentAssets) {
    const r = validateGlobalEquipmentAsset(eq);
    if (!r.ok) throw new Error(`global-eq-invalid (${eq.assetId}): ${r.errors.join('; ')}`);
  }
  for (const aec of b.aecSupplyChain) {
    const r = validateGlobalCorporateIdentifier(aec.organization);
    if (!r.ok) throw new Error(`global-aec-invalid (${aec.entryId}): ${r.errors.join('; ')}`);
  }
  const ownerRes = validateGlobalOwnerPiiAndCorporate(b.ownershipValuation);
  if (!ownerRes.ok) throw new Error(`global-owner-invalid (${b.buildingId}): ${ownerRes.errors.join('; ')}`);
  for (const pm of b.propertyManagement) {
    const r = validateGlobalCorporateIdentifier(pm.organization);
    if (!r.ok) throw new Error(`global-pm-invalid (${pm.partyId}): ${r.errors.join('; ')}`);
  }
  for (const t of b.tenantAnchors) {
    if (t.organization) {
      const r = validateGlobalCorporateIdentifier(t.organization);
      if (!r.ok) throw new Error(`global-tenant-invalid (${t.tenantId}): ${r.errors.join('; ')}`);
    }
  }
  for (const c of b.contracts) {
    const r = validateContractVisibilityBoundary(c);
    if (!r.ok) throw new Error(`global-contract-invalid (${c.contractId}): ${r.errors.join('; ')}`);
  }
  for (const pol of b.insurancePolicies) {
    const r = validateGlobalInsurancePolicy(pol);
    if (!r.ok) throw new Error(`global-insurance-invalid (${pol.policyId}): ${r.errors.join('; ')}`);
  }
  if (b.statutes.length < 4) throw new Error(`global-statutes-insufficient (${b.buildingId})`);

  const nodeIds = new Set<string>();
  for (const n of b.lifecycleGraph.nodes) {
    if (!LIFECYCLE_DOMAIN_SET.has(n.domain)) throw new Error(`global-graph-node-domain: ${n.rid}`);
    if (n.piiExcluded !== true) throw new Error(`global-graph-node-pii: ${n.rid}`);
    if (n.epistemicStatus === 'hypothesis' && n.observedPromotionForbidden !== true) {
      throw new Error(`global-graph-hyp-guard: ${n.rid}`);
    }
    nodeIds.add(n.rid);
  }
  for (const e of b.lifecycleGraph.edges) {
    if (!nodeIds.has(e.fromRid) || !nodeIds.has(e.toRid)) {
      throw new Error(`global-graph-dangling-edge: ${e.id}`);
    }
  }
  const tr = traverseGlobalBuildingLifecycleGraph(b.lifecycleGraph, b.buildingRid, 8);
  if (!tr) throw new Error(`global-graph-root-missing: ${b.buildingRid}`);
  for (const d of BUILDING_LIFECYCLE_DOMAINS) {
    if (!tr.domainsReached.includes(d)) {
      throw new Error(`global-graph-missing-domain (${b.buildingId}): ${d}`);
    }
  }
}

export function validateGlobalRegionPack(pack: GlobalRegionPackPayload): void {
  if (!pack || pack.schema !== GLOBAL_REGION_PACK_SCHEMA) throw new Error('global-region-pack-schema-invalid');
  if (!isValidGlobalInternationalRegionId(pack.regionId)) throw new Error('global-region-pack-id-invalid');
  if (
    pack.payloadRetentionMode !== 'commercial-ok-body'
    || pack.commercialOk !== true
    || pack.licenseVerified !== true
    || pack.piiExcluded !== true
    || pack.containsNaturalPersonPii !== false
    || pack.containsRawContractText !== false
    || pack.publicSummaryOnly !== true
    || pack.r2Used !== false
    || pack.b2BackedOnly !== true
  ) {
    throw new Error('global-region-pack-invariants-violated: ' + pack.regionId);
  }
  if (pack.buildingsIndex.length !== 3 || pack.buildings.length !== 3) {
    throw new Error(`global-region-pack-count (${pack.regionId}): expected 3 buildings`);
  }
  for (const idx of pack.buildingsIndex) {
    if (!isValidGleifLei(idx.ownerLei)) throw new Error(`global-index-owner-lei: ${idx.buildingId}`);
  }
  for (const b of pack.buildings) {
    if (b.regionId !== pack.regionId) throw new Error(`global-bldg-region-mismatch: ${b.buildingId}`);
    validateGlobalBuildingRecord(b);
  }
}

export function validateGlobal195Bridge(bridge: Global195CountriesBridgePayload): void {
  if (!bridge || bridge.schema !== GLOBAL_195_BRIDGE_SCHEMA) throw new Error('global-195-schema-invalid');
  if (bridge.countryCount !== 195 || bridge.unMemberCount !== 193 || bridge.unObserverCount !== 2) {
    throw new Error('global-195-counts-invalid');
  }
  if (!Array.isArray(bridge.countries) || bridge.countries.length !== 195) {
    throw new Error('global-195-array-length-invalid: got ' + String(bridge.countries?.length));
  }
  const isoSet = new Set<string>();
  const m49Set = new Set<string>();
  let members = 0;
  let observers = 0;
  for (const c of bridge.countries) {
    if (!/^[A-Z]{2}$/.test(c.iso2) || isoSet.has(c.iso2)) throw new Error('global-195-iso2-invalid: ' + c.iso2);
    if (!/^\d{3}$/.test(c.m49) || m49Set.has(c.m49)) throw new Error('global-195-m49-invalid: ' + c.m49);
    if (!isValidGlobalFlagshipRegionId(c.hubRegionId)) throw new Error('global-195-hub-invalid: ' + c.iso2);
    isoSet.add(c.iso2);
    m49Set.add(c.m49);
    if (c.unStatus === 'member') members += 1;
    else if (c.unStatus === 'observer') observers += 1;
    else throw new Error('global-195-status-invalid: ' + c.iso2);
  }
  if (members !== 193 || observers !== 2) {
    throw new Error(`global-195-member-observer-mismatch: members=${members} observers=${observers}`);
  }
  if (!isoSet.has('VA') || !isoSet.has('PS') || !isoSet.has('JP') || !isoSet.has('US') || !isoSet.has('GB') || !isoSet.has('FR') || !isoSet.has('SG') || !isoSet.has('AU')) {
    throw new Error('global-195-missing-anchor-states');
  }
}

function validatePin(entry: unknown, label: string, maxGzBytes: number): void {
  if (!isRecord(entry)) throw new Error('global-manifest-pin-not-object: ' + label);
  const cid = entry.cid;
  if (typeof cid !== 'string' || !RAW_CID_RE.test(cid)) throw new Error('global-manifest-invalid-cid: ' + label);
  if (entry.url !== '/ipfs/' + cid) throw new Error('global-manifest-invalid-url: ' + label);
  if (entry.encoding !== 'gzip' || entry.mediaType !== 'application/json') throw new Error('global-manifest-encoding: ' + label);
  if (!isPositiveSafeInt(entry.compressedBytes) || entry.compressedBytes >= maxGzBytes) {
    throw new Error(`global-manifest-size (${label}): ${String(entry.compressedBytes)} >= ${maxGzBytes}`);
  }
  if (!isPositiveSafeInt(entry.rawBytes)) throw new Error('global-manifest-rawBytes: ' + label);
  if (typeof entry.compressedSha256 !== 'string' || !SHA256_HEX_RE.test(entry.compressedSha256)) {
    throw new Error('global-manifest-compressedSha256: ' + label);
  }
  if (typeof entry.rawSha256 !== 'string' || !SHA256_HEX_RE.test(entry.rawSha256)) {
    throw new Error('global-manifest-rawSha256: ' + label);
  }
  if (
    entry.payloadRetentionMode !== 'commercial-ok-body'
    || entry.commercialOk !== true
    || entry.licenseVerified !== true
    || entry.piiExcluded !== true
    || entry.r2Used !== false
    || entry.b2BackedOnly !== true
  ) {
    throw new Error('global-manifest-pin-invariants: ' + label);
  }
}

export function validateGlobalBuildingTwinManifest(manifest: unknown): GlobalBuildingTwinManifest {
  if (!isRecord(manifest)) throw new Error('global-manifest-invalid: expected object');
  if (manifest.schemaVersion !== GLOBAL_BIM_MANIFEST_SCHEMA) throw new Error('global-manifest-schemaVersion');
  if (manifest.flagshipRegionCount !== 6 || manifest.totalFlagshipBuildings !== 18 || manifest.fallbackCountryCount !== 195) {
    throw new Error('global-manifest-counts-invalid');
  }
  if (
    manifest.storagePlane !== 'yataverse-ipfs-b2'
    || manifest.payloadRetentionMode !== 'commercial-ok-body'
    || manifest.commercialOk !== true
    || manifest.licenseVerified !== true
    || manifest.piiExcluded !== true
    || manifest.containsNaturalPersonPii !== false
    || manifest.containsRawContractText !== false
    || manifest.r2Used !== false
    || manifest.b2BackedOnly !== true
    || manifest.runtimeExternalRequestsAllowed !== false
  ) {
    throw new Error('global-manifest-top-invariants-violated');
  }
  if (!Array.isArray(manifest.externalTileHostsAllowed) || manifest.externalTileHostsAllowed.length !== 0) {
    throw new Error('global-manifest-externalTileHostsAllowed-must-be-empty');
  }
  if (!Array.isArray(manifest.externalBrowserHostsRequired) || manifest.externalBrowserHostsRequired.length !== 0) {
    throw new Error('global-manifest-externalBrowserHostsRequired-must-be-empty');
  }
  validatePin(manifest.regionsManifestBlock, 'global-regions-manifest', MAX_GLOBAL_REGIONS_MANIFEST_GZIP_BYTES);
  validatePin(manifest.countriesBridgeBlock, 'global-195-countries-bridge', MAX_GLOBAL_195_BRIDGE_GZIP_BYTES);
  if (!Array.isArray(manifest.regionPacks) || manifest.regionPacks.length !== 5) {
    throw new Error('global-manifest-regionPacks-must-contain-5-international-cities');
  }
  const seen = new Set<string>();
  for (const rp of manifest.regionPacks) {
    if (!isRecord(rp) || !isValidGlobalInternationalRegionId(rp.regionId) || seen.has(rp.regionId)) {
      throw new Error('global-manifest-invalid-or-duplicate-regionId');
    }
    seen.add(rp.regionId);
    validatePin(rp, String(rp.id ?? rp.regionId), MAX_GLOBAL_REGION_PACK_GZIP_BYTES);
  }
  return manifest as unknown as GlobalBuildingTwinManifest;
}

export function verifyGlobalBlockTwoPin(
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
    throw new Error(`global-compressed-length-mismatch: expected ${expected.compressedBytes}, got ${compressedBytes.byteLength}`);
  }
  if (!SHA256_HEX_RE.test(expected.compressedSha256) || actualCompressedSha256Hex.toLowerCase() !== expected.compressedSha256) {
    throw new Error(`global-compressed-sha256-mismatch: expected ${expected.compressedSha256}, got ${actualCompressedSha256Hex}`);
  }
  if (rawBytes.byteLength !== expected.rawBytes) {
    throw new Error(`global-raw-length-mismatch: expected ${expected.rawBytes}, got ${rawBytes.byteLength}`);
  }
  if (!SHA256_HEX_RE.test(expected.rawSha256) || actualRawSha256Hex.toLowerCase() !== expected.rawSha256) {
    throw new Error(`global-raw-sha256-mismatch: expected ${expected.rawSha256}, got ${actualRawSha256Hex}`);
  }
  return { ok: true };
}

export { planSingleBuildingLazyBimLoad };

// ── 7 Global Object Wiki Anchors & Cross-Domain Links (AWAI-5133) ────────────

export interface GlobalBuildingWikiAnchor {
  readonly objectType:
    | 'GlobalBuildingBim'
    | 'GlobalCrosswalk'
    | 'JurisdictionStatuteCrosswalk';
  readonly kotobaType: string;
  readonly primaryKey: string;
  readonly semanticRid: string;
  readonly title: string;
  readonly summary: string;
  readonly status: 'observed' | 'hypothesis' | 'schema-bridge';
  readonly properties: readonly { readonly name: string; readonly value: string }[];
}

export interface GlobalBuildingWikiAnchorLink {
  readonly fromType: GlobalBuildingWikiAnchor['objectType'];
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

export const GLOBAL_BUILDING_WIKI_FEATURED_ANCHORS: readonly GlobalBuildingWikiAnchor[] = Object.freeze([
  Object.freeze({
    objectType: 'GlobalBuildingBim',
    kotobaType: ':sekai-bim/GlobalBuilding',
    primaryKey: 'one-world-trade-center-bim',
    semanticRid: 'ri.ontology.yataverse.sub-earth.global-bldg-one-world-trade-center',
    title: 'One World Trade Center (NYC) Global BIM & 9-Domain Lifecycle',
    summary: '541m, 94F (2014, Lower Manhattan, USD). Governed by IBC/NFPA, NYC Local Law 11 (FISP) & Local Law 97 carbon caps, FEMA NFHL Zone AE coastal surge resilience, SEC EDGAR / NYC PLUTO, and GLEIF LEI 54930006MR4KZ4W74Z83 (Port Authority of NY & NJ).',
    status: 'observed',
    properties: Object.freeze([
      { name: 'regionId', value: 'us-nyc-midtown' },
      { name: 'buildingId', value: 'one-world-trade-center' },
      { name: 'heightMeters', value: '541.3' },
      { name: 'floorsAboveGround', value: '94' },
      { name: 'completionYear', value: '2014' },
      { name: 'ownerLei', value: '54930006MR4KZ4W74Z83' },
      { name: 'promptSha256', value: PHASE7_MURAKUMO_BIM_PROMPT_SHA256 },
    ]),
  }),
  Object.freeze({
    objectType: 'GlobalBuildingBim',
    kotobaType: ':sekai-bim/GlobalBuilding',
    primaryKey: '22-bishopsgate-bim',
    semanticRid: 'ri.ontology.yataverse.sub-earth.global-bldg-22-bishopsgate',
    title: '22 Bishopsgate (London) Global BIM & 9-Domain Lifecycle',
    summary: '278m, 62F (2020, City of London, GBP). Flagship tall office tower governed by UK Building Safety Act 2022 Golden Thread, Regulatory Reform (Fire Safety) Order, HM Land Registry / Companies House, BREEAM Excellent, and GLEIF LEI F5WCUMTUM4RKZ1MAIE39 (AXA).',
    status: 'observed',
    properties: Object.freeze([
      { name: 'regionId', value: 'gb-london-city' },
      { name: 'buildingId', value: '22-bishopsgate' },
      { name: 'heightMeters', value: '278.0' },
      { name: 'floorsAboveGround', value: '62' },
      { name: 'completionYear', value: '2020' },
      { name: 'ownerLei', value: 'F5WCUMTUM4RKZ1MAIE39' },
      { name: 'promptSha256', value: PHASE7_MURAKUMO_BIM_PROMPT_SHA256 },
    ]),
  }),
  Object.freeze({
    objectType: 'GlobalBuildingBim',
    kotobaType: ':sekai-bim/GlobalBuilding',
    primaryKey: 'tour-hekla-bim',
    semanticRid: 'ri.ontology.yataverse.sub-earth.global-bldg-tour-hekla',
    title: 'Tour Hekla (Paris La Défense) Global BIM & 9-Domain Lifecycle',
    summary: '220m, 48F (2022, Paris La Défense, EUR). High-rise IGH office tower with faceted brise-soleil envelope governed by Eurocodes, EU EPBD, Code de la construction IGH, Décret Tertiaire, INSEE SIRENE Luhn & DVF, and GLEIF LEI 96950010FL2T1TJKR531 (Amundi).',
    status: 'observed',
    properties: Object.freeze([
      { name: 'regionId', value: 'fr-paris-ladefense' },
      { name: 'buildingId', value: 'tour-hekla' },
      { name: 'heightMeters', value: '220.0' },
      { name: 'floorsAboveGround', value: '48' },
      { name: 'completionYear', value: '2022' },
      { name: 'ownerLei', value: '96950010FL2T1TJKR531' },
      { name: 'promptSha256', value: PHASE7_MURAKUMO_BIM_PROMPT_SHA256 },
    ]),
  }),
  Object.freeze({
    objectType: 'GlobalBuildingBim',
    kotobaType: ':sekai-bim/GlobalBuilding',
    primaryKey: 'capitaspring-bim',
    semanticRid: 'ri.ontology.yataverse.sub-earth.global-bldg-capitaspring',
    title: 'CapitaSpring (Singapore Marina Bay) Global BIM & 9-Domain Lifecycle',
    summary: '280m, 51F (2021, Downtown Core / Marina Bay, SGD). Biophilic mixed-use tower with Green Oasis mid-tower void governed by BCA Building Control Act, BCA Green Mark Platinum, ACRA UEN 200308451M / URA, and GLEIF LEI 254900AT4UQDU7SNXX49 (CapitaLand Investment).',
    status: 'observed',
    properties: Object.freeze([
      { name: 'regionId', value: 'sg-singapore-marina' },
      { name: 'buildingId', value: 'capitaspring' },
      { name: 'heightMeters', value: '280.0' },
      { name: 'floorsAboveGround', value: '51' },
      { name: 'completionYear', value: '2021' },
      { name: 'ownerLei', value: '254900AT4UQDU7SNXX49' },
      { name: 'promptSha256', value: PHASE7_MURAKUMO_BIM_PROMPT_SHA256 },
    ]),
  }),
  Object.freeze({
    objectType: 'GlobalBuildingBim',
    kotobaType: ':sekai-bim/GlobalBuilding',
    primaryKey: 'salesforce-tower-sydney-bim',
    semanticRid: 'ri.ontology.yataverse.sub-earth.global-bldg-salesforce-tower-sydney',
    title: 'Salesforce Tower Sydney (Circular Quay) Global BIM & 9-Domain Lifecycle',
    summary: '263m, 55F (2022, Sydney CBD, AUD). Circular Quay office skyscraper governed by Australia National Construction Code (NCC), NABERS 6-Star, NSW Spatial Digital Twin, ABN 32000226228 (mod-89 verified), and GLEIF LEI 549300MQ0F0TIIEK5592 (Lendlease Corporation).',
    status: 'observed',
    properties: Object.freeze([
      { name: 'regionId', value: 'au-sydney-cbd' },
      { name: 'buildingId', value: 'salesforce-tower-sydney' },
      { name: 'heightMeters', value: '263.1' },
      { name: 'floorsAboveGround', value: '55' },
      { name: 'completionYear', value: '2022' },
      { name: 'ownerLei', value: '549300MQ0F0TIIEK5592' },
      { name: 'promptSha256', value: PHASE7_MURAKUMO_BIM_PROMPT_SHA256 },
    ]),
  }),
  Object.freeze({
    objectType: 'GlobalCrosswalk',
    kotobaType: ':sekai-bim/Iso19650GleifCrosswalk',
    primaryKey: 'iso19650-gleif-lei-195-crosswalk',
    semanticRid: 'ri.ontology.yataverse.sub-earth.global-crosswalk-iso19650-gleif-195',
    title: 'ISO 19650 × IFC 4.3 × GLEIF LEI × Overture H3 195-Country Universal Bridge',
    summary: 'Universal 195-country UN M49 / ISO 3166-1 alpha-2 bridge uniting all 193 UN Member States and 2 UN Observer States (VA, PS) across 6 flagship world city hubs (18 BIM buildings) under ISO 19650, IFC 4.3, Brick Schema, UNSPSC v26, ISO 17442 GLEIF LEI, and Overture Maps Buildings H3 tiling.',
    status: 'observed',
    properties: Object.freeze([
      { name: 'flagshipCities', value: '6 (Tokyo, NYC, London, Paris, Singapore, Sydney)' },
      { name: 'totalFlagshipBuildings', value: '18' },
      { name: 'fallbackCountries', value: '195 (193 UN members + 2 observers)' },
      { name: 'standards', value: 'ISO 19650 / IFC 4.3 / Brick / UNSPSC v26 / ISO 17442 LEI / Overture H3' },
    ]),
  }),
  Object.freeze({
    objectType: 'JurisdictionStatuteCrosswalk',
    kotobaType: ':sekai-bim/StatuteCrosswalk',
    primaryKey: 'global-carbon-building-safety-statutes',
    semanticRid: 'ri.ontology.yataverse.sub-earth.global-statute-crosswalk-6cities',
    title: 'Multi-Jurisdiction Building Safety, Carbon & Insurance Statute Crosswalk (6 Cities)',
    summary: 'Structured legal crosswalk mapping JP BSA Art. 12 / Fire Service Act, US IBC / NFPA / NYC LL11 & LL97, UK Building Safety Act 2022 / Fire Safety Order, FR Eurocodes / EU EPBD / IGH / Décret Tertiaire, SG BCA Building Control Act / Green Mark, and AU NCC / NABERS / NSW Planning.',
    status: 'observed',
    properties: Object.freeze([
      { name: 'jurisdictions', value: 'JP, US-NYC, GB-ENG, FR-EU, SG, AU-NSW' },
      { name: 'proposalOnly', value: 'true' },
      { name: 'grantsAuthority', value: 'false' },
    ]),
  }),
]);

export const GLOBAL_BUILDING_WIKI_ANCHOR_LINKS: readonly GlobalBuildingWikiAnchorLink[] = Object.freeze([
  Object.freeze({ fromType: 'GlobalBuildingBim', fromPk: 'one-world-trade-center-bim', toDomain: 'sekai-tatemono-bim', toType: 'GlobalCrosswalk', toPk: 'iso19650-gleif-lei-195-crosswalk', toTitle: 'ISO 19650 × IFC 4.3 × GLEIF LEI × Overture H3 195-Country Universal Bridge', linkType: 'global-bldg-uses-crosswalk', relationKind: 'conforms-to-crosswalk', crossDomain: false, evidenceStatus: 'observed' }),
  Object.freeze({ fromType: 'GlobalBuildingBim', fromPk: '22-bishopsgate-bim', toDomain: 'sekai-tatemono-bim', toType: 'JurisdictionStatuteCrosswalk', toPk: 'global-carbon-building-safety-statutes', toTitle: 'Multi-Jurisdiction Building Safety, Carbon & Insurance Statute Crosswalk (6 Cities)', linkType: 'global-bldg-governed-by-crosswalk', relationKind: 'governed-by-statute', crossDomain: false, evidenceStatus: 'observed' }),
  Object.freeze({ fromType: 'GlobalBuildingBim', fromPk: 'tour-hekla-bim', toDomain: 'sekai-tatemono-bim', toType: 'JurisdictionStatuteCrosswalk', toPk: 'global-carbon-building-safety-statutes', toTitle: 'Multi-Jurisdiction Building Safety, Carbon & Insurance Statute Crosswalk (6 Cities)', linkType: 'global-bldg-governed-by-crosswalk', relationKind: 'governed-by-statute', crossDomain: false, evidenceStatus: 'observed' }),
  Object.freeze({ fromType: 'GlobalBuildingBim', fromPk: 'capitaspring-bim', toDomain: 'sekai-tatemono-bim', toType: 'GlobalCrosswalk', toPk: 'iso19650-gleif-lei-195-crosswalk', toTitle: 'ISO 19650 × IFC 4.3 × GLEIF LEI × Overture H3 195-Country Universal Bridge', linkType: 'global-bldg-uses-crosswalk', relationKind: 'conforms-to-crosswalk', crossDomain: false, evidenceStatus: 'observed' }),
  Object.freeze({ fromType: 'GlobalBuildingBim', fromPk: 'salesforce-tower-sydney-bim', toDomain: 'sekai-tatemono-bim', toType: 'GlobalCrosswalk', toPk: 'iso19650-gleif-lei-195-crosswalk', toTitle: 'ISO 19650 × IFC 4.3 × GLEIF LEI × Overture H3 195-Country Universal Bridge', linkType: 'global-bldg-uses-crosswalk', relationKind: 'conforms-to-crosswalk', crossDomain: false, evidenceStatus: 'observed' }),
  Object.freeze({ fromType: 'GlobalCrosswalk', fromPk: 'iso19650-gleif-lei-195-crosswalk', toDomain: 'tatemono-bim-fudosan', toType: 'BuildingBim', toPk: 'marunouchi-building-bim', toTitle: '丸の内ビルディング（丸ビル）Public-Photo BIM & 9-Domain Lifecycle', linkType: 'global-bim-reuses-tokyo-pilot', relationKind: 'extends-tokyo-pilot', crossDomain: true, evidenceStatus: 'observed' }),
  Object.freeze({ fromType: 'GlobalCrosswalk', fromPk: 'iso19650-gleif-lei-195-crosswalk', toDomain: 'sekai', toType: 'Country', toPk: 'country-root', toTitle: 'Country (sekai schema)', linkType: 'global-bim-maps-195-countries', relationKind: 'maps-to-country', crossDomain: true, evidenceStatus: 'schema-bridge' }),
  Object.freeze({ fromType: 'GlobalCrosswalk', fromPk: 'iso19650-gleif-lei-195-crosswalk', toDomain: 'corporate', toType: 'CorporateEntity', toPk: 'corporateentity-root', toTitle: 'CorporateEntity (hojin-chishiki schema)', linkType: 'global-bim-gleif-lei-corporate', relationKind: 'gleif-lei-entity', crossDomain: true, evidenceStatus: 'schema-bridge' }),
  Object.freeze({ fromType: 'GlobalCrosswalk', fromPk: 'iso19650-gleif-lei-195-crosswalk', toDomain: 'geospatial', toType: 'GeoFeature', toPk: 'geofeature-root', toTitle: 'GeoFeature (chikyu-kukan schema)', linkType: 'global-bim-overture-geospatial', relationKind: 'located-in', crossDomain: true, evidenceStatus: 'schema-bridge' }),
  Object.freeze({ fromType: 'GlobalCrosswalk', fromPk: 'iso19650-gleif-lei-195-crosswalk', toDomain: 'value-chain', toType: 'SupplyChainBenchmark', toPk: 'supplychainbenchmark-root', toTitle: 'SupplyChainBenchmark (value-chain schema)', linkType: 'global-bim-aec-value-chain', relationKind: 'aec-lifecycle-chain', crossDomain: true, evidenceStatus: 'schema-bridge' }),
  Object.freeze({ fromType: 'GlobalCrosswalk', fromPk: 'iso19650-gleif-lei-195-crosswalk', toDomain: 'realtime-telemetry', toType: 'SeismicEvent', toPk: 'seismicevent-root', toTitle: 'SeismicEvent (realtime-telemetry schema)', linkType: 'global-bim-realtime-hazard', relationKind: 'hazard-telemetry', crossDomain: true, evidenceStatus: 'schema-bridge' }),
  Object.freeze({ fromType: 'JurisdictionStatuteCrosswalk', fromPk: 'global-carbon-building-safety-statutes', toDomain: 'legal', toType: 'Statute', toPk: 'statute-root', toTitle: 'Statute (horei-shihou schema)', linkType: 'global-statute-in-legal', relationKind: 'article-of', crossDomain: true, evidenceStatus: 'schema-bridge' }),
]);
