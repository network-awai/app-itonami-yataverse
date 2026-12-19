import { createOAuthBasicAuthorization } from '../../src/osdk/oauth-basic.mts';

export const FOUNDRY_OAUTH_ORIGIN = 'https://yataverse.com';
export const FOUNDRY_OAUTH_ISSUER = FOUNDRY_OAUTH_ORIGIN + '/multipass';
export const FOUNDRY_OAUTH_AUTHORIZE_PATH = '/multipass/api/oauth2/authorize';
export const FOUNDRY_OAUTH_TOKEN_PATH = '/multipass/api/oauth2/token';
export const FOUNDRY_OAUTH_REVOCATION_PATH = '/multipass/api/oauth2/revoke_token';
type TokenPath = typeof FOUNDRY_OAUTH_TOKEN_PATH | typeof FOUNDRY_OAUTH_REVOCATION_PATH;
const awaiIssuer = 'https://auth.awai.network';
const formType = 'application/x-www-form-urlencoded';
const basicChallenge = 'Basic realm="OAuth"';
const tokenRequestLimit = 2048;
const tokenResponseLimit = 8192;
const timeoutMs = 10_000;
const authorizationLimit = 1030;
const confidentialFields = new Set(['grant_type', 'resource', 'scope', 'client_id', 'client_secret']);
const codeRequired = ['client_id', 'redirect_uri', 'code', 'code_verifier'];
const refreshRequired = ['client_id', 'refresh_token'];
const revocationRequired = ['client_id', 'token'];
const codeFields = new Set([...codeRequired, 'grant_type', 'resource']);
const refreshFields = new Set([...refreshRequired, 'grant_type', 'scope', 'resource']);
const revocationFields = new Set([...revocationRequired, 'token_type_hint']);
const issuerStatuses = new Set([200, 400, 401, 429, 503]);

type ReadCapped = (message: Request | Response, cap: number) => Promise<Uint8Array | null>;

function tokenHeaders(): Headers {
  return new Headers({ 'cache-control': 'no-store', pragma: 'no-cache' });
}

function reply(body: object, status: number, extra?: HeadersInit): Response {
  const headers = tokenHeaders();
  for (const [name, value] of new Headers(extra)) headers.set(name, value);
  return Response.json(body, { status, headers });
}

function unavailable(): Response {
  return reply({ error: 'temporarily_unavailable' }, 503);
}

export function redirectFoundryOAuthAuthorization(request: Request, url: URL): Response {
  if (request.method !== 'GET') return reply({ error: 'invalid_request' }, 405, { allow: 'GET' });
  if (url.search.length > tokenRequestLimit) return reply({ error: 'invalid_request' }, 400);
  const target = new URL(FOUNDRY_OAUTH_AUTHORIZE_PATH, awaiIssuer);
  target.search = url.search;
  return new Response(null, { status: 302, headers: {
    location: target.href, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
  } });
}

async function relayTokenRequest(
  request: Request, url: string, headers: Headers, readCapped: ReadCapped, fetchImpl: typeof fetch,
  body?: URLSearchParams,
): Promise<Response> {
  try {
    const response = await fetchImpl(url, {
      method: request.method, headers, body, redirect: 'manual',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(timeoutMs)]),
    });
    const responseHeaders = tokenHeaders();
    const origin = headers.get('origin');
    const allowsOrigin = origin !== null && response.headers.get('access-control-allow-origin') === origin;
    if (origin !== null) responseHeaders.set('vary', 'Origin');
    if (allowsOrigin) responseHeaders.set('access-control-allow-origin', origin);
    if (request.method === 'OPTIONS' && allowsOrigin && response.status === 204) {
      responseHeaders.set('access-control-allow-methods', 'POST');
      responseHeaders.set('access-control-allow-headers', 'accept, content-type');
      return new Response(null, { status: 204, headers: responseHeaders });
    }
    // RFC 7009 returns 200 and the caller ignores the response body.
    if (request.method === 'POST' && url === awaiIssuer + FOUNDRY_OAUTH_REVOCATION_PATH && response.status === 200) {
      await response.body?.cancel();
      return new Response(null, { status: 200, headers: responseHeaders });
    }
    if (!issuerStatuses.has(response.status)
      || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      await response.body?.cancel();
      return unavailable();
    }
    const bytes = await readCapped(response, tokenResponseLimit);
    if (!bytes) {
      if (!response.bodyUsed) await response.body?.cancel();
      return unavailable();
    }
    const data: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!data || typeof data !== 'object' || Array.isArray(data)) return unavailable();
    if (response.status === 401 && headers.has('authorization')) responseHeaders.set('www-authenticate', basicChallenge);
    return Response.json(data, { status: response.status, headers: responseHeaders });
  } catch {
    return unavailable();
  }
}

export async function browserAccessIsActive(token: string, fetchImpl: typeof fetch): Promise<boolean> {
  const response = await fetchImpl(awaiIssuer + '/multipass/api/oauth2/token_status', {
    method: 'POST', headers: { authorization: 'Bearer ' + token },
    redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
  });
  await response.body?.cancel();
  if (response.status !== 204 && response.status !== 401) throw new Error('Browser grant status unavailable');
  return response.status === 204;
}

export async function forwardFoundryOAuthToken(
  request: Request, path: TokenPath, readCapped: ReadCapped, fetchImpl: typeof fetch,
): Promise<Response> {
  const origin = request.headers.get('origin');
  const browserTokenUrl = awaiIssuer + path;
  if (new URL(request.url).search) return reply({ error: 'invalid_request' }, 400);
  if (request.method === 'OPTIONS' && origin !== null) {
    const method = request.headers.get('access-control-request-method');
    const requestedHeaders = request.headers.get('access-control-request-headers');
    if (method !== 'POST') return reply({ error: 'invalid_request' }, 400);
    const headers = new Headers({ origin, 'access-control-request-method': method });
    if (requestedHeaders) headers.set('access-control-request-headers', requestedHeaders);
    return relayTokenRequest(request, browserTokenUrl, headers, readCapped, fetchImpl);
  }
  if (request.method !== 'POST') return reply({ error: 'invalid_request' }, 405, { allow: 'POST' });
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== formType) {
    return reply({ error: 'invalid_request' }, 400);
  }

  let grant: URLSearchParams;
  try {
    const bytes = await readCapped(request, tokenRequestLimit);
    if (!bytes) return reply({ error: 'invalid_request' }, 400);
    const form = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    // Check percent escapes before URLSearchParams can substitute replacement characters.
    decodeURIComponent(form);
    grant = new URLSearchParams(form);
  } catch {
    return reply({ error: 'invalid_request' }, 400);
  }
  const grantType = grant.get('grant_type');
  const [required, allowed] = path === FOUNDRY_OAUTH_REVOCATION_PATH ? [revocationRequired, revocationFields]
    : grantType === 'authorization_code' ? [codeRequired, codeFields]
      : grantType === 'refresh_token' ? [refreshRequired, refreshFields]
        : [null, confidentialFields];
  const fields = [...grant.keys()];
  if ((!required && !grantType) || fields.some(field => !allowed.has(field)) || new Set(fields).size !== fields.length) {
    return reply({ error: 'invalid_request' }, 400);
  }

  const headers = new Headers({ accept: 'application/json', 'content-type': formType });
  let authorization = request.headers.get('authorization');
  if (required) {
    if (authorization !== null || required.some(field => !grant.get(field))) {
      return reply({ error: 'invalid_request' }, 400);
    }
    if (origin !== null) headers.set('origin', origin);
    return relayTokenRequest(request, browserTokenUrl, headers, readCapped, fetchImpl, grant);
  }

  if (origin !== null) return reply({ error: 'invalid_request' }, 400);
  if (grantType !== 'client_credentials') return reply({ error: 'unsupported_grant_type' }, 400);
  const clientId = grant.get('client_id');
  const clientSecret = grant.get('client_secret');
  if (clientId !== null || clientSecret !== null) {
    if (authorization !== null || !clientId || !clientSecret) return reply({ error: 'invalid_request' }, 400);
    authorization = createOAuthBasicAuthorization(clientId, clientSecret);
    grant.delete('client_id');
    grant.delete('client_secret');
  }
  if (!authorization || authorization.length > authorizationLimit || !/^Basic [A-Za-z0-9+/]+={0,2}$/i.test(authorization)) {
    return reply({ error: 'invalid_client' }, 401, { 'www-authenticate': basicChallenge });
  }
  headers.set('authorization', authorization);
  return relayTokenRequest(request, awaiIssuer + '/oauth/token', headers, readCapped, fetchImpl, grant);
}
