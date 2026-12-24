import assert from 'node:assert/strict';
import test from 'node:test';
import { COMMIT_TTL_SECONDS, MAX_WALK, commitDigest } from '../worker/src/volume-commits.mts';
import { A, ROOTS, commit, owner, world } from './volume-fixtures.mts';

const keys = (w: ReturnType<typeof world>) => [...w.store.objects.keys()].filter((k) => /volume-commits\/.*\/\d+$/.test(k)).length;
const refused = (r: { status: number; body: any }, status: number, error: string) => assert.deepEqual([r.status, r.body.error], [status, error]);

test('a commit on an old base epoch is refused with the reason and the newest epoch', async () => {
  const w = world(); const a = w.instance();
  const c1 = commit(0, null); const c2 = commit(1, commitDigest(c1), ROOTS[1]);
  assert.equal((await a.post(c1)).status, 201); assert.equal((await a.post(c2)).status, 201);
  const stale = await a.post(commit(1, commitDigest(c1), ROOTS[2]));
  refused(stale, 409, 'base-epoch-stale');
  assert.deepEqual([stale.body.headEpoch, stale.body.headDigest], [2, commitDigest(c2)]);
  refused(await a.post(commit(0, null, ROOTS[2])), 409, 'base-epoch-stale');
  refused(await a.post(commit(5, 'a'.repeat(64))), 409, 'base-epoch-unknown');
  refused(await a.post(commit(2, 'a'.repeat(64))), 409, 'base-mismatch');
  assert.equal((await a.get('head')).body.commit.root, ROOTS[1]); assert.equal(keys(w), 2);
});

test('the same commit again is a success and writes nothing, also after newer commits', async () => {
  const w = world(); const a = w.instance(); const c1 = commit(0, null); const c2 = commit(1, commitDigest(c1), ROOTS[1]);
  await a.post(c1); await a.post(c2);
  const puts = () => w.store.log.filter((l) => l.method === 'PUT').length; const before = puts();
  for (const c of [c1, c2]) { const r = await a.post(c); assert.equal(r.status, 200); assert.equal(r.body.repeated, true); assert.equal(r.body.digest, commitDigest(c)); }
  assert.equal(puts(), before);
});

test('the epoch keeps growing across new instances, a lost hint and a hint that went back', async () => {
  const w = world(); let base: string | null = null;
  for (let e = 0; e < 5; e++) { const c = commit(e, base, ROOTS[e % 3]); assert.equal((await w.instance().post(c)).status, 201); base = commitDigest(c); }
  const hint = `ipld/volume-commits/${A.volume}/hint`;
  for (const v of ['2', null]) {
    if (v) w.store.objects.set(hint, Buffer.from(v)); else w.store.objects.delete(hint);
    assert.equal((await w.instance().get('head')).body.commit.epoch, 5);
    refused(await w.instance().post(commit(2, 'b'.repeat(64))), 409, 'base-epoch-stale');
  }
});

test('writers racing for one epoch, each in its own instance: exactly one wins', async () => {
  const w = world(); const n = 12;
  const answers = await Promise.all(Array.from({ length: n }, (_, i) => w.instance().post(commit(0, null, ROOTS[i % 3], A))));
  const roots = new Set<string>();
  for (const r of answers) if (r.status < 300) roots.add(r.body.commit.root); else assert.match(r.body.error, /^(commit-in-progress|base-epoch-stale)$/);
  assert.equal(roots.size, 1); assert.equal(answers.filter((r) => r.status === 201).length, 1);
  assert.equal((await w.instance().get('head')).body.commit.root, [...roots][0]); assert.equal(keys(w), 1);
});

test('a writer that stops half way blocks the epoch only until its reservation ends', async () => {
  const w = world(); const mine = commit(0, null); const other = commit(0, null, ROOTS[1]);
  w.onPut = () => { throw new TypeError('worker stopped'); };
  assert.ok((await w.instance().post(mine)).status >= 500); assert.equal(keys(w), 0);
  w.onPut = null;
  refused(await w.instance().post(other), 409, 'commit-in-progress');
  w.clock.ms += 121_000; // the same commit may be tried again sooner than another one
  assert.equal((await w.instance().post(mine)).status, 201);
  refused(await w.instance().post(other), 409, 'base-epoch-stale');
  const v = world(); v.onPut = () => { throw new TypeError('worker stopped'); }; await v.instance().post(mine); v.onPut = null;
  v.clock.ms += (COMMIT_TTL_SECONDS + 1) * 1000;
  assert.equal((await v.instance().post(other)).status, 201);
  refused(await v.instance().post(mine), 409, 'base-epoch-stale');
});

test('without a reservation nothing is written', async () => {
  const w = world(); w.down = true;
  refused(await w.instance().post(commit(0, null)), 503, 'reservation-unreachable');
  refused(await w.instance({ RESERVATION_URL: '' }).post(commit(0, null)), 503, 'reservation-not-configured');
  refused(await w.instance({ RECEIPT_PUBLIC_KEYS: { v: 1, signer: 'did:web:yataverse.com', keys: [] } }).post(commit(0, null)), 503, 'reservation-not-configured');
  assert.equal(keys(w), 0);
});

test('only the key the volume is named after can commit, and only to a served volume', async () => {
  const w = world(); const B = owner(); const good = commit(0, null);
  refused(await w.instance().post(commit(0, null, ROOTS[0], B)), 404, 'volume-not-served');
  refused(await w.instance({ VOLUME_COMMIT_ALLOWLIST: '' }).post(good), 404, 'volume-not-served');
  refused(await w.instance({ VOLUME_COMMIT_ALLOWLIST: '' }).get('head'), 404, 'volume-not-served');
  const bad = [{ ...commit(0, null, ROOTS[0], B), volume: A.volume }, commit(0, null, ROOTS[0], B, { volume: A.volume, key: A.key }),
    { ...good, root: ROOTS[1] }, { ...good, sig: '0'.repeat(128) }, { ...good, extra: 1 }, commit(0, null, 'not-a-cid'),
    commit(0, null, ROOTS[0], A, { epoch: 3 }), commit(0, 'a'.repeat(64)), commit(-1, null), 'nonsense'];
  for (const c of bad) refused(await w.instance().post(c, A.volume), 400, 'commit-not-accepted');
  assert.equal((await w.instance().post(JSON.stringify(good) + ' '.repeat(5000), A.volume)).status, 413);
  assert.equal(keys(w), 0);
  assert.equal((await w.instance({ WRITE_REQUEST_LIMITER: { async limit() { return { success: false }; } } }).post(good)).status, 429);
});

test('a damaged or missing stored commit is an error, never an older head', async () => {
  const w = world(); const c1 = commit(0, null); const c2 = commit(1, commitDigest(c1)); await w.instance().post(c1); await w.instance().post(c2);
  const at = (e: number) => `ipld/volume-commits/${A.volume}/${e}`; const two = w.store.objects.get(at(2))!;
  w.store.objects.set(at(2), Buffer.from('damaged')); refused(await w.instance().get('head'), 502, 'stored-commit-unreadable');
  w.store.objects.delete(at(2)); refused(await w.instance().get('head'), 502, 'hinted-commit-missing');
  w.store.objects.set(at(2), Buffer.from(JSON.stringify({ commit: commit(1, 'c'.repeat(64)), used: 0 }))); w.store.objects.set(at(1).replace(/1$/, 'hint'), Buffer.from('1'));
  refused(await w.instance().get('head'), 502, 'stored-chain-broken');
  w.store.objects.set(at(2), two); assert.equal((await w.instance().get('head')).body.commit.epoch, 2);
  refused(await w.instance().get(9), 404, 'commit-not-found'); assert.equal((await w.instance().get(1)).body.digest, commitDigest(c1));
});

test('a hint far behind is caught up in bounded steps', async () => {
  const w = world(); let base: string | null = null; const n = MAX_WALK + 10;
  for (let e = 0; e < n; e++) { const c = commit(e, base); w.store.objects.set(`ipld/volume-commits/${A.volume}/${e + 1}`, Buffer.from(JSON.stringify({ commit: c, used: 0 }))); base = commitDigest(c); }
  refused(await w.instance().get('head'), 503, 'commit-hint-behind');
  assert.equal((await w.instance().get('head')).body.commit.epoch, n);
});
