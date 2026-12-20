import assert from 'node:assert/strict';

export const lmsOrigin = 'https://yataverse.com';
export const lmsPath = '/api/v2/llm/proxy/openai/v1/chat/completions';
export const lmsScope = 'api:use-language-models-execute';
export const lmsPrincipal = { issuer: 'https://auth.awai.network', subject: 'lms-fixture-subject', clientId: 'lms-fixture-client' };
export const upstreamModel = 'private-fixture-model';
export const publicModel = 'ri.language-model-service..language-model.chat-fixture';
export const registeredModel = 'ri.language-model-service..registered-model.chat-fixture';
const attribution = 'ri.compass.main.project.fixture';
const completionText = 'Verified fixture completion';
const common = { id: 'fixture-completion', created: 1_767_225_600, model: upstreamModel };
const usage = { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 };

export const lmsConfiguration = JSON.stringify([publicModel, registeredModel].map(model => ({
  model, upstreamModel, grants: [{ ...lmsPrincipal, attribution: [attribution] }],
})));

const event = (chunk: object) => 'data: ' + JSON.stringify({ ...common, object: 'chat.completion.chunk', ...chunk }) + '\n\n';

type UpstreamRequest = { messages: { content: unknown }[]; model: string; stream?: boolean } & Record<string, unknown>;

export function lmsBackend() {
  const requests: { headers: Headers; body: UpstreamRequest }[] = [];
  return {
    requests,
    async fetch(request: Request) {
      assert.equal(request.url, 'https://api.murakumo.cloud/v1/chat/completions');
      assert.equal(request.method, 'POST');
      const body = await request.json() as UpstreamRequest;
      assert.equal(body.model, upstreamModel);
      requests.push({ headers: new Headers(request.headers), body });
      if (body.messages[0]?.content === 'fixture-throttle') {
        return Response.json({ error: { message: 'Local fixture throttled', type: 'rate_limit_error' } }, {
          status: 429, headers: { 'retry-after': '17', 'set-cookie': 'private=value', 'x-upstream-internal': 'private' },
        });
      }
      if (body.messages[0]?.content === 'fixture-redirect') {
        return new Response(null, { status: 307, headers: { location: 'https://unexpected-provider.invalid' } });
      }
      if (body.messages[0]?.content === 'fixture-wrong-type') {
        return new Response('unexpected', { headers: { 'content-type': 'text/html' } });
      }
      if (body.stream) {
        return new Response(
          event({ choices: [{ index: 0, delta: { role: 'assistant', content: 'Verified ' }, finish_reason: null }] })
          + event({ choices: [{ index: 0, delta: { content: 'fixture completion' }, finish_reason: null }] })
          + event({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })
          + event({ choices: [], usage }) + 'data: [DONE]\n\n',
          { headers: { 'content-type': 'text/event-stream; charset=utf-8' } },
        );
      }
      return Response.json({
        ...common, object: 'chat.completion',
        choices: [{ index: 0, message: { role: 'assistant', content: completionText }, finish_reason: 'stop' }], usage,
      });
    },
  };
}

type Backend = ReturnType<typeof lmsBackend>;

export async function assertLmsProtocol(fetcher: typeof fetch, bearer: string, reader: string, unlisted: string, backend: Backend) {
  const url = lmsOrigin + lmsPath;
  const body = { model: publicModel, messages: [{ role: 'user', content: 'fixture request' }], temperature: 0 };
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${bearer}` };
  const send = (payload: object, extra?: HeadersInit) => {
    const outgoing = new Headers(headers);
    for (const [key, value] of new Headers(extra)) outgoing.set(key, value);
    return fetcher(url, { method: 'POST', headers: outgoing, body: JSON.stringify(payload) });
  };
  const completed = await send(body, { attribution, 'x-palantir-session-id': 'fixture-session', cookie: 'unused=private' });
  assert.equal(completed.status, 200);
  assert.equal(completed.headers.get('cache-control'), 'no-store');
  assert.equal((await completed.json()).choices[0].message.content, completionText);
  const request = backend.requests[0];
  assert.deepEqual(request.body, { ...body, model: upstreamModel });
  assert.equal(request.headers.get('authorization'), 'Bearer fixture-upstream-service-secret');
  assert.equal(request.headers.get('attribution'), attribution);
  assert.equal(request.headers.get('x-palantir-session-id'), 'fixture-session');
  assert.equal(request.headers.get('cookie'), null);

  const tools = [{ type: 'function', function: { name: 'lookup', parameters: { type: 'object' } } }];
  const streaming = await send({ ...body, model: registeredModel, tools, stream: true, stream_options: { include_usage: true } });
  assert.equal(streaming.headers.get('content-type'), 'text/event-stream');
  const sse = await streaming.text();
  assert.match(sse, /"content":"Verified "/);
  assert.match(sse, /"total_tokens":8/);
  assert.ok(sse.endsWith('data: [DONE]\n\n'));
  assert.deepEqual(backend.requests[1].body.tools, tools);
  assert.deepEqual(backend.requests[1].body.stream_options, { include_usage: true });

  const calls = backend.requests.length;
  const unavailableModel = await send({ ...body, model: 'missing-model' });
  assert.equal(unavailableModel.status, 404);
  assert.equal((await unavailableModel.json()).errorName, 'LanguageModelNotFound');
  assert.equal((await send(body, { authorization: `Bearer ${unlisted}` })).status, 404);
  const noScope = await send(body, { authorization: `Bearer ${reader}` });
  assert.equal(noScope.status, 403);
  assert.match(noScope.headers.get('www-authenticate') ?? '', /api:use-language-models-execute/);
  assert.equal((await send(body, { attribution: 'ri.compass.main.project.other' })).status, 403);
  assert.equal((await send(body, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await send({ ...body, stream: 'true' })).status, 400);
  assert.equal((await send(body, { 'x-palantir-session-id': 'x'.repeat(256) })).status, 400);
  assert.equal((await fetcher(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
  assert.equal((await fetcher(url, { method: 'GET', headers })).status, 405);
  assert.equal(backend.requests.length, calls);

  const byText = (content: string) => send({ ...body, messages: [{ role: 'user', content }] });
  const rate = await byText('fixture-throttle');
  assert.equal(rate.status, 429);
  assert.equal(rate.headers.get('retry-after'), '17');
  assert.equal(rate.headers.get('set-cookie'), null);
  assert.equal(rate.headers.get('x-upstream-internal'), null);
  assert.equal((await rate.json()).error.type, 'rate_limit_error');
  const redirected = await byText('fixture-redirect');
  assert.equal(redirected.status, 502);
  assert.equal(redirected.headers.get('location'), null);
  assert.equal((await byText('fixture-wrong-type')).status, 502);
}
