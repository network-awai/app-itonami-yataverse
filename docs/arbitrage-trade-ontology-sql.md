# Arbitrage trade design in Yataverse Ontology SQL (ADR 0033 Phase A)

This ontology is design and observation data only. It encodes the ADR 0033 loop as `ArbitrageOpportunity`, `PriceObservation`, `ArbitrageSignal`, `TradeDesign`, `DonationIntake`, and `RevenueAllocation`. `Market` and `VenueStatus` are imported references to Torihiki metadata and keep their owning ontology.

Guardrails: `executionEnabled=false`, `execution=none`, compliance `NoExecution` and `EducationalOnly`, no investment advice, no guaranteed yield, paper PnL labelled `estimation`, and missing prices stay `null`. No broker binding, signing key, order route, wallet, or live settlement rail exists in this ontology.

## Query fresh comparable observations through a signal to its design

```sql
SELECT o.observationId, o.venue, o.asset, o.spreadBps,
       s.signalId, s.execution, d.tradeDesignId, d.requiresOwner
FROM PriceObservation o
JOIN ArbitrageSignal s ON s.signalId = o.signalId
JOIN TradeDesign d ON d.signalId = s.signalId
WHERE o.fresh = true AND o.comparable = true AND o.spreadBps >= 10.0
ORDER BY o.observationId
```

## Read-only functions

- `findArbitrageSignalCandidates` filters fresh, comparable observations above `minSpreadBps`.
- `summarizeSpreadDuration` groups observed bps and duration by venue pair and asset.
- `forecastPaperPnl` shows fee and slippage assumptions explicitly and labels the result `estimation`.
- `checkRevenueLoop` reports whether each donation intake equals its allocation total, returning `null` when an amount is unknown.

## SQL table definitions

The object types project directly into Ontology SQL tables. `ARBITRAGE_TRADE_TABLES` and `arbitrageDatasetSqlTables()` expose the same table/column contract for Dataset-backed use: `ArbitrageOpportunity`, `PriceObservation`, `ArbitrageSignal`, `TradeDesign`, `DonationIntake`, and `RevenueAllocation`.

## Phase B activation gates (ADR 0057 / AWAI-4556)

Phase B adds gate definitions only; execution remains `none` and
`executionEnabled=false`. Objects: `GateEvaluation`, `CapPolicy`,
`AllowlistEntry`, `KillSwitch`, `ActivationRequest`. Links:
`activation-gate-evaluations`, `activation-cap-policy`,
`activation-kill-switch`. Actions (all `VALIDATE_ONLY`, guards static):
`record-gate-evaluation`, `define-cap-policy`, `register-allowlist-entry`,
`record-kill-switch`, `request-activation`.

Read-only functions:

- `evaluatePhaseBActivation` returns `not-ready` when any prerequisite is
  missing, unknown or inactive, `unknown` when `requiresOwner` is unknown, and
  `ready-for-owner` only when all are satisfied. A `ready-for-owner` verdict is
  an input for an owner decision, never execution permission.
- `listPhaseBGateStatus` lists each gate evaluation for every activation
  request; a missing row stays `null` (`gateSatisfied = null`) and is never
  counted as satisfied.

Readiness checklist and remaining owner decisions:
[arbitrage-trade-phase-b-readiness.md](arbitrage-trade-phase-b-readiness.md).
