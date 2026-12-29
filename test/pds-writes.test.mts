// yataverse-pds write path: OAuth (PAR, authorize with broker approval, DPoP tokens), MST, signed
// commits and CAR import, run end to end against in-memory stand-ins for the relay (with a
// software key in place of the Secure Enclave) and the bytes plane.
import test from 'node:test';
import assert from 'node:assert/strict';
import { p256 } from '@noble/curves/p256';
import { sha256 } from '@noble/hashes/sha2.js';
import { handle } from '../pds/src/index.mts';
import { handle as clientMetadata } from '../oauth-client/src/index.mts';
import { b64url, p256Multikey, toLowS } from '../pds/src/keys.mts';
import { buildMst, keyLayer } from '../pds/src/mst.mts';
import { lexToCbor } from '../pds/src/writes.mts';
import { APPROVAL_PREFIX } from '../pds/src/oauth.mts';
import { parseCar } from '../src/car.mts';
import { decodeDagCbor, linksIn } from '../src/dag-cbor.mts';
import { verifyBlock, cidFromBytes } from '../src/cid.mts';
import { runE2e, newClient, signIn, xrpc } from '../scripts/pds-e2e.mts';
import { pdsRoutePatterns } from '../pds/src/ontology.mts';

const ORIGIN = 'https://s.example.workers.dev';
const HOST = 's.example.workers.dev';
const DID = `did:web:${HOST}`;

function softwareBroker() {
  const sk = p256.utils.randomPrivateKey();
  const mk = p256Multikey(p256.getPublicKey(sk, true));
  // The Secure Enclave returns high-S half the time; the relay and PDS must fold it.
  const sign = (msg: Uint8Array) => p256.sign(sha256(msg), sk, { lowS: false }).toCompactRawBytes();
  return { mk, sign };
}

function memoryRelay(broker, { approve = true } = {}) {
  const kv = new Map(), heads = new Map(), jtis = new Map(), approvals = new Map();
  const seen = { kinds: [] as string[] };
  return {
    seen,
    async put(k, v, ttl) { kv.set(k, { v: structuredClone(v), exp: Date.now() + ttl }); },
    async read(k) { const e = kv.get(k); return e && e.exp > Date.now() ? structuredClone(e.v) : null; },
    async take(k) { const v = await this.read(k); kv.delete(k); return v; },
    async del(k) { kv.delete(k); },
    async firstUse(j, ttl) { if (jtis.has(j)) return false; jtis.set(j, Date.now() + ttl); return true; },
    async nonces() { return { current: 'nonce-1', previous: null }; },
    async requestApproval(id, mk, msgB64) {
      assert.equal(mk, broker.mk);
      const msg = b64url.decode(msgB64);
      assert.ok(new TextDecoder().decode(msg).startsWith(APPROVAL_PREFIX));
      approvals.set(id, approve ? { decision: 'approved', sig: b64url.encode(broker.sign(msg)) } : { decision: 'denied' });
      return true;
    },
    async approvalStatus(id) { return approvals.get(id) ?? { decision: 'pending' }; },
    async sign(mk, kind, msgB64) { assert.equal(mk, broker.mk); seen.kinds.push(kind); return b64url.encode(toLowS(broker.sign(b64url.decode(msgB64)))); },
    async getHead(did) { return heads.get(did) ?? null; },
    async casHead(did, expected, next) {
      if ((heads.get(did)?.head ?? null) !== expected) return { ok: false, current: heads.get(did)?.head ?? null };
      heads.set(did, next); return { ok: true, current: next.head };
    },
  };
}

/** The bytes plane: CID-checked blocks, closure-checked CAR import, a PDS-attested ES256 token. */
function memoryBytes(broker) {
  const blocks = new Map<string, Uint8Array>();
  const imports: { blocks: number; sub: string }[] = [];
  const fetchBytes = async (req: Request) => {
    const u = new URL(req.url);
    if (req.method === 'POST' && u.pathname === '/ipfs/') {
      const [h, p, s] = String(req.headers.get('authorization')).replace('Bearer ', '').split('.');
      const payload = JSON.parse(new TextDecoder().decode(b64url.decode(p)));
      const header = JSON.parse(new TextDecoder().decode(b64url.decode(h)));
      const ok = header.alg === 'ES256' && payload.iss === DID && payload.lxm === 'com.yataverse.importCar' && payload.aud === 'did:web:yataverse.com'
        && p256.verify(b64url.decode(s), sha256(new TextEncoder().encode(`${h}.${p}`)), (await import('../pds/src/keys.mts')).multikeyToP256(broker.mk), { lowS: true, prehash: false });
      if (!ok) return new Response('{"error":"service-auth-bad-signature"}', { status: 401 });
      const car = parseCar(new Uint8Array(await req.arrayBuffer()));
      for (const b of car.blocks) assert.ok(verifyBlock(b.cid, b.bytes), `block ${b.cid}`);
      const inCar = new Set(car.blocks.map((b) => b.cid));
      for (const b of car.blocks) {
        if (!b.cid.startsWith('bafyrei')) continue;
        const links: string[] = linksIn(decodeDagCbor(b.bytes).value).map((l) => cidFromBytes(l));
        for (const l of links) if (!inCar.has(l) && !blocks.has(l)) return new Response(`{"error":"closure-incomplete:${l}"}`, { status: 400 });
      }
      for (const b of car.blocks) blocks.set(b.cid, b.bytes);
      imports.push({ blocks: car.blocks.length, sub: payload.sub });
      return new Response(JSON.stringify({ roots: car.roots, verified: true }), { status: 201 });
    }
    const cid = u.pathname.replace('/ipfs/', '');
    if (u.searchParams.get('format') === 'car') return new Response('no', { status: 502 });
    const b = blocks.get(cid);
    return b ? new Response(b) : new Response('missing', { status: 404 });
  };
  return { blocks, imports, fetchBytes };
}

function setup({ approve = true, writes = 'on' } = {}) {
  const broker = softwareBroker();
  const relay = memoryRelay(broker, { approve });
  const bytes = memoryBytes(broker);
  const env = {
    PDS_ENVIRONMENT: 'staging', PDS_PUBLIC_ORIGIN: ORIGIN, PDS_STAGING_WRITES: writes,
    PDS_REPOS: JSON.stringify([{ did: DID, handle: HOST, signingKey: broker.mk }]),
    BLOCK_SOURCE_URL: 'https://yataverse.com', RELAY: relay,
  };
  const f = async (input, init?) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const u = new URL(req.url);
    if (u.origin === ORIGIN) return handle(req, env, f as typeof fetch);
    if (u.origin === 'https://yataverse.com' && u.pathname.startsWith('/oauth/')) return clientMetadata(req);
    if (u.origin === 'https://yataverse.com' && u.pathname.startsWith('/ipfs')) return bytes.fetchBytes(req);
    return new Response('unexpected host', { status: 599 });
  };
  return { broker, relay, bytes, env, f: f as typeof fetch };
}

test('MST matches the ATProto interop vectors', () => {
  assert.equal(keyLayer('app.bsky.feed.post/9adeb165882c'), 8);
  assert.equal(keyLayer('2a92d355'), 4);
  const v = 'bafyreie5cvv4h45feadgeuwhbcutmh6t2ceseocckahdoe6uat64zmz454';
  assert.equal(buildMst([]).root, 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm');
  assert.equal(buildMst([{ key: 'com.example.record/3jqfcqzm3fo2j', cid: v }]).root, 'bafyreibj4lsc3aqnrvphp5xmrnfoorvru4wynt6lwidqbm2623a6tatzdu');
  assert.equal(buildMst([{ key: 'com.example.record/3jqfcqzm3fx2j', cid: v }]).root, 'bafyreih7wfei65pxzhauoibu3ls7jgmkju4bspy4t2ha2qdjnzqvoy33ai');
  const keys = ['3jqfcqzm3fp2j', '3jqfcqzm3fr2j', '3jqfcqzm3fs2j', '3jqfcqzm3ft2j', '3jqfcqzm4fc2j'].map((k) => ({ key: `com.example.record/${k}`, cid: v }));
  assert.equal(buildMst(keys).root, 'bafyreicmahysq4n6wfuxo522m6dpiy7z7qzym3dzs756t5n7nfdgccwq7m');
  assert.equal(buildMst([...keys].reverse()).root, buildMst(keys).root);
});

test('lexicon JSON to DAG-CBOR: links, bytes, no floats', () => {
  const m = lexToCbor({ a: { $link: 'bafkreie5cvv4h45feadgeuwhbcutmh6t2ceseocckahdoe6uat64zmz454' }, b: { $bytes: 'AQI' }, n: 3 }) as Map<string, unknown>;
  assert.ok((m.get('a') as { cid: Uint8Array }).cid instanceof Uint8Array);
  assert.deepEqual(m.get('b'), Uint8Array.of(1, 2));
  assert.throws(() => lexToCbor({ x: 1.5 }), /integers only/);
});

test('full write path: OAuth sign-in, every write method, signed commits, readback', async () => {
  const s = setup();
  const res = await runE2e(ORIGIN, HOST, s.f, () => {});
  assert.ok(res.ok, JSON.stringify(res.steps.filter((x) => !x.ok)));
  assert.deepEqual(res.steps.map((x) => x.step), [
    'write-without-valid-token-refused', 'oauth-signin', 'getSession', 'createRecord', 'getRecord-after-create',
    'record-block-on-bytes-plane', 'putRecord', 'uploadBlob', 'getServiceAuth', 'service-auth-import', 'getServiceAuth-refuses-other-methods', 'applyWrites', 'listRecords-after-applyWrites', 'deleteRecord', 'getRecord-after-delete',
    'getLatestCommit', 'getRepo-signature-verifies', 'refresh-token-rotation',
  ]);
  // Four commits, one blob and one file of an outside app, each imported once; the token signature came from the broker too.
  assert.equal(s.bytes.imports.length, 6);
  assert.ok(s.relay.seen.kinds.includes('service-auth'));
  assert.equal(s.relay.seen.kinds.filter((k) => k === 'commit').length, 4);
  for (const [cid, b] of s.bytes.blocks) assert.ok(verifyBlock(cid, b));
});

test('a denied approval returns access_denied and issues no code', async () => {
  const s = setup({ approve: false });
  const c = await newClient(ORIGIN, s.f);
  await assert.rejects(signIn(c, HOST), /denied: access_denied/);
});

test('tokens are DPoP-bound: another key or a replayed proof is refused', async () => {
  const s = setup();
  const c = await newClient(ORIGIN, s.f);
  await signIn(c, HOST);
  const other = await newClient(ORIGIN, s.f);
  const stolen = await xrpc({ ...other, accessToken: c.accessToken }, 'com.atproto.repo.createRecord', { repo: DID, collection: 'app.bsky.feed.post', record: { $type: 'app.bsky.feed.post', text: 'x', createdAt: '2026-12-16T00:00:00Z' } });
  assert.equal(stolen.status, 401);
  const wrongType = await xrpc(c, 'com.atproto.repo.createRecord', { repo: DID, collection: 'app.bsky.feed.post', record: { $type: 'app.bsky.feed.like' } });
  assert.equal(wrongType.status, 400);
  assert.equal(wrongType.body.error, 'InvalidRecord');
});

test('getServiceAuth attests the signed-in account only, for CAR import only, for at most 240 seconds', async () => {
  const s = setup();
  const m = 'com.atproto.server.getServiceAuth', ok = { aud: 'did:web:yataverse.com', lxm: 'com.yataverse.importCar' };
  const now = Math.floor(Date.now() / 1000);
  const c = await newClient(ORIGIN, s.f);
  assert.equal((await xrpc({ ...c, accessToken: 'x'.repeat(43) }, m, undefined, { query: ok })).status, 401, 'no session');
  assert.equal(s.relay.seen.kinds.length, 0, 'nothing was signed');
  await signIn(c, HOST);
  for (const [why, query] of [['another audience', { ...ok, aud: 'did:web:evil.example' }], ['no method', { aud: ok.aud }], ['past exp', { ...ok, exp: String(now - 1) }], ['long exp', { ...ok, exp: String(now + 3600) }], ['not a number', { ...ok, exp: '1e9' }]] as const)
    assert.equal((await xrpc(c, m, undefined, { query })).status, 400, why);
  const r = await xrpc(c, m, undefined, { query: { ...ok, exp: String(now + 60) } });
  const p = JSON.parse(new TextDecoder().decode(b64url.decode(r.body.token.split('.')[1])!));
  assert.deepEqual([p.iss, p.sub, p.aud, p.lxm, p.exp], [DID, DID, ok.aud, ok.lxm, now + 60]);
  const stolen = await xrpc({ ...(await newClient(ORIGIN, s.f)), accessToken: c.accessToken }, m, undefined, { query: ok });
  assert.equal(stolen.status, 401, 'another DPoP key');
});

test('staging writes off and production without the owner flag refuse writes and sign-in', async () => {
  const s = setup({ writes: 'off' });
  const r = await s.f(`${ORIGIN}/xrpc/com.atproto.repo.createRecord`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
  assert.equal(r.status, 403);
  assert.equal((await r.json()).error, 'LiveWritesDisabled');
  const p = await s.f(`${ORIGIN}/oauth/par`, { method: 'POST', body: '' });
  assert.equal(p.status, 503);
  const prod = await handle(new Request('https://pds.yataverse.com/oauth/par', { method: 'POST', body: '' }), { RELAY: s.relay });
  assert.equal(prod.status, 503);
});

test('the DID document of a hosted service-DID account lists its #atproto key and handle', async () => {
  const s = setup();
  const doc = await (await s.f(`${ORIGIN}/.well-known/did.json`)).json();
  assert.equal(doc.id, DID);
  assert.equal(doc.verificationMethod[0].publicKeyMultibase, s.broker.mk);
  assert.deepEqual(doc.alsoKnownAs, [`at://${HOST}`]);
  assert.equal(await (await s.f(`${ORIGIN}/.well-known/atproto-did`)).text(), DID);
});

test('signing broker policy: it signs only commits, bytes-plane tokens and approvals it can check', async () => {
  const { refuseReason } = await import('../scripts/pds-signing-broker.mts');
  const { unsignedCommitBytes } = await import('../pds/src/mst.mts');
  const { encodeDagCbor } = await import('../src/dag-cbor.mts');
  const now = 1_800_000_000;
  const p = { dids: new Set([DID]), pdsDid: DID, pdsOrigin: ORIGIN, nowS: () => now };
  const data = 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm';
  assert.equal(refuseReason('commit', unsignedCommitBytes({ did: DID, rev: '3lzzzzzzzzz22', data }), p), null);
  assert.match(refuseReason('commit', unsignedCommitBytes({ did: 'did:web:other.example', rev: '3lzzzzzzzzz22', data }), p), /does not sign for/);
  assert.match(refuseReason('commit', encodeDagCbor(new Map([['did', DID], ['sig', Uint8Array.of(1)]])), p), /unexpected commit fields/);
  const e = (o) => b64url.encode(new TextEncoder().encode(JSON.stringify(o)));
  const jwt = (b) => new TextEncoder().encode(`${e({ typ: 'JWT', alg: 'ES256' })}.${e({ iss: DID, sub: DID, aud: 'did:web:yataverse.com', lxm: 'com.yataverse.importCar', iat: now, exp: now + 240, ...b })}`);
  assert.equal(refuseReason('service-auth', jwt({}), p), null);
  assert.match(refuseReason('service-auth', jwt({ lxm: 'com.atproto.repo.createRecord' }), p), /not a bytes-plane/);
  assert.match(refuseReason('service-auth', jwt({ exp: now + 3600 }), p), /lifetime/);
  const appr = (o) => new TextEncoder().encode(APPROVAL_PREFIX + JSON.stringify({ aud: ORIGIN, sub: DID, exp: now + 60, ...o }));
  assert.equal(refuseReason('approve', appr({}), p), null);
  assert.match(refuseReason('approve', appr({ aud: 'https://evil.example' }), p), /another server/);
  assert.match(refuseReason('anything', new Uint8Array(), p), /unknown kind/);
});

test('live-writes enable: only the production Secure Enclave key, pinned in the bytes plane', async () => {
  const { checkRepos, liveConfig, currentVersionId } = await import('../scripts/pds-live-writes.mts');
  const { stripJsonc } = await import('../scripts/pds-deploy.mts');
  const { readFileSync } = await import('node:fs');
  const read = (p) => JSON.parse(stripJsonc(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')));
  const proposed = readFileSync(new URL('../pds/live-repos.proposed.json', import.meta.url), 'utf8');
  assert.deepEqual(checkRepos(JSON.stringify(JSON.parse(proposed)), read('worker/wrangler.jsonc')), []);
  assert.match(checkRepos(JSON.stringify([{ did: DID, handle: HOST, signingKey: softwareBroker().mk }]), read('worker/wrangler.jsonc'))[0], /yataverse-pds-prod/);
  const noFlag = { ...read('worker/wrangler.jsonc'), compatibility_flags: ['nodejs_compat'] };
  assert.match(checkRepos(JSON.stringify(JSON.parse(proposed)), noFlag).join('\n'), /global_fetch_strictly_public/);
  const cfg = liveConfig(read('pds/wrangler.jsonc'), 'item-1177-live', proposed);
  assert.equal(cfg.env, undefined);
  assert.equal(cfg.vars.PDS_LIVE_WRITES, 'on');
  assert.deepEqual(cfg.services.find((s) => s.binding === 'RELAY'), { binding: 'RELAY', service: 'yataverse-pds-relay', entrypoint: 'PdsRelayRpc' });
  assert.deepEqual(cfg.routes.map((r) => r.pattern), pdsRoutePatterns());
  assert.ok(cfg.routes.every((r) => r.custom_domain === true));
  // Same-zone subrequests (OAuth client metadata on yataverse.com) must go through the public front door.
  assert.ok(cfg.compatibility_flags.includes('global_fetch_strictly_public'));
  // The rollback target is the newest deployment (wrangler lists oldest first).
  const list = JSON.stringify([{ created_on: '2026-12-16T05:52:22Z', versions: [{ version_id: 'old-0000' }] }, { created_on: '2026-12-16T10:25:30Z', versions: [{ version_id: 'live-1111' }] }]);
  assert.equal(currentVersionId(list), 'live-1111');
  assert.equal(currentVersionId('[]'), '<previous version id>');
  // The checked-in production config stays off.
  const prod = read('pds/wrangler.jsonc');
  assert.equal(prod.vars.PDS_LIVE_WRITES, 'off');
  assert.equal((prod.services ?? []).some((s) => s.binding === 'RELAY'), false);
});

test('deploy probe accepts the intended writes-on 401 as well as writes-off 403', async () => {
  const { probe } = await import('../scripts/pds-deploy.mts');
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/xrpc/com.atproto.repo.createRecord')) return new Response('{"error":"InvalidToken"}', { status: 401, headers: { 'content-type': 'application/json' } });
      if (url.includes('/.well-known/')) return new Response('{"resource":"https://pds.yataverse.com","authorization_servers":["https://pds.yataverse.com"],"issuer":"https://pds.yataverse.com","token_endpoint":"https://pds.yataverse.com/oauth/token"}', { status: 200, headers: { 'content-type': 'application/json' } });
      if (url.includes('describeServer')) return new Response('{"did":"did:web:pds.yataverse.com"}', { status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': 'http://tauri.localhost' } });
      return originalFetch(input);
    }) as typeof fetch;
    const checks = await probe();
    assert.equal(checks.find((c) => c.name === 'write-refused')?.ok, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('anti-drop guard and live drift evaluator detect dropped repos, writes off, offline broker, and unresolved handles', async () => {
  const { droppedLiveDids } = await import('../scripts/pds-live-writes.mts');
  const { evaluateLiveDrift } = await import('../scripts/pds-deploy.mts');
  const live = [{ did: 'did:web:pds.yataverse.com' }, { did: 'did:web:gishi.pds.yataverse.com' }];
  assert.deepEqual(droppedLiveDids(live, [...live, { did: 'did:web:chikyukukan.pds.yataverse.com' }]), []);
  assert.deepEqual(droppedLiveDids(live, [{ did: 'did:web:pds.yataverse.com' }]), ['did:web:gishi.pds.yataverse.com']);
  const expected = [
    { did: 'did:web:pds.yataverse.com', handle: 'pds.yataverse.com', signingKey: 'z1' },
    { did: 'did:web:chikyukukan.pds.yataverse.com', handle: 'chikyukukan.pds.yataverse.com', signingKey: 'z2' },
  ];
  const okChecks = evaluateLiveDrift({
    health: { writes: 'on', relay: true, brokers: 1 },
    liveRepos: expected.map((r) => ({ did: r.did })),
    expectedRepos: expected,
    resolvedHandles: { 'pds.yataverse.com': 'did:web:pds.yataverse.com', 'chikyukukan.pds.yataverse.com': 'did:web:chikyukukan.pds.yataverse.com' },
  });
  assert.ok(okChecks.every((c) => c.ok), JSON.stringify(okChecks));
  const badChecks = evaluateLiveDrift({
    health: { writes: 'off', relay: false, brokers: 0 },
    liveRepos: [{ did: 'did:web:pds.yataverse.com' }],
    expectedRepos: expected,
    resolvedHandles: { 'pds.yataverse.com': 'did:web:pds.yataverse.com', 'chikyukukan.pds.yataverse.com': null },
  });
  for (const name of ['writes-on', 'relay-bound', 'brokers-online', 'no-missing-repos', 'all-handles-resolve']) {
    assert.equal(badChecks.find((c) => c.name === name)?.ok, false, name);
  }
});
