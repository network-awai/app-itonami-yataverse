# Zero-DO IPLD + Ayatori Foundry Scenario, Publication & Dataset Coordinator (`AWAI-4438`)

- **Status**: Implemented (Additive, Zero-DO, Runtime-Neutral)
- **Date**: 2026-12-15
- **Scope**: `AWAI-4438` · ADR-0031 D1 · Item `#1093`
- **Repository**: `network-awai/app-itonami-yataverse`

## 1. Motivation & Architectural Goal

Cloudflare Durable Objects (`FoundryScenarioRevision`, `FoundryDatasetRevision`) couple Foundry Scenario revisions, Main Ontology Publication revisions, and Dataset Transaction / Branch Head / Schema state to mutable SQLite DO storage. Under ADR-0031 D1 and owner decision (`AWAI-4438`), this state plane moves to **content-addressed immutable IPLD DAG-CBOR + CARv2 (`0x0401`) blocks** paired with **Ayatori datom materialization & safe Datalog querying** and an **explicit capability-checked HeadCAS port**.

Key properties:
1. **Zero Cloudflare Durable Objects**: Every revision, publication, transaction lifecycle step, branch head, and schema version is an immutable SHA-256 CIDv1 DAG-CBOR (`0x71`) block linked to its parent CID.
2. **Strict Separation of Immutable Range Storage vs Mutable HeadCAS**:
   - **Backblaze B2 (`b2-immutable-range`, `:immutable-range-only`)** archives immutable CARv2 (`0x0401` `MultihashIndexSorted`) commit-history packs and serves lazy HTTP Range reads without whole-file download. Because B2 S3 returns HTTP `501 NotImplemented` on `If-None-Match`, passing a B2 `:immutable-range-only` tier to a mutable HeadCAS coordinator **fails closed** with `SnapshotV2Error(':ayatori.foundry/head-cas-unsupported')` — never silently simulating CAS.
   - **Mutable HeadCAS (`:conditional-cas`)** accepts only conditional CAS backends: Cloudflare R2 conditional `onlyIf: { etagDoesNotMatch / etagMatches }` (`createR2HeadCas`), Inga 2f+1 quorum CAS with verified transition receipts (`createIngaHeadCas`), or atomic in-memory CAS (`createInMemoryHeadCas`) for tests and local harnesses.
3. **100% Runtime-Neutral Core**: All modules under `src/ayatori-foundry/` have **zero `node:*` imports** and bundle cleanly with `esbuild --conditions=workerd` for Node 22/24, browsers, and Cloudflare `workerd`.
4. **Fail-Closed Verification & Safe Redaction**:
   - Every IPLD block write (`put`) and read (`get`) passes `verifyBlock` (constant-time SHA-256 CIDv1 verification; CIDv0 refused fail-closed).
   - `materializeFoundryDatoms(store, rootCids, visibleFn?)` applies `visibleFn` **before** both positive matches and `(not ...)` negation checks so callers cannot infer hidden or other-owner transactions via absence.

---

## 2. Module Layout

| File | Responsibility | Runtime Constraints |
| --- | --- | --- |
| `src/ayatori-foundry/ipld-commits.mts` | Canonical DAG-CBOR commit schemas, `IpldBlockStore`, `createVerifiedBlockStore`, CARv2 `0x0401` export (`exportFoundryDagToCarV2`) & `AsyncRangeReader` store (`openCarV2RangeBlockStore`), `AyatoriHeadCasPort`, `assertAyatoriHeadCasCapable`, `createInMemoryHeadCas`, `createR2HeadCas`, `createIngaHeadCas` | Zero `node:*` imports |
| `src/ayatori-foundry/materializer.mts` | Ayatori `[e, a, v]` datom materializer (`materializeFoundryDatoms`) & indexed safe Datalog engine (`AyatoriFoundryIndex`: `entityAttrs`, `byPredicate`, `byPredicateValue`, `refsTo`, `queryDatoms`) | Zero `node:*` imports |
| `src/ayatori-foundry/index.mts` | Runtime-neutral barrel exports | Zero `node:*` imports |
| `worker/src/ayatori-foundry-revisions.mts` | Drop-in zero-DO factories `createAyatoriScenarioRevisions` & `createAyatoriDatasetRevisions` with 1:1 behavioral parity to `FoundryScenarioRevision` and `FoundryDatasetRevision` | Zero `node:*` or `cloudflare:workers` runtime imports |
| `test/ayatori-foundry-revisions.test.mts` | Parity, concurrent CAS race, CARv2 Range round-trip, Ayatori Datalog + redaction, tamper/B2 fail-closed, Inga receipt, and R2 conditional CAS test suite | `node:test` + `node:assert/strict` |

---

## 3. Canonical IPLD DAG-CBOR Schemas

All commit blocks use canonical DAG-CBOR (`0x71`, CBOR tag-42 CIDv1 links) via `src/snapshot-v2/codec.mts`:

1. **`yataverse.foundry.scenario-revision/v1`**:
   - Fields: `schema`, `scopeKey`, `revision`, `envelope`, `expiresAt` (`i64 | null`), `parentCid` (`CidLink | null`), `publicationCid` (`CidLink | null`), `epoch`, `committedAt`.
2. **`yataverse.foundry.publication-revision/v1`**:
   - Fields: `schema`, `scopeKey`, `revision`, `basisCid`, optional `parentBasisCid`, `parentCid` (`CidLink | null`), `mainRevisionCid` (`CidLink | null`), `epoch`, `committedAt`.
3. **`yataverse.foundry.dataset-transaction/v1`**:
   - Fields: `schema`, `scopeKey`, `branch`, `owner`, `transactionRid`, `transactionType` (`APPEND | UPDATE | SNAPSHOT | DELETE`), `status` (`OPEN | COMMITTED | ABORTED`), `createdTime`, optional `closedTime`, optional `predecessor`, optional `draft`, `parentCid` (`CidLink | null`), `epoch`, `recordedAt`.
4. **`yataverse.foundry.dataset-branch-head/v1`**:
   - Fields: `schema`, `scopeKey`, `branch`, `headTransactionRid`, `transactionCid` (`CidLink`), `basisCid`, `anchor`, `parentTransactionRid`, `parentCid` (`CidLink | null`), `epoch`, `committedAt`.
5. **`yataverse.foundry.dataset-schema-version/v1`**:
   - Fields: `schema`, `scopeKey`, `view`, `versionId`, `envelope`, optional `branch`, optional `transactionRid`, `parentCid` (`CidLink | null`), `epoch`, `recordedAt`.

Atomic scope heads (`yataverse.foundry.scenario-scope-head/v1` and `yataverse.foundry.dataset-scope-head/v1`) bind the current pointers for a scope into a single CIDv1 swapped atomically via `AyatoriHeadCasPort`, preserving full transactional atomicity across coupled fields (e.g. main revision + publication revision, or open lock + branch head + published record) without Durable Objects.

---

## 4. HeadCAS vs Immutable B2 CARv2 Separation

```
  Mutable Head Pointer (Hot CAS)             Immutable History Archive (Cold Range)
  ──────────────────────────────             ──────────────────────────────────────
  AyatoriHeadCasPort (:conditional-cas)      CARv2 0x0401 Archive (:immutable-range-only)
  - Cloudflare R2 (etagMatches /             - Backblaze B2 ($0 egress via Bandwidth Alliance)
    etagDoesNotMatch: '*')                   - AsyncRangeReader / B2RangeReader
  - Inga 2f+1 Quorum CAS                     - openCarV2RangeBlockStore(rangeReader)
    (verified SHA-256 transition receipt)    - O(log N) 0x0401 index lookup + verifyBlock()
  - In-Memory Atomic CAS (tests)
```

- `assertAyatoriHeadCasCapable()` delegates to `assertHeadCasCapable()` in `src/snapshot-v2/tier-router.mts` and refuses `b2-immutable-range`, `edge-aligned-cache`, or any `:immutable-range-only` port fail-closed with `:ayatori.foundry/head-cas-unsupported`.

---

## 5. Ayatori Datom Projection & Safe Redaction

`materializeFoundryDatoms(store, rootCids, visibleFn?)` walks and verifies every reachable IPLD block and emits sorted normalized datoms `[e, a, v]`:

- `:foundry.scenario/*` (`schema`, `scope-key`, `revision`, `envelope`, `expires-at`, `epoch`, `committed-at`, `parent`, `publication`)
- `:foundry.publication/*` (`schema`, `scope-key`, `revision`, `basis-cid`, `parent-basis-cid`, `epoch`, `committed-at`, `parent`, `main-revision`)
- `:foundry.dataset.tx/*` (`schema`, `scope-key`, `rid`, `branch`, `owner`, `type`, `status`, `created-time`, `closed-time`, `parent-tx-rid`, `anchor-tx-rid`, `anchor-basis-cid`, `anchor-table`, `draft-basis-cid`, `epoch`, `recorded-at`, `parent`)
- `:foundry.dataset.branch/*` (`schema`, `scope-key`, `name`, `head-tx-rid`, `tx-cid`, `basis-cid`, `parent-tx-rid`, `anchor-tx-rid`, `anchor-basis-cid`, `anchor-table`, `epoch`, `committed-at`, `parent`)
- `:foundry.dataset.schema/*` (`schema`, `scope-key`, `view`, `version-id`, `envelope`, `branch`, `tx-rid`, `epoch`, `recorded-at`, `parent`)

`AyatoriFoundryIndex` provides:
- `entityAttrs(e)`
- `byPredicate(a)`
- `byPredicateValue(a, v)`
- `refsTo(targetCidOrRid)`
- `queryDatoms(find, where, opts?)` supporting logic variables (`?x`), wildcards (`_`), multi-clause joins, and safe `not` clauses (`{ not: [...] }` or `['not', ...]`).

Both materialization-time `visibleFn(datom, ctx)` and query-time `opts.visibleFn(datom)` filter the datom set **prior** to indexing and evaluating either positive or `not` clauses, guaranteeing hidden/other-owner transactions cannot be inferred by absence.

---

## 6. Post-PR #395 Integration Path for `worker/src/foundry-v2.mts`

Once concurrent PR #395 (`JUN-1661`) lands, `worker/src/foundry-v2.mts` and `worker/src/index.mts` can switch from Durable Objects to the zero-DO coordinators in a minimal follow-up wiring PR with zero changes to `foundry-scenarios.mts`, `foundry-main-writeback.mts`, `foundry-publication.mts`, `foundry-dataset-transactions.mts`, or `foundry-dataset-schemas.mts`:

```ts
import { createR2HeadCas, createVerifiedBlockStore } from '../../src/ayatori-foundry/index.mts';
import {
  createAyatoriDatasetRevisions,
  createAyatoriScenarioRevisions,
} from './ayatori-foundry-revisions.mts';

const headCas = createR2HeadCas(env.AYATORI_HEAD_CAS_BUCKET, {
  keyPrefix: 'foundry-heads/',
});
const blockStore = createVerifiedBlockStore(r2OrB2IpldBlockStore);

// Drop-in replacement for env.FOUNDRY_SCENARIO_REVISIONS:
const scenarioRevisions = createAyatoriScenarioRevisions({ blockStore, headCas, now });

// Drop-in replacement for env.FOUNDRY_DATASET_REVISIONS:
const datasetRevisions = createAyatoriDatasetRevisions({ blockStore, headCas, now });
```

Rollback safety: because both factories satisfy the exact `ScenarioRevisions`, `PublicationCoordinator`, and `Pick<FoundryDatasetRevision, ...>` contracts, toggling a Worker feature flag (`FOUNDRY_AYATORI_ZERO_DO=true|false`) switches cleanly between the zero-DO IPLD+Ayatori coordinators and legacy DO bindings without changing any HTTP route or client wire format.
