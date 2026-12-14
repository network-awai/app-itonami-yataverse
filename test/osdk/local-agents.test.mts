import test from 'node:test';
import { directClients } from '../foundry/direct-client-versions.mts';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createClient } from '@osdk/client';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { generateToken } from '../../src/osdk/token.mts';
import { deleteProbe } from './load.mts';

test('official OSDK loopback Agent sessions survive restart and enforce grants, event identity and consistency', t =>
  exerciseAgentsessions(t, createClient));
for (const sdk of directClients) {
  test(sdk.name + ' loopback Agent sessions', t => exerciseAgentsessions(t,
    sdk.createClient as unknown as typeof createClient));
}

async function exerciseAgentsessions(t: import('node:test').TestContext,
  createClient: typeof import('@osdk/client').createClient,
) {
  const directory = mkdtempSync(join(tmpdir(), 'agent-probe-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const model = deleteProbe(), token = generateToken(), key = randomBytes(32).toString('base64url');
  const ontology = model.rid;
  const agent = { type: 'agent', apiName: 'counterAgent', version: '1.0.0' } as const;
  const owner = { subject: 'session-owner', clientId: 'test-app' };
  const other = { ...owner, clientId: 'other-app' };
  const name = { name: 'name', dataType: { type: 'string' }, requirement: { type: 'required' } };
  const integer = { type: 'integer' };
  const metadata = {
    version: agent.version, createdTime: '2026-12-12T00:00:00Z', createdBy: 'test', argumentDefinitions: [name],
    agentStateType: { type: 'struct', fields: [name, { name: 'count', dataType: integer }] },
    eventDefinitions: [{ eventType: 'add', payloadType: integer }], contextItemDefinitions: [],
  };
  const open = (principal = owner, write = true, writers = [owner]) => startOsdkServer({
    models: [deleteProbe()], seed: false, token,
    agents: { ontologyRid: ontology, principal, scopes: write ? ['api:agents-read', 'api:agents-write'] : ['api:agents-read'],
      definitions: JSON.stringify([{ ontology, apiName: agent.apiName, versions: [metadata], readers: [owner, other], writers }]),
      sessions: { directory, key, agents: [{
        ...agent, ontology, rid: 'ri.agent-engine.main.agent-definition.counter',
        initialize: args => ({ data: { name: args.name, count: 0 } }),
        receive(state, event) {
          const data = state.data as { name: string; count: number };
          return { data: { ...data, count: data.count + Number(event.payload) } };
        },
      }] },
    },
  });
  let server = await open();
  t.after(() => server.close());
  const seen = new Set<string>();
  const sdk = () => createClient(server.url, ontology, async () => token, undefined, async (input, init) => {
    const req = new Request(input, init);
    seen.add(req.method + ' ' + new URL(req.url).pathname);
    return fetch(req);
  })(agent);
  const created = await sdk().experimental_createSession({ name: 'private-session-text' });
  const session = '/api/v2/agents/agentSessions/' + created.id;
  const poll = { $pollIntervalMs: 5, $timeoutMs: 1500 };
  const read = async () => (await sdk().experimental_getSession(created.id)).experimental_getState(poll);
  await created.experimental_sendEvent({ add: 2 }, poll);
  assert.deepEqual((await read()).agentState.data, { name: 'private-session-text', count: 2 });
  for (const route of ['GET /api/v2/agents/agentDefinitions/counterAgent/versions/1.0.0',
    'POST /api/v2/agents/agentSessions', 'GET ' + session, 'GET ' + session + '/getSessionState', 'POST ' + session + '/sendEvent']) {
    assert.ok(seen.has(route), route);
  }
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  const send = async (id: string) => fetch(new URL(session + '/sendEvent?preview=true', server.url), {
    method: 'POST', headers, body: JSON.stringify({ event: { id, eventType: 'add', payload: 3 } }),
  });
  const [left, right] = await Promise.all([send('duplicate'), send('duplicate')]);
  assert.equal(left.status, 200);
  const once = await left.json();
  assert.deepEqual(await right.json(), once);
  await Promise.all(['one', 'two'].map(async id => assert.equal((await send(id)).status, 200)));
  const ahead = Buffer.from(JSON.stringify({ sequenceNumber: 42 })).toString('base64url');
  const state = new URL(session + '/getSessionState?preview=true&consistencyKey=cK_v1_' + ahead, server.url);
  assert.deepEqual(await (await fetch(state, { headers })).json(), { type: 'behind' });
  await server.close();
  const storage = readFileSync(join(directory, 'osdk-envelopes', 'sealed.sqlite'));
  assert.ok(storage.length > 0 && !storage.includes('private-session-text') && !storage.includes('session-owner'));
  server = await open();
  assert.deepEqual((await read()).agentState.data, { name: 'private-session-text', count: 11 });
  assert.deepEqual(await (await send('duplicate')).json(), once);
  await server.close();
  server = await open(other);
  await assert.rejects(sdk().experimental_getSession(created.id), { statusCode: 404, errorName: 'AgentSessionNotFound' });
  await server.close();
  server = await open(owner, true, []);
  assert.equal((await send('duplicate')).status, 403);
  await server.close();
  server = await open(owner, false);
  await assert.rejects(sdk().experimental_createSession({ name: 'blocked' }), { statusCode: 403, errorName: 'CreateAgentSessionPermissionDenied' });
  assert.equal((await send('blocked')).status, 403);
  assert.deepEqual((await read()).agentState.data, { name: 'private-session-text', count: 11 });
}
