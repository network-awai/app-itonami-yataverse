# Apex domain modules in Yataverse Ontology SQL (codex:kotoba-domains-sql)

A network-awai-apex domain module (`ontology/domains/<name>.kotoba`) is read at a pinned apex commit and turned into one `yataverse.ontology.snapshot/v1` snapshot on Backblaze B2 (never R2). The snapshot can be queried at `POST https://yataverse.com/ontology/sql {cid, query}`. The kotoba module stays canonical and is never edited here.

## What a snapshot holds

Schema metadata is kept apart from the reference data the module states:

| Table | Holds |
|---|---|
| `KotobaModule` | the module meta, plus the source repo, commit, path and sha256 |
| `KotobaKurasu` | one row per class: required and optional properties, meaning, instance count |
| `KotobaZokusei` | one row per property: class, column, range, cardinality, identity role, allowed values |
| `KotobaKankei` | one row per relation: from class, to class, foreign-key column |
| one table per class (e.g. `Kikan`, `Madoguchi`) | the instances exactly as the module states them |

A property that an instance does not state is stored as NULL. Nothing is inferred and no observation is added. An instance property that its class does not declare fails the build.

## keiji-tetsuzuki (刑事手続き)

| | |
|---|---|
| source | `network-awai/network-awai-apex` `ontology/domains/keiji-tetsuzuki.kotoba` at `b79285ad`, sha256 `e7d8d356…` |
| snapshot | `bafyreihm3kcgmtxqurzzm52gfyaatt7mv3bacsy34vdkvgvp733iotbe2y` (847,426 bytes, 289 facts, 3,434 quads, signed storage receipt verified) |
| counts | 12 classes, 111 properties, 7 relations, 158 instances |

The live readback (`ontology/kotoba-domains/keiji-tetsuzuki.readback.json`) compares every class table with the module by count and by sha256 over all declared columns, and it compares the three metadata tables by count. Everything matches. Representative queries:

```sql
SELECT m.madoguchiId, m.meisho, k.meisho AS kikan, m.jotai
FROM Madoguchi m JOIN Kikan k ON k.kikanId = m.kikanId ORDER BY m.madoguchiId   -- 14 rows
SELECT relationId, fromClass, toClass, foreignKeyColumn FROM KotobaKankei       -- 7 rows
```

## No module silently falls out

`ontology/kotoba-domains/registry.json` lists every apex domain module, either as persisted (with its pinned source, snapshot CID and readback) or as pending with a reason. `node scripts/kotoba-domains.mts check --apex DIR` fails on a module that is in neither list. The test does the same with an unknown module name. On the apex side, `yataverse-persist.mts` carries every domain module in the OAC epoch, and an apex test fails if one is missing.

## Commands

```
node scripts/kotoba-domains.mts build --apex ../network-awai-apex --module keiji-tetsuzuki
node scripts/kotoba-domains.mts publish --module keiji-tetsuzuki
node scripts/kotoba-domains.mts readback --module keiji-tetsuzuki --apex ../network-awai-apex --live
node scripts/kotoba-domains.mts check [--apex ../network-awai-apex]
```

## Limitations

- Only keiji-tetsuzuki has per-class SQL tables. The other 20 domain modules are listed as pending with their reason. Their module blocks are on B2 through the apex OAC epoch.
- A snapshot is pinned to one apex commit. If the module changes, run build, publish and readback again; `readback` refuses a module whose sha256 differs from the one it built.
- List-valued properties are stored as comma-joined strings, and map values as JSON text.
