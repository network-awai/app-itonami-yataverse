# Git Mirror Sync: `network-awai` / `cloud-itonami` → Yataverse Backblaze B2 (AWAI-4741 / AWAI-4820)

- **Linear:** Slice 1 `AWAI-4741` (PR #545 merged `ffc3bc8a`), Slice 2 `AWAI-4820` (parent: `AWAI-3192`, project: *Awai Network — Itonami dapps 実利用・配布・公開アプリ移行*)
- **Bot Items:** `#1650` (Slice 1), `#1716` (Slice 2)
- **Scopes:** `codex:AWAI-4741` (Slice 1), `codex:AWAI-4820` (Slice 2)
- **Status:** Slice 1 merged; **Slice 2A/2B/2C implemented and canary-verified** against Backblaze B2 `yataverse-blocks` (`ipld/git-mirror/`). Dedicated `ipld/git-mirror/` key provisioning and `gad` `systemd` timer activation remain `requiresOwner: true`.

> [!IMPORTANT]
> **GitHub remains the single source of truth.** This design and implementation do NOT migrate existing GitHub repositories, alter remote URLs, push to default branches, force-push, or open live external forge / Radicle seed connections.

---

## 1. Architecture Overview

The mirror plane stores immutable Git bundle archives inside content-addressed CARv2 (`0x0401`) files backed by **Backblaze B2 only** (`b2BackedOnly: true`, `r2Used: false`), indexed by strict DAG-CBOR manifests (`yataverse.git-mirror.manifest/v1`) and exposed read-only through Yataverse Ontology SQL (`git_mirror_repos`, `git_mirror_snapshots`).

```mermaid
flowchart LR
  GH["GitHub (Single Source of Truth)<br/>Read-only HTTPS / gh metadata"]
  SCOPE["Scope Validator<br/>JUN-1836 / ADR-0093"]
  PLAN["Incremental Planner<br/>skip | incremental | full"]
  BUNDLE["Standard git bundle<br/>create + verify"]
  CAR["Chunked CARv2 (0x0401)<br/>bundle-index/v1 + raw CIDv1 chunks"]
  MAN["DAG-CBOR Manifest<br/>yataverse.git-mirror.manifest/v1"]
  STORE["Local Store (Slice 1)<br/>Backblaze B2 (Slice 2)"]
  SQL["Ontology SQL (Read-Only)<br/>git_mirror_repos / git_mirror_snapshots"]
  NEKKO["Optional Projection Contract<br/>kotoba-b2-metadata-contract/v1<br/>(no kbb / rclone / JVM dependency)"]

  GH --> SCOPE --> PLAN --> BUNDLE --> CAR --> MAN --> STORE
  MAN --> SQL
  MAN -.-> NEKKO
```

### Circularity-Free Content Addressing

To avoid circular CID references between manifest and CARv2 bytes:

1. Standard `git bundle create` outputs `repo.bundle` and `git bundle verify` checks integrity.
2. `repo.bundle` is split into deterministic chunks (default `1 MiB`), each addressed as raw CIDv1 (`sha2-256`), deduplicated in the archive while keeping ordered chunk CIDs inside `yataverse.git-mirror.bundle-index/v1` (DAG-CBOR).
3. `packCarV2` packs the bundle index root and chunk blocks into a CARv2 archive with a `0x0401` (`MultihashIndexSorted`) index.
4. `carCid = rawCid(carBytes)` hashes the final CARv2 archive bytes.
5. `yataverse.git-mirror.manifest/v1` encodes the immutable DAG-CBOR manifest referencing `carCid`, `bundleSha256`, `bundleBytes`, `parentManifestCid`, `baseRefs`, `headSha`, `defaultBranch`, `refsDigest`, and `optionalNekkoProjection`.
6. `manifestCid = cidFor(manifestBytes, CODEC_DAG_CBOR)` names the manifest block.
7. Before updating `state/index.json`, the writer reads back both the manifest and CARv2, verifying every digest end-to-end.

### Non-Goals

- Replacing GitHub or hosting a public forge for third-party repositories.
- Migrating existing GitHub repositories or changing any `git remote` URL.
- Connecting to Radicle seed nodes or participating in Radicle gossip (`R3`).
- Running CI/CD pipelines, verdicts, or deployments (handled by `AWAI-3016`).
- Introducing `kbb`, `rclone`, or JVM runtime dependencies into the mirror sync daemon.

---

## 2. Optional Bonsai / Nekko Projection Contract

Per `DesignDecision` Option C, every `yataverse.git-mirror.manifest/v1` carries an immutable, optional metadata field (`optionalNekkoProjection`) with **zero runtime dependency** on `kbb`, `rclone`, or JVM `ed25519`:

```json
{
  "protocol": "kotoba-b2-metadata-contract/v1",
  "rid": null,
  "ridStatus": "unmapped",
  "sigrefCid": null
}
```

- Default in Slice 1: `rid: null`, `ridStatus: "unmapped"`, `sigrefCid: null`.
- When a future `AWAI-3194` projection step maps a repository to `kotoba-lang/kotoba` `lib/kotoba.nekko`, `ridStatus` becomes `"mapped"`, `rid` holds the Nekko genesis-block CIDv1, and `sigrefCid` optionally points to a signed ref event CIDv1 (validated as canonical CIDv1).
- Why `b2_git.cljk` is not invoked directly in Slice 1: `lib/kotoba.bonsai/src/bonsai/b2_git.cljk` admits a single owner identity with no cross-host CAS lock, calls `rclone` via local macOS paths (`~/Library/Application Support/Kotoba/b2-git`), and `lib/kotoba.nekko/src/nekko/sigref.cljk:7` notes `ed25519.core` is JVM-only today.

---

## 3. `ADR 0044` Alignment

Reference: `network-awai/network-awai-apex/docs/adr/0044-code-collaboration-bots-and-app.md` (Proposed, tracking `AWAI-3193`, parent `AWAI-3192`).

### Compatibility Labels (D3)

| Label | Status in AWAI-4741 | Verification / Boundary |
|---|---|---|
| **G1** (Git compatibility) | **Claimed for bundle round-trip** | Standard `git` (`git version 2.50.1` recorded in `inventory-dryrun.json`) creates, verifies (`git bundle verify`), restores into a fresh bare repo, and passes `git fsck --full --strict` with exact `headSha` and `refsDigest` match. |
| **R1** (Radicle shape correspondence) | **Documented mapping table only** | `kotoba-b2-metadata-contract/v1` maps manifest fields to `lib/kotoba.nekko` concepts below. **Nekko `rid` (genesis block CIDv1) is NOT equal to Radicle `rad:z...` (identity document hash).** |
| **R2** (Radicle interop) | **NOT claimed** | Blocked on Owner Decision `O2`. |
| **R3** (Radicle network participation) | **NOT claimed** | Out of scope for `ADR 0044` and `AWAI-4741`. |
| **H1** (GitHub write/UI projection) | **NOT claimed** | Blocked on Owner Decision `O1`. Slice 1 performs read-only metadata inventory only. |

### R1 Field Correspondence Table

| Yataverse Mirror Manifest | Nekko (`lib/kotoba.nekko`) | Radicle Concept | Exact Equality? |
|---|---|---|---|
| `optionalNekkoProjection.rid` | Repository RID (genesis CIDv1) | `rad:z...` (identity doc hash) | **No** (different derivation) |
| `repoFullName` / `defaultBranch` / `refsDigest` | `refs/*` state in `nekko.ref-event` | Repository refs | Semantic correspondence only |
| `optionalNekkoProjection.sigrefCid` | `nekko.sigref` CIDv1 | `rad/sigrefs` | Format differs; verified separately |
| `carCid` / `bundleSha256` | Transport pack/archive hash | N/A (Radicle uses git gossip) | Yataverse storage proof |

### Owner Decisions `O1–O5` Boundaries

| Decision | Handling in Slice 1 |
|---|---|
| **O1** (direct GitHub API app integration / H1) | Zero GitHub API writes, zero app-level GitHub integration; only read-only CLI `inventory` metadata counts. |
| **O2** (Radicle R2 interop) | No `rad` CLI invocation, no Radicle seed connections; R1 mapping table only. |
| **O3** (`app-itonami-github` trademark naming) | Work lives inside `network-awai/app-itonami-yataverse`; no user-facing "GitHub" app branding added. |
| **O4** (`awai-code-steward` vs Hermes bots) | No bot profile modified or replaced. |
| **O5** (COB format vs nekko-native) | Mirror manifests carry only `optionalNekkoProjection` metadata; no COB format asserted. |

---

## 4. Design Decision Record

Recorded in canonical policy format at [docs/evidence/git-mirror-sync-awai-4741/design-decision.json](evidence/git-mirror-sync-awai-4741/design-decision.json), evaluated directly against `com-junkawasaki/west-manifest/docs/process-cycle/ontology/design-decision-policy.mts` using exact weights **`design-default@2026-12-18.2`**:

- `verified-goal-throughput`: 4
- `reversibility`: 3
- `canonical-source-alignment`: 3
- `impact-containment`: 2
- `operational-simplicity`: 1
- `cost-performance`: 3

| Option | Total Score | Outcome |
|---|---:|---|
| Option A: Pure Yataverse B2 Git bundle + CARv2 manifest + Ontology SQL index | 134 | Runner-up |
| Option B: Direct per-repo Bonsai/Nekko (`kotoba-b2://`) adapter (`kbb` + `rclone`) | 88 | Rejected |
| **Option C: Hybrid — Yataverse B2 immutable Git bundle/CARv2 + Ontology SQL + optional Bonsai/Nekko projection contract** | **143** | **Winner (`agent-executes`, `requiresOwner: false`)** |

- `inputsDigest`: `446f060667287c9d06e01703b71621643c1078b8dee22badadd0b15ed257d940`
- `recomputeDesignDecision`: `ok: true`
- Cost basis from live read-only inventory (`observedAt: 2026-12-27T21:48:29.970Z`): **2,050** repos (`network-awai`: 165, `cloud-itonami`: 1,885), `11,671,128 KiB` (~11.95 GB decimal / 11.13 GiB) → **~$0.07/month** baseline snapshot on Backblaze B2 (`$0.006/GB-month` list price), plus `$0` marginal compute on owned `gad` bare-metal KVM.

---

## 5. Failure Modes, Integrity & Credential Custody

| Failure Mode | Detection | Recovery / Behavior |
|---|---|---|
| Unchanged repo | `headSha` and `refsDigest` match latest manifest | Idempotent `skip` (`bytesWritten: 0`), no duplicate bundle created. |
| Fast-forward advance | Previous `headSha` is an ancestor (`git merge-base --is-ancestor`), no deleted refs, `chainDepth < maxChainDepth` | Creates `incremental` bundle with `baseRefs: [prevHeadSha]` and `parentManifestCid`. |
| Force-push / non-fast-forward history rewrite | Previous `headSha` is NOT an ancestor | Automatic fallback to `full` bundle (`reason: non-fast-forward-or-force-push`), resetting `chainDepth = 1` and `parentManifestCid = null`. Previous manifests stay immutable. |
| Ref deletion or ref-only change with same `HEAD` | Missing ref from `lastRefNames`, or empty incremental bundle | Automatic fallback to `full` bundle so restored bare repos never resurrect deleted refs. |
| Incremental chain growth bound | `chainDepth >= maxChainDepth` (default `10`) | Automatic fallback to `full` bundle (`reason: max-chain-depth-reached`), bounding restore depth. |
| Corrupt byte in CARv2 or chunk | `verifyBlock(carCid, carBytes)`, `parseCar`, `CarV2Reader.getBlock(..., { verify: true })` | Fail-closed error (`car-cid-mismatch` / `car-block-cid-mismatch`). Caller re-fetches replica or falls back to GitHub source to write a fresh `full` snapshot. |
| Tampered manifest CID | `decodeGitMirrorManifest(bytes, expectedCid)` runs `verifyBlock` first | Fail-closed error (`manifest-cid-mismatch`). |
| Bundle digest mismatch (even with valid CARv2) | `bundleSha256` and `bundleBytes` checked against manifest after reassembly | Fail-closed error (`bundle-sha256-mismatch` / `bundle-bytes-mismatch`). |
| Corrupt Git objects or ref mismatch | `git bundle verify`, `git fsck --full --strict`, post-restore `headSha` & `refsDigest` equality | Fail-closed error (`git-bundle-verify-failed`, `git-fsck-failed`, `restore-head-mismatch`, `restore-refs-digest-mismatch`). |
| Stale repo / missed sync | Ontology SQL query `staleReposQuery(cutoffIso)` over `git_mirror_repos` | Flags repos with `lastRecordedAt < cutoffIso` for operator triage without altering stored snapshots. |
| Secret-bearing or SSRF URL | `validateMirrorScope` rejects tokens (`ghp_`, `gho_`, `github_pat_`, etc.), `@` userinfo, non-HTTPS, custom ports (incl. `8788`), non-`github.com` hosts, `*.gftd.*` | Fail-closed error before spawning `git` or `gh`. |
| Live B2 flag passed to `sync-local` | Legacy `sync-local` rejects `--b2-live`, `--live-b2`, `--upload-b2`, `--target-b2`, `--b2-bucket`, `--write-b2` | Fail-closed exit code `1` with `slice2-b2-live-write-disabled`; use `sync-b2` with explicit bucket/prefix/endpoint validation. |
| B2 conditional `PutObject` returns HTTP 501 | Backblaze B2 S3 API answers `501 NotImplemented` to `If-None-Match` / `If-Match` | Re-GETs `index/latest.json` to verify `prevIndexCid` unchanged, writes with `writeId`, and readback-verifies (`casMode: "b2-501-check-then-write"`); HTTP `412`/`409` or mismatched `writeId` fails closed with `b2-cas-conflict`. |
| Non-HTTPS, SSRF, R2, wrong bucket, or prefix escape in `sync-b2` | `validateB2Endpoint`, `validateB2Bucket`, `validateB2Prefix`, `validateB2ObjectKey` run before network calls (including `validate-only`) | Fail-closed rejection before any `git clone` or HTTPS call; zero `deleteObject` method exists on `B2ObjectTransport`. |

### Credential Custody (`ADR-0093`)

- Slice 1 stores zero tokens, keys, or secrets in manifests, CARv2 archives, SQL snapshots, URLs, logs, or evidence JSON.
- Read-only `inventory` relies solely on the caller's existing authenticated `gh` session in the host keystore.
- Slice 2 credentials (read-only GitHub clone credential + scoped Backblaze B2 write key limited to the mirror prefix) MUST stay in host keystore / environment injection outside Git and outside prompt/chat logs.

---

## 6. Scope Guardrails (`JUN-1836`)

- **Default allowed orgs:** `network-awai`, `cloud-itonami`.
- **Opt-in owned orgs (explicit flag only):** `kotoba-lang`, `com-junkawasaki`.
- **Explicitly excluded (even when `kotoba-lang` is opted in):** `kotoba-lang/hikari-baito-ludo`.
- **Fail-closed forbidden boundaries:** external orgs, `GFTD` / `gftdcojp` / `*.gftd.*`, `mithril` / `MITHRIL2`, and port `8788`.
- **Zero `.sh` / `.mjs` scripts** — implementation and CLI are strictly erasable typed `.mts` modules.

---

## 7. Slice 1 (This PR) vs Slice 2 Rollout Plan

### Slice 1 (Merged — `AWAI-4741`, PR #545 `ffc3bc8a`)

- Core module: `src/git-mirror.mts` (scope validator, DAG-CBOR manifest codec, CARv2 chunked packer/verifier, incremental planner, local store, `git bundle` create/verify/restore, Ontology SQL projection, read-only GitHub org inventory).
- CLI: `scripts/git-mirror-sync.mts` (`validate-only` default, explicit `--execute` for local `--store-dir` / `--target-dir` only, fail-closed rejection of live B2 flags on `sync-local`).
- Tests: `test/git-mirror.test.mts` (7/7 passing — scratch real-git E2E, corruption, scope guardrails, SQL queries, CLI subprocess).
- Evidence: [docs/evidence/git-mirror-sync-awai-4741/design-decision.json](evidence/git-mirror-sync-awai-4741/design-decision.json) and [docs/evidence/git-mirror-sync-awai-4741/inventory-dryrun.json](evidence/git-mirror-sync-awai-4741/inventory-dryrun.json) (`< 100 KB`, zero binaries/secrets).

### Slice 2 (Implemented & Canary-Verified — `AWAI-4820`, Bot Item `#1716`)

Evidence receipt: [docs/evidence/git-mirror-sync-awai-4820/slice2-verification.json](evidence/git-mirror-sync-awai-4820/slice2-verification.json) (`< 100 KB`, zero secrets/tokens/binaries).

1. **Slice 2A — Live Backblaze B2 SigV4 Transport (`src/git-mirror-b2.mts`):**
   - Reuses `src/sigv4.mts` targeting owned bucket `yataverse-blocks`, prefix `ipld/git-mirror/` (`b2BackedOnly: true`, `r2Used: false`, zero `deleteObject` method).
   - Fail-closed guards enforce HTTPS-only, non-SSRF, no custom port (incl. `8788`), no `gftd`, no R2 endpoints, bucket allowlist, and prefix containment even in `validate-only` mode.
   - Strict write order verified live: `CARv2` → `HEAD`/`GET` → `DAG-CBOR manifest` → `HEAD`/`GET` → `immutable snapshot index` → `HEAD`/`GET` → `index/latest.json` CAS pointer (with Backblaze B2 HTTP `501` check-then-write + `writeId` readback fallback).
   - Credential resolution supports `--cred-handle` (`env://`, `file://`, `kagitaba://`, `fd://`), env vars, and mode-`0600` config files (`ADR-0093` zero secret leakage).
2. **Slice 2B — Delta Polling & `gad` Systemd Templates (`src/git-mirror-delta.mts`, `scripts/git-mirror-gad-install.mts`, `ops/git-mirror/git-mirror-sync.{service,timer}`):**
   - Read-only `delta-plan` polls GitHub `pushed_at` metadata across `network-awai` / `cloud-itonami` (2,051 repos observed on `2026-12-29T13:57:48Z`), enforces `--max-repos` (default `25`), `--rate-limit-floor` (default `500`), `maxChainDepth = 10`, and canary `--repo` / `--allowlist-file`.
   - `scripts/git-mirror-gad-install.mts` defaults to `validate-only` and matches checked-in `ops/git-mirror/git-mirror-sync.{service,timer}` with zero `.sh`/`.mjs` and zero embedded secrets.
   - **Operational note for `gad` (`100.82.98.110`):** default `/usr/bin/node` is `v18.19.1`, whereas `/root/.local/bin/node` is `v22.23.3`. `git-mirror-b2.env` must place Node `>= 22.18` first in `PATH` before enabling `git-mirror-sync.timer`.
3. **Slice 2C — Deterministic Restore Drill & Nekko Contract Validator (`src/git-mirror-drill.mts`):**
   - `restore-drill` samples deterministically by SHA-256 seed from `--store-dir` or `--from-b2`, reassembles full + incremental chains, verifies CARv2 CIDs + `bundleSha256` + `git fsck --full --strict` + `headSha` + `refsDigest`, and projects results into Ontology SQL table `git_mirror_restore_drills`.
   - `nekko-bind` strictly validates `kotoba-b2-metadata-contract/v1` (`optionalNekkoProjection`) canonical CIDv1 values, explicitly rejecting Radicle `rad:z...` identifiers and carrying zero JVM `ed25519`, `kbb`, or `rclone` dependency.
4. **CLI Subcommands (`scripts/git-mirror-sync.mts`):**
   - `sync-b2` (`validate-only` default; explicit `--execute` for upload; `--repo`, `--allowlist-file`, or `--all-eligible`)
   - `delta-plan` (`--orgs`, `--store-dir` or `--from-b2`, `--max-repos`, `--max-chain-depth`, `--rate-limit-floor`)
   - `restore-drill` (`--store-dir` or `--from-b2`, `--seed`, `--sample-size`, `--repo`)
   - `nekko-bind` (`--bindings-file` or inline `--repo --rid-status unmapped|mapped [--rid] [--sigref-cid]`)
   - Entrypoint uses `process.exitCode = code` (also in `scripts/git-mirror-gad-install.mts`) so large piped JSON outputs (> 64 KiB, e.g. 2,051-repo `delta-plan`) drain completely without truncation.
5. **Live Canary Verification (`network-awai/app-reviewer`, public, 92 KiB):**
   - Using existing host `config:gateway-key.json` (`ipld/` covering `ipld/git-mirror/`, `writeFiles` without `deleteFiles`; zero keys printed or minted):
     - Upload (`action: "full"`): `bytesUploaded: 93709`, `casMode: "b2-501-check-then-write"`, `readbackVerified: true`, 18-step HTTP trace (`carCid: bafkreiheojnba6q6yopjl7hnyqzqu6q3ap7wpwqgmhodvgwi4c76dlba4q`, `manifestCid: bafyreiftfq73jbkuz2txacaenvdhivztkw5ee5kfufk4bqff4rv7nnqyea`, `indexCid: bafkreifizytxuzs3sa2krnxy3gdyx6an55slizbiildegmdpcie7rpkiai`).
     - Idempotent re-run (`action: "skip"`): `bytesUploaded: 0`, `readbackVerified: true`, 3 GETs only.
     - Live `restore-drill --from-b2 --seed awai-4820-canary-v1`: `ok: true`, `passed: 1/1`, `fsckVerified: true`, `headMatch: true`, `refsDigestMatch: true`, `ontologyBasisCid: bafyreig4q3jm5xk4tofe4ba5b7jfsv3sp5baak2botmgpzkbdobmoel4ry`.
     - Post-canary `delta-plan --from-b2`: `indexSource: "b2"`, `unchangedSkipped: 1` (`network-awai/app-reviewer` → `skip-unchanged`).
     - `nekko-bind`: `ok: true`, `nekkoRidDistinctFromRadicle: true`.
6. **Tests & Typecheck:**
   - `node --test test/git-mirror.test.mts test/git-mirror-slice2.test.mts`: **17/17 pass** (7 Slice 1 + 10 Slice 2).
   - Strict `tsc --noEmit` across all 8 touched `.mts` files (with `@types/node@26.6.11`): **0 errors**.
7. **Remaining Owner Gates (`requiresOwner: true`):**
   - Provisioning a dedicated Backblaze B2 application key restricted solely to prefix `ipld/git-mirror/`.
   - Installing credentials/allowlist on `gad` and enabling `git-mirror-sync.timer`.
