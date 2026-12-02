// Fill lastTransitionSeq (and KanjiJob.updatedAt) on jobs stored before the
// guarded transition actions (Kanji #512). See
// src/osdk/migrate-last-transition-seq.mts for the rule.
//
//   pnpm osdk:migrate:last-transition-seq [--data-dir <dir>] [--port 8788]           # dry run
//   pnpm osdk:migrate:last-transition-seq --apply [--data-dir <dir>] [--port 8788] [--backup-out <dir>]
//
// The default is a dry run: it prints the counts and, per job, the values
// before and after. --apply refuses while anything listens on the port,
// takes an osdk backup first (default <data-dir>-backups/<UTC timestamp>),
// prints where it went, then writes each changed ontology with one atomic
// snapshot rename. Running it again changes nothing.
import net from 'node:net';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { backupStores } from '../../src/osdk/backup.mts';
import { migrateLastTransitionSeq } from '../../src/osdk/migrate-last-transition-seq.mts';
import { loadModels } from '../../src/osdk/models.mts';
import { checkDataDir, DEFAULT_DATA_DIR } from '../../src/osdk/placement.mts';

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'), // pnpm 10 forwards a literal `--`
  options: {
    'data-dir': { type: 'string', default: process.env.YATAVERSE_OSDK_DATA_DIR ?? DEFAULT_DATA_DIR },
    port: { type: 'string', default: process.env.YATAVERSE_OSDK_PORT ?? '8788' },
    'allow-internal-disk': { type: 'boolean', default: false },
    'backup-out': { type: 'string' },
    apply: { type: 'boolean', default: false },
  },
});

function listening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.setTimeout(1000);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('timeout', () => { socket.destroy(); resolve(true); }); // something holds the port
    socket.once('error', () => resolve(false));
  });
}

try {
  const dataDir = path.resolve(values['data-dir']!);
  checkDataDir(dataDir, values['allow-internal-disk']);
  const port = Number(values.port);
  const models = loadModels();
  let backup: string | null = null;
  if (values.apply) {
    if (await listening(port)) throw new Error(`something listens on 127.0.0.1:${port}; stop the server (ops/launchd/osdk-resident.sh unload) before --apply`);
    // Plan first, so a mismatch stops before the backup and before any write,
    // and a store that needs nothing gets neither a backup nor a write.
    if (migrateLastTransitionSeq(models, dataDir).changed === 0) {
      console.error('nothing to change; no backup taken');
    } else {
      backup = path.resolve(values['backup-out'] ?? `${dataDir}-backups/${new Date().toISOString().replace(/[:.]/g, '-')}`);
      backupStores(models, dataDir, backup);
      console.error(`backup: ${backup}`);
      if (await listening(port)) throw new Error(`a server started on 127.0.0.1:${port} during the backup; nothing was written`);
    }
  }
  const result = migrateLastTransitionSeq(models, dataDir, { apply: values.apply });
  console.log(JSON.stringify({
    dataDir, apply: result.apply, backup, changed: result.changed, written: result.written,
    ontologies: result.plans.map((plan) => ({ ontology: plan.ontology, jobType: plan.jobType, jobs: plan.jobs, transitions: plan.transitions, unchanged: plan.unchanged, changed: plan.changes.length, changes: plan.changes })),
  }, null, 2));
} catch (error) {
  console.error(`osdk migrate:last-transition-seq: ${(error as Error).message}`);
  process.exit(1);
}
