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
