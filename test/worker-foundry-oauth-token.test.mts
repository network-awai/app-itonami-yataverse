import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createConfidentialOauthClient } from '@osdk/oauth';
import { handle } from '../worker/src/index.mts';

const base = 'https://yataverse.com';
const tokenPath = '/multipass/api/oauth2/token';
const issuerToken = 'https://auth.awai.network/oauth/token';
const clientId = 'fixture-client';
const clientSecret = 'fixture:secret + delimiter';
const authorization = 'Basic ' + Buffer.from('fixture-client:fixture%3Asecret+%2B+delimiter').toString('base64');
const contentType = 'application/x-www-form-urlencoded';
const scope = 'api:ontologies-read api:sql-queries-execute';

function tokenRequest(url = base + tokenPath, { method = 'POST', headers = {}, body = 'grant_type=client_credentials' } = {}) {
  return new Request(url, {
    method, headers: { authorization, 'content-type': contentType, ...headers },
    ...(method === 'POST' ? { body } : {}),
  });
}

test('the official confidential OAuth client uses the same Foundry origin and the Awai issuer grant', async () => {
  let forwarded = 0;
  const upstream: typeof fetch = async (input, init) => {
    ++forwarded;
    assert.equal(input, issuerToken);
    assert.equal(init?.method, 'POST');
    assert.equal(init?.redirect, 'manual');
    assert.ok(init?.signal instanceof AbortSignal);
    assert.deepEqual(Object.fromEntries(new Headers(init?.headers)), {
      accept: 'application/json', authorization, 'content-type': contentType,
    });
    assert.deepEqual(Object.fromEntries(init?.body as URLSearchParams), { grant_type: 'client_credentials', scope });
    return Response.json({ access_token: 'fixture-token', token_type: 'Bearer', expires_in: 300, scope });
  };
  const sdk = createConfidentialOauthClient(clientId, clientSecret, base, scope.split(' '), (input, init) => {
    assert.equal(String(input), base + tokenPath);
    return handle(new Request(input, init), {}, { fetchImpl: upstream });
  });
  assert.deepEqual(await Promise.all([sdk(), sdk()]), ['fixture-token', 'fixture-token']);
  assert.equal(forwarded, 1);
});

test('the token path only dispatches canonical server-side client credentials requests', async () => {
  const unexpected: typeof fetch = async () => assert.fail('unexpected issuer request');
  for (const [request, status, error] of [
    [tokenRequest('https://not-yataverse.example' + tokenPath), 404, 'not-found'],
    [tokenRequest(undefined, { method: 'OPTIONS' }), 405, 'invalid_request'],
    [tokenRequest(undefined, { headers: { origin: 'https://example.net' } }), 400, 'invalid_request'],
    [tokenRequest(base + tokenPath + '?resource=https://other.example'), 400, 'invalid_request'],
    [tokenRequest(undefined, { headers: { 'content-type': 'application/json' } }), 400, 'invalid_request'],
    [tokenRequest(undefined, { headers: { authorization: 'Bearer inappropriate' } }), 401, 'invalid_client'],
    [tokenRequest(undefined, { body: 'grant_type=authorization_code' }), 400, 'invalid_request'],
    [tokenRequest(undefined, { body: 'grant_type=client_credentials&scope=a&scope=b' }), 400, 'invalid_request'],
    [tokenRequest(undefined, { body: 'grant_type=client_credentials&client_secret=unrecognized' }), 400, 'invalid_request'],
    [tokenRequest(undefined, { body: 'grant_type=client_credentials&scope=' + 'x'.repeat(2048) }), 400, 'invalid_request'],
  ] as const) {
    const response = await handle(request, {}, { fetchImpl: unexpected });
    assert.equal(response.status, status);
    if (request.url.startsWith(base)) assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('access-control-allow-origin'), null);
    assert.equal((await response.json()).error, error);
  }
});

test('the relay keeps OAuth errors and discards upstream redirects, cookies and oversized responses', async () => {
  const invalidClient = await handle(tokenRequest(undefined, { headers: { cookie: 'fixture-cookie' } }), {}, {
    fetchImpl: async (_input, init) => {
      assert.equal(new Headers(init?.headers).get('cookie'), null);
      return Response.json({ error: 'invalid_client' }, { status: 401, headers: {
        'set-cookie': 'fixture=1', 'cache-control': 'public', 'access-control-allow-origin': '*',
      } });
    },
  });
  assert.equal(invalidClient.status, 401);
  assert.equal(invalidClient.headers.get('www-authenticate'), 'Basic realm="OAuth"');
  assert.equal(invalidClient.headers.get('cache-control'), 'no-store');
  assert.equal(invalidClient.headers.get('set-cookie'), null);
  assert.equal(invalidClient.headers.get('access-control-allow-origin'), null);
  assert.deepEqual(await invalidClient.json(), { error: 'invalid_client' });

  for (const upstream of [
    Response.redirect('https://not-the-issuer.example/'),
    Response.json({ access_token: 'x'.repeat(8192) }),
    new Response('bad{', { headers: { 'content-type': 'application/json' } }),
    new Response('internal failure', { status: 503 }),
  ]) {
    const response = await handle(tokenRequest(), {}, { fetchImpl: async () => upstream });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('location'), null);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { error: 'temporarily_unavailable' });
  }
});

function formTokenRequest(body: string | URLSearchParams, headers = {}) {
  return new Request(base + tokenPath, {
    method: 'POST', headers: { 'content-type': contentType, ...headers }, body,
  });
}

test('Foundry form credentials reach the registered issuer as RFC-encoded Basic', async () => {
  const secret = 'space + colon: percent% 雪';
  const body = new URLSearchParams({
    grant_type: 'client_credentials', client_id: clientId, client_secret: secret, scope, resource: base,
  });
  let forwarded = 0;
  const response = await handle(formTokenRequest(body), {}, {
    fetchImpl: async (input, init) => {
      ++forwarded;
      assert.equal(input, issuerToken);
      const encoded = 'fixture-client:space+%2B+colon%3A+percent%25+%E9%9B%AA';
      assert.equal(new Headers(init?.headers).get('authorization'), 'Basic ' + btoa(encoded));
      assert.deepEqual(Object.fromEntries(init?.body as URLSearchParams), {
        grant_type: 'client_credentials', scope, resource: base,
      });
      return Response.json({ access_token: 'fixture-token', token_type: 'Bearer', expires_in: 300, scope });
    },
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).access_token, 'fixture-token');
  assert.equal(forwarded, 1);
});

test('malformed or ambiguous form credentials never reach the issuer', async () => {
  const form = 'grant_type=client_credentials&client_id=fixture-client';
  const complete = form + '&client_secret=valid-fixture';
  const unexpected: typeof fetch = async () => assert.fail('unexpected issuer request');
  for (const [request, status, error] of [
    [formTokenRequest('grant_type=client_credentials'), 401, 'invalid_client'],
    [formTokenRequest(form), 400, 'invalid_request'],
    [formTokenRequest('grant_type=client_credentials&client_secret=partial'), 400, 'invalid_request'],
    [formTokenRequest(form + '&client_secret='), 400, 'invalid_request'],
    [formTokenRequest(complete + '&client_secret=duplicate'), 400, 'invalid_request'],
    [formTokenRequest(complete + '&client%5Fid=duplicate'), 400, 'invalid_request'],
    [formTokenRequest(form + '&client_secret=%FF'), 400, 'invalid_request'],
    [formTokenRequest(form + '&client_secret=%'), 400, 'invalid_request'],
    [formTokenRequest(complete, { authorization }), 400, 'invalid_request'],
    [formTokenRequest(complete, { origin: 'https://example.net' }), 400, 'invalid_request'],
    [formTokenRequest(form + '&client_secret=' + 'x'.repeat(1500)), 401, 'invalid_client'],
  ] as const) {
    const response = await handle(request, {}, { fetchImpl: unexpected });
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error });
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
});

test('Multipass authorization redirects to the fixed issuer and preserves the PKCE query', async () => {
  const requested = base + '/multipass/api/oauth2/authorize?state=browser-state&redirect_uri=https%3A%2F%2Fexample.org%2Fcallback';
  const response = await handle(new Request(requested), {}, {
    fetchImpl: async () => assert.fail('authorization must navigate through the issuer'),
  });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'),
    'https://auth.awai.network/multipass/api/oauth2/authorize' + new URL(requested).search);
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  const posted = await handle(new Request(requested, { method: 'POST' }), {});
  assert.equal(posted.status, 405);
});

test('browser token exchange uses the Multipass issuer and only exposes issuer-approved CORS', async () => {
  const origin = 'https://example.org';
  const body = new URLSearchParams({
    grant_type: 'authorization_code', client_id: 'browser-fixture', redirect_uri: origin + '/callback',
    code: 'fixture-code', code_verifier: 'fixture-verifier',
  });
  const request = new Request(base + tokenPath, {
    method: 'POST', headers: { origin, cookie: 'fake-cookie', 'content-type': contentType }, body,
  });
  const response = await handle(request, {}, {
    fetchImpl: async (input, init) => {
      assert.equal(input, 'https://auth.awai.network/multipass/api/oauth2/token');
      const headers = new Headers(init?.headers);
      assert.equal(headers.get('origin'), origin);
      assert.equal(headers.has('cookie'), false);
      assert.equal(headers.has('authorization'), false);
      assert.deepEqual(Object.fromEntries(init?.body as URLSearchParams), Object.fromEntries(body));
      return Response.json({ access_token: 'fixture-read-token' }, { headers: {
        'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true',
      } });
    },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), origin);
  assert.equal(response.headers.get('access-control-allow-credentials'), null);
  const preflight = await handle(new Request(base + tokenPath, {
    method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST' },
  }), {}, { fetchImpl: async () => new Response(null, { status: 204, headers: { 'access-control-allow-origin': origin } }) });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
  assert.equal(preflight.headers.get('access-control-allow-methods'), 'POST');
  const unapproved = await handle(new Request(base + tokenPath, {
    method: 'POST', headers: { origin, 'content-type': contentType }, body,
  }), {}, { fetchImpl: async () => Response.json({ error: 'invalid_request' }, {
    status: 400, headers: { 'access-control-allow-origin': '*' },
  }) });
  assert.equal(unapproved.status, 400);
  assert.equal(unapproved.headers.get('access-control-allow-origin'), null);
});

test('public refresh and revocation relay only to the canonical issuer paths', async () => {
  const origin = 'https://example.org';
  const revokePath = '/multipass/api/oauth2/revoke_token';
  const refresh = { grant_type: 'refresh_token', client_id: 'browser-fixture', refresh_token: 'fixture-refresh' };
  const revoke = { client_id: 'browser-fixture', token: 'fixture-access', token_type_hint: 'access_token' };

  for (const [path, grant] of [[tokenPath, refresh], [revokePath, revoke]] as const) {
    const request = new Request(base + path, {
      method: 'POST', headers: { origin, cookie: 'fixture-session', 'content-type': contentType },
      body: new URLSearchParams(grant),
    });
    let forwarded = 0;
    const response = await handle(request, {}, {
      fetchImpl: async (input, init) => {
        ++forwarded;
        assert.equal(input, 'https://auth.awai.network' + path);
        assert.equal(init?.redirect, 'manual');
        assert.deepEqual(Object.fromEntries(new Headers(init?.headers)), {
          accept: 'application/json', 'content-type': contentType, origin,
        });
        assert.deepEqual(Object.fromEntries(init?.body as URLSearchParams), grant);
        const headers = { 'access-control-allow-origin': origin, 'set-cookie': 'fixture=1' };
        return path === revokePath ? new Response(null, { headers }) : Response.json({
          access_token: 'new-access', refresh_token: 'rotated-refresh', expires_in: 300, token_type: 'Bearer',
        }, { headers });
      },
    });
    assert.equal(forwarded, 1);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
    if (path === revokePath) assert.equal(await response.text(), '');
    else assert.equal((await response.json()).refresh_token, 'rotated-refresh');
  }

  const preflight = await handle(new Request(base + revokePath, {
    method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST' },
  }), {}, {
    fetchImpl: async (input, init) => {
      assert.equal(input, 'https://auth.awai.network' + revokePath);
      assert.equal(init?.method, 'OPTIONS');
      return new Response(null, { status: 204, headers: { 'access-control-allow-origin': origin } });
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);

  const foreignOrigin = 'https://unregistered.example';
  const rejected = await handle(new Request(base + revokePath, {
    method: 'POST', headers: { origin: foreignOrigin, 'content-type': contentType },
    body: new URLSearchParams(revoke),
  }), {}, {
    fetchImpl: async (_input, init) => {
      assert.equal(new Headers(init?.headers).get('origin'), foreignOrigin);
      return Response.json({ error: 'invalid_request' }, { status: 400, headers: { 'access-control-allow-origin': origin } });
    },
  });
  assert.equal(rejected.status, 400);
  assert.equal(rejected.headers.get('access-control-allow-origin'), null);
});

test('ambiguous refresh and revocation requests do not reach the issuer', async () => {
  const revokePath = '/multipass/api/oauth2/revoke_token';
  const refresh = 'grant_type=refresh_token&client_id=fixture&refresh_token=fixture';
  const revoke = 'client_id=fixture&token=fixture';
  const unexpected: typeof fetch = async () => assert.fail('unexpected issuer request');
  for (const [path, body, headers] of [
    [tokenPath, refresh + '&refresh%5Ftoken=duplicated', {}],
    [tokenPath, refresh + '&client_secret=unsupported', {}],
    [tokenPath, 'grant_type=refresh_token&client_id=fixture', {}],
    [tokenPath, refresh, { authorization }],
    [revokePath, revoke + '&token=duplicated', {}],
    [revokePath, revoke + '&grant_type=client_credentials', {}],
    [revokePath, 'token=fixture', {}],
    [revokePath, revoke, { authorization }],
  ] as const) {
    const response = await handle(new Request(base + path, {
      method: 'POST', headers: { 'content-type': contentType, ...headers }, body,
    }), {}, { fetchImpl: unexpected });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'invalid_request' });
  }
});
