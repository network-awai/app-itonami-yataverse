import type { createClient } from '@osdk/client';
import { createClientWithSubscriptionConnection } from '@osdk/client/unstable-do-not-use';
import { SubscriptionConnection, withSubscriptionLifecycle } from './subscription-connection.mts';

type Args = Parameters<typeof createClient>;
const ontologyRid = /^ri\.[A-Za-z0-9._-]+$/;

/** Node 22+ OSDK client with lazy object subscription connections. Link subscriptions use the SDK's own transport. */
export function createObjectClient(...args: Args) {
  const [baseUrl, ontology, tokenProvider] = args;
  const base = new URL(baseUrl);
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(base.hostname);
  if (typeof ontology === 'string' && !ontologyRid.test(ontology)) throw new TypeError('Invalid ontology RID');
  if (base.username || base.password || base.search || base.hash ||
      !(base.protocol === 'https:' || (local && base.protocol === 'http:'))) {
    throw new TypeError('Expected an HTTPS or loopback HTTP stack URL without credentials, query or fragment');
  }
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  return withSubscriptionLifecycle(createClientWithSubscriptionConnection(() => new SubscriptionConnection(async active => {
    const rid = await ontology;
    if (!ontologyRid.test(rid)) throw new Error();
    if (!active()) return;
    const url = new URL('api/v2/ontologySubscriptions/ontologies/' + rid + '/streamSubscriptions', base);
    url.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
    const token = await tokenProvider();
    if (!token) throw new Error();
    return [url, ['Bearer-' + token]];
  }), ...args));
}

export { subscriptionLifecycle } from './subscription-connection.mts';
