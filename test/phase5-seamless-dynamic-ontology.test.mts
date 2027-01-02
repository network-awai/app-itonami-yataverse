// AWAI-5044: Phase 5A tests — 14-band seamless bridge /ipfs tiles (L0.5, L-0.5, L-1.5, L-2.5),
// live JMA weather SSRF allowlist & fallback, k>=15 human-flow privacy gate, PII-redacted vehicle
// & CV hypothesis epistemic gate, NTA corporate check digits, 9 e-Gov LawIds, unified 7-hop
// traversal, Worker APIs, catalog domain count (24), Wiki links, and source hygiene.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  PHASE5_OPTION_A,
  PHASE5_SEAMLESS_DYNAMIC_DECISION_ID,
  PHASE5_SEAMLESS_DYNAMIC_SCOPE,
  phase5SeamlessDynamicDesignDecision,
  recomputePhase5SeamlessDynamicDesignDecision,
} from '../ontology/app-architecture/phase5-seamless-dynamic-urban-decision.mts';
import {
  CENTRAL_TOKYO_WARD_BBOX,
  HUMAN_FLOW_K_ANONYMITY_MIN,
  MAX_BRIDGE_TILE_GZIP_BYTES,
  MAX_DYNAMIC_SNAPSHOT_GZIP_BYTES,
  SEAMLESS_BRIDGE_MANIFEST_SCHEMA,
  assertAllowlistedJmaUrl,
  buildJmaAmedasPointUrl,
  normalizeJmaTokyoWeather,
  selectUnifiedSubEarthTilesForFrustum,
  validateDynamicMobilityGraphNode,
  validateDynamicVehicleRecord,
  validateHumanFlowMeshCell,
  validateSeamlessMobilityManifest,
  verifySeamlessTileTwoPin,
  type HumanFlowMeshCell,
} from '../ontology/sub-earth/seamless-mobility-ontology.mts';
import {
  SEAMLESS_MOBILITY_MANIFEST,
  UNIFIED_SUB_EARTH_TILES,
} from '../ontology/sub-earth/seamless-mobility-manifest.mts';
import { isValidNtaCorporateNumber } from '../ontology/sub-earth/tokyo-station-ontology.mts';
import { computeDeterministicTokyoStationTiles } from '../scripts/sub-earth-tokyo-ingest.mts';
import {
  DEFAULT_OFFLINE_JMA_WEATHER,
  buildDynamicMobilitySnapshot,
  computeDeterministicPhase5BridgeTiles,
} from '../scripts/sub-earth-phase5-ingest.mts';
import { DOMAIN_CATALOG, domainCatalogSummary, getDomainEntry } from '../ontology/catalog/domain-catalog.mts';
import { resolveWikiObject, searchWikiObjects } from '../ontology/wiki/object-wiki.mts';
import { clearSubEarthGraphCache } from '../worker/src/sub-earth.mts';
import { createDefaultOntologySnapshot } from '../src/ontology-viz.mts';

test('Phase 5A design decision: unique winner Option A, requiresOwner false, digest parity', () => {
  assert.equal(phase5SeamlessDynamicDesignDecision.decisionId, PHASE5_SEAMLESS_DYNAMIC_DECISION_ID);
  assert.equal(phase5SeamlessDynamicDesignDecision.scope, PHASE5_SEAMLESS_DYNAMIC_SCOPE);
  assert.equal(phase5SeamlessDynamicDesignDecision.chosenOptionId, PHASE5_OPTION_A);
  assert.equal(phase5SeamlessDynamicDesignDecision.requiresOwner, false);
  assert.equal(phase5SeamlessDynamicDesignDecision.outcome, 'agent-executes');
  assert.match(phase5SeamlessDynamicDesignDecision.inputsDigest, /^[0-9a-f]{64}$/);
  assert.equal(
    new Set(phase5SeamlessDynamicDesignDecision.totals.map((t) => t.total)).size,
    phase5SeamlessDynamicDesignDecision.totals.length,
  );
  const recomputed = recomputePhase5SeamlessDynamicDesignDecision(phase5SeamlessDynamicDesignDecision);
  assert.equal(recomputed.winner, PHASE5_OPTION_A);
  assert.equal(recomputed.requiresOwner, false);
  assert.equal(recomputed.inputsDigest, phase5SeamlessDynamicDesignDecision.inputsDigest);
});

test('Phase 5A manifest validation, deterministic 4 bridge tiles (<25 KiB gz), and 2-pin tamper rejection', () => {
  const m = validateSeamlessMobilityManifest(SEAMLESS_MOBILITY_MANIFEST);
  assert.equal(m.schemaVersion, SEAMLESS_BRIDGE_MANIFEST_SCHEMA);
  assert.equal(m.bridgeTiles.length, 4);
  assert.deepEqual(m.externalTileHostsAllowed, []);
  assert.deepEqual(m.externalBrowserHostsRequired, []);
  assert.deepEqual(m.allowedLiveWeatherHosts, ['www.jma.go.jp']);
  assert.equal(m.runtimeExternalRequestsAllowed, false);
  assert.equal(m.r2Used, false);
  assert.equal(m.b2BackedOnly, true);
  assert.equal(m.piiExcluded, true);
  assert.equal(m.payloadRetentionMode, 'commercial-ok-body');
  assert.ok(m.dynamicSnapshot.compressedBytes < MAX_DYNAMIC_SNAPSHOT_GZIP_BYTES);

  const builtBridges = computeDeterministicPhase5BridgeTiles();
  assert.equal(builtBridges.length, 4);
  for (const tile of builtBridges) {
    const pinned = m.bridgeTiles.find((t) => t.id === tile.id);
    assert.ok(pinned, 'Missing bridge tile in manifest: ' + tile.id);
    assert.equal(tile.cid, pinned.cid, 'CID drift for ' + tile.id);
    assert.equal(tile.url, pinned.url);
    assert.equal(tile.compressedBytes, pinned.compressedBytes);
    assert.equal(tile.compressedSha256, pinned.compressedSha256);
    assert.equal(tile.rawBytes, pinned.rawBytes);
    assert.equal(tile.rawSha256, pinned.rawSha256);
    assert.equal(tile.featureCount, pinned.featureCount);
    assert.equal(tile.linkCount, pinned.linkCount);
    assert.ok(tile.compressedBytes < MAX_BRIDGE_TILE_GZIP_BYTES, tile.id + ' must be < 25 KiB gz');
    assert.equal(tile.gzipBytes[4], 0, 'RFC 1952 MTIME must be 0');
    assert.equal(tile.gzipBytes[9], 3, 'RFC 1952 OS must be 3');

    assert.throws(
      () => verifySeamlessTileTwoPin(tile.gzipBytes, new Uint8Array(tile.rawBytes), pinned, tile.compressedSha256, '0'.repeat(64)),
      /seamless-raw-sha256-mismatch/,
    );
  }

  // Tamper checks on manifest
  const firstBridge = m.bridgeTiles[0]!;
  assert.throws(() => validateSeamlessMobilityManifest({ ...m, allowedLiveWeatherHosts: ['evil.example.com'] }));
  assert.throws(() => validateSeamlessMobilityManifest({ ...m, externalBrowserHostsRequired: ['www.jma.go.jp'] }));
  assert.throws(() => validateSeamlessMobilityManifest({ ...m, r2Used: true }));
  assert.throws(() => validateSeamlessMobilityManifest({
    ...m,
    bridgeTiles: [{ ...firstBridge, compressedBytes: MAX_BRIDGE_TILE_GZIP_BYTES }, ...m.bridgeTiles.slice(1)],
  }));
  assert.throws(() => validateSeamlessMobilityManifest({
    ...m,
    dynamicSnapshot: { ...m.dynamicSnapshot, kAnonymityMin: 10 },
  }));
  assert.throws(() => validateSeamlessMobilityManifest({
    ...m,
    dynamicSnapshot: { ...m.dynamicSnapshot, containsPrivatePlatePii: true },
  }));
});

test('Human flow privacy gate (k>=15), vehicle plate PII & CV epistemic gate, NTA JCN & 9 e-Gov LawIds', () => {
  const ds = buildDynamicMobilitySnapshot(DEFAULT_OFFLINE_JMA_WEATHER);
  assert.equal(ds.payload.kAnonymityMin, HUMAN_FLOW_K_ANONYMITY_MIN);
  assert.equal(ds.payload.individualTrackingForbidden, true);
  assert.equal(ds.payload.containsPrivatePlatePii, false);
  assert.ok(ds.payload.humanFlowMeshes.length >= 10);

  const sampleCell = ds.payload.humanFlowMeshes[0]!;
  validateHumanFlowMeshCell(sampleCell);
  assert.throws(() => validateHumanFlowMeshCell({ ...sampleCell, aggregateCount: 14 } as HumanFlowMeshCell), /k-anonymity/);
  assert.throws(() => validateHumanFlowMeshCell({ ...sampleCell, aggregateCount: 1 } as HumanFlowMeshCell), /k-anonymity/);
  assert.throws(() => validateHumanFlowMeshCell({ ...sampleCell, kAnonymityMin: 10 } as HumanFlowMeshCell), /kAnonymityMin/);
  assert.throws(() => validateHumanFlowMeshCell({ ...sampleCell, individualTrackingForbidden: false } as HumanFlowMeshCell), /individualTrackingForbidden/);
  assert.throws(() => validateHumanFlowMeshCell({ ...sampleCell, districtEn: 'user_id_leak' } as HumanFlowMeshCell), /tracking token/);

  const hypVehicles = ds.payload.vehicles.filter((v) => v.epistemicStatus === 'hypothesis');
  assert.equal(hypVehicles.length, 2);
  for (const hv of hypVehicles) {
    validateDynamicVehicleRecord(hv);
    assert.throws(() => validateDynamicVehicleRecord({ ...hv, epistemicStatus: 'observed' }), /observed/);
    assert.throws(() => validateDynamicVehicleRecord({ ...hv, falsifiers: [] }), /falsifiers/);
    assert.throws(() => validateDynamicVehicleRecord({ ...hv, piiPlateRedacted: false }), /plate/);
    assert.throws(() => validateDynamicVehicleRecord({ ...hv, containsPrivatePlatePii: true }), /plate/);
    assert.throws(() => validateDynamicVehicleRecord({ ...hv, labelJa: '品川 300 あ 1234' }), /plate/);
  }

  // All 10 corporate numbers must pass official NTA check-digit verification.
  assert.equal(ds.payload.corporates.length, 10);
  for (const corp of ds.payload.corporates) {
    assert.ok(corp.corporateNumber && isValidNtaCorporateNumber(corp.corporateNumber), corp.rid);
    validateDynamicMobilityGraphNode(corp);
  }

  // All 9 verified e-Gov LawIds must be present (incl. 消防法 323AC1000000186).
  const lawIds = new Set(ds.payload.statutes.map((s) => s.lawId));
  for (const expected of [
    '326AC0000000185', // 道路運送車両法
    '336CO0000000265', // 車両制限令
    '323AC1000000186', // 消防法
    '343AC0000000097', // 大気汚染防止法
    '335AC0000000105', // 道路交通法
    '327AC1000000180', // 道路法
    '325AC0000000201', // 建築基準法
    '324AC0000000100', // 建設業法
    '347AC0000000057', // 労働安全衛生法
  ]) {
    assert.ok(lawIds.has(expected), 'Missing verified e-Gov LawId: ' + expected);
  }
});

test('JMA SSRF allowlist & normalizer (www.jma.go.jp HTTPS-only)', () => {
  assert.equal(assertAllowlistedJmaUrl('https://www.jma.go.jp/bosai/forecast/data/forecast/130000.json').hostname, 'www.jma.go.jp');
  assert.equal(
    buildJmaAmedasPointUrl('2026-12-31T22:50:00+09:00', '44132'),
    'https://www.jma.go.jp/bosai/amedas/data/point/44132/20261231_21.json',
  );
  for (const bad of [
    'http://www.jma.go.jp/bosai/forecast/data/forecast/130000.json',
    'https://evil.example.com/bosai/forecast/data/forecast/130000.json',
    'https://127.0.0.1/latest',
    'https://169.254.169.254/latest/meta-data',
    'https://10.0.0.1/internal',
    'https://user:pass@www.jma.go.jp/bosai/forecast/data/forecast/130000.json',
    'https://www.jma.go.jp:8443/bosai/forecast/data/forecast/130000.json',
    'https://www.jma.go.jp./bosai/forecast/data/forecast/130000.json',
  ]) {
    assert.throws(() => assertAllowlistedJmaUrl(bad), 'Expected SSRF rejection for ' + bad);
  }

  const parsed = normalizeJmaTokyoWeather({
    forecastRaw: [{
      publishingOffice: '気象庁',
      reportDatetime: '2026-12-31T17:00:00+09:00',
      timeSeries: [
        { areas: [{ area: { name: '東京地方', code: '130010' }, weatherCodes: ['300'], weathers: ['雨'], winds: ['北の風'] }] },
        {},
        { areas: [{ area: { name: '東京', code: '44132' }, temps: ['5', '12'] }] },
      ],
    }],
    amedasPointRaw: {
      '20261231225000': {
        temp: [5.4, 0],
        humidity: [92, 0],
        normalPressure: [1002.1, 0],
        precipitation1h: [2.5, 0],
        precipitation10m: [0.5, 0],
        wind: [3.2, 0],
        windDirection: [14, 0],
        gust: [6.8, 0],
      },
    },
    warningRaw: {
      areaTypes: [
        { areas: [] },
        { areas: [{ code: '1310100', warnings: [{ code: '10', status: '発表' }] }] },
      ],
    },
    latestTimeText: '2026-12-31T22:50:00+09:00',
  });
  assert.ok(parsed);
  assert.equal(parsed.tempC, 5.4);
  assert.equal(parsed.precipitationMmH, 2.5);
  assert.equal(parsed.windSpeedMs, 3.2);
  assert.equal(parsed.warningLevel, 'advisory');
  assert.equal(parsed.rainShiftToUndergroundRecommended, true);
});

test('Worker routes: 8-tile manifest (strict L0..L4 -> 0), live JMA dynamic-snapshot & fallback, 7-hop vehicle traversal, catalog 24 & wiki', async () => {
  clearSubEarthGraphCache();
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const baseTiles = computeDeterministicTokyoStationTiles();
  const l4Tile = baseTiles.find((t) => t.id === 'tokyo-l4-semantic-graph')!;
  const dynSnap = buildDynamicMobilitySnapshot(DEFAULT_OFFLINE_JMA_WEATHER);

  // Deterministic offline parity: DEFAULT_OFFLINE_JMA_WEATHER matches pinned snapshot CID exactly.
  assert.equal(dynSnap.cid, SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.cid);
  assert.equal(dynSnap.compressedBytes, SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.compressedBytes);
  assert.equal(dynSnap.compressedSha256, SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.compressedSha256);
  assert.equal(dynSnap.rawBytes, SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.rawBytes);
  assert.equal(dynSnap.rawSha256, SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.rawSha256);
  const s = fakeStore();
  s.objects.set('ipld/' + l4Tile.cid, Buffer.from(l4Tile.gzipBytes));
  s.objects.set('ipld/' + dynSnap.cid, Buffer.from(dynSnap.gzipBytes));

  const fixedNow = () => new Date('2026-11-18T00:05:00.000Z');
  const env = {
    ...ENV,
    MAX_BLOCK_BYTES: '65536',
    ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid,
  };
  const baseDeps = { fetchImpl: s.fetchImpl, now: fixedNow };

  // 1. tiles-manifest: 8 tiles total, strict L0..L4 -> 0, bridge scales resolve cleanly
  assert.equal(UNIFIED_SUB_EARTH_TILES.length, 8);
  const allRes = await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/tiles-manifest'), env, baseDeps);
  assert.equal(allRes.status, 200);
  const allBody = await allRes.json() as { totalSpatialTiles: number; bridgeScaleCount: number; tiles: Array<{ scaleId: string }> };
  assert.equal(allBody.totalSpatialTiles, 8);
  assert.equal(allBody.bridgeScaleCount, 4);
  assert.equal(allBody.tiles.length, 8);

  for (const macro of ['L0', 'L1', 'L2', 'L3', 'L4']) {
    const r = await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/tiles-manifest?scale=' + macro), env, baseDeps);
    assert.equal(r.status, 200);
    const b = await r.json() as { tiles: unknown[] };
    assert.deepEqual(b.tiles, [], macro + ' must return 0 tiles');
  }
  for (const [scale, expectedId] of [
    ['L0.5', 'bridge-l05-orbital-atmosphere'],
    ['L-0.5', 'bridge-l-05-japan-archipelago'],
    ['L-1.5', 'bridge-l-15-central-tokyo-ward'],
    ['L-2.5', 'bridge-l-25-tokyo-block-underground'],
  ] as const) {
    const r = await handle(new Request(`https://yataverse.com/ontology/v1/sub-earth/tiles-manifest?scale=${scale}`), env, baseDeps);
    assert.equal(r.status, 200);
    const b = await r.json() as { tiles: Array<{ id: string }> };
    assert.deepEqual(b.tiles.map((t) => t.id), [expectedId]);
  }
  const osakaMiss = selectUnifiedSubEarthTilesForFrustum(UNIFIED_SUB_EARTH_TILES, {
    scale: 'L-1.5',
    bbox: [135.48, 34.68, 135.52, 34.71],
  });
  assert.deepEqual(osakaMiss, []);
  const centralHit = selectUnifiedSubEarthTilesForFrustum(UNIFIED_SUB_EARTH_TILES, {
    scale: 'L-1.5',
    bbox: CENTRAL_TOKYO_WARD_BBOX,
  });
  assert.equal(centralHit.length, 1);

  // READ_DENY_CIDS on bridge tile -> 451
  assert.equal(
    (await handle(
      new Request('https://yataverse.com/ontology/v1/sub-earth/tiles-manifest'),
      { ...env, READ_DENY_CIDS: SEAMLESS_MOBILITY_MANIFEST.bridgeTiles[0]!.cid },
      baseDeps,
    )).status,
    451,
  );

  // 2. dynamic-snapshot: live JMA merge + edge cache + 503 fallback + ?mode=pinned + 451 + 405
  const memCache = new Map<string, Response>();
  const edgeCache = {
    match: async (k: string) => memCache.get(k)?.clone(),
    put: async (k: string, r: Response) => { memCache.set(k, r.clone()); },
  };
  let jmaCalls = 0;
  const mockJmaFetch = (async (input: string | URL) => {
    jmaCalls += 1;
    const u = String(input);
    if (u.includes('latest_time.txt')) return new Response('2026-11-18T09:00:00+09:00', { status: 200 });
    if (u.includes('/amedas/data/point/44132/')) {
      return new Response(JSON.stringify({
        '20261118090000': { temp: [6.2, 0], humidity: [88, 0], normalPressure: [1001.0, 0], precipitation1h: [1.0, 0], wind: [2.4, 0] },
      }), { status: 200 });
    }
    if (u.includes('/forecast/')) {
      return new Response(JSON.stringify([{
        publishingOffice: '気象庁',
        reportDatetime: '2026-11-18T05:00:00+09:00',
        timeSeries: [
          { areas: [{ area: { name: '東京地方', code: '130010' }, weatherCodes: ['300'], weathers: ['雨'], winds: ['北の風'] }] },
          {},
          { areas: [{ area: { name: '東京', code: '44132' }, temps: ['5', '11'] }] },
        ],
      }]), { status: 200 });
    }
    return new Response(JSON.stringify({ areaTypes: [{ areas: [] }, { areas: [{ code: '1310100', warnings: [{ status: '発表警報・注意報はなし' }] }] }] }), { status: 200 });
  }) as unknown as typeof fetch;

  const liveRes = await handle(
    new Request('https://yataverse.com/ontology/v1/sub-earth/dynamic-snapshot'),
    env,
    { fetchImpl: s.fetchImpl, jmaFetchImpl: mockJmaFetch, edgeCache, now: fixedNow },
  );
  assert.equal(liveRes.status, 200);
  assert.equal(liveRes.headers.get('yataverse-sub-earth-dynamic-cache'), 'miss');
  const liveBody = await liveRes.json() as {
    freshness: string;
    weather: { tempC: number; precipitationMmH: number };
    externalBrowserHostsRequired: string[];
    pinnedFallbackCid: string;
  };
  assert.equal(liveBody.freshness, 'live-jma-edge');
  assert.equal(liveBody.weather.tempC, 6.2);
  assert.equal(liveBody.weather.precipitationMmH, 1.0);
  assert.deepEqual(liveBody.externalBrowserHostsRequired, []);
  assert.equal(liveBody.pinnedFallbackCid, SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.cid);
  const callsAfterMiss = jmaCalls;

  // Cache hit makes 0 extra JMA calls
  const hitRes = await handle(
    new Request('https://yataverse.com/ontology/v1/sub-earth/dynamic-snapshot'),
    env,
    { fetchImpl: s.fetchImpl, jmaFetchImpl: mockJmaFetch, edgeCache, now: () => new Date('2026-11-18T00:06:00.000Z') },
  );
  assert.equal(hitRes.status, 200);
  assert.equal(hitRes.headers.get('yataverse-sub-earth-dynamic-cache'), 'hit');
  assert.equal(jmaCalls, callsAfterMiss);

  // JMA 503 -> graceful fallback to 2-pin /ipfs snapshot
  const failJma = (async () => new Response('down', { status: 503 })) as unknown as typeof fetch;
  const fbRes = await handle(
    new Request('https://yataverse.com/ontology/v1/sub-earth/dynamic-snapshot'),
    env,
    { fetchImpl: s.fetchImpl, jmaFetchImpl: failJma, edgeCache: null, now: fixedNow },
  );
  assert.equal(fbRes.status, 200);
  const fbBody = await fbRes.json() as { freshness: string; jmaFallbackReason: string };
  assert.equal(fbBody.freshness, 'pinned-ipfs-fallback');
  assert.ok(fbBody.jmaFallbackReason);

  // ?mode=pinned makes 0 external JMA calls
  let pinnedExternalCalls = 0;
  const spyJma = (async () => { pinnedExternalCalls += 1; return new Response(null, { status: 500 }); }) as unknown as typeof fetch;
  const pinRes = await handle(
    new Request('https://yataverse.com/ontology/v1/sub-earth/dynamic-snapshot?mode=pinned'),
    env,
    { fetchImpl: s.fetchImpl, jmaFetchImpl: spyJma, edgeCache: null, now: fixedNow },
  );
  assert.equal(pinRes.status, 200);
  assert.equal(pinnedExternalCalls, 0);

  // 405 & READ_DENY_CIDS 451
  assert.equal((await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/dynamic-snapshot', { method: 'POST' }), env, baseDeps)).status, 405);
  assert.equal(
    (await handle(
      new Request('https://yataverse.com/ontology/v1/sub-earth/dynamic-snapshot'),
      { ...env, READ_DENY_CIDS: SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.cid },
      baseDeps,
    )).status,
    451,
  );

  // 3. 7-hop traversal from transit bus AND hypothesis dump truck
  for (const vRid of [
    'ri.ontology.yataverse.sub-earth.vehicle-toei-bus-to05',
    'ri.ontology.yataverse.sub-earth.vehicle-hyp-yaesu-dump',
  ]) {
    const objRes = await handle(
      new Request('https://yataverse.com/ontology/v1/sub-earth/object/' + vRid),
      env,
      { fetchImpl: s.fetchImpl, now: NOW },
    );
    assert.equal(objRes.status, 200);
    const objBody = await objRes.json() as {
      domainsReached: string[];
      governingStatutes: Array<{ lawId?: string }>;
      dynamicBasisCid: string;
    };
    assert.equal(objBody.dynamicBasisCid, SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.cid);
    for (const d of ['mobility-vehicle', 'vehicle-model', 'vehicle-recall', 'commodity-unspsc', 'corporate', 'legal-statute']) {
      assert.ok(objBody.domainsReached.includes(d), `${vRid} must reach ${d}`);
    }
    const laws = new Set(objBody.governingStatutes.map((x) => x.lawId));
    assert.ok(laws.has('326AC0000000185'), 'Must reach 道路運送車両法');
    assert.ok(laws.has('336CO0000000265'), 'Must reach 車両制限令');
    assert.ok(laws.has('335AC0000000105'), 'Must reach 道路交通法');
  }

  // 4. Catalog 27 + Wiki search/resolve + Home JSON route + CSP intact
  assert.equal(DOMAIN_CATALOG.length, 27);
  assert.equal(domainCatalogSummary().domainCount, 27);
  assert.equal(domainCatalogSummary().knownShardCount, 1502);
  const catEntry = getDomainEntry('tokyo-dynamic-mobility');
  assert.ok(catEntry);
  assert.equal(catEntry.shardCount, 5);
  assert.equal(catEntry.basisCid, SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.cid);

  const ws = searchWikiObjects({ query: 'yaechika' });
  assert.equal(ws.ok, true);
  if (ws.ok) assert.ok(ws.hits.some((h) => h.domainId === 'tokyo-dynamic-mobility'));

  const busWiki = resolveWikiObject('tokyo-dynamic-mobility', ':mobility/TransitVehicle', 'toei-bus-to05-hino-hev');
  assert.equal(busWiki.ok, true);
  if (busWiki.ok) {
    assert.ok(busWiki.card.outboundLinks.some((l) => l.targetPk === 'mlit-recall-rvva-art63-2'));
    assert.ok(busWiki.card.outboundLinks.some((l) => l.targetDomain === 'corporate' && l.crossDomain));
  }

  const ugWiki = resolveWikiObject('tokyo-dynamic-mobility', 'UndergroundPassage', 'yaechika-underground');
  assert.equal(ugWiki.ok, true);
  if (ugWiki.ok) {
    assert.ok(ugWiki.card.outboundLinks.some((l) => l.targetDomain === 'tokyo-station-twin' && l.crossDomain));
  }

  const homeRes = await handle(new Request('https://yataverse.com/', { headers: { accept: 'text/html' } }), env, baseDeps);
  assert.match(homeRes.headers.get('content-security-policy') ?? '', /script-src 'none'/);
  const homeJson = await (await handle(new Request('https://yataverse.com/', { headers: { accept: 'application/json' } }), env, baseDeps)).json() as { routes: Record<string, string> };
  assert.equal(homeJson.routes.subEarthDynamicSnapshot, '/ontology/v1/sub-earth/dynamic-snapshot');
});

test('source hygiene: pure Phase 5A modules have zero node:*, zero dangerouslySetInnerHTML, zero literal unicode escapes', () => {
  const files = [
    'ontology/app-architecture/phase5-seamless-dynamic-urban-decision.mts',
    'ontology/sub-earth/seamless-mobility-ontology.mts',
    'ontology/sub-earth/seamless-mobility-manifest.mts',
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
