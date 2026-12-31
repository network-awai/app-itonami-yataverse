// AWAI-5052: Pure deterministic L0-earth-surface (ITRF-WGS84) 3D GlobeView projection
// and additive overlay registry for hojin-chishiki (1,568 pts / 53 arcs) and
// shijo-chishiki (23 venues / 31 countries / 8 arcs).
//
// Follows senzai-l0-globe-projection.mts (#576) and keshiki-l0-globe-projection.mts (#580).
// Node 22/24/26 strip-types compatible (no enum, no namespace, no parameter properties).
import { createHash } from 'node:crypto';
import { YATAVERSE_BASEMAP_MANIFEST } from '../geo-basemap/basemap-manifest.mts';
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
  type HojinArcTuple,
  type HojinCountryAggTuple,
  type HojinEntityTuple,
  type HojinExchangeTuple,
  type ShijoArcTuple,
  type ShijoCountryTuple,
  type ShijoUnmeasuredRecord,
  type ShijoVenueTuple,
} from './hojin-shijo-l0-dataset.generated.mts';

export const HOJIN_SHIJO_L0_PROJECTION_SCHEMA = 'awai.hojin-shijo.l0-globe-projection.v1' as const;
export const HOJIN_SHIJO_L0_SCALE_LEVEL = 'L0-earth-surface' as const;
export const HOJIN_SHIJO_L0_DEFAULT_PROJECTION = 'globe-3d' as const;
export const HOJIN_SHIJO_L0_DEFAULT_DECK_VIEW = '_GlobeView' as const;
export const HOJIN_SHIJO_L0_FRAME_ID = 'ITRF-WGS84' as const;
export const HOJIN_SHIJO_L0_BASEMAP_MODE = 'yataverse-ipfs-self-hosted' as const;

export const HOJIN_SHIJO_L0_GUARDRAILS = Object.freeze({
  scaleLevel: HOJIN_SHIJO_L0_SCALE_LEVEL,
  loadedScaleLevels: Object.freeze([HOJIN_SHIJO_L0_SCALE_LEVEL] as const),
  eagerLoadSubEarth: false as const,
  defaultProjection: HOJIN_SHIJO_L0_DEFAULT_PROJECTION,
  defaultDeckView: HOJIN_SHIJO_L0_DEFAULT_DECK_VIEW,
  frameId: HOJIN_SHIJO_L0_FRAME_ID,
  basemapMode: HOJIN_SHIJO_L0_BASEMAP_MODE,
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

export type HojinShijoGuardrails = typeof HOJIN_SHIJO_L0_GUARDRAILS;

export interface HojinShijoOverlayRegistryEntry {
  readonly domain: 'hojin-chishiki' | 'shijo-chishiki';
  readonly catalogDomainId: 'corporate' | 'shijo-chishiki';
  readonly scaleLevel: typeof HOJIN_SHIJO_L0_SCALE_LEVEL;
  readonly defaultDeckView: typeof HOJIN_SHIJO_L0_DEFAULT_DECK_VIEW;
  readonly sourceRepo: string;
  readonly sourceCommit: string;
  readonly sourcePrCommit: string;
  readonly sourcePr: string;
  readonly sourcePath: string;
  readonly sourceSha256: string;
  readonly sourceBytes: number;
  readonly exportDigestSha256: string;
  readonly epistemicStatus: 'observed';
  readonly b2OntologyCid: string;
  readonly b2V1RootCid: string | null;
  readonly b2ShardsCount: number;
  readonly catalogHeadSeq1: {
    readonly schema: string;
    readonly sequence: 1;
    readonly headCid: string;
    readonly carPackCid: string;
    readonly archiveSha256: string;
    readonly prevHeadCid: null;
  };
  readonly catalogHeadSeq2Status: string;
  readonly counts: Readonly<Record<string, number>>;
  readonly license: string;
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly fullTextBytesHeld: 0;
  readonly b2BackedOnly: true;
  readonly r2Used: false;
}

export const HOJIN_SHIJO_L0_OVERLAY_REGISTRY: readonly HojinShijoOverlayRegistryEntry[] = Object.freeze([
  Object.freeze({
    domain: 'hojin-chishiki' as const,
    catalogDomainId: 'corporate' as const,
    scaleLevel: HOJIN_SHIJO_L0_SCALE_LEVEL,
    defaultDeckView: HOJIN_SHIJO_L0_DEFAULT_DECK_VIEW,
    sourceRepo: HOJIN_SOURCE_METADATA.sourceRepo,
    sourceCommit: HOJIN_SOURCE_METADATA.sourceCommit,
    sourcePrCommit: HOJIN_SOURCE_METADATA.sourcePrCommit,
    sourcePr: HOJIN_SOURCE_METADATA.sourcePr,
    sourcePath: HOJIN_SOURCE_METADATA.sourcePath,
    sourceSha256: HOJIN_SOURCE_METADATA.sourceSha256,
    sourceBytes: HOJIN_SOURCE_METADATA.sourceBytes,
    exportDigestSha256: HOJIN_SOURCE_METADATA.exportDigestSha256,
    epistemicStatus: 'observed' as const,
    b2OntologyCid: HOJIN_SOURCE_METADATA.b2OntologyCid,
    b2V1RootCid: null,
    b2ShardsCount: HOJIN_SOURCE_METADATA.b2ShardsCount,
    catalogHeadSeq1: Object.freeze({ ...HOJIN_SOURCE_METADATA.catalogHeadSeq1 }),
    catalogHeadSeq2Status: HOJIN_SOURCE_METADATA.catalogHeadSeq2Status,
    counts: Object.freeze({
      totalPoints: 1568,
      issuers: 1000,
      nonprofits: 550,
      exchanges: 18,
      exchangesAdmitted: 5,
      exchangesRejected: 13,
      uniqueEntityIds: 1556,
      duplicateSourceRows: 12,
      arcsCount: 53,
      countriesRepresented: 43,
      geojsonFeatureCount: 1621,
    }),
    license: HOJIN_SOURCE_METADATA.license,
    commercialOk: true as const,
    licenseVerified: true as const,
    piiExcluded: true as const,
    fullTextBytesHeld: 0 as const,
    b2BackedOnly: true as const,
    r2Used: false as const,
  }),
  Object.freeze({
    domain: 'shijo-chishiki' as const,
    catalogDomainId: 'shijo-chishiki' as const,
    scaleLevel: HOJIN_SHIJO_L0_SCALE_LEVEL,
    defaultDeckView: HOJIN_SHIJO_L0_DEFAULT_DECK_VIEW,
    sourceRepo: SHIJO_SOURCE_METADATA.sourceRepo,
    sourceCommit: SHIJO_SOURCE_METADATA.sourceCommit,
    sourcePrCommit: SHIJO_SOURCE_METADATA.sourcePrCommit,
    sourcePr: SHIJO_SOURCE_METADATA.sourcePr,
    sourcePath: SHIJO_SOURCE_METADATA.sourcePath,
    sourceSha256: SHIJO_SOURCE_METADATA.sourceSha256,
    sourceBytes: SHIJO_SOURCE_METADATA.sourceBytes,
    exportDigestSha256: SHIJO_SOURCE_METADATA.exportDigestSha256,
    epistemicStatus: 'observed' as const,
    b2OntologyCid: SHIJO_SOURCE_METADATA.b2OntologyCid,
    b2V1RootCid: SHIJO_SOURCE_METADATA.b2V1RootCid,
    b2ShardsCount: SHIJO_SOURCE_METADATA.b2ShardsCount,
    catalogHeadSeq1: Object.freeze({ ...SHIJO_SOURCE_METADATA.catalogHeadSeq1 }),
    catalogHeadSeq2Status: SHIJO_SOURCE_METADATA.catalogHeadSeq2Status,
    counts: Object.freeze({
      venuesCount: 23,
      countriesMapped: 31,
      countriesUnmeasured: 1,
      arcsCount: 8,
      geojsonFeatureCount: 62,
      totalVenueEntities: 26911,
    }),
    license: SHIJO_SOURCE_METADATA.license,
    commercialOk: true as const,
    licenseVerified: true as const,
    piiExcluded: true as const,
    fullTextBytesHeld: 0 as const,
    b2BackedOnly: true as const,
    r2Used: false as const,
  }),
]);

export function getHojinShijoRegistryEntry(
  domain: 'hojin-chishiki' | 'shijo-chishiki',
): HojinShijoOverlayRegistryEntry {
  const entry = HOJIN_SHIJO_L0_OVERLAY_REGISTRY.find((r) => r.domain === domain);
  if (!entry) throw new Error(`hojin-shijo-registry-missing: unknown domain ${domain}`);
  return entry;
}

export interface HojinRawDatasetInput {
  readonly issuers: readonly HojinEntityTuple[];
  readonly nonprofits: readonly HojinEntityTuple[];
  readonly exchanges: readonly HojinExchangeTuple[];
  readonly countryAggregates: readonly HojinCountryAggTuple[];
  readonly arcs: readonly HojinArcTuple[];
}

export interface ShijoRawDatasetInput {
  readonly venues: readonly ShijoVenueTuple[];
  readonly countryAggregates: readonly ShijoCountryTuple[];
  readonly unmeasuredRecords: readonly ShijoUnmeasuredRecord[];
  readonly arcs: readonly ShijoArcTuple[];
}

export interface HojinProjectedPoint {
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
  readonly scaleLevel: typeof HOJIN_SHIJO_L0_SCALE_LEVEL;
}

export interface HojinProjectedArc {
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

export interface HojinProjectedCountryAggregate {
  readonly country: string;
  readonly lat: number;
  readonly lon: number;
  readonly issuers: number;
  readonly nonprofits: number;
}

export interface ShijoProjectedVenue {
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
  readonly scaleLevel: typeof HOJIN_SHIJO_L0_SCALE_LEVEL;
}

export interface ShijoProjectedCountry {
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
  readonly scaleLevel: typeof HOJIN_SHIJO_L0_SCALE_LEVEL;
}

export interface ShijoProjectedArc {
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

export interface GeoJsonFeature {
  readonly type: 'Feature';
  readonly id: string;
  readonly geometry:
    | { readonly type: 'Point'; readonly coordinates: readonly [number, number] }
    | { readonly type: 'LineString'; readonly coordinates: readonly [readonly [number, number], readonly [number, number]] };
  readonly properties: Readonly<Record<string, unknown>>;
}

export interface GeoJsonFeatureCollection {
  readonly type: 'FeatureCollection';
  readonly features: readonly GeoJsonFeature[];
}

export interface HojinChishikiL0Projection {
  readonly schemaVersion: typeof HOJIN_SHIJO_L0_PROJECTION_SCHEMA;
  readonly domain: 'hojin-chishiki';
  readonly catalogDomainId: 'corporate';
  readonly scaleLevel: typeof HOJIN_SHIJO_L0_SCALE_LEVEL;
  readonly loadedScaleLevels: readonly [typeof HOJIN_SHIJO_L0_SCALE_LEVEL];
  readonly defaultProjection: typeof HOJIN_SHIJO_L0_DEFAULT_PROJECTION;
  readonly defaultDeckView: typeof HOJIN_SHIJO_L0_DEFAULT_DECK_VIEW;
  readonly frameId: typeof HOJIN_SHIJO_L0_FRAME_ID;
  readonly basemapMode: typeof HOJIN_SHIJO_L0_BASEMAP_MODE;
  readonly provenance: HojinShijoOverlayRegistryEntry;
  readonly inputsDigest: string;
  readonly projectionDigest: string;
  readonly points: readonly HojinProjectedPoint[];
  readonly arcs: readonly HojinProjectedArc[];
  readonly countryAggregates: readonly HojinProjectedCountryAggregate[];
  readonly geojson: GeoJsonFeatureCollection;
  readonly summary: {
    readonly totalPoints: number;
    readonly issuers: number;
    readonly nonprofits: number;
    readonly exchanges: number;
    readonly exchangesAdmitted: number;
    readonly exchangesRejected: number;
    readonly uniqueEntityIds: number;
    readonly duplicateSourceRows: number;
    readonly arcsCount: number;
    readonly countriesRepresented: number;
    readonly geojsonFeatureCount: number;
    readonly byPrecision: {
      readonly exact: number;
      readonly city: number;
      readonly 'country-centroid': number;
      readonly exchangeHq: number;
    };
  };
  readonly guardrails: HojinShijoGuardrails;
}

export interface ShijoChishikiL0Projection {
  readonly schemaVersion: typeof HOJIN_SHIJO_L0_PROJECTION_SCHEMA;
  readonly domain: 'shijo-chishiki';
  readonly catalogDomainId: 'shijo-chishiki';
  readonly scaleLevel: typeof HOJIN_SHIJO_L0_SCALE_LEVEL;
  readonly loadedScaleLevels: readonly [typeof HOJIN_SHIJO_L0_SCALE_LEVEL];
  readonly defaultProjection: typeof HOJIN_SHIJO_L0_DEFAULT_PROJECTION;
  readonly defaultDeckView: typeof HOJIN_SHIJO_L0_DEFAULT_DECK_VIEW;
  readonly frameId: typeof HOJIN_SHIJO_L0_FRAME_ID;
  readonly basemapMode: typeof HOJIN_SHIJO_L0_BASEMAP_MODE;
  readonly provenance: HojinShijoOverlayRegistryEntry;
  readonly inputsDigest: string;
  readonly projectionDigest: string;
  readonly venues: readonly ShijoProjectedVenue[];
  readonly countries: readonly ShijoProjectedCountry[];
  readonly unmeasuredRecords: readonly ShijoUnmeasuredRecord[];
  readonly arcs: readonly ShijoProjectedArc[];
  readonly geojson: GeoJsonFeatureCollection;
  readonly summary: {
    readonly venuesCount: number;
    readonly countriesMapped: number;
    readonly countriesUnmeasured: number;
    readonly arcsCount: number;
    readonly geojsonFeatureCount: number;
    readonly totalVenueEntities: number;
  };
  readonly guardrails: HojinShijoGuardrails;
}

export interface HojinShijoL0CombinedProjection {
  readonly schemaVersion: typeof HOJIN_SHIJO_L0_PROJECTION_SCHEMA;
  readonly scaleLevel: typeof HOJIN_SHIJO_L0_SCALE_LEVEL;
  readonly loadedScaleLevels: readonly [typeof HOJIN_SHIJO_L0_SCALE_LEVEL];
  readonly defaultProjection: typeof HOJIN_SHIJO_L0_DEFAULT_PROJECTION;
  readonly defaultDeckView: typeof HOJIN_SHIJO_L0_DEFAULT_DECK_VIEW;
  readonly frameId: typeof HOJIN_SHIJO_L0_FRAME_ID;
  readonly basemapMode: typeof HOJIN_SHIJO_L0_BASEMAP_MODE;
  readonly basemapLayers: readonly {
    readonly id: string;
    readonly cid: string;
    readonly yataversePath: string;
    readonly gzipBytes: number;
    readonly upstreamSha256: string;
  }[];
  readonly registry: readonly HojinShijoOverlayRegistryEntry[];
  readonly hojin: HojinChishikiL0Projection;
  readonly shijo: ShijoChishikiL0Projection;
  readonly projectionDigest: string;
  readonly guardrails: HojinShijoGuardrails;
}

export interface ValidationIssue {
  readonly code: string;
  readonly path: string;
  readonly message: string;
}

export interface ValidationResult {
  readonly ok: boolean;
  readonly issues: readonly ValidationIssue[];
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const SSN_RE = /\b\d{3}-\d{2}-\d{4}\b/;
const PRIVKEY_RE = /BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY/;
const EXTERNAL_URL_RE = /https?:\/\//i;

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonicalize);
  const rec = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(rec).sort()) {
    const v = rec[key];
    if (v !== undefined) sorted[key] = canonicalize(v);
  }
  return sorted;
}

export function canonicalJsonStringify(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

export function sha256Prefixed(data: string | Uint8Array): string {
  return 'sha256:' + sha256Hex(data);
}

export function assertHojinShijoL0ScaleLevel(scaleLevel: unknown): typeof HOJIN_SHIJO_L0_SCALE_LEVEL {
  if (scaleLevel !== HOJIN_SHIJO_L0_SCALE_LEVEL) {
    throw new Error(
      `hojin-shijo-l0-scale-rejected: only "${HOJIN_SHIJO_L0_SCALE_LEVEL}" is allowed, got ${JSON.stringify(scaleLevel)}`,
    );
  }
  return HOJIN_SHIJO_L0_SCALE_LEVEL;
}

function isValidLat(lat: unknown): lat is number {
  return typeof lat === 'number' && Number.isFinite(lat) && lat >= -90 && lat <= 90;
}

function isValidLon(lon: unknown): lon is number {
  return typeof lon === 'number' && Number.isFinite(lon) && lon >= -180 && lon <= 180;
}

function assertTextSafe(value: unknown, path: string): string {
  if (typeof value !== 'string') {
    throw new Error(`hojin-shijo-invalid-string: ${path} must be a string`);
  }
  if (EMAIL_RE.test(value) || SSN_RE.test(value) || PRIVKEY_RE.test(value)) {
    throw new Error(`hojin-shijo-pii-detected: ${path} contains forbidden PII or key material`);
  }
  if (EXTERNAL_URL_RE.test(value)) {
    throw new Error(`hojin-shijo-external-url-forbidden: ${path} contains an external URL`);
  }
  return value;
}

function assertNullableTextSafe(value: unknown, path: string): string | null {
  if (value === null) return null;
  return assertTextSafe(value, path);
}

export function materializeHojinDatasetFromTuples(): HojinRawDatasetInput {
  return {
    issuers: HOJIN_ISSUER_TUPLES,
    nonprofits: HOJIN_NONPROFIT_TUPLES,
    exchanges: HOJIN_EXCHANGE_TUPLES,
    countryAggregates: HOJIN_COUNTRY_AGG_TUPLES,
    arcs: HOJIN_ARC_TUPLES,
  };
}

export function materializeShijoDatasetFromTuples(): ShijoRawDatasetInput {
  return {
    venues: SHIJO_VENUE_TUPLES,
    countryAggregates: SHIJO_COUNTRY_TUPLES,
    unmeasuredRecords: SHIJO_UNMEASURED_RECORDS,
    arcs: SHIJO_ARC_TUPLES,
  };
}

export function projectHojinChishikiL0Globe(opts: {
  readonly scaleLevel: unknown;
  readonly dataset?: HojinRawDatasetInput;
}): HojinChishikiL0Projection {
  assertHojinShijoL0ScaleLevel(opts.scaleLevel);
  const dataset = opts.dataset ?? materializeHojinDatasetFromTuples();
  const provenance = getHojinShijoRegistryEntry('hojin-chishiki');
  const inputsDigest = sha256Prefixed(canonicalJsonStringify(dataset));

  const seenEntityCounts = new Map<string, number>();
  const points: HojinProjectedPoint[] = [];
  let exact = 0;
  let city = 0;
  let countryCentroid = 0;
  let exchangeHq = 0;
  let exchangesAdmitted = 0;
  let exchangesRejected = 0;

  const pushEntity = (tuple: HojinEntityTuple, kind: 'issuer' | 'nonprofit', idx: number) => {
    const p = `${kind}s[${idx}]`;
    const [entityId, source, name, country, cityName, lat, lon, coordPrecision] = tuple;
    assertTextSafe(entityId, `${p}.id`);
    assertTextSafe(source, `${p}.source`);
    assertTextSafe(name, `${p}.name`);
    assertTextSafe(country, `${p}.country`);
    assertNullableTextSafe(cityName, `${p}.city`);
    if (!isValidLat(lat) || !isValidLon(lon)) {
      throw new Error(`hojin-shijo-invalid-coord: ${p} (${lat}, ${lon}) out of bounds`);
    }
    if (coordPrecision === 'exact') exact += 1;
    else if (coordPrecision === 'city') city += 1;
    else if (coordPrecision === 'country-centroid') countryCentroid += 1;
    else throw new Error(`hojin-shijo-invalid-precision: ${p}.${String(coordPrecision)}`);

    const prevCount = seenEntityCounts.get(entityId) ?? 0;
    const dupIndex = prevCount + 1;
    seenEntityCounts.set(entityId, dupIndex);
    const pointId = dupIndex === 1 ? entityId : `${entityId}#${dupIndex}`;

    points.push(Object.freeze({
      pointId,
      entityId,
      duplicateIndex: dupIndex,
      domain: 'hojin-chishiki' as const,
      entityKind: kind,
      source,
      name,
      country,
      city: cityName,
      lat,
      lon,
      position: Object.freeze([lon, lat] as const),
      coordPrecision,
      licenseDisposition: 'admitted' as const,
      license: source === 'sec-edgar'
        ? 'public-domain'
        : source === 'esma-firds'
          ? 'EU-Reuse-2011/833-EU'
          : source === 'twse-openapi'
            ? 'OGDL-Taiwan-1.0'
            : source === 'ca-cra'
              ? 'OGL-Canada-2.0'
              : 'CC-BY-3.0-AU',
      mic: null,
      listedCount: null,
      epistemicStatus: 'observed' as const,
      sourceSha256: provenance.sourceSha256,
      scaleLevel: HOJIN_SHIJO_L0_SCALE_LEVEL,
    }));
  };

  for (let i = 0; i < dataset.issuers.length; i += 1) {
    pushEntity(dataset.issuers[i]!, 'issuer', i);
  }
  for (let i = 0; i < dataset.nonprofits.length; i += 1) {
    pushEntity(dataset.nonprofits[i]!, 'nonprofit', i);
  }
  for (let i = 0; i < dataset.exchanges.length; i += 1) {
    const [exchangeId, mic, name, country, cityName, lat, lon, licenseDisposition, license, listedCount] = dataset.exchanges[i]!;
    const p = `exchanges[${i}]`;
    assertTextSafe(exchangeId, `${p}.exchangeId`);
    assertTextSafe(mic, `${p}.mic`);
    assertTextSafe(name, `${p}.name`);
    assertTextSafe(country, `${p}.country`);
    assertTextSafe(cityName, `${p}.city`);
    assertTextSafe(license, `${p}.license`);
    if (!isValidLat(lat) || !isValidLon(lon)) {
      throw new Error(`hojin-shijo-invalid-coord: ${p} (${lat}, ${lon}) out of bounds`);
    }
    if (licenseDisposition === 'admitted') exchangesAdmitted += 1;
    else if (licenseDisposition === 'rejected') exchangesRejected += 1;
    else throw new Error(`hojin-shijo-invalid-disposition: ${p}.${String(licenseDisposition)}`);

    const entityId = `exchange:${exchangeId}`;
    const prevCount = seenEntityCounts.get(entityId) ?? 0;
    const dupIndex = prevCount + 1;
    seenEntityCounts.set(entityId, dupIndex);
    const pointId = dupIndex === 1 ? entityId : `${entityId}#${dupIndex}`;
    exchangeHq += 1;

    points.push(Object.freeze({
      pointId,
      entityId,
      duplicateIndex: dupIndex,
      domain: 'hojin-chishiki' as const,
      entityKind: 'exchange' as const,
      source: 'exchange-registry',
      name,
      country,
      city: cityName,
      lat,
      lon,
      position: Object.freeze([lon, lat] as const),
      coordPrecision: 'exchange-hq' as const,
      licenseDisposition,
      license,
      mic,
      listedCount,
      epistemicStatus: 'observed' as const,
      sourceSha256: provenance.sourceSha256,
      scaleLevel: HOJIN_SHIJO_L0_SCALE_LEVEL,
    }));
  }

  const countryAggregates: HojinProjectedCountryAggregate[] = dataset.countryAggregates.map((row, idx) => {
    const [country, lat, lon, issuers, nonprofits] = row;
    assertTextSafe(country, `countryAggregates[${idx}].country`);
    if (!isValidLat(lat) || !isValidLon(lon)) {
      throw new Error(`hojin-shijo-invalid-coord: countryAggregates[${idx}] (${lat}, ${lon}) out of bounds`);
    }
    return Object.freeze({ country, lat, lon, issuers, nonprofits });
  });

  const arcs: HojinProjectedArc[] = dataset.arcs.map((row, idx) => {
    const [arcId, fromCountry, toCountry, fromLon, fromLat, toLon, toLat, count, relKind] = row;
    const p = `arcs[${idx}]`;
    assertTextSafe(arcId, `${p}.arcId`);
    assertTextSafe(fromCountry, `${p}.fromCountry`);
    assertTextSafe(toCountry, `${p}.toCountry`);
    if (!isValidLon(fromLon) || !isValidLat(fromLat) || !isValidLon(toLon) || !isValidLat(toLat)) {
      throw new Error(`hojin-shijo-invalid-arc-coord: ${p} out of bounds`);
    }
    if (typeof count !== 'number' || !Number.isInteger(count) || count <= 0) {
      throw new Error(`hojin-shijo-invalid-arc-count: ${p}`);
    }
    return Object.freeze({
      arcId,
      domain: 'hojin-chishiki' as const,
      fromCountry,
      toCountry,
      fromCoord: Object.freeze([fromLon, fromLat] as const),
      toCoord: Object.freeze([toLon, toLat] as const),
      count,
      relKind,
      epistemicStatus: 'observed' as const,
      sourceSha256: provenance.sourceSha256,
    });
  });

  const features: GeoJsonFeature[] = [];
  for (const pt of points) {
    features.push(Object.freeze({
      type: 'Feature' as const,
      id: pt.pointId,
      geometry: Object.freeze({ type: 'Point' as const, coordinates: pt.position }),
      properties: Object.freeze({
        domain: pt.domain,
        entityId: pt.entityId,
        entityKind: pt.entityKind,
        source: pt.source,
        name: pt.name,
        country: pt.country,
        city: pt.city,
        coordPrecision: pt.coordPrecision,
        licenseDisposition: pt.licenseDisposition,
        mic: pt.mic,
        listedCount: pt.listedCount,
        epistemicStatus: pt.epistemicStatus,
        sourceSha256: pt.sourceSha256,
      }),
    }));
  }
  for (const arc of arcs) {
    features.push(Object.freeze({
      type: 'Feature' as const,
      id: arc.arcId,
      geometry: Object.freeze({ type: 'LineString' as const, coordinates: Object.freeze([arc.fromCoord, arc.toCoord] as const) }),
      properties: Object.freeze({
        domain: arc.domain,
        entityKind: 'cross-border-arc',
        fromCountry: arc.fromCountry,
        toCountry: arc.toCountry,
        count: arc.count,
        relKind: arc.relKind,
        epistemicStatus: arc.epistemicStatus,
        sourceSha256: arc.sourceSha256,
      }),
    }));
  }

  const uniqueEntityIds = seenEntityCounts.size;
  const duplicateSourceRows = points.length - uniqueEntityIds;
  const summary = Object.freeze({
    totalPoints: points.length,
    issuers: dataset.issuers.length,
    nonprofits: dataset.nonprofits.length,
    exchanges: dataset.exchanges.length,
    exchangesAdmitted,
    exchangesRejected,
    uniqueEntityIds,
    duplicateSourceRows,
    arcsCount: arcs.length,
    countriesRepresented: countryAggregates.length,
    geojsonFeatureCount: features.length,
    byPrecision: Object.freeze({
      exact,
      city,
      'country-centroid': countryCentroid,
      exchangeHq,
    }),
  });

  const projectionDigest = sha256Prefixed(canonicalJsonStringify({
    schema: HOJIN_SHIJO_L0_PROJECTION_SCHEMA,
    domain: 'hojin-chishiki',
    inputsDigest,
    summary,
    sourceSha256: provenance.sourceSha256,
  }));

  return Object.freeze({
    schemaVersion: HOJIN_SHIJO_L0_PROJECTION_SCHEMA,
    domain: 'hojin-chishiki' as const,
    catalogDomainId: 'corporate' as const,
    scaleLevel: HOJIN_SHIJO_L0_SCALE_LEVEL,
    loadedScaleLevels: Object.freeze([HOJIN_SHIJO_L0_SCALE_LEVEL] as const),
    defaultProjection: HOJIN_SHIJO_L0_DEFAULT_PROJECTION,
    defaultDeckView: HOJIN_SHIJO_L0_DEFAULT_DECK_VIEW,
    frameId: HOJIN_SHIJO_L0_FRAME_ID,
    basemapMode: HOJIN_SHIJO_L0_BASEMAP_MODE,
    provenance,
    inputsDigest,
    projectionDigest,
    points: Object.freeze(points),
    arcs: Object.freeze(arcs),
    countryAggregates: Object.freeze(countryAggregates),
    geojson: Object.freeze({ type: 'FeatureCollection' as const, features: Object.freeze(features) }),
    summary,
    guardrails: HOJIN_SHIJO_L0_GUARDRAILS,
  });
}

export function projectShijoChishikiL0Globe(opts: {
  readonly scaleLevel: unknown;
  readonly dataset?: ShijoRawDatasetInput;
}): ShijoChishikiL0Projection {
  assertHojinShijoL0ScaleLevel(opts.scaleLevel);
  const dataset = opts.dataset ?? materializeShijoDatasetFromTuples();
  const provenance = getHojinShijoRegistryEntry('shijo-chishiki');
  const inputsDigest = sha256Prefixed(canonicalJsonStringify(dataset));

  const venueIds = new Set<string>();
  const venues: ShijoProjectedVenue[] = dataset.venues.map((row, idx) => {
    const [venueId, mic, name, countryIso2, cityName, lat, lon, kind, coordSource, entityCount, eventCount] = row;
    const p = `venues[${idx}]`;
    assertTextSafe(venueId, `${p}.venueId`);
    assertTextSafe(mic, `${p}.mic`);
    assertTextSafe(name, `${p}.name`);
    assertTextSafe(countryIso2, `${p}.countryIso2`);
    assertTextSafe(cityName, `${p}.city`);
    assertTextSafe(kind, `${p}.kind`);
    assertTextSafe(coordSource, `${p}.coordSource`);
    if (venueIds.has(venueId)) {
      throw new Error(`hojin-shijo-duplicate-venue: ${venueId}`);
    }
    venueIds.add(venueId);
    if (!isValidLat(lat) || !isValidLon(lon)) {
      throw new Error(`hojin-shijo-invalid-coord: ${p} (${lat}, ${lon}) out of bounds`);
    }
    return Object.freeze({
      venueId,
      mic,
      domain: 'shijo-chishiki' as const,
      name,
      countryIso2,
      city: cityName,
      lat,
      lon,
      position: Object.freeze([lon, lat] as const),
      kind,
      coordSource,
      entityCount,
      eventCount,
      epistemicStatus: 'observed' as const,
      sourceSha256: provenance.sourceSha256,
      scaleLevel: HOJIN_SHIJO_L0_SCALE_LEVEL,
    });
  });

  const countries: ShijoProjectedCountry[] = dataset.countryAggregates.map((row, idx) => {
    const [iso2, iso3, name, lat, lon, coordSource, issuerCount] = row;
    const p = `countryAggregates[${idx}]`;
    assertTextSafe(iso2, `${p}.iso2`);
    assertTextSafe(iso3, `${p}.iso3`);
    assertTextSafe(name, `${p}.name`);
    assertTextSafe(coordSource, `${p}.coordSource`);
    if (!isValidLat(lat) || !isValidLon(lon)) {
      throw new Error(`hojin-shijo-invalid-coord: ${p} (${lat}, ${lon}) out of bounds`);
    }
    return Object.freeze({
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
      sourceSha256: provenance.sourceSha256,
      scaleLevel: HOJIN_SHIJO_L0_SCALE_LEVEL,
    });
  });

  const unmeasuredRecords: ShijoUnmeasuredRecord[] = dataset.unmeasuredRecords.map((u, idx) => {
    assertTextSafe(u.entityKind, `unmeasuredRecords[${idx}].entityKind`);
    assertTextSafe(u.id, `unmeasuredRecords[${idx}].id`);
    assertTextSafe(u.reason, `unmeasuredRecords[${idx}].reason`);
    return Object.freeze({ entityKind: u.entityKind, id: u.id, reason: u.reason });
  });

  const arcs: ShijoProjectedArc[] = dataset.arcs.map((row, idx) => {
    const [arcId, fromVenue, toVenue, relKind, count, fromLon, fromLat, toLon, toLat] = row;
    const p = `arcs[${idx}]`;
    assertTextSafe(arcId, `${p}.arcId`);
    assertTextSafe(fromVenue, `${p}.fromVenue`);
    assertTextSafe(toVenue, `${p}.toVenue`);
    assertTextSafe(relKind, `${p}.relKind`);
    if (!venueIds.has(fromVenue) || !venueIds.has(toVenue)) {
      throw new Error(`hojin-shijo-dangling-venue-arc: ${p} (${fromVenue} -> ${toVenue})`);
    }
    if (!isValidLon(fromLon) || !isValidLat(fromLat) || !isValidLon(toLon) || !isValidLat(toLat)) {
      throw new Error(`hojin-shijo-invalid-arc-coord: ${p} out of bounds`);
    }
    if (typeof count !== 'number' || !Number.isInteger(count) || count <= 0) {
      throw new Error(`hojin-shijo-invalid-arc-count: ${p}`);
    }
    return Object.freeze({
      arcId,
      domain: 'shijo-chishiki' as const,
      fromVenue,
      toVenue,
      relKind,
      count,
      fromCoord: Object.freeze([fromLon, fromLat] as const),
      toCoord: Object.freeze([toLon, toLat] as const),
      epistemicStatus: 'observed' as const,
      sourceSha256: provenance.sourceSha256,
    });
  });

  const features: GeoJsonFeature[] = [];
  for (const v of venues) {
    features.push(Object.freeze({
      type: 'Feature' as const,
      id: `venue:${v.venueId}`,
      geometry: Object.freeze({ type: 'Point' as const, coordinates: v.position }),
      properties: Object.freeze({
        domain: v.domain,
        entityKind: 'market-venue',
        venueId: v.venueId,
        mic: v.mic,
        name: v.name,
        kind: v.kind,
        countryIso2: v.countryIso2,
        entityCount: v.entityCount,
        eventCount: v.eventCount,
        epistemicStatus: v.epistemicStatus,
        sourceSha256: v.sourceSha256,
      }),
    }));
  }
  for (const c of countries) {
    features.push(Object.freeze({
      type: 'Feature' as const,
      id: `country:${c.iso2}`,
      geometry: Object.freeze({ type: 'Point' as const, coordinates: c.position }),
      properties: Object.freeze({
        domain: c.domain,
        entityKind: 'country-issuer-cluster',
        iso2: c.iso2,
        iso3: c.iso3,
        name: c.name,
        issuerCount: c.issuerCount,
        epistemicStatus: c.epistemicStatus,
        sourceSha256: c.sourceSha256,
      }),
    }));
  }
  for (const a of arcs) {
    features.push(Object.freeze({
      type: 'Feature' as const,
      id: `arc:${a.arcId}`,
      geometry: Object.freeze({ type: 'LineString' as const, coordinates: Object.freeze([a.fromCoord, a.toCoord] as const) }),
      properties: Object.freeze({
        domain: a.domain,
        entityKind: 'market-flow-arc',
        fromVenue: a.fromVenue,
        toVenue: a.toVenue,
        relKind: a.relKind,
        count: a.count,
        epistemicStatus: a.epistemicStatus,
        sourceSha256: a.sourceSha256,
      }),
    }));
  }

  const totalVenueEntities = venues.reduce((sum, v) => sum + v.entityCount, 0);
  const summary = Object.freeze({
    venuesCount: venues.length,
    countriesMapped: countries.length,
    countriesUnmeasured: unmeasuredRecords.length,
    arcsCount: arcs.length,
    geojsonFeatureCount: features.length,
    totalVenueEntities,
  });

  const projectionDigest = sha256Prefixed(canonicalJsonStringify({
    schema: HOJIN_SHIJO_L0_PROJECTION_SCHEMA,
    domain: 'shijo-chishiki',
    inputsDigest,
    summary,
    sourceSha256: provenance.sourceSha256,
  }));

  return Object.freeze({
    schemaVersion: HOJIN_SHIJO_L0_PROJECTION_SCHEMA,
    domain: 'shijo-chishiki' as const,
    catalogDomainId: 'shijo-chishiki' as const,
    scaleLevel: HOJIN_SHIJO_L0_SCALE_LEVEL,
    loadedScaleLevels: Object.freeze([HOJIN_SHIJO_L0_SCALE_LEVEL] as const),
    defaultProjection: HOJIN_SHIJO_L0_DEFAULT_PROJECTION,
    defaultDeckView: HOJIN_SHIJO_L0_DEFAULT_DECK_VIEW,
    frameId: HOJIN_SHIJO_L0_FRAME_ID,
    basemapMode: HOJIN_SHIJO_L0_BASEMAP_MODE,
    provenance,
    inputsDigest,
    projectionDigest,
    venues: Object.freeze(venues),
    countries: Object.freeze(countries),
    unmeasuredRecords: Object.freeze(unmeasuredRecords),
    arcs: Object.freeze(arcs),
    geojson: Object.freeze({ type: 'FeatureCollection' as const, features: Object.freeze(features) }),
    summary,
    guardrails: HOJIN_SHIJO_L0_GUARDRAILS,
  });
}

export function projectHojinShijoL0Globe(opts: {
  readonly scaleLevel: unknown;
}): HojinShijoL0CombinedProjection {
  assertHojinShijoL0ScaleLevel(opts.scaleLevel);
  const hojin = projectHojinChishikiL0Globe({ scaleLevel: HOJIN_SHIJO_L0_SCALE_LEVEL });
  const shijo = projectShijoChishikiL0Globe({ scaleLevel: HOJIN_SHIJO_L0_SCALE_LEVEL });
  const basemapLayers = Object.freeze(
    YATAVERSE_BASEMAP_MANIFEST.layers.map((layer) => Object.freeze({
      id: layer.id,
      cid: layer.cid,
      yataversePath: layer.yataversePath,
      gzipBytes: layer.gzipBytes,
      upstreamSha256: layer.upstreamSha256,
    })),
  );
  const projectionDigest = sha256Prefixed(canonicalJsonStringify({
    schema: HOJIN_SHIJO_L0_PROJECTION_SCHEMA,
    hojinDigest: hojin.projectionDigest,
    shijoDigest: shijo.projectionDigest,
  }));
  return Object.freeze({
    schemaVersion: HOJIN_SHIJO_L0_PROJECTION_SCHEMA,
    scaleLevel: HOJIN_SHIJO_L0_SCALE_LEVEL,
    loadedScaleLevels: Object.freeze([HOJIN_SHIJO_L0_SCALE_LEVEL] as const),
    defaultProjection: HOJIN_SHIJO_L0_DEFAULT_PROJECTION,
    defaultDeckView: HOJIN_SHIJO_L0_DEFAULT_DECK_VIEW,
    frameId: HOJIN_SHIJO_L0_FRAME_ID,
    basemapMode: HOJIN_SHIJO_L0_BASEMAP_MODE,
    basemapLayers,
    registry: HOJIN_SHIJO_L0_OVERLAY_REGISTRY,
    hojin,
    shijo,
    projectionDigest,
    guardrails: HOJIN_SHIJO_L0_GUARDRAILS,
  });
}

export function validateHojinShijoL0GlobeProjection(
  proj: HojinShijoL0CombinedProjection,
): ValidationResult {
  const issues: ValidationIssue[] = [];
  const push = (code: string, path: string, message: string) => {
    issues.push({ code, path, message });
  };

  if (proj.scaleLevel !== HOJIN_SHIJO_L0_SCALE_LEVEL) {
    push('scale-rejected', 'scaleLevel', `expected ${HOJIN_SHIJO_L0_SCALE_LEVEL}`);
  }
  if (proj.loadedScaleLevels.length !== 1 || proj.loadedScaleLevels[0] !== HOJIN_SHIJO_L0_SCALE_LEVEL) {
    push('loaded-scales-invalid', 'loadedScaleLevels', 'must contain only L0-earth-surface');
  }
  if (proj.guardrails.r2Used !== false || proj.guardrails.b2BackedOnly !== true || proj.guardrails.piiExcluded !== true || proj.guardrails.fullTextBytesHeld !== 0) {
    push('guardrail-violation', 'guardrails', 'storage/privacy invariants violated');
  }
  if (proj.guardrails.externalHosts.length !== 0 || proj.guardrails.externalApisUsed !== false) {
    push('external-host-violation', 'guardrails', 'external hosts/APIs must be empty/false');
  }
  if (proj.guardrails.proposalOnly !== true || proj.guardrails.grantsAuthority !== false || proj.guardrails.dataEqualsAuthority !== false) {
    push('authority-violation', 'guardrails', 'Data != Authority invariants violated');
  }
  if (proj.hojin.points.length !== 1568) {
    push('hojin-count-mismatch', 'hojin.points', `expected 1568, got ${proj.hojin.points.length}`);
  }
  if (proj.hojin.arcs.length !== 53) {
    push('hojin-arcs-mismatch', 'hojin.arcs', `expected 53, got ${proj.hojin.arcs.length}`);
  }
  if (proj.hojin.countryAggregates.length !== 43) {
    push('hojin-countries-mismatch', 'hojin.countryAggregates', `expected 43, got ${proj.hojin.countryAggregates.length}`);
  }
  if (proj.shijo.venues.length !== 23) {
    push('shijo-venues-mismatch', 'shijo.venues', `expected 23, got ${proj.shijo.venues.length}`);
  }
  if (proj.shijo.countries.length !== 31) {
    push('shijo-countries-mismatch', 'shijo.countries', `expected 31, got ${proj.shijo.countries.length}`);
  }
  if (proj.shijo.arcs.length !== 8) {
    push('shijo-arcs-mismatch', 'shijo.arcs', `expected 8, got ${proj.shijo.arcs.length}`);
  }
  if (proj.shijo.geojson.features.length !== 62) {
    push('shijo-geojson-mismatch', 'shijo.geojson.features', `expected 62, got ${proj.shijo.geojson.features.length}`);
  }

  const seenHojinPointIds = new Set<string>();
  for (let i = 0; i < proj.hojin.points.length; i += 1) {
    const pt = proj.hojin.points[i]!;
    if (!isValidLat(pt.lat) || !isValidLon(pt.lon)) {
      push('invalid-coord', `hojin.points[${i}]`, `out of bounds (${pt.lat}, ${pt.lon})`);
    }
    if (seenHojinPointIds.has(pt.pointId)) {
      push('duplicate-point-id', `hojin.points[${i}]`, `duplicate pointId ${pt.pointId}`);
    }
    seenHojinPointIds.add(pt.pointId);
    if (EMAIL_RE.test(pt.name) || SSN_RE.test(pt.name) || PRIVKEY_RE.test(pt.name)) {
      push('pii-detected', `hojin.points[${i}].name`, 'PII pattern found');
    }
  }
  for (let i = 0; i < proj.hojin.arcs.length; i += 1) {
    const arc = proj.hojin.arcs[i]!;
    if (!isValidLon(arc.fromCoord[0]) || !isValidLat(arc.fromCoord[1]) || !isValidLon(arc.toCoord[0]) || !isValidLat(arc.toCoord[1])) {
      push('invalid-arc-coord', `hojin.arcs[${i}]`, 'arc endpoint out of bounds');
    }
  }
  const shijoVenueIds = new Set<string>();
  for (let i = 0; i < proj.shijo.venues.length; i += 1) {
    const v = proj.shijo.venues[i]!;
    shijoVenueIds.add(v.venueId);
    if (!isValidLat(v.lat) || !isValidLon(v.lon)) {
      push('invalid-coord', `shijo.venues[${i}]`, `out of bounds (${v.lat}, ${v.lon})`);
    }
    if (EMAIL_RE.test(v.name) || SSN_RE.test(v.name) || PRIVKEY_RE.test(v.name)) {
      push('pii-detected', `shijo.venues[${i}].name`, 'PII pattern found');
    }
  }
  for (let i = 0; i < proj.shijo.countries.length; i += 1) {
    const c = proj.shijo.countries[i]!;
    if (!isValidLat(c.lat) || !isValidLon(c.lon)) {
      push('invalid-coord', `shijo.countries[${i}]`, `out of bounds (${c.lat}, ${c.lon})`);
    }
  }
  for (let i = 0; i < proj.shijo.arcs.length; i += 1) {
    const a = proj.shijo.arcs[i]!;
    if (!shijoVenueIds.has(a.fromVenue) || !shijoVenueIds.has(a.toVenue)) {
      push('dangling-arc', `shijo.arcs[${i}]`, `unknown venue endpoint ${a.fromVenue} -> ${a.toVenue}`);
    }
    if (!isValidLon(a.fromCoord[0]) || !isValidLat(a.fromCoord[1]) || !isValidLon(a.toCoord[0]) || !isValidLat(a.toCoord[1])) {
      push('invalid-arc-coord', `shijo.arcs[${i}]`, 'arc endpoint out of bounds');
    }
  }

  return Object.freeze({ ok: issues.length === 0, issues: Object.freeze(issues) });
}
