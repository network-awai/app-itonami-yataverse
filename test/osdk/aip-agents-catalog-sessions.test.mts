import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import {
  AIP_AGENTS_MAX_SESSIONS_PER_AGENT,
  AIP_AGENTS_ROOT,
  AIP_AGENTS_SESSION_TTL_MS,
  STUDIO_READ_SCOPE,
  STUDIO_WRITE_SCOPE,
  createMemoryAipAgentsSessionStore,
} from '../../src/osdk/aip-agents.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import {
  AIP_AGENTS_CLIENT_ID,
  AIP_AGENTS_ISSUER,
  AIP_PRIMARY_AGENT_RID,
  AIP_SECONDARY_AGENT_RID,
  assertAipAgentsCatalogSessionsClients,
  buildAipAgentsCatalogFixture,
} from '../foundry/aip-agents-catalog-sessions.mts';
import { deleteProbe } from './load.mts';

test('AIP Agents 1/2 (8 ops: catalog, versions, session CRUD & listing) contract matches across three official TypeScript clients on Node', async t => {
  await assertAipAgentsCatalogSessionsClients(t, async version => {
    const token = randomBytes(32).toString('base64url');
    const subject = `aip-agents-parity-${version}`;
    const server = await startOsdkServer({
      models: [deleteProbe()],
      token,
      seed: false,
      aipAgents: {
        agents: buildAipAgentsCatalogFixture([subject]),
        principal: { issuer: AIP_AGENTS_ISSUER, subject, clientId: AIP_AGENTS_CLIENT_ID },
        scopes: [STUDIO_READ_SCOPE, STUDIO_WRITE_SCOPE],
      },
    });
    return {
      base: server.url,
      token,
      transport: fetch,
      close: () => server.close(),
    };
  });
});

test('Node AIP Agents 1/2 enforces CORS, scopes, unconfigured/malformed catalog, body cap, session cap, TTL, isolation, and resident gate', async t => {
  const token = randomBytes(32).toString('base64url');

  // 1. Unconfigured aipAgents: allSessions -> empty list, specific agent -> 404, CORS preflight exact methods
  const minimal = await startOsdkServer({
    models: [deleteProbe()],
    token,
    seed: false,
  });
  t.after(() => minimal.close());

  for (const [path, method, expectedAllow] of [
    [`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}`, 'GET', 'GET'],
    [`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/agentVersions`, 'GET', 'GET'],
    [`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/agentVersions/2.0`, 'GET', 'GET'],
    [`${AIP_AGENTS_ROOT}/allSessions`, 'GET', 'GET'],
    [`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions`, 'POST', 'GET, POST'],
    [`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions/ri.aip-agents..session.00000000-0000-4000-8000-000000000000`, 'DELETE', 'GET, DELETE'],
  ] as const) {
    const preflight = await fetch(new URL(path, minimal.url), {
      method: 'OPTIONS',
      headers: {
        origin: 'http://localhost:5173',
        'access-control-request-method': method,
        'access-control-request-headers': 'authorization, content-type',
      },
    });
    assert.equal(preflight.status, 204, `preflight ${method} ${path}`);
    assert.equal(preflight.headers.get('access-control-allow-methods'), expectedAllow);
  }

  const emptyAll = await fetch(new URL(`${AIP_AGENTS_ROOT}/allSessions?preview=true`, minimal.url), {
    headers: { authorization: 'Bearer ' + token },
  });
  assert.equal(emptyAll.status, 200);
  assert.deepEqual(await emptyAll.json(), { data: [] });

  const missingAgent = await fetch(new URL(`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}?preview=true`, minimal.url), {
    headers: { authorization: 'Bearer ' + token },
  });
  assert.equal(missingAgent.status, 404);
  assert.equal((await missingAgent.json()).errorName, 'AgentNotFound');

  // 2. Malformed catalog string -> 503 AipStudioUnavailable
  const broken = await startOsdkServer({
    models: [deleteProbe()],
    token,
    seed: false,
    aipAgents: {
      agents: '{not-json',
      principal: { issuer: AIP_AGENTS_ISSUER, subject: 'broken', clientId: AIP_AGENTS_CLIENT_ID },
    },
  });
  t.after(() => broken.close());
  const unavailable = await fetch(new URL(`${AIP_AGENTS_ROOT}/allSessions?preview=true`, broken.url), {
    headers: { authorization: 'Bearer ' + token },
  });
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).errorName, 'AipStudioUnavailable');

  // 3. OAuth scope enforcement: read-only vs write-only
  const readOnlyServer = await startOsdkServer({
    models: [deleteProbe()],
    token,
    seed: false,
    aipAgents: {
      agents: buildAipAgentsCatalogFixture(['scope-user']),
      principal: { issuer: AIP_AGENTS_ISSUER, subject: 'scope-user', clientId: AIP_AGENTS_CLIENT_ID },
      scopes: [STUDIO_READ_SCOPE],
    },
  });
  t.after(() => readOnlyServer.close());
  assert.equal((await fetch(new URL(`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}?preview=true`, readOnlyServer.url), {
    headers: { authorization: 'Bearer ' + token },
  })).status, 200);
  const deniedAll = await fetch(new URL(`${AIP_AGENTS_ROOT}/allSessions?preview=true`, readOnlyServer.url), {
    headers: { authorization: 'Bearer ' + token },
  });
  assert.equal(deniedAll.status, 403);
  assert.match(deniedAll.headers.get('www-authenticate') ?? '', /scope="api:aip-agents-write"/);
  assert.equal((await deniedAll.json()).errorName, 'PermissionDenied');
  const deniedCreate = await fetch(new URL(`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions?preview=true`, readOnlyServer.url), {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(deniedCreate.status, 403);
  assert.match(deniedCreate.headers.get('www-authenticate') ?? '', /scope="api:aip-agents-write"/);

  const writeOnlyServer = await startOsdkServer({
    models: [deleteProbe()],
    token,
    seed: false,
    aipAgents: {
      agents: buildAipAgentsCatalogFixture(['scope-user']),
      principal: { issuer: AIP_AGENTS_ISSUER, subject: 'scope-user', clientId: AIP_AGENTS_CLIENT_ID },
      scopes: [STUDIO_WRITE_SCOPE],
    },
  });
  t.after(() => writeOnlyServer.close());
  const deniedRead = await fetch(new URL(`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}?preview=true`, writeOnlyServer.url), {
    headers: { authorization: 'Bearer ' + token },
  });
  assert.equal(deniedRead.status, 403);
  assert.match(deniedRead.headers.get('www-authenticate') ?? '', /scope="api:aip-agents-read"/);

  // 4. Body size cap (413), session cap (64 -> 429), 24h TTL expiry, and cross-principal isolation
  let clockMs = Date.parse('2026-12-15T00:00:00.000Z');
  const sharedStore = createMemoryAipAgentsSessionStore(() => new Date(clockMs));
  const catalog = buildAipAgentsCatalogFixture(['owner-a', 'owner-b']);

  const serverA = await startOsdkServer({
    models: [deleteProbe()],
    token,
    seed: false,
    aipAgents: {
      agents: catalog,
      principal: { issuer: AIP_AGENTS_ISSUER, subject: 'owner-a', clientId: AIP_AGENTS_CLIENT_ID },
      scopes: [STUDIO_READ_SCOPE, STUDIO_WRITE_SCOPE],
      now: () => new Date(clockMs),
      store: sharedStore,
    },
  });
  t.after(() => serverA.close());

  const serverB = await startOsdkServer({
    models: [deleteProbe()],
    token,
    seed: false,
    aipAgents: {
      agents: catalog,
      principal: { issuer: AIP_AGENTS_ISSUER, subject: 'owner-b', clientId: AIP_AGENTS_CLIENT_ID },
      scopes: [STUDIO_READ_SCOPE, STUDIO_WRITE_SCOPE],
      now: () => new Date(clockMs),
      store: sharedStore,
    },
  });
  t.after(() => serverB.close());

  // 413 RequestBodyTooLarge (> 64 KiB)
  const huge = await fetch(new URL(`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions?preview=true`, serverA.url), {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ agentVersion: 'x'.repeat(70 * 1024) }),
  });
  assert.equal(huge.status, 413);
  assert.equal((await huge.json()).errorName, 'RequestBodyTooLarge');

  // Create 2 sessions for owner-a -> verify owner-b cannot see them or reuse owner-a's pageToken
  const createdA1 = await (await fetch(new URL(`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions?preview=true`, serverA.url), {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: '{}',
  })).json();
  clockMs += 10;
  await fetch(new URL(`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions?preview=true`, serverA.url), {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: '{}',
  });
  const pageA = await (await fetch(new URL(`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions?preview=true&pageSize=1`, serverA.url), {
    headers: { authorization: 'Bearer ' + token },
  })).json();
  assert.ok(pageA.nextPageToken);

  assert.equal((await fetch(new URL(`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions/${createdA1.rid}?preview=true`, serverB.url), {
    headers: { authorization: 'Bearer ' + token },
  })).status, 404);
  const crossToken = await fetch(new URL(`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions?preview=true&pageToken=${encodeURIComponent(pageA.nextPageToken)}`, serverB.url), {
    headers: { authorization: 'Bearer ' + token },
  });
  assert.equal(crossToken.status, 400);
  assert.equal((await crossToken.json()).errorName, 'InvalidPageToken');

  // Session cap: 64 sessions on secondary agent -> 65th fails with 429 AipStudioSessionLimit
  for (let i = 0; i < AIP_AGENTS_MAX_SESSIONS_PER_AGENT; i++) {
    const res = await fetch(new URL(`${AIP_AGENTS_ROOT}/${AIP_SECONDARY_AGENT_RID}/sessions?preview=true`, serverA.url), {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(res.status, 200, `session ${i}`);
  }
  const overCap = await fetch(new URL(`${AIP_AGENTS_ROOT}/${AIP_SECONDARY_AGENT_RID}/sessions?preview=true`, serverA.url), {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(overCap.status, 429);
  assert.equal((await overCap.json()).errorName, 'AipStudioSessionLimit');

  // 24h TTL expiry
  clockMs += AIP_AGENTS_SESSION_TTL_MS + 1;
  const expiredAll = await (await fetch(new URL(`${AIP_AGENTS_ROOT}/allSessions?preview=true`, serverA.url), {
    headers: { authorization: 'Bearer ' + token },
  })).json();
  assert.deepEqual(expiredAll, { data: [] });

  // 5. Resident profile does not expose AIP Agents routes
  const resident = await startOsdkServer({
    models: [deleteProbe()],
    token,
    seed: false,
    profile: 'resident',
    aipAgents: {
      agents: catalog,
      principal: { issuer: AIP_AGENTS_ISSUER, subject: 'owner-a', clientId: AIP_AGENTS_CLIENT_ID },
    },
  });
  t.after(() => resident.close());
  const residentRes = await fetch(new URL(`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}?preview=true`, resident.url), {
    headers: { authorization: 'Bearer ' + token },
  });
  assert.equal(residentRes.status, 404);
});
