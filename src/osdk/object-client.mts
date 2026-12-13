import type { createClient } from '@osdk/client';
import { createClientWithSubscriptionConnection } from '@osdk/client/unstable-do-not-use';
import { objectConnection, subscriptionBase, withSubscriptionLifecycle } from './subscription-connection.mts';

type Args = Parameters<typeof createClient>;

/** Node 22+ OSDK client with lazy object subscription connections. Link subscriptions use the SDK's own transport. */
export function createObjectClient(...args: Args) {
  subscriptionBase(args[0], args[1]); // Reject invalid endpoints immediately for the explicit client.
  return withSubscriptionLifecycle(createClientWithSubscriptionConnection(() => objectConnection(args[0], args[1], args[2]), ...args));
}

export { subscriptionLifecycle } from './subscription-connection.mts';
