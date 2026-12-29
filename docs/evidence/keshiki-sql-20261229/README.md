# Keshiki Track 1 — Imagery Ontology SQL Evidence (`AWAI-4769`)

- Parent issue: `AWAI-4766` (`https://linear.app/kotobalabs/issue/AWAI-4766`)
- Task issue: `AWAI-4769` (`https://linear.app/kotobalabs/issue/AWAI-4769`)
- Bot item: `1667` / Handan scope: `codex:AWAI-4769`
- Generated at (deterministic): `2026-12-29T00:00:00.000Z`
- Fixture label: `synthetic-tokyo-bay-haneda-l0-contract-fixture` (`dataOrigin=synthetic-contract-check`, `isFixture=true`, `liveTelemetry=false`, zero fabricated real-world claims)
- Schema version: `awai.keshiki.imagery.v1`
- `KESHIKI_DDL_SHA256`: `sha256:ff4f37b070af1f46a50b2b7fe828a933a9bbc7daf537f1e889035e801a35b487`
- Snapshot `basisCid`: `bafyreidyyj6jhj35ztzsfhbid3xmzahe7memsrnj4zagejgnjy5zqc6xgi`
- Snapshot `carSha256`: `sha256:330882fb9e561a97cc8abd4e7e225c6afab0fcbb7706073754e368c2ab63458b`
- Combined `queriesOutputSha256`: `sha256:6fcdb0d19d9660fabb163608877c3ad8f82f613fa8f68f2650389944ce52c82d`
- Receipt `receiptSha256`: `sha256:059491e5290a8a7751bfd39b80df9e1c8c2aa60344a9a37e2878c2d15bd4f587`

## Guardrails & Invariants

- Storage & runtime: `b2Compatible=true`, `b2BackedOnly=true`, `durableObjectsUsed=false`, `r2Used=false`, `fullTextBytesHeld=0`, `piiExcluded=true`, zero `.sh`/`.mjs` scripts, zero new runtime dependencies, zero modified existing files.
- Authority & epistemic boundary: `proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`, `executionEnabled=false`, `epistemicStatus="hypothesis"`, `observedPromotion="forbidden"`, `verdictProhibited=true`, non-empty `falsifiersJson`.
- Street-view PII gate: street-view observations strictly require `piiGateStatus` in `"metadata-only" | "redacted-verified"`; `"unblurred-rejected"`, `"not-applicable-orbital"` on street-view, and raw face/license-plate fields fail closed.
- Cosmic-scale lazy LOD: `scaleLevel="L0-earth-surface"` strictly enforced (L1–L4 mixing rejected).
- `unmeasured` observations remain `null` (never coerced to `0`): 2 scenes with `cloudCoverPct: null`, 1 object with `confidence: null`, 1 change delta with `spectralDeltaNdvi/Ndbi/Ndwi: null`.

## ObjectTypes & Fixture Counts

| ObjectType | Primary Key | Synthetic Rows | Key Invariants |
| --- | --- | ---: | --- |
| `KeshikiSourceAuditEntry` | `auditId` | 6 | 3 `admitted`, 1 `blocked-api-key-required`, 1 `blocked-license-unverified`, 1 `rejected-pii-gate`; `fullTextBytesHeld=0` |
| `ImagerySceneObservation` | `sceneId` | 4 | Sentinel-2 optical (x2), Sentinel-1 SAR (`cloudCoverPct: null`), redacted street-view panorama (`piiGateStatus="redacted-verified"`, `cloudCoverPct: null`, `gsdMeters: null`) |
| `DetectedObjectHypothesis` | `objectId` | 7 | `vessel` (x2, one `confidence: null`), `port-crane`, `aircraft`, `solar-array`, `storage-tank`, `construction-site`; `scaleLevel="L0-earth-surface"`, `epistemicStatus="hypothesis"`, `observedPromotion="forbidden"`, `verdictProhibited=true` |
| `ChangeDetectionDelta` | `deltaId` | 2 | `vessel-arrival` (unmeasured spectral deltas `null`) & `solar-expansion` (measured NDVI/NDBI/NDWI deltas) |
| `SurfaceReconstructionArtifact` | `artifactId` | 1 | `gsplat-3dgs`, `format="metadata-only"`, `executionPlane="gad-vulkan"`, `piiGateStatus="redacted-verified"`, `legacyOriginRef="ADR-2605092800"` |
| `ImageryToEntityLink` | `linkId` | 5 | 3 `chikyu-kukan` (`nga-world-port-index`, `ourairports`), 1 `industrial-isic`, 1 `hojin-chishiki`; `epistemicStatus="hypothesis"`, `observedPromotion="forbidden"` |

## Saved Read-Only Ontology SQL Queries (`dialect: palantir`)

| Query ID | Rows | Scanned | Read-Only | Output SHA-256 |
| --- | ---: | ---: | --- | --- |
| `keshiki-source-audit-summary` | 6 | 6 | true | `sha256:bffb6cbde16562845236259bb738788feca4378ef69ebeb63d604c50ee53f46a` |
| `keshiki-scene-objects` | 7 | 11 | true | `sha256:0ab8227994cdda21c4c826d4d940a1c3905c7bb80c3ce2351cf4642f58232f85` |
| `keshiki-change-deltas` | 2 | 11 | true | `sha256:15fe110ecec59f4a22a2f55afdb20eba9133244f89007a1aeb5cda5117bc487d` |
| `keshiki-chikyu-crosswalk` | 5 | 12 | true | `sha256:6b91d70c4f9486b62ceb4eea302b6100148aca487bf55228ade146cdf8b1dd86` |
| `keshiki-l0-globe-overlay` | 7 | 28 | true | `sha256:615e366c674ae48f9f722f7987535d4251ca74e38ca48a6bec21402a73128208` |

## DesignDecision (`design-default@2026-12-18.2`)

- Decision ID: `yataverse.keshiki.ontology-sql` / Scope: `codex:AWAI-4769`
- Inputs digest: `c5799103dbd8498d7edbb9f36650586b9c3d223251965ac0a00aaa8b11c2190f`
- `requiresOwner`: `false` (`outcome="agent-executes"`)

| Option | Total | Status |
| --- | ---: | --- |
| `a-independent-dapp-keshiki-gad-murakumo-l0-additive` | 148 | Winner |
| `b-extend-chikyu-kukan-directly` | 109 | Rejected |
| `c-revive-legacy-maps-runpod-k8s-risingwave` | 72 | Rejected |

## Verification Checks

- `deterministicTwice`: `true` (byte-identical canonical JSON & SHA-256 across repeated `--mode validate-only` runs)
- `emptyAllowedSourcesAllZero`: `true` (`allowedSources: []` returns `0` rows across all 5 saved queries)
- `writeRefusedVerified`: `true` (`DELETE`, `UPDATE`, `INSERT`, `CREATE TABLE`, `DROP TABLE` refused with `sql-write-refused`)
- Full receipt JSON: [receipt.json](./receipt.json)

> All records are read-only synthetic contract-check hypotheses (`proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`). No real-world empirical claims, verdicts, unblurred imagery, or PII are included.
