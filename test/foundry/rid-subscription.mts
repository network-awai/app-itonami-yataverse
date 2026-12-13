import assert from 'node:assert/strict';
import { EventEmitter, on, once } from 'node:events';
import { __EXPERIMENTAL__NOT_SUPPORTED_YET__subscribeToNoTypeObjectSet as untyped } from '@osdk/api/unstable';
import type { Client, ObjectTypeDefinition } from '@osdk/client';
import { createAndFetchTempObjectSetRid } from '@osdk/client/internal';

// Check the SDK callback and the actual projection independently. A change
// inside the set must still produce a delta even when the RID is unchanged.
export async function assertRidSubscription(
  client: Client, origin: string, ontology: string, token: string,
  type: ObjectTypeDefinition, edit: (label: string) => Promise<void>,
) {
  const set = client(type).where({ $or: [{ label: 'inside' }, { label: 'changed' }] });
  const rid = await createAndFetchTempObjectSetRid(client, set);
  const socket = new WebSocket(new URL(origin).origin.replace(/^http/, 'ws') +
    '/api/v2/ontologySubscriptions/ontologies/' + ontology + '/streamSubscriptions', ['Bearer-' + token]);
  const frames = on(socket, 'message', { close: ['close'] });
  const receive = async () => {
    const frame = await frames.next();
    assert.ok(!frame.done);
    return JSON.parse(frame.value[0].data);
  };
  const events = new EventEmitter();
  const callbacks = on(events, 'event');
  const next = async () => (await callbacks.next()).value;
  let stop: (() => void) | undefined;
  try {
    await once(socket, 'open');
    const request = {
      objectSet: { type: 'reference', reference: rid }, propertySet: [], referenceSet: [],
      objectLoadingResponseOptions: { shouldLoadObjectRids: true },
    };
    const requests = [
      request, { ...request, propertySet: ['label'] },
      { ...request, objectLoadingResponseOptions: { shouldLoadObjectRids: false } },
      { objectSet: request.objectSet, objectLoadingResponseOptions: request.objectLoadingResponseOptions },
    ];
    socket.send(JSON.stringify({ id: 'open', requests }));
    const { responses } = await receive();
    assert.deepEqual(responses.map((r: { type: string }) => r.type), requests.map(() => 'success'));
    const [bare, typed, noRid, defaults] = responses;
    assert.equal(new Set(responses.map((r: { id: string }) => r.id)).size, requests.length);
    // Foundry WebSocket diagnostics are positional. A duplicate invalid
    // request must not consume the ID or the slot of a retained watch.
    const invalid = { objectSet: { type: 'base', objectType: 'InvalidType' } };
    const filtered = { objectSet: { type: 'filter', objectSet: invalid.objectSet,
      where: { type: 'eq', field: 'label', value: 'not-an-error-argument' } } };
    const failure = { type: 'error', errors: [
      { error: 'INVALID_OBJECT_TYPE', args: [{ name: 'objectType', value: 'InvalidType' }] },
    ] };
    socket.send(JSON.stringify({ id: 'mixed', requests: [invalid, ...requests, filtered, invalid] }));
    assert.deepEqual(await receive(), {
      type: 'subscribeResponses', id: 'mixed', responses: [failure, ...responses, failure, failure],
    });
    stop = client(untyped).subscribeToNoTypeObjectSet(rid, {
      onSuccessfulSubscription() { events.emit('event', 'ready'); },
      onChange({ state, object }) {
        events.emit('event', state, object.$apiName, object.$rid, object.$primaryKey);
      },
      onError(error) { events.emit('event', 'error', error); },
      onOutOfDate() { events.emit('event', 'refresh'); },
    }, { includeRid: true }).unsubscribe;
    assert.deepEqual(await next(), ['ready']);
    let objectRid: string | undefined;
    for (const label of ['inside', 'changed', 'outside']) {
      await edit(label);
      const updates = new Map<string, any[]>();
      for (const _ of requests) {
        const frame = await receive();
        assert.equal(frame.type, 'objectSetChanged');
        assert.equal(frame.updates.length, 1);
        updates.set(frame.id, frame.updates);
      }
      assert.equal(updates.size, requests.length);
      const full = updates.get(typed.id)!;
      const state = label === 'outside' ? 'REMOVED' : 'ADDED_OR_UPDATED';
      objectRid ??= full[0].object.__rid;
      assert.match(objectRid!, /^ri\./);
      assert.equal(full[0].object.__primaryKey, 'common');
      if (label !== 'outside') assert.equal(full[0].object.label, label);
      assert.deepEqual(await next(), [state, type.apiName, objectRid, undefined]);
      assert.deepEqual(updates.get(defaults.id), full);
      assert.deepEqual(updates.get(noRid.id), [{ type: 'object', state, object: { __apiName: type.apiName } }]);
      assert.deepEqual(updates.get(bare.id), [{ type: 'object', state, object: { __apiName: type.apiName, __rid: objectRid } }]);
    }
  } finally {
    stop?.();
    socket.close();
  }
}
