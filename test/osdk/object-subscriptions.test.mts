import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { on, once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PublishedSeries } from '../../src/osdk/time-series.mts';
import test from 'node:test';
import { createClient, createScenario } from '@osdk/client';
import { StoreError } from '../../src/osdk/store.mts';
import { subscriptionError, subscriptionFrames } from '../../src/osdk/subscription-wire.mts';
import { assertSubscriptionReplay } from '../foundry/subscription-replay.mts';
import { assertRidSubscription } from '../foundry/rid-subscription.mts';
import { assertLinkRefresh, childIds, largeParent } from '../foundry/link-refresh.mts';
import { assertObjectRefresh, objectIds } from '../foundry/object-refresh.mts';
import { watchLinks } from '../foundry/watch-links.mts';
import { branchClientArgs } from '../../src/osdk/branch-transport.mts';
import WebSocket from 'ws';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { deleteProbe } from './load.mts';

const item = { type: 'object', apiName: 'ProbeItem' } as const;
const createItem = { type: 'action', apiName: 'create-probe-item' } as const;

test('subscription diagnostics never disclose names from references or unrelated request fields', () => {
  const error = new StoreError(404, 'NOT_FOUND', 'ObjectTypeNotFound', { objectType: 'Hidden', other: 'private' });
  const expected = { type: 'error', errors: [{ error: 'ObjectTypeNotFound', args: [] }] };
  assert.deepEqual(subscriptionError(error), expected);
  assert.deepEqual(subscriptionError(error, { objectSet: { type: 'reference', reference: 'saved' } }), expected);
  assert.deepEqual(subscriptionError(error, { objectSet: { type: 'filter',
    objectSet: { type: 'base', objectType: 'Visible' }, where: { type: 'eq', field: 'label', value: 'Hidden' },
  } }), expected);
});

test('Object Set subscriptions retain IDs by scope and options and acknowledge removals', { timeout: 5000 }, async (t) => {
  const token = randomBytes(32).toString('base64url');
  const model = deleteProbe();
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  const client = createClient(server.url, model.rid, async () => token);
  const scenario = await createScenario(client);
  const socket = new WebSocket(`ws://127.0.0.1:${server.port}/api/v2/ontologySubscriptions/ontologies/${model.rid}/streamSubscriptions`, [`Bearer-${token}`]);
  t.after(() => socket.terminate());
  const messages = on(socket, 'message', { close: ['close'] });
  const receive = async () => JSON.parse(String((await messages.next()).value?.[0]));
  await once(socket, 'open');

  const subscribe = async (requests: object[]) => {
    const id = randomUUID();
    socket.send(JSON.stringify({ id, requests }));
    const response = await receive();
    assert.equal(response.type, 'subscribeResponses');
    assert.equal(response.id, id);
    assert.equal(response.responses.length, requests.length);
    assert.ok(response.responses.every(entry => entry.type === 'success'), JSON.stringify(response));
    return response.responses.map(entry => entry.id);
  };
  const closed = (id: string) => ({ type: 'subscriptionClosed', id, cause: { type: 'reason', reason: 'USER_CLOSED' } });
  const base = { objectSet: { type: 'base', objectType: item.apiName }, propertySet: ['label'] };
  const withRid = { ...base, objectLoadingResponseOptions: { shouldLoadObjectRids: true } };
  const inScenario = { ...base, scenarioRid: scenario.getScenarioReference() };
  const [plain, duplicate, rid, scoped] = await subscribe([base, base, withRid, inScenario]);
  assert.equal(new Set([plain, duplicate, rid, scoped]).size, 4);

  assert.deepEqual(await subscribe([withRid, {
    objectLoadingResponseOptions: { shouldLoadObjectRids: false },
    propertySet: ['label'],
    objectSet: { objectType: item.apiName, type: 'base' },
  }, inScenario]), [rid, plain, scoped]);
  assert.deepEqual(await subscribe([withRid, base, inScenario]), [rid, plain, scoped]);

  const added = (message) => {
    assert.equal(message.type, 'objectSetChanged');
    assert.equal(message.updates.length, 1);
    assert.equal(message.updates[0].state, 'ADDED_OR_UPDATED');
    return message.updates[0].object;
  };
  await client(createItem).applyAction({ itemId: 'live', label: 'Live' });
  const live = new Map([await receive(), await receive()].map(message => [message.id, added(message)]));
  assert.equal(live.get(plain)?.itemId, 'live');
  assert.equal(Object.hasOwn(live.get(plain)!, '__rid'), false);
  assert.equal(live.get(rid)?.itemId, 'live');
  assert.match(live.get(rid)?.__rid, /^ri\./);

  await scenario(createItem).applyAction({ itemId: 'scoped', label: 'Scenario' });
  const event = await receive();
  assert.equal(event.id, scoped);
  assert.equal(added(event).itemId, 'scoped');
  assert.deepEqual(await subscribe([]), []);
  assert.deepEqual([await receive(), await receive(), await receive()], [closed(rid), closed(plain), closed(scoped)]);
  const [reopened] = await subscribe([base]);
  assert.ok(![plain, duplicate, rid, scoped].includes(reopened));
});

test('official OSDK keeps independent identical subscriptions through an unsubscribe', { timeout: 5000 }, async (t) => {
  const token = randomBytes(32).toString('base64url');
  const model = deleteProbe();
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  const client = createClient(server.url, model.rid, async () => token);
  const events: string[] = [];
  const firstUpdate = Promise.withResolvers<void>();
  const secondUpdate = Promise.withResolvers<void>();
  const afterRemoval = Promise.withResolvers<void>();
  const firstReady = Promise.withResolvers<void>();
  const secondReady = Promise.withResolvers<void>();
  const unexpected: unknown[] = [];
  const first = client(item).subscribe({
    onSuccessfulSubscription: firstReady.resolve,
    onError: error => { unexpected.push(error); firstReady.reject(error); },
    onChange: ({ object, rid }) => {
      events.push(`first:${object.$primaryKey}:${!!rid}`);
      firstUpdate.resolve();
    },
  });
  t.after(() => first.unsubscribe());
  await firstReady.promise;
  const second = client(item).subscribe({
    onSuccessfulSubscription: secondReady.resolve,
    onError: error => { unexpected.push(error); secondReady.reject(error); },
    onChange: ({ object, rid }) => {
      events.push(`second:${object.$primaryKey}:${!!rid}`);
      if (object.$primaryKey === 'before') secondUpdate.resolve();
      if (object.$primaryKey === 'after') afterRemoval.resolve();
    },
  });
  t.after(() => second.unsubscribe());
  await secondReady.promise;
  await client(createItem).applyAction({ itemId: 'before', label: 'Before' });
  await Promise.all([firstUpdate.promise, secondUpdate.promise]);

  await first.unsubscribe();
  // A new acknowledgement on the same SDK socket follows the unsubscribe.
  const barrier = Promise.withResolvers<void>();
  const other = client(item).where({ itemId: 'never' }).subscribe({
    onSuccessfulSubscription: barrier.resolve, onError: barrier.reject,
  });
  t.after(() => other.unsubscribe());
  await barrier.promise;
  await client(createItem).applyAction({ itemId: 'after', label: 'After' });
  await afterRemoval.promise;
  assert.deepEqual(events.sort(), ['first:before:true', 'second:after:true', 'second:before:true']);
  assert.deepEqual(unexpected, []);
});

test('official OSDK subscription replay emits only committed changes after resubscribing', { timeout: 8000 }, async t => {
  const token = randomBytes(32).toString('base64url');
  const model = deleteProbe();
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  store.replaceAll({ ProbeItem: [{ itemId: 'common', label: 'retained' }, { itemId: 'old', label: 'old' }] });
  const client = createClient(server.url, model.rid, async () => token);
  await assertSubscriptionReplay(client, item, 'itemId', async (primaryKey, ...labels) => {
    store.commit(labels.map(label => ({
      type: 'modifyObject' as const, objectType: item.apiName, primaryKey, values: { label },
    })));
  });
});

const branch = 'ri.branch..branch.lab';
async function branchFixture() {
  const model = deleteProbe();
  const token = randomBytes(32).toString('base64url');
  const objectType = item.apiName;
  const server = await startOsdkServer({
    models: [model], token, seed: false, branches: { lab: {
      rid: branch,
      deletes: [{ objectType, primaryKey: 'a' }],
      modifies: [{ objectType, primaryKey: 'b', properties: { label: 'branch', parentId: 'q' } }],
    } },
  });
  const store = server.stores.get(model.id)!;
  store.replaceAll({
    ProbeParent: [{ parentId: 'p' }, { parentId: 'q' }],
    ProbeItem: ['a', 'b'].map(itemId => ({ itemId, parentId: 'p', label: itemId, weight: 1 })),
  });
  return { model, server, store, token };
}

test('official OSDK branch events reflect visible values and ignore masked edits', { timeout: 8000 }, async t => {
  const { server, model, token, store } = await branchFixture();
  t.after(() => server.close());
  const client = createClient(server.url, model.rid, async () => token, { UNSTABLE_DO_NOT_USE_BRANCH: branch });
  const ready = Promise.withResolvers<void>();
  const done = Promise.withResolvers<void>();
  const events: unknown[] = [];
  let active = false;
  const watch = client(item).subscribe({
    onSuccessfulSubscription() { active = true; ready.resolve(); },
    onChange({ state, object }) {
      events.push([state, object.$primaryKey, Reflect.get(object, 'label'), Reflect.get(object, 'parentId')]);
      if (state === 'REMOVED' && object.$primaryKey === 'c') done.resolve();
    },
    onError: error => (active ? done : ready).reject(error),
  });
  t.after(() => watch.unsubscribe());
  await ready.promise;
  const objectType = item.apiName;
  store.commit([{ type: 'deleteObject', objectType, primaryKey: 'a' }]);
  store.commit([{ type: 'modifyObject', objectType, primaryKey: 'b', values: { label: 'only main' } }]);
  store.commit([{ type: 'modifyObject', objectType, primaryKey: 'b', values: { weight: 2 } }]);
  store.commit([{ type: 'deleteObject', objectType, primaryKey: 'b' }]);
  store.commit([{ type: 'addObject', objectType, row: { itemId: 'c', parentId: 'p', label: 'new' } }]);
  store.commit([{ type: 'deleteObject', objectType, primaryKey: 'c' }]);
  await done.promise;
  assert.deepEqual(events, [
    ['ADDED_OR_UPDATED', 'b', 'branch', 'q'], ['REMOVED', 'b', undefined, undefined],
    ['ADDED_OR_UPDATED', 'c', 'new', 'p'], ['REMOVED', 'c', undefined, undefined],
  ]);
});

test('link delta uses UTF-8 byte length, names only changed links and respects backpressure', () => {
  const message = { type: 'updates', id: 'abc', updates: ['items', 'other', 'items'].map(linkType =>
    ({ state: 'REMOVED', linkType, selectedSide: { objectType: 'ProbeParent', primaryKey: { parentId: largeParent } },
      linkedSide: { objectType: 'ProbeItem', primaryKey: { itemId: 'a' } } })) };
  const full = JSON.stringify(message);
  const refresh = JSON.stringify({ type: 'refresh', id: message.id, linkTypes: ['items', 'other'] });
  const bytes = Buffer.byteLength(full);
  assert.ok(bytes > full.length);
  assert.deepEqual(subscriptionFrames(message, bytes, 0), [full]);
  assert.deepEqual(subscriptionFrames(message, bytes - 1, 0), [refresh]);
  assert.equal(subscriptionFrames(message, bytes, 1), undefined);
  assert.deepEqual(subscriptionFrames(message, refresh.length, 0), [refresh]);
  assert.equal(subscriptionFrames(message, refresh.length, 1), undefined);
  assert.equal(subscriptionFrames(message, refresh.length - 1, 0), undefined);
  assert.equal(subscriptionFrames({ ...message, type: 'objectSetChanged' }, bytes - 1, 0), undefined);
});

test('large object delta invalidates every affected type together within the byte budget', () => {
  const object = { __apiName: 'ProbeItem', __primaryKey: '荷'.repeat(100) };
  const id = 'abc';
  const message = { type: 'objectSetChanged', id, updates: [
    { type: 'object', state: 'REMOVED', object },
    { type: 'reference', objectType: 'Other', property: 'position' },
    { type: 'reference', objectType: object.__apiName, property: 'position' },
  ] };
  const full = JSON.stringify(message);
  const bytes = Buffer.byteLength(full);
  const refresh = [object.__apiName, 'Other'].map(objectType => JSON.stringify({ type: 'refreshObjectSet', id, objectType }));
  const total = Buffer.byteLength(refresh.join(''));
  assert.ok(bytes > full.length);
  assert.deepEqual(subscriptionFrames(message, bytes, 0), [full]);
  assert.equal(subscriptionFrames(message, bytes, 1), undefined);
  assert.deepEqual(subscriptionFrames(message, bytes - 1, 0), refresh);
  assert.deepEqual(subscriptionFrames(message, total, 0), refresh);
  assert.equal(subscriptionFrames(message, total, 1), undefined);
  assert.equal(subscriptionFrames(message, total - 1, 0), undefined);
  assert.equal(subscriptionFrames({ ...message, updates: [...message.updates, { type: 'object' }] }, total, 0), undefined);
});

test('large object delta refreshes only its own subscription and advances the baseline', { timeout: 10000 }, async t => {
  const { server, model, token, store } = await branchFixture();
  t.after(() => server.close());
  const rows = (prefix: string) => objectIds(prefix).map(itemId => ({ itemId, parentId: 'p', label: itemId, weight: 1 }));
  const before = rows('old');
  const after = rows('new');
  store.replaceAll({ ProbeParent: [{ parentId: 'p' }], ProbeItem: before });
  const socket = new WebSocket('ws://127.0.0.1:' + server.port +
    '/api/v2/ontologySubscriptions/ontologies/' + model.rid + '/streamSubscriptions', ['Bearer-' + token]);
  t.after(() => socket.terminate());
  const objectType = item.apiName;
  const remove = (primaryKey: string) => ({ type: 'deleteObject' as const, objectType, primaryKey });
  const client = createClient(server.url, model.rid, async () => token);
  await assertObjectRefresh(client, socket, async () => {
    store.commit([
      ...before.map(row => remove(row.itemId)),
      ...after.map(row => ({ type: 'addObject' as const, objectType, row })),
      { type: 'addObject', objectType: 'ProbeParent', row: { parentId: 'q', label: 'q' } },
    ]);
  }, async () => { store.commit([remove(after[0].itemId)]); });
});

test('large link delta refreshes only its own subscription and advances the baseline', { timeout: 8000 }, async t => {
  const { server, model, token, store } = await branchFixture();
  t.after(() => server.close());
  const rows = (prefix: string) => childIds(prefix).map(itemId => ({ itemId, parentId: largeParent, label: itemId, weight: 1 }));
  const before = rows('old');
  store.replaceAll({ ProbeParent: [{ parentId: largeParent }, { parentId: 'q' }], ProbeItem: before });
  const socket = new WebSocket('ws://127.0.0.1:' + server.port +
    '/api/v2/ontologySubscriptions/ontologies/' + model.rid + '/linkTypeSubscriptions', ['Bearer-' + token]);
  t.after(() => socket.terminate());
  const objectType = item.apiName;
  const remove = (primaryKey: string) => ({ type: 'deleteObject' as const, objectType, primaryKey });
  const client = createClient(server.url, model.rid, async () => token);
  await assertLinkRefresh(client, socket, async () => {
    store.commit([
      ...before.map(row => remove(row.itemId)),
      ...rows('new').map(row => ({ type: 'addObject' as const, objectType, row })),
      { type: 'addObject', objectType, row: { itemId: 'peer', parentId: 'q', label: 'peer', weight: 1 } },
    ]);
  }, async () => { store.commit([remove('new0')]); });
});

test('branchClientArgs isolates simultaneous official SDK link notifications', { timeout: 8000 }, async t => {
  const { server, model, token, store } = await branchFixture();
  t.after(() => server.close());
  const parent = { type: 'object', apiName: 'ProbeParent' } as const;
  function watch(selected: string | null) {
    const client = createClient(...branchClientArgs(server.url, model.rid, async () => token,
      { UNSTABLE_DO_NOT_USE_BRANCH: selected }));
    return watchLinks(client, parent, ['p', 'q'], 'items', 'REMOVED', 'c');
  }
  const main = watch(null);
  const lab = watch(branch);
  try {
    await Promise.all([main.ready, lab.ready]);
    const objectType = item.apiName;
    const remove = (primaryKey: string) => store.commit([{ type: 'deleteObject', objectType, primaryKey }]);
    remove('a');
    remove('b');
    store.commit([{ type: 'addObject', objectType, row: { itemId: 'c', parentId: 'p', label: 'c' } }]);
    remove('c');
    await Promise.all([main.done, lab.done]);
    const common = [['ADDED', 'p', 'c'], ['REMOVED', 'p', 'c']];
    assert.deepEqual(main.events, [['REMOVED', 'p', 'a'], ['REMOVED', 'p', 'b'], ...common]);
    assert.deepEqual(lab.events, [['REMOVED', 'q', 'b'], ...common]);
  } finally {
    await Promise.all([main.subscription.unsubscribe(), lab.subscription.unsubscribe()]);
  }
});

test('official link listener receives subscription errors with args', { timeout: 5000 }, async t => {
  const { server, model, token } = await branchFixture();
  t.after(() => server.close());
  const client = createClient(...branchClientArgs(server.url, model.rid, async () => token,
    { UNSTABLE_DO_NOT_USE_BRANCH: branch }));
  const invalid = watchLinks(client, { type: 'object', apiName: 'ProbeParent' }, ['p'], 'missing', 'ADDED', 'c');
  try {
    await assert.rejects(invalid.ready, (error: unknown) => {
      assert.deepEqual(error, [{ error: 'LinkTypeNotFound', args: [] }]);
      return true;
    });
  } finally {
    await invalid.subscription.unsubscribe();
  }
});

test('branch-bound sockets reject conflicting paths, frames and unknown branches', { timeout: 5000 }, async t => {
  const { server, model, token } = await branchFixture();
  t.after(() => server.close());
  const url = (name: string) => 'ws://127.0.0.1:' + server.port + '/branches/' + name
    + '/api/v2/ontologySubscriptions/ontologies/' + model.rid + '/linkTypeSubscriptions';
  for (const [suffix, credential, code] of [['?branch=main', token, 400], ['', 'invalid', 401]] as const) {
    const socket = new WebSocket(url(branch) + suffix, ['Bearer-' + credential]);
    t.after(() => socket.terminate());
    await assert.rejects(once(socket, 'open'), new RegExp('Unexpected server response: ' + code));
  }
  for (const selected of [branch, 'absent']) {
    const socket = new WebSocket(url(selected), ['Bearer-' + token]);
    t.after(() => socket.terminate());
    await once(socket, 'open');
    const frame = { linkTypes: ['items'], selectedObjects: [{ objectType: 'ProbeParent', primaryKey: { parentId: 'p' } }] };
    const reply = once(socket, 'message');
    socket.send(JSON.stringify({ id: 'probe', requests: [{ ...frame, branch: 'main' }, frame] }));
    const [bad, result] = JSON.parse(String((await reply)[0])).responses;
    assert.equal(bad.errors[0].error, 'InvalidScenarioSubscription');
    if (selected === branch) assert.equal(result.type, 'success');
    else assert.equal(result.errors[0].error, 'OntologyBranchNotFound');
  }
});

for (const stream of ['streamSubscriptions', 'linkTypeSubscriptions']) {
  test(stream + ' keeps branch and main IDs separate across reorder, updates and unsubscribe', { timeout: 8000 }, async t => {
    const { server, model, token, store } = await branchFixture();
    t.after(() => server.close());
    const links = stream === 'linkTypeSubscriptions';
    const url = 'ws://127.0.0.1:' + server.port + '/api/v2/ontologySubscriptions/ontologies/' + model.rid + '/' + stream;
    const socket = new WebSocket(url, ['Bearer-' + token]);
    t.after(() => socket.terminate());
    const messages = on(socket, 'message', { close: ['close'] });
    const receive = async () => JSON.parse(String((await messages.next()).value?.[0]));
    await once(socket, 'open');
    const send = async (requests: object[]) => {
      const id = randomUUID();
      socket.send(JSON.stringify({ id, requests }));
      const response = await receive();
      assert.equal(response.id, id);
      assert.equal(response.type, 'subscribeResponses');
      return response.responses;
    };
    const main = links
      ? { selectedObjects: ['p', 'q'].map(parentId => ({ objectType: 'ProbeParent', primaryKey: { parentId } })), linkTypes: ['items'] }
      : { objectSet: { type: 'base', objectType: item.apiName } };
    const lab = { ...main, branch };
    const scenario = await createScenario(createClient(server.url, model.rid, async () => token));
    const [absent, invalid, mismatch] = await send([
      { ...main, branch: 'absent' }, { ...main, branch: '' }, { ...lab, scenarioRid: scenario.getScenarioReference() },
    ]);
    assert.deepEqual([absent, invalid, mismatch].map(r => r.errors[0].error),
      ['OntologyBranchNotFound', 'InvalidScenarioSubscription', 'ScenarioBranchMismatch']);
    const [first, second] = await send([main, lab]);
    assert.equal(first.type, 'success');
    assert.equal(second.type, 'success');
    assert.notEqual(first.id, second.id);
    assert.deepEqual(await send([lab, main]), [second, first]);
    const remove = (primaryKey: string) => store.commit([{ type: 'deleteObject', objectType: item.apiName, primaryKey }]);
    const removed = async (id: string, key: string, source: string) => {
      const event = await receive();
      assert.equal(event.id, id);
      assert.equal(event.updates.length, 1);
      const [update] = event.updates;
      assert.equal(update.state, 'REMOVED');
      if (links) {
        assert.equal(update.selectedSide.primaryKey.parentId, source);
        assert.equal(update.linkedSide.primaryKey.itemId, key);
      } else assert.equal(update.object.__primaryKey, key);
    };
    remove('a');
    await removed(first.id, 'a', 'p');
    remove('b');
    await removed(second.id, 'b', 'q');
    await removed(first.id, 'b', 'p');
    assert.deepEqual(await send([lab]), [second]);
    const closed = (id: string) => ({ type: 'subscriptionClosed', id, cause: { type: 'reason', reason: 'USER_CLOSED' } });
    assert.deepEqual(await receive(), closed(first.id));
    assert.deepEqual(await send([]), []);
    assert.deepEqual(await receive(), closed(second.id));
  });
}

test('geotime references persist and emit the latest point separately from ordinary edits', { timeout: 8000 }, async t => {
  const token = randomBytes(32).toString('base64url');
  const model = deleteProbe();
  const objectType = item.apiName;
  model.objectTypes[objectType].properties.track = { dataType: { type: 'geotimeSeriesReference' }, displayName: 'Track' };
  const dataDir = mkdtempSync(join(tmpdir(), 'osdk-geo-'));
  const integrationRid = 'ri.geotime.main.integration.station';
  const reference = (id: string) => ({ geotimeSeriesId: id, geotimeSeriesIntegrationRid: integrationRid });
  model.objectTypes[objectType].properties.temp = { dataType: { type: 'numericTimeseries' }, displayName: 'Temp' };
  const point = { time: '2026-10-01T00:00:00.123456789Z', value: { type: 'Point' as const, coordinates: [139.7, 35.6, 9] } };
  const catalog = new Map<string, PublishedSeries>([
    ['temperature', { id: 'temperature', kind: 'numeric', points: [{ time: point.time, value: 4 }] }],
    ['empty', { id: 'empty', integrationRid, kind: 'geo', points: [] }],
    ['full', { id: 'full', integrationRid, kind: 'geo', points: [point] }],
  ]);
  const options = {
    models: [model], token, seed: false, dataDir, timeSeriesByModel: new Map([[model.id, catalog]]),
    branches: { empty: { modifies: [{ objectType, primaryKey: 'a', properties: { track: reference('empty') } }] } },
  };
  let server = await startOsdkServer(options);
  t.after(async () => {
    await server.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const store = server.stores.get(model.id)!;
  const initial = reference('empty');
  store.replaceAll({ ProbeItem: [{ itemId: 'a', label: 'ordinary', track: initial, temp: 'temperature' }] });
  initial.geotimeSeriesId = 'mutated';
  const primaryKey = 'a';
  for (const bad of [{}, { ...reference('empty'), extra: 1 }, reference(' '), reference('x\n'),
      { ...reference('empty'), geotimeSeriesIntegrationRid: 42 }]) {
    assert.throws(() => store.commit([{ type: 'modifyObject', objectType, primaryKey, values: { track: bad } }]),
      { errorName: 'InvalidPropertyValue' });
  }
  assert.deepEqual(store.get(objectType, primaryKey)?.track, reference('empty'));
  const ready = Promise.withResolvers<void>();
  const changed = Promise.withResolvers<void>();
  const edited = Promise.withResolvers<void>();
  const events: unknown[] = [];
  const client = createClient(server.url, model.rid, async () => token);
  const watch = client(item).subscribe({
    onSuccessfulSubscription: ready.resolve,
    onChange({ state, object }) {
      const track = Reflect.get(object, 'track');
      events.push([state, object.$primaryKey, track?.lastFetchedValue, Reflect.get(object, 'label')]);
      if (track) changed.resolve();
      else edited.resolve();
    },
    onError: ready.reject,
  });
  try {
    await ready.promise;
    store.commit([{ type: 'modifyObject', objectType, primaryKey, values: { track: reference('full') } }]);
    await changed.promise;
    store.commit([{ type: 'modifyObject', objectType, primaryKey, values: { label: 'updated' } }]);
    await edited.promise;
    assert.deepEqual(events, [
      ['ADDED_OR_UPDATED', 'a', point, undefined],
      ['ADDED_OR_UPDATED', 'a', undefined, 'updated'],
    ]);
  } finally {
    await watch.unsubscribe();
  }
  await server.close();
  server = await startOsdkServer(options);
  const restored = server.stores.get(model.id)!;
  assert.deepEqual(restored.get(objectType, primaryKey)?.track, reference('full'));
  const again = createClient(server.url, model.rid, async () => token);
  const station = await again(item).fetchOne('a');
  const track = Reflect.get(station, 'track');
  assert.deepEqual(await track.getLatestValue(), point);
  assert.deepEqual(await track.getAllValues(), [point]);
  const temp = Reflect.get(station, 'temp');
  assert.deepEqual(await temp.getFirstPoint(), { time: point.time, value: 4 });
  assert.deepEqual(await temp.getLastPoint(), { time: point.time, value: 4 });
  assert.deepEqual(await temp.getAllPoints(), [{ time: point.time, value: 4 }]);
  const scoped = createClient(server.url, model.rid, async () => token, { UNSTABLE_DO_NOT_USE_BRANCH: 'empty' });
  assert.equal(await Reflect.get(await scoped(item).fetchOne('a'), 'track').getLatestValue(), undefined);
  const root = server.url + 'api/v2/ontologies/' + model.rid + '/objects/ProbeItem/a/timeseries/';
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  const post = (suffix: string, body = '{}') => fetch(root + suffix, { method: 'POST', headers, body });
  assert.equal((await fetch(root + 'track/latestValue')).status, 401);
  assert.equal((await post('track/streamValues?format=ARROW')).status, 400);
  assert.equal((await post('temp/streamPoints?format=CSV')).status, 400);
  assert.equal((await post('temp/streamPoints', ' '.repeat(4097))).status, 400);
  const arrow = await post('temp/streamPoints?format=ARROW');
  assert.equal(arrow.status, 200);
  assert.match(arrow.headers.get('content-type')!, /arrow/);
  assert.ok((await arrow.arrayBuffer()).byteLength > 0);
  const active = Promise.withResolvers<void>();
  const reload = Promise.withResolvers<void>();
  const removed = Promise.withResolvers<void>();
  const after: unknown[] = [];
  const observer = again(item).subscribe({
    onSuccessfulSubscription: active.resolve,
    onOutOfDate() { after.push('refresh'); reload.resolve(); },
    onChange({ state, object }) { after.push([state, object.$primaryKey]); removed.resolve(); },
    onError: active.reject,
  });
  try {
    await active.promise;
    restored.commit([{ type: 'modifyObject', objectType, primaryKey, values: { track: null } }]);
    await reload.promise;
    assert.equal(Object.hasOwn(restored.get(objectType, primaryKey)!, 'track'), false);
    restored.commit([{ type: 'deleteObject', objectType, primaryKey }]);
    await removed.promise;
    assert.deepEqual(after, ['refresh', ['REMOVED', 'a']]);
  } finally {
    await observer.unsubscribe();
  }
});

test('RID-only reference subscription projects identity across entry, edit and exit', { timeout: 8000 }, async t => {
  const token = randomBytes(32).toString('base64url');
  const model = deleteProbe();
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  store.replaceAll({ ProbeItem: [{ itemId: 'common', label: 'initial' }] });
  const client = createClient(server.url, model.rid, async () => token);
  await assertRidSubscription(client, server.url, model.rid, token, item, async label => {
    store.commit([{ type: 'modifyObject', objectType: item.apiName, primaryKey: 'common', values: { label } }]);
  });
});

const capacityError = { error: 'SUBSCRIPTION_MEMORY_LIMIT_EXCEEDED', args: [] };

for (const stream of ['streamSubscriptions', 'linkTypeSubscriptions']) {
  test(stream + ' isolates subscription memory overflow and permits recovery', { timeout: 10000 }, async t => {
    const { server, model, token, store } = await branchFixture();
    t.after(() => server.close());
    const url = 'ws://127.0.0.1:' + server.port + '/api/v2/ontologySubscriptions/ontologies/' + model.rid + '/' + stream;
    const socket = new WebSocket(url, ['Bearer-' + token]);
    t.after(() => socket.terminate());
    const messages = on(socket, 'message', { close: ['close'] });
    const receive = async () => JSON.parse(String((await messages.next()).value?.[0]));
    await once(socket, 'open');
    const request = (parentId: string) => stream === 'linkTypeSubscriptions'
      ? { selectedObjects: [{ objectType: 'ProbeParent', primaryKey: { parentId } }], linkTypes: ['items'] }
      : { objectSet: { type: 'filter', objectSet: { type: 'base', objectType: item.apiName },
        where: { type: 'eq', field: 'parentId', value: parentId } } };
    const subscribe = async (...parents: string[]) => {
      const id = randomUUID();
      socket.send(JSON.stringify({ id, requests: parents.map(request) }));
      const response = await receive();
      assert.equal(response.type, 'subscribeResponses');
      assert.equal(response.id, id);
      return response.responses;
    };
    const [first, second, peer] = await subscribe('p', 'p', 'q');
    for (const response of [first, second, peer]) assert.equal(response.type, 'success');
    assert.notEqual(first.id, second.id);
    const objectType = item.apiName;
    // The UTF-8 bytes cross the budget even though the character count fits.
    const keys = Array.from({ length: 600 }, (_, index) => '界'.repeat(640) + index);
    store.commit([
      ...keys.map(itemId => ({ type: 'addObject' as const, objectType, row: { itemId, parentId: 'p' } })),
      { type: 'addObject', objectType, row: { itemId: 'ok', parentId: 'q' } },
    ]);
    for (const { id } of [first, second]) {
      const closed = await receive();
      assert.equal(closed.type, 'subscriptionClosed');
      assert.deepEqual(closed, { type: 'subscriptionClosed', id, cause: { type: 'error', ...capacityError } });
    }
    const change = await receive();
    assert.equal(change.type, stream === 'linkTypeSubscriptions' ? 'updates' : 'objectSetChanged');
    assert.equal(change.id, peer.id);
    assert.equal(change.updates.length, 1);
    assert.deepEqual(await subscribe('p', 'q'), [{ type: 'error', errors: [capacityError] }, peer]);
    store.commit(keys.map(primaryKey => ({ type: 'deleteObject' as const, objectType, primaryKey })));
    const [resumed, retained] = await subscribe('p', 'q');
    assert.deepEqual(retained, peer);
    assert.equal(resumed.type, 'success');
    assert.ok(![first.id, second.id, peer.id].includes(resumed.id));
  });
}

test('stock OSDK receives a terminal subscription memory error after activation', { timeout: 8000 }, async t => {
  const { server, model, token, store } = await branchFixture();
  t.after(() => server.close());
  const sdk = await import('osdk-client-2105');
  const client = sdk.createClient(server.url, model.rid, async () => token);
  const ready = Promise.withResolvers<void>();
  const event = Promise.withResolvers<unknown>();
  const watch = client(item).subscribe({
    onSuccessfulSubscription: ready.resolve,
    onChange: () => event.resolve('update'),
    onOutOfDate: () => event.resolve('outOfDate'),
    onError: error => { ready.reject(error); event.resolve(error); },
  });
  try {
    await ready.promise;
    store.commit([{ type: 'modifyObject', objectType: item.apiName, primaryKey: 'a', values: { label: '界'.repeat(370000) } }]);
    assert.deepEqual(await event.promise, { subscriptionClosed: true, error: { type: 'error', ...capacityError } });
  } finally {
    await watch.unsubscribe();
  }
});

test('subscription memory accepts 10000 members and rejects 10001 even with small keys', { timeout: 10000 }, async t => {
  const { server, model, token, store } = await branchFixture();
  t.after(() => server.close());
  const objectType = item.apiName;
  store.replaceAll({ ProbeItem: Array.from({ length: 10_000 }, (_, index) => ({ itemId: String(index) })) });
  const url = 'ws://127.0.0.1:' + server.port + '/api/v2/ontologySubscriptions/ontologies/' + model.rid + '/streamSubscriptions';
  const socket = new WebSocket(url, ['Bearer-' + token]);
  t.after(() => socket.terminate());
  const messages = on(socket, 'message', { close: ['close'] });
  const receive = async () => JSON.parse(String((await messages.next()).value?.[0]));
  await once(socket, 'open');
  const send = () => socket.send(JSON.stringify({
    id: randomUUID(), requests: [{ objectSet: { type: 'base', objectType }, propertySet: [] }],
  }));
  send();
  const [accepted] = (await receive()).responses;
  assert.equal(accepted.type, 'success');
  store.commit([{ type: 'addObject', objectType, row: { itemId: 'next' } }]);
  assert.deepEqual(await receive(), { type: 'subscriptionClosed', id: accepted.id, cause: { type: 'error', ...capacityError } });
  send();
  assert.deepEqual((await receive()).responses, [{ type: 'error', errors: [capacityError] }]);
});

test('explicit empty property sets keep typed identifiers across reorder, edit and removal', { timeout: 5000 }, async t => {
  const token = randomBytes(32).toString('base64url');
  const model = deleteProbe();
  const objectType = item.apiName;
  const interfaceType = 'ops.test.Item';
  model.objectTypes[objectType].titleProperty = 'label';
  const server = await startOsdkServer({
    models: [model], token, seed: false, interfaces: [{
      id: interfaceType, implementingTypes: [objectType], properties: { name: 'string', quantity: 'integer' },
      propertyMapping: { ProbeItem: { name: 'label', quantity: 'weight' } },
    }],
  });
  t.after(() => server.close());
  const socket = new WebSocket(`ws://127.0.0.1:${server.port}/api/v2/ontologySubscriptions/ontologies/${model.rid}/streamSubscriptions`, [`Bearer-${token}`]);
  t.after(() => socket.terminate());
  const messages = on(socket, 'message', { close: ['close'] });
  const receive = async () => JSON.parse(String((await messages.next()).value?.[0]));
  await once(socket, 'open');
  const base = { type: 'base', objectType };
  const iface = { type: 'interfaceBase', interfaceType };
  const requests = [base, iface].flatMap(objectSet => [
    { objectSet }, { objectSet, propertySet: [] },
    { objectSet, propertySet: [], referenceSet: [], objectLoadingResponseOptions: { shouldLoadObjectRids: true } },
  ]);
  socket.send(JSON.stringify({ id: 'open', requests: [...requests, { objectSet: base, propertySet: null }] }));
  const { responses } = await receive();
  assert.deepEqual(responses.pop(), { type: 'error', errors: [{ error: 'InvalidPropertySet', args: [] }] });
  const ids: string[] = responses.map((entry: { id: string }) => entry.id);
  assert.equal(new Set(ids).size, requests.length);
  socket.send(JSON.stringify({ id: 'reversed', requests: [...requests].reverse() }));
  assert.deepEqual((await receive()).responses, [...responses].reverse());

  const store = server.stores.get(model.id)!;
  const primaryKey = 'a';
  const identity = { __apiName: objectType, __primaryKey: primaryKey, itemId: primaryKey };
  const check = async (weight?: number) => {
    const seen = new Set<number>();
    for (const _ of ids) {
      const frame = await receive();
      const index = ids.indexOf(frame.id);
      assert.ok(index >= 0 && !seen.has(index));
      seen.add(index);
      assert.equal(frame.updates.length, 1);
      const { state, object } = frame.updates[0];
      assert.equal(state, weight === undefined ? 'REMOVED' : 'ADDED_OR_UPDATED');
      if (index % 3 === 2) {
        assert.equal(typeof object.__rid, 'string');
        assert.deepEqual(object, { ...identity, __rid: object.__rid });
      } else if (weight === undefined || index % 3 === 1) {
        assert.deepEqual(object, identity);
      } else {
        assert.deepEqual(object, { ...identity, __title: 'Title', label: 'Title', weight });
      }
    }
  };
  store.commit([{ type: 'addObject', objectType, row: { itemId: primaryKey, label: 'Title', weight: 1 } }]);
  await check(1);
  store.commit([{ type: 'modifyObject', objectType, primaryKey, values: { weight: 2 } }]);
  await check(2);
  store.commit([{ type: 'deleteObject', objectType, primaryKey }]);
  await check();
});
