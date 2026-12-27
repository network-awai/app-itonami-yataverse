// World Twin Forecast & Negative Feedback Ontology SQL module
// (codex:AWAI-3961 / AWAI-4699 / item:1600).
//
// Data != Authority: every forecast, outcome observation, calibration band
// and negative-feedback proposal is read-only evidence. Proposals are always
// proposalOnly=true, grantsAuthority=false, executionEnabled=false and
// requiresOwner=true. Unscored forecasts keep brierScore=null (never 0).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { datasetSqlTable, type DatasetTable } from './foundry-dataset-tables.mts';
import { buildOntologySnapshot } from './ontology.mts';
import { ontologySqlFunctionMetadata } from './ontology-sql.mts';
import { planEdits, validateAction } from './osdk/actions.mts';
import type { OntologyModel } from './osdk/model.mts';
import type { SqlTable } from './osdk/sql-object-set-tables.mts';
import type { OntologyStore } from './osdk/store.mts';
import {
  WORLD_TWIN_ANCHOR_ISSUES,
  WORLD_TWIN_CALIBRATION_BANDS,
  WORLD_TWIN_CID_REGEX,
  WORLD_TWIN_DOMAINS,
  WORLD_TWIN_EPISTEMIC_STATUSES,
  WORLD_TWIN_FEEDBACK_PROPOSAL_SCHEMA,
  WORLD_TWIN_FORECAST_SCHEMA,
  WORLD_TWIN_GUARDRAILS,
  WORLD_TWIN_MODEL_KINDS,
  WORLD_TWIN_OUTCOME_RESULTS,
  WORLD_TWIN_OUTCOME_SCHEMA,
  WORLD_TWIN_SCOPE,
  WORLD_TWIN_SCORED_BY_REGEX,
  WORLD_TWIN_SCORER_PREFIXES,
  WORLD_TWIN_SHA256_REGEX,
  WORLD_TWIN_SNAPSHOT_SCHEMA,
  WORLD_TWIN_STORAGE_BACKENDS,
} from '../ontology/world-twin-forecast/policy.mts';

export {
  WORLD_TWIN_ANCHOR_ISSUES,
  WORLD_TWIN_CALIBRATION_BANDS,
  WORLD_TWIN_CID_REGEX,
  WORLD_TWIN_DOMAINS,
  WORLD_TWIN_EPISTEMIC_STATUSES,
  WORLD_TWIN_FEEDBACK_PROPOSAL_SCHEMA,
  WORLD_TWIN_FORECAST_SCHEMA,
  WORLD_TWIN_GUARDRAILS,
  WORLD_TWIN_MODEL_KINDS,
  WORLD_TWIN_OUTCOME_RESULTS,
  WORLD_TWIN_OUTCOME_SCHEMA,
  WORLD_TWIN_SCOPE,
  WORLD_TWIN_SCORED_BY_REGEX,
  WORLD_TWIN_SCORER_PREFIXES,
  WORLD_TWIN_SHA256_REGEX,
  WORLD_TWIN_SNAPSHOT_SCHEMA,
  WORLD_TWIN_STORAGE_BACKENDS,
};

export const WORLD_TWIN_FORECAST_ONTOLOGY_ID = 'world-twin-forecast' as const;
export const WORLD_TWIN_FORECAST_ONTOLOGY_RID = 'ri.ontology.yataverse.ontology.world-twin-forecast' as const;

export type WorldTwinObjectName =
  | 'WorldTwinSnapshot'
  | 'TwinForecastRecord'
  | 'TwinOutcomeObservation'
  | 'ForecastErrorFeedbackProposal';

export const WORLD_TWIN_ACTION_NAMES = Object.freeze([
  'ingest-world-twin-snapshot',
  'freeze-twin-forecast',
  'record-twin-outcome',
  'propose-negative-feedback',
] as const);

export type WorldTwinActionName = (typeof WORLD_TWIN_ACTION_NAMES)[number];

export const WORLD_TWIN_LINKS = Object.freeze([
  { apiName: 'snapshot-forecasts', sourceType: 'WorldTwinSnapshot', targetType: 'TwinForecastRecord', foreignKeyProperty: 'snapshotId' },
  { apiName: 'forecast-outcomes', sourceType: 'TwinForecastRecord', targetType: 'TwinOutcomeObservation', foreignKeyProperty: 'forecastId' },
] as const);

function compiledWorldTwinModel(): OntologyModel {
  return JSON.parse(readFileSync(fileURLToPath(new URL('./osdk/fixtures/world-twin-forecast.model.json', import.meta.url)), 'utf8')) as OntologyModel;
}

export function worldTwinForecastModel(): OntologyModel {
  return compiledWorldTwinModel();
}

function datasetType(type: string): string {
  if (type === 'boolean') return 'boolean';
  if (type === 'integer' || type === 'long' || type === 'short' || type === 'byte') return 'integer';
  if (type === 'double' || type === 'float') return 'double';
  if (type === 'timestamp') return 'timestamp';
  return 'string';
}

/** Table/column definitions aligned with DatasetTable's contract. */
export const WORLD_TWIN_TABLES: Readonly<Record<WorldTwinObjectName, DatasetTable>> = Object.freeze(
  Object.fromEntries(Object.entries(worldTwinForecastModel().objectTypes).map(([name, type]) => [name, {
    columns: Object.entries(type.properties).map(([column, property]) => ({ name: column, type: datasetType(property.dataType.type) })),
    rows: [],
  }])) as Record<WorldTwinObjectName, DatasetTable>,
);

export function worldTwinSqlTables(): Record<string, DatasetTable> {
  return Object.fromEntries(Object.entries(WORLD_TWIN_TABLES).map(([name, table]) => [name, {
    columns: table.columns.map((column) => ({ ...column })),
    rows: [],
  }]));
}

export function worldTwinDatasetSqlTables(): Map<string, SqlTable> {
  return new Map(Object.entries(worldTwinSqlTables()).map(([name, table]) => [name.toLowerCase(), datasetSqlTable(name, table)]));
}

export function worldTwinConnectorId(table: WorldTwinObjectName): string {
  return `${WORLD_TWIN_FORECAST_ONTOLOGY_ID}.${table}`;
}

export function worldTwinAllowedSources(tables: readonly WorldTwinObjectName[] = Object.keys(WORLD_TWIN_TABLES) as WorldTwinObjectName[]): string[] {
  return tables.map((table) => worldTwinConnectorId(table));
}

// ── Read-only Ontology SQL Functions ─────────────────────────────────────────

const LIST_SNAPSHOTS_SQL = `DECLARE @domain STRING = 'all';
SELECT
  s.snapshotId,
  s.domain,
  s.sourceId,
  s.sourceUrl,
  s.observedAt,
  s.validFrom,
  s.validTo,
  s.epistemicStatus,
  s.provenanceCid,
  s.sha256Digest,
  s.rowCount,
  s.fullTextBytesHeld,
  s.piiExcluded,
  s.storageBackend,
  CASE
    WHEN s.fullTextBytesHeld = 0
      AND s.piiExcluded = true
      AND s.sha256Digest IS NOT NULL
      AND LENGTH(TRIM(s.sha256Digest)) >= 64
      AND s.storageBackend IN ('backblaze-b2', 'local-fixture')
    THEN true ELSE false
  END AS greenCrossCompliant,
  s.schemaVersion,
  FALSE AS dataEqualsAuthority
FROM WorldTwinSnapshot s
WHERE @domain = 'all' OR s.domain = @domain
ORDER BY s.observedAt DESC, s.snapshotId ASC`;

const LIST_FORECASTS_WITH_OUTCOMES_SQL = `DECLARE @domain STRING = 'all';
SELECT
  f.forecastId,
  f.snapshotId,
  s.domain,
  s.epistemicStatus,
  s.storageBackend,
  f.runId,
  f.question,
  f.modelKind,
  f.horizonDays,
  f.predictedProbability,
  f.predictedValue,
  f.lowerBound,
  f.upperBound,
  f.falsifiersJson,
  f.premisesJson,
  f.seedDigest,
  f.createdAt,
  f.frozen,
  o.outcomeId,
  o.scoredBy,
  CASE
    WHEN o.scoredBy LIKE 'person:%' THEN 'person'
    WHEN o.scoredBy LIKE 'observer:%' THEN 'observer'
    ELSE NULL
  END AS scorerKind,
  COALESCE(o.result, 'open') AS outcomeStatus,
  o.result,
  o.realizedValue,
  o.sourceRef,
  o.sourceDigest,
  o.observedAt AS outcomeObservedAt,
  o.seedReplaced,
  CASE
    WHEN o.result IN ('hit', 'miss') AND o.seedReplaced = false AND f.predictedProbability IS NOT NULL
    THEN ROUND(POWER((f.predictedProbability / 100.0) - CASE WHEN o.result = 'hit' THEN 1.0 ELSE 0.0 END, 2), 6)
    ELSE NULL
  END AS brierContribution,
  CASE
    WHEN o.result IN ('hit', 'miss') AND o.seedReplaced = false AND f.predictedValue IS NOT NULL AND o.realizedValue IS NOT NULL
    THEN ROUND(o.realizedValue - f.predictedValue, 6)
    ELSE NULL
  END AS numericError,
  FALSE AS dataEqualsAuthority
FROM TwinForecastRecord f
LEFT JOIN WorldTwinSnapshot s ON s.snapshotId = f.snapshotId
LEFT JOIN TwinOutcomeObservation o ON o.forecastId = f.forecastId AND o.seedReplaced = false
WHERE f.frozen = true
  AND (@domain = 'all' OR s.domain = @domain)
ORDER BY f.createdAt ASC, f.forecastId ASC, o.outcomeId ASC`;

const COMPUTE_ACCURACY_AND_BRIER_SQL = `DECLARE @domain STRING = 'all';
WITH joined AS (
  SELECT
    f.forecastId,
    f.predictedProbability,
    f.predictedValue,
    o.result,
    o.scoredBy,
    o.realizedValue,
    o.seedReplaced
  FROM TwinForecastRecord f
  LEFT JOIN WorldTwinSnapshot s ON s.snapshotId = f.snapshotId
  LEFT JOIN TwinOutcomeObservation o ON o.forecastId = f.forecastId AND o.seedReplaced = false
  WHERE f.frozen = true
    AND (@domain = 'all' OR s.domain = @domain)
),
agg AS (
  SELECT
    COUNT(*) AS frozenCount,
    COALESCE(SUM(CASE WHEN result IN ('hit', 'miss') THEN 1 ELSE 0 END), 0) AS scoredCount,
    COALESCE(SUM(CASE WHEN result = 'hit' THEN 1 ELSE 0 END), 0) AS hitCount,
    COALESCE(SUM(CASE WHEN result = 'miss' THEN 1 ELSE 0 END), 0) AS missCount,
    COALESCE(SUM(CASE WHEN result = 'cannot-tell' THEN 1 ELSE 0 END), 0) AS cannotTellCount,
    COALESCE(SUM(CASE WHEN result IS NULL THEN 1 ELSE 0 END), 0) AS openCount,
    COALESCE(SUM(CASE WHEN result IN ('hit', 'miss') AND scoredBy LIKE 'person:%' THEN 1 ELSE 0 END), 0) AS personScoredCount,
    COALESCE(SUM(CASE WHEN result IN ('hit', 'miss') AND scoredBy LIKE 'observer:%' THEN 1 ELSE 0 END), 0) AS observerScoredCount,
    COALESCE(SUM(CASE WHEN result IN ('hit', 'miss') AND predictedProbability IS NOT NULL THEN 1 ELSE 0 END), 0) AS brierSampleCount,
    ROUND(AVG(
      CASE
        WHEN result IN ('hit', 'miss') AND predictedProbability IS NOT NULL
        THEN POWER((predictedProbability / 100.0) - CASE WHEN result = 'hit' THEN 1.0 ELSE 0.0 END, 2)
        ELSE NULL
      END
    ), 6) AS brierScore,
    ROUND(AVG(
      CASE
        WHEN result IN ('hit', 'miss') AND predictedProbability IS NOT NULL
        THEN (predictedProbability / 100.0) - CASE WHEN result = 'hit' THEN 1.0 ELSE 0.0 END
        ELSE NULL
      END
    ), 6) AS meanProbabilityBias,
    ROUND(AVG(
      CASE
        WHEN result IN ('hit', 'miss') AND predictedValue IS NOT NULL AND realizedValue IS NOT NULL
        THEN realizedValue - predictedValue
        ELSE NULL
      END
    ), 6) AS meanNumericError
  FROM joined
)
SELECT
  frozenCount,
  scoredCount,
  hitCount,
  missCount,
  cannotTellCount,
  openCount,
  personScoredCount,
  observerScoredCount,
  brierSampleCount,
  CASE WHEN scoredCount = 0 THEN NULL ELSE ROUND(CAST(hitCount AS DOUBLE) / scoredCount, 6) END AS hitRate,
  CASE WHEN brierSampleCount = 0 THEN NULL ELSE brierScore END AS brierScore,
  CASE WHEN brierSampleCount = 0 THEN NULL ELSE meanProbabilityBias END AS meanProbabilityBias,
  meanNumericError,
  COALESCE(
    CASE WHEN brierSampleCount = 0 THEN NULL ELSE meanProbabilityBias END,
    meanNumericError
  ) AS meanError,
  FALSE AS dataEqualsAuthority
FROM agg`;

const BANDS_CTE = `bands AS (
  SELECT '0-20' AS band, 0 AS bandOrder, 0.0 AS bandLower, 20.0 AS bandUpper
  UNION ALL SELECT '20-40' AS band, 1 AS bandOrder, 20.0 AS bandLower, 40.0 AS bandUpper
  UNION ALL SELECT '40-60' AS band, 2 AS bandOrder, 40.0 AS bandLower, 60.0 AS bandUpper
  UNION ALL SELECT '60-80' AS band, 3 AS bandOrder, 60.0 AS bandLower, 80.0 AS bandUpper
  UNION ALL SELECT '80-100' AS band, 4 AS bandOrder, 80.0 AS bandLower, 100.0 AS bandUpper
)`;

const COMPUTE_CALIBRATION_BANDS_SQL = `DECLARE @domain STRING = 'all';
WITH ${BANDS_CTE},
scored AS (
  SELECT
    f.forecastId,
    f.predictedProbability,
    CASE WHEN o.result = 'hit' THEN CAST(1.0 AS DOUBLE) ELSE CAST(0.0 AS DOUBLE) END AS outcomeValue,
    CASE
      WHEN f.predictedProbability >= 0.0 AND f.predictedProbability < 20.0 THEN '0-20'
      WHEN f.predictedProbability >= 20.0 AND f.predictedProbability < 40.0 THEN '20-40'
      WHEN f.predictedProbability >= 40.0 AND f.predictedProbability < 60.0 THEN '40-60'
      WHEN f.predictedProbability >= 60.0 AND f.predictedProbability < 80.0 THEN '60-80'
      WHEN f.predictedProbability >= 80.0 AND f.predictedProbability <= 100.0 THEN '80-100'
      ELSE NULL
    END AS band
  FROM TwinForecastRecord f
  LEFT JOIN WorldTwinSnapshot s ON s.snapshotId = f.snapshotId
  JOIN TwinOutcomeObservation o ON o.forecastId = f.forecastId
  WHERE f.frozen = true
    AND f.predictedProbability IS NOT NULL
    AND o.result IN ('hit', 'miss')
    AND o.seedReplaced = false
    AND (@domain = 'all' OR s.domain = @domain)
)
SELECT
  b.band,
  b.bandOrder,
  COUNT(sc.forecastId) AS count,
  COALESCE(SUM(CASE WHEN sc.outcomeValue = 1.0 THEN 1 ELSE 0 END), 0) AS hitCount,
  COALESCE(SUM(CASE WHEN sc.outcomeValue = 0.0 THEN 1 ELSE 0 END), 0) AS missCount,
  CASE WHEN COUNT(sc.forecastId) = 0 THEN NULL ELSE ROUND(CAST(AVG(sc.predictedProbability / 100.0) AS DOUBLE), 6) END AS meanPredicted,
  CASE WHEN COUNT(sc.forecastId) = 0 THEN NULL ELSE ROUND(CAST(AVG(sc.outcomeValue) AS DOUBLE), 6) END AS realizedRate,
  CASE WHEN COUNT(sc.forecastId) = 0 THEN NULL ELSE ROUND(CAST(AVG((sc.predictedProbability / 100.0) - sc.outcomeValue) AS DOUBLE), 6) END AS bias,
  FALSE AS dataEqualsAuthority
FROM bands b
LEFT JOIN scored sc ON sc.band = b.band
GROUP BY b.band, b.bandOrder
ORDER BY b.bandOrder ASC`;

const DERIVE_NEGATIVE_FEEDBACK_SQL = `DECLARE @scope STRING = '${WORLD_TWIN_SCOPE}', @domain STRING = 'all';
WITH ${BANDS_CTE},
joined AS (
  SELECT
    f.forecastId,
    f.createdAt,
    f.predictedProbability,
    f.predictedValue,
    s.sha256Digest,
    o.result,
    o.realizedValue,
    o.observedAt AS outcomeObservedAt,
    o.seedReplaced,
    CASE
      WHEN f.predictedProbability >= 0.0 AND f.predictedProbability < 20.0 THEN '0-20'
      WHEN f.predictedProbability >= 20.0 AND f.predictedProbability < 40.0 THEN '20-40'
      WHEN f.predictedProbability >= 40.0 AND f.predictedProbability < 60.0 THEN '40-60'
      WHEN f.predictedProbability >= 60.0 AND f.predictedProbability < 80.0 THEN '60-80'
      WHEN f.predictedProbability >= 80.0 AND f.predictedProbability <= 100.0 THEN '80-100'
      ELSE NULL
    END AS band
  FROM TwinForecastRecord f
  LEFT JOIN WorldTwinSnapshot s ON s.snapshotId = f.snapshotId
  LEFT JOIN TwinOutcomeObservation o ON o.forecastId = f.forecastId AND o.seedReplaced = false
  WHERE f.frozen = true
    AND (@domain = 'all' OR s.domain = @domain)
),
summary AS (
  SELECT
    COUNT(*) AS frozenCount,
    COALESCE(SUM(CASE WHEN result IN ('hit', 'miss') THEN 1 ELSE 0 END), 0) AS scoredCount,
    COALESCE(SUM(CASE WHEN result = 'hit' THEN 1 ELSE 0 END), 0) AS hitCount,
    COALESCE(SUM(CASE WHEN result = 'miss' THEN 1 ELSE 0 END), 0) AS missCount,
    COALESCE(SUM(CASE WHEN result = 'cannot-tell' THEN 1 ELSE 0 END), 0) AS cannotTellCount,
    COALESCE(SUM(CASE WHEN result IS NULL THEN 1 ELSE 0 END), 0) AS openCount,
    COALESCE(SUM(CASE WHEN result IN ('hit', 'miss') AND predictedProbability IS NOT NULL THEN 1 ELSE 0 END), 0) AS brierSampleCount,
    ROUND(AVG(
      CASE
        WHEN result IN ('hit', 'miss') AND predictedProbability IS NOT NULL
        THEN POWER((predictedProbability / 100.0) - CASE WHEN result = 'hit' THEN CAST(1.0 AS DOUBLE) ELSE CAST(0.0 AS DOUBLE) END, 2)
        ELSE NULL
      END
    ), 6) AS brierScore,
    ROUND(AVG(
      CASE
        WHEN result IN ('hit', 'miss') AND predictedProbability IS NOT NULL
        THEN (predictedProbability / 100.0) - CASE WHEN result = 'hit' THEN CAST(1.0 AS DOUBLE) ELSE CAST(0.0 AS DOUBLE) END
        ELSE NULL
      END
    ), 6) AS meanProbabilityBias,
    ROUND(AVG(
      CASE
        WHEN result IN ('hit', 'miss') AND predictedValue IS NOT NULL AND realizedValue IS NOT NULL
        THEN realizedValue - predictedValue
        ELSE NULL
      END
    ), 6) AS meanNumericError,
    COALESCE(MAX(outcomeObservedAt), MAX(createdAt)) AS generatedAt,
    COALESCE(MIN(sha256Digest), 'none') AS snapshotDigestRef
  FROM joined
),
band_stats AS (
  SELECT
    b.band,
    COUNT(CASE WHEN j.result IN ('hit', 'miss') AND j.predictedProbability IS NOT NULL THEN 1 END) AS cnt,
    ROUND(CAST(AVG(CASE WHEN j.result IN ('hit', 'miss') AND j.predictedProbability IS NOT NULL THEN j.predictedProbability / 100.0 ELSE NULL END) AS DOUBLE), 6) AS meanPred,
    ROUND(CAST(AVG(CASE WHEN j.result IN ('hit', 'miss') AND j.predictedProbability IS NOT NULL THEN CASE WHEN j.result = 'hit' THEN CAST(1.0 AS DOUBLE) ELSE CAST(0.0 AS DOUBLE) END ELSE NULL END) AS DOUBLE), 6) AS realRate,
    ROUND(CAST(AVG(CASE WHEN j.result IN ('hit', 'miss') AND j.predictedProbability IS NOT NULL THEN (j.predictedProbability / 100.0) - CASE WHEN j.result = 'hit' THEN CAST(1.0 AS DOUBLE) ELSE CAST(0.0 AS DOUBLE) END ELSE NULL END) AS DOUBLE), 6) AS bias
  FROM bands b
  LEFT JOIN joined j ON j.band = b.band
  GROUP BY b.band
),
band_pivot AS (
  SELECT
    COALESCE(SUM(CASE WHEN band = '0-20' THEN cnt ELSE 0 END), 0) AS c0,
    MAX(CASE WHEN band = '0-20' THEN meanPred ELSE NULL END) AS m0,
    MAX(CASE WHEN band = '0-20' THEN realRate ELSE NULL END) AS r0,
    MAX(CASE WHEN band = '0-20' THEN bias ELSE NULL END) AS b0,
    COALESCE(SUM(CASE WHEN band = '20-40' THEN cnt ELSE 0 END), 0) AS c1,
    MAX(CASE WHEN band = '20-40' THEN meanPred ELSE NULL END) AS m1,
    MAX(CASE WHEN band = '20-40' THEN realRate ELSE NULL END) AS r1,
    MAX(CASE WHEN band = '20-40' THEN bias ELSE NULL END) AS b1,
    COALESCE(SUM(CASE WHEN band = '40-60' THEN cnt ELSE 0 END), 0) AS c2,
    MAX(CASE WHEN band = '40-60' THEN meanPred ELSE NULL END) AS m2,
    MAX(CASE WHEN band = '40-60' THEN realRate ELSE NULL END) AS r2,
    MAX(CASE WHEN band = '40-60' THEN bias ELSE NULL END) AS b2,
    COALESCE(SUM(CASE WHEN band = '60-80' THEN cnt ELSE 0 END), 0) AS c3,
    MAX(CASE WHEN band = '60-80' THEN meanPred ELSE NULL END) AS m3,
    MAX(CASE WHEN band = '60-80' THEN realRate ELSE NULL END) AS r3,
    MAX(CASE WHEN band = '60-80' THEN bias ELSE NULL END) AS b3,
    COALESCE(SUM(CASE WHEN band = '80-100' THEN cnt ELSE 0 END), 0) AS c4,
    MAX(CASE WHEN band = '80-100' THEN meanPred ELSE NULL END) AS m4,
    MAX(CASE WHEN band = '80-100' THEN realRate ELSE NULL END) AS r4,
    MAX(CASE WHEN band = '80-100' THEN bias ELSE NULL END) AS b4
  FROM band_stats
)
SELECT
  CONCAT('feedback:', @scope, ':', @domain) AS proposalId,
  @scope AS scope,
  @domain AS domain,
  s.generatedAt,
  s.snapshotDigestRef,
  s.frozenCount,
  s.scoredCount,
  s.hitCount,
  s.missCount,
  s.cannotTellCount,
  s.openCount,
  CASE WHEN s.brierSampleCount = 0 THEN NULL ELSE s.brierScore END AS brierScore,
  CONCAT(
    '{"0-20":{"count":', CAST(p.c0 AS STRING), ',"meanPredicted":', COALESCE(CAST(p.m0 AS STRING), 'null'), ',"realizedRate":', COALESCE(CAST(p.r0 AS STRING), 'null'), ',"bias":', COALESCE(CAST(p.b0 AS STRING), 'null'), '},',
    '"20-40":{"count":', CAST(p.c1 AS STRING), ',"meanPredicted":', COALESCE(CAST(p.m1 AS STRING), 'null'), ',"realizedRate":', COALESCE(CAST(p.r1 AS STRING), 'null'), ',"bias":', COALESCE(CAST(p.b1 AS STRING), 'null'), '},',
    '"40-60":{"count":', CAST(p.c2 AS STRING), ',"meanPredicted":', COALESCE(CAST(p.m2 AS STRING), 'null'), ',"realizedRate":', COALESCE(CAST(p.r2 AS STRING), 'null'), ',"bias":', COALESCE(CAST(p.b2 AS STRING), 'null'), '},',
    '"60-80":{"count":', CAST(p.c3 AS STRING), ',"meanPredicted":', COALESCE(CAST(p.m3 AS STRING), 'null'), ',"realizedRate":', COALESCE(CAST(p.r3 AS STRING), 'null'), ',"bias":', COALESCE(CAST(p.b3 AS STRING), 'null'), '},',
    '"80-100":{"count":', CAST(p.c4 AS STRING), ',"meanPredicted":', COALESCE(CAST(p.m4 AS STRING), 'null'), ',"realizedRate":', COALESCE(CAST(p.r4 AS STRING), 'null'), ',"bias":', COALESCE(CAST(p.b4 AS STRING), 'null'), '}}'
  ) AS calibrationBiasJson,
  COALESCE(
    CASE WHEN s.brierSampleCount = 0 THEN NULL ELSE s.meanProbabilityBias END,
    s.meanNumericError
  ) AS meanError,
  CASE
    WHEN s.scoredCount = 0 THEN 'hold-await-outcomes:no-scored-forecasts'
    WHEN s.brierSampleCount > 0 AND s.brierScore > 0.25 THEN 'propose-recalibration:review-overconfidence-and-priors'
    WHEN s.missCount > s.hitCount THEN 'propose-premise-audit:misses-exceed-hits'
    ELSE 'maintain-baseline-continue-monitoring'
  END AS recommendedAction,
  CONCAT(
    'world-twin-feedback.v1|', @scope, '|', @domain, '|',
    CAST(s.frozenCount AS STRING), '|', CAST(s.scoredCount AS STRING), '|',
    CAST(s.missCount AS STRING), '|', CAST(s.openCount AS STRING), '|',
    COALESCE(CAST(CASE WHEN s.brierSampleCount = 0 THEN NULL ELSE s.brierScore END AS STRING), 'null'), '|',
    COALESCE(s.snapshotDigestRef, 'none')
  ) AS inputsDigest,
  true AS proposalOnly,
  false AS grantsAuthority,
  false AS executionEnabled,
  true AS requiresOwner,
  FALSE AS dataEqualsAuthority,
  '${WORLD_TWIN_FEEDBACK_PROPOSAL_SCHEMA}' AS schemaVersion
FROM summary s
CROSS JOIN band_pivot p`;

export function worldTwinReadOnlyFunctions() {
  return Object.freeze({
    listWorldTwinSnapshots: {
      apiName: 'listWorldTwinSnapshots',
      version: '1.0.0',
      description: 'List world twin snapshots with Green-Cross compliance flags (fullTextBytesHeld=0, piiExcluded=true, Backblaze B2 or local-fixture).',
      sql: LIST_SNAPSHOTS_SQL,
      parameters: { domain: { kind: 'scalar', type: 'STRING', required: false, dataType: { type: 'string' } } },
      output: { type: 'array', subType: { type: 'struct', fields: [] } },
      typeReferences: {},
    },
    listTwinForecastsWithOutcomes: {
      apiName: 'listTwinForecastsWithOutcomes',
      version: '1.0.0',
      description: 'List ALL frozen forecasts joined with outcomes, retaining every miss, cannot-tell and unscored open forecast (shown === frozen).',
      sql: LIST_FORECASTS_WITH_OUTCOMES_SQL,
      parameters: { domain: { kind: 'scalar', type: 'STRING', required: false, dataType: { type: 'string' } } },
      output: { type: 'array', subType: { type: 'struct', fields: [] } },
      typeReferences: {},
    },
    computeForecastAccuracyAndBrier: {
      apiName: 'computeForecastAccuracyAndBrier',
      version: '1.0.0',
      description: 'Compute accuracy counts, hitRate, Brier score and mean error. Returns null (never 0) when scoredCount or brierSampleCount is 0.',
      sql: COMPUTE_ACCURACY_AND_BRIER_SQL,
      parameters: { domain: { kind: 'scalar', type: 'STRING', required: false, dataType: { type: 'string' } } },
      output: { type: 'array', subType: { type: 'struct', fields: [] } },
      typeReferences: {},
    },
    computeCalibrationBands: {
      apiName: 'computeCalibrationBands',
      version: '1.0.0',
      description: 'Compute 5 probability calibration bands (0-20, 20-40, 40-60, 60-80, 80-100) with count, meanPredicted, realizedRate and bias (null when empty).',
      sql: COMPUTE_CALIBRATION_BANDS_SQL,
      parameters: { domain: { kind: 'scalar', type: 'STRING', required: false, dataType: { type: 'string' } } },
      output: { type: 'array', subType: { type: 'struct', fields: [] } },
      typeReferences: {},
    },
    deriveNegativeFeedbackProposals: {
      apiName: 'deriveNegativeFeedbackProposals',
      version: '1.0.0',
      description: 'Derive deterministic negative-feedback proposal records with Brier delta, 5-band calibration JSON, proposalOnly=true, grantsAuthority=false, executionEnabled=false, requiresOwner=true.',
      sql: DERIVE_NEGATIVE_FEEDBACK_SQL,
      parameters: {
        scope: { kind: 'scalar', type: 'STRING', required: false, dataType: { type: 'string' } },
        domain: { kind: 'scalar', type: 'STRING', required: false, dataType: { type: 'string' } },
      },
      output: { type: 'array', subType: { type: 'struct', fields: [] } },
      typeReferences: {},
    },
  });
}

export function worldTwinReadOnlyFunctionMetadata() {
  return Object.fromEntries(Object.values(worldTwinReadOnlyFunctions()).map((definition) => [definition.apiName, ontologySqlFunctionMetadata(definition)]));
}

export const WORLD_TWIN_SAVED_QUERIES = Object.freeze({
  snapshots: LIST_SNAPSHOTS_SQL,
  forecastsWithOutcomes: LIST_FORECASTS_WITH_OUTCOMES_SQL,
  accuracyAndBrier: COMPUTE_ACCURACY_AND_BRIER_SQL,
  calibrationBands: COMPUTE_CALIBRATION_BANDS_SQL,
  negativeFeedbackProposals: DERIVE_NEGATIVE_FEEDBACK_SQL,
} as const);

export const WORLD_TWIN_EXAMPLE_QUERY = `SELECT
  f.forecastId,
  s.domain,
  f.modelKind,
  f.predictedProbability,
  COALESCE(o.result, 'open') AS outcomeStatus,
  o.scoredBy,
  FALSE AS dataEqualsAuthority
FROM TwinForecastRecord f
LEFT JOIN WorldTwinSnapshot s ON s.snapshotId = f.snapshotId
LEFT JOIN TwinOutcomeObservation o ON o.forecastId = f.forecastId AND o.seedReplaced = false
WHERE f.frozen = true
ORDER BY f.createdAt ASC, f.forecastId ASC`;

// ── Defense-in-depth Validators & Guardrail Checks ───────────────────────────

function isPrivateOrReservedIpv4(host: string): boolean {
  const clean = host.trim().toLowerCase();
  if (/^\d+$/.test(clean) || /^0x[0-9a-f]+$/i.test(clean)) return true;
  const parts = clean.split('.');
  if (parts.length !== 4 || !parts.every((p) => /^\d+$/.test(p) || /^0x[0-9a-f]+$/i.test(p))) return false;
  if (parts.some((p) => p.length > 1 && p.startsWith('0'))) return true; // reject octal / ambiguous leading zeros
  const nums = parts.map((p) => p.startsWith('0x') ? Number.parseInt(p, 16) : Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = nums;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

function isPrivateOrReservedIpv6(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (!h.includes(':')) return false;
  return (
    h === '::1' ||
    h === '::' ||
    h.startsWith('fe80:') ||
    h.startsWith('fc') ||
    h.startsWith('fd') ||
    h.startsWith('::ffff:')
  );
}

/** Strict public HTTPS URL check rejecting userinfo, SSRF targets, and *.gftd.* hosts. */
export function validatePublicHttpsUrl(rawUrl: string): { ok: boolean; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'invalid URL syntax' };
  }
  if (parsed.protocol !== 'https:') return { ok: false, reason: 'only https:// URLs are permitted' };
  if (parsed.username || parsed.password) return { ok: false, reason: 'URL userinfo is prohibited' };
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) return { ok: false, reason: 'missing URL hostname' };
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return { ok: false, reason: 'loopback or local hostname is prohibited' };
  }
  if (isPrivateOrReservedIpv4(host) || isPrivateOrReservedIpv6(host)) {
    return { ok: false, reason: 'private, loopback, metadata, or CGNAT IP target is prohibited' };
  }
  if (host === 'gftd' || host.startsWith('gftd.') || host.includes('.gftd.')) {
    return { ok: false, reason: 'gftd host target is prohibited' };
  }
  return { ok: true };
}

export function validateFalsifiersJson(raw: string): { ok: boolean; items?: unknown[]; reason?: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, reason: 'falsifiersJson must be valid JSON' };
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    return { ok: false, reason: 'falsifiersJson must be a non-empty array' };
  }
  if (parsed.some((item) => item === null || item === undefined || (typeof item === 'string' && !item.trim()))) {
    return { ok: false, reason: 'falsifiersJson entries must be non-empty values' };
  }
  return { ok: true, items: parsed };
}

/**
 * Validate a world-twin action in strict VALIDATE_ONLY mode:
 * runs OSDK parameter + submission criteria validation, defense-in-depth URL /
 * falsifiers / bound checks, and store-level duplicate-PK checks without ever
 * mutating the store.
 */
export function validateWorldTwinAction(
  store: OntologyStore,
  actionName: WorldTwinActionName,
  rawParams: Record<string, unknown>,
) {
  const action = store.model.actionTypes[actionName];
  if (!action) throw new Error(`world-twin-forecast: unknown action ${actionName}`);
  const result = validateAction(store, action, rawParams);
  if (result.validation.result === 'VALID') {
    if (actionName === 'ingest-world-twin-snapshot') {
      const sourceUrl = result.values.sourceUrl;
      if (typeof sourceUrl === 'string') {
        const check = validatePublicHttpsUrl(sourceUrl);
        if (!check.ok) throw new Error(`world-twin-forecast: unsafe sourceUrl (${check.reason})`);
      }
      const sourceId = result.values.sourceId;
      if (typeof sourceId === 'string' && sourceId.includes('://')) {
        const check = validatePublicHttpsUrl(sourceId);
        if (!check.ok) throw new Error(`world-twin-forecast: unsafe sourceId URL (${check.reason})`);
      }
    } else if (actionName === 'freeze-twin-forecast') {
      const falsifiers = validateFalsifiersJson(String(result.values.falsifiersJson));
      if (!falsifiers.ok) throw new Error(`world-twin-forecast: ${falsifiers.reason}`);
      const lo = result.values.lowerBound;
      const hi = result.values.upperBound;
      if (typeof lo === 'number' && typeof hi === 'number' && lo > hi) {
        throw new Error('world-twin-forecast: lowerBound cannot exceed upperBound');
      }
    } else if (actionName === 'record-twin-outcome') {
      const sourceRef = result.values.sourceRef;
      if (typeof sourceRef === 'string' && sourceRef.includes('://')) {
        const check = validatePublicHttpsUrl(sourceRef);
        if (!check.ok) throw new Error(`world-twin-forecast: unsafe sourceRef URL (${check.reason})`);
      }
    }
    const edits = planEdits(store, action, result);
    store.commit(edits, { validateOnly: true });
    return { ...result, edits };
  }
  return { ...result, edits: [] };
}

export function assertWorldTwinGuardrails(model: OntologyModel = worldTwinForecastModel()) {
  if (WORLD_TWIN_GUARDRAILS.actionMode !== 'VALIDATE_ONLY' || WORLD_TWIN_GUARDRAILS.dataEqualsAuthority !== false) {
    throw new Error('world-twin-forecast: actionMode/dataEqualsAuthority guard drifted');
  }
  if (
    WORLD_TWIN_GUARDRAILS.proposalOnly !== true ||
    WORLD_TWIN_GUARDRAILS.grantsAuthority !== false ||
    WORLD_TWIN_GUARDRAILS.executionEnabled !== false ||
    WORLD_TWIN_GUARDRAILS.requiresOwner !== true
  ) {
    throw new Error('world-twin-forecast: authority/execution guard drifted');
  }
  if (
    WORLD_TWIN_GUARDRAILS.fullTextBytesHeld !== 0 ||
    WORLD_TWIN_GUARDRAILS.piiExcluded !== true ||
    WORLD_TWIN_GUARDRAILS.r2Used !== false
  ) {
    throw new Error('world-twin-forecast: Green-Cross / Backblaze B2 guard drifted');
  }
  const objectNames = Object.keys(model.objectTypes).sort();
  const expectedObjects = [
    'ForecastErrorFeedbackProposal',
    'TwinForecastRecord',
    'TwinOutcomeObservation',
    'WorldTwinSnapshot',
  ];
  if (objectNames.join(',') !== expectedObjects.join(',')) {
    throw new Error(`world-twin-forecast: expected 4 object types, got ${objectNames.join(',')}`);
  }
  const actionNames = Object.keys(model.actionTypes).sort();
  if (actionNames.join(',') !== [...WORLD_TWIN_ACTION_NAMES].sort().join(',')) {
    throw new Error(`world-twin-forecast: expected 4 create-only actions, got ${actionNames.join(',')}`);
  }
  for (const action of Object.values(model.actionTypes)) {
    if (action.rules.some((rule) => rule.type !== 'addObject')) {
      throw new Error(`world-twin-forecast: ${action.apiName} must be append-only (addObject only)`);
    }
  }
  const freeze = model.actionTypes['freeze-twin-forecast'];
  if (freeze.parameters.frozen || freeze.rules[0].type !== 'addObject' || freeze.rules[0].propertyValues.frozen?.type !== 'staticValue' || freeze.rules[0].propertyValues.frozen.value !== true) {
    throw new Error('world-twin-forecast: freeze-twin-forecast must enforce static frozen=true');
  }
  const propose = model.actionTypes['propose-negative-feedback'];
  for (const guard of ['proposalOnly', 'grantsAuthority', 'executionEnabled', 'requiresOwner']) {
    if (propose.parameters[guard]) {
      throw new Error(`world-twin-forecast: propose-negative-feedback exposes ${guard} override`);
    }
  }
  const proposeValues = propose.rules[0].type === 'addObject' ? propose.rules[0].propertyValues : {};
  if (
    proposeValues.proposalOnly?.type !== 'staticValue' || proposeValues.proposalOnly.value !== true ||
    proposeValues.grantsAuthority?.type !== 'staticValue' || proposeValues.grantsAuthority.value !== false ||
    proposeValues.executionEnabled?.type !== 'staticValue' || proposeValues.executionEnabled.value !== false ||
    proposeValues.requiresOwner?.type !== 'staticValue' || proposeValues.requiresOwner.value !== true
  ) {
    throw new Error('world-twin-forecast: propose-negative-feedback static guards drifted');
  }
}

export function sha256Prefixed(input: string): string {
  return `sha256:${createHash('sha256').update(input).digest('hex')}`;
}

/** Convert a derived SQL feedback row into validated propose-negative-feedback action parameters. */
export function buildFeedbackProposalActionParams(
  derivedRow: Record<string, unknown>,
  snapshotDigests: readonly string[],
): Record<string, unknown> {
  const canonicalSnapshots = [...snapshotDigests].sort().join('|');
  const snapshotDigest = sha256Prefixed(`world-twin-snapshots:${canonicalSnapshots}`);
  const inputsDigest = sha256Prefixed(String(derivedRow.inputsDigest ?? ''));
  return {
    proposalId: String(derivedRow.proposalId),
    scope: String(derivedRow.scope),
    generatedAt: String(derivedRow.generatedAt),
    snapshotDigest,
    scoredCount: Number(derivedRow.scoredCount),
    missCount: Number(derivedRow.missCount),
    openCount: Number(derivedRow.openCount),
    brierScore: derivedRow.brierScore === null || derivedRow.brierScore === undefined ? null : Number(derivedRow.brierScore),
    calibrationBiasJson: String(derivedRow.calibrationBiasJson),
    meanError: derivedRow.meanError === null || derivedRow.meanError === undefined ? null : Number(derivedRow.meanError),
    recommendedAction: String(derivedRow.recommendedAction),
    inputsDigest,
  };
}

// ── Snapshot Builder ─────────────────────────────────────────────────────────

export function buildWorldTwinSnapshot(
  facts: readonly Record<string, unknown>[],
  id = 'world-twin-forecast-snapshot',
) {
  const model = worldTwinForecastModel();
  const objectTypes = Object.values(model.objectTypes).map((type) => ({
    id: type.apiName,
    name: type.displayName,
    key: [type.primaryKey],
    titleProperty: type.titleProperty,
    attributes: Object.fromEntries(Object.entries(type.properties).map(([name, property]) => [name, property.dataType.type])),
  }));
  const connectors = objectTypes.map((type) => ({
    id: `${WORLD_TWIN_FORECAST_ONTOLOGY_ID}.${type.id}`,
    name: type.name,
    objectType: type.id,
    status: 'implemented',
  }));
  const relations = WORLD_TWIN_LINKS.map((link) => ({
    apiName: link.apiName,
    sourceObjectType: link.sourceType,
    sourceRelationApiName: `${link.apiName}_source`,
    targetObjectType: link.targetType,
    targetRelationApiName: `${link.apiName}_target`,
    backingObjectType: link.sourceType,
    sourceKeyColumn: model.objectTypes[link.sourceType].primaryKey,
    targetKeyColumn: link.foreignKeyProperty,
  }));
  return buildOntologySnapshot({
    id,
    includeDefaults: false,
    objectTypes,
    connectors,
    relations,
    facts: [...facts],
    sqlFunctions: Object.values(worldTwinReadOnlyFunctions()),
  });
}

// ── Clearly Labeled Fixtures (modeled on chikyu-kukan / shijo-chishiki / world-dynamics) ─
// Zero live telemetry claims: all rows below carry storageBackend='local-fixture'
// and sourceId prefixes 'fixture:'. world-dynamics pins the actual committed
// models.json SHA-256 (ea31030dba16dfe8119c94006915387ff831dee5f4a2c1bbf7b86bffebfb2419).

const fact = (type: WorldTwinObjectName, pk: string, values: Record<string, unknown>) => ({
  id: `${type}:${pk}`,
  connectorId: worldTwinConnectorId(type),
  ...values,
});

export const WORLD_TWIN_FIXTURE_DATA = Object.freeze({
  label: 'fixture' as const,
  liveTelemetry: false as const,
  snapshots: Object.freeze([
    {
      snapshotId: 'snap-chikyu-fixture-01',
      domain: 'geo',
      sourceId: 'fixture:chikyu-kukan:geonames-ports-v1',
      sourceUrl: 'https://example.invalid/fixtures/chikyu-kukan',
      observedAt: '2026-12-20T00:00:00.000Z',
      validFrom: '2026-12-20T00:00:00.000Z',
      validTo: '2027-01-20T00:00:00.000Z',
      epistemicStatus: 'observed',
      provenanceCid: 'bafkreichikyufixture00000000000000000000000000000000001',
      sha256Digest: sha256Prefixed('fixture:chikyu-kukan:geonames-ports-v1'),
      rowCount: 3,
      fullTextBytesHeld: 0,
      piiExcluded: true,
      storageBackend: 'local-fixture',
      schemaVersion: WORLD_TWIN_SNAPSHOT_SCHEMA,
    },
    {
      snapshotId: 'snap-shijo-fixture-01',
      domain: 'market',
      sourceId: 'fixture:shijo-chishiki:spot-spread-v1',
      sourceUrl: 'https://example.invalid/fixtures/shijo-chishiki',
      observedAt: '2026-12-21T00:00:00.000Z',
      validFrom: '2026-12-21T00:00:00.000Z',
      validTo: '2027-01-21T00:00:00.000Z',
      epistemicStatus: 'observed',
      provenanceCid: 'bafkreishijofixture000000000000000000000000000000000002',
      sha256Digest: sha256Prefixed('fixture:shijo-chishiki:spot-spread-v1'),
      rowCount: 3,
      fullTextBytesHeld: 0,
      piiExcluded: true,
      storageBackend: 'local-fixture',
      schemaVersion: WORLD_TWIN_SNAPSHOT_SCHEMA,
    },
    {
      snapshotId: 'snap-wdyn-fixture-01',
      domain: 'world-dynamics',
      sourceId: 'fixture:world-dynamics:models-v1',
      sourceUrl: 'https://example.invalid/fixtures/world-dynamics',
      observedAt: '2026-12-22T00:00:00.000Z',
      validFrom: '2026-12-22T00:00:00.000Z',
      validTo: null,
      epistemicStatus: 'hypothesis',
      provenanceCid: 'bafkreiwdynfixture0000000000000000000000000000000000003',
      sha256Digest: 'sha256:ea31030dba16dfe8119c94006915387ff831dee5f4a2c1bbf7b86bffebfb2419',
      rowCount: 4,
      fullTextBytesHeld: 0,
      piiExcluded: true,
      storageBackend: 'local-fixture',
      schemaVersion: WORLD_TWIN_SNAPSHOT_SCHEMA,
    },
  ] as const),
  forecasts: Object.freeze([
    {
      forecastId: 'fc-01', snapshotId: 'snap-chikyu-fixture-01', runId: 'run-fixture-01',
      question: 'Fixture: Port congestion index exceeds 0.85 over 7d?', modelKind: 'abm', horizonDays: 7,
      predictedProbability: 10.0, predictedValue: null, lowerBound: null, upperBound: null,
      falsifiersJson: JSON.stringify(['observer:port-feed daily queue > 0.85 for 3 consecutive days']),
      premisesJson: JSON.stringify({ fixture: true, domain: 'chikyu-kukan' }),
      seedDigest: sha256Prefixed('seed:fc-01'), createdAt: '2026-12-20T01:00:00.000Z', frozen: true, schemaVersion: WORLD_TWIN_FORECAST_SCHEMA,
    },
    {
      forecastId: 'fc-02', snapshotId: 'snap-shijo-fixture-01', runId: 'run-fixture-01',
      question: 'Fixture: BTC spot cross-venue spread > 200bps for >= 10m?', modelKind: 'timeseries', horizonDays: 3,
      predictedProbability: 10.0, predictedValue: null, lowerBound: null, upperBound: null,
      falsifiersJson: JSON.stringify(['observer:market-feed gap <= 200bps throughout window']),
      premisesJson: JSON.stringify({ fixture: true, domain: 'shijo-chishiki' }),
      seedDigest: sha256Prefixed('seed:fc-02'), createdAt: '2026-12-21T01:00:00.000Z', frozen: true, schemaVersion: WORLD_TWIN_FORECAST_SCHEMA,
    },
    {
      forecastId: 'fc-03', snapshotId: 'snap-wdyn-fixture-01', runId: 'run-fixture-01',
      question: 'Fixture: Australia net migration falls below 0.25M annualized?', modelKind: 'sd', horizonDays: 365,
      predictedProbability: 30.0, predictedValue: null, lowerBound: null, upperBound: null,
      falsifiersJson: JSON.stringify(['ABS quarterly release >= 0.25M annualized']),
      premisesJson: JSON.stringify({ fixture: true, modelId: 'australia-population-aging' }),
      seedDigest: sha256Prefixed('seed:fc-03'), createdAt: '2026-12-22T01:00:00.000Z', frozen: true, schemaVersion: WORLD_TWIN_FORECAST_SCHEMA,
    },
    {
      forecastId: 'fc-04', snapshotId: 'snap-shijo-fixture-01', runId: 'run-fixture-01',
      question: 'Fixture: Paper-stage fee-adjusted episode count >= 3?', modelKind: 'paper', horizonDays: 7,
      predictedProbability: 50.0, predictedValue: null, lowerBound: null, upperBound: null,
      falsifiersJson: JSON.stringify(['observed clear-hurdle episodes < 3']),
      premisesJson: JSON.stringify({ fixture: true, hurdleBps: 140 }),
      seedDigest: sha256Prefixed('seed:fc-04'), createdAt: '2026-12-21T02:00:00.000Z', frozen: true, schemaVersion: WORLD_TWIN_FORECAST_SCHEMA,
    },
    {
      forecastId: 'fc-05', snapshotId: 'snap-chikyu-fixture-01', runId: 'run-fixture-01',
      question: 'Fixture: Yokohama-Tokyo coastal berth utilization >= 70%?', modelKind: 'timeseries', horizonDays: 14,
      predictedProbability: 70.0, predictedValue: null, lowerBound: null, upperBound: null,
      falsifiersJson: JSON.stringify(['observer:ais-feed 14d mean berth utilization < 70%']),
      premisesJson: JSON.stringify({ fixture: true, domain: 'chikyu-kukan' }),
      seedDigest: sha256Prefixed('seed:fc-05'), createdAt: '2026-12-20T02:00:00.000Z', frozen: true, schemaVersion: WORLD_TWIN_FORECAST_SCHEMA,
    },
    {
      forecastId: 'fc-06', snapshotId: 'snap-wdyn-fixture-01', runId: 'run-fixture-01',
      question: 'Fixture: EU27 65+ share crosses 22.5% in checkpoint year?', modelKind: 'sd', horizonDays: 365,
      predictedProbability: 70.0, predictedValue: null, lowerBound: null, upperBound: null,
      falsifiersJson: JSON.stringify(['Eurostat preliminary release < 22.5%']),
      premisesJson: JSON.stringify({ fixture: true, modelId: 'europe-aging' }),
      seedDigest: sha256Prefixed('seed:fc-06'), createdAt: '2026-12-22T02:00:00.000Z', frozen: true, schemaVersion: WORLD_TWIN_FORECAST_SCHEMA,
    },
    {
      forecastId: 'fc-07', snapshotId: 'snap-shijo-fixture-01', runId: 'run-fixture-01',
      question: 'Fixture: Comparable quote skew stays <= 5000ms for >= 95% ticks?', modelKind: 'paper', horizonDays: 1,
      predictedProbability: 90.0, predictedValue: null, lowerBound: null, upperBound: null,
      falsifiersJson: JSON.stringify(['comparable ratio < 0.95 across tick window']),
      premisesJson: JSON.stringify({ fixture: true, maxSkewMs: 5000 }),
      seedDigest: sha256Prefixed('seed:fc-07'), createdAt: '2026-12-21T03:00:00.000Z', frozen: true, schemaVersion: WORLD_TWIN_FORECAST_SCHEMA,
    },
    {
      forecastId: 'fc-08', snapshotId: 'snap-wdyn-fixture-01', runId: 'run-fixture-01',
      question: 'Fixture: Canada net migration remains above 0.65M?', modelKind: 'sd', horizonDays: 365,
      predictedProbability: 90.0, predictedValue: null, lowerBound: null, upperBound: null,
      falsifiersJson: JSON.stringify(['StatCan annual net migration <= 0.65M']),
      premisesJson: JSON.stringify({ fixture: true, modelId: 'canada-population-aging' }),
      seedDigest: sha256Prefixed('seed:fc-08'), createdAt: '2026-12-22T03:00:00.000Z', frozen: true, schemaVersion: WORLD_TWIN_FORECAST_SCHEMA,
    },
    {
      forecastId: 'fc-09', snapshotId: 'snap-wdyn-fixture-01', runId: 'run-fixture-01',
      question: 'Fixture: China total population stays within [1402M, 1410M]?', modelKind: 'sd', horizonDays: 365,
      predictedProbability: 60.0, predictedValue: 1406.0, lowerBound: 1402.0, upperBound: 1410.0,
      falsifiersJson: JSON.stringify(['NBS final revision outside [1402M, 1410M]']),
      premisesJson: JSON.stringify({ fixture: true, modelId: 'china-population-aging' }),
      seedDigest: sha256Prefixed('seed:fc-09'), createdAt: '2026-12-22T04:00:00.000Z', frozen: true, schemaVersion: WORLD_TWIN_FORECAST_SCHEMA,
    },
    {
      forecastId: 'fc-10', snapshotId: 'snap-chikyu-fixture-01', runId: 'run-fixture-01',
      question: 'Fixture: Median airport turnaround buffer remains near 12.5 min?', modelKind: 'abm', horizonDays: 30,
      predictedProbability: 40.0, predictedValue: 12.5, lowerBound: 10.0, upperBound: 15.0,
      falsifiersJson: JSON.stringify(['observer:airport-feed median outside [10.0, 15.0]']),
      premisesJson: JSON.stringify({ fixture: true, domain: 'chikyu-kukan' }),
      seedDigest: sha256Prefixed('seed:fc-10'), createdAt: '2026-12-20T04:00:00.000Z', frozen: true, schemaVersion: WORLD_TWIN_FORECAST_SCHEMA,
    },
  ] as const),
  outcomes: Object.freeze([
    {
      outcomeId: 'obs-01', forecastId: 'fc-01', scoredBy: 'observer:port-feed', result: 'miss', realizedValue: null,
      sourceRef: 'https://example.invalid/outcomes/port-feed/01', sourceDigest: sha256Prefixed('outcome:obs-01'),
      observedAt: '2026-12-27T01:00:00.000Z', seedReplaced: false, schemaVersion: WORLD_TWIN_OUTCOME_SCHEMA,
    },
    {
      outcomeId: 'obs-02', forecastId: 'fc-02', scoredBy: 'observer:market-feed', result: 'hit', realizedValue: null,
      sourceRef: 'https://example.invalid/outcomes/market-feed/02', sourceDigest: sha256Prefixed('outcome:obs-02'),
      observedAt: '2026-12-24T01:00:00.000Z', seedReplaced: false, schemaVersion: WORLD_TWIN_OUTCOME_SCHEMA,
    },
    {
      outcomeId: 'obs-03', forecastId: 'fc-03', scoredBy: 'person:alice', result: 'miss', realizedValue: null,
      sourceRef: 'fixture:review/alice/obs-03', sourceDigest: sha256Prefixed('outcome:obs-03'),
      observedAt: '2026-12-27T02:00:00.000Z', seedReplaced: false, schemaVersion: WORLD_TWIN_OUTCOME_SCHEMA,
    },
    {
      outcomeId: 'obs-04', forecastId: 'fc-04', scoredBy: 'person:bob', result: 'hit', realizedValue: null,
      sourceRef: 'fixture:review/bob/obs-04', sourceDigest: sha256Prefixed('outcome:obs-04'),
      observedAt: '2026-12-27T03:00:00.000Z', seedReplaced: false, schemaVersion: WORLD_TWIN_OUTCOME_SCHEMA,
    },
    {
      outcomeId: 'obs-05', forecastId: 'fc-05', scoredBy: 'observer:ais-feed', result: 'hit', realizedValue: null,
      sourceRef: 'https://example.invalid/outcomes/ais-feed/05', sourceDigest: sha256Prefixed('outcome:obs-05'),
      observedAt: '2026-12-27T04:00:00.000Z', seedReplaced: false, schemaVersion: WORLD_TWIN_OUTCOME_SCHEMA,
    },
    {
      outcomeId: 'obs-06', forecastId: 'fc-06', scoredBy: 'observer:stat-office-feed', result: 'miss', realizedValue: null,
      sourceRef: 'https://example.invalid/outcomes/stat-office/06', sourceDigest: sha256Prefixed('outcome:obs-06'),
      observedAt: '2026-12-27T05:00:00.000Z', seedReplaced: false, schemaVersion: WORLD_TWIN_OUTCOME_SCHEMA,
    },
    {
      outcomeId: 'obs-07', forecastId: 'fc-07', scoredBy: 'observer:exchange-feed', result: 'hit', realizedValue: null,
      sourceRef: 'https://example.invalid/outcomes/exchange-feed/07', sourceDigest: sha256Prefixed('outcome:obs-07'),
      observedAt: '2026-12-22T03:00:00.000Z', seedReplaced: false, schemaVersion: WORLD_TWIN_OUTCOME_SCHEMA,
    },
    {
      outcomeId: 'obs-08', forecastId: 'fc-08', scoredBy: 'person:alice', result: 'miss', realizedValue: null,
      sourceRef: 'fixture:review/alice/obs-08', sourceDigest: sha256Prefixed('outcome:obs-08'),
      observedAt: '2026-12-27T06:00:00.000Z', seedReplaced: false, schemaVersion: WORLD_TWIN_OUTCOME_SCHEMA,
    },
    {
      outcomeId: 'obs-09', forecastId: 'fc-09', scoredBy: 'person:carol', result: 'cannot-tell', realizedValue: null,
      sourceRef: 'fixture:review/carol/obs-09', sourceDigest: sha256Prefixed('outcome:obs-09'),
      observedAt: '2026-12-27T07:00:00.000Z', seedReplaced: false, schemaVersion: WORLD_TWIN_OUTCOME_SCHEMA,
    },
  ] as const),
});

export function worldTwinFixtureFacts(): Array<Record<string, unknown>> {
  return [
    ...WORLD_TWIN_FIXTURE_DATA.snapshots.map((row) => fact('WorldTwinSnapshot', row.snapshotId, row)),
    ...WORLD_TWIN_FIXTURE_DATA.forecasts.map((row) => fact('TwinForecastRecord', row.forecastId, row)),
    ...WORLD_TWIN_FIXTURE_DATA.outcomes.map((row) => fact('TwinOutcomeObservation', row.outcomeId, row)),
  ];
}
