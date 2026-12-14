// Pure runtime-neutral IPLD DAG-CBOR, CIDv1, ExactF64, Decimal128, Float32Vector,
// and fail-closed verification primitives for `yataverse.ontology.snapshot/v2`.
//
// Zero Node-only assumptions (`Uint8Array`, `DataView`, `BigInt`, `@noble/hashes/sha2.js`,
// and `../dag-cbor.mts`). Matches KOTOBA-984 `ipld_codec.py`, `lang/pure-form.ipldsch`,
// and `lang/ontology-as-code.kotoba` byte-for-byte.

import { blake3 } from '@noble/hashes/blake3.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { DagCborError, decodeDagCbor, encodeDagCbor } from '../dag-cbor.mts';

export const CODEC_RAW = 0x55;
export const CODEC_DAG_CBOR = 0x71;
export const MH_SHA2_256 = 0x12;
export const SHA2_256_LEN = 32;
export const CIDV1_SHA256_BYTE_LEN = 36;
export const MH_BLAKE3 = 0x1e;
export const BLAKE3_256_LEN = 32;
export const CIDV1_BLAKE3_BYTE_LEN = 36;

export interface MultihashOptions {
  /** Opt-in BLAKE3-256 (`0x1e`) multihash support in addition to SHA-256 (`0x12`). Default: `false`. */
  readonly allowBlake3?: boolean;
  /** Explicit allowlist of multihash codes (subset of `[0x12, 0x1e]`). Overrides `allowBlake3` when provided. */
  readonly allowedMultihashes?: readonly number[] | ReadonlySet<number>;
}

const ALLOWED_SHA256_ONLY: ReadonlySet<number> = new Set([MH_SHA2_256]);
const ALLOWED_SHA256_AND_BLAKE3: ReadonlySet<number> = new Set([MH_SHA2_256, MH_BLAKE3]);
const SUPPORTED_MULTIHASHES: ReadonlySet<number> = ALLOWED_SHA256_AND_BLAKE3;

export function resolveAllowedMultihashes(options?: MultihashOptions): ReadonlySet<number> {
  if (!options) return ALLOWED_SHA256_ONLY;
  if (options.allowedMultihashes !== undefined) {
    const out = new Set<number>();
    for (const code of options.allowedMultihashes) {
      if (!SUPPORTED_MULTIHASHES.has(code)) {
        throw new SnapshotV2Error(
          ':unsupported-multihash',
          `unsupported multihash in allowlist: 0x${code.toString(16)}`,
        );
      }
      out.add(code);
    }
    if (out.size === 0) {
      throw new SnapshotV2Error(':unsupported-multihash', 'allowedMultihashes must not be empty');
    }
    return out;
  }
  return options.allowBlake3 ? ALLOWED_SHA256_AND_BLAKE3 : ALLOWED_SHA256_ONLY;
}

export const I64_MIN = -(1n << 63n);
export const I64_MAX = (1n << 63n) - 1n;
export const U64_MAX = (1n << 64n) - 1n;
export const I128_MIN = -(1n << 127n);
export const I128_MAX = (1n << 127n) - 1n;
export const MAX_VECTOR_DIM = 2048;
const MAX_FLOAT32 = 3.4028234663852886e38;

const BASE32_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
const BASE32_LOOKUP = new Int8Array(128).fill(-1);
for (let i = 0; i < BASE32_ALPHABET.length; i++) {
  BASE32_LOOKUP[BASE32_ALPHABET.charCodeAt(i)] = i;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

export type CidKind =
  | ':cid/source-form'
  | ':cid/ontology'
  | ':cid/definition-v2'
  | ':cid/admission'
  | ':cid/value'
  | ':cid/evidence'
  | ':cid/rule-set'
  | ':cid/data-root'
  | ':cid/derivation';

export const KNOWN_CID_KINDS: ReadonlySet<CidKind> = new Set<CidKind>([
  ':cid/source-form',
  ':cid/ontology',
  ':cid/definition-v2',
  ':cid/admission',
  ':cid/value',
  ':cid/evidence',
  ':cid/rule-set',
  ':cid/data-root',
  ':cid/derivation',
]);

export class SnapshotV2Error extends Error {
  readonly code: string;
  readonly detail: string;

  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = 'SnapshotV2Error';
    this.code = code;
    this.detail = message;
  }
}

export function sha256Bytes(data: Uint8Array): Uint8Array {
  return sha256(data);
}

export function sha256Utf8(text: string): Uint8Array {
  return sha256(utf8Encoder.encode(text));
}

export function blake3Bytes(data: Uint8Array): Uint8Array {
  return blake3(data);
}

export function blake3Utf8(text: string): Uint8Array {
  return blake3(utf8Encoder.encode(text));
}

export function encodeUtf8(text: string): Uint8Array {
  return utf8Encoder.encode(text);
}

export function decodeUtf8(bytes: Uint8Array): string {
  return utf8Decoder.decode(bytes);
}

export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (let i = 0; i < parts.length; i++) total += parts[i].length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (let i = 0; i < parts.length; i++) {
    out.set(parts[i], offset);
    offset += parts[i].length;
  }
  return out;
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const len = a.length < b.length ? a.length : b.length;
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    throw new SnapshotV2Error(':hex/invalid', `invalid hex string of length ${hex.length}`);
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

// ── Unsigned LEB128 varint ───────────────────────────────────────────────────

export function encodeUvarint(n: number | bigint): Uint8Array {
  let v = typeof n === 'bigint' ? n : BigInt(n);
  if (v < 0n || v > 0x7fffffffffffffffn) {
    throw new SnapshotV2Error(':varint/negative', `varint out of supported range: ${String(n)}`);
  }
  const out: number[] = [];
  while (true) {
    const b = Number(v & 0x7fn);
    v >>= 7n;
    if (v !== 0n) {
      out.push(b | 0x80);
    } else {
      out.push(b);
      return Uint8Array.from(out);
    }
  }
}

export function decodeUvarint(buf: Uint8Array, offset = 0): { value: number; nextOffset: number } {
  let value = 0n;
  let pos = offset;
  const end = buf.length;
  for (let group = 0; group < 9 && pos < end; group++) {
    const b = buf[pos++];
    value |= BigInt(b & 0x7f) << BigInt(group * 7);
    if ((b & 0x80) === 0) {
      if (group > 0 && b === 0) {
        throw new SnapshotV2Error(':varint/non-minimal', `non-minimal varint at ${offset}`);
      }
      if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new SnapshotV2Error(':varint/overflow', `varint exceeds safe integer at ${offset}`);
      }
      return { value: Number(value), nextOffset: pos };
    }
  }
  throw new SnapshotV2Error(':varint/truncated', `truncated or oversized varint at ${offset}`);
}

// ── Base32 lowercase (RFC 4648 without padding) ──────────────────────────────

export function base32LowerEncode(raw: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    value = (value << 8) | raw[i];
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

export function base32LowerDecode(text: string): Uint8Array {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const idx = code < 128 ? BASE32_LOOKUP[code] : -1;
    if (idx < 0) {
      throw new SnapshotV2Error(':cid/invalid-base32', `invalid base32 character at ${i}`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  if (bits > 0 && (value & ((1 << bits) - 1)) !== 0) {
    throw new SnapshotV2Error(':cid/non-canonical-base32', 'non-zero trailing base32 padding bits');
  }
  return Uint8Array.from(out);
}

// ── CIDv1 (fail-closed CIDv0 refusal, sha2-256 default + opt-in blake3-256) ──

export function makeCidV1(
  codec: number,
  payload: Uint8Array,
  mhCode: number = MH_SHA2_256,
): { cid: string; raw: Uint8Array } {
  let digest: Uint8Array;
  let digestLen: number;
  if (mhCode === MH_SHA2_256) {
    digest = sha256Bytes(payload);
    digestLen = SHA2_256_LEN;
  } else if (mhCode === MH_BLAKE3) {
    digest = blake3Bytes(payload);
    digestLen = BLAKE3_256_LEN;
  } else {
    throw new SnapshotV2Error(':unsupported-multihash', `unsupported multihash 0x${mhCode.toString(16)}`);
  }
  let raw: Uint8Array;
  if (codec >= 0 && codec < 0x80 && mhCode < 0x80) {
    raw = new Uint8Array(4 + digestLen);
    raw[0] = 0x01;
    raw[1] = codec;
    raw[2] = mhCode;
    raw[3] = digestLen;
    raw.set(digest, 4);
  } else {
    raw = concatBytes([
      Uint8Array.of(0x01),
      encodeUvarint(codec),
      encodeUvarint(mhCode),
      encodeUvarint(digestLen),
      digest,
    ]);
  }
  return { cid: `b${base32LowerEncode(raw)}`, raw };
}

export function cidToBytes(cid: string): Uint8Array {
  if (!cid) {
    throw new SnapshotV2Error(':cid/empty', 'empty CID');
  }
  if (cid.startsWith('Qm') && cid.length === 46) {
    throw new SnapshotV2Error(':car/cidv0-rejected', `CIDv0 refused: ${cid}`);
  }
  if (!cid.startsWith('b')) {
    throw new SnapshotV2Error(':cid/unsupported-multibase', `unsupported multibase: ${cid.slice(0, 8)}`);
  }
  const raw = base32LowerDecode(cid.slice(1));
  if (raw.length < 4 || raw[0] !== 0x01) {
    throw new SnapshotV2Error(':cid/unsupported-version', `expected CIDv1: ${cid}`);
  }
  if (`b${base32LowerEncode(raw)}` !== cid) {
    throw new SnapshotV2Error(':cid/non-canonical-base32', `non-canonical base32 CIDv1: ${cid}`);
  }
  return raw;
}

export interface ParsedCidBytes {
  cid: string;
  codec: number;
  mhCode: number;
  digest: Uint8Array;
  nextOffset: number;
}

export function parseCidBytes(buf: Uint8Array, offset = 0): ParsedCidBytes {
  if (offset >= buf.length) {
    throw new SnapshotV2Error(':car/truncated', `unexpected EOF reading CID at ${offset}`);
  }
  if (buf[offset] === MH_SHA2_256) {
    throw new SnapshotV2Error(':car/cidv0-rejected', `CIDv0 block refused at offset ${offset}`);
  }
  const ver = decodeUvarint(buf, offset);
  if (ver.value !== 1) {
    throw new SnapshotV2Error(':car/cid-version', `unsupported CID version ${ver.value} at ${offset}`);
  }
  const codec = decodeUvarint(buf, ver.nextOffset);
  const mh = decodeUvarint(buf, codec.nextOffset);
  const dlen = decodeUvarint(buf, mh.nextOffset);
  const end = dlen.nextOffset + dlen.value;
  if (end > buf.length) {
    throw new SnapshotV2Error(':car/truncated', `CID digest overrun at ${offset}`);
  }
  const digest = buf.slice(dlen.nextOffset, end);
  const raw = buf.subarray(offset, end);
  return {
    cid: `b${base32LowerEncode(raw)}`,
    codec: codec.value,
    mhCode: mh.value,
    digest,
    nextOffset: end,
  };
}

export function verifyBlock(cid: string, payload: Uint8Array, options?: MultihashOptions): void {
  const raw = cidToBytes(cid);
  const parsed = parseCidBytes(raw, 0);
  if (parsed.nextOffset !== raw.length) {
    throw new SnapshotV2Error(':cid/trailing-bytes', `trailing bytes in CID ${cid}`);
  }
  const allowed = resolveAllowedMultihashes(options);
  if (!allowed.has(parsed.mhCode)) {
    throw new SnapshotV2Error(':unsupported-multihash', `unsupported multihash 0x${parsed.mhCode.toString(16)}`);
  }
  if (parsed.digest.length !== 32) {
    throw new SnapshotV2Error(
      ':cid/unexpected-length',
      `expected 32-byte digest for multihash 0x${parsed.mhCode.toString(16)}, got ${parsed.digest.length}`,
    );
  }
  const actual = parsed.mhCode === MH_SHA2_256 ? sha256Bytes(payload) : blake3Bytes(payload);
  if (!constantTimeEqual(actual, parsed.digest)) {
    throw new SnapshotV2Error(':block/cid-mismatch', `digest mismatch for ${cid}`);
  }
}

// ── Typed CID link with domain separation ────────────────────────────────────

export class CidLink {
  readonly cid: string;
  readonly kind: CidKind;

  constructor(cid: string, kind: CidKind = ':cid/value') {
    cidToBytes(cid); // validate CIDv1 eagerly (rejects CIDv0 fail-closed)
    if (!KNOWN_CID_KINDS.has(kind)) {
      throw new SnapshotV2Error(':oac/cid-kind-conflation', `unknown CID kind: ${String(kind)}`);
    }
    this.cid = cid;
    this.kind = kind;
  }

  toBytes(): Uint8Array {
    return cidToBytes(this.cid);
  }

  equals(other: CidLink): boolean {
    return this.cid === other.cid && this.kind === other.kind;
  }
}

export function assertCidKind(link: CidLink, expectedKind: CidKind): CidLink {
  if (!(link instanceof CidLink)) {
    throw new SnapshotV2Error(':oac/cid-kind-conflation', `expected typed CidLink(${expectedKind})`);
  }
  if (link.kind !== expectedKind) {
    throw new SnapshotV2Error(':oac/cid-kind-conflation', `expected ${expectedKind}, got ${link.kind}`);
  }
  return link;
}

// ── ExactF64 (bit-exact 8-byte big-endian IEEE-754 binary64, NaN/Inf refused) ─

export class ExactF64 {
  readonly raw8: Uint8Array;

  private constructor(raw8: Uint8Array) {
    this.raw8 = raw8;
  }

  static fromNumber(value: number): ExactF64 {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new SnapshotV2Error(':ipld/non-finite-f64', `non-finite f64 refused: ${String(value)}`);
    }
    const raw = new Uint8Array(8);
    new DataView(raw.buffer).setFloat64(0, value, false);
    return new ExactF64(raw);
  }

  static fromRaw8(bytes: Uint8Array): ExactF64 {
    if (!(bytes instanceof Uint8Array) || bytes.length !== 8) {
      throw new SnapshotV2Error(':ipld/invalid-f64', 'ExactF64 requires exactly 8 bytes');
    }
    const copy = bytes.slice();
    const num = new DataView(copy.buffer).getFloat64(0, false);
    if (!Number.isFinite(num)) {
      throw new SnapshotV2Error(':ipld/non-finite-f64', `non-finite f64 bit pattern refused: ${bytesToHex(copy)}`);
    }
    return new ExactF64(copy);
  }

  static fromHex(hex: string): ExactF64 {
    return ExactF64.fromRaw8(hexToBytes(hex));
  }

  toNumber(): number {
    return new DataView(this.raw8.buffer, this.raw8.byteOffset, 8).getFloat64(0, false);
  }

  toHex(): string {
    return bytesToHex(this.raw8);
  }

  equals(other: ExactF64): boolean {
    return constantTimeEqual(this.raw8, other.raw8);
  }
}

// ── Decimal128 (Arrow-compatible 16-byte signed two's-complement LE) ─────────

export class Decimal128 {
  readonly unscaled: bigint;
  readonly precision: number;
  readonly scale: number;

  constructor(unscaled: bigint, precision: number, scale: number) {
    if (!Number.isInteger(precision) || precision < 1 || precision > 38) {
      throw new SnapshotV2Error(':snapshot-v2/invalid-decimal128', `invalid precision ${precision}`);
    }
    if (!Number.isInteger(scale) || scale < 0 || scale > precision) {
      throw new SnapshotV2Error(':snapshot-v2/invalid-decimal128', `invalid scale ${scale} for precision ${precision}`);
    }
    if (unscaled < I128_MIN || unscaled > I128_MAX) {
      throw new SnapshotV2Error(':snapshot-v2/invalid-decimal128', 'unscaled value overflows int128');
    }
    const limit = 10n ** BigInt(precision);
    const abs = unscaled < 0n ? -unscaled : unscaled;
    if (abs >= limit) {
      throw new SnapshotV2Error(
        ':snapshot-v2/invalid-decimal128',
        `value ${unscaled.toString()} exceeds precision ${precision}`,
      );
    }
    this.unscaled = unscaled;
    this.precision = precision;
    this.scale = scale;
  }

  static parse(text: string, precision: number, scale: number): Decimal128 {
    const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text.trim());
    if (!match) {
      throw new SnapshotV2Error(':snapshot-v2/invalid-decimal128', `invalid decimal literal: ${text}`);
    }
    const sign = match[1] === '-' ? -1n : 1n;
    const intPart = match[2];
    const fracPart = match[3] ?? '';
    if (fracPart.length > scale) {
      throw new SnapshotV2Error(
        ':snapshot-v2/invalid-decimal128',
        `decimal ${text} has ${fracPart.length} fractional digits > scale ${scale}`,
      );
    }
    const paddedFrac = fracPart.padEnd(scale, '0');
    const unscaled = sign * BigInt(intPart + paddedFrac);
    return new Decimal128(unscaled, precision, scale);
  }

  toBytesLE(): Uint8Array {
    const out = new Uint8Array(16);
    let twos = this.unscaled < 0n ? (1n << 128n) + this.unscaled : this.unscaled;
    for (let i = 0; i < 16; i++) {
      out[i] = Number(twos & 0xffn);
      twos >>= 8n;
    }
    return out;
  }

  static fromBytesLE(bytes: Uint8Array, precision: number, scale: number): Decimal128 {
    if (bytes.length !== 16) {
      throw new SnapshotV2Error(':snapshot-v2/invalid-decimal128', 'Decimal128 requires exactly 16 bytes');
    }
    let val = 0n;
    for (let i = 15; i >= 0; i--) {
      val = (val << 8n) | BigInt(bytes[i]);
    }
    if ((val & (1n << 127n)) !== 0n) {
      val -= 1n << 128n;
    }
    return new Decimal128(val, precision, scale);
  }

  toString(): string {
    const neg = this.unscaled < 0n;
    const digits = (neg ? -this.unscaled : this.unscaled).toString();
    if (this.scale === 0) return neg ? `-${digits}` : digits;
    const padded = digits.padStart(this.scale + 1, '0');
    const split = padded.length - this.scale;
    const body = `${padded.slice(0, split)}.${padded.slice(split)}`;
    return neg ? `-${body}` : body;
  }
}

// ── Float32Vector (Arrow FixedSizeList<Float32> LE) ──────────────────────────

export class Float32Vector {
  readonly dimension: number;
  readonly values: Float32Array;

  constructor(values: ArrayLike<number>) {
    const dim = values.length;
    if (!Number.isInteger(dim) || dim < 1 || dim > MAX_VECTOR_DIM) {
      throw new SnapshotV2Error(':snapshot-v2/invalid-vector', `vector dimension must be 1..${MAX_VECTOR_DIM}, got ${dim}`);
    }
    const out = new Float32Array(dim);
    for (let i = 0; i < dim; i++) {
      const v = values[i];
      if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > MAX_FLOAT32) {
        throw new SnapshotV2Error(':snapshot-v2/invalid-vector', `non-finite or out-of-range float32 at index ${i}`);
      }
      out[i] = Math.fround(v);
    }
    this.dimension = dim;
    this.values = out;
  }

  toBytesLE(): Uint8Array {
    const out = new Uint8Array(this.dimension * 4);
    const dv = new DataView(out.buffer);
    for (let i = 0; i < this.dimension; i++) {
      dv.setFloat32(i * 4, this.values[i], true);
    }
    return out;
  }

  static fromBytesLE(bytes: Uint8Array, dimension: number): Float32Vector {
    if (bytes.length !== dimension * 4) {
      throw new SnapshotV2Error(
        ':snapshot-v2/invalid-vector',
        `expected ${dimension * 4} bytes for Float32Vector(${dimension}), got ${bytes.length}`,
      );
    }
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const arr = new Float32Array(dimension);
    for (let i = 0; i < dimension; i++) {
      arr[i] = dv.getFloat32(i * 4, true);
    }
    return new Float32Vector(arr);
  }
}

// ── Canonical DAG-CBOR bridge over ../dag-cbor.mts ───────────────────────────

function prepareForDagCbor(value: unknown): unknown {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return value;
  }
  if (typeof value === 'bigint') {
    if (value < -U64_MAX - 1n || value > U64_MAX) {
      throw new SnapshotV2Error(':cbor/int-range', `integer out of CBOR 64-bit range: ${value.toString()}`);
    }
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new SnapshotV2Error(':cbor/non-finite-float', `DAG-CBOR forbids NaN/Inf: ${String(value)}`);
    }
    if (!Number.isSafeInteger(value)) {
      throw new SnapshotV2Error(
        ':cbor/unsafe-number',
        `non-safe-integer number ${String(value)} must be encoded as BigInt (I64) or ExactF64`,
      );
    }
    return BigInt(value);
  }
  if (value instanceof Uint8Array) {
    return value;
  }
  if (value instanceof CidLink) {
    return { cid: value.toBytes() };
  }
  if (value instanceof ExactF64) {
    return { f64: value.raw8 };
  }
  if (Array.isArray(value)) {
    const out = new Array(value.length);
    for (let i = 0; i < value.length; i++) out[i] = prepareForDagCbor(value[i]);
    return out;
  }
  if (value instanceof Map) {
    const out = new Map<string, unknown>();
    for (const [k, v] of value.entries()) {
      if (typeof k !== 'string') {
        throw new SnapshotV2Error(':cbor/non-string-key', `DAG-CBOR map key must be string, got ${typeof k}`);
      }
      if (FORBIDDEN_KEYS.has(k)) {
        throw new SnapshotV2Error(':cbor/forbidden-key', `forbidden key: ${k}`);
      }
      out.set(k, prepareForDagCbor(v));
    }
    return out;
  }
  if (value && typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new SnapshotV2Error(':cbor/unsupported-type', `unsupported DAG-CBOR object type`);
    }
    const out = new Map<string, unknown>();
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      if (FORBIDDEN_KEYS.has(k)) {
        throw new SnapshotV2Error(':cbor/forbidden-key', `forbidden key: ${k}`);
      }
      out.set(k, prepareForDagCbor(v));
    }
    return out;
  }
  throw new SnapshotV2Error(':cbor/unsupported-type', `unsupported DAG-CBOR type: ${typeof value}`);
}

function hydrateFromDagCbor(value: unknown): unknown {
  if (value === null || typeof value === 'boolean' || typeof value === 'string' || typeof value === 'bigint') {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new SnapshotV2Error(':cbor/non-finite-float', 'NaN/Inf refused');
    }
    return value;
  }
  if (value instanceof Uint8Array) {
    return value;
  }
  if (Array.isArray(value)) {
    const out = new Array(value.length);
    for (let i = 0; i < value.length; i++) out[i] = hydrateFromDagCbor(value[i]);
    return out;
  }
  if (value instanceof Map) {
    if (value.size === 1 && value.has('f64')) {
      const f64Bytes = value.get('f64');
      if (f64Bytes instanceof Uint8Array && f64Bytes.length === 8) {
        return ExactF64.fromRaw8(f64Bytes);
      }
    }
    const obj: Record<string, unknown> = {};
    for (const [k, v] of value.entries()) {
      if (typeof k !== 'string') {
        throw new SnapshotV2Error(':cbor/non-string-key', `decoded non-string key: ${String(k)}`);
      }
      if (FORBIDDEN_KEYS.has(k)) {
        throw new SnapshotV2Error(':cbor/forbidden-key', `forbidden decoded key: ${k}`);
      }
      obj[k] = hydrateFromDagCbor(v);
    }
    return obj;
  }
  if (value && typeof value === 'object' && 'cid' in value && (value as { cid: unknown }).cid instanceof Uint8Array) {
    const rawCid = (value as { cid: Uint8Array }).cid;
    const parsed = parseCidBytes(rawCid, 0);
    if (parsed.nextOffset !== rawCid.length) {
      throw new SnapshotV2Error(':cbor/invalid-tag42', 'trailing bytes in tag 42 CID');
    }
    return new CidLink(parsed.cid, ':cid/value');
  }
  return value;
}

export function encodeCanonicalDagCbor(value: unknown): Uint8Array {
  const prepared = prepareForDagCbor(value);
  try {
    return encodeDagCbor(prepared);
  } catch (err) {
    if (err instanceof DagCborError) {
      throw new SnapshotV2Error(`:cbor/${err.code}`, err.message);
    }
    throw err;
  }
}

export function decodeCanonicalDagCbor<T = unknown>(bytes: Uint8Array): T {
  try {
    const { value } = decodeDagCbor(bytes);
    return hydrateFromDagCbor(value) as T;
  } catch (err) {
    if (err instanceof SnapshotV2Error) throw err;
    if (err instanceof DagCborError) {
      throw new SnapshotV2Error(`:cbor/${err.code}`, err.message);
    }
    throw err;
  }
}

export function encodeDagCborBlock(
  value: unknown,
  mhCode: number = MH_SHA2_256,
): { cid: string; raw: Uint8Array } {
  const raw = encodeCanonicalDagCbor(value);
  const { cid } = makeCidV1(CODEC_DAG_CBOR, raw, mhCode);
  return { cid, raw };
}

export function encodeRawBlock(
  raw: Uint8Array,
  mhCode: number = MH_SHA2_256,
): { cid: string; raw: Uint8Array } {
  const { cid } = makeCidV1(CODEC_RAW, raw, mhCode);
  return { cid, raw };
}

export function assertExactI64(value: bigint | number, label = 'i64'): bigint {
  let b: bigint;
  if (typeof value === 'bigint') {
    b = value;
  } else if (typeof value === 'number' && Number.isSafeInteger(value)) {
    b = BigInt(value);
  } else {
    throw new SnapshotV2Error(':key/i64-overflow', `${label} must be bigint or safe integer`);
  }
  if (b < I64_MIN || b > I64_MAX) {
    throw new SnapshotV2Error(':key/i64-overflow', `${label} out of signed 64-bit range: ${b.toString()}`);
  }
  return b;
}
