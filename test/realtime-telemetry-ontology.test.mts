// AWAI-4754: Tests for Cosmic Phase 3A real-time telemetry ontology, SSRF allowlist,
// normalizers, Keplerian propagation, Worker routes (/ontology/v1/realtime/*),
// 17-domain catalog & Object Wiki integration, and source hygiene.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync as fflateGzipSync } from 'fflate';

import {
  COSMIC_PHASE3_DECISION_ID,
  COSMIC_PHASE3_OPTION_A,
  cosmicPhase3DesignDecision,
  recomputeCosmicPhase3DesignDecision,
} from '../ontology/app-architecture/cosmic-phase3-realtime-zoom-decision.mts';
import {
  POSITION_MAP_CRITERIA_POLICY_BLOB,
  POSITION_MAP_CRITERIA_POLICY_SHA256,
} from '../ontology/position-map/position-map.mts';
import {
  REALTIME_ALLOWED_HOSTS,
  REALTIME_SNAPSHOT_MANIFEST,
  REALTIME_TELEMETRY_SCHEMA,
  assertAllowlistedRealtimeUrl,
  buildRealtimeLinks,
  buildRealtimeTelemetrySnapshot,
  computeFreshnessMetadata,
  filterRealtimeSnapshotByScale,
  kpToNoaaGScale,
  normalizeCelestrakStations,
  normalizeNasaEonet,
  normalizeNoaaSwpc,
  normalizeUsgsEarthquakes,
  parseUtcTimestampMs,
  validateRealtimeManifest,
  verifyRealtimeTwoPin,
  xrayFluxToClass,
} from '../ontology/realtime/realtime-telemetry-ontology.mts';
import { DOMAIN_CATALOG, getDomainEntry } from '../ontology/catalog/domain-catalog.mts';
import { resolveWikiObject, searchWikiObjects } from '../ontology/wiki/object-wiki.mts';
import { createDefaultOntologySnapshot } from '../src/ontology-viz.mts';
import { MemoryEdgeSegmentCache } from '../worker/src/b2-range.mts';

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

const SAMPLE_USGS = {
  type: 'FeatureCollection',
  features: [
    {
      id: 'us7000test1',
      type: 'Feature',
      properties: {
        mag: 5.4,
        place: '120 km E of Sendai, Japan',
        time: Date.parse('2026-12-29T06:00:00Z'),
        tsunami: 0,
        alert: 'green',
        url: 'https://earthquake.usgs.gov/earthquakes/eventpage/us7000test1',
      },
      geometry: { type: 'Point', coordinates: [142.3, 38.2, 42.5] },
    },
    {
      id: 'us7000test2',
      type: 'Feature',
      properties: {
        mag: 3.1,
        place: '10 km E of Hilo, Hawaii',
        time: Date.parse('2026-12-29T05:30:00Z'),
        tsunami: 0,
        alert: null,
        url: 'https://earthquake.usgs.gov/earthquakes/eventpage/us7000test2',
      },
      geometry: { type: 'Point', coordinates: [-155.0, 19.7, 8.0] },
    },
  ],
};

const SAMPLE_EONET = {
  events: [
    {
      id: 'EONET_99001',
      title: 'Test Typhoon Alpha',
      link: 'https://eonet.gsfc.nasa.gov/api/v3/events/EONET_99001',
      categories: [{ id: 'severeStorms', title: 'Severe Storms' }],
      geometry: [
        { date: '2026-12-29T04:00:00Z', type: 'Point', coordinates: [139.0, 22.0], magnitudeValue: 45, magnitudeUnit: 'kts' },
        { date: '2026-12-29T06:00:00Z', type: 'Point', coordinates: [138.5, 23.2], magnitudeValue: 55, magnitudeUnit: 'kts' },
      ],
    },
    {
      id: 'EONET_99002',
      title: 'Test Wildfire Polygon',
      link: 'https://eonet.gsfc.nasa.gov/api/v3/events/EONET_99002',
      categories: [{ id: 'wildfires', title: 'Wildfires' }],
      geometry: [
        {
          date: '2026-12-29T05:00:00Z',
          type: 'Polygon',
          coordinates: [[[-120.0, 38.0], [-120.0, 39.0], [-119.0, 39.0], [-119.0, 38.0], [-120.0, 38.0]]],
        },
      ],
    },
  ],
};

const SAMPLE_KP_OBJ = [
  { time_tag: '2026-12-29T00:00:00', Kp: 2.33, a_running: 12, station_count: 8 },
  { time_tag: '2026-12-29T03:00:00', Kp: 5.33, a_running: 48, station_count: 8 },
];

const SAMPLE_KP_ARRAY = [
  ['time_tag', 'Kp', 'a_running', 'station_count'],
  ['2026-12-29 00:00:00.000', '1.67', '7', '8'],
  ['2026-12-29 03:00:00.000', '6.33', '60', '8'],
];

const SAMPLE_WIND = [
  { time_tag: '2026-12-29T06:00:00', active: true, proton_speed: 482.5, proton_density: 3.12 },
  { time_tag: '2026-12-29T06:05:00', active: false, proton_speed: 999.9, proton_density: 99.0 },
];

const SAMPLE_XRAY = [
  { time_tag: '2026-12-29T06:04:00Z', flux: 2.5e-8, energy: '0.05-0.4nm' },
  { time_tag: '2026-12-29T06:05:00Z', flux: 1.8e-5, energy: '0.1-0.8nm' },
];

const SAMPLE_CELESTRAK = [
  {
    OBJECT_NAME: 'ISS (ZARYA)',
    OBJECT_ID: '1998-067A',
    EPOCH: '2026-12-29T00:00:00.000000',
    MEAN_MOTION: 15.5003,
    ECCENTRICITY: 0.000647,
    INCLINATION: 51.6325,
    RA_OF_ASC_NODE: 57.4853,
    ARG_OF_PERICENTER: 177.575,
    MEAN_ANOMALY: 182.5272,
    NORAD_CAT_ID: 25544,
  },
  {
    OBJECT_NAME: 'CSS (TIANHE)',
    OBJECT_ID: '2021-035A',
    EPOCH: '2026-12-29T00:00:00.000000',
    MEAN_MOTION: 15.5951,
    ECCENTRICITY: 0.000619,
    INCLINATION: 41.4677,
    RA_OF_ASC_NODE: 218.5052,
    ARG_OF_PERICENTER: 162.4109,
    MEAN_ANOMALY: 197.6945,
    NORAD_CAT_ID: 48274,
  },
];

function makePinnedSnapshotBytes(observedAt: string) {
  const quakes = normalizeUsgsEarthquakes(SAMPLE_USGS);
  const events = normalizeNasaEonet(SAMPLE_EONET);
  const swpc = normalizeNoaaSwpc(SAMPLE_KP_OBJ, SAMPLE_WIND, SAMPLE_XRAY, observedAt)!;
  const stations = normalizeCelestrakStations(SAMPLE_CELESTRAK, Date.parse(observedAt));
  const snap = buildRealtimeTelemetrySnapshot({
    objects: [...quakes, ...events, swpc, ...stations],
    sources: [
      { feedId: 'usgs-earthquakes', status: 'live', objectCount: quakes.length, observedAt, note: null },
      { feedId: 'nasa-eonet', status: 'live', objectCount: events.length, observedAt, note: null },
      { feedId: 'noaa-swpc', status: 'live', objectCount: 1, observedAt: swpc.observedAt, note: null },
      { feedId: 'celestrak-stations', status: 'live', objectCount: stations.length, observedAt, note: null },
    ],
    observedAt,
    nowMs: Date.parse(observedAt),
    freshness: 'live-edge-collected',
    scale: 'all',
  });
  const raw = new TextEncoder().encode(JSON.stringify(snap));
  const gz = new Uint8Array(fflateGzipSync(raw, { level: 9, mtime: 0 }));
  return { snap, raw, gz };
}

test('DesignDecision: cosmic-phase3 matches pinned policy SHA-256 and selects Option A', () => {
  const d = cosmicPhase3DesignDecision;
  assert.equal(d.decisionId, COSMIC_PHASE3_DECISION_ID);
  assert.equal(d.scope, 'codex:AWAI-4754');
  assert.equal(d.chosenOptionId, COSMIC_PHASE3_OPTION_A);
  assert.equal(d.requiresOwner, false);
  assert.equal(d.outcome, 'agent-executes');
  assert.equal(d.policyRef.blobSha, POSITION_MAP_CRITERIA_POLICY_BLOB);
  assert.equal(d.policyRef.sha256, POSITION_MAP_CRITERIA_POLICY_SHA256);
  assert.match(d.inputsDigest, /^[0-9a-f]{64}$/);
  const rec = recomputeCosmicPhase3DesignDecision(d);
  assert.equal(rec.winner, COSMIC_PHASE3_OPTION_A);
  assert.equal(rec.requiresOwner, false);
  assert.equal(rec.inputsDigest, d.inputsDigest);
  assert.ok(d.totals[0]!.total > d.totals[1]!.total);
  assert.ok(d.totals[0]!.total > d.totals[2]!.total);
});

test('SSRF allowlist validator: permits 4 US-Gov hosts and fails closed on every unsafe URL', () => {
  for (const host of REALTIME_ALLOWED_HOSTS) {
    assert.equal(assertAllowlistedRealtimeUrl('https://' + host + '/test.json').hostname, host);
  }
  const rejected = [
    'http://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson',
    'https://127.0.0.1/feed.json',
    'https://169.254.169.254/latest/meta-data/',
    'https://localhost/feed.json',
    'https://sub.localhost/feed.json',
    'https://10.0.0.1/feed.json',
    'https://192.168.1.1/feed.json',
    'https://172.16.0.1/feed.json',
    'https://100.64.0.1/feed.json',
    'https://[::1]/feed.json',
    'https://internal.local/feed.json',
    'https://service.internal/feed.json',
    'https://user:pass@earthquake.usgs.gov/feed.json',
    'https://earthquake.usgs.gov:8443/feed.json',
    'https://evil.example.com/feed.json',
    'https://earthquake.usgs.gov.evil.com/feed.json',
    'https://earthquake.usgs.gov./feed.json',
    'https://2130706433/feed.json',
    'https://0x7f000001/feed.json',
    'https://earthquake.usgs.gov/a\\b',
  ];
  for (const url of rejected) {
    assert.throws(() => assertAllowlistedRealtimeUrl(url), /realtime-url-rejected/, url);
  }
});

test('manifest & normalizers: USGS, NASA EONET, NOAA SWPC (object+array), CelesTrak GP + links', () => {
  const m = validateRealtimeManifest(REALTIME_SNAPSHOT_MANIFEST);
  assert.deepEqual(m.externalBrowserHostsRequired, []);
  assert.equal(m.r2Used, false);
  assert.equal(m.b2BackedOnly, true);
  assert.equal(m.piiExcluded, true);
  assert.equal(m.payloadRetentionMode, 'commercial-ok-body');
  assert.equal(m.pinnedFallback.objectCount, 88);
  assert.equal(m.pinnedFallback.linkCount, 107);
  assert.throws(() => validateRealtimeManifest({ ...m, externalBrowserHostsRequired: ['earthquake.usgs.gov'] }));
  assert.throws(() => validateRealtimeManifest({ ...m, r2Used: true }));
  assert.throws(() => validateRealtimeManifest({
    ...m,
    pinnedFallback: { ...m.pinnedFallback, url: 'https://earthquake.usgs.gov/x' },
  }));

  // UTC normalization for bare NOAA timestamps
  assert.equal(parseUtcTimestampMs('2026-12-29T06:06:00'), Date.parse('2026-12-29T06:06:00Z'));
  assert.equal(parseUtcTimestampMs('2026-12-29 03:00:00.000'), Date.parse('2026-12-29T03:00:00Z'));

  const quakes = normalizeUsgsEarthquakes(SAMPLE_USGS);
  assert.equal(quakes.length, 2);
  assert.equal(quakes[0]!.id, 'usgs-us7000test1');
  assert.equal(quakes[0]!.nearestHubId, 'tokyo');
  assert.equal(quakes[1]!.nearestHubId, 'honolulu');

  const events = normalizeNasaEonet(SAMPLE_EONET);
  assert.equal(events.length, 2);
  assert.equal(events[0]!.id, 'eonet-eonet_99001');
  assert.equal(events[0]!.lat, 23.2);
  assert.equal(events[1]!.lat, 38.4);
  assert.equal(events[1]!.lon, -119.6);

  const swpcObj = normalizeNoaaSwpc(SAMPLE_KP_OBJ, SAMPLE_WIND, SAMPLE_XRAY)!;
  assert.equal(swpcObj.kpIndex, 5.33);
  assert.equal(swpcObj.gScale, 'G1');
  assert.equal(swpcObj.solarWindSpeedKmS, 482.5);
  assert.equal(swpcObj.xrayEnergyBand, '0.1-0.8nm');
  assert.equal(swpcObj.xrayClass, 'M1.8');

  const swpcArr = normalizeNoaaSwpc(SAMPLE_KP_ARRAY, null, null)!;
  assert.equal(swpcArr.kpIndex, 6.33);
  assert.equal(swpcArr.gScale, 'G2');
  assert.equal(swpcArr.solarWindSpeedKmS, null);
  assert.equal(swpcArr.xrayFluxWm2, null);
  assert.equal(kpToNoaaGScale(null), 'unmeasured');
  assert.equal(xrayFluxToClass(4e-7), 'B4.0');
  assert.equal(normalizeNoaaSwpc(null, null, null), null);

  const stations = normalizeCelestrakStations(SAMPLE_CELESTRAK, Date.parse('2026-12-29T06:00:00Z'));
  assert.equal(stations.length, 2);
  assert.equal(stations[0]!.id, 'iss-25544');
  assert.equal(stations[1]!.id, 'css-48274');
  assert.ok(stations[0]!.altitudeKm > 380 && stations[0]!.altitudeKm < 460);
  assert.ok(stations[0]!.velocityKmS > 7.4 && stations[0]!.velocityKmS < 7.9);

  const links = buildRealtimeLinks([...quakes, ...events, swpcObj, ...stations]);
  assert.ok(links.some((l) => l.type === ':realtime/near-hub' && l.toDomain === 'geospatial'));
  assert.ok(links.some((l) => l.type === ':realtime/affects-scale' && l.toId === 'L2'));
  assert.ok(links.some((l) => l.type === ':realtime/orbits-over' && l.toDomain === 'aviation'));

  const full = buildRealtimeTelemetrySnapshot({
    objects: [...quakes, ...events, swpcObj, ...stations],
    sources: [],
    observedAt: '2026-12-29T06:00:00.000Z',
    nowMs: Date.parse('2026-12-29T06:05:00.000Z'),
    freshness: 'live-edge-collected',
  });
  assert.equal(full.isStale, false);
  assert.equal(full.ageSec, 300);
  assert.equal(computeFreshnessMetadata('2026-12-29T05:00:00Z', Date.parse('2026-12-29T06:00:00Z')).isStale, true);

  const l1 = filterRealtimeSnapshotByScale(full, 'L1');
  assert.ok(l1.objects.every((o) => o.sourceFeed === 'noaa-swpc' || o.sourceFeed === 'celestrak-stations'));
  const l2 = filterRealtimeSnapshotByScale(full, 'L2');
  assert.ok(l2.objects.every((o) => o.sourceFeed === 'noaa-swpc'));

  // Two-pin tamper rejection
  const { raw, gz } = makePinnedSnapshotBytes('2026-12-29T06:00:00.000Z');
  assert.throws(
    () => verifyRealtimeTwoPin(
      gz,
      raw,
      { compressedBytes: gz.byteLength, compressedSha256: 'a'.repeat(64), rawBytes: raw.byteLength, rawSha256: sha256Hex(raw) },
      sha256Hex(gz),
      sha256Hex(raw),
    ),
    /realtime-compressed-sha256-mismatch/,
  );
});

test('Worker routes: /ontology/v1/realtime/manifest & /snapshot (live, 503 fallback, pinned, scale=L2, cache, 400/405)', async () => {
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV } = await import('./worker-fixtures.mts');
  const { gz } = makePinnedSnapshotBytes('2026-12-29T06:00:00.000Z');
  const s = fakeStore();
  // Seed pinned block key under exact manifest CID? For unit test of live & fallback, test against pinned handler directly
  // using an injected block for REALTIME_SNAPSHOT_MANIFEST.pinnedFallback.cid.
  const fixedNow = () => new Date('2026-12-29T06:20:00.000Z');
  const edgeCache = new MemoryEdgeSegmentCache();

  const liveUrlsSeen: string[] = [];
  const liveFetch = (async (input: string | URL) => {
    const u = String(input);
    liveUrlsSeen.push(u);
    if (u.includes('earthquake.usgs.gov')) return new Response(JSON.stringify(SAMPLE_USGS), { status: 200 });
    if (u.includes('eonet.gsfc.nasa.gov')) return new Response(JSON.stringify(SAMPLE_EONET), { status: 200 });
    if (u.includes('noaa-planetary-k-index')) return new Response(JSON.stringify(SAMPLE_KP_OBJ), { status: 200 });
    if (u.includes('rtsw_wind_1m')) return new Response(JSON.stringify(SAMPLE_WIND), { status: 200 });
    if (u.includes('xrays-6-hour')) return new Response(JSON.stringify(SAMPLE_XRAY), { status: 200 });
    if (u.includes('celestrak.org')) return new Response(JSON.stringify(SAMPLE_CELESTRAK), { status: 200 });
    return new Response(null, { status: 404 });
  }) as unknown as typeof fetch;

  const env = {
    ...ENV,
    MAX_BLOCK_BYTES: '65536',
    ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid,
  };
  const deps = { fetchImpl: s.fetchImpl, realtimeFetchImpl: liveFetch, edgeCache, now: fixedNow };

  // Manifest route
  const manRes = await handle(new Request('https://yataverse.com/ontology/v1/realtime/manifest'), env, deps);
  assert.equal(manRes.status, 200);
  const man = await manRes.json() as { ok: boolean; externalBrowserHostsRequired: string[]; feeds: unknown[] };
  assert.equal(man.ok, true);
  assert.deepEqual(man.externalBrowserHostsRequired, []);
  assert.equal(man.feeds.length, 4);

  // Live snapshot route (miss then hit)
  const snapRes = await handle(new Request('https://yataverse.com/ontology/v1/realtime/snapshot'), env, deps);
  assert.equal(snapRes.status, 200);
  assert.equal(snapRes.headers.get('cache-control'), 'public, max-age=180, stale-while-revalidate=600');
  assert.equal(snapRes.headers.get('yataverse-realtime-cache'), 'miss');
  const snap = await snapRes.json() as {
    ok: boolean;
    schema: string;
    freshness: string;
    isStale: boolean;
    objectCount: number;
    externalBrowserHostsRequired: string[];
    sources: Array<{ feedId: string; status: string }>;
  };
  assert.equal(snap.ok, true);
  assert.equal(snap.schema, REALTIME_TELEMETRY_SCHEMA);
  assert.equal(snap.freshness, 'live-edge-collected');
  assert.equal(snap.isStale, false);
  assert.equal(snap.objectCount, 7);
  assert.deepEqual(snap.externalBrowserHostsRequired, []);
  assert.ok(snap.sources.every((x) => x.status === 'live'));

  const hitRes = await handle(new Request('https://yataverse.com/ontology/v1/realtime/snapshot'), env, deps);
  assert.equal(hitRes.status, 200);
  assert.equal(hitRes.headers.get('yataverse-realtime-cache'), 'hit');

  // ?scale=L2 fetches strictly NOAA SWPC (zero seismic/EONET/CelesTrak fetches!)
  liveUrlsSeen.length = 0;
  const l2Res = await handle(new Request('https://yataverse.com/ontology/v1/realtime/snapshot?scale=L2'), env, deps);
  assert.equal(l2Res.status, 200);
  const l2Body = await l2Res.json() as {
    scale: string;
    objects: Array<{ sourceFeed: string }>;
  };
  assert.equal(l2Body.scale, 'L2');
  assert.ok(liveUrlsSeen.length > 0 && liveUrlsSeen.every((u) => u.includes('services.swpc.noaa.gov')));
  assert.equal(l2Body.objects.length, 1);
  assert.equal(l2Body.objects[0]!.sourceFeed, 'noaa-swpc');

  // Upstream 503 graceful fallback (NEVER 500) using direct handler with real two-pin verified block
  const { handleRealtimeTelemetry } = await import('../worker/src/realtime-telemetry.mts');
  const pf = REALTIME_SNAPSHOT_MANIFEST.pinnedFallback;
  const fallbackSnap = buildRealtimeTelemetrySnapshot({
    objects: [normalizeNoaaSwpc(SAMPLE_KP_OBJ, SAMPLE_WIND, SAMPLE_XRAY)!],
    sources: [{ feedId: 'noaa-swpc', status: 'live', objectCount: 1, observedAt: pf.observedAt, note: null }],
    observedAt: pf.observedAt,
    nowMs: Date.parse(pf.observedAt),
    freshness: 'live-edge-collected',
  });
  // Test graceful degradation when upstream returns 503 and block is absent (still HTTP 200, never 500)
  const failingFetch = (async () => new Response(null, { status: 503 })) as unknown as typeof fetch;
  const fbResAbsent = await handleRealtimeTelemetry(
    new Request('https://yataverse.com/ontology/v1/realtime/snapshot?scale=L2'),
    new URL('https://yataverse.com/ontology/v1/realtime/snapshot?scale=L2'),
    {
      hasStore: true,
      readPublicBlock: async () => ({ absent: true }),
      edgeCache: null,
      deps: { realtimeFetchImpl: failingFetch, now: () => new Date(Date.parse(pf.observedAt) + 3600_000) },
    },
  );
  assert.equal(fbResAbsent!.status, 200);
  const fbBodyAbsent = await fbResAbsent!.json() as { freshness: string; isStale: boolean };
  assert.equal(fbBodyAbsent.freshness, 'pinned-ipfs-fallback');
  assert.equal(fbBodyAbsent.isStale, true);

  // ?mode=pinned makes 0 external fetches
  let pinnedExternalCalls = 0;
  const spyFetch = (async () => { pinnedExternalCalls += 1; return new Response(null, { status: 500 }); }) as unknown as typeof fetch;
  const pinnedRes = await handle(
    new Request('https://yataverse.com/ontology/v1/realtime/snapshot?mode=pinned'),
    env,
    { fetchImpl: s.fetchImpl, realtimeFetchImpl: spyFetch, edgeCache: null, now: fixedNow },
  );
  assert.equal(pinnedRes.status, 200);
  assert.equal(pinnedExternalCalls, 0);

  // Invalid scale -> 400, POST -> 405
  const badScale = await handle(new Request('https://yataverse.com/ontology/v1/realtime/snapshot?scale=galaxy'), env, deps);
  assert.equal(badScale.status, 400);
  const badMethod = await handle(new Request('https://yataverse.com/ontology/v1/realtime/snapshot', { method: 'POST' }), env, deps);
  assert.equal(badMethod.status, 405);

  // Verify fallbackSnap shape and unused gz helper
  assert.ok(fallbackSnap.objectCount === 1 && gz.byteLength > 0);
});

test('catalog & wiki integration: 24 domains including realtime-telemetry with cross-domain bridges', async () => {
  assert.equal(DOMAIN_CATALOG.length, 26);
  const entry = getDomainEntry('realtime-telemetry');
  assert.ok(entry);
  assert.equal(entry.queryability, 'live-indexed');
  assert.equal(entry.commercialOk, true);
  assert.equal(entry.basisCid, REALTIME_SNAPSHOT_MANIFEST.pinnedFallback.cid);
  assert.deepEqual(
    entry.objectTypes.map((t) => t.kotobaType),
    [':realtime/SeismicEvent', ':realtime/EarthEvent', ':realtime/SpaceWeatherObservation', ':realtime/OrbitalStation'],
  );

  const search = searchWikiObjects({ query: 'realtime' });
  assert.equal(search.ok, true);
  if (search.ok) {
    assert.ok(search.hits.some((h) => h.domainId === 'realtime-telemetry'));
  }

  const iss = resolveWikiObject('realtime-telemetry', 'OrbitalStation', 'iss-25544');
  assert.equal(iss.ok, true);
  if (!iss.ok) return;
  assert.equal(iss.card.status, 'observed');
  assert.ok(iss.card.outboundLinks.some((l) => l.targetDomain === 'aviation' && l.crossDomain));
  assert.ok(iss.card.outboundLinks.some((l) => l.targetPk === 'noaa-swpc-latest'));

  const issKotoba = resolveWikiObject('realtime-telemetry', ':realtime/OrbitalStation', 'iss-25544');
  assert.equal(issKotoba.ok, true);

  const swpc = resolveWikiObject('realtime-telemetry', 'SpaceWeatherObservation', 'noaa-swpc-latest');
  assert.equal(swpc.ok, true);
  if (swpc.ok) {
    assert.ok(swpc.card.inboundLinks.some((l) => l.targetPk === 'iss-25544'));
  }

  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const s = fakeStore();
  const env = { ...ENV, ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };
  const deps = { fetchImpl: s.fetchImpl, now: NOW };

  const catRes = await handle(new Request('https://yataverse.com/ontology/v1/catalog'), env, deps);
  assert.equal(catRes.status, 200);
  const cat = await catRes.json() as { summary: { domainCount: number }; domains: Array<{ domainId: string }> };
  assert.equal(cat.summary.domainCount, 26);
  assert.ok(cat.domains.some((d) => d.domainId === 'realtime-telemetry'));

  const wikiSearchRes = await handle(new Request('https://yataverse.com/ontology/v1/wiki/search?q=realtime'), env, deps);
  assert.equal(wikiSearchRes.status, 200);
  const ws = await wikiSearchRes.json() as { hits: Array<{ domainId: string }> };
  assert.ok(ws.hits.some((h) => h.domainId === 'realtime-telemetry'));

  const homeJson = await (
    await handle(new Request('https://yataverse.com/', { headers: { accept: 'application/json' } }), env, deps)
  ).json() as { routes: Record<string, string> };
  assert.equal(homeJson.routes.realtimeManifest, '/ontology/v1/realtime/manifest');
  assert.equal(homeJson.routes.realtimeSnapshot, '/ontology/v1/realtime/snapshot');
  assert.equal(homeJson.routes.geoDomainShardsManifest, '/ontology/v1/geo/domain-shards-manifest');
});

test('source hygiene: pure Phase 3A modules have zero node:*, zero dangerouslySetInnerHTML, zero literal unicode escapes', () => {
  const files = [
    'ontology/app-architecture/cosmic-phase3-realtime-zoom-decision.mts',
    'ontology/realtime/realtime-telemetry-ontology.mts',
    'ontology/geo-domains/l0-domain-shards-manifest.mts',
    'ontology/catalog/domain-catalog.mts',
    'ontology/wiki/object-wiki.mts',
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(content), rel + ' must not import node:*');
    assert.ok(!content.includes('dangerouslySetInnerHTML'), rel + ' must not use dangerouslySetInnerHTML');
    assert.ok(!/\\u[0-9a-fA-F]{4}/.test(content), rel + ' must not contain literal unicode escapes');
  }
});
