# VKE leak ingest (mithril-vpn-vke)

Runs the tracker-less torrent ingest on the existing VKE cluster
`mithril-vpn-vke` (UUID `4d2fceb4-8927-4b6b-8b4d-c6150d4fdcc4`, Los Angeles).

## Topology

- Namespace `yataverse-leak` with a 50Gi RWO PVC `leak-staging`
  (`vultr-block-storage-hdd-retain`).
- Job `leak-ingest-001` schedules on the `vpn` node pool
  (`vke.vultr.com/node-pool: vpn`, vc2-2c-4gb). The `fund-ci` pool
  carries the `mithril.fund/ci=dedicated` NoSchedule taint, so the
  Job tolerates it and can land on either pool within its requests
  (0.5 CPU / 1 GiB). First run landed on `vpn-feb215db6e81`.
- Init container renders the B2 gateway key from the
  `leak-ingest-secrets` Secret into `/work/config/yataverse/`
  and copies the torrent metainfo (`collection1.torrent`) and the
  recipient public key from the `leak-ingest-inputs` Secret.
- Main container runs `download.py` (libtorrent, DHT on) to the PVC,
  then `seal-pin.mts` wrapped-seals each file to the Mac recipient
  public key and pins blocks directly to B2 (`yataverse-blocks`).
- The recipient private key never leaves the Mac. Plaintext stays on
  the PVC only for the ingest Job lifetime.

## Secrets (create once, never commit)

```sh
KUBECONFIG=~/Downloads/vke-4d2fceb4-8927-4b6b-8b4d-c6150d4fdcc4.yaml \
kubectl -n yataverse-leak create secret generic leak-ingest-secrets \
  --from-literal=b2-endpoint='https://s3.us-west-004.backblazeb2.com' \
  --from-literal=b2-bucket='yataverse-blocks' \
  --from-literal=b2-prefix='ipld/' \
  --from-literal=b2-key-id="$B2_KEY_ID" \
  --from-literal=b2-app-key="$B2_APP_KEY"

KUBECONFIG=~/Downloads/vke-4d2fceb4-8927-4b6b-8b4d-c6150d4fdcc4.yaml \
kubectl -n yataverse-leak create secret generic leak-ingest-inputs \
  --from-file=collection1.torrent=./collection1.torrent \
  --from-file=recipient-public.hex=./recipient-public.hex
```

## Run

```sh
KUBECONFIG=~/Downloads/vke-4d2fceb4-8927-4b6b-8b4d-c6150d4fdcc4.yaml \
kubectl apply -f ops/vke/job.yaml
KUBECONFIG=~/Downloads/vke-4d2fceb4-8927-4b6b-8b4d-c6150d4fdcc4.yaml \
kubectl -n yataverse-leak logs -f job/leak-ingest-001
```

## Image

Reproducible image `ghcr.io/network-awai/yataverse-leak-ingest:vke1`
(digest `sha256:41b8ad3ab5d6e8b993bd6ff9cfcd54ee0bf63d5107ffd8d9a1b844c45f263a14`)
is built from `ops/vke/Dockerfile` and pushed to GHCR. The Job pulls
with the `ghcr-cred` imagePullSecret copied into the
`yataverse-leak` namespace.

## Notes

- Existing cluster workloads (`fund-ci`, `vpn`, `darkweb-alert`,
  `opensandbox`) are untouched. This Job only adds the
  `yataverse-leak` namespace and one PVC.
- Delete the PVC only after the manifest CID is recorded; the
  reclaim policy is Retain.


## Convert stage: Mac query / VKE process / B2 store

Topology for querying already-sealed torrent data:

- **Mac** issues queries. It holds the recipient private key, the snapshot
  page key, and the runner private key. Raw keys never leave the Mac
  keychain / 0600 config files (ADR-0093).
- **VKE** runs the convert Job (`ops/vke/convert-job.yaml`). It receives
  only the wrapped snapshot page key envelope (`snapshot-keys.mts`), B2
  credentials from `leak-ingest-secrets`, and — only when the owner
  provisions the bounded `leak-runner-keys` Secret — the runner private
  key for that job window. Without the Secret the job fails closed.
- **B2** stores ciphertext only: wrapped transport blocks under
  `ipld/<cid>`, and private snapshot packs under
  `snapshot-v2-private-packs/<packCid>` (matching the Worker b2() layout).

Query path on the Mac (`src/b2-decrypt-adapter.mts`):

```
Ayatori materializer / Ontology SQL
  -> openB2PrivateSnapshot()
    -> HEAD pack, then Range GETs only for touched pages
    -> per-page AES-256-GCM decrypt + verifyBlock(plaintextCid)
  -> reader.pointLookup / executeSql / blockStore.get
```

Only touched pages decrypt. Ordered range queries against the keyless
server view fail closed with
`:kotobase.storage/opaque-unordered-range-refused`.

Key provisioning for a convert run:

```sh
# On the Mac: generate keys and wrap the page key for the runner.
node --input-type=module -e "
  import { loadOrCreateSnapshotPageKey, loadOrCreateRunnerKeypair, wrapSnapshotKeyForRunner } from './src/snapshot-keys.mts';
  import fs from 'node:fs';
  const pageKey = loadOrCreateSnapshotPageKey();
  const runner = loadOrCreateRunnerKeypair();
  const env = wrapSnapshotKeyForRunner(pageKey, runner.publicKeyBytes32);
  fs.writeFileSync('.agent-output/wrapped-page-key.json', JSON.stringify(env, null, 2), { mode: 0o600 });
  fs.writeFileSync('.agent-output/snapshot-runner-private.hex', Buffer.from(runner.privateKeyBytes32).toString('hex') + '\n', { mode: 0o600 });
  console.log('wrapped', env.pageKeyFingerprint);
"

# Create the bounded Secret and apply the convert Job.
kubectl -n yataverse-leak create secret generic leak-runner-keys \
  --from-file=snapshot-runner-private.hex=.agent-output/snapshot-runner-private.hex \
  --from-file=wrapped-page-key.json=.agent-output/wrapped-page-key.json
kubectl apply -f ops/vke/convert-job.yaml  # set TORRENT_MANIFEST_CID first
kubectl -n yataverse-leak logs -f job/leak-convert-001
```

After the job completes, delete the bounded Secret:

```sh
kubectl -n yataverse-leak delete secret leak-runner-keys
```

Mac-side query example:

```ts
import { loadSnapshotPageKey } from './src/snapshot-keys.mts';
import { openB2PrivateSnapshot } from './src/b2-decrypt-adapter.mts';

const handle = await openB2PrivateSnapshot(
  { packCid: '<snapshotPackCid>' },
  { pageKeyBytes32: loadSnapshotPageKey() },
);
const row = await handle.reader.pointLookup(3n);
const sql = await handle.executeSql(
  'SELECT eid, name FROM expanded_member ORDER BY eid LIMIT 10');
console.log(handle.stats());
```

Tests: `test/snapshot-b2-adapter.test.mts` covers key custody, wrap/unwrap,
B2 Range lazy decrypt, SQL execution, wrong-key rejection, and wrapped
transport chunk fetch against an in-memory fake B2.
