# Real arbitrage observations import (AWAI-4584)

## Source located

Real observation records exist locally on this host. The producer is
`network-awai/app-itonami-arbitrage` (`scripts/arb_measure.py` in the
profile copy at `itonami/profiles/awai-arb/scripts/`), schema
`awai-arb.price-observation.v1`, one JSON line per 60 second tick.
Documented data dir: `~/github/workspaces/awai-arb/price-observation/`
(see `docs/private-price-observation-20261122.md` in that repo).

- Files: 15 daily files, `price_observations-2026-11-21.jsonl` through
  `price_observations-2026-12-05.jsonl`, 17,365 ticks total.
- Range: first tick 2026-11-21T19:04:09.863Z, last tick
  2026-12-05T00:18:47.329Z. The series is stale at import time (about
  16 days old) and the documented launchd label
  `network.awai.arb-observe` is not loaded on this host. No new ticks
  were fabricated.
- Comparability: per tick each source carries `fresh` and each gap
  carries `comparable`, `fetch_skew_ms` and `diff_bps` for BTC-USD,
  ETH-USD and USDC-USD across Coinbase and Kraken. Usable gaps at the
  10 bps threshold: BTC-USD 17,245 of 17,342, ETH-USD 17,348 of 17,358,
  USDC-USD 17,356 of 17,357 (USDC never reached 10 bps).

## Import into Yataverse

`scripts/import-arbitrage-observations.mts` maps the JSONL to
the `arbitrage-trade` ontology through VALIDATE_ONLY actions only
(`register-arbitrage-opportunity`, `publish-arbitrage-signal`,
`create-trade-design-draft`, `record-price-observation`). Episodes are
consecutive usable gaps at or above 10 bps grouped by instrument and
low/high venue pair. Each episode becomes one `ArbitrageSignal` (peak
`diff_bps`, duration from first to last tick), one research-only
`TradeDesign` draft, and two `PriceObservation` legs from the peak
tick. Missing fee, slippage and cost-performance inputs stay `null`.
The validated rows are recorded with `buildOntologySnapshot` and
re-read with `verifyOntologySnapshot`. No production endpoint was
mutated and port 8788 was not touched.

- Facts: 3 opportunities, 1,971 signals, 1,971 trade designs,
  3,942 price observations (7,887 facts total).
- Snapshot id `arbitrage-trade-awai4584-real-observations`, basis CID
  `bafyreictugy5iu7tip375tymy4wubakuhp5ikleuujf5otfte7hq52wwzq`,
  CAR sha256 `8e030bcd02817e97004d2b8bebdd81d45d2eabaada5af6efd1133f351e40b6c4`
  (50,061,778 bytes). The CAR itself is a local build artifact and is
  not committed. Machine-readable evidence:
  [evidence/20261221-awai-4584-real-observations.json](evidence/20261221-awai-4584-real-observations.json).

## Six read-only functions, run twice

All six PR #466 functions returned byte-identical rows on two runs.

- `analyzeMarketSpreads`: 4 groups (coinbase/kraken both directions for
  BTC and ETH), freshRatio and comparableRatio 1.0 within recorded
  episodes, `execution=none`, `executionEnabled=false`,
  `requiresOwner=true`.
- `forecastPaperSpreadPersistence`: 1,971 rows, all
  `persistenceEstimate=null` because fee and slippage assumptions are
  absent from the source observations. No zero-fill.
- `computeRecommendationScorecards`, `rankTradeDesignDrafts` and
  `computeTradeRecommendationSuggest`: 1,971 rows each, all
  `totalScore=null`, `ownerDecisionRequired=true`,
  `ownerReason=missing-input`, suggestion `owner-decision`.
- `listRecommendationGateEvidence`: 1,971 rows, venue and asset
  allowlisted 0, cap and kill-switch state `null` (unknown), guards
  intact.

## Guardrails and verification

`executionEnabled=false`, `execution=none` and `requiresOwner=true`
hold on every function row. Missing evidence stays `null`. No public
feed, notification, email or live trade execution occurred. The new
script is TypeScript (`.mts`); no `.sh` or `.mjs` was added.

- `node --test test/arbitrage-trade-ontology.test.mts` — 22/22 passed.
- `pnpm run osdk:compile:check arbitrage-trade` — up to date.

## Remaining blockers

1. The observation bot is not running and the underlying series ended
   2026-12-05. Resume `network.awai.arb-observe` (or record its current
   plist/worktree target) before treating any later import as fresh.
2. Fee, slippage and cost-performance assumptions are governed values.
   Until the owner supplies them, forecasts and scorecards correctly
   route to `owner-decision` with null scores.
3. Phase B prerequisites from AWAI-4565 remain missing (no production
   cap policy, allowlist, kill-switch release, S3 receipt or legal
   review). Nothing here changes activation readiness.
