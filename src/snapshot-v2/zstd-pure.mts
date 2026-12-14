// Pure-TypeScript RFC 8878 Zstandard (Zstd) Frame Decoder.
//
// Strictly ZERO `node:*` imports — 100% compatible with Cloudflare `workerd`,
// browsers, and Node.js 22/24+.
//
// Supports:
//   - Standard Zstandard frames (magic 0xFD2FB528), failing closed on skippable
//     frames (0x184D2A50..0x184D2A5F), reserved bits, and non-empty dictionary IDs.
//   - Raw_Block (0), RLE_Block (1), Compressed_Block (2) with persistent block-to-block
//     Huffman tables, FSE sequence tables, and repeat offsets (1, 4, 8).
//   - All 4 literal block types: Raw, RLE, Compressed (direct 4-bit & 2-state FSE
//     Huffman weights; 1-stream & 4-stream decoding), and Treeless.
//   - All 4 FSE sequence modes: Predefined, RLE, Custom FSE table, Repeat.
//   - Strict zip-bomb and memory DoS caps (`maxOutputBytes`, `maxWindowBytes`)
//     enforced BEFORE and DURING decoding.
//   - Optional RFC 8878 xxHash64 content checksum verification when flagged.

import { SnapshotV2Error } from './codec.mts';

export const ZSTD_MAGIC_NUMBER = 0xfd2fb528;
const ZSTD_SKIPPABLE_MAGIC_MASK = 0xfffffff0;
const ZSTD_SKIPPABLE_MAGIC_BASE = 0x184d2a50;

export const ZSTD_MAX_BLOCK_SIZE = 128 * 1024; // 128 KiB per RFC 8878 §3.1.1.2.4
export const DEFAULT_ZSTD_MAX_OUTPUT_BYTES = 16 * 1024 * 1024; // 16 MiB
export const DEFAULT_ZSTD_MAX_WINDOW_BYTES = 16 * 1024 * 1024; // 16 MiB

export interface ZstdDecompressOptions {
  /** Maximum allowed decompressed output length in bytes. Default: 16 MiB. */
  readonly maxOutputBytes?: number;
  /** Maximum allowed frame window size in bytes. Default: 16 MiB. */
  readonly maxWindowBytes?: number;
}

// ── RFC 8878 Predefined Tables & Sequence Baselines ──────────────────────────

// Literal Length (LL) codes 0..35 (RFC 8878 §3.1.1.3.2.1.1)
const LL_BASELINES = new Int32Array([
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
  16, 18, 20, 22, 24, 28, 32, 40, 48, 64, 128, 256, 512, 1024, 2048, 4096,
  8192, 16384, 32768, 65536,
]);
const LL_EXTRA_BITS = new Uint8Array([
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12,
  13, 14, 15, 16,
]);

// Match Length (ML) codes 0..52 (RFC 8878 §3.1.1.3.2.1.2)
const ML_BASELINES = new Int32Array([
  3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18,
  19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34,
  35, 37, 39, 41, 43, 47, 51, 59, 67, 83, 99, 131, 259, 515, 1027, 2051,
  4099, 8195, 16387, 32771, 65539,
]);
const ML_EXTRA_BITS = new Uint8Array([
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11,
  12, 13, 14, 15, 16,
]);

// Predefined FSE distributions (RFC 8878 §3.1.1.3.2.2)
const PREDEFINED_LL_NORM = new Int16Array([
  4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1,
  2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1, 1, 1, 1,
  -1, -1, -1, -1,
]);
const PREDEFINED_OF_NORM = new Int16Array([
  1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1,
  1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1,
]);
const PREDEFINED_ML_NORM = new Int16Array([
  1, 4, 3, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1,
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1,
  -1, -1, -1, -1, -1,
]);

const MAX_LL_SYMBOL = 35;
const MAX_OF_SYMBOL = 31;
const MAX_ML_SYMBOL = 52;
const MAX_LL_ACCURACY_LOG = 9;
const MAX_OF_ACCURACY_LOG = 8;
const MAX_ML_ACCURACY_LOG = 9;
const MAX_HUF_WEIGHT_ACCURACY_LOG = 6;
const MAX_HUF_WEIGHT_SYMBOL = 12;

// ── xxHash64 (RFC 8878 Content Checksum, pure BigInt) ────────────────────────

const XXH_PRIME64_1 = 0x9e3779b185ebca87n;
const XXH_PRIME64_2 = 0xc2b2ae3d27d4eb4fn;
const XXH_PRIME64_3 = 0x165667b19e3779f9n;
const XXH_PRIME64_4 = 0x85ebca77c2b2ae63n;
const XXH_PRIME64_5 = 0x27d4eb2f165667c5n;
const MASK_64 = 0xffffffffffffffffn;

function rotl64(x: bigint, r: bigint): bigint {
  return ((x << r) | (x >> (64n - r))) & MASK_64;
}

function readU64LE(buf: Uint8Array, pos: number): bigint {
  const lo = BigInt((buf[pos] | (buf[pos + 1] << 8) | (buf[pos + 2] << 16) | (buf[pos + 3] << 24)) >>> 0);
  const hi = BigInt((buf[pos + 4] | (buf[pos + 5] << 8) | (buf[pos + 6] << 16) | (buf[pos + 7] << 24)) >>> 0);
  return lo | (hi << 32n);
}

function readU32LE(buf: Uint8Array, pos: number): number {
  return (buf[pos] | (buf[pos + 1] << 8) | (buf[pos + 2] << 16) | (buf[pos + 3] << 24)) >>> 0;
}

function xxhRound(acc: bigint, input: bigint): bigint {
  let a = (acc + ((input * XXH_PRIME64_2) & MASK_64)) & MASK_64;
  a = rotl64(a, 31n);
  return (a * XXH_PRIME64_1) & MASK_64;
}

function xxhMergeRound(acc: bigint, val: bigint): bigint {
  const v = xxhRound(0n, val);
  let a = (acc ^ v) & MASK_64;
  return (((a * XXH_PRIME64_1) & MASK_64) + XXH_PRIME64_4) & MASK_64;
}

export function xxHash64(data: Uint8Array, seed = 0n): bigint {
  const len = data.length;
  let pos = 0;
  let h64: bigint;

  if (len >= 32) {
    let v1 = (seed + XXH_PRIME64_1 + XXH_PRIME64_2) & MASK_64;
    let v2 = (seed + XXH_PRIME64_2) & MASK_64;
    let v3 = seed & MASK_64;
    let v4 = (seed - XXH_PRIME64_1) & MASK_64;

    const limit = len - 32;
    while (pos <= limit) {
      v1 = xxhRound(v1, readU64LE(data, pos));
      v2 = xxhRound(v2, readU64LE(data, pos + 8));
      v3 = xxhRound(v3, readU64LE(data, pos + 16));
      v4 = xxhRound(v4, readU64LE(data, pos + 24));
      pos += 32;
    }

    h64 = (rotl64(v1, 1n) + rotl64(v2, 7n) + rotl64(v3, 12n) + rotl64(v4, 18n)) & MASK_64;
    h64 = xxhMergeRound(h64, v1);
    h64 = xxhMergeRound(h64, v2);
    h64 = xxhMergeRound(h64, v3);
    h64 = xxhMergeRound(h64, v4);
  } else {
    h64 = (seed + XXH_PRIME64_5) & MASK_64;
  }

  h64 = (h64 + BigInt(len)) & MASK_64;

  while (pos + 8 <= len) {
    const k1 = xxhRound(0n, readU64LE(data, pos));
    h64 = (h64 ^ k1) & MASK_64;
    h64 = (((rotl64(h64, 27n) * XXH_PRIME64_1) & MASK_64) + XXH_PRIME64_4) & MASK_64;
    pos += 8;
  }

  if (pos + 4 <= len) {
    const k = (BigInt(readU32LE(data, pos)) * XXH_PRIME64_1) & MASK_64;
    h64 = (h64 ^ k) & MASK_64;
    h64 = (((rotl64(h64, 23n) * XXH_PRIME64_2) & MASK_64) + XXH_PRIME64_3) & MASK_64;
    pos += 4;
  }

  while (pos < len) {
    const k = (BigInt(data[pos]) * XXH_PRIME64_5) & MASK_64;
    h64 = (h64 ^ k) & MASK_64;
    h64 = (rotl64(h64, 11n) * XXH_PRIME64_1) & MASK_64;
    pos += 1;
  }

  h64 = (h64 ^ (h64 >> 33n)) & MASK_64;
  h64 = (h64 * XXH_PRIME64_2) & MASK_64;
  h64 = (h64 ^ (h64 >> 29n)) & MASK_64;
  h64 = (h64 * XXH_PRIME64_3) & MASK_64;
  h64 = (h64 ^ (h64 >> 32n)) & MASK_64;
  return h64;
}

// ── Bitstream Helpers ────────────────────────────────────────────────────────

/** Forward LSB-first bitstream reader for FSE distribution table headers. */
class ForwardBitReader {
  private readonly buf: Uint8Array;
  private readonly start: number;
  private readonly end: number;
  private bitPos = 0;

  constructor(buf: Uint8Array, start: number, end: number) {
    this.buf = buf;
    this.start = start;
    this.end = end;
  }

  get bitsConsumed(): number {
    return this.bitPos;
  }

  get bytesConsumed(): number {
    return (this.bitPos + 7) >>> 3;
  }

  /** Peek up to 24 bits (returns 0 for bits past `end`, caller enforces bounds). */
  peekBits(n: number): number {
    if (n === 0) return 0;
    const byteIdx = this.start + (this.bitPos >>> 3);
    const bitOff = this.bitPos & 7;
    const b0 = byteIdx < this.end ? this.buf[byteIdx] : 0;
    const b1 = byteIdx + 1 < this.end ? this.buf[byteIdx + 1] : 0;
    const b2 = byteIdx + 2 < this.end ? this.buf[byteIdx + 2] : 0;
    const b3 = byteIdx + 3 < this.end ? this.buf[byteIdx + 3] : 0;
    const word = (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0;
    return (word >>> bitOff) & ((1 << n) - 1);
  }

  consumeBits(n: number): void {
    this.bitPos += n;
    if (this.start + ((this.bitPos + 7) >>> 3) > this.end) {
      throw new SnapshotV2Error(':zstd/truncated', 'FSE header bitstream truncated');
    }
  }

  readBits(n: number): number {
    const v = this.peekBits(n);
    this.consumeBits(n);
    return v;
  }
}

/** Reverse MSB-to-LSB bitstream reader (sentinel bit terminated) for Huffman & FSE streams. */
class ReverseBitReader {
  private readonly buf: Uint8Array;
  private readonly start: number;
  bitsRemaining: number;

  constructor(buf: Uint8Array, start: number, end: number) {
    if (end <= start) {
      throw new SnapshotV2Error(':zstd/truncated', 'empty reverse bitstream');
    }
    const last = buf[end - 1];
    if (last === 0) {
      throw new SnapshotV2Error(':zstd/invalid-bitstream', 'reverse bitstream missing sentinel 1-bit');
    }
    const highBit = 31 - Math.clz32(last);
    this.buf = buf;
    this.start = start;
    this.bitsRemaining = (end - start - 1) * 8 + highBit;
  }

  private readSmall(n: number): number {
    if (n === 0) return 0;
    const bitStart = this.bitsRemaining - n;
    if (bitStart < 0) {
      throw new SnapshotV2Error(':zstd/corrupt-bitstream', 'reverse bitstream underflow');
    }
    this.bitsRemaining = bitStart;
    const byteIdx = this.start + (bitStart >>> 3);
    const bitOff = bitStart & 7;
    const b0 = this.buf[byteIdx];
    const b1 = byteIdx + 1 < this.buf.length ? this.buf[byteIdx + 1] : 0;
    const b2 = byteIdx + 2 < this.buf.length ? this.buf[byteIdx + 2] : 0;
    return ((b0 | (b1 << 8) | (b2 << 16)) >>> bitOff) & ((1 << n) - 1);
  }

  /** Read `0 <= n <= 31` unsigned bits from the reverse bitstream. */
  readBits(n: number): number {
    if (n <= 16) return this.readSmall(n);
    const hi = this.readSmall(n - 16);
    const lo = this.readSmall(16);
    return hi * 65536 + lo;
  }

  /** Peek `n <= 16` bits, zero-padding on the LSB side when fewer than `n` bits remain. */
  peekBitsPadded(n: number): number {
    if (n === 0 || this.bitsRemaining === 0) return 0;
    if (this.bitsRemaining >= n) {
      const bitStart = this.bitsRemaining - n;
      const byteIdx = this.start + (bitStart >>> 3);
      const bitOff = bitStart & 7;
      const b0 = this.buf[byteIdx];
      const b1 = byteIdx + 1 < this.buf.length ? this.buf[byteIdx + 1] : 0;
      const b2 = byteIdx + 2 < this.buf.length ? this.buf[byteIdx + 2] : 0;
      return ((b0 | (b1 << 8) | (b2 << 16)) >>> bitOff) & ((1 << n) - 1);
    }
    const avail = this.bitsRemaining;
    const b0 = this.buf[this.start];
    const b1 = this.start + 1 < this.buf.length ? this.buf[this.start + 1] : 0;
    const b2 = this.start + 2 < this.buf.length ? this.buf[this.start + 2] : 0;
    const raw = (b0 | (b1 << 8) | (b2 << 16)) & ((1 << avail) - 1);
    return raw << (n - avail);
  }
}

// ── FSE Decoding Tables (RFC 8878 §4.1) ──────────────────────────────────────

interface FseTable {
  readonly accuracyLog: number;
  readonly symbol: Uint8Array;
  readonly numBits: Uint8Array;
  readonly baseline: Uint16Array;
}

function buildFseTable(norm: Int16Array, maxSym: number, accuracyLog: number): FseTable {
  const tableSize = 1 << accuracyLog;
  const tableMask = tableSize - 1;
  const step = (tableSize >>> 1) + (tableSize >>> 3) + 3;
  const symbol = new Uint8Array(tableSize);
  const symbolNext = new Int32Array(maxSym + 1);

  let highThreshold = tableSize - 1;
  for (let s = 0; s <= maxSym; s++) {
    if (norm[s] === -1) {
      if (highThreshold < 0) {
        throw new SnapshotV2Error(':zstd/invalid-fse-table', 'FSE table probability overflow');
      }
      symbol[highThreshold--] = s;
      symbolNext[s] = 1;
    }
  }

  let pos = 0;
  for (let s = 0; s <= maxSym; s++) {
    const count = norm[s];
    if (count <= 0) continue;
    symbolNext[s] = count;
    for (let i = 0; i < count; i++) {
      symbol[pos] = s;
      do {
        pos = (pos + step) & tableMask;
      } while (pos > highThreshold);
    }
  }
  if (pos !== 0) {
    throw new SnapshotV2Error(':zstd/invalid-fse-table', 'FSE table distribution did not sum to table size');
  }

  const numBits = new Uint8Array(tableSize);
  const baseline = new Uint16Array(tableSize);
  for (let u = 0; u < tableSize; u++) {
    const s = symbol[u];
    const nextState = symbolNext[s]++;
    const highBit = 31 - Math.clz32(nextState);
    const nb = accuracyLog - highBit;
    numBits[u] = nb;
    baseline[u] = (nextState << nb) - tableSize;
  }

  return { accuracyLog, symbol, numBits, baseline };
}

function buildRleFseTable(sym: number): FseTable {
  return {
    accuracyLog: 0,
    symbol: Uint8Array.of(sym),
    numBits: Uint8Array.of(0),
    baseline: Uint16Array.of(0),
  };
}

function readFseDistributionTable(
  buf: Uint8Array,
  start: number,
  end: number,
  maxSym: number,
  maxAccuracyLog: number,
): { table: FseTable; bytesRead: number } {
  const fbr = new ForwardBitReader(buf, start, end);
  const accuracyLog = fbr.readBits(4) + 5;
  if (accuracyLog > maxAccuracyLog) {
    throw new SnapshotV2Error(
      ':zstd/invalid-fse-table',
      `FSE accuracyLog ${accuracyLog} exceeds max ${maxAccuracyLog}`,
    );
  }

  const norm = new Int16Array(maxSym + 1);
  let remaining = (1 << accuracyLog) + 1;
  let threshold = 1 << accuracyLog;
  let nbBits = accuracyLog + 1;
  let symbol = 0;
  let previousIsZero = false;

  while (remaining > 1 && symbol <= maxSym) {
    if (previousIsZero) {
      let repeat = fbr.readBits(2);
      while (repeat === 3) {
        symbol += 3;
        if (symbol > maxSym + 1) {
          throw new SnapshotV2Error(':zstd/invalid-fse-table', 'FSE zero-run overflow');
        }
        repeat = fbr.readBits(2);
      }
      symbol += repeat;
      if (symbol > maxSym) {
        throw new SnapshotV2Error(':zstd/invalid-fse-table', 'FSE symbol overflow after zero-run');
      }
    }

    const max = 2 * threshold - 1 - remaining;
    const small = fbr.peekBits(nbBits - 1);
    let val: number;
    if (small < max) {
      val = small;
      fbr.consumeBits(nbBits - 1);
    } else {
      val = fbr.peekBits(nbBits);
      fbr.consumeBits(nbBits);
      if (val >= threshold) {
        val -= max;
      }
    }

    const count = val - 1;
    remaining -= count < 0 ? -count : count;
    if (remaining < 1) {
      throw new SnapshotV2Error(':zstd/invalid-fse-table', 'FSE probability sum exceeds table size');
    }
    norm[symbol++] = count;
    previousIsZero = count === 0;

    while (remaining < threshold) {
      nbBits -= 1;
      threshold >>= 1;
    }
  }

  if (remaining !== 1) {
    throw new SnapshotV2Error(':zstd/invalid-fse-table', `FSE probability distribution incomplete (remaining=${remaining})`);
  }

  const bytesRead = fbr.bytesConsumed;
  if (start + bytesRead > end) {
    throw new SnapshotV2Error(':zstd/truncated', 'FSE distribution table overruns buffer');
  }
  const actualMaxSym = symbol > 0 ? symbol - 1 : 0;
  return {
    table: buildFseTable(norm, actualMaxSym, accuracyLog),
    bytesRead,
  };
}

const PREDEFINED_LL_TABLE = buildFseTable(PREDEFINED_LL_NORM, MAX_LL_SYMBOL, 6);
const PREDEFINED_OF_TABLE = buildFseTable(PREDEFINED_OF_NORM, 28, 5);
const PREDEFINED_ML_TABLE = buildFseTable(PREDEFINED_ML_NORM, MAX_ML_SYMBOL, 6);

// ── Huffman Tree Description & Stream Decoding (RFC 8878 §4.2) ───────────────

interface HuffmanTable {
  readonly maxBits: number;
  readonly symbol: Uint8Array;
  readonly numBits: Uint8Array;
}

function buildHuffmanTableFromWeights(weights: readonly number[]): HuffmanTable {
  if (weights.length === 0 || weights.length > 255) {
    throw new SnapshotV2Error(':zstd/invalid-huffman-weights', `invalid Huffman weight count ${weights.length}`);
  }
  let weightSum = 0;
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i];
    if (w < 0 || w > 11) {
      throw new SnapshotV2Error(':zstd/invalid-huffman-weights', `Huffman weight ${w} out of range 0..11`);
    }
    if (w > 0) {
      weightSum += 1 << (w - 1);
    }
  }
  if (weightSum === 0) {
    throw new SnapshotV2Error(':zstd/invalid-huffman-weights', 'all Huffman weights are zero');
  }
  const maxBits = 31 - Math.clz32(weightSum) + 1;
  if (maxBits < 1 || maxBits > 11) {
    throw new SnapshotV2Error(':zstd/invalid-huffman-weights', `Huffman maxBits ${maxBits} out of range 1..11`);
  }
  const leftOver = (1 << maxBits) - weightSum;
  if (leftOver <= 0 || (leftOver & (leftOver - 1)) !== 0) {
    throw new SnapshotV2Error(':zstd/invalid-huffman-weights', `non-power-of-two Huffman leftover ${leftOver}`);
  }
  const lastWeight = 31 - Math.clz32(leftOver) + 1;

  const fullWeights = new Uint8Array(weights.length + 1);
  for (let i = 0; i < weights.length; i++) fullWeights[i] = weights[i];
  fullWeights[weights.length] = lastWeight;

  const tableSize = 1 << maxBits;
  const symbol = new Uint8Array(tableSize);
  const numBits = new Uint8Array(tableSize);
  let idx = 0;
  for (let w = 1; w <= maxBits; w++) {
    const span = 1 << (w - 1);
    const nb = maxBits + 1 - w;
    for (let s = 0; s < fullWeights.length; s++) {
      if (fullWeights[s] !== w) continue;
      if (idx + span > tableSize) {
        throw new SnapshotV2Error(':zstd/invalid-huffman-weights', 'Huffman table fill overflow');
      }
      symbol.fill(s, idx, idx + span);
      numBits.fill(nb, idx, idx + span);
      idx += span;
    }
  }
  if (idx !== tableSize) {
    throw new SnapshotV2Error(':zstd/invalid-huffman-weights', `Huffman table underfilled (${idx} != ${tableSize})`);
  }
  return { maxBits, symbol, numBits };
}

function readHuffmanTreeDescription(
  buf: Uint8Array,
  start: number,
  end: number,
): { table: HuffmanTable; bytesRead: number } {
  if (start >= end) {
    throw new SnapshotV2Error(':zstd/truncated', 'missing Huffman tree header byte');
  }
  const headerByte = buf[start];
  if (headerByte >= 128) {
    const numWeights = headerByte - 127;
    const weightBytes = (numWeights + 1) >>> 1;
    if (start + 1 + weightBytes > end) {
      throw new SnapshotV2Error(':zstd/truncated', 'truncated direct 4-bit Huffman weights');
    }
    const weights: number[] = new Array(numWeights);
    for (let i = 0; i < numWeights; i++) {
      const byte = buf[start + 1 + (i >>> 1)];
      weights[i] = (i & 1) === 0 ? (byte >>> 4) : (byte & 0x0f);
    }
    return {
      table: buildHuffmanTableFromWeights(weights),
      bytesRead: 1 + weightBytes,
    };
  }

  // FSE-compressed Huffman weights (2 interleaved states)
  const compressedSize = headerByte;
  const payloadStart = start + 1;
  const payloadEnd = payloadStart + compressedSize;
  if (compressedSize === 0 || payloadEnd > end) {
    throw new SnapshotV2Error(':zstd/truncated', 'truncated FSE-compressed Huffman weights');
  }
  const { table: fse, bytesRead: fseHdrBytes } = readFseDistributionTable(
    buf,
    payloadStart,
    payloadEnd,
    MAX_HUF_WEIGHT_SYMBOL,
    MAX_HUF_WEIGHT_ACCURACY_LOG,
  );
  const streamStart = payloadStart + fseHdrBytes;
  const rbr = new ReverseBitReader(buf, streamStart, payloadEnd);
  let state1 = rbr.readBits(fse.accuracyLog);
  let state2 = rbr.readBits(fse.accuracyLog);
  const weights: number[] = [];

  while (true) {
    weights.push(fse.symbol[state1]);
    if (weights.length > 255) {
      throw new SnapshotV2Error(':zstd/invalid-huffman-weights', 'FSE Huffman weights exceed 255 symbols');
    }
    const nb1 = fse.numBits[state1];
    if (rbr.bitsRemaining < nb1) {
      weights.push(fse.symbol[state2]);
      break;
    }
    state1 = fse.baseline[state1] + rbr.readBits(nb1);

    weights.push(fse.symbol[state2]);
    if (weights.length > 255) {
      throw new SnapshotV2Error(':zstd/invalid-huffman-weights', 'FSE Huffman weights exceed 255 symbols');
    }
    const nb2 = fse.numBits[state2];
    if (rbr.bitsRemaining < nb2) {
      weights.push(fse.symbol[state1]);
      break;
    }
    state2 = fse.baseline[state2] + rbr.readBits(nb2);
  }

  return {
    table: buildHuffmanTableFromWeights(weights),
    bytesRead: 1 + compressedSize,
  };
}

function decodeHuffmanStream(
  table: HuffmanTable,
  buf: Uint8Array,
  start: number,
  end: number,
  out: Uint8Array,
  outOffset: number,
  expectedLen: number,
): void {
  const rbr = new ReverseBitReader(buf, start, end);
  const maxBits = table.maxBits;
  const symTable = table.symbol;
  const nbTable = table.numBits;

  for (let i = 0; i < expectedLen; i++) {
    const peek = rbr.peekBitsPadded(maxBits);
    const nb = nbTable[peek];
    if (rbr.bitsRemaining < nb) {
      throw new SnapshotV2Error(':zstd/corrupt-huffman', 'Huffman bitstream underflow');
    }
    rbr.bitsRemaining -= nb;
    out[outOffset + i] = symTable[peek];
  }
  if (rbr.bitsRemaining !== 0) {
    throw new SnapshotV2Error(
      ':zstd/corrupt-huffman',
      `Huffman bitstream had ${rbr.bitsRemaining} trailing bits`,
    );
  }
}

// ── Compressed Block Decoder (RFC 8878 §3.1.1.3) ─────────────────────────────

interface FrameDecodeState {
  huffmanTable: HuffmanTable | null;
  llTable: FseTable | null;
  ofTable: FseTable | null;
  mlTable: FseTable | null;
  rep1: number;
  rep2: number;
  rep3: number;
}

function decodeLiteralsSection(
  block: Uint8Array,
  state: FrameDecodeState,
): { literals: Uint8Array; nextPos: number } {
  if (block.length < 1) {
    throw new SnapshotV2Error(':zstd/truncated', 'empty compressed block');
  }
  const b0 = block[0];
  const litType = b0 & 3;
  const sizeFormat = (b0 >>> 2) & 3;

  if (litType === 0 || litType === 1) {
    // Raw_Literals_Block (0) or RLE_Literals_Block (1)
    let regeneratedSize: number;
    let headerSize: number;
    if (sizeFormat === 0 || sizeFormat === 2) {
      regeneratedSize = b0 >>> 3;
      headerSize = 1;
    } else if (sizeFormat === 1) {
      if (block.length < 2) throw new SnapshotV2Error(':zstd/truncated', 'truncated 2B literals header');
      regeneratedSize = (b0 >>> 4) | (block[1] << 4);
      headerSize = 2;
    } else {
      if (block.length < 3) throw new SnapshotV2Error(':zstd/truncated', 'truncated 3B literals header');
      regeneratedSize = (b0 >>> 4) | (block[1] << 4) | (block[2] << 12);
      headerSize = 3;
    }
    if (regeneratedSize > ZSTD_MAX_BLOCK_SIZE) {
      throw new SnapshotV2Error(':zstd/block-too-large', `literals size ${regeneratedSize} exceeds 128 KiB`);
    }
    if (litType === 0) {
      if (headerSize + regeneratedSize > block.length) {
        throw new SnapshotV2Error(':zstd/truncated', 'raw literals overrun compressed block');
      }
      return {
        literals: block.subarray(headerSize, headerSize + regeneratedSize),
        nextPos: headerSize + regeneratedSize,
      };
    }
    // RLE
    if (headerSize + 1 > block.length) {
      throw new SnapshotV2Error(':zstd/truncated', 'missing RLE literal byte');
    }
    const literals = new Uint8Array(regeneratedSize);
    literals.fill(block[headerSize]);
    return { literals, nextPos: headerSize + 1 };
  }

  // Compressed_Literals_Block (2) or Treeless_Literals_Block (3)
  let headerSize: number;
  let numStreams: number;
  let regeneratedSize: number;
  let compressedSize: number;

  if (sizeFormat === 0 || sizeFormat === 1) {
    if (block.length < 3) throw new SnapshotV2Error(':zstd/truncated', 'truncated 3B Huffman literals header');
    const val = b0 | (block[1] << 8) | (block[2] << 16);
    regeneratedSize = (val >>> 4) & 0x3ff;
    compressedSize = (val >>> 14) & 0x3ff;
    headerSize = 3;
    numStreams = sizeFormat === 0 ? 1 : 4;
  } else if (sizeFormat === 2) {
    if (block.length < 4) throw new SnapshotV2Error(':zstd/truncated', 'truncated 4B Huffman literals header');
    const val = (b0 | (block[1] << 8) | (block[2] << 16) | (block[3] << 24)) >>> 0;
    regeneratedSize = (val >>> 4) & 0x3fff;
    compressedSize = (val >>> 18) & 0x3fff;
    headerSize = 4;
    numStreams = 4;
  } else {
    if (block.length < 5) throw new SnapshotV2Error(':zstd/truncated', 'truncated 5B Huffman literals header');
    const lo32 = (b0 | (block[1] << 8) | (block[2] << 16) | (block[3] << 24)) >>> 0;
    regeneratedSize = (lo32 >>> 4) & 0x3ffff;
    compressedSize = ((lo32 >>> 22) | (block[4] << 10)) & 0x3ffff;
    headerSize = 5;
    numStreams = 4;
  }

  if (regeneratedSize > ZSTD_MAX_BLOCK_SIZE) {
    throw new SnapshotV2Error(':zstd/block-too-large', `Huffman literals size ${regeneratedSize} exceeds 128 KiB`);
  }
  const sectionEnd = headerSize + compressedSize;
  if (sectionEnd > block.length) {
    throw new SnapshotV2Error(':zstd/truncated', 'Huffman literals section overruns compressed block');
  }

  let streamPos = headerSize;
  if (litType === 2) {
    const { table, bytesRead } = readHuffmanTreeDescription(block, streamPos, sectionEnd);
    state.huffmanTable = table;
    streamPos += bytesRead;
  } else if (state.huffmanTable === null) {
    throw new SnapshotV2Error(':zstd/missing-huffman-table', 'treeless literals block with no prior Huffman table');
  }
  const hufTable = state.huffmanTable;
  const literals = new Uint8Array(regeneratedSize);

  if (numStreams === 1) {
    decodeHuffmanStream(hufTable, block, streamPos, sectionEnd, literals, 0, regeneratedSize);
  } else {
    if (streamPos + 6 > sectionEnd) {
      throw new SnapshotV2Error(':zstd/truncated', 'truncated 4-stream Huffman jump table');
    }
    const s1Len = block[streamPos] | (block[streamPos + 1] << 8);
    const s2Len = block[streamPos + 2] | (block[streamPos + 3] << 8);
    const s3Len = block[streamPos + 4] | (block[streamPos + 5] << 8);
    const dataStart = streamPos + 6;
    const s1End = dataStart + s1Len;
    const s2End = s1End + s2Len;
    const s3End = s2End + s3Len;
    if (s3End >= sectionEnd) {
      throw new SnapshotV2Error(':zstd/truncated', '4-stream Huffman jump table exceeds compressed size');
    }
    const outChunk = (regeneratedSize + 3) >>> 2;
    const out4 = regeneratedSize - 3 * outChunk;
    if (out4 < 0) {
      throw new SnapshotV2Error(':zstd/corrupt-huffman', 'invalid 4-stream regenerated size');
    }
    decodeHuffmanStream(hufTable, block, dataStart, s1End, literals, 0, outChunk);
    decodeHuffmanStream(hufTable, block, s1End, s2End, literals, outChunk, outChunk);
    decodeHuffmanStream(hufTable, block, s2End, s3End, literals, outChunk * 2, outChunk);
    decodeHuffmanStream(hufTable, block, s3End, sectionEnd, literals, outChunk * 3, out4);
  }

  return { literals, nextPos: sectionEnd };
}

function selectSequenceTable(
  mode: number,
  buf: Uint8Array,
  pos: number,
  end: number,
  predefined: FseTable,
  previous: FseTable | null,
  maxSym: number,
  maxAccuracyLog: number,
): { table: FseTable; nextPos: number } {
  if (mode === 0) {
    return { table: predefined, nextPos: pos };
  }
  if (mode === 1) {
    if (pos >= end) throw new SnapshotV2Error(':zstd/truncated', 'truncated RLE sequence mode symbol');
    const sym = buf[pos];
    if (sym > maxSym) {
      throw new SnapshotV2Error(':zstd/invalid-fse-table', `RLE symbol ${sym} exceeds max ${maxSym}`);
    }
    return { table: buildRleFseTable(sym), nextPos: pos + 1 };
  }
  if (mode === 2) {
    const { table, bytesRead } = readFseDistributionTable(buf, pos, end, maxSym, maxAccuracyLog);
    return { table, nextPos: pos + bytesRead };
  }
  // mode === 3: Repeat_Mode
  if (previous === null) {
    throw new SnapshotV2Error(':zstd/missing-fse-table', 'Repeat_Mode sequence table with no previous table');
  }
  return { table: previous, nextPos: pos };
}

// ── Dynamic Growable Output Buffer with Strict Cap ───────────────────────────

class BoundedOutputBuffer {
  private buf: Uint8Array;
  length = 0;
  private readonly maxBytes: number;

  constructor(initialCapacity: number, maxBytes: number) {
    this.maxBytes = maxBytes;
    const cap = Math.min(Math.max(initialCapacity, 64), maxBytes);
    this.buf = new Uint8Array(cap);
  }

  private ensureAdditional(n: number): void {
    const needed = this.length + n;
    if (needed > this.maxBytes) {
      throw new SnapshotV2Error(
        ':zstd/max-output-exceeded',
        `decompressed output ${needed} exceeds maxOutputBytes ${this.maxBytes}`,
      );
    }
    if (needed <= this.buf.length) return;
    let nextCap = this.buf.length * 2;
    while (nextCap < needed) nextCap *= 2;
    if (nextCap > this.maxBytes) nextCap = this.maxBytes;
    const next = new Uint8Array(nextCap);
    next.set(this.buf.subarray(0, this.length), 0);
    this.buf = next;
  }

  appendSlice(src: Uint8Array): void {
    if (src.length === 0) return;
    this.ensureAdditional(src.length);
    this.buf.set(src, this.length);
    this.length += src.length;
  }

  appendRepeatByte(byte: number, count: number): void {
    if (count === 0) return;
    this.ensureAdditional(count);
    this.buf.fill(byte, this.length, this.length + count);
    this.length += count;
  }

  appendMatch(offset: number, matchLen: number, windowSize: number): void {
    if (offset < 1 || offset > this.length || offset > windowSize) {
      throw new SnapshotV2Error(
        ':zstd/invalid-offset',
        `match offset ${offset} out of bounds (outLen=${this.length}, window=${windowSize})`,
      );
    }
    this.ensureAdditional(matchLen);
    let dst = this.length;
    let src = dst - offset;
    const out = this.buf;
    if (offset >= matchLen) {
      out.copyWithin(dst, src, src + matchLen);
    } else {
      for (let i = 0; i < matchLen; i++) {
        out[dst + i] = out[src + i];
      }
    }
    this.length = dst + matchLen;
  }

  finish(): Uint8Array {
    return this.buf.length === this.length ? this.buf : this.buf.slice(0, this.length);
  }
}

function decodeCompressedBlock(
  block: Uint8Array,
  state: FrameDecodeState,
  output: BoundedOutputBuffer,
  windowSize: number,
): void {
  const startOutLen = output.length;
  const { literals, nextPos } = decodeLiteralsSection(block, state);
  let pos = nextPos;
  if (pos >= block.length) {
    throw new SnapshotV2Error(':zstd/truncated', 'missing sequences section header');
  }

  const b0 = block[pos++];
  let numSeq: number;
  if (b0 === 0) {
    numSeq = 0;
  } else if (b0 < 128) {
    numSeq = b0;
  } else if (b0 < 255) {
    if (pos >= block.length) throw new SnapshotV2Error(':zstd/truncated', 'truncated 2B sequence count');
    numSeq = ((b0 - 128) << 8) + block[pos++];
  } else {
    if (pos + 2 > block.length) throw new SnapshotV2Error(':zstd/truncated', 'truncated 3B sequence count');
    numSeq = block[pos] + (block[pos + 1] << 8) + 0x7f00;
    pos += 2;
  }

  if (numSeq === 0) {
    if (pos !== block.length) {
      throw new SnapshotV2Error(':zstd/corrupt-block', 'trailing bytes in zero-sequence compressed block');
    }
    if (literals.length > ZSTD_MAX_BLOCK_SIZE) {
      throw new SnapshotV2Error(':zstd/block-too-large', 'block output exceeds 128 KiB');
    }
    output.appendSlice(literals);
    return;
  }

  if (pos >= block.length) {
    throw new SnapshotV2Error(':zstd/truncated', 'missing sequence compression modes byte');
  }
  const modes = block[pos++];
  if ((modes & 3) !== 0) {
    throw new SnapshotV2Error(':zstd/reserved-bit-set', 'reserved bits set in Symbol_Compression_Modes');
  }
  const llMode = (modes >>> 6) & 3;
  const ofMode = (modes >>> 4) & 3;
  const mlMode = (modes >>> 2) & 3;

  const llSel = selectSequenceTable(
    llMode,
    block,
    pos,
    block.length,
    PREDEFINED_LL_TABLE,
    state.llTable,
    MAX_LL_SYMBOL,
    MAX_LL_ACCURACY_LOG,
  );
  pos = llSel.nextPos;
  const ofSel = selectSequenceTable(
    ofMode,
    block,
    pos,
    block.length,
    PREDEFINED_OF_TABLE,
    state.ofTable,
    MAX_OF_SYMBOL,
    MAX_OF_ACCURACY_LOG,
  );
  pos = ofSel.nextPos;
  const mlSel = selectSequenceTable(
    mlMode,
    block,
    pos,
    block.length,
    PREDEFINED_ML_TABLE,
    state.mlTable,
    MAX_ML_SYMBOL,
    MAX_ML_ACCURACY_LOG,
  );
  pos = mlSel.nextPos;

  const llTable = llSel.table;
  const ofTable = ofSel.table;
  const mlTable = mlSel.table;
  state.llTable = llTable;
  state.ofTable = ofTable;
  state.mlTable = mlTable;

  const rbr = new ReverseBitReader(block, pos, block.length);
  let llState = rbr.readBits(llTable.accuracyLog);
  let ofState = rbr.readBits(ofTable.accuracyLog);
  let mlState = rbr.readBits(mlTable.accuracyLog);

  let litPos = 0;

  for (let i = 0; i < numSeq; i++) {
    const ofCode = ofTable.symbol[ofState];
    const mlCode = mlTable.symbol[mlState];
    const llCode = llTable.symbol[llState];

    if (ofCode > MAX_OF_SYMBOL || mlCode > MAX_ML_SYMBOL || llCode > MAX_LL_SYMBOL) {
      throw new SnapshotV2Error(':zstd/corrupt-sequence', 'sequence symbol code out of bounds');
    }

    // Extra bits MUST be read in RFC 8878 order: Offset, Match_Length, Literals_Length
    const ofBase = ofCode === 31 ? 2147483648 : (1 << ofCode);
    const offsetValue = ofBase + rbr.readBits(ofCode);
    const matchLen = ML_BASELINES[mlCode] + rbr.readBits(ML_EXTRA_BITS[mlCode]);
    const litLen = LL_BASELINES[llCode] + rbr.readBits(LL_EXTRA_BITS[llCode]);

    // Update FSE states for next sequence in RFC 8878 order: LL, ML, OF
    if (i + 1 < numSeq) {
      llState = llTable.baseline[llState] + rbr.readBits(llTable.numBits[llState]);
      mlState = mlTable.baseline[mlState] + rbr.readBits(mlTable.numBits[mlState]);
      ofState = ofTable.baseline[ofState] + rbr.readBits(ofTable.numBits[ofState]);
    }

    // Resolve repeat offsets (RFC 8878 §3.1.1.5)
    let offset: number;
    if (offsetValue > 3) {
      offset = offsetValue - 3;
      state.rep3 = state.rep2;
      state.rep2 = state.rep1;
      state.rep1 = offset;
    } else if (litLen > 0) {
      if (offsetValue === 1) {
        offset = state.rep1;
      } else if (offsetValue === 2) {
        offset = state.rep2;
        state.rep2 = state.rep1;
        state.rep1 = offset;
      } else {
        offset = state.rep3;
        state.rep3 = state.rep2;
        state.rep2 = state.rep1;
        state.rep1 = offset;
      }
    } else {
      // litLen === 0 shifts repeat offset indices by 1
      if (offsetValue === 1) {
        offset = state.rep2;
        state.rep2 = state.rep1;
        state.rep1 = offset;
      } else if (offsetValue === 2) {
        offset = state.rep3;
        state.rep3 = state.rep2;
        state.rep2 = state.rep1;
        state.rep1 = offset;
      } else {
        offset = state.rep1 - 1;
        if (offset < 1) {
          throw new SnapshotV2Error(':zstd/invalid-offset', 'repeat offset underflow (rep1 - 1 < 1)');
        }
        state.rep3 = state.rep2;
        state.rep2 = state.rep1;
        state.rep1 = offset;
      }
    }

    if (litPos + litLen > literals.length) {
      throw new SnapshotV2Error(':zstd/corrupt-sequence', 'sequence literal length exceeds literals buffer');
    }
    const nextBlockLen = (output.length - startOutLen) + litLen + matchLen;
    if (nextBlockLen > ZSTD_MAX_BLOCK_SIZE) {
      throw new SnapshotV2Error(':zstd/block-too-large', `compressed block output ${nextBlockLen} exceeds 128 KiB`);
    }
    if (litLen > 0) {
      output.appendSlice(literals.subarray(litPos, litPos + litLen));
      litPos += litLen;
    }
    output.appendMatch(offset, matchLen, windowSize);
  }

  if (rbr.bitsRemaining !== 0) {
    throw new SnapshotV2Error(
      ':zstd/corrupt-sequence',
      `sequences bitstream had ${rbr.bitsRemaining} trailing bits`,
    );
  }

  const remainingLiterals = literals.length - litPos;
  if (remainingLiterals > 0) {
    if ((output.length - startOutLen) + remainingLiterals > ZSTD_MAX_BLOCK_SIZE) {
      throw new SnapshotV2Error(':zstd/block-too-large', 'block trailing literals exceed 128 KiB');
    }
    output.appendSlice(literals.subarray(litPos));
  }
}

// ── Public Frame Decoder ─────────────────────────────────────────────────────

/**
 * Decompress a single RFC 8878 Zstandard frame in pure TypeScript (zero `node:*` imports).
 *
 * Enforces `maxOutputBytes` and `maxWindowBytes` fail-closed before and during decoding.
 */
export function zstdDecompress(
  input: Uint8Array,
  options: ZstdDecompressOptions = {},
): Uint8Array {
  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_ZSTD_MAX_OUTPUT_BYTES;
  const maxWindowBytes = options.maxWindowBytes ?? DEFAULT_ZSTD_MAX_WINDOW_BYTES;
  if (!Number.isInteger(maxOutputBytes) || maxOutputBytes < 0) {
    throw new SnapshotV2Error(':zstd/invalid-options', `invalid maxOutputBytes: ${String(maxOutputBytes)}`);
  }
  if (!Number.isInteger(maxWindowBytes) || maxWindowBytes < 0) {
    throw new SnapshotV2Error(':zstd/invalid-options', `invalid maxWindowBytes: ${String(maxWindowBytes)}`);
  }

  if (input.length < 5) {
    throw new SnapshotV2Error(':zstd/truncated', `truncated Zstd frame (${input.length} bytes)`);
  }
  const magic = readU32LE(input, 0);
  if ((magic & ZSTD_SKIPPABLE_MAGIC_MASK) === ZSTD_SKIPPABLE_MAGIC_BASE) {
    throw new SnapshotV2Error(
      ':zstd/skippable-frame-unsupported',
      `skippable Zstd frame 0x${magic.toString(16)} is not supported`,
    );
  }
  if (magic !== ZSTD_MAGIC_NUMBER) {
    throw new SnapshotV2Error(
      ':zstd/invalid-magic',
      `expected Zstd magic 0x${ZSTD_MAGIC_NUMBER.toString(16)}, got 0x${magic.toString(16)}`,
    );
  }

  let pos = 4;
  const fhd = input[pos++];
  const fcsFlag = (fhd >>> 6) & 3;
  const singleSegment = ((fhd >>> 5) & 1) === 1;
  const reservedBit = (fhd >>> 3) & 1;
  const contentChecksumFlag = ((fhd >>> 2) & 1) === 1;
  const dictIdFlag = fhd & 3;

  if (reservedBit !== 0) {
    throw new SnapshotV2Error(':zstd/reserved-bit-set', 'reserved bit set in Frame_Header_Descriptor');
  }

  let windowSizeBig = 0n;
  if (!singleSegment) {
    if (pos >= input.length) {
      throw new SnapshotV2Error(':zstd/truncated', 'missing Window_Descriptor');
    }
    const wd = input[pos++];
    const exponent = wd >>> 3;
    const mantissa = wd & 7;
    const windowLog = 10 + exponent;
    if (windowLog > 41) {
      throw new SnapshotV2Error(':zstd/window-too-large', `windowLog ${windowLog} exceeds RFC 8878 maximum`);
    }
    const windowBase = 1n << BigInt(windowLog);
    windowSizeBig = windowBase + (windowBase >> 3n) * BigInt(mantissa);
    if (windowSizeBig > BigInt(maxWindowBytes)) {
      throw new SnapshotV2Error(
        ':zstd/window-too-large',
        `frame window size ${windowSizeBig.toString()} exceeds maxWindowBytes ${maxWindowBytes}`,
      );
    }
  }

  const dictIdSize = dictIdFlag === 0 ? 0 : dictIdFlag === 1 ? 1 : dictIdFlag === 2 ? 2 : 4;
  if (dictIdSize > 0) {
    if (pos + dictIdSize > input.length) {
      throw new SnapshotV2Error(':zstd/truncated', 'truncated Dictionary_ID');
    }
    let dictId = 0;
    for (let i = 0; i < dictIdSize; i++) {
      dictId |= input[pos + i] << (i * 8);
    }
    pos += dictIdSize;
    if (dictId !== 0) {
      throw new SnapshotV2Error(':zstd/dictionary-unsupported', `non-empty Zstd Dictionary_ID ${dictId >>> 0} unsupported`);
    }
  }

  let frameContentSize: bigint | null = null;
  if (fcsFlag === 0) {
    if (singleSegment) {
      if (pos + 1 > input.length) throw new SnapshotV2Error(':zstd/truncated', 'truncated 1B Frame_Content_Size');
      frameContentSize = BigInt(input[pos++]);
    }
  } else if (fcsFlag === 1) {
    if (pos + 2 > input.length) throw new SnapshotV2Error(':zstd/truncated', 'truncated 2B Frame_Content_Size');
    frameContentSize = BigInt((input[pos] | (input[pos + 1] << 8)) + 256);
    pos += 2;
  } else if (fcsFlag === 2) {
    if (pos + 4 > input.length) throw new SnapshotV2Error(':zstd/truncated', 'truncated 4B Frame_Content_Size');
    frameContentSize = BigInt(readU32LE(input, pos));
    pos += 4;
  } else {
    if (pos + 8 > input.length) throw new SnapshotV2Error(':zstd/truncated', 'truncated 8B Frame_Content_Size');
    frameContentSize = readU64LE(input, pos);
    pos += 8;
  }

  if (frameContentSize !== null) {
    if (frameContentSize > BigInt(maxOutputBytes)) {
      throw new SnapshotV2Error(
        ':zstd/max-output-exceeded',
        `Frame_Content_Size ${frameContentSize.toString()} exceeds maxOutputBytes ${maxOutputBytes}`,
      );
    }
    if (singleSegment) {
      windowSizeBig = frameContentSize;
      if (windowSizeBig > BigInt(maxWindowBytes)) {
        throw new SnapshotV2Error(
          ':zstd/window-too-large',
          `single-segment window size ${windowSizeBig.toString()} exceeds maxWindowBytes ${maxWindowBytes}`,
        );
      }
    }
  }

  const windowSize = Number(windowSizeBig);
  const initialCapacity = frameContentSize !== null ? Number(frameContentSize) : Math.min(input.length * 4, maxOutputBytes);
  const output = new BoundedOutputBuffer(initialCapacity, maxOutputBytes);

  const state: FrameDecodeState = {
    huffmanTable: null,
    llTable: null,
    ofTable: null,
    mlTable: null,
    rep1: 1,
    rep2: 4,
    rep3: 8,
  };

  let lastBlock = false;
  while (!lastBlock) {
    if (pos + 3 > input.length) {
      throw new SnapshotV2Error(':zstd/truncated', 'truncated 3-byte Block_Header');
    }
    const bh = input[pos] | (input[pos + 1] << 8) | (input[pos + 2] << 16);
    pos += 3;
    lastBlock = (bh & 1) === 1;
    const blockType = (bh >>> 1) & 3;
    const blockSize = bh >>> 3;

    if (blockType === 0) {
      // Raw_Block
      if (blockSize > ZSTD_MAX_BLOCK_SIZE) {
        throw new SnapshotV2Error(':zstd/block-too-large', `raw block size ${blockSize} exceeds 128 KiB`);
      }
      if (pos + blockSize > input.length) {
        throw new SnapshotV2Error(':zstd/truncated', 'raw block overruns input');
      }
      output.appendSlice(input.subarray(pos, pos + blockSize));
      pos += blockSize;
    } else if (blockType === 1) {
      // RLE_Block
      if (blockSize > ZSTD_MAX_BLOCK_SIZE) {
        throw new SnapshotV2Error(':zstd/block-too-large', `RLE block size ${blockSize} exceeds 128 KiB`);
      }
      if (pos + 1 > input.length) {
        throw new SnapshotV2Error(':zstd/truncated', 'RLE block missing repeat byte');
      }
      const byte = input[pos++];
      output.appendRepeatByte(byte, blockSize);
    } else if (blockType === 2) {
      // Compressed_Block
      if (blockSize > ZSTD_MAX_BLOCK_SIZE) {
        throw new SnapshotV2Error(':zstd/block-too-large', `compressed block size ${blockSize} exceeds 128 KiB`);
      }
      if (pos + blockSize > input.length) {
        throw new SnapshotV2Error(':zstd/truncated', 'compressed block overruns input');
      }
      decodeCompressedBlock(input.subarray(pos, pos + blockSize), state, output, windowSize);
      pos += blockSize;
    } else {
      throw new SnapshotV2Error(':zstd/reserved-block-type', 'reserved block type 3 encountered');
    }
  }

  const result = output.finish();

  if (frameContentSize !== null && BigInt(result.length) !== frameContentSize) {
    throw new SnapshotV2Error(
      ':zstd/content-size-mismatch',
      `decoded length ${result.length} != Frame_Content_Size ${frameContentSize.toString()}`,
    );
  }

  if (contentChecksumFlag) {
    if (pos + 4 > input.length) {
      throw new SnapshotV2Error(':zstd/truncated', 'missing 4-byte Zstd content checksum');
    }
    const expectedChecksum = readU32LE(input, pos);
    pos += 4;
    const actualChecksum = Number(xxHash64(result, 0n) & 0xffffffffn);
    if (actualChecksum !== expectedChecksum) {
      throw new SnapshotV2Error(
        ':zstd/checksum-mismatch',
        `xxHash64 checksum mismatch: expected 0x${expectedChecksum.toString(16)}, got 0x${actualChecksum.toString(16)}`,
      );
    }
  }

  if (pos !== input.length) {
    throw new SnapshotV2Error(
      ':zstd/trailing-bytes',
      `trailing ${input.length - pos} bytes after Zstd frame`,
    );
  }

  return result;
}
