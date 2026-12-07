// Agent identity evaluation (item 876): method A (wallet-signed ID on the spot + free quota + x402)
// against method B (x402 only, the production default). Synthetic keys and an in-memory B2 only.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { ENV, NOW, fakeStore, dataKeys } from './worker-fixtures.mts';
import { handle } from '../worker/src/index.mts';
import { rawCid } from '../src/cid.mts';
import { blockResource } from '../src/cacao.mts';
import { agentIdentityConfig, requesterHmac, receiptRequesterHex, networkKey, ledgerCore, ERASE_RESOURCE,
         DISCLOSE_RESOURCE, DEFAULT_LIMITS, NONCE_TTL_S, ABUSE, AgentIdLedgerCore, ERASURE_NOTICE, CLOSE_DELAY_MS, endOfDay } from '../worker/src/agent-identity.mts';
import { AGENT_ENV, X402_ENV, wallet, edKey, authFor, doLedger, memStorage, kvSim, fakeCtx } from './agent-identity-fixtures.mts';
import { ed25519 } from '@noble/curves/ed25519';
import { ed25519PubFromDidKey, verifyEd25519Strict } from '../worker/src/cacao-auth.mts';
import { keyFromSeed, base58btc } from '../src/cacao.mts';

const RAW = 'application/vnd.ipld.raw';
const hex = (b) => Buffer.from(b).toString('hex');
const block = (n = 64) => { const b = crypto.randomBytes(n); return { b, cid: rawCid(b) }; };

function world(envExtra = {}, { now = NOW } = {}) {
  const s = fakeStore(); const ledger = doLedger(envExtra); const logs = [];
  const env = AGENT_ENV(ledger, envExtra);
  const deps = { fetchImpl: s.fetchImpl, now, log: (l) => logs.push(l) };
  const nonce = async (ip = '203.0.113.7') => (await (await handle(new Request('https://yataverse.com/agent-id/nonce',
    { headers: { 'cf-connecting-ip': ip } }), env, deps)).json()).nonce;
  const put = async (key, { b, cid } = block(), { ip = '203.0.113.7', over = {}, resource, useNonce } = {}) => {
    const n = useNonce ?? await nonce(ip);
    const r = await handle(new Request(`https://yataverse.com/ipfs/${cid}`, { method: 'PUT', body: b,
      headers: { 'content-type': RAW, authorization: authFor(key, resource ?? blockResource(cid), n, over), 'cf-connecting-ip': ip } }), env, deps);
    return { r, n, cid };
  };
  const ask = async (key, action, { useNonce } = {}) => {
    const n = useNonce ?? await nonce();
    return handle(new Request(`https://yataverse.com/agent-id/requests?action=${action}`, { method: 'POST',
      headers: { authorization: authFor(key, action === 'erase' ? ERASE_RESOURCE : DISCLOSE_RESOURCE, n) } }), env, deps);
  };
  return { s, ledger, env, deps, logs, nonce, put, ask, cfg: agentIdentityConfig(env) };
}

test('default off: production env has no flag, AgentSIWE is an unknown scheme and /agent-id/* is not routed', async () => {
  const s = fakeStore(); const { b, cid } = block(); const deps = { fetchImpl: s.fetchImpl, now: NOW };
  assert.equal(agentIdentityConfig(ENV), null);
  // The flag alone, or everything but the flag, is still off.
  assert.equal(agentIdentityConfig({ ...AGENT_ENV(doLedger()), AGENT_IDENTITY_EVAL: '' }), null);
  assert.equal(agentIdentityConfig({ ...AGENT_ENV(doLedger()), AGENT_ID_PEPPER: 'short' }), null);
  assert.equal(agentIdentityConfig({ ...AGENT_ENV(null) }), null);
  const r = await handle(new Request(`https://yataverse.com/ipfs/${cid}`, { method: 'PUT', body: b,
    headers: { 'content-type': RAW, authorization: authFor(wallet(), blockResource(cid), 'x'.repeat(24)) } }), ENV, deps);
  assert.equal(r.status, 401); assert.equal((await r.json()).error, 'unauthorized');
  const n = await handle(new Request('https://yataverse.com/agent-id/nonce'), ENV, deps);
  const baseline = await handle(new Request('https://yataverse.com/no-such-path'), ENV, deps);
  assert.equal(n.status, baseline.status);
  assert.deepEqual(dataKeys(s), []);
});

test('method A: a fresh wallet writes once, the receipt names only the HMAC, no address or DID is stored or logged', async () => {
  const w = world(); const key = wallet();
  const { r, cid } = await w.put(key);
  assert.equal(r.status, 201, await r.clone().text());
  const body = await r.json();
  assert.equal(body.cid, cid);
  const want = hex(requesterHmac(w.cfg, `did:pkh:eip155:${key.address}`));
  const receipts = [...w.s.objects.entries()].filter(([k]) => k.startsWith('ipld/receipts/'));
  assert.ok(receipts.length >= 1);
  assert.ok(receipts.some(([, v]) => receiptRequesterHex(v) === want));
  const everything = [...w.s.objects.values()].map((v) => v.toString('latin1')).join('') + w.logs.join('') +
    JSON.stringify([...w.ledger.storage.m.entries()]);
  for (const secret of [key.address, key.address.slice(2), key.checksummed.slice(2), key.did, 'eip155', 'AgentSIWE', '203.0.113'])
    assert.ok(!everything.toLowerCase().includes(secret.toLowerCase()), `stored or logged: ${secret}`);
  assert.deepEqual(w.logs.map((l) => JSON.parse(l)), [{ event: 'yataverse-write', scheme: 'agent-siwe', kind: 'block', bytes: 64 }]);
});

test('method A with an ed25519 did:key works the same way', async () => {
  const w = world(); const key = edKey();
  const { r } = await w.put(key);
  assert.equal(r.status, 201);
});

test('re-registration is idempotent: one wallet on any chain and in any spelling is one requester and one quota', async () => {
  const w = world({ AGENT_FREE_ID_WRITES_PER_DAY: '3' }); const key = wallet(1);
  const spellings = [key, key.withChain(8453), key.withChain(10, key.address), key.withChain(1, key.address.toLowerCase())];
  const results = [];
  for (const k of spellings) results.push((await w.put(k)).r.status);
  assert.deepEqual(results, [201, 201, 201, 429]);
  const ids = [...w.ledger.storage.m.keys()].filter((k) => k.startsWith('q:id:'));
  assert.equal(ids.length, 1);
  // The same block written twice by the same wallet costs quota twice (content dedup is B2's, not the quota's).
  const w2 = world({ AGENT_FREE_ID_WRITES_PER_DAY: '2' }); const one = block();
  assert.equal((await w2.put(key, one)).r.status, 201);
  assert.equal((await w2.put(key, one)).r.status, 201);
  assert.equal((await w2.put(key, one)).r.status, 429);
});

test('refusals: nonce reuse, foreign or expired nonce, expired/future/long-lived message, other domain or URI, terms not shown, other resource, bad signature', async () => {
  const w = world(); const key = wallet(); const now = NOW().getTime();
  const utc = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const first = await w.put(key);
  assert.equal(first.r.status, 201);
  const cases = {
    'nonce reused': [{ useNonce: first.n }, 401, 'agent-siwe-nonce-not-valid'],
    'nonce not issued here': [{ useNonce: crypto.randomBytes(18).toString('base64url') }, 401, 'agent-siwe-nonce-not-valid'],
    'message expired': [{ over: { iat: utc(now - 200_000), exp: utc(now - 1000) } }, 401, 'agent-siwe-expired'],
    'issued in the future': [{ over: { iat: utc(now + 60_000), exp: utc(now + 120_000) } }, 401, 'agent-siwe-issued-in-the-future'],
    'lifetime too long': [{ over: { iat: utc(now - 1000), exp: utc(now + 3_600_000) } }, 401, 'agent-siwe-lifetime-too-long'],
    'other domain': [{ over: { domain: 'evil.example' } }, 401, 'agent-siwe-wrong-domain'],
    'other URI': [{ over: { aud: 'https://evil.example' } }, 401, 'agent-siwe-wrong-domain'],
    'subdomain': [{ over: { domain: 'ipfs.yataverse.com' } }, 401, 'agent-siwe-wrong-domain'],
    'statement missing': [{ over: { statement: 'I agree.' } }, 403, 'agent-siwe-terms-not-accepted'],
    'terms URL missing': [{ over: { resources: [blockResource('bafkqaaa')] } }, 403, 'agent-siwe-resources-do-not-match'],
    'another block': [{ resource: blockResource(block().cid) }, 403, 'agent-siwe-resources-do-not-match'],
  };
  for (const [name, [opt, status, code]] of Object.entries(cases)) {
    const { r } = await w.put(key, block(), opt);
    assert.equal(r.status, status, name);
    assert.equal((await r.json()).error, code, name);
  }
  // Signature from another wallet claiming this one's DID.
  const other = wallet(); const forged = { ...other, did: key.did };
  const { r: f } = await w.put(forged);
  assert.equal(f.status, 401); assert.equal((await f.json()).error, 'agent-siwe-bad-signature');
  // A nonce older than its TTL.
  const n = await w.nonce();
  const late = world(); late.ledger.storage.m.clear();
  for (const [k, v] of w.ledger.storage.m) late.ledger.storage.m.set(k, v);
  late.deps.now = () => new Date(now + (NONCE_TTL_S + 1) * 1000);
  const { r: old } = await late.put(key, block(), { useNonce: n, over: { iat: utc(now + NONCE_TTL_S * 1000), exp: utc(now + (NONCE_TTL_S + 100) * 1000) } });
  assert.equal(old.status, 401); assert.equal((await old.json()).error, 'agent-siwe-nonce-not-valid');
  assert.equal(dataKeys(w.s).length, 1);
});

test('quota: per-ID, per-network and daily global caps; exhausted -> the x402 offer (402), or 429 without x402', async () => {
  const w = world({ ...X402_ENV, AGENT_FREE_ID_WRITES_PER_DAY: '2' }); const key = wallet();
  assert.equal((await w.put(key)).r.status, 201);
  assert.equal((await w.put(key)).r.status, 201);
  const { r } = await w.put(key);
  assert.equal(r.status, 402);
  const offer = await r.json();
  assert.equal(offer.error, 'free-quota-exhausted-id');
  assert.ok(r.headers.get('payment-required'));
  assert.equal(offer.accepts[0].payTo, X402_ENV.X402_PAY_TO);

  const net = world({ AGENT_FREE_NET_WRITES_PER_DAY: '5' });
  const st = [];
  for (let i = 0; i < 7; i++) st.push((await net.put(wallet(), block(), { ip: `198.51.100.${i + 1}` })).r.status);
  assert.deepEqual(st, [201, 201, 201, 201, 201, 429, 429]);           // same /24
  assert.equal((await net.put(wallet(), block(), { ip: '198.51.101.1' })).r.status, 201);  // next /24

  const all = world({ AGENT_FREE_GLOBAL_BYTES_PER_DAY: String(64 * 3) });
  const g = [];
  for (let i = 0; i < 5; i++) g.push((await all.put(wallet(), block(64), { ip: `10.${i}.0.1` })).r.status);
  assert.deepEqual(g, [201, 201, 201, 429, 429]);
  // A refused write gives its quota back only when the store failed, not when it was refused.
  assert.equal(all.ledger.storage.m.get(`q:all:${NOW().toISOString().slice(0, 10)}`).v.bytes, 192);
});

test('IPv6 networks are grouped by /48; the network key is an HMAC, not the address', () => {
  const cfg = agentIdentityConfig(AGENT_ENV(doLedger()));
  assert.equal(networkKey(cfg, '2001:db8:1::1'), networkKey(cfg, '2001:db8:1:ffff::2'));
  assert.equal(networkKey(cfg, '2001:0db8:0001::1'), networkKey(cfg, '2001:db8:1::9'));
  assert.notEqual(networkKey(cfg, '2001:db8:1::1'), networkKey(cfg, '2001:db8:2::1'));
  assert.match(networkKey(cfg, '192.0.2.1'), /^[0-9a-f]{64}$/);
});

test('concurrency: the Durable Object ledger never exceeds a cap; KV with no compare-and-set does', async () => {
  const limits = { ...DEFAULT_LIMITS, idWrites: 50, idBytes: 1e12 };
  const nowMs = NOW().getTime();
  const req = { requesterHex: 'aa'.repeat(32), netHex: 'bb'.repeat(32), bytes: 1024, nowMs, limits };
  const d = doLedger();
  const dr = await Promise.all(Array.from({ length: 200 }, () => d.charge(req)));
  assert.equal(dr.filter((x) => x.ok).length, 50);
  const kv = kvSim({ locations: 4 });
  const kr = await Promise.all(Array.from({ length: 200 }, (_, i) => kv.at(i).charge(req)));
  assert.ok(kr.filter((x) => x.ok).length > 50, `KV admitted ${kr.filter((x) => x.ok).length}`);
});

test('sybil: many wallets from one network are bounded by the network cap, many networks by the global cap', async () => {
  const limits = { idWrites: 20, idBytes: 4 << 20, netWrites: 200, netBytes: 32 << 20, allWrites: 1e9, allBytes: 256 << 20 };
  const core = ledgerCore(memStorage()); const nowMs = NOW().getTime(); const size = 256 * 1024;
  let oneNet = 0;
  for (let id = 0; id < 1000; id++) for (let i = 0; i < 20; i++)
    if ((await core.charge({ requesterHex: `id${id}`, netHex: 'n0', bytes: size, nowMs, limits })).ok) oneNet += size;
  assert.equal(oneNet, 32 << 20);
  let manyNets = 0;
  for (let id = 0; id < 2000; id++)
    if ((await core.charge({ requesterHex: `x${id}`, netHex: `n${id}`, bytes: size, nowMs, limits })).ok) manyNets += size;
  assert.equal(oneNet + manyNets, 256 << 20);
});


test('runbook: AGENT_ID_DENY stops one ID, a global cap of 0 sends everyone to x402, removing the pepper turns the path off', async () => {
  const key = wallet(); const probe = world();
  const h = hex(requesterHmac(probe.cfg, `did:pkh:eip155:${key.address}`));
  const denied = world({ AGENT_ID_PEPPER: probe.env.AGENT_ID_PEPPER, AGENT_ID_DENY: `ff${'0'.repeat(62)}, ${h.toUpperCase()}` });
  const { r } = await denied.put(key);
  assert.equal(r.status, 403); assert.equal((await r.json()).error, 'agent-id-denied');
  assert.equal((await denied.put(wallet())).r.status, 201);
  const zero = world({ ...X402_ENV, AGENT_FREE_GLOBAL_BYTES_PER_DAY: '0' });
  assert.equal((await zero.put(wallet())).r.status, 402);
  assert.equal(agentIdentityConfig({ ...probe.env, AGENT_ID_PEPPER: undefined }), null);
  assert.deepEqual(dataKeys(zero.s), []);
});

const MiB = 1024 * 1024; const DAY = 86_400_000;
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

test('limits are the Decision values (msg_516a5d4a4181) and the nonce cap is service-wide per day', async () => {
  assert.deepEqual({ ...DEFAULT_LIMITS }, { idWrites: 20, idBytes: 4 * MiB, netWrites: 200, netBytes: 32 * MiB,
    allWrites: 10_000, allBytes: 256 * MiB, nonceAll: 50_000 });
  assert.deepEqual({ ...ABUSE }, { capStreakDays: 3, top: 10, topShareOfCap: 0.5 });
  const w = world({ AGENT_NONCE_GLOBAL_PER_DAY: '3' });
  const got = [];
  for (const ip of ['192.0.2.1', '198.51.100.1', '203.0.113.1', '100.64.0.1'])
    got.push((await handle(new Request('https://yataverse.com/agent-id/nonce', { headers: { 'cf-connecting-ip': ip } }), w.env, w.deps)).status);
  assert.deepEqual(got, [200, 200, 200, 429]);
  const r = await handle(new Request('https://yataverse.com/agent-id/nonce'), w.env, w.deps);
  assert.equal((await r.json()).error, 'nonce-quota-exhausted');
  // The next UTC day starts a new count.
  const next = { ...w.deps, now: () => new Date(NOW().getTime() + DAY) };
  assert.equal((await handle(new Request('https://yataverse.com/agent-id/nonce'), w.env, next)).status, 200);
});


test('metrics route: off without its token setting, 401 with a wrong token, aggregates with the right one', async () => {
  const w = world();
  assert.equal((await w.put(wallet())).r.status, 201);
  const get = (env, auth) => handle(new Request('https://yataverse.com/agent-id/metrics', { headers: auth ? { authorization: auth } : {} }), env, w.deps);
  assert.equal((await get(w.env, 'Bearer ' + 'a'.repeat(32))).status, 404);
  const token = crypto.randomBytes(24).toString('base64url');
  const env = { ...w.env, AGENT_ID_METRICS_TOKEN_SHA256: sha(token) };
  assert.equal((await get(env, 'Bearer ' + 'b'.repeat(32))).status, 401);
  const r = await get(env, `Bearer ${token}`);
  assert.equal(r.status, 200);
  const m = await r.json();
  assert.equal(m.today.writes, 1); assert.equal(m.today.networks, 1); assert.equal(m.abuse.action, null);
  assert.ok(!/[0-9a-f]{64}/.test(JSON.stringify(m)), 'no HMAC in the metrics');
});


test('wrangler.jsonc binds the ledger Durable Object and its migration, and leaves the agent path off', () => {
  const t = fs.readFileSync(new URL('../worker/wrangler.jsonc', import.meta.url), 'utf8');
  const cfg = JSON.parse(t.replace(/^\s*\/\/.*$/mg, '').replace(/,(\s*[}\]])/g, '$1'));
  assert.deepEqual(cfg.durable_objects.bindings, [{ name: 'AGENT_ID_LEDGER', class_name: 'AgentIdLedger' }]);
  assert.deepEqual(cfg.migrations, [{ tag: 'v1-agent-id-ledger', new_sqlite_classes: ['AgentIdLedger'] }]);
  assert.ok(!Object.keys(cfg.vars).some((k) => k.startsWith('AGENT_')), 'no AGENT_* var in production');
  assert.equal(agentIdentityConfig({ ...cfg.vars, AGENT_ID_LEDGER: {} }), null);
  assert.match(fs.readFileSync(new URL('../worker/src/entry.mts', import.meta.url), 'utf8'), /export \{ AgentIdLedger \}/);
});

const day0 = NOW().getTime();  // 2026-11-18T00:00:00Z
const D = (iso) => Date.parse(iso);
const markersOf = (st, pv, h) => [...st.objects.keys()].filter((k) => k.startsWith(`ipld/receipts/by-requester/${pv}/${h}/`));
const receiptsOf = (st, h) => [...st.objects.entries()].filter(([k, v]) => k.startsWith('ipld/receipts/by-request/') && receiptRequesterHex(v) === h).map(([k]) => k);

test('Ed25519 IDs: only the canonical did:key spelling and prime-order keys; no ZIP-215 acceptance; the requester is stable', async () => {
  const k = keyFromSeed(crypto.randomBytes(32));
  assert.ok(ed25519PubFromDidKey(k.did));
  // 1. Another spelling of the same key bytes (a leading zero byte in base58btc) is refused.
  const raw = Buffer.concat([Buffer.from([0xed, 0x01]), Buffer.from(ed25519PubFromDidKey(k.did))]);
  const padded = `did:key:z1${base58btc(raw)}`;
  assert.equal(ed25519PubFromDidKey(padded), null);
  // 2. A small-order key: the identity point, with R = identity and S = 0, "verifies" for any
  //    message under ZIP-215 (noble's default) but not here.
  const ident = Buffer.alloc(32); ident[0] = 1;
  const degenerate = `did:key:z${base58btc(Buffer.concat([Buffer.from([0xed, 0x01]), ident]))}`;
  const sig = Buffer.concat([ident, Buffer.alloc(32)]);
  assert.equal(ed25519.verify(sig, Buffer.from('anything'), ident), true, 'ZIP-215 accepts the degenerate signature');
  assert.equal(verifyEd25519Strict(sig, Buffer.from('anything'), ident), false);
  assert.equal(ed25519PubFromDidKey(degenerate), null);
  // A non-canonical y (y >= p) for a valid point is refused too.
  const nonCanon = Buffer.alloc(32, 0xff); nonCanon[31] = 0x7f; nonCanon[0] = 0xee;
  assert.equal(ed25519PubFromDidKey(`did:key:z${base58btc(Buffer.concat([Buffer.from([0xed, 0x01]), nonCanon]))}`), null);
  // Through the Worker: both are refused before any quota or storage.
  const w = world();
  for (const did of [padded, degenerate]) {
    const forged = { did, t: 'EdDSA', sign: () => sig.toString('base64url') };
    const { r } = await w.put(forged);
    assert.equal(r.status, 401); assert.equal((await r.json()).error, 'agent-siwe-issuer-not-accepted');
  }
  assert.deepEqual(dataKeys(w.s), []);
  // The same key writes twice: one requester in both receipts and both index entries.
  const key = edKey();
  for (let i = 0; i < 2; i++) assert.equal((await w.put(key)).r.status, 201);
  const h = hex(requesterHmac(w.cfg, key.did));
  assert.equal(receiptsOf(w.s, h).length, 2);
  assert.equal(markersOf(w.s, '1', h).length, 2);
});

test('erasure keeps the day\'s ID counter (Legal msg_7f3fddbbb537), answers with the notice and every pepper version; the operator removes receipts and index entries', async () => {
  const retired = crypto.randomBytes(32).toString('base64url');
  const w = world({ ...X402_ENV, AGENT_FREE_ID_WRITES_PER_DAY: '2', AGENT_ID_PEPPER_VERSION: '2', AGENT_ID_RETIRED_PEPPERS: JSON.stringify({ 1: retired }) });
  const a = wallet(); const b = wallet();
  for (const k of [a, a, b]) assert.equal((await w.put(k)).r.status, 201);
  assert.equal((await w.put(a)).r.status, 402);                       // a is at its cap
  const did = `did:pkh:eip155:${a.address}`;
  const ha = hex(requesterHmac(w.cfg, did)); const hb = hex(requesterHmac(w.cfg, `did:pkh:eip155:${b.address}`));
  assert.equal(markersOf(w.s, '2', ha).length, 2); assert.equal(receiptsOf(w.s, ha).length, 2);

  const d = await w.ask(a, 'disclose');
  assert.equal(d.status, 202);
  const dj = await d.json();
  assert.equal(dj.notice, undefined);
  assert.deepEqual(dj.requesters.map((x) => x.pepperVersion), ['2', '1']);
  assert.equal(dj.requesters[0].requester, ha);
  assert.equal(dj.requesters[1].requester, hex(crypto.createHmac('sha256', retired).update(`requester:${did}`).digest()));

  const n = await w.nonce();
  const e = await w.ask(a, 'erase', { useNonce: n });
  assert.equal(e.status, 202);
  const ej = await e.json();
  assert.equal(ej.notice, ERASURE_NOTICE);
  assert.match(ej.notice, /^We have deleted your publishing records and their index entries\. Today's free-quota counter \(write count and bytes only\) remains until the end of the current UTC day so that the free allowance is not reset, and is then deleted automatically\.$/);
  // Operator step (runbook §5): list the index entries per pepper version, delete receipts and entries.
  for (const { pepperVersion, requester } of ej.requesters)
    for (const m of markersOf(w.s, pepperVersion, requester)) { w.s.objects.delete(`ipld/receipts/by-request/${m.split('/').pop()}`); w.s.objects.delete(m); }
  assert.equal(receiptsOf(w.s, ha).length, 0); assert.equal(markersOf(w.s, '2', ha).length, 0);
  assert.equal(receiptsOf(w.s, hb).length, 1); assert.equal(markersOf(w.s, '2', hb).length, 1);
  // The allowance is not reset: a is still at its cap today.
  assert.equal((await w.put(a)).r.status, 402);
  const row = w.ledger.storage.m.get(`q:id:${ha}:2026-11-18`);
  assert.deepEqual(Object.keys(row.v).sort(), ['bytes', 'writes']);
  // Replay and impersonation are refused.
  assert.equal((await w.ask(a, 'erase', { useNonce: n })).status, 401);
  assert.equal((await w.ask({ ...b, did: a.did }, 'erase')).status, 401);
});

test('the ID counter row holds only {writes, bytes} and expires exactly at the end of the UTC day', async () => {
  const led = doLedger(); const limits = DEFAULT_LIMITS;
  const t = D('2026-11-18T23:59:59.000Z');
  await led.charge({ requesterHex: 'aa'.repeat(32), netHex: 'bb'.repeat(32), bytes: 7, nowMs: t, limits });
  const row = led.storage.m.get(`q:id:${'aa'.repeat(32)}:2026-11-18`);
  assert.deepEqual(row.v, { writes: 1, bytes: 7 });
  assert.equal(row.exp, D('2026-11-19T00:00:00Z'));
  // Still counted one millisecond before the boundary, gone at it (logically, then physically by the alarm).
  assert.equal(led.core.charge({ requesterHex: 'aa'.repeat(32), netHex: 'cc', bytes: 1, nowMs: D('2026-11-18T23:59:59.999Z'), limits: { ...limits, idWrites: 1 } }).ok, false);
  assert.equal(led.core.charge({ requesterHex: 'aa'.repeat(32), netHex: 'cc', bytes: 1, nowMs: D('2026-11-19T00:00:00.000Z'), limits: { ...limits, idWrites: 1 } }).ok, true);
  assert.equal(led.ctx.alarm, D('2026-11-19T00:00:00Z') + CLOSE_DELAY_MS);
  await led.alarm(led.ctx.alarm);
  assert.equal(led.storage.m.has(`q:id:${'aa'.repeat(32)}:2026-11-18`), false);
  assert.ok(![...led.storage.m.keys()].some((k) => k.endsWith(':2026-11-18') && k.startsWith('q:')));
});

test('nonces are deleted at their expiry by the alarm, not by a daily sweep', async () => {
  const led = doLedger();
  const a = await led.issueNonce(day0); const b = await led.issueNonce(day0 + 60_000);
  assert.equal(led.ctx.alarm, a.expMs);
  await led.alarm(a.expMs);
  const left = [...led.storage.m.keys()].filter((k) => k.startsWith('n:'));
  assert.equal(left.length, 1); assert.ok(left[0].endsWith(b.nonce));
  assert.equal(led.ctx.alarm, b.expMs);
  await led.alarm(b.expMs);
  assert.equal([...led.storage.m.keys()].filter((k) => k.startsWith('n:')).length, 0);
  assert.equal(led.consumeNonce(a.nonce, day0), false);
});

test('day close: a late alarm closes each completed day once, by its own counters; late charges and refunds are reconciled', async () => {
  const led = doLedger(); const limits = { ...DEFAULT_LIMITS, allWrites: 3 };
  const c = (nowMs, net = 'n1', id = 'i1') => led.core.charge({ requesterHex: id, netHex: net, bytes: 10, nowMs, limits });
  // Day 1: used up exactly (3 of 3); no refusal, still a cap day.
  for (const t of ['2026-11-18T10:00:00Z', '2026-11-18T12:00:00Z', '2026-11-18T23:59:59Z']) assert.equal(c(D(t)).ok, true);
  // Day 2: one write. The alarm for day 1 never ran.
  assert.equal(c(D('2026-11-19T08:00:00Z'), 'n2', 'i2').ok, true);
  // Day 3 afternoon: the alarm finally runs and closes days 1 and 2 separately.
  await led.alarm(D('2026-11-20T15:00:00Z'));
  const m1 = led.storage.m.get('m:day:2026-11-18').v; const m2 = led.storage.m.get('m:day:2026-11-19').v;
  assert.equal(m1.writes, 3); assert.equal(m1.capReached, true); assert.equal(m2.writes, 1); assert.equal(m2.capReached, false);
  assert.equal(led.storage.m.get('m:closed').v.day, '2026-11-19');
  assert.deepEqual(led.core.closeCompletedDays(D('2026-11-20T16:00:00Z'), limits), []);   // twice: nothing more
  assert.equal(led.storage.m.get('m:total').v.writes, 4);
  // A charge stamped on a closed day (the request started before midnight) counts in the open day.
  const late = c(D('2026-11-19T23:59:59Z'), 'n3', 'i3');
  assert.deepEqual([late.ok, late.day, late.late], [true, '2026-11-20', true]);
  assert.equal(led.storage.m.get('q:all:2026-11-20').v.late, 1);
  // A refund for a write charged on day 2 (now closed) corrects day 2's summary and the total.
  led.core.refund({ requesterHex: 'i2', netHex: 'n2', bytes: 10, day: '2026-11-19', nowMs: D('2026-11-20T16:00:00Z') });
  assert.equal(led.storage.m.get('m:day:2026-11-19').v.writes, 0);
  assert.equal(led.storage.m.get('m:day:2026-11-19').v.lateRefunds, 1);
  assert.equal(led.storage.m.get('m:total').v.writes, 3);
  const met = led.core.metrics(D('2026-11-20T16:00:00Z'), limits);
  assert.deepEqual(met.capDays, ['2026-11-18']); assert.equal(met.capStreak, 0);
});

test('a charge commits all three counters or none', () => {
  const led = doLedger();
  led.storage.failOn('q:all:');
  assert.throws(() => led.core.charge({ requesterHex: 'i', netHex: 'n', bytes: 1, nowMs: day0, limits: DEFAULT_LIMITS }), /injected/);
  assert.deepEqual([...led.storage.m.keys()], []);
  assert.equal(led.core.charge({ requesterHex: 'i', netHex: 'n', bytes: 1, nowMs: day0, limits: DEFAULT_LIMITS }).ok, true);
  assert.equal([...led.storage.m.keys()].length, 3);
});

test('abuse criteria: three days in a row at the global cap, or the top 10 networks using half the free quota', async () => {
  const led = doLedger(); const limits = { ...DEFAULT_LIMITS, allWrites: 30, allBytes: 1e12, netWrites: 1e9 };
  const fill = (dayMs, nets) => { for (let i = 0; i < 40; i++) led.core.charge({ requesterHex: `r${i}`, netHex: `n${i % nets}`, bytes: 1000, nowMs: dayMs + i, limits }); };
  fill(day0, 40);
  let m = led.core.metrics(day0 + 1000, limits);
  assert.equal(m.today.capReached, true); assert.equal(m.today.writes, 30); assert.equal(m.today.topShareOfCap, 0.3333);
  assert.equal(m.capStreak, 1); assert.equal(m.abuse.action, null);
  fill(day0 + DAY, 40); fill(day0 + 2 * DAY, 40);
  await led.alarm(day0 + 3 * DAY + 10_000);
  m = led.core.metrics(day0 + 3 * DAY + 20_000, limits);
  assert.equal(m.capStreak, 3); assert.equal(m.abuse.capStreak, true); assert.match(m.abuse.action, /halve/);
  assert.equal(m.storedFreeWrites, 90); assert.equal(m.storedFreeBytes, 90_000); assert.equal(m.days.length, 3);
  // Before the late alarm closes them, completed days still count from their live counters.
  const led2 = doLedger(); const fill2 = (dayMs) => { for (let i = 0; i < 40; i++) led2.core.charge({ requesterHex: `r${i}`, netHex: `n${i}`, bytes: 1, nowMs: dayMs + i, limits }); };
  fill2(day0); fill2(day0 + DAY); fill2(day0 + 2 * DAY);
  assert.equal(led2.core.metrics(day0 + 2 * DAY + 5000, limits).capStreak, 3);
  // A gap day breaks the run.
  assert.equal(led.core.metrics(day0 + 4 * DAY + 1000, limits).capStreak, 0);
  // Concentrated: 5 networks take all 30 writes on one day.
  const c2 = doLedger();
  for (let i = 0; i < 30; i++) c2.core.charge({ requesterHex: `r${i}`, netHex: `n${i % 5}`, bytes: 10, nowMs: day0, limits: { ...limits, allWrites: 100 } });
  assert.equal(c2.core.daySummary(day0, { ...limits, allWrites: 50 }).topShareOfCap, 0.6);
  assert.equal(c2.core.metrics(day0, { ...limits, allWrites: 50 }).abuse.topNetworks, true);
  assert.ok(!JSON.stringify(m).match(/"r\d|"n\d/));
});

test('the SQLite ledger store (Durable Object storage) keeps the same rules, rolls back, and counts its row writes', async () => {
  const db = new DatabaseSync(':memory:');
  let failAll = false;
  const sql = { exec(q, ...a) {
    if (failAll && /^INSERT/.test(q) && String(a[0]).startsWith('q:all:')) throw new Error('injected');
    const st = db.prepare(q);
    if (/^\s*SELECT/i.test(q)) { const rows = st.all(...a); return { toArray: () => rows, rowsRead: rows.length, rowsWritten: 0 }; }
    const r = st.run(...a); return { toArray: () => [], rowsRead: 0, rowsWritten: Number(r.changes) };
  } };
  const transactionSync = (fn) => { db.exec('SAVEPOINT t'); try { const r = fn(); db.exec('RELEASE t'); return r; } catch (e) { db.exec('ROLLBACK TO t'); db.exec('RELEASE t'); throw e; } };
  const ctx = fakeCtx(); Object.assign(ctx.storage, { sql, transactionSync });
  const led = new AgentIdLedgerCore(ctx, { AGENT_FREE_ID_WRITES_PER_DAY: '2' });
  assert.equal(led.limits.idWrites, 2); assert.equal(led.limits.allWrites, 10_000);
  const { nonce, expMs } = await led.issueNonce(day0);
  assert.equal(ctx.alarm, expMs);
  assert.equal(led.consumeNonce(nonce, day0), true);
  assert.equal(led.consumeNonce(nonce, day0), false);
  const req = { requesterHex: 'aa', netHex: 'bb', bytes: 5, nowMs: day0, limits: led.limits };
  assert.deepEqual([(await led.charge(req)).ok, (await led.charge(req)).ok, (await led.charge(req)).ok], [true, true, false]);
  // issue: nonce + nonce counter = 2, consume: delete = 1, two charges: 3 counters each = 6; the refusal writes nothing.
  assert.equal(led.usage().rowsWritten, 9);
  assert.equal(led.metrics(day0).today.writes, 2);
  // A failure on the third row rolls back the first two.
  failAll = true;
  assert.throws(() => led.core.charge({ ...req, requesterHex: 'zz' }), /injected/);
  failAll = false;
  assert.equal(db.prepare("SELECT count(*) AS n FROM ledger WHERE k LIKE 'q:id:zz:%'").get().n, 0);
  assert.equal(db.prepare("SELECT v FROM ledger WHERE k LIKE 'q:net:bb:%'").get().v, JSON.stringify({ writes: 2, bytes: 10 }));
  db.close();
});
