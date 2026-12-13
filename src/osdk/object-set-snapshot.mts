import { createHash, randomUUID } from 'node:crypto';
import { continuationToken, pageRange } from './query.mts';
import { remapPropertySecurities } from './property-security.mts';
import { StoreError } from './store.mts';

type Json = Record<string, any>;
// A single pass over the original, authorized view. Never serialize the iterator.
export const snapshotProjection = Symbol('snapshotProjection');
export type SnapshotProjection = {
  length: number;
  rows: Iterable<Json>;
  /** Internal verified source size, never taken from a page request. */
  verifiedFactBytes?: number;
};
type SnapshotResult = Json & { data: Json[]; [snapshotProjection]?: SnapshotProjection };
export type PageSnapshot = {
  id: string;
  nonce: string;
  requestKey: string;
  expiresAt: number;
  cids: string[];
  result: SnapshotResult;
};
type StoredSnapshot = PageSnapshot & {
  segments?: { length: number; read(start: number, end: number): Promise<Json[]> };
};
export type PageSnapshotStore = {
  get: (id: string) => Promise<StoredSnapshot | undefined>;
  save: (entry: PageSnapshot) => Promise<void>;
  saveProjected?: (entry: PageSnapshot, source: SnapshotProjection, firstEnd: number) => Promise<Json[]>;
};
type SnapshotOptions = {
  body: Json;
  scope: readonly unknown[];
  now: () => number;
  store: PageSnapshotStore;
  materialize: () => Promise<{ result: SnapshotResult; cids: string[] }> | { result: SnapshotResult; cids: string[] };
  authorize?: (cids: string[]) => Promise<void>;
};

const snapshotToken = /^ys1\.([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.(y1\.\d{1,9}\.[\w-]{32})$/;
export const SNAPSHOT_PAGE_TTL_MS = 10 * 60 * 1000;
export const MAX_SNAPSHOT_PAGE_BYTES = 4 * 1024 * 1024;
const MAX_LOCAL_PAGE_BYTES = 8 * MAX_SNAPSHOT_PAGE_BYTES;
const MAX_LOCAL_PAGES = 128;

export function staleSnapshot() {
  return new StoreError(409, 'CONFLICT', 'ConsistentSnapshotError');
}

export function projectSnapshotRows<T>(items: Iterable<T>, project: (item: T) => Json, bounded: boolean, maximum = MAX_SNAPSHOT_PAGE_BYTES): Json[] {
  let bytes = 0;
  return Array.from(items, item => {
    const row = project(item);
    if (bounded && (bytes += Buffer.byteLength(JSON.stringify(row)) + 1) > maximum) {
      throw staleSnapshot();
    }
    return row;
  });
}

export function wantsSnapshotPage(body: Json): boolean {
  if (body.snapshot !== undefined && typeof body.snapshot !== 'boolean') {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidSnapshotOption');
  }
  return body.snapshot === true || (typeof body.pageToken === 'string' && body.pageToken.startsWith('ys1.'));
}

export function pageRequestKey(scope: readonly unknown[], body: Json): string {
  const { pageToken, snapshot, ...query } = body;
  const canonical = JSON.stringify([scope, query], (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  return createHash('sha256').update(canonical).digest('base64url');
}

async function snapshotPage(entry: StoredSnapshot, pageSize: unknown, cursor?: string,
  authorize?: SnapshotOptions['authorize']): Promise<SnapshotResult> {
  const length = entry.segments?.length ?? entry.result.data.length;
  const context = [entry.id, entry.nonce, entry.requestKey];
  const range = pageRange(length, pageSize, cursor, context);
  await authorize?.(entry.cids);
  const data = entry.segments ? await entry.segments.read(range.offset, range.end)
    : entry.result.data.slice(range.offset, range.end);
  const end = range.offset + data.length;
  if (end > range.end || (end < length && !data.length)) throw staleSnapshot();
  const next = end === range.end ? range.nextPageToken : continuationToken(length, end, context);
  const storedSecurities = entry.result.propertySecurities;
  const projected = Array.isArray(storedSecurities) && storedSecurities.length
    ? remapPropertySecurities(data, storedSecurities) : { data };
  return {
    ...entry.result, ...projected,
    ...(next ? { nextPageToken: `ys1.${entry.id}.${next}` } : {}),
  };
}

export async function readSnapshotPage({ body, scope, now, store, materialize, authorize }: SnapshotOptions): Promise<SnapshotResult> {
  const key = pageRequestKey(scope, body);
  if (body.pageToken !== undefined && body.pageToken !== null && body.pageToken !== '') {
    const match = typeof body.pageToken === 'string' && snapshotToken.exec(body.pageToken);
    if (!match || body.snapshot === false) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageToken');
    const [, id, cursor] = match;
    const entry = await store.get(id);
    if (!entry || entry.id !== id || entry.expiresAt <= now()) throw staleSnapshot();
    if (entry.requestKey !== key) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageToken');
    return snapshotPage(entry, body.pageSize, cursor, authorize);
  }
  const { cids, result: { [snapshotProjection]: source, ...result } } = await materialize();
  const entry = {
    id: randomUUID(), nonce: randomUUID(), requestKey: key, expiresAt: now() + SNAPSHOT_PAGE_TTL_MS, cids, result,
  };
  if (source) {
    // Even when the requested count covers the set, the byte limit can
    // require a cursor. The store returns the actual first page.
    const { end } = pageRange(source.length, body.pageSize, undefined, [entry.id, entry.nonce, key]);
    if (!store.saveProjected) throw staleSnapshot();
    const first = await store.saveProjected(entry, source, end);
    if (!first.length || first.length > end || first.length >= source.length || entry.expiresAt <= now()) throw staleSnapshot();
    return snapshotPage({ ...entry, segments: { length: source.length, read: async () => first } }, body.pageSize);
  }
  const response = await snapshotPage(entry, body.pageSize);
  if (response.nextPageToken) await store.save(entry);
  return response;
}

/** Local snapshots last at most the process lifetime. Store wire JSON to detach it from mutable rows. */
export function localSnapshotPages(now = Date.now): PageSnapshotStore {
  const records = new Map<string, { json: string; bytes: number; expiresAt: number }>();
  let used = 0;
  function remove(id: string) {
    const existing = records.get(id);
    if (!existing) return;
    records.delete(id);
    used -= existing.bytes;
  }
  return {
    async get(id) {
      const entry = records.get(id);
      if (!entry) return undefined;
      if (entry.expiresAt > now()) return JSON.parse(entry.json);
      remove(id);
      return undefined;
    },
    async save(entry) {
      const json = JSON.stringify(entry);
      const bytes = Buffer.byteLength(json);
      if (bytes > MAX_SNAPSHOT_PAGE_BYTES) throw staleSnapshot();
      for (const [id, record] of records) {
        if (record.expiresAt > now()) break;
        remove(id);
      }
      while (records.size >= MAX_LOCAL_PAGES || used + bytes > MAX_LOCAL_PAGE_BYTES) {
        remove(records.keys().next().value!);
      }
      records.set(entry.id, { json, bytes, expiresAt: entry.expiresAt });
      used += bytes;
    },
  };
}
