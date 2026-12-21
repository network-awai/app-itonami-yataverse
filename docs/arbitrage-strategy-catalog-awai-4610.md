# Multi-strategy arbitrage catalog (AWAI-4610)

Owner decision context. Bot item 1478, Linear AWAI-4610, parent AWAI-4556. Preceding PRs #466/#475/#476/#477 merged on main. This catalog adds paper-stage strategy hypotheses only. It invents no live prices, no PnL, no cost receipts and no profitability claim for unobserved strategies.

Guardrails on every path. `executionEnabled=false`, `execution=none`, `requiresOwner=true`, `executionPermission=false`, `proposalOnly=true`, kill switch engaged, `ActivationRequest=0`, zero live trades, zero public feeds/notifications/emails, zero port 8788 touch.

## Paper viability separated from Phase B activation

`evaluatePaperStrategyViability` computes `paperHypothesisScore` from only four canonical criteria under `design-default@2026-12-18.2` (verified-goal-throughput weight 4, canonical-source-alignment weight 3, operational-simplicity weight 1, cost-performance weight 3). The Phase B live-execution criteria reversibility (weight 3) and impact-containment (weight 2) are excluded from the paper score and reported separately as read-only `phaseBGateStatus` (`ready-for-owner`, `not-ready` or `unknown`). A missing Phase B gate therefore never zeroes, caps or nulls paper viability. Missing paper evidence returns `null` components and a `null` total, never zero-filled. Observe-only paper baseline is 70 and reject paper baseline is 40.

Existing functions stay backward-compatible and fail-closed. `computeRecommendationScorecards`, `evaluatePhaseBActivation`, `listPhaseBGateStatus` and `assertPhaseBGuardrails` are unchanged in behavior.

## Catalog

| Strategy | Class | Required data kinds | Availability | Known friction model | Missing evidence |
|---|---|---|---|---|---|
| `cex-spot-taker` | `cex-spot` | ticker, latency, transfer | observed | fee 130 bps + slippage 10 bps = 140 bps, excluding transfer/rebalance/network | transfer, rebalance and network receipts; governed cost score; quantity/limitPrice |
| `cex-spot-maker-inventory` | `cex-spot` | ticker, depth, inventory, transfer, latency | unobserved | maker schedule unknown; pre-funded dual-venue inventory assumed | dual-venue ticker/depth series, maker schedule, inventory balances, receipts |
| `cex-dex-spot` | `cex-dex-spot` | ticker, depth, gas, transfer, latency | unobserved | DEX swap fee, pool slippage and gas unknown | DEX pool series, gas receipts, swap model, bridge receipts |
| `triangular-spot` | `triangular-spot` | ticker, depth, latency, transfer | unobserved | three-leg fee sum unknown | three-leg ticker/depth series, per-leg fees, feasibility receipts |
| `fx-regional-spread` | `fx-regional-spread` | ticker, transfer, latency | unobserved | regional fiat/stablecoin transfer and conversion fees unknown | regional fiat quotes, JPY/stablecoin series, transfer fees |
| `funding-rate-basis` | `funding-rate-basis` | ticker, depth, funding, borrow, transfer, latency | unobserved | funding and borrow/margin costs unknown | funding history, basis series, borrow costs, receipts |
| `lending-rate-spread` | `lending-rate-spread` | ticker, borrow, transfer, latency | unobserved | borrow/lend spread net of fees unknown | cross-venue borrow rates, lending rates, utilization, receipts |
| `compute-inference-arbitrage` | `compute-inference-arbitrage` | unit-cost, latency | unobserved | local Murakumo unit cost vs external API price unknown | Murakumo unit-cost receipts, external price receipts, equivalence, latency |

## Baseline fidelity for `cex-spot-taker`

Source of truth is the immutable `docs/evidence/20261221-awai-4604-us-taker-paper-estimate.json` plus `docs/arbitrage-paper-estimate-awai-4604.md`. That evidence is not modified by AWAI-4610.

- 1,972 episodes. 3 clear the 140 bps hurdle. Clear ratio 0.0015212981744421906 (0.15%).
- BTC-USD 1 of 916 (max 413.96 bps). ETH-USD 2 of 1,056 (max 267.11 bps). USDC-USD never reached 10 bps.
- Median peak spread 14.35 bps, p95 35.07 bps. Median net after 140 bps is -125.65 bps.
- Exact Ontology SQL baseline keeps `costPerformanceScore=null`, so the legacy scorecard total is `null` through missing-input rather than fabrication.

Under the new paper model the same baseline still has no governed paper cost score and no paper cost evidence reference, so `paperHypothesisScore` stays `null` for `cex-spot-taker` until transfer/rebalance/network receipts exist. The separating change matters once a governed cost score exists. With missing Phase B gates the legacy total was capped at 100 below the 110 observe-only baseline even at best-case verified-goal and cost scores. The paper total excludes reversibility and impact-containment weights, so missing Phase B gates no longer cap it. That decoupling never grants execution.

## Other strategies

The remaining seven strategies are registered as `unobserved` with `null` counts, `null` hurdles, `null` fees and `null` paper cost scores. Their paper viability and paper hypothesis scores are `null`. No profitable, viable or ready claim is made for them.

Machine-readable evidence. [evidence/20261221-awai-4610-strategy-catalog.json](evidence/20261221-awai-4610-strategy-catalog.json)

## Verification

- `node --test test/arbitrage-trade-ontology.test.mts`
- `pnpm run osdk:compile:check arbitrage-trade`
