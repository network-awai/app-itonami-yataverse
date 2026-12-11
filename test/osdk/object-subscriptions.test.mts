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
