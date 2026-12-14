import { avroCodecs, AvroReadLimit, decompressAvroBlockWith, type AvroCodec } from '../../src/foundry-dataset-avro-codecs.mts';
import { loadWorkerAvroXzModule } from './foundry-dataset-avro-xz.mts';

export { avroCodecs, AvroReadLimit, type AvroCodec };

export function decompressAvroBlock(
  codec: Exclude<AvroCodec, 'null' | 'snappy'>,
  block: Uint8Array,
  remaining: number,
): Promise<Uint8Array> {
  return decompressAvroBlockWith(loadWorkerAvroXzModule, codec, block, remaining);
}
