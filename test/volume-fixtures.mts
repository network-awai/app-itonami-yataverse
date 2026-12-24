// An Awai volume for the Worker tests: its key, its commits, one store and one reservation service.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { handle } from '../worker/src/index.mts';
import { cidFor } from '../src/cid.mts';
import { signedText } from '../worker/src/reservation.mts';
import { commitText } from '../worker/src/volume-commits.mts';
import { requestText } from '../worker/src/volume-objects.mts';
import { ENV, NOW, fakeStore } from './worker-fixtures.mts';

export const sha = (b: string | Buffer) => crypto.createHash('sha256').update(b).digest('hex');
export const owner = () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const key = Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url').toString('hex');
  return { key, privateKey, volume: sha(Buffer.from(key, 'hex')) };
};
export const A = owner();
/** Three small manifests without packs; `world` stores them, as a client does before it commits. */
export const MANIFESTS = ['a', 'b', 'c'].map((sealed) => Buffer.from(JSON.stringify({ v: 1, packs: [], sealed })));
export const ROOTS = MANIFESTS.map((m) => cidFor(m, 0x55));
export function commit(baseEpoch: number, base: string | null, root = ROOTS[0], who = A, over: Record<string, unknown> = {}) {
  const c = { v: 1, volume: who.volume, epoch: baseEpoch + 1, baseEpoch, base, root, key: who.key, ...over } as any;
  return { ...c, sig: crypto.sign(null, Buffer.from(commitText(c)), who.privateKey).toString('hex') };
}

/** One store and one reservation service. Each Worker instance made from them has no memory of its own. */
export function world({ storeMode = 'ok' } = {}) {
  const store = fakeStore({ mode: storeMode }); const held = new Map<string, any>();
  for (const m of MANIFESTS) store.objects.set(`ipld/volume-commits/${A.volume}/objects/${sha(m)}`, m);
  const clock = { ms: NOW().getTime() };
  const w = { store, held, clock, down: false, onPut: null as null | ((key: string) => Promise<void> | void), instance, signed };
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
  function signed(method: string, what: string, who: ReturnType<typeof owner>, at = Math.floor(clock.ms / 1000)) {
    return { 'awai-volume-auth': `${who.key}.${at}.${crypto.sign(null, Buffer.from(requestText(method, who.volume, what, at)), who.privateKey).toString('hex')}` };
  }
  function instance(env: Record<string, unknown> = {}) {
    const e = { ...ENV, RESERVATION_URL: 'https://reserve.test/v1/reservations', VOLUME_COMMIT_ALLOWLIST: A.volume, VOLUME_PLANS: { base: 1000 }, ...env };
    const deps = { now: () => new Date(clock.ms), fetchImpl, b2MaxAttempts: 1, sleep: async () => {} };
    const call = async (path: string, init?: RequestInit) => {
      const res = await handle(new Request(`https://yataverse.com/awai-drive/v1/volumes/${path}`, init), e, deps);
      return { status: res.status, body: await res.json() as any };
    };
    return { post: (c: any, volume = c.volume) => call(`${volume}/commits`, { method: 'POST', body: typeof c === 'string' ? c : JSON.stringify(c) }),
      get: (which: string | number, volume = A.volume) => call(`${volume}/commits/${which}`),
      plan: (event: unknown, volume = A.volume) => call(`${volume}/plans`, { method: 'POST', body: JSON.stringify(event) }),
      usage: (who = A) => call(`${who.volume}/usage`, { headers: signed('GET', 'usage', who) }),
      put: (bytes: Buffer, who = A, id = sha(bytes)) => call(`${who.volume}/objects/${id}`, { method: 'PUT', body: bytes, headers: signed('PUT', id, who) }),
      object: async (id: string, headers: Record<string, string> = signed('GET', id, A)) => {
        const res = await handle(new Request(`https://yataverse.com/awai-drive/v1/volumes/${A.volume}/objects/${id}`, { headers }), e, deps);
        return { status: res.status, bytes: Buffer.from(await res.arrayBuffer()) };
      } };
  }
  return w;
}
