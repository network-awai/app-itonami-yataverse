# Keshiki Wave 2C — L0 3D GlobeView Overlay, CARv2 Shard & PLATEAU L-1..L-3 Spatial Join (`AWAI-5027`)

- Parent issue: `AWAI-5022` (`https://linear.app/kotobalabs/issue/AWAI-5022`)
- Task issue: `AWAI-5027` (`https://linear.app/kotobalabs/issue/AWAI-5027`)
- Bot item: `1754` / Handan scope: `codex:AWAI-5027`
- Generated at (deterministic): `2026-12-31T00:00:00.000Z` (fixture `recordedAt=2026-12-29T00:00:00.000Z`)
- Default projection: `globe-3d` (`_GlobeView`, basemap `yataverse-ipfs-self-hosted`)
- Scale gate: `L0-earth-surface` (`ITRF-WGS84`, `loadedScaleLevels=["L0-earth-surface"]`, `eagerLoadSubEarth=false`)
- Additive-only fence: `existingFilesModified=0` (100% new files)
- Fixture: `synthetic-tokyo-bay-haneda-l0-contract-fixture` (`dataOrigin=synthetic-contract-check`, `isFixture=true`, `liveTelemetry=false`)

## Deterministic Digests & CARv2 Artifacts

| Artifact | Value |
| --- | --- |
| `KESHIKI_DDL_SHA256` | `sha256:ff4f37b070af1f46a50b2b7fe828a933a9bbc7daf537f1e889035e801a35b487` |
| `inputsDigest` | `sha256:b19520d1e098f15b30f483c00fe3f6a28de7cdb321340549662ca6bbd1e44357` |
| `projectionDigest` | `sha256:6e95bffc402a6fcfc4f99351428deb5b9269149a7cb5732b4f3684227cdcb25e` |
| `overlayBundleSha256` (54850 B raw) | `sha256:fd46cc3b7b4de052a928b08c7521e2b1a9a16b78967d352091cdee2cb33fe1e4` |
| `overlayCid` (7865 B gzip) | `bafkreihvdjygoyq3n5uicgat5bcjx2bahxhwlrnpcplxgweau67gc7qmb4` |
| `overlayGzipSha256` | `sha256:f51a7067621b6f68811813e8449be8203dcf65c5af13d7735880a7be617e0c0f` |
| `manifestCid` (1391 B DAG-CBOR) | `bafyreihpc2dbzgzoqachmw3scgwhfnh2ply2nvtipvupunzg5utwogk2e4` |
| `manifestCborSha256` | `sha256:ef16861c9b2e8004765b7211ac72b4fa7af1a6d6687d68fa3726ed2767195a27` |
| `carv2Sha256` (9552 B, 0x0401 index) | `sha256:0f21250c8c1ed9990ffa1a44a534d4f1a61c5ea17fba154a64a3f6a85aef5ea8` |
| `receiptSha256` | `sha256:0429289a31487e8be70ac17f35546bc2d16ae67276e45f984af51da6f2c86084` |

## Lazy PLATEAU L-1..L-3 Spatial Join Bridge Descriptors (`AWAI-4800` / `AWAI-4801`)

- Total lazy bridge descriptors: `8` (`L-1=3`, `L-2=4`, `L-3=1`, `direct=0`, `corridor=8`)
- `L-4` semantic graph is NEVER referenced or eagerly loaded at L0.

| Tile ID | Scale | CID | Self-Hosted Path | Links |
| --- | --- | --- | --- | ---: |
| `tokyo-l1-city-corridors` | `L-1` | `bafkreihi4w3i56l23hk3vr2zp3fueuwexyycl6p5x4haws3qn2jlqnr4l4` | `/ipfs/bafkreihi4w3i56l23hk3vr2zp3fueuwexyycl6p5x4haws3qn2jlqnr4l4` | 3 |
| `tokyo-l2-plateau-buildings` | `L-2` | `bafkreie46ubryzf7fn43ke7fo77m3evqlvh6zwn6lfwhilpsee7ojlec7u` | `/ipfs/bafkreie46ubryzf7fn43ke7fo77m3evqlvh6zwn6lfwhilpsee7ojlec7u` | 4 |
| `tokyo-l3-street-objects` | `L-3` | `bafkreigfrbyb4h2622guve2725kpb2hupi6kn2cvumofwqpvg3zihdyuam` | `/ipfs/bafkreigfrbyb4h2622guve2725kpb2hupi6kn2cvumofwqpvg3zihdyuam` | 1 |

## Guardrails & Invariants

- Storage & runtime: `b2Compatible=true`, `b2BackedOnly=true`, `r2Used=false`, `durableObjectsUsed=false`, `fullTextBytesHeld=0`, `piiExcluded=true`, `externalApisUsed=false`, `externalHosts=[]`.
- Epistemic & authority boundary: `proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`, `executionEnabled=false`, `epistemicStatus="hypothesis"`, `observedPromotion="forbidden"`, `verdictProhibited=true`.
- Unmeasured nulls preserved: `cloudCoverPct=2`, `gsdMeters=1`, `confidence=1`, `spectralDeltas=1`, `splatCount=0`.
- CARv2 layout: `dataOffset=51`, `dataSize=9391`, `indexOffset=9442`, `indexSize=110`, `indexedBlockCount=2`.

## Lazy LOD Scale-Gating Matrix

| `activeScale` | Active | `getBundle` Calls | Layers | Scenes | Objects | PLATEAU Links |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `L0-earth-surface` | `true` | 1 | 5 | 4 | 7 | 8 |
| `L-1` | `false` | 0 | 0 | 0 | 0 | 0 |
| `L-2` | `false` | 0 | 0 | 0 | 0 | 0 |
| `L-3` | `false` | 0 | 0 | 0 | 0 | 0 |
| `L-4` | `false` | 0 | 0 | 0 | 0 | 0 |
| `tokyo-city` | `false` | 0 | 0 | 0 | 0 | 0 |
| `tokyo-district` | `false` | 0 | 0 | 0 | 0 | 0 |
| `tokyo-street` | `false` | 0 | 0 | 0 | 0 | 0 |
| `L1-earth-moon` | `false` | 0 | 0 | 0 | 0 | 0 |
| `L2-solar-system` | `false` | 0 | 0 | 0 | 0 | 0 |
| `L3-milky-way` | `false` | 0 | 0 | 0 | 0 | 0 |
| `L4-cosmos` | `false` | 0 | 0 | 0 | 0 | 0 |
| `L1` | `false` | 0 | 0 | 0 | 0 | 0 |
| `L2` | `false` | 0 | 0 | 0 | 0 | 0 |
| `L3` | `false` | 0 | 0 | 0 | 0 | 0 |
| `L4` | `false` | 0 | 0 | 0 | 0 | 0 |

## DesignDecision (`design-default@2026-12-18.2`)

- Decision ID: `yataverse.keshiki.l0-globe-plateau` / Scope: `codex:AWAI-5027`
- Inputs digest: `570dd7c97db84d662d72c407f8b85dfc937784bd3bd5a7d608c9811570eb2ac3`
- `requiresOwner`: `false` (`outcome="agent-executes"`)

| Option | Total | Status |
| --- | ---: | --- |
| `a-additive-l0-globe-carv2-and-lazy-plateau-descriptors` | 155 | Winner |
| `b-eager-load-plateau-l1-l3-into-l0-shard` | 78 | Rejected |
| `c-external-tile-apis-and-server-do-r2` | 40 | Rejected |

## Verification Checks

- `projectionValid`: `true`
- `carv2RoundtripVerified`: `true`
- `doubleRunByteIdentical`: `true`
- `sourceBundleImmutable`: `true`
- `nonL0ZeroCompute`: `true`
- `eagerLoadSubEarthFalse`: `true`
- `gzipUnder30KiB`: `true`
- Full receipt JSON: [receipt.json](./receipt.json)

> All records are read-only synthetic contract-check hypotheses (`proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`). Zero existing files were modified.
