// AWAI-4801: Pure client Web Worker SQL tables for Sub-Earth Tokyo Station L-4 semantic graph
// (populated strictly on demand after 2-pin SHA-256 verification; 0 server SQL calls).
// Zero node:* imports, zero DOM globals.
import type { SubEarthSemanticGraphPayload } from '../../../ontology/sub-earth/tokyo-station-ontology.mts';

export const SUB_EARTH_SQL_TABLES = Object.freeze([
  'sub_earth_objects',
  'sub_earth_links',
] as const);

export type SubEarthSqlTableName = (typeof SUB_EARTH_SQL_TABLES)[number];

export interface SubEarthSqlInput {
  readonly semanticGraph?: SubEarthSemanticGraphPayload | null;
}

export interface SubEarthSqlRows {
  readonly sub_earth_objects: Array<Record<string, unknown>>;
  readonly sub_earth_links: Array<Record<string, unknown>>;
}

export interface SubEarthSqlPreset {
  readonly id: string;
  readonly label: string;
  readonly sql: string;
}

export const SUB_EARTH_SQL_PRESETS: readonly SubEarthSqlPreset[] = Object.freeze([
  Object.freeze({
    id: 'tokyo-construction-statutes',
    label: 'Tokyo Works & Statutes',
    sql: "SELECT rid, domain, kotoba_type, label_ja, epistemic_status, law_id, article_ref FROM sub_earth_objects WHERE domain IN ('construction', 'legal-statute') ORDER BY domain ASC, rid ASC LIMIT 40",
  }),
  Object.freeze({
    id: 'tokyo-unspsc-corporates',
    label: 'Tokyo UNSPSC & Corps',
    sql: "SELECT rid, domain, label_ja, unspsc_code, corporate_number, epistemic_status FROM sub_earth_objects WHERE domain IN ('commodity-unspsc', 'corporate') ORDER BY domain ASC, rid ASC LIMIT 40",
  }),
]);

export function materializeSubEarthSqlTables(input: SubEarthSqlInput = {}): SubEarthSqlRows {
  const graph = input.semanticGraph;
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
    return {
      sub_earth_objects: [],
      sub_earth_links: [],
    };
  }

  const sub_earth_objects: Array<Record<string, unknown>> = graph.nodes.map((n) => ({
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
  }));

  const sub_earth_links: Array<Record<string, unknown>> = graph.edges.map((e) => ({
    id: e.id,
    from_rid: e.fromRid,
    to_rid: e.toRid,
    link_type: e.linkType,
    relation_kind: e.relationKind,
    label_ja: e.labelJa,
    epistemic_status: e.epistemicStatus,
    source_ref: e.sourceRef,
  }));

  return {
    sub_earth_objects,
    sub_earth_links,
  };
}
