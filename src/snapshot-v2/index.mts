// Barrel exports for `yataverse.ontology.snapshot/v2` canonical-wire `otehon` (`b`),
// target-neutral Kotobase bridge contract (`a`), per-page AEAD private snapshots,
// canonical commit DAG with monotonic additive schema evolution, `SnapshotV2OntologyStore`,
// Worker/SQL table adapter + `basisCid`-keyed secondary index cache, and framed-IPC bridge client.
//
// Strictly ZERO `node:*` imports — 100% compatible with Node 22/24 AND Cloudflare `workerd`.
// (Optional Node-only filesystem, subprocess, and native Zstd helpers live in
// `./fs-persistence.mts`, `./native-subprocess.mts`, and `./zstd-node-codec.mts`.)

export * from './codec.mts';
export * from './carv2.mts';
export * from './zstd-pure.mts';
export * from './page-compression.mts';
export * from './oac-projection.mts';
export * from './layouts.mts';
export * from './bridge-contract.mts';
export * from './private-pages.mts';
export * from './commit-dag.mts';
export * from './store-persistence.mts';
export * from './sql-table-adapter.mts';
export * from './native-bridge-client.mts';
export * from './tier-router.mts';
export * from './pack-compactor.mts';
