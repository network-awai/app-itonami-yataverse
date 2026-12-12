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
    [tokenRequest(undefined, { body: 'grant_type=authorization_code' }), 400, 'unsupported_grant_type'],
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
