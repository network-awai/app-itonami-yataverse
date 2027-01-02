# Synthetic population aggregates (AWAI-5056 Wave 3)

Registers the merged apex synthetic-population L0 aggregate schema in Yataverse
Ontology SQL and loads the 140 populated Wave 2 values through the real pipeline.

- Schema + facts: `src/synthetic-population.mts` (`PublicIndicator`,
  `SyntheticAggregate` ObjectTypes; deterministic apex rid as key; provenance fields;
  past/present/future horizon; small-cell suppression preserved — 20 of 140 stored
  with `value: null`, `suppressedSmallCell: true`). No individual rows, PII zero.
- Source export: `src/synthetic-population-values.json` (140 values / 39 indicators,
  exported from `network-awai/network-awai-apex` Waves 1-2; source epoch
  `bafyreih23xvrxpyo6gnv6bcwu4lb4fdefk35ligtxgtonqqpzxsaszrxoq`).
- Loader CLI: `scripts/synthetic-population.mts`
  - `load` — build pinned snapshot locally (prints basis CID).
  - `load --execute` — PUT snapshot CAR to `https://yataverse.com` via the repo
    client (`putCar`: import + per-block readback verification; CACAO auth from
    `~/.config/yataverse`, same wiring as `src/cli.mts`). Rollback: snapshots are
    content-addressed and the Wave 2 epoch is untouched; stop referencing the new
    basis CID.
  - `sql "<SELECT>" [--cid CID] [--local]` — live `POST /ontology/sql` or local SQL.
  - `verify [--write-receipt]` — live readback reconciliation (counts, distinct
    rids, suppressed, sum, JP population series) vs the Wave 2 expectations;
    receipt in `readback-receipt.json` next to this file.
- Live result (2027-01-02): basis CID
  `bafyreihpu3y2bz4eomwjroq46ngtyxrnugxugf2lo366m3suqbkn76uxdy`; readback
  140 aggregates / 140 distinct rids / 20 suppressed / 39 indicators; live sum
  equals expected sum (absDiff 0); JP population series matches source. The apex
  Senzai bridge (`toAggregateForecastSeries`, AWAI-4756/4759) consumes this series —
  see `test/synthetic-population.test.mts` (receipt-bound test).

```sh
node scripts/synthetic-population.mts load
node scripts/synthetic-population.mts load --execute
node scripts/synthetic-population.mts verify --write-receipt
node --test test/synthetic-population.test.mts
```
