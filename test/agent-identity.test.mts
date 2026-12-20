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
import { agentIdentityConfig, erasureServiceOpen, tokenDigests, requesterHmac, requesterHmacs, requesterHexes, isDenied, receiptRequesterHex, networkKey, networkKeys, ledgerCore, ERASE_RESOURCE, NONCE_SWEEP_MS,
         DISCLOSE_RESOURCE, DEFAULT_LIMITS, NONCE_TTL_S, ABUSE, AgentIdLedgerCore, erasureAcceptance, CLOSE_DELAY_MS, endOfDay, ERASURE_STATUS_DAYS } from '../worker/src/agent-identity.mts';
import { AGENT_ENV, X402_ENV, OPERATOR_TOKEN, wallet, edKey, authFor, doLedger, memStorage, kvSim, fakeCtx } from './agent-identity-fixtures.mts';
import { ed25519 } from '@noble/curves/ed25519';
import { ed25519PubFromDidKey, verifyEd25519Strict } from '../worker/src/cacao-auth.mts';
import { keyFromSeed, base58btc } from '../src/cacao.mts';
import { RECEIPT_KEY } from './worker-fixtures.mts';
import { publishedKeys } from '../worker/src/receipts.mts';
import { importSigningKey, signReceipt, envelopeFromDagCbor, envelopeToDagCbor } from '../src/receipt.mts';
import { erasurePlan } from '../src/agent-id-erasure.mts';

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
  const ids = [...w.ledger.storage.m.keys()].filter((k) => /^d:[0-9-]{10}:id:/.test(k));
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
  assert.equal(all.ledger.storage.m.get(`d:${NOW().toISOString().slice(0, 10)}:all`).v.bytes, 192);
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


test('wrangler.jsonc declares the ledger, Scenario and Dataset Durable Objects and leaves the agent path off', () => {
  const t = fs.readFileSync(new URL('../worker/wrangler.jsonc', import.meta.url), 'utf8');
  const cfg = JSON.parse(t.replace(/^\s*\/\/.*$/mg, '').replace(/,(\s*[}\]])/g, '$1'));
  assert.deepEqual(cfg.durable_objects.bindings, [
    { name: 'AGENT_ID_LEDGER', class_name: 'AgentIdLedger' },
    { name: 'FOUNDRY_SCENARIO_REVISIONS', class_name: 'FoundryScenarioRevision' },
    { name: 'FOUNDRY_DATASET_REVISIONS', class_name: 'FoundryDatasetRevision' },
  ]);
  assert.deepEqual(cfg.migrations, [
    { tag: 'v1-agent-id-ledger', new_sqlite_classes: ['AgentIdLedger'] },
    { tag: 'v2-foundry-scenario-revisions', new_sqlite_classes: ['FoundryScenarioRevision'] },
    { tag: 'v3-foundry-dataset-revisions', new_sqlite_classes: ['FoundryDatasetRevision'] },
  ]);
  assert.ok(!Object.keys(cfg.vars).some((k) => k.startsWith('AGENT_')), 'no AGENT_* var in production');
  assert.equal(agentIdentityConfig({ ...cfg.vars, AGENT_ID_LEDGER: {} }), null);
  const entry = fs.readFileSync(new URL('../worker/src/entry.mts', import.meta.url), 'utf8');
  assert.match(entry, /export \{ AgentIdLedger \}/);
  assert.match(entry, /export \{ FoundryScenarioRevision \}/);
  assert.match(entry, /export \{ FoundryDatasetRevision \}/);
});

const day0 = NOW().getTime();  // 2026-11-18T00:00:00Z
const D = (iso) => Date.parse(iso);
/** What the operator lists and downloads for one request (one stored version per name here). */
async function operatorPlan(w, requesters, { extraVersions = {}, hold, keys = publishedKeys(w.env), edit = (r) => r } = {}) {
  const index = requesters.flatMap(({ pepperVersion, requester }) => markersOf(w.s, pepperVersion, requester)
    .map((m) => ({ pepperVersion, requester, requestId: m.split('/').pop() })));
  const receipts = {};
  for (const { requestId } of index) {
    const cur = w.s.objects.get(`ipld/receipts/by-request/${requestId}`);
    receipts[requestId] = { listing: 'complete', versions: [...(cur ? [{ versionId: 'current', bytes: new Uint8Array(cur) }] : []), ...(extraVersions[requestId] ?? [])] };
  }
  return erasurePlan({ index, receipts: edit(receipts), requesters, keys, hold });
}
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

test('erasure keeps the day\'s ID counter (Legal msg_7f3fddbbb537), accepts with a request ID (never "deleted"), the operator deletes receipts and index entries and completes it, the status then says "Deleted on"', async () => {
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
  // Step 1: accepted. Legal msg_1241c6719fc4 text, with the request ID and the status address.
  assert.match(ej.requestId, /^[0-9a-f]{32}$/);
  assert.equal(ej.state, 'accepted'); assert.equal(ej.requesters, undefined);
  const statusUrl = `https://yataverse.com/agent-id/requests/${ej.requestId}`;
  assert.equal(ej.statusUrl, statusUrl);
  assert.equal(ej.notice, `We have received your erasure request (request ID ${ej.requestId}). Your publishing records and their index entries will be deleted, normally within the same UTC day. Today's free-quota counter (write count and bytes only) remains until the end of the current UTC day so that the free allowance is not reset, and is then deleted automatically. You can check the status at ${statusUrl} with this request ID.`);
  assert.equal(ej.notice, erasureAcceptance(ej.requestId, statusUrl));
  assert.ok(!/\bdeleted on\b|have deleted/i.test(ej.notice));
  const status = async (id = ej.requestId) => handle(new Request(`https://yataverse.com/agent-id/requests/${id}`), w.env, w.deps);
  let st = await (await status()).json();
  assert.equal(st.state, 'accepted'); assert.equal(st.requesters, undefined);
  assert.equal(st.message, `Your erasure request was received on ${st.acceptedAt} and is being processed.`);
  // Operator (token): the pending request carries the requesters to look up.
  const op = (path, init = {}, token = OPERATOR_TOKEN) => handle(new Request(`https://yataverse.com${path}`, { ...init, headers: { authorization: `Bearer ${token}` } }), w.env, w.deps);
  assert.equal((await op('/agent-id/erasures', {}, 'x'.repeat(32))).status, 401);
  const pending = (await (await op('/agent-id/erasures')).json()).pending;
  assert.equal(pending.length, 1); assert.equal(pending[0].requestId, ej.requestId);
  assert.deepEqual(pending[0].requesters, dj.requesters);
  // Operator step (runbook §5): list the index entries per pepper version, verify each receipt
  // version's owner, delete the confirmed versions and the entries.
  const plan = await operatorPlan(w, pending[0].requesters);
  assert.equal(plan.deleteVersions.length, 2); assert.deepEqual(plan.skipped, []);
  for (const { requestId } of plan.deleteVersions) w.s.objects.delete(`ipld/receipts/by-request/${requestId}`);
  for (const e of plan.deleteIndex) w.s.objects.delete(`ipld/receipts/by-requester/${e}`);
  assert.equal(receiptsOf(w.s, ha).length, 0); assert.equal(markersOf(w.s, '2', ha).length, 0);
  assert.equal(receiptsOf(w.s, hb).length, 1); assert.equal(markersOf(w.s, '2', hb).length, 1);
  // Step 2: complete. The status says "Deleted on <UTC time>" and holds no requester any more.
  const c = await op(`/agent-id/erasures/${ej.requestId}/complete`, { method: 'POST' });
  assert.equal(c.status, 200);
  st = await (await status()).json();
  assert.equal(st.state, 'complete'); assert.equal(st.message, `Deleted on ${st.completedAt}.`);
  assert.equal(st.completedAt, '2026-11-18T00:00:00Z');
  assert.ok(!JSON.stringify([...w.ledger.storage.m.entries()].filter(([k]) => k.startsWith('e:'))).includes(ha), 'requesters dropped on completion');
  assert.equal((await op(`/agent-id/erasures/${ej.requestId}/complete`, { method: 'POST' })).status, 409);
  assert.deepEqual((await (await op('/agent-id/erasures')).json()).pending, []);
  assert.equal((await status('0'.repeat(32))).status, 404);
  // The allowance is not reset: a is still at its cap today.
  assert.equal((await w.put(a)).r.status, 402);
  const row = w.ledger.storage.m.get(`d:2026-11-18:id:${ha}`);
  assert.deepEqual(Object.keys(row.v).sort(), ['bytes', 'writes']);
  // Replay and impersonation are refused.
  assert.equal((await w.ask(a, 'erase', { useNonce: n })).status, 401);
  assert.equal((await w.ask({ ...b, did: a.did }, 'erase')).status, 401);
});

test('the ID counter row holds only {writes, bytes} and expires exactly at the end of the UTC day', async () => {
  const led = doLedger(); const limits = DEFAULT_LIMITS;
  const t = D('2026-11-18T23:59:59.000Z');
  await led.charge({ requesterHex: 'aa'.repeat(32), netHex: 'bb'.repeat(32), bytes: 7, nowMs: t, limits });
  const row = led.storage.m.get(`d:2026-11-18:id:${'aa'.repeat(32)}`);
  assert.deepEqual(row.v, { writes: 1, bytes: 7 });
  assert.equal(row.exp, D('2026-11-19T00:00:00Z'));
  // Still counted one millisecond before the boundary, gone at it (logically, then physically by the alarm).
  assert.equal(led.core.charge({ requesterHex: 'aa'.repeat(32), netHex: 'cc', bytes: 1, nowMs: D('2026-11-18T23:59:59.999Z'), limits: { ...limits, idWrites: 1 } }).ok, false);
  assert.equal(led.core.charge({ requesterHex: 'aa'.repeat(32), netHex: 'cc', bytes: 1, nowMs: D('2026-11-19T00:00:00.000Z'), limits: { ...limits, idWrites: 1 } }).ok, true);
  assert.equal(led.ctx.alarm, D('2026-11-19T00:00:00Z') + CLOSE_DELAY_MS);
  await led.alarm(led.ctx.alarm);
  assert.equal(led.storage.m.has(`d:2026-11-18:id:${'aa'.repeat(32)}`), false);
  assert.ok(![...led.storage.m.keys()].some((k) => k.startsWith('d:2026-11-18:')));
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
  assert.equal(led.storage.m.get('d:2026-11-20:all').v.late, 1);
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
  led.storage.failOn('d:2026-11-18:all');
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
    if (failAll && /^INSERT/.test(q) && /^d:[0-9-]{10}:all$/.test(String(a[0]))) throw new Error('injected');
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
  assert.equal(db.prepare("SELECT count(*) AS n FROM ledger WHERE k LIKE 'd:%:id:zz'").get().n, 0);
  assert.equal(db.prepare("SELECT v FROM ledger WHERE k LIKE 'd:%:net:bb'").get().v, JSON.stringify({ writes: 2, bytes: 10 }));
  db.close();
});

test('erasure with receipts kept under a hold: the status says part was not deleted and why; the status expires after its period', async () => {
  const w = world(); const a = wallet();
  assert.equal((await w.put(a)).r.status, 201);
  const ej = await (await w.ask(a, 'erase')).json();
  const op = (path, body) => handle(new Request(`https://yataverse.com${path}`, { method: 'POST', body: JSON.stringify(body),
    headers: { authorization: `Bearer ${OPERATOR_TOKEN}` } }), w.env, w.deps);
  assert.equal((await op(`/agent-id/erasures/${ej.requestId}/complete`, { kept: { count: 1, reason: 'because-i-said-so' } })).status, 400);
  const c = await op(`/agent-id/erasures/${ej.requestId}/complete`, { kept: { count: 2, reason: 'legal-hold' } });
  assert.equal(c.status, 200);
  const st = await (await handle(new Request(`https://yataverse.com/agent-id/requests/${ej.requestId}`), w.env, w.deps)).json();
  assert.equal(st.message, `Deleted on ${st.completedAt}. Part of your records was not deleted: 2 record(s) are kept because they are under a legal hold (a dispute, a preservation request or a fraud investigation).`);
  const later = { ...w.deps, now: () => new Date(NOW().getTime() + ERASURE_STATUS_DAYS * DAY + 1) };
  assert.equal((await handle(new Request(`https://yataverse.com/agent-id/requests/${ej.requestId}`), w.env, later)).status, 404);
});

test('opening condition: the agent path stays off until erasure is ready (admin key approved, procedure running) and the operator token is set', () => {
  const env = AGENT_ENV(doLedger());
  assert.ok(agentIdentityConfig(env));
  assert.equal(agentIdentityConfig({ ...env, AGENT_ID_ERASURE_READY: undefined }), null);
  assert.equal(agentIdentityConfig({ ...env, AGENT_ID_ERASURE_READY: 'yes' }), null);
  assert.equal(agentIdentityConfig({ ...env, AGENT_ID_OPERATOR_TOKEN_SHA256: '' }), null);
});

/** a writes two blocks, b one; returns the request IDs and a's requesters. */
async function ownershipWorld() {
  const w = world(); const a = wallet(); const b = wallet();
  const ra = [(await w.put(a)).r, (await w.put(a)).r]; const rb = (await w.put(b)).r;
  const [a1, a2] = await Promise.all(ra.map(async (r) => (await r.json()).receipt.receipt.requestId.slice(2)));
  const b1 = (await rb.json()).receipt.receipt.requestId.slice(2);
  const req = requesterHmacs(w.cfg, `did:pkh:eip155:${a.address}`).map(({ pepperVersion, requester }) => ({ pepperVersion, requester: hex(requester) }));
  const receipt = (rid) => new Uint8Array(w.s.objects.get(`ipld/receipts/by-request/${rid}`));
  return { w, a, b, a1, a2, b1, req, ha: req[0].requester, receipt };
}
const vids = (xs) => xs.map((x) => `${x.requestId.slice(0, 8)}/${x.versionId}`).sort();

test('erasure ownership (Dev 6225424649 item 1): a version that cannot be verified yet is pending, keeps its index entry and holds completion; checked again it resolves', async () => {
  const o = await ownershipWorld();
  // 1. The operator's key set lacks the signing key (not fetched yet, or a new key): nothing is
  //    judged, nothing is deleted, the request is not complete.
  for (const keys of [null, { v: 1, keys: [] }, { ...publishedKeys(o.w.env), keys: publishedKeys(o.w.env).keys.map((k) => ({ ...k, keyId: `0x${'11'.repeat(32)}` })) }]) {
    const p = await operatorPlan(o.w, o.req, { keys });
    assert.equal(p.complete, false);
    assert.deepEqual([p.deleteVersions, p.deleteIndex, p.disclose, p.skipped], [[], [], [], []]);
    assert.equal(p.pending.length, 2); assert.ok(p.pending.every((x) => /^keys-not-available$|^key-not-available:unknown-key$/.test(x.reason)), JSON.stringify(p.pending));
  }
  // 2. Listed but not downloaded, and a damaged copy whose signature does not verify: pending too.
  const own = envelopeFromDagCbor(o.receipt(o.a1));
  const broken = envelopeToDagCbor({ ...own, sig: { ...own.sig, sig: own.sig.sig.map((x, i) => (i === 0 ? x ^ 1 : x)) } }).bytes;
  const p2 = await operatorPlan(o.w, o.req, { extraVersions: { [o.a1]: [{ versionId: 'v-listed' }, { versionId: 'v-broken', bytes: broken }] } });
  assert.equal(p2.complete, false);
  assert.deepEqual(p2.pending.map((x) => `${x.versionId}:${x.reason}`).sort(), ['v-broken:not-verified:bad-signature', 'v-listed:not-downloaded']);
  // The verified own versions are handled; the entry with pending versions stays.
  assert.deepEqual(vids(p2.deleteVersions), vids([{ requestId: o.a1, versionId: 'current' }, { requestId: o.a2, versionId: 'current' }]));
  assert.deepEqual(p2.deleteIndex, [`1/${o.ha}/${o.a2}`]);
  // 3. Later, with the keys and every version downloaded and intact: complete.
  const p3 = await operatorPlan(o.w, o.req);
  assert.equal(p3.complete, true); assert.deepEqual(p3.pending, []);
  assert.equal(p3.deleteIndex.length, 2);
});

test('erasure ownership: stale index entries (pointing at nothing, or only at others\' receipts) are deleted; the receipts they point at are not', async () => {
  const o = await ownershipWorld();
  o.w.s.objects.set(`ipld/receipts/by-requester/1/${o.ha}/${o.b1}`, Buffer.from('{}'));
  o.w.s.objects.set(`ipld/receipts/by-requester/1/${o.ha}/${'0'.repeat(64)}`, Buffer.from('{}'));
  const p = await operatorPlan(o.w, o.req);
  assert.equal(p.complete, true);
  const why = Object.fromEntries(p.skipped.map((x) => [`${x.requestId.slice(0, 8)}/${x.versionId ?? '-'}`, x.reason]));
  assert.equal(why[`${o.b1.slice(0, 8)}/current`], 'other-requester');
  assert.equal(why[`${o.b1.slice(0, 8)}/-`], 'stale-index-entry');
  assert.equal(why['00000000/-'], 'no-receipt');
  assert.ok(p.deleteIndex.includes(`1/${o.ha}/${o.b1}`) && p.deleteIndex.includes(`1/${o.ha}/${'0'.repeat(64)}`));
  assert.ok(![...p.deleteVersions, ...p.disclose].some((x) => x.requestId === o.b1));
  assert.equal(p.deleteIndex.length, 4);
});

test('erasure ownership: versions confirmed as another requester\'s or another request\'s are left alone; a hold covers only confirmed own versions', async () => {
  const o = await ownershipWorld();
  const signer = await importSigningKey(RECEIPT_KEY.jwk);
  const own = envelopeFromDagCbor(o.receipt(o.a1));
  const hb = new Uint8Array(Buffer.from(hex(requesterHmac(o.w.cfg, `did:pkh:eip155:${o.b.address}`)), 'hex'));
  const othersSameId = envelopeToDagCbor(await signReceipt({ ...own.receipt, requester: hb }, signer)).bytes;
  const extraVersions = { [o.a1]: [{ versionId: 'v-other', bytes: othersSameId }, { versionId: 'v-b', bytes: o.receipt(o.b1) }] };
  const p = await operatorPlan(o.w, o.req, { extraVersions });
  assert.equal(p.complete, true); assert.deepEqual(p.pending, []);
  assert.deepEqual(p.skipped.map((x) => `${x.versionId}:${x.reason}`).sort(), ['v-b:other-request', 'v-other:other-requester']);
  assert.deepEqual(vids(p.deleteVersions), vids([{ requestId: o.a1, versionId: 'current' }, { requestId: o.a2, versionId: 'current' }]));
  assert.deepEqual(vids(p.disclose), vids(p.deleteVersions));
  const held = await operatorPlan(o.w, o.req, { extraVersions, hold: new Set([o.a1, o.b1]) });
  assert.deepEqual(vids(held.kept), vids([{ requestId: o.a1, versionId: 'current' }]));
  assert.deepEqual(vids(held.deleteVersions), vids([{ requestId: o.a2, versionId: 'current' }]));
  assert.ok(!held.deleteIndex.some((e) => e.endsWith(o.a1)));
});

test('pepper rotation (Dev 6224993701 item 2): a deny survives it, and neither a mid-day rotation nor old and new deploys side by side reset the quota', async () => {
  const p1 = crypto.randomBytes(32).toString('base64url'); const p2 = crypto.randomBytes(32).toString('base64url');
  const limits = { AGENT_FREE_ID_WRITES_PER_DAY: '4', AGENT_FREE_NET_WRITES_PER_DAY: '6' };
  const w = world({ ...limits, AGENT_ID_PEPPER: p1 });
  const envs = {
    old: w.env,
    staged: AGENT_ENV(w.ledger, { ...limits, AGENT_ID_PEPPER: p1, AGENT_ID_NEXT_PEPPER: p2, AGENT_ID_NEXT_PEPPER_VERSION: '2' }),
    rotated: AGENT_ENV(w.ledger, { ...limits, AGENT_ID_PEPPER: p2, AGENT_ID_PEPPER_VERSION: '2', AGENT_ID_RETIRED_PEPPERS: JSON.stringify({ 1: p1 }) }),
  };
  const put = async (env, key, ip = '198.51.100.9') => {
    const n = (await (await handle(new Request('https://yataverse.com/agent-id/nonce', { headers: { 'cf-connecting-ip': ip } }), env, w.deps)).json()).nonce;
    const { b, cid } = block();
    const r = await handle(new Request(`https://yataverse.com/ipfs/${cid}`, { method: 'PUT', body: b,
      headers: { 'content-type': RAW, authorization: authFor(key, blockResource(cid), n), 'cf-connecting-ip': ip } }), env, w.deps);
    return [r.status, r.status === 201 ? null : (await r.json()).error];
  };
  const a = wallet(); const b = wallet();
  // 1 write before the rotation, 1 after staging, then the staged and rotated deploys interleave.
  for (const e of ['old', 'staged', 'rotated', 'staged']) assert.deepEqual(await put(envs[e], a), [201, null]);
  for (const e of ['staged', 'rotated']) assert.deepEqual(await put(envs[e], a), [429, 'free-quota-exhausted-id']);
  // (An unstaged old deploy sees version 1 only: it must be gone before the rotated deploy starts,
  // which is what the staging step is for, runbook §6.)
  // The network quota (also an HMAC under the pepper) holds the same way: 4 + 2 = 6.
  for (const e of ['rotated', 'staged']) assert.deepEqual(await put(envs[e], b), [201, null]);
  assert.deepEqual(await put(envs.rotated, b), [429, 'free-quota-exhausted-net']);
  // The day's counters are under both versions and each write was counted once.
  const day = dayRows(w.ledger, '2026-11-18', 'id');
  assert.equal(day.length, 4); assert.equal(day.reduce((x, r) => x + r.writes, 0), 4 + 2);   // a and b, each under v1 and v2

  // A deny copied from a version-1 receipt still matches after the rotation, while version 1 is
  // retired with lookup and after it becomes deny-only; the deny-only version is no longer looked up.
  const did = `did:pkh:eip155:${a.address}`;
  const h1 = hex(crypto.createHmac('sha256', p1).update(`requester:${did}`).digest());
  const denyOnly = { ...limits, AGENT_ID_PEPPER: p2, AGENT_ID_PEPPER_VERSION: '2', AGENT_ID_RETIRED_PEPPERS: JSON.stringify({ 1: { pepper: p1, lookup: false } }), AGENT_ID_DENY: h1 };
  for (const extra of [{ ...limits, AGENT_ID_PEPPER: p1, AGENT_ID_DENY: h1 }, { ...limits, AGENT_ID_PEPPER: p2, AGENT_ID_PEPPER_VERSION: '2', AGENT_ID_RETIRED_PEPPERS: JSON.stringify({ 1: p1 }), AGENT_ID_DENY: h1 }, denyOnly]) {
    const fresh = world(extra);
    assert.equal(isDenied(fresh.cfg, did), true);
    assert.deepEqual(await (async () => { const { r } = await fresh.put(a); return [r.status, (await r.json()).error]; })(), [403, 'agent-id-denied']);
    assert.equal((await fresh.put(wallet())).r.status, 201);
  }
  const cfg = agentIdentityConfig(AGENT_ENV(doLedger(), denyOnly));
  assert.deepEqual(requesterHmacs(cfg, did).map((x) => x.pepperVersion), ['2']);
  assert.equal(requesterHexes(cfg, did, 'deny').length, 2); assert.equal(requesterHexes(cfg, did, 'quota').length, 1);
  assert.equal(networkKeys(cfg, '192.0.2.1').length, 1);
  // A broken rotation setting turns the path off rather than dropping a version silently.
  for (const bad of [{ AGENT_ID_RETIRED_PEPPERS: JSON.stringify({ 1: 'short' }) }, { AGENT_ID_RETIRED_PEPPERS: JSON.stringify({ 1: p1 }) },
                     { AGENT_ID_NEXT_PEPPER: p2 }, { AGENT_ID_NEXT_PEPPER: p2, AGENT_ID_NEXT_PEPPER_VERSION: '1' }])
    assert.equal(agentIdentityConfig(AGENT_ENV(doLedger(), { AGENT_ID_PEPPER: p1, ...bad })), null, JSON.stringify(Object.keys(bad)));
});
const dayRows = (led, day, kind) => [...led.storage.m.entries()].filter(([k]) => k.startsWith(`d:${day}:${kind}:`)).map(([, r]) => r.v);

test('bounded expiry (Dev 6224993701 item 3): the nonce sweep reads only what it deletes plus a fixed few rows; the day close is off that path', async () => {
  const led = doLedger(); const st = led.storage; const limits = DEFAULT_LIMITS;
  const fire = async (at) => { led.ctx.alarm = null; await led.alarm(at); };   // a fired alarm is unset, as in workerd
  // A busy day: 500 IDs on 100 networks with counters, 30 completed erasure statuses.
  for (let i = 0; i < 500; i++) led.core.charge({ requesterHex: `i${i}`, netHex: `n${i % 100}`, bytes: 10, nowMs: day0 + i, limits });
  for (let i = 0; i < 30; i++) { const { requestId } = led.core.openErasure([], day0); await led.completeErasure(requestId, { nowMs: day0 + i }); }
  // 2,000 unused nonces issued one per 10 s (staggered expiries).
  for (let i = 0; i < 2000; i++) await led.issueNonce(day0 + 3_600_000 + i * 10_000);
  const rows = st.m.size;
  // Each nonce alarm: reads = nonces deleted + the three first-row reads (n:, d:, x:) and two for closeDue.
  let alarms = 0; let deleted = 0; let worst = 0;
  while (led.ctx.alarm !== null && led.ctx.alarm < endOfDay(day0)) {
    const at = led.ctx.alarm; const r0 = st.reads; const n0 = [...st.m.keys()].filter((k) => k.startsWith('n:')).length;
    await fire(at);
    const n1 = [...st.m.keys()].filter((k) => k.startsWith('n:')).length;
    deleted += n0 - n1; alarms++; worst = Math.max(worst, st.reads - r0 - (n0 - n1));
    assert.ok(led.ctx.alarm === null || led.ctx.alarm >= at + NONCE_SWEEP_MS || led.ctx.alarm > endOfDay(day0), 'one sweep per NONCE_SWEEP_MS at most');
  }
  assert.equal(deleted, 2000);
  assert.ok(worst <= 5, `fixed rows read per nonce sweep: ${worst}`);
  assert.ok(alarms <= Math.ceil((2000 * 10_000) / NONCE_SWEEP_MS) + 1, `alarms: ${alarms}`);
  assert.equal(st.m.size, rows - 2000, 'no counter, metric or erasure row touched by the sweeps');
  // The day close: reads the closing day's rows (counters and networks) plus a fixed few.
  const dayKeys = [...st.m.keys()].filter((k) => k.startsWith('d:2026-11-18:')).length;
  const r0 = st.reads;
  assert.equal(led.ctx.alarm, endOfDay(day0) + CLOSE_DELAY_MS);
  await fire(led.ctx.alarm);
  assert.ok(st.reads - r0 <= dayKeys * 2 + 120, `day close reads ${st.reads - r0} for ${dayKeys} rows`);
  assert.equal([...st.m.keys()].filter((k) => k.startsWith('d:')).length, 0);
  // Completed erasure statuses are deleted at their expiry through their index, by the alarm.
  assert.equal(led.ctx.alarm, day0 + ERASURE_STATUS_DAYS * DAY);
  await fire(day0 + ERASURE_STATUS_DAYS * DAY + 29);
  assert.equal([...st.m.keys()].filter((k) => k.startsWith('e:') || k.startsWith('x:')).length, 0);
  assert.equal(led.ctx.alarm, null);
});

test('a stop (Dev 6225424649 item 2): writes and intake close, but an accepted request stays answerable and the operator can still complete it', async () => {
  for (const stop of [{ AGENT_IDENTITY_EVAL: undefined }, { AGENT_ID_PEPPER: undefined }, { AGENT_ID_ERASURE_READY: 'off' }, { AGENT_NONCE_GLOBAL_PER_DAY: '0' }]) {
    const w = world(); const a = wallet();
    assert.equal((await w.put(a)).r.status, 201);
    const n = await w.nonce();
    const ej = await (await w.ask(a, 'erase')).json();
    assert.equal(ej.state, 'accepted');
    const stopped = { ...w.env, ...stop };
    const call = (path, init = {}) => handle(new Request(`https://yataverse.com${path}`, init), stopped, w.deps);
    // Writes are stopped: the flag or pepper removal makes AgentSIWE unknown; a nonce cap of 0 refuses nonces.
    const { b, cid } = block();
    const wr = await call(`/ipfs/${cid}`, { method: 'PUT', body: b, headers: { 'content-type': RAW, authorization: authFor(a, blockResource(cid), n) } });
    // (Stopping nonce issuance leaves a nonce issued before the stop usable until it expires.)
    if (!('AGENT_NONCE_GLOBAL_PER_DAY' in stop)) assert.equal(wr.status, 401, `${JSON.stringify(stop)} write ${wr.status}`);
    assert.notEqual((await call('/agent-id/nonce')).status, 200);
    // The same request ID: status, then the operator's pending list and completion, same authorization.
    assert.equal((await (await call(`/agent-id/requests/${ej.requestId}`)).json()).state, 'accepted');
    const op = { authorization: `Bearer ${OPERATOR_TOKEN}` };
    assert.equal((await call('/agent-id/erasures')).status, 401);
    const pending = (await (await call('/agent-id/erasures', { headers: op })).json()).pending;
    assert.deepEqual(pending.map((x) => x.requestId), [ej.requestId]);
    assert.equal((await call(`/agent-id/erasures/${ej.requestId}/complete`, { method: 'POST', headers: op })).status, 200);
    const st = await (await call(`/agent-id/requests/${ej.requestId}`)).json();
    assert.equal(st.message, `Deleted on ${st.completedAt}.`, JSON.stringify(stop));
  }
  // Production default (no ledger binding, no operator digest): nothing under /agent-id/ is served.
  assert.equal(erasureServiceOpen(ENV), false);
});

test('opening condition (Dev 6225424649 item 3): intake opens only when the operator digest passes the operator routes\' own check', async () => {
  const good = AGENT_ENV(doLedger()).AGENT_ID_OPERATOR_TOKEN_SHA256;
  assert.equal(tokenDigests(good).length, 1);
  assert.equal(tokenDigests(`${good.toUpperCase()}, ${'ab'.repeat(32)}`).length, 2);
  for (const bad of ['-', 'x'.repeat(64), good.slice(1), `${good},`, `${good},zz`, ' ', '', undefined, `${good}0`]) {
    assert.equal(tokenDigests(bad), null, String(bad));
    const w = world({ AGENT_ID_OPERATOR_TOKEN_SHA256: bad });
    assert.equal(w.cfg, null, String(bad));
    assert.equal(erasureServiceOpen(w.env), false);
    // Writes: AgentSIWE is an unknown scheme. Intake and nonces: not routed.
    const { b, cid } = block();
    const r = await handle(new Request(`https://yataverse.com/ipfs/${cid}`, { method: 'PUT', body: b,
      headers: { 'content-type': RAW, authorization: authFor(wallet(), blockResource(cid), 'x'.repeat(24)) } }), w.env, w.deps);
    assert.equal(r.status, 401); assert.equal((await r.json()).error, 'unauthorized');
    const baseline = (await handle(new Request('https://yataverse.com/no-such-path'), w.env, w.deps)).status;
    assert.equal((await handle(new Request('https://yataverse.com/agent-id/requests?action=erase', { method: 'POST' }), w.env, w.deps)).status, baseline);
    assert.equal((await handle(new Request('https://yataverse.com/agent-id/nonce'), w.env, w.deps)).status, baseline);
    assert.deepEqual(dataKeys(w.s), []);
  }
});

test('erasure plan input (Dev 6225673529): a requestId whose version listing is missing is pending, its entry and the request stay', async () => {
  const o = await ownershipWorld();
  for (const edit of [(r) => { delete r[o.a1]; return r; }, (r) => ({ ...r, [o.a1]: [] }), (r) => ({ ...r, [o.a1]: { versions: [] } }),
                      (r) => ({ ...r, [o.a1]: { listing: 'complete' } }), (r) => ({ ...r, [o.a1]: null })]) {
    const p = await operatorPlan(o.w, o.req, { edit });
    assert.equal(p.complete, false);
    assert.deepEqual(p.pending, [{ requestId: o.a1, reason: 'not-listed' }]);
    assert.ok(!p.deleteIndex.some((e) => e.endsWith(o.a1))); assert.ok(!p.skipped.some((x) => x.requestId === o.a1));
    assert.deepEqual(p.deleteIndex, [`1/${o.ha}/${o.a2}`]);   // the other request ID, fully listed, goes ahead
  }
});

test('erasure plan input: a listing that stopped part way is pending; the versions it did list are still judged', async () => {
  const o = await ownershipWorld();
  // Listed only an empty first page, or one version before the listing failed.
  for (const versions of [[], [{ versionId: 'current', bytes: o.receipt(o.a1) }]]) {
    const p = await operatorPlan(o.w, o.req, { edit: (r) => ({ ...r, [o.a1]: { listing: 'partial', versions } }) });
    assert.equal(p.complete, false);
    assert.deepEqual(p.pending, [{ requestId: o.a1, reason: 'listing-incomplete' }]);
    assert.ok(!p.deleteIndex.some((e) => e.endsWith(o.a1))); assert.ok(!p.skipped.some((x) => x.reason === 'no-receipt'));
    assert.equal(p.deleteVersions.filter((x) => x.requestId === o.a1).length, versions.length);
  }
});

test('erasure plan input: a complete listing with zero versions is stale (no receipt), so its entry is deleted', async () => {
  const o = await ownershipWorld();
  const p = await operatorPlan(o.w, o.req, { edit: (r) => ({ ...r, [o.a1]: { listing: 'complete', versions: [] } }) });
  assert.equal(p.complete, true); assert.deepEqual(p.pending, []);
  assert.deepEqual(p.skipped, [{ requestId: o.a1, reason: 'no-receipt' }]);
  assert.ok(p.deleteIndex.includes(`1/${o.ha}/${o.a1}`));
  assert.equal(p.deleteVersions.length, 1);   // a2 only
});
