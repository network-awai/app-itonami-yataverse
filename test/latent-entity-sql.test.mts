import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { executeOntologySqlFunction, executeSql, SqlError } from '../src/ontology-sql.mts';
import { cidFor, CODEC_DAG_CBOR } from '../src/cid.mts';
import { encodeDagCbor } from '../src/dag-cbor.mts';
import {
  LATENT_ENTITY_ALLOWED_SCALE_LEVEL,
  LATENT_ENTITY_DDL_SHA256,
  LATENT_ENTITY_DDL_STATEMENTS,
  LATENT_ENTITY_TABLE_NAMES,
  LATENT_ENTITY_TABLE_SCHEMAS,
  buildLatentEntityOntologySnapshot,
  canonicalJsonStringify,
  latentEntityAllowedSources,
  latentEntityConnectorId,
  latentEntityDatasetSqlTables,
  sha256Prefixed,
  validateLatentEntityBundle,
  validateLatentEntityHypothesis,
  validateLatentLineageAssertion,
  validateLatentIndicatorLoading,
  validateLatentToEntityLink,
  validateProxyObservationSeries,
  validatePublicHttpsUrl,
  type LatentEntityBundle,
  type LatentEntityHypothesis,
  type LatentIndicatorLoading,
  type LatentLineageAssertion,
  type LatentToEntityLink,
  type ProxyObservationSeries,
} from '../src/ontology/latent-entity-schema.mts';
import {
  LATENT_ENTITY_SYNTHETIC_FIXTURE,
  buildLatentEntityFixtureBundle,
} from '../src/latent-entity/fixture.mts';
import {
  LATENT_ENTITY_QUERY_IDS,
  LATENT_ENTITY_SQL_QUERIES,
  buildLatentEntitySqlSnapshot,
  computeLatentQueriesOutputSha256,
  evaluateLatentEntitySqlQueries,
} from '../src/latent-entity/sql.mts';
import {
  DEFAULT_RECEIPT_PATH,
  LATENT_ENTITY_OPTION_A,
  LATENT_ENTITY_OPTION_B,
  LATENT_ENTITY_OPTION_C,
  buildLatentEntityDesignDecision,
  buildLatentEntityReceipt,
  recomputeLatentEntityDesignDecision,
} from '../scripts/latent-entity-sql-check.mts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeSeries(overrides: Record<string, unknown> = {}): ProxyObservationSeries {
  return {
    seriesId: 'ser-unit-1',
    areaCode: 'JP-13',
    countryIso3: 'JPN',
    indicatorKind: 'vehicle-production',
    unit: 'units-synthetic',
    value: 1000,
    validFrom: '2026-01-01T00:00:00.000Z',
    validTo: '2026-03-31T23:59:59.000Z',
    recordedAt: '2026-12-29T00:00:00.000Z',
    sourceUrl: 'https://example.invalid/senzai/unit/1',
    sourceLicense: 'synthetic-contract-check-cc0',
    sha256Digest: sha256Prefixed('ser-unit-1'),
    dataOrigin: 'synthetic-contract-check',
    source: latentEntityConnectorId('ProxyObservationSeries'),
    ...overrides,
  } as ProxyObservationSeries;
}

function makeHypothesis(overrides: Record<string, unknown> = {}): LatentEntityHypothesis {
  return {
    latentId: 'lat-unit-1',
    label: 'Synthetic Latent Unit 1',
    domainSummary: 'Synthetic unit test hypothesis.',
    scaleLevel: LATENT_ENTITY_ALLOWED_SCALE_LEVEL,
    validFrom: '2026-01-01T00:00:00.000Z',
    validTo: '2026-03-31T23:59:59.000Z',
    recordedAt: '2026-12-29T00:00:00.000Z',
    geoRefs: [{ lat: 35.6762, lon: 139.6503, areaCode: 'JP-13', label: 'Tokyo (Synthetic)' }],
    extractionMethod: 'dynamic-factor',
    relationKind: 'correlation',
    confidence: 0.65,
    falsifiersJson: JSON.stringify(['Reject if held-out residual variance exceeds 0.85.']),
    epistemicStatus: 'hypothesis',
    observedPromotion: 'forbidden',
    verdictProhibited: true,
    proposalOnly: true,
    grantsAuthority: false,
    dataEqualsAuthority: false,
    executionEnabled: false,
    piiExcluded: true,
    fullTextBytesHeld: 0,
    inputsDigest: sha256Prefixed('lat-unit-1'),
    source: latentEntityConnectorId('LatentEntityHypothesis'),
    ...overrides,
  } as LatentEntityHypothesis;
}

function makeLoading(overrides: Record<string, unknown> = {}): LatentIndicatorLoading {
  return {
    loadingId: 'lod-unit-1',
    latentId: 'lat-unit-1',
    seriesId: 'ser-unit-1',
    indicatorKind: 'vehicle-production',
    lagPeriods: 0,
    weight: 0.75,
    explainedVarianceShare: 0.32,
    validFrom: '2026-01-01T00:00:00.000Z',
    validTo: '2026-03-31T23:59:59.000Z',
    source: latentEntityConnectorId('LatentIndicatorLoading'),
    ...overrides,
  } as LatentIndicatorLoading;
}

function makeLink(overrides: Record<string, unknown> = {}): LatentToEntityLink {
  return {
    linkId: 'lnk-unit-1',
    latentId: 'lat-unit-1',
    targetDomain: 'chikyu-kukan',
    targetEntityId: 'syn-area:jp-13',
    relationKind: 'similarity',
    epistemicStatus: 'hypothesis',
    observedPromotion: 'forbidden',
    promptSha256: sha256Prefixed('prompt-unit-1'),
    evidenceDigest: sha256Prefixed('evidence-unit-1'),
    source: latentEntityConnectorId('LatentToEntityLink'),
    ...overrides,
  } as LatentToEntityLink;
}

function makeLineage(overrides: Record<string, unknown> = {}): LatentLineageAssertion {
  return {
    lineageId: 'lin-unit-1',
    fromLatentId: 'lat-unit-1',
    toLatentId: 'lat-unit-1',
    transitionKind: 'persist',
    windowFrom: '2026-01-01T00:00:00.000Z',
    windowTo: '2026-06-30T23:59:59.000Z',
    coassignmentScore: 0.8,
    singlePrimaryKeyForced: false,
    source: latentEntityConnectorId('LatentLineageAssertion'),
    ...overrides,
  } as LatentLineageAssertion;
}

test('latent-entity-schema: validates all 5 ObjectTypes, DDL SHA-256 determinism, and DAG-CBOR snapshot', () => {
  const bundle: LatentEntityBundle = {
    proxySeries: [makeSeries()],
    hypotheses: [makeHypothesis()],
    loadings: [makeLoading()],
    entityLinks: [makeLink()],
    lineageAssertions: [makeLineage()],
  };
  assert.equal(validateLatentEntityBundle(bundle).ok, true);

  assert.match(LATENT_ENTITY_DDL_SHA256, /^sha256:[0-9a-f]{64}$/);
  const recomputedDdl = sha256Prefixed(
    LATENT_ENTITY_TABLE_NAMES.map((n) => LATENT_ENTITY_DDL_STATEMENTS[n]).join('\n\n'),
  );
  assert.equal(LATENT_ENTITY_DDL_SHA256, recomputedDdl);

  const sqlTables = latentEntityDatasetSqlTables();
  assert.equal(sqlTables.size, LATENT_ENTITY_TABLE_NAMES.length);
  for (const name of LATENT_ENTITY_TABLE_NAMES) {
    assert.match(LATENT_ENTITY_DDL_STATEMENTS[name], new RegExp(`CREATE TABLE ${name}`));
    const tbl = sqlTables.get(name.toLowerCase());
    assert.ok(tbl, name);
    assert.deepEqual(
      [...tbl!.columnTypes!.keys()].sort(),
      LATENT_ENTITY_TABLE_SCHEMAS[name].map((c) => c.name).sort(),
    );
  }

  const snap = buildLatentEntityOntologySnapshot(bundle, { id: 'latent-unit-snap' });
  assert.equal(snap.b2Compatible, true);
  assert.equal(snap.durableObjectsUsed, false);
  assert.equal(snap.r2Used, false);
  assert.equal(snap.verified.basisCid, snap.basisCid);
  assert.match(snap.carSha256, /^sha256:[0-9a-f]{64}$/);
});

test('latent-entity-sql: executes all 5 saved queries (palantir dialect), preserves split/merge and null unmeasured, and runs parameterized SQL functions', () => {
  assert.equal(LATENT_ENTITY_SYNTHETIC_FIXTURE.dataOrigin, 'synthetic-contract-check');
  assert.equal(LATENT_ENTITY_SYNTHETIC_FIXTURE.isFixture, true);
  assert.equal(LATENT_ENTITY_SYNTHETIC_FIXTURE.liveTelemetry, false);
  assert.equal(LATENT_ENTITY_SYNTHETIC_FIXTURE.scaleLevel, LATENT_ENTITY_ALLOWED_SCALE_LEVEL);

  const bundle = buildLatentEntityFixtureBundle();
  const snap = buildLatentEntitySqlSnapshot(bundle);
  const run1 = evaluateLatentEntitySqlQueries(snap.verified, { allowedSources: snap.allowedSources });
  const run2 = evaluateLatentEntitySqlQueries(snap.verified, { allowedSources: snap.allowedSources });
  assert.equal(run1.length, 5);
  assert.deepEqual(run1.map((q) => q.queryId), [...LATENT_ENTITY_QUERY_IDS]);
  assert.equal(computeLatentQueriesOutputSha256(run1), computeLatentQueriesOutputSha256(run2));
  assert.equal(canonicalJsonStringify(run1), canonicalJsonStringify(run2));

  const byId = new Map(run1.map((q) => [q.queryId, q]));
  for (const s of run1) {
    assert.equal(s.readOnly, true, s.queryId);
    assert.equal(s.basisCid, snap.basisCid, s.queryId);
    assert.match(s.outputSha256, /^sha256:[0-9a-f]{64}$/);
  }

  // 1. latent-proxy-panel-rollup
  const rollup = byId.get('latent-proxy-panel-rollup')!;
  assert.equal(rollup.rowCount, 12);
  const jp40Veh = rollup.rows.find((r) => r.areaCode === 'JP-40' && r.indicatorKind === 'vehicle-production')!;
  assert.equal(jp40Veh.observationCount, 2);
  assert.equal(jp40Veh.measuredCount, 0);
  assert.equal(jp40Veh.unmeasuredCount, 2);
  assert.equal(jp40Veh.meanValue, null);
  assert.equal(jp40Veh.minValue, null);
  assert.equal(jp40Veh.maxValue, null);
  assert.equal(jp40Veh.dataEqualsAuthority, false);

  const jp40Dis = rollup.rows.find((r) => r.areaCode === 'JP-40' && r.indicatorKind === 'disease-incidence')!;
  assert.equal(jp40Dis.observationCount, 2);
  assert.equal(jp40Dis.measuredCount, 1);
  assert.equal(jp40Dis.unmeasuredCount, 1);
  assert.equal(jp40Dis.meanValue, 39);

  // 2. latent-hypotheses-with-loadings
  const loadings = byId.get('latent-hypotheses-with-loadings')!;
  assert.equal(loadings.rowCount, 12);
  assert.equal(loadings.rows.every((r) => r.scaleLevel === LATENT_ENTITY_ALLOWED_SCALE_LEVEL && r.epistemicStatus === 'hypothesis' && r.observedPromotion === 'forbidden' && r.verdictProhibited === true && r.dataEqualsAuthority === false && r.falsifierCount >= 1), true);
  assert.equal(loadings.rows.some((r) => r.explainedVarianceShare === null), true);
  assert.equal(loadings.rows.some((r) => r.proxyValue === null), true);

  // 3. latent-entity-links
  const links = byId.get('latent-entity-links')!;
  assert.equal(links.rowCount, 6);
  const domains = new Set(links.rows.map((r) => r.targetDomain));
  assert.deepEqual([...domains].sort(), [
    'chikyu-kukan',
    'hojin-chishiki',
    'industrial-isic',
    'iryo-chishiki',
    'kinyu-kessai',
    'shijo-chishiki',
  ]);
  assert.equal(links.rows.every((r) => r.epistemicStatus === 'hypothesis' && r.observedPromotion === 'forbidden' && r.dataEqualsAuthority === false), true);
  assert.equal(links.rows.some((r) => r.promptSha256 === null), true);

  // 4. latent-lineage-transitions (split & merge branches preserved)
  const lineage = byId.get('latent-lineage-transitions')!;
  assert.equal(lineage.rowCount, 5);
  const splits = lineage.rows.filter((r) => r.transitionKind === 'split');
  assert.equal(splits.length, 2);
  assert.equal(splits.every((r) => r.fromBranchCount === 2 && r.singlePrimaryKeyForced === false), true);
  const merges = lineage.rows.filter((r) => r.transitionKind === 'merge');
  assert.equal(merges.length, 2);
  assert.equal(merges.every((r) => r.toBranchCount === 2 && r.singlePrimaryKeyForced === false), true);
  const persists = lineage.rows.filter((r) => r.transitionKind === 'persist');
  assert.equal(persists.length, 1);
  assert.equal(persists[0].coassignmentScore, null);

  // 5. latent-l0-geo-projection
  const geo = byId.get('latent-l0-geo-projection')!;
  assert.equal(geo.rowCount, 6);
  assert.equal(geo.rows.every((r) => (
    r.scaleLevel === LATENT_ENTITY_ALLOWED_SCALE_LEVEL
    && typeof r.primaryLat === 'number'
    && typeof r.primaryLon === 'number'
    && r.epistemicStatus === 'hypothesis'
    && r.observedPromotion === 'forbidden'
    && r.verdictProhibited === true
    && r.proposalOnly === true
    && r.grantsAuthority === false
    && r.dataEqualsAuthority === false
    && r.executionEnabled === false
    && r.piiExcluded === true
    && r.fullTextBytesHeld === 0
  )), true);

  // Parameterized Ontology SQL functions
  const jp13Only = executeOntologySqlFunction(snap.verified, 'listLatentL0GeoProjectionByArea', { areaCode: 'JP-13' });
  assert.equal(jp13Only.rowCount, 3);
  assert.equal(jp13Only.rows.every((r: Record<string, unknown>) => r.primaryAreaCode === 'JP-13'), true);
  const panelFn = executeOntologySqlFunction(snap.verified, 'summarizeLatentProxyPanel', {});
  assert.equal(panelFn.rowCount, 12);
});

test('latent-entity-sql: fail-closed visibility (allowedSources=[] and partial), basisCid pinning, and DDL/DML write rejection', () => {
  const bundle = buildLatentEntityFixtureBundle();
  const snap = buildLatentEntitySqlSnapshot(bundle);

  // allowedSources: [] MUST return 0 rows on every saved query
  const denied = evaluateLatentEntitySqlQueries(snap.verified, { allowedSources: [] });
  assert.equal(denied.length, 5);
  for (const q of denied) {
    assert.equal(q.rowCount, 0, `expected 0 rows for ${q.queryId} when allowedSources=[]`);
  }

  // Partial allowedSources filters restricted LatentToEntityLink rows while keeping permitted ones
  const restrictedBundle: LatentEntityBundle = {
    proxySeries: [makeSeries()],
    hypotheses: [makeHypothesis()],
    loadings: [makeLoading()],
    entityLinks: [
      makeLink({ linkId: 'lnk-public', source: 'senzai.public' }),
      makeLink({ linkId: 'lnk-restricted', source: 'senzai.restricted' }),
    ],
    lineageAssertions: [makeLineage()],
  };
  const restrictedSnap = buildLatentEntityOntologySnapshot(restrictedBundle, { id: 'latent-partial-vis' });
  const publicOnly = executeSql(
    restrictedSnap.verified,
    LATENT_ENTITY_SQL_QUERIES['latent-entity-links'],
    {
      dialect: 'palantir',
      basisCid: restrictedSnap.basisCid,
      allowedSources: [
        latentEntityConnectorId('LatentEntityHypothesis'),
        latentEntityConnectorId('LatentToEntityLink', 'senzai.public'),
      ],
    },
  );
  assert.equal(publicOnly.rowCount, 1);
  assert.equal(publicOnly.rows[0].linkId, 'lnk-public');

  // Wrong basisCid rejected
  const wrongCid = cidFor(encodeDagCbor({ wrong: true }), CODEC_DAG_CBOR);
  assert.throws(
    () => executeSql(snap.verified, 'SELECT * FROM LatentEntityHypothesis', { basisCid: wrongCid }),
    /basis-cid-mismatch/,
  );

  // DDL/DML write statements rejected fail-closed
  for (const writeSql of [
    "DELETE FROM LatentEntityHypothesis WHERE latentId = 'lat-jp-q1-alpha'",
    "UPDATE LatentEntityHypothesis SET epistemicStatus = 'observed'",
    "INSERT INTO LatentToEntityLink VALUES ('x')",
    'CREATE TABLE evil (id STRING)',
    'DROP TABLE LatentEntityHypothesis',
    'ALTER TABLE LatentEntityHypothesis ADD COLUMN x STRING',
    'MERGE INTO LatentEntityHypothesis USING LatentToEntityLink ON 1=1',
  ]) {
    assert.throws(
      () => executeSql(snap.verified, writeSql, { allowedSources: latentEntityAllowedSources() }),
      (err: unknown) => err instanceof SqlError && err.code === 'sql-write-refused',
      writeSql,
    );
  }
});

test('latent-entity-schema negative controls: blocks observed promotion, empty falsifiers, PII/verdict fields, authority escalation, singlePrimaryKeyForced, L1-L4 scale mixing, SSRF, bad nulls, and broken FKs', () => {
  // 1. Observed auto-promotion rejected
  for (const badStatus of ['observed', 'confirmed', 'verified', 'fact']) {
    assert.equal(validateLatentEntityHypothesis(makeHypothesis({ epistemicStatus: badStatus })).ok, false, badStatus);
    assert.equal(validateLatentToEntityLink(makeLink({ epistemicStatus: badStatus })).ok, false, badStatus);
  }
  assert.equal(validateLatentEntityHypothesis(makeHypothesis({ observedPromotion: 'allowed' })).ok, false);
  assert.equal(validateLatentToEntityLink(makeLink({ observedPromotion: 'allowed' })).ok, false);

  // 2. Empty / whitespace / invalid falsifiersJson rejected
  for (const badFalsifiers of ['', '   ', '[]', '[ ]', 'not-json', '[""]', '["  "]', '{"a":1}']) {
    assert.equal(validateLatentEntityHypothesis(makeHypothesis({ falsifiersJson: badFalsifiers })).ok, false, JSON.stringify(badFalsifiers));
  }

  // 3. Verdict & PII fields rejected (top-level and nested) while required guardrails pass
  for (const extra of [
    { verdict: 'guilty' },
    { guiltScore: 0.9 },
    { fraudScore: 0.7 },
    { nested: { fraudConfirmed: true } },
    { email: 'person@example.invalid' },
    { phoneNumber: '090-0000-0000' },
    { patientName: 'redacted' },
    { ssn: '000-00-0000' },
    { myNumber: '000000000000' },
    { nested: { personalData: { note: 'forbidden' } } },
  ]) {
    assert.equal(validateLatentEntityHypothesis(makeHypothesis(extra)).ok, false, JSON.stringify(extra));
    assert.equal(validateProxyObservationSeries(makeSeries(extra)).ok, false, JSON.stringify(extra));
    assert.equal(validateLatentIndicatorLoading(makeLoading(extra)).ok, false, JSON.stringify(extra));
    assert.equal(validateLatentToEntityLink(makeLink(extra)).ok, false, JSON.stringify(extra));
    assert.equal(validateLatentLineageAssertion(makeLineage(extra)).ok, false, JSON.stringify(extra));
  }
  assert.equal(validateLatentEntityHypothesis(makeHypothesis({ verdictProhibited: false })).ok, false);
  assert.equal(validateLatentEntityHypothesis(makeHypothesis({ piiExcluded: false })).ok, false);
  assert.equal(validateLatentEntityHypothesis(makeHypothesis({ fullTextBytesHeld: 1 })).ok, false);

  // 4. Authority escalation rejected
  assert.equal(validateLatentEntityHypothesis(makeHypothesis({ dataEqualsAuthority: true })).ok, false);
  assert.equal(validateLatentEntityHypothesis(makeHypothesis({ proposalOnly: false })).ok, false);
  assert.equal(validateLatentEntityHypothesis(makeHypothesis({ grantsAuthority: true })).ok, false);
  assert.equal(validateLatentEntityHypothesis(makeHypothesis({ executionEnabled: true })).ok, false);
  assert.equal(validateProxyObservationSeries(makeSeries({ dataEqualsAuthority: true })).ok, false);
  assert.equal(validateLatentToEntityLink(makeLink({ dataEqualsAuthority: true })).ok, false);
  assert.equal(validateLatentLineageAssertion(makeLineage({ dataEqualsAuthority: true })).ok, false);

  // 5. singlePrimaryKeyForced: true rejected (KOTOBA-1015)
  assert.equal(validateLatentLineageAssertion(makeLineage({ singlePrimaryKeyForced: true })).ok, false);

  // 6. Non-L0 scale mixing rejected
  for (const badScale of ['L1-earth-moon', 'L2-solar-system', 'L3-milky-way', 'L4-cosmos', 'solar-system', '']) {
    assert.equal(validateLatentEntityHypothesis(makeHypothesis({ scaleLevel: badScale })).ok, false, badScale);
    assert.equal(validateProxyObservationSeries(makeSeries({ scaleLevel: badScale })).ok, false, badScale);
  }

  // 7. Unmeasured null preserved; invalid numeric values rejected
  assert.equal(validateProxyObservationSeries(makeSeries({ value: null })).ok, true);
  assert.equal(validateLatentIndicatorLoading(makeLoading({ explainedVarianceShare: null })).ok, true);
  assert.equal(validateLatentLineageAssertion(makeLineage({ coassignmentScore: null })).ok, true);
  for (const badNum of [Number.NaN, Number.POSITIVE_INFINITY, '0', undefined]) {
    assert.equal(validateProxyObservationSeries(makeSeries({ value: badNum })).ok, false, String(badNum));
  }

  // 8. SSRF / non-HTTPS / *.gftd.* URLs rejected
  for (const badUrl of [
    'http://example.invalid/feed',
    'https://127.0.0.1/local',
    'https://169.254.169.254/latest/meta-data',
    'https://10.0.0.1/internal',
    'https://[::1]/loopback',
    'https://localhost/local',
    'https://api.gftd.example/data',
    'https://user:pass@example.invalid/data',
  ]) {
    assert.ok(validatePublicHttpsUrl(badUrl) !== null, badUrl);
    assert.equal(validateProxyObservationSeries(makeSeries({ sourceUrl: badUrl })).ok, false, badUrl);
  }

  // 9. Duplicate PKs, dangling FKs, and indicatorKind mismatches rejected
  const dupBundle: LatentEntityBundle = {
    proxySeries: [makeSeries(), makeSeries()],
    hypotheses: [makeHypothesis()],
    loadings: [makeLoading()],
    entityLinks: [makeLink()],
    lineageAssertions: [makeLineage()],
  };
  assert.equal(validateLatentEntityBundle(dupBundle).ok, false);
  const danglingBundle: LatentEntityBundle = {
    proxySeries: [makeSeries()],
    hypotheses: [makeHypothesis()],
    loadings: [makeLoading({ latentId: 'missing-latent' })],
    entityLinks: [makeLink({ latentId: 'missing-latent' })],
    lineageAssertions: [makeLineage({ toLatentId: 'missing-latent' })],
  };
  assert.equal(validateLatentEntityBundle(danglingBundle).ok, false);
  const mismatchBundle: LatentEntityBundle = {
    proxySeries: [makeSeries({ indicatorKind: 'vehicle-production' })],
    hypotheses: [makeHypothesis()],
    loadings: [makeLoading({ indicatorKind: 'municipal-waste' })],
    entityLinks: [makeLink()],
    lineageAssertions: [makeLineage()],
  };
  assert.equal(validateLatentEntityBundle(mismatchBundle).ok, false);
});

test('latent-entity receipt & DesignDecision: exact byte parity and pinned 149 > 113 > 90 scoring', () => {
  const decision = buildLatentEntityDesignDecision();
  assert.equal(decision.chosenOptionId, LATENT_ENTITY_OPTION_A);
  assert.equal(decision.requiresOwner, false);
  assert.equal(decision.outcome, 'agent-executes');
  const totalsByOption = new Map(decision.totals.map((t) => [t.optionId, t.total]));
  assert.equal(totalsByOption.get(LATENT_ENTITY_OPTION_A), 149);
  assert.equal(totalsByOption.get(LATENT_ENTITY_OPTION_C), 113);
  assert.equal(totalsByOption.get(LATENT_ENTITY_OPTION_B), 90);
  const recomputed = recomputeLatentEntityDesignDecision(decision);
  assert.equal(recomputed.winner, LATENT_ENTITY_OPTION_A);
  assert.equal(recomputed.requiresOwner, false);
  assert.equal(recomputed.inputsDigest, decision.inputsDigest);

  const built = buildLatentEntityReceipt();
  const committedText = readFileSync(DEFAULT_RECEIPT_PATH, 'utf8');
  assert.equal(committedText, `${JSON.stringify(built, null, 2)}\n`);
  assert.equal(built.schemaDdlSha256, LATENT_ENTITY_DDL_SHA256);
  assert.equal(built.checks.deterministicTwice, true);
  assert.equal(built.checks.emptyAllowedSourcesAllZero, true);
  assert.equal(built.checks.writeRefusedVerified, true);
  assert.ok(path.relative(REPO_ROOT, DEFAULT_RECEIPT_PATH).startsWith('docs/evidence/'));
});
