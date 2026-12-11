import { initSync, ParquetFile } from 'parquet-wasm/esm';
import type { DatasetFieldSchema } from '@osdk/foundry.core/v2';
import { datasetTableMaxRows, normalizeDatasetTables, type DatasetTable } from '../../src/foundry-dataset-tables.mts';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { nativeSqlType } from '../../src/ontology-sql-types.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { datasetScalarFields } from './foundry-dataset-schemas.mts';

const maxExpandedBytes = 16 * 1024 * 1024;
type ArrowField = {
  name: string; type: string; children?: ArrowField[]; precision?: number; scale?: number;
};
type ReadValue = (value: unknown) => unknown;
let wasmReady: Promise<unknown> | undefined;

function initDecoder() {
  return wasmReady ??= import('parquet-wasm/esm/parquet_wasm_bg.wasm').then(({ default: module }) => initSync({ module }));
}

const unsupported = (datasetRid: string) =>
  new StoreError(400, 'INVALID_ARGUMENT', 'DatasetReadNotSupported', { datasetRid });
const badParquet = (datasetRid: string) =>
  new StoreError(500, 'INTERNAL', 'ReadTableError', { datasetRid, message: 'Parquet data does not match the registered schema.' });
const tooManyRows = (datasetRid: string) =>
  new StoreError(400, 'INVALID_ARGUMENT', 'ReadTableRowLimitExceeded', { datasetRid });

function sqlType(field: DatasetFieldSchema, datasetRid: string): string {
  switch (field.type) {
    case 'DECIMAL': return `decimal(${field.precision ?? 10},${field.scale ?? 0})`;
    case 'ARRAY': return `array<${sqlType(field.arraySubtype!, datasetRid)}>`;
    case 'MAP': return `map<${sqlType(field.mapKeyType!, datasetRid)},${sqlType(field.mapValueType!, datasetRid)}>`;
    case 'STRUCT':
      return `struct<${field.subSchemas!.map(child =>
        '`' + child.name!.replaceAll('`', '``') + '`:' + sqlType(child, datasetRid)).join(',')}>`;
    default: {
      const type = datasetScalarFields[field.type];
      if (!type) throw unsupported(datasetRid);
      return type;
    }
  }
}

function readField(physical: ArrowField | undefined, field: DatasetFieldSchema, datasetRid: string): ReadValue {
  const invalid = () => badParquet(datasetRid);
  if (!physical) throw invalid();
  let read: ReadValue = value => value;
  if (field.type === 'DECIMAL') {
    if (physical.type !== 'Decimal' || physical.precision !== (field.precision ?? 10)
        || physical.scale !== (field.scale ?? 0)) throw invalid();
  } else if (field.type === 'ARRAY') {
    if (physical.type !== 'List') throw invalid();
    const element = readField(physical.children?.[0], field.arraySubtype!, datasetRid);
    read = value => {
      if (!Array.isArray(value)) throw invalid();
      return value.map(element);
    };
  } else if (field.type === 'STRUCT') {
    if (physical.type !== 'Struct' || physical.children?.length !== field.subSchemas!.length) throw invalid();
    const children = field.subSchemas!.map(child => ({
      name: child.name!, read: readField(physical.children!.find(actual => actual.name === child.name), child, datasetRid),
    }));
    read = value => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
      const record = value as Record<string, unknown>;
      return Object.fromEntries(children.map(child => [child.name, child.read(record[child.name])]));
    };
  } else if (field.type === 'MAP') {
    if (physical.type !== 'Map') throw invalid();
    const children = physical.children?.[0]?.children;
    const key = readField(children?.[0], field.mapKeyType!, datasetRid);
    const entry = readField(children?.[1], field.mapValueType!, datasetRid);
    read = value => {
      if (!(value instanceof Map)) throw invalid();
      return Array.from(value, ([k, v]) => [key(k), entry(v)]);
    };
  } else if (physical.type !== nativeSqlType(sqlType(field, datasetRid))) {
    throw invalid();
  }
  return value => {
    if (value == null) {
      if (!field.nullable) throw invalid();
      return null;
    }
    return read(value);
  };
}

function validateFooter(bytes: Uint8Array, datasetRid: string) {
  const series = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = 0x50415231; // PAR1
  if (bytes.byteLength < 12 || series.getUint32(0) !== magic || series.getUint32(bytes.byteLength - 4) !== magic
      || series.getUint32(bytes.byteLength - 8, true) > bytes.byteLength - 12) throw badParquet(datasetRid);
}

function validateGroups(file: ParquetFile, limit: number, datasetRid: string, budget: { expanded: number }) {
  const metadata = file.metadata();
  try {
    const fileMetadata = metadata.fileMetadata();
    let available: number;
    try { available = fileMetadata.numRows(); }
    finally { fileMetadata.free(); }
    if (!Number.isSafeInteger(available) || available < 0) throw badParquet(datasetRid);
    const rows = Math.min(available, limit);
    let scanned = 0;
    for (let index = 0; scanned < rows && index < metadata.numRowGroups(); index++) {
      const group = metadata.rowGroup(index);
      try {
        const groupRows = group.numRows();
        const expanded = group.totalByteSize();
        if (!Number.isSafeInteger(groupRows) || groupRows < 0 || groupRows > available - scanned
            || !Number.isSafeInteger(expanded) || expanded < 0) throw badParquet(datasetRid);
        budget.expanded += expanded;
        if (budget.expanded > maxExpandedBytes) throw unsupported(datasetRid);
        for (let column = 0; column < group.numColumns(); column++) {
          const chunk = group.column(column);
          try { if (chunk.filePath()) throw unsupported(datasetRid); }
          finally { chunk.free(); }
        }
        scanned += groupRows;
      } finally { group.free(); }
    }
    if (scanned < rows) throw badParquet(datasetRid);
    return rows;
  } finally { metadata.free(); }
}

export async function decodeParquetDataset(datasetRid: string, fields: DatasetFieldSchema[], files: readonly { bytes: Uint8Array }[],
  rowLimit?: number,
): Promise<DatasetTable> {
  const columns = fields.map(field => ({ name: field.name!, type: sqlType(field, datasetRid) }));
  if (!columns.length) throw unsupported(datasetRid);
  try { await initDecoder(); }
  catch { throw new StoreError(503, 'UNAVAILABLE', 'DatasetParquetUnavailable'); }

  const limit = rowLimit ?? Number.MAX_SAFE_INTEGER;
  const rows: Record<string, unknown>[] = [];
  const budget = { expanded: 0 };
  let arrowBytes = 0;
  for (const { bytes } of files) {
    if (rows.length === limit) break;
    validateFooter(bytes, datasetRid);
    try {
      const file = await ParquetFile.fromFile(new Blob([bytes]));
      try {
        const remaining = validateGroups(file, Math.min(limit - rows.length, datasetTableMaxRows + 1 - rows.length), datasetRid, budget);
        if (rows.length + remaining > datasetTableMaxRows) throw tooManyRows(datasetRid);
        if (!remaining) continue;
        const table = await file.read({ limit: remaining, columns: columns.map(column => column.name) });
        arrowBytes += table.getArrayMemorySize();
        if (arrowBytes > maxExpandedBytes) {
          table.free();
          throw unsupported(datasetRid);
        }
        const decoded = decodeArrowIpcStream(table.intoIPCStream(),
          { parseJsonComplex: false, strictTypes: true, maxRows: remaining });
        if (decoded.rowCount !== remaining) throw badParquet(datasetRid);
        const readers = fields.map(field => readField(decoded.schema.find(item => item.name === field.name), field, datasetRid));
        for (const row of decoded.rows) {
          rows.push(Object.fromEntries(columns.map(({ name }, index) => [name, readers[index](row[name])])));
        }
      } finally { file.free(); }
    } catch (failure) {
      if (failure instanceof StoreError) throw failure;
      throw badParquet(datasetRid);
    }
  }
  return normalizeDatasetTables({ input: { columns, rows } }, datasetTableMaxRows, () => { throw badParquet(datasetRid); }).input;
}
