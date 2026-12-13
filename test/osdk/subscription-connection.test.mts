import assert from 'node:assert/strict';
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
