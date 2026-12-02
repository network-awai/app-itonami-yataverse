// Add rows to a stopped store, for a backfill prepared outside the server.
//
//   pnpm osdk:import --ontology <id> --file <rows.json|rows.jsonl> [--data-dir <dir>] [--port 8788] [--dry-run]
//
// Input: a JSON object { "<ObjectType>": [row, ...], ... }, or JSON lines of
// { "objectType": "<ObjectType>", "row": { ... } }. Rows are validated against
// the served model and committed through the store's journal in batches of
// 500, so a backup taken afterwards includes them.
//
// Add-only and idempotent: a row whose primary key exists with identical
// values is skipped; one that exists with different values is a conflict, and
// any conflict aborts the import before anything is written. Nothing is
// replaced or deleted. The server must be stopped (it holds the store in
// memory); a running server can take the same rows through its actions with
// the official @osdk/client instead, which is how Kanji's `backfill` works:
// point YATAVERSE_OSDK_URL at http://127.0.0.1:<port> and read the token from
// the Keychain item yataverse-osdk-loopback / 127.0.0.1:<port>.
// Prints counts only, never row values.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadModels } from '../../src/osdk/models.mts';
import { checkDataDir, DEFAULT_DATA_DIR } from '../../src/osdk/placement.mts';
import { OntologyStore, pkKey, type Edit, type Row } from '../../src/osdk/store.mts';

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    ontology: { type: 'string' },
    file: { type: 'string' },
    'data-dir': { type: 'string', default: process.env.YATAVERSE_OSDK_DATA_DIR ?? DEFAULT_DATA_DIR },
    port: { type: 'string', default: process.env.YATAVERSE_OSDK_PORT ?? '8788' },
    'allow-internal-disk': { type: 'boolean', default: false },
    'dry-run': { type: 'boolean', default: false },
  },
});

try {
  if (!values.ontology || !values.file) throw new Error('--ontology <id> and --file <path> are required');
  const model = loadModels().find((item) => item.id === values.ontology);
  if (!model) throw new Error(`unknown ontology ${values.ontology}`);
  const dataDir = path.resolve(values['data-dir']!);
  checkDataDir(dataDir, values['allow-internal-disk']);
  let listening = false;
  try {
    await fetch(`http://127.0.0.1:${values.port}/healthz`, { signal: AbortSignal.timeout(1000) });
    listening = true;
  } catch { /* nothing listening */ }
  if (listening) throw new Error(`a server answers on port ${values.port}; stop it before importing, or apply the rows through its actions`);

  const text = readFileSync(path.resolve(values.file), 'utf8');
  const incoming: Array<{ objectType: string; row: Row }> = [];
  let whole: unknown;
  try { whole = JSON.parse(text); } catch { whole = undefined; } // not one document: JSON lines
  if (whole && typeof whole === 'object' && !Array.isArray(whole) && !('objectType' in whole)) {
    for (const [objectType, rows] of Object.entries(whole as Record<string, Row[]>)) {
      if (!Array.isArray(rows)) throw new Error(`${objectType}: expected an array of rows`);
      for (const row of rows) incoming.push({ objectType, row });
    }
  } else {
    for (const line of text.split('\n')) if (line.trim()) incoming.push(JSON.parse(line));
  }

  const store = new OntologyStore(model, dataDir);
  // A journal without a snapshot is not loaded, so an empty store gets an
  // empty snapshot before the first commit.
  if (!store.load() && !values['dry-run']) store.replaceAll({});
  const edits: Edit[] = [];
  const counts: Record<string, { added: number; unchanged: number; conflicts: number }> = {};
  const seen = new Set<string>();
  for (const { objectType, row } of incoming) {
    const normalized = store.normalizeRow(objectType, row);
    const pk = normalized[store.type(objectType).primaryKey];
    const key = `${objectType}\0${pkKey(pk)}`;
    const tally = (counts[objectType] ??= { added: 0, unchanged: 0, conflicts: 0 });
    const existing = store.get(objectType, pk as never);
    const same = existing && JSON.stringify(Object.entries(existing).sort()) === JSON.stringify(Object.entries(normalized).sort());
    if (same) { tally.unchanged += 1; continue; }
    if (existing || seen.has(key)) { tally.conflicts += 1; continue; }
    seen.add(key);
    edits.push({ type: 'addObject', objectType, row: normalized });
    tally.added += 1;
  }
  const conflicts = Object.values(counts).reduce((sum, item) => sum + item.conflicts, 0);
  if (conflicts) throw new Error(`${conflicts} rows conflict with stored rows of the same primary key; nothing was written (${JSON.stringify(counts)})`);
  if (!values['dry-run']) for (let i = 0; i < edits.length; i += 500) store.commit(edits.slice(i, i + 500));
  console.log(JSON.stringify({ ontology: model.id, dataDir, dryRun: values['dry-run'], rows: incoming.length, added: edits.length, objects: store.count(), seq: store.seq, counts }, null, 2));
} catch (error) {
  console.error(`osdk import: ${(error as Error).message}`);
  process.exit(1);
}
