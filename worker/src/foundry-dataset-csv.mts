import type { DatasetFieldSchema } from '@osdk/foundry.core/v2';
import { datasetTableMaxRows, normalizeDatasetTables, type DatasetTable } from '../../src/foundry-dataset-tables.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { datasetScalarFields } from './foundry-dataset-schemas.mts';

const numberPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const integerPattern = /^[+-]?\d+$/;
const tooManyRows = (datasetRid: string) =>
  new StoreError(400, 'INVALID_ARGUMENT', 'ReadTableRowLimitExceeded', { datasetRid });
const unsupported = (datasetRid: string) =>
  new StoreError(400, 'INVALID_ARGUMENT', 'DatasetReadNotSupported', { datasetRid });
const csvError = (datasetRid: string, message: string) =>
  new StoreError(500, 'INTERNAL', 'ReadTableError', { datasetRid, message });

type CsvCell = string | null;

/** Parse default comma and double-quote CSV without using the input to infer its schema. */
function* csvRows(text: string, width: number, datasetRid: string) {
  let offset = 0;
  let row: CsvCell[] = [];
  const invalid = () => csvError(datasetRid, 'Malformed CSV data.');
  while (offset < text.length) {
    // Skip an empty physical line. A delimiter or a quoted empty field forms a record.
    if (row.length === 0 && (text[offset] === '\r' || text[offset] === '\n')) {
      if (text[offset++] === '\r' && text[offset] === '\n') offset++;
      continue;
    }
    let field: CsvCell;
    if (text[offset] === '"') {
      const start = ++offset;
      let quote = text.indexOf('"', start);
      while (quote >= 0 && text[quote + 1] === '"') quote = text.indexOf('"', quote + 2);
      if (quote < 0) throw invalid();
      field = text.slice(start, quote).replaceAll('""', '"');
      offset = quote + 1;
    } else {
      const start = offset;
      for (; offset < text.length; offset++) {
        const next = text[offset];
        if (next === ',' || next === '\r' || next === '\n') break;
        if (next === '"') throw invalid();
      }
      field = text.slice(start, offset) || null;
    }
    row.push(field);
    if (row.length > width) throw invalid();
    const separator = text[offset++];
    if (separator === ',' && offset < text.length) continue;
    if (separator === ',') row.push(null);
    else if (separator === '\r' && text[offset] === '\n') offset++;
    else if (separator !== undefined && separator !== '\r' && separator !== '\n') throw invalid();
    if (row.length !== width) throw invalid();
    yield row;
    row = [];
  }
}

function fieldType(field: DatasetFieldSchema, datasetRid: string): string {
  if (field.type === 'BINARY') throw unsupported(datasetRid);
  if (field.type === 'DECIMAL') return `decimal(${field.precision ?? 10},${field.scale ?? 0})`;
  const type = datasetScalarFields[field.type];
  if (!type) throw unsupported(datasetRid);
  return type;
}

function typedCell(raw: CsvCell, field: DatasetFieldSchema, datasetRid: string): unknown {
  const invalid = () => csvError(datasetRid, 'A CSV value does not match the registered schema.');
  if (raw === null) {
    if (!field.nullable) throw invalid();
    return null;
  }
  if (field.type === 'STRING') return raw;
  const value = raw.trim();
  if (field.type === 'BOOLEAN') {
    if (/^true$/i.test(value)) return true;
    if (/^false$/i.test(value)) return false;
    throw invalid();
  }
  if (field.type === 'BYTE' || field.type === 'SHORT' || field.type === 'INTEGER' || field.type === 'LONG') {
    if (!integerPattern.test(value)) throw invalid();
    return field.type === 'LONG' ? value : Number(value);
  }
  if (field.type === 'FLOAT' || field.type === 'DOUBLE' || field.type === 'DECIMAL') {
    if (!numberPattern.test(value)) throw invalid();
    if (field.type === 'DECIMAL') return value;
    const number = Number(value);
    if (!Number.isFinite(field.type === 'FLOAT' ? Math.fround(number) : number)) throw invalid();
    return number;
  }
  return value; // DATE and TIMESTAMP are validated with the native Dataset table types.
}

export function decodeCsvDataset(datasetRid: string, fields: DatasetFieldSchema[], files: readonly { bytes: Uint8Array }[],
  rowLimit?: number,
): DatasetTable {
  const columns = fields.map(field => ({ name: field.name!, type: fieldType(field, datasetRid) }));
  if (!columns.length) throw unsupported(datasetRid);
  const rows: Record<string, unknown>[] = [];
  const limit = rowLimit ?? Number.MAX_SAFE_INTEGER;
  for (const file of files) {
    if (rows.length === limit) break;
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(file.bytes); }
    catch { throw csvError(datasetRid, 'CSV data must be UTF-8.'); }
    for (const row of csvRows(text, columns.length, datasetRid)) {
      if (rows.length === datasetTableMaxRows) throw tooManyRows(datasetRid);
      rows.push(Object.fromEntries(columns.map(({ name }, index) =>
        [name, typedCell(row[index], fields[index], datasetRid)])));
      if (rows.length === limit) break;
    }
  }
  const candidate = { columns, rows };
  return normalizeDatasetTables({ input: candidate }, datasetTableMaxRows,
    () => { throw csvError(datasetRid, 'CSV data does not match the registered schema.'); }).input;
}
