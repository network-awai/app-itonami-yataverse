import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { on, once } from 'node:events';
import test from 'node:test';
import { createClient, createScenario } from '@osdk/client';
import WebSocket from 'ws';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { deleteProbe } from './load.mts';

const item = { type: 'object', apiName: 'ProbeItem' } as const;
const createItem = { type: 'action', apiName: 'create-probe-item' } as const;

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
    assert.deepEqual([absent, invalid, mismatch].map(r => r.errors[0].errorName),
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
