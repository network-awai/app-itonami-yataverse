# `yataverse.com` Worker: Backblaze B2 HTTP Range & `snapshot/v2` Delivery (`AWAI-4435`)

This document specifies the Backblaze B2 HTTP `Range` (`206 Partial Content`) pass-through layer and `yataverse.ontology.snapshot/v2` delivery routes wired into the `yataverse.com` Cloudflare Worker (`worker/src/b2-range.mts`, `worker/src/snapshot-v2.mts`, and `worker/src/index.mts`).

## Overview

`snapshot/v1` materializes a whole multi-block DAG-CBOR snapshot (or whole-CAR JWE envelope) in Worker memory, imposing hard ceilings of `10,000` facts and `8 MiB` per snapshot.

`snapshot/v2` stores an intact, indexed CARv2 (`0x0401` `MultihashIndexSorted`) archive under Backblaze B2 and serves manifests, point lookups, range scans, column projections, 2-hop CSR traversals, Per-Page AEAD private queries, and read-only SQL queries **lazily over signed B2 HTTP `Range` subrequests**, reading only touched blocks and decrypting only touched pages.

All existing `snapshot/v1` (`/ontology/v1/*`, `/ontology/*`), `/ipfs/<cid>` (including RFC 9110 `Range`), and `/awai-drive/v1/packs/<sha256>` routes remain backward-compatible and untouched.

## Delivery Routes

| Method & Path | Purpose | Auth | B2 Key Prefix |
| --- | --- | --- | --- |
| `PUT /ontology/v2/packs/<packCid>` | Verify and store a public CARv2 `0x0401` `snapshot/v2` pack; returns signed Ed25519 receipt (`201`) | Write token (`WRITE_TOKEN_SHA256`), CACAO, OAuth (`api:ontologies-write`), or x402 | `<B2_PREFIX>snapshot-v2-packs/<packCid>` |
| `PUT /ontology/v2/private-packs/<packCid>` | Verify and store a Per-Page AEAD (`AES-256-GCM`) CARv2 `snapshot/v2` pack; returns signed Ed25519 receipt (`201`) | Write token, CACAO, OAuth (`api:ontologies-write`), or x402 | `<B2_PREFIX>snapshot-v2-private-packs/<packCid>` |
| `GET\|HEAD /ontology/v2/manifest/<packCid>` | Read ONLY CARv2 header, `0x0401` index, and manifest via B2 `Range` | Public (`READ_DENY_CIDS` enforced) | `<B2_PREFIX>snapshot-v2-packs/<packCid>` |
| `POST /ontology/v2/query/<packCid>` | Lazy public query (`pointLookup`, `rangeScan`, `projectColumns`, `traverse2Hop`) via B2 `Range` | Public (`READ_DENY_CIDS` enforced) | `<B2_PREFIX>snapshot-v2-packs/<packCid>` |
| `POST /ontology/v2/private-query/<packCid>` | Lazy Per-Page AEAD query (`pointLookup`, `projectColumns`, `traverse2Hop`) decrypting ONLY touched pages via B2 `Range` | Bearer reader grant (`FOUNDRY_PRIVATE_SNAPSHOT_V2` + `FOUNDRY_PRIVATE_SNAPSHOT_V2_KEYS` or OAuth JWT) | `<B2_PREFIX>snapshot-v2-private-packs/<packCid>` |
| `POST /ontology/v2/sql/<packCid>` | Read-only SQL via `openSnapshotV2SqlTables` + `executeSql` over B2 `Range` | Public (`READ_DENY_CIDS` enforced) | `<B2_PREFIX>snapshot-v2-packs/<packCid>` |

### `<packCid>` Contract

- `<packCid>` MUST be a canonical lowercase base32 CIDv1 with multicodec `raw` (`0x55`) and multihash `sha2-256` (`0x12`, 32 bytes) matching the exact SHA-256 of the CARv2 archive bytes.
- CIDv0 strings or non-raw CIDs are rejected fail-closed with HTTP `400`.

### `PUT` Validation & Storage Receipts

Before anything is written to B2 on `PUT /ontology/v2/packs/<packCid>` or `PUT /ontology/v2/private-packs/<packCid>`:

1. `Content-Type` must be `application/vnd.ipld.car` (`415` otherwise).
2. `READ_DENY_CIDS` is checked on `<packCid>` (`451` / `503` if invalid).
3. Write authentication and rate limits (`admitWriteRequest`, `admitWriteBytes`) are enforced.
4. Archive size is capped at `SNAPSHOT_V2_MAX_PACK_BYTES` (default `32 MiB`, `413` otherwise).
5. `rawCid(body)` must equal `<packCid>` (`400` otherwise).
6. Full CARv2 `0x0401` verification runs across the entire payload:
   - Requires a `MultihashIndexSorted` (`0x0401`) index covering every block.
   - Rejects CIDv0 frames (`:car/cidv0-rejected`) and verifies every block's CIDv1 SHA-256 digest (`:block/cid-mismatch`).
   - Validates the public manifest via `openSnapshotV2` (requiring `encryption.mode === 'none'`) or private manifest + `privateDirectory` via `openPrivateSnapshotServerView` (requiring `per-page-aead-aes-256-gcm`, `convergentForbidden: true`, `nonceBits: 96`, `comparator: ':opaque-unordered'`).
   - Enforces `READ_DENY_CIDS` across every block CID in the pack (and every `plaintextCid`/`cipherCid` in private directories), failing closed with HTTP `451` before any B2 write.
7. After `PUT`, the Worker confirms durability via `HEAD` (checking `Content-Length`) plus a `Range: bytes=0-50` header readback, then issues a signed Ed25519 storage receipt (`receipt` + `receiptCid`).

## Gateway B2 Key Constraints (`test/gateway-key.test.mts`)

All `snapshot/v2` B2 operations live strictly inside `function b2(env, deps)` in `worker/src/index.mts` and preserve the gateway's least-privilege B2 key invariants:

- `signV4(` appears **only once** in `worker/src/index.mts`, inside `b2(env, deps)`.
- Only `HEAD`, `GET` (with signed `range: bytes=start-end` header), and `PUT` methods are used.
- Every object key stays strictly under `<B2_PREFIX>` (`ipld/snapshot-v2-packs/<packCid>` and `ipld/snapshot-v2-private-packs/<packCid>`).
- Zero query strings (`?versionId=...`, `?list-type=2`, etc.) and zero Object Lock / copy headers (`x-amz-object-lock-*`, `x-amz-copy-source`).

## Coalescing `B2RangeReader` & Fail-Closed Bounds (`worker/src/b2-range.mts`)

`B2RangeReader` implements `AsyncRangeReader` (`size`, `readRange(offset, length)`) with single-request scoping:

- **Size discovery**: When `prefetchWindowBytes > 0` (default `65536`), an initial `Range: bytes=0-(prefetch-1)` probe simultaneously learns `totalPackBytes` from `Content-Range: bytes 0-END/TOTAL` and caches the leading CARv2 header + CARv1 root header in 1 subrequest. When `prefetchWindowBytes === 0`, `HEAD` (`Content-Length`) is used.
- **Read-ahead coalescing**: Adjacent CARv2 block reads hit an in-request bounded LRU segment cache (`maxCachedSegments = 64`, `maxCachedBytes = 4 MiB`), minimizing B2 subrequests on Cloudflare Workers.
- **Environment controls (clamped fail-closed)**:
  - `SNAPSHOT_V2_PREFETCH_BYTES`: default `65536` (64 KiB), clamped to `[0, 524288]` (non-finite values clamp to `0`).
  - `SNAPSHOT_V2_MAX_SUBREQUESTS`: default `40`, clamped to `[1, 45]` (stays inside CF Workers subrequest budget).
  - `SNAPSHOT_V2_MAX_BYTES_READ`: default `16 MiB`, clamped to `[64 KiB, 32 MiB]`.
  - `SNAPSHOT_V2_MAX_PACK_BYTES`: default `32 MiB` for `PUT` ingest.
- **Fail-closed response checks**: Any non-`206` status (e.g. `200`), missing/malformed `Content-Range`, mismatched byte bounds or total size, truncated response, or oversized response fails closed with HTTP `502`. Budget overruns fail closed with HTTP `422`.

## Private Snapshot v2 Auth & `:opaque-unordered` Enforcement

- `FOUNDRY_PRIVATE_SNAPSHOT_V2`: JSON object mapping `<packCid>` to either an array of reader grants or `{ keyId?, readers: [...] }`. Each grant carries `tokenSha256` (64-hex SHA-256 of a reader Bearer token, verified with `crypto.timingSafeEqual`) and/or `{ subject, clientId }` (verified via `FOUNDRY_OAUTH_JWKS` JWT).
- `FOUNDRY_PRIVATE_SNAPSHOT_V2_KEYS`: JSON object mapping `<packCid>` (or `<keyId>`) to a 32-byte AES-256-GCM key (64-hex, base64url, or base64). Keys are never returned in responses or logs.
- **Server-side range refusal**: Calling `POST /ontology/v2/private-query/<packCid>` with `{ "op": "rangeScan", ... }` on an encrypted `:opaque-unordered` pack ALWAYS fails closed with HTTP `400` and error `:kotobase.storage/opaque-unordered-range-refused` without decrypting any pages.
- **Dual integrity**: Every decrypted page checks both the 128-bit AES-256-GCM tag (bound to canonical `yataverse.snapshot-v2.page-aad/v1` AAD) and `verifyBlock(plaintextCid, plaintext)`. Any bit flip or wrong key fails closed with HTTP `502`.

## Telemetry Headers

Every `manifest`, `query`, `private-query`, and `sql` response emits B2 Range telemetry headers (and mirrors them in the JSON `telemetry` object):

- `Yataverse-B2-Range-Requests`: number of B2 `GET Range` subrequests executed for this request.
- `Yataverse-B2-Bytes-Read`: total bytes transferred from B2 over `Range` responses.
- `Yataverse-Pack-Total-Bytes`: total byte length of the CARv2 pack in B2.

## `snapshot/v1` vs `snapshot/v2`

| Dimension | `snapshot/v1` (`/ontology/v1/*`) | `snapshot/v2` (`/ontology/v2/*`) |
| --- | --- | --- |
| Transport layout | Multi-block DAG-CBOR (or whole-CAR JWE) read eagerly | Single CARv2 `0x0401` pack read lazily via B2 `Range` (`206`) |
| Fact / size ceiling | `10,000` facts / `8 MiB` | `> 25,000` facts / `32 MiB` ingest (`100,000` SQL scan rows, `16 MiB` per-request Range budget) |
| Point lookup I/O | Full snapshot load | `< 15%` of pack bytes (header + index + root-to-leaf Prolly path) |
| Private encryption | Whole-CAR JWE (decrypts entire snapshot) | Per-Page AES-256-GCM AEAD (decrypts only touched pages; refuses server-side `rangeScan` with `400`) |
| SQL pushdown | Full in-memory snapshot tables | Column DAG zone-map + column projection + Paged CSR link tables over B2 `Range` |
