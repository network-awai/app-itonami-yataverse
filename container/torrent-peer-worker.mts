// Control Worker for the Yataverse torrent peer Container.
//
// Separate Worker from yataverse-bytes (yataverse.com). It owns one Durable
// Object, TorrentPeerContainer, which starts the Container image on first use
// and forwards requests to its HTTP server on port 8080 through the
// @cloudflare/containers Container class. The Container is never directly
// reachable from the Internet; every call arrives through this Worker.
//
//   GET  /health
//   POST /torrent-peer/sync   owner token required
//        body: { torrentBase64, selectPaths?, chunkBytes?, recipientPublicKeyHex }
//        -> proxies the Container NDJSON stream verbatim
//
// The owner token is checked here, before the Container is started, so an
// unauthenticated caller cannot wake the Container or make it fetch anything.
// The token is compared in constant time, and with the secret unset the sync
// endpoint fails closed with 503.
//
// enableInternet is true because the Container must reach webseed origins.
// No outbound intercept is registered, so outbound HTTP goes directly from
// Cloudflare egress, never from the owner home IP. The Container only ever
// fetches url-list webseeds from the supplied file and returns wrapped
// ciphertext blocks; it never sees the Mac peer key.
//
// This uses the stable containers API paired with the classic wrangler
// containers config in wrangler.jsonc.
import { Container, getContainer } from '@cloudflare/containers';

export interface Env {
  TORRENT_PEER_CONTAINER: DurableObjectNamespace;
  TORRENT_PEER_CONTROL_TOKEN?: string;
}

export class TorrentPeerContainer extends Container<Env> {
  defaultPort = 8080;
  sleepAfter = '10m';
  enableInternet = true;
  envVars = {
    PORT: '8080',
  };
}

function timingSafeEqualString(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  let diff = ab.length ^ bb.length;
  const len = Math.max(ab.length, bb.length);
  for (let i = 0; i < len; i++) {
    diff |= (ab[i % Math.max(1, ab.length)] ?? 0) ^ (bb[i % Math.max(1, bb.length)] ?? 0);
  }
  return diff === 0;
}

function authorized(request: Request, env: Env): boolean {
  const expected = env.TORRENT_PEER_CONTROL_TOKEN ?? '';
  if (!expected) return false;
  const header = request.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return false;
  return timingSafeEqualString(token, expected);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/health') {
      return Response.json({ ok: true, service: 'yataverse-torrent-peer-control' });
    }
    if (request.method === 'POST' && url.pathname === '/torrent-peer/sync') {
      if (!env.TORRENT_PEER_CONTROL_TOKEN) {
        return Response.json({ error: 'torrent-peer-control-token-not-configured' }, { status: 503 });
      }
      if (!authorized(request, env)) {
        return Response.json({ error: 'unauthorized' }, { status: 401 });
      }
      const container = getContainer(env.TORRENT_PEER_CONTAINER as never, 'torrent-peer-1');
      return container.fetch(new Request('http://container/sync', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: request.body,
      }));
    }
    return Response.json({ error: 'not-found' }, { status: 404 });
  },
};
