#!/usr/bin/env node
/**
 * Comprehensive + Live Backblaze B2 E2E Benchmark Suite for Yataverse `snapshot/v2`
 * (`AWAI-4435`, Wave 2: `yv-optimal-backend-and-bench`).
 *
 * Measures 3 real-shape Kotoba ontology corpora (`2,746`, `16,384`, `100,000` entities)
 * across all 6 arms (A: Legacy snapshot/v1 + Whole-CAR JWE, B: 1-Block-Per-Object B2,
 * C: CARv2 0x0401 Range Sweep, D: CARv2 + Per-Page Zstd pure-TS vs node:zlib,
 * E: Private Per-Page AEAD vs Whole-CAR JWE, F: Live Backblaze B2 E2E over HTTPS Range)
 * plus a verified 2026 cost model.
 *
 * Secret hygiene:
 * - Reads `~/.config/yataverse/gateway-key.json` solely for live B2 SigV4 signing.
 * - NEVER prints, logs, serializes, or writes `applicationKeyId`, `applicationKey`,
 *   SigV4 signatures, or `Authorization` headers to stdout or evidence files.
 * - Runs an automated secret-leak assertion over every generated evidence artifact.
 */

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';

import { rawCid } from '../src/cid.mts';
import { signV4, regionFromEndpoint, sha256Hex } from '../src/sigv4.mts';
import { buildOntologySnapshot, verifyOntologySnapshot, DEFAULT_LIMITS, OntologyError } from '../src/ontology.mts';
import { executeSql } from '../src/ontology-sql.mts';
import { sealPrivateOntologyCar, openPrivateOntologyCar } from '../src/osdk/private-ontology-car.mts';
import {
  CarV2Reader,
  CidLink,
  ExactF64,
  encodeRawBlock,
  encodeUtf8,
  maybeDecompressPageBlock,
  sealPrivateSnapshotV2,
  writeSnapshotV2,
  zstdDecompress,
  type EdgeRecord,
  type EntityRecord,
  type SnapshotV2Profile,
} from '../src/snapshot-v2/index.mts';
import { createNodeZstdCodec } from '../src/snapshot-v2/zstd-node-codec.mts';
import { handle } from '../worker/src/index.mts';
import {
  HEADER_B2_BYTES_READ,
  HEADER_B2_RANGE_REQUESTS,
  HEADER_EDGE_CACHE_HITS,
  HEADER_EDGE_CACHE_MISSES,
  HEADER_PACK_TOTAL_BYTES,
  MemoryEdgeSegmentCache,
} from '../worker/src/b2-range.mts';

const OUT_DIR = path.resolve(process.cwd(), 'docs/evidence/snapshot-v2-b2-range-bench-20261214');
const B2_BENCH_PREFIX = 'ipld/bench-snapshot-v2-20261214';
const MAX_TOTAL_LIVE_UPLOAD_BYTES = 250 * 1024 * 1024;
const WARMUP_ITERS = 2;
const TIMED_ITERS = 7;

const SCHEMA_CID = new CidLink(
  'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy',
  ':cid/ontology',
);

const DUMMY_ENV_BASE: Record<string, unknown> = {
  B2_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
  B2_BUCKET: 'bench-bucket',
  B2_PREFIX: 'ipld/',
  B2_KEY_ID: 'bench-local-key-id',
  B2_APP_KEY: 'bench-local-app-key',
  SNAPSHOT_V2_MAX_SUBREQUESTS: '45',
  SNAPSHOT_V2_MAX_BYTES_READ: String(32 * 1024 * 1024),
};

// ── Deterministic Seeded PRNG & Real-Shape Kotoba Corpus Generator ───────────

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface CorpusStats {
  readonly name: string;
  readonly entityCount: number;
  readonly edgeCount: number;
  readonly datomCount: number;
  readonly maxInDegree: number;
  readonly distinctTargets: number;
  readonly singletonTargets: number;
  readonly singletonTargetRatio: number;
}

interface GeneratedCorpus {
  readonly stats: CorpusStats;
  readonly entities: EntityRecord[];
  readonly edges: EdgeRecord[];
}

/**
 * Generate deterministic Kotoba ontology graphs matching KOTOBA-984 real-repo shape:
 * heavy-tailed hub (`max_in_degree ~460` at 2,746 entities), ~48.6% singleton targets,
 * ~2.126 edges/entity, 12 scalar attributes/entity -> ~14.126 datoms/entity.
 */
function generateRealShapeCorpus(
  name: string,
  entityCount: number,
  targetEdgeCount: number,
  hubInDegree: number,
  seed: number,
): GeneratedCorpus {
  const rng = mulberry32(seed);
  const classes = [
    ':kotoba/CompatModule',
    ':kotoba/CompatModule',
    ':kotoba/CompatModule',
    ':kotoba/NativeModule',
    ':kotoba/SpecModule',
    ':kotoba/OntologyModule',
  ];
  const domains = [
    'core', 'ipld', 'lang', 'osdk', 'runtime', 'net', 'storage', 'ui',
    'vm', 'security', 'compiler', 'query', 'graph', 'codec', 'sync', 'bench',
  ];
  const relKinds = [':kotoba/requires', ':kotoba/declares-ref', ':kotoba/references-authority'];

  const srcCids: CidLink[] = [];
  for (let i = 0; i < 64; i++) {
    srcCids.push(new CidLink(encodeRawBlock(encodeUtf8(`kotoba-source-template-${i}`)).cid, ':cid/source-form'));
  }

  const entities: EntityRecord[] = new Array(entityCount);
  for (let i = 1; i <= entityCount; i++) {
    const dom = domains[i % domains.length];
    const cls = classes[i % classes.length];
    const logUniform = Math.exp(Math.log(512) + rng() * (Math.log(240_000) - Math.log(512)));
    const byteSize = BigInt(Math.max(512, Math.floor(logUniform)));
    const lineCount = BigInt(Math.max(8, Math.floor(Number(byteSize) / 38)));
    const symbolCount = BigInt(1 + (i % 48));
    const exportCount = BigInt(i % 16);
    const commentRatio = ExactF64.fromNumber(Math.round((0.05 + rng() * 0.4) * 1000) / 1000);
    entities[i - 1] = {
      eid: BigInt(i),
      entityClass: cls,
      name: `${dom}.mod_${String(i).padStart(6, '0')}`,
      domain: dom,
      relPath: `lang/${dom}/mod_${String(i).padStart(6, '0')}.kotoba`,
      byteSize,
      lineCount,
      symbolCount,
      exportCount,
      commentRatio,
      isPureForm: (i & 1) === 0,
      hasExports: exportCount > 0n,
      sourceCid: srcCids[i % srcCids.length],
      txEpoch: 1n,
    };
  }

  const edgeKeys = new Set<string>();
  const edges: EdgeRecord[] = [];
  const inDegree = new Int32Array(entityCount + 1);

  const tryAddEdge = (src: number, dst: number, relIdx: number): boolean => {
    if (src === dst || src < 1 || src > entityCount || dst < 1 || dst > entityCount) return false;
    const relKind = relKinds[relIdx];
    const k = `${src}:${relIdx}:${dst}`;
    if (edgeKeys.has(k)) return false;
    edgeKeys.add(k);
    edges.push({ srcEid: BigInt(src), relKind, dstEid: BigInt(dst) });
    inDegree[dst] += 1;
    return true;
  };

  // 1. Primary hub (eid=1) receives `hubInDegree` incoming edges (matching KOTOBA-984 ~460)
  const effectiveHub = Math.min(entityCount - 1, hubInDegree);
  for (let s = 2; s <= effectiveHub + 1; s++) {
    tryAddEdge(s, 1, 0);
  }
  // Secondary hubs (eids 2..12) with decaying in-degree
  for (let h = 2; h <= Math.min(12, entityCount - 1); h++) {
    const deg = Math.max(8, Math.floor(effectiveHub / (h * 1.4)));
    for (let k = 0; k < deg && edges.length < targetEdgeCount; k++) {
      const s = 1 + ((h * 97 + k * 7) % entityCount);
      tryAddEdge(s, h, k % 3);
    }
  }

  // 2. Ensure deterministic 2-hop traversal chain from eid=100 (and eid=10)
  for (const anchor of [10, 100]) {
    if (anchor + 6 <= entityCount) {
      tryAddEdge(anchor, anchor + 1, 0);
      tryAddEdge(anchor, anchor + 2, 0);
      tryAddEdge(anchor + 1, anchor + 3, 0);
      tryAddEdge(anchor + 1, anchor + 4, 0);
      tryAddEdge(anchor + 2, anchor + 5, 0);
      tryAddEdge(anchor + 2, anchor + 6, 0);
    }
  }

  // 3. Allocate ~48.6% singleton targets across distinct target nodes
  const targetDistinct = Math.min(entityCount - 1, Math.floor(entityCount * 0.72));
  const singletonQuota = Math.floor(targetDistinct * 0.486);
  const singletonStart = Math.max(20, entityCount - singletonQuota);
  for (let dst = singletonStart; dst <= entityCount && edges.length < targetEdgeCount; dst++) {
    if (inDegree[dst] === 0) {
      const src = 1 + ((dst * 131 + 17) % (singletonStart - 1));
      tryAddEdge(src, dst, dst % 3 === 0 ? 1 : 0);
    }
  }

  // 4. Fill remaining edges with Zipfian / heavy-tailed distribution over non-singleton pool [2..singletonStart-1]
  const poolSize = Math.max(10, singletonStart - 2);
  let attempts = 0;
  while (edges.length < targetEdgeCount && attempts < targetEdgeCount * 10) {
    attempts += 1;
    const src = 1 + Math.floor(rng() * entityCount);
    const u = rng();
    // Power-law bias toward lower eids in pool
    const dst = 2 + Math.floor(Math.pow(u, 2.2) * poolSize);
    const relIdx = rng() < 0.65 ? 0 : rng() < 0.85 ? 1 : 2;
    tryAddEdge(src, dst, relIdx);
  }

  let maxIn = 0;
  let distinctTargets = 0;
  let singletonTargets = 0;
  for (let i = 1; i <= entityCount; i++) {
    if (inDegree[i] > 0) {
      distinctTargets += 1;
      if (inDegree[i] === 1) singletonTargets += 1;
      if (inDegree[i] > maxIn) maxIn = inDegree[i];
    }
  }

  return {
    stats: {
      name,
      entityCount,
      edgeCount: edges.length,
      datomCount: entityCount * 12 + edges.length,
      maxInDegree: maxIn,
      distinctTargets,
      singletonTargets,
      singletonTargetRatio: distinctTargets > 0 ? Number((singletonTargets / distinctTargets).toFixed(4)) : 0,
    },
    entities,
    edges,
  };
}

// ── Statistics Helpers ───────────────────────────────────────────────────────

interface TimingSummary {
  readonly iterations: number;
  readonly minMs: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly meanMs: number;
  readonly maxMs: number;
  readonly failures: number;
  readonly failureRate: number;
}

function summarizeLatencies(samplesMs: readonly number[], failures = 0): TimingSummary {
  const total = samplesMs.length + failures;
  if (samplesMs.length === 0) {
    return {
      iterations: total,
      minMs: 0,
      p50Ms: 0,
      p95Ms: 0,
      meanMs: 0,
      maxMs: 0,
      failures,
      failureRate: total > 0 ? Number((failures / total).toFixed(4)) : 0,
    };
  }
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const pct = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))];
  const sum = sorted.reduce((acc, x) => acc + x, 0);
  const r3 = (x: number) => Number(x.toFixed(3));
  return {
    iterations: total,
    minMs: r3(sorted[0]),
    p50Ms: r3(pct(0.5)),
    p95Ms: r3(pct(0.95)),
    meanMs: r3(sum / sorted.length),
    maxMs: r3(sorted[sorted.length - 1]),
    failures,
    failureRate: total > 0 ? Number((failures / total).toFixed(4)) : 0,
  };
}

async function benchAsync<T>(
  fn: () => Promise<T>,
  warmup = WARMUP_ITERS,
  iters = TIMED_ITERS,
): Promise<{ timing: TimingSummary; lastResult: T | null; lastError: string | null }> {
  let lastResult: T | null = null;
  let lastError: string | null = null;
  for (let i = 0; i < warmup; i++) {
    try {
      lastResult = await fn();
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
  }
  const samples: number[] = [];
  let failures = 0;
  for (let i = 0; i < iters; i++) {
    const t0 = performance.now();
    try {
      lastResult = await fn();
      samples.push(performance.now() - t0);
    } catch (e) {
      failures += 1;
      lastError = e instanceof Error ? e.message : String(e);
    }
  }
  return { timing: summarizeLatencies(samples, failures), lastResult, lastError };
}

function benchSync<T>(
  fn: () => T,
  warmup = WARMUP_ITERS,
  iters = TIMED_ITERS,
): { timing: TimingSummary; lastResult: T | null; lastError: string | null } {
  let lastResult: T | null = null;
  let lastError: string | null = null;
  for (let i = 0; i < warmup; i++) {
    try {
      lastResult = fn();
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
  }
  const samples: number[] = [];
  let failures = 0;
  for (let i = 0; i < iters; i++) {
    const t0 = performance.now();
    try {
      lastResult = fn();
      samples.push(performance.now() - t0);
    } catch (e) {
      failures += 1;
      lastError = e instanceof Error ? e.message : String(e);
    }
  }
  return { timing: summarizeLatencies(samples, failures), lastResult, lastError };
}

// ── In-Process HTTP S3 Range + Per-Block Server (Simulated RTT) ──────────────

interface LocalS3Server {
  readonly baseUrl: string;
  readonly fetchImpl: typeof fetch;
  setRttMs(ms: number): void;
  putPack(packCid: string, bytes: Uint8Array, isPrivate?: boolean): void;
  putBlocks(blocks: ReadonlyMap<string, Uint8Array>): void;
  resetCounts(): void;
  counts(): { requests: number; bytesSent: number };
  close(): Promise<void>;
}

async function startLocalS3Server(): Promise<LocalS3Server> {
  const packs = new Map<string, Uint8Array>();
  const ipfsBlocks = new Map<string, Uint8Array>();
  let rttMs = 0;
  let requests = 0;
  let bytesSent = 0;

  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  const server = http.createServer(async (req, res) => {
    if (rttMs > 0) await sleep(rttMs);
    requests += 1;
    const urlPath = (req.url ?? '/').split('?')[0];

    // 1-block-per-object route: GET /ipfs/<cid>
    if (urlPath.startsWith('/ipfs/')) {
      const cid = urlPath.slice('/ipfs/'.length);
      const data = ipfsBlocks.get(cid);
      if (!data) {
        res.writeHead(404);
        res.end();
        return;
      }
      bytesSent += data.length;
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': String(data.length),
      });
      res.end(data);
      return;
    }

    // S3 Range route matching worker/src/store.mts path style:
    // /<bucket>/ipld/snapshot-v2-packs/<packCid> or /<bucket>/ipld/private-snapshot-v2-packs/<packCid>
    const data = packs.get(urlPath);
    if (!data) {
      res.writeHead(404);
      res.end();
      return;
    }
    if (req.method === 'HEAD') {
      res.writeHead(200, {
        'content-length': String(data.length),
        'accept-ranges': 'bytes',
      });
      res.end();
      return;
    }
    const rangeHdr = req.headers.range;
    if (typeof rangeHdr === 'string') {
      const m = /^bytes=(\d+)-(\d*)$/.exec(rangeHdr.trim());
      if (!m) {
        res.writeHead(416);
        res.end();
        return;
      }
      const start = Number(m[1]);
      const end = m[2] === '' ? data.length - 1 : Math.min(data.length - 1, Number(m[2]));
      if (start >= data.length || end < start) {
        res.writeHead(416);
        res.end();
        return;
      }
      const slice = data.subarray(start, end + 1);
      bytesSent += slice.length;
      res.writeHead(206, {
        'content-type': 'application/octet-stream',
        'content-range': `bytes ${start}-${end}/${data.length}`,
        'content-length': String(slice.length),
        'accept-ranges': 'bytes',
      });
      res.end(slice);
      return;
    }

    bytesSent += data.length;
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': String(data.length),
    });
    res.end(data);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('failed to bind local S3 server');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const fetchImpl: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    return fetch(`${baseUrl}${u.pathname}${u.search}`, init);
  }) as typeof fetch;

  return {
    baseUrl,
    fetchImpl,
    setRttMs(ms: number) {
      rttMs = ms;
    },
    putPack(packCid: string, bytes: Uint8Array, isPrivate = false) {
      const key = isPrivate
        ? `/bench-bucket/ipld/snapshot-v2-private-packs/${packCid}`
        : `/bench-bucket/ipld/snapshot-v2-packs/${packCid}`;
      packs.set(key, bytes);
    },
    putBlocks(blocks: ReadonlyMap<string, Uint8Array>) {
      for (const [cid, bytes] of blocks.entries()) {
        ipfsBlocks.set(cid, bytes);
      }
    },
    resetCounts() {
      requests = 0;
      bytesSent = 0;
    },
    counts() {
      return { requests, bytesSent };
    },
    async close() {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    },
  };
}

// ── Worker Route Invocation Helpers ──────────────────────────────────────────

interface WorkerOpResult {
  readonly status: number;
  readonly rangeRequests: number;
  readonly bytesRead: number;
  readonly totalPackBytes: number;
  readonly edgeCacheHits: number;
  readonly edgeCacheMisses: number;
  readonly body: Record<string, unknown>;
}

async function runWorkerRoute(
  req: Request,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
): Promise<WorkerOpResult> {
  const res = await handle(req, env, deps);
  const body = (await res.json()) as Record<string, unknown>;
  return {
    status: res.status,
    rangeRequests: Number(res.headers.get(HEADER_B2_RANGE_REQUESTS) ?? 0),
    bytesRead: Number(res.headers.get(HEADER_B2_BYTES_READ) ?? 0),
    totalPackBytes: Number(res.headers.get(HEADER_PACK_TOTAL_BYTES) ?? 0),
    edgeCacheHits: Number(res.headers.get(HEADER_EDGE_CACHE_HITS) ?? 0),
    edgeCacheMisses: Number(res.headers.get(HEADER_EDGE_CACHE_MISSES) ?? 0),
    body,
  };
}

function makePublicOpRequest(packCid: string, op: string, scaleEntityCount: number): Request {
  const midEid = Math.floor(scaleEntityCount / 2);
  if (op === 'manifest') {
    return new Request(`https://yataverse.com/ontology/v2/manifest/${packCid}`, { method: 'GET' });
  }
  if (op === 'pointLookup') {
    return new Request(`https://yataverse.com/ontology/v2/query/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'pointLookup', eid: midEid }),
    });
  }
  if (op === 'rangeScan') {
    return new Request(`https://yataverse.com/ontology/v2/query/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'rangeScan', lo: 50_000, hi: 52_000, preferColumnZoneMap: true }),
    });
  }
  if (op === 'projectColumns') {
    return new Request(`https://yataverse.com/ontology/v2/query/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'projectColumns', offset: 0, limit: 500 }),
    });
  }
  if (op === 'traverse2Hop') {
    return new Request(`https://yataverse.com/ontology/v2/query/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'traverse2Hop', startEid: 100, relKind: ':kotoba/requires' }),
    });
  }
  // sql
  return new Request(`https://yataverse.com/ontology/v2/sql/${packCid}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sql: 'SELECT eid, name, byte_size FROM entities WHERE byte_size >= @min_size ORDER BY eid ASC',
      params: { min_size: 100_000 },
      eidRange: { lo: 1, hi: Math.min(scaleEntityCount + 1, 513) },
      columns: ['eid', 'class', 'name', 'byte_size'],
      includeCsrLinkTables: false,
      limit: 50,
    }),
  });
}

// ── Arm A: Legacy snapshot/v1 + Whole-CAR JWE + Ceiling Refusals ─────────────

async function runArmA(corpus2746: GeneratedCorpus) {
  console.log('[Arm A] Running Legacy snapshot/v1 + Whole-CAR JWE + ceiling refusals...');
  const buildV1Spec = (factCount: number) => ({
    id: `bench-v1-${factCount}`,
    createdAt: '2026-12-14T00:00:00Z',
    objectTypes: [
      {
        id: 'module',
        name: 'Kotoba Module',
        attributes: {
          name: 'string',
          domain: 'keyword',
          rel_path: 'string',
          byte_size: 'number',
          line_count: 'number',
        },
        key: ['name'],
      },
    ],
    connectors: [
      {
        id: 'kotoba.repo',
        name: 'Kotoba Repo Connector',
        objectType: 'module',
        status: 'implemented',
      },
    ],
    facts: Array.from({ length: factCount }, (_, i) => {
      const e = corpus2746.entities[i % corpus2746.entities.length];
      return {
        id: `mod-${i + 1}`,
        connectorId: 'kotoba.repo',
        name: `${e.name}-${i + 1}`,
        domain: e.domain,
        rel_path: e.relPath,
        byte_size: Number(e.byteSize),
        line_count: Number(e.lineCount),
      };
    }),
  });

  // 1. Measure admitted real-repo-2746 object-row count (2,746 object facts)
  const spec2746 = buildV1Spec(2746);
  const tBuild0 = performance.now();
  const snap2746 = buildOntologySnapshot(spec2746);
  const buildMs = Number((performance.now() - tBuild0).toFixed(3));
  const carBytes: Uint8Array = snap2746.carBytes;

  const verifyBench = benchSync(() => verifyOntologySnapshot(carBytes, { expectedBasisCid: snap2746.basisCid }));
  if (!verifyBench.lastResult) throw new Error(`Arm A verifyOntologySnapshot failed: ${verifyBench.lastError}`);
  const verifiedSnap = verifyBench.lastResult;
  const sqlBench = benchSync(() =>
    executeSql(verifiedSnap, "SELECT id, name, byte_size FROM module WHERE id = 'mod-1373'", {
      basisCid: verifiedSnap.basisCid,
    }),
  );

  // Whole-CAR JWE encryption & decryption (must download + decrypt 100% of CAR even for 1 row!)
  const jweKey = crypto.randomBytes(32).toString('base64url');
  const ontologyRid = 'ri.ontology.main.ontology.bench-v1';
  const sealBench = await benchAsync(async () => sealPrivateOntologyCar(carBytes, ontologyRid, jweKey));
  if (!sealBench.lastResult) throw new Error(`Arm A sealPrivateOntologyCar failed: ${sealBench.lastError}`);
  const jweEnvelope = new TextEncoder().encode(sealBench.lastResult.envelope);
  const openJweBench = await benchAsync(async () => {
    const opened = await openPrivateOntologyCar(
      jweEnvelope,
      ontologyRid,
      snap2746.basisCid,
      jweKey,
      DEFAULT_LIMITS,
    );
    executeSql(opened, "SELECT id, name, byte_size FROM module WHERE id = 'mod-1373'", {
      basisCid: opened.basisCid,
    });
    return opened.basisCid;
  });

  // 2. Explicitly verify fail-closed ceiling refusals:
  //    - Worker limit: maxFacts = 10,000
  //    - CLI DEFAULT_LIMITS: maxFacts = 20,000
  //    - Datom-level real-repo-2746 (38,790 facts)
  const testCeiling = (factCount: number, maxFactsCap: number) => {
    const t0 = performance.now();
    try {
      buildOntologySnapshot(buildV1Spec(factCount), { limits: { maxFacts: maxFactsCap } });
      return { factCount, maxFactsCap, refused: false, errorCode: null, detail: null, elapsedMs: Number((performance.now() - t0).toFixed(3)) };
    } catch (err) {
      const code = err instanceof OntologyError ? err.code : 'error';
      const detail = err instanceof Error ? err.message : String(err);
      return { factCount, maxFactsCap, refused: true, errorCode: code, detail, elapsedMs: Number((performance.now() - t0).toFixed(3)) };
    }
  };

  return {
    admittedObjectRows2746: {
      factCount: 2746,
      basisCid: snap2746.basisCid,
      carV1Bytes: carBytes.length,
      wholeCarJweBytes: jweEnvelope.length,
      buildMs,
      fullVerifyTiming: verifyBench.timing,
      inMemorySqlPointLookupTiming: sqlBench.timing,
      wholeCarJweSealTiming: sealBench.timing,
      wholeCarJweOpenAndPointLookupTiming: openJweBench.timing,
      bytesDownloadedForPointLookup: carBytes.length,
      bytesDecryptedForPrivatePointLookup: jweEnvelope.length,
      readAmplificationRatio: 1.0,
    },
    ceilingRefusals: {
      workerCap10000: testCeiling(10_001, 10_000),
      cliCap20000: testCeiling(20_001, DEFAULT_LIMITS.maxFacts),
      realRepo2746Datoms38790: testCeiling(corpus2746.stats.datomCount, DEFAULT_LIMITS.maxFacts),
    },
  };
}

// ── Arm B: 1-Block-Per-Object B2 `GET /ipfs/<cid>` (Serial vs Pipelined) ─────

async function runArmB(
  server: LocalS3Server,
  packBytes: Uint8Array,
  corpus: GeneratedCorpus,
) {
  console.log('[Arm B] Running 1-Block-Per-Object B2 GET /ipfs/<cid> (serial vs pipelined)...');
  const car = new CarV2Reader(packBytes);
  const payloadStart = car.dataOffset + car.headerFrameLength;
  const payloadLen = car.dataSize - car.headerFrameLength;
  const allBlocks = car.readContiguousRange(payloadStart, payloadLen, { verify: true });
  server.putBlocks(allBlocks);

  // Determine exact block CIDs touched by each op by tracing a clean CarV2Reader / BlockStore
  const { openSnapshotV2 } = await import('../src/snapshot-v2/index.mts');
  const traceBlockCids = (fn: (snap: ReturnType<typeof openSnapshotV2>) => void): string[] => {
    const touched: string[] = [];
    const seen = new Set<string>();
    const snap = openSnapshotV2(packBytes, { cacheBackedReads: true });
    const origGet = snap.carv2.getBlock.bind(snap.carv2);
    // Count manifest already fetched on open
    seen.add(snap.manifestCid);
    touched.push(snap.manifestCid);
    snap.carv2.getBlock = ((cid: string, opts?: { verify?: boolean }) => {
      if (!seen.has(cid)) {
        seen.add(cid);
        touched.push(cid);
      }
      return origGet(cid, opts);
    }) as typeof snap.carv2.getBlock;
    fn(snap);
    return touched;
  };

  const opBlocks: Record<string, string[]> = {
    manifest: [car.roots[0]],
    pointLookup: traceBlockCids((s) => {
      s.pointLookup(BigInt(Math.floor(corpus.stats.entityCount / 2)));
    }),
    rangeScan: traceBlockCids((s) => {
      s.rangeScanByteSize(50_000n, 52_000n, { preferColumnZoneMap: true });
    }),
    traverse2Hop: traceBlockCids((s) => {
      s.traverse2Hop(100n, ':kotoba/requires');
    }),
    projectColumns: traceBlockCids((s) => {
      s.projectColumns();
    }),
  };

  const fetchBlock = async (cid: string): Promise<number> => {
    const res = await fetch(`${server.baseUrl}/ipfs/${cid}`);
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.length;
  };

  const fetchSerial = async (cids: readonly string[], enforceCf50Limit: boolean) => {
    let bytes = 0;
    let subrequests = 0;
    for (const cid of cids) {
      subrequests += 1;
      if (enforceCf50Limit && subrequests > 50) {
        throw new Error(`cf-workers-free-50-subrequest-limit-exceeded (needed ${cids.length} blocks)`);
      }
      bytes += await fetchBlock(cid);
    }
    return { subrequests, bytes };
  };

  const fetchPipelined = async (cids: readonly string[], concurrency: number, enforceCf50Limit: boolean) => {
    let bytes = 0;
    let idx = 0;
    if (enforceCf50Limit && cids.length > 50) {
      // Simulate executing first 50 then failing on 51st
      throw new Error(`cf-workers-free-50-subrequest-limit-exceeded (needed ${cids.length} blocks)`);
    }
    const workers = Array.from({ length: Math.min(concurrency, cids.length) }, async () => {
      while (idx < cids.length) {
        const myIdx = idx++;
        bytes += await fetchBlock(cids[myIdx]);
      }
    });
    await Promise.all(workers);
    return { subrequests: cids.length, bytes };
  };

  const resultsByRtt: Record<string, unknown> = {};
  for (const rtt of [0, 25, 60, 120]) {
    server.setRttMs(rtt);
    const opsOut: Record<string, unknown> = {};
    for (const [opName, cids] of Object.entries(opBlocks)) {
      const exceedsCf50 = cids.length > 50;
      const totalBlockBytes = cids.reduce((acc, c) => acc + (allBlocks.get(c)?.length ?? 0), 0);
      // Avoid 45s waits on high-RTT serial 70+ block scans while still measuring real pipelined + CF50 refusal!
      const serialRun =
        exceedsCf50 && rtt >= 60
          ? await benchAsync(() => fetchSerial(cids, true), 1, TIMED_ITERS)
          : await benchAsync(() => fetchSerial(cids, false), 1, TIMED_ITERS);
      const pipelinedRun = await benchAsync(() => fetchPipelined(cids, 6, false), 1, TIMED_ITERS);

      opsOut[opName] = {
        blocksRequired: cids.length,
        totalBlockBytes,
        exceedsCfWorkersFree50SubrequestLimit: exceedsCf50,
        serial: {
          ...serialRun.timing,
          cappedAtCf50InRun: exceedsCf50 && rtt >= 60,
          subrequests: cids.length,
          bytesTransferred: totalBlockBytes,
          error: serialRun.lastError,
        },
        pipelinedConcurrency6: {
          ...pipelinedRun.timing,
          subrequests: cids.length,
          bytesTransferred: totalBlockBytes,
        },
      };
    }
    resultsByRtt[`rtt_${rtt}ms`] = opsOut;
  }
  server.setRttMs(0);

  return {
    corpus: corpus.stats.name,
    totalPackBlocks: allBlocks.size,
    totalPackBytes: packBytes.length,
    byRtt: resultsByRtt,
  };
}

// ── Arm C: CARv2 0x0401 True HTTP Range Sweep ────────────────────────────────

async function runArmC(
  server: LocalS3Server,
  corpus2746: GeneratedCorpus,
  corpus16384: GeneratedCorpus,
  corpus100000: GeneratedCorpus,
  packs: {
    pack2746Raw: Uint8Array;
    pack16384Raw: Uint8Array;
    pack100000Zstd: Uint8Array;
  },
) {
  console.log('[Arm C] Running CARv2 0x0401 Range pageSize & prefetch/segmentBytes sweep...');

  // 1. Page size sweep on real-repo-2746 (`[32, 64, 128, 256, 512]`)
  const pageSizeSweep: Record<string, unknown> = {};
  server.setRttMs(0);
  for (const pageSize of [32, 64, 128, 256, 512]) {
    const profile: Partial<SnapshotV2Profile> = {
      includeColumnDag: true,
      includePagedCsr: true,
      prollyPageSize: pageSize,
      columnPageSize: pageSize,
      csrPageSize: pageSize,
    };
    const t0 = performance.now();
    const w = writeSnapshotV2({
      oacSchemaCid: SCHEMA_CID,
      entities: corpus2746.entities,
      edges: corpus2746.edges,
      profile,
    });
    const buildMs = Number((performance.now() - t0).toFixed(2));
    const archive = w.carv2.archiveBytes;
    const packCid = rawCid(archive);
    server.putPack(packCid, archive, false);
    const env = { ...DUMMY_ENV_BASE, SNAPSHOT_V2_PREFETCH_BYTES: '65536' };
    const deps = { fetchImpl: server.fetchImpl, edgeCache: null };

    const opsSummary: Record<string, unknown> = {};
    for (const op of ['manifest', 'pointLookup', 'rangeScan', 'projectColumns', 'traverse2Hop', 'sql']) {
      const r = await benchAsync(async () => {
        const out = await runWorkerRoute(makePublicOpRequest(packCid, op, corpus2746.stats.entityCount), env, deps);
        if (out.status !== 200) throw new Error(`HTTP ${out.status}: ${JSON.stringify(out.body)}`);
        return out;
      });
      opsSummary[op] = {
        ...r.timing,
        rangeRequests: r.lastResult?.rangeRequests ?? 0,
        bytesRead: r.lastResult?.bytesRead ?? 0,
        readAmpRatio: Number(((r.lastResult?.bytesRead ?? 0) / archive.length).toFixed(4)),
      };
    }
    pageSizeSweep[`page_${pageSize}`] = {
      pageSize,
      buildMs,
      packBytes: archive.length,
      indexBytes: w.carv2.indexSize,
      blockCount: w.store.totalBlockCount,
      ops: opsSummary,
    };
  }

  // 2. Prefetch / Aligned-Segment size sweep (`[0, 16384, 32768, 65536, 131072]`)
  //    Cold Origin vs Warm L0 Aligned-Segment Edge Cache at RTT = 0, 25, 60, 120 ms on real-repo-2746
  const packCid2746 = rawCid(packs.pack2746Raw);
  server.putPack(packCid2746, packs.pack2746Raw, false);

  const segmentSweep: Record<string, unknown> = {};
  const opsList = ['manifest', 'pointLookup', 'rangeScan', 'projectColumns', 'traverse2Hop', 'sql'];

  for (const segBytes of [0, 16_384, 32_768, 65_536, 131_072]) {
    const byRtt: Record<string, unknown> = {};
    for (const rtt of [0, 25, 60, 120]) {
      server.setRttMs(rtt);
      const coldOps: Record<string, unknown> = {};
      const warmOps: Record<string, unknown> = {};
      const envCold = {
        ...DUMMY_ENV_BASE,
        SNAPSHOT_V2_PREFETCH_BYTES: String(segBytes),
        SNAPSHOT_V2_EDGE_SEGMENT_BYTES: String(segBytes),
      };
      const edgeCache = segBytes > 0 ? new MemoryEdgeSegmentCache() : null;

      for (const op of opsList) {
        // Cold Origin (no edge cache)
        const coldRun = await benchAsync(async () => {
          const out = await runWorkerRoute(
            makePublicOpRequest(packCid2746, op, corpus2746.stats.entityCount),
            envCold,
            { fetchImpl: server.fetchImpl, edgeCache: null },
          );
          if (out.status !== 200) throw new Error(`HTTP ${out.status}: ${JSON.stringify(out.body)}`);
          return out;
        }, 1, TIMED_ITERS);
        coldOps[op] = {
          ...coldRun.timing,
          rangeRequests: coldRun.lastResult?.rangeRequests ?? 0,
          bytesRead: coldRun.lastResult?.bytesRead ?? 0,
          readAmpRatio: Number(((coldRun.lastResult?.bytesRead ?? 0) / packs.pack2746Raw.length).toFixed(4)),
          error: coldRun.lastError,
        };

        // Warm L0 Aligned-Segment Edge Cache (skip when segBytes === 0 since edge segment caching is off)
        if (edgeCache) {
          // Prime edge cache once
          await runWorkerRoute(
            makePublicOpRequest(packCid2746, op, corpus2746.stats.entityCount),
            envCold,
            { fetchImpl: server.fetchImpl, edgeCache },
          );
          const warmRun = await benchAsync(async () => {
            const out = await runWorkerRoute(
              makePublicOpRequest(packCid2746, op, corpus2746.stats.entityCount),
              envCold,
              { fetchImpl: server.fetchImpl, edgeCache },
            );
            if (out.status !== 200) throw new Error(`HTTP ${out.status}: ${JSON.stringify(out.body)}`);
            return out;
          }, 1, TIMED_ITERS);
          warmOps[op] = {
            ...warmRun.timing,
            rangeRequests: warmRun.lastResult?.rangeRequests ?? 0,
            bytesRead: warmRun.lastResult?.bytesRead ?? 0,
            edgeCacheHits: warmRun.lastResult?.edgeCacheHits ?? 0,
            edgeCacheMisses: warmRun.lastResult?.edgeCacheMisses ?? 0,
          };
        }
      }
      byRtt[`rtt_${rtt}ms`] = { coldOrigin: coldOps, warmL0EdgeCache: edgeCache ? warmOps : null };
    }
    segmentSweep[`seg_${segBytes}`] = { segmentBytes: segBytes, byRtt };
  }
  server.setRttMs(0);

  // 3. Multi-scale check at optimal 64 KiB aligned segments (RTT=0 & RTT=60ms) across 2.7k / 16k / 100k
  const packCid16k = rawCid(packs.pack16384Raw);
  const packCid100k = rawCid(packs.pack100000Zstd);
  server.putPack(packCid16k, packs.pack16384Raw, false);
  server.putPack(packCid100k, packs.pack100000Zstd, false);

  const scaleComparison: Record<string, unknown> = {};
  const scaleConfigs = [
    { key: 'real-repo-2746', cid: packCid2746, bytes: packs.pack2746Raw.length, count: corpus2746.stats.entityCount, ops: opsList },
    { key: 'scaled-16384', cid: packCid16k, bytes: packs.pack16384Raw.length, count: corpus16384.stats.entityCount, ops: opsList },
    { key: 'scaled-100000-zstd', cid: packCid100k, bytes: packs.pack100000Zstd.length, count: corpus100000.stats.entityCount, ops: ['manifest', 'pointLookup', 'rangeScan', 'traverse2Hop', 'sql'] },
  ];

  for (const sc of scaleConfigs) {
    const env64 = {
      ...DUMMY_ENV_BASE,
      SNAPSHOT_V2_PREFETCH_BYTES: '65536',
      SNAPSHOT_V2_EDGE_SEGMENT_BYTES: '65536',
    };
    server.setRttMs(60);
    const edgeCache = new MemoryEdgeSegmentCache();
    const cold: Record<string, unknown> = {};
    const warm: Record<string, unknown> = {};
    for (const op of sc.ops) {
      const cRun = await benchAsync(async () => {
        const out = await runWorkerRoute(makePublicOpRequest(sc.cid, op, sc.count), env64, { fetchImpl: server.fetchImpl, edgeCache: null });
        if (out.status !== 200) throw new Error(`HTTP ${out.status}: ${JSON.stringify(out.body)}`);
        return out;
      }, 1, TIMED_ITERS);
      cold[op] = {
        ...cRun.timing,
        rangeRequests: cRun.lastResult?.rangeRequests ?? 0,
        bytesRead: cRun.lastResult?.bytesRead ?? 0,
        readAmpRatio: Number(((cRun.lastResult?.bytesRead ?? 0) / sc.bytes).toFixed(5)),
        error: cRun.lastError,
      };
      await runWorkerRoute(makePublicOpRequest(sc.cid, op, sc.count), env64, { fetchImpl: server.fetchImpl, edgeCache });
      const wRun = await benchAsync(async () => {
        const out = await runWorkerRoute(makePublicOpRequest(sc.cid, op, sc.count), env64, { fetchImpl: server.fetchImpl, edgeCache });
        if (out.status !== 200) throw new Error(`HTTP ${out.status}: ${JSON.stringify(out.body)}`);
        return out;
      }, 1, TIMED_ITERS);
      warm[op] = {
        ...wRun.timing,
        rangeRequests: wRun.lastResult?.rangeRequests ?? 0,
        bytesRead: wRun.lastResult?.bytesRead ?? 0,
        edgeCacheHits: wRun.lastResult?.edgeCacheHits ?? 0,
      };
    }
    scaleComparison[sc.key] = { packCid: sc.cid, packBytes: sc.bytes, rttMs: 60, coldOrigin: cold, warmL0EdgeCache: warm };
  }
  server.setRttMs(0);

  return { pageSizeSweep, segmentSweep, scaleComparison };
}

// ── Arm D: CARv2 0x0401 + Per-Page Zstd (pure-TS vs node:zlib + Net E2E) ────

async function runArmD(
  server: LocalS3Server,
  corpus2746: GeneratedCorpus,
  packs: {
    pack2746Raw: Uint8Array;
    pack2746Zstd: Uint8Array;
    pack16384Raw: Uint8Array;
    pack16384Zstd: Uint8Array;
    pack100000RawBytesEst: number;
    pack100000Zstd: Uint8Array;
  },
) {
  console.log('[Arm D] Running Per-Page Zstd compression ratio, pure-TS vs node:zlib decode, & Worker E2E...');
  const zstdNode = createNodeZstdCodec({ level: 3 });

  // 1. Extract real compressed pages from pack2746Zstd to compare pure-TS zstdDecompress vs node:zlib
  const carZ = new CarV2Reader(packs.pack2746Zstd);
  const blocksZ = carZ.readContiguousRange(
    carZ.dataOffset + carZ.headerFrameLength,
    carZ.dataSize - carZ.headerFrameLength,
    { verify: true },
  );
  const compressedSample: Array<{ cid: string; raw: Uint8Array }> = [];
  for (const [cid, bytes] of blocksZ.entries()) {
    const check = maybeDecompressPageBlock(cid, bytes, { decompress: zstdNode.decompress });
    if (check.wasCompressed) {
      compressedSample.push({ cid, raw: bytes });
      if (compressedSample.length >= 24) break;
    }
  }
  let totalSampleCompressedBytes = 0;
  let totalSamplePlaintextBytes = 0;
  for (const s of compressedSample) {
    totalSampleCompressedBytes += s.raw.length;
    totalSamplePlaintextBytes += maybeDecompressPageBlock(s.cid, s.raw, { decompress: zstdNode.decompress }).bytes.length;
  }

  const pureTsDecode = benchSync(() => {
    let sum = 0;
    for (const s of compressedSample) {
      sum += maybeDecompressPageBlock(s.cid, s.raw, { decompress: zstdDecompress }).bytes.length;
    }
    return sum;
  });
  const nativeNodeDecode = benchSync(() => {
    let sum = 0;
    for (const s of compressedSample) {
      sum += maybeDecompressPageBlock(s.cid, s.raw, { decompress: zstdNode.decompress }).bytes.length;
    }
    return sum;
  });

  // 2. Worker E2E: Raw vs Per-Page Zstd across RTT = 0 / 25 / 60 / 120 ms (Cold & Warm L0) on 2.7k
  const rawCid2746 = rawCid(packs.pack2746Raw);
  const zstdCid2746 = rawCid(packs.pack2746Zstd);
  server.putPack(rawCid2746, packs.pack2746Raw, false);
  server.putPack(zstdCid2746, packs.pack2746Zstd, false);

  const workerE2eByRtt: Record<string, unknown> = {};
  const ops = ['manifest', 'pointLookup', 'rangeScan', 'projectColumns', 'traverse2Hop', 'sql'];
  const env = {
    ...DUMMY_ENV_BASE,
    SNAPSHOT_V2_PREFETCH_BYTES: '65536',
    SNAPSHOT_V2_EDGE_SEGMENT_BYTES: '65536',
  };

  for (const rtt of [0, 25, 60, 120]) {
    server.setRttMs(rtt);
    const opsOut: Record<string, unknown> = {};
    const warmCacheRaw = new MemoryEdgeSegmentCache();
    const warmCacheZstd = new MemoryEdgeSegmentCache();
    for (const op of ops) {
      const rawCold = await benchAsync(async () => {
        const r = await runWorkerRoute(makePublicOpRequest(rawCid2746, op, corpus2746.stats.entityCount), env, { fetchImpl: server.fetchImpl, edgeCache: null });
        if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
        return r;
      }, 1, TIMED_ITERS);
      const zstdCold = await benchAsync(async () => {
        const r = await runWorkerRoute(makePublicOpRequest(zstdCid2746, op, corpus2746.stats.entityCount), env, { fetchImpl: server.fetchImpl, edgeCache: null });
        if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
        return r;
      }, 1, TIMED_ITERS);

      await runWorkerRoute(makePublicOpRequest(rawCid2746, op, corpus2746.stats.entityCount), env, { fetchImpl: server.fetchImpl, edgeCache: warmCacheRaw });
      await runWorkerRoute(makePublicOpRequest(zstdCid2746, op, corpus2746.stats.entityCount), env, { fetchImpl: server.fetchImpl, edgeCache: warmCacheZstd });

      const rawWarm = await benchAsync(async () => {
        const r = await runWorkerRoute(makePublicOpRequest(rawCid2746, op, corpus2746.stats.entityCount), env, { fetchImpl: server.fetchImpl, edgeCache: warmCacheRaw });
        if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
        return r;
      }, 1, TIMED_ITERS);
      const zstdWarm = await benchAsync(async () => {
        const r = await runWorkerRoute(makePublicOpRequest(zstdCid2746, op, corpus2746.stats.entityCount), env, { fetchImpl: server.fetchImpl, edgeCache: warmCacheZstd });
        if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
        return r;
      }, 1, TIMED_ITERS);

      opsOut[op] = {
        coldRaw: { ...rawCold.timing, rangeRequests: rawCold.lastResult?.rangeRequests, bytesRead: rawCold.lastResult?.bytesRead },
        coldZstd: { ...zstdCold.timing, rangeRequests: zstdCold.lastResult?.rangeRequests, bytesRead: zstdCold.lastResult?.bytesRead },
        warmRaw: { ...rawWarm.timing, edgeCacheHits: rawWarm.lastResult?.edgeCacheHits },
        warmZstd: { ...zstdWarm.timing, edgeCacheHits: zstdWarm.lastResult?.edgeCacheHits },
        coldDeltaMs: Number((zstdCold.timing.p50Ms - rawCold.timing.p50Ms).toFixed(3)),
        warmDeltaMs: Number((zstdWarm.timing.p50Ms - rawWarm.timing.p50Ms).toFixed(3)),
        coldBytesSavedPct:
          (rawCold.lastResult?.bytesRead ?? 0) > 0
            ? Number((((1 - (zstdCold.lastResult?.bytesRead ?? 0) / (rawCold.lastResult?.bytesRead ?? 1)) * 100)).toFixed(2))
            : 0,
      };
    }
    workerE2eByRtt[`rtt_${rtt}ms`] = opsOut;
  }
  server.setRttMs(0);

  return {
    packSizeComparison: {
      'real-repo-2746': {
        rawBytes: packs.pack2746Raw.length,
        zstdBytes: packs.pack2746Zstd.length,
        savingsPct: Number(((1 - packs.pack2746Zstd.length / packs.pack2746Raw.length) * 100).toFixed(2)),
      },
      'scaled-16384': {
        rawBytes: packs.pack16384Raw.length,
        zstdBytes: packs.pack16384Zstd.length,
        savingsPct: Number(((1 - packs.pack16384Zstd.length / packs.pack16384Raw.length) * 100).toFixed(2)),
      },
      'scaled-100000': {
        rawBytesEstimatedFrom16kRatio: packs.pack100000RawBytesEst,
        zstdBytes: packs.pack100000Zstd.length,
        estimatedSavingsPct: Number(((1 - packs.pack100000Zstd.length / packs.pack100000RawBytesEst) * 100).toFixed(2)),
      },
    },
    decoderMicrobench: {
      samplePageCount: compressedSample.length,
      totalSampleCompressedBytes,
      totalSamplePlaintextBytes,
      pureTsWorkerd: {
        ...pureTsDecode.timing,
        throughputMiBPerSec: Number(((totalSamplePlaintextBytes / (1024 * 1024)) / (pureTsDecode.timing.p50Ms / 1000)).toFixed(2)),
      },
      nativeNodeZlib: {
        ...nativeNodeDecode.timing,
        throughputMiBPerSec: Number(((totalSamplePlaintextBytes / (1024 * 1024)) / (nativeNodeDecode.timing.p50Ms / 1000)).toFixed(2)),
      },
      pureTsOverNativeRatio: Number((pureTsDecode.timing.p50Ms / Math.max(0.001, nativeNodeDecode.timing.p50Ms)).toFixed(2)),
    },
    workerE2eByRtt,
  };
}

// ── Arm E: Private Per-Page AEAD CARv2 vs Whole-CAR JWE ──────────────────────

async function runArmE(
  server: LocalS3Server,
  corpus2746: GeneratedCorpus,
  privatePack2746: Uint8Array,
  privatePack16384: Uint8Array,
  keyBytes32: Uint8Array,
) {
  console.log('[Arm E] Running Private Per-Page AEAD CARv2 vs Whole-CAR JWE...');
  const cid2746 = rawCid(privatePack2746);
  const cid16k = rawCid(privatePack16384);
  server.putPack(cid2746, privatePack2746, true);
  server.putPack(cid16k, privatePack16384, true);

  const readerToken = 'bench-private-reader-token-0123456789';
  const tokenHash = sha256Hex(readerToken);
  const keyHex = Buffer.from(keyBytes32).toString('hex');

  const env = {
    ...DUMMY_ENV_BASE,
    SNAPSHOT_V2_PREFETCH_BYTES: '65536',
    SNAPSHOT_V2_EDGE_SEGMENT_BYTES: '65536',
    FOUNDRY_PRIVATE_SNAPSHOT_V2: JSON.stringify({
      [cid2746]: { keyId: 'k-bench', readers: [{ tokenSha256: tokenHash }] },
      [cid16k]: { keyId: 'k-bench', readers: [{ tokenSha256: tokenHash }] },
    }),
    FOUNDRY_PRIVATE_SNAPSHOT_V2_KEYS: JSON.stringify({ 'k-bench': keyHex }),
  };

  const makePrivReq = (packCid: string, body: Record<string, unknown>) =>
    new Request(`https://yataverse.com/ontology/v2/private-query/${packCid}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${readerToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });

  server.setRttMs(60);
  const measureScale = async (packCid: string, packBytes: number, entityCount: number) => {
    const edgeCache = new MemoryEdgeSegmentCache();
    // Verify fail-closed server-side rangeScan refusal (HTTP 400 :kotobase.storage/opaque-unordered-range-refused)
    const rangeRefusal = await runWorkerRoute(
      makePrivReq(packCid, { op: 'rangeScan', lo: 1000, hi: 5000 }),
      env,
      { fetchImpl: server.fetchImpl, edgeCache: null },
    );

    const ops: Record<string, unknown> = {};
    for (const [opName, payload] of [
      ['pointLookup', { op: 'pointLookup', eid: Math.floor(entityCount / 2) }],
      ['traverse2Hop', { op: 'traverse2Hop', startEid: 100, relKind: ':kotoba/requires' }],
      ['projectColumns', { op: 'projectColumns', offset: 0, limit: 250 }],
    ] as const) {
      const coldRun = await benchAsync(async () => {
        const r = await runWorkerRoute(makePrivReq(packCid, payload as Record<string, unknown>), env, { fetchImpl: server.fetchImpl, edgeCache: null });
        if (r.status !== 200) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)}`);
        return r;
      }, 1, TIMED_ITERS);

      await runWorkerRoute(makePrivReq(packCid, payload as Record<string, unknown>), env, { fetchImpl: server.fetchImpl, edgeCache });
      const warmRun = await benchAsync(async () => {
        const r = await runWorkerRoute(makePrivReq(packCid, payload as Record<string, unknown>), env, { fetchImpl: server.fetchImpl, edgeCache });
        if (r.status !== 200) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)}`);
        return r;
      }, 1, TIMED_ITERS);

      const pStats = (coldRun.lastResult?.body?.privateStats ?? {}) as Record<string, unknown>;
      ops[opName] = {
        coldOriginRtt60ms: {
          ...coldRun.timing,
          rangeRequests: coldRun.lastResult?.rangeRequests ?? 0,
          bytesFetched: coldRun.lastResult?.bytesRead ?? 0,
          readAmpRatio: Number(((coldRun.lastResult?.bytesRead ?? 0) / packBytes).toFixed(4)),
          pagesDecrypted: pStats.pagesDecrypted ?? null,
          cipherBytesDecrypted: pStats.cipherBytesDecrypted ?? null,
        },
        warmL0EdgeCache: {
          ...warmRun.timing,
          rangeRequests: warmRun.lastResult?.rangeRequests ?? 0,
          edgeCacheHits: warmRun.lastResult?.edgeCacheHits ?? 0,
        },
      };
    }

    return {
      packCid,
      packBytes,
      serverSideRangeScanRefusal: {
        status: rangeRefusal.status,
        error: rangeRefusal.body.error ?? null,
        refusedFailClosed:
          rangeRefusal.status === 400 &&
          rangeRefusal.body.error === ':kotobase.storage/opaque-unordered-range-refused',
      },
      ops,
    };
  };

  const out2746 = await measureScale(cid2746, privatePack2746.length, corpus2746.stats.entityCount);
  const out16k = await measureScale(cid16k, privatePack16384.length, 16_384);
  server.setRttMs(0);

  return {
    'real-repo-2746': out2746,
    'scaled-16384': out16k,
  };
}

// ── Arm F: LIVE Real Backblaze B2 E2E Measurement ────────────────────────────

interface GatewayKeyConfig {
  readonly endpoint: string;
  readonly bucket: string;
  readonly namePrefix: string;
  readonly applicationKeyId: string;
  readonly applicationKey: string;
}

function loadGatewayKey(): GatewayKeyConfig | null {
  const p = path.join(os.homedir(), '.config/yataverse/gateway-key.json');
  if (!fs.existsSync(p)) return null;
  const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as Partial<GatewayKeyConfig>;
  if (
    !parsed.endpoint ||
    !parsed.bucket ||
    !parsed.applicationKeyId ||
    !parsed.applicationKey
  ) {
    return null;
  }
  return {
    endpoint: parsed.endpoint.replace(/\/+$/, ''),
    bucket: parsed.bucket,
    namePrefix: parsed.namePrefix ?? 'ipld/',
    applicationKeyId: parsed.applicationKeyId,
    applicationKey: parsed.applicationKey,
  };
}

async function runArmFLiveB2(
  gk: GatewayKeyConfig,
  livePacks: ReadonlyArray<{
    readonly label: string;
    readonly bytes: Uint8Array;
    readonly entityCount: number;
    readonly isPrivate: boolean;
    readonly compressed: boolean;
    readonly ops: readonly string[];
  }>,
  privateKeyBytes32: Uint8Array,
) {
  console.log('[Arm F] Running LIVE Backblaze B2 E2E measurement over HTTPS Range...');
  const region = regionFromEndpoint(gk.endpoint);
  if (!region) throw new Error(`Unsupported B2 endpoint format: ${gk.endpoint}`);

  const totalUploadBytes = livePacks.reduce((acc, p) => acc + p.bytes.length, 0);
  if (totalUploadBytes > MAX_TOTAL_LIVE_UPLOAD_BYTES) {
    throw new Error(`Total live upload bytes ${totalUploadBytes} exceeds 250 MiB guardrail`);
  }

  const uploadedObjects: Array<{
    label: string;
    packCid: string;
    objectKey: string;
    bytes: number;
    isPrivate: boolean;
    compressed: boolean;
    uploadStatus: number;
    uploadMs: number;
    reusedExisting: boolean;
  }> = [];

  const signedRequest = async (
    method: 'HEAD' | 'GET' | 'PUT',
    objectKey: string,
    extraHeaders: Record<string, string> = {},
    body?: Uint8Array,
  ): Promise<Response> => {
    const url = `${gk.endpoint}/${gk.bucket}/${objectKey}`;
    const payloadHash = body ? sha256Hex(body) : sha256Hex('');
    const headers = signV4({
      method,
      url,
      headers: extraHeaders,
      payloadHash,
      keyId: gk.applicationKeyId,
      secret: gk.applicationKey,
      region,
    });
    return fetch(url, {
      method,
      headers,
      body: body ? Buffer.from(body.buffer, body.byteOffset, body.byteLength) : undefined,
    });
  };

  // Upload packs under isolated prefix `ipld/bench-snapshot-v2-20261214/<packCid>`
  for (const p of livePacks) {
    const packCid = rawCid(p.bytes);
    const objectKey = `${B2_BENCH_PREFIX}/${packCid}`;
    const t0 = performance.now();

    // Check if identical object already exists (immutable content-addressed pack)
    const headRes = await signedRequest('HEAD', objectKey);
    const existingLen = headRes.headers.get('content-length');
    await headRes.body?.cancel();
    if (headRes.status === 200 && existingLen === String(p.bytes.length)) {
      uploadedObjects.push({
        label: p.label,
        packCid,
        objectKey,
        bytes: p.bytes.length,
        isPrivate: p.isPrivate,
        compressed: p.compressed,
        uploadStatus: 200,
        uploadMs: Number((performance.now() - t0).toFixed(2)),
        reusedExisting: true,
      });
      console.log(`  [B2] Reused existing ${p.label}: ${objectKey} (${(p.bytes.length / 1048576).toFixed(2)} MiB)`);
      continue;
    }

    const putRes = await signedRequest(
      'PUT',
      objectKey,
      { 'content-type': 'application/vnd.ipld.car' },
      p.bytes,
    );
    const putMs = Number((performance.now() - t0).toFixed(2));
    await putRes.body?.cancel();
    if (putRes.status !== 200) {
      throw new Error(`Live B2 PUT failed for ${p.label} (${objectKey}): HTTP ${putRes.status}`);
    }
    uploadedObjects.push({
      label: p.label,
      packCid,
      objectKey,
      bytes: p.bytes.length,
      isPrivate: p.isPrivate,
      compressed: p.compressed,
      uploadStatus: putRes.status,
      uploadMs: putMs,
      reusedExisting: false,
    });
    console.log(`  [B2] Uploaded ${p.label}: ${objectKey} (${(p.bytes.length / 1048576).toFixed(2)} MiB) in ${putMs} ms`);
  }

  // Create a custom fetchImpl for `handleSnapshotV2` that remaps worker's default pack paths
  // (`ipld/snapshot-v2-packs/<cid>` and `ipld/snapshot-v2-private-packs/<cid>`) to our isolated
  // benchmark prefix `ipld/bench-snapshot-v2-20261214/<cid>`, signing fresh SigV4 requests to live B2!
  const makeLiveB2FetchImpl = (): typeof fetch => {
    return (async (input: RequestInfo | URL, init?: RequestInit) => {
      const reqUrl = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      const match = /\/snapshot-v2-(?:private-)?packs\/([A-Za-z0-9]+)$/.exec(reqUrl.pathname);
      if (!match) {
        return new Response('not-found', { status: 404 });
      }
      const packCid = match[1];
      const objectKey = `${B2_BENCH_PREFIX}/${packCid}`;
      const method = (init?.method ?? 'GET').toUpperCase() as 'HEAD' | 'GET';
      const extraHeaders: Record<string, string> = {};
      if (init?.headers) {
        const h = new Headers(init.headers);
        const range = h.get('range');
        if (range) extraHeaders.range = range;
      }
      return signedRequest(method, objectKey, extraHeaders);
    }) as typeof fetch;
  };

  const liveFetchImpl = makeLiveB2FetchImpl();
  const readerToken = 'live-b2-bench-private-token-9876543210';
  const tokenHash = sha256Hex(readerToken);
  const keyHex = Buffer.from(privateKeyBytes32).toString('hex');

  const privPackObj = uploadedObjects.find((u) => u.isPrivate);
  const liveEnvBase: Record<string, unknown> = {
    B2_ENDPOINT: gk.endpoint,
    B2_BUCKET: gk.bucket,
    B2_PREFIX: gk.namePrefix,
    // Dummy values here — actual live signing happens cleanly inside `liveFetchImpl` via `gk`
    B2_KEY_ID: 'bench-proxy-key',
    B2_APP_KEY: 'bench-proxy-secret',
    SNAPSHOT_V2_PREFETCH_BYTES: '65536',
    SNAPSHOT_V2_EDGE_SEGMENT_BYTES: '65536',
    SNAPSHOT_V2_MAX_SUBREQUESTS: '45',
    SNAPSHOT_V2_MAX_BYTES_READ: String(32 * 1024 * 1024),
    ...(privPackObj
      ? {
          FOUNDRY_PRIVATE_SNAPSHOT_V2: JSON.stringify({
            [privPackObj.packCid]: { keyId: 'k-live', readers: [{ tokenSha256: tokenHash }] },
          }),
          FOUNDRY_PRIVATE_SNAPSHOT_V2_KEYS: JSON.stringify({ 'k-live': keyHex }),
        }
      : {}),
  };

  const reuseLivePublic = process.argv.includes('--reuse-live-public');
  const prevLivePath = path.join(OUT_DIR, 'live-b2-results.json');
  const prevLive =
    reuseLivePublic && fs.existsSync(prevLivePath)
      ? (JSON.parse(fs.readFileSync(prevLivePath, 'utf8')).liveBackblazeB2 as Record<string, unknown> | undefined)
      : undefined;
  const prevLiveMeasurements = (prevLive?.liveMeasurements ?? {}) as Record<string, Record<string, unknown>>;

  const liveMeasurements: Record<string, unknown> = {};

  for (let i = 0; i < livePacks.length; i++) {
    const p = livePacks[i];
    const obj = uploadedObjects[i];
    if (reuseLivePublic && !p.isPrivate && prevLiveMeasurements[p.label]?.packCid === obj.packCid) {
      liveMeasurements[p.label] = prevLiveMeasurements[p.label];
      console.log(`  [B2] Reused verified live WAN measurements for ${p.label} (${obj.packCid})`);
      continue;
    }
    const edgeCache = new MemoryEdgeSegmentCache();
    const opsResult: Record<string, unknown> = {};

    console.log(`  [B2] Measuring live WAN Range reads on ${p.label} (${obj.packCid})...`);

    if (p.isPrivate) {
      // Server-side rangeScan refusal on live B2
      const refusal = await runWorkerRoute(
        new Request(`https://yataverse.com/ontology/v2/private-query/${obj.packCid}`, {
          method: 'POST',
          headers: { authorization: `Bearer ${readerToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ op: 'rangeScan', lo: 1000, hi: 5000 }),
        }),
        liveEnvBase,
        { fetchImpl: liveFetchImpl, edgeCache: null },
      );

      for (const op of p.ops) {
        const body =
          op === 'pointLookup'
            ? { op: 'pointLookup', eid: Math.floor(p.entityCount / 2) }
            : op === 'traverse2Hop'
              ? { op: 'traverse2Hop', startEid: 100, relKind: ':kotoba/requires' }
              : { op: 'projectColumns', offset: 0, limit: 250 };
        const mkReq = () =>
          new Request(`https://yataverse.com/ontology/v2/private-query/${obj.packCid}`, {
            method: 'POST',
            headers: { authorization: `Bearer ${readerToken}`, 'content-type': 'application/json' },
            body: JSON.stringify(body),
          });

        const coldRun = await benchAsync(async () => {
          const r = await runWorkerRoute(mkReq(), liveEnvBase, { fetchImpl: liveFetchImpl, edgeCache: null });
          if (r.status !== 200) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)}`);
          return r;
        }, 1, TIMED_ITERS);

        await runWorkerRoute(mkReq(), liveEnvBase, { fetchImpl: liveFetchImpl, edgeCache });
        const warmRun = await benchAsync(async () => {
          const r = await runWorkerRoute(mkReq(), liveEnvBase, { fetchImpl: liveFetchImpl, edgeCache });
          if (r.status !== 200) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)}`);
          return r;
        }, 1, TIMED_ITERS);

        opsResult[op] = {
          coldLiveB2: {
            ...coldRun.timing,
            b2RangeSubrequests: coldRun.lastResult?.rangeRequests ?? 0,
            b2BytesRead: coldRun.lastResult?.bytesRead ?? 0,
            readAmplificationRatio: Number(((coldRun.lastResult?.bytesRead ?? 0) / obj.bytes).toFixed(5)),
            privateStats: coldRun.lastResult?.body?.privateStats ?? null,
            error: coldRun.lastError,
          },
          warmL0EdgeCache: {
            ...warmRun.timing,
            b2RangeSubrequests: warmRun.lastResult?.rangeRequests ?? 0,
            b2BytesRead: warmRun.lastResult?.bytesRead ?? 0,
            edgeCacheHits: warmRun.lastResult?.edgeCacheHits ?? 0,
            edgeCacheMisses: warmRun.lastResult?.edgeCacheMisses ?? 0,
          },
        };
      }

      liveMeasurements[p.label] = {
        packCid: obj.packCid,
        objectKey: obj.objectKey,
        packBytes: obj.bytes,
        serverSideRangeScanRefusal: {
          status: refusal.status,
          error: refusal.body.error ?? null,
        },
        ops: opsResult,
      };
      continue;
    }

    for (const op of p.ops) {
      const coldRun = await benchAsync(async () => {
        const r = await runWorkerRoute(
          makePublicOpRequest(obj.packCid, op, p.entityCount),
          liveEnvBase,
          { fetchImpl: liveFetchImpl, edgeCache: null },
        );
        if (r.status !== 200) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)}`);
        return r;
      }, 1, TIMED_ITERS);

      await runWorkerRoute(
        makePublicOpRequest(obj.packCid, op, p.entityCount),
        liveEnvBase,
        { fetchImpl: liveFetchImpl, edgeCache },
      );
      const warmRun = await benchAsync(async () => {
        const r = await runWorkerRoute(
          makePublicOpRequest(obj.packCid, op, p.entityCount),
          liveEnvBase,
          { fetchImpl: liveFetchImpl, edgeCache },
        );
        if (r.status !== 200) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)}`);
        return r;
      }, 1, TIMED_ITERS);

      opsResult[op] = {
        coldLiveB2: {
          ...coldRun.timing,
          b2RangeSubrequests: coldRun.lastResult?.rangeRequests ?? 0,
          b2BytesRead: coldRun.lastResult?.bytesRead ?? 0,
          readAmplificationRatio: Number(((coldRun.lastResult?.bytesRead ?? 0) / obj.bytes).toFixed(5)),
          error: coldRun.lastError,
        },
        warmL0EdgeCache: {
          ...warmRun.timing,
          b2RangeSubrequests: warmRun.lastResult?.rangeRequests ?? 0,
          b2BytesRead: warmRun.lastResult?.bytesRead ?? 0,
          edgeCacheHits: warmRun.lastResult?.edgeCacheHits ?? 0,
          edgeCacheMisses: warmRun.lastResult?.edgeCacheMisses ?? 0,
        },
      };
    }

    liveMeasurements[p.label] = {
      packCid: obj.packCid,
      objectKey: obj.objectKey,
      packBytes: obj.bytes,
      ops: opsResult,
    };
  }

  // Also sweep aligned segment size (`[16384, 32768, 65536, 131072]`) on LIVE B2 for `real-repo-2746-raw` pointLookup & traverse2Hop!
  const raw2746Obj = uploadedObjects.find((u) => u.label === 'real-repo-2746-raw')!;
  const liveSegmentSweep: Record<string, unknown> =
    reuseLivePublic && prevLive?.liveSegmentSweep
      ? (prevLive.liveSegmentSweep as Record<string, unknown>)
      : {};
  if (Object.keys(liveSegmentSweep).length === 0) for (const segSize of [16_384, 32_768, 65_536, 131_072]) {
    const segEnv = {
      ...liveEnvBase,
      SNAPSHOT_V2_PREFETCH_BYTES: String(segSize),
      SNAPSHOT_V2_EDGE_SEGMENT_BYTES: String(segSize),
    };
    const pt = await benchAsync(async () => {
      const r = await runWorkerRoute(
        makePublicOpRequest(raw2746Obj.packCid, 'pointLookup', 2746),
        segEnv,
        { fetchImpl: liveFetchImpl, edgeCache: null },
      );
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
      return r;
    }, 1, TIMED_ITERS);
    const trav = await benchAsync(async () => {
      const r = await runWorkerRoute(
        makePublicOpRequest(raw2746Obj.packCid, 'traverse2Hop', 2746),
        segEnv,
        { fetchImpl: liveFetchImpl, edgeCache: null },
      );
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
      return r;
    }, 1, TIMED_ITERS);
    liveSegmentSweep[`seg_${segSize}`] = {
      segmentBytes: segSize,
      pointLookup: {
        ...pt.timing,
        b2RangeSubrequests: pt.lastResult?.rangeRequests ?? 0,
        b2BytesRead: pt.lastResult?.bytesRead ?? 0,
      },
      traverse2Hop: {
        ...trav.timing,
        b2RangeSubrequests: trav.lastResult?.rangeRequests ?? 0,
        b2BytesRead: trav.lastResult?.bytesRead ?? 0,
      },
    };
  }

  return {
    executed: true,
    measuredAt: new Date().toISOString(),
    endpoint: gk.endpoint,
    bucket: gk.bucket,
    region,
    prefix: B2_BENCH_PREFIX,
    totalUploadedBytes: totalUploadBytes,
    objects: uploadedObjects,
    liveMeasurements,
    liveSegmentSweep,
  };
}

// ── Verified 2026 Cost Model ─────────────────────────────────────────────────

function buildCostModel(empirical: {
  oneBlockSubrequestsPerQuery: number;
  oneBlockBytesPerQuery: number;
  carv2ColdSubrequestsPerQuery: number;
  carv2ColdBytesPerQuery: number;
  carv2ZstdStorageSavingsRatio: number;
}) {
  const pricing = {
    retrievedAt: '2026-12-14',
    sources: {
      backblazeB2: 'https://www.backblaze.com/cloud-storage/pricing',
      cloudflareR2: 'https://developers.cloudflare.com/r2/pricing/',
      awsS3Standard: 'https://aws.amazon.com/s3/pricing/',
    },
    rates: {
      b2: {
        storageUsdPerGbMonth: 0.00695, // $6.95 / TB-mo
        classAUsdPerMillion: 0,
        classBUsdPerMillion: 0,
        classCUsdPerMillion: 0,
        egressToCloudflareUsdPerGb: 0, // Bandwidth Alliance
        normalEgressFreeMultiplier: 3, // 3x stored data/mo free, then $0.01/GB
        normalEgressUsdPerGbOverFree: 0.01,
      },
      r2: {
        storageUsdPerGbMonthCurrent2026: 0.015,
        storageUsdPerGbMonthMar2027: 0.0185,
        classAUsdPerMillion: 4.5,
        classAFreePerMonth: 1_000_000,
        classBUsdPerMillion: 0.36,
        classBFreePerMonth: 10_000_000,
        egressUsdPerGb: 0,
      },
      s3Standard: {
        storageUsdPerGbMonth: 0.023,
        getUsdPerMillion: 0.4,
        egressUsdPerGb: 0.09,
      },
    },
  };

  const storageTiersGb = [10, 100, 1000];
  const queryTiers = [100_000, 1_000_000, 10_000_000];
  const r2 = (n: number) => Number(n.toFixed(4));

  const matrix: Array<Record<string, unknown>> = [];

  for (const storageGb of storageTiersGb) {
    for (const queriesPerMonth of queryTiers) {
      const zstdStorageGb = storageGb * (1 - empirical.carv2ZstdStorageSavingsRatio);
      const b2StorageUsd = storageGb * pricing.rates.b2.storageUsdPerGbMonth;
      const b2ZstdStorageUsd = zstdStorageGb * pricing.rates.b2.storageUsdPerGbMonth;

      // 1. 1-block/obj B2 (through CF Bandwidth Alliance: $0 egress, $0 Class B, but exceeds CF Free 50-subreq on scans!)
      const oneBlockReqs = queriesPerMonth * empirical.oneBlockSubrequestsPerQuery;
      const oneBlockB2Usd = b2StorageUsd;

      // 2. CARv2 Cold B2 (through CF Bandwidth Alliance: $0 egress, $0 Class B)
      const carv2ColdReqs = queriesPerMonth * empirical.carv2ColdSubrequestsPerQuery;
      const carv2ColdB2Usd = b2StorageUsd;

      // 3. CARv2 + Aligned-Segment Edge Cache (90% & 99% cache hit; Zstd compressed storage on B2)
      const carv2Edge90OriginReqs = Math.round(carv2ColdReqs * 0.1);
      const carv2Edge99OriginReqs = Math.round(carv2ColdReqs * 0.01);
      const carv2Edge90Usd = b2ZstdStorageUsd;
      const carv2Edge99Usd = b2ZstdStorageUsd;

      // 4. R2 Standard (2026 & Mar 2027 storage rates; CARv2 Class B Range requests minus 10M free)
      const r2BillableClassB = Math.max(0, carv2ColdReqs - pricing.rates.r2.classBFreePerMonth);
      const r2ClassBUsd = (r2BillableClassB / 1_000_000) * pricing.rates.r2.classBUsdPerMillion;
      const r2Storage2026Usd = storageGb * pricing.rates.r2.storageUsdPerGbMonthCurrent2026;
      const r2Storage2027Usd = storageGb * pricing.rates.r2.storageUsdPerGbMonthMar2027;
      const r2Total2026Usd = r2Storage2026Usd + r2ClassBUsd;
      const r2Total2027Usd = r2Storage2027Usd + r2ClassBUsd;

      // 5. AWS S3 Standard (CARv2 Range GETs + $0.09/GB egress)
      const s3StorageUsd = storageGb * pricing.rates.s3Standard.storageUsdPerGbMonth;
      const s3GetUsd = (carv2ColdReqs / 1_000_000) * pricing.rates.s3Standard.getUsdPerMillion;
      const s3EgressGb = (queriesPerMonth * empirical.carv2ColdBytesPerQuery) / (1024 * 1024 * 1024);
      const s3EgressUsd = s3EgressGb * pricing.rates.s3Standard.egressUsdPerGb;
      const s3TotalUsd = s3StorageUsd + s3GetUsd + s3EgressUsd;

      // 6. Optimal Hybrid: B2 Immutable CARv2 (Zstd) + CF Aligned-Segment Edge Cache (99% hit)
      //    + R2 HeadCAS (< 0.1 GB metadata, <= 1M Class A writes/mo within free tier) + Mac mini LAN CAS ($0 cloud)
      const hybridHeadCasStorageGb = 0.05; // 50 MB mutable HeadCAS pointers
      const hybridHeadCasUsd = hybridHeadCasStorageGb * pricing.rates.r2.storageUsdPerGbMonthCurrent2026;
      const hybridTotalUsd = b2ZstdStorageUsd + hybridHeadCasUsd;

      matrix.push({
        storageGb,
        queriesPerMonth,
        architectures: {
          oneBlockPerObjectB2: {
            monthlyUsd: r2(oneBlockB2Usd),
            originSubrequestsPerMonth: oneBlockReqs,
            caveat: 'Exceeds CF Workers 50-subrequest limit on scans; high serial WAN latency',
          },
          carv2ColdB2: {
            monthlyUsd: r2(carv2ColdB2Usd),
            originSubrequestsPerMonth: carv2ColdReqs,
          },
          carv2EdgeCache90PctHit: {
            monthlyUsd: r2(carv2Edge90Usd),
            originSubrequestsPerMonth: carv2Edge90OriginReqs,
            effectiveStorageGbWithZstd: r2(zstdStorageGb),
          },
          carv2EdgeCache99PctHit: {
            monthlyUsd: r2(carv2Edge99Usd),
            originSubrequestsPerMonth: carv2Edge99OriginReqs,
            effectiveStorageGbWithZstd: r2(zstdStorageGb),
          },
          r2Standard2026: {
            monthlyUsd: r2(r2Total2026Usd),
            storageUsd: r2(r2Storage2026Usd),
            classBUsd: r2(r2ClassBUsd),
            monthlyUsdEffective2027Mar15: r2(r2Total2027Usd),
          },
          awsS3Standard: {
            monthlyUsd: r2(s3TotalUsd),
            storageUsd: r2(s3StorageUsd),
            getRequestsUsd: r2(s3GetUsd),
            egressUsd: r2(s3EgressUsd),
            egressGbPerMonth: r2(s3EgressGb),
          },
          optimalHybridB2EdgeR2HeadCasLan: {
            monthlyUsd: r2(hybridTotalUsd),
            b2ZstdStorageUsd: r2(b2ZstdStorageUsd),
            r2HeadCasUsd: r2(hybridHeadCasUsd),
            originSubrequestsPerMonth99PctHit: carv2Edge99OriginReqs,
            savingsVsR22026Pct: r2((1 - hybridTotalUsd / r2Total2026Usd) * 100),
            savingsVsR22027Pct: r2((1 - hybridTotalUsd / r2Total2027Usd) * 100),
            savingsVsS3Pct: r2((1 - hybridTotalUsd / s3TotalUsd) * 100),
          },
        },
      });
    }
  }

  return {
    pricing,
    empiricalParameters: empirical,
    matrix,
  };
}

// ── Deterministic EDN Serializer ─────────────────────────────────────────────

function toEdn(val: unknown, indent = 0): string {
  const pad = ' '.repeat(indent);
  if (val === null || val === undefined) return 'nil';
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'nil';
  if (typeof val === 'bigint') return val.toString();
  if (typeof val === 'string') return JSON.stringify(val);
  if (Array.isArray(val)) {
    if (val.length === 0) return '[]';
    const items = val.map((v) => `${pad}  ${toEdn(v, indent + 2)}`);
    return `[\n${items.join('\n')}\n${pad}]`;
  }
  if (typeof val === 'object') {
    const entries = Object.entries(val as Record<string, unknown>);
    if (entries.length === 0) return '{}';
    const lines = entries.map(([k, v]) => {
      const keyToken = /^[A-Za-z0-9._-]+$/.test(k) ? `:${k}` : JSON.stringify(k);
      return `${pad}  ${keyToken} ${toEdn(v, indent + 2)}`;
    });
    return `{\n${lines.join('\n')}\n${pad}}`;
  }
  return 'nil';
}

// ── Automated Secret-Leak Guard ──────────────────────────────────────────────

function assertNoSecretsInText(label: string, text: string, forbiddenSecrets: readonly string[]): void {
  for (const s of forbiddenSecrets) {
    if (s && s.length >= 6 && text.includes(s)) {
      throw new Error(`SECRET LEAK GUARD FAILED in ${label}: forbidden secret substring detected!`);
    }
  }
  if (/AWS4-HMAC-SHA256\s+Credential=/.test(text) || /Signature=[0-9a-f]{64}/.test(text)) {
    throw new Error(`SECRET LEAK GUARD FAILED in ${label}: SigV4 Authorization header detected!`);
  }
}

// ── Main Runner ──────────────────────────────────────────────────────────────

async function main() {
  const tStart = performance.now();
  fs.mkdirSync(OUT_DIR, { recursive: true });

  console.log('Generating 3 deterministic real-shape Kotoba ontology corpora...');
  const corpus2746 = generateRealShapeCorpus('real-repo-2746', 2_746, 5_838, 460, 20261214);
  const corpus16384 = generateRealShapeCorpus('scaled-16384', 16_384, 34_744, 1_120, 20261215);
  const corpus100000 = generateRealShapeCorpus('scaled-100000', 100_000, 212_000, 2_750, 20261216);

  console.log('Corpora:', [corpus2746.stats, corpus16384.stats, corpus100000.stats]);

  const zstd = createNodeZstdCodec({ level: 3 });
  const stdProfile: Partial<SnapshotV2Profile> = {
    includeColumnDag: true,
    includePagedCsr: true,
    prollyPageSize: 128,
    columnPageSize: 512,
    csrPageSize: 512,
  };
  const largeProfile: Partial<SnapshotV2Profile> = {
    includeColumnDag: true,
    includePagedCsr: true,
    prollyPageSize: 256,
    columnPageSize: 1024,
    csrPageSize: 1024,
  };

  console.log('Building snapshot/v2 CARv2 packs (uncompressed, Zstd, and Per-Page AEAD)...');
  const pack2746Raw = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    entities: corpus2746.entities,
    edges: corpus2746.edges,
    profile: stdProfile,
  }).carv2.archiveBytes;
  const pack2746Zstd = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    entities: corpus2746.entities,
    edges: corpus2746.edges,
    profile: stdProfile,
    compression: { compress: zstd.compress },
  }).carv2.archiveBytes;

  const pack16384Raw = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    entities: corpus16384.entities,
    edges: corpus16384.edges,
    profile: stdProfile,
  }).carv2.archiveBytes;
  const pack16384Zstd = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    entities: corpus16384.entities,
    edges: corpus16384.edges,
    profile: stdProfile,
    compression: { compress: zstd.compress },
  }).carv2.archiveBytes;

  const pack100000Zstd = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    entities: corpus100000.entities,
    edges: corpus100000.edges,
    profile: largeProfile,
    compression: { compress: zstd.compress },
  }).carv2.archiveBytes;

  const privateKeyBytes32 = new Uint8Array(32);
  for (let i = 0; i < 32; i++) privateKeyBytes32[i] = (0xa5 + i * 11) & 0xff;

  const privatePack2746 = (
    await sealPrivateSnapshotV2({
      oacSchemaCid: SCHEMA_CID,
      entities: corpus2746.entities,
      edges: corpus2746.edges,
      profile: stdProfile,
      keyBytes32: privateKeyBytes32,
      snapshotEpoch: 1n,
    })
  ).carv2.archiveBytes;

  const privatePack16384 = (
    await sealPrivateSnapshotV2({
      oacSchemaCid: SCHEMA_CID,
      entities: corpus16384.entities,
      edges: corpus16384.edges,
      profile: stdProfile,
      keyBytes32: privateKeyBytes32,
      snapshotEpoch: 1n,
    })
  ).carv2.archiveBytes;

  const server = await startLocalS3Server();
  let armA: unknown;
  let armB: unknown;
  let armC: unknown;
  let armD: unknown;
  let armE: unknown;
  let armF: Record<string, unknown>;
  const forbiddenSecrets: string[] = [];

  try {
    armA = await runArmA(corpus2746);
    armB = await runArmB(server, pack2746Raw, corpus2746);
    armC = await runArmC(server, corpus2746, corpus16384, corpus100000, {
      pack2746Raw,
      pack16384Raw,
      pack100000Zstd,
    });
    const pack100000RawBytesEst = Math.round(pack16384Raw.length * (100_000 / 16_384));
    armD = await runArmD(server, corpus2746, {
      pack2746Raw,
      pack2746Zstd,
      pack16384Raw,
      pack16384Zstd,
      pack100000RawBytesEst,
      pack100000Zstd,
    });
    armE = await runArmE(server, corpus2746, privatePack2746, privatePack16384, privateKeyBytes32);
  } finally {
    await server.close();
  }

  // Arm F: LIVE Real Backblaze B2 E2E
  const gk = loadGatewayKey();
  if (!gk) {
    armF = {
      executed: false,
      error: '~/.config/yataverse/gateway-key.json not found',
    };
  } else {
    forbiddenSecrets.push(gk.applicationKeyId, gk.applicationKey);
    try {
      armF = await runArmFLiveB2(
        gk,
        [
          {
            label: 'real-repo-2746-raw',
            bytes: pack2746Raw,
            entityCount: corpus2746.stats.entityCount,
            isPrivate: false,
            compressed: false,
            ops: ['manifest', 'pointLookup', 'rangeScan', 'projectColumns', 'traverse2Hop', 'sql'],
          },
          {
            label: 'real-repo-2746-zstd',
            bytes: pack2746Zstd,
            entityCount: corpus2746.stats.entityCount,
            isPrivate: false,
            compressed: true,
            ops: ['manifest', 'pointLookup', 'rangeScan', 'projectColumns', 'traverse2Hop', 'sql'],
          },
          {
            label: 'scaled-16384-raw',
            bytes: pack16384Raw,
            entityCount: corpus16384.stats.entityCount,
            isPrivate: false,
            compressed: false,
            ops: ['manifest', 'pointLookup', 'rangeScan', 'traverse2Hop', 'sql'],
          },
          {
            label: 'scaled-16384-zstd',
            bytes: pack16384Zstd,
            entityCount: corpus16384.stats.entityCount,
            isPrivate: false,
            compressed: true,
            ops: ['manifest', 'pointLookup', 'rangeScan', 'traverse2Hop', 'sql'],
          },
          {
            label: 'scaled-16384-private-aead',
            bytes: privatePack16384,
            entityCount: corpus16384.stats.entityCount,
            isPrivate: true,
            compressed: false,
            ops: ['pointLookup', 'traverse2Hop', 'projectColumns'],
          },
          {
            label: 'scaled-100000-zstd',
            bytes: pack100000Zstd,
            entityCount: corpus100000.stats.entityCount,
            isPrivate: false,
            compressed: true,
            ops: ['manifest', 'pointLookup', 'rangeScan', 'traverse2Hop', 'sql'],
          },
        ],
        privateKeyBytes32,
      );
    } catch (err) {
      armF = {
        executed: false,
        endpoint: gk.endpoint,
        bucket: gk.bucket,
        prefix: B2_BENCH_PREFIX,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // Derive empirical cost-model inputs from our measured pointLookup + mixed workload
  const armBPoint = ((armB as { byRtt: Record<string, Record<string, { blocksRequired: number; totalBlockBytes: number }>> })
    .byRtt.rtt_0ms.pointLookup);
  const armCPoint64 = ((armC as {
    segmentSweep: Record<string, { byRtt: Record<string, { coldOrigin: Record<string, { rangeRequests: number; bytesRead: number }> }> }>;
  }).segmentSweep.seg_65536.byRtt.rtt_60ms.coldOrigin.pointLookup);
  const zstdSavingsRatio = 1 - pack16384Zstd.length / pack16384Raw.length;

  const costModel = buildCostModel({
    oneBlockSubrequestsPerQuery: armBPoint.blocksRequired,
    oneBlockBytesPerQuery: armBPoint.totalBlockBytes,
    carv2ColdSubrequestsPerQuery: armCPoint64.rangeRequests,
    carv2ColdBytesPerQuery: armCPoint64.bytesRead,
    carv2ZstdStorageSavingsRatio: Number(zstdSavingsRatio.toFixed(4)),
  });

  const envMeta = {
    recordedAt: new Date().toISOString(),
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    cpus: os.cpus().length,
    cpuModel: os.cpus()[0]?.model ?? 'unknown',
    totalMemGiB: Number((os.totalmem() / (1024 ** 3)).toFixed(2)),
    warmupIters: WARMUP_ITERS,
    timedIters: TIMED_ITERS,
    totalDurationSec: Number(((performance.now() - tStart) / 1000).toFixed(2)),
  };

  const fullResults = {
    schema: 'yataverse.snapshot-v2.b2-range-bench/v1',
    issue: 'AWAI-4435',
    environment: envMeta,
    corpora: {
      'real-repo-2746': corpus2746.stats,
      'scaled-16384': corpus16384.stats,
      'scaled-100000': corpus100000.stats,
    },
    armA_legacySnapshotV1: armA,
    armB_oneBlockPerObjectB2: armB,
    armC_carv2RangeSweep: armC,
    armD_perPageZstd: armD,
    armE_privatePerPageAead: armE,
    armF_liveBackblazeB2: armF,
  };

  const resultsJsonStr = JSON.stringify(fullResults, null, 2) + '\n';
  const resultsEdnStr = toEdn(fullResults) + '\n';
  const liveJsonStr = JSON.stringify({ environment: envMeta, liveBackblazeB2: armF }, null, 2) + '\n';
  const costJsonStr = JSON.stringify(costModel, null, 2) + '\n';

  // Automated secret-leak assertion BEFORE writing any file!
  assertNoSecretsInText('results.json', resultsJsonStr, forbiddenSecrets);
  assertNoSecretsInText('results.edn', resultsEdnStr, forbiddenSecrets);
  assertNoSecretsInText('live-b2-results.json', liveJsonStr, forbiddenSecrets);
  assertNoSecretsInText('cost-model.json', costJsonStr, forbiddenSecrets);

  fs.writeFileSync(path.join(OUT_DIR, 'results.json'), resultsJsonStr, 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, 'results.edn'), resultsEdnStr, 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, 'live-b2-results.json'), liveJsonStr, 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, 'cost-model.json'), costJsonStr, 'utf8');

  console.log(`Benchmark completed cleanly in ${envMeta.totalDurationSec}s. Evidence written to ${OUT_DIR}`);
  console.log('Secret-leak guard: PASSED (0 forbidden substrings).');
}

main().catch((err) => {
  console.error('Benchmark failed:', err instanceof Error ? err.stack : String(err));
  process.exit(1);
});
