// This file runs in its own node:test process. Load the opt-in transport
// before either SDK build, just as --import would do for an application.
import '../../src/osdk/node-subscriptions.mts';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { createRequire } from 'node:module';
import test, { type TestContext } from 'node:test';
import type { Client, ObjectTypeDefinition } from '@osdk/client';
import {
  __EXPERIMENTAL__NOT_SUPPORTED_YET__linkSubscriptions as links,
  __EXPERIMENTAL__NOT_SUPPORTED_YET__subscribeToNoTypeObjectSet as untyped,
} from '@osdk/api/unstable';
import { objectRid } from '../../src/osdk/query.mts';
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
  const denied: string[] = [];
  const server = await startOsdkServer({ models: [model], token, seed: false, port, log(entry) {
    if (entry.method !== 'WS') return;
    const stream = entry.path.split('/').at(-1)!;
    if (entry.status === 101) sockets.push(stream);
    if (entry.status === 401) denied.push(stream);
  } });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  store.replaceAll({ ProbeParent: [{ parentId: 'p' }, { parentId: 'q' }], ProbeItem: [] });
  return { server, store, token, model, sockets, denied };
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
  const { server, token, model, sockets, denied } = await fixture(t);
  const { createClient } = await import('@osdk/client');
  let calls = 0;
  const client = createClient(server.url, model.rid, async () => ++calls === 1 ? token : 'invalid');
  const watchers = ['p', 'q'].map(id => watchParent(t, client, id));
  for (const w of watchers) {
    assert.deepEqual(await w.wait(1), [['error', [{ error: 'SubscriptionConnectionFailed', args: [] }], true]]);
  }
  assert.deepEqual(sockets, []);
  assert.deepEqual(denied, ['linkTypeSubscriptions']);
});

const probe: import('osdk-client-2105').ObjectTypeDefinition = { type: 'object', apiName: 'ProbeItem' };

for (const [format, sdk] of [
  ['ESM', await import('osdk-client-2105')],
  ['CommonJS', require('osdk-client-2105') as typeof import('osdk-client-2105')],
] as const) {
  test(format + ' keeps the SDK entry and object set identity through set operations', () => {
    const path = format === 'ESM' ? new URL(import.meta.resolve('osdk-client-2105')) : require.resolve('osdk-client-2105');
    assert.ok(existsSync(path));
    const client = sdk.createClient('http://127.0.0.1', 'ri.example', async () => 'unused');
    const item = client(probe);
    const a = item.where({ itemId: { $eq: 'a' } });
    const b = item.where({ itemId: { $eq: 'b' } });
    assert.equal(sdk.isObjectSet(a), true);
    for (const key of ['union', 'intersect', 'subtract'] as const) {
      const result = a[key](b);
      assert.equal(sdk.isObjectSet(result), true);
      assert.deepEqual(sdk.getWireObjectSet(result), {
        type: key, objectSets: [sdk.getWireObjectSet(a), sdk.getWireObjectSet(b)],
      });
    }
    assert.equal(typeof client.fetchMetadata, 'function');
  });

  test(format + ' untyped RID subscription reports rejection and retries without metadata', { timeout: 10000 }, async t => {
    const { server, model, token, sockets } = await fixture(t);
    let credential = token;
    const client = sdk.createClient(server.url, model.rid, async () => credential);
    const internal = format === 'ESM'
      ? await import('osdk-client-2105/internal')
      : require('osdk-client-2105/internal') as typeof import('osdk-client-2105/internal');
    const item = client(probe);
    const rid = await internal.createAndFetchTempObjectSetRid(client, item.union(item));
    const log: unknown[] = [];
    const ready = Promise.withResolvers<void>();
    const failed = Promise.withResolvers<void>();
    const listener = Object.freeze({
      EXPERIMENTAL__websocketLifecycleCbs: {
        onOpen() { log.push('open'); },
        onError() { log.push('error'); },
        onClose(event: { code: number }) { log.push(event.code); },
      },
      onError(event: { subscriptionClosed: boolean }) { log.push(event.subscriptionClosed); failed.resolve(); },
      onSuccessfulSubscription() { log.push('ready'); ready.resolve(); },
    });
    credential = 'denied';
    const rejected = client(untyped).subscribeToNoTypeObjectSet(rid, listener);
    t.after(() => rejected.unsubscribe());
    await failed.promise;
    assert.deepEqual(sockets, []);
    assert.deepEqual(log, ['error', 1006, true]);
    credential = token;
    const retried = client(untyped).subscribeToNoTypeObjectSet(rid, listener, { includeRid: true });
    t.after(() => retried.unsubscribe());
    await ready.promise;
    assert.deepEqual(log, ['error', 1006, true, 'open', 'ready']);
    assert.deepEqual(sockets, ['streamSubscriptions']);
  });

  for (const source of ['set RID', 'object RIDs'] as const) {
    test(format + ' restores ' + source + ' subscriptions after rejection with the original filter', { timeout: 10000 }, async t => {
      const { server, model, store, token, sockets } = await fixture(t);
      let credential = token;
      const client = sdk.createClient(server.url, model.rid, async () => credential);
      const internal = format === 'ESM'
        ? await import('osdk-client-2105/internal')
        : require('osdk-client-2105/internal') as typeof import('osdk-client-2105/internal');
      const entry = format === 'ESM'
        ? new URL(import.meta.resolve('osdk-client-2105/internal'))
        : require.resolve('osdk-client-2105/internal');
      assert.ok(existsSync(entry));
      store.commit(['inside', 'outside'].map(itemId => ({
        type: 'addObject' as const, objectType: 'ProbeItem', row: { itemId, parentId: 'p', label: itemId, weight: 1 },
      })));
      const selected = client(probe).where({ itemId: { $eq: 'inside' } });
      const restored = source === 'set RID'
        ? internal.hydrateObjectSetFromRid(client, probe, await internal.createAndFetchTempObjectSetRid(client, selected))
        : internal.hydrateObjectSetFromObjectRids(client, probe, [objectRid(model, 'ProbeItem', 'inside')]);
      assert.ok(sdk.isObjectSet(restored));
      const page = await restored.fetchPage();
      assert.deepEqual(page.data.map(o => o.$primaryKey), ['inside']);

      const log: unknown[] = [];
      const failed = Promise.withResolvers<void>();
      const ready = Promise.withResolvers<void>();
      const changed = Promise.withResolvers<void>();
      function watch() {
        const sub = restored.subscribe({
          EXPERIMENTAL__websocketLifecycleCbs: {
            onOpen() { log.push('open'); },
            onError() { log.push('error'); },
            onClose(event) { log.push(event.code); },
          },
          onSuccessfulSubscription() { log.push('ready'); ready.resolve(); },
          onError(event) { log.push(event.subscriptionClosed); failed.resolve(); },
          onChange(event) { log.push(event.object.$primaryKey); changed.resolve(); },
        });
        t.after(() => sub.unsubscribe());
        return sub;
      }
      credential = 'denied';
      watch();
      await failed.promise;
      assert.deepEqual(sockets, []);
      assert.deepEqual(log, ['error', 1006, true]);

      credential = token;
      const retry = watch();
      await ready.promise;
      store.commit(['outside', 'inside'].map(primaryKey => ({
        type: 'modifyObject' as const, objectType: 'ProbeItem', primaryKey, values: { label: 'updated' },
      })));
      await changed.promise;
      await retry.unsubscribe();
      assert.deepEqual(log, ['error', 1006, true, 'open', 'ready', 'inside']);
      assert.deepEqual(sockets, ['streamSubscriptions']);
    });
  }

  test(format + ' scenario clients keep the original scenario and suppress failed opens', { timeout: 12000 }, async t => {
    const { server, model, token, sockets } = await fixture(t);
    let credential = token;
    const base = sdk.createClient(server.url, model.rid, async () => credential);
    const created = await sdk.createScenario(base);
    const rid = created.getScenarioReference();
    const attached = sdk.withScenario(base, rid);
    for (const client of [created, attached]) {
      assert.equal(client.getScenarioReference(), rid);
      await client.fetchMetadata(probe);
      credential = 'denied';
      const log: unknown[] = [];
      const failed = Promise.withResolvers<void>();
      const listener = {
        EXPERIMENTAL__websocketLifecycleCbs: {
          onOpen() { log.push('open'); },
          onError() { log.push('error'); },
          onClose(event: { code: number }) { log.push(event.code); },
        },
        onError(event: { subscriptionClosed: boolean }) { log.push(event.subscriptionClosed); failed.resolve(); },
      };
      const sub = client(probe).subscribe(listener);
      t.after(() => sub.unsubscribe());
      await failed.promise;
      assert.deepEqual(log, ['error', 1006, true]);
      credential = token;
    }
    assert.deepEqual(sockets, []);
  });

  for (const reconnect of [false, true]) for (const fault of ['denial', 'provider rejection']) {
    test(format + (reconnect ? ' reconnect' : ' initial') + ' ' + fault + ' never reports a peer open', { timeout: 15000 }, async t => {
      const first = await fixture(t);
      let credential = reconnect ? first.token : 'denied';
      let calls = 0;
      const client = sdk.createClient(first.server.url, first.model.rid, async () => {
        if (++calls === 1) return first.token; // object metadata
        if (fault === 'provider rejection' && credential === 'denied') throw new Error('private token details');
        return credential;
      });
      const item = client(probe);
      function watch(key: string) {
        const log: unknown[] = [];
        const failures: unknown[] = [];
        const ready = Promise.withResolvers<void>();
        const failed = Promise.withResolvers<void>();
        const listener = Object.freeze({
          EXPERIMENTAL__websocketLifecycleCbs: Object.freeze({
            onOpen() { log.push('open'); },
            onError(event: { type: string }) { log.push(event.type); },
            onClose(event: { code: number }) { log.push(event.code); },
          }),
          onError(event: { subscriptionClosed: boolean; error: unknown }) {
            failures.push(event.error);
            log.push(event.subscriptionClosed);
            failed.resolve();
          },
          onSuccessfulSubscription() { log.push('ready'); ready.resolve(); },
          onOutOfDate() { log.push('refresh'); },
        });
        const sub = item.where({ itemId: { $eq: key } }).subscribe(listener);
        t.after(() => sub.unsubscribe());
        return { log, failures, sub, ready: ready.promise, failed: failed.promise };
      }
      const a = watch('a');
      const b = watch('b');
      const cancelled = watch('cancel');
      await cancelled.sub.unsubscribe();
      let current = first;
      if (reconnect) {
        await Promise.all([a.ready, b.ready]);
        assert.deepEqual(first.sockets, ['streamSubscriptions']);
        credential = 'denied';
        await first.server.close();
        current = await fixture(t, first.server.port);
      }
      await Promise.all([a.failed, b.failed]);
      assert.deepEqual(current.sockets, []);
      assert.deepEqual(current.denied, fault === 'denial' ? ['streamSubscriptions'] : []);
      for (const { log, failures } of [a, b]) {
        assert.deepEqual(failures, [[{ error: 'SubscriptionConnectionFailed', args: [] }]]);
        assert.deepEqual(log.slice(-3), ['error', 1006, true]);
        assert.deepEqual(log.filter(x => typeof x === 'string'), reconnect ? ['open', 'ready', 'error'] : ['error']);
      }
      credential = current.token;
      const retry = watch('retry');
      await retry.ready;
      assert.deepEqual(retry.log, ['open', 'ready']);
      assert.equal(a.failures.length + b.failures.length, 2);
      assert.deepEqual(cancelled.log, []);
      assert.deepEqual(current.sockets, ['streamSubscriptions']);
    });
  }
}

for (const pkg of ['osdk-client-295', '@osdk/client', 'osdk-client-2105']) {
  for (const format of ['ESM', 'CommonJS']) {
    test(`${pkg} ${format} projects namespaced interface subscriptions before the SDK filters names`, { timeout: 8000 }, async t => {
      const sdk = format === 'ESM' ? await import(pkg) : require(pkg);
      const token = randomBytes(32).toString('base64url');
      const model = deleteProbe();
      const part = { type: 'interface', apiName: 'ops.test.Part' };
      const sockets: string[] = [];
      const server = await startOsdkServer({
        models: [model], token, seed: false, interfaces: [{
          id: part.apiName, implementingTypes: ['ProbeItem'],
          properties: { 'ops.test.name': 'string', 'ops.test.quantity': 'integer', 'other.code': 'string' },
          propertyMapping: { ProbeItem: { 'ops.test.name': 'label', 'ops.test.quantity': 'weight', 'other.code': 'parentId' } },
        }],
        log(entry) { if (entry.method === 'WS') sockets.push(entry.method); },
      });
      t.after(() => server.close());
      const store = server.stores.get(model.id)!;
      store.replaceAll({ ProbeItem: [{ itemId: 'i', label: 'Item', weight: 1, parentId: 'p' }] });
      const client = sdk.createClient(server.url, model.rid, async () => token);
      const set = client(part).where({ name: 'Item' });
      const cancelled: string[] = [];
      const pending = set.subscribe({
        onSuccessfulSubscription: () => cancelled.push('ready'), onError: () => cancelled.push('error'),
      }, { properties: ['quantity'] });
      await pending.unsubscribe();
      const error = Promise.withResolvers<unknown>();
      const invalid = set.subscribe({
        onSuccessfulSubscription: () => error.resolve('ready'), onError: (e: unknown) => error.resolve(e),
      }, { properties: ['quantity', 'absent.quantity'] });
      t.after(() => invalid.unsubscribe());
      assert.deepEqual(await error.promise, { subscriptionClosed: true, error: [{ error: 'PropertiesNotFound', args: [] }] });
      assert.deepEqual(sockets, []);
      let weight = 1;
      for (const properties of [['quantity'], ['ops.test.quantity'], ['name', 'ops.test.quantity'], ['other.code'], []]) {
        const ready = Promise.withResolvers<void>();
        const change = Promise.withResolvers<Record<string, unknown>>();
        const options = Object.freeze({ properties: Object.freeze(properties) });
        const sub = set.subscribe({
          onSuccessfulSubscription: () => ready.resolve(), onError: (e: unknown) => ready.reject(e),
          onChange: ({ object }: { object: Record<string, unknown> }) => change.resolve(object),
        }, options);
        try {
          await ready.promise;
          store.commit([{ type: 'modifyObject', objectType: 'ProbeItem', primaryKey: 'i', values: { weight: ++weight } }]);
          const row = await change.promise;
          assert.equal(row.$primaryKey, 'i');
          assert.equal(row.name, !properties.length || properties.includes('name') ? 'Item' : undefined);
          assert.equal(row.quantity, properties.includes('other.code') ? undefined : weight);
          assert.equal(row['other.code'], !properties.length || properties.includes('other.code') ? 'p' : undefined);
        } finally {
          await sub.unsubscribe();
        }
      }
      assert.deepEqual(cancelled, []);
    });
  }
}
