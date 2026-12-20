// Worker / SQL / OSDK Adapter + `basisCid`-Keyed Secondary Index Cache
// for `yataverse.ontology.snapshot/v2`.
//
// Bridges CARv2 `0x0401` partial-range `snapshot/v2` archives directly into Yataverse's
// `SqlTable` / `ontology-sql.mts` query engine & Cloudflare Worker R2 / HTTP Range reads:
//   - `createHttpRangeReader` (HTTP `Range: bytes=start-end`) & `createR2RangeReader`
//     (Cloudflare R2 `bucket.get(key, { range })`) with exact byte & call instrumentation
//   - `openSnapshotV2SqlTables(source, options)` with Column DAG zone-map predicate
//     pushdown (`[lo, hi)`), column projection pushdown, and Paged CSR link table loading
//   - `BasisCidSecondaryIndexCache`: bounded LRU cache of derived hash & range secondary
//     indexes keyed strictly by immutable `manifestCid` (`basisCid`) — zero stale-index
//     invalidation bugs across commits and branches!
//
// Zero `node:*` imports — strictly runtime-neutral for Node 22/24 and Cloudflare `workerd`.

import type { SqlArrowType } from '../ontology-sql-types.mts';
import type { SqlTable } from '../osdk/sql-object-set-tables.mts';
import {
  AsyncCarV2Reader,
  MemoryRangeReader,
  type AsyncRangeReader,
  type SyncRangeReader,
} from './carv2.mts';
import {
  CidLink,
  ExactF64,
  SnapshotV2Error,
  decodeCanonicalDagCbor,
  type MultihashOptions,
} from './codec.mts';
import { maybeDecompressPageBlock, type PageCompressionOptions } from './page-compression.mts';
import {
  CODE_TO_REL_KIND,
  DEFAULT_ORDERED_MAP_PROFILE,
  REL_KIND_TO_CODE,
  assertOrderedRangeAllowed,
  cborValToDatom,
  compareLexUtf8,
  unpackBoolColumn,
  unpackCidColumn,
  unpackCsrPage,
  unpackF64Column,
  unpackI64Column,
  unpackUtf8Column,
  validateSnapshotV2Manifest,
  type SnapshotV2Manifest,
} from './layouts.mts';
import {
  openPrivateSnapshotV2,
  type PrivateReadStats,
  type PrivateSnapshotV2Manifest,
  type PrivateSnapshotV2Reader,
} from './private-pages.mts';
import {
  DOMAIN_ATTRIBUTE_ARROW_TYPES,
  DOMAIN_ATTRIBUTE_COLUMNS,
  DOMAIN_ATTRIBUTE_COL_SET,
  classToSnakeCaseTableName,
  classToSqlTableName,
  projectDomainAttributes,
  shouldPruneColumnGroup,
  unpackNullableI64Column,
  unpackNullableUtf8Column,
  type DomainAttributeColumnName,
  type RowGroupPruningMetadata,
} from './domain-projection.mts';

// ── Async Range Readers (HTTP Range, Cloudflare R2, Instrumented Wrapper) ────

export interface RangeReadRecord {
  readonly offset: number;
  readonly length: number;
  readonly bytesReturned: number;
}

export class InstrumentedAsyncRangeReader implements AsyncRangeReader {
  private readonly inner: AsyncRangeReader;
  readCalls = 0;
  bytesRead = 0;
  readonly ranges: RangeReadRecord[] = [];

  constructor(source: Uint8Array | SyncRangeReader | AsyncRangeReader) {
    if (source instanceof Uint8Array) {
      this.inner = new MemoryRangeReader(source);
    } else if ('readRange' in source && typeof source.readRange === 'function') {
      this.inner = source;
    } else {
      const sync = source as SyncRangeReader;
      this.inner = {
        get size(): number {
          return sync.size;
        },
        async readRange(offset: number, length: number): Promise<Uint8Array> {
          return sync.readRangeSync(offset, length);
        },
      };
    }
  }

  get size(): number {
    return this.inner.size;
  }

  resetStats(): void {
    this.readCalls = 0;
    this.bytesRead = 0;
    this.ranges.length = 0;
  }

  async readRange(offset: number, length: number): Promise<Uint8Array> {
    const out = await this.inner.readRange(offset, length);
    this.readCalls += 1;
    this.bytesRead += out.length;
    this.ranges.push({ offset, length, bytesReturned: out.length });
    return out;
  }
}

export interface HttpRangeFetchLikeResponse {
  readonly ok: boolean;
  readonly status: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type HttpRangeFetchFn = (
  input: string,
  init?: { headers?: Record<string, string> },
) => Promise<HttpRangeFetchLikeResponse>;

export interface HttpRangeReaderOptions {
  readonly url: string;
  readonly size: number;
  readonly fetchFn?: HttpRangeFetchFn;
  readonly headers?: Record<string, string>;
}

/** HTTP `Range: bytes=start-end` `AsyncRangeReader` compatible with Cloudflare Workers & Node fetch. */
export function createHttpRangeReader(options: HttpRangeReaderOptions): InstrumentedAsyncRangeReader {
  const fetchFn: HttpRangeFetchFn =
    options.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
  const baseHeaders = options.headers ?? {};

  const reader: AsyncRangeReader = {
    get size(): number {
      return options.size;
    },
    async readRange(offset: number, length: number): Promise<Uint8Array> {
      if (offset < 0 || length < 0 || offset > options.size) {
        throw new SnapshotV2Error(':car/range-out-of-bounds', `HTTP range [${offset}, +${length}) exceeds ${options.size}`);
      }
      if (length === 0) return new Uint8Array(0);
      const endInclusive = Math.min(options.size - 1, offset + length - 1);
      const res = await fetchFn(options.url, {
        headers: {
          ...baseHeaders,
          Range: `bytes=${offset}-${endInclusive}`,
        },
      });
      if (!res.ok && res.status !== 206) {
        throw new SnapshotV2Error(':car/http-range-failed', `HTTP Range request failed with status ${res.status}`);
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      const expected = endInclusive - offset + 1;
      if (res.status === 200 && bytes.length >= offset + expected) {
        return bytes.subarray(offset, offset + expected);
      }
      return bytes;
    },
  };
  return new InstrumentedAsyncRangeReader(reader);
}

/** Minimal structural shape of a Cloudflare Workers R2Bucket binding. */
export interface R2BucketLike {
  get(
    key: string,
    options?: { range?: { offset: number; length: number } },
  ): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
}

export interface R2RangeReaderOptions {
  readonly bucket: R2BucketLike;
  readonly key: string;
  readonly size: number;
}

/** Cloudflare R2 `bucket.get(key, { range: { offset, length } })` `AsyncRangeReader`. */
export function createR2RangeReader(options: R2RangeReaderOptions): InstrumentedAsyncRangeReader {
  const reader: AsyncRangeReader = {
    get size(): number {
      return options.size;
    },
    async readRange(offset: number, length: number): Promise<Uint8Array> {
      if (offset < 0 || length < 0 || offset > options.size) {
        throw new SnapshotV2Error(':car/range-out-of-bounds', `R2 range [${offset}, +${length}) exceeds ${options.size}`);
      }
      if (length === 0) return new Uint8Array(0);
      const clampedLen = Math.min(length, options.size - offset);
      const obj = await options.bucket.get(options.key, { range: { offset, length: clampedLen } });
      if (!obj) {
        throw new SnapshotV2Error(':block/missing', `R2 object not found: ${options.key}`);
      }
      return new Uint8Array(await obj.arrayBuffer());
    },
  };
  return new InstrumentedAsyncRangeReader(reader);
}

// ── basisCid-Keyed Immutable Secondary Index Cache (Bounded LRU) ─────────────

export interface BasisSecondaryHashIndex {
  readonly kind: 'hash';
  readonly basisCid: string;
  readonly tableName: string;
  readonly column: string;
  readonly buckets: ReadonlyMap<string, readonly Record<string, unknown>[]>;
}

export interface BasisSecondaryRangeEntry {
  readonly key: bigint | number | string | boolean;
  readonly row: Record<string, unknown>;
}

export interface BasisSecondaryRangeIndex {
  readonly kind: 'range';
  readonly basisCid: string;
  readonly tableName: string;
  readonly column: string;
  readonly sorted: readonly BasisSecondaryRangeEntry[];
}

export interface BasisIndexCacheStats {
  readonly entries: number;
  readonly maxEntries: number;
  readonly hits: number;
  readonly misses: number;
  readonly evictions: number;
}

function hashValueKey(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'bigint') return `i:${v.toString()}`;
  if (typeof v === 'number') return `n:${Object.is(v, -0) ? '0' : String(v)}`;
  if (typeof v === 'boolean') return v ? 'b:1' : 'b:0';
  if (typeof v === 'string') return `s:${v}`;
  return `j:${JSON.stringify(v)}`;
}

function compareIndexKeys(a: bigint | number | string | boolean, b: bigint | number | string | boolean): number {
  if (a === b) return 0;
  if (typeof a === 'bigint' && typeof b === 'bigint') return a < b ? -1 : 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if ((typeof a === 'bigint' || typeof a === 'number') && (typeof b === 'bigint' || typeof b === 'number')) {
    const ba = typeof a === 'bigint' ? a : BigInt(Math.trunc(a));
    const bb = typeof b === 'bigint' ? b : BigInt(Math.trunc(b));
    if (ba !== bb) return ba < bb ? -1 : 1;
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    return 0;
  }
  if (typeof a === 'boolean' && typeof b === 'boolean') return (a ? 1 : 0) - (b ? 1 : 0);
  return compareLexUtf8(String(a), String(b));
}

/**
 * Immutable `basisCid`-keyed secondary index cache with bounded LRU eviction.
 *
 * Because every index entry is keyed strictly by `(basisCid = manifestCid, tableName, kind, column)`,
 * different commits or branches can NEVER observe stale indexes from another snapshot!
 */
export class BasisCidSecondaryIndexCache {
  readonly maxEntries: number;
  private readonly cache = new Map<string, BasisSecondaryHashIndex | BasisSecondaryRangeIndex>();
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(maxEntries = 64) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new SnapshotV2Error(':index-cache/invalid-capacity', `maxEntries must be >= 1, got ${maxEntries}`);
    }
    this.maxEntries = maxEntries;
  }

  private lruGet<T extends BasisSecondaryHashIndex | BasisSecondaryRangeIndex>(key: string): T | null {
    const hit = this.cache.get(key);
    if (!hit) return null;
    this.cache.delete(key);
    this.cache.set(key, hit);
    this.hits += 1;
    return hit as T;
  }

  private lruSet(key: string, entry: BasisSecondaryHashIndex | BasisSecondaryRangeIndex): void {
    if (this.cache.has(key)) this.cache.delete(key);
    while (this.cache.size >= this.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
      this.evictions += 1;
    }
    this.cache.set(key, entry);
  }

  getOrBuildHashIndex(basisCid: string, table: SqlTable, column: string): BasisSecondaryHashIndex {
    const canonicalCol = table.columnMap.get(column.toLowerCase()) ?? column;
    const key = `${basisCid}\0${table.name}\0hash:${canonicalCol}`;
    const existing = this.lruGet<BasisSecondaryHashIndex>(key);
    if (existing) return existing;

    this.misses += 1;
    const buckets = new Map<string, Record<string, unknown>[]>();
    for (const row of table.rows) {
      const hk = hashValueKey(row[canonicalCol]);
      if (hk === null) continue;
      let list = buckets.get(hk);
      if (!list) {
        list = [];
        buckets.set(hk, list);
      }
      list.push(row);
    }
    const built: BasisSecondaryHashIndex = {
      kind: 'hash',
      basisCid,
      tableName: table.name,
      column: canonicalCol,
      buckets,
    };
    this.lruSet(key, built);
    return built;
  }

  getOrBuildRangeIndex(basisCid: string, table: SqlTable, column: string): BasisSecondaryRangeIndex {
    const canonicalCol = table.columnMap.get(column.toLowerCase()) ?? column;
    const key = `${basisCid}\0${table.name}\0range:${canonicalCol}`;
    const existing = this.lruGet<BasisSecondaryRangeIndex>(key);
    if (existing) return existing;

    this.misses += 1;
    const sorted: BasisSecondaryRangeEntry[] = [];
    for (const row of table.rows) {
      const val = row[canonicalCol];
      if (
        typeof val === 'bigint' ||
        typeof val === 'number' ||
        typeof val === 'string' ||
        typeof val === 'boolean'
      ) {
        sorted.push({ key: val, row });
      }
    }
    sorted.sort((a, b) => compareIndexKeys(a.key, b.key));
    const built: BasisSecondaryRangeIndex = {
      kind: 'range',
      basisCid,
      tableName: table.name,
      column: canonicalCol,
      sorted,
    };
    this.lruSet(key, built);
    return built;
  }

  probeHash(basisCid: string, table: SqlTable, column: string, value: unknown): readonly Record<string, unknown>[] {
    const idx = this.getOrBuildHashIndex(basisCid, table, column);
    const hk = hashValueKey(value);
    return hk === null ? [] : (idx.buckets.get(hk) ?? []);
  }

  /** Half-open `[lo, hi)` secondary range probe using binary search over the `basisCid`-pinned sorted index. */
  probeRange(
    basisCid: string,
    table: SqlTable,
    column: string,
    lo: bigint | number | string | boolean,
    hi: bigint | number | string | boolean,
  ): Record<string, unknown>[] {
    const idx = this.getOrBuildRangeIndex(basisCid, table, column);
    const arr = idx.sorted;
    let l = 0;
    let r = arr.length;
    while (l < r) {
      const mid = (l + r) >>> 1;
      if (compareIndexKeys(arr[mid].key, lo) < 0) l = mid + 1;
      else r = mid;
    }
    const out: Record<string, unknown>[] = [];
    for (let i = l; i < arr.length; i++) {
      if (compareIndexKeys(arr[i].key, hi) >= 0) break;
      out.push(arr[i].row);
    }
    return out;
  }

  stats(): BasisIndexCacheStats {
    return {
      entries: this.cache.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
    };
  }

  clear(): void {
    this.cache.clear();
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
  }
}

// ── Snapshot v2 -> SqlTable Materializer (Column DAG Pushdown + Paged CSR) ──

export const ALL_STANDARD_COLUMNS = [
  'eid',
  'class',
  'name',
  'domain',
  'rel_path',
  'byte_size',
  'line_count',
  'symbol_count',
  'export_count',
  'comment_ratio',
  'is_pure_form',
  'has_exports',
  'source_cid',
  'tx_epoch',
] as const;

export type StandardColumnName = (typeof ALL_STANDARD_COLUMNS)[number];

const STANDARD_COLUMN_ARROW_TYPES: Readonly<Record<StandardColumnName, SqlArrowType>> = Object.freeze({
  eid: 'Int64',
  class: 'Utf8',
  name: 'Utf8',
  domain: 'Utf8',
  rel_path: 'Utf8',
  byte_size: 'Int64',
  line_count: 'Int64',
  symbol_count: 'Int64',
  export_count: 'Int64',
  comment_ratio: 'Float64',
  is_pure_form: 'Bool',
  has_exports: 'Bool',
  source_cid: 'Utf8',
  tx_epoch: 'Int64',
});

export interface OpenSnapshotV2SqlOptions {
  /** Optional Column DAG zone-map predicate pushdown on `byte_size` (`[lo, hi)`). */
  readonly byteSizeRange?: { readonly lo: bigint; readonly hi: bigint };
  /** Optional Column DAG zone-map predicate pushdown on `eid` (`[lo, hi)`). */
  readonly eidRange?: { readonly lo: bigint; readonly hi: bigint };
  /** Optional Column projection pushdown — only fetches listed columns (+ `eid` & `class` for routing). */
  readonly columns?: readonly string[];
  /** Materialize edge/link SQL tables from Paged CSR (or Prolly fallback). Default: true. */
  readonly includeCsrLinkTables?: boolean;
  /** Optional shared `basisCid`-keyed secondary index cache. */
  readonly indexCache?: BasisCidSecondaryIndexCache;
  /** Custom mapper from OaC `:ns/ClassName` to SQL table name. */
  readonly objectTypeNameMapper?: (entityClass: string) => string;
  /** Optional BLAKE3 / multihash allowlist for CARv2 0x0401 index and block verification. */
  readonly allowBlake3?: boolean;
  readonly allowedMultihashes?: readonly number[] | ReadonlySet<number>;
  /** Optional per-page Zstd decompression options (defaults to pure-TS zstdDecompress). */
  readonly compression?: PageCompressionOptions;
  /** Optional Row Group pruning filters (classSet / domainSet / nameTrigramBloom / externalIdBloom). */
  readonly classValues?: readonly string[];
  readonly classTableName?: string;
  readonly domainValues?: readonly string[];
  readonly nameTrigramSubstrings?: readonly string[];
  readonly externalIdGroups?: readonly (readonly string[])[];
}

export interface SnapshotV2SqlReadStats {
  readonly carReadCalls: number;
  readonly carBytesRead: number;
  readonly archiveBytesTotal: number;
  readonly groupsTotal: number;
  readonly groupsPruned: number;
  readonly columnsFetched: number;
  readonly csrPagesFetched: number;
}

export interface SnapshotV2SqlHandle {
  /** Immutable `manifestCid` — pins SQL queries and secondary indexes (`executeSql` compatible). */
  readonly basisCid: string;
  readonly rootCid: string;
  readonly manifest: SnapshotV2Manifest;
  readonly tables: Map<string, SqlTable>;
  readonly branches: readonly unknown[];
  readonly indexCache: BasisCidSecondaryIndexCache;
  readonly carv2: AsyncCarV2Reader;
  traverse2Hop(startEid: bigint, relKind?: string): Promise<bigint[]>;
  readStats(): SnapshotV2SqlReadStats;
}

export interface OpenPrivateSnapshotV2SqlOptions {
  /** Refused fail-closed on `:opaque-unordered` encrypted snapshots before decrypting any page. */
  readonly byteSizeRange?: { readonly lo: bigint; readonly hi: bigint };
  /** Optional Column DAG / Paged CSR filter on `eid` (`[lo, hi)`). */
  readonly eidRange?: { readonly lo: bigint; readonly hi: bigint };
  /** Optional Column projection pushdown — only fetches/decrypts listed columns (+ `eid` & `class`). */
  readonly columns?: readonly string[];
  /** Materialize edge/link SQL tables from encrypted Paged CSR. Default: true. */
  readonly includeCsrLinkTables?: boolean;
  /** Optional shared `basisCid`-keyed secondary index cache. */
  readonly indexCache?: BasisCidSecondaryIndexCache;
  /** Custom mapper from OaC `:ns/ClassName` to SQL table name. */
  readonly objectTypeNameMapper?: (entityClass: string) => string;
  /** Optional maximum entity / edge rows materialized during scan. */
  readonly maxScanRows?: number;
  /** Optional hook invoked with verified manifestCid & manifest before any page decryption. */
  readonly onManifest?: (manifestCid: string, manifest: PrivateSnapshotV2Manifest) => void;
}

export interface PrivateSnapshotV2SqlReadStats extends SnapshotV2SqlReadStats {
  readonly encryptedBlocksFetched: number;
  readonly pagesDecrypted: number;
  readonly totalEncryptedPages: number;
}

export interface PrivateSnapshotV2SqlHandle {
  readonly basisCid: string;
  readonly rootCid: string;
  readonly manifest: PrivateSnapshotV2Manifest;
  readonly tables: Map<string, SqlTable>;
  readonly branches: readonly unknown[];
  readonly indexCache: BasisCidSecondaryIndexCache;
  readonly carv2: AsyncCarV2Reader;
  readonly privateReader: PrivateSnapshotV2Reader;
  traverse2Hop(startEid: bigint, relKind?: string): Promise<bigint[]>;
  readStats(): PrivateSnapshotV2SqlReadStats;
  privateReadStats(): PrivateReadStats;
}

export interface ExecutePrivateSnapshotV2SqlOptions extends OpenPrivateSnapshotV2SqlOptions {
  readonly parameters?: Record<string, unknown>;
  readonly params?: Record<string, unknown>;
  readonly resultRowLimit?: number;
  readonly limit?: number;
  readonly hardLimits?: Record<string, number>;
  /** Optional SQL evaluator override (e.g. for custom or bundled environments). */
  readonly executeSql?: (
    snapshot: PrivateSnapshotV2SqlHandle,
    sql: string,
    opts?: Record<string, unknown>,
  ) => Record<string, unknown>;
}

function defaultClassToTableName(entityClass: string): string {
  return classToSqlTableName(entityClass);
}

function buildSqlTable(
  name: string,
  rows: Record<string, unknown>[],
  columnNames: readonly string[],
  columnTypeMap: ReadonlyMap<string, SqlArrowType>,
  options: { pkColumn: string | null; ontologyKind: 'objectType' | 'relation' },
): SqlTable {
  const columnMap = new Map<string, string>();
  const columnTypes = new Map<string, SqlArrowType>();
  for (const col of columnNames) {
    columnMap.set(col.toLowerCase(), col);
    const t = columnTypeMap.get(col);
    if (t) columnTypes.set(col, t);
  }
  const pkIndex = options.pkColumn
    ? new Map(rows.map((r) => [String(r[options.pkColumn!]), r]))
    : null;
  return {
    name,
    rows,
    columnMap,
    columnTypes,
    tableKind: 'ontology',
    ontologyKind: options.ontologyKind,
    pkColumn: options.pkColumn,
    pkIndex,
    palantirDeclaredCols: new Set(columnNames),
  };
}

interface ColumnGroupEntry extends RowGroupPruningMetadata {
  min_eid: bigint;
  max_eid: bigint;
  min_byte_size: bigint;
  max_byte_size: bigint;
  count: bigint;
  cid: CidLink;
}

interface CsrPageEntry {
  min_eid: bigint;
  max_eid: bigint;
  count: bigint;
  cid: CidLink;
}

async function materializeSnapshotV2SqlTables(
  manifest: SnapshotV2Manifest,
  readStructuralBlock: (cid: string) => Promise<Uint8Array>,
  readDataBlock: (cid: string) => Promise<Uint8Array>,
  options: {
    byteSizeRange?: { readonly lo: bigint; readonly hi: bigint };
    eidRange?: { readonly lo: bigint; readonly hi: bigint };
    columns?: readonly string[];
    includeCsrLinkTables?: boolean;
    objectTypeNameMapper?: (entityClass: string) => string;
    maxScanRows?: number;
    classValues?: readonly string[];
    classTableName?: string;
    domainValues?: readonly string[];
    nameTrigramSubstrings?: readonly string[];
    externalIdGroups?: readonly (readonly string[])[];
  } = {},
): Promise<{
  tables: Map<string, SqlTable>;
  loadCsrFwdPages: () => Promise<CsrPageEntry[]>;
  stats: {
    groupsTotal: number;
    groupsPruned: number;
    columnsFetched: number;
    csrPagesFetched: number;
  };
}> {
  const classMapper = options.objectTypeNameMapper ?? defaultClassToTableName;

  // Determine requested columns (always include eid & class for table routing; add byte_size if predicate present)
  const hasExplicitCols = Boolean(options.columns && options.columns.length > 0);
  const wantedColsSet = new Set<StandardColumnName>(
    hasExplicitCols
      ? options.columns!
          .map((c) => c.toLowerCase() as StandardColumnName)
          .filter((c): c is StandardColumnName => (ALL_STANDARD_COLUMNS as readonly string[]).includes(c))
      : ALL_STANDARD_COLUMNS,
  );
  wantedColsSet.add('eid');
  wantedColsSet.add('class');
  if (options.byteSizeRange) wantedColsSet.add('byte_size');
  const activeCols = ALL_STANDARD_COLUMNS.filter((c) => wantedColsSet.has(c));

  const wantedDomainColsSet = new Set<DomainAttributeColumnName>(
    hasExplicitCols
      ? options.columns!
          .map((c) => c.toLowerCase() as DomainAttributeColumnName)
          .filter((c): c is DomainAttributeColumnName => DOMAIN_ATTRIBUTE_COL_SET.has(c))
      : DOMAIN_ATTRIBUTE_COLUMNS,
  );
  const activeDomainCols = DOMAIN_ATTRIBUTE_COLUMNS.filter((c) => wantedDomainColsSet.has(c));

  const stats = {
    groupsTotal: 0,
    groupsPruned: 0,
    columnsFetched: 0,
    csrPagesFetched: 0,
  };

  const allRows: Record<string, unknown>[] = [];
  const rowsByClass = new Map<string, Record<string, unknown>[]>();

  const pushRow = (row: Record<string, unknown>): void => {
    allRows.push(row);
    if (options.maxScanRows !== undefined && allRows.length > options.maxScanRows) {
      throw new SnapshotV2Error(
        ':snapshot-v2/scan-limit-exceeded',
        `exceeded maxScanRows=${options.maxScanRows}`,
      );
    }
    const cls = String(row.class ?? ':kotoba/Resource');
    let list = rowsByClass.get(cls);
    if (!list) {
      list = [];
      rowsByClass.set(cls, list);
    }
    list.push(row);
  };

  if (manifest.views.columnDag) {
    const colRootBytes = await readStructuralBlock(manifest.views.columnDag.root.cid);
    const colRoot = decodeCanonicalDagCbor<Record<string, unknown>>(colRootBytes);

    const groups: ColumnGroupEntry[] = [];
    if (colRoot.root_mode === 'single-root') {
      groups.push(...(colRoot.groups as ColumnGroupEntry[]));
    } else {
      const shards = colRoot.shards as Record<string, CidLink>;
      const bounds = colRoot.shard_bounds as Record<string, [bigint, bigint]>;
      for (const cname of Object.keys(shards).sort(compareLexUtf8)) {
        const [lo, hi] = bounds[cname];
        if (options.eidRange && (options.eidRange.lo >= options.eidRange.hi || hi < options.eidRange.lo || lo >= options.eidRange.hi)) continue;
        if (options.classValues && options.classValues.length > 0 && !options.classValues.some((v) => v.trim().toLowerCase() === cname.trim().toLowerCase())) continue;
        const subBytes = await readStructuralBlock(shards[cname].cid);
        const sub = decodeCanonicalDagCbor<{ groups: ColumnGroupEntry[] }>(subBytes);
        groups.push(...sub.groups);
      }
    }

    stats.groupsTotal = groups.length;
    const pruningFilter = {
      byteSizeRange: options.byteSizeRange ?? null,
      eidRange: options.eidRange ?? null,
      classValues: options.classValues ?? null,
      classTableName: options.classTableName ?? null,
      domainValues: options.domainValues ?? null,
      nameTrigramSubstrings: options.nameTrigramSubstrings,
      externalIdGroups: options.externalIdGroups,
    };
    for (const g of groups) {
      if (shouldPruneColumnGroup(g, pruningFilter)) {
        stats.groupsPruned += 1;
        continue;
      }

      const rgBytes = await readDataBlock(g.cid.cid);
      const rg = decodeCanonicalDagCbor<{ cols: Record<string, CidLink> }>(rgBytes);
      const cols = rg.cols;

      const decodedCols: Partial<Record<StandardColumnName | DomainAttributeColumnName, unknown[]>> = {};
      const fetchCol = async (colName: string): Promise<Uint8Array> => {
        stats.columnsFetched += 1;
        return readDataBlock(cols[colName].cid);
      };

      const eids = unpackI64Column(await fetchCol('eid'));
      decodedCols.eid = Array.from(eids);

      let byteSizes: BigInt64Array | null = null;
      if (wantedColsSet.has('byte_size')) {
        byteSizes = unpackI64Column(await fetchCol('byte_size'));
        decodedCols.byte_size = Array.from(byteSizes);
      }

      // Compute surviving row indices within this row group before fetching remaining columns
      const keepIndices: number[] = [];
      for (let i = 0; i < eids.length; i++) {
        if (options.eidRange && (eids[i] < options.eidRange.lo || eids[i] >= options.eidRange.hi)) continue;
        if (options.byteSizeRange && byteSizes && (byteSizes[i] < options.byteSizeRange.lo || byteSizes[i] >= options.byteSizeRange.hi)) {
          continue;
        }
        keepIndices.push(i);
      }
      if (keepIndices.length === 0) continue;

      const missingDomainCols = activeDomainCols.filter((dc) => cols[dc] === undefined);
      const colsToFetch = new Set<StandardColumnName>(activeCols);
      if (missingDomainCols.length > 0) {
        colsToFetch.add('class');
        colsToFetch.add('name');
        colsToFetch.add('domain');
        colsToFetch.add('rel_path');
      }

      for (const colName of colsToFetch) {
        if (colName === 'eid' || colName === 'byte_size') continue;
        const raw = await fetchCol(colName);
        switch (colName) {
          case 'class':
          case 'name':
          case 'domain':
          case 'rel_path':
            decodedCols[colName] = unpackUtf8Column(raw);
            break;
          case 'line_count':
          case 'symbol_count':
          case 'export_count':
          case 'tx_epoch':
            decodedCols[colName] = Array.from(unpackI64Column(raw));
            break;
          case 'comment_ratio':
            decodedCols[colName] = unpackF64Column(raw).map((f) => f.toNumber());
            break;
          case 'is_pure_form':
          case 'has_exports':
            decodedCols[colName] = unpackBoolColumn(raw);
            break;
          case 'source_cid':
            decodedCols[colName] = unpackCidColumn(raw).map((c) => c.cid);
            break;
        }
      }

      for (const domCol of activeDomainCols) {
        if (cols[domCol]) {
          const raw = await fetchCol(domCol);
          decodedCols[domCol] =
            domCol === 'numeric_value'
              ? unpackNullableI64Column(raw)
              : unpackNullableUtf8Column(raw);
        }
      }

      for (const idx of keepIndices) {
        const row: Record<string, unknown> = {};
        for (const colName of activeCols) {
          row[colName] = decodedCols[colName]![idx];
        }
        if (activeDomainCols.length > 0) {
          const projected =
            missingDomainCols.length > 0
              ? projectDomainAttributes({
                  entityClass: decodedCols.class?.[idx] as string | undefined,
                  name: decodedCols.name?.[idx] as string | undefined,
                  domain: decodedCols.domain?.[idx] as string | undefined,
                  relPath: decodedCols.rel_path?.[idx] as string | undefined,
                })
              : null;
          for (const domCol of activeDomainCols) {
            row[domCol] = decodedCols[domCol]
              ? decodedCols[domCol]![idx]
              : projected![domCol];
          }
        }
        pushRow(row);
      }
    }
  } else {
    // Fallback: async EAVT scan over prollySelective
    const prollyRootBytes = await readStructuralBlock(manifest.views.prollySelective.root.cid);
    const prollyRoot = decodeCanonicalDagCbor<Record<string, unknown>>(prollyRootBytes);
    const eavtRoots: string[] = [];
    if (prollyRoot.root_mode === 'single-root') {
      const idx = prollyRoot.indexes as Record<string, CidLink | undefined>;
      if (idx.EAVT) eavtRoots.push(idx.EAVT.cid);
    } else {
      const shards = prollyRoot.shards as Record<string, CidLink>;
      for (const cname of Object.keys(shards).sort(compareLexUtf8)) {
        const sub = decodeCanonicalDagCbor<{ indexes: Record<string, CidLink | undefined> }>(
          await readStructuralBlock(shards[cname].cid),
        );
        if (sub.indexes.EAVT) eavtRoots.push(sub.indexes.EAVT.cid);
      }
    }

    const byEid = new Map<bigint, Record<string, unknown>>();
    const walk = async (cid: string): Promise<void> => {
      const node = decodeCanonicalDagCbor<{
        kind: string;
        entries?: Array<[string, unknown]>;
        children?: Array<[string, CidLink]>;
      }>(await readDataBlock(cid));
      if (node.kind === 'leaf') {
        for (const [, val] of node.entries ?? []) {
          const d = cborValToDatom(val as unknown[]);
          if (d.vType === 'Ref') continue;
          let rec = byEid.get(d.e);
          if (!rec) {
            rec = { eid: d.e, tx_epoch: d.tx };
            byEid.set(d.e, rec);
          }
          const attrToCol: Record<string, StandardColumnName | DomainAttributeColumnName> = {
            ':kotoba/entity-class': 'class',
            ':kotoba/name': 'name',
            ':kotoba/domain': 'domain',
            ':kotoba/rel-path': 'rel_path',
            ':kotoba/byte-size': 'byte_size',
            ':kotoba/line-count': 'line_count',
            ':kotoba/symbol-count': 'symbol_count',
            ':kotoba/export-count': 'export_count',
            ':kotoba/comment-ratio': 'comment_ratio',
            ':kotoba/is-pure-form': 'is_pure_form',
            ':kotoba/has-exports': 'has_exports',
            ':kotoba/source-cid': 'source_cid',
            ':kotoba/entity-key': 'entity_key',
            ':kotoba/country-iso2': 'country_iso2',
            ':kotoba/external-id': 'external_id',
            ':kotoba/parent-key': 'parent_key',
            ':kotoba/cofog-code': 'cofog_code',
            ':kotoba/numeric-value': 'numeric_value',
          };
          const col = attrToCol[d.a];
          if (col) {
            rec[col] = d.v instanceof ExactF64 ? d.v.toNumber() : d.v instanceof CidLink ? d.v.cid : d.v;
          }
        }
      } else {
        for (const [, link] of node.children ?? []) {
          await walk(link.cid);
        }
      }
    };
    for (const root of eavtRoots) await walk(root);
    for (const eid of [...byEid.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      const row = byEid.get(eid)!;
      if (options.eidRange && (eid < options.eidRange.lo || eid >= options.eidRange.hi)) continue;
      if (options.byteSizeRange) {
        const bs = row.byte_size as bigint | undefined;
        if (bs === undefined || bs < options.byteSizeRange.lo || bs >= options.byteSizeRange.hi) continue;
      }
      if (activeDomainCols.length > 0) {
        const projected = projectDomainAttributes({
          entityClass: row.class as string | undefined,
          name: row.name as string | undefined,
          domain: row.domain as string | undefined,
          relPath: row.rel_path as string | undefined,
          entityKey: row.entity_key as string | null | undefined,
          countryIso2: row.country_iso2 as string | null | undefined,
          externalId: row.external_id as string | null | undefined,
          parentKey: row.parent_key as string | null | undefined,
          cofogCode: row.cofog_code as string | null | undefined,
          numericValue: row.numeric_value as bigint | null | undefined,
        });
        for (const domCol of activeDomainCols) {
          row[domCol] = projected[domCol];
        }
      }
      pushRow(row);
    }
  }

  // Build SqlTable map (compatible with src/ontology-sql.mts & src/osdk/sql-object-set-tables.mts)
  const allColNames: string[] = [...activeCols, ...activeDomainCols];
  const colTypeMap = new Map<string, SqlArrowType>([
    ...activeCols.map((c): [string, SqlArrowType] => [c, STANDARD_COLUMN_ARROW_TYPES[c]]),
    ...activeDomainCols.map((c): [string, SqlArrowType] => [c, DOMAIN_ATTRIBUTE_ARROW_TYPES[c]]),
  ]);
  const tables = new Map<string, SqlTable>();
  const reservedTableKeys = new Set(['entities', 'edges', 'requires', 'declares_ref', 'references_authority']);

  for (const [entityClass, rows] of rowsByClass.entries()) {
    const tblName = classMapper(entityClass);
    const tblKey = tblName.toLowerCase();
    if (!reservedTableKeys.has(tblKey)) {
      const sqlTable = buildSqlTable(tblName, rows, allColNames, colTypeMap, {
        pkColumn: 'eid',
        ontologyKind: 'objectType',
      });
      tables.set(tblKey, sqlTable);
    }
    if (!options.objectTypeNameMapper) {
      const snakeAlias = classToSnakeCaseTableName(entityClass);
      if (snakeAlias && snakeAlias !== tblKey && !reservedTableKeys.has(snakeAlias) && !tables.has(snakeAlias)) {
        tables.set(
          snakeAlias,
          buildSqlTable(snakeAlias, rows, allColNames, colTypeMap, {
            pkColumn: 'eid',
            ontologyKind: 'objectType',
          }),
        );
      }
    }
  }

  // Unified `entities` table across all classes for cross-class queries
  if (!tables.has('entities')) {
    tables.set(
      'entities',
      buildSqlTable('entities', allRows, allColNames, colTypeMap, {
        pkColumn: 'eid',
        ontologyKind: 'objectType',
      }),
    );
  }

  // Optional Paged CSR link tables & async 2-hop traversal
  let csrFwdPagesCache: CsrPageEntry[] | null = null;
  const loadCsrFwdPages = async (): Promise<CsrPageEntry[]> => {
    if (csrFwdPagesCache) return csrFwdPagesCache;
    if (!manifest.views.pagedCsr) return [];
    const csrRoot = decodeCanonicalDagCbor<Record<string, unknown>>(
      await readStructuralBlock(manifest.views.pagedCsr.root.cid),
    );
    const pages: CsrPageEntry[] = [];
    if (csrRoot.root_mode === 'single-root') {
      pages.push(...(csrRoot.fwd_pages as CsrPageEntry[]));
    } else {
      const shards = csrRoot.shards as Record<string, CidLink>;
      for (const cname of Object.keys(shards).sort(compareLexUtf8)) {
        const sub = decodeCanonicalDagCbor<{ fwd_pages: CsrPageEntry[] }>(
          await readStructuralBlock(shards[cname].cid),
        );
        pages.push(...sub.fwd_pages);
      }
    }
    csrFwdPagesCache = pages;
    return pages;
  };

  if (options.includeCsrLinkTables !== false && manifest.views.pagedCsr) {
    const fwdPages = await loadCsrFwdPages();
    const edgeRows: Record<string, unknown>[] = [];
    const edgesByRel = new Map<string, Record<string, unknown>[]>();
    for (const p of fwdPages) {
      if (
        options.eidRange &&
        (options.eidRange.lo >= options.eidRange.hi || p.max_eid < options.eidRange.lo || p.min_eid >= options.eidRange.hi)
      ) {
        continue;
      }
      stats.csrPagesFetched += 1;
      const csr = unpackCsrPage(await readDataBlock(p.cid.cid));
      for (let i = 0; i < csr.eids.length; i++) {
        const srcEid = csr.eids[i];
        if (options.eidRange && (srcEid < options.eidRange.lo || srcEid >= options.eidRange.hi)) continue;
        const start = csr.indptr[i];
        const end = csr.indptr[i + 1];
        for (let eIdx = start; eIdx < end; eIdx++) {
          const dstEid = BigInt(csr.targets[eIdx]);
          const relKind = CODE_TO_REL_KIND[csr.relCodes[eIdx]] ?? `:kotoba/rel-${csr.relCodes[eIdx]}`;
          const row = { src_eid: srcEid, rel_kind: relKind, dst_eid: dstEid };
          edgeRows.push(row);
          if (options.maxScanRows !== undefined && edgeRows.length > options.maxScanRows) {
            throw new SnapshotV2Error(
              ':snapshot-v2/scan-limit-exceeded',
              `exceeded maxScanRows=${options.maxScanRows}`,
            );
          }
          const relShort = defaultClassToTableName(relKind);
          let relList = edgesByRel.get(relShort);
          if (!relList) {
            relList = [];
            edgesByRel.set(relShort, relList);
          }
          relList.push(row);
        }
      }
    }
    const edgeColTypes = new Map<string, SqlArrowType>([
      ['src_eid', 'Int64'],
      ['rel_kind', 'Utf8'],
      ['dst_eid', 'Int64'],
    ]);
    tables.set(
      'edges',
      buildSqlTable('edges', edgeRows, ['src_eid', 'rel_kind', 'dst_eid'], edgeColTypes, {
        pkColumn: null,
        ontologyKind: 'relation',
      }),
    );
    for (const [relName, relRows] of edgesByRel.entries()) {
      if (!tables.has(relName.toLowerCase())) {
        tables.set(
          relName.toLowerCase(),
          buildSqlTable(relName, relRows, ['src_eid', 'rel_kind', 'dst_eid'], edgeColTypes, {
            pkColumn: null,
            ontologyKind: 'relation',
          }),
        );
      }
    }
  }

  return { tables, loadCsrFwdPages, stats };
}

/**
 * Open a `yataverse.ontology.snapshot/v2` CARv2 `0x0401` archive asynchronously over any
 * `AsyncRangeReader` (HTTP Range, Cloudflare R2, or `Uint8Array`), materializing lazy/projected
 * `SqlTable` views compatible with `src/ontology-sql.mts` and `src/osdk/sql-object-set-tables.mts`.
 */
export async function openSnapshotV2SqlTables(
  source: Uint8Array | SyncRangeReader | AsyncRangeReader,
  options: OpenSnapshotV2SqlOptions = {},
): Promise<SnapshotV2SqlHandle> {
  const mhOpts: MultihashOptions | undefined =
    options.allowBlake3 !== undefined || options.allowedMultihashes !== undefined
      ? { allowBlake3: options.allowBlake3, allowedMultihashes: options.allowedMultihashes }
      : undefined;
  const instrumented =
    source instanceof InstrumentedAsyncRangeReader ? source : new InstrumentedAsyncRangeReader(source);
  const carv2 = await AsyncCarV2Reader.open(instrumented, mhOpts);
  const readStructuralBlock = (cid: string): Promise<Uint8Array> => carv2.getBlock(cid, { verify: true });
  const readDataBlock = async (cid: string): Promise<Uint8Array> => {
    const raw = await carv2.getBlock(cid, { verify: true });
    return maybeDecompressPageBlock(cid, raw, {
      ...options.compression,
      ...(mhOpts ? { multihash: mhOpts } : {}),
    }).bytes;
  };
  const manifestCid = carv2.roots[0];
  const manifestRaw = await carv2.getBlock(manifestCid, { verify: true });
  const manifest = validateSnapshotV2Manifest(decodeCanonicalDagCbor(manifestRaw));

  const indexCache = options.indexCache ?? new BasisCidSecondaryIndexCache();
  const { tables, loadCsrFwdPages, stats } = await materializeSnapshotV2SqlTables(
    manifest,
    readStructuralBlock,
    readDataBlock,
    options,
  );

  const traverse2Hop = async (startEid: bigint, relKind = ':kotoba/requires'): Promise<bigint[]> => {
    const relCode = REL_KIND_TO_CODE[relKind];
    if (relCode === undefined || !manifest.views.pagedCsr) return [];
    const fwdPages = await loadCsrFwdPages();
    const neighbors = async (eid: bigint): Promise<bigint[]> => {
      for (const p of fwdPages) {
        if (p.min_eid <= eid && eid <= p.max_eid) {
          stats.csrPagesFetched += 1;
          const csr = unpackCsrPage(await readDataBlock(p.cid.cid));
          const found = csr.outNeighbors(eid, relCode);
          if (found !== null) return found;
        }
      }
      return [];
    };
    const hop1 = await neighbors(startEid);
    const reached = new Set<bigint>(hop1);
    for (const mid of hop1) {
      for (const dst of await neighbors(mid)) {
        if (dst !== startEid) reached.add(dst);
      }
    }
    return [...reached].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  };

  return {
    basisCid: manifestCid,
    rootCid: manifestCid,
    manifest,
    tables,
    branches: [],
    indexCache,
    carv2,
    traverse2Hop,
    readStats: (): SnapshotV2SqlReadStats => ({
      carReadCalls: instrumented.readCalls,
      carBytesRead: instrumented.bytesRead,
      archiveBytesTotal: instrumented.size,
      groupsTotal: stats.groupsTotal,
      groupsPruned: stats.groupsPruned,
      columnsFetched: stats.columnsFetched,
      csrPagesFetched: stats.csrPagesFetched,
    }),
  };
}

/**
 * Open a Per-Page AEAD private `yataverse.ontology.snapshot/v2` CARv2 archive with client-side
 * key-holding lazy decryption of ONLY requested columns and touched pages.
 *
 * Fail-closed privacy invariant: refuses `options.byteSizeRange` on `:opaque-unordered` encrypted
 * packs with `:kotobase.storage/opaque-unordered-range-refused` BEFORE decrypting any page.
 */
export async function openPrivateSnapshotV2SqlTables(
  source: Uint8Array | SyncRangeReader | AsyncRangeReader,
  keyBytes32: Uint8Array,
  options: OpenPrivateSnapshotV2SqlOptions = {},
): Promise<PrivateSnapshotV2SqlHandle> {
  const instrumented =
    source instanceof InstrumentedAsyncRangeReader ? source : new InstrumentedAsyncRangeReader(source);
  const reader = await openPrivateSnapshotV2(instrumented, keyBytes32, { cacheDecryptedPages: true });
  options.onManifest?.(reader.manifestCid, reader.manifest);

  if (options.byteSizeRange !== undefined) {
    assertOrderedRangeAllowed({
      ...DEFAULT_ORDERED_MAP_PROFILE,
      comparator: reader.manifest.views.prollySelective.comparator ?? ':opaque-unordered',
    });
  }

  const indexCache = options.indexCache ?? new BasisCidSecondaryIndexCache();
  const readPlaintext = (cid: string): Promise<Uint8Array> => reader.getPlaintextBlock(cid);
  const { tables, stats } = await materializeSnapshotV2SqlTables(
    reader.manifest,
    readPlaintext,
    readPlaintext,
    {
      eidRange: options.eidRange,
      columns: options.columns,
      includeCsrLinkTables: options.includeCsrLinkTables,
      objectTypeNameMapper: options.objectTypeNameMapper,
      maxScanRows: options.maxScanRows,
    },
  );

  return {
    basisCid: reader.manifestCid,
    rootCid: reader.manifestCid,
    manifest: reader.manifest,
    tables,
    branches: [],
    indexCache,
    carv2: reader.carv2,
    privateReader: reader,
    traverse2Hop: (startEid: bigint, relKind?: string) => reader.traverse2Hop(startEid, relKind),
    privateReadStats: () => reader.readStats(),
    readStats: (): PrivateSnapshotV2SqlReadStats => {
      const pStats = reader.readStats();
      return {
        carReadCalls: instrumented.readCalls,
        carBytesRead: instrumented.bytesRead,
        archiveBytesTotal: instrumented.size,
        groupsTotal: stats.groupsTotal,
        groupsPruned: stats.groupsPruned,
        columnsFetched: stats.columnsFetched,
        csrPagesFetched: stats.csrPagesFetched,
        encryptedBlocksFetched: pStats.encryptedBlocksFetched,
        pagesDecrypted: pStats.pagesDecrypted,
        totalEncryptedPages: pStats.totalEncryptedPages,
      };
    },
  };
}

/**
 * Open a Per-Page AEAD private `snapshot/v2` archive lazily and execute read-only SQL over its
 * decrypted `SqlTable`s via `executeSql`.
 */
export async function executePrivateSnapshotV2Sql(
  source: Uint8Array | SyncRangeReader | AsyncRangeReader,
  keyBytes32: Uint8Array,
  sql: string,
  options: ExecutePrivateSnapshotV2SqlOptions = {},
): Promise<
  Record<string, unknown> & {
    readonly manifestCid: string;
    readonly sqlStats: PrivateSnapshotV2SqlReadStats;
    readonly privateStats: PrivateReadStats;
  }
> {
  const handle = await openPrivateSnapshotV2SqlTables(source, keyBytes32, options);
  let runSql = options.executeSql;
  if (!runSql) {
    // Keep `ontology-sql.mts` (and its Node-only transitive imports) out of `workerd` bundles.
    const sqlModulePath = ['..', 'ontology-sql.mts'].join('/');
    const sqlMod = (await import(/* @vite-ignore */ sqlModulePath)) as {
      executeSql: (
        snapshot: PrivateSnapshotV2SqlHandle,
        query: string,
        opts?: Record<string, unknown>,
      ) => Record<string, unknown>;
    };
    runSql = sqlMod.executeSql;
  }
  const parameters = options.parameters ?? options.params;
  const resultRowLimit = options.resultRowLimit ?? options.limit;
  const sqlResult = runSql(handle, sql, {
    basisCid: handle.basisCid,
    ...(parameters !== undefined ? { parameters } : {}),
    ...(resultRowLimit !== undefined ? { resultRowLimit } : {}),
    ...(options.hardLimits !== undefined ? { hardLimits: options.hardLimits } : {}),
  });
  return {
    ...sqlResult,
    manifestCid: handle.basisCid,
    sqlStats: handle.readStats(),
    privateStats: handle.privateReadStats(),
  };
}
