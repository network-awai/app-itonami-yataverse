// AWAI-4499: Palantir OSDK-first auto-pack, tiered compaction and partitioned inverted index
// control plane (ontology, kotoba/oac/v1 parity, controller, Worker routes, workerd bundle).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import {
  InMemoryIpldBlockStore,
  createB2HeadCas,
  type AyatoriHeadCasPort,
  type B2S3ObjectStore,
} from '../../src/ayatori-foundry/index.mts';
import {
  B2EdgeCompactionCoordinator,
  INVERTED_INDEX_SCHEMA,
  createMemoryB2ImmutablePackStore,
  decodeCanonicalDagCbor,
  encodeRawBlock,
  encodeUtf8,
  openSnapshotV2,
  packInvertedIndexCarV2,
  projectOacToSnapshotV2,
  zstdDecompress,
} from '../../src/snapshot-v2/index.mts';
import {
  ASSHUKU_DEFAULT_INDEX_PARTITION_BYTES,
  evaluateCompactionPlan,
  executeOsdkCompaction,
  planInvertedIndexPartitions,
  singleFrameZstdCompressor,
  validateAsshukuHoshin,
} from '../../src/snapshot-v2/osdk-compaction-controller.mts';
import { SnapshotV2WriteEngine } from '../../src/snapshot-v2/write-engine.mts';
import { createNodeZstdCodec } from '../../src/snapshot-v2/zstd-node-codec.mts';
import { YATAVERSE_ACTION_CONFIRMATION_POLICIES } from '../../ontology/yataverse-plane/confirmation-policy.mts';
import { handle, openWorkerB2Store } from '../../worker/src/index.mts';
import { createSnapshotV2CompactionCoordinator } from '../../worker/src/snapshot-v2.mts';
import { rawCid } from '../../src/cid.mts';
import { CAR_CONTENT_TYPE } from '../../src/car.mts';
import { ENV, NOW, TOKEN, fakeStore } from '../worker-fixtures.mts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const zstd = createNodeZstdCodec();

const OAC_MODULE = `
(ontology yataverse.autopack.demo
  (:version 1)
  (:schema-version "kotoba/oac/v1")
  (:iri-base "https://kotoba-lang.org/ns/autopack#")

  (class :demo/Service
    (:extends [])
    (:implements [])
    (:identity-kind :kotoba/I64)
    (:required [:demo/name :demo/byte-size])
    (:optional [:demo/active])
    (:meaning "Auto-packed service entity"))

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

  (property :demo/active
    (:domain :demo/Service)
    (:range :kotoba/Bool)
    (:cardinality :one)
    (:meaning "Active flag"))
)
`;

function policy(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    hoshinId: 'hoshin-main',
    hyodai: 'Main branch auto-pack',
    taishoDomain: 'yataverse.autopack.demo',
    kiseiId: 'kisei-1',
    storageBackend: 'backblaze-b2',
    maxDeltaChainK: 3,
    maxPackBytes: 16 * 1024 * 1024,
    groupCommitMaxBatch: 16,
    compressionMode: 'zstd-per-page',
    singleZstdFrameRequired: true,
    l0EdgeCacheBytes: 65_536,
    indexPartitionMaxBytes: ASSHUKU_DEFAULT_INDEX_PARTITION_BYTES,
    autoTriggerEnabled: true,
    kokaStatus: 'active',
    koushinJikoku: '2026-12-16T00:00:00.000Z',
    r2Used: false,
    fullTextBytesHeld: 0,
    piiExcluded: true,
    ...overrides,
  };
}

/** Mock S3-compatible Backblaze B2 store enforcing If-None-Match / If-Match ETag CAS. */
function createMockB2S3Store(): B2S3ObjectStore {
  const objects = new Map<string, { body: Uint8Array; etag: string }>();
  let seq = 0;
  return {
    async getObject(key) {
      const e = objects.get(key);
      return e ? { status: 200, bytes: e.body.slice(), etag: e.etag } : { status: 404, bytes: new Uint8Array(0), etag: null };
    },
    async headObject(key) {
      const e = objects.get(key);
      return e ? { status: 200, etag: e.etag } : { status: 404, etag: null };
    },
    async putObject(key, body, opts = {}) {
      const existing = objects.get(key);
      if (opts.ifNoneMatch === '*' && existing) return { status: 412, etag: null };
      if (opts.ifMatch !== undefined && (!existing || existing.etag !== opts.ifMatch)) return { status: 412, etag: null };
      const etag = `"b2-etag-${++seq}"`;
      objects.set(key, { body: body.slice(), etag });
      return { status: 200, etag };
    },
  };
}

async function publishDeltas(
  coordinator: B2EdgeCompactionCoordinator,
  model: ReturnType<typeof projectOacToSnapshotV2>['ontologyModel'],
  count: number,
): Promise<{ headCommitCid: string; deltaBytes: number }> {
  const writer = new SnapshotV2WriteEngine(model, { maxDeltaChainLength: 64, autoCompact: false });
  let expected: string | null = null;
  let deltaBytes = 0;
  for (let i = 1; i <= count; i++) {
    const commit = writer.commit([
      { type: 'addObject', objectType: 'Service', row: { eid: i, name: `svc-${i}`, byteSize: i * 1024, active: i % 2 === 0 } },
    ]);
    const delta = writer.getBranchDeltaChain('main').at(-1)!;
    deltaBytes += delta.packBytes.length;
    await coordinator.publishDeltaPack({
      ontologyId: model.id,
      branch: 'main',
      deltaPackBytes: delta.packBytes,
      expectedHeadCommitCid: expected,
      autoCompact: false,
    });
    expected = commit.commitCid!;
  }
  return { headCommitCid: expected!, deltaBytes };
}

// ── 1. Palantir OSDK compilation, generated SDK and kotoba/oac/v1 parity ─────

test('OSDK: yataverse-plane compiles with zero drift and the SDK carries the three new object types', () => {
  const out = execFileSync(
    process.execPath,
    ['--import', './scripts/osdk/deps-fallback.mts', 'scripts/osdk/compile-ontologies.mts', '--check', 'yataverse-plane'],
    { cwd: ROOT, encoding: 'utf8' },
  );
  assert.match(out, /yataverse-plane: up to date/);

  const model = JSON.parse(readFileSync(path.join(ROOT, 'ontology/yataverse-plane/yataverse-model.json'), 'utf8'));
  assert.equal(model.source.matchesFolderIr, true);
  for (const t of ['AsshukuHoshin', 'AsshukuJikko', 'TenchiSakuinBunkatsu']) {
    assert.ok(model.objectTypes[t], `${t} in compiled model`);
    const sdkFile = path.join(ROOT, `osdk/generated/yataverse-plane/ontology/objects/${t}.ts`);
    assert.ok(existsSync(sdkFile), `${t} generated SDK object`);
    assert.match(readFileSync(sdkFile, 'utf8'), new RegExp(`apiName: '${t}'`));
  }
  assert.equal(model.objectTypes.AsshukuHoshin.primaryKey, 'hoshinId');
  assert.equal(model.objectTypes.AsshukuJikko.primaryKey, 'jikkoId');
  assert.equal(model.objectTypes.TenchiSakuinBunkatsu.primaryKey, 'bunkatsuId');
  // KirokuDanmen keeps its 10 existing properties.
  assert.equal(Object.keys(model.objectTypes.KirokuDanmen.properties).length, 10);

  const linkIds = new Set(model.links.map((l: { linkTypeId: string }) => l.linkTypeId));
  for (const id of ['hoshin-jikko', 'danmen-asshuku', 'hoshin-sakuin', 'hoshin-kisei']) assert.ok(linkIds.has(id), id);
  for (const a of ['toroku-asshuku-hoshin', 'koushin-asshuku-hoshin', 'jikko-asshuku-pack', 'toroku-tenchi-sakuin-bunkatsu']) {
    assert.ok(model.actionTypes[a], a);
    const sdkAction = path.join(
      ROOT,
      `osdk/generated/yataverse-plane/ontology/actions/${a.replace(/-([a-z])/g, (_: string, c: string) => c.toUpperCase())}.ts`,
    );
    assert.ok(existsSync(sdkAction), `${a} generated SDK action`);
  }
  assert.deepEqual(model.actionTypes['jikko-asshuku-pack'].parameters.casStatus.allowedValues, ['validated', 'committed', 'cas-conflict', 'rejected']);
  assert.deepEqual(model.actionTypes['jikko-asshuku-pack'].parameters.jikkoMode.allowedValues, ['validate-only', 'validate-and-execute']);

  assert.equal(YATAVERSE_ACTION_CONFIRMATION_POLICIES['toroku-asshuku-hoshin'].tier, '1-click');
  assert.equal(YATAVERSE_ACTION_CONFIRMATION_POLICIES['jikko-asshuku-pack'].tier, '1-click');
  assert.equal(YATAVERSE_ACTION_CONFIRMATION_POLICIES['toroku-tenchi-sakuin-bunkatsu'].tier, '1-click');
  assert.equal(YATAVERSE_ACTION_CONFIRMATION_POLICIES['koushin-asshuku-hoshin'].tier, 'modal');
  for (const a of ['toroku-asshuku-hoshin', 'koushin-asshuku-hoshin', 'jikko-asshuku-pack', 'toroku-tenchi-sakuin-bunkatsu']) {
    assert.equal(YATAVERSE_ACTION_CONFIRMATION_POLICIES[a].requiresOwner, false);
  }
});

test('kotoba/oac/v1: pack-compaction.kotoba matches the compiled OSDK model 1:1', () => {
  const model = JSON.parse(readFileSync(path.join(ROOT, 'ontology/yataverse-plane/yataverse-model.json'), 'utf8'));
  const source = readFileSync(path.join(ROOT, 'ontology/yataverse-plane/pack-compaction.kotoba'), 'utf8');
  const projected = projectOacToSnapshotV2(source);
  assert.equal(projected.module.schemaVersion, 'kotoba/oac/v1');
  const oac = projected.ontologyModel;

  const declared = Object.keys(oac.objectTypes).sort();
  assert.deepEqual(declared, ['AsshukuHoshin', 'AsshukuJikko', 'HozenKisei', 'KirokuDanmen', 'TenchiSakuinBunkatsu']);
  for (const t of declared) {
    const a = oac.objectTypes[t];
    const b = model.objectTypes[t];
    assert.equal(a.primaryKey, b.primaryKey, `${t} primary key`);
    assert.equal(a.titleProperty, b.titleProperty, `${t} title property`);
    assert.deepEqual(Object.keys(a.properties).sort(), Object.keys(b.properties).sort(), `${t} property set`);
    for (const p of Object.keys(b.properties)) {
      assert.deepEqual(a.properties[p].dataType, b.properties[p].dataType, `${t}.${p} data type`);
    }
  }

  const linkKey = (l: { linkTypeId: string; sourceType: string; targetType: string; cardinality: string; apiName: string; foreignKeyProperty?: string }) =>
    `${l.linkTypeId}|${l.sourceType}|${l.targetType}|${l.cardinality}|${l.apiName}|${l.foreignKeyProperty}`;
  const oacLinks = oac.links.map(linkKey).sort();
  const modelLinks = model.links
    .filter((l: { linkTypeId: string }) => ['hoshin-jikko', 'danmen-asshuku', 'hoshin-sakuin', 'hoshin-kisei'].includes(l.linkTypeId))
    .map(linkKey)
    .sort();
  assert.equal(oacLinks.length, 8);
  assert.deepEqual(oacLinks, modelLinks);

  const oacActions = projected.module.actions;
  assert.deepEqual(
    oacActions.map((a) => a.apiName).sort(),
    ['jikko-asshuku-pack', 'koushin-asshuku-hoshin', 'toroku-asshuku-hoshin', 'toroku-tenchi-sakuin-bunkatsu'],
  );
  const TYPE: Record<string, string> = { string: ':kotoba/String', integer: ':kotoba/I32', boolean: ':kotoba/Bool', timestamp: ':kotoba/Iso8601Timestamp' };
  for (const a of oacActions) {
    const m = model.actionTypes[a.apiName!];
    assert.deepEqual(a.params.map((p) => p.name.slice(1)), m.parameterOrdering, `${a.apiName} parameters`);
    for (const p of a.params) {
      const dt = m.parameters[p.name.slice(1)].dataType;
      assert.equal(p.type, dt.type === 'object' ? `:yataverse-plane/${dt.objectApiName}` : TYPE[dt.type], `${a.apiName}.${p.name}`);
    }
    assert.ok(a.modes.includes(':validate-only') && a.modes.includes(':validate-and-execute'));
  }
});

// ── 2. validateAsshukuHoshin fail-closed ─────────────────────────────────────

test('validateAsshukuHoshin rejects every storage and limit violation fail-closed', () => {
  const ok = validateAsshukuHoshin(policy());
  assert.equal(ok.valid, true, ok.errors.join(','));
  assert.equal(ok.policy!.storageBackend, 'backblaze-b2');

  const cases: Array<[Record<string, unknown>, string]> = [
    [{ r2Used: true }, 'r2-used-forbidden'],
    [{ maxDeltaChainK: 17 }, 'max-delta-chain-k-out-of-range'],
    [{ maxDeltaChainK: 0 }, 'max-delta-chain-k-out-of-range'],
    [{ maxPackBytes: 16 * 1024 * 1024 + 1 }, 'max-pack-bytes-out-of-range'],
    [{ maxPackBytes: 1024 }, 'max-pack-bytes-out-of-range'],
    [{ storageBackend: 'cloudflare-r2' }, 'storage-backend-must-be-backblaze-b2'],
    [{ singleZstdFrameRequired: false }, 'single-zstd-frame-required'],
    [{ piiExcluded: false }, 'pii-excluded-required'],
    [{ piiExcluded: undefined }, 'pii-excluded-required'],
    [{ fullTextBytesHeld: 12 }, 'full-text-bytes-held-must-be-zero'],
    [{ indexPartitionMaxBytes: 15_204_353 }, 'index-partition-max-bytes-out-of-range'],
    [{ indexPartitionMaxBytes: 1024 }, 'index-partition-max-bytes-out-of-range'],
    [{ autoTriggerEnabled: 'yes' }, 'auto-trigger-enabled-invalid'],
    [{ groupCommitMaxBatch: 32 }, 'group-commit-max-batch-invalid'],
    [{ compressionMode: 'gzip' }, 'compression-mode-invalid'],
    [{ l0EdgeCacheBytes: 4096 }, 'l0-edge-cache-bytes-must-be-65536'],
    [{ kokaStatus: 'running' }, 'koka-status-invalid'],
    [{ koushinJikoku: 'yesterday' }, 'koushin-jikoku-invalid'],
  ];
  for (const [patch, code] of cases) {
    const v = validateAsshukuHoshin(policy(patch));
    assert.equal(v.valid, false, JSON.stringify(patch));
    assert.equal(v.policy, null);
    assert.ok(v.errors.includes(code), `${JSON.stringify(patch)} -> ${v.errors.join(',')}`);
  }
  assert.deepEqual(validateAsshukuHoshin(null).errors, ['policy-not-object']);
  assert.deepEqual(validateAsshukuHoshin([]).errors, ['policy-not-object']);
});

// ── 3. VALIDATE_ONLY -> VALIDATE_AND_EXECUTE over CARv2 Zstd packs ───────────

test('evaluateCompactionPlan (VALIDATE_ONLY) then executeOsdkCompaction (VALIDATE_AND_EXECUTE) with HeadCAS conflicts', async () => {
  const projected = projectOacToSnapshotV2(OAC_MODULE);
  const model = projected.ontologyModel;
  const b2 = createMockB2S3Store();
  const realHeadCas = createB2HeadCas(b2, { keyPrefix: 'snapshot-v2-heads/' });
  let failNextSwap = false;
  const headCas: AyatoriHeadCasPort = {
    ...realHeadCas,
    get: (k) => realHeadCas.get(k),
    compareAndSet: async (...args) => {
      if (failNextSwap) {
        failNextSwap = false;
        return { ok: false, current: await realHeadCas.get(args[0]) } as Awaited<ReturnType<AyatoriHeadCasPort['compareAndSet']>>;
      }
      return realHeadCas.compareAndSet(...args);
    },
  };
  const packStore = createMemoryB2ImmutablePackStore();
  const coordinator = new B2EdgeCompactionCoordinator({ packStore, headCas, blockStore: new InMemoryIpldBlockStore(), model });

  const { headCommitCid, deltaBytes } = await publishDeltas(coordinator, model, 3);
  const head = (await coordinator.readBranchHead(model.id, 'main'))!;
  assert.equal(head.descriptor.deltaPackCids.length, 3);
  const putsBefore = packStore.putCount();

  // VALIDATE_ONLY: below threshold, at threshold, byte threshold, inactive, invalid.
  const branchHead = { branchName: 'main', headCid: headCommitCid, basePackCid: null, deltaCount: 3, deltaBytes, danmenId: 'danmen-1' };
  const below = evaluateCompactionPlan(policy({ maxDeltaChainK: 4 }), branchHead);
  assert.equal(below.shouldCompact, false);
  assert.equal(below.reason, 'below-threshold');
  const plan = evaluateCompactionPlan(policy(), branchHead, { now: () => Date.parse('2026-12-16T01:00:00Z') });
  assert.equal(plan.shouldCompact, true);
  assert.equal(plan.reason, 'delta-chain-at-limit');
  assert.equal(plan.confirmation.tier, '1-click');
  assert.equal(plan.proposedJikko.jikkoMode, 'validate-only');
  assert.equal(plan.proposedJikko.casStatus, 'validated');
  assert.equal(plan.proposedJikko.mergedDeltaCount, 3);
  assert.equal(plan.proposedJikko.danmenId, 'danmen-1');
  assert.equal(plan.proposedJikko.expectedHeadCid, headCommitCid);
  assert.equal(plan.proposedJikko.jikkoJikoku, '2026-12-16T01:00:00.000Z');
  assert.equal(plan.proposedJikko.r2Used, false);
  assert.equal(plan.proposedJikko.b2BackedOnly, true);
  assert.equal(evaluateCompactionPlan(policy({ maxDeltaChainK: 16, maxPackBytes: 65_536 }), { ...branchHead, deltaBytes: 70_000 }).reason, 'delta-bytes-at-limit');
  assert.equal(evaluateCompactionPlan(policy({ kokaStatus: 'paused' }), branchHead).reason, 'policy-not-active');
  assert.equal(evaluateCompactionPlan(policy({ autoTriggerEnabled: false }), branchHead).shouldCompact, false);
  assert.equal(evaluateCompactionPlan(policy({ r2Used: true }), branchHead).proposedJikko.casStatus, 'rejected');
  assert.equal(evaluateCompactionPlan(policy(), { ...branchHead, deltaCount: -1 }).reason, 'invalid-branch-head');
  assert.equal(packStore.putCount(), putsBefore, 'VALIDATE_ONLY performs zero B2 writes');

  // VALIDATE_AND_EXECUTE: stale expectedHeadCid -> :store/head-cas-conflict, no mutation.
  const stale = await executeOsdkCompaction(policy(), coordinator, {
    ontologyId: model.id, branch: 'main', expectedHeadCid: 'bafy-stale-head', compression: zstd,
  });
  assert.equal(stale.reason, ':store/head-cas-conflict');
  assert.equal(stale.jikko.casStatus, 'cas-conflict');
  assert.equal(stale.jikko.resultHeadCid, headCommitCid);
  assert.equal(packStore.putCount(), putsBefore);

  // Missing Zstd compressor under a zstd-per-page policy fails closed.
  const noZstd = await executeOsdkCompaction(policy(), coordinator, { ontologyId: model.id, branch: 'main', expectedHeadCid: headCommitCid });
  assert.equal(noZstd.reason, 'zstd-compressor-unavailable');
  assert.equal(noZstd.jikko.casStatus, 'rejected');

  // A concurrent writer wins the B2 conditional write during the swap -> cas-conflict, head unchanged.
  failNextSwap = true;
  const raced = await executeOsdkCompaction(policy(), coordinator, {
    ontologyId: model.id, branch: 'main', expectedHeadCid: headCommitCid, compression: zstd,
  });
  assert.equal(raced.reason, ':store/head-cas-conflict');
  assert.equal(raced.jikko.casStatus, 'cas-conflict');
  assert.equal((await coordinator.readBranchHead(model.id, 'main'))!.descriptor.deltaPackCids.length, 3);

  // Committed compaction into one Per-Page Zstd base pack.
  const done = await executeOsdkCompaction(policy(), coordinator, {
    ontologyId: model.id, branch: 'main', expectedHeadCid: headCommitCid, compression: zstd, danmenId: 'danmen-1', jikkoId: 'jikko-1',
    now: () => Date.parse('2026-12-16T02:00:00Z'),
  });
  assert.equal(done.reason, 'compacted');
  const j = done.jikko;
  assert.equal(j.casStatus, 'committed');
  assert.equal(j.jikkoMode, 'validate-and-execute');
  assert.equal(j.jikkoId, 'jikko-1');
  assert.equal(j.hoshinId, 'hoshin-main');
  assert.equal(j.mergedDeltaCount, 3);
  assert.equal(j.resultHeadCid, headCommitCid);
  assert.ok(j.resultBasePackCid);
  assert.ok(j.inputBytes > 0 && j.outputBytes > 0);
  assert.equal(j.compressionRatioBps, Math.round((j.outputBytes * 10_000) / j.inputBytes));
  assert.equal(j.b2BackedOnly, true);
  assert.equal(j.r2Used, false);
  assert.equal(j.fullTextBytesHeld, 0);
  assert.equal(j.piiExcluded, true);
  assert.equal(j.jikkoJikoku, '2026-12-16T02:00:00.000Z');
  assert.ok(done.compaction!.receipt!.compressedBlocks > 0, 'Per-Page Zstd pages written');

  const after = (await coordinator.readBranchHead(model.id, 'main'))!;
  assert.equal(after.descriptor.deltaPackCids.length, 0);
  assert.equal(after.descriptor.basePackCid, j.resultBasePackCid);
  const reader = openSnapshotV2(await packStore.getPackBytes(j.resultBasePackCid), { compression: zstd });
  assert.equal([...reader.scanEntities()].length, 3);

  // Re-running is idempotent.
  const again = await executeOsdkCompaction(policy(), coordinator, {
    ontologyId: model.id, branch: 'main', expectedHeadCid: headCommitCid, compression: zstd,
  });
  assert.equal(again.reason, 'already-compacted');
  assert.equal(again.jikko.casStatus, 'validated');

  // Second tier: base pack + new deltas compact again (replays the base via SnapshotV2Reader.scanEntities).
  const writer2 = new SnapshotV2WriteEngine(model, { maxDeltaChainLength: 64, autoCompact: false });
  let prev = headCommitCid;
  for (let i = 4; i <= 5; i++) {
    const commit = writer2.commit([
      { type: 'addObject', objectType: 'Service', row: { eid: i, name: `svc-${i}`, byteSize: i * 1024, active: true } },
    ]);
    await coordinator.publishDeltaPack({
      ontologyId: model.id,
      branch: 'main',
      deltaPackBytes: writer2.getBranchDeltaChain('main').at(-1)!.packBytes,
      expectedHeadCommitCid: prev,
      autoCompact: false,
    });
    prev = commit.commitCid!;
  }
  const second = await executeOsdkCompaction(policy(), coordinator, {
    ontologyId: model.id, branch: 'main', expectedHeadCid: prev, compression: zstd,
  });
  assert.equal(second.reason, 'compacted');
  assert.equal(second.jikko.mergedDeltaCount, 2);
  const secondReader = openSnapshotV2(await packStore.getPackBytes(second.jikko.resultBasePackCid), { compression: zstd });
  const names = secondReader.scanEntities().map((e) => e.name).sort();
  assert.deepEqual(names, ['svc-1', 'svc-2', 'svc-3', 'svc-4', 'svc-5']);
});

test('singleFrameZstdCompressor accepts one frame and rejects multi-frame output', () => {
  const raw = encodeUtf8('page '.repeat(4000));
  const single = singleFrameZstdCompressor(zstd.compress);
  assert.deepEqual(zstdDecompress(single(raw)), raw);
  const half = raw.length / 2;
  const twoFrames = (r: Uint8Array) => {
    const a = zstd.compress(r.subarray(0, half));
    const b = zstd.compress(r.subarray(half));
    const out = new Uint8Array(a.length + b.length);
    out.set(a);
    out.set(b, a.length);
    return out;
  };
  assert.throws(() => singleFrameZstdCompressor(twoFrames)(raw), /:zstd\/trailing-bytes|single-frame/);
  assert.throws(() => singleFrameZstdCompressor((r) => r)(raw), /single-frame-required/);
});

test('planInvertedIndexPartitions keeps every partition <= indexPartitionMaxBytes and fails closed on oversize buckets', () => {
  const p = policy({ indexPartitionMaxBytes: 1_000_000 });
  const buckets = Array.from({ length: 40 }, (_, i) => ({
    keyPrefix: `lei:${i.toString(16).padStart(2, '0')}`,
    estimatedBytes: 90_000 + (i % 7) * 25_000,
    keyCount: 1000 + i,
    entitiesCount: 1000 + i,
    shardsCount: 2,
  }));
  const plan = planInvertedIndexPartitions(p, [...buckets].reverse(), { now: () => Date.parse('2026-12-16T00:00:00Z') });
  const again = planInvertedIndexPartitions(p, buckets, { now: () => Date.parse('2026-12-16T00:00:00Z') });
  assert.deepEqual(plan, again, 'deterministic regardless of input order');
  assert.ok(plan.partitions.length >= 2);
  for (const part of plan.partitions) {
    assert.ok(part.archiveBytes <= 1_000_000);
    assert.equal(part.maxRangeReads, 2);
    assert.equal(part.kenshoStatus, 'stale');
    assert.equal(part.hoshinId, 'hoshin-main');
  }
  assert.equal(plan.totalBytes, buckets.reduce((s, b) => s + b.estimatedBytes, 0));
  assert.equal(plan.bucketsByPartition.flat().length, 40);
  assert.equal(plan.partitions[0].keyPrefixScope.startsWith('lei:00..'), true);
  assert.equal(plan.partitions.reduce((s, x) => s + x.keyCount, 0), buckets.reduce((s, b) => s + b.keyCount, 0));

  assert.throws(
    () => planInvertedIndexPartitions(p, [{ keyPrefix: 'big', estimatedBytes: 1_000_001, keyCount: 1 }]),
    /partition-bucket-too-large/,
  );
  assert.throws(() => planInvertedIndexPartitions(p, []), /partition-input-empty/);
  assert.throws(() => planInvertedIndexPartitions(policy({ r2Used: true }), buckets), /invalid-policy/);
});

// ── 4. Worker routes (0 DO, Backblaze B2 only) ───────────────────────────────

test('Worker: POST /ontology/v2/compaction/evaluate and /compaction/execute (auth + HeadCAS + commit)', async () => {
  const projected = projectOacToSnapshotV2(OAC_MODULE);
  const model = projected.ontologyModel;
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW, zstdCompress: zstd.compress };
  const store = openWorkerB2Store(ENV, deps);
  assert.ok(store);
  const writerCoordinator = createSnapshotV2CompactionCoordinator({ store, env: ENV, model });
  const { headCommitCid, deltaBytes } = await publishDeltas(writerCoordinator, model, 4);
  const keysBefore = [...s.objects.keys()].sort();

  const branchHead = { branchName: 'main', headCid: headCommitCid, basePackCid: null, deltaCount: 4, deltaBytes };
  const evalRes = await handle(
    new Request('https://yataverse.com/ontology/v2/compaction/evaluate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ policy: policy(), branchHead }),
    }),
    ENV,
    deps,
  );
  assert.equal(evalRes.status, 200, await evalRes.clone().text());
  const evalJson = await evalRes.json();
  assert.equal(evalJson.ok, true);
  assert.equal(evalJson.mode, 'VALIDATE_ONLY');
  assert.equal(evalJson.shouldCompact, true);
  assert.equal(evalJson.proposedJikko.jikkoMode, 'validate-only');
  assert.equal(evalJson.b2Mutations, 0);
  assert.equal(evalJson.r2Used, false);
  assert.deepEqual([...s.objects.keys()].sort(), keysBefore, 'evaluate never touches B2');

  const badEval = await handle(
    new Request('https://yataverse.com/ontology/v2/compaction/evaluate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ policy: policy({ r2Used: true }), branchHead }),
    }),
    ENV,
    deps,
  );
  assert.equal(badEval.status, 422);
  assert.deepEqual((await badEval.json()).policyErrors, ['r2-used-forbidden']);

  const execute = (body: Record<string, unknown>, authorization?: string) =>
    handle(
      new Request('https://yataverse.com/ontology/v2/compaction/execute', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) },
        body: JSON.stringify(body),
      }),
      ENV,
      deps,
    );
  const body = { policy: policy(), ontologyId: model.id, branch: 'main', expectedHeadCid: headCommitCid, oacModule: OAC_MODULE, danmenId: 'danmen-1' };

  const unauth = await execute(body);
  assert.equal(unauth.status, 401);
  const wrongToken = await execute(body, 'Bearer nope');
  assert.equal(wrongToken.status, 401);
  assert.deepEqual([...s.objects.keys()].sort(), keysBefore, 'unauthenticated execute never touches B2');

  const invalid = await execute({ ...body, policy: policy({ maxDeltaChainK: 17 }) }, `Bearer ${TOKEN}`);
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error, 'invalid-policy');

  const stale = await execute({ ...body, expectedHeadCid: 'bafy-stale' }, `Bearer ${TOKEN}`);
  assert.equal(stale.status, 409, await stale.clone().text());
  const staleJson = await stale.json();
  assert.equal(staleJson.reason, ':store/head-cas-conflict');
  assert.equal(staleJson.jikko.casStatus, 'cas-conflict');

  const otherSchema = OAC_MODULE.replace('(:meaning "Active flag")', '(:meaning "Active flag v2"))\n  (property :demo/region\n    (:domain :demo/Service)\n    (:range :kotoba/String)\n    (:cardinality :one)\n    (:meaning "Region")');
  const mismatch = await execute({ ...body, oacModule: otherSchema }, `Bearer ${TOKEN}`);
  assert.equal(mismatch.status, 409, await mismatch.clone().text());
  assert.equal((await mismatch.json()).reason, 'schema-mismatch');

  const committed = await execute(body, `Bearer ${TOKEN}`);
  assert.equal(committed.status, 200, await committed.clone().text());
  const cj = await committed.json();
  assert.equal(cj.ok, true);
  assert.equal(cj.mode, 'VALIDATE_AND_EXECUTE');
  assert.equal(cj.reason, 'compacted');
  assert.equal(cj.jikko.casStatus, 'committed');
  assert.equal(cj.jikko.mergedDeltaCount, 4);
  assert.equal(cj.jikko.danmenId, 'danmen-1');
  assert.equal(cj.jikko.r2Used, false);
  assert.equal(cj.jikko.b2BackedOnly, true);
  assert.equal(cj.headCasBackend, 'b2-conditional-cas');
  assert.ok(s.objects.has(`ipld/snapshot-v2-packs/${cj.jikko.resultBasePackCid}`), 'compacted base pack on B2');
  const head = (await writerCoordinator.readBranchHead(model.id, 'main'))!;
  assert.equal(head.descriptor.deltaPackCids.length, 0);
  assert.equal(head.descriptor.basePackCid, cj.jikko.resultBasePackCid);

  // Every B2 request stayed inside the gateway key's prefix (asserted by fakeStore) and on B2 only.
  assert.ok(s.log.every((r) => r.host === 's3.us-west-004.backblazeb2.com'));

  const noZstd = await handle(
    new Request('https://yataverse.com/ontology/v2/compaction/execute', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(body),
    }),
    ENV,
    { fetchImpl: s.fetchImpl, now: NOW },
  );
  assert.equal(noZstd.status, 503);
  assert.equal((await noZstd.json()).reason, 'zstd-compressor-unavailable');
});

test('Worker: POST /ontology/v2/index-lookup fans out over >= 2 Zstd inverted index partitions (<= 2 Range reads each)', async () => {
  const packCids = [encodeRawBlock(encodeUtf8('fanout-shard-0')).cid, encodeRawBlock(encodeUtf8('fanout-shard-1')).cid];
  const partitionEntries = (part: number) => {
    const entries = new Map<string, Array<{ packCid: string; eid: bigint; class: string; domain: string; kind: string }>>();
    for (let i = 0; i < 6000; i++) {
      const h1 = (Math.imul(i + 1 + part * 7919, 0x9e3779b1) ^ 0x85ebca6b) >>> 0;
      const h2 = (Math.imul(i + 7, 0xc2b2ae35) ^ 0x27d4eb2f) >>> 0;
      entries.set(`lei:p${part}${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`, [
        { packCid: packCids[part], eid: BigInt(i + 1), class: ':sekai-hojin/SekaiHojinKihon', domain: 'gleif:US', kind: 'lei' },
      ]);
    }
    // A key present in both partitions with one identical and one distinct posting.
    entries.set('jcn:1000012160153', [
      { packCid: packCids[0], eid: 3n, class: ':hojin/HojinTookiJittai', domain: 'JP', kind: 'jcn' },
      ...(part === 1 ? [{ packCid: packCids[1], eid: 9n, class: ':hojin/HojinTookiJittai', domain: 'JP', kind: 'jcn' }] : []),
    ]);
    entries.set(`lei:only-p${part}`, [{ packCid: packCids[part], eid: 100n + BigInt(part), class: ':x/Y', domain: 'US', kind: 'lei' }]);
    return entries;
  };
  const packed = [0, 1].map((part) => packInvertedIndexCarV2(partitionEntries(part), { bucketCount: 64, compression: zstd }));
  for (const p of packed) {
    assert.equal(p.root.compression, 'zstd');
    assert.ok(p.compressedBuckets > 0);
  }
  const indexPackCids = packed.map((p) => rawCid(p.carv2.archiveBytes));

  // Planned partitions stay under the policy limit.
  const plan = planInvertedIndexPartitions(
    policy(),
    packed.map((p, i) => ({ keyPrefix: `lei:p${i}`, estimatedBytes: p.carv2.archiveBytes.length, keyCount: Number(p.root.keyCount) })),
  );
  assert.ok(plan.partitions.every((x) => x.archiveBytes <= ASSHUKU_DEFAULT_INDEX_PARTITION_BYTES));

  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW, edgeCache: null };
  for (const [i, p] of packed.entries()) {
    const put = await handle(
      new Request(`https://yataverse.com/ontology/v2/packs/${indexPackCids[i]}`, {
        method: 'PUT',
        body: p.carv2.archiveBytes,
        headers: { authorization: `Bearer ${TOKEN}`, 'content-type': CAR_CONTENT_TYPE },
      }),
      ENV,
      deps,
    );
    assert.equal(put.status, 201, await put.clone().text());
  }

  const lookup = (body: Record<string, unknown>) =>
    handle(
      new Request('https://yataverse.com/ontology/v2/index-lookup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
      ENV,
      deps,
    );

  // Cold single-key fan-out: <= 2 B2 Range reads per partition (header+index, then one bucket).
  const cold = await lookup({ indexPackCids, keys: ['JCN:1000012160153'] });
  assert.equal(cold.status, 200, await cold.clone().text());
  const coldJson = await cold.json();
  assert.equal(coldJson.ok, true);
  assert.equal(coldJson.schema, INVERTED_INDEX_SCHEMA);
  assert.equal(coldJson.partitionsQueried, 2);
  assert.deepEqual(coldJson.partitions.map((p: { indexPackCid: string }) => p.indexPackCid), indexPackCids);
  for (const part of coldJson.partitions) {
    assert.ok(part.rangeRequests <= 2, `expected <= 2 Range reads per partition, got ${part.rangeRequests}`);
  }
  assert.equal(coldJson.telemetry.rangeRequests, coldJson.partitions.reduce((n: number, p: { rangeRequests: number }) => n + p.rangeRequests, 0));
  assert.equal(coldJson.r2Used, false);
  assert.equal(coldJson.b2BackedOnly, true);
  assert.deepEqual(
    coldJson.matchesByKey['jcn:1000012160153'].map((m: { eid: number }) => m.eid).sort(),
    [3, 9],
    'duplicate posting across partitions merged once',
  );

  const res = await lookup({ indexPackCids, keys: ['JCN:1000012160153', 'lei:only-p0', 'lei:only-p1', 'lei:absent'] });
  assert.equal(res.status, 200, await res.clone().text());
  const json = await res.json();
  assert.equal(json.partitionsQueried, 2);
  assert.equal(json.matchesByKey['lei:only-p0'][0].eid, 100);
  assert.equal(json.matchesByKey['lei:only-p1'][0].eid, 101);
  assert.equal(json.matchesByKey['lei:absent'], undefined);
  assert.equal(json.totalMatches, 4);
  assert.equal(json.truncated, false);

  const limited = await (await lookup({ indexPackCids, keys: ['jcn:1000012160153', 'lei:only-p0', 'lei:only-p1'], limit: 2 })).json();
  assert.equal(limited.totalMatches, 2);
  assert.equal(limited.truncated, true);

  assert.equal((await lookup({ indexPackCids: [], keys: ['a'] })).status, 400);
  assert.equal((await lookup({ indexPackCids: Array(9).fill(indexPackCids[0]), keys: ['a'] })).status, 400);
  assert.equal((await lookup({ indexPackCids: [indexPackCids[0], indexPackCids[0]], keys: ['a'] })).status, 400);
  assert.equal((await lookup({ indexPackCids: ['notacid'], keys: ['a'] })).status, 400);
  assert.equal((await lookup({ indexPackCids, prefix: 'lei:' })).status, 400);

  // Read-deny is enforced across every partition before any B2 read.
  const denyEnv = { ...ENV, READ_DENY_CIDS: indexPackCids[1] };
  const denied = await handle(
    new Request('https://yataverse.com/ontology/v2/index-lookup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ indexPackCids, keys: ['a'] }),
    }),
    denyEnv,
    deps,
  );
  assert.ok(denied.status === 451 || denied.status === 503, `deny status ${denied.status}`);

  // Backward compatibility: the single-pack route is unchanged.
  const single = await handle(
    new Request(`https://yataverse.com/ontology/v2/index-lookup/${indexPackCids[1]}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ keys: ['lei:only-p1'] }),
    }),
    ENV,
    deps,
  );
  assert.equal(single.status, 200, await single.clone().text());
  const singleJson = await single.json();
  assert.equal(singleJson.indexPackCid, indexPackCids[1]);
  assert.equal(singleJson.matchesByKey['lei:only-p1'][0].eid, 101);
  assert.ok(singleJson.telemetry.rangeRequests <= 2);

  // CORS preflight is allowed for the read-only fan-out and evaluate routes, not for execute.
  for (const p of ['/ontology/v2/index-lookup', '/ontology/v2/compaction/evaluate']) {
    const pre = await handle(
      new Request(`https://yataverse.com${p}`, {
        method: 'OPTIONS',
        headers: { origin: 'https://yataverse.com', 'access-control-request-method': 'POST' },
      }),
      ENV,
      deps,
    );
    assert.ok(pre.status === 204 || pre.status === 200, `${p} preflight ${pre.status}`);
  }
});

// ── 5. workerd bundle: 0 node:* imports, 0 DO, 0 R2 ──────────────────────────

test('workerd: osdk-compaction-controller bundles with --platform=neutral and ZERO node:* imports; Worker adds none', async () => {
  const result = await esbuild.build({
    entryPoints: [path.join(ROOT, 'src/snapshot-v2/osdk-compaction-controller.mts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    conditions: ['workerd', 'worker', 'browser', 'import'],
    mainFields: ['module', 'main'],
  });
  assert.equal(result.errors.length, 0);
  const text = result.outputFiles.map((f) => f.text).join('\n');
  assert.ok(text.includes('evaluateCompactionPlan'));
  assert.equal(/\bfrom\s+['"]node:/.test(text), false, 'controller bundle must have zero node:* imports');
  assert.equal(/\brequire\(['"]node:/.test(text), false);
  assert.equal(/\bcloudflare:workers\b/.test(text), false, 'zero DO runtime imports');

  // Worker snapshot/v2 entry: the only node:* import is the pre-existing nodejs_compat `node:crypto`.
  const worker = await esbuild.build({
    entryPoints: [path.join(ROOT, 'worker/src/snapshot-v2.mts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    conditions: ['workerd', 'worker', 'browser', 'import'],
    mainFields: ['module', 'main'],
    external: ['node:*'],
    metafile: true,
  });
  const nodeImports = new Set<string>();
  for (const input of Object.values(worker.metafile!.inputs)) {
    for (const imp of input.imports) if (imp.path.startsWith('node:')) nodeImports.add(imp.path);
  }
  // Pre-existing nodejs_compat imports only (src/cid, src/ontology, src/osdk/store, ...); none from
  // the AWAI-4499 compaction path.
  const COMPACTION_PATH = /osdk-compaction-controller|b2-edge-compactor|pack-compactor|ayatori-foundry\/ipld-commits|commit-dag|oac-projection|zstd-pure|page-compression|inverted-index/;
  for (const [file, input] of Object.entries(worker.metafile!.inputs)) {
    if (!COMPACTION_PATH.test(file)) continue;
    assert.deepEqual(input.imports.filter((i) => i.path.startsWith('node:')), [], `${file} must not import node:*`);
  }
  for (const m of nodeImports) assert.ok(['node:crypto', 'node:zlib', 'node:fs', 'node:path'].includes(m), `unexpected ${m}`);
  const controllerInputs = Object.keys(worker.metafile!.inputs).filter((k) => k.includes('osdk-compaction-controller'));
  assert.equal(controllerInputs.length, 1, 'controller is part of the Worker bundle');

  // wrangler.jsonc: no compaction Durable Object or migration.
  const wrangler = readFileSync(path.join(ROOT, 'worker/wrangler.jsonc'), 'utf8');
  assert.equal(/asshuku|compaction/i.test(wrangler), false);
  assert.ok(decodeCanonicalDagCbor);
});
