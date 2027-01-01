// AWAI-5045: Phase 5B tests — 14-band continuous scale controller (0.18 log10 hysteresis,
// 0.35 log10 smoothstep cross-fade, pitch curve 0°->18°->38°->52°->58°->64°, building rise 0->1),
// strict scale-gated bridge & dynamic-snapshot lazy loader (2-pin SHA-256 verification, tamper
// rejection, k>=15 & plate PII guards), 9 Client Web Worker SQL tables + 2 curated presets
// (0 server SQL calls), 2 Compound Urban/Mobility Vertex What-if scenarios, and source hygiene.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import {
  JAPAN_ARCHIPELAGO_COASTLINE_POLYGONS,
  SEAMLESS_FADE_PAD_LOG10,
  SEAMLESS_HYSTERESIS_LOG10,
  SEAMLESS_SCALE_BANDS,
  SUMIDA_NIHONBASHI_WATERWAYS,
  TOKYO_BAY_WATER_POLYGON,
  computeBuildingElevationScale,
  computeContinuousPitchDeg,
  computeSeamlessScaleBlend,
  isDynamicOverlayBand,
  isGlobeBand,
  isPersistentMapBand,
  mapZoomFromViewSpanKm,
  parseSeamlessScaleParam,
  resolveSeamlessZoomScale,
  smoothstep,
  viewSpanKmFromMapZoom,
} from '../web/src/earth-map/seamless-scale-controller.mts';
import {
  clearDynamicMobilityLoaderCache,
  loadDynamicMobilitySnapshot,
  loadSeamlessTilesForBand,
  resolveSameOriginDynamicSnapshotUrl,
  resolveSameOriginSeamlessManifestUrl,
  synthesizeDynamicGraphFromSnapshot,
} from '../web/src/earth-map/dynamic-mobility-loader.mts';
import {
  DYNAMIC_MOBILITY_SQL_PRESETS,
  DYNAMIC_MOBILITY_SQL_TABLES,
  materializeDynamicMobilitySqlTables,
} from '../web/src/sql-worker/dynamic-mobility-datasets.mts';
import {
  evaluateSubEarthVertexWhatIf,
  parseSubEarthVertexParam,
} from '../web/src/earth-map/sub-earth-vertex-whatif.mts';
import {
  openGeoDatasetSnapshot,
  runClientSqlOnCatalogDatasets,
} from '../web/src/sql-worker/client-sql-engine.mts';
import { computeDeterministicTokyoStationTiles } from '../scripts/sub-earth-tokyo-ingest.mts';
import {
  DEFAULT_OFFLINE_JMA_WEATHER,
  buildDynamicMobilitySnapshot,
  computeDeterministicPhase5BridgeTiles,
} from '../scripts/sub-earth-phase5-ingest.mts';
import { SEAMLESS_MOBILITY_MANIFEST } from '../ontology/sub-earth/seamless-mobility-manifest.mts';
import {
  traverseUnifiedSubEarthOntology,
  type SubEarthSemanticGraphPayload,
} from '../ontology/sub-earth/seamless-mobility-ontology.mts';
import type { SubEarthSemanticGraphPayload as BaseGraphPayload } from '../ontology/sub-earth/tokyo-station-ontology.mts';

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

test('14-band continuous scale controller: hysteresis, pitch curve, cross-fade, building rise, handoff & parsers', () => {
  assert.equal(SEAMLESS_HYSTERESIS_LOG10, 0.18);
  assert.equal(SEAMLESS_FADE_PAD_LOG10, 0.35);
  assert.equal(SEAMLESS_SCALE_BANDS.length, 13);
  assert.ok(JAPAN_ARCHIPELAGO_COASTLINE_POLYGONS.length >= 5);
  assert.ok(TOKYO_BAY_WATER_POLYGON.polygon.length >= 5);
  assert.ok(SUMIDA_NIHONBASHI_WATERWAYS.length >= 3);

  // URL parser covers all 13/14-band tokens + legacy tokens
  assert.equal(parseSeamlessScaleParam(''), 'L0');
  assert.equal(parseSeamlessScaleParam('?scale=L0.5'), 'L0.5');
  assert.equal(parseSeamlessScaleParam('?scale=L-0.5'), 'L-0.5');
  assert.equal(parseSeamlessScaleParam('?scale=L-1.5'), 'L-1.5');
  assert.equal(parseSeamlessScaleParam('?scale=L-2.5'), 'L-2.5');
  assert.equal(parseSeamlessScaleParam('?scale=tokyo-district'), 'L-2');
  assert.equal(parseSeamlessScaleParam('?scale=tokyo-street'), 'L-3');
  assert.equal(parseSeamlessScaleParam('?scale=yaechika'), 'L-2.5');
  assert.equal(parseSeamlessScaleParam('?scale=japan'), 'L-0.5');
  assert.equal(parseSeamlessScaleParam('', '#/ontology/map?scale=L-1.5'), 'L-1.5');

  assert.equal(isGlobeBand('L0'), true);
  assert.equal(isGlobeBand('L0.5'), true);
  assert.equal(isGlobeBand('L-0.5'), false);
  assert.equal(isPersistentMapBand('L-0.5'), true);
  assert.equal(isPersistentMapBand('L-3'), true);
  assert.equal(isPersistentMapBand('L0'), false);
  assert.equal(isDynamicOverlayBand('L-1.5'), true);
  assert.equal(isDynamicOverlayBand('L-2.5'), true);
  assert.equal(isDynamicOverlayBand('L-3'), true);
  assert.equal(isDynamicOverlayBand('L-1'), false);
  assert.equal(isDynamicOverlayBand('L-0.5'), false);

  // Continuous pitch curve hits exact anchor targets
  assert.equal(computeContinuousPitchDeg(2.55), 0);
  assert.equal(computeContinuousPitchDeg(1.08), 18);
  assert.equal(computeContinuousPitchDeg(0.36), 38);
  assert.equal(computeContinuousPitchDeg(-0.03), 52);
  assert.equal(computeContinuousPitchDeg(-0.28), 58);
  assert.equal(computeContinuousPitchDeg(-0.58), 64);

  // Smoothstep & building rise (0 -> 1)
  assert.equal(smoothstep(0, 1, 0), 0);
  assert.equal(smoothstep(0, 1, 0.5), 0.5);
  assert.equal(smoothstep(0, 1, 1), 1);
  assert.equal(computeBuildingElevationScale(0.9), 0);
  const riseMid = computeBuildingElevationScale(0.36);
  assert.ok(riseMid > 0.45 && riseMid < 0.65, `Expected rising buildings at L-1.5, got ${riseMid}`);
  assert.equal(computeBuildingElevationScale(0.0), 1);

  // Web Mercator round-trip
  const z = mapZoomFromViewSpanKm(10);
  assert.ok(Math.abs(viewSpanKmFromMapZoom(z) - 10) < 0.001);
  assert.ok(Number.isNaN(viewSpanKmFromMapZoom(NaN)));

  // Cross-fade & Globe->Map handoff
  const handoff = computeSeamlessScaleBlend(300); // log10 = 2.477
  assert.equal(handoff.isGlobeToMapHandoff, true);
  assert.ok(handoff.bandWeights['L-0.5'] > 0);

  const l25Blend = computeSeamlessScaleBlend(Math.pow(10, -0.28));
  assert.equal(l25Blend.primaryBand, 'L-2.5');
  assert.equal(l25Blend.cameraPitchDeg, 58);
  assert.equal(l25Blend.buildingElevationScale, 1);
  assert.ok(l25Blend.parentBackdropOpacity > 0.18 && l25Blend.parentBackdropOpacity < 0.35);

  // Fail-closed invalid span
  const badBlend = computeSeamlessScaleBlend(-5);
  assert.equal(badBlend.primaryBand, 'L0');
  assert.equal(badBlend.cameraPitchDeg, 0);

  // Hysteresis deadband hold across L-1.5 <-> L-2 boundary (0.25)
  const hold = resolveSeamlessZoomScale({ currentBand: 'L-1.5', viewSpanKm: Math.pow(10, 0.15) });
  assert.equal(hold.changed, false);
  assert.equal(hold.reason, 'hysteresis-deadband-hold');
  const cross = resolveSeamlessZoomScale({ currentBand: 'L-1.5', viewSpanKm: Math.pow(10, -0.05) });
  assert.equal(cross.changed, true);
  assert.equal(cross.nextBand, 'L-2');
  assert.equal(cross.direction, 'in');

  // Fail-closed invalid inputs
  for (const bad of [0, -1, NaN, Infinity]) {
    const r = resolveSeamlessZoomScale({ currentBand: 'L-2', viewSpanKm: bad });
    assert.equal(r.changed, false);
    assert.equal(r.reason, 'invalid-span-fail-closed');
  }
});

test('strict scale-gated seamless loader: L0..L4 = 0 fetches, L0.5/L-0.5 isolated, 2-pin SHA-256 & privacy gates', async () => {
  clearDynamicMobilityLoaderCache();
  assert.equal(
    resolveSameOriginSeamlessManifestUrl('L-1.5', ''),
    '/ontology/v1/sub-earth/tiles-manifest?scale=L-1.5',
  );
  assert.equal(
    resolveSameOriginDynamicSnapshotUrl('live', ''),
    '/ontology/v1/sub-earth/dynamic-snapshot',
  );
  assert.throws(() => resolveSameOriginDynamicSnapshotUrl('live', 'https://www.jma.go.jp'));
  assert.throws(() => resolveSameOriginSeamlessManifestUrl('L-1.5', 'https://tile.openstreetmap.org'));
  assert.throws(() => resolveSameOriginSeamlessManifestUrl('L-1.5', 'http://yataverse.com'));

  const baseTiles = computeDeterministicTokyoStationTiles();
  const bridgeTiles = computeDeterministicPhase5BridgeTiles();
  const byUrl = new Map<string, { gzipBytes: Uint8Array }>();
  for (const t of baseTiles) byUrl.set(t.url, t);
  for (const t of bridgeTiles) byUrl.set(t.url, t);
  const dynBuilt = buildDynamicMobilitySnapshot(DEFAULT_OFFLINE_JMA_WEATHER);

  const seen: string[] = [];
  const spy = (async (url: string | URL) => {
    const u = String(url);
    seen.push(u);
    if (u.startsWith('/ontology/v1/sub-earth/dynamic-snapshot')) {
      const p = dynBuilt.payload;
      // Simulate real HTTP response WITHOUT nested .graph to test synthesizeDynamicGraphFromSnapshot!
      const httpBody = {
        ok: true,
        schema: p.schema,
        region: p.region,
        freshness: 'live-jma-edge',
        observedAt: p.observedAt,
        maxStaleSec: p.maxStaleSec,
        pinnedFallbackCid: SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.cid,
        kAnonymityMin: p.kAnonymityMin,
        individualTrackingForbidden: p.individualTrackingForbidden,
        containsPrivatePlatePii: p.containsPrivatePlatePii,
        externalBrowserHostsRequired: [],
        weather: p.weather,
        events: p.events,
        humanFlowMeshes: p.humanFlowMeshes,
        stationRidershipFlows: p.stationRidershipFlows,
        trafficLinks: p.trafficLinks,
        vehicles: p.vehicles,
        vehicleModels: p.vehicleModels,
        recalls: p.recalls,
        parts: p.parts,
        corporates: p.corporates,
        statutes: p.statutes,
        undergroundPassages: p.undergroundPassages,
        links: p.links,
      };
      return new Response(JSON.stringify(httpBody), { status: 200 });
    }
    const tile = byUrl.get(u);
    assert.ok(tile, 'Unexpected fetch URL: ' + u);
    return new Response(Buffer.from(tile.gzipBytes), { status: 200 });
  }) as unknown as typeof fetch;

  const io = {
    fetchImpl: spy,
    decompressGzip: async (b: Uint8Array) => new Uint8Array(zlib.gunzipSync(b)),
    sha256Hex: async (b: Uint8Array) => sha256Hex(b),
  };

  // L0, L1..L4 -> 0 fetches
  for (const band of ['L0', 'L1', 'L2', 'L3', 'L4'] as const) {
    const r = await loadSeamlessTilesForBand({ band, ...io });
    assert.equal(r.fetched, false);
    assert.equal(r.fetchedUrls.length, 0);
  }
  assert.equal(seen.length, 0);

  // L0.5 -> ONLY L0.5 orbital shell
  const l05 = await loadSeamlessTilesForBand({ band: 'L0.5', ...io });
  assert.equal(l05.fetched, true);
  assert.deepEqual(l05.verifiedTileIds, ['bridge-l05-orbital-atmosphere']);
  assert.ok(l05.tiles.l05?.orbitalShells.length === 3);

  // L-0.5 -> ONLY L-0.5 Japan bridge (zero L-4, zero L-3)
  seen.length = 0;
  const lm05 = await loadSeamlessTilesForBand({ band: 'L-0.5', ...io });
  assert.equal(lm05.fetched, true);
  assert.deepEqual(lm05.verifiedTileIds, ['bridge-l-05-japan-archipelago']);
  assert.ok(seen.every((u) => !u.includes('bafkreiex4b')));

  // L-3 -> redacted-verified, NEVER fetches L-4 semantic graph
  seen.length = 0;
  const lm3 = await loadSeamlessTilesForBand({ band: 'L-3', ...io });
  assert.equal(lm3.piiGateBadgeStatus, 'redacted-verified');
  assert.ok(lm3.verifiedTileIds.includes('tokyo-l3-street-objects'));
  assert.ok(seen.every((u) => !u.includes('bafkreiex4b')));

  // Tampered SHA-256 fails closed
  await assert.rejects(
    () => loadSeamlessTilesForBand({
      band: 'L-0.5',
      fetchImpl: spy,
      decompressGzip: async (b) => new Uint8Array(zlib.gunzipSync(b)),
      sha256Hex: async () => 'f'.repeat(64),
    }),
    /seamless-compressed-sha256-mismatch/,
  );

  // Dynamic snapshot loader synthesizes 7-hop graph directly from HTTP JSON
  const dyn = await loadDynamicMobilitySnapshot({ fetchImpl: spy });
  assert.equal(dyn.freshness, 'live-jma-edge');
  assert.deepEqual(dyn.externalBrowserHostsRequired, []);
  assert.ok(dyn.graph.nodes.length >= 70);
  const tr = traverseUnifiedSubEarthOntology(
    dyn.graph,
    'ri.ontology.yataverse.sub-earth.vehicle-toei-bus-to05',
    7,
  );
  assert.ok(tr);
  for (const dom of ['mobility-vehicle', 'vehicle-model', 'vehicle-recall', 'commodity-unspsc', 'corporate', 'legal-statute']) {
    assert.ok(tr.domainsReached.includes(dom as never), 'Missing domain ' + dom);
  }
  const synthesized = synthesizeDynamicGraphFromSnapshot({ ...dyn, graph: undefined });
  assert.equal(synthesized.nodes.length, dyn.graph.nodes.length);

  // Privacy guard rejects k < 15 on dynamic snapshot
  const badDynFetch = (async () => new Response(JSON.stringify({
    ...dyn,
    kAnonymityMin: 5,
  }), { status: 200 })) as unknown as typeof fetch;
  await assert.rejects(
    () => loadDynamicMobilitySnapshot({ fetchImpl: badDynFetch }),
    /dynamic-snapshot-privacy-violation/,
  );
});

test('9 Client Web Worker SQL tables & 2 curated 7-hop / underground-shift presets (serverSqlCalls === 0)', () => {
  assert.equal(DYNAMIC_MOBILITY_SQL_TABLES.length, 9);
  const emptyRows = materializeDynamicMobilitySqlTables({});
  for (const tbl of DYNAMIC_MOBILITY_SQL_TABLES) {
    assert.equal(emptyRows[tbl].length, 0);
  }

  const baseTiles = computeDeterministicTokyoStationTiles();
  const baseGraph = baseTiles.find((t) => t.id === 'tokyo-l4-semantic-graph')!.payload as unknown as BaseGraphPayload;
  const dynBuilt = buildDynamicMobilitySnapshot(DEFAULT_OFFLINE_JMA_WEATHER);

  const snap = openGeoDatasetSnapshot({
    semanticGraph: baseGraph,
    dynamicSnapshot: dynBuilt.payload,
  });

  // Verify every one of the 9 tables is populated
  for (const tbl of DYNAMIC_MOBILITY_SQL_TABLES) {
    const res = runClientSqlOnCatalogDatasets(
      { tables: snap.tables, basisCid: snap.basisCid },
      `SELECT * FROM ${tbl} LIMIT 5`,
    );
    assert.equal(res.telemetry.serverSqlCalls, 0);
    assert.ok(res.rowCount > 0, `Table ${tbl} must have rows`);
  }

  // Run both curated presets end-to-end
  assert.equal(DYNAMIC_MOBILITY_SQL_PRESETS.length, 2);
  const p7hop = runClientSqlOnCatalogDatasets(
    { tables: snap.tables, basisCid: snap.basisCid },
    DYNAMIC_MOBILITY_SQL_PRESETS[0]!.sql,
  );
  assert.equal(p7hop.telemetry.serverSqlCalls, 0);
  assert.ok(p7hop.rowCount >= 4, `7-hop preset expected >= 4 rows, got ${p7hop.rowCount}`);
  assert.ok(p7hop.rows.some((r) => String(r.vehicle_rid).endsWith('vehicle-toei-bus-to05') && String(r.statute_law_ids).includes('326AC0000000185')));
  assert.ok(p7hop.rows.some((r) => String(r.vehicle_rid).endsWith('vehicle-hyp-yaesu-dump') && r.epistemic_status === 'hypothesis' && r.pii_plate_redacted === true));

  const pRain = runClientSqlOnCatalogDatasets(
    { tables: snap.tables, basisCid: snap.basisCid },
    DYNAMIC_MOBILITY_SQL_PRESETS[1]!.sql,
  );
  assert.equal(pRain.telemetry.serverSqlCalls, 0);
  assert.ok(pRain.rowCount >= 4, `Rain/underground preset expected >= 4 rows, got ${pRain.rowCount}`);
  assert.ok(pRain.rows.every((r) => Number(r.k_anonymity_min) >= 15));
});

test('Compound Urban/Mobility Vertex What-if scenarios: proposalOnly, grantsAuthority=false, e-Gov LawIds & hypothesis kept', () => {
  assert.equal(parseSubEarthVertexParam('?vertex=compound-rain-event-roadwork'), 'compound-rain-event-roadwork');
  assert.equal(parseSubEarthVertexParam('?vertex=weight-recall-audit'), 'weight-recall-audit');

  const baseTiles = computeDeterministicTokyoStationTiles();
  const baseGraph = baseTiles.find((t) => t.id === 'tokyo-l4-semantic-graph')!.payload as unknown as BaseGraphPayload;
  const dynBuilt = buildDynamicMobilitySnapshot(DEFAULT_OFFLINE_JMA_WEATHER);

  const rain = evaluateSubEarthVertexWhatIf({
    scenarioId: 'compound-rain-event-roadwork',
    graph: baseGraph,
    dynamicSnapshot: dynBuilt.payload,
  });
  assert.equal(rain.proposalOnly, true);
  assert.equal(rain.grantsAuthority, false);
  assert.equal(rain.dataEqualsAuthority, false);
  assert.equal(rain.deterministic, true);
  assert.ok(rain.compoundMetrics);
  assert.ok(rain.compoundMetrics.undergroundShiftPct > 50);
  assert.equal(rain.compoundMetrics.craneWindHaltRecommended, true);
  assert.ok(rain.compoundMetrics.projectedTrafficSpeedKmH < rain.compoundMetrics.baseTrafficSpeedKmH);
  assert.ok((rain.impactedUndergroundRids ?? []).some((r) => r.endsWith('ug-yaechika')));
  const rainLaws = new Set(rain.governingStatutes.map((s) => s.lawId));
  for (const must of ['335AC0000000105', '327AC1000000180', '323AC1000000186', '336CO0000000265', '347AC0000000057']) {
    assert.ok(rainLaws.has(must), 'Missing compound rain LawId: ' + must);
  }

  const recall = evaluateSubEarthVertexWhatIf({
    scenarioId: 'weight-recall-audit',
    graph: baseGraph,
    dynamicSnapshot: dynBuilt.payload,
  });
  assert.equal(recall.proposalOnly, true);
  assert.equal(recall.grantsAuthority, false);
  assert.equal(recall.dataEqualsAuthority, false);
  assert.ok(recall.compoundMetrics?.vehicleWeightLimitExceeded);
  assert.ok((recall.affectedVehicles ?? []).some((v) => v.rid.endsWith('vehicle-hyp-yaesu-dump') && v.epistemicStatus === 'hypothesis'));
  const recallLaws = new Set(recall.governingStatutes.map((s) => s.lawId));
  assert.ok(recallLaws.has('326AC0000000185'));
  assert.ok(recallLaws.has('336CO0000000265'));
});

test('source hygiene: zero node:*, zero dangerouslySetInnerHTML, zero literal unicode escapes, zero external browser hosts', () => {
  const files = [
    'web/src/earth-map/seamless-scale-controller.mts',
    'web/src/earth-map/dynamic-mobility-loader.mts',
    'web/src/earth-map/sub-earth-vertex-whatif.mts',
    'web/src/earth-map/SubEarthTokyoScene.tsx',
    'web/src/earth-map/EarthMapView.tsx',
    'web/src/earth-map/TimelineBar.tsx',
    'web/src/sql-worker/dynamic-mobility-datasets.mts',
    'web/src/sql-worker/geo-snapshot.mts',
    'web/src/wiki/ObjectWikiApp.tsx',
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(content), rel + ' must not import node:*');
    assert.ok(!content.includes('dangerouslySetInnerHTML'), rel + ' must not use dangerouslySetInnerHTML');
    assert.ok(!/\\u[0-9a-fA-F]{4}/.test(content), rel + ' must not contain literal unicode escapes');
    assert.ok(
      !/tile\.openstreetmap\.org|basemaps\.cartocdn\.com|mapbox\.com|maps\.googleapis\.com|www\.jma\.go\.jp|laws\.e-gov\.go\.jp|gbiz\.go\.jp|unpkg\.com|cdn\.jsdelivr\.net/.test(content),
      rel + ' must not reference external map/weather/API/CDN hosts in browser code',
    );
  }
});
