import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as data from '../../examples/android-os/fleet-ota.mts';

const model = JSON.parse(readFileSync(new URL('../../examples/android-os/fleet-ota.model.json', import.meta.url), 'utf8'));

const tables: [string, Record<string, unknown>[]][] = [
  ['AwaiFleetSource', data.sources], ['AwaiFleetHardwareModel', data.hardwareModels], ['AwaiFleetImage', data.images],
  ['AwaiFleetHost', data.hosts], ['AwaiFleetService', data.services], ['AwaiFleet', data.fleets], ['AwaiFleetInstaller', data.installers],
  ['AwaiFleetUnit', data.units], ['AwaiFleetKvmOperation', data.kvmOperations], ['AwaiFleetStage', data.stages],
  ['AwaiFleetInstallerStep', data.installerSteps], ['AwaiFleetInstallerReport', data.installerReports], ['AwaiFleetStageRun', data.stageRuns],
  ['AwaiFleetDecision', data.decisions], ['AwaiFleetBlocker', data.blockers], ['AwaiFleetStageBlock', data.stageBlocks],
  ['AwaiFleetObservation', data.observations],
];

test('every resource is an object type with rows that match it, and every primary key is unique', () => {
  assert.deepEqual(Object.keys(model.objectTypes).sort(), tables.map(([apiName]) => apiName).sort());
  for (const [apiName, rows] of tables) {
    const type = model.objectTypes[apiName];
    const properties = Object.keys(type.properties).sort();
    for (const row of rows) assert.deepEqual(Object.keys(row).sort(), properties, apiName);
    assert.equal(new Set(rows.map(row => row[type.primaryKey])).size, rows.length, apiName);
    // A display name is the property's own, not one copied from another property.
    for (const [name, property] of Object.entries(type.properties as Record<string, { displayName: string }>)) {
      assert.equal(property.displayName.toLowerCase(), name.toLowerCase(), `${apiName}.${name}`);
    }
  }
});

test('every link joins on a foreign key, and every non-empty foreign key resolves', () => {
  const byType = new Map(tables);
  for (const link of model.links as { sourceType: string; targetType: string; foreignKeyProperty: string; cardinality: string; targetKey: string; sourceKey: string }[]) {
    if (link.cardinality !== 'ONE') continue;
    const target = model.objectTypes[link.targetType];
    const keys = new Set(byType.get(link.targetType)!.map(row => row[target.primaryKey]));
    for (const row of byType.get(link.sourceType)!) {
      const value = row[link.foreignKeyProperty];
      if (value !== '') assert.ok(keys.has(value), `${link.sourceType}.${link.foreignKeyProperty}=${value} -> ${link.targetType}`);
    }
  }
});

test('the actions are the only writes, with kebab-case names', () => {
  const names = Object.values(model.actionTypes as Record<string, { apiName: string }>).map(action => action.apiName).sort();
  assert.deepEqual(names, [
    'open-fleet-blocker', 'record-fleet-observation', 'record-installer-report', 'record-owner-decision', 'record-stage-run',
    'register-fleet-unit', 'resolve-fleet-blocker', 'set-fleet-stage-state', 'set-fleet-unit-state',
  ]);
  for (const name of names) assert.match(name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
});

test('functions are declared as query definitions and each has an implementation', () => {
  assert.equal(new Set(data.fleetFunctions.map(f => f.rid)).size, data.fleetFunctions.length);
  for (const f of data.fleetFunctions) {
    assert.match(f.rid, /^ri\.function-registry\.main\.function\.[0-9a-f-]{36}$/);
    assert.equal(typeof data.fleetFunctionImplementations[f.apiName], 'function', f.apiName);
  }
  assert.deepEqual(Object.keys(data.fleetFunctionImplementations).sort(), data.fleetFunctions.map(f => f.apiName).sort());
});

test('nothing is unsourced, nothing is called inferred, and no secret is recorded', () => {
  assert.deepEqual(data.fleetUnsourcedRecords(), []);
  const text = JSON.stringify(tables);
  assert.doesNotMatch(text, /"inferred"/);
  assert.doesNotMatch(text, /op:\/\/|passwordCommand|BEGIN [A-Z ]*PRIVATE/);
  // The OS line of the factory image was read from documents, not from the image, so it stays unknown.
  assert.equal(data.images[0].osLine, 'unknown');
});

test('VM runs never count as device measurements, and the five-minute setup is not proven', () => {
  assert.ok(data.stageRuns.length > 0);
  for (const run of data.stageRuns) assert.equal(run.environment, 'vm');
  assert.equal(data.fleetFiveMinuteSetupProven(), false);
  assert.deepEqual(data.installerReports, []);
});

test('the 7735HS #2 waits for the owner, and its MAC collides with the 6600H record', () => {
  assert.deepEqual(data.fleetUnitNextAction('7735hs-2'), {
    unitId: '7735hs-2', action: 'wait-for-owner',
    blockedBy: ['unit2-disk-not-blank', 'unit2-no-network-service', 'unit2-identity-conflict'], ownerDecisions: ['unit2-wipe-or-keep'],
  });
  assert.deepEqual(data.fleetIdentityConflicts(), [{ unitIds: ['7735hs-2', 'lab-6600h-1'], field: 'lanMac', value: '0c:47:a9:60:99:4a' }]);
  assert.equal(data.fleetUnitNextAction('nope').action, 'unknown-unit');
});

test('the factory image is not a from-build of the pilot feed, and pending decisions name what they block', () => {
  assert.equal(data.fleetImageInFeed('factory-v4-1796368467').inFeed, false);
  const pending = Object.fromEntries(data.fleetPendingOwnerDecisions().map(d => [d.decisionId, d.blocks]));
  assert.deepEqual(pending, {
    'unit2-wipe-or-keep': ['unit2-disk-not-blank'], 'fleet-image-release': ['fleet-image'], 'comet-video-format': ['snapshot-on-comet-q'],
  });
  const readiness = Object.fromEntries(data.fleetStageReadiness().map(s => [s.stageId, s]));
  assert.deepEqual(readiness['boot-installer'].ownerDecisions, ['bios-boot-order', 'comet-video-format']);
  for (const s of data.fleetStageReadiness()) assert.equal(s.state === 'ready', s.openBlockers.length === 0, s.stageId);
});
