// AWAI-4640 + AWAI-4672: self-hosted Web Worker entry. Runs canonical
// Ontology SQL off-thread, including the public catalog / value-chain /
// position-map dataset tables materialized once per session (0 server SQL).
import './buffer-entry.mjs';
import { openSnapshotCar, openGeoDatasetSnapshot, runClientSqlOnSnapshot, runClientSqlOnCarV2Range, runClientSqlOnCatalogDatasets, assertPublicRangeUrl, assertClientReadOnlySql, CLIENT_SQL_LIMITS } from './client-sql-engine.mjs';
import { withCatalogDatasets, fetchCatalogDatasets, CATALOG_DATASET_TABLES } from './catalog-datasets.mjs';
import { projectedColumnsForSql, byteSizeRangeForSql } from './projector.mjs';
type Mounted = ReturnType<typeof openSnapshotCar>;
let mounted: Mounted & { tables: Map<string, unknown>; basisCid: string } | null = null;
let snapshotCacheHits = 0;
let catalogBytesFetched = 0;
let catalogLoaded = false;
function post(msg: unknown): void { (self as unknown as { postMessage: (m: unknown) => void }).postMessage(msg); }
type WorkerMsg = { type?: string; carBytes?: Uint8Array; basisCid?: string; seq?: number; sql?: string; sourceKind?: string; rangeUrl?: string; rangeSize?: number; catalogFeed?: unknown; positionMapFeed?: unknown; hyakkaFeed?: unknown; realtimeSnapshot?: unknown; domainEntities?: unknown; domainLinks?: unknown; semanticGraph?: unknown; dynamicSnapshot?: unknown; buildingBimPack?: unknown; globalBuildingRecord?: unknown };
const GEO_AND_PHASE3_TABLES = ['geo_airports', 'geo_routes', 'geo_domain_anchors', 'temporal_lineage_thinkers', 'temporal_lineage_links', 'temporal_world_twin_forecasts', 'temporal_geotime_tracks', 'realtime_events', 'realtime_stations', 'realtime_space_weather', 'realtime_links', 'domain_shard_entities', 'domain_shard_links', 'sub_earth_objects', 'sub_earth_links', 'jma_weather_observations', 'urban_events', 'pedestrian_mesh_flows', 'station_ridership_flows', 'road_traffic_links', 'underground_passages', 'mobility_vehicles', 'vehicle_models', 'vehicle_recalls', 'mobility_links', 'bim_storeys', 'bim_elements', 'bim_mep_equipment', 'bim_contracts', 'bim_insurance_policies', 'bim_statutory_inspections', 'bim_lifecycle_nodes', 'bim_lifecycle_edges', 'global_regions'];
const CATALOG_TABLE_RE = /\b(catalog_domains|catalog_object_types|catalog_bridges|value_chain_rows|position_map_subjects|position_map_deltas|hyakka_objects|geo_airports|geo_routes|geo_domain_anchors|temporal_lineage_thinkers|temporal_lineage_links|temporal_world_twin_forecasts|temporal_geotime_tracks|realtime_events|realtime_stations|realtime_space_weather|realtime_links|domain_shard_entities|domain_shard_links|sub_earth_objects|sub_earth_links|jma_weather_observations|urban_events|pedestrian_mesh_flows|station_ridership_flows|road_traffic_links|underground_passages|mobility_vehicles|vehicle_models|vehicle_recalls|mobility_links|bim_storeys|bim_elements|bim_mep_equipment|bim_contracts|bim_insurance_policies|bim_statutory_inspections|bim_lifecycle_nodes|bim_lifecycle_edges|global_regions)\b/i;
let lastPhase3Input: { realtimeSnapshot?: unknown; domainEntities?: unknown; domainLinks?: unknown } = {};
let lastSubEarthGraph: unknown = null;
let lastDynamicSnapshot: unknown = null;
let lastBuildingBimPack: unknown = null;
let lastGlobalBuildingRecord: unknown = null;
async function ensureCatalogDatasets(feed?: { catalogFeed?: unknown; positionMapFeed?: unknown; hyakkaFeed?: unknown }): Promise<void> {
  if (!mounted || catalogLoaded) return;
  try {
    const loaded = feed?.catalogFeed !== undefined || feed?.positionMapFeed !== undefined
      ? { catalogFeed: feed?.catalogFeed, positionMapFeed: feed?.positionMapFeed, hyakkaFeed: feed?.hyakkaFeed, bytesFetched: 0 }
      : await fetchCatalogDatasets();
    catalogBytesFetched += loaded.bytesFetched;
    const merged = withCatalogDatasets(mounted.snapshot as never, { catalogFeed: loaded.catalogFeed, positionMapFeed: loaded.positionMapFeed, hyakkaFeed: loaded.hyakkaFeed }) as unknown as { tables: Map<string, unknown> };
    (mounted.snapshot as unknown as { tables: Map<string, unknown> }).tables = merged.tables;
    catalogLoaded = true;
  } catch { /* snapshot tables still answer mathematics presets */ }
}
(self as unknown as { addEventListener: (t: string, f: (e: MessageEvent<WorkerMsg>) => void) => void }).addEventListener('message', async (event: MessageEvent<WorkerMsg>) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'mount-geo') {
    try {
      lastPhase3Input = {
        realtimeSnapshot: data.realtimeSnapshot,
        domainEntities: data.domainEntities,
        domainLinks: data.domainLinks,
      };
      if (data.semanticGraph !== undefined) lastSubEarthGraph = data.semanticGraph;
      if (data.dynamicSnapshot !== undefined) lastDynamicSnapshot = data.dynamicSnapshot;
      if (data.buildingBimPack !== undefined) lastBuildingBimPack = data.buildingBimPack;
      if (data.globalBuildingRecord !== undefined) lastGlobalBuildingRecord = data.globalBuildingRecord;
      const geo = openGeoDatasetSnapshot({
        realtimeSnapshot: lastPhase3Input.realtimeSnapshot as never,
        domainEntities: lastPhase3Input.domainEntities as never,
        domainLinks: lastPhase3Input.domainLinks as never,
        semanticGraph: lastSubEarthGraph as never,
        dynamicSnapshot: lastDynamicSnapshot as never,
        buildingBimPack: lastBuildingBimPack as never,
        globalBuildingRecord: lastGlobalBuildingRecord as never,
      });
      mounted = geo as unknown as typeof mounted;
      catalogLoaded = true;
      post({ type: 'mounted', basisCid: geo.basisCid, bytesFetched: 0, cacheHits: snapshotCacheHits, serverSqlCalls: 0, catalogTablesLoaded: true, catalogTables: [...GEO_AND_PHASE3_TABLES] });
    } catch (e) { post({ type: 'error', code: 'mount-geo-failed', detail: String((e as Error)?.message || e), serverSqlCalls: 0 }); }
    return;
  }
  if (data.type === 'update-phase3-datasets') {
    try {
      lastPhase3Input = {
        realtimeSnapshot: data.realtimeSnapshot,
        domainEntities: data.domainEntities,
        domainLinks: data.domainLinks,
      };
      const geo = openGeoDatasetSnapshot({
        realtimeSnapshot: lastPhase3Input.realtimeSnapshot as never,
        domainEntities: lastPhase3Input.domainEntities as never,
        domainLinks: lastPhase3Input.domainLinks as never,
        semanticGraph: lastSubEarthGraph as never,
        dynamicSnapshot: lastDynamicSnapshot as never,
        buildingBimPack: lastBuildingBimPack as never,
        globalBuildingRecord: lastGlobalBuildingRecord as never,
      });
      mounted = geo as unknown as typeof mounted;
      catalogLoaded = true;
      post({ type: 'phase3-updated', basisCid: geo.basisCid, bytesFetched: 0, serverSqlCalls: 0, tables: [...GEO_AND_PHASE3_TABLES] });
    } catch (e) { post({ type: 'error', code: 'update-phase3-failed', detail: String((e as Error)?.message || e), serverSqlCalls: 0 }); }
    return;
  }
  if (data.type === 'update-sub-earth-datasets') {
    try {
      if (data.semanticGraph !== undefined) lastSubEarthGraph = data.semanticGraph ?? null;
      if (data.dynamicSnapshot !== undefined) lastDynamicSnapshot = data.dynamicSnapshot ?? null;
      const geo = openGeoDatasetSnapshot({
        realtimeSnapshot: lastPhase3Input.realtimeSnapshot as never,
        domainEntities: lastPhase3Input.domainEntities as never,
        domainLinks: lastPhase3Input.domainLinks as never,
        semanticGraph: lastSubEarthGraph as never,
        dynamicSnapshot: lastDynamicSnapshot as never,
        buildingBimPack: lastBuildingBimPack as never,
        globalBuildingRecord: lastGlobalBuildingRecord as never,
      });
      mounted = geo as unknown as typeof mounted;
      catalogLoaded = true;
      post({ type: 'sub-earth-updated', basisCid: geo.basisCid, bytesFetched: 0, serverSqlCalls: 0, tables: [...GEO_AND_PHASE3_TABLES] });
    } catch (e) { post({ type: 'error', code: 'update-sub-earth-failed', detail: String((e as Error)?.message || e), serverSqlCalls: 0 }); }
    return;
  }
  if (data.type === 'update-dynamic-mobility-datasets') {
    try {
      lastDynamicSnapshot = data.dynamicSnapshot ?? null;
      const geo = openGeoDatasetSnapshot({
        realtimeSnapshot: lastPhase3Input.realtimeSnapshot as never,
        domainEntities: lastPhase3Input.domainEntities as never,
        domainLinks: lastPhase3Input.domainLinks as never,
        semanticGraph: lastSubEarthGraph as never,
        dynamicSnapshot: lastDynamicSnapshot as never,
        buildingBimPack: lastBuildingBimPack as never,
        globalBuildingRecord: lastGlobalBuildingRecord as never,
      });
      mounted = geo as unknown as typeof mounted;
      catalogLoaded = true;
      post({ type: 'dynamic-mobility-updated', basisCid: geo.basisCid, bytesFetched: 0, serverSqlCalls: 0, tables: [...GEO_AND_PHASE3_TABLES] });
    } catch (e) { post({ type: 'error', code: 'update-dynamic-mobility-failed', detail: String((e as Error)?.message || e), serverSqlCalls: 0 }); }
    return;
  }
  if (data.type === 'update-building-bim-datasets') {
    try {
      if (data.buildingBimPack !== undefined) lastBuildingBimPack = data.buildingBimPack ?? null;
      if (data.globalBuildingRecord !== undefined) lastGlobalBuildingRecord = data.globalBuildingRecord ?? null;
      const geo = openGeoDatasetSnapshot({
        realtimeSnapshot: lastPhase3Input.realtimeSnapshot as never,
        domainEntities: lastPhase3Input.domainEntities as never,
        domainLinks: lastPhase3Input.domainLinks as never,
        semanticGraph: lastSubEarthGraph as never,
        dynamicSnapshot: lastDynamicSnapshot as never,
        buildingBimPack: lastBuildingBimPack as never,
        globalBuildingRecord: lastGlobalBuildingRecord as never,
      });
      mounted = geo as unknown as typeof mounted;
      catalogLoaded = true;
      post({ type: 'building-bim-updated', basisCid: geo.basisCid, bytesFetched: 0, serverSqlCalls: 0, tables: [...GEO_AND_PHASE3_TABLES] });
    } catch (e) { post({ type: 'error', code: 'update-building-bim-failed', detail: String((e as Error)?.message || e), serverSqlCalls: 0 }); }
    return;
  }
  if (data.type === 'mount-snapshot') {
    try {
      const opened = openSnapshotCar(data.carBytes as Uint8Array, data.basisCid);
      if (mounted && mounted.basisCid === opened.basisCid) snapshotCacheHits += 1;
      mounted = opened as typeof mounted;
      catalogLoaded = false;
      await ensureCatalogDatasets({ catalogFeed: data.catalogFeed, positionMapFeed: data.positionMapFeed });
      post({ type: 'mounted', basisCid: opened.basisCid, bytesFetched: opened.bytesFetched + catalogBytesFetched, cacheHits: snapshotCacheHits, serverSqlCalls: 0, catalogTablesLoaded: catalogLoaded, catalogTables: [...CATALOG_DATASET_TABLES] });
    } catch (e) { post({ type: 'error', code: 'mount-failed', detail: String((e as Error)?.message || e), serverSqlCalls: 0 }); }
    return;
  }
  if (data.type === 'query') {
    const seq = typeof data.seq === 'number' ? data.seq : 0;
    const sql = typeof data.sql === 'string' ? data.sql : '';
    const startedAt = performance.now();
    try {
      if (data.sourceKind === 'carv2-range-url' && typeof data.rangeUrl === 'string') {
        const url = assertPublicRangeUrl(data.rangeUrl);
        const res = await runClientSqlOnCarV2Range({ kind: 'carv2-range', url: url.toString(), size: data.rangeSize ?? 0 }, sql, { columns: projectedColumnsForSql(sql), byteSizeRange: byteSizeRangeForSql(sql), startedAt });
        post({ type: 'result', seq, basisCid: res.basisCid, columns: res.columns, rows: res.rows, rowCount: res.rowCount, scannedRows: res.scannedRows, telemetry: res.telemetry });
        return;
      }
      if (!mounted) { post({ type: 'error', seq, code: 'not-mounted', detail: 'snapshot not mounted', serverSqlCalls: 0 }); return; }
      await ensureCatalogDatasets({ catalogFeed: data.catalogFeed, positionMapFeed: data.positionMapFeed });
      assertClientReadOnlySql(sql);
      if (CATALOG_TABLE_RE.test(sql) && catalogLoaded) {
        const snap = mounted.snapshot as unknown as { tables: Map<string, unknown>; basisCid?: string };
        const res = runClientSqlOnCatalogDatasets({ tables: snap.tables, basisCid: mounted.basisCid }, sql, { startedAt, bytesFetched: catalogBytesFetched });
        post({ type: 'result', seq, basisCid: res.basisCid, columns: res.columns, rows: res.rows, rowCount: res.rowCount, scannedRows: res.scannedRows, telemetry: { ...res.telemetry, cacheHits: snapshotCacheHits } });
        return;
      }
      const res = runClientSqlOnSnapshot(mounted, sql, { startedAt });
      post({ type: 'result', seq, basisCid: res.basisCid, columns: res.columns, rows: res.rows, rowCount: res.rowCount, scannedRows: res.scannedRows, telemetry: { ...res.telemetry, cacheHits: snapshotCacheHits } });
    } catch (e) {
      const err = e as { code?: string; detail?: string; message?: string };
      post({ type: 'error', seq, code: err.code || 'sql-error', detail: String(err.detail || err.message || e), serverSqlCalls: 0 });
    }
    return;
  }
  if (data.type === 'ping') post({ type: 'pong', limits: CLIENT_SQL_LIMITS, serverSqlCalls: 0 });
});
