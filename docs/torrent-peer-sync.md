# Yataverse torrent peer sync

`yataverse.com` is the pin service. It stores and serves verified IPLD blocks; it does not run the BitTorrent wire protocol. Torrent synchronization is done by a resident peer on an owned host:

```text
.torrent / magnet (v1)
  -> tracker announce + peer download (src/torrent-peer-sync.mts)
  -> SHA-1 piece verification and file verification
  -> selected files sealed locally as AES-256-GCM dag-cbor envelope blocks
  -> ciphertext blocks replicated to LAN CAS nodes (RF, signed receipts)
  -> manifest CAR pinned to yataverse.com with the existing write-token path
```

Plaintext never leaves the peer host. The 32-byte peer key is loaded from macOS Keychain service `yataverse-torrent-peer-sync` or from `YATAVERSE_TORRENT_PEER_KEY_HEX` on the peer host. The key is never sent to yataverse.com or to LAN nodes.

## Roles

| Role | Process | Responsibility |
| --- | --- | --- |
| Pin service | `worker/src/index.mts` on yataverse.com | Verified block storage in B2, receipts, `GET /ipfs/<cid>`, `PUT /ipfs/<cid>`, `POST /ipfs/` |
| Torrent peer | `src/torrent-peer-sync.mts` on an owned always-on host | Tracker discovery, peer wire protocol, piece verification, local sealing |
| Container peer (deployed) | `container/` on yataverse-torrent-peer.04-feasts-minded.workers.dev | Webseed Range fetch, piece verification, wrapped sealing to the Mac public key |
| LAN CAS peer | `src/lan-node.mts` on fleet nodes | Ciphertext replication with quota checks and signed provider receipts |
| Owner Mac | key holder and reader | Holds the only plaintext key, reads sealed blocks back, decrypts locally |

The Worker advertises this split at `GET /.well-known/yataverse-torrent-peer-sync.json`.

## Storage layout

Each selected file is split into chunks. Every chunk is one dag-cbor block:

```text
schema: yataverse.torrent-peer-sync/chunk/v1
alg: AES-256-GCM
infoHash: <v1 infohash hex>
chunkIndex: <global chunk index>
plainCid: <raw CID of the plaintext chunk>
plainBytes: <plaintext length>
nonce: <12 random bytes>
ciphertext: <ciphertext || 16-byte GCM tag>
```

The manifest is one dag-cbor block (`yataverse-torrent-peer-manifest`) listing file paths, plaintext SHA-256 values, chunk CIDs, and byte counts. The manifest CID is the pin root. Chunk blocks and the manifest block are replicated to LAN CAS first; the same ciphertext blocks are then imported to yataverse.com as CAR batches.

## Commands

```sh
node scripts/torrent-peer-sync.mts inspect leak.torrent
node scripts/torrent-peer-sync.mts sync leak.torrent --select 'name/file.tar.gz' --fleet-config ~/.config/yataverse/fleet-nodes.json --rf 2 --pin
node scripts/torrent-peer-sync.mts sync leak.torrent --select 'name/file.tar.gz' --pin-target b2
node scripts/torrent-peer-sync.mts read <manifest>.car --out-dir ./recovered
```

`sync --pin` uses the same yataverse CLI config as other writes (CACAO from the admin key by default). The LAN token and fleets are read from the existing fleet config. Disk placement remains fail-closed through `selectPlacementNodes`.

`--pin-target b2` writes the same ciphertext blocks directly to the B2 bucket (`yataverse-blocks`, prefix `ipld/`) with SigV4, using `~/.config/yataverse/gateway-key.json` on the peer host. Each block is read back and verified. This path does not call yataverse.com and does not create a Yataverse storage receipt.

## IP separation

Running the peer on the Mac exposes the Mac's public IP in three places: the tracker announce (`info_hash` + `peer_id` + source IP), outbound TCP connections to swarm peers, and HTTPS writes to B2 or yataverse.com. LAN CAS traffic stays on the lab LAN.

To keep the Mac's IP out of the swarm, run the peer on a separate owned host (for example `gad`) and keep only reading and decryption on the Mac:

```text
gad (peer host)                          Mac (owner)
  tracker announce + peer download         holds the peer key
  piece verification                       reads sealed blocks back
  local sealing (key via env/keychain)     decrypts locally
  LAN CAS replication / B2 direct write
  yataverse.com pin (optional)
```

On `gad`, place the peer key in an owner-only file or environment variable (`YATAVERSE_TORRENT_PEER_KEY_HEX`), place the B2 gateway key at `~/.config/yataverse/gateway-key.json` (mode 0600), and run the same CLI there. The Mac then only needs `read` with the key in its keychain. B2 and yataverse.com will still see the peer host's IP for writes and reads, which is the intended separation. For torrents with a `url-list`, the webseed path also avoids swarm peer connections entirely; only the webseed server sees the fetching host's IP.



Deployed 2026-12-19: the Container peer is live at `https://yataverse-torrent-peer.04-feasts-minded.workers.dev` in the cloud-kotoba account. A real Internet Archive torrent sync pinned to B2 (manifest CID `bafyreihqly2e32iyqkx63e3yofxe7pyvriyqiy23pvwu72vvlzu6bp2bpm`) and decrypted back on the Mac with a matching SHA-256. Local builds use `gad` Docker via `WRANGLER_DOCKER_BIN` because this Mac has no running Docker daemon.

## Cloudflare Container mode (webseed only)

`gad` is on the same home network, so a peer there exposes the same public IP as the Mac. The Container mode removes the home IP from the torrent side entirely. It runs in Cloudflare network and fetches pieces only from BEP19 webseeds (`url-list`) over HTTPS/HTTP Range requests. The webseed origin sees a Cloudflare egress address. No tracker announce, no DHT, and no swarm peer connection is made, so neither the Mac IP nor the `gad` IP reaches the torrent side.

```text
Mac CLI (holder of the X25519 private key)
  -> POST /torrent-peer/sync  (Bearer TORRENT_PEER_CONTROL_TOKEN)
  -> control Worker checks the token before waking anything
  -> TorrentPeerContainer Durable Object starts the Container (basic, enableInternet)
  -> Container fetches selected pieces from webseeds, verifies SHA-1 piece hashes
  -> Container seals each chunk with a random data key wrapped to the Mac X25519 public key
  -> NDJSON stream of ciphertext blocks returns to the Mac
  -> Mac verifies it can open every chunk, then pins blocks directly to B2 (or yataverse.com)
```

Boundaries, stated plainly:

- The Container receives only the Mac X25519 public key. The private key never leaves the Mac. Each chunk uses a fresh random data key wrapped with ephemeral X25519 + HKDF-SHA256 + AES-256-GCM (`yataverse.torrent-peer-sync/chunk-wrapped/v1`). Legacy `chunk/v1` blocks from the local peer path still open with the Mac peer key.
- Plaintext exists only in Container process memory while pieces are verified and sealed. It is never written to the ephemeral disk, never returned, and never logged. Container disk is lost on sleep or restart, so no durable plaintext is kept there by design.
- This is webseed only. Torrents without a `url-list` are rejected with `torrent-webseed-required`. Magnet-only torrents also need a `.torrent` file, because BEP9 metadata exchange is not implemented. A full swarm peer inside a Container is not a supported shape, since inbound peer connections, UDP tracker/DHT traffic, and long-lived listening do not fit the Container model.
- The control endpoint and any Mac-side B2 writes still come from the Mac, so Cloudflare and B2 see the Mac IP for those HTTPS calls. What is hidden is the torrent/webseed side. yataverse.com itself stores and serves ciphertext blocks in B2 and never runs BitTorrent.
- Pieces are sealed streaming-style in this stage: each verified piece is folded into per-file chunk windows and sealed as soon as a chunk fills, so plaintext is held only for the current window. The `basic` instance (1/4 vCPU, 1 GiB RAM, 4 GB disk) sleeps after 10 minutes of inactivity and is capped at one instance in `container/wrangler.jsonc`.

The Container Worker is separate from `yataverse-bytes` (yataverse.com), which stays Durable-Object-free per ADR-0031. Only this new Worker owns the Container Durable Object.

Deploy (not done by merging):

```sh
cd container
pnpm exec wrangler secret put TORRENT_PEER_CONTROL_TOKEN
pnpm exec wrangler deploy
```

Run a remote sync from the Mac:

```sh
YATAVERSE_TORRENT_RECIPIENT_PRIVATE_KEY_HEX=<32-byte hex, Mac only> \
YATAVERSE_TORRENT_CONTROL_TOKEN=<owner token> \
node scripts/torrent-peer-sync.mts sync-remote leak.torrent \
  --remote-url https://yataverse-torrent-peer.<account>.workers.dev \
  --select 'name/file.tar.gz' \
  --pin-target b2 \
  --data-dir .agent-output/torrent-remote-pin
```

Read a wrapped CAR back on the Mac:

```sh
node scripts/torrent-peer-sync.mts read <manifest>.car \
  --recipient-private-key-hex "$YATAVERSE_TORRENT_RECIPIENT_PRIVATE_KEY_HEX" \
  --out-dir ./recovered
```

Rollback removes only the new Worker. It does not touch `yataverse-bytes`, yataverse.com, or B2 objects already pinned:

```sh
cd container && pnpm exec wrangler delete
```

## Limits and current boundary

- v1 SHA-1 magnets and `.torrent` files are supported. v2 `btmh` magnets are rejected.
- Magnet-only metadata exchange (BEP9) is not enabled in this build; supply the `.torrent` file for magnet torrents.
- Piece length must be a power of two between 16 KiB and 16 MiB.
- Default peer chunk size is 1 MiB, matching the LAN CAS chunk default.
- yataverse.com CAR imports are batched at 200 blocks and rejected above 32 MiB per request by the existing Worker limits.

## Verification

Run:

```sh
node --test test/torrent-peer-sync.test.mts test/fleet-storage.test.mts test/lan-node.test.mts test/worker-receipts.test.mts
```

The torrent peer test proves that plaintext is absent from pinned ciphertext, that LAN replication receipts verify, and that the owner key is required to read a sealed file back.

## Leak monitoring (Ontology SQL)

`leak-collect` pulls public breach metadata (HIBP, XposedOrNot, ransomware.live, darkfield), normalizes every source into one event shape, optionally probes a watchlist, derives alerts, and can materialize the result as an Ontology snapshot pinned directly to B2.

```sh
node scripts/torrent-peer-sync.mts leak-collect --out-dir .agent-output/leak-monitor --snapshot
node scripts/torrent-peer-sync.mts leak-collect --out-dir .agent-output/leak-monitor --pin-snapshot-b2 --watchlist ~/.hermes/leak-watch/watchlist.txt
```

Ontology objects: `LeakEvent`, `WatchProbe`, `LeakAlert` with create actions `toroku-leak-event`, `toroku-watch-probe`, `toroku-leak-alert`. Probe rows are keyed by `sha256(email)[:16]` only. Without `HIBP_API_KEY` the probe records `unknown`, never a fabricated clean result. Criminal counts stay claims (`isClaim`).

Recorded run (2026-12-19): total 1973 events, dark-surfacing 230, email-bearing 1865. Snapshot basis CID `bafyreidbx26l5x4tbuhb3av5bt7jdjz34frozl6m3g4iy3lauj2fdgxu7a` pinned to `yataverse-blocks` prefix `ipld/` (5 objects, read-back verified by the pin path). Watchlist probes were empty in this run because no watchlist file or HIBP key is configured on this host.

Coverage is reported per run in `counts.sourceStatus` and never upgraded from failure to empty. Recorded run (2026-12-20): HIBP 1062 ok, XposedOrNot 811 ok, ransomware.live failed (SPA 404 after retries), darkfield failed (gate HTML). Total 1873 events, dark-surfacing 130, email-bearing 1865, password-bearing 1202, verified 1797, with-domain 1806 across 1018 unique domains, 751 domains seen in more than one source, 42 unique actors from 130 attributed events.

Ontology objects now also include `LeakActor`, `LeakDomain`, and `LeakAnalysis` (`toroku-leak-actor`, `toroku-leak-domain`, `toroku-leak-analysis`). `LeakEvent.actorId` and `LeakEvent.domainId` link events to those rollups, so SQL can answer actor and domain questions directly.

### Unmasked attribution (2026-12-20 owner directive)

Actor attribution is stored exactly as published, with no masking. Email-like handles and real addresses (for example `JimScott.Sec@protonmail.com`, `BenjaminBlue@exploit.im`) are kept intact in `LeakEvent.attribution`, `LeakActor.displayName`, and Murakumo `actorHints`, so ontology queries can link real actors and domains. Only whitespace/control cleanup and length caps are applied. `actorId` hashes the full normalized attribution, so IDs for email-like actors changed in this run. Watchlist probe rows remain keyed by `sha256(email)[:16]`; the raw watchlist file itself is never written into a record.

Recorded unmasked run (2026-12-20): HIBP 1062 ok, XposedOrNot 811 ok, ransomware.live failed (bare endpoint tried first, then `?limit=100`, SPA HTML/404 on all attempts), darkfield failed (gate HTML). Total 1873 events, dark-surfacing 130, email-bearing 1865, password-bearing 1202, verified 1797, 1018 unique domains, 751 domains in both sources, 42 unique actors. Snapshot basis `bafyreichh3r2rtf7dm7utqjkgqk4ekt4krfcrnbs5h47fkziodbx67o6jm` pinned to B2 (`yataverse-blocks`, prefix `ipld/`, 5 objects). Murakumo aggregate analysis (prompt sha256 `4ff513e66a2e9971ba0753160063b01742de4334aad6ff347adeb94e0cb8e09e`) ranked `JimScott.Sec@protonmail.com` (604,599,171 claimed, 20 events) and `BenjaminBlue@exploit.im` (445,669,391 claimed, 8 events, 6 dark) as the top attributed actors, with recent dark activity concentrated on BreachForums 2026 (`bf.st`, `breached.st`) and Careers360 (onion, `Threat Actor 888`, 3,609,421 claimed). Claimed counts remain claims.

Recorded ransomware recovery run (2026-12-20): `leak-collect` now retries `https://api.ransomware.live/v2/recentvictims?limit=100&page=1` locally, then falls back to fetching through the `gad` SSH host (`--fetch-host` / `LEAKCAT_FETCH_HOST`, default `gad`; `none` disables). Measured cause: the SPA 404 is egress-path dependent. From the Mac the JSON is served only sporadically, while the gad fetch reliably returned 200 `application/json`. Only JSON arrays of objects are accepted; otherwise the source records `failed`, never `empty`. `normalizeRansomwareVictim` now treats an empty domain as null, keeps onion domains unmasked, prefers `claim_url` over `url`, and records the human `data_size` string (for example `14 GB`) in `dataClasses` without inventing a numeric claimed count. Result: HIBP 1062 ok, XposedOrNot 811 ok, ransomware.live 100 ok, darkfield failed (gate HTML). Total 1973 events, dark-surfacing 230, email-bearing 1865, password-bearing 1202, verified 1797, 1075 unique domains, 76 unique actors. Top ransomware groups in this window: `2027 Dataleaks` (20), `medusalocker` (14), `ven0m` (7), `qilin` (5), `rhysida` (5). Snapshot basis `bafyreicjyejk7oz3d45yecr3r3th5nmmojljiajladda4tv3hyqqyxvjcu`, 16,646,231 block bytes in 5 blocks pinned to B2.

### Volume and Backblaze B2 cost

Measured on the 2026-12-20 unmasked run:

| Layer | Size | Notes |
| --- | --- | --- |
| Compact event rows (1,873) | 1,154,021 bytes | JSON without pretty printing |
| Actor rollups (42) | 9,424 bytes | includes full unmasked display names |
| Domain rollups (1,018) | 191,479 bytes | |
| Pretty catalog JSON | 2,088,033 bytes (gzip 143,115) | local evidence file, not the B2 object |
| Ontology SQL snapshot blocks | 15,558,256 bytes in 5 blocks (CAR 15,558,507) | 11.5x expansion over compact rows from quad/RDF encoding |
| Identified torrent bodies not yet synced | 54,966,522,752 bytes (51.2 GiB) | Collection #1 38,930,541,155 bytes per the acquired `.torrent` (31 files, 2321 pieces of 16 MiB, no trackers, no webSeeds) + Facebook 533M 16,312,522,752, magnet-only in current records |

Backblaze B2 list pricing checked 2026-12-20 on the official pricing page: $5/TB/month pay-as-you-go in page copy (page meta also showed a $6.95/TB/mo starting price, used below as an upper bound), free egress up to 3x average stored data, $0.01/GB egress overage, Class A/B/C calls free, Class D $0.004 per 10,000 calls after the first 2,500/day.

| Stored volume | $5/TB/mo | $6.95/TB/mo |
| --- | --- | --- |
| One catalog snapshot (15.6 MB) | $0.0001/mo | $0.0001/mo |
| 30 daily snapshots retained (0.44 GiB) | $0.002/mo | $0.003/mo |
| Identified torrent bodies (51.2 GiB) | $0.25/mo | $0.35/mo |
| 100 GiB | $0.49/mo | $0.68/mo |
| 1 TiB | $5.00/mo | $6.95/mo |
| 10 TiB | $50/mo | $69.50/mo |
| 100 TiB | $500/mo | $695/mo |

Storage cost is dominated by torrent bodies, not metadata. Even retaining every daily snapshot for a year stays under 6 GiB ($0.03/mo at $5/TB). Reading the identified 51.2 GiB once stays inside the 3x free-egress allowance while it is stored; worst-case overage pricing for a 51.2 GiB read would be about $0.55. Sealed-chunk overhead (per-chunk envelope and manifest) is small next to payload but is included automatically once bodies are pinned. The full stealer/combo universe has no reliable total size in current records; if every drop were retained at TB scale, use the 1-100 TiB rows above. Collection #1 and Facebook bodies are not yet in B2. For Collection #1 the `.torrent` file was acquired (infohash `b39c603c7e18db8262067c5926e7d5ea5d20e12e`), but it declares no trackers and no webseeds, so the resident TS peer (tracker announce only, no DHT) cannot discover peers. Ingest therefore runs on `gad`: a libtorrent client with DHT enabled downloads to the Extreme SSD staging area (`174 GiB` free at start), then files are wrapped-sealed to the Mac recipient public key and pinned block-by-block to B2. The smallest file probe completed (7,006,362 bytes, `Collection  #1_OLD CLOUD_Hacking combos.tar.gz`, sha256 `109e6f3f26f688a7f9efac8f757a59bd7224f75524ac3e5d12c2cbcfb92407d5`) to prove swarm reachability before the full download.

## Torrent pipeline (decrypt, expand, analyze, snapshot)

`leak-pipeline` runs the torrent half end to end: decrypt a pinned manifest CAR with the owner key, expand gzip/tar/zip members with path and budget guards, optionally classify bounded samples with the Murakumo Qwen4 worker, then materialize analyses into an Ontology snapshot (optionally pinned to B2).

```sh
node scripts/torrent-peer-sync.mts leak-pipeline <manifest.car> --recipient-private-key-hex "$YATAVERSE_TORRENT_RECIPIENT_PRIVATE_KEY_HEX" --murakumo --pin-snapshot-b2 --out-dir .agent-output/leak-pipeline
```

Murakumo receives bounded text samples only. Its JSON reply is stored as a claim with prompt hash; deterministic alert rules still own severity decisions. Verified run (2026-12-20): Internet Archive manifest decrypted to 1 member (633 bytes), Murakumo classified it `other`/`low` with domain `archive.org`, snapshot basis `bafyreih3bxtczl6ykjww6s27xfmvsvrkbaegr5ga36zcnemnvcuq4rhlnu` pinned to `yataverse-blocks` `ipld/` (5 objects).

