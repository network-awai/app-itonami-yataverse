// Back up the resident server's store without stopping it.
//
//   pnpm osdk:backup  [--data-dir <dir>] [--out <dir>]
//   pnpm osdk:verify-backup --from <dir>
//
// Copies each ontology's objects.json and edits.jsonl as a consistent pair
// (see src/osdk/backup.mts), replays the copy, captures any referenced
// attachment files, and writes manifest.json with
// the snapshot/journal sequence numbers, sha256 of every file, row counts
// and the sha256 of the replayed state. The default output is
// <data-dir>-backups/<UTC timestamp>. Prints the manifest summary, never row
// values.
import path from 'node:path';
import { parseArgs } from 'node:util';
import { backupStores, verifyBackup, type BackupManifest } from '../../src/osdk/backup.mts';
import { loadModels } from '../../src/osdk/models.mts';
import { DEFAULT_DATA_DIR } from '../../src/osdk/placement.mts';

const [command, ...rest] = process.argv.slice(2).filter((arg) => arg !== '--'); // pnpm 10 forwards a literal `--`
const { values } = parseArgs({
  args: rest,
  options: {
    'data-dir': { type: 'string', default: process.env.YATAVERSE_OSDK_DATA_DIR ?? DEFAULT_DATA_DIR },
    out: { type: 'string' },
    from: { type: 'string' },
  },
});

const summary = (manifest: BackupManifest, dir: string) => ({
  backup: dir,
  createdAt: manifest.createdAt,
  ...(manifest.attachments ? { attachmentFiles: Object.keys(manifest.attachments).length } : {}),
  ontologies: Object.fromEntries(Object.entries(manifest.ontologies).map(([id, entry]) => [id, {
    rows: entry.rowCount, snapshotSeq: entry.snapshotSeq, journal: [entry.journalFirstSeq, entry.journalLastSeq], headSeq: entry.headSeq,
    objectsSha256: entry.files['objects.json'].sha256, journalSha256: entry.files['edits.jsonl'].sha256, stateSha256: entry.stateSha256,
  }])),
});

try {
  if (command === 'backup') {
    const dataDir = path.resolve(values['data-dir']!);
    const out = path.resolve(values.out ?? `${dataDir}-backups/${new Date().toISOString().replace(/[:.]/g, '-')}`);
    const manifest = backupStores(loadModels(), dataDir, out);
    if (!Object.keys(manifest.ontologies).length) throw new Error(`${dataDir} holds no ontology snapshot`);
    console.log(JSON.stringify(summary(manifest, out), null, 2));
  } else if (command === 'verify') {
    if (!values.from) throw new Error('--from <backup dir> is required');
    const dir = path.resolve(values.from);
    console.log(JSON.stringify({ verified: true, ...summary(verifyBackup(loadModels(), dir), dir) }, null, 2));
  } else {
    throw new Error('usage: backup.mts <backup|verify> [options]');
  }
} catch (error) {
  console.error(`osdk ${command ?? ''}: ${(error as Error).message}`);
  process.exit(1);
}
