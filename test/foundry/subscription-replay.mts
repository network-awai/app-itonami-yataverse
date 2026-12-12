import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import type { Client, ObjectTypeDefinition } from '@osdk/client';

// Both rows start at "retained" and "old" respectively. Each real edit
// acts as a delivery barrier for the preceding no-op on the same socket.
export async function assertSubscriptionReplay(
  client: Client, type: ObjectTypeDefinition, key: string,
  commit: (id: string, ...labels: string[]) => Promise<void>,
) {
  const changes: unknown[][] = [];
  const ready: string[] = [];
  const events = new EventEmitter();
  const errors: unknown[] = [];
  function fail(error: unknown) { errors.push(error); events.emit('entry'); }
  const active = new Set<{ unsubscribe(): unknown }>();
  async function waitFor(predicate: () => boolean) {
    while (!predicate() && !errors.length) await once(events, 'entry');
    assert.deepEqual(errors, []);
  }
  async function watch(name: string, id: string, expected: string) {
    let delivered = false;
    const sub = client(type).where({ [key]: { $eq: id } }).subscribe({
      onSuccessfulSubscription() { ready.push(name); events.emit('entry'); },
      onOutOfDate() { fail(new Error('unexpected refresh')); },
      onError: fail,
      onChange({ object, state }) {
        const label = Reflect.get(object, 'label');
        changes.push([name, state, object.$primaryKey, label]);
        if (label === expected) delivered = true;
        events.emit('entry');
      },
    });
    active.add(sub);
    await waitFor(() => ready.includes(name));
    return {
      delivered: () => delivered,
      async stop() { await sub.unsubscribe(); active.delete(sub); },
    };
  }
  try {
    const first = await watch('first', 'common', 'one');
    const peer = await watch('peer', 'old', 'done');
    await commit('common', 'retained');
    await commit('common', 'intermediate', 'retained');
    await commit('common', 'one');
    await waitFor(first.delivered);
    await first.stop();
    const replacement = await watch('replacement', 'common', 'two');
    await commit('common', 'one');
    await commit('common', 'two');
    await waitFor(replacement.delivered);
    await commit('old', 'done');
    await waitFor(peer.delivered);
    // SDK 2.95 repeats success on retained subscriptions. Check deliveries independently.
    assert.deepEqual([...new Set(ready)], ['first', 'peer', 'replacement']);
    assert.deepEqual(changes, [
      ['first', 'ADDED_OR_UPDATED', 'common', 'one'],
      ['replacement', 'ADDED_OR_UPDATED', 'common', 'two'],
      ['peer', 'ADDED_OR_UPDATED', 'old', 'done'],
    ]);
  } finally {
    for (const sub of active) await sub.unsubscribe();
  }
}
