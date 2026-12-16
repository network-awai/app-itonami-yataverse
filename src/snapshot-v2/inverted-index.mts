// Runtime-neutral hash-partitioned Zstd CARv2 inverted lookup index
// (`yataverse.snapshot-v2.inverted-index/v1`) for `<= 2`-Range B2 key lookups.
//
// Strictly ZERO `node:*` imports — 100% compatible with Node 22/24 and Cloudflare `workerd`.
//
// Security & architectural invariants:
// - `r2Used: false`, `fullTextBytesHeld: 0n`, `piiExcluded: true`.
// - Every block read verifies embedded CIDv1 identity and SHA-256 / BLAKE3 digest fail-closed.
// - Root block embeds exact `(fileOffset, frameLength)` spans for each non-empty bucket so
//   single-key lookup performs at most 2 B2 Range reads (Range 1: header+root, Range 2: target bucket)
//   without needing to read the CARv2 tail index or unrelated buckets.

import {
  AsyncCarV2Reader,
  CARV2_DATA_OFFSET,
  MemoryRangeReader,
  packCarV2,
  parseCarV1HeaderRoots,
  parseCarV2Header,
  type AsyncRangeReader,
  type CarV2BlockInput,
  type PackedCarV2,
} from './carv2.mts';
import {
  CidLink,
  MH_SHA2_256,
  SnapshotV2Error,
  assertExactI64,
  cidToBytes,
  concatBytes,
  decodeCanonicalDagCbor,
  decodeUvarint,
  encodeCanonicalDagCbor,
  encodeDagCborBlock,
  encodeUvarint,
  parseCidBytes,
  sha256Utf8,
  verifyBlock,
  type MultihashOptions,
} from './codec.mts';
import { compareLexUtf8 } from './layouts.mts';
import { maybeCompressPageBlock, maybeDecompressPageBlock, type PageCompressionOptions } from './page-compression.mts';

export const INVERTED_INDEX_SCHEMA = 'yataverse.snapshot-v2.inverted-index/v1';
export const INVERTED_INDEX_BUCKET_SCHEMA = 'yataverse.snapshot-v2.inverted-index-bucket/v1';
export const DEFAULT_INVERTED_INDEX_BUCKETS = 256;
export const MAX_INVERTED_INDEX_BUCKETS = 4096;
export const MAX_INVERTED_INDEX_LOOKUP_KEYS = 128;
export const DEFAULT_INVERTED_INDEX_LIMIT = 100;
export const MAX_INVERTED_INDEX_LIMIT = 1000;

const CID_LEN_256 = 36;
const BUCKET_SPAN_BYTES = 12; // u64le fileOffset + u32le frameLength

export interface InvertedIndexPostingInput {
  readonly packCid: string;
  readonly eid: bigint | number;
  readonly class: string;
  readonly domain: string;
  readonly kind: string;
}

export interface InvertedIndexPosting {
  readonly packCid: string;
  readonly eid: bigint;
  readonly class: string;
  readonly domain: string;
  readonly kind: string;
}

export interface InvertedIndexRootManifest {
  readonly schema: typeof INVERTED_INDEX_SCHEMA;
  readonly version: 1n;
  readonly hashAlg: 'sha256-u32be-mod';
  readonly bucketCount: bigint;
  readonly keyCount: bigint;
  readonly entryCount: bigint;
  readonly compression: 'zstd' | 'none';
  readonly fullTextBytesHeld: 0n;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly bucketCids: Uint8Array;
  readonly bucketSpans: Uint8Array;
}

export interface PackInvertedIndexOptions {
  readonly bucketCount?: number;
  readonly compression?: PageCompressionOptions;
  readonly multihash?: MultihashOptions;
}

export interface PackedInvertedIndexCarV2 {
  readonly rootCid: string;
  readonly root: InvertedIndexRootManifest;
  readonly carv2: PackedCarV2;
  readonly nonEmptyBuckets: number;
  readonly compressedBuckets: number;
}

export interface InvertedIndexBucketLocator {
  readonly bucketIdx: number;
  readonly cid: string;
  readonly fileOffset: number;
  readonly frameLength: number;
}

export interface DecodedInvertedIndexBucket {
  readonly bucket: number;
  readonly packCids: readonly string[];
  readonly classes: readonly string[];
  readonly domains: readonly string[];
  readonly kinds: readonly string[];
  readonly entries: ReadonlyArray<readonly [string, ReadonlyArray<readonly [bigint, bigint, bigint, bigint, bigint]>]>;
}

export interface InvertedIndexLookupRequest {
  readonly keys?: readonly string[];
  readonly prefix?: string;
  readonly limit?: number;
}

export interface InvertedIndexLookupOptions {
  readonly compression?: PageCompressionOptions;
  readonly multihash?: MultihashOptions;
  readonly onCidBeforeRead?: (cid: string) => void;
}

export interface InvertedIndexLookupResult {
  readonly rootCid: string;
  readonly root: InvertedIndexRootManifest;
  readonly matchesByKey: Record<string, InvertedIndexPosting[]>;
  readonly totalMatches: number;
  readonly truncated: boolean;
}

export function normalizeInvertedIndexKey(key: string): string {
  return key.trim().toLowerCase();
}

export function invertedIndexBucketForKey(normalizedKey: string, bucketCount: number): number {
  if (!Number.isInteger(bucketCount) || bucketCount < 1 || bucketCount > MAX_INVERTED_INDEX_BUCKETS) {
    throw new SnapshotV2Error(
      ':inverted-index/invalid-bucket-count',
      `bucketCount must be an integer in [1, ${MAX_INVERTED_INDEX_BUCKETS}], got ${String(bucketCount)}`,
    );
  }
  const digest = sha256Utf8(normalizedKey);
  const u32 = ((digest[0] << 24) | (digest[1] << 16) | (digest[2] << 8) | digest[3]) >>> 0;
  return u32 % bucketCount;
}

function normalizeEntriesInput(
  entries:
    | Iterable<readonly [string, readonly InvertedIndexPostingInput[]]>
    | ReadonlyMap<string, readonly InvertedIndexPostingInput[]>
    | Record<string, readonly InvertedIndexPostingInput[]>,
): Map<string, InvertedIndexPosting[]> {
  const iter: Iterable<readonly [string, readonly InvertedIndexPostingInput[]]> =
    Symbol.iterator in entries
      ? (entries as Iterable<readonly [string, readonly InvertedIndexPostingInput[]]>)
      : Object.entries(entries);

  const grouped = new Map<string, InvertedIndexPosting[]>();
  const dedup = new Map<string, Set<string>>();

  for (const [rawKey, postings] of iter) {
    if (typeof rawKey !== 'string') {
      throw new SnapshotV2Error(':inverted-index/invalid-key', 'inverted index key must be a string');
    }
    const key = normalizeInvertedIndexKey(rawKey);
    if (!key) {
      throw new SnapshotV2Error(':inverted-index/invalid-key', 'inverted index key must not be empty');
    }
    if (!Array.isArray(postings)) {
      throw new SnapshotV2Error(':inverted-index/invalid-posting', `postings for "${key}" must be an array`);
    }
    let list = grouped.get(key);
    let seen = dedup.get(key);
    if (!list || !seen) {
      list = [];
      seen = new Set<string>();
      grouped.set(key, list);
      dedup.set(key, seen);
    }
    for (const p of postings) {
      if (!p || typeof p.packCid !== 'string' || !p.packCid) {
        throw new SnapshotV2Error(':inverted-index/invalid-posting', 'posting.packCid must be a non-empty CID string');
      }
      if (typeof p.class !== 'string' || !p.class) {
        throw new SnapshotV2Error(':inverted-index/invalid-posting', 'posting.class must be a non-empty string');
      }
      if (typeof p.domain !== 'string') {
        throw new SnapshotV2Error(':inverted-index/invalid-posting', 'posting.domain must be a string');
      }
      if (typeof p.kind !== 'string' || !p.kind) {
        throw new SnapshotV2Error(':inverted-index/invalid-posting', 'posting.kind must be a non-empty string');
      }
      const eid = assertExactI64(p.eid, 'posting.eid');
      const sig = `${p.packCid}\0${eid.toString()}\0${p.class}\0${p.domain}\0${p.kind}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      list.push({
        packCid: p.packCid,
        eid,
        class: p.class,
        domain: p.domain,
        kind: p.kind,
      });
    }
  }

  for (const [k, list] of grouped.entries()) {
    if (list.length === 0) {
      grouped.delete(k);
      continue;
    }
    list.sort((a, b) => {
      const c1 = compareLexUtf8(a.packCid, b.packCid);
      if (c1 !== 0) return c1;
      if (a.eid !== b.eid) return a.eid < b.eid ? -1 : 1;
      const c2 = compareLexUtf8(a.class, b.class);
      if (c2 !== 0) return c2;
      const c3 = compareLexUtf8(a.domain, b.domain);
      if (c3 !== 0) return c3;
      return compareLexUtf8(a.kind, b.kind);
    });
  }
  return grouped;
}

function internString(arr: string[], indexMap: Map<string, bigint>, val: string): bigint {
  const existing = indexMap.get(val);
  if (existing !== undefined) return existing;
  const idx = BigInt(arr.length);
  arr.push(val);
  indexMap.set(val, idx);
  return idx;
}

/**
 * Pack normalized external/entity/token lookup entries into a hash-partitioned,
 * optionally Zstd-compressed CARv2 (`0x0401`) archive conforming to
 * `yataverse.snapshot-v2.inverted-index/v1`.
 */
export function packInvertedIndexCarV2(
  entries:
    | Iterable<readonly [string, readonly InvertedIndexPostingInput[]]>
    | ReadonlyMap<string, readonly InvertedIndexPostingInput[]>
    | Record<string, readonly InvertedIndexPostingInput[]>,
  options: PackInvertedIndexOptions = {},
): PackedInvertedIndexCarV2 {
  const bucketCount = options.bucketCount ?? DEFAULT_INVERTED_INDEX_BUCKETS;
  if (!Number.isInteger(bucketCount) || bucketCount < 1 || bucketCount > MAX_INVERTED_INDEX_BUCKETS) {
    throw new SnapshotV2Error(
      ':inverted-index/invalid-bucket-count',
      `bucketCount must be an integer in [1, ${MAX_INVERTED_INDEX_BUCKETS}], got ${String(bucketCount)}`,
    );
  }
  const mhCode = options.compression?.mhCode ?? MH_SHA2_256;
  const grouped = normalizeEntriesInput(entries);

  const buckets: Array<Array<[string, InvertedIndexPosting[]]>> = Array.from(
    { length: bucketCount },
    () => [],
  );
  let totalEntries = 0;
  for (const key of [...grouped.keys()].sort(compareLexUtf8)) {
    const postings = grouped.get(key)!;
    totalEntries += postings.length;
    const bIdx = invertedIndexBucketForKey(key, bucketCount);
    buckets[bIdx].push([key, postings]);
  }

  const bucketCids = new Uint8Array(bucketCount * CID_LEN_256);
  const bucketSpans = new Uint8Array(bucketCount * BUCKET_SPAN_BYTES);
  const bucketBlocks: Array<{ bucketIdx: number; cid: string; bytes: Uint8Array; frameLen: number }> = [];
  let compressedBuckets = 0;

  for (let b = 0; b < bucketCount; b++) {
    const items = buckets[b];
    if (items.length === 0) continue;

    const packCids: string[] = [];
    const classes: string[] = [];
    const domains: string[] = [];
    const kinds: string[] = [];
    const packIdx = new Map<string, bigint>();
    const clsIdx = new Map<string, bigint>();
    const domIdx = new Map<string, bigint>();
    const kindIdx = new Map<string, bigint>();

    const packedItems: Array<[string, Array<[bigint, bigint, bigint, bigint, bigint]>]> = items.map(
      ([k, postings]) => [
        k,
        postings.map((p) => [
          internString(packCids, packIdx, p.packCid),
          p.eid,
          internString(classes, clsIdx, p.class),
          internString(domains, domIdx, p.domain),
          internString(kinds, kindIdx, p.kind),
        ]),
      ],
    );

    const bucketPayload = {
      schema: INVERTED_INDEX_BUCKET_SCHEMA,
      bucket: BigInt(b),
      packCids,
      classes,
      domains,
      kinds,
      entries: packedItems,
    };
    const { cid: rawCid, raw: rawBytes } = encodeDagCborBlock(bucketPayload, mhCode);

    let storedCid = rawCid;
    let storedBytes = rawBytes;
    if (options.compression?.compress) {
      const res = maybeCompressPageBlock(rawBytes, rawCid, options.compression);
      storedCid = res.cid;
      storedBytes = res.bytes;
      if (res.compressed) compressedBuckets += 1;
    }

    const rawCidBytes = cidToBytes(storedCid);
    if (rawCidBytes.length !== CID_LEN_256) {
      throw new SnapshotV2Error(':cid/unexpected-length', `expected 36-byte CIDv1, got ${rawCidBytes.length}`);
    }
    bucketCids.set(rawCidBytes, b * CID_LEN_256);

    const payloadLen = CID_LEN_256 + storedBytes.length;
    const frameLen = encodeUvarint(payloadLen).length + payloadLen;
    bucketBlocks.push({ bucketIdx: b, cid: storedCid, bytes: storedBytes, frameLen });
  }

  const compressionMode: 'zstd' | 'none' = options.compression?.compress ? 'zstd' : 'none';
  const baseManifest = {
    schema: INVERTED_INDEX_SCHEMA,
    version: 1n as const,
    hashAlg: 'sha256-u32be-mod' as const,
    bucketCount: BigInt(bucketCount),
    keyCount: BigInt(grouped.size),
    entryCount: BigInt(totalEntries),
    compression: compressionMode,
    fullTextBytesHeld: 0n as const,
    piiExcluded: true as const,
    r2Used: false as const,
    bucketCids,
  };

  // Fixed-length Uint8Array `bucketSpans` ensures the final root DAG-CBOR block & CARv1 header
  // have identical byte lengths before and after filling exact `(fileOffset, frameLength)` spans.
  const placeholderRoot = encodeDagCborBlock({ ...baseManifest, bucketSpans }, mhCode);
  const rootPayloadLen = CID_LEN_256 + placeholderRoot.raw.length;
  const rootFrameLen = encodeUvarint(rootPayloadLen).length + rootPayloadLen;
  const headerCbor = encodeCanonicalDagCbor({
    version: 1n,
    roots: [new CidLink(placeholderRoot.cid, ':cid/data-root')],
  });
  const headerFrameLen = encodeUvarint(headerCbor.length).length + headerCbor.length;

  let cursor = CARV2_DATA_OFFSET + headerFrameLen + rootFrameLen;
  const spansDv = new DataView(bucketSpans.buffer);
  for (const blk of bucketBlocks) {
    const base = blk.bucketIdx * BUCKET_SPAN_BYTES;
    spansDv.setBigUint64(base, BigInt(cursor), true);
    spansDv.setUint32(base + 8, blk.frameLen, true);
    cursor += blk.frameLen;
  }

  const root: InvertedIndexRootManifest = { ...baseManifest, bucketSpans };
  const finalRoot = encodeDagCborBlock(root, mhCode);
  if (finalRoot.raw.length !== placeholderRoot.raw.length) {
    throw new SnapshotV2Error(':inverted-index/layout-invariant-broken', 'root block byte size changed during span patch');
  }

  const allBlocks: CarV2BlockInput[] = [
    { cid: finalRoot.cid, bytes: finalRoot.raw },
    ...bucketBlocks.map((b) => ({ cid: b.cid, bytes: b.bytes })),
  ];
  const carv2 = packCarV2([finalRoot.cid], allBlocks, {
    includeIndex: true,
    allowBlake3: options.multihash?.allowBlake3,
    allowedMultihashes: options.multihash?.allowedMultihashes,
  });

  return {
    rootCid: finalRoot.cid,
    root,
    carv2,
    nonEmptyBuckets: bucketBlocks.length,
    compressedBuckets,
  };
}

export function validateInvertedIndexRoot(raw: unknown): InvertedIndexRootManifest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new SnapshotV2Error(':inverted-index/invalid-root', 'inverted index root must be a DAG-CBOR map');
  }
  const r = raw as Record<string, unknown>;
  if (r.schema !== INVERTED_INDEX_SCHEMA) {
    throw new SnapshotV2Error(
      ':inverted-index/invalid-root',
      `expected schema ${INVERTED_INDEX_SCHEMA}, got ${String(r.schema)}`,
    );
  }
  if (r.version !== 1n) {
    throw new SnapshotV2Error(':inverted-index/invalid-root', `unsupported version ${String(r.version)}`);
  }
  if (r.hashAlg !== 'sha256-u32be-mod') {
    throw new SnapshotV2Error(':inverted-index/invalid-root', `unsupported hashAlg ${String(r.hashAlg)}`);
  }
  if (
    typeof r.bucketCount !== 'bigint' ||
    r.bucketCount < 1n ||
    r.bucketCount > BigInt(MAX_INVERTED_INDEX_BUCKETS)
  ) {
    throw new SnapshotV2Error(':inverted-index/invalid-root', `invalid bucketCount ${String(r.bucketCount)}`);
  }
  if (r.fullTextBytesHeld !== 0n || r.piiExcluded !== true || r.r2Used !== false) {
    throw new SnapshotV2Error(
      ':inverted-index/invalid-root',
      'inverted index violates zero-fullText / PII / zero-R2 policy flags',
    );
  }
  if (r.compression !== 'zstd' && r.compression !== 'none') {
    throw new SnapshotV2Error(':inverted-index/invalid-root', `invalid compression ${String(r.compression)}`);
  }
  const bCount = Number(r.bucketCount);
  if (!(r.bucketCids instanceof Uint8Array) || r.bucketCids.length !== bCount * CID_LEN_256) {
    throw new SnapshotV2Error(':inverted-index/invalid-root', 'bucketCids length mismatch');
  }
  if (!(r.bucketSpans instanceof Uint8Array) || r.bucketSpans.length !== bCount * BUCKET_SPAN_BYTES) {
    throw new SnapshotV2Error(':inverted-index/invalid-root', 'bucketSpans length mismatch');
  }
  return r as unknown as InvertedIndexRootManifest;
}

export function getBucketLocator(
  root: InvertedIndexRootManifest,
  bucketIdx: number,
): InvertedIndexBucketLocator | null {
  const bCount = Number(root.bucketCount);
  if (!Number.isInteger(bucketIdx) || bucketIdx < 0 || bucketIdx >= bCount) {
    throw new SnapshotV2Error(':inverted-index/invalid-bucket-index', `bucket index out of range: ${bucketIdx}`);
  }
  const cidOff = bucketIdx * CID_LEN_256;
  const cidSlice = root.bucketCids.subarray(cidOff, cidOff + CID_LEN_256);
  let allZero = true;
  for (let i = 0; i < CID_LEN_256; i++) {
    if (cidSlice[i] !== 0) {
      allZero = false;
      break;
    }
  }
  if (allZero) return null;
  const parsed = parseCidBytes(cidSlice, 0);
  if (parsed.nextOffset !== CID_LEN_256) {
    throw new SnapshotV2Error(':inverted-index/invalid-root', `invalid bucket CID at bucket ${bucketIdx}`);
  }
  const spanOff = bucketIdx * BUCKET_SPAN_BYTES;
  const dv = new DataView(root.bucketSpans.buffer, root.bucketSpans.byteOffset, root.bucketSpans.byteLength);
  const fileOffset = Number(dv.getBigUint64(spanOff, true));
  const frameLength = dv.getUint32(spanOff + 8, true);
  return {
    bucketIdx,
    cid: parsed.cid,
    fileOffset,
    frameLength,
  };
}

export function decodeInvertedIndexBucket(bytes: Uint8Array): DecodedInvertedIndexBucket {
  const decoded = decodeCanonicalDagCbor<unknown>(bytes);
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
    throw new SnapshotV2Error(':inverted-index/invalid-bucket', 'bucket block must be a DAG-CBOR map');
  }
  const b = decoded as Record<string, unknown>;
  if (b.schema !== INVERTED_INDEX_BUCKET_SCHEMA) {
    throw new SnapshotV2Error(
      ':inverted-index/invalid-bucket',
      `expected schema ${INVERTED_INDEX_BUCKET_SCHEMA}, got ${String(b.schema)}`,
    );
  }
  if (
    typeof b.bucket !== 'bigint' ||
    !Array.isArray(b.packCids) ||
    !Array.isArray(b.classes) ||
    !Array.isArray(b.domains) ||
    !Array.isArray(b.kinds) ||
    !Array.isArray(b.entries)
  ) {
    throw new SnapshotV2Error(':inverted-index/invalid-bucket', 'malformed inverted index bucket structure');
  }
  return {
    bucket: Number(b.bucket),
    packCids: b.packCids as string[],
    classes: b.classes as string[],
    domains: b.domains as string[],
    kinds: b.kinds as string[],
    entries: b.entries as DecodedInvertedIndexBucket['entries'],
  };
}

function hydrateBucketPostings(
  bucket: DecodedInvertedIndexBucket,
  rawPostings: ReadonlyArray<readonly [bigint, bigint, bigint, bigint, bigint]>,
): InvertedIndexPosting[] {
  const out: InvertedIndexPosting[] = [];
  for (const tuple of rawPostings) {
    if (!Array.isArray(tuple) || tuple.length !== 5) {
      throw new SnapshotV2Error(':inverted-index/invalid-bucket', 'malformed posting tuple in bucket');
    }
    const pIdx = Number(tuple[0]);
    const eid = tuple[1];
    const cIdx = Number(tuple[2]);
    const dIdx = Number(tuple[3]);
    const kIdx = Number(tuple[4]);
    const packCid = bucket.packCids[pIdx];
    const cls = bucket.classes[cIdx];
    const dom = bucket.domains[dIdx];
    const kind = bucket.kinds[kIdx];
    if (
      typeof packCid !== 'string' ||
      typeof eid !== 'bigint' ||
      typeof cls !== 'string' ||
      typeof dom !== 'string' ||
      typeof kind !== 'string'
    ) {
      throw new SnapshotV2Error(':inverted-index/invalid-bucket', 'out-of-bounds string table index in bucket');
    }
    out.push({ packCid, eid, class: cls, domain: dom, kind });
  }
  return out;
}

export function lookupKeyInDecodedBucket(
  bucket: DecodedInvertedIndexBucket,
  normalizedKey: string,
): InvertedIndexPosting[] {
  const entries = bucket.entries;
  let lo = 0;
  let hi = entries.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const cmp = compareLexUtf8(entries[mid][0], normalizedKey);
    if (cmp === 0) {
      return hydrateBucketPostings(bucket, entries[mid][1]);
    }
    if (cmp < 0) lo = mid + 1;
    else hi = mid - 1;
  }
  return [];
}

function scanPrefixInDecodedBucketInternal(
  bucket: DecodedInvertedIndexBucket,
  normalizedPrefix: string,
  remainingLimit: number,
): { hits: Array<[string, InvertedIndexPosting[]]>; truncated: boolean } {
  if (remainingLimit <= 0) return { hits: [], truncated: false };
  const entries = bucket.entries;
  let lo = 0;
  let hi = entries.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (compareLexUtf8(entries[mid][0], normalizedPrefix) < 0) lo = mid + 1;
    else hi = mid;
  }
  const hits: Array<[string, InvertedIndexPosting[]]> = [];
  let count = 0;
  let truncated = false;
  for (let i = lo; i < entries.length; i++) {
    const [key, tuples] = entries[i];
    if (!key.startsWith(normalizedPrefix)) break;
    if (count >= remainingLimit) {
      if (tuples.length > 0) truncated = true;
      break;
    }
    const hydrated = hydrateBucketPostings(bucket, tuples);
    const room = remainingLimit - count;
    if (hydrated.length > room) {
      hits.push([key, hydrated.slice(0, room)]);
      count += room;
      truncated = true;
      break;
    }
    if (hydrated.length > 0) {
      hits.push([key, hydrated]);
      count += hydrated.length;
    }
  }
  return { hits, truncated };
}

export function scanPrefixInDecodedBucket(
  bucket: DecodedInvertedIndexBucket,
  normalizedPrefix: string,
  remainingLimit: number,
): Array<[string, InvertedIndexPosting[]]> {
  return scanPrefixInDecodedBucketInternal(bucket, normalizedPrefix, remainingLimit).hits;
}

async function readAndVerifyFrameAtOffset(
  rangeReader: AsyncRangeReader,
  expectedCid: string,
  fileOffset: number,
  frameLengthHint: number,
  options: InvertedIndexLookupOptions,
): Promise<Uint8Array | null> {
  const maxAvail = rangeReader.size - fileOffset;
  if (fileOffset < CARV2_DATA_OFFSET || maxAvail <= 0) return null;

  const initialLen = frameLengthHint > 0 ? Math.min(frameLengthHint, maxAvail) : Math.min(16384, maxAvail);
  const probe = await rangeReader.readRange(fileOffset, initialLen);
  const flen = decodeUvarint(probe, 0);
  const totalNeeded = flen.nextOffset + flen.value;
  if (totalNeeded > maxAvail) {
    throw new SnapshotV2Error(':car/truncated', `frame length ${totalNeeded} exceeds archive size`);
  }
  let frame: Uint8Array;
  if (probe.length < totalNeeded) {
    const rest = await rangeReader.readRange(fileOffset + probe.length, totalNeeded - probe.length);
    frame = concatBytes([probe, rest]);
  } else {
    frame = probe.subarray(0, totalNeeded);
  }
  const gotCid = parseCidBytes(frame, flen.nextOffset);
  if (gotCid.cid !== expectedCid) {
    return null;
  }
  const payload = frame.slice(gotCid.nextOffset, totalNeeded);
  verifyBlock(expectedCid, payload, options.multihash);
  const unwrapped = maybeDecompressPageBlock(expectedCid, payload, options.compression);
  if (unwrapped.wasCompressed && unwrapped.plaintextCid !== expectedCid) {
    options.onCidBeforeRead?.(unwrapped.plaintextCid);
  }
  return unwrapped.bytes;
}

/**
 * Execute a lazy Range lookup against a `yataverse.snapshot-v2.inverted-index/v1`
 * CARv2 pack. For single-key lookups, reads the root directory in Range 1 (within the
 * initial 64 KiB prefetch window) and fetches only the single matching bucket in Range 2.
 */
export async function lookupInvertedIndexOverRangeReader(
  source: Uint8Array | AsyncRangeReader,
  request: InvertedIndexLookupRequest,
  options: InvertedIndexLookupOptions = {},
): Promise<InvertedIndexLookupResult> {
  const rawReader: AsyncRangeReader = source instanceof Uint8Array ? new MemoryRangeReader(source) : source;
  const limit = Math.max(1, Math.min(MAX_INVERTED_INDEX_LIMIT, Math.trunc(request.limit ?? DEFAULT_INVERTED_INDEX_LIMIT)));

  // Range 1: prefetch initial 64 KiB header + CARv1 root directory window in 1 Range read.
  const winLen = Math.min(rawReader.size, 65536);
  const initialWindow = winLen > 0 ? await rawReader.readRange(0, winLen) : new Uint8Array(0);
  const rangeReader: AsyncRangeReader = {
    size: rawReader.size,
    async readRange(offset: number, length: number): Promise<Uint8Array> {
      if (offset >= 0 && offset + length <= initialWindow.length) {
        return initialWindow.subarray(offset, offset + length);
      }
      return rawReader.readRange(offset, length);
    },
  };

  const head = await rangeReader.readRange(0, CARV2_DATA_OFFSET);
  const parsedHdr = parseCarV2Header(head, rangeReader.size);
  const hdrProbe = await rangeReader.readRange(parsedHdr.dataOffset, Math.min(4096, parsedHdr.dataSize));
  const { roots, headerFrameLength } = parseCarV1HeaderRoots(hdrProbe);
  const rootCid = roots[0];
  options.onCidBeforeRead?.(rootCid);

  let carFallback: AsyncCarV2Reader | null = null;
  const getCarFallback = async (): Promise<AsyncCarV2Reader> => {
    if (!carFallback) {
      carFallback = await AsyncCarV2Reader.open(rangeReader, options.multihash);
    }
    return carFallback;
  };

  let rootBytes = await readAndVerifyFrameAtOffset(
    rangeReader,
    rootCid,
    parsedHdr.dataOffset + headerFrameLength,
    0,
    options,
  );
  if (rootBytes === null) {
    const car = await getCarFallback();
    const raw = await car.getBlock(rootCid, { verify: true });
    const unwrapped = maybeDecompressPageBlock(rootCid, raw, options.compression);
    if (unwrapped.wasCompressed && unwrapped.plaintextCid !== rootCid) {
      options.onCidBeforeRead?.(unwrapped.plaintextCid);
    }
    rootBytes = unwrapped.bytes;
  }

  const root = validateInvertedIndexRoot(decodeCanonicalDagCbor(rootBytes));
  const bucketCount = Number(root.bucketCount);

  const readBucket = async (locator: InvertedIndexBucketLocator): Promise<DecodedInvertedIndexBucket> => {
    options.onCidBeforeRead?.(locator.cid);
    let bucketBytes: Uint8Array | null = null;
    if (locator.fileOffset >= CARV2_DATA_OFFSET && locator.frameLength > 0 && locator.fileOffset + locator.frameLength <= parsedHdr.dataOffset + parsedHdr.dataSize) {
      bucketBytes = await readAndVerifyFrameAtOffset(
        rangeReader,
        locator.cid,
        locator.fileOffset,
        locator.frameLength,
        options,
      );
    }
    if (bucketBytes === null) {
      const car = await getCarFallback();
      const raw = await car.getBlock(locator.cid, { verify: true });
      const unwrapped = maybeDecompressPageBlock(locator.cid, raw, options.compression);
      if (unwrapped.wasCompressed && unwrapped.plaintextCid !== locator.cid) {
        options.onCidBeforeRead?.(unwrapped.plaintextCid);
      }
      bucketBytes = unwrapped.bytes;
    }
    return decodeInvertedIndexBucket(bucketBytes);
  };

  const matchesByKey: Record<string, InvertedIndexPosting[]> = {};
  let totalMatches = 0;
  let truncated = false;

  if (request.keys && request.keys.length > 0) {
    if (request.keys.length > MAX_INVERTED_INDEX_LOOKUP_KEYS) {
      throw new SnapshotV2Error(
        ':inverted-index/too-many-keys',
        `keys exceeds max ${MAX_INVERTED_INDEX_LOOKUP_KEYS}`,
      );
    }
    const bucketToKeys = new Map<number, string[]>();
    const uniqueNormKeys: string[] = [];
    const seenKeys = new Set<string>();
    for (const rawKey of request.keys) {
      const norm = normalizeInvertedIndexKey(rawKey);
      if (!norm || seenKeys.has(norm)) continue;
      seenKeys.add(norm);
      uniqueNormKeys.push(norm);
      matchesByKey[norm] = [];
      const bIdx = invertedIndexBucketForKey(norm, bucketCount);
      let list = bucketToKeys.get(bIdx);
      if (!list) {
        list = [];
        bucketToKeys.set(bIdx, list);
      }
      list.push(norm);
    }

    for (const [bIdx, bucketKeys] of bucketToKeys.entries()) {
      if (totalMatches >= limit) {
        truncated = true;
        break;
      }
      const locator = getBucketLocator(root, bIdx);
      if (!locator) continue;
      const decodedBucket = await readBucket(locator);
      for (const normKey of bucketKeys) {
        const hits = lookupKeyInDecodedBucket(decodedBucket, normKey);
        if (hits.length === 0) continue;
        const remaining = limit - totalMatches;
        if (hits.length > remaining) {
          matchesByKey[normKey] = hits.slice(0, remaining);
          totalMatches += remaining;
          truncated = true;
          break;
        }
        matchesByKey[normKey] = hits;
        totalMatches += hits.length;
      }
    }
  } else if (typeof request.prefix === 'string' && request.prefix.trim().length > 0) {
    const normPrefix = normalizeInvertedIndexKey(request.prefix);
    for (let bIdx = 0; bIdx < bucketCount; bIdx++) {
      if (totalMatches >= limit) {
        truncated = true;
        break;
      }
      const locator = getBucketLocator(root, bIdx);
      if (!locator) continue;
      const decodedBucket = await readBucket(locator);
      const scanned = scanPrefixInDecodedBucketInternal(decodedBucket, normPrefix, limit - totalMatches);
      for (const [k, hits] of scanned.hits) {
        matchesByKey[k] = hits;
        totalMatches += hits.length;
      }
      if (scanned.truncated) truncated = true;
    }
  }

  return {
    rootCid,
    root,
    matchesByKey,
    totalMatches,
    truncated,
  };
}
