// The official browser SDK through both Workers (JUN-1785): @osdk/oauth createPublicOauthClient signs in against the
// Yataverse Worker, which hands the browser to the Awai issuer, and the issued token reads the Ontology.
//
//   node --conditions=browser scripts/osdk/check-browser-oauth.mts --authn DIR
//
// DIR is the `authn` folder of a network-awai/kotobase-control-plane checkout. Both Workers run in this process with
// the real AuthnStore on a map; nothing leaves the machine. The passkey session is synthetic: this says nothing about
// a real sign-in, a real browser engine or the deployed Workers.
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createPlatformClient } from '@osdk/client';
import { OntologiesV2 } from '@osdk/foundry.ontologies';
import { createPublicOauthClient } from '@osdk/oauth';
import { exportJWK, generateKeyPair } from 'jose';
import { handle } from '../../worker/src/index.mts';

const at = process.argv.indexOf('--authn');
if (at < 0 || !process.argv[at + 1]) throw new Error('usage: node --conditions=browser scripts/osdk/check-browser-oauth.mts --authn DIR');
const authn = (file: string) => import(pathToFileURL(path.resolve(process.argv[at + 1], file)).href);
const [{ AuthnStore }, { handleYataverseOAuth }] = await Promise.all([authn('entry.mts'), authn('oauth-worker.mts')]);

const yataverse = 'https://yataverse.com';
const consentOrigin = 'https://auth.kotoba.cloud';
const app = 'https://example.org';
const redirectUri = app + '/callback';
const clientId = 'browser-app';
const scope = 'api:ontologies-read';
const rid = 'ri.ontology.main.ontology.4e27b225-e842-4ae0-bf16-7661adca2713';
const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true });

// ---- the two Workers
const values = new Map<string, unknown>();
const store = new AuthnStore({ storage: {
  get: async (key: string) => values.get(key),
  put: async (key: string, value: unknown) => { values.set(key, value); },
  delete: async (key: string) => { values.delete(key); },
} }, {});
const issuerEnv = {
  AUTHN_STORE: { idFromName: (name: string) => name, get: () => store },
  YATAVERSE_OAUTH_CLIENT_ID: 'machine-reader',
  YATAVERSE_OAUTH_CLIENT_SECRET_SHA256: '0'.repeat(64),
  YATAVERSE_OAUTH_SIGNING_JWK: JSON.stringify({ ...await exportJWK(privateKey), kid: 'test' }),
  YATAVERSE_OAUTH_BROWSER_CLIENT_ID: clientId,
  YATAVERSE_OAUTH_BROWSER_REDIRECT_URI: redirectUri,
};
const readerEnv = {
  FOUNDRY_ONTOLOGY_RID: rid,
  FOUNDRY_BROWSER_ORIGIN: app,
  FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'test' }] }),
};
const session = async (request: Request) => Response.json({
  valid: request.headers.get('cookie') === 'session=human', principalId: 'consenting-human',
  principal: { kind: 'human', assurance: 'high', authnMethods: ['passkey'] },
});
const issuer = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const response = await handleYataverseOAuth(new Request(input, init), issuerEnv, session);
  assert.ok(response, 'the issuer has no route for ' + String(input));
  return response;
};
const reader = (input: RequestInfo | URL, init?: RequestInit) => handle(new Request(input, init), readerEnv, { fetchImpl: issuer });
// A browser sets Origin itself; page code cannot.
const fetchFrom = (origin: string) => (input: RequestInfo | URL, init?: RequestInit) => {
  const headers = new Headers(init?.headers);
  headers.set('origin', origin);
  return reader(input, { ...init, headers });
};

// ---- the browser: two page loads that share session and local storage
function storage(): Storage {
  const items = new Map<string, string>();
  return { getItem: k => items.get(k) ?? null, setItem: (k, v) => { items.set(k, String(v)); }, removeItem: k => { items.delete(k); },
    clear: () => items.clear(), key: i => [...items.keys()][i] ?? null, get length() { return items.size; } };
}
const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
define('localStorage', storage());
define('sessionStorage', storage());
let assigned: URL | undefined;
function open(href: string) {
  const location = Object.assign(new URL(href), { assign: (to: string) => { assigned = new URL(to, href); } });
  define('window', { location, history: { replaceState: () => {} } });
}
const signIn = () => createPublicOauthClient(clientId, yataverse, redirectUri, true, undefined, app + '/', [scope], fetchFrom(app));

/** Steps through the redirects and the consent page with the synthetic session; returns the callback URL. */
async function consent(authorize: URL): Promise<URL> {
  const handover = await reader(authorize);
  assert.equal(handover.status, 302);
  const entry = await issuer(handover.headers.get('location')!);
  assert.equal(entry.status, 302);
  const page = new URL(entry.headers.get('location')!);
  assert.equal(page.origin, consentOrigin);
  const shown = await issuer(page, { headers: { cookie: 'session=human' } });
  assert.equal(shown.status, 200);
  const ticket = /name="ticket" value="([^"]+)"/.exec(await shown.text())![1];
  const allowed = await issuer(consentOrigin + page.pathname, {
    method: 'POST', headers: { cookie: 'session=human', origin: consentOrigin, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ticket, decision: 'allow' }),
  });
  assert.equal(allowed.status, 303);
  return new URL(allowed.headers.get('location')!);
}
async function begin() {
  localStorage.clear(); sessionStorage.clear(); assigned = undefined;
  open(app + '/');
  await assert.rejects(signIn()(), /Unable to redirect/);
  assert.equal(assigned!.origin + assigned!.pathname, yataverse + '/multipass/api/oauth2/authorize');
  assert.equal(assigned!.searchParams.get('code_challenge_method'), 'S256');
  return consent(assigned!);
}
const passed: string[] = [];
const check = async (name: string, run: () => Promise<void>) => { await run(); passed.push(name); console.log('ok   ' + name); };

let callback!: URL;
let bearer!: string;
let verifier!: string;
await check('the SDK starts PKCE S256 at Yataverse and the issuer returns a code after consent', async () => {
  callback = await begin();
  verifier = JSON.parse(sessionStorage.getItem('@osdk/oauth : refresh : ' + clientId)!).codeVerifier;
  assert.equal(callback.origin + callback.pathname, redirectUri);
  assert.equal(callback.searchParams.get('iss'), yataverse + '/multipass');
});
await check('the SDK checks state and issuer, redeems the code and gets a token of the same issuer', async () => {
  open(callback.href);
  bearer = await signIn()();
  const claims = JSON.parse(Buffer.from(bearer.split('.')[1], 'base64url').toString());
  assert.deepEqual([claims.iss, claims.aud, claims.client_id, claims.scope], [yataverse + '/multipass', yataverse, clientId, scope]);
  assert.match(claims.sub, /^[A-Za-z0-9_-]{43}$/); // a digest of the principal, never its id
});
await check('the official Platform SDK reads the Ontology with that token; no token and an unlisted origin are refused', async () => {
  const client = createPlatformClient(yataverse, async () => bearer, undefined, fetchFrom(app));
  assert.equal((await OntologiesV2.get(client, rid)).rid, rid);
  assert.equal((await reader(yataverse + '/api/v2/ontologies/' + rid)).status, 401);
  const unlisted = await fetchFrom('https://foreign.example')(yataverse + '/api/v2/ontologies/' + rid, { headers: { authorization: 'Bearer ' + bearer } });
  assert.equal(unlisted.status, 403);
});
const redeem = (code: string, codeVerifier: string, origin = app) => fetchFrom(origin)(yataverse + '/multipass/api/oauth2/token', {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, redirect_uri: redirectUri, code, code_verifier: codeVerifier }),
});
await check('the same code is refused the second time', async () => {
  assert.equal((await redeem(callback.searchParams.get('code')!, verifier)).status, 400);
});
await check('a foreign origin and the verifier of another sign-in are refused, then the right one still works', async () => {
  const next = await begin();
  const own = JSON.parse(sessionStorage.getItem('@osdk/oauth : refresh : ' + clientId)!).codeVerifier;
  const code = next.searchParams.get('code')!;
  const foreign = await redeem(code, own, 'https://foreign.example');
  assert.equal(foreign.status, 400);
  assert.equal(foreign.headers.get('access-control-allow-origin'), null);
  assert.equal((await redeem(code, verifier)).status, 400);
  assert.equal((await redeem(code, own)).status, 200);
});
await check('the SDK refuses a callback whose state it did not start', async () => {
  const next = await begin();
  next.searchParams.set('state', 'another-state');
  open(next.href);
  await assert.rejects(signIn()());
});
console.log(JSON.stringify({ check: 'browser-oauth-two-workers', passed: passed.length, sdk: '@osdk/oauth 1.16.0', session: 'synthetic', network: 'none' }));
process.exit(0); // the SDK keeps a refresh timer
