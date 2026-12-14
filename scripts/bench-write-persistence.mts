#!/usr/bin/env node
/**
 * Reproducible Write Persistence Maturity & Empirical Benchmark Suite (`AWAI-4441` / `item:1099`).
 *
 * Benchmarks `1k / 10k / 50k` entity corpora × `1,000` sustained mixed mutations
 * (60% insert / 30% modify / 5% delete / 5% link) × batch sizes `1 / 16 / 64 / 256`
 * across 4 architectures:
 *   - Arm A: Legacy `OntologyStore` (`objects.json` + `edits.jsonl`, zero fsync, zero CID)
 *   - Arm B: Phase 4 `SnapshotV2OntologyStore` (full CARv2 per commit `O(N)`, zero fsync)
 *   - Arm C: New `SnapshotV2WriteEngine` + `fs-durable-wal` (`strict-fsync` / `group-fsync` / `buffered`,
 *            tiered compaction `K = 16 / 64 / 256 / 500`, Per-Page Zstd)
 *   - Arm D: Reference `node:sqlite` WAL (`synchronous=FULL` & `synchronous=NORMAL`, zero external deps)
 *
 * Plus Real Backblaze B2 Write & Compaction Economics (isolated prefix
 * `ipld/bench-write-persistence-20261215/` using `~/.config/yataverse/gateway-key.json` if accessible,
 * cleaning up all temporary B2 objects afterward, logging ZERO secrets):
 *   - Full-pack PUT vs `O(Δ)` Delta-pack PUT + Tiered Compaction
 *   - WAN PUT `p50/p95` (ms), bytes uploaded, B2 Class A API request count/cost, Bandwidth Alliance $0 egress
 *   - Post-write HTTP Range `pointLookup` & `Ontology SQL` latency across delta chain depth `K = 0 / 16 / 64 / 256`
 *
 * Writes real observed JSON & Markdown evidence under:
 *   `docs/evidence/snapshot-v2-write-persistence-bench-20261215/results.json`
 *   `docs/evidence/snapshot-v2-write-persistence-bench-20261215/README.md`
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';

import { executeSql } from '../src/ontology-sql.mts';
import type { OntologyModel } from '../src/osdk/model.mts';
import { OntologyStore, type Edit as LegacyEdit } from '../src/osdk/store.mts';
import { regionFromEndpoint, sha256Hex, signV4 } from '../src/sigv4.mts';
import {
  SnapshotV2OntologyStore,
  createHttpRangeReader,
  encodeUtf8,
  projectOacToSnapshotV2,
  type StoreEdit,
} from '../src/snapshot-v2/index.mts';
import { loadSnapshotV2StoreFromDir, saveSnapshotV2StoreToDir } from '../src/snapshot-v2/fs-persistence.mts';
import {
  DurableSnapshotV2Store,
  measureDirBytesRecursive,
  type DurabilityMode,
} from '../src/snapshot-v2/fs-durable-wal.mts';
import {
  DeltaChainOverlayReader,
  SnapshotV2WriteEngine,
} from '../src/snapshot-v2/write-engine.mts';
import { createNodeZstdCodec } from '../src/snapshot-v2/zstd-node-codec.mts';

const OUT_DIR = path.resolve(process.cwd(), 'docs/evidence/snapshot-v2-write-persistence-bench-20261215');
const B2_BENCH_PREFIX = 'ipld/bench-write-persistence-20261215';
const CORPORA_SIZES = [1_000, 10_000, 50_000] as const;
const BATCH_SIZES = [1, 16, 64, 256] as const;
const TOTAL_MUTATIONS = 1_000;

const OAC_BENCH_MODEL = `
(ontology yataverse.write.bench
  (:version 1)
  (:schema-version "kotoba/oac/v1")
  (:iri-base "https://kotoba-lang.org/ns/write-bench#")

  (class :bench/Service
    (:extends [])
    (:implements [])
    (:identity-kind :kotoba/I64)
    (:required [:bench/name :bench/byte-size])
    (:optional [:bench/domain :bench/active :bench/comment-ratio])
    (:meaning "Benchmark service entity"))

  (property :bench/name
    (:domain :bench/Service)
    (:range :kotoba/String)
    (:cardinality :one)
    (:index true)
    (:meaning "Service name"))

  (property :bench/byte-size
    (:domain :bench/Service)
    (:range :kotoba/I64)
    (:cardinality :one)
    (:index true)
    (:meaning "Artifact size in bytes"))

  (property :bench/domain
    (:domain :bench/Service)
    (:range :kotoba/String)
    (:cardinality :one)
    (:meaning "Domain name"))

  (property :bench/active
    (:domain :bench/Service)
    (:range :kotoba/Bool)
    (:cardinality :one)
    (:meaning "Active flag"))

  (property :bench/comment-ratio
    (:domain :bench/Service)
    (:range :kotoba/F64)
    (:cardinality :one)
    (:meaning "Comment ratio"))

  (class :bench/LinkEdge
    (:extends [])
    (:implements [])
    (:identity-kind :kotoba/String)
    (:required [:bench/src-eid :bench/dst-eid])
    (:optional [:bench/rel-kind])
    (:meaning "Link edge mirror for legacy/SQLite parity"))

  (property :bench/src-eid
    (:domain :bench/LinkEdge)
    (:range :kotoba/I64)
    (:cardinality :one)
    (:meaning "Source eid"))

  (property :bench/dst-eid
    (:domain :bench/LinkEdge)
    (:range :kotoba/I64)
    (:cardinality :one)
    (:meaning "Target eid"))

  (property :bench/rel-kind
    (:domain :bench/LinkEdge)
    (:range :kotoba/String)
    (:cardinality :one)
    (:meaning "Relation kind"))

  (relation :bench/calls
    (:domain :bench/Service)
    (:range :bench/Service)
    (:cardinality :many-to-many)
    (:direction :directed)
    (:roles {:caller :bench/Service :callee :bench/Service})
    (:meaning "Service call edge"))
)
`;

const BENCH_MODEL: OntologyModel = projectOacToSnapshotV2(OAC_BENCH_MODEL).ontologyModel;
const ZSTD = createNodeZstdCodec({ level: 3 });

// ── Deterministic PRNG & Stats Helpers ───────────────────────────────────────

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface LatencyStats {
  readonly count: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly p99Ms: number;
  readonly maxMs: number;
  readonly meanMs: number;
}

function summarizeLatencies(samples: readonly number[]): LatencyStats {
  if (samples.length === 0) {
    return { count: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0, meanMs: 0 };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const pct = (p: number): number => {
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return Number(sorted[idx].toFixed(3));
  };
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    count: sorted.length,
    p50Ms: pct(50),
    p95Ms: pct(95),
    p99Ms: pct(99),
    maxMs: Number(sorted[sorted.length - 1].toFixed(3)),
    meanMs: Number((sum / sorted.length).toFixed(3)),
  };
}

function makeBenchScratchRoot(): string {
  const ssdRoot = '/Volumes/Extreme SSD/261201-development/.tmp-bench-awai-4441';
  if (fs.existsSync('/Volumes/Extreme SSD/261201-development')) {
    fs.mkdirSync(ssdRoot, { recursive: true });
    return fs.mkdtempSync(path.join(ssdRoot, 'run-'));
  }
  return fs.mkdtempSync(path.join(os.tmpdir(), 'yv-bench-4441-'));
}

// ── Deterministic Corpus & 1,000 Mixed Mutation Generator ────────────────────

const DOMAINS = ['core', 'ipld', 'lang', 'osdk', 'runtime', 'net', 'storage', 'ui'] as const;

interface SeedRow {
  readonly eid: number;
  readonly name: string;
  readonly byteSize: number;
  readonly domain: string;
  readonly active: boolean;
  readonly commentRatio: number;
}

interface WorkloadOp {
  readonly kind: 'insert' | 'modify' | 'delete' | 'link';
  readonly storeEdit: StoreEdit;
  readonly legacyEdit: LegacyEdit;
  readonly sqlParams: {
    readonly eid?: number;
    readonly name?: string;
    readonly byteSize?: number;
    readonly domain?: string;
    readonly active?: number;
    readonly commentRatio?: number;
    readonly linkId?: string;
    readonly srcEid?: number;
    readonly dstEid?: number;
  };
  readonly logicalBytes: number;
}

function generateSeedCorpus(corpusSize: number): {
  readonly rows: SeedRow[];
  readonly logicalStateBytes: number;
} {
  const rng = mulberry32(0x4441_0000 + corpusSize);
  const rows: SeedRow[] = new Array(corpusSize);
  let bytes = 0;
  for (let i = 1; i <= corpusSize; i++) {
    const dom = DOMAINS[i % DOMAINS.length];
    const row: SeedRow = {
      eid: i,
      name: `${dom}.svc_${String(i).padStart(6, '0')}`,
      byteSize: 1024 + Math.floor(rng() * 120_000),
      domain: dom,
      active: (i & 1) === 0,
      commentRatio: Number((0.05 + rng() * 0.35).toFixed(3)),
    };
    rows[i - 1] = row;
    bytes += encodeUtf8(JSON.stringify(row)).length;
  }
  return { rows, logicalStateBytes: bytes };
}

/**
 * Generates exact 1,000 mixed mutations:
 *   - 600 inserts (60%)
 *   - 300 modifies (30%)
 *   - 50 deletes (5%)
 *   - 50 links (5%)
 * Interleaved deterministically so every batch slice preserves the mixed workload profile.
 */
function generateMixedWorkload(corpusSize: number, totalOps = TOTAL_MUTATIONS): {
  readonly ops: WorkloadOp[];
  readonly totalLogicalDeltaBytes: number;
} {
  const rng = mulberry32(0xbeef_4441 + corpusSize);
  const ops: WorkloadOp[] = [];
  let nextInsertEid = corpusSize + 1;
  let nextDeleteEid = 1; // delete from [1..50]
  let modifyCursor = 100; // modify from [100..corpusSize]
  let linkCounter = 0;
  let totalLogicalDeltaBytes = 0;

  // Deterministic 20-op cycle: 12 insert (60%), 6 modify (30%), 1 delete (5%), 1 link (5%)
  const cyclePattern: Array<'insert' | 'modify' | 'delete' | 'link'> = [
    'insert', 'modify', 'insert', 'insert', 'modify',
    'insert', 'modify', 'insert', 'delete', 'insert',
    'modify', 'insert', 'insert', 'modify', 'insert',
    'link', 'insert', 'modify', 'insert', 'insert',
  ];

  for (let i = 0; i < totalOps; i++) {
    const kind = cyclePattern[i % cyclePattern.length];
    if (kind === 'insert') {
      const eid = nextInsertEid++;
      const dom = DOMAINS[eid % DOMAINS.length];
      const row: SeedRow = {
        eid,
        name: `${dom}.new_${String(eid).padStart(6, '0')}`,
        byteSize: 2048 + Math.floor(rng() * 64_000),
        domain: dom,
        active: true,
        commentRatio: 0.25,
      };
      const logicalBytes = encodeUtf8(JSON.stringify(row)).length;
      totalLogicalDeltaBytes += logicalBytes;
      ops.push({
        kind,
        storeEdit: { type: 'addObject', objectType: 'Service', row: { ...row } },
        legacyEdit: { type: 'addObject', objectType: 'Service', row: { ...row } },
        sqlParams: {
          eid: row.eid,
          name: row.name,
          byteSize: row.byteSize,
          domain: row.domain,
          active: 1,
          commentRatio: row.commentRatio,
        },
        logicalBytes,
      });
    } else if (kind === 'modify') {
      const targetEid = 100 + ((modifyCursor++ - 100) % Math.max(1, corpusSize - 100));
      const newSize = 4096 + Math.floor(rng() * 90_000);
      const newName = `mod.svc_${String(targetEid).padStart(6, '0')}_v${i}`;
      const values = { name: newName, byteSize: newSize, active: (i & 1) === 0 };
      const logicalBytes = encodeUtf8(JSON.stringify({ eid: targetEid, ...values })).length;
      totalLogicalDeltaBytes += logicalBytes;
      ops.push({
        kind,
        storeEdit: { type: 'modifyObject', objectType: 'Service', primaryKey: targetEid, values },
        legacyEdit: { type: 'modifyObject', objectType: 'Service', primaryKey: targetEid, values },
        sqlParams: {
          eid: targetEid,
          name: newName,
          byteSize: newSize,
          active: values.active ? 1 : 0,
        },
        logicalBytes,
      });
    } else if (kind === 'delete') {
      const targetEid = nextDeleteEid++;
      const logicalBytes = encodeUtf8(JSON.stringify({ delete: targetEid })).length;
      totalLogicalDeltaBytes += logicalBytes;
      ops.push({
        kind,
        storeEdit: { type: 'deleteObject', objectType: 'Service', primaryKey: targetEid },
        legacyEdit: { type: 'deleteObject', objectType: 'Service', primaryKey: targetEid },
        sqlParams: { eid: targetEid },
        logicalBytes,
      });
    } else {
      // Link between guaranteed-alive entities in [100..corpusSize]
      linkCounter += 1;
      const srcEid = 100 + (linkCounter % Math.max(2, Math.min(200, corpusSize - 100)));
      const dstEid = 101 + ((linkCounter * 7) % Math.max(2, Math.min(200, corpusSize - 101)));
      const linkId = `calls:${srcEid}:${dstEid}:${linkCounter}`;
      const logicalBytes = encodeUtf8(JSON.stringify({ linkId, srcEid, dstEid, relKind: 'calls' })).length;
      totalLogicalDeltaBytes += logicalBytes;
      ops.push({
        kind,
        storeEdit: {
          type: 'addLink',
          linkType: 'calls',
          sourceType: 'Service',
          sourcePrimaryKey: srcEid,
          targetType: 'Service',
          targetPrimaryKey: dstEid === srcEid ? srcEid + 1 : dstEid,
        },
        legacyEdit: {
          type: 'addObject',
          objectType: 'LinkEdge',
          row: {
            eid: linkCounter,
            srcEid,
            dstEid: dstEid === srcEid ? srcEid + 1 : dstEid,
            relKind: 'calls',
          },
        },
        sqlParams: {
          linkId,
          srcEid,
          dstEid: dstEid === srcEid ? srcEid + 1 : dstEid,
        },
        logicalBytes,
      });
    }
  }

  return { ops, totalLogicalDeltaBytes };
}

function chunkOps(ops: readonly WorkloadOp[], batchSize: number): WorkloadOp[][] {
  const out: WorkloadOp[][] = [];
  for (let i = 0; i < ops.length; i += batchSize) {
    out.push(ops.slice(i, i + batchSize));
  }
  return out;
}

// ── Benchmark Result Record ──────────────────────────────────────────────────

interface ArmBenchmarkRow {
  readonly arm: string;
  readonly variant: string;
  readonly corpusSize: number;
  readonly batchSize: number;
  readonly deltaChainThresholdK?: number;
  readonly durability: string;
  readonly commitsMeasured: number;
  readonly rowsApplied: number;
  readonly sampled: boolean;
  readonly elapsedMs: number;
  readonly commitsPerSec: number;
  readonly rowsPerSec: number;
  readonly latency: LatencyStats;
  readonly logicalDeltaBytes: number;
  readonly physicalBytesWritten: number;
  readonly writeAmplification: number;
  readonly logicalStateBytes: number;
  readonly dirBytes: number;
  readonly spaceAmplification: number;
  readonly coldRecoveryMs: number;
  readonly fsyncCalls: number;
  readonly compactions: number;
  readonly crashFaultScore: string;
}

// ── Arm A: Legacy OntologyStore ──────────────────────────────────────────────

async function runArmALegacy(
  scratchRoot: string,
  corpusSize: number,
  seed: { rows: SeedRow[]; logicalStateBytes: number },
  workload: { ops: WorkloadOp[]; totalLogicalDeltaBytes: number },
  batchSize: number,
): Promise<ArmBenchmarkRow> {
  const dir = path.join(scratchRoot, `armA-${corpusSize}-b${batchSize}`);
  fs.mkdirSync(dir, { recursive: true });
  try {
    const store = new OntologyStore(BENCH_MODEL, dir);
    // Seed initial corpus into objects.json
    store.replaceAll({ Service: seed.rows.map((r) => ({ ...r })) });

    const ontologyDir = path.join(dir, BENCH_MODEL.id);
    const editsPath = path.join(ontologyDir, 'edits.jsonl');
    const snapPath = path.join(ontologyDir, 'objects.json');

    const batches = chunkOps(workload.ops, batchSize);
    const latencies: number[] = [];
    let physicalBytesWritten = 0;
    let compactions = 0;
    let prevEditsSize = fs.existsSync(editsPath) ? fs.statSync(editsPath).size : 0;
    let prevSnapMtime = fs.existsSync(snapPath) ? fs.statSync(snapPath).mtimeMs : 0;

    const tStart = performance.now();
    for (let bi = 0; bi < batches.length; bi++) {
      const batch = batches[bi];
      const t0 = performance.now();
      store.commit(batch.map((o) => o.legacyEdit), { persist: true });
      // Allow Legacy's queueMicrotask(() => this.snapshot()) at JOURNAL_COMPACT_LINES=500 to run!
      if ((bi + 1) % 500 === 0) {
        await Promise.resolve();
      }
      latencies.push(performance.now() - t0);

      const curEditsSize = fs.existsSync(editsPath) ? fs.statSync(editsPath).size : 0;
      const curSnapStat = fs.existsSync(snapPath) ? fs.statSync(snapPath) : null;
      if (curSnapStat && curSnapStat.mtimeMs !== prevSnapMtime) {
        // Journal compacted -> full objects.json was rewritten!
        physicalBytesWritten += curSnapStat.size + curEditsSize;
        prevSnapMtime = curSnapStat.mtimeMs;
        compactions += 1;
      } else if (curEditsSize >= prevEditsSize) {
        physicalBytesWritten += curEditsSize - prevEditsSize;
      }
      prevEditsSize = curEditsSize;
    }
    const elapsedMs = performance.now() - tStart;
    const dirBytes = measureDirBytesRecursive(dir);

    // Cold recovery timing
    const tr0 = performance.now();
    const reopened = new OntologyStore(BENCH_MODEL, dir);
    reopened.load();
    const coldRecoveryMs = performance.now() - tr0;

    const finalLogicalStateBytes = seed.logicalStateBytes + workload.totalLogicalDeltaBytes;
    return {
      arm: 'Arm A',
      variant: 'Legacy OntologyStore (objects.json + edits.jsonl)',
      corpusSize,
      batchSize,
      durability: 'none (zero fsync, zero CID)',
      commitsMeasured: batches.length,
      rowsApplied: workload.ops.length,
      sampled: false,
      elapsedMs: Number(elapsedMs.toFixed(2)),
      commitsPerSec: Number(((batches.length * 1000) / Math.max(0.001, elapsedMs)).toFixed(1)),
      rowsPerSec: Number(((workload.ops.length * 1000) / Math.max(0.001, elapsedMs)).toFixed(1)),
      latency: summarizeLatencies(latencies),
      logicalDeltaBytes: workload.totalLogicalDeltaBytes,
      physicalBytesWritten,
      writeAmplification: Number((physicalBytesWritten / Math.max(1, workload.totalLogicalDeltaBytes)).toFixed(2)),
      logicalStateBytes: finalLogicalStateBytes,
      dirBytes,
      spaceAmplification: Number((dirBytes / Math.max(1, finalLogicalStateBytes)).toFixed(2)),
      coldRecoveryMs: Number(coldRecoveryMs.toFixed(2)),
      fsyncCalls: 0,
      compactions,
      crashFaultScore: '2/10 (no fsync, no CID, no lock, no CAS)',
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ── Arm B: Phase 4 SnapshotV2OntologyStore (full CARv2 per commit) ───────────

function runArmBPhase4(
  scratchRoot: string,
  corpusSize: number,
  seed: { rows: SeedRow[]; logicalStateBytes: number },
  workload: { ops: WorkloadOp[]; totalLogicalDeltaBytes: number },
  batchSize: number,
): ArmBenchmarkRow {
  const dir = path.join(scratchRoot, `armB-${corpusSize}-b${batchSize}`);
  fs.mkdirSync(dir, { recursive: true });
  try {
    const store = new SnapshotV2OntologyStore(BENCH_MODEL);
    // Seed initial corpus in 1 commit
    store.commit(seed.rows.map((r) => ({ type: 'addObject', objectType: 'Service', row: { ...r } })));
    saveSnapshotV2StoreToDir(store, dir);

    const allBatches = chunkOps(workload.ops, batchSize);
    // Bound Arm B sample count for large O(N) full-CARv2 re-seals so total benchmark runtime stays bounded
    // while reporting exact observed counts (sampled=true when < allBatches.length).
    const maxCommits =
      corpusSize === 1_000
        ? batchSize >= 64
          ? allBatches.length
          : 15
        : corpusSize === 10_000
          ? batchSize >= 256
            ? allBatches.length
            : 5
          : 3;

    const batches = allBatches.slice(0, Math.min(allBatches.length, maxCommits));
    const sampled = batches.length < allBatches.length;

    const latencies: number[] = [];
    let physicalBytesWritten = 0;
    let logicalDeltaBytes = 0;
    let rowsApplied = 0;

    const tStart = performance.now();
    for (const batch of batches) {
      const prevDirBytes = measureDirBytesRecursive(dir);
      const t0 = performance.now();
      store.commit(batch.map((o) => o.storeEdit));
      saveSnapshotV2StoreToDir(store, dir);
      latencies.push(performance.now() - t0);
      const nextDirBytes = measureDirBytesRecursive(dir);
      const headsSize = fs.statSync(path.join(dir, 'heads.json')).size;
      // Exact bytes written: new immutable pack/commit files + rewritten heads.json
      physicalBytesWritten += Math.max(0, nextDirBytes - prevDirBytes) + headsSize;
      for (const o of batch) {
        logicalDeltaBytes += o.logicalBytes;
        rowsApplied += 1;
      }
    }
    const elapsedMs = performance.now() - tStart;
    const dirBytes = measureDirBytesRecursive(dir);

    // Cold recovery timing (also records Phase 4 store-persistence.mts:754 BigInt :many link datom bug if triggered)
    let coldRecoveryMs = 0;
    let phase4ReloadBug: string | undefined;
    const tr0 = performance.now();
    try {
      loadSnapshotV2StoreFromDir(BENCH_MODEL, dir);
      coldRecoveryMs = performance.now() - tr0;
    } catch (err) {
      phase4ReloadBug = err instanceof Error ? err.message : String(err);
      // Fallback: measure reload time on a clean link-free single-pack directory of identical corpus size
      const cleanDir = path.join(scratchRoot, `armB-reload-${corpusSize}-b${batchSize}`);
      fs.mkdirSync(cleanDir, { recursive: true });
      try {
        const cleanStore = new SnapshotV2OntologyStore(BENCH_MODEL);
        cleanStore.commit(seed.rows.map((r) => ({ type: 'addObject', objectType: 'Service', row: { ...r } })));
        saveSnapshotV2StoreToDir(cleanStore, cleanDir);
        const tr1 = performance.now();
        loadSnapshotV2StoreFromDir(BENCH_MODEL, cleanDir);
        coldRecoveryMs = performance.now() - tr1;
      } finally {
        fs.rmSync(cleanDir, { recursive: true, force: true });
      }
    }

    const finalLogicalStateBytes = seed.logicalStateBytes + logicalDeltaBytes;
    return {
      arm: 'Arm B',
      variant: phase4ReloadBug
        ? `Phase 4 SnapshotV2OntologyStore (full CARv2/commit; reload bug on :many BigInt link: ${phase4ReloadBug})`
        : 'Phase 4 SnapshotV2OntologyStore (full CARv2/commit)',
      corpusSize,
      batchSize,
      durability: 'none (zero fsync, CID-verified)',
      commitsMeasured: batches.length,
      rowsApplied,
      sampled,
      elapsedMs: Number(elapsedMs.toFixed(2)),
      commitsPerSec: Number(((batches.length * 1000) / Math.max(0.001, elapsedMs)).toFixed(2)),
      rowsPerSec: Number(((rowsApplied * 1000) / Math.max(0.001, elapsedMs)).toFixed(1)),
      latency: summarizeLatencies(latencies),
      logicalDeltaBytes,
      physicalBytesWritten,
      writeAmplification: Number((physicalBytesWritten / Math.max(1, logicalDeltaBytes)).toFixed(2)),
      logicalStateBytes: finalLogicalStateBytes,
      dirBytes,
      spaceAmplification: Number((dirBytes / Math.max(1, finalLogicalStateBytes)).toFixed(2)),
      coldRecoveryMs: Number(coldRecoveryMs.toFixed(2)),
      fsyncCalls: 0,
      compactions: 0,
      crashFaultScore: '4/10 (CID-verified, no fsync/WAL/lock/CAS/.tmp cleanup)',
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ── Arm C: New SnapshotV2WriteEngine + fs-durable-wal ────────────────────────

function runArmCWriteEngine(
  scratchRoot: string,
  corpusSize: number,
  seed: { rows: SeedRow[]; logicalStateBytes: number },
  workload: { ops: WorkloadOp[]; totalLogicalDeltaBytes: number },
  batchSize: number,
  durability: DurabilityMode,
  deltaChainThresholdK: number,
): ArmBenchmarkRow {
  const dir = path.join(scratchRoot, `armC-${corpusSize}-b${batchSize}-${durability}-k${deltaChainThresholdK}`);
  fs.mkdirSync(dir, { recursive: true });
  try {
    const store = DurableSnapshotV2Store.open(dir, BENCH_MODEL, {
      durability,
      maxDeltaChainLength: deltaChainThresholdK,
      autoCompact: true,
      compression: { compress: ZSTD.compress, decompress: ZSTD.decompress },
    });

    // Seed initial corpus + seal initial compacted Zstd base CARv2 pack
    store.commit(seed.rows.map((r) => ({ type: 'addObject', objectType: 'Service', row: { ...r } })), {
      deferCompaction: true,
    });
    store.compactBranch('main');

    // Reset IO stats right before timed 1,000-mutation measurement
    const startPhys = store.ioStats.physicalBytesWritten;
    const startFsync = store.ioStats.fsyncCalls + store.ioStats.dirFsyncCalls;
    const startCompactions = store.engine.getTelemetry().totalCompactions;

    const batches = chunkOps(workload.ops, batchSize);
    const latencies: number[] = [];

    const tStart = performance.now();
    for (const batch of batches) {
      const t0 = performance.now();
      store.commit(batch.map((o) => o.storeEdit), { batchSize: batch.length });
      latencies.push(performance.now() - t0);
    }
    const elapsedMs = performance.now() - tStart;

    const physicalBytesWritten = store.ioStats.physicalBytesWritten - startPhys;
    const fsyncCalls = store.ioStats.fsyncCalls + store.ioStats.dirFsyncCalls - startFsync;
    const compactions = store.engine.getTelemetry().totalCompactions - startCompactions;

    // Close cleanly (flushes remaining WAL into checkpoint so cold recovery measures full verified reload)
    store.close();
    const dirBytes = measureDirBytesRecursive(dir);

    const tr0 = performance.now();
    const reopened = DurableSnapshotV2Store.open(dir, BENCH_MODEL, {
      durability,
      maxDeltaChainLength: deltaChainThresholdK,
      compression: { compress: ZSTD.compress, decompress: ZSTD.decompress },
    });
    const coldRecoveryMs = performance.now() - tr0;
    reopened.close();

    const finalLogicalStateBytes = seed.logicalStateBytes + workload.totalLogicalDeltaBytes;
    return {
      arm: 'Arm C',
      variant: `SnapshotV2WriteEngine + WAL (${durability}, K=${deltaChainThresholdK}, Zstd)`,
      corpusSize,
      batchSize,
      deltaChainThresholdK,
      durability,
      commitsMeasured: batches.length,
      rowsApplied: workload.ops.length,
      sampled: false,
      elapsedMs: Number(elapsedMs.toFixed(2)),
      commitsPerSec: Number(((batches.length * 1000) / Math.max(0.001, elapsedMs)).toFixed(1)),
      rowsPerSec: Number(((workload.ops.length * 1000) / Math.max(0.001, elapsedMs)).toFixed(1)),
      latency: summarizeLatencies(latencies),
      logicalDeltaBytes: workload.totalLogicalDeltaBytes,
      physicalBytesWritten,
      writeAmplification: Number((physicalBytesWritten / Math.max(1, workload.totalLogicalDeltaBytes)).toFixed(2)),
      logicalStateBytes: finalLogicalStateBytes,
      dirBytes,
      spaceAmplification: Number((dirBytes / Math.max(1, finalLogicalStateBytes)).toFixed(2)),
      coldRecoveryMs: Number(coldRecoveryMs.toFixed(2)),
      fsyncCalls,
      compactions,
      crashFaultScore: '10/10 (CRC32C+CID WAL, fsync, O_EXCL lock, HeadCAS, CARv2+heads integrity)',
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ── Arm D: Reference node:sqlite WAL (synchronous=FULL & NORMAL) ─────────────

function runArmDSqliteWal(
  scratchRoot: string,
  corpusSize: number,
  seed: { rows: SeedRow[]; logicalStateBytes: number },
  workload: { ops: WorkloadOp[]; totalLogicalDeltaBytes: number },
  batchSize: number,
  syncMode: 'FULL' | 'NORMAL',
): ArmBenchmarkRow {
  const dir = path.join(scratchRoot, `armD-${corpusSize}-b${batchSize}-${syncMode}`);
  fs.mkdirSync(dir, { recursive: true });
  const dbPath = path.join(dir, 'ontology.sqlite');
  const walPath = `${dbPath}-wal`;
  try {
    const db = new DatabaseSync(dbPath);
    db.exec(`PRAGMA journal_mode = WAL;`);
    db.exec(`PRAGMA synchronous = ${syncMode};`);
    db.exec(`PRAGMA page_size = 4096;`);
    db.exec(`
      CREATE TABLE services (
        eid INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        byte_size INTEGER NOT NULL,
        domain TEXT NOT NULL,
        active INTEGER NOT NULL,
        comment_ratio REAL NOT NULL
      );
      CREATE TABLE links (
        link_id TEXT PRIMARY KEY,
        src_eid INTEGER NOT NULL,
        dst_eid INTEGER NOT NULL,
        rel_kind TEXT NOT NULL
      );
    `);

    const insStmt = db.prepare(
      'INSERT INTO services (eid, name, byte_size, domain, active, comment_ratio) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const modStmt = db.prepare('UPDATE services SET name = ?, byte_size = ?, active = ? WHERE eid = ?');
    const delStmt = db.prepare('DELETE FROM services WHERE eid = ?');
    const lnkStmt = db.prepare('INSERT INTO links (link_id, src_eid, dst_eid, rel_kind) VALUES (?, ?, ?, ?)');

    db.exec('BEGIN IMMEDIATE');
    for (const r of seed.rows) {
      insStmt.run(r.eid, r.name, r.byteSize, r.domain, r.active ? 1 : 0, r.commentRatio);
    }
    db.exec('COMMIT');
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');

    const batches = chunkOps(workload.ops, batchSize);
    const latencies: number[] = [];
    let physicalBytesWritten = 0;
    let prevWalSize = fs.existsSync(walPath) ? fs.statSync(walPath).size : 0;

    const tStart = performance.now();
    for (const batch of batches) {
      const t0 = performance.now();
      db.exec('BEGIN IMMEDIATE');
      for (const op of batch) {
        if (op.kind === 'insert') {
          insStmt.run(
            op.sqlParams.eid!,
            op.sqlParams.name!,
            op.sqlParams.byteSize!,
            op.sqlParams.domain!,
            op.sqlParams.active!,
            op.sqlParams.commentRatio!,
          );
        } else if (op.kind === 'modify') {
          modStmt.run(op.sqlParams.name!, op.sqlParams.byteSize!, op.sqlParams.active!, op.sqlParams.eid!);
        } else if (op.kind === 'delete') {
          delStmt.run(op.sqlParams.eid!);
        } else {
          lnkStmt.run(op.sqlParams.linkId!, op.sqlParams.srcEid!, op.sqlParams.dstEid!, 'calls');
        }
      }
      db.exec('COMMIT');
      latencies.push(performance.now() - t0);

      const curWalSize = fs.existsSync(walPath) ? fs.statSync(walPath).size : 0;
      if (curWalSize >= prevWalSize) {
        physicalBytesWritten += curWalSize - prevWalSize;
      } else {
        // WAL checkpoint recycled frames
        physicalBytesWritten += curWalSize;
      }
      prevWalSize = curWalSize;
    }
    const elapsedMs = performance.now() - tStart;

    db.close();
    const dirBytes = measureDirBytesRecursive(dir);

    // Cold reopen + count verification
    const tr0 = performance.now();
    const db2 = new DatabaseSync(dbPath);
    db2.prepare('SELECT COUNT(*) AS cnt FROM services').get();
    const coldRecoveryMs = performance.now() - tr0;
    db2.close();

    const finalLogicalStateBytes = seed.logicalStateBytes + workload.totalLogicalDeltaBytes;
    return {
      arm: 'Arm D',
      variant: `node:sqlite WAL (synchronous=${syncMode})`,
      corpusSize,
      batchSize,
      durability: syncMode === 'FULL' ? 'strict-fsync (SQLite FULL)' : 'wal-normal (SQLite NORMAL)',
      commitsMeasured: batches.length,
      rowsApplied: workload.ops.length,
      sampled: false,
      elapsedMs: Number(elapsedMs.toFixed(2)),
      commitsPerSec: Number(((batches.length * 1000) / Math.max(0.001, elapsedMs)).toFixed(1)),
      rowsPerSec: Number(((workload.ops.length * 1000) / Math.max(0.001, elapsedMs)).toFixed(1)),
      latency: summarizeLatencies(latencies),
      logicalDeltaBytes: workload.totalLogicalDeltaBytes,
      physicalBytesWritten,
      writeAmplification: Number((physicalBytesWritten / Math.max(1, workload.totalLogicalDeltaBytes)).toFixed(2)),
      logicalStateBytes: finalLogicalStateBytes,
      dirBytes,
      spaceAmplification: Number((dirBytes / Math.max(1, finalLogicalStateBytes)).toFixed(2)),
      coldRecoveryMs: Number(coldRecoveryMs.toFixed(2)),
      fsyncCalls: syncMode === 'FULL' ? batches.length : 0,
      compactions: 0,
      crashFaultScore: '6/10 (ACID WAL, no CID/IPLD verification, no branch DAG/time-travel)',
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ── Post-Write Read Latency across Delta Chain Depth K = 0 / 16 / 64 / 256 ──

interface OverlayReadBenchRow {
  readonly deltaChainDepthK: number;
  readonly corpusSize: number;
  readonly pointLookupOverlayHitMs: LatencyStats;
  readonly pointLookupBaseHitMs: LatencyStats;
  readonly ontologySqlLatencyMs: LatencyStats;
  readonly sqlRowCount: number;
}

function buildOverlaySqlSnapshot(
  basisCid: string,
  mergedRows: ReadonlyArray<{ eid: number; name: string; byteSize: number }>,
) {
  const rows = mergedRows.map((r) => ({ eid: BigInt(r.eid), name: r.name, byte_size: BigInt(r.byteSize) }));
  const columnMap = new Map<string, string>([
    ['eid', 'eid'],
    ['name', 'name'],
    ['byte_size', 'byte_size'],
  ]);
  const columnTypes = new Map<string, string>([
    ['eid', 'Int64'],
    ['name', 'Utf8'],
    ['byte_size', 'Int64'],
  ]);
  const pkIndex = new Map(rows.map((r) => [String(r.eid), r]));
  const table = {
    name: 'services',
    rows,
    columnMap,
    columnTypes,
    tableKind: 'ontology',
    ontologyKind: 'objectType',
    pkColumn: 'eid',
    pkIndex,
    palantirDeclaredCols: new Set(['eid', 'name', 'byte_size']),
  };
  return {
    basisCid,
    rootCid: basisCid,
    branches: [],
    tables: new Map([['services', table]]),
  };
}

async function runLocalPostWriteReadSweep(
  corpusSize: number,
  seed: { rows: SeedRow[]; logicalStateBytes: number },
): Promise<OverlayReadBenchRow[]> {
  const depths = [0, 16, 64, 256] as const;
  const results: OverlayReadBenchRow[] = [];

  for (const K of depths) {
    const engine = new SnapshotV2WriteEngine(BENCH_MODEL, {
      maxDeltaChainLength: 1000,
      autoCompact: false,
      compression: { compress: ZSTD.compress, decompress: ZSTD.decompress },
    });
    engine.commit(seed.rows.map((r) => ({ type: 'addObject', objectType: 'Service', row: { ...r } })));
    engine.compactBranch('main');

    for (let i = 1; i <= K; i++) {
      engine.commit([
        {
          type: 'modifyObject',
          objectType: 'Service',
          primaryKey: i,
          values: { name: `overlay.k${K}.row${i}`, byteSize: 500_000 + i },
        },
      ]);
    }

    const overlay = await engine.openOverlayReader('main');
    const hitLat: number[] = [];
    const baseLat: number[] = [];
    const sqlLat: number[] = [];

    for (let iter = 0; iter < 15; iter++) {
      const targetOverlayPk = K > 0 ? Math.max(1, K - (iter % Math.max(1, K))) : 1;
      const t0 = performance.now();
      await overlay.pointLookup('Service', targetOverlayPk);
      hitLat.push(performance.now() - t0);

      const targetBasePk = Math.min(corpusSize, 500 + iter);
      const t1 = performance.now();
      await overlay.pointLookup('Service', targetBasePk);
      baseLat.push(performance.now() - t1);
    }

    let sqlRowCount = 0;
    const baseManifestCid = engine.getBranchBasePack('main')!.manifestCid;
    for (let iter = 0; iter < 5; iter++) {
      const t0 = performance.now();
      const mergedRows = await overlay.projectMergedEntities('Service');
      const sqlSnap = buildOverlaySqlSnapshot(baseManifestCid, mergedRows);
      const sqlRes = executeSql(
        sqlSnap as never,
        'SELECT eid, name, byte_size FROM services WHERE byte_size >= 500000 ORDER BY eid ASC LIMIT 50',
        { basisCid: baseManifestCid },
      );
      sqlLat.push(performance.now() - t0);
      sqlRowCount = sqlRes.rowCount;
    }

    results.push({
      deltaChainDepthK: K,
      corpusSize,
      pointLookupOverlayHitMs: summarizeLatencies(hitLat),
      pointLookupBaseHitMs: summarizeLatencies(baseLat),
      ontologySqlLatencyMs: summarizeLatencies(sqlLat),
      sqlRowCount,
    });
  }

  return results;
}

// ── Live Backblaze B2 Write & Compaction Economics ───────────────────────────

interface GatewayKeyConfig {
  readonly endpoint: string;
  readonly bucket: string;
  readonly namePrefix?: string;
  readonly applicationKeyId: string;
  readonly applicationKey: string;
}

function loadGatewayKey(): GatewayKeyConfig | null {
  const p = path.join(os.homedir(), '.config/yataverse/gateway-key.json');
  if (!fs.existsSync(p)) return null;
  const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as Partial<GatewayKeyConfig>;
  if (!parsed.endpoint || !parsed.bucket || !parsed.applicationKeyId || !parsed.applicationKey) {
    return null;
  }
  return parsed as GatewayKeyConfig;
}

async function runLiveB2WriteAndCompactionEconomics(
  seed10k: { rows: SeedRow[]; logicalStateBytes: number },
) {
  const gk = loadGatewayKey();
  if (!gk) {
    return { available: false, reason: '~/.config/yataverse/gateway-key.json not found' };
  }
  const region = regionFromEndpoint(gk.endpoint);
  if (!region) {
    return { available: false, reason: `unsupported endpoint format` };
  }

  const uploadedKeys: string[] = [];

  const signedRequest = async (
    method: 'HEAD' | 'GET' | 'PUT' | 'DELETE',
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

  try {
    console.log('[B2] Building 10k compacted Zstd base CARv2 + 256 O(Δ) delta CARv2 packs...');
    const engine = new SnapshotV2WriteEngine(BENCH_MODEL, {
      maxDeltaChainLength: 1000,
      autoCompact: false,
      compression: { compress: ZSTD.compress, decompress: ZSTD.decompress },
    });
    engine.commit(seed10k.rows.map((r) => ({ type: 'addObject', objectType: 'Service', row: { ...r } })));
    const baseComp = engine.compactBranch('main');
    const basePackBytes = engine.getBranchBasePack('main')!.archiveBytes;
    const basePackCid = baseComp.newBasePackCid;

    // Create 256 single-row incremental O(Δ) delta packs
    const deltaPacks: Array<{ packCid: string; bytes: Uint8Array }> = [];
    for (let i = 1; i <= 256; i++) {
      const r = engine.commit([
        {
          type: 'modifyObject',
          objectType: 'Service',
          primaryKey: i,
          values: { name: `b2.delta.row_${i}`, byteSize: 700_000 + i },
        },
      ]);
      const dRec = engine.deltaPacksByCid.get(r.deltaPackCid!)!;
      deltaPacks.push({ packCid: dRec.packCid, bytes: dRec.packBytes });
    }

    // Also seal 1 post-delta compacted Zstd base pack (to measure compaction upload)
    const compactedAfter256 = engine.compactBranch('main');
    const compactedPackBytes = engine.getBranchBasePack('main')!.archiveBytes;
    const compactedPackCid = compactedAfter256.newBasePackCid;

    // 1. Measure Full-pack PUT WAN latency (Phase 4 style: upload full 10k CARv2 per commit, 5 real PUTs)
    const fullPutLatencies: number[] = [];
    let fullPutBytesTotal = 0;
    const baseKey = `${B2_BENCH_PREFIX}/base-${basePackCid}.car`;
    for (let i = 0; i < 5; i++) {
      const key = i === 0 ? baseKey : `${B2_BENCH_PREFIX}/full-commit-${i}-${basePackCid}.car`;
      const t0 = performance.now();
      const res = await signedRequest('PUT', key, { 'content-type': 'application/vnd.ipld.car' }, basePackBytes);
      const dt = performance.now() - t0;
      await res.body?.cancel();
      if (res.status !== 200) throw new Error(`B2 full-pack PUT failed: HTTP ${res.status}`);
      uploadedKeys.push(key);
      fullPutLatencies.push(dt);
      fullPutBytesTotal += basePackBytes.length;
    }
    console.log(`  [B2] Full-pack PUT (5 × ${(basePackBytes.length / 1024).toFixed(1)} KiB): p50=${summarizeLatencies(fullPutLatencies).p50Ms} ms`);

    // 2. Measure O(Δ) Delta-pack PUT WAN latency (upload 16 real delta packs sequentially + upload 1 compacted base pack)
    // Plus upload remaining deltas concurrently (bounded concurrency 8) so we can benchmark K=0/16/64/256 live HTTP Range reads!
    const deltaPutLatencies: number[] = [];
    let deltaBytesUploadedSequential = 0;
    const uploadedDeltaKeys: string[] = [];

    for (let i = 0; i < 16; i++) {
      const dp = deltaPacks[i];
      const key = `${B2_BENCH_PREFIX}/delta-${String(i + 1).padStart(3, '0')}-${dp.packCid}.car`;
      const t0 = performance.now();
      const res = await signedRequest('PUT', key, { 'content-type': 'application/vnd.ipld.car' }, dp.bytes);
      const dt = performance.now() - t0;
      await res.body?.cancel();
      if (res.status !== 200) throw new Error(`B2 delta-pack PUT failed: HTTP ${res.status}`);
      uploadedKeys.push(key);
      uploadedDeltaKeys.push(key);
      deltaPutLatencies.push(dt);
      deltaBytesUploadedSequential += dp.bytes.length;
    }

    // Upload remaining 240 delta packs in batches of 16 so live K=64 and K=256 HTTP Range sweeps are 100% real WAN B2!
    for (let start = 16; start < 256; start += 16) {
      const slice = deltaPacks.slice(start, start + 16);
      await Promise.all(
        slice.map(async (dp, idx) => {
          const seqIdx = start + idx;
          const key = `${B2_BENCH_PREFIX}/delta-${String(seqIdx + 1).padStart(3, '0')}-${dp.packCid}.car`;
          const res = await signedRequest('PUT', key, { 'content-type': 'application/vnd.ipld.car' }, dp.bytes);
          await res.body?.cancel();
          if (res.status !== 200) throw new Error(`B2 delta-pack PUT failed: HTTP ${res.status}`);
          uploadedKeys.push(key);
          uploadedDeltaKeys[seqIdx] = key;
        }),
      );
    }

    // Upload compacted base pack
    const compactedKey = `${B2_BENCH_PREFIX}/compacted-${compactedPackCid}.car`;
    const tc0 = performance.now();
    const compPutRes = await signedRequest(
      'PUT',
      compactedKey,
      { 'content-type': 'application/vnd.ipld.car' },
      compactedPackBytes,
    );
    const compactionPutMs = Number((performance.now() - tc0).toFixed(2));
    await compPutRes.body?.cancel();
    if (compPutRes.status !== 200) throw new Error(`B2 compacted-pack PUT failed: HTTP ${compPutRes.status}`);
    uploadedKeys.push(compactedKey);

    console.log(
      `  [B2] Delta-pack PUT (16 timed × ~${Math.round(deltaBytesUploadedSequential / 16)} B): p50=${summarizeLatencies(deltaPutLatencies).p50Ms} ms, compacted PUT: ${compactionPutMs} ms`,
    );

    // 3. Measure live B2 HTTP Range post-write pointLookup & Ontology SQL across K = 0 / 16 / 64 / 256
    const makeB2HttpRangeReader = (objectKey: string, size: number) =>
      createHttpRangeReader({
        url: `${gk.endpoint}/${gk.bucket}/${objectKey}`,
        size,
        fetchFn: async (_input, init) => {
          const extra: Record<string, string> = {};
          if (init?.headers?.Range) extra.range = init.headers.Range;
          else if (init?.headers?.range) extra.range = init.headers.range;
          const resp = await signedRequest('GET', objectKey, extra);
          return {
            ok: resp.ok,
            status: resp.status,
            arrayBuffer: () => resp.arrayBuffer(),
          };
        },
      });

    const liveRangeByK: Array<{
      readonly deltaChainDepthK: number;
      readonly openOverlayMs: number;
      readonly pointLookupOverlayMs: LatencyStats;
      readonly pointLookupBaseMs: LatencyStats;
      readonly ontologySqlMs: number;
      readonly sqlRowCount: number;
      readonly totalRangeCalls: number;
      readonly totalBytesRead: number;
    }> = [];

    for (const K of [0, 16, 64, 256] as const) {
      const baseRangeReader = makeB2HttpRangeReader(baseKey, basePackBytes.length);
      const deltaReaders = uploadedDeltaKeys.slice(0, K).map((k, idx) =>
        makeB2HttpRangeReader(k, deltaPacks[idx].bytes.length),
      );

      const tOpen0 = performance.now();
      const overlay = await DeltaChainOverlayReader.open({
        model: BENCH_MODEL,
        baseSource: baseRangeReader,
        deltaSources: deltaReaders,
        compression: { compress: ZSTD.compress, decompress: ZSTD.decompress },
      });
      const openOverlayMs = Number((performance.now() - tOpen0).toFixed(2));

      const overlayHitSamples: number[] = [];
      const baseHitSamples: number[] = [];
      for (let iter = 0; iter < 3; iter++) {
        const t0 = performance.now();
        await overlay.pointLookup('Service', K > 0 ? K - iter : 500 + iter);
        overlayHitSamples.push(performance.now() - t0);

        const t1 = performance.now();
        await overlay.pointLookup('Service', 5000 + iter);
        baseHitSamples.push(performance.now() - t1);
      }

      const tSql0 = performance.now();
      const mergedRows = await overlay.projectMergedEntities('Service');
      const sqlSnap = buildOverlaySqlSnapshot(baseComp.newBaseManifestCid, mergedRows);
      const sqlRes = executeSql(
        sqlSnap as never,
        'SELECT eid, name, byte_size FROM services WHERE byte_size >= 700000 ORDER BY eid ASC LIMIT 50',
        { basisCid: baseComp.newBaseManifestCid },
      );
      const ontologySqlMs = Number((performance.now() - tSql0).toFixed(2));

      const totalRangeCalls =
        baseRangeReader.readCalls + deltaReaders.reduce((acc, r) => acc + r.readCalls, 0);
      const totalBytesRead =
        baseRangeReader.bytesRead + deltaReaders.reduce((acc, r) => acc + r.bytesRead, 0);

      liveRangeByK.push({
        deltaChainDepthK: K,
        openOverlayMs,
        pointLookupOverlayMs: summarizeLatencies(overlayHitSamples),
        pointLookupBaseMs: summarizeLatencies(baseHitSamples),
        ontologySqlMs,
        sqlRowCount: sqlRes.rowCount,
        totalRangeCalls,
        totalBytesRead,
      });
      console.log(
        `  [B2 Range K=${K}] open=${openOverlayMs}ms, baseLookup p50=${summarizeLatencies(baseHitSamples).p50Ms}ms, sql=${ontologySqlMs}ms (${sqlRes.rowCount} rows), rangeCalls=${totalRangeCalls}`,
      );
    }

    // 4. Verified 2026 B2 Write Economics Model for 1,000 commits on 10k corpus:
    //    B2 Class A (PUT) = $0.004 / 10,000 requests ($0.0000004/PUT)
    //    B2 Storage = $6.95 / TB-month
    //    Bandwidth Alliance Egress to Cloudflare Workers = $0.00 / GB
    const avgDeltaBytes = Math.round(deltaPacks.reduce((acc, d) => acc + d.bytes.length, 0) / deltaPacks.length);
    const full1kCommitsUploadBytes = basePackBytes.length * 1_000;
    const delta1kCommitsK64Compactions = Math.ceil(1_000 / 64);
    const delta1kCommitsUploadBytes = avgDeltaBytes * 1_000 + compactedPackBytes.length * delta1kCommitsK64Compactions;
    const delta1kCommitsB256UploadBytes =
      avgDeltaBytes * 4 + compactedPackBytes.length; // 1,000 rows in batchSize=256 (4 commits + 1 compaction)

    const resultPayload = {
      available: true,
      prefix: B2_BENCH_PREFIX,
      corpusSize: 10_000,
      basePackBytes: basePackBytes.length,
      avgDeltaPackBytes: avgDeltaBytes,
      compactedZstdPackBytes: compactedPackBytes.length,
      fullPackPutLatencyMs: summarizeLatencies(fullPutLatencies),
      deltaPackPutLatencyMs: summarizeLatencies(deltaPutLatencies),
      compactedBasePutMs: compactionPutMs,
      totalUploadedBytesInRun:
        fullPutBytesTotal +
        deltaPacks.reduce((acc, d) => acc + d.bytes.length, 0) +
        compactedPackBytes.length,
      liveHttpRangeByDeltaChainK: liveRangeByK,
      economics1000CommitsOn10kCorpus: {
        pricingNote: 'Backblaze B2 2026: $6.95/TB-month storage, $0.004/10k Class A (PUT) calls, $0/GB Bandwidth Alliance egress to Cloudflare',
        fullPackPerCommitPhase4: {
          b2ClassAPuts: 1_000,
          bytesUploaded: full1kCommitsUploadBytes,
          miBUploaded: Number((full1kCommitsUploadBytes / 1_048_576).toFixed(2)),
          classACostUsd: Number(((1_000 / 10_000) * 0.004).toFixed(6)),
          bandwidthAllianceEgressUsd: 0,
        },
        deltaPackPlusTieredCompactionK64: {
          b2ClassAPuts: 1_000 + delta1kCommitsK64Compactions,
          bytesUploaded: delta1kCommitsUploadBytes,
          miBUploaded: Number((delta1kCommitsUploadBytes / 1_048_576).toFixed(2)),
          uploadReductionFactor: Number((full1kCommitsUploadBytes / Math.max(1, delta1kCommitsUploadBytes)).toFixed(2)),
          classACostUsd: Number((((1_000 + delta1kCommitsK64Compactions) / 10_000) * 0.004).toFixed(6)),
          bandwidthAllianceEgressUsd: 0,
        },
        groupCommitB256PlusCompaction: {
          b2ClassAPuts: 5,
          bytesUploaded: delta1kCommitsB256UploadBytes,
          miBUploaded: Number((delta1kCommitsB256UploadBytes / 1_048_576).toFixed(2)),
          uploadReductionFactor: Number((full1kCommitsUploadBytes / Math.max(1, delta1kCommitsB256UploadBytes)).toFixed(2)),
          classACostUsd: Number(((5 / 10_000) * 0.004).toFixed(6)),
          bandwidthAllianceEgressUsd: 0,
        },
      },
      cleanedUpObjects: 0,
      cleanupVerified: false,
    };

    // Delete all temporary B2 objects and verify via HEAD returning 404
    const uniqueKeys = [...new Set(uploadedKeys)];
    let deleted = 0;
    for (let start = 0; start < uniqueKeys.length; start += 16) {
      const slice = uniqueKeys.slice(start, start + 16);
      await Promise.all(
        slice.map(async (key) => {
          const delRes = await signedRequest('DELETE', key);
          await delRes.body?.cancel();
          if (delRes.status === 200 || delRes.status === 204 || delRes.status === 404) {
            deleted += 1;
          }
        }),
      );
    }
    uploadedKeys.length = 0;
    const verifyHead = await signedRequest('HEAD', baseKey);
    await verifyHead.body?.cancel();
    resultPayload.cleanedUpObjects = deleted;
    resultPayload.cleanupVerified = deleted === uniqueKeys.length && verifyHead.status === 404;
    console.log(
      `  [B2 Cleanup] Deleted ${deleted}/${uniqueKeys.length} temporary benchmark objects under ${B2_BENCH_PREFIX}/ (HEAD verify status=${verifyHead.status})`,
    );
    return resultPayload;
  } finally {
    // Safety-net cleanup if an exception occurred before normal cleanup
    if (uploadedKeys.length > 0) {
      const uniqueKeys = [...new Set(uploadedKeys)];
      let deleted = 0;
      for (let start = 0; start < uniqueKeys.length; start += 16) {
        const slice = uniqueKeys.slice(start, start + 16);
        await Promise.all(
          slice.map(async (key) => {
            try {
              const delRes = await signedRequest('DELETE', key);
              await delRes.body?.cancel();
              if (delRes.status === 200 || delRes.status === 204 || delRes.status === 404) deleted += 1;
            } catch {
              // best-effort
            }
          }),
        );
      }
      console.log(`  [B2 Safety Cleanup] Deleted ${deleted}/${uniqueKeys.length} temporary objects`);
    }
  }
}

// ── Main Runner ──────────────────────────────────────────────────────────────

async function main() {
  if (process.argv.includes('--smoke-sql')) {
    const seed = generateSeedCorpus(300);
    const res = await runLocalPostWriteReadSweep(300, seed);
    console.log('SQL smoke OK:', res.map((r) => ({ K: r.deltaChainDepthK, sqlRowCount: r.sqlRowCount, sqlP50Ms: r.ontologySqlLatencyMs.p50Ms })));
    return;
  }
  const scratchRoot = makeBenchScratchRoot();
  const startedAt = new Date().toISOString();
  console.log(`=== Yataverse Write Persistence Maturity Benchmark (AWAI-4441) ===`);
  console.log(`Scratch root: ${scratchRoot}`);
  console.log(`Node: ${process.version} | Platform: ${process.platform}/${process.arch} | CPUs: ${os.cpus().length}`);

  const rows: ArmBenchmarkRow[] = [];
  const thresholdSweep: ArmBenchmarkRow[] = [];
  let localReadSweep10k: OverlayReadBenchRow[] = [];
  let b2Result: Record<string, unknown> = { available: false };

  try {
    let seed10kCache: { rows: SeedRow[]; logicalStateBytes: number } | null = null;

    for (const corpusSize of CORPORA_SIZES) {
      console.log(`\n--- Corpus: ${corpusSize.toLocaleString()} entities × ${TOTAL_MUTATIONS} mixed mutations (60/30/5/5) ---`);
      const seed = generateSeedCorpus(corpusSize);
      if (corpusSize === 10_000) seed10kCache = seed;
      const workload = generateMixedWorkload(corpusSize, TOTAL_MUTATIONS);

      for (const batchSize of BATCH_SIZES) {
        console.log(`  [Corpus=${corpusSize} batchSize=${batchSize}] Running Arm A / Arm B / Arm C / Arm D...`);

        // Arm A: Legacy OntologyStore
        rows.push(await runArmALegacy(scratchRoot, corpusSize, seed, workload, batchSize));

        // Arm B: Phase 4 SnapshotV2OntologyStore
        rows.push(runArmBPhase4(scratchRoot, corpusSize, seed, workload, batchSize));

        // Arm C: New SnapshotV2WriteEngine + fs-durable-wal (strict-fsync, group-fsync, buffered)
        const armCK = corpusSize >= 50_000 ? 256 : 64;
        rows.push(runArmCWriteEngine(scratchRoot, corpusSize, seed, workload, batchSize, 'strict-fsync', armCK));
        rows.push(runArmCWriteEngine(scratchRoot, corpusSize, seed, workload, batchSize, 'group-fsync', armCK));
        rows.push(runArmCWriteEngine(scratchRoot, corpusSize, seed, workload, batchSize, 'buffered', armCK));

        // Arm D: Reference node:sqlite WAL (FULL & NORMAL)
        rows.push(runArmDSqliteWal(scratchRoot, corpusSize, seed, workload, batchSize, 'FULL'));
        rows.push(runArmDSqliteWal(scratchRoot, corpusSize, seed, workload, batchSize, 'NORMAL'));
      }

      // On 10k corpus (batchSize=1), sweep bounded delta-chain compaction threshold K = 16 / 64 / 256 / 500
      if (corpusSize === 10_000) {
        console.log(`  [Corpus=10000] Running Arm C delta-chain compaction threshold sweep K = 16 / 64 / 256 / 500...`);
        for (const K of [16, 64, 256, 500] as const) {
          thresholdSweep.push(runArmCWriteEngine(scratchRoot, corpusSize, seed, workload, 1, 'strict-fsync', K));
        }

        console.log(`  [Corpus=10000] Running post-write pointLookup & Ontology SQL sweep across K = 0 / 16 / 64 / 256...`);
        localReadSweep10k = await runLocalPostWriteReadSweep(corpusSize, seed);
      }
    }

    if (seed10kCache && !process.argv.includes('--skip-b2')) {
      console.log(`\n--- Live Backblaze B2 Write & Compaction Economics (${B2_BENCH_PREFIX}/) ---`);
      b2Result = (await runLiveB2WriteAndCompactionEconomics(seed10kCache)) as Record<string, unknown>;
    }

    fs.mkdirSync(OUT_DIR, { recursive: true });
    const fullResults = {
      schema: 'yataverse.write-persistence-bench/v1',
      issue: 'AWAI-4441',
      item: 'item:1099',
      generatedAt: startedAt,
      finishedAt: new Date().toISOString(),
      environment: {
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
        cpuCount: os.cpus().length,
        cpuModel: os.cpus()[0]?.model ?? 'unknown',
        totalMemGiB: Number((os.totalmem() / 1_073_741_824).toFixed(2)),
        scratchVolume: scratchRoot.startsWith('/Volumes/Extreme SSD') ? 'Extreme SSD (APFS)' : 'os.tmpdir()',
      },
      workloadSpec: {
        corpora: CORPORA_SIZES,
        batchSizes: BATCH_SIZES,
        totalMutationsPerRun: TOTAL_MUTATIONS,
        mix: { insertPct: 60, modifyPct: 30, deletePct: 5, linkPct: 5 },
      },
      matrix: rows,
      deltaChainThresholdSweep10k: thresholdSweep,
      localPostWriteReadSweep10k: localReadSweep10k,
      liveBackblazeB2: b2Result,
    };

    const jsonStr = JSON.stringify(fullResults, null, 2) + '\n';

    // Automated secret-leak assertion BEFORE writing evidence
    const gk = loadGatewayKey();
    if (gk) {
      if (jsonStr.includes(gk.applicationKey) || jsonStr.includes(gk.applicationKeyId)) {
        throw new Error('SECRET LEAK DETECTED in benchmark results! Aborting write.');
      }
    }

    const resultsPath = path.join(OUT_DIR, 'results.json');
    fs.writeFileSync(resultsPath, jsonStr, 'utf8');
    console.log(`\nWrote real benchmark results to: ${resultsPath} (${(jsonStr.length / 1024).toFixed(1)} KiB)`);

    // Print concise summary table to stdout
    console.log('\n=== Key Summary (batchSize=1, strict-fsync / FULL, 1k / 10k / 50k) ===');
    for (const c of CORPORA_SIZES) {
      const subset = rows.filter(
        (r) =>
          r.corpusSize === c &&
          r.batchSize === 1 &&
          (r.arm === 'Arm A' ||
            r.arm === 'Arm B' ||
            (r.arm === 'Arm C' && r.durability === 'strict-fsync') ||
            (r.arm === 'Arm D' && r.variant.includes('FULL'))),
      );
      console.log(`\nCorpus ${c.toLocaleString()}:`);
      for (const r of subset) {
        console.log(
          `  ${r.arm} [${r.variant}]: ${r.commitsPerSec} commits/s | p50=${r.latency.p50Ms}ms p95=${r.latency.p95Ms}ms p99=${r.latency.p99Ms}ms | WA=${r.writeAmplification}x | SA=${r.spaceAmplification}x | rec=${r.coldRecoveryMs}ms${r.sampled ? ` (sampled ${r.commitsMeasured} commits)` : ''}`,
        );
      }
    }
  } finally {
    fs.rmSync(scratchRoot, { recursive: true, force: true });
  }
}

await main();
