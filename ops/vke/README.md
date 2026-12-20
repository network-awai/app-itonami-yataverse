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

