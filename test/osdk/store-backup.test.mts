// Journal sequence numbers, crash recovery, online backup and verified
// restore for the OSDK store, plus object-property submission criteria.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@osdk/client';
import { withCriteriaOverlay } from '../../src/osdk/model.mts';
import { backupStores, restoreStores, stateDigest, STATE_DIGEST_VERSION, verifyBackup, type BackupManifest } from '../../src/osdk/backup.mts';
import { loadModels } from '../../src/osdk/models.mts';
import legacyDigestTypes from '../../src/osdk/legacy-digest-types.json' with { type: 'json' };
import { startOsdkServer } from '../../src/osdk/server.mts';
import { OntologyStore } from '../../src/osdk/store.mts';
import { syntheticRows } from '../../src/osdk/seed.mts';
import { deleteProbe } from './load.mts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const scratch = () => {
  const dir = path.join(root, '.agent-output', 'osdk-test-data', randomBytes(6).toString('hex'));
  mkdirSync(dir, { recursive: true });
  return dir;
};
const item = (itemId: string, weight = 1) => ({ type: 'addObject' as const, objectType: 'ProbeItem', row: { itemId, label: itemId, weight } });

test('journal lines carry sequence numbers and replay skips what the snapshot holds', () => {
  const dataDir = scratch();
  try {
    const store = new OntologyStore(deleteProbe(), dataDir);
    store.replaceAll({});
    store.commit([item('a')]);
    store.commit([item('b')]);
    assert.equal(store.seq, 3);
    const dir = path.join(dataDir, 'delete-probe');
    const journal = readFileSync(path.join(dir, 'edits.jsonl'), 'utf8');
    assert.deepEqual(journal.trim().split('\n').map((line) => JSON.parse(line).seq), [2, 3]);
    // A crash after the snapshot rename but before the journal truncation
    // leaves lines the snapshot already holds; replay must not apply them twice.
    store.snapshot();
    writeFileSync(path.join(dir, 'edits.jsonl'), journal);
    const reloaded = new OntologyStore(deleteProbe(), dataDir);
    assert.equal(reloaded.load(), true);
    assert.equal(reloaded.count(), 2);
    assert.equal(reloaded.seq, 3);
    assert.equal(readFileSync(path.join(dir, 'edits.jsonl'), 'utf8'), '', 'stale journal lines are compacted away');
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('a torn final journal line does not swallow later commits', () => {
  const dataDir = scratch();
  try {
    const store = new OntologyStore(deleteProbe(), dataDir);
    store.replaceAll({});
    store.commit([item('a')]);
    const journal = path.join(dataDir, 'delete-probe', 'edits.jsonl');
    appendFileSync(journal, '{"seq":3,"at":"2026-12-02T00:00:00.000Z","edits":[{"type":"addOb'); // crash mid-append
    const second = new OntologyStore(deleteProbe(), dataDir);
    second.load();
    assert.equal(second.count(), 1);
    second.commit([item('b')]);
    const third = new OntologyStore(deleteProbe(), dataDir);
    third.load();
    assert.deepEqual(third.all('ProbeItem').map((row) => row.itemId).sort(), ['a', 'b']);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('a damaged complete journal record cannot erase later Action results during recovery', () => {
  const dataDir = scratch();
  try {
    const model = deleteProbe();
    const store = new OntologyStore(model, dataDir);
    store.replaceAll({});
    const operationId = store.beginAction();
    store.commit([item('middle')]);
    store.commit([item('last')], { operationId });
    const dir = path.join(dataDir, model.id);
    const journal = path.join(dir, 'edits.jsonl');
    const snapshot = path.join(dir, 'objects.json');
    const original = readFileSync(journal, 'utf8');
    const saved = readFileSync(snapshot);
    const lines = original.split('\n');
    for (const [index, damaged] of [
      [1, '{"seq":3,'], [1, 'null'], [2, '{"seq":4,'], [2, lines[1]],
      [2, '{"seq":"4","edits":[]}'], [2, '{"seq":-1,"edits":[]}'], [2, '{"edits":[]}'],
    ] as const) {
      const input = lines.with(index, damaged).join('\n');
      writeFileSync(journal, input);
      for (const readOnly of [true, false]) {
        const replay = new OntologyStore(model, dataDir);
        assert.throws(() => replay.load({ readOnly }), /invalid journal record|sequence gap/);
        assert.equal(readFileSync(journal, 'utf8'), input);
        assert.deepEqual(readFileSync(snapshot), saved);
      }
    }
    // Reinstating the intact journal recovers the edits and original completion together.
    writeFileSync(journal, original);
    const replay = new OntologyStore(model, dataDir);
    assert.ok(replay.load());
    assert.equal(replay.actionStatus(operationId), 'succeeded');
    assert.equal(replay.count(), 2);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('a torn Action completion interrupts only that operation and permits a clean restart', () => {
  const dataDir = scratch();
  try {
    const model = deleteProbe();
    const store = new OntologyStore(model, dataDir);
    store.replaceAll({});
    const completed = store.beginAction();
    store.commit([item('first')], { operationId: completed });
    const running = store.beginAction();
    store.commit([item('unfinished')], { operationId: running });
    const journal = path.join(dataDir, model.id, 'edits.jsonl');
    // Even valid JSON is uncommitted without the terminating newline.
    writeFileSync(journal, readFileSync(journal, 'utf8').slice(0, -1));
    const replay = new OntologyStore(model, dataDir);
    assert.ok(replay.load());
    assert.equal(replay.actionStatus(running), 'interrupted');
    assert.equal(replay.get('ProbeItem', 'unfinished'), undefined);
    const next = replay.beginAction();
    replay.commit([item('next')], { operationId: next });
    const again = new OntologyStore(model, dataDir);
    assert.ok(again.load());
    assert.deepEqual([completed, running, next].map(id => again.actionStatus(id)), ['succeeded', 'interrupted', 'succeeded']);
    assert.equal(again.count(), 2);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('a snapshot without a sequence number is upgraded on load', () => {
  const dataDir = scratch();
  try {
    const dir = path.join(dataDir, 'delete-probe');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'objects.json'), JSON.stringify({ ontology: 'delete-probe', source: null, objects: { ProbeItem: [{ itemId: 'old', label: 'old', weight: 1 }] } }));
    writeFileSync(path.join(dir, 'edits.jsonl'), `${JSON.stringify({ at: '2026-12-01T00:00:00.000Z', edits: [item('legacy')] })}\n`);
    const store = new OntologyStore(deleteProbe(), dataDir);
    store.load();
    assert.equal(store.count(), 2);
    assert.equal(JSON.parse(readFileSync(path.join(dir, 'objects.json'), 'utf8')).seq, 1);
    assert.equal(readFileSync(path.join(dir, 'edits.jsonl'), 'utf8'), '');
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('online backup stays consistent across a compaction mid-copy, and restore matches row counts and sha256', () => {
  const dataDir = scratch();
  const backupDir = path.join(dataDir, 'backup');
  const restoreDir = path.join(dataDir, 'restored');
  try {
    const model = deleteProbe();
    const live = new OntologyStore(model, path.join(dataDir, 'live'));
    live.replaceAll(syntheticRows(model));
    for (let i = 0; i < 5; i++) live.commit([item(`before-${i}`, i)]);
    // Between reading the journal and reading the snapshot, the server keeps
    // writing and compacts: the copy must still be one consistent state.
    const manifest = backupStores([model], path.join(dataDir, 'live'), backupDir, {
      between: (attempt) => {
        if (attempt !== 1) return;
        live.commit([item('during', 9)]);
        live.snapshot();
      },
    });
    const entry = manifest.ontologies['delete-probe'];
    assert.equal(entry.headSeq, live.seq);
    assert.equal(entry.rowCount, live.count());
    assert.equal(entry.stateSha256, stateDigest(live).stateSha256);
    verifyBackup([model], backupDir);

    const restored = restoreStores([model], backupDir, restoreDir);
    assert.equal(restored[0].rowCount, entry.rowCount);
    assert.equal(restored[0].stateSha256, entry.stateSha256);
    assert.throws(() => restoreStores([model], backupDir, restoreDir), /--replace/);
    const again = restoreStores([model], backupDir, restoreDir, { replace: true });
    assert.ok(again[0].movedAside && existsSync(again[0].movedAside), 'the replaced directory is kept');

    // A tampered file is refused before anything is written.
    writeFileSync(path.join(backupDir, 'delete-probe', 'edits.jsonl'), 'x');
    assert.throws(() => verifyBackup([model], backupDir), /sha256/);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('a backup refuses a journal with a sequence gap after retries', () => {
  const dataDir = scratch();
  try {
    const model = deleteProbe();
    const store = new OntologyStore(model, dataDir);
    store.replaceAll({});
    store.commit([item('a')]);
    appendFileSync(path.join(dataDir, 'delete-probe', 'edits.jsonl'), `${JSON.stringify({ seq: 9, at: 'x', edits: [] })}\n`);
    assert.throws(() => backupStores([model], dataDir, path.join(dataDir, 'backup')), /sequence gap/);
    assert.equal(existsSync(path.join(dataDir, 'backup')), false);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('submission criteria can compare a stored property of an object parameter', async () => {
  const token = randomBytes(32).toString('base64url');
  // Guard: only an item whose stored weight is below 10 may be deleted.
  const model = withCriteriaOverlay(deleteProbe(), {
    'delete-probe-item': [{
      condition: { type: 'comparison', comparison: { operator: 'LESS_THAN', left: { type: 'objectParameterPropertyValue', objectParameterPropertyValue: { parameterId: 'objectToDeleteParameter', propertyTypeId: 'weight' } }, right: { type: 'staticValue', staticValue: { type: 'integer', integer: 10 } } } },
      failureMessage: 'only light items may be deleted',
    }],
  } as never);
  const server = await startOsdkServer({ models: [model], token, seed: false });
  try {
    const store = server.stores.get('delete-probe')!;
    store.commit([item('light', 3), item('heavy', 50)]);
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const apply = async (pk: string) => {
      const response = await fetch(`${server.url}api/v2/ontologies/delete-probe/actions/delete-probe-item/apply`, {
        method: 'POST', headers, body: JSON.stringify({ parameters: { objectToDeleteParameter: pk }, options: { mode: 'VALIDATE_AND_EXECUTE' } }),
      });
      return { status: response.status, body: await response.json() as Record<string, any> };
    };
    const heavy = await apply('heavy');
    assert.equal(heavy.body.validation?.result, 'INVALID', JSON.stringify(heavy.body));
    assert.equal(heavy.body.validation.submissionCriteria[0].configuredFailureMessage, 'only light items may be deleted');
    assert.ok(store.get('ProbeItem', 'heavy'), 'the guarded object is unchanged');
    const light = await apply('light');
    assert.equal(light.status, 200, JSON.stringify(light.body));
    assert.notEqual(light.body.validation?.result, 'INVALID');
    assert.equal(store.get('ProbeItem', 'light'), undefined);
  } finally {
    await server.close();
  }
});

test('an empty start writes an empty snapshot that backs up', async () => {
  const dataDir = scratch();
  try {
    const server = await startOsdkServer({ models: [deleteProbe()], token: randomBytes(32).toString('base64url'), dataDir, seed: false });
    await server.close();
    const manifest = backupStores([deleteProbe()], dataDir, path.join(dataDir, 'backup'));
    assert.equal(manifest.ontologies['delete-probe'].rowCount, 0);
    assert.equal(manifest.ontologies['delete-probe'].headSeq, 0);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('the official client round-trips against a server started empty', async () => {
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [deleteProbe()], token, seed: false });
  try {
    assert.equal(server.stores.get('delete-probe')!.count(), 0);
    const client = createClient(server.url.replace(/\/$/, ''), deleteProbe().rid, async () => token);
    await client({ apiName: 'create-probe-item', type: 'action' } as never).applyAction({ itemId: 'one', label: 'one', weight: 1 } as never);
    const page = await client({ apiName: 'ProbeItem', type: 'object', primaryKeyApiName: 'itemId' } as never).fetchPage();
    assert.deepEqual(page.data.map((row: any) => row.itemId), ['one']);
  } finally {
    await server.close();
  }
});

/** A model with one more object type, which holds no rows. */
function withEmptyType(model: ReturnType<typeof deleteProbe>) {
  const copy = structuredClone(model);
  const probe = copy.objectTypes.ProbeItem;
  copy.objectTypes.ZzEmptyProbe = { ...structuredClone(probe), apiName: 'ZzEmptyProbe' };
  return copy;
}

/** The digest every manifest before digest version 2 carried: every type name of the model, empty or not. */
function stateSha256V1(store: OntologyStore, typeNames: string[]): string {
  const canonical = (value: unknown): string => {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as any)[key])}`).join(',')}}`;
    return JSON.stringify(value);
  };
  const hash = createHash('sha256');
  for (const typeName of [...typeNames].sort()) {
    const rows = store.model.objectTypes[typeName] ? store.all(typeName).map(canonical).sort() : [];
    hash.update(`${typeName}\n`);
    for (const row of rows) hash.update(`${row}\n`);
  }
  return hash.digest('hex');
}

test('the state digest ignores empty object types and changes when a row changes', () => {
  const dataDir = scratch();
  try {
    const model = deleteProbe();
    const store = new OntologyStore(model, path.join(dataDir, 'a'));
    store.replaceAll({ ProbeItem: [{ itemId: 'a', label: 'a', weight: 1 }, { itemId: 'b', label: 'b', weight: 2 }] });
    const wider = new OntologyStore(withEmptyType(model), path.join(dataDir, 'b'));
    wider.replaceAll({ ProbeItem: [{ itemId: 'b', label: 'b', weight: 2 }, { itemId: 'a', label: 'a', weight: 1 }] });
    assert.equal(Object.keys(wider.model.objectTypes).length, Object.keys(model.objectTypes).length + 1);
    assert.equal(stateDigest(wider).stateSha256, stateDigest(store).stateSha256, 'an empty type does not change the digest');
    assert.deepEqual(stateDigest(wider).rowsByType, stateDigest(store).rowsByType);

    const changed = new OntologyStore(model, path.join(dataDir, 'c'));
    changed.replaceAll({ ProbeItem: [{ itemId: 'a', label: 'a', weight: 1 }, { itemId: 'b', label: 'b', weight: 3 }] });
    assert.notEqual(stateDigest(changed).stateSha256, stateDigest(store).stateSha256, 'one changed property changes the digest');
    const fewer = new OntologyStore(model, path.join(dataDir, 'd'));
    fewer.replaceAll({ ProbeItem: [{ itemId: 'a', label: 'a', weight: 1 }] });
    assert.notEqual(stateDigest(fewer).stateSha256, stateDigest(store).stateSha256, 'a missing row changes the digest');
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('a backup made under one model verifies and restores after an empty type is added', () => {
  const dataDir = scratch();
  try {
    const model = deleteProbe();
    const live = new OntologyStore(model, path.join(dataDir, 'live'));
    live.replaceAll(syntheticRows(model));
    const manifest = backupStores([model], path.join(dataDir, 'live'), path.join(dataDir, 'backup'));
    assert.equal(manifest.ontologies['delete-probe'].stateDigestVersion, STATE_DIGEST_VERSION);
    const restored = restoreStores([withEmptyType(model)], path.join(dataDir, 'backup'), path.join(dataDir, 'restored'));
    assert.equal(restored[0].stateSha256, manifest.ontologies['delete-probe'].stateSha256);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('a backup taken before storage-worktree v2 verifies and restores under the v2 model, and altered data is still refused', () => {
  const dataDir = scratch();
  const backupDir = path.join(dataDir, 'backup');
  try {
    const [v2] = loadModels(['storage-worktree']);
    const lists = (legacyDigestTypes.ontologies as Record<string, { commit: string; objectTypes: string[] }[]>)['storage-worktree'];
    const v1Types = lists.find((entry) => entry.commit === '967d2ee')!.objectTypes;
    const added = Object.keys(v2.objectTypes).filter((name) => !v1Types.includes(name));
    assert.deepEqual(added.sort(), ['IssueCorrelation', 'ManagedFolderNode', 'PrunableWorktreeRef', 'WorktreeTriageAction']);

    // Data a pre-v2 server held: rows only in the 20 types v1 knew.
    const rows = Object.fromEntries(Object.entries(syntheticRows(v2, 3)).filter(([name]) => v1Types.includes(name)));
    const live = new OntologyStore(v2, path.join(dataDir, 'live'));
    live.replaceAll(rows);
    backupStores([v2], path.join(dataDir, 'live'), backupDir);
    // Rewrite the manifest as the pre-v2 checkout wrote it: no digest version,
    // and the version-1 digest over the v1 model's 20 type names.
    const manifestFile = path.join(backupDir, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as BackupManifest;
    const entry = manifest.ontologies['storage-worktree'];
    delete entry.stateDigestVersion;
    entry.stateSha256 = stateSha256V1(live, v1Types);
    assert.notEqual(entry.stateSha256, stateSha256V1(live, Object.keys(v2.objectTypes)), 'the v1 digest depends on the type list');
    writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);

    verifyBackup([v2], backupDir);
    const restored = restoreStores([v2], backupDir, path.join(dataDir, 'restored'));
    assert.equal(restored[0].rowCount, entry.rowCount);
    assert.equal(restored[0].stateSha256, entry.stateSha256);
    const back = new OntologyStore(v2, path.join(dataDir, 'restored'));
    back.load({ readOnly: true });
    assert.equal(stateDigest(back).stateSha256, stateDigest(live).stateSha256);

    // A version-1 digest of other data is refused by verify and by restore.
    const other = new OntologyStore(v2, path.join(dataDir, 'other'));
    const [firstType] = Object.keys(rows).sort();
    other.replaceAll({ ...rows, [firstType]: rows[firstType].slice(1) });
    entry.stateSha256 = stateSha256V1(other, v1Types);
    entry.rowCount = other.count();
    writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
    assert.throws(() => verifyBackup([v2], backupDir), /does not match the manifest/);
    assert.throws(() => restoreStores([v2], backupDir, path.join(dataDir, 'restored-2')), /does not match the manifest/);
    assert.equal(existsSync(path.join(dataDir, 'restored-2', 'storage-worktree')), false, 'nothing is written');

    // Same row count, one changed row: still refused.
    entry.rowCount = live.count();
    const tweaked = Object.fromEntries(Object.entries(rows).map(([name, list]) => [name, list.map((row) => ({ ...row }))]));
    const pk = v2.objectTypes[firstType].primaryKey;
    const victim = tweaked[firstType][0];
    const prop = Object.keys(victim).find((key) => key !== pk && typeof victim[key] === 'string')!;
    victim[prop] = `${victim[prop]}-changed`;
    const altered = new OntologyStore(v2, path.join(dataDir, 'altered'));
    altered.replaceAll(tweaked);
    entry.stateSha256 = stateSha256V1(altered, v1Types);
    writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
    assert.throws(() => verifyBackup([v2], backupDir), /does not match the manifest/);

    // An unknown digest version is refused rather than guessed.
    (entry as any).stateDigestVersion = 3;
    writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
    assert.throws(() => verifyBackup([v2], backupDir), /unknown state digest version 3/);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('the frozen legacy type lists cover every ontology registered before the freeze', () => {
  const lists = legacyDigestTypes.ontologies as Record<string, { objectTypes: string[] }[]>;
  // Ontologies registered after the freeze (Yataverse 538 and later) never had
  // version-1 manifests, so the frozen file does not grow for them.
  const beforeFreeze = ['bot-execution', 'flow-needs-you', 'patrol-ontology', 'pc-7735hs-shipment', 'storage-worktree'];
  assert.deepEqual(Object.keys(lists).sort(), beforeFreeze);
  for (const model of loadModels()) {
    if (!beforeFreeze.includes(model.id)) continue;
    assert.ok(lists[model.id]?.length, `${model.id} has legacy type lists`);
    for (const entry of lists[model.id]) assert.deepEqual(entry.objectTypes, [...entry.objectTypes].sort());
  }
  for (const id of beforeFreeze) assert.ok(loadModels([id]).length, `${id} is still registered`);
});

test('Scenario revisions survive journal replay and compaction without retaining deleted object keys', () => {
  const dataDir = scratch();
  try {
    const store = new OntologyStore(deleteProbe(), dataDir);
    store.replaceAll({});
    const before = store.seq;
    const id = 'temporary-removed-value';
    store.commit([item(id), { type: 'deleteObject', objectType: 'ProbeItem', primaryKey: id }]);
    const replay = new OntologyStore(deleteProbe(), dataDir);
    assert.equal(replay.load({ readOnly: true }), true);
    assert.equal(replay.editedSince('ProbeItem', id, before), true);
    assert.equal(replay.editedSince('ProbeItem', id, replay.seq), false);
    assert.equal(replay.editedSince('ProbeParent', id, before), false);
    replay.snapshot();
    const file = path.join(dataDir, 'delete-probe', 'objects.json');
    const raw = readFileSync(file, 'utf8');
    assert.ok(!raw.includes(id));
    const saved = JSON.parse(raw);
    const digest = Object.keys(saved.objectRevisions)[0];
    const restore = () => {
      const next = new OntologyStore(deleteProbe(), dataDir);
      assert.ok(next.load({ readOnly: true }));
      return next.editedSince('ProbeItem', id, before);
    };
    assert.equal(restore(), true);
    saved.objectRevisions[digest].at = 0;
    writeFileSync(file, JSON.stringify(saved));
    assert.equal(restore(), false);
    saved.objectRevisions[digest].seq = saved.seq + 1;
    writeFileSync(file, JSON.stringify(saved));
    assert.throws(restore, /Invalid object revision/);
    delete saved.objectRevisions;
    writeFileSync(file, JSON.stringify(saved));
    assert.equal(restore(), false);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
