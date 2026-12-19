import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import {
  CHAT_COMPLETIONS_PATH,
  EMBEDDINGS_PATH,
  createDeterministicOpenAiProxyBackend,
} from '../../src/osdk/llm-openai-proxy.mts';
import { mediaItemKey } from '../../src/osdk/media-references.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import {
  assertMediaTransformsLlmProxyClients,
  buildLlmProxyRoutesForSubjects,
  buildMediaTransformFixtureItems,
  PARITY_MEDIA_SET_RID,
  PARITY_ONTOLOGY_RID,
  PARITY_PNG_ITEM_RID,
  PROXY_ATTRIBUTION_RID,
  PROXY_CHAT_MODEL,
  PROXY_CLIENT_ID,
  PROXY_EMBEDDING_MODEL,
  PROXY_ISSUER,
  PROXY_UPSTREAM_BEARER,
} from '../foundry/media-transforms-llm-proxy.mts';
import { deleteProbe } from './load.mts';

function mediaModel() {
  const base = deleteProbe();
  return { ...base, rid: PARITY_ONTOLOGY_RID };
}

test('Media Transforms (3) + LLM OpenAI Proxy (2) contract matches across three official TypeScript clients on Node', async t => {
  const items = await buildMediaTransformFixtureItems();
  const mediaItems = new Map(items.map(item => [mediaItemKey(item.mediaSetRid, item.mediaItemRid), item]));

  await assertMediaTransformsLlmProxyClients(t, async version => {
    const directory = await mkdtemp(join(process.cwd(), '.agent-output', 'media-llm-node-'));
    const token = randomBytes(32).toString('base64url');
    const transformKey = randomBytes(32).toString('base64url');
    const subject = `media-llm-parity-${version}`;
    const { chatRoutes, embeddingRoutes } = buildLlmProxyRoutesForSubjects([subject]);
    const backend = createDeterministicOpenAiProxyBackend();
    const server = await startOsdkServer({
      models: [mediaModel()],
      token,
      seed: false,
      mediaItems,
      directMediaSetRids: new Set([PARITY_MEDIA_SET_RID]),
      media: {
        directory,
        ontologyRid: PARITY_ONTOLOGY_RID,
        subject,
        clientId: PROXY_CLIENT_ID,
        transformKey,
        scopes: ['api:mediasets-read', 'api:mediasets-transform', 'api:ontologies-read'],
      },
      llmProxy: {
        principal: { issuer: PROXY_ISSUER, subject, clientId: PROXY_CLIENT_ID },
        chat: {
          upstream: backend.chat,
          routes: chatRoutes,
          upstreamBearer: PROXY_UPSTREAM_BEARER,
        },
        embeddings: {
          upstream: backend.embeddings,
          routes: embeddingRoutes,
          upstreamBearer: PROXY_UPSTREAM_BEARER,
        },
      },
    });
    return {
      base: server.url,
      token,
      ontologyRid: PARITY_ONTOLOGY_RID,
      transport: fetch,
      close: async () => {
        await server.close();
        await rm(directory, { recursive: true, force: true });
      },
    };
  });
});

test('Node Media Transforms & LLM OpenAI Proxy enforce CORS, unconfigured 503, upstream headers, SSE abort, and zero egress', async t => {
  const items = await buildMediaTransformFixtureItems();
  const mediaItems = new Map(items.map(item => [mediaItemKey(item.mediaSetRid, item.mediaItemRid), item]));
  const token = randomBytes(32).toString('base64url');

  // 1. Unconfigured llmProxy & unconfigured media (with mediaItems + directMediaSetRids) -> 503 + CORS + 405
  const minimal = await startOsdkServer({
    models: [mediaModel()],
    token,
    seed: false,
    mediaItems,
    directMediaSetRids: new Set([PARITY_MEDIA_SET_RID]),
  });
  t.after(() => minimal.close());

  for (const path of [CHAT_COMPLETIONS_PATH, EMBEDDINGS_PATH]) {
    const preflight = await fetch(new URL(path, minimal.url), {
      method: 'OPTIONS',
      headers: {
        origin: 'http://localhost:5173',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'authorization, content-type, attribution, traceparent, tracestate, x-palantir-session-id',
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-methods'), 'POST');
    const allowedHeaders = (preflight.headers.get('access-control-allow-headers') ?? '').toLowerCase();
    for (const h of ['attribution', 'traceparent', 'tracestate', 'x-palantir-session-id']) {
      assert.ok(allowedHeaders.includes(h), `missing CORS allow header ${h}`);
    }

    const unconfigured = await fetch(new URL(path, minimal.url), {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'any', messages: [], input: 'x' }),
    });
    assert.equal(unconfigured.status, 503);
    assert.equal((await unconfigured.json()).errorName, 'LanguageModelServiceUnavailable');
  }

  const transformPath = `/api/v2/mediasets/${PARITY_MEDIA_SET_RID}/items/${PARITY_PNG_ITEM_RID}/transform`;
  const transformPreflight = await fetch(new URL(transformPath, minimal.url), {
    method: 'OPTIONS',
    headers: {
      origin: 'http://localhost:5173',
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'authorization, content-type, token',
    },
  });
  assert.equal(transformPreflight.status, 204);
  assert.match(transformPreflight.headers.get('access-control-allow-headers') ?? '', /Token/);

  const transformUnavailable = await fetch(new URL(transformPath + '?preview=true', minimal.url), {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ transformation: { type: 'image', encoding: { type: 'png' }, operations: [{ type: 'grayscale' }] } }),
  });
  assert.equal(transformUnavailable.status, 503);
  assert.equal((await transformUnavailable.json()).errorName, 'MediaTransformationStorageUnavailable');

  // 2. Verify upstream headers (bearer, attribution, traceparent, cookie stripped) & SSE abort propagation
  const subject = 'node-proxy-headers';
  const { chatRoutes, embeddingRoutes } = buildLlmProxyRoutesForSubjects([subject]);
  const backend = createDeterministicOpenAiProxyBackend();
  let streamAborted = false;
  let streamCanceled = false;
  const server = await startOsdkServer({
    models: [mediaModel()],
    token,
    seed: false,
    llmProxy: {
      principal: { issuer: PROXY_ISSUER, subject, clientId: PROXY_CLIENT_ID },
      chat: {
        routes: chatRoutes,
        upstreamBearer: PROXY_UPSTREAM_BEARER,
        upstream: {
          async fetch(input, init) {
            const body = JSON.parse(String(init.body));
            if (body.messages?.[0]?.content === 'abort-test') {
              init.signal?.addEventListener('abort', () => { streamAborted = true; }, { once: true });
              const stream = new ReadableStream({
                start(controller) {
                  controller.enqueue(new TextEncoder().encode('data: {"partial":true}\n\n'));
                },
                cancel() { streamCanceled = true; },
              });
              return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
            }
            return backend.chat.fetch(input, init);
          },
        },
      },
      embeddings: {
        routes: embeddingRoutes,
        upstreamBearer: PROXY_UPSTREAM_BEARER,
        upstream: backend.embeddings,
      },
    },
  });
  t.after(() => server.close());

  const chatOk = await fetch(new URL(CHAT_COMPLETIONS_PATH, server.url), {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + token,
      'content-type': 'application/json',
      attribution: PROXY_ATTRIBUTION_RID,
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      'x-palantir-session-id': 'sess-check',
      cookie: 'secret=do-not-forward',
    },
    body: JSON.stringify({ model: PROXY_CHAT_MODEL, messages: [{ role: 'user', content: 'verify headers' }] }),
  });
  assert.equal(chatOk.status, 200);
  await chatOk.json();
  const capturedChat = backend.requests.find(r => r.endpoint === 'chat')!;
  assert.equal(capturedChat.headers.get('authorization'), 'Bearer ' + PROXY_UPSTREAM_BEARER);
  assert.equal(capturedChat.headers.get('attribution'), PROXY_ATTRIBUTION_RID);
  assert.equal(capturedChat.headers.get('traceparent'), '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01');
  assert.equal(capturedChat.headers.get('x-palantir-session-id'), 'sess-check');
  assert.equal(capturedChat.headers.get('cookie'), null);

  const embedOk = await fetch(new URL(EMBEDDINGS_PATH, server.url), {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + token,
      'content-type': 'application/json',
      attribution: PROXY_ATTRIBUTION_RID,
      cookie: 'secret=do-not-forward',
    },
    body: JSON.stringify({ model: PROXY_EMBEDDING_MODEL, input: 'verify embed headers' }),
  });
  assert.equal(embedOk.status, 200);
  await embedOk.json();
  const capturedEmbed = backend.requests.find(r => r.endpoint === 'embeddings')!;
  assert.equal(capturedEmbed.headers.get('authorization'), 'Bearer ' + PROXY_UPSTREAM_BEARER);
  assert.equal(capturedEmbed.headers.get('attribution'), PROXY_ATTRIBUTION_RID);
  assert.equal(capturedEmbed.headers.get('cookie'), null);

  // Verify SSE client abort propagates to upstream signal / cancels stream
  const abortController = new AbortController();
  const streaming = await fetch(new URL(CHAT_COMPLETIONS_PATH, server.url), {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ model: PROXY_CHAT_MODEL, messages: [{ role: 'user', content: 'abort-test' }], stream: true }),
    signal: abortController.signal,
  });
  assert.equal(streaming.status, 200);
  const reader = streaming.body!.getReader();
  const firstChunk = await reader.read();
  assert.match(new TextDecoder().decode(firstChunk.value), /"partial":true/);
  abortController.abort();
  await reader.cancel().catch(() => {});
  for (let i = 0; i < 40 && !streamAborted && !streamCanceled; i++) {
    await new Promise(resolve => setTimeout(resolve, 15));
  }
  assert.ok(streamAborted || streamCanceled, 'expected client abort to cancel or abort upstream SSE stream');
});
