import { castDecimal } from './ontology-sql-decimal.mts';
import { isSqlTimestampType, parseSqlTimestamp } from './ontology-sql-datetime.mts';
import { parseInt64 } from './ontology-sql-int64.mts';
import { declaredColumnTypes, validStructFieldNames, type SqlArrowType } from './ontology-sql-types.mts';
import { isAttachmentReference } from './osdk/attachment-values.mts';
import { isPublicMediaReference } from './osdk/media-references.mts';
import type { SqlTable } from './osdk/sql-object-set-tables.mts';

type DatasetColumn = { name: string; type: string };
export type DatasetTable = { columns: DatasetColumn[]; rows: Record<string, unknown>[] };

type Fail = (code: string, message: string) => never;
export const datasetTableMaxRows = 10_000;
const maxTables = 64;
const maxColumns = 256;
const integerBounds = new Map<string, [number, number]>([
  ['Int8', [-128, 127]], ['Int16', [-32768, 32767]], ['Int32', [-2147483648, 2147483647]],
]);

function plain(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value)));
}

function validCell(value: unknown, type: SqlArrowType): boolean {
  if (value === null) return true;
  if (typeof type === 'object') {
    if (type.kind === 'Decimal') return Boolean(castDecimal(value, type));
    if (type.kind === 'List') return Array.isArray(value) && value.every(item => validCell(item, type.element));
    if (type.kind === 'Struct') return plain(value) && Object.keys(value).every(name =>
      type.fields.some(field => field.name === name && validCell(value[name], field.type)))
      // Attachment / mediaReference descriptors are exact-shape Struct values (AWAI-4607).
      && (isAttachmentStruct(type) ? isAttachmentReference(value)
        : isMediaReferenceStruct(type) ? isPublicMediaReference(value) : true);
    const pairs = Array.isArray(value) ? value : plain(value) && type.key === 'Utf8' ? Object.entries(value) : undefined;
    return Boolean(pairs?.every(pair => Array.isArray(pair) && pair.length === 2
      && pair[0] != null && validCell(pair[0], type.key) && validCell(pair[1], type.value)));
  }
  if (type === 'Utf8') return typeof value === 'string';
  if (type === 'Binary') return value instanceof Uint8Array;
  if (type === 'Bool') return typeof value === 'boolean';
  if (type === 'Int64') return parseInt64(value) !== undefined;
  if (isSqlTimestampType(type)) return typeof value === 'string' && Boolean(parseSqlTimestamp(value, type));
  if (type === 'Date32') {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Boolean(parseSqlTimestamp(value + 'T00:00:00Z'));
  }
  if (type === 'Float32' || type === 'Float64') return typeof value === 'number' && Number.isFinite(value);
  const bound = integerBounds.get(type);
  return Boolean(bound && typeof value === 'number' && Number.isInteger(value) && bound[0] <= value && value <= bound[1]);
}

function isAttachmentStruct(type: SqlArrowType): boolean {
  return typeof type === 'object' && type.kind === 'Struct' && type.fields.length === 1
    && type.fields[0].name === 'rid' && type.fields[0].type === 'Utf8';
}

function isMediaReferenceStruct(type: SqlArrowType): boolean {
  return typeof type === 'object' && type.kind === 'Struct' && type.fields.length === 2
    && type.fields[0].name === 'mimeType' && type.fields[0].type === 'Utf8'
    && type.fields[1].name === 'reference'
    && typeof type.fields[1].type === 'object'
    && (type.fields[1].type as { kind?: string }).kind === 'Struct';
}

function datasetColumnTypes(columns: DatasetColumn[]) {
  return declaredColumnTypes(Object.fromEntries(columns.map(({ name, type }) => [name, type])));
}

export function normalizeDatasetTables(value: unknown, maxRows: number, fail: Fail): Record<string, DatasetTable> {
  if (!plain(value) || Object.keys(value).length > maxTables) fail('invalid-dataset-tables', 'invalid table collection');
  let totalRows = 0;
  return Object.fromEntries(Object.entries(value).map(([name, table]) => {
    if (!validStructFieldNames([name]) || name.length > 128 || !plain(table)
        || !Array.isArray(table.columns) || table.columns.length === 0 || table.columns.length > maxColumns
        || !Array.isArray(table.rows) || !validStructFieldNames(table.columns.map(column => column?.name))) {
      fail('invalid-dataset-table', name);
    }
    totalRows += table.rows.length;
    if (totalRows > maxRows) fail('limit-exceeded', 'dataset rows');
    const columns = table.columns.map(column => {
      if (!plain(column) || typeof column.name !== 'string' || column.name.length > 128 ||
          typeof column.type !== 'string' || column.type.length > 1024) fail('invalid-dataset-column', name);
      return { name: column.name, type: column.type };
    });
    const types = datasetColumnTypes(columns);
    if (types.size !== columns.length) fail('invalid-dataset-column-type', name);
    const rows = table.rows.map(row => {
      if (!plain(row) || Object.keys(row).some(key => !types.has(key))) fail('invalid-dataset-row', name);
      return Object.fromEntries(columns.map(column => {
        const cell = Object.hasOwn(row, column.name) ? row[column.name] : null;
        if (!validCell(cell, types.get(column.name)!)) fail('invalid-dataset-cell', column.name);
        return [column.name, cell];
      }));
    });
    return [name, { columns, rows }];
  }));
}

export function datasetSqlTable(name: string, table: DatasetTable): SqlTable {
  return {
    name, tableKind: 'dataset', rows: table.rows,
    columnMap: new Map(table.columns.map(({ name: column }) => [column.toLowerCase(), column])),
    columnTypes: datasetColumnTypes(table.columns),
  };
}
