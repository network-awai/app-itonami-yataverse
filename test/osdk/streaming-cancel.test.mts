import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { hostedQueryEvents, type QueryFunction } from '../../src/osdk/async-query.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { deleteProbe } from './load.mts';

const pending = {
  apiName: 'pending', rid: 'ri.function-registry.main.function.pending', version: '1.0.0',
  parameters: {}, output: { type: 'string' },
};

for (const endpoint of ['streamingExecute', 'streamingExecuteEvents']) {
  test(endpoint + ' cancels a pending ordinary Function before the first event', { timeout: 8000 }, async t => {
    const started = Promise.withResolvers<void>();
    const finished = Promise.withResolvers<boolean>();
    const release = Promise.withResolvers<void>();
    const token = randomBytes(32).toString('base64url');
    const server = await startOsdkServer({
      models: [deleteProbe()], seed: false, token,
      functions: [{
        ...pending,
        async execute(_, signal) {
          signal.addEventListener('abort', () => release.resolve(), { once: true });
          started.resolve();
          await release.promise;
          finished.resolve(signal.aborted);
          return 'late';
        },
      }],
    });
    const controller = new AbortController();
    t.after(async () => { controller.abort(); release.resolve(); await server.close(); });
    const response = fetch(new URL('/api/v2/functions/queries/pending/' + endpoint + '?preview=true', server.url), {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: '{}', signal: controller.signal,
    }).then(r => r.text());
    const aborted = assert.rejects(response, { name: 'AbortError' });
    await started.promise;
    controller.abort();
    await aborted;
    assert.equal(await Promise.race([finished.promise, delay(2000, false, { ref: false })]), true);
  });
}

test('a canceled stream does not start an ordinary Function or publish a late result', { timeout: 4000 }, async () => {
  let calls = 0;
  const started = Promise.withResolvers<AbortSignal>();
  const release = Promise.withResolvers<string>();
  const query: QueryFunction = {
    ...pending, execute(_, signal) { calls++; started.resolve(signal); return release.promise; },
  };
  const before = new AbortController();
  before.abort();
  const closed = hostedQueryEvents({ ...query, execute() { calls++; return 'wrong'; } }, {}, before.signal);
  assert.equal(await new Response(closed).text(), '');
  assert.equal(calls, 0);
  const stop = new AbortController();
  const body = hostedQueryEvents(query, {}, stop.signal);
  const result = new Response(body).text();
  const signal = await started.promise;
  stop.abort();
  assert.equal(signal.aborted, true);
  release.resolve('late');
  assert.equal(await result, '');
  assert.equal(calls, 1);
});

test('ordinary Function results remain a single event and failures never expose diagnostics', async () => {
  const query = { ...pending, execute: () => ['a', 'b'] };
  const batch = hostedQueryEvents(query, {});
  assert.equal(await new Response(batch).text(), 'data: {"type":"data","value":["a","b"]}\n\n');
  for (const execute of [() => { throw new Error('private'); }, () => 1n]) {
    const stream = hostedQueryEvents({ ...pending, execute }, {});
    const wire = await new Response(stream).text();
    assert.match(wire, /^data: [^\n]+\n\n$/);
    const error = JSON.parse(wire.slice(6));
    assert.equal(error.type, 'error');
    assert.equal(error.errorCode, 'INVALID_ARGUMENT');
    assert.equal(error.errorName, 'QueryRuntimeError');
    assert.match(error.errorInstanceId, /^[a-f0-9-]{36}$/);
    assert.deepEqual(error.parameters, {});
    assert.doesNotMatch(wire, /private|BigInt/);
  }
});
