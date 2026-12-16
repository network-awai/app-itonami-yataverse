// ATProto OAuth authorization server of the Aozora PDS (https://atproto.com/specs/oauth).
//
// PAR (required), authorization code with PKCE S256, DPoP-bound tokens (RFC 9449) with server
// nonces, refresh token rotation, revocation. Public clients only (token_endpoint_auth_method
// "none"), and only the client IDs in PDS_OAUTH_CLIENTS (default: Aozora's client metadata on
// yataverse.com).
//
// There are no passwords or app passwords (ADR-0093). A grant is approved by the key holder: the
// authorize page shows a user code, the request goes to the signing broker on the 21mbp host, the
// owner confirms it there (host-confirm), and the broker returns the approval signed with the
// account's Secure Enclave key. The PDS issues a code only for an approval that verifies under the
// account's pinned public key. Tokens are random and opaque; only their SHA-256 is stored (in the
// relay), bound to the client's DPoP key thumbprint.
import { sha256 } from '@noble/hashes/sha2.js';
import { b64url, multikeyToP256, toLowS, verifyP256 } from './keys.mts';
import type { HostedRepo } from './repo.mts';

export const APPROVAL_PREFIX = 'yataverse-pds-oauth-approval\n';
export const DEFAULT_OAUTH_CLIENTS = 'https://yataverse.com/oauth/client-metadata.json';
export const SUPPORTED_SCOPES = ['atproto', 'transition:generic'];
const PAR_TTL_MS = 300_000;
const CODE_TTL_MS = 60_000;
const ACCESS_TTL_S = 900;
const REFRESH_TTL_MS = 30 * 24 * 3600_000;
const DPOP_MAX_AGE_S = 300;
const DPOP_FUTURE_S = 30;

export class OAuthError extends Error {
  status: number; error: string; headers: Record<string, string>;
  constructor(status: number, error: string, description: string, headers: Record<string, string> = {}) {
    super(description); this.status = status; this.error = error; this.headers = headers;
  }
}

/** The relay RPC the authorization server uses (pds-relay PdsRelayRpc). */
export type Relay = {
  put(key: string, value: unknown, ttlMs: number): Promise<void>;
  read(key: string): Promise<unknown>;
  take(key: string): Promise<unknown>;
  del(key: string): Promise<void>;
  firstUse(jti: string, ttlMs: number): Promise<boolean>;
  nonces(): Promise<{ current: string; previous: string | null }>;
  requestApproval(id: string, mk: string, msgB64: string, summary: Record<string, string>, ttlMs: number): Promise<boolean>;
  approvalStatus(id: string): Promise<{ decision: 'pending' | 'approved' | 'denied' | 'expired'; sig?: string }>;
  sign(mk: string, kind: string, msgB64: string): Promise<string>;
  getHead(did: string): Promise<{ head: string; rev: string } | null>;
  casHead(did: string, expected: string | null, next: { head: string; rev: string }): Promise<{ ok: boolean; current: string | null }>;
};

const enc = new TextEncoder();
export const digest = (s: string) => b64url.encode(sha256(enc.encode(s)));
const randomToken = (n = 32) => b64url.encode(crypto.getRandomValues(new Uint8Array(n)));

// ---- DPoP -------------------------------------------------------------------------------------
export function jwkThumbprint(jwk: { crv: string; kty: string; x: string; y: string }): string {
  return digest(`{"crv":"${jwk.crv}","kty":"${jwk.kty}","x":"${jwk.x}","y":"${jwk.y}"}`);
}

function parseJwt(token: string) {
  const parts = String(token ?? '').split('.');
  if (parts.length !== 3) return null;
  try {
    const dec = (s: string) => JSON.parse(new TextDecoder().decode(b64url.decode(s)!));
    return { header: dec(parts[0]), payload: dec(parts[1]), signingInput: `${parts[0]}.${parts[1]}`, sig: b64url.decode(parts[2]) };
  } catch { return null; }
}

/** The request URL as DPoP `htu`: scheme, host and path, no query or fragment. */
export function htuOf(url: string): string { const u = new URL(url); return `${u.origin}${u.pathname}`; }

export type DpopCheck = { htm: string; htu: string; nonce?: { current: string; previous: string | null } | null; accessToken?: string };

/** Verify a DPoP proof and return its key thumbprint. Throws OAuthError. */
export async function verifyDpop(proof: string | null, check: DpopCheck, relay: Relay, nowS = Math.floor(Date.now() / 1000)): Promise<string> {
  const nonceHeader = check.nonce ? { 'dpop-nonce': check.nonce.current } : {};
  if (!proof) throw new OAuthError(400, 'invalid_dpop_proof', 'DPoP proof required', nonceHeader);
  const jwt = parseJwt(proof);
  const h = jwt?.header, p = jwt?.payload;
  const jwk = h?.jwk;
  if (!jwt || h.typ !== 'dpop+jwt' || h.alg !== 'ES256' || jwk?.kty !== 'EC' || jwk?.crv !== 'P-256' || typeof jwk.x !== 'string' || typeof jwk.y !== 'string' || 'd' in jwk) {
    throw new OAuthError(400, 'invalid_dpop_proof', 'DPoP proof must be an ES256 dpop+jwt with a public P-256 jwk', nonceHeader);
  }
  if (p?.htm !== check.htm || typeof p?.htu !== 'string' || htuOf(p.htu) !== check.htu) throw new OAuthError(400, 'invalid_dpop_proof', 'DPoP htm/htu mismatch', nonceHeader);
  if (typeof p.iat !== 'number' || p.iat > nowS + DPOP_FUTURE_S || p.iat < nowS - DPOP_MAX_AGE_S) throw new OAuthError(400, 'invalid_dpop_proof', 'DPoP proof is stale', nonceHeader);
  if (typeof p.jti !== 'string' || p.jti.length < 8 || p.jti.length > 128) throw new OAuthError(400, 'invalid_dpop_proof', 'DPoP jti missing', nonceHeader);
  if (check.accessToken !== undefined && p.ath !== digest(check.accessToken)) throw new OAuthError(401, 'invalid_dpop_proof', 'DPoP ath does not match the access token');
  let key: CryptoKey;
  try { key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']); }
  catch { throw new OAuthError(400, 'invalid_dpop_proof', 'DPoP jwk is not a P-256 key', nonceHeader); }
  const ok = jwt.sig && jwt.sig.length === 64 && await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, jwt.sig, enc.encode(jwt.signingInput));
  if (!ok) throw new OAuthError(400, 'invalid_dpop_proof', 'DPoP signature does not verify', nonceHeader);
  if (check.nonce && p.nonce !== check.nonce.current && (check.nonce.previous === null || p.nonce !== check.nonce.previous)) {
    throw new OAuthError(400, 'use_dpop_nonce', 'Authorization server requires nonce in DPoP proof', nonceHeader);
  }
  if (!(await relay.firstUse(`${jwkThumbprint(jwk)}:${p.jti}`, DPOP_MAX_AGE_S * 1000 + 60_000))) {
    throw new OAuthError(400, 'invalid_dpop_proof', 'DPoP proof replayed', nonceHeader);
  }
  return jwkThumbprint(jwk);
}

// ---- Client metadata --------------------------------------------------------------------------
export type ClientMetadata = { client_id: string; client_name?: string; redirect_uris: string[]; scope: string; dpop_bound_access_tokens: boolean; token_endpoint_auth_method: string; grant_types?: string[]; response_types?: string[] };

const clientCache = new Map<string, { at: number; meta: ClientMetadata }>();

export function allowedClients(env): Set<string> {
  return new Set(String(env?.PDS_OAUTH_CLIENTS ?? DEFAULT_OAUTH_CLIENTS).split(',').map((s) => s.trim()).filter(Boolean));
}

export async function loadClient(clientId: string, env, fetchImpl: typeof fetch): Promise<ClientMetadata> {
  if (!allowedClients(env).has(clientId)) throw new OAuthError(400, 'invalid_client', 'client_id is not allowed on this server');
  const hit = clientCache.get(clientId);
  if (hit && Date.now() - hit.at < 300_000) return hit.meta;
  let meta;
  try {
    const r = await fetchImpl(clientId, { headers: { accept: 'application/json' }, redirect: 'manual' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    meta = await r.json();
  } catch (e) { throw new OAuthError(400, 'invalid_client', `client metadata unavailable: ${(e as Error).message}`); }
  if (meta?.client_id !== clientId || !Array.isArray(meta.redirect_uris) || !meta.redirect_uris.length || typeof meta.scope !== 'string') {
    throw new OAuthError(400, 'invalid_client', 'client metadata is malformed or client_id does not match its URL');
  }
  if (meta.dpop_bound_access_tokens !== true) throw new OAuthError(400, 'invalid_client', 'client must require DPoP-bound tokens');
  if (meta.token_endpoint_auth_method !== 'none') throw new OAuthError(400, 'invalid_client', 'only public clients (token_endpoint_auth_method none) are supported');
  clientCache.set(clientId, { at: Date.now(), meta });
  return meta;
}

// ---- PAR, authorize, token --------------------------------------------------------------------
type ParRecord = { client_id: string; client_name: string; redirect_uri: string; scope: string; state: string; code_challenge: string; login_hint: string; jkt: string };
type CodeRecord = { sub: string; client_id: string; redirect_uri: string; scope: string; code_challenge: string; jkt: string };
type TokenRecord = { sub: string; client_id: string; scope: string; jkt: string; exp?: number };

const REQUEST_URI_PREFIX = 'urn:ietf:params:oauth:request_uri:req-';
const B64U43 = /^[A-Za-z0-9_-]{43}$/;

export type AsContext = { issuer: string; env; relay: Relay; repos: HostedRepo[]; fetchImpl: typeof fetch };

async function form(request: Request): Promise<URLSearchParams> {
  if (!String(request.headers.get('content-type') ?? '').startsWith('application/x-www-form-urlencoded')) {
    throw new OAuthError(400, 'invalid_request', 'body must be application/x-www-form-urlencoded');
  }
  const t = await request.text();
  if (t.length > 8192) throw new OAuthError(400, 'invalid_request', 'body too large');
  return new URLSearchParams(t);
}

export async function par(request: Request, ctx: AsContext): Promise<{ body: unknown; nonce: string }> {
  const nonce = await ctx.relay.nonces();
  const jkt = await verifyDpop(request.headers.get('dpop'), { htm: 'POST', htu: `${ctx.issuer}/oauth/par`, nonce }, ctx.relay);
  const f = await form(request);
  const client_id = f.get('client_id') ?? '';
  const client = await loadClient(client_id, ctx.env, ctx.fetchImpl);
  if (f.get('response_type') !== 'code') throw new OAuthError(400, 'unsupported_response_type', 'response_type must be code');
  const redirect_uri = f.get('redirect_uri') ?? '';
  if (!client.redirect_uris.includes(redirect_uri)) throw new OAuthError(400, 'invalid_request', 'redirect_uri is not registered for this client');
  if (f.get('code_challenge_method') !== 'S256' || !B64U43.test(f.get('code_challenge') ?? '')) throw new OAuthError(400, 'invalid_request', 'PKCE S256 code_challenge required');
  const scopes = String(f.get('scope') ?? '').split(' ').filter(Boolean);
  const declared = new Set(client.scope.split(' '));
  if (!scopes.includes('atproto') || scopes.some((s) => !declared.has(s) || !SUPPORTED_SCOPES.includes(s))) throw new OAuthError(400, 'invalid_scope', 'scope must include atproto and stay within the client and server scopes');
  const state = f.get('state') ?? '';
  if (!state || state.length > 256) throw new OAuthError(400, 'invalid_request', 'state required');
  if (f.has('dpop_jkt') && f.get('dpop_jkt') !== jkt) throw new OAuthError(400, 'invalid_request', 'dpop_jkt does not match the DPoP proof');
  if (f.has('request') || f.has('request_uri')) throw new OAuthError(400, 'invalid_request', 'request objects are not supported');
  const id = randomToken(16);
  const rec: ParRecord = { client_id, client_name: String(client.client_name ?? client_id).slice(0, 80), redirect_uri, scope: scopes.join(' '), state, code_challenge: f.get('code_challenge')!, login_hint: String(f.get('login_hint') ?? '').slice(0, 256), jkt };
  await ctx.relay.put(`par:${id}`, rec, PAR_TTL_MS);
  return { body: { request_uri: REQUEST_URI_PREFIX + id, expires_in: PAR_TTL_MS / 1000 }, nonce: nonce.current };
}

function parId(requestUri: string | null): string {
  if (!requestUri?.startsWith(REQUEST_URI_PREFIX)) throw new OAuthError(400, 'invalid_request', 'request_uri required');
  const id = requestUri.slice(REQUEST_URI_PREFIX.length);
  if (!/^[A-Za-z0-9_-]{22}$/.test(id)) throw new OAuthError(400, 'invalid_request', 'bad request_uri');
  return id;
}

function accountFor(rec: ParRecord, repos: HostedRepo[]): HostedRepo {
  const hint = rec.login_hint.replace(/^at:\/\//, '').toLowerCase();
  const writable = repos.filter((r) => r.signingKey);
  const hit = hint ? writable.find((r) => r.did === rec.login_hint || r.handle === hint) : writable.length === 1 ? writable[0] : undefined;
  if (!hit) throw new OAuthError(400, 'access_denied', hint ? 'no writable account here for login_hint' : 'login_hint required');
  return hit;
}

export function userCode(id: string): string {
  const S = 'BCDFGHJKLMNPQRSTVWXZ';
  const h = sha256(enc.encode(`user-code:${id}`));
  let s = '';
  for (let i = 0; i < 8; i++) s += S[h[i] % S.length];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/** The exact bytes the account key signs to approve one grant. */
export function approvalMessage(issuer: string, id: string, rec: ParRecord, sub: string, exp: number): Uint8Array {
  const body = JSON.stringify({ aud: issuer, request: id, client_id: rec.client_id, redirect_uri: rec.redirect_uri, scope: rec.scope, sub, user_code: userCode(id), exp });
  return enc.encode(APPROVAL_PREFIX + body);
}

export async function authorizeStart(url: URL, ctx: AsContext): Promise<{ id: string; rec: ParRecord; account: HostedRepo; code: string; brokerOnline: boolean }> {
  const id = parId(url.searchParams.get('request_uri'));
  const rec = (await ctx.relay.read(`par:${id}`)) as ParRecord | null;
  if (!rec) throw new OAuthError(400, 'invalid_request', 'request_uri expired or unknown');
  if (url.searchParams.get('client_id') !== rec.client_id) throw new OAuthError(400, 'invalid_request', 'client_id does not match the pushed request');
  const account = accountFor(rec, ctx.repos);
  const exp = Math.floor(Date.now() / 1000) + PAR_TTL_MS / 1000;
  const prev = (await ctx.relay.read(`approval-msg:${id}`)) as { msg: string } | null;
  const msg = prev?.msg ?? b64url.encode(approvalMessage(ctx.issuer, id, rec, account.did, exp));
  if (!prev) await ctx.relay.put(`approval-msg:${id}`, { msg, sub: account.did }, PAR_TTL_MS);
  const brokerOnline = await ctx.relay.requestApproval(id, account.signingKey!, msg,
    { client: rec.client_name, clientId: rec.client_id, account: account.handle, did: account.did, scope: rec.scope, userCode: userCode(id) }, PAR_TTL_MS);
  return { id, rec, account, code: userCode(id), brokerOnline };
}

/** Poll target of the authorize page: the redirect once the key holder decided. */
export async function authorizeStatus(url: URL, ctx: AsContext): Promise<{ status: string; redirect?: string }> {
  const id = parId(url.searchParams.get('request_uri'));
  const st = await ctx.relay.approvalStatus(id);
  if (st.decision === 'pending') return { status: 'pending' };
  const rec = (await ctx.relay.take(`par:${id}`)) as ParRecord | null;
  const am = (await ctx.relay.take(`approval-msg:${id}`)) as { msg: string; sub: string } | null;
  if (!rec || !am) return { status: 'expired' };
  const back = new URL(rec.redirect_uri);
  back.searchParams.set('state', rec.state);
  back.searchParams.set('iss', ctx.issuer);
  const account = ctx.repos.find((r) => r.did === am.sub);
  const pub = account?.signingKey ? multikeyToP256(account.signingKey) : null;
  const sig = st.sig ? b64url.decode(st.sig) : null;
  if (st.decision !== 'approved' || !pub || !sig || !verifyP256(pub, b64url.decode(am.msg)!, toLowS(sig))) {
    back.searchParams.set('error', 'access_denied');
    return { status: 'denied', redirect: back.toString() };
  }
  const code = randomToken();
  const cr: CodeRecord = { sub: am.sub, client_id: rec.client_id, redirect_uri: rec.redirect_uri, scope: rec.scope, code_challenge: rec.code_challenge, jkt: rec.jkt };
  await ctx.relay.put(`code:${digest(code)}`, cr, CODE_TTL_MS);
  back.searchParams.set('code', code);
  return { status: 'approved', redirect: back.toString() };
}

async function issueTokens(ctx: AsContext, t: TokenRecord) {
  const access = randomToken(), refresh = randomToken();
  await ctx.relay.put(`access:${digest(access)}`, { ...t, exp: Date.now() + ACCESS_TTL_S * 1000 }, ACCESS_TTL_S * 1000);
  await ctx.relay.put(`refresh:${digest(refresh)}`, t, REFRESH_TTL_MS);
  return { access_token: access, token_type: 'DPoP', expires_in: ACCESS_TTL_S, refresh_token: refresh, scope: t.scope, sub: t.sub };
}

export async function token(request: Request, ctx: AsContext): Promise<{ body: unknown; nonce: string }> {
  const nonce = await ctx.relay.nonces();
  const jkt = await verifyDpop(request.headers.get('dpop'), { htm: 'POST', htu: `${ctx.issuer}/oauth/token`, nonce }, ctx.relay);
  const f = await form(request);
  const grant = f.get('grant_type');
  if (grant === 'authorization_code') {
    const code = f.get('code') ?? '';
    const cr = (await ctx.relay.take(`code:${digest(code)}`)) as CodeRecord | null;
    if (!cr) throw new OAuthError(400, 'invalid_grant', 'code is invalid, used or expired');
    if (cr.client_id !== f.get('client_id') || cr.redirect_uri !== f.get('redirect_uri')) throw new OAuthError(400, 'invalid_grant', 'client_id or redirect_uri mismatch');
    if (cr.jkt !== jkt) throw new OAuthError(400, 'invalid_dpop_proof', 'DPoP key differs from the pushed request');
    const verifier = f.get('code_verifier') ?? '';
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || digest(verifier) !== cr.code_challenge) throw new OAuthError(400, 'invalid_grant', 'PKCE verification failed');
    return { body: await issueTokens(ctx, { sub: cr.sub, client_id: cr.client_id, scope: cr.scope, jkt }), nonce: nonce.current };
  }
  if (grant === 'refresh_token') {
    const rt = f.get('refresh_token') ?? '';
    const tr = (await ctx.relay.take(`refresh:${digest(rt)}`)) as TokenRecord | null;
    if (!tr || tr.client_id !== f.get('client_id')) throw new OAuthError(400, 'invalid_grant', 'refresh token is invalid, used or expired');
    if (tr.jkt !== jkt) throw new OAuthError(400, 'invalid_dpop_proof', 'DPoP key differs from the one the token is bound to');
    return { body: await issueTokens(ctx, tr), nonce: nonce.current };
  }
  throw new OAuthError(400, 'unsupported_grant_type', 'grant_type must be authorization_code or refresh_token');
}

export async function revoke(request: Request, ctx: AsContext): Promise<{ body: unknown; nonce: string }> {
  const nonce = await ctx.relay.nonces();
  const f = await form(request);
  const t = f.get('token') ?? '';
  await ctx.relay.del(`access:${digest(t)}`);
  await ctx.relay.del(`refresh:${digest(t)}`);
  return { body: {}, nonce: nonce.current };
}

/** Resource-server check of `Authorization: DPoP <token>` and its proof. */
export async function authenticate(request: Request, ctx: AsContext): Promise<TokenRecord> {
  const m = /^DPoP ([A-Za-z0-9_-]{20,200})$/.exec(request.headers.get('authorization') ?? '');
  if (!m) throw new OAuthError(401, 'invalid_token', 'DPoP access token required', { 'www-authenticate': 'DPoP algs="ES256"' });
  const tr = (await ctx.relay.read(`access:${digest(m[1])}`)) as TokenRecord | null;
  if (!tr || (tr.exp ?? 0) < Date.now()) throw new OAuthError(401, 'invalid_token', 'access token is invalid or expired', { 'www-authenticate': 'DPoP error="invalid_token"' });
  const jkt = await verifyDpop(request.headers.get('dpop'), { htm: request.method, htu: htuOf(request.url), accessToken: m[1] }, ctx.relay);
  if (jkt !== tr.jkt) throw new OAuthError(401, 'invalid_token', 'DPoP key differs from the one the token is bound to', { 'www-authenticate': 'DPoP error="invalid_token"' });
  return tr;
}
