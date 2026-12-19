# ADR: Palantir OSDK-First Auto-Pack, Tiered Compaction & Partitioned Inverted Index Control Plane

- **Status**: Proposed (`2026-12-16`)
- **Linear / Orca**: `AWAI-4499` / `item:1206`
- **Repository**: `network-awai/app-itonami-yataverse`
- **Builds on**: [`ADR-yataverse-write-persistence-maturity.md`](./ADR-yataverse-write-persistence-maturity.md) (`B2EdgeCompactionCoordinator`, `b2-conditional-cas`, `K <= 16`)
- **Modules**:
  - `ontology/yataverse-plane/ontology.mts` (`@osdk/maker`, the Otehon): `AsshukuHoshin`, `AsshukuJikko`, `TenchiSakuinBunkatsu`, 4 links, 4 actions
  - `ontology/yataverse-plane/confirmation-policy.mts`: ConfirmationPolicy entries for the 4 actions
  - `ontology/yataverse-plane/pack-compaction.kotoba`: `kotoba/oac/v1` parity module
  - `src/snapshot-v2/osdk-compaction-controller.mts`: runtime-neutral controller (0 `node:*` imports)
  - `worker/src/snapshot-v2.mts`: `POST /ontology/v2/compaction/evaluate`, `POST /ontology/v2/compaction/execute`, `POST /ontology/v2/index-lookup`
  - `test/snapshot-v2/osdk-autopack-compaction.test.mts`

## 1. Context

`B2EdgeCompactionCoordinator` can already compact `basePack + K` delta packs (`K <= 16`) into one
Per-Page Zstd CARv2 base pack and swap the branch head with Backblaze B2 conditional writes. What was
missing is the control plane: who decides when to compact, under which limits, how the decision and
its outcome are recorded, and how an inverted index that outgrows one pack is split and queried.
Those rules lived in code constants only, so neither the OSDK ontology nor the Worker could see them.

## 2. Decision

### 2.1 The Palantir OSDK ontology is the source of truth

The policy, job and partition records are ontology object types defined with `@osdk/maker` in
`ontology/yataverse-plane/ontology.mts`, named in the same Japanese romaji convention as
`KirokuDanmen` / `HozenKisei` / `KakuninHoshin`:

| Object type | Meaning | Key invariants |
| --- | --- | --- |
| `AsshukuHoshin` | Auto-pack and tiered compaction policy | `storageBackend = "backblaze-b2"`, `1 <= maxDeltaChainK <= 16`, `65,536 <= maxPackBytes <= 16,777,216`, `groupCommitMaxBatch ∈ {1, 16, 64, 256}`, `singleZstdFrameRequired = true`, `l0EdgeCacheBytes = 65,536`, `65,536 <= indexPartitionMaxBytes <= 15,204,352` (default 12,582,912) |
| `AsshukuJikko` | Compaction job and receipt | `casStatus ∈ {validated, committed, cas-conflict, rejected}`, `jikkoMode ∈ {validate-only, validate-and-execute}`, `b2BackedOnly = true`, `r2Used = false`, `fullTextBytesHeld = 0`, `piiExcluded = true` |
| `TenchiSakuinBunkatsu` | Partitioned inverted index shard descriptor | `maxRangeReads <= 2`, `kenshoStatus ∈ {verified, stale, failed}` |

Links (all foreign-key, one -> many): `hoshin-jikko` (`AsshukuHoshin` -> `AsshukuJikko` via
`hoshinId`), `danmen-asshuku` (`KirokuDanmen` -> `AsshukuJikko` via `danmenId`), `hoshin-sakuin`
(`AsshukuHoshin` -> `TenchiSakuinBunkatsu` via `hoshinId`) and `hoshin-kisei` (`HozenKisei` ->
`AsshukuHoshin` via `AsshukuHoshin.kiseiId`). Existing object types keep their properties unchanged;
the retention link is carried by the new `kiseiId` property on `AsshukuHoshin`.

Actions: `toroku-asshuku-hoshin`, `koushin-asshuku-hoshin`, `jikko-asshuku-pack`,
`toroku-tenchi-sakuin-bunkatsu`. ConfirmationPolicy (deterministic, from reversibility, impact
scope, egress and personal data): all four are reversible with no egress and no personal data;
`koushin-asshuku-hoshin` has workspace impact (`modal`), the others are single-record (`1-click`).

`pnpm run osdk:all:yataverse-plane` regenerates `ontology.json`, `yataverse-model.json`,
`wire-metadata.json` and `osdk/generated/yataverse-plane/`. The `.kotoba` module
`ontology/yataverse-plane/pack-compaction.kotoba` declares the same types, links and actions in
`kotoba/oac/v1`; the test projects it with `projectOacToSnapshotV2` and requires it to match the
compiled model property-for-property, link-for-link and parameter-for-parameter.

### 2.2 `VALIDATE_ONLY -> VALIDATE_AND_EXECUTE`

- `evaluateCompactionPlan(policy, branchHead)` is `VALIDATE_ONLY`: it validates the policy, compares
  the delta chain length with `maxDeltaChainK` and the uncompacted delta bytes with `maxPackBytes`,
  attaches the `jikko-asshuku-pack` ConfirmationPolicy decision and returns a proposed
  `AsshukuJikko` (`jikkoMode: "validate-only"`). It reads and writes nothing.
- `executeOsdkCompaction(policy, coordinator, params)` is `VALIDATE_AND_EXECUTE`: it re-validates the
  policy, requires the branch head commit to equal `expectedHeadCid` (otherwise `casStatus:
  "cas-conflict"`, reason `:store/head-cas-conflict`), optionally requires the head's schema CID to
  equal the caller's model, runs `B2EdgeCompactionCoordinator.compactBranch`, and maps a lost
  conditional write during the swap to `cas-conflict` too. The receipt is a typed `AsshukuJikko`.
- Policies with `kokaStatus` other than `active` are rejected by both steps.

### 2.3 Storage invariants

- Backblaze B2 only: packs on `snapshot-v2-packs/<packCid>`, branch heads on `snapshot-v2-heads/`
  through `b2-conditional-cas` (`If-None-Match: "*"` / `If-Match: <etag>`), descriptor blocks on
  `snapshot-v2-ipld/`. `r2Used: false` everywhere.
- 0 Durable Objects: no new bindings and no migrations in `worker/wrangler.jsonc`.
- `K <= 16`, matching the measured WAN Range open knee in the write-persistence ADR.
- Single-frame Per-Page Zstd: when `compressionMode = "zstd-per-page"`, every compressed page must be
  exactly one RFC 8878 frame. `singleFrameZstdCompressor` checks the frame magic and round-trips each
  page through the pure-TS decoder, which rejects trailing bytes (a second frame).
- `fullTextBytesHeld: 0` and `piiExcluded: true` are required inputs of every policy, so a caller
  cannot drop them by omission.

### 2.4 Partitioned inverted index fan-out

`planInvertedIndexPartitions(policy, keyBucketEstimates)` sorts key buckets by prefix and packs them
greedily into contiguous partitions of at most `indexPartitionMaxBytes`; a single bucket over the
limit fails closed. Each partition is a `TenchiSakuinBunkatsu` draft (`kenshoStatus: "stale"`) until
its packed index CID is registered.

`POST /ontology/v2/index-lookup` queries 1..8 partitions with the same B2 Range lookup as
`POST /ontology/v2/index-lookup/<packCid>` (at most 2 Range reads per partition on a cold read),
merges `matchesByKey` with deduplication, bounds the result by `limit`, and reports per-partition
`rangeRequests`. The single-pack route is unchanged.

### 2.5 Worker routes

| Route | Auth | Effect |
| --- | --- | --- |
| `POST /ontology/v2/compaction/evaluate` | public, read-only CORS | `evaluateCompactionPlan`; 0 B2 reads or writes |
| `POST /ontology/v2/compaction/execute` | write token, CACAO (resource: `expectedHeadCid` block) or OAuth `api:ontologies-write`; no x402 | `executeOsdkCompaction` over the Worker's B2 store |
| `POST /ontology/v2/index-lookup` | public, read-only CORS | multi-partition fan-out |

The execute route takes the branch's `kotoba/oac/v1` module in the body to build the model, and
refuses to compact (`409 schema-mismatch`) unless that model's schema CID equals the branch head's.
Zstd compression needs a compressor: the Worker uses `deps.zstdCompress` when one is supplied and
otherwise answers `503 zstd-compressor-unavailable` for `zstd-per-page` policies, because `workerd`
has no built-in Zstd compressor today. `compressionMode: "none"` policies compact without it.

## 3. Consequences

- Compaction decisions and receipts are ontology records that the OSDK client, the workbench and the
  Ontology SQL routes can read, instead of implicit constants.
- A stale planner cannot overwrite a newer head: the HeadCAS precondition is checked before the
  work and again by the conditional write that publishes it.
- Production `zstd-per-page` execution in the Worker stays off until a `workerd` Zstd compressor is
  wired in; the route fails closed rather than writing uncompressed packs under a Zstd policy.
- Partitioned lookups cost at most `2 × partitions` cold Range reads (8 partitions -> 16).
