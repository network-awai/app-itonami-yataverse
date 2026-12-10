import { base64url, CompactEncrypt, compactDecrypt } from 'jose';
import {
  MAX_SNAPSHOT_PAGE_BYTES, staleSnapshot, type PageSnapshot, type PageSnapshotStore,
} from '../../src/osdk/object-set-snapshot.mts';
import { StoreError } from '../../src/osdk/store.mts';

type ReadBody = (source: Request | Response, limit: number) => Promise<Uint8Array | null>;
type TemporaryStorage = {
  getTemporaryObjectSet: (id: string) => Promise<Response>;
  putTemporaryObjectSet: (id: string, bytes: Uint8Array) => Promise<Response>;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const contentType = 'yataverse.snapshot-page.v1';
const maximumEncryptedBytes = 4 * Math.ceil(MAX_SNAPSHOT_PAGE_BYTES / 3) + 1024;
const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'SnapshotPaginationUnavailable');

export function workerSnapshotPages(
  openStore: () => TemporaryStorage | null, encodedKey: unknown, read: ReadBody,
  admit: (bytes: number) => Promise<void>,
): PageSnapshotStore {
  function storage() {
    if (typeof encodedKey !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(encodedKey)) throw unavailable();
    const key = base64url.decode(encodedKey);
    if (base64url.encode(key) !== encodedKey) throw unavailable();
    try {
      const store = openStore();
      if (store) return { store, key };
    } catch {
      // Missing or invalid snapshot storage has the same response.
    }
    throw unavailable();
  }
  return {
    async save(entry) {
      const payload = encoder.encode(JSON.stringify(entry));
      if (payload.byteLength > MAX_SNAPSHOT_PAGE_BYTES) throw staleSnapshot();
      const { store, key } = storage();
      let bytes;
      try {
        const encrypted = await new CompactEncrypt(payload)
          .setProtectedHeader({ alg: 'dir', enc: 'A256GCM', typ: contentType }).encrypt(key);
        bytes = encoder.encode(encrypted);
      } catch {
        throw unavailable();
      }
      await admit(bytes.byteLength);
      try {
        const response = await store.putTemporaryObjectSet(`pages/${entry.id}`, bytes);
        await response.body?.cancel();
        if (!response.ok) throw unavailable();
      } catch {
        throw unavailable();
      }
    },
    async get(id) {
      const { store, key } = storage();
      try {
        const response = await store.getTemporaryObjectSet(`pages/${id}`);
        if (!response.ok) {
          await response.body?.cancel();
          if (response.status === 404) return undefined;
          throw unavailable();
        }
        const bytes = await read(response, maximumEncryptedBytes);
        if (!bytes) throw unavailable();
        const { plaintext, protectedHeader } = await compactDecrypt(decoder.decode(bytes), key, {
          keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'],
        });
        if (protectedHeader.typ !== contentType) throw unavailable();
        return JSON.parse(decoder.decode(plaintext)) as PageSnapshot;
      } catch {
        throw unavailable();
      }
    },
  };
}
