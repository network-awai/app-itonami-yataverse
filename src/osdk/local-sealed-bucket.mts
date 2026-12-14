import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { sealedR2 } from './foundry-r2-envelope.mts';

// The protocol layer encrypts and authenticates each payload before this call.
// No user-controlled path components. Conditional writes are atomic across processes.
export function localSealedBucket(directory: string): NonNullable<Parameters<typeof sealedR2>[0]> {
  async function access<T>(fn: (db: DatabaseSync) => T): Promise<T> {
    if (!directory) throw new Error('Missing storage directory');
    const root = join(directory, 'osdk-envelopes');
    mkdirSync(root, { mode: 0o700, recursive: true });
    const mode = lstatSync(root);
    if (!mode.isDirectory() || (mode.mode & 0o077)) throw new Error('Unsafe storage directory');
    const file = join(root, 'sealed.sqlite');
    const entry = lstatSync(file, { throwIfNoEntry: false });
    if (entry && (!entry.isFile() || entry.nlink !== 1)) throw new Error('Invalid storage file');
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(file);
    try {
      db.exec('PRAGMA busy_timeout=5000');
      db.exec('CREATE TABLE IF NOT EXISTS envelopes (id TEXT PRIMARY KEY, etag TEXT NOT NULL, payload TEXT NOT NULL)');
      return fn(db);
    } finally { db.close(); }
  }
  const id = (key: string) => createHash('sha256').update(key).digest('hex');
  return {
    async get(key) {
      const row = await access(db => db.prepare('SELECT etag,payload FROM envelopes WHERE id=?').get(id(key)));
      if (!row) return null;
      const bytes = new TextEncoder().encode(row.payload as string);
      return { etag: row.etag as string, size: bytes.length, body: new Response(bytes).body! };
    },
    async put(key, payload, { onlyIf }) {
      const etag = randomUUID();
      const saved = await access(db => {
        if ('etagMatches' in onlyIf) {
          return db.prepare('UPDATE envelopes SET etag=?,payload=? WHERE id=? AND etag=?')
            .run(etag, payload, id(key), onlyIf.etagMatches);
        }
        if (onlyIf.etagDoesNotMatch !== '*') throw new Error('Unsupported precondition');
        return db.prepare('INSERT INTO envelopes VALUES (?,?,?) ON CONFLICT(id) DO NOTHING').run(id(key), etag, payload);
      });
      return Number(saved.changes) === 1 ? { etag } : null;
    },
  };
}
