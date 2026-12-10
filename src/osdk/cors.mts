// Browser origins that may call the Yataverse OSDK v2 APIs (Yataverse item 538).
//
// Shared by the loopback server (src/osdk/server.mts) and the Worker route
// (worker/src/foundry-v2.mts). Pure: no Node or Workers APIs.

/**
 * Loopback pages on any port (Vite dev servers) and the Tauri v2 WebView
 * origins: tauri://localhost (macOS, Linux, iOS) and http://tauri.localhost
 * (Windows, Android). Exact matches only; never a wildcard, never "null",
 * never https:// on loopback or a hostname that merely starts with localhost.
 */
export function isAllowedOrigin(origin: string): boolean {
  return /^http:\/\/(?:127\.0\.0\.1|localhost)(?::[1-9][0-9]{0,4})?$/.test(origin)
    || origin === 'tauri://localhost'
    || origin === 'http://tauri.localhost';
}

/** Methods the Ontology v2 API uses; preflights advertise exactly these. */
export const CORS_ALLOW_METHODS = 'GET, POST';

/**
 * Request headers a browser may send. @osdk/client adds Fetch-User-Agent to
 * every request (and @osdk/react-components registers component user agents
 * into it), so a preflight without it would fail for every call.
 */
export const CORS_ALLOW_HEADERS = 'Authorization, Content-Type, Fetch-User-Agent';
