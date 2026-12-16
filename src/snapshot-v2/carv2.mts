// Pure runtime-neutral CARv2 encoder and indexed/range reader with
// MultihashIndexSorted (multicodec 0x0401, data-offset = 51).
//
// Matches KOTOBA-984 `ipld_codec.py`, `lang/compat/ipld/car/v2.kotoba`, and
// `lang/compat/ipld/car/index.kotoba` byte-for-byte.
//
// Security invariants:
// - CIDv1-only: CIDv0 strings or frames fail closed with `:car/cidv0-rejected`.
// - Index is an UNTRUSTED transport hint (`:carv2-role :indexed-transport-not-authority`):
//   every read frame validates the embedded CID against the requested CID and verifies
//   the SHA-256 digest of the payload bytes before returning.
// - Zero Node-only imports: works over in-memory bytes, HTTP/R2 Range readers, or thin
//   host `pread` adapters via `SyncRangeReader` / `AsyncRangeReader`.

import {
  CidLink,
  MH_BLAKE3,
  MH_SHA2_256,
  SnapshotV2Error,
  cidToBytes,
  compareBytes,
  concatBytes,
  decodeCanonicalDagCbor,
  decodeUvarint,
  encodeCanonicalDagCbor,
  encodeUvarint,
  parseCidBytes,
  resolveAllowedMultihashes,
  verifyBlock,
  type MultihashOptions,
} from './codec.mts';

export const CARV2_INDEX_MULTIHASH_SORTED = 0x0401;
export const DEFAULT_MAX_INDEX_RECORDS = 1_000_000;
const MAX_INDEX_MULTIHASH_CODES = 16;
const DIGEST_BYTE_LEN_256 = 32;
const INDEX_RECORD_WIDTH_256 = DIGEST_BYTE_LEN_256 + 8; // 40

export interface CarV2IndexOptions extends MultihashOptions {
  /** Upper bound on total decoded records across all multihash buckets. Default: `1_000_000`. */
  readonly maxRecords?: number;
}

export interface PackCarV2Options extends MultihashOptions {
  readonly includeIndex?: boolean;
  readonly verifyInputBlocks?: boolean;
}

export interface CarV2ReadOptions extends CarV2IndexOptions {}
export const CARV2_PRAGMA = Uint8Array.from([
  0x0a, 0xa1, 0x67, 0x76, 0x65, 0x72, 0x73, 0x69, 0x6f, 0x6e, 0x02,
]);
export const CARV2_HEADER_LEN = 40;
export const CARV2_DATA_OFFSET = CARV2_PRAGMA.length + CARV2_HEADER_LEN; // 51

export interface CarV2Entry {
  cid: string;
  payloadOffset: number;
  fileOffset: number;
  frameLength: number;
  blockOffset: number;
  blockLength: number;
}

export interface PackedCarV2 {
  archiveBytes: Uint8Array;
  entries: CarV2Entry[];
  dataOffset: number;
  dataSize: number;
  indexOffset: number;
  indexSize: number;
}

export interface SyncRangeReader {
  readonly size: number;
  readRangeSync(offset: number, length: number): Uint8Array;
}

export interface AsyncRangeReader {
  readonly size: number;
  readRange(offset: number, length: number): Promise<Uint8Array>;
}

/** In-memory RangeReader with exact read-call and byte instrumentation. */
export class MemoryRangeReader implements SyncRangeReader, AsyncRangeReader {
  private readonly bytes: Uint8Array;
  readCalls = 0;
  bytesRead = 0;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  get size(): number {
    return this.bytes.length;
  }

  resetStats(): void {
    this.readCalls = 0;
    this.bytesRead = 0;
  }

  readRangeSync(offset: number, length: number): Uint8Array {
    if (offset < 0 || length < 0 || offset > this.bytes.length) {
      throw new SnapshotV2Error(':car/range-out-of-bounds', `range [${offset}, +${length}) exceeds ${this.bytes.length}`);
    }
    const end = Math.min(this.bytes.length, offset + length);
    const slice = this.bytes.subarray(offset, end);
    this.readCalls += 1;
    this.bytesRead += slice.length;
    return slice;
  }

  async readRange(offset: number, length: number): Promise<Uint8Array> {
    return this.readRangeSync(offset, length);
  }
}

// ── MultihashIndexSorted (0x0401) ────────────────────────────────────────────

interface DigestOffsetRecord {
  digest: Uint8Array;
  offset: number;
}

/**
 * Encode CARv2 MultihashIndexSorted (0x0401).
 *
 * By default (`allowBlake3: false`), strictly SHA-256 (`0x12`) only matching KOTOBA-984
 * byte-for-byte and failing closed with `:carv2/blake3-index-forbidden` on BLAKE3 CIDs.
 * When `{ allowBlake3: true }` (or explicit `allowedMultihashes`) is provided, emits
 * canonical ascending multihash code buckets (`0x12` before `0x1e`).
 */
export function encodeMultihashIndexSorted(
  entries: readonly { cid: string; payloadOffset: number }[],
  options?: MultihashOptions,
): Uint8Array {
  const allowed = resolveAllowedMultihashes(options);
  if (entries.length === 0) {
    throw new SnapshotV2Error(':car/empty-index', 'cannot encode empty 0x0401 multihash index');
  }
  const byCode = new Map<number, DigestOffsetRecord[]>();
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!Number.isInteger(entry.payloadOffset) || entry.payloadOffset < 0) {
      throw new SnapshotV2Error(
        ':car/invalid-index-offset',
        `invalid payloadOffset ${String(entry.payloadOffset)} at entry ${i}`,
      );
    }
    const raw = cidToBytes(entry.cid);
    const parsed = parseCidBytes(raw, 0);
    if (parsed.nextOffset !== raw.length) {
      throw new SnapshotV2Error(':cid/trailing-bytes', `trailing bytes in CID ${entry.cid}`);
    }
    if (!allowed.has(parsed.mhCode)) {
      if (parsed.mhCode === MH_BLAKE3 || (!options?.allowBlake3 && !options?.allowedMultihashes)) {
        throw new SnapshotV2Error(
          ':carv2/blake3-index-forbidden',
          `non-sha256 multihash 0x${parsed.mhCode.toString(16)} in 0x0401 index`,
        );
      }
      throw new SnapshotV2Error(
        ':car/unsupported-index',
        `multihash 0x${parsed.mhCode.toString(16)} not allowed in 0x0401 index`,
      );
    }
    if (parsed.digest.length !== DIGEST_BYTE_LEN_256) {
      throw new SnapshotV2Error(
        ':car/invalid-index-width',
        `expected ${DIGEST_BYTE_LEN_256}-byte digest for 0x${parsed.mhCode.toString(16)}, got ${parsed.digest.length}`,
      );
    }
    let list = byCode.get(parsed.mhCode);
    if (!list) {
      list = [];
      byCode.set(parsed.mhCode, list);
    }
    list.push({ digest: parsed.digest, offset: entry.payloadOffset });
  }

  const parts: Uint8Array[] = [];
  parts.push(encodeUvarint(CARV2_INDEX_MULTIHASH_SORTED));
  const codes = [...byCode.keys()].sort((a, b) => a - b);

  const countBuf = new Uint8Array(4);
  new DataView(countBuf.buffer).setUint32(0, codes.length, true);
  parts.push(countBuf);

  for (const code of codes) {
    const recs = byCode.get(code)!;
    const byWidth = new Map<number, DigestOffsetRecord[]>();
    for (const rec of recs) {
      const width = rec.digest.length + 8;
      let group = byWidth.get(width);
      if (!group) {
        group = [];
        byWidth.set(width, group);
      }
      group.push(rec);
    }
    const widths = [...byWidth.keys()].sort((a, b) => a - b);
    const groupHead = new Uint8Array(12);
    const gdv = new DataView(groupHead.buffer);
    gdv.setBigUint64(0, BigInt(code), true);
    gdv.setUint32(8, widths.length, true);
    parts.push(groupHead);

    for (const width of widths) {
      const ws = byWidth.get(width)!;
      ws.sort((a, b) => {
        const cmp = compareBytes(a.digest, b.digest);
        return cmp !== 0 ? cmp : a.offset - b.offset;
      });
      const runLen = width * ws.length;
      const widthHead = new Uint8Array(12);
      const wdv = new DataView(widthHead.buffer);
      wdv.setUint32(0, width, true);
      wdv.setBigUint64(4, BigInt(runLen), true);
      parts.push(widthHead);

      const table = new Uint8Array(runLen);
      const tdv = new DataView(table.buffer);
      for (let i = 0; i < ws.length; i++) {
        const base = i * width;
        table.set(ws[i].digest, base);
        tdv.setBigUint64(base + ws[i].digest.length, BigInt(ws[i].offset), true);
      }
      parts.push(table);
    }
  }
  return concatBytes(parts);
}

export interface DecodedMultihashBucket {
  readonly mhCode: number;
  readonly digestLength: number;
  readonly recordWidth: number;
  readonly recordCount: number;
  readonly sortedTable: Uint8Array;
}

export interface DecodedMultihashIndex {
  readonly buckets: readonly DecodedMultihashBucket[];
  readonly byCode: ReadonlyMap<number, DecodedMultihashBucket>;
  readonly totalRecordCount: number;
  readonly recordWidth: number;
  readonly recordCount: number;
  readonly sortedTable: Uint8Array;
}

export function decodeMultihashIndexSorted(
  idx: Uint8Array,
  options?: CarV2IndexOptions,
): DecodedMultihashIndex {
  const allowed = resolveAllowedMultihashes(options);
  const maxRecords = options?.maxRecords ?? DEFAULT_MAX_INDEX_RECORDS;
  if (!Number.isInteger(maxRecords) || maxRecords < 0) {
    throw new SnapshotV2Error(':car/invalid-index-options', `invalid maxRecords: ${String(maxRecords)}`);
  }

  const codec = decodeUvarint(idx, 0);
  if (codec.value !== CARV2_INDEX_MULTIHASH_SORTED) {
    throw new SnapshotV2Error(
      ':car/unsupported-index',
      `expected 0x0401, got 0x${codec.value.toString(16)}`,
    );
  }
  let pos = codec.nextOffset;
  if (pos + 4 > idx.length) {
    throw new SnapshotV2Error(':car/index-overruns-buffer', 'truncated multihash group count');
  }
  const dv = new DataView(idx.buffer, idx.byteOffset, idx.byteLength);
  const nCodes = dv.getUint32(pos, true);
  pos += 4;
  if (nCodes === 0) {
    throw new SnapshotV2Error(':car/empty-index', '0x0401 index has numCodes === 0');
  }
  if (nCodes > MAX_INDEX_MULTIHASH_CODES) {
    throw new SnapshotV2Error(':car/unsupported-index', `too many multihash groups: ${nCodes}`);
  }

  const buckets: DecodedMultihashBucket[] = [];
  const byCode = new Map<number, DecodedMultihashBucket>();
  let totalRecordCount = 0;
  let prevMhCode = -1;

  for (let g = 0; g < nCodes; g++) {
    if (pos + 12 > idx.length) {
      throw new SnapshotV2Error(':car/index-overruns-buffer', 'truncated multihash group header');
    }
    const mhCodeBig = dv.getBigUint64(pos, true);
    const nWidths = dv.getUint32(pos + 8, true);
    pos += 12;
    if (mhCodeBig > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new SnapshotV2Error(':car/unsupported-index', `multihash code overflow: ${mhCodeBig.toString()}`);
    }
    const mhCode = Number(mhCodeBig);
    if (g > 0) {
      if (mhCode === prevMhCode) {
        throw new SnapshotV2Error(
          ':car/index-duplicate-code',
          `duplicate multihash bucket 0x${mhCode.toString(16)}`,
        );
      }
      if (mhCode < prevMhCode) {
        throw new SnapshotV2Error(
          ':car/index-unsorted-codes',
          `unsorted multihash buckets: 0x${mhCode.toString(16)} after 0x${prevMhCode.toString(16)}`,
        );
      }
    }
    if (!allowed.has(mhCode)) {
      if (mhCode === MH_BLAKE3) {
        throw new SnapshotV2Error(
          ':carv2/blake3-index-forbidden',
          `BLAKE3 multihash bucket 0x1e refused without allowBlake3`,
        );
      }
      throw new SnapshotV2Error(
        ':car/unsupported-index',
        `unsupported multihash bucket 0x${mhCode.toString(16)}`,
      );
    }
    if (nWidths !== 1) {
      throw new SnapshotV2Error(
        ':car/unsupported-index',
        `unexpected widths=${nWidths} for mhCode=0x${mhCode.toString(16)}`,
      );
    }
    if (pos + 12 > idx.length) {
      throw new SnapshotV2Error(':car/index-overruns-buffer', 'truncated width bucket header');
    }
    const width = dv.getUint32(pos, true);
    const runLenBig = dv.getBigUint64(pos + 4, true);
    pos += 12;
    if (width !== INDEX_RECORD_WIDTH_256) {
      throw new SnapshotV2Error(
        ':car/invalid-index-width',
        `expected record width ${INDEX_RECORD_WIDTH_256} (32B digest + 8B offset), got ${width}`,
      );
    }
    if (runLenBig > BigInt(idx.length - pos) || runLenBig % BigInt(width) !== 0n) {
      throw new SnapshotV2Error(
        ':car/index-overruns-buffer',
        `invalid width=${width} runLen=${runLenBig.toString()}`,
      );
    }
    const runLen = Number(runLenBig);
    const recordCount = runLen / width;
    totalRecordCount += recordCount;
    if (totalRecordCount > maxRecords) {
      throw new SnapshotV2Error(
        ':car/index-max-records',
        `index record count ${totalRecordCount} exceeds maxRecords ${maxRecords}`,
      );
    }
    const sortedTable = idx.subarray(pos, pos + runLen);
    for (let i = 1; i < recordCount; i++) {
      const prevOff = (i - 1) * width;
      const currOff = i * width;
      if (
        compareBytes(
          sortedTable.subarray(prevOff, prevOff + DIGEST_BYTE_LEN_256),
          sortedTable.subarray(currOff, currOff + DIGEST_BYTE_LEN_256),
        ) > 0
      ) {
        throw new SnapshotV2Error(
          ':car/index-unsorted',
          `unsorted digest entries in bucket 0x${mhCode.toString(16)} at record ${i}`,
        );
      }
    }
    const bucket: DecodedMultihashBucket = {
      mhCode,
      digestLength: DIGEST_BYTE_LEN_256,
      recordWidth: width,
      recordCount,
      sortedTable,
    };
    buckets.push(bucket);
    byCode.set(mhCode, bucket);
    prevMhCode = mhCode;
    pos += runLen;
  }

  if (pos !== idx.length) {
    throw new SnapshotV2Error(
      ':car/index-trailing-bytes',
      `trailing ${idx.length - pos} bytes after 0x0401 index`,
    );
  }

  const primary = byCode.get(MH_SHA2_256) ?? buckets[0];
  return {
    buckets,
    byCode,
    totalRecordCount,
    recordWidth: primary.recordWidth,
    recordCount: totalRecordCount,
    sortedTable: primary.sortedTable,
  };
}

// ── CARv2 Packing (write-locality order) ─────────────────────────────────────

export interface CarV2BlockInput {
  cid: string;
  bytes: Uint8Array;
}

/** Pack roots + blocks in caller-chosen write-locality order into CARv2 (`0x0401`). */
export function packCarV2(
  roots: readonly string[],
  blocks: readonly CarV2BlockInput[],
  options: PackCarV2Options = {},
): PackedCarV2 {
  const includeIndex = options.includeIndex ?? true;
  const verifyInput = options.verifyInputBlocks ?? false;
  const mhOpts: MultihashOptions | undefined =
    options.allowBlake3 !== undefined || options.allowedMultihashes !== undefined
      ? { allowBlake3: options.allowBlake3, allowedMultihashes: options.allowedMultihashes }
      : undefined;
  if (roots.length === 0) {
    throw new SnapshotV2Error(':car/no-roots', 'CARv2 archive requires at least one root CID');
  }

  const rootLinks = roots.map((r) => new CidLink(r, ':cid/data-root'));
  const hdrCbor = encodeCanonicalDagCbor({ roots: rootLinks, version: 1n });
  const hdrFramed = concatBytes([encodeUvarint(hdrCbor.length), hdrCbor]);

  const v1Parts: Uint8Array[] = [hdrFramed];
  let payloadPos = hdrFramed.length;
  const entries: CarV2Entry[] = [];

  for (let i = 0; i < blocks.length; i++) {
    const { cid, bytes } = blocks[i];
    const cidRaw = cidToBytes(cid);
    if (verifyInput) {
      verifyBlock(cid, bytes, mhOpts);
    }
    const frameBodyLen = cidRaw.length + bytes.length;
    const varintPrefix = encodeUvarint(frameBodyLen);
    const frameLength = varintPrefix.length + frameBodyLen;
    v1Parts.push(varintPrefix, cidRaw, bytes);
    entries.push({
      cid,
      payloadOffset: payloadPos,
      fileOffset: CARV2_DATA_OFFSET + payloadPos,
      frameLength,
      blockOffset: CARV2_DATA_OFFSET + payloadPos + varintPrefix.length + cidRaw.length,
      blockLength: bytes.length,
    });
    payloadPos += frameLength;
  }

  const v1Bytes = concatBytes(v1Parts);
  const dataSize = v1Bytes.length;
  const indexOffset = includeIndex ? CARV2_DATA_OFFSET + dataSize : 0;

  const header = new Uint8Array(CARV2_HEADER_LEN);
  const hdv = new DataView(header.buffer);
  // Bytes 0..15: characteristics bitfield = 0 (all zeros)
  hdv.setBigUint64(16, BigInt(CARV2_DATA_OFFSET), true);
  hdv.setBigUint64(24, BigInt(dataSize), true);
  hdv.setBigUint64(32, BigInt(indexOffset), true);

  const parts: Uint8Array[] = [CARV2_PRAGMA, header, v1Bytes];
  let indexSize = 0;
  if (includeIndex) {
    const idxBytes = encodeMultihashIndexSorted(entries, mhOpts);
    indexSize = idxBytes.length;
    parts.push(idxBytes);
  }

  return {
    archiveBytes: concatBytes(parts),
    entries,
    dataOffset: CARV2_DATA_OFFSET,
    dataSize,
    indexOffset,
    indexSize,
  };
}

/** Alias for `packCarV2` matching CARv2 encoder naming conventions. */
export function encodeCarV2(
  roots: readonly string[],
  blocks: readonly CarV2BlockInput[],
  options: PackCarV2Options = {},
): PackedCarV2 {
  return packCarV2(roots, blocks, options);
}

// ── Shared CARv2 header/index helpers ────────────────────────────────────────

export interface ParsedCarV2Header {
  characteristics: Uint8Array;
  dataOffset: number;
  dataSize: number;
  indexOffset: number;
}

export function parseCarV2Header(head: Uint8Array, totalSize: number): ParsedCarV2Header {
  if (head.length < CARV2_DATA_OFFSET) {
    throw new SnapshotV2Error(':car/not-carv2', `truncated CARv2 header (${head.length} bytes)`);
  }
  for (let i = 0; i < CARV2_PRAGMA.length; i++) {
    if (head[i] !== CARV2_PRAGMA[i]) {
      throw new SnapshotV2Error(':car/not-carv2', 'invalid CARv2 pragma');
    }
  }
  for (let i = 11; i < 27; i++) {
    if (head[i] !== 0) {
      throw new SnapshotV2Error(
        ':car/unsupported-characteristics',
        `non-zero CARv2 characteristics bitfield at byte ${i - 11}`,
      );
    }
  }
  const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const dataOffsetBig = dv.getBigUint64(27, true);
  const dataSizeBig = dv.getBigUint64(35, true);
  const indexOffsetBig = dv.getBigUint64(43, true);
  const totalBig = BigInt(totalSize);

  if (dataOffsetBig < BigInt(CARV2_DATA_OFFSET) || dataOffsetBig + dataSizeBig > totalBig) {
    throw new SnapshotV2Error(':car/bad-data-range', 'CARv2 data range out of bounds');
  }
  if (indexOffsetBig !== 0n && (indexOffsetBig < dataOffsetBig + dataSizeBig || indexOffsetBig >= totalBig)) {
    throw new SnapshotV2Error(':car/index-overruns-buffer', 'CARv2 index offset out of bounds');
  }
  return {
    characteristics: head.slice(11, 27),
    dataOffset: Number(dataOffsetBig),
    dataSize: Number(dataSizeBig),
    indexOffset: Number(indexOffsetBig),
  };
}

export function parseCarV1HeaderRoots(buf: Uint8Array): { roots: string[]; headerFrameLength: number } {
  const hlen = decodeUvarint(buf, 0);
  const end = hlen.nextOffset + hlen.value;
  if (hlen.value === 0 || end > buf.length) {
    throw new SnapshotV2Error(':car/truncated', 'truncated inner CARv1 header');
  }
  const hdr = decodeCanonicalDagCbor<{ version?: bigint; roots?: unknown[] }>(buf.subarray(hlen.nextOffset, end));
  if (!hdr || typeof hdr !== 'object' || hdr.version !== 1n || !Array.isArray(hdr.roots) || hdr.roots.length === 0) {
    throw new SnapshotV2Error(':car/invalid-header', 'inner CARv1 header must be {version: 1, roots: [CidLink...]}');
  }
  const roots: string[] = [];
  for (const r of hdr.roots) {
    if (!(r instanceof CidLink)) {
      throw new SnapshotV2Error(':car/root-not-cidv1', 'CARv1 root must be CIDv1 tag-42 link');
    }
    roots.push(r.cid);
  }
  return { roots, headerFrameLength: end };
}

function locateInIndex(
  index: DecodedMultihashIndex | null,
  cid: string,
  options?: MultihashOptions,
): number | null {
  if (!index) return null;
  const raw = cidToBytes(cid);
  const parsed = parseCidBytes(raw, 0);
  const allowed = resolveAllowedMultihashes(options);
  if (!allowed.has(parsed.mhCode)) {
    throw new SnapshotV2Error(':unsupported-multihash', `unsupported multihash 0x${parsed.mhCode.toString(16)}`);
  }
  const bucket = index.byCode.get(parsed.mhCode);
  if (!bucket) return null;
  const target = parsed.digest;
  if (target.length !== bucket.digestLength) return null;
  const table = bucket.sortedTable;
  const dv = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const w = bucket.recordWidth;
  const dLen = bucket.digestLength;
  let lo = 0;
  let hi = bucket.recordCount - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const off = mid * w;
    const cmp = compareBytes(table.subarray(off, off + dLen), target);
    if (cmp === 0) {
      return Number(dv.getBigUint64(off + dLen, true));
    }
    if (cmp < 0) lo = mid + 1;
    else hi = mid - 1;
  }
  return null;
}

function parseContiguousFrames(
  buf: Uint8Array,
  verify: boolean,
  multihashOptions?: MultihashOptions,
): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  let pos = 0;
  const end = buf.length;
  while (pos < end) {
    const flen = decodeUvarint(buf, pos);
    const frameEnd = flen.nextOffset + flen.value;
    if (flen.value === 0 || frameEnd > end) {
      throw new SnapshotV2Error(':car/truncated', `frame extends past range end ${frameEnd} > ${end}`);
    }
    const parsedCid = parseCidBytes(buf, flen.nextOffset);
    if (parsedCid.nextOffset > frameEnd) {
      throw new SnapshotV2Error(':car/truncated', 'CID exceeds frame length');
    }
    const payload = buf.slice(parsedCid.nextOffset, frameEnd);
    if (verify) {
      verifyBlock(parsedCid.cid, payload, multihashOptions);
    }
    out.set(parsedCid.cid, payload);
    pos = frameEnd;
  }
  return out;
}

// ── Synchronous CARv2 Indexed & Range Reader ─────────────────────────────────

export class CarV2Reader {
  private readonly reader: SyncRangeReader;
  readonly characteristics: Uint8Array;
  readonly dataOffset: number;
  readonly dataSize: number;
  readonly indexOffset: number;
  readonly roots: string[];
  readonly headerFrameLength: number;
  private readonly index: DecodedMultihashIndex | null;
  private readonly multihashOptions: MultihashOptions | undefined;
  bytesRead = 0;
  readCalls = 0;

  constructor(source: Uint8Array | SyncRangeReader, options: CarV2ReadOptions = {}) {
    this.reader = source instanceof Uint8Array ? new MemoryRangeReader(source) : source;
    this.multihashOptions =
      options.allowBlake3 !== undefined || options.allowedMultihashes !== undefined
        ? { allowBlake3: options.allowBlake3, allowedMultihashes: options.allowedMultihashes }
        : undefined;
    const head = this.readSlice(0, CARV2_DATA_OFFSET);
    const parsed = parseCarV2Header(head, this.reader.size);
    this.characteristics = parsed.characteristics;
    this.dataOffset = parsed.dataOffset;
    this.dataSize = parsed.dataSize;
    this.indexOffset = parsed.indexOffset;

    const hdrProbeLen = Math.min(4096, this.dataSize);
    const hdrProbe = this.readSlice(this.dataOffset, hdrProbeLen);
    const { roots, headerFrameLength } = parseCarV1HeaderRoots(hdrProbe);
    this.roots = roots;
    this.headerFrameLength = headerFrameLength;

    if (this.indexOffset > 0) {
      const idxBytes = this.readSlice(this.indexOffset, this.reader.size - this.indexOffset);
      this.index = decodeMultihashIndexSorted(idxBytes, options);
    } else {
      this.index = null;
    }
  }

  private readSlice(offset: number, length: number): Uint8Array {
    const out = this.reader.readRangeSync(offset, length);
    this.bytesRead += out.length;
    this.readCalls += 1;
    return out;
  }

  resetCounters(): void {
    this.bytesRead = 0;
    this.readCalls = 0;
  }

  get indexedBlockCount(): number {
    return this.index ? this.index.totalRecordCount : 0;
  }

  get indexBuckets(): readonly DecodedMultihashBucket[] {
    return this.index ? this.index.buckets : [];
  }

  locatePayloadOffset(cid: string): number | null {
    return locateInIndex(this.index, cid, this.multihashOptions);
  }

  hasBlock(cid: string): boolean {
    return this.locatePayloadOffset(cid) !== null;
  }

  /** Indexed O(log N) block read with mandatory CID & multihash digest verification (verify=true default). */
  getBlock(cid: string, options: { verify?: boolean } = {}): Uint8Array {
    const verify = options.verify ?? true;
    const payloadOff = this.locatePayloadOffset(cid);
    if (payloadOff === null) {
      throw new SnapshotV2Error(':block/missing', `CID not in CARv2 index: ${cid}`);
    }
    const fileOff = this.dataOffset + payloadOff;
    const maxAvail = this.dataOffset + this.dataSize - fileOff;
    if (payloadOff < 0 || maxAvail <= 0) {
      throw new SnapshotV2Error(':car/truncated', `indexed payload offset out of bounds: ${payloadOff}`);
    }
    const probe = this.readSlice(fileOff, Math.min(65536, maxAvail));
    const flen = decodeUvarint(probe, 0);
    const totalNeeded = flen.nextOffset + flen.value;
    if (totalNeeded > maxAvail) {
      throw new SnapshotV2Error(':car/truncated', `frame length ${totalNeeded} exceeds CARv1 payload`);
    }
    let frame: Uint8Array;
    if (probe.length < totalNeeded) {
      const rest = this.readSlice(fileOff + probe.length, totalNeeded - probe.length);
      frame = concatBytes([probe, rest]);
    } else {
      frame = probe.subarray(0, totalNeeded);
    }
    const gotCid = parseCidBytes(frame, flen.nextOffset);
    if (gotCid.cid !== cid) {
      throw new SnapshotV2Error(':block/cid-mismatch', `frame CID ${gotCid.cid} != requested ${cid}`);
    }
    const block = frame.slice(gotCid.nextOffset, totalNeeded);
    if (verify) {
      verifyBlock(cid, block, this.multihashOptions);
    }
    return block;
  }

  /** Hydrate a contiguous write-locality span of CAR frames in ONE range read and verify every block. */
  readContiguousRange(
    startFileOffset: number,
    length: number,
    options: { verify?: boolean } = {},
  ): Map<string, Uint8Array> {
    const verify = options.verify ?? true;
    if (
      startFileOffset < this.dataOffset ||
      length < 0 ||
      startFileOffset + length > this.dataOffset + this.dataSize
    ) {
      throw new SnapshotV2Error(':car/bad-data-range', `contiguous range [${startFileOffset}, +${length}) outside CARv1 payload`);
    }
    const buf = this.readSlice(startFileOffset, length);
    if (buf.length !== length) {
      throw new SnapshotV2Error(':car/truncated', `short range read: got ${buf.length}, expected ${length}`);
    }
    return parseContiguousFrames(buf, verify, this.multihashOptions);
  }
}

export function openCarV2Sync(
  source: Uint8Array | SyncRangeReader,
  options: CarV2ReadOptions = {},
): CarV2Reader {
  return new CarV2Reader(source, options);
}

// ── Asynchronous CARv2 Range Reader (HTTP / R2 / Fetch compatible) ───────────

export class AsyncCarV2Reader {
  private readonly reader: AsyncRangeReader;
  readonly characteristics: Uint8Array;
  readonly dataOffset: number;
  readonly dataSize: number;
  readonly indexOffset: number;
  readonly roots: string[];
  readonly headerFrameLength: number;
  private readonly index: DecodedMultihashIndex | null;
  private readonly multihashOptions: MultihashOptions | undefined;
  bytesRead = 0;
  readCalls = 0;

  private constructor(
    reader: AsyncRangeReader,
    parsed: ParsedCarV2Header,
    roots: string[],
    headerFrameLength: number,
    index: DecodedMultihashIndex | null,
    multihashOptions: MultihashOptions | undefined,
    initialBytes: number,
    initialCalls: number,
  ) {
    this.reader = reader;
    this.characteristics = parsed.characteristics;
    this.dataOffset = parsed.dataOffset;
    this.dataSize = parsed.dataSize;
    this.indexOffset = parsed.indexOffset;
    this.roots = roots;
    this.headerFrameLength = headerFrameLength;
    this.index = index;
    this.multihashOptions = multihashOptions;
    this.bytesRead = initialBytes;
    this.readCalls = initialCalls;
  }

  static async open(
    source: Uint8Array | AsyncRangeReader,
    options: CarV2ReadOptions = {},
  ): Promise<AsyncCarV2Reader> {
    const reader: AsyncRangeReader = source instanceof Uint8Array ? new MemoryRangeReader(source) : source;
    const multihashOptions: MultihashOptions | undefined =
      options.allowBlake3 !== undefined || options.allowedMultihashes !== undefined
        ? { allowBlake3: options.allowBlake3, allowedMultihashes: options.allowedMultihashes }
        : undefined;
    let bytesRead = 0;
    let readCalls = 0;
    const read = async (off: number, len: number): Promise<Uint8Array> => {
      const b = await reader.readRange(off, len);
      bytesRead += b.length;
      readCalls += 1;
      return b;
    };
    const head = await read(0, CARV2_DATA_OFFSET);
    const parsed = parseCarV2Header(head, reader.size);
    const hdrProbe = await read(parsed.dataOffset, Math.min(4096, parsed.dataSize));
    const { roots, headerFrameLength } = parseCarV1HeaderRoots(hdrProbe);
    let index: DecodedMultihashIndex | null = null;
    if (parsed.indexOffset > 0) {
      const idxBytes = await read(parsed.indexOffset, reader.size - parsed.indexOffset);
      index = decodeMultihashIndexSorted(idxBytes, options);
    }
    return new AsyncCarV2Reader(
      reader,
      parsed,
      roots,
      headerFrameLength,
      index,
      multihashOptions,
      bytesRead,
      readCalls,
    );
  }

  get indexedBlockCount(): number {
    return this.index ? this.index.totalRecordCount : 0;
  }

  get indexBuckets(): readonly DecodedMultihashBucket[] {
    return this.index ? this.index.buckets : [];
  }

  locatePayloadOffset(cid: string): number | null {
    return locateInIndex(this.index, cid, this.multihashOptions);
  }

  hasBlock(cid: string): boolean {
    return this.locatePayloadOffset(cid) !== null;
  }

  async getBlock(cid: string, options: { verify?: boolean } = {}): Promise<Uint8Array> {
    const verify = options.verify ?? true;
    const payloadOff = this.locatePayloadOffset(cid);
    if (payloadOff === null) {
      throw new SnapshotV2Error(':block/missing', `CID not in CARv2 index: ${cid}`);
    }
    const fileOff = this.dataOffset + payloadOff;
    const maxAvail = this.dataOffset + this.dataSize - fileOff;
    const probe = await this.reader.readRange(fileOff, Math.min(16384, maxAvail));
    this.bytesRead += probe.length;
    this.readCalls += 1;
    const flen = decodeUvarint(probe, 0);
    const totalNeeded = flen.nextOffset + flen.value;
    if (totalNeeded > maxAvail) {
      throw new SnapshotV2Error(':car/truncated', `frame length ${totalNeeded} exceeds CARv1 payload`);
    }
    let frame: Uint8Array;
    if (probe.length < totalNeeded) {
      const rest = await this.reader.readRange(fileOff + probe.length, totalNeeded - probe.length);
      this.bytesRead += rest.length;
      this.readCalls += 1;
      frame = concatBytes([probe, rest]);
    } else {
      frame = probe.subarray(0, totalNeeded);
    }
    const gotCid = parseCidBytes(frame, flen.nextOffset);
    if (gotCid.cid !== cid) {
      throw new SnapshotV2Error(':block/cid-mismatch', `frame CID ${gotCid.cid} != requested ${cid}`);
    }
    const block = frame.slice(gotCid.nextOffset, totalNeeded);
    if (verify) {
      verifyBlock(cid, block, this.multihashOptions);
    }
    return block;
  }

  async readContiguousRange(
    startFileOffset: number,
    length: number,
    options: { verify?: boolean } = {},
  ): Promise<Map<string, Uint8Array>> {
    const verify = options.verify ?? true;
    if (
      startFileOffset < this.dataOffset ||
      length < 0 ||
      startFileOffset + length > this.dataOffset + this.dataSize
    ) {
      throw new SnapshotV2Error(':car/bad-data-range', `contiguous range [${startFileOffset}, +${length}) outside CARv1 payload`);
    }
    const buf = await this.reader.readRange(startFileOffset, length);
    this.bytesRead += buf.length;
    this.readCalls += 1;
    if (buf.length !== length) {
      throw new SnapshotV2Error(':car/truncated', `short range read: got ${buf.length}, expected ${length}`);
    }
    return parseContiguousFrames(buf, verify, this.multihashOptions);
  }
}

export function openCarV2Async(
  source: Uint8Array | AsyncRangeReader,
  options: CarV2ReadOptions = {},
): Promise<AsyncCarV2Reader> {
  return AsyncCarV2Reader.open(source, options);
}
