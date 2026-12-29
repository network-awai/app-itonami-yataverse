// AWAI-4755: Phase 3B tests — continuous zoom hysteresis, scale-gated lazy loaders
// (realtime telemetry + L0 domain shards with 2-pin SHA-256 verification), Client SQL
// tables (0 server SQL calls), Cosmic/Realtime Vertex What-if evaluator, and source hygiene.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import {
  DEFAULT_CONTINUOUS_SCALE_THRESHOLDS,
  DEFAULT_HYSTERESIS_LOG10,
  computeEntryGlobeZoom,
  computeEntryOrbitZoomOffset,
  estimateViewSpanKmFromGlobeZoom,
  estimateViewSpanKmFromOrbitZoom,
  parseAutoZoomParam,
  resolveContinuousZoomScale,
} from '../web/src/earth-map/continuous-scale-zoom.mts';
import {
  clearRealtimeTelemetryLoaderCache,
  computeOrbitalGroundTrack,
  loadRealtimeTelemetryForScale,
  pickClearRealtimeLabelPlacement,
  resolveSameOriginRealtimeSnapshotUrl,
  truncateLabelWordBoundary,
} from '../web/src/earth-map/realtime-telemetry-loader.mts';
import {
  clearL0DomainShardsLoaderCache,
  loadL0DomainShards,
  parseDomainFilterParam,
} from '../web/src/earth-map/l0-domain-shards-loader.mts';
import {
  buildDashedGreatCircleSegments,
  evaluateCosmicVertexWhatIf,
  parseVertexScenarioParam,
} from '../web/src/earth-map/cosmic-vertex-whatif.mts';
import {
  buildRealtimeTelemetrySnapshot,
  normalizeCelestrakStations,
  normalizeNasaEonet,
  normalizeNoaaSwpc,
  normalizeUsgsEarthquakes,
} from '../ontology/realtime/realtime-telemetry-ontology.mts';
import { L0_DOMAIN_SHARDS_MANIFEST } from '../ontology/geo-domains/l0-domain-shards-manifest.mts';
import { computeDeterministicL0DomainShards } from '../scripts/l0-domain-shards-ingest.mts';
import { openGeoDatasetSnapshot, runClientSqlOnCatalogDatasets } from '../web/src/sql-worker/client-sql-engine.mts';
import { parseTemporalLayerParam } from '../web/src/sql-worker/temporal-datasets.mts';

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function makeSampleRealtimeSnapshot(scale: 'L0' | 'L1' | 'L2') {
  const nowIso = '2026-12-29T06:20:00.000Z';
  const quakes = normalizeUsgsEarthquakes({
    type: 'FeatureCollection',
    features: [
      {
        id: 'us7000p3b1',
        type: 'Feature',
        properties: { mag: 5.8, place: '150 km E of Sendai, Japan', time: Date.parse('2026-12-29T06:00:00Z'), tsunami: 0, alert: 'green' },
        geometry: { type: 'Point', coordinates: [142.6, 38.2, 35.0] },
      },
      {
        id: 'us7000p3b2',
        type: 'Feature',
        properties: { mag: 3.9, place: '20 km S of Tokyo, Japan', time: Date.parse('2026-12-29T05:50:00Z'), tsunami: 0, alert: null },
        geometry: { type: 'Point', coordinates: [139.8, 35.5, 22.0] },
      },
    ],
  });
  const eonets = normalizeNasaEonet({
    events: [
      {
        id: 'EONET_P3B_1',
        title: 'Test Pacific Cyclone',
        categories: [{ id: 'severeStorms', title: 'Severe Storms' }],
        geometry: [{ date: '2026-12-29T05:00:00Z', type: 'Point', coordinates: [145.0, 21.0], magnitudeValue: 55, magnitudeUnit: 'kts' }],
      },
    ],
  });
  const swpc = normalizeNoaaSwpc(
    [{ time_tag: '2026-12-29T06:00:00Z', Kp: 4.33 }],
    [{ time_tag: '2026-12-29T06:05:00Z', active: true, proton_speed: 512.4, proton_density: 3.2 }],
    [{ time_tag: '2026-12-29T06:05:00Z', flux: 1.5e-6, energy: '0.1-0.8nm' }],
    nowIso,
  )!;
  const stations = normalizeCelestrakStations([
    {
      OBJECT_NAME: 'ISS (ZARYA)',
      OBJECT_ID: '1998-067A',
      EPOCH: '2026-12-29T00:00:00Z',
      MEAN_MOTION: 15.5,
      ECCENTRICITY: 0.0006,
      INCLINATION: 51.63,
      RA_OF_ASC_NODE: 57.5,
      ARG_OF_PERICENTER: 177.5,
      MEAN_ANOMALY: 182.5,
      NORAD_CAT_ID: 25544,
    },
    {
      OBJECT_NAME: 'CSS (TIANHE)',
      OBJECT_ID: '2021-035A',
      EPOCH: '2026-12-29T00:00:00Z',
      MEAN_MOTION: 15.59,
      ECCENTRICITY: 0.0006,
      INCLINATION: 41.47,
      RA_OF_ASC_NODE: 218.5,
      ARG_OF_PERICENTER: 162.4,
      MEAN_ANOMALY: 197.7,
      NORAD_CAT_ID: 48274,
    },
  ], Date.parse(nowIso));

  const objects = scale === 'L2'
    ? [swpc]
    : scale === 'L1'
      ? [swpc, ...stations]
      : [...quakes, ...eonets, swpc, ...stations];

  return buildRealtimeTelemetrySnapshot({
    objects,
    sources: [
      ...(scale === 'L0'
        ? [
            { feedId: 'usgs-earthquakes' as const, status: 'live' as const, objectCount: quakes.length, observedAt: nowIso, note: null },
            { feedId: 'nasa-eonet' as const, status: 'live' as const, objectCount: eonets.length, observedAt: nowIso, note: null },
          ]
        : []),
      { feedId: 'noaa-swpc' as const, status: 'live' as const, objectCount: 1, observedAt: swpc.observedAt, note: null },
      ...(scale !== 'L2'
        ? [{ feedId: 'celestrak-stations' as const, status: 'live' as const, objectCount: stations.length, observedAt: nowIso, note: null }]
        : []),
    ],
    observedAt: nowIso,
    nowMs: Date.parse(nowIso),
    freshness: 'live-edge-collected',
    scale,
  });
}

test('continuous zoom: hysteresis deadband hold, outward/inward transitions, multi-scale jump & fail-closed invalid span', () => {
  assert.equal(DEFAULT_HYSTERESIS_LOG10, 0.18);
  assert.equal(DEFAULT_CONTINUOUS_SCALE_THRESHOLDS.length, 5);
  assert.equal(parseAutoZoomParam(''), true);
  assert.equal(parseAutoZoomParam('?autoZoom=1'), true);
  assert.equal(parseAutoZoomParam('?autoZoom=0'), false);
  assert.equal(parseAutoZoomParam('?autoZoom=false'), false);
  assert.equal(parseAutoZoomParam('?autoZoom=off'), false);
  assert.equal(parseAutoZoomParam('', '#/ontology/map?autoZoom=0'), false);

  // Within L0 range
  const holdInside = resolveContinuousZoomScale({ currentScale: 'earth', viewSpanKm: 12_000 });
  assert.equal(holdInside.changed, false);
  assert.equal(holdInside.nextScale, 'earth');
  assert.equal(holdInside.reason, 'within-scale-range');

  // Inside L0->L1 hysteresis deadband (10^4.6 = 39,810 km; 10^(4.6+0.18) = 60,255 km)
  const holdBand = resolveContinuousZoomScale({ currentScale: 'earth', viewSpanKm: 45_000 });
  assert.equal(holdBand.changed, false);
  assert.equal(holdBand.nextScale, 'earth');
  assert.equal(holdBand.reason, 'hysteresis-deadband-hold');

  // Past L0->L1 outward deadband
  const toL1 = resolveContinuousZoomScale({ currentScale: 'earth', viewSpanKm: 75_000 });
  assert.equal(toL1.changed, true);
  assert.equal(toL1.nextScale, 'earth-moon');
  assert.equal(toL1.direction, 'out');
  assert.equal(toL1.crossedBoundaryLog10, 4.6);

  // On L1, 45,000 km is within L1 range (no oscillation back to L0), and 35,000 km (log10=4.54) is inside L1's lower hysteresis deadband [4.42, 4.6] -> HOLD!
  const l1Inside = resolveContinuousZoomScale({ currentScale: 'earth-moon', viewSpanKm: 45_000 });
  assert.equal(l1Inside.changed, false);
  assert.equal(l1Inside.nextScale, 'earth-moon');
  assert.equal(l1Inside.reason, 'within-scale-range');
  const l1Hold = resolveContinuousZoomScale({ currentScale: 'earth-moon', viewSpanKm: 35_000 });
  assert.equal(l1Hold.changed, false);
  assert.equal(l1Hold.nextScale, 'earth-moon');
  assert.equal(l1Hold.reason, 'hysteresis-deadband-hold');

  // Inward back to L0
  const backToL0 = resolveContinuousZoomScale({ currentScale: 'earth-moon', viewSpanKm: 20_000 });
  assert.equal(backToL0.changed, true);
  assert.equal(backToL0.nextScale, 'earth');
  assert.equal(backToL0.direction, 'in');

  // Multi-scale outward jump L0 -> L2 (1.2e7 km => log10 = 7.08 > 6.8 + 0.18 = 6.98)
  const jumpL2 = resolveContinuousZoomScale({ currentScale: 'earth', viewSpanKm: 1.2e7 });
  assert.equal(jumpL2.changed, true);
  assert.equal(jumpL2.nextScale, 'solar-system');

  // L2 -> L3 -> L4 and inward L4 -> L3
  assert.equal(resolveContinuousZoomScale({ currentScale: 'solar-system', viewSpanKm: 1e14 }).nextScale, 'milky-way');
  assert.equal(resolveContinuousZoomScale({ currentScale: 'milky-way', viewSpanKm: 1e20 }).nextScale, 'cosmos');
  assert.equal(resolveContinuousZoomScale({ currentScale: 'cosmos', viewSpanKm: 1e17 }).nextScale, 'milky-way');

  // Fail-closed invalid inputs
  for (const bad of [0, -100, NaN, Infinity, -Infinity]) {
    const r = resolveContinuousZoomScale({ currentScale: 'earth', viewSpanKm: bad });
    assert.equal(r.changed, false);
    assert.equal(r.nextScale, 'earth');
    assert.equal(r.reason, 'invalid-span-fail-closed');
    assert.equal(r.log10Km, null);
  }

  // Span mappers strictly monotonic (higher zoom => smaller span)
  assert.ok(estimateViewSpanKmFromGlobeZoom(3, 858) < estimateViewSpanKmFromGlobeZoom(1, 858));
  assert.ok(estimateViewSpanKmFromOrbitZoom('earth-moon', 1, 0) < estimateViewSpanKmFromOrbitZoom('earth-moon', -1, 0));
  assert.ok(Number.isNaN(estimateViewSpanKmFromGlobeZoom(NaN)));
  // Entry into L0 from L1 lands safely below 4.6 - 0.18 = 4.42 (no bounce)
  const entryL0Span = estimateViewSpanKmFromGlobeZoom(computeEntryGlobeZoom('in'), 858);
  assert.equal(resolveContinuousZoomScale({ currentScale: 'earth', viewSpanKm: entryL0Span }).changed, false);
  assert.ok(computeEntryOrbitZoomOffset('earth-moon', 'out') > 0);
  assert.ok(computeEntryOrbitZoomOffset('earth-moon', 'in') < 0);
});

test('scale-gated lazy realtime telemetry loader: L0 Aviation/L3/L4=0 fetches, L0 Realtime/L1/L2=same-origin only', async () => {
  clearRealtimeTelemetryLoaderCache();
  assert.equal(parseTemporalLayerParam('?scale=L0&layer=realtime'), 'realtime');
  assert.equal(parseTemporalLayerParam('?scale=L0&layer=domains'), 'domains');
  assert.equal(resolveSameOriginRealtimeSnapshotUrl('L0', ''), '/ontology/v1/realtime/snapshot?scale=L0');
  assert.equal(resolveSameOriginRealtimeSnapshotUrl('L2', 'https://yataverse.com'), 'https://yataverse.com/ontology/v1/realtime/snapshot?scale=L2');
  assert.throws(() => resolveSameOriginRealtimeSnapshotUrl('L0', 'https://evil.example.com'));
  assert.throws(() => resolveSameOriginRealtimeSnapshotUrl('L0', 'http://yataverse.com'));
  assert.throws(() => resolveSameOriginRealtimeSnapshotUrl('L0', 'https://127.0.0.1'));

  const seen: string[] = [];
  const spy = (async (url: string | URL) => {
    const u = String(url);
    seen.push(u);
    const scale = u.includes('scale=L2') ? 'L2' : u.includes('scale=L1') ? 'L1' : 'L0';
    return new Response(JSON.stringify({ ok: true, ...makeSampleRealtimeSnapshot(scale) }), { status: 200 });
  }) as unknown as typeof fetch;

  // L0 Aviation -> 0 fetches
  const l0Av = await loadRealtimeTelemetryForScale({ scale: 'earth', temporalLayer: 'aviation', fetchImpl: spy });
  assert.equal(l0Av.fetched, false);
  assert.equal(l0Av.skippedReason, 'inactive-l0-layer');
  assert.equal(seen.length, 0);

  // L3 Galaxy & L4 Cosmos -> 0 fetches
  const l3 = await loadRealtimeTelemetryForScale({ scale: 'milky-way', fetchImpl: spy });
  const l4 = await loadRealtimeTelemetryForScale({ scale: 'cosmos', fetchImpl: spy });
  assert.equal(l3.fetched, false);
  assert.equal(l3.skippedReason, 'scale-gated-l3-l4');
  assert.equal(l4.fetched, false);
  assert.equal(seen.length, 0);

  // L0 Realtime -> ONLY ?scale=L0
  const l0Rt = await loadRealtimeTelemetryForScale({ scale: 'earth', temporalLayer: 'realtime', fetchImpl: spy });
  assert.equal(l0Rt.fetched, true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0], '/ontology/v1/realtime/snapshot?scale=L0');
  assert.equal(l0Rt.seismicEvents.length, 2);
  assert.equal(l0Rt.earthEvents.length, 1);
  assert.equal(l0Rt.orbitalStations.length, 2);
  assert.ok(l0Rt.spaceWeather !== null);

  // Ground track antimeridian split
  const track = computeOrbitalGroundTrack(l0Rt.orbitalStations[0]!, Date.parse('2026-12-29T06:20:00Z'));
  assert.ok(track.length >= 1 && track[0]!.length >= 2);

  // L1 & L2 -> space-only endpoints
  seen.length = 0;
  const l1 = await loadRealtimeTelemetryForScale({ scale: 'earth-moon', fetchImpl: spy });
  assert.equal(l1.fetched, true);
  assert.deepEqual(seen, ['/ontology/v1/realtime/snapshot?scale=L1']);
  assert.equal(l1.seismicEvents.length, 0);
  assert.equal(l1.orbitalStations.length, 2);

  seen.length = 0;
  const l2 = await loadRealtimeTelemetryForScale({ scale: 'solar-system', fetchImpl: spy });
  assert.equal(l2.fetched, true);
  assert.deepEqual(seen, ['/ontology/v1/realtime/snapshot?scale=L2']);
  assert.equal(l2.seismicEvents.length, 0);
  assert.equal(l2.orbitalStations.length, 0);
  assert.ok(l2.spaceWeather !== null);
});

test('scale-gated L0 domain shards loader: 2-pin SHA-256 verified, tamper rejected, 0 fetches off domains layer', async () => {
  clearL0DomainShardsLoaderCache();
  assert.equal(parseDomainFilterParam('?scale=L0&layer=domains&domain=kinyu-kessai'), 'kinyu-kessai');
  assert.equal(parseDomainFilterParam('?domain=chikyu-kukan'), 'chikyu-kukan');
  assert.equal(parseDomainFilterParam('?domain=hojin-chishiki'), 'hojin-chishiki');
  assert.equal(parseDomainFilterParam('?domain=kokusai-cyber-sousa'), 'kokusai-cyber-sousa');
  assert.equal(parseDomainFilterParam('?domain=cyber-mla'), 'kokusai-cyber-sousa');
  assert.equal(parseDomainFilterParam('?domain=keishicho-sosa-twin'), 'keishicho-sosa-twin');
  assert.equal(parseDomainFilterParam('?domain=keishicho'), 'keishicho-sosa-twin');
  assert.equal(parseDomainFilterParam(''), 'all');

  const built = computeDeterministicL0DomainShards();
  const byUrl = new Map(built.map((s) => [s.url, s] as const));
  const seen: string[] = [];

  const spy = (async (url: string | URL) => {
    const u = String(url);
    seen.push(u);
    if (u === '/ontology/v1/geo/domain-shards-manifest') {
      return new Response(JSON.stringify({ ok: true, ...L0_DOMAIN_SHARDS_MANIFEST }), { status: 200 });
    }
    const shard = byUrl.get(u);
    assert.ok(shard, 'Unexpected shard URL: ' + u);
    return new Response(Buffer.from(shard.gzipBytes), { status: 200 });
  }) as unknown as typeof fetch;

  // Off domains layer -> 0 fetches
  const skipped = await loadL0DomainShards({ scale: 'earth', temporalLayer: 'aviation', fetchImpl: spy });
  assert.equal(skipped.fetched, false);
  assert.equal(seen.length, 0);
  const skippedL3 = await loadL0DomainShards({ scale: 'milky-way', temporalLayer: 'domains', fetchImpl: spy });
  assert.equal(skippedL3.fetched, false);
  assert.equal(seen.length, 0);

  // On L0 Domains -> manifest + all 5 /ipfs shards with 2-pin SHA-256
  const loaded = await loadL0DomainShards({
    scale: 'earth',
    temporalLayer: 'domains',
    domainFilter: 'all',
    fetchImpl: spy,
    decompressGzip: async (b) => new Uint8Array(zlib.gunzipSync(b)),
    sha256Hex: async (b) => sha256Hex(b),
  });
  assert.equal(loaded.fetched, true);
  assert.equal(loaded.allTwoPinVerified, true);
  assert.equal(loaded.verifiedShardIds.length, 5);
  assert.equal(loaded.entityCount, 199);
  assert.equal(loaded.linkCount, 158);
  assert.equal(seen.length, 6);

  // Tampered SHA-256 fails closed
  await assert.rejects(
    () => loadL0DomainShards({
      scale: 'earth',
      temporalLayer: 'domains',
      domainFilter: 'chikyu-kukan',
      fetchImpl: spy,
      decompressGzip: async (b) => new Uint8Array(zlib.gunzipSync(b)),
      sha256Hex: async () => 'f'.repeat(64),
    }),
    /l0-shard-compressed-sha256-mismatch/,
  );

  // Client Web Worker SQL across ALL 6 Phase 3 tables (0 server SQL calls)
  const snap = makeSampleRealtimeSnapshot('L0');
  const opened = openGeoDatasetSnapshot({
    realtimeSnapshot: snap,
    domainEntities: loaded.entities,
    domainLinks: loaded.links,
  });
  const sqlChecks: ReadonlyArray<readonly [string, number]> = [
    ["SELECT id, magnitude FROM realtime_events WHERE event_kind = 'seismic' ORDER BY magnitude DESC", 2],
    ["SELECT id, category FROM realtime_events WHERE event_kind = 'earth'", 1],
    ['SELECT id, norad_cat_id, altitude_km FROM realtime_stations ORDER BY norad_cat_id ASC', 2],
    ['SELECT id, kp_index, g_scale FROM realtime_space_weather', 1],
    ['SELECT id, link_type FROM realtime_links', 5],
    ['SELECT id, domain_key, coordinate_precision FROM domain_shard_entities', 199],
    ['SELECT id, domain_key, distance_km FROM domain_shard_links ORDER BY distance_km DESC', 158],
  ];
  for (const [sql, minRows] of sqlChecks) {
    const res = runClientSqlOnCatalogDatasets({ tables: opened.tables, basisCid: opened.basisCid }, sql);
    assert.equal(res.telemetry.serverSqlCalls, 0);
    assert.ok(res.rowCount >= minRows, `Expected >= ${minRows} for ${sql}, got ${res.rowCount}`);
  }
});

test('Cosmic/Realtime Vertex What-if: deterministic proposalOnly scenarios & dashed arc builder', () => {
  assert.equal(parseVertexScenarioParam('?vertex=seismic'), 'seismic-hub-stress');
  assert.equal(parseVertexScenarioParam('?vertex=geomagnetic'), 'geomagnetic-storm-g4');
  assert.equal(parseVertexScenarioParam('?vertex=corridor'), 'corridor-reroute');
  assert.equal(parseVertexScenarioParam('?layer=realtime'), null);

  const snap = makeSampleRealtimeSnapshot('L0');
  const quakes = snap.objects.filter((o) => o.type === ':realtime/SeismicEvent');
  const stations = snap.objects.filter((o) => o.type === ':realtime/OrbitalStation');
  const swpc = snap.objects.find((o) => o.type === ':realtime/SpaceWeatherObservation') ?? null;

  const seismic = evaluateCosmicVertexWhatIf({
    scenarioId: 'seismic-hub-stress',
    seismicEvents: quakes,
    radiusKm: 1500,
  });
  assert.equal(seismic.proposalOnly, true);
  assert.equal(seismic.grantsAuthority, false);
  assert.equal(seismic.deterministic, true);
  assert.ok(seismic.metrics.primaryCount >= 1);
  assert.ok(seismic.cascadeArcs.length >= 1);

  const g4 = evaluateCosmicVertexWhatIf({
    scenarioId: 'geomagnetic-storm-g4',
    orbitalStations: stations,
    spaceWeather: swpc,
  });
  assert.equal(g4.proposalOnly, true);
  assert.equal(g4.grantsAuthority, false);
  assert.equal(g4.metrics.primaryCount, 2);
  assert.ok(g4.metrics.cascadeCount >= 2);

  const reroute = evaluateCosmicVertexWhatIf({
    scenarioId: 'corridor-reroute',
  });
  assert.equal(reroute.proposalOnly, true);
  assert.equal(reroute.grantsAuthority, false);
  assert.ok(reroute.cascadeArcs.length >= 3);

  const dashed = buildDashedGreatCircleSegments(139.78, 35.55, -73.78, 40.64, 150_000);
  assert.ok(dashed.length >= 6);
  assert.ok(dashed.every((seg) => seg.length === 2));
});

test('realtime label helpers: word-boundary truncation, obstacle & cascade-arc avoidance, cluster suppression', () => {
  assert.equal(truncateLabelWordBoundary('Short label', 18), 'Short label');
  assert.equal(truncateLabelWordBoundary('Prescribed Burn Region West', 18), 'Prescribed Burn…');
  assert.equal(truncateLabelWordBoundary('Tropical Cyclone Amber', 18), 'Tropical Cyclone…');
  assert.ok(!truncateLabelWordBoundary('Prescribed Burn R123', 18).endsWith(' R…'));

  // Avoids active cascade vector pointing NW (top + left penalized -> picks bottom or right)
  const avoidNw = pickClearRealtimeLabelPlacement({
    lon: -90.18,
    lat: 12.89,
    clearRadiusPx: 15,
    obstacles: [{ lon: -90.18, lat: 12.89 }],
    placedLabels: [],
    avoidVector: { dLon: -8.9, dLat: 6.5 },
  });
  assert.ok(avoidNw !== null);
  assert.deepEqual(avoidNw.offset, [0, 25]);
  assert.equal(avoidNw.baseline, 'top');

  // Avoids dense northern obstacles by preferring bottom
  const dodgeNorth = pickClearRealtimeLabelPlacement({
    lon: -95,
    lat: 32,
    clearRadiusPx: 8,
    obstacles: [
      { lon: -95, lat: 32 },
      { lon: -94, lat: 36 },
      { lon: -96, lat: 37 },
      { lon: -92, lat: 35 },
      { lon: -88, lat: 33 },
      { lon: -102, lat: 33 },
    ],
    placedLabels: [],
  });
  assert.ok(dodgeNorth !== null);
  assert.equal(dodgeNorth.baseline, 'top');

  // Suppresses EONET label when even the clearest direction exceeds maxClusterObstacles
  const crowded = [];
  for (let dLon = -12; dLon <= 12; dLon += 4) {
    for (let dLat = -8; dLat <= 8; dLat += 4) {
      crowded.push({ lon: dLon, lat: dLat });
    }
  }
  const suppressed = pickClearRealtimeLabelPlacement({
    lon: 0,
    lat: 0,
    clearRadiusPx: 8,
    obstacles: crowded,
    placedLabels: [],
    maxClusterObstacles: 2,
  });
  assert.equal(suppressed, null);
});

test('source hygiene: zero node:*, zero dangerouslySetInnerHTML, zero literal unicode escapes, zero external hosts in Phase 3B browser modules', () => {
  const files = [
    'web/src/earth-map/continuous-scale-zoom.mts',
    'web/src/earth-map/realtime-telemetry-loader.mts',
    'web/src/earth-map/l0-domain-shards-loader.mts',
    'web/src/earth-map/cosmic-vertex-whatif.mts',
    'web/src/sql-worker/phase3-datasets.mts',
    'web/src/earth-map/CosmicScaleScene.tsx',
    'web/src/earth-map/EarthMapView.tsx',
    'web/src/wiki/ObjectWikiApp.tsx',
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(content), rel + ' must not import node:*');
    assert.ok(!content.includes('dangerouslySetInnerHTML'), rel + ' must not use dangerouslySetInnerHTML');
    assert.ok(!/\\u[0-9a-fA-F]{4}/.test(content), rel + ' must not contain literal unicode escapes');
    assert.ok(
      !/earthquake\.usgs\.gov|eonet\.gsfc\.nasa\.gov|services\.swpc\.noaa\.gov|celestrak\.org|tile\.openstreetmap\.org|unpkg\.com|cdn\.jsdelivr\.net/.test(content),
      rel + ' must not reference external API/CDN hosts',
    );
  }
});
