// yataverse-pds: the Aozora PDS on pds.yataverse.com (scope codex:aozora-pds-yataverse, owner
// decisions items 1164 and 1177). Public reads, the OAuth authorization server and the write path;
// in production, live writes stay off until the owner turns them on (ontology.mts).
//
//   GET  /xrpc/_health
//   GET  /xrpc/com.atproto.server.describeServer
//   GET  /xrpc/com.atproto.identity.resolveHandle?handle=
//   GET  /xrpc/com.atproto.repo.describeRepo?repo=
//   GET  /xrpc/com.atproto.repo.getRecord?repo=&collection=&rkey=[&cid=]
//   GET  /xrpc/com.atproto.repo.listRecords?repo=&collection=[&limit=&cursor=&reverse=]
//   GET  /xrpc/com.atproto.sync.getRepo?did=          CARv1 (commit, MST, records)
//   GET  /xrpc/com.atproto.sync.getLatestCommit?did=
//   GET  /xrpc/com.atproto.sync.getRepoStatus?did=
//   GET  /xrpc/com.atproto.sync.listRepos
//   GET  /.well-known/did.json                      did:web:pds.yataverse.com, #atproto_pds = this origin
//   GET  /.well-known/oauth-protected-resource       resource and auth server are this origin
//   GET  /.well-known/oauth-authorization-server
//   POST /oauth/par, GET /oauth/authorize[/status], POST /oauth/token, POST /oauth/revoke   (oauth.mts)
//   GET  /broker/connect                             WebSocket of the 21mbp signing broker -> relay
//   GET  /xrpc/com.atproto.server.getSession         DPoP-authenticated
//   GET  /xrpc/com.atproto.server.getServiceAuth?aud=&lxm=[&exp=]   DPoP-authenticated; CAR import on yataverse.com only
//   POST /xrpc/com.atproto.repo.{createRecord,putRecord,deleteRecord,applyWrites,uploadBlob}
//                                                    liveWriteGate first (403 LiveWritesDisabled
//                                                    while off), then OAuth DPoP auth (writes.mts)
//                                                    or, for a bot account in PDS_ACCOUNT_KEY_AUTH_DIDS,
//                                                    an account-key JWT (account-auth.mts)
//   GET  https://<bot>.pds.yataverse.com/.well-known/did.json | atproto-did   a bot account's did:web
//        document and handle (PdsBotAccount); nothing else is served on a bot host
//
// CORS answers only PDS_ALLOWED_ORIGINS (the Aozora origins), never with credentials.
// Repositories are pinned in PDS_REPOS ({did, handle, head}); blocks come from the Yataverse
// bytes plane (BYTES service binding, else BLOCK_SOURCE_URL) and are checked against their CIDs.
// No R2, KV, D1 or Durable Objects and no secrets here: signatures come from the Secure Enclave
// through the relay (RELAY service binding, pds-relay/), blocks go to the bytes plane.
import { PDS_HOSTNAME, deployedTarget, liveWriteGate, type PdsTarget } from './ontology.mts';
import {
  BlockStore, XrpcError, checkCollection, checkRkey, collections, exportRepoCar, findRepo, getRecord,
  hostedRepos, listRecords, readCommit, type BlockSource, type HostedRepo,
} from './repo.mts';
import { OAuthError, SUPPORTED_SCOPES, authenticate, authorizeStart, authorizeStatus, par, revoke, token, type AsContext, type Relay } from './oauth.mts';
import { accountDidDocument, authenticateAccountKey, checkAccountKeyCollection, isAccountKeyAuth } from './account-auth.mts';
import { commitWrites, importCarToken, serviceAuthGrant, opsFromApplyWrites, opsFromCreate, opsFromDelete, opsFromPut, uploadBlob, type WriteContext } from './writes.mts';

export const DEFAULT_ALLOWED_ORIGINS = 'https://aozora.app, http://tauri.localhost, https://tauri.localhost, tauri://localhost';
const VERSION = 'yataverse-pds/0.2.0';

const SCOPES = SUPPORTED_SCOPES;

const WRITE_METHODS = new Set([
  'com.atproto.repo.createRecord', 'com.atproto.repo.putRecord', 'com.atproto.repo.deleteRecord',
  'com.atproto.repo.applyWrites', 'com.atproto.repo.uploadBlob',
]);

const READ_METHODS = new Set([
  '_health',
  'com.atproto.server.describeServer',
  'com.atproto.identity.resolveHandle',
  'com.atproto.repo.describeRepo',
  'com.atproto.repo.getRecord',
  'com.atproto.repo.listRecords',
  'com.atproto.sync.getRepo',
  'com.atproto.sync.getLatestCommit',
  'com.atproto.sync.getRepoStatus',
  'com.atproto.sync.listRepos',
]);

export function allowedOrigins(env): Set<string> {
  const raw = env?.PDS_ALLOWED_ORIGINS ?? DEFAULT_ALLOWED_ORIGINS;
  return new Set(String(raw).split(',').map((s) => s.trim()).filter(Boolean));
}

function corsHeaders(request: Request, env): Record<string, string> {
  const origin = request.headers.get('origin');
  if (!origin || !allowedOrigins(env).has(origin)) return { vary: 'origin' };
  return {
    vary: 'origin',
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, HEAD, POST, OPTIONS',
    'access-control-allow-headers': 'accept, authorization, content-type, dpop, atproto-accept-labelers, atproto-proxy',
    'access-control-expose-headers': 'dpop-nonce, www-authenticate, content-type',
    'access-control-max-age': '600',
  };
}

const BASE_HEADERS = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: {
    'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...BASE_HEADERS, ...extra } });
}

function xrpcError(status: number, error: string, message: string, extra: Record<string, string> = {}): Response {
  return json(status, { error, message }, extra);
}

function blockSource(env, fetchImpl: typeof fetch): BlockSource {
  const base = String(env?.BLOCK_SOURCE_URL ?? 'https://yataverse.com').replace(/\/+$/, '');
  const get = (path: string, accept: string) => {
    const url = `${base}${path}`;
    const init = { headers: { accept }, redirect: 'manual' as const };
    return env?.BYTES?.fetch ? env.BYTES.fetch(url, init) : fetchImpl(url, init);
  };
  const maxBytes = Number(env?.PDS_MAX_CAR_BYTES ?? 16 * 1024 * 1024);
  const read = async (res: Response) => {
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`upstream ${res.status}`);
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new Error('upstream too large');
    return buf;
  };
  return {
    car: async (cid) => read(await get(`/ipfs/${cid}?format=car`, 'application/vnd.ipld.car')),
    block: async (cid) => read(await get(`/ipfs/${cid}?format=raw`, 'application/vnd.ipld.raw')),
  };
}

function describeServer(t: PdsTarget) {
  return { did: t.serviceDid, availableUserDomains: [], inviteCodeRequired: true, phoneVerificationRequired: false, links: {}, contact: {} };
}

/**
 * The service DID document. When a hosted account uses the service DID itself, its #atproto key
 * (public half of the Secure Enclave key) and handle are listed too; otherwise there are no keys.
 */
function didDocument(t: PdsTarget, repos: HostedRepo[]) {
  const acct = repos.find((r) => r.did === t.serviceDid && r.signingKey);
  return {
    '@context': ['https://www.w3.org/ns/did/v1', ...(acct ? ['https://w3id.org/security/multikey/v1'] : [])],
    id: t.serviceDid,
    ...(acct ? {
      alsoKnownAs: [`at://${acct.handle}`],
      verificationMethod: [{ id: `${t.serviceDid}#atproto`, type: 'Multikey', controller: t.serviceDid, publicKeyMultibase: acct.signingKey }],
    } : {}),
    service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: t.pdsOrigin }],
  };
}

function relayOf(env): Relay | null { return env?.RELAY && typeof env.RELAY.sign === 'function' ? env.RELAY as Relay : null; }

/** The current head: the relay's (after writes) or the pinned one. */
async function withLiveHead(env, repo: HostedRepo): Promise<HostedRepo> {
  const relay = relayOf(env);
  if (!relay || !repo.signingKey) return repo;
  const live = await relay.getHead(repo.did);
  return live ? { ...repo, head: live.head } : repo;
}

function protectedResource(t) {
  return {
    resource: t.pdsOrigin,
    authorization_servers: [t.authServerOrigin],
    scopes_supported: SCOPES,
    bearer_methods_supported: ['header'],
    resource_documentation: 'https://atproto.com',
  };
}

function authorizationServer(t) {
  const o = t.authServerOrigin;
  return {
    issuer: o,
    authorization_endpoint: `${o}/oauth/authorize`,
    token_endpoint: `${o}/oauth/token`,
    pushed_authorization_request_endpoint: `${o}/oauth/par`,
    revocation_endpoint: `${o}/oauth/revoke`,
    jwks_uri: `${o}/oauth/jwks`,
    require_pushed_authorization_requests: true,
    response_types_supported: ['code'],
    response_modes_supported: ['query', 'fragment'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    dpop_signing_alg_values_supported: ['ES256'],
    scopes_supported: SCOPES,
    subject_types_supported: ['public'],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: true,
    request_parameter_supported: false,
    request_uri_parameter_supported: true,
    require_request_uri_registration: true,
  };
}

async function readRoute(method: string, url: URL, env, fetchImpl: typeof fetch): Promise<Response> {
  const q = url.searchParams;
  if (method === '_health') {
    const relay = relayOf(env);
    let brokers = 0;
    if (relay && typeof (relay as { status?: unknown }).status === 'function') {
      try { brokers = (await (relay as unknown as { status(): Promise<{ brokers: unknown[] }> }).status()).brokers.length; } catch { brokers = 0; }
    }
    return json(200, { version: VERSION, commit: env?.SOURCE_COMMIT ?? null, writes: liveWriteGate(env) ? 'off' : 'on', relay: !!relay, brokers });
  }
  if (method === 'com.atproto.server.describeServer') return json(200, describeServer(deployedTarget(env)), { 'cache-control': 'public, max-age=300' });
  const { repos, invalid } = hostedRepos(env);
  if (invalid) return xrpcError(503, 'ServiceUnavailable', 'repository registry is invalid');
  if (method === 'com.atproto.sync.listRepos') {
    const out = [];
    for (const r0 of repos) { const r = await withLiveHead(env, r0); if (r.head) out.push({ did: r.did, head: r.head, active: true }); }
    return json(200, { repos: out });
  }
  if (method === 'com.atproto.identity.resolveHandle') {
    const h = (q.get('handle') ?? '').toLowerCase();
    if (!h) throw new XrpcError(400, 'InvalidRequest', 'handle is required');
    const r = repos.find((x) => x.handle === h);
    if (!r) throw new XrpcError(400, 'HandleNotFound', 'Unable to resolve handle');
    return json(200, { did: r.did });
  }
  const repo: HostedRepo = await withLiveHead(env, findRepo(repos, method.startsWith('com.atproto.sync.') ? q.get('did') : q.get('repo')));
  if (method === 'com.atproto.sync.getRepoStatus') {
    if (!repo.head) return json(200, { did: repo.did, active: true });
    const store = new BlockStore(blockSource(env, fetchImpl), 1);
    const c = await readCommit(store, repo);
    return json(200, { did: repo.did, active: true, rev: c.rev });
  }
  if (!repo.head) throw new XrpcError(400, 'RepoNotFound', `Repo has no commits yet: ${repo.did}`);
  const store = new BlockStore(blockSource(env, fetchImpl), Number(env?.PDS_MAX_BLOCK_FETCHES ?? 40));
  if (method !== 'com.atproto.sync.getLatestCommit') await store.prefetch(repo.head);
  const commit = await readCommit(store, repo);
  if (method === 'com.atproto.sync.getLatestCommit') return json(200, { cid: commit.cid, rev: commit.rev });
  if (method === 'com.atproto.repo.describeRepo') {
    return json(200, { handle: repo.handle, did: repo.did, didDoc: {}, collections: await collections(store, commit), handleIsCorrect: true });
  }
  if (method === 'com.atproto.repo.getRecord') {
    return json(200, await getRecord(store, repo, commit, checkCollection(q.get('collection')), checkRkey(q.get('rkey')), q.get('cid')));
  }
  if (method === 'com.atproto.repo.listRecords') {
    const limit = q.has('limit') ? Number(q.get('limit')) : 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new XrpcError(400, 'InvalidRequest', 'limit must be 1-100');
    const cursor = q.get('cursor');
    if (cursor !== null) checkRkey(cursor);
    return json(200, await listRecords(store, repo, commit, checkCollection(q.get('collection')), { limit, cursor, reverse: q.get('reverse') === 'true' }));
  }
  if (method === 'com.atproto.sync.getRepo') {
    const car = await exportRepoCar(store, commit);
    return new Response(car, { status: 200, headers: { 'content-type': 'application/vnd.ipld.car', 'content-length': String(car.length), 'cache-control': 'no-store', ...BASE_HEADERS } });
  }
  throw new XrpcError(501, 'MethodNotImplemented', `Method not implemented: ${method}`);
}

// ---- OAuth pages ------------------------------------------------------------------------------
const esc = (s: string) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const AUTHORIZE_SCRIPT = `var u=new URL(location.href);var s=document.getElementById('s');
function poll(){fetch('/oauth/authorize/status?request_uri='+encodeURIComponent(u.searchParams.get('request_uri')),{credentials:'omit'})
.then(function(r){return r.json()}).then(function(j){if(j.redirect){location.replace(j.redirect);return}
if(j.status==='pending'){setTimeout(poll,1500);return}s.textContent='このリクエストは期限切れです。Aozora からやり直してください。'})
.catch(function(){setTimeout(poll,3000)})}poll();`;

async function scriptHash(src: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(src)));
  return `'sha256-${btoa(String.fromCharCode(...d))}'`;
}

async function authorizePage(a: { clientName: string; clientId: string; handle: string; did: string; scope: string; code: string; brokerOnline: boolean }): Promise<Response> {
  const body = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>Aozora サインインの承認</title>
<style>body{font:16px/1.5 system-ui,sans-serif;margin:2rem auto;max-width:36rem;padding:0 1rem}code{font-size:1.6rem;letter-spacing:.1em}dt{color:#555}</style></head>
<body><h1>サインインの承認</h1>
<dl><dt>アプリ</dt><dd>${esc(a.clientName)}<br><small>${esc(a.clientId)}</small></dd><dt>アカウント</dt><dd>${esc(a.handle)}<br><small>${esc(a.did)}</small></dd><dt>スコープ</dt><dd>${esc(a.scope)}</dd></dl>
<p>確認コード</p><p><code>${esc(a.code)}</code></p>
<p id="s">${a.brokerOnline ? 'このアカウントの鍵を持つホストで、同じ確認コードを確かめて承認してください。承認されるとアプリに戻ります。' : '署名ブローカーがオフラインのため承認できません。'}</p>
${a.brokerOnline ? `<script>${AUTHORIZE_SCRIPT}</script>` : ''}</body></html>`;
  return new Response(body, { status: a.brokerOnline ? 200 : 503, headers: {
    'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', ...BASE_HEADERS,
    'content-security-policy': `default-src 'none'; script-src ${await scriptHash(AUTHORIZE_SCRIPT)}; connect-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  } });
}

function oauthJson(status: number, body: unknown, nonce?: string): Response {
  return json(status, body, nonce ? { 'dpop-nonce': nonce } : {});
}

async function oauthRoute(request: Request, url: URL, ctx: AsContext): Promise<Response> {
  const p = url.pathname;
  if (p === '/oauth/jwks') return json(200, { keys: [] });
  if (p === '/oauth/par' && request.method === 'POST') { const r = await par(request, ctx); return oauthJson(201, r.body, r.nonce); }
  if (p === '/oauth/token' && request.method === 'POST') { const r = await token(request, ctx); return oauthJson(200, r.body, r.nonce); }
  if (p === '/oauth/revoke' && request.method === 'POST') { const r = await revoke(request, ctx); return oauthJson(200, r.body, r.nonce); }
  if (p === '/oauth/authorize' && request.method === 'GET') {
    const a = await authorizeStart(url, ctx);
    return authorizePage({ clientName: a.rec.client_name, clientId: a.rec.client_id, handle: a.account.handle, did: a.account.did, scope: a.rec.scope, code: a.code, brokerOnline: a.brokerOnline });
  }
  if (p === '/oauth/authorize/status' && request.method === 'GET') return json(200, await authorizeStatus(url, ctx));
  throw new OAuthError(404, 'not_found', 'unknown OAuth endpoint');
}

// ---- Writes -----------------------------------------------------------------------------------
async function writeContext(env, relay: Relay, target: PdsTarget, fetchImpl: typeof fetch): Promise<WriteContext> {
  const base = String(env?.BLOCK_SOURCE_URL ?? 'https://yataverse.com').replace(/\/+$/, '');
  // The bytes plane pins the PDS service key (SERVICE_AUTH_PDS_KEYS): CAR imports are attested by
  // the service account's key for every hosted account, bot accounts included.
  const serviceKey = hostedRepos(env).repos.find((r) => r.did === target.serviceDid)?.signingKey ?? null;
  return {
    relay,
    source: blockSource(env, fetchImpl),
    maxRecords: Number(env?.PDS_MAX_REPO_RECORDS ?? 2000),
    maxFetches: Number(env?.PDS_MAX_BLOCK_FETCHES ?? 40),
    async importCar(car, repo) {
      const tok = await importCarToken(relay, target.serviceDid, repo, serviceKey ?? repo.signingKey!);
      const init = { method: 'POST', headers: { 'content-type': 'application/vnd.ipld.car', authorization: `Bearer ${tok}` }, body: car, redirect: 'manual' as const };
      const res = env?.BYTES?.fetch ? await env.BYTES.fetch(`${base}/ipfs/`, init) : await fetchImpl(`${base}/ipfs/`, init);
      if (res.status !== 201 && res.status !== 200) {
        const detail = await res.text().catch(() => '');
        throw new XrpcError(502, 'BlockStoreFailure', `bytes plane refused the CAR: ${res.status} ${detail.slice(0, 160)}`);
      }
      const b = await res.json().catch(() => null);
      if (b?.verified !== true) throw new XrpcError(502, 'BlockStoreFailure', 'bytes plane did not verify the CAR');
    },
  };
}

/**
 * A token the signed-in account can show to another service (AWAI-3370). OAuth sessions only: a bot
 * account's own key may post, not store files, so account-key requests are refused here.
 */
async function serviceAuthRoute(request: Request, url: URL, env, target: PdsTarget, ctx: AsContext): Promise<Response> {
  const auth = await authenticate(request, ctx);
  if (!auth.scope.split(' ').includes('transition:generic')) throw new XrpcError(403, 'InsufficientScope', 'service auth needs transition:generic');
  const { repos } = hostedRepos(env);
  const repo = repos.find((r) => r.did === auth.sub);
  if (!repo?.signingKey) throw new XrpcError(403, 'RepoNotWritable', 'the signed-in account is not hosted here with a signing key');
  const { exp } = serviceAuthGrant(url.searchParams);
  const serviceKey = repos.find((r) => r.did === target.serviceDid)?.signingKey ?? repo.signingKey;
  return json(200, { token: await importCarToken(ctx.relay, target.serviceDid, repo, serviceKey, undefined, exp) }, { 'cache-control': 'no-store' });
}

async function readJsonBody(request: Request, max = 1_000_000) {
  if (!String(request.headers.get('content-type') ?? '').startsWith('application/json')) throw new XrpcError(400, 'InvalidRequest', 'body must be application/json');
  const t = await request.text();
  if (t.length > max) throw new XrpcError(413, 'PayloadTooLarge', 'body too large');
  try { return JSON.parse(t); } catch { throw new XrpcError(400, 'InvalidRequest', 'body is not JSON'); }
}

async function writeRoute(method: string, request: Request, env, target: PdsTarget, ctx: AsContext, fetchImpl: typeof fetch): Promise<Response> {
  const keyAuth = isAccountKeyAuth(request);
  const auth = keyAuth ? await authenticateAccountKey(request, method, { env, repos: ctx.repos, relay: ctx.relay, serviceDid: target.serviceDid }) : await authenticate(request, ctx);
  if (!auth.scope.split(' ').includes('transition:generic')) throw new XrpcError(403, 'InsufficientScope', 'repository writes need transition:generic');
  const { repos } = hostedRepos(env);
  const wc = await writeContext(env, ctx.relay, target, fetchImpl);
  if (method === 'com.atproto.repo.uploadBlob') {
    const repo = repos.find((r) => r.did === auth.sub);
    if (!repo) throw new XrpcError(403, 'RepoNotWritable', 'the signed-in account is not hosted here');
    const max = Number(env?.PDS_MAX_BLOB_BYTES ?? 1_000_000);
    const bytes = new Uint8Array(await request.arrayBuffer());
    return json(200, await uploadBlob(wc, repo, bytes, String(request.headers.get('content-type') ?? '').split(';')[0].trim(), max));
  }
  const body = await readJsonBody(request);
  if (keyAuth) checkAccountKeyCollection(body?.collection);
  const repo = findRepo(repos, body?.repo ?? null);
  if (repo.did !== auth.sub) throw new XrpcError(403, 'AuthRequiredForRepo', 'the access token is for another account');
  const ops = method === 'com.atproto.repo.createRecord' ? opsFromCreate(body)
    : method === 'com.atproto.repo.putRecord' ? opsFromPut(body)
    : method === 'com.atproto.repo.deleteRecord' ? opsFromDelete(body)
    : opsFromApplyWrites(body);
  const { results, commit } = await commitWrites(wc, repo, ops, body?.swapCommit ?? null);
  if (method === 'com.atproto.repo.applyWrites') {
    return json(200, { commit, results: results.map((r) => r.action === 'delete'
      ? { $type: 'com.atproto.repo.applyWrites#deleteResult' }
      : { $type: `com.atproto.repo.applyWrites#${r.action}Result`, uri: r.uri, cid: r.cid, validationStatus: 'unknown' }) });
  }
  if (method === 'com.atproto.repo.deleteRecord') return json(200, { commit });
  return json(200, { uri: results[0].uri, cid: results[0].cid, commit, validationStatus: 'unknown' });
}

export async function handle(request: Request, env, fetchImpl: typeof fetch = fetch): Promise<Response> {
  const url = new URL(request.url);
  const cors = corsHeaders(request, env);
  const origin = request.headers.get('origin');
  const withCors = (r: Response) => { if (r.status === 101) return r; const h = new Headers(r.headers); for (const [k, v] of Object.entries(cors)) h.set(k, v); return new Response(r.body, { status: r.status, headers: h }); };
  if (request.method === 'OPTIONS') {
    if (!cors['access-control-allow-origin']) return new Response(null, { status: 403, headers: { vary: 'origin', ...BASE_HEADERS } });
    return new Response(null, { status: 204, headers: { ...cors, ...BASE_HEADERS } });
  }
  // A browser page from an origin outside the list gets no write or OAuth answer at all.
  if (origin && !cors['access-control-allow-origin'] && request.method !== 'GET' && request.method !== 'HEAD') {
    return xrpcError(403, 'OriginNotAllowed', 'this origin may not call this PDS', { vary: 'origin' });
  }
  const target = deployedTarget(env);
  const relay = relayOf(env);
  const asCtx = (): AsContext => {
    const { repos, invalid } = hostedRepos(env);
    if (invalid) throw new XrpcError(503, 'ServiceUnavailable', 'repository registry is invalid');
    return { issuer: target.authServerOrigin, env, relay: relay!, repos, fetchImpl };
  };
  try {
    // A bot account's handle host (<bot>.pds.yataverse.com): its did:web document and handle only.
    if (url.hostname !== new URL(target.pdsOrigin).hostname) {
      const acct = hostedRepos(env).repos.find((r) => r.handle === url.hostname && r.did === `did:web:${url.hostname}` && r.signingKey);
      if (!acct) return withCors(xrpcError(404, 'NotFound', 'not found'));
      if (request.method !== 'GET' && request.method !== 'HEAD') return withCors(xrpcError(405, 'MethodNotAllowed', 'GET only', { allow: 'GET, HEAD' }));
      if (url.pathname === '/.well-known/did.json') return withCors(json(200, accountDidDocument(acct, target.pdsOrigin), { 'cache-control': 'public, max-age=300' }));
      if (url.pathname === '/.well-known/atproto-did') {
        return withCors(new Response(acct.did, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=300', ...BASE_HEADERS } }));
      }
      if (url.pathname === '/') return withCors(new Response(`${acct.handle}: an ATProto account on ${target.pdsOrigin}.\n`, { headers: { 'content-type': 'text/plain; charset=utf-8', ...BASE_HEADERS } }));
      return withCors(xrpcError(404, 'NotFound', 'not found'));
    }
    if (url.pathname === '/.well-known/oauth-protected-resource' || url.pathname === '/.well-known/oauth-authorization-server') {
      if (request.method !== 'GET' && request.method !== 'HEAD') return withCors(xrpcError(405, 'MethodNotAllowed', 'GET only', { allow: 'GET, HEAD' }));
      const body = url.pathname.endsWith('protected-resource') ? protectedResource(target) : authorizationServer(target);
      return withCors(json(200, body, { 'cache-control': 'public, max-age=300' }));
    }
    if (url.pathname === '/.well-known/did.json') {
      if (request.method !== 'GET' && request.method !== 'HEAD') return withCors(xrpcError(405, 'MethodNotAllowed', 'GET only', { allow: 'GET, HEAD' }));
      return withCors(json(200, didDocument(target, hostedRepos(env).repos), { 'cache-control': 'public, max-age=300' }));
    }
    if (url.pathname === '/.well-known/atproto-did') {
      const r = hostedRepos(env).repos.find((x) => x.handle === url.hostname);
      if (!r) return withCors(xrpcError(404, 'NotFound', 'no handle here'));
      return withCors(new Response(r.did, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=300', ...BASE_HEADERS } }));
    }
    if (url.pathname === '/broker/connect') {
      // The 21mbp signing broker's outbound WebSocket; the relay authenticates it by key.
      if (!relay || !env.RELAY.fetch) return xrpcError(503, 'WritePathNotProvisioned', 'no signing relay is bound');
      return env.RELAY.fetch(request);
    }
    if (url.pathname.startsWith('/oauth/')) {
      if (url.pathname === '/oauth/jwks') return withCors(json(200, { keys: [] }));
      if (liveWriteGate(env) || !relay) {
        return withCors(json(503, { error: 'temporarily_unavailable', error_description: 'Sign-in is not offered: live writes are off on this PDS.' }));
      }
      try { return withCors(await oauthRoute(request, url, asCtx())); }
      catch (e) {
        if (e instanceof OAuthError) return withCors(json(e.status, { error: e.error, error_description: e.message }, e.headers));
        throw e;
      }
    }
    if (url.pathname.startsWith('/xrpc/')) {
      const method = url.pathname.slice('/xrpc/'.length);
      if (request.method === 'POST') {
        const g = liveWriteGate(env);
        if (g) return withCors(json(g.status, { error: g.error, message: g.message, requiresOwner: g.requiresOwner }));
        if (method === 'com.atproto.server.createSession' || method === 'com.atproto.server.refreshSession' || method === 'com.atproto.server.createAccount') {
          return withCors(xrpcError(400, 'AuthMethodNotSupported', 'This PDS has no passwords or app passwords (ADR-0093). Sign in with ATProto OAuth.'));
        }
        if (!WRITE_METHODS.has(method)) return withCors(xrpcError(501, 'MethodNotImplemented', `Method not implemented: ${method}`));
        if (!relay) return withCors(xrpcError(503, 'WritePathNotProvisioned', 'no signing relay is bound to this PDS'));
        try { return withCors(await writeRoute(method, request, env, target, asCtx(), fetchImpl)); }
        catch (e) {
          if (e instanceof OAuthError) return withCors(json(e.status, { error: e.error === 'invalid_token' ? 'InvalidToken' : e.error, message: e.message }, e.headers));
          throw e;
        }
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') return withCors(xrpcError(405, 'MethodNotAllowed', 'GET or POST', { allow: 'GET, HEAD, POST' }));
      if (method === 'com.atproto.server.getSession') {
        if (liveWriteGate(env) || !relay) return withCors(xrpcError(401, 'AuthRequired', 'no sessions while live writes are off'));
        try {
          const ctx = asCtx();
          const auth = await authenticate(request, ctx);
          const r = ctx.repos.find((x) => x.did === auth.sub);
          return withCors(json(200, { did: auth.sub, handle: r?.handle ?? 'handle.invalid', active: true }));
        } catch (e) {
          if (e instanceof OAuthError) return withCors(json(e.status, { error: 'InvalidToken', message: e.message }, e.headers));
          throw e;
        }
      }
      if (method === 'com.atproto.server.getServiceAuth') {
        if (liveWriteGate(env) || !relay) return withCors(xrpcError(401, 'AuthRequired', 'no sessions while live writes are off'));
        try { return withCors(await serviceAuthRoute(request, url, env, target, asCtx())); }
        catch (e) {
          if (e instanceof OAuthError) return withCors(json(e.status, { error: 'InvalidToken', message: e.message }, e.headers));
          throw e;
        }
      }
      if (!READ_METHODS.has(method)) return withCors(xrpcError(501, 'MethodNotImplemented', `Method not implemented: ${method}`));
      return withCors(await readRoute(method, url, env, fetchImpl));
    }
    if (url.pathname === '/' && (request.method === 'GET' || request.method === 'HEAD')) {
      const mode = liveWriteGate(env) ? 'reads only; live writes off' : 'reads and writes';
      return withCors(new Response(`${new URL(target.pdsOrigin).hostname}: an ATProto PDS for Aozora (${mode}).\n`, { headers: { 'content-type': 'text/plain; charset=utf-8', ...BASE_HEADERS } }));
    }
    return withCors(xrpcError(404, 'NotFound', 'not found'));
  } catch (e) {
    if (e instanceof XrpcError) return withCors(xrpcError(e.status, e.error, e.message));
    console.log(JSON.stringify({ event: 'pds-error', message: String((e as Error)?.message ?? e).slice(0, 200) }));
    return withCors(xrpcError(500, 'InternalServerError', 'internal error'));
  }
}

export default {
  fetch(request: Request, env): Promise<Response> { return handle(request, env); },
};
