import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AsyncCarV2Reader,
  CidLink,
  ExactF64,
  MH_BLAKE3,
  MH_SHA2_256,
  MemoryRangeReader,
  MemorySegmentTier,
  STORAGE_BACKEND_PROFILES,
  SnapshotV2Error,
  TieredRangeReader,
  assertHeadCasCapable,
  compactSnapshotPacks,
  createRangeReaderSegmentTier,
  encodeDagCborBlock,
  encodeRawBlock,
  encodeUtf8,
  getStorageBackendProfile,
  openSnapshotV2,
  packCarV2,
  sealPrivateSnapshotV2,
  selectOptimalBackend,
  writeSnapshotV2,
  type EdgeRecord,
  type EntityRecord,
} from '../../src/snapshot-v2/index.mts';
import { createNodeZstdCodec } from '../../src/snapshot-v2/zstd-node-codec.mts';

const SCHEMA_CID = new CidLink(
  'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy',
  ':cid/ontology',
);

function buildDataset(entityCount: number, prefix = 'tier', byteOffset = 0): {
  entities: EntityRecord[];
  edges: EdgeRecord[];
} {
  const srcCid = new CidLink(encodeRawBlock(encodeUtf8(`${prefix}-source-template`)).cid, ':cid/source-form');
  const entities: EntityRecord[] = [];
  const edges: EdgeRecord[] = [];
  for (let i = 1; i <= entityCount; i++) {
    const eid = BigInt(i);
    entities.push({
      eid,
      entityClass: i % 4 === 0 ? ':kotoba/NativeModule' : ':kotoba/CompatModule',
      name: `${prefix}.${String(i).padStart(5, '0')}`,
      domain: `dom-${i % 6}`,
      relPath: `lang/dom-${i % 6}/${prefix}-${i}.kotoba`,
      byteSize: BigInt(i * 128 + byteOffset),
      lineCount: BigInt(20 + (i % 50)),
      symbolCount: BigInt(2 + (i % 12)),
      exportCount: BigInt(i % 5),
      commentRatio: ExactF64.fromNumber(0.25),
      isPureForm: i % 2 === 0,
      hasExports: true,
      sourceCid: srcCid,
      txEpoch: 1n,
    });
    if (i < entityCount) {
      edges.push({ srcEid: eid, relKind: ':kotoba/requires', dstEid: BigInt(i + 1) });
    }
  }
  return { entities, edges };
}

test('StorageBackendProfile registry & assertHeadCasCapable fail-closed enforcement', () => {
  const b2Range = getStorageBackendProfile('b2-immutable-range');
  const b2Cas = getStorageBackendProfile('b2-conditional-cas');
  const inga = getStorageBackendProfile('inga-quorum-cas');
  const edge = getStorageBackendProfile('edge-aligned-cache');
  const lan = getStorageBackendProfile('lan-cas');
  const ssd = getStorageBackendProfile('local-ssd');

  assert.equal(Object.keys(STORAGE_BACKEND_PROFILES).length, 6);
  assert.equal('r2-conditional-cas' in STORAGE_BACKEND_PROFILES, false);
  assert.throws(
    () => getStorageBackendProfile('r2-conditional-cas' as never),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':storage/unknown-backend',
  );

  assert.equal(b2Range.supportsRangeRead, true);
  assert.equal(b2Range.supportsConditionalCas, false);
  assert.equal(b2Range.supportsObjectLock, true);
  assert.equal(b2Range.egressToCloudflareUsdPerGb, 0);
  assert.equal(b2Range.storageUsdPerTbMonth, 6.95);

  assert.equal(b2Cas.supportsRangeRead, true);
  assert.equal(b2Cas.supportsConditionalCas, true);
  assert.equal(b2Cas.supportsObjectLock, true);
  assert.equal(b2Cas.egressToCloudflareUsdPerGb, 0);
  assert.equal(b2Cas.storageUsdPerTbMonth, 6.95);

  assert.equal(inga.supportsRangeRead, true);
  assert.equal(inga.supportsConditionalCas, true);
  assert.equal(inga.egressToCloudflareUsdPerGb, 0);
  assert.equal(inga.storageUsdPerTbMonth, 0);

  assert.equal(edge.supportsConditionalCas, false);
  assert.equal(lan.supportsConditionalCas, true);
  assert.equal(ssd.supportsConditionalCas, true);

  // Fail-closed refusal when routing mutable HeadCAS / lease updates to non-CAS backends
  assert.throws(
    () => assertHeadCasCapable(b2Range),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':storage/conditional-cas-unsupported',
  );
  assert.throws(
    () => assertHeadCasCapable('b2-immutable-range'),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':storage/conditional-cas-unsupported',
  );
  assert.throws(
    () => assertHeadCasCapable(edge),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':storage/conditional-cas-unsupported',
  );

  // Allowed CAS-capable backends (zero R2 operational backends)
  assert.equal(assertHeadCasCapable(b2Cas).id, 'b2-conditional-cas');
  assert.equal(assertHeadCasCapable(inga).id, 'inga-quorum-cas');
  assert.equal(assertHeadCasCapable(lan).id, 'lan-cas');
  assert.equal(assertHeadCasCapable(ssd).id, 'local-ssd');

  // Role routing (Backblaze B2 ONLY operational defaults, zero R2)
  assert.equal(selectOptimalBackend('immutable-pack-origin').id, 'b2-immutable-range');
  assert.equal(selectOptimalBackend('mutable-head-cas').id, 'b2-conditional-cas');
  assert.equal(selectOptimalBackend('edge-segment-cache').id, 'edge-aligned-cache');
  assert.equal(selectOptimalBackend('lan-warm-cache').id, 'lan-cas');
  assert.equal(selectOptimalBackend('local-warm-cache').id, 'local-ssd');
});

test('TieredRangeReader: L0 Edge -> L1 LAN/Local CAS -> L2 B2 Origin with automatic cache fill and telemetry', async () => {
  const { entities, edges } = buildDataset(96, 'tiered');
  const written = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    entities,
    edges,
    profile: { includeColumnDag: true, includePagedCsr: true, prollyPageSize: 32, columnPageSize: 32, csrPageSize: 32 },
  });
  const archive = written.carv2.archiveBytes;
  const packCid = encodeRawBlock(archive, MH_SHA2_256).cid;

  const l0 = new MemorySegmentTier({ maxSegments: 128 });
  const l1 = new MemorySegmentTier({ maxSegments: 128 });
  const l2 = new MemoryRangeReader(archive);

  const tiered = new TieredRangeReader({
    packCid,
    l0,
    l1,
    l2,
    segmentBytes: 16_384,
  });

  // 1. Cold open + manifest read hits L2 origin and fills both L1 and L0
  const car1 = await AsyncCarV2Reader.open(tiered);
  const manifestRaw1 = await car1.getBlock(car1.roots[0], { verify: true });
  assert.ok(manifestRaw1.length > 0);
  const tCold = tiered.telemetry();
  assert.ok(tCold.l2OriginFetches > 0, 'cold read must hit L2 origin');
  assert.equal(tCold.l1Hits, 0);
  assert.ok(tCold.bytesByTier.l2 > 0);
  assert.ok(l0.size > 0 && l1.size > 0, 'L2 miss must fill both L1 and L0');

  // 2. Warm read hits L0 exclusively with zero L1 or L2 fetches
  tiered.resetTelemetry();
  l2.resetStats();
  const car2 = await AsyncCarV2Reader.open(tiered);
  const manifestRaw2 = await car2.getBlock(car2.roots[0], { verify: true });
  assert.deepEqual(manifestRaw2, manifestRaw1);
  const tWarmL0 = tiered.telemetry();
  assert.ok(tWarmL0.l0Hits > 0);
  assert.equal(tWarmL0.l1Hits, 0);
  assert.equal(tWarmL0.l2OriginFetches, 0);
  assert.equal(tWarmL0.bytesByTier.l2, 0);
  assert.equal(l2.readCalls, 0);

  // 3. Evict L0 -> read hits L1 LAN/Local CAS and refills L0 without touching L2
  l0.clear();
  tiered.resetTelemetry();
  l2.resetStats();
  const car3 = await AsyncCarV2Reader.open(tiered);
  const manifestRaw3 = await car3.getBlock(car3.roots[0], { verify: true });
  assert.deepEqual(manifestRaw3, manifestRaw1);
  const tWarmL1 = tiered.telemetry();
  assert.ok(tWarmL1.l1Hits > 0, 'L0 miss must hit L1');
  assert.equal(tWarmL1.l2OriginFetches, 0, 'L1 hit must not touch L2 origin');
  assert.equal(tWarmL1.bytesByTier.l1 > 0, true);
  assert.equal(l2.readCalls, 0);
  assert.ok(l0.size > 0, 'L1 hit must refill L0');

  // 4. Multi-segment spanning read + read-only L1 range-reader adapter + out-of-bounds fail-closed
  const l1ReadOnly = createRangeReaderSegmentTier(packCid, new MemoryRangeReader(archive));
  const tieredRoL1 = new TieredRangeReader({
    packCid,
    l1: l1ReadOnly,
    l2: new MemoryRangeReader(archive),
    segmentBytes: 4096,
  });
  const span = await tieredRoL1.readRange(3000, 7000);
  assert.deepEqual(span, archive.subarray(3000, 10_000));
  assert.equal(tieredRoL1.telemetry().l2OriginFetches, 0);
  assert.ok(tieredRoL1.telemetry().l1Hits >= 2);

  await assert.rejects(
    () => tiered.readRange(archive.length + 1, 10),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':car/range-out-of-bounds',
  );
});

test('compactSnapshotPacks: deduplicates overlapping packs, preserves latest root & queries, and supports Per-Page Zstd', () => {
  // Base pack (entities 1..120) and updated pack sharing most entities (only entity 120 mutated)
  const baseData = buildDataset(120, 'comp');
  const updatedEntities = baseData.entities.map((e) =>
    e.eid === 120n ? { ...e, byteSize: 999_999n, name: 'comp.00120.v2' } : e,
  );
  const pack1 = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    entities: baseData.entities,
    edges: baseData.edges,
    profile: { includeColumnDag: true, includePagedCsr: true, prollyPageSize: 32, columnPageSize: 32, csrPageSize: 32 },
  });
  const pack2 = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    entities: updatedEntities,
    edges: baseData.edges,
    profile: { includeColumnDag: true, includePagedCsr: true, prollyPageSize: 32, columnPageSize: 32, csrPageSize: 32 },
  });

  // 1. Uncompressed compaction: deduplicates shared blocks and keeps latest root queryable
  const compacted = compactSnapshotPacks([pack1.carv2.archiveBytes, pack2.carv2.archiveBytes]);
  assert.equal(compacted.receipt.inputPackCids.length, 2);
  assert.equal(
    compacted.receipt.inputTotalBytes,
    pack1.carv2.archiveBytes.length + pack2.carv2.archiveBytes.length,
  );
  assert.ok(compacted.receipt.deduplicatedBlocks > 0, 'overlapping packs must deduplicate shared blocks');
  assert.ok(compacted.receipt.outputTotalBytes < compacted.receipt.inputTotalBytes);
  assert.ok(compacted.receipt.savingsRatio > 0.25, `expected >25% savings, got ${compacted.receipt.savingsRatio}`);
  assert.equal(compacted.receipt.compressedBlocks, 0);
  assert.equal(compacted.receipt.compressionSavedBytes, 0);
  assert.deepEqual(compacted.receipt.outputRoots, [pack2.manifestCid]);

  // Determinism check: running compaction again yields identical packCid & bytes
  const compactedAgain = compactSnapshotPacks([pack1.carv2.archiveBytes, pack2.carv2.archiveBytes]);
  assert.equal(compactedAgain.receipt.outputPackCid, compacted.receipt.outputPackCid);
  assert.deepEqual(compactedAgain.archiveBytes, compacted.archiveBytes);

  // Verify compacted pack opens cleanly and serves the latest mutated entity AND historical root block!
  const snap = openSnapshotV2(compacted.archiveBytes);
  assert.equal(snap.manifestCid, pack2.manifestCid);
  const hit120 = snap.pointLookup(120n);
  assert.ok(hit120);
  assert.equal(hit120.entity.name, 'comp.00120.v2');
  assert.equal(hit120.entity.byteSize, 999_999n);
  assert.equal(snap.carv2.hasBlock(pack1.manifestCid), true, 'historical manifest block preserved in compacted pack');

  // 2. Compaction WITH Per-Page Zstd (1/16 threshold + bottom-up DAG-CBOR link rewrite)
  const zstd = createNodeZstdCodec({ level: 3 });
  const compactedZstd = compactSnapshotPacks([pack1.carv2.archiveBytes, pack2.carv2.archiveBytes], {
    compression: { compress: zstd.compress },
  });
  assert.ok(compactedZstd.receipt.compressedBlocks > 0, 'Zstd compaction must compress eligible pages');
  assert.ok(compactedZstd.receipt.compressionSavedBytes > 0);
  assert.ok(
    compactedZstd.receipt.outputTotalBytes < compacted.receipt.outputTotalBytes,
    `expected Zstd compacted (${compactedZstd.receipt.outputTotalBytes}) < uncompressed compacted (${compacted.receipt.outputTotalBytes})`,
  );

  // Pure-TS RFC 8878 decompression via default openSnapshotV2 must read every query identically!
  const zSnap = openSnapshotV2(compactedZstd.archiveBytes);
  const zHit120 = zSnap.pointLookup(120n);
  assert.ok(zHit120);
  assert.equal(zHit120.entity.name, 'comp.00120.v2');
  assert.equal(zHit120.entity.byteSize, 999_999n);
  const zProj = zSnap.projectColumns();
  assert.equal(zProj.length, 120);
  const zTrav = zSnap.traverse2Hop(1n, ':kotoba/requires');
  assert.deepEqual(zTrav, [2n, 3n]);
});

test('compactSnapshotPacks: opt-in BLAKE3 multi-hash CARv2 and fail-closed guards', async () => {
  const bSha = encodeRawBlock(encodeUtf8('sha256-payload-data-'.repeat(40)), MH_SHA2_256);
  const bB3 = encodeRawBlock(encodeUtf8('blake3-payload-data-'.repeat(40)), MH_BLAKE3);
  const root1 = encodeDagCborBlock(
    { kind: 'test-root', v: 1n, sha: new CidLink(bSha.cid), b3: new CidLink(bB3.cid) },
    MH_SHA2_256,
  );
  const root2 = encodeDagCborBlock(
    { kind: 'test-root', v: 2n, sha: new CidLink(bSha.cid), b3: new CidLink(bB3.cid) },
    MH_SHA2_256,
  );

  const car1 = packCarV2(
    [root1.cid],
    [
      { cid: root1.cid, bytes: root1.raw },
      { cid: bSha.cid, bytes: bSha.raw },
      { cid: bB3.cid, bytes: bB3.raw },
    ],
    { includeIndex: true, allowBlake3: true },
  );
  const car2 = packCarV2(
    [root2.cid],
    [
      { cid: root2.cid, bytes: root2.raw },
      { cid: bSha.cid, bytes: bSha.raw },
      { cid: bB3.cid, bytes: bB3.raw },
    ],
    { includeIndex: true, allowBlake3: true },
  );

  // Without allowBlake3 -> fail closed with :carv2/blake3-index-forbidden
  assert.throws(
    () => compactSnapshotPacks([car1.archiveBytes, car2.archiveBytes]),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':carv2/blake3-index-forbidden',
  );

  // With allowBlake3: true -> succeeds with 2 index buckets (0x12 and 0x1e) and deduplicates both leaves
  const res = compactSnapshotPacks([car1.archiveBytes, car2.archiveBytes], { allowBlake3: true });
  assert.equal(res.receipt.deduplicatedBlocks, 2);
  assert.equal(res.receipt.uniqueBlocks, 4);
  const asyncCar = await AsyncCarV2Reader.open(res.archiveBytes, { allowBlake3: true });
  assert.deepEqual(await asyncCar.getBlock(bB3.cid, { verify: true }), bB3.raw);

  // Tampered input block fails closed
  const tampered = car1.archiveBytes.slice();
  const bShaOff = car1.entries.find((e) => e.cid === bSha.cid)!.blockOffset;
  tampered[bShaOff] ^= 0x01;
  assert.throws(
    () => compactSnapshotPacks([tampered], { allowBlake3: true }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':block/cid-mismatch',
  );

  // Mismatched declared packCid fails closed
  assert.throws(
    () => compactSnapshotPacks([{ packCid: bSha.cid, bytes: car1.archiveBytes }], { allowBlake3: true }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':compactor/input-pack-cid-mismatch',
  );

  // Empty packs array fails closed
  assert.throws(
    () => compactSnapshotPacks([]),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':compactor/empty-input',
  );

  // CRIME/BREACH guardrail: refuse compressing encrypted pack without allowWithEncryption: true
  const { entities, edges } = buildDataset(24, 'enc');
  const key = new Uint8Array(32).fill(0x5a);
  const priv = await sealPrivateSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    entities,
    edges,
    keyBytes32: key,
    snapshotEpoch: 1n,
  });
  const zstd = createNodeZstdCodec();
  assert.throws(
    () => compactSnapshotPacks([priv.carv2.archiveBytes], { compression: { compress: zstd.compress } }),
    (err: unknown) =>
      err instanceof SnapshotV2Error && err.code === ':snapshot-v2/compression-with-encryption-forbidden',
  );
});
