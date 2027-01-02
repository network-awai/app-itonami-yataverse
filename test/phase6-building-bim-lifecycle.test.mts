// AWAI-5108: Phase 6A tests — Tokyo Station 3-building public-photo BIM,
// 9-domain building lifecycle, 2-pin /ipfs blocks, lazy single-building Worker APIs,
// 25th catalog domain (tatemono-bim-fudosan), 6 Object Wiki anchors, and hygiene gates.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  PHASE6_BIM_OPTION_A,
  PHASE6_BIM_OPTION_B,
  PHASE6_BIM_OPTION_C,
  PHASE6_BUILDING_BIM_DECISION_ID,
  PHASE6_BUILDING_BIM_SCOPE,
  phase6BuildingBimLifecycleDesignDecision,
  recomputePhase6BuildingBimLifecycleDesignDecision,
} from '../ontology/app-architecture/phase6-building-bim-lifecycle-decision.mts';
import {
  BUILDING_BIM_INDEX_SCHEMA,
  BUILDING_BIM_MANIFEST_SCHEMA,
  BUILDING_LIFECYCLE_DOMAINS,
  JP_BUILDING_LIFECYCLE_STATUTES,
  MAX_BUILDINGS_INDEX_GZIP_BYTES,
  MAX_BUILDING_BIM_PACK_GZIP_BYTES,
  PHASE6_MURAKUMO_BIM_PROMPT_SHA256,
  PHASE6_PILOT_BUILDING_IDS,
  evaluateBuildingCompoundWhatIf,
  planSingleBuildingLazyBimLoad,
  traverseBuildingLifecycleGraph,
  validateBuildingBimManifest,
  validateContractVisibilityBoundary,
  validateEquipmentAsset,
  validateInsurancePolicy,
  validateOwnerPiiAndCorporate,
  validatePhotoBimElement,
  verifyBuildingBimBlockTwoPin,
  type SingleBuildingBimPackPayload,
} from '../ontology/sub-earth/building-bim-lifecycle-ontology.mts';
import { BUILDING_BIM_LIFECYCLE_MANIFEST } from '../ontology/sub-earth/building-bim-lifecycle-manifest.mts';
import { isValidNtaCorporateNumber } from '../ontology/sub-earth/tokyo-station-ontology.mts';
import { computeDeterministicPhase6BuildingPacks } from '../scripts/sub-earth-phase6-bim-ingest.mts';
import {
  CROSS_DOMAIN_BRIDGES,
  DOMAIN_CATALOG,
  domainCatalogSummary,
  getDomainEntry,
} from '../ontology/catalog/domain-catalog.mts';
import { resolveWikiObject, searchWikiObjects } from '../ontology/wiki/object-wiki.mts';
import { clearSubEarthGraphCache } from '../worker/src/sub-earth.mts';
import { createDefaultOntologySnapshot } from '../src/ontology-viz.mts';

const built = computeDeterministicPhase6BuildingPacks();

test('1. DesignDecision: Option A wins 138 vs 109 vs 96, requiresOwner false, digest recomputes', () => {
  assert.equal(phase6BuildingBimLifecycleDesignDecision.decisionId, PHASE6_BUILDING_BIM_DECISION_ID);
  assert.equal(phase6BuildingBimLifecycleDesignDecision.scope, PHASE6_BUILDING_BIM_SCOPE);
  assert.equal(phase6BuildingBimLifecycleDesignDecision.chosenOptionId, PHASE6_BIM_OPTION_A);
  assert.equal(phase6BuildingBimLifecycleDesignDecision.requiresOwner, false);
  assert.equal(phase6BuildingBimLifecycleDesignDecision.outcome, 'agent-executes');
  assert.match(phase6BuildingBimLifecycleDesignDecision.inputsDigest, /^[0-9a-f]{64}$/);
  const byId = new Map(phase6BuildingBimLifecycleDesignDecision.totals.map((t) => [t.optionId, t.total]));
  assert.equal(byId.get(PHASE6_BIM_OPTION_A), 138);
  assert.equal(byId.get(PHASE6_BIM_OPTION_B), 109);
  assert.equal(byId.get(PHASE6_BIM_OPTION_C), 96);
  const recomputed = recomputePhase6BuildingBimLifecycleDesignDecision(phase6BuildingBimLifecycleDesignDecision);
  assert.equal(recomputed.winner, PHASE6_BIM_OPTION_A);
  assert.equal(recomputed.requiresOwner, false);
  assert.equal(recomputed.inputsDigest, phase6BuildingBimLifecycleDesignDecision.inputsDigest);
});

test('2. Manifest validation & fail-closed tamper rejection', () => {
  const m = validateBuildingBimManifest(BUILDING_BIM_LIFECYCLE_MANIFEST);
  assert.equal(m.schemaVersion, BUILDING_BIM_MANIFEST_SCHEMA);
  assert.equal(m.indexBlock.schema, BUILDING_BIM_INDEX_SCHEMA);
  assert.ok(m.indexBlock.compressedBytes < MAX_BUILDINGS_INDEX_GZIP_BYTES);
  assert.equal(m.buildingPacks.length, 3);
  assert.equal(m.r2Used, false);
  assert.equal(m.b2BackedOnly, true);
  assert.equal(m.piiExcluded, true);
  assert.equal(m.containsNaturalPersonPii, false);
  assert.equal(m.containsRawContractText, false);
  assert.deepEqual(m.externalTileHostsAllowed, []);
  assert.equal(m.runtimeExternalRequestsAllowed, false);

  assert.throws(() => validateBuildingBimManifest({ ...m, r2Used: true }));
  assert.throws(() => validateBuildingBimManifest({ ...m, containsNaturalPersonPii: true }));
  assert.throws(() => validateBuildingBimManifest({ ...m, containsRawContractText: true }));
  assert.throws(() => validateBuildingBimManifest({ ...m, externalTileHostsAllowed: ['example.com'] }));
  assert.throws(() => validateBuildingBimManifest({
    ...m,
    indexBlock: { ...m.indexBlock, compressedBytes: MAX_BUILDINGS_INDEX_GZIP_BYTES },
  }));
  assert.throws(() => validateBuildingBimManifest({
    ...m,
    buildingPacks: [
      { ...m.buildingPacks[0]!, compressedBytes: MAX_BUILDING_BIM_PACK_GZIP_BYTES },
      ...m.buildingPacks.slice(1),
    ],
  }));
});

test('3. Deterministic 4-block builder matches pinned CIDs, SHA-256 & RFC 1952 gzip headers', () => {
  const m = BUILDING_BIM_LIFECYCLE_MANIFEST;
  const pairs = [
    [built.indexBlock, m.indexBlock] as const,
    ...PHASE6_PILOT_BUILDING_IDS.map((id) => [
      built.buildingPacks.find((b) => b.buildingId === id)!,
      m.buildingPacks.find((p) => p.buildingId === id)!,
    ] as const),
  ];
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
      () => verifyBuildingBimBlockTwoPin(b.gzipBytes, new Uint8Array(b.rawBytes), pinned, b.compressedSha256, '0'.repeat(64)),
      /bim-raw-sha256-mismatch/,
    );
  }
});

test('4. L-2 buildings-index block is tiny (<4 KiB gz) and never embeds full BIM payloads', () => {
  assert.ok(built.indexBlock.compressedBytes < MAX_BUILDINGS_INDEX_GZIP_BYTES);
  const idx = built.indexBlock.payload as unknown as Record<string, unknown>;
  assert.equal(idx.embedsFullBim, false);
  assert.equal(idx.scaleGate, 'L-2-summary-only');
  const buildings = idx.buildings as Array<Record<string, unknown>>;
  assert.equal(buildings.length, 3);
  for (const b of buildings) {
    assert.equal('bimElements' in b, false);
    assert.equal('bimStoreys' in b, false);
    assert.equal('equipmentAssets' in b, false);
    assert.equal('contracts' in b, false);
    assert.equal('lifecycleGraph' in b, false);
  }
});

test('5. Photo-reconstructed BIM epistemic gate & Murakumo PROMPT_SHA256', () => {
  for (const b of built.buildingPacks) {
    const pack = b.payload as SingleBuildingBimPackPayload;
    assert.equal(pack.photoSources.every((p) => p.sourcePhotoLicenseVerified && p.commercialOk && p.piiRedacted), true);
    assert.equal(pack.photoHypothesisResilienceNotes.promptSha256, PHASE6_MURAKUMO_BIM_PROMPT_SHA256);
    assert.equal(pack.photoHypothesisResilienceNotes.observedPromotionForbidden, true);

    const hypEls = pack.bimElements.filter((el) => el.epistemicStatus === 'hypothesis');
    assert.equal(hypEls.length, 7);
    for (const el of hypEls) {
      assert.equal(validatePhotoBimElement(el).ok, true);
      assert.equal(el.promptSha256, PHASE6_MURAKUMO_BIM_PROMPT_SHA256);
      assert.equal(el.observedPromotionForbidden, true);
      assert.ok(el.falsifiers.length >= 2);
      assert.equal(validatePhotoBimElement({ ...el, visibilityTier: 'observed-public' }).ok, false);
      assert.equal(validatePhotoBimElement({ ...el, observedPromotionForbidden: false }).ok, false);
      assert.equal(validatePhotoBimElement({ ...el, falsifiers: [] }).ok, false);
      assert.equal(validatePhotoBimElement({ ...el, sourcePhotoLicenseVerified: false }).ok, false);
      assert.equal(validatePhotoBimElement({ ...el, commercialOk: false }).ok, false);
      assert.equal(validatePhotoBimElement({ ...el, promptSha256: 'bad' }).ok, false);
    }
  }
});

test('6. Pilot building 1 (marunouchi-building): exact metadata & all 9 domains populated', () => {
  const pack = built.buildingPacks.find((b) => b.buildingId === 'marunouchi-building')!.payload as SingleBuildingBimPackPayload;
  assert.equal(pack.plateauGmlId, 'bldg-13101-marunouchi-bldg');
  assert.equal(pack.floorsAboveGround, 37);
  assert.equal(pack.floorsBelowGround, 4);
  assert.equal(pack.heightMeters, 179.0);
  assert.equal(pack.grossFloorAreaSqm, 160000);
  assert.equal(pack.completionYear, 2002);
  assert.equal(pack.dhcConnected, true);
  assert.ok(pack.equipmentAssets.length >= 8);
  assert.ok(pack.aecSupplyChain.length >= 4);
  assert.ok(pack.statutoryInspections.length >= 9);
  assert.ok(pack.tenantAnchors.length >= 2);
  assert.ok(pack.contracts.length >= 7);
  assert.ok(pack.insurancePolicies.length >= 8);
  assert.ok(pack.esgCertifications.length >= 4);
});

test('7. Pilot building 2 (jp-tower-kitte): preserved post office, co-ownership & simulated recall check', () => {
  const pack = built.buildingPacks.find((b) => b.buildingId === 'jp-tower-kitte')!.payload as SingleBuildingBimPackPayload;
  assert.equal(pack.plateauGmlId, 'bldg-13101-jp-tower-kitte');
  assert.equal(pack.floorsAboveGround, 38);
  assert.equal(pack.floorsBelowGround, 4);
  assert.equal(pack.heightMeters, 200.0);
  assert.equal(pack.grossFloorAreaSqm, 212000);
  assert.equal(pack.completionYear, 2012);
  assert.equal(pack.ownershipValuation.titleRight, 'co-ownership');
  assert.ok((pack.ownershipValuation.coOwners?.length ?? 0) >= 3);
  assert.ok(pack.equipmentAssets.some((e) => e.activeRecallNoticeId && e.inspectionOverdue));
});

test('8. Pilot building 3 (grantokyo-north-tower): Daimaru anchor & condominium rights', () => {
  const pack = built.buildingPacks.find((b) => b.buildingId === 'grantokyo-north-tower')!.payload as SingleBuildingBimPackPayload;
  assert.equal(pack.plateauGmlId, 'bldg-13101-grantokyo-north');
  assert.equal(pack.floorsAboveGround, 43);
  assert.equal(pack.floorsBelowGround, 4);
  assert.equal(pack.heightMeters, 205.0);
  assert.equal(pack.plateauHeightMeters, 204.9);
  assert.equal(pack.grossFloorAreaSqm, 212000);
  assert.equal(pack.completionYear, 2007);
  assert.equal(pack.ownershipValuation.titleRight, 'condominium');
  assert.ok(pack.tenantAnchors.some((t) => t.corporateNumber13 === '9010601038982'));
});

test('9. MEP equipment UNSPSC v26 8-digit validation & invalid rejection', () => {
  for (const b of built.buildingPacks) {
    const pack = b.payload as SingleBuildingBimPackPayload;
    for (const eq of pack.equipmentAssets) {
      assert.equal(validateEquipmentAsset(eq).ok, true, eq.assetId);
      assert.match(eq.unspscCode, /^\d{8}$/);
      assert.ok(eq.manufacturerCorporateNumber && isValidNtaCorporateNumber(eq.manufacturerCorporateNumber));
    }
    const sample = pack.equipmentAssets[0]!;
    assert.equal(validateEquipmentAsset({ ...sample, unspscCode: 'BAD' }).ok, false);
    assert.equal(validateEquipmentAsset({ ...sample, usefulLifeYears: 0 }).ok, false);
    assert.equal(validateEquipmentAsset({ ...sample, manufacturerCorporateNumber: '9010001008774' }).ok, false);
  }
});

test('10. NTA 13-digit check digits verified across ALL corporate entities in all 3 packs', () => {
  assert.equal(isValidNtaCorporateNumber('1010001008774'), false);
  let checkedCount = 0;
  for (const b of built.buildingPacks) {
    const pack = b.payload as SingleBuildingBimPackPayload;
    for (const node of pack.lifecycleGraph.nodes) {
      if (node.corporateNumber !== undefined) {
        assert.equal(isValidNtaCorporateNumber(node.corporateNumber), true, `${node.rid} JCN ${node.corporateNumber}`);
        checkedCount += 1;
      }
    }
    assert.equal(validateOwnerPiiAndCorporate(pack.ownershipValuation).ok, true);
    for (const pol of pack.insurancePolicies) {
      assert.equal(validateInsurancePolicy(pol).ok, true, pol.policyId);
    }
  }
  assert.ok(checkedCount >= 60);
});

test('11. Natural-person PII rejection gate fails closed', () => {
  const baseOwner = (built.buildingPacks[0]!.payload as SingleBuildingBimPackPayload).ownershipValuation;
  assert.equal(validateOwnerPiiAndCorporate({ ...baseOwner, containsNaturalPersonPii: true }).ok, false);
  assert.equal(validateOwnerPiiAndCorporate({
    ...baseOwner,
    ownerKind: 'natural-person-redacted',
    corporateNumber13: undefined,
    ownerDisplayLabel: 'owner@example.com',
  }).ok, false);
  assert.equal(validateOwnerPiiAndCorporate({
    ...baseOwner,
    ownerKind: 'natural-person-redacted',
    corporateNumber13: undefined,
    ownerDisplayLabel: '03-1234-5678',
  }).ok, false);
  assert.equal(validateOwnerPiiAndCorporate({
    ...baseOwner,
    ownerKind: 'natural-person-redacted',
    corporateNumber13: '2010001008774',
    ownerDisplayLabel: '個人所有者（非公開）',
  }).ok, false);
});

test('12. Tier 3 private-e2ee & raw-contract rejection gate fails closed', () => {
  for (const b of built.buildingPacks) {
    const pack = b.payload as SingleBuildingBimPackPayload;
    const priv = pack.contracts.filter((c) => c.visibilityTier === 'private-e2ee');
    assert.ok(priv.length >= 2);
    for (const c of pack.contracts) {
      assert.equal(validateContractVisibilityBoundary(c).ok, true, c.contractId);
      assert.equal(c.containsRawContractText, false);
      assert.equal(c.publicSummaryOnly, true);
    }
    const pub = pack.contracts[0]!;
    const e2ee = priv[0]!;
    assert.equal(validateContractVisibilityBoundary({ ...pub, containsRawContractText: true }).ok, false);
    assert.equal(validateContractVisibilityBoundary({ ...pub, publicSummaryOnly: false }).ok, false);
    assert.equal(validateContractVisibilityBoundary({ ...e2ee, containsRawContractText: true }).ok, false);
    assert.equal(validateContractVisibilityBoundary({ ...e2ee, dekKeyRef: undefined }).ok, false);
    assert.equal(validateContractVisibilityBoundary({ ...e2ee, dekKeyRef: 'https://bad.example/key' }).ok, false);
    assert.equal(validateContractVisibilityBoundary({ ...e2ee, privatePackCid: '' }).ok, false);
  }
});

test('13. All 19 live-verified e-Gov LawIds present (incl. Fire Service Act 323AC1000000186)', () => {
  assert.equal(JP_BUILDING_LIFECYCLE_STATUTES.length, 19);
  for (const b of built.buildingPacks) {
    const pack = b.payload as SingleBuildingBimPackPayload;
    const lawIds = new Set(pack.statutes.map((s) => s.lawId));
    assert.equal(lawIds.size, 19);
    for (const expected of [
      '325AC0000000201', // 建築基準法
      '323AC1000000186', // 消防法
      '343AC0000000100', // 都市計画法
      '403AC0000000090', // 借地借家法
      '337AC0000000069', // 区分所有法
      '327AC1000000176', // 宅地建物取引業法
      '324AC0000000100', // 建設業法
      '407AC0000000105', // 保険業法
      '420AC0000000056', // 保険法
      '129AC0000000089', // 民法
      '339AC0000000170', // 電気事業法
      '345AC1000000020', // 建築物衛生法
      '354AC0000000049', // 省エネ法
      '413AC1000000064', // フロン排出抑制法
      '343AC0000000097', // 大気汚染防止法
      '347AC0000000057', // 労働安全衛生法
      '418AC0000000091', // バリアフリー法
      '416AC0000000110', // 景観法
      '415AC0000000057', // 個人情報保護法
    ]) {
      assert.ok(lawIds.has(expected), 'missing LawId ' + expected);
    }
  }
});

test('14. Single-building lazy LOD gate (0 bytes on L4..L-2, BIM on L-2.5..L-3, BIM+lifecycle on L-4)', () => {
  for (const band of ['L4', 'L3.5', 'L3', 'L2.5', 'L2', 'L1', 'L0.5', 'L0', 'L-0.5', 'L-1', 'L-1.5', 'L-2']) {
    const plan = planSingleBuildingLazyBimLoad(band, 'marunouchi-building', 18798);
    assert.equal(plan.shouldFetchBimBlock, false, band);
    assert.equal(plan.shouldFetchLifecycleGraph, false, band);
    assert.equal(plan.estimatedBytesToFetch, 0, band);
  }
  const unselected = planSingleBuildingLazyBimLoad('L-3', null, 18798);
  assert.equal(unselected.shouldFetchBimBlock, false);
  const l3 = planSingleBuildingLazyBimLoad('L-3', 'marunouchi-building', 18798);
  assert.equal(l3.shouldFetchBimBlock, true);
  assert.equal(l3.shouldFetchLifecycleGraph, false);
  assert.equal(l3.estimatedBytesToFetch, 18798);
  const l4 = planSingleBuildingLazyBimLoad('L-4', 'marunouchi-building', 18798);
  assert.equal(l4.shouldFetchBimBlock, true);
  assert.equal(l4.shouldFetchLifecycleGraph, true);
  assert.ok(l4.estimatedBytesToFetch > 18798);
  assert.equal(planSingleBuildingLazyBimLoad('L-99', 'marunouchi-building').estimatedBytesToFetch, 0);
});

test('15. Compound What-If scenarios: proposalOnly=true, grantsAuthority=false, risk & warning linkage', () => {
  const kitte = built.buildingPacks.find((b) => b.buildingId === 'jp-tower-kitte')!.payload as SingleBuildingBimPackPayload;
  const flood = evaluateBuildingCompoundWhatIf({
    scenario: 'flood-substation-bi',
    buildingId: kitte.buildingId,
    floodDepthMeters: 1.2,
    backupGenHours: 12,
    affectedEquipment: kitte.equipmentAssets,
    insurancePolicies: kitte.insurancePolicies,
    contracts: kitte.contracts,
  });
  assert.equal(flood.proposalOnly, true);
  assert.equal(flood.grantsAuthority, false);
  assert.equal(flood.riskLevel, 'critical');
  assert.ok(flood.triggeredStatuteLawIds.includes('339AC0000000170'));
  assert.ok(flood.insuranceExclusionWarnings.length > 0);

  const elev = evaluateBuildingCompoundWhatIf({
    scenario: 'elevator-recall-overdue-inspection',
    buildingId: kitte.buildingId,
    affectedEquipment: kitte.equipmentAssets,
    insurancePolicies: kitte.insurancePolicies,
    contracts: kitte.contracts,
  });
  assert.equal(elev.proposalOnly, true);
  assert.equal(elev.grantsAuthority, false);
  assert.equal(elev.riskLevel, 'critical');
  assert.ok(elev.impactedContractIds.length > 0);

  const zeb = evaluateBuildingCompoundWhatIf({
    scenario: 'zeb-retrofit-valuation',
    buildingId: kitte.buildingId,
    affectedEquipment: kitte.equipmentAssets,
    insurancePolicies: [],
    contracts: kitte.contracts,
    capexYen: 150_000_000,
    expectedNoiDeltaPercent: -0.5,
  });
  assert.equal(zeb.proposalOnly, true);
  assert.equal(zeb.grantsAuthority, false);
  assert.equal(zeb.riskLevel, 'critical');
  assert.ok(zeb.triggeredStatuteLawIds.includes('343AC0000000097'));
  assert.ok(zeb.triggeredStatuteLawIds.includes('324AC0000000100'));
});

test('16. 8-hop lifecycle traversal reaches ALL 9 domains & ALL 19 statutes for all 3 buildings', () => {
  for (const b of built.buildingPacks) {
    const pack = b.payload as SingleBuildingBimPackPayload;
    const tr = traverseBuildingLifecycleGraph(pack.lifecycleGraph, pack.buildingRid, 8);
    assert.ok(tr);
    assert.deepEqual(tr.domainsReached, [...BUILDING_LIFECYCLE_DOMAINS], pack.buildingId);
    assert.ok(tr.observedCount > 0 && tr.hypothesisCount > 0);
    assert.ok(tr.privateE2eeSlotCount >= 2);
    assert.equal(tr.governingStatutes.length, 19);
    assert.equal(traverseBuildingLifecycleGraph(pack.lifecycleGraph, 'ri.ontology.yataverse.sub-earth.missing', 8), null);
  }
});

test('17. Worker route /ontology/v1/sub-earth/buildings-index: lightweight, lazy single-block read & 451/405', async () => {
  clearSubEarthGraphCache();
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const s = fakeStore();
  let fetchCalls = 0;
  const countingFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    fetchCalls += 1;
    return s.fetchImpl(input, init);
  }) as typeof fetch;
  s.objects.set('ipld/' + built.indexBlock.cid, Buffer.from(built.indexBlock.gzipBytes));
  for (const p of built.buildingPacks) {
    s.objects.set('ipld/' + p.cid, Buffer.from(p.gzipBytes));
  }
  const env = { ...ENV, MAX_BLOCK_BYTES: '65536', ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };
  const deps = { fetchImpl: countingFetch, now: NOW };

  const res = await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/buildings-index'), env, deps);
  assert.equal(res.status, 200);
  assert.equal(fetchCalls, 1, 'index route must read ONLY the single index block');
  const body = await res.json() as {
    ok: boolean;
    buildingCount: number;
    embedsFullBim: boolean;
    buildings: Array<{ buildingId: string; packCid: string }>;
  };
  assert.equal(body.ok, true);
  assert.equal(body.buildingCount, 3);
  assert.equal(body.embedsFullBim, false);
  assert.deepEqual(body.buildings.map((b) => b.buildingId), [...PHASE6_PILOT_BUILDING_IDS]);

  assert.equal((await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/buildings-index', { method: 'POST' }), env, deps)).status, 405);
  assert.equal(
    (await handle(
      new Request('https://yataverse.com/ontology/v1/sub-earth/buildings-index'),
      { ...env, READ_DENY_CIDS: built.indexBlock.cid },
      deps,
    )).status,
    451,
  );
});

test('18. Worker route /ontology/v1/sub-earth/building-bim/:buildingId: single-building lazy load, 404/400/451', async () => {
  clearSubEarthGraphCache();
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const s = fakeStore();
  const fetchedKeys: string[] = [];
  const spyFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    fetchedKeys.push(String(input));
    return s.fetchImpl(input, init);
  }) as typeof fetch;
  for (const p of built.buildingPacks) {
    s.objects.set('ipld/' + p.cid, Buffer.from(p.gzipBytes));
  }
  const env = { ...ENV, MAX_BLOCK_BYTES: '65536', ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };
  const deps = { fetchImpl: spyFetch, now: NOW };

  const res = await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/building-bim/marunouchi-building'), env, deps);
  assert.equal(res.status, 200);
  assert.equal(fetchedKeys.length, 1, 'must fetch ONLY the requested building pack');
  assert.ok(fetchedKeys[0]!.includes(built.buildingPacks[0]!.cid));
  const body = await res.json() as {
    buildingId: string;
    bimStoreys: unknown[];
    bimElements: unknown[];
    equipmentAssets: unknown[];
    scaleGate: { activeScaleBand: string; shouldFetchBimBlock: boolean; shouldFetchLifecycleGraph: boolean };
  };
  assert.equal(body.buildingId, 'marunouchi-building');
  assert.equal(body.bimStoreys.length, 5);
  assert.equal(body.bimElements.length, 8);
  assert.equal(body.equipmentAssets.length, 8);
  assert.equal(body.scaleGate.activeScaleBand, 'L-3');
  assert.equal(body.scaleGate.shouldFetchBimBlock, true);
  assert.equal(body.scaleGate.shouldFetchLifecycleGraph, false);

  assert.equal((await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/building-bim/unknown-tower'), env, deps)).status, 404);
  assert.equal((await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/building-bim/BAD%20ID'), env, deps)).status, 400);
  assert.equal(
    (await handle(
      new Request('https://yataverse.com/ontology/v1/sub-earth/building-bim/marunouchi-building'),
      { ...env, READ_DENY_CIDS: built.buildingPacks[0]!.cid },
      deps,
    )).status,
    451,
  );
});

test('19. Worker route /ontology/v1/sub-earth/building-lifecycle/:buildingId: 8-hop graph & compound risk', async () => {
  clearSubEarthGraphCache();
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const s = fakeStore();
  for (const p of built.buildingPacks) {
    s.objects.set('ipld/' + p.cid, Buffer.from(p.gzipBytes));
  }
  const env = { ...ENV, MAX_BLOCK_BYTES: '65536', ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };
  const deps = { fetchImpl: s.fetchImpl, now: NOW };

  const res = await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/building-lifecycle/jp-tower-kitte'), env, deps);
  assert.equal(res.status, 200);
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
  assert.equal(body.traversal.governingStatutes.length, 19);
  assert.equal(body.compoundRiskSummary.proposalOnly, true);
  assert.equal(body.compoundRiskSummary.grantsAuthority, false);
  assert.equal(body.compoundRiskSummary.scenarios.elevatorRecallOverdueInspection!.riskLevel, 'critical');

  assert.equal((await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/building-lifecycle/jp-tower-kitte?maxHops=99'), env, deps)).status, 400);
  assert.equal((await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/building-lifecycle/no-such-bldg'), env, deps)).status, 404);

  // Home JSON route discovery + CSP intact
  const homeRes = await handle(new Request('https://yataverse.com/', { headers: { accept: 'text/html' } }), env, deps);
  assert.match(homeRes.headers.get('content-security-policy') ?? '', /script-src 'none'/);
  const homeJson = await (await handle(new Request('https://yataverse.com/', { headers: { accept: 'application/json' } }), env, deps)).json() as { routes: Record<string, string> };
  assert.equal(homeJson.routes.subEarthBuildingsIndex, '/ontology/v1/sub-earth/buildings-index');
  assert.equal(homeJson.routes.subEarthBuildingBim, '/ontology/v1/sub-earth/building-bim');
  assert.equal(homeJson.routes.subEarthBuildingLifecycle, '/ontology/v1/sub-earth/building-lifecycle');
});

test('20. 25th catalog domain (tatemono-bim-fudosan) & 6 Object Wiki anchors with cross-domain bridges', async () => {
  assert.equal(DOMAIN_CATALOG.length, 27);
  assert.equal(domainCatalogSummary().domainCount, 27);
  assert.equal(domainCatalogSummary().knownShardCount, 1502);
  const entry = getDomainEntry('tatemono-bim-fudosan');
  assert.ok(entry);
  assert.equal(entry.shardCount, 4);
  assert.equal(entry.queryability, 'live-indexed');
  assert.equal(entry.basisCid, BUILDING_BIM_LIFECYCLE_MANIFEST.indexBlock.cid);

  const bridgeTargets = new Set(CROSS_DOMAIN_BRIDGES.filter((b) => b.fromDomain === 'tatemono-bim-fudosan').map((b) => b.toDomain));
  for (const expected of ['tokyo-station-twin', 'tokyo-dynamic-mobility', 'corporate', 'legal', 'geospatial', 'value-chain']) {
    assert.ok(bridgeTargets.has(expected), 'Missing bridge to ' + expected);
  }

  const ws = searchWikiObjects({ query: 'marunouchi' });
  assert.equal(ws.ok, true);
  if (ws.ok) assert.ok(ws.hits.some((h) => h.domainId === 'tatemono-bim-fudosan'));

  for (const [type, pk] of [
    ['BuildingBim', 'marunouchi-building-bim'],
    ['BuildingBim', 'jp-tower-kitte-bim'],
    ['BuildingBim', 'grantokyo-north-tower-bim'],
    ['StatutoryInspection', 'statutory-inspection-bsa-art12'],
    ['BuildingContract', 'three-tier-lease-contract-boundary'],
    ['BuildingInsurance', 'property-bi-insurance-pml'],
  ] as const) {
    const r = resolveWikiObject('tatemono-bim-fudosan', type, pk);
    assert.equal(r.ok, true, `${type}/${pk}`);
    if (r.ok) assert.ok(r.card.outboundLinks.length >= 1, `${type}/${pk} outbound links`);
  }
  const kotobaAlias = resolveWikiObject('tatemono-bim-fudosan', ':bim/Building', 'marunouchi-building-bim');
  assert.equal(kotobaAlias.ok, true);
});

test('21. Source hygiene: pure Phase 6A modules have zero node:*, zero dangerouslySetInnerHTML, zero literal unicode escapes', () => {
  const files = [
    'ontology/app-architecture/phase6-building-bim-lifecycle-decision.mts',
    'ontology/sub-earth/building-bim-lifecycle-ontology.mts',
    'ontology/sub-earth/building-bim-lifecycle-manifest.mts',
    'ontology/catalog/domain-catalog.mts',
    'ontology/wiki/object-wiki.mts',
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(content), rel + ' must not import node:*');
    assert.ok(!content.includes('dangerouslySetInnerHTML'), rel + ' must not use dangerouslySetInnerHTML');
    assert.ok(!/\\u[0-9a-fA-F]{4}/.test(content), rel + ' must not contain literal unicode escapes');
  }
  // Ensure zero private repo source/path leaks in new Phase 6A ontology/script files
  const phase6Files = [
    'ontology/sub-earth/building-bim-lifecycle-ontology.mts',
    'ontology/sub-earth/building-bim-lifecycle-manifest.mts',
    'scripts/sub-earth-phase6-bim-ingest.mts',
  ];
  for (const rel of phase6Files) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!/network-awai-apex|west-manifest|cloud-itonami\/itonami(?!-lib)/.test(content), rel + ' must not reference private repos');
  }
});
