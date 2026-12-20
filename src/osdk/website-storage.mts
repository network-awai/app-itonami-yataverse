import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { StoreError } from './store.mts';
import { websiteStateLimit, websiteUnavailable, type WebsiteState, type WebsiteStore } from './website-versions.mts';

// The coordinator stores opaque authenticated envelopes. The local full
// server uses the same atomic insert/update in its own private data directory.
export function websiteRows(db: DatabaseSync) {
  db.exec('CREATE TABLE IF NOT EXISTS website_revisions (owner TEXT PRIMARY KEY, revision TEXT NOT NULL, envelope TEXT NOT NULL)');
  const get = db.prepare('SELECT revision, envelope FROM website_revisions WHERE owner=?');
  const insert = db.prepare('INSERT INTO website_revisions VALUES (?,?,?) ON CONFLICT(owner) DO NOTHING');
  const replace = db.prepare('UPDATE website_revisions SET revision=?, envelope=? WHERE owner=? AND revision=?');
  return {
    get(owner: string) {
      return get.get(owner) as { revision: string; envelope: string } | undefined;
    },
    save(owner: string, previous: string | null, envelope: string) {
      const revision = randomUUID();
      const result = previous === null
        ? insert.run(owner, revision, envelope) : replace.run(revision, envelope, owner, previous);
      return Number(result.changes) === 1;
    },
  };
}

export function localWebsites<S = WebsiteState>(directory?: string): WebsiteStore<S> {
  if (!directory) throw websiteUnavailable();
  const path = join(directory, 'website-revisions');
  async function access<T>(fn: (rows: ReturnType<typeof websiteRows>) => T) {
    try {
      mkdirSync(path, { recursive: true, mode: 0o700 });
      const stat = lstatSync(path);
      if (!stat.isDirectory() || (stat.mode & 0o077)) throw websiteUnavailable();
      // Loading node:sqlite at server import time emits a Node 22 warning on
      // stderr, breaking the SQL comparison CLI's JSON-only error contract.
      const { DatabaseSync } = await import('node:sqlite');
      const db = new DatabaseSync(join(path, 'state.sqlite'));
      try {
        db.exec('PRAGMA busy_timeout=5000');
        return fn(websiteRows(db));
      } finally { db.close(); }
    } catch { throw websiteUnavailable(); }
  }
  return {
    async get(id) {
      return access(rows => {
        const row = rows.get(id);
        return row && { revision: row.revision, state: JSON.parse(row.envelope) };
      });
    },
    async save(id, revision, state) {
      const payload = JSON.stringify(state);
      if (Buffer.byteLength(payload) > websiteStateLimit) {
        throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'WebsiteStorageLimitExceeded');
      }
      return access(rows => rows.save(id, revision, payload));
    },
  };
}
