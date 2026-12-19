// Barrel exports for `yataverse.ontology.snapshot/v2` canonical-wire `otehon` (`b`),
// target-neutral Kotobase bridge contract (`a`), per-page AEAD private snapshots,
// canonical commit DAG with monotonic additive schema evolution, `SnapshotV2OntologyStore`,
// Worker/SQL table adapter + `basisCid`-keyed secondary index cache, and framed-IPC bridge client.
//
// Strictly ZERO `node:*` imports — 100% compatible with Node 22/24 AND Cloudflare `workerd`.
// (Optional Node-only filesystem, subprocess, native Zstd, and CLI helpers live in
// `./fs-persistence.mts`, `./native-subprocess.mts`, `./zstd-node-codec.mts`, and `./cli-runner.mts`.)

export * from './codec.mts';
export * from './carv2.mts';
export * from './zstd-pure.mts';
export * from './page-compression.mts';
export * from './domain-projection.mts';
export * from './inverted-index.mts';
export * from './oac-projection.mts';
export * from './layouts.mts';
export * from './bridge-contract.mts';
export * from './private-pages.mts';
export * from './commit-dag.mts';
export * from './store-persistence.mts';
export * from './sql-table-adapter.mts';
export * from './sql-pushdown-planner.mts';
export * from './vector-ann-index.mts';
export * from './osdk-server-adapter.mts';
export * from './foundry-object-set-adapter.mts';
export * from './native-bridge-client.mts';
export * from './tier-router.mts';
export * from './pack-compactor.mts';
export * from './b2-edge-compactor.mts';
