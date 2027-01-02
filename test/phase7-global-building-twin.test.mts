// AWAI-5133: Phase 7A tests — Worldwide 6 Flagship Cities (18 Total BIM Buildings),
// 195-Country Universal Bridge /ipfs Data Plane, Global Spatial Router APIs,
// ISO 17442 LEI / SIREN / ABN / SEC CIK / Companies House / ACRA UEN / NTA JCN validators,
// Murakumo Qwen4 promptSha256 & falsifiers, PII/E2EE fail-closed gates,
// SSRF-allowlisted regional live weather, 26th catalog domain (sekai-tatemono-bim),
// 7 global Object Wiki anchors, and public-repo source hygiene.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  PHASE7_GLOBAL_BIM_DECISION_ID,
  PHASE7_GLOBAL_BIM_OPTION_A,
  PHASE7_GLOBAL_BIM_OPTION_B,
  PHASE7_GLOBAL_BIM_OPTION_C,
  PHASE7_GLOBAL_BIM_SCOPE,
  phase7GlobalBuildingTwinDesignDecision,
  recomputePhase7GlobalBuildingTwinDesignDecision,
} from '../ontology/app-architecture/phase7-global-building-twin-decision.mts';
import {
  GLOBAL_195_BRIDGE_SCHEMA,
  GLOBAL_ALL_BUILDING_IDS,
  GLOBAL_BIM_MANIFEST_SCHEMA,
  GLOBAL_FALLBACK_REGION_ID,
  GLOBAL_FLAGSHIP_REGION_IDS,
  GLOBAL_FLAGSHIP_REGIONS,
  GLOBAL_INTERNATIONAL_BUILDING_IDS,
  GLOBAL_INTERNATIONAL_REGION_IDS,
  GLOBAL_REGIONS_MANIFEST_BLOCK_SCHEMA,
  MAX_GLOBAL_195_BRIDGE_GZIP_BYTES,
  MAX_GLOBAL_REGIONS_MANIFEST_GZIP_BYTES,
  MAX_GLOBAL_REGION_PACK_GZIP_BYTES,
  PHASE7_MURAKUMO_BIM_PROMPT_SHA256,
  assertAllowlistedOpenMeteoUrl,
  buildOpenMeteoCityUrl,
  evaluateGlobalCompoundWhatIf,
  isValidAustralianAbn,
  isValidFrenchSiren,
  isValidGleifLei,
  isValidNtaCorporateNumber,
  isValidSingaporeUen,
  isValidUkCompaniesHouseNumber,
  isValidUsSecCik,
  normalizeOpenMeteoCityWeather,
  resolveGlobalRegionForPoint,
  traverseGlobalBuildingLifecycleGraph,
  validateGlobal195Bridge,
  validateGlobalBuildingTwinManifest,
  validateGlobalCorporateIdentifier,
  validateGlobalEquipmentAsset,
  validateGlobalOwnerPiiAndCorporate,
  verifyGlobalBlockTwoPin,
  type Global195CountriesBridgePayload,
  type GlobalRegionPackPayload,
  type GlobalRegionsManifestPayload,
} from '../ontology/sub-earth/global-building-twin-ontology.mts';
import { GLOBAL_BUILDING_TWIN_MANIFEST } from '../ontology/sub-earth/global-building-twin-manifest.mts';
import {
  BUILDING_LIFECYCLE_DOMAINS,
  validateContractVisibilityBoundary,
  validatePhotoBimElement,
} from '../ontology/sub-earth/building-bim-lifecycle-ontology.mts';
import { BUILDING_BIM_LIFECYCLE_MANIFEST } from '../ontology/sub-earth/building-bim-lifecycle-manifest.mts';
import {
  GLOBAL_CORPS,
  computeDeterministicPhase7GlobalBlocks,
} from '../scripts/sub-earth-phase7-global-ingest.mts';
import { computeDeterministicPhase6BuildingPacks } from '../scripts/sub-earth-phase6-bim-ingest.mts';
import {
  DEFAULT_OFFLINE_JMA_WEATHER,
  buildDynamicMobilitySnapshot,
} from '../scripts/sub-earth-phase5-ingest.mts';
import {
  CROSS_DOMAIN_BRIDGES,
  DOMAIN_CATALOG,
  domainCatalogSummary,
  getDomainEntry,
} from '../ontology/catalog/domain-catalog.mts';
import { resolveWikiObject, searchWikiObjects } from '../ontology/wiki/object-wiki.mts';
import { clearSubEarthGraphCache } from '../worker/src/sub-earth.mts';
import { createDefaultOntologySnapshot } from '../src/ontology-viz.mts';

const built7 = computeDeterministicPhase7GlobalBlocks();
const built6 = computeDeterministicPhase6BuildingPacks();
const built5Snap = buildDynamicMobilitySnapshot(DEFAULT_OFFLINE_JMA_WEATHER);

function makeMemoryEdgeCache() {
  const map = new Map<string, { status: number; headers: Record<string, string>; body: string }>();
  return {
    hits: 0,
    puts: 0,
    async match(key: string): Promise<Response | undefined> {
      const hit = map.get(key);
      if (!hit) return undefined;
      this.hits += 1;
      return new Response(hit.body, { status: hit.status, headers: hit.headers });
    },
    async put(key: string, res: Response): Promise<void> {
      this.puts += 1;
      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => { headers[k] = v; });
      map.set(key, { status: res.status, headers, body: await res.text() });
    },
  };
}

function seedAllSubEarthBlocks(objects: Map<string, Buffer>) {
  objects.set('ipld/' + built7.regionsManifestBlock.cid, Buffer.from(built7.regionsManifestBlock.gzipBytes));
  objects.set('ipld/' + built7.countriesBridgeBlock.cid, Buffer.from(built7.countriesBridgeBlock.gzipBytes));
  for (const rp of built7.regionPacks) {
    objects.set('ipld/' + rp.cid, Buffer.from(rp.gzipBytes));
  }
  objects.set('ipld/' + built6.indexBlock.cid, Buffer.from(built6.indexBlock.gzipBytes));
  for (const bp of built6.buildingPacks) {
    objects.set('ipld/' + bp.cid, Buffer.from(bp.gzipBytes));
  }
  objects.set('ipld/' + built5Snap.cid, Buffer.from(built5Snap.gzipBytes));
}

test('1. DesignDecision: Option A wins 141 vs 106 vs 92, requiresOwner false, digest recomputes', () => {
  assert.equal(phase7GlobalBuildingTwinDesignDecision.decisionId, PHASE7_GLOBAL_BIM_DECISION_ID);
  assert.equal(phase7GlobalBuildingTwinDesignDecision.scope, PHASE7_GLOBAL_BIM_SCOPE);
  assert.equal(phase7GlobalBuildingTwinDesignDecision.chosenOptionId, PHASE7_GLOBAL_BIM_OPTION_A);
  assert.equal(phase7GlobalBuildingTwinDesignDecision.requiresOwner, false);
  assert.equal(phase7GlobalBuildingTwinDesignDecision.outcome, 'agent-executes');
  assert.match(phase7GlobalBuildingTwinDesignDecision.inputsDigest, /^[0-9a-f]{64}$/);
  const byId = new Map(phase7GlobalBuildingTwinDesignDecision.totals.map((t) => [t.optionId, t.total]));
  assert.equal(byId.get(PHASE7_GLOBAL_BIM_OPTION_A), 141);
  assert.equal(byId.get(PHASE7_GLOBAL_BIM_OPTION_B), 106);
  assert.equal(byId.get(PHASE7_GLOBAL_BIM_OPTION_C), 92);
  const recomputed = recomputePhase7GlobalBuildingTwinDesignDecision(phase7GlobalBuildingTwinDesignDecision);
  assert.equal(recomputed.winner, PHASE7_GLOBAL_BIM_OPTION_A);
  assert.equal(recomputed.requiresOwner, false);
  assert.equal(recomputed.inputsDigest, phase7GlobalBuildingTwinDesignDecision.inputsDigest);
});

test('2. Global manifest validation & fail-closed tamper rejection', () => {
  const m = validateGlobalBuildingTwinManifest(GLOBAL_BUILDING_TWIN_MANIFEST);
  assert.equal(m.schemaVersion, GLOBAL_BIM_MANIFEST_SCHEMA);
  assert.equal(m.flagshipRegionCount, 6);
  assert.equal(m.totalFlagshipBuildings, 18);
  assert.equal(m.fallbackCountryCount, 195);
  assert.equal(m.regionPacks.length, 5);
  assert.equal(m.r2Used, false);
  assert.equal(m.b2BackedOnly, true);
  assert.equal(m.piiExcluded, true);
  assert.equal(m.containsNaturalPersonPii, false);
  assert.equal(m.containsRawContractText, false);
  assert.deepEqual(m.externalTileHostsAllowed, []);
  assert.deepEqual(m.externalBrowserHostsRequired, []);
  assert.equal(m.runtimeExternalRequestsAllowed, false);

  assert.throws(() => validateGlobalBuildingTwinManifest({ ...m, r2Used: true }));
  assert.throws(() => validateGlobalBuildingTwinManifest({ ...m, containsNaturalPersonPii: true }));
  assert.throws(() => validateGlobalBuildingTwinManifest({ ...m, containsRawContractText: true }));
  assert.throws(() => validateGlobalBuildingTwinManifest({ ...m, externalTileHostsAllowed: ['tiles.example.com'] }));
  assert.throws(() => validateGlobalBuildingTwinManifest({ ...m, externalBrowserHostsRequired: ['api.open-meteo.com'] }));
  assert.throws(() => validateGlobalBuildingTwinManifest({
    ...m,
    regionsManifestBlock: { ...m.regionsManifestBlock, compressedBytes: MAX_GLOBAL_REGIONS_MANIFEST_GZIP_BYTES },
  }));
  assert.throws(() => validateGlobalBuildingTwinManifest({
    ...m,
    countriesBridgeBlock: { ...m.countriesBridgeBlock, compressedBytes: MAX_GLOBAL_195_BRIDGE_GZIP_BYTES },
  }));
  assert.throws(() => validateGlobalBuildingTwinManifest({
    ...m,
    regionPacks: [
      { ...m.regionPacks[0]!, compressedBytes: MAX_GLOBAL_REGION_PACK_GZIP_BYTES },
      ...m.regionPacks.slice(1),
    ],
  }));
});

test('3. Deterministic 7-block builder matches pinned CIDs, SHA-256, RFC 1952 headers & receiptCids', () => {
  const m = GLOBAL_BUILDING_TWIN_MANIFEST;
  const pairs = [
    [built7.regionsManifestBlock, m.regionsManifestBlock] as const,
    [built7.countriesBridgeBlock, m.countriesBridgeBlock] as const,
    ...GLOBAL_INTERNATIONAL_REGION_IDS.map((rid) => [
      built7.regionPacks.find((b) => b.regionId === rid)!,
      m.regionPacks.find((p) => p.regionId === rid)!,
    ] as const),
  ];
  assert.equal(pairs.length, 7);
  for (const [b, pinned] of pairs) {
    assert.equal(b.cid, pinned.cid, 'CID drift for ' + b.id);
    assert.equal(b.url, pinned.url);
    assert.equal(b.compressedBytes, pinned.compressedBytes);
    assert.equal(b.compressedSha256, pinned.compressedSha256);
    assert.equal(b.rawBytes, pinned.rawBytes);
    assert.equal(b.rawSha256, pinned.rawSha256);
    assert.equal(b.entityCount, pinned.entityCount);
    assert.equal(b.linkCount, pinned.linkCount);
    assert.equal(b.gzipBytes[4], 0, 'RFC 1952 MTIME must be 0');
    assert.equal(b.gzipBytes[9], 3, 'RFC 1952 OS must be 3');
    assert.match(pinned.receiptCid, /^bafyrei[a-z2-7]{52}$/);
    assert.throws(
      () => verifyGlobalBlockTwoPin(b.gzipBytes, new Uint8Array(b.rawBytes), pinned, b.compressedSha256, '0'.repeat(64)),
      /global-raw-sha256-mismatch/,
    );
  }
});

test('4. Global regions-manifest block is tiny (<4 KiB gz), reuses Tokyo Phase 6A & embeds zero BIM', () => {
  assert.ok(built7.regionsManifestBlock.compressedBytes < MAX_GLOBAL_REGIONS_MANIFEST_GZIP_BYTES);
  const payload = built7.regionsManifestBlock.payload as GlobalRegionsManifestPayload;
  assert.equal(payload.schema, GLOBAL_REGIONS_MANIFEST_BLOCK_SCHEMA);
  assert.equal(payload.flagshipRegionCount, 6);
  assert.equal(payload.totalFlagshipBuildings, 18);
  assert.equal(payload.fallbackCountryCount, 195);
  assert.equal(payload.embedsFullBim, false);
  assert.equal(payload.inactiveRegionsByteBudget, 0);
  assert.equal(payload.regions.length, 6);

  const tokyo = payload.regions.find((r) => r.regionId === 'jp-tokyo-marunouchi')!;
  assert.equal(tokyo.reusesPhase6TokyoBlocks, true);
  assert.equal(tokyo.packCid, BUILDING_BIM_LIFECYCLE_MANIFEST.indexBlock.cid);
  assert.equal(tokyo.weatherProvider, 'jma-www-jma-go-jp');

  for (const r of payload.regions) {
    assert.equal(r.buildingCount, 3);
    const rawObj = r as unknown as Record<string, unknown>;
    assert.equal('buildings' in rawObj, false);
    assert.equal('bimElements' in rawObj, false);
    assert.equal('lifecycleGraph' in rawObj, false);
  }
});

test('5. 195-country UN M49 / ISO 3166-1 bridge: 193 members + 2 observers + ISO 19650 / LEI / Overture frame', () => {
  const bridge = built7.countriesBridgeBlock.payload as Global195CountriesBridgePayload;
  validateGlobal195Bridge(bridge);
  assert.equal(bridge.schema, GLOBAL_195_BRIDGE_SCHEMA);
  assert.equal(bridge.countryCount, 195);
  assert.equal(bridge.unMemberCount, 193);
  assert.equal(bridge.unObserverCount, 2);
  assert.equal(bridge.countries.length, 195);
  assert.equal(bridge.commonFrame.informationManagementStandard, 'ISO 19650');
  assert.equal(bridge.commonFrame.bimSchema, 'IFC 4.3');
  assert.equal(bridge.commonFrame.corporateIdentifier, 'ISO 17442 GLEIF LEI');
  assert.equal(bridge.commonFrame.spatialTilingContract, 'Overture Maps Buildings + H3');
  const observers = bridge.countries.filter((c) => c.unStatus === 'observer').map((c) => c.iso2).sort();
  assert.deepEqual(observers, ['PS', 'VA']);
  assert.throws(() => validateGlobal195Bridge({ ...bridge, countries: bridge.countries.slice(0, 194) }));
});

test('6. All 6 flagship regions & 18 total iconic buildings match required specifications', () => {
  assert.equal(GLOBAL_FLAGSHIP_REGION_IDS.length, 6);
  assert.equal(GLOBAL_ALL_BUILDING_IDS.length, 18);
  assert.equal(GLOBAL_INTERNATIONAL_BUILDING_IDS.length, 15);
  assert.equal(GLOBAL_FLAGSHIP_REGIONS.reduce((acc, r) => acc + r.buildingIds.length, 0), 18);

  const byId = new Map<string, GlobalRegionPackPayload['buildings'][number]>();
  for (const rp of built7.regionPacks) {
    const pack = rp.payload as GlobalRegionPackPayload;
    assert.equal(pack.buildings.length, 3);
    for (const b of pack.buildings) byId.set(b.buildingId, b);
  }
  assert.equal(byId.size, 15);

  const expectedChecks: readonly [string, number, number, number][] = [
    ['one-world-trade-center', 541.3, 94, 2014],
    ['empire-state-building', 381.0, 102, 1931],
    ['30-hudson-yards', 387.0, 73, 2019],
    ['22-bishopsgate', 278.0, 62, 2020],
    ['the-shard', 309.6, 72, 2012],
    ['one-canada-square', 235.0, 50, 1991],
    ['tour-first', 231.0, 52, 2011],
    ['tour-majunga', 194.0, 45, 2014],
    ['tour-hekla', 220.0, 48, 2022],
    ['mbfc-tower-3', 245.0, 46, 2012],
    ['capitaspring', 280.0, 51, 2021],
    ['guoco-tower', 290.0, 64, 2016],
    ['salesforce-tower-sydney', 263.1, 55, 2022],
    ['crown-sydney-barangaroo', 271.3, 75, 2020],
    ['chifley-tower', 244.0, 53, 1992],
  ];
  for (const [id, heightM, floors, year] of expectedChecks) {
    const b = byId.get(id);
    assert.ok(b, 'Missing building ' + id);
    assert.equal(b.heightMeters, heightM, id + ' height');
    assert.equal(b.floorsAboveGround, floors, id + ' floors');
    assert.equal(b.completionYear, year, id + ' year');
  }
});

test('7. ISO 17442 GLEIF LEI mod-97 check digits verified across ALL 80 corporate entities & rejects invalid', () => {
  assert.equal(isValidGleifLei('54930006MR4KZ4W74Z83'), true);
  assert.equal(isValidGleifLei('54930006MR4KZ4W74Z84'), false);
  assert.equal(isValidGleifLei('BADLEI'), false);
  assert.equal(isValidGleifLei('54930006MR4KZ4W74Z8A'), false);

  const corpList = Object.values(GLOBAL_CORPS);
  assert.equal(corpList.length, 80);
  for (const c of corpList) {
    assert.equal(isValidGleifLei(c.lei), true, 'Invalid LEI for ' + c.legalName);
    assert.equal(validateGlobalCorporateIdentifier(c).ok, true, 'Invalid corp ref ' + c.legalName);
  }
});

test('8. Multi-jurisdiction registry check-digit validators (SIREN Luhn, ABN mod-89, NTA, SEC CIK, UK CH, SG UEN)', () => {
  // FR SIREN Luhn
  assert.equal(isValidFrenchSiren('572093920'), true);
  assert.equal(isValidFrenchSiren('542048574'), true);
  assert.equal(isValidFrenchSiren('572093921'), false);
  assert.equal(isValidFrenchSiren('000000000'), false);
  // AU ABN mod-89
  assert.equal(isValidAustralianAbn('32000226228'), true);
  assert.equal(isValidAustralianAbn('57113531150'), true);
  assert.equal(isValidAustralianAbn('32000226229'), false);
  assert.equal(isValidAustralianAbn('02000226228'), false);
  // JP NTA 13-digit
  assert.equal(isValidNtaCorporateNumber('2010001008774'), true);
  assert.equal(isValidNtaCorporateNumber('1010001008774'), false);
  // US SEC CIK
  assert.equal(isValidUsSecCik('0001541401'), true);
  assert.equal(isValidUsSecCik('0000000000'), false);
  assert.equal(isValidUsSecCik('1541401'), false);
  // UK Companies House
  assert.equal(isValidUkCompaniesHouseNumber('02468686'), true);
  assert.equal(isValidUkCompaniesHouseNumber('SC123456'), true);
  assert.equal(isValidUkCompaniesHouseNumber('INVALID'), false);
  // SG ACRA UEN
  assert.equal(isValidSingaporeUen('200308451M'), true);
  assert.equal(isValidSingaporeUen('T22VC0177A'), true);
  assert.equal(isValidSingaporeUen('BAD-UEN'), false);

  // Confirm all 5 national registries actually appear and pass in GLOBAL_CORPS
  const corps = Object.values(GLOBAL_CORPS);
  assert.ok(corps.filter((c) => c.secCik).length >= 20);
  assert.ok(corps.filter((c) => c.ukCompaniesHouse).length >= 8);
  assert.ok(corps.filter((c) => c.frSiren).length >= 15);
  assert.ok(corps.filter((c) => c.sgUen).length >= 10);
  assert.ok(corps.filter((c) => c.auAbn).length >= 11);
  assert.ok(corps.filter((c) => c.jpNtaCorporateNumber13).length >= 2);
});

test('9. Murakumo Qwen4 promptSha256 & falsifiers verified on EVERY hypothesis BIM element across 15 buildings', () => {
  let hypTotal = 0;
  for (const rp of built7.regionPacks) {
    const pack = rp.payload as GlobalRegionPackPayload;
    for (const b of pack.buildings) {
      assert.equal(b.photoHypothesisResilienceNotes.promptSha256, PHASE7_MURAKUMO_BIM_PROMPT_SHA256);
      assert.equal(b.photoHypothesisResilienceNotes.observedPromotionForbidden, true);
      const hypEls = b.bimElements.filter((el) => el.epistemicStatus === 'hypothesis');
      assert.equal(hypEls.length, 7, b.buildingId);
      for (const el of hypEls) {
        hypTotal += 1;
        assert.equal(validatePhotoBimElement(el).ok, true);
        assert.equal(el.promptSha256, PHASE7_MURAKUMO_BIM_PROMPT_SHA256);
        assert.equal(el.observedPromotionForbidden, true);
        assert.equal(el.proposalOnly, true);
        assert.equal(el.grantsAuthority, false);
        assert.equal(el.verdictProhibited, true);
        assert.ok(el.falsifiers.length >= 2);
        assert.equal(validatePhotoBimElement({ ...el, falsifiers: [] }).ok, false);
        assert.equal(validatePhotoBimElement({ ...el, visibilityTier: 'observed-public' }).ok, false);
      }
      for (const eq of b.equipmentAssets) {
        assert.equal(validateGlobalEquipmentAsset(eq).ok, true, eq.assetId);
        assert.match(eq.unspscCode, /^\d{8}$/);
      }
    }
  }
  assert.equal(hypTotal, 15 * 7);
});

test('10. Natural-person PII rejection gate fails closed', () => {
  const sampleOwner = (built7.regionPacks[0]!.payload as GlobalRegionPackPayload).buildings[0]!.ownershipValuation;
  assert.equal(validateGlobalOwnerPiiAndCorporate(sampleOwner).ok, true);
  assert.equal(validateGlobalOwnerPiiAndCorporate({ ...sampleOwner, containsNaturalPersonPii: true }).ok, false);
  assert.equal(validateGlobalOwnerPiiAndCorporate({
    ...sampleOwner,
    ownerKind: 'natural-person-redacted',
    ownerEntity: undefined,
    ownerDisplayLabel: 'owner@example.com',
  }).ok, false);
  assert.equal(validateGlobalOwnerPiiAndCorporate({
    ...sampleOwner,
    ownerKind: 'natural-person-redacted',
    ownerEntity: undefined,
    ownerDisplayLabel: '+1-212-555-0199',
  }).ok, false);
  assert.equal(validateGlobalOwnerPiiAndCorporate({
    ...sampleOwner,
    ownerKind: 'natural-person-redacted',
    ownerDisplayLabel: 'Redacted Owner',
  }).ok, false);
});

test('11. Tier 3 private-e2ee & raw-contract rejection gate fails closed across all 15 international buildings', () => {
  for (const rp of built7.regionPacks) {
    const pack = rp.payload as GlobalRegionPackPayload;
    for (const b of pack.buildings) {
      const priv = b.contracts.filter((c) => c.visibilityTier === 'private-e2ee');
      assert.ok(priv.length >= 2, b.buildingId);
      for (const c of b.contracts) {
        assert.equal(validateContractVisibilityBoundary(c).ok, true, c.contractId);
        assert.equal(c.containsRawContractText, false);
        assert.equal(c.publicSummaryOnly, true);
      }
      const e2ee = priv[0]!;
      assert.ok(e2ee.dekKeyRef?.startsWith('kagitaba://'));
      assert.ok(e2ee.privatePackCid?.startsWith('snapshot-v2-private-packs:'));
      assert.equal(validateContractVisibilityBoundary({ ...e2ee, containsRawContractText: true }).ok, false);
      assert.equal(validateContractVisibilityBoundary({ ...e2ee, dekKeyRef: 'https://bad.example/dek' }).ok, false);
    }
  }
});

test('12. Zero-byte inactive region spatial routing (L0..L4 skip, L-0.5..L-4 single region or 195-fallback)', () => {
  for (const macro of ['L0', 'L0.5', 'L1', 'L2', 'L3', 'L4']) {
    const r = resolveGlobalRegionForPoint({ lat: 40.7484, lon: -73.9857, scale: macro });
    assert.equal(r.activeRegion, null, macro);
    assert.equal(r.activeRegionId, null, macro);
    assert.equal(r.lazySkipped, true, macro);
    assert.equal(r.inactiveRegionsByteBudget, 0, macro);
  }
  const flagshipPoints: readonly [number, number, string][] = [
    [35.6812, 139.7671, 'jp-tokyo-marunouchi'],
    [40.7127, -74.0134, 'us-nyc-midtown'],
    [51.5145, -0.0828, 'gb-london-city'],
    [48.8889, 2.2439, 'fr-paris-ladefense'],
    [1.2842, 103.8501, 'sg-singapore-marina'],
    [-33.8622, 151.2089, 'au-sydney-cbd'],
  ];
  for (const [lat, lon, expected] of flagshipPoints) {
    const r = resolveGlobalRegionForPoint({ lat, lon, scale: 'L-2' });
    assert.equal(r.activeRegionId, expected);
    assert.equal(r.matchedKind, 'flagship');
    assert.equal(r.lazySkipped, false);
    assert.equal(r.inactiveRegionsByteBudget, 0);
  }
  // Berlin -> global-195-fallback (nearest hub Paris/London)
  const berlin = resolveGlobalRegionForPoint({ lat: 52.52, lon: 13.405, scale: 'L-2' });
  assert.equal(berlin.activeRegionId, GLOBAL_FALLBACK_REGION_ID);
  assert.equal(berlin.matchedKind, 'global-195-fallback');
  assert.equal(berlin.lazySkipped, false);
  assert.ok(berlin.nearestFlagshipRegionId);

  assert.throws(() => resolveGlobalRegionForPoint({ lat: 99, lon: 0, scale: 'L-2' }));
  assert.throws(() => resolveGlobalRegionForPoint({ lat: 40, scale: 'L-2' }));
  assert.throws(() => resolveGlobalRegionForPoint({ lat: 40, lon: -74, scale: 'L-99' }));
});

test('13. Open-Meteo SSRF allowlist & normalizer reject unsafe URLs and normalize live JSON', () => {
  const validUrl = buildOpenMeteoCityUrl(40.7484, -73.9857);
  assert.equal(assertAllowlistedOpenMeteoUrl(validUrl).hostname, 'api.open-meteo.com');

  for (const bad of [
    'http://api.open-meteo.com/v1/forecast',
    'https://evil.example.com/v1/forecast',
    'https://169.254.169.254/latest/meta-data/',
    'https://127.0.0.1/v1/forecast',
    'https://localhost/v1/forecast',
    'https://user:pass@api.open-meteo.com/v1/forecast',
    'https://api.open-meteo.com:8443/v1/forecast',
    'https://api.open-meteo.com./v1/forecast',
  ]) {
    assert.throws(() => assertAllowlistedOpenMeteoUrl(bad), 'must reject ' + bad);
  }

  const normalized = normalizeOpenMeteoCityWeather({
    regionId: 'us-nyc-midtown',
    raw: {
      current: {
        time: '2027-01-01T06:00',
        temperature_2m: 2.5,
        relative_humidity_2m: 64,
        precipitation: 0,
        weather_code: 0,
        surface_pressure: 1018.4,
        wind_speed_10m: 3.1,
        wind_direction_10m: 180,
        wind_gusts_10m: 6.2,
      },
    },
  });
  assert.ok(normalized);
  assert.equal(normalized.regionId, 'us-nyc-midtown');
  assert.equal(normalized.tempC, 2.5);
  assert.equal(normalized.conditionText, 'Clear sky');
  assert.equal(normalized.piiExcluded, true);
  assert.deepEqual(normalized.externalBrowserHostsRequired, []);
});

test('14. Multi-jurisdiction compound what-if & 8-hop 9-domain traversal across all 15 buildings', () => {
  for (const rp of built7.regionPacks) {
    const pack = rp.payload as GlobalRegionPackPayload;
    for (const b of pack.buildings) {
      const tr = traverseGlobalBuildingLifecycleGraph(b.lifecycleGraph, b.buildingRid, 8);
      assert.ok(tr, b.buildingId);
      assert.deepEqual(tr.domainsReached, [...BUILDING_LIFECYCLE_DOMAINS], b.buildingId);
      assert.ok(tr.observedCount > 0 && tr.hypothesisCount > 0);
      assert.ok(tr.privateE2eeSlotCount >= 2);
      assert.ok(tr.governingStatutes.length >= 6);

      const flood = evaluateGlobalCompoundWhatIf({
        scenario: 'flood-coastal-power-bi',
        regionId: b.regionId,
        buildingId: b.buildingId,
        hazardSeverityLevel: 1.2,
        backupGenHours: 12,
        affectedEquipment: b.equipmentAssets,
        insurancePolicies: b.insurancePolicies,
        contracts: b.contracts,
        statutes: b.statutes,
      });
      assert.equal(flood.proposalOnly, true);
      assert.equal(flood.grantsAuthority, false);
      assert.equal(flood.riskLevel, 'critical');
      assert.ok(flood.triggeredStatuteIds.length >= 2);
    }
  }
});

test('15. Worker route /ontology/v1/sub-earth/regions-manifest: single-block read, macro 0-byte, spatial routing & 451', async () => {
  clearSubEarthGraphCache();
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const s = fakeStore();
  seedAllSubEarthBlocks(s.objects);
  let fetchCalls = 0;
  const countingFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    fetchCalls += 1;
    return s.fetchImpl(input, init);
  }) as typeof fetch;
  const env = { ...ENV, MAX_BLOCK_BYTES: '65536', ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };
  const deps = { fetchImpl: countingFetch, now: NOW };

  const res = await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/regions-manifest?lat=40.7484&lon=-73.9857&scale=L0'), env, deps);
  assert.equal(res.status, 200);
  assert.equal(fetchCalls, 1, 'must read ONLY the single compact regions-manifest block');
  const macroBody = await res.json() as {
    ok: boolean;
    activeRegion: unknown;
    lazySkipped: boolean;
    flagshipRegionCount: number;
    totalFlagshipBuildings: number;
    fallbackCountryCount: number;
  };
  assert.equal(macroBody.ok, true);
  assert.equal(macroBody.activeRegion, null);
  assert.equal(macroBody.lazySkipped, true);
  assert.equal(macroBody.flagshipRegionCount, 6);
  assert.equal(macroBody.totalFlagshipBuildings, 18);
  assert.equal(macroBody.fallbackCountryCount, 195);

  const nycBody = await (await handle(
    new Request('https://yataverse.com/ontology/v1/sub-earth/regions-manifest?lat=40.7484&lon=-73.9857&scale=L-2'),
    env,
    deps,
  )).json() as { activeRegionId: string; lazySkipped: boolean };
  assert.equal(nycBody.activeRegionId, 'us-nyc-midtown');
  assert.equal(nycBody.lazySkipped, false);

  const fallbackBody = await (await handle(
    new Request('https://yataverse.com/ontology/v1/sub-earth/regions-manifest?lat=52.52&lon=13.405&scale=L-2'),
    env,
    deps,
  )).json() as { activeRegionId: string; matchedKind: string };
  assert.equal(fallbackBody.activeRegionId, GLOBAL_FALLBACK_REGION_ID);
  assert.equal(fallbackBody.matchedKind, 'global-195-fallback');

  assert.equal((await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/regions-manifest?lat=bad&lon=0'), env, deps)).status, 400);
  assert.equal((await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/regions-manifest', { method: 'POST' }), env, deps)).status, 405);
  assert.equal(
    (await handle(
      new Request('https://yataverse.com/ontology/v1/sub-earth/regions-manifest'),
      { ...env, READ_DENY_CIDS: built7.regionsManifestBlock.cid },
      deps,
    )).status,
    451,
  );
});

test('16. Worker route /ontology/v1/sub-earth/region/:regionId/buildings-index across all 6 flagship cities + 195 fallback', async () => {
  clearSubEarthGraphCache();
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const s = fakeStore();
  seedAllSubEarthBlocks(s.objects);
  const env = { ...ENV, MAX_BLOCK_BYTES: '65536', ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };
  const deps = { fetchImpl: s.fetchImpl, now: NOW };

  for (const regionId of GLOBAL_FLAGSHIP_REGION_IDS) {
    const res = await handle(new Request(`https://yataverse.com/ontology/v1/sub-earth/region/${regionId}/buildings-index`), env, deps);
    assert.equal(res.status, 200, regionId);
    const body = await res.json() as {
      ok: boolean;
      regionId: string;
      reusesPhase6TokyoBlocks: boolean;
      embedsFullBim: boolean;
      buildingCount: number;
      buildings: Array<Record<string, unknown>>;
    };
    assert.equal(body.ok, true);
    assert.equal(body.regionId, regionId);
    assert.equal(body.reusesPhase6TokyoBlocks, regionId === 'jp-tokyo-marunouchi');
    assert.equal(body.embedsFullBim, false);
    assert.equal(body.buildingCount, 3);
    for (const b of body.buildings) {
      assert.equal('bimElements' in b, false);
      assert.equal('lifecycleGraph' in b, false);
    }
  }

  const fbRes = await handle(new Request(`https://yataverse.com/ontology/v1/sub-earth/region/${GLOBAL_FALLBACK_REGION_ID}/buildings-index`), env, deps);
  assert.equal(fbRes.status, 200);
  const fbBody = await fbRes.json() as { countryCount: number; countries: unknown[] };
  assert.equal(fbBody.countryCount, 195);
  assert.equal(fbBody.countries.length, 195);

  assert.equal((await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/region/mars-olympus/buildings-index'), env, deps)).status, 404);
});

test('17. Worker route /ontology/v1/sub-earth/region/:regionId/building-bim/:buildingId across Tokyo + 5 international cities', async () => {
  clearSubEarthGraphCache();
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const s = fakeStore();
  seedAllSubEarthBlocks(s.objects);
  const env = { ...ENV, MAX_BLOCK_BYTES: '65536', ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };
  const deps = { fetchImpl: s.fetchImpl, now: NOW };

  const samples: readonly [string, string][] = [
    ['jp-tokyo-marunouchi', 'marunouchi-building'],
    ['us-nyc-midtown', 'one-world-trade-center'],
    ['gb-london-city', '22-bishopsgate'],
    ['fr-paris-ladefense', 'tour-hekla'],
    ['sg-singapore-marina', 'capitaspring'],
    ['au-sydney-cbd', 'salesforce-tower-sydney'],
  ];
  for (const [regionId, buildingId] of samples) {
    const res = await handle(new Request(`https://yataverse.com/ontology/v1/sub-earth/region/${regionId}/building-bim/${buildingId}`), env, deps);
    assert.equal(res.status, 200, `${regionId}/${buildingId}`);
    const body = await res.json() as {
      regionId: string;
      buildingId: string;
      bimStoreys: unknown[];
      bimElements: unknown[];
      equipmentAssets: unknown[];
      proposalOnly: boolean;
      grantsAuthority: boolean;
    };
    assert.equal(body.regionId, regionId);
    assert.equal(body.buildingId, buildingId);
    assert.equal(body.bimStoreys.length, 5);
    assert.equal(body.bimElements.length, 8);
    assert.ok(body.equipmentAssets.length >= 6);
    assert.equal(body.proposalOnly, true);
    assert.equal(body.grantsAuthority, false);
  }

  // Mismatched city/building must 404
  assert.equal((await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/region/us-nyc-midtown/building-bim/22-bishopsgate'), env, deps)).status, 404);
  assert.equal((await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/region/us-nyc-midtown/building-bim/BAD%20ID'), env, deps)).status, 400);
});

test('18. Worker route /ontology/v1/sub-earth/region/:regionId/building-lifecycle/:buildingId: 8-hop 9-domain graph & compound risk', async () => {
  clearSubEarthGraphCache();
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const s = fakeStore();
  seedAllSubEarthBlocks(s.objects);
  const env = { ...ENV, MAX_BLOCK_BYTES: '65536', ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };
  const deps = { fetchImpl: s.fetchImpl, now: NOW };

  for (const [regionId, buildingId] of [
    ['jp-tokyo-marunouchi', 'jp-tower-kitte'],
    ['us-nyc-midtown', 'empire-state-building'],
    ['gb-london-city', 'the-shard'],
    ['fr-paris-ladefense', 'tour-majunga'],
    ['sg-singapore-marina', 'capitaspring'],
    ['au-sydney-cbd', 'crown-sydney-barangaroo'],
  ] as const) {
    const res = await handle(new Request(`https://yataverse.com/ontology/v1/sub-earth/region/${regionId}/building-lifecycle/${buildingId}`), env, deps);
    assert.equal(res.status, 200, `${regionId}/${buildingId}`);
    const body = await res.json() as {
      proposalOnly: boolean;
      grantsAuthority: boolean;
      containsNaturalPersonPii: boolean;
      containsRawContractText: boolean;
      traversal: { domainsReached: string[]; governingStatutes: unknown[] };
      compoundRiskSummary: { proposalOnly: boolean; grantsAuthority: boolean; scenarios: Record<string, { riskLevel: string }> };
    };
    assert.equal(body.proposalOnly, true);
    assert.equal(body.grantsAuthority, false);
    assert.equal(body.containsNaturalPersonPii, false);
    assert.equal(body.containsRawContractText, false);
    assert.deepEqual(body.traversal.domainsReached, [...BUILDING_LIFECYCLE_DOMAINS]);
    assert.ok(body.traversal.governingStatutes.length >= 6);
    assert.equal(body.compoundRiskSummary.proposalOnly, true);
    assert.equal(body.compoundRiskSummary.grantsAuthority, false);
  }
  assert.equal((await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/region/us-nyc-midtown/building-lifecycle/empire-state-building?maxHops=99'), env, deps)).status, 400);
});

test('19. Worker route /ontology/v1/sub-earth/global-weather/:regionId: live Open-Meteo, 300s cache hit, pinned fallback & Tokyo JMA', async () => {
  clearSubEarthGraphCache();
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV } = await import('./worker-fixtures.mts');
  const s = fakeStore();
  seedAllSubEarthBlocks(s.objects);
  const edgeCache = makeMemoryEdgeCache();
  const nowDate = () => new Date('2026-11-18T00:05:00.000Z');
  let openMeteoCalls = 0;
  const openMeteoMock = (async (input: RequestInfo | URL) => {
    openMeteoCalls += 1;
    assert.ok(String(input).startsWith('https://api.open-meteo.com/v1/forecast'));
    return new Response(JSON.stringify({
      current: {
        time: '2026-11-18T00:00',
        temperature_2m: 1.2,
        relative_humidity_2m: 70,
        precipitation: 0,
        weather_code: 1,
        surface_pressure: 1019.2,
        wind_speed_10m: 2.8,
        wind_direction_10m: 45,
        wind_gusts_10m: 5.5,
      },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;

  const env = { ...ENV, MAX_BLOCK_BYTES: '65536', ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };
  const deps = { fetchImpl: s.fetchImpl, openMeteoFetchImpl: openMeteoMock, edgeCache, now: nowDate };

  // 1st call -> live Open-Meteo miss + cache put
  const r1 = await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/global-weather/us-nyc-midtown'), env, deps);
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get('yataverse-sub-earth-dynamic-cache'), 'miss');
  assert.equal(openMeteoCalls, 1);
  const b1 = await r1.json() as { freshness: string; externalBrowserHostsRequired: unknown[]; weather: { tempC: number; provider: string } };
  assert.equal(b1.freshness, 'live-open-meteo-edge');
  assert.deepEqual(b1.externalBrowserHostsRequired, []);
  assert.equal(b1.weather.tempC, 1.2);
  assert.equal(b1.weather.provider, 'open-meteo-api');

  // 2nd call within 300s -> edge cache hit without new upstream fetch
  const r2 = await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/global-weather/us-nyc-midtown'), env, deps);
  assert.equal(r2.status, 200);
  assert.equal(r2.headers.get('yataverse-sub-earth-dynamic-cache'), 'hit');
  assert.equal(openMeteoCalls, 1);

  // Pinned mode -> fail-closed 2-pin /ipfs baseline
  const rPin = await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/global-weather/gb-london-city?mode=pinned'), env, deps);
  assert.equal(rPin.status, 200);
  const bPin = await rPin.json() as { freshness: string; weather: { cityNameEn: string; dataOrigin: string } };
  assert.equal(bPin.freshness, 'pinned-ipfs-fallback');
  assert.equal(bPin.weather.cityNameEn, 'London');
  assert.equal(bPin.weather.dataOrigin, 'pinned-ipfs-baseline');

  // Upstream failure -> graceful fail-closed /ipfs fallback (still HTTP 200!)
  const failDeps = {
    fetchImpl: s.fetchImpl,
    openMeteoFetchImpl: (async () => new Response('down', { status: 503 })) as typeof fetch,
    edgeCache: null,
    now: nowDate,
  };
  const rFail = await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/global-weather/au-sydney-cbd'), env, failDeps);
  assert.equal(rFail.status, 200);
  const bFail = await rFail.json() as { freshness: string; fallbackReason: string };
  assert.equal(bFail.freshness, 'pinned-ipfs-fallback');
  assert.match(bFail.fallbackReason, /open-meteo-http-503/);

  // Tokyo JMA pinned fallback
  const rTokyo = await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/global-weather/jp-tokyo-marunouchi?mode=pinned'), env, deps);
  assert.equal(rTokyo.status, 200);
  const bTokyo = await rTokyo.json() as { weather: { provider: string; cityNameEn: string } };
  assert.equal(bTokyo.weather.provider, 'jma-www-jma-go-jp');
  assert.equal(bTokyo.weather.cityNameEn, 'Tokyo');

  assert.equal((await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/global-weather/unknown-city'), env, deps)).status, 404);
  assert.equal((await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/global-weather/BAD%20CITY'), env, deps)).status, 400);
});

test('20. 26th catalog domain (sekai-tatemono-bim), 7 cross-domain bridges, 7 Wiki anchors & /wiki/search?q=bishopsgate', async () => {
  assert.equal(DOMAIN_CATALOG.length, 27);
  assert.equal(domainCatalogSummary().domainCount, 27);
  assert.equal(domainCatalogSummary().knownShardCount, 1502);
  const entry = getDomainEntry('sekai-tatemono-bim');
  assert.ok(entry);
  assert.equal(entry.shardCount, 7);
  assert.equal(entry.queryability, 'live-indexed');
  assert.equal(entry.basisCid, GLOBAL_BUILDING_TWIN_MANIFEST.regionsManifestBlock.cid);

  const bridgeTargets = new Set(CROSS_DOMAIN_BRIDGES.filter((b) => b.fromDomain === 'sekai-tatemono-bim').map((b) => b.toDomain));
  for (const expected of ['tatemono-bim-fudosan', 'sekai', 'corporate', 'geospatial', 'legal', 'value-chain', 'realtime-telemetry']) {
    assert.ok(bridgeTargets.has(expected), 'Missing bridge to ' + expected);
  }

  const ws = searchWikiObjects({ query: 'bishopsgate' });
  assert.equal(ws.ok, true);
  if (ws.ok) assert.ok(ws.hits.some((h) => h.domainId === 'sekai-tatemono-bim' && h.primaryKey === '22-bishopsgate-bim'));

  for (const [type, pk] of [
    ['GlobalBuildingBim', 'one-world-trade-center-bim'],
    ['GlobalBuildingBim', '22-bishopsgate-bim'],
    ['GlobalBuildingBim', 'tour-hekla-bim'],
    ['GlobalBuildingBim', 'capitaspring-bim'],
    ['GlobalBuildingBim', 'salesforce-tower-sydney-bim'],
    ['GlobalCrosswalk', 'iso19650-gleif-lei-195-crosswalk'],
    ['JurisdictionStatuteCrosswalk', 'global-carbon-building-safety-statutes'],
  ] as const) {
    const r = resolveWikiObject('sekai-tatemono-bim', type, pk);
    assert.equal(r.ok, true, `${type}/${pk}`);
    if (r.ok) assert.ok(r.card.outboundLinks.length >= 1, `${type}/${pk} outbound links`);
  }
  assert.equal(resolveWikiObject('sekai-tatemono-bim', ':sekai-bim/GlobalBuilding', '22-bishopsgate-bim').ok, true);
  assert.equal(resolveWikiObject('sekai-tatemono-bim', ':sekai-bim/Iso19650GleifCrosswalk', 'iso19650-gleif-lei-195-crosswalk').ok, true);

  // Worker Home CSP intact + JSON discovery includes Phase 7A routes
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const s = fakeStore();
  const env = { ...ENV, ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const homeHtml = await handle(new Request('https://yataverse.com/', { headers: { accept: 'text/html' } }), env, deps);
  assert.match(homeHtml.headers.get('content-security-policy') ?? '', /script-src 'none'/);
  const homeJson = await (await handle(new Request('https://yataverse.com/', { headers: { accept: 'application/json' } }), env, deps)).json() as { routes: Record<string, string> };
  assert.equal(homeJson.routes.subEarthRegionsManifest, '/ontology/v1/sub-earth/regions-manifest');
  assert.equal(homeJson.routes.subEarthRegion, '/ontology/v1/sub-earth/region/');
  assert.equal(homeJson.routes.subEarthGlobalWeather, '/ontology/v1/sub-earth/global-weather');
});

test('21. Source hygiene & public-repo boundaries: zero node:*, zero dangerouslySetInnerHTML, zero private repo leaks', () => {
  const pureFiles = [
    'ontology/app-architecture/phase7-global-building-twin-decision.mts',
    'ontology/sub-earth/global-building-twin-ontology.mts',
    'ontology/sub-earth/global-building-twin-manifest.mts',
    'ontology/catalog/domain-catalog.mts',
    'ontology/wiki/object-wiki.mts',
  ];
  for (const rel of pureFiles) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(content), rel + ' must not import node:*');
    assert.ok(!content.includes('dangerouslySetInnerHTML'), rel + ' must not use dangerouslySetInnerHTML');
    assert.ok(!/\\u[0-9a-fA-F]{4}/.test(content), rel + ' must not contain literal unicode escapes');
  }
  const publicBoundaryFiles = [
    'ontology/app-architecture/phase7-global-building-twin-decision.mts',
    'ontology/sub-earth/global-building-twin-ontology.mts',
    'ontology/sub-earth/global-building-twin-manifest.mts',
    'scripts/sub-earth-phase7-global-ingest.mts',
  ];
  for (const rel of publicBoundaryFiles) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!/network-awai-apex|west-manifest|cloud-itonami\/itonami(?!-lib)/.test(content), rel + ' must not reference private repos');
  }
});
