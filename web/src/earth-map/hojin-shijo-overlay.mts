// AWAI-5052: Browser-safe deck.gl _GlobeView L0 Overlay Adapter for
// hojin-chishiki (1,568 pts / 53 arcs) x shijo-chishiki (23 venues / 31 countries / 8 arcs).
//
// Strictly browser-safe: zero Node built-in imports (direct or transitive),
// zero external host fetches, zero DOM globals required, zero unicode escapes.
// Compatible with web/tsconfig.json and Node 22/24/26 strip-types.
//
// Cosmic-Scale Lazy LOD:
//   buildHojinShijoGlobeOverlay({ activeScale, showHojin, showShijo, getDatasets? })
//   returns { active: false, layers: [], loadedScaleLevels: [], eagerLoadSubEarth: false }
//   IMMEDIATELY when activeScale !== 'L0-earth-surface' OR (!showHojin && !showShijo).
//
// Palette: Sumi & Washi monochrome + jewel accents per AWAI-4700.
import type { CosmicScaleId } from '../../../ontology/cosmic-frame/cosmic-ephemeris.mts';
import { YATAVERSE_BASEMAP_MANIFEST } from '../../../ontology/geo-basemap/basemap-manifest.mts';
import {
  HOJIN_ARC_TUPLES,
  HOJIN_COUNTRY_AGG_TUPLES,
  HOJIN_EXCHANGE_TUPLES,
  HOJIN_ISSUER_TUPLES,
  HOJIN_NONPROFIT_TUPLES,
  HOJIN_SOURCE_METADATA,
  SHIJO_ARC_TUPLES,
  SHIJO_COUNTRY_TUPLES,
  SHIJO_SOURCE_METADATA,
  SHIJO_UNMEASURED_RECORDS,
  SHIJO_VENUE_TUPLES,
  type ShijoUnmeasuredRecord,
} from '../../../ontology/geo-domains/hojin-shijo-l0-dataset.generated.mts';
import { JEWEL_PALETTE_NIGHT, JEWEL_PALETTE_PAPER, type YataverseTheme } from '../atg/theme.mts';
import { DEFAULT_EARTH_MAP_PROJECTION, type EarthMapProjectionMode } from './projection-mode.mts';
import type { UnifiedScaleId } from './continuous-scale-zoom.mts';

export const HOJIN_SHIJO_OVERLAY_SCHEMA_VERSION = 'awai.hojin-shijo.l0-globe-overlay.v1' as const;
export const HOJIN_SHIJO_OVERLAY_ACTIVE_SCALE = 'L0-earth-surface' as const;
export const HOJIN_SHIJO_OVERLAY_DEFAULT_PROJECTION = 'globe-3d' as const;
export const HOJIN_SHIJO_OVERLAY_BASEMAP_MODE = 'yataverse-ipfs-self-hosted' as const;

export const HOJIN_SHIJO_SOURCE_META = Object.freeze({
  hojin: HOJIN_SOURCE_METADATA,
  shijo: SHIJO_SOURCE_METADATA,
});

export const HOJIN_SHIJO_OVERLAY_GUARDRAILS = Object.freeze({
  scaleLevel: HOJIN_SHIJO_OVERLAY_ACTIVE_SCALE,
  loadedScaleLevels: Object.freeze([HOJIN_SHIJO_OVERLAY_ACTIVE_SCALE] as const),
  eagerLoadSubEarth: false as const,
  defaultProjection: HOJIN_SHIJO_OVERLAY_DEFAULT_PROJECTION,
  basemapMode: HOJIN_SHIJO_OVERLAY_BASEMAP_MODE,
  b2Compatible: true as const,
  b2BackedOnly: true as const,
  r2Used: false as const,
  durableObjectsUsed: false as const,
  fullTextBytesHeld: 0 as const,
  piiExcluded: true as const,
  externalApisUsed: false as const,
  externalHosts: Object.freeze([] as const),
  proposalOnly: true as const,
  grantsAuthority: false as const,
  dataEqualsAuthority: false as const,
});

export type HojinShijoRgba = readonly [number, number, number, number];

export interface HojinOverlayPoint {
  readonly pointId: string;
  readonly entityId: string;
  readonly duplicateIndex: number;
  readonly domain: 'hojin-chishiki';
  readonly entityKind: 'issuer' | 'nonprofit' | 'exchange';
  readonly source: string;
  readonly name: string;
  readonly country: string;
  readonly city: string | null;
  readonly lat: number;
  readonly lon: number;
  readonly position: readonly [number, number];
  readonly coordPrecision: 'exact' | 'city' | 'country-centroid' | 'exchange-hq';
  readonly licenseDisposition: 'admitted' | 'rejected';
  readonly license: string;
  readonly mic: string | null;
  readonly listedCount: number | null;
  readonly epistemicStatus: 'observed';
  readonly sourceSha256: string;
}

export interface HojinOverlayArc {
  readonly arcId: string;
  readonly domain: 'hojin-chishiki';
  readonly fromCountry: string;
  readonly toCountry: string;
  readonly fromCoord: readonly [number, number];
  readonly toCoord: readonly [number, number];
  readonly count: number;
  readonly relKind: 'direct-parent' | 'ultimate-parent';
  readonly epistemicStatus: 'observed';
  readonly sourceSha256: string;
}

export interface HojinOverlayCountryAgg {
  readonly country: string;
  readonly lat: number;
  readonly lon: number;
  readonly issuers: number;
  readonly nonprofits: number;
}

export interface ShijoOverlayVenue {
  readonly venueId: string;
  readonly mic: string;
  readonly domain: 'shijo-chishiki';
  readonly name: string;
  readonly countryIso2: string;
  readonly city: string;
  readonly lat: number;
  readonly lon: number;
  readonly position: readonly [number, number];
  readonly kind: string;
  readonly coordSource: string;
  readonly entityCount: number;
  readonly eventCount: number;
  readonly epistemicStatus: 'observed';
  readonly sourceSha256: string;
}

export interface ShijoOverlayCountry {
  readonly iso2: string;
  readonly iso3: string;
  readonly domain: 'shijo-chishiki';
  readonly name: string;
  readonly lat: number;
  readonly lon: number;
  readonly position: readonly [number, number];
  readonly coordSource: string;
  readonly issuerCount: number;
  readonly epistemicStatus: 'observed';
  readonly sourceSha256: string;
}

export interface ShijoOverlayArc {
  readonly arcId: string;
  readonly domain: 'shijo-chishiki';
  readonly fromVenue: string;
  readonly toVenue: string;
  readonly relKind: string;
  readonly count: number;
  readonly fromCoord: readonly [number, number];
  readonly toCoord: readonly [number, number];
  readonly epistemicStatus: 'observed';
  readonly sourceSha256: string;
}

export interface HojinShijoMaterializedDatasets {
  readonly hojin?: {
    readonly points: readonly HojinOverlayPoint[];
    readonly arcs: readonly HojinOverlayArc[];
    readonly countryAggregates: readonly HojinOverlayCountryAgg[];
  };
  readonly shijo?: {
    readonly venues: readonly ShijoOverlayVenue[];
    readonly countries: readonly ShijoOverlayCountry[];
    readonly unmeasuredRecords: readonly ShijoUnmeasuredRecord[];
    readonly arcs: readonly ShijoOverlayArc[];
  };
}

export interface HojinShijoDeckLayerDescriptor {
  readonly id:
    | 'hojin-l0-ownership-arcs'
    | 'hojin-l0-entity-points'
    | 'shijo-l0-country-clusters'
    | 'shijo-l0-market-arcs'
    | 'shijo-l0-market-venues';
  readonly domain: 'hojin-chishiki' | 'shijo-chishiki';
  readonly layerType: 'ArcLayer' | 'ScatterplotLayer';
  readonly deckView: '_GlobeView' | 'MapView';
  readonly theme: YataverseTheme;
  readonly pickable: boolean;
  readonly data: readonly unknown[];
  readonly props: Readonly<Record<string, unknown>>;
}

export interface HojinShijoOverlayResult {
  readonly schemaVersion: typeof HOJIN_SHIJO_OVERLAY_SCHEMA_VERSION;
  readonly active: boolean;
  readonly activeScale: string;
  readonly requiredScale: typeof HOJIN_SHIJO_OVERLAY_ACTIVE_SCALE;
  readonly loadedScaleLevels: readonly string[];
  readonly eagerLoadSubEarth: false;
  readonly dataSourceMode: 'bundled-verified-compact' | 'ipfs-verified' | 'none';
  readonly showHojin: boolean;
  readonly showShijo: boolean;
  readonly projectionMode: EarthMapProjectionMode;
  readonly deckView: '_GlobeView' | 'MapView';
  readonly basemapMode: typeof HOJIN_SHIJO_OVERLAY_BASEMAP_MODE;
  readonly basemapIpfsPaths: readonly string[];
  readonly theme: YataverseTheme;
  readonly layers: readonly HojinShijoDeckLayerDescriptor[];
  readonly computedHojinPoints: number;
  readonly computedHojinArcs: number;
  readonly computedShijoVenues: number;
  readonly computedShijoCountries: number;
  readonly computedShijoArcs: number;
  readonly hojinPoints: readonly HojinOverlayPoint[];
  readonly hojinArcs: readonly HojinOverlayArc[];
  readonly shijoVenues: readonly ShijoOverlayVenue[];
  readonly shijoCountries: readonly ShijoOverlayCountry[];
  readonly shijoArcs: readonly ShijoOverlayArc[];
  readonly shijoUnmeasured: readonly ShijoUnmeasuredRecord[];
  readonly guardrails: typeof HOJIN_SHIJO_OVERLAY_GUARDRAILS;
}

export interface BuildHojinShijoGlobeOverlayInput {
  readonly activeScale: string;
  readonly showHojin: boolean;
  readonly showShijo: boolean;
  readonly projectionMode?: EarthMapProjectionMode;
  readonly theme?: YataverseTheme;
  readonly selectedId?: string | null;
  readonly getDatasets?: () => HojinShijoMaterializedDatasets;
  readonly dataSourceMode?: 'bundled-verified-compact' | 'ipfs-verified';
}

export interface HojinShijoObjectViewCard {
  readonly domain: 'hojin-chishiki' | 'shijo-chishiki';
  readonly rid: string;
  readonly objectType: string;
  readonly title: string;
  readonly subtitle: string;
  readonly lat: number;
  readonly lon: number;
  readonly epistemicStatus: 'observed';
  readonly sourceSha256: string;
  readonly exportDigestSha256: string;
  readonly b2OntologyCid: string;
  readonly catalogHeadSeq1Cid: string;
  readonly catalogHeadSeq2Status: string;
  readonly license: string;
  readonly piiExcluded: true;
  readonly fullTextBytesHeld: 0;
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
  readonly accentHex: string;
}

export interface HojinShijoWhatIfResult {
  readonly domain: 'hojin-chishiki' | 'shijo-chishiki';
  readonly filterCountryIso2: string | null;
  readonly filterVenueId: string | null;
  readonly matchedEntityCount: number;
  readonly matchedVenueCount: number;
  readonly incidentArcsCount: number;
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
}

const IPFS_PATH_RE = /^\/ipfs\/bafkrei[a-z2-7]{52}$/;
const BASEMAP_IPFS_PATHS = Object.freeze(YATAVERSE_BASEMAP_MANIFEST.layers.map((l) => l.yataversePath));

let cachedHojin: NonNullable<HojinShijoMaterializedDatasets['hojin']> | null = null;
let cachedShijo: NonNullable<HojinShijoMaterializedDatasets['shijo']> | null = null;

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

export function unifiedScaleToHojinShijoScaleLevel(
  scale: UnifiedScaleId | CosmicScaleId,
): string {
  if (scale === 'earth') return HOJIN_SHIJO_OVERLAY_ACTIVE_SCALE;
  if (scale === 'tokyo-city') return 'L-1';
  if (scale === 'tokyo-district') return 'L-2';
  if (scale === 'tokyo-street') return 'L-3';
  if (scale === 'earth-moon') return 'L1-earth-moon';
  if (scale === 'solar-system') return 'L2-solar-system';
  if (scale === 'milky-way') return 'L3-milky-way';
  if (scale === 'cosmos') return 'L4-cosmos';
  return String(scale);
}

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

function applyOverlayParamToken(raw: string | null, flags: { showHojin: boolean; showShijo: boolean }): void {
  if (!raw) return;
  const parts = raw.toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
  for (const part of parts) {
    if (part === 'all' || part === 'hojin-shijo') {
      flags.showHojin = true;
      flags.showShijo = true;
    } else if (part === 'hojin' || part === 'hojin-chishiki') {
      flags.showHojin = true;
    } else if (part === 'shijo' || part === 'shijo-chishiki') {
      flags.showShijo = true;
    }
  }
}

export function parseHojinShijoOverlayParams(
  searchOrUrl = '',
  hash = '',
): { readonly showHojin: boolean; readonly showShijo: boolean } {
  const flags = { showHojin: false, showShijo: false };
  const fromSearch = new URLSearchParams(extractQueryString(searchOrUrl)).get('overlay');
  applyOverlayParamToken(fromSearch, flags);
  if (hash) {
    const qIdx = hash.indexOf('?');
    if (qIdx >= 0) {
      const fromHash = new URLSearchParams(hash.slice(qIdx + 1)).get('overlay');
      applyOverlayParamToken(fromHash, flags);
    }
  }
  return flags;
}

export function resolveSameOriginOverlayUrl(ipfsPath: string, baseUrl = ''): string {
  if (typeof ipfsPath !== 'string' || !IPFS_PATH_RE.test(ipfsPath)) {
    throw new Error('hojin-shijo-url-rejected: path must match /ipfs/bafkrei...');
  }
  const trimmedBase = baseUrl.trim();
  if (!trimmedBase) return ipfsPath;

  let parsed: URL;
  try {
    parsed = new URL(trimmedBase);
  } catch {
    throw new Error('hojin-shijo-url-rejected: invalid baseUrl');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('hojin-shijo-url-rejected: baseUrl must use https');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('hojin-shijo-url-rejected: baseUrl must not include credentials, query, or hash');
  }
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrLoopbackHost(host)) {
    throw new Error('hojin-shijo-url-rejected: private or loopback baseUrl forbidden');
  }
  if (host !== 'yataverse.com' && !host.endsWith('.yataverse.com')) {
    throw new Error('hojin-shijo-url-rejected: external overlay host forbidden (' + host + ')');
  }
  return parsed.origin + ipfsPath;
}

function getBundledHojin(): NonNullable<HojinShijoMaterializedDatasets['hojin']> {
  if (cachedHojin) return cachedHojin;
  const seen = new Map<string, number>();
  const points: HojinOverlayPoint[] = [];

  const appendEntity = (
    row: readonly [string, string, string, string, string | null, number, number, 'exact' | 'city' | 'country-centroid'],
    entityKind: 'issuer' | 'nonprofit',
  ) => {
    const [entityId, source, name, country, city, lat, lon, coordPrecision] = row;
    const dupIndex = (seen.get(entityId) ?? 0) + 1;
    seen.set(entityId, dupIndex);
    const pointId = dupIndex === 1 ? entityId : `${entityId}#${dupIndex}`;
    const license = source === 'sec-edgar'
      ? 'public-domain'
      : source === 'esma-firds'
        ? 'EU-Reuse-2011/833-EU'
        : source === 'twse-openapi'
          ? 'OGDL-Taiwan-1.0'
          : source === 'ca-cra'
            ? 'OGL-Canada-2.0'
            : 'CC-BY-3.0-AU';
    points.push(Object.freeze({
      pointId,
      entityId,
      duplicateIndex: dupIndex,
      domain: 'hojin-chishiki' as const,
      entityKind,
      source,
      name,
      country,
      city,
      lat,
      lon,
      position: Object.freeze([lon, lat] as const),
      coordPrecision,
      licenseDisposition: 'admitted' as const,
      license,
      mic: null,
      listedCount: null,
      epistemicStatus: 'observed' as const,
      sourceSha256: HOJIN_SOURCE_METADATA.sourceSha256,
    }));
  };

  for (const row of HOJIN_ISSUER_TUPLES) appendEntity(row, 'issuer');
  for (const row of HOJIN_NONPROFIT_TUPLES) appendEntity(row, 'nonprofit');
  for (const row of HOJIN_EXCHANGE_TUPLES) {
    const [exchangeId, mic, name, country, city, lat, lon, licenseDisposition, license, listedCount] = row;
    const entityId = `exchange:${exchangeId}`;
    const dupIndex = (seen.get(entityId) ?? 0) + 1;
    seen.set(entityId, dupIndex);
    const pointId = dupIndex === 1 ? entityId : `${entityId}#${dupIndex}`;
    points.push(Object.freeze({
      pointId,
      entityId,
      duplicateIndex: dupIndex,
      domain: 'hojin-chishiki' as const,
      entityKind: 'exchange' as const,
      source: 'exchange-registry',
      name,
      country,
      city,
      lat,
      lon,
      position: Object.freeze([lon, lat] as const),
      coordPrecision: 'exchange-hq' as const,
      licenseDisposition,
      license,
      mic,
      listedCount,
      epistemicStatus: 'observed' as const,
      sourceSha256: HOJIN_SOURCE_METADATA.sourceSha256,
    }));
  }

  const arcs: HojinOverlayArc[] = HOJIN_ARC_TUPLES.map(([arcId, fromCountry, toCountry, fromLon, fromLat, toLon, toLat, count, relKind]) =>
    Object.freeze({
      arcId,
      domain: 'hojin-chishiki' as const,
      fromCountry,
      toCountry,
      fromCoord: Object.freeze([fromLon, fromLat] as const),
      toCoord: Object.freeze([toLon, toLat] as const),
      count,
      relKind,
      epistemicStatus: 'observed' as const,
      sourceSha256: HOJIN_SOURCE_METADATA.sourceSha256,
    }),
  );

  const countryAggregates: HojinOverlayCountryAgg[] = HOJIN_COUNTRY_AGG_TUPLES.map(([country, lat, lon, issuers, nonprofits]) =>
    Object.freeze({ country, lat, lon, issuers, nonprofits }),
  );

  cachedHojin = Object.freeze({
    points: Object.freeze(points),
    arcs: Object.freeze(arcs),
    countryAggregates: Object.freeze(countryAggregates),
  });
  return cachedHojin;
}

function getBundledShijo(): NonNullable<HojinShijoMaterializedDatasets['shijo']> {
  if (cachedShijo) return cachedShijo;
  const venues: ShijoOverlayVenue[] = SHIJO_VENUE_TUPLES.map(([venueId, mic, name, countryIso2, city, lat, lon, kind, coordSource, entityCount, eventCount]) =>
    Object.freeze({
      venueId,
      mic,
      domain: 'shijo-chishiki' as const,
      name,
      countryIso2,
      city,
      lat,
      lon,
      position: Object.freeze([lon, lat] as const),
      kind,
      coordSource,
      entityCount,
      eventCount,
      epistemicStatus: 'observed' as const,
      sourceSha256: SHIJO_SOURCE_METADATA.sourceSha256,
    }),
  );
  const countries: ShijoOverlayCountry[] = SHIJO_COUNTRY_TUPLES.map(([iso2, iso3, name, lat, lon, coordSource, issuerCount]) =>
    Object.freeze({
      iso2,
      iso3,
      domain: 'shijo-chishiki' as const,
      name,
      lat,
      lon,
      position: Object.freeze([lon, lat] as const),
      coordSource,
      issuerCount,
      epistemicStatus: 'observed' as const,
      sourceSha256: SHIJO_SOURCE_METADATA.sourceSha256,
    }),
  );
  const arcs: ShijoOverlayArc[] = SHIJO_ARC_TUPLES.map(([arcId, fromVenue, toVenue, relKind, count, fromLon, fromLat, toLon, toLat]) =>
    Object.freeze({
      arcId,
      domain: 'shijo-chishiki' as const,
      fromVenue,
      toVenue,
      relKind,
      count,
      fromCoord: Object.freeze([fromLon, fromLat] as const),
      toCoord: Object.freeze([toLon, toLat] as const),
      epistemicStatus: 'observed' as const,
      sourceSha256: SHIJO_SOURCE_METADATA.sourceSha256,
    }),
  );
  cachedShijo = Object.freeze({
    venues: Object.freeze(venues),
    countries: Object.freeze(countries),
    unmeasuredRecords: SHIJO_UNMEASURED_RECORDS,
    arcs: Object.freeze(arcs),
  });
  return cachedShijo;
}

export function buildHojinShijoGlobeOverlay(
  input: BuildHojinShijoGlobeOverlayInput,
): HojinShijoOverlayResult {
  const projectionMode: EarthMapProjectionMode = input.projectionMode ?? DEFAULT_EARTH_MAP_PROJECTION;
  const deckView: '_GlobeView' | 'MapView' = projectionMode === 'globe' ? '_GlobeView' : 'MapView';
  const theme: YataverseTheme = input.theme ?? 'paper';

  // Strict Cosmic-Scale Lazy LOD & toggle short-circuit: ZERO reads/compute off L0 or when both off.
  if (input.activeScale !== HOJIN_SHIJO_OVERLAY_ACTIVE_SCALE || (!input.showHojin && !input.showShijo)) {
    return Object.freeze({
      schemaVersion: HOJIN_SHIJO_OVERLAY_SCHEMA_VERSION,
      active: false,
      activeScale: input.activeScale,
      requiredScale: HOJIN_SHIJO_OVERLAY_ACTIVE_SCALE,
      loadedScaleLevels: Object.freeze([] as const),
      eagerLoadSubEarth: false as const,
      dataSourceMode: 'none' as const,
      showHojin: input.showHojin,
      showShijo: input.showShijo,
      projectionMode,
      deckView,
      basemapMode: HOJIN_SHIJO_OVERLAY_BASEMAP_MODE,
      basemapIpfsPaths: BASEMAP_IPFS_PATHS,
      theme,
      layers: Object.freeze([] as const),
      computedHojinPoints: 0,
      computedHojinArcs: 0,
      computedShijoVenues: 0,
      computedShijoCountries: 0,
      computedShijoArcs: 0,
      hojinPoints: Object.freeze([] as const),
      hojinArcs: Object.freeze([] as const),
      shijoVenues: Object.freeze([] as const),
      shijoCountries: Object.freeze([] as const),
      shijoArcs: Object.freeze([] as const),
      shijoUnmeasured: Object.freeze([] as const),
      guardrails: HOJIN_SHIJO_OVERLAY_GUARDRAILS,
    });
  }

  const injected = input.getDatasets ? input.getDatasets() : undefined;
  const hojin = input.showHojin ? (injected?.hojin ?? getBundledHojin()) : null;
  const shijo = input.showShijo ? (injected?.shijo ?? getBundledShijo()) : null;

  const isNight = theme === 'night';
  const palette = isNight ? JEWEL_PALETTE_NIGHT : JEWEL_PALETTE_PAPER;
  const lineBg: HojinShijoRgba = isNight ? [11, 14, 22, 225] : [247, 245, 240, 235];
  const mutedRgba: HojinShijoRgba = isNight ? [148, 163, 184, 170] : [87, 83, 78, 165];
  const cobaltRgba: HojinShijoRgba = [palette.cobalt.rgb[0], palette.cobalt.rgb[1], palette.cobalt.rgb[2], 220];
  const tealRgba: HojinShijoRgba = [palette.teal.rgb[0], palette.teal.rgb[1], palette.teal.rgb[2], 220];
  const vermilionRgba: HojinShijoRgba = [palette.vermilion.rgb[0], palette.vermilion.rgb[1], palette.vermilion.rgb[2], 240];
  const ochreRgba: HojinShijoRgba = [palette.ochre.rgb[0], palette.ochre.rgb[1], palette.ochre.rgb[2], 220];
  const ochreFillRgba: HojinShijoRgba = [palette.ochre.rgb[0], palette.ochre.rgb[1], palette.ochre.rgb[2], isNight ? 48 : 34];

  const layers: HojinShijoDeckLayerDescriptor[] = [];

  if (hojin) {
    layers.push(Object.freeze({
      id: 'hojin-l0-ownership-arcs' as const,
      domain: 'hojin-chishiki' as const,
      layerType: 'ArcLayer' as const,
      deckView,
      theme,
      pickable: false,
      data: hojin.arcs,
      props: Object.freeze({
        greatCircle: projectionMode === 'globe',
        numSegments: 32,
        getHeight: projectionMode === 'globe' ? 0.18 : 0.25,
        widthUnits: 'pixels',
        getSourcePosition: (a: HojinOverlayArc) => a.fromCoord,
        getTargetPosition: (a: HojinOverlayArc) => a.toCoord,
        getWidth: (a: HojinOverlayArc) => Math.max(1.1, Math.min(3.5, 0.9 + Math.log2(a.count + 1) * 0.55)),
        getSourceColor: (a: HojinOverlayArc) => (a.relKind === 'direct-parent' ? cobaltRgba : mutedRgba),
        getTargetColor: (a: HojinOverlayArc) => (a.relKind === 'direct-parent' ? tealRgba : mutedRgba),
      }),
    }));
    layers.push(Object.freeze({
      id: 'hojin-l0-entity-points' as const,
      domain: 'hojin-chishiki' as const,
      layerType: 'ScatterplotLayer' as const,
      deckView,
      theme,
      pickable: true,
      data: hojin.points,
      props: Object.freeze({
        radiusUnits: 'pixels',
        filled: true,
        stroked: true,
        lineWidthUnits: 'pixels',
        getPosition: (p: HojinOverlayPoint) => p.position,
        getRadius: (p: HojinOverlayPoint) => {
          if (input.selectedId === p.pointId) return 8;
          if (p.entityKind === 'exchange') return p.licenseDisposition === 'admitted' ? 6.2 : 4.5;
          return p.coordPrecision === 'exact' ? 3.2 : 2.6;
        },
        getLineWidth: (p: HojinOverlayPoint) => (p.entityKind === 'exchange' ? 1.5 : 0.7),
        getFillColor: (p: HojinOverlayPoint) => {
          if (p.entityKind === 'exchange') {
            return p.licenseDisposition === 'admitted' ? vermilionRgba : mutedRgba;
          }
          if (p.entityKind === 'nonprofit') return tealRgba;
          return cobaltRgba;
        },
        getLineColor: lineBg,
      }),
    }));
  }

  if (shijo) {
    layers.push(Object.freeze({
      id: 'shijo-l0-country-clusters' as const,
      domain: 'shijo-chishiki' as const,
      layerType: 'ScatterplotLayer' as const,
      deckView,
      theme,
      pickable: true,
      data: shijo.countries,
      props: Object.freeze({
        radiusUnits: 'pixels',
        filled: true,
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: 1.1,
        getPosition: (c: ShijoOverlayCountry) => c.position,
        getRadius: (c: ShijoOverlayCountry) => Math.max(5.5, Math.min(18, 4.5 + Math.sqrt(Math.max(1, c.issuerCount)) * 0.14)),
        getFillColor: ochreFillRgba,
        getLineColor: ochreRgba,
      }),
    }));
    layers.push(Object.freeze({
      id: 'shijo-l0-market-arcs' as const,
      domain: 'shijo-chishiki' as const,
      layerType: 'ArcLayer' as const,
      deckView,
      theme,
      pickable: false,
      data: shijo.arcs,
      props: Object.freeze({
        greatCircle: projectionMode === 'globe',
        numSegments: 36,
        getHeight: projectionMode === 'globe' ? 0.24 : 0.3,
        widthUnits: 'pixels',
        getSourcePosition: (a: ShijoOverlayArc) => a.fromCoord,
        getTargetPosition: (a: ShijoOverlayArc) => a.toCoord,
        getWidth: (a: ShijoOverlayArc) => Math.max(1.6, Math.min(4.0, 1.2 + Math.log10(a.count + 1) * 0.65)),
        getSourceColor: vermilionRgba,
        getTargetColor: ochreRgba,
      }),
    }));
    layers.push(Object.freeze({
      id: 'shijo-l0-market-venues' as const,
      domain: 'shijo-chishiki' as const,
      layerType: 'ScatterplotLayer' as const,
      deckView,
      theme,
      pickable: true,
      data: shijo.venues,
      props: Object.freeze({
        radiusUnits: 'pixels',
        filled: true,
        stroked: true,
        lineWidthUnits: 'pixels',
        getPosition: (v: ShijoOverlayVenue) => v.position,
        getRadius: (v: ShijoOverlayVenue) => {
          if (input.selectedId === v.venueId) return 10;
          return Math.max(5.5, Math.min(11, 5 + Math.log10(v.entityCount + 1) * 1.25));
        },
        getLineWidth: 1.6,
        getFillColor: (v: ShijoOverlayVenue) => {
          if (v.kind === 'equity-exchange') return vermilionRgba;
          if (v.kind === 'central-bank-or-regulator') return ochreRgba;
          if (v.kind === 'crypto-venue') return tealRgba;
          return cobaltRgba;
        },
        getLineColor: lineBg,
      }),
    }));
  }

  return Object.freeze({
    schemaVersion: HOJIN_SHIJO_OVERLAY_SCHEMA_VERSION,
    active: true,
    activeScale: HOJIN_SHIJO_OVERLAY_ACTIVE_SCALE,
    requiredScale: HOJIN_SHIJO_OVERLAY_ACTIVE_SCALE,
    loadedScaleLevels: Object.freeze([HOJIN_SHIJO_OVERLAY_ACTIVE_SCALE] as const),
    eagerLoadSubEarth: false as const,
    dataSourceMode: input.dataSourceMode ?? 'bundled-verified-compact',
    showHojin: input.showHojin,
    showShijo: input.showShijo,
    projectionMode,
    deckView,
    basemapMode: HOJIN_SHIJO_OVERLAY_BASEMAP_MODE,
    basemapIpfsPaths: BASEMAP_IPFS_PATHS,
    theme,
    layers: Object.freeze(layers),
    computedHojinPoints: hojin ? hojin.points.length : 0,
    computedHojinArcs: hojin ? hojin.arcs.length : 0,
    computedShijoVenues: shijo ? shijo.venues.length : 0,
    computedShijoCountries: shijo ? shijo.countries.length : 0,
    computedShijoArcs: shijo ? shijo.arcs.length : 0,
    hojinPoints: hojin ? hojin.points : Object.freeze([] as const),
    hojinArcs: hojin ? hojin.arcs : Object.freeze([] as const),
    shijoVenues: shijo ? shijo.venues : Object.freeze([] as const),
    shijoCountries: shijo ? shijo.countries : Object.freeze([] as const),
    shijoArcs: shijo ? shijo.arcs : Object.freeze([] as const),
    shijoUnmeasured: shijo ? shijo.unmeasuredRecords : Object.freeze([] as const),
    guardrails: HOJIN_SHIJO_OVERLAY_GUARDRAILS,
  });
}

export function buildHojinShijoObjectViewCard(
  target:
    | { readonly kind: 'hojin-point'; readonly data: HojinOverlayPoint }
    | { readonly kind: 'shijo-venue'; readonly data: ShijoOverlayVenue }
    | { readonly kind: 'shijo-country'; readonly data: ShijoOverlayCountry },
  theme: YataverseTheme = 'paper',
): HojinShijoObjectViewCard {
  const palette = theme === 'night' ? JEWEL_PALETTE_NIGHT : JEWEL_PALETTE_PAPER;
  if (target.kind === 'hojin-point') {
    const p = target.data;
    return Object.freeze({
      domain: 'hojin-chishiki' as const,
      rid: `ri.ontology.yataverse.hojin.${p.pointId}`,
      objectType: `hojin-chishiki · ${p.entityKind}`,
      title: p.name,
      subtitle: `${p.country}${p.city ? ' · ' + p.city : ''} · ${p.source}`,
      lat: p.lat,
      lon: p.lon,
      epistemicStatus: 'observed' as const,
      sourceSha256: HOJIN_SOURCE_METADATA.sourceSha256,
      exportDigestSha256: HOJIN_SOURCE_METADATA.exportDigestSha256,
      b2OntologyCid: HOJIN_SOURCE_METADATA.b2OntologyCid,
      catalogHeadSeq1Cid: HOJIN_SOURCE_METADATA.catalogHeadSeq1.headCid,
      catalogHeadSeq2Status: HOJIN_SOURCE_METADATA.catalogHeadSeq2Status,
      license: `${p.license} (${p.licenseDisposition})`,
      piiExcluded: true as const,
      fullTextBytesHeld: 0 as const,
      proposalOnly: true as const,
      grantsAuthority: false as const,
      dataEqualsAuthority: false as const,
      accentHex: p.entityKind === 'exchange' ? palette.vermilion.hex : p.entityKind === 'nonprofit' ? palette.teal.hex : palette.cobalt.hex,
    });
  }
  if (target.kind === 'shijo-venue') {
    const v = target.data;
    return Object.freeze({
      domain: 'shijo-chishiki' as const,
      rid: `ri.ontology.yataverse.shijo.venue.${v.venueId}`,
      objectType: `shijo-chishiki · ${v.kind}`,
      title: `${v.name} (${v.mic})`,
      subtitle: `${v.countryIso2} · ${v.city} · ${v.entityCount.toLocaleString('en-US')} entities`,
      lat: v.lat,
      lon: v.lon,
      epistemicStatus: 'observed' as const,
      sourceSha256: SHIJO_SOURCE_METADATA.sourceSha256,
      exportDigestSha256: SHIJO_SOURCE_METADATA.exportDigestSha256,
      b2OntologyCid: SHIJO_SOURCE_METADATA.b2OntologyCid,
      catalogHeadSeq1Cid: SHIJO_SOURCE_METADATA.catalogHeadSeq1.headCid,
      catalogHeadSeq2Status: SHIJO_SOURCE_METADATA.catalogHeadSeq2Status,
      license: SHIJO_SOURCE_METADATA.license,
      piiExcluded: true as const,
      fullTextBytesHeld: 0 as const,
      proposalOnly: true as const,
      grantsAuthority: false as const,
      dataEqualsAuthority: false as const,
      accentHex: palette.vermilion.hex,
    });
  }
  const c = target.data;
  return Object.freeze({
    domain: 'shijo-chishiki' as const,
    rid: `ri.ontology.yataverse.shijo.country.${c.iso2}`,
    objectType: 'shijo-chishiki · country-issuer-cluster',
    title: `${c.name} (${c.iso2})`,
    subtitle: `${c.issuerCount.toLocaleString('en-US')} issuers · ${c.coordSource}`,
    lat: c.lat,
    lon: c.lon,
    epistemicStatus: 'observed' as const,
    sourceSha256: SHIJO_SOURCE_METADATA.sourceSha256,
    exportDigestSha256: SHIJO_SOURCE_METADATA.exportDigestSha256,
    b2OntologyCid: SHIJO_SOURCE_METADATA.b2OntologyCid,
    catalogHeadSeq1Cid: SHIJO_SOURCE_METADATA.catalogHeadSeq1.headCid,
    catalogHeadSeq2Status: SHIJO_SOURCE_METADATA.catalogHeadSeq2Status,
    license: SHIJO_SOURCE_METADATA.license,
    piiExcluded: true as const,
    fullTextBytesHeld: 0 as const,
    proposalOnly: true as const,
    grantsAuthority: false as const,
    dataEqualsAuthority: false as const,
    accentHex: palette.ochre.hex,
  });
}

export function evaluateHojinShijoWhatIf(opts: {
  readonly domain: 'hojin-chishiki' | 'shijo-chishiki';
  readonly countryIso2?: string;
  readonly venueId?: string;
  readonly datasets?: HojinShijoMaterializedDatasets;
}): HojinShijoWhatIfResult {
  const country = opts.countryIso2?.trim().toUpperCase() || null;
  const venueId = opts.venueId?.trim().toUpperCase() || null;
  if (opts.domain === 'hojin-chishiki') {
    const hojin = opts.datasets?.hojin ?? getBundledHojin();
    const matchedPts = country ? hojin.points.filter((p) => p.country.toUpperCase() === country) : hojin.points;
    const matchedArcs = country
      ? hojin.arcs.filter((a) => a.fromCountry.toUpperCase() === country || a.toCountry.toUpperCase() === country)
      : hojin.arcs;
    return Object.freeze({
      domain: 'hojin-chishiki' as const,
      filterCountryIso2: country,
      filterVenueId: null,
      matchedEntityCount: matchedPts.length,
      matchedVenueCount: matchedPts.filter((p) => p.entityKind === 'exchange').length,
      incidentArcsCount: matchedArcs.length,
      proposalOnly: true as const,
      grantsAuthority: false as const,
      dataEqualsAuthority: false as const,
    });
  }
  const shijo = opts.datasets?.shijo ?? getBundledShijo();
  const matchedVenues = shijo.venues.filter((v) => {
    if (venueId && v.venueId.toUpperCase() !== venueId) return false;
    if (country && v.countryIso2.toUpperCase() !== country) return false;
    return true;
  });
  const venueSet = new Set(matchedVenues.map((v) => v.venueId));
  const matchedArcs = shijo.arcs.filter((a) => venueSet.has(a.fromVenue) || venueSet.has(a.toVenue));
  return Object.freeze({
    domain: 'shijo-chishiki' as const,
    filterCountryIso2: country,
    filterVenueId: venueId,
    matchedEntityCount: matchedVenues.reduce((sum, v) => sum + v.entityCount, 0),
    matchedVenueCount: matchedVenues.length,
    incidentArcsCount: matchedArcs.length,
    proposalOnly: true as const,
    grantsAuthority: false as const,
    dataEqualsAuthority: false as const,
  });
}
