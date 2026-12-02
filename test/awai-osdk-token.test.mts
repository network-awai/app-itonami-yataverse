import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAwaiOsdkTokenProvider } from '../scripts/awai-osdk-token.mts';

test('Awai token provider uses the fixed issuer and shares a read-only refresh', async () => {
  let requests = 0;
  const credentials = { clientId: 'reader', clientSecret: 'synthetic: +secret' };
  const token = createAwaiOsdkTokenProvider(credentials, async (input, init) => {
    assert.equal(input, 'https://auth.awai.network/oauth/token');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.method, 'POST');
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('authorization'), 'Basic ' + Buffer.from('reader:synthetic%3A+%2Bsecret').toString('base64'));
    const form = init?.body as URLSearchParams;
    assert.deepEqual(Object.fromEntries(form), {
      grant_type: 'client_credentials', resource: 'https://yataverse.com', scope: 'api:ontologies-read',
    });
    requests++;
    await Promise.resolve();
    return Response.json({ access_token: 'synthetic', token_type: 'Bearer', expires_in: 300, scope: 'api:ontologies-read' });
  });
  assert.deepEqual(await Promise.all([token(), token(), token()]), ['synthetic', 'synthetic', 'synthetic']);
  assert.equal(await token(), 'synthetic');
  assert.equal(requests, 1);
});

test('Awai token provider rejects a mismatched grant and can retry', async () => {
  let calls = 0;
  const scope = 'api:ontologies-read api:ontologies-write';
  const token = createAwaiOsdkTokenProvider({ clientId: 'writer', clientSecret: 'synthetic', write: true },
    async (_input, init) => {
      assert.equal((init?.body as URLSearchParams).get('scope'), scope);
      return Response.json({
        access_token: 'synthetic', token_type: 'Bearer', expires_in: 300,
        scope: ++calls === 1 ? 'api:ontologies-read' : scope,
      });
    });
  await assert.rejects(token(), /Invalid Awai OSDK token response/);
  assert.equal(await token(), 'synthetic');
  assert.equal(calls, 2);
});
