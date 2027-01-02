// AWAI-5252: Living Map Phase 2 tests — stateless /ontology/v1/activity/ledger endpoint
// (ETag / If-None-Match 304, zero DO/R2/PII/secrets, READ_DENY_CIDS, replay checkpoints,
// Phase 3 typed horizon slot), client loader validation, Bot Stream hook & arc pulse dots,
// replay filtering, point-click SQL execution in Client Web Worker SQL (0 server SQL calls),
// and strict browser source hygiene.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync as fflateGzipSync } from 'fflate';

import {
  ACTIVITY_LEDGER_SCHEMA,
  matchesIfNoneMatch,
  normalizeActivityScaleFilter,
  normalizeActivityWindowMin,
  type ActivityLedgerResponse,
} from '../ontology/realtime/activity-ledger-ontology.mts';
import { SEAMLESS_MOBILITY_MANIFEST } from '../ontology/sub-earth/seamless-mobility-manifest.mts';
import {
  DEFAULT_OFFLINE_JMA_WEATHER,
  buildDynamicMobilitySnapshot,
} from '../scripts/sub-earth-phase5-ingest.mts';
import {
  REALTIME_SNAPSHOT_MANIFEST,
  buildRealtimeTelemetrySnapshot,
  normalizeCelestrakStations,
  normalizeNasaEonet,
  normalizeNoaaSwpc,
  normalizeUsgsEarthquakes,
} from '../ontology/realtime/realtime-telemetry-ontology.mts';
import { MemoryEdgeSegmentCache } from '../worker/src/b2-range.mts';
import { BOT_STATUS_LATEST_OBJECT_KEY } from '../worker/src/bot-status-latest.mts';
import {
  ACTIVITY_LEDGER_PATH,
  handleActivityLedger,
  isActivityLedgerRoute,
} from '../worker/src/activity-ledger.mts';
import { clearSubEarthGraphCache } from '../worker/src/sub-earth.mts';
import {
  loadActivityLedger,
  resolveSameOriginActivityLedgerUrl,
  validateActivityLedgerResponse,
} from '../web/src/earth-map/activity-ledger-loader.mts';
import {
  buildActivityEntrySqlCell,
  buildBotArcsFromLedgerEntries,
  buildBotStreamHookFromLedger,
  computeBotArcPulseDots,
  diffActivityLedgerEntries,
  filterActivityEntriesForReplay,
  findNearestReplayCheckpoint,
  formatActivityTimeHHMM,
} from '../web/src/earth-map/living-map.mts';
import {
  createDisabledHorizonSlotState,
  createEmptyLivingMapExtensionRegistry,
} from '../web/src/earth-map/living-map-contracts.mts';
import {
  openGeoDatasetSnapshot,
  runClientSqlOnCatalogDatasets,
} from '../web/src/sql-worker/client-sql-engine.mts';

const NOW_ISO = '2027-01-02T12:00:00.000Z';
const NOW_MS = Date.parse(NOW_ISO);
const FALLBACK_ISO = '2026-12-28T16:02:23.882Z';

function makeSampleFetch(nowMs = NOW_MS): typeof fetch {
  return (async (input: string | URL) => {
    const u = String(input);
    if (u.includes('earthquake.usgs.gov')) {
      return new Response(JSON.stringify({
        type: 'FeatureCollection',
        features: [
          {
            id: 'us7000p2a',
            type: 'Feature',
            properties: { mag: 5.4, place: '100 km E of Iwaki, Japan', time: nowMs - 15 * 60_000, tsunami: 0, alert: 'green' },
            geometry: { type: 'Point', coordinates: [142.1, 37.0, 32] },
          },
          {
            id: 'us7000p2b',
            type: 'Feature',
            properties: { mag: 4.3, place: 'Tonga Trench', time: nowMs - 4 * 60 * 60_000, tsunami: 0, alert: 'green' },
            geometry: { type: 'Point', coordinates: [-174.2, -20.4, 24] },
          },
        ],
      }), { status: 200 });
    }
    if (u.includes('eonet.gsfc.nasa.gov')) {
      return new Response(JSON.stringify({
        events: [
          {
            id: 'EONET_P2_1',
            title: 'Pacific Storm Alpha',
            categories: [{ id: 'severeStorms', title: 'Severe Storms' }],
            geometry: [{ date: new Date(nowMs - 45 * 60_000).toISOString(), type: 'Point', coordinates: [137.4, 22.8], magnitudeValue: 45, magnitudeUnit: 'kts' }],
          },
        ],
      }), { status: 200 });
    }
    if (u.includes('noaa-planetary-k-index')) {
      return new Response(JSON.stringify([{ time_tag: new Date(nowMs - 10 * 60_000).toISOString(), Kp: 2.0 }]), { status: 200 });
    }
    if (u.includes('rtsw_wind_1m')) {
      return new Response(JSON.stringify([{ time_tag: new Date(nowMs - 5 * 60_000).toISOString(), active: true, proton_speed: 510, proton_density: 3.4 }]), { status: 200 });
    }
    if (u.includes('xrays-6-hour')) {
      return new Response(JSON.stringify([{ time_tag: new Date(nowMs - 5 * 60_000).toISOString(), flux: 3.1e-7, energy: '0.1-0.8nm' }]), { status: 200 });
    }
    return new Response(null, { status: 503 });
  }) as unknown as typeof fetch;
}

function makePinnedCtx(edgeCache: MemoryEdgeSegmentCache, withBotStatus = false) {
  const dynBuilt = buildDynamicMobilitySnapshot(DEFAULT_OFFLINE_JMA_WEATHER);
  const dsEntry = SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot;
  const dynGz = new Uint8Array(fflateGzipSync(new TextEncoder().encode(JSON.stringify(dynBuilt.payload)), { level: 9, mtime: 0 }));

  const botStatusDoc = JSON.stringify({
    schemaVersion: 'itonami.bot-status-latest/v1',
    at: NOW_ISO,
    host: 'private-host-secret-01',
    bots: [
      { name: 'secret-internal-bot.timer', health: 'ok', everySec: 300, lastRunAt: NOW_ISO },
      { name: 'another-internal-bot.timer', health: 'waiting', everySec: 600, lastRunAt: NOW_ISO },
    ],
    stateCopy: null,
  });

  return {
    dynBuilt,
    ctx: {
      hasStore: true,
      edgeCache,
      readCapped: async (src: Request | Response) => new Uint8Array(await src.arrayBuffer()),
      readPublicBlock: async (cid: string) => (cid === dsEntry.cid ? { bytes: dynGz } : { absent: true }),
      snapshotV2Store: withBotStatus
        ? {
            getAyatoriObject: async (key: string) =>
              key === BOT_STATUS_LATEST_OBJECT_KEY
                ? new Response(botStatusDoc, { status: 200, headers: { 'content-type': 'application/json' } })
                : new Response(null, { status: 404 }),
            putAyatoriObject: async () => new Response(null, { status: 501 }),
          }
        : null,
      deps: {
        realtimeFetchImpl: makeSampleFetch(NOW_MS),
        now: () => new Date(NOW_MS),
      },
    },
  };
}

test('activity ledger route helpers: ETag matching, scale & window normalization', () => {
  assert.equal(isActivityLedgerRoute(ACTIVITY_LEDGER_PATH), true);
  assert.equal(isActivityLedgerRoute('/ontology/v1/realtime/snapshot'), false);
  assert.equal(matchesIfNoneMatch('W/"act-1234"', 'W/"act-1234"'), true);
  assert.equal(matchesIfNoneMatch('"act-1234"', 'W/"act-1234"'), true);
  assert.equal(matchesIfNoneMatch('"other", W/"act-1234"', '"act-1234"'), true);
  assert.equal(matchesIfNoneMatch('*', 'W/"act-1234"'), true);
  assert.equal(matchesIfNoneMatch('W/"act-9999"', 'W/"act-1234"'), false);
  assert.equal(matchesIfNoneMatch(null, 'W/"act-1234"'), false);

  assert.equal(normalizeActivityScaleFilter(null), 'all');
  assert.equal(normalizeActivityScaleFilter('L0'), 'L0');
  assert.equal(normalizeActivityScaleFilter('tokyo'), 'tokyo');
  assert.equal(normalizeActivityScaleFilter('sub-earth'), 'sub-earth');
  assert.equal(normalizeActivityScaleFilter('invalid-scale'), null);
  assert.equal(normalizeActivityWindowMin('6h'), 360);
  assert.equal(normalizeActivityWindowMin('24h'), 360); // capped at 6h
  assert.equal(normalizeActivityWindowMin('90m'), 90);
  assert.equal(normalizeActivityWindowMin('5m'), 15); // min 15m
});

test('GET /ontology/v1/activity/ledger: 200, ETag, 304 on If-None-Match, zero DO/R2/PII/secrets, READ_DENY fail-closed', async () => {
  clearSubEarthGraphCache();
  const edgeCache = new MemoryEdgeSegmentCache();
  const { ctx } = makePinnedCtx(edgeCache, true);

  const reqUrl = new URL('https://yataverse.com/ontology/v1/activity/ledger?scale=all&window=6h');
  const res = await handleActivityLedger(new Request(reqUrl.toString()), reqUrl, ctx);
  assert.equal(res!.status, 200);
  const etag = res!.headers.get('etag');
  assert.match(etag ?? '', /^W\/"act-[0-9a-f]{16}"$/);
  assert.equal(res!.headers.get('x-content-type-options'), 'nosniff');

  const rawText = await res!.text();
  // ADR-0093 zero internal hostname / bot timer name leakage from bot-status-latest
  assert.ok(!rawText.includes('private-host-secret-01'), 'internal host must never leak');
  assert.ok(!rawText.includes('secret-internal-bot.timer'), 'internal bot timer name must never leak');

  const body = JSON.parse(rawText) as ActivityLedgerResponse;
  assert.equal(body.ok, true);
  assert.equal(body.schema, ACTIVITY_LEDGER_SCHEMA);
  assert.equal(body.r2Used, false);
  assert.equal(body.piiExcluded, true);
  assert.equal(body.durableObjectsUsed, false);
  assert.deepEqual(body.externalBrowserHostsRequired, []);
  assert.equal(body.summary.botHealth?.reportedCount, 2);
  assert.equal(body.summary.botHealth?.okCount, 1);
  assert.equal(body.summary.botHealth?.waitingOrPausedCount, 1);
  assert.equal(body.horizon.futureEnabled, false);
  assert.equal(body.horizon.phase3Ready, true);
  assert.equal(body.horizon.epistemicStatus, 'hypothesis');
  assert.equal(body.horizon.proposalOnly, true);
  assert.equal(body.horizon.grantsAuthority, false);
  assert.equal(body.horizon.dataEqualsAuthority, false);

  assert.ok(body.entries.length >= 4);
  assert.ok(body.entries.some((e) => e.actor === 'usgs-earthquakes'));
  assert.ok(body.entries.some((e) => e.actor === 'yataverse-commit-dag'));
  assert.ok(body.entries.some((e) => e.actor === 'jma-edge-tokyo' && (e.kAnonymityMin ?? 0) >= 15));
  assert.ok(body.checkpoints.length === 7);
  assert.equal(body.checkpoints[0]!.offsetMin, -360);
  assert.equal(body.checkpoints[body.checkpoints.length - 1]!.offsetMin, 0);
  assert.ok(body.commitDag.depth === body.entries.length);

  // Conditional polling with matching ETag returns 304 Not Modified (cache hit)
  const res304 = await handleActivityLedger(
    new Request(reqUrl.toString(), { headers: { 'if-none-match': etag! } }),
    reqUrl,
    ctx,
  );
  assert.equal(res304!.status, 304);
  assert.equal(res304!.headers.get('etag'), etag);
  assert.equal(res304!.headers.get('yataverse-activity-cache'), 'hit');
  assert.equal(await res304!.text(), '');

  // HEAD returns 200 empty body with ETag
  const resHead = await handleActivityLedger(new Request(reqUrl.toString(), { method: 'HEAD' }), reqUrl, ctx);
  assert.equal(resHead!.status, 200);
  assert.equal(resHead!.headers.get('etag'), etag);
  assert.equal(await resHead!.text(), '');

  // POST rejected 405
  const resPost = await handleActivityLedger(new Request(reqUrl.toString(), { method: 'POST' }), reqUrl, ctx);
  assert.equal(resPost!.status, 405);

  // Invalid scale rejected 400
  const badUrl = new URL('https://yataverse.com/ontology/v1/activity/ledger?scale=bogus');
  const resBad = await handleActivityLedger(new Request(badUrl.toString()), badUrl, ctx);
  assert.equal(resBad!.status, 400);

  // Scale=tokyo scoped to Tokyo Station shard only
  const tokyoUrl = new URL('https://yataverse.com/ontology/v1/activity/ledger?scale=tokyo&mode=pinned');
  const resTokyo = await handleActivityLedger(new Request(tokyoUrl.toString()), tokyoUrl, ctx);
  assert.equal(resTokyo!.status, 200);
  const tokyoBody = await resTokyo!.json() as ActivityLedgerResponse;
  assert.equal(tokyoBody.entries.length, 1);
  assert.equal(tokyoBody.entries[0]!.actor, 'jma-edge-tokyo');
  assert.ok((tokyoBody.entries[0]!.kAnonymityMin ?? 0) >= 15);

  // READ_DENY fail-closed (451 and 503)
  const deny451 = await handleActivityLedger(
    new Request(reqUrl.toString()),
    reqUrl,
    { ...ctx, readDenied: () => [451, 'unavailable-for-legal-reasons'] },
  );
  assert.equal(deny451!.status, 451);

  const deny503 = await handleActivityLedger(
    new Request(reqUrl.toString()),
    reqUrl,
    { ...ctx, readDenyInvalid: true },
  );
  assert.equal(deny503!.status, 503);
});

test('client loader enforces same-origin allowlist, schema/guardrails, and 304 conditional polling', async () => {
  assert.equal(
    resolveSameOriginActivityLedgerUrl('L0', 360),
    '/ontology/v1/activity/ledger?scale=L0&window=360m',
  );
  assert.equal(
    resolveSameOriginActivityLedgerUrl('tokyo', 180, 'https://yataverse.com'),
    'https://yataverse.com/ontology/v1/activity/ledger?scale=tokyo&window=180m',
  );
  assert.throws(() => resolveSameOriginActivityLedgerUrl('L0', 360, 'http://yataverse.com'), /https/);
  assert.throws(() => resolveSameOriginActivityLedgerUrl('L0', 360, 'https://127.0.0.1'), /private|loopback/);
  assert.throws(() => resolveSameOriginActivityLedgerUrl('L0', 360, 'https://evil.example.com'), /external/);

  clearSubEarthGraphCache();
  const edgeCache = new MemoryEdgeSegmentCache();
  const { ctx } = makePinnedCtx(edgeCache);

  const localFetch = (async (input: string | URL, init?: RequestInit) => {
    const u = new URL(String(input).startsWith('http') ? String(input) : `https://yataverse.com${String(input)}`);
    const r = await handleActivityLedger(new Request(u.toString(), init), u, ctx);
    return r!;
  }) as unknown as typeof fetch;

  const first = await loadActivityLedger({ scale: 'L0', fetchImpl: localFetch });
  assert.equal(first.status, 'ok');
  assert.equal(first.httpStatus, 200);
  assert.ok(first.etag);

  const second = await loadActivityLedger({
    scale: 'L0',
    ifNoneMatch: first.etag,
    previous: first.data,
    fetchImpl: localFetch,
  });
  assert.equal(second.status, 'not-modified');
  assert.equal(second.httpStatus, 304);
  assert.equal(second.data.head.etag, first.data.head.etag);

  // Guardrail rejections
  assert.throws(() => validateActivityLedgerResponse({ ...first.data, r2Used: true }), /r2Used/);
  assert.throws(() => validateActivityLedgerResponse({ ...first.data, piiExcluded: false }), /piiExcluded/);
  assert.throws(() => validateActivityLedgerResponse({ ...first.data, durableObjectsUsed: true }), /durableObjectsUsed/);
  assert.throws(
    () => validateActivityLedgerResponse({
      ...first.data,
      horizon: { ...first.data.horizon, proposalOnly: false },
    }),
    /horizon/,
  );
  assert.throws(
    () => validateActivityLedgerResponse({
      ...first.data,
      entries: [{ ...first.data.entries[0]!, epistemicStatus: 'hypothesis' }],
    }),
    /non-observed/,
  );
});

test('Phase 2 bot stream hook, replay filter, pulse dots, diff ripples, and Client SQL execution', async () => {
  clearSubEarthGraphCache();
  const edgeCache = new MemoryEdgeSegmentCache();
  const { ctx, dynBuilt } = makePinnedCtx(edgeCache);

  const url = new URL('https://yataverse.com/ontology/v1/activity/ledger?scale=all&window=6h');
  const res = await handleActivityLedger(new Request(url.toString()), url, ctx);
  const ledger = await res!.json() as ActivityLedgerResponse;

  // Build Phase 2 hook plugging cleanly into Phase 1 contract
  const hook = buildBotStreamHookFromLedger(ledger, { enabled: true });
  assert.equal(hook.phase, 'phase-2-bot-dag-stream');
  assert.equal(hook.enabled, true);

  const baseCtx = {
    activeScaleBand: 'L0' as const,
    projection: 'globe' as const,
    theme: 'day' as const,
    epochMs: NOW_MS,
    nowLocked: true,
    livingMotionEnabled: true,
    reducedMotion: false,
    phaseSec: 0,
  };
  const globeArcs = hook.getArcs(baseCtx);
  assert.ok(globeArcs.length >= 4);
  assert.ok(hook.getRecentCommits().length === ledger.entries.length);

  // Sub-Earth arcs never collapse to degenerate zero-length arcs
  const subEarthArcs = hook.getArcs({ ...baseCtx, activeScaleBand: 'L-2' });
  assert.ok(subEarthArcs.length >= 1);
  for (const a of subEarthArcs) {
    assert.ok(Math.hypot(a.toLon - a.fromLon, a.toLat - a.fromLat) > 0.001, 'arc must have non-zero span');
  }

  // Pulse dots advance smoothly with phase
  const byId = new Map(ledger.entries.map((e) => [e.entryId, e] as const));
  const p0 = computeBotArcPulseDots(globeArcs, byId, 0);
  const p1 = computeBotArcPulseDots(globeArcs, byId, 1.25);
  assert.equal(p0.length, globeArcs.length);
  assert.notDeepEqual([p0[0]!.lon, p0[0]!.lat], [p1[0]!.lon, p1[0]!.lat]);

  // Replay filter keeps pinned-fallback baseline and hides entries after replayEpochMs
  const filteredPast = filterActivityEntriesForReplay(ledger.entries, NOW_MS - 3 * 60 * 60_000, false);
  const filteredNow = filterActivityEntriesForReplay(ledger.entries, NOW_MS - 3 * 60 * 60_000, true);
  assert.equal(filteredNow.length, ledger.entries.length);
  assert.ok(filteredPast.length <= ledger.entries.length);

  const cp = findNearestReplayCheckpoint(ledger.checkpoints, NOW_MS - 2 * 60 * 60_000);
  assert.ok(cp);
  assert.equal(cp!.offsetMin, -120);
  assert.equal(formatActivityTimeHHMM(NOW_ISO), '12:00');

  // Diff ripples: initial load -> 0; identical ETag -> 0; new entry -> gentle ripple
  assert.equal(diffActivityLedgerEntries(null, ledger, NOW_MS).ripples.length, 0);
  assert.equal(diffActivityLedgerEntries(ledger, ledger, NOW_MS).ripples.length, 0);
  const mutated: ActivityLedgerResponse = {
    ...ledger,
    head: { ...ledger.head, etag: 'W/"act-next000000000001"' },
    entries: [
      { ...ledger.entries[0]!, entryId: 'act-new-entry', commitHead: 'rt-new99999', delta: { added: 1, updated: 0 } },
      ...ledger.entries,
    ],
  };
  const d = diffActivityLedgerEntries(ledger, mutated, NOW_MS);
  assert.equal(d.changed, true);
  assert.equal(d.newEntries.length, 1);
  assert.equal(d.ripples.length, 1);

  // Verify buildActivityEntrySqlCell executes cleanly in Client Web Worker SQL (0 server SQL calls)
  const snap = buildRealtimeTelemetrySnapshot({
    objects: [
      ...normalizeUsgsEarthquakes({
        type: 'FeatureCollection',
        features: [{
          id: 'us7000p2a',
          type: 'Feature',
          properties: { mag: 5.4, place: 'Iwaki', time: NOW_MS - 15 * 60_000, tsunami: 0, alert: 'green' },
          geometry: { type: 'Point', coordinates: [142.1, 37.0, 32] },
        }],
      }),
      ...normalizeNasaEonet({
        events: [{
          id: 'EONET_P2_1',
          title: 'Pacific Storm Alpha',
          categories: [{ id: 'severeStorms', title: 'Severe Storms' }],
          geometry: [{ date: new Date(NOW_MS - 45 * 60_000).toISOString(), type: 'Point', coordinates: [137.4, 22.8], magnitudeValue: 45, magnitudeUnit: 'kts' }],
        }],
      }),
      normalizeNoaaSwpc(
        [{ time_tag: NOW_ISO, Kp: 2.0 }],
        [{ time_tag: NOW_ISO, active: true, proton_speed: 510, proton_density: 3.4 }],
        [{ time_tag: NOW_ISO, flux: 3.1e-7, energy: '0.1-0.8nm' }],
        NOW_ISO,
      )!,
      ...normalizeCelestrakStations([{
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
      }], NOW_MS),
    ],
    sources: [
      { feedId: 'usgs-earthquakes', status: 'live', objectCount: 1, observedAt: NOW_ISO, note: null },
      { feedId: 'nasa-eonet', status: 'live', objectCount: 1, observedAt: NOW_ISO, note: null },
      { feedId: 'noaa-swpc', status: 'live', objectCount: 1, observedAt: NOW_ISO, note: null },
      { feedId: 'celestrak-stations', status: 'pinned-fallback', objectCount: 1, observedAt: FALLBACK_ISO, note: 'timeout' },
    ],
    observedAt: NOW_ISO,
    nowMs: NOW_MS,
    freshness: 'partial-live-with-ipfs-fallback',
    pinnedFallbackCid: REALTIME_SNAPSHOT_MANIFEST.pinnedFallback.cid,
    snapshotVersion: 'rt-p2test000000001',
  });
  const opened = openGeoDatasetSnapshot({
    realtimeSnapshot: snap,
    dynamicSnapshot: dynBuilt.payload,
  });

  for (const entry of ledger.entries) {
    const cell = buildActivityEntrySqlCell(entry);
    const sqlRes = runClientSqlOnCatalogDatasets({ tables: opened.tables, basisCid: opened.basisCid }, cell.sql);
    assert.equal(sqlRes.telemetry.serverSqlCalls, 0);
    assert.ok(sqlRes.rowCount >= 0, `SQL preview failed for ${entry.actor}: ${cell.sql}`);
  }

  // Phase 3 disabled horizon slot contract stays spotless
  const emptyReg = createEmptyLivingMapExtensionRegistry();
  assert.equal(emptyReg.latentForecast, null);
  const horizon = createDisabledHorizonSlotState();
  assert.equal(horizon.futureEnabled, false);
  assert.equal(horizon.phase3Ready, true);
  assert.equal(horizon.epistemicStatus, 'hypothesis');
  assert.equal(horizon.proposalOnly, true);
  assert.equal(horizon.grantsAuthority, false);
  assert.equal(horizon.dataEqualsAuthority, false);
  assert.ok(horizon.supportedLabels.includes('+24h'));

  // Direct check on buildBotArcsFromLedgerEntries cap
  assert.equal(buildBotArcsFromLedgerEntries(ledger.entries, { maxArcs: 2 }).length, 2);
});

test('Phase 2 source hygiene: zero node:* in browser modules, zero external hosts, zero DO/R2 in worker', () => {
  const browserFiles = [
    'ontology/realtime/activity-ledger-ontology.mts',
    'web/src/earth-map/activity-ledger-loader.mts',
    'web/src/earth-map/living-map.mts',
    'web/src/earth-map/living-map-contracts.mts',
    'web/src/earth-map/EarthMapView.tsx',
    'web/src/earth-map/SubEarthTokyoScene.tsx',
    'web/src/earth-map/TimelineBar.tsx',
  ];
  for (const rel of browserFiles) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(content), rel + ' must not import node:*');
    assert.ok(!content.includes('dangerouslySetInnerHTML'), rel + ' must not use dangerouslySetInnerHTML');
    assert.ok(!/\\u[0-9a-fA-F]{4}/.test(content), rel + ' must not contain literal unicode escapes');
    assert.ok(
      !/earthquake\.usgs\.gov|eonet\.gsfc\.nasa\.gov|services\.swpc\.noaa\.gov|celestrak\.org|www\.jma\.go\.jp|tile\.openstreetmap\.org|unpkg\.com|cdn\.jsdelivr\.net/.test(content),
      rel + ' must not reference external hosts',
    );
  }
  const workerFile = fs.readFileSync(path.resolve('worker/src/activity-ledger.mts'), 'utf8');
  assert.ok(!/durable_objects|DurableObject|R2Bucket/.test(workerFile), 'activity-ledger worker must use zero DO/R2');
});
