import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { validateIr } from '../../src/osdk/acceptance.mts';
import { makerNamespace } from '../../src/osdk/maker-namespace.mts';
import { parseRegistry } from '../../src/osdk/sources.mts';

const root = resolve(import.meta.dirname, '../..');
const type = 'team.people.Employee';
const action = 'team.people.change-name';
const input = `
import { defineInterface, defineModifyInterfaceObjectAction, defineObject, defineSharedPropertyType } from '@osdk/maker';
const name = defineSharedPropertyType({ apiName: 'name', type: 'string', displayName: 'Name' });
const party = defineInterface({ apiName: 'Party', displayName: 'Party', properties: { name } });
const worker = defineInterface({
  apiName: 'Worker', displayName: 'Worker', extends: [party], properties: { jobTitle: { type: 'string' } },
});
defineObject({
  apiName: 'Employee', displayName: 'Employee', pluralDisplayName: 'Employees',
  primaryKeyPropertyApiName: 'id', titlePropertyApiName: 'name',
  properties: { id: { type: 'string' }, name: { type: 'string', sharedPropertyType: name }, role: { type: 'string' } },
  implementsInterfaces: [{ implements: worker, propertyMapping: [
    { interfaceProperty: 'name', mapsTo: 'name' }, { interfaceProperty: 'jobTitle', mapsTo: 'role' },
  ] }],
});
defineModifyInterfaceObjectAction({ apiName: 'change-name', interfaceType: party });
`;

const lifecycle = `
import { defineCreateInterfaceObjectAction, defineDeleteInterfaceObjectAction, defineInterface, defineObject } from '@osdk/maker';
const interfaceType = defineInterface({
  apiName: 'Asset', displayName: 'Asset', properties: { key: { type: 'string' }, title: { type: 'string' } },
});
const implement = (apiName: string) => defineObject({
  apiName, displayName: apiName, pluralDisplayName: apiName + 's',
  primaryKeyPropertyApiName: 'id', titlePropertyApiName: 'name',
  properties: { id: { type: 'string' }, name: { type: 'string' } },
  implementsInterfaces: [{ implements: interfaceType, propertyMapping: [
    { interfaceProperty: 'key', mapsTo: 'id' }, { interfaceProperty: 'title', mapsTo: 'name' },
  ] }],
});
implement('Bike');
const objectType = implement('Car');
defineCreateInterfaceObjectAction({ interfaceType, apiName: 'create-asset' });
defineCreateInterfaceObjectAction({ interfaceType, objectType, apiName: 'create-car' });
defineDeleteInterfaceObjectAction({ interfaceType, apiName: 'remove-asset' });
`;

test('Maker namespace follows CLI syntax, stays separate from the registry id and requires source', () => {
  assert.equal(makerNamespace('team-2.people.'), 'team-2.people.');
  assert.equal(makerNamespace('a'.repeat(1022)).length, 1023);
  for (const value of ['', 'Team', 'a..b', 'team..', '.team', 'a/b', 'a'.repeat(1023), null, 42]) {
    assert.throws(() => makerNamespace(value), /apiNamespace/);
  }
  const entry = { id: 'people', source: 'people', displayName: 'People', description: 'People', apiNamespace: 'team.people' };
  assert.deepEqual(parseRegistry({ ontologies: [entry] }), [{ ...entry, apiNamespace: 'team.people.' }]);
  assert.throws(() => parseRegistry({ ontologies: [{ ...entry, vendored: 'vendor', entry: 'ontology.json' }] }), /Maker source/);
});

test('stage preserves qualified identity across validation, resident checks, updates and recompilation', t => {
  const scratch = join(root, '.agent-output');
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, 'qualified-stage-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Stage mutates its registry and vendored sources. Run a disposable copy.
  for (const item of ['src', 'scripts/osdk', 'package.json']) {
    cpSync(join(root, item), join(dir, item), { recursive: true });
  }
  const source = join(dir, 'input', 'people', 'ontology.mts');
  mkdirSync(join(dir, 'input', 'people'), { recursive: true });
  writeFileSync(source, input);
  const run = (script: string, args: string[], status = 0) => {
    const result = spawnSync(process.execPath, ['scripts/osdk/' + script + '.mts', ...args], {
      cwd: dir, encoding: 'utf8', env: { ...process.env, YATAVERSE_OSDK_WORKSPACES: join(dir, 'input') },
    });
    assert.equal(result.status, status, result.stderr + result.stdout);
    return result.stderr + result.stdout;
  };
  const id = 'qualified-probe';
  const stage = ['stage', '--id', id, '--workspace', 'people', '--prefix', 'qualified-', '--display-name', 'People', '--description', 'People'];
  const report = (registration = id) => JSON.parse(readFileSync(join(dir, '.agent-output/accept', registration, 'stage-report.json'), 'utf8'));
  run('accept-ontology', [...stage, '--api-namespace', 'team.people', '--resident',
    JSON.stringify({ objectTypes: [type], actions: { [action]: 'validate-only' } })]);
  const result = report();
  assert.equal(result.result, 'accepted');
  assert.equal(result.apiNamespace, 'team.people.');
  assert.deepEqual(Object.keys(result.smoke.listed), [type]);
  assert.equal(result.smoke.actions[0].action, action);
  assert.deepEqual(result.smoke.actions[0].params.sort(), ['interfaceObjectToModifyParameter', 'team.people.name']);
  assert.equal(result.smoke.actions[0].validateOnly, 'VALID');
  assert.equal(result.smoke.actions[0].validateOnlyPersisted, false);
  assert.equal(result.smoke.actions[0].returnEdits.modified, 1);
  const restricted = result.residentSmoke.actions[0];
  assert.equal(restricted.validateOnly, 'VALID');
  assert.equal(restricted.execute.errorName, 'ActionNotPermitted');
  assert.equal(restricted.applyBatch.errorName, 'ActionNotPermitted');
  assert.equal(restricted.storeUnchanged, true);
  const ir = JSON.parse(readFileSync(join(dir, '.agent-output/osdk-src', id, 'ontology.ir.json'), 'utf8'));
  for (const prefix of [undefined, 'team', 'team.people2', 'other.people']) {
    assert.deepEqual(validateIr(ir, id, prefix).findings.map(f => f.code), ['object-api-name', 'action-api-name']);
  }
  assert.deepEqual(validateIr(ir, id, 'team.people').findings, []);
  const registry = join(dir, 'src/osdk/registry.json');
  const original = readFileSync(registry, 'utf8');
  const entry = parseRegistry(JSON.parse(original)).find(e => e.id === id)!;
  assert.equal(entry.apiNamespace, result.apiNamespace);
  assert.equal(JSON.parse(readFileSync(join(dir, entry.vendored!, 'PROVENANCE.json'), 'utf8')).apiNamespace, result.apiNamespace);
  assert.match(run('compile-ontologies', ['--check', id]), /up to date/);
  run('accept-ontology', [...stage, '--update']);
  assert.equal(report().apiNamespace, result.apiNamespace);
  assert.match(run('accept-ontology', [...stage, '--update', '--api-namespace', 'other'], 2), /cannot change/);
  assert.equal(readFileSync(registry, 'utf8'), original);
  const invalid = structuredClone(ir);
  const object = invalid.ontology.objectTypes[type];
  const operation = invalid.ontology.actionTypes[action];
  object.objectType.apiName = 'team.people.employee';
  operation.actionType.metadata.apiName = 'team.people.changeName';
  invalid.ontology.objectTypes = { [object.objectType.apiName]: object };
  invalid.ontology.actionTypes = { [operation.actionType.metadata.apiName]: operation };
  assert.deepEqual(validateIr(invalid, id, 'team.people').findings.map(f => f.code), ['object-api-name', 'action-api-name']);
  writeFileSync(source, input.replace("'Employee'", "'other.Employee'").replace("'change-name'", "'other.change-name'"));
  run('accept-ontology', [...stage, '--update'], 2);
  assert.equal(report().rolledBack, true);
  assert.deepEqual(report().findings.map((f: { code: string }) => f.code), ['object-api-name', 'action-api-name']);
  assert.equal(readFileSync(registry, 'utf8'), original);
  assert.equal(readFileSync(join(dir, entry.vendored!, 'ontology.mts'), 'utf8'), input);
  assert.match(run('compile-ontologies', ['--check', id]), /up to date/);

  // Select an implementation from the profile. The first one is hidden and
  // the fixed create action only accepts the second one even in full mode.
  mkdirSync(join(dir, 'input', 'assets'));
  writeFileSync(join(dir, 'input', 'assets/ontology.mts'), lifecycle);
  run('accept-ontology', ['stage', '--id', 'assets', '--workspace', 'assets', '--display-name', 'Assets',
    '--description', 'Assets', '--api-namespace', 'team.people.', '--resident', JSON.stringify({
      objectTypes: ['team.people.Car'],
      actions: { 'team.people.create-asset': 'validate-only', 'team.people.create-car': 'validate-only',
        'team.people.remove-asset': 'validate-only' },
    })]);
  const assets = report('assets');
  assert.equal(assets.result, 'accepted');
  const [create, fixed, remove] = assets.smoke.actions;
  assert.deepEqual(create.returnEdits.editedObjectTypes, ['team.people.Bike']);
  assert.deepEqual(fixed.returnEdits.editedObjectTypes, ['team.people.Car']);
  assert.equal(remove.returnEdits.deleted, 1);
  assert.deepEqual(Object.keys(assets.residentSmoke.listed), ['team.people.Car']);
  assert.equal(assets.residentSmoke.actions.length, 3);
  for (const checked of assets.residentSmoke.actions) {
    assert.equal(checked.validateOnly, 'VALID');
    assert.equal(checked.storeUnchanged, true);
  }
});
