import assert from 'node:assert/strict';
import { on, once, EventEmitter } from 'node:events';
import type { Client, ObjectTypeDefinition } from '@osdk/client';
import { linkSubscriptions } from '../../src/osdk/link-client.mts';

// Each view fits in memory. The UTF-8 wire delta (removed + added) exceeds 1 MiB.
export const largeParent = '親'.repeat(216);
export const childIds = (prefix: string) => Array.from({ length: 650 }, (_, i) => prefix + i);

export async function assertLinkRefresh(
  client: Client, socket: EventEmitter & { send(data: string): void },
  replace: () => Promise<void>, removeOne: () => Promise<void>,
) {
  const messages = on(socket, 'message', { close: ['close'] });
  const next = async () => {
    const frame = await messages.next();
    assert.ok(!frame.done, 'a large delta must not close the connection');
    return JSON.parse(String(frame.value[0]));
  };
  await once(socket, 'open');
  const requests = [largeParent, 'q'].map(parentId => ({
    selectedObjects: [{ objectType: 'ProbeParent', primaryKey: { parentId } }], linkTypes: ['items'],
  }));
  socket.send(JSON.stringify({ id: 'start', requests }));
  const { responses } = await next();
  assert.deepEqual(responses.map((r: { type: string }) => r.type), ['success', 'success'], JSON.stringify(responses));
  const [large, peer] = responses;
  assert.notEqual(large.id, peer.id);
  const parent: ObjectTypeDefinition = { type: 'object', apiName: 'ProbeParent' };
  const events = new EventEmitter();
  const delivered = on(events, 'callback');
  const notify = (...values: unknown[]) => { events.emit('callback', ...values); };
  const subscription = linkSubscriptions(client).subscribeToLinks(parent, {
    objects: [largeParent], links: ['items'], listener: {
      onSuccessfulSubscription() { notify('ready'); },
      onOutOfDate({ links }) { notify('refresh', links); },
      onChange({ state, target }) { notify(state, target.$primaryKey); },
      onError({ error }) { notify('failed', error); },
    },
  });
  const peerEvents = new EventEmitter();
  const peerUpdates = on(peerEvents, 'callback');
  const peerWatch = linkSubscriptions(client).subscribeToLinks(parent, {
    objects: ['q'], links: ['items'], listener: {
      onSuccessfulSubscription() { peerEvents.emit('callback', 'ready'); },
      onChange({ state, target }) { peerEvents.emit('callback', state, target.$primaryKey); },
      onOutOfDate() { peerEvents.emit('callback', 'unexpected refresh'); },
      onError({ error }) { peerEvents.emit('callback', 'failed', error); },
    },
  });
  try {
    assert.deepEqual((await delivered.next()).value, ['ready']);
    assert.deepEqual((await peerUpdates.next()).value, ['ready']);
    await replace();
    const frames = [await next(), await next()];
    assert.deepEqual(frames.find(f => f.id === large.id), { type: 'refresh', id: large.id, linkTypes: ['items'] });
    const expectEdge = (frame: { id: string; type: string; updates: unknown[] }, id: string,
      state: string, parentId: string, itemId: string) => {
      assert.deepEqual(frame, { type: 'updates', id, updates: [{
        state, linkType: 'items', selectedSide: { objectType: 'ProbeParent', primaryKey: { parentId } },
        linkedSide: { objectType: 'ProbeItem', primaryKey: { itemId } },
      }] });
    };
    expectEdge(frames.find(f => f.id === peer.id), peer.id, 'ADDED', 'q', 'peer');
    assert.deepEqual((await delivered.next()).value, ['refresh', ['items']]);
    assert.deepEqual((await peerUpdates.next()).value, ['ADDED', 'peer']);
    await removeOne();
    expectEdge(await next(), large.id, 'REMOVED', largeParent, 'new0');
    assert.deepEqual((await delivered.next()).value, ['REMOVED', 'new0']);
    socket.send(JSON.stringify({ id: 'again', requests }));
    assert.deepEqual(await next(), { id: 'again', type: 'subscribeResponses', responses });
  } finally {
    await Promise.all([subscription.unsubscribe(), peerWatch.unsubscribe()]);
  }
}
