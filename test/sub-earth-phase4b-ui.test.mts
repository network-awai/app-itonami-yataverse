// AWAI-4801: Phase 4B tests — unified 8-level continuous zoom hysteresis (L-3..L4),
// strict scale-gated Sub-Earth lazy loader (2-pin SHA-256 verification & tamper rejection),
// on-demand L-4 semantic graph fetch, Client Web Worker SQL tables (sub_earth_objects 54 rows,
// sub_earth_links 65 rows, 0 server SQL calls), Sub-Earth Vertex What-if evaluator, and source hygiene.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import {
  DEFAULT_CONTINUOUS_SCALE_THRESHOLDS,
  DEFAULT_HYSTERESIS_LOG10,
  SUB_EARTH_VIEW_SCALES,
  UNIFIED_CONTINUOUS_SCALE_THRESHOLDS,
  UNIFIED_SCALES,
  computeEntrySubEarthZoom,
  estimateViewSpanKmFromSubEarthZoom,
  isSubEarthViewScale,
  parseSubEarthFocusParam,
  parseUnifiedScaleParam,
  resolveContinuousZoomScale,
} from '../web/src/earth-map/continuous-scale-zoom.mts';
import {
  clearSubEarthLoaderCache,
  loadSubEarthGeometryForScale,
  loadTokyoSemanticGraphOnDemand,
  resolveSameOriginSubEarthManifestUrl,
  type SubEarthSemanticGraphPayload,
} from '../web/src/earth-map/sub-earth-loader.mts';
import {
  evaluateSubEarthVertexWhatIf,
  parseSubEarthVertexParam,
} from '../web/src/earth-map/sub-earth-vertex-whatif.mts';
import {
  SUB_EARTH_GRAPH_DOMAINS,
  TOKYO_STATION_BBOX,
  selectSubEarthTilesForFrustum,
  traverseTokyoStationOntology,
} from '../ontology/sub-earth/tokyo-station-ontology.mts';
import { TOKYO_STATION_SUB_EARTH_MANIFEST } from '../ontology/sub-earth/tokyo-station-manifest.mts';
import { computeDeterministicTokyoStationTiles } from '../scripts/sub-earth-tokyo-ingest.mts';
import {
  openGeoDatasetSnapshot,
  runClientSqlOnCatalogDatasets,
} from '../web/src/sql-worker/client-sql-engine.mts';
import { SUB_EARTH_SQL_PRESETS } from '../web/src/sql-worker/sub-earth-datasets.mts';

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function makeSubEarthFetchSpy(seenUrls: string[]) {
  const built = computeDeterministicTokyoStationTiles();
  const byUrl = new Map(built.map((t) => [t.url, t] as const));
  const spy = (async (url: string | URL) => {
    const u = String(url);
    seenUrls.push(u);
    if (u.startsWith('/ontology/v1/sub-earth/tiles-manifest')) {
      const parsed = new URL(u, 'https://yataverse.com');
      const scale = parsed.searchParams.get('scale');
      const includeSemantic = parsed.searchParams.get('includeSemantic') === '1';
      const tiles = selectSubEarthTilesForFrustum(TOKYO_STATION_SUB_EARTH_MANIFEST, {
        scale,
        bbox: TOKYO_STATION_BBOX,
        includeSemantic,
      });
      return new Response(JSON.stringify({
        ok: true,
        ...TOKYO_STATION_SUB_EARTH_MANIFEST,
        tiles,
      }), { status: 200 });
    }
    const tile = byUrl.get(u);
    assert.ok(tile, 'Unexpected Sub-Earth fetch URL: ' + u);
    return new Response(Buffer.from(tile.gzipBytes), { status: 200 });
  }) as unknown as typeof fetch;
  return { spy, built };
}

test('unified continuous zoom (L-3..L4): hysteresis deadband, L0->L-1->L-2->L-3, multi-scale jump, fail-closed & parsers', () => {
  assert.equal(DEFAULT_HYSTERESIS_LOG10, 0.18);
  assert.equal(DEFAULT_CONTINUOUS_SCALE_THRESHOLDS.length, 5);
  assert.equal(UNIFIED_CONTINUOUS_SCALE_THRESHOLDS.length, 8);
  assert.deepEqual([...SUB_EARTH_VIEW_SCALES], ['tokyo-street', 'tokyo-district', 'tokyo-city']);
  assert.equal(UNIFIED_SCALES.length, 8);

  // URL parsers
  assert.equal(parseUnifiedScaleParam('?scale=L-1'), 'tokyo-city');
  assert.equal(parseUnifiedScaleParam('?scale=L-2'), 'tokyo-district');
  assert.equal(parseUnifiedScaleParam('?scale=L-3'), 'tokyo-street');
  assert.equal(parseUnifiedScaleParam('?scale=city'), 'tokyo-city');
  assert.equal(parseUnifiedScaleParam('?scale=plateau'), 'tokyo-district');
  assert.equal(parseUnifiedScaleParam('?scale=street'), 'tokyo-street');
  assert.equal(parseUnifiedScaleParam('?scale=L0'), 'earth');
  assert.equal(parseUnifiedScaleParam('?scale=L3'), 'milky-way');
  assert.equal(parseUnifiedScaleParam(''), 'earth');
  assert.equal(parseUnifiedScaleParam('', '#/ontology/map?scale=L-2'), 'tokyo-district');

  assert.equal(isSubEarthViewScale('tokyo-city'), true);
  assert.equal(isSubEarthViewScale('tokyo-district'), true);
  assert.equal(isSubEarthViewScale('tokyo-street'), true);
  assert.equal(isSubEarthViewScale('earth'), false);

  assert.equal(
    parseSubEarthFocusParam('?scale=L-3&focus=ri.ontology.yataverse.sub-earth.site-yaesu-2-mid'),
    'ri.ontology.yataverse.sub-earth.site-yaesu-2-mid',
  );
  assert.equal(parseSubEarthFocusParam('?focus=bad-rid'), null);
  assert.equal(parseSubEarthFocusParam(''), null);

  assert.equal(parseSubEarthVertexParam('?vertex=roadwork-art77'), 'roadwork-art77');
  assert.equal(parseSubEarthVertexParam('?vertex=supplier-halt'), 'supplier-halt');
  assert.equal(parseSubEarthVertexParam('?vertex=permit-audit'), 'permit-audit');
  assert.equal(parseSubEarthVertexParam('?vertex=seismic'), null);

  // L0 -> L-1 deadband: boundary log10 = 2.30 (199.5 km); lower = 2.12 (131.8 km)
  const l0Hold = resolveContinuousZoomScale({ currentScale: 'earth', viewSpanKm: 160 });
  assert.equal(l0Hold.changed, false);
  assert.equal(l0Hold.nextScale, 'earth');
  assert.equal(l0Hold.reason, 'hysteresis-deadband-hold');

  const l0ToL1 = resolveContinuousZoomScale({ currentScale: 'earth', viewSpanKm: 50 });
  assert.equal(l0ToL1.changed, true);
  assert.equal(l0ToL1.nextScale, 'tokyo-city');
  assert.equal(l0ToL1.direction, 'in');

  // L-1 -> L-2 deadband: boundary log10 = 0.30 (2.0 km); lower = 0.12 (1.32 km)
  const l1Hold = resolveContinuousZoomScale({ currentScale: 'tokyo-city', viewSpanKm: 1.6 });
  assert.equal(l1Hold.changed, false);
  assert.equal(l1Hold.nextScale, 'tokyo-city');
  assert.equal(l1Hold.reason, 'hysteresis-deadband-hold');

  const l1ToL2 = resolveContinuousZoomScale({ currentScale: 'tokyo-city', viewSpanKm: 0.8 });
  assert.equal(l1ToL2.changed, true);
  assert.equal(l1ToL2.nextScale, 'tokyo-district');
  assert.equal(l1ToL2.direction, 'in');

  // L-2 -> L-3 deadband: boundary log10 = -0.82 (0.151 km); lower = -1.00 (0.100 km)
  const l2Hold = resolveContinuousZoomScale({ currentScale: 'tokyo-district', viewSpanKm: 0.12 });
  assert.equal(l2Hold.changed, false);
  assert.equal(l2Hold.nextScale, 'tokyo-district');
  assert.equal(l2Hold.reason, 'hysteresis-deadband-hold');

  const l2ToL3 = resolveContinuousZoomScale({ currentScale: 'tokyo-district', viewSpanKm: 0.06 });
  assert.equal(l2ToL3.changed, true);
  assert.equal(l2ToL3.nextScale, 'tokyo-street');
  assert.equal(l2ToL3.direction, 'in');

  // Outward L-3 -> L-2 -> L-1 -> L0 & multi-scale leap L-3 -> L0
  const l3Hold = resolveContinuousZoomScale({ currentScale: 'tokyo-street', viewSpanKm: 0.18 });
  assert.equal(l3Hold.changed, false);
  assert.equal(l3Hold.reason, 'hysteresis-deadband-hold');

  const l3ToL2 = resolveContinuousZoomScale({ currentScale: 'tokyo-street', viewSpanKm: 0.5 });
  assert.equal(l3ToL2.changed, true);
  assert.equal(l3ToL2.nextScale, 'tokyo-district');
  assert.equal(l3ToL2.direction, 'out');

  const leapToL0 = resolveContinuousZoomScale({ currentScale: 'tokyo-street', viewSpanKm: 5000 });
  assert.equal(leapToL0.changed, true);
  assert.equal(leapToL0.nextScale, 'earth');
  assert.equal(leapToL0.direction, 'out');

  // Fail-closed invalid inputs
  for (const bad of [0, -1, NaN, Infinity, -Infinity]) {
    const r = resolveContinuousZoomScale({ currentScale: 'tokyo-district', viewSpanKm: bad });
    assert.equal(r.changed, false);
    assert.equal(r.nextScale, 'tokyo-district');
    assert.equal(r.reason, 'invalid-span-fail-closed');
    assert.equal(r.log10Km, null);
  }

  // Monotonic Sub-Earth zoom mapper & safe entry zooms
  assert.ok(estimateViewSpanKmFromSubEarthZoom(16.25) < estimateViewSpanKmFromSubEarthZoom(15.1));
  assert.ok(estimateViewSpanKmFromSubEarthZoom(15.1) < estimateViewSpanKmFromSubEarthZoom(14.35));
  assert.ok(Number.isNaN(estimateViewSpanKmFromSubEarthZoom(NaN)));
  const entryL1 = computeEntrySubEarthZoom('tokyo-city', 'in');
  assert.equal(
    resolveContinuousZoomScale({ currentScale: 'tokyo-city', viewSpanKm: estimateViewSpanKmFromSubEarthZoom(entryL1) }).changed,
    false,
  );
  const entryL2 = computeEntrySubEarthZoom('tokyo-district', 'in');
  assert.equal(
    resolveContinuousZoomScale({ currentScale: 'tokyo-district', viewSpanKm: estimateViewSpanKmFromSubEarthZoom(entryL2) }).changed,
    false,
  );
  const entryL3 = computeEntrySubEarthZoom('tokyo-street', 'in');
  assert.equal(
    resolveContinuousZoomScale({ currentScale: 'tokyo-street', viewSpanKm: estimateViewSpanKmFromSubEarthZoom(entryL3) }).changed,
    false,
  );
});

test('strict scale-gated Sub-Earth lazy loader: 2-stage split, 2-pin SHA-256 verification & tamper rejection', async () => {
  clearSubEarthLoaderCache();
  assert.equal(
    resolveSameOriginSubEarthManifestUrl('L-2', TOKYO_STATION_BBOX, false, ''),
    '/ontology/v1/sub-earth/tiles-manifest?scale=L-2&bbox=139.756%2C35.674%2C139.776%2C35.689',
  );
  assert.throws(() => resolveSameOriginSubEarthManifestUrl('L-2', TOKYO_STATION_BBOX, false, 'https://evil.example.com'));
  assert.throws(() => resolveSameOriginSubEarthManifestUrl('L-2', TOKYO_STATION_BBOX, false, 'http://yataverse.com'));
  assert.throws(() => resolveSameOriginSubEarthManifestUrl('L-2', TOKYO_STATION_BBOX, false, 'https://127.0.0.1'));

  const seen: string[] = [];
  const { spy, built } = makeSubEarthFetchSpy(seen);
  const io = {
    fetchImpl: spy,
    decompressGzip: async (b: Uint8Array) => new Uint8Array(zlib.gunzipSync(b)),
    sha256Hex: async (b: Uint8Array) => sha256Hex(b),
  };

  // L0..L4 -> ZERO Sub-Earth tile fetches
  for (const macro of ['earth', 'earth-moon', 'solar-system', 'milky-way', 'cosmos'] as const) {
    const res = await loadSubEarthGeometryForScale({ scale: macro, ...io });
    assert.equal(res.fetched, false);
    assert.equal(res.fetchedTileUrls.length, 0);
    assert.equal(res.activeFeatureCount, 0);
  }
  assert.equal(seen.length, 0);

  // L-1 -> ONLY tokyo-l1-city-corridors
  const l1Res = await loadSubEarthGeometryForScale({ scale: 'tokyo-city', ...io });
  assert.equal(l1Res.fetched, true);
  assert.equal(l1Res.allTwoPinVerified, true);
  assert.deepEqual(l1Res.verifiedTileIds, ['tokyo-l1-city-corridors']);
  assert.equal(l1Res.l2, null);
  assert.equal(l1Res.l3, null);
  assert.ok(seen.every((u) => !u.includes('bafkreiex4b')), 'L-1 must NOT fetch L-4 semantic graph');

  // L-2 -> ONLY tokyo-l2-plateau-buildings (32 buildings)
  seen.length = 0;
  const l2Res = await loadSubEarthGeometryForScale({ scale: 'tokyo-district', ...io });
  assert.equal(l2Res.fetched, true);
  assert.equal(l2Res.allTwoPinVerified, true);
  assert.deepEqual(l2Res.verifiedTileIds, ['tokyo-l2-plateau-buildings']);
  assert.equal(l2Res.l2?.payload.buildings.length, 32);
  assert.ok(seen.every((u) => !u.includes('bafkreiex4b')), 'L-2 must NOT fetch L-4 semantic graph');

  // Tampered compressed SHA-256 fails closed
  await assert.rejects(
    () => loadSubEarthGeometryForScale({
      scale: 'tokyo-district',
      fetchImpl: spy,
      decompressGzip: async (b) => new Uint8Array(zlib.gunzipSync(b)),
      sha256Hex: async () => 'a'.repeat(64),
    }),
    /sub-earth-compressed-sha256-mismatch/,
  );

  // Tampered raw SHA-256 fails closed
  const l2Tile = built.find((t) => t.id === 'tokyo-l2-plateau-buildings')!;
  let hashCall = 0;
  await assert.rejects(
    () => loadSubEarthGeometryForScale({
      scale: 'tokyo-district',
      fetchImpl: spy,
      decompressGzip: async (b) => new Uint8Array(zlib.gunzipSync(b)),
      sha256Hex: async () => {
        hashCall += 1;
        return hashCall === 1 ? l2Tile.compressedSha256 : 'b'.repeat(64);
      },
    }),
    /sub-earth-raw-sha256-mismatch/,
  );

  // L-3 -> fetches L-3 (redacted-verified) + L-2 massing, NEVER L-4
  seen.length = 0;
  const l3Res = await loadSubEarthGeometryForScale({ scale: 'tokyo-street', ...io });
  assert.equal(l3Res.fetched, true);
  assert.equal(l3Res.piiGateBadgeStatus, 'redacted-verified');
  assert.deepEqual(l3Res.verifiedTileIds, ['tokyo-l3-street-objects', 'tokyo-l2-plateau-buildings']);
  assert.equal(l3Res.l3?.payload.objects.length, 46);
  assert.ok(seen.every((u) => !u.includes('bafkreiex4b')), 'L-3 must NOT fetch L-4 semantic graph');

  // Stage 2: On-demand L-4 semantic graph fetch -> 54 nodes, 65 edges, all 6 domains, hypothesis preserved
  seen.length = 0;
  const l4Res = await loadTokyoSemanticGraphOnDemand(io);
  assert.equal(l4Res.verified, true);
  assert.equal(l4Res.tile.id, 'tokyo-l4-semantic-graph');
  assert.equal(l4Res.graph.nodes.length, 54);
  assert.equal(l4Res.graph.edges.length, 65);
  assert.ok(seen.some((u) => u.includes(l4Res.tile.cid)));

  const tr = traverseTokyoStationOntology(
    l4Res.graph,
    'ri.ontology.yataverse.sub-earth.site-yaesu-2-mid',
    7,
  );
  assert.ok(tr);
  assert.deepEqual(tr.domainsReached, [...SUB_EARTH_GRAPH_DOMAINS]);
  const crane = l4Res.graph.nodes.find((n) => n.rid.endsWith('equip-yaesu-crane-01'));
  assert.ok(crane);
  assert.equal(crane.epistemicStatus, 'hypothesis');
  assert.equal(crane.observedPromotionForbidden, true);

  // Tampered L-4 graph fails closed
  await assert.rejects(
    () => loadTokyoSemanticGraphOnDemand({
      fetchImpl: spy,
      decompressGzip: async (b) => new Uint8Array(zlib.gunzipSync(b)),
      sha256Hex: async () => 'c'.repeat(64),
    }),
    /sub-earth-compressed-sha256-mismatch/,
  );
});

test('Client Web Worker SQL tables: 0 rows before L-4 load, 54/65 rows after load, presets & serverSqlCalls === 0', () => {
  // Before L-4 graph load
  const emptySnap = openGeoDatasetSnapshot({});
  const emptyObjRes = runClientSqlOnCatalogDatasets(
    { tables: emptySnap.tables, basisCid: emptySnap.basisCid },
    'SELECT rid FROM sub_earth_objects',
  );
  assert.equal(emptyObjRes.rowCount, 0);
  assert.equal(emptyObjRes.telemetry.serverSqlCalls, 0);

  // After L-4 graph load
  const built = computeDeterministicTokyoStationTiles();
  const graph = built.find((t) => t.id === 'tokyo-l4-semantic-graph')!.payload as unknown as SubEarthSemanticGraphPayload;
  const loadedSnap = openGeoDatasetSnapshot({ semanticGraph: graph });

  const objRes = runClientSqlOnCatalogDatasets(
    { tables: loadedSnap.tables, basisCid: loadedSnap.basisCid },
    'SELECT rid, domain, epistemic_status FROM sub_earth_objects',
  );
  assert.equal(objRes.rowCount, 54);
  assert.equal(objRes.telemetry.serverSqlCalls, 0);

  const linkRes = runClientSqlOnCatalogDatasets(
    { tables: loadedSnap.tables, basisCid: loadedSnap.basisCid },
    'SELECT id, from_rid, to_rid, link_type FROM sub_earth_links',
  );
  assert.equal(linkRes.rowCount, 65);
  assert.equal(linkRes.telemetry.serverSqlCalls, 0);

  assert.equal(SUB_EARTH_SQL_PRESETS.length, 2);
  for (const preset of SUB_EARTH_SQL_PRESETS) {
    const res = runClientSqlOnCatalogDatasets(
      { tables: loadedSnap.tables, basisCid: loadedSnap.basisCid },
      preset.sql,
    );
    assert.equal(res.telemetry.serverSqlCalls, 0);
    assert.ok(res.rowCount > 0, 'Expected rows for preset ' + preset.id);
  }
});

test('Sub-Earth Vertex What-if evaluator: all 3 scenarios are deterministic, proposalOnly & Data != Authority', () => {
  const built = computeDeterministicTokyoStationTiles();
  const l2 = built.find((t) => t.id === 'tokyo-l2-plateau-buildings')!.payload as { buildings: Array<Record<string, unknown>> };
  const l3 = built.find((t) => t.id === 'tokyo-l3-street-objects')!.payload as { objects: Array<Record<string, unknown>> };
  const graph = built.find((t) => t.id === 'tokyo-l4-semantic-graph')!.payload as unknown as SubEarthSemanticGraphPayload;

  const rw = evaluateSubEarthVertexWhatIf({
    scenarioId: 'roadwork-art77',
    graph,
    buildings: l2.buildings as never,
    streetObjects: l3.objects as never,
  });
  assert.equal(rw.proposalOnly, true);
  assert.equal(rw.grantsAuthority, false);
  assert.equal(rw.dataEqualsAuthority, false);
  assert.equal(rw.deterministic, true);
  assert.ok(rw.governingStatutes[0]?.rid.endsWith('statute-rta-art77'), 'Road Traffic Act Art. 77 must be listed first');
  assert.ok(rw.governingStatutes.some((s) => s.rid.endsWith('statute-road-act-art32')));
  assert.ok(rw.affectedTenders.length >= 1);
  assert.ok(rw.affectedCorporates.length >= 3);
  assert.ok(rw.impactedRoadRids.includes('ri.ontology.yataverse.sub-earth.road-sotobori-dori'));

  const sup = evaluateSubEarthVertexWhatIf({
    scenarioId: 'supplier-halt',
    graph,
    buildings: l2.buildings as never,
    streetObjects: l3.objects as never,
  });
  assert.equal(sup.proposalOnly, true);
  assert.equal(sup.grantsAuthority, false);
  assert.equal(sup.dataEqualsAuthority, false);
  assert.ok(sup.affectedCommodities.some((c) => c.unspscCode === '22101600'));
  assert.ok(sup.affectedCommodities.some((c) => c.unspscCode === '30101500'));
  assert.ok(sup.affectedCorporates.some((c) => c.rid.endsWith('corp-tadano')));
  assert.ok(sup.affectedCorporates.some((c) => c.rid.endsWith('corp-nippon-steel')));

  const pa = evaluateSubEarthVertexWhatIf({
    scenarioId: 'permit-audit',
    graph,
    buildings: l2.buildings as never,
    streetObjects: l3.objects as never,
  });
  assert.equal(pa.proposalOnly, true);
  assert.equal(pa.grantsAuthority, false);
  assert.equal(pa.dataEqualsAuthority, false);
  assert.ok(pa.governingStatutes.some((s) => s.rid.endsWith('statute-bsa-art6')));
  assert.ok(pa.governingStatutes.some((s) => s.rid.endsWith('statute-bsa-art48')));
  assert.ok(pa.governingStatutes.some((s) => s.rid.endsWith('statute-cba-art3')));
  assert.ok(pa.governingStatutes.some((s) => s.rid.endsWith('statute-cba-art26')));
  assert.ok(pa.governedBuildings.length >= 3);
});

test('source hygiene: zero node:*, zero dangerouslySetInnerHTML, zero literal unicode escapes, zero external hosts in Phase 4B browser files', () => {
  const files = [
    'web/src/earth-map/continuous-scale-zoom.mts',
    'web/src/earth-map/sub-earth-loader.mts',
    'web/src/earth-map/sub-earth-vertex-whatif.mts',
    'web/src/earth-map/SubEarthTokyoScene.tsx',
    'web/src/earth-map/EarthMapView.tsx',
    'web/src/earth-map/TimelineBar.tsx',
    'web/src/sql-worker/sub-earth-datasets.mts',
    'web/src/wiki/ObjectWikiApp.tsx',
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(content), rel + ' must not import node:*');
    assert.ok(!content.includes('dangerouslySetInnerHTML'), rel + ' must not use dangerouslySetInnerHTML');
    assert.ok(!/\\u[0-9a-fA-F]{4}/.test(content), rel + ' must not contain literal unicode escapes');
    assert.ok(
      !/tile\.openstreetmap\.org|basemaps\.cartocdn\.com|mapbox\.com|maps\.googleapis\.com|laws\.e-gov\.go\.jp|gbiz\.go\.jp|unpkg\.com|cdn\.jsdelivr\.net/.test(content),
      rel + ' must not reference external map/API/CDN hosts',
    );
  }
});
