import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  DOMAIN_CATALOG,
  CROSS_DOMAIN_BRIDGES,
  domainCatalogSummary,
  getDomainEntry,
  validateDomainCatalog,
  wikiDesignDecision,
  DOMAIN_CATALOG_SCHEMA,
} from '../ontology/catalog/domain-catalog.mts';
import { recomputeDesignDecisionFor } from '../ontology/position-map/position-map.mts';
import { resolveWikiObject, searchWikiObjects, listSeededWikiObjects } from '../ontology/wiki/object-wiki.mts';

test('AWAI-4650 catalog: validates, honest counts, commercialOk, RID form, private rejected', () => {
  assert.equal(DOMAIN_CATALOG_SCHEMA, 'yataverse.ontology.domain-catalog/v1');
  assert.deepEqual(validateDomainCatalog(DOMAIN_CATALOG).map((d) => d.domainId), DOMAIN_CATALOG.map((d) => d.domainId));
  for (const entry of DOMAIN_CATALOG) {
    assert.equal(entry.commercialOk, true, entry.domainId);
    assert.ok(entry.sourceRef.length > 0, entry.domainId);
    assert.equal(entry.rid, 'ri.ontology.yataverse.domain.' + entry.domainId);
    assert.ok(entry.objectTypes.length >= 1, entry.domainId);
    assert.ok(entry.defaultSqlPreset.startsWith('SELECT '), entry.domainId);
    assert.ok(!/collection-1|private-pack|encrypted-pack/i.test(entry.domainId + ' ' + entry.description), entry.domainId);
    if (entry.entityCount !== null) assert.ok(Number.isInteger(entry.entityCount) && entry.entityCount >= 0, entry.domainId);
  }
  const corp = getDomainEntry('corporate')!;
  assert.equal(corp.entityCount, 250792);
  assert.equal(corp.basisCid, 'bafyreigcmb2f77imvay2xfn7v2pr4hcobdqwdxchtu6td3z26vqkumbnxm');
  const idx = getDomainEntry('partitioned-index')!;
  assert.equal(idx.entityCount, 37246599);
  assert.equal(idx.shardCount, 955);
  const med = getDomainEntry('medical')!;
  assert.equal(med.entityCount, null);
  assert.equal(med.queryability, 'metadata-only');
  assert.match(med.queryabilityReason, /pending public Range access/);
  const summary = domainCatalogSummary();
  assert.equal(summary.domainCount, DOMAIN_CATALOG.length);
  assert.ok(summary.queryableNowDomains.includes('partitioned-index'));
  assert.ok(summary.metadataOnlyDomains.includes('medical'));
  assert.ok(CROSS_DOMAIN_BRIDGES.length >= 5);
  for (const bridge of CROSS_DOMAIN_BRIDGES) {
    assert.ok(getDomainEntry(bridge.fromDomain), bridge.apiName);
    assert.ok(getDomainEntry(bridge.toDomain), bridge.apiName);
    assert.equal(bridge.fromDomain !== bridge.toDomain, true, bridge.apiName);
  }
  assert.throws(() => validateDomainCatalog([{ ...corp, commercialOk: false }]), /commercialOk/);
  assert.throws(() => validateDomainCatalog([{ ...corp, rid: corp.basisCid! }]), /rid must be/);
  assert.throws(() => validateDomainCatalog([{ ...corp, entityCount: -1 }]), /entityCount/);
  assert.throws(() => validateDomainCatalog([{ ...corp, domainId: 'Collection-1' }]), /invalid domainId|private/);
});

test('AWAI-4650 wiki: seeded objects resolve with symmetric links and cross-domain hops', () => {
  const msc = resolveWikiObject('mathematics', 'Msc2020Code', '00A05');
  assert.equal(msc.ok, true);
  if (!msc.ok) return;
  assert.equal(msc.card.status, 'observed');
  assert.match(msc.card.rid, /^ri\.ontology\.yataverse\.wiki-mathematics\./);
  assert.ok(msc.card.outboundLinks.some((l) => l.targetDomain === 'position-map' && l.crossDomain));
  assert.ok(msc.card.inboundLinks.length >= 6);
  const kotoba = resolveWikiObject('position-map', 'PositioningSubject', 'kotoba');
  assert.equal(kotoba.ok, true);
  if (!kotoba.ok) return;
  assert.equal(kotoba.card.title, 'Kotoba OaC');
  assert.ok(kotoba.card.outboundLinks.some((l) => l.targetPk === 'palantir'));
  assert.ok(kotoba.card.inboundLinks.some((l) => l.targetPk === 'palantir'));
  assert.ok(kotoba.card.inboundLinks.some((l) => l.targetDomain === 'mathematics' && l.crossDomain));
  const palantir = resolveWikiObject('position-map', 'PositioningSubject', 'palantir');
  assert.equal(palantir.ok, true);
  if (!palantir.ok) return;
  assert.ok(palantir.card.outboundLinks.some((l) => l.targetPk === 'kotoba'));
  const bench = resolveWikiObject('value-chain', 'SupplyChainBenchmark', 'awai-app');
  assert.equal(bench.ok, true);
  if (!bench.ok) return;
  assert.equal(bench.card.title, 'Awai app (x402 one-link)');
  assert.ok(bench.card.outboundLinks.some((l) => l.targetHref.includes('ValueChainNode')));
  const node = resolveWikiObject('value-chain', 'ValueChainNode', 'awai-app:creator');
  assert.equal(node.ok, true);
  if (!node.ok) return;
  assert.ok(node.card.inboundLinks.some((l) => l.targetPk === 'awai-app'));
  const schemaPage = resolveWikiObject('medical', 'Substance', 'substance-root');
  assert.equal(schemaPage.ok, true);
  if (!schemaPage.ok) return;
  assert.equal(schemaPage.card.status, 'schema-bridge');
  assert.ok(schemaPage.card.outboundLinks.some((l) => l.targetDomain === 'corporate'));
  assert.ok(schemaPage.card.provenance.basisCid === null);
  const seeded = listSeededWikiObjects();
  assert.ok(seeded.length >= 13);
  assert.ok(seeded.some((o) => o.primaryKey === '00A05'));
});

test('AWAI-4650 wiki: unknown objects 404, invalid segments 400, search bounds fail closed', () => {
  const missingRow = resolveWikiObject('medical', 'Substance', 'NOPE-1');
  assert.equal(missingRow.ok, false);
  if (!missingRow.ok) assert.equal(missingRow.status, 404);
  const missingDomain = resolveWikiObject('nope-domain', 'Substance', 'x');
  assert.equal(missingDomain.ok, false);
  if (!missingDomain.ok) assert.equal(missingDomain.status, 404);
  const badDomain = resolveWikiObject('Bad Domain', 'Substance', 'x');
  assert.equal(badDomain.ok, false);
  if (!badDomain.ok) assert.equal(badDomain.status, 400);
  const badType = resolveWikiObject('medical', 'Bad Type', 'x');
  assert.equal(badType.ok, false);
  if (!badType.ok) assert.equal(badType.status, 400);
  const hit = searchWikiObjects({ query: 'msc' });
  assert.equal(hit.ok, true);
  if (hit.ok) assert.ok(hit.hits.length >= 1);
  const bounded = searchWikiObjects({ query: 'a', limit: 3 });
  assert.equal(bounded.ok, true);
  if (bounded.ok) assert.ok(bounded.hits.length <= 3);
  const tooLong = searchWikiObjects({ query: 'x'.repeat(121) });
  assert.equal(tooLong.ok, false);
  if (!tooLong.ok) assert.equal(tooLong.status, 400);
  const badLimit = searchWikiObjects({ query: 'a', limit: 51 });
  assert.equal(badLimit.ok, false);
  if (!badLimit.ok) assert.equal(badLimit.status, 400);
  const missing = searchWikiObjects({ query: '' });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.status, 400);
  const filtered = searchWikiObjects({ query: 'kotoba', domain: 'position-map' });
  assert.equal(filtered.ok, true);
  if (filtered.ok) assert.ok(filtered.hits.every((h) => h.domainId === 'position-map'));
});

test('AWAI-4650 design decision: unique winner, requiresOwner false, exact digest recomputes', () => {
  assert.equal(wikiDesignDecision.decisionId, 'yataverse.wiki.cross-domain-catalog-explorer');
  assert.equal(wikiDesignDecision.chosenOptionId, 'a-unified-public-catalog-and-object-wiki');
  assert.equal(wikiDesignDecision.requiresOwner, false);
  assert.equal(wikiDesignDecision.outcome, 'agent-executes');
  assert.match(wikiDesignDecision.inputsDigest, /^[0-9a-f]{64}$/);
  const recomputed = recomputeDesignDecisionFor(wikiDesignDecision, { decisionId: 'yataverse.wiki.cross-domain-catalog-explorer', scope: 'codex:AWAI-4650' });
  assert.equal(recomputed.winner, 'a-unified-public-catalog-and-object-wiki');
  assert.equal(recomputed.requiresOwner, false);
  assert.equal(recomputed.inputsDigest, wikiDesignDecision.inputsDigest);
  assert.equal(new Set(wikiDesignDecision.totals.map((t) => t.total)).size, wikiDesignDecision.totals.length);
});

test('AWAI-4650 worker routes: catalog, domains, search, objects, wiki shells, html fallback, home CSP', async () => {
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const { createDefaultOntologySnapshot } = await import('../src/ontology-viz.mts');
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const env = { ...ENV, ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };

  const catalogRes = await handle(new Request('https://yataverse.com/ontology/v1/catalog'), env, deps);
  assert.equal(catalogRes.status, 200);
  const catalog = await catalogRes.json();
  assert.equal(catalog.ok, true);
  assert.equal(catalog.privatePacksExcluded, true);
  assert.equal(catalog.proposalOnly, true);
  assert.equal(catalog.grantsAuthority, false);
  assert.ok(Array.isArray(catalog.domains) && catalog.domains.length >= 10);
  assert.ok(Array.isArray(catalog.crossDomainBridges) && catalog.crossDomainBridges.length >= 5);

  const domainRes = await handle(new Request('https://yataverse.com/ontology/v1/domains/medical'), env, deps);
  assert.equal(domainRes.status, 200);
  const domainBody = await domainRes.json();
  assert.equal(domainBody.domain.domainId, 'medical');
  assert.equal(domainBody.domain.queryability, 'metadata-only');
  const unknownDomain = await handle(new Request('https://yataverse.com/ontology/v1/domains/nope'), env, deps);
  assert.equal(unknownDomain.status, 404);
  const badDomain = await handle(new Request('https://yataverse.com/ontology/v1/domains/Bad%20Domain'), env, deps);
  assert.equal(badDomain.status, 400);

  const searchRes = await handle(new Request('https://yataverse.com/ontology/v1/wiki/search?q=msc'), env, deps);
  assert.equal(searchRes.status, 200);
  const searchBody = await searchRes.json();
  assert.ok(Array.isArray(searchBody.hits) && searchBody.hits.length >= 1);
  const badSearch = await handle(new Request('https://yataverse.com/ontology/v1/wiki/search?q=' + 'x'.repeat(121)), env, deps);
  assert.equal(badSearch.status, 400);
  const noQuery = await handle(new Request('https://yataverse.com/ontology/v1/wiki/search'), env, deps);
  assert.equal(noQuery.status, 400);

  const objectRes = await handle(new Request('https://yataverse.com/ontology/v1/wiki/objects/mathematics/Msc2020Code/00A05'), env, deps);
  assert.equal(objectRes.status, 200);
  const objectBody = await objectRes.json();
  assert.equal(objectBody.card.primaryKey, '00A05');
  assert.ok(objectBody.card.outboundLinks.some((l: { crossDomain: boolean }) => l.crossDomain));
  const missingObject = await handle(new Request('https://yataverse.com/ontology/v1/wiki/objects/medical/Substance/NOPE'), env, deps);
  assert.equal(missingObject.status, 404);

  const wikiRes = await handle(new Request('https://yataverse.com/wiki', { headers: { accept: 'text/html' } }), env, deps);
  assert.equal(wikiRes.status, 200);
  assert.match(await wikiRes.text(), /yataverse-wiki-root/);
  assert.match(wikiRes.headers.get('content-security-policy') ?? '', /script-src 'self'/);

  const wikiHtmlRes = await handle(new Request('https://yataverse.com/wiki?format=html'), env, deps);
  assert.equal(wikiHtmlRes.status, 200);
  const wikiHtml = await wikiHtmlRes.text();
  assert.match(wikiHtml, /Yataverse Wiki/);
  assert.match(wikiHtml, /Cross-Domain|Cross-domain bridges/);
  assert.ok(!wikiHtml.includes('/wiki/app.js'), 'zero-JS fallback must not load the bundle');

  const objectHtmlRes = await handle(new Request('https://yataverse.com/objects/mathematics/Msc2020Code/00A05?format=html'), env, deps);
  assert.equal(objectHtmlRes.status, 200);
  const objectHtml = await objectHtmlRes.text();
  assert.match(objectHtml, /Mathematics in general/);
  assert.match(objectHtml, /What links here/);

  const objectShellRes = await handle(new Request('https://yataverse.com/objects/position-map/PositioningSubject/kotoba', { headers: { accept: 'text/html' } }), env, deps);
  assert.equal(objectShellRes.status, 200);
  assert.match(await objectShellRes.text(), /yataverse-wiki-root/);

  const homeRes = await handle(new Request('https://yataverse.com/', { headers: { accept: 'text/html' } }), env, deps);
  assert.equal(homeRes.status, 200);
  const homeHtml = await homeRes.text();
  assert.match(homeHtml, /href="\/wiki"/);
  assert.match(homeRes.headers.get('content-security-policy') ?? '', /script-src 'none'/);

  const postRes = await handle(new Request('https://yataverse.com/ontology/v1/catalog', { method: 'POST' }), env, deps);
  assert.equal(postRes.status, 405);
});

test('AWAI-4671 wikipedia-hyakka registration: Track 2 entry, metadata-only fail-closed, clean cross-domain bridges', async () => {
  const entry = getDomainEntry('wikipedia-hyakka');
  assert.ok(entry, 'wikipedia-hyakka must be registered');
  assert.equal(entry.rid, 'ri.ontology.yataverse.domain.wikipedia-hyakka');
  assert.equal(entry.sourceRepo, 'cloud-itonami/itonami');
  assert.equal(entry.sourceRef, 'docs/evidence/hyakka-chishiki-coverage-20261221/baseline-coverage.json');
  assert.equal(entry.observedAt, '2026-12-21T14:14:05.597Z');
  assert.equal(entry.entityCount, 3448);
  assert.equal(entry.shardCount, 525);
  assert.equal(entry.bytesStored, 1197462769);
  assert.equal(entry.basisCid, 'bafkreihpuqsvi5gnj76tlgdo5hlo5dntujdufg3mdtqhdcnikbphtyk6yi');
  assert.equal(entry.license, 'Wikidata CC0-1.0; Wikipedia CC BY-SA 4.0 (metadata-only default, fullTextBytesHeld=0)');
  assert.equal(entry.commercialOk, true);
  assert.equal(entry.storagePlane, 'b2-public-sharded');
  // AWAI-4676 promotes the domain to live-snapshot with worker row routes; AWAI-5024 connects the 525 jawiki shards.
  assert.equal(entry.queryability, 'live-snapshot');
  assert.match(entry.queryabilityReason, /fullTextBytesHeld=0/);
  assert.match(entry.queryabilityReason, /54 entities, 82 edges/);
  assert.match(entry.queryabilityReason, /525-shard jawiki-20261201/);
  assert.match(entry.queryabilityReason, /160,582,846 resolved pagelinks/);
  assert.equal(domainCatalogSummary().knownShardCount, 1490);
  assert.ok(!/collection-1|private-pack|encrypted-pack/i.test(entry.domainId + ' ' + entry.description + ' ' + entry.sourceRef));
  assert.deepEqual(entry.objectTypes.map((t) => t.apiName), ['WikipediaArticle', 'WikidataEntity', 'HyakkaClaim']);
  for (const t of entry.objectTypes) {
    assert.equal(t.rid, 'ri.ontology.yataverse.domain-wikipedia-hyakka.' + t.apiName.toLowerCase());
  }
  const linkNames = entry.linkTypes.map((l) => l.apiName);
  for (const expected of ['article-same-as-wikidata', 'wikidata-entity-matches-corporate', 'wikidata-entity-matches-medical', 'wikidata-entity-matches-geospatial']) {
    assert.ok(linkNames.includes(expected), expected);
  }
  const bridges = CROSS_DOMAIN_BRIDGES.filter((b) => b.fromDomain === 'wikipedia-hyakka');
  assert.deepEqual(bridges.map((b) => b.apiName).sort(), ['wikidata-entity-matches-corporate', 'wikidata-entity-matches-geospatial', 'wikidata-entity-matches-medical']);
  for (const bridge of bridges) {
    assert.equal(bridge.evidenceStatus, 'schema-bridge');
    assert.ok(getDomainEntry(bridge.toDomain), bridge.apiName);
  }
  assert.equal(domainCatalogSummary().domainCount, DOMAIN_CATALOG.length);
  assert.equal(DOMAIN_CATALOG.length, 24);
  assert.ok(domainCatalogSummary().queryableNowDomains.includes('wikipedia-hyakka'));
  assert.ok(domainCatalogSummary().queryableNowDomains.includes('app-store-sync'));
  assert.ok(!domainCatalogSummary().metadataOnlyDomains.includes('wikipedia-hyakka'));
  // Worker surfaces: catalog listing, domain route and schema object page.
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const { createDefaultOntologySnapshot } = await import('../src/ontology-viz.mts');
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const env = { ...ENV, ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };
  const catalogBody = await (await handle(new Request('https://yataverse.com/ontology/v1/catalog'), env, deps)).json();
  assert.equal(catalogBody.summary.domainCount, DOMAIN_CATALOG.length);
  assert.equal(catalogBody.privatePacksExcluded, true);
  const listed = catalogBody.domains.find((d: { domainId: string }) => d.domainId === 'wikipedia-hyakka');
  assert.ok(listed, 'catalog lists wikipedia-hyakka');
  assert.equal(listed.license, entry.license);
  const domainRes = await handle(new Request('https://yataverse.com/ontology/v1/domains/wikipedia-hyakka'), env, deps);
  assert.equal(domainRes.status, 200);
  const domainBody = await domainRes.json();
  assert.equal(domainBody.privatePacksExcluded, true);
  assert.equal(domainBody.domain.domainId, 'wikipedia-hyakka');
  const schemaPage = resolveWikiObject('wikipedia-hyakka', 'WikidataEntity', 'wikidataentity-root');
  assert.equal(schemaPage.ok, true);
  if (!schemaPage.ok) return;
  assert.equal(schemaPage.card.queryability, 'live-snapshot');
  assert.equal(schemaPage.card.provenance.basisCid, entry.basisCid);
  assert.ok(schemaPage.card.outboundLinks.some((l) => l.linkType === 'wikidata-entity-matches-corporate' && l.crossDomain));
  assert.ok(schemaPage.card.outboundLinks.some((l) => l.linkType === 'wikidata-entity-matches-medical' && l.crossDomain));
});

test('AWAI-3758 app-store-sync registration: live-snapshot domain, object types, and clean catalog contract', async () => {
  const entry = getDomainEntry('app-store-sync');
  assert.ok(entry, 'app-store-sync must be registered');
  assert.equal(entry.rid, 'ri.ontology.yataverse.domain.app-store-sync');
  assert.equal(entry.queryability, 'live-snapshot');
  assert.equal(entry.storagePlane, 'seeded-snapshot');
  assert.equal(entry.commercialOk, true);
  assert.ok(entry.basisCid && entry.basisCid.startsWith('bafyrei'));
  assert.deepEqual(entry.objectTypes.map((t) => t.apiName), ['CloudSiteApp', 'StoreCatalogApp', 'AppCorrespondence', 'AppSyncDrift']);
  const driftPage = resolveWikiObject('app-store-sync', 'AppSyncDrift', 'current');
  assert.equal(driftPage.ok, true);
  if (!driftPage.ok) return;
  assert.equal(driftPage.card.status, 'observed');
  assert.equal(driftPage.card.queryability, 'live-snapshot');
});

test('AWAI-4704 intellectual-lineage registration: live-snapshot domain, 7 classes, 9 links, Worker routes', async () => {
  const reg = JSON.parse(await readFile(new URL('../ontology/kotoba-domains/registry.json', import.meta.url), 'utf8'));
  const entry = getDomainEntry('intellectual-lineage');
  assert.ok(entry, 'intellectual-lineage must be registered');
  assert.equal(entry.rid, 'ri.ontology.yataverse.domain.intellectual-lineage');
  assert.equal(entry.basisCid, reg.modules['intellectual-lineage'].basisCid);
  assert.equal(entry.entityCount, 656);
  assert.equal(entry.queryability, 'live-snapshot');
  assert.equal(entry.storagePlane, 'b2-public-sharded');
  assert.equal(entry.commercialOk, true);
  assert.deepEqual(
    entry.objectTypes.map((t) => t.apiName),
    ['ShisouKeifu', 'Shisouka', 'ShisouGainen', 'ShisouShutten', 'AwaiSeikabutsu', 'ShisoukaKankei', 'EikyoKankei'],
  );
  assert.deepEqual(
    entry.linkTypes.map((l) => l.apiName),
    ['keifu-parent', 'shisouka-keifu', 'gainen-shisouka', 'shutten-shisouka', 'skankei-from-shisouka', 'skankei-to-shisouka', 'eikyo-shisouka', 'eikyo-gainen', 'eikyo-seikabutsu'],
  );
  const shisoukaRoot = resolveWikiObject('intellectual-lineage', 'Shisouka', 'shisouka-root');
  assert.equal(shisoukaRoot.ok, true);
  if (!shisoukaRoot.ok) return;
  assert.equal(shisoukaRoot.card.provenance.basisCid, entry.basisCid);
  assert.equal(shisoukaRoot.card.orbitHref, '/ontology/viewer?cid=' + entry.basisCid);
  assert.ok(shisoukaRoot.card.outboundLinks.some((l) => l.targetType === 'ShisouKeifu'));

  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const { createDefaultOntologySnapshot } = await import('../src/ontology-viz.mts');
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const env = { ...ENV, ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };

  const catalogBody = await (await handle(new Request('https://yataverse.com/ontology/v1/catalog'), env, deps)).json();
  assert.equal(catalogBody.domains.some((d: { domainId: string }) => d.domainId === 'intellectual-lineage'), true);

  const domainRes = await handle(new Request('https://yataverse.com/ontology/v1/domains/intellectual-lineage'), env, deps);
  assert.equal(domainRes.status, 200);
  const domainBody = await domainRes.json();
  assert.equal(domainBody.ok, true);
  assert.equal(domainBody.domain.basisCid, entry.basisCid);

  const searchRes = await handle(new Request('https://yataverse.com/ontology/v1/wiki/search?q=intellectual-lineage'), env, deps);
  assert.equal(searchRes.status, 200);
  const searchBody = await searchRes.json();
  assert.ok(Array.isArray(searchBody.hits) && searchBody.hits.length >= 1);

  const wikiHtmlRes = await handle(new Request('https://yataverse.com/wiki?format=html'), env, deps);
  assert.equal(wikiHtmlRes.status, 200);
  assert.match(await wikiHtmlRes.text(), /intellectual-lineage/);

  const objHtmlRes = await handle(new Request('https://yataverse.com/objects/intellectual-lineage/Shisouka/shisouka-root?format=html'), env, deps);
  assert.equal(objHtmlRes.status, 200);
  const objHtml = await objHtmlRes.text();
  assert.ok(objHtml.includes(entry.basisCid!));
});

test('AWAI-4760/AWAI-5028/AWAI-5112 jinbutsu-chishiki registration: live-snapshot domain, 9 classes, 10 intra-domain + 2 crosswalk links, Worker routes', async () => {
  const reg = JSON.parse(await readFile(new URL('../ontology/kotoba-domains/registry.json', import.meta.url), 'utf8'));
  const w3 = JSON.parse(await readFile(new URL('../ontology/kotoba-domains/jinbutsu-chishiki-wave3-shards.json', import.meta.url), 'utf8'));
  const entry = getDomainEntry('jinbutsu-chishiki');
  assert.ok(entry, 'jinbutsu-chishiki must be registered');
  assert.equal(entry.rid, 'ri.ontology.yataverse.domain.jinbutsu-chishiki');
  assert.equal(entry.basisCid, reg.modules['jinbutsu-chishiki'].basisCid);
  assert.equal(entry.entityCount, 11854);
  assert.equal(entry.shardCount, null);
  assert.equal(entry.bytesStored, w3.aggregate.totalCarBytes);
  assert.equal(entry.queryability, 'live-snapshot');
  assert.equal(entry.storagePlane, 'b2-public-sharded');
  assert.equal(entry.commercialOk, true);
  assert.deepEqual(
    entry.objectTypes.map((t) => t.apiName),
    ['JinbutsuBunya', 'Jinbutsu', 'Soshiki', 'ShozokuKankei', 'EikyoFactoid', 'JinbutsuShutten', 'KenkyuKonkyo', 'KouhyouShisanFactoid', 'JinbutsuJireki'],
  );
  assert.deepEqual(
    entry.linkTypes.map((l) => l.apiName),
    ['bunya-parent', 'jinbutsu-bunya', 'shozoku-jinbutsu', 'shozoku-soshiki', 'factoid-from-jinbutsu', 'factoid-to-jinbutsu', 'shutten-jinbutsu', 'shisan-jinbutsu', 'jireki-jinbutsu', 'jireki-soshiki', 'jinbutsu-crosswalks-shisouka', 'factoid-crosswalks-shisouka'],
  );
  const bridges = CROSS_DOMAIN_BRIDGES.filter((b) => b.fromDomain === 'jinbutsu-chishiki');
  assert.deepEqual(bridges.map((b) => b.apiName), ['jinbutsu-crosswalks-shisouka', 'factoid-crosswalks-shisouka']);
  for (const b of bridges) {
    assert.equal(b.toDomain, 'intellectual-lineage');
    assert.equal(b.toType, 'Shisouka');
    assert.equal(b.evidenceStatus, 'observed');
  }
  const jinbutsuRoot = resolveWikiObject('jinbutsu-chishiki', 'Jinbutsu', 'jinbutsu-root');
  assert.equal(jinbutsuRoot.ok, true);
  if (!jinbutsuRoot.ok) return;
  assert.equal(jinbutsuRoot.card.provenance.basisCid, entry.basisCid);
  assert.equal(jinbutsuRoot.card.orbitHref, '/ontology/viewer?cid=' + entry.basisCid);
  assert.ok(jinbutsuRoot.card.outboundLinks.some((l) => l.targetType === 'JinbutsuBunya'));
  assert.ok(jinbutsuRoot.card.outboundLinks.some((l) => l.targetDomain === 'intellectual-lineage' && l.targetType === 'Shisouka' && l.crossDomain));

  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const { createDefaultOntologySnapshot } = await import('../src/ontology-viz.mts');
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const env = { ...ENV, ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };

  const catalogBody = await (await handle(new Request('https://yataverse.com/ontology/v1/catalog'), env, deps)).json();
  assert.equal(catalogBody.domains.some((d: { domainId: string }) => d.domainId === 'jinbutsu-chishiki'), true);

  const domainRes = await handle(new Request('https://yataverse.com/ontology/v1/domains/jinbutsu-chishiki'), env, deps);
  assert.equal(domainRes.status, 200);
  const domainBody = await domainRes.json();
  assert.equal(domainBody.ok, true);
  assert.equal(domainBody.domain.basisCid, entry.basisCid);

  const searchRes = await handle(new Request('https://yataverse.com/ontology/v1/wiki/search?q=jinbutsu-chishiki'), env, deps);
  assert.equal(searchRes.status, 200);
  const searchBody = await searchRes.json();
  assert.ok(Array.isArray(searchBody.hits) && searchBody.hits.length >= 1);

  const wikiHtmlRes = await handle(new Request('https://yataverse.com/wiki?format=html'), env, deps);
  assert.equal(wikiHtmlRes.status, 200);
  assert.match(await wikiHtmlRes.text(), /jinbutsu-chishiki/);

  const objHtmlRes = await handle(new Request('https://yataverse.com/objects/jinbutsu-chishiki/Jinbutsu/jinbutsu-root?format=html'), env, deps);
  assert.equal(objHtmlRes.status, 200);
  const objHtml = await objHtmlRes.text();
  assert.ok(objHtml.includes(entry.basisCid!));
});

test('JUN-1893 catalog registration: keiji-tetsuzuki, kokusai-cyber-sousa, keishicho-sosa-twin (v2), shiteki-jinmyaku-e2ee match registry.json', async () => {
  const reg = JSON.parse(await readFile(new URL('../ontology/kotoba-domains/registry.json', import.meta.url), 'utf8'));
  const expected: ReadonlyArray<readonly [string, number, number]> = [
    ['keiji-tetsuzuki', 256, 15],
    ['kokusai-cyber-sousa', 462, 7],
    ['keishicho-sosa-twin', 380, 10],
    ['shiteki-jinmyaku-e2ee', 38, 11],
  ];
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const { createDefaultOntologySnapshot } = await import('../src/ontology-viz.mts');
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const env = { ...ENV, ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };

  for (const [domainId, entityCount, typeCount] of expected) {
    const entry = getDomainEntry(domainId);
    assert.ok(entry, domainId + ' must be registered');
    assert.equal(entry.basisCid, reg.modules[domainId].basisCid, domainId + ' basisCid');
    assert.equal(entry.entityCount, entityCount, domainId + ' entityCount');
    assert.equal(entry.objectTypes.length, typeCount, domainId + ' objectTypes.length');
    assert.equal(entry.queryability, 'live-snapshot', domainId + ' queryability');
    assert.equal(entry.storagePlane, 'b2-public-sharded', domainId + ' storagePlane');

    const res = await handle(new Request('https://yataverse.com/ontology/v1/domains/' + domainId), env, deps);
    assert.equal(res.status, 200, domainId + ' HTTP 200');
    const body = await res.json();
    assert.equal(body.domain.basisCid, reg.modules[domainId].basisCid, domainId + ' API basisCid');
  }
  assert.ok(CROSS_DOMAIN_BRIDGES.some((b) => b.apiName === 'keishicho-relates-keiji-tetsuzuki' && b.evidenceStatus === 'observed'));
  assert.ok(CROSS_DOMAIN_BRIDGES.some((b) => b.apiName === 'kokusai-mla-relates-keiji' && b.evidenceStatus === 'observed'));
  assert.ok(CROSS_DOMAIN_BRIDGES.some((b) => b.apiName === 'shiteki-local-join-keishicho' && b.evidenceStatus === 'schema-bridge'));
});

test('AWAI-4650 sources: no dangerouslySetInnerHTML, no literal unicode escapes in wiki surfaces', async () => {
  const files = [
    'web/src/wiki/ObjectWikiApp.tsx',
    'web/src/wiki/main.tsx',
    'ontology/catalog/domain-catalog.mts',
    'ontology/wiki/object-wiki.mts',
    'ontology/wiki/kotoba-domain-wiki.mts',
    'worker/src/catalog-wiki.mts',
  ];
  for (const file of files) {
    const source = await readFile(new URL('../' + file, import.meta.url), 'utf8');
    assert.ok(!source.includes('dangerouslySetInnerHTML'), file);
    assert.ok(!/\\u[0-9a-fA-F]{4}/.test(source), file + ' must not contain literal unicode escapes');
  }
});

test('AWAI-4650 follow-up: sidebar filter chips are unique and infobox keys do not break mid-word', async () => {
  const labels = [...new Map(CROSS_DOMAIN_BRIDGES.slice(0, 3).map((b) => [b.fromDomain, b.fromDomain] as const)).values()];
  assert.equal(new Set(labels).size, labels.length);
  const appSource = await readFile(new URL('../web/src/wiki/ObjectWikiApp.tsx', import.meta.url), 'utf8');
  assert.ok(!appSource.includes('s.commercialOk'), 'infobox commercialOk label must render cleanly');
  assert.match(appSource, /<th>commercialOk<\/th>/);
  assert.ok(appSource.includes('new Map(CROSS_DOMAIN_BRIDGES.slice(0, 3)'), 'bridge filter chips must dedupe by fromDomain');
  const css = await readFile(new URL('../web/src/wiki/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.wiki-infobox th \{[^}]*white-space: nowrap/);
  assert.match(css, /\.wiki-infobox th \{[^}]*word-break: normal/);
  assert.match(css, /\.wiki-infobox th \{[^}]*width: 38%/);
});

