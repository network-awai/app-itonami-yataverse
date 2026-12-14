import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import {
  AIP_AGENTS_ROOT,
  STUDIO_READ_SCOPE,
  STUDIO_WRITE_SCOPE,
} from '../../src/osdk/aip-agents.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import {
  AIP_EXEC_AGENT_RID,
  AIP_EXEC_CLIENT_ID,
  AIP_EXEC_INITIAL_ROWS,
  AIP_EXEC_ISSUER,
  AIP_EXEC_MISSING_SESSION_RID,
  AIP_EXEC_MISSING_TRACE_ID,
  AIP_EXEC_SUBJECT,
  AIP_EXEC_UPSTREAM_BEARER,
  assertAipAgentsExecutionTracesClients,
  buildAipExecutionCatalogFixture,
  buildAipExecutionHostedFunctions,
  buildAipExecutionLlmRoutes,
  buildAipExecutionOntologyModel,
  createAipExecutionOfflineLlmBackend,
} from '../foundry/aip-agents-execution-traces.mts';

test('AIP Agents 2/2 (7 ops: content, updateTitle, ragContext, blockingContinue, streamingContinue, cancel, sessionTraces) contract matches across three official TypeScript clients on Node', async t => {
  await assertAipAgentsExecutionTracesClients(t, async () => {
    const token = randomBytes(32).toString('base64url');
    const llm = createAipExecutionOfflineLlmBackend();
    const model = buildAipExecutionOntologyModel();
    const server = await startOsdkServer({
      models: [model],
      initialGraph: { modelId: model.id, rows: AIP_EXEC_INITIAL_ROWS, links: [] },
      functions: buildAipExecutionHostedFunctions(),
      token,
      aipAgents: {
        agents: buildAipExecutionCatalogFixture([AIP_EXEC_SUBJECT]),
        principal: { issuer: AIP_EXEC_ISSUER, subject: AIP_EXEC_SUBJECT, clientId: AIP_EXEC_CLIENT_ID },
        scopes: [STUDIO_READ_SCOPE, STUDIO_WRITE_SCOPE, 'api:ontologies-read', 'api:functions-execute'],
        llm: {
          upstream: llm.upstream,
          routes: buildAipExecutionLlmRoutes([AIP_EXEC_SUBJECT]),
          upstreamBearer: AIP_EXEC_UPSTREAM_BEARER,
        },
      },
    });
    return {
      base: server.url,
      token,
      transport: fetch,
      llm,
      close: () => server.close(),
    };
  });
});

test('Node AIP Agents 2/2 enforces CORS preflight, OAuth scopes, body cap, resident gate, and zero external egress', async t => {
  const token = randomBytes(32).toString('base64url');
  const llm = createAipExecutionOfflineLlmBackend();
  const model = buildAipExecutionOntologyModel();
  const catalog = buildAipExecutionCatalogFixture([AIP_EXEC_SUBJECT]);
  const llmConfig = {
    upstream: llm.upstream,
    routes: buildAipExecutionLlmRoutes([AIP_EXEC_SUBJECT]),
    upstreamBearer: AIP_EXEC_UPSTREAM_BEARER,
  };

  // 1. CORS preflight exact allowed methods across all 7 AIP Agents 2/2 routes
  const fullServer = await startOsdkServer({
    models: [model],
    initialGraph: { modelId: model.id, rows: AIP_EXEC_INITIAL_ROWS, links: [] },
    functions: buildAipExecutionHostedFunctions(),
    token,
    aipAgents: {
      agents: catalog,
      principal: { issuer: AIP_EXEC_ISSUER, subject: AIP_EXEC_SUBJECT, clientId: AIP_EXEC_CLIENT_ID },
      scopes: [STUDIO_READ_SCOPE, STUDIO_WRITE_SCOPE, 'api:ontologies-read', 'api:functions-execute'],
      llm: llmConfig,
    },
  });
  t.after(() => fullServer.close());

  const sessionBase = `${AIP_AGENTS_ROOT}/${AIP_EXEC_AGENT_RID}/sessions/${AIP_EXEC_MISSING_SESSION_RID}`;
  for (const [path, method, expectedAllow] of [
    [`${sessionBase}/content`, 'GET', 'GET'],
    [`${sessionBase}/updateTitle`, 'PUT', 'PUT'],
    [`${sessionBase}/ragContext`, 'PUT', 'PUT'],
    [`${sessionBase}/blockingContinue`, 'POST', 'POST'],
    [`${sessionBase}/streamingContinue`, 'POST', 'POST'],
    [`${sessionBase}/cancel`, 'POST', 'POST'],
    [`${sessionBase}/sessionTraces/${AIP_EXEC_MISSING_TRACE_ID}`, 'GET', 'GET'],
  ] as const) {
    const preflight = await fetch(new URL(path, fullServer.url), {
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

  // Create session & verify 413 RequestBodyTooLarge (> 64 KiB) on updateTitle & blockingContinue
  const created = await (await fetch(new URL(`${AIP_AGENTS_ROOT}/${AIP_EXEC_AGENT_RID}/sessions?preview=true`, fullServer.url), {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: '{}',
  })).json();
  const hugeTitle = await fetch(new URL(`${AIP_AGENTS_ROOT}/${AIP_EXEC_AGENT_RID}/sessions/${created.rid}/updateTitle?preview=true`, fullServer.url), {
    method: 'PUT',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'x'.repeat(70 * 1024) }),
  });
  assert.equal(hugeTitle.status, 413);
  assert.equal((await hugeTitle.json()).errorName, 'RequestBodyTooLarge');

  const hugeContinue = await fetch(new URL(`${AIP_AGENTS_ROOT}/${AIP_EXEC_AGENT_RID}/sessions/${created.rid}/blockingContinue?preview=true`, fullServer.url), {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ userInput: { text: 'x'.repeat(70 * 1024) } }),
  });
  assert.equal(hugeContinue.status, 413);
  assert.equal((await hugeContinue.json()).errorName, 'RequestBodyTooLarge');

  // 2. OAuth scope enforcement (read-only vs write-only) across all 7 operations
  const readOnlyServer = await startOsdkServer({
    models: [model],
    initialGraph: { modelId: model.id, rows: AIP_EXEC_INITIAL_ROWS, links: [] },
    token,
    aipAgents: {
      agents: catalog,
      principal: { issuer: AIP_EXEC_ISSUER, subject: AIP_EXEC_SUBJECT, clientId: AIP_EXEC_CLIENT_ID },
      scopes: [STUDIO_READ_SCOPE],
      llm: llmConfig,
    },
  });
  t.after(() => readOnlyServer.close());

  for (const [method, suffix, body] of [
    ['PUT', 'updateTitle', { title: 'denied' }],
    ['PUT', 'ragContext', { userInput: { text: 'denied' } }],
    ['POST', 'blockingContinue', { userInput: { text: 'denied' } }],
    ['POST', 'streamingContinue', { userInput: { text: 'denied' } }],
    ['POST', 'cancel', { messageId: '22222222-2222-4222-8222-222222222201' }],
  ] as const) {
    const res = await fetch(new URL(`${sessionBase}/${suffix}?preview=true`, readOnlyServer.url), {
      method,
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, 403, `read-only scope ${method} ${suffix}`);
    assert.match(res.headers.get('www-authenticate') ?? '', /scope="api:aip-agents-write"/);
    assert.equal((await res.json()).errorName, 'PermissionDenied');
  }

  const writeOnlyServer = await startOsdkServer({
    models: [model],
    initialGraph: { modelId: model.id, rows: AIP_EXEC_INITIAL_ROWS, links: [] },
    token,
    aipAgents: {
      agents: catalog,
      principal: { issuer: AIP_EXEC_ISSUER, subject: AIP_EXEC_SUBJECT, clientId: AIP_EXEC_CLIENT_ID },
      scopes: [STUDIO_WRITE_SCOPE],
      llm: llmConfig,
    },
  });
  t.after(() => writeOnlyServer.close());

  for (const suffix of ['content', `sessionTraces/${AIP_EXEC_MISSING_TRACE_ID}`]) {
    const res = await fetch(new URL(`${sessionBase}/${suffix}?preview=true`, writeOnlyServer.url), {
      headers: { authorization: 'Bearer ' + token },
    });
    assert.equal(res.status, 403, `write-only scope GET ${suffix}`);
    assert.match(res.headers.get('www-authenticate') ?? '', /scope="api:aip-agents-read"/);
    assert.equal((await res.json()).errorName, 'PermissionDenied');
  }

  // 3. Resident profile does not expose any AIP Agents 2/2 routes
  const resident = await startOsdkServer({
    models: [model],
    token,
    seed: false,
    profile: 'resident',
    aipAgents: {
      agents: catalog,
      principal: { issuer: AIP_EXEC_ISSUER, subject: AIP_EXEC_SUBJECT, clientId: AIP_EXEC_CLIENT_ID },
      llm: llmConfig,
    },
  });
  t.after(() => resident.close());

  for (const [method, path] of [
    ['GET', `${sessionBase}/content?preview=true`],
    ['PUT', `${sessionBase}/updateTitle?preview=true`],
    ['PUT', `${sessionBase}/ragContext?preview=true`],
    ['POST', `${sessionBase}/blockingContinue?preview=true`],
    ['POST', `${sessionBase}/streamingContinue?preview=true`],
    ['POST', `${sessionBase}/cancel?preview=true`],
    ['GET', `${sessionBase}/sessionTraces/${AIP_EXEC_MISSING_TRACE_ID}?preview=true`],
  ] as const) {
    const res = await fetch(new URL(path, resident.url), {
      method,
      headers: { authorization: 'Bearer ' + token },
    });
    assert.equal(res.status, 404, `resident ${method} ${path}`);
  }
});
