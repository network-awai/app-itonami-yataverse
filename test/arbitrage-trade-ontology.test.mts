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
  ARBITRAGE_PRICE_OBSERVATION_SCHEMA,
  ARBITRAGE_TRADE_ACTION_NAMES,
  ARBITRAGE_TRADE_EXAMPLE_QUERY,
  ARBITRAGE_TRADE_LINKS,
  ARBITRAGE_TRADE_TABLES,
  arbitrageDatasetSqlTables,
  arbitrageReadOnlyFunctionMetadata,
  arbitrageReadOnlyFunctions,
  arbitrageTradeModel,
} from '../src/arbitrage-trade-ontology.mts';

const root = fileURLToPath(new URL('..', import.meta.url));
const model = JSON.parse(readFileSync(new URL('../src/osdk/fixtures/arbitrage-trade.model.json', import.meta.url), 'utf8'));
const sourcePath = new URL('../ontology/arbitrage-trade/ontology.mts', import.meta.url);
const sourceSha = createHash('sha256').update(readFileSync(sourcePath)).digest('hex');

const connector = (type: string) => `arbitrage-trade.${type}`;
const fact = (type: string, id: string, values: Record<string, unknown>) => ({
  id: `${type}:${id}`, connectorId: connector(type), ...values,
});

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
    'ArbitrageOpportunity', 'ArbitrageSignal', 'DonationIntake', 'PriceObservation', 'RevenueAllocation', 'TradeDesign',
  ]);
  assert.deepEqual(Object.keys(model.importedObjectTypes ?? {}).sort(), ['Market', 'VenueStatus']);
  assert.equal(model.links.length, 16);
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
    'checkRevenueLoop', 'findArbitrageSignalCandidates', 'forecastPaperPnl', 'summarizeSpreadDuration',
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
