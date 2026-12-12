import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient, createPlatformClient, createScenario, withScenario } from '@osdk/client';
import { Actions, OntologyScenarios } from '@osdk/foundry.ontologies';
import { list as listObjects } from '@osdk/foundry.ontologies/OntologyObjectV2';
import { listLinkedObjects } from '@osdk/foundry.ontologies/LinkedObjectV2';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import WebSocket from 'ws';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { fromMakerIr, type OntologyModel } from '../../src/osdk/model.mts';
import { SNAPSHOT_PAGE_TTL_MS } from '../../src/osdk/object-set-snapshot.mts';
import { deleteProbe } from './load.mts';

const item = { type: 'object', apiName: 'ProbeItem' } as const;
const parent = { type: 'object', apiName: 'ProbeParent' } as const;
const createItem = { type: 'action', apiName: 'create-probe-item' } as const;
const deleteItem = { type: 'action', apiName: 'delete-probe-item' } as const;
const rename = { type: 'action', apiName: 'rename-probe-item' } as const;

function modelForScenario(): OntologyModel {
  const model = deleteProbe();
  const deleteAction = model.actionTypes['delete-probe-item'];
  model.actionTypes[rename.apiName] = {
    ...deleteAction, apiName: rename.apiName, displayName: 'Rename Probe Item',
    parameterOrdering: ['objectToDeleteParameter', 'label'],
    parameters: { ...deleteAction.parameters, label: { dataType: { type: 'string' }, required: true } },
    rules: [{
      type: 'modifyObject', objectType: item.apiName, objectParameter: 'objectToDeleteParameter',
      propertyValues: { label: { type: 'parameterId', parameterId: 'label' } },
    }],
  };
  return model;
}

test('official OSDK scenario actions, edited locators and SQL share an isolated view that rebases', async (t) => {
  const token = randomBytes(32).toString('base64url');
  const model = modelForScenario();
  const other = { ...model, id: 'different', apiName: 'different', rid: 'ri.ontology.main.ontology.3fa475ea-22fa-472a-a38e-7e38519a386d' };
  const server = await startOsdkServer({ models: [model, other], token, seed: false,
    branches: { beta: { rid: 'ri.branch..branch.local-beta', modifies: [
      { objectType: item.apiName, primaryKey: 'a', properties: { label: 'branch baseline' } },
    ] } } });
  t.after(() => server.close());
  const live = server.stores.get(model.id)!;
  live.replaceAll({
    ProbeItem: [{ itemId: 'a', label: 'baseline', weight: 1, parentId: 'p' }, { itemId: 'b', label: 'remove', weight: 3 }],
    ProbeParent: [{ parentId: 'p', label: 'Parent' }],
  });

  const client = createClient(server.url, model.rid, async () => token);
  const scenario = await createScenario(client);
  const rid = scenario.getScenarioReference();
  assert.match(rid, /^ri\.actions\.\.scenario\.[0-9a-f-]{36}$/);
  assert.deepEqual(await scenario.getEditedEntityTypes(), { objectTypes: [], linkTypes: [] });

  const scoped = await scenario(item).fetchOne('a');
  await scenario(rename).applyAction({ objectToDeleteParameter: scoped, label: 'what-if' }, { $validateOnly: true });
  assert.equal((await scenario(item).fetchOne('a')).label, 'baseline');
  await scenario(rename).applyAction({ objectToDeleteParameter: scoped, label: 'what-if' }, { $returnEdits: true });
  await scenario(deleteItem).applyAction({ objectToDeleteParameter: await scenario(item).fetchOne('b') });
  await scenario(createItem).applyAction({ itemId: 'c', label: 'hypothetical', weight: 5 });
  assert.deepEqual(await scenario.getEditedEntityTypes(), { objectTypes: ['ProbeItem'], linkTypes: [] });
  const edited: string[] = [];
  for await (const locator of scenario.editedObjectsAsyncIter(item, { pageSize: 1 })) edited.push(locator.$primaryKey);
  assert.deepEqual(edited, ['a', 'b', 'c']);

  const sql = createPlatformClient(server.url, async () => token);
  const query = 'SELECT itemId, label, weight FROM ProbeItem ORDER BY itemId';
  const queryScenario = async () => {
    const result = await SqlQueries.executeOntology(sql, { query, scenarioRid: rid }, { preview: true });
    return decodeArrowIpcStream(new Uint8Array(await result.arrayBuffer())).rows;
  };
  assert.deepEqual(await queryScenario(), [
    { itemId: 'a', label: 'what-if', weight: 1 }, { itemId: 'c', label: 'hypothetical', weight: 5 },
  ]);
  const provider = await SqlQueries.executeOntology(sql, {
    query: 'SELECT itemId, label FROM chosen', ontologyIdentifier: model.rid, scenarioRid: rid,
    tableProviders: { chosen: { type: 'filter', objectSet: { type: 'base', objectType: 'ProbeItem' },
      where: { type: 'eq', field: 'label', value: 'what-if' } } },
  }, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await provider.arrayBuffer())).rows, [{ itemId: 'a', label: 'what-if' }]);
  assert.deepEqual((await client(item).fetchPage()).data.map(row => row.$primaryKey), ['a', 'b']);
  assert.equal((await client(item).fetchOne('a')).label, 'baseline');

  const page = await scenario(item).fetchPage({ $pageSize: 1 });
  assert.ok(page.nextPageToken);
  await assert.rejects(client(item).fetchPage({ $pageSize: 1, $nextPageToken: page.nextPageToken }),
    error => error.errorName === 'InvalidPageToken');

  live.commit([{ type: 'modifyObject', objectType: 'ProbeItem', primaryKey: 'a', values: { label: 'main edit', weight: 2 } },
    { type: 'addObject', objectType: 'ProbeItem', row: { itemId: 'd', label: 'new main row' } }]);
  assert.equal((await scenario(item).fetchOne('a')).weight, 1);
  assert.deepEqual((await scenario.EXPERIMENTAL_DO_NOT_USE_getConflictingObjects(item)).data,
    [{ $apiName: 'ProbeItem', $primaryKey: 'a' }]);
  await scenario.EXPERIMENTAL_DO_NOT_USE_rebase();
  assert.equal((await scenario(item).fetchOne('a')).weight, 2);
  assert.equal((await scenario(item).fetchOne('a')).label, 'what-if');
  assert.equal((await client(item).fetchOne('a')).label, 'main edit');
  assert.deepEqual((await scenario(item).fetchPage()).data.map(row => row.$primaryKey).sort(), ['a', 'c', 'd']);
  assert.deepEqual((await scenario.EXPERIMENTAL_DO_NOT_USE_getConflictingObjects(item)).data, []);
  assert.ok(await scenario(parent).fetchOne('p'));

  const { scenarioRid: branchRid } = await OntologyScenarios.createScenario(sql, model.apiName, {
    base: { type: 'branch', branch: 'ri.branch..branch.local-beta' },
  });
  assert.equal((await withScenario(client, branchRid)(item).fetchOne('a')).label, 'branch baseline');
  await assert.rejects(SqlQueries.executeOntology(sql, { query, ontologyIdentifier: other.rid, scenarioRid: rid }, { preview: true }),
    error => error.statusCode === 404 && error.errorName === 'OntologyScenarioNotFound');
  await assert.rejects(SqlQueries.executeOntology(sql, { query, branch: 'main', scenarioRid: branchRid }, { preview: true }),
    error => error.errorName === 'ScenarioBranchMismatch');
});

test('official Platform SDK GET lists retain projected rows after a source is deleted', async (t) => {
  const token = randomBytes(32).toString('base64url');
  const model = modelForScenario();
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  const live = server.stores.get(model.id)!;
  live.replaceAll({
    ProbeParent: [{ parentId: 'p', label: 'Original' }],
    ProbeItem: [
      { itemId: 'b', parentId: 'p', label: 'Beta', weight: 2 },
      { itemId: 'a', parentId: 'p', label: 'Alpha', weight: 1 },
    ],
  });
  const platform = createPlatformClient(server.url, async () => token);
  const options = { select: ['label'], orderBy: 'properties.label:asc', excludeRid: true, pageSize: 1, snapshot: true };
  const list = (query = options) => listObjects(platform, model.rid, item.apiName, query);
  const linked = (query = options) => listLinkedObjects(platform, model.rid, parent.apiName, 'p', 'items', query);
  const [first, firstLinked] = await Promise.all([list(), linked()]);
  for (const page of [first, firstLinked]) {
    assert.deepEqual(page.data, [{ __primaryKey: 'a', __apiName: item.apiName, __title: 'Alpha', itemId: 'a', label: 'Alpha' }]);
    assert.equal(page.totalCount, '2');
    assert.match(page.nextPageToken!, /^ys1\./);
  }
  live.replaceAll({ ProbeParent: [], ProbeItem: [{ itemId: 'b', label: 'Changed' }] });
  const [second, secondLinked] = await Promise.all([
    list({ ...options, pageToken: first.nextPageToken }),
    linked({ ...options, pageToken: firstLinked.nextPageToken }),
  ]);
  for (const page of [second, secondLinked]) {
    assert.deepEqual(page.data, [{ __primaryKey: 'b', __apiName: item.apiName, __title: 'Beta', itemId: 'b', label: 'Beta' }]);
    assert.equal(page.totalCount, '2');
    assert.equal(page.nextPageToken, undefined);
  }
  assert.equal((await list({ ...options, snapshot: false })).data[0].label, 'Changed');
  await assert.rejects(linked({ ...options, snapshot: false }), { statusCode: 404, errorName: 'ObjectNotFound' });
});

test('official OSDK snapshot pages retain values, membership and order through Scenario actions', async (t) => {
  const token = randomBytes(32).toString('base64url');
  const model = modelForScenario();
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now });
  server.stores.get(model.id)!.replaceAll({ ProbeItem: [
    { itemId: 'a', label: 'first', weight: 1 },
    { itemId: 'b', label: 'second', weight: 2 },
    { itemId: 'c', label: 'third', weight: 3 },
  ] });
  const client = createClient(server.url, model.rid, async () => token);
  const scenario = await createScenario(client);
  const snapshot = { $snapshot: true, $pageSize: 1, $orderBy: { weight: 'asc' } } as const;
  const first = await scenario(item).fetchPage(snapshot);
  assert.equal(first.data[0].label, 'first');
  const secondPage = { ...snapshot, $nextPageToken: first.nextPageToken! };
  await scenario(rename).applyAction({ objectToDeleteParameter: await scenario(item).fetchOne('b'), label: 'new label' });
  await scenario(deleteItem).applyAction({ objectToDeleteParameter: await scenario(item).fetchOne('c') });
  await scenario(createItem).applyAction({ itemId: 'd', label: 'new first', weight: 0 });
  const second = await scenario(item).fetchPage(secondPage);
  const third = await scenario(item).fetchPage({ ...snapshot, $nextPageToken: second.nextPageToken! });
  assert.deepEqual([second.data[0].label, third.data[0].label], ['second', 'third']);
  assert.equal(third.nextPageToken, undefined);
  assert.deepEqual((await scenario(item).fetchPage({ $orderBy: { weight: 'asc' } })).data.map(row => row.label),
    ['new first', 'first', 'new label']);
  await assert.rejects(client(item).fetchPage(secondPage), { errorName: 'InvalidPageToken' });
  await assert.rejects(scenario(item).fetchPage({ ...secondPage, $orderBy: { weight: 'desc' } }), { errorName: 'InvalidPageToken' });
  t.mock.timers.setTime(now + SNAPSHOT_PAGE_TTL_MS);
  await assert.rejects(scenario(item).fetchPage(secondPage), { errorName: 'ConsistentSnapshotError' });
});

test('official SDK asyncIter requests a second snapshot page after a concurrent edit', async (t) => {
  const token = randomBytes(32).toString('base64url');
  const model = modelForScenario();
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  const live = server.stores.get(model.id)!;
  const rows = Array.from({ length: 10_001 }, (_, i) => ({
    itemId: String(i).padStart(5, '0'), label: i === 10_000 ? 'old last' : 'probe',
  }));
  live.replaceAll({ ProbeItem: rows });
  const client = createClient(server.url, model.rid, async () => token);
  const iterator = client(item).asyncIter({ $select: ['label'], $orderBy: { itemId: 'asc' } });
  const first = await iterator.next();
  assert.equal(first.value.$primaryKey, '00000');
  live.commit([
    { type: 'deleteObject', objectType: item.apiName, primaryKey: '00000' },
    { type: 'modifyObject', objectType: item.apiName, primaryKey: '10000', values: { label: 'new last' } },
  ]);
  let count = 1;
  for await (const row of iterator) {
    assert.equal(row.$primaryKey, rows[count].itemId);
    if (count === 10_000) assert.equal(row.label, 'old last');
    count++;
  }
  assert.equal(count, rows.length);
  assert.equal((await client(item).fetchOne('10000')).label, 'new last');
});

test('an expired Scenario never falls back to the main ontology in reads, writes or subscriptions', { timeout: 5000 }, async (t) => {
  const token = randomBytes(32).toString('base64url');
  const model = modelForScenario();
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now });
  const client = createClient(server.url, model.rid, async () => token);
  const scenario = await createScenario(client, { expireAfter: new Date(now + 1000) });
  await assert.rejects(createScenario(client, { expireAfter: new Date(now) }),
    error => error.errorName === 'InvalidOntologyScenarioExpiration');

  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/api/v2/ontologySubscriptions/ontologies/${model.rid}/streamSubscriptions`, [`Bearer-${token}`]);
  t.after(() => ws.terminate());
  await new Promise<void>((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  const request = { id: 'scope', requests: [{ scenarioRid: scenario.getScenarioReference(), objectSet: { type: 'base', objectType: 'ProbeItem' } }] };
  const nextMessage = () => new Promise<any>((resolve, reject) => {
    ws.once('message', msg => resolve(JSON.parse(String(msg))));
    ws.once('error', reject);
  });
  const accepted = nextMessage();
  ws.send(JSON.stringify(request));
  assert.equal((await accepted).responses[0].type, 'success');

  t.mock.timers.setTime(now + 1000);
  const expired = nextMessage();
  ws.send(JSON.stringify(request));
  assert.equal((await expired).responses[0].errors[0].errorName, 'OntologyScenarioNotFound');
  ws.close();
  const rejected = (error: any) => error.statusCode === 404 && error.errorName === 'OntologyScenarioNotFound';
  await assert.rejects(scenario(item).fetchPage(), rejected);
  await assert.rejects(scenario(createItem).applyAction({ itemId: 'x', label: 'expired' }), rejected);
  await assert.rejects(scenario.EXPERIMENTAL_DO_NOT_USE_rebase(), rejected);
  assert.equal((await client(item).fetchPage()).data.length, 0);
});

test('official OSDK subscriptions receive Scenario actions and rebase changes without main events', { timeout: 8000 }, async (t) => {
  const token = randomBytes(32).toString('base64url');
  const model = modelForScenario();
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  const live = server.stores.get(model.id)!;
  live.commit([{ type: 'addObject', objectType: 'ProbeParent', row: { parentId: 'p', label: 'Parent' } }]);
  const scenario = await createScenario(createClient(server.url, model.rid, async () => token));
  const updates: Array<{ key: unknown; label: unknown }> = [];
  let subscription: { unsubscribe(): void } | undefined;
  let notify: (() => void) | undefined;
  t.after(() => subscription?.unsubscribe());
  await new Promise<void>((resolve, reject) => {
    subscription = scenario(item).subscribe({
      onSuccessfulSubscription: () => resolve(),
      onChange: ({ object }) => {
        updates.push({ key: object.$primaryKey, label: object.label });
        notify?.();
      },
      onError: reject,
    });
  });
  const linkUrl = `ws://127.0.0.1:${server.port}/api/v2/ontologySubscriptions/ontologies/${model.rid}/linkTypeSubscriptions`;
  const links = new WebSocket(linkUrl, [`Bearer-${token}`]);
  t.after(() => links.terminate());
  await new Promise<void>((resolve, reject) => { links.once('open', resolve); links.once('error', reject); });
  const linkMessage = () => new Promise<any>((resolve, reject) => {
    links.once('message', msg => resolve(JSON.parse(String(msg))));
    links.once('error', reject);
  });
  const linkAck = linkMessage();
  links.send(JSON.stringify({ id: 'links', requests: [{
    scenarioRid: scenario.getScenarioReference(),
    selectedObjects: [{ objectType: 'ProbeParent', primaryKey: { parentId: 'p' } }], linkTypes: ['items'],
  }] }));
  assert.equal((await linkAck).responses[0].type, 'success');

  live.commit([{ type: 'addObject', objectType: 'ProbeItem', row: { itemId: 'live', label: 'main', parentId: 'p' } }]);
  const changed = new Promise<void>(resolve => { notify = resolve; });
  const linked = linkMessage();
  await scenario(createItem).applyAction({ itemId: 'private', label: 'what-if', parentId: 'p' });
  await changed;
  const first = await linked;
  assert.deepEqual(updates, [{ key: 'private', label: 'what-if' }]);
  assert.equal(first.updates[0].linkedSide.primaryKey.itemId, 'private');

  const rebased = new Promise<void>(resolve => { notify = resolve; });
  const rebasedLink = linkMessage();
  await scenario.EXPERIMENTAL_DO_NOT_USE_rebase();
  await rebased;
  assert.deepEqual(updates, [{ key: 'private', label: 'what-if' }, { key: 'live', label: 'main' }]);
  assert.equal((await rebasedLink).updates[0].linkedSide.primaryKey.itemId, 'live');
});

test('Scenario restart preserves the branch, rebased base, concurrent Actions and isolation', { timeout: 10000 }, async (t) => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'osdk-scenario-restart-'));
  const model = modelForScenario();
  const branchRid = 'ri.branch..branch.durable-beta';
  const options = {
    models: [model], dataDir, seed: false, token: randomBytes(32).toString('base64url'),
    branches: { beta: { rid: branchRid, modifies: [
      { objectType: item.apiName, primaryKey: 'a', properties: { label: 'branch' } },
    ] } },
  };
  let server = await startOsdkServer(options);
  t.after(async () => {
    await server.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  await assert.rejects(startOsdkServer(options), /already in use by a running server/);
  const live = server.stores.get(model.id)!;
  live.commit([{ type: 'addObject', objectType: 'ProbeItem', row: { itemId: 'a', label: 'main', weight: 1 } }]);
  const client = createClient(server.url, model.rid, async () => options.token);
  const { scenarioRid } = await OntologyScenarios.createScenario(createPlatformClient(server.url, async () => options.token),
    model.rid, { base: { type: 'branch', branch: branchRid } });
  const scenario = withScenario(client, scenarioRid);
  await scenario(rename).applyAction({ objectToDeleteParameter: await scenario(item).fetchOne('a'), label: 'scenario' });
  live.commit([{ type: 'modifyObject', objectType: 'ProbeItem', primaryKey: 'a', values: { weight: 2 } }]);
  await Promise.all([
    scenario.EXPERIMENTAL_DO_NOT_USE_rebase(),
    scenario(createItem).applyAction({ itemId: 'one', label: 'concurrent' }),
    scenario(createItem).applyAction({ itemId: 'two', label: 'concurrent' }),
  ]);
  const checkRows = async (platform: ReturnType<typeof createPlatformClient>) => {
    const response = await SqlQueries.executeOntology(platform, {
      scenarioRid, branch: branchRid, ontologyIdentifier: model.rid, query: 'SELECT itemId, label, weight FROM ProbeItem ORDER BY itemId',
    }, { preview: true });
    assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer())).rows, [
      { itemId: 'a', label: 'scenario', weight: 2 },
      { itemId: 'one', label: 'concurrent', weight: null },
      { itemId: 'two', label: 'concurrent', weight: null },
    ]);
  };
  await checkRows(createPlatformClient(server.url, async () => options.token));
  const saved = path.join(dataDir, '.ontology-scenarios', 'full', `${scenarioRid}.json`);
  assert.ok(!readFileSync(saved, 'utf8').includes(options.token));
  await server.close();

  // Restarting with a rotated bearer grants the same local authority, as for main.
  const token = randomBytes(32).toString('base64url');
  server = await startOsdkServer({ ...options, token });
  const restarted = createClient(server.url, model.rid, async () => token);
  const reopened = withScenario(restarted, scenarioRid);
  assert.equal((await restarted(item).fetchOne('a')).label, 'main');
  assert.equal((await restarted(item).fetchPage()).data.length, 1);
  assert.deepEqual((await reopened.EXPERIMENTAL_DO_NOT_USE_getConflictingObjects(item)).data, []);
  const edited = [];
  for await (const locator of reopened.editedObjectsAsyncIter(item)) edited.push(locator.$primaryKey);
  assert.deepEqual(edited.sort(), ['a', 'one', 'two']);
  await checkRows(createPlatformClient(server.url, async () => token));
  const oldToken = withScenario(createClient(server.url, model.rid, async () => options.token), scenarioRid);
  await assert.rejects(oldToken(item).fetchPage(), error => error.statusCode === 401);

  await server.close();
  server = await startOsdkServer({ ...options, profile: 'resident', token });
  await assert.rejects(withScenario(createClient(server.url, model.rid, async () => token), scenarioRid)(item).fetchPage(),
    error => error.statusCode === 404 && error.errorName === 'OntologyScenarioNotFound');
});

test('failed Scenario Action and rebase writes do not change reads, conflicts or subscription events', { timeout: 10000 }, async (t) => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'osdk-scenario-failure-'));
  const model = modelForScenario();
  const options = { dataDir, models: [model], token: randomBytes(32).toString('base64url'), seed: false };
  const server = await startOsdkServer(options);
  t.after(async () => {
    await server.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const live = server.stores.get(model.id)!;
  live.commit([{ type: 'addObject', objectType: 'ProbeItem', row: { itemId: 'a', label: 'main', weight: 1 } }]);
  const scenario = await createScenario(createClient(server.url, model.rid, async () => options.token));
  const baseline = await scenario(item).fetchOne('a');
  await scenario(rename).applyAction({ objectToDeleteParameter: baseline, label: 'persisted' });
  live.commit([{ type: 'modifyObject', objectType: 'ProbeItem', primaryKey: 'a', values: { weight: 2 } }]);

  const received: unknown[] = [];
  let subscription: { unsubscribe(): void } | undefined;
  let notify: (() => void) | undefined;
  t.after(() => subscription?.unsubscribe());
  await new Promise<void>((resolve, reject) => {
    subscription = scenario(item).subscribe({
      onSuccessfulSubscription: resolve,
      onError: reject,
      onChange: ({ object }) => { received.push([object.$primaryKey, object.weight]); notify?.(); },
    });
  });

  const saved = path.join(dataDir, '.ontology-scenarios', 'full', `${scenario.getScenarioReference()}.json`);
  const good = readFileSync(saved, 'utf8');
  const previous = `${saved}.previous`;
  renameSync(saved, previous);
  mkdirSync(saved);
  try {
    const failed = (error: any) => error.statusCode === 500 && error.errorName === 'Internal';
    await assert.rejects(scenario(rename).applyAction({ objectToDeleteParameter: baseline, label: 'must roll back' }), failed);
    await assert.rejects(scenario.EXPERIMENTAL_DO_NOT_USE_rebase(), failed);
    const row = await scenario(item).fetchOne('a');
    assert.equal(row.label, 'persisted');
    assert.equal(row.weight, 1);
    assert.deepEqual((await scenario.EXPERIMENTAL_DO_NOT_USE_getConflictingObjects(item)).data,
      [{ $apiName: item.apiName, $primaryKey: 'a' }]);
    assert.equal(readFileSync(previous, 'utf8'), good);
  } finally {
    rmSync(saved, { recursive: true });
    renameSync(previous, saved);
  }
  const event = new Promise<void>(resolve => { notify = resolve; });
  await scenario.EXPERIMENTAL_DO_NOT_USE_rebase();
  await event;
  assert.deepEqual(received, [['a', 2]]);
  assert.deepEqual((await scenario.EXPERIMENTAL_DO_NOT_USE_getConflictingObjects(item)).data, []);
});

test('a hard process stop leaves the acknowledged Scenario recoverable and preserves its expiry', { timeout: 10000 }, async (t) => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'osdk-scenario-crash-'));
  const token = randomBytes(32).toString('base64url');
  const child = spawn(process.execPath, ['--input-type=module', '--eval', `
    import { readFileSync } from 'node:fs';
    import { startOsdkServer } from './src/osdk/server.mts';
    import { deleteProbe } from './test/osdk/load.mts';
    const { token, dataDir } = JSON.parse(readFileSync(0, 'utf8'));
    const server = await startOsdkServer({ token, dataDir, seed: false, models: [deleteProbe()] });
    console.log(server.url);
  `], { cwd: new URL('../..', import.meta.url), stdio: ['pipe', 'pipe', 'inherit'] });
  const exited = once(child, 'exit');
  let server: Awaited<ReturnType<typeof startOsdkServer>> | undefined;
  t.after(async () => {
    child.kill('SIGKILL');
    await exited;
    await server?.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  child.stdin.end(JSON.stringify({ token, dataDir }));
  const url = await Promise.race([
    once(child.stdout, 'data').then(([data]) => String(data).trim()),
    exited.then(([code]) => { throw new Error(`Scenario server stopped before listening: ${code}`); }),
  ]);
  const model = deleteProbe();
  const expiresAt = Date.now() + 60_000;
  const scenario = await createScenario(createClient(url, model.rid, async () => token), { expireAfter: new Date(expiresAt) });
  const rid = scenario.getScenarioReference();
  await scenario(createItem).applyAction({ itemId: 'after-kill', label: 'durable' });
  child.kill('SIGKILL');
  assert.deepEqual(await exited, [null, 'SIGKILL']);

  server = await startOsdkServer({ token, dataDir, seed: false, models: [model] });
  const reopened = withScenario(createClient(server.url, model.rid, async () => token), rid);
  assert.equal((await reopened(item).fetchOne('after-kill')).label, 'durable');
  t.mock.timers.enable({ apis: ['Date'], now: expiresAt });
  await assert.rejects(reopened(item).fetchPage(), error => error.statusCode === 404 && error.errorName === 'OntologyScenarioNotFound');
  const saved = path.join(dataDir, '.ontology-scenarios', 'full', `${rid}.json`);
  await server.close();
  server = await startOsdkServer({ token, dataDir, seed: false, models: [model] });
  assert.throws(() => readFileSync(saved), { code: 'ENOENT' });
});

const mergeScenario = { type: 'action', apiName: 'merge-probe-scenario' } as const;
const mergeWithAudit = { type: 'action', apiName: 'merge-probe-with-audit' } as const;
const renameParent = { type: 'action', apiName: 'rename-probe-parent' } as const;

function scenarioMergeIr(model: OntologyModel) {
  const objectTypes = Object.fromEntries(Object.entries(model.objectTypes).map(([name, type]) => [
    name, { objectType: {
      primaryKeys: [type.primaryKey],
      propertyTypes: Object.fromEntries(Object.entries(type.properties).map(([property, spec]) => [property, { type: spec.dataType }])),
    } },
  ]));
  const mergeRule = { type: 'scenarioRule', scenarioRule: {
    scenario: 'scenario', scope: { objectTypes: [item.apiName], linkTypes: [] as string[] },
  } };
  const parameters = { scenario: { type: { type: 'scenarioReference' } }, approved: { type: { type: 'boolean' } } };
  const validation = {
    parameterValidations: Object.fromEntries(['scenario', 'approved', 'auditId'].map(name => [
      name, { defaultValidation: { validation: { required: { type: 'required' } } } },
    ])),
    actionTypeLevelValidation: { rules: { 0: {
      condition: { type: 'comparison', comparison: {
        operator: 'EQUALS', left: { type: 'parameterId', parameterId: 'approved' },
        right: { type: 'staticValue', staticValue: { type: 'boolean', boolean: true } },
      } },
      displayMetadata: { failureMessage: 'Approval required' },
    } } },
  };
  return { ontology: { objectTypes, actionTypes: {
    [mergeScenario.apiName]: { actionType: {
      metadata: { parameters }, actionTypeLogic: { logic: { rules: [mergeRule] }, validation },
    } },
    [mergeWithAudit.apiName]: { actionType: {
      metadata: { parameters: { ...parameters, auditId: { type: { type: 'string' } } } },
      actionTypeLogic: { logic: { rules: [mergeRule, { type: 'addObjectRule', addObjectRule: {
        objectTypeId: parent.apiName, propertyValues: { parentId: { type: 'parameterId', parameterId: 'auditId' } },
      } }] }, validation },
    } },
  } } };
}

function modelForMerge() {
  const model = modelForScenario();
  const compiled = fromMakerIr(scenarioMergeIr(model), model);
  Object.assign(model.actionTypes, compiled.actionTypes);
  model.actionTypes[renameParent.apiName] = {
    apiName: renameParent.apiName, displayName: 'Rename Parent',
    parameterOrdering: ['parent', 'label'], criteria: [],
    parameters: {
      parent: { dataType: { type: 'object', objectTypeApiName: parent.apiName }, required: true },
      label: { dataType: { type: 'string' }, required: true },
    },
    rules: [{ type: 'modifyObject', objectType: parent.apiName, objectParameter: 'parent',
      propertyValues: { label: { type: 'parameterId', parameterId: 'label' } } }],
  };
  return model;
}

test('scenarioRule IR requires a scenarioReference parameter and a supported explicit scope', () => {
  const model = modelForScenario();
  const ir = scenarioMergeIr(model);
  const action = ir.ontology.actionTypes[mergeScenario.apiName].actionType;
  const rule = action.actionTypeLogic.logic.rules[0].scenarioRule;
  const compiled = fromMakerIr(ir, model);
  assert.deepEqual(compiled.actionTypes[mergeScenario.apiName].rules, [{
    type: 'applyScenario', scenarioParameter: 'scenario', objectTypes: ['ProbeItem'],
  }]);
  action.metadata.parameters.scenario.type.type = 'string';
  assert.throws(() => fromMakerIr(ir, model), /scenarioReference parameter/);
  action.metadata.parameters.scenario.type.type = 'scenarioReference';
  rule.scope.linkTypes.push('an-independent-link-type');
  assert.throws(() => fromMakerIr(ir, model), /independent link scope/);
  rule.scope.linkTypes.length = 0;
  rule.scope.objectTypes.push('MissingObjectType');
  assert.throws(() => fromMakerIr(ir, model), /supported object types/);
});

test('official OSDK Apply Scenario merges scoped edits to main and another scenario and survives restart', async (t) => {
  const model = modelForMerge();
  const other = { ...model, id: 'different-merge', apiName: 'different-merge', rid: 'ri.ontology.yataverse.ontology.different-merge' };
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'yataverse-scenario-merge-'));
  const token = randomBytes(32).toString('base64url');
  const options = { models: [model, other], token, dataDir, seed: false };
  let server = await startOsdkServer(options);
  t.after(async () => {
    await server.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const live = server.stores.get(model.id)!;
  live.replaceAll({
    ProbeItem: [{ itemId: 'a', label: 'baseline', weight: 1 }, { itemId: 'b', label: 'remove', weight: 2 }],
    ProbeParent: [{ parentId: 'p', label: 'outside scope' }],
  });
  const client = createClient(server.url, model.rid, async () => token);
  const platform = createPlatformClient(server.url, async () => token);
  const meta = await fetch(new URL(`api/v2/ontologies/${model.rid}/actionTypes/${mergeScenario.apiName}`, server.url), {
    headers: { authorization: `Bearer ${token}` },
  }).then(response => response.json());
  assert.equal(meta.parameters?.scenario?.dataType.type, 'scenarioReference', JSON.stringify(meta));
  assert.deepEqual(meta.operations, [{
    type: 'applyScenario', scenarioParameter: 'scenario', objectTypeApiNames: [item.apiName], linkTypes: [],
  }]);
  const source = await createScenario(client);
  const target = await createScenario(client);
  await source(rename).applyAction({ objectToDeleteParameter: await source(item).fetchOne('a'), label: 'merged' });
  await source(deleteItem).applyAction({ objectToDeleteParameter: await source(item).fetchOne('b') });
  await source(createItem).applyAction({ itemId: 'c', label: 'new', weight: 3 });
  await source(renameParent).applyAction({ parent: await source(parent).fetchOne('p'), label: 'must stay in source' });
  live.commit([{ type: 'modifyObject', objectType: item.apiName, primaryKey: 'a', values: { weight: 9 } }]);

  const foreign = await createScenario(createClient(server.url, other.rid, async () => token));
  await assert.rejects(client(mergeScenario).applyAction({ scenario: foreign, approved: true }),
    { statusCode: 404, errorName: 'OntologyScenarioNotFound' });
  const old = await OntologyScenarios.createScenario(platform, model.rid, {
    expireAfter: new Date(Date.now() + 60_000).toISOString(),
  }, { preview: true });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 61_000 });
  try {
    await assert.rejects(client(mergeScenario).applyAction({ scenario: withScenario(client, old.scenarioRid), approved: true }),
      { statusCode: 404, errorName: 'OntologyScenarioNotFound' });
  } finally {
    t.mock.timers.reset();
  }
  const originalVersion = live.version;
  const denied = await client(mergeScenario).applyAction({ scenario: source, approved: false }, { $validateOnly: true });
  assert.equal(denied.result, 'INVALID');
  await assert.rejects(client(mergeScenario).applyAction({ scenario: source, approved: false }), { name: 'ActionValidationError' });
  const preview = await client(mergeWithAudit).applyAction({ scenario: source, approved: true, auditId: 'audit' }, { $validateOnly: true });
  assert.equal(preview.result, 'VALID');
  assert.equal(live.version, originalVersion);
  assert.equal((await client(item).fetchOne('a')).label, 'baseline');
  assert.equal(live.get(parent.apiName, 'audit'), undefined);

  await target(mergeScenario).applyAction({ scenario: source, approved: true });
  assert.equal((await target(item).fetchOne('a')).label, 'merged');
  assert.equal((await target(parent).fetchOne('p')).label, 'outside scope');
  assert.equal((await client(item).fetchOne('a')).label, 'baseline');
  await assert.rejects(client(mergeWithAudit).applyAction({ scenario: source, approved: true, auditId: 'p' }),
    { errorName: 'ObjectAlreadyExists' });
  assert.equal(live.version, originalVersion);
  assert.equal((await client(item).fetchOne('a')).label, 'baseline');
  assert.ok(live.get(item.apiName, 'b'));
  assert.equal(live.get(item.apiName, 'c'), undefined);

  const applied = await client(mergeWithAudit).applyAction({ scenario: source, approved: true, auditId: 'audit' }, { $returnEdits: true });
  assert.equal(applied.type, 'edits');
  assert.equal(applied.deletedObjectsCount, 1);
  assert.equal(live.version, originalVersion + 1);
  assert.deepEqual(live.get(item.apiName, 'a'), { itemId: 'a', label: 'merged', weight: 9 });
  assert.equal(live.get(parent.apiName, 'p')?.label, 'outside scope');
  assert.deepEqual(live.get(parent.apiName, 'audit'), { parentId: 'audit' });
  assert.equal(live.get(item.apiName, 'b'), undefined);
  assert.equal(live.get(item.apiName, 'c')?.label, 'new');
  await client(mergeScenario).applyAction({ scenario: source, approved: true });
  assert.equal(live.version, originalVersion + 1);

  await server.close();
  server = await startOsdkServer(options);
  const restarted = createClient(server.url, model.rid, async () => token);
  assert.equal((await restarted(item).fetchOne('a')).weight, 9);
  assert.equal((await restarted(parent).fetchOne('audit')).$primaryKey, 'audit');
  assert.equal((await withScenario(restarted, target.getScenarioReference())(item).fetchOne('c')).label, 'new');
  assert.equal((await withScenario(restarted, source.getScenarioReference())(parent).fetchOne('p')).label, 'must stay in source');
});

test('Scenario merge batch detects overlapping edits against staged state and rolls back all requests', async (t) => {
  const model = modelForMerge();
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  store.replaceAll({ ProbeItem: [{ itemId: 'a', label: 'base' }, { itemId: 'b', label: 'unchanged' }] });
  const client = createClient(server.url, model.rid, async () => token);
  const first = await createScenario(client);
  const second = await createScenario(client);
  const independent = await createScenario(client);
  await first(rename).applyAction({ objectToDeleteParameter: await first(item).fetchOne('a'), label: 'first' });
  await second(rename).applyAction({ objectToDeleteParameter: await second(item).fetchOne('a'), label: 'second' });
  await independent(rename).applyAction({ objectToDeleteParameter: await independent(item).fetchOne('b'), label: 'separate' });
  const version = store.version;
  await assert.rejects(client(mergeScenario).applyAction([
    { scenario: first, approved: true }, { scenario: independent, approved: true }, { scenario: second, approved: true },
  ]), { statusCode: 409, errorName: 'OntologyScenarioMergeConflict' });
  assert.equal(store.version, version);
  assert.equal(store.get(item.apiName, 'a')?.label, 'base');
  assert.equal(store.get(item.apiName, 'b')?.label, 'unchanged');
  await client(mergeScenario).applyAction([{ scenario: first, approved: true }, { scenario: independent, approved: true }]);
  assert.equal(store.version, version + 1);
  assert.equal(store.get(item.apiName, 'a')?.label, 'first');
  assert.equal(store.get(item.apiName, 'b')?.label, 'separate');
  await second.EXPERIMENTAL_DO_NOT_USE_rebase();
  await client(mergeScenario).applyAction({ scenario: second, approved: true });
  assert.equal(store.get(item.apiName, 'a')?.label, 'second');

  const parallel = [await createScenario(client), await createScenario(client)];
  for (const [index, draft] of parallel.entries()) {
    const existing = await draft(item).fetchOne('a');
    await draft(rename).applyAction({ objectToDeleteParameter: existing, label: `parallel-${index}` });
  }
  const beforeConcurrent = store.version;
  const outcomes = await Promise.allSettled(parallel.map(draft =>
    client(mergeScenario).applyAction({ scenario: draft, approved: true })));
  assert.equal(outcomes.filter(outcome => outcome.status === 'fulfilled').length, 1);
  const rejected = outcomes.find(outcome => outcome.status === 'rejected');
  assert.equal(rejected?.reason.errorName, 'OntologyScenarioMergeConflict');
  assert.equal(store.version, beforeConcurrent + 1);
});

test('resident Scenario merge Actions remain validate-only', async (t) => {
  const model = modelForMerge();
  model.resident = { objectTypes: [item.apiName], actions: { [mergeScenario.apiName]: 'validate-only' } };
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false, profile: 'resident' });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  store.replaceAll({ ProbeItem: [{ itemId: 'a', label: 'base' }] });
  const client = createClient(server.url, model.rid, async () => token);
  const scenario = await createScenario(client);
  const params = { scenario, approved: true };
  const version = store.version;
  assert.equal((await client(mergeScenario).applyAction(params, { $validateOnly: true })).result, 'VALID');
  await assert.rejects(client(mergeScenario).applyAction(params), { errorName: 'ActionNotPermitted' });
  await assert.rejects(client(mergeScenario).applyAction([params]), { errorName: 'ActionNotPermitted' });
  assert.equal(store.version, version);
});

test('Scenario conflict pages bound candidates and remember edits after values are restored', async t => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'osdk-conflict-pages-'));
  const model = modelForScenario();
  const token = randomBytes(32).toString('base64url');
  const start = () => startOsdkServer({ models: [model], dataDir, seed: false, token });
  let server = await start();
  t.after(async () => {
    await server.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const live = server.stores.get(model.id)!;
  live.replaceAll({ ProbeItem: ['a', 'b', 'c'].map(itemId => ({ itemId, label: 'initial' })) });
  const client = () => createClient(server.url, model.rid, async () => token);
  const scenario = await createScenario(client());
  const rid = scenario.getScenarioReference();
  const change = (id: string, label: string) => ({ type: 'modifyObject' as const, objectType: 'ProbeItem',
    primaryKey: id, values: { label } });
  const platform = createPlatformClient(server.url, async () => token);
  const edit = (id: string, label: string) => Actions.apply(platform, model.rid, rename.apiName,
    { parameters: { objectToDeleteParameter: id, label } }, { scenarioRid: rid });
  for (const id of ['a', 'b', 'c']) await edit(id, 'draft');
  live.commit([change('a', 'not-committed')], { validateOnly: true });
  assert.throws(() => live.commit([change('a', 'rolled-back'), change('absent', 'error')]));
  live.commit([change('b', 'changed')]);
  const limit = { pageSize: 1 };
  const first = await scenario.EXPERIMENTAL_DO_NOT_USE_getConflictingObjects(item, limit);
  assert.deepEqual(first.data, []);
  assert.ok(first.nextPageToken);
  const next = { ...limit, pageToken: first.nextPageToken };
  const second = await scenario.EXPERIMENTAL_DO_NOT_USE_getConflictingObjects(item, next);
  const b = { $apiName: 'ProbeItem', $primaryKey: 'b' };
  assert.deepEqual(second.data, [b]);
  assert.ok(second.nextPageToken);
  const badToken = { statusCode: 400, errorName: 'InvalidPageToken' };
  await assert.rejects(scenario.getEditedObjects(item, next), badToken);
  const edited = await scenario.getEditedObjects(item, limit);
  assert.ok(edited.nextPageToken);
  live.commit([change('b', 'initial')]);
  await assert.rejects(scenario.EXPERIMENTAL_DO_NOT_USE_getConflictingObjects(item, next), badToken);
  const old = { ...limit, pageToken: edited.nextPageToken };
  assert.deepEqual((await scenario.getEditedObjects(item, old)).data, [b]);
  await edit('b', 'again');
  await assert.rejects(scenario.getEditedObjects(item, old), badToken);
  const hits = [];
  for await (const hit of scenario.EXPERIMENTAL_DO_NOT_USE_conflictingObjectsAsyncIter(item, limit)) hits.push(hit);
  assert.deepEqual(hits, [b]);

  live.snapshot();
  await server.close();
  server = await start();
  const restored = withScenario(client(), rid);
  assert.deepEqual((await restored.EXPERIMENTAL_DO_NOT_USE_getConflictingObjects(item)).data, [b]);
  const page = await restored.getEditedObjects(item, limit);
  assert.ok(page.nextPageToken);
  await restored.EXPERIMENTAL_DO_NOT_USE_rebase();
  await assert.rejects(restored.getEditedObjects(item, { ...limit, pageToken: page.nextPageToken }), badToken);
  assert.deepEqual((await restored.EXPERIMENTAL_DO_NOT_USE_getConflictingObjects(item)).data, []);
  assert.partialDeepStrictEqual(await restored(item).fetchOne('b'), { label: 'again' });
});
