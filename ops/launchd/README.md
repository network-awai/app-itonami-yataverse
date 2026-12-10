# Resident OSDK loopback server on 21mbp (launchd)

Owner: **Yataverse** (item 518). Kanji uses it as a client; Kanji runs its own `backfill` and does the live switch.

| | |
| --- | --- |
| Label | `com.yataverse.osdk-loopback.8788` |
| Listen | `127.0.0.1:8788` only (Host header must be `127.0.0.1:8788` or `localhost:8788`) |
| Plist | `~/Library/LaunchAgents/com.yataverse.osdk-loopback.8788.plist`, rendered from `com.yataverse.osdk-loopback.plist.template` |
| Program | `/bin/bash <checkout>/ops/launchd/osdk-resident.sh run`, which runs `scripts/osdk/serve.mts --token-keychain` |
| Data | `~/Library/Application Support/yataverse/osdk/<ontology>/{objects.json,edits.jsonl}` (internal APFS, mode 700) |
| Log | `~/Library/Application Support/yataverse/osdk/logs/server-8788.log` (method, path, status, ms; no tokens or bodies) |
| Token | login Keychain, service `yataverse-osdk-loopback`, account `127.0.0.1:8788`; new on every start |
| Start state | empty store; synthetic seed rows are never loaded by the service |
| Restart | `KeepAlive` on a non-zero exit, `ThrottleInterval` 10 s |

## Served ontologies (registry)

The server serves every ontology listed in [`src/osdk/registry.json`](../../src/osdk/registry.json): `pc-7735hs-shipment`, `bot-execution`, `storage-worktree`, `flow-needs-you`, `patrol-ontology`, `kanji-itonami-p0-dapps` (alias `itonami-p0-dapp`), `itonami-ui` and `itonami-browser`. Each is served under its own apiName (the registry `id`) and RID `ri.ontology.yataverse.ontology.<id>`, with its own store directory `<data>/<id>/`. A newly registered ontology starts with an empty store; the other ontologies' stores are not touched.

To add one:

1. In a task worktree, append `{ "id", "source", "displayName", "description" }` to the registry. `source` is the folder under `~/github/workspaces` that holds the owner's `ontology.mts` (read and hashed, never written).
2. `pnpm osdk:compile <id>` writes `src/osdk/fixtures/<id>.model.json`; check that it reports `folder IR match true`.
3. `pnpm test` (the registry test requires one committed model per entry and nothing unregistered), PR, merge.
4. Back up (`pnpm osdk:backup` from the resident checkout), move the resident checkout to the merged commit, `unload`, `load`. `/healthz` lists the new apiName with 0 objects.

Incoming app ontologies (cloud-itonami apps such as `itonami-browser`) are added with `pnpm osdk:accept stage`, which vendors a pinned commit, validates and smoke-tests it; after the switch, `pnpm osdk:accept live` backs up and dry-runs every action against 8788. See [`docs/osdk-ontology-acceptance.md`](../../docs/osdk-ontology-acceptance.md).

## Port: 8788

Checked on 21mbp with `lsof -nP -iTCP:8788` and `lsof -nP -iTCP:8790` (2026-12-02):

- **8788**: no listener on any address, and no LaunchAgent references it.
- **8790**: already listened on by `bb serve ~/.tatara/coordinator/coordinator.edn` (pid 1056) on the tailscale address `100.108.223.94:8790`. Binding `127.0.0.1:8790` would succeed, but two services would then share one port number on different addresses, and anything that reaches the coordinator by port would be ambiguous.

So the service uses 8788. `install` refuses to proceed if anything other than this service already listens on the port.

## Data placement

The store lives on the internal APFS Data volume under `~/Library/Application Support/yataverse/`, the application-data location for this host. The Extreme SSD is not used: no approval for the service's store there has been confirmed, and Kanji's isolated data at `/Volumes/Extreme SSD/yataverse-osdk-512` must not be touched. exFAT is not used. The store is a few MB for the Kanji history (6128 rows); APFS also makes the snapshot's temp-file-and-rename atomic.

## Install, load, check, unload

Run from a checkout that stays in place. The plist records the checkout path, so do not use a task worktree that will be removed. Until #93 and #94 merge, the checkout is `~/github/wt/yataverse/osdk-resident` at #94's head; after they merge, move it to the default branch and re-run `load`.

The server serves whatever `src/osdk/fixtures` holds in that checkout, so the checkout changes only by moving it to a merged commit. `pnpm osdk:compile` refuses to write there: it reads the `WorkingDirectory` of every `com.yataverse.osdk-loopback.*.plist` in `~/Library/LaunchAgents` and exits with status 2 if it matches. `pnpm osdk:compile:check` still runs. Starting the server, `osdk:backup`, `osdk:verify-backup`, `osdk:restore` and `osdk:import` only read the models. Do not point agents or workers at this checkout as their working tree (Yataverse item 521).

```sh
cd ~/github/wt/yataverse/osdk-resident
pnpm install --frozen-lockfile
ops/launchd/osdk-resident.sh load      # renders the plist, bootstraps gui/<uid>, waits for /healthz
ops/launchd/osdk-resident.sh status    # launchd state and pid, listener, /healthz
ops/launchd/osdk-resident.sh unload    # bootout, wait for the port to close, delete the Keychain token
```

`unload` leaves the plist and the data in place. To uninstall, also delete `~/Library/LaunchAgents/com.yataverse.osdk-loopback.8788.plist`. Never delete the data directory without a backup.

`pnpm osdk:status` and `pnpm osdk:stop` manage only a server that `pnpm osdk:start` started (they use a pid file). For the launchd service, use `osdk-resident.sh`. `osdk:status` reports the service as `foreign-listener`.

## Client access

```ts
import { createClient } from "@osdk/client";
import { execFileSync } from "node:child_process";
const token = execFileSync("/usr/bin/security", ["find-generic-password", "-s", "yataverse-osdk-loopback", "-a", "127.0.0.1:8788", "-w"], { encoding: "utf8" }).trim();
const client = createClient("http://127.0.0.1:8788", "ri.ontology.yataverse.ontology.bot-execution", async () => token);
```

Kanji's clients take `YATAVERSE_OSDK_URL=http://127.0.0.1:8788`. Do not write the token to a file, a log or a comment.

## Import

- **Server running (normal path).** Kanji's `backfill` applies its rows through the server's Actions with `@osdk/client`. It is idempotent and creates only missing rows; `reconcile` then diffs every field. Nothing needs to stop.
- **Server stopped.** `pnpm osdk:import -- --ontology <id> --file <rows.json|rows.jsonl>` adds rows straight into the store's journal. The input is `{ "<ObjectType>": [rows] }` or JSON lines of `{ "objectType": ..., "row": ... }`. It is add-only: identical rows are skipped, and any row that differs from a stored row with the same primary key aborts the import before anything is written. `--dry-run` prints the counts only.

Back up before any import.

## Backup and restore

```sh
pnpm osdk:backup                                   # while the service runs; default out: <data dir>-backups/<UTC timestamp>
pnpm osdk:backup -- --out <dir>
pnpm osdk:verify-backup -- --from <dir>
ops/launchd/osdk-resident.sh unload
pnpm osdk:restore -- --from <dir> [--replace]      # refuses while anything answers on 8788
ops/launchd/osdk-resident.sh load
```

- **Consistency without stopping.** Each commit has a sequence number. The snapshot records the last sequence it holds, and each journal line carries its own. The backup reads the journal first, then the snapshot (sequence S). It keeps the complete journal lines with sequence > S and requires them to run S+1, S+2, … without a gap. A compaction between the two reads only makes the snapshot newer. A journal truncated mid-read shows up as a gap or a half line, and the copy is retried, up to 10 times. No lock is taken and the server is not paused.
- **Manifest.** `manifest.json` records, per ontology: `snapshotSeq`, `journalFirstSeq`/`journalLastSeq`, `headSeq`, size and sha256 of `objects.json` and `edits.jsonl`, rows per type, and `stateSha256`, a sha256 over every replayed row in canonical order. The backup replays its own copy before it is renamed into place.
- **Digest version.** New manifests carry `stateDigestVersion: 2`: only object types that hold rows are hashed, so a model that gains empty types still verifies older backups of the same data. Manifests without the field (version 1) also hashed every empty type name of the model that wrote them; verify and restore recompute that digest over the current model's types and over each committed model's types in `src/osdk/legacy-digest-types.json`. Every row is still hashed in both versions, so a backup whose rows differ is refused either way.
- **Restore.** It verifies every sha256 and the replayed state against the manifest before writing. It refuses a data directory that already holds the ontology, unless `--replace` is given; the old directory is then renamed to `<id>.pre-restore-<timestamp>`, never deleted. After writing, it replays the restored directory and checks row count, `headSeq` and `stateSha256` again.

The demonstration with synthetic data is in [`docs/osdk-backup-restore-demo.md`](../../docs/osdk-backup-restore-demo.md).

## Verified on 21mbp (2026-12-02)

- Gate: `gate.mts admit --actor Yataverse --op process-spawn` → `allow` (`adm-2026-12-02T13-27-31-369Z-013806b417ea`); receipt `rcpt-2026-12-02T13-30-31-154Z-92e0f56dc197` (verified), lease released.
- `load` from `~/github/wt/yataverse/osdk-resident` (detached at #94's head): launchd `running`, `lsof` shows only `node <pid> 127.0.0.1:8788`, `/healthz` reports 0 / 0 / 0 objects.
- Official `@osdk/client` 2.95.0, token read from the Keychain: `fetchPage` and `aggregate $count` on `WorkspaceLease`, `KanjiJob` and `CapacityRecoveryJob` return 0 rows; `GET /api/v2/ontologies` without the token returns 401.
- `unload`: launchd `not loaded`, nothing listening on 8788, Keychain item gone. `load` again came back healthy with the store intact.
- `pnpm osdk:backup` against the running service wrote `~/Library/Application Support/yataverse/osdk-backups/<timestamp>` with 0 rows and `headSeq` 0 for each ontology.
