# Value-chain Ontology SQL (AWAI-4546)

Schema `awai.value-chain-supply-chain.osdk.v1`. Canonical module: `ontology/value-chain/value-chain-sql.mts`. Tests: `test/ontology-value-chain-sql.test.mts`.

This is a deterministic in-memory Ontology snapshot over a normalised $100 value chain. It follows the Yataverse storage separation: Yataverse owns the verified bytes of the snapshot, and this module only projects evidence-shaped rows. It grants no permission, lifts no hold and executes no ontology action. `Data != Authority` is carried on every record and every query result row as `dataEqualsAuthority: false`.

## Tables

| Table | Key | Meaning |
| --- | --- | --- |
| `ValueChainNode` | `nodeId` | Chain participants (payer, creator, cocreator, platform, toll, waste) with `channel` = provenance kind |
| `ValueFlowEdge` | `edgeId` | Payer-to-recipient flows with `amountUsd` and `basis`; the Roblox toll edge carries `estimated_blend` |
| `SupplyChainBenchmark` | `benchmarkId` (= chainId) | Normalised $100 split per chain with capture, leakage, monitor cost and lock-in |
| `ValueLeakageDiagnostic` | `diagnosticId` | Platform / toll / waste layers with hop count for multi-hop analysis |
| `GrowthStrategyModel` | `strategyId` | Route and payment rail per chain, plus Relief Pool amount |
| `WellbecomingGuardrailCheck` | `checkId` | Guardrail status, monitor cost viability, `homophilyDiscount`, `outcomeAlignedShareFraction`, surveillance cap and lock-in |

Every table shares the base attributes `source`, `provenanceKind`, `provenanceRef`, `schemaVersion` and `dataEqualsAuthority`. The visible `source` column is informational. The enforced source for visibility filtering is the connector id (see below).

## Dataset and provenance separation

Six chains, each normalised to exactly $100.00. Components (creator + cocreator + platform + toll + waste) sum to 100.0, which the builder asserts.

| Chain | Provenance | Creator | Cocreator | Platform | Toll | Waste | Capture | Leakage | Monitor cost | Viable | Lock-in | Guardrail |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- | --- |
| `awai-app` | `assumed_design` (AWAI-4546) | 82.0 | 13.0 (fork/plugin 10.0 + Relief Pool 3.0) | 0.0 | 5.0 | 0.0 | 95.0 | 5.0 | 0.05 | true | `NONE` | `accepted` |
| `awai-animeka` | `assumed_design` (AWAI-4546) | 79.0 | 15.0 (translation/subtitle/derivative 12.0 + Relief Pool 3.0) | 0.0 | 6.0 | 0.0 | 94.0 | 6.0 | 0.06 | true | `NONE` | `accepted` |
| `youtube-ads` | `observed` (Alphabet FY2025 10-K) | 55.0 | 0.0 | 45.0 | 0.0 | 0.0 | 55.0 | 45.0 | 0.45 | false | `HIGH` | `external_baseline` |
| `youtube-ios` | `observed` (YPP 70/30 + Apple IAP 30%) | 49.0 | 0.0 | 21.0 | 30.0 | 0.0 | 49.0 | 51.0 | 0.51 | false | `HIGH` | `external_baseline` |
| `openweb-ana` | `observed` (ANA 2023/2025; toll = DSP 16.0 + SSP 13.0) | 36.0 | 0.0 | 0.0 | 29.0 | 35.0 | 36.0 | 64.0 | 0.29 | false | `HIGH` | `external_baseline` |
| `roblox-devex` | `observed` (Roblox FY2025 10-K) + `estimated_blend` on the toll edge | 22.1 | 0.0 | 52.9 | 25.0 | 0.0 | 22.1 | 77.9 | 0.779 | false | `VERY_HIGH` | `external_baseline` |

- `observed` rows are external baselines. The Roblox toll edge (25.0) additionally blends an estimated store/payment rate; `ValueFlowEdge` marks that single edge with `provenanceKind: estimated_blend` while its benchmark row stays `observed`.
- `assumed_design` rows are AWAI-4546 design assumptions for the Awai x402 chains, not measurements. They are kept under separate connectors so a filter can exclude them from observed evidence, and the guardrail join filters on `accepted` status.
- External-baseline rows carry `guardrailStatus: external_baseline` with `homophilyDiscount` 0.0 and no outcome-aligned share. No accepted wellbecoming guardrail is claimed for them.

Reference anchors: ANA 2023/2025 for the open-web stack; Alphabet FY2025 10-K ($40.367B advertising revenue of >$60B total) and YPP long-form for YouTube ads; Roblox FY2025 10-K (Bookings $6,788.4M, DevEx $1,503.1M = 22.14%, $0.0038/R$) for Roblox DevEx.

## Visibility rules (fail closed)

Each fact is tagged by a table-scoped connector id produced by `valueChainConnectorId(provenanceKind, table)`, for example `value-chain.observed.SupplyChainBenchmark` and `value-chain.assumed-design.WellbecomingGuardrailCheck`. Pass those connector ids as `allowedSources` to `executeSql`:

```ts
import { executeSql } from '../src/ontology-sql.mts';
import { buildValueChainSnapshot, valueChainAllowedSources } from '../ontology/value-chain/value-chain-sql.mts';

const snap = buildValueChainSnapshot();
executeSql(snap, 'SELECT chainId FROM SupplyChainBenchmark', {
  allowedSources: valueChainAllowedSources(), // all 12 connector ids
});
executeSql(snap, 'SELECT chainId FROM SupplyChainBenchmark', {
  allowedSources: valueChainAllowedSources(['observed']), // designs hidden
});
executeSql(snap, 'SELECT * FROM SupplyChainBenchmark', { allowedSources: [] }); // 0 rows
```

`allowedSources: []` denies every record on every table and every saved query. Omitting `allowedSources` applies no source filter, so callers that need a provenance boundary must pass it explicitly. Note that a bare source prefix such as `value-chain.observed` does not match the table-scoped connector ids; use `valueChainAllowedSources()`.

## Saved queries

All three are read-only SELECTs. DDL/DML is refused by `executeSql` with `sql-write-refused`. They run under both the standard dialect and `dialect: 'palantir'`.

### 1. `value-chain-capture-rollup`

Per-chain capture with a `JOIN` to the guardrail table for `guardrailStatus`, a `GROUP BY` provenance total (`provenanceTotalUsd`: 237.9 observed, 11.0 assumed_design), and `:chain_filter` bound through `{ parameters: { chain_filter } }` (`all` / `observed` / `assumed_design`; unknown values return 0 rows).

### 2. `value-chain-multi-hop-tolls`

CTE aggregation over `ValueLeakageDiagnostic` with `HAVING totalLeakageUsd >= 20.0`, then a windowed `SUM(...) OVER (PARTITION BY provenanceKind)` and a `JOIN` to the benchmark for monitor cost and lock-in. Returns Roblox 77.9, ANA 64.0, YouTube iOS 51.0 and YouTube ads 45.0.

### 3. `value-chain-guardrail-join`

`JOIN` of `WellbecomingGuardrailCheck` with `GrowthStrategyModel` and `SupplyChainBenchmark`, plus a windowed guardrail relief total and `ROW_NUMBER()` relief rank. Returns `strategyId`, `guardrailStatus`, `monitorCost`, `homophilyDiscount`, `outcomeAlignedShareFraction`, `reliefPoolUsd` and `dataEqualsAuthority` for every chain. `:chain_filter` here accepts `all`, a guardrail status (`accepted` / `external_baseline`) or a route.

## Dialect notes

- `:chain_filter` is the named-parameter marker. In the standard dialect `executeSql` tokenises `:name` the same way, so tests bind `{ parameters: { chain_filter: 'all' } }` explicitly; in the Palantir dialect the same marker is native. The helper `runValueChainQuery` binds it for you.
- Windowed aggregates (`SUM(x) OVER (PARTITION BY ...)`) and `ROW_NUMBER()` are supported by the Yataverse planner and by Foundry Ontology SQL.
- `HAVING` over a windowed alias is not portable, so Q2 aggregates in a CTE first and applies `HAVING` to the grouped total in the outer query.
- Q1 takes `guardrailStatus` from a `JOIN` to `WellbecomingGuardrailCheck` because the benchmark table does not carry that column; selecting it directly from the benchmark returns `null`.

## Verification

```bash
PATH="/opt/homebrew/opt/node@24/bin:$PATH" node --test test/ontology-value-chain-sql.test.mts
PATH="/opt/homebrew/opt/node@24/bin:$PATH" node --test test/ontology-security.test.mts test/ontology-position-map.test.mts
```

Storage premise for any persisted snapshot bytes is Backblaze B2 (never Cloudflare R2). No secret, token or PII is held. Port 8788 is untouched.
