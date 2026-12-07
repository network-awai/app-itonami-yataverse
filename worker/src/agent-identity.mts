// Agent identity evaluation (item 876): an AI agent makes its own ID on the spot by signing a
// SIWE message with a wallet key (did:pkh eip155 via EIP-191, or an ed25519 did:key), gets a
// small free quota, and falls back to x402 when the quota runs out (method A of the item).
//
// OFF BY DEFAULT. Nothing here runs unless every one of these is set (none is in wrangler.jsonc):
//   AGENT_IDENTITY_EVAL = "on", AGENT_ID_PEPPER (secret, 32+ chars), AGENT_ID_DOMAIN, AGENT_ID_URI,
//   AGENT_ID_TERMS_URL, AGENT_ID_POLICY_URL, and the AGENT_ID_LEDGER Durable Object binding.
// With the flag off, an `Authorization: AgentSIWE ...` write is handled exactly as before (an
// unknown scheme, 401), and the /agent-id/* paths are not routed.
//
// What is kept (Legal conditions 1 and 2, item 876):
// - The requester is HMAC-SHA-256(AGENT_ID_PEPPER, normalized DID). The wallet address, the DID
//   and the signed message are never stored or logged. The receipt holds that HMAC, the kind,
//   the CID, size, digest, request id and time.
// - A nonce is server-issued, single-use (deleted when used) and lives NONCE_TTL_S.
// - Free-quota counters are keyed by the requester HMAC, by an HMAC of the client network prefix
//   (IPv4 /24, IPv6 /48; the address itself is not kept) and by the day, and expire with the day.
//
// Legal condition 3: the SIWE statement must be exactly AGENT_ID_STATEMENT and `resources` must be
// exactly [terms URL, policy URL, the one write resource], in that order.
// Legal condition 5: POST /agent-id/requests with a signature over `yataverse:agent-id:erase` or
// `yataverse:agent-id:disclose` identifies the requester HMAC; the operator then removes or
// returns that HMAC's receipt records (receiptRequesterHex helps match them).
import crypto from 'node:crypto';
import { ed25519 } from '@noble/curves/ed25519';
import { secp256k1 } from '@noble/curves/secp256k1';
import { keccak_256 } from '@noble/hashes/sha3';
import { ed25519PubFromDidKey } from './cacao-auth.mts';
import { decodeDagCbor } from '../../src/dag-cbor.mts';

export const SCHEME = 'AgentSIWE';
export const NONCE_TTL_S = 180;
export const MAX_LIFETIME_S = 300;
export const CLOCK_SKEW_S = 30;
export const MAX_HEADER_CHARS = 6144;
export const ERASE_RESOURCE = 'yataverse:agent-id:erase';
export const DISCLOSE_RESOURCE = 'yataverse:agent-id:disclose';
export const AGENT_ID_STATEMENT =
  'Anything written to yataverse.com is public: anyone can read it by its CID and it is hard to withdraw. ' +
  'The holder of this wallet is responsible for what it writes.';

/**
 * Free-quota limits per UTC day (Decision msg_516a5d4a4181, 2026-12-08). Every value can be
 * overridden by an env var; counted only in the Durable Object (KV cannot hold a cap).
 */
export const DEFAULT_LIMITS = Object.freeze({
  idWrites: 20, idBytes: 4 * 1024 * 1024,           // per requester
  netWrites: 200, netBytes: 32 * 1024 * 1024,       // per network prefix (IPv4 /24, IPv6 /48)
  allWrites: 10_000, allBytes: 256 * 1024 * 1024,   // whole service at launch (the cost cap)
  nonceAll: 50_000,                                 // nonces issued by the whole service
});
const LIMIT_VARS = { idWrites: 'AGENT_FREE_ID_WRITES_PER_DAY', idBytes: 'AGENT_FREE_ID_BYTES_PER_DAY',
  netWrites: 'AGENT_FREE_NET_WRITES_PER_DAY', netBytes: 'AGENT_FREE_NET_BYTES_PER_DAY',
  allWrites: 'AGENT_FREE_GLOBAL_WRITES_PER_DAY', allBytes: 'AGENT_FREE_GLOBAL_BYTES_PER_DAY',
  nonceAll: 'AGENT_NONCE_GLOBAL_PER_DAY' };

/**
 * Abuse criteria (Decision msg_516a5d4a4181): the global cap reached on 3 days in a row, or the
 * top 10 networks using at least half of the global free quota on one day. Either one means:
 * halve the network caps (runbook §7) and report to Decision.
 */
export const ABUSE = Object.freeze({ capStreakDays: 3, top: 10, topShareOfCap: 0.5 });
const HISTORY_DAYS = 31;

export const isAgentSiwe = (authorization) => typeof authorization === 'string' && authorization.startsWith(`${SCHEME} `);

/** -> config, or null when the evaluation path is off (the default). */
export function agentIdentityConfig(env) {
  if (String(env.AGENT_IDENTITY_EVAL ?? '') !== 'on') return null;
  const pepper = String(env.AGENT_ID_PEPPER ?? '');
  const need = [env.AGENT_ID_DOMAIN, env.AGENT_ID_URI, env.AGENT_ID_TERMS_URL, env.AGENT_ID_POLICY_URL];
  if (pepper.length < 32 || need.some((v) => !v) || !env.AGENT_ID_LEDGER) return null;
  const limits = {};
  for (const [k, v] of Object.entries(LIMIT_VARS)) {
    const n = Number(env[v]); limits[k] = Number.isSafeInteger(n) && n >= 0 && env[v] !== undefined ? n : DEFAULT_LIMITS[k];
  }
  // Stop one ID: AGENT_ID_DENY lists requester HMACs (hex, comma-separated), as found in receipts.
  const denied = new Set(String(env.AGENT_ID_DENY ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean));
  return { pepper, domain: String(env.AGENT_ID_DOMAIN), uri: String(env.AGENT_ID_URI),
           terms: String(env.AGENT_ID_TERMS_URL), policy: String(env.AGENT_ID_POLICY_URL), limits, denied };
}

const hmac = (pepper, text) => new Uint8Array(crypto.createHmac('sha256', pepper).update(text).digest());
const hexOf = (b) => Buffer.from(b).toString('hex');

/** The requester recorded in receipts and used as the quota key: HMAC of the normalized DID. */
export const requesterHmac = (cfg, did) => hmac(cfg.pepper, `requester:${did}`);

/** HMAC of the client's network prefix (IPv4 /24, IPv6 /48). The address itself is not kept. */
export function networkKey(cfg, ip) {
  const s = String(ip ?? '');
  let prefix = 'unknown';
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) prefix = `v4:${s.split('.').slice(0, 3).join('.')}`;
  else if (s.includes(':')) {
    const [head, tail = ''] = s.toLowerCase().split('::');
    const h = head ? head.split(':') : []; const t = tail ? tail.split(':') : [];
    const full = s.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
    prefix = `v6:${full.slice(0, 3).map((x) => x.replace(/^0+(?=.)/, '')).join(':')}`;
  }
  return hexOf(hmac(cfg.pepper, `net:${prefix}`));
}

/** The SIWE (EIP-4361) text both key types sign. did:pkh carries its chain id, did:key uses 1. */
export function agentSiweMessage(p) {
  const pkh = /^did:pkh:eip155:(\d{1,10}):(0x[0-9a-fA-F]{40})$/.exec(p.iss);
  const address = pkh ? pkh[2] : String(p.iss).split(':').pop();
  return [`${p.domain} wants you to sign in with your Ethereum account:`, address, '', p.statement, '',
    `URI: ${p.aud}`, `Version: ${p.version}`, `Chain ID: ${pkh ? pkh[1] : '1'}`, `Nonce: ${p.nonce}`,
    `Issued At: ${p.iat}`, `Expiration Time: ${p.exp}`, 'Resources:', ...p.resources.map((r) => `- ${r}`)].join('\n');
}

const eip191 = (text) => {
  const m = Buffer.from(text, 'utf8');
  return keccak_256(Buffer.concat([Buffer.from(`\x19Ethereum Signed Message:\n${m.length}`, 'utf8'), m]));
};
/** Ethereum address (lowercase 0x...) that produced a 65-byte r||s||v EIP-191 signature, or null. */
export function recoverEip191(text, sigHex) {
  const m = /^0x([0-9a-f]{130})$/i.exec(String(sigHex ?? ''));
  if (!m) return null;
  const sig = Buffer.from(m[1], 'hex');
  let v = sig[64]; if (v >= 27) v -= 27;
  if (v !== 0 && v !== 1) return null;
  try {
    const s = secp256k1.Signature.fromCompact(sig.subarray(0, 64));
    if (s.hasHighS()) return null;  // one spelling per signature (EIP-2)
    const pub = s.addRecoveryBit(v).recoverPublicKey(eip191(text)).toRawBytes(false);
    return `0x${Buffer.from(keccak_256(pub.subarray(1))).subarray(12).toString('hex')}`;
  } catch { return null; }
}

const time = (s) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(s) ? Date.parse(s) : NaN);
const FIELDS = ['iss', 'domain', 'aud', 'version', 'nonce', 'iat', 'exp', 'statement', 'resources'];

/**
 * Check the signed message, not the nonce (the ledger consumes it). `resource` is what this
 * request does. -> { did, requester, nonce } or { error: [status, code] }.
 * The DID is normalized: a did:pkh is `did:pkh:eip155:<lowercase address>` (the chain id is
 * dropped, so one wallet is one requester on every chain).
 */
export function verifyAgentSiwe(authorization, resource, cfg, nowMs) {
  const deny = (code, status = 401) => ({ error: [status, code] });
  if (typeof authorization !== 'string' || authorization.length > MAX_HEADER_CHARS) return deny('agent-siwe-malformed');
  const m = /^AgentSIWE ([A-Za-z0-9_-]{16,})$/.exec(authorization);
  if (!m) return deny('agent-siwe-malformed');
  let env0;
  try { env0 = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')); } catch { return deny('agent-siwe-malformed'); }
  const p = env0?.p; const s = env0?.s;
  if (!p || typeof p !== 'object' || !s || typeof s !== 'object' || Object.keys(env0).length !== 2) return deny('agent-siwe-malformed');
  if (Object.keys(p).length !== FIELDS.length || FIELDS.some((k) => !(k in p))) return deny('agent-siwe-malformed');
  if (FIELDS.slice(0, 8).some((k) => typeof p[k] !== 'string') || !Array.isArray(p.resources)
      || p.resources.some((r) => typeof r !== 'string' || /[\r\n]/.test(r)) || FIELDS.slice(0, 8).some((k) => /[\r\n]/.test(p[k])))
    return deny('agent-siwe-malformed');
  const text = agentSiweMessage(p);
  let did;
  const pkh = /^did:pkh:eip155:\d{1,10}:(0x[0-9a-fA-F]{40})$/.exec(p.iss);
  if (s.t === 'EIP191' && pkh) {
    const addr = recoverEip191(text, s.s);
    if (!addr || addr !== pkh[1].toLowerCase()) return deny('agent-siwe-bad-signature');
    did = `did:pkh:eip155:${addr}`;
  } else if (s.t === 'EdDSA' && p.iss.startsWith('did:key:')) {
    const pub = ed25519PubFromDidKey(p.iss);
    if (!pub) return deny('agent-siwe-issuer-not-accepted');
    if (typeof s.s !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(s.s)) return deny('agent-siwe-bad-signature');
    const sig = Buffer.from(s.s, 'base64url');
    let ok = false;
    try { ok = sig.length === 64 && ed25519.verify(sig, Buffer.from(text, 'utf8'), pub); } catch { ok = false; }
    if (!ok) return deny('agent-siwe-bad-signature');
    did = p.iss;
  } else return deny('agent-siwe-issuer-not-accepted');
  // SIWE domain and URI binding: a message signed for another site is refused.
  if (p.domain !== cfg.domain || p.aud !== cfg.uri || p.version !== '1') return deny('agent-siwe-wrong-domain');
  const iat = time(p.iat); const exp = time(p.exp);
  if (Number.isNaN(iat) || Number.isNaN(exp)) return deny('agent-siwe-malformed');
  if (iat > nowMs + CLOCK_SKEW_S * 1000) return deny('agent-siwe-issued-in-the-future');
  if (exp <= nowMs) return deny('agent-siwe-expired');
  if (exp - iat > MAX_LIFETIME_S * 1000) return deny('agent-siwe-lifetime-too-long');
  if (p.statement !== AGENT_ID_STATEMENT) return deny('agent-siwe-terms-not-accepted', 403);
  const want = [cfg.terms, cfg.policy, resource];
  if (p.resources.length !== 3 || p.resources.some((r, i) => r !== want[i])) return deny('agent-siwe-resources-do-not-match', 403);
  return { did, requester: requesterHmac(cfg, did), nonce: p.nonce };
}

// --- The free-quota ledger ---------------------------------------------------------------
// One store interface ({get, put(key, value, expiresAtMs), delete, list(prefix)}) and one set of
// rules, so the Durable Object and the KV variant differ only in consistency.

const DAY_MS = 86_400_000;
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const endOfDay = (ms) => (Math.floor(ms / DAY_MS) + 1) * DAY_MS;

export function ledgerCore(store) {
  const live = async (key, nowMs) => {
    const v = await store.get(key);
    if (!v) return null;
    if (v.exp <= nowMs) { await store.delete(key); return null; }
    return v;
  };
  const api = {
    /** -> { nonce, expiresAt } or { error } when the service-wide nonce cap for the day is used. */
    async issueNonce(nowMs, limits = DEFAULT_LIMITS) {
      const key = `q:nonce:${dayOf(nowMs)}`; const exp = endOfDay(nowMs);
      const cur = (await live(key, nowMs)) ?? { writes: 0, bytes: 0, exp };
      if (cur.writes + 1 > limits.nonceAll) return { error: 'nonce-quota-exhausted' };
      await store.put(key, { ...cur, writes: cur.writes + 1 }, exp);
      const nonce = crypto.randomBytes(18).toString('base64url');
      await store.put(`n:${nonce}`, { exp: nowMs + NONCE_TTL_S * 1000 }, nowMs + NONCE_TTL_S * 1000);
      return { nonce, expiresAt: new Date(nowMs + NONCE_TTL_S * 1000).toISOString() };
    },
    /** true once per issued, unexpired nonce; the nonce is deleted when used. */
    async consumeNonce(nonce, nowMs) {
      if (typeof nonce !== 'string' || !/^[A-Za-z0-9_-]{24}$/.test(nonce)) return false;
      const v = await live(`n:${nonce}`, nowMs);
      if (!v) return false;
      await store.delete(`n:${nonce}`);
      return true;
    },
    /** Charge one write of `bytes` to the requester, its network and the whole service, or refuse. */
    async charge({ requesterHex, netHex, bytes, nowMs, limits }) {
      const day = dayOf(nowMs); const exp = endOfDay(nowMs);
      const keys = { id: `q:id:${requesterHex}:${day}`, net: `q:net:${netHex}:${day}`, all: `q:all:${day}` };
      const cur = {};
      for (const [k, key] of Object.entries(keys)) cur[k] = (await live(key, nowMs)) ?? { writes: 0, bytes: 0, exp };
      const over = [['all', 'allWrites', 'allBytes'], ['net', 'netWrites', 'netBytes'], ['id', 'idWrites', 'idBytes']]
        .find(([k, w, b]) => cur[k].writes + 1 > limits[w] || cur[k].bytes + bytes > limits[b]);
      if (over) {
        // The day the global cap was reached is kept (no identifier in it) for the abuse criteria.
        if (over[0] === 'all' && !(await live(`m:cap:${day}`, nowMs)))
          await store.put(`m:cap:${day}`, { exp: exp + HISTORY_DAYS * DAY_MS }, exp + HISTORY_DAYS * DAY_MS);
        return { ok: false, reason: `free-quota-exhausted-${over[0]}` };
      }
      for (const [k, key] of Object.entries(keys))
        await store.put(key, { writes: cur[k].writes + 1, bytes: cur[k].bytes + bytes, exp }, exp);
      return { ok: true };
    },
    /** Give back a charge whose write failed. */
    async refund({ requesterHex, netHex, bytes, nowMs }) {
      const day = dayOf(nowMs);
      for (const key of [`q:id:${requesterHex}:${day}`, `q:net:${netHex}:${day}`, `q:all:${day}`]) {
        const v = await live(key, nowMs);
        if (v) await store.put(key, { ...v, writes: Math.max(0, v.writes - 1), bytes: Math.max(0, v.bytes - bytes) }, v.exp);
      }
    },
    /** Erasure: drop every counter keyed by this requester. -> number removed. */
    async forget(requesterHex) {
      const keys = await store.list(`q:id:${requesterHex}:`);
      for (const k of keys) await store.delete(k);
      return keys.length;
    },
    /** Aggregates of one day: totals, networks, the top networks' share. No identifier leaves here. */
    async daySummary(nowMs, limits = DEFAULT_LIMITS) {
      const day = dayOf(nowMs);
      const all = (await live(`q:all:${day}`, nowMs)) ?? { writes: 0, bytes: 0 };
      const nets = [];
      for (const k of await store.list('q:net:')) {
        if (!k.endsWith(`:${day}`)) continue;
        const v = await live(k, nowMs); if (v) nets.push(v);
      }
      const top = (f) => nets.map(f).sort((a, b) => b - a).slice(0, ABUSE.top).reduce((a, b) => a + b, 0);
      const topBytes = top((v) => v.bytes); const topWrites = top((v) => v.writes);
      const r4 = (x) => Math.round(x * 10_000) / 10_000;
      return { day, writes: all.writes, bytes: all.bytes, networks: nets.length,
        capReached: Boolean(await live(`m:cap:${day}`, nowMs)), nonces: ((await live(`q:nonce:${day}`, nowMs)) ?? { writes: 0 }).writes,
        topBytes, topWrites,
        topShareOfCap: r4(Math.max(limits.allBytes ? topBytes / limits.allBytes : 0, limits.allWrites ? topWrites / limits.allWrites : 0)),
        topShareOfUsed: r4(all.bytes ? topBytes / all.bytes : 0) };
    },
    /** Keep today's aggregates for HISTORY_DAYS (run just before the day ends). */
    async closeDay(nowMs, limits = DEFAULT_LIMITS) {
      const sum = await api.daySummary(nowMs, limits);
      const old = await live(`m:day:${sum.day}`, nowMs);
      const exp = endOfDay(nowMs) + HISTORY_DAYS * DAY_MS;
      await store.put(`m:day:${sum.day}`, { ...sum, exp }, exp);
      const total = (await store.get('m:total')) ?? { writes: 0, bytes: 0, exp: Number.MAX_SAFE_INTEGER };
      await store.put('m:total', { ...total, writes: total.writes + sum.writes - (old?.writes ?? 0),
                                   bytes: total.bytes + sum.bytes - (old?.bytes ?? 0) }, Number.MAX_SAFE_INTEGER);
      return sum;
    },
    /**
     * What the abuse criteria need: today's live aggregates, the kept days, the run of days in a
     * row that reached the global cap, and the free bytes stored so far.
     */
    async metrics(nowMs, limits = DEFAULT_LIMITS) {
      const today = await api.daySummary(nowMs, limits);
      const days = [];
      for (const k of (await store.list('m:day:')).sort()) { const v = await live(k, nowMs); if (v && v.day !== today.day) days.push(v); }
      const capDays = new Set();
      for (const k of await store.list('m:cap:')) if (await live(k, nowMs)) capDays.add(k.slice('m:cap:'.length));
      let streak = 0;
      for (let t = Date.parse(`${today.day}T00:00:00Z`); capDays.has(dayOf(t)); t -= DAY_MS) streak++;
      if (streak === 0) for (let t = Date.parse(`${today.day}T00:00:00Z`) - DAY_MS; capDays.has(dayOf(t)); t -= DAY_MS) streak++;
      const total = (await store.get('m:total')) ?? { writes: 0, bytes: 0 };
      const worstShare = Math.max(today.topShareOfCap, ...days.map((d) => d.topShareOfCap ?? 0));
      return { today, days, capDays: [...capDays].sort(), capStreak: streak,
        storedFreeBytes: total.bytes + today.bytes, storedFreeWrites: total.writes + today.writes,
        abuse: { capStreak: streak >= ABUSE.capStreakDays, topNetworks: worstShare >= ABUSE.topShareOfCap,
                 action: streak >= ABUSE.capStreakDays || worstShare >= ABUSE.topShareOfCap
                   ? 'halve AGENT_FREE_NET_* (runbook §7) and report to Decision' : null } };
    },
    /** Delete expired nonces and counters (the Durable Object runs this from its alarm). */
    async sweep(nowMs) {
      let n = 0;
      for (const prefix of ['n:', 'q:', 'm:']) for (const k of await store.list(prefix)) { if (!(await live(k, nowMs))) n++; }
      return n;
    },
  };
  return api;
}

/** Adapter for Durable Object storage (strongly consistent, one writer). */
export const doStorage = (storage) => ({
  get: (k) => storage.get(k), put: (k, v) => storage.put(k, v), delete: (k) => storage.delete(k),
  list: async (prefix) => [...(await storage.list({ prefix })).keys()],
});
/** Adapter for Workers KV (eventually consistent, no compare-and-set). Used only by the evaluation. */
export const kvStorage = (kv) => ({
  get: (k) => kv.get(k, 'json'),
  put: (k, v, expMs) => kv.put(k, JSON.stringify(v), { expiration: Math.ceil(expMs / 1000) }),
  delete: (k) => kv.delete(k),
  list: async (prefix) => (await kv.list({ prefix })).keys.map((x) => x.name),
});

/**
 * Durable Object SQLite storage as the ledger store. Every statement reports the rows it read and
 * wrote (the billed units), summed in `usage`.
 */
export function sqlStorage(sql) {
  const usage = { rowsRead: 0, rowsWritten: 0 };
  const run = (q, ...a) => { const c = sql.exec(q, ...a); const rows = c.toArray(); usage.rowsRead += c.rowsRead; usage.rowsWritten += c.rowsWritten; return rows; };
  run('CREATE TABLE IF NOT EXISTS ledger (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID');
  return {
    usage,
    get: async (k) => { const r = run('SELECT v FROM ledger WHERE k = ?', k); return r.length ? JSON.parse(r[0].v) : null; },
    put: async (k, v) => { run('INSERT INTO ledger (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, JSON.stringify(v)); },
    delete: async (k) => { run('DELETE FROM ledger WHERE k = ?', k); },
    list: async (prefix) => run('SELECT k FROM ledger WHERE k >= ? AND k < ?', prefix, `${prefix}\uffff`).map((r) => r.k),
  };
}

const alarmAt = (nowMs) => endOfDay(nowMs) - 60_000;

/**
 * The ledger as one Durable Object (`idFromName("agent-id-ledger-v0")`), SQLite-backed. Its methods
 * only touch its own synchronous SQL storage, so calls run one at a time and the check-then-write
 * in charge() cannot interleave. The alarm, one minute before each UTC day ends, keeps the day's
 * aggregates and deletes what has expired. The Workers runtime class (extends DurableObject) is in
 * agent-id-ledger-do.mts, which only entry.mts imports.
 */
export class AgentIdLedgerCore {
  constructor(ctx, env = {}) {
    this.ctx = ctx; this.store = sqlStorage(ctx.storage.sql); this.core = ledgerCore(this.store);
    this.limits = (agentIdentityConfig({ ...env, AGENT_IDENTITY_EVAL: 'on', AGENT_ID_PEPPER: 'x'.repeat(32),
      AGENT_ID_DOMAIN: '-', AGENT_ID_URI: '-', AGENT_ID_TERMS_URL: '-', AGENT_ID_POLICY_URL: '-', AGENT_ID_LEDGER: {} }) ?? { limits: DEFAULT_LIMITS }).limits;
  }
  async issueNonce(nowMs, limits) { await this.arm(nowMs); return this.core.issueNonce(nowMs, limits ?? this.limits); }
  consumeNonce(nonce, nowMs) { return this.core.consumeNonce(nonce, nowMs); }
  charge(a) { return this.core.charge(a); }
  refund(a) { return this.core.refund(a); }
  forget(h) { return this.core.forget(h); }
  metrics(nowMs, limits) { return this.core.metrics(nowMs, limits ?? this.limits); }
  usage() { return { ...this.store.usage }; }
  async alarm() {
    const now = Date.now();
    await this.core.closeDay(now, this.limits);
    await this.core.sweep(now);
    await this.ctx.storage.setAlarm(alarmAt(now + 120_000));
  }
  async arm(nowMs) { if ((await this.ctx.storage.getAlarm()) == null) await this.ctx.storage.setAlarm(alarmAt(nowMs)); }
}

/** The ledger stub for this request. */
export function ledgerFor(env) {
  const ns = env.AGENT_ID_LEDGER;
  return typeof ns?.idFromName === 'function' ? ns.get(ns.idFromName('agent-id-ledger-v0')) : ns;
}

/** The requester (hex) of a stored receipt record, or null: lets the operator find one person's receipts. */
export function receiptRequesterHex(bytes) {
  try {
    const v = decodeDagCbor(bytes).value;
    const walk = (x, depth) => {
      if (depth > 4 || !(x instanceof Map)) return null;
      const r = x.get('requester');
      if (r instanceof Uint8Array && r.length === 32) return hexOf(r);
      for (const y of x.values()) { const f = walk(y, depth + 1); if (f) return f; }
      return null;
    };
    return walk(v, 0);
  } catch { return null; }
}
