import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once, EventEmitter } from 'node:events';
import { setImmediate } from 'node:timers/promises';
import test, { type TestContext } from 'node:test';
import { createObjectClient } from '../../src/osdk/object-client.mts';
import { branchClientArgs } from '../../src/osdk/branch-transport.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { watchItem } from '../foundry/object-client.mts';
import { deleteProbe } from './load.mts';

async function fixture(t: TestContext, port?: number) {
  const model = deleteProbe();
  const token = randomBytes(32).toString('base64url');
  let accepted = 0;
  const server = await startOsdkServer({ models: [model], token, seed: false, port,
    branches: { lab: { deletes: [{ objectType: 'ProbeItem', primaryKey: 'a' }] } },
    log(entry) { if (entry.method === 'WS' && entry.status === 101) accepted++; },
  });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  store.replaceAll({ ProbeParent: [{ parentId: 'p' }], ProbeItem: [] });
  const connect = (auth = async () => token) => createObjectClient(server.url, model.rid, auth);
  const add = (...keys: string[]) => store.commit(keys.map(itemId => ({
    type: 'addObject' as const, objectType: 'ProbeItem', row: { itemId, label: itemId, parentId: 'p', weight: 1 },
  })));
  return { server, model, token, connect, add, accepted: () => accepted };
}

test('same-type object subscriptions start together and keep separate filters', { timeout: 8000 }, async t => {
  const { connect, add, accepted, token } = await fixture(t);
  let calls = 0;
  const client = connect(async () => { calls++; return token; });
  const keys = Array.from({ length: 16 }, (_, i) => 'key' + i);
  const watchers = keys.map(id => watchItem(t, client, id));
  for (const w of watchers) assert.deepEqual(await w.wait(1), [['ready']]);
  assert.equal(accepted(), 1);
  assert.equal(calls, 2); // one metadata fetch and one WebSocket
  add(...keys);
  for (const [i, w] of watchers.entries()) {
    assert.deepEqual(await w.wait(2), [['ready'], ['ADDED_OR_UPDATED', keys[i]]]);
  }
});

test('cancelling during object authentication leaves a peer and another client independent', { timeout: 8000 }, async t => {
  const { connect, add, token, accepted } = await fixture(t);
  const gate = new EventEmitter();
  const entered = once(gate, 'opening');
  const release = once(gate, 'proceed');
  let calls = 0;
  const client = connect(async () => {
    if (++calls === 2) { gate.emit('opening'); await release; }
    return token;
  });
  const cancel = watchItem(t, client, 'a');
  const peer = watchItem(t, client, 'b');
  await entered;
  const other = watchItem(t, connect(), 'a');
  try {
    await cancel.subscription.unsubscribe();
    assert.deepEqual(await other.wait(1), [['ready']]);
    assert.deepEqual(peer.log, []);
    assert.equal(accepted(), 1);
  } finally { gate.emit('proceed'); }
  assert.deepEqual(await peer.wait(1), [['ready']]);
  add('a', 'b');
  assert.deepEqual(await peer.wait(2), [['ready'], ['ADDED_OR_UPDATED', 'b']]);
  assert.deepEqual(await other.wait(2), [['ready'], ['ADDED_OR_UPDATED', 'a']]);
  assert.deepEqual(cancel.log, []);
  assert.equal(accepted(), 2);
});

test('object clients keep branch and main updates separate', { timeout: 8000 }, async t => {
  const { server, connect, add, token, model } = await fixture(t);
  const lab = createObjectClient(...branchClientArgs(server.url, Promise.resolve(model.rid), async () => token,
    { UNSTABLE_DO_NOT_USE_BRANCH: 'lab' }));
  const hidden = watchItem(t, lab, 'a');
  const visible = watchItem(t, lab, 'b');
  const main = watchItem(t, connect(), 'a');
  for (const watcher of [hidden, visible, main]) assert.deepEqual(await watcher.wait(1), [['ready']]);
  add('a', 'b');
  assert.deepEqual(await visible.wait(2), [['ready'], ['ADDED_OR_UPDATED', 'b']]);
  assert.deepEqual(await main.wait(2), [['ready'], ['ADDED_OR_UPDATED', 'a']]);
  assert.deepEqual(hidden.log, [['ready']]);
});

const failure = [['error', [{ error: 'SubscriptionConnectionFailed', args: [] }], true]];

for (const fault of ['token', 'upgrade']) {
  test('object ' + fault + ' failure closes pending subscriptions and permits retry', { timeout: 8000 }, async t => {
    const { connect, add, token, accepted } = await fixture(t);
    let calls = 0;
    const client = connect(async () => {
      if (++calls === 2) {
        if (fault === 'token') throw new Error('private provider details');
        return 'denied';
      }
      return token;
    });
    const a = watchItem(t, client, 'a');
    const b = watchItem(t, client, 'b');
    assert.deepEqual(await a.wait(1), failure);
    assert.deepEqual(await b.wait(1), failure);
    assert.equal(accepted(), 0);
    const retry = watchItem(t, client, 'a');
    assert.deepEqual(await retry.wait(1), [['ready']]);
    add('a');
    assert.deepEqual(await retry.wait(2), [['ready'], ['ADDED_OR_UPDATED', 'a']]);
    assert.equal(accepted(), 1);
    assert.deepEqual(a.log, failure);
    assert.deepEqual(b.log, failure);
  });
}

test('object reconnect obtains a new token and refreshes the surviving subscription', { timeout: 10000 }, async t => {
  const first = await fixture(t);
  let credential = first.token;
  const client = first.connect(async () => credential);
  const a = watchItem(t, client, 'a');
  const b = watchItem(t, client, 'b');
  for (const w of [a, b]) assert.deepEqual(await w.wait(1), [['ready']]);
  await a.subscription.unsubscribe();
  await first.server.close();
  const second = await fixture(t, first.server.port);
  credential = second.token;
  assert.deepEqual(await b.wait(2), [['ready'], ['refresh']]);
  second.add('a', 'b');
  assert.deepEqual(await b.wait(3), [['ready'], ['refresh'], ['ADDED_OR_UPDATED', 'b']]);
  assert.deepEqual(a.log, [['ready']]);
  assert.equal(second.accepted(), 1);
});

test('object reconnect reports a terminal credential failure without retrying a closed listener', { timeout: 8000 }, async t => {
  const first = await fixture(t);
  let calls = 0;
  const client = first.connect(async () => {
    if (++calls > 2) throw new Error('private provider details');
    return first.token;
  });
  const a = watchItem(t, client, 'a');
  assert.deepEqual(await a.wait(1), [['ready']]);
  await first.server.close();
  assert.deepEqual(await a.wait(2), [['ready'], ...failure]);
  await setImmediate();
  assert.equal(calls, 3);
});

test('object stack rejects ambiguous or remote cleartext endpoints before authentication', () => {
  assert.throws(() => createObjectClient('https://host.invalid', 'ri.example/../other', async () => 'unused'), TypeError);
  for (const url of ['http://example.invalid', 'wss://example.invalid', 'https://host.invalid/#fragment',
    'https://host.invalid/?branch=x', 'https://user@host.invalid/']) {
    assert.throws(() => createObjectClient(url, 'ri.ontology.example', async () => 'unused'), TypeError);
  }
});
