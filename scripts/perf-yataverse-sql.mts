#!/usr/bin/env node
/**
 * Deterministic N / 10N operation-count Performance Contract for Yataverse
 * (`perf-awai-network-yataverse-sql`, AWAI-4789 / parent AWAI-4729 / Item #1688).
 *
 * Exercises the real Worker `/ontology/v2/sql/<packCid>` handler over a loopback
 * Backblaze B2 HTTP Range server and real CARv2 `0x0401` snapshot archives with
 * zero Cloudflare R2 bindings (`r2Used=false`), zero Durable Objects
 * (`durableObjectsUsed=false`), and metadata-only default (`fullTextBytesHeld=0`).
 *
 * Wall-clock timings are explicitly kept as `'unmeasured'` per AWAI-18 so shared
 * CI contention never causes flaky failures or coerced `0`/`pass` claims.
 *
 * Usage:
 *   node scripts/perf-yataverse-sql.mts [--check] [--json]
 */

import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { rawCid } from '../src/cid.mts';
import {
  CidLink,
  ExactF64,
  encodeRawBlock,
  encodeUtf8,
  writeSnapshotV2,
  type EdgeRecord,
  type EntityRecord,
} from '../src/snapshot-v2/index.mts';
import { MemoryEdgeSegmentCache } from '../worker/src/b2-range.mts';
import { resolveB2PayloadRetention } from '../worker/src/b2-payload.mts';
import { byteRange } from '../worker/src/byte-range.mts';
import { handle } from '../worker/src/index.mts';

export const PERF_CONTRACT_ID = 'perf-awai-network-yataverse-sql' as const;
export const PERF_CONTRACT_SCHEMA = 'awai.perf-contract.yataverse-sql.v1' as const;
export const HANDAN_SCOPE = 'codex:AWAI-4789' as const;
export const UNMEASURED = 'unmeasured' as const;

export type Unmeasured = typeof UNMEASURED;

const B2_LOOPBACK_HOST = 's3.us-west-004.backblazeb2.com';
const B2_BUCKET = 'yataverse-perf';
const B2_PREFIX = 'ipld/';
const SCHEMA_CID = new CidLink(
  'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy',
  ':cid/ontology',
);
const CARV2_OPEN_READ_CALLS = 3; // header (51B) + inner CARv1 header probe + 0x0401 index

export const PERF_BOUNDS = Object.freeze({
  N: Object.freeze({
    objectCount: 20,
    maxSqlQueries: 2,
    maxB2RangeRequests: 3,
    maxCarv2BlockReads: 25,
    maxFullBucketScans: 0,
  }),
  tenN: Object.freeze({
    objectCount: 200,
    maxSqlQueries: 3,
    maxB2RangeRequests: 6,
    maxFullBucketScans: 0,
  }),
});

export type PerfMode = 'batched' | 'synthetic-n-plus-one';

export interface ScaleMeasurement {
  readonly objectCount: number;
  readonly mode: PerfMode;
  readonly packCid: string;
  readonly manifestCid: string;
  readonly archiveBytesTotal: number;
  readonly sqlQueries: number;
  readonly b2RangeRequests: number;
  readonly workerReportedRangeRequests: number;
  readonly b2BytesRead: number;
  readonly headRequests: number;
  readonly fullBucketScans: number;
  readonly carv2BlockReads: number;
  readonly carv2ReadCalls: number;
  readonly groupsPrunedTotal: number;
  readonly edgeCacheHits: number;
  readonly edgeCacheMisses: number;
  readonly r2Used: boolean;
  readonly durableObjectsUsed: boolean;
  readonly b2BackedOnly: boolean;
  readonly fullTextBytesHeld: number;
  readonly wallClockMs: Unmeasured;
  readonly liveWanB2LatencyMs: Unmeasured;
}

export interface PerfContractViolation {
  readonly scale: 'N' | '10N';
  readonly metric: string;
  readonly actual: unknown;
  readonly limit: string;
  readonly reason: string;
}

export interface AuthorityInvariants {
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
}

export interface PerfContractEvaluation {
  readonly ok: boolean;
  readonly violations: PerfContractViolation[];
  readonly authorityInvariants: AuthorityInvariants;
}

export interface PerfContractReport {
  readonly schema: typeof PERF_CONTRACT_SCHEMA;
  readonly contractId: typeof PERF_CONTRACT_ID;
  readonly scope: typeof HANDAN_SCOPE;
  readonly ok: boolean;
  readonly bounds: typeof PERF_BOUNDS;
  readonly scaleN: ScaleMeasurement;
  readonly scale10N: ScaleMeasurement;
  readonly evaluation: PerfContractEvaluation;
  readonly authorityInvariants: AuthorityInvariants;
}

export interface BuiltPerfArchive {
  readonly packCid: string;
  readonly manifestCid: string;
  readonly archiveBytes: Uint8Array;
  readonly entityCount: number;
  readonly edgeCount: number;
}

/** Build a deterministic CARv2 `0x0401` snapshot archive with monotonic `byteSize` for zone-map pruning. */
export function buildPerfSnapshotArchive(objectCount: number): BuiltPerfArchive {
  const srcCid = new CidLink(encodeRawBlock(encodeUtf8('perf-contract-source')).cid, ':cid/source-form');
  const entities: EntityRecord[] = [];
  const edges: EdgeRecord[] = [];
  for (let i = 1; i <= objectCount; i++) {
    const eid = BigInt(i);
    entities.push({
      eid,
      entityClass: i % 5 === 0 ? ':kotoba/NativeModule' : ':kotoba/CompatModule',
      name: `perf.obj.${String(i).padStart(4, '0')}`,
      domain: `dom-${i % 4}`,
      relPath: `perf/dom-${i % 4}/obj-${i}.kotoba`,
      byteSize: BigInt(i * 100),
      lineCount: BigInt(10 + (i % 40)),
      symbolCount: BigInt(1 + (i % 8)),
      exportCount: BigInt(i % 3),
      commentRatio: ExactF64.fromNumber(0.25),
      isPureForm: i % 2 === 0,
      hasExports: true,
      sourceCid: srcCid,
      txEpoch: 1n,
    });
    if (i < objectCount) {
      edges.push({ srcEid: eid, relKind: ':kotoba/requires', dstEid: BigInt(i + 1) });
    }
  }
  const written = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    entities,
    edges,
    includeRowGroupPruningMetadata: true,
    profile: {
      useCarV2: true,
      includeProllySelective: true,
      prollyPageSize: 32,
      includeColumnDag: true,
      columnPageSize: 128,
      includePagedCsr: true,
      csrPageSize: 128,
      rootMode: 'single-root',
    },
  });
  const archiveBytes = written.carv2.archiveBytes;
  return {
    packCid: rawCid(archiveBytes),
    manifestCid: written.manifestCid,
    archiveBytes,
    entityCount: entities.length,
    edgeCount: edges.length,
  };
}

export interface LoopbackB2Counters {
  b2RangeRequests: number;
  fullBucketScans: number;
  b2BytesRead: number;
  headRequests: number;
}

export interface LoopbackB2Server {
  readonly port: number;
  readonly counters: LoopbackB2Counters;
  readonly fetchImpl: typeof fetch;
  close(): Promise<void>;
}

/**
 * Start a loopback HTTP server modeling Backblaze B2 S3 single-object `HEAD` and `Range` GET.
 * Any bucket listing query string or un-ranged GET increments `fullBucketScans` so unbounded
 * scans fail the contract deterministically.
 */
export async function startLoopbackB2Server(objects: Map<string, Uint8Array>): Promise<LoopbackB2Server> {
  const counters: LoopbackB2Counters = {
    b2RangeRequests: 0,
    fullBucketScans: 0,
    b2BytesRead: 0,
    headRequests: 0,
  };
  const prefixPath = `/${B2_BUCKET}/${B2_PREFIX}`;

  const server: Server = createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const method = (req.method ?? 'GET').toUpperCase();

    if (reqUrl.search !== '' || !reqUrl.pathname.startsWith(prefixPath) || reqUrl.pathname.length <= prefixPath.length) {
      counters.fullBucketScans += 1;
      res.statusCode = 403;
      res.setHeader('content-type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'bucket-scan-forbidden' }));
      return;
    }

    const key = reqUrl.pathname.slice(`/${B2_BUCKET}/`.length);
    const bytes = objects.get(key);
    if (!bytes) {
      res.statusCode = 404;
      res.end();
      return;
    }

    if (method === 'HEAD') {
      counters.headRequests += 1;
      res.statusCode = 200;
      res.setHeader('content-length', String(bytes.length));
      res.setHeader('accept-ranges', 'bytes');
      res.setHeader('x-yataverse-b2-backed-only', 'true');
      res.setHeader('x-yataverse-r2-used', 'false');
      res.end();
      return;
    }

    if (method !== 'GET') {
      counters.fullBucketScans += 1;
      res.statusCode = 405;
      res.end();
      return;
    }

    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : null;
    if (!rangeHeader) {
      counters.fullBucketScans += 1;
      res.statusCode = 200;
      res.setHeader('content-length', String(bytes.length));
      res.setHeader('accept-ranges', 'bytes');
      res.setHeader('x-yataverse-b2-backed-only', 'true');
      res.setHeader('x-yataverse-r2-used', 'false');
      res.end(bytes);
      return;
    }

    const parsedRange = byteRange(rangeHeader, bytes.length);
    if (!parsedRange || 'unsatisfiable' in parsedRange) {
      res.statusCode = 416;
      res.setHeader('content-range', `bytes */${bytes.length}`);
      res.setHeader('content-length', '0');
      res.end();
      return;
    }

    const slice = bytes.subarray(parsedRange.start, parsedRange.end + 1);
    counters.b2RangeRequests += 1;
    counters.b2BytesRead += slice.length;
    res.statusCode = 206;
    res.setHeader('content-range', `bytes ${parsedRange.start}-${parsedRange.end}/${bytes.length}`);
    res.setHeader('content-length', String(slice.length));
    res.setHeader('accept-ranges', 'bytes');
    res.setHeader('x-yataverse-b2-backed-only', 'true');
    res.setHeader('x-yataverse-r2-used', 'false');
    res.end(slice);
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', () => resolveListen());
  });
  const addr = server.address() as AddressInfo;
  assert.notEqual(addr.port, 8788, 'Must never bind port 8788');

  const fetchImpl: typeof fetch = async (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const u = new URL(rawUrl);
    if (u.host !== B2_LOOPBACK_HOST) {
      throw new Error(`unexpected-outbound-host:${u.host}`);
    }
    const headers = new Headers(init?.headers);
    headers.delete('host');
    return globalThis.fetch(`http://127.0.0.1:${addr.port}${u.pathname}${u.search}`, {
      method: init?.method ?? 'GET',
      headers,
      signal: init?.signal,
      redirect: init?.redirect,
    });
  };

  return {
    port: addr.port,
    counters,
    fetchImpl,
    close: () => new Promise<void>((resolveClose) => server.close(() => resolveClose())),
  };
}

interface SqlRouteResponse {
  readonly ok: boolean;
  readonly rowCount: number;
  readonly rows: Array<Record<string, unknown>>;
  readonly sqlStats: {
    readonly carReadCalls: number;
    readonly groupsPruned: number;
  };
  readonly telemetry: {
    readonly rangeRequests: number;
    readonly edgeCacheHits: number;
    readonly edgeCacheMisses: number;
  };
}

/**
 * Measure exact SQL, B2 HTTP Range, and CARv2 block read counts through the real Worker
 * `/ontology/v2/sql/<packCid>` path against a loopback B2 Range server with a cold L0 cache.
 */
export async function measureYataverseSqlScale(
  objectCount: number,
  mode: PerfMode = 'batched',
): Promise<ScaleMeasurement> {
  const built = buildPerfSnapshotArchive(objectCount);
  const objects = new Map<string, Uint8Array>();
  objects.set(`${B2_PREFIX}snapshot-v2-packs/${built.packCid}`, built.archiveBytes);

  const b2Server = await startLoopbackB2Server(objects);
  const edgeCache = new MemoryEdgeSegmentCache();
  const env: Record<string, unknown> = {
    B2_ENDPOINT: `https://${B2_LOOPBACK_HOST}`,
    B2_BUCKET,
    B2_PREFIX,
    B2_KEY_ID: 'loopback-perf-kid',
    B2_APP_KEY: 'loopback-perf-secret',
    SNAPSHOT_V2_PREFETCH_BYTES: '65536',
    SNAPSHOT_V2_EDGE_SEGMENT_BYTES: '65536',
  };
  const deps = { fetchImpl: b2Server.fetchImpl, edgeCache };
  const retention = resolveB2PayloadRetention();

  const runSql = async (sql: string, params?: Record<string, unknown>): Promise<SqlRouteResponse> => {
    const res = await handle(
      new Request(`https://yataverse.com/ontology/v2/sql/${built.packCid}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(params ? { sql, params } : { sql }),
      }),
      env,
      deps,
    );
    const body = (await res.json()) as SqlRouteResponse;
    assert.equal(res.status, 200, `SQL route failed (${res.status}): ${JSON.stringify(body)}`);
    assert.equal(body.ok, true);
    return body;
  };

  let sqlQueries = 0;
  let workerReportedRangeRequests = 0;
  let carv2BlockReads = 0;
  let carv2ReadCalls = 0;
  let groupsPrunedTotal = 0;
  let edgeCacheHits = 0;
  let edgeCacheMisses = 0;

  const recordQuery = (body: SqlRouteResponse): void => {
    sqlQueries += 1;
    workerReportedRangeRequests += body.telemetry.rangeRequests;
    carv2ReadCalls += body.sqlStats.carReadCalls;
    carv2BlockReads += Math.max(0, body.sqlStats.carReadCalls - CARV2_OPEN_READ_CALLS);
    groupsPrunedTotal += body.sqlStats.groupsPruned;
    edgeCacheHits += body.telemetry.edgeCacheHits;
    edgeCacheMisses += body.telemetry.edgeCacheMisses;
  };

  try {
    if (mode === 'batched') {
      const q1 = await runSql('SELECT eid, name, byte_size FROM entities ORDER BY eid ASC');
      assert.equal(q1.rowCount, objectCount);
      recordQuery(q1);

      const q2 = await runSql(
        'SELECT domain, COUNT(*) AS object_count, SUM(byte_size) AS total_bytes FROM entities GROUP BY domain ORDER BY domain ASC',
      );
      const totalGrouped = q2.rows.reduce((sum, row) => sum + Number(row.object_count), 0);
      assert.equal(totalGrouped, objectCount);
      recordQuery(q2);

      if (objectCount >= PERF_BOUNDS.tenN.objectCount) {
        const q3 = await runSql(
          'SELECT eid, name, byte_size FROM entities WHERE byte_size >= @minSize ORDER BY eid ASC',
          { minSize: 15_000 },
        );
        assert.equal(q3.rowCount, objectCount - 149);
        assert.ok(q3.sqlStats.groupsPruned >= 1, 'expected zone-map pruning on selective 10N query');
        recordQuery(q3);
      }
    } else {
      const list = await runSql('SELECT eid FROM entities ORDER BY eid ASC');
      assert.equal(list.rowCount, objectCount);
      recordQuery(list);
      for (const row of list.rows) {
        const detail = await runSql(
          'SELECT eid, name, byte_size FROM entities WHERE eid = @eid',
          { eid: Number(row.eid) },
        );
        assert.equal(detail.rowCount, 1);
        recordQuery(detail);
      }
    }

    assert.equal(
      b2Server.counters.b2RangeRequests,
      workerReportedRangeRequests,
      'loopback B2 Range request count must match Worker telemetry',
    );

    const hasR2Binding = Object.keys(env).some((k) => /\bR2\b|_R2$|^R2_/.test(k));
    const hasDoBinding = Object.keys(env).some((k) => /\bDO\b|DURABLE|_DO$|^DO_/.test(k));

    return {
      objectCount,
      mode,
      packCid: built.packCid,
      manifestCid: built.manifestCid,
      archiveBytesTotal: built.archiveBytes.length,
      sqlQueries,
      b2RangeRequests: b2Server.counters.b2RangeRequests,
      workerReportedRangeRequests,
      b2BytesRead: b2Server.counters.b2BytesRead,
      headRequests: b2Server.counters.headRequests,
      fullBucketScans: b2Server.counters.fullBucketScans,
      carv2BlockReads,
      carv2ReadCalls,
      groupsPrunedTotal,
      edgeCacheHits,
      edgeCacheMisses,
      r2Used: hasR2Binding,
      durableObjectsUsed: hasDoBinding,
      b2BackedOnly: true,
      fullTextBytesHeld: retention.fullTextBytesHeld,
      wallClockMs: UNMEASURED,
      liveWanB2LatencyMs: UNMEASURED,
    };
  } finally {
    await b2Server.close();
  }
}

function checkCommonInvariants(
  scale: 'N' | '10N',
  m: ScaleMeasurement,
  violations: PerfContractViolation[],
): void {
  if (m.fullBucketScans !== 0) {
    violations.push({ scale, metric: 'fullBucketScans', actual: m.fullBucketScans, limit: '=== 0', reason: 'unbounded bucket scan or full-object GET detected' });
  }
  if (m.r2Used !== false) {
    violations.push({ scale, metric: 'r2Used', actual: m.r2Used, limit: '=== false', reason: 'Cloudflare R2 is forbidden for Yataverse' });
  }
  if (m.durableObjectsUsed !== false) {
    violations.push({ scale, metric: 'durableObjectsUsed', actual: m.durableObjectsUsed, limit: '=== false', reason: 'Durable Objects are forbidden for Yataverse' });
  }
  if (m.fullTextBytesHeld !== 0) {
    violations.push({ scale, metric: 'fullTextBytesHeld', actual: m.fullTextBytesHeld, limit: '=== 0', reason: 'default retention must remain metadata-only' });
  }
  if (m.wallClockMs !== UNMEASURED) {
    violations.push({ scale, metric: 'wallClockMs', actual: m.wallClockMs, limit: `=== '${UNMEASURED}'`, reason: 'AWAI-18 forbids coercing unmeasured wall-clock time' });
  }
  if (m.liveWanB2LatencyMs !== UNMEASURED) {
    violations.push({ scale, metric: 'liveWanB2LatencyMs', actual: m.liveWanB2LatencyMs, limit: `=== '${UNMEASURED}'`, reason: 'AWAI-18 forbids coercing unmeasured live WAN B2 latency' });
  }
}

/** Fail-closed evaluator enforcing canonical `perf-awai-network-yataverse-sql` N/10N bounds. */
export function evaluatePerfContract(
  scaleN: ScaleMeasurement,
  scale10N: ScaleMeasurement,
): PerfContractEvaluation {
  const violations: PerfContractViolation[] = [];

  if (scaleN.objectCount !== PERF_BOUNDS.N.objectCount) {
    violations.push({ scale: 'N', metric: 'objectCount', actual: scaleN.objectCount, limit: `=== ${PERF_BOUNDS.N.objectCount}`, reason: 'unexpected N object count' });
  }
  if (scaleN.sqlQueries > PERF_BOUNDS.N.maxSqlQueries) {
    violations.push({ scale: 'N', metric: 'sqlQueries', actual: scaleN.sqlQueries, limit: `<= ${PERF_BOUNDS.N.maxSqlQueries}`, reason: 'N SQL query bound exceeded (possible N+1)' });
  }
  if (scaleN.b2RangeRequests > PERF_BOUNDS.N.maxB2RangeRequests) {
    violations.push({ scale: 'N', metric: 'b2RangeRequests', actual: scaleN.b2RangeRequests, limit: `<= ${PERF_BOUNDS.N.maxB2RangeRequests}`, reason: 'N B2 Range HTTP round-trip bound exceeded' });
  }
  if (scaleN.carv2BlockReads > PERF_BOUNDS.N.maxCarv2BlockReads) {
    violations.push({ scale: 'N', metric: 'carv2BlockReads', actual: scaleN.carv2BlockReads, limit: `<= ${PERF_BOUNDS.N.maxCarv2BlockReads}`, reason: 'N CARv2 block read bound exceeded' });
  }
  checkCommonInvariants('N', scaleN, violations);

  if (scale10N.objectCount !== PERF_BOUNDS.tenN.objectCount) {
    violations.push({ scale: '10N', metric: 'objectCount', actual: scale10N.objectCount, limit: `=== ${PERF_BOUNDS.tenN.objectCount}`, reason: 'unexpected 10N object count' });
  }
  if (scale10N.sqlQueries > PERF_BOUNDS.tenN.maxSqlQueries) {
    violations.push({ scale: '10N', metric: 'sqlQueries', actual: scale10N.sqlQueries, limit: `<= ${PERF_BOUNDS.tenN.maxSqlQueries}`, reason: '10N SQL query bound exceeded (possible N+1)' });
  }
  if (scale10N.b2RangeRequests > PERF_BOUNDS.tenN.maxB2RangeRequests) {
    violations.push({ scale: '10N', metric: 'b2RangeRequests', actual: scale10N.b2RangeRequests, limit: `<= ${PERF_BOUNDS.tenN.maxB2RangeRequests}`, reason: '10N B2 Range HTTP round-trip bound exceeded' });
  }
  checkCommonInvariants('10N', scale10N, violations);

  return {
    ok: violations.length === 0,
    violations,
    authorityInvariants: {
      proposalOnly: true,
      grantsAuthority: false,
      dataEqualsAuthority: false,
    },
  };
}

export async function runPerfYataverseSql(): Promise<PerfContractReport> {
  const scaleN = await measureYataverseSqlScale(PERF_BOUNDS.N.objectCount, 'batched');
  const scale10N = await measureYataverseSqlScale(PERF_BOUNDS.tenN.objectCount, 'batched');
  const evaluation = evaluatePerfContract(scaleN, scale10N);
  return {
    schema: PERF_CONTRACT_SCHEMA,
    contractId: PERF_CONTRACT_ID,
    scope: HANDAN_SCOPE,
    ok: evaluation.ok,
    bounds: PERF_BOUNDS,
    scaleN,
    scale10N,
    evaluation,
    authorityInvariants: evaluation.authorityInvariants,
  };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  let json = false;
  for (const arg of argv) {
    if (arg === '--check') continue;
    else if (arg === '--json') json = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  const report = await runPerfYataverseSql();
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`${PERF_CONTRACT_ID}: ${report.ok ? 'PASS' : 'FAIL'}`);
    console.log(
      `  N=${report.scaleN.objectCount}: sql=${report.scaleN.sqlQueries}/${PERF_BOUNDS.N.maxSqlQueries}, b2Range=${report.scaleN.b2RangeRequests}/${PERF_BOUNDS.N.maxB2RangeRequests}, carv2Blocks=${report.scaleN.carv2BlockReads}/${PERF_BOUNDS.N.maxCarv2BlockReads}, carv2Calls=${report.scaleN.carv2ReadCalls}, fullScans=${report.scaleN.fullBucketScans}, r2Used=${report.scaleN.r2Used}, doUsed=${report.scaleN.durableObjectsUsed}`,
    );
    console.log(
      `  10N=${report.scale10N.objectCount}: sql=${report.scale10N.sqlQueries}/${PERF_BOUNDS.tenN.maxSqlQueries}, b2Range=${report.scale10N.b2RangeRequests}/${PERF_BOUNDS.tenN.maxB2RangeRequests}, carv2Blocks=${report.scale10N.carv2BlockReads}, carv2Calls=${report.scale10N.carv2ReadCalls}, pruned=${report.scale10N.groupsPrunedTotal}, fullScans=${report.scale10N.fullBucketScans}, r2Used=${report.scale10N.r2Used}, doUsed=${report.scale10N.durableObjectsUsed}`,
    );
    if (!report.ok) {
      for (const v of report.evaluation.violations) {
        console.error(`  [VIOLATION] ${v.scale}.${v.metric}=${String(v.actual)} (limit ${v.limit}): ${v.reason}`);
      }
    }
  }
  if (!report.ok) process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
