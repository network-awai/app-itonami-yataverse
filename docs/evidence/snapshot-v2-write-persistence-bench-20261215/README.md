# Yataverse Write Persistence Maturity & Empirical Benchmark Evidence (`AWAI-4441` / `item:1099`)

- **Date**: 2026-12-15
- **Repository**: `network-awai/app-itonami-yataverse`
- **Issue / Item**: Linear `AWAI-4441` / Orca `item:1099`
- **Raw Machine-Readable Data**: [`results.json`](./results.json)
- **Reproducible Harness**: [`scripts/bench-write-persistence.mts`](../../../scripts/bench-write-persistence.mts)
- **Crash-Fault & Unit Test Suite**: [`test/snapshot-v2/write-persistence.test.mts`](../../../test/snapshot-v2/write-persistence.test.mts)

## 1. Test Environment & Workload Specification

| Parameter | Observed Value |
| --- | --- |
| Runtime | Node.js `v26.0.0` (`darwin/arm64`) |
| Host Hardware | Apple M1 Max (10 CPUs, 32 GiB RAM) |
| Storage Volume | Extreme SSD (APFS) — zero internal `/` bloat |
| Corpora | `1,000`, `10,000`, and `50,000` entities (`Service` + `calls` links) |
| Mutation Workload | `1,000` sustained mixed mutations: **60% insert (600) / 30% modify (300) / 5% delete (50) / 5% link (50)** |
| Group-Commit Batch Sizes | `1`, `16`, `64`, `256` |
| Compression Codec | Per-Page Zstd (`node:zlib` level 3, `1/16` savings threshold via `pack-compactor.mts`) |
| Live Object Store | Backblaze B2 (`ipld/bench-write-persistence-20261215/`, **262/262 temporary objects deleted & verified `HTTP 404`**, zero secrets logged) |

## 2. Executive Summary (Headline Empirical Results)

Comparing Phase 4 (`Arm B`: full CARv2 per commit) against the new `SnapshotV2WriteEngine + fs-durable-wal` (`Arm C`, `strict-fsync` + Per-Page Zstd tiered compaction) on the **50,000-entity corpus**:

| Metric (`50k` corpus) | Arm A (Legacy `OntologyStore`) | Arm B (Phase 4 `SnapshotV2OntologyStore`) | Arm C (`SnapshotV2WriteEngine + WAL`, `strict-fsync`) | Arm D (`node:sqlite` WAL `FULL`) | Improvement (Arm C vs Arm B) |
| --- | --- | --- | --- | --- | --- |
| `batchSize=1` p50 latency | `0.088 ms` (no fsync) | `4,736.35 ms` | **`2.707 ms`** | `0.163 ms` | **1,750× faster** |
| `batchSize=1` p95 latency | `0.340 ms` | `4,810.68 ms` | **`4.969 ms`** | `0.326 ms` | **968× faster** |
| `batchSize=1` p99 latency | `0.633 ms` | `4,810.68 ms` | **`11.442 ms`** | `2.934 ms` | **420× faster** |
| `batchSize=1` throughput | `6,019.5 commits/s` | `0.21 commits/s` | **`34.3 commits/s`** (w/ 3 sync 50k compactions) | `3,755.9 commits/s` | **163× higher** |
| `batchSize=1` Write Amp | `124.55×` | `1,065,395.69×` | **`1,244.32×`** (`K=256`) | `46.26×` | **856× lower** |
| `batchSize=64` rows/s | `65,613.2 rows/s` | `12.2 rows/s` | **`9,832.6 rows/s`** (`group-fsync`: `11,689.5`, `buffered`: `34,223.8`) | `127,663.0 rows/s` | **806× higher** |
| `batchSize=64` Write Amp | `1.62×` | `17,488.56×` | **`3.51×`** (lower than SQLite `5.46×`!) | `5.46×` | **4,982× lower** |
| `batchSize=256` rows/s | `264,317.2 rows/s` | `41.3 rows/s` | **`17,686.6 rows/s`** (`group-fsync`: `25,729.6`, `buffered`: `43,504.7`) | `348,234.9 rows/s` | **428× higher** |
| `batchSize=256` Write Amp | `1.61×` | `4,372.26×` | **`3.33×`** | `2.08×` | **1,313× lower** |
| Cold Recovery (`batchSize=1`) | `25.52 ms` (unverified) | `4,643.41 ms` (+ `:many` BigInt link bug) | **`1,156.20 ms`** (100% SHA-256 + CRC-32C verified) | `0.98 ms` (no CID) | **4.0× faster** |
| Crash-Fault Score | `2/10` | `4/10` | **`10/10`** | `6/10` | **+6 / +8 gates** |
| `workerd` Zero-`node:*` Core | No | Yes | **Yes** (esbuild verified) | No | Parity preserved |

> **Real Bug Uncovered in Phase 4 (`Arm B`)**: During empirical cold-recovery testing with `addLink` mutations on `I64` primary keys, existing `src/snapshot-v2/store-persistence.mts:754` threw `TypeError: Do not know how to serialize a BigInt` inside `reconstructStateAtCommit` (`JSON.stringify(d.v)` on decoded DAG-CBOR `:many` link datoms). `SnapshotV2WriteEngine` eliminates this failure mode completely via `dagCborValueToJs` and verified `DeltaPackManifest` replay.

## 3. Full 4-Arm Benchmark Matrix (`1k / 10k / 50k` × `batchSize 1 / 16 / 64 / 256`)

> Note: Arm B (`Phase 4 SnapshotV2OntologyStore`) performs `O(N)` full-corpus CARv2 re-sealing on every commit. Where `sampled` is indicated (`15` commits at `1k` `b=1/16`, `5` commits at `10k` `b=1/16/64`, `3` commits at `50k`), exact observed measurements over that sample are reported without fabrication. All Arm A, Arm C, and Arm D runs executed the full `1,000` mixed mutations.

### 3.1 Corpus = `1,000` Entities

| Batch | Arm & Mode | Commits/s | Rows/s | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) | Write Amp | Space Amp | Cold Rec (ms) | Fsyncs | Compactions |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | Arm A: Legacy `OntologyStore` | 3,327.7 | 3,327.7 | 0.127 | 0.518 | 2.797 | 16.063 | 5.67× | 0.87× | 1.02 | 0 | 2 |
| 1 | Arm B: Phase 4 CARv2/commit *(15 sampled)* | 10.62 | 10.6 | 88.258 | 121.692 | 121.692 | 121.692 | 23,659.11× | 305.02× | 456.10 | 0 | 0 |
| 1 | Arm C: WriteEngine `strict-fsync` (`K=64`) | 107.9 | 107.9 | 2.914 | 6.763 | 395.389 | 498.877 | 247.56× | 93.84× | 236.99 | 1,105 | 15 |
| 1 | Arm C: WriteEngine `group-fsync` (`K=64`) | 117.0 | 117.0 | 2.999 | 6.184 | 305.369 | 490.460 | 247.56× | 93.84× | 165.01 | 1,060 | 15 |
| 1 | Arm C: WriteEngine `buffered` (`K=64`) | 216.5 | 216.5 | 0.138 | 0.230 | 268.835 | 371.243 | 247.56× | 93.84× | 130.17 | 0 | 15 |
| 1 | Arm D: `node:sqlite` WAL `FULL` | 4,220.3 | 4,220.3 | 0.162 | 0.299 | 1.943 | 7.191 | 46.58× | 0.47× | 0.50 | 1,000 | 0 |
| 1 | Arm D: `node:sqlite` WAL `NORMAL` | 25,211.7 | 25,211.7 | 0.015 | 0.024 | 0.113 | 8.640 | 46.58× | 0.47× | 0.76 | 0 | 0 |
| 16 | Arm A: Legacy `OntologyStore` | 3,339.1 | 53,001.1 | 0.144 | 0.581 | 2.017 | 2.017 | 1.65× | 1.30× | 4.43 | 0 | 0 |
| 16 | Arm B: Phase 4 CARv2/commit *(15 sampled)* | 7.72 | 123.5 | 114.335 | 197.139 | 197.139 | 197.139 | 1,555.28× | 273.79× | 32.71 | 0 | 0 |
| 16 | Arm C: WriteEngine `strict-fsync` (`K=64`) | 186.1 | 2,954.7 | 4.544 | 6.189 | 51.540 | 51.540 | 4.23× | 5.85× | 62.36 | 63 | 0 |
| 16 | Arm C: WriteEngine `group-fsync` (`K=64`) | 185.1 | 2,937.7 | 4.776 | 9.265 | 12.653 | 12.653 | 4.23× | 5.85× | 52.54 | 63 | 0 |
| 16 | Arm C: WriteEngine `buffered` (`K=64`) | 1,613.7 | 25,614.5 | 0.459 | 0.672 | 5.071 | 5.071 | 4.23× | 5.85× | 58.52 | 0 | 0 |
| 16 | Arm D: `node:sqlite` WAL `FULL` | 2,656.2 | 42,161.8 | 0.306 | 0.658 | 2.148 | 2.148 | 14.63× | 0.47× | 0.45 | 63 | 0 |
| 16 | Arm D: `node:sqlite` WAL `NORMAL` | 14,684.5 | 233,086.6 | 0.055 | 0.089 | 0.251 | 0.251 | 14.63× | 0.47× | 0.43 | 0 | 0 |
| 64 | Arm A: Legacy `OntologyStore` | 2,088.4 | 130,524.9 | 0.263 | 2.884 | 2.884 | 2.884 | 1.62× | 1.29× | 2.46 | 0 | 0 |
| 64 | Arm B: Phase 4 CARv2/commit *(full 16)* | 6.20 | 387.7 | 168.934 | 221.769 | 221.769 | 221.769 | 482.13× | 228.34× | 58.15 | 0 | 0 |
| 64 | Arm C: WriteEngine `strict-fsync` (`K=64`) | 162.0 | 10,127.7 | 6.141 | 7.535 | 7.535 | 7.535 | 3.49× | 5.48× | 52.75 | 16 | 0 |
| 64 | Arm C: WriteEngine `group-fsync` (`K=64`) | 222.5 | 13,904.4 | 4.275 | 5.882 | 5.882 | 5.882 | 3.49× | 5.48× | 42.26 | 16 | 0 |
| 64 | Arm C: WriteEngine `buffered` (`K=64`) | 302.2 | 18,886.9 | 1.609 | 27.089 | 27.089 | 27.089 | 3.49× | 5.48× | 43.39 | 0 | 0 |
| 64 | Arm D: `node:sqlite` WAL `FULL` | 2,454.3 | 153,395.8 | 0.368 | 0.586 | 0.586 | 0.586 | 5.50× | 0.47× | 0.44 | 16 | 0 |
| 64 | Arm D: `node:sqlite` WAL `NORMAL` | 4,096.0 | 256,002.8 | 0.111 | 1.880 | 1.880 | 1.880 | 5.50× | 0.47× | 0.42 | 0 | 0 |
| 256 | Arm A: Legacy `OntologyStore` | 1,854.5 | 463,624.7 | 0.501 | 0.628 | 0.628 | 0.628 | 1.61× | 1.29× | 2.32 | 0 | 0 |
| 256 | Arm B: Phase 4 CARv2/commit *(full 4)* | 6.31 | 1,577.7 | 143.043 | 189.600 | 189.600 | 189.600 | 125.50× | 68.59× | 29.49 | 0 | 0 |
| 256 | Arm C: WriteEngine `strict-fsync` (`K=64`) | 107.2 | 26,800.1 | 9.053 | 9.900 | 9.900 | 9.900 | 3.30× | 5.39× | 44.00 | 4 | 0 |
| 256 | Arm C: WriteEngine `group-fsync` (`K=64`) | 85.9 | 21,475.8 | 9.436 | 14.555 | 14.555 | 14.555 | 3.30× | 5.39× | 53.16 | 4 | 0 |
| 256 | Arm C: WriteEngine `buffered` (`K=64`) | 136.0 | 34,000.0 | 5.529 | 12.853 | 12.853 | 12.853 | 3.30× | 5.39× | 54.66 | 0 | 0 |
| 256 | Arm D: `node:sqlite` WAL `FULL` | 1,636.6 | 409,158.3 | 0.565 | 0.719 | 0.719 | 0.719 | 2.00× | 0.47× | 0.43 | 4 | 0 |
| 256 | Arm D: `node:sqlite` WAL `NORMAL` | 3,061.4 | 765,355.1 | 0.278 | 0.442 | 0.442 | 0.442 | 2.00× | 0.47× | 0.41 | 0 | 0 |

### 3.2 Corpus = `10,000` Entities

| Batch | Arm & Mode | Commits/s | Rows/s | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) | Write Amp | Space Amp | Cold Rec (ms) | Fsyncs | Compactions |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | Arm A: Legacy `OntologyStore` | 4,612.9 | 4,612.9 | 0.105 | 0.456 | 1.924 | 8.424 | 27.32× | 0.99× | 7.25 | 0 | 2 |
| 1 | Arm B: Phase 4 CARv2/commit *(5 sampled)* | 0.72 | 0.7 | 1,346.407 | 1,536.509 | 1,536.509 | 1,536.509 | 219,017.86× | 114.30× | 1,872.20 | 0 | 0 |
| 1 | Arm C: WriteEngine `strict-fsync` (`K=64`) | 35.1 | 35.1 | 2.403 | 4.758 | 1,676.148 | 1,760.011 | 1,316.99× | 104.25× | 302.19 | 1,105 | 15 |
| 1 | Arm C: WriteEngine `group-fsync` (`K=64`) | 35.0 | 35.0 | 2.549 | 4.666 | 1,673.207 | 1,801.949 | 1,316.99× | 104.25× | 299.29 | 1,060 | 15 |
| 1 | Arm C: WriteEngine `buffered` (`K=64`) | 40.4 | 40.4 | 0.128 | 0.168 | 1,590.759 | 1,770.732 | 1,316.99× | 104.25× | 297.13 | 0 | 15 |
| 1 | Arm D: `node:sqlite` WAL `FULL` | 6,160.0 | 6,160.0 | 0.137 | 0.221 | 0.682 | 0.851 | 46.26× | 0.41× | 0.46 | 1,000 | 0 |
| 1 | Arm D: `node:sqlite` WAL `NORMAL` | 42,832.5 | 42,832.5 | 0.013 | 0.019 | 0.034 | 5.448 | 46.26× | 0.41× | 0.45 | 0 | 0 |
| 16 | Arm A: Legacy `OntologyStore` | 4,920.8 | 78,108.7 | 0.102 | 0.808 | 1.134 | 1.134 | 1.64× | 1.06× | 6.78 | 0 | 0 |
| 16 | Arm B: Phase 4 CARv2/commit *(5 sampled)* | 1.03 | 16.6 | 909.582 | 1,215.032 | 1,215.032 | 1,215.032 | 14,019.52× | 113.88× | 349.98 | 0 | 0 |
| 16 | Arm C: WriteEngine `strict-fsync` (`K=64`) | 92.5 | 1,467.9 | 2.733 | 3.661 | 365.498 | 365.498 | 4.25× | 6.52× | 593.67 | 63 | 0 |
| 16 | Arm C: WriteEngine `group-fsync` (`K=64`) | 209.8 | 3,329.6 | 4.486 | 8.080 | 9.931 | 9.931 | 4.25× | 6.52× | 263.17 | 63 | 0 |
| 16 | Arm C: WriteEngine `buffered` (`K=64`) | 2,023.6 | 32,121.2 | 0.435 | 0.516 | 2.372 | 2.372 | 4.25× | 6.52× | 296.03 | 0 | 0 |
| 16 | Arm D: `node:sqlite` WAL `FULL` | 2,890.0 | 45,873.2 | 0.303 | 0.617 | 0.999 | 0.999 | 14.62× | 0.41× | 0.61 | 63 | 0 |
| 16 | Arm D: `node:sqlite` WAL `NORMAL` | 15,370.5 | 243,976.8 | 0.054 | 0.079 | 0.274 | 0.274 | 14.62× | 0.41× | 0.48 | 0 | 0 |
| 64 | Arm A: Legacy `OntologyStore` | 2,384.9 | 149,055.4 | 0.265 | 1.217 | 1.217 | 1.217 | 1.62× | 1.06× | 6.96 | 0 | 0 |
| 64 | Arm B: Phase 4 CARv2/commit *(5 sampled)* | 0.80 | 51.0 | 1,278.040 | 1,368.091 | 1,368.091 | 1,368.091 | 3,527.58× | 112.45× | 319.57 | 0 | 0 |
| 64 | Arm C: WriteEngine `strict-fsync` (`K=64`) | 135.9 | 8,491.8 | 6.747 | 12.123 | 12.123 | 12.123 | 3.51× | 6.45× | 288.23 | 16 | 0 |
| 64 | Arm C: WriteEngine `group-fsync` (`K=64`) | 144.4 | 9,024.5 | 5.373 | 13.529 | 13.529 | 13.529 | 3.51× | 6.45× | 286.86 | 16 | 0 |
| 64 | Arm C: WriteEngine `buffered` (`K=64`) | 441.3 | 27,583.2 | 1.462 | 8.756 | 8.756 | 8.756 | 3.51× | 6.45× | 268.90 | 0 | 0 |
| 64 | Arm D: `node:sqlite` WAL `FULL` | 1,684.8 | 105,298.7 | 0.446 | 1.194 | 1.194 | 1.194 | 5.41× | 0.41× | 0.54 | 16 | 0 |
| 64 | Arm D: `node:sqlite` WAL `NORMAL` | 7,499.3 | 468,704.2 | 0.115 | 0.302 | 0.302 | 0.302 | 5.41× | 0.41× | 0.54 | 0 | 0 |
| 256 | Arm A: Legacy `OntologyStore` | 1,473.9 | 368,476.8 | 0.585 | 0.766 | 0.766 | 0.766 | 1.61× | 1.06× | 7.49 | 0 | 0 |
| 256 | Arm B: Phase 4 CARv2/commit *(full 4)* | 0.72 | 180.2 | 1,328.039 | 1,551.486 | 1,551.486 | 1,551.486 | 924.99× | 90.89× | 382.91 | 0 | 0 |
| 256 | Arm C: WriteEngine `strict-fsync` (`K=64`) | 97.3 | 24,325.3 | 10.480 | 11.545 | 11.545 | 11.545 | 3.33× | 6.44× | 343.07 | 4 | 0 |
| 256 | Arm C: WriteEngine `group-fsync` (`K=64`) | 101.9 | 25,470.4 | 9.705 | 10.703 | 10.703 | 10.703 | 3.33× | 6.44× | 270.47 | 4 | 0 |
| 256 | Arm C: WriteEngine `buffered` (`K=64`) | 189.4 | 47,356.7 | 5.201 | 5.371 | 5.371 | 5.371 | 3.33× | 6.44× | 213.10 | 0 | 0 |
| 256 | Arm D: `node:sqlite` WAL `FULL` | 1,604.1 | 401,022.6 | 0.572 | 0.756 | 0.756 | 0.756 | 1.99× | 0.41× | 0.49 | 4 | 0 |
| 256 | Arm D: `node:sqlite` WAL `NORMAL` | 2,399.5 | 599,865.3 | 0.274 | 0.812 | 0.812 | 0.812 | 1.99× | 0.41× | 0.43 | 0 | 0 |

### 3.3 Corpus = `50,000` Entities

| Batch | Arm & Mode | Commits/s | Rows/s | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) | Write Amp | Space Amp | Cold Rec (ms) | Fsyncs | Compactions |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | Arm A: Legacy `OntologyStore` | 6,019.5 | 6,019.5 | 0.088 | 0.340 | 0.633 | 12.487 | 124.55× | 1.00× | 25.52 | 0 | 2 |
| 1 | Arm B: Phase 4 CARv2/commit *(3 sampled)* | 0.21 | 0.2 | 4,736.350 | 4,810.682 | 4,810.682 | 4,810.682 | 1,065,395.69× | 76.37× | 4,643.41 | 0 | 0 |
| 1 | Arm C: WriteEngine `strict-fsync` (`K=256`) | 34.3 | 34.3 | 2.707 | 4.969 | 11.442 | 8,755.131 | 1,244.32× | 26.66× | 1,156.20 | 1,021 | 3 |
| 1 | Arm C: WriteEngine `group-fsync` (`K=256`) | 33.3 | 33.3 | 3.771 | 6.581 | 11.896 | 8,913.851 | 1,244.32× | 26.66× | 1,149.68 | 1,012 | 3 |
| 1 | Arm C: WriteEngine `buffered` (`K=256`) | 36.7 | 36.7 | 0.139 | 0.183 | 0.410 | 9,333.686 | 1,244.32× | 26.66× | 1,170.05 | 0 | 3 |
| 1 | Arm D: `node:sqlite` WAL `FULL` | 3,755.9 | 3,755.9 | 0.163 | 0.326 | 2.934 | 10.703 | 46.26× | 0.41× | 0.98 | 1,000 | 0 |
| 1 | Arm D: `node:sqlite` WAL `NORMAL` | 34,249.3 | 34,249.3 | 0.014 | 0.022 | 0.042 | 10.255 | 46.26× | 0.41× | 0.91 | 0 | 0 |
| 16 | Arm A: Legacy `OntologyStore` | 4,595.1 | 72,937.5 | 0.127 | 0.214 | 5.059 | 5.059 | 1.64× | 1.02× | 26.62 | 0 | 0 |
| 16 | Arm B: Phase 4 CARv2/commit *(3 sampled)* | 0.19 | 3.0 | 5,347.591 | 5,372.641 | 5,372.641 | 5,372.641 | 69,416.35× | 76.34× | 1,635.62 | 0 | 0 |
| 16 | Arm C: WriteEngine `strict-fsync` (`K=256`) | 83.5 | 1,325.0 | 2.947 | 25.015 | 232.346 | 232.346 | 4.25× | 6.65× | 1,099.06 | 63 | 0 |
| 16 | Arm C: WriteEngine `group-fsync` (`K=256`) | 217.0 | 3,443.9 | 3.620 | 11.449 | 17.872 | 17.872 | 4.25× | 6.65× | 1,102.45 | 63 | 0 |
| 16 | Arm C: WriteEngine `buffered` (`K=256`) | 1,955.6 | 31,041.2 | 0.471 | 0.651 | 1.297 | 1.297 | 4.25× | 6.65× | 996.61 | 0 | 0 |
| 16 | Arm D: `node:sqlite` WAL `FULL` | 3,439.8 | 54,600.6 | 0.227 | 0.347 | 0.502 | 0.502 | 14.62× | 0.41× | 0.93 | 63 | 0 |
| 16 | Arm D: `node:sqlite` WAL `NORMAL` | 16,502.4 | 261,943.0 | 0.050 | 0.081 | 0.288 | 0.288 | 14.62× | 0.41× | 0.94 | 0 | 0 |
| 64 | Arm A: Legacy `OntologyStore` | 1,049.8 | 65,613.2 | 0.212 | 11.740 | 11.740 | 11.740 | 1.62× | 1.02× | 30.25 | 0 | 0 |
| 64 | Arm B: Phase 4 CARv2/commit *(3 sampled)* | 0.19 | 12.2 | 5,143.793 | 5,488.039 | 5,488.039 | 5,488.039 | 17,488.56× | 76.22× | 1,497.64 | 0 | 0 |
| 64 | Arm C: WriteEngine `strict-fsync` (`K=256`) | 157.3 | 9,832.6 | 6.163 | 8.737 | 8.737 | 8.737 | 3.51× | 6.64× | 1,061.31 | 16 | 0 |
| 64 | Arm C: WriteEngine `group-fsync` (`K=256`) | 187.0 | 11,689.5 | 5.410 | 6.681 | 6.681 | 6.681 | 3.51× | 6.64× | 1,039.47 | 16 | 0 |
| 64 | Arm C: WriteEngine `buffered` (`K=256`) | 547.6 | 34,223.8 | 1.637 | 3.063 | 3.063 | 3.063 | 3.51× | 6.64× | 1,021.81 | 0 | 0 |
| 64 | Arm D: `node:sqlite` WAL `FULL` | 2,042.6 | 127,663.0 | 0.363 | 0.939 | 0.939 | 0.939 | 5.46× | 0.41× | 0.87 | 16 | 0 |
| 64 | Arm D: `node:sqlite` WAL `NORMAL` | 2,551.7 | 159,479.1 | 0.102 | 4.599 | 4.599 | 4.599 | 5.46× | 0.41× | 1.51 | 0 | 0 |
| 256 | Arm A: Legacy `OntologyStore` | 1,057.3 | 264,317.2 | 0.643 | 1.889 | 1.889 | 1.889 | 1.61× | 1.02× | 25.37 | 0 | 0 |
| 256 | Arm B: Phase 4 CARv2/commit *(3 sampled)* | 0.16 | 41.3 | 6,164.738 | 7,458.186 | 7,458.186 | 7,458.186 | 4,372.26× | 75.75× | 2,198.87 | 0 | 0 |
| 256 | Arm C: WriteEngine `strict-fsync` (`K=256`) | 70.7 | 17,686.6 | 12.623 | 18.626 | 18.626 | 18.626 | 3.33× | 6.64× | 1,751.24 | 4 | 0 |
| 256 | Arm C: WriteEngine `group-fsync` (`K=256`) | 102.9 | 25,729.6 | 9.574 | 10.950 | 10.950 | 10.950 | 3.33× | 6.64× | 1,009.32 | 4 | 0 |
| 256 | Arm C: WriteEngine `buffered` (`K=256`) | 174.0 | 43,504.7 | 5.365 | 7.107 | 7.107 | 7.107 | 3.33× | 6.64× | 973.94 | 0 | 0 |
| 256 | Arm D: `node:sqlite` WAL `FULL` | 1,392.9 | 348,234.9 | 0.604 | 0.913 | 0.913 | 0.913 | 2.08× | 0.41× | 0.73 | 4 | 0 |
| 256 | Arm D: `node:sqlite` WAL `NORMAL` | 2,234.1 | 558,529.1 | 0.270 | 0.943 | 0.943 | 0.943 | 2.08× | 0.41× | 0.74 | 0 | 0 |

## 4. Bounded Delta-Chain Threshold Sweep (`K = 16 / 64 / 256 / 500`, `10k` Corpus, `strict-fsync`, `batchSize=1`)

| Threshold `K` | Compactions (per 1k commits) | Commits/s | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) | Write Amp | Space Amp *(no GC)* | Cold Recovery (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **16** | 62 | 9.5 | 2.588 | 1,627.913 | 1,700.375 | 1,798.675 | 5,379.62× | 409.87× | 299.19 |
| **64** | 15 | 33.9 | 2.616 | 17.252 | 1,627.126 | 1,889.615 | 1,316.99× | 104.25× | 318.75 |
| **256** | 3 | 132.1 | 1.929 | 4.257 | 9.637 | 1,719.757 | 278.43× | 26.35× | 313.00 |
| **500** | 2 | 148.9 | 2.964 | 5.915 | 10.594 | 1,716.054 | 198.19× | 19.87× | 288.81 |

## 5. Post-Write Local Read & Ontology SQL Latency across Delta Chain Depth `K` (`10k` Corpus)

| Delta Chain Depth `K` | `pointLookup` Overlay Hit p50 (ms) | `pointLookup` Base Hit p50 (ms) | `Ontology SQL` p50 (ms) | `Ontology SQL` p95 (ms) | SQL Matched Rows |
| ---: | ---: | ---: | ---: | ---: | ---: |
| **0** | 0.682 *(base)* | 0.926 | 9.382 | 22.438 | 0 |
| **16** | **0.004** | 0.661 | 8.674 | 15.087 | 16 |
| **64** | **0.004** | 0.643 | 7.543 | 14.030 | 50 *(LIMIT 50)* |
| **256** | **0.003** | 0.932 | 7.991 | 13.420 | 50 *(LIMIT 50)* |

## 6. Live Backblaze B2 Write & Compaction Economics (`ipld/bench-write-persistence-20261215/`)

All WAN measurements ran live against Backblaze B2 (`10,000`-entity compacted Zstd CARv2 base pack = `3,784,428 B`, average `O(Δ)` delta CARv2 pack = `1,224 B`, post-256 compacted Zstd CARv2 pack = `3,768,336 B`). All **262/262** temporary objects were deleted afterward and verified `HTTP 404` via `HEAD`.

### 6.1 Observed WAN PUT Latency & Payload Size

| Operation | Pack Size | Samples | WAN `PUT` p50 (ms) | WAN `PUT` p95 (ms) | Mean (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Full-pack `PUT` (Phase 4 style) | `3,784,428 B` (`3.61 MiB`) | 5 | `901.881` | `2,670.740` | `1,425.362` |
| `O(Δ)` Delta-pack `PUT` (New WriteEngine) | **`1,224 B` (`1.20 KiB`)** | 16 | **`380.336`** | **`870.840`** | **`431.915`** |
| Post-256 Compacted Zstd Base `PUT` | `3,768,336 B` (`3.59 MiB`) | 1 | `1,771.310` | `1,771.310` | `1,771.310` |

### 6.2 Observed Live B2 HTTP Range Post-Write `pointLookup` & `Ontology SQL` by Delta Depth `K`

| Depth `K` | Open Overlay WAN (ms) | `pointLookup` Overlay Hit p50 (ms) | `pointLookup` Base Hit p50 (ms) | `Ontology SQL` WAN (ms) | Total HTTP Range Calls | Total Bytes Read |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **0** | **`1,033.58`** | `1.359` | `319.873` | **`15,740.01`** | **94** | `1,549,681 B` |
| **16** | `12,178.37` | `0.023` | `180.626` | `34,097.75` | 156 | `1,552,259 B` |
| **64** | `136,819.29` | `0.026` | `522.657` | `43,539.25` | 348 | `1,658,901 B` |
| **256** | `550,481.78` | `0.136` | `535.525` | `43,527.25` | 1,116 | `2,087,253 B` |

> **Key WAN Finding**: Uncompacted sequential WAN delta opens scale linearly (`1.03 s` at `K=0` → `12.18 s` at `K=16` → `136.82 s` at `K=64` → `550.48 s` at `K=256`). This empirically proves why **tiered compaction (`K <= 16` for WAN-published manifests) + L0 Edge segment cache** is mandatory on `yataverse.com` while local SSD write paths can safely defer compaction up to `K = 256`–`500`.

### 6.3 2026 B2 Write Economics (`1,000` Commits on `10k` Corpus)

Pricing basis: Backblaze B2 2026 (`$6.95/TB-month` storage, `$0.004 / 10,000` Class A `PUT` transactions, **`$0.00 / GB` Bandwidth Alliance egress** to Cloudflare Workers).

| Strategy | B2 Class A `PUT`s | Total Bytes Uploaded | Upload Reduction | Class A Cost | Bandwidth Alliance Egress |
| --- | ---: | ---: | ---: | ---: | ---: |
| Phase 4 Full-Pack `PUT` per commit | `1,000` | `3,609.11 MiB` (`3.52 GiB`) | `1.0×` (baseline) | `$0.000400` | `$0.00` |
| `O(Δ)` Delta `PUT` + Tiered Compaction (`K=64`) | `1,016` | **`58.67 MiB`** | **`61.52×` less** | `$0.000406` | `$0.00` |
| Group-Commit (`batchSize=256`) + Compaction | **`5`** | **`3.60 MiB`** | **`1,002.97×` less** | **`$0.000002`** | `$0.00` |

## 7. Crash-Fault & Integrity Verification (`10/10` Passed)

Verified via `node --test test/snapshot-v2/write-persistence.test.mts` (`14/14` tests green, including `esbuild` `workerd` bundle assertion confirming **0 `node:*` imports** in `src/snapshot-v2/write-engine.mts`):

1. Torn WAL tail recovery — **PASS** (`tornTailBytesTruncated=32`, 2 prior commits recovered)
2. Orphan `.tmp` cleanup on reopen — **PASS** (4/4 orphans removed across root/`packs`/`schemas`/`wal`)
3. Crash after WAL append before `heads.json` atomic flip — **PASS** (100% WAL replay, zero data loss)
4. Crash after `heads.json` atomic flip before WAL truncation — **PASS** (idempotent skip + WAL truncate)
5. 1-bit WAL corruption — **PASS** (fail-closed `:wal/corrupt-frame` on both CRC-32C & SHA-256 CIDv1)
6. 1-bit CARv2 pack corruption (base & delta) — **PASS** (fail-closed `:block/cid-mismatch`)
7. 1-bit `heads.json` tamper/truncation — **PASS** (fail-closed `:store/heads-corrupt` via `canonicalSha256`)
8. Concurrent writer `expectedHeadCid` HeadCAS conflict + `O_CREAT|O_EXCL` lock & stale-PID cleanup — **PASS** (`:store/head-cas-conflict` & `:store/writer-lock-held`)
9. Additive vs breaking schema evolution across WAL replay + tiered Zstd compaction — **PASS** (`:commit/incompatible-schema-evolution` fail-closed on breaking-as-additive; additive survives WAL + compaction)
10. Bit-identical canonical state hash equivalence across Legacy `OntologyStore`, Phase 4 `SnapshotV2OntologyStore`, and `SnapshotV2WriteEngine` — **PASS** (exact SHA-256 match)
