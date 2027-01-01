import { isPrivateOrLoopbackHost } from './private-host.mts';

const REDIRECTS = [301, 302, 303, 307, 308];

/**
 * A GET or HEAD that asks before every request, also before those a redirect leads to. `fetch` with `redirect: 'follow'`
 * asks nobody: the request to the next address is out before the caller sees it. Only for Node: a browser does not show
 * where a redirect leads. Other methods do not follow a redirect.
 */
export async function fetchChecked(address: string, init: RequestInit = {}, check: (address: string) => void = onlyPublicHttps, send: (address: string, init: RequestInit) => Promise<Response> = fetch): Promise<Response> {
  const follows = /^(?:GET|HEAD)$/i.test(init.method ?? 'GET');
  let headers = init.headers;
  for (let next = address, left = 10; ; left--) {
    check(next);
    const response = await send(next, { ...init, ...(headers === undefined ? {} : { headers }), redirect: 'manual' });
    const location = REDIRECTS.includes(response.status) ? response.headers.get('location') : null;
    if (location === null) return response;
    await response.body?.cancel();
    if (!follows) throw new Error(`a redirect of a ${init.method} request is not followed`);
    if (left === 0) throw new Error('too many redirects');
    const to = new URL(location, next);
    if (headers !== undefined && to.origin !== new URL(next).origin) {
      // What belongs to the first origin stays there.
      headers = new Headers(headers);
      for (const own of ['authorization', 'cookie', 'proxy-authorization']) headers.delete(own);
    }
    next = to.href;
  }
}

export function onlyPublicHttps(address: string): void {
  onlyPublic(address, ['https:']);
}

/** Also http, for bytes that are checked against a hash afterwards (web seeds of a torrent). */
export function onlyPublicWeb(address: string): void {
  onlyPublic(address, ['https:', 'http:']);
}

function onlyPublic(address: string, protocols: string[]): void {
  const url = new URL(address);
  if (!protocols.includes(url.protocol) || isPrivateOrLoopbackHost(url.hostname)) throw new Error(`address refused: ${url.protocol}//${url.hostname}`);
}
