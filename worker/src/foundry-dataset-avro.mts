import type { DatasetFieldSchema } from '@osdk/foundry.core/v2';
import { decodeAvroDatasetWith } from '../../src/foundry-dataset-avro.mts';
import type { DatasetTable } from '../../src/foundry-dataset-tables.mts';
import { loadWorkerAvroXzModule } from './foundry-dataset-avro-xz.mts';

export function decodeAvroDataset(
  datasetRid: string,
  fields: DatasetFieldSchema[],
  files: readonly { bytes: Uint8Array }[],
  rowLimit?: number,
): Promise<DatasetTable> {
  return decodeAvroDatasetWith(loadWorkerAvroXzModule, datasetRid, fields, files, rowLimit);
}
