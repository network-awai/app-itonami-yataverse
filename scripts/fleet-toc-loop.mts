#!/usr/bin/env node
// CLI for the Yataverse TOC 5-Step + DBR Fleet Controller & Job Dispatcher.
import { loadFleetConfig, probeFleet } from '../src/fleet-storage.mts';
import {
  dispatchFleetCommand,
  evaluateFleetToc,
  planFleetPlacement,
  probeQwen4Pool,
  runFleetTocTick,
  sampleLocalHost,
  type PlacementKind,
} from '../src/fleet-toc.mts';

interface ParsedCli {
  command: string;
  positional: string[];
  flags: Record<string, string | boolean>;
}

const BOOL_FLAGS = new Set([
  'record-osdk',
  'require-osdk',
  'auto-rebalance',
  'json',
  'help',
]);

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

function usage(): string {
  return [
    'Usage: node scripts/fleet-toc-loop.mts <subcommand> [options]',
    '',
    'Subcommands:',
    '  tick [--config <path>] [--state-file <path>] [--record-osdk] [--require-osdk] [--auto-rebalance] [--json]',
    '  plan-placement --kind <cpu-job|build|storage|qwen4> [--ram-gb 1.5] [--disk-gb 1] [--count 2] [--config <path>] [--json]',
    '  dispatch --cmd "<shell-cmd>" [--nodes 4] [--ram-gb 1.5] [--timeout-ms 60000] [--config <path>] [--json]',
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
  const { command, flags } = parseCli(process.argv.slice(2));
  if (!command || flags.help) {
    process.stdout.write(usage() + '\n');
    return;
  }

  const { config, configDir } = loadFleetConfig(strFlag(flags, 'config'));
  const asJson = Boolean(flags.json);

  switch (command) {
    case 'tick': {
      const result = await runFleetTocTick({
        config,
        configDir,
        stateFile: strFlag(flags, 'state-file'),
        recordOsdk: Boolean(flags['record-osdk']),
        requireOsdk: Boolean(flags['require-osdk']),
        autoRebalance: Boolean(flags['auto-rebalance']),
      });
      if (asJson) {
        process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      } else {
        const ev = result.evaluation;
        process.stdout.write(
          `Fleet TOC Tick ${ev.snapshotId} health=${ev.overallHealth} primaryDrum=${ev.primaryDrum.kind} (${ev.primaryDrum.severity})\n` +
            `  21mbp: rootFree=${ev.localHost.rootFreeGib}GiB zone=${ev.localHost.diskBufferZone} load1m=${ev.localHost.load1m} worktrees=${ev.localHost.worktreeCount ?? 'n/a'}\n` +
            `  Fleet: online=${ev.totals.onlineNodes}/${ev.totals.enabledNodes} writable=${ev.totals.acceptingWriteNodes} eligibleCpu=${ev.totals.eligibleCpuNodes} maxCpuJobs=${ev.totals.totalMaxConcurrentCpuJobs}\n` +
            `  Qwen4: ${ev.qwen4.summary}\n` +
            `  OSDK:  status=${result.osdk.status} applied=${result.osdk.actionsApplied}\n`,
        );
      }
      return;
    }

    case 'plan-placement': {
      const kind = strFlag(flags, 'kind') as PlacementKind | undefined;
      if (!kind || !['cpu-job', 'build', 'storage', 'qwen4'].includes(kind)) {
        throw new Error('plan-placement requires --kind <cpu-job|build|storage|qwen4>');
      }
      const [probes, qwen4] = await Promise.all([
        probeFleet(config, configDir),
        probeQwen4Pool(),
      ]);
      const localHost = sampleLocalHost();
      const evaluation = evaluateFleetToc({ probes, localHost, qwen4 });
      const plan = planFleetPlacement({
        evaluation,
        probes,
        kind,
        ramGb: numFlag(flags, 'ram-gb', 1.5),
        diskGb: numFlag(flags, 'disk-gb', 1),
        count: numFlag(flags, 'count', 2),
      });
      if (asJson) {
        process.stdout.write(JSON.stringify(plan, null, 2) + '\n');
      } else {
        process.stdout.write(
          `Placement (${plan.kind}) primaryDrum=${plan.primaryDrum}: admitted=[${plan.admitted.map((a) => `${a.nodeId}(score=${a.score})`).join(', ')}]\n`,
        );
        if (plan.excluded.length > 0) {
          process.stdout.write(
            `  Excluded: ${plan.excluded.map((e) => `${e.nodeId}(${e.reasons.join(';')})`).join(', ')}\n`,
          );
        }
      }
      if (plan.admitted.length === 0) process.exitCode = 1;
      return;
    }

    case 'dispatch': {
      const cmd = strFlag(flags, 'cmd');
      if (!cmd) throw new Error('dispatch requires --cmd "<shell-cmd>"');
      const result = await dispatchFleetCommand({
        cmd,
        config,
        configDir,
        nodes: numFlag(flags, 'nodes', 4),
        ramGb: numFlag(flags, 'ram-gb', 1.5),
        diskGb: numFlag(flags, 'disk-gb', 1),
        timeoutMs: numFlag(flags, 'timeout-ms', 60_000),
      });
      if (asJson) {
        process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      } else {
        for (const r of result.results) {
          process.stdout.write(
            `[${r.nodeId}] exit=${r.exitCode} timedOut=${r.timedOut} ${r.durationMs}ms\n`,
          );
        }
      }
      if (!result.ok) process.exitCode = 1;
      return;
    }

    default:
      throw new Error(`Unknown subcommand: ${command}`);
  }
}

main().catch((err) => {
  process.stderr.write(`fleet-toc-loop error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
