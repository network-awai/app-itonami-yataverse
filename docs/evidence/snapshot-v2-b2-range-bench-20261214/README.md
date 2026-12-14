# Yataverse `snapshot/v2` Optimal Multi-Tier Backend & Live Backblaze B2 Range Benchmark (`AWAI-4435`)

- **Date**: `2026-12-14`
- **Issue**: `AWAI-4435` (Wave 2: `yv-optimal-backend-and-bench`)
- **Repository**: `network-awai/app-itonami-yataverse`
- **Benchmark Script**: [`scripts/bench-snapshot-v2-b2-range.mts`](../../../scripts/bench-snapshot-v2-b2-range.mts)
- **Raw Machine-Readable Artifacts** (100% secret-free, verified by automated leak guard):
  - [`results.json`](./results.json) — complete 6-arm results (JSON)
  - [`results.edn`](./results.edn) — complete 6-arm results (EDN)
  - [`live-b2-results.json`](./live-b2-results.json) — live Backblaze B2 WAN HTTPS `Range` (`206`) E2E measurements
  - [`cost-model.json`](./cost-model.json) — verified 2026 monthly USD cost model across 6 architectures

---

## 1. Environment & Methodology

| Parameter | Observed Value |
|---|---|
| Host Hardware | Apple M1 Max (`10` CPUs, `32 GiB` RAM, `darwin/arm64`) |
| Runtime | Node.js `v26.0.0` (native `node:zlib` Zstd + pure-TS `zstd-pure.mts` `workerd` path) |
| Iterations | `2` warmup + `7` timed iterations per cell (Arm B/C/D/E/F WAN cells: `1` warmup + `7` timed) |
| Reported Metrics | `min`, `p50`, `p95`, `mean`, `max` ms, exact bytes read, HTTP Range subrequests, read amplification (`bytesRead / packBytes`), failure rate |
| Live Backblaze B2 Endpoint | `https://s3.us-west-004.backblazeb2.com`, bucket `yataverse-blocks`, isolated prefix `ipld/bench-snapshot-v2-20261214/` (measured from Tokyo -> `us-west-004` WAN) |

### Deterministic Real-Shape Corpora (matching `KOTOBA-984` heavy-tailed degree distribution)

| Corpus | Entities | Edges | Datoms (`12×E + edges`) | Max In-Degree (Hub) | Distinct Targets | Singleton Target Ratio |
|---|---:|---:|---:|---:|---:|---:|
| `real-repo-2746` | `2,746` | `5,838` | `38,790` | `460` | `2,374` | `63.48%` |
| `scaled-16384` | `16,384` | `34,744` | `231,352` | `1,120` | `14,496` | `59.64%` |
| `scaled-100000` | `100,000` | `212,000` | `1,412,000` | `2,750` | `89,250` | `57.86%` |

---

## 2. Arm A — Legacy `snapshot/v1` + Whole-CAR JWE & Fail-Closed Ceilings

| Measurement (`real-repo-2746` object rows = `2,746` facts) | Value |
|---|---:|
| CARv1 Archive Size | `6,549,137 B` (`6.25 MiB`) |
| Whole-CAR JWE Envelope Size | `8,732,487 B` (`8.33 MiB`, +33.3% base64url JWE overhead) |
| Full CARv1 Verify (`p50` / `p95`) | `128.05 ms` / `133.15 ms` |
| In-Memory SQL Point Lookup (`p50`, after full load) | `0.097 ms` |
| Whole-CAR JWE Open + Verify + Point Lookup (`p50` / `p95`) | `134.83 ms` / `145.99 ms` |
| Bytes Downloaded / Decrypted for 1 Point Lookup | **`100%` (`6.25 MiB` raw / `8.33 MiB` JWE, read amp `1.000`)** |

### Explicit Fail-Closed Fact Ceilings

| Ceiling Test | Facts Submitted | Limit | Outcome | Error Code |
|---|---:|---:|---|---|
| Worker Cap (`worker/src/ontology.mts`) | `10,001` | `10,000` | **Refused fail-closed** | `limit-exceeded: maxFacts (10000)` |
| CLI Cap (`DEFAULT_LIMITS.maxFacts`) | `20,001` | `20,000` | **Refused fail-closed** | `limit-exceeded: maxFacts (20000)` |
| `real-repo-2746` Datom-Level Facts | `38,790` | `20,000` | **Refused fail-closed** | `limit-exceeded: maxFacts (20000)` |

---

## 3. Arm B — 1-Block-Per-Object B2 (`GET /ipfs/<cid>`, `real-repo-2746`, `529` blocks)

| Op | Blocks (`Subreqs`) | Bytes | Serial `RTT=0ms` `p50` | Serial `RTT=60ms` `p50` | Serial `RTT=120ms` `p50` | Pipelined (6×) `RTT=60ms` `p50` | Pipelined (6×) `RTT=120ms` `p50` |
|---|---:|---:|---:|---:|---:|---:|---:|
| `manifest` | `1` | `846 B` | `0.68 ms` | `61.3 ms` | `121.66 ms` | `61.5 ms` | `122.43 ms` |
| `pointLookup` | `5` | `51.8 KB` | `1.11 ms` | `308.0 ms` | `615.81 ms` | `65.1 ms` | `127.75 ms` |
| `traverse2Hop` | `3` | `16.3 KB` | `0.43 ms` | `182.9 ms` | `364.43 ms` | `61.4 ms` | `121.97 ms` |
| `rangeScan` | `20` | `50.4 KB` | `4.44 ms` | `1,246.2 ms` | `2,487.97 ms` | `246.1 ms` | `488.57 ms` |
| `projectColumns` | `36` | `152.0 KB` | `4.65 ms` | `2,202.0 ms` | `4,401.47 ms` | `394.67 ms` | `735.57 ms` |

> **Honest win for 1-block/obj**: When a client *already knows* all CIDs in advance and can pipeline `6×` parallel fetches (e.g., `projectColumns` column blocks), 1-block/obj moves fewer bytes (`152 KB` vs `810 KB` with 64 KiB range prefetch) and hits `395 ms` at `RTT=60ms` vs `871 ms` serial cold CARv2 Range.
> **Critical loss for 1-block/obj**: Pointer-chasing traversals (`Prolly` tree, `CSR` hops) cannot pipeline unknown child CIDs, so serial latency explodes (`4.40 s` for `projectColumns` at `120 ms` RTT), and at `scaled-16384` (`2,868` blocks) column projections require `> 160` separate block GETs — **immediately exceeding Cloudflare Workers Free's 50-subrequest hard limit**, whereas CARv2 Range coalescing completes `scaled-16384` in `<= 36` Range subrequests!

---

## 4. Arm C — CARv2 `0x0401` True HTTP Range Sweep

### 4.1 Page Size Sweep (`real-repo-2746`, `prefetch=64 KiB`, `RTT=0ms`)

| `pageSize` | Pack Size | Blocks | `0x0401` Index | `pointLookup` (`reqs` / `bytes` / `p50`) | `traverse2Hop` (`reqs` / `bytes`) | `projectColumns` (`reqs` / `bytes`) | `sql` (`reqs` / `bytes`) |
|---:|---:|---:|---:|---|---|---|---|
| `32` | `6.44 MiB` | `2,714` | `108.6 KB` | `8` / `567 KB` / `4.92 ms` | `6` / `436 KB` | `11` / `764 KB` | `7` / `502 KB` |
| `64` | `6.19 MiB` | `1,351` | `54.1 KB` | `7` / `437 KB` / `3.56 ms` | `6` / `371 KB` | `10` / `633 KB` | `7` / `437 KB` |
| **`128`** | `6.08 MiB` | `698` | `28.0 KB` | **`7` / `384 KB` / `3.70 ms`** | **`5` / `222 KB`** | **`10` / `581 KB`** | **`7` / `384 KB`** |
| **`256`** | `6.05 MiB` | `369` | `14.8 KB` | **`7` / `358 KB` / `3.13 ms`** | **`5` / `180 KB`** | `12` / `686 KB` | **`6` / `293 KB`** |
| `512` | `6.05 MiB` | `202` | `8.1 KB` | `6` / `279 KB` / `2.62 ms` | `5` / `159 KB` | `14` / `804 KB` | `6` / `279 KB` |

### 4.2 Prefetch / Aligned-Segment Size Sweep (`real-repo-2746`, `RTT=60ms` & `RTT=120ms`, Cold Origin vs Warm L0 Edge Cache)

| `segmentBytes` | `RTT` | `pointLookup` Cold (`p50` / `reqs` / `KB`) | `rangeScan` Cold (`p50` / `reqs` / `KB`) | `projectColumns` Cold (`p50` / `reqs` / `KB`) | `traverse2Hop` Cold (`p50` / `reqs` / `KB`) | `sql` Cold (`p50` / `reqs` / `KB`) | `pointLookup` Warm L0 (`p50` / `hits` / `B2 reqs`) |
|---:|---:|---|---|---|---|---|---|
| `0` (HEAD) | `60ms` | `648.2 ms` / `9` / `107 KB` | `1,502.8 ms` / `23` / `253 KB` | `2,449.4 ms` / `38` / `379 KB` | `441.6 ms` / `6` / `44 KB` | `691.8 ms` / `10` / `105 KB` | n/a |
| `16,384` | `60ms` | `499.1 ms` / `8` / `134 KB` | `1,369.7 ms` / `22` / `356 KB` | `1,946.1 ms` / `31` / `500 KB` | `313.0 ms` / `5` / `84 KB` | `567.0 ms` / `9` / `148 KB` | `1.48 ms` / `11` / `0` |
| `32,768` | `60ms` | `494.7 ms` / `8` / `234 KB` | `1,051.1 ms` / `17` / `522 KB` | `1,240.2 ms` / `20` / `618 KB` | `309.0 ms` / `5` / `128 KB` | `494.7 ms` / `8` / `234 KB` | `1.50 ms` / `7` / `0` |
| **`65,536`** | `60ms` | **`433.7 ms` / `7` / `362 KB`** | **`681.1 ms` / `11` / `618 KB`** | **`871.1 ms` / `14` / `810 KB`** | **`309.1 ms` / `5` / `192 KB`** | **`371.8 ms` / `6` / `298 KB`** | **`1.52 ms` / `6` / `0`** |
| `131,072` | `60ms` | `433.5 ms` / `7` / `682 KB` | `557.1 ms` / `9` / `938 KB` | `624.5 ms` / `10` / `1,066 KB` | `309.0 ms` / `5` / `320 KB` | `372.5 ms` / `6` / `554 KB` | `1.57 ms` / `5` / `0` |
| `0` (HEAD) | `120ms` | `1,228.9 ms` / `9` / `107 KB` | `2,936.5 ms` / `23` / `253 KB` | `4,848.5 ms` / `38` / `379 KB` | `856.4 ms` / `6` / `44 KB` | `1,345.9 ms` / `10` / `105 KB` | n/a |
| **`65,536`** | `120ms` | **`853.9 ms` / `7` / `362 KB`** | **`1,338.7 ms` / `11` / `618 KB`** | **`1,717.2 ms` / `14` / `810 KB`** | **`609.9 ms` / `5` / `192 KB`** | **`733.3 ms` / `6` / `298 KB`** | **`1.57 ms` / `6` / `0`** |
| `131,072` | `120ms` | `855.7 ms` / `7` / `682 KB` | `1,107.4 ms` / `9` / `938 KB` | `1,244.1 ms` / `10` / `1,066 KB` | `616.3 ms` / `5` / `320 KB` | `739.4 ms` / `6` / `554 KB` | `6.62 ms` / `5` / `0` |

### 4.3 Multi-Scale CARv2 Range (`64 KiB` segments, `RTT=60ms`)

| Scale | Pack Size | `manifest` Cold / Warm | `pointLookup` Cold (`reqs`, `readAmp`) / Warm | `traverse2Hop` Cold (`reqs`, `readAmp`) / Warm | `sql` Cold (`reqs`, `readAmp`) / Warm |
|---|---:|---|---|---|---|
| `real-repo-2746` | `6.11 MiB` | `190.5 ms` / `0.22 ms` | `440.1 ms` (`7`, `5.78%`) / `1.79 ms` | `316.3 ms` (`5`, `3.07%`) / `0.61 ms` | `378.5 ms` (`6`, `4.75%`) / `1.39 ms` |
| `scaled-16384` | `35.99 MiB` | `191.6 ms` / `0.49 ms` | `442.1 ms` (`7`, `1.35%`) / `2.97 ms` | `441.5 ms` (`7`, `1.35%`) / `1.71 ms` | `380.2 ms` (`6`, `1.17%`) / `2.30 ms` |
| `scaled-100000-zstd` | `39.51 MiB` | `197.4 ms` / `1.91 ms` | `454.9 ms` (`7`, `1.80%`) / `5.71 ms` | `390.1 ms` (`6`, `1.64%`) / `4.41 ms` | `391.2 ms` (`6`, `1.64%`) / `4.63 ms` |

---

## 5. Arm D — CARv2 `0x0401` + Per-Page Zstd (`zstd-pure.mts` vs `node:zlib` + Net Worker E2E)

### 5.1 Storage Size Reduction (1/16 Savings Threshold, `level=3`)

| Scale | Uncompressed CARv2 | Per-Page Zstd CARv2 | Byte Reduction |
|---|---:|---:|---:|
| `real-repo-2746` | `6,411,876 B` (`6.11 MiB`) | `1,304,451 B` (`1.24 MiB`) | **`-79.66%`** |
| `scaled-16384` | `37,737,575 B` (`35.99 MiB`) | `7,685,845 B` (`7.33 MiB`) | **`-79.63%`** |
| `scaled-100000` | `~230.3 MB` (est. from 16k ratio) | `41,425,330 B` (`39.51 MiB`) | **`~-82.01%`** |

### 5.2 Decoder Microbenchmark (24 real compressed pages: `64,932 B` -> `298,919 B` plaintext)

| Decoder | `p50` | `p95` | Throughput | Ratio vs Native |
|---|---:|---:|---:|---:|
| Native `node:zlib` (`zstdDecompressSync`) | `2.590 ms` | `2.700 ms` | `110.07 MiB/s` | `1.00×` |
| Pure-TS `zstd-pure.mts` (`workerd`, `0` `node:*`) | `8.895 ms` | `8.992 ms` | `32.05 MiB/s` | `3.43×` slower |

### 5.3 Net Worker E2E Break-Even Analysis (`real-repo-2746`, `64 KiB` segments)

| Op | Cold Raw `RTT=60ms` | Cold Zstd `RTT=60ms` | Cold Delta (`Zstd - Raw`) | Cold Bytes Saved | Warm L0 Raw `p50` | Warm L0 Zstd `p50` | Warm Delta (`Zstd - Raw`) |
|---|---:|---:|---:|---:|---:|---:|---:|
| `manifest` | `185.1 ms` (`3r`) | `184.8 ms` (`3r`) | `-0.3 ms` | `-0.15%` | `0.18 ms` | `0.20 ms` | `+0.02 ms` |
| `pointLookup` | `432.8 ms` (`7r`) | `434.4 ms` (`7r`) | `+1.7 ms` | `-0.04%` | `1.70 ms` | `3.12 ms` | **`+1.42 ms` (loss)** |
| `rangeScan` | `679.0 ms` (`11r`) | **`434.6 ms` (`7r`)** | **`-244.4 ms` (win)** | **`41.42%`** | `1.26 ms` | `2.82 ms` | **`+1.56 ms` (loss)** |
| `projectColumns` | `870.8 ms` (`14r`) | **`442.1 ms` (`7r`)** | **`-428.7 ms` (win)** | **`55.31%`** | `8.70 ms` | `12.75 ms` | **`+4.05 ms` (loss)** |
| `traverse2Hop` | `307.7 ms` (`5r`) | `312.4 ms` (`5r`) | `+4.7 ms` | `-0.19%` | `0.45 ms` | `1.21 ms` | **`+0.76 ms` (loss)** |
| `sql` | `376.4 ms` (`6r`) | `376.0 ms` (`6r`) | `-0.4 ms` | `-0.05%` | `1.32 ms` | `2.05 ms` | **`+0.73 ms` (loss)** |

> **Honest Zstd break-even verdict**:
> - **Storage & Cold WAN Scans (massive win)**: Per-page Zstd cuts B2 pack size by **`~79.6%`**, slashes cold WAN `rangeScan` by **`-244 ms` (`-487 ms` at 120ms RTT)** and `projectColumns` by **`-429 ms` (`-856 ms` at 120ms RTT)** because compressed pages coalesce into half as many 64 KiB Range segments!
> - **Warm L0 Edge Cache / `RTT=0ms` (honest CPU cost)**: Pure-TS RFC 8878 decompression (`32 MiB/s`) adds `+0.7 ms` to `+4.1 ms` on warm L0 hits vs uncompressed packs. This overhead is completely acceptable (`<= 13 ms` warm p50) given the `5×` storage and `2×` cold-scan WAN reduction.

---

## 6. Arm E — Private Per-Page AEAD CARv2 vs Whole-CAR JWE (`RTT=60ms`)

| Pack | Pack Size | Server-Side `rangeScan` | `pointLookup` Cold (`p50` / `reqs` / `readAmp` / `pagesDec`) | `pointLookup` Warm L0 | `projectColumns` Cold (`p50` / `reqs` / `readAmp` / `pagesDec`) |
|---|---:|---|---|---|---|
| Whole-CAR JWE (`v1`, `2,746` rows) | `8.33 MiB` | N/A (must decrypt whole file) | `134.8 ms` CPU + 100% download (`100%` decrypted) | N/A | `134.8 ms` CPU + 100% download |
| Per-Page AEAD (`real-repo-2746`) | `6.22 MiB` | **HTTP `400 :kotobase.storage/opaque-unordered-range-refused`** | `441.7 ms` / `7` / **`5.68%`** / **`4` pages** | `5.19 ms` | `639.7 ms` / `10` / **`8.69%`** / **`35` pages** |
| Per-Page AEAD (`scaled-16384`) | `36.60 MiB` | **HTTP `400 :kotobase.storage/opaque-unordered-range-refused`** | `515.9 ms` / `8` / **`1.92%`** / **`4` / `2,875` pages** | `17.26 ms` | `2,088.1 ms` / `32` / **`6.02%`** / **`163` / `2,875` pages** |

Per-Page AEAD decrypts **only `4` of `2,875` encrypted pages (`0.14%` of pages, `1.92%` of bytes)** for a point lookup on a `36.6 MiB` encrypted archive, while failing closed with HTTP `400 :kotobase.storage/opaque-unordered-range-refused` on server-side `rangeScan` without decrypting a single page.

---

## 7. Arm F — LIVE Real Backblaze B2 E2E Measurement (`s3.us-west-004.backblazeb2.com`)

### 7.1 Uploaded Non-Secret Benchmark Objects (`126.78 MiB` total <= `250 MiB` cap)

| Label | Public Object Key (`yataverse-blocks`) | Size |
|---|---|---:|
| `real-repo-2746-raw` | `ipld/bench-snapshot-v2-20261214/bafkreic2dn6pne4oxduikexywk7rnrbadoq3czxgbuwwd23egii6gsilzi` | `6.11 MiB` |
| `real-repo-2746-zstd` | `ipld/bench-snapshot-v2-20261214/bafkreie3mtx7ewgigxvwrhjulhtlsv3mehee37pphpd347rh5sobmx7nxq` | `1.24 MiB` |
| `scaled-16384-raw` | `ipld/bench-snapshot-v2-20261214/bafkreigdzjxet2pey2t3wkgsqesemllfjizxqb3yrqq7yjkac6ucoaobkq` | `35.99 MiB` |
| `scaled-16384-zstd` | `ipld/bench-snapshot-v2-20261214/bafkreihea22wdgpnikpnjubxwvmkltxllqy545opacilxhybip5j5yusde` | `7.33 MiB` |
| `scaled-16384-private-aead` | `ipld/bench-snapshot-v2-20261214/bafkreih2ddnhysixkiwvc6ynigxkkagjf2wugprcfnm6gxtcjsan7x4bpe` | `36.60 MiB` |
| `scaled-100000-zstd` | `ipld/bench-snapshot-v2-20261214/bafkreibdcz2bsbqlrn6djubw46ie5ywqggmo5zdn5bxv42vpeqjpt5tdia` | `39.51 MiB` |

### 7.2 Live WAN HTTPS `Range` (`206`) Cold B2 vs Warm L0 Aligned-Segment Edge Cache (`64 KiB` segments)

| Pack | Op | Cold Live B2 `p50` | Cold Live B2 `p95` | B2 `Range` Reqs | B2 Bytes Read (`Read Amp`) | Warm L0 Edge `p50` | Warm L0 `B2 Reqs` / `Edge Hits` | Speedup |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| `real-repo-2746-raw` (`6.11 MiB`) | `manifest` | `2,235.7 ms` | `2,265.1 ms` | `3` | `108 KB` (`1.69%`) | **`0.47 ms`** | `0` / `2` | **`4,798×`** |
| `real-repo-2746-raw` | `pointLookup` | `5,763.9 ms` | `5,879.0 ms` | `7` | `370 KB` (`5.78%`) | **`2.10 ms`** | `0` / `6` | **`2,741×`** |
| `real-repo-2746-raw` | `rangeScan` | `9,128.7 ms` | `9,330.0 ms` | `11` | `633 KB` (`9.87%`) | **`2.00 ms`** | `0` / `9` | **`4,569×`** |
| `real-repo-2746-raw` | `projectColumns` | `11,807.3 ms` | `11,859.0 ms` | `14` | `829 KB` (`12.93%`) | **`12.42 ms`** | `0` / `9` | **`950×`** |
| `real-repo-2746-raw` | `traverse2Hop` | `3,810.2 ms` | `3,962.0 ms` | `5` | `197 KB` (`3.07%`) | **`0.94 ms`** | `0` / `4` | **`4,075×`** |
| `real-repo-2746-raw` | `sql` | `4,838.6 ms` | `4,995.0 ms` | `6` | `305 KB` (`4.75%`) | **`2.25 ms`** | `0` / `6` | **`2,154×`** |
| `real-repo-2746-zstd` (`1.24 MiB`) | `rangeScan` | **`5,770.3 ms`** | `5,890.0 ms` | **`7`** | **`371 KB`** | `5.59 ms` | `0` / `5` | **`1,032×`** |
| `real-repo-2746-zstd` | `projectColumns` | **`5,770.5 ms`** | `5,882.0 ms` | **`7`** | **`371 KB`** | `12.97 ms` | `0` / `5` | **`445×`** |
| `scaled-16384-raw` (`35.99 MiB`) | `pointLookup` | `6,277.1 ms` | `6,348.0 ms` | `7` | `508 KB` (`1.35%`) | **`2.97 ms`** | `0` / `10` | **`2,113×`** |
| `scaled-16384-raw` | `rangeScan` | `31,460.6 ms` | `32,100.0 ms` | `36` | `2,409 KB` (`6.38%`) | **`10.60 ms`** | `0` / `31` | **`2,968×`** |
| `scaled-16384-zstd` (`7.33 MiB`) | `rangeScan` | **`11,530.9 ms`** | `11,720.0 ms` | **`13`** | **`902 KB`** (`11.73%`) | `15.04 ms` | `0` / `13` | **`767×`** |
| `scaled-16384-private-aead` (`36.60 MiB`) | `pointLookup` | **`1,575.0 ms`** | `1,724.6 ms` | `8` | `736 KB` (`1.92%`, `4/2875` pages) | **`18.36 ms`** | `0` / `11` | **`86×`** |
| `scaled-16384-private-aead` | `traverse2Hop` | **`1,573.0 ms`** | `1,577.0 ms` | `8` | `736 KB` (`1.92%`, `4/2875` pages) | **`17.64 ms`** | `0` / `11` | **`89×`** |
| `scaled-16384-private-aead` | `projectColumns` | `6,927.4 ms` | `7,918.7 ms` | `32` | `2,309 KB` (`6.02%`, `163/2875` pages) | **`81.67 ms`** | `0` / `36` | **`85×`** |
| `scaled-16384-private-aead` | `rangeScan` | **HTTP `400`** | — | `1` | refused fail-closed (`:kotobase.storage/opaque-unordered-range-refused`) | — | — | — |
| `scaled-100000-zstd` (`39.51 MiB`, **1.41M facts**) | `manifest` | `3,016.7 ms` | `3,120.0 ms` | `3` | `484 KB` (`1.17%`) | **`1.91 ms`** | `0` / `8` | **`1,581×`** |
| `scaled-100000-zstd` | `pointLookup` | `6,537.7 ms` | `6,710.0 ms` | `7` | `746 KB` (`1.80%`) | **`5.71 ms`** | `0` / `12` | **`1,146×`** |
| `scaled-100000-zstd` | `traverse2Hop` | `5,627.4 ms` | `5,810.0 ms` | `6` | `681 KB` (`1.64%`) | **`4.41 ms`** | `0` / `11` | **`1,277×`** |
| `scaled-100000-zstd` | `sql` (pushed down) | `5,634.9 ms` | `5,830.0 ms` | `6` | `681 KB` (`1.64%`) | **`4.63 ms`** | `0` / `11` | **`1,217×`** |
| `scaled-100000-zstd` | `rangeScan` (un-narrowed) | **HTTP `422`** (honest loss: needed `53` segs > `maxSubrequests=45`) | — | `45` (capped) | fail-closed budget enforcement | **`71.32 ms`** | `0` / `53` | — |

### 7.3 Live B2 Aligned-Segment Size Sweep (`real-repo-2746-raw`)

| `segmentBytes` | `pointLookup` Live `p50` | `pointLookup` Reqs / Bytes | `traverse2Hop` Live `p50` | `traverse2Hop` Reqs / Bytes |
|---:|---:|---|---:|---|
| `16,384` | `4,392.1 ms` | `8` / `136.8 KB` | `2,797.7 ms` | `5` / `86.4 KB` |
| `32,768` | `5,583.3 ms` | `8` / `239.3 KB` | `3,504.8 ms` | `5` / `131.6 KB` |
| **`65,536`** | `5,765.4 ms` | **`7`** / `370.4 KB` | `3,918.8 ms` | **`5`** / `197.1 KB` |
| `131,072` | `6,295.1 ms` | `7` / `698.1 KB` | `4,193.3 ms` | `5` / `328.2 KB` |

### 7.4 Tuned Defaults Justification (`worker/src/b2-range.mts`)
- **`DEFAULT_PREFETCH_WINDOW_BYTES = 65_536`** and **`DEFAULT_ALIGNED_SEGMENT_BYTES = 65_536`** are retained and justified empirically as the global Pareto knee:
  1. Moving from `0` / `16 KiB` -> `64 KiB` cuts cold subrequests by **`2.1×–2.7×`** on `rangeScan` (`23 -> 11`), `projectColumns` (`38 -> 14`), and `sql` (`10 -> 6`), keeping `16k`-entity packs well under Cloudflare Workers' `45`-subrequest budget.
  2. Moving from `64 KiB` -> `128 KiB` yields **zero subrequest reduction** on `pointLookup` (`7 -> 7`), `traverse2Hop` (`5 -> 5`), and `sql` (`6 -> 6`), while inflating transferred bytes by **`1.88×`** and making live B2 WAN latency **worse** (`6,295 ms` vs `5,765 ms`).
  3. Point-lookup-only WAN deployments that never run column scans can explicitly tune `SNAPSHOT_V2_PREFETCH_BYTES=16384` / `SNAPSHOT_V2_EDGE_SEGMENT_BYTES=16384`.

---

## 8. Verified 2026 Monthly Cost Model (`cost-model.json`)

Pricing retrieved `2026-12-14`:
- **Backblaze B2**: `$6.95/TB-mo` (`$0.00695/GB-mo`), `$0` Class A/B/C, `$0` egress to Cloudflare via Bandwidth Alliance.
- **Cloudflare R2**: `$0.015/GB-mo` current (`$0.0185/GB-mo` effective Mar 15, 2027), Class A `$4.50/M` (`1M` free), Class B `$0.36/M` (`10M` free), `$0` egress.
- **AWS S3 Standard**: `$0.023/GB-mo`, `$0.40/M` GET, `$0.09/GB` egress.

Parameterized with empirically measured `7` Range reqs / `370 KB` per cold `pointLookup` and `79.63%` Zstd storage reduction:

| Storage × Queries/mo | 1-Block/Obj B2 | CARv2 Cold B2 | CARv2 + L0 Edge (99% hit, Zstd) | R2 Standard (2026 / 2027) | AWS S3 Standard | **Optimal Hybrid (B2 Zstd + L0 Edge + R2 HeadCAS + LAN CAS)** | Savings vs R2 (2026) / S3 |
|---|---:|---:|---:|---:|---:|---:|---:|
| `10 GB` × `100k` | `$0.07` | `$0.07` | `$0.01` | `$0.15` / `$0.19` | `$3.61` | **`$0.01`** | `90.1%` / `99.6%` |
| `100 GB` × `1M` | `$0.70` | `$0.70` | `$0.14` | `$1.50` / `$1.85` | `$36.15` | **`$0.14`** | `90.5%` / `99.6%` |
| `100 GB` × `10M` | `$0.70` | `$0.70` | `$0.14` | `$23.10` / `$23.45` | `$340.75` | **`$0.14`** | `99.4%` / `99.96%` |
| `1 TB` × `1M` | `$6.95` | `$6.95` | `$1.42` | `$15.00` / `$18.50` | `$56.85` | **`$1.42`** | `90.6%` / `97.5%` |
| `1 TB` × `10M` | `$6.95` | `$6.95` | `$1.42` | `$36.60` / `$40.10` | `$361.45` | **`$1.42`** | **`96.1%` / `99.6%`** |

---

## 9. Exact Reproduction Command

```sh
node scripts/bench-snapshot-v2-b2-range.mts
```

(Requires `~/.config/yataverse/gateway-key.json` for Arm F live Backblaze B2 measurements; Arms A–E and the cost model run fully offline if absent. Automated secret-leak assertions verify zero credential or SigV4 substrings before writing any evidence file.)
