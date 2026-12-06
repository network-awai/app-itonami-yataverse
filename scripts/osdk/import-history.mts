// Import rows for the three pinned ontologies from their history/ folders
// into the resident server's data directory (replacing synthetic seeds).
//
//   pnpm osdk:import-history [--data-dir <dir>] [--port 8788] [--ontology <id>] [--max-file-mb 20]
//
// The history folders are read only. Rows are matched to object types by
// schema (see rowsFromHistory) and written as a fresh snapshot. Host data
// stays in the data directory; this script prints counts, never values.
// Stop the server first: it holds the store in memory.
// This replaces the whole store, so it refuses an ontology that already holds
// rows unless --replace is given; take `pnpm osdk:backup` first. To add rows
// without replacing, use `pnpm osdk:import`.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadModels } from '../../src/osdk/models.mts';
import { checkDataDir, DEFAULT_DATA_DIR } from '../../src/osdk/placement.mts';
import { rowsFromHistory } from '../../src/osdk/seed.mts';
import { SOURCES } from '../../src/osdk/sources.mts';
import { OntologyStore } from '../../src/osdk/store.mts';

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'), // pnpm 10 forwards a literal `--`
  options: {
    'data-dir': { type: 'string', default: process.env.YATAVERSE_OSDK_DATA_DIR ?? DEFAULT_DATA_DIR },
    port: { type: 'string', default: process.env.YATAVERSE_OSDK_PORT ?? '8788' },
    ontology: { type: 'string', multiple: true },
    'max-file-mb': { type: 'string', default: '20' },
    'allow-internal-disk': { type: 'boolean', default: false },
    replace: { type: 'boolean', default: false },
  },
});
const dataDir = path.resolve(values['data-dir']!);
checkDataDir(dataDir, values['allow-internal-disk']);
try {
  await fetch(`http://127.0.0.1:${values.port}/healthz`, { signal: AbortSignal.timeout(1000) });
  console.error(`a server answers on port ${values.port}; stop it before importing`);
  process.exit(1);
} catch { /* nothing listening: proceed */ }

const maxBytes = Number(values['max-file-mb']) * 1024 * 1024;
function* jsonFiles(dir: string): Generator<string> {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* jsonFiles(full);
    else if (entry.isFile() && entry.name.endsWith('.json') && !entry.name.endsWith('.ontology.json') && statSync(full).size <= maxBytes) yield full;
  }
}

const wanted = values.ontology?.length ? new Set(values.ontology) : undefined;
for (const model of loadModels()) {
  if (wanted && !wanted.has(model.id)) continue;
  const source = SOURCES.find((item) => item.id === model.id)!;
  const historyDir = path.join(path.dirname(source.path), 'history');
  let files = 0;
  const documents = (function* () {
    for (const file of jsonFiles(historyDir)) {
      try { yield JSON.parse(readFileSync(file, 'utf8')); files += 1; } catch { /* skip unreadable JSON */ }
    }
  })();
  const rows = rowsFromHistory(model, documents);
  const store = new OntologyStore(model, dataDir);
  if (store.load() && store.count() && !values.replace) {
    console.error(`${model.id}: the store already holds ${store.count()} rows; back it up and pass --replace to overwrite`);
    process.exit(1);
  }
  store.replaceAll(rows);
  const counts = Object.fromEntries(Object.entries(rows).map(([type, list]) => [type, list.length]).sort());
  console.log(JSON.stringify({ ontology: model.id, files, objects: store.count(), typesWithRows: Object.keys(counts).length, typesTotal: Object.keys(model.objectTypes).length, counts }));
}
