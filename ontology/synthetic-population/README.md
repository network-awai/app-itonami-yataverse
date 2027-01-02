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

## Wave 5 update (AWAI-5056): granularity ladder, sub-country population, building grid

- **Ladder**: world > region-bloc > country > region-state > prefecture-state >
  municipality > district-town > district-grid > building-grid. Every value's
  `geoGranularity` now matches its `geoKey` scope exactly (apex
  `geoGranularityForKey` audit test over all values; WLD rows are `world`, JP
  national density/vacant rows are `country`).
- **Values**: export refreshed from the apex Wave 5 collector — **3536 values /
  100 indicators** (coverage unchanged at 100/195 indicators; granularity depth
  added inside `demo.population-total`). JP ladder: prefectures 47 x 2024
  (Statistics Bureau estimates; sum 123,803,000 vs World Bank JP 2024
  123,975,371, residual 172,371) and 47 x 2020 Census (sum 126,146,099 vs WB
  126,261,000, residual 114,901); municipalities 1718 (per-prefecture sums equal
  prefecture rows exactly); district-town wards 198 (parent-city sums exact).
  Eurostat NUTS1/NUTS2 2024: 310 region rows (source-sparse). US Census states:
  the Census API now demands an API key (Missing Key page observed 2027-01-02);
  left pending with that reason, never fabricated.
- **Building layer**: 420 ward-specific 0.005-degree grid cells for Tokyo wards
  13101/13102/13103/13104/13113 — 2020 Census ward populations allocated
  dasymetrically by OSM building footprint counts (Overpass; GHSL-POP/WorldPop
  100m routes probed 404). Per-ward grid sums reconcile to ward census within
  rounding (max diff 4 persons); cells <100 persons suppressed at persistence.
- **Live load (sharded)**: the single 3536-value basis (100,941 quads) exceeds
  the Worker expansion limits (50k quads / 8MB maxBytes; HTTP 422 observed), so
  Wave 5 loads **six shard bases** of 600 values (`load-shards --execute`,
  `verify-shards` all `reconciled`). Per-level live unions for
  `demo.population-total`: municipality 1718 rows sum 126,146,099 (exact vs
  prefecture 2020), prefecture-state 94 rows sum 249,949,099, district-town 198
  rows sum 37,532,334, building-grid 420 cells sum 1,087,399 (= ward census
  1,089,613 minus suppressed small cells), region-state 310 rows. Evidence:
  `readback-receipt-wave5.json`. Rollback remains referencing a prior basis
  (Wave 4 base `bafyreihfnxt...` still served by the same endpoint).
- **Visualization tiers**: `?overlay=synthpop&synthpop-geo=country|prefecture|grid`
  (default country). Prefecture tier plots 47 capital points for 2020/2024;
  grid tier plots the 420 Tokyo pilot cells for 2020. Municipality points are
  not plotted (no centroid source in the export; rows remain SQL-queryable).
  Regenerate data with `scripts/export-synthetic-population-values.mts --apex <path>`
  then `scripts/gen-synthetic-population-dataset.mts`.
