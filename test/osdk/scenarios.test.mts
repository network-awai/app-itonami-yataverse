import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient, createPlatformClient, createScenario, withScenario } from '@osdk/client';
import { OntologyScenarios } from '@osdk/foundry.ontologies';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import WebSocket from 'ws';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import type { OntologyModel } from '../../src/osdk/model.mts';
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
