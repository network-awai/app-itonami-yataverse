import { createHash } from 'node:crypto';
import { StoreError } from '../../src/osdk/store.mts';
import { sealedEnvelope } from './foundry-sealed-envelope.mts';

export type MediaTransformJobStorage = {
  getMediaTransformJob(id: string): Promise<Response>;
  putMediaTransformJob(id: string, body: Uint8Array, sha256: string): Promise<Response>;
};

const options = {
  type: 'yataverse-media-transformation-v1',
  limit: 6 * 1024 * 1024,
  unavailable: 'MediaTransformationStorageUnavailable',
  tooLarge: 'MediaTransformationResultTooLarge',
};
const maxEncryptedBytes = 4 * Math.ceil(options.limit / 3) + 1024;
const unavailable = () => new StoreError(503, 'UNAVAILABLE', options.unavailable);
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export function workerMediaTransformJobs<T>(
  openStore: () => MediaTransformJobStorage | null, encodedKey: unknown,
  read: (response: Response, cap: number) => Promise<Uint8Array | null>,
) {
  const envelope = sealedEnvelope<T>(encodedKey, options);
  const store = (() => {
    try {
      return openStore();
    } catch {
      throw unavailable();
    }
  })();
  if (!store) throw unavailable();

  const readStored = async (id: string) => {
    const response = await store.getMediaTransformJob(id);
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 404) return undefined;
      throw unavailable();
    }
    if (Number(response.headers.get('content-length')) > maxEncryptedBytes) {
      await response.body?.cancel();
      throw unavailable();
    }
    const bytes = await read(response, maxEncryptedBytes);
    if (!bytes) throw unavailable();
    return bytes;
  };

  return {
    async get(id: string): Promise<T | undefined> {
      try {
        const bytes = await readStored(id);
        if (bytes) return await envelope.decode(id, decoder.decode(bytes));
      } catch {
        throw unavailable();
      }
    },

    async save(value: T, admit: (bytes: number) => Promise<void>): Promise<string> {
      // Each terminal job gets a fresh server-issued ID. Repeated submissions
      // publish their results under independent object keys.
      const id = crypto.randomUUID();
      const bytes = encoder.encode(await envelope.encode(id, value));
      await admit(bytes.byteLength);
      const digest = createHash('sha256').update(bytes).digest('hex');
      try {
        const response = await store.putMediaTransformJob(id, bytes, digest);
        await response.body?.cancel();
        if (!response.ok) throw unavailable();
        const persisted = await readStored(id);
        if (!persisted || createHash('sha256').update(persisted).digest('hex') !== digest) throw unavailable();
        return id;
      } catch {
        throw unavailable();
      }
    },
  };
}
