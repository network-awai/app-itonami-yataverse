# Arbitrage Phase B closure dossier (AWAI-4565)

Agent-first preparation only. Nothing in this dossier activates execution, approves a cap, registers an allowlist entry, releases the kill switch, or creates an `ActivationRequest`. The machine-readable companion is `docs/evidence/20261221-awai-4565-phase-b-closure-dossier.json`. The historical readback `docs/evidence/20261220-adr0057-phase-b-readiness.json` stays unchanged.

Verified guardrails on 2026-12-21 were `executionEnabled=false`, `execution=none`, `requiresOwner=true`, kill switch `engaged`, `VALIDATE_ONLY` actions, 0 production `ActivationRequest` rows, 0 production `CapPolicy` rows, 0 production `AllowlistEntry` rows, and 0 kill-switch releases. There is no broker binding, signing key, wallet, order route, settlement rail, or real-money call. No `.sh` or `.mjs` script was added.

## Sources read

- `docs/evidence/20261220-adr0057-phase-b-readiness.json` records 0 satisfied, 10 missing, 0 unknown, and 0 failed prerequisites. Both read-only functions return 0 rows because no `ActivationRequest` exists.
- `docs/arbitrage-trade-phase-b-readiness.md` maps ADR 0033 gates G0-G5 to ADR 0057 decisions D1-D9.
- `ontology/arbitrage-trade/ontology.mts` (sha256 `180d60ee01e31373995b4844a95838c5ec0ac1d3d509159df7737889491abba0`) defines `GateEvaluation`, `CapPolicy`, `AllowlistEntry`, `KillSwitch`, and `ActivationRequest`.
- `ontology/arbitrage-trade/policy.mts` (sha256 `1a88f4a2f35050ccbe6e3073100731f969cbccfe9ff9164fef0b8768037fdc34`) pins `ARBITRAGE_PHASE_B_GUARDRAILS` and the canonical design criteria.
- `src/arbitrage-trade-ontology.mts` provides `evaluatePhaseBActivation`, `listPhaseBGateStatus`, and `assertPhaseBGuardrails`.
- `test/arbitrage-trade-ontology.test.mts` holds the synthetic fixture `act-1`. Its digests (`sha256:s3`, `sha256:adr`, `sha256:legal`) and cap magnitudes (100 / 500 / 1000) are test-only and are never production evidence.
- Preceding PRs were #461, #462, #466, and #475.

## Prerequisite classification

Class (a) means agent-completable rule or evidence preparation. Class (b) means a physical or host action is required. Class (c) means a legal, contract, real-money, or owner-only decision under `classifyGate` and `routeGate` discipline. A class (a) preparation never satisfies an activation gate by itself.

| ID | Prerequisite | Status | Class | Minimal owner decision |
|---|---|---|---|---|
| G0 | Current state readback | prepared, not satisfied | (a) | none for the readback |
| G1 | Donation seller registration | missing | (c) | OD-3 |
| G2 | Public ledger intake to use by CID | missing | (c) | OD-2, OD-3 |
| G3 | Paid signal read without execution | missing | (c) | OD-2 |
| G4 | Relief pool allocation | missing | (c) | OD-1, OD-2 |
| G5 | Running cost covered by own funds | missing | (c) | OD-1 |
| S3 | ADR 0021 S3 passage / JUN-168 | missing | (b) plus (c) acceptance | OD-4 |
| CAPS | CapPolicy limits | missing | (c) | OD-1 |
| ALLOWLIST | Venue and asset entries | missing | (c) | OD-3 |
| KILLSWITCH | Released state | missing, engaged | (c) | OD-3 |
| AUDIT | Audit, public ledger, rollback | missing | (c) | OD-2, OD-3 |
| Q1 | Donation floor | missing | (c) | OD-1 |
| Q2 | Allocation ratio | missing | (c) | OD-1 |
| Q3 | Recipient identification and consent | missing | (c) | OD-2 |
| Q4 | Jurisdiction, tax, settlement analysis | missing | (c) | OD-2 |
| Q5 | Settlement ledger canonical source | missing | (c) | OD-3 |
| Q6 | Initial allowlist | missing | (c) | OD-3 |
| Q7 | Initial cap values | missing | (c) | OD-1 |
| Q8 | Halt/release operators | missing | (c) | OD-3 |
| Q9 | Public ledger scope | missing | (c) | OD-2 |

G0 is the only (a) item. Its dated readback exists for 2026-12-20 and was re-verified on 2026-12-21 by the test run below. Refreshing it each cycle is agent-completable.

S3 is class (b) with class (c) acceptance. The receipt, readback, financial genesis, funding source, capped grant, distributed reservation, and live CID bridge all remain unresolved in JUN-168. Agents can prepare a verification checklist. Agents cannot produce the receipt, and no synthetic receipt is recorded anywhere in production evidence.

## Q1-Q9 DesignDecision scoring

Weights come from the canonical policy pinned in `ontology/arbitrage-trade/policy.mts`. The version is `design-default@2026-12-18.2`, the source is `com-junkawasaki/west-manifest@ee15238aa35dd4f1450928a5a76c440ceb740e6f:docs/process-cycle/ontology/design-decision-policy.mts`, the source sha256 is `3e486508e94eab9cc2e905b539ebd4736d68383e40e62a9e794c07eb8aaa9a7c`, and the weights digest is `01c099e10191e4a805e9d2dddcbddea6e4a1c3ea5606c1d41c00b82f3a0bd859`. No weight was invented or overridden.

The six criteria carry weights 4, 3, 3, 2, 1, and 3 in this order. They are verified-goal-throughput, reversibility, canonical-source-alignment, impact-containment, operational-simplicity, and cost-performance. Scores run from 0 to 10 per criterion, so the maximum total is 160. A score never grants authority, lifts a hold, or changes consent or safety conditions. `requiresOwner` comes from the class (c) classification, never from the score.

| Q | Highest option | Total | Runner-up | Routing |
|---|---|---|---|---|
| Q1 | prepare-proposal-only | 130 | defer-keep-missing 120 | owner, OD-1 |
| Q2 | prepare-proposal-only | 130 | defer-keep-missing 120 | owner, OD-1 |
| Q3 | defer-keep-missing | 120 | prepare-consent-format-draft 94 | owner, OD-2 |
| Q4 | defer-keep-missing | 120 | prepare-legal-brief-draft 95 | owner, OD-2 |
| Q5 | prepare-ledger-comparison | 121 | defer-keep-missing 120 | owner, OD-3 |
| Q6 | prepare-candidate-inventory | 131 | defer-keep-missing 120 | owner, OD-3 |
| Q7 | prepare-cap-shape-proposal | 134 | defer-keep-missing 120 | owner, OD-1 |
| Q8 | prepare-operator-roster-template | 123 | defer-keep-missing 120 | owner, OD-3 |
| Q9 | tie at 120 | 120 | tie at 120 | owner, OD-2 |

Every highest option is preparation or deferral. No highest option decides a governed value, selects a ledger, activates an allowlist, sets an active cap, or releases the kill switch. Q9 is an exact tie between deferring and preparing a field inventory, so it routes to the owner under the canonical tie rule. Q3 and Q4 defer wins because even drafting recipient identification or a legal brief needs owner and Legal input that does not yet exist.

## PROPOSAL_ONLY draft values

All values in this section carry the label `PROPOSAL_ONLY`. None is recorded as live or approved. None activates anything.

The proposed `CapPolicy` shape has `currency=null`, `perTradeLimit=null`, `dailyLimit=null`, `totalExposureLimit=null`, and `status=unknown`. Null stays null and is never zero-filled. The owner must confirm the currency and unit, supply three positive limits, and confirm ordering. A suggested check is per-trade at or below daily at or below total exposure. The magnitudes 100, 500, and 1000 in the test fixture are a shape example only and are not owner-approved production values.

The proposed `AllowlistEntry` shapes have `venueId=null` and `asset=null` with `status=unknown`. Only an owner-approved active venue entry and an owner-approved active asset entry can satisfy the allowlist check in `evaluatePhaseBActivation`.

The proposed `KillSwitch` shape keeps `state=engaged`. This dossier proposes no release. A release stays an owner-only act under Q8.

No `ActivationRequest` is proposed. The production count stays 0.

## Minimal owner decisions

Four decisions unblock AWAI-4565. Each decision can be taken once, with the evidence linked in the JSON companion.

OD-1 covers governed economic parameters. It needs a concrete donation floor with currency and unit for Q1, a runningCost to reliefPool ratio for Q2, cap values with currency and unit for Q7, the G4 ratio input, and a G5 commitment that running cost is covered by own funds. Evidence is the missing Q1, Q2, and Q7 prerequisites in the 2026-12-20 readback and ADR 0057 sections Q1, Q2, and Q7.

OD-2 covers Legal, consent, and public scope. It needs the Q3 recipient identification method and consent record format, the Q4 jurisdiction, tax, fund-settlement, and registration analysis, and the Q9 public and private field scope. No public step begins before Q4 closes. Evidence is the missing Q3, Q4, and Q9 prerequisites and ADR 0057 sections Q3, Q4, and Q9. Q9 also ties at 120 in the scoring above.

OD-3 covers the canonical ledger, the allowlist, and kill-switch operators. It needs the Q5 canonical settlement ledger through JUN-168, the Q6 named venue and asset entries, the Q8 named halt and release operators with a receipt format, and the G1 seller and mainnet registration input. A kill-switch release itself stays a separate owner act. Evidence is the missing Q5, Q6, and Q8 prerequisites, ADR 0057 sections Q5, Q6, and Q8, and open JUN-168.

OD-4 covers acceptance of real ADR 0021 S3 passage evidence. It needs acceptance of a host-produced S3 receipt and digest covering receipt and readback, financial genesis, funding source, capped grant, distributed reservation, and the live CID bridge. This is evidence acceptance rather than a value preference. Agents cannot fabricate it. Evidence is the missing S3 prerequisite, ADR 0021, ADR 0057 decision D1, and the gate rule that requires `evidenceDigest` to equal `s3GateReceiptDigest`.

## Verification

The test command was `YATAVERSE_OSDK_DEPS_FROM=/Users/junkawasaki/github/network-awai/app-itonami-yataverse node --import ./scripts/osdk/deps-fallback.mts --test test/arbitrage-trade-ontology.test.mts`. The fallback was needed because this worktree has no `node_modules` directory. The result was 22 pass and 0 fail.

The compile check was `pnpm run osdk:compile:check arbitrage-trade`. It reported the ontology up to date. No schema was touched by this dossier, so no regeneration was needed.

The historical readback at `docs/evidence/20261220-adr0057-phase-b-readiness.json` was not modified. No new factual gate evidence exists, so this dossier is a new dated file pair instead of an edit to history.
