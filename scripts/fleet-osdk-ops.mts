#!/usr/bin/env node
// Standalone zero-external-dep CLI for Yataverse Fleet OSDK Operations.
// Replaces operational shell scripts with pure TypeScript + typed OSDK Actions.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadFleetConfig, expandHome } from '../src/fleet-storage.mts';
import {
  DEFAULT_CATALOG_DIR,
  DEFAULT_CONTROLLER_DIR,
  DEFAULT_OSDK_URL,
  DEFAULT_QWEN4_PUBLIC,
  DEFAULT_QWEN4_ROUTER,
  DEFAULT_REMOTE_DIR,
  captureFleetSnapshot,
  deployFleetNodes,
  executeRemoteOp,
  installFleetTocLoop,
  recordCatalogToOsdk,
  runOffloadTargets,
  streamTarGzToStdout,
  verifyThreePlanes,
  type OffloadTargetSpec,
  type RemoteExecRequest,
} from '../src/fleet-osdk-ops.mts';

const BOOL_FLAGS = new Set(['record-osdk', 'dry-run', 'json', 'help']);

interface ParsedCli {
  command: string;
  positional: string[];
  flags: Record<string, string | boolean>;
}

function parseCli(argv: string[]): ParsedCli {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 0) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
        continue;
      }
      const key = arg.slice(2);
      if (BOOL_FLAGS.has(key)) {
        flags[key] = true;
      } else {
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
      continue;
    }
    positional.push(arg);
  }
  const command = positional.shift() ?? '';
  return { command, positional, flags };
}

function strFlag(flags: Record<string, string | boolean>, name: string): string | undefined {
  const v = flags[name];
  return typeof v === 'string' ? v : undefined;
}

function numFlag(flags: Record<string, string | boolean>, name: string): number | undefined {
  const v = flags[name];
  if (typeof v !== 'string') return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`Invalid numeric value for --${name}: ${v}`);
  return n;
}

function usage(): string {
  return [
    'Usage: node scripts/fleet-osdk-ops.mts <subcommand> [options]',
    '',
    'Subcommands:',
    '  remote-exec',
    '  deploy --config <path> [--nodes <csv>] [--runtime-dir <dir>] [--remote-dir /Users/node/yataverse-lan-node] [--osdk-url <url>] [--record-osdk] [--json]',
    '  offload --targets-file <json> --config <path> [--catalog-dir <dir>] [--rf 2] [--chunk-size 4194304] [--stop-at-free-gib <n>] [--dry-run] [--osdk-url <url>] [--record-osdk] [--json]',
    '  record-catalog [--catalog-dir <dir>] [--osdk-url <url>] [--record-osdk] [--json]',
    '  install-loop --config <path> [--controller-dir <dir>] [--source-dir <dir>] [--interval 60] [--osdk-url <url>] [--record-osdk] [--json]',
    '  verify-3plane --config <path> --restore-manifest <path> [--expected-sha256 <hex>] [--dispatch-nodes 8] [--qwen4-concurrency 4] [--qwen4-router <url>] [--qwen4-public <url>] [--osdk-url <url>] [--record-osdk] [--json]',
    '  snapshot --config <path> [--out <jsonPath>] [--qwen4-router <url>] [--qwen4-public <url>] [--osdk-url <url>] [--record-osdk] [--json]',
  ].join('\n');
}

async function readStdinText(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) {
    chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function defaultRepoRoot(): string {
  const thisFile = fileURLToPath(import.meta.url);
  return path.resolve(path.dirname(thisFile), '..');
}

async function main(): Promise<void> {
  const { command, flags } = parseCli(process.argv.slice(2));
  if (!command || flags.help) {
    process.stdout.write(usage() + '\n');
    return;
  }

  const osdkUrl = strFlag(flags, 'osdk-url') ?? DEFAULT_OSDK_URL;
  const recordOsdk = Boolean(flags['record-osdk']);

  switch (command) {
    case 'remote-exec': {
      const raw = (await readStdinText()).trim();
      if (!raw) throw new Error('remote-exec requires a JSON command object on stdin');
      const req = JSON.parse(raw) as RemoteExecRequest;
      if (req.op === 'tar-gz-stream') {
        await streamTarGzToStdout(req.path);
        return;
      }
      const res = await executeRemoteOp(req);
      process.stdout.write(JSON.stringify(res) + '\n');
      return;
    }

    case 'deploy': {
      const { config, configDir } = loadFleetConfig(strFlag(flags, 'config'));
      const nodesCsv = strFlag(flags, 'nodes');
      const nodeFilter = nodesCsv
        ? nodesCsv.split(',').map((s) => s.trim()).filter(Boolean)
        : undefined;
      const result = await deployFleetNodes({
        config,
        configDir,
        nodeFilter,
        runtimeDir: strFlag(flags, 'runtime-dir') ?? defaultRepoRoot(),
        remoteDir: strFlag(flags, 'remote-dir') ?? DEFAULT_REMOTE_DIR,
        osdkUrl,
        recordOsdk,
      });
      process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      if (!result.ok) process.exitCode = 1;
      return;
    }

    case 'offload': {
      const targetsFile = strFlag(flags, 'targets-file');
      if (!targetsFile) throw new Error('offload requires --targets-file <json>');
      const { config, configDir } = loadFleetConfig(strFlag(flags, 'config'));
      const parsed = JSON.parse(
        await fsp.readFile(path.resolve(expandHome(targetsFile)), 'utf8'),
      ) as { targets?: OffloadTargetSpec[] };
      if (!Array.isArray(parsed.targets)) {
        throw new Error(`Invalid targets file ${targetsFile}: missing targets array`);
      }
      const result = await runOffloadTargets({
        targets: parsed.targets,
        config,
        configDir,
        catalogDir: strFlag(flags, 'catalog-dir') ?? DEFAULT_CATALOG_DIR,
        rf: numFlag(flags, 'rf') ?? 2,
        chunkSize: numFlag(flags, 'chunk-size') ?? 4 * 1024 * 1024,
        stopAtFreeGib: numFlag(flags, 'stop-at-free-gib'),
        dryRun: Boolean(flags['dry-run']),
        osdkUrl,
        recordOsdk,
      });
      process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      if (!result.ok) process.exitCode = 1;
      return;
    }

    case 'record-catalog': {
      const result = await recordCatalogToOsdk({
        catalogDir: strFlag(flags, 'catalog-dir') ?? DEFAULT_CATALOG_DIR,
        osdkUrl,
        recordOsdk,
      });
      process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      if (!result.ok) process.exitCode = 1;
      return;
    }

    case 'install-loop': {
      const { resolvedPath } = loadFleetConfig(strFlag(flags, 'config'));
      const result = await installFleetTocLoop({
        configPath: resolvedPath,
        controllerDir: strFlag(flags, 'controller-dir') ?? DEFAULT_CONTROLLER_DIR,
        sourceDir: strFlag(flags, 'source-dir') ?? defaultRepoRoot(),
        interval: numFlag(flags, 'interval') ?? 60,
        osdkUrl,
        recordOsdk,
      });
      process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      if (!result.ok) process.exitCode = 1;
      return;
    }

    case 'verify-3plane': {
      const restoreManifestPath = strFlag(flags, 'restore-manifest');
      if (!restoreManifestPath) {
        throw new Error('verify-3plane requires --restore-manifest <path>');
      }
      const { config, configDir } = loadFleetConfig(strFlag(flags, 'config'));
      const result = await verifyThreePlanes({
        config,
        configDir,
        restoreManifestPath,
        expectedSha256: strFlag(flags, 'expected-sha256'),
        dispatchNodes: numFlag(flags, 'dispatch-nodes') ?? 8,
        qwen4Concurrency: numFlag(flags, 'qwen4-concurrency') ?? 4,
        qwen4Router: strFlag(flags, 'qwen4-router') ?? DEFAULT_QWEN4_ROUTER,
        qwen4Public: strFlag(flags, 'qwen4-public') ?? DEFAULT_QWEN4_PUBLIC,
        osdkUrl,
        recordOsdk,
      });
      process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      if (!result.ok) process.exitCode = 1;
      return;
    }

    case 'snapshot': {
      const { config, configDir } = loadFleetConfig(strFlag(flags, 'config'));
      const result = await captureFleetSnapshot({
        config,
        configDir,
        outPath: strFlag(flags, 'out'),
        qwen4Router: strFlag(flags, 'qwen4-router') ?? DEFAULT_QWEN4_ROUTER,
        qwen4Public: strFlag(flags, 'qwen4-public') ?? DEFAULT_QWEN4_PUBLIC,
        osdkUrl,
        recordOsdk,
      });
      process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      return;
    }

    default:
      throw new Error(`Unknown subcommand: ${command}`);
  }
}

main().catch((err) => {
  process.stderr.write(`fleet-osdk-ops error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
