import assert from 'node:assert/strict';
import test from 'node:test';
import { sha256 } from '@noble/hashes/sha2.js';
import { parseCar } from '../../src/car.mts';
import { CODEC_DAG_CBOR, CODEC_RAW, cidFor, verifyBlock as yataverseVerifyBlock } from '../../src/cid.mts';
import {
  BlockStore,
  CidLink,
  ColumnDagLayout,
  ExactF64,
  KOTOBA_984_GOLDEN_VECTOR,
  KotobaseOrderedIndexLayout,
  PagedCsrLayout,
  RowDagLayout,
  applyMerkleBPlusMutations,
  buildMerkleBPlusTree,
  buildProllyTree,
  bytesToHex,
  encodeDagCborBlock,
  encodeRawBlock,
  encodeUtf8,
  orderedTreeDiff,
  orderedTreeScanRange,
  packCarV2,
  type EdgeRecord,
  type EntityRecord,
} from '../../src/snapshot-v2/index.mts';

function makeGoldenFixture(): { entities: EntityRecord[]; edges: EdgeRecord[] } {
  const mkCid = (s: string) => new CidLink(encodeRawBlock(encodeUtf8(s)).cid, ':cid/source-form');
  const entities: EntityRecord[] = [
    {
      eid: 1n,
      entityClass: ':kotoba/CompatModule',
      name: 'mod.zero',
      domain: 'core',
      relPath: 'lang/compat/core/zero.kotoba',
      byteSize: KOTOBA_984_GOLDEN_VECTOR.exactI64Pos, // 9007199255975559n
      lineCount: 120n,
      symbolCount: 14n,
      exportCount: 4n,
      commentRatio: ExactF64.fromNumber(0.14285714285714285), // 3fc2492492492492
      isPureForm: true,
      hasExports: true,
      sourceCid: mkCid('golden-0'),
      txEpoch: 1n,
    },
    {
      eid: 2n,
      entityClass: ':kotoba/CompatModule',
      name: 'mod.neg',
      domain: 'core',
      relPath: 'lang/compat/core/neg.kotoba',
      byteSize: KOTOBA_984_GOLDEN_VECTOR.exactI64Neg, // -9007199262395313n
      lineCount: 42n,
      symbolCount: 3n,
      exportCount: 1n,
      commentRatio: ExactF64.fromNumber(-0.0), // 8000000000000000
      isPureForm: false,
      hasExports: true,
      sourceCid: mkCid('golden-1'),
      txEpoch: 1n,
    },
    {
      eid: 3n,
      entityClass: ':kotoba/NativeModule',
      name: 'native.eval',
      domain: 'native',
      relPath: 'native/eval.kotoba',
      byteSize: 4096n,
      lineCount: 200n,
      symbolCount: 22n,
      exportCount: 6n,
      commentRatio: ExactF64.fromNumber(0.25),
      isPureForm: true,
      hasExports: true,
      sourceCid: mkCid('golden-2'),
      txEpoch: 1n,
    },
    {
      eid: 4n,
      entityClass: ':kotoba/OntologyDeclaration',
      name: 'class::kotoba/Form',
      domain: 'oac',
      relPath: 'lang/ontology-as-code.kotoba',
      byteSize: 512n,
      lineCount: 18n,
      symbolCount: 9n,
      exportCount: 1n,
      commentRatio: ExactF64.fromNumber(0.0),
      isPureForm: true,
      hasExports: true,
      sourceCid: mkCid('golden-3'),
      txEpoch: 1n,
    },
    {
      eid: 5n,
      entityClass: ':kotoba/EdnAuthority',
      name: 'code-identity',
      domain: 'lang-authority',
      relPath: 'lang/code-identity.edn',
      byteSize: 42224n,
      lineCount: 900n,
      symbolCount: 180n,
      exportCount: 0n,
      commentRatio: ExactF64.fromNumber(0.125),
      isPureForm: false,
      hasExports: false,
      sourceCid: mkCid('golden-4'),
      txEpoch: 1n,
    },
    {
      eid: 6n,
      entityClass: ':kotoba/CompatModule',
      name: 'mod.leaf',
      domain: 'util',
      relPath: 'lang/compat/util/leaf.kotoba',
      byteSize: 1024n,
      lineCount: 30n,
      symbolCount: 5n,
      exportCount: 2n,
      commentRatio: ExactF64.fromNumber(0.5),
      isPureForm: true,
      hasExports: true,
      sourceCid: mkCid('golden-5'),
      txEpoch: 1n,
    },
  ];
  const edges: EdgeRecord[] = [
    { srcEid: 1n, relKind: ':kotoba/requires', dstEid: 2n },
    { srcEid: 1n, relKind: ':kotoba/requires', dstEid: 3n },
    { srcEid: 2n, relKind: ':kotoba/requires', dstEid: 6n },
    { srcEid: 3n, relKind: ':kotoba/requires', dstEid: 6n },
    { srcEid: 4n, relKind: ':kotoba/declares-ref', dstEid: 5n },
    { srcEid: 5n, relKind: ':kotoba/references-authority', dstEid: 4n },
  ];
  return { entities, edges };
}

test('KOTOBA-984 golden vector: Prolly history-independence vs Merkle B+ history-dependence exact CIDs', () => {
  const items: Array<[string, bigint]> = Array.from({ length: 400 }, (_, i) => [
    `k${String(i).padStart(5, '0')}`,
    BigInt(i),
  ]);
  const st = new BlockStore();

  // Replica A: insert 0..299 then 300..399
  let bpA = buildMerkleBPlusTree(st, items.slice(0, 300), { pageSize: 32 });
  bpA = applyMerkleBPlusMutations(st, bpA, [], items.slice(300), { pageSize: 32 });

  // Replica B: insert 100..399 then 0..99
  let bpB = buildMerkleBPlusTree(st, items.slice(100), { pageSize: 32 });
  bpB = applyMerkleBPlusMutations(st, bpB, [], items.slice(0, 100), { pageSize: 32 });

  // Prolly tree on both insertion histories
  const mergedA = [...items.slice(0, 300), ...items.slice(300)].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const mergedB = [...items.slice(100), ...items.slice(0, 100)].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const prA = buildProllyTree(st, mergedA, { targetChunk: 32 });
  const prB = buildProllyTree(st, mergedB, { targetChunk: 32 });

  // Exact frozen CIDs from kotoba-lang/kotoba-lang PR #947 equivalence-proof.json
  assert.equal(prA, 'bafyreict4d64gmmt6j33twjd5edmjckp65kxzrbd26tiyqwjhjqhuo3pom');
  assert.equal(prB, prA);
  assert.equal(bpA, 'bafyreifi2ojcei3onaadi3yu6eljn5o65pukub2rthzdkwtfcrfvppxlam');
  assert.equal(bpB, 'bafyreigxhzjenlxcrhr766q2jzpthduqgqwv3uk3ih7tkiksxquy3lenoe');
  assert.notEqual(bpA, bpB);

  const rowsA = orderedTreeScanRange(st, bpA, 'k00000', 'k99999');
  const rowsB = orderedTreeScanRange(st, bpB, 'k00000', 'k99999');
  const rowsPr = orderedTreeScanRange(st, prA, 'k00000', 'k99999');
  assert.deepEqual(rowsA, rowsB);
  assert.deepEqual(rowsPr, rowsA);
  assert.equal(rowsPr.length, 400);

  // Structural delta-sync: changing 1 entry touches only the modified Prolly path
  const mutated = mergedA.map(([k, v]): [string, bigint] => (k === 'k00200' ? [k, 999999n] : [k, v]));
  const prC = buildProllyTree(st, mutated, { targetChunk: 32 });
  const diff = orderedTreeDiff(st, prA, prC);
  assert.ok(diff.deltaBlocks >= 1 && diff.deltaBlocks <= 6, `expected tiny Prolly delta, got ${diff.deltaBlocks}`);
  assert.ok(diff.deltaBytes > 0);
});

test('KOTOBA-984 golden vector: cross-implementation Row/Column/CSR/Prolly CIDs & CARv2 0x0401 SHA-256', () => {
  const { entities, edges } = makeGoldenFixture();
  const sRow = new BlockStore();
  const sCol = new BlockStore();
  const sCsr = new BlockStore();
  const sPr = new BlockStore();

  const row = RowDagLayout.build(sRow, entities, edges, { pageSize: 2, rootMode: 'single-root' });
  const col = ColumnDagLayout.build(sCol, entities, edges, { pageSize: 2, rootMode: 'single-root' });
  const csr = PagedCsrLayout.build(sCsr, entities, edges, { pageSize: 2, rootMode: 'single-root' });
  const pr = KotobaseOrderedIndexLayout.build(sPr, entities, edges, {
    treeKind: 'prolly',
    indexPolicy: 'selective',
    pageSize: 4,
    rootMode: 'single-root',
  });

  // Exact CIDs cross-verified byte-for-byte against kotoba-lang/kotoba-lang KOTOBA-984 Python codec
  assert.equal(row.rootCid, 'bafyreidpsnqr2zdbhz7gsgpdy2igk6sci7fifyekkc5uzjpzsoi5qmhkwy');
  assert.equal(col.rootCid, 'bafyreifwa55nuduodxenedaa5jx4ajsokoz4yg34doqfpo64qvvygtldau');
  assert.equal(csr.rootCid, 'bafyreighdn5zdlyhhbyqm5fygzqmpq3fjyd3td7qp7tteyweatrylyi3oa');
  assert.equal(pr.rootCid, 'bafyreidrpy6o7uqpss7x37nehaoncsuh7tktrb3lgra3jgou2ezbr7po4m');

  const packed = packCarV2([pr.rootCid], sPr.orderedBlocks(), { includeIndex: true });
  assert.equal(packed.archiveBytes.length, 18060);
  assert.equal(packed.dataOffset, 51);
  assert.equal(packed.dataSize, 16259);
  assert.equal(packed.indexOffset, 16310);
  assert.equal(
    bytesToHex(sha256(packed.archiveBytes)),
    'be96db50939cd5ab9b2dbdd272561dd79ca49dc4a59615bccf1afc852b60ddd7',
  );

  // Interoperability with existing Yataverse src/cid.mts & src/car.mts
  const parsedExisting = parseCar(packed.archiveBytes);
  assert.equal(parsedExisting.version, 2);
  assert.deepEqual(parsedExisting.roots, [pr.rootCid]);
  assert.equal(parsedExisting.blocks.length, sPr.totalBlockCount);
  for (const blk of parsedExisting.blocks) {
    assert.equal(yataverseVerifyBlock(blk.cid, blk.bytes), true);
  }
  const cborBlk = encodeDagCborBlock({ hello: 'yataverse', n: KOTOBA_984_GOLDEN_VECTOR.exactI64Pos });
  assert.equal(cborBlk.cid, cidFor(cborBlk.raw, CODEC_DAG_CBOR));
  const rawBlk = encodeRawBlock(encodeUtf8('raw-block'));
  assert.equal(rawBlk.cid, cidFor(rawBlk.raw, CODEC_RAW));
});

test('Full query equivalence & exact I64/F64 preservation across all 5 layouts and shuffled input order', () => {
  const { entities, edges } = makeGoldenFixture();
  const shuffledEnts = [...entities].reverse();
  const shuffledEdges = [...edges].reverse();

  for (const rootMode of ['single-root', 'sharded-root'] as const) {
    const sRow = new BlockStore();
    const sCol = new BlockStore();
    const sCsr = new BlockStore();
    const sBp = new BlockStore();
    const sPr = new BlockStore();

    const lRow = RowDagLayout.build(sRow, entities, edges, { pageSize: 2, rootMode });
    const lCol = ColumnDagLayout.build(sCol, entities, edges, { pageSize: 2, rootMode });
    const lCsr = PagedCsrLayout.build(sCsr, entities, edges, { pageSize: 2, rootMode });
    const lBp = KotobaseOrderedIndexLayout.build(sBp, entities, edges, { treeKind: 'merkle-bplus', pageSize: 4, rootMode });
    const lPr = KotobaseOrderedIndexLayout.build(sPr, entities, edges, { treeKind: 'prolly', pageSize: 4, rootMode });

    // Shuffled input order produces byte-identical root CIDs
    assert.equal(RowDagLayout.build(new BlockStore(), shuffledEnts, shuffledEdges, { pageSize: 2, rootMode }).rootCid, lRow.rootCid);
    assert.equal(ColumnDagLayout.build(new BlockStore(), shuffledEnts, shuffledEdges, { pageSize: 2, rootMode }).rootCid, lCol.rootCid);
    assert.equal(PagedCsrLayout.build(new BlockStore(), shuffledEnts, shuffledEdges, { pageSize: 2, rootMode }).rootCid, lCsr.rootCid);
    assert.equal(KotobaseOrderedIndexLayout.build(new BlockStore(), shuffledEnts, shuffledEdges, { treeKind: 'prolly', pageSize: 4, rootMode }).rootCid, lPr.rootCid);

    // 1. Point lookup equivalence + exact I64 beyond 2^53 & exact F64 raw8 bits
    for (const ent of entities) {
      const r = lRow.pointLookup(ent.eid);
      const c = lCol.pointLookup(ent.eid);
      const b = lBp.pointLookup(ent.eid);
      const p = lPr.pointLookup(ent.eid);
      assert.ok(r && c && b && p);
      for (const got of [c, b, p]) {
        assert.equal(got.entity.byteSize, r.entity.byteSize);
        assert.equal(got.entity.commentRatio.toHex(), r.entity.commentRatio.toHex());
        assert.equal(got.entity.sourceCid.cid, r.entity.sourceCid.cid);
        assert.deepEqual(got.outEdges, r.outEdges);
      }
    }
    const e1 = lPr.pointLookup(1n)!;
    const e2 = lPr.pointLookup(2n)!;
    assert.equal(e1.entity.byteSize, 9007199255975559n);
    assert.equal(e1.entity.commentRatio.toHex(), '3fc2492492492492');
    assert.equal(e2.entity.byteSize, -9007199262395313n);
    assert.equal(e2.entity.commentRatio.toHex(), '8000000000000000');

    // 2. Half-open range scan [lo, hi): exact hi=4096n MUST be excluded!
    const rScan = lRow.rangeScanByteSize(512n, 4096n);
    const cScan = lCol.rangeScanByteSize(512n, 4096n);
    const bpScan = lBp.rangeScanByteSize(512n, 4096n);
    const prScan = lPr.rangeScanByteSize(512n, 4096n);
    assert.deepEqual(rScan, [
      { byteSize: 512n, eid: 4n },
      { byteSize: 1024n, eid: 6n },
    ]);
    assert.deepEqual(cScan.hits, rScan);
    assert.deepEqual(bpScan, rScan);
    assert.deepEqual(prScan, rScan);
    // Range [40_000, 50_000) prunes non-overlapping row groups via [min_byte_size, max_byte_size] zone map
    const highScan = lCol.rangeScanByteSize(40_000n, 50_000n);
    assert.deepEqual(highScan.hits, [{ byteSize: 42224n, eid: 5n }]);
    assert.ok(highScan.groupsPruned >= 1, 'column zone map must prune non-overlapping groups');

    // Negative I64 range sorts before 0
    const negScan = lPr.rangeScanByteSize(-9007199262395313n, 0n);
    assert.deepEqual(negScan, [{ byteSize: -9007199262395313n, eid: 2n }]);

    // 3. Full projection equivalence
    const pRow = lRow.projectColumns();
    const pCol = lCol.projectColumns();
    const pPr = lPr.projectColumns();
    assert.equal(pCol.length, entities.length);
    for (let i = 0; i < pRow.length; i++) {
      assert.equal(pCol[i].eid, pRow[i].eid);
      assert.equal(pCol[i].byteSize, pRow[i].byteSize);
      assert.equal(pCol[i].commentRatio.toHex(), pRow[i].commentRatio.toHex());
      assert.equal(pPr[i].eid, pRow[i].eid);
      assert.equal(pPr[i].byteSize, pRow[i].byteSize);
      assert.equal(pPr[i].commentRatio.toHex(), pRow[i].commentRatio.toHex());
    }

    // 4. 2-hop traversal equivalence including Handle-hydrated Paged CSR
    const hydrated = lCsr.hydrateHandles({ verify: true });
    assert.ok(hydrated >= 1);
    const tRow = lRow.traverse2Hop(1n, ':kotoba/requires');
    const tPr = lPr.traverse2Hop(1n, ':kotoba/requires');
    const tCsr = lCsr.traverse2Hop(1n, ':kotoba/requires', { useHandles: false });
    const tCsrHandle = lCsr.traverse2Hop(1n, ':kotoba/requires', { useHandles: true });
    assert.deepEqual(tRow, [2n, 3n, 6n]);
    assert.deepEqual(tPr, tRow);
    assert.deepEqual(tCsr, tRow);
    assert.deepEqual(tCsrHandle, tRow);
  }
});
