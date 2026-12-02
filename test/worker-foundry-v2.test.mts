import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createPlatformClient } from '@osdk/client';
import { OntologiesV2 } from '@osdk/foundry.ontologies';
import { handle } from '../worker/src/index.mjs';

const base = 'https://yataverse.com/api/v2/ontologies';
const rid = 'ri.ontology.main.ontology.4e27b225-e842-4ae0-bf16-7661adca2713';
const { privateKey, publicKey } = await generateKeyPair('ES256');
const env = {
  FOUNDRY_ONTOLOGY_RID: rid,
  FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'test' }] }),
};

async function token({
  scope = 'api:ontologies-read',
  audience = 'https://yataverse.com',
  issuer = 'https://auth.awai.network',
  typ = 'at+jwt',
  expiry = '5m',
  key = privateKey,
} = {}) {
  return new SignJWT({ scope })
    .setProtectedHeader({ alg: 'ES256', kid: 'test', typ })
    .setIssuer(issuer).setAudience(audience).setSubject('test-user')
    .setIssuedAt().setExpirationTime(expiry).sign(key);
}

function get(path = '', bearer, bindings = env) {
  const headers = bearer ? { authorization: `Bearer ${bearer}` } : {};
  return handle(new Request(base + path, { headers }), bindings);
}

test('Foundry v2 lists and resolves the configured ontology by name and RID', async () => {
  const bearer = await token();
  const listed = await get('?pageSize=1', bearer);
  assert.equal(listed.status, 200);
  assert.equal(listed.headers.get('cache-control'), 'no-store');
  const { data } = await listed.json();
  assert.equal(data.length, 1);
  assert.equal(data[0].rid, rid);
  for (const selector of ['yataverse', rid]) {
    const response = await get('/' + selector, bearer);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), data[0]);
  }
  assert.equal((await get('/unknown', bearer)).status, 404);
  assert.equal((await get('?pageToken=unrecognized', bearer)).status, 400);
});

test('Foundry v2 challenges unauthenticated clients and rejects invalid OAuth access tokens', async () => {
  const response = await get();
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('www-authenticate'), 'Bearer');
  const body = await response.json();
  assert.equal(body.errorCode, 'UNAUTHORIZED');
  assert.ok(body.errorInstanceId);
  const { privateKey: untrustedKey } = await generateKeyPair('ES256');
  for (const invalid of [
    { audience: 'https://other.example' }, { issuer: 'https://other.example' },
    { typ: 'JWT' }, { expiry: '0s' }, { key: untrustedKey },
  ]) {
    assert.equal((await get('', await token(invalid))).status, 401);
  }
  assert.equal((await get('', await token({ scope: 'other' }))).status, 403);
  assert.equal((await get('', await token(), {})).status, 503);
});


test('Palantir Platform SDK reads ontology discovery through the Worker', async () => {
  const bearer = await token();
  const requests = [];
  const client = createPlatformClient('https://yataverse.com', async () => bearer, undefined,
    async (input, init) => {
      const request = new Request(input, init);
      requests.push(new URL(request.url).pathname);
      return handle(request, env);
    });
  const listed = await OntologiesV2.list(client);
  assert.equal(listed.data?.length, 1);
  const ontology = await OntologiesV2.get(client, rid);
  assert.equal(ontology.rid, rid);
  assert.deepEqual(ontology, listed.data?.[0]);
  assert.deepEqual(requests, ['/api/v2/ontologies', '/api/v2/ontologies/' + rid]);
});
