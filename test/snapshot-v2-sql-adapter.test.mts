import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { executeSql } from '../src/ontology-sql.mts';
import {
  CidLink,
  ExactF64,
  MemoryRangeReader,
  SnapshotV2Error,
  encodeDagCborBlock,
  encodeRawBlock,
  encodeUtf8,
  executePrivateSnapshotV2Sql,
  openPrivateSnapshotV2SqlTables,
  packCarV2,
  sealPrivateSnapshotV2,
  type AsyncRangeReader,
  type EdgeRecord,
  type EntityRecord,
} from '../src/snapshot-v2/index.mts';

const SCHEMA_CID = new CidLink(
  'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy',
  ':cid/ontology',
);

function makeKey32(seed: number): Uint8Array {
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = (seed * 41 + i * 17) & 0xff;
  return out;
}

function buildPrivateDataset(entityCount: number, prefix = 'priv'): {
  entities: EntityRecord[];
  edges: EdgeRecord[];
} {
  const srcCid = new CidLink(encodeRawBlock(encodeUtf8(`${prefix}-src`)).cid, ':cid/source-form');
  const entities: EntityRecord[] = [];
  const edges: EdgeRecord[] = [];
  for (let i = 1; i <= entityCount; i++) {
    const eid = BigInt(i);
    entities.push({
      eid,
      entityClass: i % 4 === 0 ? ':kotoba/NativeModule' : ':kotoba/CompatModule',
      name: `${prefix}.${String(i).padStart(4, '0')}`,
      domain: `dom-${i % 5}`,
      relPath: `lang/dom-${i % 5}/${prefix}-${i}.kotoba`,
      byteSize: BigInt(i * 100),
      lineCount: BigInt(10 + (i % 25)),
      symbolCount: BigInt(1 + (i % 7)),
      exportCount: BigInt(i % 3),
      commentRatio: ExactF64.fromNumber(0.25),
      isPureForm: i % 2 === 0,
      hasExports: true,
      sourceCid: srcCid,
      txEpoch: 1n,
    });
    if (i < entityCount) {
      edges.push({ srcEid: eid, relKind: ':kotoba/requires', dstEid: BigInt(i + 1) });
    }
    if (i + 2 <= entityCount) {
      edges.push({ srcEid: eid, relKind: ':kotoba/declares-ref', dstEid: BigInt(i + 2) });
    }
  }
  return { entities, edges };
}

test('Client private SQL adapter: column-selective lazy decrypt vs full scan, CSR JOIN, and eidRange pruning', async () => {
  const key = makeKey32(19);
  const { entities, edges } = buildPrivateDataset(256, 'client');
  const sealed = await sealPrivateSnapshotV2({
    keyBytes32: key,
    snapshotEpoch: 3n,
    oacSchemaCid: SCHEMA_CID,
    entities,
    edges,
    profile: {
      includeColumnDag: true,
      includePagedCsr: true,
      prollyPageSize: 32,
      columnPageSize: 64,
      csrPageSize: 64,
    },
  });
  const archive = sealed.carv2.archiveBytes;

  // Full-column scan (baseline)
  const fullResult = await executePrivateSnapshotV2Sql(
    archive,
    key,
    'SELECT class, COUNT(*) AS cnt FROM entities GROUP BY class ORDER BY class ASC',
    {},
  );
  assert.equal(fullResult.manifestCid, sealed.manifestCid);
  assert.equal(fullResult.rowCount, 2);

  // Column-selective lazy decrypt (only eid + class; no CSR link tables)
  const selectiveHandle = await openPrivateSnapshotV2SqlTables(archive, key, {
    columns: ['eid', 'class'],
    includeCsrLinkTables: false,
  });
  const selectiveSql = executeSql(
    selectiveHandle,
    'SELECT class, COUNT(*) AS cnt FROM entities GROUP BY class ORDER BY class ASC',
    { basisCid: selectiveHandle.basisCid },
  );
  assert.equal(selectiveSql.rowCount, 2);
  assert.deepEqual(selectiveSql.rows, fullResult.rows);

  const selectiveStats = selectiveHandle.readStats();
  const fullStats = fullResult.sqlStats;
  assert.equal(selectiveStats.csrPagesFetched, 0);
  assert.equal(selectiveStats.columnsFetched, 8); // 4 row groups * 2 columns (eid, class)
  assert.ok(
    selectiveStats.columnsFetched < fullStats.columnsFetched * 0.25,
    `expected selective columnsFetched (${selectiveStats.columnsFetched}) < 25% of full (${fullStats.columnsFetched})`,
  );
  assert.ok(
    selectiveStats.pagesDecrypted < selectiveStats.totalEncryptedPages * 0.25,
    `expected < 25% of encrypted pages decrypted, got ${selectiveStats.pagesDecrypted}/${selectiveStats.totalEncryptedPages}`,
  );
  assert.ok(
    selectiveStats.pagesDecrypted < fullStats.pagesDecrypted,
    `expected selective pagesDecrypted (${selectiveStats.pagesDecrypted}) < full (${fullStats.pagesDecrypted})`,
  );

  // JOIN over encrypted CSR `requires` + `declares_ref` with eidRange & @param binding
  const joinResult = await executePrivateSnapshotV2Sql(
    archive,
    key,
    `SELECT e.name AS src_name, r.rel_kind, r.dst_eid
     FROM CompatModule e
     INNER JOIN edges r ON e.eid = r.src_eid
     WHERE e.eid = @target_eid
     ORDER BY r.dst_eid ASC`,
    {
      columns: ['eid', 'class', 'name'],
      eidRange: { lo: 1n, hi: 65n },
      includeCsrLinkTables: true,
      parameters: { target_eid: 1 },
    },
  );
  assert.equal(joinResult.rowCount, 2);
  assert.deepEqual(joinResult.rows, [
    { src_name: 'client.0001', rel_kind: ':kotoba/requires', dst_eid: 2 },
    { src_name: 'client.0001', rel_kind: ':kotoba/declares-ref', dst_eid: 3 },
  ]);
  assert.equal(joinResult.sqlStats.groupsTotal, 4);
  assert.equal(joinResult.sqlStats.groupsPruned, 3);
  assert.ok(joinResult.privateStats.pagesDecrypted < joinResult.privateStats.totalEncryptedPages * 0.2);

  // 2-hop traversal exposed directly on PrivateSnapshotV2SqlHandle
  const hop2 = await selectiveHandle.traverse2Hop(10n, ':kotoba/requires');
  assert.deepEqual(hop2, [11n, 12n]);
});

test('Client private SQL adapter: :opaque-unordered byteSizeRange refuses fail-closed BEFORE decrypting any page', async () => {
  const key = makeKey32(23);
  const { entities, edges } = buildPrivateDataset(64, 'opaque');
  const sealed = await sealPrivateSnapshotV2({
    keyBytes32: key,
    snapshotEpoch: 1n,
    oacSchemaCid: SCHEMA_CID,
    entities,
    edges,
    profile: { includeColumnDag: true, includePagedCsr: true, columnPageSize: 32 },
  });
  const archive = sealed.carv2.archiveBytes;
  const cipherCids = new Set(sealed.directory.map((d) => d.cipherCid));
  const cipherRanges = sealed.carv2.entries
    .filter((e) => cipherCids.has(e.cid))
    .map((e) => ({ start: e.blockOffset, end: e.blockOffset + e.blockLength }));
  assert.ok(cipherRanges.length > 0);

  const mem = new MemoryRangeReader(archive);
  const baselineRanges: Array<{ offset: number; length: number }> = [];
  const baselineSpy: AsyncRangeReader = {
    get size() {
      return mem.size;
    },
    async readRange(offset: number, length: number): Promise<Uint8Array> {
      baselineRanges.push({ offset, length });
      return mem.readRangeSync(offset, length);
    },
  };
  await openPrivateSnapshotV2SqlTables(baselineSpy, key, { columns: ['eid'], includeCsrLinkTables: false });
  // Compare against opening just header + index + manifest + directory (no query execution):
  const readRanges: Array<{ offset: number; length: number }> = [];
  const spyReader: AsyncRangeReader = {
    get size() {
      return mem.size;
    },
    async readRange(offset: number, length: number): Promise<Uint8Array> {
      readRanges.push({ offset, length });
      return mem.readRangeSync(offset, length);
    },
  };

  let capturedHandle: { privateReadStats(): { pagesDecrypted: number; encryptedBlocksFetched: number } } | undefined;
  await assert.rejects(
    () =>
      openPrivateSnapshotV2SqlTables(spyReader, key, {
        byteSizeRange: { lo: 100n, hi: 500n },
        onManifest: () => {
          capturedHandle = undefined;
        },
      }),
    (e: unknown) =>
      e instanceof SnapshotV2Error && e.code === ':kotobase.storage/opaque-unordered-range-refused',
  );
  assert.equal(capturedHandle, undefined);
  const firstFailCount = readRanges.length;

  // Also fails closed via executePrivateSnapshotV2Sql without reading any cipher block
  await assert.rejects(
    () =>
      executePrivateSnapshotV2Sql(spyReader, key, 'SELECT eid FROM entities', {
        byteSizeRange: { lo: 100n, hi: 500n },
      }),
    (e: unknown) =>
      e instanceof SnapshotV2Error && e.code === ':kotobase.storage/opaque-unordered-range-refused',
  );
  const secondFailRanges = readRanges.slice(firstFailCount);
  assert.equal(secondFailRanges.length, firstFailCount);

  // Only header/index/manifest/privateDirectory reads may occur — NEVER any cipher block fetch!
  assert.ok(
    firstFailCount < baselineRanges.length,
    `refused byteSizeRange must read fewer ranges (${firstFailCount}) than an actual column query (${baselineRanges.length})`,
  );
  for (const r of readRanges) {
    assert.ok(
      !cipherRanges.some((c) => r.offset === c.start && r.length === c.end - c.start),
      `refused byteSizeRange must never fetch a cipher block directly; got [${r.offset}, +${r.length})`,
    );
  }
});

test('Client private SQL adapter: wrong key and tampered cipher block AEAD failures fail closed', async () => {
  const key = makeKey32(31);
  const wrongKey = makeKey32(32);
  const { entities, edges } = buildPrivateDataset(32, 'tamper');
  const sealed = await sealPrivateSnapshotV2({
    keyBytes32: key,
    snapshotEpoch: 7n,
    oacSchemaCid: SCHEMA_CID,
    entities,
    edges,
    profile: { includeColumnDag: true, includePagedCsr: true, columnPageSize: 16 },
  });
  const archive = sealed.carv2.archiveBytes;

  // Wrong 32-byte key -> :snapshot-v2/aead-auth-failed
  await assert.rejects(
    () => executePrivateSnapshotV2Sql(archive, wrongKey, 'SELECT COUNT(*) FROM entities'),
    (e: unknown) => e instanceof SnapshotV2Error && e.code === ':snapshot-v2/aead-auth-failed',
  );

  // Bit-flip inside encrypted column-dag block -> :block/cid-mismatch
  const colDirEntry = sealed.directory.find((d) => d.viewKind === 'column-dag')!;
  const targetEntry = sealed.carv2.entries.find((e) => e.cid === colDirEntry.cipherCid)!;
  const bitFlipped = archive.slice();
  bitFlipped[targetEntry.blockOffset + 8] ^= 0x01;
  await assert.rejects(
    () => executePrivateSnapshotV2Sql(bitFlipped, key, 'SELECT COUNT(*) FROM entities'),
    (e: unknown) => e instanceof SnapshotV2Error && e.code === ':block/cid-mismatch',
  );

  // Re-wrapped tampered ciphertext (valid cipherCid, invalid GCM auth tag / AAD) -> :snapshot-v2/aead-auth-failed
  const mutatedEntry = sealed.directory.find((d) => d.viewKind === 'column-dag')!;
  const forgedBlock = encodeDagCborBlock({
    schema: 'yataverse.snapshot-v2.encrypted-page/v1',
    algorithm: 'AES-256-GCM',
    nonce: crypto.randomBytes(12),
    ciphertext: crypto.randomBytes(48),
  });
  const keptBlocks = sealed.carv2.entries
    .filter((e) => e.cid !== mutatedEntry.cipherCid && e.cid !== sealed.directoryCid && e.cid !== sealed.manifestCid)
    .map((e) => ({
      cid: e.cid,
      bytes: archive.subarray(e.blockOffset, e.blockOffset + e.blockLength),
    }));
  const newDir = encodeDagCborBlock({
    schema: 'yataverse.snapshot-v2.private-directory/v1',
    snapshot_epoch: sealed.manifest.privateDirectory.snapshotEpoch,
    entries: sealed.directory.map((d) => [
      new CidLink(d.plaintextCid, ':cid/value'),
      new CidLink(d.plaintextCid === mutatedEntry.plaintextCid ? forgedBlock.cid : d.cipherCid, ':cid/value'),
      d.viewKind,
      d.pageIndex,
    ]),
  });
  const newManifest = encodeDagCborBlock({
    ...sealed.manifest,
    privateDirectory: {
      ...sealed.manifest.privateDirectory,
      root: new CidLink(newDir.cid, ':cid/data-root'),
    },
  });
  const forgedCar = packCarV2(
    [newManifest.cid],
    [
      ...keptBlocks,
      { cid: forgedBlock.cid, bytes: forgedBlock.raw },
      { cid: newDir.cid, bytes: newDir.raw },
      { cid: newManifest.cid, bytes: newManifest.raw },
    ],
    { includeIndex: true },
  );

  await assert.rejects(
    () => executePrivateSnapshotV2Sql(forgedCar.archiveBytes, key, 'SELECT COUNT(*) FROM entities'),
    (e: unknown) => e instanceof SnapshotV2Error && e.code === ':snapshot-v2/aead-auth-failed',
  );
});
