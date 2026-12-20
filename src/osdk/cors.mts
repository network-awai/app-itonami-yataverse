// Browser origins that may call the Yataverse OSDK v2 and Ontology SQL APIs (Yataverse item 538).
//
// Shared by the loopback server (src/osdk/server.mts) and the Worker routes
// (worker/src/foundry-v2.mts, worker/src/ontology.mts, worker/src/snapshot-v2.mts).
// Pure: no Node or Workers APIs.

/**
 * Exact allowlist of owned production HTTPS web origins for the 12 Awai/Itonami apps
 * (including apex + explicit www origins where applicable). Exact matches only.
 */
export const PRODUCTION_WEB_ORIGINS: readonly string[] = Object.freeze([
  'https://shinshi.club',
  'https://www.shinshi.club',
  'https://isekai.network',
  'https://x402.nexus',
  'https://awai.network',
  'https://itonami.cloud',
  'https://murakumo.cloud',
  'https://yataverse.com',
  'https://babiniku.net',
  'https://aozora.app',
  'https://ghosthacker.fans',
  'https://www.ghosthacker.fans',
  'https://itonami.app',
  'https://oppai.fans',
]);

const PRODUCTION_WEB_ORIGIN_SET: ReadonlySet<string> = new Set(PRODUCTION_WEB_ORIGINS);

/**
 * Production web origins (exact match), loopback pages on any port (Vite dev servers),
 * and Tauri v2 WebView origins: tauri://localhost (macOS, Linux, iOS) and
 * http://tauri.localhost (Windows, Android). Exact matches only; never a wildcard,
 * never "null", never https:// on loopback, never http:// on production origins,
 * and never a hostname that merely starts with localhost.
 */
export function isAllowedOrigin(origin: string): boolean {
  return PRODUCTION_WEB_ORIGIN_SET.has(origin)
    || /^http:\/\/(?:127\.0\.0\.1|localhost)(?::[1-9][0-9]{0,4})?$/.test(origin)
    || origin === 'tauri://localhost'
    || origin === 'http://tauri.localhost';
}

/**
 * Check whether `origin` matches either the shared allowlist (`isAllowedOrigin`)
 * or an explicit HTTPS `FOUNDRY_BROWSER_ORIGIN` configured on the Worker env.
 */
export function isAllowedBrowserOrigin(origin: string, configuredOrigin?: string): boolean {
  if (isAllowedOrigin(origin)) return true;
  if (!configuredOrigin) return false;
  const parsed = URL.parse(configuredOrigin);
  return parsed?.protocol === 'https:'
    && parsed.origin === configuredOrigin
    && origin === parsed.origin;
}

/** Methods the Ontology v2 API uses; preflights advertise exactly these. */
export const CORS_ALLOW_METHODS = 'GET, POST';

/**
 * Browser SDK requests (including fullMetadata before a subscription) can send
 * both Fetch-User-Agent and X-OSDK-Request-Context. Keep the list explicit.
 */
export const CORS_ALLOW_HEADERS = 'Authorization, Content-Type, Fetch-User-Agent, X-OSDK-Request-Context';

/** Headers permitted on read-only Ontology SQL and Foundry read preflights. */
export const ONTOLOGY_SQL_CORS_ALLOW_HEADERS =
  'Accept, Authorization, Content-Type, Fetch-User-Agent, X-OSDK-Request-Context';

const READ_ONLY_CORS_ALLOW_HEADER_SET: ReadonlySet<string> = new Set([
  'accept',
  'authorization',
  'content-type',
  'fetch-user-agent',
  'x-osdk-request-context',
]);

/**
 * Answer a CORS preflight (OPTIONS) for a read-only Ontology / Snapshot v2 endpoint.
 * Fails closed with 403 and zero Access-Control-Allow-Origin on missing, unlisted,
 * wildcard, or "null" origins, unsupported methods, or unlisted request headers.
 */
export function handleReadOnlyCorsPreflight(
  request: Request,
  allowedMethods: string,
  configuredOrigin?: string,
): Response {
  const origin = request.headers.get('origin');
  const baseHeaders: Record<string, string> = {
    vary: 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  };
  if (origin === null || !isAllowedBrowserOrigin(origin, configuredOrigin)) {
    return Response.json(
      { ok: false, error: 'origin-not-allowed' },
      { status: 403, headers: baseHeaders },
    );
  }
  const requestedMethod = (request.headers.get('access-control-request-method') ?? '').trim().toUpperCase();
  const allowedMethodList = allowedMethods
    .split(',')
    .map((m) => m.trim().toUpperCase())
    .filter(Boolean);
  const requestedHeaders = (request.headers.get('access-control-request-headers') ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (!requestedMethod || !allowedMethodList.includes(requestedMethod)
      || requestedHeaders.some((h) => !READ_ONLY_CORS_ALLOW_HEADER_SET.has(h))) {
    return Response.json(
      { ok: false, error: 'preflight-not-allowed' },
      { status: 403, headers: baseHeaders },
    );
  }
  const headers: Record<string, string> = {
    ...baseHeaders,
    'access-control-allow-origin': origin,
    'access-control-allow-methods': allowedMethods,
    'access-control-allow-headers': ONTOLOGY_SQL_CORS_ALLOW_HEADERS,
    'access-control-max-age': '600',
  };
  if (request.headers.get('access-control-request-private-network') === 'true') {
    headers['access-control-allow-private-network'] = 'true';
  }
  return new Response(null, { status: 204, headers });
}

/**
 * Attach exact-origin ACAO and `Vary: Origin` to an already-authorized read-only
 * response without mutating the original Response or ever enabling credentials.
 */
export function applyReadOnlyCorsHeaders(response: Response, origin: string | null): Response {
  if (origin === null) return response;
  const headers = new Headers(response.headers);
  headers.set('access-control-allow-origin', origin);
  const existingVary = headers.get('vary');
  if (!existingVary) {
    headers.set('vary', 'Origin');
  } else if (existingVary.trim() !== '*') {
    const parts = existingVary.split(',').map((v) => v.trim().toLowerCase());
    if (!parts.includes('origin')) headers.append('vary', 'Origin');
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
