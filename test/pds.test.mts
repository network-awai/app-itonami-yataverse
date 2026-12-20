// yataverse-pds (pds/): Aozora PDS on pds.yataverse.com — reads, OAuth metadata, CORS, write gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeDagCbor } from '../src/dag-cbor.mts';
import { cidFor, cidToBytes, CODEC_DAG_CBOR } from '../src/cid.mts';
import { encodeCarV1, parseCar } from '../src/car.mts';
import { handle } from '../pds/src/index.mts';
import { DEFAULT_PDS_TARGET, applySetPdsLiveWrites, deployedTarget, liveWriteGate } from '../pds/src/ontology.mts';
import { lexJson } from '../pds/src/repo.mts';
import worker from '../worker/src/index.mts';
import { readFileSync } from 'node:fs';
import { configChecks, stripJsonc } from '../scripts/pds-deploy.mts';

const DID = 'did:plc:abcdefghijklmnopqrstuvwx';
const enc = new TextEncoder();
const link = (cid) => ({ cid: cidToBytes(cid) });

function block(value) {
  const bytes = encodeDagCbor(value);
  return { cid: cidFor(bytes, CODEC_DAG_CBOR), bytes };
}

// A small repository: three records under one MST root plus a right subtree, and a commit.
function makeRepo() {
  const blocks = new Map();
  const put = (v) => { const b = block(v); blocks.set(b.cid, b.bytes); return b.cid; };
  const r1 = put(new Map([['$type', 'app.bsky.feed.post'], ['text', 'hello'], ['createdAt', '2026-12-16T00:00:00.000Z']]));
  const r2 = put(new Map([['$type', 'app.bsky.feed.post'], ['text', 'world'], ['n', 7n], ['raw', Uint8Array.of(1, 2, 3)]]));
  const r3 = put(new Map([['$type', 'app.bsky.actor.profile'], ['displayName', 'Aozora']]));
  const sub = put(new Map([['e', [new Map([['k', enc.encode('app.bsky.feed.post/3kz')], ['p', 0n], ['t', null], ['v', link(r2)]])]], ['l', null]]));
  // Keys: app.bsky.actor.profile/self, app.bsky.feed.post/3ka (+ right subtree 3kz).
  const k1 = 'app.bsky.actor.profile/self';
  const k2 = 'app.bsky.feed.post/3ka';
  let p = 0; while (k1[p] === k2[p]) p++;
  const root = put(new Map([['e', [
    new Map([['k', enc.encode(k1)], ['p', 0n], ['t', null], ['v', link(r3)]]),
    new Map([['k', enc.encode(k2.slice(p))], ['p', BigInt(p)], ['t', link(sub)], ['v', link(r1)]]),
  ]], ['l', null]]));
  const commit = put(new Map([['did', DID], ['rev', '3kzrev'], ['sig', Uint8Array.of(0)], ['data', link(root)], ['prev', null], ['version', 3n]]));
  return { blocks, commit, r1, r2, r3 };
}

function upstream(repo, { car = true } = {}) {
  const calls = [];
  const f = async (url) => {
    const u = new URL(String(url));
    calls.push(u.pathname + u.search);
    const cid = u.pathname.replace('/ipfs/', '');
    if (u.searchParams.get('format') === 'car') {
      if (!car) return new Response('no', { status: 502 });
      return new Response(encodeCarV1([cid], [...repo.blocks].map(([c, bytes]) => ({ cid: c, bytes }))));
    }
    const b = repo.blocks.get(cid);
    return b ? new Response(b) : new Response('missing', { status: 404 });
  };
  return { f, calls };
}

const envFor = (repo, extra = {}) => ({ PDS_REPOS: JSON.stringify([{ did: DID, handle: 'awai.aozora.app', head: repo.commit }]), BLOCK_SOURCE_URL: 'https://yataverse.test', ...extra });
const get = (path, headers = {}) => new Request(`https://pds.yataverse.com${path}`, { headers });

test('describeServer names did:web:pds.yataverse.com, and its did.json names this PDS', async () => {
  const res = await handle(get('/xrpc/com.atproto.server.describeServer'), {});
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.did, 'did:web:pds.yataverse.com');
  assert.equal(body.inviteCodeRequired, true);
  const doc = await handle(get('/.well-known/did.json', { origin: 'http://tauri.localhost' }), {});
  assert.equal(doc.headers.get('access-control-allow-origin'), 'http://tauri.localhost');
  const d = await doc.json();
  assert.equal(d.id, 'did:web:pds.yataverse.com');
  assert.deepEqual(d.service, [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'https://pds.yataverse.com' }]);
  assert.equal(d.verificationMethod, undefined);
});

test('OAuth metadata keeps the auth server on the PDS origin', async () => {
  const pr = await (await handle(get('/.well-known/oauth-protected-resource'), {})).json();
  assert.equal(pr.resource, 'https://pds.yataverse.com');
  assert.deepEqual(pr.authorization_servers, ['https://pds.yataverse.com']);
  const as = await (await handle(get('/.well-known/oauth-authorization-server'), {})).json();
  assert.equal(as.issuer, 'https://pds.yataverse.com');
  for (const k of ['authorization_endpoint', 'token_endpoint', 'pushed_authorization_request_endpoint', 'revocation_endpoint']) {
    assert.ok(as[k].startsWith('https://pds.yataverse.com/oauth/'), k);
  }
  assert.ok(as.code_challenge_methods_supported.includes('S256'));
  assert.equal(as.authorization_response_iss_parameter_supported, true);
  // No grants: no sessions or credentials are issued.
  for (const p of ['/oauth/par', '/oauth/token', '/oauth/authorize']) {
    const r = await handle(new Request(`https://pds.yataverse.com${p}`, { method: 'POST' }), {});
    assert.equal(r.status, 503, p);
    assert.equal((await r.json()).error, 'temporarily_unavailable');
  }
});

test('CORS answers only the Aozora origins, never with credentials', async () => {
  const ok = await handle(get('/xrpc/com.atproto.server.describeServer', { origin: 'http://tauri.localhost' }), {});
  assert.equal(ok.headers.get('access-control-allow-origin'), 'http://tauri.localhost');
  assert.equal(ok.headers.get('access-control-allow-credentials'), null);
  for (const o of ['https://aozora.app', 'tauri://localhost', 'https://tauri.localhost']) {
    const r = await handle(get('/.well-known/oauth-protected-resource', { origin: o }), {});
    assert.equal(r.headers.get('access-control-allow-origin'), o);
  }
  const no = await handle(get('/xrpc/com.atproto.server.describeServer', { origin: 'https://evil.example' }), {});
  assert.equal(no.headers.get('access-control-allow-origin'), null);
  const pre = await handle(new Request('https://pds.yataverse.com/xrpc/com.atproto.repo.getRecord', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }), {});
  assert.equal(pre.status, 403);
  const pre2 = await handle(new Request('https://pds.yataverse.com/xrpc/com.atproto.repo.getRecord', { method: 'OPTIONS', headers: { origin: 'https://aozora.app' } }), {});
  assert.equal(pre2.status, 204);
  assert.equal(pre2.headers.get('access-control-allow-origin'), 'https://aozora.app');
});

test('writes are refused: off by default, requiresOwner', async () => {
  for (const m of ['com.atproto.repo.createRecord', 'com.atproto.repo.putRecord', 'com.atproto.repo.applyWrites', 'com.atproto.server.createSession', 'com.atproto.server.createAccount']) {
    const r = await handle(new Request(`https://pds.yataverse.com/xrpc/${m}`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } }), {});
    assert.equal(r.status, 403, m);
    const b = await r.json();
    assert.equal(b.error, 'LiveWritesDisabled');
    assert.equal(b.requiresOwner, true);
  }
  // Flag on without an owner decision is still off; on with one opens the gate, and without a
  // signing relay bound the write path answers 503 WritePathNotProvisioned.
  assert.equal(liveWriteGate({ PDS_LIVE_WRITES: 'on' }).error, 'LiveWritesDisabled');
  assert.equal(liveWriteGate({ PDS_LIVE_WRITES: 'on', PDS_LIVE_WRITES_OWNER_DECISION: 'item-9999' }), null);
  const unbound = await handle(new Request('https://pds.yataverse.com/xrpc/com.atproto.repo.createRecord', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } }), { PDS_LIVE_WRITES: 'on', PDS_LIVE_WRITES_OWNER_DECISION: 'item-9999' });
  assert.equal(unbound.status, 503);
  assert.equal((await unbound.json()).error, 'WritePathNotProvisioned');
  // Staging writes are separate and never apply to pds.yataverse.com.
  assert.equal(liveWriteGate({ PDS_ENVIRONMENT: 'staging', PDS_PUBLIC_ORIGIN: 'https://pds.yataverse.com', PDS_STAGING_WRITES: 'on' }).error, 'LiveWritesDisabled');
  assert.equal(liveWriteGate({ PDS_ENVIRONMENT: 'staging', PDS_PUBLIC_ORIGIN: 'https://s.example.workers.dev', PDS_STAGING_WRITES: 'on' }), null);
  assert.equal(liveWriteGate({ PDS_ENVIRONMENT: 'staging', PDS_PUBLIC_ORIGIN: 'https://s.example.workers.dev' }).error, 'LiveWritesDisabled');
  const bad = await handle(new Request('https://pds.yataverse.com/xrpc/com.atproto.repo.createRecord', { method: 'POST', headers: { origin: 'https://evil.example' } }), {});
  assert.equal(bad.status, 403);
  assert.equal((await bad.json()).error, 'OriginNotAllowed');
});

test('ontology: set-pds-live-writes VALIDATE_ONLY -> VALIDATE_AND_EXECUTE, owner only for on', () => {
  const t = { ...DEFAULT_PDS_TARGET };
  assert.equal(t.liveWritesEnabled, false);
  assert.equal(t.liveWritesRequiresOwner, true);
  assert.equal(t.authServerOrigin, t.pdsOrigin);
  const on = { target: t.targetId, liveWritesEnabled: true, ownerDecisionRef: 'item-1164' };
  const agent = applySetPdsLiveWrites(t, on, { mode: 'VALIDATE_AND_EXECUTE', actor: { kind: 'agent', id: 'codex' } });
  assert.equal(agent.validation.result, 'INVALID');
  assert.equal(agent.validation.requiresOwner, true);
  assert.equal(agent.edits, undefined);
  const v = applySetPdsLiveWrites(t, on, { mode: 'VALIDATE_ONLY', actor: { kind: 'owner', id: 'owner' } });
  assert.equal(v.validation.result, 'VALID');
  assert.equal(v.edits, undefined);
  const x = applySetPdsLiveWrites(t, on, { mode: 'VALIDATE_AND_EXECUTE', actor: { kind: 'owner', id: 'owner' } });
  assert.deepEqual(x.edits?.[0].properties, { liveWritesEnabled: true, ownerDecisionRef: 'item-1164' });
  const noRef = applySetPdsLiveWrites(t, { ...on, ownerDecisionRef: '' }, { mode: 'VALIDATE_ONLY', actor: { kind: 'owner', id: 'owner' } });
  assert.deepEqual(noRef.validation.reasons, ['owner-decision-ref-missing']);
  const off = applySetPdsLiveWrites(t, { target: t.targetId, liveWritesEnabled: false }, { mode: 'VALIDATE_AND_EXECUTE', actor: { kind: 'agent', id: 'codex' } });
  assert.equal(off.validation.result, 'VALID');
  assert.equal(deployedTarget({}).liveWritesEnabled, false);
});

test('reads: describeRepo, getRecord, listRecords from one verified CAR', async () => {
  const repo = makeRepo();
  const up = upstream(repo);
  const env = envFor(repo);
  const d = await (await handle(get(`/xrpc/com.atproto.repo.describeRepo?repo=${DID}`), env, up.f)).json();
  assert.deepEqual(d.collections.sort(), ['app.bsky.actor.profile', 'app.bsky.feed.post']);
  assert.equal(d.handle, 'awai.aozora.app');
  const byHandle = await handle(get('/xrpc/com.atproto.repo.describeRepo?repo=awai.aozora.app'), env, up.f);
  assert.equal(byHandle.status, 200);
  const rec = await (await handle(get(`/xrpc/com.atproto.repo.getRecord?repo=${DID}&collection=app.bsky.feed.post&rkey=3kz`), env, up.f)).json();
  assert.equal(rec.uri, `at://${DID}/app.bsky.feed.post/3kz`);
  assert.equal(rec.cid, repo.r2);
  assert.deepEqual(rec.value, { $type: 'app.bsky.feed.post', n: 7, raw: { $bytes: 'AQID' }, text: 'world' });
  const list = await (await handle(get(`/xrpc/com.atproto.repo.listRecords?repo=${DID}&collection=app.bsky.feed.post&limit=1`), env, up.f)).json();
  assert.equal(list.records.length, 1);
  assert.equal(list.records[0].value.text, 'hello');
  assert.equal(list.cursor, '3ka');
  const next = await (await handle(get(`/xrpc/com.atproto.repo.listRecords?repo=${DID}&collection=app.bsky.feed.post&limit=1&cursor=3ka`), env, up.f)).json();
  assert.equal(next.records[0].value.text, 'world');
  assert.equal(next.cursor, undefined);
  const rev = await (await handle(get(`/xrpc/com.atproto.repo.listRecords?repo=${DID}&collection=app.bsky.feed.post&reverse=true`), env, up.f)).json();
  assert.deepEqual(rev.records.map((r) => r.value.text), ['world', 'hello']);
  // One CAR per request, no per-block fetches.
  assert.ok(up.calls.every((c) => c.includes('format=car')));
  const missing = await handle(get(`/xrpc/com.atproto.repo.getRecord?repo=${DID}&collection=app.bsky.feed.post&rkey=nope`), env, up.f);
  assert.equal(missing.status, 400);
  assert.equal((await missing.json()).error, 'RecordNotFound');
  const unknown = await handle(get('/xrpc/com.atproto.repo.describeRepo?repo=did:plc:zzzzzzzzzzzzzzzzzzzzzzzz'), env, up.f);
  assert.equal((await unknown.json()).error, 'RepoNotFound');
});

test('reads fall back to per-block fetches and reject tampered blocks', async () => {
  const repo = makeRepo();
  const up = upstream(repo, { car: false });
  const r = await handle(get(`/xrpc/com.atproto.repo.getRecord?repo=${DID}&collection=app.bsky.actor.profile&rkey=self`), envFor(repo), up.f);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).value.displayName, 'Aozora');
  assert.ok(up.calls.some((c) => c.includes('format=raw')));
  const tampered = makeRepo();
  tampered.blocks.set(tampered.r3, encodeDagCbor(new Map([['displayName', 'evil']])));
  const t = await handle(get(`/xrpc/com.atproto.repo.getRecord?repo=${DID}&collection=app.bsky.actor.profile&rkey=self`), envFor(tampered), upstream(tampered, { car: false }).f);
  assert.equal(t.status, 502);
});

test('sync: getRepo CAR, getLatestCommit, getRepoStatus, listRepos', async () => {
  const repo = makeRepo();
  const up = upstream(repo);
  const env = envFor(repo);
  const res = await handle(get(`/xrpc/com.atproto.sync.getRepo?did=${DID}`), env, up.f);
  assert.equal(res.headers.get('content-type'), 'application/vnd.ipld.car');
  const car = parseCar(new Uint8Array(await res.arrayBuffer()));
  assert.deepEqual(car.roots, [repo.commit]);
  assert.equal(car.blocks.length, repo.blocks.size);
  const lc = await (await handle(get(`/xrpc/com.atproto.sync.getLatestCommit?did=${DID}`), env, up.f)).json();
  assert.deepEqual(lc, { cid: repo.commit, rev: '3kzrev' });
  const st = await (await handle(get(`/xrpc/com.atproto.sync.getRepoStatus?did=${DID}`), env, up.f)).json();
  assert.deepEqual(st, { did: DID, active: true, rev: '3kzrev' });
  const lr = await (await handle(get('/xrpc/com.atproto.sync.listRepos'), env, up.f)).json();
  assert.deepEqual(lr.repos, [{ did: DID, head: repo.commit, active: true }]);
  const rh = await (await handle(get('/xrpc/com.atproto.identity.resolveHandle?handle=awai.aozora.app'), env, up.f)).json();
  assert.deepEqual(rh, { did: DID });
});

test('no repos by default; a malformed registry fails closed', async () => {
  const r = await handle(get('/xrpc/com.atproto.sync.listRepos'), {});
  assert.deepEqual((await r.json()).repos, []);
  const bad = await handle(get('/xrpc/com.atproto.sync.listRepos'), { PDS_REPOS: '[{"did":"x"}]' });
  assert.equal(bad.status, 503);
  const noSession = await handle(get('/xrpc/com.atproto.server.getSession'), {});
  assert.equal(noSession.status, 401);
  const unknown = await handle(get('/xrpc/com.example.nothing'), {});
  assert.equal(unknown.status, 501);
});

test('lexJson maps links and bytes', () => {
  const c = block(new Map([['a', 1n]])).cid;
  assert.deepEqual(lexJson(new Map([['l', link(c)], ['b', Uint8Array.of(255)]])), { l: { $link: c }, b: { $bytes: '/w' } });
});

test('yataverse.com did.json names the PDS and answers Aozora CORS', async () => {
  const env = { ATPROTO_PDS_ENDPOINT: 'https://pds.yataverse.com', DID_DOC_READ_ORIGINS: 'http://tauri.localhost, https://aozora.app' };
  const res = await worker.fetch(new Request('https://yataverse.com/.well-known/did.json', { headers: { origin: 'http://tauri.localhost' } }), env, {} as any);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), 'http://tauri.localhost');
  const doc = await res.json();
  assert.equal(doc.id, 'did:web:yataverse.com');
  assert.deepEqual(doc.service, [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'https://pds.yataverse.com' }]);
  const other = await worker.fetch(new Request('https://yataverse.com/.well-known/did.json', { headers: { origin: 'https://evil.example' } }), env, {} as any);
  assert.equal(other.headers.get('access-control-allow-origin'), null);
  const none = await (await worker.fetch(new Request('https://yataverse.com/.well-known/did.json'), {}, {} as any)).json();
  assert.equal(none.service, undefined);
  const notHttps = await (await worker.fetch(new Request('https://yataverse.com/.well-known/did.json'), { ATPROTO_PDS_ENDPOINT: 'http://pds.yataverse.com' }, {} as any)).json();
  assert.equal(notHttps.service, undefined);
});

test('deploy gate: pds/wrangler.jsonc has one custom domain, no DO/R2/KV/D1, writes off', () => {
  const cfg = JSON.parse(stripJsonc(readFileSync(new URL('../pds/wrangler.jsonc', import.meta.url), 'utf8')));
  for (const c of configChecks(cfg)) assert.ok(c.ok, c.name);
  assert.ok(!configChecks({ ...cfg, migrations: [{ tag: 'v1' }] }).every((c) => c.ok));
  assert.ok(!configChecks({ ...cfg, vars: { ...cfg.vars, PDS_LIVE_WRITES: 'on' } }).every((c) => c.ok));
});
