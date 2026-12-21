# US taker paper estimation (AWAI-4604)

Owner decision 2026-12-21 (Bot item 1454, parent AWAI-4556).

- `feeAssumptionBps = 130` (Coinbase Advanced Intro 1 US taker ~0.90% + Kraken Pro $0-$10k taker 0.40%)
- `slippageAssumptionBps = 10`
- Combined friction 140 bps, excluding transfer, rebalance and network fees.
- Guardrails unchanged. `executionEnabled=false`, `execution=none`, `requiresOwner=true`, kill switch engaged, zero public feeds, notifications, emails, live trades, and zero port 8788 touch.

The previous null baseline in `docs/evidence/20261221-awai-4584-real-observations.json` is immutable and unchanged. This run adds an opt-in mode to `scripts/import-arbitrage-observations.mts` (`--ticket AWAI-4604 --fee-assumption-bps 130 --slippage-assumption-bps 10`) and new evidence in `docs/evidence/20261221-awai-4604-us-taker-paper-estimate.json`.

## Source rebuilt with resumed ticks

The local series at `~/github/workspaces/awai-arb/price-observation` now includes the resumed 2026-12-21 file from AWAI-4603.

- 16 files, 17,385 ticks. Range 2026-11-21T19:04:09.863Z to 2026-12-21T08:30:16.052Z.
- The 2026-12-21 file contributed 20 lines at import time and 1 additional ETH episode above the 10 bps recording threshold. Episodes rose from 1,971 to 1,972.
- Usable gaps. BTC-USD 17,265 of 17,362, ETH-USD 17,368 of 17,378, USDC-USD 17,376 of 17,377. USDC-USD never reached 10 bps.
- Freshness at import. Age is measured from the last tick (2026-12-21T08:30:16.052Z) to import time. The resumed series is current at tick time, while the long gap between 2026-12-05 and 2026-12-21 remains in the source. No ticks were fabricated.

## Exact Ontology SQL outputs (fee 130, slippage 10, costPerformanceScore null)

How `src/arbitrage-trade-ontology.mts` computes these values.

- `forecastPaperSpreadPersistence` computes `netSpreadBps = spreadBps - feeAssumptionBps - slippageAssumptionBps` and `persistenceEstimate` from duration, observation count, fresh ratio and comparable ratio. Both are null only when fee or slippage is null (or other required inputs are missing). With fee and slippage supplied, they compute.
- `forecastPaperPnl` would compute `paperPnlEstimate` only when quantity and limitPrice are present. The imported TradeDesign drafts carry no quantity or limitPrice, so paper PnL stays null. No notional was invented.
- `computeRecommendationScorecards` derives `verifiedGoalScore` from netSpreadBps, `operationalScore=10` when fee and slippage are non-negative, and `costScore` directly from `costPerformanceScore` plus a non-empty `costEvidenceRef`. When `costPerformanceScore` is null, `costScore` is null, `totalScore` is null, `chosenOption=owner-decision`, and `ownerReason=missing-input`. Fee and slippage do not substitute for the governed cost score.
- `rankTradeDesignDrafts` and `computeTradeRecommendationSuggest` share the same scorecard CTE and the same result.

Snapshot `arbitrage-trade-awai4604-real-observations`, basis CID `bafyreicnde2fag25a6prl3im6owmf7ipthzyxv7t3kop6kpufb2d3rzzzq`, CAR sha256 `8f77ba0e3487d82abc667e1072ac6b1c9668e450faec032934ef4f84b54015b1` (51,201,354 bytes). Facts. 3 opportunities, 1,972 signals, 1,972 trade designs, 3,944 price observations. VALIDATE_ONLY store rows after validation 0. No production endpoint was mutated.

All six read-only functions were run twice with byte-identical rows.

| Function | Rows | Exact result with fee 130 and slippage 10 |
| --- | --- | --- |
| `analyzeMarketSpreads` | 4 | coinbase->kraken BTC 544 signals max 413.96 bps avg 18.99, ETH 542 signals max 267.11 avg 18.61. kraken->coinbase BTC 372 signals max 88.44 avg 17.04, ETH 514 signals max 95.05 avg 17.10. freshRatio 1.0 and comparableRatio 1.0 in recorded episodes. `execution=none`, `executionEnabled=false`, `requiresOwner=true`. |
| `forecastPaperSpreadPersistence` | 1,972 | 456 known `persistenceEstimate`, 1,516 null. Null rows are single-tick episodes with durationSeconds 0, which the SQL correctly refuses to score. `netSpreadBps = peak spread - 140` on every row with a signal. |
| `computeRecommendationScorecards` | 1,972 | All `totalScore=null`, `chosenOption=owner-decision`, `ownerDecisionRequired=true`, `ownerReason=missing-input`, strictly because `costPerformanceScore` and `costEvidenceRef` are null. |
| `rankTradeDesignDrafts` | 1,972 | All `totalScore=null`, `ownerDecisionRequired=true`, `ownerReason=missing-input`. |
| `listRecommendationGateEvidence` | 1,972 | venueAllowlisted 0, assetAllowlisted 0, capStatus null, killSwitchState null (unknown, not released). |
| `computeTradeRecommendationSuggest` | 1,972 | All `totalScore=null`, `suggestion=owner-decision`, `chosenOption=owner-decision`, `ownerReason=missing-input`. |

## Sensitivity view (ESTIMATION_HYPOTHESIS)

This section is offline arithmetic on observed peak spreads. It is not an Ontology SQL result and it is not evidence for `costPerformanceScore`. No transfer, rebalance or network receipt was invented.

- Episodes 1,972. Only 3 clear the 140 bps hurdle (spread > 140). BTC-USD 1 of 916 (max 413.96 bps). ETH-USD 2 of 1,056 (max 267.11 bps). Clear ratio 0.15%.
- Distribution of peak spreads. Overall max 413.96 bps, median 14.35 bps, p95 35.07 bps. After subtracting 140 bps, median net -125.65 bps and p95 net -104.93 bps. BTC median 14.51 bps p95 35.80 bps. ETH median 14.21 bps p95 34.40 bps.
- Under `design-default@2026-12-18.2` with the current missing gate evidence, the scorecard components are verifiedGoal from net spread, reversibility 0 (no released kill switch), canonical 10, impact 0 (no allowlist, no cap policy, kill switch not released), operational 10, and cost from `costPerformanceScore`.
- Exact case in the snapshot. `costPerformanceScore=null` gives `totalScore=null` and owner-decision on every row, regardless of spread.
- Hypothetical supplied-cost case. If a governed `costPerformanceScore` in 0..10 with `costEvidenceRef` were supplied, `totalScore = 40 + 4*verifiedGoalScore + 3*costPerformanceScore`. Observe-only baseline total is 110 and reject baseline total is 80. Draft-design requires total above 110, a total of exactly 110 is a tie and routes to the owner, and a total below 110 resolves observe-only. Even the best case verifiedGoal 10 and cost 10 gives 100, which is below 110. With current gate evidence missing, every supplied-cost variant resolves observe-only and none resolves draft-design. The 3 hurdle-clearing episodes are not an exception because the other criteria still bind.

## Remaining inputs

1. A governed `costPerformanceScore` and `costEvidenceRef` backed by real transfer, rebalance and network cost evidence. Fee and slippage assumptions alone do not produce a scorecard total.
2. Quantity and limitPrice (or an explicit notional policy) before `forecastPaperPnl` can produce a paper PnL estimate. None was invented here.
3. Phase B prerequisites from AWAI-4565 remain missing (allowlist, cap policy, kill-switch release, S3 receipt, legal review). Gate evidence above stays unknown or not allowlisted.
4. The resumed bot produced 20 lines on 2026-12-21 at import time. Continued operation and the 2026-12-05 to 2026-12-21 gap should be tracked in AWAI-4603.

## Verification

- `node --test test/arbitrage-trade-ontology.test.mts` results are recorded in the PR.
- `pnpm run osdk:compile:check arbitrage-trade` results are recorded in the PR. The ontology schema was not touched in this change.
- Machine-readable evidence. [evidence/20261221-awai-4604-us-taker-paper-estimate.json](evidence/20261221-awai-4604-us-taker-paper-estimate.json)
