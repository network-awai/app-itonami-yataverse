// Sync a regenerated yataverse.osdk-export.v1 snapshot into a stopped store
// (Yataverse item 930).
//
//   pnpm osdk:sync:agent-dijkstra-planner -- --data-dir <dir> --port <port> [--manifest <manifest.json>] [--apply] [--prune] [--resident]
//
// Dry run unless --apply: it reads and checks the snapshot (src/osdk/sync-export.mts)
// and prints what it would add, update, leave unchanged and find stale.
// --apply commits every edit as one snapshot rename, so a crash leaves the old
// or the new store, never half a sync. Re-running one snapshot is a no-op.
// --prune also deletes stale rows (in the store, absent from the snapshot);
// without it they are kept and counted, because the server's actions can
// create rows that the export never carried.
//
// --data-dir and --port are required. The resident store (port 8788 or
// ~/Library/Application Support/yataverse/osdk) is refused unless --resident
// is given, and like osdk:import the sync refuses while a server answers on
// --port: the server holds its store in memory and would overwrite the sync.
// Prints counts, timing and memory only, never row values.
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadModels } from '../../src/osdk/models.mts';
import { checkDataDir, DEFAULT_DATA_DIR } from '../../src/osdk/placement.mts';
import { WORKSPACES } from '../../src/osdk/sources.mts';
import { OntologyStore } from '../../src/osdk/store.mts';
import { planSync, readExport } from '../../src/osdk/sync-export.mts';

const RESIDENT_PORT = 8788;
const DEFAULT_MANIFESTS: Record<string, string> = {
  'agent-dijkstra-planner': path.join(WORKSPACES, 'shared/agent-dijkstra-planner-ontology/exports/manifest.json'),
};

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    ontology: { type: 'string' },
    manifest: { type: 'string' },
    rows: { type: 'string' },
    'data-dir': { type: 'string' },
    port: { type: 'string' },
    apply: { type: 'boolean', default: false },
    prune: { type: 'boolean', default: false },
    resident: { type: 'boolean', default: false },
    'allow-internal-disk': { type: 'boolean', default: false },
  },
});

try {
  const started = performance.now();
  if (!values.ontology) throw new Error('--ontology <id> is required');
  if (!values['data-dir'] || !values.port) throw new Error('--data-dir <dir> and --port <port> are required');
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('--port must be 1024-65535');
  const dataDir = path.resolve(values['data-dir']);
  const resident = port === RESIDENT_PORT || dataDir === path.resolve(DEFAULT_DATA_DIR);
  if (resident && !values.resident) throw new Error(`port ${RESIDENT_PORT} and ${DEFAULT_DATA_DIR} are the resident server's; pass --resident to sync into them`);
  const manifestFile = path.resolve(values.manifest ?? DEFAULT_MANIFESTS[values.ontology] ?? '');
  if (!values.manifest && !DEFAULT_MANIFESTS[values.ontology]) throw new Error(`--manifest is required for ${values.ontology}`);
  const [model] = loadModels([values.ontology]);
  checkDataDir(dataDir, values['allow-internal-disk']);
  let listening = false;
  try {
    await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1000) });
    listening = true;
  } catch { /* nothing listening */ }
  if (listening) throw new Error(`a server answers on port ${port}; stop it before syncing (it holds the store in memory)`);

  const snapshot = readExport(manifestFile, model, values.rows ? path.resolve(values.rows) : undefined);
  const readMs = performance.now() - started;
  const store = new OntologyStore(model, dataDir);
  const loaded = store.load();
  const before = store.count();
  const { edits, counts } = planSync(store, snapshot.rows, { prune: values.prune });
  const planMs = performance.now() - started - readMs;
  if (values.apply && (edits.length || !loaded)) store.commitSnapshot(edits);
  const sum = (key: 'added' | 'updated' | 'unchanged' | 'stale' | 'deleted') => Object.values(counts).reduce((total, item) => total + item[key], 0);
  console.log(JSON.stringify({
    ontology: model.id, dataDir, port, dryRun: !values.apply, prune: values.prune,
    snapshot: { generatedAt: snapshot.manifest.generatedAt, sha256: snapshot.manifest.sha256, manifestSha256: snapshot.manifestSha256, rows: snapshot.rows.length, bytes: snapshot.bytes },
    objectsBefore: before, objectsAfter: values.apply ? store.count() : before, seq: store.seq,
    edits: edits.length, added: sum('added'), updated: sum('updated'), unchanged: sum('unchanged'), stale: sum('stale'), deleted: sum('deleted'),
    counts,
    timingMs: { readAndCheck: Math.round(readMs), plan: Math.round(planMs), total: Math.round(performance.now() - started) },
    maxRssMiB: Math.round(process.resourceUsage().maxRSS / 1024),
  }, null, 2));
} catch (error) {
  console.error(`osdk sync: ${(error as Error).message}`);
  process.exit(1);
}
