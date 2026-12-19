# Storage formats ontology example

A minimal domain ontology over the Yataverse IPLD ontology store: external-disk
filesystem and partition-scheme knowledge plus the measured inventory of one
Mac, published as a canonical DAG-CBOR snapshot (CARv1).

## What is pinned here

* `spec.json` — the build input (`storage-formats-2026-11-30`, 11 facts,
  123 quads, 2 joins). Rebuild is deterministic: same bytes, same CIDs.
* `publish-receipt.json` — the signed storage receipt of the published CAR
  (storeClass 1, tenant `ontology-vocab`).

Published 2026-11-30, root
`bafyreibq7hraizudzgf44ciqhbo4l2xhkyaxoc72aweh4s5gl3mdx4kj6u` (5 blocks).

## Measured vs guidance

Facts carry `ontology/source` and `ontology/confidence`. Measured inventory
(disk4 Extreme SSD 2TB = GUID + ExFAT mounted at `/Volumes/Extreme SSD`;
disk11 61.9GB FDisk) is confidence 0.95–0.99 with `diskutil` provenance.
Filesystem properties and recommendations are operator knowledge
(confidence 0.8–0.9). The log claim that the Extreme SSD was reformatted to
APFS did NOT hold on the measured Mac (ExFAT with 248G of live data), and no
`261011` volume was present — the ontology records the measured state, and
recommends verifying identity and backing up before reformatting any in-use
volume.

## Rebuild, verify, query

```sh
node bin/yataverse.mts ontology build examples/storage-formats/spec.json -o /tmp/storage-formats.car
node bin/yataverse.mts ontology verify /tmp/storage-formats.car
node bin/yataverse.mts ontology sql /tmp/storage-formats.car --query "SELECT name, snapshots, encryption FROM filesystem"
node bin/yataverse.mts ontology sparql /tmp/storage-formats.car --query 'SELECT ?name ?mount WHERE { ?d <https://yataverse.com/ontology/storage-formats#name> ?name . ?d <https://yataverse.com/ontology/storage-formats#mount> ?mount }'
node bin/yataverse.mts ontology view /tmp/storage-formats.car --format svg -o /tmp/storage-formats.svg
```

All operations are read-only except the separately approved publish
(`car-put`). The SQL/SPARQL surfaces are bounded and refuse writes; see
`docs/ontology-sql-sparql-viewer.md`.
