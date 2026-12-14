# Snapshot v2: CARv2 `0x0401` Multi-Hash (SHA-256 + BLAKE3) & Runtime-Neutral Per-Page Zstd Compression

- **Linear Issue**: `AWAI-4435`
- **Modules**:
  - `src/snapshot-v2/codec.mts` (SHA-256 `0x12` + opt-in BLAKE3-256 `0x1e` via `@noble/hashes/blake3.js`)
  - `src/snapshot-v2/carv2.mts` (CARv2 `MultihashIndexSorted` `0x0401` multi-bucket encoder/decoder)
  - `src/snapshot-v2/zstd-pure.mts` (pure-TypeScript RFC 8878 Zstandard decoder, zero `node:*` imports)
  - `src/snapshot-v2/page-compression.mts` (canonical DAG-CBOR `yataverse.snapshot-v2.compressed-page/v1` envelope & 1/16 savings rule, zero `node:*` imports)
  - `src/snapshot-v2/zstd-node-codec.mts` (isolated Node.js `node:zlib` adapter, NOT re-exported from `index.mts`)
  - `src/snapshot-v2/layouts.mts` (opt-in per-page compression in `BlockStore`, `writeSnapshotV2`, and `openSnapshotV2`)

---

## 1. CARv2 `MultihashIndexSorted (0x0401)` Multi-Hash Specification

### Default Fail-Closed Policy
When options are omitted (`allowBlake3: false`, default):
- `verifyBlock(cid, payload)` accepts **SHA-256 (`0x12`, 32 bytes) only** and fails closed with `:unsupported-multihash` on BLAKE3 (`0x1e`).
- `encodeMultihashIndexSorted`, `decodeMultihashIndexSorted`, `encodeCarV2` / `packCarV2`, `openCarV2Sync` / `CarV2Reader`, and `openCarV2Async` / `AsyncCarV2Reader.open` fail closed with `:carv2/blake3-index-forbidden` on BLAKE3 (`0x1e`).
- Existing `KOTOBA-984` SHA-256-only golden vectors remain **100% byte-identical**.

### Opt-In Multi-Hash (`{ allowBlake3: true }` or `{ allowedMultihashes: [0x12, 0x1e] }`)
When opted in, the official IPLD CARv2 `MultihashIndexSorted (0x0401)` wire format is emitted and verified:

```text
uvarint(0x0401)                 // 2 bytes: 0x81 0x08
u32le(numCodes)                 // 1 or 2; strictly ascending by mhCode
for each bucket (0x12 before 0x1e):
  u64le(mhCode)                 // 0x12 (sha2-256) or 0x1e (blake3-256)
  u32le(numWidths)              // 1
  u32le(width)                  // 40 (32-byte digest + 8-byte u64le payloadOffset)
  u64le(runLenBytes)            // 40 * count (exact byte length of the sorted table)
  entries[count]:               // sorted lexicographically ascending by 32-byte digest
    digest[32]                  // raw 32-byte multihash digest
    u64le(payloadOffset)        // byte offset relative to CARv1 dataOffset (51)
```

### Fail-Closed Invariants
Decoding and reading reject all of the following with typed `SnapshotV2Error` codes:
- `numCodes === 0` (`:car/empty-index`)
- Unsorted multihash buckets (`:car/index-unsorted-codes`)
- Duplicate multihash code (`:car/index-duplicate-code`)
- Disallowed BLAKE3 bucket when `allowBlake3` is false (`:carv2/blake3-index-forbidden`)
- Unknown multihash code (`:car/unsupported-index`)
- `width !== 40` / digest width `!== 32` (`:car/invalid-index-width`)
- Unsorted digest entries within a bucket (`:car/index-unsorted`)
- Truncated buffers (`:car/index-overruns-buffer`) or trailing bytes (`:car/index-trailing-bytes`)
- `totalRecordCount > maxRecords` (`:car/index-max-records`, default `1_000_000`)
- Non-zero CARv2 header `characteristics` (`:car/unsupported-characteristics`)
- 1-bit tamper on any SHA-256 or BLAKE3 block (`:block/cid-mismatch`)

---

## 2. Reproducible Mixed SHA-256 + BLAKE3 CARv2 `0x0401` Golden Vector

Designed for byte-for-byte cross-verification with `network-awai/awai-fs` (Rust / Android / `workerd`).

### Input Blocks (in write-locality order)
| # | Role | Codec | Multihash | Payload / DAG-CBOR | CIDv1 (base32lower) | `payloadOffset` | `fileOffset` |
|---|---|---|---|---|---|---:|---:|
| 0 | Root | `0x71` (`dag-cbor`) | `0x12` (`sha2-256`) | `{ schema: "awai.carv2-multihash.golden/v1", sha256_links: [b0, b2], blake3_links: [b1, b3] }` | `bafyreie25npnqsfkt7jgpaill4pl5feci5k7dgpbgmkbujugyisyuwq4ii` | `59` (`0x003b`) | `110` |
| 1 | `b0` | `0x55` (`raw`) | `0x12` (`sha2-256`) | UTF-8 `"awai-fs/sha256-block-0"` | `bafkreigmwem2455erd6qdqdjjrexhr6ys3ik3h2u5cy4h5m6kw6ggjhkl4` | `329` (`0x0149`) | `380` |
| 2 | `b1` | `0x55` (`raw`) | `0x1e` (`blake3-256`) | UTF-8 `"awai-fs/blake3-block-0"` | `bafkr4iemlekvqnlmokjxf4ujno4f3pekuujiwpehugrm44nizidxeds4ru` | `388` (`0x0184`) | `439` |
| 3 | `b2` | `0x55` (`raw`) | `0x12` (`sha2-256`) | UTF-8 `"awai-fs/sha256-block-1"` | `bafkreid4nwsukze6cm2snpy6m5r736zrhygul3oppy7aek62d77osgwitu` | `447` (`0x01bf`) | `498` |
| 4 | `b3` | `0x55` (`raw`) | `0x1e` (`blake3-256`) | UTF-8 `"awai-fs/blake3-block-1"` | `bafkr4idad4zom5u7pus7xb3wxrm6zyqz72ndemab6c2zznmwqqhxahfxgm` | `506` (`0x01fa`) | `557` |

### Archive Geometry & Frozen Digests
- **Total archive size**: `870` bytes
- **`dataOffset`**: `51` bytes (`11`-byte CARv2 pragma + `40`-byte CARv2 header, `characteristics = 0`)
- **`dataSize`**: `565` bytes
- **`indexOffset`**: `616` bytes
- **`indexSize`**: `254` bytes
- **Archive SHA-256**: `1663465bf0e4454d35f857ece49df364324bc45ec5cc6c4a314878867ddda64b`
- **Archive BLAKE3-256**: `935442b2839beb79c937fb79192487cf2f9bde02fc61840d6d26cc411d97bf2e`
- **Index (`0x0401`) SHA-256**: `880581688409b15fc05f3d961503f1105825e4fe5e5ae86932e50fecbb713555`

### Exact `0x0401` Index Bucket Breakdown (`254` bytes)
- Header (`6` bytes): `8108` (`uvarint(0x0401)`) + `02000000` (`numCodes = 2`)
- Bucket 0 (`0x12` SHA-256, `144` bytes):
  - `1200000000000000` (`mhCode = 0x12`), `01000000` (`numWidths = 1`), `28000000` (`width = 40`), `7800000000000000` (`runLen = 120 = 3 * 40`)
  - Sorted entries:
    1. `7c6da545649e133526bf1e6763fdfb313e0d45edcf7e3e022bda1ffee91ac89d` -> `payloadOffset = 447` (`b2`)
    2. `9aeb5ed848aa9fd267810b5f1ebe94824755f199e133141a2686c2258a5a1c42` -> `payloadOffset = 59` (`root`)
    3. `ccb119ae77a488fd01c0694c4973c7d896d0ad9f54e8b1c3f59e55bc6324ea5f` -> `payloadOffset = 329` (`b0`)
- Bucket 1 (`0x1e` BLAKE3-256, `104` bytes):
  - `1e00000000000000` (`mhCode = 0x1e`), `01000000` (`numWidths = 1`), `28000000` (`width = 40`), `5000000000000000` (`runLen = 80 = 2 * 40`)
  - Sorted entries:
    1. `601f32e6769f7d25fb8776bc59ece219fe9a323001f0b59cb596840f701cb733` -> `payloadOffset = 506` (`b3`)
    2. `8c591558356c729372f2896bb85dbc8aa5128b3c87a1a2ce71a8ca07720e5c8d` -> `payloadOffset = 388` (`b1`)

### Exact `0x0401` Index Hex (`254` bytes)
```text
8108020000001200000000000000010000002800000078000000000000007c6da545649e133526bf1e6763fdfb313e0d45edcf7e3e022bda1ffee91ac89dbf010000000000009aeb5ed848aa9fd267810b5f1ebe94824755f199e133141a2686c2258a5a1c423b00000000000000ccb119ae77a488fd01c0694c4973c7d896d0ad9f54e8b1c3f59e55bc6324ea5f49010000000000001e0000000000000001000000280000005000000000000000601f32e6769f7d25fb8776bc59ece219fe9a323001f0b59cb596840f701cb733fa010000000000008c591558356c729372f2896bb85dbc8aa5128b3c87a1a2ce71a8ca07720e5c8d8401000000000000
```

---

## 3. Runtime-Neutral Per-Page Zstd Compression

### Canonical DAG-CBOR Envelope (`yataverse.snapshot-v2.compressed-page/v1`)
```ts
{
  schema: 'yataverse.snapshot-v2.compressed-page/v1',
  alg: 'zstd',
  uncompressed_bytes: bigint,   // exact uncompressed byte length
  plaintext_cid: CidLink,       // CIDv1 of uncompressed block bytes
  payload: Uint8Array,          // standard RFC 8878 Zstandard frame
}
```

### Compression & Decompression Rules
1. **1/16 Savings Rule (matching `awai-graph-v1`)**:
   A block is wrapped in `yataverse.snapshot-v2.compressed-page/v1` **only if**:
   `compressedEnvelopeBytes.length * 16 < rawBytes.length * 15` (`< 15/16` of raw length).
   Otherwise the original uncompressed block is stored unchanged with its original CID.
2. **Zero-Config `workerd` Read Path**:
   `openSnapshotV2(source)` and `decodeCompressedPageEnvelope` default to the pure-TypeScript RFC 8878 decoder in `src/snapshot-v2/zstd-pure.mts` (zero `node:*` imports). Node.js writers can supply `createNodeZstdCodec().compress` from `src/snapshot-v2/zstd-node-codec.mts`.
3. **Fail-Closed Zip-Bomb & Integrity Guards**:
   - Enforces `uncompressed_bytes <= maxDecompressedBytes` (default `16 MiB`) **before** invoking the decompressor (`:snapshot-v2/decompressed-size-exceeded`).
   - Enforces `Window_Size <= maxWindowBytes` (default `16 MiB`) and `Frame_Content_Size <= maxOutputBytes` before allocating/decoding (`:zstd/window-too-large`, `:zstd/max-output-exceeded`).
   - Verifies optional RFC 8878 xxHash64 content checksum (`:zstd/checksum-mismatch`).
   - Verifies `decompressed.length === uncompressed_bytes` (`:snapshot-v2/decompressed-length-mismatch`).
   - Verifies `verifyBlock(plaintext_cid, decompressed)` (`:block/cid-mismatch`) before releasing bytes.
4. **CRIME/BREACH Encryption Guardrail**:
   When `encryptionMode === 'per-page-aead-aes-256-gcm'`, `writeSnapshotV2` refuses per-page compression by default (`:snapshot-v2/compression-with-encryption-forbidden`) unless `compression.allowWithEncryption: true` is explicitly passed.
5. **Backward Compatibility**:
   When `compression` is omitted from `writeSnapshotV2`, no `manifest.compression` field is emitted and output CIDs + CARv2 bytes are **100% byte-identical** to existing snapshots.
