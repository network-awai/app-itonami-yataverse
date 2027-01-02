# Zero-Local-Disk Streaming R&D (`AWAI-5249`, parent `AWAI-5247`, Bot Item #2002)

- **Date**: `2027-01-02`
- **Status**: R&D Spec + Prototype (pure TypeScript, zero live B2 mutation)
- **Scope**: Eliminate local disk capacity as a scaling bottleneck when pushing Yataverse toward Firecrawl / Google Knowledge Graph scale under a `$1,000/month` Backblaze B2 storage planning ceiling.
- **Prototype**: [`src/snapshot-v2/streaming-b2.mts`](../src/snapshot-v2/streaming-b2.mts)
- **Tests**: [`test/snapshot-v2/streaming-b2.test.mts`](../test/snapshot-v2/streaming-b2.test.mts)
- **Benchmark**: [`scripts/bench-zero-local-disk.mts`](../scripts/bench-zero-local-disk.mts) | Evidence: [`docs/evidence/zero-local-disk-streaming-rd-20270102/results.json`](./evidence/zero-local-disk-streaming-rd-20270102/results.json)

---

## 1. B2 `$1,000/month` Storage Planning Envelope

From [`src/snapshot-v2/tier-router.mts`](../src/snapshot-v2/tier-router.mts), the repo's planning storage price for `b2-immutable-range` / `b2-conditional-cas` is **`$6.95 / TB-month`** with **`$0 / GB` egress** to Cloudflare via Bandwidth Alliance.

| Metric | Value | Basis |
|---|---:|---|
| Monthly B2 storage ceiling | `$1,000.00 / mo` | Owner directive (2027-01-02) |
| Unit storage rate in repo | `$6.95 / TB-mo` | `STORAGE_BACKEND_PROFILES['b2-immutable-range']` |
| Gross stored capacity ceiling (before API/Class B/C reserve) | `143.88 TB` (`1,000 / 6.95`) | Arithmetic ceiling |
| Illustrative capacity at `10%` non-storage reserve (`$900` storage) | `129.50 TB` | Planning sensitivity |
| Illustrative entities at `228 B/entity` raw (no compression/index) | `~5.68e11` entities at `129.50 TB` | Arithmetic bound (`129.50e12 / 228`); real compressed/indexed factor is **unmeasured** at KG scale |
| Minimum B2 multipart part size (non-final part) | `5 MiB` (S3/B2 API rule) | Protocol constraint; prototype allows smaller part sizes in loopback tests |
| Local persistent disk write budget (`streaming-b2-only`) | `0 B` target (`<= maxScratchBytes`) | Pillar 4 |

> **Cost caveat**: Class B/C transaction fees, multipart orphan-part retention (until lifecycle abort/GC), and index/replica amplification are not modeled by `$6.95/TB-mo` alone. Lifecycle rules to auto-abort incomplete multipart uploads remain required operational hygiene alongside `AbortMultipartUpload`.

---

## 2. Existing Local-Disk & Memory Bottlenecks Found

Surveyed via `rg` (zero raw `grep`/`find`/`du`, per `AWAI-4545`) at base commit `83840b8`:

| Area | File & Lines | Observed Bottleneck |
|---|---|---|
| **Whole-archive in-memory packing** | `src/snapshot-v2/carv2.mts` (`packCarV2`, L407–473) | Accumulates all frames into `v1Parts[]` / `parts[]` and calls `concatBytes` twice (~2–3× archive size in heap). |
| **Whole-pack compaction & single-shot PUT** | `src/snapshot-v2/b2-edge-compactor.mts` (`compactBranch`, L625–697) | Downloads full `baseBytes` + all `K <= 16` `deltaBytes` into RAM simultaneously, re-seals into one `Uint8Array`, then calls single-shot `putPack`. |
| **Zero multipart upload support** | `src/`, `worker/` (confirmed via `rg`) | No `CreateMultipartUpload` / `UploadPart` / `CompleteMultipartUpload` / `AbortMultipartUpload` implementation exists. Single-shot caps: `DEFAULT_SNAPSHOT_V2_MAX_PACK_BYTES = 32 MiB` (`worker/src/snapshot-v2.mts:156`), `MAX_FULL_READBACK_BYTES = 32 MiB` (`src/mail-hozon-adapter.mts:88`). |
| **Full-pack local `.car` write + re-read** | `src/mail-hozon-adapter.mts` (L1983–1988, L2120–2121) | `local-car` target mode writes full `capturedArchive` to `${outCarPath}.tmp-*`, renames, and reads the whole file back; receipts also write temp files. |
| **Local pack/commit/WAL persistence** | `src/snapshot-v2/fs-persistence.mts` (L38–44, L65–116), `src/snapshot-v2/fs-durable-wal.mts` (L1–220) | Writes sealed packs, commits, schemas, `heads.json`, `wal/commits.wal`, and `writer.lock` via temp-file + `renameSync`. |
| **Temp-dir staging for IPC / git / sync** | `src/snapshot-v2/native-subprocess.mts` (L122–129, L195), `src/git-mirror.mts` (L965, L970, L1203, L1362), `src/git-mirror-b2.mts` (L1415–1417), `src/git-mirror-drill.mts` (L195, L216), `src/torrent-peer-sync.mts` (L1418–1424) | Uses `mkdtempSync(os.tmpdir())` or full `.car`/`.manifest.json` local staging. |
| **Unbounded plaintext readback cache** | `src/b2-decrypt-adapter.mts` (L217–233), `src/snapshot-v2/private-pages.mts` (L467–592) | `plaintextCache = new Map<string, Uint8Array>()` has no `maxBytes` cap or LRU eviction; `cacheDecryptedPages` defaults to `true` without a byte limit. |
| **Existing bounded segment cache not wired everywhere** | `src/snapshot-v2/tier-router.mts` (`MemorySegmentTier`, L173–236), `worker/src/b2-range.mts` (`MemoryEdgeSegmentCache`) | Default `256 MiB` bounded LRU exists, but `b2-decrypt-adapter.mts` does not route through it, and `TieredRangeReader` does not expose a hard `<= 512 MiB` cap or unified `HEAD + Range` `bytesFetched` / `evictions` telemetry. |
| **B2 conditional PutObject HTTP 501** | `src/ayatori-foundry/ipld-commits.mts` (L1502–1670), `src/git-mirror-b2.mts` (L1201–1234) | Backblaze B2's S3 API answers `501 NotImplemented` to conditional `PutObject` (`If-None-Match` / `If-Match`); existing fallback uses check-then-write + read-back, which is **not** strongly linearizable under concurrent multi-writer contention. |
| **Single undifferentiated disk floor** | `src/lan-node.mts` (L316–324, L590–605), `src/fleet-toc.mts` (L230–258) | Checks `diskFreeGib < safetyFloorGib` for LAN storage nodes, with no separation between `build` (`>= 30 GiB`) and `streaming-b2-only` (`diskDeltaBytes <= budget`) profiles. |

---

## 3. Five-Pillar Zero-Local-Disk Streaming Architecture

### Pillar 1 — Direct Streaming Ingest → Zstd/CARv2 → B2 Multipart PUT

- **Memory bound**: Fixed ring/chunk buffer sized to `64–256 MiB` (configurable via `maxBufferedBytes`). Backpressure suspends upstream pulls until in-flight `UploadPart` completes and releases the chunk buffer.
- **Zero local disk**: `persistentDiskWriteBytes = 0`. Zero `node:fs` imports in `src/snapshot-v2/streaming-b2.mts`.
- **CARv2 upfront-header constraint (honest design note)**: A single monolithic CARv2 file places `dataSize` and `indexOffset` at header bytes `[27..50]` (`src/snapshot-v2/carv2.mts:499–505`) before the payload and `0x0401` tail index. Therefore, strictly zero-disk single-pass streaming uses one of two modes:
  1. **Sharded CARv2 (`0x0401`) stream**: Partition incoming records into bounded shards (e.g., `8–32 MiB` each). Each shard is packed + optionally Zstd-compressed in memory as a valid, indexed CARv2 `0x0401` object, uploaded directly via single PUT or multipart, and referenced by an immutable shard-manifest CID.
  2. **Part-streaming Multipart Sink**: For large raw/Zstd-framed streams (or pre-sized CARv2 packs where block lengths are known ahead of time), `StreamingMultipartSink` emits sequential S3/B2 multipart parts (`UploadPart`) directly from a bounded memory buffer and computes a running SHA-256 digest in flight.
- **Fail-closed error handling**: On any source error, buffer-overflow error, `UploadPart` failure, or `CompleteMultipartUpload` failure, the sink immediately invokes `AbortMultipartUpload` (recording `aborted: true`, `orphanPartsCount: 0` when abort succeeds, or surfacing explicit orphan part count if abort itself fails) and discards in-memory buffers.

### Pillar 2 — `HEAD + Range` On-Demand Reader with Bounded In-Memory LRU Cache

- Object size is discovered via `HEAD` (`Content-Length`) — never via downloading the pack to `/tmp`.
- Reads are translated into fixed aligned segments (default `64 KiB`, matching the empirical WAN knee in `docs/evidence/snapshot-v2-b2-range-bench-20261214/README.md`) fetched via HTTP `Range: bytes=start-end` (`206 Partial Content`, failing closed on non-`206`, malformed `Content-Range`, or length mismatch).
- `BoundedLruRangeCache` enforces a strict byte cap (`maxBytes <= 512 MiB` hard ceiling; entries larger than `maxBytes` are returned directly without caching so `currentBytes <= maxBytes` is an invariant).
- Telemetry tracks `hits`, `misses`, `evictions`, `bytesFetched`, `currentBytes`, `maxBytes`, `headRequests`, `rangeRequests`, and `hitRatio`.
- Zero full-pack local unpack; encrypted packs pair this reader with per-page AES-256-GCM decryption (`src/b2-decrypt-adapter.mts` next slice: replace unbounded `plaintextCache` with `BoundedLruRangeCache`).

### Pillar 3 — Stateless B2-Backed Cursor / Lease CAS Fence

- All bulk data, cursors, and checkpoints are stored as **immutable content-addressed CIDs** on B2; workers hold zero growing local state files (no `commits.wal`, no `heads.json` on local SSD for streaming jobs).
- Mutable branch/cursor heads use `StatelessCasFence` carrying `{ headCid, fencingToken, leaseHolder, leaseExpiresAtMs, version, etag }`.
- Conditional writes send `If-None-Match: "*"` (create) or `If-Match: <etag>` (update).
- Because Backblaze B2's S3 API currently returns HTTP `501` on conditional `PutObject`, `StatelessCasFence` surfaces `casStrength: 'check-then-write-degraded'` (matching `createB2HeadCas`) and enforces monotonically increasing `fencingToken` + read-back verification. Concurrent multi-writer production ingestion **must** either pin a single lease holder or front the fence with a strongly linearizable coordinator (e.g., `inga-quorum-cas` in `tier-router.mts`) rather than pretending B2 501 check-then-write is atomic.

### Pillar 4 — Explicit Admission Profile Separation (`build` vs `streaming-b2-only`)

| Profile | Gate | Threshold | Failure Mode |
|---|---|---|---|
| `build` | Pre-run local free disk (`statfs`) | `freeDiskBytes >= 30 GiB` | Fail-closed (`:admission/disk-below-floor`) or if unmeasured (`:admission/disk-unmeasured`) |
| `streaming-b2-only` | Runtime/post-step scratch delta | `diskDeltaBytes <= maxScratchBytes` (default `0 B`), `persistentDiskWriteBytes === 0` when `maxScratchBytes === 0` | Fail-closed (`:admission/scratch-budget-exceeded` / `:admission/disk-unmeasured`) |

This ensures Cargo/Cuttlefish/build nodes (`gad` build gate) keep strict `>= 30 GiB` headroom while stateless streaming ingest workers are never blocked by multi-TB local disk requirements — and immediately trip if any library silently spills to `/tmp`.

### Pillar 5 — Edge / Hot SQL & Inverted Index Tiering Notes

| Tier | Contents | Persistence / Budget | Eviction / Rebuild |
|---|---|---|---|
| **L2 Cold / Warm (B2 `$6.95/TB-mo`)** | Immutable sharded CARv2 `0x0401` data packs, hash-partitioned Zstd inverted index (`src/snapshot-v2/inverted-index.mts`, `<= 2` Range reads/key), commit DAG blocks, encrypted private packs | Durable source of truth (immutable CIDs, Object Lock eligible) | Never evicted by cache pressure |
| **L1 Bounded Worker Cache (RAM)** | Hot `64 KiB` aligned segments, decrypted hot pages (AEAD), hot inverted-index root headers | `<= 512 MiB` configurable cap (`BoundedLruRangeCache`) | Strict LRU byte-budget eviction; zero local disk |
| **L0 Edge Cache (`caches.default`)** | Immutable `200 OK` `64 KiB` aligned segments (`worker/src/b2-range.mts`) | Non-authoritative Cloudflare edge cache (`$0` B2 Bandwidth Alliance egress) | Edge LRU / TTL |
| **Hot SQL / Secondary Indexes** | Column zone maps, `basisCid`-keyed LRU hash/range indexes (`src/snapshot-v2/sql-table-adapter.mts`), hot shard manifests | Bounded RAM only; rebuilt lazily from L2 Range reads on cache miss | Never persisted as growing local SQLite/WAL on streaming nodes |

---

## 4. Prototype & Benchmark Summary

See [`docs/evidence/zero-local-disk-streaming-rd-20270102/results.json`](./evidence/zero-local-disk-streaming-rd-20270102/results.json) for exact raw numbers, Node/OS environment, and SHA-256 digests produced by:

```sh
node scripts/bench-zero-local-disk.mts
```

Key raw results (`darwin/arm64`, Node `v26.0.0`, `10` CPUs, `32 GiB` RAM, loopback `127.0.0.1`, `partSizeBytes = 512 KiB`, `maxBufferedBytes = 2 MiB`, `scriptSha256 = b85a58a16942470693143151372710484b089592e3d7f6b5ec7b5d834aafd24a`, zero live B2 writes, zero port `8788` usage):

| Scale | Mode | Raw Bytes | Uploaded Bytes | Elapsed (ms) | Rows/s | MiB/s | Temp Disk Written (B) | Peak Buffered (B) | Peak RSS Delta (B) | Orphan Bytes on Failure |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `10,000` | `baseline-tempfile-single-put` | `2,280,000` | `2,280,000` | `34.341` | `291,192.9` | `63.32` | `2,280,000` | n/a | `10,518,528` | `1,167,360` (temp file) |
| `10,000` | `streaming-raw-multipart` | `2,280,000` | `2,280,000` | `157.077` | `63,663.0` | `13.84` | `0` | `524,288` | `23,347,200` | `0` (aborted) |
| `10,000` | `streaming-zstd-multipart` | `2,280,000` | `145,069` | `82.949` | `120,555.5` | `26.21` | `0` | `524,288` | `4,210,688` | `0` (aborted) |
| `50,000` | `baseline-tempfile-single-put` | `11,400,000` | `11,400,000` | `77.043` | `648,984.0` | `141.11` | `11,400,000` | n/a | `45,711,360` | `5,720,064` (temp file) |
| `50,000` | `streaming-raw-multipart` | `11,400,000` | `11,400,000` | `460.109` | `108,669.8` | `23.63` | `0` | `524,288` | `4,358,144` | `0` (aborted) |
| `50,000` | `streaming-zstd-multipart` | `11,400,000` | `722,307` | `249.972` | `200,022.4` | `43.49` | `0` | `524,288` | `2,228,224` | `0` (aborted) |

Honest caveats (`AWAI-18`):
- **Single-run loopback measurement**: Not a live B2 WAN benchmark; serial `UploadPart` concurrency (`1`) makes `streaming-raw-multipart` slower than single-shot baseline on loopback (`460.109 ms` vs `77.043 ms` at `50k` rows). Adding bounded part concurrency (e.g., `2–4` in-flight parts within the `64–256 MiB` ring cap) is deferred to the production slice.
- **Synthetic Zstd ratio**: The `15.7×` compression ratio reflects repetitive `'x'` padding in the synthetic `228 B` record; real Knowledge Graph / Firecrawl payloads must be measured separately (`unmeasured`).
- **Peak RSS jitter**: Node/libuv RSS is sampled at batch boundaries and includes allocator retention from prior phases; `peakBufferedBytes` (`524,288 B`) is the exact sink-enforced buffer bound.
- **Zero-disk & cleanup proofs**: `StreamingMultipartSink` writes `0` bytes to local filesystem (`persistentDiskWriteBytes === 0`), cleanly invokes `AbortMultipartUpload` on injected part-3 failure (`orphanPartsBytesOnFailure === 0`, `orphanUploadsOnFailure === 0`).
- `BoundedLruRangeCache` maintains `currentBytes <= maxBytes` across eviction churn and refuses configurations exceeding the `512 MiB` hard ceiling.
- `evaluateDiskAdmissionProfile` separates `build` (`>= 30 GiB`) and `streaming-b2-only` (`diskDeltaBytes <= maxScratchBytes`) fail-closed.

---

## 5. Next Recommended Production Slice (`AWAI-4601` / `gad`)

1. **Replace unbounded cache in `src/b2-decrypt-adapter.mts`**: Swap `plaintextCache = new Map<string, Uint8Array>()` (L223) for `BoundedLruRangeCache` (configurable `maxBytes`, default `256 MiB`, capped `<= 512 MiB`) and expose cache stats on `B2PrivateSnapshotHandle.stats()`.
2. **Add SigV4 B2 Multipart transport adapter**: Wrap `S3MultipartHttpTransport` with `signV4` (`src/sigv4.mts`, scoped strictly under `B2_PREFIX`, zero query-string leaks outside S3 multipart params, `https://s3.<region>.backblazeb2.com` allowlist) and run an isolated dry-run/canary on `gad` under the `streaming-b2-only` admission guard with `TMPDIR` delta asserted `=== 0`.
3. **Wire sharded CARv2 streaming ingest into `AWAI-4601`**: Stream incoming batches as bounded `8–32 MiB` Zstd CARv2 `0x0401` shards directly to B2 multipart without materializing full corpora in heap or `/tmp`, committing only immutable shard-manifest CIDs via `StatelessCasFence` (paired with a single-writer lease or `inga-quorum-cas` wherever concurrent writers exist, due to B2 conditional PUT HTTP `501`).
4. **Separate `gad` CI/worker admission**: Emit `admissionProfile: 'build' | 'streaming-b2-only'` telemetry from `gad` job runners so heavy Cargo/Cuttlefish builds enforce `>= 30 GiB` free while streaming ingest jobs enforce `diskDeltaBytes <= maxScratchBytes`.
5. **B2 lifecycle hygiene**: Ensure bucket lifecycle rule aborts incomplete multipart uploads older than 1 day as defense-in-depth behind `AbortMultipartUpload`.
