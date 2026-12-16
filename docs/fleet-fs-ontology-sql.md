# Fleet filesystem in Yataverse Ontology SQL

Scope: `codex:fleet-fs-ontology-sql` (Bot item 1198). Code: `src/fleet-fs-probe.mts` (runs on each node),
`src/fleet-fs.mts` (ontology, rules, store, federated SQL), `scripts/fleet-fs.mts` (CLI),
`test/fleet-fs.test.mts` (fixtures).

Every folder of every owned host can be queried with the Yataverse Ontology SQL engine
(`src/ontology-sql.mts`, the Palantir Foundry Ontology SQL compatible dialect). Hosts: this Mac
(`mac`: internal disk and `/Volumes/Extreme SSD` as volume `extreme`), `gad` (with its loop, nbd and
USB disks), the Lab LAN Mac minis from `~/.config/yataverse/fleet-nodes.json` (`jacob`, `joseph`,
`benjamin`, `dan`, `issachar`, `judah`, `levi`, `zebulun`, reached as `<name>-lan`), and the 7735HS
nodes when they resolve.

## How it works

1. `collect` sends the probe to each host (this Mac runs it locally; the rest get the type-stripped
   probe on standard input over SSH) at the lowest priority: `nice -n 19`, plus `ionice -c3` on Linux
   and `taskpolicy -c utility` on macOS (background QoS starves the walk on a busy Mac).
2. The probe lists disks, partitions, LVM / loop / nbd / APFS containers and mounts with read-only
   tools (`lsblk`, `losetup`, `ss`, `ps`, `diskutil list|info`, `mount`, `statfs`), then walks each
   real filesystem without crossing into another mount. It reads names, sizes (allocated blocks; a
   file with n hard links counts 1/n), timestamps and owners with `readdir` and `lstat`. It never
   opens a file.
3. It emits every folder at depth 4 or less, every folder of 100 MiB or more, every Git repository
   or worktree root, and every file of 1 GiB or more (disk images, archives, models).
4. Re-scans are incremental. A per-node cache (`~/.cache/yataverse-fleet-fs/*.json.gz`, mode 0600)
   keeps each directory's mtime and its own totals. An unchanged directory is not listed again, and
   only files of 16 MiB or more in it are re-stat'ed, because they grow in place. Every 24 hours a scan
   ignores the cache and lists everything again.
5. The Mac turns each probe into ontology facts and pins them as `yataverse.ontology.snapshot/v1`
   snapshots, at most 12,000 facts per shard. Each shard is stored as CARv2 with a `0x0401` index in a
   local content-addressed store (`~/.local/share/yataverse/fleet-fs/cars/<basisCid>.car`). One
   DAG-CBOR manifest block per run lists the shards and links to the previous manifest
   (`blocks/<cid>`, `HEAD`). Nothing goes to R2. Backblaze B2 upload of the same CARs can be added
   later without changing the format.
6. `sql` reads `HEAD`, verifies every shard against its CID (block hashes and the snapshot basis),
   joins their tables into one snapshot pinned to the manifest CID, and runs the read-only SQL
   engine. A CAR that does not verify stops the query.

## ObjectTypes

| ObjectType | Primary key | Main properties |
|---|---|---|
| `Host` | `hostId` | platform, reachable, scannedAt, folderRows, error |
| `PhysicalDisk` | `host:device` | model, serial (Linux), transport (usb, nvme, Apple Fabric), sizeBytes, internal, removable |
| `Partition` | `host:device` | diskId, sizeBytes, fsType, label, content, mounted |
| `BlockDevice` | `host:device` | kind (loop, nbd, lvm, apfs-container), backingFile, backingFolderId, backingHostId, exportHost / Port / Name, connected, diskId, note |
| `DiskVolume` | `volumeId` | hostId, mount, device, fsType, readOnly, size / free / used bytes and GiB, walked, skipReason, partitionId, diskId, blockDeviceId |
| `Folder` | `host:volumeId:path` | path, parent, parentId, depth, sizeBytes, apparentBytes, fileCount, dirCount, mtime, atime, newestMtime, ownerUid, kind, regenerable, protected, protectedBy, private, tccRestricted, zoneId, shipState, deadStock, idleHours, holdingGiBDays, repoFullName, worktreeId, consumerId, canonicalFolderId, prevSizeBytes, growthBytes, scannedAt |
| `LargeFile` | `host:volumeId:path` | folderId, zoneId, kind (vm-image, build-image, archive, model), issue, workspace, inUse, inUseBy, receipt, copiesElsewhere, copyLocations |
| `Worktree` | `worktreeId` | host, path, folderId, sizeBytes, lastUsedAt |
| `GhRepository` | `fullName` | declared for joins on `Folder.repoFullName` |
| `DiskConsumer` | `consumerId` | the Tanaoroshi consumer snapshot (Bot item 1187), plus each disk image (source `fleet-fs`) |
| `Zone` | `zoneId` | pattern, allowedKinds, owner, maxIdleHours, requiresShip, releasable |
| `Decision` | `subjectType:subjectId` | action (release, keep, ship, escalate, relocate), rule, reason, bytes |
| `DiskEvaluation` | `diskId` | capacity, used, free, reclaimable, protected, kept, unknown (bytes and GiB), volumes, topConsumers |

Primary-key strings follow the other ontologies so joins work without mapping:
`Folder.consumerId` is Tanaoroshi's `host:path`, `Folder.worktreeId` is handan-work.kotoba's
`host:path-under-~/github` (host `local` for the Mac), `Folder.repoFullName` is `GhRepository.fullName`
(`owner/name`), and `Folder.canonicalFolderId` is handan-work.kotoba's Folder key (`host:path` relative
to the home directory).

Link types are foreign-key properties (`LINK_TYPES` in `src/fleet-fs.mts`): Host to PhysicalDisk,
PhysicalDisk to Partition and DiskVolume, DiskVolume to BlockDevice, BlockDevice to its backing
Folder, DiskVolume to Folder, Folder to its parent Folder, Folder to Worktree, GhRepository,
DiskConsumer and Zone, LargeFile to Folder and Zone, and DiskEvaluation to PhysicalDisk.

Bytes are counted once. A loop or nbd volume has no `diskId`; its bytes are already in the backing
file's folder on the volume that stores it (`BlockDevice.backingFolderId`). APFS volumes share their
container's free space, so the evaluation counts each container once.

## Zones and ship state

Every Folder and LargeFile is in exactly one zone: `canonical-checkout`, `task-worktree`, `workspace`,
`evidence`, `cache`, `build-output`, `vm-build-image`, `model`, `archive`, `agent-state`, `app-data`,
`personal`, `system`, `container` or `misplaced`. The zone ids are the canonical ones in
network-awai-apex `ontology/domains/handan-work.kotoba`. `app-data` and `container` are proposed
additions to that file. `shipState` is `shipped`, `wip`, `returned`, `regenerable`, `not-applicable` or
`unknown`, where unknown means Git state was not read. Git state comes from Tanaoroshi's consumer
snapshot, which today reads Git only for the Mac's worktrees. `deadStock` is true past the zone's
`maxIdleHours`.

## Rules (recording only; this code removes nothing)

- Regenerable folders (`decideFolder`) follow Tanaoroshi's rule: only a build-output or cache leaf
  (node_modules, target, out, .next, .wrangler, dist, one app in `~/Library/Caches`, DerivedData).
  A low-cost cache needs 24 hours idle, other output 72 hours, and output of 10 GiB or more needs 14
  days and a volume under its 100 GiB free-space target.
- Disk images and archives (`decideImage`) are kept when in use: open, attached as a loop device, or
  the file of an nbd export. A receipt alone gives `escalate` (verify that the published copy reads
  back). Release needs a copy with the same name and size elsewhere and 14 days idle; in each group of identical copies the one at the smallest `host:path` is kept (`keeper-copy`), so the last copy is never released. Anything else is
  an only copy and is kept.
- Worktrees: shipped and idle 48 hours gives `release`, unshipped gives `ship`, and unshipped dead
  stock gives `escalate`. A folder of 1 GiB or more outside every zone gives `relocate`.

## Privacy and safety

- Metadata only: paths, sizes, timestamps, owner uid, kinds. No file is opened.
- Personal areas are summed into one row with `private = true` and no child names, in the records and
  in the node cache alike. They are Documents, Desktop, Downloads, Pictures (Photos), Movies, Music,
  Mail, Messages, Keychains, iCloud Drive (`Mobile Documents`, `CloudStorage`), Safari and other
  browser profiles, cookies, and credential folders (`.ssh`, `.gnupg`, `.aws`, `.config/gh`, ...).
- TCC: jacob's `/Volumes/261201` is not walked. Its volume row comes from `statfs`, and one root folder
  row carries `tccRestricted = true`. On macOS, folders that TCC refuses over SSH count in `denied`.
  Nothing tries to get around TCC.
- An nbd device with no live server (a TCP connection to its own port, or no connection at all) is
  listed but never walked, because every read would block.
- Command arguments that look like credentials (`password=`, `key=`, `token=`, ...) are dropped
  before nbd exports are recorded. No secrets are stored.
- Nothing listens on a port. Port 8788 (the OSDK loopback) is not touched; the store is files only.
- `/dev/shm` and other pseudo filesystems are never walked.

## Commands

```sh
node scripts/fleet-fs.mts collect                  # all hosts; --host mac,gad to rescan some (the rest carry over)
node scripts/fleet-fs.mts sql "SELECT host, path, sizeBytes FROM Folder WHERE kind = 'build-output' ORDER BY sizeBytes DESC LIMIT 20"
node scripts/fleet-fs.mts evaluate                 # DiskEvaluation, one row per physical disk
node scripts/fleet-fs.mts diff                     # growth per folder between the last two manifests
node scripts/fleet-fs.mts status | gc
```

Example joins:

```sql
-- Build output by worktree
SELECT w.worktreeId, f.path, f.sizeBytes FROM Folder f JOIN Worktree w ON w.folderId = f.parentId
WHERE f.kind = 'build-output' ORDER BY f.sizeBytes DESC LIMIT 20;
-- Folders next to Tanaoroshi's verdicts
SELECT f.host, f.path, f.sizeBytes, c.decision, c.decisionRule FROM Folder f
JOIN DiskConsumer c ON c.consumerId = f.consumerId WHERE c.source = 'tanaoroshi' ORDER BY f.sizeBytes DESC LIMIT 20;
-- Inventory by zone and ship state
SELECT host, zoneId, shipState, SUM(sizeBytes) AS bytes FROM Folder WHERE depth >= 1 GROUP BY host, zoneId, shipState;
```

Sums over Folder double count nested rows. To get totals, sum the zone roots or use
`DiskEvaluation`.

## Schedule (every 30 minutes)

Run `node scripts/fleet-fs.mts collect` from this repository on the Mac every 30 minutes. One run
covers every host in parallel, carries hosts that do not answer over from the last manifest, and runs
`gc`. `gc` keeps the last 6 manifests and one a day for 7 days. Two ways to wire it:

- Orca automation (the owner's choice): an automation every 30 minutes running the command above in a
  checkout of `network-awai/app-itonami-yataverse`.
- Existing loop: `scripts/fleet-toc-loop.mts` (the fleet TOC controller) can call `collect` on every
  third tick, if its tick is 10 minutes.

The first run walks everything and takes the longest. Later runs list only changed directories.

## Mapping to Awai FS and the Awai Disk Format (long-term)

The SSH collector is a temporary bridge. The target is that Awai FS writes these properties itself at
write time, so the ontology comes straight from storage. References: network-awai-apex
`docs/awai-disk-format.md` and `docs/awai-fs-storage-architecture.md`.

| Ontology property | Awai FS / Awai Disk Format field | Status |
|---|---|---|
| Host.hostId | lease `host-id` (`awai.disk.lease.v2`) | exists (v2 draft) |
| PhysicalDisk.diskId, transport | device label `device UUID`, `媒体クラス` (nvme / sata / hdd) in `AWAI-DISK` | exists (v2 draft); identified by UUID, not by device path |
| DiskVolume.volumeId | device label `volume UUID` / `volume-lineage-id` | exists (v2 draft) |
| DiskVolume.size / free | capacity reservation ledger in the checkpoint (`容量予約の台帳`) | exists (v2 draft), not exported |
| Folder.path, parent | namespace manifest in the checkpoint / WNFS directory node | exists |
| Folder.sizeBytes, fileCount | none: subtree totals are not kept per directory | missing (proposed: per-directory rollup in the directory node, updated at commit) |
| Folder.mtime, newestMtime | WNFS node metadata `mtime` | mtime exists; subtree newest mtime missing |
| Folder content identity | directory node CID | exists (`contentCid` in handan-work.kotoba) |
| Folder.zoneId | none | missing (proposed: per-directory attribute `awai.zone`, inherited) |
| Folder.shipState, deadStock | none | missing (proposed: `awai.ship` attribute written by the Git integration; staleness from the zone rule) |
| Folder.regenerable, owner | none | missing (proposed: `awai.regenerable`, `awai.owner` attributes) |
| LargeFile / DiskImage | Pack / segment of a file; raw-container extents | exists as blocks; image identity (issue, workspace) missing |
| BlockDevice (nbd export) | AWAI-3105 NBD export of an AwaiVol | planned; export metadata missing |
| Decision, DiskEvaluation | none (derived) | stays derived: computed from the fields above, never stored as authority |

Awai FS lacks these today: per-directory subtree totals, zone, ship state, regenerable, owner and
staleness attributes, and disk-image identity.
