// ADR 0033 Phase A: arbitrage trade design as ontology-as-code in Yataverse.
//
// This module is design-only. It records observations and proposals and
// exposes read-only Ontology SQL over them. It has no broker binding, signing
// key, order route, settlement rail, or trade execution path.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { DatasetTable } from './foundry-dataset-tables.mts';
import { datasetSqlTable } from './foundry-dataset-tables.mts';
import { ontologySqlFunctionMetadata } from './ontology-sql.mts';
import type { OntologyModel } from './osdk/model.mts';
import type { SqlTable } from './osdk/sql-object-set-tables.mts';
import {
  ARBITRAGE_ALLOCATION_PURPOSES,
  ARBITRAGE_COMPLIANCE_FRAMEWORKS,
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
} from '../ontology/arbitrage-trade/policy.mts';

export {
  ARBITRAGE_ALLOCATION_PURPOSES,
  ARBITRAGE_COMPLIANCE_FRAMEWORKS,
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
};

export const ARBITRAGE_TRADE_ONTOLOGY_ID = 'arbitrage-trade' as const;
export const ARBITRAGE_TRADE_ONTOLOGY_RID = 'ri.ontology.yataverse.ontology.arbitrage-trade' as const;
export type ArbitrageObjectName =
  | 'ArbitrageOpportunity'
  | 'PriceObservation'
  | 'ArbitrageSignal'
  | 'TradeDesign'
  | 'DonationIntake'
  | 'RevenueAllocation'
  | 'GateEvaluation'
  | 'CapPolicy'
  | 'AllowlistEntry'
  | 'KillSwitch'
  | 'ActivationRequest';

export const ARBITRAGE_TRADE_ACTION_NAMES = Object.freeze([
  'register-arbitrage-opportunity',
  'record-price-observation',
  'publish-arbitrage-signal',
  'create-trade-design-draft',
  'review-trade-design-draft',
  'record-donation-intake',
  'allocate-revenue',
  'record-gate-evaluation',
  'define-cap-policy',
  'register-allowlist-entry',
  'record-kill-switch',
  'request-activation',
] as const);

function compiledArbitrageModel(): OntologyModel {
  return JSON.parse(readFileSync(fileURLToPath(new URL('./osdk/fixtures/arbitrage-trade.model.json', import.meta.url)), 'utf8')) as OntologyModel;
}

export function arbitrageTradeModel(): OntologyModel {
  return compiledArbitrageModel();
}

function datasetType(type: string): string {
  if (type === 'boolean') return 'boolean';
  if (type === 'integer') return 'integer';
  if (type === 'double' || type === 'float') return 'double';
  if (type === 'long' || type === 'short' || type === 'byte') return 'integer';
  if (type === 'timestamp') return 'timestamp';
  return 'string';
}

/** Table/column definitions for the new object types, using DatasetTable's contract. */
export const ARBITRAGE_TRADE_TABLES: Readonly<Record<ArbitrageObjectName, DatasetTable>> = Object.freeze(
  Object.fromEntries(Object.entries(arbitrageTradeModel().objectTypes).map(([name, type]) => [name, {
    columns: Object.entries(type.properties).map(([column, property]) => ({ name: column, type: datasetType(property.dataType.type) })),
    rows: [],
  }])) as Record<ArbitrageObjectName, DatasetTable>,
);

/** Source-owned link declarations; compiled links also expose the reverse sides. */
export const ARBITRAGE_TRADE_LINKS = Object.freeze([
  { apiName: 'opportunity-observations', sourceType: 'ArbitrageOpportunity', targetType: 'PriceObservation', foreignKeyProperty: 'opportunityId' },
  { apiName: 'signal-opportunity', sourceType: 'ArbitrageSignal', targetType: 'ArbitrageOpportunity', foreignKeyProperty: 'opportunityId' },
  { apiName: 'signal-observations', sourceType: 'ArbitrageSignal', targetType: 'PriceObservation', foreignKeyProperty: 'signalId' },
  { apiName: 'trade-design-signal', sourceType: 'TradeDesign', targetType: 'ArbitrageSignal', foreignKeyProperty: 'signalId' },
  { apiName: 'trade-design-market', sourceType: 'TradeDesign', targetType: 'Market', foreignKeyProperty: 'marketId' },
  { apiName: 'trade-design-venue', sourceType: 'TradeDesign', targetType: 'VenueStatus', foreignKeyProperty: 'venueId' },
  { apiName: 'observation-venue', sourceType: 'PriceObservation', targetType: 'VenueStatus', foreignKeyProperty: 'venueId' },
  { apiName: 'allocation-intake', sourceType: 'RevenueAllocation', targetType: 'DonationIntake', foreignKeyProperty: 'intakeId' },
  { apiName: 'activation-gate-evaluations', sourceType: 'ActivationRequest', targetType: 'GateEvaluation', foreignKeyProperty: 'activationRequestId' },
  { apiName: 'activation-cap-policy', sourceType: 'ActivationRequest', targetType: 'CapPolicy', foreignKeyProperty: 'capPolicyId' },
  { apiName: 'activation-kill-switch', sourceType: 'ActivationRequest', targetType: 'KillSwitch', foreignKeyProperty: 'killSwitchId' },
] as const);

export function arbitrageSqlTables(): Record<string, DatasetTable> {
  return Object.fromEntries(Object.entries(ARBITRAGE_TRADE_TABLES).map(([name, table]) => [name, {
    columns: table.columns.map((column) => ({ ...column })), rows: [],
  }]));
}

export function arbitrageDatasetSqlTables(): Map<string, SqlTable> {
  return new Map(Object.entries(arbitrageSqlTables()).map(([name, table]) => [name.toLowerCase(), datasetSqlTable(name, table)]));
}

// ADR 0057 Phase B read-only evaluation SQL. Static guards (executionEnabled,
// execution, requiresOwner, kill switch default) are checked inside the query
// and cannot be overridden by caller parameters. NULL or missing evidence is
// not-ready / unknown and is never zero-filled.
const PHASE_B_ACTIVATION_VERDICT_SQL = `SELECT r.activationRequestId, r.venueId, r.asset,
  r.requiresOwner, r.execution, r.executionEnabled,
  CASE
    WHEN r.activationRequestId IS NULL OR r.requiresOwner IS NULL THEN 'unknown'
    WHEN r.requiresOwner = false OR r.execution <> 'none' OR r.executionEnabled = true THEN 'not-ready'
    WHEN r.adrApprovalRef IS NULL OR LENGTH(TRIM(r.adrApprovalRef)) = 0 OR r.adrApprovalDigest IS NULL OR LENGTH(TRIM(r.adrApprovalDigest)) = 0 THEN 'not-ready'
    WHEN r.s3GateReceiptRef IS NULL OR LENGTH(TRIM(r.s3GateReceiptRef)) = 0 OR r.s3GateReceiptDigest IS NULL OR LENGTH(TRIM(r.s3GateReceiptDigest)) = 0 THEN 'not-ready'
    WHEN r.legalReviewRef IS NULL OR LENGTH(TRIM(r.legalReviewRef)) = 0 OR r.legalReviewDigest IS NULL OR LENGTH(TRIM(r.legalReviewDigest)) = 0 THEN 'not-ready'
    WHEN NOT EXISTS (SELECT 1 FROM GateEvaluation g WHERE g.activationRequestId = r.activationRequestId AND g.gate = 'S3' AND g.status = 'satisfied' AND g.evidenceDigest = r.s3GateReceiptDigest) THEN 'not-ready'
    WHEN NOT EXISTS (SELECT 1 FROM CapPolicy c WHERE c.capPolicyId = r.capPolicyId AND c.status = 'active' AND c.perTradeLimit > 0 AND c.dailyLimit > 0 AND c.totalExposureLimit > 0) THEN 'not-ready'
    WHEN NOT EXISTS (SELECT 1 FROM AllowlistEntry v WHERE v.kind = 'venue' AND v.venueId = r.venueId AND v.status = 'active') THEN 'not-ready'
    WHEN NOT EXISTS (SELECT 1 FROM AllowlistEntry a WHERE a.kind = 'asset' AND a.asset = r.asset AND a.status = 'active') THEN 'not-ready'
    WHEN NOT EXISTS (SELECT 1 FROM KillSwitch k WHERE k.killSwitchId = r.killSwitchId AND k.state = 'released') THEN 'not-ready'
    ELSE 'ready-for-owner'
  END AS verdict
FROM ActivationRequest r
ORDER BY r.activationRequestId ASC`;

const PHASE_B_GATE_STATUS_SQL = `SELECT r.activationRequestId, g.gate, g.status,
  CASE WHEN g.status = 'satisfied' THEN true WHEN g.status IN ('missing', 'unknown', 'failed') THEN false ELSE NULL END AS gateSatisfied,
  g.evidenceRef, g.evidenceDigest, g.observedAt, g.expiresAt,
  r.requiresOwner, r.execution, r.executionEnabled
FROM ActivationRequest r
LEFT JOIN GateEvaluation g ON g.activationRequestId = r.activationRequestId
ORDER BY r.activationRequestId ASC, g.gate ASC`;

export function arbitrageReadOnlyFunctions() {
  return Object.freeze({
    findArbitrageSignalCandidates: {
      apiName: 'findArbitrageSignalCandidates', version: '1.0.0',
      description: 'Find fresh comparable observations above a bps threshold; results are observations only, not trade instructions.',
      sql: `DECLARE @minSpreadBps DOUBLE = 0.0;
        SELECT observationId, venue, asset, bid, ask, mid, last, spot, fetchedAt, fresh, comparable, spreadBps, schemaVersion
        FROM PriceObservation
        WHERE fresh = true AND comparable = true AND spreadBps IS NOT NULL AND spreadBps >= @minSpreadBps
        ORDER BY spreadBps DESC, observationId ASC`,
      parameters: { minSpreadBps: { kind: 'scalar', type: 'DOUBLE', required: false, dataType: { type: 'double' } } },
      output: { type: 'array', subType: { type: 'struct', fields: [] } }, typeReferences: {},
    },
    summarizeSpreadDuration: {
      apiName: 'summarizeSpreadDuration', version: '1.0.0',
      description: 'Summarize observed spread duration in seconds and bps by venue pair and asset without predicting future returns.',
      sql: `SELECT venuePair, asset, COUNT(*) AS signalCount, MIN(spreadBps) AS minSpreadBps,
        MAX(spreadBps) AS maxSpreadBps, AVG(spreadBps) AS avgSpreadBps,
        MIN(durationSeconds) AS minDurationSeconds, MAX(durationSeconds) AS maxDurationSeconds,
        AVG(durationSeconds) AS avgDurationSeconds, 'estimation' AS paperPnlLabel, 'none' AS execution
        FROM ArbitrageSignal
        WHERE spreadBps IS NOT NULL AND durationSeconds IS NOT NULL
        GROUP BY venuePair, asset
        ORDER BY avgDurationSeconds DESC, venuePair ASC, asset ASC`,
      parameters: {}, output: { type: 'array', subType: { type: 'struct', fields: [] } }, typeReferences: {},
    },
    forecastPaperPnl: {
      apiName: 'forecastPaperPnl', version: '1.0.0',
      description: 'Estimate paper PnL using explicit fee and slippage assumptions. It is an estimation, never a guaranteed return.',
      sql: `SELECT d.tradeDesignId, d.signalId, d.asset, d.quantity, d.limitPrice, d.maxNotional,
        d.feeAssumptionBps, d.slippageAssumptionBps, s.spreadBps,
        CASE WHEN d.quantity IS NULL OR d.limitPrice IS NULL OR s.spreadBps IS NULL THEN NULL
          ELSE (d.quantity * d.limitPrice) * ((s.spreadBps - d.feeAssumptionBps - d.slippageAssumptionBps) / 10000.0) END AS paperPnlEstimate,
        'estimation' AS paperPnlLabel, 'none' AS execution
        FROM TradeDesign d
        LEFT JOIN ArbitrageSignal s ON s.signalId = d.signalId
        ORDER BY d.tradeDesignId ASC`,
      parameters: {}, output: { type: 'array', subType: { type: 'struct', fields: [] } }, typeReferences: {},
    },
    checkRevenueLoop: {
      apiName: 'checkRevenueLoop', version: '1.0.0',
      description: 'Check ADR 0033 intake total equals allocation total, including unknown rows as unresolved rather than zero-filled.',
      sql: `SELECT i.intakeId, i.asset, i.amount AS intakeTotal,
        (SELECT COALESCE(SUM(a.amount), 0) FROM RevenueAllocation a WHERE a.intakeId = i.intakeId) AS allocationTotal,
        CASE WHEN i.amount IS NULL OR EXISTS (SELECT 1 FROM RevenueAllocation a WHERE a.intakeId = i.intakeId AND a.amount IS NULL) THEN NULL
          ELSE i.amount = (SELECT COALESCE(SUM(a.amount), 0) FROM RevenueAllocation a WHERE a.intakeId = i.intakeId) END AS netZero,
        i.receiptCid, i.liveRail, i.executionEnabled
        FROM DonationIntake i
        ORDER BY i.intakeId ASC`,
      parameters: {}, output: { type: 'array', subType: { type: 'struct', fields: [] } }, typeReferences: {},
    },
    evaluatePhaseBActivation: {
      apiName: 'evaluatePhaseBActivation', version: '1.0.0',
      description: 'Evaluate whether a Phase B ActivationRequest has all prerequisites satisfied. Missing or unknown evidence is not-ready or unknown, never ready. ready-for-owner is an input for an owner decision, not execution permission.',
      sql: PHASE_B_ACTIVATION_VERDICT_SQL,
      parameters: {}, output: { type: 'array', subType: { type: 'struct', fields: [] } }, typeReferences: {},
    },
    listPhaseBGateStatus: {
      apiName: 'listPhaseBGateStatus', version: '1.0.0',
      description: 'List each ADR 0033 / ADR 0057 gate for every ActivationRequest with its status. Missing rows stay missing and are never counted as satisfied.',
      sql: PHASE_B_GATE_STATUS_SQL,
      parameters: {}, output: { type: 'array', subType: { type: 'struct', fields: [] } }, typeReferences: {},
    },
  });
}

export function arbitrageReadOnlyFunctionMetadata() {
  return Object.fromEntries(Object.values(arbitrageReadOnlyFunctions()).map((definition) => [definition.apiName, ontologySqlFunctionMetadata(definition)]));
}

export const ARBITRAGE_TRADE_EXAMPLE_QUERY = `SELECT o.observationId, o.venue, o.asset, o.spreadBps,
  s.signalId, s.execution, d.tradeDesignId, d.requiresOwner
FROM PriceObservation o
JOIN ArbitrageSignal s ON s.signalId = o.signalId
JOIN TradeDesign d ON d.signalId = s.signalId
WHERE o.fresh = true AND o.comparable = true AND o.spreadBps >= 10.0
ORDER BY o.observationId`;

export function assertArbitrageGuardrails() {
  const model = arbitrageTradeModel();
  if (ARBITRAGE_GUARDRAILS.executionEnabled !== false || ARBITRAGE_GUARDRAILS.execution !== 'none') throw new Error('arbitrage-trade: execution must remain disabled');
  if (ARBITRAGE_GUARDRAILS.complianceFrameworks.join(',') !== 'NoExecution,EducationalOnly') throw new Error('arbitrage-trade: compliance frameworks drifted');
  if (ARBITRAGE_GUARDRAILS.actionMode !== 'VALIDATE_ONLY') throw new Error('arbitrage-trade: actions must stay VALIDATE_ONLY');
  if (ARBITRAGE_ALLOCATION_PURPOSES.join(',') !== 'runningCost,reliefPool') throw new Error('arbitrage-trade: allocation purposes drifted');
  if (Object.keys(model.actionTypes).some((name) => /submit|execute/.test(name))) throw new Error('arbitrage-trade: execution action is forbidden');
  for (const action of Object.values(model.actionTypes)) {
    if (action.parameters.execution || action.parameters.executionEnabled || action.parameters.requiresOwner) {
      throw new Error(`arbitrage-trade: ${action.apiName} exposes a guard as an override parameter`);
    }
  }
  const allocation = model.actionTypes['allocate-revenue'];
  if (!allocation) throw new Error('arbitrage-trade: allocate-revenue action is missing');
  if (allocation.parameters.purpose?.allowedValues?.join(',') !== 'runningCost,reliefPool') {
    throw new Error('arbitrage-trade: allocation purposes must stay runningCost and reliefPool');
  }
  for (const [name, table] of Object.entries(ARBITRAGE_TRADE_TABLES)) {
    for (const column of table.columns) {
      if (['bid', 'ask', 'mid', 'last', 'spot', 'spreadBps', 'paperPnl', 'quantity', 'limitPrice', 'maxNotional', 'amount', 'perTradeLimit', 'dailyLimit', 'totalExposureLimit'].includes(column.name) && column.type !== 'double') {
        throw new Error(`arbitrage-trade: ${name}.${column.name} must stay numeric and nullable`);
      }
    }
  }
  assertPhaseBGuardrails(model);
}

/** ADR 0057 Phase B static guards: execution stays disabled and owner gates stay non-overridable. */
export function assertPhaseBGuardrails(model: OntologyModel = arbitrageTradeModel()) {
  if (ARBITRAGE_PHASE_B_GUARDRAILS.executionEnabled !== false || ARBITRAGE_PHASE_B_GUARDRAILS.execution !== 'none') {
    throw new Error('arbitrage-trade: Phase B execution must remain disabled');
  }
  if (ARBITRAGE_PHASE_B_GUARDRAILS.activationRequiresOwner !== true || ARBITRAGE_PHASE_B_GUARDRAILS.killSwitchDefault !== 'engaged' || ARBITRAGE_PHASE_B_GUARDRAILS.killSwitchReleaseRequiresOwner !== true) {
    throw new Error('arbitrage-trade: Phase B owner and kill switch guards drifted');
  }
  if (ARBITRAGE_PHASE_B_GATE_SCHEMA !== 'awai-arb.phase-b-gate.v1') throw new Error('arbitrage-trade: Phase B gate schema drifted');
  if (ARBITRAGE_PHASE_B_GATES.join(',') !== 'G0,G1,G2,G3,G4,G5,S3') throw new Error('arbitrage-trade: Phase B gates drifted');
  if (ARBITRAGE_PHASE_B_VERDICTS.join(',') !== 'not-ready,unknown,ready-for-owner') throw new Error('arbitrage-trade: Phase B verdicts drifted');
  const phaseBActions = ['record-gate-evaluation', 'define-cap-policy', 'register-allowlist-entry', 'record-kill-switch', 'request-activation'];
  for (const name of phaseBActions) {
    const action = model.actionTypes[name];
    if (!action) throw new Error(`arbitrage-trade: Phase B action ${name} is missing`);
    if (Object.keys(action.parameters).some((key) => /execute|submit|order/.test(key))) {
      throw new Error(`arbitrage-trade: ${name} must not expose an execution parameter`);
    }
    for (const guard of ['execution', 'executionEnabled', 'requiresOwner']) {
      if (action.parameters[guard]) throw new Error(`arbitrage-trade: ${name} exposes ${guard} as an override parameter`);
    }
  }
  const activation = model.actionTypes['request-activation'];
  if (!activation) throw new Error('arbitrage-trade: request-activation action is missing');
  const rules = activation.rules[0].propertyValues;
  if (rules.requiresOwner?.value !== true) throw new Error('arbitrage-trade: request-activation requiresOwner must be static true');
  if (rules.execution?.value !== 'none') throw new Error('arbitrage-trade: request-activation execution must be static none');
  if (rules.executionEnabled?.value !== false) throw new Error('arbitrage-trade: request-activation executionEnabled must be static false');
  if (model.objectTypes.ActivationRequest?.properties.executionEnabled?.dataType?.type !== 'boolean') {
    throw new Error('arbitrage-trade: ActivationRequest.executionEnabled must stay boolean');
  }
}

assertArbitrageGuardrails();
