// Keshiki Wave 3B integration tests: domain-catalog.mts registration,
// EarthMapView.tsx overlay wiring, browser-safe fixture parity, and B2 catalog-head receipt
// (codex:AWAI-5209 / parent AWAI-5206 / AWAI-329 / item:1886).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CROSS_DOMAIN_BRIDGES,
  DOMAIN_CATALOG,
  domainCatalogSummary,
  getDomainEntry,
  validateDomainCatalog,
} from '../ontology/catalog/domain-catalog.mts';
import {
  KESHIKI_PRIMARY_KEYS,
  KESHIKI_TABLE_NAMES,
  KESHIKI_TITLE_PROPERTIES,
  canonicalJsonStringify,
} from '../src/ontology/keshiki-schema.mts';
import { buildKeshikiFixtureBundle } from '../src/keshiki/fixture.mts';
import { decodeDagCbor } from '../src/dag-cbor.mts';
import {
  KESHIKI_L0_OVERLAY_BUNDLE,
  KESHIKI_L0_OVERLAY_DATA_ORIGIN,
  KESHIKI_L0_OVERLAY_FIXTURE_LABEL,
} from '../web/src/earth-map/keshiki-l0-fixture.mts';
import {
  KESHIKI_OVERLAY_ACTIVE_SCALE,
  buildKeshikiImageryOverlay,
} from '../web/src/earth-map/keshiki-imagery-overlay.mts';
import {
  DEFAULT_W3B_RECEIPT_PATH,
  KESHIKI_CATALOG_HEAD_SCHEMA,
  KESHIKI_CATALOG_PARTITION_DOMAIN,
  buildKeshikiW3bCatalogPlan,
  verifyCommittedW3bReceipt,
} from '../scripts/keshiki-publish-b2.mts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('domain-catalog: keshiki registered with 6 ObjectTypes while preserving tokyo-dynamic-mobility ref', () => {
  const validated = validateDomainCatalog(DOMAIN_CATALOG);
  assert.equal(validated.length, 27);
  assert.equal(domainCatalogSummary().domainCount, 27);

  const keshiki = getDomainEntry('keshiki');
  assert.ok(keshiki, 'keshiki domain must be registered in DOMAIN_CATALOG');
  assert.equal(keshiki.rid, 'ri.ontology.yataverse.domain.keshiki');
  assert.equal(keshiki.commercialOk, true);
  assert.equal(keshiki.storagePlane, 'b2-public-sharded');
  assert.equal(keshiki.shardCount, 1);
  assert.equal(keshiki.entityCount, 25);
  assert.equal(keshiki.queryability, 'live-snapshot');
  assert.match(keshiki.defaultSqlPreset, /^SELECT /);
  assert.ok(keshiki.sourceRef.includes('keshiki-w3b-b2-catalog-20270102'), 'sourceRef must point to W3B receipt');

  const plan = buildKeshikiW3bCatalogPlan();
  assert.equal(keshiki.basisCid, plan.headCid, 'basisCid must equal verified B2 catalog-head CIDv1');

  assert.deepEqual(
    keshiki.objectTypes.map((t) => t.apiName),
    [...KESHIKI_TABLE_NAMES],
  );
  for (const ot of keshiki.objectTypes) {
    const name = ot.apiName as keyof typeof KESHIKI_PRIMARY_KEYS;
    assert.equal(ot.primaryKey, KESHIKI_PRIMARY_KEYS[name]);
    assert.equal(ot.displayProperty, KESHIKI_TITLE_PROPERTIES[name]);
    assert.ok(ot.rid.startsWith('ri.ontology.yataverse.domain-keshiki.'));
  }

  assert.ok(keshiki.linkTypes.length >= 4);
  const keshikiBridges = CROSS_DOMAIN_BRIDGES.filter((b) => b.fromDomain === 'keshiki');
  assert.ok(keshikiBridges.length >= 3);
  for (const bridge of keshikiBridges) {
    assert.ok(getDomainEntry(bridge.toDomain), `bridge target ${bridge.toDomain} must exist`);
  }

  // Existing :keshiki/DetectedVehicleHypothesis ref in tokyo-dynamic-mobility MUST remain intact.
  const mobility = getDomainEntry('tokyo-dynamic-mobility');
  assert.ok(mobility);
  assert.ok(
    mobility.objectTypes.some(
      (t) => t.apiName === 'DetectedVehicleHypothesis' && t.kotobaType === ':keshiki/DetectedVehicleHypothesis',
    ),
    'tokyo-dynamic-mobility must keep :keshiki/DetectedVehicleHypothesis',
  );
});

test('browser-safe fixture parity & zero node:* imports', () => {
  assert.equal(KESHIKI_L0_OVERLAY_DATA_ORIGIN, 'synthetic-contract-check');
  assert.equal(KESHIKI_L0_OVERLAY_FIXTURE_LABEL, 'synthetic-tokyo-bay-haneda-l0-contract-fixture');

  const canonicalFixture = buildKeshikiFixtureBundle();
  assert.equal(
    canonicalJsonStringify(KESHIKI_L0_OVERLAY_BUNDLE),
    canonicalJsonStringify(canonicalFixture),
    'browser-safe keshiki-l0-fixture.mts must match src/keshiki/fixture.mts identically',
  );

  const fixtureSource = readFileSync(path.join(REPO_ROOT, 'web/src/earth-map/keshiki-l0-fixture.mts'), 'utf8');
  assert.ok(!/from\s+['"]node:/.test(fixtureSource), 'browser fixture must not import node:*');
  assert.ok(!/\bfetch\s*\(/.test(fixtureSource), 'browser fixture must not call fetch()');

  const overlay = buildKeshikiImageryOverlay({
    activeScale: KESHIKI_OVERLAY_ACTIVE_SCALE,
    bundle: KESHIKI_L0_OVERLAY_BUNDLE,
    projectionMode: 'globe',
    theme: 'paper',
  });
  assert.equal(overlay.active, true);
  assert.equal(overlay.deckView, '_GlobeView');
  assert.equal(overlay.eagerLoadSubEarth, false);
  assert.equal(overlay.layers.length, 5);
  assert.equal(overlay.computedScenes, 4);
  assert.equal(overlay.computedObjects, 7);
  assert.equal(overlay.computedPlateauLinks, 8);
});

test('EarthMapView.tsx wires keshiki-imagery-overlay cleanly with legend pill & SPA bundle', () => {
  const earthMapSrc = readFileSync(path.join(REPO_ROOT, 'web/src/earth-map/EarthMapView.tsx'), 'utf8');
  const requiredSnippets = [
    "from './keshiki-imagery-overlay.mts'",
    "from './keshiki-l0-fixture.mts'",
    'buildKeshikiImageryOverlay({',
    "kind: 'keshiki-object'",
    'data-keshiki-overlay={String(showKeshikiOverlay)}',
    'data-testid="overlay-chip-keshiki"',
    'data-testid="overlay-toggle-keshiki"',
    'data-testid="keshiki-imagery-legend-pill"',
    'KESHIKI_INK_WASHI_PALETTE[theme]',
    'eagerLoadSubEarth=false',
  ];
  for (const snippet of requiredSnippets) {
    assert.ok(earthMapSrc.includes(snippet), `EarthMapView.tsx missing snippet: ${snippet}`);
  }
  assert.ok(
    !earthMapSrc.includes("from '../../../src/keshiki/fixture.mts'"),
    'EarthMapView.tsx must never import node-coupled src/keshiki/fixture.mts',
  );

  const spaBundle = readFileSync(path.join(REPO_ROOT, 'web/generated/spa-assets.generated.mts'), 'utf8');
  assert.ok(spaBundle.includes('keshiki-imagery-legend-pill'), 'SPA bundle must include keshiki-imagery-legend-pill');
  assert.ok(spaBundle.includes('overlay-chip-keshiki'), 'SPA bundle must include overlay-chip-keshiki');
  assert.ok(spaBundle.includes('overlay-toggle-keshiki'), 'SPA bundle must include overlay-toggle-keshiki');
});

test('keshiki-publish-b2: deterministic catalog-head DAG-CBOR and verified live B2 receipt', () => {
  const plan = buildKeshikiW3bCatalogPlan();
  assert.match(plan.headCid, /^bafyrei[a-z2-7]+$/);
  assert.match(plan.carPackCid, /^bafkrei[a-z2-7]+$/);
  assert.match(plan.manifestCid, /^bafyrei[a-z2-7]+$/);
  assert.match(plan.overlayCid, /^bafkrei[a-z2-7]+$/);

  const decoded = decodeDagCbor(plan.headBytes).value as Map<string, unknown>;
  assert.equal(decoded.get('schema'), KESHIKI_CATALOG_HEAD_SCHEMA);
  assert.equal(decoded.get('sequence'), 1n);
  assert.equal(decoded.get('prevHeadCid'), null);

  const partitions = decoded.get('partitions') as Array<Map<string, unknown>>;
  assert.equal(partitions.length, 1);
  assert.equal(partitions[0]!.get('domain'), KESHIKI_CATALOG_PARTITION_DOMAIN);
  assert.equal(partitions[0]!.get('dataOrigin'), 'synthetic-contract-check');
  assert.equal(partitions[0]!.get('eagerLoadSubEarth'), false);

  const verified = verifyCommittedW3bReceipt(DEFAULT_W3B_RECEIPT_PATH);
  assert.equal(verified.ok, true, `receipt verification failed: ${verified.issues.join('; ')}`);
  assert.equal(verified.receipt.headCid, plan.headCid);
  assert.equal(verified.receipt.carPackCid, plan.carPackCid);
  assert.equal(verified.receipt.allReadbacksHttp200, true);
  assert.equal(verified.receipt.allReadbackDigestsVerified, true);
  assert.equal(verified.receipt.guards.b2BackedOnly, true);
  assert.equal(verified.receipt.guards.r2Used, false);
  assert.equal(verified.receipt.guards.durableObjectsUsed, false);
  assert.equal(verified.receipt.guards.fullTextBytesHeld, 0);
  assert.equal(verified.receipt.guards.piiExcluded, true);
  assert.equal(verified.receipt.guards.secretsLogged, false);
  assert.equal(verified.receipt.dataOriginBreakdown.scenes['synthetic-contract-check'], 4);
  assert.equal(verified.receipt.dataOriginBreakdown.scenes['real-public-probe'], 0);
});
