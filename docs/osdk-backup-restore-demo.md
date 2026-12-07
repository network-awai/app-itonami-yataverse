# OSDK store backup and restore: demonstration (Yataverse item 518)

Run on 21mbp, 2026-12-02, Node 26.0.0, on a scratch data directory inside the worktree (`.agent-output/demo/data`, internal APFS) and a scratch port, 18791, so the resident service on 8788 was not involved. All rows are synthetic (`syntheticRows`, 12 per type). No host or Kanji data was read.

## Steps

```sh
DATA=.agent-output/demo/data; P=18791
pnpm osdk:start -- --port $P --data-dir $DATA --allow-internal-disk      # 1. empty start: 0 / 0 / 0 objects
pnpm osdk:stop  -- --port $P --data-dir $DATA
pnpm osdk:import -- --ontology <id> --file <id>.synthetic.json --data-dir $DATA --port $P --allow-internal-disk   # 2. for each ontology
pnpm osdk:start -- --port $P --data-dir $DATA --allow-internal-disk      # 3. restart: 600 / 264 / 180
#    a writer applies acquire-workspace-lease through @osdk/client in a loop, and meanwhile:
pnpm osdk:backup -- --data-dir $DATA --out .agent-output/demo/backup
pnpm osdk:verify-backup -- --from .agent-output/demo/backup              # 4. verified: true
pnpm osdk:stop  -- --port $P --data-dir $DATA
rm -rf $DATA/pc-7735hs-shipment $DATA/bot-execution $DATA/storage-worktree
pnpm osdk:restore -- --from .agent-output/demo/backup --data-dir $DATA --port $P
pnpm osdk:start -- --port $P --data-dir $DATA --allow-internal-disk      # 5. serve the restored store
```

## Results

The backup ran while the writer was applying Actions: the writer made 96 applies in total, and the backup captured the state at bot-execution sequence 63.

| Ontology | Rows in backup | Snapshot seq | Journal seq | Rows after restore | Served after restart |
| --- | --- | --- | --- | --- | --- |
| pc-7735hs-shipment | 600 | 0 | 1–2 | 600 | 600 |
| bot-execution | 326 | 0 | 1–63 | 326 | 326 |
| storage-worktree | 180 | 0 | 1 | 180 | 180 |

`stateSha256` was identical in the manifest, after the restore, and in a fresh backup of the restarted store:

| Ontology | `stateSha256` |
| --- | --- |
| pc-7735hs-shipment | `6d9d618094754270e5f53fdc15937e31cff1e3d87b4763fb10c66092cfac46b8` |
| bot-execution | `154d3131fa838b177844d9431da84ea4ff5ae66768c53fc88eb8705363e9695b` |
| storage-worktree | `3dba694561e4a2b2948c303556cb47eafa676524aeb65d969b46df330edb07d3` |

File digests in the manifest:

| Ontology | `objects.json` sha256 | `edits.jsonl` sha256 |
| --- | --- | --- |
| pc-7735hs-shipment | `eb5448e44a3181507a36f3e86ca57e771433f08a6c1d29d5eec7c090397263f2` | `e4d1069a798a85c53a85ef813dee2f8451caf6dfb240885904d3aecb51551324` |
| bot-execution | `e83a3ee13ad546dabda1e75aad71ad38707285e65ccf7e1e9544d2171a15dd95` | `dc48397d9311a36cc7a7c36acc43c2607b8ac9688b5a3779a13c3a1a2652b817` |
| storage-worktree | `ca8ddbc6a3362dbd9b194a8af59dbf851adf4d7fe138bc3d933dd41cdc1764b9` | `c782e6c6f55407c1f65fdbd48fb96e0739f01df195765c02edb0f9e89acb2a98` |

- Restore verified every file sha256 and the replayed state before writing, then replayed the restored directory and matched row count, `headSeq` and `stateSha256` again.
- After a restart on the restored directory, `/healthz` reported 600 / 326 / 180 objects. A second backup of that store produced the same three `stateSha256` values.
- `osdk:stop` removed the scratch port's Keychain token and nothing was left listening on 18791.

The race the online backup must survive, a compaction between reading the journal and reading the snapshot, is covered deterministically by `test/osdk/store-backup.test.mts`. That file also covers a torn final journal line, a crash between the snapshot rename and the journal truncation, a sequence gap, and a tampered backup file.
