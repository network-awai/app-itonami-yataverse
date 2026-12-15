import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertAyatoriHeadCasCapable,
  computeIngaTransitionDigest,
  createB2HeadCas,
  createB2IpldBlockStore,
  createImmutableRangeOnlyHeadCasRefusal,
  createInMemoryB2ObjectStore,
  createInMemoryHeadCas,
  createInMemoryIpldBlockStore,
  createIngaHeadCas,
  encodeScenarioRevisionBlock,
  materializeFoundryDatoms,
  openCarV2RangeBlockStore,
  type B2S3ObjectStore,
  type HeadCasRecord,
  type IngaCasTransitionReceipt,
  type IngaHeadCasClient,
  type IpldBlockStore,
} from '../src/ayatori-foundry/index.mts';
import { MemoryRangeReader } from '../src/snapshot-v2/carv2.mts';
import { SnapshotV2Error } from '../src/snapshot-v2/codec.mts';
import { STORAGE_BACKEND_PROFILES } from '../src/snapshot-v2/tier-router.mts';
import {
  createAyatoriDatasetRevisions,
  createAyatoriScenarioRevisions,
  createAyatoriWorkerDatasetRevisions,
  resolveFoundryCoordinators,
  type AyatoriScenarioRevisions,
  type AyatoriWorkerDatasetRevisions,
} from '../worker/src/ayatori-foundry-revisions.mts';
import {
  WORKER_MAIN_ENVELOPE_CAP,
  WORKER_PINNED_SCENARIO_ENVELOPE_CAP,
} from '../worker/src/foundry-scenarios.mts';
import { ENV as B2_TEST_ENV, NOW as B2_TEST_NOW, fakeStore } from './worker-fixtures.mts';

// ── 1. Scenario & Publication Behavioral Parity ──────────────────────────────

test('Scenario & Publication: full 1:1 behavioral parity with FoundryScenarioRevision DO', async () => {
  let clockMs = Date.parse('2026-12-15T00:00:00.000Z');
  const blockStore = createInMemoryIpldBlockStore();
  const headCas = createInMemoryHeadCas();
  const revisions = createAyatoriScenarioRevisions({ blockStore, headCas, now: () => clockMs });

  // Main ontology coordinator
  const main = revisions.getByName('main:ri.ontology.main.ontology.demo');
  assert.equal(await main.getRevision(), null);
  assert.deepEqual(await main.getMainState(), { publication: null, revision: null });
  assert.deepEqual(await main.getCommitHistoryCids(), []);

  // Input validation parity
  await assert.rejects(
    main.compareAndSet(null, { revision: 'rev-1', envelope: '', expiresAt: null }),
    /Invalid ontology revision/,
  );
  await assert.rejects(
    main.compareAndSet(null, {
      revision: 'rev-1',
      envelope: 'x'.repeat(WORKER_MAIN_ENVELOPE_CAP + 1),
      expiresAt: null,
    }),
    /Invalid ontology revision/,
  );
  await assert.rejects(
    main.compareAndSet(null, {
      revision: 'rev-1',
      envelope: 'x'.repeat(WORKER_PINNED_SCENARIO_ENVELOPE_CAP + 1),
      expiresAt: clockMs + 60_000,
    }),
    /Invalid ontology revision/,
  );
  await assert.rejects(
    main.compareAndSet(null, { revision: 'rev-1', envelope: 'ok', expiresAt: 1.5 }),
    /Invalid ontology revision/,
  );

  // Initial main commit & conflict checks
  assert.equal(
    await main.compareAndSet('wrong-expected', { revision: 'rev-1', envelope: 'env-1', expiresAt: null }),
    'conflict',
  );
  assert.equal(
    await main.compareAndSet(null, { revision: 'rev-1', envelope: 'env-1', expiresAt: null }, 'wrong-pub'),
    'conflict',
  );
  assert.equal(
    await main.compareAndSet(null, { revision: 'rev-1', envelope: 'env-1', expiresAt: null }),
    'committed',
  );
  assert.deepEqual(await main.getRevision(), { revision: 'rev-1', envelope: 'env-1', expiresAt: null });

  // Category switch (main -> pinned) & duplicate revision transitions must throw
  await assert.rejects(
    main.compareAndSet('rev-1', { revision: 'rev-2', envelope: 'env-2', expiresAt: clockMs + 60_000 }),
    /Invalid ontology revision transition/,
  );
  await assert.rejects(
    main.compareAndSet('rev-1', { revision: 'rev-1', envelope: 'env-2', expiresAt: null }),
    /Invalid ontology revision transition/,
  );

  // Publication validation & transitions
  await assert.rejects(
    main.compareAndSetPublication(null, 'rev-1', { revision: '', basisCid: 'bafybasis1' }),
    /Invalid publication revision/,
  );
  await assert.rejects(
    main.compareAndSetPublication(null, 'rev-1', { revision: 'pub-1', basisCid: 'b'.repeat(129) }),
    /Invalid publication revision/,
  );
  assert.equal(
    await main.compareAndSetPublication(null, 'wrong-main-rev', { revision: 'pub-1', basisCid: 'bafybasis1' }),
    'conflict',
  );
  assert.equal(
    await main.compareAndSetPublication(null, 'rev-1', { revision: 'pub-1', basisCid: 'bafybasis1' }),
    'committed',
  );
  // Same basisCid + parentBasisCid => unchanged
  assert.equal(
    await main.compareAndSetPublication('pub-1', 'rev-1', { revision: 'pub-2', basisCid: 'bafybasis1' }),
    'unchanged',
  );
  // Duplicate publication revision with different basisCid => throws
  await assert.rejects(
    main.compareAndSetPublication('pub-1', 'rev-1', {
      revision: 'pub-1',
      basisCid: 'bafybasis2',
      parentBasisCid: 'bafybasis1',
    }),
    /Invalid publication revision transition/,
  );
  assert.equal(
    await main.compareAndSetPublication('pub-1', 'rev-1', {
      revision: 'pub-2',
      basisCid: 'bafybasis2',
      parentBasisCid: 'bafybasis1',
    }),
    'committed',
  );

  // Main revision update must match current publication revision ('pub-2')
  assert.equal(
    await main.compareAndSet('rev-1', { revision: 'rev-2', envelope: 'env-2', expiresAt: null }, 'pub-1'),
    'conflict',
  );
  assert.equal(
    await main.compareAndSet('rev-1', { revision: 'rev-2', envelope: 'env-2', expiresAt: null }, 'pub-2'),
    'committed',
  );
  assert.deepEqual(await main.getMainState(), {
    publication: { revision: 'pub-2', basisCid: 'bafybasis2', parentBasisCid: 'bafybasis1' },
    revision: { revision: 'rev-2', envelope: 'env-2', expiresAt: null },
  });

  // Commit history contains all 4 immutable commits (rev-2, pub-2, pub-1, rev-1)
  const history = await main.getCommitHistoryCids();
  assert.equal(history.length, 4);

  // Pinned scenario coordinator: expiry, category switch refusal, publication refusal
  const pinned = revisions.getByName('ri.foundry.main.scenario.abc');
  const deadline = clockMs + 10_000;
  assert.equal(
    await pinned.compareAndSet(null, { revision: 's-0', envelope: 'env', expiresAt: clockMs - 1 }),
    'expired',
  );
  assert.equal(
    await pinned.compareAndSet(null, {
      revision: 's-1',
      envelope: 'p'.repeat(WORKER_MAIN_ENVELOPE_CAP + 1024), // allowed up to 256 KiB for pinned
      expiresAt: deadline,
    }),
    'committed',
  );
  await assert.rejects(
    pinned.compareAndSet('s-1', { revision: 's-2', envelope: 'env', expiresAt: null }),
    /Invalid ontology revision transition/,
  );
  await assert.rejects(
    pinned.compareAndSet('s-1', { revision: 's-2', envelope: 'env', expiresAt: deadline + 1 }),
    /Invalid ontology revision transition/,
  );
  await assert.rejects(
    pinned.compareAndSetPublication(null, 's-1', { revision: 'pub-x', basisCid: 'bafybasisx' }),
    /Publication requires a main revision coordinator/,
  );

  // Advance clock past expiry
  clockMs = deadline + 1;
  assert.equal(await pinned.getRevision(), null);
  assert.equal(
    await pinned.compareAndSet('s-1', { revision: 's-2', envelope: 'env', expiresAt: deadline }),
    'expired',
  );
});

// ── 2. Dataset Transactions, Branch Heads & Schemas Behavioral Parity ────────

test('Dataset Coordinator: full 1:1 behavioral parity with FoundryDatasetRevision DO', async () => {
  const blockStore = createInMemoryIpldBlockStore();
  const headCas = createInMemoryHeadCas();
  const datasets = createAyatoriDatasetRevisions({
    blockStore,
    headCas,
    now: () => Date.parse('2026-12-15T01:00:00.000Z'),
  });
  const coord = datasets.getByName('["ri.ontology.main.ontology.demo","ri.foundry.main.dataset.d1"]');

  const anchor = {
    transactionRid: 'ri.foundry.yataverse.transaction.00000000-0000-0000-0000-000000000000',
    basisCid: 'bafyanchor0',
    table: 'orders',
  };
  const basePredecessor = { anchor, parentTransactionRid: anchor.transactionRid };

  assert.equal(await coord.getHead('master'), null);
  assert.equal(await coord.getPublished('ri.foundry.yataverse.transaction.missing'), null);
  assert.deepEqual(await coord.published(), { heads: [], transactions: [] });
  assert.equal(await coord.getSchema('view-1'), null);

  // Stale parentTransactionRid -> conflict
  assert.equal(
    await coord.create({
      branch: 'master',
      owner: 'owner-alice',
      predecessor: { anchor, parentTransactionRid: 'ri.foundry.yataverse.transaction.stale' },
      transaction: {
        rid: 'ri.foundry.yataverse.transaction.tx-stale',
        transactionType: 'APPEND',
        status: 'OPEN',
        createdTime: '2026-12-15T01:00:00.000Z',
      },
    }),
    'conflict',
  );

  // Create OPEN transaction tx-1
  const tx1Rid = 'ri.foundry.yataverse.transaction.11111111-1111-4111-8111-111111111111';
  assert.equal(
    await coord.create({
      branch: 'master',
      owner: 'owner-alice',
      predecessor: basePredecessor,
      transaction: {
        rid: tx1Rid,
        transactionType: 'UPDATE',
        status: 'OPEN',
        createdTime: '2026-12-15T01:00:10.000Z',
      },
    }),
    'created',
  );

  // Open lock refuses second open transaction on same branch
  assert.equal(
    await coord.create({
      branch: 'master',
      owner: 'owner-bob',
      predecessor: basePredecessor,
      transaction: {
        rid: 'ri.foundry.yataverse.transaction.22222222-2222-4222-8222-222222222222',
        transactionType: 'UPDATE',
        status: 'OPEN',
        createdTime: '2026-12-15T01:00:11.000Z',
      },
    }),
    'open',
  );

  // Owner isolation on getTransaction, save, abort
  assert.equal(await coord.getTransaction(tx1Rid, 'owner-bob'), null);
  assert.equal((await coord.getTransaction(tx1Rid, 'owner-alice'))?.transaction.status, 'OPEN');
  assert.equal(
    await coord.save(tx1Rid, 'owner-bob', null, { ...basePredecessor, basisCid: 'bafydraft1' }),
    null,
  );
  assert.equal(await coord.abort(tx1Rid, 'owner-bob', '2026-12-15T01:00:12.000Z'), null);

  // Stage draft 1 -> wrong expectedDraft conflicts, right expectedDraft stages
  assert.equal(
    await coord.save(tx1Rid, 'owner-alice', 'wrong-draft', { ...basePredecessor, basisCid: 'bafydraft1' }),
    'conflict',
  );
  assert.equal(
    await coord.save(tx1Rid, 'owner-alice', null, { ...basePredecessor, basisCid: 'bafydraft1' }),
    'staged',
  );

  // Commit with mismatched draft CAR throws
  await assert.rejects(
    coord.save(
      tx1Rid,
      'owner-alice',
      'bafydraft1',
      { ...basePredecessor, basisCid: 'bafy-other-car' },
      '2026-12-15T01:00:20.000Z',
    ),
    /Inconsistent Dataset commit CAR/,
  );

  // Commit with earlier timestamp clamps closedTime monotonically to createdTime!
  const committed = await coord.save(
    tx1Rid,
    'owner-alice',
    'bafydraft1',
    { ...basePredecessor, basisCid: 'bafydraft1' },
    '2026-12-15T00:59:00.000Z',
  );
  assert.deepEqual(committed, {
    rid: tx1Rid,
    transactionType: 'UPDATE',
    status: 'COMMITTED',
    createdTime: '2026-12-15T01:00:10.000Z',
    closedTime: '2026-12-15T01:00:10.000Z',
  });

  // Duplicate RID throws on create even after commit
  await assert.rejects(
    coord.create({
      branch: 'master',
      owner: 'owner-alice',
      predecessor: { anchor, parentTransactionRid: tx1Rid },
      transaction: {
        rid: tx1Rid,
        transactionType: 'UPDATE',
        status: 'OPEN',
        createdTime: '2026-12-15T01:00:30.000Z',
      },
    }),
    /Duplicate Dataset transaction RID/,
  );

  // Subsequent save/abort on committed tx returns 'COMMITTED'
  assert.equal(
    await coord.save(tx1Rid, 'owner-alice', null, { anchor, parentTransactionRid: tx1Rid, basisCid: 'bafydraft1' }),
    'COMMITTED',
  );
  assert.equal(await coord.abort(tx1Rid, 'owner-alice', '2026-12-15T01:00:30.000Z'), 'COMMITTED');

  // Head and published state updated
  assert.equal(await coord.getHead('master'), tx1Rid);
  const pub1 = await coord.getPublished(tx1Rid);
  assert.equal(pub1?.basisCid, 'bafydraft1');
  assert.equal(pub1?.branch, 'master');
  assert.equal(pub1?.transaction.status, 'COMMITTED');
  assert.deepEqual((await coord.published()).heads, [['master', tx1Rid]]);

  // Schema registration with expectedHead CAS
  const schemaV1 = { versionId: '00000000-0000-4000-8000-000000000001', envelope: 'schema-jwe-v1' };
  const schemaV2 = { versionId: '00000000-0000-4000-8000-000000000002', envelope: 'schema-jwe-v2' };
  assert.equal(
    await coord.putSchema('view-1', schemaV1, {
      branch: 'master',
      transactionRid: anchor.transactionRid, // stale! head is now tx1Rid
      originalTransactionRid: anchor.transactionRid,
    }),
    'conflict',
  );
  assert.equal(
    await coord.putSchema('view-1', schemaV1, {
      branch: 'master',
      transactionRid: tx1Rid,
      originalTransactionRid: anchor.transactionRid,
    }),
    'stored',
  );
  assert.deepEqual(await coord.getSchema('view-1'), schemaV1);
  assert.equal(await coord.putDatasetSchema('view-1', schemaV2), 'stored');
  assert.deepEqual(await coord.getDatasetSchema('view-1'), schemaV2);
  assert.deepEqual(await coord.getDatasetSchema('view-1', schemaV1.versionId), schemaV1);

  // publishImplicit: advances branch head atomically
  const tx2Rid = 'ri.foundry.yataverse.transaction.22222222-2222-4222-8222-222222222222';
  assert.equal(
    await coord.publishImplicit(
      'master',
      'owner-alice',
      {
        rid: tx2Rid,
        transactionType: 'APPEND',
        status: 'COMMITTED',
        createdTime: '2026-12-15T01:01:00.000Z',
        closedTime: '2026-12-15T01:01:01.000Z',
      },
      { anchor, parentTransactionRid: tx1Rid, basisCid: 'bafydraft2' },
    ),
    'committed',
  );
  assert.equal(await coord.getHead('master'), tx2Rid);
  assert.equal((await coord.getCommitHistoryCids('master')).length, 2);

  // Invalid implicit tx (duplicate RID or ABORTED status) throws
  await assert.rejects(
    coord.publishImplicit(
      'master',
      'owner-alice',
      {
        rid: tx2Rid,
        transactionType: 'APPEND',
        status: 'COMMITTED',
        createdTime: '2026-12-15T01:02:00.000Z',
        closedTime: '2026-12-15T01:02:00.000Z',
      },
      { anchor, parentTransactionRid: tx2Rid, basisCid: 'bafydraft3' },
    ),
    /Invalid implicit Dataset transaction/,
  );

  // Open tx3, verify publishImplicit refuses with 'open', then abort with monotonic closeTime
  const tx3Rid = 'ri.foundry.yataverse.transaction.33333333-3333-4333-8333-333333333333';
  assert.equal(
    await coord.create({
      branch: 'master',
      owner: 'owner-bob',
      predecessor: { anchor, parentTransactionRid: tx2Rid },
      transaction: {
        rid: tx3Rid,
        transactionType: 'DELETE',
        status: 'OPEN',
        createdTime: '2026-12-15T01:03:00.000Z',
      },
    }),
    'created',
  );
  assert.equal(
    await coord.publishImplicit(
      'master',
      'owner-alice',
      {
        rid: 'ri.foundry.yataverse.transaction.44444444-4444-4444-8444-444444444444',
        transactionType: 'APPEND',
        status: 'COMMITTED',
        createdTime: '2026-12-15T01:03:05.000Z',
        closedTime: '2026-12-15T01:03:05.000Z',
      },
      { anchor, parentTransactionRid: tx2Rid, basisCid: 'bafydraft4' },
    ),
    'open',
  );
  const aborted = await coord.abort(tx3Rid, 'owner-bob', '2026-12-15T01:02:00.000Z');
  assert.deepEqual(aborted, {
    rid: tx3Rid,
    transactionType: 'DELETE',
    status: 'ABORTED',
    createdTime: '2026-12-15T01:03:00.000Z',
    closedTime: '2026-12-15T01:03:00.000Z',
  });
  assert.equal(await coord.abort(tx3Rid, 'owner-bob', '2026-12-15T01:04:00.000Z'), 'ABORTED');
});

// ── 3. Concurrent CAS Race Tests ─────────────────────────────────────────────

test('Concurrent CAS races: strictly 1 winner on Scenario compareAndSet and Dataset create/publishImplicit', async () => {
  const blockStore = createInMemoryIpldBlockStore();
  const headCas = createInMemoryHeadCas();

  // Race 1: Two Scenario writers racing compareAndSet(null, ...)
  const scenarios = createAyatoriScenarioRevisions({ blockStore, headCas });
  const sc = scenarios.getByName('main:ri.ontology.main.ontology.race');
  const scenarioResults = await Promise.all([
    sc.compareAndSet(null, { revision: 'rev-a', envelope: 'env-a', expiresAt: null }),
    sc.compareAndSet(null, { revision: 'rev-b', envelope: 'env-b', expiresAt: null }),
  ]);
  assert.deepEqual([...scenarioResults].sort(), ['committed', 'conflict']);

  // Race 2: Two Dataset writers racing create() on the same branch
  const datasets = createAyatoriDatasetRevisions({ blockStore, headCas });
  const ds = datasets.getByName('["ri.ontology.main.ontology.race","ri.foundry.main.dataset.d-race"]');
  const anchor = {
    transactionRid: 'ri.foundry.yataverse.transaction.00000000-0000-0000-0000-000000000000',
    basisCid: 'bafyanchor',
    table: 'items',
  };
  const pred = { anchor, parentTransactionRid: anchor.transactionRid };

  const createResults = await Promise.all([
    ds.create({
      branch: 'main',
      owner: 'owner-a',
      predecessor: pred,
      transaction: {
        rid: 'ri.foundry.yataverse.transaction.aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        transactionType: 'APPEND',
        status: 'OPEN',
        createdTime: '2026-12-15T02:00:00.000Z',
      },
    }),
    ds.create({
      branch: 'main',
      owner: 'owner-b',
      predecessor: pred,
      transaction: {
        rid: 'ri.foundry.yataverse.transaction.bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        transactionType: 'APPEND',
        status: 'OPEN',
        createdTime: '2026-12-15T02:00:00.000Z',
      },
    }),
  ]);
  assert.deepEqual([...createResults].sort(), ['created', 'open']);

  // Race 3: Two Dataset writers racing publishImplicit() on the same idle branch
  const implicitResults = await Promise.all([
    ds.publishImplicit(
      'analytics',
      'owner-a',
      {
        rid: 'ri.foundry.yataverse.transaction.cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        transactionType: 'UPDATE',
        status: 'COMMITTED',
        createdTime: '2026-12-15T02:01:00.000Z',
        closedTime: '2026-12-15T02:01:00.000Z',
      },
      { anchor, parentTransactionRid: anchor.transactionRid, basisCid: 'bafy-c' },
    ),
    ds.publishImplicit(
      'analytics',
      'owner-b',
      {
        rid: 'ri.foundry.yataverse.transaction.dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        transactionType: 'UPDATE',
        status: 'COMMITTED',
        createdTime: '2026-12-15T02:01:00.000Z',
        closedTime: '2026-12-15T02:01:00.000Z',
      },
      { anchor, parentTransactionRid: anchor.transactionRid, basisCid: 'bafy-d' },
    ),
  ]);
  assert.deepEqual([...implicitResults].sort(), ['committed', 'conflict']);

  // Non-conflicting concurrent updates on distinct branches in the same dataset both succeed via CAS retry
  const multiBranchResults = await Promise.all([
    ds.publishImplicit(
      'branch-alpha',
      'owner-a',
      {
        rid: 'ri.foundry.yataverse.transaction.eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
        transactionType: 'UPDATE',
        status: 'COMMITTED',
        createdTime: '2026-12-15T02:02:00.000Z',
        closedTime: '2026-12-15T02:02:00.000Z',
      },
      { anchor, parentTransactionRid: anchor.transactionRid, basisCid: 'bafy-alpha' },
    ),
    ds.publishImplicit(
      'branch-beta',
      'owner-b',
      {
        rid: 'ri.foundry.yataverse.transaction.ffffffff-ffff-4fff-8fff-ffffffffffff',
        transactionType: 'UPDATE',
        status: 'COMMITTED',
        createdTime: '2026-12-15T02:02:00.000Z',
        closedTime: '2026-12-15T02:02:00.000Z',
      },
      { anchor, parentTransactionRid: anchor.transactionRid, basisCid: 'bafy-beta' },
    ),
  ]);
  assert.deepEqual(multiBranchResults, ['committed', 'committed']);
});

// ── 4. CARv2 0x0401 Round-Trip, AsyncRangeReader & Ayatori Datalog + Redaction

test('CARv2 0x0401 archive round-trip via AsyncRangeReader, Ayatori index, Datalog joins, not & visibleFn redaction', async () => {
  const blockStore = createInMemoryIpldBlockStore();
  const headCas = createInMemoryHeadCas();

  // Populate scenario + publication commits
  const scenarios = createAyatoriScenarioRevisions({ blockStore, headCas });
  const main = scenarios.getByName('main:ri.ontology.main.ontology.archive');
  assert.equal(await main.compareAndSet(null, { revision: 'rev-1', envelope: 'env-1', expiresAt: null }), 'committed');
  assert.equal(
    await main.compareAndSetPublication(null, 'rev-1', { revision: 'pub-1', basisCid: 'bafy-ont-v1' }),
    'committed',
  );
  assert.equal(
    await main.compareAndSet('rev-1', { revision: 'rev-2', envelope: 'env-2', expiresAt: null }, 'pub-1'),
    'committed',
  );

  // Pack Scenario+Publication CARv2 (0x0401) and read via AsyncRangeReader
  const scenarioCar = await main.packCommitChainCarV2();
  assert.ok(scenarioCar.indexSize > 0, 'CARv2 must include 0x0401 MultihashIndexSorted');
  const scenarioRange = new MemoryRangeReader(scenarioCar.archiveBytes);
  const scenarioCarStore = await openCarV2RangeBlockStore(scenarioRange);
  const scenarioMat = await materializeFoundryDatoms(scenarioCarStore, scenarioCarStore.roots);
  assert.equal(scenarioMat.index.byPredicateValue(':foundry.scenario/revision', 'rev-2').length, 1);
  assert.equal(scenarioMat.index.byPredicateValue(':foundry.publication/basis-cid', 'bafy-ont-v1').length, 1);
  assert.ok(scenarioRange.readCalls > 0);

  // Populate dataset with Alice (committed) + Bob (secret open transaction) + Schema version
  const datasets = createAyatoriDatasetRevisions({ blockStore, headCas });
  const ds = datasets.getByName('["ri.ontology.main.ontology.archive","ri.foundry.main.dataset.d-arch"]');
  const anchor = {
    transactionRid: 'ri.foundry.yataverse.transaction.00000000-0000-0000-0000-000000000000',
    basisCid: 'bafy-anchor-arch',
    table: 'ledger',
  };
  const txAlice = 'ri.foundry.yataverse.transaction.10000000-0000-4000-8000-000000000001';
  const txBobSecret = 'ri.foundry.yataverse.transaction.20000000-0000-4000-8000-000000000002';

  assert.equal(
    await ds.publishImplicit(
      'master',
      'owner-alice',
      {
        rid: txAlice,
        transactionType: 'UPDATE',
        status: 'COMMITTED',
        createdTime: '2026-12-15T03:00:00.000Z',
        closedTime: '2026-12-15T03:00:01.000Z',
      },
      { anchor, parentTransactionRid: anchor.transactionRid, basisCid: 'bafy-alice-v1' },
    ),
    'committed',
  );
  assert.equal(
    await ds.create({
      branch: 'secret-branch',
      owner: 'owner-bob',
      predecessor: { anchor, parentTransactionRid: anchor.transactionRid },
      transaction: {
        rid: txBobSecret,
        transactionType: 'SNAPSHOT',
        status: 'OPEN',
        createdTime: '2026-12-15T03:00:05.000Z',
      },
    }),
    'created',
  );
  assert.equal(
    await ds.putSchema('view-ledger', { versionId: '00000000-0000-4000-8000-000000000099', envelope: 'schema-env' }),
    'stored',
  );

  // Pack both branch history CARv2 and full scope CARv2
  const branchCar = await ds.packBranchHistoryCarV2('master');
  const branchRange = new MemoryRangeReader(branchCar.archiveBytes);
  const branchCarStore = await openCarV2RangeBlockStore(branchRange);
  const branchMat = await materializeFoundryDatoms(branchCarStore, branchCarStore.roots);
  assert.equal(branchMat.index.byPredicateValue(':foundry.dataset.branch/head-tx-rid', txAlice).length, 1);

  const scopeCar = await ds.packScopeCarV2();
  const scopeRange = new MemoryRangeReader(scopeCar.archiveBytes);
  const scopeCarStore = await openCarV2RangeBlockStore(scopeRange);

  // Unredacted materialization sees Alice, Bob, branch head, and schema
  const fullMat = await materializeFoundryDatoms(scopeCarStore, scopeCarStore.roots);
  const bobEntities = fullMat.index.byPredicateValue(':foundry.dataset.tx/rid', txBobSecret);
  assert.equal(bobEntities.length, 1);
  const bobEntityCid = bobEntities[0][0];
  assert.deepEqual(fullMat.index.entityAttrs(bobEntityCid)[':foundry.dataset.tx/owner'], ['owner-bob']);
  assert.ok(fullMat.index.refsTo(txAlice).length >= 2);
  assert.equal(fullMat.index.byPredicate(':foundry.dataset.schema/version-id').length, 1);

  // Multi-clause join with wildcard `_` and `not`
  const committedJoined = fullMat.index.queryDatoms(
    ['?branch', '?rid', '?owner'],
    [
      ['?h', ':foundry.dataset.branch/name', '?branch'],
      ['?h', ':foundry.dataset.branch/tx-cid', '?tx'],
      ['?tx', ':foundry.dataset.tx/rid', '?rid'],
      ['?tx', ':foundry.dataset.tx/owner', '?owner'],
      ['?tx', ':foundry.dataset.tx/type', '_'],
      { not: [['?tx', ':foundry.dataset.tx/status', 'ABORTED']] },
    ],
  );
  assert.deepEqual(committedJoined, [{ '?branch': 'master', '?rid': txAlice, '?owner': 'owner-alice' }]);

  // Redaction guarantee: hide `owner-bob` BEFORE both positive matches and `(not ...)` checks!
  const aliceMat = await materializeFoundryDatoms(
    scopeCarStore,
    scopeCarStore.roots,
    (_datom, ctx) => ctx.owner === undefined || ctx.owner === 'owner-alice',
  );

  // 1) Positive query cannot see Bob's OPEN transaction
  assert.deepEqual(
    aliceMat.index.queryDatoms(['?rid'], [['?e', ':foundry.dataset.tx/status', 'OPEN'], ['?e', ':foundry.dataset.tx/rid', '?rid']]),
    [],
  );

  // 2) Negation probe (`not`) against Bob's secret transaction behaves identically to a nonexistent tx!
  const probeBob = aliceMat.index.queryDatoms(
    ['?branch'],
    [
      ['?h', ':foundry.dataset.branch/name', '?branch'],
      ['not', ['?secret', ':foundry.dataset.tx/rid', txBobSecret], ['?secret', ':foundry.dataset.tx/status', 'OPEN']],
    ],
  );
  const probeNonexistent = aliceMat.index.queryDatoms(
    ['?branch'],
    [
      ['?h', ':foundry.dataset.branch/name', '?branch'],
      ['not', ['?secret', ':foundry.dataset.tx/rid', 'ri.foundry.yataverse.transaction.does-not-exist'], ['?secret', ':foundry.dataset.tx/status', 'OPEN']],
    ],
  );
  // In the unredacted index, probing Bob returns [] (because Bob's OPEN tx exists),
  // whereas in Alice's redacted index BOTH probes return [{ '?branch': 'master' }] — zero inference leak!
  const probeBobUnredacted = fullMat.index.queryDatoms(
    ['?branch'],
    [
      ['?h', ':foundry.dataset.branch/name', '?branch'],
      { not: [['?secret', ':foundry.dataset.tx/rid', txBobSecret], ['?secret', ':foundry.dataset.tx/status', 'OPEN']] },
    ],
  );
  assert.deepEqual(probeBobUnredacted, []);
  assert.deepEqual(probeBob, [{ '?branch': 'master' }]);
  assert.deepEqual(probeBob, probeNonexistent);

  // 3) Per-query `opts.visibleFn` also redacts before `not`
  const probeViaQueryVisibleFn = fullMat.index.queryDatoms(
    ['?branch'],
    [
      ['?h', ':foundry.dataset.branch/name', '?branch'],
      { not: [[bobEntityCid, ':foundry.dataset.tx/status', 'OPEN']] },
    ],
    { visibleFn: ([e]) => e !== bobEntityCid },
  );
  assert.deepEqual(probeViaQueryVisibleFn, [{ '?branch': 'master' }]);
});

// ── 5. Security & Capability Negative Controls ───────────────────────────────

test('Security & Capability Negative Controls: tampered IPLD block & B2 :immutable-range-only refusal fail closed', async () => {
  // (a) Tampered IPLD block fails closed on CID mismatch (`:block/cid-mismatch`)
  const validBlock = encodeScenarioRevisionBlock({
    scopeKey: 'main:tamper',
    revision: 'rev-1',
    envelope: 'good-envelope',
    expiresAt: null,
    parentCid: null,
    publicationCid: null,
    epoch: 1,
    committedAt: '2026-12-15T04:00:00.000Z',
  });
  const tamperedRaw = validBlock.raw.slice();
  tamperedRaw[tamperedRaw.length - 1] ^= 0xff;

  const memStore = createInMemoryIpldBlockStore();
  await assert.rejects(
    memStore.put(validBlock.cid, tamperedRaw),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':block/cid-mismatch',
  );

  const corruptBacking: IpldBlockStore = {
    async put() {},
    async get(cid: string) {
      return cid === validBlock.cid ? tamperedRaw : null;
    },
  };
  await assert.rejects(
    materializeFoundryDatoms(corruptBacking, [validBlock.cid]),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':block/cid-mismatch',
  );

  // (b) Backblaze B2 `:immutable-range-only` refuses mutable HeadCAS fail-closed
  assert.throws(
    () => assertAyatoriHeadCasCapable('b2-immutable-range'),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':ayatori.foundry/head-cas-unsupported',
  );
  assert.throws(
    () => assertAyatoriHeadCasCapable(STORAGE_BACKEND_PROFILES['b2-immutable-range']),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':ayatori.foundry/head-cas-unsupported',
  );
  const b2Port = createImmutableRangeOnlyHeadCasRefusal('b2-immutable-range');
  assert.throws(
    () => createAyatoriScenarioRevisions({ blockStore: memStore, headCas: b2Port }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':ayatori.foundry/head-cas-unsupported',
  );
  assert.throws(
    () => createAyatoriDatasetRevisions({ blockStore: memStore, headCas: b2Port }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':ayatori.foundry/head-cas-unsupported',
  );

  // Even a spoofed port claiming capability ':conditional-cas' on 'b2-immutable-range' is refused!
  const spoofedB2Port = {
    ...b2Port,
    capability: ':conditional-cas' as const,
  };
  assert.throws(
    () => createAyatoriScenarioRevisions({ blockStore: memStore, headCas: spoofedB2Port }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':ayatori.foundry/head-cas-unsupported',
  );

  // (c) Inga 2f+1 quorum HeadCAS verifies transition receipt & rejects forged/insufficient quorum
  const ingaHeads = new Map<string, HeadCasRecord>();
  let forgeBadDigest = false;
  let underQuorum = false;

  const ingaClient: IngaHeadCasClient = {
    async getHead(scopeKey) {
      return ingaHeads.get(scopeKey) ?? null;
    },
    async compareAndSet({ scopeKey, expectedHeadCid, nextHeadCid, expectedVersion }) {
      const current = ingaHeads.get(scopeKey) ?? null;
      if ((current?.headCid ?? null) !== expectedHeadCid) {
        return { ok: false, current };
      }
      const version = expectedVersion + 1;
      const digest = forgeBadDigest
        ? '0'.repeat(64)
        : computeIngaTransitionDigest(scopeKey, expectedHeadCid, nextHeadCid, version);
      const record: HeadCasRecord = { scopeKey, headCid: nextHeadCid, version };
      const receipt: IngaCasTransitionReceipt = {
        scopeKey,
        expectedHeadCid,
        nextHeadCid,
        version,
        quorumSize: 3,
        signaturesCount: underQuorum ? 2 : 3,
        digest,
      };
      if (!forgeBadDigest && !underQuorum) ingaHeads.set(scopeKey, record);
      return { ok: true, record, receipt };
    },
  };

  const ingaCas = createIngaHeadCas(ingaClient);
  const ingaScenarios = createAyatoriScenarioRevisions({ blockStore: memStore, headCas: ingaCas });
  const ingaMain = ingaScenarios.getByName('main:inga');
  assert.equal(await ingaMain.compareAndSet(null, { revision: 'i-1', envelope: 'env-1', expiresAt: null }), 'committed');

  forgeBadDigest = true;
  await assert.rejects(
    ingaMain.compareAndSet('i-1', { revision: 'i-2', envelope: 'env-2', expiresAt: null }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':ayatori.foundry/invalid-cas-receipt',
  );
  forgeBadDigest = false;
  underQuorum = true;
  await assert.rejects(
    ingaMain.compareAndSet('i-1', { revision: 'i-2', envelope: 'env-2', expiresAt: null }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':ayatori.foundry/invalid-cas-receipt',
  );
});

// ── 6. Backblaze B2 S3 Conditional HeadCAS End-to-End Test (Zero Egress) ─────

test('B2HeadCas adapter: conditional If-None-Match / If-Match CAS, 412 race, 501 fail-closed & restart restore', async () => {
  const b2Store = createInMemoryB2ObjectStore();
  const blockStore = createB2IpldBlockStore(b2Store, { keyPrefix: 'foundry-ipld/' });
  const b2Cas = createB2HeadCas(b2Store, { keyPrefix: 'test-heads/' });
  assert.equal(b2Cas.backendId, 'b2-conditional-cas');
  assert.equal(b2Cas.capability, ':conditional-cas');

  const scenarios = createAyatoriScenarioRevisions({ blockStore, headCas: b2Cas });
  const sc = scenarios.getByName('main:b2-ontology');

  // Concurrent race over Backblaze B2 conditional put (`If-None-Match: "*"`)
  const race = await Promise.all([
    sc.compareAndSet(null, { revision: 'b2-rev-1a', envelope: 'env-1a', expiresAt: null }),
    sc.compareAndSet(null, { revision: 'b2-rev-1b', envelope: 'env-1b', expiresAt: null }),
  ]);
  assert.deepEqual([...race].sort(), ['committed', 'conflict']);
  assert.equal(b2Store.stats.preconditionFailures, 1);

  const winner = (await sc.getRevision())!;
  assert.ok(winner.revision === 'b2-rev-1a' || winner.revision === 'b2-rev-1b');

  // Subsequent update uses `If-Match: <etag>` conditional put; concurrent race yields 1 winner + 1 412 conflict
  const updateRace = await Promise.all([
    sc.compareAndSet(winner.revision, { revision: 'b2-rev-2a', envelope: 'env-2a', expiresAt: null }),
    sc.compareAndSet(winner.revision, { revision: 'b2-rev-2b', envelope: 'env-2b', expiresAt: null }),
  ]);
  assert.deepEqual([...updateRace].sort(), ['committed', 'conflict']);
  assert.equal(b2Store.stats.preconditionFailures, 2);

  const rev2 = (await sc.getRevision())!;
  assert.ok(rev2.revision === 'b2-rev-2a' || rev2.revision === 'b2-rev-2b');

  // Simulated Worker restart: fresh coordinator instances over the same B2 store restore full state
  const restartedScenarios = createAyatoriScenarioRevisions({
    blockStore: createB2IpldBlockStore(b2Store, { keyPrefix: 'foundry-ipld/' }),
    headCas: createB2HeadCas(b2Store, { keyPrefix: 'test-heads/' }),
  });
  assert.equal((await restartedScenarios.getByName('main:b2-ontology').getRevision())?.revision, rev2.revision);

  // Verify dataset coordinator works cleanly over B2HeadCas & persists across restart
  const datasets = createAyatoriDatasetRevisions({ blockStore, headCas: b2Cas });
  const ds = datasets.getByName('["ri.ontology.main.ontology.b2","ri.foundry.main.dataset.d-b2"]');
  const anchor = {
    transactionRid: 'ri.foundry.yataverse.transaction.00000000-0000-0000-0000-000000000000',
    basisCid: 'bafy-b2-anchor',
    table: 'events',
  };
  assert.equal(
    await ds.publishImplicit(
      'main',
      'owner-b2',
      {
        rid: 'ri.foundry.yataverse.transaction.99999999-9999-4999-8999-999999999999',
        transactionType: 'APPEND',
        status: 'COMMITTED',
        createdTime: '2026-12-15T05:00:00.000Z',
        closedTime: '2026-12-15T05:00:01.000Z',
      },
      { anchor, parentTransactionRid: anchor.transactionRid, basisCid: 'bafy-b2-v1' },
    ),
    'committed',
  );
  const restartedDatasets = createAyatoriDatasetRevisions({
    blockStore: createB2IpldBlockStore(b2Store, { keyPrefix: 'foundry-ipld/' }),
    headCas: createB2HeadCas(b2Store, { keyPrefix: 'test-heads/' }),
  });
  assert.equal(
    await restartedDatasets.getByName('["ri.ontology.main.ontology.b2","ri.foundry.main.dataset.d-b2"]').getHead('main'),
    'ri.foundry.yataverse.transaction.99999999-9999-4999-8999-999999999999',
  );

  // Fail-closed if a B2 endpoint responds 501 NotImplemented to conditional writes
  const unsupportedStore: B2S3ObjectStore = {
    async getObject() {
      return { status: 404, etag: null, bytes: new Uint8Array(0) };
    },
    async putObject() {
      return { status: 501, etag: null };
    },
  };
  const unsupportedScenarios = createAyatoriScenarioRevisions({
    blockStore: createInMemoryIpldBlockStore(),
    headCas: createB2HeadCas(unsupportedStore),
  });
  await assert.rejects(
    unsupportedScenarios.getByName('main:b2-501').compareAndSet(null, {
      revision: 'rev-501',
      envelope: 'env-501',
      expiresAt: null,
    }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':ayatori.foundry/head-cas-unsupported',
  );
});

// ── 7. PR #395 Zero-DO Parity: History, Actions, Attachments, Managed Datasets/Views/Ops & Env Resolver

test('PR #395 Zero-DO Scenario parity: attachments, edit history, keyed & async actions on IPLD', async () => {
  let clockMs = Date.parse('2026-12-15T06:00:00.000Z');
  const blockStore = createInMemoryIpldBlockStore();
  const headCas = createInMemoryHeadCas();
  const scenarios = createAyatoriScenarioRevisions({ blockStore, headCas, now: () => clockMs });

  // Attachment index one-time publish
  const att = scenarios.getByName('attachment:scope-1');
  assert.equal(await att.attachmentStorageId(), null);
  const storageId = '11111111-2222-4333-8444-555555555555';
  assert.equal(await att.publishAttachment(storageId), true);
  assert.equal(await att.publishAttachment('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'), false);
  assert.equal(await att.attachmentStorageId(), storageId);

  // Main coordinator: async action + keyed action + edit history pagination
  const main = scenarios.getByName('main:ri.ontology.main.ontology.parity');
  const op1 = await main.beginAction();
  assert.ok(op1);
  assert.equal(await main.actionStatus(op1), 'running');
  assert.equal(
    await main.compareAndSet(null, { revision: 'rev-1', envelope: 'env-1', expiresAt: null }, null, op1, 'hist-1'),
    'committed',
  );
  assert.equal(await main.actionStatus(op1), 'succeeded');
  assert.equal(await main.finishAction(op1, 'failed'), false);

  const digest = 'a'.repeat(64);
  const reserved = await main.reserveAction(digest);
  assert.equal(reserved.state, 'reserved');
  assert.equal((await main.reserveAction(digest)).state, 'running');
  assert.equal(
    await main.compareAndSet(
      'rev-1',
      { revision: 'rev-2', envelope: 'env-2', expiresAt: null },
      null,
      { digest, id: reserved.id },
      'hist-2',
    ),
    'committed',
  );
  assert.equal((await main.reserveAction(digest)).state, 'completed');
  assert.equal(await main.settleAction({ digest, id: reserved.id }, true), true);

  // History page forward (oldest) & reverse (newest)
  assert.equal(await main.getHistoryPage('wrong-rev', 0, true), null);
  assert.deepEqual(await main.getHistoryPage('rev-2', 0, true), {
    items: [
      { revision: 'rev-1', envelope: 'hist-1' },
      { revision: 'rev-2', envelope: 'hist-2' },
    ],
    more: false,
  });
  assert.deepEqual(await main.getHistoryPage('rev-2', 0, false), {
    items: [
      { revision: 'rev-2', envelope: 'hist-2' },
      { revision: 'rev-1', envelope: 'hist-1' },
    ],
    more: false,
  });

  // CARv2 archive & Ayatori datoms include history entries
  const mat = await main.materialize();
  assert.ok(mat.index.byPredicateValue(':foundry.scenario.history/envelope', 'hist-2').length === 1);
  const packed = await main.packCommitChainCarV2();
  assert.ok(packed.archiveBytes.byteLength > 0);
});

test('PR #395 Zero-DO Dataset Worker parity: catalog, branches, views, ops, nullable anchor & Backblaze B2 env resolver', async () => {
  const b2Store = createInMemoryB2ObjectStore();

  // Fail-closed when FOUNDRY_AYATORI_ZERO_DO='true' without B2 credentials or injected B2 store
  const unconfigured = resolveFoundryCoordinators({
    FOUNDRY_AYATORI_ZERO_DO: 'true',
    FOUNDRY_SCENARIO_REVISIONS: { shouldNotBeUsed: true },
    FOUNDRY_DATASET_REVISIONS: { shouldNotBeUsed: true },
  });
  assert.equal(unconfigured.mode, 'ayatori-ipld-unconfigured');
  assert.equal(unconfigured.scenarioRevisions, undefined);
  assert.equal(unconfigured.datasetRevisions, undefined);

  // Backblaze B2 zero-DO resolver ignores legacy DO bindings (injected zero-egress B2 store)
  const resolved = resolveFoundryCoordinators({
    FOUNDRY_AYATORI_ZERO_DO: 'true',
    AYATORI_B2_STORE: b2Store,
    FOUNDRY_SCENARIO_REVISIONS: { shouldNotBeUsed: true },
    FOUNDRY_DATASET_REVISIONS: { shouldNotBeUsed: true },
  });
  assert.equal(resolved.mode, 'ayatori-ipld');
  const datasets = resolved.datasetRevisions as AyatoriWorkerDatasetRevisions;

  const catalog = datasets.getByName('["ont","__datasets_catalog__"]');
  const dsRecord = {
    rid: 'ri.foundry.yataverse.dataset.11111111-1111-4111-8111-111111111111',
    name: 'orders',
    parentFolderRid: 'ri.compass.main.folder.11111111-1111-4111-8111-111111111111',
    defaultBranch: 'master',
    owner: { subject: 'alice' },
    createdTime: '2026-12-15T06:00:00.000Z',
  };
  assert.equal(await catalog.createDataset(dsRecord), 'created');
  assert.equal(await catalog.createDataset({ ...dsRecord, rid: 'ri.foundry.yataverse.dataset.22222222-2222-4222-8222-222222222222' }), 'exists');
  assert.deepEqual(await catalog.getDataset(dsRecord.rid), dsRecord);

  // Managed empty dataset (anchor: null, parentTransactionRid: null) + branches + views + ops
  const coord = datasets.getByName(`["ont","${dsRecord.rid}"]`);
  assert.equal(await coord.createBranch({
    name: 'dev',
    initialTransactionRid: null,
    anchor: null,
    table: 'files',
    createdTime: '2026-12-15T06:00:01.000Z',
  }, ['master']), 'created');
  assert.equal(await coord.createBranch({
    name: 'master',
    initialTransactionRid: null,
    anchor: null,
    table: 'files',
    createdTime: '2026-12-15T06:00:01.000Z',
  }, ['master']), 'exists');

  const openTx = await coord.create({
    branch: 'dev',
    owner: 'owner-alice',
    predecessor: { anchor: null, table: 'files', parentTransactionRid: null },
    transaction: {
      rid: 'ri.foundry.yataverse.transaction.aaaaaaaa-1111-4111-8111-111111111111',
      transactionType: 'SNAPSHOT',
      status: 'OPEN',
      createdTime: '2026-12-15T06:00:02.000Z',
    },
  });
  assert.ok(typeof openTx === 'object' && openTx.status === 'OPEN');
  assert.equal(await coord.deleteBranch('dev', ['master']), 'open');
  const committed = await coord.save(
    openTx.rid,
    'owner-alice',
    null,
    { anchor: null, table: 'files', parentTransactionRid: null, basisCid: 'bafy-empty-commit' },
    '2026-12-15T06:00:03.000Z',
  );
  assert.ok(typeof committed === 'object' && committed !== null && committed.status === 'COMMITTED');
  assert.equal(await coord.deleteBranch('master', ['master']), 'deleted');

  // View branch & primary key
  assert.equal(await coord.createViewBranch({
    branch: 'master',
    backingDatasets: [{ datasetRid: dsRecord.rid, branch: 'dev', stopPropagatingMarkingIds: [] }],
  }), 'created');
  const withPk = await coord.addViewPrimaryKey('master', { columns: ['id'], strategy: 'UNIQUE' });
  assert.ok(typeof withPk === 'object' && withPk.primaryKey?.columns[0] === 'id');
  assert.equal(await coord.addViewPrimaryKey('master', { columns: ['id'], strategy: 'UNIQUE' }), 'exists');

  // Ops metadata + full published() shape
  assert.equal(await coord.putOpsMetadata({
    schedules: [{ scheduleRid: 'ri.scheduler.main.schedule.11111111-1111-1111-1111-111111111111', branchName: 'dev' }],
  }), 'stored');
  const pub = await coord.published();
  assert.equal(pub.heads.length, 1);
  assert.equal(pub.transactions.length, 1);
  assert.equal(pub.branches.length, 1);
  assert.deepEqual(pub.deletedBranches, ['master']);
  assert.equal(pub.ops?.schedules?.length, 1);

  // Full SigV4-signed Backblaze B2 HTTP path via B2_* env vars + fakeStore (zero external egress)
  const store = fakeStore();
  const seenHeaders: Array<{ method: string; path: string; ifNoneMatch?: string; ifMatch?: string; auth?: string }> = [];
  const wrappedFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers = (init?.headers ?? {}) as Record<string, string>;
    seenHeaders.push({
      method: init?.method ?? 'GET',
      path: new URL(url).pathname,
      ifNoneMatch: headers['if-none-match'],
      ifMatch: headers['if-match'],
      auth: headers.authorization,
    });
    return store.fetchImpl(url, init);
  };
  const b2Env = {
    B2_ENDPOINT: B2_TEST_ENV.B2_ENDPOINT,
    B2_BUCKET: B2_TEST_ENV.B2_BUCKET,
    B2_KEY_ID: B2_TEST_ENV.B2_KEY_ID,
    B2_APP_KEY: B2_TEST_ENV.B2_APP_KEY,
    B2_PREFIX: B2_TEST_ENV.B2_PREFIX,
    FOUNDRY_AYATORI_ZERO_DO: 'true',
  };
  const resolvedSigV4 = resolveFoundryCoordinators(b2Env, { fetchImpl: wrappedFetch, now: B2_TEST_NOW });
  assert.equal(resolvedSigV4.mode, 'ayatori-ipld');
  const sigV4Scenarios = resolvedSigV4.scenarioRevisions as AyatoriScenarioRevisions;
  const sigV4Main = sigV4Scenarios.getByName('main:sigv4-b2-check');
  const raceSigV4 = await Promise.all([
    sigV4Main.compareAndSet(null, { revision: 'sigv4-rev-1a', envelope: 'enc-1a', expiresAt: null }),
    sigV4Main.compareAndSet(null, { revision: 'sigv4-rev-1b', envelope: 'enc-1b', expiresAt: null }),
  ]);
  assert.deepEqual([...raceSigV4].sort(), ['committed', 'conflict']);
  const firstWinner = (await sigV4Main.getRevision())!;
  assert.equal(
    await sigV4Main.compareAndSet(firstWinner.revision, { revision: 'sigv4-rev-2', envelope: 'enc-2', expiresAt: null }),
    'committed',
  );
  // Restart over the same SigV4 fakeStore confirms B2 persistence
  const restartedSigV4 = resolveFoundryCoordinators(b2Env, { fetchImpl: wrappedFetch, now: B2_TEST_NOW })
    .scenarioRevisions as AyatoriScenarioRevisions;
  assert.equal((await restartedSigV4.getByName('main:sigv4-b2-check').getRevision())?.revision, 'sigv4-rev-2');

  assert.ok(seenHeaders.every((h) => h.auth?.startsWith('AWS4-HMAC-SHA256 ')));
  assert.ok(seenHeaders.some((h) => h.method === 'PUT' && h.path.includes('/foundry-heads/scenario/') && h.ifNoneMatch === '*'));
  assert.ok(seenHeaders.some((h) => h.method === 'PUT' && h.path.includes('/foundry-heads/scenario/') && Boolean(h.ifMatch)));
  assert.ok(seenHeaders.some((h) => h.method === 'PUT' && h.path.includes('/foundry-ipld/')));
});
