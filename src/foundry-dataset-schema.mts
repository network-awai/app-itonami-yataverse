import { createHash } from 'node:crypto';
import type { DatasetFieldSchema, DatasetSchema } from '@osdk/foundry.core/v2';
import type { DataframeReader } from '@osdk/foundry.datasets';
import {
  isDatasetBranch, isDatasetRid, isDatasetTransactionRid, looksLikeDatasetResourceId,
} from './foundry-dataset-reference.mts';
import { datasetSqlTable, datasetTableMaxRows, type DatasetTable } from './foundry-dataset-tables.mts';
import { serializeSavedSql, validateSavedSqlFormat, type SavedSqlFormat } from './foundry-saved-sql.mts';
import { parseSqlTimestamp } from './ontology-sql-datetime.mts';
import { readTypedSqlValue } from './ontology-sql-map.mts';
import { SqlError } from './ontology-sql.mts';
import type { ScalarArrowType, SqlArrowType } from './ontology-sql-types.mts';
import { StoreError } from './osdk/store.mts';

export const DATASET_SCHEMA_BODY_LIMIT = 64 * 1024;
export const DATASET_SCHEMA_BATCH_BODY_LIMIT = 2 * 1024 * 1024;
export const MAX_SCHEMA_BATCH_SIZE = 1_000;
export const MAX_TABLE_OUTPUT_BYTES = 4 * 1024 * 1024;
export const DATASET_SCHEMA_VERSION_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const DATASET_DATAFRAME_READERS = ['AVRO', 'CSV', 'PARQUET', 'DATASOURCE'] as const;

const fieldTypes: ReadonlySet<string> = new Set<DatasetFieldSchema['type']>([
  'ARRAY', 'BINARY', 'BOOLEAN', 'BYTE', 'DATE', 'DECIMAL', 'DOUBLE', 'FLOAT',
  'INTEGER', 'LONG', 'MAP', 'SHORT', 'STRING', 'STRUCT', 'TIMESTAMP',
]);

export const datasetScalarFields: Partial<Record<DatasetFieldSchema['type'], string>> = {
  STRING: 'string', BINARY: 'binary', BOOLEAN: 'boolean', BYTE: 'byte', SHORT: 'short', INTEGER: 'integer', LONG: 'long',
  FLOAT: 'float', DOUBLE: 'double', DATE: 'date', TIMESTAMP: 'timestamp',
};

const schemaTypes: Record<Exclude<ScalarArrowType, 'Null'>, DatasetFieldSchema['type']> = {
  Bool: 'BOOLEAN', Utf8: 'STRING', Binary: 'BINARY', Int8: 'BYTE', Int16: 'SHORT', Int32: 'INTEGER', Int64: 'LONG',
  Float32: 'FLOAT', Float64: 'DOUBLE', Date32: 'DATE',
  // Dataset schema has one TIMESTAMP enum. Arrow table reads preserve the timezone bit.
  TimestampMicrosecond: 'TIMESTAMP', TimestampMicrosecondNTZ: 'TIMESTAMP',
};

const commonFields = new Set(['type', 'name', 'nullable', 'customMetadata', 'userDefinedTypeClass']);
const typeFields: Partial<Record<DatasetFieldSchema['type'], string[]>> = {
  ARRAY: ['arraySubtype'], DECIMAL: ['precision', 'scale'], MAP: ['mapKeyType', 'mapValueType'], STRUCT: ['subSchemas'],
};

const invalidSchema = (message: string) =>
  new StoreError(400, 'INVALID_ARGUMENT', 'InvalidSchema', { errorType: 'INVALID_SCHEMA', message });

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Stable local UUIDs for immutable references that were not supplied in an import. */
export function datasetReferenceUuid(...parts: string[]): string {
  const bytes = createHash('sha256').update(JSON.stringify(parts)).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export function datasetFileSqlType(field: DatasetFieldSchema, datasetRid: string): string {
  switch (field.type) {
    case 'DECIMAL': return `decimal(${field.precision ?? 10},${field.scale ?? 0})`;
    case 'ARRAY': return `array<${datasetFileSqlType(field.arraySubtype!, datasetRid)}>`;
    case 'MAP': return `map<${datasetFileSqlType(field.mapKeyType!, datasetRid)},${datasetFileSqlType(field.mapValueType!, datasetRid)}>`;
    case 'STRUCT':
      return `struct<${field.subSchemas!.map(child =>
        '`' + child.name!.replaceAll('`', '``') + '`:' + datasetFileSqlType(child, datasetRid)).join(',')}>`;
    default: {
      const type = datasetScalarFields[field.type];
      if (!type) throw new StoreError(400, 'INVALID_ARGUMENT', 'DatasetReadNotSupported', { datasetRid });
      return type;
    }
  }
}

export function schemaFieldFromArrowType(type: SqlArrowType, name?: string, nullable = true): DatasetFieldSchema {
  const field = { name, nullable };
  if (type === 'Null') throw new StoreError(503, 'UNAVAILABLE', 'DatasetSqlCatalogUnavailable');
  if (typeof type === 'string') return { ...field, type: schemaTypes[type] };
  if (type.kind === 'Decimal') return { ...field, type: 'DECIMAL', precision: type.precision, scale: type.scale };
  if (type.kind === 'List') return { ...field, type: 'ARRAY', arraySubtype: schemaFieldFromArrowType(type.element) };
  if (type.kind === 'Struct') {
    return { ...field, type: 'STRUCT', subSchemas: type.fields.map(child => schemaFieldFromArrowType(child.type, child.name)) };
  }
  return {
    ...field,
    type: 'MAP',
    mapKeyType: schemaFieldFromArrowType(type.key, undefined, false),
    mapValueType: schemaFieldFromArrowType(type.value),
  };
}

function canonicalJson(value: unknown, depth = 0): unknown {
  if (depth > 64) throw invalidSchema('The schema contains too many levels of nesting.');
  if (typeof value === 'number' && !Number.isFinite(value)) throw invalidSchema('Schema numbers must be finite.');
  if (Array.isArray(value)) return value.map(entry => canonicalJson(entry, depth + 1));
  if (isPlainObject(value)) {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalJson(value[key], depth + 1)]));
  }
  return value;
}

function validateField(value: unknown, named = false): asserts value is DatasetFieldSchema {
  if (!isPlainObject(value) || typeof value.type !== 'string' || !fieldTypes.has(value.type)
      || typeof value.nullable !== 'boolean'
      || ((named || value.name !== undefined) && (typeof value.name !== 'string' || !value.name))
      || (value.customMetadata !== undefined && !isPlainObject(value.customMetadata))
      || (value.userDefinedTypeClass !== undefined && typeof value.userDefinedTypeClass !== 'string')) {
    throw invalidSchema('Each field must declare its type, nullability, and the name where required.');
  }
  const fields = typeFields[value.type as DatasetFieldSchema['type']];
  if (Object.keys(value).some(key => !commonFields.has(key) && !fields?.includes(key))) {
    throw invalidSchema('A field declares attributes that do not apply to its type.');
  }
  switch (value.type) {
    case 'ARRAY':
      validateField(value.arraySubtype);
      break;
    case 'MAP':
      validateField(value.mapKeyType);
      validateField(value.mapValueType);
      if (value.mapKeyType.nullable) throw invalidSchema('Map keys cannot be nullable.');
      break;
    case 'STRUCT':
      validateFieldList(value.subSchemas);
      break;
    case 'DECIMAL': {
      const { precision, scale } = value;
      if ((precision !== undefined && (typeof precision !== 'number' || !Number.isInteger(precision) || precision < 1 || precision > 38))
          || (scale !== undefined && (typeof scale !== 'number' || !Number.isInteger(scale) || scale < 0
              || scale > (typeof precision === 'number' ? precision : 38)))) {
        throw invalidSchema('DECIMAL precision and scale are out of range.');
      }
      break;
    }
  }
}

function validateFieldList(values: unknown): asserts values is DatasetFieldSchema[] {
  if (!Array.isArray(values)) throw invalidSchema('A field list is required.');
  const names = new Set<string>();
  for (const field of values) {
    validateField(field, true);
    if (names.has(field.name!)) throw invalidSchema('Each field in a struct must have a unique name.');
    names.add(field.name!);
  }
}

export function validateDatasetSchemaPayload(value: unknown): DatasetSchema {
  const body = canonicalJson(value);
  if (!isPlainObject(body) || Object.keys(body).length !== 1) {
    throw invalidSchema('A dataset schema must contain fieldSchemaList.');
  }
  validateFieldList(body.fieldSchemaList);
  return { fieldSchemaList: body.fieldSchemaList };
}

export function parsePutDatasetSchemaRequest(body: unknown): {
  branchName?: string;
  endTransactionRid?: string;
  dataframeReader: DataframeReader;
  schema: DatasetSchema;
} {
  if (!isPlainObject(body) || Object.keys(body).some(key => !['branchName', 'endTransactionRid', 'dataframeReader', 'schema'].includes(key))) {
    throw invalidSchema('The schema registration request is invalid.');
  }
  const { branchName, endTransactionRid } = body;
  if (branchName !== undefined && (!isDatasetBranch(branchName) || looksLikeDatasetResourceId.test(branchName))) {
    throw invalidSchema('The branch name is invalid.');
  }
  if (endTransactionRid !== undefined && !isDatasetTransactionRid(endTransactionRid)) {
    throw invalidSchema('The end transaction RID is invalid.');
  }
  const dataframeReader: DataframeReader | undefined = DATASET_DATAFRAME_READERS.find(
    reader => reader === (body.dataframeReader ?? 'PARQUET'),
  );
  if (!dataframeReader || body.dataframeReader === null) throw invalidSchema('The dataframe reader is unknown.');
  const schema = validateDatasetSchemaPayload(body.schema);
  return {
    ...(branchName !== undefined ? { branchName } : {}),
    ...(endTransactionRid !== undefined ? { endTransactionRid } : {}),
    dataframeReader,
    schema,
  };
}

export function parseSchemaBatchRequests(body: unknown) {
  const invalid = (parameter: string): never => {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBatchRequest', {
      parameter,
      maximumBatchSize: MAX_SCHEMA_BATCH_SIZE,
    });
  };
  if (!Array.isArray(body) || body.length > MAX_SCHEMA_BATCH_SIZE) return invalid('body');
  const requests = new Map<string, { branchName?: string; endTransactionRid?: string; versionId?: string }>();
  for (const [index, value] of body.entries()) {
    const parameter = 'body[' + index + ']';
    if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid(parameter);
    const { datasetRid, branchName, endTransactionRid, versionId, ...unknownFields } = value as Record<string, unknown>;
    if (Object.keys(unknownFields).length) return invalid(parameter);
    if (!isDatasetRid(datasetRid)) return invalid(parameter + '.datasetRid');
    if (branchName !== undefined && !isDatasetBranch(branchName)) return invalid(parameter + '.branchName');
    if (endTransactionRid !== undefined && !isDatasetTransactionRid(endTransactionRid)) return invalid(parameter + '.endTransactionRid');
    if (versionId !== undefined && (typeof versionId !== 'string' || !versionId.length)) return invalid(parameter + '.versionId');
    // The response has one slot per RID. Use the last requested selection, even if it is not visible.
    requests.set(datasetRid, { branchName, endTransactionRid, versionId });
  }
  return requests;
}

export function invalidTableSelection(url: URL) {
  return new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
    validCombinations: ['format, columns?, rowLimit?'],
    providedParameters: [...url.searchParams.keys()],
  });
}

export function invalidTableRange(url: URL) {
  return new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
    validCombinations: ['endTransactionRid', 'startTransactionRid and endTransactionRid selecting a supported transaction range'],
    providedParameters: [...url.searchParams.keys()],
  });
}

export function parseTableRowLimit(url: URL): number | undefined {
  const raw = url.searchParams.get('rowLimit');
  if (raw === null) return undefined;
  const limit = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(limit)) throw invalidTableSelection(url);
  return limit;
}

export function serializeDatasetTableResponse(
  datasetRid: string,
  dataset: DatasetTable,
  url: URL,
  format: SavedSqlFormat,
  limit?: number,
): { bytes: Uint8Array; contentType: string } {
  const types = datasetSqlTable(datasetRid, dataset).columnTypes!;
  const requested = url.searchParams.getAll('columns');
  // Generated SDKs repeat the key. Foundry's REST example uses a comma-separated value.
  const projection = !requested.length || (requested.length === 1 && requested[0] === '')
    ? dataset.columns.map(({ name }) => name)
    : requested.length === 1 && !types.has(requested[0]) ? requested[0].split(',') : requested;
  if (new Set(projection).size !== projection.length || projection.some(column => !types.has(column))) {
    throw invalidTableSelection(url);
  }
  const count = Math.min(limit ?? dataset.rows.length, dataset.rows.length);
  if (count > datasetTableMaxRows) throw new StoreError(400, 'INVALID_ARGUMENT', 'ReadTableRowLimitExceeded', { datasetRid });
  const columnTypes = new Map(projection.map(column => [column, types.get(column)!]));
  try {
    const result = { columns: projection, columnTypes, rows: [] as Record<string, unknown>[] };
    validateSavedSqlFormat(format, result);
    for (const row of dataset.rows.slice(0, count)) {
      result.rows.push(Object.fromEntries(projection.map(column => [
        column, readTypedSqlValue(row[column], columnTypes.get(column), SqlError),
      ])));
    }
    const { bytes, contentType } = serializeSavedSql(format, result);
    if (bytes.byteLength > MAX_TABLE_OUTPUT_BYTES) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'DatasetReadNotSupported', { datasetRid });
    }
    return { bytes, contentType };
  } catch (failure) {
    if (!(failure instanceof SqlError)) throw failure;
    if (failure.code === 'ColumnTypesNotSupported') {
      throw new StoreError(400, 'INVALID_ARGUMENT', failure.code, { datasetRid });
    }
    throw new StoreError(500, 'INTERNAL', 'ReadTableError', { datasetRid, message: 'Unable to encode the registered table' });
  }
}

const transactionTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.(\d{1,9}))?(?:Z|[+-]\d{2}:\d{2})$/;

export function transactionTimestampNanos(value: string): bigint | undefined {
  const match = transactionTimestamp.exec(value);
  const instant = match && parseSqlTimestamp(value);
  if (!instant) return undefined;
  const subMicroseconds = (match[1] ?? '').padEnd(9, '0').slice(6);
  return instant.microsSinceEpoch * 1000n + BigInt(subMicroseconds);
}
