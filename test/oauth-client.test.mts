// yataverse-oauth-client (oauth-client/): Aozora's OAuth client metadata on yataverse.com/oauth/*.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CLIENT_ID, REDIRECT_URI, handle } from '../oauth-client/src/index.mts';
import { configChecks, metadataChecks } from '../scripts/oauth-client-deploy.mts';
import { stripJsonc } from '../scripts/pds-deploy.mts';

const req = (path, init = {}) => new Request(`https://yataverse.com${path}`, init);

test('client metadata follows the ATProto OAuth spec for a public DPoP client', async () => {
  const r = await handle(req('/oauth/client-metadata.json'));
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^application\/json/);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  const m = await r.json();
  assert.equal(m.client_id, CLIENT_ID);
  assert.deepEqual(m.redirect_uris, [REDIRECT_URI]);
  assert.equal(m.scope, 'atproto transition:generic');
  assert.equal(m.dpop_bound_access_tokens, true);
  assert.equal(m.token_endpoint_auth_method, 'none');
  for (const c of metadataChecks(m, CLIENT_ID)) assert.ok(c.ok, c.name);
});

test('metadata checks catch a client_id that is not the document URL', () => {
  const bad = metadataChecks({ client_id: 'https://example.com/x.json', redirect_uris: ['https://example.com/cb'], scope: 'atproto', dpop_bound_access_tokens: false, token_endpoint_auth_method: 'none' }, CLIENT_ID);
  for (const n of ['client-id-is-url', 'redirect-uris-https-same-origin', 'scope-atproto-transition-generic', 'dpop-bound']) {
    assert.equal(bad.find((c) => c.name === n).ok, false, n);
  }
});

test('callback page is no-store, CSP-pinned and sends nothing', async () => {
  const r = await handle(req('/oauth/callback?code=c&state=s&iss=https%3A%2F%2Fpds.yataverse.com'));
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
  const csp = r.headers.get('content-security-policy');
  assert.match(csp, /default-src 'none'; script-src 'sha256-[A-Za-z0-9+/=]+'/);
  const body = await r.text();
  assert.doesNotMatch(body, /fetch\(|XMLHttpRequest|sendBeacon|<img|<link|src=/);
});

test('other paths and methods are refused', async () => {
  assert.equal((await handle(req('/oauth/token', { method: 'POST' }))).status, 404);
  assert.equal((await handle(req('/oauth/client-metadata.json', { method: 'POST' }))).status, 405);
  assert.equal((await handle(req('/oauth/callback', { method: 'POST' }))).status, 405);
});

test('wrangler config: one route on yataverse.com/oauth/*, nothing else', () => {
  const cfg = JSON.parse(stripJsonc(readFileSync(new URL('../oauth-client/wrangler.jsonc', import.meta.url), 'utf8')));
  for (const c of configChecks(cfg)) assert.ok(c.ok, c.name);
  assert.equal(configChecks({ ...cfg, routes: [...cfg.routes, { pattern: 'yataverse.com', custom_domain: true }] })[0].ok, false);
});
