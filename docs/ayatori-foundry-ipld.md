# Zero-DO IPLD + Ayatori Foundry Scenario, Publication & Dataset Coordinator (`AWAI-4438`)

- **Status**: Implemented (Additive, Zero-DO, Runtime-Neutral)
- **Date**: 2026-12-15
- **Scope**: `AWAI-4438` · ADR-0031 D1 · Item `#1093`
- **Repository**: `network-awai/app-itonami-yataverse`

## 1. Motivation & Architectural Goal

Cloudflare Durable Objects (`FoundryScenarioRevision`, `FoundryDatasetRevision`) couple Foundry Scenario revisions, Main Ontology Publication revisions, and Dataset Transaction / Branch Head / Schema state to mutable SQLite DO storage. Under ADR-0031 D1 and owner decision (`AWAI-4438`), this state plane moves to **content-addressed immutable IPLD DAG-CBOR + CARv2 (`0x0401`) blocks** paired with **Ayatori datom materialization & safe Datalog querying** and an **explicit capability-checked HeadCAS port**.

Key properties:
1. **Zero Cloudflare Durable Objects**: Every revision, publication, transaction lifecycle step, branch head, and schema version is an immutable SHA-256 CIDv1 DAG-CBOR (`0x71`) block linked to its parent CID.
2. **Unified Backblaze B2 S3-Compatible Storage Plane (Zero R2 / Zero DO)**:
   - **Backblaze B2 Conditional HeadCAS (`b2-conditional-cas`, `:conditional-cas`)** stores mutable scope head pointers (`yataverse.foundry.head-pointer/v1`) via Yataverse's existing Backblaze B2 S3-compatible configuration (`B2_ENDPOINT`, `B2_BUCKET`, `B2_KEY_ID`, `B2_APP_KEY`, `B2_PREFIX`) using atomic HTTP conditional writes (`If-None-Match: "*"` on initial create, `If-Match: <etag>` on updates; `412 Precondition Failed` surfaces CAS conflict; `501 NotImplemented` fails closed with `:ayatori.foundry/head-cas-unsupported`).
   - **Backblaze B2 IPLD Block Store (`createB2IpldBlockStore`) & Immutable CARv2 (`0x0401`) Archives** store content-addressed DAG-CBOR commit blocks and cold CARv2 history packs under `<B2_PREFIX>foundry-ipld/` and serve lazy HTTP Range reads without whole-file download. Passing an `:immutable-range-only` archive tier (e.g. `b2-immutable-range`) to a mutable HeadCAS coordinator still **fails closed** with `SnapshotV2Error(':ayatori.foundry/head-cas-unsupported')` — never silently simulating CAS.
   - Additional `:conditional-cas` ports: Inga 2f+1 quorum CAS with verified transition receipts (`createIngaHeadCas`), or zero-egress in-memory atomic CAS (`createInMemoryHeadCas` / `createInMemoryB2ObjectStore`) for tests and local harnesses.
3. **100% Runtime-Neutral Core**: All modules under `src/ayatori-foundry/` have **zero `node:*` imports** and bundle cleanly with `esbuild --conditions=workerd` for Node 22/24, browsers, and Cloudflare `workerd`.
4. **Fail-Closed Verification & Safe Redaction**:
   - Every IPLD block write (`put`) and read (`get`) passes `verifyBlock` (constant-time SHA-256 CIDv1 verification; CIDv0 refused fail-closed).
   - `materializeFoundryDatoms(store, rootCids, visibleFn?)` applies `visibleFn` **before** both positive matches and `(not ...)` negation checks so callers cannot infer hidden or other-owner transactions via absence.

---

## 2. Module Layout

| File | Responsibility | Runtime Constraints |
| --- | --- | --- |
| `src/ayatori-foundry/ipld-commits.mts` | Canonical DAG-CBOR commit schemas, `IpldBlockStore`, `createVerifiedBlockStore`, `createB2IpldBlockStore`, CARv2 `0x0401` export (`exportFoundryDagToCarV2`) & `AsyncRangeReader` store (`openCarV2RangeBlockStore`), `AyatoriHeadCasPort`, `assertAyatoriHeadCasCapable`, `createInMemoryHeadCas`, `createInMemoryB2ObjectStore`, `createB2HeadCas`, `createIngaHeadCas` | Zero `node:*` imports |
| `src/ayatori-foundry/materializer.mts` | Ayatori `[e, a, v]` datom materializer (`materializeFoundryDatoms`) & indexed safe Datalog engine (`AyatoriFoundryIndex`: `entityAttrs`, `byPredicate`, `byPredicateValue`, `refsTo`, `queryDatoms`) | Zero `node:*` imports |
| `src/ayatori-foundry/index.mts` | Runtime-neutral barrel exports | Zero `node:*` imports |
| `worker/src/ayatori-foundry-revisions.mts` | Drop-in zero-DO factories `createAyatoriScenarioRevisions`, `createAyatoriDatasetRevisions`, `createAyatoriWorkerDatasetRevisions`, and Backblaze B2 env resolver `resolveFoundryCoordinators` with 1:1 behavioral parity to `FoundryScenarioRevision` and `FoundryDatasetRevision` | Zero `cloudflare:workers` runtime imports, zero DO |
| `test/ayatori-foundry-revisions.test.mts` | Parity, concurrent CAS race, CARv2 Range round-trip, Ayatori Datalog + redaction, tamper/immutable-tier fail-closed, Inga receipt, and zero-egress Backblaze B2 conditional `If-None-Match`/`If-Match`/412/501 CAS + restart persistence test suite | `node:test` + `node:assert/strict` |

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

## 4. Backblaze B2 Conditional HeadCAS & Immutable CARv2 Separation

```
  Mutable Head Pointer (Hot CAS)             Immutable History Archive (Cold Range)
  ──────────────────────────────             ──────────────────────────────────────
  AyatoriHeadCasPort (:conditional-cas)      CARv2 0x0401 Archive (:immutable-range-only)
  - Backblaze B2 S3 Conditional CAS          - Backblaze B2 ($0 egress via Bandwidth Alliance)
    (If-None-Match: "*" / If-Match: <etag>,  - AsyncRangeReader / B2RangeReader
     412 conflict, 501 fail-closed)          - openCarV2RangeBlockStore(rangeReader)
  - Inga 2f+1 Quorum CAS                     - O(log N) 0x0401 index lookup + verifyBlock()
    (verified SHA-256 transition receipt)
  - In-Memory Atomic CAS (tests, 0 egress)
```

- `assertAyatoriHeadCasCapable()` delegates to `assertHeadCasCapable()` in `src/snapshot-v2/tier-router.mts` and refuses `b2-immutable-range`, `edge-aligned-cache`, or any `:immutable-range-only` port fail-closed with `:ayatori.foundry/head-cas-unsupported`.
- `createB2HeadCas()` declares `backendId: 'b2-conditional-cas'` and `capability: ':conditional-cas'`, and fails closed with `:ayatori.foundry/head-cas-unsupported` if a B2 endpoint answers HTTP `501 NotImplemented`.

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

## 6. Worker Wiring (`worker/src/foundry-v2.mts` & `worker/src/index.mts`)

`worker/src/foundry-v2.mts` calls `resolveFoundryCoordinators(env, { now, fetchImpl, openStore })` using Yataverse's existing Backblaze B2 configuration (`B2_ENDPOINT`, `B2_BUCKET`, `B2_KEY_ID`, `B2_APP_KEY`, `B2_PREFIX`) — zero new Cloudflare Durable Objects and zero Cloudflare R2 bindings:

```ts
import { resolveFoundryCoordinators } from './ayatori-foundry-revisions.mts';

// Enabled when FOUNDRY_AYATORI_ZERO_DO="true" (or an explicit test B2S3ObjectStore is injected).
// Reuses worker/src/index.mts b2(env, deps) (SigV4 GET/HEAD/PUT under <B2_PREFIX>foundry-ipld/
// and <B2_PREFIX>foundry-heads/{scenario,dataset}/).
const coordinators = resolveFoundryCoordinators(env, { now, fetchImpl, openStore });
```

Rollback safety: because both factories satisfy the exact `ScenarioRevisions`, `PublicationCoordinator`, and `Pick<FoundryDatasetRevision, ...>` contracts, toggling `FOUNDRY_AYATORI_ZERO_DO=true|false` switches cleanly between the zero-DO Backblaze B2 IPLD+Ayatori coordinators and legacy DO bindings without changing any HTTP route or client wire format.
