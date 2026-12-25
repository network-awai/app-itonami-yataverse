// AWAI-2964: what an operator of the Worker can read holds no plain text, key or credential of a user.
// Synthetic markers only. They go through every route group as sealed data, in every place of a request,
// and in the text of a failing store; then every byte an operator can read is searched for them.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { inspect } from 'node:util';
import test from 'node:test';
import { encodeCarV1 } from '../src/car.mts';
import { cidFor, cidToBytes, rawCid } from '../src/cid.mts';
import { e2eePutResource, keyFromSeed, mintDirect, newSeed } from '../src/cacao.mts';
import { signStatement } from '../src/e2ee-statement.mts';
import { deriveFromSeed } from '../src/recovery-derivation.mts';
import { MemoryRegistry } from '../worker/src/e2ee-registry.mts';
import { handleLogged } from '../worker/src/index.mts';
import { A, commit, sha, world } from './volume-fixtures.mts';
import { ENV, NOW, TOKEN, fakeStore } from './worker-fixtures.mts';

const PLAIN = 'canary diary: met Hana at 7';
const KEY = crypto.createHash('sha256').update('canary volume key').digest();
const OAUTH = 'canaryOauthRefresh.k3yQ';
const MARKERS: [string, Buffer][] = [['plain', Buffer.from(PLAIN)], ['key', KEY], ['oauth', Buffer.from(OAUTH)]];

/** The forms a marker can take. Base64 has three, one for each offset it can start at. */
function forms(m: Buffer): Buffer[] {
  const text = new Set<string>([m.toString('hex'), m.toString('hex').toUpperCase(), encodeURIComponent(m.toString('utf8'))]);
  for (const pad of [0, 1, 2]) for (const enc of ['base64', 'base64url'] as const) {
    const s = Buffer.concat([Buffer.alloc(pad), m]).toString(enc).replace(/=+$/, '');
    text.add(s.slice(pad ? pad + 1 : 0, (pad + m.length) % 3 ? -1 : undefined));
  }
  return [m, Buffer.from(m.toString('latin1'), 'utf16le'), ...[...text].map((s) => Buffer.from(s))];
}
const FORMS = MARKERS.flatMap(([name, m]) => forms(m).map((f) => [name, f] as const));
const found = (b: Uint8Array | string) => { const h = Buffer.from(b as Uint8Array); return [...new Set(FORMS.filter(([, f]) => h.includes(f)).map(([n]) => n))]; };

/** Everything written to a console or to the Worker's own log functions while `run` runs. */
async function logged(run: (deps: Record<string, unknown>) => Promise<unknown>): Promise<string> {
  const lines: string[] = []; const names = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;
  const keep = (...a: unknown[]) => { lines.push(a.map((x) => typeof x === 'string' ? x : inspect(x, { depth: 9 })).join(' ')); };
  const before = names.map((n) => console[n]);
  for (const n of names) console[n] = keep;
  try { await run({ log: keep, logError: keep }); } finally { names.forEach((n, i) => { console[n] = before[i]; }); }
  return lines.join('\n');
}
const stored = (s: ReturnType<typeof fakeStore>) => [...s.objects].flatMap(([k, b]) => [...found(k), ...found(b)].map((n) => `${n} in ${k}`));

const seal = (plain: Buffer) => {
  const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  return Buffer.concat([iv, c.update(plain), c.final(), c.getAuthTag()]);
};
const SEALED = seal(Buffer.concat(MARKERS.map(([, m]) => m)));

const WRITER = keyFromSeed(newSeed()); const DEVICE = keyFromSeed(newSeed());
const SEED = deriveFromSeed(crypto.createHash('sha256').update('canary recovery').digest());
const FULL = { ...ENV, CACAO_NONCE_SECRET: 'test-nonce-secret-0123456789abcdef', CACAO_AUD: 'https://yataverse.com', CACAO_DOMAIN: 'yataverse.com',
  CACAO_WRITER_DIDS: WRITER.did, E2EE_OWNER_ALLOWLIST: SEED.owner, VOLUME_COMMIT_ALLOWLIST: A.volume, VOLUME_PLANS: { base: 100_000 },
  DRIVE_ALLOWED_ORIGINS: 'http://tauri.localhost' };
const SITE = 'https://yataverse.com';

test('the detector finds each marker in each form, at each offset, and nothing in sealed bytes', () => {
  for (const [name, m] of MARKERS) for (let pad = 0; pad < 4; pad++) {
    const b = Buffer.concat([Buffer.alloc(pad, 0x7e), m, Buffer.from('~tail')]);
    for (const enc of ['base64', 'base64url'] as const) assert.ok(found(b.toString(enc)).includes(name), `${name} ${enc} +${pad}`);
    for (const x of [b, b.toString('hex'), Buffer.from(b.toString('latin1'), 'utf16le')]) assert.ok(found(x).includes(name));
  }
  assert.deepEqual(found(JSON.stringify({ q: encodeURIComponent(PLAIN) })), ['plain']);
  for (let i = 0; i < 50; i++) assert.deepEqual(found(seal(Buffer.from(PLAIN))), []);
});

test('sealed data written through every storing route leaves no marker in the store or the log', async () => {
  const s = fakeStore(); const registry = new MemoryRegistry({ now: () => NOW().getTime() }); const w = world();
  const cid = rawCid(SEALED); const car = Buffer.from(encodeCarV1([cid], [{ cid, bytes: SEALED }]));
  const out = await logged(async (logs) => {
    const send = async (path: string, init: RequestInit, want: number) => {
      const r = await handleLogged(new Request(SITE + path, init), FULL, { fetchImpl: s.fetchImpl, now: NOW, e2eeRegistry: registry, ...logs });
      const body = Buffer.from(await r.arrayBuffer());
      assert.equal(r.status, want, `${init.method} ${path}: ${body.subarray(0, 200)}`);
      return body;
    };
    const auth = { authorization: `Bearer ${TOKEN}` };
    await send(`/ipfs/${cid}`, { method: 'PUT', body: SEALED, headers: { ...auth, 'content-type': 'application/vnd.ipld.raw' } }, 201);
    await send('/ipfs/', { method: 'POST', body: car, headers: { ...auth, 'content-type': 'application/vnd.ipld.car' } }, 201);
    await send(`/awai-drive/v1/packs/${sha(car)}`, { method: 'PUT', body: car, headers: { origin: 'http://tauri.localhost', 'content-type': 'application/vnd.ipld.car' } }, 200);
    const args = [DEVICE.did, SEED.registration.did, 'seed'];
    const sign = (k: typeof DEVICE) => { const x = signStatement(k, { aud: FULL.CACAO_AUD, domain: FULL.CACAO_DOMAIN, op: 'register', owner: SEED.owner,
      actorDid: k.did, args, issuedAt: NOW().getTime(), expiresAt: NOW().getTime() + 300_000, epoch: 0 }); return { statement: x.fields, signature: x.signature }; };
    await send('/awai-drive/v1/e2ee-registry/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      owner: SEED.owner, deviceDid: DEVICE.did, kind: 'seed', approval: { approverDid: SEED.registration.did, ...sign(SEED.registration) }, deviceConsent: sign(DEVICE) }) }, 200);
    const nonce = JSON.parse(String(await send('/auth/nonce', { method: 'GET' }, 200))).nonce;
    const { cacaoB64 } = mintDirect(DEVICE, { aud: FULL.CACAO_AUD, domain: FULL.CACAO_DOMAIN, nonce, resources: [e2eePutResource(sha(car))], now: NOW().getTime(), ttlSec: 120 });
    await send(`/awai-drive/v1/e2ee-packs/${sha(car)}`, { method: 'PUT', body: car, headers: { authorization: `CACAO ${cacaoB64}`, 'content-type': 'application/vnd.ipld.car' } }, 200);

    const i = w.instance({ VOLUME_PLANS: { base: 100_000 } });
    const manifest = Buffer.from(JSON.stringify({ v: 1, packs: [[sha(SEALED), SEALED.length]], sealed: seal(Buffer.from(PLAIN)).toString('base64') }));
    for (const b of [SEALED, manifest]) assert.equal((await i.put(b)).status, 200);
    assert.equal((await i.post(commit(0, null, cidFor(manifest, 0x55)))).status, 201);
  });
  // The sealed bytes really arrived in each of the places, so an empty finding is about them.
  const holds = (x: ReturnType<typeof fakeStore>, part: string) => [...x.objects].some(([k, b]) => k.includes(part) && b.includes(SEALED));
  assert.ok(s.objects.get(`ipld/${cid}`)?.equals(SEALED) || holds(s, cid));
  for (const p of ['drive-packs/', 'e2ee-packs/']) assert.ok(holds(s, p), p);
  assert.ok(holds(w.store, 'volume-commits/'));
  assert.match(out, /yataverse-write/);
  assert.deepEqual([...stored(s), ...stored(w.store), ...found(out)], []);
});

test('the negative control: a block a client did not seal is found in the store, and still not in the log', async () => {
  const s = fakeStore(); const b = Buffer.from(PLAIN);
  const out = await logged((logs) => handleLogged(new Request(`${SITE}/ipfs/${rawCid(b)}`, { method: 'PUT', body: b,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/vnd.ipld.raw' } }), FULL, { fetchImpl: s.fetchImpl, now: NOW, ...logs }));
  assert.equal(stored(s).filter((x) => x.startsWith('plain')).length, 1);
  assert.deepEqual(found(out), []);
});

const HEX = 'a'.repeat(64);
const ROUTES = ['/', '/health', '/ipfs', '/ipfs/', `/ipfs/${rawCid(SEALED)}`, '/auth/nonce', '/agent-id/nonce', '/agent-id/metrics', '/agent-id/requests',
  '/agent-id/erasures', '/.well-known/did.json', `/.well-known/yataverse-retention/${HEX}.json`, `/retention/v1/status/${HEX}`,
  `/awai-drive/v1/packs/${HEX}`, `/awai-drive/v1/e2ee-packs/${HEX}`, `/awai-drive/v1/e2ee-heads/${HEX}`, `/awai-drive/v1/e2ee-registry/status/${HEX}`,
  ...['register', 'revoke', 'recover', 'share', 'head'].map((x) => `/awai-drive/v1/e2ee-registry/${x}`),
  ...['commits', 'commits/head', 'commits/1', 'usage', 'plans', `objects/${HEX}`].map((x) => `/awai-drive/v1/volumes/${A.volume}/${x}`),
  '/oauth2/token', '/multipass/api/oauth2/token', '/api/v2/ontologies', '/api/v2/datasets', '/api/v2/sqlQueries/execute', '/ontology', '/ontology/sql', '/ontology/sparql', '/nowhere'];

test('markers in the path, query, headers and body of every route reach neither the log nor the store', async () => {
  const bad: string[] = []; let sent = 0;
  const bodies: [string, string | Buffer][] = [['application/json', `${PLAIN} ${OAUTH}`], ['application/json', JSON.stringify({ [PLAIN]: OAUTH, owner: PLAIN, sql: `SELECT '${PLAIN}'`, query: PLAIN })],
    ['application/x-www-form-urlencoded', `grant_type=refresh_token&refresh_token=${OAUTH}`], ['application/vnd.ipld.car', Buffer.concat([KEY, Buffer.from(PLAIN)])]];
  for (const broken of [false, true]) for (const route of ROUTES) for (const method of ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'DELETE']) {
    for (const [type, body] of method === 'POST' || method === 'PUT' ? bodies : [['text/plain', '']] as [string, string][]) {
      for (const path of [route, `${route.replace(/\/$/, '')}/${encodeURIComponent(PLAIN)}`]) for (const authorization of [`Bearer ${OAUTH}`, `Bearer ${TOKEN}`, `CACAO ${KEY.toString('base64')}`]) {
        const s = fakeStore();
        // A store whose failure quotes what it was sent, as a runtime message can.
        const fetchImpl = broken ? async () => { throw new SyntaxError(`Unexpected token 'c', "${PLAIN}" is not valid JSON; ${OAUTH}; ${KEY.toString('hex')}`); } : s.fetchImpl;
        const init: RequestInit = { method, headers: { authorization, cookie: `s=${OAUTH}`, 'user-agent': PLAIN, 'content-type': type, 'x-request-id': PLAIN, 'awai-volume-auth': `${KEY.toString('hex')}.1.${HEX}` } };
        if (method === 'POST' || method === 'PUT') init.body = body as BodyInit;
        let status = 0;
        const out = await logged(async (logs) => { status = (await handleLogged(new Request(`${SITE}${path}?q=${encodeURIComponent(PLAIN)}&token=${OAUTH}`, init), FULL,
          { fetchImpl, now: NOW, e2eeRegistry: new MemoryRegistry({ now: () => NOW().getTime() }), ...logs })).status; });
        sent++;
        for (const f of [...found(out).map((n) => `${n} in the log`), ...stored(s)]) bad.push(`${method} ${path} (${type}, ${authorization.slice(0, 12)}, store ${broken ? 'broken' : 'ok'}) ${status}: ${f}`);
      }
    }
  }
  assert.ok(sent > 2000, String(sent));
  assert.deepEqual([...new Set(bad)].slice(0, 20), []);
});
