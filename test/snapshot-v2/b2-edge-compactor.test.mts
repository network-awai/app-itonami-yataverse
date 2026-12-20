import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import {
  InMemoryIpldBlockStore,
  createB2HeadCas,
  type B2S3GetObjectResult,
  type B2S3HeadObjectResult,
  type B2S3ObjectStore,
  type B2S3PutObjectOptions,
  type B2S3PutObjectResult,
} from '../../src/ayatori-foundry/index.mts';
import {
  B2EdgeCompactionCoordinator,
  B2_BRANCH_HEAD_SCHEMA,
  DEFAULT_EDGE_CACHE_SEGMENT_BYTES,
  DEFAULT_WAN_MAX_DELTA_CHAIN,
  MAX_ALLOWED_WAN_DELTA_CHAIN,
  MemorySegmentTier,
  SnapshotV2Error,
  createMemoryB2ImmutablePackStore,
  projectOacToSnapshotV2,
  selectOptimalBackend,
} from '../../src/snapshot-v2/index.mts';
import { SnapshotV2WriteEngine } from '../../src/snapshot-v2/write-engine.mts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

const OAC_EDGE_MODULE = `
(ontology yataverse.b2.edge.demo
  (:version 1)
  (:schema-version "kotoba/oac/v1")
  (:iri-base "https://kotoba-lang.org/ns/b2-edge#")

  (class :demo/Service
    (:extends [])
    (:implements [])
    (:identity-kind :kotoba/I64)
    (:required [:demo/name :demo/byte-size])
    (:optional [:demo/active])
    (:meaning "Edge-published service entity"))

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

/** Mock S3-compatible Backblaze B2 object store enforcing If-None-Match / If-Match ETag CAS. */
function createMockB2S3Store(options: { readonly return501?: boolean } = {}): B2S3ObjectStore & {
  readonly objects: Map<string, { body: Uint8Array; etag: string }>;
  readonly putCalls: Array<{ key: string; ifNoneMatch?: string; ifMatch?: string }>;
} {
  const objects = new Map<string, { body: Uint8Array; etag: string }>();
  const putCalls: Array<{ key: string; ifNoneMatch?: string; ifMatch?: string }> = [];
  let seq = 0;

  return {
    objects,
    putCalls,
    async getObject(key: string): Promise<B2S3GetObjectResult> {
      const entry = objects.get(key);
      if (!entry) return { status: 404, bytes: new Uint8Array(0), etag: null };
      return { status: 200, bytes: entry.body.slice(), etag: entry.etag };
    },
    async headObject(key: string): Promise<B2S3HeadObjectResult> {
      const entry = objects.get(key);
      if (!entry) return { status: 404, etag: null };
      return { status: 200, etag: entry.etag };
    },
    async putObject(
      key: string,
      body: Uint8Array,
      putOpts: B2S3PutObjectOptions = {},
    ): Promise<B2S3PutObjectResult> {
      putCalls.push({ key, ifNoneMatch: putOpts.ifNoneMatch, ifMatch: putOpts.ifMatch });
      if (options.return501) {
        return { status: 501, etag: null };
      }
      const existing = objects.get(key);
      if (putOpts.ifNoneMatch === '*' && existing) {
        return { status: 412, etag: null };
      }
      if (putOpts.ifMatch !== undefined) {
        if (!existing || existing.etag !== putOpts.ifMatch) {
          return { status: 412, etag: null };
        }
      }
      seq += 1;
      const etag = `"b2-etag-${seq}"`;
      objects.set(key, { body: body.slice(), etag });
      return { status: 200, etag };
    },
  };
}

test('workerd compatibility: esbuild bundle of src/snapshot-v2/b2-edge-compactor.mts has ZERO node:* imports and zero R2/DO bindings', async () => {
  const result = await esbuild.build({
    entryPoints: [path.join(REPO_ROOT, 'src/snapshot-v2/b2-edge-compactor.mts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    conditions: ['workerd', 'worker', 'browser', 'import'],
    mainFields: ['module', 'main'],
  });

  assert.equal(result.errors.length, 0);
  const bundledText = result.outputFiles.map((f) => f.text).join('\n');
  assert.ok(bundledText.length > 0);
  assert.equal(/\bfrom\s+['"]node:/.test(bundledText), false, 'workerd bundle must have zero node:* imports');
  assert.equal(/\bcloudflare:workers\b/.test(bundledText), false, 'workerd bundle must have zero DO runtime imports');
  assert.equal(selectOptimalBackend('mutable-head-cas').id, 'b2-conditional-cas');
});

test('B2EdgeCompactionCoordinator: O(Δ) PUT + b2-conditional-cas + K<=16 async compaction + L0 64 KiB edge cache', async () => {
  const projected = projectOacToSnapshotV2(OAC_EDGE_MODULE);
  const b2S3 = createMockB2S3Store();
  const headCas = createB2HeadCas(b2S3, { keyPrefix: 'snapshot-v2/heads/' });
  const blockStore = new InMemoryIpldBlockStore();
  const packStore = createMemoryB2ImmutablePackStore();
  const edgeCache = new MemorySegmentTier({ maxSegments: 512, maxBytes: 32 * 1024 * 1024 });
  const scheduledTasks: Promise<unknown>[] = [];

  const coordinator = new B2EdgeCompactionCoordinator({
    packStore,
    headCas,
    blockStore,
    model: projected.ontologyModel,
    edgeCache,
    edgeSegmentBytes: DEFAULT_EDGE_CACHE_SEGMENT_BYTES,
    maxDeltaChain: DEFAULT_WAN_MAX_DELTA_CHAIN,
    scheduleBackground: (task) => {
      scheduledTasks.push(task);
    },
  });

  // Fail closed on invalid K > 16
  assert.throws(
    () =>
      new B2EdgeCompactionCoordinator({
        packStore,
        headCas,
        blockStore,
        model: projected.ontologyModel,
        maxDeltaChain: MAX_ALLOWED_WAN_DELTA_CHAIN + 1,
      }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':compaction/invalid-chain-limit',
  );

  // Local writer engine generates 16 O(Δ) delta CARv2 packs (never auto-compacting locally)
  const writer = new SnapshotV2WriteEngine(projected.ontologyModel, {
    maxDeltaChainLength: 64,
    autoCompact: false,
  });

  let expectedHeadCommitCid: string | null = null;
  let lastResult = null;

  for (let i = 1; i <= 16; i++) {
    const commitRes = writer.commit([
      {
        type: 'addObject',
        objectType: 'Service',
        row: { eid: i, name: `svc-${i}`, byteSize: i * 1024, active: true },
      },
    ]);
    const deltaRec = writer.getBranchDeltaChain('main').at(-1)!;
    assert.ok(deltaRec.packBytes.length > 0);

    const pub = await coordinator.publishDeltaPack({
      ontologyId: projected.ontologyModel.id,
      branch: 'main',
      deltaPackBytes: deltaRec.packBytes,
      expectedHeadCommitCid,
      autoCompact: true,
      compactionMode: 'async',
    });

    assert.equal(pub.r2Used, false);
    assert.equal(pub.headCasBackend, 'b2-conditional-cas');
    assert.equal(pub.head.descriptor.schema, B2_BRANCH_HEAD_SCHEMA);
    assert.equal(pub.head.descriptor.r2Used, false);
    assert.equal(pub.head.descriptor.headCasBackend, 'b2-conditional-cas');

    expectedHeadCommitCid = commitRes.commitCid!;
    lastResult = pub;

    if (i < 16) {
      assert.equal(pub.deltaChainDepth, i);
      assert.equal(pub.compactionScheduled, false);
      assert.equal(pub.compactionPromise, null);
    } else {
      // At K = 16, async compaction is scheduled via scheduleBackground (waitUntil)
      assert.equal(pub.deltaChainDepth, 16);
      assert.equal(pub.compactionScheduled, true);
      assert.ok(pub.compactionPromise !== null);
      assert.equal(scheduledTasks.length, 1);
    }
  }

  // Verify B2 S3 HeadCAS used If-None-Match: "*" on create and If-Match: <etag> on updates
  assert.equal(b2S3.putCalls[0].ifNoneMatch, '*');
  assert.ok(b2S3.putCalls[1].ifMatch?.startsWith('"b2-etag-'));

  // Await scheduled async compaction and confirm K resets from 16 -> 0 with ONE compacted base pack
  const compactionRes = await lastResult!.compactionPromise!;
  assert.equal(compactionRes.compacted, true);
  assert.equal(compactionRes.reason, 'compacted');
  assert.equal(compactionRes.compactedDeltaCount, 16);
  assert.equal(compactionRes.r2Used, false);
  assert.equal(compactionRes.headCasBackend, 'b2-conditional-cas');
  assert.ok(compactionRes.newBasePackCid);
  assert.equal(compactionRes.head!.descriptor.deltaPackCids.length, 0);
  assert.equal(compactionRes.head!.descriptor.basePackCid, compactionRes.newBasePackCid);

  // Open edge overlay reader over compacted base pack (K=0): cold read primes L0 64 KiB edge cache
  const coldOverlay = await coordinator.openEdgeOverlayReader({
    ontologyId: projected.ontologyModel.id,
    branch: 'main',
  });
  assert.equal(coldOverlay.reader.deltaChainDepth, 0);
  const hit16 = await coldOverlay.reader.pointLookup('Service', 16);
  assert.equal(hit16.found, true);
  assert.equal(hit16.source, 'base-snapshot');
  assert.equal(hit16.entity?.name, 'svc-16');
  const merged = await coldOverlay.reader.projectMergedEntities('Service');
  assert.equal(merged.length, 16);
  assert.ok(coldOverlay.baseTieredReader!.telemetry().l2OriginFetches > 0);
  assert.ok(edgeCache.puts > 0);

  // Second edge overlay open hits L0 64 KiB aligned edge cache with ZERO L2 B2 origin fetches!
  const warmOverlay = await coordinator.openEdgeOverlayReader({
    ontologyId: projected.ontologyModel.id,
    branch: 'main',
  });
  const warmHit = await warmOverlay.reader.pointLookup('Service', 1);
  assert.equal(warmHit.found, true);
  assert.equal(warmHit.entity?.name, 'svc-1');
  assert.equal(warmOverlay.baseTieredReader!.telemetry().l2OriginFetches, 0);
  assert.ok(warmOverlay.baseTieredReader!.telemetry().l0Hits > 0);

  // Publish one more O(Δ) update (K=1 over compacted base) and verify overlay merges delta + base!
  const updateCommit = writer.commit([
    {
      type: 'modifyObject',
      objectType: 'Service',
      primaryKey: 1,
      values: { name: 'svc-1-updated' },
    },
    {
      type: 'deleteObject',
      objectType: 'Service',
      primaryKey: 2,
    },
  ]);
  const updateDelta = writer.getBranchDeltaChain('main').at(-1)!;
  const pub17 = await coordinator.publishDeltaPack({
    ontologyId: projected.ontologyModel.id,
    branch: 'main',
    deltaPackBytes: updateDelta.packBytes,
    expectedHeadCommitCid,
    autoCompact: true,
    compactionMode: 'async',
  });
  assert.equal(pub17.deltaChainDepth, 1);
  assert.equal(pub17.head.descriptor.headCommitCid, updateCommit.commitCid);

  const postUpdateOverlay = await coordinator.openEdgeOverlayReader({
    ontologyId: projected.ontologyModel.id,
    branch: 'main',
  });
  assert.equal(postUpdateOverlay.reader.deltaChainDepth, 1);
  const updatedRow = await postUpdateOverlay.reader.pointLookup('Service', 1);
  assert.equal(updatedRow.found, true);
  assert.equal(updatedRow.source, 'delta-overlay');
  assert.equal(updatedRow.row?.name, 'svc-1-updated');
  const deletedRow = await postUpdateOverlay.reader.pointLookup('Service', 2);
  assert.equal(deletedRow.found, false);
  assert.equal(deletedRow.source, 'tombstone');
});

test('B2EdgeCompactionCoordinator: fails closed on stale HeadCAS, HTTP 501 unsupported CAS, and uncompacted K>16 overflow', async () => {
  const projected = projectOacToSnapshotV2(OAC_EDGE_MODULE);
  const writer = new SnapshotV2WriteEngine(projected.ontologyModel, {
    maxDeltaChainLength: 64,
    autoCompact: false,
  });

  // 1. HTTP 501 from B2 endpoint MUST fail closed with :ayatori.foundry/head-cas-unsupported
  const b2501 = createMockB2S3Store({ return501: true });
  const coord501 = new B2EdgeCompactionCoordinator({
    packStore: createMemoryB2ImmutablePackStore(),
    headCas: createB2HeadCas(b2501),
    blockStore: new InMemoryIpldBlockStore(),
    model: projected.ontologyModel,
  });
  writer.commit([
    { type: 'addObject', objectType: 'Service', row: { eid: 1, name: 's1', byteSize: 100 } },
  ]);
  const d1 = writer.getBranchDeltaChain('main').at(-1)!.packBytes;
  await assert.rejects(
    () =>
      coord501.publishDeltaPack({
        ontologyId: projected.ontologyModel.id,
        branch: 'main',
        deltaPackBytes: d1,
      }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':ayatori.foundry/head-cas-unsupported',
  );

  // 2. Stale expectedHeadCommitCid fails closed with :store/head-cas-conflict
  const coord = new B2EdgeCompactionCoordinator({
    packStore: createMemoryB2ImmutablePackStore(),
    headCas: createB2HeadCas(createMockB2S3Store()),
    blockStore: new InMemoryIpldBlockStore(),
    model: projected.ontologyModel,
    maxDeltaChain: 2,
  });
  const first = await coord.publishDeltaPack({
    ontologyId: projected.ontologyModel.id,
    branch: 'main',
    deltaPackBytes: d1,
    expectedHeadCommitCid: null,
    autoCompact: false,
  });
  writer.commit([
    { type: 'addObject', objectType: 'Service', row: { eid: 2, name: 's2', byteSize: 200 } },
  ]);
  const d2 = writer.getBranchDeltaChain('main').at(-1)!.packBytes;
  await assert.rejects(
    () =>
      coord.publishDeltaPack({
        ontologyId: projected.ontologyModel.id,
        branch: 'main',
        deltaPackBytes: d2,
        expectedHeadCommitCid: null, // stale!
        autoCompact: false,
      }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':store/head-cas-conflict',
  );

  // Fill up to maxDeltaChain=2 without compacting; 3rd delta in async mode MUST fail closed
  const second = await coord.publishDeltaPack({
    ontologyId: projected.ontologyModel.id,
    branch: 'main',
    deltaPackBytes: d2,
    expectedHeadCommitCid: first.head.descriptor.headCommitCid,
    autoCompact: false,
  });
  writer.commit([
    { type: 'addObject', objectType: 'Service', row: { eid: 3, name: 's3', byteSize: 300 } },
  ]);
  const d3 = writer.getBranchDeltaChain('main').at(-1)!.packBytes;
  await assert.rejects(
    () =>
      coord.publishDeltaPack({
        ontologyId: projected.ontologyModel.id,
        branch: 'main',
        deltaPackBytes: d3,
        expectedHeadCommitCid: second.head.descriptor.headCommitCid,
        autoCompact: false,
        compactionMode: 'async',
      }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':compaction/delta-chain-limit-exceeded',
  );

  // Explicit compaction clears the ceiling and succeeds
  const compacted = await coord.compactBranch({
    ontologyId: projected.ontologyModel.id,
    branch: 'main',
  });
  assert.equal(compacted.compacted, true);
  assert.equal(compacted.compactedDeltaCount, 2);
  assert.equal(compacted.head!.descriptor.deltaPackCids.length, 0);
});
