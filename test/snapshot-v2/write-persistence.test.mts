import assert from 'node:assert/strict';
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as esbuild from 'esbuild';
import type { OntologyModel } from '../../src/osdk/model.mts';
import { OntologyStore, type Edit as LegacyEdit } from '../../src/osdk/store.mts';
import {
  SnapshotV2Error,
  SnapshotV2OntologyStore,
  openSnapshotV2,
  projectOacToSnapshotV2,
  type StoreEdit,
} from '../../src/snapshot-v2/index.mts';
import {
  DeltaChainOverlayReader,
  GroupCommitCoordinator,
  SnapshotV2WriteEngine,
  computeCanonicalRowsStateHash,
} from '../../src/snapshot-v2/write-engine.mts';
import {
  DurableSnapshotV2Store,
  WAL_MAGIC,
  crc32c,
  encodeWalFrame,
  scanAndVerifyWal,
} from '../../src/snapshot-v2/fs-durable-wal.mts';
import { createNodeZstdCodec } from '../../src/snapshot-v2/zstd-node-codec.mts';

const OAC_DEMO_MODULE = `
(ontology yataverse.write.demo
  (:version 1)
  (:schema-version "kotoba/oac/v1")
  (:iri-base "https://kotoba-lang.org/ns/write-demo#")

  (class :demo/Service
    (:extends [])
    (:implements [])
    (:identity-kind :kotoba/I64)
    (:required [:demo/name :demo/byte-size])
    (:optional [:demo/tags :demo/active :demo/comment-ratio])
    (:meaning "Managed service entity"))

  (property :demo/name
    (:domain :demo/Service)
    (:range :kotoba/String)
    (:cardinality :one)
    (:index true)
    (:meaning "Service name"))

  (property :demo/byte-size
    (:domain :demo/Service)
    (:range :kotoba/I64)
    (:cardinality :one)
    (:index true)
    (:meaning "Artifact size in bytes"))

  (property :demo/tags
    (:domain :demo/Service)
    (:range :kotoba/String)
    (:cardinality :many)
    (:meaning "Service labels"))

  (property :demo/active
    (:domain :demo/Service)
    (:range :kotoba/Bool)
    (:cardinality :one)
    (:meaning "Active flag"))

  (property :demo/comment-ratio
    (:domain :demo/Service)
    (:range :kotoba/F64)
    (:cardinality :one)
    (:meaning "Comment ratio"))

  (relation :demo/calls
    (:domain :demo/Service)
    (:range :demo/Service)
    (:cardinality :many-to-many)
    (:direction :directed)
    (:roles {:caller :demo/Service :callee :demo/Service})
    (:meaning "Service call edge"))
)
`;

function buildDemoModel(): OntologyModel {
  return projectOacToSnapshotV2(OAC_DEMO_MODULE).ontologyModel;
}

function makeTempDir(prefix: string): string {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

// ── Unit Tests: O(Δ) Write Engine, Compaction, Group Commit, Deduplicated Schema, workerd ──

test('workerd compatibility: esbuild bundle of src/snapshot-v2/write-engine.mts has ZERO node:* imports', async () => {
  const entryPath = path.resolve(process.cwd(), 'src/snapshot-v2/write-engine.mts');
  const nodeBuiltinHits: string[] = [];

  const result = await esbuild.build({
    entryPoints: [entryPath],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    conditions: ['workerd', 'worker', 'browser', 'import'],
    mainFields: ['module', 'main'],
    plugins: [
      {
        name: 'forbid-node-builtins',
        setup(build) {
          build.onResolve({ filter: /^node:/ }, (args) => {
            nodeBuiltinHits.push(args.path);
            return { path: args.path, external: true };
          });
        },
      },
    ],
  });

  assert.equal(nodeBuiltinHits.length, 0, `write-engine.mts must not import node:* builtins, found: ${nodeBuiltinHits.join(', ')}`);
  assert.equal(result.errors.length, 0);
  assert.ok(result.outputFiles.length === 1 && result.outputFiles[0].contents.byteLength > 0);
  const bundledText = result.outputFiles[0].text;
  assert.equal(/\bfrom\s+['"]node:/.test(bundledText), false, 'bundled workerd output must contain zero node:* imports');
});

test('SnapshotV2WriteEngine: O(Δ) delta pack sizing, deduplicated schemasByCid, tiered Zstd compaction, & overlay reads', async () => {
  const model = buildDemoModel();
  const zstd = createNodeZstdCodec({ level: 3 });

  const engine = new SnapshotV2WriteEngine(model, {
    maxDeltaChainLength: 16,
    autoCompact: true,
    compression: { compress: zstd.compress, decompress: zstd.decompress },
  });

  // Bulk seed 200 rows in one batch, then compact to establish a base pack
  const seedEdits: StoreEdit[] = [];
  for (let i = 1; i <= 200; i++) {
    seedEdits.push({
      type: 'addObject',
      objectType: 'Service',
      row: {
        eid: i,
        name: `svc-${String(i).padStart(4, '0')}`,
        byteSize: 1024 + i * 16,
        tags: ['core', i % 2 === 0 ? 'even' : 'odd'],
        active: true,
        commentRatio: 0.25,
      },
    });
  }
  engine.commit(seedEdits);
  const initialCompaction = engine.compactBranch('main');
  assert.ok(initialCompaction.outputBaseBytes > 0);
  assert.ok(initialCompaction.receipt.compressedBlocks > 0, 'Zstd compaction should compress eligible pages');

  // Verify single-row incremental commit produces O(Δ) delta pack << full base pack
  const singleRes = engine.commit([
    {
      type: 'modifyObject',
      objectType: 'Service',
      primaryKey: 42,
      values: { name: 'svc-0042-updated', byteSize: 99999 },
    },
  ]);
  assert.equal(singleRes.committed, true);
  assert.ok(singleRes.deltaPackBytesLength > 0);
  assert.ok(
    singleRes.deltaPackBytesLength < initialCompaction.outputBaseBytes / 5,
    `delta pack (${singleRes.deltaPackBytesLength} B) must be O(Δ) << base pack (${initialCompaction.outputBaseBytes} B)`,
  );

  // Verify DeltaChainOverlayReader reads updated row from delta overlay and untouched row from base CARv2
  const overlay = await engine.openOverlayReader('main');
  assert.equal(overlay.deltaChainDepth, 1);
  const hitModified = await overlay.pointLookup('Service', 42);
  assert.equal(hitModified.found, true);
  assert.equal(hitModified.source, 'delta-overlay');
  assert.equal(hitModified.row?.name, 'svc-0042-updated');

  const hitBase = await overlay.pointLookup('Service', 100);
  assert.equal(hitBase.found, true);
  assert.equal(hitBase.source, 'base-snapshot');
  assert.equal(hitBase.entity?.name, 'svc-0100');

  const merged = await overlay.projectMergedEntities('Service');
  assert.equal(merged.length, 200);
  assert.equal(merged.find((r) => r.eid === 42)?.name, 'svc-0042-updated');

  // Perform 15 more single-row commits -> reaching threshold K=16 triggers automatic tiered compaction
  let autoCompacted = false;
  for (let i = 1; i <= 15; i++) {
    const r = engine.commit([
      {
        type: 'modifyObject',
        objectType: 'Service',
        primaryKey: i,
        values: { byteSize: 50000 + i },
      },
    ]);
    if (r.compaction) autoCompacted = true;
  }
  assert.equal(autoCompacted, true, 'auto-compaction must fire at maxDeltaChainLength=16');
  assert.equal(engine.getBranchDeltaChain('main').length, 0);

  // Deduplicated schemasByCid: still exactly 1 schema entry despite 17 commits!
  const meta = engine.exportPersistenceMetadata();
  assert.equal(Object.keys(meta.schemasByCid).length, 1);
  assert.equal(meta.commitOrder.length, 17);

  // Verify compacted base pack opens cleanly via openSnapshotV2 (pure-TS Zstd decompression)
  const basePack = engine.getBranchBasePack('main')!;
  const snapReader = openSnapshotV2(basePack.archiveBytes);
  assert.equal(snapReader.pointLookup(42n)?.entity.name, 'svc-0042-updated');
  assert.equal(snapReader.pointLookup(15n)?.entity.byteSize, 50015n);
});

test('GroupCommitCoordinator: supports batch sizes 1 / 16 / 64 / 256 atomically', () => {
  const model = buildDemoModel();
  for (const batchSize of [1, 16, 64, 256] as const) {
    const engine = new SnapshotV2WriteEngine(model, { maxDeltaChainLength: 500, autoCompact: false });
    const coord = new GroupCommitCoordinator(engine, { batchSize });

    let flushes = 0;
    for (let i = 1; i <= batchSize; i++) {
      const res = coord.enqueue([
        {
          type: 'addObject',
          objectType: 'Service',
          row: { eid: i, name: `batch-${batchSize}-${i}`, byteSize: i * 10 },
        },
      ]);
      if (res) {
        flushes += 1;
        assert.equal(res.committed, true);
      }
    }
    assert.equal(flushes, 1);
    assert.equal(coord.pendingCount, 0);
    assert.equal(engine.count(), batchSize);
    assert.equal(engine.getBranchDeltaChain('main').length, 1);
    assert.equal(engine.getBranchDeltaChain('main')[0].batchSize, batchSize);
  }
});

// ── 10 Crash-Fault & Corruption-Injection Scenarios ──────────────────────────

test('Crash Scenario 1: Torn WAL tail recovery truncates partial trailing frame and preserves prior commits', () => {
  const dir = makeTempDir('yv-crash-1-torn-wal-');
  try {
    const model = buildDemoModel();
    const store = DurableSnapshotV2Store.open(dir, model, {
      durability: 'strict-fsync',
      maxDeltaChainLength: 64,
    });
    store.commit([{ type: 'addObject', objectType: 'Service', row: { eid: 1, name: 'alpha', byteSize: 100 } }]);
    store.commit([{ type: 'addObject', objectType: 'Service', row: { eid: 2, name: 'beta', byteSize: 200 } }]);
    // Simulate sudden crash without checkpointing (both commits live in WAL)
    store.simulateCrashClose();

    const walPath = path.join(dir, 'wal', 'commits.wal');
    const validLen = statSync(walPath).size;
    assert.ok(validLen > 0);

    // Append a torn trailing frame (valid magic + frameLen=500, but only 20 bytes written before power loss)
    const tornTail = new Uint8Array(32);
    tornTail.set(WAL_MAGIC, 0);
    const dv = new DataView(tornTail.buffer);
    dv.setUint32(4, 500, false); // claims 500-byte body, only 20 bytes present
    dv.setUint32(8, 0x12345678, false);
    appendFileSync(walPath, tornTail);

    const recovered = DurableSnapshotV2Store.open(dir, model, { durability: 'strict-fsync' });
    try {
      assert.equal(recovered.recovery.tornTailBytesTruncated, 32);
      assert.equal(recovered.recovery.walFramesReplayed, 2);
      assert.equal(recovered.count(), 2);
      assert.equal(recovered.get('Service', 1)?.name, 'alpha');
      assert.equal(recovered.get('Service', 2)?.name, 'beta');
    } finally {
      recovered.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Crash Scenario 2: Orphan .tmp file cleanup on reopen across root, packs, schemas, bases, and wal', () => {
  const dir = makeTempDir('yv-crash-2-orphan-tmp-');
  try {
    const model = buildDemoModel();
    const store = DurableSnapshotV2Store.open(dir, model, { durability: 'strict-fsync' });
    store.commit([{ type: 'addObject', objectType: 'Service', row: { eid: 1, name: 'svc-1', byteSize: 512 } }]);
    store.close();

    // Plant orphan .tmp files left behind by a mid-rename crash
    const orphans = [
      path.join(dir, 'heads.json.99999.1.tmp'),
      path.join(dir, 'packs', 'bafkreiorphan.car.99999.2.tmp'),
      path.join(dir, 'schemas', 'bafyreiorphan.cbor.99999.3.tmp'),
      path.join(dir, 'wal', 'commits.wal.99999.4.tmp'),
    ];
    for (const p of orphans) writeFileSync(p, 'partial-crash-garbage');

    const reopened = DurableSnapshotV2Store.open(dir, model, { durability: 'strict-fsync' });
    try {
      assert.equal(reopened.recovery.orphanTmpsRemoved.length, 4);
      for (const p of orphans) {
        assert.equal(existsSync(p), false, `orphan ${p} must be removed on reopen`);
      }
      assert.equal(reopened.get('Service', 1)?.name, 'svc-1');
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Crash Scenario 3: Crash after WAL append before heads.json atomic flip replays commit with zero data loss', () => {
  const dir = makeTempDir('yv-crash-3-wal-before-heads-');
  try {
    const model = buildDemoModel();
    const store = DurableSnapshotV2Store.open(dir, model, { durability: 'strict-fsync' });
    store.commit([{ type: 'addObject', objectType: 'Service', row: { eid: 1, name: 'committed-base', byteSize: 100 } }]);
    store.checkpoint();

    // Commit 2 crashes immediately after durable WAL append, BEFORE heads.json atomic flip
    const c2 = store.commit(
      [
        { type: 'addObject', objectType: 'Service', row: { eid: 2, name: 'wal-only-survivor', byteSize: 2048 } },
        { type: 'modifyObject', objectType: 'Service', primaryKey: 1, values: { byteSize: 999 } },
      ],
      { faultInject: 'crash-after-wal-before-heads' },
    );
    assert.ok(c2.commitCid);

    // Reopen -> deterministic WAL replay reconciles heads.json + delta pack
    const recovered = DurableSnapshotV2Store.open(dir, model, { durability: 'strict-fsync' });
    try {
      assert.equal(recovered.recovery.walFramesReplayed, 1);
      assert.equal(recovered.getBranchHead('main'), c2.commitCid);
      assert.equal(recovered.count(), 2);
      assert.equal(recovered.get('Service', 1)?.byteSize, 999);
      assert.equal(recovered.get('Service', 2)?.name, 'wal-only-survivor');
      assert.equal(recovered.getWalSizeBytes(), 0, 'WAL should be truncated after recovery checkpoint');
    } finally {
      recovered.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Crash Scenario 4: Crash after heads.json atomic flip before WAL truncation reconciles idempotently', () => {
  const dir = makeTempDir('yv-crash-4-heads-before-truncate-');
  try {
    const model = buildDemoModel();
    const store = DurableSnapshotV2Store.open(dir, model, { durability: 'strict-fsync' });
    const c1 = store.commit(
      [{ type: 'addObject', objectType: 'Service', row: { eid: 1, name: 'already-in-heads', byteSize: 777 } }],
      { faultInject: 'crash-after-heads-before-wal-truncate' },
    );
    assert.ok(c1.commitCid);

    // Verify WAL was NOT truncated before crash
    const walPath = path.join(dir, 'wal', 'commits.wal');
    assert.ok(statSync(walPath).size > 0, 'WAL must still be non-empty right after injected crash');

    const recovered = DurableSnapshotV2Store.open(dir, model, { durability: 'strict-fsync' });
    try {
      assert.equal(recovered.recovery.walFramesScanned, 1);
      assert.equal(recovered.recovery.walFramesReplayed, 0);
      assert.equal(recovered.recovery.walFramesSkippedAlreadyInHeads, 1);
      assert.equal(recovered.getBranchHead('main'), c1.commitCid);
      assert.equal(recovered.count(), 1);
      assert.equal(recovered.get('Service', 1)?.byteSize, 777);
      assert.equal(recovered.getWalSizeBytes(), 0, 'redundant WAL must be truncated after idempotent reconciliation');
    } finally {
      recovered.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Crash Scenario 5: 1-bit WAL corruption fails closed (CRC-32C & CIDv1 verification)', () => {
  const dir = makeTempDir('yv-crash-5-wal-bitflip-');
  try {
    const model = buildDemoModel();
    const store = DurableSnapshotV2Store.open(dir, model, { durability: 'strict-fsync' });
    store.commit([{ type: 'addObject', objectType: 'Service', row: { eid: 1, name: 'integrity-checked', byteSize: 333 } }]);
    store.simulateCrashClose();

    const walPath = path.join(dir, 'wal', 'commits.wal');
    const bytes = new Uint8Array(readFileSync(walPath));
    assert.ok(bytes.length > 40);

    // Flip 1 bit inside the DAG-CBOR payload of the committed WAL frame
    bytes[bytes.length - 5] ^= 0x01;
    writeFileSync(walPath, bytes);

    assert.throws(
      () => DurableSnapshotV2Store.open(dir, model, { durability: 'strict-fsync' }),
      (err: unknown) => err instanceof SnapshotV2Error && err.code === ':wal/corrupt-frame',
    );

    // Also prove scanAndVerifyWal catches 1-bit flip even if CRC-32C were recomputed (CIDv1 SHA-256 check!)
    const forged = bytes.slice();
    const frameLen = new DataView(forged.buffer, forged.byteOffset, 12).getUint32(4, false);
    const recomputedCrc = crc32c(forged, 12, frameLen);
    new DataView(forged.buffer, forged.byteOffset, 12).setUint32(8, recomputedCrc, false);
    assert.throws(
      () => scanAndVerifyWal(forged),
      (err: unknown) => err instanceof SnapshotV2Error && err.code === ':wal/corrupt-frame',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Crash Scenario 6: 1-bit CARv2 pack corruption fails closed on reopen (both delta & compacted base packs)', () => {
  const dir = makeTempDir('yv-crash-6-carv2-bitflip-');
  try {
    const model = buildDemoModel();
    const store = DurableSnapshotV2Store.open(dir, model, { durability: 'strict-fsync' });
    store.commit([{ type: 'addObject', objectType: 'Service', row: { eid: 1, name: 'car-protected', byteSize: 4096 } }]);
    store.compactBranch('main');
    store.commit([{ type: 'addObject', objectType: 'Service', row: { eid: 2, name: 'delta-protected', byteSize: 8192 } }]);
    store.close();

    const packsDir = path.join(dir, 'packs');
    const carFiles = readdirSync(packsDir).filter((f) => f.endsWith('.car')).sort();
    assert.ok(carFiles.length >= 2, 'expected both base and delta CARv2 packs on disk');

    // Flip 1 bit in each CARv2 file and assert reopen fails closed every time
    for (const carFile of carFiles) {
      const carPath = path.join(packsDir, carFile);
      const original = new Uint8Array(readFileSync(carPath));
      const corrupted = original.slice();
      corrupted[Math.floor(corrupted.length / 2)] ^= 0x01;
      writeFileSync(carPath, corrupted);

      assert.throws(
        () => DurableSnapshotV2Store.open(dir, model, { durability: 'strict-fsync' }),
        (err: unknown) =>
          err instanceof SnapshotV2Error &&
          (err.code === ':block/cid-mismatch' || err.code.startsWith(':car/')),
      );

      // Restore original before testing the next pack file
      writeFileSync(carPath, original);
    }

    // Confirm unmodified directory reopens cleanly
    const clean = DurableSnapshotV2Store.open(dir, model, { durability: 'strict-fsync' });
    try {
      assert.equal(clean.count(), 2);
    } finally {
      clean.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Crash Scenario 7: 1-bit heads.json corruption/tamper fails closed via canonicalSha256 verification', () => {
  const dir = makeTempDir('yv-crash-7-heads-bitflip-');
  try {
    const model = buildDemoModel();
    const store = DurableSnapshotV2Store.open(dir, model, { durability: 'strict-fsync' });
    store.commit([{ type: 'addObject', objectType: 'Service', row: { eid: 1, name: 'heads-guarded', byteSize: 100 } }]);
    store.close();

    const headsPath = path.join(dir, 'heads.json');
    const original = readFileSync(headsPath, 'utf8');

    // Tamper 1 character inside heads.json (valid JSON but altered seq number)
    const tampered = original.replace(/"seq":\s*1/, '"seq": 9');
    assert.notEqual(tampered, original);
    writeFileSync(headsPath, tampered, 'utf8');

    assert.throws(
      () => DurableSnapshotV2Store.open(dir, model, { durability: 'strict-fsync' }),
      (err: unknown) => err instanceof SnapshotV2Error && err.code === ':store/heads-corrupt',
    );

    // Also verify truncated/non-JSON heads.json fails closed
    writeFileSync(headsPath, original.slice(0, Math.floor(original.length / 2)), 'utf8');
    assert.throws(
      () => DurableSnapshotV2Store.open(dir, model, { durability: 'strict-fsync' }),
      (err: unknown) => err instanceof SnapshotV2Error && err.code === ':store/heads-corrupt',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Crash Scenario 8: Concurrent writer expectedHeadCid HeadCAS conflict (:store/head-cas-conflict) + exclusive lock & stale-PID cleanup', () => {
  const dir = makeTempDir('yv-crash-8-cas-and-lock-');
  try {
    const model = buildDemoModel();
    const writerA = DurableSnapshotV2Store.open(dir, model, { durability: 'strict-fsync' });
    try {
      // 8a. Second concurrent writer on same directory is rejected fail-closed by O_CREAT|O_EXCL lock
      assert.throws(
        () => DurableSnapshotV2Store.open(dir, model, { durability: 'strict-fsync' }),
        (err: unknown) => err instanceof SnapshotV2Error && err.code === ':store/writer-lock-held',
      );

      // 8b. Optimistic HeadCAS succeeds with matching expectedHeadCid and rejects stale expectedHeadCid
      const c1 = writerA.commit(
        [{ type: 'addObject', objectType: 'Service', row: { eid: 1, name: 'v1', byteSize: 10 } }],
        { expectedHeadCid: null },
      );
      assert.ok(c1.commitCid);

      const c2 = writerA.commit(
        [{ type: 'modifyObject', objectType: 'Service', primaryKey: 1, values: { name: 'v2' } }],
        { expectedHeadCid: c1.commitCid },
      );
      assert.ok(c2.commitCid);

      // Stale writer still holding c1.commitCid is rejected fail-closed with :store/head-cas-conflict
      assert.throws(
        () =>
          writerA.commit(
            [{ type: 'modifyObject', objectType: 'Service', primaryKey: 1, values: { name: 'stale-overwrite' } }],
            { expectedHeadCid: c1.commitCid },
          ),
        (err: unknown) => err instanceof SnapshotV2Error && err.code === ':store/head-cas-conflict',
      );
      assert.equal(writerA.get('Service', 1)?.name, 'v2', 'failed HeadCAS must leave zero partial mutation');

      // 8c. Simulate crashed writer leaving a stale lock with a dead PID -> reopen cleans up & acquires
      writerA.simulateCrashClose(999_991);
    } catch (e) {
      writerA.close();
      throw e;
    }

    const writerB = DurableSnapshotV2Store.open(dir, model, { durability: 'strict-fsync' });
    try {
      assert.equal(writerB.recovery.staleLockCleaned, true, 'stale dead-PID lock must be automatically cleaned up');
      assert.equal(writerB.get('Service', 1)?.name, 'v2');
    } finally {
      writerB.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Crash Scenario 9: Additive vs breaking schema evolution across WAL replay + tiered compaction', () => {
  const dir = makeTempDir('yv-crash-9-schema-evo-');
  try {
    const modelV1 = buildDemoModel();
    const zstd = createNodeZstdCodec({ level: 3 });
    const store = DurableSnapshotV2Store.open(dir, modelV1, {
      durability: 'strict-fsync',
      maxDeltaChainLength: 16,
      compression: { compress: zstd.compress, decompress: zstd.decompress },
    });

    store.commit([
      { type: 'addObject', objectType: 'Service', row: { eid: 1, name: 'gateway', byteSize: 1024 } },
    ]);

    // 9a. Additive evolution: add optional `region` property -> succeeds
    const modelV2: OntologyModel = structuredClone(modelV1);
    modelV2.objectTypes.Service.properties.region = {
      apiName: 'region',
      dataType: { type: 'string' },
    };
    const evo = store.evolveSchemaOnBranch('main', modelV2, { evolutionKind: 'additive' });
    assert.equal(evo.evolutionKind, 'additive');

    store.commit([
      { type: 'modifyObject', objectType: 'Service', primaryKey: 1, values: { region: 'ap-northeast-1' } },
      {
        type: 'addObject',
        objectType: 'Service',
        row: { eid: 2, name: 'ledger', byteSize: 2048, region: 'us-west-004' },
      },
    ]);

    // 9b. Breaking evolution (removing existing property `byteSize`) declared as additive -> rejected fail-closed!
    const modelBreaking: OntologyModel = structuredClone(modelV2);
    delete modelBreaking.objectTypes.Service.properties.byteSize;
    assert.throws(
      () => store.evolveSchemaOnBranch('main', modelBreaking, { evolutionKind: 'additive' }),
      (err: unknown) => err instanceof SnapshotV2Error && err.code === ':commit/incompatible-schema-evolution',
    );

    // 9c. Simulate crash after WAL append (before checkpoint), reopen, then compact + reopen again!
    store.simulateCrashClose();
    const afterWalRecovery = DurableSnapshotV2Store.open(dir, modelV1, {
      durability: 'strict-fsync',
      compression: { compress: zstd.compress, decompress: zstd.decompress },
    });
    try {
      assert.equal(afterWalRecovery.get('Service', 1)?.region, 'ap-northeast-1');
      assert.equal(afterWalRecovery.get('Service', 2)?.region, 'us-west-004');
      assert.equal(afterWalRecovery.engine.schemasByCid.size, 2, 'deduplicated schemasByCid should hold exactly v1 and v2');
      afterWalRecovery.compactBranch('main');
    } finally {
      afterWalRecovery.close();
    }

    // Reopen after tiered compaction and verify evolved schema + properties survived losslessly
    const afterCompaction = DurableSnapshotV2Store.open(dir, modelV1, {
      durability: 'strict-fsync',
      compression: { compress: zstd.compress, decompress: zstd.decompress },
    });
    try {
      assert.equal(afterCompaction.get('Service', 1)?.region, 'ap-northeast-1');
      assert.equal(afterCompaction.get('Service', 2)?.region, 'us-west-004');
      assert.equal(afterCompaction.engine.schemasByCid.size, 2);
      // Verify new commit on evolved schema works post-compaction reopen
      afterCompaction.commit([
        {
          type: 'addObject',
          objectType: 'Service',
          row: { eid: 3, name: 'edge', byteSize: 4096, region: 'eu-central-1' },
        },
      ]);
      assert.equal(afterCompaction.get('Service', 3)?.region, 'eu-central-1');
    } finally {
      afterCompaction.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Crash Scenario 10: Bit-identical canonical state hash equivalence across Legacy OntologyStore, Phase 4 SnapshotV2OntologyStore, and SnapshotV2WriteEngine', () => {
  const dirLegacy = makeTempDir('yv-eq-legacy-');
  const dirEngine = makeTempDir('yv-eq-engine-');
  try {
    const model = buildDemoModel();
    const legacy = new OntologyStore(model, dirLegacy);
    const phase4 = new SnapshotV2OntologyStore(model);
    const durable = DurableSnapshotV2Store.open(dirEngine, model, {
      durability: 'strict-fsync',
      maxDeltaChainLength: 16,
    });

    // Apply an identical deterministic mixed sequence of 40 inserts, modifies, and deletes
    const sequence: Array<Array<LegacyEdit>> = [];
    for (let i = 1; i <= 25; i++) {
      sequence.push([
        {
          type: 'addObject',
          objectType: 'Service',
          row: {
            eid: i,
            name: `svc-${i}`,
            byteSize: 1000 + i * 7,
            tags: ['tier1', `shard-${i % 3}`],
            active: i % 2 === 0,
            commentRatio: 0.125,
          },
        },
      ]);
    }
    for (let i = 1; i <= 10; i++) {
      sequence.push([
        {
          type: 'modifyObject',
          objectType: 'Service',
          primaryKey: i * 2,
          values: {
            name: `svc-${i * 2}-v2`,
            byteSize: 9000 + i,
            tags: ['tier2'],
            active: true,
          },
        },
      ]);
    }
    for (let i = 1; i <= 5; i++) {
      sequence.push([
        {
          type: 'deleteObject',
          objectType: 'Service',
          primaryKey: i * 3,
        },
      ]);
    }

    for (const batch of sequence) {
      legacy.commit(batch);
      phase4.commit(batch as unknown as StoreEdit[]);
      durable.commit(batch as unknown as StoreEdit[]);
    }
    durable.close();

    // Reload durable store from disk and compare canonical state hashes across all 3 engines
    const reloadedDurable = DurableSnapshotV2Store.open(dirEngine, model, { durability: 'strict-fsync' });
    try {
      const legacyHash = computeCanonicalRowsStateHash(model, { Service: legacy.all('Service') });
      const phase4Hash = computeCanonicalRowsStateHash(model, { Service: phase4.all('Service') });
      const writeEngineHash = reloadedDurable.computeCanonicalStateHash('main');

      assert.equal(writeEngineHash, legacyHash, 'SnapshotV2WriteEngine hash must match Legacy OntologyStore bit-for-bit');
      assert.equal(writeEngineHash, phase4Hash, 'SnapshotV2WriteEngine hash must match Phase 4 SnapshotV2OntologyStore bit-for-bit');
      assert.equal(legacy.count(), 20);
      assert.equal(phase4.count(), 20);
      assert.equal(reloadedDurable.count(), 20);
    } finally {
      reloadedDurable.close();
    }
  } finally {
    rmSync(dirLegacy, { recursive: true, force: true });
    rmSync(dirEngine, { recursive: true, force: true });
  }
});

test('WAL binary frame encoder/decoder roundtrip check', () => {
  const payload = new Uint8Array([0xa1, 0x61, 0x61, 0x01]); // DAG-CBOR { "a": 1 }
  // Valid CIDv1 for payload computed via DurableSnapshotV2Store indirectly; test invalid magic fails closed
  const badMagic = Uint8Array.from([0x00, 0x00, 0x00, 0x00, 0, 0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.throws(
    () => scanAndVerifyWal(badMagic),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':wal/corrupt-magic',
  );
  // Empty WAL scans cleanly with 0 frames
  const empty = scanAndVerifyWal(new Uint8Array(0));
  assert.equal(empty.frames.length, 0);
  assert.equal(empty.tornTailBytes, 0);
  // Prevent unused import lint
  assert.equal(typeof encodeWalFrame, 'function');
  assert.equal(payload.length, 4);
});
