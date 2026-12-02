// Journal sequence numbers, crash recovery, online backup and verified
// restore for the OSDK store, plus object-property submission criteria.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@osdk/client';
import { withCriteriaOverlay } from '../../src/osdk/model.mts';
import { backupStores, restoreStores, stateDigest, verifyBackup } from '../../src/osdk/backup.mts';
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
