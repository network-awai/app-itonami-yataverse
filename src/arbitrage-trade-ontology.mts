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
} from '../ontology/arbitrage-trade/policy.mts';

export {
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
