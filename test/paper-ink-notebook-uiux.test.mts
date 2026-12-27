// AWAI-4700: Sumi & Washi Scientific Monograph x Living Research Notebook UI/UX tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createDefaultOntologySnapshot, renderYataverseHomeHtml } from '../src/ontology-viz.mts';
import { getOntologySchema } from '../src/ontology-viewer.mts';
import { DOMAIN_CATALOG } from '../ontology/catalog/domain-catalog.mts';
import {
  paperInkNotebookDesignDecision,
  recomputePaperInkNotebookDesignDecision,
  PAPER_INK_NOTEBOOK_DECISION_ID,
  PAPER_INK_OPTION_A,
} from '../ontology/app-architecture/paper-ink-notebook-decision.mts';
import { POSITION_MAP_CRITERIA_POLICY_BLOB, POSITION_MAP_CRITERIA_POLICY_SHA256 } from '../ontology/position-map/position-map.mts';
import {
  jewelColorForSite,
  computeGeometricDelta,
  JEWEL_PALETTE_PAPER,
  JEWEL_PALETTE_NIGHT,
} from '../web/src/atg/theme.mts';

test('AWAI-4700 home: Washi & Sumi notebook cells, Fig. 1, no typo, dynamic domain count, script-src none', () => {
  const snap = createDefaultOntologySnapshot();
  const schema = getOntologySchema();
  const html = renderYataverseHomeHtml(snap, { schema });
  assert.match(html, /#f7f5f0/);
  assert.match(html, /#f2efe7/);
  assert.match(html, /#b93815/);
  assert.match(html, /<title>Yataverse — Information is Physics<\/title>/);
  assert.match(html, /<h1>Information is Physics\.<\/h1>/);
  assert.ok(html.includes('[01]'), 'cell [01] marker');
  assert.ok(html.includes('[02]'), 'cell [02] marker');
  assert.ok(html.includes('[03]'), 'cell [03] marker');
  assert.ok(html.includes('Fig. 1.'), 'Fig. 1 plate caption');
  assert.ok(!html.includes('& —'), 'stray & — typo must be removed');
  assert.ok(!html.includes('#040712') && !html.includes('#07090f'), 'no legacy dark navy background on home');
  assert.ok(html.includes(String(DOMAIN_CATALOG.length) + ' domains'), 'dynamic DOMAIN_CATALOG.length');
  assert.match(html, /<form[^>]*method="get"[^>]*action="\/wiki"/);
  assert.match(html, /id="yv-home-cid"/);
  const detailsIdx = html.indexOf('<details');
  const cidIdx = html.indexOf('yv-home-cid');
  assert.ok(detailsIdx !== -1 && cidIdx > detailsIdx, 'CID form stays inside collapsed details');
  assert.ok(!/\\u[0-9a-fA-F]{4}/.test(html), 'zero literal unicode escapes');
});

test('AWAI-4700 jewel palette: vivid non-gray distinct RGB across all domains & unknown IDs in both themes', () => {
  const samples = [
    { id: 'geospatial', label: 'Geospatial', kind: 'other' },
    { id: 'corporate', label: 'Corporate', kind: 'other' },
    { id: 'medical', label: 'Medical', kind: 'other' },
    { id: 'value-chain', label: 'SupplyChainBenchmark', kind: 'other' },
    { id: 'wikipedia-hyakka', label: 'Wikipedia Hyakka', kind: 'other' },
    { id: 'crypto-sanctions', label: 'Sanctions', kind: 'other' },
    { id: 'kotoba', label: 'Kotoba OaC', kind: 'subject', lifecycle: 'proposed' },
    { id: 'palantir', label: 'Palantir OSDK', kind: 'subject', lifecycle: 'accepted' },
    { id: 'unknown-xyz-node', label: 'Mystery', kind: 'other' },
  ];
  for (const theme of ['paper', 'night'] as const) {
    const seenHex = new Set<string>();
    for (const s of samples) {
      const c = jewelColorForSite(s, theme);
      const [r, g, b] = c.rgb;
      const spread = Math.max(r, g, b) - Math.min(r, g, b);
      assert.ok(spread >= 40, theme + ' color for ' + s.id + ' must not be gray (spread=' + spread + ', hex=' + c.hex + ')');
      seenHex.add(c.hex);
    }
    assert.ok(seenHex.size >= 5, theme + ' must yield at least 5 distinct jewel hues, got ' + seenHex.size);
  }
  assert.equal(jewelColorForSite({ id: 'corporate' }, 'paper').hex, JEWEL_PALETTE_PAPER.vermilion.hex);
  assert.equal(jewelColorForSite({ id: 'geospatial' }, 'paper').hex, JEWEL_PALETTE_PAPER.cobalt.hex);
  assert.equal(jewelColorForSite({ id: 'medical' }, 'paper').hex, JEWEL_PALETTE_PAPER.viridian.hex);
  assert.equal(jewelColorForSite({ id: 'wikipedia-hyakka' }, 'night').hex, JEWEL_PALETTE_NIGHT.plum.hex);
});

test('AWAI-4700 geometric delta: deterministic baseline, positive, negative, and zero deltas', () => {
  const m1 = { siteCount: 10, factorCount: 14, totalMeanWidth: 100.25, maxFactorMeanWidth: 42.1 };
  const base = computeGeometricDelta(m1, null);
  assert.equal(base.deltaMeanWidth, null);
  assert.equal(base.deltaSites, null);
  assert.equal(base.formattedDeltaWidth, 'baseline');

  const m2 = { siteCount: 13, factorCount: 18, totalMeanWidth: 142.75, maxFactorMeanWidth: 50.0 };
  const inc = computeGeometricDelta(m2, m1);
  assert.equal(inc.deltaMeanWidth, 42.5);
  assert.equal(inc.deltaSites, 3);
  assert.equal(inc.deltaFactors, 4);
  assert.equal(inc.formattedDeltaWidth, '+42.50');

  const dec = computeGeometricDelta(m1, m2);
  assert.equal(dec.deltaMeanWidth, -42.5);
  assert.equal(dec.formattedDeltaWidth, '-42.50');

  const same = computeGeometricDelta(m1, m1);
  assert.equal(same.deltaMeanWidth, 0);
  assert.equal(Object.is(same.deltaMeanWidth, -0), false);
  assert.equal(same.formattedDeltaWidth, '0.00');
});

test('AWAI-4700 DesignDecision: unique winner, requiresOwner false, pinned policy & digest recompute', () => {
  const d = paperInkNotebookDesignDecision;
  assert.equal(d.decisionId, PAPER_INK_NOTEBOOK_DECISION_ID);
  assert.equal(d.scope, 'codex:AWAI-4700');
  assert.equal(d.chosenOptionId, PAPER_INK_OPTION_A);
  assert.equal(d.requiresOwner, false);
  assert.equal(d.outcome, 'agent-executes');
  assert.equal(d.policyRef.blobSha, POSITION_MAP_CRITERIA_POLICY_BLOB);
  assert.equal(d.policyRef.sha256, POSITION_MAP_CRITERIA_POLICY_SHA256);
  assert.match(d.inputsDigest, /^[0-9a-f]{64}$/);
  const recomputed = recomputePaperInkNotebookDesignDecision(d);
  assert.equal(recomputed.winner, PAPER_INK_OPTION_A);
  assert.equal(recomputed.requiresOwner, false);
  assert.equal(recomputed.inputsDigest, d.inputsDigest);
  assert.ok(d.totals[0]!.total > d.totals[1]!.total);
  assert.ok(d.totals[0]!.total > d.totals[2]!.total);
});

test('AWAI-4700 Worker routes: Washi palette, strict CSP, zero dangerouslySetInnerHTML across updated sources', async () => {
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const env = { ...ENV, ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };

  const home = await handle(new Request('https://yataverse.com/'), env, deps);
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-security-policy') ?? '', /script-src 'none'/);
  assert.match(await home.text(), /#f7f5f0/);

  const pmSvg = await handle(new Request('https://yataverse.com/ontology/position-map?format=svg'), env, deps);
  assert.equal(pmSvg.status, 200);
  const pmSvgBody = await pmSvg.text();
  assert.match(pmSvgBody, /^<svg /);
  assert.match(pmSvgBody, /#f2efe7/);
  assert.ok(!pmSvgBody.includes('#040712'));

  const wikiHtml = await handle(new Request('https://yataverse.com/wiki?format=html'), env, deps);
  assert.equal(wikiHtml.status, 200);
  const wikiBody = await wikiHtml.text();
  assert.match(wikiBody, /#f7f5f0/);
  assert.ok(!wikiBody.includes('#040712'));

  for (const p of ['/app', '/ontology/viewer', '/ontology/position-map', '/ontology/workbench']) {
    const res = await handle(new Request('https://yataverse.com' + p, { headers: { accept: 'text/html' } }), env, deps);
    assert.equal(res.status, 200, p);
    assert.match(res.headers.get('content-security-policy') ?? '', /script-src 'self'/, p);
    assert.match(res.headers.get('content-security-policy') ?? '', /worker-src 'self'/, p);
  }

  for (const rel of [
    'web/src/atg/theme.mts',
    'web/src/atg/observatory.tsx',
    'web/src/atg/svg.tsx',
    'web/src/spa/shell-context.tsx',
    'web/src/spa/YataverseSpaApp.tsx',
    'web/src/spa/DriveView.tsx',
    'web/src/viewer/ViewerApp.tsx',
    'web/src/position-map/PositionMapViewer.tsx',
    'web/src/wiki/ObjectWikiApp.tsx',
    'web/src/components/YataverseWorkbenchApp.tsx',
  ]) {
    const text = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!text.includes('dangerouslySetInnerHTML'), rel);
  }
});
