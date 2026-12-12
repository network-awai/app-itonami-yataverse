import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import type { ToolGroup } from '../worker/src/foundry-aip-studio-variables.mts';
import { aipStudioRoute, serveAipStudio } from '../worker/src/foundry-aip-studio.mts';
import { studioGenerate } from '../worker/src/foundry-aip-studio-model.mts';

const agentRid = 'ri.aip-agents..agent.clarification';
const question = 'どの拠点ですか？';
const ask = { id: 'ask', type: 'function', function: { name: 'request_clarification', arguments: JSON.stringify({ question }) } };
const edit = { id: 'edit', type: 'function', function: { name: 'update_application_variable_0', arguments: '{"value":"draft"}' } };
const read = async (source: Request | Response) => new Uint8Array(await source.arrayBuffer());

test('a clarification is the final call of its exchange, never a parallel tool or an approval', async () => {
  const identity = { agentRid, sessionRid: 'ri.aip-agents..session.test' };
  const unexpected = async (): Promise<never> => assert.fail('no tool dispatch or model follow-up');
  const run = (calls: typeof ask[], enabled = true) => studioGenerate(Response.json({
    choices: [{ message: { tool_calls: calls }, finish_reason: 'tool_calls' }],
  }), unexpected, false, read, unexpected, new AbortController().signal, identity, enabled ? unexpected : undefined).next();
  const failure = { errorName: 'SessionExecutionFailed' };
  await assert.rejects(run([ask], false), failure);
  for (const calls of [[edit, ask], [ask, edit], [ask, { ...ask, id: 'again' }]]) await assert.rejects(run(calls), failure);
  for (const args of ['{', 'null', '{}', '{"question":" "}', '{"question":1}', '{"question":"ok","approved":true}',
    JSON.stringify({ question: 'x'.repeat(16385) })]) {
    await assert.rejects(run([{ ...ask, function: { ...ask.function, arguments: args } }]), failure);
  }
});

test('streamed tool fragments produce one question, and a canceled exchange publishes none', async () => {
  for (const active of [true, false]) {
    const chunks = [
      { content: '確認' },
      { tool_calls: [{ index: 0, id: 'ask', function: { name: 'request_', arguments: '{"quest' } }] },
      { tool_calls: [{ index: 0, function: { name: 'clarification', arguments: 'ion":"' + question + '"}' } }] },
    ];
    const stream = chunks.map((delta, i) => 'data: ' + JSON.stringify({
      choices: [{ delta, finish_reason: i === 2 ? 'tool_calls' : null }],
    }) + '\n\n').join('') + 'data: [DONE]\n\n';
    const unexpected = async (): Promise<never> => assert.fail('no dispatch');
    const events = studioGenerate(new Response(stream), unexpected, true, read, unexpected,
      new AbortController().signal, { agentRid, sessionRid: 'test' }, async text => {
        assert.equal(text, question);
        return active;
      });
    let text = '';
    for await (const part of events) text += part;
    assert.equal(text, active ? '確認\n\n' + question : '確認');
  }
});

test('Studio preserves the question in the trace and history without committing proposed variable updates', async () => {
  let saved: { revision: string; envelope: string } | null = null;
  const coordinator: typeof fetch = async (url, init) => {
    if (String(url).endsWith('/get')) return Response.json(saved);
    const body = JSON.parse(String(init?.body));
    assert.equal(body.revision, saved?.revision ?? null);
    saved = { revision: crypto.randomUUID(), envelope: body.envelope };
    return Response.json({ saved: true });
  };
  const lmsPrincipal = { issuer: 'https://issuer.invalid', subject: 'studio-user', clientId: 'studio-app' };
  const publicModel = 'ri.language-model-service..language-model.chat-fixture';
  const version = { version: '1.0', model: publicModel, requestClarification: true,
    parameters: { place: { parameterType: { type: 'string' }, access: 'READ_WRITE' } }, updateVariables: ['place'] };
  const agent = { rid: agentRid, latestVersion: version.version, versions: [version], readers: [lmsPrincipal], writers: [lmsPrincipal] };
  let requests = 0;
  const env = {
    FOUNDRY_AIP_STUDIO_AGENTS: JSON.stringify([agent]),
    FOUNDRY_AIP_STUDIO_SESSION_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_EXECUTION_COORDINATOR_URL: 'https://coordinator.invalid',
    FOUNDRY_EXECUTION_COORDINATOR_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_LMS_ROUTES: JSON.stringify([{ model: publicModel, upstreamModel: 'local-fixture', grants: [lmsPrincipal] }]),
    FOUNDRY_LMS_UPSTREAM: { async fetch(_url: string, init: RequestInit) {
      const { messages, tools } = JSON.parse(String(init.body)) as {
        messages: { content: string }[]; tools: { function: { name: string } }[];
      };
      assert.ok(tools.some(tool => tool.function.name === 'request_clarification'));
      if (++requests === 3) {
        assert.deepEqual(messages.slice(-3).map(m => m.content), ['開始', question, '大阪']);
        return Response.json({ choices: [{ message: { content: '完了' }, finish_reason: 'stop' }] });
      }
      const call = requests === 1 ? edit : ask;
      return Response.json({ choices: [{ message: { tool_calls: [call] }, finish_reason: 'tool_calls' }], usage: { total_tokens: 4 } });
    } },
  };
  const unavailable = async (): Promise<never> => assert.fail('no object or document operations');
  async function request<T>(suffix: string, body?: object) {
    const url = new URL('https://studio.invalid/api/v2/aipAgents/agents/' + agentRid + '/sessions' + suffix + '?preview=true');
    const req = new Request(url, { method: body ? 'POST' : 'GET', body: JSON.stringify(body) });
    const response = await serveAipStudio(aipStudioRoute(url.pathname, req.method)!, req, url, read,
      lmsPrincipal, env, coordinator, () => new Date(), async () => {}, undefined, () => false, unavailable, unavailable,
      { readMedia: unavailable, readBody: unavailable, embed: unavailable }, () => undefined, { allows: () => false, open: unavailable });
    return response.json() as Promise<T>;
  }
  const session = '/' + (await request<{ rid: string }>('', {})).rid;
  type Result = { agentMarkdownResponse: string; totalTokensUsed?: number; parameterUpdates: object; sessionTraceId: string };
  const message = (text: string) => request<Result>(session + '/blockingContinue', { userInput: { text }, parameterInputs: {} });
  const result = await message('開始');
  assert.equal(requests, 2);
  assert.equal(result.agentMarkdownResponse, question);
  assert.equal(result.totalTokensUsed, 8);
  assert.deepEqual(result.parameterUpdates, {});
  const trace = await request<{ toolCallGroups: ToolGroup[] }>(session + '/sessionTraces/' + result.sessionTraceId);
  assert.equal(trace.toolCallGroups[0].toolCalls[0].output, undefined);
  assert.deepEqual(trace.toolCallGroups[1].toolCalls, [{
    toolMetadata: { type: 'REQUEST_CLARIFICATION', name: 'Request clarification' },
    input: { inputs: { question: { type: 'string', value: question } } },
  }]);
  assert.equal((await message('大阪')).agentMarkdownResponse, '完了');
  assert.equal((await request<{ exchanges: unknown[] }>(session + '/content')).exchanges.length, 2);
});
