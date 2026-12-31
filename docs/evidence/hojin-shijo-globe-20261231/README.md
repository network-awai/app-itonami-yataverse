# Track 4: `hojin-chishiki` (1,568 pts) x `shijo-chishiki` (23 venues) L0 3D GlobeView Overlay (`AWAI-5052`)

- Parent issue: `AWAI-5048` / Task issue: `AWAI-5052` / Scope: `codex:AWAI-5052`
- Generated at (deterministic): `2026-12-31T14:15:00.000Z`
- Default projection: `globe-3d` (`_GlobeView`, basemap `yataverse-ipfs-self-hosted`)
- Scale gate: `L0-earth-surface` (`ITRF-WGS84`, `eagerLoadSubEarth=false`, toggle-off zero-compute)
- Combined projection digest: `sha256:6a38772fb8ecdb0921dd9eeba569a07105c3b8de18cae3cae761c3e97da5da1e`
- Receipt SHA-256: `sha256:49e091402e4f785438a4d196417fea21a86bc7bba470c4a4df426c5c2b7e6349`

## Upstream Source Provenance (read-only `cloud-itonami/itonami`)

| Domain | PR / Commit | Path | Source SHA-256 | Export Digest SHA-256 | B2 Ontology CID | Catalog Head |
| --- | --- | --- | --- | --- | --- | --- |
| `hojin-chishiki` | #573 (`741d6608`) | `docs/evidence/hojin-chishiki-wave4-20261229/globe-points.json` | `484b42b29a081f542692cd8656dc4dedb9df5cb87130eefc690926aaead2c3a4` | `14a79914298282cbd717f69a82fcb35046767f08a56b6d2bd86d48793b7a027d` | `bafyreiffbyvmdxfm2xmrlcmd5a3vfsf3d2pwm5q3zkt6ksl27eyxwqvaai` | seq 1 (`bafyreiau4yxjg...`), seq 2: `pending-track-1-awai-5048` |
| `shijo-chishiki` | #570 (`6aeeeecc`) | `docs/evidence/shijo-chishiki-wave2-20261229/globe-points.json` | `a393cfc1db1c080624b775524f9b62f98494e20e477554c7e686ae598dfe73cb` | `caa9f1e4074e54722162f1cda4ea55faaeefa14d512fa622b302dfd2f4a39834` | `bafyreibrzo46652jud4wxhdl7dpzvwdsppbpklfomxqj23yzrqq5n56ghq` | seq 1 (`bafyreidbd465b...`), seq 2: `pending-track-1-awai-5048` |

## Dataset Counts

- **`hojin-chishiki`**: `1568` points (`1000` issuers + `550` nonprofits + `18` exchanges [5 admitted / 13 rejected]; `1556` unique entity IDs + `12` repeated SEC CIK source rows disambiguated by `pointId`), `53` arcs, `43` countries, `1621` GeoJSON features.
- **`shijo-chishiki`**: `23` MIC venues, `31` mapped countries + `1` unmeasured (`TW`), `8` arcs, `62` GeoJSON features, `26911` venue entities.

## Deterministic CARv2 (`0x0401` MultihashIndexSorted) Shards

| Domain | Raw JSON | Gzip JSON | Overlay CID | Manifest CID | CARv2 Bytes | CARv2 SHA-256 |
| --- | ---: | ---: | --- | --- | ---: | --- |
| `hojin-chishiki` | 877177 B | 79507 B | `bafkreidxlk2dgbnpfc3uw5gapx6mrkmunfovnzwawndhwr2c42dimsw3te` | `bafyreigcd3irzlavjfq4wklluq5t6q4oomfbut5cyh7d7fp5aixjgyib7u` | 81151 B | `sha256:1c995743be8408b367679b39fec435f8ff464b0cbf82589e9caa9c1147d8c9a9` |
| `shijo-chishiki` | 47358 B | 5619 B | `bafkreibbkawwwr2ipkri7qrzozezbickmmahq7fyi5vtb327fesdskdqfm` | `bafyreifunwpqouyyigwtjw46hmdyazewzp3wqglvkyn5hr5ckd5kfry33u` | 7255 B | `sha256:46eede1a43a045772df46739e0a3491239facb7b366ba4db6993876381b93cb0` |

## Guardrails & Verification Checks

- `b2Compatible=true`, `b2BackedOnly=true`, `r2Used=false`, `durableObjectsUsed=false`, `fullTextBytesHeld=0`, `piiExcluded=true`, `externalApisUsed=false`, `externalHosts=[]`, `proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`.
- `projectionValid=true`, `carv2RoundtripVerified=true`, `doubleRunByteIdentical=true`, `nonL0ZeroCompute=true`, `toggleOffZeroCompute=true`, `shijoGzipUnder30KiB=true`, `hojinGzipUnder256KiB=true`.
- Full receipt JSON: [receipt.json](./receipt.json)
- Live loopback HTTP probe (`GET /ontology/map`, `app.js`, `app.css`): [http-probe.json](./http-probe.json)
- Handan closeout receipt (`gad`): [handan-receipt.json](./handan-receipt.json)
