import { createZstdDecompress, constants } from 'node:zlib';
import bzip2 from 'seek-bzip';
import { decodeAvroXzWith } from './foundry-dataset-avro-xz.mts';

export const avroCodecs = ['null', 'deflate', 'snappy', 'bzip2', 'xz', 'zstandard'] as const;
export type AvroCodec = typeof avroCodecs[number];

export class AvroReadLimit extends Error {}
const chunkSize = 64 * 1024;
const zstdWindowLog = 24;

function inflateBzip2(block: Uint8Array, remaining: number): Uint8Array {
  const chunks: Uint8Array[] = [];
  let size = 0;
  let chunk: Uint8Array | undefined;
  let within = 0;
  let offset = 0;
  const source = {
    readByte() {
      if (offset === block.length) throw new Error('Truncated Avro Bzip2 stream');
      return block[offset++];
    },
    read(buffer: Uint8Array, start: number, length: number) {
      const next = Math.min(length, block.length - offset);
      buffer.set(block.subarray(offset, offset + next), start);
      offset += next;
      return next;
    },
  };
  const sink = {
    writeByte(byte: number) {
      if (size === remaining) throw new AvroReadLimit();
      if (!chunk || within === chunk.length) {
        chunk = new Uint8Array(Math.min(chunkSize, remaining - size));
        chunks.push(chunk);
        within = 0;
      }
      chunk[within++] = byte;
      size++;
    },
  };
  // Let seek-bzip see the stream trailer even when the source reaches EOF.
  do { bzip2.decode(source, sink); } while (offset < block.length);
  return Buffer.concat(chunks, size);
}

export async function decompressAvroBlockWith(
  loadXzModule: () => Promise<WebAssembly.Module>,
  codec: Exclude<AvroCodec, 'null' | 'snappy'>,
  block: Uint8Array,
  remaining: number,
): Promise<Uint8Array> {
  if (codec === 'bzip2') return inflateBzip2(block, remaining);
  let size = 0;
  const chunks: Uint8Array[] = [];
  const append = (chunk: Uint8Array) => {
    size += chunk.byteLength;
    if (size > remaining) throw new AvroReadLimit();
    chunks.push(chunk);
  };
  if (codec === 'deflate') {
    const stream = new Blob([block]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const reader = stream.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        append(value);
      }
    } catch (error) {
      await reader.cancel();
      throw error;
    }
  } else if (codec === 'xz') {
    await decodeAvroXzWith(loadXzModule, block, append, () => { throw new AvroReadLimit(); });
  } else {
    const stream = createZstdDecompress({ chunkSize, params: { [constants.ZSTD_d_windowLogMax]: zstdWindowLog } });
    stream.end(block);
    try {
      for await (const chunk of stream) append(chunk);
    } catch (error) {
      if (error instanceof Error && 'code' in error && (
        error.code === 'ZSTD_error_frameParameter_windowTooLarge' ||
        (error.code === 'ERR_ZSTD_DECOMPRESSION_FAILED' &&
          error.message === 'Zstd decompression failed: Frame requires too much memory for decoding')
      )) throw new AvroReadLimit();
      throw error;
    } finally { stream.destroy(); }
  }
  return Buffer.concat(chunks, size);
}
