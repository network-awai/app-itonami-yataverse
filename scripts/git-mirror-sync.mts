#!/usr/bin/env node
/**
 * AWAI-4741 / AWAI-4820 CLI: Yataverse Git bundle/CARv2 mirror sync (Slice 1 + Slice 2).
 *
 * Defaults strictly to `validate-only`.
 * - Slice 1 local commands (`plan`, `sync-local`, `verify`, `restore`, `sql`, `inventory`)
 *   remain strictly offline/local (legacy `--b2-live` flags fail closed on `sync-local`).
 * - Slice 2 commands (`sync-b2`, `delta-plan`, `restore-drill`, `nekko-bind`) implement
 *   Backblaze B2 SigV4 transport (`yataverse-blocks`, `ipld/git-mirror/`, `r2Used: false`),
 *   delta polling, deterministic restore drills, and Nekko binding validation.
 *
 * Usage:
 *   node scripts/git-mirror-sync.mts plan --repo-path <dir> --repo <org/name> [--store-dir <dir>] [--format json|text]
 *   node scripts/git-mirror-sync.mts sync-local --repo-path <dir> --repo <org/name> --store-dir <dir> [--execute] [--format json|text]
 *   node scripts/git-mirror-sync.mts verify --store-dir <dir> [--repo <org/name>] [--manifest <cid>] [--no-restore-check] [--format json|text]
 *   node scripts/git-mirror-sync.mts restore --store-dir <dir> --target-dir <dir> [--repo <org/name>] [--manifest <cid>] [--execute] [--format json|text]
 *   node scripts/git-mirror-sync.mts sql --store-dir <dir> [--query "<SQL>" | --canned <name>] [--stale-before <iso>] [--format json|text]
 *   node scripts/git-mirror-sync.mts inventory [--orgs network-awai,cloud-itonami] [--opt-in-org <org>] [--format json|text]
 *   node scripts/git-mirror-sync.mts sync-b2 [--repo <org/name> | --allowlist-file <file> | --all-eligible] [--repo-path <dir>] [--cred-handle <h>] [--bucket <b>] [--endpoint <url>] [--prefix <p>] [--max-repos <n>] [--max-chain-depth <n>] [--rate-limit-floor <n>] [--scratch-dir <dir>] [--execute] [--format json|text]
 *   node scripts/git-mirror-sync.mts delta-plan [--orgs <list>] [--opt-in-org <org>] [--store-dir <dir> | --from-b2] [--cred-handle <h>] [--repo <org/name>] [--allowlist-file <file>] [--max-repos <n>] [--max-chain-depth <n>] [--rate-limit-floor <n>] [--format json|text]
 *   node scripts/git-mirror-sync.mts restore-drill (--store-dir <dir> | --from-b2) [--index-cid <cid>] [--seed <s>] [--sample-size <n>] [--repo <org/name>] [--max-chain-depth <n>] [--scratch-dir <dir>] [--format json|text]
 *   node scripts/git-mirror-sync.mts nekko-bind (--bindings-file <file> | --repo <org/name> --rid-status unmapped|mapped [--rid <cid>] [--sigref-cid <cid>]) [--opt-in-org <org>] [--format json|text]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_ALLOWED_ORGS,
  DEFAULT_MAX_CHAIN_DEPTH,
  GIT_MIRROR_CANNED_QUERIES,
  GIT_MIRROR_NEKKO_PROTOCOL,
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
import {
  DEFAULT_B2_BUCKET,
  DEFAULT_B2_PREFIX,
  createSigV4B2Transport,
  readB2Index,
  resolveB2MirrorCredentials,
  syncRepoToB2,
  validateB2Bucket,
  validateB2Endpoint,
  validateB2Prefix,
  type SyncRepoToB2Result,
} from '../src/git-mirror-b2.mts';
import {
  DEFAULT_DELTA_MAX_REPOS,
  DEFAULT_RATE_LIMIT_FLOOR,
  indexFromB2SnapshotIndex,
  indexFromLocalStore,
  loadAllowlistFile,
  planDeltaSync,
  type DeltaIndexedRepoState,
} from '../src/git-mirror-delta.mts';
import {
  GIT_MIRROR_DRILL_CANNED_QUERIES,
  buildRestoreDrillOntologySnapshot,
  executeRestoreDrillSql,
  runRestoreDrill,
  validateNekkoBindings,
} from '../src/git-mirror-drill.mts';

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

const BOOL_FLAGS = new Set([
  'execute',
  'no-restore-check',
  'all-eligible',
  'from-b2',
  'help',
  ...[...LIVE_B2_FORBIDDEN_FLAGS].map((f) => f.slice(2)),
]);

function parseArgs(argv: readonly string[]): ParsedArgs {
  for (const token of argv) {
    const bare = token.includes('=') ? token.slice(0, token.indexOf('=')) : token;
    if (LIVE_B2_FORBIDDEN_FLAGS.has(bare)) {
      throw new GitMirrorError(
        'slice2-b2-live-write-disabled',
        `Flag '${bare}' is disabled in Slice 1 (offline/local only). Use subcommand 'sync-b2' with explicit --bucket/--prefix/--cred-handle — see docs/git-mirror-sync.md.`,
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

function parseIntFlag(parsed: ParsedArgs, key: string, defaultVal: number): number {
  const raw = getOne(parsed, key);
  if (raw === undefined) return defaultVal;
  const n = Number(raw);
  if (!Number.isSafeInteger(n)) {
    throw new GitMirrorError('invalid-numeric-flag', `--${key} must be an integer, got ${raw}`);
  }
  return n;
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
        commands: [
          'plan',
          'sync-local',
          'verify',
          'restore',
          'sql',
          'inventory',
          'sync-b2',
          'delta-plan',
          'restore-drill',
          'nekko-bind',
        ],
        boundary: 'Backblaze B2 only (yataverse-blocks, ipld/git-mirror/, r2Used=false); GitHub remains single source of truth',
        inputsDigest,
        receiptDigest: sha256Json({ ok: true, command: 'help', inputsDigest }),
      });
      return 0;
    }

    const optInOrgs = getList(parsed, 'opt-in-org');

    switch (parsed.command) {
      case 'plan': {
        const maxChainDepth = parseIntFlag(parsed, 'max-chain-depth', DEFAULT_MAX_CHAIN_DEPTH);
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
        const maxChainDepth = parseIntFlag(parsed, 'max-chain-depth', DEFAULT_MAX_CHAIN_DEPTH);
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
      case 'sync-b2': {
        const execute = parsed.bools.has('execute');
        const repos = getList(parsed, 'repo');
        const allowlistFile = getOne(parsed, 'allowlist-file');
        const allEligible = parsed.bools.has('all-eligible');
        const bucket = getOne(parsed, 'bucket') ?? DEFAULT_B2_BUCKET;
        const endpoint = getOne(parsed, 'endpoint');
        const prefix = getOne(parsed, 'prefix') ?? DEFAULT_B2_PREFIX;
        validateB2Bucket(bucket);
        validateB2Prefix(prefix);
        if (endpoint) validateB2Endpoint(endpoint);
        const credHandle = getOne(parsed, 'cred-handle');
        const scratchDir = getOne(parsed, 'scratch-dir');
        const maxRepos = parseIntFlag(parsed, 'max-repos', DEFAULT_DELTA_MAX_REPOS);
        const maxChainDepth = parseIntFlag(parsed, 'max-chain-depth', DEFAULT_MAX_CHAIN_DEPTH);
        const rateLimitFloor = parseIntFlag(parsed, 'rate-limit-floor', DEFAULT_RATE_LIMIT_FLOOR);
        const orgsList = getList(parsed, 'orgs');

        if (repos.length === 0 && !allowlistFile && !allEligible) {
          throw new GitMirrorError(
            'sync-b2-target-required',
            'Specify --repo <org/name>, --allowlist-file <file>, or --all-eligible for sync-b2',
          );
        }

        // Single explicit repo mode.
        if (repos.length === 1 && !allowlistFile && !allEligible) {
          const result = await syncRepoToB2({
            repoFullName: repos[0],
            repoPath: getOne(parsed, 'repo-path'),
            optInOrgs,
            maxChainDepth,
            execute,
            scratchDir,
            credHandle,
            endpoint,
            bucket,
            prefix,
          });
          emit(format, { command: 'sync-b2', ...result });
          return 0;
        }

        // Batch mode (multiple --repo, --allowlist-file, or --all-eligible).
        const allowlistRepos: string[] = [];
        if (allowlistFile) allowlistRepos.push(...loadAllowlistFile(allowlistFile, optInOrgs));
        for (const r of repos) allowlistRepos.push(r);

        let indexedRepos: Record<string, DeltaIndexedRepoState> = {};
        let transport: ReturnType<typeof createSigV4B2Transport> | undefined;
        if (execute) {
          const creds = resolveB2MirrorCredentials({ credHandle, endpoint, bucket, prefix, requireWrite: true });
          transport = createSigV4B2Transport(creds);
          const idx = await readB2Index(transport);
          indexedRepos = indexFromB2SnapshotIndex(idx.index);
        }

        const delta = planDeltaSync({
          orgs: orgsList.length > 0 ? orgsList : DEFAULT_ALLOWED_ORGS,
          optInOrgs,
          indexedRepos,
          allowlistRepos: allowlistRepos.length > 0 ? allowlistRepos : undefined,
          maxRepos,
          maxChainDepth,
          rateLimitFloor,
        });

        if (!execute) {
          emit(format, {
            ok: true,
            command: 'sync-b2',
            mode: 'validate-only',
            bucket,
            prefix,
            b2BackedOnly: true,
            r2Used: false,
            bytesUploaded: 0,
            stoppedByRateLimit: delta.stoppedByRateLimit,
            summary: delta.summary,
            selected: delta.selected,
            inputsDigest: delta.inputsDigest,
            receiptDigest: delta.receiptDigest,
          });
          return 0;
        }

        const results: SyncRepoToB2Result[] = [];
        let bytesUploaded = 0;
        for (const item of delta.selected) {
          const r = await syncRepoToB2({
            repoFullName: item.repoFullName,
            optInOrgs,
            maxChainDepth,
            execute: true,
            scratchDir,
            pushedAt: item.pushedAt,
            transport,
            bucket,
            prefix,
          });
          results.push(r);
          bytesUploaded += r.bytesUploaded;
        }

        const inputsDigest = sha256Json({ command: 'sync-b2', mode: 'execute', deltaInputs: delta.inputsDigest, bucket, prefix });
        const receiptDigest = sha256Json({
          command: 'sync-b2',
          mode: 'execute',
          syncedCount: results.length,
          bytesUploaded,
          stoppedByRateLimit: delta.stoppedByRateLimit,
          inputsDigest,
        });
        emit(format, {
          ok: true,
          command: 'sync-b2',
          mode: 'execute',
          bucket,
          prefix,
          b2BackedOnly: true,
          r2Used: false,
          stoppedByRateLimit: delta.stoppedByRateLimit,
          deltaSummary: delta.summary,
          syncedCount: results.length,
          bytesUploaded,
          results: results.map((r) => ({
            repoFullName: r.repoFullName,
            action: r.action,
            carCid: r.carCid,
            manifestCid: r.manifestCid,
            indexCid: r.indexCid,
            casMode: r.casMode,
            bytesUploaded: r.bytesUploaded,
            readbackVerified: r.readbackVerified,
          })),
          inputsDigest,
          receiptDigest,
        });
        return 0;
      }
      case 'delta-plan': {
        const orgsList = getList(parsed, 'orgs');
        const repos = getList(parsed, 'repo');
        const allowlistFile = getOne(parsed, 'allowlist-file');
        const storeDir = getOne(parsed, 'store-dir');
        const fromB2 = parsed.bools.has('from-b2');
        const maxRepos = parseIntFlag(parsed, 'max-repos', DEFAULT_DELTA_MAX_REPOS);
        const maxChainDepth = parseIntFlag(parsed, 'max-chain-depth', DEFAULT_MAX_CHAIN_DEPTH);
        const rateLimitFloor = parseIntFlag(parsed, 'rate-limit-floor', DEFAULT_RATE_LIMIT_FLOOR);

        let indexedRepos: Record<string, DeltaIndexedRepoState> = {};
        let indexSource = 'empty';
        let indexCid: string | null = null;
        if (storeDir && fromB2) {
          throw new GitMirrorError('delta-plan-ambiguous-source', 'Specify at most one of --store-dir or --from-b2');
        }
        if (storeDir) {
          indexedRepos = indexFromLocalStore(assertExplicitLocalDir(storeDir, '--store-dir'));
          indexSource = 'local';
        } else if (fromB2) {
          const creds = resolveB2MirrorCredentials({
            credHandle: getOne(parsed, 'cred-handle'),
            endpoint: getOne(parsed, 'endpoint'),
            bucket: getOne(parsed, 'bucket') ?? DEFAULT_B2_BUCKET,
            prefix: getOne(parsed, 'prefix') ?? DEFAULT_B2_PREFIX,
            requireWrite: false,
          });
          const transport = createSigV4B2Transport(creds);
          const idxState = await readB2Index(transport);
          indexCid = idxState.indexCid;
          indexedRepos = indexFromB2SnapshotIndex(idxState.index);
          indexSource = 'b2';
        }

        const allowlistRepos: string[] = [];
        if (allowlistFile) allowlistRepos.push(...loadAllowlistFile(allowlistFile, optInOrgs));
        for (const r of repos) allowlistRepos.push(r);

        const plan = planDeltaSync({
          orgs: orgsList.length > 0 ? orgsList : DEFAULT_ALLOWED_ORGS,
          optInOrgs,
          indexedRepos,
          allowlistRepos: allowlistRepos.length > 0 ? allowlistRepos : undefined,
          maxRepos,
          maxChainDepth,
          rateLimitFloor,
        });

        emit(format, {
          command: 'delta-plan',
          indexSource,
          indexCid,
          ...plan,
        });
        return 0;
      }
      case 'restore-drill': {
        const storeDir = getOne(parsed, 'store-dir');
        const fromB2 = parsed.bools.has('from-b2');
        if ((storeDir && fromB2) || (!storeDir && !fromB2)) {
          throw new GitMirrorError('restore-drill-source-required', 'Specify exactly one of --store-dir or --from-b2');
        }
        const seed = getOne(parsed, 'seed') ?? 'default-seed';
        const sampleSizeRaw = getOne(parsed, 'sample-size');
        const sampleSize = sampleSizeRaw !== undefined ? parseIntFlag(parsed, 'sample-size', 3) : undefined;
        const repos = getList(parsed, 'repo');
        const maxChainDepth = parseIntFlag(parsed, 'max-chain-depth', DEFAULT_MAX_CHAIN_DEPTH);
        const scratchDir = getOne(parsed, 'scratch-dir');

        const source = storeDir
          ? { kind: 'local' as const, storeDir: assertExplicitLocalDir(storeDir, '--store-dir') }
          : {
              kind: 'b2' as const,
              transport: createSigV4B2Transport(
                resolveB2MirrorCredentials({
                  credHandle: getOne(parsed, 'cred-handle'),
                  endpoint: getOne(parsed, 'endpoint'),
                  bucket: getOne(parsed, 'bucket') ?? DEFAULT_B2_BUCKET,
                  prefix: getOne(parsed, 'prefix') ?? DEFAULT_B2_PREFIX,
                  requireWrite: false,
                }),
              ),
              indexCid: getOne(parsed, 'index-cid'),
            };

        const receipt = await runRestoreDrill({
          source,
          seed,
          sampleSize,
          repos: repos.length > 0 ? repos : undefined,
          maxChainDepth,
          scratchDir,
        });
        const snap = buildRestoreDrillOntologySnapshot(receipt.drills);
        const sqlSummary = receipt.drills.length > 0
          ? executeRestoreDrillSql(snap.snapshot, GIT_MIRROR_DRILL_CANNED_QUERIES.drillSummary).rows[0]
          : null;

        emit(format, {
          command: 'restore-drill',
          ontologyBasisCid: snap.basisCid,
          sqlSummary,
          ...receipt,
        });
        return receipt.ok ? 0 : 1;
      }
      case 'nekko-bind': {
        const bindingsFile = getOne(parsed, 'bindings-file');
        let rawInput: unknown;
        if (bindingsFile) {
          rawInput = JSON.parse(fs.readFileSync(path.resolve(bindingsFile), 'utf8'));
        } else {
          const repo = requireOne(parsed, 'repo');
          const ridStatus = requireOne(parsed, 'rid-status');
          const rid = getOne(parsed, 'rid') ?? null;
          const sigrefCid = getOne(parsed, 'sigref-cid') ?? null;
          rawInput = {
            [repo]: {
              protocol: GIT_MIRROR_NEKKO_PROTOCOL,
              rid,
              ridStatus,
              sigrefCid,
            },
          };
        }
        const receipt = validateNekkoBindings(rawInput, { optInOrgs });
        emit(format, { command: 'nekko-bind', mode: 'validate-only', ...receipt });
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
  process.exitCode = code;
}
