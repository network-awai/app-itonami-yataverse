// Read-only Yataverse Ontology SQL queries & evaluator for Keshiki Track 1
// (codex:AWAI-4769 / parent AWAI-4766 / item:1667).
//
// Compatible with both default `yataverse` and strict `dialect: 'palantir'`.
// Uses only standard SELECT / WITH CTE / JOIN / GROUP BY / ORDER BY and Palantir-supported
// functions (no NVL/IFNULL/CONCAT_WS/SPLIT/DATE_TRUNC).
import { defineOntologySqlFunction, executeSql } from '../ontology-sql.mts';
import {
  buildKeshikiOntologySnapshot,
  canonicalJsonStringify,
  keshikiAllowedSources,
  sha256Prefixed,
  type KeshikiBundle,
  type KeshikiSnapshotBuildResult,
} from '../ontology/keshiki-schema.mts';

export const KESHIKI_SQL_QUERIES = Object.freeze({
  'keshiki-source-audit-summary': `SELECT
  modality,
  status,
  commercialOk,
  COUNT(*) AS sourceCount,
  SUM(CASE WHEN apiKeyRequired = true THEN 1 ELSE 0 END) AS apiKeyRequiredCount,
  MAX(fullTextBytesHeld) AS maxFullTextBytesHeld,
  MAX(checkedAt) AS latestCheckedAt,
  FALSE AS dataEqualsAuthority
FROM KeshikiSourceAuditEntry
GROUP BY modality, status, commercialOk
ORDER BY modality ASC, status ASC, commercialOk ASC`,

  'keshiki-scene-objects': `SELECT
  o.objectId,
  o.sceneId,
  s.modality,
  s.sourceId,
  s.dataOrigin,
  s.scaleLevel,
  s.capturedAt,
  s.cloudCoverPct,
  s.gsdMeters,
  s.piiGateStatus,
  o.objectClass,
  o.lat,
  o.lon,
  o.bboxJson,
  o.confidence,
  o.detectorId,
  o.falsifiersJson,
  o.falsifierCount,
  o.epistemicStatus,
  o.observedPromotion,
  o.verdictProhibited,
  o.proposalOnly,
  o.grantsAuthority,
  o.dataEqualsAuthority,
  o.executionEnabled,
  o.piiExcluded,
  o.fullTextBytesHeld
FROM DetectedObjectHypothesis o
INNER JOIN ImagerySceneObservation s
  ON s.sceneId = o.sceneId
WHERE o.scaleLevel = 'L0-earth-surface'
  AND s.scaleLevel = 'L0-earth-surface'
  AND o.epistemicStatus = 'hypothesis'
  AND o.observedPromotion = 'forbidden'
  AND o.verdictProhibited = true
  AND o.proposalOnly = true
  AND o.grantsAuthority = false
  AND o.dataEqualsAuthority = false
  AND o.piiExcluded = true
  AND o.fullTextBytesHeld = 0
  AND s.piiGateStatus IN ('metadata-only', 'redacted-verified', 'not-applicable-orbital')
ORDER BY s.capturedAt ASC, o.objectClass ASC, o.objectId ASC`,

  'keshiki-change-deltas': `SELECT
  d.deltaId,
  d.changeKind,
  d.beforeSceneId,
  bs.modality AS beforeModality,
  bs.sourceId AS beforeSourceId,
  bs.capturedAt AS beforeCapturedAt,
  bs.cloudCoverPct AS beforeCloudCoverPct,
  bs.piiGateStatus AS beforePiiGateStatus,
  d.afterSceneId,
  af.modality AS afterModality,
  af.sourceId AS afterSourceId,
  af.capturedAt AS afterCapturedAt,
  af.cloudCoverPct AS afterCloudCoverPct,
  af.piiGateStatus AS afterPiiGateStatus,
  d.validFrom,
  d.validTo,
  d.magnitudeScore,
  d.spectralDeltaNdvi,
  d.spectralDeltaNdbi,
  d.spectralDeltaNdwi,
  d.falsifiersJson,
  d.falsifierCount,
  d.epistemicStatus,
  d.observedPromotion,
  d.verdictProhibited,
  FALSE AS dataEqualsAuthority
FROM ChangeDetectionDelta d
INNER JOIN ImagerySceneObservation bs
  ON bs.sceneId = d.beforeSceneId
INNER JOIN ImagerySceneObservation af
  ON af.sceneId = d.afterSceneId
WHERE bs.scaleLevel = 'L0-earth-surface'
  AND af.scaleLevel = 'L0-earth-surface'
  AND d.epistemicStatus = 'hypothesis'
  AND d.observedPromotion = 'forbidden'
  AND d.verdictProhibited = true
ORDER BY d.validFrom ASC, d.changeKind ASC, d.deltaId ASC`,

  'keshiki-chikyu-crosswalk': `SELECT
  k.linkId,
  k.objectId,
  o.sceneId,
  o.objectClass,
  o.scaleLevel,
  k.targetDomain,
  k.targetEntityId,
  k.relationKind,
  k.epistemicStatus,
  k.observedPromotion,
  k.verdictProhibited,
  k.falsifierCount,
  k.promptSha256,
  k.evidenceDigest,
  k.source AS linkSource,
  o.source AS objectSource,
  FALSE AS dataEqualsAuthority
FROM ImageryToEntityLink k
INNER JOIN DetectedObjectHypothesis o
  ON o.objectId = k.objectId
WHERE o.scaleLevel = 'L0-earth-surface'
  AND o.epistemicStatus = 'hypothesis'
  AND o.observedPromotion = 'forbidden'
  AND k.epistemicStatus = 'hypothesis'
  AND k.observedPromotion = 'forbidden'
  AND k.verdictProhibited = true
ORDER BY k.targetDomain ASC, k.linkId ASC`,

  'keshiki-l0-globe-overlay': `WITH link_counts AS (
  SELECT
    objectId,
    COUNT(*) AS entityLinkCount
  FROM ImageryToEntityLink
  WHERE epistemicStatus = 'hypothesis'
    AND observedPromotion = 'forbidden'
    AND verdictProhibited = true
  GROUP BY objectId
),
before_delta_counts AS (
  SELECT
    beforeSceneId AS sceneId,
    COUNT(*) AS beforeDeltaCount
  FROM ChangeDetectionDelta
  WHERE epistemicStatus = 'hypothesis'
    AND observedPromotion = 'forbidden'
  GROUP BY beforeSceneId
),
after_delta_counts AS (
  SELECT
    afterSceneId AS sceneId,
    COUNT(*) AS afterDeltaCount
  FROM ChangeDetectionDelta
  WHERE epistemicStatus = 'hypothesis'
    AND observedPromotion = 'forbidden'
  GROUP BY afterSceneId
)
SELECT
  o.objectId,
  o.sceneId,
  o.objectClass,
  o.scaleLevel,
  o.lat,
  o.lon,
  o.bboxJson,
  o.confidence,
  o.detectorId,
  s.modality,
  s.sourceId,
  s.dataOrigin,
  s.capturedAt,
  s.cloudCoverPct,
  s.gsdMeters,
  s.piiGateStatus,
  o.falsifierCount,
  COALESCE(lc.entityLinkCount, 0) AS entityLinkCount,
  COALESCE(bdc.beforeDeltaCount, 0) + COALESCE(adc.afterDeltaCount, 0) AS sceneDeltaCount,
  o.epistemicStatus,
  o.observedPromotion,
  o.verdictProhibited,
  o.proposalOnly,
  o.grantsAuthority,
  o.dataEqualsAuthority,
  o.executionEnabled,
  o.piiExcluded,
  o.fullTextBytesHeld
FROM DetectedObjectHypothesis o
INNER JOIN ImagerySceneObservation s
  ON s.sceneId = o.sceneId
LEFT JOIN link_counts lc
  ON lc.objectId = o.objectId
LEFT JOIN before_delta_counts bdc
  ON bdc.sceneId = o.sceneId
LEFT JOIN after_delta_counts adc
  ON adc.sceneId = o.sceneId
WHERE o.scaleLevel = 'L0-earth-surface'
  AND s.scaleLevel = 'L0-earth-surface'
  AND o.lat IS NOT NULL
  AND o.lon IS NOT NULL
  AND o.epistemicStatus = 'hypothesis'
  AND o.observedPromotion = 'forbidden'
  AND o.verdictProhibited = true
  AND o.proposalOnly = true
  AND o.grantsAuthority = false
  AND o.dataEqualsAuthority = false
  AND o.executionEnabled = false
  AND o.piiExcluded = true
  AND o.fullTextBytesHeld = 0
  AND s.piiGateStatus IN ('metadata-only', 'redacted-verified', 'not-applicable-orbital')
ORDER BY s.capturedAt ASC, o.objectClass ASC, o.objectId ASC`,
});

export type KeshikiQueryId = keyof typeof KESHIKI_SQL_QUERIES;

export const KESHIKI_QUERY_IDS: readonly KeshikiQueryId[] = Object.freeze(
  Object.keys(KESHIKI_SQL_QUERIES) as KeshikiQueryId[],
);

const LIST_L0_OVERLAY_BY_CLASS_SQL = `DECLARE @objectClass STRING = 'all';
SELECT
  o.objectId,
  o.sceneId,
  o.objectClass,
  o.scaleLevel,
  o.lat,
  o.lon,
  o.confidence,
  s.modality,
  s.piiGateStatus,
  s.cloudCoverPct,
  o.falsifierCount,
  o.epistemicStatus,
  o.observedPromotion,
  o.verdictProhibited,
  o.proposalOnly,
  o.grantsAuthority,
  o.dataEqualsAuthority,
  o.executionEnabled
FROM DetectedObjectHypothesis o
INNER JOIN ImagerySceneObservation s
  ON s.sceneId = o.sceneId
WHERE o.scaleLevel = 'L0-earth-surface'
  AND s.scaleLevel = 'L0-earth-surface'
  AND o.epistemicStatus = 'hypothesis'
  AND o.observedPromotion = 'forbidden'
  AND (@objectClass = 'all' OR o.objectClass = @objectClass)
ORDER BY s.capturedAt ASC, o.objectId ASC`;

export function keshikiReadOnlySqlFunctions() {
  return {
    listKeshikiL0OverlayByClass: defineOntologySqlFunction({
      apiName: 'listKeshikiL0OverlayByClass',
      description: 'List L0 earth-surface Keshiki object hypotheses optionally filtered by objectClass (read-only).',
      sql: LIST_L0_OVERLAY_BY_CLASS_SQL,
    }),
    summarizeKeshikiSourceAudits: defineOntologySqlFunction({
      apiName: 'summarizeKeshikiSourceAudits',
      description: 'Summarize Keshiki public imagery source audit entries by modality, status, and commercialOk (read-only).',
      sql: KESHIKI_SQL_QUERIES['keshiki-source-audit-summary'],
    }),
  };
}

export function buildKeshikiSqlSnapshot(
  bundle: KeshikiBundle,
  opts: { id?: string } = {},
): KeshikiSnapshotBuildResult {
  return buildKeshikiOntologySnapshot(bundle, {
    id: opts.id ?? 'keshiki-imagery-sql-snapshot',
    sqlFunctions: Object.values(keshikiReadOnlySqlFunctions()),
  });
}

export interface KeshikiSqlQuerySummary {
  queryId: KeshikiQueryId;
  basisCid: string;
  readOnly: boolean;
  rowCount: number;
  scannedRows: number;
  columns: readonly string[];
  rows: readonly Record<string, unknown>[];
  outputSha256: string;
}

export function evaluateKeshikiSqlQueries(
  snapshot: KeshikiSnapshotBuildResult['verified'],
  opts: { allowedSources?: string[] } = {},
): KeshikiSqlQuerySummary[] {
  const allowedSources = opts.allowedSources !== undefined ? opts.allowedSources : keshikiAllowedSources();
  const entries = Object.entries(KESHIKI_SQL_QUERIES) as Array<[KeshikiQueryId, string]>;
  return entries.map(([queryId, sql]) => {
    const res = executeSql(snapshot, sql, {
      basisCid: snapshot.basisCid,
      dialect: 'palantir',
      allowedSources,
    });
    const outputSha256 = sha256Prefixed(canonicalJsonStringify({
      queryId,
      columns: res.columns,
      rows: res.rows,
    }));
    return {
      queryId,
      basisCid: res.basisCid,
      readOnly: res.readOnly,
      rowCount: res.rowCount,
      scannedRows: res.scannedRows,
      columns: res.columns,
      rows: res.rows,
      outputSha256,
    };
  });
}

export function computeKeshikiQueriesOutputSha256(
  summaries: readonly KeshikiSqlQuerySummary[],
): string {
  return sha256Prefixed(canonicalJsonStringify(summaries.map((s) => ({
    queryId: s.queryId,
    outputSha256: s.outputSha256,
    rowCount: s.rowCount,
  }))));
}
