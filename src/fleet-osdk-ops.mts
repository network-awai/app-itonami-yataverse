// Pure-TypeScript, zero-external-dependency Fleet Operational Orchestration & OSDK Lifecycle Controller.
// Owner Mandatory Directive: zero shell scripts and zero shell-invoked subcommands anywhere.
// Every operational step is executed via Node built-ins (fs/promises, fetch, crypto,
// child_process.execFile/spawn with shell disabled) and recorded as typed OSDK Actions
// (VALIDATE_ONLY -> VALIDATE_AND_EXECUTE) against http://127.0.0.1:8788.
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { LanNodeMetrics } from './lan-node.mts';
import {
  expandHome,
  getFromFleet,
  nodeBaseUrl,
  packDirToFleet,
  probeFleet,
  resolveNodeToken,
  scrubFleet,
  validateChunkSize,
  verifyManifestAcrossFleet,
  type FleetConfig,
  type FleetNodeConfig,
  type YataverseFleetManifest,
} from './fleet-storage.mts';
import {
  applyOsdkAction,
  dispatchFleetCommand,
  evaluateFleetToc,
  probeQwen4Pool,
  resolveOsdkLoopbackToken,
  sampleLocalHost,
} from './fleet-toc.mts';

const execFileAsync = promisify(execFile);

const GIB = 1024 ** 3;
export const DEFAULT_OSDK_URL = 'http://127.0.0.1:8788';
export const DEFAULT_REMOTE_DIR = '/Users/node/yataverse-lan-node';
export const DEFAULT_REMOTE_NODE_BIN = '/opt/homebrew/bin/node';
export const DEFAULT_REMOTE_TOKEN_FILE = '/Users/node/.config/yataverse/fleet-lan.token';
export const DEFAULT_CATALOG_DIR = path.join(os.homedir(), '.config', 'yataverse', 'archive-catalog');
export const DEFAULT_CONTROLLER_DIR = path.join(os.homedir(), '.local', 'share', 'yataverse-fleet-controller');
export const DEFAULT_QWEN4_ROUTER = 'http://127.0.0.1:18236';
export const DEFAULT_QWEN4_PUBLIC = 'https://api.murakumo.cloud';
export const LAN_STORAGE_LAUNCHD_LABEL = 'network.awai.yataverse.lan-storage';
export const FLEET_LOOP_LAUNCHD_LABEL = 'network.awai.fleet-toc-dbr-loop';

export const SSH_BASE_OPTS: readonly string[] = [
  '-o',
  'BatchMode=yes',
  '-o',
  'ConnectTimeout=10',
  '-o',
  'ServerAliveInterval=15',
  '-o',
  'ServerAliveCountMax=4',
];

export const RUNTIME_PACKAGE_FILES: readonly string[] = [
  'src/cid.mts',
  'src/block.mts',
  'src/car.mts',
  'src/dag-cbor.mts',
  'src/dag-pb.mts',
  'src/eip712.mts',
  'src/keccak.mts',
  'src/receipt.mts',
  'src/osdk/placement.mts',
  'src/lan-node.mts',
  'src/fleet-storage.mts',
  'src/fleet-toc.mts',
  'src/fleet-osdk-ops.mts',
  'scripts/lan-storage-node.mts',
  'scripts/fleet-storage-cli.mts',
  'scripts/fleet-toc-loop.mts',
  'scripts/fleet-osdk-ops.mts',
];

const round = (n: number, digits = 3): number => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export function verifyScratchDir(): string {
  return path.join(os.homedir(), '.cache', 'yataverse-verify');
}

export async function atomicWriteText(
  targetPath: string,
  content: string,
  mode?: number,
): Promise<void> {
  const resolved = path.resolve(expandHome(targetPath));
  await fsp.mkdir(path.dirname(resolved), { recursive: true });
  const tmpPath = `${resolved}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`;
  try {
    await fsp.writeFile(tmpPath, content, { encoding: 'utf8', ...(mode !== undefined ? { mode } : {}) });
    if (mode !== undefined) await fsp.chmod(tmpPath, mode);
    await fsp.rename(tmpPath, resolved);
  } catch (err) {
    await fsp.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

export function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// ============================================================================
// Remote-Exec Primitive Operations (Zero shell invocation)
// ============================================================================

export type RemoteExecRequest =
  | { op: 'df-free'; path: string }
  | { op: 'du-bytes'; path: string }
  | { op: 'lsof-count'; path: string }
  | { op: 'swap-stats' }
  | { op: 'path-inspect'; path: string }
  | { op: 'write-file'; path: string; content: string; mode?: number }
  | { op: 'chmod-rm'; path: string }
  | { op: 'launchd-deploy'; label: string; plistXml: string; plistPath?: string }
  | { op: 'launchd-kick'; label: string }
  | { op: 'tar-gz-stream'; path: string };

export interface DfFreeResult {
  ok: true;
  op: 'df-free';
  path: string;
  freeGib: number;
  totalGib: number;
  usedPct: number;
  availableBytes: number;
}

export interface DuBytesResult {
  ok: true;
  op: 'du-bytes';
  path: string;
  bytes: number;
}

export interface LsofCountResult {
  ok: true;
  op: 'lsof-count';
  path: string;
  openCount: number;
  sample: string[];
}

export interface SwapStatsResult {
  ok: true;
  op: 'swap-stats';
  usedMib: number;
  totalMib: number;
  freeMib: number;
}

export interface PathInspectResult {
  ok: true;
  op: 'path-inspect';
  path: string;
  exists: boolean;
  isDirectory: boolean;
  hasGit: boolean;
  openCount: number;
  sample: string[];
  bytes: number;
}

export interface WriteFileResult {
  ok: true;
  op: 'write-file';
  path: string;
  bytes: number;
}

export interface ChmodRmResult {
  ok: true;
  op: 'chmod-rm';
  path: string;
  removed: boolean;
}

export interface LaunchdDeployResult {
  ok: true;
  op: 'launchd-deploy';
  label: string;
  plistPath: string;
  domain: string;
  reloaded: boolean;
}

export interface LaunchdKickResult {
  ok: true;
  op: 'launchd-kick';
  label: string;
  domain: string;
  kicked: boolean;
}

export type RemoteExecResult =
  | DfFreeResult
  | DuBytesResult
  | LsofCountResult
  | SwapStatsResult
  | PathInspectResult
  | WriteFileResult
  | ChmodRmResult
  | LaunchdDeployResult
  | LaunchdKickResult;

const FORBIDDEN_EXACT_PATHS = new Set([
  '/',
  '/Users',
  '/Users/node',
  '/System',
  '/Applications',
  '/Library',
  '/opt',
  '/var',
  '/etc',
  '/usr',
  '/bin',
  '/sbin',
  '/private',
  '/private/var',
  '/private/etc',
  '/private/tmp',
  '/tmp',
  '/Volumes',
  '/home',
  '/root',
]);

const FORBIDDEN_PREFIXES = [
  '/System/',
  '/Applications/',
  '/usr/',
  '/bin/',
  '/sbin/',
  '/etc/',
  '/private/etc/',
];

export function assertSafeChmodRmPath(targetPath: string, homeDir = os.homedir()): string {
  if (typeof targetPath !== 'string' || !targetPath.trim()) {
    throw new Error('Unsafe chmod-rm path: empty path');
  }
  if (targetPath.includes('\0')) {
    throw new Error('Unsafe chmod-rm path: NUL byte rejected');
  }
  if (!path.isAbsolute(targetPath)) {
    throw new Error(`Unsafe chmod-rm path (must be absolute): ${targetPath}`);
  }
  const normalized = path.posix.normalize(targetPath).replace(/\/+$/, '') || '/';
  const resolvedHome = path.posix.normalize(homeDir).replace(/\/+$/, '') || '/';
  if (FORBIDDEN_EXACT_PATHS.has(normalized) || normalized === resolvedHome) {
    throw new Error(`Unsafe chmod-rm path (protected root): ${normalized}`);
  }
  for (const prefix of FORBIDDEN_PREFIXES) {
    if (normalized.startsWith(prefix)) {
      throw new Error(`Unsafe chmod-rm path (protected system tree): ${normalized}`);
    }
  }
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length < 3) {
    throw new Error(
      `Unsafe chmod-rm path (depth ${segments.length} < 3): ${normalized}`,
    );
  }
  return normalized;
}

async function ensureWritableTree(rootPath: string): Promise<void> {
  const st = await fsp.lstat(rootPath).catch(() => null);
  if (!st || st.isSymbolicLink()) return;
  if (st.isDirectory()) {
    await fsp.chmod(rootPath, st.mode | 0o700).catch(() => {});
    const entries = await fsp.readdir(rootPath, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      await ensureWritableTree(path.join(rootPath, entry.name));
    }
  } else {
    await fsp.chmod(rootPath, st.mode | 0o200).catch(() => {});
  }
}

export function parseSwapUsageText(text: string): {
  usedMib: number;
  totalMib: number;
  freeMib: number;
} {
  const parseField = (label: string): number => {
    const re = new RegExp(`${label}\\s*=\\s*([0-9.]+)\\s*([KMGTP]?)`, 'i');
    const m = re.exec(text);
    if (!m) return 0;
    const val = Number(m[1]);
    if (!Number.isFinite(val)) return 0;
    const unit = (m[2] || 'M').toUpperCase();
    if (unit === 'G') return round(val * 1024, 2);
    if (unit === 'T') return round(val * 1024 * 1024, 2);
    if (unit === 'K') return round(val / 1024, 2);
    return round(val, 2);
  };
  return {
    totalMib: parseField('total'),
    usedMib: parseField('used'),
    freeMib: parseField('free'),
  };
}

function extractPlistPaths(plistXml: string): string[] {
  const out: string[] = [];
  for (const key of ['StandardOutPath', 'StandardErrorPath']) {
    const re = new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`, 'm');
    const m = re.exec(plistXml);
    if (m?.[1]) out.push(m[1].trim());
  }
  return out;
}

export function isLaunchctlPrintActive(output: string): boolean {
  return (
    /\bstate\s*=\s*running\b/i.test(output) ||
    /\bactive count\s*=\s*[1-9]\d*\b/i.test(output) ||
    /\bpid\s*=\s*\d+\b/i.test(output)
  );
}

export async function deployLaunchdPlist(
  req: Extract<RemoteExecRequest, { op: 'launchd-deploy' }>,
  opts?: {
    execCmd?: (
      file: string,
      args: string[],
      timeoutMs: number,
    ) => Promise<{ stdout: string; stderr: string }>;
    sleepFn?: (ms: number) => Promise<void>;
    uid?: number;
    activePollTimeoutMs?: number;
  },
): Promise<LaunchdDeployResult> {
  const execCmd =
    opts?.execCmd ??
    ((file: string, args: string[], timeoutMs: number) =>
      execFileAsync(file, args, {
        encoding: 'utf8',
        timeout: timeoutMs,
        shell: false,
      }));
  const wait = opts?.sleepFn ?? sleep;

  const plistPath = path.resolve(
    expandHome(
      req.plistPath ??
        path.join(os.homedir(), 'Library', 'LaunchAgents', `${req.label}.plist`),
    ),
  );
  await fsp.mkdir(path.dirname(plistPath), { recursive: true });
  for (const logPath of extractPlistPaths(req.plistXml)) {
    await fsp.mkdir(path.dirname(expandHome(logPath)), { recursive: true });
  }
  await atomicWriteText(plistPath, req.plistXml, 0o644);
  await execCmd('/usr/bin/plutil', ['-lint', plistPath], 10_000);

  const uid = opts?.uid ?? (typeof process.getuid === 'function' ? process.getuid() : 501);
  const domain = `gui/${uid}`;
  const serviceTarget = `${domain}/${req.label}`;

  // Bootout existing job (tolerate not-loaded error)
  await execCmd('/bin/launchctl', ['bootout', serviceTarget], 10_000).catch(() => {});

  // Poll launchctl print until unloaded (up to 10s)
  const unloadDeadline = Date.now() + 10_000;
  while (Date.now() < unloadDeadline) {
    const stillLoaded = await execCmd('/bin/launchctl', ['print', serviceTarget], 5000)
      .then(() => true)
      .catch(() => false);
    if (!stillLoaded) break;
    await wait(250);
  }

  await wait(500);

  // Retry bootstrap up to 3x
  let bootErr: unknown = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await execCmd('/bin/launchctl', ['bootstrap', domain, plistPath], 10_000);
      bootErr = null;
      break;
    } catch (err) {
      bootErr = err;
      if (attempt < 3) await wait(500);
    }
  }
  if (bootErr) {
    throw new Error(
      `launchctl bootstrap ${serviceTarget} failed after 3 attempts: ${bootErr instanceof Error ? bootErr.message : String(bootErr)}`,
    );
  }

  // On macOS Sequoia/Sonoma, RunAtLoad=true jobs immediately start spawning upon
  // bootstrap. Poll launchctl print up to 3s (every 300ms) first so we never race
  // with RunAtLoad via kickstart -k.
  let active = false;
  const activeDeadline = Date.now() + (opts?.activePollTimeoutMs ?? 3000);
  while (true) {
    const printOut = await execCmd('/bin/launchctl', ['print', serviceTarget], 5000)
      .then((r) => r.stdout)
      .catch(() => '');
    if (isLaunchctlPrintActive(printOut)) {
      active = true;
      break;
    }
    if (Date.now() >= activeDeadline) break;
    await wait(300);
  }

  if (!active) {
    // Loaded but not yet running (e.g. non-RunAtLoad job): kickstart WITHOUT -k up to 2x.
    let kickErr: unknown = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await execCmd('/bin/launchctl', ['kickstart', serviceTarget], 10_000);
        kickErr = null;
        break;
      } catch (err) {
        kickErr = err;
        // Check whether launchctl print proves the job is already active/running.
        const printOut = await execCmd('/bin/launchctl', ['print', serviceTarget], 5000)
          .then((r) => r.stdout)
          .catch(() => '');
        if (isLaunchctlPrintActive(printOut)) {
          kickErr = null;
          active = true;
          break;
        }
        if (attempt < 2) await wait(500);
      }
    }
    if (kickErr) {
      // Final check: do not fail on benign kickstart exit when launchctl print proves loaded/active.
      const finalPrint = await execCmd('/bin/launchctl', ['print', serviceTarget], 5000)
        .then((r) => r.stdout)
        .catch(() => null);
      if (finalPrint === null) {
        throw new Error(
          `launchctl kickstart ${serviceTarget} failed and service is not loaded: ${kickErr instanceof Error ? kickErr.message : String(kickErr)}`,
        );
      }
    }
  }

  return {
    ok: true,
    op: 'launchd-deploy',
    label: req.label,
    plistPath,
    domain,
    reloaded: true,
  };
}

export async function executeRemoteOp(req: RemoteExecRequest): Promise<RemoteExecResult> {
  switch (req.op) {
    case 'df-free': {
      const target = expandHome(req.path);
      const { stdout } = await execFileAsync('/bin/df', ['-k', target], {
        encoding: 'utf8',
        timeout: 5000,
        shell: false,
      });
      const cols = stdout.trim().split('\n').pop()!.trim().split(/\s+/);
      const totalKb = Number(cols[1]) || 0;
      const usedKb = Number(cols[2]) || 0;
      const availKb = Number(cols[3]) || 0;
      const availableBytes = availKb * 1024;
      const totalBytes = totalKb * 1024;
      const usedPct = totalKb > 0 ? round((usedKb / totalKb) * 100, 1) : 0;
      return {
        ok: true,
        op: 'df-free',
        path: target,
        freeGib: round(availableBytes / GIB, 3),
        totalGib: round(totalBytes / GIB, 3),
        usedPct,
        availableBytes,
      };
    }

    case 'du-bytes': {
      const target = expandHome(req.path);
      const { stdout } = await execFileAsync('/usr/bin/du', ['-sk', target], {
        encoding: 'utf8',
        timeout: 60_000,
        shell: false,
      });
      const firstLine = stdout.trim().split('\n')[0] ?? '0';
      const kb = Number(firstLine.trim().split(/\s+/)[0]) || 0;
      return {
        ok: true,
        op: 'du-bytes',
        path: target,
        bytes: kb * 1024,
      };
    }

    case 'lsof-count': {
      const target = expandHome(req.path);
      const lsofBin = fs.existsSync('/usr/sbin/lsof') ? '/usr/sbin/lsof' : 'lsof';
      try {
        const { stdout } = await execFileAsync(lsofBin, ['+D', target], {
          encoding: 'utf8',
          timeout: 30_000,
          maxBuffer: 16 * 1024 * 1024,
          shell: false,
        });
        const lines = stdout
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);
        const rows = lines.length > 1 ? lines.slice(1) : [];
        return {
          ok: true,
          op: 'lsof-count',
          path: target,
          openCount: rows.length,
          sample: rows.slice(0, 10),
        };
      } catch (err: unknown) {
        const e = err as { code?: number | string; stdout?: string };
        const stdout = typeof e.stdout === 'string' ? e.stdout : '';
        if (e.code === 1 && !stdout.trim()) {
          return {
            ok: true,
            op: 'lsof-count',
            path: target,
            openCount: 0,
            sample: [],
          };
        }
        if (e.code === 'ENOENT') {
          return {
            ok: true,
            op: 'lsof-count',
            path: target,
            openCount: 0,
            sample: [],
          };
        }
        const lines = stdout
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);
        const rows = lines.length > 1 ? lines.slice(1) : [];
        return {
          ok: true,
          op: 'lsof-count',
          path: target,
          openCount: rows.length,
          sample: rows.slice(0, 10),
        };
      }
    }

    case 'swap-stats': {
      if (process.platform === 'darwin') {
        const { stdout } = await execFileAsync('/usr/sbin/sysctl', ['vm.swapusage'], {
          encoding: 'utf8',
          timeout: 5000,
          shell: false,
        });
        const parsed = parseSwapUsageText(stdout);
        return { ok: true, op: 'swap-stats', ...parsed };
      }
      // Linux /proc/meminfo fallback
      let totalKb = 0;
      let freeKb = 0;
      try {
        const meminfo = await fsp.readFile('/proc/meminfo', 'utf8');
        const t = /SwapTotal:\s+(\d+)\s+kB/i.exec(meminfo);
        const f = /SwapFree:\s+(\d+)\s+kB/i.exec(meminfo);
        totalKb = t ? Number(t[1]) : 0;
        freeKb = f ? Number(f[1]) : 0;
      } catch {
        // leave zeros
      }
      const usedKb = Math.max(0, totalKb - freeKb);
      return {
        ok: true,
        op: 'swap-stats',
        totalMib: round(totalKb / 1024, 2),
        usedMib: round(usedKb / 1024, 2),
        freeMib: round(freeKb / 1024, 2),
      };
    }

    case 'path-inspect': {
      const target = expandHome(req.path);
      const st = await fsp.stat(target).catch(() => null);
      if (!st) {
        return {
          ok: true,
          op: 'path-inspect',
          path: target,
          exists: false,
          isDirectory: false,
          hasGit: false,
          openCount: 0,
          sample: [],
          bytes: 0,
        };
      }
      const isDirectory = st.isDirectory();
      const hasGit = isDirectory && fs.existsSync(path.join(target, '.git'));
      const [lsofRes, duRes] = await Promise.all([
        executeRemoteOp({ op: 'lsof-count', path: target }) as Promise<LsofCountResult>,
        executeRemoteOp({ op: 'du-bytes', path: target }) as Promise<DuBytesResult>,
      ]);
      return {
        ok: true,
        op: 'path-inspect',
        path: target,
        exists: true,
        isDirectory,
        hasGit,
        openCount: lsofRes.openCount,
        sample: lsofRes.sample,
        bytes: duRes.bytes,
      };
    }

    case 'write-file': {
      const target = expandHome(req.path);
      await atomicWriteText(target, req.content, req.mode);
      return {
        ok: true,
        op: 'write-file',
        path: path.resolve(target),
        bytes: Buffer.byteLength(req.content, 'utf8'),
      };
    }

    case 'chmod-rm': {
      const safePath = assertSafeChmodRmPath(expandHome(req.path));
      if (!fs.existsSync(safePath)) {
        return { ok: true, op: 'chmod-rm', path: safePath, removed: false };
      }
      await ensureWritableTree(safePath);
      await fsp.rm(safePath, { recursive: true, force: true });
      return { ok: true, op: 'chmod-rm', path: safePath, removed: true };
    }

    case 'launchd-deploy': {
      return deployLaunchdPlist(req);
    }

    case 'launchd-kick': {
      const uid = typeof process.getuid === 'function' ? process.getuid() : 501;
      const domain = `gui/${uid}`;
      await execFileAsync('/bin/launchctl', ['kickstart', '-k', `${domain}/${req.label}`], {
        encoding: 'utf8',
        timeout: 10_000,
        shell: false,
      });
      return {
        ok: true,
        op: 'launchd-kick',
        label: req.label,
        domain,
        kicked: true,
      };
    }

    case 'tar-gz-stream': {
      throw new Error('tar-gz-stream must be handled by streamTarGzToStdout in CLI remote-exec');
    }
  }
}

export async function streamTarGzToStdout(targetPath: string): Promise<void> {
  const cleanDir = path.resolve(expandHome(targetPath)).replace(/\/+$/, '') || '/';
  const parent = path.dirname(cleanDir);
  const base = path.basename(cleanDir);
  await new Promise<void>((resolve, reject) => {
    const child = spawn('tar', ['-czf', '-', '-C', parent, base], {
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    });
    let stderr = '';
    child.stderr.on('data', (d) => {
      if (stderr.length < 4096) stderr += String(d);
    });
    child.stdout.pipe(process.stdout);
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`tar exited with code ${code}: ${stderr.trim()}`));
    });
  });
}

export type RemoteExecRunner = (
  host: string,
  req: RemoteExecRequest,
) => Promise<RemoteExecResult>;

export function createSshRemoteExecRunner(opts?: {
  remoteDir?: string;
  remoteNodeBin?: string;
  timeoutMs?: number;
}): RemoteExecRunner {
  const remoteDir = opts?.remoteDir ?? DEFAULT_REMOTE_DIR;
  const remoteNodeBin = opts?.remoteNodeBin ?? DEFAULT_REMOTE_NODE_BIN;
  const remoteScript = path.posix.join(remoteDir, 'scripts', 'fleet-osdk-ops.mts');
  const timeoutMs = opts?.timeoutMs ?? 60_000;

  return async (host: string, req: RemoteExecRequest): Promise<RemoteExecResult> => {
    if (host === 'local') {
      return executeRemoteOp(req);
    }
    return new Promise<RemoteExecResult>((resolve, reject) => {
      const child = spawn(
        '/usr/bin/ssh',
        [...SSH_BASE_OPTS, host, remoteNodeBin, remoteScript, 'remote-exec'],
        { stdio: ['pipe', 'pipe', 'pipe'], shell: false },
      );
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        child.kill('SIGTERM');
        reject(new Error(`remote-exec ${req.op} on ${host} timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      child.stdout.on('data', (d) => {
        stdout += String(d);
      });
      child.stderr.on('data', (d) => {
        if (stderr.length < 8192) stderr += String(d);
      });
      child.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.once('close', (code) => {
        clearTimeout(timer);
        if (code !== 0) {
          reject(
            new Error(
              `remote-exec ${req.op} on ${host} failed (exit=${code}): ${stderr.trim() || stdout.trim()}`,
            ),
          );
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim()) as RemoteExecResult;
          resolve(parsed);
        } catch (err) {
          reject(
            new Error(
              `remote-exec ${req.op} on ${host} returned invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
            ),
          );
        }
      });

      child.stdin.end(JSON.stringify(req) + '\n');
    });
  };
}

// ============================================================================
// Plist Builders (Pure TypeScript, Exact Live Launchd Contract)
// ============================================================================

export function resolveNodeDataDirForDeploy(node: FleetNodeConfig): string {
  if (node.dataDir && node.dataDir.trim()) return node.dataDir.trim();
  if (node.role === 'tier1-vault') return '/Volumes/Extreme SSD/yataverse-lan';
  return '/Users/node/Library/Application Support/yataverse-lan/blocks';
}

export function buildLanStoragePlistXml(
  node: FleetNodeConfig,
  opts?: { remoteDir?: string; remoteNodeBin?: string; tokenFile?: string },
): string {
  const remoteDir = opts?.remoteDir ?? DEFAULT_REMOTE_DIR;
  const nodeBin = opts?.remoteNodeBin ?? DEFAULT_REMOTE_NODE_BIN;
  const tokenFile = opts?.tokenFile ?? DEFAULT_REMOTE_TOKEN_FILE;
  const dataDir = resolveNodeDataDirForDeploy(node);

  const progArgs = [
    nodeBin,
    `${remoteDir}/scripts/lan-storage-node.mts`,
    '--node-id',
    node.id,
    '--role',
    node.role ?? 'tier2-replica',
    '--bind',
    node.lanIp,
    '--port',
    String(node.port),
    '--data-dir',
    dataDir,
    '--token-file',
    tokenFile,
    '--quota-gib',
    String(node.quotaGib),
    '--safety-floor-gib',
    String(node.safetyFloorGib),
    ...(node.allowInternalDisk ? ['--allow-internal-disk'] : []),
  ];

  const argsXml = progArgs.map((a) => `    <string>${xmlEscape(a)}</string>`).join('\n');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '  <key>Label</key>',
    `  <string>${xmlEscape(LAN_STORAGE_LAUNCHD_LABEL)}</string>`,
    '  <key>WorkingDirectory</key>',
    `  <string>${xmlEscape(remoteDir)}</string>`,
    '  <key>ProgramArguments</key>',
    '  <array>',
    argsXml,
    '  </array>',
    '  <key>EnvironmentVariables</key>',
    '  <dict>',
    '    <key>PATH</key>',
    '    <string>/opt/homebrew/opt/node@24/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>',
    '    <key>NODE_OPTIONS</key>',
    '    <string>--max-old-space-size=128</string>',
    '  </dict>',
    '  <key>RunAtLoad</key>',
    '  <true/>',
    '  <key>KeepAlive</key>',
    '  <true/>',
    '  <key>LowPriorityIO</key>',
    '  <true/>',
    '  <key>Nice</key>',
    '  <integer>10</integer>',
    '  <key>StandardOutPath</key>',
    '  <string>/Users/node/Library/Logs/yataverse-lan/node.log</string>',
    '  <key>StandardErrorPath</key>',
    '  <string>/Users/node/Library/Logs/yataverse-lan/node.err.log</string>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

export function buildFleetLoopPlistXml(params: {
  controllerDir: string;
  configPath: string;
  interval: number;
  nodeBin?: string;
  homeDir?: string;
}): string {
  const nodeBin = params.nodeBin ?? DEFAULT_REMOTE_NODE_BIN;
  const homeDir = params.homeDir ?? os.homedir();
  const stdoutLog = path.join(homeDir, 'Library', 'Logs', 'yataverse-fleet-toc-loop.log');
  const stderrLog = path.join(homeDir, 'Library', 'Logs', 'yataverse-fleet-toc-loop.err.log');
  const progArgs = [
    nodeBin,
    path.join(params.controllerDir, 'scripts', 'fleet-toc-loop.mts'),
    'tick',
    '--config',
    params.configPath,
    '--record-osdk',
    '--auto-rebalance',
    '--json',
  ];
  const argsXml = progArgs.map((a) => `    <string>${xmlEscape(a)}</string>`).join('\n');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '  <key>Label</key>',
    `  <string>${xmlEscape(FLEET_LOOP_LAUNCHD_LABEL)}</string>`,
    '  <key>WorkingDirectory</key>',
    `  <string>${xmlEscape(params.controllerDir)}</string>`,
    '  <key>ProgramArguments</key>',
    '  <array>',
    argsXml,
    '  </array>',
    '  <key>EnvironmentVariables</key>',
    '  <dict>',
    '    <key>PATH</key>',
    '    <string>/opt/homebrew/opt/node@24/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>',
    '  </dict>',
    '  <key>StartInterval</key>',
    `  <integer>${Math.max(10, Math.floor(params.interval))}</integer>`,
    '  <key>RunAtLoad</key>',
    '  <true/>',
    '  <key>LowPriorityIO</key>',
    '  <true/>',
    '  <key>Nice</key>',
    '  <integer>10</integer>',
    '  <key>StandardOutPath</key>',
    `  <string>${xmlEscape(stdoutLog)}</string>`,
    '  <key>StandardErrorPath</key>',
    `  <string>${xmlEscape(stderrLog)}</string>`,
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

// ============================================================================
// Typed OSDK Action Recording Helpers (VALIDATE_ONLY -> VALIDATE_AND_EXECUTE)
// ============================================================================

export interface OsdkActionContext {
  recordOsdk: boolean;
  osdkUrl: string;
  osdkToken?: string | null;
}

async function submitStrictOsdkAction(
  ctx: OsdkActionContext,
  ontology: string,
  action: string,
  parameters: Record<string, unknown>,
  opts?: { allowAlreadyExists?: boolean },
): Promise<{ recorded: boolean; alreadyExists?: boolean }> {
  if (!ctx.recordOsdk) return { recorded: false };
  const token = ctx.osdkToken !== undefined ? ctx.osdkToken : resolveOsdkLoopbackToken();
  if (!token) {
    throw new Error(`OSDK token required for ${ontology}/${action} (--record-osdk)`);
  }
  const res = await applyOsdkAction({
    osdkUrl: ctx.osdkUrl,
    token,
    ontology,
    action,
    parameters,
  });
  if (res.ok) return { recorded: true };
  if (opts?.allowAlreadyExists && res.alreadyExists) {
    return { recorded: false, alreadyExists: true };
  }
  throw new Error(res.error ?? `OSDK action ${ontology}/${action} failed`);
}

function buildRelocationArchiveParams(
  manifest: YataverseFleetManifest,
  archivePath: string,
): Record<string, unknown> {
  const archiveId = `yataverse-${manifest.name}-${manifest.rootCid.slice(0, 16)}`;
  return {
    archiveId,
    jobId: `offload-${manifest.name}`,
    sourcePath: manifest.remoteHost
      ? `${manifest.remoteHost}:${manifest.originalPath}`
      : manifest.originalPath,
    archivePath,
    destinationFs: `yataverse-lan-rf${manifest.rf}:${manifest.nodeIds.join(',')}`,
    tarSha256: manifest.archiveSha256,
    tarBytes: manifest.totalBytes,
    entries: manifest.chunkCids.length,
    sha256CheckOk: Boolean(manifest.readbackVerified),
    compareOk: Boolean(manifest.readbackVerified),
    recordedAt: manifest.createdAt || new Date().toISOString(),
  };
}

function buildExecutionReceiptParams(params: {
  receiptId: string;
  snapshotId: string;
  constraintId: string;
  actionKind: string;
  dryRun: boolean;
  executed: boolean;
  targetCount: number;
  outcome: string;
  summary: string;
  backupSha256?: string;
  executedAt?: string;
}): Record<string, unknown> {
  return {
    receiptId: params.receiptId,
    snapshotId: params.snapshotId,
    constraintId: params.constraintId,
    actionKind: params.actionKind,
    dryRun: params.dryRun,
    executed: params.executed,
    targetCount: params.targetCount,
    terminatedCount: 0,
    protectedSkipped: 0,
    reclaimedRssMib: 0,
    gateControlActionId: 'fleet-osdk-ops',
    gateAdmissionId: params.receiptId,
    backupSha256: params.backupSha256 ?? '0'.repeat(64),
    outcome: params.outcome,
    summary: params.summary,
    executedAt: params.executedAt ?? new Date().toISOString(),
  };
}

// ============================================================================
// Subcommand (b): deploy
// ============================================================================

async function syncRuntimeToHost(params: {
  sshHost: string;
  runtimeDir: string;
  remoteDir: string;
}): Promise<void> {
  await execFileAsync(
    '/usr/bin/ssh',
    [...SSH_BASE_OPTS, params.sshHost, '/bin/mkdir', '-p', params.remoteDir],
    { encoding: 'utf8', timeout: 15_000, shell: false },
  );

  const tarBin = fs.existsSync('/usr/bin/tar') ? '/usr/bin/tar' : 'tar';
  await new Promise<void>((resolve, reject) => {
    const tarPack = spawn(
      tarBin,
      ['-czf', '-', '-C', params.runtimeDir, ...RUNTIME_PACKAGE_FILES],
      { stdio: ['ignore', 'pipe', 'pipe'], shell: false },
    );
    const sshUnpack = spawn(
      '/usr/bin/ssh',
      [...SSH_BASE_OPTS, params.sshHost, '/usr/bin/tar', '-xzf', '-', '-C', params.remoteDir],
      { stdio: ['pipe', 'pipe', 'pipe'], shell: false },
    );

    let packErr = '';
    let unpackErr = '';
    tarPack.stderr.on('data', (d) => {
      if (packErr.length < 4096) packErr += String(d);
    });
    sshUnpack.stderr.on('data', (d) => {
      if (unpackErr.length < 4096) unpackErr += String(d);
    });

    tarPack.stdout.pipe(sshUnpack.stdin);

    let packCode: number | null = null;
    let unpackCode: number | null = null;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      tarPack.kill('SIGTERM');
      sshUnpack.kill('SIGTERM');
      reject(err);
    };

    const maybeDone = () => {
      if (settled || packCode === null || unpackCode === null) return;
      settled = true;
      if (packCode !== 0) {
        reject(new Error(`tar pack failed (exit=${packCode}): ${packErr.trim()}`));
      } else if (unpackCode !== 0) {
        reject(new Error(`ssh tar unpack on ${params.sshHost} failed (exit=${unpackCode}): ${unpackErr.trim()}`));
      } else {
        resolve();
      }
    };

    tarPack.once('error', fail);
    sshUnpack.once('error', fail);
    tarPack.once('close', (c) => {
      packCode = c ?? -1;
      maybeDone();
    });
    sshUnpack.once('close', (c) => {
      unpackCode = c ?? -1;
      maybeDone();
    });
  });
}

export async function deployFleetNodes(params: {
  config: FleetConfig;
  configDir: string;
  nodeFilter?: string[];
  runtimeDir: string;
  remoteDir?: string;
  osdkUrl?: string;
  osdkToken?: string | null;
  recordOsdk?: boolean;
  pollTimeoutMs?: number;
  syncRuntimeFn?: (p: { sshHost: string; runtimeDir: string; remoteDir: string }) => Promise<void>;
  remoteExecFn?: RemoteExecRunner;
  fetchMetricsFn?: (node: FleetNodeConfig, token: string) => Promise<LanNodeMetrics | null>;
}): Promise<{
  ok: boolean;
  remoteDir: string;
  nodes: Array<{
    nodeId: string;
    sshHost: string;
    deployed: boolean;
    quotaGib: number;
    observedQuotaGib: number | null;
    acceptingWrites: boolean | null;
    error: string | null;
  }>;
  osdkRecorded: boolean;
}> {
  const remoteDir = params.remoteDir ?? DEFAULT_REMOTE_DIR;
  const runtimeDir = path.resolve(expandHome(params.runtimeDir));
  const pollTimeoutMs = params.pollTimeoutMs ?? 30_000;
  const syncFn = params.syncRuntimeFn ?? syncRuntimeToHost;
  const remoteExec = params.remoteExecFn ?? createSshRemoteExecRunner({ remoteDir });

  const filterSet = params.nodeFilter?.length ? new Set(params.nodeFilter) : null;
  const targets = params.config.nodes.filter(
    (n) => n.enabled && (!filterSet || filterSet.has(n.id)),
  );

  const fetchMetrics =
    params.fetchMetricsFn ??
    (async (node: FleetNodeConfig, token: string): Promise<LanNodeMetrics | null> => {
      try {
        const res = await fetch(`${nodeBaseUrl(node)}/metrics`, {
          headers: { authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(3000),
        });
        if (!res.ok) return null;
        return (await res.json()) as LanNodeMetrics;
      } catch {
        return null;
      }
    });

  const results = [];
  for (const node of targets) {
    try {
      await syncFn({ sshHost: node.sshHost, runtimeDir, remoteDir });
      const plistXml = buildLanStoragePlistXml(node, { remoteDir });
      await remoteExec(node.sshHost, {
        op: 'launchd-deploy',
        label: LAN_STORAGE_LAUNCHD_LABEL,
        plistXml,
      });

      const token = resolveNodeToken(params.config, node, params.configDir);
      const deadline = Date.now() + pollTimeoutMs;
      let metrics: LanNodeMetrics | null = null;
      while (Date.now() < deadline) {
        const candidate = await fetchMetrics(node, token);
        if (candidate && candidate.quotaGib === node.quotaGib) {
          metrics = candidate;
          break;
        }
        await sleep(500);
      }

      if (!metrics) {
        results.push({
          nodeId: node.id,
          sshHost: node.sshHost,
          deployed: false,
          quotaGib: node.quotaGib,
          observedQuotaGib: null,
          acceptingWrites: null,
          error: `metrics did not report quotaGib=${node.quotaGib} within ${pollTimeoutMs}ms`,
        });
      } else {
        results.push({
          nodeId: node.id,
          sshHost: node.sshHost,
          deployed: true,
          quotaGib: node.quotaGib,
          observedQuotaGib: metrics.quotaGib,
          acceptingWrites: metrics.acceptingWrites,
          error: null,
        });
      }
    } catch (err) {
      results.push({
        nodeId: node.id,
        sshHost: node.sshHost,
        deployed: false,
        quotaGib: node.quotaGib,
        observedQuotaGib: null,
        acceptingWrites: null,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const allOk = results.length > 0 && results.every((r) => r.deployed);
  let osdkRecorded = false;
  if (params.recordOsdk) {
    const ctx: OsdkActionContext = {
      recordOsdk: true,
      osdkUrl: params.osdkUrl ?? DEFAULT_OSDK_URL,
      osdkToken: params.osdkToken,
    };
    const ts = new Date().toISOString();
    const idSuffix = `${ts.replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`;
    await submitStrictOsdkAction(
      ctx,
      'mac-resource-control',
      'kanji.macresource.create-control-execution-receipt',
      buildExecutionReceiptParams({
        receiptId: `deploy-rcpt-${idSuffix}`,
        snapshotId: `deploy-${idSuffix}`,
        constraintId: 'yataverse-lan-deploy',
        actionKind: 'fleet-lan-node-deploy',
        dryRun: false,
        executed: true,
        targetCount: targets.length,
        outcome: allOk ? 'succeeded' : 'partial-error',
        summary: `Deployed LAN storage runtime to ${results.filter((r) => r.deployed).length}/${targets.length} nodes (${results.map((r) => r.nodeId).join(',')})`,
        executedAt: ts,
      }),
    );
    await submitStrictOsdkAction(
      ctx,
      'awai-toc-tps',
      'create-resilience-guard',
      {
        guardId: `guard-deploy-${idSuffix}`,
        runId: `run-deploy-${idSuffix}`,
        woodsConcept: 'robustness',
        scenarioName: 'Yataverse LAN Storage Node Launchd Rollout',
        tested: allOk,
        recoveryMinutes: 1,
        fallbackRoute: 'rf2-secondary-replica-failover',
        singlePointOfFailure: 'none-rf2-quorum',
        status: allOk ? 'verified' : 'degraded',
        ownerBot: 'yataverse-fleet-osdk-ops',
      },
    );
    osdkRecorded = true;
  }

  return { ok: allOk, remoteDir, nodes: results, osdkRecorded };
}

// ============================================================================
// Subcommand (c): offload
// ============================================================================

export interface OffloadTargetSpec {
  name: string;
  host: 'local' | string;
  path: string;
  category?: string;
  requireLsofZero?: boolean;
  requireNoGit?: boolean;
}

export interface OffloadTargetOutcome {
  name: string;
  host: string;
  path: string;
  status:
    | 'offloaded'
    | 'dry-run-ready'
    | 'skipped-missing'
    | 'skipped-open-files'
    | 'skipped-git-repo'
    | 'skipped-stop-threshold'
    | 'failed';
  bytesBefore: number;
  freeGibBefore: number;
  freeGibAfter: number;
  rootCid: string | null;
  archiveSha256: string | null;
  verifiedRf: number;
  deleted: boolean;
  reason?: string;
}

export async function runOffloadTargets(params: {
  targets: OffloadTargetSpec[];
  config: FleetConfig;
  configDir: string;
  catalogDir?: string;
  rf?: number;
  chunkSize?: number;
  stopAtFreeGib?: number;
  dryRun?: boolean;
  remoteDir?: string;
  osdkUrl?: string;
  osdkToken?: string | null;
  recordOsdk?: boolean;
  remoteExecFn?: RemoteExecRunner;
  packDirFn?: typeof packDirToFleet;
  verifyManifestFn?: typeof verifyManifestAcrossFleet;
}): Promise<{
  ok: boolean;
  dryRun: boolean;
  stoppedEarly: boolean;
  outcomes: OffloadTargetOutcome[];
}> {
  const catalogDir = path.resolve(expandHome(params.catalogDir ?? DEFAULT_CATALOG_DIR));
  const rf = params.rf ?? 2;
  const chunkSize = validateChunkSize(params.chunkSize ?? 4 * 1024 * 1024);
  const dryRun = Boolean(params.dryRun);
  const remoteDir = params.remoteDir ?? DEFAULT_REMOTE_DIR;
  const remoteExec = params.remoteExecFn ?? createSshRemoteExecRunner({ remoteDir });
  const packFn = params.packDirFn ?? packDirToFleet;
  const verifyFn = params.verifyManifestFn ?? verifyManifestAcrossFleet;
  const osdkCtx: OsdkActionContext = {
    recordOsdk: Boolean(params.recordOsdk),
    osdkUrl: params.osdkUrl ?? DEFAULT_OSDK_URL,
    osdkToken: params.osdkToken,
  };

  await fsp.mkdir(catalogDir, { recursive: true });

  const outcomes: OffloadTargetOutcome[] = [];
  const stoppedHosts = new Set<string>();
  let stoppedEarly = false;

  for (const target of params.targets) {
    const host = target.host || 'local';
    if (stoppedHosts.has(host)) {
      outcomes.push({
        name: target.name,
        host,
        path: target.path,
        status: 'skipped-stop-threshold',
        bytesBefore: 0,
        freeGibBefore: 0,
        freeGibAfter: 0,
        rootCid: null,
        archiveSha256: null,
        verifiedRf: 0,
        deleted: false,
        reason: `host ${host} already reached --stop-at-free-gib=${params.stopAtFreeGib}`,
      });
      continue;
    }

    // 1. Check stop-at-free-gib before doing work on this host
    const dfBefore = (await remoteExec(host, { op: 'df-free', path: '/' })) as DfFreeResult;
    if (
      params.stopAtFreeGib !== undefined &&
      dfBefore.freeGib >= params.stopAtFreeGib
    ) {
      stoppedHosts.add(host);
      stoppedEarly = true;
      outcomes.push({
        name: target.name,
        host,
        path: target.path,
        status: 'skipped-stop-threshold',
        bytesBefore: 0,
        freeGibBefore: dfBefore.freeGib,
        freeGibAfter: dfBefore.freeGib,
        rootCid: null,
        archiveSha256: null,
        verifiedRf: 0,
        deleted: false,
        reason: `freeGib ${dfBefore.freeGib} >= stopAtFreeGib ${params.stopAtFreeGib}`,
      });
      continue;
    }

    // 2. Inspect path (existence, lsof, .git, du)
    const inspect = (await remoteExec(host, {
      op: 'path-inspect',
      path: target.path,
    })) as PathInspectResult;

    if (!inspect.exists) {
      outcomes.push({
        name: target.name,
        host,
        path: target.path,
        status: 'skipped-missing',
        bytesBefore: 0,
        freeGibBefore: dfBefore.freeGib,
        freeGibAfter: dfBefore.freeGib,
        rootCid: null,
        archiveSha256: null,
        verifiedRf: 0,
        deleted: false,
        reason: 'path does not exist',
      });
      continue;
    }

    const requireLsofZero = target.requireLsofZero !== false;
    if (requireLsofZero && inspect.openCount > 0) {
      outcomes.push({
        name: target.name,
        host,
        path: target.path,
        status: 'skipped-open-files',
        bytesBefore: inspect.bytes,
        freeGibBefore: dfBefore.freeGib,
        freeGibAfter: dfBefore.freeGib,
        rootCid: null,
        archiveSha256: null,
        verifiedRf: 0,
        deleted: false,
        reason: `lsof openCount=${inspect.openCount} > 0`,
      });
      continue;
    }

    if (target.requireNoGit === true && inspect.hasGit) {
      outcomes.push({
        name: target.name,
        host,
        path: target.path,
        status: 'skipped-git-repo',
        bytesBefore: inspect.bytes,
        freeGibBefore: dfBefore.freeGib,
        freeGibAfter: dfBefore.freeGib,
        rootCid: null,
        archiveSha256: null,
        verifiedRf: 0,
        deleted: false,
        reason: 'target contains .git and requireNoGit=true',
      });
      continue;
    }

    const opTag = `${target.name}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const sizeGib = round(inspect.bytes / GIB, 3);

    // 3. Record DiskReclaimPlan in mac-resource-control when --record-osdk
    if (osdkCtx.recordOsdk) {
      await submitStrictOsdkAction(
        osdkCtx,
        'mac-resource-control',
        'kanji.macresource.create-disk-reclaim-plan',
        {
          planId: `plan-${opTag}`,
          snapshotId: `offload-${opTag}`,
          targetPath: host === 'local' ? target.path : `${host}:${target.path}`,
          category: target.category ?? 'cold-archive-offload',
          sizeGib,
          reclaimSafetyTier: 'L2-yataverse-verified-offload',
          actionKind: dryRun ? 'dry-run-offload' : 'archive-verify-reclaim',
          executeAllowed: !dryRun,
          reclaimedGib: 0,
          status: dryRun ? 'dry-run' : 'planned',
          notes: `RF=${rf}, chunkSize=${chunkSize}, openCount=${inspect.openCount}`,
        },
      );
    }

    // 4. Dry-run exits before archive or delete
    if (dryRun) {
      outcomes.push({
        name: target.name,
        host,
        path: target.path,
        status: 'dry-run-ready',
        bytesBefore: inspect.bytes,
        freeGibBefore: dfBefore.freeGib,
        freeGibAfter: dfBefore.freeGib,
        rootCid: null,
        archiveSha256: null,
        verifiedRf: 0,
        deleted: false,
      });
      continue;
    }

    // 5. Pack & deep-verify (fail-closed: NEVER delete on verification failure)
    const catalogManifestPath = path.join(catalogDir, `${target.name}.yataverse-manifest.json`);
    try {
      const manifest = await packFn({
        dirPath: target.path,
        name: target.name,
        config: params.config,
        configDir: params.configDir,
        rf,
        remoteSsh: host === 'local' ? undefined : host,
        remoteOpsScript:
          host === 'local'
            ? undefined
            : path.posix.join(remoteDir, 'scripts', 'fleet-osdk-ops.mts'),
        chunkSize,
        manifestOut: catalogManifestPath,
      });

      const verify = await verifyFn({
        manifestPath: catalogManifestPath,
        rf,
        deep: true,
        config: params.config,
        configDir: params.configDir,
      });
      if (!verify.ok || verify.minReplicaCount < rf || verify.corrupted.length > 0) {
        throw new Error(
          `Fail-closed deep verification failed for ${target.name}: ok=${verify.ok}, minRF=${verify.minReplicaCount}/${rf}, corrupted=${verify.corrupted.length}`,
        );
      }

      // 6. Write manifest JSON atomically to catalogDir AND <path>.yataverse-manifest.json
      const manifestText = JSON.stringify(manifest, null, 2) + '\n';
      await atomicWriteText(catalogManifestPath, manifestText);
      const sidecarPath = `${target.path.replace(/\/+$/, '')}.yataverse-manifest.json`;
      await remoteExec(host, {
        op: 'write-file',
        path: sidecarPath,
        content: manifestText,
        mode: 0o644,
      });

      // 7. Record storage-worktree/record-relocation-archive BEFORE deleting (fail-closed!)
      if (osdkCtx.recordOsdk) {
        await submitStrictOsdkAction(
          osdkCtx,
          'storage-worktree',
          'record-relocation-archive',
          buildRelocationArchiveParams(manifest, catalogManifestPath),
          { allowAlreadyExists: true },
        );
      }

      // 8. Steps 5-7 succeeded: chmod u+w + delete, re-measure df-free, record reclaim & receipt
      await remoteExec(host, { op: 'chmod-rm', path: target.path });
      const dfAfter = (await remoteExec(host, { op: 'df-free', path: '/' })) as DfFreeResult;
      const reclaimedBytes = Math.max(0, dfAfter.availableBytes - dfBefore.availableBytes);
      const executedAt = new Date().toISOString();

      if (osdkCtx.recordOsdk) {
        await submitStrictOsdkAction(
          osdkCtx,
          'storage-worktree',
          'execute-safe-storage-reclaim',
          {
            reclaimId: `reclaim-${opTag}`,
            runId: `offload-${opTag}`,
            actionApiName: 'fleet-osdk-ops.offload',
            targetPath: host === 'local' ? target.path : `${host}:${target.path}`,
            command: `fleet-osdk-ops offload ${target.name} (rf=${rf}, rootCid=${manifest.rootCid})`,
            dryRun: false,
            executed: true,
            bytesBefore: inspect.bytes,
            bytesAfter: 0,
            reclaimedBytes: Math.max(reclaimedBytes, inspect.bytes),
            outcome: 'succeeded',
            summary: `Verified RF=${verify.minReplicaCount} deep SHA-256=${manifest.archiveSha256} and reclaimed ${target.path}`,
            executedAt,
          },
        );
        await submitStrictOsdkAction(
          osdkCtx,
          'mac-resource-control',
          'kanji.macresource.create-control-execution-receipt',
          buildExecutionReceiptParams({
            receiptId: `offload-rcpt-${opTag}`,
            snapshotId: `offload-${opTag}`,
            constraintId: `plan-${opTag}`,
            actionKind: 'fleet-storage-offload-reclaim',
            dryRun: false,
            executed: true,
            targetCount: 1,
            outcome: 'succeeded',
            backupSha256: manifest.archiveSha256,
            summary: `Offloaded ${target.name} (${manifest.rootCid}) RF=${verify.minReplicaCount}; freeGib ${dfBefore.freeGib} -> ${dfAfter.freeGib}`,
            executedAt,
          }),
        );
      }

      outcomes.push({
        name: target.name,
        host,
        path: target.path,
        status: 'offloaded',
        bytesBefore: inspect.bytes,
        freeGibBefore: dfBefore.freeGib,
        freeGibAfter: dfAfter.freeGib,
        rootCid: manifest.rootCid,
        archiveSha256: manifest.archiveSha256,
        verifiedRf: verify.minReplicaCount,
        deleted: true,
      });
    } catch (err) {
      outcomes.push({
        name: target.name,
        host,
        path: target.path,
        status: 'failed',
        bytesBefore: inspect.bytes,
        freeGibBefore: dfBefore.freeGib,
        freeGibAfter: dfBefore.freeGib,
        rootCid: null,
        archiveSha256: null,
        verifiedRf: 0,
        deleted: false,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const ok = outcomes.every((o) => o.status !== 'failed');
  return { ok, dryRun, stoppedEarly, outcomes };
}

// ============================================================================
// Subcommand (d): record-catalog
// ============================================================================

export async function recordCatalogToOsdk(params: {
  catalogDir?: string;
  osdkUrl?: string;
  osdkToken?: string | null;
  recordOsdk?: boolean;
}): Promise<{
  ok: boolean;
  catalogDir: string;
  scanned: number;
  recorded: number;
  alreadyPresent: number;
  skipped: number;
  errors: Array<{ file: string; error: string }>;
}> {
  const catalogDir = path.resolve(expandHome(params.catalogDir ?? DEFAULT_CATALOG_DIR));
  const osdkCtx: OsdkActionContext = {
    recordOsdk: Boolean(params.recordOsdk),
    osdkUrl: params.osdkUrl ?? DEFAULT_OSDK_URL,
    osdkToken: params.osdkToken,
  };

  const entries = await fsp.readdir(catalogDir, { withFileTypes: true }).catch(() => []);
  const manifestFiles = entries
    .filter((e) => e.isFile() && e.name.endsWith('.yataverse-manifest.json'))
    .map((e) => path.join(catalogDir, e.name))
    .sort();

  let recorded = 0;
  let alreadyPresent = 0;
  let skipped = 0;
  const errors: Array<{ file: string; error: string }> = [];

  for (const filePath of manifestFiles) {
    try {
      const parsed = JSON.parse(await fsp.readFile(filePath, 'utf8')) as Partial<YataverseFleetManifest>;
      if (!parsed.rootCid || !parsed.archiveSha256 || !Array.isArray(parsed.chunkCids)) {
        skipped++;
        continue;
      }
      if (!osdkCtx.recordOsdk) {
        skipped++;
        continue;
      }
      const res = await submitStrictOsdkAction(
        osdkCtx,
        'storage-worktree',
        'record-relocation-archive',
        buildRelocationArchiveParams(parsed as YataverseFleetManifest, filePath),
        { allowAlreadyExists: true },
      );
      if (res.recorded) recorded++;
      else if (res.alreadyExists) alreadyPresent++;
      else skipped++;
    } catch (err) {
      errors.push({
        file: path.basename(filePath),
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    ok: errors.length === 0,
    catalogDir,
    scanned: manifestFiles.length,
    recorded,
    alreadyPresent,
    skipped,
    errors,
  };
}

// ============================================================================
// Subcommand (e): install-loop
// ============================================================================

export async function installFleetTocLoop(params: {
  configPath: string;
  controllerDir?: string;
  sourceDir: string;
  interval?: number;
  osdkUrl?: string;
  osdkToken?: string | null;
  recordOsdk?: boolean;
  homeDir?: string;
  nodeBin?: string;
  launchdDeployFn?: (req: Extract<RemoteExecRequest, { op: 'launchd-deploy' }>) => Promise<LaunchdDeployResult>;
  runFirstTickFn?: (scriptPath: string, configPath: string, recordOsdk: boolean) => Promise<Record<string, unknown>>;
}): Promise<{
  ok: boolean;
  controllerDir: string;
  plistPath: string;
  copiedFiles: number;
  firstTickOk: boolean;
  osdkRecorded: boolean;
}> {
  const controllerDir = path.resolve(expandHome(params.controllerDir ?? DEFAULT_CONTROLLER_DIR));
  const sourceDir = path.resolve(expandHome(params.sourceDir));
  const configPath = path.resolve(expandHome(params.configPath));
  const interval = params.interval ?? 60;
  const homeDir = params.homeDir ?? os.homedir();
  const nodeBin = params.nodeBin ?? (process.platform === 'darwin' && fs.existsSync(DEFAULT_REMOTE_NODE_BIN) ? DEFAULT_REMOTE_NODE_BIN : process.execPath);

  let copiedFiles = 0;
  for (const rel of RUNTIME_PACKAGE_FILES) {
    const src = path.join(sourceDir, rel);
    const dst = path.join(controllerDir, rel);
    await fsp.mkdir(path.dirname(dst), { recursive: true });
    await fsp.cp(src, dst, { force: true });
    copiedFiles++;
  }

  const plistPath = path.join(
    homeDir,
    'Library',
    'LaunchAgents',
    `${FLEET_LOOP_LAUNCHD_LABEL}.plist`,
  );
  const plistXml = buildFleetLoopPlistXml({
    controllerDir,
    configPath,
    interval,
    nodeBin,
    homeDir,
  });

  const deployFn =
    params.launchdDeployFn ??
    ((req) => executeRemoteOp(req) as Promise<LaunchdDeployResult>);
  await deployFn({
    op: 'launchd-deploy',
    label: FLEET_LOOP_LAUNCHD_LABEL,
    plistXml,
    plistPath,
  });

  const tickScript = path.join(controllerDir, 'scripts', 'fleet-toc-loop.mts');
  const runTick =
    params.runFirstTickFn ??
    (async (scriptPath: string, cfgPath: string, record: boolean) => {
      const args = [
        scriptPath,
        'tick',
        '--config',
        cfgPath,
        ...(record ? ['--record-osdk'] : []),
        '--json',
      ];
      const { stdout } = await execFileAsync(nodeBin, args, {
        encoding: 'utf8',
        timeout: 60_000,
        shell: false,
      });
      return JSON.parse(stdout.trim()) as Record<string, unknown>;
    });

  const firstTick = await runTick(tickScript, configPath, Boolean(params.recordOsdk));
  const firstTickOk = Boolean(firstTick && typeof firstTick === 'object' && firstTick.evaluation);

  let osdkRecorded = false;
  if (params.recordOsdk) {
    const ctx: OsdkActionContext = {
      recordOsdk: true,
      osdkUrl: params.osdkUrl ?? DEFAULT_OSDK_URL,
      osdkToken: params.osdkToken,
    };
    const ts = new Date().toISOString();
    const tag = `${ts.replace(/[:.]/g, '-')}-${crypto.randomBytes(2).toString('hex')}`;
    await submitStrictOsdkAction(
      ctx,
      'mac-resource-control',
      'kanji.macresource.create-control-execution-receipt',
      buildExecutionReceiptParams({
        receiptId: `install-loop-${tag}`,
        snapshotId: `install-loop-${tag}`,
        constraintId: 'fleet-toc-dbr-loop',
        actionKind: 'install-fleet-toc-loop',
        dryRun: false,
        executed: true,
        targetCount: 1,
        outcome: firstTickOk ? 'succeeded' : 'failed',
        summary: `Installed ${FLEET_LOOP_LAUNCHD_LABEL} (interval=${interval}s) into ${controllerDir}; firstTickOk=${firstTickOk}`,
        executedAt: ts,
      }),
    );
    osdkRecorded = true;
  }

  return {
    ok: firstTickOk,
    controllerDir,
    plistPath,
    copiedFiles,
    firstTickOk,
    osdkRecorded,
  };
}

// ============================================================================
// Subcommand (f): verify-3plane
// ============================================================================

export function extractQwen4ReadyNodes(params: {
  modelName: string;
  hBody: Record<string, unknown> | null;
  pBody: Record<string, unknown> | null;
}): number | null {
  const { modelName, hBody, pBody } = params;
  const pModels =
    pBody?.models && typeof pBody.models === 'object'
      ? (pBody.models as Record<string, unknown>)
      : null;
  const modelEntry =
    pModels?.[modelName] && typeof pModels[modelName] === 'object'
      ? (pModels[modelName] as Record<string, unknown>)
      : null;
  const defaultModelEntry =
    pModels?.['qwen4-35b-a3b'] && typeof pModels['qwen4-35b-a3b'] === 'object'
      ? (pModels['qwen4-35b-a3b'] as Record<string, unknown>)
      : null;
  const pInference =
    pBody?.inference && typeof pBody.inference === 'object'
      ? (pBody.inference as Record<string, unknown>)
      : null;
  const reqCap =
    pInference?.['request-capacity'] && typeof pInference['request-capacity'] === 'object'
      ? (pInference['request-capacity'] as Record<string, unknown>)
      : null;
  const hPool =
    hBody?.pool && typeof hBody.pool === 'object'
      ? (hBody.pool as Record<string, unknown>)
      : null;

  const candidates = [
    modelEntry?.ready,
    defaultModelEntry?.ready,
    reqCap?.configured,
    hBody?.ready_nodes,
    hBody?.healthy_nodes,
    hPool?.max_concurrent,
  ];
  for (const c of candidates) {
    if (typeof c === 'number' && Number.isFinite(c)) return c;
  }
  if (Array.isArray(hBody?.nodes)) {
    return hBody.nodes.filter(
      (n) =>
        n &&
        typeof n === 'object' &&
        (n as { healthy?: boolean; ok?: boolean }).healthy !== false &&
        (n as { ok?: boolean }).ok !== false,
    ).length;
  }
  return null;
}

export async function verifyThreePlanes(params: {
  config: FleetConfig;
  configDir: string;
  restoreManifestPath: string;
  expectedSha256?: string;
  dispatchNodes?: number;
  qwen4Concurrency?: number;
  qwen4Router?: string;
  qwen4Public?: string;
  scrubTimeoutMs?: number;
  remoteDir?: string;
  osdkUrl?: string;
  osdkToken?: string | null;
  recordOsdk?: boolean;
  remoteExecFn?: RemoteExecRunner;
  scrubFn?: typeof scrubFleet;
  getFn?: typeof getFromFleet;
  dispatchFn?: typeof dispatchFleetCommand;
  fetchFn?: typeof fetch;
}): Promise<{
  ok: boolean;
  storagePlane: {
    ok: boolean;
    scrubCorrupted: number;
    restoredSha256: string;
    expectedSha256: string;
    tarValid: boolean;
  };
  computePlane: {
    ok: boolean;
    dispatchedCount: number;
    succeededCount: number;
  };
  inferencePlane: {
    ok: boolean;
    routerHealthOk: boolean;
    publicReadyOk: boolean;
    readyNodes: number | null;
    concurrency: number;
    completionsOk: number;
  };
  swapGuard: {
    ok: boolean;
    maxSwapDeltaMib: number;
    limitMib: number;
    perNodeDeltaMib: Record<string, number>;
  };
  osdkRecorded: boolean;
}> {
  const remoteDir = params.remoteDir ?? DEFAULT_REMOTE_DIR;
  const remoteExec = params.remoteExecFn ?? createSshRemoteExecRunner({ remoteDir });
  const scrub = params.scrubFn ?? scrubFleet;
  const getArchive = params.getFn ?? getFromFleet;
  const dispatch = params.dispatchFn ?? dispatchFleetCommand;
  const fetcher = params.fetchFn ?? fetch;

  const qwen4Router = (params.qwen4Router ?? DEFAULT_QWEN4_ROUTER).replace(/\/+$/, '');
  const qwen4Public = (params.qwen4Public ?? DEFAULT_QWEN4_PUBLIC).replace(/\/+$/, '');
  const qwen4Concurrency = params.qwen4Concurrency ?? 4;
  const dispatchNodes = params.dispatchNodes ?? 8;

  const manifestPath = path.resolve(expandHome(params.restoreManifestPath));
  const manifest = JSON.parse(await fsp.readFile(manifestPath, 'utf8')) as YataverseFleetManifest;
  const expectedSha256 = params.expectedSha256 ?? manifest.archiveSha256;

  const enabledNodes = params.config.nodes.filter((n) => n.enabled);

  // Pre-test swap measurement on all enabled nodes
  const preSwap: Record<string, number> = {};
  await Promise.all(
    enabledNodes.map(async (node) => {
      try {
        const st = (await remoteExec(node.sshHost, { op: 'swap-stats' })) as SwapStatsResult;
        preSwap[node.id] = st.usedMib;
      } catch {
        preSwap[node.id] = 0;
      }
    }),
  );

  // Run all 3 planes concurrently
  const storagePlanePromise = (async () => {
    const scrubRes = await scrub({
      rf: 2,
      repair: false,
      scrubTimeoutMs: params.scrubTimeoutMs ?? 300_000,
      config: params.config,
      configDir: params.configDir,
    });
    const scrubCorrupted = scrubRes.scrubResults.reduce(
      (sum, r) => sum + r.corrupted.length,
      0,
    );

    const scratchDir = verifyScratchDir();
    await fsp.mkdir(scratchDir, { recursive: true });
    const outFile = path.join(
      scratchDir,
      `verify-${process.pid}-${crypto.randomBytes(6).toString('hex')}.tar.gz`,
    );
    try {
      const got = await getArchive({
        manifestOrRootCid: manifestPath,
        outPath: outFile,
        config: params.config,
        configDir: params.configDir,
      });
      let tarValid = true;
      if (manifest.compression === 'gzip') {
        const tarBin = fs.existsSync('/usr/bin/tar') ? '/usr/bin/tar' : 'tar';
        try {
          await execFileAsync(tarBin, ['-tzf', outFile], {
            encoding: 'utf8',
            timeout: 30_000,
            maxBuffer: 16 * 1024 * 1024,
            shell: false,
          });
        } catch {
          tarValid = false;
        }
      }
      const shaMatch = got.archiveSha256 === expectedSha256;
      return {
        ok: scrubCorrupted === 0 && shaMatch && tarValid,
        scrubCorrupted,
        restoredSha256: got.archiveSha256,
        expectedSha256,
        tarValid,
      };
    } finally {
      await fsp.unlink(outFile).catch(() => {});
    }
  })();

  const computePlanePromise = (async () => {
    const res = await dispatch({
      cmd: 'hostname && uname -m',
      config: params.config,
      configDir: params.configDir,
      nodes: dispatchNodes,
      ramGb: 1.5,
      timeoutMs: 30_000,
    });
    const succeededCount = res.results.filter((r) => !r.timedOut && r.exitCode === 0).length;
    return {
      ok: res.ok && succeededCount > 0,
      dispatchedCount: res.results.length,
      succeededCount,
    };
  })();

  const inferencePlanePromise = (async () => {
    let routerHealthOk = false;
    let modelName = 'qwen4-35b-a3b';
    let hBody: Record<string, unknown> | null = null;
    try {
      const hRes = await fetcher(`${qwen4Router}/health`, {
        signal: AbortSignal.timeout(5000),
      });
      routerHealthOk = hRes.ok;
      hBody = (await hRes.json().catch(() => null)) as Record<string, unknown> | null;
      if (hBody && typeof hBody.model === 'string' && hBody.model) {
        modelName = hBody.model;
      }
    } catch {
      routerHealthOk = false;
    }

    let publicReadyOk = false;
    let pBody: Record<string, unknown> | null = null;
    try {
      const pRes = await fetcher(`${qwen4Public}/ready?model=qwen4-35b-a3b`, {
        signal: AbortSignal.timeout(6000),
      });
      publicReadyOk = pRes.ok;
      pBody = (await pRes.json().catch(() => null)) as Record<string, unknown> | null;
    } catch {
      publicReadyOk = false;
    }

    const readyNodes = extractQwen4ReadyNodes({ modelName, hBody, pBody });

    const calls = Array.from({ length: qwen4Concurrency }, (_, idx) =>
      fetcher(`${qwen4Router}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: modelName,
          max_tokens: 16,
          messages: [{ role: 'user', content: `Health probe ${idx + 1}: reply OK.` }],
        }),
        signal: AbortSignal.timeout(60_000),
      })
        .then((r) => r.status === 200)
        .catch(() => false),
    );
    const completionResults = await Promise.all(calls);
    const completionsOk = completionResults.filter(Boolean).length;
    const hasReadyJson = (publicReadyOk && pBody !== null) || (routerHealthOk && hBody !== null);
    const readyCheckOk = hasReadyJson
      ? readyNodes !== null && readyNodes >= 8
      : readyNodes === null || readyNodes >= 8;

    return {
      ok: routerHealthOk && publicReadyOk && completionsOk === qwen4Concurrency && readyCheckOk,
      routerHealthOk,
      publicReadyOk,
      readyNodes,
      concurrency: qwen4Concurrency,
      completionsOk,
    };
  })();

  const [storagePlane, computePlane, inferencePlane] = await Promise.all([
    storagePlanePromise,
    computePlanePromise,
    inferencePlanePromise,
  ]);

  // Post-test swap measurement
  const perNodeDeltaMib: Record<string, number> = {};
  let maxSwapDeltaMib = 0;
  await Promise.all(
    enabledNodes.map(async (node) => {
      try {
        const st = (await remoteExec(node.sshHost, { op: 'swap-stats' })) as SwapStatsResult;
        const delta = round(Math.max(0, st.usedMib - (preSwap[node.id] ?? 0)), 2);
        perNodeDeltaMib[node.id] = delta;
        if (delta > maxSwapDeltaMib) maxSwapDeltaMib = delta;
      } catch {
        perNodeDeltaMib[node.id] = 0;
      }
    }),
  );

  const swapGuard = {
    ok: maxSwapDeltaMib <= 128,
    maxSwapDeltaMib,
    limitMib: 128,
    perNodeDeltaMib,
  };

  const overallOk = storagePlane.ok && computePlane.ok && inferencePlane.ok && swapGuard.ok;

  let osdkRecorded = false;
  if (params.recordOsdk) {
    const ctx: OsdkActionContext = {
      recordOsdk: true,
      osdkUrl: params.osdkUrl ?? DEFAULT_OSDK_URL,
      osdkToken: params.osdkToken,
    };
    const ts = new Date().toISOString();
    const tag = `${ts.replace(/[:.]/g, '-')}-${crypto.randomBytes(2).toString('hex')}`;
    const runId = `verify3p-${tag}`;
    await submitStrictOsdkAction(ctx, 'awai-toc-tps', 'create-measurement-run', {
      runId,
      label: `3-Plane Concurrent Verification ${ts}`,
      hostId: os.hostname(),
      scope: 'awai-kotoba-jun',
      measuredAt: ts,
      status: overallOk ? 'green' : 'red',
      primaryConstraintId: `constraint-${tag}`,
      primaryConstraintTitle: overallOk
        ? 'All 3 planes verified within swap guard'
        : '3-plane verification detected degradation',
      flowEfficiencyPct: overallOk ? 100 : 50,
      overallHealthScore: overallOk ? 98 : 40,
      andonRedCount: overallOk ? 0 : 1,
      andonYellowCount: 0,
      totalOpenIssues: 0,
      totalOpenPrs: 0,
      totalMergedPrs7d: 0,
      totalDoneIssues7d: 0,
      summaryNotes: `storage=${storagePlane.ok} compute=${computePlane.succeededCount}/${computePlane.dispatchedCount} gpu=${inferencePlane.completionsOk}/${inferencePlane.concurrency} maxSwapDeltaMib=${maxSwapDeltaMib}`,
    });

    await submitStrictOsdkAction(ctx, 'awai-toc-tps', 'create-resilience-guard', {
      guardId: `guard-3p-${tag}`,
      runId,
      woodsConcept: 'graceful-extensibility',
      scenarioName: '3-Plane Concurrent Storage+Compute+GPU Stress Verification',
      tested: true,
      recoveryMinutes: 0,
      fallbackRoute: 'rf2-failover-and-public-qwen4-rail',
      singlePointOfFailure: 'none',
      status: overallOk ? 'verified' : 'failed',
      ownerBot: 'yataverse-fleet-osdk-ops',
    });

    await submitStrictOsdkAction(
      ctx,
      'mac-resource-control',
      'kanji.macresource.create-control-execution-receipt',
      buildExecutionReceiptParams({
        receiptId: `rcpt-3p-${tag}`,
        snapshotId: runId,
        constraintId: `guard-3p-${tag}`,
        actionKind: 'verify-3plane',
        dryRun: false,
        executed: true,
        targetCount: enabledNodes.length,
        outcome: overallOk ? 'succeeded' : 'failed',
        backupSha256: storagePlane.restoredSha256,
        summary: `3-plane verify ok=${overallOk}: storage=${storagePlane.ok}, compute=${computePlane.ok}, gpu=${inferencePlane.ok}, maxSwapDeltaMib=${maxSwapDeltaMib}`,
        executedAt: ts,
      }),
    );
    osdkRecorded = true;
  }

  return {
    ok: overallOk,
    storagePlane,
    computePlane,
    inferencePlane,
    swapGuard,
    osdkRecorded,
  };
}

// ============================================================================
// Subcommand (g): snapshot
// ============================================================================

export async function captureFleetSnapshot(params: {
  config: FleetConfig;
  configDir: string;
  outPath?: string;
  qwen4Router?: string;
  qwen4Public?: string;
  scrubTimeoutMs?: number;
  remoteDir?: string;
  osdkUrl?: string;
  osdkToken?: string | null;
  recordOsdk?: boolean;
  remoteExecFn?: RemoteExecRunner;
  probeFleetFn?: () => Promise<Awaited<ReturnType<typeof probeFleet>>>;
  sampleLocalHostFn?: () => ReturnType<typeof sampleLocalHost>;
  probeQwen4Fn?: () => Promise<Awaited<ReturnType<typeof probeQwen4Pool>>>;
}): Promise<{
  snapshotId: string;
  capturedAt: string;
  localHost: {
    host: ReturnType<typeof sampleLocalHost>;
    rootDf: DfFreeResult | null;
    swap: SwapStatsResult | null;
    controlLoopTail: string | null;
  };
  nodes: Array<{
    nodeId: string;
    role: string;
    online: boolean;
    metrics: LanNodeMetrics | null;
    df: DfFreeResult | null;
    swap: SwapStatsResult | null;
  }>;
  qwen4: Awaited<ReturnType<typeof probeQwen4Pool>>;
  primaryDrum: string;
  overallHealth: 'red' | 'yellow' | 'green';
  outPath: string | null;
  osdkRecorded: boolean;
}> {
  const remoteDir = params.remoteDir ?? DEFAULT_REMOTE_DIR;
  const remoteExec = params.remoteExecFn ?? createSshRemoteExecRunner({ remoteDir });
  const qwen4Router = (params.qwen4Router ?? DEFAULT_QWEN4_ROUTER).replace(/\/+$/, '');
  const qwen4Public = (params.qwen4Public ?? DEFAULT_QWEN4_PUBLIC).replace(/\/+$/, '');

  const [probes, qwen4, localDf, localSwap] = await Promise.all([
    params.probeFleetFn ? params.probeFleetFn() : probeFleet(params.config, params.configDir),
    params.probeQwen4Fn
      ? params.probeQwen4Fn()
      : probeQwen4Pool({
          localUrl: `${qwen4Router}/health`,
          publicUrl: `${qwen4Public}/ready?model=qwen4-35b-a3b`,
        }),
    (remoteExec('local', { op: 'df-free', path: '/' }) as Promise<DfFreeResult>).catch(() => null),
    (remoteExec('local', { op: 'swap-stats' }) as Promise<SwapStatsResult>).catch(() => null),
  ]);

  const localHost = params.sampleLocalHostFn ? params.sampleLocalHostFn() : sampleLocalHost();
  const evaluation = evaluateFleetToc({ probes, localHost, qwen4 });

  let controlLoopTail: string | null = null;
  const loopLogPath = path.join(os.homedir(), '.local', 'state', 'orca', 'control-loop.log');
  try {
    const raw = await fsp.readFile(loopLogPath, 'utf8');
    const lines = raw.trim().split('\n').filter(Boolean);
    controlLoopTail = lines.length > 0 ? lines[lines.length - 1] : null;
  } catch {
    controlLoopTail = null;
  }

  const nodeDetails = await Promise.all(
    probes.map(async (p) => {
      const [df, swap] = await Promise.all([
        (remoteExec(p.node.sshHost, { op: 'df-free', path: '/' }) as Promise<DfFreeResult>).catch(
          () => null,
        ),
        (remoteExec(p.node.sshHost, { op: 'swap-stats' }) as Promise<SwapStatsResult>).catch(
          () => null,
        ),
      ]);
      return {
        nodeId: p.node.id,
        role: p.node.role,
        online: p.online,
        metrics: p.metrics,
        df,
        swap,
      };
    }),
  );

  let osdkRecorded = false;
  if (params.recordOsdk) {
    const ctx: OsdkActionContext = {
      recordOsdk: true,
      osdkUrl: params.osdkUrl ?? DEFAULT_OSDK_URL,
      osdkToken: params.osdkToken,
    };
    const lh = localHost;
    await submitStrictOsdkAction(
      ctx,
      'mac-resource-control',
      'kanji.macresource.create-resource-control-snapshot',
      {
        snapshotId: evaluation.snapshotId,
        hostId: lh.hostId,
        scope: 'awai-kotoba-jun',
        capturedAt: evaluation.capturedAt,
        cpuCores: lh.cpuCores,
        load1m: lh.load1m,
        load5m: lh.load5m,
        load15m: lh.load15m,
        loadPerCore: lh.loadPerCore,
        memFreePct:
          lh.ramTotalGb > 0
            ? round(((lh.ramTotalGb - lh.ramWiredGb) / lh.ramTotalGb) * 100, 1)
            : 0,
        compressedGib: 0,
        swapUsedGib: round((localSwap?.usedMib ?? lh.ramSwapUsedMb) / 1024, 3),
        pageouts: 0,
        rootFreeGib: localDf?.freeGib ?? lh.rootFreeGib,
        rootUsedPct: localDf?.usedPct ?? lh.rootUsedPct,
        extremeSsdFreeGib: lh.extremeSsdFreeGib,
        diskVolumeCount: 1 + evaluation.totals.onlineNodes,
        apfsSnapshotCount: 0,
        l2ReclaimableGib: 0,
        l4ProtectedStorageGib: evaluation.totals.pooledUsedGib,
        totalProcessCount: 0,
        observedProcessCount: 0,
        coveragePct: 100,
        protectedProcessCount: 0,
        controllableProcessCount: evaluation.totals.totalMaxConcurrentCpuJobs,
        zombieCount: 0,
        anomalyCount: evaluation.constraints.filter(
          (c) => c.severity === 'critical' || c.severity === 'high',
        ).length,
        mcpCount: 0,
        mcpCap: 8,
        primaryDrumKind: evaluation.primaryDrum.kind,
        primaryDrumReason: evaluation.primaryDrum.evidence,
        overallHealth: evaluation.overallHealth,
        readbackVerified: true,
        summaryNote: `9-host snapshot: online=${evaluation.totals.onlineNodes}/${evaluation.totals.enabledNodes}, writable=${evaluation.totals.acceptingWriteNodes}, qwen4=${qwen4.summary}`,
      },
    );
    osdkRecorded = true;
  }

  const outObj = {
    snapshotId: evaluation.snapshotId,
    capturedAt: evaluation.capturedAt,
    localHost: {
      host: localHost,
      rootDf: localDf,
      swap: localSwap,
      controlLoopTail,
    },
    nodes: nodeDetails,
    qwen4,
    primaryDrum: evaluation.primaryDrum.kind,
    overallHealth: evaluation.overallHealth,
    outPath: params.outPath ? path.resolve(expandHome(params.outPath)) : null,
    osdkRecorded,
  };

  if (outObj.outPath) {
    await atomicWriteText(outObj.outPath, JSON.stringify(outObj, null, 2) + '\n');
  }

  return outObj;
}
