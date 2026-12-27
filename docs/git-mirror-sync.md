# Git Mirror Sync: `network-awai` / `cloud-itonami` → Yataverse Backblaze B2 (AWAI-4741)

- **Linear:** `AWAI-4741` (parent: `AWAI-3192`, project: *Awai Network — Itonami dapps 実利用・配布・公開アプリ移行*)
- **Bot Item:** `#1650`
- **Scope:** `codex:AWAI-4741`
- **Status:** Slice 1 implemented (offline/local bundle/CARv2 mirror + read-only GitHub inventory + Ontology SQL projection). **Slice 2 (live B2 write + `gad` scheduled timer) is isolated and NOT enabled in this PR.**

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

Recorded in canonical policy format at [design-decision.json](file:///Users/junkawasaki/github/wt/dev/git-mirror-sync-awai-4741/docs/evidence/git-mirror-sync-awai-4741/design-decision.json), evaluated directly against `com-junkawasaki/west-manifest/docs/process-cycle/ontology/design-decision-policy.mts` using exact weights **`design-default@2026-12-18.2`**:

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
| Live B2 flag passed in Slice 1 | CLI rejects `--b2-live`, `--live-b2`, `--upload-b2`, `--target-b2`, `--b2-bucket`, `--write-b2` | Fail-closed exit code `1` with `slice2-b2-live-write-disabled`. |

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

### Slice 1 (Delivered)

- Core module: `src/git-mirror.mts` (scope validator, DAG-CBOR manifest codec, CARv2 chunked packer/verifier, incremental planner, local store, `git bundle` create/verify/restore, Ontology SQL projection, read-only GitHub org inventory).
- CLI: `scripts/git-mirror-sync.mts` (`validate-only` default, explicit `--execute` for local `--store-dir` / `--target-dir` only, fail-closed rejection of live B2 flags).
- Tests: `test/git-mirror.test.mts` (scratch real-git E2E, corruption, scope guardrails, SQL queries, CLI subprocess).
- Evidence: `docs/evidence/git-mirror-sync-awai-4741/design-decision.json` and `docs/evidence/git-mirror-sync-awai-4741/inventory-dryrun.json` (`< 100 KB`, zero binaries/secrets).

### Slice 2 (Isolated — Prerequisites & Rollout)

1. **Slice 2A — Live Backblaze B2 Write & Readback:**
   - Reuse existing SigV4 helpers (`src/sigv4.mts` / `src/b2-decrypt-adapter.mts` conventions) targeting owned Backblaze B2 bucket `yataverse-blocks` under prefix `ipld/git-mirror/` (`b2BackedOnly: true`, `r2Used: false`).
   - Provision a prefix-scoped B2 application key in the host keystore (never in Git, `ADR-0093`).
   - Upload CARv2 archives first, HEAD/GET digest-verify readback, then upload DAG-CBOR manifest and update an immutable snapshot index.
2. **Slice 2B — `gad` Bare-Metal KVM Scheduled Sync:**
   - Execute on `gad` (`100.82.98.110`) with zero Mac-local worktree/APFS bloat (`AWAI-4571`).
   - Delta-driven polling using GitHub `pushed_at` timestamps so only updated repos are fetched (respecting GitHub API rate-limit budgets across ~2,050 repos; `skip` when `refsDigest` matches).
   - Install a typed `.mts` runner triggered by a `gad` `systemd` timer (out of scope for Slice 1).
   - Keep `maxChainDepth = 10` so restore chains stay bounded and predictable.
3. **Slice 2C — Automated Restore Drill & Post-`AWAI-3194` Nekko Projection:**
   - Periodic automated restore drill pulling a random sample of repos from live B2 into scratch storage, running `git fsck --full --strict`, verifying `headSha` & `refsDigest`, and emitting a receipt into Ontology SQL.
   - Once `AWAI-3194` stabilizes `nekko.cob` and JS/non-JVM signing, optionally populate `optionalNekkoProjection` (`rid`, `ridStatus: "mapped"`, `sigrefCid`) without changing the underlying CARv2 bundle store.
