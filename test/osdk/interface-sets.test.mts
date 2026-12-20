import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { generateClientSdkVersionTwoPointZero } from '@osdk/generator';
import { build } from 'esbuild';
import { interfaceFieldName } from '../../src/osdk/interface-field.mts';
import { interfaceScopes, runtimeInterfaceFields } from '../../src/osdk/interface-sets.mts';
import type { InterfaceDefinition, ObjectSet, ObjectTypeDefinition } from '@osdk/api';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import WebSocket from 'ws';
import { createClient, createPlatformClient, createScenario } from '@osdk/client';
import { OntologyInterfaces as DirectInterfaces } from 'osdk-ontologies-293';
import * as OntologyInterface from '@osdk/foundry.ontologies/OntologyInterface';
import { OntologyObjectSets } from '@osdk/foundry.ontologies';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { createAndFetchTempObjectSetRid, hydrateObjectSetFromRid } from '@osdk/client/internal';
import { assertUnsupportedSubscription } from '../foundry/subscription-traversal.mts';
import { watchLinks } from '../foundry/watch-links.mts';
import { deleteProbe } from './load.mts';

const component = { type: 'interface', apiName: 'Component' } as const;
const interfaceBase = { type: 'interfaceBase', interfaceType: component.apiName } as const;
const declarations = [{
  id: component.apiName,
  properties: { identifier: 'string', name: 'string', quantity: 'integer' },
  implementingTypes: ['ProbeItem', 'ProbeParent'],
  propertyMapping: {
    ProbeItem: { identifier: 'itemId', name: 'label', quantity: 'weight' },
    ProbeParent: { identifier: 'parentId', name: 'label' },
  },
}];
const rows = {
  ProbeItem: [{ itemId: 'i', label: 'Item', weight: 1 }],
  ProbeParent: [{ parentId: 'p', label: 'Parent' }],
};

test('direct interface reads bind snapshots to projections and branches across heterogeneous implementations', async t => {
  const token = randomBytes(32).toString('base64url');
  const model = deleteProbe();
  const server = await startOsdkServer({
    models: [model], token, seed: false, interfaces: declarations,
    branches: { beta: { modifies: [{ objectType: 'ProbeItem', primaryKey: 'i', properties: { label: 'Changed' } }] } },
  });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  store.replaceAll(rows);
  const platform = createPlatformClient(server.url, async () => token);
  const list = (options: Parameters<typeof DirectInterfaces.listObjectsForInterface>[3]) =>
    DirectInterfaces.listObjectsForInterface(platform, model.rid, 'Component', options);
  const preview = { preview: true };
  const projection = {
    selectedInterfacePropertyTypes: ['quantity'], selectedSharedPropertyTypes: [], selectedObjectTypes: [],
    otherInterfaceTypes: [], augmentedProperties: {}, augmentedSharedPropertyTypes: {}, augmentedInterfacePropertyTypes: {},
    orderBy: { fields: [{ field: 'name', direction: 'asc' }] },
  };
  const found = await DirectInterfaces.search(platform, model.rid, 'Component', projection, preview);
  assert.deepEqual(found.data.map(row => [row.__apiName, row.weight, row.label, row.__primaryKey]),
    [['ProbeItem', 1, undefined, 'i'], ['ProbeParent', undefined, undefined, 'p']]);
  const augmented = await DirectInterfaces.search(platform, model.rid, 'Component',
    { ...projection, augmentedProperties: { ProbeParent: ['label'] } }, { ...preview, branch: 'beta' });
  assert.deepEqual(augmented.data.map(row => row.label), [undefined, 'Parent']);
  const overlay = await list({ ...preview, select: ['name'], branch: 'beta', orderBy: 'p.name' });
  assert.deepEqual(overlay.data.map(row => row.label), ['Changed', 'Parent']);
  const base = { ...preview, select: ['name'], orderBy: 'p.name', pageSize: 1, snapshot: true };
  const first = await list(base);
  assert.ok(first.nextPageToken?.startsWith('ys1.'));
  store.replaceAll({ ...rows, ProbeParent: [{ parentId: 'p', label: 'Updated' }] });
  const continued = { ...base, pageToken: first.nextPageToken };
  assert.equal((await list(continued)).data[0].label, 'Parent');
  await assert.rejects(list({ ...continued, branch: 'beta' }), { statusCode: 400, errorName: 'InvalidPageToken' });
  await assert.rejects(list({ ...continued, select: ['quantity'] }), { statusCode: 400, errorName: 'InvalidPageToken' });
  await assert.rejects(list({ ...base, orderBy: 'name:random' }), { statusCode: 400, errorName: 'UnsupportedSearchOrdering' });
  await assert.rejects(list({ ...base, pageSize: 0 }), { statusCode: 400, errorName: 'InvalidPageSize' });
  await assert.rejects(DirectInterfaces.aggregate(platform, model.rid, 'Component',
    { aggregation: [{ type: 'sum', field: 'weight' }], groupBy: [] }, preview),
  { statusCode: 400, errorName: 'PropertyNotFound' });
  await assert.rejects(DirectInterfaces.search(platform, model.rid, 'Component',
    { ...projection, augmentedProperties: { ProbeItem: ['unavailable'] } }, preview),
  { statusCode: 400, errorName: 'PropertiesNotFound' });
});

test('official OSDK reads and casts Interface sets and the Platform SDK queries them as SQL providers', async (t) => {
  const token = randomBytes(32).toString('base64url');
  const model = deleteProbe();
  model.objectTypes.ProbeItem.properties.tags = { dataType: { type: 'array', subType: { type: 'string' } } };
  const server = await startOsdkServer({
    models: [model], token, seed: false, interfaces: declarations,
    branches: { beta: { modifies: [{ objectType: 'ProbeItem', primaryKey: 'i', properties: { label: 'Item branch' } }] } },
  });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({ ...rows, ProbeItem: [{ ...rows.ProbeItem[0], tags: ['one', 'two'] }] });
  const client = createClient(server.url, model.rid, async () => token);
  const platform = createPlatformClient(server.url, async () => token);
  const metadata = await OntologyInterface.get(platform, model.rid, component.apiName, { preview: true });
  assert.deepEqual(metadata.implementedByObjectTypes, ['ProbeItem', 'ProbeParent']);
  assert.deepEqual(Object.keys(metadata.allPropertiesV2), ['identifier', 'name', 'quantity']);
  const listed = await OntologyInterface.list(platform, model.rid, { preview: true });
  assert.deepEqual(listed.data.map(entry => entry.apiName), ['Component']);

  const beta = createClient(server.url, model.rid, async () => token, { UNSTABLE_DO_NOT_USE_BRANCH: 'beta' });
  const branchRows = await beta(component).fetchPage();
  assert.deepEqual(branchRows.data.map(row => [Reflect.get(row, 'identifier'), Reflect.get(row, 'name')]).sort(),
    [['i', 'Item branch'], ['p', 'Parent']]);
  const branchCast = await OntologyObjectSets.loadMultipleObjectTypes(platform, model.rid, {
    objectSet: { type: 'asType', entityType: 'ProbeItem', objectSet: interfaceBase },
    select: ['label'], selectV2: [], excludeRid: true,
  }, { branch: 'beta', preview: true });
  assert.deepEqual(branchCast.data.map(row => row.label), ['Item branch']);
  await assert.rejects(OntologyInterface.get(platform, model.rid, component.apiName, { branch: 'absent', preview: true }),
    { statusCode: 404, errorName: 'OntologyBranchNotFound' });

  const result = await client(component).where({ name: { $startsWith: 'I' } }).fetchPage({ $select: ['identifier', 'name'] });
  assert.deepEqual(result.data.map(value => [value.identifier, value.name, value.$primaryKey]), [['i', 'Item', 'i']]);
  const probe = client({ type: 'object', apiName: 'ProbeItem' } as const);
  assert.equal((await probe.fetchOne('i')).$propertySecurities, undefined);
  const secured = await probe.fetchOne('i', { $select: ['label', 'tags'], $loadPropertySecurityMetadata: true });
  const unavailable = [{ type: 'errorComputingSecurity' }];
  assert.equal(secured.$primaryKey, 'i');
  assert.equal(secured.label, 'Item');
  assert.deepEqual(secured.tags, ['one', 'two']);
  assert.deepEqual(secured.$propertySecurities.label, unavailable);
  assert.deepEqual(secured.$propertySecurities.tags, [unavailable, unavailable]);
  assert.equal(secured.weight, undefined);
  assert.equal(Object.hasOwn(secured.$propertySecurities, 'weight'), false);
  const first = await client(component).fetchPage({ $pageSize: 1, $orderBy: { name: 'desc' } });
  assert.ok(first.nextPageToken);
  const next = await client(component).fetchPage({ $pageSize: 1, $orderBy: { name: 'desc' }, $nextPageToken: first.nextPageToken });
  assert.deepEqual([...first.data, ...next.data].map(value => value.name), ['Parent', 'Item']);

  const projected = await OntologyObjectSets.loadObjectsOrInterfaces(platform, model.rid, {
    objectSet: interfaceBase, select: [], selectV2: [{ type: 'property', apiName: 'name' }], excludeRid: true,
  }, { preview: true });
  assert.deepEqual(projected.data.map(value => [value.$apiName, value.name, value.weight]), [
    ['ProbeItem', 'Item', undefined], ['ProbeParent', 'Parent', undefined],
  ]);

  const asType = await OntologyObjectSets.loadMultipleObjectTypes(platform, model.rid, {
    objectSet: { type: 'asType', entityType: 'ProbeItem', objectSet: interfaceBase },
    select: ['weight'], selectV2: [], excludeRid: true,
  }, { preview: true });
  assert.deepEqual(asType.data.map(value => [value.$apiName, value.weight]), [['ProbeItem', 1]]);

  const totals = await client(component).aggregate({
    $select: { $count: 'unordered', 'quantity:avg': 'unordered', 'quantity:exactDistinct': 'unordered' },
  });
  assert.deepEqual(totals, { $count: 2, quantity: { avg: 1, exactDistinct: 1 } });
  assert.deepEqual(await client(component).aggregate({
    $select: { $count: 'unordered' }, $groupBy: { quantity: { $exact: { $includeNullValue: true } } },
  }), [{ $group: { quantity: 1 }, $count: 1 }, { $group: { quantity: null }, $count: 1 }]);
  assert.deepEqual(await client(component).where({ name: 'Missing' }).aggregate({
    $select: { $count: 'unordered' }, $groupBy: { name: 'exact' },
  }), []);
  await assert.rejects(OntologyObjectSets.aggregate(platform, model.rid, {
    objectSet: { type: 'filter', objectSet: interfaceBase, where: { type: 'eq', field: 'name', value: 'Missing' } },
    aggregation: [{ type: 'sum', field: 'weight', name: 'weight.sum' }],
  }), error => error.errorName === 'PropertyNotFound');

  const exec = async (query: string, objectSet: object, extra = {}) => {
    const reply = await SqlQueries.executeOntology(platform, {
      query, ontologyIdentifier: model.rid, tableProviders: { components: objectSet }, ...extra,
    }, { preview: true });
    return decodeArrowIpcStream(new Uint8Array(await reply.arrayBuffer()));
  };
  const query = 'SELECT identifier, name FROM components ORDER BY identifier';
  assert.deepEqual((await exec(query, interfaceBase)).rows, [{ identifier: 'i', name: 'Item' }, { identifier: 'p', name: 'Parent' }]);
  assert.deepEqual((await exec(query, interfaceBase, { branch: 'beta' })).rows,
    [{ identifier: 'i', name: 'Item branch' }, { identifier: 'p', name: 'Parent' }]);
  const direct = await SqlQueries.executeOntology(platform, {
    query: 'SELECT identifier, name FROM Component ORDER BY identifier', ontologyIdentifier: model.rid, branch: 'beta',
  }, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await direct.arrayBuffer())).rows,
    [{ identifier: 'i', name: 'Item branch' }, { identifier: 'p', name: 'Parent' }]);
  const scenario = await createScenario(client);
  await scenario({ type: 'action', apiName: 'create-probe-item' }).applyAction({ itemId: 's', label: 'Scenario' });
  assert.equal((await scenario(component).aggregate({ $select: { $count: 'unordered' } })).$count, 3);
  assert.equal((await client(component).aggregate({ $select: { $count: 'unordered' } })).$count, 2);
  assert.deepEqual((await exec(query, interfaceBase, { scenarioRid: scenario.getScenarioReference() })).rows,
    [{ identifier: 'i', name: 'Item' }, { identifier: 'p', name: 'Parent' }, { identifier: 's', name: 'Scenario' }]);
  const empty = await exec(query, {
    type: 'filter', objectSet: interfaceBase, where: { type: 'eq', field: 'name', value: 'missing' },
  });
  assert.deepEqual(empty.schema.map(field => field.name), ['identifier', 'name']);
  assert.deepEqual(empty.rows, []);
  await assert.rejects(exec(query, {
    type: 'filter', objectSet: interfaceBase, where: { type: 'eq', field: 'weight', value: 1 },
  }), error => error.errorName === 'PropertyNotFound');
  const options = {
    $snapshot: true, $pageSize: 1, $orderBy: { name: 'desc' },
    $select: ['identifier', 'name'], $loadPropertySecurityMetadata: true,
  } as const;
  const pinned = await client(component).fetchPage(options);
  assert.deepEqual(pinned.data[0].$propertySecurities.name, unavailable);
  await assert.rejects(client(component).fetchPage({
    ...options, $loadPropertySecurityMetadata: false, $nextPageToken: pinned.nextPageToken,
  }), { statusCode: 400, errorName: 'InvalidPageToken' });
  server.stores.get(model.id)!.commit([{
    type: 'modifyObject', objectType: 'ProbeItem', primaryKey: 'i', values: { label: 'Changed' },
  }]);
  const continuation = await client(component).fetchPage({ ...options, $nextPageToken: pinned.nextPageToken });
  assert.deepEqual(continuation.data.map(row => [row.$apiName, row.identifier, row.name]), [['Component', 'i', 'Item']]);
  assert.deepEqual(continuation.data[0].$propertySecurities.name, unavailable);
});

test('Interface scope respects the resident object type allowlist', async (t) => {
  const token = randomBytes(32).toString('base64url');
  const model = { ...deleteProbe(), resident: { objectTypes: ['ProbeItem'], actions: {} } };
  const server = await startOsdkServer({ models: [model], token, seed: false, branches: {
    lab: { modifies: [{ objectType: 'ProbeItem', primaryKey: 'i', properties: { label: 'Visible' } }] },
  }, profile: 'resident', interfaces: [{
    ...declarations[0],
    links: { owner: { linkedEntityApiName: { type: 'objectTypeApiName', apiName: 'ProbeParent' }, cardinality: 'ONE' } },
    linkMapping: { ProbeItem: { owner: ['parent'] } },
  }] });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll(rows);
  const client = createClient(server.url, model.rid, async () => token);
  const platform = createPlatformClient(server.url, async () => token);
  const metadata = await OntologyInterface.get(platform, model.rid, component.apiName, { preview: true });
  const lab = createClient(server.url, model.rid, async () => token, { UNSTABLE_DO_NOT_USE_BRANCH: 'lab' });
  assert.deepEqual((await lab(component).fetchPage()).data.map(row => Reflect.get(row, 'name')), ['Visible']);
  await assert.rejects(OntologyObjectSets.load(platform, model.rid, {
    objectSet: { type: 'base', objectType: 'ProbeParent' }, select: [], selectV2: [],
  }, { branch: 'lab' }), { statusCode: 404, errorName: 'ObjectTypeNotFound' });
  assert.deepEqual(metadata.implementedByObjectTypes, ['ProbeItem']);
  assert.deepEqual(metadata.allLinks, {});
  await assert.rejects(OntologyInterface.getOutgoingInterfaceLinkType(platform, model.rid, component.apiName, 'owner', { preview: true }),
    error => error.errorName === 'InterfaceLinkTypeNotFound');
  assert.deepEqual((await client(component).fetchPage()).data.map(value => value.name), ['Item']);
  const result = await SqlQueries.executeOntology(platform, {
    query: 'SELECT identifier, name FROM components', ontologyIdentifier: model.rid,
    tableProviders: { components: interfaceBase },
  }, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await result.arrayBuffer())).rows, [{ identifier: 'i', name: 'Item' }]);
});

test('official OSDK pivots through mapped Interface links on loopback', async (t) => {
  const token = randomBytes(32).toString('base64url');
  const model = deleteProbe();
  const target = { type: 'interface', apiName: 'Related' } as const;
  const related = { type: 'interfaceTypeApiName', apiName: target.apiName } as const;
  const parent = { type: 'objectTypeApiName', apiName: 'ProbeParent' } as const;
  const server = await startOsdkServer({
    models: [model], token, seed: false,
    interfaces: [{
      ...declarations[0],
      links: {
        neighbors: { linkedEntityApiName: related, cardinality: 'MANY' },
        owner: { linkedEntityApiName: parent, cardinality: 'ONE' },
      },
      linkMapping: { ProbeItem: { neighbors: ['parent'], owner: ['parent'] }, ProbeParent: { neighbors: ['items'] } },
    }, {
      id: target.apiName, properties: { title: 'string' }, implementingTypes: ['ProbeItem', 'ProbeParent'],
      propertyMapping: { ProbeItem: { title: 'label' }, ProbeParent: { title: 'label' } },
    }],
  });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({
    ProbeItem: [{ itemId: 'i1', label: 'Item 1', parentId: 'p' }, { itemId: 'p', label: 'Item 2', parentId: 'p' }],
    ProbeParent: rows.ProbeParent,
  });
  const client = createClient(server.url, model.rid, async () => token);
  const platform = createPlatformClient(server.url, async () => token);
  const links = await OntologyInterface.listOutgoingInterfaceLinkTypes(platform, model.rid, component.apiName, { preview: true });
  assert.deepEqual(links.data.map(link => [link.apiName, link.linkedEntityApiName, link.cardinality]), [
    ['neighbors', related, 'MANY'], ['owner', parent, 'ONE'],
  ]);
  const owner = await OntologyInterface.getOutgoingInterfaceLinkType(platform, model.rid, component.apiName, 'owner', { preview: true });
  assert.equal(owner.required, false);

  const componentType: InterfaceDefinition = component;
  const parts = client(componentType);
  const itemParts = parts.where({ name: { $startsWith: 'Item' } });
  // Runtime interface fixtures do not have a generated SDK link map.
  function assertPivotable(set: object): asserts set is Pick<ObjectSet<InterfaceDefinition>, 'pivotTo'> {
    assert.equal(typeof Reflect.get(set, 'pivotTo'), 'function');
  }
  assertPivotable(parts);
  assertPivotable(itemParts);
  assert.deepEqual((await itemParts.pivotTo('neighbors').fetchPage({ $select: ['title'] })).data.map(row => row.title), ['Parent']);
  assert.deepEqual((await itemParts.pivotTo('owner').fetchPage()).data.map(row => row.parentId), ['p']);
  assert.deepEqual((await parts.pivotTo('neighbors').fetchPage()).data.map(row => row.title), ['Item 1', 'Item 2', 'Parent']);
  await assertUnsupportedSubscription(itemParts.pivotTo('neighbors'));
  await assertUnsupportedSubscription(itemParts.pivotTo('owner'));
  assert.equal((await parts.pivotTo('neighbors').aggregate({ $select: { $count: 'unordered' } })).$count, 3);

  await assert.rejects(OntologyObjectSets.loadObjectsOrInterfaces(platform, model.rid, {
    objectSet: { type: 'interfaceLinkSearchAround', interfaceLink: 'missing', objectSet: interfaceBase }, select: [], selectV2: [],
  }, { preview: true }), error => error.errorName === 'InterfaceLinkTypeNotFound');
});

test('official OSDK computes request-scoped derived properties over linked rows', async (t) => {
  const token = randomBytes(32).toString('base64url');
  const model = deleteProbe();
  const storeRows = {
    ProbeParent: [
      { parentId: 'a', label: 'A' }, { parentId: 'b', label: 'B' }, { parentId: 'c', label: 'C' },
    ],
    ProbeItem: [
      { itemId: 'a1', parentId: 'a', label: 'One', weight: 2 },
      { itemId: 'a2', parentId: 'a', label: 'Two', weight: 3 },
      { itemId: 'b1', parentId: 'b', label: 'One', weight: 7 },
    ],
  };
  const server = await startOsdkServer({ models: [model], token, seed: false, interfaces: declarations });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  store.replaceAll(storeRows);
  const client = createClient(server.url, model.rid, async () => token);
  const parent = { type: 'object', apiName: 'ProbeParent' } as const;
  const item = { type: 'object', apiName: 'ProbeItem' } as const;
  const parents = client(parent).withProperties({
    itemCount: base => base.pivotTo('items').aggregate('$count'),
    heavyCount: base => base.pivotTo('items').where({ weight: { $gt: 2 } }).aggregate('$count'),
    itemNames: base => base.pivotTo('items').aggregate('label:collectSet', { limit: 5 }),
    total: base => base.pivotTo('items').aggregate('weight:sum').add(base.pivotTo('items').aggregate('$count')),
  });
  await assertUnsupportedSubscription(parents);
  const ordered = parents.where({ itemCount: { $gt: 0 } });
  const options = { $select: ['label', 'itemCount', 'heavyCount', 'itemNames', 'total'], $orderBy: { itemCount: 'desc' }, $pageSize: 1 } as const;
  const first = await ordered.fetchPage(options);
  assert.ok(first.nextPageToken);
  const next = await ordered.fetchPage({ ...options, $nextPageToken: first.nextPageToken });
  assert.deepEqual([...first.data, ...next.data].map(value =>
    [value.label, value.itemCount, value.heavyCount, value.itemNames, value.total]), [
    ['A', 2, 1, ['One', 'Two'], 7], ['B', 1, 1, ['One'], 8],
  ]);
  const one = await client(item).withProperties({
    parentLabel: base => base.pivotTo('parent').selectProperty('label'),
    doubled: base => base.selectProperty('weight').add(base.selectProperty('weight')),
  }).fetchOne('a1', { $select: ['parentLabel', 'doubled'] });
  assert.deepEqual([one.parentLabel, one.doubled], ['A', 4]);
  const totals = await ordered.aggregate({ $select: { 'itemCount:sum': 'unordered' } });
  assert.equal(totals.itemCount.sum, 3);
  await assert.rejects(client(parent).withProperties({ label: base => base.selectProperty('label') }).fetchPage(),
    { statusCode: 400, errorName: 'DerivedPropertyNameConflict' });
  assert.deepEqual(store.all('ProbeParent'), storeRows.ProbeParent);
  const platform = createPlatformClient(server.url, async () => token);
  const parts = await OntologyObjectSets.loadObjectsOrInterfaces(platform, model.rid, {
    objectSet: {
      type: 'filter', where: { type: 'eq', propertyIdentifier: { type: 'property', apiName: 'copiedName' }, value: 'A' },
      objectSet: { type: 'withProperties', objectSet: interfaceBase, derivedProperties: { copiedName: { type: 'property', apiName: 'name' } } },
    },
    select: ['copiedName'], selectV2: [],
  }, { preview: true });
  assert.deepEqual(parts.data.map(part => part.copiedName), ['A']);
  const sqlBody = {
    ontologyIdentifier: model.rid, query: 'SELECT parentId, itemCount FROM selected ORDER BY parentId',
    tableProviders: {
      selected: {
        type: 'withProperties', objectSet: { type: 'base', objectType: parent.apiName },
        derivedProperties: { itemCount: {
          type: 'selection', objectSet: { type: 'searchAround', link: 'items', objectSet: { type: 'methodInput' } },
          operation: { type: 'count' },
        } },
      },
    },
  } as const;
  const result = await SqlQueries.executeOntology(platform, sqlBody, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await result.arrayBuffer())).rows, [
    { parentId: 'a', itemCount: 2 }, { parentId: 'b', itemCount: 1 }, { parentId: 'c', itemCount: 0 },
  ]);
  const dry = await SqlQueries.executeOntology(platform, { ...sqlBody, dryRun: true }, { preview: true });
  assert.equal(decodeArrowIpcStream(new Uint8Array(await dry.arrayBuffer())).rowCount, 0);
});

test('OSDK reads pivot targets, rejects traversal subscriptions and tracks reparenting via links', { timeout: 8000 }, async t => {
  const token = randomBytes(32).toString('base64url');
  const model = deleteProbe();
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  store.replaceAll({
    ProbeItem: [{ ...rows.ProbeItem[0], parentId: 'p' }],
    ProbeParent: [...rows.ProbeParent, { parentId: 'q', label: 'Second' }],
  });
  const client = createClient(server.url, model.rid, async () => token);
  const item: ObjectTypeDefinition = { type: 'object', apiName: 'ProbeItem' };
  const parent: ObjectTypeDefinition = { type: 'object', apiName: 'ProbeParent' };
  const parents = client(item).pivotTo('parent');
  const linked = (await client(parent).fetchOne('p')).$link.items;
  assert.ok('subscribe' in linked);
  assert.deepEqual((await linked.fetchPage()).data.map(row => row.$primaryKey), ['i']);
  assert.deepEqual((await parents.fetchPage()).data.map(row => row.$primaryKey), ['p']);
  const watch = watchLinks(client, item, ['i'], 'parent', 'ADDED', 'q');
  t.after(() => watch.subscription.unsubscribe());
  await watch.ready;

  await assertUnsupportedSubscription(parents);
  await assertUnsupportedSubscription(linked);
  await assertUnsupportedSubscription(parents.where({ label: 'Parent' }));
  await assertUnsupportedSubscription(client(parent).union(parents));
  await assertUnsupportedSubscription(client(parent).subtract(parents));
  const rid = await createAndFetchTempObjectSetRid(client, parents);
  const restored = hydrateObjectSetFromRid(client, parent, rid);
  assert.deepEqual((await restored.fetchPage()).data.map(row => row.$primaryKey), ['p']);
  await assertUnsupportedSubscription(restored);

  store.commit([{ type: 'modifyObject', objectType: 'ProbeItem', primaryKey: 'i', values: { parentId: 'q' } }]);
  await watch.done;
  assert.deepEqual(watch.events, [['REMOVED', 'i', 'p'], ['ADDED', 'i', 'q']]);
  assert.deepEqual((await parents.fetchPage()).data.map(row => [row.$primaryKey, row.label]), [['q', 'Second']]);
});

test('Interface subscriptions use concrete payloads and the official OSDK maps properties', { timeout: 5000 }, async (t) => {
  const token = randomBytes(32).toString('base64url');
  const model = deleteProbe();
  const server = await startOsdkServer({ models: [model], token, seed: false, interfaces: declarations });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  store.replaceAll(rows);
  const socket = new WebSocket(`ws://127.0.0.1:${server.port}/api/v2/ontologySubscriptions/ontologies/${model.rid}/streamSubscriptions`, [`Bearer-${token}`]);
  t.after(() => socket.terminate());
  await once(socket, 'open');
  const response = once(socket, 'message');
  socket.send(JSON.stringify({ id: 'interface-subscription', requests: [{ objectSet: interfaceBase, propertySet: ['quantity'] }] }));
  const acknowledgement = JSON.parse(String((await response)[0]));
  assert.equal(acknowledgement.type, 'subscribeResponses');
  assert.equal(acknowledgement.responses[0].type, 'success');
  const wire = once(socket, 'message');

  const client = createClient(server.url, model.rid, async () => token);
  const subscribed = Promise.withResolvers<void>();
  const changed = Promise.withResolvers<void>();
  const updates: Array<[string, unknown, unknown, unknown]> = [];
  let ready = false;
  const subscription = client(component).subscribe({
    onSuccessfulSubscription: () => {
      ready = true;
      subscribed.resolve();
    },
    onChange: ({ state, object }) => {
      updates.push([state, object.$apiName, object.$primaryKey, object.quantity]);
      if (updates.length >= 2) changed.resolve();
    },
    onError: ({ error }) => (ready ? changed : subscribed).reject(error),
  }, { properties: ['quantity'] });
  t.after(() => subscription.unsubscribe());
  const [[message]] = await Promise.all([wire, changed.promise, subscribed.promise.then(() => {
    store.commit([
      { type: 'modifyObject', objectType: 'ProbeItem', primaryKey: 'i', values: { weight: 5 } },
      { type: 'modifyObject', objectType: 'ProbeItem', primaryKey: 'i', values: { weight: 7 } },
      { type: 'modifyObject', objectType: 'ProbeParent', primaryKey: 'p', values: { label: 'Other' } },
    ]);
  })]);
  const update = JSON.parse(String(message));
  assert.equal(update.type, 'objectSetChanged');
  assert.equal(update.id, acknowledgement.responses[0].id);
  assert.deepEqual(update.updates.map(({ object }) => [object.__apiName, object.__primaryKey, object.weight, object.quantity, object.label]), [
    ['ProbeItem', 'i', 7, undefined, undefined],
    ['ProbeParent', 'p', undefined, undefined, undefined],
  ]);
  assert.deepEqual(updates, [
    ['ADDED_OR_UPDATED', 'Component', 'i', 7],
    ['ADDED_OR_UPDATED', 'Component', 'p', undefined],
  ]);
});

for (const sdk of ['osdk-client-295', '@osdk/client', 'osdk-client-2105']) {
  test(`${sdk} orders and aggregates mapped properties in the interface namespace`, async t => {
    const token = randomBytes(32).toString('base64url');
    const model = deleteProbe();
    const part = { type: 'interface', apiName: 'ops.test.Component' } as const;
    const server = await startOsdkServer({
      models: [model], token, seed: false, interfaces: [{
        id: part.apiName, implementingTypes: ['ProbeItem'],
        properties: { 'ops.test.name': 'string', 'ops.test.quantity': 'integer', 'other.name': 'string' },
        propertyMapping: { ProbeItem: { 'ops.test.name': 'label', 'ops.test.quantity': 'weight', 'other.name': 'itemId' } },
      }],
    });
    t.after(() => server.close());
    server.stores.get(model.id)!.replaceAll({ ProbeItem: [
      { itemId: 'a', label: 'Zulu', weight: 7 }, { itemId: 'b', label: 'Alpha', weight: 1 },
      { itemId: 'c', label: 'Bravo', weight: 4 },
    ] });
    const { createClient } = await import(sdk);
    const parts = createClient(server.url, model.rid, async () => token)(part);
    const options = { $select: ['name'], $orderBy: { name: 'asc' }, $pageSize: 2 };
    const first = await parts.fetchPage(options);
    assert.ok(first.nextPageToken);
    const last = await parts.fetchPage({ ...options, $nextPageToken: first.nextPageToken });
    assert.deepEqual([...first.data, ...last.data].map(row => row.name), ['Alpha', 'Bravo', 'Zulu']);
    const desc = await parts.fetchPage({ $orderBy: { name: 'desc' } });
    assert.deepEqual(desc.data.map((row: { name: string }) => row.name), ['Zulu', 'Bravo', 'Alpha']);
    assert.deepEqual(await parts.aggregate({ $select: { 'quantity:avg': 'unordered' } }), { quantity: { avg: 4 } });
    assert.deepEqual(await parts.aggregate({ $select: { $count: 'unordered' }, $groupBy: { name: 'exact' } }),
      ['Alpha', 'Bravo', 'Zulu'].map(name => ({ $group: { name }, $count: 1 })));
    const objectSet = { type: 'interfaceBase', interfaceType: part.apiName } as const;
    const platform = createPlatformClient(server.url, async () => token);
    const direct = await OntologyObjectSets.aggregate(platform, model.rid, {
      objectSet, aggregation: [{ type: 'count', name: 'count' }], groupBy: [{ type: 'exact', field: 'other.name' }],
    });
    assert.deepEqual(direct.data.map(entry => entry.group), ['a', 'b', 'c'].map(id => ({ 'other.name': id })));
    await assert.rejects(OntologyObjectSets.aggregate(platform, model.rid, {
      objectSet, groupBy: [], aggregation: [{ type: 'avg', field: 'missing.quantity', name: 'avg' }],
    }), { errorName: 'PropertyNotFound' });
  });
}

test('interface subscription resolves short names without mixing namespaces or reference sets', { timeout: 5000 }, async t => {
  const token = randomBytes(32).toString('base64url');
  const model = deleteProbe();
  const objectSet = { type: 'interfaceBase', interfaceType: 'ops.test.Part' };
  const server = await startOsdkServer({
    models: [model], token, seed: false, interfaces: [{
      id: objectSet.interfaceType, implementingTypes: ['ProbeItem'],
      properties: { 'ops.test.name': 'integer', 'other.name': 'string' },
      propertyMapping: { ProbeItem: { 'ops.test.name': 'weight', 'other.name': 'label' } },
    }],
  });
  t.after(() => server.close());
  const socket = new WebSocket(`ws://127.0.0.1:${server.port}/api/v2/ontologySubscriptions/ontologies/${model.rid}/streamSubscriptions`, [`Bearer-${token}`]);
  t.after(() => socket.terminate());
  await once(socket, 'open');
  const response = once(socket, 'message');
  socket.send(JSON.stringify({ id: 'selections', requests: [
    { objectSet, propertySet: ['name', 'ops.test.name'] },
    { objectSet, propertySet: ['missing.name'] },
    { objectSet, propertySet: ['name'], referenceSet: ['ops.test.name'] },
  ] }));
  const { responses } = JSON.parse(String((await response)[0]));
  assert.equal(responses[0].type, 'success');
  assert.deepEqual(responses.slice(1).map((entry: { errors: { error: string }[] }) => entry.errors[0].error), ['PropertiesNotFound', 'UnsupportedReferenceSet']);
  const changed = once(socket, 'message');
  server.stores.get(model.id)!.commit([{
    type: 'addObject', objectType: 'ProbeItem', row: { itemId: 'new', label: 'Other', weight: 4 },
  }]);
  const update = JSON.parse(String((await changed)[0]));
  assert.equal(update.id, responses[0].id);
  const { object } = update.updates[0];
  assert.deepEqual([object.itemId, object.weight, object.label], ['new', 4, undefined]);
});

for (const sdk of ['osdk-client-295', '@osdk/client', 'osdk-client-2105']) {
  test(`${sdk} maps qualified fields to short declarations only in the interface namespace`, async t => {
    const token = randomBytes(32).toString('base64url');
    const model = deleteProbe();
    const part = { type: 'interface', apiName: 'ops.test.Part' } as const;
    const server = await startOsdkServer({
      models: [model], token, seed: false, interfaces: [{
        id: part.apiName, implementingTypes: ['ProbeItem'],
        properties: { name: 'string', quantity: 'integer', 'other.name': 'string' },
        propertyMapping: { ProbeItem: { name: 'label', quantity: 'weight', 'other.name': 'itemId' } },
      }],
    });
    t.after(() => server.close());
    const store = server.stores.get(model.id)!;
    store.replaceAll({ ProbeItem: [
      { itemId: 'a', label: 'Zulu', weight: 7 }, { itemId: 'b', label: 'Alpha', weight: 1 },
      { itemId: 'c', label: 'Bravo', weight: 4 },
    ] });
    const { createClient } = await import(sdk);
    const parts = createClient(server.url, model.rid, async () => token)(part);
    const options = { $select: ['name'], $orderBy: { name: 'asc' }, $pageSize: 2 };
    const first = await parts.fetchPage(options);
    assert.ok(first.nextPageToken);
    const last = await parts.fetchPage({ ...options, $nextPageToken: first.nextPageToken });
    assert.deepEqual([...first.data, ...last.data].map(row => [row.name, row.quantity]),
      [['Alpha', undefined], ['Bravo', undefined], ['Zulu', undefined]]);
    const desc = await parts.fetchPage({ $orderBy: { name: 'desc' } });
    assert.deepEqual(desc.data.map((row: { name: string }) => row.name), ['Zulu', 'Bravo', 'Alpha']);
    const filtered = await parts.where({ name: 'Alpha', 'other.name': 'b' }).fetchPage();
    assert.deepEqual(filtered.data.map((row: { quantity: number }) => row.quantity), [1]);
    await assert.rejects(parts.where({ 'wrong.name': 'Alpha' }).fetchPage(), { errorName: 'PropertyNotFound' });
    await assert.rejects(parts.fetchPage({ $select: ['ops.test.nested.name'] }), { errorName: 'PropertiesNotFound' });
    await assert.rejects(parts.fetchPage({ $orderBy: { 'wrong.name': 'asc' } }), { errorName: 'PropertyNotFound' });
    assert.deepEqual(await parts.aggregate({ $select: { 'quantity:avg': 'unordered' } }), { quantity: { avg: 4 } });
    const objectSet = { type: 'interfaceBase', interfaceType: part.apiName } as const;
    const platform = createPlatformClient(server.url, async () => token);
    const projected = await OntologyObjectSets.loadObjectsOrInterfaces(platform, model.rid, {
      objectSet, select: ['other.name'], selectV2: [{ type: 'property', apiName: 'ops.test.quantity' }], excludeRid: true,
    }, { preview: true });
    assert.deepEqual(projected.data.map(row => [row['other.name'], row.quantity, row.name]),
      [['a', 7, undefined], ['b', 1, undefined], ['c', 4, undefined]]);
    store.replaceAll({ ProbeItem: [] });
    await assert.rejects(parts.where({ 'wrong.name': 'Alpha' }).fetchPage(), { errorName: 'PropertyNotFound' });
  });
}

test('runtime lookup keys neither overwrite declarations nor leak across namespaces', () => {
  const fields = { 'ops.test.name': 1, name: 2, 'ops.test.other.code': 3, 'other.code': 4,
    'ops.test.constructor': 5, 'ops.test.$rid': 6, 'ops.test.quantity': 7,
    'ops.test.sub.code': 8, 'ops.test.sub.constructor': 9, 'ops.test.sub..code': 10 };
  const [scope] = interfaceScopes(deleteProbe(), [{ id: 'ops.test.Part', properties: Object.keys(fields) }]);
  for (const agent of [null, 'other-osdk-client/2.96.0', 'osdk-client/3.0.0']) {
    assert.equal(runtimeInterfaceFields(scope, fields, agent), fields);
  }
  assert.deepEqual(runtimeInterfaceFields(scope, fields, 'osdk-client/2.95.0'), { ...fields, quantity: 7, 'sub.code': 8 });
  assert.equal(interfaceFieldName('sub.code', scope.type), 'ops.test.sub.code');
  assert.equal(interfaceFieldName('other.code', scope.type), 'other.code');
  assert.equal(interfaceFieldName('unknown.code', scope.type), 'unknown.code');
  assert.equal(interfaceFieldName('code', scope.type), 'code');
  assert.equal(interfaceFieldName('ops.test.other.code', { apiName: 'ops.test.Part', properties: { 'other.code': 1 } }),
    'ops.test.other.code');
  assert.deepEqual(runtimeInterfaceFields(scope, { 'ops.test.name': 1 }, 'osdk-client/2.96.0'), { 'ops.test.name': 1 });
});

test('generated interface short selections reach unmodified OSDK subscriptions', { timeout: 30000 }, async t => {
  const model = deleteProbe();
  const token = randomBytes(32).toString('base64url');
  const id = 'ops.test.Component';
  const server = await startOsdkServer({ models: [model], token, seed: false, interfaces: [{
    id, implementingTypes: ['ProbeItem'],
    properties: { 'ops.test.name': 'string', 'ops.test.quantity': 'integer', 'ops.test.child.quantity': 'string', 'other.code': 'string' },
    propertyMapping: { ProbeItem: { 'ops.test.name': 'label', 'ops.test.quantity': 'weight', 'ops.test.child.quantity': 'parentId', 'other.code': 'itemId' } },
  }] });
  t.after(() => server.close());
  const get = async (path: string, sdk = false) => {
    const headers = new Headers({ authorization: 'Bearer ' + token });
    if (sdk) headers.set('Fetch-User-Agent', 'osdk-client/2.105.0');
    const response = await fetch(new URL('/api/v2/ontologies/' + model.rid + path, server.url), { headers });
    assert.equal(response.status, 200);
    if (path.includes('/interfaceTypes/') || path.includes('/objectTypes/')) {
      assert.match(response.headers.get('vary') ?? '', /Origin, Fetch-User-Agent/i);
    }
    return response.json();
  };
  const metadata = await get('/fullMetadata', true);
  const canonical = metadata.interfaceTypes[id];
  assert.deepEqual(Object.keys(canonical.allPropertiesV2).sort(), ['ops.test.child.quantity', 'ops.test.name', 'ops.test.quantity', 'other.code']);
  assert.deepEqual(await get('/interfaceTypes/' + id), canonical);
  assert.deepEqual((await get('/interfaceTypes', true)).data, [canonical]);
  const runtime = await get('/interfaceTypes/' + id, true);
  assert.deepEqual(runtime.propertiesV2, canonical.propertiesV2);
  assert.deepEqual(runtime.allPropertiesV2.quantity, canonical.allPropertiesV2['ops.test.quantity']);
  const objectPath = '/objectTypes/ProbeItem/fullMetadata';
  assert.equal((await get(objectPath)).implementsInterfaces2[id].propertiesV2.quantity, undefined);
  assert.equal((await get(objectPath, true)).implementsInterfaces2[id].propertiesV2.quantity.propertyApiName, 'weight');

  const scratch = join(import.meta.dirname, '..', '..', '.agent-output');
  await fs.mkdir(scratch, { recursive: true });
  const directory = await fs.mkdtemp(join(scratch, 'generated-interface-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const sdk = join(directory, 'sdk');
  await generateClientSdkVersionTwoPointZero(metadata, model.id, {
    writeFile: fs.writeFile, readdir: fs.readdir,
    async mkdir(path, options) { await fs.mkdir(path, options); },
  }, sdk, 'module');
  const bundle = join(directory, 'bundle.js');
  await build({ entryPoints: [join(sdk, 'index.ts')], outfile: bundle, bundle: true, format: 'esm', platform: 'node' });
  const { Component } = await import(pathToFileURL(bundle).href);
  const store = server.stores.get(model.id)!;
  store.replaceAll({ ...rows, ProbeItem: [{ ...rows.ProbeItem[0], parentId: 'p' }] });
  let weight = 1;
  for (const pkg of ['osdk-client-295', '@osdk/client', 'osdk-client-2105']) {
    const sdkClient = await import(pkg);
    const client = sdkClient.createClient(server.url, model.rid, async () => token);
    const set = client(Component);
    const filtered = set.where({ 'child.quantity': 'p' });
    const page = await filtered.fetchPage({ $select: ['child.quantity'], $orderBy: { 'child.quantity': 'asc' } });
    assert.deepEqual(page.data.map((row: Record<string, unknown>) => [row['child.quantity'], row.quantity]), [['p', undefined]]);
    assert.deepEqual(await set.aggregate({ $select: { $count: 'unordered' }, $groupBy: { 'child.quantity': 'exact' } }),
      [{ $group: { 'child.quantity': 'p' }, $count: 1 }]);
    await assert.rejects(set.fetchPage({ $select: ['other.quantity'] }), { errorName: 'PropertiesNotFound' });
    const ready = Promise.withResolvers<void>();
    const changed = Promise.withResolvers<Record<string, unknown>>();
    const sub = filtered.subscribe({
      onSuccessfulSubscription: () => ready.resolve(),
      onError: (event: unknown) => ready.reject(event),
      onChange: ({ object }: { object: Record<string, unknown> }) => changed.resolve(object),
    }, { properties: ['quantity', 'child.quantity'] });
    try {
      await ready.promise;
      store.commit([{ type: 'modifyObject', objectType: 'ProbeItem', primaryKey: 'i', values: { weight: ++weight } }]);
      const row = await changed.promise;
      assert.equal(row.quantity, weight);
      assert.equal(row['child.quantity'], 'p');
      assert.equal(row.name, undefined);
    } finally {
      await sub.unsubscribe();
    }
  }
});

test('generated SDK casts and Action references preserve concrete object identity', async t => {
  const { assertInterfaceCasts, branches, component, mappings, itemRow, parentRow } = await import('../foundry/interface-casts.mts');
  const model = deleteProbe();
  const { itemOnly, recordComponent } = await import('../foundry/interface-actions.mts');
  const { editable, editMappings, renameActions } = await import('../foundry/modify-interface.mts');
  const { creatable, createMappings, lifecycleModel } = await import('../foundry/interface-lifecycle.mts');
  const { inheritedModel } = await import('../foundry/inheritance.mts');
  const inherited = await inheritedModel();
  model.sharedPropertyTypes = inherited.sharedPropertyTypes;
  model.objectTypes.ProbeItem.sharedPropertyTypeMapping = inherited.objectTypes.ProbeItem.sharedPropertyTypeMapping;
  Object.assign(model.actionTypes, inherited.actionTypes, await renameActions(), (await lifecycleModel()).actionTypes);
  model.actionTypes[recordComponent.apiName] = recordComponent;
  for (const name of ['aux', 'extra']) model.objectTypes.ProbeParent.properties[name] = { dataType: { type: 'string' } };
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({
    models: [model], token, seed: false, branches,
    interfaces: [
      { ...component, implementingTypes: Object.keys(mappings), propertyMapping: mappings },
      { ...itemOnly, implementingTypes: ['ProbeItem'] },
      { ...editable, implementingTypes: Object.keys(editMappings), propertyMapping: editMappings },
      ...inherited.interfaces!,
      { ...creatable, implementingTypes: Object.keys(createMappings), propertyMapping: createMappings },
    ],
  });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({ ProbeItem: [itemRow], ProbeParent: [parentRow] });
  await assertInterfaceCasts(server.url, model.rid, token, fetch);
});
