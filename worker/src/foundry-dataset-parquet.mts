import { initSync } from 'parquet-wasm/esm';
import type { DatasetFieldSchema } from '@osdk/foundry.core/v2';
import { decodeParquetDatasetWith } from '../../src/foundry-dataset-parquet.mts';
import type { DatasetTable } from '../../src/foundry-dataset-tables.mts';

let wasmReady: Promise<unknown> | undefined;

function initDecoder() {
  return wasmReady ??= import('parquet-wasm/esm/parquet_wasm_bg.wasm').then(({ default: module }) => initSync({ module }));
}

export function decodeParquetDataset(
  datasetRid: string,
  fields: DatasetFieldSchema[],
  files: readonly { bytes: Uint8Array }[],
  rowLimit?: number,
): Promise<DatasetTable> {
  return decodeParquetDatasetWith(initDecoder, datasetRid, fields, files, rowLimit);
}
