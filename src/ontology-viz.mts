// Reusable zero-dependency IPLD / Ontology Visualization Library.
//
// Builds a canonical layered graph model (nodes, edges, layers, joins, coverage) from:
// - Verified IPLD / DAG-CBOR OntologySnapshots (src/ontology.mts)
// - kotoba.ontology / kotoba.ontology.connector provenance metadata
// - EAVT / RDF quads and external join mappings
//
// Renders:
// - Canonical JSON graph model & canonical DAG-CBOR graph encoding (CIDv1 sha2-256)
// - Standalone deterministic, XSS-safe SVG graph
// - Interactive Semantic HTML5 Ontology Viewer (SVG + Node Inspector + SQL/SPARQL Console + Join Coverage)
// - Yataverse root landing page with immediate Ontology Viewer entry
//
// Zero external UI frameworks; pure semantic HTML5 + minimal inline CSS/JS; read-only & fail-closed.

import { cidFor, parseCid, CODEC_DAG_CBOR, SHA2_256 } from './cid.mts';
import { encodeDagCbor } from './dag-cbor.mts';
import {
  buildOntologySnapshot,
  toDagCborSafe,
  normalizeKeyword,
  clampLimit,
  compareCodeUnits,
  assertSafeKey,
  OntologyError,
} from './ontology.mts';
import { buildAtgLayout, ATG_LAYOUT_DECLARATION } from '../ontology/atg-layout/atg-layout.mts';
import { DOMAIN_CATALOG, getDomainEntry } from '../ontology/catalog/domain-catalog.mts';

export const ONTOLOGY_GRAPH_SCHEMA = 'yataverse.ontology.graph/v1';
export const MAX_GRAPH_NODES = 500;
export const ENDPOINT_PATH_PATTERN = /^\/[A-Za-z0-9/_-]*$/;

/** Validate an internal relative endpoint path (prevents open-redirect / javascript: injection). */
export function assertSafeEndpointPath(pathValue, name) {
  if (typeof pathValue !== 'string' || !ENDPOINT_PATH_PATTERN.test(pathValue) || pathValue.includes('//')) {
    throw new OntologyError('invalid-endpoint-path', `${name} must match /^\\/[A-Za-z0-9\\/_-]*$/`);
  }
  return pathValue;
}

/** XML / HTML attribute and text escaping for XSS-safe SVG and HTML rendering. */
export function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Escape JSON embedded inside <script type="application/json"> (XSS + JS line-separator safe). */
export function safeJsonScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Static inline viewer script exported verbatim so HTTP servers can compute its exact
 * CSP SHA-256 digest (`script-src 'sha256-...'`) without using `'unsafe-inline'`.
 */
export const VIEWER_CLIENT_SCRIPT = `
    (function () {
      var meta = JSON.parse(document.getElementById('yataverse-semantic-schema').textContent);
      var stateEl = document.getElementById('yataverse-screen-state');
      var screenState = stateEl ? JSON.parse(stateEl.textContent) : {
        screenId: 'yataverse.ontology.viewer',
        status: 'ready',
        basisCid: meta.basisCid,
        activeTab: 'graph',
        selectedNodeId: null,
        ops: (meta.schema && meta.schema.operations ? meta.schema.operations.map(function (o) { return o.operation; }) : []),
      };
      var nodesById = Object.create(null);
      (meta.graph.nodes || []).forEach(function (n) { nodesById[n.id] = n; });
      var edges = meta.graph.edges || [];

      function syncScreenState(patch) {
        if (patch) {
          Object.keys(patch).forEach(function (k) { screenState[k] = patch[k]; });
        }
        document.body.setAttribute('data-screen-id', String(screenState.screenId || ''));
        document.body.setAttribute('data-status', String(screenState.status || ''));
        document.body.setAttribute('data-active-tab', String(screenState.activeTab || ''));
        document.body.setAttribute('data-selected-node-id', String(screenState.selectedNodeId || ''));
        document.body.setAttribute('data-active-layers', Array.isArray(screenState.activeLayers) ? screenState.activeLayers.join(',') : '');
        if (stateEl) stateEl.textContent = JSON.stringify(screenState);
      }

      var layerBoxes = Array.prototype.slice.call(document.querySelectorAll('[data-layer-toggle]'));
      function applyLayerFilter(activeList) {
        var activeSet = Object.create(null);
        activeList.forEach(function (id) { activeSet[id] = true; });
        var visibleNodeIds = Object.create(null);
        var visibleNodeCount = 0;
        document.querySelectorAll('.yv-node').forEach(function (el) {
          var layer = el.getAttribute('data-layer');
          var show = Boolean(activeSet[layer]);
          el.style.display = show ? '' : 'none';
          if (show) {
            visibleNodeIds[el.getAttribute('data-node-id')] = true;
            visibleNodeCount += 1;
          }
        });
        var visibleEdgeCount = 0;
        edges.forEach(function (e) {
          var show = Boolean(visibleNodeIds[e.from] && visibleNodeIds[e.to]);
          document.querySelectorAll('[data-edge-id="' + e.id + '"]').forEach(function (el) {
            el.style.display = show ? '' : 'none';
          });
          if (show) visibleEdgeCount += 1;
        });
        layerBoxes.forEach(function (cb) { cb.checked = Boolean(activeSet[cb.getAttribute('data-layer-toggle')]); });
        var nextSelected = screenState.selectedNodeId && visibleNodeIds[screenState.selectedNodeId] ? screenState.selectedNodeId : null;
        if (!nextSelected) {
          document.getElementById('yv-inspector-summary').textContent = visibleNodeCount === 0
            ? 'No active layers selected (0 nodes, 0 edges).'
            : 'Select any connector, object type, or fact node in the graph.';
          document.getElementById('yv-inspector-json').textContent = '{}';
        }
        syncScreenState({ activeLayers: activeList, visibleNodeCount: visibleNodeCount, visibleEdgeCount: visibleEdgeCount, selectedNodeId: nextSelected });
      }

      if (layerBoxes.length) {
        layerBoxes.forEach(function (cb) {
          cb.addEventListener('change', function () {
            var selected = layerBoxes.filter(function (b) { return b.checked; }).map(function (b) { return b.getAttribute('data-layer-toggle'); });
            applyLayerFilter(selected);
          });
        });
        var allBtn = document.getElementById('yv-layers-all');
        var clearBtn = document.getElementById('yv-layers-clear');
        if (allBtn) allBtn.addEventListener('click', function () {
          applyLayerFilter(layerBoxes.map(function (b) { return b.getAttribute('data-layer-toggle'); }));
        });
        if (clearBtn) clearBtn.addEventListener('click', function () { applyLayerFilter([]); });
      }

      var tabs = Array.prototype.slice.call(document.querySelectorAll('[role="tab"]'));
      var panels = Array.prototype.slice.call(document.querySelectorAll('[role="tabpanel"]'));

      function activateTab(tabName, shouldFocus) {
        tabs.forEach(function (t) {
          var active = t.getAttribute('data-tab') === tabName;
          t.setAttribute('aria-selected', active ? 'true' : 'false');
          t.setAttribute('tabindex', active ? '0' : '-1');
          if (active && shouldFocus) t.focus();
        });
        panels.forEach(function (p) {
          var active = p.getAttribute('data-tab-panel') === tabName;
          p.hidden = !active;
        });
        syncScreenState({ activeTab: tabName });
      }

      var tablist = document.getElementById('yv-tablist');
      if (tablist && tabs.length) {
        tabs.forEach(function (t) {
          t.addEventListener('click', function () { activateTab(t.getAttribute('data-tab'), false); });
        });
        tablist.addEventListener('keydown', function (ev) {
          var idx = tabs.indexOf(document.activeElement);
          if (idx < 0) return;
          var nextIdx = idx;
          if (ev.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
          else if (ev.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
          else if (ev.key === 'Home') nextIdx = 0;
          else if (ev.key === 'End') nextIdx = tabs.length - 1;
          else return;
          ev.preventDefault();
          activateTab(tabs[nextIdx].getAttribute('data-tab'), true);
        });
      }

      function showNode(id) {
        var n = Object.prototype.hasOwnProperty.call(nodesById, id) ? nodesById[id] : null;
        if (!n) return;
        document.querySelectorAll('.yv-node').forEach(function (el) {
          el.setAttribute('data-selected', el.getAttribute('data-node-id') === id ? 'true' : 'false');
        });
        var rel = edges.filter(function (e) { return e.from === id || e.to === id; });
        document.getElementById('yv-inspector-summary').textContent = n.layer + ' · ' + n.label + ' (' + rel.length + ' edges)';
        document.getElementById('yv-inspector-json').textContent = JSON.stringify({ node: n, edges: rel }, null, 2);
        syncScreenState({ selectedNodeId: id });
      }

      document.querySelectorAll('.yv-node').forEach(function (el) {
        el.addEventListener('click', function () { showNode(el.getAttribute('data-node-id')); });
        el.addEventListener('keydown', function (ev) {
          if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); showNode(el.getAttribute('data-node-id')); }
        });
      });
      if (meta.graph.nodes && meta.graph.nodes.length > 0) showNode(meta.graph.nodes[0].id);
      syncScreenState({ status: 'ready' });

      function renderResultTable(container, columns, rows) {
        container.textContent = '';
        if (!Array.isArray(rows) || rows.length === 0) return;
        var cols = Array.isArray(columns) && columns.length ? columns : Object.keys(rows[0]);
        var table = document.createElement('table');
        var thead = document.createElement('thead');
        var trHead = document.createElement('tr');
        cols.forEach(function (c) { var th = document.createElement('th'); th.textContent = c; trHead.appendChild(th); });
        thead.appendChild(trHead);
        table.appendChild(thead);
        var tbody = document.createElement('tbody');
        rows.slice(0, 100).forEach(function (r) {
          var tr = document.createElement('tr');
          cols.forEach(function (c) {
            var td = document.createElement('td');
            td.textContent = r[c] === null || r[c] === undefined ? '' : String(r[c]);
            tr.appendChild(td);
          });
          tbody.appendChild(tr);
        });
        table.appendChild(tbody);
        container.appendChild(table);
      }

      function bindConsole(formId, inputId, tableId, outId, endpoint, op) {
        var form = document.getElementById(formId);
        var input = document.getElementById(inputId);
        var tableEl = document.getElementById(tableId);
        var out = document.getElementById(outId);
        if (!form) return;
        form.addEventListener('submit', async function (ev) {
          ev.preventDefault();
          syncScreenState({ status: 'running' });
          out.textContent = 'Running ' + op + '...';
          try {
            var payload = { query: input.value };
            if (!meta.isSeededDefault) payload.basisCid = meta.basisCid;
            var res = await fetch(endpoint, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(payload),
            });
            var data = await res.json();
            if (data && data.result && Array.isArray(data.result.rows)) {
              renderResultTable(tableEl, data.result.columns || data.result.variables, data.result.rows);
            } else {
              tableEl.textContent = '';
            }
            out.textContent = JSON.stringify(data, null, 2);
            syncScreenState({ status: res.ok ? 'ready' : 'error' });
          } catch (err) {
            out.textContent = 'Error: ' + String(err);
            syncScreenState({ status: 'error' });
          }
        });
      }

      bindConsole('yv-sql-form', 'yv-sql-input', 'yv-sql-table', 'yv-sql-out', meta.sqlEndpoint, 'ontology.query_sql');
      bindConsole('yv-sparql-form', 'yv-sparql-input', 'yv-sparql-table', 'yv-sparql-out', meta.sparqlEndpoint, 'ontology.query_sparql');
    })();
  `;

/**
 * Deterministic seeded default ontology snapshot using kotoba.ontology (:tender)
 * and kotoba.ontology.connector (:jp.kkj, :jp.geps) + agency external join mapping.
 */
let cachedDefaultSnapshot = null;
export function createDefaultOntologySnapshot() {
  if (cachedDefaultSnapshot) return cachedDefaultSnapshot;
  cachedDefaultSnapshot = buildOntologySnapshot({
    id: 'yataverse-seeded-kotoba-ontology',
    createdAt: '2026-11-27T00:00:00Z',
    objectTypes: [
      {
        id: 'agency',
        name: 'Procurement Agency',
        attributes: { name: 'string', jurisdiction: 'keyword' },
        key: ['name'],
      },
    ],
    connectors: [
      {
        id: 'jp.agencies',
        name: 'Japan Public Agency Registry',
        objectType: 'agency',
        status: 'implemented',
      },
    ],
    facts: [
      {
        id: 'kkj-2026-001',
        connectorId: 'jp.kkj',
        status: 'open',
        title: 'Content-Addressed Archive Gateway Pilot',
        agency_id: 'ag-digital',
        jurisdiction: 'jp-national',
        amount: 12000000,
        'ontology/fetched-at': '2026-11-27T00:00:00Z',
        'ontology/confidence': 0.96,
      },
      {
        id: 'geps-2026-042',
        connectorId: 'jp.geps',
        status: 'awarded',
        title: 'Municipal Open-Data Catalog Federation',
        agency_id: 'ag-tokyo',
        jurisdiction: 'jp-tokyo',
        amount: 8500000,
        'ontology/fetched-at': '2026-11-27T00:00:00Z',
        'ontology/confidence': 0.92,
      },
      {
        id: 'ag-digital',
        connectorId: 'jp.agencies',
        name: 'Digital Agency',
        jurisdiction: 'jp-national',
      },
      {
        id: 'ag-tokyo',
        connectorId: 'jp.agencies',
        name: 'Tokyo Metropolitan Government',
        jurisdiction: 'jp-tokyo',
      },
    ],
    joinMappings: [
      {
        name: 'tender_with_agency',
        leftType: 'tender',
        rightType: 'agency',
        leftKey: 'agency_id',
        rightKey: 'id',
        kind: 'inner',
      },
    ],
  });
  return cachedDefaultSnapshot;
}

/** Compute external join coverage rows and summary statistics for a snapshot. */
export function computeJoinCoverage(snapshot) {
  const joins = [];
  for (const j of snapshot.joinMappings ?? []) {
    const leftRows = snapshot.tables?.get(j.leftType.toLowerCase())?.rows ?? [];
    const rightRows = snapshot.tables?.get(j.rightType.toLowerCase())?.rows ?? [];
    const lk = j.leftKey.replace(/[./-]/g, '_');
    const rk = j.rightKey.replace(/[./-]/g, '_');
    const rightCounts = new Map();
    for (const r of rightRows) {
      if (r[rk] !== undefined && r[rk] !== null) {
        const k = String(r[rk]);
        rightCounts.set(k, (rightCounts.get(k) ?? 0) + 1);
      }
    }
    let matchedLeft = 0;
    let matchedRows = 0;
    for (const l of leftRows) {
      if (l[lk] !== undefined && l[lk] !== null) {
        const cnt = rightCounts.get(String(l[lk])) ?? 0;
        if (cnt > 0) {
          matchedLeft += 1;
          matchedRows += cnt;
        }
      }
    }
    const coverageRatio = leftRows.length > 0 ? Math.round((matchedLeft / leftRows.length) * 1000) / 1000 : 0;
    joins.push({
      name: j.name,
      leftType: j.leftType,
      rightType: j.rightType,
      leftKey: j.leftKey,
      rightKey: j.rightKey,
      kind: j.kind,
      leftCount: leftRows.length,
      rightCount: rightRows.length,
      matchedLeft,
      matchedRows,
      coverageRatio,
    });
  }
  return joins;
}

/**
 * Build the canonical layered ontology graph model (`nodes`, `edges`, `layers`, `joins`, `coverage`).
 * Pure function, deterministic ordering, bounded by `maxNodes` (1..500) and `maxEdges = maxNodes * 8`.
 */
export function buildOntologyGraph(snapshot, { maxNodes = 64, maxEdges, includeRdfSubjects = false, activeLayers } = {}) {
  const boundNodes = clampLimit(maxNodes, 64, MAX_GRAPH_NODES, 'maxNodes', OntologyError);
  const hardMaxEdges = boundNodes * 8;
  const boundEdges = maxEdges === undefined
    ? hardMaxEdges
    : clampLimit(maxEdges, hardMaxEdges, hardMaxEdges, 'maxEdges', OntologyError);

  let activeLayerSet = null;
  if (activeLayers !== undefined && activeLayers !== null) {
    if (!Array.isArray(activeLayers) || !activeLayers.every((x) => typeof x === 'string')) {
      throw new OntologyError('invalid-active-layers', 'activeLayers must be an array of layer ids');
    }
    activeLayerSet = new Set(activeLayers);
  }

  const nodes = [];
  const edges = [];
  const nodeMap = new Map();
  let edgesTruncated = false;

  const addNode = (id, label, layer, meta = {}) => {
    if (activeLayerSet !== null && !activeLayerSet.has(layer)) return false;
    if (nodeMap.has(id) || nodes.length >= boundNodes) return false;
    const node = { id, label, kind: layer, layer, meta };
    nodeMap.set(id, node);
    nodes.push(node);
    return true;
  };

  let edgeSeq = 0;
  const addEdge = (from, to, label, kind, meta = {}) => {
    if (!nodeMap.has(from) || !nodeMap.has(to)) return false;
    if (edges.length >= boundEdges) {
      edgesTruncated = true;
      return false;
    }
    edges.push({ id: `e${++edgeSeq}`, from, to, label, kind, meta });
    return true;
  };

  // Canonical UTF-16 code-unit input ordering (independent of caller array order & locale):
  // connectors by id, objectTypes by id, facts by (ontology/type, id), joins by name.
  const sortedConnectors = [...snapshot.registry.connectors].sort((a, b) => compareCodeUnits(a.id, b.id));
  const sortedObjectTypes = [...snapshot.registry.objectTypes].sort((a, b) => compareCodeUnits(a.id, b.id));
  const sortedFacts = [...snapshot.facts].sort((a, b) => {
    const t = compareCodeUnits(a['ontology/type'], b['ontology/type']);
    return t !== 0 ? t : compareCodeUnits(a.id, b.id);
  });

  // Layer 1: Connectors
  for (const c of sortedConnectors) {
    addNode(`connector:${c.id}`, c.id, 'connector', {
      name: c.name,
      objectType: c.objectType,
      status: c.status,
      ...(c.repo ? { repo: c.repo } : {}),
    });
  }

  // Layer 2: Object Types
  for (const t of sortedObjectTypes) {
    addNode(`type:${t.id}`, t.id, 'object-type', {
      name: t.name,
      requiredAttributes: Object.keys(t.attributes).sort(compareCodeUnits),
      key: t.key,
    });
  }

  // Connector -> ObjectType provenance edges
  for (const c of sortedConnectors) {
    addEdge(`connector:${c.id}`, `type:${c.objectType}`, 'produces', 'provenance', {
      connectorId: c.id,
      objectType: c.objectType,
    });
  }

  // External join coverage + ObjectType <-> ObjectType join edges
  const joins = computeJoinCoverage(snapshot).sort((a, b) => compareCodeUnits(a.name, b.name));
  for (const j of joins) {
    addEdge(`type:${j.leftType}`, `type:${j.rightType}`, `${j.name} (${j.leftKey}=${j.rightKey})`, 'join', {
      joinName: j.name,
      kind: j.kind,
      matchedRows: j.matchedRows,
      coverageRatio: j.coverageRatio,
    });
  }

  // Layer 3: Facts (only keep references to facts actually added into nodeMap)
  const includedFacts = [];
  for (const f of sortedFacts) {
    if (nodes.length >= boundNodes) break;
    const typeId = f['ontology/type'];
    const nid = `fact:${typeId}:${f.id}`;
    const added = addNode(nid, `${typeId}:${f.id}`, 'fact', {
      id: f.id,
      'ontology/type': typeId,
      'ontology/source': f['ontology/source'],
      ...(f['ontology/fetched-at'] ? { 'ontology/fetched-at': f['ontology/fetched-at'] } : {}),
      ...(f['ontology/confidence'] !== undefined ? { 'ontology/confidence': f['ontology/confidence'] } : {}),
      ...(f.status !== undefined ? { status: f.status } : {}),
      ...(f.title !== undefined ? { title: f.title } : {}),
      ...(f.name !== undefined ? { name: f.name } : {}),
      ...(f.jurisdiction !== undefined ? { jurisdiction: f.jurisdiction } : {}),
      ...(f.amount !== undefined ? { amount: f.amount } : {}),
    });
    if (added) {
      includedFacts.push(f);
      addEdge(nid, `type:${typeId}`, 'ontology/type', 'instance', { source: f['ontology/source'] });
      addEdge(nid, `connector:${f['ontology/source']}`, 'ontology/source', 'provenance', { source: f['ontology/source'] });
    }
  }

  // Fact-to-fact join instance edges ONLY between facts already inside nodeMap, capped by boundEdges
  for (const j of joins) {
    if (edges.length >= boundEdges) { edgesTruncated = true; break; }
    const leftFacts = includedFacts.filter((f) => f['ontology/type'] === j.leftType);
    const rightByKey = new Map();
    for (const rf of includedFacts) {
      if (rf['ontology/type'] !== j.rightType) continue;
      const val = rf[j.rightKey];
      if (val !== undefined && val !== null) {
        const k = String(val);
        const list = rightByKey.get(k) ?? [];
        list.push(rf);
        rightByKey.set(k, list);
      }
    }
    for (const lf of leftFacts) {
      if (edges.length >= boundEdges) { edgesTruncated = true; break; }
      const val = lf[j.leftKey];
      if (val === undefined || val === null) continue;
      const matches = rightByKey.get(String(val)) ?? [];
      for (const rf of matches) {
        if (!addEdge(
          `fact:${j.leftType}:${lf.id}`,
          `fact:${j.rightType}:${rf.id}`,
          j.name,
          'join-instance',
          { leftKey: j.leftKey, rightKey: j.rightKey },
        )) {
          break;
        }
      }
    }
  }

  // Optional Layer 4: Standalone RDF quad subjects
  if (includeRdfSubjects) {
    const basePrefix = `${snapshot.baseIri}entity/`;
    const seenSubj = new Set();
    for (const q of snapshot.quads) {
      if (nodes.length >= boundNodes) break;
      const sv = q.subject.value;
      if (sv.startsWith(basePrefix) || seenSubj.has(sv)) continue;
      seenSubj.add(sv);
      addNode(`rdf:${sv}`, sv.split(/[#/:]/).filter(Boolean).slice(-1)[0] || sv, 'rdf-subject', {
        iri: sv,
        rdfType: q.subject.rdfType,
      });
    }
  }

  // Null-prototype accumulators (prototype-pollution safe) converted to clean plain objects
  const byConnectorMap = Object.create(null);
  const byObjectTypeMap = Object.create(null);
  const byJurisdictionMap = Object.create(null);
  for (const f of snapshot.facts) {
    const src = normalizeKeyword(f['ontology/source']) ?? 'unknown';
    const tp = normalizeKeyword(f['ontology/type']) ?? 'unknown';
    byConnectorMap[src] = (byConnectorMap[src] ?? 0) + 1;
    byObjectTypeMap[tp] = (byObjectTypeMap[tp] ?? 0) + 1;
    if (f.jurisdiction !== undefined && f.jurisdiction !== null) {
      const jur = normalizeKeyword(String(f.jurisdiction)) ?? String(f.jurisdiction);
      byJurisdictionMap[jur] = (byJurisdictionMap[jur] ?? 0) + 1;
    }
  }
  const toPlain = (nullProto) => Object.assign({}, nullProto);

  const layerCounts = { connector: 0, 'object-type': 0, fact: 0, 'rdf-subject': 0 };
  for (const n of nodes) layerCounts[n.layer] = (layerCounts[n.layer] ?? 0) + 1;

  const layers = [
    { id: 'connector', label: 'Connectors', order: 0, nodeCount: layerCounts.connector },
    { id: 'object-type', label: 'Object Types', order: 1, nodeCount: layerCounts['object-type'] },
    { id: 'fact', label: 'Facts (Provenance-Tagged)', order: 2, nodeCount: layerCounts.fact },
    ...(layerCounts['rdf-subject'] > 0
      ? [{ id: 'rdf-subject', label: 'RDF Subjects', order: 3, nodeCount: layerCounts['rdf-subject'] }]
      : []),
  ];

  const totalCandidates = snapshot.registry.objectTypes.length + snapshot.registry.connectors.length + snapshot.facts.length;
  const truncated = totalCandidates > nodes.length || edgesTruncated;
  return {
    schema: ONTOLOGY_GRAPH_SCHEMA,
    version: 1,
    basisCid: snapshot.basisCid,
    id: snapshot.id,
    stats: snapshot.stats,
    nodeCount: nodes.length,
    meta: {
      id: snapshot.id,
      snapshotSchema: snapshot.schema,
      stats: snapshot.stats,
      nodeCount: nodes.length,
      edgeCount: edges.length,
      layerCount: layers.length,
      truncated,
      edgesTruncated,
    },
    layers,
    nodes,
    edges,
    joins,
    coverage: {
      byConnector: toPlain(byConnectorMap),
      byObjectType: toPlain(byObjectTypeMap),
      byJurisdiction: toPlain(byJurisdictionMap),
      totalJoins: joins.length,
      totalMatchedJoinRows: joins.reduce((s, j) => s + j.matchedRows, 0),
    },
    truncated,
    edgesTruncated,
  };
}

/**
 * Strip the outer self-referential `graphCid` envelope field (if present) so the canonical
 * DAG-CBOR payload hashes the exact `yataverse.ontology.graph/v1` body including array order
 * of `layers`, `nodes`, `edges`, and `joins`.
 */
function canonicalGraphPayload(graph) {
  if (!graph || typeof graph !== 'object' || Array.isArray(graph)) {
    throw new OntologyError('invalid-graph', 'graph must be an object');
  }
  const copy = Object.create(null);
  for (const [k, v] of Object.entries(graph)) {
    assertSafeKey(k, 'graph');
    if (k === 'graphCid') continue;
    copy[k] = v;
  }
  return copy;
}

/**
 * Encode a canonical `yataverse.ontology.graph/v1` object to canonical DAG-CBOR bytes and compute
 * its CIDv1 (`dag-cbor`, `sha2-256`).
 *
 * Canonical contract: array order of `layers`, `nodes`, `edges` (`e1, e2, ..., eN` sequential
 * numeric order), and `joins` is part of the hashed DAG-CBOR byte stream. Any reordering produces
 * different canonical bytes and a different `graphCid`.
 */
export function encodeOntologyGraphDagCbor(graph) {
  const bytes = encodeDagCbor(toDagCborSafe(canonicalGraphPayload(graph)));
  const cid = cidFor(bytes, CODEC_DAG_CBOR);
  return { cid, bytes };
}

/**
 * Verify a `yataverse.ontology.graph/v1` object against its declared `graphCid` (and/or caller
 * `expectedGraphCid`). Fails closed on missing CID, invalid CID shape/codec, schema mismatch,
 * or digest mismatch (including any array reordering such as `e1, e10, ...` vs `e1, e2, ...`).
 *
 * Distinguishes `graphVerification` (verified against canonical DAG-CBOR of the graph body) from
 * `basisVerification` (the underlying `basisCid` snapshot block closure is NOT verified here
 * unless the caller separately verified it via `verifyOntologySnapshot` and passes `basisVerified: true`).
 */
export function verifyOntologyGraphCid(graph, { expectedGraphCid = null, basisVerified = false } = {}) {
  if (!graph || typeof graph !== 'object' || Array.isArray(graph)) {
    throw new OntologyError('invalid-graph', 'graph must be an object');
  }
  if (graph.schema !== ONTOLOGY_GRAPH_SCHEMA || graph.version !== 1) {
    throw new OntologyError('invalid-graph-schema', String(graph.schema));
  }
  if (!Array.isArray(graph.layers) || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges) || !Array.isArray(graph.joins)) {
    throw new OntologyError('invalid-graph', 'graph requires layers, nodes, edges, and joins arrays');
  }
  const declaredCid = graph.graphCid ?? null;
  if (!declaredCid && !expectedGraphCid) {
    throw new OntologyError('missing-graph-cid', 'graphCid or expectedGraphCid is required for verification');
  }
  const checkCidShape = (c, label) => {
    const parsed = parseCid(c);
    if (!parsed || parsed.version !== 1 || parsed.codec !== CODEC_DAG_CBOR || parsed.hashCode !== SHA2_256) {
      throw new OntologyError('invalid-graph-cid', `${label}: ${String(c)}`);
    }
  };
  if (declaredCid) checkCidShape(declaredCid, 'graphCid');
  if (expectedGraphCid) checkCidShape(expectedGraphCid, 'expectedGraphCid');

  const { cid: computedCid, bytes } = encodeOntologyGraphDagCbor(graph);
  if (declaredCid && declaredCid !== computedCid) {
    throw new OntologyError('graph-cid-mismatch', `declared ${declaredCid} !== computed ${computedCid}`);
  }
  if (expectedGraphCid && expectedGraphCid !== computedCid) {
    throw new OntologyError('graph-cid-mismatch', `expected ${expectedGraphCid} !== computed ${computedCid}`);
  }
  return {
    verified: true,
    graphCidVerified: true,
    basisCidVerified: Boolean(basisVerified),
    verificationScope: basisVerified ? 'graph-and-basis' : 'graph-cid-only',
    graphCid: computedCid,
    basisCid: graph.basisCid ?? null,
    graphVerification: {
      status: 'verified',
      graphCid: computedCid,
      codec: 'dag-cbor',
      hash: 'sha2-256',
    },
    basisVerification: {
      status: basisVerified ? 'verified' : 'unverified-by-graph-check',
      basisCid: graph.basisCid ?? null,
      note: basisVerified
        ? 'Underlying ontology snapshot closure verified separately via verifyOntologySnapshot.'
        : 'verifyOntologyGraphCid verifies graphCid over the graph body only; the underlying basisCid snapshot is not verified by this check.',
    },
    bytes,
    graph,
  };
}

/**
 * Deterministic, standalone, XSS-safe SVG graph renderer for an OntologySnapshot or OntologyGraph.
 * Standalone SVGs omit interactive role="button" / tabindex attributes unless `interactive: true`
 * is explicitly passed by an interactive HTML host.
 * When passed an external `yataverse.ontology.graph/v1` carrying `graphCid` (or `expectedGraphCid`),
 * verifies `graphCid` via `verifyOntologyGraphCid` (fail-closed) before rendering.
 */
export function renderOntologySvg(snapshotOrGraph, { maxNodes = 64, interactive = false, expectedGraphCid = null } = {}) {
  let graph;
  if (snapshotOrGraph?.schema === ONTOLOGY_GRAPH_SCHEMA) {
    if (snapshotOrGraph.graphCid !== undefined || expectedGraphCid !== null) {
      verifyOntologyGraphCid(snapshotOrGraph, { expectedGraphCid });
    }
    graph = snapshotOrGraph;
  } else {
    graph = buildOntologyGraph(snapshotOrGraph, { maxNodes });
    if (expectedGraphCid !== null) {
      verifyOntologyGraphCid(graph, { expectedGraphCid });
    }
  }

  const cols = Object.assign(Object.create(null), { connector: 120, 'object-type': 420, fact: 740, 'rdf-subject': 1020 });
  const hasRdfLayer = graph.nodes.some((n) => n.layer === 'rdf-subject');
  const width = hasRdfLayer ? 1160 : 900;
  const rowsByLayer = Object.assign(Object.create(null), { connector: 0, 'object-type': 0, fact: 0, 'rdf-subject': 0 });
  const positions = new Map();

  for (const n of graph.nodes) {
    const layerKey = typeof n.layer === 'string' ? n.layer : '';
    const row = Object.hasOwn(rowsByLayer, layerKey) ? rowsByLayer[layerKey] : 0;
    rowsByLayer[layerKey] = row + 1;
    const x = Object.hasOwn(cols, layerKey) ? cols[layerKey] : 420;
    positions.set(n.id, { x, y: 74 + row * 68 });
  }

  const maxRows = Math.max(1, ...Object.values(rowsByLayer));
  const height = Math.max(240, 100 + maxRows * 68);

  const palette = Object.assign(Object.create(null), {
    connector: { bg: '#e8f4f8', stroke: '#1d6f8a' },
    'object-type': { bg: '#eef7ea', stroke: '#2f6f3e' },
    fact: { bg: '#f7f3e9', stroke: '#8a6220' },
    'rdf-subject': { bg: '#f3eefd', stroke: '#6d28d9' },
  });

  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Ontology Graph for ${escapeXml(graph.basisCid)}" data-basis-cid="${escapeXml(graph.basisCid)}">`,
    '<defs><marker id="yv-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#5c6670"/></marker></defs>',
    `<rect x="0" y="0" width="${width}" height="${height}" fill="#fafbfc" rx="8"/>`,
  ];

  for (const layer of graph.layers) {
    const lx = (Object.hasOwn(cols, layer.id) ? cols[layer.id] : 420) - 90;
    parts.push(`<text x="${lx}" y="30" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="12" font-weight="600" fill="#334155">${escapeXml(layer.label)} (${layer.nodeCount})</text>`);
  }

  for (const e of graph.edges) {
    const a = positions.get(e.from);
    const b = positions.get(e.to);
    if (!a || !b) continue;
    let x1 = a.x;
    let y1 = a.y;
    let x2 = b.x;
    let y2 = b.y;
    if (a.x < b.x) { x1 += 92; x2 -= 92; }
    else if (a.x > b.x) { x1 -= 92; x2 += 92; }
    else { y1 += a.y < b.y ? 20 : -20; y2 += a.y < b.y ? -20 : 20; }
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2 - 5;
    const isJoin = e.kind === 'join' || e.kind === 'join-instance';
    const stroke = isJoin ? '#2563eb' : '#64748b';
    const dash = isJoin ? ' stroke-dasharray="5,3"' : '';
    parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="1.5"${dash} marker-end="url(#yv-arrow)" data-edge-id="${escapeXml(e.id)}" data-edge-kind="${escapeXml(e.kind)}"/>`);
    parts.push(`<text x="${mx}" y="${my}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" fill="#475569" data-edge-id="${escapeXml(e.id)}">${escapeXml(e.label)}</text>`);
  }

  for (const n of graph.nodes) {
    const p = positions.get(n.id);
    const st = Object.hasOwn(palette, n.layer) ? palette[n.layer] : { bg: '#ffffff', stroke: '#334155' };
    const text = n.label.length > 24 ? `${n.label.slice(0, 21)}...` : n.label;
    const interactiveAttrs = interactive
      ? ` tabindex="0" role="button" aria-label="${escapeXml(n.label)}"`
      : '';
    parts.push(`<g class="yv-node"${interactiveAttrs} data-node-id="${escapeXml(n.id)}" data-node-kind="${escapeXml(n.kind)}" data-layer="${escapeXml(n.layer)}">`);
    parts.push(`<rect x="${p.x - 92}" y="${p.y - 20}" width="184" height="40" rx="6" fill="${st.bg}" stroke="${st.stroke}" stroke-width="1.5"/>`);
    parts.push(`<text x="${p.x}" y="${p.y + 4}" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="12" fill="#0f172a">${escapeXml(text)}</text>`);
    parts.push('</g>');
  }

  parts.push('</svg>');
  return parts.join('\n');
}

/** Render the interactive, self-contained Semantic HTML5 Ontology Viewer. */
export function renderOntologyHtml(snapshot, {
  title,
  maxNodes = 64,
  activeLayers,
  apiBase = '/ontology/v1',
  sqlEndpoint = '/ontology/sql',
  sparqlEndpoint = '/ontology/sparql',
  viewerPath = '/ontology/viewer',
  graphEndpoint = '/ontology/graph',
  schema,
  inspection,
  isSeededDefault = false,
} = {}) {
  assertSafeEndpointPath(apiBase, 'apiBase');
  assertSafeEndpointPath(sqlEndpoint, 'sqlEndpoint');
  assertSafeEndpointPath(sparqlEndpoint, 'sparqlEndpoint');
  assertSafeEndpointPath(viewerPath, 'viewerPath');
  assertSafeEndpointPath(graphEndpoint, 'graphEndpoint');

  const graph = buildOntologyGraph(snapshot, { maxNodes, ...(activeLayers !== undefined ? { activeLayers } : {}) });
  const svg = renderOntologySvg(graph, { maxNodes, interactive: true });
  const safeTitle = title ?? `Yataverse Ontology Viewer — ${snapshot.id}`;
  const defaultSqlTable = snapshot.registry.objectTypes[0]?.id ?? 'ontology_facts';
  const defaultSql = `SELECT * FROM ${defaultSqlTable} LIMIT 25`;
  const defaultSparql = 'SELECT ?s ?p ?o WHERE { ?s ?p ?o . } LIMIT 25';
  const initialSelectedNodeId = graph.nodes[0]?.id ?? null;
  const opsList = schema?.operations ?? [];
  const resolvedActiveLayers = activeLayers === undefined || activeLayers === null
    ? graph.layers.map((l) => l.id)
    : [...activeLayers];
  const initialScreenState = {
    screenId: 'yataverse.ontology.viewer',
    status: 'ready',
    basisCid: snapshot.basisCid,
    activeTab: 'graph',
    activeLayers: resolvedActiveLayers,
    visibleNodeCount: graph.nodes.length,
    visibleEdgeCount: graph.edges.length,
    selectedNodeId: initialSelectedNodeId,
    ops: opsList.map((o) => o.operation),
  };
  const layerFilterControls = graph.layers.map((l) => {
    const checked = resolvedActiveLayers.includes(l.id) ? ' checked' : '';
    return `<label><input type="checkbox" data-layer-toggle="${escapeXml(l.id)}"${checked}> ${escapeXml(l.label)}</label>`;
  }).join(' ');

  const typeRows = snapshot.registry.objectTypes.map((t) =>
    `<tr><td><code>${escapeXml(t.id)}</code></td><td>${escapeXml(t.name)}</td><td><code>${escapeXml(Object.keys(t.attributes).join(', '))}</code></td></tr>`
  ).join('\n');

  const connectorRows = snapshot.registry.connectors.map((c) =>
    `<tr><td><code>${escapeXml(c.id)}</code></td><td>${escapeXml(c.name)}</td><td><code>${escapeXml(c.objectType)}</code></td><td>${escapeXml(c.status)}</td></tr>`
  ).join('\n');

  const joinRows = graph.joins.length
    ? graph.joins.map((j) =>
      `<tr><td><code>${escapeXml(j.name)}</code></td><td><code>${escapeXml(j.leftType)}.${escapeXml(j.leftKey)}</code></td><td><code>${escapeXml(j.rightType)}.${escapeXml(j.rightKey)}</code></td><td>${escapeXml(j.kind)}</td><td>${j.leftCount} / ${j.rightCount}</td><td>${j.matchedRows}</td><td>${Math.round(j.coverageRatio * 100)}%</td></tr>`
    ).join('\n')
    : '<tr><td colspan="7">No join mappings declared on this snapshot.</td></tr>';

  const tablesList = inspection?.tables ?? [...snapshot.tables.values()].map((t) => ({
    name: t.name,
    rowCount: t.rows.length,
    columns: t.rows[0] ? Object.keys(t.rows[0]) : [],
  }));
  const tableRows = tablesList.map((t) =>
    `<tr><td><code>${escapeXml(t.name)}</code></td><td>${t.rowCount}</td><td><code>${escapeXml(t.columns.join(', '))}</code></td></tr>`
  ).join('\n');

  const opRows = opsList.map((op) =>
    `<tr><td><code>${escapeXml(op.operation)}</code></td><td>${escapeXml(op.noun)}</td><td>${escapeXml(op.verb)}</td><td>${op.readOnly ? 'read-only' : 'write'}</td><td>${escapeXml(op.summary)}</td></tr>`
  ).join('\n');

  const graphUrl = isSeededDefault
    ? graphEndpoint
    : `${graphEndpoint}?cid=${encodeURIComponent(snapshot.basisCid)}`;
  const graphCborUrl = isSeededDefault
    ? `${graphEndpoint}?format=dag-cbor`
    : `${graphEndpoint}?cid=${encodeURIComponent(snapshot.basisCid)}&format=dag-cbor`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeXml(safeTitle)}</title>
  <style>
    :root { --yv-bg: #f7f5f0; --yv-surface: #fbfaf7; --yv-plate: #efece4; --yv-border: #d9d4c7; --yv-rule-strong: #161614; --yv-ink: #161614; --yv-muted: #57534e; --yv-accent: #b93815; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, BlinkMacSystemFont, sans-serif; background: var(--yv-bg); color: var(--yv-ink); line-height: 1.55; }
    header, main { max-width: 1180px; margin: 0 auto; padding: 1rem 1.25rem; }
    header { border-bottom: 1px solid var(--yv-rule-strong); background: var(--yv-bg); }
    h1, h2, h3 { font-family: Georgia, 'Hiragino Mincho ProN', 'Yu Mincho', 'Times New Roman', serif; font-weight: 400; letter-spacing: -0.015em; }
    h1 { margin: 0 0 0.25rem 0; font-size: 1.5rem; }
    h2 { margin: 0 0 0.75rem 0; font-size: 1.15rem; }
    h3 { margin: 1rem 0 0.4rem 0; font-size: 1rem; }
    .yv-meta { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.82rem; color: var(--yv-muted); word-break: break-all; }
    .yv-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 0.75rem; margin: 1rem 0; }
    .yv-card { background: var(--yv-surface); border: 1px solid var(--yv-border); border-radius: 3px; padding: 0.75rem 1rem; }
    .yv-card strong { display: block; font-size: 1.35rem; font-family: Georgia, serif; font-weight: 400; }
    .yv-split { display: grid; grid-template-columns: minmax(0, 2fr) minmax(260px, 1fr); gap: 1rem; align-items: start; }
    @media (max-width: 860px) { .yv-split { grid-template-columns: 1fr; } }
    section, aside { background: var(--yv-surface); border: 1px solid var(--yv-border); border-radius: 3px; padding: 1rem; margin: 1rem 0; }
    .yv-split section, .yv-split aside { margin: 0; }
    table { width: 100%; border-collapse: collapse; font-size: 0.86rem; }
    th, td { text-align: left; padding: 0.45rem 0.6rem; border-bottom: 1px solid var(--yv-border); vertical-align: top; }
    th { background: var(--yv-plate); font-weight: 600; }
    textarea, input[type="text"] { width: 100%; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.86rem; padding: 0.5rem; border: 1px solid var(--yv-border); border-radius: 3px; background: #fffdf9; color: var(--yv-ink); }
    textarea { min-height: 5.5rem; }
    .yv-inline-form { display: flex; gap: 0.5rem; margin-top: 0.6rem; flex-wrap: wrap; }
    .yv-inline-form input[type="text"] { flex: 1 1 320px; }
    button { padding: 0.42rem 0.85rem; border: 1px solid var(--yv-rule-strong); background: var(--yv-rule-strong); color: var(--yv-bg); border-radius: 3px; cursor: pointer; font-weight: 600; }
    button:hover { border-color: var(--yv-accent); background: var(--yv-accent); }
    .yv-tablist { display: flex; gap: 0.4rem; flex-wrap: wrap; margin: 0.75rem 0; border-bottom: 1px solid var(--yv-border); padding-bottom: 0.5rem; }
    .yv-tablist button[role="tab"] { background: transparent; color: var(--yv-muted); border: 1px solid var(--yv-border); }
    .yv-tablist button[role="tab"][aria-selected="true"] { background: var(--yv-rule-strong); color: var(--yv-bg); border-color: var(--yv-rule-strong); }
    pre { background: var(--yv-plate); color: var(--yv-ink); border: 1px solid var(--yv-border); padding: 0.75rem; border-radius: 3px; overflow: auto; font-size: 0.8rem; max-height: 320px; }
    .yv-graph { overflow-x: auto; }
    .yv-node { cursor: pointer; }
    .yv-node:hover rect, .yv-node[data-selected="true"] rect { stroke-width: 3; }
    nav { display: flex; gap: 1rem; flex-wrap: wrap; margin-top: 0.5rem; font-size: 0.88rem; }
    nav a { color: var(--yv-accent); text-decoration: none; }
    nav a:hover { text-decoration: underline; }
    .yv-console-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 1rem; }
    .yv-result-table { margin-top: 0.6rem; overflow-x: auto; }
  </style>
</head>
<body data-basis-cid="${escapeXml(snapshot.basisCid)}" data-schema="${escapeXml(snapshot.schema)}" data-screen-id="yataverse.ontology.viewer" data-status="ready" data-active-tab="graph" data-active-layers="${escapeXml(resolvedActiveLayers.join(','))}" data-selected-node-id="${escapeXml(initialSelectedNodeId ?? '')}">
  <header>
    <h1>${escapeXml(safeTitle)}</h1>
    <div class="yv-meta">basisCid: <code>${escapeXml(snapshot.basisCid)}</code> · schema: <code>${escapeXml(snapshot.schema)}</code> · read-only${isSeededDefault ? ' · seeded kotoba.ontology demo' : ' · verified IPLD block closure'}</div>
    <nav aria-label="Viewer navigation">
      <a href="/">Home</a>
      <a href="/ontology/workbench">OSDK Workbench</a><a href="/ontology/position-map">Positioning Map</a>
      <a href="${escapeXml(graphUrl)}">Graph JSON</a>
      <a href="${escapeXml(graphCborUrl)}">Graph DAG-CBOR</a>
      <a href="${escapeXml(apiBase)}/schema">Semantic Schema</a>
      <a href="/ontology/kinyu-hojin-map">World Map</a>
    </nav>
    <form class="yv-inline-form" method="get" action="${escapeXml(viewerPath)}" data-operation="ontology.view">
      <label for="yv-cid-input" style="position:absolute;width:1px;height:1px;overflow:hidden;">Load Ontology CID</label>
      <input id="yv-cid-input" name="cid" type="text" placeholder="bafyrei... (load a verified DAG-CBOR ontology snapshot CID from Yataverse)" value="${isSeededDefault ? '' : escapeXml(snapshot.basisCid)}">
      <button type="submit">Inspect CID</button>
    </form>
  </header>

  <main>
    <div class="yv-grid" aria-label="Snapshot summary">
      <article class="yv-card"><span>Object Types</span><strong>${snapshot.stats.objectTypes}</strong></article>
      <article class="yv-card"><span>Connectors</span><strong>${snapshot.stats.connectors}</strong></article>
      <article class="yv-card"><span>Facts</span><strong>${snapshot.stats.facts}</strong></article>
      <article class="yv-card"><span>RDF Quads</span><strong>${snapshot.stats.quads}</strong></article>
      <article class="yv-card"><span>Join Mappings</span><strong>${snapshot.stats.joins}</strong></article>
    </div>

    <div class="yv-tablist" role="tablist" aria-label="Ontology viewer panels" id="yv-tablist">
      <button type="button" role="tab" id="yv-tab-graph" aria-selected="true" aria-controls="yv-panel-graph" tabindex="0" data-tab="graph">Graph &amp; Inspector</button>
      <button type="button" role="tab" id="yv-tab-consoles" aria-selected="false" aria-controls="yv-panel-consoles" tabindex="-1" data-tab="consoles">SQL &amp; SPARQL Console</button>
      <button type="button" role="tab" id="yv-tab-joins" aria-selected="false" aria-controls="yv-panel-joins" tabindex="-1" data-tab="joins">External Joins</button>
      <button type="button" role="tab" id="yv-tab-registry" aria-selected="false" aria-controls="yv-panel-registry" tabindex="-1" data-tab="registry">Registry &amp; Tables</button>
      <button type="button" role="tab" id="yv-tab-operations" aria-selected="false" aria-controls="yv-panel-operations" tabindex="-1" data-tab="operations">Semantic Operations</button>
    </div>

    <div role="tabpanel" id="yv-panel-graph" aria-labelledby="yv-tab-graph" data-tab-panel="graph">
      <div class="yv-split" id="graph">
        <section aria-labelledby="graph-heading" data-operation="ontology.graph">
          <h2 id="graph-heading">Ontology Graph (Click a node to inspect)</h2>
          <fieldset id="yv-layer-filters" aria-label="Layer filters" style="border:1px solid var(--yv-border);border-radius:6px;padding:0.4rem 0.6rem;margin-bottom:0.6rem;display:flex;gap:0.75rem;flex-wrap:wrap;align-items:center;">
            <legend style="font-size:0.82rem;color:var(--yv-muted);">Layers</legend>
            ${layerFilterControls}
            <button type="button" id="yv-layers-all">All</button>
            <button type="button" id="yv-layers-clear">Clear</button>
          </fieldset>
          <div class="yv-graph">${svg}</div>
        </section>
        <aside aria-labelledby="inspector-heading" id="yv-node-inspector" data-operation="ontology.inspect">
          <h2 id="inspector-heading">Node Detail Inspector</h2>
          <p class="yv-meta" id="yv-inspector-summary">Select any connector, object type, or fact node in the graph.</p>
          <pre id="yv-inspector-json">{}</pre>
        </aside>
      </div>
    </div>

    <div role="tabpanel" id="yv-panel-consoles" aria-labelledby="yv-tab-consoles" data-tab-panel="consoles" hidden>
      <div class="yv-console-grid" id="consoles">
        <section aria-labelledby="sql-heading">
          <h2 id="sql-heading">SQL Query Console (Read-Only)</h2>
          <form data-operation="ontology.query_sql" id="yv-sql-form">
            <label for="yv-sql-input">SQL SELECT (pinned to basisCid)</label>
            <textarea id="yv-sql-input" name="query">${escapeXml(defaultSql)}</textarea>
            <button type="submit">Run ontology.query_sql</button>
          </form>
          <div class="yv-result-table" id="yv-sql-table"></div>
          <pre id="yv-sql-out" aria-live="polite">Submit a SQL SELECT query against ${escapeXml(snapshot.basisCid)}.</pre>
        </section>

        <section aria-labelledby="sparql-heading">
          <h2 id="sparql-heading">SPARQL Query Console (Read-Only)</h2>
          <form data-operation="ontology.query_sparql" id="yv-sparql-form">
            <label for="yv-sparql-input">SPARQL (SELECT / ASK / CONSTRUCT / DESCRIBE)</label>
            <textarea id="yv-sparql-input" name="query">${escapeXml(defaultSparql)}</textarea>
            <button type="submit">Run ontology.query_sparql</button>
          </form>
          <div class="yv-result-table" id="yv-sparql-table"></div>
          <pre id="yv-sparql-out" aria-live="polite">Submit a SPARQL query against ${escapeXml(snapshot.basisCid)}.</pre>
        </section>
      </div>
    </div>

    <div role="tabpanel" id="yv-panel-joins" aria-labelledby="yv-tab-joins" data-tab-panel="joins" hidden>
      <section id="joins" aria-labelledby="joins-heading">
        <h2 id="joins-heading">External Join Coverage</h2>
        <table>
          <thead><tr><th>Join</th><th>Left</th><th>Right</th><th>Kind</th><th>Left / Right Rows</th><th>Matched</th><th>Coverage</th></tr></thead>
          <tbody>${joinRows}</tbody>
        </table>
      </section>
    </div>

    <div role="tabpanel" id="yv-panel-registry" aria-labelledby="yv-tab-registry" data-tab-panel="registry" hidden>
      <section id="registry" aria-labelledby="registry-heading" data-operation="ontology.inspect">
        <h2 id="registry-heading">Vocabulary Registry &amp; Relational Tables</h2>
        <h3>Object Types</h3>
        <table><thead><tr><th>ID</th><th>Name</th><th>Required Attributes</th></tr></thead><tbody>${typeRows}</tbody></table>
        <h3>Registered Connectors</h3>
        <table><thead><tr><th>ID</th><th>Name</th><th>Object Type</th><th>Status</th></tr></thead><tbody>${connectorRows}</tbody></table>
        <h3>Projected Tables</h3>
        <table><thead><tr><th>Table</th><th>Rows</th><th>Columns</th></tr></thead><tbody>${tableRows}</tbody></table>
      </section>
    </div>

    <div role="tabpanel" id="yv-panel-operations" aria-labelledby="yv-tab-operations" data-tab-panel="operations" hidden>
      <section id="operations" aria-labelledby="ops-heading">
        <h2 id="ops-heading">Semantic UI Operations (noun.verb Contract)</h2>
        <table><thead><tr><th>Operation</th><th>Noun</th><th>Verb</th><th>Mode</th><th>Summary</th></tr></thead><tbody>${opRows}</tbody></table>
      </section>
    </div>
  </main>

  <script type="application/json" id="yataverse-screen-state">${safeJsonScript(initialScreenState)}</script>
  <script type="application/json" id="yataverse-semantic-schema">${safeJsonScript({
    basisCid: snapshot.basisCid,
    isSeededDefault,
    apiBase,
    sqlEndpoint,
    sparqlEndpoint,
    graphEndpoint,
    schema,
    graph,
  })}</script>
  <script>${VIEWER_CLIENT_SCRIPT}</script>
</body>
</html>`;
}

/** Render the Yataverse root landing page (`GET /`) — AWAI-4700 Sumi & Washi × Living Research Notebook. */
export function renderYataverseHomeHtml(defaultSnapshot, { schema } = {}) {
  const ops = schema?.operations ?? [];
  const homeScreenState = {
    screenId: 'yataverse.home',
    status: 'ready',
    basisCid: defaultSnapshot.basisCid,
    activeTab: null,
    selectedNodeId: null,
    ops: ops.map((o) => o.operation),
  };
  const partitioned = getDomainEntry('partitioned-index');
  const corporate = getDomainEntry('corporate');
  const domainCount = DOMAIN_CATALOG.length;
  const indexedCount = partitioned && partitioned.entityCount !== null
    ? partitioned.entityCount.toLocaleString('en-US')
    : 'indexed';
  const corporateCount = corporate && corporate.entityCount !== null
    ? corporate.entityCount.toLocaleString('en-US')
    : 'catalog';
  const publishedDomains = [...DOMAIN_CATALOG]
    .filter((d) => d.entityCount !== null && d.entityCount > 0)
    .sort((a, b) => (b.entityCount ?? 0) - (a.entityCount ?? 0))
    .slice(0, 6);
  const domainDotColor = (domainId) => {
    if (domainId === 'geospatial' || domainId === 'aviation' || domainId === 'sekai') return '#1d4ed8';
    if (domainId === 'corporate' || domainId === 'government' || domainId === 'app-store-sync') return '#b93815';
    if (domainId === 'medical') return '#15803d';
    if (domainId === 'legal' || domainId === 'value-chain' || domainId === 'tokkyo') return '#b45309';
    if (domainId === 'crypto-sanctions') return '#0f766e';
    return '#6d28d9';
  };
  const domainChipsHtml = publishedDomains.map((d) => {
    const first = d.objectTypes[0];
    const href = first
      ? '/objects/' + encodeURIComponent(d.domainId) + '/' + encodeURIComponent(first.apiName) + '/' + encodeURIComponent(first.apiName.toLowerCase() + '-root')
      : '/wiki';
    const dot = domainDotColor(d.domainId);
    return '<a class="nb-dom" href="' + escapeXml(href) + '"><i style="background:' + dot + '"></i><span>' + escapeXml(d.domainId) + '</span><b>' + escapeXml((d.entityCount ?? 0).toLocaleString('en-US')) + '</b></a>';
  }).join('');
  const graph = buildOntologyGraph(defaultSnapshot, { maxNodes: 24 });
  const atgLayout = buildAtgLayout({ graph, mode: 'hilbert-3d' });
  const layoutBadge = 'data-atg-mode="' + escapeXml(atgLayout.mode) + '"';
  const simplex = '<svg data-atg-mode="hilbert-3d" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 380 248" role="img" aria-label="Convex hull simplex of three non-separable sites" data-simplex="site-a-site-b-site-c">'
    + '<rect width="380" height="248" fill="#f2efe7" rx="2"/>'
    + '<g stroke="#cfc9bb" stroke-width="0.9" fill="none">'
    + '<line x1="28" y1="196" x2="352" y2="196"/>'
    + '<line x1="56" y1="22" x2="56" y2="200"/>'
    + '<ellipse cx="196" cy="164" rx="126" ry="26" stroke-dasharray="2 3"/>'
    + '</g>'
    + '<polygon points="94,164 196,46 300,148" fill="rgba(185, 56, 21, 0.09)" stroke="#161614" stroke-width="1.35"/>'
    + '<g stroke="#8c8578" stroke-dasharray="2.5 3" stroke-width="0.95">'
    + '<line x1="94" y1="164" x2="94" y2="196"/>'
    + '<line x1="196" y1="46" x2="196" y2="196"/>'
    + '<line x1="300" y1="148" x2="300" y2="196"/>'
    + '</g>'
    + '<circle cx="94" cy="196" r="2.2" fill="#1d4ed8"/>'
    + '<circle cx="196" cy="196" r="2.2" fill="#b93815"/>'
    + '<circle cx="300" cy="196" r="2.2" fill="#15803d"/>'
    + '<circle cx="94" cy="164" r="5.5" fill="#1d4ed8" stroke="#f7f5f0" stroke-width="1.4"/>'
    + '<circle cx="196" cy="46" r="6" fill="#b93815" stroke="#f7f5f0" stroke-width="1.4"/>'
    + '<circle cx="300" cy="148" r="5.5" fill="#15803d" stroke="#f7f5f0" stroke-width="1.4"/>'
    + '<text x="30" y="214" font-family="ui-monospace, Menlo, monospace" font-size="10.5" fill="#161614">site a · physical</text>'
    + '<text x="208" y="42" font-family="ui-monospace, Menlo, monospace" font-size="10.5" fill="#161614">site b · record</text>'
    + '<text x="244" y="214" font-family="ui-monospace, Menlo, monospace" font-size="10.5" fill="#161614">site c · concept</text>'
    + '<text x="156" y="128" font-family="Georgia, serif" font-style="italic" font-size="12" fill="#b93815">conv(a, b, c)</text>'
    + '<text x="28" y="238" font-family="ui-monospace, Menlo, monospace" font-size="9.5" fill="#57534e">ATG-inspired projection · not a theorem proof</text>'
    + '</svg>';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Yataverse — Information is Physics</title>
  <link rel="alternate" type="text/plain" href="/llms.txt" title="Guidance for AI agents">
  <style>
    :root {
      --paper: #f7f5f0;
      --draft: #f2efe7;
      --plate: #efece4;
      --rule: #d9d4c7;
      --rule-strong: #161614;
      --ink: #161614;
      --muted: #57534e;
      --gutter: #8c8578;
      --shu: #b93815;
      --shu-hover: #9a2c0f;
      --shu-tint: rgba(185, 56, 21, 0.08);
    }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: var(--paper); color: var(--ink); font-family: system-ui, -apple-system, BlinkMacSystemFont, sans-serif; line-height: 1.55; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .serif { font-family: Georgia, 'Hiragino Mincho ProN', 'Yu Mincho', 'Times New Roman', serif; }
    a { color: var(--ink); }
    .masthead {
      max-width: 1120px; margin: 0 auto; padding: 0.9rem 1.5rem 0.8rem;
      display: flex; align-items: baseline; gap: 0.75rem; flex-wrap: wrap;
      border-bottom: 1px solid var(--rule-strong);
    }
    .wordmark {
      font-family: Georgia, 'Hiragino Mincho ProN', 'Yu Mincho', 'Times New Roman', serif;
      font-size: 1.3rem; font-weight: 400; letter-spacing: 0.01em; color: var(--ink); text-decoration: none;
    }
    .mast-note { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.71rem; color: var(--gutter); white-space: nowrap; }
    .navlinks { margin-left: auto; display: flex; gap: 0.85rem; flex-wrap: nowrap; font-size: 0.8rem; white-space: nowrap; }
    .navlinks a { color: var(--muted); text-decoration: none; padding-bottom: 2px; border-bottom: 1px solid transparent; }
    .navlinks a:hover { color: var(--shu); border-bottom-color: var(--shu); }
    main { max-width: 1120px; margin: 0 auto; padding: 0.25rem 1.5rem 1.8rem; }
    .nb-cell {
      display: grid; grid-template-columns: 44px minmax(0, 1fr); gap: 0.9rem;
      padding: 1.35rem 0; border-bottom: 1px solid var(--rule);
    }
    .nb-cell:last-of-type { border-bottom: 1px solid var(--rule-strong); }
    @media (max-width: 680px) {
      .nb-cell { grid-template-columns: 1fr; gap: 0.45rem; padding: 1.25rem 0; }
    }
    .nb-idx { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.76rem; color: var(--gutter); padding-top: 0.35rem; user-select: none; }
    .tufte-grid { display: grid; grid-template-columns: minmax(0, 1.12fr) minmax(0, 0.92fr); gap: 2.2rem; align-items: start; }
    @media (max-width: 860px) { .tufte-grid { grid-template-columns: 1fr; gap: 1.4rem; } .eq-strip { white-space: normal; } }
    .kicker { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.72rem; letter-spacing: 0.08em; text-transform: uppercase; color: var(--shu); font-weight: 700; margin: 0 0 0.5rem; }
    h1 {
      margin: 0 0 0.35rem; font-family: Georgia, 'Hiragino Mincho ProN', 'Yu Mincho', 'Times New Roman', serif;
      font-weight: 400; font-size: clamp(2.2rem, 4.8vw, 3.3rem); line-height: 1.07; letter-spacing: -0.02em; color: var(--ink);
    }
    .subhead { font-family: Georgia, 'Hiragino Mincho ProN', 'Yu Mincho', 'Times New Roman', serif; font-size: 1.18rem; color: var(--muted); margin: 0 0 1rem; font-weight: 400; }
    .lead { font-size: 0.97rem; color: #3f3b36; margin: 0 0 1.25rem; line-height: 1.68; max-width: 35rem; }
    .eq-strip {
      border-top: 1px solid #d6d1c4; border-bottom: 1px solid #d6d1c4;
      padding: 0.62rem 0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.76rem; color: #1c1917; white-space: nowrap; overflow-wrap: anywhere;
    }
    .plate { margin: 0; background: var(--plate); border: 1px solid var(--rule); border-radius: 2px; padding: 0.85rem 0.95rem 0.7rem; }
    .plate svg { width: 100%; height: auto; display: block; border: 1px solid #e1dcd0; }
    .plate figcaption { margin-top: 0.55rem; font-size: 0.76rem; color: var(--muted); line-height: 1.48; }
    .plate figcaption strong { color: var(--ink); }
    .sql-cell {
      background: var(--plate); border: 1px solid var(--rule); border-radius: 3px;
      padding: 0.78rem 0.95rem; display: flex; flex-wrap: wrap; align-items: center; gap: 0.75rem 1rem;
    }
    .sql-code {
      flex: 1 1 360px; min-width: 0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.8rem; color: var(--ink); overflow-wrap: anywhere;
    }
    .sql-code .kw { color: var(--shu); font-weight: 600; }
    .sql-actions { display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: center; }
    .btn-sumi {
      display: inline-block; background: var(--rule-strong); color: var(--paper); border: 1px solid var(--rule-strong);
      border-radius: 2px; padding: 0.38rem 0.82rem; font-size: 0.78rem; font-weight: 600; text-decoration: none; white-space: nowrap;
    }
    .btn-sumi:hover { background: var(--shu); border-color: var(--shu); }
    .btn-hair {
      display: inline-block; background: var(--paper); color: var(--ink); border: 1px solid #c9c3b5;
      border-radius: 2px; padding: 0.38rem 0.78rem; font-size: 0.78rem; font-weight: 600; text-decoration: none; white-space: nowrap;
    }
    .btn-hair:hover { border-color: var(--rule-strong); color: var(--shu); }
    .metrics {
      margin-top: 1.1rem; padding-top: 0.95rem; border-top: 1px solid var(--rule);
      display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 1rem 1.25rem;
    }
    @media (max-width: 760px) { .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .metric b { display: block; font-family: Georgia, 'Times New Roman', serif; font-weight: 400; font-size: 1.3rem; color: var(--ink); line-height: 1.25; }
    .metric span { display: block; font-size: 0.76rem; color: var(--muted); margin-top: 0.12rem; }
    .nb-dom-row { display: flex; flex-wrap: wrap; gap: 0.45rem 0.95rem; margin-top: 0.95rem; padding-top: 0.75rem; border-top: 1px dashed var(--rule); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.74rem; }
    .nb-dom { display: inline-flex; align-items: center; gap: 0.38rem; color: var(--muted); text-decoration: none; }
    .nb-dom:hover { color: var(--shu); }
    .nb-dom i { width: 7px; height: 7px; border-radius: 50%; display: inline-block; flex: none; }
    .nb-dom b { color: var(--ink); font-weight: 600; }
    .search-form {
      display: flex; align-items: center; gap: 0.65rem; border-bottom: 1.5px solid var(--rule-strong);
      padding: 0.42rem 0.1rem; max-width: 44rem; margin-bottom: 1rem;
    }
    .search-form input {
      flex: 1; min-width: 0; border: 0; background: transparent; color: var(--ink);
      font-size: 0.96rem; padding: 0.25rem 0; outline: none; font-family: inherit;
    }
    .search-form input::placeholder { color: var(--gutter); }
    .search-form button {
      background: var(--rule-strong); color: var(--paper); border: 1px solid var(--rule-strong);
      border-radius: 2px; padding: 0.4rem 0.95rem; font-size: 0.8rem; font-weight: 600; cursor: pointer;
    }
    .search-form button:hover { background: var(--shu); border-color: var(--shu); }
    .cta-row { display: flex; gap: 1.4rem; flex-wrap: wrap; align-items: baseline; font-size: 0.86rem; font-weight: 600; }
    .cta-row a { text-decoration: none; color: #292524; border-bottom: 1px solid transparent; padding-bottom: 1px; }
    .cta-row a.pri { color: var(--shu); border-bottom: 1.5px solid var(--shu); }
    .cta-row a:hover { color: var(--shu); border-bottom-color: var(--shu); }
    details.colophon { margin-top: 1.35rem; padding-top: 0.65rem; font-size: 0.82rem; color: var(--muted); }
    details.colophon summary { cursor: pointer; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.76rem; color: var(--muted); list-style-position: inside; }
    details.colophon summary:hover { color: var(--ink); }
    .colophon-body { margin-top: 0.8rem; padding: 0.9rem 1rem; background: var(--plate); border: 1px solid var(--rule); border-radius: 3px; }
    .colophon form { display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: center; margin-bottom: 0.8rem; }
    .colophon label { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.76rem; color: var(--ink); }
    .colophon input[type="text"] { flex: 1 1 320px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.82rem; padding: 0.42rem 0.6rem; border: 1px solid #c9c3b5; border-radius: 2px; background: var(--paper); color: var(--ink); }
    .colophon button { padding: 0.42rem 0.85rem; border-radius: 2px; border: 1px solid var(--rule-strong); background: var(--rule-strong); color: var(--paper); font-size: 0.78rem; font-weight: 600; cursor: pointer; }
    .colophon button:hover { background: var(--shu); border-color: var(--shu); }
    .colophon nav { display: flex; gap: 0.65rem 1.1rem; flex-wrap: wrap; font-size: 0.8rem; }
    .colophon nav a { color: var(--shu); text-decoration: none; }
    .colophon nav a:hover { text-decoration: underline; }
    .colophon p { margin: 0.7rem 0 0; font-size: 0.75rem; color: var(--muted); }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.82em; color: var(--ink); }
  </style>
</head>
<body data-service="yataverse-bytes" data-default-basis-cid="${escapeXml(defaultSnapshot.basisCid)}" data-screen-id="yataverse.home" data-status="ready">
  <header class="masthead">
    <a class="wordmark" href="/">Yataverse</a>
    <span class="mast-note">${escapeXml(String(domainCount))} domains · /ipfs map · client SQL</span>
    <nav class="navlinks" aria-label="Yataverse">
      <a href="/ontology/map">Earth Map</a>
      <a href="/ontology/viewer?preset=catalog-bridges">Observatory</a>
      <a href="/wiki">Wiki</a>
      <a href="/ontology/keishicho">Keishicho Twin</a>
      <a href="/ontology/position-map">Position Map</a>
      <a href="/ontology/workbench">Workbench</a>
      <a href="/app">App</a>
      <a href="/ontology/kinyu-hojin-map">World Map</a>
    </nav>
  </header>
  <main>
    <section class="nb-cell" aria-label="Thesis and Figure 1">
      <div class="nb-idx">[01]</div>
      <div class="tufte-grid">
        <div>
          <p class="kicker">Arithmetic Tensor Geometry · Open Digital Twin</p>
          <h1>Information is Physics.</h1>
          <p class="subhead">Its geometry is a tensor space.</p>
          <p class="lead">Yataverse treats the physical world, its institutional records, and its mathematical concepts as realized information bound by a causal ledger and incidence boundaries. Every claim keeps its verifiable content address and provenance—a web that never forgets.</p>
          <p class="eq-strip">cost(S) = w(conv(S)) &nbsp;·&nbsp; 2 sites: ‖xᵢ − xⱼ‖₂ &nbsp;·&nbsp; 3 sites: ½ perimeter</p>
        </div>
        <figure class="plate" ${layoutBadge} aria-label="Three non-separable site simplex">
          ${simplex}
          <figcaption><strong>Fig. 1.</strong> ATG-inspired deterministic geometric layout (Hilbert spectral plane × height proxy; not a theorem proof).</figcaption>
        </figure>
      </div>
    </section>

    <section class="nb-cell" aria-label="Live catalog query cell">
      <div class="nb-idx">[02]</div>
      <div>
        <div class="sql-cell">
          <div class="sql-code"><span class="kw">SELECT</span> domain_id, entity_count, queryability <span class="kw">FROM</span> catalog_domains <span class="kw">ORDER BY</span> entity_count <span class="kw">DESC</span></div>
          <div class="sql-actions">
            <a class="btn-sumi" href="/ontology/viewer?preset=catalog-bridges">Run in 3D ▷</a>
            <a class="btn-hair" href="/wiki">Inspect Wiki ↗</a>
          </div>
        </div>
        <div class="metrics" aria-label="Verified public catalog metrics">
          <div class="metric"><b>${escapeXml(indexedCount)}</b><span>indexed entities · ${escapeXml(String(partitioned?.shardCount ?? 0))} shards · ${escapeXml(partitioned?.queryability ?? 'live-indexed')}</span></div>
          <div class="metric"><b>${escapeXml(String(domainCount))} domains</b><span>public catalog &amp; bridges</span></div>
          <div class="metric"><b>${escapeXml(corporateCount)}</b><span>corporate catalog</span></div>
          <div class="metric"><b>0 server SQL</b><span>client Web Worker default</span></div>
        </div>
        <div class="nb-dom-row" aria-label="Published catalog domain counts">${domainChipsHtml}</div>
      </div>
    </section>

    <section class="nb-cell" aria-label="Search and entry">
      <div class="nb-idx">[03]</div>
      <div>
        <form class="search-form" method="get" action="/wiki" role="search">
          <input name="q" type="text" placeholder="Search entities, laws, medicine, corporations, math..." aria-label="Search the Object Wiki">
          <button type="submit">Search</button>
        </form>
        <div class="cta-row">
          <a class="pri" href="/ontology/map">Enter Earth Map →</a>
          <a href="/ontology/viewer?preset=catalog-bridges">3D Tensor Space</a>
          <a href="/wiki">Object Wiki</a>
          <a href="/ontology/keishicho">Keishicho Twin</a>
          <a href="/ontology/viewer?preset=mathematics">Client SQL Presets</a>
          <a href="/app">Unified App</a>
          <a href="/ontology/kinyu-hojin-map">World Map</a>
        </div>
      </div>
    </section>

    <details class="colophon">
      <summary>Developer &amp; CID Colophon</summary>
      <div class="colophon-body">
        <form method="get" action="/ontology/viewer" data-operation="ontology.view">
          <label for="yv-home-cid">Ontology Snapshot CID</label>
          <input id="yv-home-cid" name="cid" type="text" placeholder="bafyrei... (enter a stored DAG-CBOR ontology snapshot CID)">
          <button type="submit">Visualize CID</button>
        </form>
        <nav aria-label="Developer links">
          <a href="/ontology/map">Earth Map</a>
          <a href="/ontology/v1/geo/basemap-manifest">Basemap Manifest JSON</a>
          <a href="/ontology/position-map">Position Map</a>
          <a href="/ontology/keishicho">Keishicho Twin</a>
          <a href="/ontology/graph" data-operation="ontology.graph">Canonical Graph JSON</a>
          <a href="/ontology/v1/schema">Semantic UI Schema</a>
          <a href="/ontology/v1/catalog">Catalog JSON</a>
          <a href="/health">Health</a>
          <a href="/llms.txt">llms.txt</a>
          <a href="/ontology/viewer">ATG Tensor Observatory</a>
          <a href="/ontology/workbench">OSDK React Workbench</a>
          <a href="/ontology/kinyu-hojin-map">World Map</a>
        </nav>
        <p><span class="atg-badge">${escapeXml(ATG_LAYOUT_DECLARATION)}</span> · seeded snapshot <code>${escapeXml(defaultSnapshot.id)}</code></p>
      </div>
    </details>
  </main>
  <script type="application/json" id="yataverse-screen-state">${safeJsonScript(homeScreenState)}</script>
  <script type="application/json" id="yataverse-semantic-schema">${safeJsonScript({ service: 'yataverse-bytes', defaultBasisCid: defaultSnapshot.basisCid, schema })}</script>
</body>
</html>`;
}

/** Washi drafting server-rendered ATG tensor preview SVG (pure function, no DOM). */
export function renderAtgSvg(graph, layout) {
  const W = 960; const H = 480; const pad = Math.round(W * 0.12);
  const pts = layout.sites.map((s) => s.point);
  let minX = -1; let maxX = 1; let minY = -1; let maxY = 1;
  if (pts.length > 0) {
    minX = Math.min(...pts.map((p) => p.x)); maxX = Math.max(...pts.map((p) => p.x));
    minY = Math.min(...pts.map((p) => p.y)); maxY = Math.max(...pts.map((p) => p.y));
    const spanX = Math.max(1e-9, maxX - minX); const spanY = Math.max(1e-9, maxY - minY);
    minX -= spanX * 0.12; maxX += spanX * 0.12; minY -= spanY * 0.12; maxY += spanY * 0.12;
  }
  const sx = (x) => pad + ((x - minX) / Math.max(1e-9, maxX - minX)) * (W - pad * 2);
  const sy = (y) => H - pad - ((y - minY) / Math.max(1e-9, maxY - minY)) * (H - pad * 2 - 24);
  const byId = new Map(layout.sites.map((s) => [s.id, s]));
  const hex = (kind, lifecycle) => lifecycle === 'proposed' ? '#d97706' : lifecycle === 'accepted' ? '#1d4ed8' : kind === 'connector' ? '#b93815' : kind === 'object-type' ? '#6d28d9' : kind === 'fact' ? '#15803d' : '#0f766e';
  const shortLabel = (s) => {
    let t = String(s.label ?? s.id);
    for (const p of ['itonami.math.', 'Msc2020LevelGroup:', 'connector:', 'type:', 'fact:']) if (t.startsWith(p)) t = t.slice(p.length);
    return t.length > 22 ? t.slice(0, 21) + '…' : t;
  };
  const priority = (kind) => (kind === 'connector' ? 0 : kind === 'object-type' || kind === 'subject' ? 1 : 2);
  const labelOrder = [...layout.sites].sort((a, b) => (priority(a.kind) - priority(b.kind)) || (b.degree - a.degree) || (a.id < b.id ? -1 : 1));
  const keptBoxes = [];
  const keptIds = new Set();
  for (const s of labelOrder) {
    const cx = sx(s.point.x); const cy = sy(s.point.y); const text = shortLabel(s);
    const box = { x: cx + 12, y: cy - 20, w: text.length * 6.4, h: 15 };
    const hit = keptBoxes.some((k) => box.x < k.x + k.w && box.x + box.w > k.x && box.y < k.y + k.h && box.y + box.h > k.y);
    if (!hit) { keptBoxes.push(box); keptIds.add(s.id); }
  }
  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="ATG tensor preview for ${escapeXml(graph.basisCid)}" data-basis-cid="${escapeXml(graph.basisCid)}" data-atg-mode="${escapeXml(layout.mode)}">`);
  parts.push(`<rect width="${W}" height="${H}" fill="#f2efe7" stroke="#d9d4c7" rx="3"/>`);
  for (const f of [0.3, 0.55, 0.8]) parts.push(`<circle cx="${W / 2}" cy="${H / 2}" r="${(Math.min(W, H) * f * 0.42).toFixed(1)}" fill="none" stroke="#cfc9bb" stroke-opacity="0.9" stroke-dasharray="4 4"/>`);
  for (const f of layout.factors) {
    if (f.hull2d.length < 3) continue;
    const d = f.hull2d.map((p, i) => (i === 0 ? 'M ' : 'L ') + sx(p.x).toFixed(1) + ' ' + sy(p.y).toFixed(1)).join(' ') + ' Z';
    parts.push(`<path d="${d}" fill="#b93815" fill-opacity="0.09" stroke="#8c8578" stroke-opacity="0.7" data-factor-id="${escapeXml(f.id)}"><title>tensor factor ${escapeXml(f.kind)} mean-width ${f.meanWidth.toFixed(3)} (${escapeXml(f.formula)})</title></path>`);
  }
  for (const e of layout.edges) {
    const a = byId.get(e.from); const b = byId.get(e.to);
    if (!a || !b) continue;
    const x1 = sx(a.point.x); const y1 = sy(a.point.y); const x2 = sx(b.point.x); const y2 = sy(b.point.y);
    const mx = (x1 + x2) / 2; const my = (y1 + y2) / 2 - 14;
    const stroke = e.kind === 'delta' || String(e.kind).includes('join') ? '#b93815' : '#57534e';
    parts.push(`<path d="M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}" fill="none" stroke="${stroke}" stroke-width="1.35" stroke-opacity="0.78" data-edge-id="${escapeXml(e.id)}"><title>${escapeXml(e.label)}</title></path>`);
  }
  const floorY = Math.max(pad, Math.min(H - pad, sy(0)));
  for (const s of layout.sites) {
    const cx = sx(s.point.x); const cy = sy(s.point.y); const color = hex(s.kind, s.lifecycle);
    const label = shortLabel(s);
    const labelSvg = keptIds.has(s.id) ? `<text x="${(cx + 13).toFixed(1)}" y="${(cy - 9).toFixed(1)}" font-family="ui-monospace, Menlo, monospace" font-size="11" fill="#161614">${escapeXml(label)}</text>` : '';
    parts.push(`<g data-node-id="${escapeXml(s.id)}" data-kind="${escapeXml(s.kind)}" data-layer="${escapeXml(s.layer)}"><line x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${floorY.toFixed(1)}" stroke="#8c8578" stroke-opacity="0.45" stroke-dasharray="3 3"/><circle cx="${cx.toFixed(1)}" cy="${floorY.toFixed(1)}" r="2.2" fill="${color}" fill-opacity="0.85"/><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(10 + Math.min(6, s.degree)).toFixed(1)}" fill="${color}" fill-opacity="0.12"/><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(5 + Math.min(4, s.degree)).toFixed(1)}" fill="${color}" stroke="#f7f5f0" stroke-width="1.3"><title>${escapeXml(s.label)} (${escapeXml(s.kind)}) h=${s.archimedeanHeight.toFixed(3)}</title></circle>${labelSvg}</g>`);
  }
  const legendKinds = ['connector', 'object-type', 'fact'];
  legendKinds.forEach((kind, i) => {
    const lx = W - pad - 300 + i * 105;
    parts.push(`<g transform="translate(${lx},${H - 18})"><circle r="4.5" fill="${hex(kind)}"/><text x="9" y="4" font-family="ui-monospace, Menlo, monospace" font-size="10" fill="#57534e">${kind}</text></g>`);
  });
  parts.push(`<text x="${pad}" y="24" font-family="Georgia, serif" font-size="13" fill="#161614">ATG tensor space · ${escapeXml(layout.mode)} · sites ${layout.stats.siteCount} · total mean-width ${layout.stats.totalMeanWidth.toFixed(2)}</text>`);
  parts.push('</svg>');
  return parts.join('');
}
