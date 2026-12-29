// Read-only Yataverse Ontology SQL queries & evaluator for Senzai Latent Entity
// (codex:AWAI-4758 / parent AWAI-4756 / item:1663).
//
// Compatible with both default `yataverse` and strict `dialect: 'palantir'`.
// Uses only standard SELECT / WITH CTE / JOIN / GROUP BY / ORDER BY and Palantir-supported
// functions (no NVL/IFNULL/CONCAT_WS/SPLIT/DATE_TRUNC).
import { defineOntologySqlFunction, executeSql } from '../ontology-sql.mts';
import {
  buildLatentEntityOntologySnapshot,
  canonicalJsonStringify,
  latentEntityAllowedSources,
  sha256Prefixed,
  type LatentEntityBundle,
  type LatentEntitySnapshotBuildResult,
} from '../ontology/latent-entity-schema.mts';

export const LATENT_ENTITY_SQL_QUERIES = Object.freeze({
  'latent-proxy-panel-rollup': `SELECT
  areaCode,
  countryIso3,
  indicatorKind,
  unit,
  dataOrigin,
  COUNT(*) AS observationCount,
  COUNT(value) AS measuredCount,
  SUM(CASE WHEN value IS NULL THEN 1 ELSE 0 END) AS unmeasuredCount,
  CASE WHEN COUNT(value) > 0 THEN ROUND(AVG(value), 4) ELSE NULL END AS meanValue,
  MIN(value) AS minValue,
  MAX(value) AS maxValue,
  MIN(validFrom) AS earliestValidFrom,
  MAX(validTo) AS latestValidTo,
  FALSE AS dataEqualsAuthority
FROM ProxyObservationSeries
GROUP BY areaCode, countryIso3, indicatorKind, unit, dataOrigin
ORDER BY areaCode ASC, indicatorKind ASC, dataOrigin ASC`,

  'latent-hypotheses-with-loadings': `SELECT
  h.latentId,
  h.label,
  h.scaleLevel,
  h.extractionMethod,
  h.relationKind,
  h.confidence,
  h.falsifiersJson,
  h.falsifierCount,
  h.epistemicStatus,
  h.observedPromotion,
  h.verdictProhibited,
  h.proposalOnly,
  h.grantsAuthority,
  h.dataEqualsAuthority,
  h.executionEnabled,
  h.piiExcluded,
  h.fullTextBytesHeld,
  l.loadingId,
  l.seriesId,
  l.indicatorKind,
  l.lagPeriods,
  l.weight,
  l.explainedVarianceShare,
  s.areaCode,
  s.value AS proxyValue,
  s.unit,
  s.dataOrigin,
  l.validFrom,
  l.validTo
FROM LatentEntityHypothesis h
INNER JOIN LatentIndicatorLoading l
  ON l.latentId = h.latentId
INNER JOIN ProxyObservationSeries s
  ON s.seriesId = l.seriesId
WHERE h.scaleLevel = 'L0-earth-surface'
  AND h.epistemicStatus = 'hypothesis'
  AND h.observedPromotion = 'forbidden'
ORDER BY h.latentId ASC, l.loadingId ASC`,

  'latent-entity-links': `SELECT
  k.linkId,
  k.latentId,
  h.label AS latentLabel,
  h.scaleLevel,
  k.targetDomain,
  k.targetEntityId,
  k.relationKind,
  k.epistemicStatus,
  k.observedPromotion,
  k.promptSha256,
  k.evidenceDigest,
  k.source AS linkSource,
  h.source AS hypothesisSource,
  h.falsifierCount,
  FALSE AS dataEqualsAuthority
FROM LatentToEntityLink k
INNER JOIN LatentEntityHypothesis h
  ON h.latentId = k.latentId
WHERE h.scaleLevel = 'L0-earth-surface'
  AND h.epistemicStatus = 'hypothesis'
  AND h.observedPromotion = 'forbidden'
  AND k.epistemicStatus = 'hypothesis'
  AND k.observedPromotion = 'forbidden'
ORDER BY k.targetDomain ASC, k.linkId ASC`,

  'latent-lineage-transitions': `WITH out_deg AS (
  SELECT fromLatentId AS latentId, COUNT(*) AS fromBranchCount
  FROM LatentLineageAssertion
  WHERE singlePrimaryKeyForced = false
  GROUP BY fromLatentId
),
in_deg AS (
  SELECT toLatentId AS latentId, COUNT(*) AS toBranchCount
  FROM LatentLineageAssertion
  WHERE singlePrimaryKeyForced = false
  GROUP BY toLatentId
)
SELECT
  a.lineageId,
  a.fromLatentId,
  fh.label AS fromLabel,
  a.toLatentId,
  th.label AS toLabel,
  a.transitionKind,
  a.windowFrom,
  a.windowTo,
  a.coassignmentScore,
  a.singlePrimaryKeyForced,
  od.fromBranchCount,
  idg.toBranchCount,
  fh.scaleLevel AS fromScaleLevel,
  th.scaleLevel AS toScaleLevel,
  FALSE AS dataEqualsAuthority
FROM LatentLineageAssertion a
INNER JOIN LatentEntityHypothesis fh
  ON fh.latentId = a.fromLatentId
INNER JOIN LatentEntityHypothesis th
  ON th.latentId = a.toLatentId
INNER JOIN out_deg od
  ON od.latentId = a.fromLatentId
INNER JOIN in_deg idg
  ON idg.latentId = a.toLatentId
WHERE a.singlePrimaryKeyForced = false
  AND fh.scaleLevel = 'L0-earth-surface'
  AND th.scaleLevel = 'L0-earth-surface'
ORDER BY a.windowFrom ASC, a.transitionKind ASC, a.lineageId ASC`,

  'latent-l0-geo-projection': `WITH loading_stats AS (
  SELECT
    latentId,
    COUNT(*) AS loadingCount,
    ROUND(MAX(ABS(weight)), 4) AS maxAbsWeight
  FROM LatentIndicatorLoading
  GROUP BY latentId
),
link_stats AS (
  SELECT
    latentId,
    COUNT(*) AS entityLinkCount
  FROM LatentToEntityLink
  WHERE epistemicStatus = 'hypothesis'
    AND observedPromotion = 'forbidden'
  GROUP BY latentId
)
SELECT
  h.latentId,
  h.label,
  h.domainSummary,
  h.scaleLevel,
  h.primaryLat,
  h.primaryLon,
  h.primaryAreaCode,
  h.primaryGeoLabel,
  h.geoRefsJson,
  h.geoRefCount,
  h.validFrom,
  h.validTo,
  h.extractionMethod,
  h.relationKind,
  h.confidence,
  h.falsifierCount,
  COALESCE(ls.loadingCount, 0) AS loadingCount,
  ls.maxAbsWeight,
  COALESCE(ks.entityLinkCount, 0) AS entityLinkCount,
  h.epistemicStatus,
  h.observedPromotion,
  h.verdictProhibited,
  h.proposalOnly,
  h.grantsAuthority,
  h.dataEqualsAuthority,
  h.executionEnabled,
  h.piiExcluded,
  h.fullTextBytesHeld
FROM LatentEntityHypothesis h
LEFT JOIN loading_stats ls
  ON ls.latentId = h.latentId
LEFT JOIN link_stats ks
  ON ks.latentId = h.latentId
WHERE h.scaleLevel = 'L0-earth-surface'
  AND h.primaryLat IS NOT NULL
  AND h.primaryLon IS NOT NULL
  AND h.epistemicStatus = 'hypothesis'
  AND h.observedPromotion = 'forbidden'
  AND h.verdictProhibited = true
  AND h.piiExcluded = true
  AND h.fullTextBytesHeld = 0
ORDER BY h.validFrom ASC, h.primaryAreaCode ASC, h.latentId ASC`,
});

export type LatentEntityQueryId = keyof typeof LATENT_ENTITY_SQL_QUERIES;

export const LATENT_ENTITY_QUERY_IDS: readonly LatentEntityQueryId[] = Object.freeze(
  Object.keys(LATENT_ENTITY_SQL_QUERIES) as LatentEntityQueryId[],
);

const LIST_L0_GEO_BY_AREA_SQL = `DECLARE @areaCode STRING = 'all';
SELECT
  h.latentId,
  h.label,
  h.scaleLevel,
  h.primaryLat,
  h.primaryLon,
  h.primaryAreaCode,
  h.primaryGeoLabel,
  h.validFrom,
  h.validTo,
  h.extractionMethod,
  h.relationKind,
  h.confidence,
  h.falsifierCount,
  h.epistemicStatus,
  h.observedPromotion,
  h.proposalOnly,
  h.grantsAuthority,
  h.dataEqualsAuthority,
  h.executionEnabled
FROM LatentEntityHypothesis h
WHERE h.scaleLevel = 'L0-earth-surface'
  AND h.epistemicStatus = 'hypothesis'
  AND h.observedPromotion = 'forbidden'
  AND (@areaCode = 'all' OR h.primaryAreaCode = @areaCode)
ORDER BY h.validFrom ASC, h.latentId ASC`;

export function latentEntityReadOnlySqlFunctions() {
  return {
    listLatentL0GeoProjectionByArea: defineOntologySqlFunction({
      apiName: 'listLatentL0GeoProjectionByArea',
      description: 'List L0 earth-surface latent entity hypotheses optionally filtered by areaCode (read-only).',
      sql: LIST_L0_GEO_BY_AREA_SQL,
    }),
    summarizeLatentProxyPanel: defineOntologySqlFunction({
      apiName: 'summarizeLatentProxyPanel',
      description: 'Roll up regional proxy observation series preserving null unmeasured counts (read-only).',
      sql: LATENT_ENTITY_SQL_QUERIES['latent-proxy-panel-rollup'],
    }),
  };
}

export function buildLatentEntitySqlSnapshot(
  bundle: LatentEntityBundle,
  opts: { id?: string } = {},
): LatentEntitySnapshotBuildResult {
  return buildLatentEntityOntologySnapshot(bundle, {
    id: opts.id ?? 'senzai-latent-entity-sql-snapshot',
    sqlFunctions: Object.values(latentEntityReadOnlySqlFunctions()),
  });
}

export interface LatentEntitySqlQuerySummary {
  queryId: LatentEntityQueryId;
  basisCid: string;
  readOnly: boolean;
  rowCount: number;
  scannedRows: number;
  columns: readonly string[];
  rows: readonly Record<string, unknown>[];
  outputSha256: string;
}

export function evaluateLatentEntitySqlQueries(
  snapshot: LatentEntitySnapshotBuildResult['verified'],
  opts: { allowedSources?: string[] } = {},
): LatentEntitySqlQuerySummary[] {
  const allowedSources = opts.allowedSources !== undefined ? opts.allowedSources : latentEntityAllowedSources();
  const entries = Object.entries(LATENT_ENTITY_SQL_QUERIES) as Array<[LatentEntityQueryId, string]>;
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

export function computeLatentQueriesOutputSha256(
  summaries: readonly LatentEntitySqlQuerySummary[],
): string {
  return sha256Prefixed(canonicalJsonStringify(summaries.map((s) => ({
    queryId: s.queryId,
    outputSha256: s.outputSha256,
    rowCount: s.rowCount,
  }))));
}
