// Account-key request auth for the PDS's own bot accounts (codex:itonami-aozora-activity-report,
// west-manifest rule 31 evaluateBotActivityPost).
//
// A bot account (PdsBotAccount, listed in PDS_ACCOUNT_KEY_AUTH_DIDS) signs each write request with
// the same Secure Enclave key that signs its repo commits. There is no password, session, app
// password or OAuth grant (ADR-0093): holding the account key is the account, and the PDS already
// trusts that key for every commit it stores. The request carries
//
//   Authorization: Bearer <ES256 JWT>
//   header  {typ: "JWT", alg: "ES256"}
//   payload {iss: <account DID>, aud: <PDS service DID>, lxm: <XRPC method>, iat, exp, jti}
//
// and is accepted only when: iss is listed and hosted here with that signing key; aud is this
// PDS; lxm is the method called and is one of ACCOUNT_KEY_METHODS; exp - iat <= 120 s, iat is
// within 60 s of now and exp is in the future; jti is new (kept by the relay until exp + 60 s);
// the signature is low-S P-256 over the signing input. The collection must be one of
// ACCOUNT_KEY_COLLECTIONS (posts and the profile record).
import { b64url, multikeyToP256, verifyP256 } from './keys.mts';
import { XrpcError, type HostedRepo } from './repo.mts';
import type { Relay } from './oauth.mts';

export const ACCOUNT_KEY_METHODS: ReadonlySet<string> = new Set([
  'com.atproto.repo.createRecord', 'com.atproto.repo.deleteRecord', 'com.atproto.repo.putRecord',
]);
export const ACCOUNT_KEY_COLLECTIONS: ReadonlySet<string> = new Set(['app.bsky.feed.post', 'app.bsky.actor.profile']);
export const ACCOUNT_KEY_MAX_LIFETIME_S = 120;
const SKEW_S = 60;
const JWT_RE = /^Bearer ([A-Za-z0-9_-]{10,400})\.([A-Za-z0-9_-]{10,1200})\.([A-Za-z0-9_-]{80,90})$/;
const JTI_RE = /^[A-Za-z0-9_-]{16,64}$/;

export function accountKeyAuthDids(env): Set<string> {
  return new Set(String(env?.PDS_ACCOUNT_KEY_AUTH_DIDS ?? '').split(',').map((s) => s.trim()).filter(Boolean));
}

/** True when the request carries an account-key JWT (not an OAuth DPoP token). */
export function isAccountKeyAuth(request: Request): boolean {
  return JWT_RE.test(request.headers.get('authorization') ?? '');
}

const dec = new TextDecoder();
const parse = (s: string) => { try { return JSON.parse(dec.decode(b64url.decode(s)!)); } catch { return null; } };

export async function authenticateAccountKey(
  request: Request,
  method: string,
  ctx: { env; repos: HostedRepo[]; relay: Relay; serviceDid: string; nowS?: number },
): Promise<{ sub: string; scope: string; via: 'account-key' }> {
  const deny = (msg: string) => new XrpcError(401, 'InvalidToken', msg);
  const m = JWT_RE.exec(request.headers.get('authorization') ?? '');
  if (!m) throw deny('account-key JWT required');
  const h = parse(m[1]), p = parse(m[2]);
  if (!h || !p) throw deny('JWT does not parse');
  if (h.alg !== 'ES256' || h.typ !== 'JWT') throw deny('JWT header must be ES256');
  if (!ACCOUNT_KEY_METHODS.has(method) || p.lxm !== method) throw new XrpcError(403, 'InvalidToken', 'JWT is not for this method');
  if (p.aud !== ctx.serviceDid) throw deny('JWT audience is not this PDS');
  const now = ctx.nowS ?? Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(p.iat) || !Number.isSafeInteger(p.exp) || p.exp <= p.iat || p.exp - p.iat > ACCOUNT_KEY_MAX_LIFETIME_S
    || Math.abs(p.iat - now) > SKEW_S || p.exp <= now) throw deny('JWT lifetime not allowed or expired');
  if (typeof p.jti !== 'string' || !JTI_RE.test(p.jti)) throw deny('JWT needs a jti');
  if (!accountKeyAuthDids(ctx.env).has(p.iss)) throw new XrpcError(403, 'AuthMethodNotSupported', 'this account does not sign its own requests here');
  const repo = ctx.repos.find((r) => r.did === p.iss);
  const pub = repo?.signingKey ? multikeyToP256(repo.signingKey) : null;
  if (!pub) throw new XrpcError(403, 'RepoNotWritable', 'the account is not hosted here with a signing key');
  const sig = b64url.decode(m[3]);
  if (!sig || !verifyP256(pub, new TextEncoder().encode(`${m[1]}.${m[2]}`), sig)) throw deny('JWT signature does not verify under the account key');
  const seen = `acctjti:${p.iss}:${p.jti}`;
  if (await ctx.relay.read(seen)) throw deny('JWT already used');
  await ctx.relay.put(seen, { exp: p.exp }, (p.exp - now + SKEW_S) * 1000);
  return { sub: p.iss, scope: 'atproto transition:generic', via: 'account-key' };
}

/** Collections an account-key request may write. */
export function checkAccountKeyCollection(collection: unknown): void {
  if (typeof collection !== 'string' || !ACCOUNT_KEY_COLLECTIONS.has(collection)) {
    throw new XrpcError(403, 'InvalidRequest', 'account-key requests write posts and the profile only');
  }
}

/** The account's own did:web document, served on its handle host. */
export function accountDidDocument(repo: HostedRepo, pdsOrigin: string) {
  return {
    '@context': ['https://www.w3.org/ns/did/v1', 'https://w3id.org/security/multikey/v1'],
    id: repo.did,
    alsoKnownAs: [`at://${repo.handle}`],
    verificationMethod: [{ id: `${repo.did}#atproto`, type: 'Multikey', controller: repo.did, publicKeyMultibase: repo.signingKey }],
    service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: pdsOrigin }],
  };
}
