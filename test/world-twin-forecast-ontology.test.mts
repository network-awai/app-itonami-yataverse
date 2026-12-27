import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyOntologySnapshot } from '../src/ontology.mts';
import { executeOntologySqlFunction, executeSql, SqlError } from '../src/ontology-sql.mts';
import { datasetSqlTable } from '../src/foundry-dataset-tables.mts';
import { criteriaOfModel, pinCriteria } from '../src/osdk/criteria-digest.mts';
import { loadModels } from '../src/osdk/models.mts';
import { startOsdkServer } from '../src/osdk/server.mts';
import { OntologyStore, StoreError } from '../src/osdk/store.mts';
import {
  WORLD_TWIN_ACTION_NAMES,
  WORLD_TWIN_CALIBRATION_BANDS,
  WORLD_TWIN_DOMAINS,
  WORLD_TWIN_EPISTEMIC_STATUSES,
  WORLD_TWIN_EXAMPLE_QUERY,
  WORLD_TWIN_FEEDBACK_PROPOSAL_SCHEMA,
  WORLD_TWIN_FIXTURE_DATA,
  WORLD_TWIN_FORECAST_ONTOLOGY_ID,
  WORLD_TWIN_FORECAST_ONTOLOGY_RID,
  WORLD_TWIN_FORECAST_SCHEMA,
  WORLD_TWIN_GUARDRAILS,
  WORLD_TWIN_LINKS,
  WORLD_TWIN_MODEL_KINDS,
  WORLD_TWIN_OUTCOME_RESULTS,
  WORLD_TWIN_OUTCOME_SCHEMA,
  WORLD_TWIN_SAVED_QUERIES,
  WORLD_TWIN_SCOPE,
  WORLD_TWIN_SNAPSHOT_SCHEMA,
  WORLD_TWIN_STORAGE_BACKENDS,
  WORLD_TWIN_TABLES,
  assertWorldTwinGuardrails,
  buildFeedbackProposalActionParams,
  buildWorldTwinSnapshot,
  sha256Prefixed,
  validateFalsifiersJson,
  validatePublicHttpsUrl,
  validateWorldTwinAction,
  worldTwinAllowedSources,
  worldTwinConnectorId,
  worldTwinDatasetSqlTables,
  worldTwinFixtureFacts,
  worldTwinForecastModel,
  worldTwinReadOnlyFunctionMetadata,
  worldTwinReadOnlyFunctions,
} from '../src/world-twin-forecast-ontology.mts';
import { buildArbitrageWorldTwinReport, materializeArbitrageWorldTwinCar } from '../scripts/ingest-arbitrage-world-twin-forecast.mts';
import {
  AWAI_4719_EXPECTED_BASIS_CID,
  AWAI_4719_EXPECTED_CAR_BYTES,
  AWAI_4719_EXPECTED_CAR_SHA256,
  assertNoSecretLeak,
  assertPortablePaths,
  uploadWorldTwinCarToB2,
} from '../scripts/reprobe-arbitrage-strategies-20261228.mts';

const root = fileURLToPath(new URL('..', import.meta.url));
const model = worldTwinForecastModel();
const sourcePath = path.join(root, 'ontology/world-twin-forecast/ontology.mts');
const policyPath = path.join(root, 'ontology/world-twin-forecast/policy.mts');
const provenance = JSON.parse(readFileSync(path.join(root, 'ontology/world-twin-forecast/PROVENANCE.json'), 'utf8'));
const sha256File = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');

const validSnapshotParams = (overrides: Record<string, unknown> = {}) => ({
  snapshotId: 'snap-test-01',
  domain: 'geo',
  sourceId: 'fixture:chikyu-kukan:test-v1',
  sourceUrl: 'https://example.invalid/public/dataset',
  observedAt: '2026-12-27T00:00:00.000Z',
  validFrom: '2026-12-27T00:00:00.000Z',
  epistemicStatus: 'observed',
  provenanceCid: 'bafkreitestfixture000000000000000000000000000000000001',
  sha256Digest: sha256Prefixed('snap-test-01'),
  rowCount: 10,
  fullTextBytesHeld: 0,
  piiExcluded: true,
  storageBackend: 'backblaze-b2',
  ...overrides,
});

const validForecastParams = (overrides: Record<string, unknown> = {}) => ({
  forecastId: 'fc-test-01',
  snapshotId: 'snap-test-01',
  runId: 'run-test-01',
  question: 'Fixture: Test binary event resolves true within 7d?',
  modelKind: 'sd',
  horizonDays: 7,
  predictedProbability: 65.0,
  falsifiersJson: JSON.stringify(['observer:feed metric < 0.5']),
  premisesJson: JSON.stringify({ fixture: true }),
  seedDigest: sha256Prefixed('seed-test-01'),
  createdAt: '2026-12-27T01:00:00.000Z',
  ...overrides,
});

const validOutcomeParams = (overrides: Record<string, unknown> = {}) => ({
  outcomeId: 'obs-test-01',
  forecastId: 'fc-test-01',
  scoredBy: 'observer:test-feed',
  result: 'hit',
  sourceRef: 'https://example.invalid/outcomes/test-01',
  sourceDigest: sha256Prefixed('outcome-test-01'),
  observedAt: '2026-12-28T01:00:00.000Z',
  seedReplaced: false,
  ...overrides,
});

const validProposalParams = (overrides: Record<string, unknown> = {}) => ({
  proposalId: 'feedback:test:all',
  scope: WORLD_TWIN_SCOPE,
  generatedAt: '2026-12-28T02:00:00.000Z',
  snapshotDigest: sha256Prefixed('snapshots-test'),
  scoredCount: 2,
  missCount: 1,
  openCount: 1,
  brierScore: 0.25,
  calibrationBiasJson: JSON.stringify({ '0-20': { count: 0, meanPredicted: null, realizedRate: null, bias: null } }),
  meanError: 0.0,
  recommendedAction: 'maintain-baseline-continue-monitoring',
  inputsDigest: sha256Prefixed('inputs-test'),
  ...overrides,
});

function verifiedSnapshot(facts: readonly Record<string, unknown>[], id = 'world-twin-test') {
  const built = buildWorldTwinSnapshot(facts, id);
  return verifyOntologySnapshot(built.carBytes, { expectedBasisCid: built.basisCid });
}

test('world-twin-forecast compiles cleanly with provenance pin, 4 ObjectTypes, 4 directed links, 4 create-only Actions and generated SDK', () => {
  assert.equal(model.id, WORLD_TWIN_FORECAST_ONTOLOGY_ID);
  assert.equal(model.rid, WORLD_TWIN_FORECAST_ONTOLOGY_RID);
  assert.equal(model.source?.sha256, sha256File(sourcePath));
  assert.equal(provenance.sha256, sha256File(sourcePath));
  assert.equal(provenance.files['ontology.mts'], sha256File(sourcePath));
  assert.equal(provenance.files['policy.mts'], sha256File(policyPath));
  assert.deepEqual(pinCriteria(criteriaOfModel(model)), provenance.actionCriteria);
  assert.deepEqual(Object.keys(model.objectTypes).sort(), [
    'ForecastErrorFeedbackProposal',
    'TwinForecastRecord',
    'TwinOutcomeObservation',
    'WorldTwinSnapshot',
  ]);
  assert.equal(model.links.length, 4);
  assert.deepEqual([...new Set(model.links.map((l) => l.linkTypeId))].sort(), WORLD_TWIN_LINKS.map((l) => l.apiName).sort());
  assert.deepEqual(Object.keys(model.actionTypes).sort(), [...WORLD_TWIN_ACTION_NAMES].sort());
  assert.equal(Object.values(model.actionTypes).every((a) => a.rules.every((r) => r.type === 'addObject')), true);
  assert.doesNotThrow(() => assertWorldTwinGuardrails(model));

  assert.equal(WORLD_TWIN_GUARDRAILS.actionMode, 'VALIDATE_ONLY');
  assert.equal(WORLD_TWIN_GUARDRAILS.proposalOnly, true);
  assert.equal(WORLD_TWIN_GUARDRAILS.grantsAuthority, false);
  assert.equal(WORLD_TWIN_GUARDRAILS.executionEnabled, false);
  assert.equal(WORLD_TWIN_GUARDRAILS.requiresOwner, true);
  assert.equal(WORLD_TWIN_GUARDRAILS.fullTextBytesHeld, 0);
  assert.equal(WORLD_TWIN_GUARDRAILS.piiExcluded, true);
  assert.equal(WORLD_TWIN_GUARDRAILS.r2Used, false);
  assert.deepEqual(WORLD_TWIN_DOMAINS, ['geo', 'registry', 'maritime', 'aviation', 'weather', 'market', 'knowledge', 'world-dynamics']);
  assert.deepEqual(WORLD_TWIN_EPISTEMIC_STATUSES, ['observed', 'hypothesis', 'confirmed', 'unknown']);
  assert.deepEqual(WORLD_TWIN_STORAGE_BACKENDS, ['backblaze-b2', 'local-fixture']);
  assert.deepEqual(WORLD_TWIN_MODEL_KINDS, ['sd', 'abm', 'timeseries', 'paper']);
  assert.deepEqual(WORLD_TWIN_OUTCOME_RESULTS, ['hit', 'miss', 'cannot-tell']);
  assert.deepEqual(WORLD_TWIN_CALIBRATION_BANDS, ['0-20', '20-40', '40-60', '60-80', '80-100']);

  // Verify generated OSDK artifacts exist.
  assert.equal(existsSync(path.join(root, 'ontology/world-twin-forecast/wire-metadata.json')), true);
  assert.equal(existsSync(path.join(root, 'osdk/generated/world-twin-forecast/index.ts')), true);
  for (const name of Object.keys(model.objectTypes)) {
    assert.equal(existsSync(path.join(root, `osdk/generated/world-twin-forecast/ontology/objects/${name}.ts`)), true, name);
  }
  for (const name of WORLD_TWIN_ACTION_NAMES) {
    const camel = name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    assert.equal(existsSync(path.join(root, `osdk/generated/world-twin-forecast/ontology/actions/${camel}.ts`)), true, camel);
  }
});

test('ingest-world-twin-snapshot enforces fullTextBytesHeld=0, piiExcluded=true, sha256Digest, backend, SSRF/HTTPS and duplicate rejection', () => {
  const store = new OntologyStore(model);
  for (const storageBackend of ['backblaze-b2', 'local-fixture']) {
    const ok = validateWorldTwinAction(store, 'ingest-world-twin-snapshot', validSnapshotParams({ snapshotId: `snap-${storageBackend}`, storageBackend }));
    assert.equal(ok.validation.result, 'VALID', storageBackend);
    assert.equal(ok.edits[0].type, 'addObject');
    if (ok.edits[0].type === 'addObject') {
      assert.equal(ok.edits[0].row.schemaVersion, WORLD_TWIN_SNAPSHOT_SCHEMA);
    }
  }
  assert.equal(store.count(), 0);

  // fullTextBytesHeld > 0 and < 0 rejected
  for (const bytes of [1, 4096, -1]) {
    const r = validateWorldTwinAction(store, 'ingest-world-twin-snapshot', validSnapshotParams({ fullTextBytesHeld: bytes }));
    assert.equal(r.validation.result, 'INVALID', `fullTextBytesHeld=${bytes}`);
  }
  // piiExcluded !== true rejected
  assert.equal(validateWorldTwinAction(store, 'ingest-world-twin-snapshot', validSnapshotParams({ piiExcluded: false })).validation.result, 'INVALID');
  // Missing/malformed sha256Digest rejected
  for (const bad of ['', 'not-a-digest', 'sha256:abc', 'zzzz' + '0'.repeat(60)]) {
    assert.equal(validateWorldTwinAction(store, 'ingest-world-twin-snapshot', validSnapshotParams({ sha256Digest: bad })).validation.result, 'INVALID', bad);
  }
  // Disallowed storageBackend (e.g. cloudflare-r2), domain, epistemicStatus
  assert.equal(validateWorldTwinAction(store, 'ingest-world-twin-snapshot', validSnapshotParams({ storageBackend: 'cloudflare-r2' })).validation.result, 'INVALID');
  assert.equal(validateWorldTwinAction(store, 'ingest-world-twin-snapshot', validSnapshotParams({ domain: 'unknown-domain' })).validation.result, 'INVALID');
  assert.equal(validateWorldTwinAction(store, 'ingest-world-twin-snapshot', validSnapshotParams({ epistemicStatus: 'rumor' })).validation.result, 'INVALID');

  // Non-HTTPS, SSRF private/loopback/metadata/CGNAT/IPv6, userinfo, and *.gftd.* rejected
  const unsafeUrls = [
    'http://example.invalid/feed',
    'ftp://example.invalid/feed',
    'file:///etc/passwd',
    'https://user:pass@example.invalid/feed',
    'https://localhost/api',
    'https://127.0.0.1/api',
    'https://10.0.0.1/api',
    'https://169.254.169.254/latest/meta-data',
    'https://172.16.0.5/internal',
    'https://192.168.1.1/router',
    'https://100.64.0.1/cgnat',
    'https://0.0.0.0/zero',
    'https://[::1]/loopback',
    'https://service.local/internal',
    'https://meta.internal/secret',
    'https://api.gftd.example/write',
    'https://gftd.example/write',
  ];
  for (const url of unsafeUrls) {
    assert.equal(validatePublicHttpsUrl(url).ok, false, `helper ${url}`);
    assert.equal(validateWorldTwinAction(store, 'ingest-world-twin-snapshot', validSnapshotParams({ sourceUrl: url })).validation.result, 'INVALID', `sourceUrl ${url}`);
    assert.equal(validateWorldTwinAction(store, 'ingest-world-twin-snapshot', validSnapshotParams({ sourceId: url, sourceUrl: null })).validation.result, 'INVALID', `sourceId ${url}`);
  }
  assert.equal(validatePublicHttpsUrl('https://2130706433/decimal').ok, false);
  assert.equal(validatePublicHttpsUrl('https://0x7f000001/hex').ok, false);
  assert.equal(validatePublicHttpsUrl('https://example.invalid/ok').ok, true);

  // Duplicate snapshotId rejected fail-closed with ObjectAlreadyExists (409)
  const seeded = new OntologyStore(model);
  seeded.replaceAll({ WorldTwinSnapshot: [{ ...validSnapshotParams(), schemaVersion: WORLD_TWIN_SNAPSHOT_SCHEMA }] });
  assert.throws(
    () => validateWorldTwinAction(seeded, 'ingest-world-twin-snapshot', validSnapshotParams()),
    (err: unknown) => err instanceof StoreError && err.status === 409 && err.errorName === 'ObjectAlreadyExists',
  );
});

test('freeze-twin-forecast enforces static frozen=true, non-empty falsifiers, required fields, bounds and duplicate rejection', () => {
  const store = new OntologyStore(model);
  const okBinary = validateWorldTwinAction(store, 'freeze-twin-forecast', validForecastParams());
  assert.equal(okBinary.validation.result, 'VALID');
  assert.equal(okBinary.edits[0].type, 'addObject');
  if (okBinary.edits[0].type === 'addObject') {
    assert.equal(okBinary.edits[0].row.frozen, true);
    assert.equal(okBinary.edits[0].row.schemaVersion, WORLD_TWIN_FORECAST_SCHEMA);
  }
  const okNumeric = validateWorldTwinAction(store, 'freeze-twin-forecast', validForecastParams({
    forecastId: 'fc-num-01', predictedProbability: null, predictedValue: 100.0, lowerBound: 90.0, upperBound: 110.0,
  }));
  assert.equal(okNumeric.validation.result, 'VALID');

  // Cannot override frozen=false
  assert.throws(
    () => validateWorldTwinAction(store, 'freeze-twin-forecast', validForecastParams({ frozen: false })),
    (err: unknown) => err instanceof StoreError && err.errorName === 'ActionParameterNotFound',
  );

  // Empty or whitespace falsifiers rejected
  for (const falsifiersJson of ['', '[]', '[ ]', '[\n]']) {
    assert.equal(validateWorldTwinAction(store, 'freeze-twin-forecast', validForecastParams({ falsifiersJson })).validation.result, 'INVALID', JSON.stringify(falsifiersJson));
  }
  assert.equal(validateFalsifiersJson('[not-json]').ok, false);
  assert.equal(validateFalsifiersJson('[""]').ok, false);
  assert.throws(
    () => validateWorldTwinAction(store, 'freeze-twin-forecast', validForecastParams({ falsifiersJson: '["ok", ]' })),
    /valid JSON/,
  );

  // Missing/blank runId, snapshotId, question rejected
  for (const field of ['runId', 'snapshotId', 'question', 'forecastId'] as const) {
    assert.equal(validateWorldTwinAction(store, 'freeze-twin-forecast', validForecastParams({ [field]: '' })).validation.result, 'INVALID', `${field}=''`);
    assert.equal(validateWorldTwinAction(store, 'freeze-twin-forecast', validForecastParams({ [field]: '   ' })).validation.result, 'INVALID', `${field}='   '`);
  }

  // Range & bound checks
  assert.equal(validateWorldTwinAction(store, 'freeze-twin-forecast', validForecastParams({ predictedProbability: -0.1 })).validation.result, 'INVALID');
  assert.equal(validateWorldTwinAction(store, 'freeze-twin-forecast', validForecastParams({ predictedProbability: 100.1 })).validation.result, 'INVALID');
  assert.equal(validateWorldTwinAction(store, 'freeze-twin-forecast', validForecastParams({ horizonDays: 0 })).validation.result, 'INVALID');
  assert.throws(
    () => validateWorldTwinAction(store, 'freeze-twin-forecast', validForecastParams({ lowerBound: 20, upperBound: 10 })),
    /lowerBound cannot exceed upperBound/,
  );

  // Duplicate forecastId rejected with 409 ObjectAlreadyExists
  const seeded = new OntologyStore(model);
  seeded.replaceAll({ TwinForecastRecord: [{ ...validForecastParams(), frozen: true, schemaVersion: WORLD_TWIN_FORECAST_SCHEMA }] });
  assert.throws(
    () => validateWorldTwinAction(seeded, 'freeze-twin-forecast', validForecastParams()),
    (err: unknown) => err instanceof StoreError && err.status === 409 && err.errorName === 'ObjectAlreadyExists',
  );
});

test('record-twin-outcome enforces scorer prefix, seedReplaced=false, valid result, safe sourceRef and duplicate rejection', () => {
  const store = new OntologyStore(model);
  for (const scoredBy of ['person:alice', 'observer:ais-feed']) {
    const ok = validateWorldTwinAction(store, 'record-twin-outcome', validOutcomeParams({ outcomeId: `o-${scoredBy}`, scoredBy }));
    assert.equal(ok.validation.result, 'VALID', scoredBy);
    assert.equal(ok.edits[0].type, 'addObject');
    if (ok.edits[0].type === 'addObject') {
      assert.equal(ok.edits[0].row.seedReplaced, false);
      assert.equal(ok.edits[0].row.schemaVersion, WORLD_TWIN_OUTCOME_SCHEMA);
    }
  }
  // seedReplaced: true strictly rejected
  assert.equal(validateWorldTwinAction(store, 'record-twin-outcome', validOutcomeParams({ seedReplaced: true })).validation.result, 'INVALID');
  // Invalid scorer prefixes rejected
  for (const badScorer of ['', 'agent:bot', 'alice', 'system:auto', 'person: has space']) {
    assert.equal(validateWorldTwinAction(store, 'record-twin-outcome', validOutcomeParams({ scoredBy: badScorer })).validation.result, 'INVALID', badScorer);
  }
  // Invalid result values rejected
  for (const badResult of ['open', 'partial', 'unknown', '']) {
    assert.equal(validateWorldTwinAction(store, 'record-twin-outcome', validOutcomeParams({ result: badResult })).validation.result, 'INVALID', badResult);
  }
  // Missing, blank, or unsafe sourceRef rejected
  for (const badRef of ['', '   ', 'http://insecure.invalid/ref', 'https://127.0.0.1/local', 'https://x.gftd.example/ref']) {
    assert.equal(validateWorldTwinAction(store, 'record-twin-outcome', validOutcomeParams({ sourceRef: badRef })).validation.result, 'INVALID', badRef);
  }

  // Duplicate outcomeId rejected with 409 ObjectAlreadyExists
  const seeded = new OntologyStore(model);
  seeded.replaceAll({ TwinOutcomeObservation: [{ ...validOutcomeParams(), schemaVersion: WORLD_TWIN_OUTCOME_SCHEMA }] });
  assert.throws(
    () => validateWorldTwinAction(seeded, 'record-twin-outcome', validOutcomeParams()),
    (err: unknown) => err instanceof StoreError && err.status === 409 && err.errorName === 'ObjectAlreadyExists',
  );
});

test('propose-negative-feedback fixes authority guards and forbids zero-filling brierScore when scoredCount=0', () => {
  const store = new OntologyStore(model);
  const ok = validateWorldTwinAction(store, 'propose-negative-feedback', validProposalParams());
  assert.equal(ok.validation.result, 'VALID');
  assert.equal(ok.edits[0].type, 'addObject');
  if (ok.edits[0].type === 'addObject') {
    assert.equal(ok.edits[0].row.proposalOnly, true);
    assert.equal(ok.edits[0].row.grantsAuthority, false);
    assert.equal(ok.edits[0].row.executionEnabled, false);
    assert.equal(ok.edits[0].row.requiresOwner, true);
    assert.equal(ok.edits[0].row.schemaVersion, WORLD_TWIN_FEEDBACK_PROPOSAL_SCHEMA);
  }

  // Any attempt to override governance guards fails with ActionParameterNotFound
  for (const [k, v] of [['proposalOnly', false], ['grantsAuthority', true], ['executionEnabled', true], ['requiresOwner', false]] as const) {
    assert.throws(
      () => validateWorldTwinAction(store, 'propose-negative-feedback', validProposalParams({ [k]: v })),
      (err: unknown) => err instanceof StoreError && err.errorName === 'ActionParameterNotFound',
      k,
    );
  }

  // Null-not-zero enforcement when scoredCount === 0
  assert.equal(validateWorldTwinAction(store, 'propose-negative-feedback', validProposalParams({ scoredCount: 0, missCount: 0, brierScore: 0 })).validation.result, 'INVALID');
  assert.equal(validateWorldTwinAction(store, 'propose-negative-feedback', validProposalParams({ scoredCount: 0, missCount: 0, brierScore: null })).validation.result, 'VALID');
  // missCount > scoredCount rejected
  assert.equal(validateWorldTwinAction(store, 'propose-negative-feedback', validProposalParams({ scoredCount: 1, missCount: 2 })).validation.result, 'INVALID');
});

test('SQL table definitions align with the compiled ontology schema', () => {
  const dataset = worldTwinDatasetSqlTables();
  assert.equal(dataset.size, Object.keys(WORLD_TWIN_TABLES).length);
  for (const [name, table] of Object.entries(WORLD_TWIN_TABLES)) {
    const objectType = model.objectTypes[name];
    assert.ok(objectType, name);
    assert.deepEqual(table.columns.map((c) => c.name).sort(), Object.keys(objectType.properties).sort(), name);
    assert.deepEqual([...dataset.get(name.toLowerCase())!.columnTypes!.keys()].sort(), table.columns.map((c) => c.name).sort(), name);
  }
  assert.equal(datasetSqlTable('WorldTwinSnapshot', WORLD_TWIN_TABLES.WorldTwinSnapshot).tableKind, 'dataset');
  assert.deepEqual(Object.keys(worldTwinReadOnlyFunctionMetadata()).sort(), [
    'computeCalibrationBands',
    'computeForecastAccuracyAndBrier',
    'deriveNegativeFeedbackProposals',
    'listTwinForecastsWithOutcomes',
    'listWorldTwinSnapshots',
  ]);
  assert.equal(Object.keys(WORLD_TWIN_SAVED_QUERIES).length, 5);
});

test('fixture Ontology SQL retains all misses, computes exact Brier and 5-band calibration, and derives deterministic feedback proposals', () => {
  assert.equal(WORLD_TWIN_FIXTURE_DATA.label, 'fixture');
  assert.equal(WORLD_TWIN_FIXTURE_DATA.liveTelemetry, false);
  const snap = verifiedSnapshot(worldTwinFixtureFacts(), 'world-twin-fixture-test');

  // 1. listWorldTwinSnapshots (all & domain-filtered)
  const allSnaps = executeOntologySqlFunction(snap, 'listWorldTwinSnapshots', {});
  assert.equal(allSnaps.rowCount, 3);
  assert.equal(allSnaps.rows.every((r: any) => r.greenCrossCompliant === true && r.dataEqualsAuthority === false && r.storageBackend === 'local-fixture'), true);
  const geoSnaps = executeOntologySqlFunction(snap, 'listWorldTwinSnapshots', { domain: 'geo' });
  assert.deepEqual(geoSnaps.rows.map((r: any) => r.snapshotId), ['snap-chikyu-fixture-01']);

  // 2. listTwinForecastsWithOutcomes — miss retention (shown === frozen === 10)
  const ledger = executeOntologySqlFunction(snap, 'listTwinForecastsWithOutcomes', {});
  assert.equal(ledger.rowCount, WORLD_TWIN_FIXTURE_DATA.forecasts.length);
  assert.equal(ledger.rowCount, 10);
  const byId = new Map<string, any>(ledger.rows.map((r: any) => [r.forecastId, r]));
  assert.equal(ledger.rows.filter((r: any) => r.outcomeStatus === 'miss').length, 4);
  assert.equal(ledger.rows.filter((r: any) => r.outcomeStatus === 'hit').length, 4);
  assert.equal(ledger.rows.filter((r: any) => r.outcomeStatus === 'cannot-tell').length, 1);
  assert.equal(ledger.rows.filter((r: any) => r.outcomeStatus === 'open').length, 1);
  assert.equal(byId.get('fc-01').scorerKind, 'observer');
  assert.equal(byId.get('fc-03').scorerKind, 'person');
  assert.equal(byId.get('fc-10').scorerKind, null);
  assert.equal(byId.get('fc-01').brierContribution, 0.01);
  assert.equal(byId.get('fc-08').brierContribution, 0.81);
  assert.equal(byId.get('fc-09').brierContribution, null);
  assert.equal(byId.get('fc-10').brierContribution, null);

  // Example query runs cleanly in palantir dialect
  const example = executeSql(snap, WORLD_TWIN_EXAMPLE_QUERY, { dialect: 'palantir' });
  assert.equal(example.rowCount, 10);
  assert.equal(example.rows.every((r: any) => r.dataEqualsAuthority === false), true);

  // 3. computeForecastAccuracyAndBrier — exact arithmetic: sum((p-y)^2) = 2.56, 2.56/8 = 0.32; sum(p-y) = 0.20, 0.20/8 = 0.025
  const accuracy = executeOntologySqlFunction(snap, 'computeForecastAccuracyAndBrier', {}).rows[0];
  assert.deepEqual(accuracy, {
    frozenCount: 10,
    scoredCount: 8,
    hitCount: 4,
    missCount: 4,
    cannotTellCount: 1,
    openCount: 1,
    personScoredCount: 3,
    observerScoredCount: 5,
    brierSampleCount: 8,
    hitRate: 0.5,
    brierScore: 0.32,
    meanProbabilityBias: 0.025,
    meanNumericError: null,
    meanError: 0.025,
    dataEqualsAuthority: false,
  });

  // 4. computeCalibrationBands — all 5 bands exact
  const bands = executeOntologySqlFunction(snap, 'computeCalibrationBands', {}).rows;
  assert.deepEqual(bands, [
    { band: '0-20', bandOrder: 0, count: 2, hitCount: 1, missCount: 1, meanPredicted: 0.1, realizedRate: 0.5, bias: -0.4, dataEqualsAuthority: false },
    { band: '20-40', bandOrder: 1, count: 1, hitCount: 0, missCount: 1, meanPredicted: 0.3, realizedRate: 0, bias: 0.3, dataEqualsAuthority: false },
    { band: '40-60', bandOrder: 2, count: 1, hitCount: 1, missCount: 0, meanPredicted: 0.5, realizedRate: 1, bias: -0.5, dataEqualsAuthority: false },
    { band: '60-80', bandOrder: 3, count: 2, hitCount: 1, missCount: 1, meanPredicted: 0.7, realizedRate: 0.5, bias: 0.2, dataEqualsAuthority: false },
    { band: '80-100', bandOrder: 4, count: 2, hitCount: 1, missCount: 1, meanPredicted: 0.9, realizedRate: 0.5, bias: 0.4, dataEqualsAuthority: false },
  ]);

  // 5. deriveNegativeFeedbackProposals — deterministic, valid JSON, strict Data != Authority guards
  const fb1 = executeOntologySqlFunction(snap, 'deriveNegativeFeedbackProposals', { scope: WORLD_TWIN_SCOPE, domain: 'all' }).rows[0];
  const fb2 = executeOntologySqlFunction(snap, 'deriveNegativeFeedbackProposals', { scope: WORLD_TWIN_SCOPE, domain: 'all' }).rows[0];
  assert.deepEqual(fb1, fb2);
  assert.equal(fb1.proposalId, `feedback:${WORLD_TWIN_SCOPE}:all`);
  assert.equal(fb1.scoredCount, 8);
  assert.equal(fb1.missCount, 4);
  assert.equal(fb1.openCount, 1);
  assert.equal(fb1.brierScore, 0.32);
  assert.equal(fb1.meanError, 0.025);
  assert.equal(fb1.recommendedAction, 'propose-recalibration:review-overconfidence-and-priors');
  assert.equal(fb1.proposalOnly, true);
  assert.equal(fb1.grantsAuthority, false);
  assert.equal(fb1.executionEnabled, false);
  assert.equal(fb1.requiresOwner, true);
  assert.equal(fb1.dataEqualsAuthority, false);
  assert.equal(fb1.schemaVersion, WORLD_TWIN_FEEDBACK_PROPOSAL_SCHEMA);
  const parsedBands = JSON.parse(String(fb1.calibrationBiasJson));
  assert.deepEqual(Object.keys(parsedBands), [...WORLD_TWIN_CALIBRATION_BANDS]);
  assert.deepEqual(parsedBands['0-20'], { count: 2, meanPredicted: 0.1, realizedRate: 0.5, bias: -0.4 });
  assert.deepEqual(parsedBands['80-100'], { count: 2, meanPredicted: 0.9, realizedRate: 0.5, bias: 0.4 });

  // Converted feedback params pass propose-negative-feedback VALIDATE_ONLY
  const store = new OntologyStore(model);
  const params = buildFeedbackProposalActionParams(fb1, WORLD_TWIN_FIXTURE_DATA.snapshots.map((s) => s.sha256Digest));
  const validated = validateWorldTwinAction(store, 'propose-negative-feedback', params);
  assert.equal(validated.validation.result, 'VALID');
  assert.equal(store.count(), 0);
});

test('null-not-zero when scoredCount=0 (empty and open/cannot-tell only) and defensive exclusion of seedReplaced=true', () => {
  // Case A: empty snapshot
  const emptySnap = verifiedSnapshot([], 'world-twin-empty');
  const emptyAcc = executeOntologySqlFunction(emptySnap, 'computeForecastAccuracyAndBrier', {}).rows[0];
  assert.equal(emptyAcc.frozenCount, 0);
  assert.equal(emptyAcc.scoredCount, 0);
  assert.equal(emptyAcc.hitRate, null);
  assert.equal(emptyAcc.brierScore, null);
  assert.equal(emptyAcc.meanError, null);
  const emptyBands = executeOntologySqlFunction(emptySnap, 'computeCalibrationBands', {}).rows;
  assert.equal(emptyBands.length, 5);
  for (const band of emptyBands) {
    assert.equal(band.count, 0);
    assert.equal(band.meanPredicted, null);
    assert.equal(band.realizedRate, null);
    assert.equal(band.bias, null);
  }
  const emptyFb = executeOntologySqlFunction(emptySnap, 'deriveNegativeFeedbackProposals', {}).rows[0];
  assert.equal(emptyFb.brierScore, null);
  assert.equal(emptyFb.meanError, null);
  assert.equal(emptyFb.recommendedAction, 'hold-await-outcomes:no-scored-forecasts');
  const parsedEmptyBands = JSON.parse(String(emptyFb.calibrationBiasJson));
  for (const b of WORLD_TWIN_CALIBRATION_BANDS) {
    assert.deepEqual(parsedEmptyBands[b], { count: 0, meanPredicted: null, realizedRate: null, bias: null });
  }

  // Case B: only open + cannot-tell + injected seedReplaced=true outcome (excluded defensively)
  const snapRow = (snapshotId: string) => ({ validTo: null, ...validSnapshotParams({ snapshotId }), schemaVersion: WORLD_TWIN_SNAPSHOT_SCHEMA });
  const fcRow = (overrides: Record<string, unknown>) => ({
    predictedValue: null, lowerBound: null, upperBound: null, ...validForecastParams(overrides), frozen: true, schemaVersion: WORLD_TWIN_FORECAST_SCHEMA,
  });
  const obsRow = (overrides: Record<string, unknown>) => ({
    realizedValue: null, ...validOutcomeParams(overrides), schemaVersion: WORLD_TWIN_OUTCOME_SCHEMA,
  });
  const facts = [
    { id: 'WorldTwinSnapshot:s1', connectorId: worldTwinConnectorId('WorldTwinSnapshot'), ...snapRow('s1') },
    { id: 'TwinForecastRecord:f-open', connectorId: worldTwinConnectorId('TwinForecastRecord'), ...fcRow({ forecastId: 'f-open', snapshotId: 's1' }) },
    { id: 'TwinForecastRecord:f-ct', connectorId: worldTwinConnectorId('TwinForecastRecord'), ...fcRow({ forecastId: 'f-ct', snapshotId: 's1' }) },
    { id: 'TwinOutcomeObservation:o-ct', connectorId: worldTwinConnectorId('TwinOutcomeObservation'), ...obsRow({ outcomeId: 'o-ct', forecastId: 'f-ct', result: 'cannot-tell', seedReplaced: false }) },
    { id: 'TwinOutcomeObservation:o-replaced', connectorId: worldTwinConnectorId('TwinOutcomeObservation'), ...obsRow({ outcomeId: 'o-replaced', forecastId: 'f-open', result: 'miss', seedReplaced: true }) },
  ];
  const unscoredSnap = verifiedSnapshot(facts, 'world-twin-unscored');
  const acc = executeOntologySqlFunction(unscoredSnap, 'computeForecastAccuracyAndBrier', {}).rows[0];
  assert.equal(acc.frozenCount, 2);
  assert.equal(acc.scoredCount, 0);
  assert.equal(acc.cannotTellCount, 1);
  assert.equal(acc.openCount, 1);
  assert.equal(acc.brierScore, null);
  assert.equal(acc.hitRate, null);
  assert.equal(acc.meanError, null);
  const unscoredFb = executeOntologySqlFunction(unscoredSnap, 'deriveNegativeFeedbackProposals', {}).rows[0];
  assert.equal(unscoredFb.brierScore, null);
  assert.equal(unscoredFb.recommendedAction, 'hold-await-outcomes:no-scored-forecasts');

  // Read-only enforcement & fail-closed allowedSources
  const fullSnap = verifiedSnapshot(worldTwinFixtureFacts(), 'world-twin-readonly');
  assert.throws(
    () => executeSql(fullSnap, "DELETE FROM TwinForecastRecord WHERE forecastId = 'fc-01'", { allowedSources: worldTwinAllowedSources() }),
    (err: unknown) => err instanceof SqlError && err.code === 'sql-write-refused',
  );
  assert.equal(executeSql(fullSnap, 'SELECT * FROM TwinForecastRecord', { allowedSources: [] }).rowCount, 0);

  // Numeric error computation when a numeric forecast has a realizedValue
  const numFacts = [
    { id: 'WorldTwinSnapshot:sn', connectorId: worldTwinConnectorId('WorldTwinSnapshot'), ...snapRow('sn') },
    { id: 'TwinForecastRecord:fn', connectorId: worldTwinConnectorId('TwinForecastRecord'), ...fcRow({ forecastId: 'fn', snapshotId: 'sn', predictedProbability: null, predictedValue: 100.0, lowerBound: 95.0, upperBound: 105.0 }) },
    { id: 'TwinOutcomeObservation:on', connectorId: worldTwinConnectorId('TwinOutcomeObservation'), ...obsRow({ outcomeId: 'on', forecastId: 'fn', result: 'hit', realizedValue: 103.5 }) },
  ];
  const numSnap = verifiedSnapshot(numFacts, 'world-twin-numeric');
  const numAcc = executeOntologySqlFunction(numSnap, 'computeForecastAccuracyAndBrier', {}).rows[0];
  assert.equal(numAcc.scoredCount, 1);
  assert.equal(numAcc.brierSampleCount, 0);
  assert.equal(numAcc.brierScore, null);
  assert.equal(numAcc.meanNumericError, 3.5);
  assert.equal(numAcc.meanError, 3.5);
});

test('resident OSDK server serves all 4 actions as VALIDATE_ONLY and rejects duplicates and execution mode', async (t) => {
  const [registered] = loadModels([WORLD_TWIN_FORECAST_ONTOLOGY_ID]);
  assert.equal(registered.id, WORLD_TWIN_FORECAST_ONTOLOGY_ID);
  for (const name of WORLD_TWIN_ACTION_NAMES) {
    assert.equal(registered.resident?.actions[name], 'validate-only', name);
  }
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [registered], token, seed: false, profile: 'resident' });
  t.after(() => server.close());
  const base = new URL(`api/v2/ontologies/${registered.rid}/`, server.url);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

  const samples: Array<[string, Record<string, unknown>]> = [
    ['ingest-world-twin-snapshot', validSnapshotParams()],
    ['freeze-twin-forecast', validForecastParams()],
    ['record-twin-outcome', validOutcomeParams()],
    ['propose-negative-feedback', validProposalParams()],
  ];

  for (const [actionName, parameters] of samples) {
    const execRes = await fetch(new URL(`actions/${actionName}/apply`, base), {
      method: 'POST', headers, body: JSON.stringify({ parameters, options: { mode: 'VALIDATE_AND_EXECUTE' } }),
    });
    assert.equal(execRes.status, 400, actionName);
    assert.equal((await execRes.json() as { errorName: string }).errorName, 'ActionNotPermitted', actionName);

    const valRes = await fetch(new URL(`actions/${actionName}/apply`, base), {
      method: 'POST', headers, body: JSON.stringify({ parameters, options: { mode: 'VALIDATE_ONLY' } }),
    });
    assert.equal(valRes.status, 200, actionName);
    assert.equal((await valRes.json() as { validation: { result: string } }).validation.result, 'VALID', actionName);
  }
  assert.equal(server.stores.get(WORLD_TWIN_FORECAST_ONTOLOGY_ID)!.count(), 0);

  // Override attempt rejected with 400 ActionParameterNotFound
  const overrideRes = await fetch(new URL('actions/propose-negative-feedback/apply', base), {
    method: 'POST', headers, body: JSON.stringify({
      parameters: validProposalParams({ grantsAuthority: true }),
      options: { mode: 'VALIDATE_ONLY' },
    }),
  });
  assert.equal(overrideRes.status, 400);
  assert.equal((await overrideRes.json() as { errorName: string }).errorName, 'ActionParameterNotFound');

  // Invalid submission criteria fail closed in resident VALIDATE_ONLY (200 INVALID)
  for (const [actionName, parameters] of [
    ['ingest-world-twin-snapshot', validSnapshotParams({ fullTextBytesHeld: 1 })],
    ['freeze-twin-forecast', validForecastParams({ falsifiersJson: '[]' })],
    ['record-twin-outcome', validOutcomeParams({ seedReplaced: true })],
    ['propose-negative-feedback', validProposalParams({ scoredCount: 0, missCount: 0, brierScore: 0 })],
  ] as const) {
    const invalidRes = await fetch(new URL(`actions/${actionName}/apply`, base), {
      method: 'POST', headers, body: JSON.stringify({ parameters, options: { mode: 'VALIDATE_ONLY' } }),
    });
    assert.equal(invalidRes.status, 200, actionName);
    assert.equal((await invalidRes.json() as { validation: { result: string } }).validation.result, 'INVALID', actionName);
  }

  // Seed a forecast and outcome, then verify validateWorldTwinAction rejects duplicate PKs with 409 ObjectAlreadyExists
  const store = server.stores.get(WORLD_TWIN_FORECAST_ONTOLOGY_ID)!;
  store.replaceAll({
    TwinForecastRecord: [{ ...validForecastParams(), frozen: true, schemaVersion: WORLD_TWIN_FORECAST_SCHEMA }],
    TwinOutcomeObservation: [{ ...validOutcomeParams(), schemaVersion: WORLD_TWIN_OUTCOME_SCHEMA }],
  });
  for (const [actionName, parameters] of [
    ['freeze-twin-forecast', validForecastParams()],
    ['record-twin-outcome', validOutcomeParams()],
  ] as const) {
    assert.throws(
      () => validateWorldTwinAction(store, actionName, parameters),
      (err: unknown) => err instanceof StoreError && err.status === 409 && err.errorName === 'ObjectAlreadyExists',
      actionName,
    );
  }
});

test('AWAI-4719 non-fixture real-observation arbitrage world-twin snapshot round-trip is deterministic and guarded', () => {
  const r1 = buildArbitrageWorldTwinReport();
  const r2 = buildArbitrageWorldTwinReport();
  assert.deepEqual(r1, r2);

  assert.equal(r1.provenance.isFixture, false);
  assert.equal(r1.provenance.storageBackendUsed, 'local-fixture');
  assert.equal(r1.provenance.b2Uploaded, false);
  assert.equal(r1.provenance.b2ReceiptPresent, false);
  assert.equal(r1.validation.mode, 'VALIDATE_ONLY');
  assert.equal(r1.validation.storeRowsAfterValidation, 0);

  for (const [fnName, ok] of Object.entries(r1.deterministicTwice)) {
    assert.equal(ok, true, fnName);
  }

  const wt = r1.worldTwinForecast;
  assert.match(wt.basisCid, /^bafy/);
  assert.match(wt.carSha256, /^[0-9a-f]{64}$/);
  assert.equal(wt.snapshots.length, 3);
  assert.ok(wt.snapshots.every((s: any) => s.storageBackend === 'local-fixture' && s.fullTextBytesHeld === 0 && s.piiExcluded === true && s.greenCrossCompliant === true));
  assert.equal(wt.forecastsWithOutcomes.length, 11);
  const scoredOutcomes = wt.forecastsWithOutcomes.filter((r: any) => r.outcomeId !== null);
  assert.equal(scoredOutcomes.length, 10);
  assert.ok(scoredOutcomes.every((r: any) => r.scoredBy === 'observer:arbitrage-real-ingest' && r.seedReplaced === false));

  const acc = wt.accuracyAndBrier;
  assert.equal(acc.frozenCount, 11);
  assert.equal(acc.scoredCount, 9);
  assert.equal(acc.cannotTellCount, 1);
  assert.equal(acc.openCount, 1);
  assert.equal(acc.observerScoredCount, 9);
  assert.equal(acc.personScoredCount, 0);
  assert.equal(typeof acc.brierScore, 'number');
  assert.ok(acc.brierScore >= 0 && acc.brierScore <= 1);
  assert.equal(wt.calibrationBands.length, 5);
  assert.equal(acc.dataEqualsAuthority, false);

  const fb = wt.negativeFeedbackProposal;
  assert.equal(fb.proposalOnly, true);
  assert.equal(fb.grantsAuthority, false);
  assert.equal(fb.executionEnabled, false);
  assert.equal(fb.requiresOwner, true);
  assert.equal(fb.dataEqualsAuthority, false);
  assert.match(String(wt.validatedProposalActionParams.snapshotDigest), /^sha256:[0-9a-f]{64}$/);
  assert.match(String(wt.validatedProposalActionParams.inputsDigest), /^sha256:[0-9a-f]{64}$/);

  const strictRows = r1.arbitrageTradeIntegration.evaluateArbitrageFeedbackStrict.rows;
  assert.equal(strictRows.length, 9);
  assert.ok(strictRows.every((r: any) => r.decision === 'hold' && r.maxStartsProposal === 0 && r.executionEnabled === false && r.requiresOwner === true));

  const probeRows = r1.arbitrageTradeIntegration.evaluateArbitrageFeedbackProbe.rows;
  const takerProbe = probeRows.find((r: any) => r.subjectId === 'cex-spot-taker');
  assert.equal(takerProbe.decision, 'propose-adjust');
  assert.equal(takerProbe.maxStartsProposal, 0);
  assert.equal(takerProbe.executionEnabled, false);

  const wbRows = r1.arbitrageTradeIntegration.computeArbitrageToWellbecomingPreviewStrict.rows;
  assert.equal(wbRows.length, 3);
  assert.ok(wbRows.every((r: any) => r.previewStatus === 'owner-decision' && r.runningCostAllocationUsd === null && r.reliefPoolAllocationUsd === null && r.executionEnabled === false));

  assert.equal(r1.guardrails.executionEnabled, false);
  assert.equal(r1.guardrails.execution, 'none');
  assert.equal(r1.guardrails.requiresOwner, true);
  assert.equal(r1.guardrails.killSwitch, 'engaged');
  assert.equal(r1.guardrails.activationRequests, 0);
  assert.equal(r1.guardrails.proposalOnly, true);
  assert.equal(r1.guardrails.grantsAuthority, false);
  assert.equal(r1.guardrails.dataEqualsAuthority, false);

  // Committed evidence artifact matches runtime output byte-for-byte.
  const evidencePath = path.join(root, 'docs/evidence/20261227-awai-4719-arbitrage-feedback-twin.json');
  assert.equal(existsSync(evidencePath), true);
  const committed = JSON.parse(readFileSync(evidencePath, 'utf8'));
  assert.deepEqual(committed, r1);
});

test('AWAI-4736 materializeArbitrageWorldTwinCar matches exact AWAI-4719 CAR and uploadWorldTwinCarToB2 verifies PUT+HEAD+GET and fails closed', async () => {
  const mat = materializeArbitrageWorldTwinCar();
  assert.equal(mat.basisCid, AWAI_4719_EXPECTED_BASIS_CID);
  assert.equal(mat.carSha256, AWAI_4719_EXPECTED_CAR_SHA256);
  assert.equal(mat.byteLength, AWAI_4719_EXPECTED_CAR_BYTES);
  assert.equal(mat.carBytes.length, AWAI_4719_EXPECTED_CAR_BYTES);

  const syntheticCfg = {
    keyName: 'synthetic-key-name-for-test',
    endpoint: 'https://s3.us-west-004.backblazeb2.com',
    bucket: 'yataverse-blocks-test',
    namePrefix: 'ipld/',
    applicationKeyId: 'SYNTHETICKEYID0123456789',
    applicationKey: 'SYNTHETICAPPKEY0123456789abcdef',
  };
  const fixedNow = () => new Date('2026-12-28T00:00:00.000Z');
  const stored = new Map<string, Uint8Array>();
  const methods: string[] = [];
  const okFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : (input instanceof URL ? input.href : input.url);
    const method = (init?.method ?? 'GET').toUpperCase();
    methods.push(method);
    if (method === 'PUT') {
      stored.set(url, new Uint8Array(init?.body as Uint8Array));
      return new Response(null, { status: 200, headers: { etag: '"deadbeef0123"' } });
    }
    const bytes = stored.get(url);
    if (!bytes) return new Response(null, { status: 404 });
    if (method === 'HEAD') {
      return new Response(null, { status: 200, headers: { 'content-length': String(bytes.length), etag: '"deadbeef0123"' } });
    }
    return new Response(Buffer.from(bytes), { status: 200, headers: { 'content-length': String(bytes.length), etag: '"deadbeef0123"' } });
  }) as typeof fetch;

  const okReceipt = await uploadWorldTwinCarToB2({
    carBytes: mat.carBytes,
    expectedBasisCid: mat.basisCid,
    expectedCarSha256: mat.carSha256,
    gatewayConfig: syntheticCfg,
    fetchFn: okFetch,
    now: fixedNow,
  });
  assert.deepEqual(methods, ['PUT', 'HEAD', 'GET']);
  assert.equal(okReceipt.ok, true);
  assert.equal(okReceipt.storageBackend, 'b2');
  assert.equal(okReceipt.worldTwinStorageBackend, 'backblaze-b2');
  assert.equal(okReceipt.b2BackedOnly, true);
  assert.equal(okReceipt.r2Used, false);
  assert.equal(okReceipt.piiExcluded, true);
  assert.equal(okReceipt.fullTextBytesHeld, 0);
  assert.equal(okReceipt.putStatus, 200);
  assert.equal(okReceipt.headStatus, 200);
  assert.equal(okReceipt.getStatus, 200);
  assert.equal(okReceipt.readbackMatchesExpected, true);
  assert.equal(okReceipt.readbackCarVerified, true);
  assert.equal(okReceipt.etag, 'deadbeef0123');
  const receiptJson = JSON.stringify(okReceipt);
  assert.doesNotThrow(() => assertNoSecretLeak(receiptJson, [syntheticCfg.applicationKeyId, syntheticCfg.applicationKey, syntheticCfg.keyName]));
  assert.doesNotThrow(() => assertPortablePaths(receiptJson));

  // Fail-closed: missing credentials
  const missingRes = await uploadWorldTwinCarToB2({
    carBytes: mat.carBytes,
    expectedBasisCid: mat.basisCid,
    expectedCarSha256: mat.carSha256,
    gatewayConfig: null,
    fetchFn: okFetch,
    now: fixedNow,
  });
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.storageBackend, 'local-fixture');

  // Fail-closed: SSRF/loopback & *.gftd.* endpoints rejected before fetch
  for (const badEndpoint of ['https://127.0.0.1', 'https://s3.gftd.example', 'https://example.invalid']) {
    let called = false;
    const res = await uploadWorldTwinCarToB2({
      carBytes: mat.carBytes,
      expectedBasisCid: mat.basisCid,
      expectedCarSha256: mat.carSha256,
      gatewayConfig: { ...syntheticCfg, endpoint: badEndpoint },
      fetchFn: (async () => { called = true; return new Response(null, { status: 200 }); }) as typeof fetch,
      now: fixedNow,
    });
    assert.equal(called, false, badEndpoint);
    assert.equal(res.ok, false, badEndpoint);
    assert.equal(res.storageBackend, 'local-fixture', badEndpoint);
  }

  // Fail-closed: PUT 403
  const put403 = await uploadWorldTwinCarToB2({
    carBytes: mat.carBytes,
    expectedBasisCid: mat.basisCid,
    expectedCarSha256: mat.carSha256,
    gatewayConfig: syntheticCfg,
    fetchFn: (async () => new Response(null, { status: 403 })) as typeof fetch,
    now: fixedNow,
  });
  assert.equal(put403.ok, false);
  assert.equal(put403.putStatus, 403);
  assert.equal(put403.storageBackend, 'local-fixture');

  // Fail-closed: HEAD content-length mismatch
  const badHead = await uploadWorldTwinCarToB2({
    carBytes: mat.carBytes,
    expectedBasisCid: mat.basisCid,
    expectedCarSha256: mat.carSha256,
    gatewayConfig: syntheticCfg,
    fetchFn: (async (_u: string | URL | Request, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'PUT') return new Response(null, { status: 200 });
      return new Response(null, { status: 200, headers: { 'content-length': '12' } });
    }) as typeof fetch,
    now: fixedNow,
  });
  assert.equal(badHead.ok, false);
  assert.equal(badHead.storageBackend, 'local-fixture');
  assert.match(String(badHead.diagnostic), /content-length mismatch/);

  // Fail-closed: GET readback corruption (sha256 mismatch)
  const badGet = await uploadWorldTwinCarToB2({
    carBytes: mat.carBytes,
    expectedBasisCid: mat.basisCid,
    expectedCarSha256: mat.carSha256,
    gatewayConfig: syntheticCfg,
    fetchFn: (async (_u: string | URL | Request, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'PUT') return new Response(null, { status: 200 });
      if (method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-length': String(mat.byteLength) } });
      const corrupted = Buffer.from(mat.carBytes);
      corrupted[corrupted.length - 1] ^= 0xff;
      return new Response(corrupted, { status: 200 });
    }) as typeof fetch,
    now: fixedNow,
  });
  assert.equal(badGet.ok, false);
  assert.equal(badGet.storageBackend, 'local-fixture');
  assert.match(String(badGet.diagnostic), /readback mismatch/);
});
