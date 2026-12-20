import { branchPrefix } from './branch-route.mts';
import type { createClient } from '@osdk/client';
import { matchSeriesRoute } from './time-series.mts';

type ClientArgs = Parameters<typeof createClient>;
type ExplicitOptions = NonNullable<ClientArgs[3]> & { UNSTABLE_DO_NOT_USE_BRANCH: string | null };

/**
 * Keep link subscriptions and time series reads on the branch selected by this OSDK client.
 * The official 2.96.0 and 2.105.0 clients omit branch for these requests.
 * Requires the Yataverse subscription route for branch sockets.
 * Pass null for the default branch. No state is shared between clients.
 *
 * const client = createClient(...branchClientArgs(baseUrl, ontologyRid, auth,
 *   { UNSTABLE_DO_NOT_USE_BRANCH: branchRid }));
 */
export function branchClientArgs(
  baseUrl: string, ontologyRid: ClientArgs[1], auth: ClientArgs[2], options: ExplicitOptions,
  dispatch: typeof fetch = fetch,
): [string, ClientArgs[1], ClientArgs[2], ExplicitOptions, typeof fetch] {
  const selected = options.UNSTABLE_DO_NOT_USE_BRANCH;
  if (selected !== null && (typeof selected !== 'string' || !selected.trim())) {
    throw new TypeError('An explicit branch or null is required');
  }
  const branch = selected === null ? null : selected.trim();
  const base = new URL(baseUrl);
  const prefix = base.pathname.endsWith('/') ? base.pathname : base.pathname + '/';
  const socketBase = new URL(base);
  if (branch !== null) socketBase.pathname = prefix + branchPrefix(branch);
  const transport: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    const url = new URL(request?.url ?? String(input));
    if (url.origin !== base.origin || !url.pathname.startsWith(prefix)) return dispatch(input, init);
    // Restore the original HTTP base before dispatching metadata, reads and writes.
    if (branch !== null && url.pathname.startsWith(socketBase.pathname)) {
      url.pathname = prefix + url.pathname.slice(socketBase.pathname.length);
    }
    const route = matchSeriesRoute(url.pathname.slice(prefix.length - 1));
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
    if (route && route[1] === await ontologyRid && method === (route[5].startsWith('stream') || route[5] === 'loadEntries' ? 'POST' : 'GET')) {
      const supplied = url.searchParams.getAll('branch');
      if (supplied.length > 1 || (supplied.length === 1 && supplied[0] !== branch)) {
        throw new TypeError('Conflicting time series branch');
      }
      if (branch !== null && !supplied.length) {
        url.search += (url.search ? '&' : '?') + 'branch=' + encodeURIComponent(branch);
      }
    }
    if (url.href === (request?.url ?? String(input))) return dispatch(input, init);
    if (request) return dispatch(new Request(url, request), init);
    return dispatch(typeof input === 'string' ? url.href : url, init);
  };
  return [branch === null ? baseUrl : socketBase.href, ontologyRid, auth,
    { ...options, UNSTABLE_DO_NOT_USE_BRANCH: branch }, transport];
}
