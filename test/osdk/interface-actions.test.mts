import { randomBytes } from 'node:crypto';
import { createPlatformClient } from '@osdk/client';
import { Actions, ActionTypesV2 } from '@osdk/foundry.ontologies';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { validateIr } from '../../src/osdk/acceptance.mts';
import { validateCarActionTypes } from '../../src/osdk/car-action-types.mts';
import { creatable, lifecycleIr, lifecycleModel } from '../foundry/interface-lifecycle.mts';
import { editable, renameIr } from '../foundry/modify-interface.mts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { actionTypeV2, validateAction } from '../../src/osdk/actions.mts';
import { interfaceScopes } from '../../src/osdk/interface-sets.mts';
import { fromMakerIr } from '../../src/osdk/model.mts';
import { OntologyStore } from '../../src/osdk/store.mts';
import { deleteProbe } from './load.mts';

const id = 'ops.test.Component';
function maker(interfaceTypeRid: unknown) {
  const type = (type: string) => ({ type: { type, [type]: { interfaceTypeRid } } });
  return fromMakerIr({ actionTypes: { check: { actionType: { metadata: {
    parameters: { subject: type('interfaceReference'), items: type('interfaceReferenceList') },
  } } } } }, { id: 'probe', displayName: 'Probe', description: '' });
}

test('Maker preserves interface names in single and array Action parameters', () => {
  const model = maker(id);
  const params = actionTypeV2(model, model.actionTypes.check).parameters;
  const ref = { type: 'interfaceObject', interfaceTypeApiName: id };
  assert.deepEqual(params.subject.dataType, ref);
  assert.deepEqual(params.items.dataType, { type: 'array', subType: ref });
  for (const missing of ['', null, 42]) assert.throws(() => maker(missing), /missing interface type/);
});

test('interface Action arguments retain the concrete type and normalized zero key and only resolve visible members', () => {
  const model = deleteProbe();
  model.objectTypes.ProbeItem.properties.itemId.dataType = { type: 'integer' };
  const store = new OntologyStore(model);
  store.replaceAll({ ProbeItem: [{ itemId: 0, label: 'zero' }], ProbeParent: [{ parentId: '0', label: 'hidden' }] });
  const scopes = interfaceScopes(model, [{ id, properties: { label: 'string' }, implementingTypes: ['ProbeItem'] }]);
  const action = maker(id).actionTypes.check;
  const ref = { objectTypeApiName: 'ProbeItem', primaryKeyValue: '0' };
  const normalized = { ...ref, primaryKeyValue: 0 };
  const input = { subject: ref, items: [normalized, ref] };
  const check = (args: Record<string, unknown>) => validateAction(store, action, args, undefined, undefined, scopes);
  const result = check(input);
  assert.equal(result.validation.result, 'VALID');
  assert.deepEqual(result.values, { subject: normalized, items: [normalized, normalized] });
  assert.equal(validateAction(store, action, input).validation.result, 'INVALID');
  assert.equal(check({ ...input, items: [null] }).validation.result, 'INVALID');
  for (const subject of [0, '0', {}, { ...ref, extra: true }, { ...ref, primaryKeyValue: {} },
    { ...ref, primaryKeyValue: 1 }, { $objectType: 'ProbeItem', $primaryKey: 0 },
    { ...ref, objectTypeApiName: 'ProbeParent' }, { ...ref, objectTypeApiName: '__proto__' }]) {
    assert.equal(check({ ...input, subject }).validation.parameters.subject.result, 'INVALID');
  }
});

test('INTERSECTS compares interface references by concrete type and key across separately decoded parameters', () => {
  const model = deleteProbe();
  const store = new OntologyStore(model);
  store.replaceAll({ ProbeItem: [{ itemId: 'a', label: 'item' }], ProbeParent: [{ parentId: 'a', label: 'parent' }] });
  const scopes = interfaceScopes(model, [{ id, properties: { label: 'string' }, implementingTypes: ['ProbeItem', 'ProbeParent'] }]);
  const action = maker(id).actionTypes.check;
  action.criteria.push({ origin: 'ontology', failureMessage: 'No shared component', condition: { type: 'comparison', comparison: {
    operator: 'INTERSECTS', left: { type: 'parameterId', parameterId: 'subject' }, right: { type: 'parameterId', parameterId: 'items' },
  } } });
  const subject = { objectTypeApiName: 'ProbeItem', primaryKeyValue: 'a' };
  for (const objectTypeApiName of ['ProbeItem', 'ProbeParent']) {
    const input = { subject, items: [{ ...subject, objectTypeApiName }] };
    const { validation } = validateAction(store, action, input, undefined, undefined, scopes);
    assert.equal(validation.parameters.items.result, 'VALID');
    assert.equal(validation.result, objectTypeApiName === 'ProbeItem' ? 'VALID' : 'INVALID');
  }
});

test('the platform client applies Maker interface edits without a manually supplied interface declaration', async t => {
  const { model, findings } = validateIr(await renameIr(), 'rename');
  assert.deepEqual(findings, []);
  assert.ok(model);
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  store.replaceAll({ ProbeItem: [{ itemId: 'a', label: 'Item' }], ProbeParent: [{ parentId: 'a', label: 'Parent', extra: 'more' }] });
  const platform = createPlatformClient(server.url, async () => token);
  const { operations } = await ActionTypesV2.get(platform, model.rid, 'rename-components');
  assert.deepEqual(operations, [{ type: 'modifyInterfaceObject', interfaceTypeApiName: editable.id }]);
  const refs = ['ProbeParent', 'ProbeItem'].map(objectTypeApiName => ({ objectTypeApiName, primaryKeyValue: 'a' }));
  const parameters = { name: 'Updated', interfaceObjectToModifyParameter: refs };
  const preview = await Actions.apply(platform, model.rid, 'rename-components', { parameters, options: { mode: 'VALIDATE_ONLY' } });
  assert.equal(preview.validation?.result, 'VALID');
  assert.equal(store.get('ProbeParent', 'a')?.extra, 'more');
  await Actions.apply(platform, model.rid, 'rename-components', { parameters, options: { mode: 'VALIDATE_AND_EXECUTE' } });
  assert.equal(store.get('ProbeItem', 'a')?.label, 'Updated');
  assert.equal(store.get('ProbeParent', 'a')?.extra, 'Updated');
  assert.equal(store.get('ProbeParent', 'a')?.label, 'Parent');
});

test('interface edits refuse missing mappings, primary keys, conflicting sources and undeclared CAR properties', async () => {
  const { model } = validateIr(await renameIr(), 'rename');
  assert.ok(model?.interfaces);
  const store = new OntologyStore(model);
  store.replaceAll({ ProbeItem: [{ itemId: 'a', label: 'Item' }] });
  const action = model.actionTypes['rename-component'];
  const request = { name: 'New', interfaceObjectToModifyParameter: { objectTypeApiName: 'ProbeItem', primaryKeyValue: 'a' } };
  const iface = model.interfaces[0];
  const invalidMappings: Record<string, string>[] = [{}, { name: 'itemId' }, { name: 'unknown' }];
  for (const mapping of invalidMappings) {
    const scopes = interfaceScopes(model, [{ ...iface, propertyMapping: { ProbeItem: mapping } }]);
    assert.equal(validateAction(store, action, request, undefined, undefined, scopes).validation.result, 'INVALID');
  }
  const scope = interfaceScopes(model, [{ ...iface, properties: ['label'], propertyMapping: { ProbeItem: {} } }])[0];
  assert.deepEqual(scope.mappings.get('ProbeItem'), {});
  assert.throws(() => validateCarActionTypes(model.actionTypes, new Map(), new Map()), /invalid interface Action target/);
  const wrong = new Map([[editable.id, { properties: { unexpected: 'string' } }]]);
  assert.throws(() => validateCarActionTypes(model.actionTypes, new Map(), new Map(), wrong), /invalid interface Action property/);
  const parameter = (parameterId: string) => ({ type: 'parameterId', parameterId });
  const rule = {
    interfaceApiName: id, interfaceObjectToModifyParameter: 'subject',
    interfacePropertyValues: { name: { type: 'logicRuleValue', logicRuleValue: parameter('value') } },
    sharedPropertyValues: { name: parameter('value') },
  };
  const compile = (modifyInterfaceRule: object) => fromMakerIr({ actionTypes: { assign: { actionType: {
    metadata: { parameters: {
      subject: { type: { type: 'interfaceReference', interfaceReference: { interfaceTypeRid: id } } },
      value: { type: { type: 'string' } },
    } },
    actionTypeLogic: { logic: { rules: [{ type: 'modifyInterfaceRule', modifyInterfaceRule }] } },
  } } } }, { id: 'assign', displayName: 'Assign', description: '' });
  assert.equal(compile(rule).actionTypes.assign.rules.length, 1);
  assert.throws(() => compile({ ...rule, sharedPropertyValues: { name: parameter('subject') } }), /conflicting/);
  assert.throws(() => compile({ ...rule, interfaceApiName: 'Different' }), /invalid interface target/);
  assert.throws(() => compile({ ...rule, sharedPropertyValues: { name: parameter('missing') } }), /unknown interface/);
});

test('Maker type selection respects the resident view for creation and deletion, even with the same stored key', async t => {
  const { findings, model } = validateIr(await lifecycleIr(), 'lifecycle');
  assert.deepEqual(findings, []);
  assert.ok(model);
  model.resident = { objectTypes: ['ProbeItem'], actions: { 'create-component': 'validate-only', 'remove-component': 'validate-only' } };
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false, profile: 'resident' });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  store.replaceAll({ ProbeItem: [{ itemId: 'a', label: 'Item' }], ProbeParent: [{ parentId: 'a', extra: 'Parent' }] });
  const sdk = createPlatformClient(server.url, async () => token);
  const options = { mode: 'VALIDATE_ONLY' } as const;
  const action = await ActionTypesV2.get(sdk, model.rid, 'create-component');
  assert.deepEqual(action.parameters.objectTypeParameter.dataType, { type: 'objectType' });
  for (const [type, expected] of [['ProbeItem', 'VALID'], ['ProbeParent', 'INVALID'], ['Unknown', 'INVALID']]) {
    const create = await Actions.apply(sdk, model.rid, 'create-component', {
      parameters: { objectTypeParameter: type, key: 'new', title: 'Title' }, options,
    });
    const remove = await Actions.apply(sdk, model.rid, 'remove-component', {
      parameters: { objectToDeleteParameter: { objectTypeApiName: type, primaryKeyValue: 'a' } }, options,
    });
    assert.equal(create.validation?.result, expected);
    assert.equal(remove.validation?.result, expected);
  }
  assert.equal(store.get('ProbeItem', 'new'), undefined);
  assert.equal(store.get('ProbeItem', 'a')?.label, 'Item');
  assert.equal(store.get('ProbeParent', 'a')?.extra, 'Parent');
});

test('Maker creation requires a visible implementing type and an actual mapped primary key', async () => {
  const model = await lifecycleModel();
  const store = new OntologyStore(model);
  const declarations = model.interfaces!;
  const scopes = interfaceScopes(model, declarations);
  const create = model.actionTypes['create-component'];
  const input = { objectTypeParameter: 'ProbeItem', key: 'a', title: 'Item' };
  const check = (parameters: Record<string, unknown>) =>
    validateAction(store, create, parameters, undefined, undefined, scopes).validation;
  assert.equal(check(input).result, 'VALID');
  for (const objectTypeParameter of [null, 42, ['ProbeItem'], { objectTypeApiName: 'ProbeItem' }, '__proto__', 'Unknown']) {
    assert.equal(check({ ...input, objectTypeParameter }).result, 'INVALID');
  }
  create.parameters.key.required = false;
  assert.equal(check({ ...input, key: null }).parameters.key.result, 'INVALID');
  const incomplete = interfaceScopes(model, [{ ...declarations[0], propertyMapping: { ProbeItem: { title: 'label' } } }]);
  assert.equal(validateAction(store, create, input, undefined, undefined, incomplete).validation.result, 'INVALID');
  const rule = create.rules[0];
  assert.ok(rule.type === 'addInterface');
  delete rule.propertyValues.key;
  assert.equal(check(input).parameters.objectTypeParameter.result, 'INVALID');
  const types = new Map([['ProbeItem', { key: ['itemId'] }]]);
  const interfaces = new Map([[creatable.id, creatable]]);
  const car = () => validateCarActionTypes(model.actionTypes, types, new Map(), interfaces);
  rule.objectParameter = 'key';
  assert.throws(car, /invalid interface Action target/);
  rule.objectParameter = 'objectTypeParameter';
  const deletion = model.actionTypes['remove-component'].rules[0];
  assert.ok(deletion.type === 'deleteInterface');
  deletion.propertyValues.title = { type: 'staticValue', value: 'unexpected' };
  assert.throws(car, /invalid interface Action target/);
});

test('Maker creation refuses conflicting type restrictions and deletion cannot assign properties', async () => {
  const ir = JSON.parse(JSON.stringify(await lifecycleIr()));
  const actions = ir.ontology.actionTypes;
  const convert = () => fromMakerIr(ir, { id: 'types', displayName: 'Types', description: '' });
  const create = actions['create-component'].actionType;
  const target = create.metadata.parameters.objectTypeParameter.type.objectTypeReference;
  target.interfaceTypeRids = ['Other'];
  assert.throws(convert, /conflicting object type constraint/);
  target.interfaceTypeRids = [];
  assert.throws(convert, /expected one interface/);
  target.interfaceTypeRids = [creatable.id];
  const addition = create.actionTypeLogic.logic.rules[0].addInterfaceRule;
  addition.objectTypeParameter = 'key';
  assert.throws(convert, /invalid interface target/);
  addition.objectTypeParameter = 'objectTypeParameter';
  const deletion = actions['remove-component'].actionType.actionTypeLogic.logic.rules[0].deleteObjectRule;
  deletion.propertyValues = { title: { type: 'parameterId', parameterId: 'objectToDeleteParameter' } };
  assert.throws(convert, /assignments on interface deletion/);
});
