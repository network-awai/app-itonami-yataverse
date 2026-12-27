// Read-only Yataverse Ontology SQL queries & evaluator for Kensho Track A
// (codex:AWAI-4722 / parent AWAI-4721).
//
// Compatible with both default `yataverse` and strict `dialect: 'palantir'`.
// Uses only standard SELECT / WITH CTE / JOIN / GROUP BY / HAVING / UNION ALL
// and Palantir-supported functions (no NVL/IFNULL/CONCAT_WS/SPLIT/DATE_TRUNC).
import { defineOntologySqlFunction, executeSql } from '../ontology-sql.mts';
import {
  buildKenshoOntologySnapshot,
  kenshoAllowedSources,
  type KenshoSnapshotBuildResult,
} from '../ontology/kensho-schema.mts';
import type { ToukeiAuditResult } from './toukei-contradiction.mts';

export const TOUKEI_SQL_QUERIES = Object.freeze({
  crossAgencyDivergence: `WITH latest_vintages AS (
  SELECT agency, entityCode, indicatorCode, period, MAX(vintage) AS maxVintage
  FROM KenshoSourceClaim
  WHERE value IS NOT NULL
  GROUP BY agency, entityCode, indicatorCode, period
),
latest_claims AS (
  SELECT
    c.claimId,
    c.agency,
    c.entityCode,
    c.indicatorCode,
    c.period,
    c.value,
    c.unit,
    c.accountingBasis
  FROM KenshoSourceClaim c
  INNER JOIN latest_vintages lv
    ON c.agency = lv.agency
    AND c.entityCode = lv.entityCode
    AND c.indicatorCode = lv.indicatorCode
    AND c.period = lv.period
    AND c.vintage = lv.maxVintage
)
SELECT
  a.entityCode,
  a.indicatorCode,
  a.period,
  a.agency AS leftAgency,
  b.agency AS rightAgency,
  a.value AS leftValue,
  b.value AS rightValue,
  ROUND(ABS(a.value - b.value), 4) AS deltaAbs,
  ROUND((ABS(a.value - b.value) / ((ABS(a.value) + ABS(b.value)) / 2.0)) * 100.0, 4) AS deltaRelPct,
  a.accountingBasis AS leftBasis,
  b.accountingBasis AS rightBasis,
  FALSE AS dataEqualsAuthority
FROM latest_claims a
INNER JOIN latest_claims b
  ON a.entityCode = b.entityCode
  AND a.indicatorCode = b.indicatorCode
  AND a.period = b.period
  AND a.agency < b.agency
WHERE ABS(a.value - b.value) > 3.0
ORDER BY ABS(a.value - b.value) DESC, a.entityCode ASC`,

  methodologyShift: `WITH latest_vintages AS (
  SELECT agency, entityCode, indicatorCode, period, MAX(vintage) AS maxVintage
  FROM KenshoSourceClaim
  WHERE value IS NOT NULL
  GROUP BY agency, entityCode, indicatorCode, period
),
latest_claims AS (
  SELECT
    c.agency,
    c.entityCode,
    c.indicatorCode,
    c.period,
    c.value,
    c.unit,
    c.methodologyTag,
    c.baseYear,
    c.seasonalAdjustment,
    c.basketVersion
  FROM KenshoSourceClaim c
  INNER JOIN latest_vintages lv
    ON c.agency = lv.agency
    AND c.entityCode = lv.entityCode
    AND c.indicatorCode = lv.indicatorCode
    AND c.period = lv.period
    AND c.vintage = lv.maxVintage
)
SELECT
  curr.entityCode,
  curr.indicatorCode,
  curr.agency,
  prev.period AS prevPeriod,
  curr.period AS currPeriod,
  prev.value AS prevValue,
  curr.value AS currValue,
  ROUND(curr.value - prev.value, 4) AS signedDelta,
  prev.methodologyTag AS prevMethodologyTag,
  curr.methodologyTag AS currMethodologyTag,
  prev.baseYear AS prevBaseYear,
  curr.baseYear AS currBaseYear,
  prev.seasonalAdjustment AS prevSeasonalAdjustment,
  curr.seasonalAdjustment AS currSeasonalAdjustment,
  prev.basketVersion AS prevBasketVersion,
  curr.basketVersion AS currBasketVersion,
  FALSE AS dataEqualsAuthority
FROM latest_claims prev
INNER JOIN latest_claims curr
  ON prev.agency = curr.agency
  AND prev.entityCode = curr.entityCode
  AND prev.indicatorCode = curr.indicatorCode
  AND prev.period < curr.period
WHERE (
  prev.methodologyTag <> curr.methodologyTag
  OR COALESCE(prev.baseYear, -1) <> COALESCE(curr.baseYear, -1)
  OR COALESCE(prev.seasonalAdjustment, '') <> COALESCE(curr.seasonalAdjustment, '')
  OR COALESCE(prev.basketVersion, '') <> COALESCE(curr.basketVersion, '')
)
ORDER BY curr.entityCode ASC, curr.indicatorCode ASC`,

  revisionDriftSummary: `WITH v_bounds AS (
  SELECT
    agency,
    entityCode,
    indicatorCode,
    period,
    MIN(vintage) AS firstVintage,
    MAX(vintage) AS lastVintage
  FROM KenshoSourceClaim
  WHERE value IS NOT NULL
  GROUP BY agency, entityCode, indicatorCode, period
  HAVING MIN(vintage) <> MAX(vintage)
),
paired AS (
  SELECT
    v1.agency,
    v1.entityCode,
    v1.indicatorCode,
    v1.period,
    v1.value AS v1Value,
    v2.value AS v2Value,
    (v2.value - v1.value) AS revisionDelta
  FROM v_bounds b
  INNER JOIN KenshoSourceClaim v1
    ON v1.agency = b.agency
    AND v1.entityCode = b.entityCode
    AND v1.indicatorCode = b.indicatorCode
    AND v1.period = b.period
    AND v1.vintage = b.firstVintage
  INNER JOIN KenshoSourceClaim v2
    ON v2.agency = b.agency
    AND v2.entityCode = b.entityCode
    AND v2.indicatorCode = b.indicatorCode
    AND v2.period = b.period
    AND v2.vintage = b.lastVintage
)
SELECT
  agency,
  entityCode,
  indicatorCode,
  COUNT(*) AS revisedPeriods,
  ROUND(AVG(revisionDelta), 4) AS meanDrift,
  SUM(CASE WHEN revisionDelta < 0 THEN 1 ELSE 0 END) AS downwardCount,
  SUM(CASE WHEN revisionDelta > 0 THEN 1 ELSE 0 END) AS upwardCount,
  FALSE AS dataEqualsAuthority
FROM paired
GROUP BY agency, entityCode, indicatorCode
HAVING COUNT(*) >= 3 AND ABS(AVG(revisionDelta)) >= 0.3
ORDER BY ABS(AVG(revisionDelta)) DESC`,

  disagreementSummaryByDetector: `SELECT
  detectorKind,
  epistemicStatus,
  COUNT(*) AS disagreementCount,
  ROUND(AVG(deltaAbs), 4) AS avgDeltaAbs,
  ROUND(MAX(deltaRelPct), 4) AS maxDeltaRelPct,
  FALSE AS dataEqualsAuthority
FROM KenshoDisagreement
GROUP BY detectorKind, epistemicStatus
HAVING COUNT(*) >= 1
ORDER BY disagreementCount DESC, detectorKind ASC`,

  findingsGeoProjection: `SELECT
  f.findingId,
  f.disagreementId,
  f.detectorKind,
  f.entityCode,
  f.indicatorCode,
  f.period,
  f.severityBand,
  f.epistemicStatus,
  f.primaryLat,
  f.primaryLon,
  f.primaryCountryIso3,
  f.geoRefCount,
  d.deltaAbs,
  d.deltaRelPct,
  FALSE AS dataEqualsAuthority
FROM KenshoFinding f
INNER JOIN KenshoDisagreement d ON d.disagreementId = f.disagreementId
WHERE f.primaryLat IS NOT NULL AND f.primaryLon IS NOT NULL
ORDER BY f.entityCode ASC, f.findingId ASC`,

  governanceInvariantAudit: `SELECT
  'KenshoSourceClaim' AS tableName,
  COUNT(*) AS totalRows,
  SUM(CASE
    WHEN proposalOnly <> true
      OR grantsAuthority <> false
      OR dataEqualsAuthority <> false
      OR piiExcluded <> true
      OR r2Used <> false
      OR sourceRefCount < 1
      OR falsificationCount < 1
      OR (payloadRetentionMode = 'metadata-only' AND fullTextBytesHeld <> 0)
    THEN 1 ELSE 0
  END) AS violationCount,
  FALSE AS dataEqualsAuthority
FROM KenshoSourceClaim
UNION ALL
SELECT
  'KenshoDisagreement' AS tableName,
  COUNT(*) AS totalRows,
  SUM(CASE
    WHEN proposalOnly <> true
      OR grantsAuthority <> false
      OR dataEqualsAuthority <> false
      OR piiExcluded <> true
      OR r2Used <> false
      OR epistemicStatus NOT IN ('hypothesis', 'disagreement')
      OR sourceRefCount < 1
      OR falsificationCount < 1
      OR (payloadRetentionMode = 'metadata-only' AND fullTextBytesHeld <> 0)
    THEN 1 ELSE 0
  END) AS violationCount,
  FALSE AS dataEqualsAuthority
FROM KenshoDisagreement
UNION ALL
SELECT
  'KenshoFinding' AS tableName,
  COUNT(*) AS totalRows,
  SUM(CASE
    WHEN proposalOnly <> true
      OR grantsAuthority <> false
      OR dataEqualsAuthority <> false
      OR piiExcluded <> true
      OR r2Used <> false
      OR epistemicStatus NOT IN ('hypothesis', 'disagreement')
      OR sourceRefCount < 1
      OR falsificationCount < 1
      OR (payloadRetentionMode = 'metadata-only' AND fullTextBytesHeld <> 0)
    THEN 1 ELSE 0
  END) AS violationCount,
  FALSE AS dataEqualsAuthority
FROM KenshoFinding
UNION ALL
SELECT
  'KenshoAllocationPlan' AS tableName,
  COUNT(*) AS totalRows,
  SUM(CASE
    WHEN proposalOnly <> true
      OR grantsAuthority <> false
      OR dataEqualsAuthority <> false
      OR piiExcluded <> true
      OR r2Used <> false
      OR epistemicStatus NOT IN ('hypothesis', 'disagreement')
      OR sourceRefCount < 1
      OR falsificationCount < 1
      OR (payloadRetentionMode = 'metadata-only' AND fullTextBytesHeld <> 0)
    THEN 1 ELSE 0
  END) AS violationCount,
  FALSE AS dataEqualsAuthority
FROM KenshoAllocationPlan`,
});

export type ToukeiQueryId = keyof typeof TOUKEI_SQL_QUERIES;

const LIST_FINDINGS_BY_ENTITY_SQL = `DECLARE @entityCode STRING = 'all';
SELECT
  f.findingId,
  f.detectorKind,
  f.entityCode,
  f.indicatorCode,
  f.period,
  f.severityBand,
  f.epistemicStatus,
  f.primaryLat,
  f.primaryLon,
  f.primaryCountryIso3,
  f.title,
  FALSE AS dataEqualsAuthority
FROM KenshoFinding f
WHERE @entityCode = 'all' OR f.entityCode = @entityCode
ORDER BY f.entityCode ASC, f.findingId ASC`;

export function toukeiReadOnlySqlFunctions() {
  return {
    listKenshoFindingsByEntity: defineOntologySqlFunction({
      apiName: 'listKenshoFindingsByEntity',
      description: 'List Kensho findings optionally filtered by ISO-3 entityCode (read-only).',
      sql: LIST_FINDINGS_BY_ENTITY_SQL,
    }),
    summarizeToukeiDisagreements: defineOntologySqlFunction({
      apiName: 'summarizeToukeiDisagreements',
      description: 'Summarize Kensho official-statistics disagreements by detector kind and epistemic status.',
      sql: TOUKEI_SQL_QUERIES.disagreementSummaryByDetector,
    }),
  };
}

export function buildToukeiAuditSnapshot(
  auditResult: ToukeiAuditResult,
  opts: { id?: string } = {},
): KenshoSnapshotBuildResult {
  return buildKenshoOntologySnapshot(
    {
      claims: auditResult.claims,
      disagreements: auditResult.disagreements,
      findings: auditResult.findings,
      allocationPlans: auditResult.allocationPlans,
    },
    {
      id: opts.id ?? 'kensho-toukei-audit-snapshot',
      sqlFunctions: Object.values(toukeiReadOnlySqlFunctions()),
    },
  );
}

export interface ToukeiSqlQuerySummary {
  queryId: ToukeiQueryId;
  basisCid: string;
  readOnly: boolean;
  rowCount: number;
  scannedRows: number;
  columns: readonly string[];
  rows: readonly Record<string, unknown>[];
}

export function evaluateToukeiSqlQueries(
  snapshot: KenshoSnapshotBuildResult['verified'],
  opts: { allowedSources?: string[] } = {},
): ToukeiSqlQuerySummary[] {
  const allowedSources = opts.allowedSources ?? kenshoAllowedSources();
  const entries = Object.entries(TOUKEI_SQL_QUERIES) as Array<[ToukeiQueryId, string]>;
  return entries.map(([queryId, sql]) => {
    const res = executeSql(snapshot, sql, {
      basisCid: snapshot.basisCid,
      dialect: 'palantir',
      allowedSources,
    });
    return {
      queryId,
      basisCid: res.basisCid,
      readOnly: res.readOnly,
      rowCount: res.rowCount,
      scannedRows: res.scannedRows,
      columns: res.columns,
      rows: res.rows,
    };
  });
}
