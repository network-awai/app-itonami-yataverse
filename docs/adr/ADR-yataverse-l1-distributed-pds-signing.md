# ADR: Migration of Local Aozora PDS Signing Broker to Awai L1 Distributed Execution

- **Status**: Proposed (`2027-01-02`) — **Design & Ontology Decision Only** (`proposalOnly: true`, `grantsAuthority: false`)
- **Active Hold**: `item:1912` / `event e34843` (`2027-01-02 16:52 +10:00`): 「分散署名への移行設計を先に行う（第 4 話は待機）」. **No** broker startup, **no** key export/rotation, and **no** Episode 4 (`sanpun-okure-004`) post are authorized by this ADR.
- **English Cadence Directive**: `item:1912` / `event e34797`: 「第 4 話以降の英語版は毎週出す」 (applies after Episode 4 unblocking choice is settled).
- **Linear / Orca**: [`AWAI-4783`](https://linear.app/kotobalabs/issue/AWAI-4783) (related: `AWAI-4771`, `AWAI-4776`, `AWAI-4781`, `AWAI-4798`, `AWAI-4199`, `AWAI-4024`, `AWAI-4546`, `JUN-1848`)
- **Repository**: `network-awai/app-itonami-yataverse`
- **Decision Record**: [`docs/decisions/awai-4783-l1-distributed-pds-signing.json`](../decisions/awai-4783-l1-distributed-pds-signing.json) (`criteriaSet: design-default@2026-12-18.2`, `inputsDigest: 8b4a1eaf64e55127d8acdacbf2739a647d663d637235466effc750daa2d8d417`, `outcome: hold`, `requiresOwner: true`)
- **Related ADRs & Policies** (exact repository numbering):
  - `network-awai/network-awai-apex` `ADR-0012` (*Agent / bot の鍵主権と Cell の署名 custody*, accepted direction)
  - `network-awai/network-awai-apex` `ADR-0030` (*PC の設定と操作を bot が dango の権限内で制御する*, accepted direction)
  - `network-awai/network-awai-apex` `ADR-0061` (*Holochain-Free Kotoba L1 EVM Profile*)
  - `network-awai/network-awai-apex` `ADR-0062` (*Kotoba Form, IPLD, Amu, and Holochain-Free OaC 7-Stage Pipeline* — `MonItoAnchor.sol`, proposed)
  - `network-awai/network-awai-apex` `ADR-0063` (*Awai Persistent Actor Runtime*, proposed)
  - `network-awai/network-awai-apex` `ADR-0066` (*Trusted Yataverse Single-Signer Sequencer (Phase 1) and BFT Quorum Upgrade Path (Phase 2)* — `Inga` `2f+1` quorum, proposed)
  - `cloud-itonami/app-itonami-cloud-itonami-app` `ADR-0093` (*A credential is a card, not a message*, accepted `2026-09-09`; referenced across `west-manifest` and this repo)
  - `network-awai/app-kagitaba` vendored at [`ontology/vendor/awai-kagitaba/osdk/ontology.mts`](../../ontology/vendor/awai-kagitaba/osdk/ontology.mts) (`VaultItemMetadata`, `SecretLeaseRequest`, `LedgerAuditEntry`)
  - `com-junkawasaki/west-manifest` `docs/process-cycle/ontology/design-decision-policy.mts` & `owner-gates-policy.mts` (rules `29`, `30`, `31`, `34`, `35`)
  - Local reference harness: [`examples/executive-ontology/quorum/README.md`](../../examples/executive-ontology/quorum/README.md) (`AWAI-4781`, `AWAI-4798`) & [`inga-observation.md`](../../examples/executive-ontology/quorum/inga-observation.md)
  - Existing PDS docs: [`docs/pds-write-path.md`](../pds-write-path.md), [`docs/aozora-pds-yataverse.md`](../aozora-pds-yataverse.md)

> **ADR Numbering Note**: Task framing informally referenced "`ADR-0063` Phase 1 Trusted Sequencer → Phase 2 BFT quorum `Inga`". In `network-awai/network-awai-apex` `main`, `ADR-0063` defines the **Awai Persistent Actor Runtime** and **`ADR-0066`** defines the **Trusted Yataverse Single-Signer Sequencer (Phase 1) → `Inga` BFT Quorum (Phase 2)** upgrade path. This ADR cites the exact upstream ADR numbers (`ADR-0062`, `ADR-0063`, `ADR-0066`) without renumbering anything.

---

## 1. Context & Observed Baseline (`2027-01-02`)

### 1.1 Current Local Signing Architecture

`pds.yataverse.com` (`yataverse-pds` Worker + `yataverse-pds-relay` Durable Object) holds zero secret keys. Signing runs exclusively on `21mbp` via `scripts/pds-signing-broker.mts` driving `ops/keystore/se-p256.swift` (`SecureEnclave.P256.Signing.PrivateKey`, blobs wrapped in the macOS login Keychain under service `network.awai.yataverse-pds.se-key`).

Read-only inspection on `2027-01-02` observed:

- `GET https://pds.yataverse.com/xrpc/_health` returned:
  `{"version":"yataverse-pds/0.2.0","commit":"f848f0529e930873378fa6ae3533cccbfc65527e","writes":"on","relay":true,"brokers":0}`.
  Although `autostart.log` recorded opening the broker Terminal window on `2027-01-01T21:44:26.889Z`, **zero brokers are currently attached** — demonstrating the single-Mac availability SPOF directly.
- `GET https://pds.yataverse.com/xrpc/com.atproto.sync.listRepos` returned **8 active accounts** with live heads (`pds`, `gishi`, `honne`, `dokushinjutsu`, `hyoka`, `chikyukukan`, `angoshisan`, `mangaka`).
- `mangaka.pds.yataverse.com` holds **3** `app.bsky.feed.post` records (`3n5shlkljqk22`, `3n5sxeqoqns22`, `3n5t2sioprc22`); Episode 4 (`sanpun-okure-004`) has **not** been posted.
- `AWAI-4783` L1 anchoring currently runs only on an ephemeral loopback Anvil chain (`chainId: 31337`, `~/.local/state/itonami-mangaka/l1/{anvil-state.json,ledger.json}`), not a persistent or production L1 chain.

### 1.2 Critical Codebase Findings Discovered During Inspection

1. **Single `--key-ref` vs. Per-Bot `keyRef` Mismatch**:
   - `scripts/pds-signing-broker-autostart.mts` (`APPROVED`) launches a single persistent broker with `--key-ref yataverse-pds-prod --dids <all 8 DIDs>`. Because `scripts/pds-signing-broker.mts` binds a single `keyRef` to the relay WebSocket, that persistent broker only authenticates as `yataverse-pds-prod` (`zDnaeS45...`), **not** as the 7 individual `itonami-bot-*` keys.
   - `scripts/pds-bot-post.mts` works around this by spawning a short-lived broker per write with `--key-ref <bot.keyRef> --dids <bot.did>` and signing the `account-key` request JWT with the same `Enclave` helper (`pds/src/account-auth.mts`).
   - Meanwhile `pds/src/index.mts` (`writeContext`) uses the **service key** (`yataverse-pds-prod`) to sign `com.yataverse.importCar` tokens for all hosted accounts (including bots), verified by `worker/src/service-auth.mts`.
   - **Design implication**: Any migration must cleanly handle *both* roles — the **PDS service attester key** (`yataverse-pds-prod`) and the **7 per-bot account/repo keys** (`itonami-bot-*`).

2. **ATProto Curve Constraint (`ES256` / `ES256K` Only — NOT `Ed25519`)**:
   - `examples/executive-ontology/quorum/` (`AWAI-4781`, `AWAI-4798`) demonstrated synthetic **FROST-Ed25519** (`2-of-3` and `3-of-4` DKG) and `MonItoAnchor.sol` anchoring on loopback Anvil `31337`.
   - However, ATProto `#atproto` verification keys, `pds/src/keys.mts` (`p256Multikey` `0x80 0x24` = multicodec `0x1200`), `pds/src/account-auth.mts`, and `worker/src/service-auth.mts` accept **only `ES256` (P-256) or `ES256K` (secp256k1)** compact low-S ECDSA signatures (`64 bytes`), **never Ed25519**.
   - **Design implication**: FROST-Ed25519 (`Inga` quorum) **cannot** directly sign an ATProto v3 commit or `#atproto` JWT. Phase 2 must either:
     - **(2a — Preferred target)** run **threshold ECDSA (`t-of-n` P-256 or secp256k1)** across independent signing nodes so a single standard 64-byte compact low-S ECDSA signature verifies natively in ATProto AppViews, Relays, and `yataverse-bytes`; or
     - **(2b — Interim stepping stone)** use `Inga` **FROST-Ed25519 `2f+1` quorum certificates** to gate an enclave/HSM signing cluster (note: 2b alone still requires redundant/failover ECDSA custody or key rotation to eliminate single-enclave SPOF).

3. **`west-manifest` Policy Coupling (`host === "21mbp"`)**:
   - `owner-gates-policy.mts` lines `2086` (`evaluatePdsLiveWrites`, rule 29) and `2380` (`evaluateBotActivityPost`, rule 31) currently hard-code `host: "21mbp"` and `keystore: "secure-enclave" | "macos-keychain"`.
   - **Design implication**: Phase 1 keeps compatibility with rules 29/31 while adding the removable `SignerAdapter` + `dango` + `Kagitaba` + `MonItoAnchor` envelope. Phase 2 off-host / quorum signing **cannot** be enabled under rules 29/31 until an explicit, owner-approved canonical `west-manifest` policy PR updates those evaluators.

4. **`worker/src/service-auth.mts` Residual Replay & Cache Window**:
   - `worker/src/service-auth.mts` has no `jti` replay store (zero KV/D1/DO on `yataverse-bytes`, per `ADR-0031` D1) — an intercepted `com.yataverse.importCar` token is replayable until `exp` (`<= 300 s`) for the same `aud`/`lxm`.
   - DID documents and `getRepoStatus` are cached per Worker isolate for `CACHE_MS = 60_000` ms (`60 s`), bounding key-rotation propagation delay.

---

## 2. Ontology `DesignDecision` Comparison

Evaluated deterministically with `com-junkawasaki/west-manifest/docs/process-cycle/ontology/design-decision-policy.mts` using canonical criteria set **`design-default@2026-12-18.2`** (weights are fixed by policy, never by this ADR or its author; `max = 160`). Full recomputable record: [`docs/decisions/awai-4783-l1-distributed-pds-signing.json`](../decisions/awai-4783-l1-distributed-pds-signing.json).

- **`inputsDigest`**: `8b4a1eaf64e55127d8acdacbf2739a647d663d637235466effc750daa2d8d417` (`recomputeCheck.ok = true`, `mismatches = []`)
- **Evaluated `outcome`**: **`hold`** (`requiresOwner: true`, `autoExecute: false`) because owner hold `item:1912` / `e34843` is active (`hold: true` never lifted by a score).
- **Diagnostic no-hold ranking**: Option B (`139`) > Option A (`110`) > Option C (`70`). Even with `cost-performance` completely removed (`design-default@2026-12-18.1`, max `130`), Option B leads by **+29 points** (`112` vs `83` vs `58`).

| Criterion (canonical weight) | Option A: Hardened `21mbp` SE Broker (baseline) | Option B: Two-Phase L1 Distributed Signing (**Winner**) | Option C: Cloud HSM / External SaaS KMS |
| --- | ---: | ---: | ---: |
| `verified-goal-throughput` (×4) | 4 (`16`) | 8 (`32`) | 6 (`24`) |
| `reversibility` (×3) | 9 (`27`) | 9 (`27`) | 4 (`12`) |
| `canonical-source-alignment` (×3) | 5 (`15`) | 10 (`30`) | 2 (`6`) |
| `impact-containment` (×2) | 8 (`16`) | 9 (`18`) | 5 (`10`) |
| `operational-simplicity` (×1) | 9 (`9`) | 5 (`5`) | 6 (`6`) |
| `cost-performance` (×3) | 9 (`27`) | 9 (`27`) | 4 (`12`) |
| **Weighted Total (/160)** | **110** | **139** | **70** |
| **Without cost (/130, `v1`)** | 83 | **112** | 58 |
| **Gate class (architectural)** | `b` (`physicalPresence: true`) | `a` (design/rehearsal)* | `c` (`legalOrContract`, `realMoney`, `thirdPartyImpact`) |

*\*While Option B's design and local Anvil `31337` rehearsal classify as `a`, **every** live execution gate — lifting `item:1912 e34843`, starting any broker, rotating `#atproto` keys, updating `west-manifest` rules 29/31, or promoting to testnet/mainnet/external validators — remains strictly `requiresOwner: true`.*

### Cost Interval Caveat (`cost-performance`)

- **Options A & B**: `$0/mo` incremental cloud KMS/HSM vendor fee (reusing already-owned `21mbp`, `gad`, Lab LAN Mac minis, Cloudflare Workers, and Backblaze B2). Hardware amortization, electricity, and agent/operator incident-recovery hours are explicitly **`unmeasured`** (never zero-filled), hence scored conservatively at `9/10` rather than `10/10`.
- **Option C** (public list-price estimates retrieved `2027-01-02`, not live billing quotes; region/tax/egress/ops excluded):
  - **Google Cloud KMS multi-tenant HSM (P-256)**: `~$2.50/mo` per active key version (0–2,000 tier) + `~$0.03 / 10k` crypto ops → `~$20–$22.50/mo` for 8–9 active keys.
  - **AWS CloudHSM (`hsm2m.medium`; `hsm1.medium` retired in 2026)**: `~$1.60/HSM-hr` → `~$2,336/mo` for a 2-node HA cluster (`730 h × 2`).
- Option C is **not** dismissed on cost alone: it also fails reversibility/exit-freedom (`AWAI-4546`), introduces external runtime/vendor lock-in (`KOTOBA-262`, Green-Cross `ADR-2608130100`), centralizes IAM blast radius across all 8 bots, and delivers neither `dango` scoped delegation nor `Kagitaba`/L1 audit anchoring.

---

## 3. Target Architecture (Option B: Two-Phase L1 Distributed PDS Signing)

```mermaid
flowchart TD
    caller["Bot / Scheduler Caller\n(e.g. mangaka, gishi)"]
    dango["dango Capability Gate (ADR-0030)\nSigned IPLD chain + S-expr caveats\n+ Rate limit + Content guard"]
    judge["Separate-Agent Judge\n(Rule 35, non-self-approval)\nfor sensitive ops"]
    kagitaba["Kagitaba Custody Envelope\nVaultItemMetadata / SecretLeaseRequest\nLedgerAuditEntry (hash-chained)"]
    adapter["Removable SignerAdapter Interface\n(curve: ES256 P-256 | ES256K secp256k1)\nverify low-S before return"]
    p1["Phase 1: Local / Single-Host Adapter\n21mbp Secure Enclave (se-p256)\n+ Trusted Yataverse Sequencer (ADR-0066)\n(append-only head log + equivocation proofs)"]
    p2["Phase 2: Distributed BFT Quorum Adapter\nInga 2f+1 Consensus (ADR-0066, n >= 4)\n+ Threshold ECDSA t-of-n (P-256/secp256k1)\n>= 3 independent physical hosts"]
    anchor["MonItoAnchor.sol (ADR-0062)\nLoopback Anvil 31337 first;\nTestnet/Mainnet requiresOwner: true\n(Data != Authority)"]
    pds["yataverse-pds + yataverse-pds-relay\n(Zero secret keys, CAS head,\nBytes plane B2 receipt)"]

    caller --> dango
    dango --> judge
    dango --> kagitaba
    kagitaba --> adapter
    judge --> adapter
    adapter -->|"Phase 1 flag"| p1
    adapter -->|"Phase 2 flag\n(fail-closed if < t)"| p2
    p1 --> anchor
    p2 --> anchor
    p1 --> pds
    p2 --> pds
```

### 3.1 Clean Separation of Duties & Invariants

1. **`Data != Authority` (`ADR-0062`, `ADR-0066`)**: Anchoring a `monDigest`, recording an `ItoReceipt` in `MonItoAnchor.sol`, or storing a CID in Backblaze B2 **never** grants signing, deployment, or custody authority.
2. **Removable `SignerAdapter` Seam**: Both `scripts/pds-signing-broker.mts` (relay commit/service-auth/approval signer) and `scripts/pds-bot-post.mts` (per-bot `account-key` JWT signer) talk only to a typed adapter interface (`getPublicKey(keyRef)`, `signDigest(req)` returning low-S 64-byte compact ECDSA + policy/lease/quorum receipt digest). Switching Phase 1 → Phase 2 swaps **only** the adapter and its verifier (`HeadAuthorityVerifier` in `ADR-0066`), keeping ATProto repository MST/CAR/XRPC logic unchanged.
3. **Zero Silent Fallback**: If the quorum (`Phase 2`) has `< t` reachable signers, or if a `dango` grant is expired/revoked/out-of-scope, or if `Kagitaba` fails to append its pre-signing `LedgerAuditEntry`, the adapter **fails closed** and refuses to sign. It never falls back to a local single key.
4. **Curve & Protocol Compatibility**:
   - Every signing request produces a single standard **64-byte low-S compact ECDSA** signature over `SHA-256(msg)`, verified against the pinned `#atproto` Multikey both inside the adapter/relay and inside `yataverse-pds`.
   - `Inga` consensus (`ADR-0066`) handles agreement, ballot locking, and replay-free ordering; `t-of-n` threshold ECDSA (P-256 for zero-rotation continuity, or secp256k1 during a planned rotation) produces the ATProto-compatible signature.
5. **Kagitaba Mapping (No Plaintext Key Material)**:
   - `VaultItemMetadata`: `itemId = "pds-key:<keyRef>"`, `kind = "atproto-signing-key"`, `vaultState` (active / rotating / revoked).
   - `SecretLeaseRequest`: short-lived (`ttlSeconds <= 120`), scoped to `(did, method, collection, maxUses, opHashDigest)`, bound to `requesterPubKeyFingerprint` and `ledgerEntryId`.
   - `LedgerAuditEntry`: hash-chained `prevHash -> entryHash` recorded **before** signing (`lease-request`, `lease-approve`, `lease-revoke`, `key-rotate`).
6. **`dango` Delegation Profile (`ADR-0030`)**:
   - Replaces ambient "whoever can touch 21mbp stdin/keychain can sign anything for all 8 DIDs" with attenuated, signed IPLD delegation chains evaluated using the closed `dango` fact vocabulary (`owner-gates-policy.mts` rule 34):
     - `:req/holder` (calling bot/service identity — never self-widened)
     - `:req/kind` (`atproto/create-post`, `atproto/update-profile`, `atproto/delete-post`, `atproto/import-car`, `atproto/oauth-approve`)
     - `:req/resource` (`at://<did>/<collection>` or `did:web:yataverse.com`)
     - `:req/bytes` (bounded record/CAR size)
     - `:req/now` (must lie within `[issuedAt, expiresAt]`, default TTL `<= 24 h` for bot schedules, single-use for `oauth-approve`)
   - Separate revocation log checked before every sign call (fail-closed if revocation head is stale or unreachable).
   - Effective authority is the strict intersection: `ownerMandate ∩ botScope ∩ hostPolicy ∩ dangoDelegation`.
7. **L1 Anchor Mapping (`MonItoAnchor.sol`, `ADR-0062`)**:
   - `monDigest`: SHA-256 of the canonical Pure Kotoba / policy rule module digest governing bot signing (`dango` policy schema).
   - `opHash`: SHA-256 of `(chainId, did, method, collection, rkeyOrTid, payloadCid, nonce)` — enforced unique on-chain (`ReceiptAlreadyRecorded` revert prevents replay).
   - `entryDigest`: SHA-256 of `(signerPubKeyOrGroupKey, signedPayloadDigest, sigHex, kagitabaEntryHash)`.
   - `stateRoot`: SHA-256 of the resulting ATProto commit CID / repo head CID (or UTF-8 root CID).
   - `status`: `4` (`STATUS_FINALIZED`) only after bytes-plane B2 receipt verification + relay CAS head advance.

---

## 4. Continuity Plan for the 8 Existing Hosted Accounts

Source of truth: [`pds/src/ontology.mts`](../../pds/src/ontology.mts) (`KEY_CUSTODY`, `PDS_BOT_ACCOUNTS`, `expectedLiveRepos()`) and [`pds/live-repos.proposed.json`](../../pds/live-repos.proposed.json). **Public material only** (`ADR-0093`).

| # | DID / Handle | Role | Existing `keyRef` (`21mbp` SE) | Public Multikey (`#atproto`, P-256) | SHA-256 Fingerprint (prefix…suffix) |
| - | --- | --- | --- | --- | --- |
| 1 | `did:web:pds.yataverse.com` | Service attester & root repo | `yataverse-pds-prod` | `zDnaeS45epmK2xjARWDXiCNzmv9L41qVmKbxtbH77BgVjVbtr` | `f6afa45b…aa0748b5` |
| 2 | `did:web:gishi.pds.yataverse.com` | Bot (`技師`) | `itonami-bot-gishi` | `zDnaegNi5mhKAbe3RMSAoKwFTZzktz3bow26RXTSJBtgsSMTf` | `c3b76ed1…fb15de1f6d` |
| 3 | `did:web:honne.pds.yataverse.com` | Bot (`本音`) | `itonami-bot-honne` | `zDnaeWEdJMHAoMm6oxJUPGNYAMZAw2m77A4H126GvDtx2YXwC` | `42176e36…06e285248` |
| 4 | `did:web:dokushinjutsu.pds.yataverse.com` | Bot (`読唇術`) | `itonami-bot-dokushinjutsu` | `zDnaeZ8mRkCpF7Wsw5opfCgAQxXzEkGMsZrQpxDrRrW7ud9k9` | `fe6bf1df…3bf4178c17` |
| 5 | `did:web:hyoka.pds.yataverse.com` | Bot (`評価`) | `itonami-bot-hyoka` | `zDnaeeQTUMvdvFyWTiTMmQjPVCjUZ1Yz8KbzJRtvhgc3ujUFj` | `cbb8251c…ca67c148` |
| 6 | `did:web:chikyukukan.pds.yataverse.com` | Bot (`地球空間`) | `itonami-bot-chikyukukan` | `zDnaem7qz9K8WBYeYWa56EaXvjaVSTxre8TrW29hhsNonqz7Y` | `00658e8c…80ec44333` |
| 7 | `did:web:angoshisan.pds.yataverse.com` | Bot (`暗号資産`) | `itonami-bot-angoshisan` | `zDnaejZZRBjD4YLJBzHoTY8CxXeoVyHECQQCCLfrpvn7rHnN3` | `19f378fb…1b6f0d626` |
| 8 | `did:web:mangaka.pds.yataverse.com` | Bot (`漫画家`) | `itonami-bot-mangaka` | `zDnaeugjCP6rdvLtp2cBJj1D2k9qRKvgH6MozPnmx1E3DZBgd` | `52b355d6…46a7fa02b` |

*(Staging account `yataverse-pds-staging`, fingerprint `926b0453…acff2d5d`, stays strictly isolated on `yataverse-pds-staging.04-feasts-minded.workers.dev`.)*

### 4.1 DID / Handle Continuity & Key Rotation vs. Delegation

- **All 8 `did:web:*` DIDs and handles stay identical.** No `did:plc` migration, no custom-domain DNS changes, and zero re-creation of existing posts or URIs (`at://did:web:mangaka.pds.yataverse.com/app.bsky.feed.post/3n5shlkljqk22`, etc.).
- **Phase 1 (Delegation — Zero Key Rotation)**:
  - Keep all 8 existing `publicKeyMultibase` values unchanged in `PDS_REPOS`, `SIGNER_KEYS`, `SERVICE_AUTH_PDS_KEYS`, and `/.well-known/did.json`.
  - Add `dango` delegation + `Kagitaba` custody/lease envelope + `MonItoAnchor.sol` / Trusted Sequencer ledger **in front of** the existing Secure Enclave signing oracle.
  - Reconcile the `pds-signing-broker-autostart.mts` single `--key-ref` vs. `pds-bot-post.mts` per-bot `keyRef` behavior explicitly in the `SignerAdapter` registry (one clear owner per `did`).
- **Phase 2 (Controlled Key Rotation — `requiresOwner: true`)**:
  - Because `21mbp` Secure Enclave private keys are hardware-bound and **non-exportable** (`ADR-0093`), they **cannot** be split into Shamir/DKG shares. Moving an account to a `t-of-n` threshold ECDSA group key **must** generate a **new** distributed group public key via dealerless DKG (`Q_group`) — never by exporting the old SE key.
  - **Existing records stay intact**: ATProto content CIDs (records, MST nodes, blobs) do not embed the signing key. Historical commit CIDs remain pinned on Backblaze B2 (`yataverse-bytes`). Inside `yataverse-pds`, `pds/src/repo.mts` `readCommit()` checks `did`, `version`, `data`, and `rev` without re-verifying historical commits against the current `#atproto` key.
  - **External AppView / Relay caveat**: External ATProto verifiers validate the *latest* signed commit against the *current* `#atproto` key published in `/.well-known/did.json`. Therefore, rotation for each DID must follow an atomic cutover order:
    1. Generate new DKG threshold P-256 group key `Q_group` (`t-of-n`, e.g., `3-of-4` or `5-of-7` across independent hosts); verify test-vector signatures offline.
    2. Stage **both** `Q_old` and `Q_group` in `SIGNER_KEYS` (relay) and `SERVICE_AUTH_PDS_KEYS` (bytes plane, service key only) during the transition window.
    3. Verify a signed no-op / `sync.getLatestCommit` dry-run commit under `Q_group` (on staging first).
    4. Atomically update `did.json` (`#atproto` → `Q_group`), `PDS_REPOS.signingKey` → `Q_group`, publish a fresh commit signed by `Q_group` (`prev: null`, strictly greater TID `rev`), and log `key-rotate` in `Kagitaba` + `MonItoAnchor.sol`.
    5. Wait `>= 5 × CACHE_MS` (`>= 300 s`, exceeding `worker/src/service-auth.mts` `60 s` cache and `did.json` `max-age=300`) and probe `aozora.app` AppView readback + `check-profiles` before retiring `Q_old` from `SIGNER_KEYS` / `SERVICE_AUTH_PDS_KEYS`.
    6. Keep `Q_old` intact (read-only / disabled for new signs) in `KeyCustody` history as `retiredAt` provenance — never delete historical public key records.
  - **Per-account rollout order** (lowest blast radius first): `staging` → `mangaka` (after Episode 4 owner choice) or `hyoka` → remaining 6 bot accounts → `pds.yataverse.com` service attester key **last** (because it gates `com.yataverse.importCar` for all 8 repos).

---

## 5. Threat Model & Fail-Closed Controls

| Threat | Mitigation (Phase 1) | Mitigation (Phase 2 Upgrade) | Residual Risk / Honest Boundary |
| --- | --- | --- | --- |
| **Private key leakage (`ADR-0093`)** | Keys stay inside `21mbp` Secure Enclave (`se-p256.swift`). Logs, ADRs, Linear, Manimani, and OSDK store `keyRef` + public Multikey/fingerprint only. | Dealerless DKG (`t-of-n`); no single host ever reconstructs full private key in memory or disk; shares stay in per-node hardware/OS keystore. | Compromise of `>= t` nodes simultaneously recovers signing capability (mitigated by independent hosts/operators). |
| **Compromised worker / bot forging arbitrary posts** | `dango` capability caveat check (`:req/kind`, `:req/resource`, `:req/bytes`, `:req/now`), `botActivityContentFindings` guard (no secrets/PII/private hosts/superlatives), `pds-signing-broker` `refuseReason`, and separate-agent judge (`rule 35`) for non-routine ops. | Same policy enforced **independently** inside every quorum signer before issuing a partial signature (using deterministic Kotoba/Wasm rule artifact `monDigest`). | In Phase 1, a compromised `yataverse-pds` Worker could submit crafted valid-schema commit requests for hosted DIDs (same residual risk documented in `docs/pds-write-path.md` §4). |
| **Revoked or runaway bot** | Immediate `dango` revocation log entry + `Kagitaba` `revoke-secret-lease`; broker refuses immediately on next request (`fail-closed` on unreachable revocation head). | Every quorum node enforces the same revocation head from `Inga` consensus before signing. | Already-published ATProto posts require explicit `deleteRecord` retraction (`retract-activity-report`). |
| **Replay & double-post** | 5-layer defense: (1) `jti` single-use in relay (`acctjti:<did>:<jti>`, `TTL = exp - now + 60 s`); (2) `swapCommit` CAS in `PdsRelay` DO; (3) strictly increasing TID `rev`; (4) unique `opHash` in `MonItoAnchor.sol` (`ReceiptAlreadyRecorded` revert); (5) caller idempotency key per episode (`sanpun-okure-NNN`). | Same 5 layers + `Inga` slot ballot locking + `fencingToken` monotonicity (`ADR-0066`) preventing split-view double-commits. | `worker/src/service-auth.mts` has no `jti` store for `importCar` JWTs (`<= 300 s` lifetime, same `aud`/`lxm` only — existing `ADR-0031` D1 trade-off). |
| **Rate-limit / spam exhaustion** | Per-bot quota & cooldown enforced inside `dango` + `Kagitaba` lease `maxUses`, DBR `milestoneDeltaCount >= 1`, `BOT_ACTIVITY_MAX_GRAPHEMES = 300`, `PDS_MAX_REPO_RECORDS = 2000`. | Quorum nodes track signed sequence counters per epoch; refuse above quota even if caller loops. | Volumetric DoS against public `GET` endpoints handled at Cloudflare edge, not signer. |
| **Quorum loss / network partition** | N/A (single signer halts if `21mbp` offline — `brokers: 0` observed `2027-01-02`). | **Fail-closed halt**: if `< t` nodes respond or disagree on slot value, **refuse to sign** (`ADR-0066` `bft-quorum`, `n >= 4`, `t = floor(2n/3) + 1` or `2f+1`). **Zero silent fallback** to single key. | Permanent split locks can stall liveness until operator replaces failed node (explicitly documented in `examples/executive-ontology/quorum/README.md`). |
| **Equivocation / B2 rollback** | `ADR-0066` CT-style append-only head log + gossip `EquivocationProof` + periodic `MonItoAnchor.sol` anchor detects rollback/swap. | `Inga` `2f+1` quorum prevents equivocation under `< 1/3` Byzantine signers. | Phase 1 *detects* single-signer equivocation rather than *preventing* it. |
| **Key-rotation downgrade / hijack** | `KeyCustody` keeps retired public keys read-only; Phase 1→2 promotion gate (`ADR-0066`) blocks downgrading `bft-quorum` back to `single-signer`. | Multi-operator approval required to update `Q_group`; `owner-gates-policy.mts` gates all live key rotations. | `CACHE_MS = 60_000` ms + `did.json` `max-age=300` create up to 5-minute propagation window for external verifiers. |

---

## 6. Phased Cutover Steps, Rollback Plan & Test Matrix

### 6.1 Phase 0 (Current — Completed by This ADR)
- Design ADR + recomputable `DesignDecision` JSON (`hold: true`, `requiresOwner: true`).
- Zero runtime edits, zero broker start, zero key touch, Episode 4 held.

### 6.2 Phase 1 — Scoped Delegation, Custody Envelope & Local L1 Rehearsal (`did:web` Keys Unchanged)
1. **Define pure `.mts` contracts** (`SignerAdapter`, `DangoSigningGrant`, `KagitabaLeaseBridge`, `SigningAnchorReceipt`) with zero `node:*` imports where Worker-facing.
2. **Anvil `31337` rehearsal**: Wire `SignerAdapter` + `dango` caveat verifier + `Kagitaba` hash-chained ledger + `MonItoAnchor.sol` (reusing pinned contract source from `network-awai/network-awai-apex`, `solc 0.8.26`, ephemeral loopback `anvil --chain-id 31337`).
3. **Staging E2E (`yataverse-pds-staging`)**: Exercise `yataverse-pds-staging` with `yataverse-pds-staging` key, testing `createRecord`, `putRecord`, `deleteRecord`, `jti` replay rejection, revoked `dango` rejection, expired lease rejection, rate-limit refusal, and `MonItoAnchor` readback.
4. **Shadow/dry-run against production DIDs (read-only / zero writes)**: Verify `dango` scope generation and `Kagitaba` entry construction for all 8 DIDs without signing or starting `pds-signing-broker.mts`.
5. **Owner approval gate** before enabling Phase 1 on production `pds.yataverse.com` (reconciling `pds-signing-broker-autostart.mts` single vs. per-bot `keyRef` routing).
- **Phase 1 Rollback**: Flip `SIGNER_ADAPTER_MODE=legacy-se` (or run `node scripts/pds-live-writes.mts disable` + `node scripts/pds-signing-broker-autostart.mts off`). Zero DID, key, or B2 data migration to undo.

### 6.3 Phase 2 — Threshold ECDSA + `Inga` BFT Quorum (`requiresOwner: true` Throughout)
1. **Canonical policy PR (`com-junkawasaki/west-manifest`)**: Update `owner-gates-policy.mts` rules `29` and `31` (and `autonomous-org-policy.mts`) to admit a verified `quorum-threshold-ecdsa` custody record alongside `21mbp` keystore, keeping `ADR-0093` zero-export enforced.
2. **Crypto implementation & independent audit gate**: Implement / adopt audited `t-of-n` threshold ECDSA (P-256 or secp256k1) integrated with `Inga` `2f+1` (`n >= 4`, `>= 3` independent physical hosts, `>= 2` network links per `ADR-0066` `S1-3`). Explicitly **never** rely on unverified ad-hoc crypto or raw synthetic IPC dealers in production.
3. **Staging DKG & fault-injection soak**: Execute dealerless DKG on isolated staging hosts; test node crash, partition (`< t` halts fail-closed), share corruption, stale-ballot rejection, equivocation detection, and key-rotation overlap.
4. **Testnet (`202610090`) / persistent L1 anchor soak**: Verify `MonItoAnchor.sol` anchoring outside ephemeral Anvil `31337` (owner-gated per `ADR-0062`/`ADR-0066`).
5. **Per-account production rotation** (owner-approved per batch): staging → 1 canary bot → remaining 6 bots → `pds.yataverse.com` service key last, following §4.1 steps 1–6.
6. **Mainnet (`261030`) / external operators / real-money fees**: Blocked by `ADR-0066` `evaluatePhasePromotion` (`requiresOwner: true`, `phase2Mandatory: true`).
- **Phase 2 Rollback**:
  - **Pre-`Q_old`-retirement**: Re-point `did.json` `#atproto` and `PDS_REPOS.signingKey` back to `Q_old` (still present in `SIGNER_KEYS` / `SERVICE_AUTH_PDS_KEYS`), wait `>= 300 s`, verify `listRepos` + `check-profiles`.
  - **Post-`Q_old`-retirement**: Perform a fresh owner-authorized emergency rotation to a standby offline recovery keyset (`ADR-0012` recovery policy) rather than downgrading `PhasePromotionGate` (`ADR-0066` forbids silent `bft-quorum -> single-signer` downgrade).

### 6.4 Test Matrix

| Environment | Chain / Signer | Required Checks | Gate Authority |
| --- | --- | --- | --- |
| **Unit / Offline** | Mocked `SignerAdapter` + test vectors | `dango` caveat matrix (pass/expired/revoked/out-of-scope/widening attempt); `Kagitaba` hash-chain integrity; `refuseReason` negative cases; `low-S` ECDSA parity; zero secret logging | Agent (`requiresOwner: false`) |
| **Local Anvil `31337`** | Ephemeral loopback Anvil + `MonItoAnchor.sol` (`solc 0.8.26`) | `anchorMon` → `recordItoReceipt(status=4)` readback; `ReceiptAlreadyRecorded` & `MonAlreadyAnchored` revert; `HOLOCHAIN_DEPENDENCY == false`; `AUTHORITY_FROM_CID_ALLOWED == false`; `REAL_MONEY_ENABLED == false`; Phase 1→2 `checkUpperLayerInvariance` (`ADR-0066`) | Agent (`requiresOwner: false`, rule 18) |
| **Staging (`yataverse-pds-staging`)** | Staging PDS + `yataverse-pds-staging` (Phase 1) / staging DKG cluster (Phase 2) | Full `pds-e2e.mts` + `jti` replay + rate-limit + quorum-loss halt (`< t` returns refusal, zero fallback) + key-rotation overlap probe (`60 s` cache drain) | Agent for Phase 1 staging; **Owner** for off-host custody changes |
| **Awai Testnet (`202610090`)** | Persistent multi-host L1 + `Inga` `2f+1` (`n >= 4`, `>= 3` hosts) | 30-day liveness probe (`ADR-0066` `S1-4`, zero `> 10 min` stalls), equivocation drill, restore/recovery drill, independent verifier receipt | **`requiresOwner: true`** |
| **Production `pds.yataverse.com` / Mainnet (`261030`)** | Live 8 DIDs + persistent L1 / external validators | Per-account rotation overlap, `aozora.app` AppView readback, `check-profiles`, zero duplicate posts, `ADR-0066` `PhasePromotionGate` | **`requiresOwner: true`** |

---

## 7. Episode 4 Unblocking Options (`sanpun-okure-004`)

Regardless of which option the owner selects, the `item:1912 e34797` directive (**weekly English editions from Episode 4 onward**) remains in force.

| Option | Action | Pros | Risks / Trade-offs | Owner Step |
| --- | --- | --- | --- | --- |
| **E4-1 (Hold until Phase 1)** | Keep `sanpun-okure-004` (`mangaka.pds.yataverse.com`) and web publish held until Phase 1 (`SignerAdapter` + `dango` + `Kagitaba` + Anvil `31337` + staging E2E) lands. | Strictly avoids restarting the legacy un-delegated `21mbp` broker; clean security boundary. | Delays `2027-01-05T15:17Z` Episode 4 JA/EN cadence until Phase 1 ships. | Choose `E4-1` and approve Phase 1 implementation PRs. |
| **E4-2 (Bounded temporary local window)** | Owner explicitly opens one audited `21mbp` single-shot signing window scoped to `mangaka` only (posting Episode 4 JA + EN once via `pds-bot-post.mts` or temporary broker window), then stops/disables autostart immediately after confirming single-post readback. | Preserves `2027-01-05T15:17Z` weekly release cadence while Phase 1 builds in parallel. | Temporarily re-uses legacy `21mbp` SE path (manual host confirmation, residual Phase 0 SPOF). | Explicitly authorize the single bounded window and unlock/confirm on `21mbp`. |
| **E4-3 (Split web-only release)** | Publish `mangaka.itonami.app/c/sanpun-okure-004` (JA + EN web reader) on schedule with zero PDS signing, keeping the `aozora.app` cross-post queued until Phase 1 ships. | Zero signing broker startup; readers still get Episode 4 JA/EN on time. | Temporarily diverges from `AWAI-4783` AC #3/#4 (`aozora.app` post per episode) and needs backfill posting later. | Confirm split release is acceptable and queue `aozora.app` post for Phase 1. |

---

## 8. Contract Validity Notes (`JUN-1848` — Proposal Only)

Two observed constraints warrant formal follow-up (no rule is relaxed here):

1. **`west-manifest` rules 29/31 `host === "21mbp"` check**: Intended to enforce `ADR-0093` non-exportable hardware custody before multi-host signing existed. Hypothesis: once Phase 2 `t-of-n` threshold ECDSA exists on owned hosts, keeping `host === "21mbp"` forces SPOF rather than protecting keys. Proposal: open a formal `west-manifest` PR adding a discriminated `custodyKind: "single-host-se" | "quorum-threshold-ecdsa"` predicate with mandatory DKG/revocation/fail-closed invariants — verify via `assessment-cli.mts audit` and unit tests.
2. **`pds-signing-broker-autostart.mts` single `--key-ref` vs. `pds-bot-post.mts` per-bot `keyRef`**: Observed discrepancy means starting the LaunchAgent broker alone does not authenticate the 7 `itonami-bot-*` keys on the relay. Proposal: reconcile both into a single declarative `SignerAdapter` key map derived from `KEY_CUSTODY` / `PDS_BOT_ACCOUNTS` during Phase 1.

---

## 9. Explicit `requiresOwner: true` Decision Gates

Before any key migration, broker startup, or live Episode 4 posting executes:

1. **Episode 4 unblocking choice** (`E4-1`, `E4-2`, or `E4-3`, lifting or retaining `item:1912 e34843`).
2. **Any `21mbp` local broker start or single-shot signing run** (currently stopped, `brokers: 0`).
3. **Any `#atproto` DID key rotation** across the 8 hosted accounts (especially `did:web:pds.yataverse.com` service key).
4. **Canonical `west-manifest` policy PR** updating rules `29` and `31` before off-host / Phase 2 signing.
5. **Independent cryptographic audit / implementation approval** for Phase 2 threshold ECDSA (`t-of-n` P-256/secp256k1).
6. **Any Awai testnet (`202610090`), mainnet (`261030`), external validator set, or real-money fee cutover** (`ADR-0066` `PhasePromotionGate`).
7. **Any cloud HSM / external KMS contract or billing** (only if overriding Option B with Option C).

---

## 10. Non-Claims & Honest `unmeasured` Fields

- **Implemented vs. proposed**: This ADR makes **zero** runtime changes, deploys **nothing**, touches **zero** keys, and starts **zero** brokers.
- **Unmeasured metrics**: `phase1SigningLatencyP95Ms`, `phase2ThresholdEcdsaLatencyP95Ms`, `bftQuorumTps`, `bftQuorumFinalityMs`, `ownedFleetCapexAmortizedUsd`, and `operatorOutageRecoveryHoursPerMonth` are all explicitly **`unmeasured`** (`AWAI-18`).
- **Not verified here**: Multi-host DKG threshold ECDSA (P-256/secp256k1), persistent non-Anvil L1 anchoring, external Ethereum anchoring (`ADR-0029` stage B/6), and physical-device qualification.
