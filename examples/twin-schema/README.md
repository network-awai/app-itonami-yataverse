# Twin schema vocabulary (world-v1 + twin-v1)

A read-only inventory of the Mithril Twin schema vocabulary, published as a
canonical DAG-CBOR ontology snapshot (CARv1) on Yataverse.

## What is pinned here

* `spec.json` — the build input (`twin-schema-vocab-2026-11-30`, 155 facts,
  1886 quads, 3 joins), mechanically derived from the `.mith` sources by
  `gen-spec.py`. Rebuild is deterministic: same bytes, same CIDs.
* `gen-spec.py` — the read-only extractor (regex over the committed `.mith`
  files; no inference, no network).
* `publish-receipt.json` — the signed storage receipt of the published CAR
  (storeClass 1, tenant `ontology-vocab`).
* Root: `bafyreigpvi5nvdkxjomaodfybkkwu4qhrvi4vr2xanwuzspj7a6e2wrj5y`
  (5 blocks: root, registry, facts, quads, joins).

## Sources (read 2026-11-30, mithril-lang/mithril @6c7994a)

* `ontology/world-v1.mith` — 29 classes, 34 declared properties, 11 SHACL
  node shapes (WorldDocument, Entity, Identifier, Organization, Person
  closed, Fact, Role, Relationship, Event, Observation, SourceRef).
* `ontology/twin-v1.mith` — 7 classes, 4 declared properties, 5 SHACL node
  shapes (Software, DeviceLogs, DeviceUser, TwinDocument, Diagram).

DM2 projection and interop `ontology.mith`/`library.mith` were not readable
from this host (interop repo 404) and are NOT in this snapshot — recorded as
gaps on MITHRIL-2915, tracked by MITHRIL-2325. No `.mith` file was changed.

## Rebuild, verify, query

```sh
python3 examples/twin-schema/gen-spec.py > /tmp/twin-schema-spec.json
node bin/yataverse.mts ontology build /tmp/twin-schema-spec.json -o /tmp/twin-schema.car
node bin/yataverse.mts ontology verify /tmp/twin-schema.car
node bin/yataverse.mts ontology sql /tmp/twin-schema.car --query "SELECT name, target_class, closed FROM shacl_shape"
node bin/yataverse.mts ontology view /tmp/twin-schema.car --format svg -o /tmp/twin-schema.svg
```

All operations are read-only except the separately approved publish
(`car-put`). The SQL/SPARQL surfaces are bounded and refuse writes; see
`docs/ontology-sql-sparql-viewer.md` for the engine contract.

## v2: DM2取込 (2026-11-30)

DM2投影（196クラス・83 shapes、PIN digest一致確認済み）を加え、計434 facts・4872 quads・5 joins。v1 root を `basisCid` とする派生スナップショット。

* spec: `spec-v2.json`（生成器 `gen-dm2.py`＋`gen-spec.py` の合成）
* root: `bafyreid5qi5tiw2kwpj6swqo4ouqbif3ndanmdnv4bqufx5i7hpyyx42vm`（5 blocks）
* receipt: `publish-receipt-v2.json`（storeClass 1、verified）
* interop の `ontology.mith`/`library.mith` は未発見のまま残ギャップ（MITHRIL-2325 が追跡）
