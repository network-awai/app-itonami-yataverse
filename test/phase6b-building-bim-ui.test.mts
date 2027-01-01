// AWAI-5109: Phase 6B tests — strict single-building scale-gated lazy BIM loader,
// deep-link & focus auto-resolution, Wiki deep-links, 3D storey slice & MEP placement math,
// 8 Client Web Worker SQL tables + 2 curated presets (0 server SQL calls),
// 3 compound building proposalOnly Vertex scenarios, and browser hygiene gates.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import { BUILDING_BIM_LIFECYCLE_MANIFEST } from '../ontology/sub-earth/building-bim-lifecycle-manifest.mts';
import {
  BUILDING_BIM_WIKI_FEATURED_ANCHORS,
  PHASE6_PILOT_BUILDING_IDS,
  type BuildingsIndexPayload,
  type SingleBuildingBimPackPayload,
} from '../ontology/sub-earth/building-bim-lifecycle-ontology.mts';
import { computeDeterministicPhase6BuildingPacks } from '../scripts/sub-earth-phase6-bim-ingest.mts';
import {
  BIM_STOREY_FILTER_IDS,
  PHASE6B_MURAKUMO_UI_PROMPT_SHA256,
  clearBuildingBimLoaderCache,
  computeBimMepPlacements,
  filterBimStoreysBySlice,
  loadBuildingBimApi,
  loadBuildingLifecycleApi,
  loadBuildingsIndexForScale,
  loadSingleBuildingBimPack,
  parseBuildingParam,
  resolvePilotBuildingIdFromFocus,
  resolveSameOriginBuildingBimApiUrl,
  resolveSameOriginBuildingLifecycleApiUrl,
  resolveSameOriginBuildingsIndexUrl,
  resolveWikiBuildingDeepLink,
  scaleFootprintAroundCenter,
  shouldFetchBuildingsIndexForBand,
} from '../web/src/earth-map/building-bim-loader.mts';
import {
  BUILDING_BIM_SQL_PRESETS,
  BUILDING_BIM_SQL_TABLES,
  materializeBuildingBimSqlTables,
} from '../web/src/sql-worker/building-bim-datasets.mts';
import {
  openGeoDatasetSnapshot,
  runClientSqlOnCatalogDatasets,
} from '../web/src/sql-worker/client-sql-engine.mts';
import {
  evaluateSubEarthVertexWhatIf,
  isBuildingVertexScenario,
  parseSubEarthVertexParam,
} from '../web/src/earth-map/sub-earth-vertex-whatif.mts';

const built = computeDeterministicPhase6BuildingPacks();

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function makePackFetchSpy() {
  const seenUrls: string[] = [];
  const byUrl = new Map<string, Uint8Array>();
  for (const p of built.buildingPacks) {
    byUrl.set(p.url, p.gzipBytes);
  }
  const idxBody = {
    ok: true,
    basisCid: BUILDING_BIM_LIFECYCLE_MANIFEST.indexBlock.cid,
    ...(built.indexBlock.payload as BuildingsIndexPayload),
  };
  const fetchImpl = (async (input: string | URL) => {
    const u = String(input);
    seenUrls.push(u);
    if (u.endsWith('/ontology/v1/sub-earth/buildings-index')) {
      return new Response(JSON.stringify(idxBody), { status: 200 });
    }
    const bimMatch = /\/ontology\/v1\/sub-earth\/building-bim\/([a-z0-9-]+)$/.exec(u);
    if (bimMatch) {
      const p = built.buildingPacks.find((x) => x.buildingId === bimMatch[1]);
      if (!p) return new Response('{}', { status: 404 });
      return new Response(JSON.stringify({ ok: true, basisCid: p.cid, ...(p.payload as SingleBuildingBimPackPayload) }), { status: 200 });
    }
    const lifeMatch = /\/ontology\/v1\/sub-earth\/building-lifecycle\/([a-z0-9-]+)$/.exec(u);
    if (lifeMatch) {
      const p = built.buildingPacks.find((x) => x.buildingId === lifeMatch[1]);
      if (!p) return new Response('{}', { status: 404 });
      return new Response(JSON.stringify({ ok: true, basisCid: p.cid, containsRawContractText: false, buildingId: p.buildingId }), { status: 200 });
    }
    const gz = byUrl.get(u);
    if (gz) return new Response(Buffer.from(gz), { status: 200 });
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;

  return {
    seenUrls,
    io: {
      fetchImpl,
      decompressGzip: async (b: Uint8Array) => new Uint8Array(zlib.gunzipSync(b)),
      sha256Hex: async (b: Uint8Array) => sha256Hex(b),
    },
  };
}

test('1. Strict single-building lazy LOD: L4..L-1.5 = 0 fetches, L-2 = index only, L-2.5..L-3 = 1 building only & tamper fails closed', async () => {
  clearBuildingBimLoaderCache();
  assert.match(PHASE6B_MURAKUMO_UI_PROMPT_SHA256, /^[0-9a-f]{64}$/);

  assert.equal(resolveSameOriginBuildingsIndexUrl(''), '/ontology/v1/sub-earth/buildings-index');
  assert.equal(
    resolveSameOriginBuildingBimApiUrl('marunouchi-building', ''),
    '/ontology/v1/sub-earth/building-bim/marunouchi-building',
  );
  assert.equal(
    resolveSameOriginBuildingLifecycleApiUrl('jp-tower-kitte', ''),
    '/ontology/v1/sub-earth/building-lifecycle/jp-tower-kitte',
  );
  assert.throws(() => resolveSameOriginBuildingsIndexUrl('https://evil.example'));
  assert.throws(() => resolveSameOriginBuildingsIndexUrl('http://yataverse.com'));
  assert.throws(() => resolveSameOriginBuildingsIndexUrl('https://localhost:8788'));

  const { seenUrls, io } = makePackFetchSpy();

  // L4..L-1.5 -> 0 fetches for both index and packs
  for (const band of ['L4', 'L3', 'L2', 'L1', 'L0.5', 'L0', 'L-0.5', 'L-1', 'L-1.5'] as const) {
    assert.equal(shouldFetchBuildingsIndexForBand(band), false);
    const idx = await loadBuildingsIndexForScale({ band, ...io });
    assert.equal(idx.fetched, false);
    assert.equal(idx.index, null);
    const pack = await loadSingleBuildingBimPack({ band, buildingId: 'marunouchi-building', ...io });
    assert.equal(pack.fetched, false);
    assert.equal(pack.pack, null);
  }
  assert.equal(seenUrls.length, 0);

  // L-2 -> index ONLY, 0 building packs!
  assert.equal(shouldFetchBuildingsIndexForBand('L-2'), true);
  const idxL2 = await loadBuildingsIndexForScale({ band: 'L-2', ...io });
  assert.equal(idxL2.fetched, true);
  assert.equal(idxL2.verified, true);
  assert.equal(idxL2.index?.buildings.length, 3);
  const packL2 = await loadSingleBuildingBimPack({ band: 'L-2', buildingId: 'marunouchi-building', ...io });
  assert.equal(packL2.fetched, false);
  assert.equal(packL2.pack, null);
  assert.deepEqual(seenUrls, ['/ontology/v1/sub-earth/buildings-index']);

  // L-2.5 with NO building selected -> 0 pack fetches
  seenUrls.length = 0;
  const packNone = await loadSingleBuildingBimPack({ band: 'L-2.5', buildingId: null, ...io });
  assert.equal(packNone.fetched, false);
  assert.equal(seenUrls.length, 0);

  // L-2.5 with marunouchi-building selected -> ONLY Marunouchi /ipfs/<cid>
  const maru = await loadSingleBuildingBimPack({ band: 'L-2.5', buildingId: 'marunouchi-building', ...io });
  assert.equal(maru.fetched, true);
  assert.equal(maru.verified, true);
  assert.equal(maru.pack?.buildingId, 'marunouchi-building');
  assert.deepEqual(seenUrls, [BUILDING_BIM_LIFECYCLE_MANIFEST.buildingPacks[0]!.url]);

  // Switch to jp-tower-kitte at L-3 -> ONLY JP Tower /ipfs/<cid>
  seenUrls.length = 0;
  const kitte = await loadSingleBuildingBimPack({ band: 'L-3', buildingId: 'jp-tower-kitte', ...io });
  assert.equal(kitte.fetched, true);
  assert.equal(kitte.verified, true);
  assert.equal(kitte.pack?.buildingId, 'jp-tower-kitte');
  assert.deepEqual(seenUrls, [BUILDING_BIM_LIFECYCLE_MANIFEST.buildingPacks[1]!.url]);

  // Tampered compressed SHA-256 fails closed
  await assert.rejects(
    () => loadSingleBuildingBimPack({
      band: 'L-2.5',
      buildingId: 'grantokyo-north-tower',
      fetchImpl: io.fetchImpl,
      decompressGzip: io.decompressGzip,
      sha256Hex: async () => '0'.repeat(64),
    }),
    /bim-compressed-sha256-mismatch/,
  );

  // API helpers validate basisCid & containsRawContractText === false
  const bimApi = await loadBuildingBimApi('marunouchi-building', { fetchImpl: io.fetchImpl });
  assert.equal(bimApi.buildingId, 'marunouchi-building');
  const lifeApi = await loadBuildingLifecycleApi('jp-tower-kitte', { fetchImpl: io.fetchImpl });
  assert.equal(lifeApi.containsRawContractText, false);

  // Reject index that embeds full BIM
  const badIdxFetch = (async () => new Response(JSON.stringify({
    ...(built.indexBlock.payload as BuildingsIndexPayload),
    buildings: (built.indexBlock.payload as BuildingsIndexPayload).buildings.map((b) => ({
      ...b,
      bimElements: [],
    })),
  }), { status: 200 })) as unknown as typeof fetch;
  await assert.rejects(
    () => loadBuildingsIndexForScale({ band: 'L-2', fetchImpl: badIdxFetch }),
    /buildings-index-policy-violation/,
  );
});

test('2. Deep-link, Phase 4 focus auto-resolution & all 6 Wiki building anchor links', () => {
  assert.equal(parseBuildingParam('?scale=L-2.5&building=marunouchi-building'), 'marunouchi-building');
  assert.equal(parseBuildingParam('?scale=L-3&building=jp-tower-kitte'), 'jp-tower-kitte');
  assert.equal(parseBuildingParam('', '#/ontology/map?scale=L-2.5&building=grantokyo-north-tower'), 'grantokyo-north-tower');
  assert.equal(
    parseBuildingParam('?scale=L-2.5&focus=ri.ontology.yataverse.sub-earth.bldg-marubiru'),
    'marunouchi-building',
  );
  assert.equal(
    resolvePilotBuildingIdFromFocus('ri.ontology.yataverse.sub-earth.bldg-jp-tower-kitte'),
    'jp-tower-kitte',
  );
  assert.equal(
    resolvePilotBuildingIdFromFocus('ri.ontology.yataverse.sub-earth.bldg-grantokyo-north'),
    'grantokyo-north-tower',
  );
  assert.equal(resolvePilotBuildingIdFromFocus('ri.ontology.yataverse.sub-earth.bldg-other'), null);

  assert.equal(BUILDING_BIM_WIKI_FEATURED_ANCHORS.length, 6);
  for (const anchor of BUILDING_BIM_WIKI_FEATURED_ANCHORS) {
    const href = resolveWikiBuildingDeepLink(anchor.primaryKey);
    assert.match(href, /^\/ontology\/map\?scale=L-2\.5&building=(marunouchi-building|jp-tower-kitte|grantokyo-north-tower)$/);
  }
  assert.equal(resolveWikiBuildingDeepLink('jp-tower-kitte-bim'), '/ontology/map?scale=L-2.5&building=jp-tower-kitte');
  assert.equal(resolveWikiBuildingDeepLink('grantokyo-north-tower-bim'), '/ontology/map?scale=L-2.5&building=grantokyo-north-tower');
});

test('3. 3D storey slice filtering & non-overlapping MEP equipment placements inside building envelope', () => {
  assert.equal(BIM_STOREY_FILTER_IDS.length, 6);
  const maru = built.buildingPacks.find((b) => b.buildingId === 'marunouchi-building')!.payload as SingleBuildingBimPackPayload;
  assert.equal(filterBimStoreysBySlice(maru.bimStoreys, 'all').length, 5);
  for (const tier of ['underground', 'podium-retail', 'mechanical-transfer', 'office-tower', 'rooftop-mech'] as const) {
    const filtered = filterBimStoreysBySlice(maru.bimStoreys, tier);
    assert.equal(filtered.length, 1, tier);
    assert.equal(filtered[0]!.tierKind, tier);
  }

  const allMep = computeBimMepPlacements(maru, 'all');
  assert.equal(allMep.length, 8);
  const underMep = computeBimMepPlacements(maru, 'underground');
  assert.ok(underMep.some((p) => p.asset.category === 'cubicle-power' && p.isUnderground));
  assert.ok(underMep.some((p) => p.asset.category === 'backup-generator' && p.isUnderground));
  const roofMep = computeBimMepPlacements(maru, 'rooftop-mech');
  assert.ok(roofMep.some((p) => p.asset.category === 'hvac-chiller' && !p.isUnderground));

  // Verify no two MEP placements collapse onto identical coordinates
  const coords = new Set(allMep.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`));
  assert.equal(coords.size, allMep.length);

  // Subtle setback scaling preserves vertex count & center
  const scaled = scaleFootprintAroundCenter(maru.footprint, maru.lon, maru.lat, 0.84);
  assert.equal(scaled.length, maru.footprint.length);
  assert.ok(Math.abs(scaled[0]![0] - maru.lon) < Math.abs(maru.footprint[0]![0] - maru.lon));
});

test('4. 8 Client Web Worker SQL tables & 2 curated 8-hop / 3-tier E2EE presets (serverSqlCalls === 0)', () => {
  assert.equal(BUILDING_BIM_SQL_TABLES.length, 8);
  const empty = materializeBuildingBimSqlTables({});
  for (const t of BUILDING_BIM_SQL_TABLES) assert.equal(empty[t].length, 0);

  const kitte = built.buildingPacks.find((b) => b.buildingId === 'jp-tower-kitte')!.payload as SingleBuildingBimPackPayload;
  const snap = openGeoDatasetSnapshot({ buildingBimPack: kitte });

  for (const t of BUILDING_BIM_SQL_TABLES) {
    const res = runClientSqlOnCatalogDatasets({ tables: snap.tables, basisCid: snap.basisCid }, `SELECT * FROM ${t} LIMIT 5`);
    assert.equal(res.telemetry.serverSqlCalls, 0);
    assert.ok(res.rowCount > 0, `Table ${t} must contain rows`);
  }

  // Preset 1: 8-Hop BIM -> MEP -> UNSPSC -> NTA -> Inspection -> Contract -> Insurance -> LawId
  assert.equal(BUILDING_BIM_SQL_PRESETS.length, 2);
  const p8 = runClientSqlOnCatalogDatasets({ tables: snap.tables, basisCid: snap.basisCid }, BUILDING_BIM_SQL_PRESETS[0]!.sql);
  assert.equal(p8.telemetry.serverSqlCalls, 0);
  assert.equal(p8.rowCount, 8);
  assert.ok(p8.rows[0]!.inspection_overdue === true, 'Overdue elevator should sort first');
  assert.equal(p8.rows[0]!.law_id, '325AC0000000201');
  assert.equal(p8.rows[0]!.excludes_uninspected_equipment, true);

  // Preset 2: 3-Tier Contract Visibility Boundary & Insurance PML (0 raw contract text)
  const p3 = runClientSqlOnCatalogDatasets({ tables: snap.tables, basisCid: snap.basisCid }, BUILDING_BIM_SQL_PRESETS[1]!.sql);
  assert.equal(p3.telemetry.serverSqlCalls, 0);
  assert.ok(p3.rowCount >= 7);
  for (const row of p3.rows) {
    assert.equal(row.contains_raw_contract_text, false);
    assert.equal(row.public_summary_only, true);
  }
  const e2eeRows = p3.rows.filter((r) => r.visibility_tier === 'private-e2ee');
  assert.ok(e2eeRows.length >= 2);
  for (const r of e2eeRows) {
    assert.ok(String(r.dek_key_ref).startsWith('kagitaba://'));
    assert.ok(String(r.private_pack_cid).includes('snapshot-v2-private-packs'));
  }
});

test('5. Compound Building proposalOnly Vertex What-if (all 3 scenarios across all 3 pilot buildings)', () => {
  assert.equal(parseSubEarthVertexParam('?vertex=building-flood-substation-bi'), 'building-flood-substation-bi');
  assert.equal(parseSubEarthVertexParam('?vertex=building-elevator-recall-art12'), 'building-elevator-recall-art12');
  assert.equal(parseSubEarthVertexParam('?vertex=building-zeb-retrofit-valuation'), 'building-zeb-retrofit-valuation');
  assert.equal(isBuildingVertexScenario('building-flood-substation-bi'), true);
  assert.equal(isBuildingVertexScenario('roadwork-art77'), false);

  for (const bId of PHASE6_PILOT_BUILDING_IDS) {
    const pack = built.buildingPacks.find((b) => b.buildingId === bId)!.payload as SingleBuildingBimPackPayload;

    const flood = evaluateSubEarthVertexWhatIf({
      scenarioId: 'building-flood-substation-bi',
      graph: null,
      buildingBimPack: pack,
    });
    assert.equal(flood.proposalOnly, true);
    assert.equal(flood.grantsAuthority, false);
    assert.equal(flood.dataEqualsAuthority, false);
    assert.equal(flood.buildingWhatIf?.riskLevel, 'critical');
    assert.deepEqual(flood.buildingWhatIf?.highlightedStoreyTiers, ['underground']);
    const floodLaws = new Set(flood.governingStatutes.map((s) => s.lawId));
    for (const law of ['323AC1000000186', '339AC0000000170', '129AC0000000089']) {
      assert.ok(floodLaws.has(law), `${bId} missing ${law}`);
    }

    const elev = evaluateSubEarthVertexWhatIf({
      scenarioId: 'building-elevator-recall-art12',
      graph: null,
      buildingBimPack: pack,
    });
    assert.equal(elev.proposalOnly, true);
    assert.equal(elev.grantsAuthority, false);
    assert.ok(elev.buildingWhatIf?.highlightedEquipmentCategories.includes('elevator'));
    assert.ok((elev.buildingWhatIf?.insuranceExclusionWarnings.length ?? 0) > 0);
    if (bId === 'jp-tower-kitte') {
      assert.equal(elev.buildingWhatIf?.riskLevel, 'critical');
    }
    assert.ok(elev.governingStatutes.some((s) => s.lawId === '325AC0000000201'));
    assert.ok(elev.governingStatutes.some((s) => s.lawId === '129AC0000000089'));

    const zeb = evaluateSubEarthVertexWhatIf({
      scenarioId: 'building-zeb-retrofit-valuation',
      graph: null,
      buildingBimPack: pack,
    });
    assert.equal(zeb.proposalOnly, true);
    assert.equal(zeb.grantsAuthority, false);
    assert.ok(zeb.governingStatutes.some((s) => s.lawId === '354AC0000000049'));
    assert.ok(zeb.governingStatutes.some((s) => s.lawId === '343AC0000000097'));
  }
});

test('6. Browser source hygiene: zero node:*, zero dangerouslySetInnerHTML, zero unicode escapes, zero external hosts, zero private repo refs', () => {
  const files = [
    'web/src/earth-map/building-bim-loader.mts',
    'web/src/earth-map/BuildingBimDrawer.tsx',
    'web/src/earth-map/SubEarthTokyoScene.tsx',
    'web/src/earth-map/EarthMapView.tsx',
    'web/src/earth-map/sub-earth-vertex-whatif.mts',
    'web/src/sql-worker/building-bim-datasets.mts',
    'web/src/sql-worker/geo-snapshot.mts',
    'web/src/sql-worker/client-sql-engine.mts',
    'web/src/sql-worker/sql-worker-entry.ts',
    'web/src/wiki/ObjectWikiApp.tsx',
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(content), rel + ' must not import node:*');
    assert.ok(!content.includes('dangerouslySetInnerHTML'), rel + ' must not use dangerouslySetInnerHTML');
    assert.ok(!/\\u[0-9a-fA-F]{4}/.test(content), rel + ' must not contain literal unicode escapes');
    assert.ok(
      !/tile\.openstreetmap\.org|basemaps\.cartocdn\.com|mapbox\.com|maps\.googleapis\.com|www\.jma\.go\.jp|laws\.e-gov\.go\.jp|gbiz\.go\.jp|unpkg\.com|cdn\.jsdelivr\.net/.test(content),
      rel + ' must not reference external browser hosts',
    );
    assert.ok(
      !/network-awai-apex|west-manifest|cloud-itonami\/itonami(?!-lib)/.test(content),
      rel + ' must not reference private repos',
    );
  }
});
