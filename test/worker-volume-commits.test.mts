import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { handle } from '../worker/src/index.mts';
import { signedText } from '../worker/src/reservation.mts';
import { COMMIT_TTL_SECONDS, MAX_WALK, commitDigest, commitText } from '../worker/src/volume-commits.mts';
import { ENV, NOW, fakeStore } from './worker-fixtures.mts';

const sha = (b: string | Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const owner = () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const key = Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url').toString('hex');
  return { key, privateKey, volume: sha(Buffer.from(key, 'hex')) };
};
const A = owner();
const ROOTS = ['bafkreihset5nn4ixabqbtdkxur6suapswdub44y2ueirb3si33i6muhunu', 'bafkreiguv25njqmgq3nksfula2pkkflztdcltyrc4jzo3gv4yonfnfa4em', 'bafyreiguv25njqmgq3nksfula2pkkflztdcltyrc4jzo3gv4yonfnfa4em'];
function commit(baseEpoch: number, base: string | null, root = ROOTS[0], who = A, over: Record<string, unknown> = {}) {
  const c = { v: 1, volume: who.volume, epoch: baseEpoch + 1, baseEpoch, base, root, key: who.key, ...over } as any;
  return { ...c, sig: crypto.sign(null, Buffer.from(commitText(c)), who.privateKey).toString('hex') };
}

/** One store and one reservation service. Each Worker instance made from them has no memory of its own. */
function world({ storeMode = 'ok' } = {}) {
  const store = fakeStore({ mode: storeMode }); const held = new Map<string, any>(); const clock = { ms: NOW().getTime() };
  const w = { store, held, clock, down: false, onPut: null as null | ((key: string) => Promise<void> | void), instance };
  const fetchImpl = async (url: string, init: any = {}) => {
    const u = new URL(url);
    if (u.host !== 'reserve.test') {
      if (init.method === 'PUT') await w.onPut?.(u.pathname);
      return store.fetchImpl(url, init);
    }
    if (w.down) throw new TypeError('connection refused');
    const r = JSON.parse(init.body);
    const pub = await crypto.webcrypto.subtle.importKey('jwk', ENV.RECEIPT_PUBLIC_KEYS.keys[0].publicKeyJwk, 'Ed25519', false, ['verify']);
    assert.ok(await crypto.webcrypto.subtle.verify('Ed25519', pub, Buffer.from(r.sig, 'base64url'), Buffer.from(signedText(r))));
    const now = Math.floor(clock.ms / 1000); const cur = held.get(r.key);
    if (cur && r.replaces !== cur.attempt && now <= cur.expires)
      return Response.json({ reserved: false, sameHolder: cur.holder === r.holder, attempt: cur.attempt, at: cur.at, expires: cur.expires }, { status: 409 });
    held.set(r.key, { holder: r.holder, attempt: r.attempt, at: now, expires: r.expires });
    return Response.json({ reserved: true, holder: r.holder, attempt: r.attempt, at: now, expires: r.expires });
  };
  function instance(env: Record<string, unknown> = {}) {
    const e = { ...ENV, RESERVATION_URL: 'https://reserve.test/v1/reservations', VOLUME_COMMIT_ALLOWLIST: A.volume, ...env };
    const deps = { now: () => new Date(clock.ms), fetchImpl, b2MaxAttempts: 1, sleep: async () => {} };
    const call = async (path: string, init?: RequestInit) => {
      const res = await handle(new Request(`https://yataverse.com/awai-drive/v1/volumes/${path}`, init), e, deps);
      return { status: res.status, body: await res.json() as any };
    };
    return { post: (c: any, volume = c.volume) => call(`${volume}/commits`, { method: 'POST', body: typeof c === 'string' ? c : JSON.stringify(c) }),
      get: (which: string | number, volume = A.volume) => call(`${volume}/commits/${which}`) };
  }
  return w;
}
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
  w.store.objects.set(at(2), Buffer.from(JSON.stringify(commit(1, 'c'.repeat(64))))); w.store.objects.set(at(1).replace(/1$/, 'hint'), Buffer.from('1'));
  refused(await w.instance().get('head'), 502, 'stored-chain-broken');
  w.store.objects.set(at(2), two); assert.equal((await w.instance().get('head')).body.commit.epoch, 2);
  refused(await w.instance().get(9), 404, 'commit-not-found'); assert.equal((await w.instance().get(1)).body.digest, commitDigest(c1));
});

test('a hint far behind is caught up in bounded steps', async () => {
  const w = world(); let base: string | null = null; const n = MAX_WALK + 10;
  for (let e = 0; e < n; e++) { const c = commit(e, base); w.store.objects.set(`ipld/volume-commits/${A.volume}/${e + 1}`, Buffer.from(JSON.stringify(c))); base = commitDigest(c); }
  refused(await w.instance().get('head'), 503, 'commit-hint-behind');
  assert.equal((await w.instance().get('head')).body.commit.epoch, n);
});
