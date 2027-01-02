// AWAI-5239: Living Map Phase 1 tests — per-feed freshness separation & ETag versioning,
// snapshot diff & calm ink-ripple expansion, fallback orbital visual separation,
// Tokyo Station k>=15 flow animations & privacy guards, point-click SQL delta cells
// (verified against Client Web Worker SQL with 0 server SQL calls), Phase 2/3 contracts,
// and strict browser source hygiene.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync as fflateGzipSync } from 'fflate';

import {
  REALTIME_SNAPSHOT_MANIFEST,
  buildRealtimeTelemetrySnapshot,
  filterRealtimeSnapshotByScale,
  normalizeCelestrakStations,
  normalizeNasaEonet,
  normalizeNoaaSwpc,
  normalizeUsgsEarthquakes,
  type RealtimeTelemetrySnapshot,
} from '../ontology/realtime/realtime-telemetry-ontology.mts';
import { MemoryEdgeSegmentCache } from '../worker/src/b2-range.mts';
import { handleRealtimeTelemetry } from '../worker/src/realtime-telemetry.mts';
import { handleSubEarth, clearSubEarthGraphCache } from '../worker/src/sub-earth.mts';
import { SEAMLESS_MOBILITY_MANIFEST } from '../ontology/sub-earth/seamless-mobility-manifest.mts';
import {
  DEFAULT_OFFLINE_JMA_WEATHER,
  buildDynamicMobilitySnapshot,
} from '../scripts/sub-earth-phase5-ingest.mts';
import {
  DYNAMIC_MOBILITY_SQL_TABLES,
  materializeStationRidershipFlowRows,
} from '../web/src/sql-worker/dynamic-mobility-datasets.mts';
import {
  openGeoDatasetSnapshot,
  runClientSqlOnCatalogDatasets,
} from '../web/src/sql-worker/client-sql-engine.mts';
import {
  LIVING_RIPPLE_DURATION_MS,
  TOKYO_TRAFFIC_LINK_POLYLINES,
  buildDottedTrackSegments,
  buildPointClickSqlCell,
  computeJmaWindDriftVectors,
  computeTokyoHumanFlowBreathing,
  computeTokyoRidershipCorridors,
  computeTokyoRidershipFlowParticles,
  computeTokyoTrafficFlowParticles,
  diffDynamicSnapshots,
  diffRealtimeSnapshots,
  evaluateActiveInkRipples,
  extractRealtimeFeedFreshnessRows,
  formatCompactAgeSec,
  isFeedFallback,
} from '../web/src/earth-map/living-map.mts';
import {
  assertLatentContourGuardrails,
  createEmptyLivingMapExtensionRegistry,
  type LivingLatentForecastContour,
} from '../web/src/earth-map/living-map-contracts.mts';
import type { LoadedRealtimeTelemetry } from '../web/src/earth-map/realtime-telemetry-loader.mts';
import type { DynamicSnapshotApiResponse } from '../web/src/earth-map/dynamic-mobility-loader.mts';

const NOW_ISO = '2027-01-02T11:40:00.000Z';
const NOW_MS = Date.parse(NOW_ISO);
const FALLBACK_ISO = '2026-12-28T16:02:23.882Z';

function makeMixedSnapshot(): RealtimeTelemetrySnapshot {
  const quakes = normalizeUsgsEarthquakes({
    type: 'FeatureCollection',
    features: [
      {
        id: 'us7000lm1',
        type: 'Feature',
        properties: { mag: 5.1, place: '120 km E of Sendai, Japan', time: NOW_MS - 300_000, tsunami: 0, alert: 'green' },
        geometry: { type: 'Point', coordinates: [142.3, 38.2, 40] },
      },
    ],
  });
  const eonets = normalizeNasaEonet({
    events: [
      {
        id: 'EONET_LM1',
        title: 'Test Cyclone West',
        categories: [{ id: 'severeStorms', title: 'Severe Storms' }],
        geometry: [{ date: new Date(NOW_MS - 600_000).toISOString(), type: 'Point', coordinates: [138.0, 21.0], magnitudeValue: 40, magnitudeUnit: 'kts' }],
      },
    ],
  });
  const swpc = normalizeNoaaSwpc(
    [{ time_tag: new Date(NOW_MS - 240_000).toISOString(), Kp: 2.33 }],
    [{ time_tag: new Date(NOW_MS - 180_000).toISOString(), active: true, proton_speed: 520, proton_density: 3.1 }],
    [{ time_tag: new Date(NOW_MS - 180_000).toISOString(), flux: 4.5e-7, energy: '0.1-0.8nm' }],
    NOW_ISO,
  )!;
  const stations = normalizeCelestrakStations([
    {
      OBJECT_NAME: 'ISS (ZARYA)',
      OBJECT_ID: '1998-067A',
      EPOCH: FALLBACK_ISO,
      MEAN_MOTION: 15.5,
      ECCENTRICITY: 0.0006,
      INCLINATION: 51.63,
      RA_OF_ASC_NODE: 57.5,
      ARG_OF_PERICENTER: 177.5,
      MEAN_ANOMALY: 182.5,
      NORAD_CAT_ID: 25544,
    },
  ], NOW_MS);

  return buildRealtimeTelemetrySnapshot({
    objects: [...quakes, ...eonets, swpc, ...stations],
    sources: [
      { feedId: 'usgs-earthquakes', status: 'live', objectCount: quakes.length, observedAt: NOW_ISO, note: null },
      { feedId: 'nasa-eonet', status: 'live', objectCount: eonets.length, observedAt: NOW_ISO, note: null },
      { feedId: 'noaa-swpc', status: 'live', objectCount: 1, observedAt: swpc.observedAt, note: null },
      { feedId: 'celestrak-stations', status: 'pinned-fallback', objectCount: stations.length, observedAt: FALLBACK_ISO, note: 'upstream-timeout' },
    ],
    observedAt: NOW_ISO,
    nowMs: NOW_MS,
    freshness: 'partial-live-with-ipfs-fallback',
    scale: 'all',
    pinnedFallbackCid: REALTIME_SNAPSHOT_MANIFEST.pinnedFallback.cid,
    snapshotVersion: 'rt-test000000000001',
  });
}

function toLoaded(snap: RealtimeTelemetrySnapshot, etag: string | null = 'W/"rt-test000000000001"'): LoadedRealtimeTelemetry {
  return {
    fetched: true,
    scale: 'earth',
    scaleToken: 'L0',
    url: '/ontology/v1/realtime/snapshot?scale=L0',
    snapshot: snap,
    freshness: snap.freshness,
    observedAt: snap.observedAt,
    isStale: snap.isStale,
    liveFeedCount: snap.liveFeedCount,
    fallbackFeedCount: snap.fallbackFeedCount,
    unavailableFeedCount: snap.unavailableFeedCount,
    liveObservedAt: snap.liveObservedAt,
    liveAgeSec: snap.liveAgeSec,
    fallbackObservedAt: snap.fallbackObservedAt,
    pinnedFallbackCid: snap.pinnedFallbackCid,
    snapshotVersion: snap.snapshotVersion ?? null,
    etag,
    objectCount: snap.objects.length,
    linkCount: snap.links.length,
    sources: snap.sources,
    seismicEvents: snap.objects.filter((o) => o.type === ':realtime/SeismicEvent'),
    earthEvents: snap.objects.filter((o) => o.type === ':realtime/EarthEvent'),
    spaceWeather: snap.objects.find((o) => o.type === ':realtime/SpaceWeatherObservation') ?? null,
    orbitalStations: snap.objects.filter((o) => o.type === ':realtime/OrbitalStation'),
    links: snap.links,
    skippedReason: null,
  };
}

test('per-feed freshness separation: 1 fallback feed never marks live feeds stale', () => {
  const snap = makeMixedSnapshot();
  assert.equal(snap.freshness, 'partial-live-with-ipfs-fallback');
  assert.equal(snap.liveFeedCount, 3);
  assert.equal(snap.fallbackFeedCount, 1);
  assert.equal(snap.unavailableFeedCount, 0);
  assert.equal(snap.hasLiveFeeds, true);
  assert.equal(snap.hasFallbackFeeds, true);
  assert.equal(snap.liveObservedAt, NOW_ISO);
  assert.equal(snap.fallbackObservedAt, FALLBACK_ISO);
  assert.equal(snap.isStale, false);
  assert.ok(snap.ageSec < 60);

  const byId = new Map(snap.sources.map((s) => [s.feedId, s] as const));
  assert.equal(byId.get('usgs-earthquakes')?.provenance, 'observed');
  assert.equal(byId.get('usgs-earthquakes')?.isStale, false);
  assert.equal(byId.get('celestrak-stations')?.provenance, 'pinned-fallback');
  assert.equal(byId.get('celestrak-stations')?.isStale, true);
  assert.ok((byId.get('celestrak-stations')?.ageSec ?? 0) > 86_400);

  assert.equal(isFeedFallback(snap.sources, 'celestrak-stations'), true);
  assert.equal(isFeedFallback(snap.sources, 'usgs-earthquakes'), false);

  const rows = extractRealtimeFeedFreshnessRows(snap.sources, NOW_MS);
  assert.equal(rows.length, 4);
  assert.match(rows.find((r) => r.feedId === 'celestrak-stations')!.ageLabel, /^IPFS \d+d$/);
  assert.equal(formatCompactAgeSec(45), '45s');
  assert.equal(formatCompactAgeSec(185), '3m');
  assert.equal(formatCompactAgeSec(7200), '2h');
  assert.equal(formatCompactAgeSec(null), '—');

  // Scale-filtered L2 (NOAA live only) reports 1 live / 0 fallback and not stale.
  const l2 = filterRealtimeSnapshotByScale(snap, 'L2', NOW_MS);
  assert.equal(l2.liveFeedCount, 1);
  assert.equal(l2.fallbackFeedCount, 0);
  assert.equal(l2.hasFallbackFeeds, false);
  assert.equal(l2.isStale, false);

  // All-fallback snapshot remains honestly stale.
  const allFb = buildRealtimeTelemetrySnapshot({
    objects: snap.objects.filter((o) => o.sourceFeed === 'celestrak-stations'),
    sources: [{ feedId: 'celestrak-stations', status: 'pinned-fallback', objectCount: 1, observedAt: FALLBACK_ISO, note: 'timeout' }],
    observedAt: FALLBACK_ISO,
    nowMs: NOW_MS,
    freshness: 'pinned-ipfs-fallback',
  });
  assert.equal(allFb.liveFeedCount, 0);
  assert.equal(allFb.fallbackFeedCount, 1);
  assert.equal(allFb.isStale, true);
});

test('Worker ETag & cache-hit freshness recomputation for realtime and sub-earth dynamic snapshots', async () => {
  const edgeCache = new MemoryEdgeSegmentCache();
  const sampleFetch = (async (input: string | URL) => {
    const u = String(input);
    if (u.includes('earthquake.usgs.gov')) {
      return new Response(JSON.stringify({
        type: 'FeatureCollection',
        features: [{
          id: 'us7000etag1',
          type: 'Feature',
          properties: { mag: 4.5, place: 'Test Trench', time: NOW_MS - 10_000, tsunami: 0, alert: 'green' },
          geometry: { type: 'Point', coordinates: [140.0, 35.0, 20] },
        }],
      }), { status: 200 });
    }
    if (u.includes('noaa-planetary-k-index')) {
      return new Response(JSON.stringify([{ time_tag: new Date(NOW_MS - 60_000).toISOString(), Kp: 2.0 }]), { status: 200 });
    }
    return new Response(null, { status: 503 });
  }) as unknown as typeof fetch;

  const resMiss = await handleRealtimeTelemetry(
    new Request('https://yataverse.com/ontology/v1/realtime/snapshot'),
    new URL('https://yataverse.com/ontology/v1/realtime/snapshot'),
    {
      hasStore: false,
      edgeCache,
      deps: { realtimeFetchImpl: sampleFetch, now: () => new Date(NOW_MS) },
    },
  );
  assert.equal(resMiss!.status, 200);
  const etagMiss = resMiss!.headers.get('etag');
  assert.match(etagMiss ?? '', /^W\/"rt-[0-9a-f]{16}"$/);
  const missBody = await resMiss!.json() as RealtimeTelemetrySnapshot;
  assert.equal(missBody.liveFeedCount, 2);
  assert.equal(missBody.isStale, false);
  assert.ok(missBody.snapshotVersion?.startsWith('rt-'));

  const resHit = await handleRealtimeTelemetry(
    new Request('https://yataverse.com/ontology/v1/realtime/snapshot'),
    new URL('https://yataverse.com/ontology/v1/realtime/snapshot'),
    {
      hasStore: false,
      edgeCache,
      deps: { realtimeFetchImpl: sampleFetch, now: () => new Date(NOW_MS + 90_000) },
    },
  );
  assert.equal(resHit!.headers.get('yataverse-realtime-cache'), 'hit');
  assert.equal(resHit!.headers.get('etag'), etagMiss);
  const hitBody = await resHit!.json() as RealtimeTelemetrySnapshot;
  assert.ok(hitBody.ageSec >= 90);
  assert.equal(hitBody.isStale, false);

  // Sub-Earth dynamic snapshot ETag & snapshotVersion (fail-closed pinned fallback)
  clearSubEarthGraphCache();
  const dynBuilt = buildDynamicMobilitySnapshot(DEFAULT_OFFLINE_JMA_WEATHER);
  const dsEntry = SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot;
  const gz = new Uint8Array(fflateGzipSync(new TextEncoder().encode(JSON.stringify(dynBuilt.payload)), { level: 9, mtime: 0 }));
  const dynCache = new MemoryEdgeSegmentCache();
  const dynRes = await handleSubEarth(
    new Request('https://yataverse.com/ontology/v1/sub-earth/dynamic-snapshot?mode=pinned'),
    new URL('https://yataverse.com/ontology/v1/sub-earth/dynamic-snapshot?mode=pinned'),
    {
      hasStore: true,
      edgeCache: dynCache,
      readPublicBlock: async (cid) => (cid === dsEntry.cid ? { bytes: gz } : { absent: true }),
      deps: { now: () => new Date(NOW_MS) },
    },
  );
  assert.equal(dynRes!.status, 200);
  assert.match(dynRes!.headers.get('etag') ?? '', /^W\/"dyn-[0-9a-f]{16}"$/);
  const dynBody = await dynRes!.json() as { snapshotVersion?: string; ok: boolean };
  assert.equal(dynBody.ok, true);
  assert.ok(dynBody.snapshotVersion?.startsWith('dyn-'));
});

test('snapshot diffing, ink-ripple expansion, dotted fallback tracks, and dynamic diffs', () => {
  const s1 = makeMixedSnapshot();
  const l1 = toLoaded(s1, 'W/"rt-1"');

  // Initial load produces zero false burst
  const dInit = diffRealtimeSnapshots(null, l1, NOW_MS);
  assert.equal(dInit.initialLoad, true);
  assert.equal(dInit.changed, false);
  assert.equal(dInit.ripples.length, 0);

  // Identical snapshot short-circuits
  const dSame = diffRealtimeSnapshots(l1, l1, NOW_MS + 10_000);
  assert.equal(dSame.changed, false);
  assert.equal(dSame.ripples.length, 0);

  // Added seismic + updated EONET
  const addedQuake = normalizeUsgsEarthquakes({
    type: 'FeatureCollection',
    features: [{
      id: 'us7000new1',
      type: 'Feature',
      properties: { mag: 5.8, place: 'Izu Islands', time: NOW_MS + 5_000, tsunami: 0, alert: 'green' },
      geometry: { type: 'Point', coordinates: [140.1, 33.4, 30] },
    }],
  })[0]!;
  const updatedObjects = s1.objects.map((o) =>
    o.id === 'eonet-eonet_lm1' && o.type === ':realtime/EarthEvent'
      ? { ...o, magnitudeValue: 55 }
      : o,
  );
  const s2 = buildRealtimeTelemetrySnapshot({
    objects: [...updatedObjects, addedQuake],
    sources: s1.sources,
    observedAt: new Date(NOW_MS + 5_000).toISOString(),
    nowMs: NOW_MS + 5_000,
    freshness: 'partial-live-with-ipfs-fallback',
    snapshotVersion: 'rt-2',
  });
  const l2 = toLoaded(s2, 'W/"rt-2"');
  const dDiff = diffRealtimeSnapshots(l1, l2, NOW_MS + 5_000);
  assert.equal(dDiff.changed, true);
  assert.deepEqual(dDiff.addedIds, ['usgs-us7000new1']);
  assert.deepEqual(dDiff.updatedIds, ['eonet-eonet_lm1']);
  assert.ok(dDiff.changedFeedIds.includes('usgs-earthquakes'));
  assert.ok(dDiff.changedFeedIds.includes('nasa-eonet'));
  assert.equal(dDiff.ripples.length, 2);

  // Ink ripple eases outward and fades to zero after duration
  const early = evaluateActiveInkRipples(dDiff.ripples, NOW_MS + 5_000 + 200);
  const late = evaluateActiveInkRipples(dDiff.ripples, NOW_MS + 5_000 + 2400);
  const expired = evaluateActiveInkRipples(dDiff.ripples, NOW_MS + 5_000 + LIVING_RIPPLE_DURATION_MS + 10);
  assert.ok(early.length === 2 && late.length === 2 && expired.length === 0);
  assert.ok(late[0]!.radiusPx > early[0]!.radiusPx);
  assert.ok(late[0]!.alpha < early[0]!.alpha);

  // Dotted fallback track segments
  const dotted = buildDottedTrackSegments([[10, 20, 50], [11, 21, 50], [12, 22, 50], [13, 23, 50]], 2);
  assert.equal(dotted.length, 2);
  assert.equal(dotted[0]!.length, 2);

  // Dynamic snapshot diff
  const dynBuilt = buildDynamicMobilitySnapshot(DEFAULT_OFFLINE_JMA_WEATHER);
  const dyn1 = { ...dynBuilt.payload, freshness: 'live-jma-edge' as const, snapshotVersion: 'dyn-1' } as unknown as DynamicSnapshotApiResponse;
  const dyn2 = {
    ...dyn1,
    snapshotVersion: 'dyn-2',
    weather: { ...dyn1.weather, tempC: (dyn1.weather.tempC ?? 10) + 1.5 },
  };
  assert.equal(diffDynamicSnapshots(null, dyn1, NOW_MS).initialLoad, true);
  assert.equal(diffDynamicSnapshots(dyn1, dyn1, NOW_MS).changed, false);
  const dd = diffDynamicSnapshots(dyn1, dyn2, NOW_MS);
  assert.equal(dd.changed, true);
  assert.equal(dd.updatedCount, 1);
});

test('Tokyo Station flow animations enforce k>=15 privacy gate and advance smoothly with phase', () => {
  const dynBuilt = buildDynamicMobilitySnapshot(DEFAULT_OFFLINE_JMA_WEATHER);
  const p = dynBuilt.payload;

  const t0 = computeTokyoTrafficFlowParticles(p.trafficLinks, TOKYO_TRAFFIC_LINK_POLYLINES, 0);
  const t1 = computeTokyoTrafficFlowParticles(p.trafficLinks, TOKYO_TRAFFIC_LINK_POLYLINES, 1.5);
  assert.ok(t0.length >= p.trafficLinks.length * 2);
  assert.notDeepEqual([t0[0]!.lon, t0[0]!.lat], [t1[0]!.lon, t1[0]!.lat]);

  // Privacy guard drops kAnonymityMin < 15 or individualTrackingForbidden !== true
  const leakyRidership = [
    ...p.stationRidershipFlows,
    { ...p.stationRidershipFlows[0]!, rid: 'ri.ontology.yataverse.sub-earth.ridership-jr-tokyo', kAnonymityMin: 8 },
  ];
  assert.equal(computeTokyoRidershipCorridors(leakyRidership).length, p.stationRidershipFlows.length);
  const r0 = computeTokyoRidershipFlowParticles(p.stationRidershipFlows, 0);
  const r1 = computeTokyoRidershipFlowParticles(p.stationRidershipFlows, 2.0);
  assert.ok(r0.length >= 9);
  assert.notDeepEqual([r0[0]!.lon, r0[0]!.lat], [r1[0]!.lon, r1[0]!.lat]);

  const leakyMeshes = [
    ...p.humanFlowMeshes,
    { ...p.humanFlowMeshes[0]!, rid: 'ri.bad.leaky', kAnonymityMin: 14 },
    { ...p.humanFlowMeshes[0]!, rid: 'ri.bad.track', individualTrackingForbidden: false },
  ];
  const b0 = computeTokyoHumanFlowBreathing(leakyMeshes, 0);
  const b1 = computeTokyoHumanFlowBreathing(leakyMeshes, 1.0);
  assert.equal(b0.length, p.humanFlowMeshes.length);
  assert.notEqual(b0[0]!.radiusM, b1[0]!.radiusM);

  const w0 = computeJmaWindDriftVectors(p.weather, 0);
  const w1 = computeJmaWindDriftVectors(p.weather, 1.2);
  assert.equal(w0.length, 18); // 3x3 grid * (shaft + head)
  assert.notDeepEqual(w0[0]!.path, w1[0]!.path);
});

test('point-click SQL delta cells execute cleanly in Client Web Worker SQL (0 server SQL calls)', () => {
  assert.equal(DYNAMIC_MOBILITY_SQL_TABLES.length, 9);
  const snap = makeMixedSnapshot();
  const dynBuilt = buildDynamicMobilitySnapshot(DEFAULT_OFFLINE_JMA_WEATHER);
  assert.equal(materializeStationRidershipFlowRows(dynBuilt.payload).length, dynBuilt.payload.stationRidershipFlows.length);

  const opened = openGeoDatasetSnapshot({
    realtimeSnapshot: snap,
    dynamicSnapshot: dynBuilt.payload,
  });

  const cells = [
    buildPointClickSqlCell({ kind: 'seismic', id: 'usgs-us7000lm1', title: 'M 5.1 Sendai', sources: snap.sources }),
    buildPointClickSqlCell({ kind: 'eonet', id: 'eonet-eonet_lm1', title: 'Cyclone West', sources: snap.sources }),
    buildPointClickSqlCell({ kind: 'station', id: 'iss-25544', name: 'ISS (ZARYA)', epoch: FALLBACK_ISO, sources: snap.sources }),
    buildPointClickSqlCell({ kind: 'sub-earth', rid: dynBuilt.payload.humanFlowMeshes[0]!.rid, label: '丸の内', dynamicFreshness: 'live-jma-edge' }),
    buildPointClickSqlCell({ kind: 'sub-earth', rid: dynBuilt.payload.stationRidershipFlows[0]!.rid, label: 'JR東京駅', dynamicFreshness: 'live-jma-edge' }),
    buildPointClickSqlCell({ kind: 'sub-earth', rid: dynBuilt.payload.trafficLinks[0]!.rid, label: '外堀通り北行', dynamicFreshness: 'live-jma-edge' }),
    buildPointClickSqlCell({ kind: 'sub-earth', rid: dynBuilt.payload.weather.rid, label: 'AMeDAS 44132', dynamicFreshness: 'live-jma-edge' }),
  ];

  assert.equal(cells[0]!.provenance, 'observed');
  assert.equal(cells[2]!.provenance, 'pinned-fallback');

  for (const cell of cells) {
    const res = runClientSqlOnCatalogDatasets({ tables: opened.tables, basisCid: opened.basisCid }, cell.sql);
    assert.equal(res.telemetry.serverSqlCalls, 0);
    assert.equal(res.rowCount, 1, `Expected 1 row for ${cell.tableName} query: ${cell.sql}`);
    if (cell.tableName === 'realtime_stations') {
      assert.equal(res.rows[0]!.provenance, 'pinned-fallback');
    }
    if (cell.tableName === 'realtime_events') {
      assert.equal(res.rows[0]!.provenance, 'observed');
    }
    if (cell.tableName === 'pedestrian_mesh_flows' || cell.tableName === 'station_ridership_flows') {
      assert.ok(Number(res.rows[0]!.k_anonymity_min) >= 15);
    }
  }
});

test('Phase 2/3 extensible contracts enforce proposalOnly and k>=15 guardrails fail-closed', () => {
  const reg = createEmptyLivingMapExtensionRegistry();
  assert.equal(reg.botStream, null);
  assert.equal(reg.latentForecast, null);

  const validContour: LivingLatentForecastContour = {
    rid: 'ri.ontology.yataverse.latent-entity.hypothesis.pop-jp-kanto',
    latentId: 'pop-jp-kanto',
    label: '関東圏 集計人口予測帯',
    lat: 35.68,
    lon: 139.77,
    horizonLabel: '+1y',
    baseIndex: 42,
    p10: 39,
    p50: 41.5,
    p90: 44,
    uncertaintyRadiusKm: 80,
    vectorDLon: 0.4,
    vectorDLat: 0.9,
    modelVersion: 'senzai-v5',
    kAnonymityMin: 15,
    individualRowsStored: false,
    epistemicStatus: 'hypothesis',
    observedPromotion: 'forbidden',
    proposalOnly: true,
    grantsAuthority: false,
    dataEqualsAuthority: false,
  };
  assert.deepEqual(assertLatentContourGuardrails(validContour), { ok: true });
  assert.throws(() => assertLatentContourGuardrails({ ...validContour, proposalOnly: false as never }), /proposalOnly/);
  assert.throws(() => assertLatentContourGuardrails({ ...validContour, grantsAuthority: true as never }), /grantsAuthority/);
  assert.throws(() => assertLatentContourGuardrails({ ...validContour, observedPromotion: 'allowed' as never }), /observedPromotion/);
  assert.throws(() => assertLatentContourGuardrails({ ...validContour, kAnonymityMin: 10 }), /kAnonymityMin/);
});

test('source hygiene: zero node:*, zero dangerouslySetInnerHTML, zero literal unicode escapes, zero external hosts', () => {
  const files = [
    'web/src/earth-map/living-map.mts',
    'web/src/earth-map/living-map-contracts.mts',
    'web/src/earth-map/EarthMapView.tsx',
    'web/src/earth-map/SubEarthTokyoScene.tsx',
    'web/src/earth-map/TimelineBar.tsx',
    'web/src/earth-map/realtime-telemetry-loader.mts',
    'web/src/earth-map/dynamic-mobility-loader.mts',
    'web/src/sql-worker/phase3-datasets.mts',
    'web/src/sql-worker/dynamic-mobility-datasets.mts',
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(content), rel + ' must not import node:*');
    assert.ok(!content.includes('dangerouslySetInnerHTML'), rel + ' must not use dangerouslySetInnerHTML');
    assert.ok(!/\\u[0-9a-fA-F]{4}/.test(content), rel + ' must not contain literal unicode escapes');
    assert.ok(
      !/earthquake\.usgs\.gov|eonet\.gsfc\.nasa\.gov|services\.swpc\.noaa\.gov|celestrak\.org|www\.jma\.go\.jp|tile\.openstreetmap\.org|unpkg\.com|cdn\.jsdelivr\.net/.test(content),
      rel + ' must not reference external hosts',
    );
  }
});
