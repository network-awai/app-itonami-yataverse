// CORS / preflight for React and Tauri WebView UIs (Yataverse item 538):
// an explicit Origin allowlist, preflights without the bearer token, and the
// Host (DNS-rebinding) and bearer checks unchanged for everything else.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { deleteProbe } from './load.mts';
import WebSocket from 'ws';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { isAllowedOrigin, PRODUCTION_WEB_ORIGINS } from '../../src/osdk/cors.mts';
import { loadModels } from '../../src/osdk/models.mts';

type Reply = { status: number; headers: Record<string, string | string[] | undefined>; text: string };

function raw(port: number, pathName: string, headers: Record<string, string>, method = 'GET', body?: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: pathName, method, headers }, (res) => {
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

const ALLOWED = [
  'http://127.0.0.1:5173',
  'http://127.0.0.1',
  'http://localhost:1420',
  'http://localhost:65535',
  'tauri://localhost',
  'http://tauri.localhost',
  ...PRODUCTION_WEB_ORIGINS,
];
const DENIED = [
  'https://localhost:5173', 'https://127.0.0.1:5173', 'http://localhost.evil.example', 'http://127.0.0.1.evil.example:5173',
  'http://evil.example', 'https://evil.example', 'null', '*', '', 'tauri://evil', 'tauri://localhost:1',
  'http://tauri.localhost:8080', 'https://tauri.localhost',
  'http://localhost:5173/', 'http://localhost:0', 'http://[::1]:5173', 'HTTP://LOCALHOST:5173',
  'http://yataverse.com', 'https://sub.yataverse.com', 'https://yataverse.com.evil.example',
  'https://yataverse.com:443', 'https://yataverse.com/', 'https://YATAVERSE.COM',
  'http://awai.network', 'https://sub.awai.network',
];

test('isAllowedOrigin is an exact allowlist covering all 14 production web origins', () => {
  assert.equal(PRODUCTION_WEB_ORIGINS.length, 14);
  for (const origin of ALLOWED) assert.ok(isAllowedOrigin(origin), origin);
  for (const origin of DENIED) assert.ok(!isAllowedOrigin(origin), origin);
});

test('preflight: allowed origins are answered without a bearer token, echoed, never *', async () => {
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: loadModels(['storage-worktree']), token });
  try {
    const host = `127.0.0.1:${server.port}`;
    for (const origin of ALLOWED) {
      for (const path of [
        '/api/v2/ontologies',
        '/api/v2/ontologies/storage-worktree/objectSets/loadObjects',
        '/api/v2/ontologies/storage-worktree/actions/x/apply',
        '/api/v2/sqlQueries/executeOntology',
      ]) {
        const reply = await raw(server.port, path, {
          host, origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization, content-type, fetch-user-agent',
        }, 'OPTIONS');
        assert.equal(reply.status, 204, `${origin} ${path}`);
        assert.equal(reply.headers['access-control-allow-origin'], origin);
        assert.match(String(reply.headers.vary), /\bOrigin\b/);
        assert.equal(reply.headers['access-control-allow-methods'], 'GET, POST');
        assert.equal(reply.headers['access-control-allow-headers'], 'Authorization, Content-Type, Fetch-User-Agent, X-OSDK-Request-Context');
        assert.equal(reply.headers['access-control-allow-credentials'], undefined);
        assert.equal(reply.text, '');
      }
    }
    const pna = await raw(server.port, '/api/v2/ontologies', {
      host, origin: 'tauri://localhost', 'access-control-request-method': 'GET', 'access-control-request-private-network': 'true',
    }, 'OPTIONS');
    assert.equal(pna.headers['access-control-allow-private-network'], 'true');
  } finally {
    await server.close();
  }
});

test('denied origins get no ACAO on preflights, reads, errors or WebSocket upgrades', async () => {
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: loadModels(['storage-worktree']), token });
  try {
    const host = `127.0.0.1:${server.port}`;
    for (const origin of DENIED.filter(Boolean)) {
      const preflight = await raw(server.port, '/api/v2/ontologies', { host, origin, 'access-control-request-method': 'GET' }, 'OPTIONS');
      assert.equal(preflight.status, 403, origin);
      assert.equal(preflight.headers['access-control-allow-origin'], undefined, origin);
      assert.match(String(preflight.headers.vary), /\bOrigin\b/);
      // Even with the right token, a page on another origin cannot use it.
      const read = await raw(server.port, '/api/v2/ontologies', { host, origin, authorization: `Bearer ${token}` });
      assert.equal(read.status, 403, origin);
      assert.equal(JSON.parse(read.text).errorName, 'OriginNotAllowed');
      assert.equal(read.headers['access-control-allow-origin'], undefined, origin);
    }
    const ws = new WebSocket(`ws://${host}/api/v2/ontologySubscriptions/ontologies/storage-worktree/streamSubscriptions`, [`Bearer-${token}`], { origin: 'https://evil.example' });
    const outcome = await new Promise<string>((resolve) => {
      ws.on('open', () => resolve('open'));
      ws.on('unexpected-response', (_req, res) => resolve(`status ${res.statusCode}`));
      ws.on('error', () => resolve('rejected'));
    });
    assert.equal(outcome, 'status 403');
  } finally {
    await server.close();
  }
});

test('allowed origins still need the bearer token and a loopback Host; responses carry the echoed ACAO', async () => {
  const token = randomBytes(32).toString('base64url');
  const logged: string[] = [];
  const server = await startOsdkServer({ models: loadModels(['storage-worktree']), token, log: (entry) => logged.push(JSON.stringify(entry)) });
  try {
    const host = `127.0.0.1:${server.port}`;
    const origin = 'http://localhost:5173';
    const anonymous = await raw(server.port, '/api/v2/ontologies', { host, origin });
    assert.equal(anonymous.status, 401);
    assert.equal(anonymous.headers['access-control-allow-origin'], origin, 'the browser can read the 401');
    assert.equal((await raw(server.port, '/api/v2/ontologies', { host, origin, authorization: 'Bearer wrong' })).status, 401);
    const ok = await raw(server.port, '/api/v2/ontologies', { host, origin, authorization: `Bearer ${token}` });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers['access-control-allow-origin'], origin);
    assert.match(String(ok.headers.vary), /\bOrigin\b/);
    // DNS rebinding: a rebound name carries its own Host header, for preflights too.
    for (const method of ['GET', 'OPTIONS']) {
      const rebound = await raw(server.port, '/api/v2/ontologies', {
        host: `evil.example:${server.port}`, origin, authorization: `Bearer ${token}`, 'access-control-request-method': 'GET',
      }, method);
      assert.equal(rebound.status, 421, method);
    }
    // Without an Origin header nothing changes for CLI and Node clients.
    const cli = await raw(server.port, '/api/v2/ontologies', { host, authorization: `Bearer ${token}` });
    assert.equal(cli.status, 200);
    assert.equal(cli.headers['access-control-allow-origin'], undefined);
    assert.equal((await raw(server.port, '/api/v2/ontologies', { host }, 'OPTIONS')).status, 405);
    // WebSocket: an allowed Origin still needs the Bearer- subprotocol token.
    const open = (protocol: string) => new Promise<string>((resolve) => {
      const ws = new WebSocket(`ws://${host}/api/v2/ontologySubscriptions/ontologies/storage-worktree/streamSubscriptions`, [protocol], { origin: 'tauri://localhost' });
      ws.on('open', () => { ws.close(); resolve('open'); });
      ws.on('unexpected-response', (_req, res) => resolve(`status ${res.statusCode}`));
      ws.on('error', () => resolve('rejected'));
    });
    assert.equal(await open('Bearer-wrong'), 'status 401');
    assert.equal(await open(`Bearer-${token}`), 'open');
    assert.ok(!logged.some((line) => line.includes(token)), 'token appeared in the request log');
  } finally {
    await server.close();
  }
});

test('browser SDK can preflight fullMetadata with request context but still needs an allowed origin and bearer', async () => {
  const model = deleteProbe();
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  try {
    const path = '/api/v2/ontologies/' + model.rid + '/objectTypes/ProbeItem/fullMetadata?preview=true';
    const origin = 'http://127.0.0.1:5173';
    const names = ['authorization', 'content-type', 'fetch-user-agent', 'x-osdk-request-context'];
    const preflight = (origin: string) => raw(server.port, path, {
      origin, 'access-control-request-method': 'GET', 'access-control-request-headers': names.join(', '),
    }, 'OPTIONS');
    const reply = await preflight(origin);
    assert.equal(reply.status, 204);
    assert.equal(reply.headers['access-control-allow-origin'], origin);
    const allowed = String(reply.headers['access-control-allow-headers']).toLowerCase().split(/,\s*/);
    assert.deepEqual(allowed.sort(), names);
    const refused = await preflight('https://other.example');
    assert.equal(refused.status, 403);
    assert.equal(refused.headers['access-control-allow-origin'], undefined);
    const headers = { origin, 'x-osdk-request-context': '{}', 'fetch-user-agent': 'test', 'content-type': 'application/json' };
    assert.equal((await raw(server.port, path, headers)).status, 401);
    assert.equal((await raw(server.port, path, { ...headers, authorization: 'Bearer wrong' })).status, 401);
    const metadata = await raw(server.port, path, { ...headers, authorization: 'Bearer ' + token });
    assert.equal(metadata.status, 200);
    assert.equal(metadata.headers['access-control-allow-origin'], origin);
  } finally {
    await server.close();
  }
});
