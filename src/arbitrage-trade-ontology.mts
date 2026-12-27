// ADR 0033 Phase A: arbitrage trade design as ontology-as-code in Yataverse.
//
// This module is design-only. It records observations and proposals and
// exposes read-only Ontology SQL over them. It has no broker binding, signing
// key, order route, settlement rail, or trade execution path.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { DatasetTable } from './foundry-dataset-tables.mts';
import { datasetSqlTable } from './foundry-dataset-tables.mts';
import { executeOntologySqlFunction, ontologySqlFunctionMetadata } from './ontology-sql.mts';
import type { OntologySnapshot } from './ontology.mts';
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
  ARBITRAGE_DESIGN_CRITERIA,
  ARBITRAGE_DESIGN_CRITERIA_SOURCE,
  ARBITRAGE_DESIGN_CRITERIA_SOURCE_SHA256,
  ARBITRAGE_DESIGN_CRITERIA_VERSION,
  ARBITRAGE_DESIGN_WEIGHTS_DIGEST,
  ARBITRAGE_FORECAST_SCHEMA,
  ARBITRAGE_MARKET_ANALYSIS_GUARDRAILS,
  ARBITRAGE_MARKET_ANALYSIS_LABEL,
  ARBITRAGE_MARKET_ANALYSIS_SCHEMA,
  ARBITRAGE_RECOMMENDATION_GUARDRAILS,
  ARBITRAGE_SCORECARD_OPTIONS,
  ARBITRAGE_SCORECARD_CRITERIA,
  ARBITRAGE_SCORECARD_OPTION_BASELINES,
  ARBITRAGE_SCORECARD_SCHEMA,
  ARBITRAGE_STRATEGY_CATALOG,
  ARBITRAGE_STRATEGY_CLASSES,
  ARBITRAGE_STRATEGY_DATA_AVAILABILITIES,
  ARBITRAGE_STRATEGY_DATA_KINDS,
  ARBITRAGE_STRATEGY_GUARDRAILS,
  ARBITRAGE_STRATEGY_IDS,
  ARBITRAGE_STRATEGY_SCHEMA,
  ARBITRAGE_PAPER_CRITERIA,
  ARBITRAGE_PAPER_EXCLUDED_PHASE_B_CRITERIA,
  ARBITRAGE_PAPER_OBSERVE_ONLY_TOTAL,
  ARBITRAGE_PAPER_REJECT_TOTAL,
  ARBITRAGE_PAPER_VIABILITY_SCHEMA,
  ARBITRAGE_CYBERNETICS_FEEDBACK_SCHEMA,
  ARBITRAGE_CYBERNETICS_FEEDBACK_SCOPE,
  ARBITRAGE_CYBERNETICS_FEEDBACK_VERSION,
  ARBITRAGE_CYBERNETICS_MAX_OBSERVATION_AGE_SECONDS,
  ARBITRAGE_CYBERNETICS_MAX_OBSERVATION_AGE_MS,
  ARBITRAGE_CYBERNETICS_STABILITY_PRODUCT_LIMIT,
  ARBITRAGE_CYBERNETICS_MAX_STARTS_WHEN_HELD,
  ARBITRAGE_CYBERNETICS_VSM_LAYERS,
  ARBITRAGE_CYBERNETICS_DECISIONS,
  ARBITRAGE_CYBERNETICS_GUARDRAILS,
  ARBITRAGE_WELLBECOMING_SCHEMA,
  ARBITRAGE_WELLBECOMING_PREVIEW_SCHEMA,
  ARBITRAGE_WELLBECOMING_HOMOPHILY_DISCOUNT_MIN,
  ARBITRAGE_WELLBECOMING_MONITORING_COST_MAX_EXCLUSIVE,
  ARBITRAGE_WELLBECOMING_FORBIDDEN_FIELD_TOKENS,
  ARBITRAGE_WELLBECOMING_GUARDRAILS,
} from '../ontology/arbitrage-trade/policy.mts';

export {
  ARBITRAGE_CYBERNETICS_FEEDBACK_SCHEMA,
  ARBITRAGE_CYBERNETICS_FEEDBACK_SCOPE,
  ARBITRAGE_CYBERNETICS_FEEDBACK_VERSION,
  ARBITRAGE_CYBERNETICS_MAX_OBSERVATION_AGE_SECONDS,
  ARBITRAGE_CYBERNETICS_MAX_OBSERVATION_AGE_MS,
  ARBITRAGE_CYBERNETICS_STABILITY_PRODUCT_LIMIT,
  ARBITRAGE_CYBERNETICS_MAX_STARTS_WHEN_HELD,
  ARBITRAGE_CYBERNETICS_VSM_LAYERS,
  ARBITRAGE_CYBERNETICS_DECISIONS,
  ARBITRAGE_CYBERNETICS_GUARDRAILS,
  ARBITRAGE_WELLBECOMING_SCHEMA,
  ARBITRAGE_WELLBECOMING_PREVIEW_SCHEMA,
  ARBITRAGE_WELLBECOMING_HOMOPHILY_DISCOUNT_MIN,
  ARBITRAGE_WELLBECOMING_MONITORING_COST_MAX_EXCLUSIVE,
  ARBITRAGE_WELLBECOMING_FORBIDDEN_FIELD_TOKENS,
  ARBITRAGE_WELLBECOMING_GUARDRAILS,
  ARBITRAGE_PAPER_CRITERIA,
  ARBITRAGE_PAPER_EXCLUDED_PHASE_B_CRITERIA,
  ARBITRAGE_PAPER_OBSERVE_ONLY_TOTAL,
  ARBITRAGE_PAPER_REJECT_TOTAL,
  ARBITRAGE_PAPER_VIABILITY_SCHEMA,
  ARBITRAGE_STRATEGY_CATALOG,
  ARBITRAGE_STRATEGY_CLASSES,
  ARBITRAGE_STRATEGY_DATA_AVAILABILITIES,
  ARBITRAGE_STRATEGY_DATA_KINDS,
  ARBITRAGE_STRATEGY_GUARDRAILS,
  ARBITRAGE_STRATEGY_IDS,
  ARBITRAGE_STRATEGY_SCHEMA,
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
  ARBITRAGE_DESIGN_CRITERIA,
  ARBITRAGE_DESIGN_CRITERIA_SOURCE,
  ARBITRAGE_DESIGN_CRITERIA_SOURCE_SHA256,
  ARBITRAGE_DESIGN_CRITERIA_VERSION,
  ARBITRAGE_DESIGN_WEIGHTS_DIGEST,
  ARBITRAGE_FORECAST_SCHEMA,
  ARBITRAGE_MARKET_ANALYSIS_GUARDRAILS,
  ARBITRAGE_MARKET_ANALYSIS_LABEL,
  ARBITRAGE_MARKET_ANALYSIS_SCHEMA,
  ARBITRAGE_RECOMMENDATION_GUARDRAILS,
  ARBITRAGE_SCORECARD_OPTIONS,
  ARBITRAGE_SCORECARD_CRITERIA,
  ARBITRAGE_SCORECARD_OPTION_BASELINES,
  ARBITRAGE_SCORECARD_SCHEMA,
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
  | 'ActivationRequest'
  | 'MarketAnalysis'
  | 'PaperSpreadForecast'
  | 'RecommendationScorecard'
  | 'RecommendationGateEvidence'
  | 'TradeRecommendation'
  | 'ArbitrageStrategy';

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
  'record-market-analysis',
  'record-paper-spread-forecast',
  'record-recommendation-scorecard',
  'record-recommendation-gate-evidence',
  'record-trade-recommendation',
  'record-arbitrage-strategy',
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
  { apiName: 'scorecard-trade-design', sourceType: 'RecommendationScorecard', targetType: 'TradeDesign', foreignKeyProperty: 'tradeDesignId' },
  { apiName: 'recommendation-scorecard', sourceType: 'TradeRecommendation', targetType: 'RecommendationScorecard', foreignKeyProperty: 'scorecardId' },
  { apiName: 'scorecard-gate-evidence', sourceType: 'RecommendationGateEvidence', targetType: 'RecommendationScorecard', foreignKeyProperty: 'scorecardId' },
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

// AWAI-4567 read-only analysis, paper forecast and suggestion SQL. These
// queries calculate only from landed ontology rows. Static execution guards
// are checked in the query and are never caller parameters; missing evidence
// stays NULL and a score never grants authority.
const ANALYZE_MARKET_SPREADS_SQL = `WITH signal_metrics AS (
  SELECT venuePair, asset, COUNT(*) AS signalCount,
    MIN(spreadBps) AS minSpreadBps, MAX(spreadBps) AS maxSpreadBps, AVG(spreadBps) AS avgSpreadBps,
    MIN(durationSeconds) AS minDurationSeconds, MAX(durationSeconds) AS maxDurationSeconds,
    AVG(durationSeconds) AS avgDurationSeconds,
    COUNT(CASE WHEN evidenceRefs IS NOT NULL AND LENGTH(TRIM(evidenceRefs)) > 0 THEN 1 END) AS evidenceSignalCount
  FROM ArbitrageSignal
  WHERE spreadBps IS NOT NULL AND durationSeconds IS NOT NULL
  GROUP BY venuePair, asset
), observation_metrics AS (
  SELECT s.venuePair, s.asset, COUNT(*) AS observationCount,
    COUNT(o.fresh) AS freshKnownCount, SUM(CASE WHEN o.fresh = true THEN 1 ELSE 0 END) AS freshTrueCount,
    COUNT(o.comparable) AS comparableKnownCount, SUM(CASE WHEN o.comparable = true THEN 1 ELSE 0 END) AS comparableTrueCount,
    COUNT(CASE WHEN o.evidenceCid IS NOT NULL AND LENGTH(TRIM(o.evidenceCid)) > 0 THEN 1 END) AS evidenceObservationCount
  FROM ArbitrageSignal s LEFT JOIN PriceObservation o ON o.signalId = s.signalId
  GROUP BY s.venuePair, s.asset
)
SELECT CONCAT('analysis:', sm.venuePair, ':', sm.asset) AS marketAnalysisId,
  sm.venuePair, sm.asset, sm.signalCount, om.observationCount,
  sm.minSpreadBps, sm.maxSpreadBps, sm.avgSpreadBps,
  sm.minDurationSeconds, sm.maxDurationSeconds, sm.avgDurationSeconds,
  CASE WHEN om.freshKnownCount IS NULL OR om.freshKnownCount = 0 THEN NULL
    ELSE CAST(om.freshTrueCount AS DOUBLE) / om.freshKnownCount END AS freshRatio,
  CASE WHEN om.comparableKnownCount IS NULL OR om.comparableKnownCount = 0 THEN NULL
    ELSE CAST(om.comparableTrueCount AS DOUBLE) / om.comparableKnownCount END AS comparableRatio,
  om.freshKnownCount, om.comparableKnownCount,
  CONCAT('signals:', sm.evidenceSignalCount, ';observations:', om.evidenceObservationCount) AS evidenceRefs,
  'awai-arb.market-analysis.v1' AS schemaVersion, 'observed-only' AS analysisLabel,
  'none' AS execution, false AS executionEnabled, true AS requiresOwner
FROM signal_metrics sm LEFT JOIN observation_metrics om ON om.venuePair = sm.venuePair AND om.asset = sm.asset
ORDER BY sm.venuePair ASC, sm.asset ASC`;

const FORECAST_PAPER_SPREAD_PERSISTENCE_SQL = `WITH observation_metrics AS (
  SELECT signalId, COUNT(*) AS observationCount,
    COUNT(fresh) AS freshKnownCount, SUM(CASE WHEN fresh = true THEN 1 ELSE 0 END) AS freshTrueCount,
    COUNT(comparable) AS comparableKnownCount, SUM(CASE WHEN comparable = true THEN 1 ELSE 0 END) AS comparableTrueCount
  FROM PriceObservation GROUP BY signalId
)
SELECT CONCAT('forecast:', d.tradeDesignId) AS paperForecastId,
  d.tradeDesignId, d.signalId, s.venuePair, d.asset, s.durationSeconds AS observedDurationSeconds,
  CASE WHEN om.freshKnownCount IS NULL OR om.freshKnownCount = 0 THEN NULL
    ELSE CAST(om.freshTrueCount AS DOUBLE) / om.freshKnownCount END AS freshRatio,
  CASE WHEN om.comparableKnownCount IS NULL OR om.comparableKnownCount = 0 THEN NULL
    ELSE CAST(om.comparableTrueCount AS DOUBLE) / om.comparableKnownCount END AS comparableRatio,
  om.freshKnownCount, om.comparableKnownCount,
  CASE WHEN s.signalId IS NULL OR s.spreadBps IS NULL OR d.feeAssumptionBps IS NULL OR d.slippageAssumptionBps IS NULL THEN NULL
    ELSE s.spreadBps - d.feeAssumptionBps - d.slippageAssumptionBps END AS netSpreadBps,
  d.feeAssumptionBps, d.slippageAssumptionBps,
  CASE WHEN d.tradeDesignId IS NULL OR s.signalId IS NULL OR s.durationSeconds IS NULL OR s.durationSeconds <= 0
      OR s.spreadBps IS NULL OR d.feeAssumptionBps IS NULL OR d.slippageAssumptionBps IS NULL
      OR om.observationCount IS NULL OR om.observationCount = 0
      OR om.freshKnownCount IS NULL OR om.freshKnownCount = 0
      OR om.comparableKnownCount IS NULL OR om.comparableKnownCount = 0
      OR d.execution <> 'none' OR d.executionEnabled = true THEN NULL
    ELSE LEAST(1.0, CAST(s.durationSeconds AS DOUBLE) / 3600.0)
      * LEAST(1.0, CAST(om.observationCount AS DOUBLE) / 3.0)
      * (CAST(om.freshTrueCount AS DOUBLE) / om.freshKnownCount)
      * (CAST(om.comparableTrueCount AS DOUBLE) / om.comparableKnownCount)
  END AS persistenceEstimate,
  s.durationSeconds AS persistenceHorizonSeconds,
  CONCAT('feeAssumptionBps=', COALESCE(CAST(d.feeAssumptionBps AS STRING), 'null'),
    ';slippageAssumptionBps=', COALESCE(CAST(d.slippageAssumptionBps AS STRING), 'null'),
    ';persistenceModel=observed-duration-count-only') AS assumptions,
  CONCAT('signal:', COALESCE(s.evidenceRefs, 'null'), ';design:', COALESCE(d.tradeDesignId, 'null')) AS evidenceRefs,
  CONCAT('paper-spread-forecast.v1|', COALESCE(d.tradeDesignId, 'null'), '|', COALESCE(d.signalId, 'null'), '|',
    COALESCE(CAST(s.spreadBps AS STRING), 'null'), '|', COALESCE(CAST(d.feeAssumptionBps AS STRING), 'null'), '|',
    COALESCE(CAST(d.slippageAssumptionBps AS STRING), 'null'), '|', COALESCE(CAST(s.durationSeconds AS STRING), 'null'), '|',
    COALESCE(CAST(om.observationCount AS STRING), 'null')) AS inputsDigest,
  'awai-arb.paper-spread-forecast.v1' AS schemaVersion, 'estimation' AS forecastLabel,
  'paper-persistence-estimate' AS forecastKind, 'none' AS execution, false AS executionEnabled, true AS requiresOwner
FROM TradeDesign d
LEFT JOIN ArbitrageSignal s ON s.signalId = d.signalId
LEFT JOIN observation_metrics om ON om.signalId = d.signalId
ORDER BY d.tradeDesignId ASC`;

// The six design-default criteria and weights are embedded here from the
// canonical Design Decision policy. No SQL parameter accepts weights or
// criteria, so a caller cannot override them.
const SCORECARD_CRITERIA = JSON.stringify(ARBITRAGE_DESIGN_CRITERIA);
const SCORECARD_OPTIONS = JSON.stringify(ARBITRAGE_SCORECARD_OPTIONS);
const SCORECARD_OBSERVE_BASELINE = ARBITRAGE_SCORECARD_OPTION_BASELINES.observeOnly;
const SCORECARD_REJECT_BASELINE = ARBITRAGE_SCORECARD_OPTION_BASELINES.reject;
const OBSERVE_ONLY_TOTAL = `(${ARBITRAGE_DESIGN_CRITERIA[0].weight} * ${SCORECARD_OBSERVE_BASELINE.verifiedGoalScore} + ${ARBITRAGE_DESIGN_CRITERIA[1].weight} * ${SCORECARD_OBSERVE_BASELINE.reversibilityScore} + ${ARBITRAGE_DESIGN_CRITERIA[2].weight} * ${SCORECARD_OBSERVE_BASELINE.canonicalScore} + ${ARBITRAGE_DESIGN_CRITERIA[3].weight} * ${SCORECARD_OBSERVE_BASELINE.impactScore} + ${ARBITRAGE_DESIGN_CRITERIA[4].weight} * ${SCORECARD_OBSERVE_BASELINE.operationalScore} + ${ARBITRAGE_DESIGN_CRITERIA[5].weight} * ${SCORECARD_OBSERVE_BASELINE.costScore})`;
const REJECT_TOTAL = `(${ARBITRAGE_DESIGN_CRITERIA[0].weight} * ${SCORECARD_REJECT_BASELINE.verifiedGoalScore} + ${ARBITRAGE_DESIGN_CRITERIA[1].weight} * ${SCORECARD_REJECT_BASELINE.reversibilityScore} + ${ARBITRAGE_DESIGN_CRITERIA[2].weight} * ${SCORECARD_REJECT_BASELINE.canonicalScore} + ${ARBITRAGE_DESIGN_CRITERIA[3].weight} * ${SCORECARD_REJECT_BASELINE.impactScore} + ${ARBITRAGE_DESIGN_CRITERIA[4].weight} * ${SCORECARD_REJECT_BASELINE.operationalScore} + ${ARBITRAGE_DESIGN_CRITERIA[5].weight} * ${SCORECARD_REJECT_BASELINE.costScore})`;
const SCORECARD_CTE_SQL = `WITH observation_metrics AS (
  SELECT signalId, COUNT(*) AS observationCount,
    COUNT(fresh) AS freshKnownCount, SUM(CASE WHEN fresh = true THEN 1 ELSE 0 END) AS freshTrueCount,
    COUNT(comparable) AS comparableKnownCount, SUM(CASE WHEN comparable = true THEN 1 ELSE 0 END) AS comparableTrueCount
  FROM PriceObservation GROUP BY signalId
), signal_metrics AS (
  SELECT venuePair, asset, COUNT(*) AS signalCount
  FROM ArbitrageSignal GROUP BY venuePair, asset
), raw AS (
  SELECT d.tradeDesignId, d.signalId, d.asset, d.venueId, s.venuePair, s.spreadBps, s.durationSeconds, s.evidenceRefs,
    d.feeAssumptionBps, d.slippageAssumptionBps, d.costPerformanceScore, d.costEvidenceRef, d.execution, d.executionEnabled, d.requiresOwner,
    CASE WHEN s.spreadBps IS NULL OR d.feeAssumptionBps IS NULL OR d.slippageAssumptionBps IS NULL THEN NULL
      ELSE s.spreadBps - d.feeAssumptionBps - d.slippageAssumptionBps END AS netSpreadBps,
    om.observationCount, om.freshKnownCount, om.freshTrueCount, om.comparableKnownCount, om.comparableTrueCount,
    sm.signalCount,
    CASE WHEN EXISTS (SELECT 1 FROM AllowlistEntry a WHERE a.kind = 'venue' AND a.venueId = d.venueId AND a.status = 'active')
      THEN 10.0 ELSE 0.0 END AS allowlistScore,
    CASE WHEN EXISTS (SELECT 1 FROM CapPolicy c WHERE c.status = 'active' AND c.perTradeLimit > 0 AND c.dailyLimit > 0 AND c.totalExposureLimit > 0)
      THEN 10.0 ELSE 0.0 END AS capScore,
    CASE WHEN EXISTS (SELECT 1 FROM KillSwitch k WHERE k.state = 'released') THEN 10.0 ELSE 0.0 END AS killSwitchScore,
    CASE WHEN costPerformanceScore IS NULL OR costPerformanceScore < 0 OR costPerformanceScore > 10
        OR costEvidenceRef IS NULL OR LENGTH(TRIM(costEvidenceRef)) = 0 THEN NULL
      ELSE costPerformanceScore END AS costScore
  FROM TradeDesign d
  LEFT JOIN ArbitrageSignal s ON s.signalId = d.signalId
  LEFT JOIN observation_metrics om ON om.signalId = d.signalId
  LEFT JOIN signal_metrics sm ON sm.venuePair = s.venuePair AND sm.asset = d.asset
), scored AS (
  SELECT *,
    CASE WHEN netSpreadBps IS NULL THEN NULL WHEN netSpreadBps <= 0 THEN 0.0 ELSE LEAST(10.0, netSpreadBps / 3.0) END AS verifiedGoalScore,
    killSwitchScore AS reversibilityScore,
    CASE WHEN evidenceRefs IS NULL OR LENGTH(TRIM(evidenceRefs)) = 0 THEN NULL ELSE 10.0 END AS canonicalScore,
    CASE WHEN allowlistScore IS NULL OR capScore IS NULL OR killSwitchScore IS NULL THEN NULL
      ELSE LEAST(10.0, (allowlistScore + capScore + killSwitchScore) / 3.0) END AS impactScore,
    CASE WHEN feeAssumptionBps IS NULL OR slippageAssumptionBps IS NULL THEN NULL
      ELSE CASE WHEN feeAssumptionBps < 0 OR slippageAssumptionBps < 0 THEN NULL ELSE 10.0 END END AS operationalScore,
    costScore AS costScore
  FROM raw
), complete AS (
  SELECT *, CASE WHEN execution <> 'none' OR executionEnabled = true OR requiresOwner = false
      OR verifiedGoalScore IS NULL OR reversibilityScore IS NULL OR canonicalScore IS NULL
      OR impactScore IS NULL OR operationalScore IS NULL OR costScore IS NULL THEN NULL
    ELSE 4.0 * verifiedGoalScore + 3.0 * reversibilityScore + 3.0 * canonicalScore
      + 2.0 * impactScore + 1.0 * operationalScore + 3.0 * costScore END AS totalScore
  FROM scored
)`;

const SCORECARD_SQL = `${SCORECARD_CTE_SQL} SELECT CONCAT('scorecard:', tradeDesignId) AS scorecardId,
  CONCAT('Should ', asset, ' signal ', COALESCE(signalId, 'unknown'), ' remain observe-only, become a draft design, or be rejected?') AS question,
  CONCAT('signal:', COALESCE(signalId, 'unknown'), ';tradeDesign:', tradeDesignId) AS scope,
  'trade-design' AS scopeType, signalId, tradeDesignId, '${SCORECARD_OPTIONS}' AS optionsConsidered,
  '${SCORECARD_CRITERIA}' AS criteria,
  'design-default' AS criteriaSetId, 'design-default@2026-12-18.2' AS criteriaVersion,
  'design-default@2026-12-18.2' AS weightsVersion,
  '${ARBITRAGE_DESIGN_WEIGHTS_DIGEST}' AS weightsDigest, '${SCORECARD_CRITERIA}' AS criteriaJson,
  CONCAT('verified-goal-throughput=', COALESCE(CAST(verifiedGoalScore AS STRING), 'null'),
    ';reversibility=', COALESCE(CAST(reversibilityScore AS STRING), 'null'),
    ';canonical-source-alignment=', COALESCE(CAST(canonicalScore AS STRING), 'null'),
    ';impact-containment=', COALESCE(CAST(impactScore AS STRING), 'null'),
    ';operational-simplicity=', COALESCE(CAST(operationalScore AS STRING), 'null'),
    ';cost-performance=', COALESCE(CAST(costScore AS STRING), 'null')) AS scoreBreakdownJson,
  CONCAT('verified-goal-throughput:', COALESCE(evidenceRefs, 'null'), ';reversibility:', COALESCE(CAST(killSwitchScore AS STRING), 'null'),
    ';canonical-source-alignment:', COALESCE(evidenceRefs, 'null'), ';impact-containment:', COALESCE(CAST(allowlistScore AS STRING), 'null'),
    ',', COALESCE(CAST(capScore AS STRING), 'null'), ',', COALESCE(CAST(killSwitchScore AS STRING), 'null'),
    ';operational-simplicity:', COALESCE(CAST(feeAssumptionBps AS STRING), 'null'), ',', COALESCE(CAST(slippageAssumptionBps AS STRING), 'null'),
    ';cost-performance:', COALESCE(costEvidenceRef, 'null')) AS criterionEvidenceJson,
  CASE WHEN totalScore IS NULL THEN CONCAT('observe-only=', CAST(${OBSERVE_ONLY_TOTAL} AS DOUBLE),
      ';draft-design=null;reject=', CAST(${REJECT_TOTAL} AS DOUBLE))
    ELSE CONCAT('observe-only=', CAST(${OBSERVE_ONLY_TOTAL} AS DOUBLE),
      ';draft-design=', CAST(totalScore AS DOUBLE),
      ';reject=', CAST(${REJECT_TOTAL} AS DOUBLE)) END AS optionTotalsJson,
  totalScore,
  CASE WHEN totalScore IS NULL OR totalScore = ${OBSERVE_ONLY_TOTAL} THEN 'owner-decision'
    WHEN totalScore > ${OBSERVE_ONLY_TOTAL} THEN 'draft-design' ELSE 'observe-only' END AS chosenOption,
  CASE WHEN totalScore IS NULL OR totalScore = ${OBSERVE_ONLY_TOTAL} THEN true ELSE false END AS ownerDecisionRequired,
  CASE WHEN totalScore IS NULL THEN 'missing-input' WHEN totalScore = ${OBSERVE_ONLY_TOTAL} THEN 'tie' ELSE 'unique-highest' END AS ownerReason,
  CONCAT('allowlistScore=', COALESCE(CAST(allowlistScore AS STRING), 'null'),
    ';capScore=', COALESCE(CAST(capScore AS STRING), 'null'),
    ';killSwitchScore=', COALESCE(CAST(killSwitchScore AS STRING), 'null')) AS gateStateEvidence,
  CONCAT('signal:', COALESCE(evidenceRefs, 'null'), ';design:', COALESCE(tradeDesignId, 'null'),
    ';allowlistScore:', COALESCE(CAST(allowlistScore AS STRING), 'null'),
    ';capScore:', COALESCE(CAST(capScore AS STRING), 'null'),
    ';killSwitchScore:', COALESCE(CAST(killSwitchScore AS STRING), 'null')) AS evidenceRefs,
  CONCAT('scorecard.v1|', COALESCE(tradeDesignId, 'null'), '|', COALESCE(signalId, 'null'), '|',
    COALESCE(CAST(netSpreadBps AS STRING), 'null'), '|', COALESCE(CAST(durationSeconds AS STRING), 'null'), '|',
    COALESCE(CAST(observationCount AS STRING), 'null'), '|', COALESCE(CAST(signalCount AS STRING), 'null'), '|',
    COALESCE(CAST(freshKnownCount AS STRING), 'null'), '|', COALESCE(CAST(freshTrueCount AS STRING), 'null'), '|',
    COALESCE(CAST(comparableKnownCount AS STRING), 'null'), '|', COALESCE(CAST(comparableTrueCount AS STRING), 'null'), '|',
    COALESCE(CAST(allowlistScore AS STRING), 'null'), '|', COALESCE(CAST(capScore AS STRING), 'null'), '|',
    COALESCE(CAST(killSwitchScore AS STRING), 'null'), '|', 'design-default@2026-12-18.2') AS inputsDigest,
  'awai-arb.recommendation-scorecard.v1' AS schemaVersion,
  CASE WHEN totalScore IS NULL OR totalScore = ${OBSERVE_ONLY_TOTAL} THEN 'owner-decision-required' ELSE 'estimation' END AS decisionStatus,
  'none' AS execution, false AS executionEnabled, true AS requiresOwner, false AS grantsAuthority
FROM complete
ORDER BY totalScore DESC NULLS LAST, tradeDesignId ASC`;

const TRADE_RECOMMENDATION_SQL = `${SCORECARD_CTE_SQL} SELECT CONCAT('recommendation:', tradeDesignId) AS recommendationId,
  CONCAT('scorecard:', tradeDesignId) AS scorecardId, signalId, tradeDesignId,
  CASE WHEN totalScore IS NULL OR totalScore = ${OBSERVE_ONLY_TOTAL} THEN 'owner-decision'
    WHEN totalScore > ${OBSERVE_ONLY_TOTAL} THEN 'draft-design' ELSE 'observe-only' END AS suggestion,
  CONCAT('paper-only scorecard total=', COALESCE(CAST(totalScore AS STRING), 'null'), '; no execution authority') AS rationale,
  CASE WHEN totalScore IS NULL OR totalScore = ${OBSERVE_ONLY_TOTAL} THEN 'owner-decision'
    WHEN totalScore > ${OBSERVE_ONLY_TOTAL} THEN 'draft-design' ELSE 'observe-only' END AS chosenOption,
  totalScore,
  CASE WHEN totalScore IS NULL OR totalScore = ${OBSERVE_ONLY_TOTAL} THEN true ELSE false END AS ownerDecisionRequired,
  CASE WHEN totalScore IS NULL THEN 'missing-input' WHEN totalScore = ${OBSERVE_ONLY_TOTAL} THEN 'tie' ELSE 'unique-highest' END AS ownerReason,
  'estimation' AS recommendationLabel,
  CONCAT('signal:', COALESCE(evidenceRefs, 'null'), ';design:', COALESCE(tradeDesignId, 'null')) AS evidenceRefs,
  CONCAT('recommendation.v1|', COALESCE(tradeDesignId, 'null'), '|', COALESCE(signalId, 'null'), '|',
    COALESCE(CAST(netSpreadBps AS STRING), 'null'), '|', COALESCE(CAST(durationSeconds AS STRING), 'null'), '|',
    COALESCE(CAST(observationCount AS STRING), 'null'), '|', COALESCE(CAST(signalCount AS STRING), 'null'), '|',
    COALESCE(CAST(allowlistScore AS STRING), 'null'), '|', COALESCE(CAST(capScore AS STRING), 'null'), '|',
    COALESCE(CAST(killSwitchScore AS STRING), 'null'), '|', 'design-default@2026-12-18.2') AS inputsDigest,
  'awai-arb.trade-recommendation.v1' AS schemaVersion, 'none' AS execution, false AS executionEnabled,
  true AS requiresOwner, false AS grantsAuthority
FROM complete
ORDER BY totalScore DESC NULLS LAST, tradeDesignId ASC`;

const RECOMMENDATION_GATE_EVIDENCE_SQL = `${SCORECARD_CTE_SQL} SELECT CONCAT('gate-evidence:', tradeDesignId) AS evidenceId,
  CONCAT('scorecard:', tradeDesignId) AS scorecardId,
  (SELECT MIN(c.capPolicyId) FROM CapPolicy c WHERE c.status = 'active' AND c.perTradeLimit > 0 AND c.dailyLimit > 0 AND c.totalExposureLimit > 0) AS capPolicyId,
  (SELECT MIN(c.status) FROM CapPolicy c WHERE c.status = 'active' AND c.perTradeLimit > 0 AND c.dailyLimit > 0 AND c.totalExposureLimit > 0) AS capStatus,
  (SELECT MIN(c.perTradeLimit) FROM CapPolicy c WHERE c.status = 'active' AND c.perTradeLimit > 0 AND c.dailyLimit > 0 AND c.totalExposureLimit > 0) AS perTradeLimit,
  (SELECT MIN(c.dailyLimit) FROM CapPolicy c WHERE c.status = 'active' AND c.perTradeLimit > 0 AND c.dailyLimit > 0 AND c.totalExposureLimit > 0) AS dailyLimit,
  (SELECT MIN(c.totalExposureLimit) FROM CapPolicy c WHERE c.status = 'active' AND c.perTradeLimit > 0 AND c.dailyLimit > 0 AND c.totalExposureLimit > 0) AS totalExposureLimit,
  venueId,
  CASE WHEN EXISTS (SELECT 1 FROM AllowlistEntry a WHERE a.kind = 'venue' AND a.venueId = raw.venueId AND a.status = 'active') THEN true ELSE false END AS venueAllowlisted,
  asset,
  CASE WHEN EXISTS (SELECT 1 FROM AllowlistEntry a WHERE a.kind = 'asset' AND a.asset = raw.asset AND a.status = 'active') THEN true ELSE false END AS assetAllowlisted,
  (SELECT MIN(k.killSwitchId) FROM KillSwitch k WHERE k.state = 'released') AS killSwitchId,
  (SELECT MIN(k.state) FROM KillSwitch k WHERE k.state = 'released') AS killSwitchState,
  CONCAT('venueAllowlisted=', CASE WHEN EXISTS (SELECT 1 FROM AllowlistEntry a WHERE a.kind = 'venue' AND a.venueId = raw.venueId AND a.status = 'active') THEN 'true' ELSE 'false' END,
    ';assetAllowlisted=', CASE WHEN EXISTS (SELECT 1 FROM AllowlistEntry a WHERE a.kind = 'asset' AND a.asset = raw.asset AND a.status = 'active') THEN 'true' ELSE 'false' END,
    ';capStatus=', COALESCE((SELECT MIN(c.status) FROM CapPolicy c WHERE c.status = 'active' AND c.perTradeLimit > 0 AND c.dailyLimit > 0 AND c.totalExposureLimit > 0), 'unknown'),
    ';killSwitchState=', COALESCE((SELECT MIN(k.state) FROM KillSwitch k WHERE k.state = 'released'), 'unknown')) AS gateSummary,
  'none' AS execution, false AS executionEnabled, true AS requiresOwner
FROM raw
ORDER BY tradeDesignId ASC`;

const RANK_TRADE_DESIGN_DRAFTS_SQL = `${SCORECARD_CTE_SQL} SELECT tradeDesignId, signalId, asset, totalScore,
  CASE WHEN totalScore IS NULL OR totalScore = ${OBSERVE_ONLY_TOTAL} THEN true ELSE false END AS ownerDecisionRequired,
  CASE WHEN totalScore IS NULL THEN 'missing-input' WHEN totalScore = ${OBSERVE_ONLY_TOTAL} THEN 'tie' ELSE 'unique-highest' END AS ownerReason,
  'design-default@2026-12-18.2' AS criteriaVersion, 'design-default@2026-12-18.2' AS weightsVersion,
  '${ARBITRAGE_DESIGN_WEIGHTS_DIGEST}' AS weightsDigest,
  'none' AS execution, false AS executionEnabled, true AS requiresOwner, false AS grantsAuthority
FROM complete
WHERE execution = 'none' AND executionEnabled = false
ORDER BY totalScore DESC NULLS LAST, tradeDesignId ASC`;

// AWAI-4610 paper viability. The paper hypothesis score uses ONLY
// verified-goal-throughput (weight 4), canonical-source-alignment (3),
// operational-simplicity (1) and cost-performance (3) from
// design-default@2026-12-18.2. The Phase B live-execution criteria
// reversibility (3) and impact-containment (2) are excluded here and
// reported separately as phaseBGateStatus, so a missing Phase B gate never
// zeroes, caps or nulls a paper hypothesis score. Missing paper evidence
// returns null components and a null total; it is never zero-filled.
// Observe-only paper baseline is 70 and reject paper baseline is 40.
const PAPER_VIABILITY_CTE_SQL = `WITH gate_status AS (
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM ActivationRequest r WHERE r.requiresOwner IS NULL) THEN 'unknown'
    WHEN EXISTS (SELECT 1 FROM ActivationRequest r
      WHERE r.requiresOwner = true AND r.execution = 'none' AND r.executionEnabled = false
        AND r.adrApprovalRef IS NOT NULL AND LENGTH(TRIM(r.adrApprovalRef)) > 0 AND r.adrApprovalDigest IS NOT NULL AND LENGTH(TRIM(r.adrApprovalDigest)) > 0
        AND r.s3GateReceiptRef IS NOT NULL AND LENGTH(TRIM(r.s3GateReceiptRef)) > 0 AND r.s3GateReceiptDigest IS NOT NULL AND LENGTH(TRIM(r.s3GateReceiptDigest)) > 0
        AND r.legalReviewRef IS NOT NULL AND LENGTH(TRIM(r.legalReviewRef)) > 0 AND r.legalReviewDigest IS NOT NULL AND LENGTH(TRIM(r.legalReviewDigest)) > 0
        AND EXISTS (SELECT 1 FROM GateEvaluation g WHERE g.activationRequestId = r.activationRequestId AND g.gate = 'S3' AND g.status = 'satisfied' AND g.evidenceDigest = r.s3GateReceiptDigest)
        AND EXISTS (SELECT 1 FROM CapPolicy c WHERE c.capPolicyId = r.capPolicyId AND c.status = 'active' AND c.perTradeLimit > 0 AND c.dailyLimit > 0 AND c.totalExposureLimit > 0)
        AND EXISTS (SELECT 1 FROM AllowlistEntry v WHERE v.kind = 'venue' AND v.venueId = r.venueId AND v.status = 'active')
        AND EXISTS (SELECT 1 FROM AllowlistEntry a WHERE a.kind = 'asset' AND a.asset = r.asset AND a.status = 'active')
        AND EXISTS (SELECT 1 FROM KillSwitch k WHERE k.killSwitchId = r.killSwitchId AND k.state = 'released')
    ) THEN 'ready-for-owner'
    ELSE 'not-ready' END AS phaseBGateStatus
), paper_scored AS (
  SELECT s.*,
    CASE WHEN s.paperCostScore IS NULL OR s.paperCostScore < 0 OR s.paperCostScore > 10
      OR s.paperCostEvidenceRef IS NULL OR LENGTH(TRIM(s.paperCostEvidenceRef)) = 0 THEN NULL
      ELSE s.paperCostScore END AS paperCostScoreValid,
    CASE WHEN s.evidenceRef IS NULL OR LENGTH(TRIM(s.evidenceRef)) = 0 THEN NULL ELSE 10.0 END AS paperCanonicalScore,
    CASE WHEN s.dataAvailability = 'observed' AND s.observedEpisodeCount IS NOT NULL AND s.clearHurdleCount IS NOT NULL AND s.observedEpisodeCount > 0 THEN
      CASE WHEN s.clearHurdleCount <= 0 THEN 0.0
        ELSE LEAST(10.0, (CAST(s.clearHurdleCount AS DOUBLE) / CAST(s.observedEpisodeCount AS DOUBLE)) * 100.0) END
      ELSE NULL END AS paperVerifiedGoalScore,
    CASE WHEN s.dataAvailability = 'observed' AND s.feeAssumptionBps IS NOT NULL AND s.slippageAssumptionBps IS NOT NULL
      AND s.feeAssumptionBps >= 0 AND s.slippageAssumptionBps >= 0 THEN 10.0 ELSE NULL END AS paperOperationalScore,
    CASE WHEN s.dataAvailability IN ('observed', 'partial', 'unobserved') THEN s.dataAvailability ELSE 'unknown' END AS paperDataState
  FROM ArbitrageStrategy s
), paper_complete AS (
  SELECT *, CASE WHEN paperCostScoreValid IS NULL OR paperCanonicalScore IS NULL
      OR paperVerifiedGoalScore IS NULL OR paperOperationalScore IS NULL THEN NULL
    ELSE 4.0 * paperVerifiedGoalScore + 3.0 * paperCanonicalScore
      + 1.0 * paperOperationalScore + 3.0 * paperCostScoreValid END AS paperHypothesisScore
  FROM paper_scored
  WHERE execution = 'none' AND executionEnabled = false AND requiresOwner = true
)`;

const PAPER_EVALUATE_SELECT = `SELECT s.strategyId, s.title, s.strategyClass, s.requiredDataKinds, s.dataAvailability,
  s.knownFrictionModel, s.missingEvidenceFields, s.evidenceRef,
  s.observedEpisodeCount, s.clearHurdleCount, s.hurdleBps, s.feeAssumptionBps, s.slippageAssumptionBps,
  s.paperCostScoreValid AS paperCostScore, s.paperCostEvidenceRef,
  s.paperVerifiedGoalScore, s.paperCanonicalScore, s.paperOperationalScore,
  s.paperHypothesisScore,
  CASE WHEN s.paperHypothesisScore IS NULL THEN NULL
    WHEN s.paperHypothesisScore = 70 THEN 'tie'
    WHEN s.paperHypothesisScore > 70 THEN 'paper-viable-hypothesis'
    ELSE 'observe-only' END AS paperViability,
  s.paperDataState,
  'design-default@2026-12-18.2' AS criteriaVersion, 'design-default@2026-12-18.2' AS weightsVersion,
  '${ARBITRAGE_DESIGN_WEIGHTS_DIGEST}' AS weightsDigest,
  'reversibility,impact-containment' AS excludedPhaseBCriteria,
  (SELECT phaseBGateStatus FROM gate_status) AS phaseBGateStatus,
  'awai-arb.paper-strategy-viability.v1' AS schemaVersion,
  'none' AS execution, false AS executionEnabled, true AS requiresOwner,
  true AS proposalOnly, false AS executionPermission, false AS grantsAuthority
FROM paper_complete s`;

const PAPER_EVALUATE_SQL = PAPER_VIABILITY_CTE_SQL + PAPER_EVALUATE_SELECT + ' ORDER BY s.strategyId ASC';
const PAPER_COMPARE_SQL = PAPER_VIABILITY_CTE_SQL + PAPER_EVALUATE_SELECT + ' ORDER BY CASE WHEN s.paperHypothesisScore IS NULL THEN 1 ELSE 0 END ASC, s.paperHypothesisScore DESC NULLS LAST, s.strategyId ASC';

const LIST_STRATEGIES_SQL = `SELECT s.strategyId, s.title, s.strategyClass, s.requiredDataKinds, s.dataAvailability,
  s.knownFrictionModel, s.missingEvidenceFields, s.evidenceRef,
  s.observedEpisodeCount, s.clearHurdleCount, s.hurdleBps, s.feeAssumptionBps, s.slippageAssumptionBps,
  s.paperCostScore, s.paperCostEvidenceRef, s.schemaVersion, s.execution, s.executionEnabled, s.requiresOwner
FROM ArbitrageStrategy s
ORDER BY s.strategyId ASC`;

// AWAI-4719: Read-only awai.cybernetics-feedback.v1 (JUN-1876) and AWAI-4546
// wellbecoming preview SQL functions. Both are strictly deterministic (no
// CURRENT_TIMESTAMP), fail-closed, proposal-only, and never expose execution
// or authority override parameters.
const ARBITRAGE_SQL_SECRET_REGEX = '(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_|AKIA[0-9A-Z]{16}|PRIVATE KEY|Bearer [A-Za-z0-9._-]{16,}|xox[baprs]-)';

const EVALUATE_ARBITRAGE_FEEDBACK_SQL = `DECLARE
  @asOf STRING = NULL,
  @observedAt STRING = NULL,
  @target DOUBLE = NULL,
  @measured DOUBLE = NULL,
  @delaySteps DOUBLE = NULL,
  @loopGain DOUBLE = NULL,
  @polarity STRING = 'balancing',
  @deadband DOUBLE = 0.01,
  @dampingFactor DOUBLE = 0.5,
  @maxStepDelta DOUBLE = 1.0,
  @controllerActions INTEGER = NULL,
  @disturbanceClasses INTEGER = NULL,
  @hold BOOLEAN = false,
  @crtChanged BOOLEAN = false,
  @paidReferralBounty BOOLEAN = false,
  @endorsementMonetized BOOLEAN = false,
  @usesPopulationRanking BOOLEAN = false,
  @wellbecomingCoupledToReward BOOLEAN = false,
  @storesRawWellbecomingOffDevice BOOLEAN = false,
  @targetsVulnerabilityOrMinors BOOLEAN = false,
  @homophilyDiscount DOUBLE = 0.5,
  @monitorCost DOUBLE = NULL,
  @secretsLogged BOOLEAN = false;
WITH subjects AS (
  SELECT
    'strategy' AS subjectKind,
    s.strategyId AS subjectId,
    CAST(@observedAt AS STRING) AS observedAt,
    COALESCE(
      CAST(@measured AS DOUBLE),
      CASE
        WHEN s.dataAvailability = 'observed'
          AND s.observedEpisodeCount IS NOT NULL
          AND s.observedEpisodeCount > 0
          AND s.clearHurdleCount IS NOT NULL
        THEN CAST(s.clearHurdleCount AS DOUBLE) / CAST(s.observedEpisodeCount AS DOUBLE)
        ELSE NULL
      END
    ) AS measuredValue,
    s.evidenceRef AS evidenceRef,
    CONCAT(COALESCE(s.strategyId, ''), ' ', COALESCE(s.evidenceRef, ''), ' ', COALESCE(s.knownFrictionModel, '')) AS contextText,
    s.execution AS rowExecution,
    s.executionEnabled AS rowExecutionEnabled,
    s.requiresOwner AS rowRequiresOwner
  FROM ArbitrageStrategy s
  UNION ALL
  SELECT
    'signal' AS subjectKind,
    sig.signalId AS subjectId,
    COALESCE(CAST(sig.publishedAt AS STRING), CAST(@observedAt AS STRING)) AS observedAt,
    COALESCE(
      CAST(@measured AS DOUBLE),
      CASE
        WHEN sig.spreadBps IS NOT NULL
          AND sig.feeAssumptionBps IS NOT NULL
          AND sig.slippageAssumptionBps IS NOT NULL
        THEN CAST(sig.spreadBps - sig.feeAssumptionBps - sig.slippageAssumptionBps AS DOUBLE)
        ELSE NULL
      END
    ) AS measuredValue,
    sig.evidenceRefs AS evidenceRef,
    CONCAT(COALESCE(sig.signalId, ''), ' ', COALESCE(sig.evidenceRefs, '')) AS contextText,
    sig.execution AS rowExecution,
    sig.executionEnabled AS rowExecutionEnabled,
    true AS rowRequiresOwner
  FROM ArbitrageSignal sig
),
measured_flags AS (
  SELECT
    sub.subjectKind,
    sub.subjectId,
    sub.observedAt,
    sub.measuredValue,
    sub.rowExecution,
    sub.rowExecutionEnabled,
    sub.rowRequiresOwner,
    CASE WHEN @target IS NOT NULL THEN 'measured' ELSE 'unmeasured' END AS targetState,
    CASE WHEN sub.measuredValue IS NOT NULL THEN 'measured' ELSE 'unmeasured' END AS measuredState,
    CASE WHEN @delaySteps IS NOT NULL THEN 'measured' ELSE 'unmeasured' END AS delayStepsState,
    CASE WHEN @loopGain IS NOT NULL THEN 'measured' ELSE 'unmeasured' END AS loopGainState,
    CASE
      WHEN EXTRACT(EPOCH FROM TRY_CAST(@asOf AS TIMESTAMP)) IS NULL
        OR EXTRACT(EPOCH FROM TRY_CAST(sub.observedAt AS TIMESTAMP)) IS NULL
      THEN NULL
      ELSE CAST(EXTRACT(EPOCH FROM TRY_CAST(@asOf AS TIMESTAMP)) - EXTRACT(EPOCH FROM TRY_CAST(sub.observedAt AS TIMESTAMP)) AS DOUBLE)
    END AS ageSeconds,
    CASE
      WHEN @delaySteps IS NOT NULL AND @loopGain IS NOT NULL AND @delaySteps > 0.0 AND @loopGain > 0.0
      THEN ROUND(CAST(@delaySteps * @loopGain AS DOUBLE), 4)
      ELSE NULL
    END AS stabilityProduct,
    CASE
      WHEN @polarity IN ('reinforcing', 'non-balancing') OR (@loopGain IS NOT NULL AND @loopGain <= 0.0)
      THEN 'unstable-sign'
      WHEN @delaySteps IS NULL OR @loopGain IS NULL OR @delaySteps <= 0.0 OR @polarity = 'unknown'
      THEN 'unverified'
      WHEN (@delaySteps * @loopGain) >= 1.0
      THEN 'oscillation-risk'
      ELSE 'stable'
    END AS stabilityStatus,
    CASE
      WHEN @controllerActions IS NULL OR @disturbanceClasses IS NULL OR @controllerActions < 0 OR @disturbanceClasses < 0
      THEN 'unverified'
      WHEN @controllerActions < @disturbanceClasses
      THEN 'insufficient-variety'
      ELSE 'sufficient'
    END AS varietyStatus,
    CASE
      WHEN @secretsLogged = true OR RLIKE(sub.contextText, '${ARBITRAGE_SQL_SECRET_REGEX}')
      THEN true ELSE false
    END AS secretDetected,
    CASE
      WHEN @paidReferralBounty = true
        OR @endorsementMonetized = true
        OR @usesPopulationRanking = true
        OR @wellbecomingCoupledToReward = true
        OR @storesRawWellbecomingOffDevice = true
        OR @targetsVulnerabilityOrMinors = true
        OR @homophilyDiscount IS NULL
        OR @homophilyDiscount < 0.5
        OR (@monitorCost IS NOT NULL AND (@monitorCost < 0.0 OR @monitorCost >= 0.2))
      THEN 'violated'
      ELSE 'compliant'
    END AS wellbecomingBoundaryStatus,
    CASE
      WHEN @target IS NOT NULL AND sub.measuredValue IS NOT NULL
      THEN ROUND(CAST(@target - sub.measuredValue AS DOUBLE), 4)
      ELSE NULL
    END AS errorValue
  FROM subjects sub
),
evaluated AS (
  SELECT
    m.*,
    CASE
      WHEN m.ageSeconds IS NULL THEN 'unmeasured'
      WHEN m.ageSeconds < 0.0 THEN 'future'
      WHEN m.ageSeconds > ${ARBITRAGE_CYBERNETICS_MAX_OBSERVATION_AGE_SECONDS}.0 THEN 'stale'
      ELSE 'fresh'
    END AS freshnessStatus,
    CASE
      WHEN m.secretDetected = true
        OR m.rowExecution <> 'none'
        OR m.rowExecutionEnabled = true
        OR m.rowRequiresOwner = false
        OR m.wellbecomingBoundaryStatus = 'violated'
        OR @deadband < 0.0
        OR @dampingFactor <= 0.0
        OR @dampingFactor > 1.0
        OR @maxStepDelta <= 0.0
      THEN 'fail-closed-block'
      WHEN @hold = true
        OR @crtChanged = true
        OR m.targetState = 'unmeasured'
        OR m.measuredState = 'unmeasured'
        OR m.delayStepsState = 'unmeasured'
        OR m.loopGainState = 'unmeasured'
        OR m.ageSeconds IS NULL
        OR m.ageSeconds < 0.0
        OR m.ageSeconds > ${ARBITRAGE_CYBERNETICS_MAX_OBSERVATION_AGE_SECONDS}.0
        OR m.stabilityStatus <> 'stable'
        OR m.varietyStatus <> 'sufficient'
      THEN 'hold'
      WHEN ABS(m.errorValue) <= @deadband
      THEN 'no-op-deadband'
      ELSE 'propose-adjust'
    END AS decision
  FROM measured_flags m
)
SELECT
  e.subjectKind,
  e.subjectId,
  e.observedAt,
  e.ageSeconds,
  e.freshnessStatus,
  e.targetState,
  e.measuredState,
  e.delayStepsState,
  e.loopGainState,
  CAST(@target AS DOUBLE) AS targetValue,
  e.measuredValue,
  e.errorValue AS error,
  e.stabilityStatus,
  e.stabilityProduct,
  e.varietyStatus,
  e.secretDetected,
  e.wellbecomingBoundaryStatus,
  e.decision,
  CASE WHEN e.decision IN ('hold', 'fail-closed-block') THEN true ELSE false END AS held,
  CASE
    WHEN e.decision = 'propose-adjust'
    THEN ROUND(CAST(GREATEST(-@maxStepDelta, LEAST(@maxStepDelta, e.errorValue * @loopGain * @dampingFactor)) AS DOUBLE), 4)
    ELSE CAST(0.0 AS DOUBLE)
  END AS proposedDelta,
  0 AS maxStartsProposal,
  true AS preserveFourTrees,
  '${ARBITRAGE_CYBERNETICS_FEEDBACK_SCHEMA}' AS schemaVersion,
  '${ARBITRAGE_CYBERNETICS_FEEDBACK_SCOPE}' AS policyScope,
  '${ARBITRAGE_CYBERNETICS_FEEDBACK_VERSION}' AS policyVersion,
  'none' AS execution,
  false AS executionEnabled,
  true AS requiresOwner,
  true AS proposalOnly,
  false AS grantsAuthority,
  false AS dataEqualsAuthority,
  CONCAT(
    '${ARBITRAGE_CYBERNETICS_FEEDBACK_SCHEMA}|',
    e.subjectKind, '|', e.subjectId, '|',
    COALESCE(CAST(@asOf AS STRING), 'unmeasured'), '|',
    COALESCE(e.observedAt, 'unmeasured'), '|',
    e.targetState, '|', e.measuredState, '|', e.delayStepsState, '|', e.loopGainState, '|',
    e.stabilityStatus, '|', e.varietyStatus, '|', e.wellbecomingBoundaryStatus, '|',
    CASE WHEN e.secretDetected = true THEN 'secret-blocked' ELSE 'secret-clear' END, '|',
    e.decision
  ) AS inputsDigest
FROM evaluated e
ORDER BY e.subjectKind ASC, e.subjectId ASC`;

const COMPUTE_ARBITRAGE_TO_WELLBECOMING_PREVIEW_SQL = `DECLARE
  @q1DonationFloor DOUBLE = NULL,
  @q2RunningCostRatio DOUBLE = NULL,
  @q2ReliefPoolRatio DOUBLE = NULL,
  @realizedNetProfitUsd DOUBLE = NULL,
  @paidReferralBounty BOOLEAN = false,
  @endorsementMonetized BOOLEAN = false,
  @usesPopulationRanking BOOLEAN = false,
  @wellbecomingCoupledToReward BOOLEAN = false,
  @usesLockInExitPenalty BOOLEAN = false,
  @storesRawWellbecomingOffDevice BOOLEAN = false,
  @targetsVulnerabilityOrMinors BOOLEAN = false,
  @homophilyDiscount DOUBLE = 0.5,
  @monitorCost DOUBLE = NULL,
  @outcomeAlignedShareFraction DOUBLE = 0.0;
WITH preview_base AS (
  SELECT
    d.tradeDesignId,
    d.signalId,
    d.asset,
    d.venueId,
    d.execution AS rowExecution,
    d.executionEnabled AS rowExecutionEnabled,
    d.requiresOwner AS rowRequiresOwner,
    (SELECT COUNT(*) FROM DonationIntake) AS donationIntakeCount,
    (SELECT COUNT(*) FROM RevenueAllocation) AS revenueAllocationCount,
    CASE
      WHEN d.quantity IS NULL OR d.limitPrice IS NULL OR s.spreadBps IS NULL
        OR d.feeAssumptionBps IS NULL OR d.slippageAssumptionBps IS NULL
      THEN NULL
      ELSE ROUND(CAST((d.quantity * d.limitPrice) * ((s.spreadBps - d.feeAssumptionBps - d.slippageAssumptionBps) / 10000.0) AS DOUBLE), 6)
    END AS paperNetEdgeUsd,
    CASE WHEN @q1DonationFloor IS NOT NULL AND @q1DonationFloor >= 0.0 THEN true ELSE false END AS q1Present,
    CASE
      WHEN @q2RunningCostRatio IS NOT NULL AND @q2ReliefPoolRatio IS NOT NULL
        AND @q2RunningCostRatio >= 0.0 AND @q2ReliefPoolRatio >= 0.0
        AND ABS((@q2RunningCostRatio + @q2ReliefPoolRatio) - 1.0) <= 0.000001
      THEN true ELSE false
    END AS q2Valid,
    CASE
      WHEN @monitorCost IS NOT NULL AND @monitorCost >= 0.0 AND @monitorCost < ${ARBITRAGE_WELLBECOMING_MONITORING_COST_MAX_EXCLUSIVE}
      THEN true ELSE false
    END AS monitoringCostViable,
    CASE
      WHEN @paidReferralBounty = true
        OR @endorsementMonetized = true
        OR @usesPopulationRanking = true
        OR @wellbecomingCoupledToReward = true
        OR @usesLockInExitPenalty = true
        OR @storesRawWellbecomingOffDevice = true
        OR @targetsVulnerabilityOrMinors = true
        OR @homophilyDiscount IS NULL
        OR @homophilyDiscount < ${ARBITRAGE_WELLBECOMING_HOMOPHILY_DISCOUNT_MIN}
        OR (@monitorCost IS NOT NULL AND (@monitorCost < 0.0 OR @monitorCost >= ${ARBITRAGE_WELLBECOMING_MONITORING_COST_MAX_EXCLUSIVE}))
        OR (@outcomeAlignedShareFraction > 0.0 AND (@monitorCost IS NULL OR @monitorCost >= ${ARBITRAGE_WELLBECOMING_MONITORING_COST_MAX_EXCLUSIVE}))
        OR d.execution <> 'none'
        OR d.executionEnabled = true
        OR d.requiresOwner = false
        OR (@q2RunningCostRatio IS NOT NULL AND @q2ReliefPoolRatio IS NOT NULL
          AND (ABS((@q2RunningCostRatio + @q2ReliefPoolRatio) - 1.0) > 0.000001 OR @q2RunningCostRatio < 0.0 OR @q2ReliefPoolRatio < 0.0))
        OR (@q1DonationFloor IS NOT NULL AND @q1DonationFloor < 0.0)
      THEN true ELSE false
    END AS guardrailBlocked
  FROM TradeDesign d
  LEFT JOIN ArbitrageSignal s ON s.signalId = d.signalId
),
computed AS (
  SELECT
    b.*,
    CASE WHEN b.guardrailBlocked = true THEN 'blocked' ELSE 'compliant' END AS guardrailStatus,
    CASE
      WHEN b.guardrailBlocked = false
        AND b.q1Present = true
        AND b.q2Valid = true
        AND @realizedNetProfitUsd IS NOT NULL
        AND @realizedNetProfitUsd > 0.0
        AND @realizedNetProfitUsd >= @q1DonationFloor
      THEN true ELSE false
    END AS allocationsComputable
  FROM preview_base b
)
SELECT
  c.tradeDesignId,
  c.signalId,
  c.asset,
  c.venueId,
  c.paperNetEdgeUsd,
  CAST(@realizedNetProfitUsd AS DOUBLE) AS realizedNetProfitUsd,
  CAST(@q1DonationFloor AS DOUBLE) AS q1DonationFloor,
  CAST(@q2RunningCostRatio AS DOUBLE) AS q2RunningCostRatio,
  CAST(@q2ReliefPoolRatio AS DOUBLE) AS q2ReliefPoolRatio,
  c.q1Present,
  c.q2Valid,
  c.donationIntakeCount,
  c.revenueAllocationCount,
  CAST(@homophilyDiscount AS DOUBLE) AS homophilyDiscount,
  CAST(@monitorCost AS DOUBLE) AS monitorCost,
  c.monitoringCostViable,
  c.guardrailStatus,
  CASE
    WHEN c.allocationsComputable = true
    THEN ROUND(CAST(@realizedNetProfitUsd * @q2RunningCostRatio AS DOUBLE), 6)
    ELSE NULL
  END AS runningCostAllocationUsd,
  CASE
    WHEN c.allocationsComputable = true
    THEN ROUND(CAST(@realizedNetProfitUsd * @q2ReliefPoolRatio AS DOUBLE), 6)
    ELSE NULL
  END AS reliefPoolAllocationUsd,
  CASE
    WHEN c.guardrailBlocked = true THEN 'fail-closed-blocked'
    WHEN c.q1Present = false OR c.q2Valid = false OR @realizedNetProfitUsd IS NULL OR @realizedNetProfitUsd <= 0.0 OR @realizedNetProfitUsd < @q1DonationFloor THEN 'owner-decision'
    ELSE 'proposal-only-preview'
  END AS previewStatus,
  CASE
    WHEN c.guardrailBlocked = true THEN 'guardrail-violation'
    WHEN c.q1Present = false AND c.q2Valid = false AND @realizedNetProfitUsd IS NULL THEN 'missing-q1-q2-and-realized-net-profit'
    WHEN c.q1Present = false THEN 'missing-q1-donation-floor'
    WHEN c.q2Valid = false THEN 'missing-q2-allocation-ratio'
    WHEN @realizedNetProfitUsd IS NULL OR @realizedNetProfitUsd <= 0.0 THEN 'missing-or-nonpositive-realized-net-profit'
    WHEN @realizedNetProfitUsd < @q1DonationFloor THEN 'below-q1-donation-floor'
    ELSE 'owner-approval-required'
  END AS ownerReason,
  true AS ownerDecisionRequired,
  'runningCost,reliefPool' AS allowedPurposes,
  'estimation-preview' AS previewLabel,
  '${ARBITRAGE_WELLBECOMING_PREVIEW_SCHEMA}' AS schemaVersion,
  '${ARBITRAGE_WELLBECOMING_SCHEMA}' AS wellbecomingPolicySchema,
  'none' AS execution,
  false AS executionEnabled,
  false AS liveRail,
  true AS requiresOwner,
  true AS proposalOnly,
  false AS grantsAuthority,
  false AS dataEqualsAuthority,
  CONCAT(
    '${ARBITRAGE_WELLBECOMING_PREVIEW_SCHEMA}|',
    c.tradeDesignId, '|',
    COALESCE(CAST(@q1DonationFloor AS STRING), 'null'), '|',
    COALESCE(CAST(@q2RunningCostRatio AS STRING), 'null'), '|',
    COALESCE(CAST(@q2ReliefPoolRatio AS STRING), 'null'), '|',
    COALESCE(CAST(@realizedNetProfitUsd AS STRING), 'null'), '|',
    c.guardrailStatus
  ) AS inputsDigest
FROM computed c
ORDER BY c.tradeDesignId ASC`;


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
    analyzeMarketSpreads: {
      apiName: 'analyzeMarketSpreads', version: '1.0.0',
      description: 'Compute deterministic per venue-pair/asset observed spread, duration and fresh/comparable metrics from landed signals and observations. No future-return prediction and no execution.',
      sql: ANALYZE_MARKET_SPREADS_SQL,
      parameters: {}, output: { type: 'array', subType: { type: 'struct', fields: [] } }, typeReferences: {},
    },
    forecastPaperSpreadPersistence: {
      apiName: 'forecastPaperSpreadPersistence', version: '1.0.0',
      description: 'Estimate paper-only observed spread persistence from duration, observation count and the fresh/comparable ratios. It lists fee and slippage assumptions, returns null when inputs are missing, and is not a price prediction or expected profit.',
      sql: FORECAST_PAPER_SPREAD_PERSISTENCE_SQL,
      parameters: {}, output: { type: 'array', subType: { type: 'struct', fields: [] } }, typeReferences: {},
    },
    computeRecommendationScorecards: {
      apiName: 'computeRecommendationScorecards', version: '1.0.0',
      description: 'Compute DesignDecision-shaped suggestion scorecards using canonical design-default weights. Ties or missing evidence require an owner decision; the result is assessment-only and never grants execution authority.',
      sql: SCORECARD_SQL,
      parameters: {}, output: { type: 'array', subType: { type: 'struct', fields: [] } }, typeReferences: {},
    },
    rankTradeDesignDrafts: {
      apiName: 'rankTradeDesignDrafts', version: '1.0.0',
      description: 'Rank TradeDesign drafts by the deterministic ontology score. The ordering is a design-review aid only and never authorizes trading.',
      sql: RANK_TRADE_DESIGN_DRAFTS_SQL,
      parameters: {}, output: { type: 'array', subType: { type: 'struct', fields: [] } }, typeReferences: {},
    },
    listRecommendationGateEvidence: {
      apiName: 'listRecommendationGateEvidence', version: '1.0.0',
      description: 'Surface read-only cap, allowlist and kill-switch evidence for scorecard inputs. It never changes or lifts any Phase B gate.',
      sql: RECOMMENDATION_GATE_EVIDENCE_SQL,
      parameters: {}, output: { type: 'array', subType: { type: 'struct', fields: [] } }, typeReferences: {},
    },
    computeTradeRecommendationSuggest: {
      apiName: 'computeTradeRecommendationSuggest', version: '1.0.0',
      description: 'Return a design-only suggestion for owner review from the ontology scorecard. It is labelled estimation, execution is none, requiresOwner is true and it never authorizes trading.',
      sql: TRADE_RECOMMENDATION_SQL,
      parameters: {}, output: { type: 'array', subType: { type: 'struct', fields: [] } }, typeReferences: {},
    },
    listArbitrageStrategies: {
      apiName: 'listArbitrageStrategies', version: '1.0.0',
      description: 'List registered multi-strategy arbitrage catalog rows with data availability, missing evidence and static no-execution guardrails. Catalog registration never authorizes trading.',
      sql: LIST_STRATEGIES_SQL,
      parameters: {}, output: { type: 'array', subType: { type: 'struct', fields: [] } }, typeReferences: {},
    },
    evaluatePaperStrategyViability: {
      apiName: 'evaluatePaperStrategyViability', version: '1.0.0',
      description: 'Evaluate paper-stage strategy viability separately from Phase B live activation gates. The paper hypothesis score is proposal-only, returns null when required evidence is missing, and never grants execution permission. Phase B status is a read-only reference.',
      sql: PAPER_EVALUATE_SQL,
      parameters: {}, output: { type: 'array', subType: { type: 'struct', fields: [] } }, typeReferences: {},
    },
    compareArbitrageStrategies: {
      apiName: 'compareArbitrageStrategies', version: '1.0.0',
      description: 'Rank catalog strategies deterministically by the paper hypothesis score under canonical design-default weights. Callers cannot override weights; null scores sort last and never grant authority.',
      sql: PAPER_COMPARE_SQL,
      parameters: {}, output: { type: 'array', subType: { type: 'struct', fields: [] } }, typeReferences: {},
    },
    evaluateArbitrageFeedback: {
      apiName: 'evaluateArbitrageFeedback', version: '1.0.0',
      description: 'Evaluate ArbitrageStrategy and ArbitrageSignal rows under awai.cybernetics-feedback.v1 (JUN-1876), JUN-1250 stability, AWAI-4546 G2/G3/G8 + ADR-0022 boundaries, and ADR-0093 secret checks. Read-only, deterministic, proposal-only, execution disabled.',
      sql: EVALUATE_ARBITRAGE_FEEDBACK_SQL,
      parameters: {
        asOf: { kind: 'scalar', type: 'STRING', required: false, dataType: { type: 'string' } },
        observedAt: { kind: 'scalar', type: 'STRING', required: false, dataType: { type: 'string' } },
        target: { kind: 'scalar', type: 'DOUBLE', required: false, dataType: { type: 'double' } },
        measured: { kind: 'scalar', type: 'DOUBLE', required: false, dataType: { type: 'double' } },
        delaySteps: { kind: 'scalar', type: 'DOUBLE', required: false, dataType: { type: 'double' } },
        loopGain: { kind: 'scalar', type: 'DOUBLE', required: false, dataType: { type: 'double' } },
        polarity: { kind: 'scalar', type: 'STRING', required: false, dataType: { type: 'string' } },
        deadband: { kind: 'scalar', type: 'DOUBLE', required: false, dataType: { type: 'double' } },
        dampingFactor: { kind: 'scalar', type: 'DOUBLE', required: false, dataType: { type: 'double' } },
        maxStepDelta: { kind: 'scalar', type: 'DOUBLE', required: false, dataType: { type: 'double' } },
        controllerActions: { kind: 'scalar', type: 'INTEGER', required: false, dataType: { type: 'integer' } },
        disturbanceClasses: { kind: 'scalar', type: 'INTEGER', required: false, dataType: { type: 'integer' } },
        hold: { kind: 'scalar', type: 'BOOLEAN', required: false, dataType: { type: 'boolean' } },
        crtChanged: { kind: 'scalar', type: 'BOOLEAN', required: false, dataType: { type: 'boolean' } },
        paidReferralBounty: { kind: 'scalar', type: 'BOOLEAN', required: false, dataType: { type: 'boolean' } },
        endorsementMonetized: { kind: 'scalar', type: 'BOOLEAN', required: false, dataType: { type: 'boolean' } },
        usesPopulationRanking: { kind: 'scalar', type: 'BOOLEAN', required: false, dataType: { type: 'boolean' } },
        wellbecomingCoupledToReward: { kind: 'scalar', type: 'BOOLEAN', required: false, dataType: { type: 'boolean' } },
        storesRawWellbecomingOffDevice: { kind: 'scalar', type: 'BOOLEAN', required: false, dataType: { type: 'boolean' } },
        targetsVulnerabilityOrMinors: { kind: 'scalar', type: 'BOOLEAN', required: false, dataType: { type: 'boolean' } },
        homophilyDiscount: { kind: 'scalar', type: 'DOUBLE', required: false, dataType: { type: 'double' } },
        monitorCost: { kind: 'scalar', type: 'DOUBLE', required: false, dataType: { type: 'double' } },
        secretsLogged: { kind: 'scalar', type: 'BOOLEAN', required: false, dataType: { type: 'boolean' } },
      },
      output: { type: 'array', subType: { type: 'struct', fields: [] } }, typeReferences: {},
    },
    computeArbitrageToWellbecomingPreview: {
      apiName: 'computeArbitrageToWellbecomingPreview', version: '1.0.0',
      description: 'Preview ADR 0033 runningCost/reliefPool allocation from arbitrage net edge under AWAI-4546 and ADR-0022 guardrails. Missing Q1/Q2 or realized net profit keeps allocations null and routes to owner-decision; execution stays disabled.',
      sql: COMPUTE_ARBITRAGE_TO_WELLBECOMING_PREVIEW_SQL,
      parameters: {
        q1DonationFloor: { kind: 'scalar', type: 'DOUBLE', required: false, dataType: { type: 'double' } },
        q2RunningCostRatio: { kind: 'scalar', type: 'DOUBLE', required: false, dataType: { type: 'double' } },
        q2ReliefPoolRatio: { kind: 'scalar', type: 'DOUBLE', required: false, dataType: { type: 'double' } },
        realizedNetProfitUsd: { kind: 'scalar', type: 'DOUBLE', required: false, dataType: { type: 'double' } },
        paidReferralBounty: { kind: 'scalar', type: 'BOOLEAN', required: false, dataType: { type: 'boolean' } },
        endorsementMonetized: { kind: 'scalar', type: 'BOOLEAN', required: false, dataType: { type: 'boolean' } },
        usesPopulationRanking: { kind: 'scalar', type: 'BOOLEAN', required: false, dataType: { type: 'boolean' } },
        wellbecomingCoupledToReward: { kind: 'scalar', type: 'BOOLEAN', required: false, dataType: { type: 'boolean' } },
        usesLockInExitPenalty: { kind: 'scalar', type: 'BOOLEAN', required: false, dataType: { type: 'boolean' } },
        storesRawWellbecomingOffDevice: { kind: 'scalar', type: 'BOOLEAN', required: false, dataType: { type: 'boolean' } },
        targetsVulnerabilityOrMinors: { kind: 'scalar', type: 'BOOLEAN', required: false, dataType: { type: 'boolean' } },
        homophilyDiscount: { kind: 'scalar', type: 'DOUBLE', required: false, dataType: { type: 'double' } },
        monitorCost: { kind: 'scalar', type: 'DOUBLE', required: false, dataType: { type: 'double' } },
        outcomeAlignedShareFraction: { kind: 'scalar', type: 'DOUBLE', required: false, dataType: { type: 'double' } },
      },
      output: { type: 'array', subType: { type: 'struct', fields: [] } }, typeReferences: {},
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

/** AWAI-4610 static guards for the strategy catalog and paper viability. */
export function assertStrategyGuardrails(model: OntologyModel = arbitrageTradeModel()) {
  if (ARBITRAGE_STRATEGY_GUARDRAILS.executionEnabled !== false || ARBITRAGE_STRATEGY_GUARDRAILS.execution !== 'none') {
    throw new Error('arbitrage-trade: strategy execution must remain disabled');
  }
  if (ARBITRAGE_STRATEGY_GUARDRAILS.requiresOwner !== true || ARBITRAGE_STRATEGY_GUARDRAILS.proposalOnly !== true || ARBITRAGE_STRATEGY_GUARDRAILS.executionPermission !== false) {
    throw new Error('arbitrage-trade: strategy owner/proposal guards drifted');
  }
  if (ARBITRAGE_STRATEGY_GUARDRAILS.paperScoreExcludesPhaseBGates !== true || ARBITRAGE_STRATEGY_GUARDRAILS.missingEvidenceStaysNull !== true) {
    throw new Error('arbitrage-trade: paper viability must exclude Phase B gates and keep missing evidence null');
  }
  if (ARBITRAGE_STRATEGY_CATALOG.length !== 8) throw new Error('arbitrage-trade: strategy catalog must hold 8 strategies');
  if (ARBITRAGE_STRATEGY_CATALOG.map((entry) => entry.strategyId).join(',') !== ARBITRAGE_STRATEGY_IDS.join(',')) {
    throw new Error('arbitrage-trade: strategy catalog ids drifted');
  }
  const type = model.objectTypes.ArbitrageStrategy;
  if (!type) throw new Error('arbitrage-trade: ArbitrageStrategy object type is missing');
  for (const field of ['strategyId', 'strategyClass', 'requiredDataKinds', 'dataAvailability', 'knownFrictionModel', 'missingEvidenceFields', 'execution', 'executionEnabled', 'requiresOwner']) {
    if (!type.properties[field]) throw new Error('arbitrage-trade: ArbitrageStrategy.' + field + ' is missing');
  }
  const action = model.actionTypes['record-arbitrage-strategy'];
  if (!action) throw new Error('arbitrage-trade: record-arbitrage-strategy action is missing');
  for (const guard of ['execution', 'executionEnabled', 'requiresOwner', 'paperHypothesisScore', 'executionPermission', 'weights', 'criteriaWeights']) {
    if (action.parameters[guard]) throw new Error('arbitrage-trade: record-arbitrage-strategy exposes ' + guard + ' as an override parameter');
  }
  const rules = action.rules[0].propertyValues;
  if (rules.execution?.value !== 'none' || rules.executionEnabled?.value !== false || rules.requiresOwner?.value !== true) {
    throw new Error('arbitrage-trade: record-arbitrage-strategy must keep static no-execution guards');
  }
  if (action.parameters.strategyClass?.allowedValues?.join(',') !== ARBITRAGE_STRATEGY_CLASSES.join(',')) {
    throw new Error('arbitrage-trade: strategyClass closed values drifted');
  }
  if (action.parameters.dataAvailability?.allowedValues?.join(',') !== ARBITRAGE_STRATEGY_DATA_AVAILABILITIES.join(',')) {
    throw new Error('arbitrage-trade: dataAvailability closed values drifted');
  }
}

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
  assertRecommendationGuardrails(model);
  assertStrategyGuardrails(model);
  assertCyberneticsWellbecomingGuardrails();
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

/** AWAI-4567 static guards for analysis, paper forecast and recommendation/suggest. */
export function assertRecommendationGuardrails(model: OntologyModel = arbitrageTradeModel()) {
  if (ARBITRAGE_MARKET_ANALYSIS_GUARDRAILS.executionEnabled !== false || ARBITRAGE_MARKET_ANALYSIS_GUARDRAILS.execution !== 'none') {
    throw new Error('arbitrage-trade: market analysis execution must remain disabled');
  }
  if (ARBITRAGE_RECOMMENDATION_GUARDRAILS.executionEnabled !== false || ARBITRAGE_RECOMMENDATION_GUARDRAILS.execution !== 'none') {
    throw new Error('arbitrage-trade: recommendation execution must remain disabled');
  }
  if (ARBITRAGE_RECOMMENDATION_GUARDRAILS.recommendationRequiresOwner !== true || ARBITRAGE_RECOMMENDATION_GUARDRAILS.scoreNeverGrantsAuthority !== true) {
    throw new Error('arbitrage-trade: recommendation owner/authority guards drifted');
  }
  if (ARBITRAGE_DESIGN_CRITERIA_VERSION !== 'design-default@2026-12-18.2' || ARBITRAGE_DESIGN_WEIGHTS_DIGEST !== '01c099e10191e4a805e9d2dddcbddea6e4a1c3ea5606c1d41c00b82f3a0bd859') {
    throw new Error('arbitrage-trade: canonical DesignDecision weights drifted');
  }
  if (ARBITRAGE_DESIGN_CRITERIA.map((criterion) => `${criterion.id}:${criterion.weight}`).join(',') !== 'verified-goal-throughput:4,reversibility:3,canonical-source-alignment:3,impact-containment:2,operational-simplicity:1,cost-performance:3') {
    throw new Error('arbitrage-trade: canonical DesignDecision criteria drifted');
  }
  for (const name of ['MarketAnalysis', 'PaperSpreadForecast', 'RecommendationScorecard', 'RecommendationGateEvidence', 'TradeRecommendation']) {
    const type = model.objectTypes[name];
    if (!type) throw new Error(`arbitrage-trade: ${name} object type is missing`);
    if (!type.properties.execution || !type.properties.executionEnabled || !type.properties.requiresOwner) {
      throw new Error(`arbitrage-trade: ${name} must carry execution, executionEnabled and requiresOwner guards`);
    }
  }
  for (const name of ['record-market-analysis', 'record-paper-spread-forecast', 'record-recommendation-scorecard', 'record-recommendation-gate-evidence', 'record-trade-recommendation']) {
    const action = model.actionTypes[name];
    if (!action) throw new Error(`arbitrage-trade: ${name} action is missing`);
    for (const guard of ['execution', 'executionEnabled', 'requiresOwner', 'grantsAuthority']) {
      if (action.parameters[guard]) throw new Error(`arbitrage-trade: ${name} exposes ${guard} as an override parameter`);
    }
    const rules = action.rules[0].propertyValues;
    if (rules.execution?.value !== 'none' || rules.executionEnabled?.value !== false || rules.requiresOwner?.value !== true) {
      throw new Error(`arbitrage-trade: ${name} must keep static no-execution guards`);
    }
  }
}

assertArbitrageGuardrails();

// ---------------------------------------------------------------------------
// AWAI-4719: Deterministic Cybernetics Feedback (awai.cybernetics-feedback.v1,
// JUN-1876) and AWAI-4546 Wellbecoming Preview evaluators + SQL wrappers.
// ---------------------------------------------------------------------------

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']';
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return '{' + entries.map(([k, v]) => JSON.stringify(k) + ':' + stableJson(v)).join(',') + '}';
}

function sha256Prefixed(input: string): string {
  return `sha256:${createHash('sha256').update(input).digest('hex')}`;
}

const SECRET_PATTERNS: readonly RegExp[] = Object.freeze([
  /\bsk-[A-Za-z0-9]{16,}\b/,
  /\bghp_[A-Za-z0-9]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bBearer\s+[A-Za-z0-9._-]{16,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]+/,
  /\b(?:api_key|secret_key|private_key|password)\s*[:=]\s*\S+/i,
]);

export function containsSecretPattern(text: string): boolean {
  if (!text) return false;
  return SECRET_PATTERNS.some((pattern) => pattern.test(text));
}

const round4 = (n: number): number => {
  const r = Math.round(n * 10_000) / 10_000;
  return r === 0 ? 0 : r;
};
const round6 = (n: number): number => {
  const r = Math.round(n * 1_000_000) / 1_000_000;
  return r === 0 ? 0 : r;
};
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isNonNegInt = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const encodeNumForDigest = (v: unknown): unknown => {
  if (v === undefined) return 'unmeasured:missing';
  if (v === null) return 'unmeasured:null';
  if (typeof v === 'number' && !Number.isFinite(v)) return `unmeasured:${String(v)}`;
  return v;
};
const ISO_WITH_TZ_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

export type ArbitrageFeedbackVsmLayer = (typeof ARBITRAGE_CYBERNETICS_VSM_LAYERS)[number];
export type ArbitrageFeedbackDecision = (typeof ARBITRAGE_CYBERNETICS_DECISIONS)[number];
export type ArbitrageFeedbackInput = {
  subjectId: string;
  subjectKind?: 'strategy' | 'signal' | string;
  observedAt?: string | null;
  asOf?: string | null;
  vsmLayer?: ArbitrageFeedbackVsmLayer;
  actorLayer?: ArbitrageFeedbackVsmLayer;
  target?: number | null;
  measured?: number | null;
  delaySteps?: number | null;
  loopGain?: number | null;
  polarity?: 'balancing' | 'reinforcing' | 'non-balancing' | 'unknown';
  deadband?: number;
  dampingFactor?: number;
  maxStepDelta?: number;
  hysteresisBand?: number;
  priorActuating?: boolean;
  controllerActions?: number | null;
  disturbanceClasses?: number | null;
  hold?: boolean;
  crtChanged?: boolean;
  clearsValidFourTreeRecords?: boolean;
  secretsLogged?: boolean;
  mutatesPort8788?: boolean;
  ownedOrgScope?: boolean;
  evidenceRef?: string | null;
  contextText?: string | null;
  paidReferralBounty?: boolean;
  endorsementMonetized?: boolean;
  usesPopulationRanking?: boolean;
  wellbecomingCoupledToReward?: boolean;
  storesRawWellbecomingOffDevice?: boolean;
  targetsVulnerabilityOrMinors?: boolean;
  homophilyDiscount?: number | null;
  monitorCost?: number | null;
  fieldNames?: readonly string[];
};

export type ArbitrageFeedbackResult = {
  schema: typeof ARBITRAGE_CYBERNETICS_FEEDBACK_SCHEMA;
  scope: typeof ARBITRAGE_CYBERNETICS_FEEDBACK_SCOPE;
  version: typeof ARBITRAGE_CYBERNETICS_FEEDBACK_VERSION;
  subjectId: string;
  subjectKind: string;
  vsmLayer: ArbitrageFeedbackVsmLayer;
  actorLayer: ArbitrageFeedbackVsmLayer;
  freshnessStatus: 'fresh' | 'stale' | 'future' | 'unmeasured';
  ageSeconds: number | null;
  measurements: {
    target: 'measured' | 'unmeasured';
    measured: 'measured' | 'unmeasured';
    delaySteps: 'measured' | 'unmeasured';
    loopGain: 'measured' | 'unmeasured';
  };
  unmeasuredFields: string[];
  error: number | null;
  stabilityStatus: 'stable' | 'unverified' | 'unstable-sign' | 'oscillation-risk';
  stabilityProduct: number | null;
  varietyStatus: 'sufficient' | 'insufficient-variety' | 'unverified';
  wellbecomingBoundaryStatus: 'compliant' | 'violated';
  secretDetected: boolean;
  decision: ArbitrageFeedbackDecision;
  held: boolean;
  proposedDelta: number;
  maxStartsProposal: 0;
  preserveFourTrees: true;
  proposalOnly: true;
  grantsAuthority: false;
  dataEqualsAuthority: false;
  execution: 'none';
  executionEnabled: false;
  requiresOwner: true;
  reasons: string[];
  inputsDigest: string;
};

export function evaluateArbitrageFeedback(
  input: ArbitrageFeedbackInput,
  now?: Date,
): ArbitrageFeedbackResult {
  const vsmLayer: ArbitrageFeedbackVsmLayer = input.vsmLayer ?? 'S1-3-operational';
  const actorLayer: ArbitrageFeedbackVsmLayer = input.actorLayer ?? 'S1-3-operational';
  const subjectKind = input.subjectKind ?? 'strategy';
  const polarity = input.polarity ?? 'balancing';
  const deadband = input.deadband ?? 0.01;
  const dampingFactor = input.dampingFactor ?? 0.5;
  const maxStepDelta = input.maxStepDelta ?? 1.0;
  const hysteresisBand = input.hysteresisBand ?? 0;
  const priorActuating = input.priorActuating ?? false;

  const hardBlocks: string[] = [];
  const holdReasons: string[] = [];

  const textToScan = `${input.evidenceRef ?? ''}\n${input.contextText ?? ''}`;
  const secretDetected = input.secretsLogged === true || containsSecretPattern(textToScan);
  if (secretDetected) hardBlocks.push('ADR-0093:secret-pattern-detected');
  if (input.mutatesPort8788 === true) hardBlocks.push('port-8788:mutation-forbidden');
  if (input.ownedOrgScope === false) hardBlocks.push('scope:non-owned-org-forbidden');
  if (input.clearsValidFourTreeRecords === true) hardBlocks.push('gate:cannot-clear-valid-four-tree-records');
  if (!isFiniteNum(deadband) || deadband < 0) hardBlocks.push('bounds:invalid-deadband');
  if (!isFiniteNum(dampingFactor) || dampingFactor <= 0 || dampingFactor > 1) hardBlocks.push('bounds:invalid-damping-factor');
  if (!isFiniteNum(maxStepDelta) || maxStepDelta <= 0) hardBlocks.push('bounds:invalid-max-step-delta');
  if (!isFiniteNum(hysteresisBand) || hysteresisBand < 0) hardBlocks.push('bounds:invalid-hysteresis-band');

  const wbViolations: string[] = [];
  if (input.paidReferralBounty === true) wbViolations.push('ADR-0022:paid-referral-bounty');
  if (input.endorsementMonetized === true) wbViolations.push('ADR-0022:endorsement-monetized');
  if (input.usesPopulationRanking === true) wbViolations.push('AWAI-4546:population-ranking-forbidden');
  if (input.wellbecomingCoupledToReward === true) wbViolations.push('AWAI-4546:wellbecoming-coupled-to-reward');
  if (input.storesRawWellbecomingOffDevice === true) wbViolations.push('AWAI-4546:raw-wellbecoming-off-device');
  if (input.targetsVulnerabilityOrMinors === true) wbViolations.push('AWAI-4546:targets-vulnerability-or-minors');
  const homophily = input.homophilyDiscount === undefined ? ARBITRAGE_WELLBECOMING_HOMOPHILY_DISCOUNT_MIN : input.homophilyDiscount;
  if (!isFiniteNum(homophily) || homophily < ARBITRAGE_WELLBECOMING_HOMOPHILY_DISCOUNT_MIN) {
    wbViolations.push('AWAI-4546:homophily-discount-invalid-or-below-0.50');
  }
  if (input.monitorCost !== undefined && input.monitorCost !== null) {
    if (!isFiniteNum(input.monitorCost) || input.monitorCost < 0 || input.monitorCost >= ARBITRAGE_WELLBECOMING_MONITORING_COST_MAX_EXCLUSIVE) {
      wbViolations.push('AWAI-4546:monitoring-cost-invalid-or-not-below-0.20');
    }
  }
  for (const fieldName of input.fieldNames ?? []) {
    const lower = String(fieldName).toLowerCase();
    for (const token of ARBITRAGE_WELLBECOMING_FORBIDDEN_FIELD_TOKENS) {
      if (lower.includes(token)) {
        wbViolations.push(`AWAI-4546:forbidden-field-token:${token}`);
        break;
      }
    }
  }
  const wellbecomingBoundaryStatus: 'compliant' | 'violated' = wbViolations.length > 0 ? 'violated' : 'compliant';
  if (wbViolations.length > 0) hardBlocks.push(...wbViolations);

  if (!(ARBITRAGE_CYBERNETICS_VSM_LAYERS as readonly string[]).includes(vsmLayer)
    || !(ARBITRAGE_CYBERNETICS_VSM_LAYERS as readonly string[]).includes(actorLayer)) {
    hardBlocks.push('vsm:invalid-layer');
  } else if (vsmLayer === 'S5-owner-gate') {
    holdReasons.push('vsm:s5-owner-gate-isolated');
  } else if (actorLayer === 'S1-3-operational' && vsmLayer === 'S4-policy-design') {
    holdReasons.push('vsm:s1-3-cannot-modify-s4-policy');
  }

  const measurements = {
    target: isFiniteNum(input.target) ? 'measured' : 'unmeasured',
    measured: isFiniteNum(input.measured) ? 'measured' : 'unmeasured',
    delaySteps: isFiniteNum(input.delaySteps) ? 'measured' : 'unmeasured',
    loopGain: isFiniteNum(input.loopGain) ? 'measured' : 'unmeasured',
  } as const;
  const unmeasuredFields = (Object.keys(measurements) as Array<keyof typeof measurements>)
    .filter((k) => measurements[k] === 'unmeasured');
  if (unmeasuredFields.length > 0) holdReasons.push(`unmeasured:${unmeasuredFields.join(',')}`);

  const error = isFiniteNum(input.target) && isFiniteNum(input.measured)
    ? round4(input.target - input.measured)
    : null;

  let stabilityStatus: 'stable' | 'unverified' | 'unstable-sign' | 'oscillation-risk';
  let stabilityProduct: number | null = null;
  if (polarity === 'reinforcing' || polarity === 'non-balancing') {
    stabilityStatus = 'unstable-sign';
    holdReasons.push('JUN-1250:non-balancing-polarity');
  } else if (isFiniteNum(input.loopGain) && input.loopGain <= 0) {
    stabilityStatus = 'unstable-sign';
    holdReasons.push('JUN-1250:non-positive-loop-gain');
  } else if (!isFiniteNum(input.delaySteps) || !isFiniteNum(input.loopGain) || polarity === 'unknown' || input.delaySteps <= 0) {
    stabilityStatus = 'unverified';
    holdReasons.push('JUN-1250:unmeasured-stability-parameters');
  } else {
    stabilityProduct = round4(input.delaySteps * input.loopGain);
    if (stabilityProduct >= ARBITRAGE_CYBERNETICS_STABILITY_PRODUCT_LIMIT) {
      stabilityStatus = 'oscillation-risk';
      holdReasons.push('JUN-1250:delay-gain-oscillation-risk');
    } else {
      stabilityStatus = 'stable';
    }
  }

  let varietyStatus: 'sufficient' | 'insufficient-variety' | 'unverified';
  if (!isNonNegInt(input.controllerActions) || !isNonNegInt(input.disturbanceClasses)) {
    varietyStatus = 'unverified';
    holdReasons.push('ashby:unmeasured-variety');
  } else if (input.controllerActions < input.disturbanceClasses) {
    varietyStatus = 'insufficient-variety';
    holdReasons.push('ashby:insufficient-variety');
  } else {
    varietyStatus = 'sufficient';
  }

  const refNowMs = now instanceof Date && Number.isFinite(now.getTime())
    ? now.getTime()
    : (typeof input.asOf === 'string' && ISO_WITH_TZ_RE.test(input.asOf) ? Date.parse(input.asOf) : Number.NaN);
  const obsMs = typeof input.observedAt === 'string' && ISO_WITH_TZ_RE.test(input.observedAt)
    ? Date.parse(input.observedAt)
    : Number.NaN;
  let freshnessStatus: 'fresh' | 'stale' | 'future' | 'unmeasured' = 'unmeasured';
  let ageSeconds: number | null = null;
  if (!Number.isFinite(refNowMs) || !Number.isFinite(obsMs)) {
    freshnessStatus = 'unmeasured';
    holdReasons.push('freshness:unmeasured-or-invalid-timestamp');
  } else {
    ageSeconds = round4((refNowMs - obsMs) / 1000);
    if (ageSeconds < 0) {
      freshnessStatus = 'future';
      holdReasons.push('freshness:observation-in-future');
    } else if (ageSeconds > ARBITRAGE_CYBERNETICS_MAX_OBSERVATION_AGE_SECONDS) {
      freshnessStatus = 'stale';
      holdReasons.push('freshness:observation-stale');
    } else {
      freshnessStatus = 'fresh';
    }
  }

  if (input.hold === true) holdReasons.push('gate:hold-active');
  if (input.crtChanged === true) holdReasons.push('gate:crt-changed');

  let decision: ArbitrageFeedbackDecision;
  let proposedDelta = 0;
  let reasons: string[];
  if (hardBlocks.length > 0) {
    decision = 'fail-closed-block';
    reasons = [...hardBlocks, ...holdReasons];
  } else if (holdReasons.length > 0) {
    decision = 'hold';
    reasons = [...holdReasons];
  } else {
    const activeThreshold = priorActuating ? deadband : deadband + hysteresisBand;
    if (Math.abs(error!) <= activeThreshold) {
      decision = 'no-op-deadband';
      reasons = [priorActuating ? 'wiener:within-deadband' : 'wiener:within-deadband-plus-hysteresis'];
    } else {
      const damped = error! * input.loopGain! * dampingFactor;
      proposedDelta = round4(Math.max(-maxStepDelta, Math.min(maxStepDelta, damped)));
      decision = proposedDelta === 0 ? 'no-op-deadband' : 'propose-adjust';
      reasons = ['wiener:bounded-negative-feedback-proposal'];
    }
  }

  // Never include raw evidenceRef or contextText in digest so secrets are never hashed verbatim into logs.
  const inputsDigest = sha256Prefixed(stableJson({
    schema: ARBITRAGE_CYBERNETICS_FEEDBACK_SCHEMA,
    scope: ARBITRAGE_CYBERNETICS_FEEDBACK_SCOPE,
    version: ARBITRAGE_CYBERNETICS_FEEDBACK_VERSION,
    subjectId: input.subjectId,
    subjectKind,
    vsmLayer,
    actorLayer,
    observedAt: input.observedAt ?? null,
    asOf: Number.isFinite(refNowMs) ? new Date(refNowMs).toISOString() : null,
    target: encodeNumForDigest(input.target),
    measured: encodeNumForDigest(input.measured),
    delaySteps: encodeNumForDigest(input.delaySteps),
    loopGain: encodeNumForDigest(input.loopGain),
    polarity,
    deadband: encodeNumForDigest(deadband),
    dampingFactor: encodeNumForDigest(dampingFactor),
    maxStepDelta: encodeNumForDigest(maxStepDelta),
    hysteresisBand: encodeNumForDigest(hysteresisBand),
    priorActuating,
    controllerActions: encodeNumForDigest(input.controllerActions),
    disturbanceClasses: encodeNumForDigest(input.disturbanceClasses),
    hold: input.hold === true,
    crtChanged: input.crtChanged === true,
    secretState: secretDetected ? 'secret-blocked' : 'secret-clear',
    wellbecomingBoundaryStatus,
    decision,
    proposedDelta,
  }));

  return {
    schema: ARBITRAGE_CYBERNETICS_FEEDBACK_SCHEMA,
    scope: ARBITRAGE_CYBERNETICS_FEEDBACK_SCOPE,
    version: ARBITRAGE_CYBERNETICS_FEEDBACK_VERSION,
    subjectId: input.subjectId,
    subjectKind,
    vsmLayer,
    actorLayer,
    freshnessStatus,
    ageSeconds,
    measurements,
    unmeasuredFields,
    error,
    stabilityStatus,
    stabilityProduct,
    varietyStatus,
    wellbecomingBoundaryStatus,
    secretDetected,
    decision,
    held: decision === 'hold' || decision === 'fail-closed-block',
    proposedDelta,
    maxStartsProposal: 0,
    preserveFourTrees: true,
    proposalOnly: true,
    grantsAuthority: false,
    dataEqualsAuthority: false,
    execution: 'none',
    executionEnabled: false,
    requiresOwner: true,
    reasons,
    inputsDigest,
  };
}

export type ArbitrageWellbecomingPreviewInput = {
  tradeDesignId?: string;
  q1DonationFloor?: number | null;
  q2RunningCostRatio?: number | null;
  q2ReliefPoolRatio?: number | null;
  realizedNetProfitUsd?: number | null;
  paidReferralBounty?: boolean;
  endorsementMonetized?: boolean;
  usesPopulationRanking?: boolean;
  wellbecomingCoupledToReward?: boolean;
  usesLockInExitPenalty?: boolean;
  storesRawWellbecomingOffDevice?: boolean;
  targetsVulnerabilityOrMinors?: boolean;
  homophilyDiscount?: number | null;
  monitorCost?: number | null;
  outcomeAlignedShareFraction?: number | null;
  fieldNames?: readonly string[];
};

export type ArbitrageWellbecomingPreviewResult = {
  schema: typeof ARBITRAGE_WELLBECOMING_PREVIEW_SCHEMA;
  wellbecomingPolicySchema: typeof ARBITRAGE_WELLBECOMING_SCHEMA;
  tradeDesignId: string;
  q1DonationFloor: number | null;
  q2RunningCostRatio: number | null;
  q2ReliefPoolRatio: number | null;
  realizedNetProfitUsd: number | null;
  q1Present: boolean;
  q2Valid: boolean;
  homophilyDiscount: number | null;
  monitorCost: number | null;
  monitoringCostViable: boolean;
  guardrailStatus: 'compliant' | 'blocked';
  violations: string[];
  runningCostAllocationUsd: number | null;
  reliefPoolAllocationUsd: number | null;
  previewStatus: 'fail-closed-blocked' | 'owner-decision' | 'proposal-only-preview';
  ownerReason: string;
  ownerDecisionRequired: true;
  allowedPurposes: typeof ARBITRAGE_ALLOCATION_PURPOSES;
  previewLabel: 'estimation-preview';
  proposalOnly: true;
  grantsAuthority: false;
  dataEqualsAuthority: false;
  execution: 'none';
  executionEnabled: false;
  liveRail: false;
  requiresOwner: true;
  inputsDigest: string;
};

export function computeArbitrageToWellbecomingPreview(
  input: ArbitrageWellbecomingPreviewInput = {},
): ArbitrageWellbecomingPreviewResult {
  const tradeDesignId = input.tradeDesignId ?? 'preview:unspecified';
  const violations: string[] = [];

  if (input.paidReferralBounty === true) violations.push('ADR-0022:paid-referral-bounty');
  if (input.endorsementMonetized === true) violations.push('ADR-0022:endorsement-monetized');
  if (input.usesPopulationRanking === true) violations.push('AWAI-4546:population-ranking-forbidden');
  if (input.wellbecomingCoupledToReward === true) violations.push('AWAI-4546:wellbecoming-coupled-to-reward');
  if (input.usesLockInExitPenalty === true) violations.push('AWAI-4546:lock-in-exit-penalty');
  if (input.storesRawWellbecomingOffDevice === true) violations.push('AWAI-4546:raw-wellbecoming-off-device');
  if (input.targetsVulnerabilityOrMinors === true) violations.push('AWAI-4546:targets-vulnerability-or-minors');
  for (const fieldName of input.fieldNames ?? []) {
    const lower = String(fieldName).toLowerCase();
    for (const token of ARBITRAGE_WELLBECOMING_FORBIDDEN_FIELD_TOKENS) {
      if (lower.includes(token)) {
        violations.push(`AWAI-4546:forbidden-field-token:${token}`);
        break;
      }
    }
  }

  const homophilyDiscount = input.homophilyDiscount === undefined ? ARBITRAGE_WELLBECOMING_HOMOPHILY_DISCOUNT_MIN : input.homophilyDiscount;
  if (!isFiniteNum(homophilyDiscount) || homophilyDiscount < ARBITRAGE_WELLBECOMING_HOMOPHILY_DISCOUNT_MIN) {
    violations.push('AWAI-4546:homophily-discount-invalid-or-below-0.50');
  }

  const monitorCost = input.monitorCost ?? null;
  const share = input.outcomeAlignedShareFraction ?? 0;
  const monitoringCostViable = isFiniteNum(monitorCost) && monitorCost >= 0 && monitorCost < ARBITRAGE_WELLBECOMING_MONITORING_COST_MAX_EXCLUSIVE;
  if (monitorCost !== null && !monitoringCostViable) {
    violations.push('AWAI-4546:monitoring-cost-invalid-or-not-below-0.20');
  }
  if (isFiniteNum(share) && share > 0 && !monitoringCostViable) {
    violations.push('AWAI-4546:outcome-aligned-share-requires-monitor-cost-below-0.20');
  }

  const q1DonationFloor = isFiniteNum(input.q1DonationFloor) ? input.q1DonationFloor : null;
  if (q1DonationFloor !== null && q1DonationFloor < 0) violations.push('Q1:negative-donation-floor');
  const q1Present = q1DonationFloor !== null && q1DonationFloor >= 0;

  const q2Running = isFiniteNum(input.q2RunningCostRatio) ? input.q2RunningCostRatio : null;
  const q2Relief = isFiniteNum(input.q2ReliefPoolRatio) ? input.q2ReliefPoolRatio : null;
  const q2SumOk = q2Running !== null && q2Relief !== null
    && q2Running >= 0 && q2Relief >= 0
    && Math.abs((q2Running + q2Relief) - 1.0) <= 0.000001;
  if ((q2Running !== null || q2Relief !== null) && !q2SumOk) {
    violations.push('Q2:ratios-must-be-nonnegative-and-sum-to-1');
  }

  const realizedNetProfitUsd = isFiniteNum(input.realizedNetProfitUsd) ? input.realizedNetProfitUsd : null;
  const guardrailStatus: 'compliant' | 'blocked' = violations.length > 0 ? 'blocked' : 'compliant';

  let runningCostAllocationUsd: number | null = null;
  let reliefPoolAllocationUsd: number | null = null;
  let previewStatus: 'fail-closed-blocked' | 'owner-decision' | 'proposal-only-preview';
  let ownerReason: string;
  if (guardrailStatus === 'blocked') {
    previewStatus = 'fail-closed-blocked';
    ownerReason = 'guardrail-violation';
  } else if (!q1Present && !q2SumOk && realizedNetProfitUsd === null) {
    previewStatus = 'owner-decision';
    ownerReason = 'missing-q1-q2-and-realized-net-profit';
  } else if (!q1Present) {
    previewStatus = 'owner-decision';
    ownerReason = 'missing-q1-donation-floor';
  } else if (!q2SumOk) {
    previewStatus = 'owner-decision';
    ownerReason = 'missing-q2-allocation-ratio';
  } else if (realizedNetProfitUsd === null || realizedNetProfitUsd <= 0) {
    previewStatus = 'owner-decision';
    ownerReason = 'missing-or-nonpositive-realized-net-profit';
  } else if (realizedNetProfitUsd < q1DonationFloor!) {
    previewStatus = 'owner-decision';
    ownerReason = 'below-q1-donation-floor';
  } else {
    runningCostAllocationUsd = round6(realizedNetProfitUsd * q2Running!);
    reliefPoolAllocationUsd = round6(realizedNetProfitUsd * q2Relief!);
    previewStatus = 'proposal-only-preview';
    ownerReason = 'owner-approval-required';
  }

  const inputsDigest = sha256Prefixed(stableJson({
    schema: ARBITRAGE_WELLBECOMING_PREVIEW_SCHEMA,
    wellbecomingPolicySchema: ARBITRAGE_WELLBECOMING_SCHEMA,
    tradeDesignId,
    q1DonationFloor: encodeNumForDigest(q1DonationFloor),
    q2RunningCostRatio: encodeNumForDigest(q2Running),
    q2ReliefPoolRatio: encodeNumForDigest(q2Relief),
    realizedNetProfitUsd: encodeNumForDigest(realizedNetProfitUsd),
    homophilyDiscount: encodeNumForDigest(homophilyDiscount),
    monitorCost: encodeNumForDigest(monitorCost),
    outcomeAlignedShareFraction: encodeNumForDigest(share),
    guardrailStatus,
    violations,
    previewStatus,
    runningCostAllocationUsd,
    reliefPoolAllocationUsd,
  }));

  return {
    schema: ARBITRAGE_WELLBECOMING_PREVIEW_SCHEMA,
    wellbecomingPolicySchema: ARBITRAGE_WELLBECOMING_SCHEMA,
    tradeDesignId,
    q1DonationFloor,
    q2RunningCostRatio: q2Running,
    q2ReliefPoolRatio: q2Relief,
    realizedNetProfitUsd,
    q1Present,
    q2Valid: q2SumOk,
    homophilyDiscount: isFiniteNum(homophilyDiscount) ? homophilyDiscount : null,
    monitorCost: isFiniteNum(monitorCost) ? monitorCost : null,
    monitoringCostViable,
    guardrailStatus,
    violations,
    runningCostAllocationUsd,
    reliefPoolAllocationUsd,
    previewStatus,
    ownerReason,
    ownerDecisionRequired: true,
    allowedPurposes: ARBITRAGE_ALLOCATION_PURPOSES,
    previewLabel: 'estimation-preview',
    proposalOnly: true,
    grantsAuthority: false,
    dataEqualsAuthority: false,
    execution: 'none',
    executionEnabled: false,
    liveRail: false,
    requiresOwner: true,
    inputsDigest,
  };
}

/** Snapshot wrapper for evaluateArbitrageFeedback attaching canonical SHA-256 digest. */
export function evaluateArbitrageFeedbackRows(
  snapshot: OntologySnapshot,
  params: Record<string, unknown> = {},
) {
  const result = executeOntologySqlFunction(snapshot, 'evaluateArbitrageFeedback', params);
  return {
    ...result,
    rows: result.rows.map((row: Record<string, unknown>) => ({
      ...row,
      inputsDigestSha256: sha256Prefixed(String(row.inputsDigest ?? '')),
    })),
  };
}

/** Snapshot wrapper for computeArbitrageToWellbecomingPreview attaching canonical SHA-256 digest. */
export function computeArbitrageToWellbecomingPreviewRows(
  snapshot: OntologySnapshot,
  params: Record<string, unknown> = {},
) {
  const result = executeOntologySqlFunction(snapshot, 'computeArbitrageToWellbecomingPreview', params);
  return {
    ...result,
    rows: result.rows.map((row: Record<string, unknown>) => ({
      ...row,
      inputsDigestSha256: sha256Prefixed(String(row.inputsDigest ?? '')),
    })),
  };
}

/** AWAI-4719 static guards for cybernetics feedback & AWAI-4546 wellbecoming preview. */
export function assertCyberneticsWellbecomingGuardrails() {
  if (
    ARBITRAGE_CYBERNETICS_GUARDRAILS.schema !== 'awai.cybernetics-feedback.v1'
    || ARBITRAGE_CYBERNETICS_GUARDRAILS.proposalOnly !== true
    || ARBITRAGE_CYBERNETICS_GUARDRAILS.grantsAuthority !== false
    || ARBITRAGE_CYBERNETICS_GUARDRAILS.dataEqualsAuthority !== false
    || ARBITRAGE_CYBERNETICS_GUARDRAILS.executionEnabled !== false
    || ARBITRAGE_CYBERNETICS_GUARDRAILS.execution !== 'none'
    || ARBITRAGE_CYBERNETICS_GUARDRAILS.requiresOwner !== true
    || ARBITRAGE_CYBERNETICS_GUARDRAILS.maxStartsWhenHeld !== 0
    || ARBITRAGE_CYBERNETICS_GUARDRAILS.maxObservationAgeSeconds !== 1800
    || ARBITRAGE_CYBERNETICS_GUARDRAILS.stabilityProductLimit !== 1.0
  ) {
    throw new Error('arbitrage-trade: cybernetics feedback guardrails drifted');
  }
  if (
    ARBITRAGE_WELLBECOMING_GUARDRAILS.schema !== 'awai.wellbecoming-network-effect.osdk.v1'
    || ARBITRAGE_WELLBECOMING_GUARDRAILS.proposalOnly !== true
    || ARBITRAGE_WELLBECOMING_GUARDRAILS.grantsAuthority !== false
    || ARBITRAGE_WELLBECOMING_GUARDRAILS.dataEqualsAuthority !== false
    || ARBITRAGE_WELLBECOMING_GUARDRAILS.executionEnabled !== false
    || ARBITRAGE_WELLBECOMING_GUARDRAILS.execution !== 'none'
    || ARBITRAGE_WELLBECOMING_GUARDRAILS.requiresOwner !== true
    || ARBITRAGE_WELLBECOMING_GUARDRAILS.homophilyDiscountMin !== 0.5
    || ARBITRAGE_WELLBECOMING_GUARDRAILS.monitoringCostMaxExclusive !== 0.2
  ) {
    throw new Error('arbitrage-trade: wellbecoming preview guardrails drifted');
  }
  const fns = arbitrageReadOnlyFunctions();
  for (const name of ['evaluateArbitrageFeedback', 'computeArbitrageToWellbecomingPreview'] as const) {
    const def = fns[name];
    if (!def) throw new Error(`arbitrage-trade: ${name} SQL function is missing`);
    for (const forbidden of ['execution', 'executionEnabled', 'requiresOwner', 'proposalOnly', 'grantsAuthority', 'dataEqualsAuthority', 'liveRail']) {
      if (Object.hasOwn(def.parameters, forbidden)) {
        throw new Error(`arbitrage-trade: ${name} exposes forbidden parameter ${forbidden}`);
      }
    }
  }
}

assertArbitrageGuardrails();
