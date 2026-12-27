// AWAI-4672: turn public read-only JSON feeds into queryable SQL dataset
// tables that the canonical executeSql() engine can run inside the browser
// Web Worker (0 server SQL calls). Pure and deterministic: callers pass the
// already-fetched catalog JSON, the canonical position map, and the real
// VALUE_CHAIN_DATA rows. No fabricated rows are ever invented: missing feeds
// materialize as empty tables, and unknown domains simply appear because the
// inputs are read dynamically (e.g. a 13th domain merged by AWAI-4671).
import { buildOntologySnapshot, projectTables } from '../../../src/ontology.mts';
import { executeSql } from '../../../src/ontology-sql.mts';
import { projectSqlRowsToAtgGraph, type SqlPreset } from '../../../ontology/atg-layout/sql-projection.mts';
import { canonicalPositionMap, positionMapDelta } from '../../../ontology/position-map/position-map.mts';
import { VALUE_CHAIN_DATA } from '../../../ontology/value-chain/value-chain-sql.mts';
import { materializeGeoDatasets } from './geo-datasets.mts';

export const CATALOG_DATASET_SCHEMA = 'yataverse.ontology.catalog-datasets/v1' as const;
export const CATALOG_DATASET_TABLES = Object.freeze([
  'catalog_domains',
  'catalog_object_types',
  'catalog_bridges',
  'value_chain_rows',
  'position_map_subjects',
  'position_map_deltas',
  'hyakka_objects',
  'geo_airports',
  'geo_routes',
  'geo_domain_anchors',
] as const);
export type CatalogDatasetTable = (typeof CATALOG_DATASET_TABLES)[number];
export type CatalogDatasetRows = Record<CatalogDatasetTable, Array<Record<string, unknown>>>;

const CATALOG_FEED_URL = '/ontology/v1/catalog';
const POSITION_MAP_FEED_URL = '/ontology/v1/position-maps/ri.ontology.yataverse.position-map.oac-six-ways';
const HYAKKA_OBJECTS_FEED_URL = '/ontology/v1/domains/wikipedia-hyakka/objects?limit=60';

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function text(v: unknown): string | null {
  if (typeof v === 'string') return v.trim() ? v : null;
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  return null;
}
function wikiHrefFor(domainId: string, objectTypes: unknown): string {
  const first = Array.isArray(objectTypes) ? objectTypes.find((t) => isRecord(t) && text(t['apiName'])) : undefined;
  const apiName = first ? String(first['apiName']) : 'Domain';
  return '/objects/' + encodeURIComponent(domainId) + '/' + encodeURIComponent(apiName) + '/' + encodeURIComponent(apiName.toLowerCase() + '-root');
}

type CatalogDomainLike = Record<string, unknown>;

export function catalogDomainsFromFeed(feed: unknown): CatalogDomainLike[] {
  if (!isRecord(feed) || !Array.isArray(feed['domains'])) return [];
  return (feed['domains'] as unknown[]).filter(isRecord);
}

export function materializeCatalogDatasets(input: {
  catalogFeed?: unknown;
  positionMapFeed?: unknown;
  hyakkaFeed?: unknown;
  valueChainData?: readonly Record<string, unknown>[];
}): CatalogDatasetRows {
  const domains = catalogDomainsFromFeed(input.catalogFeed);
  const catalog_domains: Array<Record<string, unknown>> = [];
  const catalog_object_types: Array<Record<string, unknown>> = [];
  const catalog_bridges: Array<Record<string, unknown>> = [];
  for (const d of domains) {
    const id = text(d['domainId']) ?? text(d['id']);
    if (!id) continue;
    const objectTypes = Array.isArray(d['objectTypes']) ? (d['objectTypes'] as unknown[]) : [];
    catalog_domains.push({
      id,
      display_name: text(d['displayName']) ?? id,
      queryability: text(d['queryability']) ?? 'metadata-only',
      storage_plane: text(d['storagePlane']) ?? 'metadata-receipt',
      entity_count: typeof d['entityCount'] === 'number' ? d['entityCount'] : null,
      shard_count: typeof d['shardCount'] === 'number' ? d['shardCount'] : null,
      license: text(d['license']) ?? 'unknown',
      commercial_ok: d['commercialOk'] === true,
      source_repo: text(d['sourceRepo']) ?? 'unknown',
      wiki_href: text(d['wiki_href']) ?? text(d['wikiHref']) ?? wikiHrefFor(id, objectTypes),
    });
    for (const t of objectTypes) {
      if (!isRecord(t)) continue;
      const apiName = text(t['apiName']);
      if (!apiName) continue;
      catalog_object_types.push({
        id: id + ':' + apiName,
        domain_id: id,
        api_name: apiName,
        primary_key: text(t['primaryKey']) ?? 'id',
        display_property: text(t['displayProperty']) ?? 'id',
        description: text(t['description']) ?? '',
        wiki_href: '/objects/' + encodeURIComponent(id) + '/' + encodeURIComponent(apiName) + '/' + encodeURIComponent(apiName.toLowerCase() + '-root'),
      });
    }
  }
  const bridges: unknown[] = isRecord(input.catalogFeed) && Array.isArray(input.catalogFeed['crossDomainBridges'])
    ? (input.catalogFeed['crossDomainBridges'] as unknown[])
    : [];
  for (const b of bridges) {
    if (!isRecord(b)) continue;
    const from = text(b['fromDomain']);
    const to = text(b['toDomain']);
    const apiName = text(b['apiName']) ?? text(b['id']);
    if (!from || !to || !apiName) continue;
    catalog_bridges.push({
      id: apiName,
      from_domain: from,
      to_domain: to,
      link_type: text(b['linkType']) ?? apiName,
      relation_kind: text(b['relationKind']) ?? 'schema-bridge',
      evidence_status: text(b['evidenceStatus']) ?? 'schema-bridge',
      source_ref: text(b['sourceRef']) ?? 'unknown',
    });
  }
  const valueRows = input.valueChainData ?? (VALUE_CHAIN_DATA as unknown as readonly Record<string, unknown>[]);
  const value_chain_rows: Array<Record<string, unknown>> = valueRows.filter(isRecord).map((d) => ({
    id: text(d['chainId']) ?? 'unknown-chain',
    chain_id: text(d['chainId']) ?? 'unknown-chain',
    chain_label: text(d['chainLabel']) ?? 'unknown',
    provenance_kind: text(d['provenanceKind']) ?? 'unknown',
    creator_usd: typeof d['creatorUsd'] === 'number' ? d['creatorUsd'] : null,
    cocreator_usd: typeof d['cocreatorUsd'] === 'number' ? d['cocreatorUsd'] : null,
    platform_usd: typeof d['platformUsd'] === 'number' ? d['platformUsd'] : null,
    toll_usd: typeof d['tollUsd'] === 'number' ? d['tollUsd'] : null,
    waste_usd: typeof d['wasteUsd'] === 'number' ? d['wasteUsd'] : null,
    leakage_usd: typeof d['leakageUsd'] === 'number' ? d['leakageUsd'] : null,
    participant_capture_pct: typeof d['participantCapturePct'] === 'number' ? d['participantCapturePct'] : null,
    monitor_cost: typeof d['monitorCost'] === 'number' ? d['monitorCost'] : null,
    monitoring_cost_viable: d['monitoringCostViable'] === true,
    lock_in: text(d['lockIn']) ?? 'unknown',
    guardrail_status: text(d['guardrailStatus']) ?? 'unknown',
    route: text(d['route']) ?? 'unknown',
    wiki_href: '/objects/value-chain/SupplyChainBenchmark/' + encodeURIComponent(text(d['chainId']) ?? 'unknown-chain'),
  }));
  const pm = isRecord(input.positionMapFeed) && isRecord(input.positionMapFeed['body']) && Array.isArray((input.positionMapFeed['body'] as Record<string, unknown>)['subjects'])
    ? (input.positionMapFeed['body'] as Record<string, unknown>)
    : isRecord(input.positionMapFeed) && Array.isArray(input.positionMapFeed['subjects'])
      ? input.positionMapFeed
      : canonicalPositionMap as unknown as Record<string, unknown>;
  const subjects = Array.isArray(pm['subjects']) ? (pm['subjects'] as unknown[]) : [];
  const position_map_subjects: Array<Record<string, unknown>> = [];
  for (const s of subjects) {
    if (!isRecord(s)) continue;
    const id = text(s['id']);
    if (!id) continue;
    const rid = text(s['rid']) ?? id;
    const positions = isRecord(s['positions']) ? s['positions'] : {};
    const axisSetIds = Object.keys(positions).sort();
    for (const axisSetRid of axisSetIds) {
      const per = positions[axisSetRid];
      if (!isRecord(per)) continue;
      for (const lifecycle of ['accepted', 'proposed'] as const) {
        const coord = per[lifecycle];
        if (!isRecord(coord)) continue;
        position_map_subjects.push({
          id: id + ':' + axisSetRid.split('.').pop() + ':' + lifecycle,
          rid,
          label: text(s['label']) ?? id,
          kind: text(s['kind']) ?? 'subject',
          x: typeof coord['x'] === 'number' ? coord['x'] : null,
          y: typeof coord['y'] === 'number' ? coord['y'] : null,
          lifecycle,
          wiki_href: '/objects/position-map/PositioningSubject/' + encodeURIComponent(id),
        });
      }
    }
  }
  const deltas = Array.isArray(pm['deltaVectors']) ? (pm['deltaVectors'] as unknown[]) : [];
  const position_map_deltas: Array<Record<string, unknown>> = [];
  for (const dv of deltas) {
    if (!isRecord(dv)) continue;
    const subjectRid = text(dv['subjectRid']) ?? text(dv['subjectId']) ?? 'unknown';
    const axisSetRid = text(dv['axisSetRid']) ?? 'unknown';
    const accepted = isRecord(dv['accepted']) ? dv['accepted'] : null;
    const proposed = isRecord(dv['proposed']) ? dv['proposed'] : null;
    const fallback = accepted && proposed && typeof accepted['x'] === 'number' && typeof proposed['x'] === 'number'
      ? positionMapDelta({ x: accepted['x'] as number, y: accepted['y'] as number }, { x: proposed['x'] as number, y: proposed['y'] as number })
      : null;
    position_map_deltas.push({
      id: subjectRid + '|' + axisSetRid,
      subject_rid: subjectRid,
      axis_set_rid: axisSetRid,
      dx: typeof dv['dx'] === 'number' ? dv['dx'] : fallback?.dx ?? null,
      dy: typeof dv['dy'] === 'number' ? dv['dy'] : fallback?.dy ?? null,
      distance: typeof dv['distance'] === 'number' ? dv['distance'] : fallback?.distance ?? null,
    });
  }
  const hyakkaRaw = isRecord(input.hyakkaFeed) && Array.isArray(input.hyakkaFeed['rows'])
    ? (input.hyakkaFeed['rows'] as unknown[])
    : isRecord(input.hyakkaFeed) && Array.isArray(input.hyakkaFeed['objects'])
      ? (input.hyakkaFeed['objects'] as unknown[])
      : [];
  const hyakka_objects: Array<Record<string, unknown>> = [];
  for (const h of hyakkaRaw) {
    if (!isRecord(h)) continue;
    const id = text(h['primaryKey']) ?? text(h['qid']) ?? text(h['eid']);
    if (!id) continue;
    const objectType = text(h['objectType']) ?? 'WikidataEntity';
    hyakka_objects.push({
      id,
      label: text(h['title']) ?? text(h['label']) ?? id,
      object_type: objectType,
      site: text(h['site']) ?? 'wikidata',
      qid: text(h['qid']) ?? id,
      license_spdx: text(h['licenseSpdx']) ?? 'CC0-1.0',
      wiki_href: text(h['href']) ?? ('/objects/wikipedia-hyakka/' + encodeURIComponent(objectType) + '/' + encodeURIComponent(id)),
    });
  }
  const geo = materializeGeoDatasets();
  return {
    catalog_domains,
    catalog_object_types,
    catalog_bridges,
    value_chain_rows,
    position_map_subjects,
    position_map_deltas,
    hyakka_objects,
    geo_airports: geo.geo_airports as unknown as Array<Record<string, unknown>>,
    geo_routes: geo.geo_routes as unknown as Array<Record<string, unknown>>,
    geo_domain_anchors: geo.geo_domain_anchors as unknown as Array<Record<string, unknown>>,
  };
}

export function buildCatalogDatasetSnapshot(rows: CatalogDatasetRows) {
  return buildOntologySnapshot({ id: 'yataverse-catalog-datasets', includeDefaults: false, datasets: rows });
}

export function withCatalogDatasets<T extends { tables: Map<string, unknown> }>(snapshot: T, feed: { catalogFeed?: unknown; positionMapFeed?: unknown; hyakkaFeed?: unknown; valueChainData?: readonly Record<string, unknown>[] }): T & { catalogDatasetDomainCount: number } {
  const rows = materializeCatalogDatasets(feed);
  const datasetSnap = buildCatalogDatasetSnapshot(rows) as unknown as { tables: Map<string, unknown> };
  const tables = new Map(snapshot.tables as Map<string, unknown>);
  for (const name of CATALOG_DATASET_TABLES) {
    const entry = datasetSnap.tables.get(name.toLowerCase());
    if (entry) tables.set(name.toLowerCase(), entry);
  }
  return { ...snapshot, tables, catalogDatasetDomainCount: rows.catalog_domains.length } as T & { catalogDatasetDomainCount: number };
}

export async function fetchCatalogDatasets(fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis)): Promise<{ catalogFeed: unknown; positionMapFeed: unknown; hyakkaFeed: unknown; bytesFetched: number }> {
  let bytesFetched = 0;
  const getJson = async (url: string): Promise<unknown> => {
    const res = await fetchImpl(url, { credentials: 'omit', headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(url + ' failed (' + res.status + ')');
    const body = await res.arrayBuffer();
    bytesFetched += body.byteLength;
    return JSON.parse(new TextDecoder().decode(body));
  };
  const getOptionalJson = async (url: string): Promise<unknown> => {
    try { return await getJson(url); } catch { return null; }
  };
  const [catalogFeed, positionMapFeed, hyakkaFeed] = await Promise.all([
    getJson(CATALOG_FEED_URL),
    getJson(POSITION_MAP_FEED_URL),
    getOptionalJson(HYAKKA_OBJECTS_FEED_URL),
  ]);
  return { catalogFeed, positionMapFeed, hyakkaFeed, bytesFetched };
}

export type CatalogSqlRunResult = {
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  scannedRows: number;
  serverSqlCalls: 0;
  datasetDomainCount: number;
};

export function runQueryOnCatalogDatasets(
  snapshot: { tables: Map<string, unknown> },
  sql: string,
  opts: { limits?: Record<string, number> } = {},
): CatalogSqlRunResult {
  const res = executeSql(snapshot as never, sql, {
    hardLimits: opts.limits as never,
    limits: opts.limits as never,
  }) as { columns: string[]; rows: Record<string, unknown>[]; rowCount: number; scannedRows: number };
  const table = (snapshot.tables as Map<string, { rows?: unknown[] }>).get('catalog_domains');
  return {
    columns: res.columns,
    rows: res.rows,
    rowCount: res.rowCount,
    scannedRows: res.scannedRows,
    serverSqlCalls: 0,
    datasetDomainCount: Array.isArray(table?.rows) ? table.rows.length : 0,
  };
}

export function projectCatalogQueryResult(result: { columns: string[]; rows: Record<string, unknown>[] }, meta: { basisCid?: string | null; tableName?: string; query?: string } = {}) {
  return projectSqlRowsToAtgGraph(result, meta);
}

export function catalogDatasetTablesOf(snapshot: { tables: Map<string, unknown> }): string[] {
  return [...snapshot.tables.keys()].filter((k) => (CATALOG_DATASET_TABLES as readonly string[]).includes(k.toLowerCase())).sort();
}

export function reprojectTablesForDatasetSnapshot(snapshot: unknown): Map<string, unknown> {
  return projectTables(snapshot as never) as Map<string, unknown>;
}

export { CATALOG_ORBIT_PRESET_QUERIES as CATALOG_ORBIT_PRESETS, catalogOrbitPresetById } from '../../../ontology/atg-layout/sql-projection.mts';
