import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { decrypt } from 'osdk-ontologies-293/v2/CipherTextProperty';
import { createPlatformClient } from '@osdk/client';
import { checkCipherEncryption, defaultChannel, encryptionCalls, plaintext } from '../foundry/cipher-encryption.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { deleteProbe } from './load.mts';

test('official CipherText encryption routes enforce channel selection and redact authority failures', async t => {
  const model = deleteProbe(), token = randomBytes(32).toString('base64url');
  const type = 'ProbeItem';
  const existing = 'ri.bellaso.main.cipher-channel.present';
  const properties = model.objectTypes[type].properties;
  properties.secure = { dataType: { type: 'cipherText' }, defaultCipherChannelRid: defaultChannel };
  properties.unconfigured = { dataType: { type: 'cipherText' } };
  const principal = { issuer: 'test', subject: 'user' };
  let status = 200, mismatch = false, calls = 0;
  const authority = { async fetch(url: string, init: RequestInit) {
    assert.equal(url, 'https://cipher-authority.invalid/v1/encrypt');
    assert.equal(init.redirect, 'manual');
    assert.equal(new Headers(init.headers).get('authorization'), null);
    const body = JSON.parse(String(init.body));
    assert.equal(body.ontologyRid, model.rid);
    assert.equal(body.subject, principal.subject);
    assert.equal(body.plaintext, plaintext);
    calls++;
    return Response.json({ ciphertext: 'CIPHER::' + (mismatch ? existing : body.channelRid) + '::fixture::CIPHER',
      internal: 'holder diagnostic', plaintext }, { status });
  } };
  const options = { models: [model], token, initialGraph: { modelId: model.id, links: [],
    rows: { [type]: [{ itemId: 'é/read', secure: 'CIPHER::' + existing + '::original::CIPHER' }, { itemId: 'empty' }] } } };
  const server = await startOsdkServer({ ...options, cipherEncryption: { authority, principal } });
  t.after(() => server.close());
  const client = createPlatformClient(server.url, async () => token);
  await checkCipherEncryption(client, model.rid, type, existing);
  await assert.rejects(decrypt(client, model.rid, type, 'é/read', 'secure'),
    { statusCode: 503, errorName: 'CipherAuthorityUnavailable' });
  const { byType, value } = encryptionCalls(client, model.rid, type);
  await assert.rejects(byType('unconfigured'), { statusCode: 400, errorName: 'CipherChannelNotResolvable' });
  const before = calls;
  status = 403;
  await assert.rejects(value(), { statusCode: 403, errorName: 'UnauthorizedCipherOperation' });
  assert.equal(calls, before + 1);
  status = 404;
  await assert.rejects(byType(), { statusCode: 404, errorName: 'CipherChannelNotFound' });
  status = 200;
  mismatch = true;
  await assert.rejects(byType(), { statusCode: 503, errorName: 'CipherAuthorityUnavailable' });
  const unbound = await startOsdkServer(options);
  t.after(() => unbound.close());
  await assert.rejects(encryptionCalls(createPlatformClient(unbound.url, async () => token), model.rid, type).value(),
    { statusCode: 503, errorName: 'CipherAuthorityUnavailable' });
});

test('official SDK decrypts one authorized CipherText cell on loopback and redacts failures', async t => {
  const model = deleteProbe(), token = randomBytes(32).toString('base64url');
  const type = 'ProbeItem';
  const ciphertext = 'CIPHER::' + defaultChannel + '::example::CIPHER';
  model.objectTypes[type].properties.secure = { dataType: { type: 'cipherText' } };
  const principal = { issuer: 'test', subject: 'reader', clientId: 'app' };
  let response = () => Response.json({ plaintext, internal: 'holder-only' });
  let calls = 0;
  const authority = { async fetch(url: string, init: RequestInit) {
    calls++;
    assert.equal(url, 'https://cipher-authority.invalid/v1/decrypt');
    assert.equal(init.redirect, 'manual');
    assert.equal(new Headers(init.headers).get('authorization'), null);
    assert.deepEqual(JSON.parse(String(init.body)), { ...principal, ontologyRid: model.rid, objectType: type,
      primaryKey: 'é/read', property: 'secure', branch: 'main', channelRid: defaultChannel, ciphertext });
    return response();
  } };
  const server = await startOsdkServer({ models: [model], token, cipherDecryption: { authority, principal },
    initialGraph: { modelId: model.id, links: [], rows: { [type]: [{ itemId: 'é/read', secure: ciphertext }, { itemId: 'empty' }] } } });
  t.after(() => server.close());
  const statuses: number[] = [];
  const client = createPlatformClient(server.url, async () => token, undefined, async (input, init) => {
    const result = await fetch(input, init);
    statuses.push(result.status);
    return result;
  });
  const read = (id = 'é/read') => decrypt(client, model.rid, type, id, 'secure');
  await assert.rejects(read('empty'), { statusCode: 404, errorName: 'CipherTextNotFound' });
  assert.equal(calls, 0);
  assert.deepEqual(await read(), { plaintext });
  response = () => Response.json({ internal: 'private' }, { status: 403 });
  await assert.rejects(read(), { statusCode: 403, errorName: 'DecryptCipherTextPermissionDenied' });
  assert.deepEqual(statuses, [404, 200, 403]);
  assert.equal(calls, 2);
  // The pinned @osdk/shared.net.fetch 1.13.0 makes three retries on 503.
  // Count actual HTTP attempts separately from calls to the key holder.
  statuses.length = 0;
  response = () => Response.json({ plaintext: 'a'.repeat(128 * 1024) });
  await assert.rejects(read(), { statusCode: 503, errorName: 'CipherAuthorityUnavailable' });
  assert.deepEqual(statuses, [503, 503, 503, 503]);
  assert.equal(calls, 2 + statuses.length);
  const beforeRedirect = calls;
  statuses.length = 0;
  response = () => Response.redirect('https://other.invalid/');
  await assert.rejects(read(), { statusCode: 503, errorName: 'CipherAuthorityUnavailable' });
  assert.deepEqual(statuses, [503, 503, 503, 503]);
  assert.equal(calls - beforeRedirect, statuses.length);
});
