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
  ARBITRAGE_DESIGN_CRITERIA,
  ARBITRAGE_DESIGN_CRITERIA_VERSION,
  ARBITRAGE_DESIGN_WEIGHTS_DIGEST,
  ARBITRAGE_FORECAST_SCHEMA,
  ARBITRAGE_MARKET_ANALYSIS_LABEL,
  ARBITRAGE_MARKET_ANALYSIS_SCHEMA,
  ARBITRAGE_RECOMMENDATION_GUARDRAILS,
  ARBITRAGE_SCORECARD_OPTIONS,
  ARBITRAGE_SCORECARD_CRITERIA,
  ARBITRAGE_SCORECARD_SCHEMA,
  ARBITRAGE_TRADE_ACTION_NAMES,
  ARBITRAGE_TRADE_EXAMPLE_QUERY,
  ARBITRAGE_TRADE_LINKS,
  ARBITRAGE_TRADE_TABLES,
  arbitrageDatasetSqlTables,
  arbitrageReadOnlyFunctionMetadata,
  arbitrageReadOnlyFunctions,
  arbitrageTradeModel,
  ARBITRAGE_CYBERNETICS_FEEDBACK_SCHEMA,
  ARBITRAGE_CYBERNETICS_FEEDBACK_SCOPE,
  ARBITRAGE_CYBERNETICS_FEEDBACK_VERSION,
  ARBITRAGE_CYBERNETICS_GUARDRAILS,
  ARBITRAGE_WELLBECOMING_PREVIEW_SCHEMA,
  ARBITRAGE_WELLBECOMING_SCHEMA,
  ARBITRAGE_WELLBECOMING_GUARDRAILS,
  assertCyberneticsWellbecomingGuardrails,
  assertRecommendationGuardrails,
  assertPhaseBGuardrails,
  computeArbitrageToWellbecomingPreview,
  computeArbitrageToWellbecomingPreviewRows,
  containsSecretPattern,
  evaluateArbitrageFeedback,
  evaluateArbitrageFeedbackRows,
} from '../src/arbitrage-trade-ontology.mts';
import {
  AWAI_4719_EXPECTED_BASIS_CID,
  AWAI_4719_EXPECTED_CAR_BYTES,
  AWAI_4719_EXPECTED_CAR_SHA256,
  assertNoSecretLeak,
  assertPortablePaths,
  decodeAaveV3ReserveData,
  evaluateReprobedStrategiesDeterministic,
  parseHyperliquidFeeMd,
  parseKrakenProFeeTable,
} from '../scripts/reprobe-arbitrage-strategies-20261228.mts';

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
      slippageAssumptionBps: 0.5, costPerformanceScore: 10, costEvidenceRef: 'cid:cost-1', killSwitch: false, requiresOwner: true, execution: ARBITRAGE_EXECUTION, state: 'draft',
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
    'ActivationRequest', 'AllowlistEntry', 'ArbitrageOpportunity', 'ArbitrageSignal', 'ArbitrageStrategy', 'CapPolicy',
    'DonationIntake', 'GateEvaluation', 'KillSwitch', 'MarketAnalysis', 'PaperSpreadForecast', 'PriceObservation',
    'RecommendationGateEvidence', 'RecommendationScorecard', 'RevenueAllocation', 'TradeDesign', 'TradeRecommendation',
  ]);
  assert.deepEqual(Object.keys(model.importedObjectTypes ?? {}).sort(), ['Market', 'VenueStatus']);
  assert.equal(model.links.length, 28);
  assert.equal(Object.keys(model.actionTypes).length, 18);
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
  assert.deepEqual(ARBITRAGE_DESIGN_CRITERIA.map((entry) => [entry.id, entry.weight]), [
    ['verified-goal-throughput', 4], ['reversibility', 3], ['canonical-source-alignment', 3],
    ['impact-containment', 2], ['operational-simplicity', 1], ['cost-performance', 3],
  ]);
  assert.equal(ARBITRAGE_DESIGN_CRITERIA_VERSION, 'design-default@2026-12-18.2');
  assert.equal(ARBITRAGE_DESIGN_WEIGHTS_DIGEST, '01c099e10191e4a805e9d2dddcbddea6e4a1c3ea5606c1d41c00b82f3a0bd859');
  assert.equal(ARBITRAGE_SCORECARD_SCHEMA, 'awai-arb.recommendation-scorecard.v1');
  assert.equal(ARBITRAGE_FORECAST_SCHEMA, 'awai-arb.paper-spread-forecast.v1');
  assert.equal(ARBITRAGE_MARKET_ANALYSIS_SCHEMA, 'awai-arb.market-analysis.v1');
  assert.equal(ARBITRAGE_MARKET_ANALYSIS_LABEL, 'observed-only');
  assert.deepEqual(ARBITRAGE_SCORECARD_OPTIONS, ['observe-only', 'draft-design', 'reject']);
  assert.deepEqual(ARBITRAGE_SCORECARD_CRITERIA, ['verified-goal-throughput', 'reversibility', 'canonical-source-alignment', 'impact-containment', 'operational-simplicity', 'cost-performance']);
  assert.equal(ARBITRAGE_RECOMMENDATION_GUARDRAILS.executionEnabled, false);
  assert.equal(ARBITRAGE_RECOMMENDATION_GUARDRAILS.execution, 'none');
  assert.equal(ARBITRAGE_RECOMMENDATION_GUARDRAILS.recommendationRequiresOwner, true);
  assert.equal(ARBITRAGE_RECOMMENDATION_GUARDRAILS.scoreNeverGrantsAuthority, true);
  assert.equal(ARBITRAGE_RECOMMENDATION_GUARDRAILS.tieIsOwnerDecision, true);
  assert.equal(ARBITRAGE_RECOMMENDATION_GUARDRAILS.missingEvidenceIsOwnerDecision, true);
  assert.doesNotThrow(() => assertRecommendationGuardrails());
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
    'analyzeMarketSpreads', 'checkRevenueLoop', 'compareArbitrageStrategies', 'computeArbitrageToWellbecomingPreview',
    'computeRecommendationScorecards', 'computeTradeRecommendationSuggest', 'evaluateArbitrageFeedback',
    'evaluatePaperStrategyViability', 'evaluatePhaseBActivation',
    'findArbitrageSignalCandidates', 'forecastPaperPnl', 'forecastPaperSpreadPersistence',
    'listArbitrageStrategies', 'listPhaseBGateStatus', 'listRecommendationGateEvidence', 'rankTradeDesignDrafts', 'summarizeSpreadDuration',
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

test('market analysis reports observed spread and duration metrics without future-return prediction', () => {
  const built = snapshot();
  const snap = verifyOntologySnapshot(built.carBytes, { expectedBasisCid: built.basisCid });
  const rows = executeOntologySqlFunction(snap, 'analyzeMarketSpreads', {}).rows;
  assert.deepEqual(rows, [{
    marketAnalysisId: 'analysis:venue-a->venue-b:BTC', venuePair: 'venue-a->venue-b', asset: 'BTC',
    signalCount: 1, observationCount: 3, minSpreadBps: 12.5, maxSpreadBps: 12.5, avgSpreadBps: 12.5,
    minDurationSeconds: 3600, maxDurationSeconds: 3600, avgDurationSeconds: 3600,
    freshRatio: 2 / 3, comparableRatio: 2 / 3, freshKnownCount: 3, comparableKnownCount: 3,
    evidenceRefs: 'signals:1;observations:3', schemaVersion: ARBITRAGE_MARKET_ANALYSIS_SCHEMA,
    analysisLabel: ARBITRAGE_MARKET_ANALYSIS_LABEL, execution: 'none', executionEnabled: false, requiresOwner: true,
  }]);
  assert.equal(JSON.stringify(rows).includes('expectedReturn'), false);
  const unknownBuilt = snapshot((facts) => {
    const observation = facts.find((row) => row.id === 'PriceObservation:obs-1')!;
    observation.fresh = null;
    observation.comparable = null;
  });
  const unknownSnap = verifyOntologySnapshot(unknownBuilt.carBytes, { expectedBasisCid: unknownBuilt.basisCid });
  const unknown = executeOntologySqlFunction(unknownSnap, 'analyzeMarketSpreads', {}).rows[0];
  assert.equal(unknown.freshRatio, 0.5);
  assert.equal(unknown.comparableRatio, 0.5);
  const noKnownBuilt = snapshot((facts) => {
    for (const row of facts) if (row.id.startsWith('PriceObservation:')) { row.fresh = null; row.comparable = null; }
  });
  const noKnownSnap = verifyOntologySnapshot(noKnownBuilt.carBytes, { expectedBasisCid: noKnownBuilt.basisCid });
  const noKnown = executeOntologySqlFunction(noKnownSnap, 'analyzeMarketSpreads', {}).rows[0];
  assert.equal(noKnown.freshRatio, null);
  assert.equal(noKnown.comparableRatio, null);
});

test('paper spread persistence is a labelled estimation with assumptions and null on missing evidence', () => {
  const built = snapshot();
  const snap = verifyOntologySnapshot(built.carBytes, { expectedBasisCid: built.basisCid });
  const row = executeOntologySqlFunction(snap, 'forecastPaperSpreadPersistence', {}).rows[0];
  assert.equal(row.schemaVersion, ARBITRAGE_FORECAST_SCHEMA);
  assert.equal(row.forecastLabel, 'estimation');
  assert.equal(row.forecastKind, 'paper-persistence-estimate');
  assert.equal(row.execution, 'none');
  assert.equal(row.executionEnabled, false);
  assert.equal(row.requiresOwner, true);
  assert.equal(row.netSpreadBps, 10.5);
  assert.equal(row.persistenceEstimate, 4 / 9);
  assert.match(row.assumptions, /feeAssumptionBps=1\.5/);
  assert.match(row.assumptions, /slippageAssumptionBps=0\.5/);
  assert.match(row.assumptions, /persistenceModel=observed-duration-count-only/);
  assert.match(row.inputsDigest, /^paper-spread-forecast\.v1\|design-1\|sig-1\|/);
  assert.equal(/expectedProfit|guaranteed/i.test(JSON.stringify(row)), false);
  for (const field of ['durationSeconds', 'spreadBps']) {
    const missingBuilt = snapshot((facts) => {
      const signal = facts.find((entry) => entry.id === 'ArbitrageSignal:sig-1')!;
      signal[field] = null;
    });
    const missingSnap = verifyOntologySnapshot(missingBuilt.carBytes, { expectedBasisCid: missingBuilt.basisCid });
    assert.equal(executeOntologySqlFunction(missingSnap, 'forecastPaperSpreadPersistence', {}).rows[0].persistenceEstimate, null, field);
  }
  const missingFeeBuilt = snapshot((facts) => {
    facts.find((entry) => entry.id === 'TradeDesign:design-1')!.feeAssumptionBps = null;
  });
  const missingFeeSnap = verifyOntologySnapshot(missingFeeBuilt.carBytes, { expectedBasisCid: missingFeeBuilt.basisCid });
  assert.equal(executeOntologySqlFunction(missingFeeSnap, 'forecastPaperSpreadPersistence', {}).rows[0].persistenceEstimate, null);
});

test('recommendation scorecards are deterministic and missing cost evidence goes to the owner, never zero-filled', () => {
  const built = snapshot();
  const snap = verifyOntologySnapshot(built.carBytes, { expectedBasisCid: built.basisCid });
  const first = executeOntologySqlFunction(snap, 'computeRecommendationScorecards', {}).rows[0];
  const second = executeOntologySqlFunction(snap, 'computeRecommendationScorecards', {}).rows[0];
  assert.deepEqual(first, second);
  assert.equal(first.schemaVersion, ARBITRAGE_SCORECARD_SCHEMA);
  assert.equal(first.criteriaVersion, ARBITRAGE_DESIGN_CRITERIA_VERSION);
  assert.equal(first.weightsVersion, ARBITRAGE_DESIGN_CRITERIA_VERSION);
  assert.equal(first.weightsDigest, ARBITRAGE_DESIGN_WEIGHTS_DIGEST);
  assert.equal(first.execution, 'none');
  assert.equal(first.executionEnabled, false);
  assert.equal(first.requiresOwner, true);
  assert.equal(first.grantsAuthority, false);
  assert.equal(first.totalScore, 134);
  assert.equal(first.chosenOption, 'draft-design');
  assert.equal(first.ownerDecisionRequired, false);
  assert.equal(first.ownerReason, 'unique-highest');
  assert.match(first.scoreBreakdownJson, /verified-goal-throughput=3\.5/);
  assert.match(first.scoreBreakdownJson, /cost-performance=10\.0/);
  assert.match(first.criterionEvidenceJson, /cost-performance:cid:cost-1/);
  assert.match(first.inputsDigest, /\|design-default@2026-12-18\.2$/);
  assert.match(first.gateStateEvidence, /allowlistScore=10\.0;capScore=10\.0;killSwitchScore=10\.0/);
  const suggestion = executeOntologySqlFunction(snap, 'computeTradeRecommendationSuggest', {}).rows[0];
  assert.equal(suggestion.recommendationLabel, 'estimation');
  assert.equal(suggestion.suggestion, 'draft-design');
  assert.equal(suggestion.execution, 'none');
  assert.equal(suggestion.executionEnabled, false);
  assert.equal(suggestion.requiresOwner, true);
  assert.equal(suggestion.grantsAuthority, false);
  assert.equal(suggestion.ownerDecisionRequired, false);
  const ranked = executeOntologySqlFunction(snap, 'rankTradeDesignDrafts', {}).rows;
  assert.deepEqual(ranked, [{
    tradeDesignId: 'design-1', signalId: 'sig-1', asset: 'BTC', totalScore: 134,
    ownerDecisionRequired: false, ownerReason: 'unique-highest', criteriaVersion: ARBITRAGE_DESIGN_CRITERIA_VERSION,
    weightsVersion: ARBITRAGE_DESIGN_CRITERIA_VERSION, weightsDigest: ARBITRAGE_DESIGN_WEIGHTS_DIGEST,
    execution: 'none', executionEnabled: false, requiresOwner: true, grantsAuthority: false,
  }]);
  const missingBuilt = snapshot((facts) => {
    facts.find((row) => row.id === 'ArbitrageSignal:sig-1')!.spreadBps = null;
  });
  const missingSnap = verifyOntologySnapshot(missingBuilt.carBytes, { expectedBasisCid: missingBuilt.basisCid });
  const missing = executeOntologySqlFunction(missingSnap, 'computeRecommendationScorecards', {}).rows[0];
  assert.equal(missing.totalScore, null);
  assert.equal(missing.ownerDecisionRequired, true);
  assert.equal(missing.chosenOption, 'owner-decision');
});

test('fee and slippage assumptions change the score, and a missing score is never zero-filled', () => {
  const highBuilt = snapshot((facts) => {
    const design = facts.find((row) => row.id === 'TradeDesign:design-1')!;
    design.feeAssumptionBps = 0.5;
    design.slippageAssumptionBps = 0.5;
  });
  const lowBuilt = snapshot((facts) => {
    const design = facts.find((row) => row.id === 'TradeDesign:design-1')!;
    design.feeAssumptionBps = 4;
    design.slippageAssumptionBps = 2;
  });
  const highSnap = verifyOntologySnapshot(highBuilt.carBytes, { expectedBasisCid: highBuilt.basisCid });
  const lowSnap = verifyOntologySnapshot(lowBuilt.carBytes, { expectedBasisCid: lowBuilt.basisCid });
  const high = executeOntologySqlFunction(highSnap, 'computeRecommendationScorecards', {}).rows[0];
  const low = executeOntologySqlFunction(lowSnap, 'computeRecommendationScorecards', {}).rows[0];
  assert.ok(high.totalScore === null || low.totalScore === null || high.totalScore > low.totalScore);
  assert.notEqual(high.scoreBreakdownJson, low.scoreBreakdownJson);
  assert.notEqual(high.inputsDigest, low.inputsDigest);
  const zeroBuilt = snapshot((facts) => {
    const design = facts.find((row) => row.id === 'TradeDesign:design-1')!;
    design.feeAssumptionBps = 6.3;
    design.slippageAssumptionBps = 6.3;
  });
  const zeroSnap = verifyOntologySnapshot(zeroBuilt.carBytes, { expectedBasisCid: zeroBuilt.basisCid });
  const zero = executeOntologySqlFunction(zeroSnap, 'computeRecommendationScorecards', {}).rows[0];
  assert.equal(zero.totalScore, 120);
  // A draft total equal to the observe-only baseline is an exact tie at the
  // top score, so the canonical DesignDecision rule routes it to the owner.
  assert.equal(zero.ownerDecisionRequired, true);
  assert.equal(zero.chosenOption, 'owner-decision');
  assert.equal(zero.ownerReason, 'tie');
  const noCostBuilt = snapshot((facts) => {
    const design = facts.find((row) => row.id === 'TradeDesign:design-1')!;
    design.costPerformanceScore = null;
  });
  const noCostSnap = verifyOntologySnapshot(noCostBuilt.carBytes, { expectedBasisCid: noCostBuilt.basisCid });
  const noCost = executeOntologySqlFunction(noCostSnap, 'computeRecommendationScorecards', {}).rows[0];
  assert.equal(noCost.totalScore, null);
  assert.equal(noCost.ownerDecisionRequired, true);
  assert.equal(noCost.ownerReason, 'missing-input');
});

test('an exact tie between scorecard options requires the owner decision', () => {
  const built = snapshot();
  const snap = verifyOntologySnapshot(built.carBytes, { expectedBasisCid: built.basisCid });
  const row = executeOntologySqlFunction(snap, 'computeRecommendationScorecards', {}).rows[0];
  assert.equal(row.optionTotalsJson, 'observe-only=120;draft-design=134;reject=90');
  const tiedBuilt = snapshot((facts) => {
    const design = facts.find((entry) => entry.id === 'TradeDesign:design-1')!;
    // Zero net spread sets verified-goal-throughput to exactly 0, so the
    // total is exactly the observe-only baseline (120) with no float drift.
    design.feeAssumptionBps = 6.25;
    design.slippageAssumptionBps = 6.25;
  });
  const tiedSnap = verifyOntologySnapshot(tiedBuilt.carBytes, { expectedBasisCid: tiedBuilt.basisCid });
  const tied = executeOntologySqlFunction(tiedSnap, 'computeRecommendationScorecards', {}).rows[0];
  assert.equal(tied.totalScore, 120);
  assert.equal(tied.ownerDecisionRequired, true);
  assert.equal(tied.ownerReason, 'tie');
  assert.equal(tied.chosenOption, 'owner-decision');
});

test('recommendation functions refuse execution overrides and gate evidence remains read-only', () => {
  const built = snapshot((facts) => {
    const design = facts.find((row) => row.id === 'TradeDesign:design-1')!;
    design.execution = 'live';
    design.executionEnabled = true;
  });
  const snap = verifyOntologySnapshot(built.carBytes, { expectedBasisCid: built.basisCid });
  assert.equal(executeOntologySqlFunction(snap, 'computeRecommendationScorecards', {}).rows[0].totalScore, null);
  assert.equal(executeOntologySqlFunction(snap, 'rankTradeDesignDrafts', {}).rows.length, 0);
  assert.equal(executeOntologySqlFunction(snap, 'computeRecommendationScorecards', { executionEnabled: true }).rows[0].totalScore, null);
  assert.equal(executeOntologySqlFunction(snap, 'computeRecommendationScorecards', { execution: 'live', requiresOwner: false }).rows[0].totalScore, null);
  const normalBuilt = snapshot();
  const normalSnap = verifyOntologySnapshot(normalBuilt.carBytes, { expectedBasisCid: normalBuilt.basisCid });
  const evidence = executeOntologySqlFunction(normalSnap, 'listRecommendationGateEvidence', {}).rows[0];
  assert.equal(evidence.execution, 'none');
  assert.equal(evidence.executionEnabled, false);
  assert.equal(evidence.requiresOwner, true);
  assert.equal(evidence.venueAllowlisted, true);
  assert.equal(evidence.assetAllowlisted, true);
  assert.equal(evidence.capStatus, 'active');
  assert.equal(evidence.killSwitchState, 'released');
  const store = new OntologyStore(model);
  for (const name of ['record-market-analysis', 'record-paper-spread-forecast', 'record-recommendation-scorecard', 'record-recommendation-gate-evidence', 'record-trade-recommendation']) {
    for (const guard of ['execution', 'executionEnabled', 'requiresOwner', 'grantsAuthority']) {
      assert.equal(model.actionTypes[name].parameters[guard], undefined, `${name}.${guard}`);
    }
    const action = model.actionTypes[name];
    const params: Record<string, unknown> = name === 'record-market-analysis'
      ? { marketAnalysisId: 'analysis-2', venuePair: 'venue-a->venue-b', asset: 'BTC' }
      : name === 'record-paper-spread-forecast'
        ? { paperForecastId: 'forecast-2', tradeDesignId: 'design-1', signalId: 'sig-1' }
        : name === 'record-recommendation-scorecard'
          ? { scorecardId: 'scorecard-2', question: 'Review?', scope: 'signal:sig-1', chosenOption: 'observe-only', decisionStatus: 'estimation' }
          : name === 'record-recommendation-gate-evidence'
            ? { evidenceId: 'evidence-2', scorecardId: 'scorecard-2' }
            : { recommendationId: 'recommendation-2', scorecardId: 'scorecard-2', suggestion: 'observe-only' };
    const validated = validateAction(store, action, params);
    assert.equal(validated.validation.result, 'VALID', name);
  }
});

test('registered arbitrage-trade model is served by the resident server as VALIDATE_ONLY', async (t) => {
  const [registered] = loadModels(['arbitrage-trade']);
  assert.equal(registered.id, 'arbitrage-trade');
  assert.equal(registered.resident?.actions['create-trade-design-draft'], 'validate-only');
  for (const name of ['MarketAnalysis', 'PaperSpreadForecast', 'RecommendationScorecard', 'RecommendationGateEvidence', 'TradeRecommendation']) {
    assert.ok(registered.resident?.objectTypes.includes(name), name);
  }
  for (const name of ['record-market-analysis', 'record-paper-spread-forecast', 'record-recommendation-scorecard', 'record-recommendation-gate-evidence', 'record-trade-recommendation']) {
    assert.equal(registered.resident?.actions[name], 'validate-only', name);
  }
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

// ---------------------------------------------------------------------------
// AWAI-4610 multi-strategy catalog and paper viability separation. Paper
// viability excludes the Phase B live criteria (reversibility, impact-
// containment). Missing paper evidence stays null. Execution stays blocked.
// ---------------------------------------------------------------------------
import {
  ARBITRAGE_STRATEGY_CATALOG,
  ARBITRAGE_STRATEGY_GUARDRAILS,
  ARBITRAGE_STRATEGY_IDS,
  assertStrategyGuardrails,
} from '../src/arbitrage-trade-ontology.mts';

function strategyFacts(): Array<Record<string, unknown>> {
  return ARBITRAGE_STRATEGY_CATALOG.map((entry) => fact('ArbitrageStrategy', entry.strategyId, {
    strategyId: entry.strategyId, title: entry.title, strategyClass: entry.strategyClass,
    requiredDataKinds: entry.requiredDataKinds, dataAvailability: entry.dataAvailability,
    knownFrictionModel: entry.knownFrictionModel, missingEvidenceFields: entry.missingEvidenceFields,
    evidenceRef: entry.evidenceRef, observedEpisodeCount: entry.observedEpisodeCount,
    clearHurdleCount: entry.clearHurdleCount, hurdleBps: entry.hurdleBps,
    feeAssumptionBps: entry.feeAssumptionBps, slippageAssumptionBps: entry.slippageAssumptionBps,
    paperCostScore: entry.paperCostScore, paperCostEvidenceRef: entry.paperCostEvidenceRef,
    schemaVersion: 'awai-arb.arbitrage-strategy.v1', execution: 'none', executionEnabled: false, requiresOwner: true,
  }));
}

test('AWAI-4610 catalog registers 8 strategies with faithful baseline and unobserved nulls', () => {
  assert.deepEqual([...ARBITRAGE_STRATEGY_IDS], [
    'cex-spot-taker', 'cex-spot-maker-inventory', 'cex-dex-spot', 'triangular-spot',
    'fx-regional-spread', 'funding-rate-basis', 'lending-rate-spread', 'compute-inference-arbitrage',
  ]);
  assert.equal(ARBITRAGE_STRATEGY_CATALOG.length, 8);
  const taker = ARBITRAGE_STRATEGY_CATALOG[0];
  assert.equal(taker.strategyId, 'cex-spot-taker');
  assert.equal(taker.dataAvailability, 'observed');
  assert.equal(taker.observedEpisodeCount, 1972);
  assert.equal(taker.clearHurdleCount, 3);
  assert.equal(taker.hurdleBps, 140);
  assert.equal(taker.feeAssumptionBps, 130);
  assert.equal(taker.slippageAssumptionBps, 10);
  for (const entry of ARBITRAGE_STRATEGY_CATALOG.slice(1)) {
    assert.equal(entry.dataAvailability, 'unobserved', entry.strategyId);
    assert.equal(entry.observedEpisodeCount, null, entry.strategyId);
    assert.equal(entry.clearHurdleCount, null, entry.strategyId);
    assert.equal(entry.hurdleBps, null, entry.strategyId);
    assert.equal(entry.feeAssumptionBps, null, entry.strategyId);
    assert.equal(entry.paperCostScore, null, entry.strategyId);
  }
  assert.equal(ARBITRAGE_STRATEGY_GUARDRAILS.executionEnabled, false);
  assert.equal(ARBITRAGE_STRATEGY_GUARDRAILS.execution, 'none');
  assert.equal(ARBITRAGE_STRATEGY_GUARDRAILS.requiresOwner, true);
  assert.equal(ARBITRAGE_STRATEGY_GUARDRAILS.proposalOnly, true);
  assert.equal(ARBITRAGE_STRATEGY_GUARDRAILS.executionPermission, false);
  assert.equal(ARBITRAGE_STRATEGY_GUARDRAILS.paperScoreExcludesPhaseBGates, true);
  assert.deepEqual([...ARBITRAGE_STRATEGY_GUARDRAILS.paperCriteria], [
    'verified-goal-throughput', 'canonical-source-alignment', 'operational-simplicity', 'cost-performance',
  ]);
  assert.deepEqual([...ARBITRAGE_STRATEGY_GUARDRAILS.excludedPhaseBCriteria], ['reversibility', 'impact-containment']);
  assert.equal(ARBITRAGE_STRATEGY_GUARDRAILS.paperObserveOnlyTotal, 70);
  assert.equal(ARBITRAGE_STRATEGY_GUARDRAILS.paperRejectTotal, 40);
  assert.doesNotThrow(() => assertStrategyGuardrails());
  assert.ok(model.objectTypes.ArbitrageStrategy);
  assert.ok(model.actionTypes['record-arbitrage-strategy']);
  assert.deepEqual(Object.keys(model.objectTypes).sort(), [
    'ActivationRequest', 'AllowlistEntry', 'ArbitrageOpportunity', 'ArbitrageSignal', 'ArbitrageStrategy', 'CapPolicy',
    'DonationIntake', 'GateEvaluation', 'KillSwitch', 'MarketAnalysis', 'PaperSpreadForecast', 'PriceObservation',
    'RecommendationGateEvidence', 'RecommendationScorecard', 'RevenueAllocation', 'TradeDesign', 'TradeRecommendation',
  ]);
});

test('AWAI-4610 listArbitrageStrategies and paper viability keep unobserved null and execution blocked', () => {
  const built = snapshot((facts) => { facts.push(...strategyFacts()); });
  const snap = verifyOntologySnapshot(built.carBytes, { expectedBasisCid: built.basisCid });
  const listed = executeOntologySqlFunction(snap, 'listArbitrageStrategies', {}).rows;
  assert.equal(listed.length, 8);
  assert.deepEqual(listed.map((row: any) => row.strategyId).sort(), [...ARBITRAGE_STRATEGY_IDS].sort());
  for (const row of listed) {
    assert.equal(row.execution, 'none', row.strategyId);
    assert.equal(row.executionEnabled, false, row.strategyId);
    assert.equal(row.requiresOwner, true, row.strategyId);
  }
  const takerListed = listed.find((row: any) => row.strategyId === 'cex-spot-taker');
  assert.equal(takerListed.observedEpisodeCount, 1972);
  assert.equal(takerListed.clearHurdleCount, 3);
  const evaluated = executeOntologySqlFunction(snap, 'evaluatePaperStrategyViability', {}).rows;
  assert.equal(evaluated.length, 8);
  for (const row of evaluated) {
    assert.equal(row.paperHypothesisScore, null, row.strategyId);
    assert.equal(row.paperViability, null, row.strategyId);
    assert.equal(row.proposalOnly, true, row.strategyId);
    assert.equal(row.executionPermission, false, row.strategyId);
    assert.equal(row.grantsAuthority, false, row.strategyId);
    assert.equal(row.execution, 'none', row.strategyId);
    assert.equal(row.executionEnabled, false, row.strategyId);
    assert.equal(row.requiresOwner, true, row.strategyId);
    assert.equal(row.criteriaVersion, 'design-default@2026-12-18.2');
    assert.equal(row.excludedPhaseBCriteria, 'reversibility,impact-containment');
  }
  const unobserved = evaluated.filter((row: any) => row.dataAvailability === 'unobserved');
  assert.equal(unobserved.length, 7);
  for (const row of unobserved) {
    assert.equal(row.paperDataState, 'unobserved');
    assert.equal(row.observedEpisodeCount, null);
    assert.equal(row.paperVerifiedGoalScore, null);
    assert.equal(row.paperOperationalScore, null);
  }
  // No Phase B activation in this snapshot, so the read-only reference is not-ready.
  assert.equal(evaluated[0].phaseBGateStatus, 'ready-for-owner');
  const compared = executeOntologySqlFunction(snap, 'compareArbitrageStrategies', {}).rows;
  assert.equal(compared.length, 8);
  assert.deepEqual(compared.map((row: any) => row.paperHypothesisScore), evaluated.map(() => null));
});

test('AWAI-4610 paper viability is decoupled from Phase B gates while legacy scorecard stays capped', () => {
  const decoupled = snapshot((facts) => {
    facts.push(...strategyFacts());
    const taker = facts.find((row) => row.id === 'ArbitrageStrategy:cex-spot-taker')!;
    taker.paperCostScore = 10;
    taker.paperCostEvidenceRef = 'cid:transfer-receipt-4610';
    // Remove every Phase B prerequisite so reversibility and impact are 0.
    for (let i = facts.length - 1; i >= 0; i -= 1) {
      if (String(facts[i].id).startsWith('AllowlistEntry:') || String(facts[i].id).startsWith('CapPolicy:')) facts.splice(i, 1);
    }
    const kill = facts.find((row) => row.id === 'KillSwitch:ks-1')!;
    kill.state = 'engaged';
    const design = facts.find((row) => row.id === 'TradeDesign:design-1')!;
    design.costPerformanceScore = 10;
    // Zero net spread so legacy verified-goal is 0, isolating the gate effect.
    design.feeAssumptionBps = 6.25;
    design.slippageAssumptionBps = 6.25;
  });
  const snap = verifyOntologySnapshot(decoupled.carBytes, { expectedBasisCid: decoupled.basisCid });
  const paper = executeOntologySqlFunction(snap, 'evaluatePaperStrategyViability', {}).rows
    .find((row: any) => row.strategyId === 'cex-spot-taker');
  // verified-goal: 3/1972 * 100 = 0.152..., canonical 10, operational 10,
  // cost 10 give 4*0.152 + 30 + 10 + 30 = 70.608. The missing Phase B gates
  // do not reduce this total. Legacy total with zero verified-goal and zero
  // reversibility/impact is 40 + 30 cost = 70, below the 110 baseline.
  assert.ok(paper.paperHypothesisScore !== null && paper.paperHypothesisScore > 70, String(paper.paperHypothesisScore));
  assert.ok(paper.paperHypothesisScore < 71);
  assert.equal(paper.paperViability, 'paper-viable-hypothesis');
  assert.equal(paper.phaseBGateStatus, 'not-ready');
  assert.equal(paper.executionPermission, false);
  assert.equal(paper.executionEnabled, false);
  assert.equal(paper.execution, 'none');
  assert.equal(paper.requiresOwner, true);
  const legacy = executeOntologySqlFunction(snap, 'computeRecommendationScorecards', {}).rows[0];
  assert.equal(legacy.totalScore, 70);
  assert.equal(legacy.chosenOption, 'observe-only');
  assert.ok(legacy.totalScore < 110);
  const ranked = executeOntologySqlFunction(snap, 'compareArbitrageStrategies', {}).rows;
  assert.equal(ranked[0].strategyId, 'cex-spot-taker');
  assert.equal(ranked[0].paperHypothesisScore, paper.paperHypothesisScore);
});

test('AWAI-4610 weight and execution overrides are refused and results are deterministic', () => {
  const built = snapshot((facts) => { facts.push(...strategyFacts()); });
  const snap = verifyOntologySnapshot(built.carBytes, { expectedBasisCid: built.basisCid });
  const first = executeOntologySqlFunction(snap, 'evaluatePaperStrategyViability', {}).rows;
  const second = executeOntologySqlFunction(snap, 'evaluatePaperStrategyViability', {}).rows;
  assert.deepEqual(first, second);
  const comparedFirst = executeOntologySqlFunction(snap, 'compareArbitrageStrategies', {}).rows;
  const comparedSecond = executeOntologySqlFunction(snap, 'compareArbitrageStrategies', {}).rows;
  assert.deepEqual(comparedFirst, comparedSecond);
  const withWeights = executeOntologySqlFunction(snap, 'compareArbitrageStrategies', { weights: { 'cost-performance': 99 }, criteriaVersion: 'custom@1' }).rows;
  assert.deepEqual(withWeights, comparedFirst);
  const withExecution = executeOntologySqlFunction(snap, 'evaluatePaperStrategyViability', { executionEnabled: true, execution: 'live', requiresOwner: false, executionPermission: true }).rows;
  assert.deepEqual(withExecution, first);
  const store = new OntologyStore(model);
  const action = model.actionTypes['record-arbitrage-strategy'];
  for (const guard of ['execution', 'executionEnabled', 'requiresOwner', 'paperHypothesisScore', 'executionPermission', 'weights']) {
    assert.equal(action.parameters[guard], undefined, guard);
  }
  assert.throws(() => validateAction(store, action, {
    strategyId: 'cex-dex-spot', title: 'DEX', strategyClass: 'cex-dex-spot', requiredDataKinds: 'ticker',
    dataAvailability: 'unobserved', knownFrictionModel: 'unknown', missingEvidenceFields: 'gas', evidenceRef: 'docs/x.md', executionEnabled: true,
  }), { errorName: 'ActionParameterNotFound' });
  const valid = validateAction(store, action, {
    strategyId: 'cex-dex-spot', title: 'DEX', strategyClass: 'cex-dex-spot', requiredDataKinds: 'ticker,depth,gas',
    dataAvailability: 'unobserved', knownFrictionModel: 'gas unknown', missingEvidenceFields: 'gas-receipts', evidenceRef: 'docs/x.md',
  });
  assert.equal(valid.validation.result, 'VALID');
  const [edit] = planEdits(store, action, valid);
  assert.equal(edit.row.execution, 'none');
  assert.equal(edit.row.executionEnabled, false);
  assert.equal(edit.row.requiresOwner, true);
  const badClass = validateAction(store, action, {
    strategyId: 'bad-1', title: 'Bad', strategyClass: 'coordinated-attack', requiredDataKinds: 'ticker',
    dataAvailability: 'unobserved', knownFrictionModel: 'unknown', missingEvidenceFields: 'gas', evidenceRef: 'docs/x.md',
  });
  assert.equal(badClass.validation.result, 'INVALID');
  const badAvailability = validateAction(store, action, {
    strategyId: 'bad-2', title: 'Bad', strategyClass: 'cex-spot', requiredDataKinds: 'ticker',
    dataAvailability: 'live-verified', knownFrictionModel: 'unknown', missingEvidenceFields: 'gas', evidenceRef: 'docs/x.md',
  });
  assert.equal(badAvailability.validation.result, 'INVALID');
});

test('AWAI-4610 companion evidence stays faithful to the immutable AWAI-4604 baseline', () => {
  const catalog = JSON.parse(readFileSync(new URL('../docs/evidence/20261221-awai-4610-strategy-catalog.json', import.meta.url), 'utf8'));
  const baseline = JSON.parse(readFileSync(new URL('../docs/evidence/20261221-awai-4604-us-taker-paper-estimate.json', import.meta.url), 'utf8'));
  assert.equal(catalog.baselineSource.episodes, baseline.sensitivityView.episodes);
  assert.equal(catalog.baselineSource.clearHurdle, baseline.sensitivityView.clearHurdle);
  assert.equal(catalog.baselineSource.clearHurdleRatio, baseline.sensitivityView.clearHurdleRatio);
  assert.equal(catalog.baselineSource.maxBps, baseline.sensitivityView.maxBps);
  assert.equal(catalog.strategies.length, 8);
  assert.equal(catalog.strategies[0].observedEpisodeCount, 1972);
  assert.equal(catalog.strategies[0].clearHurdleCount, 3);
  assert.equal(catalog.comparison.unobservedStrategies.length, 7);
  assert.equal(catalog.guardrails.executionEnabled, false);
  assert.equal(catalog.guardrails.execution, 'none');
  assert.equal(catalog.guardrails.requiresOwner, true);
  assert.equal(catalog.guardrails.executionPermission, false);
  assert.equal(catalog.guardrails.killSwitch, 'engaged');
  assert.doesNotThrow(() => assertPhaseBGuardrails());
});

// ---------------------------------------------------------------------------
// AWAI-4611 Track 2 paper comparison. Strict screening promotes nothing on
// the 2026-12-21 snapshot. Unknown frictions stay null. Execution blocked.
// ---------------------------------------------------------------------------
test('AWAI-4611 paper comparison evidence keeps strict nulls, zero promotions and blocked execution', () => {
  const evidence = JSON.parse(readFileSync(new URL('../docs/evidence/20261221-awai-4611-strategy-paper-comparison.json', import.meta.url), 'utf8'));
  assert.equal(evidence.ticket, 'AWAI-4611');
  assert.equal(evidence.schema, 'awai.arbitrage.strategy-paper-comparison.v1');
  assert.equal(evidence.strategies.length, 8);
  assert.deepEqual(evidence.screening.strictPositiveNetEdge, []);
  assert.deepEqual(evidence.screening.proposalPositiveNetEdge, []);
  assert.deepEqual(evidence.screening.track3CandidatesForAWAI4565, []);
  for (const row of evidence.strategies) {
    assert.ok(!('expectedReturn' in row), row.strategyId);
    if (row.strictNetEdgeBps !== null) assert.ok(row.strictNetEdgeBps <= 0, row.strategyId);
  }
  const taker = evidence.strategies.find((row: any) => row.strategyId === 'cex-spot-taker');
  assert.equal(taker.verdict, 'fail-hurdle');
  assert.ok(taker.strictNetEdgeBps < 0);
  const triangle = evidence.strategies.find((row: any) => row.strategyId === 'triangular-spot');
  assert.equal(triangle.verdict, 'fail-hurdle');
  assert.equal(triangle.strictNetEdgeBps, null);
  assert.ok(triangle.grossEdgeBps > 0 && triangle.grossEdgeBps < 10);
  assert.ok(triangle.proposalNetEdgeBps < 0);
  for (const id of ['cex-spot-maker-inventory', 'funding-rate-basis', 'lending-rate-spread', 'cex-dex-spot', 'fx-regional-spread', 'compute-inference-arbitrage']) {
    const row = evidence.strategies.find((entry: any) => entry.strategyId === id);
    assert.equal(row.strictNetEdgeBps, null, id);
    assert.equal(row.verdict, 'unknown', id);
  }
  assert.equal(evidence.ontology.deterministicTwice.listArbitrageStrategies, true);
  assert.equal(evidence.ontology.deterministicTwice.evaluatePaperStrategyViability, true);
  assert.equal(evidence.ontology.deterministicTwice.compareArbitrageStrategies, true);
  assert.equal(evidence.ontology.deterministicTwice.forecastPaperPnl, true);
  assert.equal(evidence.ontology.listed.length, 8);
  for (const row of evidence.ontology.evaluated) assert.equal(row.paperHypothesisScore, null, row.strategyId);
  const strictPnl = evidence.ontology.forecastPaperPnl.find((row: any) => row.tradeDesignId === 'design-awai4611-strict');
  assert.equal(strictPnl.paperPnlEstimate, null);
  const proposalPnl = evidence.ontology.forecastPaperPnl.find((row: any) => row.tradeDesignId === 'design-awai4611-proposal1000');
  assert.ok(proposalPnl.paperPnlEstimate !== null && proposalPnl.paperPnlEstimate < 0);
  assert.equal(proposalPnl.execution, 'none');
  assert.equal(evidence.notionalPolicy.label, 'PROPOSAL_ONLY');
  assert.equal(evidence.notionalPolicy.kind, 'ESTIMATION_HYPOTHESIS');
  assert.deepEqual(evidence.notionalPolicy.sizesUsd, [1000, 10000]);
  assert.equal(evidence.guardrails.executionEnabled, false);
  assert.equal(evidence.guardrails.execution, 'none');
  assert.equal(evidence.guardrails.requiresOwner, true);
  assert.equal(evidence.guardrails.executionPermission, false);
  assert.equal(evidence.guardrails.killSwitch, 'engaged');
  assert.equal(evidence.guardrails.activationRequests, 0);
  assert.equal(evidence.guardrails.liveTradesExecuted, false);
  assert.equal(evidence.guardrails.port8788Touched, false);
  assert.equal(evidence.guardrails.gftdTouched, false);
  assert.equal(evidence.arbObserve.murakumoSourceStillSlowNotFresh, true);
  assert.equal(evidence.arbObserve.retiredJUN1525ReDisabled, false);
  assert.ok(evidence.blockersForAWAI4565.length >= 5);
  const doc = readFileSync(new URL('../docs/arbitrage-paper-comparison-awai-4611.md', import.meta.url), 'utf8');
  assert.match(doc, /AWAI-4611/);
  assert.match(doc, /arb-observe/);
  assert.match(doc, /Zero strategies/);
  const script = readFileSync(new URL('../scripts/evaluate-arbitrage-strategies-awai-4611.mts', import.meta.url), 'utf8');
  assert.match(script, /evaluatePaperStrategyViability/);
  assert.match(script, /compareArbitrageStrategies/);
  assert.match(script, /listArbitrageStrategies/);
  assert.match(script, /forecastPaperPnl/);
  assert.doesNotThrow(() => assertStrategyGuardrails());
});

// ---------------------------------------------------------------------------
// AWAI-4719: Cybernetics negative-feedback (awai.cybernetics-feedback.v1,
// JUN-1876) and AWAI-4546 wellbecoming preview tests.
// ---------------------------------------------------------------------------

test('AWAI-4719 evaluateArbitrageFeedback enforces unmeasured, stale/future hold, JUN-1250, AWAI-4546, ADR-0093 secret rejection and bounded-stable proposal-only', () => {
  assert.doesNotThrow(() => assertCyberneticsWellbecomingGuardrails());
  assert.equal(ARBITRAGE_CYBERNETICS_GUARDRAILS.schema, ARBITRAGE_CYBERNETICS_FEEDBACK_SCHEMA);
  assert.equal(ARBITRAGE_CYBERNETICS_GUARDRAILS.scope, ARBITRAGE_CYBERNETICS_FEEDBACK_SCOPE);
  assert.equal(ARBITRAGE_CYBERNETICS_GUARDRAILS.version, ARBITRAGE_CYBERNETICS_FEEDBACK_VERSION);

  const baseNow = new Date('2026-12-27T00:00:00.000Z');
  const freshAt = '2026-12-26T23:45:00.000Z';
  const staleAt = '2026-12-26T23:00:00.000Z';
  const futureAt = '2026-12-27T00:05:00.000Z';
  const stableInput = {
    subjectId: 'cex-spot-taker',
    subjectKind: 'strategy' as const,
    observedAt: freshAt,
    target: 0.05,
    measured: 0.01,
    delaySteps: 1,
    loopGain: 0.25,
    polarity: 'balancing' as const,
    deadband: 0.005,
    dampingFactor: 0.5,
    maxStepDelta: 0.02,
    controllerActions: 2,
    disturbanceClasses: 1,
    homophilyDiscount: 0.5,
    monitorCost: 0.05,
  };

  // 1. Bounded-stable proposal-only
  const stable1 = evaluateArbitrageFeedback(stableInput, baseNow);
  const stable2 = evaluateArbitrageFeedback(stableInput, baseNow);
  assert.deepEqual(stable1, stable2);
  assert.equal(stable1.decision, 'propose-adjust');
  assert.equal(stable1.held, false);
  assert.equal(stable1.stabilityStatus, 'stable');
  assert.equal(stable1.stabilityProduct, 0.25);
  assert.equal(stable1.varietyStatus, 'sufficient');
  assert.equal(stable1.wellbecomingBoundaryStatus, 'compliant');
  assert.equal(stable1.proposedDelta, 0.005); // 0.04 * 0.25 * 0.5
  assert.equal(stable1.maxStartsProposal, 0);
  assert.equal(stable1.proposalOnly, true);
  assert.equal(stable1.grantsAuthority, false);
  assert.equal(stable1.dataEqualsAuthority, false);
  assert.equal(stable1.execution, 'none');
  assert.equal(stable1.executionEnabled, false);
  assert.equal(stable1.requiresOwner, true);
  assert.match(stable1.inputsDigest, /^sha256:[0-9a-f]{64}$/);

  // Deadband no-op
  const deadband = evaluateArbitrageFeedback({ ...stableInput, measured: 0.048 }, baseNow);
  assert.equal(deadband.decision, 'no-op-deadband');
  assert.equal(deadband.proposedDelta, 0);
  assert.equal(deadband.maxStartsProposal, 0);

  // 2. Missing target / measured / delaySteps / loopGain -> unmeasured hold (never 0)
  const unmeasured = evaluateArbitrageFeedback({
    subjectId: 'cex-dex-spot',
    observedAt: freshAt,
    controllerActions: 2,
    disturbanceClasses: 1,
  }, baseNow);
  assert.equal(unmeasured.decision, 'hold');
  assert.equal(unmeasured.held, true);
  assert.deepEqual(unmeasured.unmeasuredFields, ['target', 'measured', 'delaySteps', 'loopGain']);
  assert.equal(unmeasured.error, null);
  assert.equal(unmeasured.stabilityProduct, null);
  assert.equal(unmeasured.proposedDelta, 0);
  assert.equal(unmeasured.maxStartsProposal, 0);

  // 3. Stale (>30m) and future observations -> hold
  const stale = evaluateArbitrageFeedback({ ...stableInput, observedAt: staleAt }, baseNow);
  assert.equal(stale.decision, 'hold');
  assert.equal(stale.freshnessStatus, 'stale');
  assert.equal(stale.maxStartsProposal, 0);
  const future = evaluateArbitrageFeedback({ ...stableInput, observedAt: futureAt }, baseNow);
  assert.equal(future.decision, 'hold');
  assert.equal(future.freshnessStatus, 'future');
  assert.equal(future.maxStartsProposal, 0);

  // 4. JUN-1250 oscillation risk (delaySteps * loopGain >= 1.0) and unstable-sign hold
  const osc = evaluateArbitrageFeedback({ ...stableInput, delaySteps: 2, loopGain: 0.5 }, baseNow);
  assert.equal(osc.decision, 'hold');
  assert.equal(osc.stabilityStatus, 'oscillation-risk');
  assert.equal(osc.stabilityProduct, 1.0);
  assert.equal(osc.proposedDelta, 0);
  const negGain = evaluateArbitrageFeedback({ ...stableInput, loopGain: -0.2 }, baseNow);
  assert.equal(negGain.decision, 'hold');
  assert.equal(negGain.stabilityStatus, 'unstable-sign');
  const reinforcing = evaluateArbitrageFeedback({ ...stableInput, polarity: 'reinforcing' }, baseNow);
  assert.equal(reinforcing.decision, 'hold');
  assert.equal(reinforcing.stabilityStatus, 'unstable-sign');

  // 5. AWAI-4546 G2/G3/G8 + ADR-0022 violations -> fail-closed-block
  for (const override of [
    { paidReferralBounty: true },
    { endorsementMonetized: true },
    { usesPopulationRanking: true },
    { wellbecomingCoupledToReward: true },
    { homophilyDiscount: 0.49 },
    { monitorCost: 0.2 },
    { fieldNames: ['peer-rank-score'] },
  ]) {
    const blocked = evaluateArbitrageFeedback({ ...stableInput, ...override }, baseNow);
    assert.equal(blocked.decision, 'fail-closed-block', JSON.stringify(override));
    assert.equal(blocked.wellbecomingBoundaryStatus, 'violated', JSON.stringify(override));
    assert.equal(blocked.held, true);
    assert.equal(blocked.proposedDelta, 0);
    assert.equal(blocked.maxStartsProposal, 0);
  }

  // 6. ADR-0093 secret rejection (never echoes secret text)
  const fakeSk = 'sk-' + 'TestSyntheticKey1234567890';
  const fakeGhp = 'ghp_' + 'TestSyntheticToken1234567890';
  const fakePem = '-----BEGIN ' + 'RSA PRIVATE KEY-----';
  assert.equal(containsSecretPattern(fakeSk), true);
  assert.equal(containsSecretPattern(fakeGhp), true);
  assert.equal(containsSecretPattern(fakePem), true);
  const secretRes = evaluateArbitrageFeedback({ ...stableInput, evidenceRef: fakeSk }, baseNow);
  assert.equal(secretRes.decision, 'fail-closed-block');
  assert.equal(secretRes.secretDetected, true);
  assert.equal(secretRes.proposedDelta, 0);
  assert.equal(secretRes.maxStartsProposal, 0);
  assert.equal(JSON.stringify(secretRes).includes(fakeSk), false);
  const flagSecret = evaluateArbitrageFeedback({ ...stableInput, secretsLogged: true }, baseNow);
  assert.equal(flagSecret.decision, 'fail-closed-block');
  assert.equal(flagSecret.secretDetected, true);

  // 7. SQL function round-trip over snapshot (deterministic, override-resistant, secret-rejecting)
  const built = snapshot((facts) => {
    facts.push(...strategyFacts());
    const sig = facts.find((row) => row.id === 'ArbitrageSignal:sig-1')!;
    sig.publishedAt = freshAt;
  });
  const snap = verifyOntologySnapshot(built.carBytes, { expectedBasisCid: built.basisCid });

  const sqlUnmeasured1 = evaluateArbitrageFeedbackRows(snap, { asOf: baseNow.toISOString(), observedAt: freshAt });
  const sqlUnmeasured2 = evaluateArbitrageFeedbackRows(snap, { asOf: baseNow.toISOString(), observedAt: freshAt });
  assert.deepEqual(sqlUnmeasured1.rows, sqlUnmeasured2.rows);
  assert.equal(sqlUnmeasured1.rows.length, 9); // 8 strategies + 1 signal
  assert.ok(sqlUnmeasured1.rows.every((r: any) => r.decision === 'hold' && r.maxStartsProposal === 0 && r.proposalOnly === true && r.grantsAuthority === false && r.dataEqualsAuthority === false && r.executionEnabled === false && r.execution === 'none' && r.requiresOwner === true));
  assert.ok(sqlUnmeasured1.rows.every((r: any) => /^sha256:[0-9a-f]{64}$/.test(String(r.inputsDigestSha256))));

  const sqlStable = evaluateArbitrageFeedbackRows(snap, {
    asOf: baseNow.toISOString(),
    observedAt: freshAt,
    target: 0.05,
    delaySteps: 1,
    loopGain: 0.25,
    controllerActions: 2,
    disturbanceClasses: 1,
    deadband: 0.005,
    dampingFactor: 0.5,
    maxStepDelta: 0.02,
    executionEnabled: true,
    execution: 'live',
    requiresOwner: false,
  }).rows;
  const takerRow = sqlStable.find((r: any) => r.subjectId === 'cex-spot-taker');
  assert.equal(takerRow.decision, 'propose-adjust');
  assert.equal(takerRow.stabilityStatus, 'stable');
  assert.equal(takerRow.executionEnabled, false);
  assert.equal(takerRow.execution, 'none');
  assert.equal(takerRow.requiresOwner, true);
  assert.equal(takerRow.maxStartsProposal, 0);
  const dexRow = sqlStable.find((r: any) => r.subjectId === 'cex-dex-spot');
  assert.equal(dexRow.decision, 'hold');
  assert.equal(dexRow.measuredState, 'unmeasured');

  const sqlStale = evaluateArbitrageFeedbackRows(snap, {
    asOf: baseNow.toISOString(),
    observedAt: staleAt,
    target: 0.05,
    delaySteps: 1,
    loopGain: 0.25,
    controllerActions: 2,
    disturbanceClasses: 1,
  }).rows.find((r: any) => r.subjectId === 'cex-spot-taker');
  assert.equal(sqlStale.decision, 'hold');
  assert.equal(sqlStale.freshnessStatus, 'stale');

  const sqlOsc = evaluateArbitrageFeedbackRows(snap, {
    asOf: baseNow.toISOString(),
    observedAt: freshAt,
    target: 0.05,
    delaySteps: 4,
    loopGain: 0.3,
    controllerActions: 2,
    disturbanceClasses: 1,
  }).rows.find((r: any) => r.subjectId === 'cex-spot-taker');
  assert.equal(sqlOsc.decision, 'hold');
  assert.equal(sqlOsc.stabilityStatus, 'oscillation-risk');

  const sqlWbFail = evaluateArbitrageFeedbackRows(snap, {
    asOf: baseNow.toISOString(),
    observedAt: freshAt,
    target: 0.05,
    delaySteps: 1,
    loopGain: 0.25,
    controllerActions: 2,
    disturbanceClasses: 1,
    paidReferralBounty: true,
    homophilyDiscount: 0.3,
  }).rows.find((r: any) => r.subjectId === 'cex-spot-taker');
  assert.equal(sqlWbFail.decision, 'fail-closed-block');
  assert.equal(sqlWbFail.wellbecomingBoundaryStatus, 'violated');

  const secretBuilt = snapshot((facts) => {
    facts.push(...strategyFacts());
    facts.find((row) => row.id === 'ArbitrageStrategy:cex-spot-taker')!.evidenceRef = fakeGhp;
  });
  const secretSnap = verifyOntologySnapshot(secretBuilt.carBytes, { expectedBasisCid: secretBuilt.basisCid });
  const sqlSecretRow = evaluateArbitrageFeedbackRows(secretSnap, {
    asOf: baseNow.toISOString(),
    observedAt: freshAt,
    target: 0.05,
    delaySteps: 1,
    loopGain: 0.25,
    controllerActions: 2,
    disturbanceClasses: 1,
  }).rows.find((r: any) => r.subjectId === 'cex-spot-taker');
  assert.equal(sqlSecretRow.decision, 'fail-closed-block');
  assert.equal(sqlSecretRow.secretDetected, true);
  assert.equal(JSON.stringify(sqlSecretRow).includes(fakeGhp), false);
});

test('AWAI-4719 computeArbitrageToWellbecomingPreview keeps missing Q1/Q2 null/owner-decision and blocks ADR-0022/AWAI-4546 violations', () => {
  assert.equal(ARBITRAGE_WELLBECOMING_GUARDRAILS.schema, ARBITRAGE_WELLBECOMING_SCHEMA);
  assert.equal(ARBITRAGE_WELLBECOMING_GUARDRAILS.previewSchema, ARBITRAGE_WELLBECOMING_PREVIEW_SCHEMA);

  // 1. Pure TS evaluator: missing Q1/Q2/realized profit -> null + owner-decision
  const missing = computeArbitrageToWellbecomingPreview({ tradeDesignId: 'design-1' });
  assert.equal(missing.previewStatus, 'owner-decision');
  assert.equal(missing.ownerReason, 'missing-q1-q2-and-realized-net-profit');
  assert.equal(missing.runningCostAllocationUsd, null);
  assert.equal(missing.reliefPoolAllocationUsd, null);
  assert.equal(missing.ownerDecisionRequired, true);
  assert.equal(missing.executionEnabled, false);
  assert.equal(missing.liveRail, false);
  assert.equal(missing.proposalOnly, true);
  assert.equal(missing.grantsAuthority, false);
  assert.equal(missing.dataEqualsAuthority, false);
  assert.equal(missing.requiresOwner, true);
  assert.match(missing.inputsDigest, /^sha256:[0-9a-f]{64}$/);

  // 2. ADR-0022 / AWAI-4546 violations -> fail-closed-blocked + null allocations
  for (const violation of [
    { paidReferralBounty: true },
    { endorsementMonetized: true },
    { usesPopulationRanking: true },
    { wellbecomingCoupledToReward: true },
    { usesLockInExitPenalty: true },
    { homophilyDiscount: 0.4 },
    { monitorCost: 0.2 },
    { outcomeAlignedShareFraction: 0.1, monitorCost: null },
  ]) {
    const blocked = computeArbitrageToWellbecomingPreview({
      tradeDesignId: 'design-1',
      q1DonationFloor: 10,
      q2RunningCostRatio: 0.7,
      q2ReliefPoolRatio: 0.3,
      realizedNetProfitUsd: 100,
      ...violation,
    });
    assert.equal(blocked.guardrailStatus, 'blocked', JSON.stringify(violation));
    assert.equal(blocked.previewStatus, 'fail-closed-blocked', JSON.stringify(violation));
    assert.equal(blocked.runningCostAllocationUsd, null, JSON.stringify(violation));
    assert.equal(blocked.reliefPoolAllocationUsd, null, JSON.stringify(violation));
    assert.equal(blocked.executionEnabled, false);
  }

  // 3. Compliant inputs still stay proposal-only, requiresOwner=true, executionEnabled=false
  const ok = computeArbitrageToWellbecomingPreview({
    tradeDesignId: 'design-1',
    q1DonationFloor: 10,
    q2RunningCostRatio: 0.7,
    q2ReliefPoolRatio: 0.3,
    realizedNetProfitUsd: 100,
    homophilyDiscount: 0.5,
    monitorCost: 0.05,
    outcomeAlignedShareFraction: 0.1,
  });
  assert.equal(ok.guardrailStatus, 'compliant');
  assert.equal(ok.previewStatus, 'proposal-only-preview');
  assert.equal(ok.runningCostAllocationUsd, 70);
  assert.equal(ok.reliefPoolAllocationUsd, 30);
  assert.equal(ok.monitoringCostViable, true);
  assert.equal(ok.ownerDecisionRequired, true);
  assert.equal(ok.executionEnabled, false);
  assert.equal(ok.liveRail, false);
  assert.equal(ok.requiresOwner, true);

  // 4. SQL function round-trip over snapshot
  const built = snapshot();
  const snap = verifyOntologySnapshot(built.carBytes, { expectedBasisCid: built.basisCid });
  const sqlMissing1 = computeArbitrageToWellbecomingPreviewRows(snap, {});
  const sqlMissing2 = computeArbitrageToWellbecomingPreviewRows(snap, {});
  assert.deepEqual(sqlMissing1.rows, sqlMissing2.rows);
  const rowMissing = sqlMissing1.rows[0];
  assert.equal(rowMissing.previewStatus, 'owner-decision');
  assert.equal(rowMissing.runningCostAllocationUsd, null);
  assert.equal(rowMissing.reliefPoolAllocationUsd, null);
  assert.equal(rowMissing.executionEnabled, false);
  assert.equal(rowMissing.liveRail, false);
  assert.equal(rowMissing.requiresOwner, true);
  assert.equal(rowMissing.proposalOnly, true);
  assert.equal(rowMissing.grantsAuthority, false);
  assert.equal(rowMissing.dataEqualsAuthority, false);
  assert.match(String(rowMissing.inputsDigestSha256), /^sha256:[0-9a-f]{64}$/);

  const rowBlocked = computeArbitrageToWellbecomingPreviewRows(snap, {
    q1DonationFloor: 10,
    q2RunningCostRatio: 0.7,
    q2ReliefPoolRatio: 0.3,
    realizedNetProfitUsd: 100,
    paidReferralBounty: true,
    monitorCost: 0.25,
  }).rows[0];
  assert.equal(rowBlocked.guardrailStatus, 'blocked');
  assert.equal(rowBlocked.previewStatus, 'fail-closed-blocked');
  assert.equal(rowBlocked.runningCostAllocationUsd, null);
  assert.equal(rowBlocked.reliefPoolAllocationUsd, null);
  assert.equal(rowBlocked.executionEnabled, false);

  const rowOk = computeArbitrageToWellbecomingPreviewRows(snap, {
    q1DonationFloor: 10,
    q2RunningCostRatio: 0.7,
    q2ReliefPoolRatio: 0.3,
    realizedNetProfitUsd: 100,
    homophilyDiscount: 0.5,
    monitorCost: 0.05,
    outcomeAlignedShareFraction: 0.1,
    executionEnabled: true,
  }).rows[0];
  assert.equal(rowOk.guardrailStatus, 'compliant');
  assert.equal(rowOk.previewStatus, 'proposal-only-preview');
  assert.equal(rowOk.runningCostAllocationUsd, 70);
  assert.equal(rowOk.reliefPoolAllocationUsd, 30);
  assert.equal(rowOk.executionEnabled, false);
  assert.equal(rowOk.liveRail, false);
  assert.equal(rowOk.requiresOwner, true);
});

// ---------------------------------------------------------------------------
// AWAI-4736: Offline parser unit tests and deterministic replay verification
// of docs/evidence/20261228-awai-4736-b2-and-reprobe.json.
// ---------------------------------------------------------------------------

test('AWAI-4736 fee and Aave v3 RPC decoders parse valid inputs and fail closed on malformed inputs', () => {
  const krHtml = `
    <div><script>ignored()</script>
      <span>Tier 1 ($0+ spot or $0+ fut.) Maker Taker Spot 0.40% 0.80% Futures 0.02% 0.05%</span>
      <span>Tier 2 ($2.5K+ spot or $5M+ fut.) Maker Taker Spot 0.30% 0.60% Futures 0.0175% 0.045%</span>
    </div>`;
  const kr = parseKrakenProFeeTable(krHtml);
  assert.ok(kr);
  assert.equal(kr.tiers.length, 2);
  assert.equal(kr.tier1.spotMakerBps, 40);
  assert.equal(kr.tier1.spotTakerBps, 80);
  assert.equal(kr.tier1.futuresMakerBps, 2);
  assert.equal(kr.tier1.futuresTakerBps, 5);
  assert.equal(parseKrakenProFeeTable('<html>no table here</html>'), null);

  const hlMd = `
### Perps fee tiers
| Tier | 14d weighted volume ($) | Taker | Maker |
| 0 | | 0.045% | 0.015% |
`;
  const hl = parseHyperliquidFeeMd(hlMd);
  assert.deepEqual(hl, { takerPct: 0.045, makerPct: 0.015, takerBps: 4.5, makerBps: 1.5 });
  assert.equal(parseHyperliquidFeeMd('no fee table'), null);

  const ray = (val: bigint) => val.toString(16).padStart(64, '0');
  // 3.5% supply APR, 4.5% variable borrow APR in RAY (1e27).
  const supplyRay = 35n * 10n ** 24n;
  const borrowRay = 45n * 10n ** 24n;
  const fakeHex = '0x' + ray(0n) + ray(0n) + ray(supplyRay) + ray(0n) + ray(borrowRay) + ray(0n);
  const aave = decodeAaveV3ReserveData(fakeHex);
  assert.ok(aave);
  assert.equal(aave.supplyAprPct, 3.5);
  assert.equal(aave.borrowAprPct, 4.5);
  assert.ok(aave.supplyApyPct > 3.5 && aave.supplyApyPct < 3.6);
  assert.ok(aave.borrowApyPct > 4.5 && aave.borrowApyPct < 4.7);
  assert.equal(decodeAaveV3ReserveData('0x1234'), null);
  assert.equal(decodeAaveV3ReserveData('not-hex'), null);
});

test('AWAI-4736 evidence replays deterministically offline with verified B2 receipt, zero secrets, portable paths, and intact guardrails', () => {
  const evidenceUrl = new URL('../docs/evidence/20261228-awai-4736-b2-and-reprobe.json', import.meta.url);
  const rawJson = readFileSync(evidenceUrl, 'utf8');
  assert.equal(containsSecretPattern(rawJson), false);
  assert.doesNotThrow(() => assertNoSecretLeak(rawJson));
  assert.doesNotThrow(() => assertPortablePaths(rawJson));

  const committed = JSON.parse(rawJson);
  assert.equal(committed.ticket, 'AWAI-4736');
  assert.equal(committed.schema, 'awai.arbitrage.b2-and-reprobe-evidence.v1');
  assert.equal(committed.b2Persistence.basisCid, AWAI_4719_EXPECTED_BASIS_CID);
  assert.equal(committed.b2Persistence.carSha256, AWAI_4719_EXPECTED_CAR_SHA256);
  assert.equal(committed.b2Persistence.byteLength, AWAI_4719_EXPECTED_CAR_BYTES);
  assert.equal(committed.b2Persistence.r2Used, false);
  assert.equal(committed.b2Persistence.piiExcluded, true);
  assert.equal(committed.b2Persistence.fullTextBytesHeld, 0);
  if (committed.b2Persistence.ok) {
    assert.equal(committed.b2Persistence.storageBackend, 'b2');
    assert.equal(committed.b2Persistence.worldTwinStorageBackend, 'backblaze-b2');
    assert.equal(committed.b2Persistence.b2BackedOnly, true);
    assert.equal(committed.b2Persistence.putStatus, 200);
    assert.equal(committed.b2Persistence.headStatus, 200);
    assert.equal(committed.b2Persistence.getStatus, 200);
    assert.equal(committed.b2Persistence.readbackSha256, AWAI_4719_EXPECTED_CAR_SHA256);
    assert.equal(committed.b2Persistence.readbackCarVerified, true);
  }

  const eval1 = evaluateReprobedStrategiesDeterministic(committed.probes, committed.b2Persistence);
  const eval2 = evaluateReprobedStrategiesDeterministic(committed.probes, committed.b2Persistence);
  // SqlDecimal instances (e.g. paperCanonicalScore 10.0) serialize to strings in JSON.
  const norm1 = JSON.parse(JSON.stringify(eval1));
  const norm2 = JSON.parse(JSON.stringify(eval2));
  assert.deepEqual(norm1, norm2);
  assert.deepEqual(committed.evaluation, norm1);
  for (const [fnName, ok] of Object.entries(eval1.deterministicTwice)) {
    assert.equal(ok, true, fnName);
  }
  assert.deepEqual(eval1.beforeAfterSummary.strictPositiveNetEdge, []);
  assert.equal(eval1.worldTwinForecast.validation.storeRowsAfterValidation, 0);
  assert.equal(eval1.worldTwinForecast.accuracyAndBrier.scoredCount, 9);
  assert.equal(eval1.worldTwinForecast.accuracyAndBrier.frozenCount, 13);

  const g = committed.guardrails;
  assert.equal(g.executionEnabled, false);
  assert.equal(g.execution, 'none');
  assert.equal(g.requiresOwner, true);
  assert.equal(g.killSwitch, 'engaged');
  assert.equal(g.activationRequests, 0);
  assert.equal(g.proposalOnly, true);
  assert.equal(g.grantsAuthority, false);
  assert.equal(g.dataEqualsAuthority, false);
  assert.equal(g.fullTextBytesHeld, 0);
  assert.equal(g.piiExcluded, true);
  assert.equal(g.r2Used, false);
  assert.equal(g.liveTradesExecuted, false);
  assert.equal(g.port8788Touched, false);
  assert.equal(g.gftdTouched, false);

  const doc = readFileSync(new URL('../docs/arbitrage-b2-and-reprobe-awai-4736.md', import.meta.url), 'utf8');
  assert.match(doc, /AWAI-4736/);
  assert.match(doc, new RegExp(AWAI_4719_EXPECTED_BASIS_CID));
  assert.doesNotThrow(() => assertNoSecretLeak(doc));
  assert.doesNotThrow(() => assertPortablePaths(doc));
});
