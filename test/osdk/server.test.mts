// Loopback guard, authentication and persistence checks for the OSDK server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { createClient } from '@osdk/client';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { loadModels } from '../../src/osdk/models.mts';
import { deleteProbe } from './load.mts';

const root = fileURLToPath(new URL('../..', import.meta.url));

function raw(port: number, pathName: string, headers: Record<string, string>, method = 'GET', body?: string): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: pathName, method, headers }, (res) => {
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('binds loopback, requires the bearer token and a loopback Host header', async () => {
  const token = randomBytes(32).toString('base64url');
  const logged: string[] = [];
  const server = await startOsdkServer({ models: loadModels(['storage-worktree']), token, log: (entry) => logged.push(JSON.stringify(entry)) });
  try {
    assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    const host = `127.0.0.1:${server.port}`;
    assert.equal((await raw(server.port, '/api/v2/ontologies', { host })).status, 401);
    assert.equal((await raw(server.port, '/api/v2/ontologies', { host, authorization: 'Bearer wrong' })).status, 401);
    assert.equal((await raw(server.port, '/api/v2/ontologies', { host: `evil.example:${server.port}`, authorization: `Bearer ${token}` })).status, 421);
    const ok = await raw(server.port, '/api/v2/ontologies', { host, authorization: `Bearer ${token}` });
    assert.equal(ok.status, 200);
    assert.equal(JSON.parse(ok.text).data[0].apiName, 'storage-worktree');
    assert.equal((await raw(server.port, '/healthz', { host })).status, 200);
    const ws = new WebSocket(`ws://${host}/api/v2/ontologySubscriptions/ontologies/storage-worktree/streamSubscriptions`, ['Bearer-wrong']);
    const outcome = await new Promise((resolve) => { ws.on('open', () => resolve('open')); ws.on('error', () => resolve('rejected')); });
    assert.equal(outcome, 'rejected');
    assert.ok(!logged.some((line) => line.includes(token)), 'token appeared in the request log');
  } finally {
    await server.close();
  }
});

test('edits survive a restart through the data directory', async () => {
  const dataDir = path.join(root, '.agent-output', 'osdk-test-data', randomBytes(6).toString('hex'));
  mkdirSync(dataDir, { recursive: true });
  const token = randomBytes(32).toString('base64url');
  const headers = (port: number) => ({ host: `127.0.0.1:${port}`, authorization: `Bearer ${token}`, 'content-type': 'application/json' });
  try {
    let server = await startOsdkServer({ models: [deleteProbe()], token, dataDir });
    const created = await raw(server.port, '/api/v2/ontologies/delete-probe/actions/create-probe-item/apply', headers(server.port), 'POST',
      JSON.stringify({ parameters: { itemId: 'persisted', label: 'kept', weight: 3 }, options: { returnEdits: 'ALL' } }));
    assert.equal(created.status, 200, created.text);
    await server.close();
    assert.ok(readFileSync(path.join(dataDir, 'delete-probe', 'objects.json'), 'utf8').includes('persisted'));
    assert.ok(!readFileSync(path.join(dataDir, 'delete-probe', 'objects.json'), 'utf8').includes(token));
    server = await startOsdkServer({ models: [deleteProbe()], token, dataDir });
    const read = await raw(server.port, '/api/v2/ontologies/delete-probe/objects/ProbeItem/persisted', headers(server.port));
    assert.equal(read.status, 200);
    assert.equal(JSON.parse(read.text).weight, 3);
    await server.close();
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('official OSDK iterates grouped links across source object pages', async (t) => {
  const token = randomBytes(32).toString('base64url');
  const [model] = loadModels(['itonami-ui']);
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({
    ItonamiAppScreen: Array.from({ length: 1001 }, (_, index) => ({ screenId: `s${index}` })),
    ItonamiReviewItem: [
      { reviewId: 'r0', screenId: 's0' },
      { reviewId: 'r1000', screenId: 's1000' },
    ],
  });

  const requestTokens: Array<string | undefined> = [];
  const client = createClient(server.url, model.rid, async () => token, undefined, async (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname.endsWith('/objectSets/loadLinks')) {
      requestTokens.push((await request.clone().json()).pageToken);
    }
    return fetch(request);
  });
  const screen = { type: 'object', apiName: 'ItonamiAppScreen' } as any;
  const links = [];
  for await (const link of client(screen).experimental_asyncIterLinks(['reviews'])) links.push(link);
  assert.deepEqual(links, ['0', '1000'].map((suffix) => ({
    source: { $apiName: 'ItonamiAppScreen', $primaryKey: `s${suffix}` },
    target: { $apiName: 'ItonamiReviewItem', $primaryKey: `r${suffix}` },
    linkType: 'reviews',
  })));
  assert.equal(requestTokens.length, 2);
  assert.equal(requestTokens[0], undefined);
  assert.equal(typeof requestTokens[1], 'string');
  for await (const link of client(screen).where({ screenId: 's1' }).experimental_asyncIterLinks(['reviews'])) {
    assert.fail(`Unexpected link on an empty source: ${JSON.stringify(link)}`);
  }
});
