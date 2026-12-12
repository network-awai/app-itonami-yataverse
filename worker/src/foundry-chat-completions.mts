import { StoreError } from '../../src/osdk/store.mts';

export const CHAT_COMPLETIONS_PATH = '/api/v2/llm/proxy/openai/v1/chat/completions';
export const EMBEDDINGS_PATH = '/api/v2/llm/proxy/openai/v1/embeddings';
export const LMS_EXECUTE_SCOPE = 'api:use-language-models-execute';
export const LMS_PERMISSION_DENIED = 'ChatCompletionPermissionDenied';
export const LMS_REQUEST_HEADERS = ['attribution', 'traceparent', 'tracestate', 'x-palantir-session-id'];

const upstreamChat = 'https://api.murakumo.cloud/v1/chat/completions';
const upstreamEmbeddings = 'https://lms-embeddings.internal/v1/embeddings';

export function isLmsPath(path: string): boolean {
  return path === CHAT_COMPLETIONS_PATH || path === EMBEDDINGS_PATH;
}
const maxRequestBytes = 16 * 1024 * 1024;
const clientErrorStatuses = new Set([400, 404, 409, 413, 415, 422, 429]);

type Service = { fetch: (input: string, init: RequestInit) => Promise<Response> };
type Principal = { issuer: string; subject: string; clientId?: string };
type ReadCapped = (request: Request, cap: number) => Promise<Uint8Array | null>;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected JSON object');
  return value as Record<string, unknown>;
}

function nonempty(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Expected nonempty value');
  return value;
}

function routes(value: unknown) {
  if (typeof value !== 'string') throw new Error('Missing language model routes');
  const items: unknown = JSON.parse(value);
  if (!Array.isArray(items)) throw new Error('Expected language model routes');
  const models = new Map<string, {
    upstreamModel: string;
    grants: { issuer: string; subject: string; clientId: string; attribution: Set<string> }[];
  }>();
  for (const input of items) {
    const row = object(input);
    const model = nonempty(row.model);
    if (models.has(model) || !Array.isArray(row.grants)) throw new Error('Invalid language model route');
    const grants = row.grants.map(input => {
      const grant = object(input);
      const attribution = grant.attribution ?? [];
      if (!Array.isArray(attribution)) throw new Error('Invalid language model attribution');
      return {
        issuer: nonempty(grant.issuer), subject: nonempty(grant.subject), clientId: nonempty(grant.clientId),
        attribution: new Set(attribution.map(nonempty)),
      };
    });
    models.set(model, { upstreamModel: nonempty(row.upstreamModel), grants });
  }
  return models;
}

function contentType(message: Request | Response) {
  return message.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
}

function badRequest(name: string, status = 400): StoreError {
  return new StoreError(status, 'INVALID_ARGUMENT', name);
}

function unavailable(status: 502 | 503): StoreError {
  return new StoreError(status, 'UNAVAILABLE', 'LanguageModelServiceUnavailable');
}

function upstreamService(binding: unknown): binding is Service {
  return binding != null && typeof (binding as Partial<Service>).fetch === 'function';
}

function authorizedHeaders(request: Request, allowedAttribution: Set<string>, bearer: unknown, stream: boolean, denied: string) {
  const headers = new Headers({ 'content-type': 'application/json', accept: stream ? 'text/event-stream' : 'application/json' });
  const rawAttribution = request.headers.get('attribution');
  if (rawAttribution !== null) {
    const requested = rawAttribution.split(',').map(item => item.trim());
    if (requested.some(item => !item || !allowedAttribution.has(item))) {
      throw new StoreError(403, 'PERMISSION_DENIED', denied);
    }
    headers.set('attribution', [...new Set(requested)].join(','));
  }
  for (const name of ['traceparent', 'tracestate', 'x-palantir-session-id']) {
    const value = request.headers.get(name);
    if (value === null) continue;
    if (name === 'x-palantir-session-id' && value.length >= 256) {
      throw badRequest('InvalidLanguageModelSessionId');
    }
    headers.set(name, value);
  }
  if (bearer !== undefined) {
    if (typeof bearer !== 'string' || !/^[A-Za-z0-9._~+\/=-]+$/.test(bearer)) throw unavailable(503);
    headers.set('authorization', 'Bearer ' + bearer);
  }
  return headers;
}

export async function serveChatCompletion(
  request: Request, url: URL, readCapped: ReadCapped, principal: Principal,
  binding: unknown, configuration: unknown, upstreamBearer?: unknown,
): Promise<Response> {
  return serveLanguageModel(request, url, readCapped, principal, binding, configuration, upstreamBearer, false);
}

export async function serveEmbeddings(
  request: Request, url: URL, readCapped: ReadCapped, principal: Principal,
  binding: unknown, configuration: unknown, upstreamBearer?: unknown,
): Promise<Response> {
  return serveLanguageModel(request, url, readCapped, principal, binding, configuration, upstreamBearer, true);
}

async function serveLanguageModel(
  request: Request, url: URL, readCapped: ReadCapped, principal: Principal,
  binding: unknown, configuration: unknown, upstreamBearer: unknown, embedding: boolean,
): Promise<Response> {
  const operation = embedding ? 'Embedding' : 'ChatCompletion';
  const denied = embedding ? 'PermissionDenied' : LMS_PERMISSION_DENIED;
  if (url.search) throw badRequest('Invalid' + operation + 'Request');
  if (contentType(request) !== 'application/json') throw badRequest('Invalid' + operation + 'ContentType', 415);
  if (!upstreamService(binding)) throw unavailable(503);
  let models: ReturnType<typeof routes>;
  try {
    models = routes(configuration);
  } catch {
    throw unavailable(503);
  }
  const payload = await readCapped(request, maxRequestBytes);
  if (!payload) throw badRequest(operation + 'RequestTooLarge', 413);
  let body: Record<string, unknown>;
  try {
    body = object(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload)));
  } catch {
    throw badRequest('Invalid' + operation + 'Request');
  }
  const validInput = embedding ? (typeof body.input === 'string' || Array.isArray(body.input)) && body.stream === undefined
    : Array.isArray(body.messages) && (body.stream === undefined || typeof body.stream === 'boolean');
  if (typeof body.model !== 'string' || !body.model || !validInput) {
    throw badRequest('Invalid' + operation + 'Request');
  }
  const route = models.get(body.model);
  const grant = route?.grants.find(item => item.issuer === principal.issuer && item.subject === principal.subject
    && item.clientId === principal.clientId);
  if (!route || !grant) throw new StoreError(404, 'NOT_FOUND', 'LanguageModelNotFound');
  const stream = body.stream === true;
  const headers = authorizedHeaders(request, grant.attribution, upstreamBearer, stream, denied);
  let result: Response;
  try {
    result = await binding.fetch(embedding ? upstreamEmbeddings : upstreamChat, {
      method: 'POST', headers, body: JSON.stringify({ ...body, model: route.upstreamModel }),
      redirect: 'manual', signal: request.signal,
    });
  } catch {
    throw unavailable(502);
  }

  const expected = result.ok && stream ? 'text/event-stream' : 'application/json';
  if (contentType(result) !== expected || !result.body
      || (!result.ok && !clientErrorStatuses.has(result.status))) {
    await result.body?.cancel();
    throw unavailable(502);
  }
  const responseHeaders = new Headers({ 'content-type': expected, 'cache-control': 'no-store' });
  const retryAfter = result.headers.get('retry-after');
  if (result.status === 429 && retryAfter !== null) responseHeaders.set('retry-after', retryAfter);
  return new Response(result.body, { status: result.status, headers: responseHeaders });
}
