import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test, { type TestContext } from 'node:test';
import { createRequire } from 'node:module';
import { SubscriptionConnection, subscriptionLifecycle } from '../../src/osdk/subscription-connection.mts';

const { WebSocketServer } = createRequire(import.meta.url)('ws');

async function fixture(t: TestContext, onOpen?: () => void) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  t.after(() => {
    for (const socket of server.clients) socket.terminate();
    server.close();
  });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const peer = once(server, 'connection');
  const connection = new SubscriptionConnection(async () => [`ws://127.0.0.1:${address.port}`]);
  if (onOpen) connection.addEventListener('open', onOpen);
  const closes: unknown[] = [];
  connection.addEventListener('close', event => {
    const { code, reason, wasClean } = event as CloseEvent;
    closes.push({ code, reason, wasClean, state: connection.readyState, localTarget: event.target === connection });
  });
  await once(connection, 'open');
  const [socket] = await peer;
  return { socket, connection, closes, closed: once(connection, 'close') };
}

for (const [code, reason, wasClean] of [
  [1000, '終了', true],
  [1013, 'retry later', true],
  [1006, '', false],
] as const) {
  test(`established subscription reports peer close ${code} once with its details`, { timeout: 5000 }, async t => {
    const { socket, connection, closes, closed } = await fixture(t);
    if (wasClean) socket.close(code, reason);
    else socket.terminate();
    await closed;
    connection.close();
    assert.deepEqual(closes, [{ code, reason, wasClean, state: WebSocket.CLOSED, localTarget: true }]);
  });
}

test('closing an established connection locally forwards the peer acknowledgement just once', { timeout: 5000 }, async t => {
  const { connection, closes, closed } = await fixture(t);
  connection.close();
  connection.close();
  const [event] = await closed;
  assert.equal(event.wasClean, true);
  assert.equal(event.reason, '');
  assert.equal(connection.readyState, WebSocket.CLOSED);
  assert.equal(closes.length, 1);
});

test('local failure settles SDK requests without reporting a peer handshake to adapted callbacks', { timeout: 5000 }, async () => {
  const connection = new SubscriptionConnection(async () => { throw new Error('private provider failure'); });
  const observed: unknown[] = [];
  const lifecycle = subscriptionLifecycle({
    onOpen() { observed.push('peer'); },
    onError(event) { observed.push(event); },
    onClose(event) { observed.push(event); },
  });
  const closed = once(connection, 'close');
  connection.addEventListener('open', () => {
    lifecycle.onOpen!();
    connection.send(JSON.stringify({ id: 'pending', requests: [{}, {}] }));
  });
  connection.addEventListener('message', event => observed.push(JSON.parse((event as MessageEvent).data)));
  await closed;
  const rejected = { type: 'error', errors: [{ error: 'SubscriptionConnectionFailed', args: [] }] };
  assert.deepEqual(observed, [
    { type: 'error' }, { code: 1006, reason: '', wasClean: false },
    { type: 'subscribeResponses', id: 'pending', responses: [rejected, rejected] },
  ]);
});

test('a rejected connection does not change another lifecycle after dispatch', { timeout: 5000 }, async t => {
  const observed: unknown[] = [];
  const other = subscriptionLifecycle({
    onOpen() { observed.push('peer'); },
    onError(event) { observed.push(event.type); },
    onClose(event) { observed.push(event.code); },
  });
  const connection = new SubscriptionConnection(async () => { throw new Error(); });
  const closed = once(connection, 'close');
  const rejected = subscriptionLifecycle({
    onError() { queueMicrotask(() => other.onOpen!()); },
    onClose() { observed.push('failed'); },
  });
  connection.addEventListener('open', () => rejected.onOpen!());
  await closed;
  const { socket, connection: peer, closed: peerClosed } = await fixture(t, other.onOpen);
  peer.addEventListener('close', event => other.onClose!(event as CloseEvent));
  socket.close(1013);
  await peerClosed;
  other.onError!({ type: 'network' });
  assert.deepEqual(observed, ['failed', 'peer', 'peer', 1013, 'network']);
});

test('a denied subscription sends the credential once and never follows a redirect', { timeout: 5000 }, async t => {
  const attempts: string[] = [];
  const server = createServer();
  const credential = 'Bearer-' + randomUUID();
  server.on('upgrade', (request, socket) => {
    assert.ok(request.headers['sec-websocket-protocol'] === credential);
    attempts.push(request.url!);
    const status = request.url === '/redirect'
      ? '307 Temporary Redirect\r\nLocation: /unexpected' : '401 Unauthorized';
    socket.end('HTTP/1.1 ' + status + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  });
  server.listen(0, '127.0.0.1');
  t.after(() => { server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  for (const path of ['/redirect', '/denied']) {
    const connection = new SubscriptionConnection(async () => ['ws://127.0.0.1:' + address.port + path, [credential]]);
    const events: string[] = [];
    const lifecycle = subscriptionLifecycle({
      onOpen() { events.push('peer'); },
      onError() { events.push('error'); },
      onClose() { events.push('closed'); },
    });
    connection.addEventListener('open', () => lifecycle.onOpen!());
    await once(connection, 'close');
    assert.deepEqual(events, ['error', 'closed']);
  }
  assert.deepEqual(attempts, ['/redirect', '/denied']);
});

test('cancelling during the upgrade leaves no peer open or error', { timeout: 5000 }, async t => {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  t.after(() => { server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const socketSeen = once(server, 'upgrade');
  const connection = new SubscriptionConnection(async () => ['ws://127.0.0.1:' + address.port]);
  const events: string[] = [];
  for (const type of ['open', 'error', 'close']) connection.addEventListener(type, () => events.push(type));
  const [, socket] = await socketSeen;
  const disconnected = once(socket, 'end');
  socket.resume();
  connection.close();
  await disconnected;
  socket.destroy();
  assert.equal(connection.readyState, WebSocket.CLOSED);
  assert.deepEqual(events, []);
});
