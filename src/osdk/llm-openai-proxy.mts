// Foundry LLM OpenAI Proxy v2 (/api/v2/llm/proxy/openai/v1/chat/completions
// and /api/v2/llm/proxy/openai/v1/embeddings) shared by Node and workerd.
// Green-Cross ADR-2608130100: zero external network egress when paired with
// an in-process Service binding or deterministic offline backend.
import { StoreError } from './store.mts';

export const CHAT_COMPLETIONS_PATH = '/api/v2/llm/proxy/openai/v1/chat/completions';
export const EMBEDDINGS_PATH = '/api/v2/llm/proxy/openai/v1/embeddings';
export const LMS_EXECUTE_SCOPE = 'api:use-language-models-execute';
export const LMS_PERMISSION_DENIED = 'ChatCompletionPermissionDenied';
export const LMS_REQUEST_HEADERS = ['attribution', 'traceparent', 'tracestate', 'x-palantir-session-id'] as const;

export const UPSTREAM_CHAT_URL = 'https://api.murakumo.cloud/v1/chat/completions';
export const UPSTREAM_EMBEDDINGS_URL = 'https://lms-embeddings.internal/v1/embeddings';

export function isLmsPath(path: string): boolean {
  return path === CHAT_COMPLETIONS_PATH || path === EMBEDDINGS_PATH;
}

export function llmProxyAllowedMethods(): readonly ['POST'] {
  return ['POST'];
}

export function llmProxyPermissionErrorName(path: string): 'ChatCompletionPermissionDenied' | 'PermissionDenied' {
  return path === CHAT_COMPLETIONS_PATH ? LMS_PERMISSION_DENIED : 'PermissionDenied';
}

const maxRequestBytes = 16 * 1024 * 1024;
const clientErrorStatuses = new Set([400, 404, 409, 413, 415, 422, 429]);

export type LlmProxyService = {
  fetch: (input: string, init: RequestInit) => Promise<Response>;
};

export type LlmProxyPrincipal = {
  issuer: string;
  subject: string;
  clientId?: string;
};

export interface LlmProxyRouteGrant {
  issuer: string;
  subject: string;
  clientId: string;
  attribution?: readonly string[];
}

export interface LlmProxyRouteEntry {
  model: string;
  upstreamModel: string;
  grants: readonly LlmProxyRouteGrant[];
}

export interface LlmProxyEndpointConfig {
  upstream?: LlmProxyService;
  routes?: string | readonly LlmProxyRouteEntry[];
  upstreamBearer?: string;
}

export interface LlmProxyConfig {
  principal: LlmProxyPrincipal;
  chat?: LlmProxyEndpointConfig;
  embeddings?: LlmProxyEndpointConfig;
}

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
  let items: unknown;
  if (typeof value === 'string') {
    items = JSON.parse(value);
  } else if (Array.isArray(value)) {
    items = value;
  } else {
    throw new Error('Missing language model routes');
  }
  if (!Array.isArray(items)) throw new Error('Expected language model routes');
  const models = new Map<string, {
    upstreamModel: string;
    grants: { issuer: string; subject: string; clientId: string; attribution: Set<string> }[];
  }>();
  for (const input of items) {
    const row = object(input);
    const model = nonempty(row.model);
    if (models.has(model) || !Array.isArray(row.grants)) throw new Error('Invalid language model route');
    const grants = row.grants.map(entry => {
      const grant = object(entry);
      const attribution = grant.attribution ?? [];
      if (!Array.isArray(attribution)) throw new Error('Invalid language model attribution');
      return {
        issuer: nonempty(grant.issuer),
        subject: nonempty(grant.subject),
        clientId: nonempty(grant.clientId),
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

function upstreamService(binding: unknown): binding is LlmProxyService {
  return binding != null && typeof (binding as Partial<LlmProxyService>).fetch === 'function';
}

function authorizedHeaders(
  request: Request,
  allowedAttribution: Set<string>,
  bearer: unknown,
  stream: boolean,
  denied: string,
) {
  const headers = new Headers({
    'content-type': 'application/json',
    accept: stream ? 'text/event-stream' : 'application/json',
  });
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
  request: Request,
  url: URL,
  readCapped: ReadCapped,
  principal: LlmProxyPrincipal,
  binding: unknown,
  configuration: unknown,
  upstreamBearer?: unknown,
): Promise<Response> {
  return serveLanguageModel(request, url, readCapped, principal, binding, configuration, upstreamBearer, false);
}

export async function serveEmbeddings(
  request: Request,
  url: URL,
  readCapped: ReadCapped,
  principal: LlmProxyPrincipal,
  binding: unknown,
  configuration: unknown,
  upstreamBearer?: unknown,
): Promise<Response> {
  return serveLanguageModel(request, url, readCapped, principal, binding, configuration, upstreamBearer, true);
}

async function serveLanguageModel(
  request: Request,
  url: URL,
  readCapped: ReadCapped,
  principal: LlmProxyPrincipal,
  binding: unknown,
  configuration: unknown,
  upstreamBearer: unknown,
  embedding: boolean,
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
  const validInput = embedding
    ? (typeof body.input === 'string' || Array.isArray(body.input)) && body.stream === undefined
    : Array.isArray(body.messages) && (body.stream === undefined || typeof body.stream === 'boolean');
  if (typeof body.model !== 'string' || !body.model || !validInput) {
    throw badRequest('Invalid' + operation + 'Request');
  }
  const route = models.get(body.model);
  const grant = route?.grants.find(item =>
    item.issuer === principal.issuer
    && item.subject === principal.subject
    && item.clientId === principal.clientId);
  if (!route || !grant) throw new StoreError(404, 'NOT_FOUND', 'LanguageModelNotFound');
  const stream = body.stream === true;
  const headers = authorizedHeaders(request, grant.attribution, upstreamBearer, stream, denied);
  let result: Response;
  try {
    result = await binding.fetch(embedding ? UPSTREAM_EMBEDDINGS_URL : UPSTREAM_CHAT_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...body, model: route.upstreamModel }),
      redirect: 'manual',
      signal: request.signal,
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

// ============================================================================
// Deterministic strictly-offline OpenAI Proxy backend (zero external egress)
// ============================================================================

async function sha256Bytes(input: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return new Uint8Array(digest);
}

function estimateTokenCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 1;
  return Math.max(1, trimmed.split(/\s+/).length);
}

function normalizeEmbeddingInput(input: unknown): string[] | undefined {
  if (typeof input === 'string') return [input];
  if (!Array.isArray(input) || input.length === 0) return undefined;
  if (input.every(item => typeof item === 'string')) return input as string[];
  if (input.every(item => typeof item === 'number' && Number.isInteger(item))) {
    return [(input as number[]).join(',')];
  }
  if (input.every(item => Array.isArray(item) && item.every(n => typeof n === 'number' && Number.isInteger(n)))) {
    return (input as number[][]).map(arr => arr.join(','));
  }
  return undefined;
}

async function synthesizeNormalizedVector(model: string, text: string, dimensions: number): Promise<number[]> {
  const raw: number[] = [];
  let blockIndex = 0;
  while (raw.length < dimensions) {
    const hash = await sha256Bytes(`openai-proxy-embedding-v1\0${model}\0${text}\0${blockIndex++}`);
    for (let offset = 0; offset + 4 <= hash.byteLength && raw.length < dimensions; offset += 4) {
      const value = ((hash[offset] << 24) | (hash[offset + 1] << 16) | (hash[offset + 2] << 8) | hash[offset + 3]) >>> 0;
      raw.push((value / 0xffffffff) * 2 - 1);
    }
  }
  const norm = Math.sqrt(raw.reduce((sum, x) => sum + x * x, 0)) || 1;
  return raw.map(x => Math.round((x / norm) * 1e6) / 1e6);
}

function encodeFloat32Base64(vector: readonly number[]): string {
  const floats = new Float32Array(vector.length);
  for (let i = 0; i < vector.length; i++) floats[i] = vector[i];
  const bytes = new Uint8Array(floats.buffer, floats.byteOffset, floats.byteLength);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export interface DeterministicOpenAiProxyOptions {
  defaultEmbeddingDimensions?: number;
  maxEmbeddingDimensions?: number;
  created?: number;
}

/**
 * Strictly offline, deterministic in-process OpenAI-compatible Service backend
 * for local Node and workerd execution (Green-Cross ADR-2608130100: zero
 * external network egress).
 */
export function createDeterministicOpenAiProxyBackend(
  options: DeterministicOpenAiProxyOptions = {},
): {
  chat: LlmProxyService;
  embeddings: LlmProxyService;
  requests: Array<{ endpoint: 'chat' | 'embeddings'; url: string; headers: Headers; body: Record<string, unknown> }>;
} {
  const defaultDims = options.defaultEmbeddingDimensions ?? 16;
  const maxDims = options.maxEmbeddingDimensions ?? 1536;
  const created = options.created ?? 1_767_225_600;
  const requests: Array<{ endpoint: 'chat' | 'embeddings'; url: string; headers: Headers; body: Record<string, unknown> }> = [];

  const chat: LlmProxyService = {
    async fetch(input: string, init: RequestInit): Promise<Response> {
      const headers = new Headers(init.headers);
      const body = JSON.parse(typeof init.body === 'string' ? init.body : '') as Record<string, unknown>;
      requests.push({ endpoint: 'chat', url: input, headers, body });

      const model = typeof body.model === 'string' ? body.model : 'offline-chat';
      const messages = Array.isArray(body.messages) ? body.messages as Array<Record<string, unknown>> : [];
      const firstContent = typeof messages[0]?.content === 'string' ? messages[0].content : '';

      if (firstContent === 'fixture-throttle') {
        return Response.json(
          { error: { message: 'Offline fixture throttled', type: 'rate_limit_error' } },
          { status: 429, headers: { 'retry-after': '17', 'set-cookie': 'private=value', 'x-upstream-internal': 'private' } },
        );
      }
      if (firstContent === 'fixture-redirect') {
        return new Response(null, { status: 307, headers: { location: 'https://unexpected-provider.invalid' } });
      }
      if (firstContent === 'fixture-wrong-type') {
        return new Response('unexpected', { headers: { 'content-type': 'text/html' } });
      }

      const transcript = messages
        .map(m => `${typeof m.role === 'string' ? m.role : 'user'}:${typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '')}`)
        .join('\n');
      const idBytes = await sha256Bytes(`chat\0${model}\0${transcript}`);
      const id = 'chatcmpl-' + Array.from(idBytes.subarray(0, 8), b => b.toString(16).padStart(2, '0')).join('');
      const lastContent = typeof messages[messages.length - 1]?.content === 'string'
        ? String(messages[messages.length - 1].content)
        : '';
      const replyText = `Offline proxy reply (${model}): ${lastContent}`;
      const promptTokens = estimateTokenCount(transcript);
      const completionTokens = estimateTokenCount(replyText);
      const usage = {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: promptTokens + completionTokens,
      };
      const common = { id, created, model };

      if (body.stream === true) {
        const midpoint = Math.max(1, Math.floor(replyText.length / 2));
        const partA = replyText.slice(0, midpoint);
        const partB = replyText.slice(midpoint);
        const chunk = (payload: object) =>
          'data: ' + JSON.stringify({ ...common, object: 'chat.completion.chunk', ...payload }) + '\n\n';
        const includeUsage = Boolean(
          body.stream_options && typeof body.stream_options === 'object' && !Array.isArray(body.stream_options)
          && (body.stream_options as Record<string, unknown>).include_usage === true,
        );
        const sse = chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: partA }, finish_reason: null }] })
          + chunk({ choices: [{ index: 0, delta: { content: partB }, finish_reason: null }] })
          + chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })
          + (includeUsage ? chunk({ choices: [], usage }) : '')
          + 'data: [DONE]\n\n';
        return new Response(sse, {
          status: 200,
          headers: { 'content-type': 'text/event-stream; charset=utf-8' },
        });
      }

      return Response.json({
        ...common,
        object: 'chat.completion',
        choices: [{
          index: 0,
          message: { role: 'assistant', content: replyText },
          finish_reason: 'stop',
        }],
        usage,
      });
    },
  };

  const embeddings: LlmProxyService = {
    async fetch(input: string, init: RequestInit): Promise<Response> {
      const headers = new Headers(init.headers);
      const body = JSON.parse(typeof init.body === 'string' ? init.body : '') as Record<string, unknown>;
      requests.push({ endpoint: 'embeddings', url: input, headers, body });

      const model = typeof body.model === 'string' ? body.model : 'offline-embedding';
      const normalized = normalizeEmbeddingInput(body.input);
      if (!normalized) {
        return Response.json(
          { error: { message: 'Invalid embedding input', type: 'invalid_request_error' } },
          { status: 400 },
        );
      }

      const first = normalized[0];
      if (first === 'fixture-throttle') {
        return Response.json(
          { error: { message: 'Offline embedding fixture throttled', type: 'rate_limit_error' } },
          { status: 429, headers: { 'retry-after': '17', 'set-cookie': 'private=value', 'x-upstream-internal': 'private' } },
        );
      }
      if (first === 'fixture-redirect') {
        return new Response(null, { status: 307, headers: { location: 'https://unexpected-provider.invalid' } });
      }
      if (first === 'fixture-wrong-type') {
        return new Response('unexpected', { headers: { 'content-type': 'text/html' } });
      }

      let dims = defaultDims;
      if (body.dimensions !== undefined) {
        if (typeof body.dimensions !== 'number' || !Number.isInteger(body.dimensions)
            || body.dimensions < 1 || body.dimensions > maxDims) {
          return Response.json(
            { error: { message: 'Invalid dimensions', type: 'invalid_request_error' } },
            { status: 400 },
          );
        }
        dims = body.dimensions;
      }

      const encodingFormat = body.encoding_format === undefined ? 'float' : body.encoding_format;
      if (encodingFormat !== 'float' && encodingFormat !== 'base64') {
        return Response.json(
          { error: { message: 'Invalid encoding_format', type: 'invalid_request_error' } },
          { status: 400 },
        );
      }

      const data = await Promise.all(normalized.map(async (text, index) => {
        const vector = await synthesizeNormalizedVector(model, text, dims);
        return {
          object: 'embedding' as const,
          index,
          embedding: encodingFormat === 'base64' ? encodeFloat32Base64(vector) : vector,
        };
      }));
      const promptTokens = normalized.reduce((sum, text) => sum + estimateTokenCount(text), 0);
      return Response.json({
        object: 'list',
        data,
        model,
        usage: {
          prompt_tokens: promptTokens,
          total_tokens: promptTokens,
        },
      });
    },
  };

  return { chat, embeddings, requests };
}
