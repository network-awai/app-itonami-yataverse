import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { permittedAgentVersion } from '../worker/src/foundry-agent-definitions.mts';
import test from 'node:test';
import { registerHostedAgents, serveAgentSession } from '../worker/src/foundry-agent-sessions.mts';

const ontology = { apiName: 'test', rid: 'ri.ontology.main.ontology.session-test' };
const reader = { subject: 'test-reader', clientId: 'app' };
const version = '1.0.0';
const apiName = 'sessionTest';
const integer = { type: 'integer' };
const catalog = JSON.stringify([{
  ontology: ontology.rid, apiName, readers: [reader], writers: [reader], versions: [{
    version, createdTime: '2026-01-01T00:00:00Z', createdBy: 'test', agentStateType: integer,
    eventDefinitions: [
      { eventType: 'add', payloadType: integer },
      { eventType: 'end', payloadType: { type: 'nullable', wrappedType: integer } },
    ],
  }],
}]);

async function fixture(dispatch?: (task: () => Promise<void>) => void, pause?: () => Promise<void>) {
  const key = randomBytes(32).toString('base64url');
  let beforePut: (() => Promise<void>) | undefined;
  let saved: { etag: string; text: string } | undefined;
  let contention = false;
  const bucket = {
    async get() {
      return saved && { etag: saved.etag, size: saved.text.length, body: new Response(saved.text).body! };
    },
    async put(_path: string, text: string, options: { onlyIf: { etagMatches: string } | { etagDoesNotMatch: string } }) {
      const intervene = beforePut;
      beforePut = undefined;
      await intervene?.();
      if (contention || ('etagMatches' in options.onlyIf && options.onlyIf.etagMatches !== saved?.etag)) return null;
      return saved = { etag: crypto.randomUUID(), text };
    },
  };
  const received: string[] = [];
  const agents = registerHostedAgents([{
    ontology: ontology.rid, apiName, version, rid: 'ri.agent-engine..agent-definition.session-test',
    execution: dispatch ? 'queued' : 'inline',
    initialize: () => ({ data: 0 }),
    receive(state, event) {
      received.push(event.id);
      if (dispatch && event.id === 'failed') throw new Error('private handler failure');
      if (event.eventType === 'end') return { data: state.data, status: 'completed' };
      if (pause && received.length === 1) return pause().then(() => ({ data: 999 }));
      return { data: Number(state.data) + Number(event.payload) };
    },
  }]);
  let charges = 0;
  function call(route: Parameters<typeof serveAgentSession>[0], input: object, query = '') {
    const url = new URL('https://example.invalid/?preview=true' + query);
    return serveAgentSession(route, new Request(url), url, async () => new TextEncoder().encode(JSON.stringify(input)),
      catalog, bucket, key, ontology, reader, agents, async () => { charges++; }, dispatch);
  }
  const { id } = await call({ kind: 'create' }, {
    agent: { type: 'agentApiName', ontology: ontology.rid, agentApiName: apiName }, agentVersion: version, arguments: {},
  }) as { id: string };
  return {
    send: (eventId: string, payload?: number, eventType = 'add') =>
      call({ kind: 'sendEvent', id }, { event: { id: eventId, eventType, payload } }) as Promise<{
        result: { type: string; consistencyKey: string };
      }>,
    read: (key = '') => call({ kind: 'getSessionState', id }, {}, key ? '&consistencyKey=' + key : '') as Promise<{
      consistencyKey: string; agentState: { data: number }; status: { type: string };
    }>,
    received, charges: () => charges, race: (other: () => Promise<void>) => { beforePut = other; },
    blockWrites: (value: boolean) => { contention = value; },
  };
}

test('queued Agent retries preserve accepted order, recover a lost task and expose only applied keys', async () => {
  const tasks: (() => Promise<void>)[] = [];
  const session = await fixture(task => tasks.push(task));
  assert.deepEqual(await session.read(), { type: 'notReady' });
  assert.deepEqual(await session.send('first', 5), { result: { type: 'sessionNotReady' } });
  // Drop the create task and retry through an authorized state read.
  tasks.length = 0;
  assert.deepEqual(await session.read(), { type: 'notReady' });
  await tasks.shift()!();
  assert.equal((await session.read()).agentState.data, 0);
  const first = await session.send('first', 5);
  const second = await session.send('second', 7);
  assert.deepEqual(await session.send('first', 99), first);
  assert.notEqual(first.result.consistencyKey, second.result.consistencyKey);
  assert.deepEqual(await session.read(second.result.consistencyKey), { type: 'behind' });
  assert.equal((await session.read()).agentState.data, 0);
  assert.deepEqual(session.received, []);
  tasks.length = 0;
  assert.deepEqual(await session.read(first.result.consistencyKey), { type: 'behind' });
  await tasks.shift()!();
  assert.deepEqual(session.received, ['first', 'second']);
  assert.equal((await session.read(second.result.consistencyKey)).agentState.data, 12);
  assert.deepEqual(await session.send('second', 88), second);
});

test('queued Agent terminal and failed transitions resolve later keys without applying later events', async () => {
  for (const end of ['completed', 'failed']) {
    const tasks: (() => Promise<void>)[] = [];
    const session = await fixture(task => tasks.push(task));
    await tasks.shift()!();
    const terminal = await session.send(end, undefined, 'end');
    const later = await session.send('late', 5);
    await Promise.all(tasks.splice(0).map(task => task()));
    assert.deepEqual(session.received, [end]);
    const result = await session.read(later.result.consistencyKey);
    assert.equal(result.status.type, end);
    assert.equal(result.agentState.data, 0);
    assert.deepEqual(await session.send('late', 5), later);
    assert.deepEqual(await session.send(end, undefined, 'end'), terminal);
    await assert.rejects(session.send('extra', 5), { errorName: 'AgentSessionNotLive' });
  }
});

test('queued Agent recovery fences a late handler after an interrupted claim', async t => {
  const tasks: (() => Promise<void>)[] = [];
  const paused = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const session = await fixture(task => tasks.push(task), () => {
    paused.resolve();
    return release.promise;
  });
  await tasks.shift()!();
  const sent = await session.send('once', 7);
  const work = tasks.shift()!();
  await paused.promise;
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 31_000);
  assert.deepEqual(await session.read(sent.result.consistencyKey), { type: 'behind' });
  await tasks.shift()!();
  release.resolve();
  await work;
  const result = await session.read(sent.result.consistencyKey);
  assert.equal(result.agentState.data, 7);
  assert.deepEqual(session.received, ['once', 'once']);
  assert.deepEqual(await session.send('once', 3), sent);
});

test('queued Agent failed durable admission never invokes the transition or consumes its ID', async () => {
  const tasks: (() => Promise<void>)[] = [];
  const session = await fixture(task => tasks.push(task));
  await tasks.shift()!();
  session.blockWrites(true);
  await assert.rejects(session.send('retry', 3), { status: 503 });
  assert.deepEqual(tasks, []);
  session.blockWrites(false);
  const result = await session.send('retry', 4);
  await tasks.shift()!();
  assert.equal((await session.read(result.result.consistencyKey)).agentState.data, 4);
  assert.deepEqual(session.received, ['retry']);
});

test('a live Agent event rebases on the winning state and replays at its own consistency key', async () => {
  const session = await fixture();
  session.race(async () => { await session.send('winner', 3); });
  const next = await session.send('other', 2);
  assert.equal(next.result.type, 'accepted');
  assert.equal(session.charges(), 3);
  const state = await session.read(next.result.consistencyKey);
  assert.equal(state.agentState.data, 5);
  assert.equal(state.consistencyKey, next.result.consistencyKey);
  const first = await session.send('winner', 100);
  assert.notEqual(first.result.consistencyKey, next.result.consistencyKey);
  assert.equal((await session.read(first.result.consistencyKey)).agentState.data, 5);
  assert.deepEqual(await session.send('other', 10), next);
});

test('the same event winning a concurrent write cannot advance an Agent twice', async () => {
  const session = await fixture();
  let winner: unknown;
  session.race(async () => { winner = await session.send('same', 4); });
  const result = await session.send('same', 4);
  assert.deepEqual(result, winner);
  assert.equal((await session.read()).agentState.data, 4);
  assert.equal(session.received.length, 2, 'the losing attempt must not run again');
});

test('a concurrent terminal event fences a stale change but allows the original acknowledgement', async () => {
  const session = await fixture();
  let ended: unknown;
  session.race(async () => { ended = await session.send('done', undefined, 'end'); });
  await assert.rejects(session.send('late', 3), { errorName: 'AgentSessionNotLive' });
  assert.deepEqual(await session.send('done', undefined, 'end'), ended);
  const state = await session.read();
  assert.equal(state.status.type, 'completed');
  assert.equal(state.agentState.data, 0);
});

test('persistent contention is bounded and leaves the key and event ID available for retry', async () => {
  const session = await fixture();
  const initial = await session.read();
  session.blockWrites(true);
  await assert.rejects(session.send('retry', 1), { status: 503, errorName: 'AgentSessionStorageUnavailable' });
  assert.equal(session.received.length, 8);
  assert.deepEqual(await session.read(), initial);
  session.blockWrites(false);
  await assert.rejects(session.send('retry'), { status: 400, errorName: 'InvalidArgument' });
  assert.equal((await session.send('retry', 1)).result.type, 'accepted');
  assert.equal((await session.read()).agentState.data, 1);
});

test('omitted Agent metadata lists default to empty while malformed definitions fail closed', () => {
  const info = { version, createdTime: '2026-01-01T00:00:00Z', createdBy: 'test', agentStateType: integer };
  const read = (extra: object) => permittedAgentVersion(JSON.stringify([{
    ontology: ontology.rid, apiName, readers: [reader], versions: [{ ...info, ...extra }],
  }]), ontology.rid, reader, apiName, version);
  assert.deepEqual(read({}), { ...info, argumentDefinitions: [], eventDefinitions: [], contextItemDefinitions: [] });
  for (const field of ['argumentDefinitions', 'eventDefinitions', 'contextItemDefinitions']) {
    for (const value of [null, {}, [null]]) {
      assert.throws(() => read({ [field]: value }), { status: 503, errorName: 'AgentDefinitionsUnavailable' });
    }
  }
});
