// Restore a backup made by `pnpm osdk:backup` into a data directory.
//
//   pnpm osdk:restore --from <backup dir> [--data-dir <dir>] [--port 8788] [--replace]
//
// The server must be stopped first (for the launchd service:
// ops/launchd/osdk-resident.sh unload). The backup is verified against its
// manifest (sha256 of every file, replayed row count and state sha256)
// before anything is written. An ontology directory that already holds data
// is refused unless --replace is given; it is then renamed to
// <id>.pre-restore-<timestamp>, never deleted. The restored directory is
// replayed and checked against the manifest again.
import path from 'node:path';
import { parseArgs } from 'node:util';
import { restoreStores } from '../../src/osdk/backup.mts';
import { loadModels } from '../../src/osdk/models.mts';
import { DEFAULT_DATA_DIR } from '../../src/osdk/placement.mts';

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    from: { type: 'string' },
    'data-dir': { type: 'string', default: process.env.YATAVERSE_OSDK_DATA_DIR ?? DEFAULT_DATA_DIR },
    port: { type: 'string', default: process.env.YATAVERSE_OSDK_PORT ?? '8788' },
    replace: { type: 'boolean', default: false },
  },
});

try {
  if (!values.from) throw new Error('--from <backup dir> is required');
  let listening = false;
  try {
    await fetch(`http://127.0.0.1:${values.port}/healthz`, { signal: AbortSignal.timeout(1000) });
    listening = true;
  } catch { /* nothing listening */ }
  if (listening) throw new Error(`a server answers on port ${values.port}; stop it before restoring`);
  const dataDir = path.resolve(values['data-dir']!);
  const results = restoreStores(loadModels(), path.resolve(values.from), dataDir, { replace: values.replace });
  console.log(JSON.stringify({ restored: dataDir, ontologies: results }, null, 2));
} catch (error) {
  console.error(`osdk restore: ${(error as Error).message}`);
  process.exit(1);
}
