// Agent identity evaluation (item 876): synthetic load against the flag-gated method A path.
// Local only: in-memory B2, in-memory Durable Object stand-in, simulated KV. Keys are generated in
// memory and dropped. Writes the measured numbers as JSON to the path given (default: stdout).
//   node scripts/agent-identity-eval.mts [.agent-output/876/results.json]
import fs from 'node:fs';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { handle } from '../worker/src/index.mts';
import { rawCid } from '../src/cid.mts';
import { blockResource } from '../src/cacao.mts';
import { ledgerCore, DEFAULT_LIMITS, verifyAgentSiwe, agentIdentityConfig } from '../worker/src/agent-identity.mts';
import { fakeStore, NOW } from '../test/worker-fixtures.mts';
import { AGENT_ENV, wallet, edKey, authFor, doLedger, memStorage, kvSim } from '../test/agent-identity-fixtures.mts';

const out = {};
const nowMs = NOW().getTime();

// 1. Quota accuracy under concurrent requests: Durable Object vs KV.
out.concurrency = [];
for (const conc of [50, 200, 1000]) for (const locations of [1, 4, 16]) {
  const limits = { ...DEFAULT_LIMITS, idWrites: 50, idBytes: 1e15, allWrites: 1e9 };
  const req = { requesterHex: 'aa'.repeat(32), netHex: 'bb'.repeat(32), bytes: 1024, nowMs, limits };
  const d = doLedger();
  const doOk = (await Promise.all(Array.from({ length: conc }, () => d.charge(req)))).filter((x) => x.ok).length;
  const kv = kvSim({ locations, seed: conc * 31 + locations });
  const kvOk = (await Promise.all(Array.from({ length: conc }, (_, i) => kv.at(i).charge(req)))).filter((x) => x.ok).length;
  // Sequential requests spread over locations, 1 s apart: KV's 60 s read cache alone lets each location overshoot.
  const kv2 = kvSim({ locations, seed: 7 + locations });
  let seqOk = 0;
  for (let i = 0; i < conc; i++) { kv2.advance(1000); if ((await kv2.at(i).charge(req)).ok) seqOk++; }
  out.concurrency.push({ concurrent: conc, locations, cap: 50, durableObject: doOk, kvParallel: kvOk, kvSequential1s: seqOk });
}

// 2. Sybil leak of free quota per UTC day with the proposed caps.
const L = DEFAULT_LIMITS;
async function leak({ wallets, networks, perWallet, size }) {
  const core = ledgerCore(memStorage()); let bytes = 0, writes = 0;
  for (let w = 0; w < wallets; w++) for (let i = 0; i < perWallet; i++) {
    const r = await core.charge({ requesterHex: `w${w}`, netHex: `n${w % networks}`, bytes: size, nowMs, limits: L });
    if (r.ok) { bytes += size; writes++; }
  }
  return { wallets, networks, attemptsPerWallet: perWallet, writeBytes: size, freeWrites: writes, freeBytes: bytes };
}
out.limits = L;
out.sybil = [
  { scenario: 'one wallet, one network', ...(await leak({ wallets: 1, networks: 1, perWallet: 1000, size: 200 * 1024 })) },
  { scenario: '1,000 wallets, one network (/24)', ...(await leak({ wallets: 1000, networks: 1, perWallet: 30, size: 200 * 1024 })) },
  { scenario: '1,000 wallets over 50 networks (cloud IPs)', ...(await leak({ wallets: 1000, networks: 50, perWallet: 30, size: 200 * 1024 })) },
  { scenario: '20,000 wallets over 5,000 networks (botnet)', ...(await leak({ wallets: 20000, networks: 5000, perWallet: 20, size: 200 * 1024 })) },
];

// 3. B2 traffic per free write, end to end through the Worker (in-memory B2).
{
  const s = fakeStore(); const ledger = doLedger(); const env = AGENT_ENV(ledger, { MAX_BLOCK_BYTES: String(1 << 20) });
  const deps = { fetchImpl: s.fetchImpl, now: NOW, log: () => {} };
  const keys = Array.from({ length: 50 }, (_, i) => (i % 2 ? wallet() : edKey()));
  const N = 500, SIZE = 4096; let ok = 0;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) {
    const b = crypto.randomBytes(SIZE); const cid = rawCid(b);
    const nonce = (await (await handle(new Request('https://yataverse.com/agent-id/nonce'), env, deps)).json()).nonce;
    const r = await handle(new Request(`https://yataverse.com/ipfs/${cid}`, { method: 'PUT', body: b, headers: {
      'content-type': 'application/vnd.ipld.raw', authorization: authFor(keys[i % keys.length], blockResource(cid), nonce),
      'cf-connecting-ip': `100.64.${i % 200}.1` } }), env, deps);
    if (r.status === 201) ok++;
  }
  const ms = performance.now() - t0;
  const b2 = s.log.filter((l) => l.host.includes('backblazeb2'));
  const stored = [...s.objects.entries()];
  const receiptBytes = stored.filter(([k]) => k.startsWith('ipld/receipts/')).reduce((a, [, v]) => a + v.length, 0);
  const dataBytes = stored.filter(([k]) => !k.startsWith('ipld/receipts/')).reduce((a, [, v]) => a + v.length, 0);
  out.b2 = { writes: N, accepted: ok, blockBytes: SIZE,
    puts: b2.filter((l) => l.method === 'PUT').length, gets: b2.filter((l) => l.method === 'GET').length,
    heads: b2.filter((l) => l.method === 'HEAD').length, objects: stored.length,
    dataBytes, receiptBytes, receiptBytesPerWrite: Math.round(receiptBytes / ok),
    ledgerRowsAfter: ledger.storage.m.size, localMsPerWrite: +(ms / N).toFixed(2) };
}

// 4. Signature check cost on this machine (an indication of Worker CPU, not a measurement of it).
{
  const env = AGENT_ENV(doLedger()); const cfg = agentIdentityConfig(env);
  for (const [name, k] of [['did:pkh EIP-191 (secp256k1 recover)', wallet()], ['did:key Ed25519', edKey()]]) {
    const a = authFor(k, blockResource('bafkqaaa'), 'n'.repeat(24));
    for (let i = 0; i < 20; i++) verifyAgentSiwe(a, blockResource('bafkqaaa'), cfg, nowMs);
    const t0 = performance.now(); const n = 200;
    for (let i = 0; i < n; i++) verifyAgentSiwe(a, blockResource('bafkqaaa'), cfg, nowMs);
    (out.verifyMs ??= {})[name] = +((performance.now() - t0) / n).toFixed(3);
  }
}

const text = JSON.stringify(out, null, 2);
if (process.argv[2]) fs.writeFileSync(process.argv[2], text + '\n'); else console.log(text);
