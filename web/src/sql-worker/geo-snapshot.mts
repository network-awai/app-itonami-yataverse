// AWAI-4717 + AWAI-4751 + AWAI-4755 + AWAI-5045: Worker-only wrapper that turns pure geo + temporal + phase 3
// + sub-earth + dynamic mobility datasets into an OntologySnapshot for executeSql() inside the browser SQL Web Worker (0 server SQL calls).
import { buildOntologySnapshot } from '../../../src/ontology.mts';
import { materializeGeoDatasets } from './geo-datasets.mts';
import { materializeTemporalDatasets } from './temporal-datasets.mts';
import { materializePhase3SqlTables, type Phase3SqlInput } from './phase3-datasets.mts';
import { materializeSubEarthSqlTables, type SubEarthSqlInput } from './sub-earth-datasets.mts';
import { materializeDynamicMobilitySqlTables, materializeStationRidershipFlowRows, type DynamicMobilitySqlInput } from './dynamic-mobility-datasets.mts';
import { materializeBuildingBimSqlTables, type BuildingBimSqlInput } from './building-bim-datasets.mts';

export function buildGeoDatasetSnapshot(extra?: Phase3SqlInput & SubEarthSqlInput & DynamicMobilitySqlInput & BuildingBimSqlInput) {
  const geo = materializeGeoDatasets();
  const temporal = materializeTemporalDatasets();
  const phase3 = materializePhase3SqlTables(extra);
  const subEarth = materializeSubEarthSqlTables(extra);
  const dynamicMobility = materializeDynamicMobilitySqlTables(extra);
  const station_ridership_flows = materializeStationRidershipFlowRows(extra?.dynamicSnapshot);
  const buildingBim = materializeBuildingBimSqlTables(extra);

  // Merge dynamic graph nodes/edges into sub_earth_objects/sub_earth_links when loaded,
  // keeping Phase 4B 54/65 counts verbatim when dynamicSnapshot is omitted.
  if (extra?.dynamicSnapshot?.graph) {
    const seenNodeRids = new Set(subEarth.sub_earth_objects.map((r) => String(r.rid)));
    for (const n of extra.dynamicSnapshot.graph.nodes) {
      if (seenNodeRids.has(n.rid)) continue;
      seenNodeRids.add(n.rid);
      subEarth.sub_earth_objects.push({
        rid: n.rid,
        domain: n.domain,
        kotoba_type: n.kotobaType,
        label_ja: n.labelJa,
        label_en: n.labelEn,
        summary: n.summary,
        epistemic_status: n.epistemicStatus,
        observed_promotion_forbidden: n.observedPromotionForbidden === true,
        unspsc_code: n.unspscCode ?? null,
        corporate_number: n.corporateNumber ?? null,
        law_id: n.lawId ?? null,
        law_number: n.lawNumber ?? null,
        article_ref: n.articleRef ?? null,
        lat: n.lat ?? null,
        lon: n.lon ?? null,
        wiki_path: n.wikiPath ?? null,
        pii_excluded: n.piiExcluded === true,
      });
    }
    const seenEdgeKeys = new Set(
      subEarth.sub_earth_links.map((r) => `${String(r.from_rid)}|${String(r.to_rid)}|${String(r.link_type)}`),
    );
    for (const e of extra.dynamicSnapshot.graph.edges) {
      const k = `${e.fromRid}|${e.toRid}|${e.linkType}`;
      if (seenEdgeKeys.has(k)) continue;
      seenEdgeKeys.add(k);
      subEarth.sub_earth_links.push({
        id: e.id,
        from_rid: e.fromRid,
        to_rid: e.toRid,
        link_type: e.linkType,
        relation_kind: e.relationKind,
        label_ja: e.labelJa,
        epistemic_status: e.epistemicStatus,
        source_ref: e.sourceRef,
      });
    }
  }

  return buildOntologySnapshot({
    id: 'yataverse-geo-datasets',
    includeDefaults: false,
    datasets: { ...geo, ...temporal, ...phase3, ...subEarth, ...dynamicMobility, station_ridership_flows, ...buildingBim } as unknown as Record<string, Array<Record<string, unknown>>>,
  });
}
