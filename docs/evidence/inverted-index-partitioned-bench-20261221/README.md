# Partitioned inverted index benchmark (955 shards, AWAI-4614 / AWAI-4502)

- Measured at: 2026-12-21T10:57:21.555Z (UTC, from Tokyo, macOS host)
- Target: `POST https://yataverse.com/ontology/v2/index-lookup/bafkreidk7mkwhtkmhrj7w7o3iug6usglwcpor2a4lwi7y4krhejj3yvmbm`
- Root pack: `bafkreidk7mkwhtkmhrj7w7o3iug6usglwcpor2a4lwi7y4krhejj3yvmbm` (partitionCount 16 in live responses; the 955-shard / 37,246,599 scanned-row figures are the AWAI-4502 corpus counts from the brief, not re-measured here)
- Requests in this run: 130 (reps per positive case: 5)
- results.jsonl SHA-256: `6626c33e0895e56c58db15767aa7cf35f992e6bdc1bf35abc7630bb8f00669ef`

## Reproduction

```console
node scripts/bench-inverted-index-partitioned.mts
```

Re-running writes fresh measurements to `docs/evidence/inverted-index-partitioned-bench-20261221/` and replaces the listed timings and hash. Numbers in the committed JSONL are the values measured in this run.

## Method and limits

- Read-only POST lookups against the live service. No writes, no deploys, no DNS changes.
- Latency is client wall-clock time from request start to full-body receipt, measured in Node fetch on this host. `serverElapsedMs` is the service-reported `telemetry.elapsedMs` when present.
- `rangeRequests` counts B2 Range reads reported by the service telemetry. Zero with positive `edgeCacheHits` means the response was served from the aligned-segment edge cache, not that no bytes exist in B2.
- `cfCacheStatus` is reported when Cloudflare emits it. POST responses are not stored by the shared HTTP cache, so a 200 with `rangeRequests: 0` reflects the Worker-level edge segment cache.
- Keys labelled synthetic are generated with the deterministic formula used by `test/inverted-index-partitioned.test.mts`. Their match counts are reported as returned; absent synthetic keys return zero matches.
- Negative cases run once each. A 422 status, when returned, is reported in the table as returned.

## Results (client latency, ms)

| case | n | min | p50 | p95 | max | http |
| --- | --- | --- | --- | --- | --- | --- |
| single:lei:9845009866e57e99d910 | 5 | 48.704 | 188.241 | 195.718 | 195.718 | 200 |
| single:lei:21380076yxf6kfrjmp45 | 5 | 64.278 | 76.454 | 2095.928 | 2095.928 | 200 |
| single:lei:529900T8BM49AURSDO55 | 5 | 57.366 | 74.623 | 1153.108 | 1153.108 | 200 |
| single:jcn:1000012160153 | 5 | 52.459 | 68.114 | 209.804 | 209.804 | 200 |
| single:jcn:1180301018771 | 5 | 57.429 | 145.121 | 1428.948 | 1428.948 | 200 |
| single:jcn:7010401045660 | 5 | 55.164 | 80.293 | 1781.164 | 1781.164 | 200 |
| single:jcn:9130001018995 | 5 | 48.459 | 53.465 | 475.361 | 475.361 | 200 |
| single:jcn:7010001008844 | 5 | 40.177 | 171.016 | 582.287 | 582.287 | 200 |
| single:sanction:SDN-777 | 5 | 44.904 | 52.847 | 541.666 | 541.666 | 200 |
| single:sanction:SDN-42 | 5 | 46.484 | 54.279 | 1533.63 | 1533.63 | 200 |
| single:sanction:ofac-sdn:36 | 5 | 42.749 | 48.004 | 180.736 | 180.736 | 200 |
| single:tok:toyota | 5 | 55.906 | 165.612 | 2006.427 | 2006.427 | 200 |
| single:asn:15169 | 5 | 55.057 | 172.436 | 1878.128 | 1878.128 | 200 |
| single:cikp:placeholder-absent | 5 | 49.38 | 167.821 | 903.812 | 903.812 | 200 |
| single:synthetic-fixture-key | 5 | 45.8 | 59.438 | 1319.609 | 1319.609 | 200 |
| batch:4-known | 5 | 82.271 | 84.717 | 287.216 | 287.216 | 200 |
| batch:16-mixed | 5 | 244.818 | 274.424 | 1162.124 | 1162.124 | 200 |
| batch:32-mixed | 5 | 442.4 | 561.021 | 2313.981 | 2313.981 | 200 |
| batch:32-synthetic | 5 | 600.91 | 623.95 | 3660.588 | 3660.588 | 200 |
| prefix:lei:limit-5 | 5 | 37.708 | 61.517 | 211.272 | 211.272 | 200 |
| prefix:lei:limit-20 | 5 | 39.913 | 50.437 | 168.552 | 168.552 | 200 |
| prefix:lei:limit-100 | 5 | 77.655 | 171.556 | 1421.381 | 1421.381 | 200 |
| prefix:jcn:limit-20 | 5 | 39.854 | 43.11 | 167.974 | 167.974 | 200 |
| prefix:tok:limit-20 | 5 | 32.199 | 40.363 | 180.741 | 180.741 | 200 |
| negative:absent-key | 1 | 1311.12 | 1311.12 | 1311.12 | 1311.12 | 200 |
| negative:empty-keys | 1 | 16.248 | 16.248 | 16.248 | 16.248 | 400 |
| negative:missing-keys-and-prefix | 1 | 16.294 | 16.294 | 16.294 | 16.294 | 400 |
| negative:keys-and-prefix | 1 | 169.519 | 169.519 | 169.519 | 169.519 | 400 |
| negative:limit-zero | 1 | 14.266 | 14.266 | 14.266 | 14.266 | 400 |
| negative:limit-over-max | 1 | 16.142 | 16.142 | 16.142 | 16.142 | 400 |
| negative:oversized-batch-129 | 1 | 16.126 | 16.126 | 16.126 | 16.126 | 400 |
| negative:malformed-json | 1 | 18.125 | 18.125 | 18.125 | 18.125 | 400 |
| negative:invalid-pack-cid | 1 | 16.629 | 16.629 | 16.629 | 16.629 | 400 |
| negative:get-method | 1 | 17.993 | 17.993 | 17.993 | 17.993 | 405 |

## Notes

- Per-request rows, including partitionsQueried, rangeRequests, edgeCacheHits, and HTTP status for every request, are in `results.jsonl`.
- This benchmark exercises the partitioned root route only. The multi-partition fan-out route (`POST /ontology/v2/index-lookup` without a pack CID) accepts at most 8 packs per request and is outside this measurement.
