# AWAI-297 persistence surfaces and synthetic readback — 2026-12-07

AWAI-297 keeps Itonami app state in Yataverse instead of a host volume. Its
acceptance is: a container app with no host volume writes state, and a
different node reads it back by CID. This record measures the storage surfaces
that acceptance needs and runs the bytes-plane part with synthetic data. It
does not meet the acceptance.

## Surfaces: 2026-10-24 record vs. 2026-12-07

Measured 2026-12-07T05:51Z from one client, resolvers `1.1.1.1` and `8.8.8.8`,
`openssl s_client` with SNI and `curl` GET. Controls `www.cloudflare.com` and
`github.com` answered 200.

| Surface | 2026-10-24 (AWAI-297 probe) | 2026-12-07 |
|---|---|---|
| write `kotobase.net` | DNS: no A (NODATA) | unchanged: NOERROR, no A; curl (6) |
| write `objects.kotobase.net` | DNS: NXDOMAIN | unchanged: NXDOMAIN |
| read `bafytestprobe.ipfs.kotobase.net` | TLS alert 40 | unchanged: A records, TLS alert 40, no certificate |
| read `bafytestprobe.ipfs.yataverse.com` | TLS alert 40 | unchanged: TLS alert 40 |
| read `bafytestprobe.ipfs.itonami.cloud` | TLS alert 40 | unchanged: TLS alert 40 |
| write+read `yataverse.com` (`/ipfs/<cid>`) | DNS: NODATA | **up**: certificate `CN=yataverse.com`, GET / 200 |

The five 2026-10-24 surfaces have not recovered. They are no longer the
write path: [ADR 0050](https://github.com/network-awai/network-awai-apex/blob/main/docs/adr/0050-kotobase-is-a-library-yataverse-is-the-service.md)
(owner decision 2026-11-21) makes Yataverse the service and forbids new
`kotobase.net` hosts. The client in this repository writes
`PUT https://yataverse.com/ipfs/<cid>` and reads
`GET https://yataverse.com/ipfs/<cid>` (README, "Reads and writes").

## Synthetic write and readback

1. Process A wrote a 167-byte synthetic text block (an AWAI-297 label, a
   timestamp, a random nonce; no production data) with `yataverse put`.
   - CID `bafkreighys57mw7s4avhddinjjmrwbrtxymv5pgxmuzirokr2k22hq2ea4`
   - SHA-256 `c7c4bbf65bf2e02a718d0d4a591b0633be195ebcd7653288b951d2b5a3c34407`
   - Signed storage receipt verified: signer `did:web:yataverse.com`,
     state `local-durable-readback`, store class `edge-gateway`,
     receipt CID `bafyreib233d72g7jlbwkxvtzbtssekfjm4grhe23nvx6r4jbvn3m5dyhpq`,
     accepted 2026-12-07T05:52:52.155Z.
2. The local copy was deleted. Process B, started with an empty environment,
   read the CID back with `yataverse get` (verified against the CID) and
   separately with `curl -H 'Accept: application/vnd.ipld.raw'`
   (`https://yataverse.com/ipfs/<cid>?format=raw`, HTTP 200). Both SHA-256
   values equal the original, and `cmp` matched both copies byte for byte.
   `yataverse verify` reported `present: true, verified: true`.
3. Negative control: one changed byte gives CID
   `bafkreigrbb4crc23vpnrwmnc4iefnk56pjij3jsnznwv7v7uukdn56lwt4`, and
   `verify-receipt` against it fails with `receipt-subject-mismatch` (exit 1).

The receipt only says that the gateway stored and read back the bytes. It
does not show retention or independent replicas.

## Not shown

- No container. The local Podman machine did not connect (missing machine
  identity), so the block came from a host process, not from a container
  without a host volume. No node agent mediated the write.
- Both processes ran on one node. A read from another node is not measured.
- No signed kotobase commit and no `:app/head` entry on the append-only log
  (AWAI-300, decided 2026-10-29). Only one raw block was stored.

## Still needed for the acceptance

| Item | Issue | State on 2026-12-07 | Owner |
|---|---|---|---|
| Node agent: start the container class and keep a two-way stdio channel (ADR 0010 §2.7, option A) | AWAI-425 (was JUN-288) | In Progress; last progress 2026-11-03 (murakumo #579, OCI layout reads); no resident stdio state channel | implementation |
| Native spawn and TCP | KOTOBA-204 (was JUN-292) | In Progress; spawn fault injection merged (amu #1717); resident two-way stdio not done | implementation |
| Head publication | AWAI-300 (was JUN-300) | Done: append-only log (owner 2026-10-29); entry type and validator not implemented | implementation |
| Commit signer | AWAI-299 | In Progress | implementation |
| Retire or repair the old `kotobase.net` and `*.ipfs.*` surfaces | none | down since 2026-10-24 | owner decision; not required for the write path above |
