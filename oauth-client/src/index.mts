// yataverse-oauth-client: Aozora's ATProto OAuth client metadata on yataverse.com/oauth/*
// (scope codex:aozora-pds-yataverse, owner decision item 1177: publish the client metadata first).
//
//   GET /oauth/client-metadata.json   the client metadata document; client_id is this URL
//   GET /oauth/callback               the redirect target: shows the callback URL to hand back to Aozora
//
// A Worker route (yataverse.com/oauth/*) in front of the yataverse-bytes custom domain. Static
// content only: no bindings, secrets, storage or outbound requests. The callback page never sends
// the authorization code anywhere; it only shows it so the person can hand it back to Aozora, which
// redeems it with its PKCE verifier and DPoP key (neither is ever on this page). Removing the
// Worker gives /oauth/* back to yataverse-bytes.
export const CLIENT_ORIGIN = 'https://yataverse.com';
export const CLIENT_ID = `${CLIENT_ORIGIN}/oauth/client-metadata.json`;
export const REDIRECT_URI = `${CLIENT_ORIGIN}/oauth/callback`;
export const CLIENT_SCOPE = 'atproto transition:generic';

/** https://atproto.com/specs/oauth#client-id-metadata-document — a public client (no keys). */
export function clientMetadata() {
  return {
    client_id: CLIENT_ID,
    client_name: 'Aozora',
    client_uri: CLIENT_ORIGIN,
    application_type: 'web',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    redirect_uris: [REDIRECT_URI],
    scope: CLIENT_SCOPE,
    token_endpoint_auth_method: 'none',
    dpop_bound_access_tokens: true,
  };
}

const BASE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
};

function callbackPage(): string {
  // No external resources, no network calls; the inline script only copies the current URL.
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>Aozora sign-in</title>
<style>body{font:16px/1.5 system-ui,sans-serif;margin:2rem auto;max-width:40rem;padding:0 1rem}
textarea{width:100%;height:7rem;font:13px ui-monospace,monospace}button{font-size:1rem;padding:.5rem 1rem}</style></head>
<body><h1>Aozora サインイン</h1>
<p id="msg">この URL を Aozora の「設定 → コールバック URL」に貼り付けてください。認可コードは Aozora の端末にある PKCE と DPoP 鍵がなければ使えません。</p>
<textarea id="u" readonly></textarea>
<p><button id="c" type="button">コピー</button></p>
<script>
var u=document.getElementById('u');u.value=location.href;
var q=new URLSearchParams(location.search);
if(q.get('error')){document.getElementById('msg').textContent='サインインは完了しませんでした: '+q.get('error');}
document.getElementById('c').onclick=function(){u.select();navigator.clipboard&&navigator.clipboard.writeText(u.value);};
</script></body></html>
`;
}

// The inline script is pinned by hash so the CSP allows exactly it and nothing else.
async function sha256b64(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  return btoa(String.fromCharCode(...d));
}

async function csp(page: string): Promise<string> {
  const m = /<script>([\s\S]*?)<\/script>/.exec(page);
  const h = m ? `'sha256-${await sha256b64(m[1])}'` : "'none'";
  return `default-src 'none'; script-src ${h}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
}

export async function handle(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const isGet = request.method === 'GET' || request.method === 'HEAD';
  if (url.pathname === '/oauth/client-metadata.json') {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, HEAD', ...BASE_HEADERS } });
    }
    if (!isGet) return new Response('GET only\n', { status: 405, headers: { allow: 'GET, HEAD', ...BASE_HEADERS } });
    const body = JSON.stringify(clientMetadata(), null, 2) + '\n';
    return new Response(request.method === 'HEAD' ? null : body, { headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=300',
      'access-control-allow-origin': '*',
      ...BASE_HEADERS,
    } });
  }
  if (url.pathname === '/oauth/callback') {
    if (!isGet) return new Response('GET only\n', { status: 405, headers: { allow: 'GET, HEAD', ...BASE_HEADERS } });
    const page = callbackPage();
    return new Response(request.method === 'HEAD' ? null : page, { headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': await csp(page),
      ...BASE_HEADERS,
    } });
  }
  return new Response('not found\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...BASE_HEADERS } });
}

export default { fetch: (request: Request) => handle(request) };
