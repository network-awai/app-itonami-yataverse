// Fleet filesystem ontology (codex:fleet-fs-ontology-sql, Bot item 1198).
//
// Every folder of every owned host, queryable with Yataverse Ontology SQL:
//   Host -> PhysicalDisk -> Partition -> DiskVolume -> Folder -> Folder (parent)
//   BlockDevice (loop / nbd / LVM / APFS container) -> backing Folder or Volume on whichever host holds it
//   Folder -> Worktree / GhRepository / DiskConsumer; LargeFile -> Folder; Decision; DiskEvaluation
//
// Collection (fleet-fs-probe.mts) is metadata only. Each host's rows become one or more pinned
// `yataverse.ontology.snapshot/v1` snapshots, stored as CARv2 (0x0401 index) in a local content-addressed
// store, and a DAG-CBOR manifest block per run lists them. Queries verify every shard against its CID
// and run the read-only SQL engine (src/ontology-sql.mts) over the union.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CODEC_DAG_CBOR, cidFor, verifyBlock } from './cid.mts';
import { decodeDagCbor, encodeDagCbor } from './dag-cbor.mts';
import { parseCar } from './car.mts';
import { buildOntologySnapshot, verifyOntologySnapshot } from './ontology.mts';
import { executeSql, withOntologySqlTables } from './ontology-sql.mts';
import { FOUNDRY_SNAPSHOT_LIMITS } from './osdk/snapshot-limits.mts';
import { packCarV2 } from './snapshot-v2/carv2.mts';
import type { FolderRow, LargeFileRow, ProbeResult } from './fleet-fs-probe.mts';

export const MANIFEST_SCHEMA = 'yataverse.fleet-fs.manifest/v1';
export const CONNECTOR = 'fleet.fs';
const GiB = 1024 ** 3;
const MiB = 1024 ** 2;
/** Facts per pinned shard: keeps each build and verify to a few seconds. */
export const MAX_FACTS_PER_SHARD = 12_000;
export const SQL_HARD_LIMITS = Object.freeze({ maxScanRows: 2_000_000, maxResultRows: 100_000, maxOutputBytes: 64 * MiB, timeoutMs: 120_000 });

// ── ObjectTypes ──────────────────────────────────────────────────────────────

const s = 'string', l = 'long', d = 'double', b = 'boolean', t = 'timestamp';
/** The ObjectTypes of the dataset. Primary keys are host-qualified strings (see each `key`). */
export const OBJECT_TYPES = [
  { id: 'Host', name: 'Host', key: ['id'], titleProperty: 'hostId',
    attributes: { hostId: s, platform: s, sshAlias: s, reachable: b, scannedAt: t, folderRows: l, error: s } },
  { id: 'PhysicalDisk', name: 'Physical Disk', key: ['id'], titleProperty: 'diskId',
    attributes: { diskId: s, hostId: s, device: s, model: s, serial: s, transport: s, sizeBytes: l, internal: b, removable: b, solidState: b, scannedAt: t } },
  { id: 'Partition', name: 'Partition', key: ['id'], titleProperty: 'partitionId',
    attributes: { partitionId: s, hostId: s, diskId: s, device: s, sizeBytes: l, fsType: s, label: s, content: s, mounted: b, scannedAt: t } },
  { id: 'BlockDevice', name: 'Block Device', key: ['id'], titleProperty: 'blockDeviceId',
    attributes: { blockDeviceId: s, hostId: s, device: s, kind: s, sizeBytes: l, readOnly: b, backingFile: s, backingHostId: s, backingVolumeId: s, backingFolderId: s, backingDevices: s, exportHost: s, exportPort: l, exportName: s, connected: b, diskId: s, note: s, scannedAt: t } },
  { id: 'DiskVolume', name: 'Disk Volume', key: ['id'], titleProperty: 'volumeId',
    attributes: { volumeId: s, hostId: s, host: s, mount: s, mountPoint: s, device: s, fsType: s, readOnly: b, sizeBytes: l, freeBytes: l, usedBytes: l, sizeGiB: d, freeGiB: d, walked: b, skipReason: s, partitionId: s, diskId: s, blockDeviceId: s, scannedFolders: l, truncated: b, fullScan: b, scannedAt: t } },
  { id: 'Folder', name: 'Folder', key: ['id'], titleProperty: 'path',
    attributes: { folderId: s, host: s, volumeId: s, diskId: s, path: s, name: s, parent: s, parentId: s, depth: l, sizeBytes: l, apparentBytes: l, fileCount: l, dirCount: l, mtime: t, atime: t, newestMtime: t, ownerUid: l, kind: s, regenerable: b, protected: b, protectedBy: s, private: b, tccRestricted: b, denied: l, repoFullName: s, worktreeId: s, consumerId: s, zoneId: s, shipState: s, deadStock: b, owner: s, idleHours: l, sizeMib: d, holdingGiBDays: d, canonicalFolderId: s, prevSizeBytes: l, growthBytes: l, scannedAt: t } },
  { id: 'Zone', name: 'Zone', key: ['id'], titleProperty: 'zoneId',
    attributes: { zoneId: s, description: s, pattern: s, allowedKinds: s, owner: s, maxIdleHours: l, requiresShip: b, releasable: b } },
  { id: 'LargeFile', name: 'Large File', key: ['id'], titleProperty: 'path',
    attributes: { fileId: s, host: s, volumeId: s, diskId: s, folderId: s, zoneId: s, path: s, name: s, sizeBytes: l, apparentBytes: l, mtime: t, atime: t, ownerUid: l, kind: s, issue: s, workspace: s, inUse: b, inUseBy: s, receipt: b, copiesElsewhere: l, copyLocations: s, consumerId: s, scannedAt: t } },
  { id: 'Worktree', name: 'Worktree', key: ['id'], titleProperty: 'worktreeId',
    attributes: { worktreeId: s, host: s, path: s, folderId: s, repo: s, sizeBytes: l, lastUsedAt: t, scannedAt: t } },
  { id: 'GhRepository', name: 'GitHub Repository', key: ['id'], titleProperty: 'fullName',
    attributes: { fullName: s, owner: s, name: s, clones: l, cloneBytes: l } },
  { id: 'DiskConsumer', name: 'Disk Consumer', key: ['id'], titleProperty: 'path',
    attributes: { consumerId: s, host: s, volumeId: s, path: s, kind: s, bytes: l, ageHours: l, score: l, safe: b, protectedBy: s, decision: s, decisionRule: s, decisionReason: s, source: s, snapshotAt: t } },
  { id: 'Decision', name: 'Decision', key: ['id'], titleProperty: 'decisionId',
    attributes: { decisionId: s, subjectType: s, subjectId: s, host: s, diskId: s, path: s, kind: s, bytes: l, action: s, rule: s, reason: s, rebuild: s, decidedAt: t } },
  { id: 'DiskEvaluation', name: 'Disk Evaluation', key: ['id'], titleProperty: 'evaluationId',
    attributes: { evaluationId: s, diskId: s, hostId: s, model: s, transport: s, capacityBytes: l, usedBytes: l, freeBytes: l, reclaimableBytes: l, protectedBytes: l, keptBytes: l, unknownBytes: l, capacityGiB: d, usedGiB: d, freeGiB: d, reclaimableGiB: d, protectedGiB: d, unknownGiB: d, volumes: s, topConsumers: s, evaluatedAt: t } },
] as const;

/** Link types, as foreign-key properties: source.property -> target primary key. */
export const LINK_TYPES = [
  { apiName: 'hostDisks', source: 'PhysicalDisk', property: 'hostId', target: 'Host' },
  { apiName: 'diskPartitions', source: 'Partition', property: 'diskId', target: 'PhysicalDisk' },
  { apiName: 'diskVolumes', source: 'DiskVolume', property: 'diskId', target: 'PhysicalDisk' },
  { apiName: 'partitionVolumes', source: 'DiskVolume', property: 'partitionId', target: 'Partition' },
  { apiName: 'blockDeviceVolumes', source: 'DiskVolume', property: 'blockDeviceId', target: 'BlockDevice' },
  { apiName: 'blockDeviceBacking', source: 'BlockDevice', property: 'backingFolderId', target: 'Folder' },
  { apiName: 'volumeFolders', source: 'Folder', property: 'volumeId', target: 'DiskVolume' },
  { apiName: 'folderParent', source: 'Folder', property: 'parentId', target: 'Folder' },
  { apiName: 'folderWorktree', source: 'Folder', property: 'worktreeId', target: 'Worktree' },
  { apiName: 'folderRepository', source: 'Folder', property: 'repoFullName', target: 'GhRepository' },
  { apiName: 'folderConsumer', source: 'Folder', property: 'consumerId', target: 'DiskConsumer' },
  { apiName: 'fileFolder', source: 'LargeFile', property: 'folderId', target: 'Folder' },
  { apiName: 'folderZone', source: 'Folder', property: 'zoneId', target: 'Zone' },
  { apiName: 'fileZone', source: 'LargeFile', property: 'zoneId', target: 'Zone' },
  { apiName: 'evaluationDisk', source: 'DiskEvaluation', property: 'diskId', target: 'PhysicalDisk' },
] as const;

export type FolderKind = 'repo' | 'worktree' | 'cache' | 'build-output' | 'vm-image' | 'model' | 'archive' | 'user-data' | 'system' | 'other';

// ── Hosts ────────────────────────────────────────────────────────────────────

export interface FleetFsHost {
  /** Host id as Tanaoroshi's DiskConsumer uses it: mac, gad, jacob, ... */
  id: string;
  ssh: string | null;
  lanIps: string[];
  tccDeny: string[];
}

/** The owned fleet: this Mac, gad, the Lab LAN Mac minis from ~/.config/yataverse/fleet-nodes.json, and the 7735HS nodes. */
export function fleetHosts(configFile = path.join(os.homedir(), '.config/yataverse/fleet-nodes.json')): FleetFsHost[] {
  const out: FleetFsHost[] = [
    { id: 'mac', ssh: null, lanIps: ['10.10.10.200', '127.0.0.1'], tccDeny: [] },
    { id: 'gad', ssh: 'gad', lanIps: ['100.82.98.110'], tccDeny: [] },
  ];
  try {
    const cfg = JSON.parse(fs.readFileSync(configFile, 'utf8'));
    for (const n of cfg.nodes ?? []) {
      if (n.enabled === false || !n.sshHost) continue;
      // jacob: /Volumes/261201 needs a TCC grant that an SSH session does not have; never bypass it.
      out.push({ id: n.id, ssh: n.sshHost, lanIps: n.lanIp ? [n.lanIp] : [], tccDeny: n.id === 'jacob' ? ['/Volumes/261201'] : [] });
    }
  } catch { /* no fleet config: Mac and gad only */ }
  out.push({ id: '7735hs-609d34', ssh: '7735hs-609d34', lanIps: [], tccDeny: [] }, { id: '7735hs-mq-220', ssh: '7735hs-mq-220', lanIps: [], tccDeny: [] });
  return out;
}

/** Volume ids follow Tanaoroshi: a host's data volume is the host, the Mac's external SSD is "extreme", else host:mount. */
export function volumeIdFor(host: string, displayRoot: string): string {
  if (displayRoot === '/') return host;
  if (host === 'mac' && displayRoot === '/Volumes/Extreme SSD') return 'extreme';
  return `${host}:${displayRoot}`;
}

// ── Classification ───────────────────────────────────────────────────────────

/** Path rules, first match wins (aligned with Tanaoroshi consumers.mts RULES, mapped to the Folder kinds). */
export const FOLDER_RULES: { re: RegExp; kind: FolderKind; regenerable: boolean; protectedBy?: string }[] = [
  { re: /\/\.agent-output(\/|$)/, kind: 'archive', regenerable: false, protectedBy: 'AGENTS.md: preserve evidence in .agent-output' },
  { re: /(\/\.lima|\/\.orbstack|\/\.android\/avd|\/Library\/Android|\/cuttlefish|\/vm[-._]|\/vm-qa|\/awai-pxe|\/\.awaivol|\/run\/qemu|\/Library\/Containers\/com\.docker\.docker|\/var\/lib\/libvirt)/i, kind: 'vm-image', regenerable: false, protectedBy: 'owner: VM images and disks stay' },
  { re: /(MurakumoInference|\/\.ollama|\/huggingface|\/models?(\/|$)|\/ComfyUI|\/cpt-clj|lora)/i, kind: 'model', regenerable: false, protectedBy: 'owner: model weights stay' },
  { re: /(yataverse-lan|archive-catalog|\/blocks(\/|$)|[-_]archive([-_/]|$)|\/Backups\.backupdb|\/fleet-fs\/cars)/i, kind: 'archive', regenerable: false, protectedBy: 'Yataverse CAS blocks and archives' },
  { re: /(\/\.codex|\/\.claude|\/\.gemini|\/\.orca|\/orca(\/|$)|Application Support\/(Claude|orca|Codex|network\.itonami\.tanaoroshi)|\/\.local\/state)/, kind: 'user-data', regenerable: false, protectedBy: 'agent sessions and settings' },
  { re: /(\/var\/lib\/(docker|containerd|postgresql|mysql)|\/mithril|\/\.juicefs|\/Group Containers|\/Containers$)/, kind: 'user-data', regenerable: false, protectedBy: 'databases and app containers' },
  { re: /^\/(opt|usr|Applications|System|Library|private\/var|var\/log|bin|sbin|lib|lib64|boot|etc|snap)(\/|$)|^\/root\/\.(rustup|nvm)|\/\.rustup\/toolchains|\/\.nvm\/versions/, kind: 'system', regenerable: false, protectedBy: 'installed software' },
  { re: /\/\.gitlibs\/libs(\/|$)/, kind: 'cache', regenerable: true },
  { re: /(\/Library\/pnpm\/store|\/\.local\/share\/pnpm|\/\.npm(\/|$)|\/\.cargo\/registry|\/Library\/Caches(\/|$)|\/\.cache(\/|$)|\/DerivedData|\/nix\/store|\/\.gradle\/caches|\/\.cpcache|\/\.m2\/repository|\/go\/pkg\/mod)/, kind: 'cache', regenerable: true },
  { re: /\/(target|node_modules|\.next|\.wrangler|out|build-work|dist|\.turbo|\.svelte-kit|__pycache__|\.venv)$/, kind: 'build-output', regenerable: true },
];
const INHERITED: ReadonlySet<FolderKind> = new Set(['cache', 'build-output', 'vm-image', 'model', 'archive', 'user-data', 'system']);
const WORKTREE_PATH = /\/github\/(wt|workspaces)\/[^/]+\/[^/]+$/;
const REPO_PATH = /\/github\/([^/]+)\/([^/]+)$/;

export function classifyFolder(row: Pick<FolderRow, 'path' | 'git' | 'private' | 'tccRestricted'>, parentKind: FolderKind | null): { kind: FolderKind; regenerable: boolean; protectedBy: string | null } {
  if (row.private || row.tccRestricted) return { kind: 'user-data', regenerable: false, protectedBy: row.tccRestricted ? 'TCC: not readable over SSH (owner rule)' : 'personal area: aggregate only' };
  if (row.git === 'worktree' || WORKTREE_PATH.test(row.path)) return { kind: 'worktree', regenerable: false, protectedBy: null };
  if (row.git === 'repo') return { kind: 'repo', regenerable: false, protectedBy: null };
  const r = FOLDER_RULES.find((x) => x.re.test(row.path));
  if (r) return { kind: r.kind, regenerable: r.regenerable, protectedBy: r.protectedBy ?? null };
  if (parentKind && INHERITED.has(parentKind)) {
    const inherited = FOLDER_RULES.find((x) => x.kind === parentKind);
    return { kind: parentKind, regenerable: parentKind === 'cache' || parentKind === 'build-output', protectedBy: inherited?.protectedBy ?? null };
  }
  return { kind: 'other', regenerable: false, protectedBy: null };
}

const IMAGE_EXT = /\.(img|raw|qcow2|vmdk|vdi|vhdx?|iso|ext[234]|btrfs|xfs|f2fs|sparseimage|dmg|simg)(\.(zst|gz|xz|lz4))?$/i;
const ARCHIVE_EXT = /\.(tar|tgz|zip|7z|car|zst|xz|gz|bz2|lz4|pack|ipa|apk|aab|pkg)$/i;
const MODEL_EXT = /\.(gguf|safetensors|onnx|mlmodel|pt|pth|ckpt|bin)$/i;

export function classifyFile(p: string): 'vm-image' | 'build-image' | 'archive' | 'model' | 'other' {
  const name = path.posix.basename(p);
  if (IMAGE_EXT.test(name)) return /(build|out|work|stage|headroom|target-files|upper|release|aosp|user-|gbl)/i.test(name) ? 'build-image' : 'vm-image';
  if (MODEL_EXT.test(name) && /model|gguf|safetensors|lora|ollama|huggingface/i.test(p)) return 'model';
  if (ARCHIVE_EXT.test(name)) return 'archive';
  return 'other';
}

/** The issue key in a file or folder name: awai-4240-aosp.ext4 -> AWAI-4240. */
export function issueKeyOf(p: string): string | null {
  const m = path.posix.basename(p).match(/\b(awai|kotoba|jun|gaka)[-_](\d{2,5})\b/i);
  return m ? `${m[1].toUpperCase()}-${m[2]}` : null;
}

/** Worktree id as handan-work.kotoba defines it: host:path relative to ~/github, host "local" for the Mac. */
export function worktreeIdFor(host: string, p: string): string | null {
  const i = p.indexOf('/github/');
  if (i < 0 || !WORKTREE_PATH.test(p)) return null;
  return `${host === 'mac' ? 'local' : host}:${p.slice(i + '/github/'.length)}`;
}

/** Folder id as handan-work.kotoba defines it: host:path relative to the home directory, host "local" for the Mac. */
export function canonicalFolderIdFor(host: string, p: string): string | null {
  const m = p.match(/^\/(?:Users|home)\/[^/]+\/(.+)$|^\/root\/(.+)$/);
  return m ? `${host === 'mac' ? 'local' : host}:${m[1] ?? m[2]}` : null;
}

export function repoFullNameFor(p: string): string | null {
  const m = p.match(REPO_PATH);
  if (!m || m[1] === 'wt' || m[1] === 'workspaces') return null;
  return `${m[1]}/${m[2]}`;
}

// ── Zones (区画) and ship state ──────────────────────────────────────────────

/** handan-work.kotoba ShipState; dead stock is the separate deadStock flag (idle past the zone's maxIdleHours). */
export type ShipState = 'shipped' | 'wip' | 'returned' | 'regenerable' | 'not-applicable' | 'unknown';
/** The layout: every Folder and LargeFile belongs to exactly one zone; what fits none is misplaced inventory.
 *  Zone ids, maxIdleHours (-1: no limit), requiresShip and releasable are the canonical ZONE_RULES of network-awai-apex
 *  ontology/domains/handan-work.kotoba (apex#458, docs/handan-work-osdk/ontology.mts). */
export const ZONES = [
  { zoneId: 'canonical-checkout', pattern: '~/github/<org>/<repo>/**', description: 'canonical checkouts on the default branch', allowedKinds: 'repo,build-output,cache,other', owner: 'agent', maxIdleHours: 48, requiresShip: true, releasable: true },
  { zoneId: 'task-worktree', pattern: '~/github/wt/<agent>/<task>/**', description: 'task worktrees: released once shipped (pushed and merged)', allowedKinds: 'worktree,build-output,cache,other', owner: 'agent', maxIdleHours: 48, requiresShip: true, releasable: true },
  { zoneId: 'workspace', pattern: '~/github/workspaces/<agent>/<task>/**', description: 'task workspaces without a worktree', allowedKinds: 'worktree,repo,build-output,cache,vm-image,other', owner: 'agent', maxIdleHours: 168, requiresShip: true, releasable: true },
  { zoneId: 'evidence', pattern: '**/.agent-output/**', description: 'task evidence: preserved (AGENTS.md)', allowedKinds: 'archive', owner: 'agent', maxIdleHours: -1, requiresShip: true, releasable: false },
  { zoneId: 'cache', pattern: 'package and application caches', description: 'regenerable caches', allowedKinds: 'cache', owner: 'tool', maxIdleHours: 168, requiresShip: false, releasable: true },
  { zoneId: 'build-output', pattern: 'target, node_modules, out, .next, ... outside a checkout', description: 'regenerable build output', allowedKinds: 'build-output', owner: 'tool', maxIdleHours: 48, requiresShip: false, releasable: true },
  { zoneId: 'vm-build-image', pattern: 'VM disks and raw build images', description: 'VM and build images: never an only copy, never in use', allowedKinds: 'vm-image', owner: 'owner', maxIdleHours: 336, requiresShip: false, releasable: true },
  { zoneId: 'model', pattern: 'model weights', description: 'model weights stay (owner)', allowedKinds: 'model', owner: 'owner', maxIdleHours: 720, requiresShip: false, releasable: true },
  { zoneId: 'archive', pattern: 'Yataverse CAS blocks, archives, backups', description: 'content-addressed stores and archives', allowedKinds: 'archive', owner: 'owner', maxIdleHours: -1, requiresShip: false, releasable: false },
  { zoneId: 'agent-state', pattern: '~/.claude, ~/.codex, ~/.orca, ~/.local/state, ...', description: 'agent sessions and settings', allowedKinds: 'user-data', owner: 'agent', maxIdleHours: -1, requiresShip: false, releasable: false },
  { zoneId: 'app-data', pattern: '~/Library/**, ~/.<dotdir>/**, databases', description: 'application data and databases', allowedKinds: 'user-data,other,cache', owner: 'owner', maxIdleHours: -1, requiresShip: false, releasable: false },
  { zoneId: 'personal', pattern: 'Documents, Desktop, Downloads, Photos, Mail, Messages, Keychains, iCloud, browsers', description: 'personal areas: aggregate only, never released by rule', allowedKinds: 'user-data', owner: 'owner', maxIdleHours: -1, requiresShip: false, releasable: false },
  { zoneId: 'system', pattern: '/System, /usr, /opt, /Applications, toolchains', description: 'installed software', allowedKinds: 'system', owner: 'os', maxIdleHours: -1, requiresShip: false, releasable: false },
  { zoneId: 'container', pattern: 'volume roots, homes, ~/github, ~/github/<org>, ~/github/wt/<agent>', description: 'folders that only hold other zones', allowedKinds: 'other', owner: 'os', maxIdleHours: -1, requiresShip: false, releasable: false },
  { zoneId: 'misplaced', pattern: 'anything else', description: 'outside every zone: relocate or release', allowedKinds: '*', owner: 'agent', maxIdleHours: -1, requiresShip: true, releasable: false },
] as const;
export type ZoneId = (typeof ZONES)[number]['zoneId'];

const HOME_ROOT = /^\/(Users|home)\/[^/]+$|^\/root$/;
export function zoneOf(p: string, kind: FolderKind, priv: boolean, depth: number, protectedBy: string | null): ZoneId {
  if (priv) return 'personal';
  if (/\/\.agent-output(\/|$)/.test(p)) return 'evidence';
  if (/\/github\/wt\/[^/]+\/[^/]+(\/|$)/.test(p)) return 'task-worktree';
  if (/\/github\/workspaces\/[^/]+\/[^/]+(\/|$)/.test(p)) return 'workspace';
  if (/\/github\/(?!wt\/|workspaces\/)[^/]+\/[^/]+(\/|$)/.test(p)) return 'canonical-checkout';
  if (/\/github(\/(wt|workspaces)(\/[^/]+)?|\/[^/]+)?$/.test(p)) return 'container';
  if (kind === 'cache') return 'cache';
  if (kind === 'build-output') return 'build-output';
  if (kind === 'vm-image') return 'vm-build-image';
  if (kind === 'model') return 'model';
  if (kind === 'archive') return 'archive';
  if (kind === 'system') return 'system';
  if (kind === 'user-data') return protectedBy === 'agent sessions and settings' ? 'agent-state' : 'app-data';
  if (kind === 'repo' || kind === 'worktree') return 'misplaced';
  if (depth <= 1 || HOME_ROOT.test(p) || /^\/(Volumes|mnt|media)\/[^/]+$/.test(p)) return 'container';
  if (/^\/(Users|home)\/[^/]+\/(Library|\.[^/]+)(\/|$)|^\/root\/\.[^/]+/.test(p)) return 'app-data';
  if (/^\/(var|etc|srv|private|usr|opt|boot|snap|nix|cores|Library)(\/|$)/.test(p)) return 'system';
  return 'misplaced';
}

/** Ship state of a folder: shipped (pushed and merged), wip, regenerable (cache, build output) or not applicable. */
export function shipStateOf(zone: ZoneId, kind: FolderKind, git: { merged: boolean | null; uniqueWip: boolean | null } | null): ShipState {
  if (kind === 'cache' || kind === 'build-output' || zone === 'cache' || zone === 'build-output') return 'regenerable';
  if (zone !== 'task-worktree' && zone !== 'workspace' && zone !== 'canonical-checkout' && zone !== 'misplaced') return 'not-applicable';
  if (!git || git.merged === null) return 'unknown';
  return git.merged && git.uniqueWip === false ? 'shipped' : 'wip';
}

/** Dead stock: idle past the zone's maxIdleHours (-1: never). A shipped item can be dead stock too. */
export function deadStockOf(zone: ZoneId, idleHours: number): boolean {
  const z = ZONES.find((x) => x.zoneId === zone)!;
  return z.maxIdleHours > 0 && idleHours > z.maxIdleHours;
}

// ── Records ──────────────────────────────────────────────────────────────────

const iso = (ms: number) => (ms > 0 ? new Date(ms).toISOString() : null);
const roundGiB = (n: number) => Math.round((n / GiB) * 10) / 10;
type Fact = Record<string, unknown> & { id: string; connectorId: string };
const ATTRS = new Map<string, string[]>(OBJECT_TYPES.map((o) => [o.id, Object.keys(o.attributes)]));
/** A fact of one ObjectType. Every declared property is present (null when unknown), so each shard conforms. */
export const fact = (type: string, id: string, props: Record<string, unknown>): Fact => {
  const out: Fact = { id: `${type}:${id}`, connectorId: `${CONNECTOR}.${type}` };
  for (const k of ATTRS.get(type) ?? []) out[k] = props[k] ?? null;
  return out;
};

export interface DiskConsumerInput { id: string; host: string; volume: string; path: string; kind: string; bytes: number; ageHours: number; score: number; safe: boolean; protectedBy: string | null; merged?: boolean | null; uniqueWip?: boolean | null; decision?: { action: string; rule: string; reason: string } }

export interface BuildContext {
  /** Previous run's Folder sizes by folderId, for growth. */
  prevSizes?: Map<string, number>;
  /** Tanaoroshi consumers (consumers.json) whose host is this host. */
  consumers?: DiskConsumerInput[];
  /** LargeFile rows of every host in this run, for copy detection (name + apparent size). */
  fleetFiles?: { host: string; path: string; apparentBytes: number }[];
  /** Workspace folder paths of every host in this run, for issue -> workspace. */
  fleetWorkspaces?: { host: string; path: string }[];
  /** LAN address -> host id, to attribute nbd exports. */
  ipToHost?: Map<string, string>;
  now?: number;
}

function resolveDisk(device: string, probe: ProbeResult): string | null {
  const parents = new Map<string, string[]>();
  for (const p of probe.partitions) parents.set(p.device, [p.disk]);
  for (const bd of probe.blockDevices) if (bd.backingDevices.length) parents.set(bd.device, bd.backingDevices);
  const disks = new Set(probe.disks.map((x) => x.device));
  const seen = new Set<string>();
  let cur = [device];
  for (let i = 0; i < 8 && cur.length; i++) {
    const next: string[] = [];
    for (const c of cur) {
      if (disks.has(c)) return c;
      if (seen.has(c)) continue;
      seen.add(c);
      if (parents.has(c)) next.push(...parents.get(c)!);
      else {
        // macOS: an APFS volume (disk3s5, disk3s1s1) lives in its container disk3.
        const m = c.match(/^(\/dev\/disk\d+)s\d+/);
        if (m && m[1] !== c) next.push(m[1]);
      }
    }
    cur = next;
  }
  return null;
}

/** The most specific mount holding a path on the same host. */
function mountOf(probe: ProbeResult, p: string) {
  return probe.mounts.filter((m) => m.walked !== false || m.skipReason?.startsWith('TCC'))
    .filter((m) => p === m.mountPoint || p.startsWith(m.mountPoint.replace(/\/$/, '') + '/') || m.mountPoint === '/')
    .sort((a, b) => b.mountPoint.length - a.mountPoint.length)[0] ?? null;
}

/** A display path (Data volume shown as "/") -> its volume id and folder id on this host. */
function locate(probe: ProbeResult, p: string): { volumeId: string; folderId: string } | null {
  const m = mountOf(probe, p);
  if (!m) return null;
  const volumeId = volumeIdFor(probe.host, m.displayRoot);
  return { volumeId, folderId: `${probe.host}:${volumeId}:${p}` };
}

export interface HostRecords { host: string; facts: Fact[]; counts: Record<string, number>; folders: Fact[]; largeFiles: Fact[]; volumes: Fact[]; disks: Fact[]; partitions: Fact[]; blockDevices: Fact[]; decisions: Fact[] }

/** Turn one probe into ontology facts. Pure: the same probe and context give the same facts. */
export function hostRecords(probe: ProbeResult, ctx: BuildContext = {}): HostRecords {
  const host = probe.host, at = probe.scannedAt, now = ctx.now ?? Date.parse(at);
  const disks = probe.disks.map((x) => fact('PhysicalDisk', `${host}:${x.device}`, { diskId: `${host}:${x.device}`, hostId: host, device: x.device, model: x.model, serial: x.serial, transport: x.transport, sizeBytes: x.sizeBytes, internal: x.internal, removable: x.removable, solidState: x.solidState, scannedAt: at }));
  const mountedDevs = new Set(probe.mounts.map((m) => m.device));
  const partitions = probe.partitions.map((x) => fact('Partition', `${host}:${x.device}`, { partitionId: `${host}:${x.device}`, hostId: host, diskId: `${host}:${x.disk}`, device: x.device, sizeBytes: x.sizeBytes, fsType: x.fsType, label: x.label, content: x.content, mounted: mountedDevs.has(x.device) || probe.blockDevices.some((bd) => bd.backingDevices.includes(x.device)), scannedAt: at }));
  const blockDevices = probe.blockDevices.map((bd) => {
    let backingHostId: string | null = null, backingVolumeId: string | null = null, backingFolderId: string | null = null, diskId: string | null = null;
    if (bd.backingFile) {
      const loc = locate(probe, bd.backingFile);
      backingHostId = host;
      if (loc) { backingVolumeId = loc.volumeId; backingFolderId = `${host}:${loc.volumeId}:${path.posix.dirname(bd.backingFile)}`; }
      const m = mountOf(probe, bd.backingFile);
      const dd = m ? resolveDisk(m.device.replace(/\[.*\]$/, ''), probe) : null;
      diskId = dd ? `${host}:${dd}` : null;
    } else if (bd.exportHost) {
      backingHostId = ctx.ipToHost?.get(bd.exportHost) ?? (bd.exportHost === '127.0.0.1' ? host : null);
    } else if (bd.backingDevices.length) {
      const dd = resolveDisk(bd.device, probe);
      diskId = dd ? `${host}:${dd}` : null;
    }
    return fact('BlockDevice', `${host}:${bd.device}`, { blockDeviceId: `${host}:${bd.device}`, hostId: host, device: bd.device, kind: bd.kind, sizeBytes: bd.sizeBytes, readOnly: bd.readOnly, backingFile: bd.backingFile, backingHostId, backingVolumeId, backingFolderId, backingDevices: bd.backingDevices.join(','), exportHost: bd.exportHost, exportPort: bd.exportPort, exportName: bd.exportName, connected: bd.connected, diskId, note: bd.note, scannedAt: at });
  });
  const virtual = new Map(probe.blockDevices.filter((bd) => bd.kind === 'loop' || bd.kind === 'nbd').map((bd) => [bd.device, bd]));

  const volumes: Fact[] = [];
  const volumeDisk = new Map<string, string | null>();
  for (const m of probe.mounts) {
    const volumeId = volumeIdFor(host, m.displayRoot);
    const dev = m.device.replace(/\[.*\]$/, '');
    const isVirtual = virtual.has(dev);
    const dd = isVirtual ? null : resolveDisk(dev, probe);
    const diskId = dd ? `${host}:${dd}` : null;
    volumeDisk.set(volumeId, diskId);
    const scan = probe.volumes.find((v) => v.mountPoint === m.mountPoint);
    const part = probe.partitions.find((p) => p.device === dev);
    volumes.push(fact('DiskVolume', volumeId, { volumeId, hostId: host, host, mount: m.displayRoot, mountPoint: m.mountPoint, device: m.device, fsType: m.fsType, readOnly: m.readOnly, sizeBytes: m.sizeBytes, freeBytes: m.freeBytes, usedBytes: m.usedBytes, sizeGiB: roundGiB(m.sizeBytes), freeGiB: roundGiB(m.freeBytes), walked: m.walked, skipReason: m.skipReason, partitionId: part ? `${host}:${part.device}` : null, diskId, blockDeviceId: isVirtual ? `${host}:${dev}` : null, scannedFolders: scan?.folders.length ?? 0, truncated: scan?.stats.truncated ?? false, fullScan: scan?.stats.full ?? false, scannedAt: at }));
  }

  // Folders, parents first so kinds inherit.
  const consumersByPath = new Map((ctx.consumers ?? []).map((c) => [c.path, c]));
  const folders: Fact[] = [];
  const kindOf = new Map<string, FolderKind>();
  const zoneOfFolder = new Map<string, ZoneId>();
  /** Inside a worktree or checkout, folders take the ship state of their git root. */
  const zoneShip = new Map<string, ShipState>();
  for (const v of probe.volumes) {
    const volumeId = volumeIdFor(host, v.displayRoot);
    const rows = [...v.folders].sort((a, b) => a.depth - b.depth || (a.path < b.path ? -1 : 1));
    for (const r of rows) {
      const folderId = `${host}:${volumeId}:${r.path}`;
      const parent = r.depth === 0 ? null : (path.posix.dirname(r.path) || '/');
      const parentId = parent ? `${host}:${volumeId}:${parent}` : null;
      const c = classifyFolder(r, parentId ? kindOf.get(parentId) ?? null : null);
      kindOf.set(folderId, c.kind);
      const prev = ctx.prevSizes?.get(folderId);
      const consumer = consumersByPath.get(r.path);
      const zone = zoneOf(r.path, c.kind, r.private || r.tccRestricted, r.depth, c.protectedBy);
      zoneOfFolder.set(folderId, zone);
      const idleDays = Math.max(0, (now - r.newestMtimeMs) / 864e5);
      const git = consumer && (consumer.kind === 'worktree' || consumer.merged !== undefined) ? { merged: consumer.merged ?? null, uniqueWip: consumer.uniqueWip ?? null } : null;
      const shipState = shipStateOf(zone, c.kind, c.kind === 'worktree' || c.kind === 'repo' ? git : null);
      folders.push(fact('Folder', folderId, {
        folderId, host, volumeId, diskId: volumeDisk.get(volumeId) ?? null, path: r.path, name: r.depth === 0 ? r.path : path.posix.basename(r.path), parent, parentId,
        depth: r.depth, sizeBytes: r.sizeBytes, apparentBytes: r.apparentBytes, fileCount: r.fileCount, dirCount: r.dirCount,
        mtime: iso(r.mtimeMs), atime: iso(r.atimeMs), newestMtime: iso(r.newestMtimeMs), ownerUid: r.uid,
        kind: c.kind, regenerable: c.regenerable, protected: c.protectedBy !== null, protectedBy: c.protectedBy, private: r.private, tccRestricted: r.tccRestricted, denied: r.denied,
        repoFullName: c.kind === 'repo' ? repoFullNameFor(r.path) : null, worktreeId: c.kind === 'worktree' ? worktreeIdFor(host, r.path) : null,
        consumerId: consumer ? consumer.id : `${host}:${r.path}`, zoneId: zone,
        shipState: c.kind === 'worktree' || c.kind === 'repo' || shipState === 'regenerable' ? shipState : (zoneShip.get(parentId ?? '') ?? shipState),
        deadStock: deadStockOf(zone, idleDays * 24), owner: ZONES.find((z) => z.zoneId === zone)!.owner, idleHours: Math.round(idleDays * 24), sizeMib: Math.round((r.sizeBytes / MiB) * 10) / 10,
        holdingGiBDays: Math.round((r.sizeBytes / GiB) * idleDays * 10) / 10, canonicalFolderId: canonicalFolderIdFor(host, r.path),
        prevSizeBytes: prev, growthBytes: prev === undefined ? null : r.sizeBytes - prev, scannedAt: at,
      }));
      const own = folders[folders.length - 1].shipState as ShipState;
      if (c.kind === 'worktree' || c.kind === 'repo' || zoneShip.has(parentId ?? '')) zoneShip.set(folderId, own);
    }
  }

  // Large files: images and archives, with in-use, copy and workspace evidence.
  const inUseBy = new Map<string, string>();
  for (const bd of probe.blockDevices) if (bd.backingFile) inUseBy.set(bd.backingFile, `${bd.kind} ${bd.device}`);
  const largeFiles: Fact[] = [];
  const decisions: Fact[] = [];
  for (const v of probe.volumes) {
    const volumeId = volumeIdFor(host, v.displayRoot);
    for (const f of v.largeFiles) {
      const name = path.posix.basename(f.path);
      const fileId = `${host}:${volumeId}:${f.path}`;
      const kind = classifyFile(f.path);
      const issue = issueKeyOf(f.path);
      const copies = (ctx.fleetFiles ?? []).filter((o) => !(o.host === host && o.path === f.path) && path.posix.basename(o.path) === name && o.apparentBytes === f.apparentBytes);
      const ws = issue ? (ctx.fleetWorkspaces ?? []).filter((w) => path.posix.basename(w.path).toLowerCase().startsWith(issue.toLowerCase())) : [];
      const inUse = f.openBy > 0 || inUseBy.has(f.path) || inUseBy.has(physicalPath(probe, f.path));
      const by = inUseBy.get(f.path) ?? inUseBy.get(physicalPath(probe, f.path)) ?? (f.openBy > 0 ? `${f.openBy} open handle(s)` : null);
      const parentFolder = `${host}:${volumeId}:${path.posix.dirname(f.path)}`;
      const pz = zoneOfFolder.get(parentFolder);
      const fzone: ZoneId = kind === 'vm-image' || kind === 'build-image' ? (pz === 'evidence' ? 'evidence' : 'vm-build-image') : kind === 'archive' ? (pz ?? 'archive') : kind === 'model' ? 'model' : (pz ?? 'misplaced');
      largeFiles.push(fact('LargeFile', fileId, { fileId, host, volumeId, diskId: volumeDisk.get(volumeId) ?? null, folderId: parentFolder, zoneId: fzone, path: f.path, name, sizeBytes: f.sizeBytes, apparentBytes: f.apparentBytes, mtime: iso(f.mtimeMs), atime: iso(f.atimeMs), ownerUid: f.uid, kind, issue, workspace: ws.map((w) => `${w.host}:${w.path}`).join(',') || null, inUse, inUseBy: by, receipt: f.receipt, copiesElsewhere: copies.length, copyLocations: copies.map((o) => `${o.host}:${o.path}`).join(',') || null, consumerId: `${host}:${f.path}`, scannedAt: at }));
      if (kind === 'vm-image' || kind === 'build-image' || kind === 'archive') {
        // One copy of each group of identical files is the keeper (smallest host:path), so releasing every
        // "copy elsewhere" can never remove the last one.
        const self = `${host}:${f.path}`;
        const keeper = copies.length > 0 && copies.every((o) => self < `${o.host}:${o.path}`);
        const dec = decideImage({ inUse, copies: copies.length, receipt: f.receipt, idleHours: (now - f.mtimeMs) / 3.6e6, workspaces: ws.length, issue, keeper });
        decisions.push(fact('Decision', `LargeFile:${fileId}`, { decisionId: `LargeFile:${fileId}`, subjectType: 'LargeFile', subjectId: fileId, host, diskId: volumeDisk.get(volumeId) ?? null, path: f.path, kind, bytes: f.sizeBytes, ...dec, decidedAt: at }));
      }
    }
  }

  // Folder decisions: maximal regenerable build output and caches of 1 GiB or more, and protected tops.
  const byId = new Map(folders.map((f) => [f.id.slice('Folder:'.length), f]));
  for (const f of folders) {
    const size = f.sizeBytes as number;
    if (size < GiB) continue;
    const parent = f.parentId ? byId.get(f.parentId as string) : null;
    const k = f.kind as FolderKind;
    if (k === 'cache' || k === 'build-output') {
      if (parent && (parent.kind === k)) continue;
      const dec = decideFolder(f.path as string, k, size, (now - Date.parse((f.newestMtime as string) ?? at)) / 3.6e6, volumeFreeGiB(probe, f.volumeId as string));
      decisions.push(fact('Decision', `Folder:${f.folderId}`, { decisionId: `Folder:${f.folderId}`, subjectType: 'Folder', subjectId: f.folderId, host, diskId: f.diskId, path: f.path, kind: k, bytes: size, ...dec, decidedAt: at }));
    }
  }

  for (const f of folders) {
    const size = f.sizeBytes as number, k = f.kind as FolderKind, z = f.zoneId as ZoneId, st = f.shipState as ShipState, idleD = Math.round((f.idleHours as number) / 24);
    const parent = f.parentId ? byId.get(f.parentId as string) : null;
    const mk = (action: string, rule: string, reason: string) => decisions.push(fact('Decision', `Folder:${f.folderId}`, { decisionId: `Folder:${f.folderId}`, subjectType: 'Folder', subjectId: f.folderId, host, diskId: f.diskId, path: f.path, kind: k, bytes: size, action, rule, reason, rebuild: 'none', decidedAt: at }));
    if (z === 'misplaced' && size >= GiB && parent?.zoneId !== 'misplaced') mk('relocate', 'outside-zone', `${k} folder outside every zone (${roundGiB(size)} GiB): move it into its zone or release it`);
    if ((k === 'worktree' || k === 'repo') && (z === 'task-worktree' || z === 'workspace')) {
      if (st === 'shipped') mk((f.idleHours as number) >= 48 ? 'release' : 'keep', (f.idleHours as number) >= 48 ? 'shipped-idle' : 'recent', `pushed and merged, idle ${idleD} d`);
      else if (st === 'wip' && f.deadStock) mk('escalate', 'dead-stock-wip', `unshipped work idle ${idleD} d, past the zone's max idle time`);
      else if (st === 'wip') mk('ship', 'wip-inventory', 'unpushed or unmerged work: push to a branch or draft PR before release');
    }
  }
  const facts = [...ZONES.map((z) => fact('Zone', z.zoneId, { ...z })), ...disks, ...partitions, ...blockDevices, ...volumes, ...folders, ...largeFiles, ...decisions];
  // Worktrees and repositories seen on this host.
  for (const f of folders) {
    if (f.worktreeId) facts.push(fact('Worktree', f.worktreeId as string, { worktreeId: f.worktreeId, host: host === 'mac' ? 'local' : host, path: f.path, folderId: f.folderId, sizeBytes: f.sizeBytes, lastUsedAt: f.newestMtime, scannedAt: at }));
  }
  for (const c of ctx.consumers ?? []) {
    facts.push(fact('DiskConsumer', c.id, { consumerId: c.id, host: c.host, volumeId: c.volume, path: c.path, kind: c.kind, bytes: c.bytes, ageHours: c.ageHours, score: c.score, safe: c.safe, protectedBy: c.protectedBy, decision: c.decision?.action, decisionRule: c.decision?.rule, decisionReason: c.decision?.reason, source: 'tanaoroshi', snapshotAt: null }));
  }
  // Disk images are disk consumers too (kind vm-image / build-image), unless Tanaoroshi already lists the path.
  const listed = new Set((ctx.consumers ?? []).map((c) => c.id));
  for (const lf of largeFiles) {
    const k = lf.kind as string;
    if ((k !== 'vm-image' && k !== 'build-image') || listed.has(lf.consumerId as string)) continue;
    const dec = decisions.find((x) => x.subjectId === lf.fileId);
    facts.push(fact('DiskConsumer', lf.consumerId as string, { consumerId: lf.consumerId, host, volumeId: lf.volumeId, path: lf.path, kind: k, bytes: lf.sizeBytes, ageHours: Math.max(0, Math.round((now - Date.parse(lf.mtime as string)) / 3.6e6)), score: 0, safe: false, protectedBy: lf.inUse ? 'in use' : null, decision: dec?.action, decisionRule: dec?.rule, decisionReason: dec?.reason, source: 'fleet-fs', snapshotAt: at }));
  }
  const reachable = probe.volumes.length > 0 || probe.mounts.length > 0;
  facts.unshift(fact('Host', host, { hostId: host, platform: probe.platform, reachable, scannedAt: at, folderRows: folders.length, error: probe.errors.join('; ') || null }));
  const counts: Record<string, number> = {};
  for (const f of facts) { const ty = f.id.slice(0, f.id.indexOf(':')); counts[ty] = (counts[ty] ?? 0) + 1; }
  return { host, facts, counts, folders, largeFiles, volumes, disks, partitions, blockDevices, decisions };
}

/** The mount-point path of a display path (macOS shows the Data volume as "/"). */
function physicalPath(probe: ProbeResult, p: string): string {
  return probe.platform === 'darwin' && !p.startsWith('/Volumes/') ? '/System/Volumes/Data' + p : p;
}

function volumeFreeGiB(probe: ProbeResult, volumeId: string): number | null {
  const m = probe.mounts.find((x) => volumeIdFor(probe.host, x.displayRoot) === volumeId);
  return m ? roundGiB(m.freeBytes) : null;
}

/** Hours since last use each rebuild cost needs before removal (Tanaoroshi MIN_IDLE_HOURS). */
export const MIN_IDLE_HOURS = { low: 24, medium: 72, high: 14 * 24 } as const;
export const TARGET_FREE_GIB = 100;
const BUILD_LEAF = /\/(out|target|node_modules|\.next|\.wrangler|dist|\.turbo)$/;
const CACHE_LEAF = /(\/Library\/Caches\/[^/]+|\/DerivedData)$/;

/** Rule for regenerable folders, closed on missing data. Recording only: nothing is removed here. */
export function decideFolder(p: string, kind: 'cache' | 'build-output', bytes: number, idleHours: number, volumeFreeGiB: number | null) {
  const keep = (rule: string, reason: string, rebuild = 'none') => ({ action: 'keep', rule, reason, rebuild });
  const leaf = kind === 'build-output' ? BUILD_LEAF.test(p) : CACHE_LEAF.test(p);
  if (!leaf) return keep('no-rule', 'not a folder the rule may take');
  if (!Number.isFinite(idleHours)) return keep('missing-data', 'age unknown');
  const rebuild = kind === 'cache' ? 'low' : bytes >= 10 * GiB ? 'high' : 'medium';
  const need = MIN_IDLE_HOURS[rebuild as keyof typeof MIN_IDLE_HOURS];
  if (idleHours < need) return keep('recent', `idle ${Math.round(idleHours)} h, ${rebuild} rebuild cost needs ${need}`, rebuild);
  if (rebuild === 'high') {
    if (volumeFreeGiB === null) return keep('missing-data', 'volume free space unknown', rebuild);
    if (volumeFreeGiB >= TARGET_FREE_GIB) return keep('target-met', `volume has ${volumeFreeGiB} GiB free, target ${TARGET_FREE_GIB}`, rebuild);
  }
  return { action: 'release', rule: `regenerable-${rebuild}`, reason: `${kind}, idle ${Math.round(idleHours / 24)} d, ${roundGiB(bytes)} GiB, rebuild ${rebuild}`, rebuild };
}

/** Rule for disk images and archives: never an only copy, never anything in use. */
export function decideImage(x: { inUse: boolean; copies: number; receipt: boolean; idleHours: number; workspaces: number; issue: string | null; keeper?: boolean }) {
  const idleDays = Math.round(x.idleHours / 24);
  const ws = x.issue ? (x.workspaces ? `workspace for ${x.issue} present` : `no workspace for ${x.issue}`) : 'no issue key';
  if (x.inUse) return { action: 'keep', rule: 'in-use', reason: `open or attached as a block device; ${ws}`, rebuild: 'none' };
  if (!Number.isFinite(x.idleHours)) return { action: 'keep', rule: 'missing-data', reason: 'age unknown', rebuild: 'none' };
  if (x.idleHours < 14 * 24) return { action: 'keep', rule: 'recent', reason: `modified ${idleDays} d ago, under 14 d; ${ws}`, rebuild: 'none' };
  if (x.copies > 0 && x.keeper) return { action: 'keep', rule: 'keeper-copy', reason: `kept as the one copy of ${x.copies + 1} identical files, idle ${idleDays} d; ${ws}`, rebuild: 'none' };
  if (x.copies > 0) return { action: 'release', rule: 'copy-elsewhere-idle', reason: `same name and size on ${x.copies} other location(s), idle ${idleDays} d; ${ws}`, rebuild: 'none' };
  if (x.receipt) return { action: 'escalate', rule: 'receipt-only', reason: `a receipt sits next to it, idle ${idleDays} d: verify the published copy reads back before removal; ${ws}`, rebuild: 'none' };
  return { action: 'keep', rule: 'only-copy', reason: `no other copy found, idle ${idleDays} d; ${ws}`, rebuild: 'none' };
}

// ── Evaluation per physical disk ─────────────────────────────────────────────

/** One DiskEvaluation per physical disk: capacity, used, free, reclaimable by rule, protected, unknown, top consumers. */
export function evaluateDisks(all: HostRecords[], at: string): Fact[] {
  const out: Fact[] = [];
  for (const hr of all) {
    for (const disk of hr.disks) {
      const diskId = disk.diskId as string;
      const vols = hr.volumes.filter((v) => v.diskId === diskId);
      // APFS volumes share their container's free space: count each container once.
      const groups = new Map<string, { size: number; free: number }>();
      for (const v of vols) {
        const key = String(v.device).replace(/^(\/dev\/disk\d+)s\d+.*$/, '$1');
        const g = groups.get(key);
        if (!g) groups.set(key, { size: v.sizeBytes as number, free: v.freeBytes as number });
      }
      let used = 0, free = 0;
      for (const g of groups.values()) { used += Math.max(0, g.size - g.free); free += g.free; }
      const parts = hr.partitions.filter((p) => p.diskId === diskId);
      const unmounted = parts.filter((p) => !p.mounted && !/EFI|Apple_Boot|ISC|Recovery|BIOS/i.test(String(p.content ?? '') + String(p.label ?? '')) && (p.sizeBytes as number) > GiB);
      const unmountedBytes = unmounted.reduce((a, p) => a + (p.sizeBytes as number), 0);
      const partitioned = parts.reduce((a, p) => a + (p.sizeBytes as number), 0);
      if (!vols.length && !parts.length) free = disk.sizeBytes as number; // a disk with no partition table: all free
      else if (partitioned < (disk.sizeBytes as number) - GiB && !vols.length) free += (disk.sizeBytes as number) - partitioned;
      const volIds = new Set(vols.map((v) => v.volumeId as string));
      const folders = hr.folders.filter((f) => volIds.has(f.volumeId as string));
      const roots = folders.filter((f) => f.depth === 0);
      const walked = roots.filter((f) => !f.tccRestricted).reduce((a, f) => a + (f.sizeBytes as number), 0);
      const tcc = roots.filter((f) => f.tccRestricted).reduce((a, f) => a + (f.sizeBytes as number), 0);
      const fid = new Map(folders.map((f) => [f.folderId as string, f]));
      const maximal = (pred: (f: Fact) => boolean) => folders.filter((f) => {
        if (!pred(f)) return false;
        for (let p = f.parentId as string | null; p; p = (fid.get(p)?.parentId as string | null) ?? null) { const pf = fid.get(p); if (pf && pred(pf)) return false; }
        return true;
      });
      const protectedBytes = maximal((f) => f.protected === true && !f.tccRestricted).reduce((a, f) => a + (f.sizeBytes as number), 0);
      const decs = hr.decisions.filter((x) => x.diskId === diskId && x.action === 'release');
      const candFolders = decs.filter((x) => x.subjectType === 'Folder').map((x) => x.path as string);
      const reclaimable = decs.filter((x) => x.subjectType === 'Folder' || !candFolders.some((p) => String(x.path).startsWith(p + '/'))).reduce((a, x) => a + (x.bytes as number), 0);
      const unknown = Math.max(0, used - walked) + unmountedBytes;
      const kept = Math.max(0, used - reclaimable - protectedBytes - Math.max(0, used - walked));
      const leafy = folders.filter((f) => (f.depth as number) >= 1 && !folders.some((c) => c.parentId === f.folderId && (c.sizeBytes as number) >= 0.5 * (f.sizeBytes as number)));
      const files = hr.largeFiles.filter((f) => f.diskId === diskId);
      const top = [...leafy.map((f) => ({ p: f.path as string, n: f.sizeBytes as number, k: f.kind as string })), ...files.map((f) => ({ p: f.path as string, n: f.sizeBytes as number, k: f.kind as string }))]
        .sort((a, b) => b.n - a.n).filter((x, i, xs) => !xs.slice(0, i).some((y) => y.p === x.p)).slice(0, 8)
        .map((x) => `${x.p} (${x.k}, ${roundGiB(x.n)} GiB)`).join('; ');
      const capacity = disk.sizeBytes as number;
      const evaluationId = `${diskId}@${at}`;
      out.push(fact('DiskEvaluation', diskId, { evaluationId, diskId, hostId: hr.host, model: disk.model, transport: disk.transport, capacityBytes: capacity, usedBytes: used, freeBytes: free, reclaimableBytes: reclaimable, protectedBytes, keptBytes: kept, unknownBytes: unknown + tcc * 0, capacityGiB: roundGiB(capacity), usedGiB: roundGiB(used), freeGiB: roundGiB(free), reclaimableGiB: roundGiB(reclaimable), protectedGiB: roundGiB(protectedBytes), unknownGiB: roundGiB(unknown), volumes: [...volIds].join(',') + (unmounted.length ? ` (+${unmounted.length} unmounted partition(s), ${roundGiB(unmountedBytes)} GiB)` : ''), topConsumers: top || null, evaluatedAt: at }));
    }
  }
  return out;
}

// ── Snapshot shards, CAS store and manifest ──────────────────────────────────

const objectTypesSpec = () => OBJECT_TYPES.map((o) => ({ id: o.id, name: o.name, key: [...o.key], titleProperty: o.titleProperty, attributes: { ...o.attributes } }));
const connectorsSpec = () => OBJECT_TYPES.map((o) => ({ id: `${CONNECTOR}.${o.id}`, name: `Fleet FS ${o.name}`, objectType: o.id, status: 'implemented' }));

/** Pin facts as one ontology snapshot; return its CARv2 bytes (0x0401 index) and basis CID. */
export function buildShard(id: string, facts: Fact[]): { basisCid: string; car: Uint8Array; facts: number } {
  const snap = buildOntologySnapshot({ id, includeDefaults: false, objectTypes: objectTypesSpec(), connectors: connectorsSpec(), facts }, { limits: FOUNDRY_SNAPSHOT_LIMITS });
  const v1 = parseCar(snap.carBytes, { maxBlocks: 100_000 });
  const packed = packCarV2(v1.roots, v1.blocks);
  return { basisCid: snap.basisCid, car: packed.archiveBytes, facts: facts.length };
}

export function shardFacts(facts: Fact[], max = MAX_FACTS_PER_SHARD): Fact[][] {
  const out: Fact[][] = [];
  for (let i = 0; i < facts.length; i += max) out.push(facts.slice(i, i + max));
  return out.length ? out : [[]];
}

export interface ShardRef { host: string; basisCid: string; facts: number; counts: Record<string, number> }
export interface Manifest { schema: string; at: string; prev: string | null; hosts: { host: string; reachable: boolean; scannedAt: string | null; error: string | null }[]; shards: ShardRef[]; evaluation: string | null }

export function defaultCasDir(): string {
  return process.env.YATAVERSE_FLEET_FS_DIR ?? path.join(os.homedir(), '.local/share/yataverse/fleet-fs');
}

/** DAG-CBOR maps decode as Map; the manifest is plain JSON-shaped data. */
function plain(v: unknown): unknown {
  if (v instanceof Map) return Object.fromEntries([...v].map(([k, x]) => [k, plain(x)]));
  if (Array.isArray(v)) return v.map(plain);
  if (typeof v === 'bigint') return Number(v);
  return v;
}

export class FleetFsStore {
  readonly dir: string;
  constructor(dir: string) { this.dir = dir; }
  carPath(cid: string) { return path.join(this.dir, 'cars', `${cid}.car`); }
  putCar(cid: string, bytes: Uint8Array) {
    fs.mkdirSync(path.join(this.dir, 'cars'), { recursive: true, mode: 0o700 });
    const p = this.carPath(cid);
    if (!fs.existsSync(p)) { fs.writeFileSync(p + '.tmp', bytes, { mode: 0o600 }); fs.renameSync(p + '.tmp', p); }
  }
  /** Read a shard and verify it: every block against its CID, and the snapshot against the expected basis. */
  loadShard(cid: string) {
    const bytes = fs.readFileSync(this.carPath(cid));
    return verifyOntologySnapshot(new Uint8Array(bytes), { limits: FOUNDRY_SNAPSHOT_LIMITS, expectedBasisCid: cid });
  }
  putManifest(m: Manifest): string {
    const bytes = encodeDagCbor(m);
    const cid = cidFor(bytes, CODEC_DAG_CBOR);
    fs.mkdirSync(path.join(this.dir, 'blocks'), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(this.dir, 'blocks', cid), bytes, { mode: 0o600 });
    fs.writeFileSync(path.join(this.dir, 'HEAD.tmp'), cid + '\n', { mode: 0o600 });
    fs.renameSync(path.join(this.dir, 'HEAD.tmp'), path.join(this.dir, 'HEAD'));
    return cid;
  }
  getManifest(cid: string): Manifest {
    const bytes = new Uint8Array(fs.readFileSync(path.join(this.dir, 'blocks', cid)));
    verifyBlock(cid, bytes);
    return plain(decodeDagCbor(bytes).value) as Manifest;
  }
  head(): string | null {
    try { return fs.readFileSync(path.join(this.dir, 'HEAD'), 'utf8').trim() || null; } catch { return null; }
  }
  /** Keep the last `keep` manifests and one a day for `days` days; remove CARs no kept manifest names. */
  gc(keep = 6, days = 7): { manifests: number; removedCars: number } {
    const chain: { cid: string; m: Manifest }[] = [];
    for (let c = this.head(); c && chain.length < 10_000;) { let m: Manifest; try { m = this.getManifest(c); } catch { break; } chain.push({ cid: c, m }); c = m.prev; }
    const kept = new Set<string>(), daysSeen = new Set<string>();
    chain.forEach((x, i) => {
      const day = x.m.at.slice(0, 10);
      const recentDay = Date.now() - Date.parse(x.m.at) < days * 864e5;
      if (i < keep || (recentDay && !daysSeen.has(day))) kept.add(x.cid);
      daysSeen.add(day);
    });
    const live = new Set<string>();
    for (const x of chain) if (kept.has(x.cid)) for (const s of x.m.shards) live.add(s.basisCid);
    let removed = 0;
    const carsDir = path.join(this.dir, 'cars');
    for (const f of fs.existsSync(carsDir) ? fs.readdirSync(carsDir) : []) {
      if (f.endsWith('.car') && !live.has(f.slice(0, -4))) { fs.rmSync(path.join(carsDir, f)); removed += 1; }
    }
    return { manifests: kept.size, removedCars: removed };
  }
}

// ── Federated SQL over the pinned shards ─────────────────────────────────────

const FLEET_TABLES = new Set(OBJECT_TYPES.map((o) => o.id.toLowerCase()));

/** Verify every shard of a manifest and expose their union as one SQL snapshot pinned to the manifest CID. */
export function openFleet(store: FleetFsStore, manifestCid: string | null = store.head(), opts: { hosts?: string[] } = {}) {
  if (!manifestCid) throw new Error('fleet-fs: no manifest yet (run collect first)');
  const manifest = store.getManifest(manifestCid);
  const shards = manifest.shards.filter((s) => !opts.hosts || opts.hosts.includes(s.host) || s.host === '*');
  const snaps = shards.map((s) => store.loadShard(s.basisCid));
  if (!snaps.length) throw new Error('fleet-fs: manifest has no shards');
  const tables = new Map();
  for (const name of FLEET_TABLES) {
    const parts = snaps.map((x) => x.tables.get(name)).filter(Boolean);
    if (!parts.length) continue;
    const rows = parts.flatMap((p) => p.rows);
    const tpl = parts[0];
    const merged = Object.defineProperties({}, Object.getOwnPropertyDescriptors(tpl));
    const pkIndex = new Map();
    for (const r of rows) pkIndex.set(String(r.id), r);
    const columnMap = new Map(tpl.columnMap);
    const columnTypes = new Map(tpl.columnTypes);
    for (const p of parts.slice(1)) {
      for (const [k, v] of p.columnMap ?? []) if (!columnMap.has(k)) columnMap.set(k, v);
      for (const [k, v] of p.columnTypes ?? []) if (!columnTypes.has(k)) columnTypes.set(k, v);
    }
    Object.defineProperty(merged, 'rows', { value: rows, writable: true, enumerable: true, configurable: true });
    Object.defineProperty(merged, 'pkIndex', { value: pkIndex, writable: true, enumerable: true, configurable: true });
    Object.defineProperty(merged, 'columnMap', { value: columnMap, writable: true, enumerable: true, configurable: true });
    Object.defineProperty(merged, 'columnTypes', { value: columnTypes, writable: true, enumerable: true, configurable: true });
    tables.set(name, merged);
  }
  const fleet = withOntologySqlTables(snaps[0], tables);
  Object.defineProperty(fleet, 'basisCid', { value: manifestCid, enumerable: true, configurable: true });
  return { manifest, manifestCid, snapshot: fleet, shards: shards.length };
}

export function fleetSql(store: FleetFsStore, sql: string, opts: { manifestCid?: string | null; hosts?: string[]; maxRows?: number; fleet?: ReturnType<typeof openFleet> } = {}) {
  const f = opts.fleet ?? openFleet(store, opts.manifestCid ?? store.head(), { hosts: opts.hosts });
  const res = executeSql(f.snapshot, sql, { hardLimits: SQL_HARD_LIMITS, limits: { maxScanRows: SQL_HARD_LIMITS.maxScanRows, maxResultRows: opts.maxRows ?? 10_000, timeoutMs: SQL_HARD_LIMITS.timeoutMs } });
  return { ...res, manifestCid: f.manifestCid, shards: f.shards };
}

// ── Diff between two manifests ───────────────────────────────────────────────

export function folderSizes(store: FleetFsStore, manifestCid: string, hosts?: string[]): Map<string, number> {
  const m = store.getManifest(manifestCid);
  const out = new Map<string, number>();
  for (const s of m.shards) {
    if (hosts && !hosts.includes(s.host)) continue;
    if (!s.counts.Folder) continue;
    const snap = store.loadShard(s.basisCid);
    for (const r of snap.tables.get('folder')?.rows ?? []) out.set(String(r.folderId), Number(r.sizeBytes));
  }
  return out;
}

export function diffSizes(prev: Map<string, number>, next: Map<string, number>, top = 20) {
  const rows: { folderId: string; prevBytes: number | null; bytes: number | null; growthBytes: number }[] = [];
  for (const [id, n] of next) { const p = prev.get(id); rows.push({ folderId: id, prevBytes: p ?? null, bytes: n, growthBytes: n - (p ?? 0) }); }
  for (const [id, p] of prev) if (!next.has(id)) rows.push({ folderId: id, prevBytes: p, bytes: null, growthBytes: -p });
  rows.sort((a, b) => Math.abs(b.growthBytes) - Math.abs(a.growthBytes));
  const grew = rows.filter((r) => r.growthBytes > 0).slice(0, top), shrank = rows.filter((r) => r.growthBytes < 0).slice(0, top);
  return { grew, shrank, compared: rows.length };
}

/** Read Tanaoroshi's consumer snapshot (Bot item 1187), if present. */
export function readTanaoroshiConsumers(file = path.join(process.env.TANAOROSHI_HOME ?? path.join(os.homedir(), 'Library/Application Support/network.itonami.tanaoroshi'), 'supervisor', 'consumers.json')): { at: string | null; consumers: DiskConsumerInput[] } {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { at: j.at ?? null, consumers: Array.isArray(j.consumers) ? j.consumers : [] };
  } catch {
    return { at: null, consumers: [] };
  }
}
