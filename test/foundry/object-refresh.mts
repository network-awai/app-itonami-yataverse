import assert from 'node:assert/strict';
import { on, once, EventEmitter } from 'node:events';
import type { Client } from '@osdk/client';

// Each snapshot fits the test harness's 1 MiB block limit. With object RIDs,
// the full delta exceeds the frame limit. The identifiers alone fit.
export const objectIds = (prefix: string) => Array.from({ length: 285 }, (_, i) => prefix + '-'.repeat(510) + i);

export async function assertObjectRefresh(
  client: Client, socket: EventEmitter & { send(data: string): void },
  replace: () => Promise<void>, removeOne: () => Promise<void>,
) {
  const messages = on(socket, 'message', { close: ['close'] });
  const next = async () => {
    const frame = await messages.next();
    assert.ok(!frame.done, 'a large object delta must not close the connection');
    return JSON.parse(String(frame.value[0]));
  };
  await once(socket, 'open');
  const [itemsOnly, parentsOnly] = ['ProbeItem', 'ProbeParent'].map(objectType => ({
    objectSet: { type: 'base', objectType }, propertySet: [], referenceSet: [],
    objectLoadingResponseOptions: { shouldLoadObjectRids: true },
  }));
  const requests = [{ ...itemsOnly, propertySet: undefined }, parentsOnly, itemsOnly];
  socket.send(JSON.stringify({ id: 'start', requests }));
  const { responses } = await next();
  assert.deepEqual(responses.map((r: { type: string }) => r.type), requests.map(() => 'success'), JSON.stringify(responses));
  const [large, peer, compact] = responses;
  assert.equal(new Set([large.id, peer.id, compact.id]).size, 3);
  const watch = (apiName: string) => {
    const events = new EventEmitter();
    const received = on(events, 'callback');
    const objects = client({ type: 'object', apiName } as const);
    const subscription = objects.subscribe({
      onSuccessfulSubscription() { events.emit('callback', 'ready'); },
      onOutOfDate() { events.emit('callback', 'refresh'); },
      onChange({ state, object }) { events.emit('callback', state, object.$primaryKey); },
      onError(error) { events.emit('callback', 'error', error); },
    });
    return { subscription, objects, next: async () => (await received.next()).value };
  };
  const items = watch('ProbeItem');
  const first = objectIds('new')[0];
  let parents: ReturnType<typeof watch> | undefined;
  try {
    assert.deepEqual(await items.next(), ['ready']);
    parents = watch('ProbeParent');
    assert.deepEqual(await parents.next(), ['ready']);
    await replace();
    const frames = [await next(), await next(), await next()];
    const delta = frames.find(f => f.id === compact.id);
    assert.equal(delta.type, 'objectSetChanged');
    const removed = new Set(objectIds('old'));
    const added = new Set(objectIds('new'));
    assert.equal(delta.updates.length, removed.size + added.size);
    for (const { state, object } of delta.updates) {
      assert.ok(state === 'REMOVED' || state === 'ADDED_OR_UPDATED');
      assert.ok((state === 'REMOVED' ? removed : added).delete(object.itemId));
      assert.equal(typeof object.__rid, 'string');
      assert.deepEqual(object, {
        __apiName: 'ProbeItem', __primaryKey: object.itemId, itemId: object.itemId, __rid: object.__rid,
      });
    }
    assert.deepEqual(frames.find(f => f.id === large.id),
      { type: 'refreshObjectSet', id: large.id, objectType: 'ProbeItem' });
    const checkSingle = (
      frame: { id: string; type: string; updates: { type: string; state: string; object: { __primaryKey: string } }[] },
      id: string, state: string, key: string,
    ) => {
      assert.equal(frame.id, id);
      assert.equal(frame.type, 'objectSetChanged');
      assert.equal(frame.updates.length, 1);
      assert.equal(frame.updates[0].type, 'object');
      assert.equal(frame.updates[0].state, state);
      assert.equal(frame.updates[0].object.__primaryKey, key);
    };
    checkSingle(frames.find(f => f.id === peer.id), peer.id, 'ADDED_OR_UPDATED', 'q');
    assert.deepEqual(await items.next(), ['refresh']);
    assert.deepEqual(await parents.next(), ['ADDED_OR_UPDATED', 'q']);
    assert.equal((await items.objects.fetchOne(first)).$primaryKey, first);
    await removeOne();
    const removals = [await next(), await next()];
    for (const { id } of [large, compact]) checkSingle(removals.find(f => f.id === id), id, 'REMOVED', first);
    assert.deepEqual(await items.next(), ['REMOVED', first]);
    socket.send(JSON.stringify({ id: 'again', requests }));
    assert.deepEqual(await next(), { id: 'again', type: 'subscribeResponses', responses });
  } finally {
    await Promise.all([items.subscription.unsubscribe(), parents?.subscription.unsubscribe()]);
  }
}
