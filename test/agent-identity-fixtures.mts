// Synthetic wallets, signed messages and ledgers for the agent identity evaluation (item 876).
// Every key is generated in memory for one run and never written anywhere.
import crypto from 'node:crypto';
import { secp256k1 } from '@noble/curves/secp256k1';
import { keccak_256 } from '@noble/hashes/sha3';
import { keyFromSeed } from '../src/cacao.mts';
import { agentSiweMessage, AGENT_ID_STATEMENT, AgentIdLedgerCore } from '../worker/src/agent-identity.mts';
import { ENV, NOW } from './worker-fixtures.mts';

export const TERMS = 'https://yataverse.com/terms';
export const POLICY = 'https://yataverse.com/privacy';
/** The operator token of the test env (throwaway, per run). */
export const OPERATOR_TOKEN = crypto.randomBytes(24).toString('base64url');
export const AGENT_ENV = (ledger, extra = {}) => ({
  ...ENV, AGENT_IDENTITY_EVAL: 'on', AGENT_ID_PEPPER: crypto.randomBytes(32).toString('base64url'),
  AGENT_ID_DOMAIN: 'yataverse.com', AGENT_ID_URI: 'https://yataverse.com', AGENT_ID_TERMS_URL: TERMS,
  AGENT_ID_POLICY_URL: POLICY, AGENT_ID_LEDGER: ledger,
  AGENT_ID_ERASURE_READY: 'on', AGENT_ID_OPERATOR_TOKEN_SHA256: crypto.createHash('sha256').update(OPERATOR_TOKEN).digest('hex'), ...extra,
});
export const X402_ENV = {
  X402_PAY_TO: '0x000000000000000000000000000000000000dEaD', X402_NETWORK: 'eip155:8453',
  X402_FACILITATOR_URL: 'https://facilitator.example', RESERVATION_URL: 'https://reserve.example/v1/reservations', X402_PRICE_PER_MIB: '10000', X402_PRICE_MIN: '1000',
};

/** A throwaway Ethereum wallet: did:pkh and an EIP-191 signer. */
export function wallet(chainId = 8453) {
  const priv = secp256k1.utils.randomPrivateKey();
  const pub = secp256k1.getPublicKey(priv, false);
  const lower = `0x${Buffer.from(keccak_256(pub.subarray(1))).subarray(12).toString('hex')}`;
  const h = Buffer.from(keccak_256(Buffer.from(lower.slice(2)))).toString('hex');
  const checksummed = `0x${[...lower.slice(2)].map((c, i) => (parseInt(h[i], 16) >= 8 ? c.toUpperCase() : c)).join('')}`;
  return {
    did: `did:pkh:eip155:${chainId}:${checksummed}`, address: lower, checksummed, t: 'EIP191',
    withChain: (c, spelling = checksummed) => ({ ...wallet.signerOf(priv), did: `did:pkh:eip155:${c}:${spelling}`, address: lower }),
    ...wallet.signerOf(priv),
  };
}
wallet.signerOf = (priv) => ({
  t: 'EIP191',
  sign(text) {
    const m = Buffer.from(text, 'utf8');
    const digest = keccak_256(Buffer.concat([Buffer.from(`\x19Ethereum Signed Message:\n${m.length}`), m]));
    const sig = secp256k1.sign(digest, priv);
    return `0x${Buffer.from(sig.toCompactRawBytes()).toString('hex')}${(27 + sig.recovery).toString(16)}`;
  },
});

/** A throwaway ed25519 did:key. */
export function edKey() {
  const k = keyFromSeed(crypto.randomBytes(32));
  return { did: k.did, t: 'EdDSA', sign: (text) => crypto.sign(null, Buffer.from(text, 'utf8'), k.privateKey).toString('base64url') };
}

const utc = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
/** `Authorization: AgentSIWE ...` for one resource. `over` replaces message fields after defaults. */
export function authFor(key, resource, nonce, over = {}) {
  const now = NOW().getTime();
  const p = { iss: key.did, domain: 'yataverse.com', aud: 'https://yataverse.com', version: '1', nonce,
              iat: utc(now - 5000), exp: utc(now + 120_000), statement: AGENT_ID_STATEMENT,
              resources: [TERMS, POLICY, resource], ...over };
  const s = { t: key.t, s: key.sign(agentSiweMessage(p)) };
  return `AgentSIWE ${Buffer.from(JSON.stringify({ p, s })).toString('base64url')}`;
}

/**
 * Strongly consistent map storage with expiry and transactions (what one Durable Object's SQLite
 * storage behaves like). `failOn(key)` makes the next put of that key throw, to test rollback.
 */
export function memStorage() {
  const m = new Map(); let fail = null;
  const store = {
    m, writes: 0, reads: 0,
    get: (k) => { const r = m.get(k) ?? null; if (r) store.reads++; return r; },
    put: (k, v, exp) => { if (fail && k.startsWith(fail)) { fail = null; throw new Error('injected'); } store.writes++; m.set(k, { v: structuredClone(v), exp }); },
    delete: (k) => { if (m.delete(k)) store.writes++; },
    list: (prefix, upTo) => { const ks = [...m.keys()].filter((k) => k.startsWith(prefix) && (!upTo || k < upTo)).sort(); store.reads += ks.length; return ks; },
    first: (prefix) => { const k = [...m.keys()].filter((x) => x.startsWith(prefix)).sort()[0] ?? null; if (k) store.reads++; return k; },
    tx: (fn) => { const snap = new Map([...m].map(([k, v]) => [k, structuredClone(v)])); try { return fn(); } catch (e) { m.clear(); for (const [k, v] of snap) m.set(k, v); throw e; } },
    failOn: (prefix) => { fail = prefix; },
  };
  return store;
}
/** A fake Durable Object context: the alarm is recorded, not run. */
export function fakeCtx() {
  const ctx = { alarm: null, storage: { getAlarm: async () => ctx.alarm, setAlarm: async (t) => { ctx.alarm = t; }, deleteAlarm: async () => { ctx.alarm = null; } } };
  return ctx;
}
/** The ledger Durable Object's logic (AgentIdLedgerCore) over in-memory storage. */
export function doLedger(env = {}) {
  const storage = memStorage(); const ctx = fakeCtx();
  const led = new AgentIdLedgerCore(ctx, env, storage);
  return Object.assign(led, { storage, ctx });
}

/**
 * KV has no transactions and no compare-and-set: the same check-then-write as the ledger's
 * charge(), over KV's async get and put. Used only to show that KV cannot hold a cap.
 */
async function kvCharge(kv, { requesterHex, bytes, nowMs, limits }) {
  const key = `q:id:${requesterHex}:${new Date(nowMs).toISOString().slice(0, 10)}`;
  const cur = (await kv.get(key, 'json')) ?? { writes: 0, bytes: 0 };
  if (cur.writes + 1 > limits.idWrites || cur.bytes + bytes > limits.idBytes) return { ok: false };
  await kv.put(key, JSON.stringify({ writes: cur.writes + 1, bytes: cur.bytes + bytes }));
  return { ok: true };
}

/**
 * A Workers KV stand-in with its documented behaviour: no compare-and-set, writes take time to
 * land, and each location may serve a cached read for up to `cacheMs` (KV's default cacheTtl is
 * 60 s). `locations` workers share the store; deterministic latency from a seed.
 */
export function kvSim({ locations = 4, writeLagMs = 20, cacheMs = 60_000, seed = 1 } = {}) {
  const truth = new Map(); let clock = 0; let s = seed;
  const rnd = () => { s = (s * 1103515245 + 12345) % 2 ** 31; return s / 2 ** 31; };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const caches = Array.from({ length: locations }, () => new Map());
  const kvAt = (loc) => ({
    async get(k) {
      await sleep(rnd() * 3);
      const c = caches[loc].get(k);
      if (c && clock - c.at < cacheMs) return c.v;
      const v = truth.has(k) ? JSON.parse(truth.get(k)) : null;
      caches[loc].set(k, { v, at: clock });
      return v;
    },
    // A location sees its own write at once and keeps serving it from its cache; other locations
    // keep their older cached reads until those age out.
    async put(k, v) { await sleep(rnd() * writeLagMs); truth.set(k, v); caches[loc].set(k, { v: JSON.parse(v), at: clock }); },
    async delete(k) { await sleep(rnd() * writeLagMs); truth.delete(k); caches[loc].set(k, { v: null, at: clock }); },
    async list({ prefix }) { return { keys: [...truth.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }; },
  });
  const cores = caches.map((_, i) => ({ charge: (req) => kvCharge(kvAt(i), req) }));
  return { truth, cores, at: (i) => cores[i % locations], advance: (ms) => { clock += ms; } };
}
