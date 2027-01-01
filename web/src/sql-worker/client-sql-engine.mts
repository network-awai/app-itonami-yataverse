// AWAI-4640: client-side Ontology SQL engine core (pure, node-testable).
// Runs the canonical executeSql() against (a) an immutable v1 snapshot CAR
// fetched once, or (b) a public CARv2/snapshot-v2 pack opened lazily over
// HTTP Range. Reports honest telemetry; serverSqlCalls is always 0 here.
import { executeSql } from '../../../src/ontology-sql.mts';
import { verifyOntologySnapshot } from '../../../src/ontology.mts';
import { parseCar } from '../../../src/car.mts';
import { WORKER_SNAPSHOT_LIMITS } from '../../../src/osdk/snapshot-limits.mts';
import { createHttpRangeReader, openSnapshotV2SqlTables } from '../../../src/snapshot-v2/sql-table-adapter.mts';
import { executeSnapshotV2Query, openSnapshotV2 } from '../../../src/snapshot-v2/index.mts';
import { materializeCatalogDatasets, type CatalogDatasetRows } from './catalog-datasets.mts';
import { buildGeoDatasetSnapshot } from './geo-snapshot.mts';
import type { Phase3SqlInput } from './phase3-datasets.mts';
import type { SubEarthSqlInput } from './sub-earth-datasets.mts';
import type { DynamicMobilitySqlInput } from './dynamic-mobility-datasets.mts';
import type { BuildingBimSqlInput } from './building-bim-datasets.mts';

export const CLIENT_SQL_LIMITS = Object.freeze({
  maxQueryBytes: 8 * 1024,
  maxScanRows: 20_000,
  maxResultRows: 10_000,
  maxOutputBytes: 4 * 1024 * 1024,
  timeoutMs: 10_000,
});
export type ClientSqlLimits = { maxQueryBytes: number; maxScanRows: number; maxResultRows: number; maxOutputBytes: number; timeoutMs: number };

export type ClientSqlTelemetry = {
  executionPlane: 'client-web-worker';
  serverSqlCalls: 0;
  bytesFetched: number;
  rangeRequests: number;
  cacheHits: number;
  elapsedMs: number;
  rowCount: number;
  scannedRows: number;
  truncated: boolean;
  basisCid: string | null;
  sourceKind: 'snapshot-car' | 'carv2-range' | 'carv2-pushdown-query' | 'catalog-datasets';
  rateLimitedNotice: string;
};

export type ClientSqlResult = {
  basisCid: string | null;
  query: string;
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  scannedRows: number;
  readOnly: true;
  telemetry: ClientSqlTelemetry;
};

export const SERVER_SQL_RATE_NOTICE = 'POST /ontology/sql enforces per-request WORKER_SQL_LIMITS without a per-IP 429 rate limiter; the viewer defaults to client-side Web Worker execution so no server SQL compute is spent.';

const WRITE_KEYWORDS = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|REPLACE|MERGE|GRANT|REVOKE|PRAGMA|ATTACH|DETACH|COPY|CALL_END|VACUUM|EXEC|EXECUTE)\b/i;
const MULTI_STATEMENT = /;\s*\S/;

export function assertClientReadOnlySql(sql: string, limits: Partial<ClientSqlLimits> = {}): { sql: string; limits: ClientSqlLimits } {
  const lim: ClientSqlLimits = {
    maxQueryBytes: Math.min(limits.maxQueryBytes ?? CLIENT_SQL_LIMITS.maxQueryBytes, CLIENT_SQL_LIMITS.maxQueryBytes),
    maxScanRows: Math.min(limits.maxScanRows ?? CLIENT_SQL_LIMITS.maxScanRows, CLIENT_SQL_LIMITS.maxScanRows),
    maxResultRows: Math.min(limits.maxResultRows ?? CLIENT_SQL_LIMITS.maxResultRows, CLIENT_SQL_LIMITS.maxResultRows),
    maxOutputBytes: Math.min(limits.maxOutputBytes ?? CLIENT_SQL_LIMITS.maxOutputBytes, CLIENT_SQL_LIMITS.maxOutputBytes),
    timeoutMs: Math.min(limits.timeoutMs ?? CLIENT_SQL_LIMITS.timeoutMs, CLIENT_SQL_LIMITS.timeoutMs),
  };
  if (typeof sql !== 'string' || !sql.trim()) throw sqlError('sql-empty', 'SQL query must be a non-empty string');
  const bytes = new TextEncoder().encode(sql).length;
  if (bytes > lim.maxQueryBytes) throw sqlError('sql-query-too-large', 'exceeds ' + lim.maxQueryBytes + ' bytes');
  const trimmed = sql.trim().replace(/;\s*$/, '');
  if (MULTI_STATEMENT.test(trimmed)) throw sqlError('sql-multiple-statements', 'only a single read-only statement is allowed');
  if (WRITE_KEYWORDS.test(trimmed)) throw sqlError('sql-write-forbidden', 'only SELECT/WITH read-only queries are allowed');
  if (!/^(SELECT|WITH|EXPLAIN)\b/i.test(trimmed)) throw sqlError('sql-read-only-required', 'only SELECT or WITH read-only queries are allowed');
  return { sql: trimmed, limits: lim };
}
function sqlError(code: string, detail: string): Error & { code: string; detail: string } {
  const e = new Error(code + ': ' + detail) as Error & { code: string; detail: string };
  e.code = code; e.detail = detail; e.name = 'SqlError';
  return e;
}

export function assertPublicRangeUrl(rawUrl: string): URL {
  let u: URL;
  try { u = new URL(rawUrl); } catch { throw new Error('range-url-invalid: ' + rawUrl); }
  if (u.protocol !== 'https:') throw new Error('range-url-https-required: ' + u.protocol);
  if (u.username || u.password) throw new Error('range-url-credentials-forbidden');
  const host = u.hostname.toLowerCase();
  const isPrivate = host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')
    || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || host === '::1' || host === '[::1]'
    || host === '0.0.0.0' || host.endsWith('.workers.dev') === false && host === '169.254.169.254';
  if (isPrivate) throw new Error('range-url-private-blocked: ' + host);
  return u;
}

export type SnapshotCarSource = {
  kind: 'snapshot-car';
  basisCid: string;
  carBytes: Uint8Array;
  bytesFetched: number;
};

/** Verify + mount a v1 snapshot CAR inside the client (hash-checked by CID). */
export function openSnapshotCar(carBytes: Uint8Array, expectedBasisCid?: string): SnapshotCarSource & { snapshot: ReturnType<typeof verifyOntologySnapshot> } {
  const parsed = parseCar(carBytes, { maxBlocks: WORKER_SNAPSHOT_LIMITS.maxBlocks });
  // Fail closed when a caller pins a different basis than the CAR root.
  if (expectedBasisCid && parsed.roots[0] !== expectedBasisCid) throw new Error('basis-cid-mismatch: ' + parsed.roots[0]);
  const snapshot = verifyOntologySnapshot(carBytes, { expectedBasisCid: parsed.roots[0], limits: WORKER_SNAPSHOT_LIMITS });
  return { kind: 'snapshot-car', basisCid: snapshot.basisCid, carBytes, bytesFetched: carBytes.length, snapshot };
}

export function runClientSqlOnSnapshot(source: SnapshotCarSource & { snapshot: ReturnType<typeof verifyOntologySnapshot> }, sql: string, opts: { limits?: Partial<ClientSqlLimits>; startedAt?: number } = {}): ClientSqlResult {
  const startedAt = opts.startedAt ?? performance.now();
  const { sql: checked, limits } = assertClientReadOnlySql(sql, opts.limits);
  const res = executeSql(source.snapshot, checked, {
    basisCid: source.basisCid,
    hardLimits: limits,
    limits: { maxScanRows: limits.maxScanRows, maxResultRows: limits.maxResultRows, maxOutputBytes: limits.maxOutputBytes, timeoutMs: limits.timeoutMs },
  }) as { columns: string[]; rows: Record<string, unknown>[]; rowCount: number; scannedRows: number };
  return {
    basisCid: source.basisCid, query: checked, columns: res.columns, rows: res.rows,
    rowCount: res.rowCount, scannedRows: res.scannedRows, readOnly: true,
    telemetry: {
      executionPlane: 'client-web-worker', serverSqlCalls: 0,
      bytesFetched: source.bytesFetched, rangeRequests: 0, cacheHits: 0,
      elapsedMs: Math.round(performance.now() - startedAt),
      rowCount: res.rowCount, scannedRows: res.scannedRows,
      truncated: res.rowCount >= limits.maxResultRows,
      basisCid: source.basisCid, sourceKind: 'snapshot-car', rateLimitedNotice: SERVER_SQL_RATE_NOTICE,
    },
  };
}

export type CarV2RangeSource = {
  kind: 'carv2-range';
  url: string;
  size: number;
};

/** Open a public CARv2/snapshot-v2 pack over HTTP Range and run one SQL query.
 *  Pushdown: only projected columns / matching row groups are fetched when the
 *  caller supplies byteSizeRange/columns; the reader instruments every range. */
export async function runClientSqlOnCarV2Range(
  source: CarV2RangeSource,
  sql: string,
  opts: { limits?: Partial<ClientSqlLimits>; columns?: string[]; byteSizeRange?: { lo: bigint; hi: bigint }; eidRange?: { lo: bigint; hi: bigint }; fetchImpl?: typeof fetch; startedAt?: number } = {},
): Promise<ClientSqlResult> {
  const startedAt = opts.startedAt ?? performance.now();
  const url = assertPublicRangeUrl(source.url);
  const { sql: checked, limits } = assertClientReadOnlySql(sql, opts.limits);
  const fetchFn = opts.fetchImpl ?? ((input: string, init?: { headers?: Record<string, string> }) => globalThis.fetch(input, { ...init, credentials: 'omit' } as RequestInit));
  const httpReader = createHttpRangeReader({ url: url.toString(), size: source.size, fetchFn: fetchFn as never });
  const handle = await openSnapshotV2SqlTables(httpReader, {
    ...(opts.columns ? { columns: opts.columns } : {}),
    ...(opts.byteSizeRange ? { byteSizeRange: opts.byteSizeRange } : {}),
    ...(opts.eidRange ? { eidRange: opts.eidRange } : {}),
    includeCsrLinkTables: true,
  });
  const res = executeSql(handle as never, checked, {
    basisCid: handle.basisCid,
    hardLimits: limits,
    limits: { maxScanRows: limits.maxScanRows, maxResultRows: limits.maxResultRows, maxOutputBytes: limits.maxOutputBytes, timeoutMs: limits.timeoutMs },
  }) as { columns: string[]; rows: Record<string, unknown>[]; rowCount: number; scannedRows: number };
  const stats = handle.readStats();
  return {
    basisCid: handle.basisCid, query: checked, columns: res.columns, rows: res.rows,
    rowCount: res.rowCount, scannedRows: res.scannedRows, readOnly: true,
    telemetry: {
      executionPlane: 'client-web-worker', serverSqlCalls: 0,
      bytesFetched: httpReader.bytesRead, rangeRequests: httpReader.readCalls, cacheHits: 0,
      elapsedMs: Math.round(performance.now() - startedAt),
      rowCount: res.rowCount, scannedRows: res.scannedRows,
      truncated: res.rowCount >= limits.maxResultRows,
      basisCid: handle.basisCid, sourceKind: 'carv2-range', rateLimitedNotice: SERVER_SQL_RATE_NOTICE,
    },
  };
}

/** Typed pushdown query (point/range/traversal) without SQL text; still client-side. */
export async function runClientPushdownQueryOnCarV2Range(
  source: CarV2RangeSource,
  query: Parameters<typeof executeSnapshotV2Query>[1],
  opts: { fetchImpl?: typeof fetch } = {},
): Promise<{ rows: Record<string, unknown>[]; telemetry: ClientSqlTelemetry }> {
  const startedAt = performance.now();
  const url = assertPublicRangeUrl(source.url);
  const fetchFn = opts.fetchImpl ?? ((input: string, init?: { headers?: Record<string, string> }) => globalThis.fetch(input, { ...init, credentials: 'omit' } as RequestInit));
  const httpReader = createHttpRangeReader({ url: url.toString(), size: source.size, fetchFn: fetchFn as never });
  // SnapshotV2Reader is synchronous over SyncRangeReader; wrap the HTTP reader
  // by materializing through the async adapter instead for pushdown receipts.
  const reader = openSnapshotV2(httpReader as never);
  const res = executeSnapshotV2Query(reader, query);
  return {
    rows: res.rows as Record<string, unknown>[],
    telemetry: {
      executionPlane: 'client-web-worker', serverSqlCalls: 0,
      bytesFetched: httpReader.bytesRead, rangeRequests: httpReader.readCalls, cacheHits: 0,
      elapsedMs: Math.round(performance.now() - startedAt),
      rowCount: res.rows.length, scannedRows: res.rows.length, truncated: false,
      basisCid: res.receipt.basisCid, sourceKind: 'carv2-pushdown-query', rateLimitedNotice: SERVER_SQL_RATE_NOTICE,
    },
  };
}


export function openGeoDatasetSnapshot(extra?: Phase3SqlInput & SubEarthSqlInput & DynamicMobilitySqlInput & BuildingBimSqlInput): {
  kind: 'catalog-datasets';
  basisCid: string;
  bytesFetched: 0;
  snapshot: ReturnType<typeof buildGeoDatasetSnapshot>;
  tables: Map<string, unknown>;
} {
  const snapshot = buildGeoDatasetSnapshot(extra) as ReturnType<typeof buildGeoDatasetSnapshot> & {
    tables: Map<string, unknown>;
    basisCid: string;
  };
  return {
    kind: 'catalog-datasets',
    basisCid: snapshot.basisCid,
    bytesFetched: 0,
    snapshot,
    tables: snapshot.tables,
  };
}

/** AWAI-4672: run one read-only SQL query against the merged snapshot +
 *  catalog-dataset tables inside the Web Worker. The caller merges dataset
 *  tables into the mounted snapshot via withCatalogDatasets() once per
 *  session; this helper only executes (still 0 server SQL calls). */
export function runClientSqlOnCatalogDatasets(
  snapshot: { tables: Map<string, unknown>; basisCid?: string | null },
  sql: string,
  opts: { limits?: Partial<ClientSqlLimits>; startedAt?: number; bytesFetched?: number; datasetRows?: CatalogDatasetRows } = {},
): ClientSqlResult {
  const startedAt = opts.startedAt ?? performance.now();
  const { sql: checked, limits } = assertClientReadOnlySql(sql, opts.limits);
  const res = executeSql(snapshot as never, checked, {
    basisCid: snapshot.basisCid ?? null,
    hardLimits: limits,
    limits: { maxScanRows: limits.maxScanRows, maxResultRows: limits.maxResultRows, maxOutputBytes: limits.maxOutputBytes, timeoutMs: limits.timeoutMs },
  }) as { columns: string[]; rows: Record<string, unknown>[]; rowCount: number; scannedRows: number };
  return {
    basisCid: snapshot.basisCid ?? null, query: checked, columns: res.columns, rows: res.rows,
    rowCount: res.rowCount, scannedRows: res.scannedRows, readOnly: true,
    telemetry: {
      executionPlane: 'client-web-worker', serverSqlCalls: 0,
      bytesFetched: opts.bytesFetched ?? 0, rangeRequests: 0, cacheHits: 0,
      elapsedMs: Math.round(performance.now() - startedAt),
      rowCount: res.rowCount, scannedRows: res.scannedRows,
      truncated: res.rowCount >= limits.maxResultRows,
      basisCid: snapshot.basisCid ?? null, sourceKind: 'catalog-datasets', rateLimitedNotice: SERVER_SQL_RATE_NOTICE,
    },
  };
}
