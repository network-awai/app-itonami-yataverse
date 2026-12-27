// AWAI-4715: Unit & Worker integration tests for /ontology/kinyu-hojin-map.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import {
  KINYU_HOJIN_MAP_DATA,
  KINYU_HOJIN_MAP_SCHEMA_VERSION,
  WORLD_GEOMETRY,
  computeMapKpis,
  mergeTrackPointsOverlay,
  validateMapArc,
  validateMapPoint,
  type KinyuHojinMapPoint,
} from '../web/src/kinyu-hojin-map/map-data.mts';
import {
  MAP_HEIGHT,
  MAP_WIDTH,
  buildArcSvgPath,
  computeDisplayPositions,
  createDefaultFilterState,
  filterMapDataset,
  labelPriorityForPoint,
  projectNaturalEarth,
  renderKinyuHojinMapSvg,
  runClientMapSql,
  selectNonOverlappingLabels,
} from '../web/src/kinyu-hojin-map/map-logic.mts';
import {
  KINYU_HOJIN_MAP_CACHE_HEADER,
  KINYU_HOJIN_MAP_CSP,
  KINYU_HOJIN_MAP_DATA_PATH,
  KINYU_HOJIN_MAP_PATH,
  KINYU_HOJIN_MAP_STATIC_CSP,
  handleKinyuHojinMap,
} from '../worker/src/kinyu-hojin-map.mts';
import { MemoryEdgeSegmentCache } from '../worker/src/b2-range.mts';
import { handle as workerHandle } from '../worker/src/index.mts';
import { createDefaultOntologySnapshot } from '../src/ontology-viz.mts';
import { ENV, NOW, fakeStore } from './worker-fixtures.mts';

const FORBIDDEN_TOKENS = /jp-go-dds|jp_go_dds|dds\.lock|dds\.css|dads-|kotobase\.net|gftd|mithril/i;

test('dataset schema, SHA-256 digest, storage guards, and zero forbidden tokens', () => {
  const d = KINYU_HOJIN_MAP_DATA;
  assert.equal(d.schemaVersion, KINYU_HOJIN_MAP_SCHEMA_VERSION);
  assert.equal(d.guards.storageBackend, 'backblaze-b2');
  assert.equal(d.guards.b2BackedOnly, true);
  assert.equal(d.guards.r2Used, false);
  assert.equal(d.guards.piiExcluded, true);
  assert.equal(d.guards.proposalOnly, true);
  assert.equal(d.guards.grantsAuthority, false);
  assert.equal(d.guards.zeroDurableObjects, true);
  assert.equal(d.guards.fullTextBytesHeld, 0);
  assert.equal(d.guards.externalMapApiUsed, false);
  assert.equal(d.guards.defaultView, 'map');
  assert.deepEqual(d.guards.foundryCompatibleViews, ['map', 'vertex', 'object-view']);
  assert.equal(d.provenance.baseMapBlockCid, 'bafkreieif7bmrdeglutkvsqaycc7cjlss2ueyx2fjd6f3srzd47el336tq');
  assert.equal(d.provenance.baseMapGunzipSha256, '3e458fc036ad0a66411f2c1e6cac49c5d7bfb81cb1123bc513b22511a2b7fdeb');

  const canonical = JSON.stringify({
    schemaVersion: d.schemaVersion,
    provenance: d.provenance,
    kpis: d.kpis,
    points: d.points,
    arcs: d.arcs,
    unmapped: d.unmapped,
    hypotheses: d.hypotheses,
    trackOverlays: d.trackOverlays,
  });
  const recomputed = crypto.createHash('sha256').update(canonical).digest('hex');
  assert.equal(d.datasetSha256, recomputed, 'datasetSha256 must match canonical payload');

  const recomputedKpis = computeMapKpis(d.points, d.arcs, d.unmapped, d.hypotheses);
  assert.deepEqual(d.kpis, recomputedKpis);
  assert.ok(!FORBIDDEN_TOKENS.test(JSON.stringify(d)), 'dataset contains forbidden token');
  assert.ok(WORLD_GEOMETRY.landPaths.length >= 150, 'Self-hosted AWAI-3464 Natural Earth 50m country rings expected');
  assert.equal(WORLD_GEOMETRY.baseMapBlockCid, 'bafkreieif7bmrdeglutkvsqaycc7cjlss2ueyx2fjd6f3srzd47el336tq');
  assert.equal(WORLD_GEOMETRY.license, 'Public-Domain-CC0');

  // Track 1 (AWAI-4714 PR #546) & Track 2 (AWAI-4716 PR #547) merged overlay provenance
  assert.deepEqual(d.trackOverlays, { awai4714: 'merged', awai4716: 'merged' });
  const t1 = d.provenance.track1Wave2;
  assert.ok(t1, 'track1Wave2 provenance required');
  assert.equal(t1.commit, '42ecc67a0c83aee7ad147223c5f6cb1e4a2e4d59');
  assert.equal(t1.ontologyCid, 'bafyreidv2xukvatf3as7yeyb4fekptsx5ztg5atvztzfmpwvg23d4y4oau');
  assert.equal(t1.v1RootCid, 'bafyreiaap2cdmmpxfwdj76bzxql7pyy6tolz4hufxut5btcclyejrg5jre');
  assert.equal(t1.countriesTotal, 221);
  assert.equal(t1.countriesMapped, 218);
  assert.equal(t1.countriesUnmapped, 3);
  assert.equal(t1.paymentOrgsTotal, 120);
  assert.equal(t1.paymentOrgsMapped, 120);
  assert.equal(t1.paymentOrgsObservedPrimary, 85);
  assert.equal(t1.paymentOrgsHypothesis, 17);
  assert.equal(t1.paymentOrgsUnverified, 18);
  assert.equal(t1.paymentOrgsSanctionedBlocked, 1);
  assert.equal(t1.corridorsTotal, 17);
  assert.equal(t1.corridorsMapped, 17);
  assert.equal(t1.centralBanksTotal, 253);
  assert.equal(t1.centralBanksMapped, 210);
  assert.equal(t1.centralBanksUnmapped, 43);
  assert.equal(t1.venuesTotalActive, 2322);
  assert.equal(t1.venuesMapped, 2310);
  assert.equal(t1.venuesUnmapped, 12);
  assert.equal(t1.murakumoInsightsCount, 40);

  const t2 = d.provenance.track2Wave3;
  assert.ok(t2, 'track2Wave3 provenance required');
  assert.equal(t2.commit, 'bc60cc472f347688f312d4fbf95e470aec26c449');
  assert.equal(t2.ontologyCid, 'bafyreiag3ud2yct7hzdtihmlg22s6flp5xecitjqwxv3fe235bhhhfwx7y');
  assert.equal(t2.snapshotV1RootCid, 'bafyreia3tgaqhs3kodemipk776oipwemmvpxllk7mjkuwy46ctro6j42da');
  assert.equal(t2.issuersTotal, 1500);
  assert.equal(t2.nonprofitsTotal, 500);
  assert.equal(t2.exchangesTotal, 18);
  assert.equal(t2.exchangesAdmitted, 5);
  assert.equal(t2.exchangesRejected, 13);
  assert.equal(t2.totalPointsMapped, 2018);
  assert.equal(t2.unmappedCount, 0);
  assert.equal(t2.geonamesWave3FullMatchRate, 0.9915);
  assert.equal(t2.murakumoInsightsCount, 48);
});

test('zero fabricated or out-of-range coordinates; Mir sanctioned-blocked invariants hold', () => {
  const d = KINYU_HOJIN_MAP_DATA;
  const ids = new Set<string>();
  for (const pt of d.points) {
    assert.ok(!ids.has(pt.id), `duplicate point id: ${pt.id}`);
    ids.add(pt.id);
    const errs = validateMapPoint(pt);
    assert.deepEqual(errs, [], `point validation failed for ${pt.id}: ${errs.join(', ')}`);
  }

  const arcIds = new Set<string>();
  for (const arc of d.arcs) {
    assert.ok(!arcIds.has(arc.id), `duplicate arc id: ${arc.id}`);
    arcIds.add(arc.id);
    const errs = validateMapArc(arc);
    assert.deepEqual(errs, [], `arc validation failed for ${arc.id}: ${errs.join(', ')}`);
  }

  // All 120 payment rail organizations present
  const rails = d.points.filter((p) => p.layer === 'payment-rails');
  assert.equal(rails.length, 120);
  const mir = rails.find((p) => p.id === 'payrail:mir');
  assert.ok(mir, 'Mir payment rail must be present');
  assert.equal(mir.epistemicStatus, 'sanctioned-blocked');
  assert.equal(mir.sanctionedBlocked, true);
  assert.equal(mir.requiresOwner, true);
  assert.equal(mir.disposition, 'reference-only');

  const mirArc = d.arcs.find((a) => a.chainId === 'chain3-mir-blocked');
  assert.ok(mirArc, 'chain3-mir-blocked arc must be present');
  assert.equal(mirArc.epistemicStatus, 'sanctioned-blocked');
  assert.equal(mirArc.resolved, false);
  assert.equal(mirArc.blockedReason, 'sanctioned-blocked');

  const mirEdge = d.arcs.find((a) => a.chainId === 'edge-mir-blocked');
  assert.ok(mirEdge, 'edge-mir-blocked arc must be present');
  assert.equal(mirEdge.epistemicStatus, 'sanctioned-blocked');
  assert.equal(mirEdge.resolved, false);

  // Unmapped register honestly accounts for missing geocoding & gates
  assert.ok(d.unmapped.length >= 6);
  assert.equal(d.kpis.unmappedRecordsTotal, d.unmapped.length);
  assert.ok(d.kpis.unmappedEntityCountSum > 3_000_000);
  assert.ok(d.kpis.mappedPointsByLayer['central-banks'] >= 210);
  assert.equal(d.kpis.mappedPointsByLayer['sovereign-macro'], 224);
});

test('Murakumo qwen4-35b-a3b hypotheses carry valid promptSha256 and match receipt', () => {
  const d = KINYU_HOJIN_MAP_DATA;
  assert.ok(d.hypotheses.length >= 96);
  for (const h of d.hypotheses) {
    assert.equal(h.epistemicStatus, 'hypothesis');
    assert.equal(h.model, 'qwen4-35b-a3b');
    assert.match(h.promptSha256, /^[0-9a-f]{64}$/);
  }
  // Track 1 manual sample-12 audit caveats attached WITHOUT altering raw model text
  for (const iso of ['MEX', 'IDN', 'CHN']) {
    const h = d.hypotheses.find((x) => x.id === `t1-w2:sovereign-macro::country:${iso}`);
    assert.ok(h, `missing Track 1 sovereign-macro hypothesis for ${iso}`);
    assert.match(h.hypothesis, /GDP/i, `${iso} raw model text must be preserved verbatim`);
    assert.ok(h.manualReviewNote, `${iso} hypothesis must carry manualReviewNote`);
    assert.match(h.manualReviewNote, /DT\.DOD\.DECT\.GN\.ZS/);
    assert.match(h.manualReviewNote, /GNI/);
  }
  const receiptPath = path.resolve(d.provenance.murakumoReceiptPath);
  assert.ok(fs.existsSync(receiptPath), 'Murakumo receipt must exist');
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as {
    model: string;
    promptSha256: string;
    annotations: Array<{ subjectId: string; hypothesis: string }>;
  };
  assert.equal(receipt.model, 'qwen4-35b-a3b');
  assert.equal(receipt.promptSha256, d.provenance.murakumoPromptSha256);
  for (const ann of receipt.annotations) {
    const found = d.hypotheses.find((h) => h.id === `awai4715:${ann.subjectId}`);
    assert.ok(found, `missing embedded annotation for ${ann.subjectId}`);
    assert.equal(found.hypothesis, ann.hypothesis);
    assert.equal(found.promptSha256, receipt.promptSha256);
  }
});

test('projection bounds, co-located dispersion, label collision culling, and arc geometry', () => {
  const corners = [
    projectNaturalEarth(-180, -90),
    projectNaturalEarth(180, 90),
    projectNaturalEarth(0, 0),
    projectNaturalEarth(139.6503, 35.6762),
    projectNaturalEarth(-74.006, 40.7128),
  ];
  for (const p of corners) {
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
    assert.ok(p.x >= 0 && p.x <= MAP_WIDTH);
    assert.ok(p.y >= 0 && p.y <= MAP_HEIGHT);
  }

  const pos = computeDisplayPositions(KINYU_HOJIN_MAP_DATA.points, 1);
  assert.equal(pos.size, KINYU_HOJIN_MAP_DATA.points.length);
  // Ensure co-located dispersion never mutates verified lat/lon
  const mir = KINYU_HOJIN_MAP_DATA.points.find((p) => p.id === 'payrail:mir')!;
  assert.equal(mir.lat, 55.7558);
  assert.equal(mir.lon, 37.6173);

  const shortArc = buildArcSvgPath({ x: 500, y: 200 }, { x: 501, y: 200 }, 8);
  assert.match(shortArc.d, /^M.* C/);
  const longArc = buildArcSvgPath({ x: 200, y: 200 }, { x: 700, y: 240 }, 0);
  assert.match(longArc.d, /^M.* Q/);

  const candidates = KINYU_HOJIN_MAP_DATA.points
    .filter((pt) => pt.layer !== 'sovereign-macro')
    .map((pt) => {
      const p = pos.get(pt.id)!;
      return {
        id: pt.id,
        text: pt.name,
        shortText: pt.shortLabel,
        x: p.x,
        y: p.y,
        layer: pt.layer,
        sanctionedBlocked: pt.sanctionedBlocked,
        selected: false,
        priority: labelPriorityForPoint(pt),
      };
    });
  const placed = selectNonOverlappingLabels(candidates, 1);
  assert.ok(placed.length >= 8 && placed.length <= 16, `expected 8..16 crisp default labels, got ${placed.length}`);
  for (let i = 0; i < placed.length; i += 1) {
    for (let j = i + 1; j < placed.length; j += 1) {
      const a = placed[i]!;
      const b = placed[j]!;
      const overlap = a.boxX < b.boxX + b.boxW && a.boxX + a.boxW > b.boxX && a.boxY < b.boxY + b.boxH && a.boxY + a.boxH > b.boxY;
      assert.equal(overlap, false, `labels overlapped: ${a.id} vs ${b.id}`);
    }
  }
  // Dense hubs (NY, London, Tokyo/Seoul) must each display at most 1 label at default 1x zoom
  const hubs: Array<{ name: string; minX: number; maxX: number; minY: number; maxY: number }> = [
    { name: 'NY', minX: 290, maxX: 360, minY: 155, maxY: 200 },
    { name: 'London', minX: 535, maxX: 595, minY: 120, maxY: 165 },
    { name: 'Tokyo/Seoul', minX: 910, maxX: 995, minY: 165, maxY: 215 },
  ];
  for (const hub of hubs) {
    const inside = placed.filter((lbl) => {
      const cx = lbl.boxX + lbl.boxW / 2;
      const cy = lbl.boxY + lbl.boxH / 2;
      return cx >= hub.minX && cx <= hub.maxX && cy >= hub.minY && cy <= hub.maxY;
    });
    assert.ok(inside.length <= 1, `${hub.name} hub crowded at 1x zoom: ${inside.map((x) => `${x.id}:${x.text}`).join(', ')}`);
  }
  // Zoomed view reveals strictly more labels than default 1x world zoom
  const placedZoom3 = selectNonOverlappingLabels(candidates, 3);
  assert.ok(placedZoom3.length > placed.length, `expected zoom=3 (${placedZoom3.length}) > zoom=1 (${placed.length})`);
});

test('filters, client SQL engine (0 server SQL calls + write refusal), and overlay validator', () => {
  const d = KINYU_HOJIN_MAP_DATA;
  const base = createDefaultFilterState();
  const full = filterMapDataset(d, base);
  assert.equal(full.deltas.pointsShown, d.points.length);
  assert.equal(full.deltas.arcsShown, d.arcs.length);
  assert.equal(full.deltas.pointsDelta, 0);

  const sanctionedOnly = filterMapDataset(d, { ...base, epistemicFilter: 'sanctioned-blocked' });
  assert.ok(sanctionedOnly.points.length >= 1);
  assert.ok(sanctionedOnly.points.every((p) => p.sanctionedBlocked));
  assert.ok(sanctionedOnly.arcs.every((a) => a.epistemicStatus === 'sanctioned-blocked'));

  const rejectedExchanges = filterMapDataset(d, {
    ...base,
    activeLayers: new Set(['mic-exchanges']),
    dispositionFilter: 'rejected',
  });
  assert.equal(rejectedExchanges.points.length, 13);

  const sqlMir = runClientMapSql(d, "SELECT id, name, epistemic_status FROM map_points WHERE epistemic_status = 'sanctioned-blocked'");
  assert.equal(sqlMir.ok, true);
  if (sqlMir.ok) {
    assert.equal(sqlMir.serverSqlCalls, 0);
    assert.equal(sqlMir.matchedRowCount, 1);
    assert.equal(sqlMir.rows[0]?.id, 'payrail:mir');
    assert.equal(sqlMir.deltaRows, 1 - d.points.length);
  }

  const sqlOr = runClientMapSql(
    d,
    "SELECT id, country_iso3 FROM map_points WHERE layer = 'mic-exchanges' AND (country_iso3 = 'JPN' OR country_iso3 = 'AUS') ORDER BY id ASC LIMIT 5",
  );
  assert.equal(sqlOr.ok, true);
  if (sqlOr.ok) {
    assert.ok(sqlOr.matchedRowCount >= 2);
  }

  const sqlArcs = runClientMapSql(d, "SELECT id, hops, resolved FROM map_arcs WHERE blocked_reason = 'sanctioned-blocked'");
  assert.equal(sqlArcs.ok, true);
  if (sqlArcs.ok) {
    assert.equal(sqlArcs.matchedRowCount, 2);
  }

  for (const bad of ['DROP TABLE map_points', 'DELETE FROM map_points', "UPDATE map_points SET name = 'x'", 'INSERT INTO map_points VALUES (1)']) {
    const res = runClientMapSql(d, bad);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error, 'sql-write-refused');
  }

  // Forward-compatible Track 1/2 overlay merge
  const validOverlay: KinyuHojinMapPoint = {
    id: 'track1:test-bank',
    name: 'Track 1 Test Hub',
    layer: 'central-banks',
    subkind: 'central-bank',
    countryIso3: 'JPN',
    region: 'apac',
    lat: 35.68,
    lon: 139.76,
    coordPrecision: 'city',
    coordBasis: 'Tokyo test',
    sourceUrl: 'https://www.boj.or.jp/en/',
    epistemicStatus: 'observed-primary',
    licenseStatus: 'public',
    disposition: 'admitted',
    requiresOwner: false,
    sanctionedBlocked: false,
    packCid: null,
    collectedRows: 1,
    officialDenominator: 1,
    coverageRatio: 1,
    probeStatus: '200',
    standards: ['ISO-4217'],
    summary: 'Overlay test point.',
    sourceRef: 'test',
  };
  const merged = mergeTrackPointsOverlay(d, { track: 'awai4714', points: [validOverlay] });
  assert.equal(merged.trackOverlays.awai4714, 'merged');
  assert.equal(merged.kpis.mappedPointsTotal, d.kpis.mappedPointsTotal + 1);

  assert.throws(
    () => mergeTrackPointsOverlay(d, { track: 'awai4716', points: [{ ...validOverlay, lat: Number.NaN }] }),
    /lat out of range/,
  );
  assert.throws(
    () => mergeTrackPointsOverlay(d, { track: 'awai4716', points: [{ ...validOverlay, id: 'payrail:mir', name: 'Mir', epistemicStatus: 'observed-primary', sanctionedBlocked: false }] }),
    /sanctioned-blocked/,
  );
});

test('Worker HTTP routes, L0 edge cache, READ_DENY_CIDS fail-closed, / L-2 CSP, and zero new DOs', async () => {
  const s = fakeStore();
  const edgeCache = new MemoryEdgeSegmentCache();
  const env = {
    ...ENV,
    MAX_BLOCK_BYTES: '65536',
    ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid,
  };
  const deps = { fetchImpl: s.fetchImpl, now: NOW, edgeCache };

  // App HTML
  const htmlRes = await workerHandle(new Request(`https://yataverse.com${KINYU_HOJIN_MAP_PATH}`), env, deps);
  assert.equal(htmlRes.status, 200);
  assert.equal(htmlRes.headers.get('content-security-policy'), KINYU_HOJIN_MAP_CSP);
  const htmlBody = await htmlRes.text();
  assert.match(htmlBody, /yataverse-kinyu-hojin-map-root/);
  assert.ok(!FORBIDDEN_TOKENS.test(htmlBody));

  // HEAD + 405
  const headRes = await workerHandle(new Request(`https://yataverse.com${KINYU_HOJIN_MAP_PATH}`, { method: 'HEAD' }), env, deps);
  assert.equal(headRes.status, 200);
  assert.equal(await headRes.text(), '');
  const postRes = await workerHandle(new Request(`https://yataverse.com${KINYU_HOJIN_MAP_PATH}`, { method: 'POST' }), env, deps);
  assert.equal(postRes.status, 405);

  // Built JS/CSS assets
  const jsRes = await workerHandle(new Request(`https://yataverse.com${KINYU_HOJIN_MAP_PATH}/app.js`), env, deps);
  assert.equal(jsRes.status, 200);
  assert.match(jsRes.headers.get('content-type') ?? '', /javascript/);
  const cssRes = await workerHandle(new Request(`https://yataverse.com${KINYU_HOJIN_MAP_PATH}/app.css`), env, deps);
  assert.equal(cssRes.status, 200);
  assert.match(cssRes.headers.get('content-type') ?? '', /text\/css/);

  // Static monograph (?format=html) with script-src 'none'
  const monoRes = await workerHandle(new Request(`https://yataverse.com${KINYU_HOJIN_MAP_PATH}?format=html`), env, deps);
  assert.equal(monoRes.status, 200);
  assert.equal(monoRes.headers.get('content-security-policy'), KINYU_HOJIN_MAP_STATIC_CSP);
  const monoBody = await monoRes.text();
  assert.match(monoBody, /<svg /);
  assert.match(monoBody, /Mir/);
  assert.ok(!FORBIDDEN_TOKENS.test(monoBody));

  // SVG format
  const svgRes = await workerHandle(new Request(`https://yataverse.com${KINYU_HOJIN_MAP_PATH}?format=svg`), env, deps);
  assert.equal(svgRes.status, 200);
  assert.match(svgRes.headers.get('content-type') ?? '', /image\/svg\+xml/);
  const svgBody = await svgRes.text();
  assert.equal(svgBody, renderKinyuHojinMapSvg(KINYU_HOJIN_MAP_DATA));
  assert.ok(!FORBIDDEN_TOKENS.test(svgBody));

  // JSON endpoint with L0 edge cache miss -> hit + ETag + CORS
  const missRes = await workerHandle(new Request(`https://yataverse.com${KINYU_HOJIN_MAP_DATA_PATH}`), env, deps);
  assert.equal(missRes.status, 200);
  assert.equal(missRes.headers.get(KINYU_HOJIN_MAP_CACHE_HEADER), 'miss');
  assert.equal(missRes.headers.get('x-yataverse-dataset-sha256'), KINYU_HOJIN_MAP_DATA.datasetSha256);
  assert.equal(missRes.headers.get('etag'), `"${KINYU_HOJIN_MAP_DATA.datasetSha256}"`);
  const missJson = await missRes.json() as { schemaVersion: string; datasetSha256: string };
  assert.equal(missJson.schemaVersion, KINYU_HOJIN_MAP_SCHEMA_VERSION);

  const hitRes = await workerHandle(new Request(`https://yataverse.com${KINYU_HOJIN_MAP_DATA_PATH}`), env, deps);
  assert.equal(hitRes.status, 200);
  assert.equal(hitRes.headers.get(KINYU_HOJIN_MAP_CACHE_HEADER), 'hit');

  // READ_DENY_CIDS fail-closed BEFORE edge cache lookup (including Track 1 & Track 2 B2 CIDs)
  const deniedCids = [
    KINYU_HOJIN_MAP_DATA.provenance.kinyuKessaiOntologyCid!,
    KINYU_HOJIN_MAP_DATA.provenance.baseMapBlockCid,
    KINYU_HOJIN_MAP_DATA.provenance.track1Wave2!.ontologyCid,
    KINYU_HOJIN_MAP_DATA.provenance.track1Wave2!.v1RootCid,
    KINYU_HOJIN_MAP_DATA.provenance.track2Wave3!.ontologyCid,
    KINYU_HOJIN_MAP_DATA.provenance.track2Wave3!.snapshotV1RootCid,
  ];
  let cacheTouched = false;
  const spyCache = {
    async match() { cacheTouched = true; return undefined; },
    async put() { cacheTouched = true; },
  };
  for (const deniedCid of deniedCids) {
    const deniedRes = await handleKinyuHojinMap(
      new Request(`https://yataverse.com${KINYU_HOJIN_MAP_DATA_PATH}`),
      new URL(`https://yataverse.com${KINYU_HOJIN_MAP_DATA_PATH}`),
      {
        edgeCache: spyCache,
        readDenied: (cid) => (cid === deniedCid ? [451, 'unavailable-for-legal-reasons'] : null),
      },
    );
    assert.equal(deniedRes?.status, 451, `READ_DENY_CIDS failed to block ${deniedCid}`);
    assert.equal(cacheTouched, false, `READ_DENY_CIDS must fail closed on ${deniedCid} before edge cache lookup`);
  }

  // Home page preserves L-2 CSP (script-src 'none') and exposes /ontology/kinyu-hojin-map link
  const homeRes = await workerHandle(new Request('https://yataverse.com/'), env, deps);
  assert.equal(homeRes.status, 200);
  assert.match(homeRes.headers.get('content-security-policy') ?? '', /script-src 'none'/);
  const homeHtml = await homeRes.text();
  assert.match(homeHtml, /href="\/ontology\/kinyu-hojin-map"/);

  // ADR 0031 D1: worker/wrangler.jsonc Durable Object bindings untouched (3 existing)
  const wranglerRaw = fs.readFileSync(path.resolve('worker/wrangler.jsonc'), 'utf8');
  const doBindings = [...wranglerRaw.matchAll(/"class_name":\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(doBindings, ['AgentIdLedger', 'FoundryScenarioRevision', 'FoundryDatasetRevision']);
});
