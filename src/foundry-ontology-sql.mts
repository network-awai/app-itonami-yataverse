import { ARROW_IPC_MIME, encodeArrowIpcStream } from './ontology-flight-sql.mts';
import { parseInt64 } from './ontology-sql-int64.mts';
import { isSqlFloatingType } from './ontology-sql-float-text.mts';
import { commonSqlType, nativeSqlType, type SqlArrowType } from './ontology-sql-types.mts';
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

function parameterValue(value: unknown, depth = 0): unknown {
  if (!object(value) || depth >= 32) invalid('parameters');
  const next = (item: unknown) => parameterValue(item, depth + 1);
  switch (value.type) {
    case 'null': return null;
    case 'boolean':
      if (typeof value.value === 'boolean') return value.value;
      break;
    case 'double':
      if (typeof value.value === 'number' && Number.isFinite(value.value)) return value.value;
      break;
    case 'float':
      if (typeof value.value === 'number') {
        const rounded = Math.fround(value.value);
        if (Number.isFinite(rounded)) return rounded;
      }
      break;
    case 'integer':
    case 'short': {
      const bits = value.type === 'short' ? 16 : 32;
      const limit = 2 ** (bits - 1);
      if (typeof value.value === 'number' && Number.isInteger(value.value)
          && value.value >= -limit && value.value < limit) return value.value;
      break;
    }
    case 'long': {
      if (typeof value.value !== 'string' || !/^-?\d+$/.test(value.value)) break;
      const parsed = parseInt64(value.value);
      if (parsed !== undefined) return parsed;
      break;
    }
    case 'date':
    case 'decimal':
    case 'string':
    case 'timestamp':
      if (typeof value.value === 'string') return value.value;
      break;
    case 'any':
      if (Object.hasOwn(value, 'value')) return value.value;
      break;
    case 'list':
      if (Array.isArray(value.values)) return value.values.map(next);
      break;
    case 'map':
      if (object(value.values)) return Object.fromEntries(Object.entries(value.values).map(([key, item]) => [key, next(item)]));
      break;
    case 'struct':
      if (!Array.isArray(value.structElements)) break;
      return Object.fromEntries(value.structElements.map((entry) => {
        if (!object(entry) || typeof entry.structElementName !== 'string') invalid('parameters');
        return [entry.structElementName, next(entry.structElementValue)];
      }));
  }
  return invalid('parameters');
}

function parameterType(value: unknown, depth = 0): SqlArrowType | undefined {
  if (!object(value) || depth >= 32) return undefined;
  if (value.type === 'null') return 'Null';
  if (value.type === 'list' && Array.isArray(value.values)) {
    const element = value.values.map(item => parameterType(item, depth + 1)).reduce(commonSqlType, 'Null');
    return element === undefined ? undefined : { kind: 'List', element };
  }
  return typeof value.type === 'string' ? nativeSqlType(value.type) : undefined;
}

function decodeParameters(parameters: unknown) {
  if (parameters === undefined) return {};
  if (!object(parameters)) return invalid('parameters');
  let entries: [string, unknown][];
  if (parameters.type === 'namedParameterMapping' && object(parameters.mapping)) {
    entries = Object.entries(parameters.mapping);
  } else if (parameters.type === 'unnamedParameterValues' && Array.isArray(parameters.values)) {
    entries = parameters.values.map((value, index) => [`\0${index}`, value]);
  } else {
    return invalid('parameters');
  }
  const values = Object.fromEntries(entries.map(([name, value]) => [name, parameterValue(value)]));
  const parameterTypes = Object.fromEntries(entries.flatMap(([name, raw]) => {
    const type = parameterType(raw);
    return isSqlFloatingType(type) || type === 'TimestampMicrosecond'
      || (typeof type === 'object' && type.kind === 'List' && (isSqlFloatingType(type.element) || type.element === 'TimestampMicrosecond'))
      ? [[name, type] as const] : [];
  }));
  return { parameters: values, parameterTypes };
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
  return { query, ontologyIdentifier, branch, scenarioRid, dryRun, rowLimit, tableProviders, ...decodeParameters(body.parameters) };
}

export function executeFoundryOntologySql(
  snapshot: Snapshot, request: ReturnType<typeof parseOntologySqlRequest>, hardLimits?: SqlLimits,
  materializeTableProviders?: MaterializeSqlProviders,
): Uint8Array {
  if (request.scenarioRid !== undefined) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedParameter', { parameter: 'scenarioRid' });
  }
  if (request.tableProviders.size && !materializeTableProviders) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedParameter', { parameter: 'tableProviders' });
  }
  const options = {
    dialect: 'palantir',
    parameters: request.parameters,
    parameterTypes: request.parameterTypes,
    branch: request.branch,
    resultRowLimit: request.rowLimit ?? PALANTIR_MAX_RESULT_ROWS,
    hardLimits,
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
    const { tableName, scannedRows, maxScanRows } = err.parameters ?? {};
    if (err.code === 'sql-unknown-table' && isOntologySqlObjectTypeRid(tableName)) {
      throw new StoreError(404, 'NOT_FOUND', 'OntologyObjectTypeNotFound', { objectTypeRid: tableName });
    }
    if (err.code === 'scan-limit-exceeded' && typeof scannedRows === 'number' && typeof maxScanRows === 'number') {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'OntologyQueryNestedObjectSetTooLarge', {
        nestedObjectSetSize: scannedRows, maxAllowedNestedObjectSetSize: maxScanRows,
      });
    }
    const syntax = ['sql-syntax-error', 'sql-write-refused', 'sql-unsupported-construct', 'sql-query-too-large'].includes(err.code);
    throw new StoreError(
      syntax ? 400 : 500,
      syntax ? 'INVALID_ARGUMENT' : 'INTERNAL',
      syntax ? 'QueryParseError' : 'OntologyQueryFailed',
      { errorMessage: err.message },
    );
  }
}
