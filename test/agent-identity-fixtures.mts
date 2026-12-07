// Synthetic wallets, signed messages and ledgers for the agent identity evaluation (item 876).
// Every key is generated in memory for one run and never written anywhere.
import crypto from 'node:crypto';
import { secp256k1 } from '@noble/curves/secp256k1';
import { keccak_256 } from '@noble/hashes/sha3';
import { keyFromSeed } from '../src/cacao.mts';
import { agentSiweMessage, AGENT_ID_STATEMENT, ledgerCore, kvStorage } from '../worker/src/agent-identity.mts';
import { ENV, NOW } from './worker-fixtures.mts';

export const TERMS = 'https://yataverse.com/terms';
export const POLICY = 'https://yataverse.com/privacy';
export const AGENT_ENV = (ledger, extra = {}) => ({
  ...ENV, AGENT_IDENTITY_EVAL: 'on', AGENT_ID_PEPPER: crypto.randomBytes(32).toString('base64url'),
  AGENT_ID_DOMAIN: 'yataverse.com', AGENT_ID_URI: 'https://yataverse.com', AGENT_ID_TERMS_URL: TERMS,
  AGENT_ID_POLICY_URL: POLICY, AGENT_ID_LEDGER: ledger, ...extra,
});
export const X402_ENV = {
  X402_PAY_TO: '0x000000000000000000000000000000000000dEaD', X402_NETWORK: 'eip155:8453',
  X402_FACILITATOR_URL: 'https://facilitator.example', X402_PRICE_PER_MIB: '10000', X402_PRICE_MIN: '1000',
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

/** Strongly consistent map storage with expiry (what one Durable Object's storage behaves like). */
export function memStorage() {
  const m = new Map();
  return { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); },
           list: async (prefix) => [...m.keys()].filter((k) => k.startsWith(prefix)) };
}
/**
 * A Durable Object stand-in: one instance, and calls run one at a time (the input gate), so the
 * check-then-write in charge() is atomic.
 */
export function doLedger() {
  const storage = memStorage(); const core = ledgerCore(storage); let tail = Promise.resolve();
  const serial = (f) => (...a) => { const r = tail.then(() => f(...a)); tail = r.catch(() => {}); return r; };
  const stub = Object.fromEntries(['issueNonce', 'consumeNonce', 'charge', 'refund', 'forget', 'sweep', 'daySummary', 'closeDay', 'metrics'].map((k) => [k, serial(core[k])]));
  return { ...stub, storage };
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
  const cores = caches.map((_, i) => ledgerCore(kvStorage(kvAt(i))));
  return { truth, cores, at: (i) => cores[i % locations], advance: (ms) => { clock += ms; } };
}
