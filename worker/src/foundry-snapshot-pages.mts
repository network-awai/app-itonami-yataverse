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

// Each independently encrypted record retains the original storage bound.
// The manifest is written last, so an incomplete write cannot issue a cursor.
// The projected JSON for an admitted CAR may exceed its stored size.
// Bound the full result independently of the per-record write limit.
export const MAX_CAR_PAGE_RESULT_BYTES = 8 * MAX_SNAPSHOT_PAGE_BYTES;
const manifestType = 'yataverse.snapshot-page.manifest.v1';
const partType = 'yataverse.snapshot-page.part.v1';
type Manifest = PageSnapshot & { ends: number[] };
type Part = Pick<PageSnapshot, 'id' | 'nonce'> & { start: number; data: PageSnapshot['result']['data'] };

function split(entry: PageSnapshot): Manifest | undefined {
  const ends: number[] = [];
  const rows = entry.result.data;
  // Count the empty array brackets once. Add the exact encoded row
  // lengths and intervening commas without serializing the full result.
  const empty = { ...entry, result: { ...entry.result, data: [] } };
  let total = Buffer.byteLength(JSON.stringify(empty));
  let bytes = 0;
  let oversizedRow = false;
  // Leave room for the authenticated snapshot identity and range.
  const capacity = MAX_SNAPSHOT_PAGE_BYTES - 1024;
  for (let i = 0; i < rows.length; i++) {
    const size = Buffer.byteLength(JSON.stringify(rows[i])) + 1;
    total += size - (i === 0 ? 1 : 0);
    if (total > MAX_CAR_PAGE_RESULT_BYTES) throw staleSnapshot();
    if (size > capacity) oversizedRow = true;
    if (size + bytes > capacity) {
      ends.push(i);
      bytes = 0;
    }
    bytes += size;
  }
  if (total <= MAX_SNAPSHOT_PAGE_BYTES) return undefined;
  if (!bytes || oversizedRow) throw staleSnapshot();
  ends.push(rows.length);
  const manifest = { ...empty, ends };
  if (Buffer.byteLength(JSON.stringify(manifest)) > MAX_SNAPSHOT_PAGE_BYTES) throw staleSnapshot();
  return manifest;
}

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
  async function put(path: string, payload: Uint8Array, typ: string) {
    if (payload.byteLength > MAX_SNAPSHOT_PAGE_BYTES) throw staleSnapshot();
    const { store, key } = storage();
    let bytes;
    try {
      const encrypted = await new CompactEncrypt(payload)
        .setProtectedHeader({ alg: 'dir', enc: 'A256GCM', typ }).encrypt(key);
      bytes = encoder.encode(encrypted);
    } catch {
      throw unavailable();
    }
    await admit(bytes.byteLength);
    try {
      const response = await store.putTemporaryObjectSet(path, bytes);
      await response.body?.cancel();
      if (!response.ok) throw unavailable();
    } catch {
      throw unavailable();
    }
  }

  async function get(path: string) {
    const { store, key } = storage();
    try {
      const response = await store.getTemporaryObjectSet(path);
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
      if (plaintext.byteLength > MAX_SNAPSHOT_PAGE_BYTES) throw unavailable();
      return { typ: protectedHeader.typ, record: JSON.parse(decoder.decode(plaintext)) };
    } catch {
      throw unavailable();
    }
  }

  return {
    async save(entry) {
      const path = `pages/${entry.id}`;
      const manifest = split(entry);
      if (!manifest) return put(path, encoder.encode(JSON.stringify(entry)), contentType);
      let start = 0;
      for (const end of manifest.ends) {
        const part: Part = { id: entry.id, nonce: entry.nonce, start, data: entry.result.data.slice(start, end) };
        await put(`${path}/${start}`, encoder.encode(JSON.stringify(part)), partType);
        start = end;
      }
      await put(path, encoder.encode(JSON.stringify(manifest)), manifestType);
    },
    async get(id) {
      const path = `pages/${id}`;
      const stored = await get(path);
      if (!stored) return undefined;
      if (stored.typ === contentType) return stored.record as PageSnapshot;
      if (stored.typ !== manifestType) throw unavailable();
      const { ends, ...entry } = stored.record as Manifest;
      return {
        ...entry,
        segments: {
          length: ends[ends.length - 1],
          async read(offset, end) {
            const rows: Part['data'] = [];
            let start = 0;
            for (const stop of ends) {
              if (start >= end) break;
              if (stop > offset) {
                const segment = await get(`${path}/${start}`);
                if (!segment) throw staleSnapshot();
                const part = segment.record as Part;
                if (segment.typ !== partType || part.id !== id || part.nonce !== entry.nonce
                    || part.start !== start || !Array.isArray(part.data) || part.data.length !== stop - start) {
                  throw unavailable();
                }
                for (let i = Math.max(offset, start); i < Math.min(stop, end); i++) rows.push(part.data[i - start]);
              }
              start = stop;
            }
            return rows;
          },
        },
      };
    },
  };
}
