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
  ARBITRAGE_PRICE_OBSERVATION_SCHEMA,
} from '../ontology/arbitrage-trade/policy.mts';

export {
  ARBITRAGE_ALLOCATION_PURPOSES,
  ARBITRAGE_COMPLIANCE_FRAMEWORKS,
  ARBITRAGE_EXECUTION,
  ARBITRAGE_GUARDRAILS,
  ARBITRAGE_PAPER_PNL_LABEL,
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
  | 'RevenueAllocation';

export const ARBITRAGE_TRADE_ACTION_NAMES = Object.freeze([
  'register-arbitrage-opportunity',
  'record-price-observation',
  'publish-arbitrage-signal',
  'create-trade-design-draft',
  'review-trade-design-draft',
  'record-donation-intake',
  'allocate-revenue',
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
] as const);

export function arbitrageSqlTables(): Record<string, DatasetTable> {
  return Object.fromEntries(Object.entries(ARBITRAGE_TRADE_TABLES).map(([name, table]) => [name, {
    columns: table.columns.map((column) => ({ ...column })), rows: [],
  }]));
}

export function arbitrageDatasetSqlTables(): Map<string, SqlTable> {
  return new Map(Object.entries(arbitrageSqlTables()).map(([name, table]) => [name.toLowerCase(), datasetSqlTable(name, table)]));
}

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
      if (['bid', 'ask', 'mid', 'last', 'spot', 'spreadBps', 'paperPnl', 'quantity', 'limitPrice', 'maxNotional', 'amount'].includes(column.name) && column.type !== 'double') {
        throw new Error(`arbitrage-trade: ${name}.${column.name} must stay numeric and nullable`);
      }
    }
  }
}

assertArbitrageGuardrails();
