# Arbitrage-trade Phase B readiness (ADR 0057 / AWAI-4556)

This note maps the ADR 0033 gates (G0–G5) and the ADR 0057 Phase B activation
prerequisites to the `arbitrage-trade` ontology in this repository. Nothing here
enables execution: `executionEnabled=false`, `execution=none`, `NoExecution`,
and `EducationalOnly` remain in force, and activation stays `requiresOwner=true`.
Owner accepted the ADR 0057 gate design on 2026-12-20. Acceptance grants no execution permission.

## 2026-12-20 readiness readback (AWAI-4565)

The machine-readable record is `docs/evidence/20261220-adr0057-phase-b-readiness.json`.
It records the current gate reality against the landed Phase B model. The record
is production-shaped evidence, not an `ActivationRequest` fixture. The landed
model has **0 ActivationRequest rows**, so `evaluatePhaseBActivation` returns
**0 rows (unknown / not-ready for execution)** and `listPhaseBGateStatus`
returns **0 rows**. The gate prerequisites are explicitly missing: **0 satisfied,
10 missing, 0 unknown, 0 failed**. The test fixture `ActivationRequest:act-1`
with synthetic digests (`sha256:s3`, `sha256:adr`, `sha256:legal`) exists only
inside `test/arbitrage-trade-ontology.test.mts` to exercise negative controls;
it is never production evidence, and no production S3 receipt, cap value,
allowlist entry or kill-switch release is fabricated.

## Where the Phase B gate model lives

- `ontology/arbitrage-trade/ontology.mts`: objects `GateEvaluation`, `CapPolicy`,
  `AllowlistEntry`, `KillSwitch`, `ActivationRequest`, links
  `activation-gate-evaluations`, `activation-cap-policy`,
  `activation-kill-switch`, and actions `record-gate-evaluation`,
  `define-cap-policy`, `register-allowlist-entry`, `record-kill-switch`,
  `request-activation`.
- `ontology/arbitrage-trade/policy.mts`: `ARBITRAGE_PHASE_B_GUARDRAILS` and the
  closed gate / status / verdict / kill-switch sets.
- `src/arbitrage-trade-ontology.mts`: read-only SQL functions
  `evaluatePhaseBActivation` and `listPhaseBGateStatus`, plus
  `assertPhaseBGuardrails`.
- `docs/adr/0057-donation-arbitrage-phase-b-execution-gates.md` in
  `network-awai/network-awai-apex`: the ADR accepted by owner on 2026-12-20;
  acceptance of the gate design grants no execution permission.

## Prerequisite checklist (ADR 0033 G0–G5 → ADR 0057)

| ADR 0033 gate | ADR 0057 mapping | Ontology evidence (read-only) | Status |
|---|---|---|---|
| G0 current state readback (settlements=0, simulation) | D8 negative control; open items | dated readback in `evidence/`; no ontology row grants readiness | open (no dated Phase B readback landed) |
| G1 donation seller registration | D3 allowlist; D9 gate evaluation | `AllowlistEntry` (venue/asset, active only), `GateEvaluation` gate `G1` | open — owner decision on seller/mainnet and Q1/Q6 |
| G2 public ledger intake→use by CID | D6 audit and public ledger | `GateEvaluation` gate `G2`; existing `checkRevenueLoop` net-zero check | open — Q5 ledger canonical source (JUN-168) |
| G3 paid signal read without execution | D5 paper vs live separation; D9 static guards | `GateEvaluation` gate `G3`; static `execution=none` and `executionEnabled=false` | open — Q4 legal review before any public step |
| G4 relief pool allocation (3 purposes only) | D8 negative control | `GateEvaluation` gate `G4`; existing `ARBITRAGE_ALLOCATION_PURPOSES` | open — Q2 allocation ratio, Q3 recipient identification |
| G5 running cost covered by own funds | D8 negative control | `GateEvaluation` gate `G5` (unknown is not success) | open |
| ADR 0021 S3 passage (hard prerequisite) | D1, D9 | `ActivationRequest.s3GateReceiptRef/Digest` + `GateEvaluation` gate `S3` with matching digest | **missing** — S3 not passed; JUN-168 items open; no production receipt |
| Caps (per-trade, daily, total exposure) | D2 | `CapPolicy.perTradeLimit/dailyLimit/totalExposureLimit` (null or non-positive is not-ready) | **missing** — Q7 owner values; no production cap policy |
| Venue/asset allowlist | D3 | `AllowlistEntry` kind `venue` and kind `asset`, status `active` | **missing** — Q6 owner list; no production allowlist entries |
| Kill switch default engaged | D4 | `KillSwitch.state` must be `released`; default is `engaged` | **missing** — Q8 halt/release operators; kill switch remains engaged |
| Audit, public ledger, rollback | D6, D7 | `GateEvaluation` evidence refs; no rollback execution is in this repo | **missing** — Q9 public scope, Q5 ledger |

## Remaining owner decisions

1. Q1 donation floor and Q2 allocation ratio (governed values; agents cannot change them).
2. Q3 relief pool recipient identification and consent record (with Legal).
3. Q4 jurisdictions, tax, fund-settlement and registration analysis — required before any public or live step.
4. Q5 settlement ledger canonical source (JUN-168).
5. Q6 initial venue/asset allowlist, Q7 cap values, Q8 halt/release operators, Q9 public ledger scope.
6. A separate owner decision to land any activation change; this ontology records gate inputs only.

## What the read-only functions return

- `evaluatePhaseBActivation`: `not-ready` when any prerequisite is missing,
  inactive, unknown, or static guards drifted; `unknown` when `requiresOwner` is
  unknown; `ready-for-owner` only when every prerequisite is satisfied. A
  `ready-for-owner` verdict is an input to an owner decision and never execution
  permission. Unknown values stay `null` and are never zero-filled.
- `listPhaseBGateStatus`: lists each `GateEvaluation` for every
  `ActivationRequest`; `gateSatisfied` is `true` only for `satisfied`, `false`
  for `missing`/`unknown`/`failed`, and `null` when no row exists.

## Unchanged boundaries

No broker binding, signing key, order route, wallet, settlement rail, mainnet
registration, or live money movement exists in this ontology. Actions remain
`VALIDATE_ONLY`; the resident profile serves all arbitrage-trade actions as
`validate-only`. Phase A provenance (PR #456, merge
`c0fe68341d36c4244d17bfce272945db996dc726`) is recorded in
`ontology/arbitrage-trade/PROVENANCE.json` together with ADR 0057.
