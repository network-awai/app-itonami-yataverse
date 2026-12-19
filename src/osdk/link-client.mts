import type { LinkTypeApiNamesFor, ObjectTypeDefinition } from '@osdk/api';
import { __EXPERIMENTAL__NOT_SUPPORTED_YET__linkSubscriptions as links, type LinkSubscription } from '@osdk/api/unstable';
import type { Client } from '@osdk/client';

// Two concurrent calls to the Node SDK can both create a socket before either
// stores it. Closing the losing socket while CONNECTING emits an unhandled error.
// Share only startup ordering, never a connection or credentials across clients.
const pending = new WeakMap<Client, Promise<void>>();

/**
 * Use this accessor for all link subscriptions on a given OSDK client.
 * Each registration waits for the previous acknowledgement or terminal error.
 * Established listeners stay live together. Cancellation silences callbacks
 * immediately. If startup is already in flight, cleanup waits for its result.
 */
export function linkSubscriptions(client: Client) {
  const sdk = client(links);
  function subscribeToLinks<const Q extends ObjectTypeDefinition, const L extends LinkTypeApiNamesFor<NoInfer<Q>>>(
    objectType: Q, args: LinkSubscription.Args<Q, L>,
  ) {
    if (!args.links.length || !args.objects.length) throw new TypeError('Expected at least one link and one object');
    const { listener } = args;
    const request = { links: [...args.links], objects: [...args.objects] };
    let cancelled = false;
    let handle: ReturnType<typeof sdk.subscribeToLinks> | undefined;
    let cleanup: Promise<void> | undefined;
    const previous = pending.get(client) ?? Promise.resolve();
    const started = previous.then(() => {
      if (cancelled) return;
      return new Promise<void>(resolve => {
        handle = sdk.subscribeToLinks(objectType, {
          ...request,
          listener: {
            onSuccessfulSubscription() {
              resolve();
              if (!cancelled) listener.onSuccessfulSubscription?.();
            },
            onError(event) {
              if (event.subscriptionClosed) resolve();
              if (!cancelled) listener.onError?.(event);
            },
            onOutOfDate(event) {
              if (!cancelled) listener.onOutOfDate?.(event);
            },
            onChange(event) {
              if (!cancelled) listener.onChange?.(event);
            },
          },
        });
      });
    });
    // A synchronous SDK failure must not poison later registrations.
    const ready = started.catch(error => {
      if (!cancelled) {
        try { listener.onError?.({ error, subscriptionClosed: true }); }
        catch { /* The listener failed too. Keep this client's queue usable. */ }
      }
    });
    pending.set(client, ready);
    void ready.then(() => {
      if (pending.get(client) === ready) pending.delete(client);
    });
    return {
      unsubscribe(): Promise<void> {
        cancelled = true;
        // Before registration nothing was sent. During startup we must keep
        // the SDK listener until it can safely release the connection.
        const active = handle;
        return cleanup ??= active ? ready.then(() => active.unsubscribe()) : Promise.resolve();
      },
    };
  }
  return { subscribeToLinks };
}
