import { __EXPERIMENTAL__NOT_SUPPORTED_YET__linkSubscriptions as linkSubscriptions } from '@osdk/api/unstable';
import type { Client, ObjectTypeDefinition } from '@osdk/client';

// Wait for a known final edge on each socket, without relying on relative delivery times.
export function watchLinks(client: Client, parent: ObjectTypeDefinition, objects: string[], link: string,
  lastState: 'ADDED' | 'REMOVED', lastKey: string) {
  const events: unknown[] = [];
  let active = false;
  let opened!: () => void;
  let failed!: (error: unknown) => void;
  const ready = new Promise<void>((resolve, reject) => { opened = resolve; failed = reject; });
  let finished!: () => void;
  let interrupted!: (error: unknown) => void;
  const done = new Promise<void>((resolve, reject) => { finished = resolve; interrupted = reject; });
  const subscription = client(linkSubscriptions).subscribeToLinks(parent, {
    objects, links: [link], listener: {
      onSuccessfulSubscription() { active = true; opened(); },
      onChange({ state, source, target }) {
        events.push([state, source.$primaryKey, target.$primaryKey]);
        if (state === lastState && target.$primaryKey === lastKey) finished();
      },
      onError({ error }) { (active ? interrupted : failed)(error); },
    },
  });
  return { ready, done, events, subscription };
}
