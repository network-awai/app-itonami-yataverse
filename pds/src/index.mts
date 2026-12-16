// yataverse-pds: the Aozora PDS on pds.yataverse.com (scope codex:aozora-pds-yataverse, owner
// decision item 1164). Public reads and OAuth metadata only; live writes are off (ontology.mts).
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
//   *    /oauth/*                                     no grants: no sessions or credentials (ADR-0093)
//   POST /xrpc/*                                     liveWriteGate: 403 LiveWritesDisabled
//
// CORS answers only PDS_ALLOWED_ORIGINS (the Aozora origins), never with credentials.
// Repositories are pinned in PDS_REPOS ({did, handle, head}); blocks come from the Yataverse
// bytes plane (BYTES service binding, else BLOCK_SOURCE_URL) and are checked against their CIDs.
// No R2, KV, D1 or Durable Objects; no secrets.
import { DEFAULT_PDS_TARGET, PDS_HOSTNAME, deployedTarget, liveWriteGate } from './ontology.mts';
import {
  BlockStore, XrpcError, checkCollection, checkRkey, collections, exportRepoCar, findRepo, getRecord,
  hostedRepos, listRecords, readCommit, type BlockSource, type HostedRepo,
} from './repo.mts';

export const DEFAULT_ALLOWED_ORIGINS = 'https://aozora.app, http://tauri.localhost, https://tauri.localhost, tauri://localhost';
const VERSION = 'yataverse-pds/0.1.0';

const SCOPES = ['atproto', 'transition:generic', 'transition:chat.bsky'];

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
    const init = { headers: { accept }, redirect: 'error' as const };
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

function describeServer() {
  return { did: DEFAULT_PDS_TARGET.serviceDid, availableUserDomains: [], inviteCodeRequired: true, phoneVerificationRequired: false, links: {}, contact: {} };
}

/** The service DID document. No verification methods: this PDS holds no signing keys. */
function didDocument(t) {
  return {
    '@context': ['https://www.w3.org/ns/did/v1'],
    id: t.serviceDid,
    service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: t.pdsOrigin }],
  };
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
    token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
    token_endpoint_auth_signing_alg_values_supported: ['ES256'],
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
  if (method === '_health') return json(200, { version: VERSION, commit: env?.SOURCE_COMMIT ?? null });
  if (method === 'com.atproto.server.describeServer') return json(200, describeServer(), { 'cache-control': 'public, max-age=300' });
  const { repos, invalid } = hostedRepos(env);
  if (invalid) return xrpcError(503, 'ServiceUnavailable', 'repository registry is invalid');
  if (method === 'com.atproto.sync.listRepos') {
    const out = [];
    for (const r of repos) out.push({ did: r.did, head: r.head, active: true });
    return json(200, { repos: out });
  }
  if (method === 'com.atproto.identity.resolveHandle') {
    const h = (q.get('handle') ?? '').toLowerCase();
    if (!h) throw new XrpcError(400, 'InvalidRequest', 'handle is required');
    const r = repos.find((x) => x.handle === h);
    if (!r) throw new XrpcError(400, 'HandleNotFound', 'Unable to resolve handle');
    return json(200, { did: r.did });
  }
  const repo: HostedRepo = findRepo(repos, method.startsWith('com.atproto.sync.') ? q.get('did') : q.get('repo'));
  if (method === 'com.atproto.sync.getRepoStatus') {
    const store = new BlockStore(blockSource(env, fetchImpl), 1);
    const c = await readCommit(store, repo);
    return json(200, { did: repo.did, active: true, rev: c.rev });
  }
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

export async function handle(request: Request, env, fetchImpl: typeof fetch = fetch): Promise<Response> {
  const url = new URL(request.url);
  const cors = corsHeaders(request, env);
  const origin = request.headers.get('origin');
  const withCors = (r: Response) => { const h = new Headers(r.headers); for (const [k, v] of Object.entries(cors)) h.set(k, v); return new Response(r.body, { status: r.status, headers: h }); };
  if (request.method === 'OPTIONS') {
    if (!cors['access-control-allow-origin']) return new Response(null, { status: 403, headers: { vary: 'origin', ...BASE_HEADERS } });
    return new Response(null, { status: 204, headers: { ...cors, ...BASE_HEADERS } });
  }
  // A browser page from an origin outside the list gets no write or OAuth answer at all.
  if (origin && !cors['access-control-allow-origin'] && request.method !== 'GET' && request.method !== 'HEAD') {
    return xrpcError(403, 'OriginNotAllowed', 'this origin may not call this PDS', { vary: 'origin' });
  }
  const target = deployedTarget(env);
  try {
    if (url.pathname === '/.well-known/oauth-protected-resource' || url.pathname === '/.well-known/oauth-authorization-server') {
      if (request.method !== 'GET' && request.method !== 'HEAD') return withCors(xrpcError(405, 'MethodNotAllowed', 'GET only', { allow: 'GET, HEAD' }));
      const body = url.pathname.endsWith('protected-resource') ? protectedResource(target) : authorizationServer(target);
      return withCors(json(200, body, { 'cache-control': 'public, max-age=300' }));
    }
    if (url.pathname === '/.well-known/did.json') {
      if (request.method !== 'GET' && request.method !== 'HEAD') return withCors(xrpcError(405, 'MethodNotAllowed', 'GET only', { allow: 'GET, HEAD' }));
      return withCors(json(200, didDocument(target), { 'cache-control': 'public, max-age=300' }));
    }
    if (url.pathname === '/oauth/jwks') return withCors(json(200, { keys: [] }));
    if (url.pathname.startsWith('/oauth/')) {
      return withCors(json(503, { error: 'temporarily_unavailable', error_description: 'Sign-in is not offered: this PDS issues no sessions or credentials until the owner enables live writes.' }));
    }
    if (url.pathname.startsWith('/xrpc/')) {
      const method = url.pathname.slice('/xrpc/'.length);
      if (request.method === 'POST') {
        const g = liveWriteGate(env);
        return withCors(json(g.status, { error: g.error, message: g.message, requiresOwner: g.requiresOwner }));
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') return withCors(xrpcError(405, 'MethodNotAllowed', 'GET or POST', { allow: 'GET, HEAD, POST' }));
      if (!READ_METHODS.has(method)) return withCors(xrpcError(501, 'MethodNotImplemented', `Method not implemented: ${method}`));
      return withCors(await readRoute(method, url, env, fetchImpl));
    }
    if (url.pathname === '/' && (request.method === 'GET' || request.method === 'HEAD')) {
      return withCors(new Response(`${PDS_HOSTNAME}: an ATProto PDS for Aozora (reads only; live writes off).\n`, { headers: { 'content-type': 'text/plain; charset=utf-8', ...BASE_HEADERS } }));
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
