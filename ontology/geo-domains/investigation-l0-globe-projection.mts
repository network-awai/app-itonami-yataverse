// codex:JUN-1893 (parent JUN-1843, Bot item 1701): Pure L0 3D _GlobeView coordinate descriptors
// and lazy-LOD projector for kokusai-cyber-sousa (30 jurisdictions, ALL tagged approximate-centroid)
// and keishicho-sosa-twin (1 verified public HQ + 10 Homen regional centroids + 2 prosecutor anchors).
//
// Zero node:* imports, zero network fetches, zero external map APIs, zero literal unicode escapes,
// zero personal officer names, zero fabricated street addresses.
// Node 22/24/26 strip-types compatible (no enum, no namespace, no parameter properties).
import {
  COSMIC_REFERENCE_FRAMES,
  COSMIC_SCALES,
  shouldComputeScale,
  type CosmicScaleId,
} from '../cosmic-frame/cosmic-ephemeris.mts';
import { normalizeCatalogScaleToken } from '../cosmic-frame/cosmic-catalog-manifest.mts';
import {
  DEFAULT_EARTH_MAP_PROJECTION,
  type EarthMapProjectionMode,
} from '../../web/src/earth-map/projection-mode.mts';

export const INVESTIGATION_L0_GLOBE_SCHEMA = 'yataverse.investigation.l0-globe-projection.v1' as const;
export const KOKUSAI_SOURCE_COMMIT = '8c6846ac01d0dfb4a15aed64a1913b9662961eae' as const;
export const KEISHICHO_V2_SOURCE_COMMIT = '1c7e9d1e48b8aedf3793ca9299e25663f4513f01' as const;

export type InvestigationCoordinatePrecision = 'approximate-centroid' | 'verified-public-hq';
export type InvestigationGlobeDomain = 'kokusai-cyber-sousa' | 'keishicho-sosa-twin';

export interface KokusaiJurisdictionL0Descriptor {
  readonly id: string;
  readonly kokkaId: string;
  readonly nameJa: string;
  readonly nameEn: string;
  readonly region: string;
  readonly wave: 'wave1' | 'wave2' | 'wave3';
  readonly coverageStatus: 'covered' | 'partial' | 'pending';
  readonly inUnBaseline: boolean;
  readonly hasLea: boolean;
  readonly hasReportingPortal: boolean;
  readonly hasCentralAuthority: boolean;
  readonly agencyCount: number;
  readonly portalCount: number;
  readonly centralAuthCount: number;
  readonly lat: number;
  readonly lon: number;
  readonly coordinatePrecision: 'approximate-centroid';
  readonly sourceRef: string;
}

export interface KokusaiNetworkLinkDescriptor {
  readonly id: string;
  readonly networkId: string;
  readonly label: string;
  readonly fromKokkaId: string;
  readonly toKokkaId: string;
  readonly linkType: 'mla-relay-reference' | 'multilateral-network';
}

export interface KeishichoL0AnchorDescriptor {
  readonly id: string;
  readonly nodeId: string;
  readonly nameJa: string;
  readonly nameEn: string;
  readonly anchorKind: 'mpd-hq' | 'homen-summary' | 'prosecutor-summary';
  readonly stationCount: number | null;
  readonly prosecutorId: 'tokyo-chiken' | 'tokyo-chiken-tachikawa' | null;
  readonly areaSummary: string;
  readonly lat: number;
  readonly lon: number;
  readonly coordinatePrecision: InvestigationCoordinatePrecision;
  readonly sourceRef: string;
}

export interface KeishichoL0LinkDescriptor {
  readonly id: string;
  readonly fromId: string;
  readonly toId: string;
  readonly linkType: 'command' | 'referral';
}

export interface InvestigationGlobePoint {
  readonly id: string;
  readonly domain: InvestigationGlobeDomain;
  readonly label: string;
  readonly labelEn: string;
  readonly entityType: string;
  readonly region: string;
  readonly jurisdiction: string;
  readonly lat: number;
  readonly lon: number;
  readonly position: readonly [number, number];
  readonly ecefUnit: readonly [number, number, number];
  readonly coordinatePrecision: InvestigationCoordinatePrecision;
  readonly summaryCount: number | null;
  readonly sourceRef: string;
  readonly wikiHref: string;
  readonly proposalOnly: true;
  readonly piiExcluded: true;
}

export interface InvestigationGlobeArc {
  readonly id: string;
  readonly domain: InvestigationGlobeDomain;
  readonly fromId: string;
  readonly toId: string;
  readonly fromPosition: readonly [number, number];
  readonly toPosition: readonly [number, number];
  readonly linkType: string;
  readonly distanceKm: number;
  readonly greatCircle: true;
}

export interface InvestigationL0GlobeGuardrails {
  readonly externalApisUsed: false;
  readonly externalHosts: readonly [];
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly proposalOnly: true;
  readonly privatePersonRequestsMlaDirectly: false;
}

export interface InvestigationL0GlobeSkippedResult {
  readonly schemaVersion: typeof INVESTIGATION_L0_GLOBE_SCHEMA;
  readonly status: 'skipped-inactive-scale';
  readonly computed: false;
  readonly scale: Exclude<CosmicScaleId, 'earth'>;
  readonly scaleLevel: 1 | 2 | 3 | 4;
  readonly frameId: string;
  readonly projectionMode: EarthMapProjectionMode;
  readonly deckView: '_GlobeView' | 'MapView';
  readonly points: readonly [];
  readonly arcs: readonly [];
  readonly guardrails: InvestigationL0GlobeGuardrails;
}

export interface InvestigationL0GlobeProjectedResult {
  readonly schemaVersion: typeof INVESTIGATION_L0_GLOBE_SCHEMA;
  readonly status: 'projected';
  readonly computed: true;
  readonly scale: 'earth';
  readonly scaleLevel: 0;
  readonly frameId: 'ITRF-WGS84';
  readonly projectionMode: EarthMapProjectionMode;
  readonly deckView: '_GlobeView' | 'MapView';
  readonly points: readonly InvestigationGlobePoint[];
  readonly arcs: readonly InvestigationGlobeArc[];
  readonly summary: {
    readonly totalPoints: number;
    readonly totalArcs: number;
    readonly approximateCentroidCount: number;
    readonly verifiedPublicHqCount: number;
    readonly kokusaiJurisdictionCount: number;
    readonly keishichoHomenCount: number;
    readonly keishichoStationTotal: number;
    readonly kokusaiMikakuninCount: 40;
    readonly keishichoMikakuninCount: 11;
  };
  readonly guardrails: InvestigationL0GlobeGuardrails;
}

export type InvestigationL0GlobeResult =
  | InvestigationL0GlobeSkippedResult
  | InvestigationL0GlobeProjectedResult;

const EARTH_RADIUS_KM = 6371.0088;
const DEG_TO_RAD = Math.PI / 180;

const GUARDRAILS: InvestigationL0GlobeGuardrails = Object.freeze({
  externalApisUsed: false,
  externalHosts: Object.freeze([] as const),
  piiExcluded: true,
  r2Used: false,
  proposalOnly: true,
  privatePersonRequestsMlaDirectly: false,
});

function kRef(code: string): string {
  return 'ontology/domains/kokusai-cyber-sousa.kotoba@' + KOKUSAI_SOURCE_COMMIT + '#ks.c/' + code.toLowerCase();
}

function mRef(nodeId: string): string {
  return 'ontology/domains/keishicho-sosa-twin.kotoba@' + KEISHICHO_V2_SOURCE_COMMIT + '#' + nodeId;
}

// All 30 KuniCoverage jurisdictions from kokusai-cyber-sousa@8c6846ac.
// Coordinates are approximate country/territory geographic centroids ONLY (zero street addresses).
export const KOKUSAI_CYBER_SOUSA_L0_DESCRIPTORS: readonly KokusaiJurisdictionL0Descriptor[] = Object.freeze([
  { id: 'ks-kuni-CA', kokkaId: 'CA', nameJa: 'カナダ', nameEn: 'Canada', region: 'north-america', wave: 'wave1', coverageStatus: 'covered', inUnBaseline: true, hasLea: true, hasReportingPortal: true, hasCentralAuthority: true, agencyCount: 5, portalCount: 2, centralAuthCount: 1, lat: 56.1304, lon: -106.3468, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('CA') },
  { id: 'ks-kuni-EE', kokkaId: 'EE', nameJa: 'エストニア', nameEn: 'Estonia', region: 'chiiki:eu', wave: 'wave1', coverageStatus: 'covered', inUnBaseline: true, hasLea: true, hasReportingPortal: true, hasCentralAuthority: true, agencyCount: 4, portalCount: 3, centralAuthCount: 1, lat: 58.5953, lon: 25.0136, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('EE') },
  { id: 'ks-kuni-GB', kokkaId: 'GB', nameJa: 'イギリス', nameEn: 'United Kingdom', region: 'chiiki:eu', wave: 'wave1', coverageStatus: 'covered', inUnBaseline: true, hasLea: true, hasReportingPortal: true, hasCentralAuthority: true, agencyCount: 9, portalCount: 3, centralAuthCount: 2, lat: 55.3781, lon: -3.436, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('GB') },
  { id: 'ks-kuni-JP', kokkaId: 'JP', nameJa: '日本', nameEn: 'Japan', region: 'east-asia', wave: 'wave1', coverageStatus: 'covered', inUnBaseline: true, hasLea: true, hasReportingPortal: true, hasCentralAuthority: true, agencyCount: 6, portalCount: 1, centralAuthCount: 1, lat: 36.2048, lon: 138.2529, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('JP') },
  { id: 'ks-kuni-US', kokkaId: 'US', nameJa: 'アメリカ', nameEn: 'United States', region: 'north-america', wave: 'wave2', coverageStatus: 'covered', inUnBaseline: true, hasLea: true, hasReportingPortal: true, hasCentralAuthority: true, agencyCount: 7, portalCount: 3, centralAuthCount: 1, lat: 39.8283, lon: -98.5795, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('US') },
  { id: 'ks-kuni-AU', kokkaId: 'AU', nameJa: 'オーストラリア', nameEn: 'Australia', region: 'oceania', wave: 'wave2', coverageStatus: 'partial', inUnBaseline: true, hasLea: true, hasReportingPortal: false, hasCentralAuthority: false, agencyCount: 1, portalCount: 0, centralAuthCount: 0, lat: -25.2744, lon: 133.7751, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('AU') },
  { id: 'ks-kuni-NZ', kokkaId: 'NZ', nameJa: 'ニュージーランド', nameEn: 'New Zealand', region: 'oceania', wave: 'wave2', coverageStatus: 'covered', inUnBaseline: true, hasLea: true, hasReportingPortal: true, hasCentralAuthority: true, agencyCount: 4, portalCount: 3, centralAuthCount: 1, lat: -40.9006, lon: 174.886, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('NZ') },
  { id: 'ks-kuni-DE', kokkaId: 'DE', nameJa: 'ドイツ', nameEn: 'Germany', region: 'chiiki:eu', wave: 'wave2', coverageStatus: 'covered', inUnBaseline: true, hasLea: true, hasReportingPortal: true, hasCentralAuthority: true, agencyCount: 4, portalCount: 2, centralAuthCount: 1, lat: 51.1657, lon: 10.4515, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('DE') },
  { id: 'ks-kuni-FR', kokkaId: 'FR', nameJa: 'フランス', nameEn: 'France', region: 'chiiki:eu', wave: 'wave2', coverageStatus: 'partial', inUnBaseline: true, hasLea: false, hasReportingPortal: true, hasCentralAuthority: true, agencyCount: 4, portalCount: 3, centralAuthCount: 1, lat: 46.2276, lon: 2.2137, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('FR') },
  { id: 'ks-kuni-NL', kokkaId: 'NL', nameJa: 'オランダ', nameEn: 'Netherlands', region: 'chiiki:eu', wave: 'wave2', coverageStatus: 'covered', inUnBaseline: true, hasLea: true, hasReportingPortal: true, hasCentralAuthority: true, agencyCount: 5, portalCount: 3, centralAuthCount: 1, lat: 52.1326, lon: 5.2913, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('NL') },
  { id: 'ks-kuni-BE', kokkaId: 'BE', nameJa: 'ベルギー', nameEn: 'Belgium', region: 'chiiki:eu', wave: 'wave2', coverageStatus: 'partial', inUnBaseline: true, hasLea: false, hasReportingPortal: false, hasCentralAuthority: true, agencyCount: 2, portalCount: 0, centralAuthCount: 1, lat: 50.5039, lon: 4.4699, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('BE') },
  { id: 'ks-kuni-ES', kokkaId: 'ES', nameJa: 'スペイン', nameEn: 'Spain', region: 'chiiki:eu', wave: 'wave2', coverageStatus: 'covered', inUnBaseline: true, hasLea: true, hasReportingPortal: true, hasCentralAuthority: true, agencyCount: 5, portalCount: 3, centralAuthCount: 1, lat: 40.4637, lon: -3.7492, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('ES') },
  { id: 'ks-kuni-IT', kokkaId: 'IT', nameJa: 'イタリア', nameEn: 'Italy', region: 'chiiki:eu', wave: 'wave2', coverageStatus: 'partial', inUnBaseline: true, hasLea: true, hasReportingPortal: true, hasCentralAuthority: false, agencyCount: 4, portalCount: 2, centralAuthCount: 0, lat: 41.8719, lon: 12.5674, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('IT') },
  { id: 'ks-kuni-PL', kokkaId: 'PL', nameJa: 'ポーランド', nameEn: 'Poland', region: 'chiiki:eu', wave: 'wave2', coverageStatus: 'partial', inUnBaseline: true, hasLea: true, hasReportingPortal: true, hasCentralAuthority: false, agencyCount: 3, portalCount: 2, centralAuthCount: 0, lat: 51.9194, lon: 19.1451, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('PL') },
  { id: 'ks-kuni-SE', kokkaId: 'SE', nameJa: 'スウェーデン', nameEn: 'Sweden', region: 'chiiki:eu', wave: 'wave2', coverageStatus: 'covered', inUnBaseline: true, hasLea: true, hasReportingPortal: true, hasCentralAuthority: true, agencyCount: 4, portalCount: 2, centralAuthCount: 1, lat: 60.1282, lon: 18.6435, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('SE') },
  { id: 'ks-kuni-FI', kokkaId: 'FI', nameJa: 'フィンランド', nameEn: 'Finland', region: 'chiiki:eu', wave: 'wave2', coverageStatus: 'partial', inUnBaseline: true, hasLea: false, hasReportingPortal: false, hasCentralAuthority: false, agencyCount: 2, portalCount: 0, centralAuthCount: 0, lat: 61.9241, lon: 25.7482, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('FI') },
  { id: 'ks-kuni-NO', kokkaId: 'NO', nameJa: 'ノルウェー', nameEn: 'Norway', region: 'europe', wave: 'wave2', coverageStatus: 'covered', inUnBaseline: true, hasLea: true, hasReportingPortal: true, hasCentralAuthority: true, agencyCount: 5, portalCount: 2, centralAuthCount: 1, lat: 60.472, lon: 8.4689, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('NO') },
  { id: 'ks-kuni-DK', kokkaId: 'DK', nameJa: 'デンマーク', nameEn: 'Denmark', region: 'chiiki:eu', wave: 'wave2', coverageStatus: 'covered', inUnBaseline: true, hasLea: true, hasReportingPortal: true, hasCentralAuthority: true, agencyCount: 5, portalCount: 2, centralAuthCount: 1, lat: 56.2639, lon: 9.5018, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('DK') },
  { id: 'ks-kuni-CH', kokkaId: 'CH', nameJa: 'スイス', nameEn: 'Switzerland', region: 'europe', wave: 'wave2', coverageStatus: 'covered', inUnBaseline: true, hasLea: true, hasReportingPortal: true, hasCentralAuthority: true, agencyCount: 4, portalCount: 3, centralAuthCount: 1, lat: 46.8182, lon: 8.2275, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('CH') },
  { id: 'ks-kuni-IE', kokkaId: 'IE', nameJa: 'アイルランド', nameEn: 'Ireland', region: 'chiiki:eu', wave: 'wave2', coverageStatus: 'covered', inUnBaseline: true, hasLea: true, hasReportingPortal: true, hasCentralAuthority: true, agencyCount: 4, portalCount: 2, centralAuthCount: 1, lat: 53.4129, lon: -8.2439, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('IE') },
  { id: 'ks-kuni-SG', kokkaId: 'SG', nameJa: 'シンガポール', nameEn: 'Singapore', region: 'south-east-asia', wave: 'wave2', coverageStatus: 'covered', inUnBaseline: true, hasLea: true, hasReportingPortal: true, hasCentralAuthority: true, agencyCount: 4, portalCount: 3, centralAuthCount: 1, lat: 1.3521, lon: 103.8198, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('SG') },
  { id: 'ks-kuni-KR', kokkaId: 'KR', nameJa: '韓国', nameEn: 'South Korea', region: 'east-asia', wave: 'wave2', coverageStatus: 'partial', inUnBaseline: true, hasLea: true, hasReportingPortal: true, hasCentralAuthority: false, agencyCount: 3, portalCount: 2, centralAuthCount: 0, lat: 35.9078, lon: 127.7669, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('KR') },
  { id: 'ks-kuni-TW', kokkaId: 'TW', nameJa: '台湾', nameEn: 'Taiwan', region: 'east-asia', wave: 'wave2', coverageStatus: 'partial', inUnBaseline: false, hasLea: true, hasReportingPortal: true, hasCentralAuthority: true, agencyCount: 5, portalCount: 2, centralAuthCount: 1, lat: 23.6978, lon: 120.9605, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('TW') },
  { id: 'ks-kuni-HK', kokkaId: 'HK', nameJa: '香港', nameEn: 'Hong Kong', region: 'east-asia', wave: 'wave2', coverageStatus: 'covered', inUnBaseline: false, hasLea: true, hasReportingPortal: true, hasCentralAuthority: true, agencyCount: 5, portalCount: 3, centralAuthCount: 1, lat: 22.3193, lon: 114.1694, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('HK') },
  { id: 'ks-kuni-IN', kokkaId: 'IN', nameJa: 'インド', nameEn: 'India', region: 'south-asia', wave: 'wave3', coverageStatus: 'partial', inUnBaseline: true, hasLea: false, hasReportingPortal: false, hasCentralAuthority: false, agencyCount: 1, portalCount: 0, centralAuthCount: 0, lat: 20.5937, lon: 78.9629, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('IN') },
  { id: 'ks-kuni-BR', kokkaId: 'BR', nameJa: 'ブラジル', nameEn: 'Brazil', region: 'south-america', wave: 'wave3', coverageStatus: 'covered', inUnBaseline: true, hasLea: true, hasReportingPortal: true, hasCentralAuthority: true, agencyCount: 4, portalCount: 2, centralAuthCount: 1, lat: -14.235, lon: -51.9253, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('BR') },
  { id: 'ks-kuni-IL', kokkaId: 'IL', nameJa: 'イスラエル', nameEn: 'Israel', region: 'middle-east', wave: 'wave3', coverageStatus: 'pending', inUnBaseline: true, hasLea: false, hasReportingPortal: false, hasCentralAuthority: false, agencyCount: 0, portalCount: 0, centralAuthCount: 0, lat: 31.0461, lon: 34.8516, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('IL') },
  { id: 'ks-kuni-AE', kokkaId: 'AE', nameJa: 'アラブ首長国連邦', nameEn: 'United Arab Emirates', region: 'middle-east', wave: 'wave3', coverageStatus: 'partial', inUnBaseline: true, hasLea: true, hasReportingPortal: true, hasCentralAuthority: false, agencyCount: 3, portalCount: 3, centralAuthCount: 0, lat: 23.4241, lon: 53.8478, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('AE') },
  { id: 'ks-kuni-ZA', kokkaId: 'ZA', nameJa: '南アフリカ', nameEn: 'South Africa', region: 'africa', wave: 'wave3', coverageStatus: 'partial', inUnBaseline: true, hasLea: true, hasReportingPortal: false, hasCentralAuthority: true, agencyCount: 4, portalCount: 0, centralAuthCount: 1, lat: -30.5595, lon: 22.9375, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('ZA') },
  { id: 'ks-kuni-UA', kokkaId: 'UA', nameJa: 'ウクライナ', nameEn: 'Ukraine', region: 'europe', wave: 'wave3', coverageStatus: 'partial', inUnBaseline: true, hasLea: true, hasReportingPortal: true, hasCentralAuthority: false, agencyCount: 3, portalCount: 2, centralAuthCount: 0, lat: 48.3794, lon: 31.1656, coordinatePrecision: 'approximate-centroid', sourceRef: kRef('UA') },
].map((row) => Object.freeze(row)));

// Multilateral relay/reference arcs connecting JP and EU/G7/INTERPOL partner jurisdictions.
export const KOKUSAI_NETWORK_LINKS: readonly KokusaiNetworkLinkDescriptor[] = Object.freeze([
  { id: 'ks-lnk-jp-fr-interpol', networkId: 'interpol-cyber', label: 'INTERPOL I-24/7 (NCB relay)', fromKokkaId: 'JP', toKokkaId: 'FR', linkType: 'multilateral-network' },
  { id: 'ks-lnk-jp-nl-ec3', networkId: 'europol-ec3', label: 'Europol EC3 reference', fromKokkaId: 'JP', toKokkaId: 'NL', linkType: 'multilateral-network' },
  { id: 'ks-lnk-jp-us-mla', networkId: 'budapest-247', label: 'Budapest Art. 35 / G7 24/7', fromKokkaId: 'JP', toKokkaId: 'US', linkType: 'mla-relay-reference' },
  { id: 'ks-lnk-jp-gb-mla', networkId: 'g7-247', label: 'G7 24/7 / MLA relay', fromKokkaId: 'JP', toKokkaId: 'GB', linkType: 'mla-relay-reference' },
  { id: 'ks-lnk-jp-de-mla', networkId: 'g7-247', label: 'G7 24/7 / MLA relay', fromKokkaId: 'JP', toKokkaId: 'DE', linkType: 'mla-relay-reference' },
  { id: 'ks-lnk-jp-ca-mla', networkId: 'g7-247', label: 'G7 24/7 / MLA relay', fromKokkaId: 'JP', toKokkaId: 'CA', linkType: 'mla-relay-reference' },
  { id: 'ks-lnk-jp-sg-relay', networkId: 'interpol-cyber', label: 'INTERPOL Asia relay', fromKokkaId: 'JP', toKokkaId: 'SG', linkType: 'mla-relay-reference' },
  { id: 'ks-lnk-jp-au-relay', networkId: 'budapest-247', label: 'Budapest 24/7 reference', fromKokkaId: 'JP', toKokkaId: 'AU', linkType: 'mla-relay-reference' },
  { id: 'ks-lnk-jp-kr-relay', networkId: 'interpol-cyber', label: 'INTERPOL regional relay', fromKokkaId: 'JP', toKokkaId: 'KR', linkType: 'mla-relay-reference' },
  { id: 'ks-lnk-jp-ch-relay', networkId: 'budapest-247', label: 'Budapest 24/7 reference', fromKokkaId: 'JP', toKokkaId: 'CH', linkType: 'mla-relay-reference' },
  { id: 'ks-lnk-de-nl-ec3', networkId: 'europol-ec3', label: 'EU / EC3 cooperation', fromKokkaId: 'DE', toKokkaId: 'NL', linkType: 'multilateral-network' },
  { id: 'ks-lnk-ee-nl-ec3', networkId: 'europol-ec3', label: 'EU / EC3 cooperation', fromKokkaId: 'EE', toKokkaId: 'NL', linkType: 'multilateral-network' },
  { id: 'ks-lnk-fr-nl-ec3', networkId: 'europol-ec3', label: 'EU / EC3 cooperation', fromKokkaId: 'FR', toKokkaId: 'NL', linkType: 'multilateral-network' },
  { id: 'ks-lnk-es-nl-ec3', networkId: 'europol-ec3', label: 'EU / EC3 cooperation', fromKokkaId: 'ES', toKokkaId: 'NL', linkType: 'multilateral-network' },
  { id: 'ks-lnk-se-nl-ec3', networkId: 'europol-ec3', label: 'EU / EC3 cooperation', fromKokkaId: 'SE', toKokkaId: 'NL', linkType: 'multilateral-network' },
  { id: 'ks-lnk-gb-us-g7', networkId: 'g7-247', label: 'G7 24/7 cooperation', fromKokkaId: 'GB', toKokkaId: 'US', linkType: 'multilateral-network' },
  { id: 'ks-lnk-ca-us-g7', networkId: 'g7-247', label: 'G7 24/7 cooperation', fromKokkaId: 'CA', toKokkaId: 'US', linkType: 'multilateral-network' },
  { id: 'ks-lnk-sg-hk-ap', networkId: 'interpol-cyber', label: 'Regional NCB relay', fromKokkaId: 'SG', toKokkaId: 'HK', linkType: 'multilateral-network' },
  { id: 'ks-lnk-au-nz-oc', networkId: 'interpol-cyber', label: 'Regional NCB relay', fromKokkaId: 'AU', toKokkaId: 'NZ', linkType: 'multilateral-network' },
  { id: 'ks-lnk-jp-br-int', networkId: 'interpol-cyber', label: 'INTERPOL I-24/7 relay', fromKokkaId: 'JP', toKokkaId: 'BR', linkType: 'multilateral-network' },
].map((row) => Object.freeze(row)));

// MPD HQ (verified public Kasumigaseki HQ coordinate) + 10 Homen regional summary anchors
// (approximate-centroid, exact v2 station counts summing to 102) + 2 Tokyo prosecutor summary anchors.
// Zero fabricated per-station street addresses or coordinates.
export const KEISHICHO_SOSA_TWIN_L0_DESCRIPTORS: readonly KeishichoL0AnchorDescriptor[] = Object.freeze([
  { id: 'mpd-l0-hq', nodeId: 'mpd-hq', nameJa: '警視庁本部（霞が関）', nameEn: 'MPD Headquarters (Kasumigaseki)', anchorKind: 'mpd-hq', stationCount: 102, prosecutorId: 'tokyo-chiken', areaSummary: '東京都全域（10方面本部・102公式警察署統括）', lat: 35.6751, lon: 139.7525, coordinatePrecision: 'verified-public-hq', sourceRef: mRef('mpd-hq') },
  { id: 'mpd-l0-homen-1', nodeId: 'homen-1', nameJa: '第一方面本部（19署）', nameEn: '1st Aspect HQ (19 stations)', anchorKind: 'homen-summary', stationCount: 19, prosecutorId: 'tokyo-chiken', areaSummary: '千代田・中央・港・東京湾岸・島部5署', lat: 35.664, lon: 139.766, coordinatePrecision: 'approximate-centroid', sourceRef: mRef('homen-1') },
  { id: 'mpd-l0-homen-2', nodeId: 'homen-2', nameJa: '第二方面本部（9署）', nameEn: '2nd Aspect HQ (9 stations)', anchorKind: 'homen-summary', stationCount: 9, prosecutorId: 'tokyo-chiken', areaSummary: '品川区・大田区（東京空港署含む）', lat: 35.588, lon: 139.722, coordinatePrecision: 'approximate-centroid', sourceRef: mRef('homen-2') },
  { id: 'mpd-l0-homen-3', nodeId: 'homen-3', nameJa: '第三方面本部（9署）', nameEn: '3rd Aspect HQ (9 stations)', anchorKind: 'homen-summary', stationCount: 9, prosecutorId: 'tokyo-chiken', areaSummary: '世田谷区・目黒区・渋谷区', lat: 35.646, lon: 139.669, coordinatePrecision: 'approximate-centroid', sourceRef: mRef('homen-3') },
  { id: 'mpd-l0-homen-4', nodeId: 'homen-4', nameJa: '第四方面本部（9署）', nameEn: '4th Aspect HQ (9 stations)', anchorKind: 'homen-summary', stationCount: 9, prosecutorId: 'tokyo-chiken', areaSummary: '新宿区・中野区・杉並区', lat: 35.702, lon: 139.666, coordinatePrecision: 'approximate-centroid', sourceRef: mRef('homen-4') },
  { id: 'mpd-l0-homen-5', nodeId: 'homen-5', nameJa: '第五方面本部（7署）', nameEn: '5th Aspect HQ (7 stations)', anchorKind: 'homen-summary', stationCount: 7, prosecutorId: 'tokyo-chiken', areaSummary: '文京区・豊島区', lat: 35.722, lon: 139.734, coordinatePrecision: 'approximate-centroid', sourceRef: mRef('homen-5') },
  { id: 'mpd-l0-homen-6', nodeId: 'homen-6', nameJa: '第六方面本部（11署）', nameEn: '6th Aspect HQ (11 stations)', anchorKind: 'homen-summary', stationCount: 11, prosecutorId: 'tokyo-chiken', areaSummary: '台東区・荒川区・足立区', lat: 35.754, lon: 139.79, coordinatePrecision: 'approximate-centroid', sourceRef: mRef('homen-6') },
  { id: 'mpd-l0-homen-7', nodeId: 'homen-7', nameJa: '第七方面本部（9署）', nameEn: '7th Aspect HQ (9 stations)', anchorKind: 'homen-summary', stationCount: 9, prosecutorId: 'tokyo-chiken', areaSummary: '江東区（湾岸除く）・墨田・葛飾・江戸川区', lat: 35.708, lon: 139.85, coordinatePrecision: 'approximate-centroid', sourceRef: mRef('homen-7') },
  { id: 'mpd-l0-homen-8', nodeId: 'homen-8', nameJa: '第八方面本部（11署）', nameEn: '8th Aspect HQ (11 stations)', anchorKind: 'homen-summary', stationCount: 11, prosecutorId: 'tokyo-chiken-tachikawa', areaSummary: '立川・武蔵野・三鷹・府中・調布ほか北多摩17市', lat: 35.708, lon: 139.488, coordinatePrecision: 'approximate-centroid', sourceRef: mRef('homen-8') },
  { id: 'mpd-l0-homen-9', nodeId: 'homen-9', nameJa: '第九方面本部（9署）', nameEn: '9th Aspect HQ (9 stations)', anchorKind: 'homen-summary', stationCount: 9, prosecutorId: 'tokyo-chiken-tachikawa', areaSummary: '八王子・青梅・町田・日野・多摩・西多摩郡', lat: 35.662, lon: 139.318, coordinatePrecision: 'approximate-centroid', sourceRef: mRef('homen-9') },
  { id: 'mpd-l0-homen-10', nodeId: 'homen-10', nameJa: '第十方面本部（9署）', nameEn: '10th Aspect HQ (9 stations)', anchorKind: 'homen-summary', stationCount: 9, prosecutorId: 'tokyo-chiken', areaSummary: '北区・板橋区・練馬区', lat: 35.749, lon: 139.69, coordinatePrecision: 'approximate-centroid', sourceRef: mRef('homen-10') },
  { id: 'mpd-l0-tokyo-chiken', nodeId: 'tokyo-chiken', nameJa: '東京地方検察庁 本庁', nameEn: 'Tokyo District Public Prosecutors Office', anchorKind: 'prosecutor-summary', stationCount: 82, prosecutorId: null, areaSummary: '23区・島部5署（第一〜第七・第十方面）対応検察', lat: 35.6728, lon: 139.7545, coordinatePrecision: 'approximate-centroid', sourceRef: mRef('tokyo-chiken') },
  { id: 'mpd-l0-tokyo-chiken-tachikawa', nodeId: 'tokyo-chiken-tachikawa', nameJa: '東京地検 立川支部', nameEn: 'Tokyo DPPO Tachikawa Branch', anchorKind: 'prosecutor-summary', stationCount: 20, prosecutorId: null, areaSummary: '多摩地域（第八・第九方面）対応検察', lat: 35.7069, lon: 139.4139, coordinatePrecision: 'approximate-centroid', sourceRef: mRef('tokyo-chiken-tachikawa') },
].map((row) => Object.freeze(row)));

export const KEISHICHO_L0_LINKS: readonly KeishichoL0LinkDescriptor[] = Object.freeze([
  ...KEISHICHO_SOSA_TWIN_L0_DESCRIPTORS
    .filter((a) => a.anchorKind === 'homen-summary')
    .flatMap((h) => [
      { id: 'mpd-cmd-' + h.nodeId, fromId: 'mpd-l0-hq', toId: h.id, linkType: 'command' as const },
      {
        id: 'mpd-ref-' + h.nodeId,
        fromId: h.id,
        toId: h.prosecutorId === 'tokyo-chiken-tachikawa' ? 'mpd-l0-tokyo-chiken-tachikawa' : 'mpd-l0-tokyo-chiken',
        linkType: 'referral' as const,
      },
    ]),
].map((row) => Object.freeze(row)));

function roundTo(value: number, decimals: number): number {
  const f = 10 ** decimals;
  const r = Math.round(value * f) / f;
  return Object.is(r, -0) ? 0 : r;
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

export function haversineKmApprox(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD;
  const a1 = lat1 * DEG_TO_RAD;
  const a2 = lat2 * DEG_TO_RAD;
  const sLat = Math.sin(dLat / 2);
  const sLon = Math.sin(dLon / 2);
  const h = sLat * sLat + Math.cos(a1) * Math.cos(a2) * sLon * sLon;
  const c = 2 * Math.atan2(Math.sqrt(Math.min(1, h)), Math.sqrt(Math.max(0, 1 - h)));
  return roundTo(EARTH_RADIUS_KM * c, 1);
}

function findScaleLevel(scale: CosmicScaleId): 0 | 1 | 2 | 3 | 4 {
  const found = COSMIC_SCALES.find((s) => s.id === scale);
  return (found ? found.level : 0) as 0 | 1 | 2 | 3 | 4;
}

export function projectInvestigationL0Globe(opts: {
  readonly scale: string;
  readonly domain?: InvestigationGlobeDomain | 'all';
  readonly projectionMode?: EarthMapProjectionMode;
}): InvestigationL0GlobeResult {
  const scale = normalizeCatalogScaleToken(opts.scale);
  if (!scale) {
    throw new Error('investigation-l0-globe-invalid-scale: ' + String(opts.scale));
  }
  const projectionMode = opts.projectionMode ?? DEFAULT_EARTH_MAP_PROJECTION;
  const deckView = projectionMode === 'globe' ? '_GlobeView' : 'MapView';
  const frameId = COSMIC_REFERENCE_FRAMES[scale].frameId;

  // Strict L0-only lazy LOD: skip L1-L4 without building point/arc vectors.
  if (!shouldComputeScale(scale, 'earth')) {
    return Object.freeze({
      schemaVersion: INVESTIGATION_L0_GLOBE_SCHEMA,
      status: 'skipped-inactive-scale' as const,
      computed: false as const,
      scale: scale as Exclude<CosmicScaleId, 'earth'>,
      scaleLevel: findScaleLevel(scale) as 1 | 2 | 3 | 4,
      frameId,
      projectionMode,
      deckView,
      points: Object.freeze([] as const),
      arcs: Object.freeze([] as const),
      guardrails: GUARDRAILS,
    });
  }

  const domainFilter = opts.domain ?? 'all';
  const points: InvestigationGlobePoint[] = [];
  const arcs: InvestigationGlobeArc[] = [];
  const kokusaiByCode = new Map<string, KokusaiJurisdictionL0Descriptor>();

  if (domainFilter === 'all' || domainFilter === 'kokusai-cyber-sousa') {
    for (const k of KOKUSAI_CYBER_SOUSA_L0_DESCRIPTORS) {
      kokusaiByCode.set(k.kokkaId, k);
      points.push(Object.freeze({
        id: k.id,
        domain: 'kokusai-cyber-sousa' as const,
        label: k.nameEn + ' (' + k.kokkaId + ')',
        labelEn: k.nameEn,
        entityType: 'jurisdiction-' + k.coverageStatus,
        region: k.region,
        jurisdiction: k.kokkaId,
        lat: k.lat,
        lon: k.lon,
        position: Object.freeze([k.lon, k.lat] as const),
        ecefUnit: latLonToEcefUnit(k.lat, k.lon),
        coordinatePrecision: k.coordinatePrecision,
        summaryCount: k.agencyCount,
        sourceRef: k.sourceRef,
        wikiHref: '/objects/kokusai-cyber-sousa/KuniCoverage/kunicoverage-root',
        proposalOnly: true as const,
        piiExcluded: true as const,
      }));
    }
    for (const lnk of KOKUSAI_NETWORK_LINKS) {
      const a = kokusaiByCode.get(lnk.fromKokkaId);
      const b = kokusaiByCode.get(lnk.toKokkaId);
      if (!a || !b) continue;
      arcs.push(Object.freeze({
        id: lnk.id,
        domain: 'kokusai-cyber-sousa' as const,
        fromId: a.id,
        toId: b.id,
        fromPosition: Object.freeze([a.lon, a.lat] as const),
        toPosition: Object.freeze([b.lon, b.lat] as const),
        linkType: lnk.linkType,
        distanceKm: haversineKmApprox(a.lat, a.lon, b.lat, b.lon),
        greatCircle: true as const,
      }));
    }
  }

  if (domainFilter === 'all' || domainFilter === 'keishicho-sosa-twin') {
    const mpdById = new Map<string, KeishichoL0AnchorDescriptor>();
    for (const a of KEISHICHO_SOSA_TWIN_L0_DESCRIPTORS) {
      mpdById.set(a.id, a);
      points.push(Object.freeze({
        id: a.id,
        domain: 'keishicho-sosa-twin' as const,
        label: a.nameJa,
        labelEn: a.nameEn,
        entityType: a.anchorKind,
        region: 'JP-TOKYO',
        jurisdiction: 'JP',
        lat: a.lat,
        lon: a.lon,
        position: Object.freeze([a.lon, a.lat] as const),
        ecefUnit: latLonToEcefUnit(a.lat, a.lon),
        coordinatePrecision: a.coordinatePrecision,
        summaryCount: a.stationCount,
        sourceRef: a.sourceRef,
        wikiHref: '/ontology/keishicho',
        proposalOnly: true as const,
        piiExcluded: true as const,
      }));
    }
    for (const lnk of KEISHICHO_L0_LINKS) {
      const a = mpdById.get(lnk.fromId);
      const b = mpdById.get(lnk.toId);
      if (!a || !b) continue;
      arcs.push(Object.freeze({
        id: lnk.id,
        domain: 'keishicho-sosa-twin' as const,
        fromId: a.id,
        toId: b.id,
        fromPosition: Object.freeze([a.lon, a.lat] as const),
        toPosition: Object.freeze([b.lon, b.lat] as const),
        linkType: lnk.linkType,
        distanceKm: haversineKmApprox(a.lat, a.lon, b.lat, b.lon),
        greatCircle: true as const,
      }));
    }
  }

  const homenStationTotal = KEISHICHO_SOSA_TWIN_L0_DESCRIPTORS
    .filter((a) => a.anchorKind === 'homen-summary')
    .reduce((sum, a) => sum + (a.stationCount ?? 0), 0);

  return Object.freeze({
    schemaVersion: INVESTIGATION_L0_GLOBE_SCHEMA,
    status: 'projected' as const,
    computed: true as const,
    scale: 'earth' as const,
    scaleLevel: 0 as const,
    frameId: 'ITRF-WGS84' as const,
    projectionMode,
    deckView,
    points: Object.freeze(points),
    arcs: Object.freeze(arcs),
    summary: Object.freeze({
      totalPoints: points.length,
      totalArcs: arcs.length,
      approximateCentroidCount: points.filter((p) => p.coordinatePrecision === 'approximate-centroid').length,
      verifiedPublicHqCount: points.filter((p) => p.coordinatePrecision === 'verified-public-hq').length,
      kokusaiJurisdictionCount: KOKUSAI_CYBER_SOUSA_L0_DESCRIPTORS.length,
      keishichoHomenCount: KEISHICHO_SOSA_TWIN_L0_DESCRIPTORS.filter((a) => a.anchorKind === 'homen-summary').length,
      keishichoStationTotal: homenStationTotal,
      kokusaiMikakuninCount: 40 as const,
      keishichoMikakuninCount: 11 as const,
    }),
    guardrails: GUARDRAILS,
  });
}
