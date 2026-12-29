// Bot accounts on the PDS (codex:itonami-aozora-activity-report): the bot host serves the
// account's did:web document and handle only; the account signs its own write requests
// (account-key JWT); its commits are signed by its key and CAR imports are attested by the
// service key the bytes plane pins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { p256 } from '@noble/curves/p256';
import { sha256 } from '@noble/hashes/sha2.js';
import { handle } from '../pds/src/index.mts';
import { b64url, multikeyToP256, p256Multikey, toLowS, verifyP256 } from '../pds/src/keys.mts';
import { decodeDagCbor } from '../src/dag-cbor.mts';
import { parseCar } from '../src/car.mts';
import { accountKeyJwtInput, disclosureErrors, linkFacets, postRecord, profileRecord } from '../scripts/pds-bot-post.mts';
import { PDS_BOT_ACCOUNTS, KEY_CUSTODY, expectedLiveRepos, pdsRoutePatterns, botRepoEntries } from '../pds/src/ontology.mts';
import { configChecks, stripJsonc } from '../scripts/pds-deploy.mts';
import { readFileSync } from 'node:fs';

const ORIGIN = 'https://s.example.workers.dev';
const HOST = 's.example.workers.dev';
const SVC = `did:web:${HOST}`;
const BOT_HOST = `gishi.${HOST}`;
const BOT = `did:web:${BOT_HOST}`;

function key() {
  const sk = p256.utils.randomPrivateKey();
  return { mk: p256Multikey(p256.getPublicKey(sk, true)), sign: (m: Uint8Array) => p256.sign(sha256(m), sk, { lowS: false }).toCompactRawBytes() };
}

function setup(over: Record<string, string> = {}) {
  const svc = key(), bot = key();
  const keys = new Map([[svc.mk, svc], [bot.mk, bot]]);
  const kv = new Map(), heads = new Map();
  const signed: { mk: string; kind: string; msg: Uint8Array }[] = [];
  const relay = {
    async put(k, v, ttl) { kv.set(k, { v, exp: Date.now() + ttl }); },
    async read(k) { const e = kv.get(k); return e && e.exp > Date.now() ? e.v : null; },
    async sign(mk, kind, msgB64) { const k = keys.get(mk); assert.ok(k, 'key pinned'); const msg = b64url.decode(msgB64)!; signed.push({ mk, kind, msg }); return b64url.encode(toLowS(k.sign(msg))); },
    async getHead(did) { return heads.get(did) ?? null; },
    async casHead(did, expected, next) { if ((heads.get(did)?.head ?? null) !== expected) return { ok: false }; heads.set(did, next); return { ok: true, current: next.head }; },
  };
  const blocks = new Map<string, Uint8Array>();
  const imports: { iss: string; sub: string }[] = [];
  const env = {
    PDS_ENVIRONMENT: 'staging', PDS_PUBLIC_ORIGIN: ORIGIN, PDS_STAGING_WRITES: 'on',
    PDS_REPOS: JSON.stringify([{ did: SVC, handle: HOST, signingKey: svc.mk }, { did: BOT, handle: BOT_HOST, signingKey: bot.mk }]),
    PDS_ACCOUNT_KEY_AUTH_DIDS: BOT, BLOCK_SOURCE_URL: 'https://yataverse.com', RELAY: relay, ...over,
  };
  const f = (async (input, init?) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const u = new URL(req.url);
    if (u.hostname === HOST || u.hostname.endsWith(`.${HOST}`)) return handle(req, env, f);
    if (u.origin === 'https://yataverse.com' && req.method === 'POST') {
      const [h, p, s] = String(req.headers.get('authorization')).replace('Bearer ', '').split('.');
      const c = JSON.parse(new TextDecoder().decode(b64url.decode(p)!));
      // The bytes plane pins the service key: the attestation must verify under it.
      if (c.iss !== SVC || !verifyP256(multikeyToP256(svc.mk)!, new TextEncoder().encode(`${h}.${p}`), b64url.decode(s)!)) return new Response('{"error":"bad"}', { status: 401 });
      imports.push({ iss: c.iss, sub: c.sub });
      for (const b of parseCar(new Uint8Array(await req.arrayBuffer())).blocks) blocks.set(b.cid, b.bytes);
      return new Response('{"verified":true}', { status: 201 });
    }
    if (u.origin === 'https://yataverse.com') { const b = blocks.get(u.pathname.replace('/ipfs/', '')); return b && u.searchParams.get('format') !== 'car' ? new Response(b) : new Response('', { status: 404 }); }
    return new Response('unexpected', { status: 599 });
  }) as typeof fetch;
  const jwt = (lxm: string, o: Record<string, unknown> = {}, k = bot) => {
    const input = accountKeyJwtInput({ iss: BOT, aud: SVC, lxm, ...o } as never);
    return `Bearer ${input}.${b64url.encode(toLowS(k.sign(new TextEncoder().encode(input))))}`;
  };
  const call = (method: string, body: unknown, auth: string) => f(`${ORIGIN}/xrpc/${method}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: auth }, body: JSON.stringify(body) });
  return { svc, bot, env, f, jwt, call, signed, imports };
}

test('bot host: did.json and atproto-did of the account, nothing else', async () => {
  const s = setup();
  const d = await (await s.f(`https://${BOT_HOST}/.well-known/did.json`)).json();
  assert.equal(d.id, BOT);
  assert.deepEqual(d.alsoKnownAs, [`at://${BOT_HOST}`]);
  assert.equal(d.verificationMethod[0].publicKeyMultibase, s.bot.mk);
  assert.deepEqual(d.service, [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: ORIGIN }]);
  assert.equal((await (await s.f(`https://${BOT_HOST}/.well-known/atproto-did`)).text()), BOT);
  assert.equal((await s.f(`https://${BOT_HOST}/xrpc/com.atproto.server.describeServer`)).status, 404);
  assert.equal((await s.f(`https://other.${HOST}/.well-known/did.json`)).status, 404);
  assert.equal((await s.f(`https://${BOT_HOST}/.well-known/did.json`, { method: 'POST' })).status, 405);
  const rh = await (await s.f(`${ORIGIN}/xrpc/com.atproto.identity.resolveHandle?handle=${BOT_HOST}`)).json();
  assert.equal(rh.did, BOT);
});

test('account-key write: post, readback, delete; commit by the bot key, import attested by the service key', async () => {
  const s = setup();
  const text = '技師より: テスト投稿です。https://github.com/network-awai/app-itonami-yataverse/pull/423';
  const r = await s.call('com.atproto.repo.createRecord', { repo: BOT, collection: 'app.bsky.feed.post', record: postRecord(text, '2026-12-16T12:00:00.000Z') }, s.jwt('com.atproto.repo.createRecord'));
  const out = await r.json();
  assert.equal(r.status, 200, JSON.stringify(out));
  assert.match(out.uri, new RegExp(`^at://${BOT}/app.bsky.feed.post/[a-z2-7]{13}$`));
  assert.deepEqual(s.signed.map((x) => [x.kind, x.mk === s.bot.mk ? 'bot' : 'svc']), [['commit', 'bot'], ['service-auth', 'svc']]);
  assert.deepEqual(s.imports, [{ iss: SVC, sub: BOT }]);
  const commit = decodeDagCbor(s.signed[0].msg).value as Map<string, unknown>;
  assert.equal(commit.get('did'), BOT);
  const list = await (await s.f(`${ORIGIN}/xrpc/com.atproto.repo.listRecords?repo=${BOT}&collection=app.bsky.feed.post`)).json();
  assert.equal(list.records.length, 1);
  assert.equal(list.records[0].value.text, text);
  assert.deepEqual(list.records[0].value.facets, linkFacets(text));
  const rkey = out.uri.split('/').pop();
  const del = await s.call('com.atproto.repo.deleteRecord', { repo: BOT, collection: 'app.bsky.feed.post', rkey }, s.jwt('com.atproto.repo.deleteRecord'));
  assert.equal(del.status, 200);
  const after = await (await s.f(`${ORIGIN}/xrpc/com.atproto.repo.listRecords?repo=${BOT}&collection=app.bsky.feed.post`)).json();
  assert.equal(after.records.length, 0);
});

test('account-key auth refuses replays, other methods, collections, accounts, keys and lifetimes', async () => {
  const s = setup();
  const rec = { repo: BOT, collection: 'app.bsky.feed.post', record: postRecord('技師より: 再送テスト') };
  const once = s.jwt('com.atproto.repo.createRecord');
  assert.equal((await s.call('com.atproto.repo.createRecord', rec, once)).status, 200);
  assert.equal((await s.call('com.atproto.repo.createRecord', rec, once)).status, 401, 'replay');
  assert.equal((await s.call('com.atproto.repo.createRecord', rec, s.jwt('com.atproto.repo.deleteRecord'))).status, 403, 'lxm');
  assert.equal((await s.call('com.atproto.repo.applyWrites', { repo: BOT, writes: [] }, s.jwt('com.atproto.repo.applyWrites'))).status, 403, 'method');
  assert.equal((await s.call('com.atproto.repo.createRecord', { ...rec, collection: 'app.bsky.graph.follow', record: { $type: 'app.bsky.graph.follow' } }, s.jwt('com.atproto.repo.createRecord'))).status, 403, 'collection');
  assert.equal((await s.call('com.atproto.repo.createRecord', rec, s.jwt('com.atproto.repo.createRecord', {}, s.svc))).status, 401, 'other key');
  assert.equal((await s.call('com.atproto.repo.createRecord', rec, s.jwt('com.atproto.repo.createRecord', { lifetimeS: 600 }))).status, 401, 'lifetime');
  assert.equal((await s.call('com.atproto.repo.createRecord', rec, s.jwt('com.atproto.repo.createRecord', { nowS: Math.floor(Date.now() / 1000) - 300 }))).status, 401, 'expired');
  assert.equal((await s.call('com.atproto.repo.createRecord', rec, s.jwt('com.atproto.repo.createRecord', { aud: 'did:web:pds.example' }))).status, 401, 'aud');
  assert.equal((await s.call('com.atproto.repo.createRecord', { ...rec, repo: SVC }, s.jwt('com.atproto.repo.createRecord'))).status, 403, 'other repo');
  const off = setup({ PDS_ACCOUNT_KEY_AUTH_DIDS: '' });
  assert.equal((await off.call('com.atproto.repo.createRecord', rec, off.jwt('com.atproto.repo.createRecord'))).status, 403, 'not listed');
  const closed = setup({ PDS_STAGING_WRITES: 'off' });
  assert.equal((await closed.call('com.atproto.repo.createRecord', rec, closed.jwt('com.atproto.repo.createRecord'))).status, 403, 'writes off');
});

test('PdsBotAccount drives repos, routes, relay pins and key auth in the checked-in config', () => {
  const read = (p: string) => JSON.parse(stripJsonc(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')));
  const pds = read('pds/wrangler.jsonc'), relay = read('pds-relay/wrangler.jsonc');
  const proposed = JSON.parse(readFileSync(new URL('../pds/live-repos.proposed.json', import.meta.url), 'utf8'));
  for (const e of botRepoEntries()) assert.deepEqual(proposed.find((r) => r.did === e.did), e);
  assert.deepEqual(proposed, expectedLiveRepos());
  assert.deepEqual(JSON.parse(pds.vars.PDS_REPOS), expectedLiveRepos());
  assert.deepEqual(pds.routes.map((r) => r.pattern), pdsRoutePatterns());
  assert.ok(configChecks(pds).every((c) => c.ok), JSON.stringify(configChecks(pds).filter((c) => !c.ok)));
  assert.equal(configChecks({ ...pds, vars: { ...pds.vars, PDS_REPOS: '[]' } }).find((c) => c.name === 'repos-match-ontology-and-proposed')?.ok, false);
  for (const b of PDS_BOT_ACCOUNTS) {
    assert.match(b.botLabel, /^[a-z]{3,24}$/);
    assert.ok(String(relay.vars.SIGNER_KEYS).includes(b.publicKeyMultibase));
    const k = KEY_CUSTODY.find((x) => x.keyRef === b.keyRef)!;
    assert.equal(k.keystore, 'secure-enclave');
    assert.equal(k.host, '21mbp');
  }
  for (const label of ['gishi', 'honne', 'dokushinjutsu', 'hyoka', 'chikyukukan', 'angoshisan', 'mangaka']) {
    const b = PDS_BOT_ACCOUNTS.find((x) => x.botLabel === label);
    assert.ok(b, `${label} bot account is registered`);
    assert.equal(b!.handle, `${label}.pds.yataverse.com`);
    assert.match(b!.publicKeyFingerprint, /^[0-9a-f]{64}$/);
    assert.equal(b!.publicKeyMultibase.length, 49);
  }
});

test('every bot account says that it is a bot, who runs it and where to ask for a correction (AWAI-4024)', () => {
  for (const b of PDS_BOT_ACCOUNTS) {
    const r = profileRecord(b);
    assert.deepEqual([b.botLabel, disclosureErrors(r)], [b.botLabel, []]);
    assert.equal(r.displayName, b.displayName);
    assert.deepEqual(r.labels.values, [{ val: 'bot' }]);
  }
  assert.throws(() => profileRecord({ botLabel: 'new-bot', displayName: 'New' }), /no text for this bot/);
  assert.deepEqual(disclosureErrors({ description: '設計判断の根拠とスコアを公開します。' }), ['does not say that it is a bot', 'names no operator', 'has no place to ask for a correction']);
  assert.deepEqual(disclosureErrors({ description: 'awai.network の bot です。https://example.org a@example.org' }), ['contains an e-mail address']);
  assert.ok(disclosureErrors(undefined).length === 3);
});
