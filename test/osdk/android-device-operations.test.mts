import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as data from '../../examples/android-os/device-operations.mts';

const model = JSON.parse(readFileSync(new URL('../../examples/android-os/device-operations.model.json', import.meta.url), 'utf8'));
const tables: [string, Record<string, unknown>[]][] = [
  ['AwaiOpSource', data.sources], ['AwaiOpScreen', data.screens], ['AwaiOpItem', data.items], ['AwaiOpReading', data.readings],
  ['AwaiOpProcedure', data.procedures], ['AwaiOpStep', data.steps], ['AwaiOpRun', data.runs], ['AwaiOpHypothesis', data.hypotheses],
  ['AwaiOpProcess', data.processes], ['AwaiOpArtifact', data.artifacts], ['AwaiOpProcessArtifact', data.processArtifacts],
  ['AwaiOpGate', data.gates], ['AwaiOpMeasure', data.measures],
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
  assert.deepEqual(names, ['add-procedure-step', 'decide-gate', 'link-process-artifact', 'record-artifact', 'record-gate',
    'record-item-reading', 'record-measure', 'record-procedure-run', 'record-process', 'record-screen', 'record-screen-item',
    'set-artifact-state', 'set-hypothesis-status', 'set-procedure-state', 'set-process-state']);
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

test('the recovery of unit 2 is one ordered process chain, and every gate and artifact it names exists', () => {
  const flow = data.opProcessFlow('recover-unit2-v4-migration');
  assert.deepEqual(flow.map(p => p.seq), flow.map((_, i) => i + 1));
  for (const p of data.processes) {
    if (p.gateId) assert.ok(data.gates.some(g => g.gateId === p.gateId), p.processId);
    if (p.afterProcessId) assert.ok(data.processes.find(x => x.processId === p.afterProcessId)!.seq < p.seq, p.processId);
  }
  // A signed artifact carries both hashes, and a signing process is always the owner's.
  for (const a of data.artifacts.filter(x => x.state === 'signed')) assert.match(a.signedSha256, /^[0-9a-f]{64}$/, a.artifactId);
  for (const p of data.processes.filter(x => x.kind === 'sign')) assert.equal(p.actor, 'owner', p.processId);
});

test('the agent continues staging next, and asks the owner before revoking db v1', () => {
  const next = data.opNextActions('recover-unit2-v4-migration');
  assert.deepEqual(next.map(n => [n.processId, n.action]), [['u2-stage', 'continue']]);
  // Walk the chain forward: once every device step is done, only the open db v1 gate is left, as a question.
  const saved = data.processes.map(p => p.state);
  try {
    for (const p of data.processes) if (p.seq <= 18) p.state = 'done';
    assert.deepEqual(data.opNextActions('recover-unit2-v4-migration').map(n => [n.processId, n.action, n.holder]),
      [['u2-revoke-db-v1', 'ask', 'owner']]);
  } finally { data.processes.forEach((p, i) => { p.state = saved[i]; }); }
});

test('the constraint is the owner: most measured seconds are waits for a holder, and unknown is never counted as 0', () => {
  const [top] = data.opConstraint('recover-unit2-v4-migration');
  assert.equal(top.resource, 'owner');
  assert.equal(top.seconds, top.waitSeconds);
  assert.equal(top.unknown, 1);
  for (const m of data.measures) assert.match(m.seconds, /^(\d+|unknown)$/, m.measureId);
});

test('the ESP recovery traces back through the signed GBL to the NV policy read on the unit', () => {
  const lineage = data.opArtifactLineage('esp-recovery-609d34').map(x => x.artifactId);
  assert.deepEqual(lineage, ['esp-recovery-609d34', 'gbl-v4mig-609d34', 'u2-nv-policy', 'inv-609d34', 'inv-609d34-unsigned']);
});
