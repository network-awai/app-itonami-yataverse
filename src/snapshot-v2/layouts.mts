// Canonical `yataverse.ontology.snapshot/v2` layouts, ordered trees, binary
// column chunks, Paged CSR Handle view, snapshot manifest assembler/reader,
// adoption profile selector, and per-page AEAD encryption helpers.
//
// Byte-for-byte wire-compatible with KOTOBA-984 `layouts.py` across:
//   - Row DAG (`kotoba.layout.row-dag/v1`)
//   - Column DAG (`kotoba.layout.column-dag/v1`, Arrow-aligned binary buffers + zone maps)
//   - Paged CSR (`kotoba.layout.paged-csr/v1`, Handle-hydrated adjacency view)
//   - Ordered Index Substrates (`kotoba.layout.ordered-index/v1`: Selective Prolly & Merkle B+)
//   - Snapshot v2 Manifest (`yataverse.ontology.snapshot/v2`, ADL v1, CARv2 0x0401)
//
// Zero Node-only imports; all I64 fields use exact `bigint`.

import {
  CARV2_DATA_OFFSET,
  CARV2_INDEX_MULTIHASH_SORTED,
  CarV2Reader,
  packCarV2,
  type CarV2BlockInput,
  type CarV2ReadOptions,
  type PackedCarV2,
  type SyncRangeReader,
} from './carv2.mts';
import {
  CidLink,
  Decimal128,
  ExactF64,
  Float32Vector,
  MH_SHA2_256,
  SnapshotV2Error,
  assertExactI64,
  compareBytes,
  concatBytes,
  decodeCanonicalDagCbor,
  decodeUtf8,
  encodeCanonicalDagCbor,
  encodeDagCborBlock,
  encodeRawBlock,
  encodeUtf8,
  parseCidBytes,
  sha256Utf8,
  verifyBlock,
  type MultihashOptions,
} from './codec.mts';
import type { LossDeclaration } from './oac-projection.mts';
import {
  COMPRESSED_PAGE_ENVELOPE_SCHEMA,
  COMPRESSION_SAVINGS_DENOMINATOR,
  COMPRESSION_SAVINGS_NUMERATOR,
  maybeCompressPageBlock,
  maybeDecompressPageBlock,
  type PageCompressionOptions,
} from './page-compression.mts';
import {
  DEFAULT_BLOOM_BYTES,
  MAX_ROW_GROUP_CLASS_SET,
  MAX_ROW_GROUP_DOMAIN_SET,
  MIN_BLOOM_BYTES,
  bloomAddNormalizedKey,
  bloomAddUtf8Trigrams,
  packNullableI64Column,
  packNullableUtf8Column,
  projectDomainAttributes,
} from './domain-projection.mts';

export const SNAPSHOT_V2_SCHEMA = 'yataverse.ontology.snapshot/v2';
export const SNAPSHOT_V2_ADL_VERSION = 1n;
export const SNAPSHOT_V2_PAGE_AAD_SCHEMA = 'yataverse.snapshot-v2.page-aad/v1';

export const REL_KIND_TO_CODE: Readonly<Record<string, number>> = Object.freeze({
  ':kotoba/requires': 1,
  ':kotoba/declares-ref': 2,
  ':kotoba/references-authority': 3,
});

export const CODE_TO_REL_KIND: Readonly<Record<number, string>> = Object.freeze({
  1: ':kotoba/requires',
  2: ':kotoba/declares-ref',
  3: ':kotoba/references-authority',
});

export const DEFAULT_SELECTIVE_AVET_ATTRS: ReadonlySet<string> = new Set([
  ':kotoba/byte-size',
  ':kotoba/domain',
  ':kotoba/name',
]);

export const DEFAULT_REF_ATTRS: ReadonlySet<string> = new Set([
  ':kotoba/requires',
  ':kotoba/declares-ref',
  ':kotoba/references-authority',
]);

// ── Logical Records (kotoba/oac/v1 Entity ID separated from Content CID) ─────

export interface EntityRecord {
  readonly eid: bigint;
  readonly entityClass: string;
  readonly name: string;
  readonly domain: string;
  readonly relPath: string;
  readonly byteSize: bigint;
  readonly lineCount: bigint;
  readonly symbolCount: bigint;
  readonly exportCount: bigint;
  readonly commentRatio: ExactF64;
  readonly isPureForm: boolean;
  readonly hasExports: boolean;
  readonly sourceCid: CidLink;
  readonly txEpoch: bigint;
  readonly entityKey?: string | null;
  readonly countryIso2?: string | null;
  readonly externalId?: string | null;
  readonly parentKey?: string | null;
  readonly cofogCode?: string | null;
  readonly numericValue?: bigint | null;
}

export interface EdgeRecord {
  readonly srcEid: bigint;
  readonly relKind: string;
  readonly dstEid: bigint;
}

export type DatomValueType = 'I64' | 'F64' | 'String' | 'Bool' | 'Link' | 'Ref';

export interface Datom {
  readonly e: bigint;
  readonly a: string;
  readonly v: bigint | ExactF64 | string | boolean | CidLink;
  readonly vType: DatomValueType;
  readonly tx: bigint;
  readonly added: boolean;
}

export interface ProjectedRow {
  readonly eid: bigint;
  readonly name: string;
  readonly byteSize: bigint;
  readonly commentRatio: ExactF64;
  readonly isPureForm: boolean;
  readonly sourceCid: string;
}

export interface ByteSizeScanHit {
  readonly byteSize: bigint;
  readonly eid: bigint;
}

export type RootMode = 'single-root' | 'sharded-root';
export type OrderedTreeKind = 'prolly' | 'merkle-bplus';
export type IndexPolicyKind = 'selective' | 'full-4';

// ── UTF-8 Lexicographic String Comparator (:lexicographic-utf8) ──────────────

export function compareLexUtf8(a: string, b: string): number {
  if (a === b) return 0;
  // Fast path: check ASCII / BMP ordering first, fallback to UTF-8 bytes on non-ASCII.
  const minLen = a.length < b.length ? a.length : b.length;
  for (let i = 0; i < minLen; i++) {
    const ca = a.charCodeAt(i);
    const cb = b.charCodeAt(i);
    if (ca >= 0x80 || cb >= 0x80) {
      return compareBytes(encodeUtf8(a), encodeUtf8(b));
    }
    if (ca !== cb) return ca - cb;
  }
  return a.length - b.length;
}

// ── Content-Addressed BlockStore (in-memory or lazy CARv2-backed) ────────────

export interface BlockStoreOptions {
  readonly backingCar?: CarV2Reader;
  readonly cacheBackedReads?: boolean;
  readonly compression?: PageCompressionOptions;
  readonly multihash?: MultihashOptions;
}

export class BlockStore {
  readonly blocks = new Map<string, Uint8Array>();
  readonly writeOrder: string[] = [];
  private readonly backingCar: CarV2Reader | null;
  private readonly cacheBackedReads: boolean;
  private readonly compression: PageCompressionOptions | null;
  private readonly multihash: MultihashOptions | undefined;

  blocksWritten = 0;
  bytesWritten = 0;
  blocksRead = 0;
  bytesRead = 0;
  cidVerifications = 0;
  compressedBlocksWritten = 0;
  uncompressedBytesSubmitted = 0;
  storedPageBytes = 0;

  constructor(options: BlockStoreOptions = {}) {
    this.backingCar = options.backingCar ?? null;
    this.cacheBackedReads = options.cacheBackedReads ?? false;
    this.compression = options.compression ?? null;
    this.multihash = options.multihash ?? options.compression?.multihash;
  }

  static fromCarV2(
    reader: CarV2Reader,
    options: { cacheBackedReads?: boolean; compression?: PageCompressionOptions; multihash?: MultihashOptions } = {},
  ): BlockStore {
    return new BlockStore({
      backingCar: reader,
      cacheBackedReads: options.cacheBackedReads ?? false,
      compression: options.compression,
      multihash: options.multihash,
    });
  }

  private storeBlock(cid: string, bytes: Uint8Array, rawLen: number, wasCompressed: boolean): string {
    if (!this.blocks.has(cid)) {
      this.blocks.set(cid, bytes);
      this.writeOrder.push(cid);
      this.blocksWritten += 1;
      this.bytesWritten += bytes.length;
      if (this.compression) {
        this.uncompressedBytesSubmitted += rawLen;
        this.storedPageBytes += bytes.length;
        if (wasCompressed) this.compressedBlocksWritten += 1;
      }
    }
    return cid;
  }

  putCbor(value: unknown, options: { compress?: boolean } = {}): string {
    const mhCode = this.compression?.mhCode ?? MH_SHA2_256;
    const { cid, raw } = encodeDagCborBlock(value, mhCode);
    if (this.compression?.compress && options.compress !== false) {
      const res = maybeCompressPageBlock(raw, cid, this.compression);
      return this.storeBlock(res.cid, res.bytes, res.rawBytesLength, res.compressed);
    }
    if (!this.blocks.has(cid)) {
      this.blocks.set(cid, raw);
      this.writeOrder.push(cid);
      this.blocksWritten += 1;
      this.bytesWritten += raw.length;
    }
    return cid;
  }

  putRaw(raw: Uint8Array, options: { compress?: boolean } = {}): string {
    const copy = raw.slice();
    const mhCode = this.compression?.mhCode ?? MH_SHA2_256;
    const { cid } = encodeRawBlock(copy, mhCode);
    if (this.compression?.compress && options.compress !== false) {
      const res = maybeCompressPageBlock(copy, cid, this.compression);
      return this.storeBlock(res.cid, res.bytes, res.rawBytesLength, res.compressed);
    }
    if (!this.blocks.has(cid)) {
      this.blocks.set(cid, copy);
      this.writeOrder.push(cid);
      this.blocksWritten += 1;
      this.bytesWritten += copy.length;
    }
    return cid;
  }

  getBytes(cid: string, options: { verify?: boolean; rawEnvelope?: boolean } = {}): Uint8Array {
    const verify = options.verify ?? true;
    const rawEnvelope = options.rawEnvelope ?? false;
    let stored: Uint8Array;
    const local = this.blocks.get(cid);
    if (local !== undefined) {
      this.blocksRead += 1;
      this.bytesRead += local.length;
      if (verify) {
        verifyBlock(cid, local, this.multihash);
        this.cidVerifications += 1;
      }
      stored = local;
    } else if (this.backingCar !== null) {
      const data = this.backingCar.getBlock(cid, { verify });
      this.blocksRead += 1;
      this.bytesRead += data.length;
      if (verify) this.cidVerifications += 1;
      if (this.cacheBackedReads) {
        this.blocks.set(cid, data);
      }
      stored = data;
    } else {
      throw new SnapshotV2Error(':block/missing', `missing block ${cid}`);
    }
    if (rawEnvelope) return stored;
    const decOpts: PageCompressionOptions | undefined =
      this.compression ?? (this.multihash ? { multihash: this.multihash } : undefined);
    const unwrapped = maybeDecompressPageBlock(cid, stored, decOpts);
    return unwrapped.bytes;
  }

  getCbor<T = Record<string, unknown>>(cid: string, options: { verify?: boolean } = {}): T {
    return decodeCanonicalDagCbor<T>(this.getBytes(cid, options));
  }

  resetReadCounters(): void {
    this.blocksRead = 0;
    this.bytesRead = 0;
    this.cidVerifications = 0;
    if (this.backingCar) this.backingCar.resetCounters();
  }

  get totalBlockCount(): number {
    return this.blocks.size;
  }

  get totalBytes(): number {
    let sum = 0;
    for (const v of this.blocks.values()) sum += v.length;
    return sum;
  }

  orderedBlocks(): CarV2BlockInput[] {
    return this.writeOrder.map((cid) => ({ cid, bytes: this.blocks.get(cid)! }));
  }
}

// ── Order-Preserving Reversible Key Encoding (:lexicographic-utf8) ───────────

export function escapeLexStr(s: string): string {
  return s.replaceAll('\x01', '\x01\x02').replaceAll('\x00', '\x01\x01') + '\x00';
}

export function unescapeLexStr(s: string, start = 0): { value: string; nextPos: number } {
  let out = '';
  let pos = start;
  while (pos < s.length) {
    const ch = s[pos++];
    if (ch === '\x00') return { value: out, nextPos: pos };
    if (ch === '\x01') {
      if (pos >= s.length) {
        throw new SnapshotV2Error(':key/unterminated-string', 'truncated escape sequence');
      }
      const nxt = s[pos++];
      out += nxt === '\x01' ? '\x00' : '\x01';
    } else {
      out += ch;
    }
  }
  throw new SnapshotV2Error(':key/unterminated-string', 'unterminated escaped string key');
}

const SIGN_BIT_64 = 1n << 63n;
const MASK_64 = (1n << 64n) - 1n;

export function encodeI64Key(v: bigint | number): string {
  const b = assertExactI64(v, 'i64 key');
  const u = (b ^ SIGN_BIT_64) & MASK_64;
  return `I${u.toString(16).padStart(16, '0')}`;
}

export function decodeI64Key(s: string): bigint {
  const u = BigInt(`0x${s.slice(1, 17)}`);
  let val = u ^ SIGN_BIT_64;
  if (val >= SIGN_BIT_64) val -= 1n << 64n;
  return val;
}

export function encodeF64Key(v: ExactF64): string {
  const u = new DataView(v.raw8.buffer, v.raw8.byteOffset, 8).getBigUint64(0, false);
  const sortable = (u & SIGN_BIT_64) !== 0n ? (~u & MASK_64) : (u ^ SIGN_BIT_64);
  return `F${sortable.toString(16).padStart(16, '0')}`;
}

export function decodeF64Key(s: string): ExactF64 {
  const sortable = BigInt(`0x${s.slice(1, 17)}`);
  const u = (sortable & SIGN_BIT_64) !== 0n ? (sortable ^ SIGN_BIT_64) : (~sortable & MASK_64);
  const raw = new Uint8Array(8);
  new DataView(raw.buffer).setBigUint64(0, u, false);
  return ExactF64.fromRaw8(raw);
}

export function encodeTypedValKey(vType: DatomValueType, v: Datom['v']): string {
  switch (vType) {
    case 'I64':
      return encodeI64Key(v as bigint);
    case 'F64':
      return encodeF64Key(v as ExactF64);
    case 'Bool':
      return (v as boolean) ? 'B1' : 'B0';
    case 'String':
      return `S${escapeLexStr(v as string)}`;
    case 'Link':
      return `L${escapeLexStr(v instanceof CidLink ? v.cid : String(v))}`;
    case 'Ref': {
      const refId = assertExactI64(v as bigint, 'ref eid');
      if (refId < 0n) throw new SnapshotV2Error(':key/i64-overflow', 'negative Ref eid');
      return `R${refId.toString(16).padStart(16, '0')}`;
    }
    default:
      throw new SnapshotV2Error(':key/unknown-type', `unknown vType ${String(vType)}`);
  }
}

export function encodeEidKey(eid: bigint): string {
  return encodeI64Key(eid);
}

export function makeIndexKey(indexName: 'EAVT' | 'AEVT' | 'AVET' | 'VAET', d: Datom): string {
  const ek = encodeEidKey(d.e);
  const ak = escapeLexStr(d.a);
  const vk = encodeTypedValKey(d.vType, d.v);
  switch (indexName) {
    case 'EAVT': return `${ek}|${ak}|${vk}`;
    case 'AEVT': return `${ak}|${ek}|${vk}`;
    case 'AVET': return `${ak}|${vk}|${ek}`;
    case 'VAET': return `${vk}|${ak}|${ek}`;
    default:
      throw new SnapshotV2Error(':index/unknown', `unknown index ${String(indexName)}`);
  }
}

export function datomToCborVal(d: Datom): unknown[] {
  return [d.e, d.a, d.vType, d.v, d.tx];
}

export function cborValToDatom(arr: unknown[]): Datom {
  const [e, a, vType, rawV, tx] = arr;
  let v = rawV as Datom['v'];
  if (vType === 'Link' && v instanceof CidLink) {
    v = new CidLink(v.cid, ':cid/source-form');
  }
  return {
    e: e as bigint,
    a: a as string,
    v,
    vType: vType as DatomValueType,
    tx: tx as bigint,
    added: true,
  };
}

export function entitiesAndEdgesToDatoms(
  entities: readonly EntityRecord[],
  edges: readonly EdgeRecord[],
): Datom[] {
  const sortedEnts = [...entities].sort((a, b) => (a.eid < b.eid ? -1 : a.eid > b.eid ? 1 : 0));
  const datoms: Datom[] = [];
  for (const ent of sortedEnts) {
    const tx = ent.txEpoch;
    datoms.push(
      { e: ent.eid, a: ':kotoba/entity-class', v: ent.entityClass, vType: 'String', tx, added: true },
      { e: ent.eid, a: ':kotoba/name', v: ent.name, vType: 'String', tx, added: true },
      { e: ent.eid, a: ':kotoba/domain', v: ent.domain, vType: 'String', tx, added: true },
      { e: ent.eid, a: ':kotoba/rel-path', v: ent.relPath, vType: 'String', tx, added: true },
      { e: ent.eid, a: ':kotoba/byte-size', v: ent.byteSize, vType: 'I64', tx, added: true },
      { e: ent.eid, a: ':kotoba/line-count', v: ent.lineCount, vType: 'I64', tx, added: true },
      { e: ent.eid, a: ':kotoba/symbol-count', v: ent.symbolCount, vType: 'I64', tx, added: true },
      { e: ent.eid, a: ':kotoba/export-count', v: ent.exportCount, vType: 'I64', tx, added: true },
      { e: ent.eid, a: ':kotoba/comment-ratio', v: ent.commentRatio, vType: 'F64', tx, added: true },
      { e: ent.eid, a: ':kotoba/is-pure-form', v: ent.isPureForm, vType: 'Bool', tx, added: true },
      { e: ent.eid, a: ':kotoba/has-exports', v: ent.hasExports, vType: 'Bool', tx, added: true },
      { e: ent.eid, a: ':kotoba/source-cid', v: ent.sourceCid, vType: 'Link', tx, added: true },
    );
    if (ent.entityKey !== undefined && ent.entityKey !== null) {
      datoms.push({ e: ent.eid, a: ':kotoba/entity-key', v: ent.entityKey, vType: 'String', tx, added: true });
    }
    if (ent.countryIso2 !== undefined && ent.countryIso2 !== null) {
      datoms.push({ e: ent.eid, a: ':kotoba/country-iso2', v: ent.countryIso2, vType: 'String', tx, added: true });
    }
    if (ent.externalId !== undefined && ent.externalId !== null) {
      datoms.push({ e: ent.eid, a: ':kotoba/external-id', v: ent.externalId, vType: 'String', tx, added: true });
    }
    if (ent.parentKey !== undefined && ent.parentKey !== null) {
      datoms.push({ e: ent.eid, a: ':kotoba/parent-key', v: ent.parentKey, vType: 'String', tx, added: true });
    }
    if (ent.cofogCode !== undefined && ent.cofogCode !== null) {
      datoms.push({ e: ent.eid, a: ':kotoba/cofog-code', v: ent.cofogCode, vType: 'String', tx, added: true });
    }
    if (ent.numericValue !== undefined && ent.numericValue !== null) {
      datoms.push({ e: ent.eid, a: ':kotoba/numeric-value', v: ent.numericValue, vType: 'I64', tx, added: true });
    }
  }
  const sortedEdges = [...edges].sort((a, b) => {
    if (a.srcEid !== b.srcEid) return a.srcEid < b.srcEid ? -1 : 1;
    const rk = compareLexUtf8(a.relKind, b.relKind);
    if (rk !== 0) return rk;
    return a.dstEid < b.dstEid ? -1 : a.dstEid > b.dstEid ? 1 : 0;
  });
  const seen = new Set<string>();
  for (const ed of sortedEdges) {
    const key = `${ed.srcEid.toString()}\0${ed.relKind}\0${ed.dstEid.toString()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    datoms.push({ e: ed.srcEid, a: ed.relKind, v: ed.dstEid, vType: 'Ref', tx: 1n, added: true });
  }
  return datoms;
}

function groupOutEdges(edges: readonly EdgeRecord[]): Map<bigint, Array<[string, bigint]>> {
  const adj = new Map<bigint, Array<[string, bigint]>>();
  for (const ed of edges) {
    let list = adj.get(ed.srcEid);
    if (!list) {
      list = [];
      adj.set(ed.srcEid, list);
    }
    list.push([ed.relKind, ed.dstEid]);
  }
  for (const list of adj.values()) {
    list.sort((a, b) => {
      const c = compareLexUtf8(a[0], b[0]);
      if (c !== 0) return c;
      return a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0;
    });
  }
  return adj;
}

function canonicalEntityDict(ent: EntityRecord, outEdges: Array<[string, bigint]>): Record<string, unknown> {
  const dict: Record<string, unknown> = {
    eid: ent.eid,
    class: ent.entityClass,
    name: ent.name,
    domain: ent.domain,
    rel_path: ent.relPath,
    byte_size: ent.byteSize,
    line_count: ent.lineCount,
    symbol_count: ent.symbolCount,
    export_count: ent.exportCount,
    comment_ratio: ent.commentRatio,
    is_pure_form: ent.isPureForm,
    has_exports: ent.hasExports,
    source_cid: ent.sourceCid,
    tx_epoch: ent.txEpoch,
    out_edges: outEdges.map(([r, d]) => [r, d]),
  };
  if (ent.entityKey !== undefined) dict.entity_key = ent.entityKey;
  if (ent.countryIso2 !== undefined) dict.country_iso2 = ent.countryIso2;
  if (ent.externalId !== undefined) dict.external_id = ent.externalId;
  if (ent.parentKey !== undefined) dict.parent_key = ent.parentKey;
  if (ent.cofogCode !== undefined) dict.cofog_code = ent.cofogCode;
  if (ent.numericValue !== undefined) dict.numeric_value = ent.numericValue;
  return dict;
}

function dictToEntityAndEdges(d: Record<string, unknown>): { entity: EntityRecord; outEdges: Array<[string, bigint]> } {
  const srcLink = d.source_cid as CidLink;
  const entity: EntityRecord = {
    eid: d.eid as bigint,
    entityClass: d.class as string,
    name: d.name as string,
    domain: d.domain as string,
    relPath: d.rel_path as string,
    byteSize: d.byte_size as bigint,
    lineCount: d.line_count as bigint,
    symbolCount: d.symbol_count as bigint,
    exportCount: d.export_count as bigint,
    commentRatio: d.comment_ratio as ExactF64,
    isPureForm: d.is_pure_form as boolean,
    hasExports: d.has_exports as boolean,
    sourceCid: new CidLink(srcLink.cid, ':cid/source-form'),
    txEpoch: d.tx_epoch as bigint,
  };
  const rawEdges = (d.out_edges as Array<[string, bigint]>) ?? [];
  return { entity, outEdges: rawEdges.map(([r, dst]) => [r, dst]) };
}

// ── Binary Columnar Chunk Encoders / Decoders (Arrow-aligned) ────────────────

export function packUtf8Column(values: readonly string[]): Uint8Array {
  const n = values.length;
  const encoded: Uint8Array[] = new Array(n);
  const offsets = new Uint32Array(n + 1);
  let cursor = 0;
  for (let i = 0; i < n; i++) {
    const b = encodeUtf8(values[i]);
    encoded[i] = b;
    cursor += b.length;
    offsets[i + 1] = cursor;
  }
  const out = new Uint8Array(4 + (n + 1) * 4 + cursor);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, n, true);
  for (let i = 0; i <= n; i++) {
    dv.setUint32(4 + i * 4, offsets[i], true);
  }
  let pos = 4 + (n + 1) * 4;
  for (let i = 0; i < n; i++) {
    out.set(encoded[i], pos);
    pos += encoded[i].length;
  }
  return out;
}

export function unpackUtf8Column(raw: Uint8Array): string[] {
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const n = dv.getUint32(0, true);
  const dataBase = 4 + (n + 1) * 4;
  const out: string[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const s = dv.getUint32(4 + i * 4, true);
    const e = dv.getUint32(4 + (i + 1) * 4, true);
    out[i] = decodeUtf8(raw.subarray(dataBase + s, dataBase + e));
  }
  return out;
}

export function unpackUtf8At(raw: Uint8Array, idx: number): string {
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const n = dv.getUint32(0, true);
  const s = dv.getUint32(4 + idx * 4, true);
  const e = dv.getUint32(4 + (idx + 1) * 4, true);
  const base = 4 + (n + 1) * 4;
  return decodeUtf8(raw.subarray(base + s, base + e));
}

export function packI64Column(values: readonly bigint[]): Uint8Array {
  const out = new Uint8Array(values.length * 8);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < values.length; i++) {
    dv.setBigInt64(i * 8, assertExactI64(values[i], 'i64 column'), true);
  }
  return out;
}

export function unpackI64Column(raw: Uint8Array): BigInt64Array {
  const n = raw.length / 8;
  const out = new BigInt64Array(n);
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  for (let i = 0; i < n; i++) {
    out[i] = dv.getBigInt64(i * 8, true);
  }
  return out;
}

export function unpackI64At(raw: Uint8Array, idx: number): bigint {
  return new DataView(raw.buffer, raw.byteOffset, raw.byteLength).getBigInt64(idx * 8, true);
}

export function packF64Column(values: readonly ExactF64[]): Uint8Array {
  const out = new Uint8Array(values.length * 8);
  for (let i = 0; i < values.length; i++) {
    out.set(values[i].raw8, i * 8);
  }
  return out;
}

export function unpackF64Column(raw: Uint8Array): ExactF64[] {
  const n = raw.length / 8;
  const out: ExactF64[] = new Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = ExactF64.fromRaw8(raw.subarray(i * 8, (i + 1) * 8));
  }
  return out;
}

export function packBoolColumn(values: readonly boolean[]): Uint8Array {
  const n = values.length;
  const byteLen = (n + 7) >> 3;
  const out = new Uint8Array(4 + byteLen);
  new DataView(out.buffer).setUint32(0, n, true);
  for (let i = 0; i < n; i++) {
    if (values[i]) out[4 + (i >> 3)] |= 1 << (i & 7);
  }
  return out;
}

export function unpackBoolColumn(raw: Uint8Array): boolean[] {
  const n = new DataView(raw.buffer, raw.byteOffset, raw.byteLength).getUint32(0, true);
  const out: boolean[] = new Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = (raw[4 + (i >> 3)] & (1 << (i & 7))) !== 0;
  }
  return out;
}

export function packCidColumn(values: readonly CidLink[]): Uint8Array {
  const out = new Uint8Array(values.length * 36);
  for (let i = 0; i < values.length; i++) {
    const raw = values[i].toBytes();
    if (raw.length !== 36) {
      throw new SnapshotV2Error(':cid/unexpected-length', `expected 36-byte CIDv1, got ${raw.length}`);
    }
    out.set(raw, i * 36);
  }
  return out;
}

export function unpackCidColumn(raw: Uint8Array): CidLink[] {
  const n = raw.length / 36;
  const out: CidLink[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const parsed = parseCidBytes(raw, i * 36);
    out[i] = new CidLink(parsed.cid, ':cid/source-form');
  }
  return out;
}

export function packDecimal128Column(values: readonly Decimal128[]): Uint8Array {
  const out = new Uint8Array(values.length * 16);
  for (let i = 0; i < values.length; i++) {
    out.set(values[i].toBytesLE(), i * 16);
  }
  return out;
}

export function unpackDecimal128Column(raw: Uint8Array, precision: number, scale: number): Decimal128[] {
  if (raw.length % 16 !== 0) {
    throw new SnapshotV2Error(':snapshot-v2/invalid-decimal128', 'Decimal128 column byte length not multiple of 16');
  }
  const n = raw.length / 16;
  const out: Decimal128[] = new Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = Decimal128.fromBytesLE(raw.subarray(i * 16, (i + 1) * 16), precision, scale);
  }
  return out;
}

export function packVectorColumn(values: readonly Float32Vector[], dimension: number): Uint8Array {
  const stride = dimension * 4;
  const out = new Uint8Array(values.length * stride);
  for (let i = 0; i < values.length; i++) {
    if (values[i].dimension !== dimension) {
      throw new SnapshotV2Error(
        ':snapshot-v2/invalid-vector',
        `vector dimension mismatch: expected ${dimension}, got ${values[i].dimension}`,
      );
    }
    out.set(values[i].toBytesLE(), i * stride);
  }
  return out;
}

export function unpackVectorColumn(raw: Uint8Array, dimension: number): Float32Vector[] {
  const stride = dimension * 4;
  if (stride <= 0 || raw.length % stride !== 0) {
    throw new SnapshotV2Error(':snapshot-v2/invalid-vector', 'Vector column byte length not multiple of dimension*4');
  }
  const n = raw.length / stride;
  const out: Float32Vector[] = new Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = Float32Vector.fromBytesLE(raw.subarray(i * stride, (i + 1) * stride), dimension);
  }
  return out;
}

export function packEdgesColumn(
  chunk: readonly EntityRecord[],
  adj: Map<bigint, Array<[string, bigint]>>,
): Uint8Array {
  const indptr: number[] = [0];
  const targets: number[] = [];
  const relCodes: number[] = [];
  for (const ent of chunk) {
    const list = adj.get(ent.eid);
    if (list) {
      for (const [relKind, dst] of list) {
        targets.push(Number(dst));
        relCodes.push(REL_KIND_TO_CODE[relKind]);
      }
    }
    indptr.push(targets.length);
  }
  const nNodes = chunk.length;
  const nEdges = targets.length;
  const out = new Uint8Array(8 + (nNodes + 1) * 4 + nEdges * 4 + nEdges);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, nNodes, true);
  dv.setUint32(4, nEdges, true);
  let p = 8;
  for (let i = 0; i < indptr.length; i++) {
    dv.setUint32(p, indptr[i], true);
    p += 4;
  }
  for (let i = 0; i < nEdges; i++) {
    dv.setUint32(p, targets[i], true);
    p += 4;
  }
  for (let i = 0; i < nEdges; i++) {
    out[p++] = relCodes[i];
  }
  return out;
}

export function unpackEdgesAt(raw: Uint8Array, idx: number): Array<[string, bigint]> {
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const nNodes = dv.getUint32(0, true);
  const nEdges = dv.getUint32(4, true);
  const indptrBase = 8;
  const start = dv.getUint32(indptrBase + idx * 4, true);
  const end = dv.getUint32(indptrBase + (idx + 1) * 4, true);
  const targetsBase = indptrBase + (nNodes + 1) * 4;
  const relsBase = targetsBase + nEdges * 4;
  const out: Array<[string, bigint]> = [];
  for (let i = start; i < end; i++) {
    const dst = BigInt(dv.getUint32(targetsBase + i * 4, true));
    const rel = CODE_TO_REL_KIND[raw[relsBase + i]];
    out.push([rel, dst]);
  }
  return out;
}

// ── Layout 1: Row DAG (`kotoba.layout.row-dag/v1`) ───────────────────────────

interface RowPageDirEntry {
  min_eid: bigint;
  max_eid: bigint;
  count: bigint;
  cid: CidLink;
}

export class RowDagLayout {
  readonly store: BlockStore;
  readonly rootCid: string;
  readonly pageSize: number;
  readonly rootMode: RootMode;

  constructor(store: BlockStore, rootCid: string, pageSize: number, rootMode: RootMode) {
    this.store = store;
    this.rootCid = rootCid;
    this.pageSize = pageSize;
    this.rootMode = rootMode;
  }

  static build(
    store: BlockStore,
    entities: readonly EntityRecord[],
    edges: readonly EdgeRecord[],
    options: { pageSize?: number; rootMode?: RootMode } = {},
  ): RowDagLayout {
    const pageSize = options.pageSize ?? 128;
    const rootMode: RootMode = options.rootMode ?? 'single-root';
    const adj = groupOutEdges(edges);
    const sortedEnts = [...entities].sort((a, b) => (a.eid < b.eid ? -1 : a.eid > b.eid ? 1 : 0));

    const buildPages = (entList: EntityRecord[]): Record<string, unknown>[] => {
      const pageDir: Record<string, unknown>[] = [];
      for (let i = 0; i < entList.length; i += pageSize) {
        const chunk = entList.slice(i, i + pageSize);
        const rows = chunk.map((e) => canonicalEntityDict(e, adj.get(e.eid) ?? []));
        const cid = store.putCbor({ kind: 'row-page', rows });
        pageDir.push({
          min_eid: chunk[0].eid,
          max_eid: chunk[chunk.length - 1].eid,
          count: BigInt(chunk.length),
          cid: new CidLink(cid, ':cid/data-root'),
        });
      }
      return pageDir;
    };

    let rootCid: string;
    if (rootMode === 'single-root') {
      rootCid = store.putCbor({
        format: 'kotoba.layout.row-dag/v1',
        schema: 'kotoba/oac/v1',
        root_mode: 'single-root',
        page_size: BigInt(pageSize),
        pages: buildPages(sortedEnts),
      }, { compress: false });
    } else {
      const byClass = new Map<string, EntityRecord[]>();
      for (const e of sortedEnts) {
        let list = byClass.get(e.entityClass);
        if (!list) { list = []; byClass.set(e.entityClass, list); }
        list.push(e);
      }
      const shards: Record<string, CidLink> = {};
      const shardBounds: Record<string, [bigint, bigint]> = {};
      for (const cname of [...byClass.keys()].sort(compareLexUtf8)) {
        const list = byClass.get(cname)!;
        const subCid = store.putCbor({ kind: 'row-shard', class: cname, pages: buildPages(list) }, { compress: false });
        shards[cname] = new CidLink(subCid, ':cid/data-root');
        shardBounds[cname] = [list[0].eid, list[list.length - 1].eid];
      }
      rootCid = store.putCbor({
        format: 'kotoba.layout.row-dag/v1',
        schema: 'kotoba/oac/v1',
        root_mode: 'sharded-root',
        page_size: BigInt(pageSize),
        shards,
        shard_bounds: shardBounds,
      }, { compress: false });
    }
    return new RowDagLayout(store, rootCid, pageSize, rootMode);
  }

  private iterPageEntries(targetEid: bigint | null, verify: boolean): RowPageDirEntry[] {
    const manifest = this.store.getCbor<Record<string, unknown>>(this.rootCid, { verify });
    if (manifest.root_mode === 'single-root') {
      return manifest.pages as RowPageDirEntry[];
    }
    const out: RowPageDirEntry[] = [];
    const shards = manifest.shards as Record<string, CidLink>;
    const bounds = manifest.shard_bounds as Record<string, [bigint, bigint]>;
    for (const cname of Object.keys(shards).sort(compareLexUtf8)) {
      const [lo, hi] = bounds[cname];
      if (targetEid !== null && (targetEid < lo || targetEid > hi)) continue;
      const sub = this.store.getCbor<{ pages: RowPageDirEntry[] }>(shards[cname].cid, { verify });
      out.push(...sub.pages);
    }
    return out;
  }

  pointLookup(eid: bigint, options: { verify?: boolean } = {}): { entity: EntityRecord; outEdges: Array<[string, bigint]> } | null {
    const verify = options.verify ?? true;
    for (const p of this.iterPageEntries(eid, verify)) {
      if (p.min_eid <= eid && eid <= p.max_eid) {
        const page = this.store.getCbor<{ rows: Record<string, unknown>[] }>(p.cid.cid, { verify });
        const rows = page.rows;
        let lo = 0;
        let hi = rows.length - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >>> 1;
          const midEid = rows[mid].eid as bigint;
          if (midEid === eid) return dictToEntityAndEdges(rows[mid]);
          if (midEid < eid) lo = mid + 1;
          else hi = mid - 1;
        }
      }
    }
    return null;
  }

  projectColumns(options: { verify?: boolean } = {}): ProjectedRow[] {
    const verify = options.verify ?? true;
    const out: ProjectedRow[] = [];
    for (const p of this.iterPageEntries(null, verify)) {
      const page = this.store.getCbor<{ rows: Record<string, unknown>[] }>(p.cid.cid, { verify });
      for (const r of page.rows) {
        out.push({
          eid: r.eid as bigint,
          name: r.name as string,
          byteSize: r.byte_size as bigint,
          commentRatio: r.comment_ratio as ExactF64,
          isPureForm: r.is_pure_form as boolean,
          sourceCid: (r.source_cid as CidLink).cid,
        });
      }
    }
    out.sort((a, b) => (a.eid < b.eid ? -1 : a.eid > b.eid ? 1 : 0));
    return out;
  }

  rangeScanByteSize(lo: bigint, hi: bigint, options: { verify?: boolean } = {}): ByteSizeScanHit[] {
    const verify = options.verify ?? true;
    const out: ByteSizeScanHit[] = [];
    for (const p of this.iterPageEntries(null, verify)) {
      const page = this.store.getCbor<{ rows: Record<string, unknown>[] }>(p.cid.cid, { verify });
      for (const r of page.rows) {
        const bs = r.byte_size as bigint;
        if (bs >= lo && bs < hi) {
          out.push({ byteSize: bs, eid: r.eid as bigint });
        }
      }
    }
    out.sort((a, b) => (a.byteSize !== b.byteSize ? (a.byteSize < b.byteSize ? -1 : 1) : (a.eid < b.eid ? -1 : a.eid > b.eid ? 1 : 0)));
    return out;
  }

  traverse2Hop(startEid: bigint, relKind = ':kotoba/requires', options: { verify?: boolean } = {}): bigint[] {
    const verify = options.verify ?? true;
    const first = this.pointLookup(startEid, { verify });
    if (!first) return [];
    const hop1 = first.outEdges.filter(([r]) => r === relKind).map(([, dst]) => dst);
    const reached = new Set<bigint>(hop1);
    for (const mid of hop1) {
      const rec = this.pointLookup(mid, { verify });
      if (!rec) continue;
      for (const [r, dst] of rec.outEdges) {
        if (r === relKind && dst !== startEid) reached.add(dst);
      }
    }
    return [...reached].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }
}

// ── Layout 2: Column DAG (`kotoba.layout.column-dag/v1`) ─────────────────────

export interface ColumnGroupEntry {
  min_eid: bigint;
  max_eid: bigint;
  min_byte_size: bigint;
  max_byte_size: bigint;
  count: bigint;
  cid: CidLink;
  classSet?: string[];
  domainSet?: string[];
  nameTrigramBloom?: Uint8Array | string;
  externalIdBloom?: Uint8Array | string;
}

function bisectLeftBigInt64(arr: BigInt64Array, target: bigint): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export class ColumnDagLayout {
  readonly store: BlockStore;
  readonly rootCid: string;
  readonly pageSize: number;
  readonly rootMode: RootMode;

  constructor(store: BlockStore, rootCid: string, pageSize: number, rootMode: RootMode) {
    this.store = store;
    this.rootCid = rootCid;
    this.pageSize = pageSize;
    this.rootMode = rootMode;
  }

  static build(
    store: BlockStore,
    entities: readonly EntityRecord[],
    edges: readonly EdgeRecord[],
    options: {
      pageSize?: number;
      rootMode?: RootMode;
      includePruningMetadata?: boolean;
      includeDomainColumns?: boolean;
      bloomBytes?: number;
    } = {},
  ): ColumnDagLayout {
    const pageSize = options.pageSize ?? 128;
    const rootMode: RootMode = options.rootMode ?? 'single-root';
    const includePruning = options.includePruningMetadata === true;
    const includeDomainCols = options.includeDomainColumns === true;
    const bloomBytes = options.bloomBytes ?? DEFAULT_BLOOM_BYTES;
    if (includePruning && (!Number.isInteger(bloomBytes) || bloomBytes < MIN_BLOOM_BYTES || bloomBytes > 4096)) {
      throw new SnapshotV2Error(
        ':snapshot-v2/invalid-bloom-bytes',
        `bloomBytes must be an integer in [${MIN_BLOOM_BYTES}, 4096], got ${String(bloomBytes)}`,
      );
    }
    const adj = groupOutEdges(edges);
    const sortedEnts = [...entities].sort((a, b) => (a.eid < b.eid ? -1 : a.eid > b.eid ? 1 : 0));

    const buildGroups = (entList: EntityRecord[]): Record<string, unknown>[] => {
      const groups: Record<string, unknown>[] = [];
      for (let i = 0; i < entList.length; i += pageSize) {
        const chunk = entList.slice(i, i + pageSize);
        const colCids: Record<string, CidLink> = {
          eid: new CidLink(store.putRaw(packI64Column(chunk.map((e) => e.eid)))),
          class: new CidLink(store.putRaw(packUtf8Column(chunk.map((e) => e.entityClass)))),
          name: new CidLink(store.putRaw(packUtf8Column(chunk.map((e) => e.name)))),
          domain: new CidLink(store.putRaw(packUtf8Column(chunk.map((e) => e.domain)))),
          rel_path: new CidLink(store.putRaw(packUtf8Column(chunk.map((e) => e.relPath)))),
          byte_size: new CidLink(store.putRaw(packI64Column(chunk.map((e) => e.byteSize)))),
          line_count: new CidLink(store.putRaw(packI64Column(chunk.map((e) => e.lineCount)))),
          symbol_count: new CidLink(store.putRaw(packI64Column(chunk.map((e) => e.symbolCount)))),
          export_count: new CidLink(store.putRaw(packI64Column(chunk.map((e) => e.exportCount)))),
          comment_ratio: new CidLink(store.putRaw(packF64Column(chunk.map((e) => e.commentRatio)))),
          is_pure_form: new CidLink(store.putRaw(packBoolColumn(chunk.map((e) => e.isPureForm)))),
          has_exports: new CidLink(store.putRaw(packBoolColumn(chunk.map((e) => e.hasExports)))),
          source_cid: new CidLink(store.putRaw(packCidColumn(chunk.map((e) => e.sourceCid)))),
          tx_epoch: new CidLink(store.putRaw(packI64Column(chunk.map((e) => e.txEpoch)))),
          out_edges: new CidLink(store.putRaw(packEdgesColumn(chunk, adj))),
        };
        const hasExplicitDomainCols = chunk.some(
          (e) =>
            e.entityKey !== undefined ||
            e.countryIso2 !== undefined ||
            e.externalId !== undefined ||
            e.parentKey !== undefined ||
            e.cofogCode !== undefined ||
            e.numericValue !== undefined,
        );
        const projected =
          includeDomainCols || hasExplicitDomainCols || includePruning
            ? chunk.map((e) => projectDomainAttributes(e))
            : null;
        if ((includeDomainCols || hasExplicitDomainCols) && projected) {
          colCids.entity_key = new CidLink(store.putRaw(packNullableUtf8Column(projected.map((p) => p.entity_key))));
          colCids.country_iso2 = new CidLink(store.putRaw(packNullableUtf8Column(projected.map((p) => p.country_iso2))));
          colCids.external_id = new CidLink(store.putRaw(packNullableUtf8Column(projected.map((p) => p.external_id))));
          colCids.parent_key = new CidLink(store.putRaw(packNullableUtf8Column(projected.map((p) => p.parent_key))));
          colCids.cofog_code = new CidLink(store.putRaw(packNullableUtf8Column(projected.map((p) => p.cofog_code))));
          colCids.numeric_value = new CidLink(store.putRaw(packNullableI64Column(projected.map((p) => p.numeric_value))));
        }

        let minBs = chunk[0].byteSize;
        let maxBs = chunk[0].byteSize;
        for (let j = 1; j < chunk.length; j++) {
          if (chunk[j].byteSize < minBs) minBs = chunk[j].byteSize;
          if (chunk[j].byteSize > maxBs) maxBs = chunk[j].byteSize;
        }
        const rgCid = store.putCbor({ kind: 'column-row-group', count: BigInt(chunk.length), cols: colCids });
        const groupEntry: Record<string, unknown> = {
          min_eid: chunk[0].eid,
          max_eid: chunk[chunk.length - 1].eid,
          min_byte_size: minBs,
          max_byte_size: maxBs,
          count: BigInt(chunk.length),
          cid: new CidLink(rgCid, ':cid/data-root'),
        };
        if (includePruning && projected) {
          const classes = [...new Set(chunk.map((e) => e.entityClass))].sort(compareLexUtf8);
          if (classes.length <= MAX_ROW_GROUP_CLASS_SET) {
            groupEntry.classSet = classes;
          }
          const domains = [...new Set(chunk.map((e) => e.domain))].sort(compareLexUtf8);
          if (domains.length <= MAX_ROW_GROUP_DOMAIN_SET) {
            groupEntry.domainSet = domains;
          }
          const nameTrigramBloom = new Uint8Array(bloomBytes);
          const externalIdBloom = new Uint8Array(bloomBytes);
          for (let j = 0; j < chunk.length; j++) {
            const ent = chunk[j];
            const p = projected[j];
            bloomAddUtf8Trigrams(nameTrigramBloom, ent.name);
            bloomAddUtf8Trigrams(nameTrigramBloom, ent.relPath);
            if (p.external_id) bloomAddNormalizedKey(externalIdBloom, p.external_id);
            if (p.entity_key) bloomAddNormalizedKey(externalIdBloom, p.entity_key);
          }
          groupEntry.nameTrigramBloom = nameTrigramBloom;
          groupEntry.externalIdBloom = externalIdBloom;
        }
        groups.push(groupEntry);
      }
      return groups;
    };

    let rootCid: string;
    if (rootMode === 'single-root') {
      rootCid = store.putCbor({
        format: 'kotoba.layout.column-dag/v1',
        schema: 'kotoba/oac/v1',
        root_mode: 'single-root',
        page_size: BigInt(pageSize),
        groups: buildGroups(sortedEnts),
      }, { compress: false });
    } else {
      const byClass = new Map<string, EntityRecord[]>();
      for (const e of sortedEnts) {
        let list = byClass.get(e.entityClass);
        if (!list) { list = []; byClass.set(e.entityClass, list); }
        list.push(e);
      }
      const shards: Record<string, CidLink> = {};
      const shardBounds: Record<string, [bigint, bigint]> = {};
      for (const cname of [...byClass.keys()].sort(compareLexUtf8)) {
        const list = byClass.get(cname)!;
        const subCid = store.putCbor({ kind: 'column-shard', class: cname, groups: buildGroups(list) }, { compress: false });
        shards[cname] = new CidLink(subCid, ':cid/data-root');
        shardBounds[cname] = [list[0].eid, list[list.length - 1].eid];
      }
      rootCid = store.putCbor({
        format: 'kotoba.layout.column-dag/v1',
        schema: 'kotoba/oac/v1',
        root_mode: 'sharded-root',
        page_size: BigInt(pageSize),
        shards,
        shard_bounds: shardBounds,
      }, { compress: false });
    }
    return new ColumnDagLayout(store, rootCid, pageSize, rootMode);
  }

  private iterGroups(targetEid: bigint | null, verify: boolean): ColumnGroupEntry[] {
    const manifest = this.store.getCbor<Record<string, unknown>>(this.rootCid, { verify });
    if (manifest.root_mode === 'single-root') {
      return manifest.groups as ColumnGroupEntry[];
    }
    const out: ColumnGroupEntry[] = [];
    const shards = manifest.shards as Record<string, CidLink>;
    const bounds = manifest.shard_bounds as Record<string, [bigint, bigint]>;
    for (const cname of Object.keys(shards).sort(compareLexUtf8)) {
      const [lo, hi] = bounds[cname];
      if (targetEid !== null && (targetEid < lo || targetEid > hi)) continue;
      const sub = this.store.getCbor<{ groups: ColumnGroupEntry[] }>(shards[cname].cid, { verify });
      out.push(...sub.groups);
    }
    return out;
  }

  pointLookup(eid: bigint, options: { verify?: boolean } = {}): { entity: EntityRecord; outEdges: Array<[string, bigint]> } | null {
    const verify = options.verify ?? true;
    for (const g of this.iterGroups(eid, verify)) {
      if (g.min_eid <= eid && eid <= g.max_eid) {
        const rg = this.store.getCbor<{ cols: Record<string, CidLink> }>(g.cid.cid, { verify });
        const cols = rg.cols;
        const eids = unpackI64Column(this.store.getBytes(cols.eid.cid, { verify }));
        const idx = bisectLeftBigInt64(eids, eid);
        if (idx < eids.length && eids[idx] === eid) {
          const entity: EntityRecord = {
            eid: eids[idx],
            entityClass: unpackUtf8At(this.store.getBytes(cols.class.cid, { verify }), idx),
            name: unpackUtf8At(this.store.getBytes(cols.name.cid, { verify }), idx),
            domain: unpackUtf8At(this.store.getBytes(cols.domain.cid, { verify }), idx),
            relPath: unpackUtf8At(this.store.getBytes(cols.rel_path.cid, { verify }), idx),
            byteSize: unpackI64At(this.store.getBytes(cols.byte_size.cid, { verify }), idx),
            lineCount: unpackI64At(this.store.getBytes(cols.line_count.cid, { verify }), idx),
            symbolCount: unpackI64At(this.store.getBytes(cols.symbol_count.cid, { verify }), idx),
            exportCount: unpackI64At(this.store.getBytes(cols.export_count.cid, { verify }), idx),
            commentRatio: ExactF64.fromRaw8(
              this.store.getBytes(cols.comment_ratio.cid, { verify }).subarray(idx * 8, (idx + 1) * 8),
            ),
            isPureForm: unpackBoolColumn(this.store.getBytes(cols.is_pure_form.cid, { verify }))[idx],
            hasExports: unpackBoolColumn(this.store.getBytes(cols.has_exports.cid, { verify }))[idx],
            sourceCid: unpackCidColumn(this.store.getBytes(cols.source_cid.cid, { verify }))[idx],
            txEpoch: unpackI64At(this.store.getBytes(cols.tx_epoch.cid, { verify }), idx),
          };
          const outEdges = unpackEdgesAt(this.store.getBytes(cols.out_edges.cid, { verify }), idx);
          return { entity, outEdges };
        }
      }
    }
    return null;
  }

  /** Reads ONLY the 6 projected columns, skipping the other 9 columns completely. */
  projectColumns(options: { verify?: boolean } = {}): ProjectedRow[] {
    const verify = options.verify ?? true;
    const out: ProjectedRow[] = [];
    for (const g of this.iterGroups(null, verify)) {
      const rg = this.store.getCbor<{ cols: Record<string, CidLink> }>(g.cid.cid, { verify });
      const cols = rg.cols;
      const eids = unpackI64Column(this.store.getBytes(cols.eid.cid, { verify }));
      const names = unpackUtf8Column(this.store.getBytes(cols.name.cid, { verify }));
      const sizes = unpackI64Column(this.store.getBytes(cols.byte_size.cid, { verify }));
      const ratios = unpackF64Column(this.store.getBytes(cols.comment_ratio.cid, { verify }));
      const pures = unpackBoolColumn(this.store.getBytes(cols.is_pure_form.cid, { verify }));
      const cids = unpackCidColumn(this.store.getBytes(cols.source_cid.cid, { verify }));
      for (let i = 0; i < eids.length; i++) {
        out.push({
          eid: eids[i],
          name: names[i],
          byteSize: sizes[i],
          commentRatio: ratios[i],
          isPureForm: pures[i],
          sourceCid: cids[i].cid,
        });
      }
    }
    out.sort((a, b) => (a.eid < b.eid ? -1 : a.eid > b.eid ? 1 : 0));
    return out;
  }

  /** Zone-map pruned half-open range scan [lo, hi) reading ONLY eid + byte_size of overlapping groups. */
  rangeScanByteSize(
    lo: bigint,
    hi: bigint,
    options: { verify?: boolean } = {},
  ): { hits: ByteSizeScanHit[]; groupsTotal: number; groupsPruned: number } {
    const verify = options.verify ?? true;
    const groups = this.iterGroups(null, verify);
    const hits: ByteSizeScanHit[] = [];
    let groupsPruned = 0;
    for (const g of groups) {
      if (g.max_byte_size < lo || g.min_byte_size >= hi) {
        groupsPruned += 1;
        continue;
      }
      const rg = this.store.getCbor<{ cols: Record<string, CidLink> }>(g.cid.cid, { verify });
      const cols = rg.cols;
      const eids = unpackI64Column(this.store.getBytes(cols.eid.cid, { verify }));
      const sizes = unpackI64Column(this.store.getBytes(cols.byte_size.cid, { verify }));
      for (let i = 0; i < eids.length; i++) {
        const bs = sizes[i];
        if (bs >= lo && bs < hi) {
          hits.push({ byteSize: bs, eid: eids[i] });
        }
      }
    }
    hits.sort((a, b) => (a.byteSize !== b.byteSize ? (a.byteSize < b.byteSize ? -1 : 1) : (a.eid < b.eid ? -1 : a.eid > b.eid ? 1 : 0)));
    return { hits, groupsTotal: groups.length, groupsPruned };
  }
}

// ── Layout 3: Paged CSR (`kotoba.layout.paged-csr/v1`, Handle-hydrated) ──────

export function packCsrPage(
  chunkEids: readonly bigint[],
  adj: Map<bigint, Array<[string, bigint]>>,
): Uint8Array {
  const indptr: number[] = [0];
  const targets: number[] = [];
  const relCodes: number[] = [];
  for (const eid of chunkEids) {
    const list = adj.get(eid);
    if (list) {
      for (const [relKind, dst] of list) {
        targets.push(Number(dst));
        relCodes.push(REL_KIND_TO_CODE[relKind]);
      }
    }
    indptr.push(targets.length);
  }
  const nNodes = chunkEids.length;
  const nEdges = targets.length;
  const out = new Uint8Array(8 + nNodes * 8 + (nNodes + 1) * 4 + nEdges * 4 + nEdges);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, nNodes, true);
  dv.setUint32(4, nEdges, true);
  let p = 8;
  for (let i = 0; i < nNodes; i++) {
    dv.setBigInt64(p, chunkEids[i], true);
    p += 8;
  }
  for (let i = 0; i < indptr.length; i++) {
    dv.setUint32(p, indptr[i], true);
    p += 4;
  }
  for (let i = 0; i < nEdges; i++) {
    dv.setUint32(p, targets[i], true);
    p += 4;
  }
  for (let i = 0; i < nEdges; i++) {
    out[p++] = relCodes[i];
  }
  return out;
}

export class HydratedCsrPage {
  readonly eids: BigInt64Array;
  readonly indptr: Uint32Array;
  readonly targets: Uint32Array;
  readonly relCodes: Uint8Array;

  constructor(eids: BigInt64Array, indptr: Uint32Array, targets: Uint32Array, relCodes: Uint8Array) {
    this.eids = eids;
    this.indptr = indptr;
    this.targets = targets;
    this.relCodes = relCodes;
  }

  outNeighbors(eid: bigint, relCode: number): bigint[] | null {
    const idx = bisectLeftBigInt64(this.eids, eid);
    if (idx >= this.eids.length || this.eids[idx] !== eid) return null;
    const s = this.indptr[idx];
    const e = this.indptr[idx + 1];
    const out: bigint[] = [];
    for (let i = s; i < e; i++) {
      if (this.relCodes[i] === relCode) out.push(BigInt(this.targets[i]));
    }
    return out;
  }
}

export function unpackCsrPage(raw: Uint8Array): HydratedCsrPage {
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const nNodes = dv.getUint32(0, true);
  const nEdges = dv.getUint32(4, true);
  let p = 8;
  const eids = new BigInt64Array(nNodes);
  for (let i = 0; i < nNodes; i++) {
    eids[i] = dv.getBigInt64(p, true);
    p += 8;
  }
  const indptr = new Uint32Array(nNodes + 1);
  for (let i = 0; i <= nNodes; i++) {
    indptr[i] = dv.getUint32(p, true);
    p += 4;
  }
  const targets = new Uint32Array(nEdges);
  for (let i = 0; i < nEdges; i++) {
    targets[i] = dv.getUint32(p, true);
    p += 4;
  }
  const relCodes = raw.slice(p, p + nEdges);
  return new HydratedCsrPage(eids, indptr, targets, relCodes);
}

interface CsrPageEntry {
  min_eid: bigint;
  max_eid: bigint;
  count: bigint;
  cid: CidLink;
}

export class PagedCsrLayout {
  readonly store: BlockStore;
  readonly rootCid: string;
  readonly pageSize: number;
  readonly rootMode: RootMode;
  private readonly hydratedHandles = new Map<string, HydratedCsrPage>();

  constructor(store: BlockStore, rootCid: string, pageSize: number, rootMode: RootMode) {
    this.store = store;
    this.rootCid = rootCid;
    this.pageSize = pageSize;
    this.rootMode = rootMode;
  }

  static build(
    store: BlockStore,
    entities: readonly EntityRecord[],
    edges: readonly EdgeRecord[],
    options: { pageSize?: number; rootMode?: RootMode } = {},
  ): PagedCsrLayout {
    const pageSize = options.pageSize ?? 512;
    const rootMode: RootMode = options.rootMode ?? 'single-root';
    const outAdj = groupOutEdges(edges);
    const inAdj = new Map<bigint, Array<[string, bigint]>>();
    for (const ed of edges) {
      let list = inAdj.get(ed.dstEid);
      if (!list) { list = []; inAdj.set(ed.dstEid, list); }
      list.push([ed.relKind, ed.srcEid]);
    }
    for (const list of inAdj.values()) {
      list.sort((a, b) => {
        const c = compareLexUtf8(a[0], b[0]);
        if (c !== 0) return c;
        return a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0;
      });
    }

    const sortedEnts = [...entities].sort((a, b) => (a.eid < b.eid ? -1 : a.eid > b.eid ? 1 : 0));

    const buildCsrPages = (entList: EntityRecord[]) => {
      const fwdPages: Record<string, unknown>[] = [];
      const revPages: Record<string, unknown>[] = [];
      const propPages: Record<string, unknown>[] = [];
      for (let i = 0; i < entList.length; i += pageSize) {
        const chunk = entList.slice(i, i + pageSize);
        const chunkEids = chunk.map((e) => e.eid);
        const fwdCid = store.putRaw(packCsrPage(chunkEids, outAdj));
        const revCid = store.putRaw(packCsrPage(chunkEids, inAdj));
        const propRows = chunk.map((e) => ({
          eid: e.eid,
          class: e.entityClass,
          name: e.name,
          domain: e.domain,
          rel_path: e.relPath,
          byte_size: e.byteSize,
          line_count: e.lineCount,
          symbol_count: e.symbolCount,
          export_count: e.exportCount,
          comment_ratio: e.commentRatio,
          is_pure_form: e.isPureForm,
          has_exports: e.hasExports,
          source_cid: e.sourceCid,
          tx_epoch: e.txEpoch,
        }));
        const propCid = store.putCbor({ kind: 'csr-prop-page', rows: propRows });
        const bounds = {
          min_eid: chunk[0].eid,
          max_eid: chunk[chunk.length - 1].eid,
          count: BigInt(chunk.length),
        };
        fwdPages.push({ ...bounds, cid: new CidLink(fwdCid, ':cid/value') });
        revPages.push({ ...bounds, cid: new CidLink(revCid, ':cid/value') });
        propPages.push({ ...bounds, cid: new CidLink(propCid, ':cid/data-root') });
      }
      return { fwdPages, revPages, propPages };
    };

    let rootCid: string;
    if (rootMode === 'single-root') {
      const { fwdPages, revPages, propPages } = buildCsrPages(sortedEnts);
      rootCid = store.putCbor({
        format: 'kotoba.layout.paged-csr/v1',
        schema: 'kotoba/oac/v1',
        root_mode: 'single-root',
        page_size: BigInt(pageSize),
        fwd_pages: fwdPages,
        rev_pages: revPages,
        prop_pages: propPages,
      }, { compress: false });
    } else {
      const byClass = new Map<string, EntityRecord[]>();
      for (const e of sortedEnts) {
        let list = byClass.get(e.entityClass);
        if (!list) { list = []; byClass.set(e.entityClass, list); }
        list.push(e);
      }
      const shards: Record<string, CidLink> = {};
      const shardBounds: Record<string, [bigint, bigint]> = {};
      for (const cname of [...byClass.keys()].sort(compareLexUtf8)) {
        const list = byClass.get(cname)!;
        const { fwdPages, revPages, propPages } = buildCsrPages(list);
        const subCid = store.putCbor({
          kind: 'csr-shard',
          class: cname,
          fwd_pages: fwdPages,
          rev_pages: revPages,
          prop_pages: propPages,
        }, { compress: false });
        shards[cname] = new CidLink(subCid, ':cid/data-root');
        shardBounds[cname] = [list[0].eid, list[list.length - 1].eid];
      }
      rootCid = store.putCbor({
        format: 'kotoba.layout.paged-csr/v1',
        schema: 'kotoba/oac/v1',
        root_mode: 'sharded-root',
        page_size: BigInt(pageSize),
        shards,
        shard_bounds: shardBounds,
      }, { compress: false });
    }
    return new PagedCsrLayout(store, rootCid, pageSize, rootMode);
  }

  private getPageLists(targetEid: bigint | null, verify: boolean): { fwd: CsrPageEntry[]; rev: CsrPageEntry[]; prop: CsrPageEntry[] } {
    const manifest = this.store.getCbor<Record<string, unknown>>(this.rootCid, { verify });
    if (manifest.root_mode === 'single-root') {
      return {
        fwd: manifest.fwd_pages as CsrPageEntry[],
        rev: manifest.rev_pages as CsrPageEntry[],
        prop: manifest.prop_pages as CsrPageEntry[],
      };
    }
    const fwd: CsrPageEntry[] = [];
    const rev: CsrPageEntry[] = [];
    const prop: CsrPageEntry[] = [];
    const shards = manifest.shards as Record<string, CidLink>;
    const bounds = manifest.shard_bounds as Record<string, [bigint, bigint]>;
    for (const cname of Object.keys(shards).sort(compareLexUtf8)) {
      const [lo, hi] = bounds[cname];
      if (targetEid !== null && (targetEid < lo || targetEid > hi)) continue;
      const sub = this.store.getCbor<{ fwd_pages: CsrPageEntry[]; rev_pages: CsrPageEntry[]; prop_pages: CsrPageEntry[] }>(
        shards[cname].cid,
        { verify },
      );
      fwd.push(...sub.fwd_pages);
      rev.push(...sub.rev_pages);
      prop.push(...sub.prop_pages);
    }
    return { fwd, rev, prop };
  }

  /** Hydrate CSR adjacency pages once into bounded Handle-addressed contiguous typed arrays. */
  hydrateHandles(options: { verify?: boolean } = {}): number {
    const verify = options.verify ?? true;
    this.hydratedHandles.clear();
    const { fwd } = this.getPageLists(null, verify);
    for (const p of fwd) {
      const cid = p.cid.cid;
      this.hydratedHandles.set(cid, unpackCsrPage(this.store.getBytes(cid, { verify })));
    }
    return this.hydratedHandles.size;
  }

  traverse2Hop(
    startEid: bigint,
    relKind = ':kotoba/requires',
    options: { verify?: boolean; useHandles?: boolean } = {},
  ): bigint[] {
    const verify = options.verify ?? true;
    const useHandles = options.useHandles ?? false;
    const relCode = REL_KIND_TO_CODE[relKind];
    if (relCode === undefined) return [];
    const { fwd } = this.getPageLists(null, verify);

    const neighbors = (eid: bigint): bigint[] => {
      for (const p of fwd) {
        if (p.min_eid <= eid && eid <= p.max_eid) {
          const cid = p.cid.cid;
          const csr = useHandles && this.hydratedHandles.has(cid)
            ? this.hydratedHandles.get(cid)!
            : unpackCsrPage(this.store.getBytes(cid, { verify }));
          const found = csr.outNeighbors(eid, relCode);
          if (found !== null) return found;
        }
      }
      return [];
    };

    const hop1 = neighbors(startEid);
    const reached = new Set<bigint>(hop1);
    for (const mid of hop1) {
      for (const dst of neighbors(mid)) {
        if (dst !== startEid) reached.add(dst);
      }
    }
    return [...reached].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }
}

// ── Layout 4: Ordered Index Substrates (Selective Prolly & Merkle B+) ────────

export interface OrderedMapProfile {
  readonly comparator: ':lexicographic-utf8' | ':opaque-unordered';
  readonly bounds: ':half-open';
  readonly snapshot: ':root-cid';
  readonly duplicates: ':unique-key';
  readonly tombstones: ':absent';
}

export const DEFAULT_ORDERED_MAP_PROFILE: OrderedMapProfile = Object.freeze({
  comparator: ':lexicographic-utf8',
  bounds: ':half-open',
  snapshot: ':root-cid',
  duplicates: ':unique-key',
  tombstones: ':absent',
});

export function assertOrderedRangeAllowed(profile: OrderedMapProfile): void {
  if (profile.comparator === ':opaque-unordered') {
    throw new SnapshotV2Error(
      ':kotobase.storage/opaque-unordered-range-refused',
      'range query refused on :opaque-unordered encrypted/blinded substrate',
    );
  }
}

function prollyBoundary(itemKey: string, mask: number): boolean {
  const digest = sha256Utf8(itemKey);
  const tail = (digest[30] << 8) | digest[31];
  return (tail & mask) === 0;
}

/** Content-defined Prolly Tree matching `lang/compat/prolly_tree/core.kotoba` & KOTOBA-984 byte-for-byte. */
export function buildProllyTree(
  store: BlockStore,
  sortedEntries: readonly [string, unknown][],
  options: { targetChunk?: number } = {},
): string | null {
  if (sortedEntries.length === 0) return null;
  const targetChunk = options.targetChunk ?? 128;
  const mask = Math.max(1, targetChunk - 1);
  const maxChunk = targetChunk * 4;

  const leafSummaries: Array<[string, string]> = [];
  let chunk: Array<[string, unknown]> = [];
  for (let i = 0; i < sortedEntries.length; i++) {
    const [k, v] = sortedEntries[i];
    chunk.push([k, v]);
    if (prollyBoundary(k, mask) || chunk.length >= maxChunk) {
      const cid = store.putCbor({ kind: 'leaf', entries: chunk });
      leafSummaries.push([chunk[chunk.length - 1][0], cid]);
      chunk = [];
    }
  }
  if (chunk.length > 0) {
    const cid = store.putCbor({ kind: 'leaf', entries: chunk });
    leafSummaries.push([chunk[chunk.length - 1][0], cid]);
  }

  // Internal levels: boundary strictly on child CID string (prevents infinite recursion on max-key)
  let level = leafSummaries;
  while (level.length > 1) {
    const nextLevel: Array<[string, string]> = [];
    let igroup: Array<[string, string]> = [];
    for (let i = 0; i < level.length; i++) {
      const [maxK, childCid] = level[i];
      igroup.push([maxK, childCid]);
      if (prollyBoundary(childCid, mask) || igroup.length >= maxChunk) {
        const children = igroup.map(([mk, cc]) => [mk, new CidLink(cc, ':cid/data-root')]);
        const ncid = store.putCbor({ kind: 'internal', children });
        nextLevel.push([igroup[igroup.length - 1][0], ncid]);
        igroup = [];
      }
    }
    if (igroup.length > 0) {
      const children = igroup.map(([mk, cc]) => [mk, new CidLink(cc, ':cid/data-root')]);
      const ncid = store.putCbor({ kind: 'internal', children });
      nextLevel.push([igroup[igroup.length - 1][0], ncid]);
    }
    level = nextLevel;
  }
  return level[0][1];
}

/** Deterministic fixed-fanout Merkle B+ Tree matching KOTOBA-984 byte-for-byte. */
export function buildMerkleBPlusTree(
  store: BlockStore,
  sortedEntries: readonly [string, unknown][],
  options: { pageSize?: number } = {},
): string | null {
  if (sortedEntries.length === 0) return null;
  const pageSize = options.pageSize ?? 128;
  let level: Array<[string, string]> = [];
  for (let i = 0; i < sortedEntries.length; i += pageSize) {
    const chunk = sortedEntries.slice(i, i + pageSize).map(([k, v]) => [k, v]);
    const cid = store.putCbor({ kind: 'leaf', entries: chunk });
    level.push([chunk[chunk.length - 1][0] as string, cid]);
  }
  while (level.length > 1) {
    const nextLevel: Array<[string, string]> = [];
    for (let i = 0; i < level.length; i += pageSize) {
      const igroup = level.slice(i, i + pageSize);
      const children = igroup.map(([mk, cc]) => [mk, new CidLink(cc, ':cid/data-root')]);
      const ncid = store.putCbor({ kind: 'internal', children });
      nextLevel.push([igroup[igroup.length - 1][0], ncid]);
    }
    level = nextLevel;
  }
  return level[0][1];
}

function bplusDeleteRec(store: BlockStore, cid: string, key: string): [string | null, string | null] {
  const node = store.getCbor<{ kind: string; entries?: Array<[string, unknown]>; children?: Array<[string, CidLink]> }>(
    cid,
    { verify: false },
  );
  if (node.kind === 'leaf') {
    const entries = node.entries!;
    let lo = 0;
    let hi = entries.length;
    while (lo < hi) {
      const m = (lo + hi) >>> 1;
      if (compareLexUtf8(entries[m][0], key) < 0) lo = m + 1;
      else hi = m;
    }
    if (lo >= entries.length || entries[lo][0] !== key) {
      return [entries[entries.length - 1][0], cid];
    }
    const nextEntries = [...entries.slice(0, lo), ...entries.slice(lo + 1)];
    if (nextEntries.length === 0) return [null, null];
    const newCid = store.putCbor({ kind: 'leaf', entries: nextEntries });
    return [nextEntries[nextEntries.length - 1][0], newCid];
  }
  const children = node.children!;
  let targetIdx = -1;
  for (let i = 0; i < children.length; i++) {
    if (compareLexUtf8(key, children[i][0]) <= 0) {
      targetIdx = i;
      break;
    }
  }
  if (targetIdx < 0) return [children[children.length - 1][0], cid];
  const [, oldLink] = children[targetIdx];
  const [newMk, newChildCid] = bplusDeleteRec(store, oldLink.cid, key);
  if (newChildCid === oldLink.cid) return [children[children.length - 1][0], cid];
  const nextChildren = [...children];
  if (newChildCid === null) {
    nextChildren.splice(targetIdx, 1);
  } else {
    nextChildren[targetIdx] = [newMk!, new CidLink(newChildCid, ':cid/data-root')];
  }
  if (nextChildren.length === 0) return [null, null];
  const newCid = store.putCbor({ kind: 'internal', children: nextChildren });
  return [nextChildren[nextChildren.length - 1][0], newCid];
}

function bplusInsertRec(
  store: BlockStore,
  cid: string,
  key: string,
  value: unknown,
  pageSize: number,
): Array<[string, string]> {
  const node = store.getCbor<{ kind: string; entries?: Array<[string, unknown]>; children?: Array<[string, CidLink]> }>(
    cid,
    { verify: false },
  );
  if (node.kind === 'leaf') {
    const entries = [...node.entries!];
    let lo = 0;
    let hi = entries.length;
    while (lo < hi) {
      const m = (lo + hi) >>> 1;
      if (compareLexUtf8(entries[m][0], key) < 0) lo = m + 1;
      else hi = m;
    }
    if (lo < entries.length && entries[lo][0] === key) {
      entries[lo] = [key, value];
    } else {
      entries.splice(lo, 0, [key, value]);
    }
    if (entries.length <= pageSize) {
      const ncid = store.putCbor({ kind: 'leaf', entries });
      return [[entries[entries.length - 1][0], ncid]];
    }
    const mid = Math.floor(entries.length / 2);
    const left = entries.slice(0, mid);
    const right = entries.slice(mid);
    const lcid = store.putCbor({ kind: 'leaf', entries: left });
    const rcid = store.putCbor({ kind: 'leaf', entries: right });
    return [[left[left.length - 1][0], lcid], [right[right.length - 1][0], rcid]];
  }
  const children = [...node.children!];
  let targetIdx = children.length - 1;
  for (let i = 0; i < children.length; i++) {
    if (compareLexUtf8(key, children[i][0]) <= 0) {
      targetIdx = i;
      break;
    }
  }
  const [, childLink] = children[targetIdx];
  const replaced = bplusInsertRec(store, childLink.cid, key, value, pageSize);
  const newChildren: Array<[string, CidLink]> = [
    ...children.slice(0, targetIdx),
    ...replaced.map(([mk, cc]): [string, CidLink] => [mk, new CidLink(cc, ':cid/data-root')]),
    ...children.slice(targetIdx + 1),
  ];
  if (newChildren.length <= pageSize) {
    const ncid = store.putCbor({ kind: 'internal', children: newChildren });
    return [[newChildren[newChildren.length - 1][0], ncid]];
  }
  const mid = Math.floor(newChildren.length / 2);
  const left = newChildren.slice(0, mid);
  const right = newChildren.slice(mid);
  const lcid = store.putCbor({ kind: 'internal', children: left });
  const rcid = store.putCbor({ kind: 'internal', children: right });
  return [[left[left.length - 1][0], lcid], [right[right.length - 1][0], rcid]];
}

export function applyMerkleBPlusMutations(
  store: BlockStore,
  rootCid: string | null,
  removedKeys: readonly string[],
  insertedItems: readonly [string, unknown][],
  options: { pageSize?: number } = {},
): string | null {
  const pageSize = options.pageSize ?? 128;
  let cur = rootCid;
  for (const k of removedKeys) {
    if (cur === null) break;
    [, cur] = bplusDeleteRec(store, cur, k);
  }
  for (const [k, v] of insertedItems) {
    if (cur === null) {
      cur = store.putCbor({ kind: 'leaf', entries: [[k, v]] });
    } else {
      const res = bplusInsertRec(store, cur, k, v, pageSize);
      if (res.length === 1) {
        cur = res[0][1];
      } else {
        cur = store.putCbor({
          kind: 'internal',
          children: res.map(([mk, cc]) => [mk, new CidLink(cc, ':cid/data-root')]),
        });
      }
    }
  }
  return cur;
}

/** Half-open range scan `[lo, hi)` over either Prolly Tree or Merkle B+ Tree. */
export function orderedTreeScanRange(
  store: BlockStore,
  rootCid: string | null,
  lo: string,
  hi: string,
  options: { profile?: OrderedMapProfile; verify?: boolean } = {},
): Array<[string, unknown]> {
  const profile = options.profile ?? DEFAULT_ORDERED_MAP_PROFILE;
  const verify = options.verify ?? true;
  assertOrderedRangeAllowed(profile);
  if (rootCid === null || compareLexUtf8(lo, hi) >= 0) return [];
  const out: Array<[string, unknown]> = [];

  const walk = (cid: string): void => {
    const node = store.getCbor<{ kind: string; entries?: Array<[string, unknown]>; children?: Array<[string, CidLink]> }>(
      cid,
      { verify },
    );
    if (node.kind === 'leaf') {
      const entries = node.entries!;
      let l = 0;
      let r = entries.length;
      while (l < r) {
        const m = (l + r) >>> 1;
        if (compareLexUtf8(entries[m][0], lo) < 0) l = m + 1;
        else r = m;
      }
      for (let i = l; i < entries.length; i++) {
        const [k, v] = entries[i];
        if (compareLexUtf8(k, hi) >= 0) break;
        out.push([k, v]);
      }
    } else {
      const children = node.children!;
      let prevMax = '';
      for (let i = 0; i < children.length; i++) {
        const [maxK, link] = children[i];
        if (i > 0 && compareLexUtf8(prevMax, hi) >= 0) break;
        if (compareLexUtf8(maxK, lo) >= 0) walk(link.cid);
        prevMax = maxK;
      }
    }
  };

  walk(rootCid);
  return out;
}

/** Exact structural Merkle/Prolly delta-sync: blocks & bytes in `rootB` absent from `rootA`. */
export function orderedTreeDiff(
  store: BlockStore,
  rootA: string | null,
  rootB: string | null,
  options: { verify?: boolean } = {},
): { deltaBlocks: number; deltaBytes: number; deltaCids: string[] } {
  const verify = options.verify ?? true;
  if (rootA === rootB || rootB === null) {
    return { deltaBlocks: 0, deltaBytes: 0, deltaCids: [] };
  }
  const seenA = new Set<string>();
  if (rootA !== null) {
    const stack = [rootA];
    while (stack.length > 0) {
      const cid = stack.pop()!;
      if (seenA.has(cid)) continue;
      seenA.add(cid);
      const node = store.getCbor<{ kind: string; children?: Array<[string, CidLink]> }>(cid, { verify });
      if (node.kind === 'internal' && node.children) {
        for (const [, link] of node.children) stack.push(link.cid);
      }
    }
  }
  const deltaCids = new Set<string>();
  let deltaBytes = 0;
  const stack = [rootB];
  while (stack.length > 0) {
    const cid = stack.pop()!;
    if (seenA.has(cid) || deltaCids.has(cid)) continue;
    deltaCids.add(cid);
    const raw = store.getBytes(cid, { verify });
    deltaBytes += raw.length;
    const node = decodeCanonicalDagCbor<{ kind: string; children?: Array<[string, CidLink]> }>(raw);
    if (node.kind === 'internal' && node.children) {
      for (const [, link] of node.children) {
        if (!seenA.has(link.cid)) stack.push(link.cid);
      }
    }
  }
  return {
    deltaBlocks: deltaCids.size,
    deltaBytes,
    deltaCids: [...deltaCids].sort(compareLexUtf8),
  };
}

export class KotobaseOrderedIndexLayout {
  readonly store: BlockStore;
  readonly rootCid: string;
  readonly treeKind: OrderedTreeKind;
  readonly indexPolicy: IndexPolicyKind;
  readonly pageSize: number;
  readonly rootMode: RootMode;
  readonly profile: OrderedMapProfile;

  constructor(
    store: BlockStore,
    rootCid: string,
    treeKind: OrderedTreeKind,
    indexPolicy: IndexPolicyKind,
    pageSize: number,
    rootMode: RootMode,
    profile: OrderedMapProfile = DEFAULT_ORDERED_MAP_PROFILE,
  ) {
    this.store = store;
    this.rootCid = rootCid;
    this.treeKind = treeKind;
    this.indexPolicy = indexPolicy;
    this.pageSize = pageSize;
    this.rootMode = rootMode;
    this.profile = profile;
  }

  static build(
    store: BlockStore,
    entities: readonly EntityRecord[],
    edges: readonly EdgeRecord[],
    options: {
      treeKind?: OrderedTreeKind;
      indexPolicy?: IndexPolicyKind;
      pageSize?: number;
      rootMode?: RootMode;
      profile?: OrderedMapProfile;
      selectiveAvetAttrs?: ReadonlySet<string>;
      refAttrs?: ReadonlySet<string>;
    } = {},
  ): KotobaseOrderedIndexLayout {
    const treeKind: OrderedTreeKind = options.treeKind ?? 'prolly';
    const indexPolicy: IndexPolicyKind = options.indexPolicy ?? 'selective';
    const pageSize = options.pageSize ?? 128;
    const rootMode: RootMode = options.rootMode ?? 'single-root';
    const profile = options.profile ?? DEFAULT_ORDERED_MAP_PROFILE;
    const avetAttrs = options.selectiveAvetAttrs ?? DEFAULT_SELECTIVE_AVET_ATTRS;
    const refAttrs = options.refAttrs ?? DEFAULT_REF_ATTRS;

    const datoms = entitiesAndEdgesToDatoms(entities, edges);
    const buildTree = (items: Array<[string, unknown]>): string | null =>
      treeKind === 'merkle-bplus'
        ? buildMerkleBPlusTree(store, items, { pageSize })
        : buildProllyTree(store, items, { targetChunk: pageSize });

    const buildIndexRoots = (dList: readonly Datom[]): Record<string, CidLink> => {
      const sortPairs = (pairs: Array<[string, unknown]>) =>
        pairs.sort((a, b) => compareLexUtf8(a[0], b[0]));

      const roots: Record<string, CidLink> = {};
      const eavt = sortPairs(dList.map((d) => [makeIndexKey('EAVT', d), datomToCborVal(d)]));
      const eRoot = buildTree(eavt);
      if (eRoot !== null) roots.EAVT = new CidLink(eRoot, ':cid/data-root');

      if (indexPolicy === 'full-4') {
        const aevt = sortPairs(dList.map((d) => [makeIndexKey('AEVT', d), datomToCborVal(d)]));
        const avet = sortPairs(dList.map((d) => [makeIndexKey('AVET', d), datomToCborVal(d)]));
        const vaet = sortPairs(
          dList.filter((d) => d.vType === 'Ref' || d.vType === 'Link').map((d) => [makeIndexKey('VAET', d), datomToCborVal(d)]),
        );
        for (const [name, items] of [['AEVT', aevt], ['AVET', avet], ['VAET', vaet]] as const) {
          const r = buildTree(items);
          if (r !== null) roots[name] = new CidLink(r, ':cid/data-root');
        }
      } else {
        const avet = sortPairs(
          dList.filter((d) => avetAttrs.has(d.a)).map((d) => [makeIndexKey('AVET', d), datomToCborVal(d)]),
        );
        const vaet = sortPairs(
          dList.filter((d) => refAttrs.has(d.a)).map((d) => [makeIndexKey('VAET', d), datomToCborVal(d)]),
        );
        for (const [name, items] of [['AVET', avet], ['VAET', vaet]] as const) {
          const r = buildTree(items);
          if (r !== null) roots[name] = new CidLink(r, ':cid/data-root');
        }
      }
      return roots;
    };

    let rootCid: string;
    if (rootMode === 'single-root') {
      rootCid = store.putCbor({
        format: 'kotoba.layout.ordered-index/v1',
        schema: 'kotoba/oac/v1',
        tree_kind: treeKind,
        index_policy: indexPolicy,
        root_mode: 'single-root',
        page_size: BigInt(pageSize),
        comparator: profile.comparator,
        bounds: profile.bounds,
        indexes: buildIndexRoots(datoms),
      }, { compress: false });
    } else {
      const eidToClass = new Map<bigint, string>();
      for (const e of entities) eidToClass.set(e.eid, e.entityClass);
      const byClass = new Map<string, Datom[]>();
      for (const d of datoms) {
        const c = eidToClass.get(d.e)!;
        let list = byClass.get(c);
        if (!list) { list = []; byClass.set(c, list); }
        list.push(d);
      }
      const shards: Record<string, CidLink> = {};
      const classBounds: Record<string, [bigint, bigint]> = {};
      for (const cname of [...byClass.keys()].sort(compareLexUtf8)) {
        const cDatoms = byClass.get(cname)!;
        let minEid = cDatoms[0].e;
        let maxEid = cDatoms[0].e;
        for (let i = 1; i < cDatoms.length; i++) {
          if (cDatoms[i].e < minEid) minEid = cDatoms[i].e;
          if (cDatoms[i].e > maxEid) maxEid = cDatoms[i].e;
        }
        classBounds[cname] = [minEid, maxEid];
        const subCid = store.putCbor({
          kind: 'index-shard',
          class: cname,
          indexes: buildIndexRoots(cDatoms),
        }, { compress: false });
        shards[cname] = new CidLink(subCid, ':cid/data-root');
      }
      rootCid = store.putCbor({
        format: 'kotoba.layout.ordered-index/v1',
        schema: 'kotoba/oac/v1',
        tree_kind: treeKind,
        index_policy: indexPolicy,
        root_mode: 'sharded-root',
        page_size: BigInt(pageSize),
        comparator: profile.comparator,
        bounds: profile.bounds,
        shards,
        shard_bounds: classBounds,
      }, { compress: false });
    }
    return new KotobaseOrderedIndexLayout(store, rootCid, treeKind, indexPolicy, pageSize, rootMode, profile);
  }

  private indexRootsFor(indexName: string, targetEid: bigint | null, verify: boolean): string[] {
    const manifest = this.store.getCbor<Record<string, unknown>>(this.rootCid, { verify });
    if (manifest.root_mode === 'single-root') {
      const indexes = manifest.indexes as Record<string, CidLink | undefined>;
      const link = indexes[indexName];
      return link ? [link.cid] : [];
    }
    const out: string[] = [];
    const shards = manifest.shards as Record<string, CidLink>;
    const bounds = manifest.shard_bounds as Record<string, [bigint, bigint]>;
    for (const cname of Object.keys(shards).sort(compareLexUtf8)) {
      const [lo, hi] = bounds[cname];
      if (targetEid !== null && (targetEid < lo || targetEid > hi)) continue;
      const sub = this.store.getCbor<{ indexes: Record<string, CidLink | undefined> }>(shards[cname].cid, { verify });
      const link = sub.indexes[indexName];
      if (link) out.push(link.cid);
    }
    return out;
  }

  pointLookup(eid: bigint, options: { verify?: boolean } = {}): { entity: EntityRecord; outEdges: Array<[string, bigint]> } | null {
    const verify = options.verify ?? true;
    const ek = encodeEidKey(eid);
    const lo = `${ek}|`;
    const hi = `${ek}}`; // '}' (0x7d) > '|' (0x7c)
    const fields: Record<string, Datom['v']> = {};
    const outEdges: Array<[string, bigint]> = [];
    let txEpoch = 1n;
    for (const root of this.indexRootsFor('EAVT', eid, verify)) {
      for (const [, val] of orderedTreeScanRange(this.store, root, lo, hi, { profile: this.profile, verify })) {
        const d = cborValToDatom(val as unknown[]);
        if (d.e !== eid) continue;
        if (d.vType === 'Ref') {
          outEdges.push([d.a, d.v as bigint]);
        } else {
          fields[d.a] = d.v;
          txEpoch = d.tx;
        }
      }
    }
    if (Object.keys(fields).length === 0) return null;
    outEdges.sort((a, b) => {
      const c = compareLexUtf8(a[0], b[0]);
      if (c !== 0) return c;
      return a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0;
    });
    const entity: EntityRecord = {
      eid,
      entityClass: fields[':kotoba/entity-class'] as string,
      name: fields[':kotoba/name'] as string,
      domain: fields[':kotoba/domain'] as string,
      relPath: fields[':kotoba/rel-path'] as string,
      byteSize: fields[':kotoba/byte-size'] as bigint,
      lineCount: fields[':kotoba/line-count'] as bigint,
      symbolCount: fields[':kotoba/symbol-count'] as bigint,
      exportCount: fields[':kotoba/export-count'] as bigint,
      commentRatio: fields[':kotoba/comment-ratio'] as ExactF64,
      isPureForm: fields[':kotoba/is-pure-form'] as boolean,
      hasExports: fields[':kotoba/has-exports'] as boolean,
      sourceCid: fields[':kotoba/source-cid'] as CidLink,
      txEpoch,
    };
    return { entity, outEdges };
  }

  /**
   * Full EAVT scan: every entity (including optional domain fields) and every outgoing edge, in
   * eid order. Used to replay a compacted base pack before merging delta packs (AWAI-4499).
   */
  scanAll(options: { verify?: boolean } = {}): { entities: EntityRecord[]; edges: EdgeRecord[] } {
    assertOrderedRangeAllowed(this.profile);
    const verify = options.verify ?? true;
    const byEid = new Map<bigint, { fields: Record<string, Datom['v']>; tx: bigint }>();
    const edges: EdgeRecord[] = [];
    for (const root of this.indexRootsFor('EAVT', null, verify)) {
      // EAVT keys start with the `I<16 hex>` eid key, so ['I', 'J') covers every datom.
      for (const [, val] of orderedTreeScanRange(this.store, root, 'I', 'J', { profile: this.profile, verify })) {
        const d = cborValToDatom(val as unknown[]);
        if (d.vType === 'Ref') {
          edges.push({ srcEid: d.e, relKind: d.a, dstEid: d.v as bigint });
          continue;
        }
        let rec = byEid.get(d.e);
        if (!rec) {
          rec = { fields: {}, tx: 1n };
          byEid.set(d.e, rec);
        }
        rec.fields[d.a] = d.v;
        rec.tx = d.tx;
      }
    }
    const optional = (fields: Record<string, Datom['v']>, attr: string) =>
      Object.prototype.hasOwnProperty.call(fields, attr) ? fields[attr] : undefined;
    const entities: EntityRecord[] = [...byEid.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([eid, { fields, tx }]) => {
        const entity: Record<string, unknown> = {
          eid,
          entityClass: fields[':kotoba/entity-class'] as string,
          name: fields[':kotoba/name'] as string,
          domain: fields[':kotoba/domain'] as string,
          relPath: fields[':kotoba/rel-path'] as string,
          byteSize: fields[':kotoba/byte-size'] as bigint,
          lineCount: fields[':kotoba/line-count'] as bigint,
          symbolCount: fields[':kotoba/symbol-count'] as bigint,
          exportCount: fields[':kotoba/export-count'] as bigint,
          commentRatio: fields[':kotoba/comment-ratio'] as ExactF64,
          isPureForm: fields[':kotoba/is-pure-form'] as boolean,
          hasExports: fields[':kotoba/has-exports'] as boolean,
          sourceCid: fields[':kotoba/source-cid'] as CidLink,
          txEpoch: tx,
        };
        for (const [attr, key] of [
          [':kotoba/entity-key', 'entityKey'],
          [':kotoba/country-iso2', 'countryIso2'],
          [':kotoba/external-id', 'externalId'],
          [':kotoba/parent-key', 'parentKey'],
          [':kotoba/cofog-code', 'cofogCode'],
          [':kotoba/numeric-value', 'numericValue'],
        ] as const) {
          const v = optional(fields, attr);
          if (v !== undefined) entity[key] = v;
        }
        return entity as unknown as EntityRecord;
      });
    edges.sort((a, b) => {
      if (a.srcEid !== b.srcEid) return a.srcEid < b.srcEid ? -1 : 1;
      const rk = compareLexUtf8(a.relKind, b.relKind);
      if (rk !== 0) return rk;
      return a.dstEid < b.dstEid ? -1 : a.dstEid > b.dstEid ? 1 : 0;
    });
    return { entities, edges };
  }

  rangeScanByteSize(lo: bigint, hi: bigint, options: { verify?: boolean } = {}): ByteSizeScanHit[] {
    assertOrderedRangeAllowed(this.profile);
    const verify = options.verify ?? true;
    const ak = escapeLexStr(':kotoba/byte-size');
    const kLo = `${ak}|${encodeI64Key(lo)}|`;
    const kHi = `${ak}|${encodeI64Key(hi)}|`;
    const out: ByteSizeScanHit[] = [];
    for (const root of this.indexRootsFor('AVET', null, verify)) {
      for (const [, val] of orderedTreeScanRange(this.store, root, kLo, kHi, { profile: this.profile, verify })) {
        const d = cborValToDatom(val as unknown[]);
        out.push({ byteSize: d.v as bigint, eid: d.e });
      }
    }
    out.sort((a, b) => (a.byteSize !== b.byteSize ? (a.byteSize < b.byteSize ? -1 : 1) : (a.eid < b.eid ? -1 : a.eid > b.eid ? 1 : 0)));
    return out;
  }

  projectColumns(options: { verify?: boolean } = {}): ProjectedRow[] {
    const verify = options.verify ?? true;
    const wanted = new Set([':kotoba/name', ':kotoba/byte-size', ':kotoba/comment-ratio', ':kotoba/is-pure-form', ':kotoba/source-cid']);
    const byEid = new Map<bigint, Record<string, Datom['v']>>();
    for (const root of this.indexRootsFor('EAVT', null, verify)) {
      for (const [, val] of orderedTreeScanRange(this.store, root, '', '\uffff', { profile: this.profile, verify })) {
        const d = cborValToDatom(val as unknown[]);
        if (!wanted.has(d.a)) continue;
        let rec = byEid.get(d.e);
        if (!rec) { rec = {}; byEid.set(d.e, rec); }
        rec[d.a] = d.v;
      }
    }
    const eids = [...byEid.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return eids.map((eid) => {
      const f = byEid.get(eid)!;
      return {
        eid,
        name: f[':kotoba/name'] as string,
        byteSize: f[':kotoba/byte-size'] as bigint,
        commentRatio: f[':kotoba/comment-ratio'] as ExactF64,
        isPureForm: f[':kotoba/is-pure-form'] as boolean,
        sourceCid: (f[':kotoba/source-cid'] as CidLink).cid,
      };
    });
  }

  traverse2Hop(startEid: bigint, relKind = ':kotoba/requires', options: { verify?: boolean } = {}): bigint[] {
    const verify = options.verify ?? true;
    const ak = escapeLexStr(relKind);
    const outEdges = (eid: bigint): bigint[] => {
      const ek = encodeEidKey(eid);
      const lo = `${ek}|${ak}|`;
      const hi = `${ek}|${ak}}`;
      const targets: bigint[] = [];
      for (const root of this.indexRootsFor('EAVT', eid, verify)) {
        for (const [, val] of orderedTreeScanRange(this.store, root, lo, hi, { profile: this.profile, verify })) {
          const d = cborValToDatom(val as unknown[]);
          targets.push(d.v as bigint);
        }
      }
      return targets;
    };
    const hop1 = outEdges(startEid);
    const reached = new Set<bigint>(hop1);
    for (const mid of hop1) {
      for (const dst of outEdges(mid)) {
        if (dst !== startEid) reached.add(dst);
      }
    }
    return [...reached].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }
}

// ── Adoption Threshold Profile Selector (KOTOBA-984 ADR §2.4.3) ──────────────

export interface SnapshotWorkloadHints {
  entityCount: number;
  estimatedBlockCount?: number;
  maxInDegree?: number;
  projectionRatio?: number;
  traversalRatio?: number;
  hasClassEidRouting?: boolean;
}

export interface SnapshotV2Profile {
  useCarV2: boolean;
  includeProllySelective: true;
  prollyPageSize: number;
  includeColumnDag: boolean;
  columnPageSize: number;
  includePagedCsr: boolean;
  csrPageSize: number;
  rootMode: RootMode;
}

/** Select physical layout profile strictly per KOTOBA-984 ADR §2.4.3 measured thresholds. */
export function selectSnapshotV2Profile(hints: SnapshotWorkloadHints): SnapshotV2Profile {
  const estBlocks = hints.estimatedBlockCount ?? Math.max(1, Math.ceil(hints.entityCount / 8));
  const useCarV2 = estBlocks >= 64;
  const includeColumnDag = hints.entityCount >= 1_000 || (hints.projectionRatio ?? 0) >= 0.15;
  const includePagedCsr = (hints.traversalRatio ?? 0) >= 0.20 || (hints.maxInDegree ?? 0) >= 50;
  const rootMode: RootMode =
    hints.entityCount >= 10_000 && hints.hasClassEidRouting === true ? 'sharded-root' : 'single-root';
  return {
    useCarV2,
    includeProllySelective: true,
    prollyPageSize: 128,
    includeColumnDag,
    columnPageSize: hints.entityCount >= 10_000 ? 512 : 128,
    includePagedCsr,
    csrPageSize: 512,
    rootMode,
  };
}

// ── Snapshot v2 Manifest (`yataverse.ontology.snapshot/v2`) ──────────────────

export interface SnapshotV2ViewDescriptor {
  root: CidLink;
  format: string;
  pageSize: bigint;
  rootMode: RootMode;
  indexPolicy?: IndexPolicyKind;
  comparator?: ':lexicographic-utf8' | ':opaque-unordered';
}

export interface SnapshotV2Manifest {
  schema: typeof SNAPSHOT_V2_SCHEMA;
  adlVersion: bigint;
  oacSchemaVersion: 'kotoba/oac/v1';
  oacSchemaCid: CidLink;
  rootMode: RootMode;
  lossDeclarations: Array<{
    code: string;
    source_construct: string;
    target_surface: string;
    description: string;
  }>;
  views: {
    prollySelective: SnapshotV2ViewDescriptor;
    columnDag?: SnapshotV2ViewDescriptor;
    pagedCsr?: SnapshotV2ViewDescriptor;
  };
  packing: {
    format: 'carv2';
    indexCodec: bigint;
    dataOffset: bigint;
  };
  stats: {
    entityCount: bigint;
    edgeCount: bigint;
    factCount: bigint;
    maxInDegree: bigint;
    blockCount: bigint;
  };
  encryption: {
    mode: 'none' | 'per-page-aead-aes-256-gcm';
    convergentForbidden: true;
    nonceBits: bigint;
    aadSchema: typeof SNAPSHOT_V2_PAGE_AAD_SCHEMA;
  };
  compression?: {
    mode: 'per-page-zstd';
    envelopeSchema: typeof COMPRESSED_PAGE_ENVELOPE_SCHEMA;
    alg: 'zstd';
    savingsThresholdNumerator: bigint;
    savingsThresholdDenominator: bigint;
    compressedBlockCount: bigint;
    rawBytesBeforeCompression: bigint;
    storedBytesAfterCompression: bigint;
  };
}

export interface WriteSnapshotV2Options {
  oacSchemaCid: CidLink;
  entities: readonly EntityRecord[];
  edges: readonly EdgeRecord[];
  lossDeclarations?: readonly LossDeclaration[];
  profile?: Partial<SnapshotV2Profile>;
  workloadHints?: Partial<SnapshotWorkloadHints>;
  orderedMapProfile?: OrderedMapProfile;
  encryptionMode?: 'none' | 'per-page-aead-aes-256-gcm';
  /** Optional per-page Zstd compression (Column DAG chunks, Prolly leaves/internals, CSR pages). */
  compression?: PageCompressionOptions;
  /** Optional CARv2 multihash allowlist (default SHA-256 only). */
  multihash?: MultihashOptions;
  /** Emit optional Row Group pruning metadata (`classSet`, `domainSet`, `nameTrigramBloom`, `externalIdBloom`). */
  includeRowGroupPruningMetadata?: boolean;
  /** Write optional native 6 unified domain attribute columns in Column DAG Row Groups. */
  includeDomainColumns?: boolean;
  /** Compact Bloom filter byte size when `includeRowGroupPruningMetadata` is enabled (default 32 = 256-bit). */
  bloomBytes?: number;
}

export interface WrittenSnapshotV2 {
  manifestCid: string;
  manifest: SnapshotV2Manifest;
  carv2: PackedCarV2;
  store: BlockStore;
  profile: SnapshotV2Profile;
}

function computeMaxInDegree(edges: readonly EdgeRecord[]): number {
  const deg = new Map<bigint, number>();
  let max = 0;
  for (const ed of edges) {
    const next = (deg.get(ed.dstEid) ?? 0) + 1;
    deg.set(ed.dstEid, next);
    if (next > max) max = next;
  }
  return max;
}

export function writeSnapshotV2(options: WriteSnapshotV2Options): WrittenSnapshotV2 {
  if (!(options.oacSchemaCid instanceof CidLink) || options.oacSchemaCid.kind !== ':cid/ontology') {
    throw new SnapshotV2Error(
      ':oac/cid-kind-conflation',
      `oacSchemaCid must be a CidLink with kind :cid/ontology`,
    );
  }
  if (
    options.compression !== undefined &&
    options.encryptionMode === 'per-page-aead-aes-256-gcm' &&
    !options.compression.allowWithEncryption
  ) {
    throw new SnapshotV2Error(
      ':snapshot-v2/compression-with-encryption-forbidden',
      'per-page compression is disabled by default for encrypted snapshots (CRIME/BREACH); set allowWithEncryption: true to opt in explicitly',
    );
  }
  if (options.compression !== undefined && typeof options.compression.compress !== 'function') {
    throw new SnapshotV2Error(
      ':snapshot-v2/missing-compressor',
      'WriteSnapshotV2Options.compression.compress is required when compression is enabled',
    );
  }
  const maxInDegree = computeMaxInDegree(options.edges);
  const autoProfile = selectSnapshotV2Profile({
    entityCount: options.entities.length,
    maxInDegree,
    ...options.workloadHints,
  });
  const profile: SnapshotV2Profile = {
    ...autoProfile,
    ...options.profile,
    includeProllySelective: true,
  };
  const orderedProfile = options.orderedMapProfile ?? DEFAULT_ORDERED_MAP_PROFILE;
  const store = new BlockStore({
    compression: options.compression,
    multihash: options.multihash,
  });

  const prolly = KotobaseOrderedIndexLayout.build(store, options.entities, options.edges, {
    treeKind: 'prolly',
    indexPolicy: 'selective',
    pageSize: profile.prollyPageSize,
    rootMode: profile.rootMode,
    profile: orderedProfile,
  });

  const views: SnapshotV2Manifest['views'] = {
    prollySelective: {
      root: new CidLink(prolly.rootCid, ':cid/data-root'),
      format: 'kotoba.layout.ordered-index/v1',
      pageSize: BigInt(profile.prollyPageSize),
      rootMode: profile.rootMode,
      indexPolicy: 'selective',
      comparator: orderedProfile.comparator,
    },
  };

  if (profile.includeColumnDag) {
    const allowPruningMetadata =
      options.includeRowGroupPruningMetadata === true &&
      options.encryptionMode !== 'per-page-aead-aes-256-gcm' &&
      orderedProfile.comparator !== ':opaque-unordered';
    const col = ColumnDagLayout.build(store, options.entities, options.edges, {
      pageSize: profile.columnPageSize,
      rootMode: profile.rootMode,
      includePruningMetadata: allowPruningMetadata,
      includeDomainColumns: options.includeDomainColumns,
      bloomBytes: options.bloomBytes,
    });
    views.columnDag = {
      root: new CidLink(col.rootCid, ':cid/data-root'),
      format: 'kotoba.layout.column-dag/v1',
      pageSize: BigInt(profile.columnPageSize),
      rootMode: profile.rootMode,
    };
  }

  if (profile.includePagedCsr) {
    const csr = PagedCsrLayout.build(store, options.entities, options.edges, {
      pageSize: profile.csrPageSize,
      rootMode: profile.rootMode,
    });
    views.pagedCsr = {
      root: new CidLink(csr.rootCid, ':cid/data-root'),
      format: 'kotoba.layout.paged-csr/v1',
      pageSize: BigInt(profile.csrPageSize),
      rootMode: profile.rootMode,
    };
  }

  const factCount = BigInt(options.entities.length * 12 + options.edges.length);
  const lossDeclWire = (options.lossDeclarations ?? []).map((ld) => ({
    code: ld.code,
    source_construct: ld.sourceConstruct,
    target_surface: ld.targetSurface,
    description: ld.description,
  }));

  const manifest: SnapshotV2Manifest = {
    schema: SNAPSHOT_V2_SCHEMA,
    adlVersion: SNAPSHOT_V2_ADL_VERSION,
    oacSchemaVersion: 'kotoba/oac/v1',
    oacSchemaCid: options.oacSchemaCid,
    rootMode: profile.rootMode,
    lossDeclarations: lossDeclWire,
    views,
    packing: {
      format: 'carv2',
      indexCodec: BigInt(CARV2_INDEX_MULTIHASH_SORTED),
      dataOffset: BigInt(CARV2_DATA_OFFSET),
    },
    stats: {
      entityCount: BigInt(options.entities.length),
      edgeCount: BigInt(options.edges.length),
      factCount,
      maxInDegree: BigInt(maxInDegree),
      blockCount: BigInt(store.totalBlockCount + 1),
    },
    encryption: {
      mode: options.encryptionMode ?? 'none',
      convergentForbidden: true,
      nonceBits: 96n,
      aadSchema: SNAPSHOT_V2_PAGE_AAD_SCHEMA,
    },
  };

  if (options.compression !== undefined) {
    manifest.compression = {
      mode: 'per-page-zstd',
      envelopeSchema: COMPRESSED_PAGE_ENVELOPE_SCHEMA,
      alg: 'zstd',
      savingsThresholdNumerator: BigInt(COMPRESSION_SAVINGS_NUMERATOR),
      savingsThresholdDenominator: BigInt(COMPRESSION_SAVINGS_DENOMINATOR),
      compressedBlockCount: BigInt(store.compressedBlocksWritten),
      rawBytesBeforeCompression: BigInt(store.uncompressedBytesSubmitted),
      storedBytesAfterCompression: BigInt(store.storedPageBytes),
    };
  }

  const manifestCid = store.putCbor(manifest, { compress: false });
  const carv2 = packCarV2([manifestCid], store.orderedBlocks(), {
    includeIndex: true,
    allowBlake3: options.multihash?.allowBlake3,
    allowedMultihashes: options.multihash?.allowedMultihashes,
  });

  return { manifestCid, manifest, carv2, store, profile };
}

// ── Snapshot v2 Lazy Partial-Range Reader ────────────────────────────────────

export function validateSnapshotV2Manifest(raw: unknown): SnapshotV2Manifest {
  if (!raw || typeof raw !== 'object') {
    throw new SnapshotV2Error(':snapshot-v2/invalid-manifest', 'manifest must be a DAG-CBOR map');
  }
  const m = raw as Record<string, unknown>;
  if (m.schema !== SNAPSHOT_V2_SCHEMA) {
    throw new SnapshotV2Error(':snapshot-v2/invalid-manifest', `expected schema ${SNAPSHOT_V2_SCHEMA}, got ${String(m.schema)}`);
  }
  if (m.adlVersion !== SNAPSHOT_V2_ADL_VERSION) {
    throw new SnapshotV2Error(
      ':snapshot-v2/unsupported-adl-version',
      `unsupported adlVersion ${String(m.adlVersion)} (expected ${SNAPSHOT_V2_ADL_VERSION.toString()})`,
    );
  }
  if (m.oacSchemaVersion !== 'kotoba/oac/v1' || !(m.oacSchemaCid instanceof CidLink)) {
    throw new SnapshotV2Error(':snapshot-v2/invalid-manifest', 'missing oacSchemaVersion or oacSchemaCid');
  }
  const packing = m.packing as Record<string, unknown> | undefined;
  if (
    !packing ||
    packing.format !== 'carv2' ||
    packing.indexCodec !== BigInt(CARV2_INDEX_MULTIHASH_SORTED) ||
    packing.dataOffset !== BigInt(CARV2_DATA_OFFSET)
  ) {
    throw new SnapshotV2Error(':snapshot-v2/invalid-manifest', 'invalid CARv2 0x0401 packing descriptor');
  }
  const views = m.views as Record<string, unknown> | undefined;
  if (!views || !views.prollySelective) {
    throw new SnapshotV2Error(':snapshot-v2/invalid-manifest', 'missing required views.prollySelective');
  }
  if (m.compression !== undefined) {
    const comp = m.compression as Record<string, unknown>;
    if (
      !comp ||
      typeof comp !== 'object' ||
      comp.mode !== 'per-page-zstd' ||
      comp.alg !== 'zstd' ||
      comp.envelopeSchema !== COMPRESSED_PAGE_ENVELOPE_SCHEMA
    ) {
      throw new SnapshotV2Error(':snapshot-v2/invalid-manifest', 'invalid compression descriptor in snapshot manifest');
    }
  }
  return raw as SnapshotV2Manifest;
}

export interface OpenSnapshotV2Options extends CarV2ReadOptions {
  readonly cacheBackedReads?: boolean;
  readonly compression?: PageCompressionOptions;
}

export class SnapshotV2Reader {
  readonly carv2: CarV2Reader;
  readonly store: BlockStore;
  readonly manifestCid: string;
  readonly manifest: SnapshotV2Manifest;
  readonly prolly: KotobaseOrderedIndexLayout;
  readonly columnDag: ColumnDagLayout | null;
  readonly pagedCsr: PagedCsrLayout | null;

  constructor(source: Uint8Array | SyncRangeReader, options: OpenSnapshotV2Options = {}) {
    const mhOpts: MultihashOptions | undefined =
      options.allowBlake3 !== undefined || options.allowedMultihashes !== undefined
        ? { allowBlake3: options.allowBlake3, allowedMultihashes: options.allowedMultihashes }
        : undefined;
    this.carv2 = new CarV2Reader(source, options);
    this.store = BlockStore.fromCarV2(this.carv2, {
      cacheBackedReads: options.cacheBackedReads ?? false,
      compression: options.compression,
      multihash: mhOpts,
    });
    this.manifestCid = this.carv2.roots[0];
    const rawManifest = this.store.getCbor(this.manifestCid, { verify: true });
    this.manifest = validateSnapshotV2Manifest(rawManifest);

    const pv = this.manifest.views.prollySelective;
    const comparator = pv.comparator ?? ':lexicographic-utf8';
    this.prolly = new KotobaseOrderedIndexLayout(
      this.store,
      pv.root.cid,
      'prolly',
      pv.indexPolicy ?? 'selective',
      Number(pv.pageSize),
      pv.rootMode,
      { ...DEFAULT_ORDERED_MAP_PROFILE, comparator },
    );
    this.columnDag = this.manifest.views.columnDag
      ? new ColumnDagLayout(
          this.store,
          this.manifest.views.columnDag.root.cid,
          Number(this.manifest.views.columnDag.pageSize),
          this.manifest.views.columnDag.rootMode,
        )
      : null;
    this.pagedCsr = this.manifest.views.pagedCsr
      ? new PagedCsrLayout(
          this.store,
          this.manifest.views.pagedCsr.root.cid,
          Number(this.manifest.views.pagedCsr.pageSize),
          this.manifest.views.pagedCsr.rootMode,
        )
      : null;
  }

  resetReadStats(): void {
    this.store.resetReadCounters();
  }

  readStats(): { blocksRead: number; bytesRead: number; cidVerifications: number; rangeReadCalls: number; carBytesRead: number } {
    return {
      blocksRead: this.store.blocksRead,
      bytesRead: this.store.bytesRead,
      cidVerifications: this.store.cidVerifications,
      rangeReadCalls: this.carv2.readCalls,
      carBytesRead: this.carv2.bytesRead,
    };
  }

  pointLookup(eid: bigint, options: { verify?: boolean } = {}) {
    return this.prolly.pointLookup(eid, options);
  }

  rangeScanByteSize(lo: bigint, hi: bigint, options: { verify?: boolean; preferColumnZoneMap?: boolean } = {}) {
    if (options.preferColumnZoneMap && this.columnDag) {
      return this.columnDag.rangeScanByteSize(lo, hi, options).hits;
    }
    return this.prolly.rangeScanByteSize(lo, hi, options);
  }

  projectColumns(options: { verify?: boolean } = {}): ProjectedRow[] {
    if (this.columnDag) return this.columnDag.projectColumns(options);
    return this.prolly.projectColumns(options);
  }

  traverse2Hop(startEid: bigint, relKind = ':kotoba/requires', options: { verify?: boolean; useHandles?: boolean } = {}): bigint[] {
    if (this.pagedCsr) return this.pagedCsr.traverse2Hop(startEid, relKind, options);
    return this.prolly.traverse2Hop(startEid, relKind, options);
  }

  private fullScan: { entities: EntityRecord[]; edges: EdgeRecord[] } | null = null;

  /** Every entity in the pack, in eid order (verified EAVT scan, cached per reader). */
  scanEntities(options: { verify?: boolean } = {}): EntityRecord[] {
    this.fullScan ??= this.prolly.scanAll(options);
    return this.fullScan.entities;
  }

  /** Every edge in the pack, sorted by (srcEid, relKind, dstEid). */
  scanEdges(options: { verify?: boolean } = {}): EdgeRecord[] {
    this.fullScan ??= this.prolly.scanAll(options);
    return this.fullScan.edges;
  }
}

export function openSnapshotV2(
  source: Uint8Array | SyncRangeReader,
  options: OpenSnapshotV2Options = {},
): SnapshotV2Reader {
  return new SnapshotV2Reader(source, options);
}

// ── Per-Page AEAD Encryption (AES-256-GCM, non-convergent random 96-bit IV) ──

export interface SnapshotPageAadContext {
  snapshotEpoch: bigint;
  viewKind: 'prolly-selective' | 'column-dag' | 'paged-csr';
  pageIndex: bigint;
  plaintextCid: string;
}

export interface EncryptedSnapshotPage {
  algorithm: 'AES-256-GCM';
  nonce: Uint8Array; // 12 random bytes (NEVER derived from plaintext — zero convergent encryption)
  aad: Uint8Array;
  ciphertext: Uint8Array;
}

export function buildSnapshotPageAad(ctx: SnapshotPageAadContext): Uint8Array {
  return encodeCanonicalDagCbor({
    schema: SNAPSHOT_V2_PAGE_AAD_SCHEMA,
    snapshot_epoch: ctx.snapshotEpoch,
    view_kind: ctx.viewKind,
    page_index: ctx.pageIndex,
    plaintext_cid: new CidLink(ctx.plaintextCid, ':cid/value'),
  });
}

/** Encrypt a single snapshot page with AES-256-GCM using a fresh random 96-bit nonce + canonical AAD. */
export async function encryptSnapshotPageAead(
  keyBytes32: Uint8Array,
  plaintext: Uint8Array,
  ctx: SnapshotPageAadContext,
): Promise<EncryptedSnapshotPage> {
  if (keyBytes32.length !== 32) {
    throw new SnapshotV2Error(':snapshot-v2/invalid-key', 'AES-256-GCM requires a 32-byte key');
  }
  verifyBlock(ctx.plaintextCid, plaintext);
  const nonce = new Uint8Array(12);
  globalThis.crypto.getRandomValues(nonce);
  const aad = buildSnapshotPageAad(ctx);
  const key = await globalThis.crypto.subtle.importKey('raw', keyBytes32, { name: 'AES-GCM' }, false, ['encrypt']);
  const ctBuf = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, additionalData: aad, tagLength: 128 },
    key,
    plaintext,
  );
  return {
    algorithm: 'AES-256-GCM',
    nonce,
    aad,
    ciphertext: new Uint8Array(ctBuf),
  };
}

/** Decrypt and verify both AEAD tag and plaintext SHA-256 CID (fail-closed on any bit flip or swap). */
export async function decryptSnapshotPageAead(
  keyBytes32: Uint8Array,
  page: EncryptedSnapshotPage,
  expectedCtx: SnapshotPageAadContext,
): Promise<Uint8Array> {
  if (keyBytes32.length !== 32) {
    throw new SnapshotV2Error(':snapshot-v2/invalid-key', 'AES-256-GCM requires a 32-byte key');
  }
  const expectedAad = buildSnapshotPageAad(expectedCtx);
  const key = await globalThis.crypto.subtle.importKey('raw', keyBytes32, { name: 'AES-GCM' }, false, ['decrypt']);
  let plainBuf: ArrayBuffer;
  try {
    plainBuf = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: page.nonce, additionalData: expectedAad, tagLength: 128 },
      key,
      page.ciphertext,
    );
  } catch {
    throw new SnapshotV2Error(':snapshot-v2/aead-auth-failed', 'per-page AEAD authentication failed');
  }
  const plaintext = new Uint8Array(plainBuf);
  verifyBlock(expectedCtx.plaintextCid, plaintext);
  return plaintext;
}
