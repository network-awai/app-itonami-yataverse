// osdk:sync:agent-dijkstra-planner (Yataverse item 930): the snapshot checks,
// idempotent upsert by primary key, stale-row handling and the resident guard.
// Rows are synthetic; no exported host data is committed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadModels } from '../../src/osdk/models.mts';
import { OntologyStore } from '../../src/osdk/store.mts';
import { ExportRefused, planSync, readExport } from '../../src/osdk/sync-export.mts';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const [model] = loadModels(['agent-dijkstra-planner']);
type Line = { objectType: string; primaryKey: unknown; properties: Record<string, unknown> };

const repo = (id: string, extra: Record<string, unknown> = {}): Line => ({
  objectType: 'CodebaseRepository', primaryKey: id,
  properties: { repoId: id, orgName: 'example-org', repoName: id.split('/')[1], repoKind: 'other', hasOsdk: false, hasTests: true, isDirty: false, moduleCount: 1, indexedAt: '2026-12-08T00:00:00.000Z', ...extra },
});
const edge = (id: string, extra: Record<string, unknown> = {}): Line => ({
  objectType: 'GraphEdge', primaryKey: id,
  properties: { edgeId: id, fromNodeId: 'n1', toNodeId: 'n2', edgeKind: 'depends-on', baseCost: 1, effectiveWeight: 1.5, blocked: false, traversals: 0, ...extra },
});

/** Write manifest.json and yataverse-rows.jsonl the way the exporter does. */
function writeExport(dir: string, lines: Line[], tamper: { rows?: (text: string) => string; manifest?: (m: any) => any } = {}) {
  const text = lines.map((line) => JSON.stringify({ ontologyRid: model.rid, ...line })).join('\n') + '\n';
  const counts: Record<string, number> = {};
  for (const line of lines) counts[line.objectType] = (counts[line.objectType] ?? 0) + 1;
  let manifest: any = { schemaVersion: 'yataverse.osdk-export.v1', ontologyRid: model.rid, generatedAt: new Date().toISOString(), rowsPath: path.join(dir, 'yataverse-rows.jsonl'), totalRows: lines.length, sha256: createHash('sha256').update(text).digest('hex'), countsByObjectType: counts };
  if (tamper.manifest) manifest = tamper.manifest(manifest);
  writeFileSync(path.join(dir, 'yataverse-rows.jsonl'), tamper.rows ? tamper.rows(text) : text);
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return path.join(dir, 'manifest.json');
}

const scratch = () => mkdtempSync(path.join(os.tmpdir(), 'osdk-sync-test-'));

test('readExport accepts a consistent snapshot and refuses every mismatch, naming lines but not values', () => {
  const dir = scratch();
  try {
    const lines = [repo('example-org/a'), repo('example-org/b'), edge('e1')];
    assert.equal(readExport(writeExport(dir, lines), model).rows.length, 3);
    const refused = (manifestFile: string, pattern: RegExp) => assert.throws(() => readExport(manifestFile, model), (error: Error) => error instanceof ExportRefused && pattern.test(error.message));
    refused(writeExport(dir, lines, { rows: (text) => text.slice(0, -40) }), /sha256 .* does not match/);
    const truncated = lines.map((line) => JSON.stringify({ ontologyRid: model.rid, ...line })).join('\n').slice(0, -5);
    writeFileSync(path.join(dir, 'yataverse-rows.jsonl'), truncated);
    writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ schemaVersion: 'yataverse.osdk-export.v1', ontologyRid: model.rid, rowsPath: 'yataverse-rows.jsonl', totalRows: 3, sha256: createHash('sha256').update(truncated).digest('hex'), countsByObjectType: {} }));
    refused(path.join(dir, 'manifest.json'), /half-written/);
    refused(writeExport(dir, lines, { manifest: (m) => ({ ...m, totalRows: 4 }) }), /3 rows, manifest says 4/);
    refused(writeExport(dir, lines, { manifest: (m) => ({ ...m, countsByObjectType: { ...m.countsByObjectType, GraphEdge: 2 } }) }), /GraphEdge: 1 rows, manifest says 2/);
    refused(writeExport(dir, lines, { manifest: (m) => ({ ...m, ontologyRid: 'ri.ontology.yataverse.ontology.other' }) }), /expected ri\.ontology\.yataverse\.ontology\.agent-dijkstra-planner/);
    refused(writeExport(dir, lines, { manifest: (m) => ({ ...m, schemaVersion: 'v0' }) }), /schemaVersion/);
    // Booleans exported as 0/1 are refused, not coerced (the export contract writes true/false).
    refused(writeExport(dir, [repo('example-org/a', { isDirty: 1 })]), /line 1: InvalidPropertyValue CodebaseRepository\.isDirty expected a boolean/);
    refused(writeExport(dir, [edge('e1', { blocked: 0 })]), /GraphEdge\.blocked/);
    refused(writeExport(dir, [repo('example-org/a'), repo('example-org/a')]), /line 2: duplicate CodebaseRepository primary key/);
    refused(writeExport(dir, [{ ...repo('example-org/a'), primaryKey: 'example-org/z' }]), /primaryKey differs/);
    refused(writeExport(dir, [{ objectType: 'Nope', primaryKey: 'x', properties: { x: 'x' } }]), /unknown object type Nope/);
    refused(writeExport(dir, [repo('example-org/a', { secretColumn: 'value-not-echoed' })]), /PropertyNotFound/);
    assert.throws(() => readExport(writeExport(dir, [repo('example-org/a', { repoKind: 42 })]), model), (error: Error) => !error.message.includes('42'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('planSync upserts by primary key: re-running a snapshot is a no-op, a newer one adds and replaces, stale rows go only with prune', () => {
  const dir = scratch();
  try {
    const store = new OntologyStore(model, dir);
    const first = readExport(writeExport(dir, [repo('example-org/a', { headSha: 'abc' }), repo('example-org/b'), edge('e1')]), model);
    let plan = planSync(store, first.rows);
    assert.equal(plan.edits.length, 3);
    store.commitSnapshot(plan.edits);
    const objects = path.join(dir, model.id, 'objects.json');
    const bytes = readFileSync(objects);
    plan = planSync(store, first.rows);
    assert.equal(plan.edits.length, 0, 'same snapshot, no edits');
    assert.deepEqual(plan.counts.CodebaseRepository, { added: 0, updated: 0, unchanged: 2, stale: 0, deleted: 0 });
    assert.deepEqual(readFileSync(objects), bytes);

    // Newer snapshot: a dropped, a changed b (headSha removed upstream), e1 unchanged, e2 new.
    const newer = readExport(writeExport(dir, [repo('example-org/b', { isDirty: true }), edge('e1'), edge('e2', { blocked: true })]), model);
    plan = planSync(store, newer.rows);
    assert.deepEqual(plan.counts.CodebaseRepository, { added: 0, updated: 1, unchanged: 0, stale: 1, deleted: 0 });
    assert.deepEqual(plan.counts.GraphEdge, { added: 1, updated: 0, unchanged: 1, stale: 0, deleted: 0 });
    store.commitSnapshot(plan.edits);
    assert.equal(store.get('CodebaseRepository', 'example-org/b')!.isDirty, true);
    assert.ok(store.get('CodebaseRepository', 'example-org/a'), 'stale row kept without prune');
    assert.equal(store.count(), 4);

    const prune = planSync(store, newer.rows, { prune: true });
    assert.deepEqual(prune.counts.CodebaseRepository, { added: 0, updated: 0, unchanged: 1, stale: 1, deleted: 1 });
    store.commitSnapshot(prune.edits);
    assert.equal(store.get('CodebaseRepository', 'example-org/a'), undefined);
    assert.equal(planSync(store, newer.rows, { prune: true }).edits.length, 0);

    // A property the export stops carrying is cleared, not kept from the old row.
    const withSha = readExport(writeExport(dir, [repo('example-org/b', { isDirty: true, headSha: 'def' }), edge('e1'), edge('e2', { blocked: true })]), model);
    store.commitSnapshot(planSync(store, withSha.rows).edits);
    store.commitSnapshot(planSync(store, newer.rows).edits);
    assert.equal(store.get('CodebaseRepository', 'example-org/b')!.headSha, undefined);
    const reloaded = new OntologyStore(model, dir);
    assert.ok(reloaded.load());
    assert.equal(reloaded.count(), 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the sync command needs a store and port, refuses the resident 8788 without --resident, and defaults to a dry run', () => {
  const run = (args: string[]) => {
    try {
      return { code: 0, out: execFileSync(process.execPath, [path.join(root, 'scripts/osdk/sync-export.mts'), '--ontology', 'agent-dijkstra-planner', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
    } catch (error: any) {
      return { code: error.status as number, out: String(error.stderr) };
    }
  };
  const dir = scratch();
  try {
    const manifest = writeExport(dir, [repo('example-org/a')]);
    assert.match(run(['--manifest', manifest]).out, /--data-dir <dir> and --port <port> are required/);
    const resident = run(['--manifest', manifest, '--data-dir', path.join(dir, 'store'), '--port', '8788']);
    assert.equal(resident.code, 1);
    assert.match(resident.out, /pass --resident/);
    assert.match(run(['--manifest', manifest, '--data-dir', path.join(os.homedir(), 'Library', 'Application Support', 'yataverse', 'osdk'), '--port', '8797']).out, /pass --resident/);
    if (process.platform === 'darwin') {
      // The data-directory placement check reads df/mount/diskutil, so the dry run is checked on macOS only.
      const dry = run(['--manifest', manifest, '--data-dir', path.join(dir, 'store'), '--port', '8797', '--allow-internal-disk']);
      assert.equal(dry.code, 0, dry.out);
      assert.equal(JSON.parse(dry.out).dryRun, true);
      assert.equal(JSON.parse(dry.out).added, 1);
      assert.equal(existsSync(path.join(dir, 'store', model.id, 'objects.json')), false, 'a dry run writes nothing');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
