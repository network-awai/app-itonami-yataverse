// AWAI-4640: deterministic projection of Ontology SQL rows into an ATG graph.
// Pure module (no DOM, no WebGL, no node:*). The browser Web Worker (or any
// caller) runs the canonical executeSql() engine and feeds {columns, rows}
// here; buildAtgLayout() then renders directly from the SQL output.
import {
  canonicalDesignCriteria,
  recomputeDesignDecisionFor,
  POSITION_MAP_CRITERIA_POLICY_BLOB,
  POSITION_MAP_CRITERIA_POLICY_SHA256,
  POSITION_MAP_CRITERIA_SET_ID,
} from '../position-map/position-map.mts';
import type { PositionMapDesignDecision } from '../position-map/position-map.mts';
import type { AtgGraphInput } from './atg-layout.mts';

export type SqlResultRows = {
  columns: readonly string[];
  rows: readonly Record<string, unknown>[];
};

export type SqlProjectionMeta = {
  basisCid?: string | null;
  tableName?: string;
  query?: string;
  scannedRows?: number;
};

export type SqlProjectionKind = 'explicit-graph' | 'explicit-pairs' | 'tabular-entities' | 'empty';

export type SqlProjectionResult = AtgGraphInput & {
  meta: {
    projectionKind: SqlProjectionKind;
    rowCount: number;
    nodeCount: number;
    edgeCount: number;
    truncated: boolean;
    query: string | null;
    basisCid: string | null;
    declaration: string;
  };
};

export const SQL_PROJECTION_DECLARATION = 'Deterministic SQL-row projection into ATG graph input (nodes from entity columns, edges from pair/foreign-key columns; not a proof)' as const;
export const SQL_PROJECTION_MAX_NODES = 500 as const;
export const SQL_PROJECTION_MAX_EDGES = 2000 as const;

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function cellText(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v.trim() ? v : null;
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  return null;
}
function labelOf(row: Record<string, unknown>, fallback: string): string {
  for (const k of ['label', 'name', 'title', 'subject', 'id']) {
    const v = cellText(row[k]);
    if (v) return v.length > 120 ? v.slice(0, 119) + '\u2026' : v;
  }
  return fallback;
}
function kindOf(row: Record<string, unknown>): string {
  const direct = cellText(row['kind']) ?? cellText(row['layer']);
  if (direct === 'connector' || direct === 'object-type' || direct === 'fact' || direct === 'join' || direct === 'subject' || direct === 'rdf-subject') return direct;
  const t = cellText(row['ontology_type']) ?? cellText(row['object_type']) ?? cellText(row['type']);
  if (t === 'connector') return 'connector';
  if (t) return 'object-type';
  return 'other';
}
function layerOf(row: Record<string, unknown>, kind: string): string {
  return cellText(row['layer']) ?? kind;
}

const ID_COLS = ['id', 'eid', 'rid', 'pk', 'key'];
const LABEL_COLS = ['label', 'name', 'title'];
// Columns that describe an edge when present alongside source/target pairs.
const SOURCE_COLS = ['source_id', 'source', 'from', 'src_id', 'subject'];
const TARGET_COLS = ['target_id', 'target', 'to', 'dst_id', 'object'];
// Foreign-key style columns: <prefix>_id referencing another entity id.
const FK_RE = /^(.+)_id$/;

function pickCol(cols: readonly string[], candidates: readonly string[]): string | null {
  const lower = new Map(cols.map((c) => [c.toLowerCase(), c] as const));
  for (const cand of candidates) {
    const hit = lower.get(cand.toLowerCase());
    if (hit) return hit;
  }
  return null;
}

/**
 * Project arbitrary Ontology SQL rows into AtgGraphInput.
 * - Explicit graph queries (id/label/kind + source_id/target_id, or
 *   subject/predicate/object triples) produce faithful nodes and edges.
 * - General tabular queries produce one node per distinct primary/entity
 *   value plus edges from categorical/foreign-key columns to the shared
 *   category nodes they reference. Ordering is fully deterministic.
 */
export function projectSqlRowsToAtgGraph(
  input: SqlResultRows,
  meta: SqlProjectionMeta = {},
): SqlProjectionResult {
  const columns = [...(input.columns ?? [])];
  const rows = (input.rows ?? []).filter((r) => isRecord(r)) as Record<string, unknown>[];
  const query = meta.query ?? null;
  const basisCid = meta.basisCid ?? null;
  const nodes = new Map<string, Record<string, unknown>>();
  const edges: Record<string, unknown>[] = [];
  const seenEdge = new Set<string>();
  let truncated = false;
  const addNode = (id: string, label: string, kind: string, layer: string, nodeMeta: Record<string, unknown>) => {
    if (!id) return null;
    const existing = nodes.get(id);
    if (existing) return existing;
    if (nodes.size >= SQL_PROJECTION_MAX_NODES) { truncated = true; return null; }
    const node: Record<string, unknown> = { id, label, kind, layer, meta: { ...nodeMeta, ...(meta.tableName ? { table: meta.tableName } : {}) } };
    nodes.set(id, node);
    return node;
  };
  const addEdge = (from: string, to: string, kind: string, label: string, edgeMeta: Record<string, unknown>) => {
    if (!from || !to || from === to) return;
    const key = from + '\u0000' + to + '\u0000' + kind;
    if (seenEdge.has(key)) return;
    if (edges.length >= SQL_PROJECTION_MAX_EDGES) { truncated = true; return; }
    seenEdge.add(key);
    edges.push({ id: 'sql-e' + edges.length, from, to, kind, label, meta: edgeMeta });
  };
  if (rows.length === 0) {
    return graphResult(nodes, edges, 'empty', 0, truncated, query, basisCid);
  }
  const idCol = pickCol(columns, ID_COLS);
  const labelCol = pickCol(columns, LABEL_COLS);
  const srcCol = pickCol(columns, SOURCE_COLS);
  const tgtCol = pickCol(columns, TARGET_COLS);
  const predCol = pickCol(columns, ['predicate', 'relation', 'rel']);
  const hasExplicitPairs = !!(srcCol && tgtCol && srcCol !== tgtCol);
  // subject/predicate/object triples are quads rows: predicate labels edges,
  // subject/object become rdf-subject nodes. Handled by the pair path when
  // subject/object map to SOURCE/TARGET columns.
  const deterministicRows = [...rows].sort((a, b) => {
    const ka = idCol ? String(cellText(a[idCol]) ?? '') : '';
    const kb = idCol ? String(cellText(b[idCol]) ?? '') : '';
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  let kind: SqlProjectionKind = 'tabular-entities';
  if (hasExplicitPairs) {
    kind = srcCol === 'subject' || columns.some((c) => c.toLowerCase() === 'predicate') ? 'explicit-pairs' : 'explicit-graph';
    for (const row of deterministicRows) {
      const from = cellText(row[srcCol!]);
      const to = cellText(row[tgtCol!]);
      const pred = predCol ? cellText(row[predCol]) : null;
      if (from) addNode(from, cellText(row['label']) ?? labelOf(row, from), pred && (row['subject'] !== undefined) ? 'rdf-subject' : kindOf(row), from === row[srcCol] ? 'subject' : layerOf(row, kindOf(row)), { sqlSource: 'pair-source', ...(row['wiki_href'] !== undefined ? { wiki_href: row['wiki_href'] } : {}), ...(row['entity_count'] !== undefined ? { entity_count: row['entity_count'] } : {}), ...(row['queryability'] !== undefined ? { queryability: row['queryability'] } : {}) });
      if (to) addNode(to, cellText(row['target_label']) ?? labelOf(row, to), pred && (row['subject'] !== undefined) ? 'rdf-subject' : kindOf(row), 'subject', { sqlSource: 'pair-target', ...(row['target_wiki_href'] !== undefined ? { wiki_href: row['target_wiki_href'] } : row['wiki_href'] !== undefined ? { wiki_href: row['wiki_href'] } : {}) });
      if (from && to) addEdge(from, to, pred ?? cellText(row['kind']) ?? 'sql-edge', pred ?? '', { sqlSource: srcCol });
      // A row may also carry its own entity id (e.g. ontology_facts.id).
      const selfId = idCol ? cellText(row[idCol]) : null;
      if (selfId && selfId !== from && selfId !== to) {
        addNode(selfId, labelOf(row, selfId), kindOf(row), layerOf(row, kindOf(row)), { sqlSource: 'pair-row', ...(row['wiki_href'] !== undefined ? { wiki_href: row['wiki_href'] } : {}) });
      }
    }
  } else {
    // General tabular projection: entity node per row (pk/first column),
    // plus a node per distinct categorical/foreign-key value with an edge
    // from the row entity to that category node.
    const entityCol = idCol ?? columns[0] ?? null;
    const fkCols = columns.filter((c) => c !== entityCol && FK_RE.test(c));
    const catCols = columns.filter((c) => c !== entityCol && !fkCols.includes(c) && (cellText(rows[0]?.[c]) !== null));
    for (let i = 0; i < deterministicRows.length; i++) {
      const row = deterministicRows[i]!;
      const entityId = entityCol ? cellText(row[entityCol]) : null;
      const rowId = entityId ?? ('row:' + i);
      const label = labelCol ? (cellText(row[labelCol]) ?? rowId) : (cellText(row[entityCol ?? '']) ?? rowId);
      addNode(rowId, label, kindOf(row), layerOf(row, kindOf(row)), { sqlSource: 'tabular-row', ...(entityCol ? { sqlColumn: entityCol } : {}), ...(row['wiki_href'] !== undefined ? { wiki_href: row['wiki_href'] } : {}), ...(row['entity_count'] !== undefined ? { entity_count: row['entity_count'] } : {}), ...(row['queryability'] !== undefined ? { queryability: row['queryability'] } : {}), ...(row['lifecycle'] !== undefined ? { lifecycle: row['lifecycle'] } : {}), ...(row['rid'] !== undefined ? { rid: row['rid'] } : {}), ...(row['x'] !== undefined && row['y'] !== undefined ? { x: row['x'], y: row['y'] } : {}) });
      for (const col of [...fkCols, ...catCols]) {
        const v = cellText(row[col]);
        if (!v || v === rowId) continue;
        const catId = col + ':' + v;
        const catLabel = v.length > 80 ? v.slice(0, 79) + '\u2026' : v;
        addNode(catId, catLabel, 'other', col, { sqlSource: 'tabular-category', sqlColumn: col });
        addEdge(rowId, catId, FK_RE.test(col) ? 'sql-fk' : 'sql-category', col, { sqlColumn: col });
      }
    }
  }
  return graphResult(nodes, edges, kind, rows.length, truncated, query, basisCid);
}

function graphResult(nodes: Map<string, Record<string, unknown>>, edges: Record<string, unknown>[], kind: SqlProjectionKind, rowCount: number, truncated: boolean, query: string | null, basisCid: string | null): SqlProjectionResult {
  const sortedNodes = [...nodes.values()].sort((a, b) => String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0);
  return {
    schema: 'yataverse.ontology.sql-projection/v1',
    basisCid: basisCid ?? undefined,
    nodes: sortedNodes,
    edges,
    layers: [...new Set(sortedNodes.map((n) => String(n.layer ?? 'other')))].sort(),
    meta: {
      projectionKind: kind,
      rowCount,
      nodeCount: sortedNodes.length,
      edgeCount: edges.length,
      truncated,
      query,
      basisCid,
      declaration: SQL_PROJECTION_DECLARATION,
    },
  };
}

// ---- AWAI-4640 curated presets (real tables only) ----
export type SqlPreset = { id: string; label: string; sql: string; description: string };
export const SQL_PRESET_QUERIES: readonly SqlPreset[] = Object.freeze([
  { id: 'entities-provenance', label: 'All Ontology Entities & Provenance', sql: 'SELECT id, ontology_type, ontology_source, status, title, name, agency_id, jurisdiction, amount FROM ontology_facts ORDER BY ontology_type, id LIMIT 250', description: 'Default Orbit query: every fact row with provenance columns.' },
  { id: 'connectors-object-types', label: 'Connectors x Object Types', sql: 'SELECT id, name, object_type, status FROM ontology_connectors ORDER BY id LIMIT 250', description: 'Registry connectors with their object types.' },
  { id: 'facts-graph', label: 'Facts Graph (subject/predicate/object)', sql: "SELECT subject, predicate, object FROM ontology_quads ORDER BY subject, predicate, object LIMIT 500", description: 'RDF triple view: predicates become edges.' },
  { id: 'join-coverage', label: 'Join Coverage (tender x agency)', sql: 'SELECT tender_id, tender_status, tender_title, agency_name, tender_agency_id FROM tender_with_agency ORDER BY tender_id LIMIT 250', description: 'Materialized tender-agency join rows.' },
  { id: 'recent-facts', label: 'Recent / High-Value Facts', sql: 'SELECT id, ontology_type, ontology_source, ontology_fetched_at, ontology_confidence, amount FROM ontology_facts ORDER BY ontology_confidence DESC, id ASC LIMIT 250', description: 'Facts ordered by confidence.' },
] as const);
export function sqlPresetById(id: string): SqlPreset | null { return SQL_PRESET_QUERIES.find((p) => p.id === id) ?? null; }
export function defaultSqlPreset(): SqlPreset { return SQL_PRESET_QUERIES[0]!; }


// ---- AWAI-4640 DesignDecision: client-side SQL runtime ----
export const CLIENT_SQL_RUNTIME_DECISION_ID = 'yataverse.viewer.client-side-sql-runtime' as const;
export const CLIENT_SQL_SCOPE = 'codex:AWAI-4640' as const;
export function clientSideSqlRuntimeDecision(): PositionMapDesignDecision {
  const table = {
    'a-web-worker-pure-ts-sql-car-range': { 'verified-goal-throughput': 9, reversibility: 9, 'canonical-source-alignment': 10, 'impact-containment': 9, 'operational-simplicity': 6, 'cost-performance': 10 },
    'b-server-side-ontology-sql-only': { 'verified-goal-throughput': 5, reversibility: 7, 'canonical-source-alignment': 8, 'impact-containment': 4, 'operational-simplicity': 8, 'cost-performance': 3 },
    'c-wasm-duckdb-external-dep': { 'verified-goal-throughput': 6, reversibility: 3, 'canonical-source-alignment': 2, 'impact-containment': 5, 'operational-simplicity': 3, 'cost-performance': 4 },
  };
  const evidence: Record<string, string> = {
    'verified-goal-throughput': 'browser Web Worker runs the canonical executeSql engine against immutable snapshot bytes fetched once (or public CARv2 Range pages), so every Orbit query is verified locally with 0 server SQL calls',
    reversibility: 'one self-hosted worker bundle plus additive routes; rollback is a revert with no data migration and no Durable Object change',
    'canonical-source-alignment': 'reuses the single canonical src/ontology-sql.mts engine and snapshot-v2 CARv2 reader; no divergent SQL dialect',
    'impact-containment': 'public datasets only; private B2 keys and encrypted packs never reach the browser (fail-closed URL allowlist, credentials omit, HTTPS-only Range)',
    'operational-simplicity': 'no new runtime dependency; esbuild bundle of existing pure TypeScript behind worker-src self CSP',
    'cost-performance': 'server SQL compute drops to zero for the default viewer path; POST /ontology/sql keeps per-request bounds but has no per-IP 429 limiter, so client execution avoids unbounded server CPU risk',
  };
  const criteria = canonicalDesignCriteria();
  const options = [
    { id: 'a-web-worker-pure-ts-sql-car-range', title: 'Reuse canonical SQL + CARv2 inside a browser Web Worker (lazy Range / immutable snapshot fetch, 0 server SQL)' },
    { id: 'b-server-side-ontology-sql-only', title: 'Keep hitting POST /ontology/sql on the Worker (server CPU/cost risk without per-IP 429)' },
    { id: 'c-wasm-duckdb-external-dep', title: 'Bundle WASM DuckDB as a new external runtime dependency' },
  ] as const;
  const scores: PositionMapDesignDecision['scores'] = [];
  for (const o of options) {
    for (const c of criteria) {
      scores.push({ optionId: o.id, criterionId: c.id, score: (table[o.id as keyof typeof table]?.[c.id as keyof (typeof table)[keyof typeof table]] ?? 5) as number, evidence: [evidence[c.id] ?? evidence['verified-goal-throughput']!] });
    }
  }
  const draft: PositionMapDesignDecision = {
    decisionId: CLIENT_SQL_RUNTIME_DECISION_ID,
    question: 'Which runtime should execute Ontology SQL for the /ontology/viewer Orbit (AWAI-4640)?',
    scope: CLIENT_SQL_SCOPE,
    criteriaSetId: POSITION_MAP_CRITERIA_SET_ID,
    criteriaSetVersion: '2026-12-18.2',
    criteria,
    options: options.map((o) => ({ id: o.id, title: o.title, gate: { features: { physicalPresence: false, legalOrContract: false, realMoney: false, thirdPartyImpact: false } } })),
    scores,
    totals: [], ranking: [], chosenOptionId: '',
    gateClass: 'a', gateRoute: 'inside-existing-authority', requiresOwner: false, outcome: 'agent-executes',
    hold: false, secretsLogged: false, mutatesPort8788: false,
    observedAt: '2026-12-21T00:00:00.000Z',
    inputsDigest: '',
    policyRef: {
      repository: 'com-junkawasaki/west-manifest',
      path: 'docs/process-cycle/ontology/design-decision-policy.mts',
      revision: 'origin/main',
      blobSha: POSITION_MAP_CRITERIA_POLICY_BLOB,
      sha256: POSITION_MAP_CRITERIA_POLICY_SHA256,
    },
  };
  const computed = recomputeDesignDecisionFor(draft, { decisionId: CLIENT_SQL_RUNTIME_DECISION_ID, scope: CLIENT_SQL_SCOPE });
  return {
    ...draft,
    totals: computed.totals,
    ranking: computed.ranking,
    chosenOptionId: computed.winner ?? '',
    gateClass: computed.gateClass ?? 'a',
    gateRoute: computed.gateRoute,
    requiresOwner: computed.requiresOwner,
    outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes',
    inputsDigest: computed.inputsDigest,
  };
}
export function recomputeClientSideSqlRuntimeDecision(decision: PositionMapDesignDecision) {
  return recomputeDesignDecisionFor(decision, { decisionId: CLIENT_SQL_RUNTIME_DECISION_ID, scope: CLIENT_SQL_SCOPE });
}

// ---- AWAI-4672 unified catalog-orbit presets + monograph DesignDecision ----
export const MONOGRAPH_TOP_DECISION_ID = 'yataverse.home.information-is-physics-monograph' as const;
export const MONOGRAPH_TOP_SCOPE = 'codex:AWAI-4672' as const;

export function monographTopDesignDecision(): PositionMapDesignDecision {
  const table = {
    'a-editorial-monograph-plus-catalog-3d-presets': { 'verified-goal-throughput': 10, reversibility: 9, 'canonical-source-alignment': 10, 'impact-containment': 9, 'operational-simplicity': 7, 'cost-performance': 10 },
    'b-keep-cluttered-multi-button-home': { 'verified-goal-throughput': 4, reversibility: 7, 'canonical-source-alignment': 5, 'impact-containment': 6, 'operational-simplicity': 6, 'cost-performance': 5 },
    'c-full-webgl-home-dropping-script-none': { 'verified-goal-throughput': 6, reversibility: 4, 'canonical-source-alignment': 3, 'impact-containment': 3, 'operational-simplicity': 4, 'cost-performance': 4 },
  };
  const evidence: Record<string, string> = {
    'verified-goal-throughput': 'monograph top keeps script-src none on / while one-click client-SQL presets load every dynamic catalog domain, bridge, value-chain row and position-map subject into the 3D ATG orbit',
    reversibility: 'revert to previous Worker version or previous home renderer; no Durable Object migration and no data migration',
    'canonical-source-alignment': 'single canonical executeSql engine plus dynamic DOMAIN_CATALOG reads; the 13th domain flows through without editing catalog entries',
    'impact-containment': 'public read-only feeds only; private packs excluded; zero server SQL; CSP contracts preserved on / and viewer',
    'operational-simplicity': 'one home renderer rewrite plus additive worker dataset tables and preset chips; existing SEO and CID flows unchanged',
    'cost-performance': 'zero server SQL compute for orbit queries; static monograph HTML is cacheable and needs no runtime script',
  };
  const criteria = canonicalDesignCriteria();
  const options = [
    { id: 'a-editorial-monograph-plus-catalog-3d-presets', title: 'Editorial monograph top (script-src none) plus 1-click dynamic catalog/bridges/value-chain/position-map client-SQL 3D presets' },
    { id: 'b-keep-cluttered-multi-button-home', title: 'Keep the current cluttered multi-button home with narrow math preview' },
    { id: 'c-full-webgl-home-dropping-script-none', title: 'Full WebGL home dropping the script-src none contract on /' },
  ] as const;
  const scores: PositionMapDesignDecision['scores'] = [];
  for (const o of options) {
    for (const c of criteria) {
      scores.push({ optionId: o.id, criterionId: c.id, score: (table[o.id as keyof typeof table]?.[c.id as keyof (typeof table)[keyof typeof table]] ?? 5) as number, evidence: [evidence[c.id] ?? evidence['verified-goal-throughput']!] });
    }
  }
  const draft: PositionMapDesignDecision = {
    decisionId: MONOGRAPH_TOP_DECISION_ID,
    question: 'How should the Yataverse top page and 1-click catalog orbit be shaped (AWAI-4672)?',
    scope: MONOGRAPH_TOP_SCOPE,
    criteriaSetId: POSITION_MAP_CRITERIA_SET_ID,
    criteriaSetVersion: '2026-12-18.2',
    criteria,
    options: options.map((o) => ({ id: o.id, title: o.title, gate: { features: { physicalPresence: false, legalOrContract: false, realMoney: false, thirdPartyImpact: false } } })),
    scores,
    totals: [], ranking: [], chosenOptionId: '',
    gateClass: 'a', gateRoute: 'inside-existing-authority', requiresOwner: false, outcome: 'agent-executes',
    hold: false, secretsLogged: false, mutatesPort8788: false,
    observedAt: '2026-12-21T00:00:00.000Z',
    inputsDigest: '',
    policyRef: {
      repository: 'com-junkawasaki/west-manifest',
      path: 'docs/process-cycle/ontology/design-decision-policy.mts',
      revision: 'origin/main',
      blobSha: POSITION_MAP_CRITERIA_POLICY_BLOB,
      sha256: POSITION_MAP_CRITERIA_POLICY_SHA256,
    },
  };
  const computed = recomputeDesignDecisionFor(draft, { decisionId: MONOGRAPH_TOP_DECISION_ID, scope: MONOGRAPH_TOP_SCOPE });
  return {
    ...draft,
    totals: computed.totals,
    ranking: computed.ranking,
    chosenOptionId: computed.winner ?? '',
    gateClass: computed.gateClass ?? 'a',
    gateRoute: computed.gateRoute,
    requiresOwner: computed.requiresOwner,
    outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes',
    inputsDigest: computed.inputsDigest,
  };
}
export function recomputeMonographTopDesignDecision(decision: PositionMapDesignDecision) {
  return recomputeDesignDecisionFor(decision, { decisionId: MONOGRAPH_TOP_DECISION_ID, scope: MONOGRAPH_TOP_SCOPE });
}

// ---- AWAI-4672 unified catalog-orbit presets (pure; also used by the worker) ----
export const CATALOG_ORBIT_PRESET_QUERIES: readonly SqlPreset[] = Object.freeze([
  { id: 'catalog-bridges', label: 'Catalog & Bridges', sql: 'SELECT d.id AS source_id, d.display_name AS label, t.id AS target_id, t.display_name AS target_label, b.relation_kind AS predicate, d.wiki_href AS wiki_href, t.wiki_href AS target_wiki_href, d.queryability AS queryability, d.entity_count AS entity_count FROM catalog_domains d JOIN catalog_bridges b ON d.id = b.from_domain JOIN catalog_domains t ON b.to_domain = t.id ORDER BY d.id, b.id LIMIT 250', description: 'All public domains plus cross-domain bridges in one tensor field.' },
  { id: 'wikipedia-hyakka', label: 'Wikipedia Hyakka', sql: "SELECT d.id AS source_id, d.display_name AS label, t.id AS target_id, t.display_name AS target_label, b.relation_kind AS predicate, d.wiki_href AS wiki_href, t.wiki_href AS target_wiki_href, d.queryability AS queryability, d.entity_count AS entity_count FROM catalog_domains d JOIN catalog_bridges b ON d.id = b.from_domain JOIN catalog_domains t ON b.to_domain = t.id WHERE d.id = 'wikipedia-hyakka' OR t.id = 'wikipedia-hyakka' ORDER BY b.id LIMIT 250", description: 'Wikipedia/Wikidata Hyakka cross-domain bridges linked into corporate, medical, and geospatial domains.' },
  { id: 'value-chain', label: 'Value Chain', sql: 'SELECT id, chain_label AS label, provenance_kind AS kind, participant_capture_pct, leakage_usd, lock_in, guardrail_status, wiki_href FROM value_chain_rows ORDER BY id LIMIT 250', description: 'Real value-chain benchmark rows (data != authority).' },
  { id: 'position-map', label: 'Position Map (OaC 6)', sql: 'SELECT id, rid, label, kind, x, y, lifecycle, wiki_href FROM position_map_subjects ORDER BY label, lifecycle LIMIT 250', description: 'Canonical oac-six-ways subjects with accepted/proposed positions.' },
  { id: 'mathematics', label: 'Math Snapshot (CAR)', sql: 'SELECT id, ontology_type, ontology_source, status, title, name FROM ontology_facts ORDER BY ontology_type, id LIMIT 250', description: 'Seeded immutable snapshot CAR facts.' },
] as const);
export function catalogOrbitPresetById(id: string): SqlPreset | null { return CATALOG_ORBIT_PRESET_QUERIES.find((p) => p.id === id) ?? null; }
