// Fleet filesystem probe (codex:fleet-fs-ontology-sql, Bot item 1198).
//
// Runs on one node, locally or over SSH (the orchestrator strips the types and sends this file on
// standard input). Read-only: it lists disks, partitions, loop/nbd block devices and mounts, then walks
// folders. It never opens a file: sizes, timestamps, owners and names come from lstat and readdir only.
//
// Imports Node built-ins only, so the remote side needs nothing but `node`.
//
// Privacy: personal areas (Documents, Desktop, Downloads, Pictures/Photos, Mail, Messages, Keychains,
// iCloud Drive, browser profiles, credential folders) are summed but never listed: one aggregate row with
// the total and no child names, and nothing about them goes into the incremental cache.
// TCC: paths in `tccDeny` (jacob's /Volumes/261201) are never walked; only the mount's statfs is read.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

export const PROBE_SCHEMA = 'yataverse.fleet-fs.probe/v1';
const MiB = 1024 * 1024;

export interface ProbeOptions {
  host: string;
  /** Emit every folder at this depth or above (the volume root is depth 0). */
  maxDepth: number;
  /** Emit every folder at least this large, at any depth. */
  minBytes: number;
  /** Emit each file at least this large as a LargeFile row (disk images, archives, models). */
  largeFileBytes: number;
  /** Rescan every directory (ignoring the mtime cache) when the last full scan is older than this. */
  fullEveryHours: number;
  /** Incremental cache directory on this node, or null for no cache. */
  cacheDir: string | null;
  /** Stop walking (and mark the volume truncated) after this many milliseconds. */
  deadlineMs: number;
  /** Mount points never walked (statfs only), e.g. TCC-protected volumes. */
  tccDeny: string[];
  /** Walk only these mount points (display form), when given. */
  onlyMounts?: string[];
  now?: number;
  /** Start of the whole probe: the deadline covers every volume together. */
  startedAt?: number;
  volumeDeadlineAt?: number;
}

export interface DiskRow { device: string; model: string | null; serial: string | null; transport: string | null; sizeBytes: number; removable: boolean | null; solidState: boolean | null; internal: boolean | null }
export interface PartitionRow { device: string; disk: string; sizeBytes: number; fsType: string | null; label: string | null; content: string | null }
export interface BlockDeviceRow { device: string; kind: 'loop' | 'nbd' | 'lvm' | 'apfs-container'; sizeBytes: number; readOnly: boolean | null; backingFile: string | null; backingDevices: string[]; exportHost: string | null; exportPort: number | null; exportName: string | null; clientPid: number | null; connected: boolean | null; note: string | null }
export interface MountRow { device: string; mountPoint: string; displayRoot: string; fsType: string; readOnly: boolean; sizeBytes: number; freeBytes: number; usedBytes: number; walked: boolean; skipReason: string | null }
export interface FolderRow { path: string; depth: number; sizeBytes: number; apparentBytes: number; fileCount: number; dirCount: number; mtimeMs: number; atimeMs: number; newestMtimeMs: number; uid: number; git: 'repo' | 'worktree' | null; private: boolean; denied: number; tccRestricted: boolean }
export interface LargeFileRow { path: string; sizeBytes: number; apparentBytes: number; mtimeMs: number; atimeMs: number; uid: number; nlink: number; receipt: boolean; openBy: number }
export interface VolumeScan { mountPoint: string; displayRoot: string; folders: FolderRow[]; largeFiles: LargeFileRow[]; stats: { dirs: number; files: number; cachedDirs: number; denied: number; ms: number; full: boolean; truncated: boolean } }
export interface ProbeResult { schema: string; host: string; platform: string; scannedAt: string; disks: DiskRow[]; partitions: PartitionRow[]; blockDevices: BlockDeviceRow[]; mounts: MountRow[]; volumes: VolumeScan[]; errors: string[] }

/** Personal areas, relative to a home folder: one aggregate row, no child names. */
export const PRIVATE_HOME_PATHS = [
  'Documents', 'Desktop', 'Downloads', 'Pictures', 'Movies', 'Music',
  'Library/Mail', 'Library/Messages', 'Library/Keychains', 'Library/Mobile Documents', 'Library/Photos',
  'Library/Safari', 'Library/Cookies', 'Library/Containers/com.apple.Safari', 'Library/Containers/com.apple.mail',
  'Library/Group Containers/group.com.apple.notes', 'Library/Application Support/Google/Chrome',
  'Library/Application Support/Firefox', 'Library/Application Support/BraveSoftware', 'Library/Application Support/Microsoft Edge',
  'Library/Application Support/Arc', 'Library/CloudStorage', 'iCloud Drive (Archive)',
  '.ssh', '.gnupg', '.aws', '.config/gh', '.config/google-chrome', '.config/chromium', '.mozilla', '.password-store', '.docker/config.json',
];
const HOME_PARENTS = ['/Users', '/home'];
/**
 * FileProvider-backed private roots (Google Drive, iCloud). An lstat inside them can block
 * uninterruptibly on the provider daemon, so they are recorded as one unmeasured aggregate row
 * (denied = 1) and never descended into.
 */
const FILE_PROVIDER_PATHS = ['Library/CloudStorage', 'Library/Mobile Documents', 'iCloud Drive (Archive)'];

function isFileProviderRoot(displayPath: string): boolean {
  for (const parent of HOME_PARENTS) {
    if (!displayPath.startsWith(parent + '/')) continue;
    const rest = displayPath.slice(parent.length + 1);
    const slash = rest.indexOf('/');
    if (slash >= 0 && FILE_PROVIDER_PATHS.includes(rest.slice(slash + 1))) return true;
  }
  return false;
}

/** Directory names never walked: per-volume system bookkeeping that the user cannot read. */
const SKIP_NAMES = new Set(['.Spotlight-V100', '.fseventsd', '.DocumentRevisions-V100', '.Trashes', '.TemporaryItems', '.MobileBackups', 'lost+found']);
/** Linux pseudo filesystems and worker slots: never walked. */
const SKIP_LINUX_ROOTS = ['/proc', '/sys', '/dev', '/run', '/dev/shm', '/tmp/.X11-unix'];
const REAL_FS = new Set(['ext2', 'ext3', 'ext4', 'xfs', 'btrfs', 'vfat', 'exfat', 'ntfs', 'ntfs3', 'f2fs', 'zfs', 'fuseblk', 'apfs', 'hfs', 'msdos']);
const SECRETISH = /(pass(word)?|secret|token|key|cred|psk|auth)=/i;

export function isPrivatePath(displayPath: string): boolean {
  for (const parent of HOME_PARENTS) {
    if (!displayPath.startsWith(parent + '/')) continue;
    const rest = displayPath.slice(parent.length + 1);
    const slash = rest.indexOf('/');
    if (slash < 0) return false;
    const inHome = rest.slice(slash + 1);
    if (PRIVATE_HOME_PATHS.some((p) => inHome === p)) return true;
  }
  if (displayPath === '/root/.ssh' || displayPath === '/root/.gnupg' || displayPath === '/root/.aws') return true;
  return false;
}

function run(cmd: string, args: string[], input?: string, timeout = 20_000): string {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', timeout, maxBuffer: 64 * MiB, stdio: ['pipe', 'pipe', 'ignore'], ...(input !== undefined ? { input } : {}) });
  } catch {
    return '';
  }
}

function plistJson(xml: string): any {
  if (!xml) return null;
  const out = run('plutil', ['-convert', 'json', '-o', '-', '-'], xml);
  try { return JSON.parse(out); } catch { return null; }
}

function statfsOf(mountPoint: string): { sizeBytes: number; freeBytes: number; usedBytes: number } {
  try {
    const s = fs.statfsSync(mountPoint);
    const size = Number(s.blocks) * Number(s.bsize), free = Number(s.bavail) * Number(s.bsize), raw = Number(s.bfree) * Number(s.bsize);
    return { sizeBytes: size, freeBytes: free, usedBytes: Math.max(0, size - raw) };
  } catch {
    return { sizeBytes: 0, freeBytes: 0, usedBytes: 0 };
  }
}

// ── Inventory: disks, partitions, block devices, mounts ─────────────────────

function linuxInventory(errors: string[]) {
  const disks: DiskRow[] = [], partitions: PartitionRow[] = [], blockDevices: BlockDeviceRow[] = [], mounts: MountRow[] = [];
  let tree: any = null;
  try { tree = JSON.parse(run('lsblk', ['-J', '-b', '-o', 'NAME,PATH,TYPE,SIZE,MODEL,SERIAL,TRAN,FSTYPE,LABEL,RO,ROTA,RM,PKNAME'])); } catch { errors.push('lsblk unavailable'); }
  let loops: any[] = [];
  try { loops = JSON.parse(run('losetup', ['-J', '-l'])).loopdevices ?? []; } catch { /* no loop devices */ }
  // qemu-nbd clients: device, export, pid. Arguments that look like credentials are dropped.
  const nbdClients = new Map<string, { pid: number; host: string | null; port: number | null; name: string | null; file: string | null }>();
  for (const line of run('ps', ['-eo', 'pid=,args=']).split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(.*)$/);
    if (!m || !/qemu-nbd|nbd-client/.test(m[2])) continue;
    const args = m[2].split(/\s+/).filter((a) => !SECRETISH.test(a));
    const dev = args.find((a) => a.startsWith('--connect='))?.slice(10) ?? args[args.indexOf('-c') + 1] ?? null;
    if (!dev) continue;
    const url = args.find((a) => a.startsWith('nbd://'));
    const opts = args.find((a) => a.includes('server.host='));
    let host: string | null = null, port: number | null = null, name: string | null = null;
    if (url) { const u = new URL(url); host = u.hostname; port = Number(u.port) || 10809; name = u.pathname.replace(/^\//, '') || null; }
    else if (opts) {
      const kv = Object.fromEntries(opts.split(',').map((x) => x.split('=')).filter((x) => x.length === 2));
      host = kv['server.host'] ?? null; port = kv['server.port'] ? Number(kv['server.port']) : null; name = kv.export ?? null;
    }
    const file = args.slice(1).reverse().find((a) => a.startsWith('/') && !a.endsWith('.pid')) ?? null;
    nbdClients.set(dev, { pid: Number(m[1]), host, port, name, file: url || opts ? null : file });
  }
  // A client whose TCP connection loops back to its own port has no server.
  const selfLoops = new Set<number>(), live = new Set<number>();
  for (const line of run('ss', ['-tnpH']).split('\n')) {
    const f = line.trim().split(/\s+/);
    const pids = [...line.matchAll(/pid=(\d+)/g)].map((x) => Number(x[1]));
    if (f.length >= 5 && f[3] === f[4]) for (const pid of pids) selfLoops.add(pid);
    else if (f[0] === 'ESTAB') for (const pid of pids) live.add(pid);
  }
  // qemu-nbd --fork runs the transfer in a child: count a connection of the child as the client's.
  const ppid = new Map<number, number>();
  for (const line of run('ps', ['-eo', 'pid=,ppid=']).split('\n')) { const [a, b] = line.trim().split(/\s+/).map(Number); if (a) ppid.set(a, b); }
  const hasLive = (pid: number) => live.has(pid) || [...live].some((p) => ppid.get(p) === pid);
  const visit = (n: any, parent: string | null) => {
    const dev = n.path ?? `/dev/${n.name}`;
    const size = Number(n.size) || 0;
    if (n.type === 'disk' && /^nbd\d+$/.test(n.name)) {
      if (size > 0 || nbdClients.has(dev)) {
        const c = nbdClients.get(dev) ?? null;
        blockDevices.push({ device: dev, kind: 'nbd', sizeBytes: size, readOnly: n.ro ?? null, backingFile: c?.file ?? null, backingDevices: [], exportHost: c?.host ?? null, exportPort: c?.port ?? null, exportName: c?.name ?? null, clientPid: c?.pid ?? null, connected: c ? (c.file ? true : !selfLoops.has(c.pid) && hasLive(c.pid)) : false, note: !c ? 'no client process' : selfLoops.has(c.pid) ? 'TCP connection loops back to its own port: no server' : !c.file && !hasLive(c.pid) ? 'client has no live connection to its export' : null });
      }
    } else if (n.type === 'loop') {
      const l = loops.find((x) => x.name === dev);
      blockDevices.push({ device: dev, kind: 'loop', sizeBytes: size, readOnly: n.ro ?? null, backingFile: l?.['back-file'] ?? null, backingDevices: [], exportHost: null, exportPort: null, exportName: null, clientPid: null, connected: true, note: null });
    } else if (n.type === 'disk') {
      disks.push({ device: dev, model: n.model?.trim() || null, serial: n.serial?.trim() || null, transport: n.tran ?? null, sizeBytes: size, removable: n.rm ?? null, solidState: n.rota === undefined ? null : !n.rota, internal: n.tran ? n.tran !== 'usb' : null });
    } else if (n.type === 'part') {
      partitions.push({ device: dev, disk: parent ?? '', sizeBytes: size, fsType: n.fstype ?? null, label: n.label ?? null, content: null });
    } else if (n.type === 'lvm' || n.type === 'crypt' || n.type === 'raid1') {
      blockDevices.push({ device: dev, kind: 'lvm', sizeBytes: size, readOnly: n.ro ?? null, backingFile: null, backingDevices: parent ? [parent] : [], exportHost: null, exportPort: null, exportName: null, clientPid: null, connected: true, note: n.type });
    }
    for (const c of n.children ?? []) visit(c, dev);
  };
  for (const n of tree?.blockdevices ?? []) visit(n, null);
  // Mounts: real filesystems, one per device (bind mounts of a listed device are skipped).
  const seenDev = new Set<string>();
  let lines: string[] = [];
  try { lines = fs.readFileSync('/proc/self/mounts', 'utf8').split('\n'); } catch { errors.push('no /proc/self/mounts'); }
  for (const line of lines) {
    const [src, mp0, type, opts] = line.split(' ');
    if (!src || !REAL_FS.has(type)) continue;
    const mp = mp0.replace(/\\040/g, ' ').replace(/\\011/g, '\t');
    if (SKIP_LINUX_ROOTS.some((r) => mp === r || mp.startsWith(r + '/'))) continue;
    const st = statfsOf(mp);
    const dup = seenDev.has(src);
    seenDev.add(src);
    mounts.push({ device: src, mountPoint: mp, displayRoot: mp, fsType: type, readOnly: opts?.split(',').includes('ro') ?? false, ...st, walked: !dup, skipReason: dup ? 'second mount of the same device' : null });
  }
  return { disks, partitions, blockDevices, mounts };
}

function darwinInventory(errors: string[]) {
  const disks: DiskRow[] = [], partitions: PartitionRow[] = [], blockDevices: BlockDeviceRow[] = [], mounts: MountRow[] = [];
  const list = plistJson(run('diskutil', ['list', '-plist']));
  if (!list) errors.push('diskutil list unavailable');
  const info = (id: string) => plistJson(run('diskutil', ['info', '-plist', id]));
  for (const d of list?.AllDisksAndPartitions ?? []) {
    const id = d.DeviceIdentifier as string;
    const i = info(id) ?? {};
    if (d.APFSVolumes) {
      // A synthesized APFS container: its physical store is a partition of a real disk.
      const stores = (d.APFSPhysicalStores ?? []).map((s: any) => `/dev/${s.DeviceIdentifier}`);
      blockDevices.push({ device: `/dev/${id}`, kind: 'apfs-container', sizeBytes: Number(d.Size) || 0, readOnly: null, backingFile: null, backingDevices: stores, exportHost: null, exportPort: null, exportName: null, clientPid: null, connected: true, note: null });
      continue;
    }
    if (i.VirtualOrPhysical === 'Virtual' && !String(i.BusProtocol ?? '').match(/USB|PCI|Apple Fabric|SATA|Thunderbolt/i)) {
      blockDevices.push({ device: `/dev/${id}`, kind: 'loop', sizeBytes: Number(d.Size) || 0, readOnly: i.WritableMedia === false, backingFile: null, backingDevices: [], exportHost: null, exportPort: null, exportName: null, clientPid: null, connected: true, note: 'disk image' });
      continue;
    }
    disks.push({ device: `/dev/${id}`, model: i.MediaName ?? i.IORegistryEntryName ?? null, serial: null, transport: i.BusProtocol ?? null, sizeBytes: Number(d.Size) || Number(i.TotalSize) || 0, removable: i.Removable ?? i.RemovableMedia ?? null, solidState: i.SolidState ?? null, internal: i.Internal ?? null });
    for (const p of d.Partitions ?? []) {
      partitions.push({ device: `/dev/${p.DeviceIdentifier}`, disk: `/dev/${id}`, sizeBytes: Number(p.Size) || 0, fsType: p.Content === 'Apple_APFS' ? 'apfs-store' : (p.FilesystemType ?? null), label: p.VolumeName ?? null, content: p.Content ?? null });
    }
    if (!(d.Partitions ?? []).length && d.Content) {
      partitions.push({ device: `/dev/${id}`, disk: `/dev/${id}`, sizeBytes: Number(d.Size) || 0, fsType: null, label: d.VolumeName ?? null, content: d.Content });
    }
  }
  const sealed = new Set(['/', '/System/Volumes/VM', '/System/Volumes/Preboot', '/System/Volumes/Update', '/System/Volumes/xarts', '/System/Volumes/iSCPreboot', '/System/Volumes/Hardware', '/System/Volumes/Update/mnt1']);
  for (const line of run('mount', []).split('\n')) {
    const m = line.match(/^(\/dev\/\S+) on (.+) \((\w+)(.*)\)$/);
    if (!m) continue;
    const [, dev, mp, type, rest] = m;
    const st = statfsOf(mp);
    const isData = mp === '/System/Volumes/Data';
    mounts.push({ device: dev, mountPoint: mp, displayRoot: isData ? '/' : mp, fsType: type, readOnly: /read-only/.test(rest), ...st, walked: !sealed.has(mp), skipReason: sealed.has(mp) ? 'system volume' : null });
  }
  return { disks, partitions, blockDevices, mounts };
}

// ── Walk ─────────────────────────────────────────────────────────────────────

type CacheEntry = { m: number; t?: number; b: number; a: number; n: number; d: string[]; g: 'repo' | 'worktree' | null; l: [string, number, number, number, number, number, number, boolean][] };
type Totals = { bytes: number; apparent: number; files: number; dirs: number; newest: number; denied: number };

/** Files this large are re-stat'ed on every run even when their directory is unchanged (they grow in place). */
const RESTAT_BYTES = 16 * MiB;

function loadCache(file: string | null): { fullAt: number; fullStartedAt: number; dirs: Map<string, CacheEntry> } {
  if (!file || !fs.existsSync(file)) return { fullAt: 0, fullStartedAt: 0, dirs: new Map() };
  try {
    const j = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
    return { fullAt: Number(j.fullAt) || 0, fullStartedAt: Number(j.fullStartedAt) || 0, dirs: new Map(Object.entries(j.dirs ?? {})) as Map<string, CacheEntry> };
  } catch {
    return { fullAt: 0, fullStartedAt: 0, dirs: new Map() };
  }
}

function saveCache(file: string | null, fullAt: number, fullStartedAt: number, dirs: Map<string, CacheEntry>) {
  if (!file) return;
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const body = zlib.gzipSync(JSON.stringify({ fullAt, fullStartedAt, dirs: Object.fromEntries(dirs) }), { level: 6 });
  fs.writeFileSync(file + '.tmp', body, { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
}

/** Bytes a file holds on disk; a file with n hard links counts 1/n here, so the links add up to one copy. */
function allocated(st: fs.Stats): number {
  const blocks = typeof st.blocks === 'number' && st.blocks >= 0 ? st.blocks * 512 : st.size;
  return st.nlink > 1 ? blocks / st.nlink : blocks;
}

export function walkVolume(mount: { mountPoint: string; displayRoot: string; fsType: string }, opts: ProbeOptions, otherMounts: Set<string>, openFiles: Map<string, number>): VolumeScan {
  const t0 = Date.now(), now = opts.now ?? Date.now();
  /** This volume's share: what is left of the probe's deadline, split over the volumes still to walk. */
  const deadlineAt = opts.volumeDeadlineAt ?? (opts.startedAt ?? t0) + opts.deadlineMs;
  const safeName = (opts.host + '_' + mount.mountPoint).replace(/[^A-Za-z0-9._-]+/g, '_');
  const cacheFile = opts.cacheDir ? path.join(opts.cacheDir, `${safeName}.json.gz`) : null;
  const cache = loadCache(cacheFile);
  const full = now - cache.fullAt > opts.fullEveryHours * 3_600_000;
  // A full pass that an earlier run cut short goes on: entries it already wrote count as fresh.
  const fullStartedAt = full ? (cache.fullStartedAt > cache.fullAt ? cache.fullStartedAt : now) : 0;
  const fresh = new Map<string, CacheEntry>();
  const folders: FolderRow[] = [], largeFiles: LargeFileRow[] = [];
  const stats = { dirs: 0, files: 0, cachedDirs: 0, denied: 0, ms: 0, full, truncated: false };
  let rootDev: number | null = null;
  try { rootDev = fs.lstatSync(mount.mountPoint).dev; } catch { /* unreadable root */ }
  const crossesByDev = mount.fsType !== 'btrfs';
  const display = (abs: string) => {
    if (mount.displayRoot === mount.mountPoint) return abs;
    const rest = abs.slice(mount.mountPoint.length);
    return rest ? (mount.displayRoot === '/' ? rest : mount.displayRoot + rest) : mount.displayRoot;
  };
  const depthOf = (disp: string) => {
    const base = mount.displayRoot === '/' ? '' : mount.displayRoot;
    const rest = disp.slice(base.length);
    return rest === '' || rest === '/' ? 0 : rest.split('/').filter(Boolean).length;
  };

  const walk = (abs: string, st: fs.Stats, priv: boolean): Totals => {
    stats.dirs += 1;
    const disp = display(abs);
    const depth = depthOf(disp);
    const isPrivRoot = !priv && isPrivatePath(disp);
    const inPriv = priv || isPrivRoot;
    const tot: Totals = { bytes: allocated(st), apparent: st.size, files: 0, dirs: 0, newest: st.mtimeMs, denied: 0 };
    if (Date.now() > deadlineAt) { stats.truncated = true; return tot; }
    if (isPrivRoot && isFileProviderRoot(disp)) {
      tot.denied = 1;
      folders.push({ path: disp, depth, sizeBytes: Math.round(tot.bytes), apparentBytes: tot.apparent, fileCount: 0, dirCount: 0, mtimeMs: st.mtimeMs, atimeMs: st.atimeMs, newestMtimeMs: st.mtimeMs, uid: st.uid, git: null, private: true, denied: 1, tccRestricted: false });
      return tot;
    }
    const cached = !inPriv ? cache.dirs.get(disp) : undefined;
    const old = cached && (!full || (cached.t ?? 0) >= fullStartedAt) ? cached : undefined;
    let own: CacheEntry;
    if (old && old.m === st.mtimeMs) {
      stats.cachedDirs += 1;
      // Unchanged entries: re-stat only the files big enough to grow in place.
      const l: CacheEntry['l'] = [];
      let b = old.b, a = old.a;
      for (const e of old.l) {
        try {
          const fst = fs.lstatSync(path.join(abs, e[0]));
          const nb = allocated(fst);
          b += nb - e[1]; a += fst.size - e[2];
          l.push([e[0], nb, fst.size, fst.mtimeMs, fst.atimeMs, fst.uid, fst.nlink, e[7]]);
        } catch {
          b -= e[1]; a -= e[2];
        }
      }
      own = { ...old, b, a, l };
    } else {
      own = { m: st.mtimeMs, t: now, b: 0, a: 0, n: 0, d: [], g: null, l: [] };
      let entries: fs.Dirent[] = [];
      try {
        entries = fs.readdirSync(abs, { withFileTypes: true });
      } catch {
        stats.denied += 1; tot.denied += 1;
      }
      const names = new Set(entries.map((e) => e.name));
      for (const e of entries) {
        if (e.name === '.git') { own.g = e.isDirectory() ? 'repo' : 'worktree'; }
        if (e.isDirectory()) { own.d.push(e.name); continue; }
        if (e.isSymbolicLink()) continue;
        try {
          const fst = fs.lstatSync(path.join(abs, e.name));
          const nb = allocated(fst);
          own.b += nb; own.a += fst.size; own.n += 1;
          if (nb >= RESTAT_BYTES || fst.size >= opts.largeFileBytes) {
            const receipt = [...names].some((n) => n !== e.name && n.startsWith(e.name.replace(/\.(zst|gz|xz)$/, '')) && /receipt/i.test(n));
            own.l.push([e.name, nb, fst.size, fst.mtimeMs, fst.atimeMs, fst.uid, fst.nlink, receipt]);
          }
        } catch {
          stats.denied += 1; tot.denied += 1;
        }
      }
    }
    stats.files += own.n;
    tot.bytes += own.b; tot.apparent += own.a; tot.files += own.n;
    for (const e of own.l) {
      if (e[3] > tot.newest) tot.newest = e[3];
      if (!inPriv && e[2] >= opts.largeFileBytes) {
        const p = path.join(abs, e[0]);
        largeFiles.push({ path: path.posix.join(disp, e[0]), sizeBytes: Math.round(e[1]), apparentBytes: e[2], mtimeMs: e[3], atimeMs: e[4], uid: e[5], nlink: e[6], receipt: e[7], openBy: openFiles.get(p) ?? 0 });
      }
    }
    const keptDirs: string[] = [];
    for (const name of own.d) {
      if (SKIP_NAMES.has(name)) continue;
      const child = path.join(abs, name);
      if (otherMounts.has(child)) continue;
      if (process.platform === 'linux' && SKIP_LINUX_ROOTS.includes(child)) continue;
      let cst: fs.Stats;
      try { cst = fs.lstatSync(child); } catch { stats.denied += 1; tot.denied += 1; continue; }
      if (!cst.isDirectory()) continue;
      if (crossesByDev && rootDev !== null && cst.dev !== rootDev) continue;
      keptDirs.push(name);
      const ct = walk(child, cst, inPriv);
      tot.bytes += ct.bytes; tot.apparent += ct.apparent; tot.files += ct.files; tot.dirs += 1 + ct.dirs;
      tot.denied += ct.denied;
      if (ct.newest > tot.newest) tot.newest = ct.newest;
    }
    if (!inPriv) fresh.set(disp, { ...own, d: keptDirs });
    const emit = isPrivRoot || (!priv && (depth <= opts.maxDepth || tot.bytes >= opts.minBytes || own.g !== null));
    if (emit) {
      folders.push({ path: disp, depth, sizeBytes: Math.round(tot.bytes), apparentBytes: tot.apparent, fileCount: tot.files, dirCount: tot.dirs, mtimeMs: st.mtimeMs, atimeMs: st.atimeMs, newestMtimeMs: tot.newest, uid: st.uid, git: inPriv ? null : own.g, private: isPrivRoot, denied: tot.denied, tccRestricted: false });
    }
    return tot;
  };

  try {
    const st = fs.lstatSync(mount.mountPoint);
    walk(mount.mountPoint, st, false);
  } catch {
    stats.denied += 1;
  }
  stats.ms = Date.now() - t0;
  // A cut-short scan still saves what it finished: a directory enters `fresh` only after all its children,
  // so the next run lists again exactly what this one did not reach. Only a complete scan resets fullAt.
  // Cut short: keep what this run did not reach, so progress never goes backwards (reused only while its mtime matches).
  if (stats.truncated) for (const [k, v] of cache.dirs) if (!fresh.has(k)) fresh.set(k, v);
  const done = full && !stats.truncated;
  saveCache(cacheFile, done ? now : cache.fullAt, full && !done ? fullStartedAt : 0, fresh);
  return { mountPoint: mount.mountPoint, displayRoot: mount.displayRoot, folders, largeFiles, stats };
}

/** Files held open by a process, for in-use checks of disk images (Linux /proc, macOS lsof). Paths only. */
function openFileCounts(): Map<string, number> {
  const out = new Map<string, number>();
  if (process.platform === 'linux') {
    let pids: string[] = [];
    try { pids = fs.readdirSync('/proc').filter((p) => /^\d+$/.test(p)); } catch { return out; }
    for (const pid of pids) {
      let fds: string[] = [];
      try { fds = fs.readdirSync(`/proc/${pid}/fd`); } catch { continue; }
      for (const fd of fds) {
        try { const t = fs.readlinkSync(`/proc/${pid}/fd/${fd}`); if (t.startsWith('/')) out.set(t, (out.get(t) ?? 0) + 1); } catch { /* gone */ }
      }
    }
  } else if (process.platform === 'darwin') {
    for (const line of run('lsof', ['-nP', '-Fn', '-w'], undefined, 30_000).split('\n')) {
      if (line.startsWith('n/')) out.set(line.slice(1), (out.get(line.slice(1)) ?? 0) + 1);
    }
  }
  return out;
}

export function runProbe(opts: ProbeOptions): ProbeResult {
  opts = { ...opts, startedAt: opts.startedAt ?? Date.now() };
  const errors: string[] = [];
  const inv = process.platform === 'darwin' ? darwinInventory(errors) : linuxInventory(errors);
  const openFiles = openFileCounts();
  const volumes: VolumeScan[] = [];
  const allMountPoints = new Set(inv.mounts.map((m) => m.mountPoint));
  for (const m of inv.mounts) {
    if (opts.tccDeny.includes(m.mountPoint)) { m.walked = false; m.skipReason = 'TCC: not walked (owner rule)'; }
    // A network block device without a live server blocks every read: list it, never walk it.
    const nbd = inv.blockDevices.find((bd) => bd.device === m.device && bd.kind === 'nbd');
    if (nbd && nbd.connected !== true) { m.walked = false; m.skipReason = `nbd without a live server (${nbd.note ?? 'unknown'}): not walked`; }
    if (opts.onlyMounts && !opts.onlyMounts.includes(m.displayRoot) && !opts.onlyMounts.includes(m.mountPoint)) { m.walked = false; m.skipReason = m.skipReason ?? 'not selected'; }
    if (!m.walked) {
      if (m.skipReason?.startsWith('TCC')) {
        volumes.push({ mountPoint: m.mountPoint, displayRoot: m.displayRoot, largeFiles: [], stats: { dirs: 0, files: 0, cachedDirs: 0, denied: 0, ms: 0, full: false, truncated: false },
          folders: [{ path: m.displayRoot, depth: 0, sizeBytes: m.usedBytes, apparentBytes: m.usedBytes, fileCount: 0, dirCount: 0, mtimeMs: 0, atimeMs: 0, newestMtimeMs: 0, uid: -1, git: null, private: true, denied: 0, tccRestricted: true }] });
      }
      continue;
    }
    const others = new Set([...allMountPoints].filter((p) => p !== m.mountPoint));
    const left = inv.mounts.filter((x) => x.walked && !volumes.some((v) => v.mountPoint === x.mountPoint)).length;
    const end = opts.startedAt! + opts.deadlineMs;
    volumes.push(walkVolume(m, { ...opts, volumeDeadlineAt: Date.now() + Math.max(0, end - Date.now()) / Math.max(1, left) }, others, openFiles));
  }
  return { schema: PROBE_SCHEMA, host: opts.host, platform: process.platform, scannedAt: new Date(opts.now ?? Date.now()).toISOString(), ...inv, volumes, errors };
}

// Entry point when run as a script: options as one JSON argument, the result as JSON on stdout.
const argv = process.argv.slice(1);
const isMain = argv[0] === '-' || argv[0] === '[stdin]' || (argv[0] ?? '').endsWith('fleet-fs-probe.mts');
if (isMain && argv.length >= 2) {
  try { os.setPriority(19); } catch { /* best effort: low priority */ }
  const o = JSON.parse(argv[argv.length - 1]) as ProbeOptions;
  if (o.cacheDir?.startsWith('~/')) o.cacheDir = path.join(os.homedir(), o.cacheDir.slice(2));
  process.stdout.write(JSON.stringify(runProbe(o)));
}
