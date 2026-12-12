import { base64url, CompactEncrypt, compactDecrypt } from 'jose';
import { StoreError } from '../../src/osdk/store.mts';

type Options = { type: string; limit: number; unavailable: string; tooLarge: string };

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export function sealedEnvelope<T>(encodedKey: unknown, options: Options) {
  const unavailable = () => new StoreError(503, 'UNAVAILABLE', options.unavailable);
  if (typeof encodedKey !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(encodedKey)) throw unavailable();
  const key = base64url.decode(encodedKey);
  if (base64url.encode(key) !== encodedKey) throw unavailable();

  return {
    async decode(id: string, encoded: string): Promise<T> {
      try {
        const { plaintext, protectedHeader } = await compactDecrypt(encoded, key, {
          keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'],
        });
        if (protectedHeader.typ !== options.type || protectedHeader.sid !== id
            || plaintext.byteLength > options.limit) throw unavailable();
        return JSON.parse(decoder.decode(plaintext));
      } catch {
        throw unavailable();
      }
    },
    async encode(id: string, value: T): Promise<string> {
      const payload = encoder.encode(JSON.stringify(value));
      if (payload.byteLength > options.limit) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', options.tooLarge);
      try {
        return await new CompactEncrypt(payload)
          .setProtectedHeader({ typ: options.type, alg: 'dir', enc: 'A256GCM', sid: id }).encrypt(key);
      } catch {
        throw unavailable();
      }
    },
  };
}
