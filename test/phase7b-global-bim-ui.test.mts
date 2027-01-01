// AWAI-5134: Phase 7B tests — Worldwide 6 Flagship Cities + 195-Country Continuous Zoom,
// strict single-region / single-building lazy LOD (L4..L0 = 0 fetches; NYC loads ONLY NYC
// leaving 5 other cities at 0 B; Berlin/Cairo/Sao Paulo resolve global-195-fallback),
// worldwide 8-hop Client Web Worker SQL (0 server SQL calls, gleif_lei & jurisdiction),
// multi-jurisdiction compound proposalOnly Vertex What-if, Object Wiki deep-links,
// and public-repo browser hygiene gates.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import { GLOBAL_BUILDING_TWIN_MANIFEST } from '../ontology/sub-earth/global-building-twin-manifest.mts';
import {
  GLOBAL_BUILDING_WIKI_FEATURED_ANCHORS,
  GLOBAL_FALLBACK_REGION_ID,
  GLOBAL_INTERNATIONAL_REGION_IDS,
  isValidGleifLei,
  resolveGlobalRegionForPoint,
  type GlobalRegionPackPayload,
} from '../ontology/sub-earth/global-building-twin-ontology.mts';
import { computeDeterministicPhase7GlobalBlocks } from '../scripts/sub-earth-phase7-global-ingest.mts';
import { computeDeterministicPhase6BuildingPacks } from '../scripts/sub-earth-phase6-bim-ingest.mts';
import type { SingleBuildingBimPackPayload } from '../ontology/sub-earth/building-bim-lifecycle-ontology.mts';
import {
  GLOBAL_BUILDING_SHORT_LABELS,
  GLOBAL_CITY_UI_DESCRIPTORS,
  GLOBAL_SWITCHER_ORDER,
  PHASE7B_MURAKUMO_UI_PROMPT_SHA256,
  buildCityGridPaths,
  buildCityUrbanContextBlocks,
  clearGlobalRegionLoaderCache,
  computeBuildingHeroCamera,
  computeUnifiedBimMepPlacements,
  loadGlobal195CountriesBridge,
  loadGlobalRegionBuildingsIndex,
  loadGlobalRegionWeather,
  loadGlobalSingleBuildingBim,
  normalizeGlobalBuildingToUnified,
  normalizeTokyoPackToUnified,
  parseGlobalBuildingParam,
  parseGlobalRegionParam,
  resolveGlobalWikiDeepLink,
  resolveSameOriginGlobalBuildingBimApiUrl,
  resolveSameOriginGlobalBuildingLifecycleApiUrl,
  resolveSameOriginGlobalRegionIndexUrl,
  resolveSameOriginGlobalWeatherUrl,
  shouldFetchGlobalBimForBand,
  shouldFetchGlobalRegionForBand,
} from '../web/src/earth-map/global-region-loader.mts';
import {
  GLOBAL_BIM_SQL_PRESETS,
  GLOBAL_BIM_SQL_TABLES,
  materializeBuildingBimSqlTables,
} from '../web/src/sql-worker/building-bim-datasets.mts';
import {
  openGeoDatasetSnapshot,
  runClientSqlOnCatalogDatasets,
} from '../web/src/sql-worker/client-sql-engine.mts';
import {
  evaluateSubEarthVertexWhatIf,
  isBuildingVertexScenario,
  isGlobalVertexScenario,
  parseSubEarthVertexParam,
} from '../web/src/earth-map/sub-earth-vertex-whatif.mts';

const built7 = computeDeterministicPhase7GlobalBlocks();
const built6 = computeDeterministicPhase6BuildingPacks();

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function makeGlobalFetchSpy() {
  const seenUrls: string[] = [];
  const blockByUrl = new Map<string, Uint8Array>();
  blockByUrl.set(built7.regionsManifestBlock.url, built7.regionsManifestBlock.gzipBytes);
  blockByUrl.set(built7.countriesBridgeBlock.url, built7.countriesBridgeBlock.gzipBytes);
  for (const rp of built7.regionPacks) {
    blockByUrl.set(rp.url, rp.gzipBytes);
  }

  const fetchImpl = (async (input: string | URL) => {
    const u = String(input);
    seenUrls.push(u);

    const idxMatch = /\/ontology\/v1\/sub-earth\/region\/([a-z0-9-]+)\/buildings-index$/.exec(u);
    if (idxMatch) {
      const rId = idxMatch[1]!;
      const rp = built7.regionPacks.find((x) => x.regionId === rId);
      if (!rp) return new Response('{}', { status: 404 });
      const payload = rp.payload as GlobalRegionPackPayload;
      return new Response(JSON.stringify({
        ok: true,
        regionId: rId,
        basisCid: rp.cid,
        basisUrl: rp.url,
        embedsFullBim: false,
        containsNaturalPersonPii: false,
        containsRawContractText: false,
        buildingCount: payload.buildingsIndex.length,
        buildings: payload.buildingsIndex,
      }), { status: 200 });
    }

    const weatherMatch = /\/ontology\/v1\/sub-earth\/global-weather\/([a-z0-9-]+)(?:\?mode=(live|pinned))?$/.exec(u);
    if (weatherMatch) {
      const rId = weatherMatch[1]!;
      const rp = built7.regionPacks.find((x) => x.regionId === rId);
      if (!rp) return new Response('{}', { status: 404 });
      const payload = rp.payload as GlobalRegionPackPayload;
      return new Response(JSON.stringify({
        ok: true,
        regionId: rId,
        freshness: 'live-open-meteo-edge',
        observedAt: payload.weatherBaseline.observedAt,
        externalBrowserHostsRequired: [],
        weather: payload.weatherBaseline,
      }), { status: 200 });
    }

    const gz = blockByUrl.get(u);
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

test('1. Strict worldwide zero-waste lazy LOD: L4..L0 = 0 fetches; NYC loads ONLY NYC (5 cities 0 B); 195-fallback loads ONLY 3.5 KiB bridge', async () => {
  clearGlobalRegionLoaderCache();
  assert.match(PHASE7B_MURAKUMO_UI_PROMPT_SHA256, /^[0-9a-f]{64}$/);
  assert.equal(GLOBAL_SWITCHER_ORDER.length, 7);
  assert.equal(Object.keys(GLOBAL_BUILDING_SHORT_LABELS).length, 18);

  // Same-origin URL guards reject external / non-HTTPS / loopback hosts
  assert.equal(
    resolveSameOriginGlobalRegionIndexUrl('us-nyc-midtown', ''),
    '/ontology/v1/sub-earth/region/us-nyc-midtown/buildings-index',
  );
  assert.equal(
    resolveSameOriginGlobalWeatherUrl('gb-london-city', 'live', ''),
    '/ontology/v1/sub-earth/global-weather/gb-london-city',
  );
  assert.equal(
    resolveSameOriginGlobalBuildingBimApiUrl('fr-paris-ladefense', 'tour-first', ''),
    '/ontology/v1/sub-earth/region/fr-paris-ladefense/building-bim/tour-first',
  );
  assert.equal(
    resolveSameOriginGlobalBuildingLifecycleApiUrl('au-sydney-cbd', 'salesforce-tower-sydney', ''),
    '/ontology/v1/sub-earth/region/au-sydney-cbd/building-lifecycle/salesforce-tower-sydney',
  );
  assert.throws(() => resolveSameOriginGlobalRegionIndexUrl('us-nyc-midtown', 'https://evil.example'));
  assert.throws(() => resolveSameOriginGlobalWeatherUrl('us-nyc-midtown', 'live', 'http://yataverse.com'));
  assert.throws(() => resolveSameOriginGlobalWeatherUrl('us-nyc-midtown', 'live', 'https://127.0.0.1:8788'));

  const { seenUrls, io } = makeGlobalFetchSpy();

  // L4..L0 -> ZERO fetches across all endpoints
  for (const band of ['L4', 'L3', 'L2', 'L1', 'L0.5', 'L0'] as const) {
    assert.equal(shouldFetchGlobalRegionForBand(band), false);
    assert.equal(shouldFetchGlobalBimForBand(band), false);
    const idx = await loadGlobalRegionBuildingsIndex({ band, regionId: 'us-nyc-midtown', ...io });
    assert.equal(idx.fetched, false);
    const wx = await loadGlobalRegionWeather({ band, regionId: 'us-nyc-midtown', fetchImpl: io.fetchImpl });
    assert.equal(wx.fetched, false);
    const bldg = await loadGlobalSingleBuildingBim({ band, regionId: 'us-nyc-midtown', buildingId: 'one-world-trade-center', ...io });
    assert.equal(bldg.fetched, false);
    const fb = await loadGlobal195CountriesBridge({ band, ...io });
    assert.equal(fb.fetched, false);
  }
  assert.equal(seenUrls.length, 0, 'L4..L0 must make ZERO global region/BIM/weather fetches');

  // L-2 entering NYC -> ONLY NYC buildings-index + NYC global-weather (0 BIM pack, 0 bytes for 5 other cities!)
  const nycIdx = await loadGlobalRegionBuildingsIndex({ band: 'L-2', regionId: 'us-nyc-midtown', ...io });
  assert.equal(nycIdx.fetched, true);
  assert.equal(nycIdx.index?.buildings.length, 3);
  const nycWx = await loadGlobalRegionWeather({ band: 'L-2', regionId: 'us-nyc-midtown', fetchImpl: io.fetchImpl });
  assert.equal(nycWx.fetched, true);
  assert.equal(nycWx.data?.freshness, 'live-open-meteo-edge');
  assert.deepEqual(nycWx.data?.externalBrowserHostsRequired, []);
  const nycBimL2 = await loadGlobalSingleBuildingBim({ band: 'L-2', regionId: 'us-nyc-midtown', buildingId: 'one-world-trade-center', ...io });
  assert.equal(nycBimL2.fetched, false, 'L-2 must NOT fetch full BIM pack');
  assert.deepEqual(seenUrls, [
    '/ontology/v1/sub-earth/region/us-nyc-midtown/buildings-index',
    '/ontology/v1/sub-earth/global-weather/us-nyc-midtown',
  ]);

  // L-2.5 selecting One WTC -> fetches ONLY NYC's verified /ipfs/<cid> pack (0 bytes for Tokyo/London/Paris/SG/Sydney!)
  seenUrls.length = 0;
  const owtc = await loadGlobalSingleBuildingBim({ band: 'L-2.5', regionId: 'us-nyc-midtown', buildingId: 'one-world-trade-center', ...io });
  assert.equal(owtc.fetched, true);
  assert.equal(owtc.verified, true);
  assert.equal(owtc.building?.buildingId, 'one-world-trade-center');
  assert.equal(owtc.building?.heightMeters, 541.3);
  const nycPin = GLOBAL_BUILDING_TWIN_MANIFEST.regionPacks.find((p) => p.regionId === 'us-nyc-midtown')!;
  assert.deepEqual(seenUrls, [nycPin.url]);

  // Tampered SHA-256 fails closed
  await assert.rejects(
    () => loadGlobalSingleBuildingBim({
      band: 'L-2.5',
      regionId: 'gb-london-city',
      buildingId: '22-bishopsgate',
      fetchImpl: io.fetchImpl,
      decompressGzip: io.decompressGzip,
      sha256Hex: async () => '0'.repeat(64),
    }),
    /global-compressed-sha256-mismatch/,
  );

  // Mismatched city/building fails closed
  await assert.rejects(
    () => loadGlobalSingleBuildingBim({
      band: 'L-2.5',
      regionId: 'us-nyc-midtown',
      buildingId: '22-bishopsgate',
      ...io,
    }),
    /global-building-region-mismatch/,
  );

  // Non-flagship coordinates (Berlin / Cairo / Sao Paulo) resolve global-195-fallback and load ONLY 3.5 KiB bridge!
  for (const [lat, lon] of [[52.52, 13.405], [30.0444, 31.2357], [-23.5505, -46.6333]] as const) {
    const routed = resolveGlobalRegionForPoint({ lat, lon, scale: 'L-2' });
    assert.equal(routed.activeRegionId, GLOBAL_FALLBACK_REGION_ID);
    assert.equal(routed.matchedKind, 'global-195-fallback');
  }
  seenUrls.length = 0;
  const bridge = await loadGlobal195CountriesBridge({ band: 'L-2', ...io });
  assert.equal(bridge.fetched, true);
  assert.equal(bridge.verified, true);
  assert.equal(bridge.bridge?.countryCount, 195);
  assert.deepEqual(seenUrls, [GLOBAL_BUILDING_TWIN_MANIFEST.countriesBridgeBlock.url]);
});

test('2. URL deep-link parsing (Phase 7B + Phase 6B Tokyo backward compatibility) & sekai-tatemono-bim Wiki deep-links', () => {
  // Phase 7B explicit region + building
  assert.equal(parseGlobalRegionParam('?region=us-nyc-midtown&scale=L-2.5&building=one-world-trade-center'), 'us-nyc-midtown');
  assert.equal(parseGlobalBuildingParam('?region=us-nyc-midtown&scale=L-2.5&building=one-world-trade-center'), 'one-world-trade-center');
  assert.equal(parseGlobalRegionParam('?region=gb-london-city&scale=L-3&building=22-bishopsgate'), 'gb-london-city');
  assert.equal(parseGlobalRegionParam('?region=global-195-fallback&scale=L-2'), 'global-195-fallback');
  // Building-only auto-infers region
  assert.equal(parseGlobalRegionParam('?scale=L-2.5&building=tour-first'), 'fr-paris-ladefense');
  assert.equal(parseGlobalRegionParam('?scale=L-2.5&building=capitaspring'), 'sg-singapore-marina');
  assert.equal(parseGlobalRegionParam('?scale=L-2.5&building=salesforce-tower-sydney'), 'au-sydney-cbd');
  // Phase 6B Tokyo backward compatibility
  assert.equal(parseGlobalRegionParam('?scale=L-2.5&building=marunouchi-building'), 'jp-tokyo-marunouchi');
  assert.equal(parseGlobalBuildingParam('?scale=L-2.5&building=marunouchi-building'), 'marunouchi-building');
  assert.equal(parseGlobalRegionParam(''), 'jp-tokyo-marunouchi');

  // All 7 Phase 7A Wiki anchors + extra alias anchors resolve to clean /ontology/map deep-links
  assert.equal(GLOBAL_BUILDING_WIKI_FEATURED_ANCHORS.length, 7);
  for (const a of GLOBAL_BUILDING_WIKI_FEATURED_ANCHORS) {
    const href = resolveGlobalWikiDeepLink(a.primaryKey);
    assert.ok(href.startsWith('/ontology/map?region='), a.primaryKey + ' -> ' + href);
  }
  assert.equal(
    resolveGlobalWikiDeepLink('one-world-trade-center-bim'),
    '/ontology/map?region=us-nyc-midtown&scale=L-2.5&building=one-world-trade-center',
  );
  assert.equal(
    resolveGlobalWikiDeepLink('22-bishopsgate-bim'),
    '/ontology/map?region=gb-london-city&scale=L-2.5&building=22-bishopsgate',
  );
  assert.equal(
    resolveGlobalWikiDeepLink('tour-first-bim'),
    '/ontology/map?region=fr-paris-ladefense&scale=L-2.5&building=tour-first',
  );
  assert.equal(
    resolveGlobalWikiDeepLink('mbfc-tower-3-bim'),
    '/ontology/map?region=sg-singapore-marina&scale=L-2.5&building=mbfc-tower-3',
  );
  assert.equal(
    resolveGlobalWikiDeepLink('salesforce-tower-sydney-bim'),
    '/ontology/map?region=au-sydney-cbd&scale=L-2.5&building=salesforce-tower-sydney',
  );
  assert.equal(
    resolveGlobalWikiDeepLink('global-195-country-fallback'),
    '/ontology/map?region=global-195-fallback&scale=L-2',
  );
  assert.equal(
    resolveGlobalWikiDeepLink('iso-19650-gleif-lei-crosswalk'),
    '/ontology/map?region=global-195-fallback&scale=L-2',
  );
});

test('3. Worldwide 8-Hop Client Web Worker SQL across ALL 6 flagship cities (serverSqlCalls === 0, gleif_lei & jurisdiction)', () => {
  assert.equal(GLOBAL_BIM_SQL_TABLES.length, 9);
  assert.ok(GLOBAL_BIM_SQL_TABLES.includes('global_regions'));
  assert.equal(GLOBAL_BIM_SQL_PRESETS.length, 3);

  // Query global_regions (6 flagship cities) even with no building selected
  const baseSnap = openGeoDatasetSnapshot({});
  const regRes = runClientSqlOnCatalogDatasets(
    { tables: baseSnap.tables, basisCid: baseSnap.basisCid },
    GLOBAL_BIM_SQL_PRESETS[2]!.sql,
  );
  assert.equal(regRes.telemetry.serverSqlCalls, 0);
  assert.equal(regRes.rowCount, 6);

  // Test 8-Hop Global SQL preset on EVERY international flagship city!
  for (const rId of GLOBAL_INTERNATIONAL_REGION_IDS) {
    const rp = built7.regionPacks.find((x) => x.regionId === rId)!.payload as GlobalRegionPackPayload;
    const bldg = rp.buildings[0]!;
    const snap = openGeoDatasetSnapshot({ globalBuildingRecord: bldg });

    for (const tbl of GLOBAL_BIM_SQL_TABLES) {
      const check = runClientSqlOnCatalogDatasets(
        { tables: snap.tables, basisCid: snap.basisCid },
        `SELECT * FROM ${tbl} LIMIT 5`,
      );
      assert.equal(check.telemetry.serverSqlCalls, 0);
      assert.ok(check.rowCount > 0, `${rId} table ${tbl} must have rows`);
    }

    const r8 = runClientSqlOnCatalogDatasets(
      { tables: snap.tables, basisCid: snap.basisCid },
      GLOBAL_BIM_SQL_PRESETS[0]!.sql,
    );
    assert.equal(r8.telemetry.serverSqlCalls, 0);
    assert.ok(r8.rowCount >= 6, `${rId} 8-hop SQL must return equipment rows`);
    for (const row of r8.rows) {
      assert.equal(row.jurisdiction, GLOBAL_CITY_UI_DESCRIPTORS[rId].jurisdiction);
      assert.equal(isValidGleifLei(row.gleif_lei), true, `${rId} invalid LEI ${String(row.gleif_lei)}`);
      assert.match(String(row.unspsc_code), /^\d{8}$/);
      assert.ok(String(row.statute_code).length > 0);
    }

    const rE2ee = runClientSqlOnCatalogDatasets(
      { tables: snap.tables, basisCid: snap.basisCid },
      GLOBAL_BIM_SQL_PRESETS[1]!.sql,
    );
    assert.equal(rE2ee.telemetry.serverSqlCalls, 0);
    for (const row of rE2ee.rows) {
      assert.equal(row.contains_raw_contract_text, false);
    }
    assert.ok(rE2ee.rows.some((r) => r.visibility_tier === 'private-e2ee' && String(r.dek_key_ref).startsWith('kagitaba://')));
  }

  // Verify Tokyo Phase 6B pack also hydrates cleanly with jurisdiction='JP'
  const tokyoPack = built6.buildingPacks[0]!.payload as SingleBuildingBimPackPayload;
  const tokyoTables = materializeBuildingBimSqlTables({ buildingBimPack: tokyoPack });
  assert.equal(tokyoTables.global_regions.length, 6);
  assert.equal(tokyoTables.bim_mep_equipment[0]!.jurisdiction, 'JP');
});

test('4. Multi-jurisdiction compound proposalOnly Vertex What-if across ALL 6 flagship jurisdictions', () => {
  assert.equal(parseSubEarthVertexParam('?vertex=hurricane-coastal-surge-bi'), 'hurricane-coastal-surge-bi');
  assert.equal(parseSubEarthVertexParam('?vertex=carbon-mandate-ll97-epbd'), 'carbon-mandate-ll97-epbd');
  assert.equal(parseSubEarthVertexParam('?vertex=elevator-recall-statutory-audit'), 'elevator-recall-statutory-audit');
  assert.equal(isGlobalVertexScenario('carbon-mandate-ll97-epbd'), true);
  assert.equal(isBuildingVertexScenario('hurricane-coastal-surge-bi'), true);

  for (const rId of GLOBAL_INTERNATIONAL_REGION_IDS) {
    const rp = built7.regionPacks.find((x) => x.regionId === rId)!.payload as GlobalRegionPackPayload;
    const bldg = rp.buildings[0]!;

    const surge = evaluateSubEarthVertexWhatIf({
      scenarioId: 'hurricane-coastal-surge-bi',
      graph: null,
      globalBuildingRecord: bldg,
      activeRegionId: rId,
    });
    assert.equal(surge.proposalOnly, true);
    assert.equal(surge.grantsAuthority, false);
    assert.equal(surge.dataEqualsAuthority, false);
    assert.deepEqual(surge.buildingWhatIf?.highlightedStoreyTiers, ['underground']);
    assert.equal(surge.buildingWhatIf?.jurisdiction, GLOBAL_CITY_UI_DESCRIPTORS[rId].jurisdiction);
    assert.ok(surge.governingStatutes.length >= 2);
    assert.ok(surge.affectedCorporates.length >= 2);

    const carbon = evaluateSubEarthVertexWhatIf({
      scenarioId: 'carbon-mandate-ll97-epbd',
      graph: null,
      globalBuildingRecord: bldg,
      activeRegionId: rId,
    });
    assert.equal(carbon.proposalOnly, true);
    assert.equal(carbon.grantsAuthority, false);
    assert.deepEqual(carbon.buildingWhatIf?.highlightedStoreyTiers, ['podium-retail', 'office-tower', 'rooftop-mech']);
    assert.ok(carbon.buildingWhatIf?.capexFormatted);

    const lift = evaluateSubEarthVertexWhatIf({
      scenarioId: 'elevator-recall-statutory-audit',
      graph: null,
      globalBuildingRecord: rp.buildings[1]!, // 2nd building has overdue elevator in every city
      activeRegionId: rId,
    });
    assert.equal(lift.proposalOnly, true);
    assert.equal(lift.grantsAuthority, false);
    assert.equal(lift.buildingWhatIf?.riskLevel, 'critical');
    assert.ok((lift.buildingWhatIf?.insuranceExclusionWarnings.length ?? 0) > 0);
  }

  // Tokyo delegation keeps parity
  const tokyoPack = built6.buildingPacks[0]!.payload as SingleBuildingBimPackPayload;
  const tokyoCarbon = evaluateSubEarthVertexWhatIf({
    scenarioId: 'carbon-mandate-ll97-epbd',
    graph: null,
    buildingBimPack: tokyoPack,
    activeRegionId: 'jp-tokyo-marunouchi',
  });
  assert.equal(tokyoCarbon.proposalOnly, true);
  assert.equal(tokyoCarbon.grantsAuthority, false);
  assert.equal(tokyoCarbon.buildingWhatIf?.jurisdiction, 'JP');
});

test('5. Unified 3D BIM normalization, adaptive hero camera framing (541m One WTC), city backdrops & MEP placement', () => {
  const nycPack = built7.regionPacks.find((x) => x.regionId === 'us-nyc-midtown')!.payload as GlobalRegionPackPayload;
  const owtc = nycPack.buildings[0]!;
  const unifiedOwtc = normalizeGlobalBuildingToUnified(owtc);
  assert.equal(unifiedOwtc.kind, 'global');
  assert.equal(unifiedOwtc.jurisdiction, 'US-NYC');
  const mep = computeUnifiedBimMepPlacements(unifiedOwtc, 'all');
  assert.ok(mep.length >= 6);
  const coords = new Set(mep.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`));
  assert.equal(coords.size, mep.length);

  // 541m One WTC zooms out more than 179m Marunouchi so tall skyscrapers never clip at top
  const camOwtc = computeBuildingHeroCamera({ lon: owtc.lon, lat: owtc.lat, heightMeters: owtc.heightMeters, band: 'L-2.5' });
  const tokyoPack = built6.buildingPacks[0]!.payload as SingleBuildingBimPackPayload;
  const unifiedTokyo = normalizeTokyoPackToUnified(tokyoPack);
  const camTokyo = computeBuildingHeroCamera({ lon: unifiedTokyo.lon, lat: unifiedTokyo.lat, heightMeters: unifiedTokyo.heightMeters, band: 'L-2.5' });
  assert.ok(camOwtc.zoom < camTokyo.zoom, '541m One WTC must frame wider than 179m Marunouchi');

  // City grid & urban context blocks work for all 5 international cities
  for (const rId of GLOBAL_INTERNATIONAL_REGION_IDS) {
    const rp = built7.regionPacks.find((x) => x.regionId === rId)!.payload as GlobalRegionPackPayload;
    assert.ok(buildCityGridPaths(rId).length >= 20, rId);
    assert.equal(buildCityUrbanContextBlocks(rp.buildingsIndex).length, 18, rId);
  }
});

test('6. Public-repo browser hygiene: zero node:*, zero external hosts, zero private repo refs, zero unicode escapes', () => {
  const files = [
    'web/src/earth-map/global-region-loader.mts',
    'web/src/earth-map/BuildingBimDrawer.tsx',
    'web/src/earth-map/SubEarthTokyoScene.tsx',
    'web/src/earth-map/EarthMapView.tsx',
    'web/src/earth-map/sub-earth-vertex-whatif.mts',
    'web/src/sql-worker/building-bim-datasets.mts',
    'web/src/sql-worker/sql-worker-entry.ts',
    'web/src/wiki/ObjectWikiApp.tsx',
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(content), rel + ' must not import node:*');
    assert.ok(!content.includes('dangerouslySetInnerHTML'), rel + ' must not use dangerouslySetInnerHTML');
    assert.ok(!/\\u[0-9a-fA-F]{4}/.test(content), rel + ' must not contain literal unicode escapes');
    assert.ok(
      !/tile\.openstreetmap\.org|basemaps\.cartocdn\.com|mapbox\.com|maps\.googleapis\.com|api\.open-meteo\.com|www\.jma\.go\.jp|laws\.e-gov\.go\.jp|gbiz\.go\.jp|unpkg\.com|cdn\.jsdelivr\.net/.test(content),
      rel + ' must not reference external browser hosts',
    );
    assert.ok(
      !/network-awai-apex|west-manifest|cloud-itonami\/itonami(?!-lib)/.test(content),
      rel + ' must not reference private repos',
    );
  }
});
