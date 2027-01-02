# Keshiki Wave 3B — Backblaze B2 CARv2 Publish & Live `catalog-head` Readback (`AWAI-5209`)

- Parent issue: `AWAI-5206` (`https://linear.app/kotobalabs/issue/AWAI-5206`)
- Task issue: `AWAI-5209` (`https://linear.app/kotobalabs/issue/AWAI-5209`)
- Tracking issue: `AWAI-329` (`keshiki`: `0/5` → `1/5` verified B2 `catalog-head` CIDv1)
- Bot item: `1886` / Handan scope: `codex:AWAI-5209`
- Verified at: `2027-01-02T06:40:04.386Z`
- Target: `https://yataverse.com` (owned Backblaze B2, `b2BackedOnly=true`, `r2Used=false`, `durableObjectsUsed=false`)
- Auth scheme: `cacao` (zero secrets logged, `ADR-0093`)

## Published CIDs & Live HTTP 200 Readback

| Role | CID | Codec | Bytes | Write / Existing | Receipt Verified | Readback HTTP | SHA-256 Verified | Source Header |
| --- | --- | --- | ---: | --- | --- | ---: | --- | --- |
| `overlay-gzip` | `bafkreihvdjygoyq3n5uicgat5bcjx2bahxhwlrnpcplxgweau67gc7qmb4` | `raw` | 7865 | published | `true` | **200** | `true` | `store` |
| `shard-manifest` | `bafyreihpc2dbzgzoqachmw3scgwhfnh2ply2nvtipvupunzg5utwogk2e4` | `dag-cbor` | 1391 | published | `true` | **200** | `true` | `store` |
| `carv2-pack` | `bafkreiapeesqzda63gmq76q2isstjvhruyof5il7xikuuzfd62ufv326va` | `raw` | 9552 | published | `true` | **200** | `true` | `store` |
| `catalog-head` | `bafyreie7djlik3bl5cyebzrc7df7zog6kbnv4beivzdyghfqj6kfeiw47a` | `dag-cbor` | 1317 | published | `true` | **200** | `true` | `store` |

## Key Digests

- `headCid` (`yataverse.ontology.catalog-head/v1`, seq `1`): `bafyreie7djlik3bl5cyebzrc7df7zog6kbnv4beivzdyghfqj6kfeiw47a`
- `carPackCid` (CARv2 `0x0401` shard): `bafkreiapeesqzda63gmq76q2isstjvhruyof5il7xikuuzfd62ufv326va`
- `manifestCid` (Wave 2C DAG-CBOR manifest): `bafyreihpc2dbzgzoqachmw3scgwhfnh2ply2nvtipvupunzg5utwogk2e4`
- `overlayCid` (Wave 2C gzipped L0 overlay): `bafkreihvdjygoyq3n5uicgat5bcjx2bahxhwlrnpcplxgweau67gc7qmb4`
- `archiveSha256` (9552 B): `sha256:0f21250c8c1ed9990ffa1a44a534d4f1a61c5ea17fba154a64a3f6a85aef5ea8`
- `headCborSha256` (1317 B): `sha256:9f1a56856c2be8b040e622f8cbfcb8de505b5e0488ae47831cb04f945222dcf8`
- `receiptSha256`: `sha256:f1f31bf80366bde331cd2f78fbeab8d589051e152f7ebe1b33152c02716b875e`

## `dataOrigin` Breakdown (`AWAI-5164` License Integrity)

- Scenes `synthetic-contract-check`: `4`
- Scenes `real-public-probe`: `0` (real STAC metadata rows land in Wave 3C)
- Total rows across 6 Keshiki tables: `25` (scenes=4, objects=7, deltas=2, reconstructions=1, entityLinks=5, sourceAudits=6)
- Lazy PLATEAU L-1..L-3 reference links: `8` (`eagerLoadSubEarth=false`)

## Guardrails

- `storageBackend="backblaze-b2"`, `b2Compatible=true`, `b2BackedOnly=true`, `r2Used=false`, `durableObjectsUsed=false`
- `fullTextBytesHeld=0`, `piiExcluded=true`, `proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`
- `epistemicStatus="hypothesis"`, `observedPromotion="forbidden"`, `verdictProhibited=true`, `externalTileApisUsed=false`, `secretsLogged=false`
- Full receipt JSON: [receipt.json](./receipt.json)
