import { createHmac } from 'node:crypto';
import { base64url, CompactEncrypt, compactDecrypt } from 'jose';
import { StoreError } from '../../src/osdk/store.mts';
import { sqlJsonRows } from '../../src/ontology-sql.mts';
import { serializeSavedSql, type SavedSqlFormat } from '../../src/foundry-saved-sql.mts';
import { savedSqlRetentionMs, type SavedSqlScope } from '../../src/osdk/saved-sql-execution-state.mts';

interface Storage {
  getSavedSql: (key: string) => Promise<Response>;
  putSavedSql: (key: string, bytes: Uint8Array) => Promise<Response>;
}
type Entry = Parameters<typeof serializeSavedSql>[1] & SavedSqlScope & {
  queryId: string;
  owner: string;
  serializationFormat: SavedSqlFormat;
  status: 'succeeded' | 'failed' | 'canceled';
  rowCount: number;
  errorMessage: string | null;
};
type SavedRecord = Omit<Entry, 'columnTypes'> & {
  expiresAt: number;
  result?: { base64: string; contentType: string };
};

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const type = 'yataverse.saved-sql-result.v1';
const maxBytes = 16 * 1024 * 1024;
const maxEnvelopeBytes = 4 * Math.ceil(maxBytes / 3) + 1024;
const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'SqlQueryStorageUnavailable');

export function isDurableSavedSqlId(id: string) {
  return /^ysq1-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
}

export function workerSavedSql(
  openStore: () => Storage | null, encodedKey: unknown,
  read: (source: Response, cap: number) => Promise<Uint8Array | null>, now: () => Date,
) {
  if (typeof encodedKey !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(encodedKey)) throw unavailable();
  const key = base64url.decode(encodedKey);
  if (base64url.encode(key) !== encodedKey) throw unavailable();
  const namingKey = createHmac('sha256', key).update('yataverse.saved-sql.result-key.v1').digest();
  const objectKey = (id: string, owner: string) =>
    createHmac('sha256', namingKey).update(JSON.stringify([id, owner])).digest('hex');

  function storage() {
    try {
      const store = openStore();
      if (store) return store;
    } catch { /* Invalid B2 configuration is unavailable. */ }
    throw unavailable();
  }

  return {
    async save(entry: Entry, admit: (bytes: number) => Promise<void>) {
      const { columnTypes, rows, ...meta } = entry;
      const record: SavedRecord = { ...meta, rows: sqlJsonRows(rows), expiresAt: now().getTime() + savedSqlRetentionMs };
      if (entry.status === 'succeeded') {
        const { bytes, contentType } = serializeSavedSql(entry.serializationFormat, { columns: entry.columns, rows, columnTypes });
        record.result = { base64: base64url.encode(bytes), contentType };
      }
      const payload = encoder.encode(JSON.stringify(record));
      if (payload.byteLength > maxBytes) throw new StoreError(400, 'INVALID_ARGUMENT', 'QueryResultTooLarge');

      let envelope;
      try {
        envelope = encoder.encode(await new CompactEncrypt(payload)
          .setProtectedHeader({ alg: 'dir', enc: 'A256GCM', typ: type }).encrypt(key));
      } catch {
        throw unavailable();
      }
      await admit(envelope.byteLength);
      try {
        const response = await storage().putSavedSql(objectKey(entry.queryId, entry.owner), envelope);
        await response.body?.cancel();
        if (!response.ok) throw unavailable();
      } catch {
        throw unavailable();
      }
    },

    async get(id: string, owner: string): Promise<SavedRecord | undefined> {
      try {
        const response = await storage().getSavedSql(objectKey(id, owner));
        if (!response.ok) {
          await response.body?.cancel();
          if (response.status === 404) return undefined;
          throw unavailable();
        }
        const bytes = await read(response, maxEnvelopeBytes);
        if (!bytes) throw unavailable();
        const { plaintext, protectedHeader } = await compactDecrypt(decoder.decode(bytes), key, {
          keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'],
        });
        if (protectedHeader.typ !== type) throw unavailable();
        const record: SavedRecord = JSON.parse(decoder.decode(plaintext));
        if (record.queryId !== id || record.owner !== owner || !Number.isSafeInteger(record.expiresAt)) throw unavailable();
        return record.expiresAt > now().getTime() ? record : undefined;
      } catch {
        throw unavailable();
      }
    },
  };
}
