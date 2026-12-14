import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import {
  ATTACHMENT_PENDING_TTL_MS, ATTACHMENT_UPLOAD_LIMIT, isAttachmentReference, isAttachmentRid,
  validAttachmentFilename, validAttachmentMediaType,
} from './attachment-values.mts';
import { isScenarioRid } from './scenario-wire.mts';
import { StoreError } from './store.mts';

const RID_PREFIX = 'ri.attachments.main.attachment.';
export { ATTACHMENT_UPLOAD_LIMIT };
const ORPHAN_TTL = 14 * 24 * ATTACHMENT_PENDING_TTL_MS;

export interface LocalAttachment {
  rid: string;
  filename: string;
  mediaType: string;
  size: number;
  owner?: string;
  expiresAt: number;
  linked?: true;
  orphanedAt?: number;
}

export function localAttachmentDirectory(dataDir: string): string {
  return join(dataDir, '.osdk-attachments');
}

export function readLocalAttachment(directory: string, rid: string): LocalAttachment {
  if (!isAttachmentRid(rid) || !lstatSync(directory).isDirectory()) throw new Error('Invalid local OSDK attachment directory');
  const metadataPath = join(directory, 'attachment.json');
  const metadata = lstatSync(metadataPath);
  if (!metadata.isFile() || metadata.size > 8192) throw new Error('Invalid local OSDK attachment metadata file');
  const file = JSON.parse(readFileSync(metadataPath, 'utf8')) as LocalAttachment;
  const content = lstatSync(join(directory, 'content'));
  if (file?.rid !== rid || !Number.isSafeInteger(file.size) || file.size < 0 || file.size > ATTACHMENT_UPLOAD_LIMIT
      || !validAttachmentFilename(file.filename) || !Number.isFinite(file.expiresAt) || !validAttachmentMediaType(file.mediaType)
      || !content.isFile() || content.size !== file.size) {
    throw new Error('Invalid local OSDK attachment record');
  }
  return file;
}

export function attachmentMissing(rid?: string) {
  return new StoreError(404, 'NOT_FOUND', 'AttachmentNotFound', rid === undefined ? {} : { attachmentRid: rid });
}

export function localAttachmentMetadata(file: LocalAttachment) {
  return { rid: file.rid, filename: file.filename, mediaType: file.mediaType, sizeBytes: String(file.size) };
}

function* savedReferences(value: unknown): Generator<string> {
  const pending = [value];
  while (pending.length) {
    const next = pending.pop();
    if (isAttachmentReference(next)) yield next.rid;
    else if (next && typeof next === 'object') {
      for (const entry of Object.values(next)) pending.push(entry);
    }
  }
}

// A server can be restarted with a subset of its ontologies or a different
// resident profile. Preserve files referenced by those still-saved views.
export function* inactiveAttachmentReferences(dataDir: string, activeIds: ReadonlySet<string>, now: number) {
  for (const child of readdirSync(dataDir, { withFileTypes: true })) {
    if (!child.isDirectory() || child.name.startsWith('.') || activeIds.has(child.name)) continue;
    const dir = join(dataDir, child.name);
    const objects = join(dir, 'objects.json');
    if (!existsSync(objects)) continue;
    yield* savedReferences(JSON.parse(readFileSync(objects, 'utf8')).objects);
    const journal = join(dir, 'edits.jsonl');
    if (!existsSync(journal)) continue;
    const lines = readFileSync(journal, 'utf8').trimEnd().split('\n').filter(line => line.trim());
    for (const [index, line] of lines.entries()) {
      let entry: unknown;
      try { entry = JSON.parse(line); }
      catch (error) {
        if (index === lines.length - 1) break;
        throw error;
      }
      yield* savedReferences(entry);
    }
  }
  for (const profile of ['full', 'resident']) {
    const dir = join(dataDir, '.ontology-scenarios', profile);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.json') || !isScenarioRid(name.slice(0, -5))) continue;
      const saved = JSON.parse(readFileSync(join(dir, name), 'utf8'));
      if (!Number.isFinite(saved.expiresAt)) throw new Error('Invalid saved OSDK Scenario expiry');
      if (saved.expiresAt > now) yield* savedReferences(saved.objects);
    }
  }
}

export class LocalAttachments {
  #root?: string;
  #entries = new Map<string, LocalAttachment>();
  #bodies = new Map<string, Buffer>();
  #inFlight = 0;
  #uploading = new Set<string>();

  constructor(dataDir?: string) {
    if (!dataDir) return;
    this.#root = localAttachmentDirectory(dataDir);
    if (!existsSync(this.#root)) return;
    for (const child of readdirSync(this.#root, { withFileTypes: true })) {
      if (!child.isDirectory()) continue;
      const path = join(this.#root, child.name);
      if (/^\.upload-[A-Za-z0-9]{6}$/.test(child.name)) {
        // The caller holds the data directory's exclusive writer lock.
        rmSync(path, { recursive: true, force: true });
        continue;
      }
      if (!isAttachmentRid(child.name)) continue;
      const file = readLocalAttachment(path, child.name);
      this.#entries.set(file.rid, file);
    }
  }

  async upload(filename: string, contentType: string | undefined, body: AsyncIterable<Buffer>, owner: string, now: () => number,
    requestedRid?: string, referenced?: (rid: string) => boolean) {
    if (!validAttachmentFilename(filename)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidAttachmentFilename');
    }
    const mediaType = contentType?.split(';', 1)[0].trim().toLowerCase() || 'application/octet-stream';
    if (mediaType.length > 127 || !validAttachmentMediaType(mediaType)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidAttachmentMediaType');
    }
    if (this.#inFlight >= 4) throw new StoreError(429, 'RESOURCE_EXHAUSTED', 'TooManyAttachmentUploads');
    const rid = requestedRid ?? RID_PREFIX + randomUUID();
    if (!isAttachmentRid(rid) || rid.length > 255) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidAttachmentRid');
    const checkAvailable = () => {
      if (this.#entries.has(rid) || (this.#root && existsSync(join(this.#root, rid))) || referenced?.(rid)) {
        throw new StoreError(404, 'NOT_FOUND', 'AttachmentRidAlreadyExists', { attachmentRid: rid });
      }
    };
    if (this.#uploading.has(rid)) throw new StoreError(404, 'NOT_FOUND', 'AttachmentRidAlreadyExists', { attachmentRid: rid });
    checkAvailable();
    this.#uploading.add(rid);
    this.#inFlight++;
    let size = 0;
    let staging: string | undefined;
    let fd: number | undefined;
    const chunks: Buffer[] = [];
    try {
      if (this.#root) {
        mkdirSync(this.#root, { recursive: true, mode: 0o700 });
        staging = mkdtempSync(join(this.#root, '.upload-'));
        fd = openSync(join(staging, 'content'), 'wx', 0o600);
      }
      for await (const chunk of body) {
        size += chunk.byteLength;
        if (size > ATTACHMENT_UPLOAD_LIMIT) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'AttachmentTooLarge');
        if (fd === undefined) chunks.push(chunk);
        else {
          let offset = 0;
          while (offset < chunk.length) offset += writeSync(fd, chunk, offset, chunk.length - offset);
        }
      }
      if (fd !== undefined) {
        fsyncSync(fd);
        closeSync(fd);
        fd = undefined;
      }
      // A reference may have appeared while the request body was streaming.
      if (requestedRid) checkAvailable();
      const file = { rid, filename, mediaType, size, owner, expiresAt: now() + ATTACHMENT_PENDING_TTL_MS };
      if (this.#root && staging) {
        writeFileSync(join(staging, 'attachment.json'), JSON.stringify(file), { mode: 0o600, flush: true });
        renameSync(staging, join(this.#root, rid));
        staging = undefined;
      } else this.#bodies.set(rid, Buffer.concat(chunks, size));
      this.#entries.set(rid, file);
      return file;
    } finally {
      this.#uploading.delete(rid);
      this.#inFlight--;
      if (fd !== undefined) closeSync(fd);
      if (staging) rmSync(staging, { recursive: true, force: true });
    }
  }

  get(rid: string) { return this.#entries.get(rid); }
  get size() { return this.#entries.size; }

  pending(file: LocalAttachment, owner: string, now: number): boolean {
    return !file.linked && file.owner === owner && file.expiresAt > now;
  }

  bytes(file: LocalAttachment): Buffer {
    return this.#root ? readFileSync(join(this.#root, file.rid, 'content')) : this.#bodies.get(file.rid)!;
  }

  #save(file: LocalAttachment): void {
    if (this.#root) {
      const output = join(this.#root, file.rid, 'attachment.json');
      const pending = output + '.tmp';
      writeFileSync(pending, JSON.stringify(file), { mode: 0o600, flush: true });
      renameSync(pending, output);
    }
    this.#entries.set(file.rid, file);
  }

  markLinked(rids: Iterable<string>): void {
    for (const rid of rids) {
      const file = this.get(rid);
      if (file && (!file.linked || file.orphanedAt !== undefined)) {
        this.#save({ ...file, linked: true, orphanedAt: undefined });
      }
    }
  }

  sweep(references: ReadonlySet<string>, now: number): void {
    this.markLinked(references);
    for (const file of this.#entries.values()) {
      if (references.has(file.rid)) continue;
      if (file.linked && file.orphanedAt === undefined) {
        this.#save({ ...file, orphanedAt: now });
        continue;
      }
      const expiresAt = file.linked ? file.orphanedAt! + ORPHAN_TTL : file.expiresAt;
      if (expiresAt > now) continue;
      if (this.#root) rmSync(join(this.#root, file.rid), { recursive: true, force: true });
      this.#bodies.delete(file.rid);
      this.#entries.delete(file.rid);
    }
  }
}
