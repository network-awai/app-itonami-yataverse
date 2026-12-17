// createB2HeadCas on a store that answers 501 to conditional PutObject, like Backblaze B2's S3 API.
// The adapter falls back to check-then-write with a read-back (same scheme as #435) and must keep
// the compareAndSet contract: stale, conflicting and corrupt heads are never overwritten.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  b2HeadScopeKeyPath,
  createB2HeadCas,
  createInMemoryB2ObjectStore,
  createInMemoryIpldBlockStore,
  type B2S3ObjectStore,
  type B2S3PutObjectOptions,
  type InMemoryB2ObjectStore,
} from '../src/ayatori-foundry/index.mts';
import { createAyatoriScenarioRevisions } from '../worker/src/ayatori-foundry-revisions.mts';
import { SnapshotV2Error, encodeDagCborBlock } from '../src/snapshot-v2/codec.mts';

const PREFIX = 'heads-501/';
const SCOPE = 'snapshot-v2:demo:main';
const KEY = b2HeadScopeKeyPath(SCOPE, PREFIX);
const cid = (n: number) => encodeDagCborBlock({ head: n }).cid;

/** Wraps the in-memory B2 mock: conditional PutObject answers 501, plain PutObject works. */
function noConditionalWrites(
  inner: InMemoryB2ObjectStore,
  hooks: { afterPlainPut?: (key: string) => void } = {},
): B2S3ObjectStore & { conditional501: number; plainPuts: number } {
  const s = {
    conditional501: 0,
    plainPuts: 0,
    getObject: (key: string) => inner.getObject(key),
    async putObject(key: string, body: Uint8Array, opts?: B2S3PutObjectOptions) {
      if (opts?.ifMatch !== undefined || opts?.ifNoneMatch !== undefined) {
        s.conditional501 += 1;
        return { status: 501, etag: null };
      }
      s.plainPuts += 1;
      const res = await inner.putObject(key, body, opts);
      hooks.afterPlainPut?.(key);
      return res;
    },
  };
  return s;
}

function foreignHead(inner: InMemoryB2ObjectStore, headCid: string, version: number) {
  inner.objects.set(KEY, new TextEncoder().encode(JSON.stringify({
    schema: 'yataverse.foundry.head-pointer/v1', scopeKey: SCOPE, headCid, version, writeId: 'other-writer',
  })));
  inner.etags.set(KEY, `"foreign-${version}"`);
}

test('501: create and update commit through check-then-write and read back', async () => {
  const inner = createInMemoryB2ObjectStore();
  const store = noConditionalWrites(inner);
  const cas = createB2HeadCas(store, { keyPrefix: PREFIX });

  const created = await cas.compareAndSet(SCOPE, null, cid(1));
  assert.equal(created.ok, true);
  assert.equal(created.ok && created.record.version, 1);
  const updated = await cas.compareAndSet(SCOPE, cid(1), cid(2));
  assert.equal(updated.ok, true);
  assert.equal(updated.ok && updated.record.version, 2);
  // The expectedRecord form (as B2EdgeCompactionCoordinator passes it) works too.
  const third = await cas.compareAndSet(SCOPE, cid(2), cid(3), updated.ok ? updated.record : undefined);
  assert.equal(third.ok, true);

  const head = await createB2HeadCas(inner, { keyPrefix: PREFIX }).get(SCOPE);
  assert.equal(head?.headCid, cid(3));
  assert.equal(head?.version, 3);
  assert.equal(store.conditional501, 3);
  assert.equal(store.plainPuts, 3);
});

test('501: a stale expected head is a conflict and nothing is written', async () => {
  const inner = createInMemoryB2ObjectStore();
  const store = noConditionalWrites(inner);
  const cas = createB2HeadCas(store, { keyPrefix: PREFIX });
  assert.equal((await cas.compareAndSet(SCOPE, null, cid(1))).ok, true);
  assert.equal((await cas.compareAndSet(SCOPE, cid(1), cid(2))).ok, true);
  const puts = store.plainPuts;

  const stale = await cas.compareAndSet(SCOPE, cid(1), cid(9));
  assert.equal(stale.ok, false);
  assert.equal(!stale.ok && stale.current?.headCid, cid(2));
  // Create over an existing head is a conflict as well.
  const recreate = await cas.compareAndSet(SCOPE, null, cid(9));
  assert.equal(recreate.ok, false);
  assert.equal(store.plainPuts, puts, 'no unconditional write over a head that differs from the expected one');
  assert.equal((await cas.get(SCOPE))?.headCid, cid(2));
});

test('501: a stale expectedRecord (same headCid, older version or ETag) is a conflict', async () => {
  const inner = createInMemoryB2ObjectStore();
  const store = noConditionalWrites(inner);
  const cas = createB2HeadCas(store, { keyPrefix: PREFIX });
  const first = await cas.compareAndSet(SCOPE, null, cid(1));
  assert.ok(first.ok);
  // Someone else rewrote the head with the same CID at a higher version (new ETag).
  foreignHead(inner, cid(1), 5);
  const puts = store.plainPuts;
  const r = await cas.compareAndSet(SCOPE, cid(1), cid(2), first.record);
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.current?.version, 5);
  assert.equal(store.plainPuts, puts);
});

test('501: a concurrent writer that lands after the plain PUT wins and this call reports a conflict', async () => {
  const inner = createInMemoryB2ObjectStore();
  let race = false;
  const store = noConditionalWrites(inner, {
    afterPlainPut: (key) => { if (race && key === KEY) { race = false; foreignHead(inner, cid(7), 2); } },
  });
  const cas = createB2HeadCas(store, { keyPrefix: PREFIX });
  assert.equal((await cas.compareAndSet(SCOPE, null, cid(1))).ok, true);
  race = true;
  const r = await cas.compareAndSet(SCOPE, cid(1), cid(2));
  assert.equal(r.ok, false, 'never success when the read-back is another writer');
  assert.equal(!r.ok && r.current?.headCid, cid(7));
});

test('501: two concurrent compareAndSet calls on one scope give exactly one commit', async () => {
  const inner = createInMemoryB2ObjectStore();
  const scenarios = createAyatoriScenarioRevisions({
    blockStore: createInMemoryIpldBlockStore(),
    headCas: createB2HeadCas(noConditionalWrites(inner), { keyPrefix: PREFIX }),
  });
  const sc = scenarios.getByName('main:b2-501-race');
  const race = await Promise.all([
    sc.compareAndSet(null, { revision: 'r-1a', envelope: 'e-1a', expiresAt: null }),
    sc.compareAndSet(null, { revision: 'r-1b', envelope: 'e-1b', expiresAt: null }),
  ]);
  assert.deepEqual([...race].sort(), ['committed', 'conflict']);
  const winner = (await sc.getRevision())!;
  assert.equal(race[winner.revision === 'r-1a' ? 0 : 1], 'committed');
});

test('501: a corrupt stored head fails closed and is not overwritten', async () => {
  const inner = createInMemoryB2ObjectStore();
  const store = noConditionalWrites(inner);
  const cas = createB2HeadCas(store, { keyPrefix: PREFIX });
  inner.objects.set(KEY, new TextEncoder().encode('{not json'));
  await assert.rejects(
    cas.compareAndSet(SCOPE, cid(1), cid(2)),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':ayatori.foundry/invalid-head-pointer',
  );
  await assert.rejects(
    cas.compareAndSet(SCOPE, null, cid(2)),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':ayatori.foundry/invalid-head-pointer',
  );
  assert.equal(store.plainPuts, 0);
});

test('501 on the plain PUT as well still fails closed with head-cas-unsupported', async () => {
  const store: B2S3ObjectStore = {
    async getObject() { return { status: 404, etag: null, bytes: new Uint8Array(0) }; },
    async putObject() { return { status: 501, etag: null }; },
  };
  await assert.rejects(
    createB2HeadCas(store).compareAndSet(SCOPE, null, cid(1)),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':ayatori.foundry/head-cas-unsupported',
  );
});
