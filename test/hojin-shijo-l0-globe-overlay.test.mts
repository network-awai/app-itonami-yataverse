// AWAI-5052: Unit, projection, lazy LOD, CARv2 parity, UI toggle, and Worker HTTP
// integration tests for hojin-chishiki (1,568 pts / 53 arcs) x shijo-chishiki
// (23 venues / 31 countries / 8 arcs) L0 3D GlobeView overlays.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { CarV2Reader } from '../src/snapshot-v2/carv2.mts';
import { decodeDagCbor } from '../src/dag-cbor.mts';
import { createDefaultOntologySnapshot } from '../src/ontology-viz.mts';
import {
  HOJIN_SHIJO_L0_OVERLAY_REGISTRY,
  HOJIN_SHIJO_L0_SCALE_LEVEL,
  assertHojinShijoL0ScaleLevel,
  getHojinShijoRegistryEntry,
  materializeHojinDatasetFromTuples,
  materializeShijoDatasetFromTuples,
  projectHojinChishikiL0Globe,
  projectHojinShijoL0Globe,
  projectShijoChishikiL0Globe,
  validateHojinShijoL0GlobeProjection,
} from '../ontology/geo-domains/hojin-shijo-l0-globe-projection.mts';
import {
  HOJIN_SHIJO_OVERLAY_ACTIVE_SCALE,
  HOJIN_SHIJO_SOURCE_META,
  buildHojinShijoGlobeOverlay,
  buildHojinShijoObjectViewCard,
  evaluateHojinShijoWhatIf,
  parseHojinShijoOverlayParams,
  resolveSameOriginOverlayUrl,
  unifiedScaleToHojinShijoScaleLevel,
} from '../web/src/earth-map/hojin-shijo-overlay.mts';
import {
  DEFAULT_README_PATH,
  DEFAULT_RECEIPT_PATH,
  HOJIN_SHIJO_DECISION_ID,
  HOJIN_SHIJO_OPTION_A,
  HOJIN_SHIJO_SCOPE,
  buildHojinShijoDesignDecision,
  buildHojinShijoL0GlobeExportArtifacts,
} from '../scripts/hojin-shijo-l0-globe-export.mts';
import { recomputeDesignDecisionFor } from '../ontology/position-map/position-map.mts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('registry metadata, upstream provenance digests, and seq 1/2 catalog-head links', () => {
  assert.equal(HOJIN_SHIJO_L0_OVERLAY_REGISTRY.length, 2);
  const hojin = getHojinShijoRegistryEntry('hojin-chishiki');
  const shijo = getHojinShijoRegistryEntry('shijo-chishiki');

  assert.equal(hojin.catalogDomainId, 'corporate');
  assert.equal(hojin.sourceSha256, '484b42b29a081f542692cd8656dc4dedb9df5cb87130eefc690926aaead2c3a4');
  assert.equal(hojin.exportDigestSha256, '14a79914298282cbd717f69a82fcb35046767f08a56b6d2bd86d48793b7a027d');
  assert.equal(hojin.b2OntologyCid, 'bafyreiffbyvmdxfm2xmrlcmd5a3vfsf3d2pwm5q3zkt6ksl27eyxwqvaai');
  assert.equal(hojin.catalogHeadSeq1.sequence, 1);
  assert.equal(hojin.catalogHeadSeq1.headCid, 'bafyreiau4yxjgrhgwjjmhjtm7qx2vdl7dohi3qe5j3lxls7pynyj3zlu54');
  assert.equal(hojin.catalogHeadSeq2Status, 'pending-track-1-awai-5048');
  assert.equal(hojin.epistemicStatus, 'observed');
  assert.equal(hojin.piiExcluded, true);
  assert.equal(hojin.fullTextBytesHeld, 0);
  assert.equal(hojin.b2BackedOnly, true);
  assert.equal(hojin.r2Used, false);

  assert.equal(shijo.catalogDomainId, 'shijo-chishiki');
  assert.equal(shijo.sourceSha256, 'a393cfc1db1c080624b775524f9b62f98494e20e477554c7e686ae598dfe73cb');
  assert.equal(shijo.exportDigestSha256, 'caa9f1e4074e54722162f1cda4ea55faaeefa14d512fa622b302dfd2f4a39834');
  assert.equal(shijo.b2OntologyCid, 'bafyreibrzo46652jud4wxhdl7dpzvwdsppbpklfomxqj23yzrqq5n56ghq');
  assert.equal(shijo.b2V1RootCid, 'bafyreibstdvyfheskpdvb3lnvmbvkd4i4xdb2vmtoycx2zeajksk4lmtsu');
  assert.equal(shijo.catalogHeadSeq1.sequence, 1);
  assert.equal(shijo.catalogHeadSeq1.headCid, 'bafyreidbd465bi32f7wzvwiqvzcdzu5u2d2i463ymrsf7k6qdbj45343hu');
  assert.equal(shijo.epistemicStatus, 'observed');
  assert.equal(shijo.piiExcluded, true);
  assert.equal(shijo.fullTextBytesHeld, 0);
  assert.equal(shijo.b2BackedOnly, true);
  assert.equal(shijo.r2Used, false);
});

test('projection exact counts, coordinate bounds, arc endpoints, and fail-closed tamper checks', () => {
  const proj = projectHojinShijoL0Globe({ scaleLevel: HOJIN_SHIJO_L0_SCALE_LEVEL });
  const validation = validateHojinShijoL0GlobeProjection(proj);
  assert.equal(validation.ok, true, JSON.stringify(validation.issues));

  // hojin exact counts & disambiguation
  assert.equal(proj.hojin.summary.totalPoints, 1568);
  assert.equal(proj.hojin.summary.issuers, 1000);
  assert.equal(proj.hojin.summary.nonprofits, 550);
  assert.equal(proj.hojin.summary.exchanges, 18);
  assert.equal(proj.hojin.summary.exchangesAdmitted, 5);
  assert.equal(proj.hojin.summary.exchangesRejected, 13);
  assert.equal(proj.hojin.summary.uniqueEntityIds, 1556);
  assert.equal(proj.hojin.summary.duplicateSourceRows, 12);
  assert.equal(new Set(proj.hojin.points.map((p) => p.pointId)).size, 1568);
  assert.equal(proj.hojin.summary.arcsCount, 53);
  assert.equal(proj.hojin.summary.countriesRepresented, 43);
  assert.equal(proj.hojin.geojson.features.length, 1621);
  assert.equal(
    proj.hojin.points.filter((p) => p.entityKind === 'exchange' && p.licenseDisposition === 'rejected').every((p) => p.listedCount === null),
    true,
  );
  assert.deepEqual(proj.hojin.summary.byPrecision, {
    exact: 1172,
    city: 271,
    'country-centroid': 107,
    exchangeHq: 18,
  });

  // shijo exact counts
  assert.equal(proj.shijo.summary.venuesCount, 23);
  assert.equal(proj.shijo.summary.countriesMapped, 31);
  assert.equal(proj.shijo.summary.countriesUnmeasured, 1);
  assert.equal(proj.shijo.unmeasuredRecords[0]?.id, 'TW');
  assert.equal(proj.shijo.summary.arcsCount, 8);
  assert.equal(proj.shijo.geojson.features.length, 62);
  assert.equal(proj.shijo.summary.totalVenueEntities, 26911);

  // Coordinate & arc endpoint bounds
  for (const pt of proj.hojin.points) {
    assert.ok(Number.isFinite(pt.lat) && pt.lat >= -90 && pt.lat <= 90, pt.pointId);
    assert.ok(Number.isFinite(pt.lon) && pt.lon >= -180 && pt.lon <= 180, pt.pointId);
  }
  for (const a of proj.hojin.arcs) {
    assert.ok(a.fromCoord[0] >= -180 && a.fromCoord[0] <= 180 && a.fromCoord[1] >= -90 && a.fromCoord[1] <= 90, a.arcId);
    assert.ok(a.toCoord[0] >= -180 && a.toCoord[0] <= 180 && a.toCoord[1] >= -90 && a.toCoord[1] <= 90, a.arcId);
  }
  const venueSet = new Set(proj.shijo.venues.map((v) => v.venueId));
  for (const v of proj.shijo.venues) {
    assert.ok(Number.isFinite(v.lat) && v.lat >= -90 && v.lat <= 90, v.venueId);
    assert.ok(Number.isFinite(v.lon) && v.lon >= -180 && v.lon <= 180, v.venueId);
  }
  for (const a of proj.shijo.arcs) {
    assert.ok(venueSet.has(a.fromVenue) && venueSet.has(a.toVenue), a.arcId);
    assert.ok(a.fromCoord[0] >= -180 && a.fromCoord[0] <= 180 && a.fromCoord[1] >= -90 && a.fromCoord[1] <= 90, a.arcId);
    assert.ok(a.toCoord[0] >= -180 && a.toCoord[0] <= 180 && a.toCoord[1] >= -90 && a.toCoord[1] <= 90, a.arcId);
  }

  // Fail-closed scale rejections
  for (const bad of ['L-1', 'L-2', 'L-3', 'L1-earth-moon', 'earth', '']) {
    assert.throws(() => assertHojinShijoL0ScaleLevel(bad), /hojin-shijo-l0-scale-rejected/);
  }

  // Fail-closed coordinate tamper
  const hojinDs = materializeHojinDatasetFromTuples();
  const badLatIssuer = [...hojinDs.issuers];
  badLatIssuer[0] = ['sec-cik:0000000001', 'sec-edgar', 'BAD CO', 'US', 'NY', 91, -74, 'exact'];
  assert.throws(
    () => projectHojinChishikiL0Globe({ scaleLevel: HOJIN_SHIJO_L0_SCALE_LEVEL, dataset: { ...hojinDs, issuers: badLatIssuer } }),
    /hojin-shijo-invalid-coord/,
  );

  // Fail-closed PII tamper
  const badPiiIssuer = [...hojinDs.issuers];
  badPiiIssuer[0] = ['sec-cik:0000000001', 'sec-edgar', 'john.doe@example.com', 'US', 'NY', 40.7, -74, 'exact'];
  assert.throws(
    () => projectHojinChishikiL0Globe({ scaleLevel: HOJIN_SHIJO_L0_SCALE_LEVEL, dataset: { ...hojinDs, issuers: badPiiIssuer } }),
    /hojin-shijo-pii-detected/,
  );

  // Fail-closed dangling shijo arc & out-of-bounds longitude
  const shijoDs = materializeShijoDatasetFromTuples();
  const badArc = [...shijoDs.arcs];
  badArc[0] = ['BAD->FED:test', 'NOPE', 'FED', 'settlement-currency', 1, -74, 40.7, -77, 38.8];
  assert.throws(
    () => projectShijoChishikiL0Globe({ scaleLevel: HOJIN_SHIJO_L0_SCALE_LEVEL, dataset: { ...shijoDs, arcs: badArc } }),
    /hojin-shijo-dangling-venue-arc/,
  );
  const badLonVenue = [...shijoDs.venues];
  badLonVenue[0] = ['XNYS', 'XNYS', 'NYSE', 'US', 'NY', 40.7, -181, 'equity-exchange', 'iso10383-verified-hq', 10, 0];
  assert.throws(
    () => projectShijoChishikiL0Globe({ scaleLevel: HOJIN_SHIJO_L0_SCALE_LEVEL, dataset: { ...shijoDs, venues: badLonVenue } }),
    /hojin-shijo-invalid-coord/,
  );
});

test('browser-safe overlay adapter: strict L0 lazy LOD, toggle gating, URL params, Object View & What-if', () => {
  assert.equal(unifiedScaleToHojinShijoScaleLevel('earth'), HOJIN_SHIJO_OVERLAY_ACTIVE_SCALE);
  assert.equal(unifiedScaleToHojinShijoScaleLevel('tokyo-city'), 'L-1');
  assert.equal(unifiedScaleToHojinShijoScaleLevel('earth-moon'), 'L1-earth-moon');

  assert.deepEqual(parseHojinShijoOverlayParams(''), { showHojin: false, showShijo: false });
  assert.deepEqual(parseHojinShijoOverlayParams('?overlay=hojin'), { showHojin: true, showShijo: false });
  assert.deepEqual(parseHojinShijoOverlayParams('?overlay=shijo'), { showHojin: false, showShijo: true });
  assert.deepEqual(parseHojinShijoOverlayParams('?overlay=hojin,shijo'), { showHojin: true, showShijo: true });
  assert.deepEqual(parseHojinShijoOverlayParams('?overlay=all'), { showHojin: true, showShijo: true });
  assert.deepEqual(parseHojinShijoOverlayParams('', '#/ontology/map?overlay=shijo'), { showHojin: false, showShijo: true });

  // Strict same-origin /ipfs URL checks
  const sampleIpfs = '/ipfs/bafkreieif7bmrdeglutkvsqaycc7cjlss2ueyx2fjd6f3srzd47el336tq';
  assert.equal(resolveSameOriginOverlayUrl(sampleIpfs), sampleIpfs);
  assert.equal(resolveSameOriginOverlayUrl(sampleIpfs, 'https://yataverse.com'), 'https://yataverse.com' + sampleIpfs);
  assert.throws(() => resolveSameOriginOverlayUrl('https://evil.example.com/x'));
  assert.throws(() => resolveSameOriginOverlayUrl(sampleIpfs, 'http://yataverse.com'));
  assert.throws(() => resolveSameOriginOverlayUrl(sampleIpfs, 'https://127.0.0.1'));

  // Zero compute when both toggles off OR off L0
  for (const scale of ['L-1', 'L-2', 'L-3', 'L1-earth-moon', 'L2-solar-system', 'L3-milky-way', 'L4-cosmos']) {
    let calls = 0;
    const res = buildHojinShijoGlobeOverlay({
      activeScale: scale,
      showHojin: true,
      showShijo: true,
      getDatasets: () => {
        calls += 1;
        throw new Error(`must not run at ${scale}`);
      },
    });
    assert.equal(res.active, false, scale);
    assert.equal(res.layers.length, 0, scale);
    assert.equal(calls, 0, scale);
  }
  let offCalls = 0;
  const bothOff = buildHojinShijoGlobeOverlay({
    activeScale: HOJIN_SHIJO_OVERLAY_ACTIVE_SCALE,
    showHojin: false,
    showShijo: false,
    getDatasets: () => {
      offCalls += 1;
      throw new Error('must not run when toggles off');
    },
  });
  assert.equal(bothOff.active, false);
  assert.equal(bothOff.layers.length, 0);
  assert.equal(offCalls, 0);

  // Hojin-only, Shijo-only, and Both on _GlobeView (paper) & MapView (night)
  const onlyHojin = buildHojinShijoGlobeOverlay({
    activeScale: HOJIN_SHIJO_OVERLAY_ACTIVE_SCALE,
    showHojin: true,
    showShijo: false,
    projectionMode: 'globe',
    theme: 'paper',
  });
  assert.equal(onlyHojin.active, true);
  assert.equal(onlyHojin.deckView, '_GlobeView');
  assert.equal(onlyHojin.layers.length, 2);
  assert.equal(onlyHojin.computedHojinPoints, 1568);
  assert.equal(onlyHojin.computedHojinArcs, 53);
  assert.equal(onlyHojin.computedShijoVenues, 0);

  const onlyShijo = buildHojinShijoGlobeOverlay({
    activeScale: HOJIN_SHIJO_OVERLAY_ACTIVE_SCALE,
    showHojin: false,
    showShijo: true,
    projectionMode: '2d',
    theme: 'night',
  });
  assert.equal(onlyShijo.active, true);
  assert.equal(onlyShijo.deckView, 'MapView');
  assert.equal(onlyShijo.layers.length, 3);
  assert.equal(onlyShijo.computedShijoVenues, 23);
  assert.equal(onlyShijo.computedShijoCountries, 31);
  assert.equal(onlyShijo.computedShijoArcs, 8);

  const both = buildHojinShijoGlobeOverlay({
    activeScale: HOJIN_SHIJO_OVERLAY_ACTIVE_SCALE,
    showHojin: true,
    showShijo: true,
    projectionMode: 'globe',
    theme: 'paper',
  });
  assert.equal(both.layers.length, 5);
  assert.equal(both.computedHojinPoints, 1568);
  assert.equal(both.computedShijoVenues, 23);

  // Object View cards & non-mutating What-if
  const hCard = buildHojinShijoObjectViewCard({ kind: 'hojin-point', data: both.hojinPoints[0]! }, 'paper');
  assert.equal(hCard.domain, 'hojin-chishiki');
  assert.equal(hCard.sourceSha256, HOJIN_SHIJO_SOURCE_META.hojin.sourceSha256);
  assert.equal(hCard.proposalOnly, true);
  assert.equal(hCard.grantsAuthority, false);

  const sCard = buildHojinShijoObjectViewCard({ kind: 'shijo-venue', data: both.shijoVenues[0]! }, 'night');
  assert.equal(sCard.domain, 'shijo-chishiki');
  assert.equal(sCard.sourceSha256, HOJIN_SHIJO_SOURCE_META.shijo.sourceSha256);

  const cCard = buildHojinShijoObjectViewCard({ kind: 'shijo-country', data: both.shijoCountries[0]! }, 'paper');
  assert.equal(cCard.domain, 'shijo-chishiki');

  const hWhatIf = evaluateHojinShijoWhatIf({ domain: 'hojin-chishiki', countryIso2: 'US' });
  assert.equal(hWhatIf.proposalOnly, true);
  assert.equal(hWhatIf.grantsAuthority, false);
  assert.ok(hWhatIf.matchedEntityCount > 0 && hWhatIf.incidentArcsCount > 0);

  const sWhatIf = evaluateHojinShijoWhatIf({ domain: 'shijo-chishiki', venueId: 'XNYS' });
  assert.equal(sWhatIf.matchedVenueCount, 1);
  assert.ok(sWhatIf.incidentArcsCount >= 1);
});

test('CARv2 shard roundtrip, double-run determinism, committed evidence parity & DesignDecision', () => {
  const artifacts = buildHojinShijoL0GlobeExportArtifacts();
  assert.equal(artifacts.receipt.checks.carv2RoundtripVerified, true);
  assert.equal(artifacts.receipt.checks.doubleRunByteIdentical, true);
  assert.equal(artifacts.receipt.checks.shijoGzipUnder30KiB, true);
  assert.equal(artifacts.receipt.checks.hojinGzipUnder256KiB, true);

  // Verify CARv2 readback directly for both domains
  for (const [summary, bytes] of [
    [artifacts.receipt.shards.hojin, artifacts.hojinCarv2Bytes] as const,
    [artifacts.receipt.shards.shijo, artifacts.shijoCarv2Bytes] as const,
  ]) {
    const reader = new CarV2Reader(bytes);
    assert.equal(reader.roots[0], summary.manifestCid);
    assert.equal(reader.indexedBlockCount, 2);
    const manifestBytes = reader.getBlock(summary.manifestCid, { verify: true });
    const decoded = decodeDagCbor(manifestBytes) as Map<string, unknown>;
    assert.equal(decoded.get('overlayCid'), summary.overlayCid);
    assert.equal(decoded.get('b2BackedOnly'), true);
    assert.equal(decoded.get('r2Used'), false);
    const gz = reader.getBlock(summary.overlayCid, { verify: true });
    const raw = JSON.parse(gunzipSync(gz).toString('utf8')) as { domain: string };
    assert.equal(raw.domain, summary.domain);
  }

  // DesignDecision unique winner & recompute
  const decision = buildHojinShijoDesignDecision();
  assert.equal(decision.decisionId, HOJIN_SHIJO_DECISION_ID);
  assert.equal(decision.chosenOptionId, HOJIN_SHIJO_OPTION_A);
  assert.equal(decision.requiresOwner, false);
  const recomputed = recomputeDesignDecisionFor(decision, {
    decisionId: HOJIN_SHIJO_DECISION_ID,
    scope: HOJIN_SHIJO_SCOPE,
  });
  assert.equal(recomputed.winner, HOJIN_SHIJO_OPTION_A);
  assert.equal(recomputed.inputsDigest, decision.inputsDigest);

  // Matches committed receipt & README
  assert.equal(fs.readFileSync(DEFAULT_RECEIPT_PATH, 'utf8'), artifacts.receiptJson);
  assert.equal(fs.readFileSync(DEFAULT_README_PATH, 'utf8'), artifacts.readmeMarkdown);
});

test('source hygiene: zero node:*, zero dangerouslySetInnerHTML, zero unicode escapes, zero external URLs in browser files', () => {
  const browserFiles = [
    'ontology/geo-domains/hojin-shijo-l0-dataset.generated.mts',
    'web/src/earth-map/hojin-shijo-overlay.mts',
    'web/src/earth-map/EarthMapView.tsx',
  ];
  for (const rel of browserFiles) {
    const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(content), `${rel} must not import node:*`);
    assert.ok(!content.includes('dangerouslySetInnerHTML'), `${rel} must not use dangerouslySetInnerHTML`);
    assert.ok(!/\\u[0-9a-fA-F]{4}/.test(content), `${rel} must not contain literal unicode escapes`);
    assert.ok(!/tile\.openstreetmap\.org|api\.mapbox\.com|basemaps\.cartocdn\.com|unpkg\.com|cdn\.jsdelivr\.net/.test(content), `${rel} must not reference external CDN/map hosts`);
  }
  const ds = fs.readFileSync(path.join(REPO_ROOT, 'ontology/geo-domains/hojin-shijo-l0-dataset.generated.mts'), 'utf8');
  assert.ok(!/https?:\/\//i.test(ds), 'dataset must not contain raw HTTP/HTTPS URLs');
  assert.ok(!/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(ds), 'dataset must not contain emails');
});

test('UI overlay toggle rendering via EarthMapView & /ontology/map Worker HTTP routes', async () => {
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const env = { ...ENV, ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };

  for (const route of ['/ontology/map', '/ontology/map?overlay=hojin,shijo', '/ontology/map/app.js', '/ontology/map/app.css']) {
    const res = await handle(new Request('https://yataverse.com' + route, { headers: { accept: 'text/html' } }), env, deps);
    assert.equal(res.status, 200, route);
    const body = await res.text();
    if (route.startsWith('/ontology/map/app.js')) {
      assert.match(res.headers.get('content-type') ?? '', /javascript/);
      assert.ok(body.includes('overlay-chip-hojin'), 'SPA JS must include overlay-chip-hojin');
      assert.ok(body.includes('overlay-chip-shijo'), 'SPA JS must include overlay-chip-shijo');
      assert.ok(body.includes('overlay-toggle-hojin'), 'SPA JS must include overlay-toggle-hojin');
      assert.ok(body.includes('overlay-toggle-shijo'), 'SPA JS must include overlay-toggle-shijo');
      assert.ok(body.includes('484b42b29a081f542692cd8656dc4dedb9df5cb87130eefc690926aaead2c3a4'), 'SPA JS must include hojin sourceSha256');
      assert.ok(body.includes('a393cfc1db1c080624b775524f9b62f98494e20e477554c7e686ae598dfe73cb'), 'SPA JS must include shijo sourceSha256');
    } else if (route.startsWith('/ontology/map/app.css')) {
      assert.match(res.headers.get('content-type') ?? '', /text\/css/);
    } else {
      assert.match(res.headers.get('content-security-policy') ?? '', /script-src 'self'/);
      assert.match(body, /yataverse-spa-root/);
    }
  }

  // Verify EarthMapView component renders overlay toggle chips and activates legend pill under ?overlay=hojin,shijo
  const { GlobalRegistrator } = await import('@happy-dom/global-registrator');
  GlobalRegistrator.register({ url: 'https://yataverse.com/ontology/map?overlay=hojin,shijo' });
  try {
    const React = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { EarthMapView } = await import('../web/src/earth-map/EarthMapView.tsx');
    const html = renderToStaticMarkup(React.createElement(EarthMapView));
    assert.ok(html.includes('data-testid="overlay-chip-hojin"'), 'chip hojin rendered');
    assert.ok(html.includes('data-testid="overlay-chip-shijo"'), 'chip shijo rendered');
    assert.ok(html.includes('data-hojin-overlay="true"'), 'hojin active from URL');
    assert.ok(html.includes('data-shijo-overlay="true"'), 'shijo active from URL');
    assert.ok(html.includes('data-testid="hojin-shijo-legend-pill"'), 'legend pill rendered');
    assert.ok(html.includes('1,568 pts · 53 arcs'), 'hojin count visible');
    assert.ok(html.includes('23 venues · 31 countries · 8 arcs'), 'shijo count visible');
  } finally {
    await GlobalRegistrator.unregister();
  }
});
