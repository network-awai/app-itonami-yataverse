import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildOntologySnapshot, verifyOntologySnapshot } from '../src/ontology.mts';
import { executeSql, executeOntologySqlFunction } from '../src/ontology-sql.mts';
import { datasetSqlTable } from '../src/foundry-dataset-tables.mts';
import { planEdits, validateAction } from '../src/osdk/actions.mts';
import { randomBytes } from 'node:crypto';
import { loadModels } from '../src/osdk/models.mts';
import { startOsdkServer } from '../src/osdk/server.mts';
import { OntologyStore } from '../src/osdk/store.mts';
import {
  ARBITRAGE_COMPLIANCE_FRAMEWORKS,
  ARBITRAGE_ALLOCATION_PURPOSES,
  ARBITRAGE_EXECUTION,
  ARBITRAGE_GUARDRAILS,
  ARBITRAGE_PAPER_PNL_LABEL,
  ARBITRAGE_PHASE_B_ALLOWLIST_STATUSES,
  ARBITRAGE_PHASE_B_CAP_POLICY_STATUSES,
  ARBITRAGE_PHASE_B_GATE_SCHEMA,
  ARBITRAGE_PHASE_B_GATE_STATUSES,
  ARBITRAGE_PHASE_B_GATES,
  ARBITRAGE_PHASE_B_GUARDRAILS,
  ARBITRAGE_PHASE_B_KILL_SWITCH_STATES,
  ARBITRAGE_PHASE_B_VERDICTS,
  ARBITRAGE_PRICE_OBSERVATION_SCHEMA,
  ARBITRAGE_TRADE_ACTION_NAMES,
  ARBITRAGE_TRADE_EXAMPLE_QUERY,
  ARBITRAGE_TRADE_LINKS,
  ARBITRAGE_TRADE_TABLES,
  arbitrageDatasetSqlTables,
  arbitrageReadOnlyFunctionMetadata,
  arbitrageReadOnlyFunctions,
  arbitrageTradeModel,
  assertPhaseBGuardrails,
} from '../src/arbitrage-trade-ontology.mts';

const root = fileURLToPath(new URL('..', import.meta.url));
const model = JSON.parse(readFileSync(new URL('../src/osdk/fixtures/arbitrage-trade.model.json', import.meta.url), 'utf8'));
const sourcePath = new URL('../ontology/arbitrage-trade/ontology.mts', import.meta.url);
const sourceSha = createHash('sha256').update(readFileSync(sourcePath)).digest('hex');

const connector = (type: string) => `arbitrage-trade.${type}`;
const fact = (type: string, id: string, values: Record<string, unknown>) => ({
  id: `${type}:${id}`, connectorId: connector(type), ...values,
});

// ADR 0057 Phase B gate fixtures. The baseline set is fully satisfied so that
// individual tests can flip one prerequisite to missing, unknown or denied.
function phaseBFacts(): Array<Record<string, unknown>> {
  return [
    fact('ActivationRequest', 'act-1', {
      activationRequestId: 'act-1', requestedBy: 'did:web:owner.invalid',
      adrApprovalRef: 'adr:0057', adrApprovalDigest: 'sha256:adr',
      s3GateReceiptRef: 'receipt:s3-1', s3GateReceiptDigest: 'sha256:s3',
      legalReviewRef: 'legal:review-1', legalReviewDigest: 'sha256:legal',
      venueId: 'venue-a', asset: 'BTC', capPolicyId: 'cap-1', killSwitchId: 'ks-1',
      status: 'requested', createdAt: '2026-12-20T00:00:00Z',
      requiresOwner: true, execution: 'none', executionEnabled: false,
    }),
    fact('GateEvaluation', 'gate-s3', {
      gateEvaluationId: 'gate-s3', activationRequestId: 'act-1', gate: 'S3', status: 'satisfied',
      evidenceRef: 'receipt:s3-1', evidenceDigest: 'sha256:s3', observedAt: '2026-12-20T00:00:00Z',
      expiresAt: '2026-12-20T01:00:00Z', note: 'S3 gate receipt', schemaVersion: ARBITRAGE_PHASE_B_GATE_SCHEMA,
      executionEnabled: false, requiresOwner: true,
    }),
    fact('CapPolicy', 'cap-1', {
      capPolicyId: 'cap-1', currency: 'USD', perTradeLimit: 100, dailyLimit: 500, totalExposureLimit: 1000,
      status: 'active', effectiveFrom: '2026-12-20T00:00:00Z', reviewedAt: '2026-12-20T00:00:00Z',
      evidenceRef: 'policy:cap-1', requiresOwner: true, executionEnabled: false,
    }),
    fact('AllowlistEntry', 'al-venue', {
      allowlistEntryId: 'al-venue', kind: 'venue', venueId: 'venue-a', asset: null, status: 'active',
      evidenceRef: 'policy:allowlist', addedAt: '2026-12-20T00:00:00Z', requiresOwner: true, executionEnabled: false,
    }),
    fact('AllowlistEntry', 'al-asset', {
      allowlistEntryId: 'al-asset', kind: 'asset', venueId: null, asset: 'BTC', status: 'active',
      evidenceRef: 'policy:allowlist', addedAt: '2026-12-20T00:00:00Z', requiresOwner: true, executionEnabled: false,
    }),
    fact('KillSwitch', 'ks-1', {
      killSwitchId: 'ks-1', state: 'released', scope: 'global', reason: 'owner release',
      changedAt: '2026-12-20T00:00:00Z', changedBy: 'owner', requiresOwner: true, executionEnabled: false,
    }),
  ];
}

function snapshot(editFacts?: (facts: Array<Record<string, unknown>>) => void) {
  const objectTypes = Object.values(model.objectTypes).map((type) => ({
    id: type.apiName, name: type.displayName, key: [type.primaryKey], titleProperty: type.titleProperty,
    attributes: Object.fromEntries(Object.entries(type.properties).map(([name, property]) => [name, property.dataType.type])),
  }));
  const connectors = objectTypes.map((type) => ({ id: connector(type.id), name: type.name, objectType: type.id, status: 'implemented' }));
  const localLinks = ARBITRAGE_TRADE_LINKS.filter((link) =>
    model.objectTypes[link.sourceType as keyof typeof model.objectTypes]
    && model.objectTypes[link.targetType as keyof typeof model.objectTypes]);
  const relations = localLinks.map((link) => ({
    apiName: link.apiName,
    sourceObjectType: link.sourceType,
    sourceRelationApiName: `${link.apiName}_source`,
    targetObjectType: link.targetType,
    targetRelationApiName: `${link.apiName}_target`,
    backingObjectType: link.sourceType,
    sourceKeyColumn: model.objectTypes[link.sourceType as keyof typeof model.objectTypes].primaryKey,
    targetKeyColumn: link.foreignKeyProperty,
  }));
  const facts = [
    fact('ArbitrageOpportunity', 'opp-1', {
      opportunityId: 'opp-1', title: 'Fresh cross-venue BTC spread', kind: 'information', severity: 'high',
      scope: 'cross-venue', topicCategory: 'spot-crypto', status: 'observed', evidenceRefs: 'cid:obs-1,cid:obs-2',
      estimatedAffectedPopulation: 0, generatedAt: '2026-12-20T00:00:00Z', createdAt: '2026-12-20T00:00:00Z',
      executionEnabled: false, complianceFrameworks: 'NoExecution,EducationalOnly', requiresOwner: true,
    }),
    fact('PriceObservation', 'obs-1', {
      observationId: 'obs-1', opportunityId: 'opp-1', signalId: 'sig-1', venue: 'venue-a', venueId: 'venue-a',
      asset: 'BTC', marketId: 'BTC-USD@venue-a', bid: 100, ask: 100.1, mid: 100.05, last: 100, spot: 100,
      fetchedAt: '2026-12-20T00:00:00Z', fresh: true, comparable: true, spreadBps: 12.5,
      schemaVersion: ARBITRAGE_PRICE_OBSERVATION_SCHEMA, sourceUrl: 'https://example.invalid/a', evidenceCid: 'cid:obs-1', unknownReason: null,
    }),
    fact('PriceObservation', 'obs-2', {
      observationId: 'obs-2', opportunityId: 'opp-1', signalId: 'sig-1', venue: 'venue-b', venueId: 'venue-b',
      asset: 'BTC', marketId: 'BTC-USD@venue-b', bid: 100.2, ask: 100.3, mid: 100.25, last: 100.2, spot: 100.2,
      fetchedAt: '2026-12-20T00:00:01Z', fresh: true, comparable: true, spreadBps: 12.5,
      schemaVersion: ARBITRAGE_PRICE_OBSERVATION_SCHEMA, sourceUrl: 'https://example.invalid/b', evidenceCid: 'cid:obs-2', unknownReason: null,
    }),
    fact('PriceObservation', 'obs-missing', {
      observationId: 'obs-missing', opportunityId: 'opp-1', signalId: 'sig-1', venue: 'venue-c', venueId: 'venue-c',
      asset: 'BTC', marketId: 'BTC-USD@venue-c', bid: null, ask: null, mid: null, last: null, spot: null,
      fetchedAt: '2026-12-20T00:00:02Z', fresh: false, comparable: false, spreadBps: null,
      schemaVersion: ARBITRAGE_PRICE_OBSERVATION_SCHEMA, sourceUrl: 'https://example.invalid/c', evidenceCid: 'cid:obs-missing', unknownReason: 'source-unavailable',
    }),
    fact('ArbitrageSignal', 'sig-1', {
      signalId: 'sig-1', opportunityId: 'opp-1', venuePair: 'venue-a->venue-b', asset: 'BTC', spreadBps: 12.5,
      durationSeconds: 3600, paperPnl: 1.25, paperPnlLabel: ARBITRAGE_PAPER_PNL_LABEL, feeAssumptionBps: 1.5,
      slippageAssumptionBps: 0.5, execution: ARBITRAGE_EXECUTION, status: 'proposed', publishedAt: '2026-12-20T00:00:02Z',
      evidenceRefs: 'cid:obs-1,cid:obs-2', executionEnabled: false, complianceFrameworks: 'NoExecution,EducationalOnly',
    }),
    fact('TradeDesign', 'design-1', {
      tradeDesignId: 'design-1', signalId: 'sig-1', marketId: 'BTC-USD@venue-a', venue: 'venue-a', venueId: 'venue-a',
      asset: 'BTC', side: 'research', quantity: 2, limitPrice: 100, maxNotional: 200, feeAssumptionBps: 1.5,
      slippageAssumptionBps: 0.5, killSwitch: false, requiresOwner: true, execution: ARBITRAGE_EXECUTION, state: 'draft',
      reviewNote: null, reviewedAt: null, createdAt: '2026-12-20T00:00:03Z', executionEnabled: false, complianceFrameworks: 'NoExecution,EducationalOnly',
    }),
    fact('DonationIntake', 'intake-1', {
      intakeId: 'intake-1', amount: 10, asset: 'USDC', receiptCid: 'cid:intake-1', receivedAt: '2026-12-20T00:00:00Z',
      payerRef: 'did:web:example.invalid:donor', status: 'recorded', liveRail: false, requiresOwner: true, executionEnabled: false,
    }),
    fact('RevenueAllocation', 'alloc-1', {
      allocationId: 'alloc-1', intakeId: 'intake-1', purpose: 'runningCost', amount: 7, asset: 'USDC',
      receiptCid: 'cid:intake-1', allocatedAt: '2026-12-20T00:00:04Z', status: 'recorded', liveRail: false, requiresOwner: true, executionEnabled: false,
    }),
    fact('RevenueAllocation', 'alloc-2', {
      allocationId: 'alloc-2', intakeId: 'intake-1', purpose: 'reliefPool', amount: 3, asset: 'USDC',
      receiptCid: 'cid:intake-1', allocatedAt: '2026-12-20T00:00:04Z', status: 'recorded', liveRail: false, requiresOwner: true, executionEnabled: false,
    }),
    ...phaseBFacts(),
  ];
  editFacts?.(facts);
  const input = {
    id: 'arbitrage-trade-sql-test', includeDefaults: false, objectTypes, connectors, relations, facts,
    sqlFunctions: Object.values(arbitrageReadOnlyFunctions()),
  };
  return buildOntologySnapshot(input);
}

test('arbitrage-trade ontology compiles from source and exposes the design-only guardrails', () => {
  assert.equal(model.id, 'arbitrage-trade');
  assert.equal(model.rid, 'ri.ontology.yataverse.ontology.arbitrage-trade');
  assert.equal(model.source.sha256, sourceSha);
  assert.deepEqual(Object.keys(model.objectTypes).sort(), [
    'ActivationRequest', 'AllowlistEntry', 'ArbitrageOpportunity', 'ArbitrageSignal', 'CapPolicy',
    'DonationIntake', 'GateEvaluation', 'KillSwitch', 'PriceObservation', 'RevenueAllocation', 'TradeDesign',
  ]);
  assert.deepEqual(Object.keys(model.importedObjectTypes ?? {}).sort(), ['Market', 'VenueStatus']);
  assert.equal(model.links.length, 22);
  assert.deepEqual(Object.keys(model.actionTypes).sort(), [...ARBITRAGE_TRADE_ACTION_NAMES].sort());
  assert.deepEqual(arbitrageTradeModel().links, model.links);
  assert.equal(ARBITRAGE_GUARDRAILS.executionEnabled, false);
  assert.equal(ARBITRAGE_GUARDRAILS.execution, 'none');
  assert.deepEqual(ARBITRAGE_COMPLIANCE_FRAMEWORKS, ['NoExecution', 'EducationalOnly']);
  assert.deepEqual(ARBITRAGE_ALLOCATION_PURPOSES, ['runningCost', 'reliefPool']);
  assert.equal(ARBITRAGE_GUARDRAILS.actionMode, 'VALIDATE_ONLY');
  assert.equal(ARBITRAGE_GUARDRAILS.noInvestmentAdvice, true);
  assert.equal(ARBITRAGE_GUARDRAILS.noGuaranteedYield, true);
  assert.equal(ARBITRAGE_GUARDRAILS.paperPnlIsEstimation, true);
  assert.equal(ARBITRAGE_GUARDRAILS.unknownPricesStayNull, true);
  assert.equal(Object.keys(model.actionTypes).some((name) => /submit|execute/.test(name)), false);
  for (const action of Object.values(arbitrageTradeModel().actionTypes)) {
    assert.equal(action.parameters.execution, undefined);
    assert.equal(action.parameters.executionEnabled, undefined);
    assert.equal(action.parameters.requiresOwner, undefined);
  }
  const draft = model.actionTypes['create-trade-design-draft'];
  assert.equal(draft.rules[0].propertyValues.requiresOwner.value, true);
  assert.equal(draft.rules[0].propertyValues.execution.value, 'none');
  assert.equal(draft.rules[0].propertyValues.executionEnabled.value, false);
  assert.equal(draft.rules[0].propertyValues.killSwitch.value, false);
  const review = model.actionTypes['review-trade-design-draft'];
  assert.equal(review.rules[0].propertyValues.requiresOwner.value, true);
  assert.equal(review.rules[0].propertyValues.executionEnabled.value, false);
});

test('action validation enforces closed value sets and never accepts execution overrides', () => {
  const store = new OntologyStore(model);
  const register = model.actionTypes['register-arbitrage-opportunity'];
  assert.equal(validateAction(store, register, {
    opportunityId: 'opp-2', title: 'Goods gap', kind: 'goods', severity: 'mid', scope: 'community', status: 'proposed',
  }).validation.result, 'VALID');
  assert.equal(validateAction(store, register, {
    opportunityId: 'opp-3', title: 'Bad kind', kind: 'derivative', severity: 'mid', scope: 'community', status: 'proposed',
  }).validation.result, 'INVALID');
  assert.throws(() => validateAction(store, model.actionTypes['create-trade-design-draft'], {
    tradeDesignId: 'design-2', signalId: 'sig-1', marketId: 'BTC-USD@venue-a', venue: 'venue-a', venueId: 'venue-a',
    asset: 'BTC', side: 'buy', execution: 'live', requiresOwner: false, executionEnabled: true,
  }), { errorName: 'ActionParameterNotFound' });
  const draft = validateAction(store, model.actionTypes['create-trade-design-draft'], {
    tradeDesignId: 'design-2', signalId: 'sig-1', marketId: 'BTC-USD@venue-a', venue: 'venue-a', venueId: 'venue-a',
    asset: 'BTC', side: 'research', quantity: 2, limitPrice: 100, maxNotional: 200,
    feeAssumptionBps: 1.5, slippageAssumptionBps: 0.5,
  });
  assert.equal(draft.validation.result, 'VALID');
  const [edit] = planEdits(store, model.actionTypes['create-trade-design-draft'], draft);
  assert.equal(edit.type, 'addObject');
  assert.equal(edit.row.execution, 'none');
  assert.equal(edit.row.requiresOwner, true);
  assert.equal(edit.row.executionEnabled, false);
  assert.equal(edit.row.quantity, 2);
  assert.equal(edit.row.limitPrice, 100);
  assert.equal(edit.row.maxNotional, 200);
  assert.equal(edit.row.feeAssumptionBps, 1.5);
  assert.equal(edit.row.slippageAssumptionBps, 0.5);
  assert.equal(edit.row.state, 'draft');
  assert.equal(typeof edit.row.createdAt, 'string');
  const allocation = validateAction(store, model.actionTypes['allocate-revenue'], {
    allocationId: 'alloc-2', intakeId: 'intake-1', purpose: 'reliefPool', amount: 3, asset: 'USDC', receiptCid: 'cid:intake-1', status: 'recorded',
  });
  assert.equal(allocation.validation.result, 'VALID');
  const [allocationEdit] = planEdits(store, model.actionTypes['allocate-revenue'], allocation);
  assert.equal(allocationEdit.type, 'addObject');
  assert.equal(allocationEdit.row.liveRail, false);
  assert.equal(allocationEdit.row.executionEnabled, false);
  assert.equal(allocationEdit.row.requiresOwner, true);
});

test('arbitrage-trade SQL tables and DatasetTable definitions stay aligned with the ontology schema', () => {
  const dataset = arbitrageDatasetSqlTables();
  assert.equal(dataset.size, Object.keys(ARBITRAGE_TRADE_TABLES).length);
  for (const [name, table] of Object.entries(ARBITRAGE_TRADE_TABLES)) {
    const object = model.objectTypes[name];
    assert.ok(object, name);
    assert.deepEqual(table.columns.map((column) => column.name).sort(), Object.keys(object.properties).sort(), name);
    assert.deepEqual([...dataset.get(name.toLowerCase())!.columnTypes!.keys()].sort(), table.columns.map((column) => column.name).sort(), name);
  }
  assert.equal(datasetSqlTable('PriceObservation', ARBITRAGE_TRADE_TABLES.PriceObservation).tableKind, 'dataset');
});

test('fresh comparable observations can be joined to a signal and its design through Ontology SQL', () => {
  const built = snapshot();
  const snap = verifyOntologySnapshot(built.carBytes, { expectedBasisCid: built.basisCid });
  const result = executeSql(snap, ARBITRAGE_TRADE_EXAMPLE_QUERY, { dialect: 'palantir' });
  assert.deepEqual(result.rows, [
    { observationId: 'obs-1', venue: 'venue-a', asset: 'BTC', spreadBps: 12.5, signalId: 'sig-1', execution: 'none', tradeDesignId: 'design-1', requiresOwner: true },
    { observationId: 'obs-2', venue: 'venue-b', asset: 'BTC', spreadBps: 12.5, signalId: 'sig-1', execution: 'none', tradeDesignId: 'design-1', requiresOwner: true },
  ]);
  const missing = executeSql(snap, `SELECT observationId, bid, ask, mid, last, spot, spreadBps, unknownReason
    FROM PriceObservation WHERE observationId = 'obs-missing'`, { dialect: 'palantir' });
  assert.deepEqual(missing.rows, [{ observationId: 'obs-missing', bid: null, ask: null, mid: null, last: null, spot: null, spreadBps: null, unknownReason: 'source-unavailable' }]);
  const candidates = executeOntologySqlFunction(snap, 'findArbitrageSignalCandidates', { minSpreadBps: 10 });
  assert.deepEqual(candidates.rows.map((row: any) => row.observationId), ['obs-1', 'obs-2']);
  const spread = executeOntologySqlFunction(snap, 'summarizeSpreadDuration', {});
  assert.deepEqual(spread.rows, [{
    venuePair: 'venue-a->venue-b', asset: 'BTC', signalCount: 1, minSpreadBps: 12.5, maxSpreadBps: 12.5, avgSpreadBps: 12.5,
    minDurationSeconds: 3600, maxDurationSeconds: 3600, avgDurationSeconds: 3600, paperPnlLabel: 'estimation', execution: 'none',
  }]);
});

test('paper PnL shows fee and slippage assumptions, and revenue loop check requires net-zero allocation', () => {
  const built = snapshot();
  const snap = verifyOntologySnapshot(built.carBytes, { expectedBasisCid: built.basisCid });
  const pnl = executeOntologySqlFunction(snap, 'forecastPaperPnl', {});
  assert.deepEqual(pnl.rows, [{
    tradeDesignId: 'design-1', signalId: 'sig-1', asset: 'BTC', quantity: 2, limitPrice: 100, maxNotional: 200,
    feeAssumptionBps: 1.5, slippageAssumptionBps: 0.5, spreadBps: 12.5, paperPnlEstimate: 0.21, paperPnlLabel: 'estimation', execution: 'none',
  }]);
  const loop = executeOntologySqlFunction(snap, 'checkRevenueLoop', {});
  assert.deepEqual(loop.rows, [{
    intakeId: 'intake-1', asset: 'USDC', intakeTotal: 10, allocationTotal: 10, netZero: true,
    receiptCid: 'cid:intake-1', liveRail: false, executionEnabled: false,
  }]);
  assert.deepEqual(Object.keys(arbitrageReadOnlyFunctionMetadata()).sort(), [
    'checkRevenueLoop', 'evaluatePhaseBActivation', 'findArbitrageSignalCandidates', 'forecastPaperPnl',
    'listPhaseBGateStatus', 'summarizeSpreadDuration',
  ]);
  const mismatchBuilt = snapshot((facts) => {
    const allocation = facts.find((row) => row.id === 'RevenueAllocation:alloc-2')!;
    allocation.amount = 2.5;
  });
  const mismatchSnap = verifyOntologySnapshot(mismatchBuilt.carBytes, { expectedBasisCid: mismatchBuilt.basisCid });
  assert.deepEqual(executeOntologySqlFunction(mismatchSnap, 'checkRevenueLoop', {}).rows, [{
    intakeId: 'intake-1', asset: 'USDC', intakeTotal: 10, allocationTotal: 9.5, netZero: false,
    receiptCid: 'cid:intake-1', liveRail: false, executionEnabled: false,
  }]);
  const unknownBuilt = snapshot((facts) => {
    const intake = facts.find((row) => row.id === 'DonationIntake:intake-1')!;
    intake.amount = null;
  });
  const unknownSnap = verifyOntologySnapshot(unknownBuilt.carBytes, { expectedBasisCid: unknownBuilt.basisCid });
  assert.deepEqual(executeOntologySqlFunction(unknownSnap, 'checkRevenueLoop', {}).rows, [{
    intakeId: 'intake-1', asset: 'USDC', intakeTotal: null, allocationTotal: 10, netZero: null,
    receiptCid: 'cid:intake-1', liveRail: false, executionEnabled: false,
  }]);
});

test('registered arbitrage-trade model is served by the resident server as VALIDATE_ONLY', async (t) => {
  const [registered] = loadModels(['arbitrage-trade']);
  assert.equal(registered.id, 'arbitrage-trade');
  assert.equal(registered.resident?.actions['create-trade-design-draft'], 'validate-only');
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [registered], token, seed: false, profile: 'resident' });
  t.after(() => server.close());
  const base = new URL(`api/v2/ontologies/${registered.rid}/`, server.url);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const list = await fetch(new URL('objectTypes', base), { headers });
  assert.equal(list.status, 200);
  const types = await list.json() as { data: Array<{ apiName: string }> };
  assert.deepEqual(types.data.map((type) => type.apiName).sort(), Object.keys(model.objectTypes).sort());
  const action = await fetch(new URL('actions/create-trade-design-draft/apply', base), {
    method: 'POST', headers, body: JSON.stringify({ parameters: {}, options: { mode: 'VALIDATE_AND_EXECUTE' } }),
  });
  assert.equal(action.status, 400);
  assert.equal((await action.json() as { errorName: string }).errorName, 'ActionNotPermitted');
  const validated = await fetch(new URL('actions/create-trade-design-draft/apply', base), {
    method: 'POST', headers, body: JSON.stringify({
      parameters: { tradeDesignId: 'design-resident', signalId: 'sig-1', marketId: 'BTC-USD@venue-a', venue: 'venue-a', venueId: 'venue-a', asset: 'BTC', side: 'research' },
      options: { mode: 'VALIDATE_ONLY' },
    }),
  });
  assert.equal(validated.status, 200);
  assert.equal((await validated.json() as { validation: { result: string } }).validation.result, 'VALID');
  assert.equal(server.stores.get('arbitrage-trade')!.count(), 0);
});

// ---------------------------------------------------------------------------
// ADR 0057 (AWAI-4556) Phase B gate design tests. Nothing here enables
// execution: every path stays VALIDATE_ONLY and executionEnabled=false.
// ---------------------------------------------------------------------------

function gateSnap(editFacts?: (facts: Array<Record<string, unknown>>) => void) {
  const built = snapshot(editFacts);
  return verifyOntologySnapshot(built.carBytes, { expectedBasisCid: built.basisCid });
}

function verdictOf(snap: ReturnType<typeof gateSnap>, requestId = 'act-1'): string | null {
  const row = executeOntologySqlFunction(snap, 'evaluatePhaseBActivation', {}).rows.find((r: any) => r.activationRequestId === requestId);
  return row ? row.verdict : null;
}

test('Phase B gate model exposes the five gate objects, links and actions with static guards', () => {
  assert.deepEqual(Object.keys(ARBITRAGE_PHASE_B_GUARDRAILS), [
    'executionEnabled', 'execution', 'complianceFrameworks', 'activationRequiresOwner', 'killSwitchDefault',
    'killSwitchReleaseRequiresOwner', 'capsRequired', 'allowlistRequired', 'unknownEvidenceIsNotReady',
    'readyMeansOwnerDecisionNotPermission', 'actionMode', 'gates', 'gateStatuses', 'verdicts', 'killSwitchStates',
  ]);
  assert.equal(ARBITRAGE_PHASE_B_GUARDRAILS.executionEnabled, false);
  assert.equal(ARBITRAGE_PHASE_B_GUARDRAILS.execution, 'none');
  assert.equal(ARBITRAGE_PHASE_B_GUARDRAILS.activationRequiresOwner, true);
  assert.equal(ARBITRAGE_PHASE_B_GUARDRAILS.killSwitchDefault, 'engaged');
  assert.equal(ARBITRAGE_PHASE_B_GUARDRAILS.killSwitchReleaseRequiresOwner, true);
  assert.equal(ARBITRAGE_PHASE_B_GUARDRAILS.unknownEvidenceIsNotReady, true);
  assert.equal(ARBITRAGE_PHASE_B_GUARDRAILS.readyMeansOwnerDecisionNotPermission, true);
  assert.equal(ARBITRAGE_PHASE_B_GUARDRAILS.actionMode, 'VALIDATE_ONLY');
  assert.deepEqual([...ARBITRAGE_PHASE_B_GATES], ['G0', 'G1', 'G2', 'G3', 'G4', 'G5', 'S3']);
  assert.deepEqual([...ARBITRAGE_PHASE_B_GATE_STATUSES], ['satisfied', 'missing', 'unknown', 'failed']);
  assert.deepEqual([...ARBITRAGE_PHASE_B_VERDICTS], ['not-ready', 'unknown', 'ready-for-owner']);
  assert.deepEqual([...ARBITRAGE_PHASE_B_KILL_SWITCH_STATES], ['engaged', 'released']);
  assert.deepEqual([...ARBITRAGE_PHASE_B_ALLOWLIST_STATUSES], ['active', 'inactive', 'revoked', 'unknown']);
  assert.deepEqual([...ARBITRAGE_PHASE_B_CAP_POLICY_STATUSES], ['draft', 'active', 'revoked', 'unknown']);
  assert.equal(ARBITRAGE_PHASE_B_GATE_SCHEMA, 'awai-arb.phase-b-gate.v1');
  for (const name of ['GateEvaluation', 'CapPolicy', 'AllowlistEntry', 'KillSwitch', 'ActivationRequest']) {
    assert.ok(model.objectTypes[name], name);
  }
  assert.ok(model.objectTypes.ActivationRequest.properties.requiresOwner);
  assert.ok(model.objectTypes.ActivationRequest.properties.executionEnabled);
  assert.ok(model.objectTypes.KillSwitch.properties.state);
  assert.ok(model.objectTypes.CapPolicy.properties.perTradeLimit);
  assert.ok(model.objectTypes.CapPolicy.properties.dailyLimit);
  assert.ok(model.objectTypes.CapPolicy.properties.totalExposureLimit);
  for (const link of ['activation-gate-evaluations', 'activation-cap-policy', 'activation-kill-switch']) {
    assert.ok(model.links.some((entry) => entry.linkTypeId === link), link);
  }
  assert.doesNotThrow(() => assertPhaseBGuardrails());
});

test('Phase B gate evaluation is ready-for-owner only when every prerequisite is satisfied, never permission', () => {
  const snap = gateSnap();
  const row = executeOntologySqlFunction(snap, 'evaluatePhaseBActivation', {}).rows[0];
  assert.equal(row.verdict, 'ready-for-owner');
  assert.equal(row.requiresOwner, true);
  assert.equal(row.execution, 'none');
  assert.equal(row.executionEnabled, false);
  // No verdict is an execution permission.
  assert.ok(ARBITRAGE_PHASE_B_VERDICTS.includes(row.verdict));
  assert.notEqual(row.verdict, 'ready');
});

test('Phase B landed model has no ActivationRequest and stays not-ready with no production evidence', () => {
  const snap = gateSnap((facts) => {
    for (let index = facts.length - 1; index >= 0; index -= 1) {
      if (String(facts[index].id).startsWith('ActivationRequest:')) facts.splice(index, 1);
    }
  });
  assert.deepEqual(executeOntologySqlFunction(snap, 'evaluatePhaseBActivation', {}).rows, []);
  assert.deepEqual(executeOntologySqlFunction(snap, 'listPhaseBGateStatus', {}).rows, []);
  const readiness = JSON.parse(readFileSync(new URL('../docs/evidence/20261220-adr0057-phase-b-readiness.json', import.meta.url), 'utf8'));
  assert.equal(readiness.adr.status, 'Accepted');
  assert.equal(readiness.executionEnabled, false);
  assert.equal(readiness.execution, 'none');
  assert.equal(readiness.requiresOwner, true);
  assert.equal(readiness.killSwitch, 'engaged');
  assert.equal(readiness.evaluation.productionEvidence, false);
  assert.equal(readiness.evaluation.activationRequestsObserved, 0);
  assert.equal(readiness.evaluation.readyForOwner, false);
  assert.equal(readiness.prerequisites.length, 10);
  assert.ok(readiness.prerequisites.every((entry: { status: string }) => entry.status === 'missing'));
  assert.equal(readiness.summary.satisfied, 0);
  assert.equal(readiness.summary.missing, 10);
  const phases = phaseBFacts();
  assert.equal(phases.some((row) => String(row.id).startsWith('ActivationRequest:')), true);
  assert.equal(String(phases[0].id), 'ActivationRequest:act-1', 'readiness assertions must not treat the synthetic fixture as production');
});

test('Phase B gate evaluation fails closed when ADR approval, S3 receipt or legal review is missing or unknown', () => {
  for (const field of ['adrApprovalRef', 'adrApprovalDigest', 's3GateReceiptRef', 's3GateReceiptDigest', 'legalReviewRef', 'legalReviewDigest']) {
    const missing = gateSnap((facts) => {
      const request = facts.find((f) => f.id === 'ActivationRequest:act-1')!;
      request[field] = null;
    });
    assert.equal(verdictOf(missing), 'not-ready', `${field}=null`);
    const blank = gateSnap((facts) => {
      const request = facts.find((f) => f.id === 'ActivationRequest:act-1')!;
      request[field] = '';
    });
    assert.equal(verdictOf(blank), 'not-ready', `${field}=''`);
  }
  const unknown = gateSnap((facts) => {
    const request = facts.find((f) => f.id === 'ActivationRequest:act-1')!;
    request.requiresOwner = null;
  });
  assert.equal(verdictOf(unknown), 'unknown');
});

test('Phase B S3 gate must be satisfied and match the activation receipt digest', () => {
  for (const status of ['missing', 'unknown', 'failed']) {
    const snap = gateSnap((facts) => {
      facts.find((f) => f.id === 'GateEvaluation:gate-s3')!.status = status;
    });
    assert.equal(verdictOf(snap), 'not-ready', `status=${status}`);
  }
  const digestMismatch = gateSnap((facts) => {
    facts.find((f) => f.id === 'GateEvaluation:gate-s3')!.evidenceDigest = 'sha256:other';
  });
  assert.equal(verdictOf(digestMismatch), 'not-ready');
  const noEvaluation = gateSnap((facts) => {
    const index = facts.findIndex((f) => f.id === 'GateEvaluation:gate-s3');
    facts.splice(index, 1);
  });
  assert.equal(verdictOf(noEvaluation), 'not-ready');
});

test('Phase B cap policy denies activation when inactive, revoked, unknown or any limit is null or non-positive', () => {
  for (const status of ['draft', 'revoked', 'unknown']) {
    const snap = gateSnap((facts) => {
      facts.find((f) => f.id === 'CapPolicy:cap-1')!.status = status;
    });
    assert.equal(verdictOf(snap), 'not-ready', `status=${status}`);
  }
  for (const limit of ['perTradeLimit', 'dailyLimit', 'totalExposureLimit']) {
    const nullLimit = gateSnap((facts) => {
      facts.find((f) => f.id === 'CapPolicy:cap-1')![limit] = null;
    });
    assert.equal(verdictOf(nullLimit), 'not-ready', `${limit}=null`);
    const zeroLimit = gateSnap((facts) => {
      facts.find((f) => f.id === 'CapPolicy:cap-1')![limit] = 0;
    });
    assert.equal(verdictOf(zeroLimit), 'not-ready', `${limit}=0`);
    const negativeLimit = gateSnap((facts) => {
      facts.find((f) => f.id === 'CapPolicy:cap-1')![limit] = -1;
    });
    assert.equal(verdictOf(negativeLimit), 'not-ready', `${limit}<0`);
  }
  const missingPolicy = gateSnap((facts) => {
    const index = facts.findIndex((f) => f.id === 'CapPolicy:cap-1');
    facts.splice(index, 1);
  });
  assert.equal(verdictOf(missingPolicy), 'not-ready');
});

test('Phase B allowlist denies activation for unlisted, inactive or unknown venue or asset', () => {
  for (const status of ['inactive', 'revoked', 'unknown']) {
    const venue = gateSnap((facts) => {
      facts.find((f) => f.id === 'AllowlistEntry:al-venue')!.status = status;
    });
    assert.equal(verdictOf(venue), 'not-ready', `venue status=${status}`);
    const asset = gateSnap((facts) => {
      facts.find((f) => f.id === 'AllowlistEntry:al-asset')!.status = status;
    });
    assert.equal(verdictOf(asset), 'not-ready', `asset status=${status}`);
  }
  const unlistedVenue = gateSnap((facts) => {
    facts.find((f) => f.id === 'ActivationRequest:act-1')!.venueId = 'venue-unlisted';
  });
  assert.equal(verdictOf(unlistedVenue), 'not-ready');
  const unlistedAsset = gateSnap((facts) => {
    facts.find((f) => f.id === 'ActivationRequest:act-1')!.asset = 'ETH';
  });
  assert.equal(verdictOf(unlistedAsset), 'not-ready');
  const unknownAsset = gateSnap((facts) => {
    facts.find((f) => f.id === 'ActivationRequest:act-1')!.asset = null;
  });
  assert.equal(verdictOf(unknownAsset), 'not-ready');
});

test('Phase B kill switch engaged or missing blocks activation and unknown stays unknown', () => {
  const engaged = gateSnap((facts) => {
    facts.find((f) => f.id === 'KillSwitch:ks-1')!.state = 'engaged';
  });
  assert.equal(verdictOf(engaged), 'not-ready');
  const unknownState = gateSnap((facts) => {
    facts.find((f) => f.id === 'KillSwitch:ks-1')!.state = null;
  });
  assert.equal(verdictOf(unknownState), 'not-ready');
  const missingSwitch = gateSnap((facts) => {
    const index = facts.findIndex((f) => f.id === 'KillSwitch:ks-1');
    facts.splice(index, 1);
  });
  assert.equal(verdictOf(missingSwitch), 'not-ready');
  const missingRequest = gateSnap((facts) => {
    const index = facts.findIndex((f) => f.id === 'ActivationRequest:act-1');
    facts.splice(index, 1);
  });
  assert.deepEqual(executeOntologySqlFunction(missingRequest, 'evaluatePhaseBActivation', {}).rows, []);
});

test('Phase B static guards cannot be overridden and gate actions stay VALIDATE_ONLY', () => {
  const store = new OntologyStore(model);
  const request = model.actionTypes['request-activation'];
  const params = {
    activationRequestId: 'act-2', requestedBy: 'did:web:owner.invalid',
    adrApprovalRef: 'adr:0057', adrApprovalDigest: 'sha256:adr', s3GateReceiptRef: 'receipt:s3-2',
    s3GateReceiptDigest: 'sha256:s3', legalReviewRef: 'legal:review-2', legalReviewDigest: 'sha256:legal',
    venueId: 'venue-a', asset: 'BTC', capPolicyId: 'cap-1', killSwitchId: 'ks-1', status: 'requested',
  };
  assert.throws(() => validateAction(store, request, { ...params, executionEnabled: true }), { errorName: 'ActionParameterNotFound' });
  assert.throws(() => validateAction(store, request, { ...params, requiresOwner: false }), { errorName: 'ActionParameterNotFound' });
  assert.throws(() => validateAction(store, request, { ...params, execution: 'live' }), { errorName: 'ActionParameterNotFound' });
  const validated = validateAction(store, request, params);
  assert.equal(validated.validation.result, 'VALID');
  const [edit] = planEdits(store, request, validated);
  assert.equal(edit.type, 'addObject');
  assert.equal(edit.row.executionEnabled, false);
  assert.equal(edit.row.execution, 'none');
  assert.equal(edit.row.requiresOwner, true);
  for (const name of ['record-gate-evaluation', 'define-cap-policy', 'register-allowlist-entry', 'record-kill-switch']) {
    for (const guard of ['execution', 'executionEnabled', 'requiresOwner']) {
      assert.equal(model.actionTypes[name].parameters[guard], undefined, `${name}.${guard}`);
    }
  }
  const kill = model.actionTypes['record-kill-switch'];
  assert.throws(() => validateAction(store, kill, {
    killSwitchId: 'ks-2', state: 'engaged', scope: 'global', reason: 'test', changedAt: '2026-12-20T00:00:00Z', changedBy: 'agent', executionEnabled: true,
  }), { errorName: 'ActionParameterNotFound' });
  const killValid = validateAction(store, kill, {
    killSwitchId: 'ks-2', state: 'engaged', scope: 'global', reason: 'test', changedAt: '2026-12-20T00:00:00Z', changedBy: 'agent',
  });
  assert.equal(killValid.validation.result, 'VALID');
  const [killEdit] = planEdits(store, kill, killValid);
  assert.equal(killEdit.row.executionEnabled, false);
  assert.equal(killEdit.row.requiresOwner, true);
  const badKillState = validateAction(store, kill, {
    killSwitchId: 'ks-3', state: 'armed', scope: 'global', reason: 'test', changedAt: '2026-12-20T00:00:00Z', changedBy: 'agent',
  });
  assert.equal(badKillState.validation.result, 'INVALID');
  const gate = model.actionTypes['record-gate-evaluation'];
  const badGate = validateAction(store, gate, {
    gateEvaluationId: 'ge-2', activationRequestId: 'act-1', gate: 'G9', status: 'satisfied',
  });
  assert.equal(badGate.validation.result, 'INVALID');
  const badStatus = validateAction(store, gate, {
    gateEvaluationId: 'ge-3', activationRequestId: 'act-1', gate: 'G1', status: 'ready',
  });
  assert.equal(badStatus.validation.result, 'INVALID');
});

test('Phase B gate actions are served as VALIDATE_ONLY and reject apply on the resident server', async (t) => {
  const [registered] = loadModels(['arbitrage-trade']);
  for (const name of ['record-gate-evaluation', 'define-cap-policy', 'register-allowlist-entry', 'record-kill-switch', 'request-activation']) {
    assert.equal(registered.resident?.actions[name], 'validate-only', name);
  }
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [registered], token, seed: false, profile: 'resident' });
  t.after(() => server.close());
  const base = new URL(`api/v2/ontologies/${registered.rid}/`, server.url);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const action = await fetch(new URL('actions/request-activation/apply', base), {
    method: 'POST', headers, body: JSON.stringify({ parameters: {}, options: { mode: 'VALIDATE_AND_EXECUTE' } }),
  });
  assert.equal(action.status, 400);
  assert.equal((await action.json() as { errorName: string }).errorName, 'ActionNotPermitted');
  const validated = await fetch(new URL('actions/record-gate-evaluation/apply', base), {
    method: 'POST', headers, body: JSON.stringify({
      parameters: { gateEvaluationId: 'ge-resident', activationRequestId: 'act-1', gate: 'G1', status: 'satisfied' },
      options: { mode: 'VALIDATE_ONLY' },
    }),
  });
  assert.equal(validated.status, 200);
  assert.equal((await validated.json() as { validation: { result: string } }).validation.result, 'VALID');
  assert.equal(server.stores.get('arbitrage-trade')!.count(), 0);
});
