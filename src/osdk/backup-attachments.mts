import { createHash } from 'node:crypto';
import { chmodSync, closeSync, constants, copyFileSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { attachmentCardinality, isAttachmentRid, rowAttachmentRids } from './attachment-values.mts';
import { localAttachmentDirectory, readLocalAttachment, type LocalAttachment } from './local-attachments.mts';
import type { FileDigest } from './backup.mts';
import type { OntologyStore } from './store.mts';

const FILES = ['attachment.json', 'content'] as const;
export type AttachmentBackup = Record<(typeof FILES)[number], FileDigest>;

export function collectAttachmentRids(store: OntologyStore, rids: Set<string>): void {
  for (const type of Object.values(store.model.objectTypes)) {
    if (!Object.values(type.properties).some(({ dataType }) => attachmentCardinality(dataType))) continue;
    for (const row of store.all(type.apiName)) {
      for (const rid of rowAttachmentRids(type, row)) rids.add(rid);
    }
  }
}

function fileDigest(path: string): FileDigest {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  let bytes = 0;
  const buffer = Buffer.allocUnsafe(256 * 1024);
  const hash = createHash('sha256');
  try {
    for (;;) {
      const count = readSync(fd, buffer, 0, buffer.length, null);
      if (!count) break;
      hash.update(buffer.subarray(0, count));
      bytes += count;
    }
  } finally {
    closeSync(fd);
  }
  return { bytes, sha256: hash.digest('hex') };
}

function equalDigest(actual: FileDigest, expected: FileDigest | undefined): boolean {
  return expected !== undefined && actual.bytes === expected.bytes && actual.sha256 === expected.sha256;
}

function archiveMetadata({ rid, filename, mediaType, size }: LocalAttachment): string {
  return JSON.stringify({ rid, filename, mediaType, size, linked: true, expiresAt: 0 }) + '\n';
}

function digestAttachment(directory: string): AttachmentBackup {
  return { 'attachment.json': fileDigest(join(directory, 'attachment.json')), content: fileDigest(join(directory, 'content')) };
}

export function statIfPresent(path: string) {
  try { return lstatSync(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return undefined;
  }
}

function needDirectory(path: string): void {
  if (!lstatSync(path).isDirectory()) throw new Error('OSDK attachment path is not a directory');
}

function copyPrivateFile(source: string, target: string): void {
  if (!lstatSync(source).isFile()) throw new Error('OSDK attachment path is not a regular file');
  copyFileSync(source, target, constants.COPYFILE_EXCL);
  chmodSync(target, 0o600);
}

export function captureAttachments(dataDir: string, staging: string, rids: ReadonlySet<string>): Record<string, AttachmentBackup> {
  const source = localAttachmentDirectory(dataDir);
  const target = localAttachmentDirectory(staging);
  needDirectory(source);
  mkdirSync(target, { mode: 0o700 });
  return Object.fromEntries([...rids].sort().map(rid => {
    const from = join(source, rid);
    const file = readLocalAttachment(from, rid);
    const to = join(target, rid);
    mkdirSync(to, { mode: 0o700 });
    copyPrivateFile(join(from, 'content'), join(to, 'content'));
    writeFileSync(join(to, 'attachment.json'), archiveMetadata(file), { mode: 0o600, flag: 'wx' });
    const digest = digestAttachment(to);
    if (digest.content.bytes !== file.size) throw new Error(`OSDK attachment size changed while backing up ${rid}`);
    return [rid, digest];
  }));
}

export function verifyAttachments(directory: string, entries: Record<string, AttachmentBackup>, rids: ReadonlySet<string>): void {
  const root = localAttachmentDirectory(directory);
  const names = Object.keys(entries);
  if (names.length !== rids.size || !names.every(rid => isAttachmentRid(rid) && rids.has(rid))) {
    throw new Error('OSDK attachment manifest does not match the replayed references');
  }
  needDirectory(root);
  const stored = readdirSync(root);
  if (stored.length !== rids.size || !stored.every(rid => rids.has(rid))) {
    throw new Error('OSDK backup attachment directory does not match the manifest');
  }
  for (const rid of names) {
    const path = join(root, rid);
    const file = readLocalAttachment(path, rid);
    if (readdirSync(path).sort().join(',') !== FILES.join(',') ||
        readFileSync(join(path, 'attachment.json'), 'utf8') !== archiveMetadata(file)) {
      throw new Error(`Invalid committed metadata for OSDK attachment ${rid}`);
    }
    const actual = digestAttachment(path);
    if (!FILES.every(name => equalDigest(actual[name], entries[rid]?.[name]))) {
      throw new Error(`OSDK attachment ${rid} sha256 or size does not match the manifest`);
    }
  }
}

export function copyAttachments(from: string, to: string, rids: Iterable<string>): void {
  const source = localAttachmentDirectory(from);
  const target = localAttachmentDirectory(to);
  needDirectory(source);
  mkdirSync(target, { mode: 0o700 });
  for (const rid of rids) {
    const fromDir = join(source, rid);
    needDirectory(fromDir);
    const toDir = join(target, rid);
    mkdirSync(toDir, { mode: 0o700 });
    for (const name of FILES) copyPrivateFile(join(fromDir, name), join(toDir, name));
  }
}

export function planRestoreAttachments(staging: string, dataDir: string, entries: Record<string, AttachmentBackup>): string[] {
  const source = localAttachmentDirectory(staging);
  const target = localAttachmentDirectory(dataDir);
  const existingRoot = statIfPresent(target);
  if (existingRoot && !existingRoot.isDirectory()) throw new Error('OSDK attachment destination is not a directory');
  return Object.keys(entries).filter(rid => {
    const destination = join(target, rid);
    if (!existingRoot || !statIfPresent(destination)) return true;
    const current = readLocalAttachment(destination, rid);
    const archived = readLocalAttachment(join(source, rid), rid);
    if (archiveMetadata(current) !== archiveMetadata(archived)
        || !equalDigest(fileDigest(join(destination, 'content')), entries[rid].content)) {
      throw new Error(`OSDK attachment RID conflict: ${rid}`);
    }
    return false;
  });
}
