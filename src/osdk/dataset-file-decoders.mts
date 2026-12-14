import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { DatasetFieldSchema } from '@osdk/foundry.core/v2';
import { initSync } from 'parquet-wasm/esm';
import { decodeAvroDatasetWith } from '../foundry-dataset-avro.mts';
import { decodeCsvDataset } from '../foundry-dataset-csv.mts';
import { decodeParquetDatasetWith } from '../foundry-dataset-parquet.mts';
import type { DatasetFileDecoders } from '../foundry-datasets.mts';

let parquetWasmReady: Promise<unknown> | undefined;
let avroXzModule: Promise<WebAssembly.Module> | undefined;

function initNodeParquetWasm() {
  return parquetWasmReady ??= readFile(
    fileURLToPath(import.meta.resolve('parquet-wasm/esm/parquet_wasm_bg.wasm')),
  ).then(bytes => initSync({ module: bytes }));
}

function loadNodeAvroXzModule() {
  return avroXzModule ??= readFile(
    new URL('../../worker/src/avro-xz-decompress.wasm', import.meta.url),
  ).then(bytes => WebAssembly.compile(bytes));
}

export const nodeDatasetFileDecoders: DatasetFileDecoders = {
  CSV: (datasetRid: string, fields: DatasetFieldSchema[], files: readonly { bytes: Uint8Array }[], rowLimit?: number) =>
    decodeCsvDataset(datasetRid, fields, files, rowLimit),
  PARQUET: (datasetRid: string, fields: DatasetFieldSchema[], files: readonly { bytes: Uint8Array }[], rowLimit?: number) =>
    decodeParquetDatasetWith(initNodeParquetWasm, datasetRid, fields, files, rowLimit),
  AVRO: (datasetRid: string, fields: DatasetFieldSchema[], files: readonly { bytes: Uint8Array }[], rowLimit?: number) =>
    decodeAvroDatasetWith(loadNodeAvroXzModule, datasetRid, fields, files, rowLimit),
};
