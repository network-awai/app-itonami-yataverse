// Thin Node.js `node:zlib` Zstd codec adapter for `yataverse.ontology.snapshot/v2`.
//
// Deliberately isolated from `workerd`-safe core modules (like `fs-persistence.mts`
// and `native-subprocess.mts`) and NOT re-exported from `src/snapshot-v2/index.mts`.
// Uses Node.js 22.15+/24+ built-in `zlib.zstdCompressSync` / `zlib.zstdDecompressSync`.

import * as zlib from 'node:zlib';
import { SnapshotV2Error } from './codec.mts';
import type { ZstdCodec } from './page-compression.mts';
import {
  DEFAULT_ZSTD_MAX_OUTPUT_BYTES,
  type ZstdDecompressOptions,
} from './zstd-pure.mts';

export interface NodeZstdCodecOptions {
  /** Zstd compression level (1..22; Node/libzstd default is 3). */
  readonly level?: number;
  /** Emit RFC 8878 32-bit xxHash64 content checksum trailer. Default: `true`. */
  readonly checksum?: boolean;
}

/** Check whether the current Node.js runtime provides native `node:zlib` Zstd APIs. */
export function isNodeZstdAvailable(): boolean {
  return (
    typeof (zlib as Record<string, unknown>).zstdCompressSync === 'function' &&
    typeof (zlib as Record<string, unknown>).zstdDecompressSync === 'function'
  );
}

/**
 * Create a Node.js native `node:zlib` Zstd codec (`compress` + `decompress`).
 *
 * Fails closed with `:zstd/node-unavailable` if the runtime lacks `zlib.zstdCompressSync`.
 */
export function createNodeZstdCodec(options: NodeZstdCodecOptions = {}): ZstdCodec {
  if (!isNodeZstdAvailable()) {
    throw new SnapshotV2Error(
      ':zstd/node-unavailable',
      'node:zlib zstdCompressSync/zstdDecompressSync requires Node.js >= 22.15',
    );
  }
  const level = options.level ?? 3;
  const checksum = options.checksum ?? true;
  if (!Number.isInteger(level) || level < -5 || level > 22) {
    throw new SnapshotV2Error(':zstd/invalid-options', `invalid Zstd compression level: ${String(level)}`);
  }

  const zConsts = zlib.constants as unknown as Record<string, number | undefined>;
  const compressParams: Record<number, number> = {};
  if (typeof zConsts.ZSTD_c_compressionLevel === 'number') {
    compressParams[zConsts.ZSTD_c_compressionLevel] = level;
  }
  if (typeof zConsts.ZSTD_c_checksumFlag === 'number') {
    compressParams[zConsts.ZSTD_c_checksumFlag] = checksum ? 1 : 0;
  }

  const compress = (raw: Uint8Array): Uint8Array => {
    const out = zlib.zstdCompressSync(raw, { params: compressParams });
    return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
  };

  const decompress = (
    compressed: Uint8Array,
    decOptions: ZstdDecompressOptions = {},
  ): Uint8Array => {
    const maxOutputBytes = decOptions.maxOutputBytes ?? DEFAULT_ZSTD_MAX_OUTPUT_BYTES;
    if (!Number.isInteger(maxOutputBytes) || maxOutputBytes < 0) {
      throw new SnapshotV2Error(':zstd/invalid-options', `invalid maxOutputBytes: ${String(maxOutputBytes)}`);
    }
    try {
      const out = zlib.zstdDecompressSync(compressed, { maxOutputLength: maxOutputBytes });
      if (out.byteLength > maxOutputBytes) {
        throw new SnapshotV2Error(
          ':zstd/max-output-exceeded',
          `decompressed output ${out.byteLength} exceeds maxOutputBytes ${maxOutputBytes}`,
        );
      }
      return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
    } catch (err) {
      if (err instanceof SnapshotV2Error) throw err;
      const code = (err as { code?: string } | null)?.code;
      if (code === 'ERR_BUFFER_TOO_LARGE' || /maxOutputLength/i.test(String(err))) {
        throw new SnapshotV2Error(
          ':zstd/max-output-exceeded',
          `node:zlib zstd decompression exceeded maxOutputBytes ${maxOutputBytes}`,
        );
      }
      throw new SnapshotV2Error(
        ':zstd/decompress-failed',
        `node:zlib zstd decompression failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  return { compress, decompress };
}
