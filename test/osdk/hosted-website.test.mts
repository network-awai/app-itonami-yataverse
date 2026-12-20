import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { SignJWT, generateKeyPair, exportJWK, base64url } from 'jose';
import { handle } from '../../worker/src/index.mts';
import { websiteHost } from '../../worker/src/foundry-site.mts';
import { remoteWebsites } from '../../worker/src/foundry-websites.mts';
import { archive, managed } from '../foundry/website-versions-fixture.mts';
import { app } from '../foundry/developer-releases-fixture.mts';
import { host, viewScope, deployScope } from '../foundry/hosted-website-fixture.mts';

test('hosted Website reserves only configured names and keeps DNSLink and the API separate', async () => {
  const env = { FOUNDRY_WEBSITE_HOSTS: 'site.example.com, another.example.com' };
  const target = (url: string) => websiteHost(new URL(url), env.FOUNDRY_WEBSITE_HOSTS);
  assert.equal(target(host)?.site, 'site.example.com');
  assert.equal(target('https://another.example.com')?.site, 'another.example.com');
  for (const origin of ['https://yataverse.com', 'https://notsite.example.com', host + '.other.org']) {
    assert.equal(target(origin), undefined);
  }
  for (const origin of [host + '.', host + ':8080', 'http://site.example.com', 'https://other.site.example.com']) {
    assert.equal(target(origin), null);
    assert.equal((await handle(new Request(origin + '/health'), env)).status, 404);
  }
  assert.equal(websiteHost(new URL(host), 'site.example.com,example.com'), null);
  assert.equal((await handle(new Request('https://yataverse.com/health'), env)).status, 200);
  assert.equal((await handle(new Request(host + '/health'), env)).status, 404);
  assert.equal((await handle(new Request(host), { ...env, NAME_PLANE_SUFFIXES: '.example.com' })).status, 503);
  assert.equal((await handle(new Request('https://yataverse.com/health'), {})).status, 200);
});

test('hosted Website verifies identity, rechecks revoked grants and fails closed on unavailable storage', async () => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issuer = 'https://auth.awai.network';
  const grant = { issuer, subject: 'viewer', clientId: 'release', applicationRids: [app] };
  const config = { websites: [managed], websiteViewers: [grant], websitePreviewers: [grant] };
  const env = {
    FOUNDRY_WEBSITE_HOSTS: new URL(host).hostname,
    FOUNDRY_EXECUTION_COORDINATOR_URL: 'https://storage.example.org',
    FOUNDRY_EXECUTION_COORDINATOR_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_WEBSITE_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'site' }] }),
    FOUNDRY_DEVELOPER_RELEASES: JSON.stringify(config),
  };
  let row;
  let reads = 0;
  const fetchImpl = async (url, init) => {
    const request = JSON.parse(init.body);
    if (url.endsWith('/save')) {
      row = { revision: '1', envelope: request.envelope };
      return Response.json({ saved: true });
    }
    reads++;
    return Response.json(row);
  };
  await remoteWebsites(env, fetchImpl).save(app, null, {
    versions: [{ version: '1.0.0', zip: base64url.encode(archive) }], deployedVersion: '1.0.0', snapshots: [],
  });
  const sign = (overrides = {}) => new SignJWT({ client_id: 'release', scope: viewScope, ...overrides })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'site' }).setIssuer(issuer)
    .setAudience('https://yataverse.com').setSubject('viewer').setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const token = await sign();
  const read = (jwt, registration = config, path = '/') => handle(
    new Request(host + path, { headers: { authorization: 'Bearer ' + jwt } }),
    { ...env, FOUNDRY_DEVELOPER_RELEASES: JSON.stringify(registration) }, { fetchImpl });
  assert.equal((await read('invalid')).status, 401);
  assert.equal((await read(await sign({ client_id: 'other' }))).status, 403);
  assert.equal((await read(await sign({ client_mode: 'restricted' }))).status, 403);
  assert.equal((await read(token, { ...config, websites: [managed, { ...managed, applicationRid: app + '2' }] })).status, 404);
  assert.equal((await read(token, config, '/.system/preview?previewVersion=1.0.0')).status, 403);
  assert.equal(reads, 0);
  assert.equal(await (await read(token)).text(), '<title>release</title>');
  assert.equal((await read(token, { ...config, websiteViewers: [] })).status, 403);
  assert.equal(reads, 1);
  const publisher = await sign({ scope: deployScope });
  const preview = '/.system/preview?previewVersion=1.0.0';
  assert.equal((await read(publisher, config, preview)).status, 302);
  assert.equal((await read(publisher, { ...config, websitePreviewers: [] }, preview)).status, 403);
  assert.equal(reads, 2);
  row.envelope = 'invalid';
  assert.equal((await read(token)).status, 503);
});
