import { ARROW_IPC_MIME, encodeArrowIpcStream } from './ontology-flight-sql.mts';
import { decodeOntologySqlParameters } from './foundry-ontology-sql-parameters.mts';
import { DEFAULT_SQL_LIMITS, executeSql, isOntologySqlObjectTypeRid, PALANTIR_MAX_RESULT_ROWS, SqlError, validateSql } from './ontology-sql.mts';
import { StoreError } from './osdk/store.mts';
import { supportsObjectSet } from './osdk/object-set-validation.mts';
import type { MaterializeSqlProviders } from './osdk/sql-object-set-tables.mts';

export const ONTOLOGY_SQL_CONTENT_TYPE = ARROW_IPC_MIME;
export const ONTOLOGY_SQL_EXECUTE_SCOPE = 'api:sql-queries-execute';
export const ONTOLOGY_SQL_BODY_LIMIT = 64 * 1024;

type JsonObject = Record<string, unknown>;
type Snapshot = Parameters<typeof executeSql>[0];
type SqlLimits = { [Key in keyof typeof DEFAULT_SQL_LIMITS]?: number };

function object(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function invalid(parameter: string): never {
  throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidSqlQueryParameter', { parameter });
}

export function requireOntologySqlPreview(search: URLSearchParams): void {
  const values = search.getAll('preview');
  if (values.length !== 1 || values[0] !== 'true') {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'PreviewModeRequired');
  }
}

export function parseOntologySqlRequest(body: unknown) {
  if (!object(body) || typeof body.query !== 'string' || !body.query.trim()) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidSqlQuery');
  }
  const { query, ontologyIdentifier, branch, scenarioRid, dryRun, rowLimit } = body;
  if (ontologyIdentifier !== undefined && (typeof ontologyIdentifier !== 'string' || !ontologyIdentifier)) invalid('ontologyIdentifier');
  if (branch !== undefined && (typeof branch !== 'string' || !branch)) invalid('branch');
  if (dryRun !== undefined && typeof dryRun !== 'boolean') invalid('dryRun');
  if (rowLimit !== undefined && (typeof rowLimit !== 'number' || !Number.isSafeInteger(rowLimit) || rowLimit < 0)) invalid('rowLimit');

  if (scenarioRid !== undefined && (typeof scenarioRid !== 'string' || !scenarioRid)) invalid('scenarioRid');
  const tableProviders = new Map<string, Record<string, any>>();
  if (body.tableProviders !== undefined) {
    if (ontologyIdentifier === undefined) invalid('ontologyIdentifier');
    if (!object(body.tableProviders) || Object.keys(body.tableProviders).length > 32) invalid('tableProviders');
    for (const [name, objectSet] of Object.entries(body.tableProviders)) {
      const normalized = name.toLowerCase();
      if (!name.trim() || name !== name.trim() || name.length > 256 || /[\u0000-\u001F\u007F]/.test(name)
          || normalized === '__dual' || tableProviders.has(normalized) || !supportsObjectSet(objectSet)) {
        invalid('tableProviders');
      }
      tableProviders.set(normalized, objectSet as Record<string, any>);
    }
  }
  return { query, ontologyIdentifier, branch, scenarioRid, dryRun, rowLimit, tableProviders, ...decodeOntologySqlParameters(body.parameters) };
}

export function executeFoundryOntologySql(
  snapshot: Snapshot, request: ReturnType<typeof parseOntologySqlRequest>, hardLimits?: SqlLimits,
  materializeTableProviders?: MaterializeSqlProviders, verifiedSourceRows?: number,
  allowExtensions = false,
): Uint8Array {
  if (request.scenarioRid !== undefined) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedParameter', { parameter: 'scenarioRid' });
  }
  if (request.tableProviders.size && !materializeTableProviders) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedParameter', { parameter: 'tableProviders' });
  }
  const options = {
    dialect: 'palantir',
    ontologyFunctions: !allowExtensions,
    parameters: request.parameters,
    parameterTypes: request.parameterTypes,
    branch: request.branch,
    resultRowLimit: request.rowLimit ?? PALANTIR_MAX_RESULT_ROWS,
    hardLimits, verifiedSourceRows,
    materializeTableProviders,
    describeResult: true,
  };
  try {
    if (request.dryRun) {
      validateSql(snapshot, request.query, options);
      return encodeArrowIpcStream({});
    }
    const result = executeSql(snapshot, request.query, options);
    const arrow = encodeArrowIpcStream(result);
    if (arrow.byteLength > result.limits.maxOutputBytes) {
      throw new SqlError('output-size-exceeded', 'Arrow result exceeds the output limit');
    }
    return arrow;
  } catch (err) {
    if (!(err instanceof SqlError)) throw err;
    if (err.code === 'sql-timeout') {
      throw new StoreError(500, 'INTERNAL', 'NotEnoughSparkResources', { errorMessage: err.message });
    }
    const { tableName, scannedRows, maxScanRows } = err.parameters ?? {};
    if (err.code === 'sql-unknown-table' && isOntologySqlObjectTypeRid(tableName)) {
      throw new StoreError(404, 'NOT_FOUND', 'OntologyObjectTypeNotFound', { objectTypeRid: tableName });
    }
    if (err.code === 'scan-limit-exceeded' && typeof scannedRows === 'number' && typeof maxScanRows === 'number') {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'OntologyQueryNestedObjectSetTooLarge', {
        nestedObjectSetSize: scannedRows, maxAllowedNestedObjectSetSize: maxScanRows,
      });
    }
    const invalidPagination = err.code === 'result-limit-exceeded' && err.parameters?.paginationLimit !== undefined;
    const syntax = invalidPagination
      || ['sql-syntax-error', 'sql-write-refused', 'sql-unsupported-construct', 'sql-query-too-large', 'sql-unbound-parameter'].includes(err.code);
    throw new StoreError(
      syntax ? 400 : 500,
      syntax ? 'INVALID_ARGUMENT' : 'INTERNAL',
      syntax ? 'QueryParseError' : 'OntologyQueryFailed',
      { errorMessage: err.message },
    );
  }
}
