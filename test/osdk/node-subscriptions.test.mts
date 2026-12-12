// This file runs in its own node:test process. Load the opt-in transport
// before either SDK build, just as --import would do for an application.
import '../../src/osdk/node-subscriptions.mts';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { createRequire } from 'node:module';
import test, { type TestContext } from 'node:test';
import type { Client, ObjectTypeDefinition } from '@osdk/client';
import { __EXPERIMENTAL__NOT_SUPPORTED_YET__linkSubscriptions as links } from '@osdk/api/unstable';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { watchItem } from '../foundry/object-client.mts';
import { deleteProbe } from './load.mts';

const require = createRequire(import.meta.url);
// A distinct package in the same dependency tree imports the very same library.
const sdkRequire = createRequire(require.resolve('@osdk/client'));
const outside = createRequire(sdkRequire.resolve('isomorphic-ws/package.json'));
const before = outside('isomorphic-ws');
const parent: ObjectTypeDefinition = { type: 'object', apiName: 'ProbeParent' };

function watchParent(t: TestContext, client: Client, key: string) {
  const events = new EventEmitter();
  const log: unknown[][] = [];
  function record(...entry: unknown[]) { log.push(entry); events.emit('entry'); }
  const subscription = client(links).subscribeToLinks(parent, {
    objects: [key], links: ['items'], listener: {
      onSuccessfulSubscription() { if (!log.length) record('ready'); },
      onOutOfDate() { record('refresh'); },
      onChange({ state, target }) { record(state, target.$primaryKey); },
      onError({ error, subscriptionClosed }) { record('error', error, subscriptionClosed); },
    },
  });
  t.after(() => subscription.unsubscribe());
  return { log, subscription, async wait(count: number) {
    while (log.length < count) await once(events, 'entry');
    return log;
  } };
}

async function fixture(t: TestContext, port?: number) {
  const model = deleteProbe();
  const token = randomBytes(32).toString('base64url');
  const sockets: string[] = [];
  const server = await startOsdkServer({ models: [model], token, seed: false, port, log(entry) {
    if (entry.method === 'WS' && entry.status === 101) sockets.push(entry.path.split('/').at(-1)!);
  } });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  store.replaceAll({ ProbeParent: [{ parentId: 'p' }, { parentId: 'q' }], ProbeItem: [] });
  return { server, store, token, model, sockets };
}

for (const [format, sdk] of [
  ['ESM', await import('@osdk/client')],
  ['CommonJS', require('@osdk/client') as typeof import('@osdk/client')],
] as const) {
  test(format + ' createClient starts simultaneous object and link listeners without wrappers', { timeout: 10000 }, async t => {
    const { server, store, token, model, sockets } = await fixture(t);
    const client = sdk.createClient(server.url, model.rid, async () => token);
    const keys = Array.from({ length: 16 }, (_, i) => 'k' + i);
    const items = keys.map(id => watchItem(t, client, id));
    const [p, q] = ['p', 'q'].map(id => watchParent(t, client, id));
    for (const w of [...items, p, q]) assert.deepEqual(await w.wait(1), [['ready']]);
    assert.deepEqual(sockets.sort(), ['linkTypeSubscriptions', 'streamSubscriptions']);
    const add = (itemId: string, parentId: string) => ({
      type: 'addObject' as const, objectType: 'ProbeItem', row: { itemId, parentId, label: itemId, weight: 1 },
    });
    store.commit([add(keys[0], 'p'), add(keys[1], 'q')]);
    assert.deepEqual(await p.wait(2), [['ready'], ['ADDED', 'k0']]);
    assert.deepEqual(await q.wait(2), [['ready'], ['ADDED', 'k1']]);
    for (const i of [0, 1]) assert.deepEqual(await items[i].wait(2), [['ready'], ['ADDED_OR_UPDATED', keys[i]]]);
    await p.subscription.unsubscribe();
    await items[0].subscription.unsubscribe();
    store.commit([add('extra', 'p'), add(keys[2], 'q'), { type: 'deleteObject', objectType: 'ProbeItem', primaryKey: keys[0] }]);
    assert.deepEqual(await items[2].wait(2), [['ready'], ['ADDED_OR_UPDATED', 'k2']]);
    assert.deepEqual(await q.wait(3), [['ready'], ['ADDED', 'k1'], ['ADDED', 'k2']]);
    assert.equal(p.log.length, 2);
    assert.equal(items[0].log.length, 2);
    for (const w of items.slice(3)) assert.deepEqual(w.log, [['ready']]);
    assert.equal(sockets.length, 2);
  });
}

test('the SDK transport is scoped to its own modules', async () => {
  assert.equal(before, outside('ws'));
  assert.equal(outside('isomorphic-ws'), before);
  assert.notEqual(sdkRequire('isomorphic-ws'), before);
  assert.equal(sdkRequire('isomorphic-ws'), (await import('../../src/osdk/node-subscriptions.mts')).default);
});

test('a rejected upgrade never publishes and a fresh client can subscribe', { timeout: 8000 }, async t => {
  const { server, store, token, model, sockets } = await fixture(t);
  const { createClient } = await import('@osdk/client');
  let calls = 0;
  const denied = createClient(server.url, model.rid, async () => ++calls === 1 ? token : 'invalid');
  const bad = watchItem(t, denied, 'k');
  const [failure] = await bad.wait(1);
  assert.deepEqual(failure, ['error', [{ error: 'SubscriptionConnectionFailed', args: [] }], true]);
  assert.equal(sockets.length, 0);
  await bad.subscription.unsubscribe();
  const good = watchItem(t, createClient(server.url, model.rid, async () => token), 'k');
  assert.deepEqual(await good.wait(1), [['ready']]);
  store.commit([{ type: 'addObject', objectType: 'ProbeItem', row: { itemId: 'k', parentId: 'p', label: 'k', weight: 1 } }]);
  assert.deepEqual(await good.wait(2), [['ready'], ['ADDED_OR_UPDATED', 'k']]);
  assert.equal(bad.log.length, 1);
  assert.deepEqual(sockets, ['streamSubscriptions']);
});

test('object and link sockets renew credentials after a server restart', { timeout: 10000 }, async t => {
  const first = await fixture(t);
  const { createClient } = await import('@osdk/client');
  let credential = first.token;
  const client = createClient(first.server.url, first.model.rid, async () => credential);
  const item = watchItem(t, client, 'k');
  const link = watchParent(t, client, 'p');
  for (const w of [item, link]) assert.deepEqual(await w.wait(1), [['ready']]);
  await first.server.close();
  const second = await fixture(t, first.server.port);
  credential = second.token;
  for (const w of [item, link]) assert.deepEqual(await w.wait(2), [['ready'], ['refresh']]);
  second.store.commit([{ type: 'addObject', objectType: 'ProbeItem', row: { itemId: 'k', parentId: 'p', label: 'k', weight: 1 } }]);
  assert.deepEqual(await item.wait(3), [['ready'], ['refresh'], ['ADDED_OR_UPDATED', 'k']]);
  assert.deepEqual(await link.wait(3), [['ready'], ['refresh'], ['ADDED', 'k']]);
  assert.deepEqual(second.sockets.sort(), ['linkTypeSubscriptions', 'streamSubscriptions']);
});

test('link upgrade denial closes the pending listeners without delivering data', { timeout: 8000 }, async t => {
  const { server, token, model, sockets } = await fixture(t);
  const { createClient } = await import('@osdk/client');
  let calls = 0;
  const client = createClient(server.url, model.rid, async () => ++calls === 1 ? token : 'invalid');
  const watchers = ['p', 'q'].map(id => watchParent(t, client, id));
  for (const w of watchers) {
    assert.deepEqual(await w.wait(1), [['error', [{ error: 'SubscriptionConnectionFailed', args: [] }], true]]);
  }
  assert.deepEqual(sockets, []);
});
