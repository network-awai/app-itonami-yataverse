#!/usr/bin/env node
/**
 * AWAI-4820 (Slice 2B): Typed systemd unit/timer renderer & installer for
 * `gad` (`100.82.98.110`) continuous Yataverse B2 Git mirror sync.
 *
 * Defaults strictly to `validate-only` (renders and checks unit/timer text
 * with zero filesystem writes and zero SSH execution). Zero `.sh` / `.mjs`.
 *
 * Usage:
 *   node scripts/git-mirror-gad-install.mts [--check-templates] [--format json|text]
 *   node scripts/git-mirror-gad-install.mts --execute --systemd-user-dir <dir> [--format json|text]
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_MAX_CHAIN_DEPTH, GitMirrorError, sha256Json } from '../src/git-mirror.mts';
import { DEFAULT_DELTA_MAX_REPOS, DEFAULT_RATE_LIMIT_FLOOR } from '../src/git-mirror-delta.mts';

export const GAD_INSTALL_SCHEMA = 'yataverse.git-mirror.gad-install/v1' as const;
export const DEFAULT_GAD_WORK_DIR = '/home/gad/.local/share/yataverse-git-mirror/app-itonami-yataverse' as const;
export const DEFAULT_GAD_ENV_FILE = '/home/gad/.config/yataverse/git-mirror-b2.env' as const;
export const DEFAULT_GAD_ALLOWLIST_FILE = '/home/gad/.config/yataverse/git-mirror-allowlist.txt' as const;
export const DEFAULT_GAD_STATE_DIR = '/home/gad/.local/state/yataverse-git-mirror' as const;
export const DEFAULT_GAD_SCRATCH_DIR = '/home/gad/.local/state/yataverse-git-mirror/scratch' as const;
export const DEFAULT_GAD_LOG_FILE = '/home/gad/.local/state/yataverse-git-mirror/logs/git-mirror-sync.log' as const;

const EMBEDDED_SECRET_RE = /(?:ghp_|gho_|ghu_|ghs_|ghr_|github_pat_|applicationKey=|AWS4-HMAC-SHA256|Bearer\s+[A-Za-z0-9._-]{16,}|PRIVATE KEY)/i;
const SHELL_OR_MJS_REF_RE = /\.(?:sh|mjs)\b/i;

export interface GadInstallOptions {
  readonly workDir?: string;
  readonly envFile?: string;
  readonly allowlistFile?: string;
  readonly stateDir?: string;
  readonly scratchDir?: string;
  readonly logFile?: string;
  readonly maxRepos?: number;
  readonly maxChainDepth?: number;
  readonly rateLimitFloor?: number;
  readonly intervalMinutes?: number;
  readonly randomizedDelaySec?: number;
}

function assertSafeLinuxPath(p: string, label: string): string {
  if (typeof p !== 'string' || !p.trim()) {
    throw new GitMirrorError('gad-invalid-path', `${label} must be non-empty`);
  }
  const trimmed = p.trim();
  if (!trimmed.startsWith('/')) {
    throw new GitMirrorError('gad-invalid-path', `${label} must be an absolute path: ${trimmed}`);
  }
  if (trimmed === '/' || trimmed.includes('..') || /[\s\0-\x1f]/.test(trimmed)) {
    throw new GitMirrorError('gad-unsafe-path', `${label} is unsafe: ${trimmed}`);
  }
  if (trimmed.startsWith('/Users/') || trimmed.startsWith('/System/') || trimmed.startsWith('/Library/')) {
    throw new GitMirrorError('gad-macos-path-forbidden', `${label} must target Linux gad storage, not macOS APFS: ${trimmed}`);
  }
  return trimmed;
}

export function renderGadSystemdService(opts: GadInstallOptions = {}): string {
  const workDir = assertSafeLinuxPath(opts.workDir ?? DEFAULT_GAD_WORK_DIR, 'workDir');
  const envFile = assertSafeLinuxPath(opts.envFile ?? DEFAULT_GAD_ENV_FILE, 'envFile');
  const allowlistFile = assertSafeLinuxPath(opts.allowlistFile ?? DEFAULT_GAD_ALLOWLIST_FILE, 'allowlistFile');
  const stateDir = assertSafeLinuxPath(opts.stateDir ?? DEFAULT_GAD_STATE_DIR, 'stateDir');
  const scratchDir = assertSafeLinuxPath(opts.scratchDir ?? DEFAULT_GAD_SCRATCH_DIR, 'scratchDir');
  const logFile = assertSafeLinuxPath(opts.logFile ?? DEFAULT_GAD_LOG_FILE, 'logFile');
  const maxRepos = opts.maxRepos ?? DEFAULT_DELTA_MAX_REPOS;
  const maxChainDepth = opts.maxChainDepth ?? DEFAULT_MAX_CHAIN_DEPTH;
  const rateLimitFloor = opts.rateLimitFloor ?? DEFAULT_RATE_LIMIT_FLOOR;

  if (!Number.isSafeInteger(maxRepos) || maxRepos < 1) {
    throw new GitMirrorError('gad-invalid-option', `maxRepos must be >= 1, got ${String(maxRepos)}`);
  }
  if (!Number.isSafeInteger(maxChainDepth) || maxChainDepth < 1) {
    throw new GitMirrorError('gad-invalid-option', `maxChainDepth must be >= 1, got ${String(maxChainDepth)}`);
  }
  if (!Number.isSafeInteger(rateLimitFloor) || rateLimitFloor < 0) {
    throw new GitMirrorError('gad-invalid-option', `rateLimitFloor must be >= 0, got ${String(rateLimitFloor)}`);
  }

  return [
    '[Unit]',
    'Description=Yataverse Backblaze B2 Git bundle/CARv2 delta sync (AWAI-4820)',
    'After=network-online.target',
    'Wants=network-online.target',
    '',
    '[Service]',
    'Type=oneshot',
    `WorkingDirectory=${workDir}`,
    `EnvironmentFile=${envFile}`,
    `ExecStart=/usr/bin/env node --no-warnings scripts/git-mirror-sync.mts sync-b2 --execute --allowlist-file ${allowlistFile} --max-repos ${maxRepos} --max-chain-depth ${maxChainDepth} --rate-limit-floor ${rateLimitFloor} --scratch-dir ${scratchDir} --format json`,
    'TimeoutStartSec=15min',
    'Nice=10',
    'UMask=0077',
    'NoNewPrivileges=true',
    'PrivateTmp=true',
    'ProtectSystem=strict',
    `ReadWritePaths=${stateDir}`,
    `StandardOutput=append:${logFile}`,
    `StandardError=append:${logFile}`,
    '',
  ].join('\n');
}

export function renderGadSystemdTimer(opts: GadInstallOptions = {}): string {
  const intervalMinutes = opts.intervalMinutes ?? 30;
  const randomizedDelaySec = opts.randomizedDelaySec ?? 120;
  if (!Number.isSafeInteger(intervalMinutes) || intervalMinutes < 5) {
    throw new GitMirrorError('gad-invalid-option', `intervalMinutes must be >= 5, got ${String(intervalMinutes)}`);
  }
  if (!Number.isSafeInteger(randomizedDelaySec) || randomizedDelaySec < 0) {
    throw new GitMirrorError('gad-invalid-option', `randomizedDelaySec must be >= 0, got ${String(randomizedDelaySec)}`);
  }

  return [
    '[Unit]',
    `Description=Run Yataverse B2 Git mirror delta sync every ${intervalMinutes} minutes on gad (AWAI-4820)`,
    '',
    '[Timer]',
    'Unit=git-mirror-sync.service',
    'OnBootSec=5min',
    `OnUnitActiveSec=${intervalMinutes}min`,
    `RandomizedDelaySec=${randomizedDelaySec}`,
    'Persistent=true',
    '',
    '[Install]',
    'WantedBy=timers.target',
    '',
  ].join('\n');
}

export interface GadInstallValidationResult {
  readonly schema: typeof GAD_INSTALL_SCHEMA;
  readonly ok: true;
  readonly mode: 'validate-only' | 'execute';
  readonly targetHost: 'gad (100.82.98.110)';
  readonly zeroShellOrMjs: true;
  readonly zeroEmbeddedSecrets: true;
  readonly systemdSectionsValid: true;
  readonly templatesMatched: boolean | null;
  readonly serviceUnit: string;
  readonly timerUnit: string;
  readonly writtenFiles: readonly string[];
  readonly operatorActivationSteps: readonly string[];
  readonly inputsDigest: string;
  readonly receiptDigest: string;
}

export function validateGadInstallPlan(
  opts: GadInstallOptions & { checkTemplates?: boolean; templatesDir?: string } = {},
): GadInstallValidationResult {
  const serviceUnit = renderGadSystemdService(opts);
  const timerUnit = renderGadSystemdTimer(opts);
  const combined = `${serviceUnit}\n${timerUnit}`;

  if (SHELL_OR_MJS_REF_RE.test(combined)) {
    throw new GitMirrorError('gad-shell-or-mjs-forbidden', 'Rendered systemd units must not reference .sh or .mjs files');
  }
  if (EMBEDDED_SECRET_RE.test(combined)) {
    throw new GitMirrorError('gad-secret-detected', 'Rendered systemd units must not embed secrets or credentials');
  }
  if (!serviceUnit.includes('[Unit]') || !serviceUnit.includes('[Service]')) {
    throw new GitMirrorError('gad-invalid-unit', 'Service unit missing [Unit] or [Service]');
  }
  if (!timerUnit.includes('[Unit]') || !timerUnit.includes('[Timer]') || !timerUnit.includes('[Install]')) {
    throw new GitMirrorError('gad-invalid-unit', 'Timer unit missing [Unit], [Timer], or [Install]');
  }

  let templatesMatched: boolean | null = null;
  if (opts.checkTemplates) {
    const dir = opts.templatesDir ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../ops/git-mirror');
    const diskService = fs.readFileSync(path.join(dir, 'git-mirror-sync.service'), 'utf8');
    const diskTimer = fs.readFileSync(path.join(dir, 'git-mirror-sync.timer'), 'utf8');
    templatesMatched = diskService === serviceUnit && diskTimer === timerUnit;
    if (!templatesMatched) {
      throw new GitMirrorError('gad-template-drift', `Checked-in templates under ${dir} do not match rendered defaults`);
    }
  }

  const inputsDigest = sha256Json({ schema: GAD_INSTALL_SCHEMA, opts: { ...opts, templatesDir: undefined } });
  const receiptDigest = sha256Json({
    schema: GAD_INSTALL_SCHEMA,
    ok: true,
    serviceSha256: sha256Json(serviceUnit),
    timerSha256: sha256Json(timerUnit),
    templatesMatched,
    inputsDigest,
  });

  return {
    schema: GAD_INSTALL_SCHEMA,
    ok: true,
    mode: 'validate-only',
    targetHost: 'gad (100.82.98.110)',
    zeroShellOrMjs: true,
    zeroEmbeddedSecrets: true,
    systemdSectionsValid: true,
    templatesMatched,
    serviceUnit,
    timerUnit,
    writtenFiles: [],
    operatorActivationSteps: [
      'Provision mode 0600 /home/gad/.config/yataverse/git-mirror-b2.env with prefix-scoped B2 credentials (never in Git)',
      'Create /home/gad/.config/yataverse/git-mirror-allowlist.txt with canary owned repos',
      'systemctl --user daemon-reload && systemctl --user enable --now git-mirror-sync.timer',
    ],
    inputsDigest,
    receiptDigest,
  };
}

function atomicWrite(filePath: string, text: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

export function runGadInstallCli(argv: readonly string[]): number {
  let format = 'text';
  try {
    const flags = new Map<string, string>();
    const bools = new Set<string>();
    const boolKeys = new Set(['execute', 'check-templates', 'help']);
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--')) continue;
      const eq = a.indexOf('=');
      const key = eq >= 0 ? a.slice(2, eq) : a.slice(2);
      if (eq >= 0) {
        flags.set(key, a.slice(eq + 1));
      } else if (boolKeys.has(key)) {
        bools.add(key);
      } else {
        const next = argv[++i];
        if (next === undefined) throw new GitMirrorError('missing-flag-value', `Missing value for --${key}`);
        flags.set(key, next);
      }
    }
    format = flags.get('format') ?? 'text';
    if (bools.has('help')) {
      process.stdout.write('Usage: node scripts/git-mirror-gad-install.mts [--check-templates] [--execute --systemd-user-dir <dir>] [--format json|text]\n');
      return 0;
    }

    const opts: GadInstallOptions & { checkTemplates?: boolean } = {
      ...(flags.has('work-dir') ? { workDir: flags.get('work-dir') } : {}),
      ...(flags.has('env-file') ? { envFile: flags.get('env-file') } : {}),
      ...(flags.has('allowlist-file') ? { allowlistFile: flags.get('allowlist-file') } : {}),
      ...(flags.has('state-dir') ? { stateDir: flags.get('state-dir') } : {}),
      ...(flags.has('scratch-dir') ? { scratchDir: flags.get('scratch-dir') } : {}),
      ...(flags.has('log-file') ? { logFile: flags.get('log-file') } : {}),
      ...(flags.has('max-repos') ? { maxRepos: Number(flags.get('max-repos')) } : {}),
      ...(flags.has('max-chain-depth') ? { maxChainDepth: Number(flags.get('max-chain-depth')) } : {}),
      ...(flags.has('rate-limit-floor') ? { rateLimitFloor: Number(flags.get('rate-limit-floor')) } : {}),
      ...(flags.has('interval-minutes') ? { intervalMinutes: Number(flags.get('interval-minutes')) } : {}),
      checkTemplates: bools.has('check-templates'),
    };

    const validated = validateGadInstallPlan(opts);
    let result: GadInstallValidationResult = validated;
    if (bools.has('execute')) {
      const targetDirRaw = flags.get('systemd-user-dir');
      if (!targetDirRaw) {
        throw new GitMirrorError('missing-required-flag', '--systemd-user-dir is required with --execute');
      }
      const targetDir = path.resolve(targetDirRaw);
      if (targetDir === path.parse(targetDir).root) {
        throw new GitMirrorError('gad-unsafe-path', '--systemd-user-dir cannot be filesystem root');
      }
      const servicePath = path.join(targetDir, 'git-mirror-sync.service');
      const timerPath = path.join(targetDir, 'git-mirror-sync.timer');
      atomicWrite(servicePath, validated.serviceUnit);
      atomicWrite(timerPath, validated.timerUnit);
      result = {
        ...validated,
        mode: 'execute',
        writtenFiles: [servicePath, timerPath],
      };
    }

    if (format === 'json') {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      process.stdout.write(`ok: true\nmode: ${result.mode}\ntemplatesMatched: ${String(result.templatesMatched)}\nreceiptDigest: ${result.receiptDigest}\n`);
    }
    return 0;
  } catch (err) {
    const code = err instanceof GitMirrorError ? err.code : 'gad-install-error';
    const message = err instanceof Error ? err.message : String(err);
    if (format === 'json') {
      process.stdout.write(`${JSON.stringify({ ok: false, code, error: message }, null, 2)}\n`);
    } else {
      process.stdout.write(`ok: false\ncode: ${code}\nerror: ${message}\n`);
    }
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = runGadInstallCli(process.argv.slice(2));
}
