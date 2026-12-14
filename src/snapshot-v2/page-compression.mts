// Runtime-neutral Per-Page Zstd Compression Envelope (`yataverse.snapshot-v2.compressed-page/v1`).
//
// Strictly ZERO `node:*` imports — defaults to pure-TS RFC 8878 `zstdDecompress`
// so compressed `snapshot/v2` pages decode seamlessly in Cloudflare `workerd`,
// browsers, and Node.js.
//
// Invariants:
//   - 1/16 savings rule (matching `awai-graph-v1`): ONLY wrap a page in
//     `yataverse.snapshot-v2.compressed-page/v1` when
//     `compressedEnvelopeBytes.length < rawBytes.length * (15 / 16)`.
//     Incompressible or tiny blocks remain raw/uncompressed unchanged.
//   - Zip-bomb protection: `uncompressed_bytes <= maxDecompressedBytes` (default 16 MiB)
//     is enforced BEFORE calling the decompressor.
//   - Fail-closed integrity: after decompression, verifies
//     `decompressed.length === uncompressed_bytes` AND `verifyBlock(plaintext_cid, decompressed)`
//     before releasing plaintext bytes to any caller.

import {
  CODEC_DAG_CBOR,
  CidLink,
  MH_SHA2_256,
  SnapshotV2Error,
  cidToBytes,
  decodeCanonicalDagCbor,
  encodeDagCborBlock,
  encodeUtf8,
  parseCidBytes,
  verifyBlock,
  type MultihashOptions,
} from './codec.mts';
import {
  DEFAULT_ZSTD_MAX_OUTPUT_BYTES,
  DEFAULT_ZSTD_MAX_WINDOW_BYTES,
  zstdDecompress,
  type ZstdDecompressOptions,
} from './zstd-pure.mts';

export const COMPRESSED_PAGE_ENVELOPE_SCHEMA = 'yataverse.snapshot-v2.compressed-page/v1';
export const DEFAULT_MAX_DECOMPRESSED_BYTES = DEFAULT_ZSTD_MAX_OUTPUT_BYTES; // 16 MiB
export const COMPRESSION_SAVINGS_NUMERATOR = 15;
export const COMPRESSION_SAVINGS_DENOMINATOR = 16;

const SCHEMA_NEEDLE_BYTES = encodeUtf8(COMPRESSED_PAGE_ENVELOPE_SCHEMA);
const EXPECTED_ENVELOPE_KEYS: ReadonlySet<string> = new Set([
  'schema',
  'alg',
  'uncompressed_bytes',
  'plaintext_cid',
  'payload',
]);

export type ZstdCompressFn = (raw: Uint8Array) => Uint8Array;
export type ZstdDecompressFn = (
  compressed: Uint8Array,
  options?: ZstdDecompressOptions,
) => Uint8Array;

export interface ZstdCodec {
  readonly compress: ZstdCompressFn;
  readonly decompress: ZstdDecompressFn;
}

export interface CompressedPageEnvelope {
  readonly schema: typeof COMPRESSED_PAGE_ENVELOPE_SCHEMA;
  readonly alg: 'zstd';
  readonly uncompressed_bytes: bigint;
  readonly plaintext_cid: CidLink;
  readonly payload: Uint8Array;
}

export interface PageCompressionOptions {
  /** Compressor function (e.g. `createNodeZstdCodec().compress`). Required when writing compressed pages. */
  readonly compress?: ZstdCompressFn;
  /** Decompressor function. Defaults to runtime-neutral pure-TS `zstdDecompress`. */
  readonly decompress?: ZstdDecompressFn;
  /** Maximum allowed uncompressed page size in bytes. Default: 16 MiB. */
  readonly maxDecompressedBytes?: number;
  /** Maximum allowed Zstd window size in bytes. Default: 16 MiB. */
  readonly maxWindowBytes?: number;
  /** Multihash code used for encoding envelopes (`0x12` SHA-256 default or `0x1e` BLAKE3). */
  readonly mhCode?: number;
  /** Multihash options used when verifying `plaintext_cid`. */
  readonly multihash?: MultihashOptions;
  /**
   * Allow combining per-page compression with per-page AEAD encryption.
   * Default: `false` (fail closed to prevent CRIME/BREACH compression side-channel leakage).
   */
  readonly allowWithEncryption?: boolean;
}

export interface CompressedPageEncodeResult {
  readonly compressed: boolean;
  readonly cid: string;
  readonly bytes: Uint8Array;
  readonly rawBytesLength: number;
  readonly storedBytesLength: number;
}

export interface DecompressedPageResult {
  readonly wasCompressed: boolean;
  readonly bytes: Uint8Array;
  readonly plaintextCid: string;
}

function containsSubarray(haystack: Uint8Array, needle: Uint8Array): boolean {
  const nLen = needle.length;
  const limit = haystack.length - nLen;
  if (limit < 0) return false;
  const first = needle[0];
  outer: for (let i = 0; i <= limit; i++) {
    if (haystack[i] !== first) continue;
    for (let j = 1; j < nLen; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return true;
  }
  return false;
}

/**
 * Unconditionally encode a canonical DAG-CBOR `yataverse.snapshot-v2.compressed-page/v1` envelope.
 */
export function encodeCompressedPageEnvelope(
  rawBytes: Uint8Array,
  plaintextCid: string,
  compressFn: ZstdCompressFn,
  options: { mhCode?: number } = {},
): { cid: string; bytes: Uint8Array; envelope: CompressedPageEnvelope } {
  const payload = compressFn(rawBytes);
  const envelope: CompressedPageEnvelope = {
    schema: COMPRESSED_PAGE_ENVELOPE_SCHEMA,
    alg: 'zstd',
    uncompressed_bytes: BigInt(rawBytes.length),
    plaintext_cid: new CidLink(plaintextCid, ':cid/value'),
    payload,
  };
  const { cid, raw } = encodeDagCborBlock(envelope, options.mhCode ?? MH_SHA2_256);
  return { cid, bytes: raw, envelope };
}

/**
 * Compress a raw or DAG-CBOR page block using the 1/16 savings rule:
 * ONLY wrap in `yataverse.snapshot-v2.compressed-page/v1` if
 * `compressedEnvelopeBytes.length < rawBytes.length * (15 / 16)`.
 */
export function maybeCompressPageBlock(
  rawBytes: Uint8Array,
  plaintextCid: string,
  options: PageCompressionOptions,
): CompressedPageEncodeResult {
  if (typeof options.compress !== 'function') {
    throw new SnapshotV2Error(
      ':snapshot-v2/missing-compressor',
      'PageCompressionOptions.compress is required to compress snapshot pages',
    );
  }
  if (rawBytes.length === 0) {
    return {
      compressed: false,
      cid: plaintextCid,
      bytes: rawBytes,
      rawBytesLength: 0,
      storedBytesLength: 0,
    };
  }
  const { cid: envelopeCid, bytes: envelopeBytes } = encodeCompressedPageEnvelope(
    rawBytes,
    plaintextCid,
    options.compress,
    { mhCode: options.mhCode },
  );
  // Exact 1/16 threshold: envelopeBytes.length < rawBytes.length * (15 / 16)
  if (envelopeBytes.length * COMPRESSION_SAVINGS_DENOMINATOR < rawBytes.length * COMPRESSION_SAVINGS_NUMERATOR) {
    return {
      compressed: true,
      cid: envelopeCid,
      bytes: envelopeBytes,
      rawBytesLength: rawBytes.length,
      storedBytesLength: envelopeBytes.length,
    };
  }
  return {
    compressed: false,
    cid: plaintextCid,
    bytes: rawBytes,
    rawBytesLength: rawBytes.length,
    storedBytesLength: rawBytes.length,
  };
}

/** Fast byte-level pre-check before attempting DAG-CBOR envelope inspection. */
export function isCompressedPageEnvelopeCandidate(cid: string, storedBytes: Uint8Array): boolean {
  const rawCid = cidToBytes(cid);
  const parsed = parseCidBytes(rawCid, 0);
  if (parsed.codec !== CODEC_DAG_CBOR) return false;
  return containsSubarray(storedBytes, SCHEMA_NEEDLE_BYTES);
}

function decompressValidatedEnvelope(
  decoded: Record<string, unknown>,
  options?: PageCompressionOptions,
): { bytes: Uint8Array; plaintextCid: string; uncompressedBytes: bigint } {
  const keys = Object.keys(decoded);
  if (keys.length !== EXPECTED_ENVELOPE_KEYS.size) {
    throw new SnapshotV2Error(
      ':snapshot-v2/invalid-compressed-envelope',
      `expected ${EXPECTED_ENVELOPE_KEYS.size} keys in compressed-page envelope, got ${keys.length}`,
    );
  }
  for (const k of keys) {
    if (!EXPECTED_ENVELOPE_KEYS.has(k)) {
      throw new SnapshotV2Error(
        ':snapshot-v2/invalid-compressed-envelope',
        `unexpected key "${k}" in compressed-page envelope`,
      );
    }
  }
  if (decoded.schema !== COMPRESSED_PAGE_ENVELOPE_SCHEMA) {
    throw new SnapshotV2Error(
      ':snapshot-v2/invalid-compressed-envelope',
      `expected schema ${COMPRESSED_PAGE_ENVELOPE_SCHEMA}, got ${String(decoded.schema)}`,
    );
  }
  if (decoded.alg !== 'zstd') {
    throw new SnapshotV2Error(
      ':snapshot-v2/unsupported-compression-alg',
      `unsupported compression alg: ${String(decoded.alg)}`,
    );
  }
  const uncompressedBytes = decoded.uncompressed_bytes;
  if (typeof uncompressedBytes !== 'bigint' || uncompressedBytes < 0n) {
    throw new SnapshotV2Error(
      ':snapshot-v2/invalid-compressed-envelope',
      'uncompressed_bytes must be a non-negative integer',
    );
  }
  const plaintextCidLink = decoded.plaintext_cid;
  if (!(plaintextCidLink instanceof CidLink)) {
    throw new SnapshotV2Error(
      ':snapshot-v2/invalid-compressed-envelope',
      'plaintext_cid must be a CIDv1 tag-42 link',
    );
  }
  const payload = decoded.payload;
  if (!(payload instanceof Uint8Array)) {
    throw new SnapshotV2Error(
      ':snapshot-v2/invalid-compressed-envelope',
      'payload must be a byte string',
    );
  }

  const maxDecompressedBytes = options?.maxDecompressedBytes ?? DEFAULT_MAX_DECOMPRESSED_BYTES;
  if (!Number.isInteger(maxDecompressedBytes) || maxDecompressedBytes < 0) {
    throw new SnapshotV2Error(
      ':snapshot-v2/invalid-compression-options',
      `invalid maxDecompressedBytes: ${String(maxDecompressedBytes)}`,
    );
  }
  // Enforce zip-bomb cap BEFORE invoking the decompressor!
  if (uncompressedBytes > BigInt(maxDecompressedBytes)) {
    throw new SnapshotV2Error(
      ':snapshot-v2/decompressed-size-exceeded',
      `declared uncompressed_bytes ${uncompressedBytes.toString()} exceeds maxDecompressedBytes ${maxDecompressedBytes}`,
    );
  }

  const decompressFn = options?.decompress ?? zstdDecompress;
  const maxWindowBytes = options?.maxWindowBytes ?? Math.max(DEFAULT_ZSTD_MAX_WINDOW_BYTES, maxDecompressedBytes);
  const decompressed = decompressFn(payload, {
    maxOutputBytes: maxDecompressedBytes,
    maxWindowBytes,
  });

  if (BigInt(decompressed.length) !== uncompressedBytes) {
    throw new SnapshotV2Error(
      ':snapshot-v2/decompressed-length-mismatch',
      `decompressed ${decompressed.length} bytes != declared uncompressed_bytes ${uncompressedBytes.toString()}`,
    );
  }

  // Fail-closed CID integrity check BEFORE releasing bytes to caller
  verifyBlock(plaintextCidLink.cid, decompressed, options?.multihash);

  return {
    bytes: decompressed,
    plaintextCid: plaintextCidLink.cid,
    uncompressedBytes,
  };
}

/**
 * Decode, decompress, and fail-closed verify a `yataverse.snapshot-v2.compressed-page/v1` block.
 */
export function decodeCompressedPageEnvelope(
  envelopeBytes: Uint8Array,
  options?: PageCompressionOptions,
): { bytes: Uint8Array; plaintextCid: string; uncompressedBytes: bigint } {
  const decoded = decodeCanonicalDagCbor<unknown>(envelopeBytes);
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
    throw new SnapshotV2Error(
      ':snapshot-v2/invalid-compressed-envelope',
      'compressed-page envelope must be a DAG-CBOR map',
    );
  }
  return decompressValidatedEnvelope(decoded as Record<string, unknown>, options);
}

/**
 * Transparently unwrap a block if it is a `yataverse.snapshot-v2.compressed-page/v1`
 * envelope; otherwise return `storedBytes` unchanged.
 */
export function maybeDecompressPageBlock(
  cid: string,
  storedBytes: Uint8Array,
  options?: PageCompressionOptions,
): DecompressedPageResult {
  if (!isCompressedPageEnvelopeCandidate(cid, storedBytes)) {
    return { wasCompressed: false, bytes: storedBytes, plaintextCid: cid };
  }
  const decoded = decodeCanonicalDagCbor<unknown>(storedBytes);
  if (
    !decoded ||
    typeof decoded !== 'object' ||
    Array.isArray(decoded) ||
    (decoded as Record<string, unknown>).schema !== COMPRESSED_PAGE_ENVELOPE_SCHEMA
  ) {
    return { wasCompressed: false, bytes: storedBytes, plaintextCid: cid };
  }
  const res = decompressValidatedEnvelope(decoded as Record<string, unknown>, options);
  return {
    wasCompressed: true,
    bytes: res.bytes,
    plaintextCid: res.plaintextCid,
  };
}
