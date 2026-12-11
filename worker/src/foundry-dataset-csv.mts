import { createHash } from 'node:crypto';
import type { DatasetFieldSchema } from '@osdk/foundry.core/v2';
import { datasetTableMaxRows, normalizeDatasetTables, type DatasetTable } from '../../src/foundry-dataset-tables.mts';
import { compareCodeUnits } from '../../src/ontology.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { datasetFileView, type DatasetFileRange } from './foundry-dataset-files.mts';
import type { DatasetResolver, DatasetResource, DatasetSnapshot } from './foundry-dataset-reads.mts';
import type { DatasetSchemaRegistry } from './foundry-dataset-schemas.mts';

const csvTypes: Partial<Record<DatasetFieldSchema['type'], string>> = {
  STRING: 'string', BOOLEAN: 'boolean', BYTE: 'byte', SHORT: 'short', INTEGER: 'integer', LONG: 'long',
  FLOAT: 'float', DOUBLE: 'double', DATE: 'date', TIMESTAMP: 'timestamp',
};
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
  if (field.type === 'DECIMAL') return `decimal(${field.precision ?? 10},${field.scale ?? 0})`;
  const type = csvTypes[field.type];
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

export type FileDatasetTable = {
  binding: string;
  decode(rowLimit?: number): DatasetTable;
};

export async function csvDatasetSource(resolver: DatasetResolver, schemas: DatasetSchemaRegistry,
  resource: DatasetResource, selected: DatasetSnapshot, range?: DatasetFileRange,
): Promise<FileDatasetTable | undefined> {
  const registered = await schemas.registration(resource.rid, selected);
  if (registered?.dataframeReader !== 'CSV') return undefined;
  const { response } = registered;
  const { files, bindings } = await datasetFileView(resolver, resource, selected.endTransactionRid, range);
  const binding = createHash('sha256').update(JSON.stringify(['csv', response.versionId, bindings])).digest('hex');
  return {
    binding,
    decode(rowLimit?: number) {
      const { fieldSchemaList } = response.schema;
      const columns = fieldSchemaList.map(field => ({ name: field.name!, type: fieldType(field, resource.rid) }));
      if (!columns.length) throw unsupported(resource.rid);
      const rows: Record<string, unknown>[] = [];
      const limit = rowLimit ?? Number.MAX_SAFE_INTEGER;
      const order = [...files.values()].sort((left, right) => compareCodeUnits(left.path, right.path));
      for (const file of order) {
        if (rows.length === limit) break;
        let text: string;
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(file.bytes); }
        catch { throw csvError(resource.rid, 'CSV data must be UTF-8.'); }
        for (const row of csvRows(text, columns.length, resource.rid)) {
          if (rows.length === datasetTableMaxRows) throw tooManyRows(resource.rid);
          rows.push(Object.fromEntries(columns.map(({ name }, index) =>
            [name, typedCell(row[index], fieldSchemaList[index], resource.rid)])));
          if (rows.length === limit) break;
        }
      }
      const candidate = { columns, rows };
      return normalizeDatasetTables({ input: candidate }, datasetTableMaxRows,
        () => { throw csvError(resource.rid, 'CSV data does not match the registered schema.'); }).input;
    },
  };
}
