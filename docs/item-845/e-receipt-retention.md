# E. Receipt retention: 180 days from `acceptedAt` (design)

Status: design and synthetic regression only. This PR does not change keys, the lifecycle
setting, the bucket, the Worker, billing, refunds or any published notice.

- Linear: AWAI-297 (item 845).
- Requests: msg_4afb63a570d1 (owner #844/e13817), Kanji review msg_a3f7d6dd8254, Legal
  addendum 6 msg_cac1cccd3bbd, Dev replay answers msg_8d4b9d06a8e5, Legal addendum 7 msg_de5a835446c3.
- Builds on [receipt-retention-erasure.md](../receipt-retention-erasure.md) (PR #258, 5ce1e07d).
  That document stays the runbook: hold by copy, early erasure, accounting records, keys, and
  the owner items. This document adds the delay model, the replay cases, the reader filter and
  the release branches. It changes one value there: the L1 rule becomes 181 + 7 (§E1).
- Tests: [`test/receipt-retention-model.test.mts`](../../test/receipt-retention-model.test.mts)
  on the B2 model in [`test/b2-lifecycle-model.mts`](../../test/b2-lifecycle-model.mts).

Decisions this builds on:

- A receipt is kept 180 days from its server issue time (`acceptedAt`, UTC).
- auth.awai.network is run directly by Awai Network LLC, so it is our own system.

## E0. What exists today (read-only, 2026-12-07)

| Item | State | Source |
|---|---|---|
| Receipts | 2,178 names, 2,178 versions, 0 hide markers, 1,366,409 bytes; uploads 2026-11-17T23:20:54Z to 2026-12-07T05:52:52Z | `b2_list_file_versions`, 10:58Z |
| Archive receipts | `ipld/receipts/archive/by-request/`: 0 objects | same |
| Per-object lock | none: all 2,178 have retention mode null and legal hold null; the key could read both | `b2_get_file_info` on every object, 11:15Z |
| Bucket | lifecycle rules none; Object Lock enabled with no default retention; SSE-B2; no replication | `b2_list_buckets`, 10:53Z |
| Reader of receipt contents | only `beginReceipt` (`worker/src/receipts.mts`); the usage job (`scripts/usage/s0-core.mts`) lists names and sizes and does not read contents | code at 5ce1e07 |

B2 rules the model encodes (Backblaze docs, "Lifecycle Rules"; not tested against B2):

- A hide adds a hide marker. GET and listing then miss the name; earlier versions stay.
- `daysFromUploadingToHiding` counts whole days from the upload time of the current version.
  `daysFromHidingToDeleting` counts from when a version stopped being current.
- Lifecycle runs in background processes, asynchronously. Backblaze documents **no upper bound**
  on when a due action happens.
- Deleting a hide marker makes the previous version current again.

## E1. Delays, modelled separately

The time from `acceptedAt` to physical deletion is the sum of four separate terms:

| Term | Value | Basis |
|---|---|---|
| Upload gap: upload time minus `acceptedAt` | min 65 ms, p50 79 ms, p90 318 ms, p99 359 ms, max 530 ms; 0 negative; 0 over 1 s (2,178 of 2,178 measured) | read-only, 2026-12-07T11:21Z: `acceptedAt` from each receipt's DAG-CBOR, upload time from the listing and `x-bz-upload-timestamp` (they agreed on all) |
| Hide rule | 181 days after upload | proposed; the extra day is the margin for the gap and clock skew |
| Hide lag | unbounded, normally under a day | B2 runs lifecycle asynchronously |
| Delete rule plus delete lag | 7 days after hide, plus an unbounded lag | proposed; the 7 days are the recovery window (§E6) |

Boundary re-run on the 2,178 existing receipts with the measured gaps:

- **181 + 7 (proposed):** no receipt is hidden before `acceptedAt + 180 d`. The earliest hide is
  1 day + 65 ms after it. With zero lag, the latest hide is `acceptedAt + 181 d + 530 ms`. The
  oldest receipt is hidden no earlier than 2027-05-17. The rule deletes nothing at once. (E1a)
- **180 + 1 (comparison only, the value in #258's L1):** with today's gaps it also hides
  nothing early, but the margin is 65 ms. A Worker clock running ahead of B2 by more than that
  would hide a receipt before its 180 days end. (E1b)

Holds are a separate exception: a held receipt is kept as a copy outside the rule (§E4).

Because the lags have no documented bound, the notice promises no day count for deletion
(Legal addendum 6):

> Kept for 180 days from issue (server time, UTC) and not used after that. Deleted by routine
> processing, normally within about two weeks.

The proposed values fit "about two weeks": 1 day margin + 7 days + two lags.

## E2. What a resend does after a receipt is gone

The earlier wording ("no side effects after deletion", "deletion opens no replay window") was
wrong and is withdrawn. Per credential (Dev's answers, checked against app-itonami-yataverse
868b38a, kotobase-control-plane a42cf679 and nexus-x402 b41a936e):

| Case | Behaviour | Source | Test |
|---|---|---|---|
| OAuth (auth.awai.network) | Tokens last 300 s (`exp = iat + 300`); config cannot extend it; no refresh tokens. Foundry checks signature, iss/aud, `at+jwt`, exp/iat/sub, read/write scope and the designated writer client. Browser auth-code tokens are read-only. A captured token is useless long before 180 days. Live issuer metadata (2026-12-07 20:21 JST) shows only `client_credentials` and the read scope, so no writer appears configured; live write capability is **not verified** | `authn/oauth-worker.mts` L150–160; `worker/src/foundry-v2.mts` L116–159 | E2a |
| Write token | No expiry while its hash is allowlisted. After a receipt is deleted, a valid block/CAR write does a storage PUT and readback, signs and stores a **new** receipt with a new `acceptedAt`, and logs. Rate limits are taken before the receipt lookup. Even while the receipt exists, a plain write PUTs and logs. Re-storing the same CID may add storage versions and usage. No x402 charge, no public head update | `worker/src/index.mts` L394–471, L638–717; `worker/src/write-limits.mts` L24–35 | E2b |
| x402 | After early deletion or normal expiry the requestId-level "already settled" check is gone: a **different** valid authorization for the same requestId settles again. The EIP-3009 nonce stops re-use of the **same** authorization but does not dedupe requestIds. No requestId-to-settlement ledger in the Worker; requestId is not sent to the facilitator. Settlement and the B2 store are not one transaction | `worker/src/index.mts` L373–389; `worker/src/x402-pay.mts` L142–149; nexus-x402 `src/nexus/worker.cljk` L3291–3310 | E2c |
| While the receipt exists | The same claim returns the original signature and `acceptedAt`; a different claim gets 409 | `worker/src/receipts.mts` L65–112 | E2d |
| Exactly-once | Not guaranteed: no create reservation in the read-then-PUT path, so two first writes both see 404 and the last PUT wins | same | E2e |
| Archive receipts | Separate path (signed lease, Object Lock on the leased block). Out of this deletion scope | `worker/src/index.mts` `writeLeasedBlock` | E4d |

Deletion removes the server-side proof of the claim, the accept time and the signature. It does
not reach client copies, Worker logs or external payment records, and logs do not substitute
for receipts.

## E3. Reader filter

From day 180 nothing reads a receipt (Legal addendum 6), whatever B2's lifecycle has done yet:

- Every reader of receipt contents treats a receipt with `now >= acceptedAt + 180 d` as absent.
  Today that is `beginReceipt`. Any later reader, including an aggregate job, applies the same
  check. The usage job only lists names and sizes; when it starts reading contents, it applies it too.
- A consequence: from day 180, `beginReceipt` sees "fresh", so the 409 and the "already paid"
  check end at day 180, not at the hide. E2 applies from then.
- The model test is E1c and E2d. **The Worker change is not in this PR** (open item O8).

## E4. Holds: by copy (PR #258), release branches

Holds use the copy method in [receipt-retention-erasure.md §3(a)](../receipt-retention-erasure.md)
(Legal addendum 7). The per-version Object Lock legal hold from the earlier draft is dropped. The
copy goes to `ipld/receipts-hold/<caseId>/<requestId hex>`, outside the lifecycle rule. The
original stays under the rule.

Additions here:

- **Ledger row:** case id, the original's fileId, sha256 of the original and of the copy and
  whether they match, who set the hold, when and why, the close date and the release date and
  branch. No requester hash. (E3a)
- **Reads:** every read of a held copy is logged with the case id, the reader and the time, and
  no requester, DID, CID or IP. (E3d)
- **Release** 30 days after the case closes. The hold prefix has no lifecycle rule, so the copy
  is always deleted explicitly. Then:
  - if `acceptedAt + 180 d` has passed, any original still present is deleted too, at release,
    and the ledger records `deleted-at-release` (E3b);
  - otherwise the original stays under the normal rule, and the ledger records
    `back-to-lifecycle` (E3c).
- Hidden versions under `ipld/receipts/by-request/` are not a hold. They may be used only to undo
  a mistaken deletion (§E6). Readers cannot see them.

## E5. Early deletion (APPI art. 35)

The runbook is [receipt-retention-erasure.md §3(b)](../receipt-retention-erasure.md). The
synthetic test E4a checks its find/delete/verify steps: every version and hide marker of each
matched name is deleted, other requesters are untouched, and the report has counts and a
manifest digest only. Before an early deletion, note the E2 consequences for that requestId:
a resend creates a new receipt, and an x402 resend with a new authorization is charged again.

## E6. Recovery

- A wrong hide (bad rule or manual hide): inside the 7-day window, delete the hide markers made
  after the bad change. The originals return with their original upload time, so the 180-day
  clock is unchanged. (E4b)
- After the delete step, nothing can be recovered: no undelete, no replication. (E4c)
- Detection: a daily count of current receipts should equal yesterday's plus new writes minus
  those due. A larger drop stops the change.

## E7. Regression run

`node --test test/receipt-retention-model.test.mts`: 17 tests, all synthetic, no network or keys.
They run in `pnpm test` in CI.

| Test | Case |
|---|---|
| E1a, E1b | measured gap, 181 + 7 boundary; 180 comparison |
| E1c | hide lag and delete lag apart; readers stop at day 180 |
| E2a | OAuth past 300 s refused; read-only and over-long tokens refused |
| E2b | write-token resend after early deletion: PUT, new receipt, log, rate limit |
| E2c | x402 after early deletion and after expiry: new authorization settles, same one refused |
| E2d | 409 only while the receipt is live |
| E2e | no create reservation: last PUT wins |
| E3a–E3d | hold copy sha256 match, both release branches, read logging |
| E4a–E4e | early deletion, bad-rule recovery, no recovery after delete, scope, log fields |

## O. Open items, tracked separately (not implemented here)

| # | Item | Track |
|---|---|---|
| O1 | A requestId create reservation before any write or payment side effect (possible spec gap; E2e) | [AWAI-4325](https://linear.app/kotobalabs/issue/AWAI-4325) |
| O2 | x402 settles, then the store fails: operation record, no re-charge | [AWAI-4326](https://linear.app/kotobalabs/issue/AWAI-4326) |
| O3 | Live OAuth writer config at auth.awai.network (Dev/Authn) and Foundry production acceptance | [AWAI-4239](https://linear.app/kotobalabs/issue/AWAI-4239) |
| O4 | x402 paid writes on yataverse-bytes, the path E2c describes | [AWAI-4284](https://linear.app/kotobalabs/issue/AWAI-4284) |
| O5 | External settlement and the accounting ledger (Torihiki/Nexus, accounting) | [AWAI-4149](https://linear.app/kotobalabs/issue/AWAI-4149) |
| O6 | Lifecycle lag is unmeasured; a scratch-bucket B2 test needs a new key (owner) | receipt-retention-erasure.md §7 |
| O7 | Worker vs B2 clock skew is not measured separately; the 1-day margin covers it | — |
| O8 | Implement the E3 reader filter in `beginReceipt` | Dev, not in this PR |
