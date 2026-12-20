# Yataverse Ontology Snapshot v2 (`yataverse.ontology.snapshot/v2`) & Target-Neutral Kotobase Bridge Contract

- **Status**: Normative Wire Specification + TypeScript Canonical-Wire `otehon` (`b`) + Target-Neutral Bridge Contract (`a`)
- **Date**: 2026-12-14
- **Scope**: `KOTOBA-984` Step 2 · `JUN-1421` (`ADR-0050` §4 #1) · `JUN-1661`
- **Repository**: `network-awai/app-itonami-yataverse`
- **Upstream Normative Basis**:
  - `kotoba-lang/kotoba-lang` PR #947: `docs/adr/ADR-kotoba-ipld-layout-and-schema-optimization.md` & `docs/evidence/kotoba-984-ipld-layout-comparison-20261214/`
  - `kotoba-lang/kotoba-lang` PR #945: `lang/ontology-as-code.kotoba` & `docs/lang/ontology-as-code.md` (`kotoba/oac/v1`)
  - `network-awai/network-awai-apex`: `ADR-0050` (*Kotobase is a library; Yataverse is the service*)

## Scope & Implementation Boundary (No Fabricated Claims)

| Component | Status in this Repository |
| --- | --- |
| **`docs/snapshot-v2.md`** (this specification) | Implemented & normative |
| **`(b)` TypeScript canonical-wire `otehon`** (`src/snapshot-v2/*.mts`) | Implemented & golden-verified byte-for-byte against `KOTOBA-984` |
| **`(a)` Target-neutral Kotobase bridge contract** (`src/snapshot-v2/bridge-contract.mts`) | Contract, framed DAG-CBOR wire codec, and conformance harness implemented; native Amu (`x86_64`/`aarch64`) and optional Wasm provider bindings plug in against the same contract in downstream Kotobase work |
| **Live Worker / loopback `OntologyStore` persistence cutover** | **Phase 4 additive modules implemented** (`src/snapshot-v2/private-pages.mts`, `commit-dag.mts`, `store-persistence.mts`, `fs-persistence.mts`, `sql-table-adapter.mts`, `native-bridge-client.mts`, `native-subprocess.mts`) while preserving `src/ontology.mts` and `src/osdk/store.mts` backward compatibility |

---

## 1. Motivation: Breaking the `snapshot/v1` Monolithic Ceiling

`yataverse.ontology.snapshot/v1` (`src/ontology.mts`) packs ontology facts into monolithic CARv1 bundles bounded by `DEFAULT_LIMITS.maxFacts = 20_000`, `maxBlocks = 256`, and `maxBytes = 16 MiB`. Answering any point lookup, filtered range scan, column projection, or 2-hop traversal requires hydrating and scanning the entire monolithic payload.

`yataverse.ontology.snapshot/v2` replaces monolithic CARv1 hydration with a **content-addressed multi-view paged snapshot** packed into a **write-locality CARv2 (`MultihashIndexSorted 0x0401`)** container:

1. **Logical Schema SSOT (`kotoba/oac/v1`)**: Pure Kotoba S-form on IPLD (`lang/pure-form.ipldsch`) is the single canonical logical schema source. Yataverse OSDK `OntologyModel` (`src/osdk/model.mts`), Kotobase selective indexes, and Arrow-aligned column chunks are deterministic projections of the same schema root, carrying explicit `lossDeclarations` for every collapsed distinction.
2. **Paged Partial Range Hydration**: Readers inspect only the 51-byte CARv2 header, CARv1 root header, `0x0401` index, manifest block, and the specific Prolly / Column / CSR pages touched by a query — verifying SHA-256 CID integrity on every read block without loading untouched pages. This breaks the `snapshot/v1` 20,000-fact / 16 MiB monolithic ceiling.
3. **Target-Neutral Bridge (`ADR-0050` §4 #1)**: Yataverse is the service; Kotobase (`kotoba-lang/kotobase`) is a library Yataverse may depend on (never the reverse). Both the lightweight TypeScript `otehon` `(b)` and direct Kotobase bindings `(a)` (Amu native `x86_64` / `aarch64` or optional Wasm) share the exact same canonical wire bytes, CIDv1 digests, CARv2 `0x0401` format, and golden vectors.

---

## 2. Logical Schema SSOT (`kotoba/oac/v1`) & Deterministic Projection

`src/snapshot-v2/oac-projection.mts` parses pure `kotoba/oac/v1` S-form modules (enforcing L0 lexical purity and L1 closed declaration heads + `Data != Authority` invariants), seals the canonical IPLD Form DAG-CBOR block under `:cid/ontology`, and deterministically projects:

| `kotoba/oac/v1` Construct | Kotobase Selective Datom Index | Yataverse OSDK `OntologyModel` (`src/osdk/model.mts`) | Column DAG / Arrow Type (`snapshot/v2`) | Explicit `LossDeclaration` |
| --- | --- | --- | --- | --- |
| `(class :ns/Name ...)` | `:kotoba/entity-class` + `EAVT` | `ObjectTypeModel` (`primaryKey: "eid"`, `type: "long"`) | Row-group table / optional class shard | `:multi-inheritance-flattened` when `> 1` parent in `:extends` |
| `(property :ns/p (:range :kotoba/I64))` | `EAVT` + `AVET` if `:index true` / `:unique true` | `dataType: { type: "long" }` (`BigInt` / exact string on JSON) | `int64` LE (`8 * N` bytes) + `[min, max]` zone map | None (bit-exact `-(2^63)..(2^63-1)`) |
| `(property :ns/p (:range :kotoba/F64))` | `EAVT` + optional `AVET` | `dataType: { type: "double" }` | Exact 8-byte IEEE-754 BE (`8 * N` bytes) + zone map | NaN/Inf refused fail-closed (`:ipld/non-finite-f64`) |
| `(property :ns/p (:range :kotoba/String))` | `EAVT` + optional `AVET` | `dataType: { type: "string" }` | Arrow UTF-8 (`uint32` count + `(N+1)` `uint32` LE offsets + UTF-8 data) | None |
| `(property :ns/p (:range :kotoba/Bool))` | `EAVT` | `dataType: { type: "boolean" }` | Packed LSB-first bitset (`uint32` count + `ceil(N/8)` bytes) | None |
| `(property :ns/p (:range :cid/<kind>))` | `EAVT` + `VAET` | `dataType: { type: "string" }` | Fixed 36-byte CIDv1 binary column (`36 * N` bytes) | `:cid-kind-brand-in-metadata` |
| `(property :ns/p (:range :kotoba/Decimal128))` | `EAVT` | `dataType: { type: "decimal", precision, scale }` | 16-byte signed two's-complement unscaled LE (`16 * N` bytes) | None |
| `(property :ns/p (:range :kotoba/Vector))` | `EAVT` | `dataType: { type: "vector", dimension, supportsSearchWith }` | `FixedSizeList<Float32>` LE (`4 * dim * N` bytes) | None |
| `(relation :ns/r (:roles ...))` | `EAVT` + `VAET` ref datoms | Binary `LinkModel` (`sourceType -> targetType`) | Paged CSR (`eids`, `indptr`, `targets`, `rel_codes`) | `:n-ary-roles-projected-to-binary` whenever `roles` has `> 2` roles |
| `(action :ns/a ...)` | Not stored as table data | `ActionTypeModel` (`VALIDATE_ONLY` / `VALIDATE_AND_EXECUTE`) | Not materialized (`Data != Authority`) | `:runtime-authority-outside-snapshot` |

**Strict Identity Separation**:
- Logical entity ID (`eid: i64`) is strictly separate from immutable content CID (`source_cid: CidLink(:cid/source-form)`).
- All 9 CID kinds (`:cid/source-form`, `:cid/ontology`, `:cid/definition-v2`, `:cid/admission`, `:cid/value`, `:cid/evidence`, `:cid/rule-set`, `:cid/data-root`, `:cid/derivation`) are mutually disjoint; substituting one kind in another slot MUST fail closed with `:oac/cid-kind-conflation`.

---

## 3. Normative Manifest Schema (`yataverse.ontology.snapshot/v2`)

The CARv2 archive root CID addresses a canonical DAG-CBOR (`0x71`) manifest block with the following exact shape:

```ts
{
  schema: "yataverse.ontology.snapshot/v2",
  adlVersion: 1,                        // CBOR integer; unknown versions MUST fail closed (:snapshot-v2/unsupported-adl-version)
  oacSchemaVersion: "kotoba/oac/v1",
  oacSchemaCid: CidLink(:cid/ontology), // CBOR tag 42 link to canonical OaC module block
  rootMode: "single-root" | "sharded-root",
  lossDeclarations: [
    {
      code: string,                     // e.g. ":n-ary-roles-projected-to-binary"
      source_construct: string,         // OaC keyword
      target_surface: string,           // e.g. "osdk:LinkType:..."
      description: string
    }
  ],
  views: {
    prollySelective: {                  // Required canonical baseline view
      root: CidLink(:cid/data-root),
      format: "kotoba.layout.ordered-index/v1",
      pageSize: 128,
      rootMode: "single-root" | "sharded-root",
      indexPolicy: "selective",
      comparator: ":lexicographic-utf8" | ":opaque-unordered"
    },
    columnDag?: {                       // Attached per §4 thresholds
      root: CidLink(:cid/data-root),
      format: "kotoba.layout.column-dag/v1",
      pageSize: 128 | 512,
      rootMode: "single-root" | "sharded-root"
    },
    pagedCsr?: {                        // Attached per §4 thresholds
      root: CidLink(:cid/data-root),
      format: "kotoba.layout.paged-csr/v1",
      pageSize: 512,
      rootMode: "single-root" | "sharded-root"
    }
  },
  packing: {
    format: "carv2",
    indexCodec: 0x0401,                 // MultihashIndexSorted (1025)
    dataOffset: 51                      // 11-byte CARv2 pragma + 40-byte CARv2 header
  },
  stats: {
    entityCount: i64,
    edgeCount: i64,
    factCount: i64,
    maxInDegree: i64,
    blockCount: i64
  },
  encryption: {
    mode: "none" | "per-page-aead-aes-256-gcm",
    convergentForbidden: true,
    nonceBits: 96,
    aadSchema: "yataverse.snapshot-v2.page-aad/v1"
  }
}
```

### 3.1 Physical View Formats

1. **Selective Prolly Tree (`kotoba.layout.ordered-index/v1`)**:
   - Default `pageSize = 128`, `indexPolicy = "selective"` (`EAVT` baseline + declared `AVET` attributes + ref `VAET` attributes; `AEVT` omitted).
   - Content-defined chunk boundary: `mask = max(1, targetChunk - 1)`, `maxChunk = targetChunk * 4`, `digest = sha256(utf8(boundaryKey))`, split iff `(((digest[30] << 8) | digest[31]) & mask) === 0 || chunk.length >= maxChunk`.
   - **Leaf boundary key** is the ordered entry key string; **internal boundary key** is strictly the child CIDv1 string (preventing infinite recursion on duplicate max-keys and matching `lang/compat/prolly_tree/core.kotoba` and `KOTOBA-984`).
   - Guarantees **history-independent root CID convergence** across replicas regardless of insertion order.
   - Key encoding (`:lexicographic-utf8`):
     - `I64`: `'I' + hex16((v ^ 0x8000000000000000n) & 0xffffffffffffffffn)` (signed negative sorts before positive).
     - `F64`: `'F' + hex16(signBit ? ~u64_be : u64_be ^ 0x8000000000000000n)` (bit-exact IEEE-754 total order).
     - `Bool`: `'B0'` / `'B1'`.
     - `String`: `'S' + escapeLexStr(s)` where `\x01 -> \x01\x02`, `\x00 -> \x01\x01`, terminated by `\x00`.
     - `Link`: `'L' + escapeLexStr(cid)`.
     - `Ref`: `'R' + hex16(eid)`.
   - Range scans obey **half-open `[lo, hi)`** bounds (exact equality `key == hi` is excluded).

2. **Column DAG (`kotoba.layout.column-dag/v1`)**:
   - Default `pageSize = 128` (`512` at `>= 10,000` entities).
   - Each row group stores per-column `raw` (`0x55`) IPLD blocks (`eid`, `class`, `name`, `domain`, `rel_path`, `byte_size`, `line_count`, `symbol_count`, `export_count`, `comment_ratio`, `is_pure_form`, `has_exports`, `source_cid`, `tx_epoch`, `out_edges`, plus optional `Decimal128` and `Vector` columns).
   - Each group entry in the root manifest carries `[min_eid, max_eid]` and `[min_byte_size, max_byte_size]` **zone maps**, enabling readers to skip non-overlapping row groups and untouched columns completely.

3. **Paged CSR (`kotoba.layout.paged-csr/v1`)**:
   - Default `pageSize = 512` source nodes per adjacency page.
   - Binary CSR page layout (`raw` `0x55`): `uint32 LE n_nodes`, `uint32 LE n_edges`, `n_nodes * int64 LE eids`, `(n_nodes + 1) * uint32 LE indptr`, `n_edges * uint32 LE targets`, `n_edges * uint8 rel_codes`.
   - Supports **Handle-hydrated execution**: verify each CSR page's SHA-256 CID once during `hydrateHandles()`, then serve multi-hop traversals directly from contiguous typed arrays (`BigInt64Array` / `Uint32Array` / `Uint8Array`) with zero DAG-CBOR decoding or hashing in hot loops.

4. **CARv2 Packing (`MultihashIndexSorted 0x0401`, `dataOffset = 51`)**:
   - Pragma (11 bytes): `0a a1 67 76 65 72 73 69 6f 6e 02`.
   - Header (40 bytes): 16 zero characteristic bytes + `uint64 LE dataOffset (51)` + `uint64 LE dataSize` + `uint64 LE indexOffset (51 + dataSize)`.
   - Inner CARv1 payload: write-locality ordered frames `uvarint(len(cid) + len(block)) || cid_v1_bytes || block_bytes`.
   - Trailing index (`0x0401`): `uvarint(0x0401) || uint32 LE groupCount (1) || uint64 LE mhCode (0x12) || uint32 LE widthCount (1) || uint32 LE width (40) || uint64 LE runLen (40 * N) || sorted(32-byte sha256 digest || uint64 LE payloadOffset)`.
   - Supports both **O(log N) binary-search single-block lookup** and **single-range contiguous frame hydration** (`1` read call for `K` locality-packed blocks, SHA-256 verified per block).

---

## 4. Measured Adoption Thresholds (`KOTOBA-984` ADR §2.4.3)

`selectSnapshotV2Profile(hints)` encodes the exact empirically grounded thresholds from `KOTOBA-984` ADR §2.4.3:

| Workload / Scale Condition | Required `snapshot/v2` Physical Profile | Empirical Basis (`KOTOBA-984`) |
| --- | --- | --- |
| **`>= 64` blocks** | Pack in **CARv2 (`0x0401`, write-locality order)** with mandatory SHA-256 CIDv1 verification | `2.37–2.65×` faster hydration on local SSD (`+0.62–0.64%` overhead); `64 -> 1` Range read |
| **`< 1,000` entities** (point-lookup heavy) | **Selective Prolly (`pageSize = 128`)** alone is sufficient; Column DAG optional | Real 2,746-entity selective Prolly is `4.93 MB` (`406` blocks), `1.81 ms` range scan |
| **`>= 1,000` entities OR `projectionRatio >= 0.15`** | Attach **Column DAG (`pageSize = 128..512`, zone maps)** alongside Prolly root | `+9.7%` incremental storage (`489.6 KB` real); **`16.3×`** (real) to **`23.1×`** (16k) faster projection |
| **`traversalRatio >= 0.20` OR `maxInDegree >= 50`** | Attach **Paged CSR (`pageSize = 512`)** adjacency pages alongside entity/column root | **`23.5×`** (real) to **`30.3×`** (16k) faster 2-hop traversal (`1.59 ms` Handle-hydrated) |
| **`entityCount >= 10,000` AND `(class, eid)` routing enforced** | Enable type-partitioned **`sharded-root`**; otherwise keep **`single-root`** | Saves `2.41–2.45×` 1-record update bytes at 16k, but penalizes unrouted point lookups `2.67×` without class-key routing |

---

## 5. Target-Neutral Kotobase ↔ Yataverse Bridge Contract (`ADR-0050` §4 #1)

Yataverse is the service; Kotobase (`kotoba-lang/kotobase`) is a library Yataverse may call (never the reverse). Integration MUST NOT lock onto Wasm-only memory conventions or JS-only numeric representations.

### 5.1 Dual-Track Architecture: `(b)` TS `otehon` vs `(a)` Target-Neutral Direct Kotobase Bindings

| Track | Provider Role | Target / Transport | Normative Obligations |
| --- | --- | --- | --- |
| **`(b)` TypeScript `otehon`** | `otehon-reference` (`src/snapshot-v2/`) | `ts-otehon` (`in-process-ts`) | Zero extra dependencies beyond existing repo deps; zero Node-only assumptions in pure codecs; authoritative cross-implementation reference for Yataverse Web/Worker/Node consumers |
| **`(a)` Amu Native Binding** | `kotobase-direct-binding` | `amu-native-x86_64`, `amu-native-aarch64` (`c-abi-slice`, `framed-ipc-dag-cbor`, or `carv2-range-boundary`) | Shares identical canonical DAG-CBOR bytes, CIDv1 digests, CARv2 `0x0401` archives, and golden test vectors; passes `verifyBridgeConformance` |
| **`(a)` Optional Wasm Binding** | `kotobase-direct-binding` | `wasm-component` (`wasm-canonical-abi`) | Strictly optional (`wasmRequired: false`), never privileged; passes the exact same `verifyBridgeConformance` suite |

### 5.2 Wire Boundary Rules

1. **Zero Wasm-Only Memory Assumptions**: Every boundary exchanges immutable byte slices (`Uint8Array` / `(ptr, len)` C slice / CARv2 byte ranges) — never linear-memory offsets or JS heap references.
2. **Exact `I64` Preservation**: Signed 64-bit integers (`-(2^63)..(2^63 - 1)`) cross boundaries as CBOR 64-bit integers, Arrow `int64` LE buffers, or JS `bigint` — NEVER rounded through IEEE-754 53-bit `Number`.
3. **Bit-Exact `F64` Preservation**: Finite binary64 floats cross DAG-CBOR as `{"f64": <8-byte BE>}` and Column DAG chunks as contiguous 8-byte BE buffers, preserving `-0.0` (`8000000000000000`) and refusing NaN/Inf fail-closed.
4. **Framed RPC Envelope (`yataverse.kotobase.bridge/v1`)**: `encodeBridgeWireFrame` / `decodeBridgeWireFrame` encode requests and responses as `uint32 LE byteLength || canonical_dag_cbor(envelope)` — directly consumable across Amu native C/FFI slices, stdio/Unix-socket IPC, or Wasm byte buffers.

### 5.3 Cross-Implementation Golden Vectors (Byte-for-Byte Verified vs `KOTOBA-984`)

Every `(b)` and `(a)` implementation MUST reproduce the exact CIDs and digests below:

| Golden Vector | Expected Canonical CIDv1 / Digest |
| --- | --- |
| Prolly Tree (`k00000..k00399 -> 0..399`, `targetChunk=32`, history-independent) | `bafyreict4d64gmmt6j33twjd5edmjckp65kxzrbd26tiyqwjhjqhuo3pom` |
| Incremental Merkle B+ Tree (Replica A: `0..299` then `300..399`, `pageSize=32`) | `bafyreifi2ojcei3onaadi3yu6eljn5o65pukub2rthzdkwtfcrfvppxlam` |
| Incremental Merkle B+ Tree (Replica B: `100..399` then `0..99`, `pageSize=32`) | `bafyreigxhzjenlxcrhr766q2jzpthduqgqwv3uk3ih7tkiksxquy3lenoe` |
| Real Corpus `row-dag:single-root` (`kotoba-lang@a8722ba3`, `ps=128`) | `bafyreibfobrqpuy7vnnmeegynkj4fmllixcbrrelz2pvbfnjypdyxdwg2a` |
| Real Corpus `column-dag:single-root` (`kotoba-lang@a8722ba3`, `ps=128`) | `bafyreigsrluvzx5at6bkkeu4p3wd63r6hzefp2vq2euvpeaq4tylcllzgu` |
| Real Corpus `paged-csr:single-root` (`kotoba-lang@a8722ba3`, `ps=128`) | `bafyreifx7gocmnkklgl4sot4le6aletds4jmqxngn6t2ehxzcagllaxlnq` |
| Real Corpus `merkle-bplus:single-root` (`kotoba-lang@a8722ba3`, `ps=128`) | `bafyreiffrk4oczk2zeaorz76ycfejbav6uxp5anrxoyqwipktc5qmdie6i` |
| Real Corpus `prolly-tree:single-root` (`kotoba-lang@a8722ba3`, `ps=128`) | `bafyreibcqbgnlqjfl2fdrqgokl3pfoday7rpsna7fpwlksput3ajf326ry` |
| 6-Entity Golden Fixture CARv2 (`0x0401`, `18,060` bytes, `dataSize=16259`, `indexOffset=16310`) SHA-256 | `be96db50939cd5ab9b2dbdd272561dd79ca49dc4a59615bccf1afc852b60ddd7` |
| Exact `I64` beyond `±2^53` | `9007199255975559`, `-9007199262395313` |
| Bit-exact `F64` raw8 BE hex | `3fc2492492492492` (`1/7`), `8000000000000000` (`-0.0`) |

---

## 6. Security, Integrity & Fail-Closed Boundaries

All readers and writers MUST enforce the following fail-closed refusal codes:

| Security Boundary | Mandatory Behavior | Structured Refusal Code |
| --- | --- | --- |
| **Block Content Integrity** | Every block read from in-memory store, CARv2 indexed lookup, or contiguous range read MUST pass constant-time SHA-256 digest verification against its CIDv1 | `:block/cid-mismatch` |
| **CARv2 Index Untrusted Hint** | `0x0401` index offsets are `:carv2-role :indexed-transport-not-authority`; readers always re-parse the frame CID at the target offset and verify the block SHA-256 | `:block/cid-mismatch` / `:car/truncated` |
| **Encrypted / Blinded Ordered Map Guard** | Any range scan (`[lo, hi)`) against a view declaring `comparator: ":opaque-unordered"` MUST refuse rather than returning ciphertext-order ranges | `:kotobase.storage/opaque-unordered-range-refused` |
| **CIDv0 Rejection** | Any `Qm...` string or `0x12 0x20` raw multihash frame in CARv2 or DAG-CBOR tag 42 MUST fail closed | `:car/cidv0-rejected` |
| **CID-Kind Domain Separation** | Substituting one CID kind into another typed slot (e.g. `:cid/source-form` into `:cid/definition-v2` or `:cid/ontology`) MUST fail closed | `:oac/cid-kind-conflation` |
| **Non-Finite IEEE-754 Float** | `NaN`, `+Infinity`, `-Infinity` (number or raw8 bit pattern) MUST fail closed | `:ipld/non-finite-f64` / `:cbor/non-finite-float` |
| **Unknown ADL Version** | Any manifest with `adlVersion !== 1` MUST fail closed so generic readers never misinterpret future layouts | `:snapshot-v2/unsupported-adl-version` |
| **L0/L1 OaC Purity & Authority** | Reader macros (`#?`, `#(`, `#_`, `'`, `` ` ``, `^`, `#tag`), unknown declaration heads, `:cid-possession` authority claims, or effectful actions without capabilities MUST fail closed | `:oac/non-pure-form-syntax`, `:oac/unknown-declaration-head`, `:oac/authority-mint-from-cid`, `:oac/action-missing-capability` |

### 6.1 Per-Page AEAD Encryption Design (Replacing Whole-CAR JWE Without Convergent Encryption)

Whole-CAR JWE (`snapshot/v1`) forces clients to download and decrypt the entire snapshot before reading a single entity. `snapshot/v2` replaces whole-CAR JWE with **per-page AEAD (`AES-256-GCM`)**:

1. **Zero Convergent Encryption (`convergentForbidden: true`)**: Every encrypted page uses a fresh cryptographically random 96-bit nonce (`globalThis.crypto.getRandomValues(new Uint8Array(12))`) — NEVER derived from plaintext or CID — preventing confirmation-of-a-file attacks on low-entropy pages.
2. **Canonical AAD Binding (`yataverse.snapshot-v2.page-aad/v1`)**: Each page's AEAD Additional Authenticated Data is canonical DAG-CBOR binding `{ schema, snapshot_epoch, view_kind, page_index, plaintext_cid }`, preventing cross-snapshot, cross-view, or cross-page ciphertext swapping.
3. **Dual Integrity Verification**: Decryption verifies the 128-bit GCM authentication tag first (`:snapshot-v2/aead-auth-failed` on any tamper), then verifies `verifyBlock(plaintextCid, plaintext)` before releasing bytes to the query layer.
4. **Private Range Queries**: Encrypted ordered indexes MUST declare `comparator: ":opaque-unordered"` so servers never evaluate range predicates over ciphertext; authorized clients fetch and decrypt only the needed pages in bounded local memory.

---

## 7. Phase 4 Full Integration Components (`src/snapshot-v2/`)

All core modules under `src/snapshot-v2/` (`codec.mts`, `carv2.mts`, `oac-projection.mts`, `layouts.mts`, `bridge-contract.mts`, `private-pages.mts`, `commit-dag.mts`, `store-persistence.mts`, `sql-table-adapter.mts`, `native-bridge-client.mts`, `index.mts`) maintain **strictly zero `node:*` imports** so they run identically in Node 22/24 and Cloudflare `workerd`. Optional Node.js host adapters are isolated in `fs-persistence.mts` and `native-subprocess.mts`.

### 7.1 Per-Page AEAD Private CARv2 Packaging (`src/snapshot-v2/private-pages.mts`)
- `encryptPrivatePageBlock` / `decryptPrivatePageBlock` wrap every page block in canonical DAG-CBOR (`yataverse.snapshot-v2.encrypted-page/v1`) using WebCrypto AES-256-GCM with fresh random 96-bit nonces (`convergentForbidden: true`) and canonical `yataverse.snapshot-v2.page-aad/v1` AAD binding.
- `sealPrivateSnapshotV2` packs encrypted pages + opaque directory (`yataverse.snapshot-v2.private-directory/v1`) into CARv2 `0x0401` with `views.prollySelective.comparator = ":opaque-unordered"`, guaranteeing zero plaintext leakage in archive bytes.
- `openPrivateSnapshotServerView` serves verified ciphertext blocks while refusing any server-side ordered range query fail-closed with `:kotobase.storage/opaque-unordered-range-refused`.
- `openPrivateSnapshotV2` lazily fetches and decrypts ONLY the pages touched by `pointLookup`, `rangeScanByteSize`, `projectColumns`, and `traverse2Hop` via `SyncRangeReader` or `AsyncRangeReader`.

### 7.2 Canonical Commit DAG & Monotonic Additive Schema Evolution (`src/snapshot-v2/commit-dag.mts`)
- Implements `kotobase.logical-commit/v1` (0..1 parents, preserving v1 commit identity when optional view roots are omitted) and `kotobase.logical-commit/v2` (2..16 strictly ascending printable-ASCII parent CIDs, causal `epoch = 1 + max(parent epochs)`, `merge_policy = "kotobase.merge/v1"`).
- Optional typed additive view roots: `oac_schema_cid`, `prolly_root`, `column_root`, `csr_root`, `snapshot_v2_manifest_cid`, and `schema_evolution_chain`.
- Resolves `ADR-2610101200` monotonic additive schema evolution: `classifySchemaEvolution` structurally verifies that `'additive'` steps only add classes/properties/relations/index roles or relax optionality without altering existing types, cardinalities, or primary keys.
- `mergeCommits` deterministically merges concurrent branches with compatible additive schema lineages, resolving `:one` attributes via `(epoch, commitCid)` LWW and `:many` attributes via causal set-union, while failing closed on breaking schema divergence (`:commit/incompatible-schema-evolution`), forged epochs (`:commit/invalid-epoch`), unsorted parents (`:commit/unsorted-parents`), fan-in `> 16` (`:commit/fan-in-exceeded`), unrelated histories (`:commit/unrelated-histories`), missing parents (`:commit/missing-parent`), or cycles (`:commit/cycle-detected`).

### 7.3 `SnapshotV2OntologyStore` & Atomic Disk Persistence (`src/snapshot-v2/store-persistence.mts`, `fs-persistence.mts`)
- Content-addressed persistence engine accepting OaC-projected (`projectOacToSnapshotV2`) or `@osdk/maker` `OntologyModel` definitions with full CRUD (`addObject`, `modifyObject`, `deleteObject`, `addLink`, `deleteLink`), `validateOnly` dry-run mode, branches, `evolveSchemaOnBranch`, deterministic `mergeBranches` (`logical-commit/v2`), verified time-travel `checkout(commitCid)`, and lossless `importLegacyObjectsSnapshot` / `exportLegacyObjectsSnapshot` adapters for legacy `objects.json`.
- `saveSnapshotV2StoreToDir` / `loadSnapshotV2StoreFromDir` persist sealed CARv2 `0x0401` packs write-once (`packs/<manifestCid>.car`), commit blocks (`commits/<commitCid>.cbor`), and atomic temp-file-renamed `heads.json`, verifying every CID on reload.

### 7.4 Worker / SQL Adapter, `basisCid`-Keyed Index Cache & OaC Metadata (`src/snapshot-v2/sql-table-adapter.mts`, `oac-projection.mts`)
- `createHttpRangeReader` (HTTP `Range: bytes=start-end`) and `createR2RangeReader` (Cloudflare R2 `bucket.get(key, { range })`) provide instrumented `AsyncRangeReader` transports over `AsyncCarV2Reader`.
- `openSnapshotV2SqlTables` materializes `SqlTable` views compatible with `src/ontology-sql.mts` (`executeSql`, `explainSql`) and `src/osdk/sql-object-set-tables.mts`, supporting Column DAG zone-map pushdown (`byteSizeRange`, `eidRange`), column projection pushdown (`columns`), and Paged CSR link tables (`edges`, `requires`, etc.) + async `traverse2Hop`.
- `BasisCidSecondaryIndexCache` caches derived hash and half-open range secondary indexes in a bounded LRU keyed strictly by immutable `manifestCid` (`basisCid`), preventing stale-index invalidation bugs across commits and branches.
- `oac-projection.mts` parses and projects `:index-roles`, `:key-visibility`, `:storage-tier`, `:temporal-mode`, `:kotoba/Decimal128`, and `:kotoba/Vector` into `optimizationPlan` and `columnSchema`.

### 7.5 Target-Neutral `(a)` Framed-IPC & Subprocess Bridge Clients (`src/snapshot-v2/native-bridge-client.mts`, `native-subprocess.mts`)
- `createFramedWireServer` and `createFramedWireBridge` implement the complete `KotobaseSnapshotBridge` protocol over pluggable `(requestFrame: Uint8Array) => Uint8Array` length-prefixed DAG-CBOR frames (`encodeBridgeWireFrame` / `decodeBridgeWireFrame`), passing full `verifyBridgeConformance` with `KOTOBA_984_GOLDEN_VECTOR`.
- `createSubprocessNativeBridge` (Node-only) invokes external Amu native binaries (`amu-native-aarch64` / `amu-native-x86_64`) over stdin/stdout length-prefixed DAG-CBOR frames against the same conformance suite.
- `createFileBackedNativeBridge` (Node-only) invokes external native executables as `<command> --file <reqTmpPath> <resTmpPath>` with raw binary `uint32 LE || canonical_dag_cbor` frames, removing transient temp files in `finally` so arbitrarily large snapshots pass full `verifyBridgeConformance` without pipe buffer limits.

---

## 8. Track 3 Entry Wiring, AWAI-535 Cost-Based SQL Pushdown, Paged Vector ANN & OaC Migration Pilot

All new core modules (`sql-pushdown-planner.mts`, `vector-ann-index.mts`, `osdk-server-adapter.mts`, `foundry-object-set-adapter.mts`) maintain **strictly zero `node:*` imports** and bundle cleanly via `esbuild --conditions=workerd`. Node-only CLI automation is isolated in `cli-runner.mts`.

### 8.1 Additive Entry Wiring & Drop-In Adapters
- **CLI Runner (`src/snapshot-v2/cli-runner.mts`)**: Standalone & exportable CLI (`node src/snapshot-v2/cli-runner.mts <build|verify|inspect|sql|query|migrate-v1>`) supporting SHA-256 + BLAKE3 CARv2 `0x0401`, Per-Page Zstd, Per-Page AEAD encryption, automatic CARv1-vs-CARv2 version detection (`detectSnapshotCarVersion`), and `migrate-v1` migration from CARv1 snapshots, legacy `objects.json`, or `spec.json`.
- **Loopback OSDK Server Adapter (`src/snapshot-v2/osdk-server-adapter.mts`)**: `SnapshotV2OsdkStoreAdapter` and `createSnapshotV2OsdkPersistence` provide a drop-in `persistence: 'snapshot-v2'` adapter wrapping `SnapshotV2OntologyStore` with `EditPlanner`, `VALIDATE_ONLY`, subscriber notifications, branch merge, time-travel checkout, sealed CARv2 export, and `toSqlSnapshot()` compatibility with `src/ontology-sql.mts`.
- **Foundry ObjectSet v2 Adapter (`src/snapshot-v2/foundry-object-set-adapter.mts`)**: `openCarObjectSetV2`, `isCarV2Bytes`, `detectSnapshotContainerFormat`, and `dispatchCarObjectSet` provide partial-range CARv2 hydration over HTTP Range / R2 / Tiered readers with `maxRows` scan bounds, CSR `followLink` / `traverse2Hop`, and CARv1 fallback dispatch.

### 8.2 AWAI-535 Cost-Based SQL Pushdown Planner (`src/snapshot-v2/sql-pushdown-planner.mts`)
- `planSnapshotV2Query(reader, query, costPolicy)` and `executeSnapshotV2Query(reader, query, costPolicy)` accept explicit caller-supplied `CostPolicyWeights` (`rangeRttCost`, `perByteDecodeCost`, `perBlockHashVerifyCost`, `zoneMapSkipRatio`, `hopCost`, `perRowEvalCost`; transparent reference defaults in `CALLER_DEFAULT_COST_POLICY`).
- Deterministically routes among:
  1. `prolly-pk-point-lookup` (`eid = ?` via Selective Prolly `EAVT`)
  2. `column-dag-zone-map-scan` (`[lo, hi)` zone-map row-group pruning + column projection reading only referenced columns and overlapping row groups)
  3. `prolly-avet-index-scan` (high-selectivity point/narrow range via Prolly `AVET`)
  4. `paged-csr-handle-join` (Handle-hydrated Paged CSR multi-hop traversal + entity hydration)
- Emits an inspectable `PhysicalPlanReceipt` (`yataverse.snapshot-v2.plan-receipt/v1`) recording `chosenOperator`, `estimatedCost`, itemized candidate costs, `actualBlocksRead`, `actualBytesFetched`, `skippedRowGroups`, and immutable `basisCid`, verified identical to `executeFullScanReference`.

### 8.3 Paged Vector ANN Index on IPLD / CARv2 (`src/snapshot-v2/vector-ann-index.mts`)
- Schema `yataverse.snapshot-v2.vector-ann/v1` with deterministic seeded k-means++ clustering over `Float32Vector` entities into `K` cluster pages.
- Root directory DAG-CBOR block stores `dimension`, `metric` (`cosine` | `l2` | `dot`), `clusterCount`, `centroidBlockCid`, and `clusterPages: [{ clusterId, count, blockCid, minEid, maxEid }]`.
- Each cluster page is a `raw` (`0x55`) binary block (`uint32 LE count || count * int64 LE eids || count * dim * float32 LE vectors`), optionally Per-Page Zstd-compressed and packed in CARv2 `0x0401` (SHA-256 or BLAKE3).
- `searchVectorAnn` and `searchVectorAnnAsync` fetch only the root directory, centroid matrix, and `nprobe` nearest cluster blocks via partial CARv2 range reads with mandatory CID verification, proving measured recall@K vs `exactBruteForceVectorSearch` and reduced byte transfer.
- Fail-closed codes: `:vector/dimension-mismatch`, `:ipld/non-finite-f64`, `:vector/unsupported-metric`, and `:block/cid-mismatch`.

### 8.4 Real `kotoba/oac/v1` SSOT Migration Pilot (`src/snapshot-v2/oac-fixtures/`)
- Canonical pure L0/L1 `kotoba/oac/v1` S-form definitions for three production Yataverse ontologies:
  1. `src/snapshot-v2/oac-fixtures/awai-fs.kotoba` (`src/osdk/fixtures/awai-fs.model.json`)
  2. `src/snapshot-v2/oac-fixtures/storage-formats.kotoba` (`examples/storage-formats/spec.json`)
  3. `src/snapshot-v2/oac-fixtures/yataverse-architecture.kotoba` (`examples/yataverse-architecture/yataverse-architecture.model.json`)
- Deterministic projection via `projectOacToSnapshotV2` achieves exact parity across every `objectType`, `primaryKey`, property type, and link, emits selective index policies (`:index-roles`, `:key-visibility`, `:storage-tier`, `:temporal-mode`) and explicit `lossDeclarations`, and round-trips through `SnapshotV2OntologyStore`.
