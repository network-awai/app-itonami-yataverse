# Senzai Wave 2C — L0 3D GlobeView Latent Entity Overlay & CARv2 Export (`AWAI-4821`)

- Parent issue: `AWAI-4756` (`https://linear.app/kotobalabs/issue/AWAI-4756`)
- Task issue: `AWAI-4821` (`https://linear.app/kotobalabs/issue/AWAI-4821`)
- Bot item: `1718` / Handan scope: `codex:AWAI-4821`
- Generated at (deterministic): `2026-12-29T00:00:00.000Z`
- Scale gate: `L0-earth-surface` (`ITRF-WGS84`, strict L1-L4 zero-compute lazy LOD)
- PR #574 conflict fence: `existingFilesModified=0` (100% additive new files)
- Fixture: `synthetic-japan-4-indicator-contract-fixture` (`dataOrigin=synthetic-contract-check`, `isFixture=true`, `liveTelemetry=false`)

## Deterministic Digests & CARv2 Artifacts

| Artifact | Value |
| --- | --- |
| `LATENT_ENTITY_DDL_SHA256` | `sha256:02397cd3311a057ac82566dc96bfe28c68787d8efb62d35872895e577fb4143f` |
| `projectionDigest` | `sha256:691b5e077a352fb388e60a93c52fd552ec7930f913a240386fa2a84222f5a51d` |
| `overlayBundleSha256` (31145 B raw) | `sha256:9e1e0e1cd9def2c8336913cbe62defb6d173f5206cf44e371aa77b8f5eb74557` |
| `overlayCid` (5371 B gzip) | `bafkreiepqndjk2zbc5doi7ltxa7qvsvrpo3g6n5sipnivximgamf45oklm` |
| `overlayGzipSha256` | `sha256:8f8346956b211746e47d73b83f0acab17bb66f37b243da8add0c30185e75ca5b` |
| `manifestCid` (1039 B DAG-CBOR) | `bafyreih6rjn77eqvzmasx2iskjlmilygdpbly7eso4wp7plpldagkinnue` |
| `manifestCborSha256` | `sha256:fe8a5bff9215cb012be9125256c42f061bc2bc7c92772cffbd6f58c06521ada1` |
| `carv2Sha256` (6706 B, 0x0401 index) | `sha256:9996a88f18d7031cbc2289c3c56dfc22e7e3f57967028ce1935e1e222d9f95f7` |
| `receiptSha256` | `sha256:197df956d1980941dae81712db1b3b8732bf276576b3b7db8e6e521c84f64e7e` |

## Guardrails & Invariants

- Storage & runtime: `b2Compatible=true`, `r2Used=false`, `durableObjectsUsed=false`, `fullTextBytesHeld=0`, `piiExcluded=true`, `externalApisUsed=false`, `externalHosts=[]`.
- Epistemic & authority boundary: `proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`, `epistemicStatus="hypothesis"`, `observedPromotion="forbidden"`, `verdictProhibited=true`, `singlePrimaryKeyForced=false`.
- CARv2 layout: `dataOffset=51`, `dataSize=6545`, `indexOffset=6596`, `indexSize=110`, `indexedBlockCount=2`.

## Lazy LOD Scale-Gating Matrix

| `activeScale` | Active | `getBundle` Calls | Layers | Nodes | Arcs |
| --- | --- | ---: | ---: | ---: | ---: |
| `L0-earth-surface` | `true` | 1 | 3 | 6 | 5 |
| `L1-earth-moon` | `false` | 0 | 0 | 0 | 0 |
| `L2-solar-system` | `false` | 0 | 0 | 0 | 0 |
| `L3-milky-way` | `false` | 0 | 0 | 0 | 0 |
| `L4-cosmos` | `false` | 0 | 0 | 0 | 0 |
| `L1` | `false` | 0 | 0 | 0 | 0 |
| `L2` | `false` | 0 | 0 | 0 | 0 |
| `L3` | `false` | 0 | 0 | 0 | 0 |
| `L4` | `false` | 0 | 0 | 0 | 0 |

## DesignDecision (`design-default@2026-12-18.2`)

- Decision ID: `yataverse.senzai.l0-globe-overlay` / Scope: `codex:AWAI-4821`
- Inputs digest: `54111b5e6f480af707f0ecaae22daaa25e3d46be036918fce3097c932cfd2db0`
- `requiresOwner`: `false` (`outcome="agent-executes"`)

| Option | Total | Status |
| --- | ---: | --- |
| `a-additive-l0-gated-overlay-and-carv2` | 152 | Winner |
| `b-edit-earthmapview-during-open-pr574` | 97 | Rejected |
| `c-server-do-rendering-with-external-hosts` | 49 | Rejected |

## Verification Checks

- `projectionValid`: `true`
- `carv2RoundtripVerified`: `true`
- `doubleRunByteIdentical`: `true`
- `whatIfBundleImmutable`: `true`
- `l1ToL4ZeroCompute`: `true`
- `gzipUnder30KiB`: `true`
- Full receipt JSON: [receipt.json](./receipt.json)

> All records are read-only synthetic contract-check hypotheses (`proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`). Zero existing files were modified.
