// Paged Vector ANN Index on IPLD / CARv2 (`yataverse.snapshot-v2.vector-ann/v1`).
//
// Zero `node:*` imports — 100% compatible with Node 22/24 AND Cloudflare `workerd`.
//
// Architecture:
//   - Deterministic seeded k-means++ clustering over `Float32Vector` (`FixedSizeList<Float32>`)
//     entities into `K` cluster pages.
//   - Root directory DAG-CBOR block (`0x71`) storing:
//       schema: "yataverse.snapshot-v2.vector-ann/v1"
//       dimension, metric ("cosine" | "l2" | "dot"), clusterCount, vectorCount, seed,
//       centroidBlockCid: CidLink,
//       clusterPages: [{ clusterId, count, blockCid, minEid, maxEid }]
//   - Centroid matrix block (`raw` 0x55):
//       uint32 LE clusterCount || uint32 LE dimension || clusterCount * dim * float32 LE
//   - Cluster page block (`raw` 0x55):
//       uint32 LE count || count * int64 LE eids || count * dim * float32 LE vectors
//   - Optionally Zstd-compressed per page via `maybeCompressPageBlock` / `maybeDecompressPageBlock`
//     and packed in CARv2 `0x0401` (SHA-256 or BLAKE3).
//   - Top-K search fetches ONLY the root directory + centroid matrix + `nprobe` nearest cluster
//     blocks via partial CARv2 range reads with mandatory CID verification.
//   - Fail-closed controls:
//       :vector/dimension-mismatch  (dimension <= 0, > MAX_VECTOR_DIM, or mismatched vector length)
//       :ipld/non-finite-f64        (NaN / ±Infinity in build or query vectors)
//       :vector/unsupported-metric  (metric not in cosine | l2 | dot)
//       :block/cid-mismatch         (any 1-bit tamper in root, centroid, or cluster page block)

import {
  AsyncCarV2Reader,
  CarV2Reader,
  MemoryRangeReader,
  packCarV2,
  type AsyncRangeReader,
  type CarV2BlockInput,
  type PackedCarV2,
  type SyncRangeReader,
} from './carv2.mts';
import {
  CidLink,
  Float32Vector,
  MAX_VECTOR_DIM,
  MH_BLAKE3,
  MH_SHA2_256,
  SnapshotV2Error,
  assertExactI64,
  decodeCanonicalDagCbor,
  encodeDagCborBlock,
  encodeRawBlock,
  type MultihashOptions,
} from './codec.mts';
import {
  COMPRESSED_PAGE_ENVELOPE_SCHEMA,
  maybeCompressPageBlock,
  maybeDecompressPageBlock,
  type PageCompressionOptions,
} from './page-compression.mts';

export const VECTOR_ANN_INDEX_SCHEMA = 'yataverse.snapshot-v2.vector-ann/v1';
export const DEFAULT_VECTOR_ANN_SEED = 0x5eed1234n;

export type VectorDistanceMetric = 'cosine' | 'l2' | 'dot';

const VALID_METRICS: ReadonlySet<string> = new Set(['cosine', 'l2', 'dot']);

export interface VectorEntityInput {
  readonly eid: bigint;
  readonly vector: Float32Vector | Float32Array | readonly number[];
}

export interface VectorClusterPageEntry {
  readonly clusterId: bigint;
  readonly count: bigint;
  readonly blockCid: CidLink;
  readonly minEid: bigint;
  readonly maxEid: bigint;
}

export interface VectorAnnRootDirectory {
  readonly schema: typeof VECTOR_ANN_INDEX_SCHEMA;
  readonly dimension: bigint;
  readonly metric: VectorDistanceMetric;
  readonly clusterCount: bigint;
  readonly vectorCount: bigint;
  readonly seed: bigint;
  readonly centroidBlockCid: CidLink;
  readonly clusterPages: readonly VectorClusterPageEntry[];
  readonly compression?: {
    readonly mode: 'per-page-zstd';
    readonly alg: 'zstd';
    readonly envelopeSchema: typeof COMPRESSED_PAGE_ENVELOPE_SCHEMA;
  };
}

export interface BuildVectorAnnOptions {
  readonly dimension: number;
  readonly metric: VectorDistanceMetric;
  readonly clusterCount: number;
  /** Deterministic PRNG seed for k-means++ initialization. Default: `DEFAULT_VECTOR_ANN_SEED`. */
  readonly seed?: number | bigint;
  /** Maximum Lloyd refinement iterations. Default: 12. */
  readonly maxIterations?: number;
  /** Optional per-page Zstd compression for centroid & cluster blocks. */
  readonly compression?: PageCompressionOptions;
  /** Optional multihash code (`0x12` SHA-256 default, or `0x1e` BLAKE3 with `allowBlake3`). */
  readonly multihashCode?: number;
  /** Optional CARv2 multihash allowlist options. */
  readonly multihash?: MultihashOptions;
}

export interface BuiltVectorAnnIndex {
  readonly rootCid: string;
  readonly directory: VectorAnnRootDirectory;
  readonly carv2: PackedCarV2;
  readonly blockCount: number;
  readonly compressedBlockCount: number;
}

export interface VectorAnnSearchOptions {
  readonly topK: number;
  readonly nprobe: number;
  readonly verify?: boolean;
  readonly allowBlake3?: boolean;
  readonly allowedMultihashes?: readonly number[] | ReadonlySet<number>;
  readonly compression?: PageCompressionOptions;
}

export interface VectorSearchHit {
  readonly eid: bigint;
  /**
   * Similarity / distance score according to `metric`:
   *   - `'cosine'`: cosine similarity in `[-1, 1]` (higher is closer)
   *   - `'dot'`: inner product (higher is closer)
   *   - `'l2'`: squared Euclidean distance `>= 0` (lower is closer)
   */
  readonly score: number;
  readonly clusterId?: number;
}

export interface VectorAnnSearchStats {
  readonly blocksRead: number;
  readonly bytesRead: number;
  readonly rangeReadCalls: number;
  readonly carBytesRead: number;
  readonly archiveBytesTotal: number;
  readonly clustersProbed: number;
  readonly clustersTotal: number;
  readonly candidatesEvaluated: number;
  readonly cidVerifications: number;
}

export interface VectorAnnSearchResult {
  readonly rootCid: string;
  readonly metric: VectorDistanceMetric;
  readonly dimension: number;
  readonly hits: readonly VectorSearchHit[];
  readonly stats: VectorAnnSearchStats;
}

// ── Fail-Closed Validation & Vector Math ─────────────────────────────────────

function assertValidMetric(metric: string): asserts metric is VectorDistanceMetric {
  if (!VALID_METRICS.has(metric)) {
    throw new SnapshotV2Error(
      ':vector/unsupported-metric',
      `unsupported vector metric "${String(metric)}" (expected cosine | l2 | dot)`,
    );
  }
}

function assertValidDimension(dim: number): void {
  if (!Number.isInteger(dim) || dim <= 0 || dim > MAX_VECTOR_DIM) {
    throw new SnapshotV2Error(
      ':vector/dimension-mismatch',
      `vector dimension must be integer in [1, ${MAX_VECTOR_DIM}], got ${String(dim)}`,
    );
  }
}

function toValidatedFloat32(
  vec: Float32Vector | Float32Array | readonly number[],
  expectedDim: number,
  label: string,
): Float32Array {
  const src: ArrayLike<number> = vec instanceof Float32Vector ? vec.values : vec;
  if (src.length !== expectedDim) {
    throw new SnapshotV2Error(
      ':vector/dimension-mismatch',
      `${label} dimension mismatch: expected ${expectedDim}, got ${src.length}`,
    );
  }
  const out = new Float32Array(expectedDim);
  for (let i = 0; i < expectedDim; i++) {
    const v = src[i];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new SnapshotV2Error(
        ':ipld/non-finite-f64',
        `non-finite float in ${label} at index ${i}: ${String(v)}`,
      );
    }
    const f32 = Math.fround(v);
    if (!Number.isFinite(f32)) {
      throw new SnapshotV2Error(
        ':ipld/non-finite-f64',
        `float32 overflow in ${label} at index ${i}: ${String(v)}`,
      );
    }
    out[i] = Object.is(f32, -0) ? 0 : f32;
  }
  return out;
}

function l2Sq(a: Float32Array, aOff: number, b: Float32Array, bOff: number, dim: number): number {
  let sum = 0;
  for (let i = 0; i < dim; i++) {
    const d = a[aOff + i] - b[bOff + i];
    sum += d * d;
  }
  return sum;
}

function dotProd(a: Float32Array, aOff: number, b: Float32Array, bOff: number, dim: number): number {
  let sum = 0;
  for (let i = 0; i < dim; i++) {
    sum += a[aOff + i] * b[bOff + i];
  }
  return sum;
}

function l2Norm(a: Float32Array, aOff: number, dim: number): number {
  let sum = 0;
  for (let i = 0; i < dim; i++) {
    const v = a[aOff + i];
    sum += v * v;
  }
  return Math.sqrt(sum);
}

function cosineSim(a: Float32Array, aOff: number, b: Float32Array, bOff: number, dim: number): number {
  const na = l2Norm(a, aOff, dim);
  const nb = l2Norm(b, bOff, dim);
  if (na === 0 || nb === 0) return 0;
  return dotProd(a, aOff, b, bOff, dim) / (na * nb);
}

function scoreVectors(
  metric: VectorDistanceMetric,
  q: Float32Array,
  cand: Float32Array,
  candOff: number,
  dim: number,
): number {
  switch (metric) {
    case 'cosine':
      return cosineSim(q, 0, cand, candOff, dim);
    case 'dot':
      return dotProd(q, 0, cand, candOff, dim);
    case 'l2':
      return l2Sq(q, 0, cand, candOff, dim);
  }
}

/** Returns negative if `a` is strictly better than `b` under `metric`. */
function compareHitsByMetric(metric: VectorDistanceMetric, a: VectorSearchHit, b: VectorSearchHit): number {
  if (a.score !== b.score) {
    if (metric === 'l2') {
      return a.score < b.score ? -1 : 1; // lower distance is better
    }
    return a.score > b.score ? -1 : 1; // higher cosine / dot is better
  }
  return a.eid < b.eid ? -1 : a.eid > b.eid ? 1 : 0;
}

/** Deterministic SplitMix32 PRNG returning floats in `[0, 1)`. */
function createSeededRng(seed: bigint): () => number {
  let state = Number(seed & 0xffffffffn) >>> 0;
  return () => {
    state = (state + 0x9e3779b9) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    z = (z ^ (z >>> 16)) >>> 0;
    return z / 0x100000000;
  };
}

// ── Binary Block Packing & Unpacking ─────────────────────────────────────────

export function packCentroidMatrixBlock(centroids: Float32Array, clusterCount: number, dim: number): Uint8Array {
  const out = new Uint8Array(8 + clusterCount * dim * 4);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(0, clusterCount, true);
  view.setUint32(4, dim, true);
  let off = 8;
  for (let i = 0; i < clusterCount * dim; i++) {
    view.setFloat32(off, centroids[i], true);
    off += 4;
  }
  return out;
}

export function unpackCentroidMatrixBlock(raw: Uint8Array, expectedClusters: number, expectedDim: number): Float32Array {
  if (raw.length < 8) {
    throw new SnapshotV2Error(':vector/corrupt-centroid-block', 'centroid block shorter than 8-byte header');
  }
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const k = view.getUint32(0, true);
  const dim = view.getUint32(4, true);
  if (dim !== expectedDim) {
    throw new SnapshotV2Error(':vector/dimension-mismatch', `centroid block dim ${dim} != ${expectedDim}`);
  }
  if (k !== expectedClusters || raw.length !== 8 + k * dim * 4) {
    throw new SnapshotV2Error(':vector/corrupt-centroid-block', `centroid block size mismatch: expected ${8 + expectedClusters * expectedDim * 4}, got ${raw.length}`);
  }
  const out = new Float32Array(k * dim);
  let off = 8;
  for (let i = 0; i < out.length; i++) {
    const val = view.getFloat32(off, true);
    if (!Number.isFinite(val)) {
      throw new SnapshotV2Error(':ipld/non-finite-f64', `non-finite float in centroid block at index ${i}`);
    }
    out[i] = val;
    off += 4;
  }
  return out;
}

/**
 * Pack one cluster page `raw` (0x55) binary block:
 *   `uint32 LE count || count * int64 LE eids || count * dim * float32 LE vectors`
 */
export function packVectorClusterPage(
  eids: readonly bigint[],
  vectors: readonly Float32Array[],
  dim: number,
): Uint8Array {
  const count = eids.length;
  const totalBytes = 4 + count * 8 + count * dim * 4;
  const out = new Uint8Array(totalBytes);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(0, count, true);
  let off = 4;
  for (let i = 0; i < count; i++) {
    view.setBigInt64(off, eids[i], true);
    off += 8;
  }
  for (let i = 0; i < count; i++) {
    const vec = vectors[i];
    for (let d = 0; d < dim; d++) {
      view.setFloat32(off, vec[d], true);
      off += 4;
    }
  }
  return out;
}

export function unpackVectorClusterPage(
  raw: Uint8Array,
  expectedDim: number,
): { count: number; eids: BigInt64Array; vectors: Float32Array } {
  if (raw.length < 4) {
    throw new SnapshotV2Error(':vector/corrupt-cluster-page', 'cluster page shorter than 4-byte count');
  }
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const count = view.getUint32(0, true);
  const expectedLen = 4 + count * 8 + count * expectedDim * 4;
  if (raw.length !== expectedLen) {
    throw new SnapshotV2Error(
      ':vector/corrupt-cluster-page',
      `cluster page length ${raw.length} != expected ${expectedLen} (count=${count}, dim=${expectedDim})`,
    );
  }
  const eids = new BigInt64Array(count);
  let off = 4;
  for (let i = 0; i < count; i++) {
    eids[i] = view.getBigInt64(off, true);
    off += 8;
  }
  const vectors = new Float32Array(count * expectedDim);
  for (let i = 0; i < vectors.length; i++) {
    const v = view.getFloat32(off, true);
    if (!Number.isFinite(v)) {
      throw new SnapshotV2Error(':ipld/non-finite-f64', `non-finite float in cluster page at offset ${i}`);
    }
    vectors[i] = v;
    off += 4;
  }
  return { count, eids, vectors };
}

// ── Deterministic Seeded k-means++ Builder ───────────────────────────────────

function normalizeForClustering(v: Float32Array, dim: number, metric: VectorDistanceMetric): Float32Array {
  if (metric !== 'cosine') return v;
  const n = l2Norm(v, 0, dim);
  if (n === 0) return new Float32Array(dim);
  const out = new Float32Array(dim);
  for (let i = 0; i < dim; i++) out[i] = v[i] / n;
  return out;
}

function assignVectorToCentroid(
  vec: Float32Array,
  centroids: Float32Array,
  k: number,
  dim: number,
  metric: VectorDistanceMetric,
): number {
  let bestIdx = 0;
  let bestScore = scoreVectors(metric, vec, centroids, 0, dim);
  for (let c = 1; c < k; c++) {
    const s = scoreVectors(metric, vec, centroids, c * dim, dim);
    const better = metric === 'l2' ? s < bestScore : s > bestScore;
    if (better) {
      bestScore = s;
      bestIdx = c;
    }
  }
  return bestIdx;
}

/**
 * Build a deterministic, content-addressed paged Vector ANN index packed in CARv2 `0x0401`.
 */
export function buildVectorAnnIndex(
  entries: readonly VectorEntityInput[],
  options: BuildVectorAnnOptions,
): BuiltVectorAnnIndex {
  assertValidMetric(options.metric);
  assertValidDimension(options.dimension);
  if (entries.length === 0) {
    throw new SnapshotV2Error(':vector/empty-index', 'cannot build vector ANN index with 0 vectors');
  }
  const dim = options.dimension;
  const metric = options.metric;
  const seed = assertExactI64(options.seed ?? DEFAULT_VECTOR_ANN_SEED, 'vectorAnn.seed');
  const maxIterations = Math.max(1, Math.min(64, Math.trunc(options.maxIterations ?? 12)));
  const mhCode = options.multihashCode ?? MH_SHA2_256;
  const allowBlake3 = options.multihash?.allowBlake3 ?? mhCode === MH_BLAKE3;

  // Validate and sort deterministically by ascending eid
  const normalized = entries
    .map((e, idx) => ({
      eid: assertExactI64(e.eid, `entries[${idx}].eid`),
      rawVec: toValidatedFloat32(e.vector, dim, `entries[${idx}].vector`),
    }))
    .sort((a, b) => (a.eid < b.eid ? -1 : a.eid > b.eid ? 1 : 0));

  for (let i = 1; i < normalized.length; i++) {
    if (normalized[i].eid === normalized[i - 1].eid) {
      throw new SnapshotV2Error(':vector/duplicate-eid', `duplicate eid ${normalized[i].eid.toString()}`);
    }
  }

  const n = normalized.length;
  const k = Math.max(1, Math.min(n, Math.trunc(options.clusterCount)));
  if (!Number.isInteger(options.clusterCount) || options.clusterCount <= 0) {
    throw new SnapshotV2Error(':vector/invalid-cluster-count', `clusterCount must be >= 1, got ${String(options.clusterCount)}`);
  }

  const clusterVecs = normalized.map((e) => normalizeForClustering(e.rawVec, dim, metric));
  const rng = createSeededRng(seed);

  // 1. Seeded k-means++ centroid initialization
  const centroids = new Float32Array(k * dim);
  const firstIdx = Math.floor(rng() * n);
  centroids.set(clusterVecs[firstIdx], 0);

  const minDistSq = new Float64Array(n).fill(Number.POSITIVE_INFINITY);
  for (let c = 1; c < k; c++) {
    const prevOff = (c - 1) * dim;
    let totalWeight = 0;
    for (let i = 0; i < n; i++) {
      const d2 = l2Sq(clusterVecs[i], 0, centroids, prevOff, dim);
      if (d2 < minDistSq[i]) minDistSq[i] = d2;
      totalWeight += minDistSq[i];
    }
    let chosenIdx = c % n;
    if (totalWeight > 0) {
      let target = rng() * totalWeight;
      chosenIdx = n - 1;
      for (let i = 0; i < n; i++) {
        target -= minDistSq[i];
        if (target <= 0) {
          chosenIdx = i;
          break;
        }
      }
    }
    centroids.set(clusterVecs[chosenIdx], c * dim);
  }

  // 2. Deterministic Lloyd refinement iterations
  const assignments = new Int32Array(n).fill(-1);
  for (let iter = 0; iter < maxIterations; iter++) {
    let changed = false;
    for (let i = 0; i < n; i++) {
      const nearest = assignVectorToCentroid(clusterVecs[i], centroids, k, dim, metric === 'dot' ? 'l2' : metric);
      if (assignments[i] !== nearest) {
        assignments[i] = nearest;
        changed = true;
      }
    }
    if (!changed && iter > 0) break;

    const sums = new Float64Array(k * dim);
    const counts = new Int32Array(k);
    for (let i = 0; i < n; i++) {
      const c = assignments[i];
      counts[c] += 1;
      const v = clusterVecs[i];
      const base = c * dim;
      for (let d = 0; d < dim; d++) sums[base + d] += v[d];
    }
    for (let c = 0; c < k; c++) {
      const cnt = counts[c];
      if (cnt === 0) continue;
      const base = c * dim;
      if (metric === 'cosine') {
        let normSq = 0;
        for (let d = 0; d < dim; d++) {
          const mean = sums[base + d] / cnt;
          normSq += mean * mean;
        }
        const norm = Math.sqrt(normSq);
        for (let d = 0; d < dim; d++) {
          const val = norm > 0 ? Math.fround((sums[base + d] / cnt) / norm) : 0;
          centroids[base + d] = Object.is(val, -0) ? 0 : val;
        }
      } else {
        for (let d = 0; d < dim; d++) {
          const val = Math.fround(sums[base + d] / cnt);
          centroids[base + d] = Object.is(val, -0) ? 0 : val;
        }
      }
    }
  }

  // 3. Final assignment using exact query metric so centroid probe matches cluster membership
  const buckets: Array<{ eids: bigint[]; vecs: Float32Array[] }> = Array.from({ length: k }, () => ({
    eids: [],
    vecs: [],
  }));
  for (let i = 0; i < n; i++) {
    const c = assignVectorToCentroid(normalized[i].rawVec, centroids, k, dim, metric);
    buckets[c].eids.push(normalized[i].eid);
    buckets[c].vecs.push(normalized[i].rawVec);
  }

  // Keep only non-empty clusters in canonical order, compacting centroid matrix accordingly
  const nonEmptyIds: number[] = [];
  for (let c = 0; c < k; c++) {
    if (buckets[c].eids.length > 0) nonEmptyIds.push(c);
  }
  const actualK = nonEmptyIds.length;
  const finalCentroids = new Float32Array(actualK * dim);
  for (let idx = 0; idx < actualK; idx++) {
    const srcC = nonEmptyIds[idx];
    finalCentroids.set(centroids.subarray(srcC * dim, (srcC + 1) * dim), idx * dim);
  }

  // 4. Encode blocks (write-locality order: cluster pages -> centroid block -> root directory)
  const blocks: CarV2BlockInput[] = [];
  const seenCids = new Set<string>();
  let compressedBlockCount = 0;

  const storeRawMaybeCompressed = (rawBytes: Uint8Array): string => {
    const plain = encodeRawBlock(rawBytes, mhCode);
    let finalCid = plain.cid;
    let finalBytes = plain.raw;
    if (options.compression?.compress) {
      const comp = maybeCompressPageBlock(plain.raw, plain.cid, {
        ...options.compression,
        mhCode,
      });
      if (comp.compressed) {
        compressedBlockCount += 1;
        finalCid = comp.cid;
        finalBytes = comp.bytes;
      }
    }
    if (!seenCids.has(finalCid)) {
      seenCids.add(finalCid);
      blocks.push({ cid: finalCid, bytes: finalBytes });
    }
    return finalCid;
  };

  const clusterPages: VectorClusterPageEntry[] = [];
  for (let cidIdx = 0; cidIdx < actualK; cidIdx++) {
    const b = buckets[nonEmptyIds[cidIdx]];
    const pageRaw = packVectorClusterPage(b.eids, b.vecs, dim);
    const pageCid = storeRawMaybeCompressed(pageRaw);
    clusterPages.push({
      clusterId: BigInt(cidIdx),
      count: BigInt(b.eids.length),
      blockCid: new CidLink(pageCid, ':cid/data-root'),
      minEid: b.eids[0],
      maxEid: b.eids[b.eids.length - 1],
    });
  }

  const centroidRaw = packCentroidMatrixBlock(finalCentroids, actualK, dim);
  const centroidCid = storeRawMaybeCompressed(centroidRaw);

  const directory: VectorAnnRootDirectory = {
    schema: VECTOR_ANN_INDEX_SCHEMA,
    dimension: BigInt(dim),
    metric,
    clusterCount: BigInt(actualK),
    vectorCount: BigInt(n),
    seed,
    centroidBlockCid: new CidLink(centroidCid, ':cid/data-root'),
    clusterPages,
    ...(options.compression?.compress
      ? {
          compression: {
            mode: 'per-page-zstd' as const,
            alg: 'zstd' as const,
            envelopeSchema: COMPRESSED_PAGE_ENVELOPE_SCHEMA,
          },
        }
      : {}),
  };

  const rootBlock = encodeDagCborBlock(directory, mhCode);
  blocks.push({ cid: rootBlock.cid, bytes: rootBlock.raw });

  const carv2 = packCarV2([rootBlock.cid], blocks, {
    includeIndex: true,
    allowBlake3,
    allowedMultihashes: options.multihash?.allowedMultihashes,
  });

  return {
    rootCid: rootBlock.cid,
    directory,
    carv2,
    blockCount: blocks.length,
    compressedBlockCount,
  };
}

// ── Root Validation & Cluster Ranking ────────────────────────────────────────

function validateVectorAnnDirectory(raw: unknown): VectorAnnRootDirectory {
  if (!raw || typeof raw !== 'object') {
    throw new SnapshotV2Error(':vector/invalid-directory', 'vector ANN root must be a DAG-CBOR map');
  }
  const d = raw as Record<string, unknown>;
  if (d.schema !== VECTOR_ANN_INDEX_SCHEMA) {
    throw new SnapshotV2Error(
      ':vector/invalid-directory',
      `expected schema ${VECTOR_ANN_INDEX_SCHEMA}, got ${String(d.schema)}`,
    );
  }
  assertValidMetric(String(d.metric));
  const dim = Number(d.dimension);
  assertValidDimension(dim);
  if (!(d.centroidBlockCid instanceof CidLink) || !Array.isArray(d.clusterPages)) {
    throw new SnapshotV2Error(':vector/invalid-directory', 'missing centroidBlockCid or clusterPages');
  }
  return raw as VectorAnnRootDirectory;
}

function rankNearestClusters(
  centroids: Float32Array,
  clusterCount: number,
  dim: number,
  metric: VectorDistanceMetric,
  queryVec: Float32Array,
  nprobe: number,
): number[] {
  const scored: Array<{ clusterId: number; score: number }> = [];
  for (let c = 0; c < clusterCount; c++) {
    scored.push({
      clusterId: c,
      score: scoreVectors(metric, queryVec, centroids, c * dim, dim),
    });
  }
  scored.sort((a, b) => {
    if (a.score !== b.score) {
      return metric === 'l2' ? (a.score < b.score ? -1 : 1) : a.score > b.score ? -1 : 1;
    }
    return a.clusterId - b.clusterId;
  });
  const kProbe = Math.max(1, Math.min(clusterCount, Math.trunc(nprobe)));
  return scored.slice(0, kProbe).map((x) => x.clusterId);
}

// ── Sync & Async Partial-Range Top-K Search ──────────────────────────────────

/**
 * Partial-range Top-K ANN search over CARv2 `0x0401` (synchronous `CarV2Reader` / `SyncRangeReader`).
 * Fetches ONLY root directory + centroid matrix + `nprobe` nearest cluster blocks, verifying CIDs.
 */
export function searchVectorAnn(
  source: CarV2Reader | Uint8Array | SyncRangeReader,
  rootCid: string,
  queryVec: Float32Vector | Float32Array | readonly number[],
  options: VectorAnnSearchOptions,
): VectorAnnSearchResult {
  const verify = options.verify ?? true;
  if (!Number.isInteger(options.topK) || options.topK <= 0) {
    throw new SnapshotV2Error(':vector/invalid-topk', `topK must be integer >= 1, got ${String(options.topK)}`);
  }
  if (!Number.isInteger(options.nprobe) || options.nprobe <= 0) {
    throw new SnapshotV2Error(':vector/invalid-nprobe', `nprobe must be integer >= 1, got ${String(options.nprobe)}`);
  }

  const carv2 =
    source instanceof CarV2Reader
      ? source
      : new CarV2Reader(source instanceof Uint8Array ? new MemoryRangeReader(source) : source, {
          allowBlake3: options.allowBlake3,
          allowedMultihashes: options.allowedMultihashes,
        });

  const startReadCalls = carv2.readCalls;
  const startCarBytes = carv2.bytesRead;
  let blocksRead = 0;
  let bytesRead = 0;
  let cidVerifications = 0;

  const getRawOrDecompressed = (cid: string): Uint8Array => {
    const raw = carv2.getBlock(cid, { verify });
    blocksRead += 1;
    bytesRead += raw.length;
    if (verify) cidVerifications += 1;
    return maybeDecompressPageBlock(cid, raw, {
      ...options.compression,
      multihash: {
        allowBlake3: options.allowBlake3,
        allowedMultihashes: options.allowedMultihashes,
      },
    }).bytes;
  };

  // 1. Read & verify root directory
  const rootBytes = carv2.getBlock(rootCid, { verify });
  blocksRead += 1;
  bytesRead += rootBytes.length;
  if (verify) cidVerifications += 1;
  const dir = validateVectorAnnDirectory(decodeCanonicalDagCbor(rootBytes));

  const dim = Number(dir.dimension);
  const clusterCount = Number(dir.clusterCount);
  const q = toValidatedFloat32(queryVec, dim, 'queryVec');

  // 2. Read & verify centroid matrix block
  const centroidBytes = getRawOrDecompressed(dir.centroidBlockCid.cid);
  const centroids = unpackCentroidMatrixBlock(centroidBytes, clusterCount, dim);

  // 3. Select `nprobe` nearest clusters and fetch ONLY those cluster page blocks
  const probedClusterIds = rankNearestClusters(centroids, clusterCount, dim, dir.metric, q, options.nprobe);
  const hits: VectorSearchHit[] = [];
  let candidatesEvaluated = 0;

  for (const cidIdx of probedClusterIds) {
    const pageMeta = dir.clusterPages[cidIdx];
    const pageBytes = getRawOrDecompressed(pageMeta.blockCid.cid);
    const page = unpackVectorClusterPage(pageBytes, dim);
    candidatesEvaluated += page.count;
    for (let i = 0; i < page.count; i++) {
      const score = scoreVectors(dir.metric, q, page.vectors, i * dim, dim);
      hits.push({ eid: page.eids[i], score, clusterId: cidIdx });
    }
  }

  hits.sort((a, b) => compareHitsByMetric(dir.metric, a, b));
  const topHits = hits.slice(0, options.topK);

  const archiveBytesTotal =
    source instanceof Uint8Array
      ? source.length
      : source instanceof CarV2Reader
        ? source.indexOffset > 0
          ? source.indexOffset + source.indexedBlockCount * 40
          : source.dataOffset + source.dataSize
        : source.size;

  return {
    rootCid,
    metric: dir.metric,
    dimension: dim,
    hits: topHits,
    stats: {
      blocksRead,
      bytesRead,
      rangeReadCalls: carv2.readCalls - startReadCalls,
      carBytesRead: carv2.bytesRead - startCarBytes,
      archiveBytesTotal,
      clustersProbed: probedClusterIds.length,
      clustersTotal: clusterCount,
      candidatesEvaluated,
      cidVerifications,
    },
  };
}

/**
 * Partial-range Top-K ANN search over async HTTP / Cloudflare R2 / Tiered `AsyncRangeReader`.
 */
export async function searchVectorAnnAsync(
  source: AsyncCarV2Reader | AsyncRangeReader | Uint8Array,
  rootCid: string,
  queryVec: Float32Vector | Float32Array | readonly number[],
  options: VectorAnnSearchOptions,
): Promise<VectorAnnSearchResult> {
  const verify = options.verify ?? true;
  if (!Number.isInteger(options.topK) || options.topK <= 0) {
    throw new SnapshotV2Error(':vector/invalid-topk', `topK must be integer >= 1, got ${String(options.topK)}`);
  }
  if (!Number.isInteger(options.nprobe) || options.nprobe <= 0) {
    throw new SnapshotV2Error(':vector/invalid-nprobe', `nprobe must be integer >= 1, got ${String(options.nprobe)}`);
  }

  const carv2 =
    source instanceof AsyncCarV2Reader
      ? source
      : await AsyncCarV2Reader.open(
          source instanceof Uint8Array ? new MemoryRangeReader(source) : source,
          {
            allowBlake3: options.allowBlake3,
            allowedMultihashes: options.allowedMultihashes,
          },
        );

  const startReadCalls = carv2.readCalls;
  const startCarBytes = carv2.bytesRead;
  let blocksRead = 0;
  let bytesRead = 0;
  let cidVerifications = 0;

  const getRawOrDecompressed = async (cid: string): Promise<Uint8Array> => {
    const raw = await carv2.getBlock(cid, { verify });
    blocksRead += 1;
    bytesRead += raw.length;
    if (verify) cidVerifications += 1;
    return maybeDecompressPageBlock(cid, raw, {
      ...options.compression,
      multihash: {
        allowBlake3: options.allowBlake3,
        allowedMultihashes: options.allowedMultihashes,
      },
    }).bytes;
  };

  const rootBytes = await carv2.getBlock(rootCid, { verify });
  blocksRead += 1;
  bytesRead += rootBytes.length;
  if (verify) cidVerifications += 1;
  const dir = validateVectorAnnDirectory(decodeCanonicalDagCbor(rootBytes));

  const dim = Number(dir.dimension);
  const clusterCount = Number(dir.clusterCount);
  const q = toValidatedFloat32(queryVec, dim, 'queryVec');

  const centroidBytes = await getRawOrDecompressed(dir.centroidBlockCid.cid);
  const centroids = unpackCentroidMatrixBlock(centroidBytes, clusterCount, dim);

  const probedClusterIds = rankNearestClusters(centroids, clusterCount, dim, dir.metric, q, options.nprobe);
  const hits: VectorSearchHit[] = [];
  let candidatesEvaluated = 0;

  for (const cidIdx of probedClusterIds) {
    const pageMeta = dir.clusterPages[cidIdx];
    const pageBytes = await getRawOrDecompressed(pageMeta.blockCid.cid);
    const page = unpackVectorClusterPage(pageBytes, dim);
    candidatesEvaluated += page.count;
    for (let i = 0; i < page.count; i++) {
      const score = scoreVectors(dir.metric, q, page.vectors, i * dim, dim);
      hits.push({ eid: page.eids[i], score, clusterId: cidIdx });
    }
  }

  hits.sort((a, b) => compareHitsByMetric(dir.metric, a, b));
  const topHits = hits.slice(0, options.topK);

  const archiveBytesTotal =
    source instanceof Uint8Array
      ? source.length
      : source instanceof AsyncCarV2Reader
        ? source.indexOffset > 0
          ? source.indexOffset + source.indexedBlockCount * 40
          : source.dataOffset + source.dataSize
        : source.size;

  return {
    rootCid,
    metric: dir.metric,
    dimension: dim,
    hits: topHits,
    stats: {
      blocksRead,
      bytesRead,
      rangeReadCalls: carv2.readCalls - startReadCalls,
      carBytesRead: carv2.bytesRead - startCarBytes,
      archiveBytesTotal,
      clustersProbed: probedClusterIds.length,
      clustersTotal: clusterCount,
      candidatesEvaluated,
      cidVerifications,
    },
  };
}

// ── Exact Brute-Force Reference & Recall@K Measurement ───────────────────────

/** Exact brute-force Top-K search over all vectors for recall@K verification. */
export function exactBruteForceVectorSearch(
  entries: readonly VectorEntityInput[],
  queryVec: Float32Vector | Float32Array | readonly number[],
  metric: VectorDistanceMetric,
  dimension: number,
  topK: number,
): VectorSearchHit[] {
  assertValidMetric(metric);
  assertValidDimension(dimension);
  const q = toValidatedFloat32(queryVec, dimension, 'queryVec');
  const hits: VectorSearchHit[] = entries.map((e, idx) => {
    const v = toValidatedFloat32(e.vector, dimension, `entries[${idx}].vector`);
    return {
      eid: assertExactI64(e.eid, `entries[${idx}].eid`),
      score: scoreVectors(metric, q, v, 0, dimension),
    };
  });
  hits.sort((a, b) => compareHitsByMetric(metric, a, b));
  return hits.slice(0, topK);
}

/** Measure Recall@K: fraction of exact Top-K EIDs recovered by ANN Top-K search. */
export function computeRecallAtK(
  approxHits: readonly VectorSearchHit[],
  exactHits: readonly VectorSearchHit[],
): number {
  if (exactHits.length === 0) return 1;
  const exactSet = new Set(exactHits.map((h) => h.eid));
  let matched = 0;
  for (const h of approxHits) {
    if (exactSet.has(h.eid)) matched += 1;
  }
  return matched / exactHits.length;
}
