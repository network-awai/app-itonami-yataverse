import type { createClient } from '@osdk/client';
import { TIME_SERIES_ROUTE } from './time-series.mts';

type ClientArgs = Parameters<typeof createClient>;
type ExplicitOptions = NonNullable<ClientArgs[3]> & { UNSTABLE_DO_NOT_USE_BRANCH: string | null };

/**
 * Keep numeric, string and sensor reads on the branch selected by this OSDK client.
 * The official 2.96.0 and 2.105.0 clients omit branch for these requests.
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
  const fetchSeries: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    const url = new URL(request?.url ?? String(input));
    if (url.origin !== base.origin || !url.pathname.startsWith(prefix)) return dispatch(input, init);
    const route = TIME_SERIES_ROUTE.exec(url.pathname.slice(prefix.length - 1));
    if (!route || route[1] !== await ontologyRid) return dispatch(input, init);
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
    const operation = route[5];
    if (method !== (operation.startsWith('stream') ? 'POST' : 'GET')) return dispatch(input, init);

    const supplied = url.searchParams.getAll('branch');
    if (supplied.length > 1 || (supplied.length === 1 && supplied[0] !== branch)) {
      throw new TypeError('Conflicting time series branch');
    }
    if (branch === null || supplied.length) return dispatch(input, init);
    // Preserve the encoding of all existing parameters, including SDK metadata.
    url.search += (url.search ? '&' : '?') + 'branch=' + encodeURIComponent(branch);
    if (request) return dispatch(new Request(url, request), init);
    return dispatch(typeof input === 'string' ? url.href : url, init);
  };
  return [baseUrl, ontologyRid, auth, { ...options, UNSTABLE_DO_NOT_USE_BRANCH: branch }, fetchSeries];
}
