import { once, EventEmitter } from 'node:events';
import type { TestContext } from 'node:test';
import type { Client, ObjectTypeDefinition } from '@osdk/client';

const item: ObjectTypeDefinition = { type: 'object', apiName: 'ProbeItem' };

export function watchItem(t: TestContext, client: Client, itemId: string) {
  const log: unknown[][] = [];
  const events = new EventEmitter();
  function record(...event: unknown[]) { log.push(event); events.emit('entry'); }
  const subscription = client(item).where({ itemId: { $eq: itemId } }).subscribe({
    // 2.95 reports another success when its peer registers.
    onSuccessfulSubscription() { if (!log.length) record('ready'); },
    onChange({ state, object }) { record(state, object.$primaryKey); },
    onOutOfDate() { record('refresh'); },
    onError({ error, subscriptionClosed }) { record('error', error, subscriptionClosed); },
  });
  t.after(() => subscription.unsubscribe());
  return { subscription, log, async wait(count: number) {
    while (log.length < count) await once(events, 'entry');
    return log;
  } };
}
