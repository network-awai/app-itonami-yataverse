// AWAI-4672: Information is Physics monograph top + 1-click catalog orbit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultOntologySnapshot, renderYataverseHomeHtml } from '../src/ontology-viz.mts';
import { getOntologySchema } from '../src/ontology-viewer.mts';
import { DOMAIN_CATALOG, CROSS_DOMAIN_BRIDGES, getDomainEntry } from '../ontology/catalog/domain-catalog.mts';
import { buildAtgLayout, ATG_LAYOUT_MODES } from '../ontology/atg-layout/atg-layout.mts';
import {
  projectSqlRowsToAtgGraph,
  monographTopDesignDecision,
  recomputeMonographTopDesignDecision,
  MONOGRAPH_TOP_DECISION_ID,
} from '../ontology/atg-layout/sql-projection.mts';
import {
  materializeCatalogDatasets,
  withCatalogDatasets,
  runQueryOnCatalogDatasets,
  CATALOG_DATASET_TABLES,
  CATALOG_ORBIT_PRESETS,
  catalogOrbitPresetById,
} from '../web/src/sql-worker/catalog-datasets.mts';
import { runClientSqlOnCatalogDatasets } from '../web/src/sql-worker/client-sql-engine.mts';
import { createDefaultOntologySnapshot as seededSnapFn } from '../src/ontology-viz.mts';

function mockCatalogFeed(extra013 = false) {
  const domains = DOMAIN_CATALOG.map((d) => ({
    domainId: d.domainId,
    displayName: d.displayName,
    queryability: d.queryability,
    storagePlane: d.storagePlane,
    entityCount: d.entityCount,
    shardCount: d.shardCount,
    license: d.license,
    commercialOk: d.commercialOk,
    sourceRepo: d.sourceRepo,
    objectTypes: d.objectTypes,
  }));
  if (extra013) {
    domains.push({
      domainId: 'mock-extra-domain',
      displayName: 'Mock Extra Domain',
      queryability: 'live-indexed',
      storagePlane: 'partitioned-index',
      entityCount: 12345,
      shardCount: 7,
      license: 'CC-BY-SA-4.0',
      commercialOk: true,
      sourceRepo: 'network-awai/app-itonami-yataverse',
      objectTypes: [{ apiName: 'MockExtraArticle', rid: 'ri.ontology.yataverse.domain-mock-extra-domain.mockextraarticle', primaryKey: 'articleId', displayProperty: 'title', description: 'Mock extra domain article.' }],
    } as never);
  }
  return { ok: true, domains, crossDomainBridges: CROSS_DOMAIN_BRIDGES };
}

test('monograph top: title, h1, equation, metrics, search, drawer, data attrs, no literal escapes', () => {
  const snap = createDefaultOntologySnapshot();
  const schema = getOntologySchema();
  const html = renderYataverseHomeHtml(snap, { schema });
  assert.match(html, /<title>Yataverse[^<]*Information is Physics<\/title>/);
  assert.match(html, /<h1>Information is Physics\.<\/h1>/);
  assert.match(html, /Its geometry is a tensor space\./);
  assert.match(html, /cost\(S\) = w\(conv\(S\)\)/);
  assert.match(html, /conv\(a, b, c\)/);
  assert.match(html, /site a/);
  assert.match(html, /site b/);
  assert.match(html, /site c/);
  assert.match(html, /ATG-inspired projection/);
  const partitioned = getDomainEntry('partitioned-index');
  const corporate = getDomainEntry('corporate');
  assert.ok(partitioned?.entityCount === 37246599);
  assert.match(html, /37,246,599/);
  assert.match(html, /955 shards/);
  assert.match(html, new RegExp(String(DOMAIN_CATALOG.length) + ' domains'));
  assert.ok(corporate?.entityCount === 250792);
  assert.match(html, /250,792/);
  assert.match(html, /0 server SQL/);
  assert.match(html, /<form[^>]*method="get"[^>]*action="\/wiki"/);
  assert.match(html, /name="q"/);
  assert.match(html, /Search entities, laws, medicine, corporations, math/);
  assert.match(html, /<details/);
  const drawerIdx = html.indexOf('yv-home-cid');
  const detailsIdx = html.indexOf('<details');
  assert.ok(detailsIdx !== -1 && drawerIdx > detailsIdx, 'CID form inside collapsed details');
  assert.match(html, /id="yv-home-cid"/);
  assert.match(html, /data-service="yataverse-bytes"/);
  assert.match(html, /data-default-basis-cid=/);
  assert.match(html, /data-screen-id="yataverse\.home"/);
  assert.match(html, /data-status="ready"/);
  assert.match(html, /\/ontology\/viewer\?preset=catalog-bridges/);
  assert.match(html, /\/ontology\/viewer\?preset=mathematics/);
  assert.match(html, /\/ontology\/graph/);
  assert.match(html, /\/ontology\/v1\/schema/);
  assert.match(html, /\/ontology\/v1\/catalog/);
  assert.match(html, /\/health/);
  assert.match(html, /\/llms\.txt/);
  assert.match(html, /\/app/);
  assert.ok(!html.includes('\\u'), 'zero literal unicode escapes in rendered home');
});

test('catalog datasets: dynamic ingestion including mock extra domain, 0 server SQL', () => {
  const base = createDefaultOntologySnapshot();
  const feed12 = mockCatalogFeed(false);
  const rows12 = materializeCatalogDatasets({ catalogFeed: feed12 });
  assert.equal(rows12.catalog_domains.length, DOMAIN_CATALOG.length);
  assert.ok(CATALOG_DATASET_TABLES.includes('catalog_domains'));
  const merged12 = withCatalogDatasets(base as never, { catalogFeed: feed12 });
  assert.equal(merged12.catalogDatasetDomainCount, DOMAIN_CATALOG.length);
  const liveCount = DOMAIN_CATALOG.filter((d) => d.queryability !== 'metadata-only').length;
  assert.equal(getDomainEntry('wikipedia-hyakka')?.queryability, 'live-snapshot');
  assert.ok(liveCount >= 6, 'live domains include promoted wikipedia-hyakka, got ' + liveCount);
  const feed13 = mockCatalogFeed(true);
  const merged13 = withCatalogDatasets(base as never, { catalogFeed: feed13 });
  assert.equal(merged13.catalogDatasetDomainCount, DOMAIN_CATALOG.length + 1);
  const res13 = runQueryOnCatalogDatasets(merged13 as never, "SELECT id, display_name, wiki_href FROM catalog_domains WHERE id = 'mock-extra-domain'");
  assert.equal(res13.serverSqlCalls, 0);
  assert.equal(res13.rowCount, 1);
  assert.equal(res13.rows[0].id, 'mock-extra-domain');
  assert.match(String(res13.rows[0].wiki_href), /mock-extra-domain/);
  const hyakkaRes = runQueryOnCatalogDatasets(merged13 as never, "SELECT id, queryability, wiki_href FROM catalog_domains WHERE id = 'wikipedia-hyakka'");
  assert.equal(hyakkaRes.serverSqlCalls, 0);
  assert.equal(hyakkaRes.rowCount, 1);
  assert.equal(hyakkaRes.rows[0].queryability, 'live-snapshot');
});

test('catalog orbit presets execute with 0 server SQL and project into all 4 ATG modes preserving wiki_href', () => {
  const base = createDefaultOntologySnapshot();
  const merged = withCatalogDatasets(base as never, { catalogFeed: mockCatalogFeed(true) });
  for (const preset of CATALOG_ORBIT_PRESETS) {
    const res = runClientSqlOnCatalogDatasets({ tables: merged.tables, basisCid: base.basisCid }, preset.sql);
    assert.equal(res.telemetry.serverSqlCalls, 0, preset.id);
    assert.equal(res.telemetry.executionPlane, 'client-web-worker', preset.id);
    assert.ok(res.telemetry.sourceKind === 'catalog-datasets' || res.telemetry.sourceKind === 'snapshot-car', preset.id);
    assert.ok(res.rowCount > 0, preset.id + ' rows: ' + JSON.stringify(res.rows).slice(0, 200));
    const graph = projectSqlRowsToAtgGraph(res, { basisCid: base.basisCid, query: preset.sql });
    assert.ok(graph.nodes.length > 0, preset.id + ' nodes');
    for (const mode of ATG_LAYOUT_MODES) {
      const layout = buildAtgLayout({ graph, mode });
      assert.equal(layout.mode, mode, preset.id + '/' + mode);
      assert.ok(layout.stats.siteCount > 0, preset.id + '/' + mode);
    }
    if (preset.id === 'catalog-bridges') {
      assert.ok(graph.edges.length > 0, 'bridges become edges');
      const withWiki = graph.nodes.filter((n: any) => n.meta?.wiki_href);
      assert.ok(withWiki.length > 0, 'wiki_href preserved on catalog nodes');
    }
    if (preset.id === 'position-map') {
      const withWiki = graph.nodes.filter((n: any) => n.meta?.wiki_href);
      assert.ok(withWiki.length > 0, 'wiki_href preserved on position subjects');
    }
  }
  assert.equal(catalogOrbitPresetById('catalog-bridges')?.id, 'catalog-bridges');
  assert.equal(catalogOrbitPresetById('value-chain')?.id, 'value-chain');
  assert.equal(catalogOrbitPresetById('position-map')?.id, 'position-map');
  assert.equal(catalogOrbitPresetById('mathematics')?.id, 'mathematics');
  assert.equal(catalogOrbitPresetById('nope'), null);
});

test('monograph DesignDecision recomputes with unique winner and requiresOwner false', () => {
  const decision = monographTopDesignDecision();
  assert.equal(decision.decisionId, MONOGRAPH_TOP_DECISION_ID);
  assert.equal(decision.scope, 'codex:AWAI-4672');
  assert.equal(decision.chosenOptionId, 'a-editorial-monograph-plus-catalog-3d-presets');
  assert.equal(decision.requiresOwner, false);
  assert.match(decision.inputsDigest, /^[0-9a-f]{64}$/);
  const totals = decision.totals;
  assert.equal(totals[0].optionId, 'a-editorial-monograph-plus-catalog-3d-presets');
  assert.ok(totals[0].total > totals[1].total, 'unique winner');
  const recomputed = recomputeMonographTopDesignDecision(decision);
  assert.equal(recomputed.winner, decision.chosenOptionId);
  assert.equal(recomputed.requiresOwner, false);
  assert.equal(recomputed.inputsDigest, decision.inputsDigest);
});
