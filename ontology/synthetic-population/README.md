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

## Wave 4 update (AWAI-5224): full coverage, new basis, visualization

- Values export refreshed from the merged apex Wave 4 collector: **726 values / 100 indicators** populated (95 pending with proven-search reasons in the apex `PENDING_REASONS` ledger). World population 2024: 217 country rows reconciled to the source world total (see apex `WORLD_POPULATION_RECONCILIATION`).
- **Update cycle proof**: re-export → `load --execute` published a new pinned snapshot, basis CID **`bafyreihfnxtu3nucpafkgdtbvbh4vsgbjtg4aauhzpnq6jffxfbncrqdpm`** (prior bases `bafyreicfismlr7h7v2j6cl4hupyrfufg5ttxlodot7ryq4a2jlqaur7adq`, `bafyreidtufoyzq5b7w53mq6mb4owjmwqetegwhkvytnkbiuvigzc5g4c3y`, and Wave 3 `bafyreihpu3y2bz4eomwjroq46ngtyxrnugxugf2lo366m3suqbkn76uxdy` remain valid — rollback is referencing a prior basis). Live readback (`readback-receipt-wave4.json`): 726 aggregates / 726 distinct rids / 20 suppressed / 100 indicators, sum reconciled, JP population series matches source. Rids are key-only functions, so refreshed values keep their rids; persistence is snapshot replacement, never mutation. Cadence: re-collect quarterly when the World Bank `lastupdated` vintage moves; `retrieved_at` stays per-value honest.
- **Visualization**: `web/src/earth-map/synthetic-population-overlay.mts` (browser-safe, lazy LOD like hojin/senzai overlays) renders graded country points on the default `_GlobeView` from `ontology/geo-domains/synthetic-population-l0-dataset.generated.mts` (regenerate with `scripts/gen-synthetic-population-dataset.mts`). Selectors: `?overlay=synthpop&synthpop-indicator=demo.population-total|econ.gdp-per-capita|demo.life-expectancy&synthpop-year=2020|2024`. Future buckets are intentionally absent (UN WPP 2024 Data Portal data routes probed 404 in Wave 4; nothing fabricated). Deploy gate: the web bundle is embedded in the production Worker (`worker/wrangler.jsonc` header requires owner approval + secrets for deploy), so the overlay goes live on the next approved Worker deploy; locally it is verified via `pnpm run web:build` + headless Chromium screenshot.
