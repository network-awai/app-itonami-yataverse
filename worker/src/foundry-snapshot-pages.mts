import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { base64url, CompactEncrypt, compactDecrypt } from 'jose';
import {
  MAX_SNAPSHOT_PAGE_BYTES, staleSnapshot, type PageSnapshot, type PageSnapshotStore,
} from '../../src/osdk/object-set-snapshot.mts';
import { FOUNDRY_SNAPSHOT_LIMITS } from '../../src/osdk/snapshot-limits.mts';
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
// Streamed CAR rows repeat two wire identity keys on every object. Count
// only those ASCII names separately, up to one additional record per cursor.
// Charge all property values and index digits. For secured fields, bound
// repeated security metadata separately on compressed records. A generated RID
// may be encoded once per segment on overflow. Pages and segments are
// bounded using full wire rows, including RIDs, even in that case.
const baseExpandedBytes = 2 * MAX_CAR_PAGE_RESULT_BYTES;
function projectionLimit(verifiedBytes = 0) {
  if (!Number.isSafeInteger(verifiedBytes) || verifiedBytes < 0
      || verifiedBytes > FOUNDRY_SNAPSHOT_LIMITS.objectPayload.factFrames.maxBytes) throw staleSnapshot();
  return Math.max(baseExpandedBytes, verifiedBytes);
}
function identityNameBytes(row: Part['data'][number]) {
  const present = (name: string) => Object.prototype.propertyIsEnumerable.call(row, name) && row[name] != null;
  if (present('__apiName') && present('__primaryKey')) return '__apiName'.length + '__primaryKey'.length;
  if (present('$apiName') && present('$primaryKey')) return '$apiName'.length + '$primaryKey'.length;
  return 0;
}

const packedPartType = 'yataverse.snapshot-page.part.deflate.v1';
const manifestType = 'yataverse.snapshot-page.manifest.v1';
const partType = 'yataverse.snapshot-page.part.v1';
const fragmentType = 'yataverse.snapshot-page.fragment.v1';
const packedFragmentType = 'yataverse.snapshot-page.fragment.deflate.v1';
const fragmentBytes = MAX_SNAPSHOT_PAGE_BYTES - 1024;
type Manifest = PageSnapshot & { ends: number[]; fragments?: Record<number, number> };

// Store the identity inside the authenticated payload, not in a public
// header. A fragment from a different row, cursor or position cannot match.
function fragmentPrefix(entry: PageSnapshot, start: number, index: number, length: number) {
  const prefix = encoder.encode(JSON.stringify([entry.id, entry.nonce, start, index, length]) + '\n');
  if (prefix.length >= MAX_SNAPSHOT_PAGE_BYTES - fragmentBytes) throw staleSnapshot();
  return prefix;
}
type Part = Pick<PageSnapshot, 'id' | 'nonce'> & { start: number; data: PageSnapshot['result']['data'] };

// Only when plain cursor segments exhaust the aggregate budget, store a
// common generated RID prefix once per segment. The complete wire row
// still determines page and segment sizes. Older records remain readable.
const ridPartType = 'yataverse.snapshot-page.part.rid.deflate.v1';
const ridStem = 'ri.phonograph2-objects.yataverse.object.';
// Permit at most three records of net expansion across a cursor for
// reconstructed IDs. No extra space for input properties or stored bytes.
const maxRestoredRidBytes = 3 * MAX_SNAPSHOT_PAGE_BYTES;
type Staged = { suffix: string; bytes: Uint8Array; typ: string };

function ridSuffix(key: unknown) {
  if (typeof key === 'string' && key.length > 1024) return;
  if (typeof key !== 'string' && typeof key !== 'number' && typeof key !== 'boolean') return;
  return encodeURIComponent(JSON.stringify(key));
}

// A marked projection repeats this JSON syntax once per secured value.
// Charge the value and the decimal index in full. Only the wrapper syntax and
// secured title field name can use the four-record metadata allowance.
// Their combined credit cannot exceed actual deflate savings.
const wrapperBytes = JSON.stringify({ value: 0, propertySecurityIndex: 0 }).length - 2;
const maxSecurityMetadataBytes = 4 * MAX_SNAPSHOT_PAGE_BYTES;
function markedOverhead(rows: Part['data'], securityCount: number) {
  function secured(value: unknown) {
    return value !== null && typeof value === 'object' && 'value' in value
      && 'propertySecurityIndex' in value && Object.keys(value).length === 2
      && typeof value.propertySecurityIndex === 'number' && Number.isSafeInteger(value.propertySecurityIndex)
      && value.propertySecurityIndex >= 0 && value.propertySecurityIndex < securityCount;
  }
  let syntax = 0, rids = 0;
  for (const row of rows) {
    if (!secured(row.__primaryKey)) continue;
    // identityNameBytes accounts for __apiName and __primaryKey only.
    if (secured(row.__title)) syntax += '__title'.length;
    for (const value of Object.values(row)) {
      if (Array.isArray(value)) {
        for (const element of value) if (secured(element)) syntax += wrapperBytes;
      } else if (secured(value)) syntax += wrapperBytes;
    }
    const suffix = ridSuffix(row.__primaryKey.value);
    if (!suffix || typeof row.__apiName !== 'string' || typeof row.__rid !== 'string') continue;
    const prefix = row.__rid.slice(0, -suffix.length);
    if (prefix.length <= 512 && prefix.startsWith(ridStem) && prefix.endsWith('.' + row.__apiName + '.')
        && row.__rid === prefix + suffix) {
      rids += Buffer.byteLength(JSON.stringify({ __rid: row.__rid })) - 1;
    }
  }
  return { syntax, rids };
}

function compactPart(part: Staged, securityCount: number, verifiedSource: boolean) {
  if (part.typ !== packedPartType && part.typ !== partType) return;
  const raw = part.typ === packedPartType
    ? inflateRawSync(part.bytes, { maxOutputLength: MAX_SNAPSHOT_PAGE_BYTES }) : part.bytes;
  const record: Part = JSON.parse(decoder.decode(raw));
  // Already deflated records preserve the exact marked row, including the
  // original index and RID. Do not change their encoding or charge twice.
  if (securityCount && part.typ === packedPartType) {
    const marked = markedOverhead(record.data, securityCount);
    if (marked.syntax) return { marked, saved: raw.length - part.bytes.length };
  }
  const first = record.data[0];
  if (!first || typeof first.__apiName !== 'string' || typeof first.__rid !== 'string' || !first.__rid.startsWith(ridStem)) return;
  const suffix = ridSuffix(first.__primaryKey);
  if (!suffix || !first.__rid.endsWith(suffix)) return;
  const prefix = first.__rid.slice(0, -suffix.length);
  if (prefix.length > 512 || !prefix.endsWith('.' + first.__apiName + '.')) return;
  const position = Object.keys(first).indexOf('__rid');
  for (const row of record.data) {
    const key = ridSuffix(row.__primaryKey);
    if (!key || row.__apiName !== first.__apiName || row.__rid !== prefix + key) return;
    if (Object.keys(row)[position] !== '__rid') return;
    delete row.__rid;
  }
  const compact = encoder.encode(JSON.stringify({ ...record, prefix, position }));
  if (compact.length >= raw.length) return;
  // With a verified source size, prefer the legacy representation if its
  // real deflate savings already cover the measured RID reduction. Keeping
  // this payload unchanged also preserves the field order on older readers.
  const saved = raw.length - compact.length;
  if (verifiedSource && part.typ === packedPartType && part.bytes.length <= compact.length) {
    return { bytes: part.bytes, saved, typ: part.typ };
  }
  const bytes = deflateRawSync(compact, { level: 1 });
  if (bytes.length > part.bytes.length) return;
  return { bytes, saved, typ: ridPartType };
}

function restoreRids(raw: Uint8Array) {
  const { prefix, position, ...part }: Part & { prefix: string; position: number } = JSON.parse(decoder.decode(raw));
  if (!Number.isSafeInteger(position) || position < 0 || typeof prefix !== 'string' || prefix.length > 512 || !prefix.startsWith(ridStem)
    || !Array.isArray(part.data) || !part.data.length) throw unavailable();
  let size = Buffer.byteLength(JSON.stringify(part));
  for (const [index, row] of part.data.entries()) {
    const suffix = ridSuffix(row.__primaryKey);
    if (!suffix || Object.hasOwn(row, '__rid') || typeof row.__apiName !== 'string'
        || !prefix.endsWith('.' + row.__apiName + '.')) throw unavailable();
    const rid = prefix + suffix;
    size += Buffer.byteLength(JSON.stringify({ __rid: rid })) - 1;
    if (size >= MAX_SNAPSHOT_PAGE_BYTES) throw unavailable();
    const fields = Object.entries(row);
    if (position > fields.length) throw unavailable();
    fields.splice(position, 0, ['__rid', rid]);
    part.data[index] = Object.fromEntries(fields);
  }
  return part;
}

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
      if (protectedHeader.typ === fragmentType || protectedHeader.typ === packedFragmentType) {
        const raw = protectedHeader.typ === packedFragmentType
          ? inflateRawSync(plaintext, { maxOutputLength: MAX_SNAPSHOT_PAGE_BYTES }) : plaintext;
        if (raw.length >= MAX_SNAPSHOT_PAGE_BYTES) throw unavailable();
        return { typ: fragmentType, record: raw };
      }
      if (protectedHeader.typ === ridPartType) {
        const raw = inflateRawSync(plaintext, { maxOutputLength: MAX_SNAPSHOT_PAGE_BYTES });
        if (raw.length >= MAX_SNAPSHOT_PAGE_BYTES) throw unavailable();
        return { typ: partType, record: restoreRids(raw) };
      }
      if (protectedHeader.typ === packedPartType) {
        const raw = inflateRawSync(plaintext, { maxOutputLength: MAX_SNAPSHOT_PAGE_BYTES });
        if (raw.length >= MAX_SNAPSHOT_PAGE_BYTES) throw unavailable();
        return { typ: partType, record: JSON.parse(decoder.decode(raw)) };
      }
      return { typ: protectedHeader.typ, record: JSON.parse(decoder.decode(plaintext)) };
    } catch {
      throw unavailable();
    }
  }

  async function readLargeRow(path: string, entry: PageSnapshot, start: number, length: number) {
    const json = new Uint8Array(length);
    for (let offset = 0, i = 0; offset < length; offset += fragmentBytes, i++) {
      const piece = await get(`${path}/${start}.${i}`);
      if (!piece) throw staleSnapshot();
      const prefix = fragmentPrefix(entry, start, i, length);
      const size = Math.min(fragmentBytes, length - offset);
      if (piece.typ !== fragmentType || !(piece.record instanceof Uint8Array)
          || piece.record.length !== prefix.length + size
          || !prefix.every((byte, j) => byte === piece.record[j])) throw unavailable();
      json.set(piece.record.subarray(prefix.length), offset);
    }
    try {
      return JSON.parse(decoder.decode(json));
    } catch {
      throw unavailable();
    }
  }

  return {
    async saveProjected(entry, source, firstEnd) {
      // Stage bounded segments before charging or writing anything. Retain
      // only the requested first page as objects, never the full projection.
      const path = `pages/${entry.id}`;
      if (!Number.isSafeInteger(firstEnd) || firstEnd < 1 || firstEnd > source.length || entry.result.data.length) {
        throw staleSnapshot();
      }
      const first: Part['data'] = [];
      const parts: Staged[] = [];
      const fragments: Record<number, number> = {};
      const ends: number[] = [];
      const capacity = MAX_SNAPSHOT_PAGE_BYTES - 1024;
      let start = 0, count = 0, used = 0, expanded = 0, stored = 0;
      let pageBytes = 0, identityBytes = 0;
      let nextPart = 0, restored = 0, securityBytes = 0;
      const securities = entry.result.propertySecurities;
      // Only an already verified, larger object source can extend this
      // aggregate. Stored, per-row, per-page and per-record limits stay fixed.
      const maxExpanded = projectionLimit(source.verifiedFactBytes);
      let rows: Part['data'] = [];
      function stage(suffix: string, raw: Uint8Array, plainType: string, compressedType: string) {
        if (raw.length >= MAX_SNAPSHOT_PAGE_BYTES) throw staleSnapshot();
        const compressed = deflateRawSync(raw, { level: 1 });
        const packed = compressed.length < raw.length;
        const bytes = packed ? compressed : raw;
        stored += bytes.length;
        if (stored > MAX_CAR_PAGE_RESULT_BYTES) throw staleSnapshot();
        parts.push({ suffix, bytes, typ: packed ? compressedType : plainType });
      }
      function flush() {
        if (!rows.length) return;
        const raw = encoder.encode(JSON.stringify({ id: entry.id, nonce: entry.nonce, start, data: rows }));
        stage(String(start), raw, partType, packedPartType);
        ends.push(count);
        start = count;
        rows = [];
        used = 0;
      }
      function checkBudget(pending: number) {
        while (expanded - identityBytes - pending > maxExpanded) {
          // Retry each completed segment at most once, never reread source
          // rows, and never credit more than actually removed from the segment JSON.
          if (nextPart >= parts.length) throw staleSnapshot();
          const part = parts[nextPart++];
          const packed = compactPart(part, Array.isArray(securities) ? securities.length : 0, !!source.verifiedFactBytes);
          if (!packed) continue;
          if (packed.marked) {
            const syntax = Math.min(packed.marked.syntax, maxSecurityMetadataBytes - securityBytes, packed.saved);
            const rids = Math.min(packed.marked.rids, maxRestoredRidBytes - restored, packed.saved - syntax);
            securityBytes += syntax;
            restored += rids;
            expanded -= syntax + rids;
            continue;
          }
          restored += packed.saved;
          if (restored > maxRestoredRidBytes) throw staleSnapshot();
          stored += packed.bytes.length - part.bytes.length;
          part.bytes = packed.bytes;
          part.typ = packed.typ;
          expanded -= packed.saved;
        }
      }
      for (const row of source.rows) {
        const json = JSON.stringify(row);
        const size = Buffer.byteLength(json) + 1;
        expanded += size;
        identityBytes = Math.min(MAX_SNAPSHOT_PAGE_BYTES, identityBytes + identityNameBytes(row));
        if (size > MAX_CAR_PAGE_RESULT_BYTES || count >= source.length) throw staleSnapshot();
        // A marked or wide segment must finish compressing before its savings
        // are known. Settle all pending bytes before any durable write.
        const pending = used + (size <= capacity ? size : 0);
        checkBudget(maxExpanded > baseExpandedBytes || (Array.isArray(securities) && securities.length) ? pending : 0);
        // Only a contiguous prefix can be returned. A small row after an
        // omitted wide row belongs to a later page too.
        if (count === first.length && count < firstEnd && pageBytes + size <= MAX_CAR_PAGE_RESULT_BYTES) {
          pageBytes += size;
          first.push(row);
        }
        if (used + size > capacity) flush();
        if (size > capacity) {
          const raw = encoder.encode(json);
          fragments[start] = raw.length;
          for (let offset = 0, i = 0; offset < raw.length; offset += fragmentBytes, i++) {
            const prefix = fragmentPrefix(entry, start, i, raw.length);
            const piece = raw.subarray(offset, offset + fragmentBytes);
            stage(`${start}.${i}`, Buffer.concat([prefix, piece]), fragmentType, packedFragmentType);
          }
          ends.push(++count);
          start = count;
          continue;
        }
        rows.push(row);
        used += size;
        count++;
      }
      if (count !== source.length || first.length === count) throw staleSnapshot();
      // Security metadata may grow as the projection runs. Freeze it only now.
      if (!parts.length && Buffer.byteLength(JSON.stringify(entry)) + used - 1 <= MAX_SNAPSHOT_PAGE_BYTES) {
        const full = { ...entry, result: { ...entry.result, data: rows } };
        await put(path, encoder.encode(JSON.stringify(full)), contentType);
        return first;
      }
      flush();
      checkBudget(0);
      const manifest = encoder.encode(JSON.stringify({
        ...entry, ends, ...(Object.keys(fragments).length ? { fragments } : {}),
      }));
      if (manifest.length > MAX_SNAPSHOT_PAGE_BYTES || stored + manifest.length > MAX_CAR_PAGE_RESULT_BYTES) {
        throw staleSnapshot();
      }
      for (const part of parts) await put(`${path}/${part.suffix}`, part.bytes, part.typ);
      await put(path, manifest, manifestType);
      return first;
    },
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
      const { ends, fragments, ...entry } = stored.record as Manifest;
      return {
        ...entry,
        segments: {
          length: ends[ends.length - 1],
          async read(offset, end) {
            const rows: Part['data'] = [];
            let start = 0, pageBytes = 0;
            for (const stop of ends) {
              if (start >= end) break;
              if (stop > offset) {
                const length = fragments?.[start];
                if (length !== undefined) {
                  if (!Number.isSafeInteger(length) || length < fragmentBytes
                      || length >= MAX_CAR_PAGE_RESULT_BYTES || stop !== start + 1) throw unavailable();
                  pageBytes += length + 1;
                  if (pageBytes > MAX_CAR_PAGE_RESULT_BYTES) return rows;
                  rows.push(await readLargeRow(path, entry, start, length));
                  start = stop;
                  continue;
                }
                const segment = await get(`${path}/${start}`);
                if (!segment) throw staleSnapshot();
                const part = segment.record as Part;
                if (segment.typ !== partType || part.id !== id || part.nonce !== entry.nonce
                    || part.start !== start || !Array.isArray(part.data) || part.data.length !== stop - start) {
                  throw unavailable();
                }
                for (let i = Math.max(offset, start); i < Math.min(stop, end); i++) {
                  const row = part.data[i - start];
                  pageBytes += Buffer.byteLength(JSON.stringify(row)) + 1;
                  if (pageBytes > MAX_CAR_PAGE_RESULT_BYTES) return rows;
                  rows.push(row);
                }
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
