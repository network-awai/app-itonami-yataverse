#!/usr/bin/env node
/**
 * AWAI-4741 CLI: Yataverse Git bundle/CARv2 mirror sync (Slice 1).
 *
 * Defaults strictly to `validate-only`. Passing `--execute` writes ONLY to an
 * explicit local `--store-dir` (or `--target-dir` for `restore`). Live B2
 * uploads, Cloudflare deploys, DNS changes, and `gad` timers are fail-closed
 * disabled in Slice 1 (see docs/git-mirror-sync.md Slice 2).
 *
 * Usage:
 *   node scripts/git-mirror-sync.mts plan --repo-path <dir> --repo <org/name> [--store-dir <dir>] [--format json|text]
 *   node scripts/git-mirror-sync.mts sync-local --repo-path <dir> --repo <org/name> --store-dir <dir> [--execute] [--format json|text]
 *   node scripts/git-mirror-sync.mts verify --store-dir <dir> [--repo <org/name>] [--manifest <cid>] [--no-restore-check] [--format json|text]
 *   node scripts/git-mirror-sync.mts restore --store-dir <dir> --target-dir <dir> [--repo <org/name>] [--manifest <cid>] [--execute] [--format json|text]
 *   node scripts/git-mirror-sync.mts sql --store-dir <dir> [--query "<SQL>" | --canned <name>] [--stale-before <iso>] [--format json|text]
 *   node scripts/git-mirror-sync.mts inventory [--orgs network-awai,cloud-itonami] [--opt-in-org <org>] [--format json|text]
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_ALLOWED_ORGS,
  DEFAULT_MAX_CHAIN_DEPTH,
  GIT_MIRROR_CANNED_QUERIES,
  GitMirrorError,
  buildGitMirrorOntologySnapshot,
  collectGitHubOrgInventory,
  executeGitMirrorSql,
  planLocalRepo,
  restoreMirrorRepo,
  sha256Json,
  staleReposQuery,
  syncLocalRepo,
  verifyMirrorRepo,
} from '../src/git-mirror.mts';

const LIVE_B2_FORBIDDEN_FLAGS = new Set([
  '--b2-live',
  '--live-b2',
  '--upload-b2',
  '--target-b2',
  '--b2-bucket',
  '--write-b2',
]);

interface ParsedArgs {
  readonly command: string;
  readonly flags: Map<string, string[]>;
  readonly bools: Set<string>;
}

const BOOL_FLAGS = new Set(['execute', 'no-restore-check', 'help', ...[...LIVE_B2_FORBIDDEN_FLAGS].map((f) => f.slice(2))]);

function parseArgs(argv: readonly string[]): ParsedArgs {
  for (const token of argv) {
    const bare = token.includes('=') ? token.slice(0, token.indexOf('=')) : token;
    if (LIVE_B2_FORBIDDEN_FLAGS.has(bare)) {
      throw new GitMirrorError(
        'slice2-b2-live-write-disabled',
        `Flag '${bare}' is disabled in Slice 1 (offline/local only). Live Backblaze B2 upload is isolated to Slice 2 — see docs/git-mirror-sync.md.`,
      );
    }
  }

  const command = argv[0] ?? 'help';
  const flags = new Map<string, string[]>();
  const bools = new Set<string>();

  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    const key = eq >= 0 ? a.slice(2, eq) : a.slice(2);
    if (eq >= 0) {
      const val = a.slice(eq + 1);
      const list = flags.get(key) ?? [];
      list.push(val);
      flags.set(key, list);
    } else if (BOOL_FLAGS.has(key)) {
      bools.add(key);
    } else {
      const next = argv[++i];
      if (next === undefined) throw new GitMirrorError('missing-flag-value', `Missing value for --${key}`);
      const list = flags.get(key) ?? [];
      list.push(next);
      flags.set(key, list);
    }
  }
  return { command, flags, bools };
}

function getOne(parsed: ParsedArgs, key: string): string | undefined {
  const list = parsed.flags.get(key);
  return list && list.length > 0 ? list[list.length - 1] : undefined;
}

function requireOne(parsed: ParsedArgs, key: string): string {
  const value = getOne(parsed, key);
  if (!value || !value.trim()) throw new GitMirrorError('missing-required-flag', `--${key} is required`);
  return value;
}

function getList(parsed: ParsedArgs, key: string): string[] {
  const list = parsed.flags.get(key) ?? [];
  return list.flatMap((entry) => entry.split(',')).map((s) => s.trim()).filter(Boolean);
}

function emit(format: string, payload: Record<string, unknown>): void {
  if (format === 'json') {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return;
  }
  const lines: string[] = [];
  for (const [k, v] of Object.entries(payload)) {
    lines.push(`${k}: ${typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v)}`);
  }
  process.stdout.write(`${lines.join('\n')}\n`);
}

function assertExplicitLocalDir(dir: string, label: string): string {
  const resolved = path.resolve(dir);
  if (resolved === path.parse(resolved).root) {
    throw new GitMirrorError('invalid-dir', `${label} cannot be filesystem root`);
  }
  return resolved;
}

export async function runCli(argv: readonly string[]): Promise<number> {
  let format = 'text';
  try {
    const fIdx = argv.indexOf('--format');
    if (fIdx >= 0 && argv[fIdx + 1]) format = argv[fIdx + 1];
    const eqFmt = argv.find((a) => a.startsWith('--format='));
    if (eqFmt) format = eqFmt.slice('--format='.length);

    const parsed = parseArgs(argv);
    format = getOne(parsed, 'format') ?? format;
    if (format !== 'json' && format !== 'text') {
      throw new GitMirrorError('invalid-format', `--format must be json or text, got ${format}`);
    }

    if (parsed.command === 'help' || parsed.command === '--help' || parsed.bools.has('help')) {
      const inputsDigest = sha256Json({ command: 'help' });
      emit(format, {
        ok: true,
        command: 'help',
        mode: 'validate-only',
        commands: ['plan', 'sync-local', 'verify', 'restore', 'sql', 'inventory'],
        slice1Boundary: 'offline/local + read-only GitHub inventory; live B2 writes disabled until Slice 2',
        inputsDigest,
        receiptDigest: sha256Json({ ok: true, command: 'help', inputsDigest }),
      });
      return 0;
    }

    const optInOrgs = getList(parsed, 'opt-in-org');

    switch (parsed.command) {
      case 'plan': {
        const maxChainRaw = getOne(parsed, 'max-chain-depth');
        const maxChainDepth = maxChainRaw ? Number(maxChainRaw) : DEFAULT_MAX_CHAIN_DEPTH;
        const result = planLocalRepo({
          repoPath: requireOne(parsed, 'repo-path'),
          repoFullName: requireOne(parsed, 'repo'),
          cloneUrl: getOne(parsed, 'clone-url'),
          storeDir: getOne(parsed, 'store-dir'),
          optInOrgs,
          maxChainDepth,
        });
        emit(format, { command: 'plan', ...result });
        return 0;
      }
      case 'sync-local': {
        const execute = parsed.bools.has('execute');
        const storeDir = assertExplicitLocalDir(requireOne(parsed, 'store-dir'), '--store-dir');
        const maxChainRaw = getOne(parsed, 'max-chain-depth');
        const maxChainDepth = maxChainRaw ? Number(maxChainRaw) : DEFAULT_MAX_CHAIN_DEPTH;
        const result = syncLocalRepo({
          repoPath: requireOne(parsed, 'repo-path'),
          repoFullName: requireOne(parsed, 'repo'),
          cloneUrl: getOne(parsed, 'clone-url'),
          storeDir,
          execute,
          optInOrgs,
          maxChainDepth,
        });
        emit(format, { command: 'sync-local', ...result });
        return 0;
      }
      case 'verify': {
        const storeDir = assertExplicitLocalDir(requireOne(parsed, 'store-dir'), '--store-dir');
        const result = verifyMirrorRepo({
          storeDir,
          repoFullName: getOne(parsed, 'repo'),
          manifestCid: getOne(parsed, 'manifest'),
          restoreCheck: !parsed.bools.has('no-restore-check'),
        });
        emit(format, { command: 'verify', mode: 'read-only', ...result });
        return 0;
      }
      case 'restore': {
        const execute = parsed.bools.has('execute');
        const storeDir = assertExplicitLocalDir(requireOne(parsed, 'store-dir'), '--store-dir');
        const targetDir = assertExplicitLocalDir(requireOne(parsed, 'target-dir'), '--target-dir');
        const result = restoreMirrorRepo({
          storeDir,
          targetDir,
          repoFullName: getOne(parsed, 'repo'),
          manifestCid: getOne(parsed, 'manifest'),
          execute,
        });
        emit(format, { command: 'restore', ...result });
        return 0;
      }
      case 'sql': {
        const storeDir = assertExplicitLocalDir(requireOne(parsed, 'store-dir'), '--store-dir');
        const canned = getOne(parsed, 'canned');
        const explicitQuery = getOne(parsed, 'query');
        let sql: string;
        if (explicitQuery) {
          sql = explicitQuery;
        } else if (canned === 'coverageSummary') {
          sql = GIT_MIRROR_CANNED_QUERIES.coverageSummary;
        } else if (canned === 'totalBytes') {
          sql = GIT_MIRROR_CANNED_QUERIES.totalBytes;
        } else if (canned === 'integrityStatus') {
          sql = GIT_MIRROR_CANNED_QUERIES.integrityStatus;
        } else if (canned === 'latestSnapshots') {
          sql = GIT_MIRROR_CANNED_QUERIES.latestSnapshots;
        } else if (canned === 'staleRepos') {
          const cutoff = requireOne(parsed, 'stale-before');
          sql = staleReposQuery(cutoff);
        } else {
          throw new GitMirrorError(
            'invalid-sql-selection',
            'Specify --query "<SQL>" or --canned coverageSummary|staleRepos|totalBytes|integrityStatus|latestSnapshots',
          );
        }

        const projected = buildGitMirrorOntologySnapshot(storeDir);
        const queryResult = executeGitMirrorSql(projected.snapshot, sql);
        const inputsDigest = sha256Json({ command: 'sql', basisCid: projected.basisCid, sql });
        const receiptDigest = sha256Json({
          basisCid: projected.basisCid,
          sql,
          rowCount: queryResult.rowCount,
          rows: queryResult.rows,
          inputsDigest,
        });
        emit(format, {
          ok: true,
          command: 'sql',
          mode: 'read-only',
          basisCid: projected.basisCid,
          repoCount: projected.repoCount,
          snapshotCount: projected.snapshotCount,
          query: sql,
          columns: queryResult.columns,
          rowCount: queryResult.rowCount,
          rows: queryResult.rows,
          b2BackedOnly: true,
          r2Used: false,
          piiExcluded: true,
          inputsDigest,
          receiptDigest,
        });
        return 0;
      }
      case 'inventory': {
        const orgsList = getList(parsed, 'orgs');
        const result = collectGitHubOrgInventory({
          orgs: orgsList.length > 0 ? orgsList : DEFAULT_ALLOWED_ORGS,
          optInOrgs,
        });
        emit(format, { command: 'inventory', ...result });
        return 0;
      }
      default:
        throw new GitMirrorError('unknown-command', `Unknown command '${parsed.command}'`);
    }
  } catch (err) {
    const code = err instanceof GitMirrorError ? err.code : 'git-mirror-error';
    const message = err instanceof Error ? err.message : String(err);
    const inputsDigest = sha256Json({ argv });
    const receiptDigest = sha256Json({ ok: false, code, message, inputsDigest });
    emit(format, {
      ok: false,
      command: argv[0] ?? 'unknown',
      mode: 'fail-closed',
      code,
      error: message,
      inputsDigest,
      receiptDigest,
    });
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const code = await runCli(process.argv.slice(2));
  process.exit(code);
}
