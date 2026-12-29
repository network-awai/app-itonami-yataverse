# Kensho Phase 2 Track 2 — Track A `gad` Handan Sync & L0 3D `_GlobeView` / Catalog Integration Descriptor (AWAI-4761)

- Scope: `codex:AWAI-4761` (parent `AWAI-4721`, `item:1665`)
- Closes deferred Track A Handan sync: `codex:AWAI-4722` (merged PR `#537`)
- Base commit: `4c0621ca24a37ffd038c30ecd73e73bebc9008cd` (`origin/main`, after PR `#553` merge)
- Non-conflict boundary: **7 new independent files only**; zero existing or shared files modified (`ontology/catalog/domain-catalog.mts`, `src/index.ts`, `src/ui/*`, `cosmic*`, `map*`, `senzai*`, `keishicho*`, `package.json`, `worker/*`, and `web/*` are untouched).
- Zero `.sh` / zero `.mjs` scripts.

> NOTE: `src/ontology/entity-sql-catalog.mts` does not exist on `main`. The canonical catalog registry in this repository is `ontology/catalog/domain-catalog.mts` (currently modified by open PR `#554`; PR `#553` has merged). `src/ontology/kensho-catalog-entry.mts` matches `DomainCatalogEntry` verbatim so it can be imported with zero friction once PR `#554` merges.

## Files Added

1. `src/ontology/kensho-catalog-entry.mts` — declarative `DomainCatalogEntry` + `CrossDomainBridge[]` + 4-table DDL/digest registration descriptor and fail-closed verifiers (`verifyKenshoCatalogRegistration`, `verifyKenshoCatalogAgainstDomainCatalog`).
2. `src/kensho/kensho-globe-projection.mts` — L0 Earth surface (`ITRF-WGS84`) 3D `_GlobeView` projection with strict scale-gated lazy LOD (returns uncomputed sentinel for `L1`–`L4` before accessing bundle or hooks).
3. `scripts/kensho-globe-export.mts` — CLI exporting deterministic L0 `_GlobeView` projection JSON and 5-scale lazy LOD matrix from `TOUKEI_CURATED_FIXTURE`.
4. `test/kensho-catalog-globe.test.mts` — Node test suite covering catalog verification, L0-only lazy LOD spy proof, deterministic points/arcs, unanchored handling, governance invariants, and source hygiene.
5. `docs/evidence/kensho-p2-t2-20261229/l0-globe-export.json` — deterministic CLI export artifact.
6. `docs/evidence/kensho-p2-t2-20261229/handan-sync.json` — redacted Handan `gad` `work-cycle` receipts for `codex:AWAI-4722` and `codex:AWAI-4761`.
7. `docs/evidence/kensho-p2-t2-20261229/README.md` — this evidence summary.

## Handan `gad` `work-cycle` Sync & Readback

Executed on `gad` via `su - gad` (`/home/gad/.local/bin/node` `v22.23.3`; root default `node` is `v18.19.1` and cannot load ESM `.mts`). Full redacted receipts are in [`handan-sync.json`](./handan-sync.json).

| Scope | Run ID | CRT Version | CRT Head (prefix) | `trees.crtChanged` | `routes.crtChanged` | `isolationVerified` | 4 Trees (`EC/FRT/NBR/PRT/TT`) | Feedback Decision |
| --- | --- | ---: | --- | --- | --- | --- | --- | --- |
| `codex:AWAI-4722` | `awai-4722-track-a-sync-20261229` | 1 | `5e0435436720` | `false` | `false` | `true` | `1 / 1 / 1 / 1 / 1` | `hold` (`maxStartsProposal=0`, trees preserved) |
| `codex:AWAI-4761` | `awai-4761-p2-t2-globe-20261229` | 1 | `8b061223a7a0` | `false` | `false` | `true` | `1 / 2 / 2 / 1 / 1` | `hold` (`maxStartsProposal=0`, trees preserved) |

Note: Both scopes preserve `proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`, `preservesFourTreesOnHold=true`, and `routesIsolationVerified=true`. `codex:AWAI-4722` feedback includes `owner-gate` in `holdReasons` alongside `freshness:stale`, `replan-required`, `ledger-hold`, `signal-unmeasured`, and `stability:unverified` (recorded verbatim in `handan-sync.json`).

## Catalog Registration Descriptor Verification

- `domainId`: `kensho`
- `rid`: `ri.ontology.yataverse.domain.kensho`
- `snapshotBasisCid`: `bafyreicuiki623t76eyxu7zaux2yuvslkoh5hkfogbqmk3ojhdq6l6bu2i` (`60` rows: 45 claims + 7 disagreements + 7 findings + 1 allocation plan)
- `KENSHO_DDL_SHA256`: `sha256:6dddca5dfe59ef9a8fc18f4298482dd3a70f4e5db075100f9e115c674e68a43a`
- `descriptorDigest`: `sha256:4951967c7e8044b43a4c2f3fe1ebb41d6696aa78b56c77e2e70f9b4628767031`
- `verifiedTableCount`: `4` (`KenshoSourceClaim`, `KenshoDisagreement`, `KenshoFinding`, `KenshoAllocationPlan`)
- Read-only `DOMAIN_CATALOG` compatibility check: `16` existing domains -> `17` projected domains, `2` cross-domain bridges (`geospatial`, `sekai`), zero conflicts.

## L0 3D `_GlobeView` Projection & Scale-Gated Lazy LOD

Export artifact: [`l0-globe-export.json`](./l0-globe-export.json) (`projectionDigest`: `sha256:9c6023e2cd2f66081fef024b55bb37f0977f75b15ecd5096b4ffb66d79f08062`).

| Scale | Level | Status | Computed | `getBundleCalls` | `itemsProcessed` | Points | Arcs |
| --- | ---: | --- | --- | ---: | ---: | ---: | ---: |
| `earth` | 0 | `projected` | `true` | 1 | 8 | 7 | 1 |
| `earth-moon` | 1 | `skipped-inactive-scale` | `false` | 0 | 0 | 0 | 0 |
| `solar-system` | 2 | `skipped-inactive-scale` | `false` | 0 | 0 | 0 | 0 |
| `milky-way` | 3 | `skipped-inactive-scale` | `false` | 0 | 0 | 0 | 0 |
| `cosmos` | 4 | `skipped-inactive-scale` | `false` | 0 | 0 | 0 | 0 |

- Projection frame: `ITRF-WGS84`, `projectionMode: "globe"`, `deckView: "_GlobeView"`
- Points: `7` findings across `3` countries (`DEU`, `GBR`, `JPN`), `0` unanchored
- Arcs: `1` `shared-indicator-comparison` great-circle arc (`DEU <-> JPN`, `gov_gross_debt_pct_gdp`, `8915.5 km`)
- Guardrails: `proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`, `piiExcluded=true`, `r2Used=false`, `durableObjectsUsed=false`, `fullTextBytesHeld=0`, `externalApisUsed=false`, `nonAccusatoryPolicyPassed=true`

## Verification

- `node --test test/kensho-toukei.test.mts test/kensho-catalog-globe.test.mts`: **11/11 pass**
- `node --test test/cross-domain-catalog-wiki.test.mts test/cosmic-scale-lod.test.mts`: **17/17 pass** (zero regression)
- `node scripts/kensho-globe-export.mts --out docs/evidence/kensho-p2-t2-20261229/l0-globe-export.json --check`: **exit 0 (`EXPORT_OK`)**
- Scoped strict `tsc --noEmit --erasableSyntaxOnly --strict --target es2024 --module nodenext --moduleResolution nodenext --allowImportingTsExtensions --skipLibCheck` on the 4 new `.mts` files:
  - **0 errors** in `src/ontology/kensho-catalog-entry.mts` and `src/kensho/kensho-globe-projection.mts`
  - **0 non-TS2591 errors** across all 4 new `.mts` files (only `TS2591` for `node:*` / `process` in CLI & test because `@types/node` is not installed in this repo)

> All outputs are read-only evidence/proposals (`proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`). No verdict, guilt, or fraud scores are emitted.
