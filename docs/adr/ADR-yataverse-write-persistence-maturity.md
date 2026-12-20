# ADR: Yataverse Write Persistence Maturity (`SnapshotV2WriteEngine` + Framed Durable WAL)

- **Status**: Accepted & Empirically Verified (`2026-12-15`; Phase 3 Backblaze B2 HeadCAS + `K <= 16` async compaction & `store-persistence.mts:754` BigInt fix updated `2026-12-16`)
- **Linear / Orca**: `AWAI-4441` / `item:1099`, `AWAI-4482` / `item:1163`
- **Repository**: `network-awai/app-itonami-yataverse`
- **Empirical Evidence**: [`docs/evidence/snapshot-v2-write-persistence-bench-20261215/README.md`](../evidence/snapshot-v2-write-persistence-bench-20261215/README.md) & [`results.json`](../evidence/snapshot-v2-write-persistence-bench-20261215/results.json)
- **Additive Modules**:
  - `src/snapshot-v2/write-engine.mts` (runtime-neutral, **0 `node:*` imports**, esbuild `workerd`-verified)
  - `src/snapshot-v2/b2-edge-compactor.mts` (runtime-neutral, **0 `node:*` imports**, `b2-conditional-cas` + `O(Δ)` Delta-pack `PUT` + `K <= 16` async compaction + L0 64 KiB edge cache, `r2Used=false`, `0 DO`)
  - `src/snapshot-v2/fs-durable-wal.mts` (Node.js framed binary content-addressed WAL + `fsync` + `O_EXCL` writer lock + crash recovery)
  - `test/snapshot-v2/write-persistence.test.mts` (10/10 crash-fault & corruption suite + `workerd` check)
  - `test/snapshot-v2/b2-edge-compactor.test.mts` (`b2-conditional-cas` HeadCAS + `K <= 16` async compaction + L0 64 KiB edge cache + `workerd` check)
  - `scripts/bench-write-persistence.mts` (4-arm local + live Backblaze B2 benchmark)

---

## 1. Context & Problem Statement

Prior to `AWAI-4441`, Yataverse had two write-persistence implementations, neither of which met production database durability or scaling maturity:

1. **Legacy `OntologyStore` (`src/osdk/store.mts`)**:
   - Plaintext `objects.json` + `edits.jsonl` (`JOURNAL_COMPACT_LINES = 500`).
   - **Zero `fsync`**, **zero CID / cryptographic integrity verification**, **zero exclusive writer lock**, **zero HeadCAS**, and **zero branch / time-travel / IPLD sync**.
   - Rewrites the entire `objects.json` file every 500 commits (`124.55×` write amplification at 50k entities).
2. **Phase 4 `SnapshotV2OntologyStore` (`src/snapshot-v2/store-persistence.mts` + `fs-persistence.mts`)**:
   - Re-seals a full `O(N)` `snapshot/v2` CARv2 pack (and deep-clones all `N` rows in memory) on every single commit: at 50k entities (`batchSize=1`), observed p50 latency is **`4,736.35 ms`** (`0.21 commits/s`) and write amplification is **`1,065,395.69×`**.
   - **Zero `fsyncSync`** on temp files or parent directories, **zero orphan `.tmp` cleanup**, **zero exclusive writer lock**, and **zero optimistic HeadCAS**.
   - Embeds full duplicated `OntologyModel` copies per commit inside `heads.json` (`commitToModel` = `O(C × Schema)` metadata bloat).
   - **Resolved Bug (`AWAI-4482`)**: `store-persistence.mts:754` previously threw `TypeError: Do not know how to serialize a BigInt` when cold-reloading persisted `:many` link datoms on `I64` primary keys; fixed via BigInt-safe `canonicalDatomValueKey` with dedicated roundtrip regression coverage in `test/snapshot-v2/store-persistence.test.mts`.

---

## 2. Decision

Adopt a two-layer **Incremental `O(Δ)` CARv2 + Content-Addressed Framed WAL** write architecture:

1. **Runtime-Neutral Core (`src/snapshot-v2/write-engine.mts`, 0 `node:*` imports)**:
   - **Copy-on-Write `O(Δ)` Staging + Delta CARv2 (`0x0401`) Packs**: Each commit (or group-commit batch) stages only touched rows/links and emits ONE `kotobase.logical-commit/v1` block + ONE `yataverse.snapshot-v2.delta-pack/v1` CARv2 `0x0401` pack (`~1.2 KiB` per single-row mutation, independent of `N`).
   - **Bounded Delta-Chain Read Overlay (`DeltaChainOverlayReader`)**: Reads `base CARv2 + K delta CARv2 packs` across configurable thresholds `K = 16 / 64 / 256 / 500` over local memory or HTTP Range (`AsyncRangeReader`).
   - **Automatic Tiered Compaction**: Consolidates base + delta chain into a single `CARv2 0x0401` + Per-Page Zstd base pack via `src/snapshot-v2/pack-compactor.mts` (`compactSnapshotPacks`).
   - **Deduplicated `schemasByCid`**: Stores each unique schema CID once (`O(S)` instead of `O(C × Schema)`), while preserving monotonic additive vs breaking schema evolution checks.
   - **Group-Commit Batching (`GroupCommitCoordinator`)**: Batches `1 / 16 / 64 / 256` transactions into one atomic commit + one delta pack + one WAL `fsync`.
   - **Optimistic HeadCAS**: Enforces `expectedHeadCid` fail-closed with `:store/head-cas-conflict`.
2. **Node.js Durability Layer (`src/snapshot-v2/fs-durable-wal.mts`)**:
   - **Framed Binary Content-Addressed WAL** (`wal/commits.wal`):
     `[magic:4 ('YWAL')][frameLen:4 (BE)][crc32c:4 (BE)][cidLen:2 (BE)][cidBytes][dagCborPayload]`
     with dual-layer integrity: Castagnoli CRC-32C framing check + SHA-256 CIDv1 cryptographic verification (`verifyBlock`).
   - **Configurable Durability Modes**: `strict-fsync` (file + dir `fsync`), `group-fsync` (batch `fsync`), and `buffered`.
   - **Exclusive Writer Lock**: `O_CREAT | O_EXCL` (`writer.lock`) with live-PID rejection (`:store/writer-lock-held`) and dead-PID stale lock detection & cleanup.
   - **Crash-Safe Atomic Recovery**: Cleans orphan `.tmp` files, verifies `heads.json` (`canonicalSha256` digest), verifies every CARv2 base & delta pack fail-closed, truncates torn WAL tails, and idempotently reconciles WAL frames written before or after atomic `heads.json` flip.

---

## 3. Before / After Write Persistence Maturity Scorecard

| Dimension | Before: Legacy `OntologyStore` (Arm A) | Before: Phase 4 `SnapshotV2OntologyStore` (Arm B) | After: `SnapshotV2WriteEngine + WAL` (Arm C) | Reference: `node:sqlite` WAL `FULL` (Arm D) |
| --- | --- | --- | --- | --- |
| **Write Complexity** | `O(Δ)` journal / `O(N)` every 500 commits | `O(N)` full CARv2 every commit | **`O(Δ)` WAL + Delta CARv2 + Tiered Compaction** | `O(Δ)` B-tree pages |
| **50k Single-Row p50 Latency** | `0.088 ms` *(no fsync)* | `4,736.35 ms` | **`2.707 ms`** *(strict-fsync, **1,750×** faster than Arm B)* | `0.163 ms` |
| **50k `batchSize=64` Throughput** | `65,613 rows/s` *(no fsync)* | `12.2 rows/s` | **`9,833 rows/s`** (`group-fsync`: `11,690`, `buffered`: `34,224`) | `127,663 rows/s` |
| **50k `batchSize=64` Write Amp** | `1.62×` | `17,488.56×` | **`3.51×`** *(beats SQLite `5.46×`!)* | `5.46×` |
| **Power-Loss Durability (`fsync`)** | None (`0` fsyncs) | None (`0` fsyncs) | **File + Dir `fsync` (`strict-fsync` / `group-fsync`)** | WAL `synchronous=FULL` |
| **Cryptographic Integrity (CIDv1)** | None | CARv2 SHA-256 (no `heads.json` digest) | **CRC-32C + SHA-256 CIDv1 WAL + CARv2 + `heads.json` SHA-256** | None (page checksum optional, no IPLD) |
| **Concurrency Guard** | None | None | **`O_CREAT\|O_EXCL` Lock + Stale-PID Cleanup + HeadCAS (`:store/head-cas-conflict`)** | SQLite file lock (no distributed CAS) |
| **Schema Metadata Scaling** | Single JSON | `O(C × Schema)` duplicated in `heads.json` | **`O(S)` deduplicated `schemasByCid`** | SQLite `sqlite_master` |
| **Crash-Fault Suite Score** | `2/10` | `4/10` | **`10/10` (all 10 scenarios verified)** | `6/10` |
| **IPLD / Branch / Time-Travel / B2 Sync** | None | Full-pack only (`3.61 GiB` / 1k commits @ 10k) | **`O(Δ)` Delta + Zstd Compaction (`58.7 MiB` @ `K=64`, `3.6 MiB` @ `b=256` — 62×–1,003× B2 upload reduction)** | None |
| **`workerd` Compatibility** | No (`node:fs`) | Yes (core) | **Yes (`write-engine.mts` verified 0 `node:*` imports)** | No (`node:sqlite`) |

---

## 4. Cutover Blueprint: Local `:8788` OSDK Server & `yataverse.com` Edge/B2 Plane

> **Strict Operational Guardrail**: This ADR documents the phased cutover blueprint ONLY. No live `:8788` process was touched and no `wrangler deploy` was executed as part of `AWAI-4441`.

### Phase 1: Dual-Write Shadow Verification on Local `:8788` (Zero Downtime)
1. Behind feature flag `YATAVERSE_WRITE_ENGINE_SHADOW=1` on local `:8788` (`src/osdk/server.mts`), mirror every committed `OntologyStore` edit batch into `DurableSnapshotV2Store` under `<dataDir>/<ontologyId>.v2/` (`durability: 'group-fsync'`, `maxDeltaChainLength: 256`, `compression: createNodeZstdCodec({ level: 3 })`).
2. Periodically assert `computeCanonicalRowsStateHash` equality between `OntologyStore` and `DurableSnapshotV2Store` (Scenario #10 invariant) — alert and fail shadow health if any divergence occurs.
3. Verify cold restart recovery time (`< 1.2 s` at 50k entities) and `0` orphan `.tmp` leaks across launchd restarts.

### Phase 2: Primary Write Cutover on Local `:8788`
1. Stop `:8788` cleanly, run offline lossless migration (`objects.json` -> initial compacted Zstd CARv2 `0x0401` base pack + `heads.json`), verify bit-identical canonical state hash.
2. Switch `:8788` primary store adapter (`src/snapshot-v2/osdk-server-adapter.mts`) to `DurableSnapshotV2Store`:
   - Single-tenant interactive writes: `durability: 'strict-fsync'`, `maxDeltaChainLength: 256` (keeps p50 ~`2.4–2.7 ms`, p95 ~`4.8–5.0 ms`).
   - High-throughput ingestion / sync workers: `GroupCommitCoordinator` (`batchSize: 16..64`, `durability: 'group-fsync'`, yielding `3,400–11,700 rows/s` with `3.5×–4.25×` write amp).
   - Enable background compaction worker + retention GC pruning superseded base packs after `N` checkpoints to hold local Space Amplification at `<= 2.5×`.
3. Retain `exportLegacyObjectsSnapshot()` read-only backup export for rollback safety during the burn-in window.

### Phase 3: `yataverse.com` Cloudflare Worker + Backblaze B2 HeadCAS (`b2-conditional-cas`, `r2Used=false`, `0 DO`) Cutover
Aligned with the 2026-12-15 Backblaze B2-only owner policy (`r2Used=false`, zero Cloudflare R2 bindings, zero new Durable Objects), `app-itonami-yataverse#407` (`createB2HeadCas`), `app-itonami-yataverse#411` (`src/snapshot-v2/tier-router.mts`: `selectOptimalBackend('mutable-head-cas') === 'b2-conditional-cas'`), and `src/snapshot-v2/b2-edge-compactor.mts` (`B2EdgeCompactionCoordinator`):
1. **Immutable Pack Origin (`b2-immutable-range`, Backblaze B2)**:
   - On every durable flush/batch, `PUT` ONLY the `O(Δ)` delta CARv2 `0x0401` pack (`~1.2 KiB`, `380 ms` WAN p50, `61.5×`–`1,003×` upload reduction, `$6.95/TB-mo`, `$0/GB` Cloudflare Bandwidth Alliance egress).
   - Trigger asynchronous background compaction at **`K <= 16`** (`MAX_ALLOWED_WAN_DELTA_CHAIN = 16`, via `B2EdgeCompactionCoordinator.publishDeltaPack` + `compactBranch` wired to Cloudflare Workers `ctx.waitUntil`) for WAN-published branches (avoiding the `136.8 s` / `550.5 s` uncompacted WAN open penalty observed at `K = 64` / `256`!), uploading ONE compacted Zstd CARv2 `0x0401` base pack and atomically resetting `deltaPackCids = []`.
2. **Mutable Branch Head Pointer (`b2-conditional-cas`, Backblaze B2 S3 Conditional ETag CAS — Zero R2 / Zero DO)**:
   - Never route mutable branch head pointers to `b2-immutable-range` (`assertHeadCasCapable` fails closed with `:storage/conditional-cas-unsupported`) and never add Cloudflare R2 or Durable Object bindings (`r2Used=false`, `0 DO`).
   - Store the small integrity-protected branch head descriptor (`B2BranchHeadDescriptor`: `{ schema: 'yataverse.snapshot-v2.b2-branch-head/v1', ontologyId, branch, headCommitCid, basePackCid, baseManifestCid, deltaPackCids[<=16], schemaCid, seq, canonicalSha256, r2Used: false, headCasBackend: 'b2-conditional-cas' }`) as a CIDv1-verified DAG-CBOR block pointed to by `b2-conditional-cas` (`createB2HeadCas` using S3-compatible `If-None-Match: "*"` on create and `If-Match: <etag>` on update, failing closed on HTTP `501` with `:ayatori.foundry/head-cas-unsupported` and mapping stale `expectedHeadCommitCid` / HTTP `409`/`412` to `:store/head-cas-conflict` -> HTTP `409 Conflict`).
3. **Edge Read Plane (`edge-aligned-cache`, Cloudflare Cache API + `TieredRangeReader` + `write-engine.mts`)**:
   - Because `src/snapshot-v2/write-engine.mts` and `src/snapshot-v2/b2-edge-compactor.mts` bundle cleanly for `workerd` with **zero `node:*` imports**, Cloudflare Workers run `B2EdgeCompactionCoordinator.openEdgeOverlayReader` (`DeltaChainOverlayReader` over `TieredRangeReader` L0 64 KiB aligned edge-cached B2 Range segments), serving `K = 0` compacted packs in `~1.0 s` cold WAN / sub-10 ms warm edge cache and `K <= 16` recent delta overlays with L0 cache reuse.
