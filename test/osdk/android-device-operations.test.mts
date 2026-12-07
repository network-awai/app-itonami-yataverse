import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as data from '../../examples/android-os/device-operations.mts';

const model = JSON.parse(readFileSync(new URL('../../examples/android-os/device-operations.model.json', import.meta.url), 'utf8'));
const tables: [string, Record<string, unknown>[]][] = [
  ['AwaiOpSource', data.sources], ['AwaiOpScreen', data.screens], ['AwaiOpItem', data.items], ['AwaiOpReading', data.readings],
  ['AwaiOpProcedure', data.procedures], ['AwaiOpStep', data.steps], ['AwaiOpRun', data.runs], ['AwaiOpHypothesis', data.hypotheses],
];

test('every resource is an object type with rows that match it, and every primary key is unique', () => {
  assert.deepEqual(Object.keys(model.objectTypes).sort(), tables.map(([apiName]) => apiName).sort());
  for (const [apiName, rows] of tables) {
    const type = model.objectTypes[apiName];
    for (const row of rows) assert.deepEqual(Object.keys(row).sort(), Object.keys(type.properties).sort(), apiName);
    assert.equal(new Set(rows.map(row => row[type.primaryKey])).size, rows.length, apiName);
  }
});

test('every link joins on a foreign key, and every non-empty foreign key resolves', () => {
  const byType = new Map(tables);
  for (const link of model.links as { sourceType: string; targetType: string; foreignKeyProperty: string; cardinality: string }[]) {
    if (link.cardinality !== 'ONE') continue;
    const keys = new Set(byType.get(link.targetType)!.map(row => row[model.objectTypes[link.targetType].primaryKey]));
    for (const row of byType.get(link.sourceType)!) {
      const value = row[link.foreignKeyProperty];
      if (value !== '') assert.ok(keys.has(value), `${link.sourceType}.${link.foreignKeyProperty}=${value} -> ${link.targetType}`);
    }
  }
});

test('the actions are the only writes, and functions have implementations', () => {
  const names = Object.values(model.actionTypes as Record<string, { apiName: string }>).map(a => a.apiName).sort();
  assert.deepEqual(names, ['add-procedure-step', 'record-item-reading', 'record-procedure-run', 'record-screen', 'record-screen-item',
    'set-hypothesis-status', 'set-procedure-state']);
  assert.deepEqual(Object.keys(data.deviceOperationsFunctionImplementations).sort(), data.deviceOperationsFunctions.map(f => f.apiName).sort());
});

test('steps are numbered from 1 without gaps, and an unverified step is never called observed', () => {
  for (const p of data.procedures) {
    const seqs = data.steps.filter(s => s.procedureId === p.procedureId).map(s => s.seq).sort((a, b) => a - b);
    assert.ok(seqs.length > 0, p.procedureId);
    assert.deepEqual(seqs, seqs.map((_, i) => i + 1), p.procedureId);
  }
  for (const s of data.steps) assert.equal(s.state === 'verified', s.basis === 'observed-device', s.stepId);
  // A verified procedure has only verified steps; a planned one has at least one unverified step.
  for (const p of data.procedures) {
    const states = data.steps.filter(s => s.procedureId === p.procedureId).map(s => s.state);
    if (p.state === 'verified') assert.ok(states.every(x => x === 'verified'), p.procedureId);
    if (p.state === 'planned') assert.ok(states.some(x => x === 'unverified'), p.procedureId);
  }
});

test('the Secure Boot screen is reached from Main through Security, and the unit reads Enabled now', () => {
  assert.deepEqual(data.opScreenPath('ami-setup-secure-boot').map(s => s.screenId), ['ami-setup-main', 'ami-setup-security', 'ami-setup-secure-boot']);
  const latest = new Map(data.opUnitLatest('7735hs-609d34').map(r => [r.itemId, r.value]));
  assert.match(latest.get('sb-secure-boot')!, /^Enabled/);
  assert.equal(latest.get('sb-system-mode'), 'User');
});

test('what runs without a person or owner approval is exactly the verified, approval-free procedures', () => {
  assert.deepEqual(data.opRunnableUnattended().sort(), ['check-unsigned-refused', 'enter-bios-setup', 'pxe-boot-one', 'remote-reboot']);
  assert.ok(!data.opRunnableUnattended().includes('bios-enable-secure-boot'));
  assert.equal(data.opProcedurePlan('bios-enable-secure-boot').length, 7);
});

test('no password, key material or vault reference is recorded', () => {
  const text = readFileSync(new URL('../../examples/android-os/device-operations.mts', import.meta.url), 'utf8');
  assert.doesNotMatch(text, /op:\/\/|PRIVATE KEY/);
});

test('unit 2 reads the GBL panic last, and recovery is a disk-writing procedure that needs the owner', () => {
  const latest = new Map(data.opUnitLatest('7735hs-609d34').map(r => [r.itemId, r.value]));
  assert.match(latest.get('gbl-panic')!, /UnificationError\(InvalidInput\)/);
  const reinstall = data.procedures.find(p => p.procedureId === 'reinstall-signed-installer')!;
  assert.equal(reinstall.writesDisk, 'yes');
  assert.notEqual(reinstall.needsOwner, 'no');
  const h = data.hypotheses.find(x => x.hypothesisId === 'slot-a-attempts-exhausted')!;
  assert.equal(h.status, 'supported');
  assert.match(h.evidenceAgainst, /読んでいない/);
});
