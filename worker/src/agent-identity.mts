// Agent identity evaluation (item 876): an AI agent makes its own ID on the spot by signing a
// SIWE message with a wallet key (did:pkh eip155 via EIP-191, or an ed25519 did:key), gets a
// small free quota, and falls back to x402 when the quota runs out (method A of the item).
//
// OFF BY DEFAULT. Nothing here runs unless every one of these is set (none is in wrangler.jsonc):
//   AGENT_IDENTITY_EVAL = "on", AGENT_ID_PEPPER (secret, 32+ chars), AGENT_ID_DOMAIN, AGENT_ID_URI,
//   AGENT_ID_TERMS_URL, AGENT_ID_POLICY_URL, the AGENT_ID_LEDGER Durable Object binding, and the
//   opening condition AGENT_ID_ERASURE_READY = "on" with AGENT_ID_OPERATOR_TOKEN_SHA256 (secret).
// With the flag off, an `Authorization: AgentSIWE ...` write is handled exactly as before (an
// unknown scheme, 401), and the /agent-id/* paths are not routed.
//
// What is kept (Legal conditions 1 and 2, item 876):
// - The requester is HMAC-SHA-256(AGENT_ID_PEPPER, normalized DID), under a pepper version. The
//   wallet address, the DID and the signed message are never stored or logged. The receipt holds
//   that HMAC, the kind, the CID, size, digest, request id and time. An empty index entry
//   receipts/by-requester/<pepper version>/<HMAC>/<requestId> is written with each receipt.
// - A nonce is server-issued, single-use (deleted when used); unused, it stops working at its
//   expiry (NONCE_TTL_S) and the ledger's alarm deletes it within NONCE_SWEEP_MS after that.
// - The per-ID counter is {writes, bytes} keyed by the requester HMAC and the day, and expires
//   exactly at the end of the UTC day; erasure keeps it (Legal msg_7f3fddbbb537). Network counters
//   are keyed by an HMAC of the IPv4 /24 or IPv6 /48 (the address is not kept) and are deleted
//   when the completed day is closed.
//
// Legal condition 3: the SIWE statement must be exactly AGENT_ID_STATEMENT and `resources` must be
// exactly [terms URL, policy URL, the one write resource], in that order.
// Legal condition 5: POST /agent-id/requests with a signature over `yataverse:agent-id:erase` or
// `yataverse:agent-id:disclose` identifies the requester HMAC under every pepper version. Erasure
// is accepted with a request ID; the operator deletes the receipts and index entries and marks it
// complete; GET /agent-id/requests/<id> answers the status (runbook §5).
import crypto from 'node:crypto';
import { secp256k1 } from '@noble/curves/secp256k1';
import { keccak_256 } from '@noble/hashes/sha3';
import { ed25519PubFromDidKey, verifyEd25519Strict } from './cacao-auth.mts';
import { decodeDagCbor } from '../../src/dag-cbor.mts';

export const SCHEME = 'AgentSIWE';
export const NONCE_TTL_S = 180;
export const MAX_LIFETIME_S = 300;
export const CLOCK_SKEW_S = 30;
export const MAX_HEADER_CHARS = 6144;
export const ERASE_RESOURCE = 'yataverse:agent-id:erase';
export const DISCLOSE_RESOURCE = 'yataverse:agent-id:disclose';
/**
 * Erasure is two steps (Legal msg_1241c6719fc4, APPI art. 35(7)): on the verified signature the
 * request is accepted (never "deleted"); once the operator has deleted the receipts and index
 * entries, the status looked up by request ID says so, and names any part kept and why.
 */
export const erasureAcceptance = (requestId, statusUrl) =>
  `We have received your erasure request (request ID ${requestId}). ` +
  'Your publishing records and their index entries will be deleted, normally within the same UTC day. ' +
  "Today's free-quota counter (write count and bytes only) remains until the end of the current UTC day " +
  'so that the free allowance is not reset, and is then deleted automatically. ' +
  `You can check the status at ${statusUrl} with this request ID.`;
/** Why a receipt may be kept after an erasure request (APPI art. 36: the requester is told why). */
export const KEPT_REASONS = Object.freeze({
  'legal-hold': 'they are under a legal hold (a dispute, a preservation request or a fraud investigation)',
});
export function erasureStatusText(rec) {
  if (rec.state !== 'complete') return `Your erasure request was received on ${rec.acceptedAt} and is being processed.`;
  const kept = rec.kept?.count ? ` Part of your records was not deleted: ${rec.kept.count} record(s) are kept because ${KEPT_REASONS[rec.kept.reason]}.` : '';
  return `Deleted on ${rec.completedAt}.${kept}`;
}
/** How long a completed erasure request's status (no requester in it) stays answerable. */
export const ERASURE_STATUS_DAYS = 90;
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
 * halve the network caps (runbook §4) and report to Decision.
 */
export const ABUSE = Object.freeze({ capStreakDays: 3, top: 10, topShareOfCap: 0.5 });
const HISTORY_DAYS = 31;

export const isAgentSiwe = (authorization) => typeof authorization === 'string' && authorization.startsWith(`${SCHEME} `);

/**
 * A configured token setting (comma-separated SHA-256 hex digests) -> the digests, or null when it
 * is empty or any entry is malformed. The operator routes authenticate with this and the opening
 * condition requires it, so intake never opens on an operator setting that cannot authenticate.
 */
export function tokenDigests(configured) {
  if (typeof configured !== 'string' || !configured.trim()) return null;
  const hs = configured.split(',').map((x) => x.trim().toLowerCase());
  return hs.every((h) => /^[0-9a-f]{64}$/.test(h)) ? hs.map((h) => Buffer.from(h, 'hex')) : null;
}
/** Bearer token -> true when its SHA-256 matches one of tokenDigests(configured). */
export function operatorAllowed(authorization, configured) {
  const ds = tokenDigests(configured);
  const m = /^Bearer ([\x21-\x7e]{16,512})$/.exec(authorization ?? '');
  if (!ds || !m) return false;
  const got = crypto.createHash('sha256').update(m[1]).digest();
  let ok = false;
  for (const d of ds) if (crypto.timingSafeEqual(got, d)) ok = true;
  return ok;
}
/**
 * The erasure service (status by request ID, operator pending list and completion) stays open
 * whenever the ledger binding and a valid operator digest are set, also after intake and writes
 * are stopped (AGENT_IDENTITY_EVAL off, AGENT_ID_PEPPER deleted, AGENT_ID_ERASURE_READY off), so
 * requests already accepted are still processed and answerable.
 */
export const erasureServiceOpen = (env) => Boolean(env.AGENT_ID_LEDGER) && tokenDigests(env.AGENT_ID_OPERATOR_TOKEN_SHA256) !== null;

/** -> config, or null when the evaluation path is off (the default). */
export function agentIdentityConfig(env) {
  if (String(env.AGENT_IDENTITY_EVAL ?? '') !== 'on') return null;
  const pepper = String(env.AGENT_ID_PEPPER ?? '');
  const need = [env.AGENT_ID_DOMAIN, env.AGENT_ID_URI, env.AGENT_ID_TERMS_URL, env.AGENT_ID_POLICY_URL];
  if (pepper.length < 32 || need.some((v) => !v) || !env.AGENT_ID_LEDGER) return null;
  // Opening condition (Legal msg_1241c6719fc4 (3), condition 5): erasure must actually work before
  // the path opens, so it stays off until the operator says the admin key is approved and the
  // procedure is running (AGENT_ID_ERASURE_READY=on) and the operator token for it is set.
  // The operator digest must pass the same check the operator routes authenticate with.
  if (String(env.AGENT_ID_ERASURE_READY ?? '') !== 'on' || !tokenDigests(env.AGENT_ID_OPERATOR_TOKEN_SHA256)) return null;
  const limits = {};
  for (const [k, v] of Object.entries(LIMIT_VARS)) {
    const n = Number(env[v]); limits[k] = Number.isSafeInteger(n) && n >= 0 && env[v] !== undefined ? n : DEFAULT_LIMITS[k];
  }
  // Stop one ID: AGENT_ID_DENY lists requester HMACs (hex, comma-separated), as found in receipts.
  const denied = new Set(String(env.AGENT_ID_DENY ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean));
  // Pepper versions (runbook §6). Each has a role:
  //   current  AGENT_ID_PEPPER / AGENT_ID_PEPPER_VERSION: names new requesters; lookup, deny, quota.
  //   next     AGENT_ID_NEXT_PEPPER / AGENT_ID_NEXT_PEPPER_VERSION, staged one deploy before a
  //            rotation so old and new deploys both count the day's quota under both versions.
  //   retired  secret AGENT_ID_RETIRED_PEPPERS, JSON {"<version>": "<pepper>"}: lookup (erasure,
  //            disclosure), deny and quota while that version's receipts may exist; written as
  //            {"<version>": {"pepper": "<pepper>", "lookup": false}} after that, deny only, so a
  //            denied ID stays denied after the lookup period ends.
  const ver = /^[a-z0-9]{1,8}$/;
  const pepperVersion = String(env.AGENT_ID_PEPPER_VERSION ?? '1');
  if (!ver.test(pepperVersion)) return null;
  const peppers = [{ version: pepperVersion, pepper, lookup: true, quota: true }];
  if (env.AGENT_ID_NEXT_PEPPER !== undefined || env.AGENT_ID_NEXT_PEPPER_VERSION !== undefined) {
    const v = String(env.AGENT_ID_NEXT_PEPPER_VERSION ?? ''); const p = String(env.AGENT_ID_NEXT_PEPPER ?? '');
    if (!ver.test(v) || v === pepperVersion || p.length < 32) return null;
    peppers.push({ version: v, pepper: p, lookup: false, quota: true });
  }
  let retired = {};
  try { retired = env.AGENT_ID_RETIRED_PEPPERS ? JSON.parse(String(env.AGENT_ID_RETIRED_PEPPERS)) : {}; } catch { return null; }
  for (const [v, e] of Object.entries(retired ?? {})) {
    const p = typeof e === 'string' ? e : e?.pepper; const lookup = typeof e === 'string' || e?.lookup !== false;
    if (!ver.test(v) || typeof p !== 'string' || p.length < 32 || peppers.some((x) => x.version === v)) return null;
    peppers.push({ version: v, pepper: p, lookup, quota: lookup });
  }
  return { pepper, pepperVersion, peppers, domain: String(env.AGENT_ID_DOMAIN), uri: String(env.AGENT_ID_URI),
           terms: String(env.AGENT_ID_TERMS_URL), policy: String(env.AGENT_ID_POLICY_URL), limits, denied };
}

const hmac = (pepper, text) => new Uint8Array(crypto.createHmac('sha256', pepper).update(text).digest());
const hexOf = (b) => Buffer.from(b).toString('hex');

/** The requester recorded in receipts and used as the quota key: HMAC of the normalized DID. */
export const requesterHmac = (cfg, did) => hmac(cfg.pepper, `requester:${did}`);
/** The requester under every pepper version that may name receipts (erasure and disclosure). */
export const requesterHmacs = (cfg, did) => cfg.peppers.filter((p) => p.lookup)
  .map(({ version, pepper }) => ({ pepperVersion: version, requester: hmac(pepper, `requester:${did}`) }));
/**
 * The requester (hex) under the versions `use` covers: 'deny' = every version, so AGENT_ID_DENY
 * matches an HMAC copied from a receipt of any version; 'quota' = current, next and retired with
 * lookup, current first.
 */
export const requesterHexes = (cfg, did, use) => cfg.peppers.filter((p) => use === 'deny' || p.quota)
  .map((p) => hexOf(hmac(p.pepper, `requester:${did}`)));
/** Is this DID denied under any pepper version? */
export const isDenied = (cfg, did) => cfg.denied.size > 0 && requesterHexes(cfg, did, 'deny').some((h) => cfg.denied.has(h));

/** HMAC of the client's network prefix (IPv4 /24, IPv6 /48). The address itself is not kept. */
export const networkKey = (cfg, ip) => hexOf(hmac(cfg.pepper, `net:${networkPrefix(ip)}`));
/** The network key under the quota versions, current first (see requesterHexes). */
export const networkKeys = (cfg, ip) => cfg.peppers.filter((p) => p.quota).map((p) => hexOf(hmac(p.pepper, `net:${networkPrefix(ip)}`)));
function networkPrefix(ip) {
  const s = String(ip ?? '');
  let prefix = 'unknown';
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) prefix = `v4:${s.split('.').slice(0, 3).join('.')}`;
  else if (s.includes(':')) {
    const [head, tail = ''] = s.toLowerCase().split('::');
    const h = head ? head.split(':') : []; const t = tail ? tail.split(':') : [];
    const full = s.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
    prefix = `v6:${full.slice(0, 3).map((x) => x.replace(/^0+(?=.)/, '')).join(':')}`;
  }
  return prefix;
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
    if (!verifyEd25519Strict(sig, Buffer.from(text, 'utf8'), pub)) return deny('agent-siwe-bad-signature');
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
// One synchronous store ({get, put, delete, list, first, tx}) and one set of rules. In the Durable
// Object the store is its SQLite storage and `tx` is transactionSync, so every method's reads and
// writes commit together or not at all, and calls never interleave.
//
// Rows (key -> value, with a separate expiry column). Keys sort by what expires them, so expiry
// work reads only the rows it deletes (one range each), never a whole prefix:
//   n:<expiry ms, 13 digits>:<nonce>   {}                 deleted when used, or by the nonce sweep
//   d:<day>:id:<requester HMAC>        {writes, bytes}    expires exactly at the end of <day>
//   d:<day>:net:<network HMAC>         {writes, bytes}    all d:<day>: rows are deleted when
//   d:<day>:all                        {writes, bytes, late}   <day> is closed
//   d:<day>:nonce                      {writes}           nonces issued that day
//   m:cap:<day>                        {}                 the global cap was used up that day
//   m:day:<day>                        aggregates only    kept HISTORY_DAYS
//   m:closed                           {day}              the last closed day
//   m:total                            {writes, bytes}    free writes so far
//   e:<request id>                     erasure request    requesters only while accepted; the
//                                                         status alone ERASURE_STATUS_DAYS after
//   x:<expiry ms, 13 digits>:<id>      {}                 expiry index of completed requests
//
// The alarm does two separate jobs. The nonce sweep (at the first nonce expiry, at most once per
// NONCE_SWEEP_MS) deletes the expired range of n: and reads two more rows to decide what is next.
// The day close (CLOSE_DELAY_MS after a UTC day ends, only when a d: row of a finished day or a
// due x: row exists) writes the day's aggregates and deletes its d: range and expired m:/e: rows.

const DAY_MS = 86_400_000;
const FOREVER = Number.MAX_SAFE_INTEGER;
/** How long a day's network and service counters may wait for the day to be closed. */
export const CLOSE_GRACE_MS = 7 * DAY_MS;
/** The alarm closes a day this long after it ends. */
export const CLOSE_DELAY_MS = 5_000;
/** Expired nonces are deleted at most this long after they expire (one sweep covers many). */
export const NONCE_SWEEP_MS = 60_000;
export const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const dayStart = (day) => Date.parse(`${day}T00:00:00Z`);
export const endOfDay = (ms) => (Math.floor(ms / DAY_MS) + 1) * DAY_MS;
const nextDay = (day) => dayOf(dayStart(day) + DAY_MS);
const pad13 = (ms) => String(ms).padStart(13, '0');
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

/** A nonce carries its own expiry: base64url(6-byte expiry ms || 12 random bytes), 24 characters. */
export function makeNonce(expMs) {
  const b = Buffer.alloc(18); b.writeUIntBE(expMs, 0, 6); crypto.randomBytes(12).copy(b, 6);
  return b.toString('base64url');
}
const nonceExpiry = (nonce) => (typeof nonce === 'string' && /^[A-Za-z0-9_-]{24}$/.test(nonce)
  ? Buffer.from(nonce, 'base64url').readUIntBE(0, 6) : null);

export function ledgerCore(store) {
  const live = (key, nowMs) => { const r = store.get(key); return r && r.exp > nowMs ? r.v : null; };
  const closedDay = () => store.get('m:closed')?.v.day ?? null;
  /** The day a charge at nowMs counts in: its own day, or the first open day if that one is closed. */
  const openDay = (nowMs) => {
    const d = dayOf(nowMs); const c = closedDay();
    return c && d <= c ? { day: nextDay(c), late: true } : { day: d, late: false };
  };
  const markCap = (day) => { if (!store.get(`m:cap:${day}`)) store.put(`m:cap:${day}`, {}, dayStart(day) + DAY_MS + HISTORY_DAYS * DAY_MS); };
  const counterExp = (day) => dayStart(day) + DAY_MS + CLOSE_GRACE_MS;
  const firstDay = () => { const k = store.first('d:'); return k ? k.slice(2, 12) : null; };
  const deleteRange = (from, upTo) => { const ks = store.list(from, upTo); for (const k of ks) store.delete(k); return ks.length; };
  /** Sum of {writes, bytes} over one counter kept under several pepper versions. */
  const sum = (keys, nowMs) => keys.reduce((a, k) => { const v = live(k, nowMs); return v ? { writes: a.writes + v.writes, bytes: a.bytes + v.bytes } : a; }, { writes: 0, bytes: 0 });

  function summary(day, nowMs, limits) {
    const all = live(`d:${day}:all`, nowMs) ?? { writes: 0, bytes: 0, late: 0 };
    const nets = store.list(`d:${day}:net:`).map((k) => live(k, nowMs)).filter(Boolean);
    const top = (f) => nets.map(f).sort((a, b) => b - a).slice(0, ABUSE.top).reduce((a, b) => a + b, 0);
    const topBytes = top((v) => v.bytes); const topWrites = top((v) => v.writes);
    const r4 = (x) => Math.round(x * 10_000) / 10_000;
    return { day, writes: all.writes, bytes: all.bytes, lateCharges: all.late ?? 0, lateRefunds: 0, networks: nets.length,
      capReached: Boolean(store.get(`m:cap:${day}`)), nonces: (live(`d:${day}:nonce`, nowMs) ?? { writes: 0 }).writes,
      topBytes, topWrites,
      topShareOfCap: r4(Math.max(limits.allBytes ? topBytes / limits.allBytes : 0, limits.allWrites ? topWrites / limits.allWrites : 0)),
      topShareOfUsed: r4(all.bytes ? topBytes / all.bytes : 0) };
  }

  const api = {
    /** -> { nonce, expiresAt, expMs } or { error } when the service-wide nonce cap for the day is used. */
    issueNonce(nowMs, limits = DEFAULT_LIMITS) {
      return store.tx(() => {
        const { day } = openDay(nowMs);
        const key = `d:${day}:nonce`;
        const cur = live(key, nowMs) ?? { writes: 0 };
        if (cur.writes + 1 > limits.nonceAll) return { error: 'nonce-quota-exhausted' };
        store.put(key, { writes: cur.writes + 1 }, counterExp(day));
        const expMs = nowMs + NONCE_TTL_S * 1000;
        const nonce = makeNonce(expMs);
        store.put(`n:${pad13(expMs)}:${nonce}`, {}, expMs);
        return { nonce, expiresAt: new Date(expMs).toISOString(), expMs };
      });
    },
    /** true once per issued, unexpired nonce; the nonce is deleted when used. */
    consumeNonce(nonce, nowMs) {
      const exp = nonceExpiry(nonce);
      if (exp === null) return false;
      return store.tx(() => {
        const key = `n:${pad13(exp)}:${nonce}`;
        const r = store.get(key);
        if (!r) return false;
        store.delete(key);
        return r.exp > nowMs;
      });
    },
    /**
     * Charge one write to the requester, its network and the whole service, or refuse.
     * `ids` and `nets` are the requester and network HMACs under every pepper version the Worker
     * knows, the current one first: the limits count their sum and the charge goes to the first,
     * so a pepper rotation (or old and new deploys side by side) does not reset the day's quota.
     * `requesterHex` / `netHex` alone mean a single version.
     */
    charge({ requesterHex, netHex, ids = [requesterHex], nets = [netHex], bytes, nowMs, limits }) {
      return store.tx(() => {
        const { day, late } = openDay(nowMs);
        const idKeys = ids.map((h) => `d:${day}:id:${h}`); const netKeys = nets.map((h) => `d:${day}:net:${h}`);
        const allKey = `d:${day}:all`;
        const cur = { id: sum(idKeys, nowMs), net: sum(netKeys, nowMs), all: live(allKey, nowMs) ?? { writes: 0, bytes: 0, late: 0 } };
        const over = [['all', 'allWrites', 'allBytes'], ['net', 'netWrites', 'netBytes'], ['id', 'idWrites', 'idBytes']]
          .find(([k, w, b]) => cur[k].writes + 1 > limits[w] || cur[k].bytes + bytes > limits[b]);
        if (over) {
          if (over[0] === 'all') markCap(day);
          return { ok: false, reason: `free-quota-exhausted-${over[0]}`, day };
        }
        const add = (key, exp) => { const v = live(key, nowMs) ?? { writes: 0, bytes: 0 }; store.put(key, { writes: v.writes + 1, bytes: v.bytes + bytes }, exp); };
        // The ID row holds the count and bytes only and expires exactly at the end of the day.
        add(idKeys[0], dayStart(day) + DAY_MS);
        add(netKeys[0], counterExp(day));
        const all = { writes: cur.all.writes + 1, bytes: cur.all.bytes + bytes, late: (cur.all.late ?? 0) + (late ? 1 : 0) };
        store.put(allKey, all, counterExp(day));
        // Used up exactly: the day counts as a cap day even if no request is refused afterwards.
        if (all.writes >= limits.allWrites || all.bytes >= limits.allBytes) markCap(day);
        return { ok: true, day, late };
      });
    },
    /** Give back a charge whose write failed. A day already closed is corrected in its summary. */
    refund({ requesterHex, netHex, ids = [requesterHex], nets = [netHex], bytes, day, nowMs }) {
      return store.tx(() => {
        const c = closedDay();
        if (c && day <= c) {
          const s = store.get(`m:day:${day}`);
          if (s) store.put(`m:day:${day}`, { ...s.v, writes: Math.max(0, s.v.writes - 1), bytes: Math.max(0, s.v.bytes - bytes),
                                              lateRefunds: (s.v.lateRefunds ?? 0) + 1 }, s.exp);
          const t = store.get('m:total');
          if (t) store.put('m:total', { writes: Math.max(0, t.v.writes - 1), bytes: Math.max(0, t.v.bytes - bytes) }, FOREVER);
          return { corrected: 'closed-day' };
        }
        for (const key of [`d:${day}:id:${ids[0]}`, `d:${day}:net:${nets[0]}`, `d:${day}:all`]) {
          const r = store.get(key);
          if (r && r.exp > nowMs) store.put(key, { ...r.v, writes: Math.max(0, r.v.writes - 1), bytes: Math.max(0, r.v.bytes - bytes) }, r.exp);
        }
        return { corrected: 'open-day' };
      });
    },
    /** Record an accepted erasure request. The requesters are kept only until it is complete. */
    openErasure(requesters, nowMs) {
      return store.tx(() => {
        const requestId = crypto.randomBytes(16).toString('hex');
        const acceptedAt = iso(nowMs);
        store.put(`e:${requestId}`, { state: 'accepted', acceptedAt, requesters }, FOREVER);
        return { requestId, acceptedAt };
      });
    },
    /** The status of one request, without requesters. -> null when unknown or expired. */
    erasureStatus(requestId, nowMs) {
      if (!/^[0-9a-f]{32}$/.test(String(requestId))) return null;
      const r = live(`e:${requestId}`, nowMs);
      if (!r) return null;
      const { requesters, ...rest } = r;
      return { requestId, ...rest };
    },
    /** Operator: the requests still to do, with the requesters to look up. */
    pendingErasures(nowMs) {
      return store.list('e:').map((k) => [k, live(k, nowMs)]).filter(([, r]) => r && r.state === 'accepted')
        .map(([k, r]) => ({ requestId: k.slice(2), acceptedAt: r.acceptedAt, requesters: r.requesters }));
    },
    /**
     * Operator: the receipts and index entries are deleted. Drops the requesters, keeps the status
     * for ERASURE_STATUS_DAYS. `kept` = { count, reason } when receipts under a hold were kept.
     */
    completeErasure(requestId, { nowMs, kept = null }) {
      return store.tx(() => {
        const r = store.get(`e:${requestId}`);
        if (!r || r.exp <= nowMs) return { error: [404, 'unknown-request'] };
        if (r.v.state !== 'accepted') return { error: [409, 'already-complete'] };
        if (kept && !(Number.isSafeInteger(kept.count) && kept.count > 0 && KEPT_REASONS[kept.reason])) return { error: [400, 'bad-kept'] };
        const completedAt = iso(nowMs);
        const v = { state: 'complete', acceptedAt: r.v.acceptedAt, completedAt, ...(kept ? { kept: { count: kept.count, reason: kept.reason } } : {}) };
        const exp = nowMs + ERASURE_STATUS_DAYS * DAY_MS;
        store.put(`e:${requestId}`, v, exp);
        store.put(`x:${pad13(exp)}:${requestId}`, {}, exp);
        return { requestId, ...v };
      });
    },
    /** Aggregates of one day (open or not yet closed). No identifier leaves here. */
    daySummary(nowMs, limits = DEFAULT_LIMITS) { return summary(openDay(nowMs).day, nowMs, limits); },
    /** Is a day close (or an expired erasure status) due? Two indexed single-row reads. */
    closeDue(nowMs) {
      const d = firstDay(); const x = store.first('x:');
      return (d !== null && d < dayOf(nowMs)) || (x !== null && Number(x.slice(2, 15)) <= nowMs);
    },
    /**
     * Close every completed UTC day not closed yet, oldest first: keep its aggregates, add them to
     * the total and delete its counters (one range). Then delete expired aggregates and erasure
     * statuses, each by one range. Safe to run late or twice. -> the days closed.
     */
    closeCompletedDays(nowMs, limits = DEFAULT_LIMITS) {
      return store.tx(() => {
        const today = dayOf(nowMs);
        let c = closedDay();
        if (!c) { const f = firstDay(); c = f && f < today ? dayOf(dayStart(f) - DAY_MS) : dayOf(dayStart(today) - DAY_MS); }
        // Counters older than the grace period have expired: drop them without a summary.
        const floor = dayOf(nowMs - CLOSE_GRACE_MS - DAY_MS);
        if (nextDay(c) < floor) { deleteRange('d:', `d:${floor}`); c = dayOf(dayStart(floor) - DAY_MS); }
        const closed = [];
        for (let d = nextDay(c); d < today; d = nextDay(d)) {
          // Counters are read as of the day's end, whatever time the alarm runs.
          const s = summary(d, dayStart(d) + DAY_MS - 1, limits);
          store.put(`m:day:${d}`, s, dayStart(d) + DAY_MS + HISTORY_DAYS * DAY_MS);
          const t = store.get('m:total')?.v ?? { writes: 0, bytes: 0 };
          store.put('m:total', { writes: t.writes + s.writes, bytes: t.bytes + s.bytes }, FOREVER);
          deleteRange(`d:${d}:`, `d:${d};`);
          store.put('m:closed', { day: d }, FOREVER);
          closed.push(d);
        }
        // Aggregates of days before the history window, and completed erasure statuses past theirs.
        const old = `${dayOf(nowMs - HISTORY_DAYS * DAY_MS)}`;
        deleteRange('m:day:', `m:day:${old}`); deleteRange('m:cap:', `m:cap:${old}`);
        for (const k of store.list('x:', `x:${pad13(nowMs + 1)}`)) { store.delete(`e:${k.slice(16)}`); store.delete(k); }
        return closed;
      });
    },
    /** Delete expired nonces: one range, since their keys sort by expiry. -> how many. */
    expireNonces(nowMs) { return store.tx(() => deleteRange('n:', `n:${pad13(nowMs + 1)}`)); },
    /** Both jobs, for tests and tools: expired nonces, then any due day close. */
    purge(nowMs, limits = DEFAULT_LIMITS) {
      const n = api.expireNonces(nowMs);
      if (api.closeDue(nowMs)) api.closeCompletedDays(nowMs, limits);
      return n;
    },
    /**
     * When the alarm should run next, from three single-row reads: the first nonce expiry (no
     * sooner than NONCE_SWEEP_MS from now), the day close if any day has counters, the first
     * erasure status expiry. null when idle.
     */
    nextAlarm(nowMs) {
      const n = store.first('n:'); const d = firstDay(); const x = store.first('x:');
      const c = [];
      if (n) c.push(Math.max(Number(n.slice(2, 15)), nowMs + NONCE_SWEEP_MS));
      if (d !== null) c.push(d < dayOf(nowMs) ? nowMs + 1 : endOfDay(nowMs) + CLOSE_DELAY_MS);
      if (x) c.push(Number(x.slice(2, 15)));
      return c.length ? Math.max(nowMs + 1, Math.min(...c)) : null;
    },
    /**
     * What the abuse criteria need: today's live aggregates, the kept days, the run of days in a
     * row that reached the global cap, and the free bytes stored so far.
     */
    metrics(nowMs, limits = DEFAULT_LIMITS) {
      const today = api.daySummary(nowMs, limits);
      const days = store.list('m:day:').map((k) => live(k, nowMs)).filter(Boolean);
      const capDays = new Set(store.list('m:cap:').filter((k) => live(k, nowMs)).map((k) => k.slice('m:cap:'.length)));
      let streak = 0;
      const start = capDays.has(today.day) ? dayStart(today.day) : dayStart(today.day) - DAY_MS;
      for (let t = start; capDays.has(dayOf(t)); t -= DAY_MS) streak++;
      // Completed days not closed yet (a late alarm) still count with their live counters.
      const unclosed = [];
      const c = closedDay(); const f = firstDay();
      if (f !== null) {
        for (let d = c && nextDay(c) > f ? nextDay(c) : f; d < today.day; d = nextDay(d)) {
          if (store.get(`d:${d}:all`)) unclosed.push(summary(d, dayStart(d) + DAY_MS - 1, limits));
        }
      }
      const total = store.get('m:total')?.v ?? { writes: 0, bytes: 0 };
      const extra = [today, ...unclosed];
      const worstShare = Math.max(...extra.map((d) => d.topShareOfCap), ...days.map((d) => d.topShareOfCap ?? 0));
      return { today, days: [...days, ...unclosed], capDays: [...capDays].sort(), capStreak: streak, closedThrough: c,
        storedFreeBytes: total.bytes + extra.reduce((a, d) => a + d.bytes, 0),
        storedFreeWrites: total.writes + extra.reduce((a, d) => a + d.writes, 0),
        abuse: { capStreak: streak >= ABUSE.capStreakDays, topNetworks: worstShare >= ABUSE.topShareOfCap,
                 action: streak >= ABUSE.capStreakDays || worstShare >= ABUSE.topShareOfCap
                   ? 'halve AGENT_FREE_NET_* (runbook §4) and report to Decision' : null } };
    },
  };
  return api;
}

/**
 * Durable Object SQLite storage as the ledger store. `tx` is transactionSync. Every statement
 * reports the rows it read and wrote (the billed units), summed in `usage`.
 */
export function sqlStorage(storage) {
  const sql = storage.sql;
  const usage = { rowsRead: 0, rowsWritten: 0 };
  const run = (q, ...a) => { const c = sql.exec(q, ...a); const rows = c.toArray(); usage.rowsRead += c.rowsRead; usage.rowsWritten += c.rowsWritten; return rows; };
  run('CREATE TABLE IF NOT EXISTS ledger (k TEXT PRIMARY KEY, v TEXT NOT NULL, exp INTEGER NOT NULL) WITHOUT ROWID');
  const end = (prefix, upTo) => (upTo && upTo < `${prefix}\uffff` ? upTo : `${prefix}\uffff`);
  return {
    usage,
    get: (k) => { const r = run('SELECT v, exp FROM ledger WHERE k = ?', k); return r.length ? { v: JSON.parse(r[0].v), exp: Number(r[0].exp) } : null; },
    put: (k, v, exp) => { run('INSERT INTO ledger (k, v, exp) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, exp = excluded.exp', k, JSON.stringify(v), exp); },
    delete: (k) => { run('DELETE FROM ledger WHERE k = ?', k); },
    list: (prefix, upTo) => run('SELECT k FROM ledger WHERE k >= ? AND k < ? ORDER BY k', prefix, end(prefix, upTo)).map((r) => r.k),
    first: (prefix) => run('SELECT k FROM ledger WHERE k >= ? AND k < ? ORDER BY k LIMIT 1', prefix, end(prefix)).map((r) => r.k)[0] ?? null,
    tx: (fn) => storage.transactionSync(fn),
  };
}

/**
 * The ledger as one Durable Object (`idFromName("agent-id-ledger-v0")`), SQLite-backed. Each
 * method is one transaction. The alarm sweeps expired nonces and, only when one is due, closes
 * completed days; then it re-arms from nextAlarm, or stays unset with nothing left. The Workers
 * runtime class (extends DurableObject) is in agent-id-ledger-do.mts, which only entry.mts imports.
 */
export class AgentIdLedgerCore {
  constructor(ctx, env = {}, store = null) {
    this.ctx = ctx; this.store = store ?? sqlStorage(ctx.storage); this.core = ledgerCore(this.store);
    // Only the limits are read here; placeholders stand in for the values the ledger does not use.
    this.limits = (agentIdentityConfig({ ...env, AGENT_IDENTITY_EVAL: 'on', AGENT_ID_PEPPER: 'x'.repeat(32),
      AGENT_ID_DOMAIN: '-', AGENT_ID_URI: '-', AGENT_ID_TERMS_URL: '-', AGENT_ID_POLICY_URL: '-', AGENT_ID_LEDGER: {},
      AGENT_ID_ERASURE_READY: 'on', AGENT_ID_OPERATOR_TOKEN_SHA256: '0'.repeat(64), AGENT_ID_RETIRED_PEPPERS: undefined,
      AGENT_ID_NEXT_PEPPER: undefined, AGENT_ID_NEXT_PEPPER_VERSION: undefined, AGENT_ID_PEPPER_VERSION: undefined }) ?? { limits: DEFAULT_LIMITS }).limits;
  }
  async issueNonce(nowMs, limits) {
    const r = this.core.issueNonce(nowMs, limits ?? this.limits);
    if (!r.error) await this.arm(Math.max(r.expMs, nowMs + NONCE_SWEEP_MS));
    return r;
  }
  consumeNonce(nonce, nowMs) { return this.core.consumeNonce(nonce, nowMs); }
  async charge(a) { const r = this.core.charge(a); await this.arm(endOfDay(a.nowMs) + CLOSE_DELAY_MS); return r; }
  refund(a) { return this.core.refund(a); }
  openErasure(requesters, nowMs) { return this.core.openErasure(requesters, nowMs); }
  erasureStatus(requestId, nowMs) { return this.core.erasureStatus(requestId, nowMs); }
  pendingErasures(nowMs) { return this.core.pendingErasures(nowMs); }
  async completeErasure(requestId, a) {
    const r = this.core.completeErasure(requestId, a);
    if (!r.error) await this.arm(a.nowMs + ERASURE_STATUS_DAYS * DAY_MS);
    return r;
  }
  metrics(nowMs, limits) { return this.core.metrics(nowMs, limits ?? this.limits); }
  usage() { return { ...this.store.usage }; }
  async alarm(nowMs = Date.now()) {
    this.core.expireNonces(nowMs);
    if (this.core.closeDue(nowMs)) this.core.closeCompletedDays(nowMs, this.limits);
    const next = this.core.nextAlarm(nowMs);
    if (next !== null) await this.ctx.storage.setAlarm(next);
  }
  /** Make sure the alarm runs no later than `at`. */
  async arm(at) {
    const cur = await this.ctx.storage.getAlarm();
    if (cur == null || cur > at) await this.ctx.storage.setAlarm(at);
  }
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
