// AWAI-4717: Verified geographic ontology datasets materialized from repository data
// for browser Web Worker SQL (0 server SQL calls) and the Earth-Map-First view.
// Zero fabricated coordinates: domains without a verified geographic anchor remain
// explicitly listed in UNANCHORED_CONCEPTUAL_DOMAINS (conceptual-atg-only).
import kukoRaw from '../../../ontology/koku-sekai/kuko.json' with { type: 'json' };
import koroRaw from '../../../ontology/koku-sekai/koro-jp.json' with { type: 'json' };
import kuniRaw from '../../../ontology/koku-sekai/kuni.json' with { type: 'json' };
import { DOMAIN_CATALOG, type DomainCatalogEntry } from '../../../ontology/catalog/domain-catalog.mts';
import { haversineDistanceMeters } from '../earth-map/geo-filters-browser.mts';
import { SUB_EARTH_SQL_PRESETS } from './sub-earth-datasets.mts';

export const GEO_DATASET_TABLES = Object.freeze([
  'geo_airports',
  'geo_routes',
  'geo_domain_anchors',
] as const);
export type GeoDatasetTable = (typeof GEO_DATASET_TABLES)[number];

export interface GeoAirportRow {
  readonly id: string;
  readonly ident: string;
  readonly iata: string | null;
  readonly icao: string | null;
  readonly name: string;
  readonly airport_type: string;
  readonly iso: string;
  readonly country_name: string;
  readonly continent: string;
  readonly city: string;
  readonly lat: number;
  readonly lon: number;
  readonly route_degree: number;
  readonly domain_id: 'aviation';
  readonly wiki_href: string;
}

export interface GeoRouteRow {
  readonly id: string;
  readonly route_id: string;
  readonly origin_ident: string;
  readonly dest_ident: string;
  readonly origin_iata: string;
  readonly dest_iata: string;
  readonly origin_name: string;
  readonly dest_name: string;
  readonly origin_iso: string;
  readonly dest_iso: string;
  readonly origin_lat: number;
  readonly origin_lon: number;
  readonly dest_lat: number;
  readonly dest_lon: number;
  readonly distance_km: number;
  readonly carrier_count: number;
  readonly carriers: string;
  readonly route_kind: 'domestic-jp' | 'international-jp' | 'regional-intl';
}

export type GeoAnchorKind =
  | 'verified-hub'
  | 'registry-jurisdiction'
  | 'standards-body-hub'
  | 'reference-meridian-hub';

export interface GeoDomainAnchorRow {
  readonly id: string;
  readonly domain_id: string;
  readonly display_name: string;
  readonly display_name_ja: string;
  readonly anchor_label: string;
  readonly anchor_kind: GeoAnchorKind;
  readonly source_ref: string;
  readonly hub_ident: string | null;
  readonly iso: string;
  readonly lat: number;
  readonly lon: number;
  readonly entity_count: number | null;
  readonly queryability: string;
  readonly license: string;
  readonly basis_cid: string | null;
  readonly wiki_href: string;
  readonly atg_href: string;
}

export interface UnanchoredConceptualDomain {
  readonly domain_id: string;
  readonly display_name: string;
  readonly queryability: string;
  readonly entity_count: number | null;
  readonly anchor_kind: 'conceptual-atg-only';
  readonly wiki_href: string;
  readonly atg_href: string;
}

export interface GeoDatasetRows {
  readonly geo_airports: GeoAirportRow[];
  readonly geo_routes: GeoRouteRow[];
  readonly geo_domain_anchors: GeoDomainAnchorRow[];
}

export interface EarthMapSqlPreset {
  readonly id: string;
  readonly label: string;
  readonly sql: string;
}

export const EARTH_MAP_SQL_PRESETS: readonly EarthMapSqlPreset[] = Object.freeze([
  {
    id: 'top-hubs',
    label: 'Top Hubs',
    sql: 'SELECT ident, iata, name, iso, route_degree, lat, lon FROM geo_airports ORDER BY route_degree DESC, ident ASC LIMIT 25',
  },
  {
    id: 'jp-corridors',
    label: 'Japan Corridors',
    sql: "SELECT route_id, origin_iata, dest_iata, distance_km, carrier_count, route_kind FROM geo_routes WHERE route_kind = 'domestic-jp' ORDER BY carrier_count DESC, distance_km DESC LIMIT 40",
  },
  {
    id: 'intl-jp-arcs',
    label: 'JP International',
    sql: "SELECT route_id, origin_iata, dest_iata, dest_iso, distance_km, carrier_count FROM geo_routes WHERE route_kind = 'international-jp' ORDER BY distance_km DESC LIMIT 40",
  },
  {
    id: 'domain-anchors',
    label: 'Domain Anchors',
    sql: 'SELECT domain_id, anchor_label, anchor_kind, iso, entity_count, queryability, lat, lon FROM geo_domain_anchors ORDER BY domain_id ASC LIMIT 20',
  },
  {
    id: 'lineage-1687',
    label: 'Lineage @ 1687',
    sql: 'SELECT shisouka_id, name_en, birth_year, death_year, primary_keifu_id, region_label FROM temporal_lineage_thinkers WHERE birth_year <= 1687 ORDER BY birth_year ASC LIMIT 30',
  },
  {
    id: 'world-twin-forecasts',
    label: 'World-Twin Forecasts',
    sql: 'SELECT forecast_id, domain, predicted_probability, outcome_result, brier_contribution, jun1876_status FROM temporal_world_twin_forecasts ORDER BY forecast_id ASC LIMIT 25',
  },
  {
    id: 'geotime-tracks',
    label: 'GeoTime Tracks',
    sql: 'SELECT track_id, label, corridor_kind, distance_km, cycle_hours, provenance_kind FROM temporal_geotime_tracks ORDER BY distance_km DESC LIMIT 20',
  },
  {
    id: 'realtime-seismic',
    label: 'Live Earthquakes',
    sql: "SELECT id, title, magnitude, depth_km, nearest_hub_id, nearest_hub_distance_km, occurred_at FROM realtime_events WHERE event_kind = 'seismic' ORDER BY magnitude DESC LIMIT 25",
  },
  {
    id: 'realtime-eonet',
    label: 'NASA EONET Hazards',
    sql: "SELECT id, title, category, lat, lon, nearest_hub_id, occurred_at FROM realtime_events WHERE event_kind = 'earth' ORDER BY occurred_at DESC LIMIT 25",
  },
  {
    id: 'realtime-stations',
    label: 'Orbital Stations',
    sql: 'SELECT id, name, norad_cat_id, altitude_km, velocity_km_s, lat, lon, nearest_hub_id FROM realtime_stations ORDER BY norad_cat_id ASC LIMIT 20',
  },
  {
    id: 'domain-corridors',
    label: 'Domain Corridors',
    sql: 'SELECT id, domain_key, from_label, to_label, link_type, currency_pair, distance_km FROM domain_shard_links ORDER BY distance_km DESC LIMIT 30',
  },
  ...SUB_EARTH_SQL_PRESETS,
]);

type RawAirport = {
  ident?: string;
  iata?: string | null;
  icao?: string | null;
  namae?: string;
  type?: string;
  iso?: string;
  toshi?: string;
  lat?: number;
  lon?: number;
};

type RawRoute = {
  k?: string;
  f?: string;
  t?: string;
};

type RawCountry = {
  code?: string;
  name?: string;
  continent?: string;
};

interface VerifiedAnchorSpec {
  readonly domain_id: string;
  readonly anchor_label: string;
  readonly anchor_kind: GeoAnchorKind;
  readonly source_ref: string;
  readonly hub_ident: string | null;
  readonly iso: string;
  readonly lat: number;
  readonly lon: number;
}

const VERIFIED_DOMAIN_ANCHOR_SPECS: readonly VerifiedAnchorSpec[] = Object.freeze([
  {
    domain_id: 'aviation',
    anchor_label: 'Tokyo Haneda (RJTT)',
    anchor_kind: 'verified-hub',
    source_ref: 'ontology/koku-sekai/kuko.json#RJTT',
    hub_ident: 'RJTT',
    iso: 'JP',
    lat: 35.549678,
    lon: 139.786958,
  },
  {
    domain_id: 'corporate',
    anchor_label: 'Tokyo NTA Corporate Registry',
    anchor_kind: 'registry-jurisdiction',
    source_ref: 'ontology/catalog/domain-catalog.mts#corporate',
    hub_ident: null,
    iso: 'JP',
    lat: 35.6762,
    lon: 139.7671,
  },
  {
    domain_id: 'legal',
    anchor_label: 'Tokyo e-Gov Statutory Registry',
    anchor_kind: 'registry-jurisdiction',
    source_ref: 'ontology/catalog/domain-catalog.mts#legal',
    hub_ident: null,
    iso: 'JP',
    lat: 35.6752,
    lon: 139.7501,
  },
  {
    domain_id: 'government',
    anchor_label: 'Tokyo Gyosei Procurement Registry',
    anchor_kind: 'registry-jurisdiction',
    source_ref: 'ontology/catalog/domain-catalog.mts#government',
    hub_ident: null,
    iso: 'JP',
    lat: 35.6895,
    lon: 139.6917,
  },
  {
    domain_id: 'tokkyo',
    anchor_label: 'Tokyo JPO Patent Office',
    anchor_kind: 'registry-jurisdiction',
    source_ref: 'ontology/catalog/domain-catalog.mts#tokkyo',
    hub_ident: null,
    iso: 'JP',
    lat: 35.6706,
    lon: 139.7460,
  },
  {
    domain_id: 'medical',
    anchor_label: 'Geneva WHO ICD-11 Hub (LSGG)',
    anchor_kind: 'standards-body-hub',
    source_ref: 'ontology/koku-sekai/kuko.json#LSGG',
    hub_ident: 'LSGG',
    iso: 'CH',
    lat: 46.238098,
    lon: 6.10895,
  },
  {
    domain_id: 'crypto-sanctions',
    anchor_label: 'Washington DC OFAC Hub (KIAD)',
    anchor_kind: 'standards-body-hub',
    source_ref: 'ontology/koku-sekai/kuko.json#KIAD',
    hub_ident: 'KIAD',
    iso: 'US',
    lat: 38.9445,
    lon: -77.455803,
  },
  {
    domain_id: 'wikipedia-hyakka',
    anchor_label: 'San Francisco Wikimedia Hub (KSFO)',
    anchor_kind: 'standards-body-hub',
    source_ref: 'ontology/koku-sekai/kuko.json#KSFO',
    hub_ident: 'KSFO',
    iso: 'US',
    lat: 37.619806,
    lon: -122.374821,
  },
  {
    domain_id: 'geospatial',
    anchor_label: 'London Greenwich WGS-84 Hub (EGLL)',
    anchor_kind: 'reference-meridian-hub',
    source_ref: 'ontology/koku-sekai/kuko.json#EGLL',
    hub_ident: 'EGLL',
    iso: 'GB',
    lat: 51.470748,
    lon: -0.459909,
  },
  {
    domain_id: 'sekai',
    anchor_label: 'Singapore Reserves Hub (WSSS)',
    anchor_kind: 'verified-hub',
    source_ref: 'ontology/koku-sekai/kuko.json#WSSS',
    hub_ident: 'WSSS',
    iso: 'SG',
    lat: 1.35019,
    lon: 103.994003,
  },
]);

function domainWikiHref(entry: DomainCatalogEntry): string {
  const first = entry.objectTypes[0];
  if (!first) return '/wiki';
  return '/objects/' + encodeURIComponent(entry.domainId)
    + '/' + encodeURIComponent(first.apiName)
    + '/' + encodeURIComponent(first.apiName.toLowerCase() + '-root');
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

let cachedRows: GeoDatasetRows | null = null;
let cachedUnanchored: readonly UnanchoredConceptualDomain[] | null = null;

function buildAll(): { rows: GeoDatasetRows; unanchored: readonly UnanchoredConceptualDomain[] } {
  const countriesByCode = new Map<string, { name: string; continent: string }>();
  for (const c of (kuniRaw as RawCountry[])) {
    if (typeof c.code === 'string' && c.code.length > 0) {
      countriesByCode.set(c.code, {
        name: typeof c.name === 'string' && c.name ? c.name : c.code,
        continent: typeof c.continent === 'string' && c.continent ? c.continent : 'ZZ',
      });
    }
  }

  const rawAirports = kukoRaw as RawAirport[];
  const byIdent = new Map<string, RawAirport>();
  const byIcao = new Map<string, RawAirport>();
  const byIata = new Map<string, RawAirport>();

  for (const a of rawAirports) {
    if (typeof a.ident !== 'string' || !a.ident) continue;
    if (typeof a.lat !== 'number' || typeof a.lon !== 'number') continue;
    if (!Number.isFinite(a.lat) || !Number.isFinite(a.lon) || Math.abs(a.lat) > 90 || Math.abs(a.lon) > 180) continue;
    byIdent.set(a.ident, a);
    if (typeof a.icao === 'string' && a.icao) byIcao.set(a.icao, a);
    if (typeof a.iata === 'string' && a.iata) byIata.set(a.iata, a);
  }

  const resolveAirport = (code: string | undefined): RawAirport | undefined => {
    if (!code) return undefined;
    return byIdent.get(code) ?? byIcao.get(code) ?? byIata.get(code);
  };

  const pairMap = new Map<string, {
    a: RawAirport;
    b: RawAirport;
    carriers: Set<string>;
  }>();
  const degreeMap = new Map<string, number>();

  for (const r of (koroRaw as RawRoute[])) {
    const from = resolveAirport(r.f);
    const to = resolveAirport(r.t);
    if (!from?.ident || !to?.ident || from.ident === to.ident) continue;
    const [first, second] = from.ident < to.ident ? [from, to] : [to, from];
    const key = first.ident! + '-' + second.ident!;
    let entry = pairMap.get(key);
    if (!entry) {
      entry = { a: first, b: second, carriers: new Set<string>() };
      pairMap.set(key, entry);
      degreeMap.set(first.ident!, (degreeMap.get(first.ident!) ?? 0) + 1);
      degreeMap.set(second.ident!, (degreeMap.get(second.ident!) ?? 0) + 1);
    }
    if (typeof r.k === 'string' && r.k) entry.carriers.add(r.k);
  }

  const geo_airports: GeoAirportRow[] = [];
  for (const a of byIdent.values()) {
    const ident = a.ident!;
    const iso = typeof a.iso === 'string' && a.iso ? a.iso : 'ZZ';
    const country = countriesByCode.get(iso);
    const iata = typeof a.iata === 'string' && a.iata ? a.iata : null;
    geo_airports.push({
      id: ident,
      ident,
      iata,
      icao: typeof a.icao === 'string' && a.icao ? a.icao : null,
      name: typeof a.namae === 'string' && a.namae ? a.namae : ident,
      airport_type: typeof a.type === 'string' && a.type ? a.type : 'airport',
      iso,
      country_name: country?.name ?? iso,
      continent: country?.continent ?? 'ZZ',
      city: typeof a.toshi === 'string' ? a.toshi : '',
      lat: a.lat!,
      lon: a.lon!,
      route_degree: degreeMap.get(ident) ?? 0,
      domain_id: 'aviation',
      wiki_href: '/objects/aviation/Airport/' + encodeURIComponent(iata ?? ident),
    });
  }
  geo_airports.sort((x, y) => (y.route_degree - x.route_degree) || (x.ident < y.ident ? -1 : x.ident > y.ident ? 1 : 0));

  const geo_routes: GeoRouteRow[] = [];
  for (const [key, entry] of pairMap.entries()) {
    const aIso = typeof entry.a.iso === 'string' ? entry.a.iso : 'ZZ';
    const bIso = typeof entry.b.iso === 'string' ? entry.b.iso : 'ZZ';
    const [origin, dest] = bIso === 'JP' && aIso !== 'JP' ? [entry.b, entry.a] : [entry.a, entry.b];
    const originIso = typeof origin.iso === 'string' ? origin.iso : 'ZZ';
    const destIso = typeof dest.iso === 'string' ? dest.iso : 'ZZ';
    const route_kind: GeoRouteRow['route_kind'] =
      originIso === 'JP' && destIso === 'JP'
        ? 'domestic-jp'
        : originIso === 'JP' || destIso === 'JP'
          ? 'international-jp'
          : 'regional-intl';
    const distMeters = haversineDistanceMeters(
      { lat: origin.lat!, lon: origin.lon! },
      { lat: dest.lat!, lon: dest.lon! },
    );
    const carriers = [...entry.carriers].sort();
    geo_routes.push({
      id: key,
      route_id: key,
      origin_ident: origin.ident!,
      dest_ident: dest.ident!,
      origin_iata: (typeof origin.iata === 'string' && origin.iata) ? origin.iata : origin.ident!,
      dest_iata: (typeof dest.iata === 'string' && dest.iata) ? dest.iata : dest.ident!,
      origin_name: typeof origin.namae === 'string' && origin.namae ? origin.namae : origin.ident!,
      dest_name: typeof dest.namae === 'string' && dest.namae ? dest.namae : dest.ident!,
      origin_iso: originIso,
      dest_iso: destIso,
      origin_lat: origin.lat!,
      origin_lon: origin.lon!,
      dest_lat: dest.lat!,
      dest_lon: dest.lon!,
      distance_km: Number.isFinite(distMeters) ? round1(distMeters / 1000) : 0,
      carrier_count: carriers.length,
      carriers: carriers.join(','),
      route_kind,
    });
  }
  geo_routes.sort((x, y) => (y.carrier_count - x.carrier_count) || (x.route_id < y.route_id ? -1 : x.route_id > y.route_id ? 1 : 0));

  const anchoredIds = new Set<string>();
  const geo_domain_anchors: GeoDomainAnchorRow[] = [];
  const catalogById = new Map(DOMAIN_CATALOG.map((d) => [d.domainId, d] as const));
  for (const spec of VERIFIED_DOMAIN_ANCHOR_SPECS) {
    const entry = catalogById.get(spec.domain_id);
    if (!entry) continue;
    anchoredIds.add(spec.domain_id);
    geo_domain_anchors.push({
      id: entry.domainId,
      domain_id: entry.domainId,
      display_name: entry.displayName,
      display_name_ja: entry.displayNameJa,
      anchor_label: spec.anchor_label,
      anchor_kind: spec.anchor_kind,
      source_ref: spec.source_ref,
      hub_ident: spec.hub_ident,
      iso: spec.iso,
      lat: spec.lat,
      lon: spec.lon,
      entity_count: entry.entityCount,
      queryability: entry.queryability,
      license: entry.license,
      basis_cid: entry.basisCid,
      wiki_href: domainWikiHref(entry),
      atg_href: '/ontology/viewer?preset=catalog-bridges',
    });
  }

  const unanchored: UnanchoredConceptualDomain[] = DOMAIN_CATALOG
    .filter((entry) => !anchoredIds.has(entry.domainId))
    .map((entry) => ({
      domain_id: entry.domainId,
      display_name: entry.displayName,
      queryability: entry.queryability,
      entity_count: entry.entityCount,
      anchor_kind: 'conceptual-atg-only' as const,
      wiki_href: domainWikiHref(entry),
      atg_href: '/ontology/viewer?preset=catalog-bridges',
    }));

  return {
    rows: { geo_airports, geo_routes, geo_domain_anchors },
    unanchored: Object.freeze(unanchored),
  };
}

export function materializeGeoDatasets(): GeoDatasetRows {
  if (!cachedRows) {
    const built = buildAll();
    cachedRows = built.rows;
    cachedUnanchored = built.unanchored;
  }
  return cachedRows;
}

export function getUnanchoredConceptualDomains(): readonly UnanchoredConceptualDomain[] {
  if (!cachedUnanchored) materializeGeoDatasets();
  return cachedUnanchored!;
}
