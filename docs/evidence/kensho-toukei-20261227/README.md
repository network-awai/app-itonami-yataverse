# Kensho Track A — Official Statistics Contradiction & Definition-Shift Audit (AWAI-4722)

- Parent issue: `AWAI-4721` / Scope: `codex:AWAI-4722`
- Generated at: `2026-12-27T13:53:04.631Z`
- Dataset label: `curated-official-stats-fixture` (`liveTelemetry=false`)
- Snapshot `basisCid`: `bafyreicuiki623t76eyxu7zaux2yuvslkoh5hkfogbqmk3ojhdq6l6bu2i`
- Schema DDL `sha256`: `sha256:6dddca5dfe59ef9a8fc18f4298482dd3a70f4e5db075100f9e115c674e68a43a`
- Input digest: `sha256:bfeb0d5bf79a83544d1a0e74dfb6a55b12de6302eb1482c9642268dc0b1d17e0`
- Governance: `b2Compatible=true`, `durableObjectsUsed=false`, `r2Used=false`, `piiExcluded=true`, `fullTextBytesHeld=0`

## Detector Summary

| Metric | Value |
| --- | ---: |
| Claims validated | 45 |
| Disagreements detected | 7 |
| Findings synthesized | 7 |
| Allocation plans | 1 |
| Unmeasured identities (null preserved) | 1 |
| Cross-agency divergence | 2 |
| Methodology/definition shift | 2 |
| Arithmetic identity break | 2 |
| Revision drift | 1 |

## Read-Only Ontology SQL Query Summaries (`dialect: palantir`)

| Query ID | Rows | Scanned | Read-Only |
| --- | ---: | ---: | --- |
| `crossAgencyDivergence` | 2 | 201 | true |
| `methodologyShift` | 2 | 227 | true |
| `revisionDriftSummary` | 1 | 151 | true |
| `disagreementSummaryByDetector` | 4 | 7 | true |
| `findingsGeoProjection` | 7 | 14 | true |
| `governanceInvariantAudit` | 4 | 60 | true |

## Bounded Murakumo Pilot

- Status: `executed`
- Model: `qwen4-35b-a3b` (`temperature=0`, `reasoning_effort=none`)
- Capacity: `observedFree=7`, `configured=8`, `headroomReserve=2`, `maxConcurrentSlots=2`, `maxObservedConcurrency=2`
- Items: `attempted=3`, `accepted=3`, `rejected=0`, `acceptRate=1`, `meanLatencyMs=8982.67`

| Finding ID | Detector | Latency (ms) | Node | Accepted | Prompt SHA-256 (prefix) | Reason / Error |
| --- | --- | ---: | --- | --- | --- | --- |
| `fnd-dis-ident-id-deu-pop-balance-2024` | `arithmetic-identity-break` | 10898 | `jacob` | true | `sha256:434dca533a8e` | ok |
| `fnd-dis-revdrift-jpn-real-gdp-qoq-annualized-pct-jp-cao` | `revision-drift` | 7584 | `dan` | true | `sha256:330ec2117de7` | ok |
| `fnd-dis-shift-gbr-unemployment-rate-pct-uk-ons-2023-to-2024` | `methodology-definition-shift` | 8466 | `dan` | true | `sha256:bb04d2f8ed99` | ok |

> All outputs are read-only evidence/proposals (`proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`). No fraud, guilt, or intent verdicts are generated.
