import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createClient } from '@osdk/client';
import { __EXPERIMENTAL__NOT_SUPPORTED_YET__getBulkLinks as getBulkLinks } from '@osdk/api/unstable';
import { groupedEdges } from '../../src/osdk/link-pairs.mts';
import { captureLinkMembership } from '../../src/osdk/link-subscriptions.mts';
import { loadBulkObjectLinks, loadObjectLinksPage } from '../../src/osdk/object-set-reads.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { coerceValue, OntologyStore } from '../../src/osdk/store.mts';
import { captureObjectMembership, subscriptionFields } from '../../src/osdk/subscription-wire.mts';
import { wireProperty } from '../../src/osdk/wire-values.mts';
import { assertLinkActions, compileLinkActions, employee, linkModel, longRows, task } from '../foundry/maker-links.mts';

function longModel() {
  const model = linkModel(compileLinkActions());
  for (const name of [employee, task]) model.objectTypes[name].properties.id.dataType = { type: 'long' };
  model.objectTypes[task].properties.employeeId.dataType = { type: 'long' };
  return model;
}

test('generated SDKs read decimal long keys, traverse and edit FK links without changing stored key types', async t => {
  const model = longModel();
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  store.replaceAll(longRows);
  await assertLinkActions(server.url, model.rid, token, fetch, true, longRows);
  assert.equal(store.get(employee, 0)?.id, 0);
  assert.equal(store.get(task, 1)?.employeeId, 0);
  assert.equal(store.get(task, 3)?.employeeId, '9007199254740993');
});

test('Conjure bulk links expose decimal long keys on both sides without changing stored IDs', async t => {
  const model = longModel();
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  store.replaceAll(longRows);
  const client = createClient(server.url, model.rid, async () => token);
  const links = client(getBulkLinks).getBulkLinks;
  async function pairs(apiName: string, linkName: string) {
    const objects = [];
    for await (const row of client({ type: 'object', apiName } as any).asyncIter()) objects.push(row);
    const result = [];
    for await (const entry of links(objects, [linkName])) {
      result.push([entry.object.$primaryKey, entry.otherObjectPk]);
    }
    return result.sort();
  }
  const expected = [['1', '0'], ['2', '0'], ['3', '9007199254740993']];
  assert.deepEqual(await pairs(task, 'assignee'), expected);
  assert.deepEqual(await pairs(employee, 'tasks'), expected.map(([id, owner]) => [owner, id]));
  assert.equal(store.get(employee, 0)?.id, 0);
  assert.equal(store.get(task, 1)?.id, 1);
});

test('long keys agree across link pages, scenario groups and object and link subscriptions', () => {
  const model = longModel();
  const store = new OntologyStore(model);
  store.replaceAll(longRows);
  const hits = [{ type: employee, row: store.get(employee, 0)! }];
  const links = ['tasks'];
  const edges = [1, 2].map(targetKey => ({ relationRid: 'r', sourceKey: 0, targetKey }));
  const expected = [{
    sourceObject: { __apiName: employee, __primaryKey: '0' },
    linkedObjects: ['1', '2'].map(key => ({ targetObject: { __apiName: task, __primaryKey: key }, linkType: 'tasks' })),
  }];
  assert.deepEqual(loadObjectLinksPage(model, store, hits, { links }, 'path').data, expected);
  assert.deepEqual(loadBulkObjectLinks(model, store, employee, { primaryKeys: ['0'], links }, 'scope').data, expected);
  assert.deepEqual(groupedEdges(model, edges, true, employee, task, 'tasks'), expected);
  const members = captureObjectMembership(model, { types: new Set([employee]), hits }, subscriptionFields({ propertySet: [] }));
  assert.deepEqual([...members.values()][0].locator, { __apiName: employee, __primaryKey: '0', id: '0' });
  const source = { objectType: employee, primaryKey: { id: '0' } };
  const updates = captureLinkMembership({ store, temporary: new Map() },
    { selectedObjects: [source], linkTypes: links }, { maxMembers: 5, maxBytes: 4096 });
  assert.deepEqual([...updates.values()], ['1', '2'].map(id => ({
    selectedSide: source, linkedSide: { objectType: task, primaryKey: { id } }, linkType: 'tasks',
  })));
});

test('long projection is recursive, preserves nulls and ordinary integers and rejects rounded values', () => {
  const long = { type: 'long' };
  const type = { type: 'struct', structFieldTypes: [
    { apiName: 'ids', rid: 'ids', typeClasses: [], dataType: { type: 'array', subType: long } },
    { apiName: 'pairs', rid: 'pairs', typeClasses: [], dataType: { type: 'map', keyType: long, valueType: long } },
    { apiName: 'n', rid: 'n', typeClasses: [], dataType: { type: 'integer' } },
  ] };
  const row = { ids: [0, null, '9223372036854775807'], pairs: [[-1, 2]], n: 3 };
  assert.deepEqual(wireProperty(type, row), {
    ids: ['0', null, '9223372036854775807'], pairs: [['-1', '2']], n: 3,
  });
  assert.equal(row.ids[0], 0);
  assert.equal(row.pairs[0][0], -1);
  assert.equal(coerceValue(long, '0'), 0);
  assert.equal(wireProperty(long, '-9223372036854775808'), '-9223372036854775808');
  for (const value of [2 ** 53, '9223372036854775808', '1.2']) assert.throws(() => wireProperty(long, value), /64-bit/);
});
