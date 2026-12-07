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
import path from 'node:path';
import { parseArgs } from 'node:util';
import { runMigration } from '../../src/osdk/migrate-last-transition-seq.mts';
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

try {
  const dataDir = path.resolve(values['data-dir']!);
  checkDataDir(dataDir, values['allow-internal-disk']);
  const port = Number(values.port);
  const models = loadModels();
  const result = await runMigration(models, dataDir, { apply: values.apply, port, backupOut: values['backup-out'], log: (line) => console.error(line) });
  console.log(JSON.stringify({
    dataDir, apply: result.apply, backup: result.backup, changed: result.changed, written: result.written,
    ontologies: result.plans.map((plan) => ({ ontology: plan.ontology, jobType: plan.jobType, jobs: plan.jobs, transitions: plan.transitions, unchanged: plan.unchanged, changed: plan.changes.length, changes: plan.changes })),
  }, null, 2));
} catch (error) {
  console.error(`osdk migrate:last-transition-seq: ${(error as Error).message}`);
  process.exit(1);
}
