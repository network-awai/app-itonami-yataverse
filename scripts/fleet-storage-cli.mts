#!/usr/bin/env node
// CLI for the Yataverse TOC Fleet Storage Router, Replicator & Lossless Archiver.
import {
  getFleetStatus,
  getFromFleet,
  loadFleetConfig,
  packDirToFleet,
  putFileToFleet,
  rebalanceFleet,
  scrubFleet,
  validateChunkSize,
  verifyManifestAcrossFleet,
} from '../src/fleet-storage.mts';

interface ParsedCli {
  command: string;
  positional: string[];
  flags: Record<string, string | boolean>;
}

const BOOL_FLAGS = new Set([
  'json',
  'verify-only',
  'deep',
  'repair',
  'dry-run',
  'help',
]);

function parseCli(argv: string[]): ParsedCli {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-o') {
      const next = argv[++i];
      if (next !== undefined) flags.out = next;
      continue;
    }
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

function usage(): string {
  return [
    'Usage: node scripts/fleet-storage-cli.mts <subcommand> [options]',
    '',
    'Subcommands:',
    '  status [--config <path>] [--json]',
    '  put <file> [--rf 2] [--name <label>] [--chunk-size <bytes>] [--manifest-out <path>] [--config <path>] [--json]',
    '  pack-dir <dir> --name <label> [--rf 2] [--chunk-size <bytes>] [--remote-ssh <sshHost>] [--manifest-out <path>] [--config <path>] [--json]',
    '  get <manifest-or-rootCid> -o <outPath> [--verify-only] [--config <path>] [--json]',
    '  verify-manifest <manifestPath> [--rf 2] [--deep] [--config <path>] [--json]',
    '  scrub-fleet [--rf 2] [--repair] [--config <path>] [--json]',
    '  rebalance [--rf 2] [--dry-run] [--config <path>] [--json]',
  ].join('\n');
}

function strFlag(flags: Record<string, string | boolean>, name: string): string | undefined {
  const v = flags[name];
  return typeof v === 'string' ? v : undefined;
}

function numFlag(flags: Record<string, string | boolean>, name: string, fallback: number): number {
  const v = flags[name];
  if (typeof v !== 'string') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`Invalid numeric value for --${name}: ${v}`);
  return n;
}

async function main(): Promise<void> {
  const { command, positional, flags } = parseCli(process.argv.slice(2));
  if (!command || flags.help) {
    process.stdout.write(usage() + '\n');
    return;
  }

  const { config, configDir } = loadFleetConfig(strFlag(flags, 'config'));
  const asJson = Boolean(flags.json);

  switch (command) {
    case 'status': {
      const report = await getFleetStatus(config, configDir);
      if (asJson) {
        process.stdout.write(JSON.stringify(report, null, 2) + '\n');
      } else {
        for (const n of report.nodes) {
          const m = n.metrics;
          const detail = m
            ? `free=${m.diskFreeGib}GiB floor=${m.safetyFloorGib}GiB used=${(m.usedBytes / 1024 ** 3).toFixed(2)}GiB/${m.quotaGib}GiB swap=${m.ramSwapUsedMb}MiB load=${m.load1m} rss=${m.ramRssMb}MiB writes=${m.acceptingWrites}`
            : `offline (${n.error})`;
          process.stdout.write(`${n.id.padEnd(10)} ${n.role.padEnd(14)} ${detail}\n`);
        }
        process.stdout.write(
          `TOTAL: ${report.totals.onlineNodes}/${report.totals.enabledNodes} online, ` +
            `acceptingWrites=${report.totals.acceptingWriteNodes}, ` +
            `free=${(report.totals.pooledDiskFreeBytes / 1024 ** 3).toFixed(1)}GiB, ` +
            `used=${(report.totals.pooledUsedBytes / 1024 ** 3).toFixed(2)}GiB, ` +
            `blocks=${report.totals.pooledBlockCount}\n`,
        );
      }
      return;
    }

    case 'put': {
      const filePath = positional[0];
      if (!filePath) throw new Error('put requires <file>');
      const rawChunkSize = strFlag(flags, 'chunk-size');
      const chunkSize = rawChunkSize !== undefined ? validateChunkSize(Number(rawChunkSize)) : undefined;
      const manifest = await putFileToFleet({
        filePath,
        config,
        configDir,
        rf: numFlag(flags, 'rf', 2),
        name: strFlag(flags, 'name'),
        chunkSize,
        manifestOut: strFlag(flags, 'manifest-out'),
      });
      if (asJson) {
        process.stdout.write(JSON.stringify(manifest, null, 2) + '\n');
      } else {
        process.stdout.write(
          `Stored ${manifest.name}: rootCid=${manifest.rootCid} bytes=${manifest.totalBytes} sha256=${manifest.archiveSha256} nodes=${manifest.nodeIds.join(',')} readbackVerified=${manifest.readbackVerified}\n`,
        );
      }
      return;
    }

    case 'pack-dir': {
      const dirPath = positional[0];
      const name = strFlag(flags, 'name');
      if (!dirPath || !name) throw new Error('pack-dir requires <dir> and --name <label>');
      const rawChunkSize = strFlag(flags, 'chunk-size');
      const chunkSize = rawChunkSize !== undefined ? validateChunkSize(Number(rawChunkSize)) : undefined;
      const manifest = await packDirToFleet({
        dirPath,
        name,
        config,
        configDir,
        rf: numFlag(flags, 'rf', 2),
        remoteSsh: strFlag(flags, 'remote-ssh'),
        chunkSize,
        manifestOut: strFlag(flags, 'manifest-out'),
      });
      if (asJson) {
        process.stdout.write(JSON.stringify(manifest, null, 2) + '\n');
      } else {
        process.stdout.write(
          `Packed ${manifest.name}: rootCid=${manifest.rootCid} chunks=${manifest.chunkCids.length} bytes=${manifest.totalBytes} sha256=${manifest.archiveSha256} nodes=${manifest.nodeIds.join(',')} readbackVerified=${manifest.readbackVerified}\n`,
        );
      }
      return;
    }

    case 'get': {
      const ref = positional[0];
      if (!ref) throw new Error('get requires <manifest-or-rootCid>');
      const result = await getFromFleet({
        manifestOrRootCid: ref,
        outPath: strFlag(flags, 'out'),
        verifyOnly: Boolean(flags['verify-only']),
        config,
        configDir,
      });
      if (asJson) {
        process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      } else {
        process.stdout.write(
          `Fetched ${result.rootCid}: bytes=${result.totalBytes} sha256=${result.archiveSha256} sources=${result.sourcesUsed.join(',')}${result.outPath ? ` -> ${result.outPath}` : ' (verify-only)'}\n`,
        );
      }
      return;
    }

    case 'verify-manifest': {
      const manifestPath = positional[0];
      if (!manifestPath) throw new Error('verify-manifest requires <manifestPath>');
      const result = await verifyManifestAcrossFleet({
        manifestPath,
        rf: numFlag(flags, 'rf', 2),
        deep: Boolean(flags.deep),
        config,
        configDir,
      });
      if (asJson) {
        process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      } else {
        process.stdout.write(
          `Verify ${result.rootCid}: ok=${result.ok} minRF=${result.minReplicaCount}/${result.rfRequired} underReplicated=${result.underReplicated.length} corrupted=${result.corrupted.length}\n`,
        );
      }
      if (!result.ok) process.exitCode = 1;
      return;
    }

    case 'scrub-fleet': {
      const result = await scrubFleet({
        rf: numFlag(flags, 'rf', 2),
        repair: Boolean(flags.repair),
        config,
        configDir,
      });
      if (asJson) {
        process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      } else {
        process.stdout.write(
          `Scrub ok=${result.ok} uniqueCids=${result.totalUniqueCids} repaired=${result.repaired.length} remainingUnderReplicated=${result.remainingUnderReplicated.length}\n`,
        );
      }
      if (!result.ok) process.exitCode = 1;
      return;
    }

    case 'rebalance': {
      const result = await rebalanceFleet({
        rf: numFlag(flags, 'rf', 2),
        dryRun: Boolean(flags['dry-run']),
        config,
        configDir,
      });
      if (asJson) {
        process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      } else {
        process.stdout.write(
          `Rebalance dryRun=${result.dryRun} pressured=${result.pressuredNodes.join(',') || 'none'} moves=${result.moves.length} skipped=${result.skipped.length}\n`,
        );
      }
      return;
    }

    default:
      throw new Error(`Unknown subcommand: ${command}`);
  }
}

main().catch((err) => {
  process.stderr.write(`fleet-storage-cli error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
