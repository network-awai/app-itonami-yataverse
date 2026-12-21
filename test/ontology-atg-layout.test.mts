import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ATG_FIBONACCI_SAMPLE_COUNT,
  ATG_LAYOUT_DECLARATION,
  ATG_LAYOUT_MODES,
  ATG_LAYOUT_SCHEMA,
  buildAtgLayout,
  convexHull2d,
  fibonacciDirections,
  meanWidthOf,
  atgLayoutProjectionDecision,
  atgRootSurfaceDecision,
  recomputeAtgDesignDecision,
  isAtgLayoutMode,
  type AtgGraphInput,
} from '../ontology/atg-layout/atg-layout.mts';
import { canonicalPositionMap } from '../ontology/position-map/position-map.mts';
import { createDefaultOntologySnapshot, buildOntologyGraph } from '../src/ontology-viz.mts';
import { handle as workerHandle } from '../worker/src/index.mts';
import { fakeStore, ENV, NOW } from './worker-fixtures.mts';

function smallGraph(): AtgGraphInput {
  return {
    schema: 'yataverse.ontology.graph/v1',
    basisCid: 'bafyreiatsmalltestbasis',
    nodes: [
      { id: 'connector:jp.agencies', label: 'jp.agencies', kind: 'connector', layer: 'connector', meta: { objectType: 'agency' } },
      { id: 'type:agency', label: 'agency', kind: 'object-type', layer: 'object-type', meta: { name: 'Agency' } },
      { id: 'type:tender', label: 'tender', kind: 'object-type', layer: 'object-type', meta: { name: 'Tender' } },
      { id: 'fact:tender:t-1', label: 'tender:t-1', kind: 'fact', layer: 'fact', meta: { 'ontology/source': 'jp.agencies', amount: 500 } },
      { id: 'fact:agency:a-1', label: 'agency:a-1', kind: 'fact', layer: 'fact', meta: { 'ontology/source': 'jp.agencies' } },
    ],
    edges: [
      { id: 'e1', from: 'connector:jp.agencies', to: 'type:agency', kind: 'provenance', label: 'produces', meta: {} },
      { id: 'e2', from: 'type:tender', to: 'type:agency', kind: 'join', label: 'tender_agency', meta: { matchedRows: 2, coverageRatio: 0.5 } },
      { id: 'e3', from: 'fact:tender:t-1', to: 'type:tender', kind: 'instance', label: 'ontology/type', meta: {} },
      { id: 'e4', from: 'fact:tender:t-1', to: 'connector:jp.agencies', kind: 'provenance', label: 'ontology/source', meta: {} },
      { id: 'e5', from: 'fact:agency:a-1', to: 'type:agency', kind: 'instance', label: 'ontology/type', meta: {} },
    ],
  };
}

test('ATG mean-width: singleton 0, 2-site Euclidean, 3-site half-perimeter are exact', () => {
  const single = meanWidthOf([{ x: 1, y: 2, z: 3 }]);
  assert.equal(single.meanWidth, 0);
  assert.equal(single.formula, 'singleton');
  const two = meanWidthOf([{ x: 0, y: 0, z: 0 }, { x: 3, y: 4, z: 0 }]);
  assert.equal(two.meanWidth, 5);
  assert.equal(two.formula, 'exact-euclidean-distance');
  assert.equal(two.xyHalfPerimeter, 5);
  const tri = meanWidthOf([{ x: 0, y: 0, z: 0 }, { x: 3, y: 0, z: 0 }, { x: 0, y: 4, z: 0 }]);
  assert.equal(tri.meanWidth, 6);
  assert.equal(tri.formula, 'exact-triangle-half-perimeter');
  assert.equal(tri.xyHalfPerimeter, 6);
});

test('ATG mean-width: 4+ sites use exact 2D hull and 162-direction Fibonacci support', () => {
  const square = meanWidthOf([
    { x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, { x: 2, y: 2, z: 0 }, { x: 0, y: 2, z: 0 }, { x: 1, y: 1, z: 0 },
  ]);
  assert.equal(square.formula, 'fibonacci-sphere-support-3d');
  assert.equal(square.sampleCount, 162);
  assert.equal(square.xyHalfPerimeter, 4);
  assert.equal(square.hull2d.length, 4);
  // Planar square: continuum mean width is 2*(width_x+width_y)/pi-ish bounded; Fibonacci approx converges near bounds.
  assert.ok(square.meanWidth > 1.9 && square.meanWidth < 4, 'support width within planar bounds: ' + square.meanWidth);
  const dirs = fibonacciDirections(ATG_FIBONACCI_SAMPLE_COUNT);
  assert.equal(dirs.length, 162);
  for (const d of dirs) {
    const len = Math.hypot(d.x, d.y, d.z);
    assert.ok(Math.abs(len - 1) < 1e-9, 'unit direction');
  }
  const hull = convexHull2d([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }, { x: 0.5, y: 0.5 }]);
  assert.equal(hull.length, 4);
});

test('ATG layout: deterministic byte-identical coordinates with zero Math.random in source', () => {
  const src = fs.readFileSync(path.resolve('ontology/atg-layout/atg-layout.mts'), 'utf8');
  assert.ok(!/Math\.random\s*\(/.test(src), 'ATG engine must not call Math.random()');
  assert.ok(src.includes('not a theorem proof'), 'honesty declaration present');
  for (const mode of ATG_LAYOUT_MODES) {
    const a = buildAtgLayout({ graph: smallGraph(), mode });
    const b = buildAtgLayout({ graph: smallGraph(), mode });
    assert.equal(JSON.stringify(a.sites), JSON.stringify(b.sites), mode + ' sites deterministic');
    assert.equal(JSON.stringify(a.factors), JSON.stringify(b.factors), mode + ' factors deterministic');
    assert.equal(a.schema, ATG_LAYOUT_SCHEMA);
    assert.equal(a.declaration, ATG_LAYOUT_DECLARATION);
    assert.equal(a.mode, mode);
    assert.ok(a.stats.siteCount > 0);
    assert.ok(a.stats.factorCount > 0);
    assert.ok(Number.isFinite(a.stats.totalMeanWidth));
  }
});

test('ATG layout: hilbert-3d height is log-degree proxy and basisCid stays separate from rid', () => {
  const r = buildAtgLayout({ graph: smallGraph(), mode: 'hilbert-3d' });
  assert.equal(r.basisCid, 'bafyreiatsmalltestbasis');
  assert.equal(r.rid, null);
  assert.equal(r.stats.basisCid, 'bafyreiatsmalltestbasis');
  for (const s of r.sites) {
    assert.ok(s.archimedeanHeight >= 0);
    assert.equal(s.archimedeanHeight, s.height);
    assert.ok(s.placeProxy >= 2);
    assert.ok(Number.isFinite(s.point.x) && Number.isFinite(s.point.y) && Number.isFinite(s.point.z));
  }
  const pm = buildAtgLayout({ positionMap: canonicalPositionMap, mode: 'hilbert-3d' });
  assert.equal(pm.rid, canonicalPositionMap.rid);
  assert.ok(pm.basisCid);
  assert.notEqual(pm.basisCid, pm.rid, 'basisCid and rid never mixed');
  assert.ok(pm.axisSetRid);
});

test('ATG layout: mean-width-relaxed reports initial vs relaxed cost and does not collapse', () => {
  const r = buildAtgLayout({ graph: smallGraph(), mode: 'mean-width-relaxed' });
  assert.ok(r.relaxation, 'relaxation telemetry present');
  assert.equal(r.relaxation!.iterationCount, 24);
  assert.ok(r.relaxation!.initialTotalMeanWidth > 0);
  assert.ok(r.relaxation!.relaxedTotalMeanWidth <= r.relaxation!.initialTotalMeanWidth, 'relaxation does not increase cost here');
  assert.equal(r.relaxation!.converged, r.relaxation!.relaxedTotalMeanWidth <= r.relaxation!.initialTotalMeanWidth);
  const coords = r.sites.map((s) => s.point.x + ',' + s.point.y + ',' + s.point.z);
  assert.equal(new Set(coords).size, coords.length, 'no site collapse to a single point');
  const pm = buildAtgLayout({ positionMap: canonicalPositionMap, mode: 'mean-width-relaxed' });
  assert.ok(pm.relaxation);
  assert.equal(pm.sites.length, 7);
});

test('ATG layout: adelic-shells emits placeProxy shells and productFormulaBalance proxy', () => {
  const r = buildAtgLayout({ graph: smallGraph(), mode: 'adelic-shells' });
  assert.ok(r.productFormulaBalance, 'product formula balance present');
  assert.ok(r.productFormulaBalance!.definition.includes('proxy'));
  assert.ok(Math.abs(r.productFormulaBalance!.normalizedBalance) <= 1);
  const proxies = new Set(r.sites.map((s) => s.placeProxy));
  assert.ok(proxies.size >= 2, 'multiple place shells');
  for (const s of r.sites) assert.ok(s.placeLabel.startsWith('place:'));
  assert.ok(r.lossDeclaration.includes('not arithmetic primality') || r.lossDeclaration.includes('ultrametric'));
});

test('ATG layout: layered-tensor stacks connector/object-type/fact strata on z', () => {
  const r = buildAtgLayout({ graph: smallGraph(), mode: 'layered-tensor' });
  const byKindZ = new Map<string, number[]>();
  for (const s of r.sites) {
    const arr = byKindZ.get(s.kind) ?? []; arr.push(s.point.z); byKindZ.set(s.kind, arr);
  }
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  assert.ok(avg(byKindZ.get('connector')!) > avg(byKindZ.get('object-type')!), 'connector plane above object-type');
  assert.ok(avg(byKindZ.get('object-type')!) > avg(byKindZ.get('fact')!), 'object-type plane above fact');
  const pm = buildAtgLayout({ positionMap: canonicalPositionMap, mode: 'layered-tensor' });
  const proposed = pm.sites.find((s) => s.lifecycle === 'proposed')!;
  const accepted = pm.sites.find((s) => s.lifecycle === 'accepted')!;
  assert.ok(proposed.point.z > accepted.point.z, 'proposed delta plane above accepted');
});

test('ATG layout: all 4 modes on seeded graph, oac-six-ways, and edge cases', () => {
  const seeded = createDefaultOntologySnapshot();
  const graph = buildOntologyGraph(seeded, { maxNodes: 500 });
  for (const mode of ATG_LAYOUT_MODES) {
    const r = buildAtgLayout({ graph, mode });
    assert.equal(r.stats.siteCount, graph.nodes.length, mode + ' seeded sites');
    assert.ok(r.stats.factorCount >= r.stats.edgeCount, mode + ' factors cover edges');
    const pm = buildAtgLayout({ positionMap: canonicalPositionMap, mode });
    assert.equal(pm.stats.siteCount, 7, mode + ' position-map sites');
    assert.ok(pm.stats.factorCount >= 1);
  }
  for (const mode of ATG_LAYOUT_MODES) {
    const empty = buildAtgLayout({ graph: { schema: 'yataverse.ontology.graph/v1', nodes: [], edges: [] }, mode });
    assert.equal(empty.stats.siteCount, 0);
    assert.equal(empty.stats.totalMeanWidth, 0);
    const one = buildAtgLayout({ graph: { nodes: [{ id: 'a', label: 'A', kind: 'fact', layer: 'fact', meta: {} }], edges: [] }, mode });
    assert.equal(one.stats.siteCount, 1);
    assert.equal(one.factors.length, 0);
    const disconnected = buildAtgLayout({
      graph: {
        nodes: [
          { id: 'a', label: 'A', kind: 'connector', layer: 'connector', meta: {} },
          { id: 'b', label: 'B', kind: 'connector', layer: 'connector', meta: {} },
          { id: 'c', label: 'C', kind: 'fact', layer: 'fact', meta: {} },
        ],
        edges: [{ id: 'e1', from: 'a', to: 'b', kind: 'join', label: 'j', meta: {} }],
      },
      mode,
    });
    assert.equal(disconnected.stats.siteCount, 3);
    for (const s of disconnected.sites) assert.ok(Number.isFinite(s.point.x));
  }
  assert.throws(() => buildAtgLayout({ graph: smallGraph(), mode: 'bad-mode' }), /invalid-mode/);
  assert.ok(isAtgLayoutMode('hilbert-3d'));
  assert.ok(!isAtgLayoutMode('Hilbert'));
});

test('ATG DesignDecisions: projection + root-surface recompute with requiresOwner false', () => {
  for (const d of [atgLayoutProjectionDecision(), atgRootSurfaceDecision()]) {
    assert.equal(d.criteriaSetId, 'design-default@2026-12-18.2');
    assert.equal(d.criteriaSetVersion, '2026-12-18.2');
    assert.equal(d.requiresOwner, false, d.decisionId + ' requiresOwner');
    assert.equal(d.outcome, 'agent-executes');
    assert.match(d.inputsDigest, /^[0-9a-f]{64}$/);
    assert.equal(d.policyRef.sha256, '0d00ed08d569be9bf879fbac414775a026a7881a03403312a1668d7d64a13612');
    const recomputed = recomputeAtgDesignDecision(d);
    assert.equal(d.chosenOptionId, recomputed.winner);
    assert.equal(d.inputsDigest, recomputed.inputsDigest);
    assert.deepEqual(d.totals, recomputed.totals);
  }
  assert.equal(atgLayoutProjectionDecision().chosenOptionId, 'a-atg-hilbert-meanwidth');
  assert.deepEqual(atgLayoutProjectionDecision().totals, [
    { optionId: 'a-atg-hilbert-meanwidth', total: 142 },
    { optionId: 'b-spring-force', total: 111 },
    { optionId: 'c-static-svg-grid', total: 90 },
  ]);
  // Root decision evidence must cite the binding script-src none contract (L-2).
  const root = atgRootSurfaceDecision();
  assert.equal(root.chosenOptionId, 'b-dark-static-root-plus-deckgl-viewer');
  assert.deepEqual(root.totals, [
    { optionId: 'b-dark-static-root-plus-deckgl-viewer', total: 146 },
    { optionId: 'a-embed-deckgl-on-root', total: 98 },
  ]);
  const evidenceText = root.scores.flatMap((s) => s.evidence).join(' ');
  assert.ok(evidenceText.includes('script-src'));
  assert.ok(evidenceText.includes('L-2'));
  const layout = buildAtgLayout({ graph: smallGraph(), mode: 'hilbert-3d' });
  assert.equal(layout.designDecisions.length, 2);
});

test('Worker tensor-layout route: modes, fail-closed validation, identity separation', async () => {
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const env = { ...ENV, ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };
  for (const mode of ATG_LAYOUT_MODES) {
    const res = await workerHandle(new Request('https://yataverse.com/ontology/v1/tensor-layout?mode=' + mode), env, deps);
    assert.equal(res.status, 200, mode);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.result.schema, 'yataverse.ontology.atg-layout/v1');
    assert.equal(body.result.mode, mode);
    assert.ok(body.result.sites.length > 0);
    assert.ok(body.declaration.includes('not a theorem proof'));
  }
  const bad = await workerHandle(new Request('https://yataverse.com/ontology/v1/tensor-layout?mode=bad-mode'), env, deps);
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error, 'invalid-mode');
  const badNodes = await workerHandle(new Request('https://yataverse.com/ontology/v1/tensor-layout?maxNodes=9999'), env, deps);
  assert.equal(badNodes.status, 400);
  const badCid = await workerHandle(new Request('https://yataverse.com/ontology/v1/tensor-layout?basisCid=not-a-cid'), env, deps);
  assert.equal(badCid.status, 400);
  const rid = 'ri.ontology.yataverse.position-map.oac-six-ways';
  const pmRes = await workerHandle(new Request('https://yataverse.com/ontology/v1/tensor-layout?positionMapRid=' + encodeURIComponent(rid) + '&mode=layered-tensor'), env, deps);
  assert.equal(pmRes.status, 200);
  const pmBody = await pmRes.json();
  assert.equal(pmBody.result.rid, rid);
  assert.notEqual(pmBody.result.basisCid, rid);
  assert.equal(pmBody.result.stats.siteCount, 7);
  const pmBadRid = await workerHandle(new Request('https://yataverse.com/ontology/v1/tensor-layout?positionMapRid=not-a-rid'), env, deps);
  assert.equal(pmBadRid.status, 400);
  const pmMissing = await workerHandle(new Request('https://yataverse.com/ontology/v1/tensor-layout?positionMapRid=' + encodeURIComponent('ri.ontology.yataverse.position-map.does-not-exist')), env, deps);
  assert.equal(pmMissing.status, 404);
  // Existing routes untouched.
  const graphRes = await workerHandle(new Request('https://yataverse.com/ontology/graph'), env, deps);
  assert.equal(graphRes.status, 200);
  assert.equal((await graphRes.json()).result.schema, 'yataverse.ontology.graph/v1');
  const catalogRes = await workerHandle(new Request('https://yataverse.com/ontology/v1/position-maps'), env, deps);
  assert.equal(catalogRes.status, 200);
});

test('Worker surfaces: ATG viewer app, dark root, position-map, CSP, no innerHTML', async () => {
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const env = { ...ENV, ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };
  // Root stays script-src none (L-2 contract) with dark ATG preview.
  const home = await workerHandle(new Request('https://yataverse.com/'), env, deps);
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-security-policy') ?? '', /script-src 'none'/);
  const homeBody = await home.text();
  assert.match(homeBody, /data-service="yataverse-bytes"/);
  assert.match(homeBody, /data-default-basis-cid=/);
  assert.match(homeBody, /data-screen-id="yataverse\.home"/);
  assert.match(homeBody, /\/ontology\/viewer/);
  assert.match(homeBody, /data-atg-mode="hilbert-3d"/);
  assert.match(homeBody, /not a theorem proof/);
  assert.ok(!homeBody.includes('dangerouslySetInnerHTML'));
  // ATG viewer app on browser HTML requests and via assets.
  const viewer = await workerHandle(new Request('https://yataverse.com/ontology/viewer', { headers: { accept: 'text/html,application/xhtml+xml' } }), env, deps);
  assert.equal(viewer.status, 200);
  const viewerBody = await viewer.text();
  assert.match(viewerBody, /yataverse-viewer-root/);
  assert.match(viewerBody, /\/ontology\/viewer\/app\.js/);
  const viewerJs = await workerHandle(new Request('https://yataverse.com/ontology/viewer/app.js'), env, deps);
  assert.equal(viewerJs.status, 200);
  const jsText = await viewerJs.text();
  assert.ok(jsText.length > 1000);
  assert.match(jsText, /ATG|atg-observatory|tensor/);
  // Bundled React may contain the identifier string; our sources must not call it.
  for (const rel of ['web/src/atg/observatory.tsx', 'web/src/atg/svg.tsx', 'web/src/viewer/ViewerApp.tsx', 'web/src/position-map/PositionMapViewer.tsx']) {
    assert.ok(!fs.readFileSync(path.resolve(rel), 'utf8').includes('dangerouslySetInnerHTML'), rel);
  }
  // Classic fallbacks still serve.
  const classic = await workerHandle(new Request('https://yataverse.com/ontology/viewer?format=html'), env, deps);
  assert.equal(classic.status, 200);
  assert.match(await classic.text(), /id="yv-node-inspector"/);
  const svg = await workerHandle(new Request('https://yataverse.com/ontology/viewer?format=svg'), env, deps);
  assert.equal(svg.status, 200);
  assert.match(await svg.text(), /^<svg /);
  // Position-map dark ATG surfaces.
  const pmViewer = await workerHandle(new Request('https://yataverse.com/ontology/position-map'), env, deps);
  assert.equal(pmViewer.status, 200);
  assert.match(await pmViewer.text(), /yataverse-position-map-root/);
  const pmJs = await workerHandle(new Request('https://yataverse.com/ontology/position-map/app.js'), env, deps);
  assert.equal(pmJs.status, 200);
  const pmSvg = await workerHandle(new Request('https://yataverse.com/ontology/position-map/' + encodeURIComponent(canonicalPositionMap.rid) + '?format=svg'), env, deps);
  assert.equal(pmSvg.status, 200);
  const pmSvgBody = await pmSvg.text();
  assert.match(pmSvgBody, /^<svg /);
  assert.match(pmSvgBody, /data-rid="ri\.ontology\.yataverse\.position-map-subject\.kotoba"/);
  assert.match(pmSvgBody, /data-atg-mode=/);
  // Static hygiene across new sources.
  for (const rel of ['web/src/atg/observatory.tsx', 'web/src/atg/svg.tsx', 'web/src/viewer/ViewerApp.tsx', 'web/src/position-map/PositionMapViewer.tsx']) {
    const srcText = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!srcText.includes('dangerouslySetInnerHTML'), rel + ' must not use innerHTML');
    const withoutSvgNs = srcText.split('http://www.w3.org/2000/svg').join('');
    assert.ok(!withoutSvgNs.includes('http://') && !/(src|href)="https:\/\//.test(withoutSvgNs), rel + ' must not pull external CDNs');
  }
});
