# Mail & Hozon Dedicated Key Separation, DEK Hierarchy & Crypto-Shredding Design

- **Authority**: Owner decision (2026-12-31, `item:1698` `e32879`, option 4): issue dedicated mail page key and bucket-scoped R2 read-only token, and design deletion via crypto-shredding.
- **Tracking**: `AWAI-4778`, `AWAI-4011` (`YUBIN-5.7`), `AWAI-117`.
- **Guardrails**: `ADR-0031` (zero Durable Objects), `ADR-0093` (zero secrets in prompts, chat, argv, git, or receipts), `b2BackedOnly=true`, `r2Used=false`, `fullTextBytesHeld=0`, `commercialOk=false`.
- **Wire Compatibility**: Zero changes to `src/snapshot-v2/*` wire format or `AWAI-4533` Collection-1 packs.

## 1. Explicit E2E & Storage Ownership Boundaries (`AWAI-4011`)

1. **Not End-to-End in Transit for SMTP (`AWAI-4011` #2)**:
   - Inbound/outbound internet SMTP mail **is not end-to-end encrypted in transit**; external relays may observe plaintext MIME (TLS in transit protects hop-to-hop only).
   - Zero-access encryption at rest begins **after** inbound sealing wraps payloads under the owner's X25519 public key (`AES-256-GCM` + `HKDF-SHA256`), and Yataverse / Backblaze B2 never hold decryption keys.
   - Server-side operators and storage hosts see only ciphertext envelopes, per-page AES-256-GCM CARv2 blocks, and opaque metadata inside encrypted pages (`comparator: ':opaque-unordered'`).
2. **No Duplicate Storage Ownership (`AWAI-4011` #5)**:
   - **Canonical archive**: Backblaze B2 `yataverse-blocks` under `ipld/snapshot-v2-private-packs/<packCid>` (`b2BackedOnly=true`, `r2Used=false`).
   - **Transient ingest buffer**: Cloudflare R2 `itonami-mail-relay` is read-only ingest input only (never a target pack store).

## 2. Domain Key Separation & Credential Readiness

| Key / Credential | Location & Mode | Fingerprint / Suffix | Scope & Purpose |
|---|---|---|---|
| `mail-snapshot-page-key.hex` | `~/.config/yataverse/mail-snapshot-page-key.hex` (`0600`) + Kagitaba `fleet` (`yataverse mail-snapshot-page-key-v1`) | `sha256:f3bb374dab85546a` | Dedicated 32-byte AES-256-GCM page key for Mail & Hozon `snapshot-v2` packs |
| `snapshot-page-key.hex` (`AWAI-4533`) | `~/.config/yataverse/snapshot-page-key.hex` (`0600`) + Kagitaba `fleet` | `sha256:e70177941cd2ed60` | Unchanged Collection-1 key; **never reused for mail** |
| `yataverse-gateway` | `~/.config/yataverse/gateway-key.json` (`0600`) | `00003a` | B2 `yataverse-blocks` / `ipld/`, `readFiles` + `writeFiles` + `listBuckets` (`HEAD` missing = `404`) |
| `yataverse-retention-verifier-ro` | `~/.config/yataverse/archive-verifier-key.json` (`0600`) | `00003d` | B2 `yataverse-blocks` / `ipld/`, `readFiles` + `readFileRetentions` + `listBuckets` (`HEAD` missing = `404`) |
| `yataverse-retention-lock` | `~/.config/yataverse/archive-lock-key.json` (`0600`) | `00003c` | B2 `yataverse-blocks` / `ipld/`, `readFiles` + `writeFiles` + `readFileRetentions` + `writeFileRetentions`; **`listBuckets` intentionally omitted** (`docs/gateway-b2-key.md` §2/§4c), so `HEAD` to a missing CID returns HTTP `403` by design |
| `r2-mail-relay-ro.json` | Pending (`~/.config/yataverse/r2-mail-relay-ro.json`, `0600`) | Absent as of 2026-12-31 | Bucket-scoped `itonami-mail-relay` **Object Read** only S3 API token for automated prefix listing (`ListObjectsV2` + `GetObject`) |

### Fail-Closed Resolver Rules (`src/mail-hozon-adapter.mts`)

- `resolvePageKeyHandle()` with no explicit handle checks `~/.config/yataverse/mail-snapshot-page-key.hex` first:
  - Missing (`ENOENT`) -> falls back to `loadSnapshotPageKey()` (`snapshot-page-key.hex`) for backward compatibility.
  - Present with non-`0600` mode or symlink -> fails closed (`mail-sync-credential-file-permissions` / `mail-sync-credential-file-invalid`); **never** falls back silently.
  - Present with bytes matching `snapshot-page-key.hex` -> fails closed (`mail-sync-page-key-collision`).
- `probeCredentialReadiness()` emits `keySeparation.status` as `'separated' | 'key-collision' | 'shared' | 'missing'`, plus `mailDedicatedPageKeyFingerprint`, `distinctFromLeakSnapshotPageKey`, and `kagitabaVaulted` (zero raw key material).

## 3. Per-Inbox / Per-Epoch DEK Hierarchy (`src/mail-crypto-shredding.mts`)

```mermaid
flowchart TD
    Root["Owner Root / Master Key (Host Keystore / Kagitaba, ADR-0093)"]
    Wrap1["Wrapped DEK Envelope (inbox A, epoch 1, policyWindow)"]
    Wrap2["Wrapped DEK Envelope (inbox A, epoch 2, policyWindow)"]
    Wrap3["Wrapped DEK Envelope (inbox B, epoch 1, policyWindow)"]
    Dek1["CSPRNG 32B DEK (A, e1)"]
    Dek2["CSPRNG 32B DEK (A, e2)"]
    Dek3["CSPRNG 32B DEK (B, e1)"]
    Pack1["Immutable B2 CARv2 Pack (snapshot-v2 pages, A/e1)"]
    Pack2["Immutable B2 CARv2 Pack (snapshot-v2 pages, A/e2)"]
    Pack3["Immutable B2 CARv2 Pack (snapshot-v2 pages, B/e1)"]

    Root -->|"HKDF-SHA256 + AES-256-GCM (or X25519-HKDF)"| Wrap1
    Root -->|"HKDF-SHA256 + AES-256-GCM (or X25519-HKDF)"| Wrap2
    Root -->|"HKDF-SHA256 + AES-256-GCM (or X25519-HKDF)"| Wrap3
    Wrap1 --> Dek1 --> Pack1
    Wrap2 --> Dek2 --> Pack2
    Wrap3 --> Dek3 --> Pack3
```

### Why Wrapped CSPRNG DEKs Instead of Deterministic HKDF Derivation

If epoch DEKs were derived deterministically from `Owner Master Key`, deleting a single inbox/epoch record would **not** prevent re-derivation from the master key. Generating each `(inboxId, epochId, policyWindow)` DEK from 32 CSPRNG bytes and **wrapping** it under the owner master credential guarantees that destroying the wrapped DEK record permanently renders the corresponding immutable Backblaze B2 ciphertext unrecoverable — even to the owner master key holder.

### Scope Binding & Wrapped Envelope

- `scopeDigest = SHA-256(canonicalJson({ schema, inboxId, epochId, policyWindow }))`
- `epochKeyId = "mdek:" + scopeDigest.slice(0, 24)`
- `policyWindow` commits `{ startsAt, expiresAt, bodyRetentionDays, metadataRetentionDays }` (default policy per `AWAI-4011`: body `30` days, metadata `90` days).
- Wrapped envelope stores only opaque `scopeDigest`, `epochKeyId`, salt/ephemeral pub, nonce, AEAD ciphertext, truncated `dekFingerprint`, and `policyWindow` — zero raw `inboxId`, `epochId`, or keys.
- Supported wrap algorithms:
  - `hkdf-aes-256-gcm` (symmetric master key + random 32B salt + AAD bound to `scopeDigest|dekVersion|wrapAlg`).
  - `x25519-hkdf-aes-256-gcm` (ephemeral X25519 + owner X25519 public key + AAD bound to `scopeDigest|dekVersion|wrapAlg|ephPub|ownerPub`).
- Cross-inbox, cross-epoch, or altered `policyWindow` unwrap/open attempts fail closed with `mail-dek-scope-mismatch` or `mail-dek-unwrap-auth-failed`.

## 4. Crypto-Shredding Erasure Workflow (`YUBIN-5.7`)

1. **Trigger**: owner erasure request, `retention-window-expired` (`30d` body / `90d` metadata), key rotation retirement, or incident revocation.
2. **In-memory zeroization**: every cached `Uint8Array` DEK buffer tracked for `scopeDigest` is overwritten with zeros (`fill(0)`).
3. **Wrapped record destruction & copy check**: delete the active wrapped DEK envelope from keystore/vault and verify `remainingWrappedCopies === 0` (including external backup/replica checkers; fails closed with `mail-dek-remaining-copies-detected` if any copy remains).
4. **Permanent revocation**: record `scopeDigest` in the shredded-epoch set; subsequent `openEpochDek`, `unwrapEpochDek` (even with a stale envelope copy), `openMailEpochPayload`, and re-provisioning fail closed with `mail-epoch-dek-shredded`.
5. **Immutable B2 effect**: ciphertext in B2 CARv2 packs becomes permanently unrecoverable (`:snapshot-v2/aead-auth-failed` on attempts with sibling DEKs or owner master key), while sibling epochs and inboxes remain readable.
6. **Tombstone-free audit receipt (`MailCryptoShredReceipt`)**:
   - Records only `schema`, `epochKeyId`, `scopeDigest`, `reason`, `erased: true`, `inMemoryKeyZeroed: true`, `remainingWrappedCopies: 0`, `tombstoneFree: true`, `piiRetained: false`, `b2ImmutableCiphertextUnrecoverable: true`, `erasedAt`, optional `compactionScheduledAt`, and `receiptDigest`.
   - Zero `inboxId`, zero `epochId`, zero `messageId`, zero sender/recipient/subject tombstones (per `AWAI-4011` #4: mail tombstones themselves leak metadata).
7. **Compaction epoch schedule (optional)**: schedule background epoch compaction (`compactionScheduledAt`) to expire unreferenced immutable B2 ciphertext blocks once retention/lock windows elapse. Backup/replica expiry windows follow the same DEK copy-destruction deadline.

## 5. Metadata Correlation Hardening

Implemented as deterministic helpers in `src/mail-crypto-shredding.mts`:

- **`bucketReceivedAt(isoUtc, bucketMinutes = 60)`**: floors UTC ISO timestamps to fixed time buckets (e.g., hourly `60m` or daily `1440m`) to reduce arrival-timing correlation.
- **`selectCarV2PaddingBucket(actualBytes, buckets)` / `computeCarV2PaddingBytes(...)`**: pads CARv2 pack sizes up to discrete buckets (`64 KiB`, `256 KiB`, `1 MiB`, `4 MiB`, `16 MiB`, then `16 MiB` multiples) to mask exact message/pack byte lengths.
- **`deriveScopedSourceMessageDigest(hmacKey32, scope, rawSourceMessageDigestHex)`**: derives a scope-isolated `HKDF-SHA256` subkey and computes `HMAC-SHA256`, breaking cross-inbox and cross-epoch correlation of shared `sourceMessageDigest` values.

## 6. Hybrid Post-Quantum Interface (`AWAI-117`)

`MailHybridKemProvider` (`MAIL_PQ_HYBRID_KEM_INTERFACE_VERSION = 'x25519-mlkem768-reserved/v1'`) defines the future `encapsulate` / `decapsulate` contract for hybrid `X25519 + ML-KEM-768` DEK wrapping. Selecting `alg: 'x25519+ml-kem-768'` fails closed with `mail-dek-pq-hybrid-not-provisioned` until PQC dependencies, test vectors, and audits are approved.

## 7. Live B2 Key-Separation Canary Proof (2026-12-31)

- **Pack CID / Manifest CID**: `bafyreiftmmeel4fiqnzleugt7dae5mxjcplqcg4u3voaq7uic2lmr5pyjm`
- **Object Key**: `yataverse-blocks` / `ipld/snapshot-v2-private-packs/bafyreiftmmeel4fiqnzleugt7dae5mxjcplqcg4u3voaq7uic2lmr5pyjm`
- **Validation Digest**: `c9822009fc917ba1f0ea0d7a6c29a658647b298d27b42299e3389387ff1f02ad`
- **Archive**: `18440` B, SHA-256 `ea5c86bb0593508f0d1ea36a1447c57a484dbbfaf7b41941d47df77cc8f03951`, `31` encrypted pages, `pagesDecryptedOnOpen: 0`.
- **Verifier Readback (`00003d`)**: SigV4 `HEAD` `200` (`18440` B), `Range: bytes=0-50` `206` (`51` B), full `GET` `200` SHA-256 exact match, SQL exact `17` allowlisted columns (`b2BackedOnly: true`, `r2Used: false`), `0` raw byte leak hits across synthetic markers and both keys.
- **Negative Control (`AWAI-4533` `snapshot-page-key.hex`, `sha256:e70177941cd2ed60`)**:
  - `pointLookup(1n)` -> `:snapshot-v2/aead-auth-failed`
  - `executeSql('SELECT * FROM mail_message_index')` -> `:snapshot-v2/aead-auth-failed`

## 8. Remaining Operational Step (`r2-mail-relay-ro.json`)

Until a bucket-scoped R2 Object Read API token is minted in Cloudflare Dashboard (`cloud-kotoba`, account `4da88288dc30d9ee257f319d3c33ecf0`, bucket `itonami-mail-relay`, permission **Object Read** only) and stored as mode `0600` at `~/.config/yataverse/r2-mail-relay-ro.json` (plus vaulted in Kagitaba `fleet`), automated R2 prefix listing remains disabled (`readiness.r2S3ReadOnlyPrefixListReady: false`). Live automated deletion/compaction scheduling wired to the host keystore also remains to be integrated in a follow-up PR; `AWAI-4778` and `AWAI-4011` stay `In Progress`.
