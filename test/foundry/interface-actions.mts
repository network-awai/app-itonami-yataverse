import assert from 'node:assert/strict';
import type { ActionTypeModel } from '../../src/osdk/model.mts';

export const itemOnly = { id: 'ops.test.ItemOnly', properties: { label: 'string' } };
const parameter = (parameterId: string) => ({ type: 'parameterId' as const, parameterId });
const string = { dataType: { type: 'string' }, required: true };
export const recordComponent: ActionTypeModel = {
  apiName: 'record-component', displayName: 'Record component',
  parameterOrdering: ['id', 'subject', 'items', 'expected'],
  parameters: {
    id: string, expected: string,
    subject: { dataType: { type: 'interfaceObject', interfaceTypeApiName: 'ops.test.Component' }, required: true },
    items: { dataType: { type: 'array', subType: { type: 'interfaceObject', interfaceTypeApiName: itemOnly.id } }, required: true },
  },
  criteria: [{
    origin: 'ontology', failureMessage: 'Unexpected component label',
    condition: { type: 'comparison', comparison: { operator: 'EQUALS',
      left: { type: 'objectParameterPropertyValue', objectParameterPropertyValue: { parameterId: 'subject', propertyTypeId: 'name' } },
      right: parameter('expected'),
    } },
  }],
  rules: [{ type: 'addObject', objectType: 'ProbeItem', propertyValues: {
    itemId: parameter('id'), label: parameter('expected'),
  } }],
};

export const actionTypeTest = `
import { recordComponent, renameComponent, renameComponents, createComponent, createItem, removeComponent } from './sdk/index.js';
const subject = { $objectType: 'ProbeParent', $primaryKey: 'a' } as const;
const items = [{ $objectType: 'ProbeItem', $primaryKey: 'a' }] as const;
void c(renameComponent).applyAction({ interfaceObjectToModifyParameter: subject, name: 'A' }, { $validateOnly: true });
void c(renameComponents).applyAction({ interfaceObjectToModifyParameter: [...items, subject], name: 'B' }, { $validateOnly: true });
void c(createComponent).applyAction({ objectTypeParameter: 'ProbeParent', key: 'a', title: 'A' }, { $validateOnly: true });
void c(createItem).applyAction({ objectTypeParameter: 'ProbeItem', key: 'b', title: 'B' }, { $validateOnly: true });
void c(removeComponent).applyAction({ objectToDeleteParameter: subject }, { $validateOnly: true });
void c(recordComponent).applyAction({ id: 'one', subject, items: [...items], expected: 'Parent' }, { $validateOnly: true });
`;

export async function assertInterfaceActions(
  url: string, rid: string, token: string, fetcher: typeof fetch, bundle: string,
) {
  const { Component, ProbeItem, recordComponent: action } = await import(bundle);
  const { ProbeParent, renameComponent, renameComponents, renameItem } = await import(bundle);
  for (const [index, pkg] of ['osdk-client-295', '@osdk/client', 'osdk-client-2105'].entries()) {
    const { createClient, createScenario, withScenario } = await import(pkg);
    const main = createClient(url, rid, async () => token, {}, fetcher);
    // The 2.95 client has no Scenario API. Exercise main for every version.
    for (const isolated of index === 0 ? [false] : [false, true]) {
      const scenario = !isolated ? undefined : await createScenario(main, { expireAfter: new Date(Date.now() + 120_000) });
      const client = scenario ? withScenario(main, scenario.getScenarioReference()) : main;
      const rows = (await client(Component).where({ 'child.key': 'x' }).fetchPage()).data;
      const item = { $objectType: rows[0].$objectType, $primaryKey: rows[0].$primaryKey };
      assert.deepEqual(item, { $objectType: 'ProbeItem', $primaryKey: 'a' });
      const parent = { ...item, $objectType: 'ProbeParent' };
      const apply = client(action);
      const id = (isolated ? 'isolated-' : 'receipt-') + index;
      const params = { id, subject: parent, items: [item], expected: 'Parent' };
      const validate = (input: object) => apply.applyAction(input, { $validateOnly: true });
      const receipts = async () => (await client(ProbeItem).fetchPage()).data
        .filter((row: { itemId: string }) => row.itemId.startsWith(id))
        .map((row: { itemId: string; label: string }) => [row.itemId, row.label]).sort();

      assert.equal((await validate(params)).result, 'VALID');
      const wrong = await validate({ ...params, subject: item });
      assert.equal(wrong.parameters.subject.result, 'VALID');
      assert.equal(wrong.submissionCriteria[0].result, 'INVALID');
      const badList = { ...params, items: [item, parent] };
      assert.equal((await validate(badList)).parameters.items.result, 'INVALID');
      for (const subject of [{ ...parent, $primaryKey: 'missing' }, { ...parent, $objectType: 'Unknown' }, 'a']) {
        assert.equal((await validate({ ...params, subject })).parameters.subject.result, 'INVALID');
      }
      await assert.rejects(apply.applyAction(badList), { name: 'ActionValidationError' });
      await assert.rejects(apply.batchApplyAction([params, { ...badList, id: id + '-bad' }]),
        (error: { errorName?: string; parameters?: { requestIndex?: number } }) =>
          error.errorName === 'ActionValidationFailed' && error.parameters?.requestIndex === 1);
      assert.deepEqual(await receipts(), []);

      await apply.applyAction(params);
      assert.deepEqual(await receipts(), [[id, 'Parent']]);
      const a = { ...params, id: id + '-a', subject: item, expected: 'Item' };
      const b = { ...params, id: id + '-b' };
      for (const entry of [a, b]) assert.equal((await validate(entry)).result, 'VALID');
      await apply.batchApplyAction([a, b]);
      if (scenario) {
        const published = (await main(ProbeItem).fetchPage()).data;
        assert.ok(!published.some((row: { itemId: string }) => row.itemId.startsWith(id)));
      }
      assert.deepEqual(await receipts(), [[id, 'Parent'], [id + '-a', 'Item'], [id + '-b', 'Parent']]);

      // The same key resolves to different columns in each implementation.
      const read = async (c: typeof client) => {
        const i = await c(ProbeItem).fetchOne('a');
        const p = await c(ProbeParent).fetchOne('a');
        return [i.label, p.extra, p.label];
      };
      const one = client(renameComponent);
      const many = client(renameComponents);
      const single = { interfaceObjectToModifyParameter: parent, name: id };
      const list = { interfaceObjectToModifyParameter: [item, parent], name: id + '-both' };
      const check = { $validateOnly: true };
      const unchanged = ['Item', 'more', 'Parent'];
      assert.deepEqual(await read(client), unchanged);
      const restricted = client(renameItem);
      const denied = await restricted.applyAction(single, check);
      assert.equal(denied.parameters.interfaceObjectToModifyParameter.result, 'INVALID');
      await assert.rejects(restricted.applyAction(single), { errorName: 'ActionValidationFailed' });
      const allowed = { ...single, interfaceObjectToModifyParameter: item };
      assert.equal((await restricted.applyAction(allowed, check)).result, 'VALID');
      assert.equal((await one.applyAction(single, check)).result, 'VALID');
      assert.equal((await many.applyAction(list, check)).result, 'VALID');
      const missing = { ...parent, $primaryKey: 'absent' };
      for (const refs of [[], [item, missing], [item, item, item, parent]]) {
        const bad = { ...list, interfaceObjectToModifyParameter: refs };
        assert.equal((await many.applyAction(bad, check)).result, 'INVALID');
        await assert.rejects(many.applyAction(bad), { name: 'ActionValidationError' });
      }
      await assert.rejects(one.batchApplyAction([single, { ...single, interfaceObjectToModifyParameter: missing }]),
        { errorName: 'ActionValidationFailed' });
      assert.deepEqual(await read(client), unchanged);
      await one.applyAction(single);
      assert.deepEqual(await read(client), ['Item', id, 'Parent']);
      await restricted.applyAction(allowed);
      assert.deepEqual(await read(client), [id, id, 'Parent']);
      await many.applyAction(list);
      assert.deepEqual(await read(client), [list.name, list.name, 'Parent']);
      if (scenario) assert.deepEqual(await read(main), unchanged);
      const restore = [{ interfaceObjectToModifyParameter: item, name: 'Item' }, { interfaceObjectToModifyParameter: parent, name: 'more' }];
      for (const entry of restore) assert.equal((await one.applyAction(entry, check)).result, 'VALID');
      await one.batchApplyAction(restore);
      assert.deepEqual(await read(client), unchanged);
    }
  }
}
