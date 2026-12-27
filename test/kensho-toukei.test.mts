import test from 'node:test';
import assert from 'node:assert/strict';
import { executeOntologySqlFunction, executeSql, SqlError } from '../src/ontology-sql.mts';
import { cidFor, CODEC_DAG_CBOR } from '../src/cid.mts';
import { encodeDagCbor } from '../src/dag-cbor.mts';
import {
  KENSHO_DDL_SHA256,
  KENSHO_DDL_STATEMENTS,
  KENSHO_SCHEMA_VERSION,
  KENSHO_TABLE_NAMES,
  KENSHO_TABLE_SCHEMAS,
  buildKenshoOntologySnapshot,
  canonicalJsonStringify,
  kenshoAllowedSources,
  kenshoDatasetSqlTables,
  sha256Prefixed,
  validateKenshoAllocationPlan,
  validateKenshoDisagreement,
  validateKenshoFinding,
  validateKenshoSourceClaim,
  validatePublicHttpsUrl,
  type KenshoAllocationPlan,
  type KenshoDisagreement,
  type KenshoFinding,
  type KenshoSourceClaim,
} from '../src/ontology/kensho-schema.mts';
import { TOUKEI_CURATED_FIXTURE } from '../src/kensho/toukei-fixture.mts';
import { runToukeiContradictionAudit } from '../src/kensho/toukei-contradiction.mts';
import {
  TOUKEI_SQL_QUERIES,
  buildToukeiAuditSnapshot,
  evaluateToukeiSqlQueries,
} from '../src/kensho/toukei-sql.mts';
import {
  checkMurakumoReadiness,
  runBoundedMurakumoPilot,
  validateMurakumoExplanationOutput,
  type FetchLike,
} from '../scripts/kensho-toukei-audit.mts';

function makeBaseClaim(overrides: Record<string, unknown> = {}): KenshoSourceClaim {
  return {
    schemaVersion: KENSHO_SCHEMA_VERSION,
    proposalOnly: true,
    grantsAuthority: false,
    dataEqualsAuthority: false,
    epistemicStatus: 'observed',
    sourceRefs: [
      {
        url: 'https://data.worldbank.org/indicator/GC.DOD.TOTL.GD.ZS',
        sha256: sha256Prefixed('wb-sample'),
        publisher: 'World Bank',
        retrievedAt: '2026-12-27T00:00:00.000Z',
        commercialOk: false,
        licenseVerified: false,
      },
    ],
    falsificationCriteria: ['Confirm against harmonized IMF GFSM release.'],
    piiExcluded: true,
    r2Used: false,
    storageBackend: 'backblaze-b2',
    payloadRetentionMode: 'metadata-only',
    fullTextBytesHeld: 0,
    commercialOk: false,
    licenseVerified: false,
    geoRefs: [{ lat: 35.6762, lon: 139.6503, countryIso3: 'JPN', label: 'Tokyo' }],
    claimId: 'clm-unit-1',
    domain: 'official-statistics',
    track: 'track-a-toukei',
    agency: 'world-bank-wdi',
    indicatorCode: 'gov_gross_debt_pct_gdp',
    indicatorLabel: 'General Government Gross Debt',
    entityCode: 'JPN',
    period: '2024',
    vintage: 'v1',
    value: 251.2,
    unit: 'pct-gdp',
    methodologyTag: 'GFSM-2014',
    baseYear: 2020,
    seasonalAdjustment: null,
    basketVersion: null,
    accountingBasis: 'gross-consolidated',
    observedAt: '2026-12-27T00:00:00.000Z',
    ...overrides,
  } as KenshoSourceClaim;
}

function makeBaseDisagreement(overrides: Record<string, unknown> = {}): KenshoDisagreement {
  return {
    schemaVersion: KENSHO_SCHEMA_VERSION,
    proposalOnly: true,
    grantsAuthority: false,
    dataEqualsAuthority: false,
    epistemicStatus: 'disagreement',
    sourceRefs: makeBaseClaim().sourceRefs,
    falsificationCriteria: ['Reconcile institutional perimeter.'],
    piiExcluded: true,
    r2Used: false,
    storageBackend: 'backblaze-b2',
    payloadRetentionMode: 'metadata-only',
    fullTextBytesHeld: 0,
    geoRefs: [{ lat: 35.6762, lon: 139.6503, countryIso3: 'JPN', label: 'Tokyo' }],
    disagreementId: 'dis-unit-1',
    domain: 'official-statistics',
    track: 'track-a-toukei',
    detectorKind: 'cross-agency-divergence',
    entityCode: 'JPN',
    indicatorCode: 'gov_gross_debt_pct_gdp',
    period: '2024',
    leftClaimId: 'clm-unit-1',
    rightClaimId: null,
    leftAgency: 'world-bank-wdi',
    rightAgency: null,
    leftValue: 251.2,
    rightValue: 216.4,
    deltaAbs: 34.8,
    deltaRelPct: 14.8845,
    toleranceAbs: 3.0,
    toleranceRelPct: 4.0,
    summary: 'Cross-agency divergence detected.',
    competingBenignExplanations: ['Consolidation scope differs across agencies.'],
    detectedAt: '2026-12-27T00:00:00.000Z',
    ...overrides,
  } as KenshoDisagreement;
}

function makeBaseFinding(overrides: Record<string, unknown> = {}): KenshoFinding {
  return {
    schemaVersion: KENSHO_SCHEMA_VERSION,
    proposalOnly: true,
    grantsAuthority: false,
    dataEqualsAuthority: false,
    epistemicStatus: 'hypothesis',
    sourceRefs: makeBaseClaim().sourceRefs,
    falsificationCriteria: ['Check harmonized table.'],
    piiExcluded: true,
    r2Used: false,
    storageBackend: 'backblaze-b2',
    payloadRetentionMode: 'metadata-only',
    fullTextBytesHeld: 0,
    geoRefs: [{ lat: 35.6762, lon: 139.6503, countryIso3: 'JPN', label: 'Tokyo' }],
    findingId: 'fnd-unit-1',
    domain: 'official-statistics',
    track: 'track-a-toukei',
    disagreementId: 'dis-unit-1',
    detectorKind: 'cross-agency-divergence',
    entityCode: 'JPN',
    indicatorCode: 'gov_gross_debt_pct_gdp',
    period: '2024',
    title: '[cross-agency-divergence] JPN gov_gross_debt_pct_gdp (2024)',
    description: 'Cross-agency gap exceeds configured tolerance.',
    severityBand: 'high',
    competingBenignExplanations: ['Consolidation perimeter differs.'],
    structuralHypotheses: ['Valuation basis reduces headline comparability.'],
    recommendedVerificationSteps: ['Review published reconciliation table.'],
    claimIds: ['clm-unit-1'],
    murakumoEnrichmentDigest: null,
    generatedAt: '2026-12-27T00:00:00.000Z',
    ...overrides,
  } as KenshoFinding;
}

function makeBasePlan(overrides: Record<string, unknown> = {}): KenshoAllocationPlan {
  return {
    schemaVersion: KENSHO_SCHEMA_VERSION,
    proposalOnly: true,
    grantsAuthority: false,
    dataEqualsAuthority: false,
    epistemicStatus: 'hypothesis',
    sourceRefs: makeBaseClaim().sourceRefs,
    falsificationCriteria: ['Hold if Murakumo free <= 2.'],
    piiExcluded: true,
    r2Used: false,
    storageBackend: 'backblaze-b2',
    payloadRetentionMode: 'metadata-only',
    fullTextBytesHeld: 0,
    geoRefs: [{ lat: 35.6762, lon: 139.6503, countryIso3: 'JPN', label: 'Tokyo' }],
    planId: 'plan-unit-1',
    scope: 'codex:AWAI-4722',
    track: 'track-a-toukei',
    findingIds: ['fnd-unit-1'],
    budgetType: 'murakumo-slots',
    maxConcurrentSlots: 2,
    headroomReserveSlots: 2,
    priorityRank: 2,
    rationale: 'Bounded pilot preserving 2/8 reserve.',
    requiresOwner: false,
    createdAt: '2026-12-27T00:00:00.000Z',
    ...overrides,
  } as KenshoAllocationPlan;
}

test('kensho-schema: validates all 4 object types, Earth-Map-First geoRefs, DDL alignment, and snapshot verification', () => {
  const claim = makeBaseClaim();
  const disagreement = makeBaseDisagreement();
  const finding = makeBaseFinding();
  const plan = makeBasePlan();

  assert.equal(validateKenshoSourceClaim(claim).ok, true);
  assert.equal(validateKenshoDisagreement(disagreement).ok, true);
  assert.equal(validateKenshoFinding(finding).ok, true);
  assert.equal(validateKenshoAllocationPlan(plan).ok, true);

  assert.match(KENSHO_DDL_SHA256, /^sha256:[0-9a-f]{64}$/);
  const sqlTables = kenshoDatasetSqlTables();
  assert.equal(sqlTables.size, KENSHO_TABLE_NAMES.length);
  for (const name of KENSHO_TABLE_NAMES) {
    assert.match(KENSHO_DDL_STATEMENTS[name], new RegExp(`CREATE TABLE ${name}`));
    const tbl = sqlTables.get(name.toLowerCase());
    assert.ok(tbl, name);
    assert.deepEqual(
      [...tbl!.columnTypes!.keys()].sort(),
      KENSHO_TABLE_SCHEMAS[name].map((c) => c.name).sort(),
    );
  }

  const snap = buildKenshoOntologySnapshot(
    { claims: [claim], disagreements: [disagreement], findings: [finding], allocationPlans: [plan] },
    { id: 'kensho-schema-unit' },
  );
  assert.equal(snap.b2Compatible, true);
  assert.equal(snap.durableObjectsUsed, false);
  assert.equal(snap.r2Used, false);
  assert.equal(snap.verified.basisCid, snap.basisCid);
});

test('kensho-schema: fail-closed rejects governance violations, SSRF URLs, bad geoRefs, forbidden verdict fields, and unapproved full-text retention', () => {
  assert.equal(validateKenshoSourceClaim(makeBaseClaim({ proposalOnly: false })).ok, false);
  assert.equal(validateKenshoSourceClaim(makeBaseClaim({ grantsAuthority: true })).ok, false);
  assert.equal(validateKenshoSourceClaim(makeBaseClaim({ dataEqualsAuthority: true })).ok, false);
  assert.equal(validateKenshoSourceClaim(makeBaseClaim({ piiExcluded: false })).ok, false);
  assert.equal(validateKenshoSourceClaim(makeBaseClaim({ r2Used: true })).ok, false);
  assert.equal(validateKenshoSourceClaim(makeBaseClaim({ falsificationCriteria: [] })).ok, false);
  assert.equal(validateKenshoSourceClaim(makeBaseClaim({ sourceRefs: [] })).ok, false);
  assert.equal(validateKenshoSourceClaim(makeBaseClaim({ epistemicStatus: 'verified' })).ok, false);
  assert.equal(validateKenshoDisagreement(makeBaseDisagreement({ epistemicStatus: 'observed' })).ok, false);
  assert.equal(validateKenshoFinding(makeBaseFinding({ epistemicStatus: 'observed' })).ok, false);
  assert.equal(validateKenshoAllocationPlan(makeBasePlan({ epistemicStatus: 'observed' })).ok, false);

  // URL SSRF and scope guardrails
  for (const badUrl of [
    'http://data.worldbank.org/indicator/GC.DOD.TOTL.GD.ZS',
    'https://127.0.0.1/internal',
    'https://169.254.169.254/latest/meta-data',
    'https://10.0.0.5/secret',
    'https://192.168.1.1/router',
    'https://[::1]/loopback',
    'https://localhost/local',
    'https://api.gftd.example/v1/data',
    'https://user:pass@example.com/resource',
  ]) {
    assert.ok(validatePublicHttpsUrl(badUrl) !== null, `expected reject for ${badUrl}`);
    assert.equal(
      validateKenshoSourceClaim(
        makeBaseClaim({ sourceRefs: [{ url: badUrl, sha256: sha256Prefixed('x') }] }),
      ).ok,
      false,
      badUrl,
    );
  }
  assert.equal(
    validateKenshoSourceClaim(
      makeBaseClaim({ sourceRefs: [{ url: 'https://data.worldbank.org/test', sha256: 'not-a-digest' }] }),
    ).ok,
    false,
  );

  // Earth-Map-First geoRefs bounds
  assert.equal(validateKenshoSourceClaim(makeBaseClaim({ geoRefs: [{ lat: 95, lon: 10 }] })).ok, false);
  assert.equal(validateKenshoSourceClaim(makeBaseClaim({ geoRefs: [{ lat: 35, lon: 181 }] })).ok, false);
  assert.equal(validateKenshoSourceClaim(makeBaseClaim({ geoRefs: [{ lat: 35, lon: 139, countryIso3: 'jp' }] })).ok, false);

  // Forbidden verdict/guilt/accusation fields (top-level and nested)
  for (const extra of [
    { verdict: 'guilty' },
    { guiltScore: 0.9 },
    { accusationScore: 0.8 },
    { fraudScore: 0.7 },
    { nested: { fraudConfirmed: true } },
  ]) {
    assert.equal(validateKenshoSourceClaim(makeBaseClaim(extra)).ok, false);
    assert.equal(validateKenshoDisagreement(makeBaseDisagreement(extra)).ok, false);
    assert.equal(validateKenshoFinding(makeBaseFinding(extra)).ok, false);
    assert.equal(validateKenshoAllocationPlan(makeBasePlan(extra)).ok, false);
  }

  // AWAI-4607 payload retention rule
  assert.equal(validateKenshoSourceClaim(makeBaseClaim({ fullTextBytesHeld: 128 })).ok, false);
  assert.equal(
    validateKenshoSourceClaim(
      makeBaseClaim({ payloadRetentionMode: 'commercial-ok-body', fullTextBytesHeld: 128, commercialOk: false, licenseVerified: true }),
    ).ok,
    false,
  );
  assert.equal(
    validateKenshoSourceClaim(
      makeBaseClaim({ payloadRetentionMode: 'commercial-ok-body', fullTextBytesHeld: 128, commercialOk: true, licenseVerified: true }),
    ).ok,
    false, // sourceRef lacks commercialOk & licenseVerified
  );
  assert.equal(
    validateKenshoSourceClaim(
      makeBaseClaim({
        payloadRetentionMode: 'commercial-ok-body',
        fullTextBytesHeld: 128,
        commercialOk: true,
        licenseVerified: true,
        sourceRefs: [
          {
            url: 'https://data.worldbank.org/indicator/GC.DOD.TOTL.GD.ZS',
            sha256: sha256Prefixed('cc-by-4'),
            licenseId: 'CC-BY-4.0',
            commercialOk: true,
            licenseVerified: true,
          },
        ],
      }),
    ).ok,
    true,
  );
});

test('toukei-contradiction: detects all 4 contradiction classes, excludes clean negative controls, preserves null unmeasured, and is deterministic', () => {
  const r1 = runToukeiContradictionAudit({
    claims: TOUKEI_CURATED_FIXTURE.claims,
    indicatorRules: TOUKEI_CURATED_FIXTURE.indicatorRules,
    identitySpecs: TOUKEI_CURATED_FIXTURE.identitySpecs,
    evaluatedAt: '2026-12-27T00:00:00.000Z',
  });
  const r2 = runToukeiContradictionAudit({
    claims: TOUKEI_CURATED_FIXTURE.claims,
    indicatorRules: TOUKEI_CURATED_FIXTURE.indicatorRules,
    identitySpecs: TOUKEI_CURATED_FIXTURE.identitySpecs,
    evaluatedAt: '2026-12-27T00:00:00.000Z',
  });
  assert.equal(r1.inputDigest, r2.inputDigest);
  assert.equal(canonicalJsonStringify(r1), canonicalJsonStringify(r2));

  assert.deepEqual(r1.summary.byDetector, {
    'cross-agency-divergence': 2,
    'methodology-definition-shift': 2,
    'arithmetic-identity-break': 2,
    'revision-drift': 1,
  });
  assert.equal(r1.summary.disagreementCount, 7);
  assert.equal(r1.summary.findingCount, 7);
  assert.equal(r1.summary.allocationPlanCount, 1);

  // Positive assertions per detector
  const byId = new Map(r1.disagreements.map((d) => [d.disagreementId, d]));
  const jpnDebt = byId.get('dis-xagency-jpn-gov-gross-debt-pct-gdp-2024-jp-mof-world-bank-wdi');
  assert.ok(jpnDebt);
  assert.equal(jpnDebt!.deltaAbs, 34.8);
  const deuDebt = byId.get('dis-xagency-deu-gov-gross-debt-pct-gdp-2024-ecb-sdw-world-bank-wdi');
  assert.ok(deuDebt);
  assert.equal(deuDebt!.deltaAbs, 7.3);

  const jpnWage = byId.get('dis-shift-jpn-real-wage-index-jp-mhlw-2023-to-2024');
  assert.ok(jpnWage);
  assert.equal(jpnWage!.deltaAbs, 5.2);
  const gbrUnemp = byId.get('dis-shift-gbr-unemployment-rate-pct-uk-ons-2023-to-2024');
  assert.ok(gbrUnemp);
  assert.equal(gbrUnemp!.deltaAbs, 0.9);

  const jpnCofog = byId.get('dis-ident-id-jpn-cofog-2024');
  assert.ok(jpnCofog);
  assert.equal(jpnCofog!.deltaAbs, 7.7);
  const deuPop = byId.get('dis-ident-id-deu-pop-balance-2024');
  assert.ok(deuPop);
  assert.equal(deuPop!.deltaAbs, 256);

  const jpnGdpDrift = byId.get('dis-revdrift-jpn-real-gdp-qoq-annualized-pct-jp-cao');
  assert.ok(jpnGdpDrift);
  assert.equal(jpnGdpDrift!.deltaAbs, 0.725);

  // Negative controls must NOT trigger
  assert.equal(r1.disagreements.some((d) => d.entityCode === 'USA' && d.indicatorCode === 'cpi_annual_yoy_pct'), false);
  assert.equal(r1.disagreements.some((d) => d.entityCode === 'FRA' && d.indicatorCode === 'hicp_index'), false);
  assert.equal(r1.disagreements.some((d) => d.entityCode === 'FRA' && d.indicatorCode === 'fiscal_balance_eur_bn'), false);
  assert.equal(r1.disagreements.some((d) => d.entityCode === 'USA' && d.indicatorCode === 'real_gdp_qoq_annualized_pct'), false);

  // Unmeasured identity control preserves null (never coerced to 0)
  assert.equal(r1.unmeasuredIdentities.length, 1);
  assert.equal(r1.unmeasuredIdentities[0].identityId, 'id-gbr-fiscal-balance-2024');
  assert.equal(r1.unmeasuredIdentities[0].reason, 'missing-or-null-claim');
  assert.deepEqual(r1.unmeasuredIdentities[0].missingClaimIds, [
    'clm-gbr-fiscal-bal-2024',
    'clm-gbr-fiscal-exp-2024',
  ]);
  assert.equal(r1.disagreements.some((d) => d.entityCode === 'GBR' && d.indicatorCode === 'fiscal_balance_gbp_bn'), false);

  // Every disagreement & finding keeps strict non-accusatory invariants
  for (const f of r1.findings) {
    assert.equal(f.proposalOnly, true);
    assert.equal(f.grantsAuthority, false);
    assert.equal(f.dataEqualsAuthority, false);
    assert.ok(f.epistemicStatus === 'hypothesis' || f.epistemicStatus === 'disagreement');
    assert.ok(f.competingBenignExplanations.length >= 1);
    assert.ok(f.falsificationCriteria.length >= 1);
  }
});

test('toukei-sql: executes all read-only Palantir-dialect queries, parameterized function, and enforces read-only security', () => {
  const audit = runToukeiContradictionAudit({
    claims: TOUKEI_CURATED_FIXTURE.claims,
    indicatorRules: TOUKEI_CURATED_FIXTURE.indicatorRules,
    identitySpecs: TOUKEI_CURATED_FIXTURE.identitySpecs,
    evaluatedAt: '2026-12-27T00:00:00.000Z',
  });
  const snap = buildToukeiAuditSnapshot(audit);
  const summaries = evaluateToukeiSqlQueries(snap.verified);
  const byQuery = new Map(summaries.map((s) => [s.queryId, s]));

  assert.equal(summaries.length, Object.keys(TOUKEI_SQL_QUERIES).length);
  for (const s of summaries) {
    assert.equal(s.readOnly, true, s.queryId);
    assert.equal(s.basisCid, snap.basisCid, s.queryId);
  }

  const xAgency = byQuery.get('crossAgencyDivergence')!;
  assert.equal(xAgency.rowCount, 2);
  assert.deepEqual(xAgency.rows.map((r) => r.entityCode), ['JPN', 'DEU']);
  assert.equal(xAgency.rows[0].deltaAbs, 34.8);
  assert.equal(xAgency.rows[1].deltaAbs, 7.3);

  const shifts = byQuery.get('methodologyShift')!;
  assert.equal(shifts.rowCount, 2);
  assert.deepEqual(shifts.rows.map((r) => r.entityCode), ['GBR', 'JPN']);

  const drift = byQuery.get('revisionDriftSummary')!;
  assert.equal(drift.rowCount, 1);
  assert.equal(drift.rows[0].entityCode, 'JPN');
  assert.equal(drift.rows[0].revisedPeriods, 4);
  assert.equal(drift.rows[0].downwardCount, 4);
  assert.equal(drift.rows[0].meanDrift, -0.725);

  const summary = byQuery.get('disagreementSummaryByDetector')!;
  assert.equal(summary.rowCount, 4);

  const geo = byQuery.get('findingsGeoProjection')!;
  assert.equal(geo.rowCount, 7);
  for (const row of geo.rows) {
    assert.equal(typeof row.primaryLat, 'number');
    assert.equal(typeof row.primaryLon, 'number');
    assert.match(String(row.primaryCountryIso3), /^[A-Z]{3}$/);
    assert.equal(row.dataEqualsAuthority, false);
  }

  const gov = byQuery.get('governanceInvariantAudit')!;
  assert.equal(gov.rowCount, 4);
  for (const row of gov.rows) {
    assert.equal(row.violationCount, 0, String(row.tableName));
    assert.equal(row.dataEqualsAuthority, false);
  }

  // Parameterized Ontology SQL function
  const jpnOnly = executeOntologySqlFunction(snap.verified, 'listKenshoFindingsByEntity', { entityCode: 'JPN' });
  assert.equal(jpnOnly.rowCount, 4);
  assert.equal(jpnOnly.rows.every((r: Record<string, unknown>) => r.entityCode === 'JPN'), true);

  // Read-only enforcement, allowedSources fail-closed, basisCid pin
  for (const writeSql of [
    "DELETE FROM KenshoFinding WHERE entityCode = 'JPN'",
    "UPDATE KenshoFinding SET severityBand = 'low'",
    "INSERT INTO KenshoFinding VALUES ('x')",
    'CREATE TABLE evil (id STRING)',
  ]) {
    assert.throws(
      () => executeSql(snap.verified, writeSql, { allowedSources: kenshoAllowedSources() }),
      (err: unknown) => err instanceof SqlError && (err as { code?: string }).code === 'sql-write-refused',
      writeSql,
    );
  }
  assert.equal(executeSql(snap.verified, 'SELECT * FROM KenshoFinding', { allowedSources: [] }).rowCount, 0);
  const wrongCid = cidFor(encodeDagCbor({ wrong: true }), CODEC_DAG_CBOR);
  assert.throws(
    () => executeSql(snap.verified, 'SELECT * FROM KenshoFinding', { basisCid: wrongCid }),
    /basis-cid-mismatch/,
  );
});

test('kensho-toukei-audit: Murakumo pilot preserves headroom reserve, enforces <=2 concurrency, and validates non-accusatory JSON', async () => {
  const audit = runToukeiContradictionAudit({
    claims: TOUKEI_CURATED_FIXTURE.claims,
    indicatorRules: TOUKEI_CURATED_FIXTURE.indicatorRules,
    identitySpecs: TOUKEI_CURATED_FIXTURE.identitySpecs,
    evaluatedAt: '2026-12-27T00:00:00.000Z',
  });

  // 1. free = 2 -> HOLD with zero inference calls
  let chatCalls = 0;
  const holdFetch: FetchLike = async (input) => {
    const url = String(input);
    if (url.includes('/ready')) {
      return new Response(JSON.stringify({
        ok: true,
        models: { 'qwen4-35b-a3b': { ready: 8, free: 2, busy: 6 } },
        inference: { 'request-capacity': { configured: 8, available: 2 } },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    chatCalls += 1;
    return new Response('{}', { status: 500 });
  };
  const holdReady = await checkMurakumoReadiness('https://api.murakumo.cloud/ready?model=qwen4-35b-a3b', holdFetch);
  assert.equal(holdReady.admitted, false);
  assert.equal(holdReady.status, 'hold');
  const holdPilot = await runBoundedMurakumoPilot(audit.findings, { fetchImpl: holdFetch });
  assert.equal(holdPilot.status, 'hold');
  assert.equal(holdPilot.attemptedItems, 0);
  assert.equal(holdPilot.acceptRate, null);
  assert.equal(chatCalls, 0);

  // 2. free = 0 -> HOLD, network error -> HOLD
  const zeroFetch: FetchLike = async () => new Response(JSON.stringify({
    ok: true,
    models: { 'qwen4-35b-a3b': { ready: 8, free: 0, busy: 8 } },
  }), { status: 200 });
  assert.equal((await checkMurakumoReadiness('https://api.murakumo.cloud/ready?model=qwen4-35b-a3b', zeroFetch)).admitted, false);
  const errFetch: FetchLike = async () => { throw new Error('network down'); };
  assert.equal((await checkMurakumoReadiness('https://api.murakumo.cloud/ready?model=qwen4-35b-a3b', errFetch)).admitted, false);

  // 3. Output validator accepts neutral JSON and rejects accusatory / invalid payloads
  const validOut = validateMurakumoExplanationOutput(JSON.stringify({
    epistemicStatus: 'hypothesis',
    benignExplanations: ['Differences in accounting perimeter and valuation basis explain part of the gap.'],
    structuralExplanations: ['Unaligned base years prevent direct comparison without a published backcast bridge.'],
    falsificationCriteria: ['Verify whether harmonized GFSM tables bring the gap inside tolerance.'],
  }));
  assert.equal(validOut.ok, true);
  assert.equal(validateMurakumoExplanationOutput('not json').ok, false);
  assert.equal(validateMurakumoExplanationOutput(JSON.stringify({
    epistemicStatus: 'hypothesis',
    benignExplanations: ['This looks like deliberate fraud by the reporting office.'],
    structuralExplanations: ['Methodology updated in 2024.'],
    falsificationCriteria: ['Check published overlap table.'],
  })).ok, false);
  assert.equal(validateMurakumoExplanationOutput(JSON.stringify({
    epistemicStatus: 'hypothesis',
    verdict: 'guilty',
    benignExplanations: ['Routine annual rebasing cycle.'],
    structuralExplanations: ['Methodology updated in 2024.'],
    falsificationCriteria: ['Check published overlap table.'],
  })).ok, false);
  assert.equal(validateMurakumoExplanationOutput(JSON.stringify({
    epistemicStatus: 'hypothesis',
    benignExplanations: ['Routine annual rebasing cycle.'],
    structuralExplanations: ['Methodology updated in 2024.'],
    falsificationCriteria: [],
  })).ok, false);

  // 4. free = 8 -> admits with <= 2 concurrent slots, temperature=0, reasoning_effort="none", tracks acceptRate
  let active = 0;
  let peak = 0;
  let reqCount = 0;
  const liveMockFetch: FetchLike = async (input, init) => {
    const url = String(input);
    if (url.includes('/ready')) {
      return new Response(JSON.stringify({
        ok: true,
        models: { 'qwen4-35b-a3b': { ready: 8, free: 8, busy: 0 } },
        inference: { 'request-capacity': { configured: 8, available: 8 } },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    assert.equal(body.temperature, 0);
    assert.equal(body.reasoning_effort, 'none');
    reqCount += 1;
    const myReq = reqCount;
    active += 1;
    if (active > peak) peak = active;
    await new Promise((r) => setTimeout(r, 15));
    active -= 1;

    const content = myReq === 2
      ? JSON.stringify({
        epistemicStatus: 'hypothesis',
        benignExplanations: ['Possible criminal cover-up by agency staff.'],
        structuralExplanations: ['Survey frame changed between releases.'],
        falsificationCriteria: ['Compare parallel-run survey table.'],
      })
      : JSON.stringify({
        epistemicStatus: 'disagreement',
        benignExplanations: ['Fiscal year timing and face-value vs market-value accounting differ.'],
        structuralExplanations: ['Sector perimeter mismatch creates non-comparable headline ratios.'],
        falsificationCriteria: ['Recompute both series on ESA2010 consolidated market-value basis.'],
      });
    return new Response(
      JSON.stringify({ choices: [{ message: { content } }] }),
      { status: 200, headers: { 'content-type': 'application/json', 'x-murakumo-served-head': 'dan' } },
    );
  };

  const executed = await runBoundedMurakumoPilot(audit.findings, {
    maxSlots: 5, // must clamp to 2!
    maxItems: 3,
    fetchImpl: liveMockFetch,
  });
  assert.equal(executed.status, 'executed');
  assert.equal(executed.maxConcurrentSlots, 2);
  assert.ok(executed.maxObservedConcurrency <= 2 && executed.maxObservedConcurrency >= 1);
  assert.ok(peak <= 2);
  assert.equal(executed.attemptedItems, 3);
  assert.equal(executed.acceptedItems, 2);
  assert.equal(executed.rejectedItems, 1);
  assert.equal(executed.acceptRate, 0.67);
  for (const item of executed.items) {
    assert.match(item.promptSha256, /^sha256:[0-9a-f]{64}$/);
    assert.match(item.inputDigest, /^sha256:[0-9a-f]{64}$/);
  }
});
