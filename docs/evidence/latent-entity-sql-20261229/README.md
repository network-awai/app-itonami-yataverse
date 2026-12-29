# Senzai Track 1 — Latent Entity Ontology SQL Evidence (`AWAI-4758`)

- Parent issue: `AWAI-4756` (`https://linear.app/kotobalabs/issue/AWAI-4756`)
- Task issue: `AWAI-4758` (`https://linear.app/kotobalabs/issue/AWAI-4758`)
- Bot item: `1663` / Handan scope: `codex:AWAI-4758`
- Generated at (deterministic): `2026-12-29T00:00:00.000Z`
- Fixture label: `synthetic-japan-4-indicator-contract-fixture` (`dataOrigin=synthetic-contract-check`, `isFixture=true`, `liveTelemetry=false`, zero fabricated real-world claims)
- Schema version: `awai.senzai.latent-entity.v1`
- `LATENT_ENTITY_DDL_SHA256`: `sha256:02397cd3311a057ac82566dc96bfe28c68787d8efb62d35872895e577fb4143f`
- Snapshot `basisCid`: `bafyreicxla2xha6q5jqdwsk3aitwka6f3a5bi2zc2hi4t4gcepp3uxrcuu`
- Snapshot `carSha256`: `sha256:1b38e22e94c736f796877db89c3ec0db8fc4061afff0aa814362d00c9aaf93f4`
- Combined `queriesOutputSha256`: `sha256:3054a9fed96cd58e8484656e57044c66088531c35866f707b07b24c754f1ee1e`
- Receipt `receiptSha256`: `sha256:fcfccaf1a21ab638c59cff3b64fb05b8817ff968d604e31476ee5aba0e9a1af4`

## Guardrails & Invariants

- Storage & runtime: `b2Compatible=true`, `durableObjectsUsed=false`, `r2Used=false`, `fullTextBytesHeld=0`, `piiExcluded=true`, zero `.sh`/`.mjs` scripts, zero new runtime dependencies, zero modified existing files.
- Authority & epistemic boundary: `proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`, `executionEnabled=false`, `epistemicStatus="hypothesis"`, `observedPromotion="forbidden"`, `verdictProhibited=true`, `singlePrimaryKeyForced=false`.
- Cosmic-scale lazy LOD: `scaleLevel="L0-earth-surface"` strictly enforced (L1–L4 mixing rejected).
- `unmeasured` observations remain `null` (never coerced to `0`): 3 synthetic `ProxyObservationSeries` rows carry `value: null`.

## ObjectTypes & Fixture Counts

| ObjectType | Primary Key | Synthetic Rows | Key Invariants |
| --- | --- | ---: | --- |
| `ProxyObservationSeries` | `seriesId` | 15 | 4 indicator kinds (`vehicle-production`, `municipal-waste`, `regional-population-delta`, `disease-incidence`), 3 `value: null` rows |
| `LatentEntityHypothesis` | `latentId` | 6 | `scaleLevel="L0-earth-surface"`, non-empty `falsifiersJson`, `epistemicStatus="hypothesis"`, `observedPromotion="forbidden"`, `verdictProhibited=true` |
| `LatentIndicatorLoading` | `loadingId` | 12 | Joins hypotheses to proxy series with `lagPeriods`, `weight`, nullable `explainedVarianceShare` |
| `LatentToEntityLink` | `linkId` | 6 | 6 target domains, `epistemicStatus="hypothesis"`, `observedPromotion="forbidden"`, nullable `promptSha256` |
| `LatentLineageAssertion` | `lineageId` | 5 | 2 `split` + 2 `merge` + 1 `persist` (`coassignmentScore: null`), `singlePrimaryKeyForced=false` |

## Saved Read-Only Ontology SQL Queries (`dialect: palantir`)

| Query ID | Rows | Scanned | Read-Only | Output SHA-256 |
| --- | ---: | ---: | --- | --- |
| `latent-proxy-panel-rollup` | 12 | 15 | true | `sha256:14fb4ca6f991efa0fd41edf9d14ebef3957a4fcab7698b7f625b321a1d71adb2` |
| `latent-hypotheses-with-loadings` | 12 | 34 | true | `sha256:ddd2de724ccb59b2eb5a050c86d2f4b06b84b7887cfd763865306542c2dc26a2` |
| `latent-entity-links` | 6 | 12 | true | `sha256:cacd8dc81b0b636d077fe3c3b7675ee48570dad20ceac496e8fdc876929ca188` |
| `latent-lineage-transitions` | 5 | 37 | true | `sha256:5fba81072026165af956220505c8655547964522ccf4dee0dc910aa213e515b8` |
| `latent-l0-geo-projection` | 6 | 34 | true | `sha256:d507dffd152c217e2a6c254c91606aa1dc6979d0aa1172006c7db33bc7a6bf21` |

## DesignDecision (`design-default@2026-12-18.2`)

- Decision ID: `yataverse.senzai.latent-entity-sql` / Scope: `codex:AWAI-4758`
- Inputs digest: `00e61a71f2ed8217e6d41433eb5e6e48ba72af016db91c5783bfff5c14431bde`
- `requiresOwner`: `false` (`outcome="agent-executes"`)

| Option | Total | Status |
| --- | ---: | --- |
| `a-ripo-kensho-world-twin-additive-slices` | 149 | Winner |
| `c-llm-only-murakumo-latent-inference` | 113 | Rejected |
| `b-monolithic-new-repo-and-python-ml` | 90 | Rejected |

## Verification Checks

- `deterministicTwice`: `true` (byte-identical canonical JSON & SHA-256 across repeated `--mode validate-only` runs)
- `emptyAllowedSourcesAllZero`: `true` (`allowedSources: []` returns `0` rows across all 5 saved queries)
- `writeRefusedVerified`: `true` (`DELETE`, `UPDATE`, `INSERT`, `CREATE TABLE`, `DROP TABLE` refused with `sql-write-refused`)
- Full receipt JSON: [receipt.json](./receipt.json)

> All records are read-only synthetic contract-check hypotheses (`proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`). No real-world empirical claims, verdicts, or PII are included.
