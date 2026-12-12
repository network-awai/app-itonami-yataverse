import test from 'node:test';
import { createPlatformClient } from '@osdk/client';
import { Actions } from '@osdk/foundry.ontologies';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { fromMakerIr } from '../../src/osdk/model.mts';
import { actionTypeV2, validateAction } from '../../src/osdk/actions.mts';
import { OntologyStore } from '../../src/osdk/store.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { planCarScenarioAction } from '../../worker/src/foundry-scenario-actions.mts';

const literal = (type: string, value: unknown) => ({ type: 'staticValue', staticValue: { type, [type]: value } });
const source = (parameterId: string) => ({ type: 'parameterId', parameterId });
const reference = { type: 'objectParameterPropertyValue', objectParameterPropertyValue: { parameterId: 'target', propertyTypeId: 'original' } };
const field = (type: string) => ({ type: { type } });
const defaults = (prefill: unknown, required = false) => ({
  defaultValidation: { display: { prefill }, validation: { required: { type: required ? 'required' : 'optional' } } },
});

function fixture(label: unknown = reference, conditionalOverrides: unknown[] = []) {
  const parameters = {
    target: { type: { type: 'objectReference', objectReference: { objectTypeId: 'Item' } } },
    label: field('string'), count: field('integer'), enabled: field('boolean'), tags: field('stringList'),
    note: field('string'), extra: field('stringList'),
  };
  const parameterValidations = {
    target: defaults(undefined, true), label: { ...defaults(label), conditionalOverrides }, count: defaults(literal('integer', 0), true),
    enabled: defaults(literal('boolean', false)), tags: defaults(literal('stringList', { strings: ['new'] })),
  };
  const propertyValues = Object.fromEntries(['label', 'count', 'enabled', 'tags', 'note', 'extra'].map(key => [key, source(key)]));
  const actionType = {
    metadata: { parameters, parameterOrdering: Object.keys(parameters) },
    actionTypeLogic: {
      validation: { parameterValidations },
      logic: { rules: [{ type: 'modifyObjectRule', modifyObjectRule: { objectToModify: 'target', propertyValues } }] },
    },
  };
  return fromMakerIr({
    objectTypes: { Item: { objectType: { primaryKeys: ['id'], propertyTypes: {
      id: field('string'), original: field('string'), label: field('string'), count: field('integer'),
      enabled: field('boolean'), tags: { type: { type: 'array', array: { subtype: { type: 'string' } } } }, note: field('string'),
      extra: { type: { type: 'array', array: { subtype: { type: 'string' } } } },
    } } } },
    actionTypes: { update: { actionType } },
  }, { id: 'defaults', displayName: 'Defaults', description: '' });
}

function seed(store: OntologyStore) {
  store.commit([{ type: 'addObject', objectType: 'Item', row: {
    id: 'a', original: 'first', label: 'old', count: 1, enabled: true, note: 'previous', extra: ['previous'],
  } }]);
}

test('Maker defaults resolve before validation, respect overrides and never enter public metadata', () => {
  const store = new OntologyStore(fixture());
  seed(store);
  const action = store.model.actionTypes.update;
  action.criteria.push({ origin: 'ontology', failureMessage: 'zero only', condition: {
    type: 'comparison', comparison: { operator: 'EQUALS', left: source('count'), right: literal('integer', 0) },
  } });
  const execute = (params: Record<string, unknown>) => validateAction(store, action, { target: 'a', ...params });
  const result = execute({});
  assert.equal(result.validation.result, 'VALID');
  assert.deepEqual(result.values, { target: 'a', label: 'first', count: 0, enabled: false, tags: ['new'], extra: [], note: null });
  assert.equal(execute({ count: 1 }).validation.result, 'INVALID');
  assert.equal(execute({ count: null }).validation.parameters.count.result, 'INVALID');
  assert.equal(execute({ label: null }).values.label, null);
  assert.equal(execute({ tags: null }).values.tags, null);
  assert.deepEqual(execute({ tags: [] }).values.tags, []);
  assert.equal(execute({ label: '' }).values.label, '');
  assert.equal(execute({ target: 'missing' }).validation.result, 'INVALID');
  assert.doesNotMatch(JSON.stringify(actionTypeV2(store.model, action)), /prefill|original|defaultValue/);
  action.parameters.label.allowedValues = ['other'];
  assert.equal(execute({}).validation.parameters.label.result, 'INVALID');
  assert.equal(execute({ label: null }).validation.result, 'VALID');
});

test('CAR plans validate the current row, distinguish explicit null and reject an invalid batch atomically', async () => {
  const store = new OntologyStore(fixture());
  seed(store);
  const plan = (body: object, batch = false) => planCarScenarioAction({ store, temporary: new Map() }, 'update', body, batch,
    async () => { throw new Error('unexpected scenario access'); });
  const parameters = { target: 'a' };
  const checked = await plan({ parameters, options: { mode: 'VALIDATE_ONLY' } });
  assert.equal(checked.values.label, 'first');
  assert.deepEqual(checked.edits, []);
  store.commit([{ type: 'modifyObject', objectType: 'Item', primaryKey: 'a', values: { original: 'current' } }]);
  const change = (await plan({ parameters })).changes[0];
  assert.equal(change.after?.label, 'current');
  assert.equal(Object.hasOwn(change.after!, 'note'), false);
  assert.deepEqual(change.after?.extra, []);
  assert.equal(change.after?.original, 'current'); // no assignment in the rule
  assert.equal(Object.hasOwn((await plan({ parameters: { ...parameters, label: null } })).changes[0].after!, 'label'), false);
  await assert.rejects(plan({ requests: [{ parameters }, { parameters: { ...parameters, count: null } }] }, true),
    { errorName: 'ActionValidationFailed', parameters: { actionType: 'update', requestIndex: 1 } });
  assert.equal(store.get('Item', 'a')?.label, 'old');
});

test('loopback apply and applyBatch write resolved values only to properties mapped by the rule', async () => {
  const model = fixture(literal('string', 'automatic'));
  const token = randomBytes(32).toString('hex');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  try {
    const store = server.stores.get(model.id)!;
    seed(store);
    const send = async (body: object, op = 'apply') => {
      const response = await fetch(server.url + 'api/v2/ontologies/defaults/actions/update/' + op, {
        method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(body),
      });
      assert.equal(response.status, 200);
      return await response.json() as { validation?: { result: string } };
    };
    const parameters = { target: 'a' };
    assert.equal((await send({ parameters, options: { mode: 'VALIDATE_ONLY' } })).validation?.result, 'VALID');
    assert.equal(store.get('Item', 'a')?.label, 'old');
    await send({ parameters, options: { mode: 'VALIDATE_AND_EXECUTE' } });
    assert.deepEqual(store.get('Item', 'a'), { id: 'a', original: 'first', label: 'automatic', count: 0, enabled: false, tags: ['new'], extra: [] });
    store.commit([{ type: 'modifyObject', objectType: 'Item', primaryKey: 'a', values: { note: 'again', extra: ['again'] } }]);
    await send({ requests: [{ parameters: { ...parameters, label: null } }] }, 'applyBatch');
    assert.equal(Object.hasOwn(store.get('Item', 'a')!, 'label'), false);
    assert.equal(Object.hasOwn(store.get('Item', 'a')!, 'note'), false);
    assert.deepEqual(store.get('Item', 'a')?.extra, []);
    const sdk = createPlatformClient(server.url, async () => token);
    await Actions.apply(sdk, model.rid, 'update', { parameters: { target: 'a', note: 'again', extra: ['again'] } });
    const { operationId } = await Actions.applyAsync(sdk, model.rid, 'update', { parameters }, { preview: true });
    for (let i = 0; i < 100 && store.actionStatus(operationId) === 'running'; i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(store.actionStatus(operationId), 'succeeded');
    assert.equal(Object.hasOwn(store.get('Item', 'a')!, 'note'), false);
    assert.deepEqual(store.get('Item', 'a')?.extra, []);
    assert.equal(store.get('Item', 'a')?.original, 'first');
  } finally { await server.close(); }
});

test('an omitted self-reference never undoes a prior edit in the same batch', async () => {
  const store = new OntologyStore(fixture({ ...reference, objectParameterPropertyValue: { parameterId: 'target', propertyTypeId: 'label' } }));
  seed(store);
  const result = await planCarScenarioAction({ store, temporary: new Map() }, 'update', {
    requests: [{ parameters: { target: 'a', label: 'changed' } }, { parameters: { target: 'a' } }],
  }, true, async () => { throw new Error('unexpected scenario access'); });
  assert.equal(result.changes.at(-1)?.after?.label, 'changed');
});

test('invalid default types, property names and unsupported sources fail closed', () => {
  assert.throws(() => fixture(literal('integer', 10)), /invalid or unsupported default/);
  assert.throws(() => fixture({ type: 'objectQueryPrefill' }), /invalid or unsupported default/);
  for (const propertyTypeId of ['unknown', 'count', 'constructor']) {
    assert.throws(() => fixture({ ...reference, objectParameterPropertyValue: { parameterId: 'target', propertyTypeId } }),
      /invalid default property/);
  }
});

test('a conditional property default uses the current row and preserves an omitted self-copy', async () => {
  const self = { ...reference, objectParameterPropertyValue: { parameterId: 'target', propertyTypeId: 'label' } };
  const condition = { type: 'comparison', comparison: {
    operator: 'EQUALS', left: reference, right: literal('string', 'first'),
  } };
  const selected = (prefill: unknown) => [{ condition, parameterBlockOverrides: [{ type: 'prefill', prefill: { prefill } }] }];
  const plan = async (store: OntologyStore, ...requests: object[]) => planCarScenarioAction({ store, temporary: new Map() }, 'update',
    { requests: requests.map(parameters => ({ parameters })) }, true, async () => { throw new Error('unexpected scenario access'); });
  const store = new OntologyStore(fixture(self, selected(reference)));
  seed(store);
  const params = { target: 'a' };
  assert.equal((await plan(store, params)).changes[0].after?.label, 'first');
  store.commit([{ type: 'modifyObject', objectType: 'Item', primaryKey: 'a', values: { original: 'changed' } }]);
  assert.equal((await plan(store, params)).changes[0].after?.label, 'old');
  const other = new OntologyStore(fixture(reference, selected(self)));
  seed(other);
  const batch = await plan(other, { ...params, label: 'new' }, params);
  assert.equal(batch.changes.at(-1)?.after?.label, 'new');
  assert.throws(() => fixture(self, selected({ ...reference,
    objectParameterPropertyValue: { parameterId: 'target', propertyTypeId: 'unknown' },
  })), /invalid default property/);
});
