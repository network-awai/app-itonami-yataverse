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
node scripts/torrent-peer-sync.mts read <manifest>.car --out-dir ./recovered
```

`sync --pin` uses the same yataverse CLI config as other writes (CACAO from the admin key by default). The LAN token and fleets are read from the existing fleet config. Disk placement remains fail-closed through `selectPlacementNodes`.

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
