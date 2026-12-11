import { base64url } from 'jose';
import {
  ATTACHMENT_PENDING_TTL_MS, ATTACHMENT_UPLOAD_LIMIT, validAttachmentFilename, validAttachmentMediaType,
} from '../../src/osdk/attachment-values.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { MIB } from './write-limits.mts';

const ridPrefix = 'ri.attachments.main.attachment.';
const uploadRid = /^ri\.attachments\.main\.attachment\.upload-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const chunkSize = 8 * MIB;
const nonceSize = 12;
const overhead = nonceSize + 16;
const maxManifestSize = 16 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

type ByteArray = Uint8Array<ArrayBuffer>;
type PrivateStorage = {
  getPrivateAttachment(key: string): Promise<Response>;
  putPrivateAttachment(key: string, bytes: ByteArray): Promise<Response>;
};
type Owner = { subject: string; clientId?: string };
export type PrivateAttachment = {
  rid: string; ontology: string; owner: Owner; expiresAt: number;
  filename: string; mediaType: string; size: number;
};
type ReadBody = (source: Response, limit: number) => Promise<ByteArray | null>;

const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'AttachmentStorageUnavailable');
const tooLarge = () => new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'AttachmentTooLarge');
export const isPrivateAttachmentRid = (rid: string) => uploadRid.test(rid);
const objectKey = (rid: string, item: string) => `${rid.slice(ridPrefix.length)}/${item}`;

async function seal(key: CryptoKey, context: ByteArray, plaintext: ByteArray): Promise<ByteArray> {
  const nonce = crypto.getRandomValues(new Uint8Array(nonceSize));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: context }, key, plaintext);
  const envelope = new Uint8Array(nonceSize + ciphertext.byteLength);
  envelope.set(nonce);
  envelope.set(new Uint8Array(ciphertext), nonceSize);
  return envelope;
}

async function unseal(key: CryptoKey, context: ByteArray, envelope: ByteArray): Promise<ByteArray> {
  const plaintext = await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: envelope.subarray(0, nonceSize), additionalData: context,
  }, key, envelope.subarray(nonceSize));
  return new Uint8Array(plaintext);
}

export function workerPrivateAttachments(
  openStore: () => PrivateStorage | null, encodedKey: unknown, read: ReadBody,
  ontology: string, owner: Owner, now: () => Date,
) {
  async function configuration() {
    try {
      if (typeof encodedKey === 'string' && /^[A-Za-z0-9_-]{43}$/.test(encodedKey)) {
        const raw = base64url.decode(encodedKey);
        const store = openStore();
        if (store && base64url.encode(raw) === encodedKey) {
          const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
          return { store, key };
        }
      }
    } catch {
      // A misconfigured key or endpoint is unavailable.
    }
    throw unavailable();
  }

  const context = (rid: string, item: string) => encoder.encode(JSON.stringify([ontology, rid, item]));

  return {
    async upload(
      request: Request, filename: string, chargeBytes: (size: number) => Promise<void>,
    ): Promise<PrivateAttachment> {
      if (!validAttachmentFilename(filename)) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidAttachmentFilename');
      const mediaType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() || 'application/octet-stream';
      if (mediaType.length > 127 || !validAttachmentMediaType(mediaType)) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidAttachmentMediaType');
      }
      if (Number(request.headers.get('content-length')) > ATTACHMENT_UPLOAD_LIMIT) throw tooLarge();
      const { store, key } = await configuration();
      const rid = ridPrefix + 'upload-' + crypto.randomUUID();
      const reader = request.body?.getReader();
      let buffer = new Uint8Array(0);
      let buffered = 0;
      let total = 0;
      let chunks = 0;

      async function put(item: string, plaintext: ByteArray) {
        const reply = await store.putPrivateAttachment(objectKey(rid, item), await seal(key, context(rid, item), plaintext));
        await reply.body?.cancel();
        if (!reply.ok) throw unavailable();
      }

      async function flush() {
        await chargeBytes(buffered);
        if (!buffered) return;
        await put(String(chunks++), buffer.subarray(0, buffered));
        buffered = 0;
      }

      try {
        if (reader) {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > ATTACHMENT_UPLOAD_LIMIT) throw tooLarge();
            let offset = 0;
            while (offset < value.byteLength) {
              const count = Math.min(chunkSize - buffered, value.byteLength - offset);
              if (buffered + count > buffer.byteLength) {
                const grown = new Uint8Array(Math.min(chunkSize, Math.max(buffered + count, 2 * buffer.byteLength)));
                grown.set(buffer.subarray(0, buffered));
                buffer = grown;
              }
              buffer.set(value.subarray(offset, offset + count), buffered);
              buffered += count;
              offset += count;
              if (buffered === chunkSize) await flush();
            }
          }
        }
        if (buffered || !total) await flush();
        const file = { rid, ontology, owner, expiresAt: now().getTime() + ATTACHMENT_PENDING_TTL_MS,
          filename, mediaType, size: total };
        const manifest = encoder.encode(JSON.stringify(file));
        if (manifest.byteLength + overhead > maxManifestSize) throw unavailable();
        // A partial upload has no readable manifest.
        await put('manifest', manifest);
        return file;
      } catch (failure) {
        if (reader) await reader.cancel().catch(() => undefined);
        if (failure instanceof StoreError) throw failure;
        throw unavailable();
      } finally {
        reader?.releaseLock();
      }
    },

    async get(rid: string): Promise<PrivateAttachment | undefined> {
      if (!isPrivateAttachmentRid(rid)) return undefined;
      const { store, key } = await configuration();
      try {
        const reply = await store.getPrivateAttachment(objectKey(rid, 'manifest'));
        if (!reply.ok) {
          await reply.body?.cancel();
          if (reply.status === 404) return undefined;
          throw unavailable();
        }
        const payload = await read(reply, maxManifestSize);
        if (!payload) throw unavailable();
        const file: PrivateAttachment = JSON.parse(decoder.decode(await unseal(key, context(rid, 'manifest'), payload)));
        if (file.rid !== rid || file.ontology !== ontology || typeof file.owner?.subject !== 'string'
            || (file.owner.clientId !== undefined && typeof file.owner.clientId !== 'string')
            || !Number.isSafeInteger(file.expiresAt) || !Number.isSafeInteger(file.size) || file.size < 0 || file.size > ATTACHMENT_UPLOAD_LIMIT
            || !validAttachmentFilename(file.filename) || !validAttachmentMediaType(file.mediaType)) throw unavailable();
        return file;
      } catch {
        throw unavailable();
      }
    },

    pendingForCaller(file: PrivateAttachment): boolean {
      return file.owner.subject === owner.subject && file.owner.clientId === owner.clientId && file.expiresAt > now().getTime();
    },

    async content(file: PrivateAttachment): Promise<ReadableStream<ByteArray>> {
      const { store, key } = await configuration();
      let index = 0;
      let remaining = file.size;
      return new ReadableStream({
        async pull(controller) {
          if (!remaining) {
            controller.close();
            return;
          }
          const item = String(index++);
          const size = Math.min(chunkSize, remaining);
          const reply = await store.getPrivateAttachment(objectKey(file.rid, item));
          if (!reply.ok) {
            await reply.body?.cancel();
            throw unavailable();
          }
          const payload = await read(reply, size + overhead);
          if (payload?.byteLength !== size + overhead) throw unavailable();
          const chunk = await unseal(key, context(file.rid, item), payload);
          remaining -= chunk.byteLength;
          controller.enqueue(chunk);
        },
      });
    },
  };
}

export type WorkerPrivateAttachments = ReturnType<typeof workerPrivateAttachments>;
