import assert from 'node:assert/strict';
import test from 'node:test';
import { createPlatformClient } from '@osdk/client';
import { checkCipherEncryption, defaultChannel, encryptionCalls, plaintext } from '../foundry/cipher-encryption.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { deleteProbe } from './load.mts';

test('official CipherText encryption routes enforce channel selection and redact authority failures', async t => {
  const model = deleteProbe(), token = 'test-only-cipher-bearer';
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
