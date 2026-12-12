import { base64url, CompactEncrypt, compactDecrypt } from 'jose';
import { StoreError } from '../../src/osdk/store.mts';
import {
  isTemporaryObjectSetRid, objectSetNotFound, TEMPORARY_OBJECT_SET_RID_PREFIX, TEMPORARY_OBJECT_SET_TTL_MS,
} from '../../src/osdk/temporary-object-set.mts';

type Json = Record<string, any>;
type ReadBody = (source: Request | Response, limit: number) => Promise<Uint8Array | null>;
type TemporaryStorage = {
  getTemporaryObjectSet: (id: string) => Promise<Response>;
  putTemporaryObjectSet: (id: string, bytes: Uint8Array) => Promise<Response>;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const maximumEncryptedBytes = 48 * 1024;

const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'TemporaryObjectSetsUnavailable');

export function workerTemporaryObjectSets(
  openStore: () => TemporaryStorage | null, encodedKey: unknown, read: ReadBody,
  subject: string, ontology: string, now: () => Date, reader?: { issuer: string; clientId?: string },
) {
  const at = now().getTime();

  function configuration() {
    if (typeof encodedKey !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(encodedKey)) throw unavailable();
    const key = base64url.decode(encodedKey);
    if (base64url.encode(key) !== encodedKey) throw unavailable();
    try {
      const store = openStore();
      if (store) return { store, key };
    } catch {
      // An invalid endpoint is surfaced the same way as a missing store.
    }
    throw unavailable();
  }

  return {
    async save(definition: Json, clientBound = false): Promise<string> {
      if (clientBound && (!reader?.issuer || !reader.clientId)) throw unavailable();
      const { store, key } = configuration();
      const id = crypto.randomUUID();
      const rid = TEMPORARY_OBJECT_SET_RID_PREFIX + id;
      try {
        const expiresAt = now().getTime() + TEMPORARY_OBJECT_SET_TTL_MS;
        const encrypted = await new CompactEncrypt(encoder.encode(JSON.stringify({ rid, subject, ontology, expiresAt, definition, ...(clientBound ? { reader } : {}) })))
          .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' }).encrypt(key);
        const bytes = encoder.encode(encrypted);
        if (bytes.byteLength > maximumEncryptedBytes) throw unavailable();
        const result = await store.putTemporaryObjectSet(id, bytes);
        await result.body?.cancel();
        if (!result.ok) throw unavailable();
        return rid;
      } catch {
        throw unavailable();
      }
    },
    async get(rid: unknown, projectClientBound?: (definition: Json) => Promise<Json>): Promise<Json> {
      if (!isTemporaryObjectSetRid(rid)) throw objectSetNotFound(rid);
      const { store, key } = configuration();
      let saved: Json | undefined;
      try {
        const reply = await store.getTemporaryObjectSet(rid.slice(TEMPORARY_OBJECT_SET_RID_PREFIX.length));
        if (reply.status === 404) {
          await reply.body?.cancel();
        } else {
          if (!reply.ok) {
            await reply.body?.cancel();
            throw unavailable();
          }
          const bytes = await read(reply, maximumEncryptedBytes);
          if (!bytes) throw unavailable();
          const { plaintext } = await compactDecrypt(decoder.decode(bytes), key, {
            keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'],
          });
          saved = JSON.parse(decoder.decode(plaintext));
        }
      } catch {
        throw unavailable();
      }
      if (saved?.rid !== rid || saved.ontology !== ontology || saved.subject !== subject
          || (saved.reader !== undefined && (!reader?.clientId || saved.reader?.issuer !== reader.issuer
            || saved.reader?.clientId !== reader.clientId))
          || !Number.isFinite(saved.expiresAt) || saved.expiresAt <= at) {
        throw objectSetNotFound(rid);
      }
      return saved.reader && projectClientBound ? projectClientBound(saved.definition) : saved.definition;
    },
  };
}
