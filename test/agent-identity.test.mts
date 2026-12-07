// Agent identity evaluation (item 876): method A (wallet-signed ID on the spot + free quota + x402)
// against method B (x402 only, the production default). Synthetic keys and an in-memory B2 only.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { ENV, NOW, fakeStore, dataKeys } from './worker-fixtures.mts';
import { handle } from '../worker/src/index.mts';
import { rawCid } from '../src/cid.mts';
import { blockResource } from '../src/cacao.mts';
import { agentIdentityConfig, requesterHmac, receiptRequesterHex, networkKey, ledgerCore, ERASE_RESOURCE,
         DISCLOSE_RESOURCE, DEFAULT_LIMITS, NONCE_TTL_S } from '../worker/src/agent-identity.mts';
import { AGENT_ENV, X402_ENV, wallet, edKey, authFor, doLedger, memStorage, kvSim } from './agent-identity-fixtures.mts';

const RAW = 'application/vnd.ipld.raw';
const hex = (b) => Buffer.from(b).toString('hex');
const block = (n = 64) => { const b = crypto.randomBytes(n); return { b, cid: rawCid(b) }; };

function world(envExtra = {}, { now = NOW } = {}) {
  const s = fakeStore(); const ledger = doLedger(); const logs = [];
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
  assert.equal(JSON.parse(JSON.stringify(all.ledger.storage.m.get(`q:all:${NOW().toISOString().slice(0, 10)}`))).bytes, 192);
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

test('erasure and disclosure: one signature by the wallet identifies its HMAC; only its receipts are removed', async () => {
  const w = world(); const a = wallet(); const b = wallet();
  for (const k of [a, a, b]) assert.equal((await w.put(k)).r.status, 201);
  const ha = hex(requesterHmac(w.cfg, `did:pkh:eip155:${a.address}`));
  const hb = hex(requesterHmac(w.cfg, `did:pkh:eip155:${b.address}`));
  const mine = (h) => [...w.s.objects.entries()].filter(([k, v]) => k.startsWith('ipld/receipts/') && receiptRequesterHex(v) === h).map(([k]) => k);
  assert.ok(mine(ha).length >= 2); assert.ok(mine(hb).length >= 1);

  const d = await w.ask(a, 'disclose');
  assert.equal(d.status, 202);
  assert.deepEqual(await d.json(), { action: 'disclose', requester: ha, countersRemoved: 0 });

  const n = await w.nonce();
  const e = await w.ask(a, 'erase', { useNonce: n });
  assert.equal(e.status, 202);
  const ej = await e.json();
  assert.equal(ej.requester, ha); assert.equal(ej.countersRemoved, 1);
  // Operator step (the gateway key cannot delete): remove the records whose requester matches.
  for (const k of mine(ej.requester)) w.s.objects.delete(k);
  assert.equal(mine(ha).length, 0); assert.ok(mine(hb).length >= 1);
  assert.ok(![...w.ledger.storage.m.keys()].some((k) => k.includes(ha)));
  // The same signed request cannot be replayed, and nobody can ask for another wallet's records.
  assert.equal((await w.ask(a, 'erase', { useNonce: n })).status, 401);
  const forged = await w.ask({ ...b, did: a.did }, 'erase');
  assert.equal(forged.status, 401);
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
