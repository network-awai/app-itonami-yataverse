# Publication quorum experiment · AWAI-4781

The original three isolated runs of one schedule on 2026-12-29. This is a closed research
harness with synthetic identities. Keep it on a private loopback. Never use it
with real keys, documents, validators, payments or external RPC endpoints.

## Check the recorded runs

From this directory use Node 24.24+ and pnpm 10.17.1.

```console
pnpm --ignore-workspace install --ignore-scripts --frozen-lockfile
node check.mts
```

The offline checker exercises 72 policy cases and verifies all six group
signatures using Node's Ed25519 implementation independently of noble. It
replays decisions through the Wasm guest, checks the CID-verified CAR roots,
receipt fields, event topics and replay error bytes. It checks consistency
of recorded observations. These logs are not an independent chain proof.
The three evidence JSON files contain only synthetic inputs, public outputs
and traces. Each console digest is SHA-256 over the exact file bytes.

## Kotoba at request time

transition.kotoba is compiled with the Apache-2.0 Amu compiler, revision
d47f22cfc1a619b533b733566d0c9e87d1102f13, bin/amu SHA-256
1e16c3b3955757b53c21bcdce03edb6dbc1dec22f2d663d093b1c5ac8d0da45b.
In a writable x86-64 Linux sandbox containing amu and the source, run:

```console
KEXE_ALLOW=35,37,38,39 KEXE_CAP_RESOURCES_35="$PWD" ./amu compile transition.kotoba --target wasm32-browser --output rebuilt.wasm
cmp rebuilt.wasm policy.wasm
```

runtime.mts gives a fresh instance only the arguments capability (wire 38)
and one million fuel per invocation. The guest returns the decision on each
accept and learn. The parent experiment's graph.tsv supplies six fixed
Kotoba ontologyRuntime/Awai FS CAR snapshots. Yataverse verifies their roots
and blocks. This exercise replaces the TypeScript decision rule, while still
using a finite set of payloads. The role is a trusted fixture input.

## Run new trials

For a loopback cluster alone use a fresh, absent directory and a synthetic
20-byte address as the domain. No blockchain connection is made by this command.

```console
node cluster.mts ./new-run 0x0000000000000000000000000000000000000001
```

To exercise the contract too, supply the absolute directory containing
Owned.sol and MonItoAnchor.sol from network-awai/network-awai-apex revision
5e7917748dc76431a5be869bd75352ce882b45d1, contracts/itonami-core/src.
Access to that repository is required. The script pins both source digests
and solc 0.8.26. Use Anvil and cast (recorded Anvil 1.6.0) on PATH.
OUT is an existing private output directory.

```console
node rehearse.mts "$SOURCE" "$OUT"
node verify.mts "$OUT"/trial-*/evidence.json
```

Use one fresh OUT per run. The default launches three subprocesses locally.
For the recorded two-host setup the optional third argument was a transport
driver. The driver receives the deployed address and output filename, invokes
the same cluster on the isolated host with a fresh database directory and
returns its stdout to the file. The remote entry was bundled with esbuild
0.28.2 for Node 24 with the guest and parent CAR fixture alongside it.
No secret share or nonce leaves that host. The controller independently
checks both decisions and signatures before calling anchorMon once and
recordItoReceipt twice on its own ephemeral loopback Anvil (31337). It reads
both receipts, attempts duplicate eth_call simulations and terminates Anvil.
No live Awai L1, Inga validator set or EVM finality was tested.

## Protocol and interpretation

- One honest coordinator assigns increasing unique ballots per slot. Each
  acceptor persists its own promise, highest accepted ballot/value and
  learned state in SQLite before acknowledgement. Phase one reads a majority
  and selects its highest accepted value. Phase two requires two matching
  accepts. A ballot with fewer than two reachable nodes stops before signing.
- Round one of FROST-Ed25519 follows acceptance. Secret shares are distributed
  by a trusted ephemeral dealer via private parent/child IPC. The proposer
  checks each round-two share and aggregates two. Nonce tickets are consumed
  once or discarded on a new promise. A learner checks the signature over the
  exact JSON bytes reconstructed from the agreed domain, addresses, session,
  policy, fixture, slot, operation and state. Integer fields are bounded by
  the fixture. Serialization order is part of this version's wire contract.
- The harness closes and reopens TCP listeners on loopback. It tests reachability
  from the proposer, not a physical link cut or arbitrary peer-to-peer routing.
  Nodes 0 and 1 accept A before the signing round is interrupted. With one
  then zero reachable, two proposals stall. Nodes 1 and 2 recover A even
  though B is proposed. Node 0 learns the certificate and rejects its replay.
  All learn withdrawal R, yielding AR. Attempts with a wrong role, a stale
  parent or a withdrawn grant fail. This schedule uses two different quorums.
- The L1 compatibility receipt stores SHA-256 of the slot domain as opHash,
  SHA-256 of the Wasm as monDigest, SHA-256 of the public key, message and
  group signature JSON tuple as entryDigest and SHA-256 of the UTF-8 root
  CID as stateRoot. Status 4 is a fixture value. The recorder verifies the
  signatures off-chain. The contract trusts its authorized recorder.
- The original threat model excludes dishonest coordinators and corrupted signers. No
  Byzantine safety, independent key custody, DKG, leader election, restart
  recovery, atomic cross-system delivery, latency or throughput claim. The
  three processes share a host. Only the recorder runs on another host.

## Dealerless runs · AWAI-4798 · 2026-12-29

Append dkg3 or dkg4 to the cluster command above, or set TRIAL_MODE=dkg4
on the rehearsal command without a driver. The archived runs used Node 24
in a single isolated worker with a driver forwarding the contract address
and mode and returning public results. Each trial uses fresh keys, state and
a fresh local chain. Run node check.mts for all seven files, including eight
additional signatures and checks against edited DKG transcript digests.

- evidence-dkg3.json repeats the original crash schedule with 2 of 3.
  A pair of quorums can intersect only at one dishonest participant.
- evidence-dkg4{,-2,-3}.json repeat a 3 of 4 schedule. Every two quorums
  share at least two members. Honest participants lock one value per slot
  in SQLite. The launcher corrupts a returned share and abandons that round.
  Node 0 accepts a conflicting B. Nodes 1 and 2 reject it twice, including
  when the coordinator follows the highest ballot. Two live cannot sign.
  Replacing 0 with 3 restores progress and 0 catches up. Permanent split
  locks can stall indefinitely. No general Byzantine liveness claim.
- DKG uses @noble/curves round1/2/3. Each child generates its contribution
  and a temporary RSA-3072 key. The trusted IPC launcher routes RSA-OAEP
  SHA-256 ciphertexts, checks identical public packages, and sees no plaintext
  shares through this API. Each signed message includes the threshold, size
  and digest of the session, roster and first broadcasts. This digest is
  not a proof of DKG. The launcher authenticates roster slots and provides
  consistent broadcast. No independent custody, malicious dealer exclusion,
  hostile transport, physical partition or public chain was tested.
