// Kensho Phase 2 Track 2 tests: catalog registration descriptor & L0 3D _GlobeView projection
// (codex:AWAI-4761 / parent AWAI-4721 / closing deferred AWAI-4722 Track A sync).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DOMAIN_CATALOG } from '../ontology/catalog/domain-catalog.mts';
import {
  KENSHO_DDL_SHA256,
  KENSHO_DDL_STATEMENTS,
  KENSHO_PRIMARY_KEYS,
  KENSHO_SCHEMA_VERSION,
  KENSHO_TABLE_NAMES,
  KENSHO_TABLE_SCHEMAS,
  KENSHO_TITLE_PROPERTIES,
  sha256Prefixed,
  type KenshoBundle,
  type KenshoFinding,
  type KenshoSourceClaim,
} from '../src/ontology/kensho-schema.mts';
import {
  KENSHO_CATALOG_REGISTRATION,
  KENSHO_DOMAIN_CATALOG_ENTRY,
  KENSHO_FIXTURE_ENTITY_COUNT,
  KENSHO_FIXTURE_SNAPSHOT_BASIS_CID,
  computeKenshoCatalogDescriptorDigest,
  verifyKenshoCatalogAgainstDomainCatalog,
  verifyKenshoCatalogRegistration,
  type KenshoCatalogRegistrationBody,
} from '../src/ontology/kensho-catalog-entry.mts';
import { TOUKEI_CURATED_FIXTURE } from '../src/kensho/toukei-fixture.mts';
import { runToukeiContradictionAudit } from '../src/kensho/toukei-contradiction.mts';
import { buildToukeiAuditSnapshot } from '../src/kensho/toukei-sql.mts';
import {
  isKenshoGlobeScaleActive,
  normalizeKenshoGlobeScale,
  projectKenshoGlobeView,
  validateKenshoGlobeProjection,
} from '../src/kensho/kensho-globe-projection.mts';
import { buildKenshoGlobeExportPayload } from '../scripts/kensho-globe-export.mts';

function buildFixtureBundle(): KenshoBundle {
  const audit = runToukeiContradictionAudit({
    claims: TOUKEI_CURATED_FIXTURE.claims,
    indicatorRules: TOUKEI_CURATED_FIXTURE.indicatorRules,
    identitySpecs: TOUKEI_CURATED_FIXTURE.identitySpecs,
    evaluatedAt: '2026-12-27T00:00:00.000Z',
  });
  return {
    claims: audit.claims,
    disagreements: audit.disagreements,
    findings: audit.findings,
    allocationPlans: audit.allocationPlans,
  };
}

function resignRegistration(body: KenshoCatalogRegistrationBody) {
  return {
    ...body,
    descriptorDigest: computeKenshoCatalogDescriptorDigest(body),
  };
}

function stripDigest(reg: typeof KENSHO_CATALOG_REGISTRATION): KenshoCatalogRegistrationBody {
  const { descriptorDigest: _discard, ...body } = reg;
  return body;
}

test('kensho-catalog-entry: validates against real kensho-schema.mts, snapshot basisCid, and DOMAIN_CATALOG', () => {
  const selfCheck = verifyKenshoCatalogRegistration(KENSHO_CATALOG_REGISTRATION);
  assert.equal(selfCheck.ok, true);
  if (!selfCheck.ok) return;
  assert.equal(selfCheck.verifiedTableCount, KENSHO_TABLE_NAMES.length);
  assert.equal(selfCheck.ddlSha256, KENSHO_DDL_SHA256);
  assert.match(selfCheck.descriptorDigest, /^sha256:[0-9a-f]{64}$/);

  const compat = verifyKenshoCatalogAgainstDomainCatalog(DOMAIN_CATALOG, KENSHO_CATALOG_REGISTRATION);
  assert.equal(compat.ok, true);
  if (!compat.ok) return;
  assert.equal(compat.totalDomainCount, DOMAIN_CATALOG.length + 1);

  for (const tableName of KENSHO_TABLE_NAMES) {
    const desc = KENSHO_CATALOG_REGISTRATION.tables.find((t) => t.tableName === tableName);
    assert.ok(desc, `missing descriptor for ${tableName}`);
    assert.equal(desc!.primaryKey, KENSHO_PRIMARY_KEYS[tableName]);
    assert.equal(desc!.titleProperty, KENSHO_TITLE_PROPERTIES[tableName]);
    assert.equal(desc!.columnCount, KENSHO_TABLE_SCHEMAS[tableName].length);
    assert.equal(desc!.ddlSha256, sha256Prefixed(KENSHO_DDL_STATEMENTS[tableName]));
  }

  // Matches live fixture audit snapshot basisCid and total row count (45 + 7 + 7 + 1 = 60).
  const audit = runToukeiContradictionAudit({
    claims: TOUKEI_CURATED_FIXTURE.claims,
    indicatorRules: TOUKEI_CURATED_FIXTURE.indicatorRules,
    identitySpecs: TOUKEI_CURATED_FIXTURE.identitySpecs,
    evaluatedAt: '2026-12-27T00:00:00.000Z',
  });
  const snap = buildToukeiAuditSnapshot(audit);
  assert.equal(KENSHO_DOMAIN_CATALOG_ENTRY.basisCid, KENSHO_FIXTURE_SNAPSHOT_BASIS_CID);
  assert.equal(snap.basisCid, KENSHO_FIXTURE_SNAPSHOT_BASIS_CID);
  assert.equal(
    audit.claims.length + audit.disagreements.length + audit.findings.length + audit.allocationPlans.length,
    KENSHO_FIXTURE_ENTITY_COUNT,
  );
  assert.equal(KENSHO_DOMAIN_CATALOG_ENTRY.entityCount, KENSHO_FIXTURE_ENTITY_COUNT);
});

test('kensho-catalog-entry: fail-closed rejects tampered digests, governance violations, verdict fields, write SQL, and collisions', () => {
  const baseBody = stripDigest(KENSHO_CATALOG_REGISTRATION);

  assert.equal(
    verifyKenshoCatalogRegistration({ ...KENSHO_CATALOG_REGISTRATION, ddlSha256: sha256Prefixed('tampered') }).ok,
    false,
  );
  assert.equal(
    verifyKenshoCatalogRegistration({ ...KENSHO_CATALOG_REGISTRATION, descriptorDigest: sha256Prefixed('wrong') }).ok,
    false,
  );
  assert.equal(
    verifyKenshoCatalogRegistration(
      resignRegistration({
        ...baseBody,
        guardrails: { ...baseBody.guardrails, proposalOnly: false as unknown as true },
      }),
    ).ok,
    false,
  );
  assert.equal(
    verifyKenshoCatalogRegistration(
      resignRegistration({
        ...baseBody,
        guardrails: { ...baseBody.guardrails, dataEqualsAuthority: true as unknown as false },
      }),
    ).ok,
    false,
  );
  assert.equal(
    verifyKenshoCatalogRegistration(
      resignRegistration({
        ...baseBody,
        guardrails: { ...baseBody.guardrails, piiExcluded: false as unknown as true },
      }),
    ).ok,
    false,
  );
  assert.equal(
    verifyKenshoCatalogRegistration(
      resignRegistration({
        ...baseBody,
        guardrails: { ...baseBody.guardrails, r2Used: true as unknown as false },
      }),
    ).ok,
    false,
  );
  assert.equal(
    verifyKenshoCatalogRegistration(
      resignRegistration({
        ...baseBody,
        guardrails: { ...baseBody.guardrails, fullTextBytesHeld: 1 as unknown as 0 },
      }),
    ).ok,
    false,
  );
  assert.equal(
    verifyKenshoCatalogRegistration({ ...KENSHO_CATALOG_REGISTRATION, verdict: 'guilty' }).ok,
    false,
  );
  assert.equal(
    verifyKenshoCatalogRegistration({ ...KENSHO_CATALOG_REGISTRATION, nested: { guiltScore: 0.9 } }).ok,
    false,
  );
  assert.equal(
    verifyKenshoCatalogRegistration(
      resignRegistration({
        ...baseBody,
        domainEntry: {
          ...baseBody.domainEntry,
          defaultSqlPreset: 'DELETE FROM KenshoFinding',
        },
      }),
    ).ok,
    false,
  );

  // Duplicate domainId collision against existing catalog must fail closed.
  const collision = verifyKenshoCatalogAgainstDomainCatalog(
    [...DOMAIN_CATALOG, KENSHO_DOMAIN_CATALOG_ENTRY],
    KENSHO_CATALOG_REGISTRATION,
  );
  assert.equal(collision.ok, false);
});

test('kensho-globe-projection: strict L0-only lazy LOD skips L1-L4 with zero bundle reads and zero hook calls', () => {
  assert.equal(normalizeKenshoGlobeScale('L0'), 'earth');
  assert.equal(normalizeKenshoGlobeScale('earth'), 'earth');
  assert.equal(normalizeKenshoGlobeScale('L1'), 'earth-moon');
  assert.equal(normalizeKenshoGlobeScale('L2'), 'solar-system');
  assert.equal(normalizeKenshoGlobeScale('L3'), 'milky-way');
  assert.equal(normalizeKenshoGlobeScale('L4'), 'cosmos');
  assert.equal(normalizeKenshoGlobeScale('pluto'), null);

  assert.equal(isKenshoGlobeScaleActive('earth'), true);
  assert.equal(isKenshoGlobeScaleActive('L0'), true);
  for (const inactive of ['earth-moon', 'solar-system', 'milky-way', 'cosmos', 'L1', 'L2', 'L3', 'L4', 'pluto']) {
    assert.equal(isKenshoGlobeScaleActive(inactive), false, inactive);
  }

  for (const scale of ['earth-moon', 'solar-system', 'milky-way', 'cosmos', 'L1', 'L2', 'L3', 'L4']) {
    let getBundleCalls = 0;
    let onProjectStart = 0;
    let onPointProject = 0;
    let onArcProject = 0;

    const result = projectKenshoGlobeView({
      scale,
      getBundle: () => {
        getBundleCalls += 1;
        throw new Error(`getBundle must NEVER be called at scale ${scale}`);
      },
      hooks: {
        onProjectStart: () => { onProjectStart += 1; },
        onPointProject: () => { onPointProject += 1; },
        onArcProject: () => { onArcProject += 1; },
      },
    });

    assert.equal(result.status, 'skipped-inactive-scale', scale);
    assert.equal(result.computed, false, scale);
    assert.equal(result.points.length, 0, scale);
    assert.equal(result.arcs.length, 0, scale);
    assert.equal(result.unanchoredFindingIds.length, 0, scale);
    assert.equal(result.initialViewState, null, scale);
    assert.equal(result.projectionDigest, null, scale);
    assert.equal(result.computeBudgetReceipt.computed, false, scale);
    assert.equal(result.computeBudgetReceipt.itemsProcessed, 0, scale);
    assert.equal(result.computeBudgetReceipt.computeDurationMs, 0, scale);
    assert.equal(getBundleCalls, 0, scale);
    assert.equal(onProjectStart, 0, scale);
    assert.equal(onPointProject, 0, scale);
    assert.equal(onArcProject, 0, scale);
    assert.equal(result.guardrails.proposalOnly, true);
    assert.equal(result.guardrails.dataEqualsAuthority, false);
    assert.equal(result.guardrails.piiExcluded, true);
    assert.equal(result.guardrails.r2Used, false);
    assert.equal(result.guardrails.fullTextBytesHeld, 0);
    assert.equal(result.guardrails.externalApisUsed, false);
    assert.deepEqual(result.guardrails.externalHosts, []);
    assert.equal(validateKenshoGlobeProjection(result).ok, true, scale);
  }

  for (const invalid of ['pluto', 'L5', '']) {
    let calls = 0;
    assert.throws(
      () => projectKenshoGlobeView({ scale: invalid, getBundle: () => { calls += 1; return buildFixtureBundle(); } }),
      /kensho-globe-invalid-scale/,
      invalid,
    );
    assert.equal(calls, 0, invalid);
  }
});

test('kensho-globe-projection: projects deterministic L0 _GlobeView points/arcs, cross-location arcs, and unanchored handling', () => {
  const bundle = buildFixtureBundle();
  let getBundleCalls = 0;
  let onProjectStart = 0;
  let onPointProject = 0;
  let onArcProject = 0;

  const r1 = projectKenshoGlobeView({
    scale: 'earth',
    getBundle: () => {
      getBundleCalls += 1;
      return bundle;
    },
    hooks: {
      onProjectStart: () => { onProjectStart += 1; },
      onPointProject: () => { onPointProject += 1; },
      onArcProject: () => { onArcProject += 1; },
    },
  });
  const r2 = projectKenshoGlobeView({ scale: 'L0', bundle });

  assert.equal(r1.status, 'projected');
  assert.equal(r1.computed, true);
  assert.equal(r1.scale, 'earth');
  assert.equal(r1.scaleLevel, 0);
  assert.equal(r1.frameId, 'ITRF-WGS84');
  assert.equal(r1.projectionMode, 'globe');
  assert.equal(r1.deckView, '_GlobeView');
  assert.equal(r1.points.length, 7);
  assert.equal(r1.arcs.length, 1);
  assert.equal(r1.unanchoredFindingIds.length, 0);
  assert.equal(getBundleCalls, 1);
  assert.equal(onProjectStart, 1);
  assert.equal(onPointProject, 7);
  assert.equal(onArcProject, 1);

  assert.equal(r2.status, 'projected');
  if (r1.status !== 'projected' || r2.status !== 'projected') return;
  assert.equal(r1.projectionDigest, r2.projectionDigest);
  assert.deepEqual(r1.points, r2.points);
  assert.deepEqual(r1.arcs, r2.arcs);
  assert.equal(validateKenshoGlobeProjection(r1).ok, true);

  const arc = r1.arcs[0];
  assert.equal(arc.arcKind, 'shared-indicator-comparison');
  assert.equal(arc.indicatorCode, 'gov_gross_debt_pct_gdp');
  assert.equal(arc.greatCircle, true);
  assert.ok(arc.distanceKm >= 8800 && arc.distanceKm <= 9100, `unexpected DEU-JPN distanceKm=${arc.distanceKm}`);

  for (const pt of r1.points) {
    assert.equal(pt.proposalOnly, true);
    assert.equal(pt.grantsAuthority, false);
    assert.equal(pt.dataEqualsAuthority, false);
    assert.equal(pt.piiExcluded, true);
    assert.equal(pt.r2Used, false);
    assert.equal(pt.fullTextBytesHeld, 0);
    assert.ok(pt.epistemicStatus === 'hypothesis' || pt.epistemicStatus === 'disagreement');
    assert.ok(pt.geoRefs.length >= 1);
    assert.ok(pt.sourceRefs.length >= 1);
    assert.ok(pt.falsificationCriteria.length >= 1);
    const norm = Math.hypot(pt.ecefUnit[0], pt.ecefUnit[1], pt.ecefUnit[2]);
    assert.ok(Math.abs(norm - 1) < 1e-4, `ecefUnit norm=${norm}`);
  }

  // Synthetic cross-location disagreement (Tokyo vs Washington DC) + unanchored finding.
  const baseClaim: KenshoSourceClaim = {
    schemaVersion: KENSHO_SCHEMA_VERSION,
    proposalOnly: true,
    grantsAuthority: false,
    dataEqualsAuthority: false,
    epistemicStatus: 'observed',
    sourceRefs: [{ url: 'https://data.worldbank.org/indicator/GC.DOD.TOTL.GD.ZS', sha256: sha256Prefixed('x') }],
    falsificationCriteria: ['Verify against harmonized bilateral table.'],
    piiExcluded: true,
    r2Used: false,
    storageBackend: 'local-fixture',
    payloadRetentionMode: 'metadata-only',
    fullTextBytesHeld: 0,
    geoRefs: [{ lat: 35.6762, lon: 139.6503, countryIso3: 'JPN', label: 'Tokyo' }],
    claimId: 'syn-left',
    domain: 'official-statistics',
    track: 'synthetic',
    agency: 'agency-a',
    indicatorCode: 'bilateral_trade_usd_bn',
    indicatorLabel: 'Bilateral Trade',
    entityCode: 'JPN',
    period: '2025',
    vintage: 'v1',
    value: 150,
    unit: 'usd-bn',
    methodologyTag: 'M1',
    baseYear: null,
    seasonalAdjustment: null,
    basketVersion: null,
    accountingBasis: null,
    observedAt: '2026-12-27T00:00:00.000Z',
  };
  const rightClaim: KenshoSourceClaim = {
    ...baseClaim,
    claimId: 'syn-right',
    agency: 'agency-b',
    entityCode: 'USA',
    value: 132,
    geoRefs: [{ lat: 38.9072, lon: -77.0369, countryIso3: 'USA', label: 'Washington DC' }],
  };
  const unanchoredClaim: KenshoSourceClaim = {
    ...baseClaim,
    claimId: 'syn-unanchored',
    geoRefs: undefined,
  };
  const synDis = {
    schemaVersion: KENSHO_SCHEMA_VERSION,
    proposalOnly: true as const,
    grantsAuthority: false as const,
    dataEqualsAuthority: false as const,
    epistemicStatus: 'disagreement' as const,
    sourceRefs: baseClaim.sourceRefs,
    falsificationCriteria: ['Compare mirror trade statistics CIF/FOB adjustments.'],
    piiExcluded: true as const,
    r2Used: false as const,
    storageBackend: 'local-fixture' as const,
    payloadRetentionMode: 'metadata-only' as const,
    fullTextBytesHeld: 0,
    geoRefs: [{ lat: 35.6762, lon: 139.6503, countryIso3: 'JPN', label: 'Tokyo' }],
    disagreementId: 'syn-dis-xloc',
    domain: 'official-statistics',
    track: 'synthetic',
    detectorKind: 'cross-agency-divergence',
    entityCode: 'JPN',
    indicatorCode: 'bilateral_trade_usd_bn',
    period: '2025',
    leftClaimId: 'syn-left',
    rightClaimId: 'syn-right',
    leftAgency: 'agency-a',
    rightAgency: 'agency-b',
    leftValue: 150,
    rightValue: 132,
    deltaAbs: 18,
    deltaRelPct: 12.766,
    toleranceAbs: 3,
    toleranceRelPct: 4,
    summary: 'Mirror trade gap.',
    competingBenignExplanations: ['CIF vs FOB freight valuation.'],
    detectedAt: '2026-12-27T00:00:00.000Z',
  };
  const synUnanchoredDis = {
    ...synDis,
    disagreementId: 'syn-dis-unanchored',
    leftClaimId: 'syn-unanchored',
    rightClaimId: null,
    rightAgency: null,
    geoRefs: undefined,
  };
  const synFindings: KenshoFinding[] = [
    {
      schemaVersion: KENSHO_SCHEMA_VERSION,
      proposalOnly: true,
      grantsAuthority: false,
      dataEqualsAuthority: false,
      epistemicStatus: 'disagreement',
      sourceRefs: baseClaim.sourceRefs,
      falsificationCriteria: ['Check CIF/FOB mirror adjustment.'],
      piiExcluded: true,
      r2Used: false,
      storageBackend: 'local-fixture',
      payloadRetentionMode: 'metadata-only',
      fullTextBytesHeld: 0,
      geoRefs: [{ lat: 35.6762, lon: 139.6503, countryIso3: 'JPN', label: 'Tokyo' }],
      findingId: 'syn-fnd-xloc',
      domain: 'official-statistics',
      track: 'synthetic',
      disagreementId: 'syn-dis-xloc',
      detectorKind: 'cross-agency-divergence',
      entityCode: 'JPN',
      indicatorCode: 'bilateral_trade_usd_bn',
      period: '2025',
      title: 'Mirror trade disagreement',
      description: 'Mirror trade gap warrants CIF/FOB check.',
      severityBand: 'elevated',
      competingBenignExplanations: ['CIF vs FOB valuation.'],
      structuralHypotheses: ['Transit hub attribution lag.'],
      recommendedVerificationSteps: ['Reconcile customs tables.'],
      claimIds: ['syn-left', 'syn-right'],
      murakumoEnrichmentDigest: null,
      generatedAt: '2026-12-27T00:00:00.000Z',
    },
    {
      schemaVersion: KENSHO_SCHEMA_VERSION,
      proposalOnly: true,
      grantsAuthority: false,
      dataEqualsAuthority: false,
      epistemicStatus: 'hypothesis',
      sourceRefs: baseClaim.sourceRefs,
      falsificationCriteria: ['Locate geographic scope metadata.'],
      piiExcluded: true,
      r2Used: false,
      storageBackend: 'local-fixture',
      payloadRetentionMode: 'metadata-only',
      fullTextBytesHeld: 0,
      geoRefs: undefined,
      findingId: 'syn-fnd-unanchored',
      domain: 'official-statistics',
      track: 'synthetic',
      disagreementId: 'syn-dis-unanchored',
      detectorKind: 'cross-agency-divergence',
      entityCode: 'JPN',
      indicatorCode: 'bilateral_trade_usd_bn',
      period: '2025',
      title: 'Unanchored finding',
      description: 'No geoRefs present; must not fabricate coordinates.',
      severityBand: 'low',
      competingBenignExplanations: ['Aggregate series omits country centroid.'],
      structuralHypotheses: ['Missing spatial tag.'],
      recommendedVerificationSteps: ['Verify upstream geographic metadata.'],
      claimIds: ['syn-unanchored'],
      murakumoEnrichmentDigest: null,
      generatedAt: '2026-12-27T00:00:00.000Z',
    },
  ];
  const synRes = projectKenshoGlobeView({
    scale: 'earth',
    bundle: {
      claims: [baseClaim, rightClaim, unanchoredClaim],
      disagreements: [synDis, synUnanchoredDis],
      findings: synFindings,
      allocationPlans: [],
    },
  });
  assert.equal(synRes.status, 'projected');
  assert.equal(synRes.points.length, 1);
  assert.deepEqual(synRes.unanchoredFindingIds, ['syn-fnd-unanchored']);
  assert.equal(synRes.summary.unanchoredCount, 1);
  assert.equal(synRes.arcs.length, 1);
  assert.equal(synRes.arcs[0].arcKind, 'cross-location-disagreement');
  assert.ok(synRes.arcs[0].distanceKm >= 10_700 && synRes.arcs[0].distanceKm <= 11_100);
});

test('kensho-globe-projection: fail-closed rejects governance tampering and forbidden verdict fields', () => {
  const bundle = buildFixtureBundle();
  const projected = projectKenshoGlobeView({ scale: 'earth', bundle });
  const skipped = projectKenshoGlobeView({ scale: 'solar-system', bundle });

  assert.equal(validateKenshoGlobeProjection({ ...projected, projectionDigest: sha256Prefixed('bad') }).ok, false);
  assert.equal(validateKenshoGlobeProjection({ ...projected, verdict: 'guilty' }).ok, false);
  assert.equal(
    validateKenshoGlobeProjection({
      ...projected,
      guardrails: { ...projected.guardrails, proposalOnly: false },
    }).ok,
    false,
  );
  assert.equal(
    validateKenshoGlobeProjection({
      ...skipped,
      points: [projected.points[0]],
    }).ok,
    false,
  );

  assert.throws(
    () =>
      projectKenshoGlobeView({
        scale: 'earth',
        bundle: {
          ...bundle,
          findings: [{ ...bundle.findings[0], verdict: 'guilty' } as unknown as KenshoFinding],
        },
      }),
    /kensho-globe-forbidden-field/,
  );
  assert.throws(
    () =>
      projectKenshoGlobeView({
        scale: 'earth',
        bundle: {
          ...bundle,
          claims: [{ ...bundle.claims[0], r2Used: true } as unknown as KenshoSourceClaim],
        },
      }),
    /kensho-globe-invalid-bundle/,
  );
  assert.throws(
    () =>
      projectKenshoGlobeView({
        scale: 'earth',
        bundle: {
          ...bundle,
          claims: [{ ...bundle.claims[0], fullTextBytesHeld: 64 }],
        },
      }),
    /kensho-globe-invalid-bundle/,
  );
});

test('kensho-globe-export & source hygiene: CLI payload verified, zero external APIs, zero literal unicode escapes', () => {
  const payload = buildKenshoGlobeExportPayload();
  assert.equal(payload.catalogRegistration.selfCheckOk, true);
  assert.equal(payload.catalogRegistration.domainCatalogCompatible, true);
  assert.equal(payload.projectionValid, true);
  assert.equal(payload.projection.status, 'projected');
  assert.equal(payload.projection.points.length, 7);
  assert.equal(payload.projection.arcs.length, 1);
  assert.equal(payload.lazyLodScaleMatrix.length, 5);
  assert.equal(payload.guardrails.proposalOnly, true);
  assert.equal(payload.guardrails.dataEqualsAuthority, false);
  assert.equal(payload.guardrails.piiExcluded, true);
  assert.equal(payload.guardrails.r2Used, false);
  assert.equal(payload.guardrails.fullTextBytesHeld, 0);
  assert.equal(payload.guardrails.externalApisUsed, false);
  assert.equal(payload.guardrails.nonAccusatoryPolicyPassed, true);

  for (const row of payload.lazyLodScaleMatrix) {
    if (row.scale === 'earth') {
      assert.equal(row.computed, true);
      assert.equal(row.getBundleCalls, 1);
    } else {
      assert.equal(row.computed, false);
      assert.equal(row.getBundleCalls, 0);
      assert.equal(row.itemsProcessed, 0);
      assert.equal(row.pointCount, 0);
      assert.equal(row.arcCount, 0);
    }
  }

  const pureFiles = [
    'src/ontology/kensho-catalog-entry.mts',
    'src/kensho/kensho-globe-projection.mts',
  ];
  const allNewFiles = [
    ...pureFiles,
    'scripts/kensho-globe-export.mts',
  ];
  const externalHostRe =
    /ssd\.jpl\.nasa\.gov|api\.nasa\.gov|tile\.openstreetmap\.org|api\.mapbox\.com|maps\.googleapis\.com|unpkg\.com|cdn\.jsdelivr\.net/;

  for (const rel of allNewFiles) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!content.includes('dangerouslySetInnerHTML'), `${rel} must not use dangerouslySetInnerHTML`);
    assert.ok(!/\\u[0-9a-fA-F]{4}/.test(content), `${rel} must not contain literal unicode escapes`);
    assert.ok(!externalHostRe.test(content), `${rel} must not reference external map/astronomy API hosts`);
  }
  for (const rel of pureFiles) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!/\bfetch\s*\(/.test(content), `${rel} must not call fetch()`);
  }
});
