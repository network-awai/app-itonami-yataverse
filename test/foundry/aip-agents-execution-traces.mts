import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import type { TestContext } from 'node:test';
import {
  AIP_AGENTS_ROOT,
  type AipAgentCatalogEntry,
} from '../../src/osdk/aip-agents.mts';
import type { QueryFunction } from '../../src/osdk/async-query.mts';
import type { LlmProxyRouteEntry, LlmProxyService } from '../../src/osdk/llm-openai-proxy.mts';
import type { OntologyModel } from '../../src/osdk/model.mts';
import { TEMPORARY_OBJECT_SET_RID_PREFIX } from '../../src/osdk/temporary-object-set.mts';

const require = createRequire(import.meta.url);

const implementations = [
  ['2.96.0', '@osdk/client'],
  ['2.95.0', 'osdk-client-295'],
  ['2.105.0', 'osdk-client-2105'],
] as const;

const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

export const AIP_EXEC_ISSUER = 'https://auth.awai.network';
export const AIP_EXEC_CLIENT_ID = 'aip-agents-exec-parity-client';
export const AIP_EXEC_SUBJECT = 'studio-owner';
export const AIP_EXEC_ONTOLOGY_RID = 'ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222';
export const AIP_EXEC_AGENT_RID = 'ri.aip-agents..agent.exec-parity';
export const AIP_EXEC_READONLY_AGENT_RID = 'ri.aip-agents..agent.exec-readonly';
export const AIP_EXEC_HIDDEN_AGENT_RID = 'ri.aip-agents..agent.exec-hidden';
export const AIP_EXEC_MISSING_SESSION_RID = 'ri.aip-agents..session.00000000-0000-4000-8000-000000000000';
export const AIP_EXEC_MISSING_TRACE_ID = '00000000-0000-4000-8000-000000000099';
export const AIP_EXEC_MODEL_PUBLIC = 'ri.language-model-service..language-model.offline-aip-exec';
export const AIP_EXEC_MODEL_UPSTREAM = 'offline-aip-exec-upstream';
export const AIP_EXEC_UPSTREAM_BEARER = 'offline-aip-exec-bearer-token';

export const AIP_EXEC_CONTEXT_FN_RID = 'ri.function-registry.main.function.studio-order-context';
export const AIP_EXEC_QUOTE_FN_RID = 'ri.function-registry.main.function.studio-quote';

const SESSION_RID_PATTERN = /^ri\.aip-agents\.\.session\.[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const TEMP_SET_RID_PATTERN = /^ri\.object-set\.main\.temporary-object-set\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const ISO_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export const AIP_EXEC_ORDER_RIDS = [
  'ri.phonograph2-objects.yataverse.object.yataverse.OrderItem.%22ord-1%22',
  'ri.phonograph2-objects.yataverse.object.yataverse.OrderItem.%22ord-2%22',
] as const;

export const AIP_EXEC_PROPERTY_TYPE_RIDS = [
  'ri.ontology.yataverse.object-type.yataverse.OrderItem.property.id',
  'ri.ontology.yataverse.object-type.yataverse.OrderItem.property.label',
  'ri.ontology.yataverse.object-type.yataverse.OrderItem.property.amount',
] as const;

export function buildAipExecutionOntologyModel(): OntologyModel {
  return {
    id: 'yataverse',
    rid: AIP_EXEC_ONTOLOGY_RID,
    apiName: 'yataverse',
    displayName: 'Yataverse',
    description: 'Yataverse ontology',
    objectTypes: {
      OrderItem: {
        apiName: 'OrderItem',
        displayName: 'OrderItem',
        pluralDisplayName: 'OrderItem',
        primaryKey: 'id',
        titleProperty: 'id',
        status: 'ACTIVE',
        visibility: 'NORMAL',
        properties: {
          id: { dataType: { type: 'string' } },
          label: { dataType: { type: 'string' } },
          amount: { dataType: { type: 'integer' } },
        },
      },
    },
    links: [],
    actionTypes: {},
  };
}

export const AIP_EXEC_INITIAL_ROWS = {
  OrderItem: [
    { id: 'ord-1', label: 'Open', amount: 120 },
    { id: 'ord-2', label: 'Closed', amount: 80 },
  ],
};

export function buildAipExecutionHostedFunctions(): QueryFunction[] {
  return [
    {
      apiName: 'studioOrderContext',
      rid: AIP_EXEC_CONTEXT_FN_RID,
      version: '1.0.0',
      parameters: {
        userInput: { dataType: { type: 'string' }, required: true },
        parameterInputs: { dataType: { type: 'struct', fields: [] }, required: true },
        caller: { dataType: { type: 'struct', fields: [] }, required: true },
      },
      output: { type: 'string' },
      execute({ userInput, parameterInputs, caller }) {
        if (!caller || typeof caller !== 'object' || !('subject' in caller) || caller.subject !== AIP_EXEC_SUBJECT) return '';
        if (typeof userInput !== 'string' || !parameterInputs || typeof parameterInputs !== 'object') return '';
        const order = 'order' in parameterInputs ? (parameterInputs as Record<string, unknown>).order : undefined;
        return userInput.includes('shipment') && order && typeof order === 'object' && 'value' in order
          ? 'Order ' + String((order as { value: unknown }).value) + ' is packed.'
          : '';
      },
    },
    ...['1.0.0', '2.0.0'].map(version => ({
      apiName: 'studioQuote',
      rid: AIP_EXEC_QUOTE_FN_RID,
      displayName: 'Quote order',
      version,
      parameters: {
        order: { dataType: { type: 'string' }, required: true },
        quantities: { dataType: { type: 'array', subType: { type: 'integer' } }, required: true },
        priority: { dataType: { type: 'boolean' } },
      },
      output: { type: 'struct', fields: [] },
      async execute({ order, quantities, priority }) {
        if (order === 'raise') throw new Error('fixture private function diagnostic');
        if (order === 'large') return 'x'.repeat(8193);
        if (!Array.isArray(quantities)) throw new Error('fixture received invalid quantities');
        return {
          order,
          total: quantities.reduce((sum: number, amount: unknown) => sum + Number(amount), 0),
          priority: priority ?? false,
          version,
        };
      },
    })),
  ];
}

export function buildAipExecutionCatalogFixture(subjects: readonly string[] = [AIP_EXEC_SUBJECT]): AipAgentCatalogEntry[] {
  const principals = subjects.map(subject => ({
    issuer: AIP_EXEC_ISSUER,
    subject,
    clientId: AIP_EXEC_CLIENT_ID,
  }));
  const otherOnly = [{
    issuer: AIP_EXEC_ISSUER,
    subject: 'other-hidden-owner',
    clientId: AIP_EXEC_CLIENT_ID,
  }];
  return [
    {
      rid: AIP_EXEC_AGENT_RID,
      latestVersion: '1.0',
      metadata: {
        displayName: 'Execution & Traces Parity Agent',
        description: 'Full AIP Agents 2/2 execution, streaming, cancel, RAG, and traces parity agent',
        suggestedPrompts: ['Check shipment status'],
      },
      versions: [
        {
          version: '1.0',
          model: AIP_EXEC_MODEL_PUBLIC,
          instructions: 'You are an offline deterministic parity agent.',
          parameters: {
            order: {
              parameterType: { type: 'string', defaultValue: 'A100' },
              access: 'READ_WRITE',
              description: 'Active order identifier',
            },
            summary: {
              parameterType: { type: 'string' },
              access: 'READ_WRITE',
              description: 'Updated order summary',
            },
            selectedOrders: {
              parameterType: { type: 'objectSet', expectedObjectTypes: ['OrderItem'] },
              access: 'READ_WRITE',
              description: 'Selected order items',
            },
          },
          updateVariables: ['summary', 'selectedOrders'],
          contextFunctions: [
            {
              apiName: 'studioOrderContext',
              functionRid: AIP_EXEC_CONTEXT_FN_RID,
              functionVersion: '1.0.0',
            },
          ],
          objectSources: [
            {
              objectType: 'OrderItem',
              properties: ['id', 'label', 'amount'],
              limit: 10,
            },
          ],
          functionTools: [
            {
              apiName: 'studioQuote',
              functionRid: AIP_EXEC_QUOTE_FN_RID,
              functionVersion: '2.0.0',
              description: 'Calculate order quote totals',
            },
          ],
          objectQuery: {
            sources: [
              {
                objectType: 'OrderItem',
                properties: ['id', 'label', 'amount'],
                limit: 10,
              },
            ],
          },
          requestClarification: true,
        },
      ],
      readers: principals,
      writers: principals,
    },
    {
      rid: AIP_EXEC_READONLY_AGENT_RID,
      latestVersion: '1.0',
      metadata: { displayName: 'Read-Only Execution Agent', suggestedPrompts: [] },
      versions: [{ version: '1.0', model: AIP_EXEC_MODEL_PUBLIC }],
      readers: principals,
      writers: otherOnly,
    },
    {
      rid: AIP_EXEC_HIDDEN_AGENT_RID,
      latestVersion: '1.0',
      metadata: { displayName: 'Hidden Execution Agent', suggestedPrompts: [] },
      versions: [{ version: '1.0', model: AIP_EXEC_MODEL_PUBLIC }],
      readers: otherOnly,
      writers: otherOnly,
    },
  ];
}

export function buildAipExecutionLlmRoutes(subjects: readonly string[] = [AIP_EXEC_SUBJECT]): LlmProxyRouteEntry[] {
  return [
    {
      model: AIP_EXEC_MODEL_PUBLIC,
      upstreamModel: AIP_EXEC_MODEL_UPSTREAM,
      grants: subjects.map(subject => ({
        issuer: AIP_EXEC_ISSUER,
        subject,
        clientId: AIP_EXEC_CLIENT_ID,
        attribution: [],
      })),
    },
  ];
}

export interface AipExecutionLlmController {
  upstream: LlmProxyService;
  /** Release the currently paused gated SSE stream (if any). */
  releaseGate(): void;
}

/**
 * 100% offline deterministic OpenAI Chat Completions backend for AIP Agents 2/2 parity.
 * Zero external network egress (Green-Cross ADR-2608130100).
 */
export function createAipExecutionOfflineLlmBackend(): AipExecutionLlmController {
  let pendingGate: PromiseWithResolvers<void> | undefined;

  const encoder = new TextEncoder();
  const sseEvent = (payload: unknown) => encoder.encode('data: ' + JSON.stringify(payload) + '\n\n');
  const sseDone = () => encoder.encode('data: [DONE]\n\n');

  return {
    releaseGate() {
      pendingGate?.resolve();
      pendingGate = undefined;
    },
    upstream: {
      async fetch(_url: string, init: RequestInit): Promise<Response> {
        const body = JSON.parse(String(init.body ?? '{}')) as {
          model: string;
          stream?: boolean;
          messages: Array<{ role: string; content: string | null; tool_calls?: unknown[]; tool_call_id?: string }>;
          tools?: Array<{ function: { name: string } }>;
        };
        assert.equal(body.model, AIP_EXEC_MODEL_UPSTREAM);
        const userMessages = body.messages.filter(m => m.role === 'user');
        const lastUser = userMessages[userMessages.length - 1]?.content ?? '';
        const toolMessages = body.messages.filter(m => m.role === 'tool');
        const toolNames = new Set((body.tools ?? []).map(t => t.function.name));

        // 1. Trigger rate limit (429 -> 400 RateLimitExceeded)
        if (lastUser === 'trigger-rate-limit') {
          return new Response(JSON.stringify({ error: { message: 'rate limited' } }), {
            status: 429,
            headers: { 'content-type': 'application/json', 'retry-after': '5' },
          });
        }

        // 2. Trigger model execution error (upstream 400 -> 500 SessionExecutionFailed + closedTraces)
        if (lastUser === 'trigger-model-error') {
          return new Response(JSON.stringify({ error: { message: 'model rejected prompt' } }), {
            status: 400,
            headers: { 'content-type': 'application/json' },
          });
        }

        // 3. Multi-tool blocking turn: function tool + object query + variable updates
        if (lastUser.includes('shipment') && lastUser.includes('quote')) {
          if (toolMessages.length === 0) {
            assert.ok(toolNames.has('call_function_0'));
            assert.ok(toolNames.has('query_ontology_objects_0'));
            assert.ok(toolNames.has('update_application_variable_0'));
            assert.ok(toolNames.has('update_application_variable_1'));
            return Response.json({
              id: 'chatcmpl-tools-round-1',
              choices: [{
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [
                    {
                      id: 'call_fn_1',
                      type: 'function',
                      function: {
                        name: 'call_function_0',
                        arguments: JSON.stringify({ order: 'B200', quantities: [3, 4], priority: true }),
                      },
                    },
                    {
                      id: 'call_oq_1',
                      type: 'function',
                      function: {
                        name: 'query_ontology_objects_0',
                        arguments: JSON.stringify({
                          where: { type: 'eq', field: 'label', value: 'Open' },
                          select: ['id', 'label', 'amount'],
                        }),
                      },
                    },
                  ],
                },
                finish_reason: 'tool_calls',
              }],
              usage: { total_tokens: 15 },
            });
          }
          if (toolMessages.length === 2) {
            return Response.json({
              id: 'chatcmpl-tools-round-2',
              choices: [{
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [
                    {
                      id: 'call_var_str',
                      type: 'function',
                      function: {
                        name: 'update_application_variable_0',
                        arguments: JSON.stringify({ value: 'B200 quoted=7 open=1' }),
                      },
                    },
                    {
                      id: 'call_var_set',
                      type: 'function',
                      function: {
                        name: 'update_application_variable_1',
                        arguments: JSON.stringify({ value: [AIP_EXEC_ORDER_RIDS[0]] }),
                      },
                    },
                  ],
                },
                finish_reason: 'tool_calls',
              }],
              usage: { total_tokens: 10 },
            });
          }
          return Response.json({
            id: 'chatcmpl-tools-final',
            choices: [{
              message: {
                role: 'assistant',
                content: 'Shipment B200 is packed. Quote total is 7 across 1 open order.',
              },
              finish_reason: 'stop',
            }],
            usage: { total_tokens: 12 },
          });
        }

        // 4. Clarification flow: propose variable edit then pause for clarification
        if (lastUser === 'need-clarification') {
          if (toolMessages.length === 0) {
            return Response.json({
              id: 'chatcmpl-clarify-1',
              choices: [{
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [{
                    id: 'call_draft_var',
                    type: 'function',
                    function: {
                      name: 'update_application_variable_0',
                      arguments: JSON.stringify({ value: 'uncommitted-draft' }),
                    },
                  }],
                },
                finish_reason: 'tool_calls',
              }],
              usage: { total_tokens: 6 },
            });
          }
          return Response.json({
            id: 'chatcmpl-clarify-2',
            choices: [{
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [{
                  id: 'call_ask',
                  type: 'function',
                  function: {
                    name: 'request_clarification',
                    arguments: JSON.stringify({ question: 'Which warehouse should fulfill this order?' }),
                  },
                }],
              },
              finish_reason: 'tool_calls',
            }],
            usage: { total_tokens: 5 },
          });
        }

        // 5. Follow-up after clarification (checks history propagated)
        if (lastUser === 'Osaka warehouse') {
          const sawQuestion = body.messages.some(m =>
            m.role === 'assistant' && m.content === 'Which warehouse should fulfill this order?');
          return Response.json({
            id: 'chatcmpl-followup',
            choices: [{
              message: {
                role: 'assistant',
                content: sawQuestion ? 'Confirmed dispatch from Osaka warehouse.' : 'Missing clarification context.',
              },
              finish_reason: 'stop',
            }],
            usage: { total_tokens: 9 },
          });
        }

        // 6. Streaming: normal multi-chunk SSE response
        if (body.stream === true && lastUser === 'stream-summary') {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(sseEvent({ choices: [{ delta: { content: 'Stream ' }, finish_reason: null }] }));
              controller.enqueue(sseEvent({ choices: [{ delta: { content: 'summary ' }, finish_reason: null }] }));
              controller.enqueue(sseEvent({ choices: [{ delta: { content: 'complete.' }, finish_reason: 'stop' }], usage: { total_tokens: 18 } }));
              controller.enqueue(sseDone());
              controller.close();
            },
          });
          return new Response(stream, {
            status: 200,
            headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' },
          });
        }

        // 7. Streaming: gated SSE response for IN_PROGRESS trace, 409 conflict & cancel parity
        if (body.stream === true && (lastUser === 'stream-cancel-discard' || lastUser === 'stream-cancel-replace')) {
          const gate = Promise.withResolvers<void>();
          pendingGate = gate;
          const signal = init.signal;
          const stream = new ReadableStream<Uint8Array>({
            async start(controller) {
              controller.enqueue(sseEvent({ choices: [{ delta: { content: 'Working...' }, finish_reason: null }] }));
              const onAbort = () => gate.resolve();
              signal?.addEventListener('abort', onAbort, { once: true });
              try {
                await gate.promise;
                controller.enqueue(sseDone());
                controller.close();
              } catch {
                try { controller.close(); } catch { /* already closed */ }
              } finally {
                signal?.removeEventListener('abort', onAbort);
              }
            },
          });
          return new Response(stream, {
            status: 200,
            headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' },
          });
        }

        // Default blocking reply
        return Response.json({
          id: 'chatcmpl-default',
          choices: [{
            message: { role: 'assistant', content: 'Echo: ' + lastUser },
            finish_reason: 'stop',
          }],
          usage: { total_tokens: 7 },
        });
      },
    },
  };
}

// Exact @osdk/foundry.aipagents v2 endpoint tuples executed through each OSDK version's
// @osdk/shared.net.platformapi foundryPlatformFetch engine.
const EP_SESSIONS_CREATE = [1, '/v2/aipAgents/agents/{0}/sessions', 3] as const;
const EP_SESSION_GET = [0, '/v2/aipAgents/agents/{0}/sessions/{1}', 2] as const;
const EP_CONTENT_GET = [0, '/v2/aipAgents/agents/{0}/sessions/{1}/content', 2] as const;
const EP_UPDATE_TITLE = [2, '/v2/aipAgents/agents/{0}/sessions/{1}/updateTitle', 3] as const;
const EP_RAG_CONTEXT = [2, '/v2/aipAgents/agents/{0}/sessions/{1}/ragContext', 3] as const;
const EP_BLOCKING_CONTINUE = [1, '/v2/aipAgents/agents/{0}/sessions/{1}/blockingContinue', 3] as const;
const EP_STREAMING_CONTINUE = [1, '/v2/aipAgents/agents/{0}/sessions/{1}/streamingContinue', 3, undefined, '*/*'] as const;
const EP_CANCEL = [1, '/v2/aipAgents/agents/{0}/sessions/{1}/cancel', 3] as const;
const EP_SESSION_TRACE_GET = [0, '/v2/aipAgents/agents/{0}/sessions/{1}/sessionTraces/{2}', 2] as const;

type PlatformFetch = (
  client: unknown,
  endpoint: readonly [number, string, number, ...unknown[]],
  ...args: unknown[]
) => Promise<unknown>;

function createAipExecutionClient(platform: unknown, foundryPlatformFetch: PlatformFetch) {
  return {
    Sessions: {
      create: (agentRid: string, body: Record<string, unknown>, query?: { preview?: boolean }) =>
        foundryPlatformFetch(platform, EP_SESSIONS_CREATE, agentRid, body, query) as Promise<{
          rid: string;
          agentRid: string;
          agentVersion: string;
          metadata: { createdTime: string; updatedTime: string; estimatedExpiresTime: string; messageCount: number; title: string };
        }>,
      get: (agentRid: string, sessionRid: string, query?: { preview?: boolean }) =>
        foundryPlatformFetch(platform, EP_SESSION_GET, agentRid, sessionRid, query) as Promise<{
          rid: string;
          agentRid: string;
          agentVersion: string;
          metadata: { createdTime: string; updatedTime: string; estimatedExpiresTime: string; messageCount: number; title: string };
        }>,
      updateTitle: (agentRid: string, sessionRid: string, body: Record<string, unknown>, query?: { preview?: boolean }) =>
        foundryPlatformFetch(platform, EP_UPDATE_TITLE, agentRid, sessionRid, body, query) as Promise<void>,
      ragContext: (agentRid: string, sessionRid: string, body: Record<string, unknown>, query?: { preview?: boolean }) =>
        foundryPlatformFetch(platform, EP_RAG_CONTEXT, agentRid, sessionRid, body, query) as Promise<{
          objectContexts: Array<{ objectRids: string[]; propertyTypeRids: string[] }>;
          functionRetrievedContexts: Array<{ functionRid: string; functionVersion: string; retrievedPrompt: string }>;
        }>,
      blockingContinue: (agentRid: string, sessionRid: string, body: Record<string, unknown>, query?: { preview?: boolean }) =>
        foundryPlatformFetch(platform, EP_BLOCKING_CONTINUE, agentRid, sessionRid, body, query) as Promise<{
          agentMarkdownResponse: string;
          sessionTraceId: string;
          interruptedOutput: boolean;
          parameterUpdates: Record<string, { type: string; value: string }>;
          totalTokensUsed?: number;
        }>,
      streamingContinue: (agentRid: string, sessionRid: string, body: Record<string, unknown>, query?: { preview?: boolean }) =>
        foundryPlatformFetch(platform, EP_STREAMING_CONTINUE, agentRid, sessionRid, body, query) as Promise<Response>,
      cancel: (agentRid: string, sessionRid: string, body: Record<string, unknown>, query?: { preview?: boolean }) =>
        foundryPlatformFetch(platform, EP_CANCEL, agentRid, sessionRid, body, query) as Promise<{
          result?: {
            agentMarkdownResponse: string;
            sessionTraceId: string;
            interruptedOutput: boolean;
            parameterUpdates: Record<string, { type: string; value: string }>;
            totalTokensUsed?: number;
          };
        }>,
    },
    Contents: {
      get: (agentRid: string, sessionRid: string, query?: { preview?: boolean }) =>
        foundryPlatformFetch(platform, EP_CONTENT_GET, agentRid, sessionRid, query) as Promise<{
          exchanges: Array<{
            userInput: { text: string };
            result: {
              agentMarkdownResponse: string;
              sessionTraceId: string;
              interruptedOutput: boolean;
              parameterUpdates: Record<string, { type: string; value: string }>;
              totalTokensUsed?: number;
            };
            contexts?: {
              objectContexts: Array<{ objectRids: string[]; propertyTypeRids: string[] }>;
              functionRetrievedContexts: Array<{ functionRid: string; functionVersion: string; retrievedPrompt: string }>;
            };
          }>;
        }>,
    },
    SessionTraces: {
      get: (agentRid: string, sessionRid: string, sessionTraceId: string, query?: { preview?: boolean }) =>
        foundryPlatformFetch(platform, EP_SESSION_TRACE_GET, agentRid, sessionRid, sessionTraceId, query) as Promise<{
          id: string;
          status: 'IN_PROGRESS' | 'COMPLETE';
          toolCallGroups: Array<{
            toolCalls: Array<{
              toolMetadata: { type: string; name: string };
              input: { inputs: Record<string, unknown> };
              output?: Record<string, unknown>;
            }>;
          }>;
          contexts?: {
            objectContexts: Array<{ objectRids: string[]; propertyTypeRids: string[] }>;
            functionRetrievedContexts: Array<{ functionRid: string; functionVersion: string; retrievedPrompt: string }>;
          };
        }>,
    },
  };
}

function createExecutionParityObserver(base: string, transport: typeof fetch) {
  const origin = new URL(base).origin;
  const observations: string[] = [];
  const counts: Record<string, number> = {};
  const sessionTags = new Map<string, string>();
  const tempSetTags = new Map<string, string>();
  const traceTags = new Map<string, string>();
  let calls = 0;

  const fixedUuids = new Set([
    AIP_EXEC_MISSING_TRACE_ID,
    '11111111-1111-4111-8111-111111111101',
    '11111111-1111-4111-8111-111111111102',
    '11111111-1111-4111-8111-111111111103',
    '11111111-1111-4111-8111-111111111104',
    '11111111-1111-4111-8111-111111111105',
    '11111111-1111-4111-8111-111111111106',
    '22222222-2222-4222-8222-222222222201',
    '22222222-2222-4222-8222-222222222202',
    '22222222-2222-4222-8222-222222222203',
  ]);

  const tagSessionRid = (value: string): string => {
    if (value === AIP_EXEC_MISSING_SESSION_RID) return value;
    let tag = sessionTags.get(value);
    if (!tag) {
      tag = `<session-${sessionTags.size + 1}>`;
      sessionTags.set(value, tag);
    }
    return tag;
  };

  const tagTempSetRid = (value: string): string => {
    let tag = tempSetTags.get(value);
    if (!tag) {
      tag = `<temp-set-${tempSetTags.size + 1}>`;
      tempSetTags.set(value, tag);
    }
    return tag;
  };

  const tagDynamicTrace = (value: string): string => {
    if (fixedUuids.has(value)) return value;
    let tag = traceTags.get(value);
    if (!tag) {
      tag = `<trace-${traceTags.size + 1}>`;
      traceTags.set(value, tag);
    }
    return tag;
  };

  const normalizeString = (value: string): string => {
    if (SESSION_RID_PATTERN.test(value)) return tagSessionRid(value);
    if (TEMP_SET_RID_PATTERN.test(value)) return tagTempSetRid(value);
    if (UUID_PATTERN.test(value) && !fixedUuids.has(value)) return tagDynamicTrace(value);
    if (ISO_TIME_PATTERN.test(value)) return '<iso-time>';
    return value;
  };

  const normalizePath = (pathname: string) =>
    pathname.split('/').map(segment => {
      try {
        const decoded = decodeURIComponent(segment);
        const mapped = normalizeString(decoded);
        return mapped === decoded ? segment : mapped;
      } catch {
        return segment;
      }
    }).join('/');

  const normalizeCountKey = (method: string, pathname: string) =>
    `${method} ${pathname
      .replace(/\/sessions\/ri\.aip-agents\.\.session\.[a-f0-9-]+/, match =>
        match.endsWith(AIP_EXEC_MISSING_SESSION_RID) ? match : '/sessions/{sessionRid}')
      .replace(/\/sessionTraces\/[a-f0-9-]+/, match =>
        match.endsWith(AIP_EXEC_MISSING_TRACE_ID) ? match : '/sessionTraces/{sessionTraceId}')}`;

  const normalizeJson = (value: unknown): unknown => {
    if (typeof value === 'string') return normalizeString(value);
    if (Array.isArray(value)) return value.map(normalizeJson);
    if (value && typeof value === 'object') {
      const entries = Object.entries(value as Record<string, unknown>);
      entries.sort(([a], [b]) => a.localeCompare(b));
      const out: Record<string, unknown> = {};
      for (const [key, entry] of entries) {
        if (key === 'errorInstanceId') {
          assert.equal(typeof entry, 'string');
          assert.ok((entry as string).length > 0);
          continue;
        }
        if (key === 'errorDescription') continue;
        out[key] = normalizeJson(entry);
      }
      return out;
    }
    return value;
  };

  const normalizeBodyText = (text: string, contentType: string): string => {
    if (!text) return '';
    if (contentType.includes('application/json')) {
      try {
        return JSON.stringify(normalizeJson(JSON.parse(text)));
      } catch {
        return text;
      }
    }
    return text;
  };

  const observeFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    assert.equal(url.origin, origin, `unexpected external egress: ${request.url}`);
    const reqText = request.method === 'GET' || request.method === 'HEAD' || request.method === 'DELETE'
      ? ''
      : await request.clone().text();
    const countKey = normalizeCountKey(request.method, url.pathname);
    counts[countKey] = (counts[countKey] ?? 0) + 1;
    calls++;

    const response = await transport(request);
    const contentType = (response.headers.get('content-type') ?? '').split(';', 1)[0].trim().toLowerCase();
    const allow = response.headers.get('allow') ?? '';
    const normPath = normalizePath(url.pathname);
    const normReqBody = normalizeBodyText(reqText, request.headers.get('content-type') ?? 'application/json');

    // For streaming application/octet-stream responses, reserve slot now and record normalized text as it streams.
    if (response.status === 200 && contentType === 'application/octet-stream' && response.body) {
      const slot = observations.length;
      observations.push('');
      const chunks: Uint8Array[] = [];
      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      const passthrough = new ReadableStream<Uint8Array>({
        async pull(controller) {
          const { value, done } = await reader.read();
          if (done) {
            const combined = chunks.map(c => decoder.decode(c, { stream: true })).join('') + decoder.decode();
            observations[slot] = JSON.stringify({
              method: request.method,
              path: normPath,
              search: url.search,
              reqBody: normReqBody,
              status: response.status,
              contentType,
              allow,
              resBody: combined,
            });
            controller.close();
            return;
          }
          chunks.push(value);
          controller.enqueue(value);
        },
        async cancel(reason) {
          await reader.cancel(reason).catch(() => undefined);
          const combined = chunks.map(c => decoder.decode(c, { stream: true })).join('') + decoder.decode();
          observations[slot] = JSON.stringify({
            method: request.method,
            path: normPath,
            search: url.search,
            reqBody: normReqBody,
            status: response.status,
            contentType,
            allow,
            resBody: combined,
          });
        },
      });
      return new Response(passthrough, {
        status: response.status,
        headers: response.headers,
      });
    }

    const resText = response.status === 204 ? '' : await response.clone().text();
    observations.push(JSON.stringify({
      method: request.method,
      path: normPath,
      search: url.search,
      reqBody: normReqBody,
      status: response.status,
      contentType,
      allow,
      resBody: normalizeBodyText(resText, contentType),
    }));
    return response;
  };

  return {
    observeFetch,
    summary: () => ({
      calls,
      counts,
      observations,
      digest: digest(observations.join('\n')),
    }),
  };
}

export interface AipExecutionServerHandle {
  base: string;
  token: string;
  transport: typeof fetch;
  llm: AipExecutionLlmController;
  close(): Promise<void>;
}

export async function assertAipAgentsExecutionTracesClients(
  t: TestContext,
  startServer: (version: string) => Promise<AipExecutionServerHandle>,
): Promise<void> {
  const reference: string[] = [];

  for (const [version, specifier] of implementations) {
    await t.test(`AIP Agents 2/2 (7 ops) contract with OSDK ${version}`, async sub => {
      const handle = await startServer(version);
      sub.after(() => handle.close());

      const clientPath = require.resolve(specifier);
      const { createPlatformClient } = require(clientPath) as {
        createPlatformClient: (
          url: string,
          tokenProvider: () => Promise<string>,
          options: undefined,
          fetchImpl: typeof fetch,
        ) => unknown;
      };
      const { foundryPlatformFetch } = require(
        require.resolve('@osdk/shared.net.platformapi', { paths: [clientPath] }),
      ) as { foundryPlatformFetch: PlatformFetch };

      const { observeFetch, summary } = createExecutionParityObserver(handle.base, handle.transport);
      const platform = createPlatformClient(handle.base, async () => handle.token, undefined, observeFetch);
      const sdk = createAipExecutionClient(platform, foundryPlatformFetch);

      const authed = (path: string, init: RequestInit = {}) =>
        observeFetch(new URL(path, handle.base), {
          ...init,
          headers: { authorization: 'Bearer ' + handle.token, ...(init.headers ?? {}) },
        });
      const raw = (path: string, init: RequestInit = {}) =>
        observeFetch(new URL(path, handle.base), init);

      // Create fresh session for execution & trace checks
      const session = await sdk.Sessions.create(AIP_EXEC_AGENT_RID, { agentVersion: '1.0' }, { preview: true });
      assert.match(session.rid, SESSION_RID_PATTERN);
      assert.equal(session.metadata.messageCount, 0);
      assert.equal(session.metadata.title, '');

      // =========================================================================
      // 1. Contents.get — GET .../content (empty session + error cases)
      // =========================================================================
      const emptyContent = await sdk.Contents.get(AIP_EXEC_AGENT_RID, session.rid, { preview: true });
      assert.deepEqual(emptyContent, { exchanges: [] });

      await assert.rejects(
        sdk.Contents.get(AIP_EXEC_AGENT_RID, AIP_EXEC_MISSING_SESSION_RID, { preview: true }),
        { statusCode: 404, errorName: 'SessionNotFound' },
      );
      await assert.rejects(
        sdk.Contents.get(AIP_EXEC_HIDDEN_AGENT_RID, AIP_EXEC_MISSING_SESSION_RID, { preview: true }),
        { statusCode: 404, errorName: 'AgentNotFound' },
      );
      await assert.rejects(
        sdk.Contents.get(AIP_EXEC_AGENT_RID, session.rid, {}),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );

      // =========================================================================
      // 2. Sessions.updateTitle — PUT .../updateTitle
      // =========================================================================
      const titleRes = await sdk.Sessions.updateTitle(
        AIP_EXEC_AGENT_RID,
        session.rid,
        { title: 'Order Dispatch Review' },
        { preview: true },
      );
      assert.equal(titleRes, undefined);
      const afterTitle = await sdk.Sessions.get(AIP_EXEC_AGENT_RID, session.rid, { preview: true });
      assert.equal(afterTitle.metadata.title, 'Order Dispatch Review');

      // 200-code-point truncation (including multi-byte Unicode emoji)
      const longTitle = '📦'.repeat(205);
      await sdk.Sessions.updateTitle(AIP_EXEC_AGENT_RID, session.rid, { title: longTitle }, { preview: true });
      const afterLongTitle = await sdk.Sessions.get(AIP_EXEC_AGENT_RID, session.rid, { preview: true });
      assert.equal([...afterLongTitle.metadata.title].length, 200);

      // Empty string title explicitly overrides default
      await sdk.Sessions.updateTitle(AIP_EXEC_AGENT_RID, session.rid, { title: '' }, { preview: true });
      const afterEmptyTitle = await sdk.Sessions.get(AIP_EXEC_AGENT_RID, session.rid, { preview: true });
      assert.equal(afterEmptyTitle.metadata.title, '');

      // Error cases
      await assert.rejects(
        sdk.Sessions.updateTitle(AIP_EXEC_AGENT_RID, session.rid, { title: 42 }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidArgument' },
      );
      await assert.rejects(
        sdk.Sessions.updateTitle(AIP_EXEC_AGENT_RID, session.rid, { title: 'ok', extra: true }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidArgument' },
      );
      await assert.rejects(
        sdk.Sessions.updateTitle(AIP_EXEC_READONLY_AGENT_RID, AIP_EXEC_MISSING_SESSION_RID, { title: 'nope' }, { preview: true }),
        { statusCode: 403, errorName: 'AipStudioSessionPermissionDenied' },
      );
      await assert.rejects(
        sdk.Sessions.updateTitle(AIP_EXEC_HIDDEN_AGENT_RID, AIP_EXEC_MISSING_SESSION_RID, { title: 'nope' }, { preview: true }),
        { statusCode: 404, errorName: 'AgentNotFound' },
      );
      await assert.rejects(
        sdk.Sessions.updateTitle(AIP_EXEC_AGENT_RID, AIP_EXEC_MISSING_SESSION_RID, { title: 'nope' }, { preview: true }),
        { statusCode: 404, errorName: 'SessionNotFound' },
      );
      await assert.rejects(
        sdk.Sessions.updateTitle(AIP_EXEC_AGENT_RID, session.rid, { title: 'no preview' }, {}),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );

      // =========================================================================
      // 3. Sessions.ragContext — PUT .../ragContext
      // =========================================================================
      const ragDefault = await sdk.Sessions.ragContext(
        AIP_EXEC_AGENT_RID,
        session.rid,
        { userInput: { text: 'Check shipment status' } },
        { preview: true },
      );
      assert.deepEqual(ragDefault.functionRetrievedContexts, [{
        functionRid: AIP_EXEC_CONTEXT_FN_RID,
        functionVersion: '1.0.0',
        retrievedPrompt: 'Order A100 is packed.',
      }]);
      assert.deepEqual(ragDefault.objectContexts, [{
        objectRids: [...AIP_EXEC_ORDER_RIDS],
        propertyTypeRids: [...AIP_EXEC_PROPERTY_TYPE_RIDS],
      }]);

      const ragCustom = await sdk.Sessions.ragContext(
        AIP_EXEC_AGENT_RID,
        session.rid,
        {
          userInput: { text: 'Check shipment B200' },
          parameterInputs: { order: { type: 'string', value: 'B200' } },
        },
        { preview: true },
      );
      assert.deepEqual(ragCustom.functionRetrievedContexts, [{
        functionRid: AIP_EXEC_CONTEXT_FN_RID,
        functionVersion: '1.0.0',
        retrievedPrompt: 'Order B200 is packed.',
      }]);

      // Error cases
      await assert.rejects(
        sdk.Sessions.ragContext(AIP_EXEC_AGENT_RID, session.rid, { userInput: { text: '   ' } }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidArgument' },
      );
      await assert.rejects(
        sdk.Sessions.ragContext(AIP_EXEC_AGENT_RID, session.rid, {
          userInput: { text: 'shipment' },
          parameterInputs: { unknownParam: { type: 'string', value: 'x' } },
        }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidParameter' },
      );
      await assert.rejects(
        sdk.Sessions.ragContext(AIP_EXEC_AGENT_RID, session.rid, {
          userInput: { text: 'shipment' },
          parameterInputs: { order: { type: 'objectSet', ontology: 'yataverse', objectSet: { type: 'base', objectType: 'OrderItem' } } },
        }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidParameterType' },
      );
      await assert.rejects(
        sdk.Sessions.ragContext(AIP_EXEC_READONLY_AGENT_RID, AIP_EXEC_MISSING_SESSION_RID, { userInput: { text: 'hi' } }, { preview: true }),
        { statusCode: 403, errorName: 'AipStudioSessionPermissionDenied' },
      );
      await assert.rejects(
        sdk.Sessions.ragContext(AIP_EXEC_HIDDEN_AGENT_RID, AIP_EXEC_MISSING_SESSION_RID, { userInput: { text: 'hi' } }, { preview: true }),
        { statusCode: 404, errorName: 'AgentNotFound' },
      );
      await assert.rejects(
        sdk.Sessions.ragContext(AIP_EXEC_AGENT_RID, AIP_EXEC_MISSING_SESSION_RID, { userInput: { text: 'hi' } }, { preview: true }),
        { statusCode: 404, errorName: 'SessionNotFound' },
      );
      await assert.rejects(
        sdk.Sessions.ragContext(AIP_EXEC_AGENT_RID, session.rid, { userInput: { text: 'hi' } }, {}),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );

      // =========================================================================
      // 4. Sessions.blockingContinue — POST .../blockingContinue
      // =========================================================================
      const traceId1 = '11111111-1111-4111-8111-111111111101';
      const turn1 = await sdk.Sessions.blockingContinue(
        AIP_EXEC_AGENT_RID,
        session.rid,
        {
          userInput: { text: 'Check shipment and quote order B200' },
          parameterInputs: { order: { type: 'string', value: 'B200' } },
          sessionTraceId: traceId1,
        },
        { preview: true },
      );
      assert.equal(turn1.agentMarkdownResponse, 'Shipment B200 is packed. Quote total is 7 across 1 open order.');
      assert.equal(turn1.sessionTraceId, traceId1);
      assert.equal(turn1.interruptedOutput, false);
      assert.equal(turn1.totalTokensUsed, 37);
      assert.deepEqual(turn1.parameterUpdates.summary, { type: 'string', value: 'B200 quoted=7 open=1' });
      assert.equal(turn1.parameterUpdates.selectedOrders?.type, 'objectSet');
      assert.ok(turn1.parameterUpdates.selectedOrders.value.startsWith(TEMPORARY_OBJECT_SET_RID_PREFIX));

      // Verify trace #1: COMPLETE + contexts + toolCallGroups (FUNCTION, OBJECT_QUERY, UPDATE_APPLICATION_VARIABLE)
      const trace1 = await sdk.SessionTraces.get(AIP_EXEC_AGENT_RID, session.rid, traceId1, { preview: true });
      assert.equal(trace1.id, traceId1);
      assert.equal(trace1.status, 'COMPLETE');
      assert.deepEqual(trace1.contexts, {
        objectContexts: [{
          objectRids: [...AIP_EXEC_ORDER_RIDS],
          propertyTypeRids: [...AIP_EXEC_PROPERTY_TYPE_RIDS],
        }],
        functionRetrievedContexts: [{
          functionRid: AIP_EXEC_CONTEXT_FN_RID,
          functionVersion: '1.0.0',
          retrievedPrompt: 'Order B200 is packed.',
        }],
      });
      assert.equal(trace1.toolCallGroups.length, 2);
      assert.deepEqual(
        trace1.toolCallGroups[0].toolCalls.map(c => c.toolMetadata.type),
        ['FUNCTION', 'OBJECT_QUERY'],
      );
      assert.deepEqual(
        trace1.toolCallGroups[1].toolCalls.map(c => c.toolMetadata.type),
        ['UPDATE_APPLICATION_VARIABLE', 'UPDATE_APPLICATION_VARIABLE'],
      );
      assert.deepEqual(trace1.toolCallGroups[1].toolCalls[1].output, {
        type: 'success',
        output: { type: 'rid', rid: turn1.parameterUpdates.selectedOrders.value },
      });

      // Turn 2: contextsOverride + requestClarification (no committed variable update!)
      const traceId2 = '11111111-1111-4111-8111-111111111102';
      const turn2 = await sdk.Sessions.blockingContinue(
        AIP_EXEC_AGENT_RID,
        session.rid,
        {
          userInput: { text: 'need-clarification' },
          contextsOverride: [
            {
              type: 'functionRetrievedContext',
              functionRid: AIP_EXEC_CONTEXT_FN_RID,
              functionVersion: '1.0.0',
              retrievedPrompt: 'Manual override prompt',
            },
            {
              type: 'objectContext',
              objectRids: [AIP_EXEC_ORDER_RIDS[0]],
              propertyTypeRids: [AIP_EXEC_PROPERTY_TYPE_RIDS[0], AIP_EXEC_PROPERTY_TYPE_RIDS[1]],
            },
          ],
          sessionTraceId: traceId2,
        },
        { preview: true },
      );
      assert.equal(turn2.agentMarkdownResponse, 'Which warehouse should fulfill this order?');
      assert.equal(turn2.sessionTraceId, traceId2);
      assert.equal(turn2.totalTokensUsed, 11);
      assert.deepEqual(turn2.parameterUpdates, {});

      const trace2 = await sdk.SessionTraces.get(AIP_EXEC_AGENT_RID, session.rid, traceId2, { preview: true });
      assert.equal(trace2.status, 'COMPLETE');
      assert.equal(trace2.toolCallGroups.length, 2);
      assert.equal(trace2.toolCallGroups[0].toolCalls[0].output, undefined);
      assert.deepEqual(trace2.toolCallGroups[1].toolCalls, [{
        toolMetadata: { type: 'REQUEST_CLARIFICATION', name: 'Request clarification' },
        input: { inputs: { question: { type: 'string', value: 'Which warehouse should fulfill this order?' } } },
      }]);

      // Turn 3: follow-up answering clarification (auto-generated sessionTraceId)
      const turn3 = await sdk.Sessions.blockingContinue(
        AIP_EXEC_AGENT_RID,
        session.rid,
        { userInput: { text: 'Osaka warehouse' } },
        { preview: true },
      );
      assert.equal(turn3.agentMarkdownResponse, 'Confirmed dispatch from Osaka warehouse.');
      assert.match(turn3.sessionTraceId, UUID_PATTERN);

      // blockingContinue error cases
      await assert.rejects(
        sdk.Sessions.blockingContinue(AIP_EXEC_AGENT_RID, session.rid, {
          userInput: { text: 'duplicate trace' },
          sessionTraceId: traceId1,
        }, { preview: true }),
        { statusCode: 400, errorName: 'SessionTraceIdAlreadyExists' },
      );
      await assert.rejects(
        sdk.Sessions.blockingContinue(AIP_EXEC_AGENT_RID, session.rid, {
          userInput: { text: 'bad trace id' },
          sessionTraceId: 'not-a-uuid',
        }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidArgument' },
      );
      await assert.rejects(
        sdk.Sessions.blockingContinue(AIP_EXEC_AGENT_RID, session.rid, {
          userInput: { text: 'messageId rejected on blocking' },
          messageId: '22222222-2222-4222-8222-222222222201',
        }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidArgument' },
      );
      // Upstream 429 -> 400 RateLimitExceeded
      const failedRateTrace = '11111111-1111-4111-8111-111111111103';
      await assert.rejects(
        sdk.Sessions.blockingContinue(AIP_EXEC_AGENT_RID, session.rid, {
          userInput: { text: 'trigger-rate-limit' },
          sessionTraceId: failedRateTrace,
        }, { preview: true }),
        { statusCode: 400, errorName: 'RateLimitExceeded' },
      );
      // Upstream 500 -> 500 SessionExecutionFailed + trace recorded in closedTraces (COMPLETE)
      const failedErrTrace = '11111111-1111-4111-8111-111111111104';
      await assert.rejects(
        sdk.Sessions.blockingContinue(AIP_EXEC_AGENT_RID, session.rid, {
          userInput: { text: 'trigger-model-error' },
          sessionTraceId: failedErrTrace,
        }, { preview: true }),
        { statusCode: 500, errorName: 'SessionExecutionFailed' },
      );
      const closedTrace = await sdk.SessionTraces.get(AIP_EXEC_AGENT_RID, session.rid, failedErrTrace, { preview: true });
      assert.equal(closedTrace.id, failedErrTrace);
      assert.equal(closedTrace.status, 'COMPLETE');
      assert.deepEqual(closedTrace.toolCallGroups, []);

      // Reusing a closed trace ID also fails with SessionTraceIdAlreadyExists
      await assert.rejects(
        sdk.Sessions.blockingContinue(AIP_EXEC_AGENT_RID, session.rid, {
          userInput: { text: 'reuse closed trace' },
          sessionTraceId: failedErrTrace,
        }, { preview: true }),
        { statusCode: 400, errorName: 'SessionTraceIdAlreadyExists' },
      );

      await assert.rejects(
        sdk.Sessions.blockingContinue(AIP_EXEC_READONLY_AGENT_RID, AIP_EXEC_MISSING_SESSION_RID, {
          userInput: { text: 'readonly' },
        }, { preview: true }),
        { statusCode: 403, errorName: 'AipStudioSessionPermissionDenied' },
      );
      await assert.rejects(
        sdk.Sessions.blockingContinue(AIP_EXEC_HIDDEN_AGENT_RID, AIP_EXEC_MISSING_SESSION_RID, {
          userInput: { text: 'hidden' },
        }, { preview: true }),
        { statusCode: 404, errorName: 'AgentNotFound' },
      );
      await assert.rejects(
        sdk.Sessions.blockingContinue(AIP_EXEC_AGENT_RID, AIP_EXEC_MISSING_SESSION_RID, {
          userInput: { text: 'missing' },
        }, { preview: true }),
        { statusCode: 404, errorName: 'SessionNotFound' },
      );
      await assert.rejects(
        sdk.Sessions.blockingContinue(AIP_EXEC_AGENT_RID, session.rid, { userInput: { text: 'no preview' } }, {}),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );

      // =========================================================================
      // 5. Sessions.streamingContinue — POST .../streamingContinue (completed stream)
      // =========================================================================
      const streamTraceId = '11111111-1111-4111-8111-111111111105';
      const streamMsgId = '22222222-2222-4222-8222-222222222201';
      const streamRes = await sdk.Sessions.streamingContinue(
        AIP_EXEC_AGENT_RID,
        session.rid,
        {
          userInput: { text: 'stream-summary' },
          sessionTraceId: streamTraceId,
          messageId: streamMsgId,
        },
        { preview: true },
      );
      assert.equal(streamRes.status, 200);
      assert.equal(streamRes.headers.get('content-type'), 'application/octet-stream');
      const streamedText = await streamRes.text();
      assert.equal(streamedText, 'Stream summary complete.');

      const streamTrace = await sdk.SessionTraces.get(AIP_EXEC_AGENT_RID, session.rid, streamTraceId, { preview: true });
      assert.equal(streamTrace.status, 'COMPLETE');

      // Invalid messageId / preview missing on streamingContinue
      await assert.rejects(
        sdk.Sessions.streamingContinue(AIP_EXEC_AGENT_RID, session.rid, {
          userInput: { text: 'stream-summary' },
          messageId: 'invalid-uuid',
        }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidArgument' },
      );
      await assert.rejects(
        sdk.Sessions.streamingContinue(AIP_EXEC_READONLY_AGENT_RID, AIP_EXEC_MISSING_SESSION_RID, {
          userInput: { text: 'stream-summary' },
        }, { preview: true }),
        { statusCode: 403, errorName: 'AipStudioSessionPermissionDenied' },
      );
      await assert.rejects(
        sdk.Sessions.streamingContinue(AIP_EXEC_AGENT_RID, session.rid, { userInput: { text: 'stream-summary' } }, {}),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );

      // =========================================================================
      // 6. Sessions.streamingContinue + IN_PROGRESS trace + 409 conflict + Sessions.cancel (discard & replace)
      // =========================================================================
      // 6a. Cancel WITHOUT response (discard exchange -> closedTraces)
      const cancelDiscardTrace = '11111111-1111-4111-8111-111111111106';
      const cancelDiscardMsgId = '22222222-2222-4222-8222-222222222202';
      const gatedRes1 = await sdk.Sessions.streamingContinue(
        AIP_EXEC_AGENT_RID,
        session.rid,
        {
          userInput: { text: 'stream-cancel-discard' },
          sessionTraceId: cancelDiscardTrace,
          messageId: cancelDiscardMsgId,
        },
        { preview: true },
      );
      assert.equal(gatedRes1.status, 200);
      assert.equal(gatedRes1.headers.get('content-type'), 'application/octet-stream');
      const reader1 = gatedRes1.body!.getReader();
      const firstChunk1 = await reader1.read();
      assert.equal(firstChunk1.done, false);
      assert.equal(new TextDecoder().decode(firstChunk1.value), 'Working...');

      // Active trace is IN_PROGRESS
      const inProgressTrace = await sdk.SessionTraces.get(AIP_EXEC_AGENT_RID, session.rid, cancelDiscardTrace, { preview: true });
      assert.equal(inProgressTrace.id, cancelDiscardTrace);
      assert.equal(inProgressTrace.status, 'IN_PROGRESS');

      // Concurrent blockingContinue -> 409 SessionExchangeInProgress
      await assert.rejects(
        sdk.Sessions.blockingContinue(AIP_EXEC_AGENT_RID, session.rid, {
          userInput: { text: 'while busy' },
        }, { preview: true }),
        { statusCode: 409, errorName: 'SessionExchangeInProgress' },
      );

      // Wrong messageId on cancel -> 400 CancelSessionFailedMessageNotInProgress
      await assert.rejects(
        sdk.Sessions.cancel(AIP_EXEC_AGENT_RID, session.rid, {
          messageId: '22222222-2222-4222-8222-222222222203',
        }, { preview: true }),
        { statusCode: 400, errorName: 'CancelSessionFailedMessageNotInProgress' },
      );

      // Cancel without replacement -> returns {}
      const cancelDiscardResult = await sdk.Sessions.cancel(
        AIP_EXEC_AGENT_RID,
        session.rid,
        { messageId: cancelDiscardMsgId },
        { preview: true },
      );
      assert.deepEqual(cancelDiscardResult, {});

      // Release gated backend and drain stream
      handle.llm.releaseGate();
      while (!(await reader1.read()).done) { /* drain */ }
      reader1.releaseLock();

      const afterDiscardTrace = await sdk.SessionTraces.get(AIP_EXEC_AGENT_RID, session.rid, cancelDiscardTrace, { preview: true });
      assert.equal(afterDiscardTrace.status, 'COMPLETE');

      // 6b. Cancel WITH replacement response -> returns { result } with interruptedOutput: true
      const cancelReplaceMsgId = '22222222-2222-4222-8222-222222222203';
      const gatedRes2 = await sdk.Sessions.streamingContinue(
        AIP_EXEC_AGENT_RID,
        session.rid,
        {
          userInput: { text: 'stream-cancel-replace' },
          messageId: cancelReplaceMsgId,
        },
        { preview: true },
      );
      assert.equal(gatedRes2.status, 200);
      const reader2 = gatedRes2.body!.getReader();
      const firstChunk2 = await reader2.read();
      assert.equal(firstChunk2.done, false);
      assert.equal(new TextDecoder().decode(firstChunk2.value), 'Working...');

      const cancelReplaceResult = await sdk.Sessions.cancel(
        AIP_EXEC_AGENT_RID,
        session.rid,
        { messageId: cancelReplaceMsgId, response: 'Interrupted partial response saved.' },
        { preview: true },
      );
      assert.ok(cancelReplaceResult.result);
      assert.equal(cancelReplaceResult.result.agentMarkdownResponse, 'Interrupted partial response saved.');
      assert.equal(cancelReplaceResult.result.interruptedOutput, true);
      assert.deepEqual(cancelReplaceResult.result.parameterUpdates, {});
      assert.match(cancelReplaceResult.result.sessionTraceId, UUID_PATTERN);

      handle.llm.releaseGate();
      while (!(await reader2.read()).done) { /* drain */ }
      reader2.releaseLock();

      const afterReplaceTrace = await sdk.SessionTraces.get(
        AIP_EXEC_AGENT_RID,
        session.rid,
        cancelReplaceResult.result.sessionTraceId,
        { preview: true },
      );
      assert.equal(afterReplaceTrace.status, 'COMPLETE');

      // Cancel error cases when idle
      await assert.rejects(
        sdk.Sessions.cancel(AIP_EXEC_AGENT_RID, session.rid, { messageId: cancelReplaceMsgId }, { preview: true }),
        { statusCode: 400, errorName: 'CancelSessionFailedMessageNotInProgress' },
      );
      await assert.rejects(
        sdk.Sessions.cancel(AIP_EXEC_AGENT_RID, session.rid, { messageId: 'bad-uuid' }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidArgument' },
      );
      await assert.rejects(
        sdk.Sessions.cancel(AIP_EXEC_AGENT_RID, session.rid, { messageId: cancelReplaceMsgId, response: 123 }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidArgument' },
      );
      await assert.rejects(
        sdk.Sessions.cancel(AIP_EXEC_READONLY_AGENT_RID, AIP_EXEC_MISSING_SESSION_RID, { messageId: cancelReplaceMsgId }, { preview: true }),
        { statusCode: 403, errorName: 'AipStudioSessionPermissionDenied' },
      );
      await assert.rejects(
        sdk.Sessions.cancel(AIP_EXEC_AGENT_RID, session.rid, { messageId: cancelReplaceMsgId }, {}),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );

      // =========================================================================
      // 7. Contents.get & SessionTraces.get final state & error checks
      // =========================================================================
      const finalContent = await sdk.Contents.get(AIP_EXEC_AGENT_RID, session.rid, { preview: true });
      // Exchanges: turn1 (blocking), turn2 (clarification), turn3 (follow-up), stream-summary, cancel-replace (5 total; discard excluded)
      assert.equal(finalContent.exchanges.length, 5);
      assert.deepEqual(
        finalContent.exchanges.map(e => [e.userInput.text, e.result.interruptedOutput]),
        [
          ['Check shipment and quote order B200', false],
          ['need-clarification', false],
          ['Osaka warehouse', false],
          ['stream-summary', false],
          ['stream-cancel-replace', true],
        ],
      );
      assert.equal(finalContent.exchanges[3].result.agentMarkdownResponse, 'Stream summary complete.');
      assert.equal(finalContent.exchanges[3].result.totalTokensUsed, 18);
      assert.equal(finalContent.exchanges[4].result.agentMarkdownResponse, 'Interrupted partial response saved.');

      const finalMeta = await sdk.Sessions.get(AIP_EXEC_AGENT_RID, session.rid, { preview: true });
      assert.equal(finalMeta.metadata.messageCount, 10);

      // SessionTraces.get error cases
      await assert.rejects(
        sdk.SessionTraces.get(AIP_EXEC_AGENT_RID, session.rid, AIP_EXEC_MISSING_TRACE_ID, { preview: true }),
        { statusCode: 404, errorName: 'SessionTraceNotFound' },
      );
      await assert.rejects(
        sdk.SessionTraces.get(AIP_EXEC_AGENT_RID, AIP_EXEC_MISSING_SESSION_RID, AIP_EXEC_MISSING_TRACE_ID, { preview: true }),
        { statusCode: 404, errorName: 'SessionNotFound' },
      );
      await assert.rejects(
        sdk.SessionTraces.get(AIP_EXEC_HIDDEN_AGENT_RID, AIP_EXEC_MISSING_SESSION_RID, AIP_EXEC_MISSING_TRACE_ID, { preview: true }),
        { statusCode: 404, errorName: 'AgentNotFound' },
      );
      await assert.rejects(
        sdk.SessionTraces.get(AIP_EXEC_AGENT_RID, session.rid, traceId1, {}),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );

      // =========================================================================
      // 8. Method Validation (405 + Allow) & Auth (401) across all 7 endpoints
      // =========================================================================
      const baseSession = `${AIP_AGENTS_ROOT}/${AIP_EXEC_AGENT_RID}/sessions/${session.rid}`;
      const contentPath = `${baseSession}/content?preview=true`;
      const updateTitlePath = `${baseSession}/updateTitle?preview=true`;
      const ragContextPath = `${baseSession}/ragContext?preview=true`;
      const blockingPath = `${baseSession}/blockingContinue?preview=true`;
      const streamingPath = `${baseSession}/streamingContinue?preview=true`;
      const cancelPath = `${baseSession}/cancel?preview=true`;
      const tracePath = `${baseSession}/sessionTraces/${traceId1}?preview=true`;

      for (const [method, path, expectedAllow] of [
        ['POST', contentPath, 'GET'],
        ['POST', updateTitlePath, 'PUT'],
        ['POST', ragContextPath, 'PUT'],
        ['GET', blockingPath, 'POST'],
        ['GET', streamingPath, 'POST'],
        ['GET', cancelPath, 'POST'],
        ['POST', tracePath, 'GET'],
      ] as const) {
        const res = await authed(path, { method });
        assert.equal(res.status, 405, `${method} ${path}`);
        assert.equal(res.headers.get('allow'), expectedAllow, `Allow header for ${method} ${path}`);
        assert.equal((await res.json()).errorName, 'MethodNotAllowed');
      }

      for (const [method, path] of [
        ['GET', contentPath],
        ['PUT', updateTitlePath],
        ['PUT', ragContextPath],
        ['POST', blockingPath],
        ['POST', streamingPath],
        ['POST', cancelPath],
        ['GET', tracePath],
      ] as const) {
        const missingAuth = await raw(path, { method });
        assert.equal(missingAuth.status, 401, `missing auth ${method} ${path}`);
        assert.equal((await missingAuth.json()).errorName, 'MissingCredentials');

        const badAuth = await raw(path, {
          method,
          headers: { authorization: 'Bearer invalid-token' },
        });
        assert.equal(badAuth.status, 401, `bad auth ${method} ${path}`);
        assert.equal((await badAuth.json()).errorName, 'Default:Unauthorized');
      }

      const result = summary();
      assert.ok(result.calls >= 70, `expected >= 70 calls, got ${result.calls}`);
      if (reference.length) {
        assert.equal(result.observations.length, reference.length);
        result.observations.forEach((entry, i) => assert.equal(entry, reference[i], `request ${i}`));
      } else {
        reference.push(...result.observations);
      }
      sub.diagnostic('OSDK_PLATFORM_OBSERVED ' + JSON.stringify({
        version,
        suite: 'aip_agents_execution_traces',
        calls: result.calls,
        counts: result.counts,
        digest: result.digest,
      }));
    });
  }
}
