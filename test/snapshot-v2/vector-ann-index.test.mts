import assert from 'node:assert/strict';
import test from 'node:test';
import {
  Float32Vector,
  MH_BLAKE3,
  MemoryRangeReader,
  SnapshotV2Error,
  VECTOR_ANN_INDEX_SCHEMA,
  buildVectorAnnIndex,
  computeRecallAtK,
  createHttpRangeReader,
  exactBruteForceVectorSearch,
  searchVectorAnn,
  searchVectorAnnAsync,
  type VectorDistanceMetric,
  type VectorEntityInput,
} from '../../src/snapshot-v2/index.mts';
import { createNodeZstdCodec } from '../../src/snapshot-v2/zstd-node-codec.mts';

/** Generate deterministic well-separated Gaussian-like clustered embeddings. */
function makeClusteredEmbeddings(
  clusterCentersCount: number,
  perCluster: number,
  dim: number,
): { entries: VectorEntityInput[]; queries: Float32Array[] } {
  let s = 0x13579bdf;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
  const randSigned = () => rand() * 2 - 1;

  const centers: Float32Array[] = [];
  for (let c = 0; c < clusterCentersCount; c++) {
    const v = new Float32Array(dim);
    // Give each cluster a strong distinct directional anchor + random components
    v[c % dim] += 4.5;
    v[(c * 3 + 1) % dim] += 3.0;
    for (let d = 0; d < dim; d++) v[d] += randSigned() * 0.6;
    centers.push(v);
  }

  const entries: VectorEntityInput[] = [];
  let eid = 1n;
  for (let c = 0; c < clusterCentersCount; c++) {
    for (let j = 0; j < perCluster; j++) {
      const vec = new Float32Array(dim);
      for (let d = 0; d < dim; d++) {
        vec[d] = Math.fround(centers[c][d] + randSigned() * 0.25);
      }
      entries.push({ eid: eid++, vector: new Float32Vector(vec) });
    }
  }

  // Create query vectors near distinct cluster centers
  const queries: Float32Array[] = [];
  for (let q = 0; q < 8; q++) {
    const base = centers[(q * 2) % clusterCentersCount];
    const qv = new Float32Array(dim);
    for (let d = 0; d < dim; d++) qv[d] = Math.fround(base[d] + randSigned() * 0.15);
    queries.push(qv);
  }
  return { entries, queries };
}

test('Paged Vector ANN Index: deterministic build across shuffled input order & cosine/l2/dot recall@K with partial-range savings', () => {
  const dim = 128;
  const { entries, queries } = makeClusteredEmbeddings(16, 80, dim); // 1,280 x 128-dim (~670 KiB archive)

  // 1. Determinism across shuffled input order
  const reversed = [...entries].reverse();
  const builtA = buildVectorAnnIndex(entries, {
    dimension: dim,
    metric: 'cosine',
    clusterCount: 16,
    seed: 42n,
  });
  const builtB = buildVectorAnnIndex(reversed, {
    dimension: dim,
    metric: 'cosine',
    clusterCount: 16,
    seed: 42n,
  });
  assert.equal(builtA.directory.schema, VECTOR_ANN_INDEX_SCHEMA);
  assert.equal(builtA.rootCid, builtB.rootCid, 'identical inputs + seed must produce identical rootCid');
  assert.deepEqual(builtA.carv2.archiveBytes, builtB.carv2.archiveBytes, 'CARv2 bytes must be byte-identical');
  assert.equal(Number(builtA.directory.vectorCount), 1280);
  assert.equal(Number(builtA.directory.dimension), dim);

  // 2. Verify cosine, l2, and dot metrics with recall@K and partial-range byte transfer savings
  for (const metric of ['cosine', 'l2', 'dot'] as const satisfies readonly VectorDistanceMetric[]) {
    const built = buildVectorAnnIndex(entries, {
      dimension: dim,
      metric,
      clusterCount: 16,
      seed: 99n,
    });
    const archive = built.carv2.archiveBytes;
    const kClusters = Number(built.directory.clusterCount);

    let recallSum = 0;
    for (const qv of queries) {
      const rangeReader = new MemoryRangeReader(archive);
      const ann = searchVectorAnn(rangeReader, built.rootCid, qv, { topK: 10, nprobe: 3 });
      const exact = exactBruteForceVectorSearch(entries, qv, metric, dim, 10);
      const recall = computeRecallAtK(ann.hits, exact);
      recallSum += recall;

      assert.equal(ann.hits.length, 10);
      assert.equal(ann.stats.clustersProbed, Math.min(3, kClusters));
      assert.equal(ann.stats.blocksRead, 2 + ann.stats.clustersProbed); // root + centroid + nprobe cluster pages
      assert.equal(ann.stats.cidVerifications, ann.stats.blocksRead);
      assert.ok(
        ann.stats.bytesRead < ann.stats.archiveBytesTotal * 0.40,
        `metric=${metric}: decoded block bytes must be < 40% of archive, got ${ann.stats.bytesRead}/${ann.stats.archiveBytesTotal}`,
      );
      assert.ok(
        ann.stats.carBytesRead < ann.stats.archiveBytesTotal * 0.55,
        `metric=${metric}: partial CARv2 ANN range transfer must fetch < 55% of archive bytes, got ${ann.stats.carBytesRead}/${ann.stats.archiveBytesTotal}`,
      );
    }
    const meanRecall = recallSum / queries.length;
    assert.ok(meanRecall >= 0.85, `metric=${metric}: expected mean recall@10 >= 0.85 at nprobe=3, got ${meanRecall.toFixed(3)}`);

    // Full probe (nprobe = K) MUST recover 100% exact brute-force recall@10!
    const fullProbe = searchVectorAnn(archive, built.rootCid, queries[0], {
      topK: 10,
      nprobe: kClusters,
    });
    const exact0 = exactBruteForceVectorSearch(entries, queries[0], metric, dim, 10);
    assert.equal(computeRecallAtK(fullProbe.hits, exact0), 1.0, `metric=${metric}: full nprobe must yield recall 1.0`);
    assert.deepEqual(
      fullProbe.hits.map((h) => h.eid),
      exact0.map((h) => h.eid),
    );
  }
});

test('Paged Vector ANN Index: Per-Page Zstd compression, BLAKE3 (0x1e) CARv2, and async HTTP Range search', async () => {
  const dim = 64;
  const { entries, queries } = makeClusteredEmbeddings(12, 60, dim);
  const zstd = createNodeZstdCodec({ level: 3, checksum: true });

  const built = buildVectorAnnIndex(entries, {
    dimension: dim,
    metric: 'cosine',
    clusterCount: 12,
    seed: 7n,
    compression: { compress: zstd.compress },
    multihashCode: MH_BLAKE3,
    multihash: { allowBlake3: true },
  });
  const archive = built.carv2.archiveBytes;

  // Async HTTP Range reader verifying partial bytes fetched & BLAKE3 CID verification + pure-TS Zstd decompression
  const rangesRequested: string[] = [];
  const httpReader = createHttpRangeReader({
    url: 'https://yataverse.example/ann/index.car',
    size: archive.length,
    fetchFn: async (_url, init) => {
      const hdr = init?.headers?.Range ?? '';
      rangesRequested.push(hdr);
      const m = /^bytes=(\d+)-(\d+)$/.exec(hdr);
      assert.ok(m);
      const slice = archive.slice(Number(m[1]), Number(m[2]) + 1);
      return {
        ok: true,
        status: 206,
        async arrayBuffer() {
          return slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength);
        },
      };
    },
  });

  const res = await searchVectorAnnAsync(httpReader, built.rootCid, queries[0], {
    topK: 5,
    nprobe: 2,
    allowBlake3: true,
  });
  const exact = exactBruteForceVectorSearch(entries, queries[0], 'cosine', dim, 5);
  assert.equal(res.hits.length, 5);
  assert.ok(rangesRequested.length > 0);
  assert.ok(computeRecallAtK(res.hits, exact) >= 0.8);
  assert.ok(res.stats.carBytesRead < archive.length * 0.5);
});

test('Paged Vector ANN Index fail-closed controls: dimension mismatch, NaN/Inf, unknown metric, & 1-bit CID tamper', () => {
  const dim = 8;
  const { entries, queries } = makeClusteredEmbeddings(4, 10, dim);

  // 1. Unknown metric fails closed
  assert.throws(
    () =>
      buildVectorAnnIndex(entries, {
        dimension: dim,
        metric: 'manhattan' as VectorDistanceMetric,
        clusterCount: 4,
      }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':vector/unsupported-metric',
  );

  // 2. Build-time dimension mismatch fails closed
  assert.throws(
    () =>
      buildVectorAnnIndex([{ eid: 1n, vector: [1, 2, 3] }], {
        dimension: dim,
        metric: 'l2',
        clusterCount: 1,
      }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':vector/dimension-mismatch',
  );

  // 3. Build-time NaN / Infinity fails closed
  assert.throws(
    () =>
      buildVectorAnnIndex([{ eid: 1n, vector: [1, Number.NaN, 0, 0, 0, 0, 0, 0] }], {
        dimension: dim,
        metric: 'cosine',
        clusterCount: 1,
      }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':ipld/non-finite-f64',
  );

  const built = buildVectorAnnIndex(entries, {
    dimension: dim,
    metric: 'cosine',
    clusterCount: 4,
    seed: 123n,
  });

  // 4. Query-time dimension mismatch fails closed
  assert.throws(
    () => searchVectorAnn(built.carv2.archiveBytes, built.rootCid, [1, 2, 3], { topK: 3, nprobe: 2 }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':vector/dimension-mismatch',
  );

  // 5. Query-time NaN / Infinity fails closed
  assert.throws(
    () =>
      searchVectorAnn(
        built.carv2.archiveBytes,
        built.rootCid,
        [1, Number.POSITIVE_INFINITY, 0, 0, 0, 0, 0, 0],
        { topK: 3, nprobe: 2 },
      ),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':ipld/non-finite-f64',
  );

  // 6. 1-bit tamper in cluster page payload inside CARv2 MUST fail closed with :block/cid-mismatch!
  const tampered = built.carv2.archiveBytes.slice();
  const targetPageCid = built.directory.clusterPages[0].blockCid.cid;
  const entry = built.carv2.entries.find((e) => e.cid === targetPageCid);
  assert.ok(entry);
  tampered[entry.blockOffset + entry.blockLength - 1] ^= 0x01;
  assert.throws(
    () =>
      searchVectorAnn(tampered, built.rootCid, queries[0], {
        topK: 5,
        nprobe: Number(built.directory.clusterCount), // ensure cluster 0 is probed
      }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':block/cid-mismatch',
  );
});
