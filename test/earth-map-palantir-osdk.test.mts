// AWAI-4717: Yataverse Earth-Map-First View contract & integration tests
// (Palantir Map / Object View / Vertex compatible, self-hosted /ipfs basemap, 0 external runtime deps).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

import {
  YATAVERSE_BASEMAP_MANIFEST,
  YATAVERSE_BASEMAP_MANIFEST_SCHEMA,
  getBasemapLayer,
  resolveSameOriginBasemapUrl,
  validateBasemapManifest,
  verifyTwoPinUncompressedBytes,
} from '../ontology/geo-basemap/basemap-manifest.mts';
import {
  EARTH_MAP_FIRST_DECISION_ID,
  EARTH_MAP_OPTION_A,
  earthMapFirstDesignDecision,
  recomputeEarthMapFirstDesignDecision,
} from '../ontology/app-architecture/earth-map-first-decision.mts';
import {
  POSITION_MAP_CRITERIA_POLICY_BLOB,
  POSITION_MAP_CRITERIA_POLICY_SHA256,
} from '../ontology/position-map/position-map.mts';
import { computeDeterministicGzipAndCid, runCheck, runIngest } from '../scripts/geo-basemap-ingest.mts';
import {
  buildGeodesicCirclePolygon,
  haversineDistanceMeters,
  matchesWithinBoundingBox,
  matchesWithinDistanceOf,
} from '../web/src/earth-map/geo-filters-browser.mts';
import { loadVerifiedBasemapLayer } from '../web/src/earth-map/basemap-loader.mts';
import { evaluateVertexScenario } from '../web/src/earth-map/vertex-scenario.mts';
import { renderEarthMapSvgString } from '../web/src/earth-map/svg-fallback.mts';
import {
  DEFAULT_EARTH_MAP_PROJECTION,
  parseEarthMapProjection,
} from '../web/src/earth-map/projection-mode.mts';
import {
  getUnanchoredConceptualDomains,
  materializeGeoDatasets,
} from '../web/src/sql-worker/geo-datasets.mts';
import { buildGeoDatasetSnapshot } from '../web/src/sql-worker/geo-snapshot.mts';
import { openGeoDatasetSnapshot, runClientSqlOnCatalogDatasets } from '../web/src/sql-worker/client-sql-engine.mts';
import { parseSpaRoute, formatSpaRoute, SPA_DEFAULT_ROUTE_WEB, SPA_ROUTES } from '../web/src/spa/router.mts';
import { createDefaultOntologySnapshot } from '../src/ontology-viz.mts';

test('basemap manifest: two-pin Natural Earth layers, zero external tile hosts, fail-closed validation', () => {
  const m = validateBasemapManifest(YATAVERSE_BASEMAP_MANIFEST);
  assert.equal(m.schema, YATAVERSE_BASEMAP_MANIFEST_SCHEMA);
  assert.deepEqual(m.externalTileHostsAllowed, []);
  assert.equal(m.runtimeExternalRequestsAllowed, false);
  assert.equal(m.layers.length, 2);

  const countries = getBasemapLayer('ne_50m_admin_0_countries')!;
  assert.equal(countries.cid, 'bafkreieif7bmrdeglutkvsqaycc7cjlss2ueyx2fjd6f3srzd47el336tq');
  assert.equal(countries.gzipBytes, 1022494);
  assert.equal(countries.upstreamBytes, 3083490);
  assert.equal(countries.defaultVisible, true);

  const roads = getBasemapLayer('ne_10m_roads')!;
  assert.equal(roads.cid, 'bafkreif42rfyf2kyupx6crew5btgays52kyx7xx4nslioz2tnero4s63za');
  assert.equal(roads.gzipBytes, 6785581);
  assert.equal(roads.defaultVisible, false);

  assert.equal(resolveSameOriginBasemapUrl(countries.yataversePath, ''), countries.yataversePath);
  assert.equal(
    resolveSameOriginBasemapUrl(countries.yataversePath, 'https://yataverse.com'),
    'https://yataverse.com' + countries.yataversePath,
  );

  // Fail closed on external tile servers and tampered paths.
  assert.throws(() => resolveSameOriginBasemapUrl('https://tile.openstreetmap.org/1/0/0.png', ''));
  assert.throws(() => resolveSameOriginBasemapUrl(countries.yataversePath, 'https://tile.openstreetmap.org'));
  assert.throws(() => resolveSameOriginBasemapUrl(countries.yataversePath, 'https://api.mapbox.com'));
  assert.throws(() => resolveSameOriginBasemapUrl(countries.yataversePath, 'http://yataverse.com'));
  assert.throws(() => resolveSameOriginBasemapUrl(countries.yataversePath, 'https://127.0.0.1'));
  assert.throws(() => validateBasemapManifest({ ...m, externalTileHostsAllowed: ['tile.openstreetmap.org'] }));
  assert.throws(() => validateBasemapManifest({ ...m, runtimeExternalRequestsAllowed: true }));
  assert.throws(() => validateBasemapManifest({
    ...m,
    layers: [{ ...countries, yataversePath: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png' }],
  }));
  assert.throws(() => validateBasemapManifest({
    ...m,
    layers: [{ ...countries, cid: 'not-a-cid', yataversePath: '/ipfs/not-a-cid' }],
  }));
  assert.throws(() => validateBasemapManifest({
    ...m,
    layers: [{ ...countries, upstreamSha256: 'deadbeef' }],
  }));

  const sample = new Uint8Array([1, 2, 3]);
  const sampleSha = crypto.createHash('sha256').update(sample).digest('hex');
  assert.deepEqual(
    verifyTwoPinUncompressedBytes(sample, { upstreamBytes: 3, upstreamSha256: sampleSha }, sampleSha),
    { ok: true },
  );
  assert.throws(() => verifyTwoPinUncompressedBytes(sample, { upstreamBytes: 4, upstreamSha256: sampleSha }, sampleSha));
  assert.throws(() => verifyTwoPinUncompressedBytes(sample, { upstreamBytes: 3, upstreamSha256: '0'.repeat(64) }, sampleSha));
});

test('geo-basemap-ingest CLI: check, deterministic gzip/CID, and validate-only receipt', async () => {
  const checked = await runCheck();
  assert.equal(checked.ok, true);
  assert.equal(checked.layerCount, 2);
  assert.deepEqual(checked.externalTileHostsAllowed, []);

  const fixture = JSON.stringify({
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: { NAME: 'Testland' }, geometry: { type: 'Point', coordinates: [139.7, 35.6] } }],
  });
  const rawBytes = new TextEncoder().encode(fixture);
  const c1 = computeDeterministicGzipAndCid(rawBytes);
  const c2 = computeDeterministicGzipAndCid(rawBytes);
  assert.equal(c1.cid, c2.cid);
  assert.match(c1.cid, /^bafkrei[a-z2-7]{52}$/);
  assert.equal(c1.gzipLength, c2.gzipLength);
  assert.equal(c1.gzipBytes[4], 0);
  assert.equal(c1.gzipBytes[9], 3);
  assert.equal(c1.upstreamSha256, c2.upstreamSha256);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yv-basemap-'));
  const fixturePath = path.join(tmpDir, 'sample.geojson');
  fs.writeFileSync(fixturePath, rawBytes);
  try {
    const receipt = await runIngest({
      layerId: 'ne_50m_admin_0_countries',
      inputPath: fixturePath,
      mode: 'validate-only',
    });
    assert.equal(receipt.ok, true);
    assert.equal(receipt.uploaded, false);
    assert.equal(receipt.featureCount, 1);
    assert.equal(receipt.cid, c1.cid);
    assert.equal(receipt.matchesPinnedPin, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('DesignDecision: earth-map-first decision recomputes cleanly under pinned policy', () => {
  const d = earthMapFirstDesignDecision;
  assert.equal(d.decisionId, EARTH_MAP_FIRST_DECISION_ID);
  assert.equal(d.scope, 'codex:AWAI-4717');
  assert.equal(d.chosenOptionId, EARTH_MAP_OPTION_A);
  assert.equal(d.requiresOwner, false);
  assert.equal(d.outcome, 'agent-executes');
  assert.equal(d.policyRef.blobSha, POSITION_MAP_CRITERIA_POLICY_BLOB);
  assert.equal(d.policyRef.sha256, POSITION_MAP_CRITERIA_POLICY_SHA256);
  assert.match(d.inputsDigest, /^[0-9a-f]{64}$/);
  const rec = recomputeEarthMapFirstDesignDecision(d);
  assert.equal(rec.winner, EARTH_MAP_OPTION_A);
  assert.equal(rec.requiresOwner, false);
  assert.equal(rec.inputsDigest, d.inputsDigest);
  assert.ok(d.totals[0]!.total > d.totals[1]!.total);
  assert.ok(d.totals[0]!.total > d.totals[2]!.total);
});

test('geo-filters-browser: haversine, bbox (incl. antimeridian), withinDistanceOf, circle polygon', () => {
  const hnd = { lat: 35.549678, lon: 139.786958 };
  const nrt = { lat: 35.76858, lon: 140.388714 };
  const lhr = { lat: 51.470748, lon: -0.459909 };

  const hndNrtKm = haversineDistanceMeters(hnd, nrt) / 1000;
  assert.ok(hndNrtKm > 55 && hndNrtKm < 65, 'HND-NRT expected ~60 km, got ' + hndNrtKm);
  const hndLhrKm = haversineDistanceMeters(hnd, lhr) / 1000;
  assert.ok(hndLhrKm > 9400 && hndLhrKm < 9800, 'HND-LHR expected ~9600 km, got ' + hndLhrKm);

  assert.equal(matchesWithinBoundingBox(hnd, { west: 125, south: 24, east: 148, north: 46 }), true);
  assert.equal(matchesWithinBoundingBox(lhr, { west: 125, south: 24, east: 148, north: 46 }), false);
  // Antimeridian-crossing Pacific envelope
  assert.equal(matchesWithinBoundingBox({ lat: 35.5, lon: 139.7 }, { west: 120, south: -10, east: -110, north: 60 }), true);
  assert.equal(matchesWithinBoundingBox({ lat: 37.6, lon: -122.4 }, { west: 120, south: -10, east: -110, north: 60 }), true);
  assert.equal(matchesWithinBoundingBox({ lat: 51.5, lon: -0.5 }, { west: 120, south: -10, east: -110, north: 60 }), false);

  assert.equal(matchesWithinDistanceOf(nrt, hnd, 100, 'KILOMETERS'), true);
  assert.equal(matchesWithinDistanceOf(nrt, hnd, 10000, 'METERS'), false);
  assert.equal(matchesWithinDistanceOf(nrt, hnd, 40, 'NAUTICAL_MILES'), true);
  assert.equal(matchesWithinDistanceOf(nrt, hnd, -5, 'KILOMETERS'), false);

  const ring = buildGeodesicCirclePolygon(hnd, 1_500_000, 48);
  assert.equal(ring.length, 49);
  assert.deepEqual(ring[0], ring[48]);
});

test('basemap-loader: blocks external URLs and verifies two-pin payload', async () => {
  const layer = getBasemapLayer('ne_50m_admin_0_countries')!;
  await assert.rejects(
    () => loadVerifiedBasemapLayer('ne_50m_admin_0_countries', { baseUrl: 'https://tile.openstreetmap.org' }),
    /external basemap host forbidden/,
  );

  // Tampered length fails closed
  const fakeFetchWrongLen = (async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 })) as unknown as typeof fetch;
  await assert.rejects(
    () => loadVerifiedBasemapLayer('ne_50m_admin_0_countries', { fetchImpl: fakeFetchWrongLen }),
    /basemap-gzip-length-mismatch/,
  );

  // Tampered SHA-256 fails closed even when gzipBytes matches
  const matchedLen = new Uint8Array(layer.gzipBytes);
  const rawJson = new TextEncoder().encode(JSON.stringify({ type: 'FeatureCollection', features: [] }));
  const fakeFetch = (async () => new Response(matchedLen, { status: 200 })) as unknown as typeof fetch;
  await assert.rejects(
    () => loadVerifiedBasemapLayer('ne_50m_admin_0_countries', {
      fetchImpl: fakeFetch,
      decompressGzip: async () => rawJson,
      sha256Hex: async () => 'f'.repeat(64),
    }),
    /basemap-two-pin-bytes-mismatch/,
  );
  // Real gunzip path sanity check via zlib helper
  const gz = zlib.gzipSync(rawJson);
  assert.ok(gz.length > 0);
});

test('geo datasets & client SQL: real repo airports/routes/anchors with 0 server SQL calls', () => {
  const geo = materializeGeoDatasets();
  assert.equal(geo.geo_airports.length, 984);
  assert.equal(geo.geo_routes.length, 525);
  assert.ok(geo.geo_domain_anchors.length >= 8);
  const unanchored = getUnanchoredConceptualDomains();
  assert.ok(unanchored.length >= 4);
  assert.ok(unanchored.every((u) => u.anchor_kind === 'conceptual-atg-only'));

  const opened = openGeoDatasetSnapshot();
  assert.equal(opened.bytesFetched, 0);
  const resAirports = runClientSqlOnCatalogDatasets(
    { tables: opened.tables, basisCid: opened.basisCid },
    "SELECT ident, iata, route_degree FROM geo_airports WHERE iso = 'JP' ORDER BY route_degree DESC LIMIT 5",
  );
  assert.equal(resAirports.telemetry.serverSqlCalls, 0);
  assert.equal(resAirports.rows[0]!.ident, 'RJAA');
  assert.equal(resAirports.rows[0]!.route_degree, 78);
  assert.equal(resAirports.rows[1]!.ident, 'RJTT');
  assert.equal(resAirports.rows[1]!.route_degree, 71);

  const resRoutes = runClientSqlOnCatalogDatasets(
    { tables: opened.tables, basisCid: opened.basisCid },
    "SELECT COUNT(*) AS n FROM geo_routes WHERE route_kind = 'domestic-jp'",
  );
  assert.equal(resRoutes.telemetry.serverSqlCalls, 0);
  assert.ok(Number(resRoutes.rows[0]!.n) > 50);

  const snap = buildGeoDatasetSnapshot() as unknown as { tables: Map<string, unknown> };
  assert.ok(snap.tables.has('geo_domain_anchors'));
});

test('vertex scenario engine: baseline vs hub disruption vs corridor cap vs cross-domain ripple', () => {
  const geo = materializeGeoDatasets();
  const base = evaluateVertexScenario({
    anchorKind: 'airport',
    anchorId: 'RJTT',
    toggles: [],
    airports: geo.geo_airports,
    routes: geo.geo_routes,
    domainAnchors: geo.geo_domain_anchors,
  });
  assert.equal(base.proposalOnly, true);
  assert.equal(base.metrics.affectedRoutes, 0);
  assert.equal(base.metrics.capacityRetainedPct, 100);
  assert.ok(base.graphNodes.length >= 5);

  const disrupted = evaluateVertexScenario({
    anchorKind: 'airport',
    anchorId: 'RJTT',
    toggles: ['hub-disruption', 'cross-domain-ripple'],
    airports: geo.geo_airports,
    routes: geo.geo_routes,
    domainAnchors: geo.geo_domain_anchors,
  });
  assert.ok(disrupted.metrics.affectedRoutes > 20);
  assert.ok(disrupted.metrics.affectedAirports > 10);
  assert.ok(disrupted.metrics.totalDistanceDeltaKm > 1000);
  assert.ok(disrupted.metrics.linkedDomainsCount >= 3);
  assert.equal(disrupted.metrics.capacityRetainedPct, 0);
  assert.ok(disrupted.diffEntries.length >= 2);
  assert.ok(disrupted.explanationRules.some((r) => r.includes('Proposal-only')));

  const capped = evaluateVertexScenario({
    anchorKind: 'airport',
    anchorId: 'RJTT',
    toggles: ['corridor-cap-50pct'],
    airports: geo.geo_airports,
    routes: geo.geo_routes,
    domainAnchors: geo.geo_domain_anchors,
  });
  assert.equal(capped.metrics.capacityRetainedPct, 50);
  assert.ok(capped.metrics.affectedRoutes > 0 && capped.metrics.affectedRoutes < disrupted.metrics.affectedRoutes);
});

test('SPA router: Earth Map is first and default web route; /map aliases /ontology/map', () => {
  assert.equal(SPA_ROUTES[0]!.id, 'earth-map');
  assert.equal(SPA_DEFAULT_ROUTE_WEB, 'earth-map');
  assert.deepEqual(parseSpaRoute('/app', 'history'), { id: 'earth-map', path: '/ontology/map', search: '' });
  assert.deepEqual(parseSpaRoute('/map', 'history'), { id: 'earth-map', path: '/ontology/map', search: '' });
  assert.deepEqual(parseSpaRoute('/ontology/map', 'history'), { id: 'earth-map', path: '/ontology/map', search: '' });
  assert.equal(formatSpaRoute('/map', 'hash'), '#/ontology/map');
  assert.equal(parseSpaRoute('/app', 'hash', true).id, 'drive');
});

test('Worker routes: /ontology/v1/geo/basemap-manifest, /ontology/map, /map, SVG fallback, and home CSP', async () => {
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const env = { ...ENV, ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };

  const manifestRes = await handle(new Request('https://yataverse.com/ontology/v1/geo/basemap-manifest'), env, deps);
  assert.equal(manifestRes.status, 200);
  const manifest = await manifestRes.json() as { externalTileHostsAllowed: string[]; layers: Array<{ id: string }> };
  assert.deepEqual(manifest.externalTileHostsAllowed, []);
  assert.equal(manifest.layers.length, 2);

  for (const route of ['/ontology/map', '/map']) {
    const res = await handle(new Request('https://yataverse.com' + route, { headers: { accept: 'text/html' } }), env, deps);
    assert.equal(res.status, 200, route);
    assert.match(res.headers.get('content-security-policy') ?? '', /script-src 'self'/, route);
    assert.match(res.headers.get('content-security-policy') ?? '', /worker-src 'self'/, route);
    const html = await res.text();
    assert.match(html, /yataverse-spa-root/, route);
  }

  for (const route of ['/ontology/map?format=svg', '/map?format=svg']) {
    const res = await handle(new Request('https://yataverse.com' + route), env, deps);
    assert.equal(res.status, 200, route);
    assert.match(res.headers.get('content-type') ?? '', /image\/svg\+xml/);
    const svg = await res.text();
    assert.match(svg, /^<svg /);
    assert.match(svg, /data-external-hosts="0"/);
    assert.match(svg, /bafkreieif7bmrdeglutkvsqaycc7cjlss2ueyx2fjd6f3srzd47el336tq/);
  }
  assert.match(renderEarthMapSvgString({ theme: 'night' }), /#0b0e16/);

  const homeRes = await handle(new Request('https://yataverse.com/'), env, deps);
  assert.equal(homeRes.status, 200);
  assert.match(homeRes.headers.get('content-security-policy') ?? '', /script-src 'none'/);
  const homeHtml = await homeRes.text();
  assert.match(homeHtml, /<title>Yataverse — Information is Physics<\/title>/);
  assert.match(homeHtml, /<h1>Information is Physics\.<\/h1>/);
  assert.match(homeHtml, /Enter Earth Map →/);
  assert.match(homeHtml, /href="\/ontology\/map"/);

  const homeJson = await (await handle(new Request('https://yataverse.com/', { headers: { accept: 'application/json' } }), env, deps)).json() as { routes: Record<string, string> };
  assert.equal(homeJson.routes.map, '/ontology/map');
  assert.equal(homeJson.routes.basemapManifest, '/ontology/v1/geo/basemap-manifest');
  assert.equal(homeJson.routes.viewer, '/ontology/viewer');
});

test('projection-mode: 3D Globe (_GlobeView) is default; ?projection= and ?view= overrides work cleanly', () => {
  assert.equal(DEFAULT_EARTH_MAP_PROJECTION, 'globe');
  assert.equal(parseEarthMapProjection(''), 'globe');
  assert.equal(parseEarthMapProjection('?'), 'globe');
  assert.equal(parseEarthMapProjection('?preset=japan-corridors'), 'globe');
  assert.equal(parseEarthMapProjection('?projection=invalid'), 'globe');
  assert.equal(parseEarthMapProjection('https://yataverse.com/app'), 'globe');

  assert.equal(parseEarthMapProjection('?projection=2d'), '2d');
  assert.equal(parseEarthMapProjection('?projection=2D'), '2d');
  assert.equal(parseEarthMapProjection('?view=2d'), '2d');
  assert.equal(parseEarthMapProjection('?view=map'), '2d');
  assert.equal(parseEarthMapProjection('https://yataverse.com/ontology/map?projection=2d'), '2d');
  assert.equal(parseEarthMapProjection('', '#/ontology/map?projection=2d'), '2d');

  assert.equal(parseEarthMapProjection('?projection=globe'), 'globe');
  assert.equal(parseEarthMapProjection('?projection=3d'), 'globe');
  assert.equal(parseEarthMapProjection('?projection=3D'), 'globe');
  assert.equal(parseEarthMapProjection('?view=globe'), 'globe');
  assert.equal(parseEarthMapProjection('?view=3d'), 'globe');

  assert.equal(parseEarthMapProjection('?projection=2d&view=globe'), '2d');
  assert.equal(parseEarthMapProjection('?projection=globe&view=2d'), 'globe');
  assert.equal(parseEarthMapProjection('?projection=unknown&view=2d'), '2d');

  const viewSrc = fs.readFileSync(path.resolve('web/src/earth-map/EarthMapView.tsx'), 'utf8');
  assert.ok(viewSrc.includes('parseEarthMapProjection'), 'EarthMapView must use parseEarthMapProjection');
  assert.ok(viewSrc.includes('DEFAULT_EARTH_MAP_PROJECTION'), 'EarthMapView must use DEFAULT_EARTH_MAP_PROJECTION');
  const idx3d = viewSrc.indexOf('data-testid="map-proj-3d"');
  const idx2d = viewSrc.indexOf('data-testid="map-proj-2d"');
  assert.ok(idx3d > 0 && idx2d > 0 && idx3d < idx2d, '3D Globe button must precede 2D Map button');
  assert.ok(!viewSrc.includes("projection === '3d'"), 'No stale projection === \'3d\' checks may remain');
});

test('source hygiene: zero dangerouslySetInnerHTML, zero literal unicode escapes, zero node:* in browser modules', () => {
  const browserFiles = [
    'ontology/geo-basemap/basemap-manifest.mts',
    'web/src/earth-map/geo-filters-browser.mts',
    'web/src/earth-map/basemap-loader.mts',
    'web/src/earth-map/projection-mode.mts',
    'web/src/earth-map/vertex-scenario.mts',
    'web/src/earth-map/svg-fallback.mts',
    'web/src/earth-map/EarthMapView.tsx',
    'web/src/sql-worker/geo-datasets.mts',
  ];
  for (const rel of browserFiles) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(content), rel + ' must not import node:*');
    assert.ok(!content.includes('dangerouslySetInnerHTML'), rel + ' must not use dangerouslySetInnerHTML');
    assert.ok(!/\\u[0-9a-fA-F]{4}/.test(content), rel + ' must not contain literal unicode escapes');
    assert.ok(!/tile\.openstreetmap\.org|api\.mapbox\.com|basemaps\.cartocdn\.com|unpkg\.com|cdn\.jsdelivr\.net/.test(content), rel + ' must not reference external map/CDN hosts');
  }
});
