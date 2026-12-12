export const FOUNDRY_OAUTH_TOKEN_PATH = '/multipass/api/oauth2/token';
const issuerTokenUrl = 'https://auth.awai.network/oauth/token';
const formType = 'application/x-www-form-urlencoded';
const basicChallenge = 'Basic realm="OAuth"';
const tokenRequestLimit = 2048;
const tokenResponseLimit = 8192;
const timeoutMs = 10_000;
const grantFields = new Set(['grant_type', 'resource', 'scope']);
const issuerStatuses = new Set([200, 400, 401, 429, 503]);

type ReadCapped = (message: Request | Response, cap: number) => Promise<Uint8Array | null>;

function reply(body: object, status: number, headers?: HeadersInit): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('cache-control', 'no-store');
  responseHeaders.set('pragma', 'no-cache');
  return Response.json(body, { status, headers: responseHeaders });
}

function unavailable(): Response {
  return reply({ error: 'temporarily_unavailable' }, 503);
}

export async function forwardFoundryOAuthToken(
  request: Request, readCapped: ReadCapped, fetchImpl: typeof fetch,
): Promise<Response> {
  if (request.method !== 'POST') return reply({ error: 'invalid_request' }, 405, { allow: 'POST' });
  if (request.headers.has('origin') || new URL(request.url).search
    || request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== formType) {
    return reply({ error: 'invalid_request' }, 400);
  }
  const authorization = request.headers.get('authorization');
  if (!authorization || authorization.length > 1030 || !/^Basic [A-Za-z0-9+/]+={0,2}$/i.test(authorization)) {
    return reply({ error: 'invalid_client' }, 401, { 'www-authenticate': basicChallenge });
  }

  let grant: URLSearchParams;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    const bytes = await readCapped(request, tokenRequestLimit);
    if (!bytes) return reply({ error: 'invalid_request' }, 400);
    grant = new URLSearchParams(decoder.decode(bytes));
  } catch {
    return reply({ error: 'invalid_request' }, 400);
  }
  const fields = [...grant.keys()];
  if (!grant.has('grant_type') || fields.some(field => !grantFields.has(field)) || new Set(fields).size !== fields.length) {
    return reply({ error: 'invalid_request' }, 400);
  }
  if (grant.get('grant_type') !== 'client_credentials') {
    return reply({ error: 'unsupported_grant_type' }, 400);
  }

  try {
    const response = await fetchImpl(issuerTokenUrl, {
      method: 'POST',
      headers: { authorization, accept: 'application/json', 'content-type': formType },
      body: grant,
      redirect: 'manual',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(timeoutMs)]),
    });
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
    const body: unknown = JSON.parse(decoder.decode(bytes));
    if (!body || typeof body !== 'object' || Array.isArray(body)) return unavailable();
    const headers = response.status === 401 ? { 'www-authenticate': basicChallenge } : undefined;
    return reply(body, response.status, headers);
  } catch {
    return unavailable();
  }
}
