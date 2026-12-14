import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createPlatformClient } from '@osdk/client';
import { Actions } from '@osdk/foundry.ontologies';
import { validateIr } from '../../src/osdk/acceptance.mts';
import { objectMetadataBatch } from '../../src/osdk/ontology-metadata.mts';
import { objectTypeRid } from '../../src/osdk/object-wire.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { assertLinkActions, compileLinkActions, employee, linkModel, rows, task } from '../foundry/maker-links.mts';

test('object metadata batches omit hidden RIDs, names and links to hidden types', () => {
  const model = linkModel(compileLinkActions());
  const visible = { ...model, objectTypes: { [employee]: model.objectTypes[employee] } };
  const url = new URL('https://example.invalid/');
  const ids = [task, employee].map(name => objectTypeRid(model, name));
  const types = objectMetadataBatch(visible, [], 'getByRidBatch', url,
    { requests: ids.map(objectTypeRid => ({ objectTypeRid })) });
  assert.deepEqual(types.data.map(type => type.rid), [ids[1]]);
  const full = objectMetadataBatch(visible, [], 'getFullMetadataBatch', url,
    { requests: [{ objectType: task }, { objectType: employee }], includeLinkTypes: true });
  assert.equal(full.data.length, 1);
  assert.deepEqual(full.data[0].objectType, types.data[0]);
  assert.deepEqual(full.data[0].linkTypes, []);
});

test('generated Maker interface link Actions update only the selected FK and roll back failed batches', async t => {
  const model = linkModel(compileLinkActions());
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  store.replaceAll(rows);
  await assertLinkActions(server.url, model.rid, token, fetch);
  assert.equal(store.get('team.people.Task', 't3')!.employeeId, 'e2');
});

test('independent many-to-many links preserve the other owner and reverse the B-side arguments', async t => {
  const model = linkModel(compileLinkActions(text => text.replace('toOne: person', 'toMany: person')
    .replace('one: { object: employee', 'many: { object: employee')
    .replace("manyForeignKeyProperty: 'employeeId',", '')));
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  store.replaceAll(rows);
  const platform = createPlatformClient(server.url, async () => token);
  const apply = (name: string, parameters: Record<string, unknown>, dry = false) =>
    Actions.apply(platform, model.rid, 'team.people.' + name, {
      parameters, options: { mode: dry ? 'VALIDATE_ONLY' : 'VALIDATE_AND_EXECUTE' },
    });
  const person = (id: string) => ({ objectTypeApiName: 'team.people.Employee', primaryKeyValue: id });
  const job = (id: string) => ({ objectTypeApiName: 'team.people.Task', primaryKeyValue: id });
  const edges = () => store.linkPairs().map(pair => [pair.sourceKey, pair.targetKey]).sort();
  const forward = { source: person('e1'), target: [job('t1'), job('t2')] };
  assert.equal((await apply('create-assignment', forward, true)).validation?.result, 'VALID');
  assert.deepEqual(edges(), []);
  await apply('create-assignment', forward);
  assert.deepEqual(edges(), [['e1', 't1'], ['e1', 't2']]);
  const reverse = { source: job('t1'), target: [person('e2')] };
  assert.equal((await apply('new-owner', reverse, true)).validation?.result, 'VALID');
  await apply('new-owner', reverse);
  assert.deepEqual(edges(), [['e1', 't1'], ['e1', 't2'], ['e2', 't1']]);
  const remove = { source: job('t1'), target: person('e1') };
  assert.equal((await apply('remove-owner', remove, true)).validation?.result, 'VALID');
  await apply('remove-owner', remove);
  assert.deepEqual(edges(), [['e1', 't2'], ['e2', 't1']]);
});

test('Maker interface link rules reject incompatible endpoints, unsupported expressions and missing declarations', () => {
  const original = compileLinkActions();
  function reject(change: (body: any) => void) {
    const ir = structuredClone(original);
    const action = ir.ontology.actionTypes['team.people.create-assignment'].actionType;
    change(action.actionTypeLogic.logic.rules[0].addInterfaceLinkRuleV2);
    const { model, findings } = validateIr(ir, 'people', 'team.people.');
    assert.equal(model, undefined);
    assert.ok(findings.some(issue => issue.code === 'ir-convert' && /interface link/.test(issue.message)));
  }
  reject(body => body.interfaceTypeRid = 'invalid');
  reject(body => body.interfaceLinkTypeRid = 'team.people.assigneePerson');
  reject(body => body.targetObjects[0].existingObject = 'source');
  reject(body => body.sourceObjects[0].type = 'newObject');
  reject(body => body.sourceObjects.push(body.sourceObjects[0]));
});
