import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once, EventEmitter } from 'node:events';
import test, { type TestContext } from 'node:test';
import type { ObjectTypeDefinition } from '@osdk/api';
import { createClient, type Client } from '@osdk/client';
import { linkSubscriptions } from '../../src/osdk/link-client.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { deleteProbe } from './load.mts';

const parent: ObjectTypeDefinition = { type: 'object', apiName: 'ProbeParent' };

async function fixture(t: TestContext) {
  const token = randomBytes(32).toString('base64url');
  const model = deleteProbe();
  let opened = 0;
  const server = await startOsdkServer({ models: [model], token, seed: false,
    log(entry) { if (entry.method === 'WS' && entry.status === 101) opened++; },
  });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  store.replaceAll({ ProbeParent: [{ parentId: 'p' }, { parentId: 'q' }], ProbeItem: [] });
  const connect = (auth = async () => token) => createClient(server.url, model.rid, auth);
  function add(itemId: string, parentId: string) {
    store.commit([{ type: 'addObject', objectType: 'ProbeItem', row: { itemId, parentId, label: itemId, weight: 1 } }]);
  }
  return { connect, add, token, connections: () => opened };
}

function listen(t: TestContext, client: Client, id: string, link = 'items') {
  const events: unknown[] = [];
  const emitter = new EventEmitter();
  const record = (...entry: unknown[]) => { events.push(entry); emitter.emit('event'); };
  const handle = linkSubscriptions(client).subscribeToLinks(parent, {
    objects: [id], links: [link], listener: {
      onSuccessfulSubscription() { record('ready'); },
      onChange({ state, target }) { record(state, target.$primaryKey); },
      onError({ error, subscriptionClosed }) { record('error', error, subscriptionClosed); },
    },
  });
  t.after(() => handle.unsubscribe());
  return { events, handle, async wait(count: number) {
    while (events.length < count) await once(emitter, 'event');
  } };
}

test('simultaneous link starts share a socket and an unsubscribe leaves its peer live', { timeout: 8000 }, async t => {
  const { connect, add, connections } = await fixture(t);
  const client = connect();
  const first = listen(t, client, 'p');
  const other = listen(t, client, 'q');
  await Promise.all([first.wait(1), other.wait(1)]);
  add('a', 'p');
  add('b', 'q');
  await Promise.all([first.wait(2), other.wait(2)]);
  await first.handle.unsubscribe();
  add('c', 'p');
  add('d', 'q');
  await other.wait(3);
  assert.equal(connections(), 1);
  assert.deepEqual(first.events, [['ready'], ['ADDED', 'a']]);
  assert.deepEqual(other.events, [['ready'], ['ADDED', 'b'], ['ADDED', 'd']]);
});

test('a terminal registration error releases the next link listener', { timeout: 8000 }, async t => {
  const { connect, add, connections } = await fixture(t);
  const client = connect();
  const bad = listen(t, client, 'p', 'missing');
  const good = listen(t, client, 'q');
  await good.wait(1);
  assert.deepEqual(bad.events, [['error', [{ error: 'LinkTypeNotFound', args: [] }], true]]);
  add('b', 'q');
  await good.wait(2);
  assert.deepEqual(good.events, [['ready'], ['ADDED', 'b']]);
  assert.equal(connections(), 1);
});

test('cancelling queued and opening listeners keeps other clients independent', { timeout: 8000 }, async t => {
  const { connect, add, token, connections } = await fixture(t);
  const gate = new EventEmitter();
  const entered = once(gate, 'opening');
  const release = once(gate, 'proceed');
  let calls = 0;
  const client = connect(async () => {
    // The metadata request uses the first token. Hold the WebSocket token.
    if (++calls === 2) { gate.emit('opening'); await release; }
    return token;
  });
  const opening = listen(t, client, 'p');
  const skipped = listen(t, client, 'p', 'missing');
  const live = listen(t, client, 'q');
  await entered;
  const closing = opening.handle.unsubscribe();
  try {
    await skipped.handle.unsubscribe();
    assert.equal(closing, opening.handle.unsubscribe());
    const independent = listen(t, connect(), 'p');
    await independent.wait(1);
    assert.deepEqual(independent.events, [['ready']]);
    assert.equal(connections(), 1);
    assert.deepEqual(live.events, []);
  } finally {
    gate.emit('proceed');
  }
  await closing;
  await live.wait(1);
  add('a', 'p');
  add('b', 'q');
  await live.wait(2);
  assert.deepEqual(opening.events, []);
  assert.deepEqual(skipped.events, []);
  assert.deepEqual(live.events, [['ready'], ['ADDED', 'b']]);
  assert.equal(connections(), 2);
});

test('a rejected WebSocket token is reported and the next subscription can authenticate', { timeout: 8000 }, async t => {
  const { connect, add, token, connections } = await fixture(t);
  const denied = new Error('No token for the first WebSocket');
  let calls = 0;
  const client = connect(async () => {
    if (++calls === 2) throw denied;
    return token;
  });
  const first = listen(t, client, 'p');
  const retry = listen(t, client, 'q');
  await retry.wait(1);
  assert.deepEqual(first.events, [['error', denied, true]]);
  assert.equal(connections(), 1);
  add('a', 'q');
  await retry.wait(2);
  assert.deepEqual(retry.events, [['ready'], ['ADDED', 'a']]);
});

test('a cancelled registration never reaches the SDK and empty inputs do not block the client', { timeout: 8000 }, async t => {
  const { connect, token, connections } = await fixture(t);
  let calls = 0;
  const client = connect(async () => { calls++; return token; });
  const { subscribeToLinks } = linkSubscriptions(client);
  assert.throws(() => subscribeToLinks(parent, { objects: [], links: ['items'], listener: {} }), TypeError);
  assert.throws(() => subscribeToLinks(parent, { objects: ['p'], links: [], listener: {} }), TypeError);
  const cancelled = listen(t, client, 'p');
  await cancelled.handle.unsubscribe();
  assert.equal(calls, 0);
  const other = listen(t, client, 'q');
  await other.wait(1);
  assert.deepEqual(other.events, [['ready']]);
  assert.deepEqual(cancelled.events, []);
  assert.equal(connections(), 1);
});
