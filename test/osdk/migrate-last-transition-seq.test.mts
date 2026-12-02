// pnpm osdk:migrate:last-transition-seq: dry run, apply, idempotence,
// mismatch stop, the --apply guards, and guarded transitions afterwards.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { migrateLastTransitionSeq, runMigration } from '../../src/osdk/migrate-last-transition-seq.mts';
import { loadModels } from '../../src/osdk/models.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { OntologyStore, type Edit } from '../../src/osdk/store.mts';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('../..', import.meta.url));
const models = loadModels();
const model = (id: string) => models.find((m) => m.id === id)!;
const SHIPMENT = 'pc-7735hs-shipment';
const STORAGE = 'storage-worktree';

function scratch(): string {
  const dir = path.join(root, '.agent-output', 'osdk-test-data', `migrate-${randomBytes(6).toString('hex')}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

const fileHashes = (dataDir: string) => Object.fromEntries([SHIPMENT, STORAGE].flatMap((id) => ['objects.json', 'edits.jsonl'].map((f) => {
  const file = path.join(dataDir, id, f);
  return [`${id}/${f}`, existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : null];
})));

/** Rows as the previous models wrote them: no lastTransitionSeq, no KanjiJob.updatedAt. */
function seedLegacy(dataDir: string, { mismatch = false } = {}) {
  const t = (id: string, jobId: string, seq: number, fromState: string, toState: string, at: string) =>
    ({ type: 'addObject', objectType: id === SHIPMENT ? 'KanjiJobTransition' : 'CapacityJobTransition', row: { transitionId: `${jobId}#${seq}`, jobId, seq, fromState, toState, at } }) as Edit;
  const shipment = new OntologyStore(model(SHIPMENT), dataDir);
  shipment.replaceAll({});
  shipment.commit([
    { type: 'addObject', objectType: 'KanjiJob', row: { jobId: 'k-moved', state: mismatch ? 'archived' : 'blocked', kind: 'test' } },
    { type: 'addObject', objectType: 'KanjiJob', row: { jobId: 'k-new', state: 'planned', kind: 'test' } },
    { type: 'addObject', objectType: 'KanjiJob', row: { jobId: 'k-done', state: 'planned', kind: 'test', lastTransitionSeq: 7, updatedAt: '2026-12-01T00:00:00.000Z' } },
  ]);
  shipment.commit([t(SHIPMENT, 'k-moved', 1, 'planned', 'admitted', '2026-12-02T01:00:00.000Z'), t(SHIPMENT, 'k-moved', 2, 'admitted', 'blocked', '2026-12-02T02:00:00.000Z')]);
  const storage = new OntologyStore(model(STORAGE), dataDir);
  storage.replaceAll({});
  storage.commit([{ type: 'addObject', objectType: 'CapacityRecoveryJob', row: { jobId: 'c-1', state: 'archived', kind: 'test' } }]);
  storage.commit([1, 2, 3, 4].map((seq) => t(STORAGE, 'c-1', seq, ['planned', 'admitted', 'running', 'collected'][seq - 1], ['admitted', 'running', 'collected', 'archived'][seq - 1], `2026-12-02T0${seq}:00:00.000Z`)));
}

test('dry run plans per job and writes nothing; apply fills once and keeps every row', () => {
  const dataDir = scratch();
  try {
    seedLegacy(dataDir);
    const before = fileHashes(dataDir);
    const dry = migrateLastTransitionSeq(models, dataDir);
    assert.deepEqual(fileHashes(dataDir), before, 'a dry run must not touch the store');
    assert.equal(dry.apply, false);
    assert.equal(dry.changed, 3);
    const kanji = dry.plans.find((p) => p.ontology === SHIPMENT)!;
    assert.equal(kanji.unchanged, 1, 'a job that already has lastTransitionSeq is left alone');
    assert.deepEqual(kanji.changes.find((c) => c.jobId === 'k-moved'), {
      jobId: 'k-moved', state: 'blocked',
      before: { lastTransitionSeq: null, updatedAt: null },
      after: { lastTransitionSeq: 2, updatedAt: '2026-12-02T02:00:00.000Z' },
    });
    assert.deepEqual(kanji.changes.find((c) => c.jobId === 'k-new')!.after, { lastTransitionSeq: 0, updatedAt: null });
    assert.deepEqual(dry.plans.find((p) => p.ontology === STORAGE)!.changes[0].after, { lastTransitionSeq: 4 });

    const counts = (id: string) => { const s = new OntologyStore(model(id), dataDir); s.load({ readOnly: true }); return { count: s.count(), seq: s.seq, s }; };
    const pre = { [SHIPMENT]: counts(SHIPMENT), [STORAGE]: counts(STORAGE) };
    const applied = migrateLastTransitionSeq(models, dataDir, { apply: true });
    assert.deepEqual(applied.written.map((w) => [w.ontology, w.rows]), [[SHIPMENT, 2], [STORAGE, 1]]);
    for (const id of [SHIPMENT, STORAGE]) {
      const after = counts(id);
      assert.equal(after.count, pre[id].count, `${id}: no row added or removed`);
      assert.equal(after.seq, pre[id].seq + 1, `${id}: one new sequence number`);
      assert.equal(readFileSync(path.join(dataDir, id, 'edits.jsonl'), 'utf8'), '', `${id}: written through the snapshot, journal truncated`);
      assert.equal(JSON.parse(readFileSync(path.join(dataDir, id, 'objects.json'), 'utf8')).seq, after.seq);
    }
    const shipment = counts(SHIPMENT).s;
    assert.equal(shipment.get('KanjiJob', 'k-moved')!.lastTransitionSeq, 2);
    assert.equal(shipment.get('KanjiJob', 'k-moved')!.updatedAt, '2026-12-02T02:00:00.000Z');
    assert.equal(shipment.get('KanjiJob', 'k-done')!.lastTransitionSeq, 7);
    assert.equal(shipment.get('KanjiJob', 'k-done')!.updatedAt, '2026-12-01T00:00:00.000Z');

    const settled = fileHashes(dataDir);
    const again = migrateLastTransitionSeq(models, dataDir, { apply: true });
    assert.equal(again.changed, 0);
    assert.deepEqual(again.written, []);
    assert.deepEqual(fileHashes(dataDir), settled, 'a second run writes nothing');
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('a job whose state differs from its last transition stops the whole migration', () => {
  const dataDir = scratch();
  try {
    seedLegacy(dataDir, { mismatch: true });
    const before = fileHashes(dataDir);
    assert.throws(() => migrateLastTransitionSeq(models, dataDir, { apply: true }), /1 jobs do not match.*\n.*k-moved: state archived but last transition \(seq 2\) has toState blocked/s);
    assert.deepEqual(fileHashes(dataDir), before, 'nothing written, including the ontology without a mismatch');
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('after the fill, the next seq applies and the same seq is rejected', async () => {
  const dataDir = scratch();
  const token = randomBytes(32).toString('base64url');
  try {
    seedLegacy(dataDir);
    migrateLastTransitionSeq(models, dataDir, { apply: true });
    const server = await startOsdkServer({ models: [model(SHIPMENT), model(STORAGE)], token, dataDir, seed: false });
    try {
      const apply = async (ontology: string, action: string, parameters: Record<string, unknown>) => {
        const res = await fetch(`${server.url}api/v2/ontologies/${ontology}/actions/${action}/apply`, {
          method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ parameters }),
        });
        return (await res.json()) as { validation: { result: string } };
      };
      const step = (seq: number) => ({ job: 'k-moved', jobId: 'k-moved', transitionId: `k-moved#${seq}`, seq, fromState: 'blocked', toState: 'planned', at: '2026-12-02T03:00:00.000Z' });
      assert.equal((await apply(SHIPMENT, 'apply-kanji-job-transition', step(2))).validation.result, 'INVALID', 'the last recorded seq is a replay');
      assert.equal((await apply(SHIPMENT, 'apply-kanji-job-transition', step(3))).validation.result, 'VALID');
      assert.equal((await apply(SHIPMENT, 'apply-kanji-job-transition', step(3))).validation.result, 'INVALID');
      const cap = (seq: number) => ({ job: 'c-1', jobId: 'c-1', transitionId: `c-1#${seq}`, seq, fromState: 'archived', toState: 'removed', at: '2026-12-02T05:00:00.000Z' });
      assert.equal((await apply(STORAGE, 'apply-capacity-job-transition', cap(5))).validation.result, 'VALID');
      assert.equal(server.stores.get(STORAGE)!.get('CapacityRecoveryJob', 'c-1')!.state, 'removed');
    } finally {
      await server.close();
    }
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('--apply refuses while the port has a listener, and otherwise backs up first', async () => {
  const dataDir = scratch();
  const busy = net.createServer();
  await new Promise<void>((resolve) => busy.listen(0, '127.0.0.1', resolve));
  const port = (busy.address() as net.AddressInfo).port;
  const backupOut = path.join(dataDir, '..', `${path.basename(dataDir)}-backup`);
  const logged: string[] = [];
  const log = (line: string) => logged.push(line);
  try {
    seedLegacy(dataDir);
    const before = fileHashes(dataDir);
    await assert.rejects(runMigration(models, dataDir, { apply: true, port, backupOut, log }), /something listens on 127\.0\.0\.1/);
    assert.deepEqual(fileHashes(dataDir), before);
    assert.equal(existsSync(backupOut), false);

    const dry = await runMigration(models, dataDir, { port, log });
    assert.equal(dry.apply, false, 'a dry run does not need the server stopped');
    assert.equal(dry.changed, 3);
    assert.equal(dry.backup, null);
    assert.deepEqual(fileHashes(dataDir), before);

    await new Promise((resolve) => busy.close(resolve));
    const out = await runMigration(models, dataDir, { apply: true, port, backupOut, log });
    assert.equal(out.backup, path.resolve(backupOut));
    assert.ok(logged.includes(`backup: ${path.resolve(backupOut)}`));
    assert.equal(out.changed, 3);
    const manifest = JSON.parse(readFileSync(path.join(backupOut, 'manifest.json'), 'utf8'));
    assert.equal(manifest.ontologies[SHIPMENT].rowCount, 5, 'the backup holds the rows before the fill');
    assert.equal(manifest.ontologies[SHIPMENT].stateSha256 !== undefined, true);
    const second = await runMigration(models, dataDir, { apply: true, port, backupOut: `${backupOut}-2`, log });
    assert.equal(second.changed, 0);
    assert.equal(second.backup, null);
    assert.ok(logged.includes('nothing to change; no backup taken'));
    assert.equal(existsSync(`${backupOut}-2`), false);
  } finally {
    if (busy.listening) await new Promise((resolve) => busy.close(resolve));
    rmSync(backupOut, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

// The CLI's placement check reads macOS mount tables.
test('the CLI prints the dry-run plan and the apply backup path', { skip: process.platform !== 'darwin' && 'placement check is macOS-only' }, async () => {
  const dataDir = scratch();
  const backupOut = path.join(dataDir, '..', `${path.basename(dataDir)}-cli-backup`);
  const cli = (args: string[]) => exec(process.execPath, ['--import', './scripts/osdk/deps-fallback.mts', 'scripts/osdk/migrate-last-transition-seq.mts', '--allow-internal-disk', '--data-dir', dataDir, '--port', '1', ...args], { cwd: root });
  try {
    seedLegacy(dataDir);
    const dry = JSON.parse((await cli([])).stdout);
    assert.deepEqual([dry.apply, dry.changed, dry.backup], [false, 3, null]);
    assert.equal(dry.ontologies[0].changes.length, 2);
    const applied = await cli(['--apply', '--backup-out', backupOut]);
    assert.equal(JSON.parse(applied.stdout).backup, backupOut);
    assert.match(applied.stderr, /backup: /);
  } finally {
    rmSync(backupOut, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});
