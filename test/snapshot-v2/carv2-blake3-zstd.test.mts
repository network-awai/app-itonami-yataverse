import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as zlib from 'node:zlib';
import {
  BlockStore,
  CARV2_DATA_OFFSET,
  CARV2_INDEX_MULTIHASH_SORTED,
  CODEC_DAG_CBOR,
  CODEC_RAW,
  COMPRESSED_PAGE_ENVELOPE_SCHEMA,
  CidLink,
  ExactF64,
  MH_BLAKE3,
  MH_SHA2_256,
  MemoryRangeReader,
  SnapshotV2Error,
  blake3Bytes,
  bytesToHex,
  decodeCompressedPageEnvelope,
  decodeMultihashIndexSorted,
  encodeCarV2,
  encodeCompressedPageEnvelope,
  encodeDagCborBlock,
  encodeMultihashIndexSorted,
  encodeRawBlock,
  encodeUtf8,
  makeCidV1,
  maybeCompressPageBlock,
  openCarV2Async,
  openCarV2Sync,
  openSnapshotV2,
  packBoolColumn,
  packCsrPage,
  packF64Column,
  packI64Column,
  packUtf8Column,
  sha256Bytes,
  verifyBlock,
  writeSnapshotV2,
  xxHash64,
  zstdDecompress,
  type EdgeRecord,
  type EntityRecord,
} from '../../src/snapshot-v2/index.mts';
import { createNodeZstdCodec, isNodeZstdAvailable } from '../../src/snapshot-v2/zstd-node-codec.mts';

function assertRefusalCode(fn: () => unknown, expectedCode: string): void {
  assert.throws(fn, (err: unknown) => {
    assert.ok(err instanceof SnapshotV2Error, `expected SnapshotV2Error, got ${String(err)}`);
    assert.equal(err.code, expectedCode, `expected code ${expectedCode}, got ${err.code}: ${err.detail}`);
    return true;
  });
}

async function assertAsyncRefusalCode(fn: () => Promise<unknown>, expectedCode: string): Promise<void> {
  await assert.rejects(fn, (err: unknown) => {
    assert.ok(err instanceof SnapshotV2Error, `expected SnapshotV2Error, got ${String(err)}`);
    assert.equal(err.code, expectedCode, `expected code ${expectedCode}, got ${err.code}: ${err.detail}`);
    return true;
  });
}

function makeSampleDataset(count: number): { entities: EntityRecord[]; edges: EdgeRecord[]; schemaCid: CidLink } {
  const entities: EntityRecord[] = [];
  const edges: EdgeRecord[] = [];
  const baseCid = encodeRawBlock(encodeUtf8('shared-source-form-compression-test')).cid;
  const schemaCid = new CidLink(
    'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy',
    ':cid/ontology',
  );
  for (let i = 1; i <= count; i++) {
    const eid = BigInt(i);
    entities.push({
      eid,
      entityClass: i % 3 === 0 ? ':kotoba/NativeModule' : ':kotoba/CompatModule',
      name: `mod.compress.domain-${i % 8}.item-${String(i).padStart(4, '0')}`,
      domain: `domain-repeated-prefix-${i % 8}`,
      relPath: `lang/compat/domain-repeated-prefix-${i % 8}/module-${String(i).padStart(4, '0')}.kotoba`,
      byteSize: BigInt(i * 128),
      lineCount: BigInt(40 + (i % 20)),
      symbolCount: BigInt(5 + (i % 10)),
      exportCount: BigInt(i % 4),
      commentRatio: ExactF64.fromNumber(0.25),
      isPureForm: i % 2 === 0,
      hasExports: true,
      sourceCid: new CidLink(baseCid, ':cid/source-form'),
      txEpoch: 1n,
    });
    if (i > 1 && i <= 60) {
      edges.push({ srcEid: eid, relKind: ':kotoba/requires', dstEid: 1n });
    }
    if (i < count) {
      edges.push({ srcEid: eid, relKind: ':kotoba/requires', dstEid: BigInt(i + 1) });
    }
  }
  return { entities, edges, schemaCid };
}

// ═══════════════════════════════════════════════════════════════════════════════
// 1. CARv2 0x0401 Multi-Hash (SHA-256 0x12 + BLAKE3 0x1e)
// ═══════════════════════════════════════════════════════════════════════════════

test('CARv2 0x0401: SHA-256 default compatibility & fail-closed :carv2/blake3-index-forbidden', async () => {
  const raw = encodeUtf8('blake3-forbidden-by-default');
  const b3 = encodeRawBlock(raw, MH_BLAKE3);
  const s2 = encodeRawBlock(raw, MH_SHA2_256);

  // Default verifyBlock rejects BLAKE3, accepts with allowBlake3 or allowedMultihashes
  verifyBlock(s2.cid, raw);
  assertRefusalCode(() => verifyBlock(b3.cid, raw), ':unsupported-multihash');
  verifyBlock(b3.cid, raw, { allowBlake3: true });
  verifyBlock(b3.cid, raw, { allowedMultihashes: [MH_BLAKE3] });

  // Default encodeMultihashIndexSorted & encodeCarV2 refuse BLAKE3 with :carv2/blake3-index-forbidden
  assertRefusalCode(
    () => encodeMultihashIndexSorted([{ cid: b3.cid, payloadOffset: 59 }]),
    ':carv2/blake3-index-forbidden',
  );
  assertRefusalCode(
    () => encodeCarV2([s2.cid], [{ cid: s2.cid, bytes: raw }, { cid: b3.cid, bytes: raw }]),
    ':carv2/blake3-index-forbidden',
  );

  // Pack with allowBlake3: true -> default reader without allowBlake3 MUST fail closed!
  const packed = encodeCarV2(
    [s2.cid],
    [{ cid: s2.cid, bytes: raw }, { cid: b3.cid, bytes: raw }],
    { includeIndex: true, verifyInputBlocks: true, allowBlake3: true },
  );
  const idxBytes = packed.archiveBytes.subarray(packed.indexOffset);
  assertRefusalCode(() => decodeMultihashIndexSorted(idxBytes), ':carv2/blake3-index-forbidden');
  assertRefusalCode(() => openCarV2Sync(packed.archiveBytes), ':carv2/blake3-index-forbidden');
  await assertAsyncRefusalCode(() => openCarV2Async(packed.archiveBytes), ':carv2/blake3-index-forbidden');
});

test('CARv2 0x0401: BLAKE3-only pack round-trip (sync & async)', async () => {
  const blocks = Array.from({ length: 12 }, (_, i) => {
    const raw = encodeUtf8(`wnfs-blake3-only-block-${String(i).padStart(2, '0')}`);
    const { cid } = encodeRawBlock(raw, MH_BLAKE3);
    assert.ok(cid.startsWith('bafkr4i'), `expected BLAKE3 raw CIDv1 prefix bafkr4i, got ${cid}`);
    return { cid, bytes: raw };
  });

  const packed = encodeCarV2([blocks[0].cid], blocks, {
    includeIndex: true,
    verifyInputBlocks: true,
    allowedMultihashes: [MH_BLAKE3],
  });

  const syncReader = openCarV2Sync(packed.archiveBytes, { allowedMultihashes: [MH_BLAKE3] });
  assert.equal(syncReader.indexedBlockCount, 12);
  assert.equal(syncReader.indexBuckets.length, 1);
  assert.equal(syncReader.indexBuckets[0].mhCode, MH_BLAKE3);
  assert.equal(syncReader.indexBuckets[0].recordCount, 12);
  for (const blk of blocks) {
    assert.deepEqual(syncReader.getBlock(blk.cid, { verify: true }), blk.bytes);
  }

  const asyncReader = await openCarV2Async(new MemoryRangeReader(packed.archiveBytes), { allowBlake3: true });
  assert.equal(asyncReader.indexedBlockCount, 12);
  for (const blk of blocks) {
    assert.deepEqual(await asyncReader.getBlock(blk.cid, { verify: true }), blk.bytes);
  }
});

test('CARv2 0x0401: Mixed SHA-256 + BLAKE3 golden vector & partial Range round-trip', async () => {
  const b0 = encodeRawBlock(encodeUtf8('awai-fs/sha256-block-0'), MH_SHA2_256);
  const b1 = encodeRawBlock(encodeUtf8('awai-fs/blake3-block-0'), MH_BLAKE3);
  const b2 = encodeRawBlock(encodeUtf8('awai-fs/sha256-block-1'), MH_SHA2_256);
  const b3 = encodeRawBlock(encodeUtf8('awai-fs/blake3-block-1'), MH_BLAKE3);
  const rootPayload = {
    schema: 'awai.carv2-multihash.golden/v1',
    sha256_links: [new CidLink(b0.cid), new CidLink(b2.cid)],
    blake3_links: [new CidLink(b1.cid), new CidLink(b3.cid)],
  };
  const root = encodeDagCborBlock(rootPayload, MH_SHA2_256);

  // Frozen cross-implementation CIDs (documented in docs/snapshot-v2-blake3-zstd.md for network-awai/awai-fs)
  assert.equal(root.cid, 'bafyreie25npnqsfkt7jgpaill4pl5feci5k7dgpbgmkbujugyisyuwq4ii');
  assert.equal(b0.cid, 'bafkreigmwem2455erd6qdqdjjrexhr6ys3ik3h2u5cy4h5m6kw6ggjhkl4');
  assert.equal(b1.cid, 'bafkr4iemlekvqnlmokjxf4ujno4f3pekuujiwpehugrm44nizidxeds4ru');
  assert.equal(b2.cid, 'bafkreid4nwsukze6cm2snpy6m5r736zrhygul3oppy7aek62d77osgwitu');
  assert.equal(b3.cid, 'bafkr4idad4zom5u7pus7xb3wxrm6zyqz72ndemab6c2zznmwqqhxahfxgm');

  const blocks = [
    { cid: root.cid, bytes: root.raw },
    { cid: b0.cid, bytes: b0.raw },
    { cid: b1.cid, bytes: b1.raw },
    { cid: b2.cid, bytes: b2.raw },
    { cid: b3.cid, bytes: b3.raw },
  ];
  const packed = encodeCarV2([root.cid], blocks, {
    includeIndex: true,
    verifyInputBlocks: true,
    allowBlake3: true,
  });

  // Frozen CARv2 mixed multi-hash golden vector digests & offsets
  assert.equal(packed.archiveBytes.length, 870);
  assert.equal(packed.dataOffset, CARV2_DATA_OFFSET);
  assert.equal(packed.dataSize, 565);
  assert.equal(packed.indexOffset, 616);
  assert.equal(packed.indexSize, 254);
  assert.equal(
    bytesToHex(sha256Bytes(packed.archiveBytes)),
    '1663465bf0e4454d35f857ece49df364324bc45ec5cc6c4a314878867ddda64b',
  );
  assert.equal(
    bytesToHex(blake3Bytes(packed.archiveBytes)),
    '935442b2839beb79c937fb79192487cf2f9bde02fc61840d6d26cc411d97bf2e',
  );
  assert.equal(
    bytesToHex(sha256Bytes(packed.archiveBytes.subarray(packed.indexOffset))),
    '880581688409b15fc05f3d961503f1105825e4fe5e5ae86932e50fecbb713555',
  );

  // Sync reader round-trip + bucket ordering check (0x12 before 0x1e)
  const syncMem = new MemoryRangeReader(packed.archiveBytes);
  const syncReader = openCarV2Sync(syncMem, { allowBlake3: true });
  assert.equal(syncReader.indexedBlockCount, 5);
  assert.deepEqual(
    syncReader.indexBuckets.map((b) => [b.mhCode, b.recordCount, b.recordWidth]),
    [[MH_SHA2_256, 3, 40], [MH_BLAKE3, 2, 40]],
  );
  for (const blk of blocks) {
    assert.equal(syncReader.hasBlock(blk.cid), true);
    assert.deepEqual(syncReader.getBlock(blk.cid, { verify: true }), blk.bytes);
  }

  // Contiguous range hydration across mixed SHA-256 + BLAKE3 frames
  const spanStart = packed.entries[1].fileOffset;
  const lastEntry = packed.entries[4];
  const spanLen = lastEntry.fileOffset + lastEntry.frameLength - spanStart;
  const span = syncReader.readContiguousRange(spanStart, spanLen, { verify: true });
  assert.equal(span.size, 4);
  for (let i = 1; i <= 4; i++) {
    assert.deepEqual(span.get(blocks[i].cid), blocks[i].bytes);
  }

  // Async partial Range reader round-trip (HTTP/R2 compatible)
  const asyncMem = new MemoryRangeReader(packed.archiveBytes);
  const asyncReader = await openCarV2Async(asyncMem, { allowedMultihashes: [MH_SHA2_256, MH_BLAKE3] });
  assert.equal(asyncReader.indexedBlockCount, 5);
  for (const blk of blocks) {
    assert.deepEqual(await asyncReader.getBlock(blk.cid, { verify: true }), blk.bytes);
  }
  const asyncSpan = await asyncReader.readContiguousRange(spanStart, spanLen, { verify: true });
  assert.equal(asyncSpan.size, 4);
});

test('CARv2 0x0401 negative controls: unsorted/duplicate/unknown buckets, width, truncation, maxRecords, characteristics, 1-bit BLAKE3 tamper', async () => {
  const s1 = encodeRawBlock(encodeUtf8('neg-s1'), MH_SHA2_256);
  const s2 = encodeRawBlock(encodeUtf8('neg-s2'), MH_SHA2_256);
  const b1 = encodeRawBlock(encodeUtf8('neg-b1'), MH_BLAKE3);
  const b2 = encodeRawBlock(encodeUtf8('neg-b2'), MH_BLAKE3);

  const validIdx = encodeMultihashIndexSorted(
    [
      { cid: s1.cid, payloadOffset: 59 },
      { cid: s2.cid, payloadOffset: 120 },
      { cid: b1.cid, payloadOffset: 180 },
      { cid: b2.cid, payloadOffset: 240 },
    ],
    { allowBlake3: true },
  );

  // Layout of validIdx:
  // [0..1]   varint(0x0401)
  // [2..5]   u32le(2)
  // [6..109] bucket 0 (0x12): 12B group hdr + 12B width hdr + 80B table = 104B
  // [110..213] bucket 1 (0x1e): 12B group hdr + 12B width hdr + 80B table = 104B
  assert.equal(validIdx.length, 2 + 4 + 104 + 104);

  // 1. numCodes === 0
  const zeroCodes = validIdx.slice(0, 6);
  new DataView(zeroCodes.buffer).setUint32(2, 0, true);
  assertRefusalCode(() => decodeMultihashIndexSorted(zeroCodes, { allowBlake3: true }), ':car/empty-index');

  // 2. Unsorted mhCode buckets (swap 0x1e before 0x12)
  const unsortedCodes = new Uint8Array(validIdx.length);
  unsortedCodes.set(validIdx.subarray(0, 6), 0);
  unsortedCodes.set(validIdx.subarray(110, 214), 6);
  unsortedCodes.set(validIdx.subarray(6, 110), 110);
  assertRefusalCode(
    () => decodeMultihashIndexSorted(unsortedCodes, { allowBlake3: true }),
    ':car/index-unsorted-codes',
  );

  // 3. Duplicate mhCode bucket (0x12 twice)
  const dupCodes = new Uint8Array(validIdx.length);
  dupCodes.set(validIdx.subarray(0, 6), 0);
  dupCodes.set(validIdx.subarray(6, 110), 6);
  dupCodes.set(validIdx.subarray(6, 110), 110);
  assertRefusalCode(
    () => decodeMultihashIndexSorted(dupCodes, { allowBlake3: true }),
    ':car/index-duplicate-code',
  );

  // 4. Unknown mhCode (0x1b = keccak-256)
  const unknownCode = validIdx.slice();
  new DataView(unknownCode.buffer).setBigUint64(110, 0x1bn, true);
  assertRefusalCode(
    () => decodeMultihashIndexSorted(unknownCode, { allowBlake3: true }),
    ':car/unsupported-index',
  );

  // 5. Invalid width (width !== 40, e.g. 36 -> 28-byte digest)
  const badWidth = validIdx.slice();
  new DataView(badWidth.buffer).setUint32(6 + 12, 36, true);
  assertRefusalCode(
    () => decodeMultihashIndexSorted(badWidth, { allowBlake3: true }),
    ':car/invalid-index-width',
  );

  // 6. Unsorted digest entries inside bucket 0x1e (swap first and second 40B records)
  const unsortedEntries = validIdx.slice();
  const b1TableStart = 110 + 24;
  const rec0 = validIdx.slice(b1TableStart, b1TableStart + 40);
  const rec1 = validIdx.slice(b1TableStart + 40, b1TableStart + 80);
  unsortedEntries.set(rec1, b1TableStart);
  unsortedEntries.set(rec0, b1TableStart + 40);
  assertRefusalCode(
    () => decodeMultihashIndexSorted(unsortedEntries, { allowBlake3: true }),
    ':car/index-unsorted',
  );

  // 7. Truncated index buffers
  for (const cut of [1, 4, 10, 20, 60, validIdx.length - 1]) {
    assert.throws(
      () => decodeMultihashIndexSorted(validIdx.subarray(0, cut), { allowBlake3: true }),
      (err: unknown) => err instanceof SnapshotV2Error,
    );
  }

  // 8. Trailing bytes after index
  const withTrailing = new Uint8Array(validIdx.length + 1);
  withTrailing.set(validIdx, 0);
  assertRefusalCode(
    () => decodeMultihashIndexSorted(withTrailing, { allowBlake3: true }),
    ':car/index-trailing-bytes',
  );

  // 9. maxRecords overflow
  assertRefusalCode(
    () => decodeMultihashIndexSorted(validIdx, { allowBlake3: true, maxRecords: 3 }),
    ':car/index-max-records',
  );

  // 10. Non-zero CARv2 characteristics bitfield rejected fail-closed
  const packed = encodeCarV2(
    [b1.cid],
    [{ cid: b1.cid, bytes: b1.raw }, { cid: s1.cid, bytes: s1.raw }],
    { includeIndex: true, allowBlake3: true },
  );
  const badChars = packed.archiveBytes.slice();
  badChars[11] = 0x01; // characteristics byte 0 != 0
  assertRefusalCode(() => openCarV2Sync(badChars, { allowBlake3: true }), ':car/unsupported-characteristics');
  await assertAsyncRefusalCode(
    () => openCarV2Async(badChars, { allowBlake3: true }),
    ':car/unsupported-characteristics',
  );

  // 11. 1-bit BLAKE3 payload tamper caught fail-closed across verifyBlock, sync, async, contiguous range
  const tamperedRaw = b1.raw.slice();
  tamperedRaw[0] ^= 0x01;
  assertRefusalCode(() => verifyBlock(b1.cid, tamperedRaw, { allowBlake3: true }), ':block/cid-mismatch');

  const tamperedArchive = packed.archiveBytes.slice();
  tamperedArchive[packed.entries[0].blockOffset] ^= 0x01;
  const syncR = openCarV2Sync(tamperedArchive, { allowBlake3: true });
  assertRefusalCode(() => syncR.getBlock(b1.cid, { verify: true }), ':block/cid-mismatch');
  assertRefusalCode(
    () => syncR.readContiguousRange(packed.entries[0].fileOffset, packed.entries[0].frameLength, { verify: true }),
    ':block/cid-mismatch',
  );
  const asyncR = await openCarV2Async(tamperedArchive, { allowBlake3: true });
  await assertAsyncRefusalCode(() => asyncR.getBlock(b1.cid, { verify: true }), ':block/cid-mismatch');
});

// ═══════════════════════════════════════════════════════════════════════════════
// 2. Pure-TS RFC 8878 Zstd Decoder Cross-Verification vs node:zlib
// ═══════════════════════════════════════════════════════════════════════════════

test('zstd-pure: cross-verified against node:zlib.zstdCompressSync across 24+ diverse payloads, levels, and checksum modes', () => {
  assert.equal(isNodeZstdAvailable(), true, 'Node 22.15+/24+/26+ node:zlib zstd must be available');

  const { entities, edges } = makeSampleDataset(256);
  const adj = new Map<bigint, Array<[string, bigint]>>();
  for (const ed of edges) {
    let list = adj.get(ed.srcEid);
    if (!list) { list = []; adj.set(ed.srcEid, list); }
    list.push([ed.relKind, ed.dstEid]);
  }
  const cborProllyLeaf = encodeDagCborBlock({
    kind: 'leaf',
    entries: entities.slice(0, 128).map((e) => [
      `k:${e.domain}:${String(e.eid).padStart(6, '0')}`,
      [e.eid, e.name, e.domain, e.relPath, e.byteSize, e.commentRatio],
    ]),
  }).raw;

  const payloads: Array<[string, Uint8Array]> = [
    ['empty-0B', new Uint8Array(0)],
    ['single-byte', Uint8Array.of(0x7f)],
    ['two-bytes', Uint8Array.of(0x00, 0xff)],
    ['three-bytes', encodeUtf8('abc')],
    ['short-ascii-15B', encodeUtf8('yataverse-zstd!')],
    ['rle-64B', new Uint8Array(64).fill(0x55)],
    ['rle-10KiB', new Uint8Array(10_240).fill(0xaa)],
    ['rle-200KiB-multiblock', new Uint8Array(204_800).fill(0x33)],
    ['alternating-2byte-pattern-16KiB', Uint8Array.from({ length: 16_384 }, (_, i) => (i & 1 ? 0xfe : 0x01))],
    ['short-repeat-text', encodeUtf8('kotoba/oac/v1 '.repeat(120))],
    ['prolly-leaf-dag-cbor', cborProllyLeaf],
    ['column-i64-256', packI64Column(entities.map((e) => e.byteSize))],
    ['column-utf8-256', packUtf8Column(entities.map((e) => e.relPath))],
    ['column-f64-256', packF64Column(entities.map((e) => e.commentRatio))],
    ['column-bool-256', packBoolColumn(entities.map((e) => e.isPureForm))],
    ['csr-page-256', packCsrPage(entities.map((e) => e.eid), adj)],
    ['random-32B', new Uint8Array(randomBytes(32))],
    ['random-4KiB', new Uint8Array(randomBytes(4096))],
    ['random-150KiB-multiblock', new Uint8Array(randomBytes(150_000))],
    ['mixed-random-and-zeros-96KiB', (() => {
      const b = new Uint8Array(98_304);
      b.set(randomBytes(16_384), 0);
      b.fill(0x41, 16_384, 49_152);
      b.set(randomBytes(16_384), 49_152);
      b.set(encodeUtf8('repeat-segment-for-offset-reuse-1234567890!'.repeat(700)).subarray(0, 32_768), 65_536);
      return b;
    })()],
    ['high-entropy-256-alphabet-huffman-fse', (() => {
      // Skewed 256-byte alphabet to trigger FSE-compressed Huffman weights and 4-stream decoding
      const out = new Uint8Array(40_000);
      for (let i = 0; i < out.length; i++) {
        out[i] = i % 3 === 0 ? (i % 16) : ((i * 73 + (i >> 3)) & 0xff);
      }
      return out;
    })()],
    ['large-structured-multiblock-280KiB', encodeUtf8(
      Array.from({ length: 2800 }, (_, i) =>
        `{"eid":${i},"class":":kotoba/CompatModule","domain":"dom-${i % 17}","path":"lang/compat/d${i % 17}/m${i}.kotoba","bytes":${i * 256}}`
      ).join('\n'),
    )],
    ['long-match-distance-192KiB', (() => {
      const seed = encodeUtf8(
        Array.from({ length: 1500 }, (_, i) => `block-anchor-${i}-payload-${(i * 37) % 997};`).join(''),
      );
      const out = new Uint8Array(seed.length * 4);
      for (let k = 0; k < 4; k++) out.set(seed, k * seed.length);
      return out;
    })()],
    ['single-stream-small-huffman-250B', encodeUtf8('abracadabra! '.repeat(20))],
  ];

  assert.ok(payloads.length >= 24, `expected >= 24 test payloads, got ${payloads.length}`);

  const zConsts = zlib.constants as unknown as Record<string, number>;
  // Test levels 1, 3, 9, 19 with both checksum=0 and checksum=1, plus unknown Frame_Content_Size
  for (const [name, raw] of payloads) {
    for (const [level, checksum, contentSizeFlag] of [
      [1, 0, 1],
      [3, 1, 1],
      [9, 1, 0],
      [19, 1, 1],
    ] as const) {
      const compressed = new Uint8Array(
        zlib.zstdCompressSync(raw, {
          params: {
            [zConsts.ZSTD_c_compressionLevel]: level,
            [zConsts.ZSTD_c_checksumFlag]: checksum,
            [zConsts.ZSTD_c_contentSizeFlag]: contentSizeFlag,
          },
        }),
      );
      const decoded = zstdDecompress(compressed, {
        maxOutputBytes: 16 * 1024 * 1024,
        maxWindowBytes: 16 * 1024 * 1024,
      });
      assert.deepEqual(
        decoded,
        raw,
        `zstdDecompress mismatch on payload=${name} level=${level} checksum=${checksum} fcs=${contentSizeFlag}`,
      );
    }
  }

  // Verify xxHash64 reference test vector (empty string with seed 0 = 0xef46db3751d8e999n)
  assert.equal(xxHash64(new Uint8Array(0), 0n), 0xef46db3751d8e999n);
});

test('zstd-pure & zstd-node-codec negative controls: corrupted frames, truncation, zip-bomb caps, skippable frames, dict ID', () => {
  const nodeCodec = createNodeZstdCodec({ level: 3, checksum: true });
  const sample = encodeUtf8('yataverse-zstd-integrity-check-payload! '.repeat(200));
  const compressed = nodeCodec.compress(sample);

  // Node codec round-trip & pure-TS cross-decode
  assert.deepEqual(nodeCodec.decompress(compressed), sample);
  assert.deepEqual(zstdDecompress(compressed), sample);

  // 1. Invalid magic
  const badMagic = compressed.slice();
  badMagic[0] ^= 0xff;
  assertRefusalCode(() => zstdDecompress(badMagic), ':zstd/invalid-magic');

  // 2. Skippable frame rejected cleanly
  const skippable = Uint8Array.from([0x50, 0x2a, 0x4d, 0x18, 0x00, 0x00, 0x00, 0x00]);
  assertRefusalCode(() => zstdDecompress(skippable), ':zstd/skippable-frame-unsupported');

  // 3. Reserved bit set in FHD
  const reservedBit = compressed.slice();
  reservedBit[4] |= 0x08;
  assertRefusalCode(() => zstdDecompress(reservedBit), ':zstd/reserved-bit-set');

  // 4. Non-empty Dictionary_ID rejected cleanly
  // Construct minimal frame header with Single_Segment=1, DictID_Flag=1 (1B dictId = 0x07), FCS=0 (1B = 0)
  const withDict = Uint8Array.from([0x28, 0xb5, 0x2f, 0xfd, 0x21, 0x07, 0x00, 0x01, 0x00, 0x00]);
  assertRefusalCode(() => zstdDecompress(withDict), ':zstd/dictionary-unsupported');

  // 5. 1-bit flip in checksum trailer caught with :zstd/checksum-mismatch
  const badChecksum = compressed.slice();
  badChecksum[badChecksum.length - 1] ^= 0x01;
  assertRefusalCode(() => zstdDecompress(badChecksum), ':zstd/checksum-mismatch');

  // 6. 1-bit flip in compressed block body fails closed
  const badBody = compressed.slice();
  badBody[Math.floor(compressed.length / 2)] ^= 0x04;
  assert.throws(() => zstdDecompress(badBody), (err: unknown) => err instanceof SnapshotV2Error);

  // 7. Truncated frame at multiple cut points fails closed
  for (let cut = 0; cut < compressed.length; cut += Math.max(1, Math.floor(compressed.length / 10))) {
    assert.throws(
      () => zstdDecompress(compressed.subarray(0, cut)),
      (err: unknown) => err instanceof SnapshotV2Error,
    );
  }

  // 8. Trailing garbage byte after frame fails closed
  const trailing = new Uint8Array(compressed.length + 1);
  trailing.set(compressed, 0);
  assertRefusalCode(() => zstdDecompress(trailing), ':zstd/trailing-bytes');

  // 9. Zip-bomb protection: Frame_Content_Size exceeds maxOutputBytes BEFORE decoding
  // Synthesize a tiny frame claiming 1 GiB Frame_Content_Size (4-byte FCS, Single_Segment=1 -> FHD=0xa0)
  const zipBombHeader = new Uint8Array(12);
  zipBombHeader.set([0x28, 0xb5, 0x2f, 0xfd, 0xa0], 0);
  new DataView(zipBombHeader.buffer).setUint32(5, 1024 * 1024 * 1024, true); // 1 GiB
  assertRefusalCode(
    () => zstdDecompress(zipBombHeader, { maxOutputBytes: 1024 * 1024 }),
    ':zstd/max-output-exceeded',
  );

  // Real compressed frame rejected when maxOutputBytes < sample.length (both pure-TS and Node adapter)
  assertRefusalCode(
    () => zstdDecompress(compressed, { maxOutputBytes: sample.length - 1 }),
    ':zstd/max-output-exceeded',
  );
  assertRefusalCode(
    () => nodeCodec.decompress(compressed, { maxOutputBytes: sample.length - 1 }),
    ':zstd/max-output-exceeded',
  );

  // 10. Window_Descriptor DoS guard: exponent=25 -> windowLog=35 (32 GiB) rejected BEFORE decoding
  const hugeWindow = Uint8Array.from([0x28, 0xb5, 0x2f, 0xfd, 0x00, 25 << 3, 0x01, 0x00, 0x00]);
  assertRefusalCode(
    () => zstdDecompress(hugeWindow, { maxWindowBytes: 16 * 1024 * 1024 }),
    ':zstd/window-too-large',
  );
});

// ═══════════════════════════════════════════════════════════════════════════════
// 3. Per-Page Compression Envelope & Snapshot v2 Integration
// ═══════════════════════════════════════════════════════════════════════════════

test('page-compression: 1/16 savings threshold, zip-bomb pre-check, length mismatch & plaintext CID tamper fail closed', () => {
  const nodeCodec = createNodeZstdCodec({ level: 3, checksum: true });

  // Compressible block -> wrapped in yataverse.snapshot-v2.compressed-page/v1
  const compressible = encodeUtf8('repetitive-column-chunk-entry-'.repeat(100));
  const { cid: compPlainCid } = encodeRawBlock(compressible);
  const compRes = maybeCompressPageBlock(compressible, compPlainCid, { compress: nodeCodec.compress });
  assert.equal(compRes.compressed, true);
  assert.ok(compRes.storedBytesLength * 16 < compRes.rawBytesLength * 15);
  assert.notEqual(compRes.cid, compPlainCid);

  // Decode using default pure-TS zstdDecompress (zero node:zlib needed on read!)
  const unwrapped = decodeCompressedPageEnvelope(compRes.bytes);
  assert.deepEqual(unwrapped.bytes, compressible);
  assert.equal(unwrapped.plaintextCid, compPlainCid);
  assert.equal(unwrapped.uncompressedBytes, BigInt(compressible.length));

  // Incompressible random block -> 1/16 rule leaves it RAW unchanged!
  const incompressible = new Uint8Array(randomBytes(4096));
  const { cid: randCid } = encodeRawBlock(incompressible);
  const randRes = maybeCompressPageBlock(incompressible, randCid, { compress: nodeCodec.compress });
  assert.equal(randRes.compressed, false);
  assert.equal(randRes.cid, randCid);
  assert.deepEqual(randRes.bytes, incompressible);

  // Zip-bomb envelope: uncompressed_bytes > maxDecompressedBytes MUST fail BEFORE invoking decompressFn!
  let decompressCalled = false;
  const forgedZipBomb = encodeDagCborBlock({
    schema: COMPRESSED_PAGE_ENVELOPE_SCHEMA,
    alg: 'zstd',
    uncompressed_bytes: 64n * 1024n * 1024n, // 64 MiB > 16 MiB cap
    plaintext_cid: new CidLink(compPlainCid, ':cid/value'),
    payload: nodeCodec.compress(compressible),
  });
  assertRefusalCode(
    () =>
      decodeCompressedPageEnvelope(forgedZipBomb.raw, {
        maxDecompressedBytes: 16 * 1024 * 1024,
        decompress: (buf, opts) => {
          decompressCalled = true;
          return zstdDecompress(buf, opts);
        },
      }),
    ':snapshot-v2/decompressed-size-exceeded',
  );
  assert.equal(decompressCalled, false, 'decompressFn must NOT be called when uncompressed_bytes exceeds cap');

  // Length mismatch: declared uncompressed_bytes != actual decoded length
  const forgedLenMismatch = encodeDagCborBlock({
    schema: COMPRESSED_PAGE_ENVELOPE_SCHEMA,
    alg: 'zstd',
    uncompressed_bytes: BigInt(compressible.length + 1),
    plaintext_cid: new CidLink(compPlainCid, ':cid/value'),
    payload: nodeCodec.compress(compressible),
  });
  assertRefusalCode(
    () => decodeCompressedPageEnvelope(forgedLenMismatch.raw),
    ':snapshot-v2/decompressed-length-mismatch',
  );

  // Plaintext CID mismatch: valid zstd payload + matching length, but wrong plaintext_cid!
  const wrongPlainCid = encodeRawBlock(encodeUtf8('different-content')).cid;
  const forgedCidMismatch = encodeCompressedPageEnvelope(compressible, wrongPlainCid, nodeCodec.compress);
  assertRefusalCode(
    () => decodeCompressedPageEnvelope(forgedCidMismatch.bytes),
    ':block/cid-mismatch',
  );
});

test('Snapshot v2 writeSnapshotV2 + openSnapshotV2 with Per-Page Zstd Compression: byte-identical baseline, ratio, partial range, tamper & encryption guardrail', () => {
  const nodeCodec = createNodeZstdCodec({ level: 3, checksum: true });
  const { entities, edges, schemaCid } = makeSampleDataset(400);

  // 1. Baseline without compression: 100% deterministic & zero manifest.compression field
  const rawSnapA = writeSnapshotV2({
    oacSchemaCid: schemaCid,
    entities,
    edges,
    profile: { includeColumnDag: true, includePagedCsr: true },
  });
  const rawSnapB = writeSnapshotV2({
    oacSchemaCid: schemaCid,
    entities,
    edges,
    profile: { includeColumnDag: true, includePagedCsr: true },
  });
  assert.equal(rawSnapA.manifestCid, rawSnapB.manifestCid);
  assert.deepEqual(rawSnapA.carv2.archiveBytes, rawSnapB.carv2.archiveBytes);
  assert.equal(rawSnapA.manifest.compression, undefined);

  // 2. Write WITH per-page Zstd compression (Column DAG chunks, Prolly leaves/internals, CSR pages)
  const compSnap = writeSnapshotV2({
    oacSchemaCid: schemaCid,
    entities,
    edges,
    profile: { includeColumnDag: true, includePagedCsr: true },
    compression: { compress: nodeCodec.compress },
  });
  assert.ok(compSnap.manifest.compression !== undefined);
  assert.equal(compSnap.manifest.compression.mode, 'per-page-zstd');
  assert.equal(compSnap.manifest.compression.alg, 'zstd');
  assert.equal(compSnap.manifest.compression.envelopeSchema, COMPRESSED_PAGE_ENVELOPE_SCHEMA);
  assert.ok(
    compSnap.manifest.compression.compressedBlockCount > 10n,
    `expected many compressed blocks, got ${compSnap.manifest.compression.compressedBlockCount}`,
  );
  // Measurable archive size reduction!
  const rawSize = rawSnapA.carv2.archiveBytes.length;
  const compSize = compSnap.carv2.archiveBytes.length;
  assert.ok(
    compSize < rawSize * 0.65,
    `expected measurable compression (<65% of raw), got ${compSize} / ${rawSize} (${((compSize / rawSize) * 100).toFixed(1)}%)`,
  );

  // 3. Open compressed snapshot with pure-TS default zstdDecompress (ZERO node:zlib on read!) over partial Range reader
  const memReader = new MemoryRangeReader(compSnap.carv2.archiveBytes);
  const reader = openSnapshotV2(memReader);
  const rawReader = openSnapshotV2(rawSnapA.carv2.archiveBytes);

  // Point lookup (partial range read touches tiny fraction of archive)
  reader.resetReadStats();
  const hit = reader.pointLookup(250n);
  const rawHit = rawReader.pointLookup(250n);
  const lookupStats = reader.readStats();
  assert.ok(hit && rawHit);
  assert.equal(hit.entity.eid, rawHit.entity.eid);
  assert.equal(hit.entity.name, rawHit.entity.name);
  assert.equal(hit.entity.byteSize, rawHit.entity.byteSize);
  assert.equal(hit.entity.commentRatio.toHex(), rawHit.entity.commentRatio.toHex());
  assert.deepEqual(hit.outEdges, rawHit.outEdges);
  assert.ok(lookupStats.blocksRead > 0 && lookupStats.blocksRead <= 5, `expected <=5 blocks read, got ${lookupStats.blocksRead}`);
  assert.ok(
    lookupStats.bytesRead < compSize * 0.15,
    `partial range lookup on compressed snapshot read ${lookupStats.bytesRead}/${compSize} block bytes`,
  );

  // Column DAG projection & zone-map pruned range scan match uncompressed snapshot identically
  assert.deepEqual(reader.projectColumns(), rawReader.projectColumns());
  const colRangeComp = reader.columnDag!.rangeScanByteSize(12_800n, 16_000n, { verify: true });
  const colRangeRaw = rawReader.columnDag!.rangeScanByteSize(12_800n, 16_000n, { verify: true });
  assert.deepEqual(colRangeComp.hits, colRangeRaw.hits);
  assert.ok(colRangeComp.groupsPruned >= 1);

  // Paged CSR 2-hop traversal (both direct & Handle-hydrated) matches uncompressed identically
  const csrHops = reader.traverse2Hop(10n, ':kotoba/requires');
  assert.deepEqual(csrHops, rawReader.traverse2Hop(10n, ':kotoba/requires'));
  assert.ok(reader.pagedCsr!.hydrateHandles({ verify: true }) >= 1);
  assert.deepEqual(reader.traverse2Hop(10n, ':kotoba/requires', { useHandles: true }), csrHops);

  // 4. 1-bit tamper inside a compressed page inside the CARv2 archive fails closed
  const compressedEntry = compSnap.carv2.entries.find((e) => {
    const stored = compSnap.store.getBytes(e.cid, { rawEnvelope: true });
    return e.cid !== compSnap.manifestCid && stored.length > 40;
  });
  assert.ok(compressedEntry !== undefined);
  const tamperedCar = compSnap.carv2.archiveBytes.slice();
  tamperedCar[compressedEntry.blockOffset + 10] ^= 0x01;
  const tamperedReader = openCarV2Sync(tamperedCar);
  assertRefusalCode(() => tamperedReader.getBlock(compressedEntry.cid, { verify: true }), ':block/cid-mismatch');

  // 5. Encryption guardrail: per-page compression refused by default with per-page AEAD (CRIME/BREACH)
  assertRefusalCode(
    () =>
      writeSnapshotV2({
        oacSchemaCid: schemaCid,
        entities: entities.slice(0, 10),
        edges: [],
        encryptionMode: 'per-page-aead-aes-256-gcm',
        compression: { compress: nodeCodec.compress },
      }),
    ':snapshot-v2/compression-with-encryption-forbidden',
  );
  // Explicit opt-in with allowWithEncryption: true is accepted
  const explicitOptIn = writeSnapshotV2({
    oacSchemaCid: schemaCid,
    entities: entities.slice(0, 10),
    edges: [],
    encryptionMode: 'per-page-aead-aes-256-gcm',
    compression: { compress: nodeCodec.compress, allowWithEncryption: true },
  });
  assert.equal(explicitOptIn.manifest.encryption.mode, 'per-page-aead-aes-256-gcm');
  assert.equal(explicitOptIn.manifest.compression?.mode, 'per-page-zstd');
});

// ═══════════════════════════════════════════════════════════════════════════════
// 4. Runtime-Neutral workerd Guard (Zero node:* Imports + esbuild workerd Bundle)
// ═══════════════════════════════════════════════════════════════════════════════

test('Workerd runtime-neutrality: zero node:* imports in all core src/snapshot-v2 files & esbuild --conditions=workerd succeeds', () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const snapshotDir = path.join(repoRoot, 'src/snapshot-v2');
  const nodeOnlyAllowlist = new Set([
    'fs-persistence.mts',
    'fs-durable-wal.mts',
    'native-subprocess.mts',
    'zstd-node-codec.mts',
    'cli-runner.mts',
  ]);
  const nodeImportRe = /\b(?:from|import)\s*['"]node:[^'"]+['"]/;

  const allFiles = readdirSync(snapshotDir).filter((f) => f.endsWith('.mts')).sort();
  assert.ok(allFiles.includes('zstd-pure.mts'));
  assert.ok(allFiles.includes('page-compression.mts'));
  assert.ok(allFiles.includes('zstd-node-codec.mts'));

  for (const file of allFiles) {
    if (nodeOnlyAllowlist.has(file)) continue;
    const src = readFileSync(path.join(snapshotDir, file), 'utf8');
    assert.equal(
      nodeImportRe.test(src),
      false,
      `workerd-safe module src/snapshot-v2/${file} must not import node:*`,
    );
  }

  // Verify esbuild --conditions=workerd bundles src/snapshot-v2/index.mts cleanly with zero node:* imports
  const tmpDir = mkdtempSync(path.join(tmpdir(), 'yv-workerd-bundle-'));
  const outFile = path.join(tmpDir, 'snapshot-v2-workerd.bundle.js');
  try {
    const esbuildBin = path.join(repoRoot, 'node_modules/.bin/esbuild');
    execFileSync(
      esbuildBin,
      [
        path.join(snapshotDir, 'index.mts'),
        '--bundle',
        '--format=esm',
        '--platform=neutral',
        '--conditions=workerd',
        '--main-fields=module,main',
        `--outfile=${outFile}`,
      ],
      { cwd: repoRoot, stdio: 'pipe' },
    );
    const bundled = readFileSync(outFile, 'utf8');
    assert.ok(bundled.length > 10_000, 'expected non-trivial esbuild bundle output');
    assert.equal(
      /\bfrom\s*["']node:/.test(bundled) || /\bimport\s*\(\s*["']node:/.test(bundled),
      false,
      'workerd bundle must contain zero node:* imports',
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
