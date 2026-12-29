# Executive ontology experiment · AWAI-4780

This closed fixture tests a publication decision for revision 7, grant epoch 1.
No service is exposed. No manuscript is delivered. The trusted harness supplies
the role and document partition. Do not expose this interface to untrusted callers.
It has no identity provider, signature validation, key rotation or replication.

The Kotoba reference run enumerates 30 phase/target pairs, including five legal
edges. Missing capability is checked on every pair. The Awai FS CARv1 export
of each state is restored before exploring children. graph.tsv records phase,
schema CID, root CID and base64 CAR. A second independent invocation yielded
the same SHA-256. The finite TypeScript implementation uses the pinned export
and Yataverse's CAR parser, block verifier and raw CID implementation. It does
not run Kotoba at request time. The fixture hash binds labels to CAR bytes.
For this small closed graph all six CARs are trusted inputs pinned in source.

Open permits one A or B or withdrawal R. AR and BR preserve a publication
decision followed by withdrawal. T repeats A's request ID. BEGIN IMMEDIATE
serializes checks, archive replacement and receipt insertion per SQLite file.
Failed business preconditions also consume the ID. A replay returns the
historical result, never a fresh permission. A changed payload conflicts.
The decision applies to one local write domain. Two isolated writable copies
can legitimately contain incompatible local histories.

## Reproduction

Use a clean experiment directory for database files. Node 24.24.0 on the
remote host and 26.0.0 on the controller. From this example directory:

```console
node client.mts
node trial.mts batch batch.sqlite
node client.mts request
```

Transfer the printed base64 string as Q via an authorized transport to the
second host with the same checkout. Run these commands there using the same
database path. The first must exit 73 with empty stdout. Start a new process
for the second. Return its JSON stdout to the controller and pipe it into
`node client.mts readback`.

```console
node trial.mts drop crash.sqlite "$Q"
node trial.mts recover crash.sqlite "$Q"
```

For the negative control run `node partition.mts left left.sqlite` on the
controller and `node partition.mts right right.sqlite` on a second host with
independent storage. Compare before and after CIDs. Then run
`node partition.mts shared left.sqlite` on the controller. Its B input CID
must match the right host's. There was no shared storage, active network
fault injection, Android guest execution, Awai L1 transaction or consensus test.

## Recorded observation · 2026-12-29 UTC

run.json contains the remote batch result, execution timestamps and exit codes,
returned CAR and three control receipts, excluding host identifiers. Each
trace is [trial, first-seen IDs in transaction order, final phase]. The 32
races use four OS processes on one host, one outstanding request per process
per round, without a guaranteed scheduling order. Counts are descriptive.
The first process in the loss test exits after commit and before response.
This tests process loss, not machine failure or a power cut.

- Serial A/B/withdrawal-first counts 12/6/6, race counts 18/4/10.
- Remote recovery reads one receipt and the controller verifies five blocks.
- Control A and B share a parent but produced distinct roots. Shared B denied.
- SHA-256 of run.json is e45e7d5ff473849be14f82e3aa18524d25c307e84b62549a2f4741abaae915c7.

Reference measurement only, outside build and execution paths. In the Kotoba
revision recorded in run.json, from lib/kotoba.ontologyRuntime with the
project's dependencies available, Clojure CLI 1.12.5.1654, set ORACLE to the
absolute path of oracle.cljk and run:

```console
clojure -M:test -i ../../tools/cljk_loader.cljk -i "$ORACLE"
```

Compare stdout with graph.tsv byte for byte. No runtime fallback uses the JVM.
