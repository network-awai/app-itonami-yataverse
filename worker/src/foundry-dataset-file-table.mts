import { createHash } from 'node:crypto';
import type { DatasetTable } from '../../src/foundry-dataset-tables.mts';
import { compareCodeUnits } from '../../src/ontology.mts';
import { decodeAvroDataset } from './foundry-dataset-avro.mts';
import { decodeCsvDataset } from './foundry-dataset-csv.mts';
import { datasetFileView, type DatasetFileRange } from './foundry-dataset-files.mts';
import { decodeParquetDataset } from './foundry-dataset-parquet.mts';
import type { DatasetResolver, DatasetResource, DatasetSnapshot } from './foundry-dataset-reads.mts';
import type { DatasetSchemaRegistry } from './foundry-dataset-schemas.mts';

const fileReaders = {
  AVRO: { source: 'avro', decode: decodeAvroDataset },
  CSV: { source: 'csv', decode: decodeCsvDataset },
  PARQUET: { source: 'parquet', decode: decodeParquetDataset },
} as const;

export type FileDatasetTable = {
  source: typeof fileReaders[keyof typeof fileReaders]['source'];
  binding: string;
  decode(rowLimit?: number): DatasetTable | Promise<DatasetTable>;
};

export async function fileDatasetSource(resolver: DatasetResolver, schemas: DatasetSchemaRegistry,
  resource: DatasetResource, selected: DatasetSnapshot, range?: DatasetFileRange,
): Promise<FileDatasetTable | undefined> {
  const registered = await schemas.registration(resource.rid, selected);
  if (!registered || registered.dataframeReader === 'DATASOURCE') return undefined;
  const { response, dataframeReader } = registered;
  const { source, decode } = fileReaders[dataframeReader];
  const { files, bindings } = await datasetFileView(resolver, resource, selected.endTransactionRid, range);
  const binding = createHash('sha256').update(JSON.stringify([source, response.versionId, bindings])).digest('hex');
  return { source, binding, decode(rowLimit) {
    const ordered = [...files.values()].sort((left, right) => compareCodeUnits(left.path, right.path));
    return decode(resource.rid, response.schema.fieldSchemaList, ordered, rowLimit);
  } };
}
