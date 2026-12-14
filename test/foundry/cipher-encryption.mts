import assert from 'node:assert/strict';
import type { createPlatformClient } from '@osdk/client';
import { encrypt, encryptWithDefaultChannel } from 'osdk-ontologies-293/v2/CipherTextProperty';
import { cipherChannel } from '../../src/osdk/cipher-text.mts';

export const defaultChannel = 'ri.bellaso.main.cipher-channel.fallback';
export const plaintext = '暗号化 test input';
export function encryptionCalls(client: ReturnType<typeof createPlatformClient>, ontology: string, type: string) {
  const value = (id = 'é/read', strategy?: 'EXISTING_ONLY' | 'DEFAULT_ONLY' | 'PREFER_EXISTING' | 'PREFER_DEFAULT', branch?: string) =>
    encrypt(client, ontology, type, id, 'secure', { plaintext }, { preview: true, cipherChannelStrategy: strategy, branch });
  const byType = (property = 'secure') => encryptWithDefaultChannel(client, ontology, type, property, { plaintext }, { preview: true });
  return { value, byType };
}

export async function checkCipherEncryption(
  client: ReturnType<typeof createPlatformClient>, ontology: string, type: string, existing: string,
) {
  const { value, byType } = encryptionCalls(client, ontology, type);
  const first = await value();
  assert.deepEqual(Object.keys(first), ['ciphertext']);
  assert.equal(cipherChannel(first.ciphertext), existing);
  assert.ok(!first.ciphertext.includes(plaintext));
  assert.equal(cipherChannel((await byType()).ciphertext), defaultChannel);
  assert.equal(cipherChannel((await value('empty')).ciphertext), defaultChannel);
  assert.equal(cipherChannel((await value(undefined, 'DEFAULT_ONLY')).ciphertext), defaultChannel);
  assert.equal(cipherChannel((await value(undefined, 'EXISTING_ONLY')).ciphertext), existing);
  assert.equal(cipherChannel((await value(undefined, 'PREFER_DEFAULT')).ciphertext), defaultChannel);
  assert.equal(cipherChannel((await value(undefined, 'PREFER_EXISTING')).ciphertext), existing);
  await assert.rejects(value('empty', 'EXISTING_ONLY'), { statusCode: 400, errorName: 'CipherChannelNotResolvable' });
  await assert.rejects(value('missing'), { statusCode: 404, errorName: 'ObjectNotFound' });
  await assert.rejects(byType('label'), { statusCode: 404, errorName: 'PropertyNotFound' });
  return first.ciphertext;
}
