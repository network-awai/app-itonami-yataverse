import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AsyncCarV2Reader,
  CARV2_DATA_OFFSET,
  CARV2_INDEX_MULTIHASH_SORTED,
  CarV2Reader,
  CidLink,
  Decimal128,
  ExactF64,
  Float32Vector,
  MemoryRangeReader,
  SNAPSHOT_V2_ADL_VERSION,
  SNAPSHOT_V2_SCHEMA,
  SnapshotV2Error,
  decryptSnapshotPageAead,
  encodeRawBlock,
  encodeUtf8,
  encryptSnapshotPageAead,
  openSnapshotV2,
  packCarV2,
  packDecimal128Column,
  packVectorColumn,
  selectSnapshotV2Profile,
  unpackDecimal128Column,
  unpackVectorColumn,
  writeSnapshotV2,
  type EdgeRecord,
  type EntityRecord,
} from '../../src/snapshot-v2/index.mts';

test('CARv2 0x0401: single-range contiguous hydration and async range reader', async () => {
  const blocks = Array.from({ length: 80 }, (_, i) => {
    const raw = encodeUtf8(`kotoba-984-locality-block-${String(i).padStart(3, '0')}`);
    const { cid } = encodeRawBlock(raw);
    return { cid, bytes: raw };
  });
  const packed = packCarV2([blocks[0].cid], blocks, { includeIndex: true, verifyInputBlocks: true });
  assert.equal(packed.dataOffset, CARV2_DATA_OFFSET);
  assert.equal(packed.indexOffset, CARV2_DATA_OFFSET + packed.dataSize);

  const mem = new MemoryRangeReader(packed.archiveBytes);
  const reader = new CarV2Reader(mem);
  assert.equal(reader.indexedBlockCount, 80);
  assert.deepEqual(reader.roots, [blocks[0].cid]);

  // O(log N) binary search single block lookup
  reader.resetCounters();
  const got42 = reader.getBlock(blocks[42].cid, { verify: true });
  assert.deepEqual(got42, blocks[42].bytes);
  assert.equal(reader.readCalls, 1);

  // Single-range contiguous hydration for blocks 10..73 (64 blocks in 1 read call!)
  const firstEntry = packed.entries[10];
  const lastEntry = packed.entries[73];
  const spanLen = lastEntry.fileOffset + lastEntry.frameLength - firstEntry.fileOffset;
  reader.resetCounters();
  const hydrated = reader.readContiguousRange(firstEntry.fileOffset, spanLen, { verify: true });
  assert.equal(reader.readCalls, 1);
  assert.equal(hydrated.size, 64);
  for (let i = 10; i <= 73; i++) {
    assert.deepEqual(hydrated.get(blocks[i].cid), blocks[i].bytes);
  }

  // Async CARv2 reader (HTTP/R2 Range compatible)
  const asyncReader = await AsyncCarV2Reader.open(new MemoryRangeReader(packed.archiveBytes));
  const asyncGot = await asyncReader.getBlock(blocks[79].cid, { verify: true });
  assert.deepEqual(asyncGot, blocks[79].bytes);
  const asyncSpan = await asyncReader.readContiguousRange(firstEntry.fileOffset, spanLen, { verify: true });
  assert.equal(asyncSpan.size, 64);
});

test('Scale test > 20,000 legacy snapshot/v1 cap: 2,500 entities (35,000+ facts) with partial CARv2 range hydration', () => {
  const entityCount = 2_500;
  const entities: EntityRecord[] = [];
  const edges: EdgeRecord[] = [];
  const baseCid = encodeRawBlock(encodeUtf8('shared-source-form-template')).cid;
  const schemaCid = new CidLink(
    'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy',
    ':cid/ontology',
  );

  // Monotonically increasing byteSize across entities so zone maps prune cleanly!
  for (let i = 1; i <= entityCount; i++) {
    const eid = BigInt(i);
    entities.push({
      eid,
      entityClass: i % 4 === 0 ? ':kotoba/NativeModule' : ':kotoba/CompatModule',
      name: `mod.scale.${String(i).padStart(5, '0')}`,
      domain: `dom-${i % 16}`,
      relPath: `lang/compat/dom-${i % 16}/m${i}.kotoba`,
      byteSize: BigInt(i * 100),
      lineCount: BigInt(20 + (i % 80)),
      symbolCount: BigInt(2 + (i % 15)),
      exportCount: BigInt(i % 5),
      commentRatio: ExactF64.fromNumber(0.125),
      isPureForm: i % 2 === 0,
      hasExports: i % 5 !== 0,
      sourceCid: new CidLink(baseCid, ':cid/source-form'),
      txEpoch: 1n,
    });
    // Create hub at eid=1 (in-degree >= 60 -> triggers Paged CSR automatically!) plus chain edges
    if (i > 1 && i <= 70) {
      edges.push({ srcEid: eid, relKind: ':kotoba/requires', dstEid: 1n });
    }
    if (i < entityCount) {
      edges.push({ srcEid: eid, relKind: ':kotoba/requires', dstEid: BigInt(i + 1) });
    }
    if (i + 2 <= entityCount) {
      edges.push({ srcEid: eid, relKind: ':kotoba/requires', dstEid: BigInt(i + 2) });
    }
  }

  // 2,500 * 12 attribute datoms + ~5,067 edge datoms = 35,067 facts (> 20,000 snapshot/v1 ceiling!)
  const written = writeSnapshotV2({
    oacSchemaCid: schemaCid,
    entities,
    edges,
  });

  assert.equal(written.manifest.schema, SNAPSHOT_V2_SCHEMA);
  assert.equal(written.manifest.adlVersion, SNAPSHOT_V2_ADL_VERSION);
  assert.equal(written.manifest.packing.indexCodec, BigInt(CARV2_INDEX_MULTIHASH_SORTED));
  assert.equal(written.manifest.packing.dataOffset, BigInt(CARV2_DATA_OFFSET));
  assert.ok(written.manifest.stats.factCount > 30_000n, `expected >30k facts, got ${written.manifest.stats.factCount}`);
  assert.ok(written.manifest.views.columnDag, 'expected >=1,000 entities to attach Column DAG');
  assert.ok(written.manifest.views.pagedCsr, 'expected maxInDegree >= 50 to attach Paged CSR');

  const totalArchiveBytes = written.carv2.archiveBytes.length;
  const memReader = new MemoryRangeReader(written.carv2.archiveBytes);
  const snap = openSnapshotV2(memReader);

  // 1. Point lookup on a single entity reads & CID-verifies only a tiny fraction of the archive!
  snap.resetReadStats();
  const hit = snap.pointLookup(1234n);
  const lookupStats = snap.readStats();
  assert.ok(hit !== null);
  assert.equal(hit.entity.eid, 1234n);
  assert.equal(hit.entity.byteSize, 123400n);
  assert.ok(lookupStats.cidVerifications > 0 && lookupStats.cidVerifications === lookupStats.blocksRead);
  assert.ok(
    lookupStats.bytesRead < totalArchiveBytes * 0.10,
    `point lookup read ${lookupStats.bytesRead} / ${totalArchiveBytes} bytes (expected < 10%)`,
  );

  // 2. Zone-map pruned Column DAG scan reads only overlapping row groups and 2 columns!
  snap.resetReadStats();
  const colScan = snap.columnDag!.rangeScanByteSize(200_000n, 201_000n, { verify: true });
  const colStats = snap.readStats();
  assert.equal(colScan.hits.length, 10); // byteSize 200000..200900 (eids 2000..2009)
  assert.ok(colScan.groupsPruned >= 18, `expected >= 18 pruned row groups, got ${colScan.groupsPruned}`);
  assert.ok(
    colStats.bytesRead < totalArchiveBytes * 0.05,
    `zone-map scan read ${colStats.bytesRead} / ${totalArchiveBytes} bytes (expected < 5%)`,
  );

  // 3. Paged CSR 2-hop traversal matches Prolly and touches only CSR adjacency pages
  const csrHops = snap.traverse2Hop(100n, ':kotoba/requires');
  const prollyHops = snap.prolly.traverse2Hop(100n, ':kotoba/requires');
  assert.deepEqual(csrHops, prollyHops);
  assert.deepEqual(csrHops, [101n, 102n, 103n, 104n]);

  // Handle-hydrated CSR traversal
  const pagesHydrated = snap.pagedCsr!.hydrateHandles({ verify: true });
  assert.equal(pagesHydrated, Math.ceil(entityCount / 512));
  assert.deepEqual(snap.traverse2Hop(100n, ':kotoba/requires', { useHandles: true }), [101n, 102n, 103n, 104n]);
});

test('Adoption threshold profile selector matches KOTOBA-984 ADR §2.4.3', () => {
  const tiny = selectSnapshotV2Profile({ entityCount: 50, estimatedBlockCount: 16 });
  assert.equal(tiny.useCarV2, false);
  assert.equal(tiny.includeColumnDag, false);
  assert.equal(tiny.includePagedCsr, false);
  assert.equal(tiny.rootMode, 'single-root');

  const medium = selectSnapshotV2Profile({ entityCount: 1_000, estimatedBlockCount: 100 });
  assert.equal(medium.useCarV2, true);
  assert.equal(medium.includeColumnDag, true);
  assert.equal(medium.columnPageSize, 128);
  assert.equal(medium.includePagedCsr, false);

  const projHeavy = selectSnapshotV2Profile({ entityCount: 400, projectionRatio: 0.15 });
  assert.equal(projHeavy.includeColumnDag, true);

  const hubHeavy = selectSnapshotV2Profile({ entityCount: 400, maxInDegree: 50 });
  assert.equal(hubHeavy.includePagedCsr, true);
  assert.equal(hubHeavy.csrPageSize, 512);

  const hugeUnrouted = selectSnapshotV2Profile({ entityCount: 12_000, hasClassEidRouting: false });
  assert.equal(hugeUnrouted.rootMode, 'single-root');
  assert.equal(hugeUnrouted.columnPageSize, 512);

  const hugeRouted = selectSnapshotV2Profile({ entityCount: 12_000, hasClassEidRouting: true });
  assert.equal(hugeRouted.rootMode, 'sharded-root');
});

test('Exact Decimal128 & Float32Vector binary column round-trip', () => {
  const decimals = [
    Decimal128.parse('0.0000', 38, 4),
    Decimal128.parse('123456789012345678901234567890.1234', 38, 4),
    Decimal128.parse('-98765432109876543210.0005', 38, 4),
  ];
  const decRaw = packDecimal128Column(decimals);
  assert.equal(decRaw.length, 48);
  const decBack = unpackDecimal128Column(decRaw, 38, 4);
  assert.deepEqual(
    decBack.map((d) => d.toString()),
    decimals.map((d) => d.toString()),
  );

  const vectors = [
    new Float32Vector([0.25, -0.5, 1.0, 0.125]),
    new Float32Vector([-1.5, 2.25, 0.0, 3.5]),
  ];
  const vecRaw = packVectorColumn(vectors, 4);
  assert.equal(vecRaw.length, 32);
  const vecBack = unpackVectorColumn(vecRaw, 4);
  assert.deepEqual([...vecBack[0].values], [...vectors[0].values]);
  assert.deepEqual([...vecBack[1].values], [...vectors[1].values]);
});

test('Per-page AEAD AES-256-GCM encryption: non-convergent random nonce + AAD swap refusal', async () => {
  const key = new Uint8Array(32);
  globalThis.crypto.getRandomValues(key);
  const plaintext = encodeUtf8('sensitive-ontology-page-payload');
  const { cid: plaintextCid } = encodeRawBlock(plaintext);
  const ctx = {
    snapshotEpoch: 42n,
    viewKind: 'column-dag' as const,
    pageIndex: 7n,
    plaintextCid,
  };

  const encA = await encryptSnapshotPageAead(key, plaintext, ctx);
  const encB = await encryptSnapshotPageAead(key, plaintext, ctx);
  // Zero convergent encryption: identical plaintext -> distinct random 96-bit nonces & ciphertexts
  assert.equal(encA.nonce.length, 12);
  assert.notDeepEqual(encA.nonce, encB.nonce);
  assert.notDeepEqual(encA.ciphertext, encB.ciphertext);

  const decA = await decryptSnapshotPageAead(key, encA, ctx);
  assert.deepEqual(decA, plaintext);

  // 1-bit ciphertext tamper fails closed
  const tampered = { ...encA, ciphertext: encA.ciphertext.slice() };
  tampered.ciphertext[0] ^= 0x01;
  await assert.rejects(
    () => decryptSnapshotPageAead(key, tampered, ctx),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':snapshot-v2/aead-auth-failed',
  );

  // Cross-page AAD swap fails closed (wrong pageIndex)
  await assert.rejects(
    () => decryptSnapshotPageAead(key, encA, { ...ctx, pageIndex: 8n }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':snapshot-v2/aead-auth-failed',
  );
});
