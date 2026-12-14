import type { HostedQueryRegistry } from '../../src/osdk/async-query.mts';
import { executionCoordinatorRpc } from '../../src/osdk/remote-function-executions.mts';
import {
  AIP_AGENTS_MAX_BODY_BYTES,
  AIP_AGENTS_MAX_STATE_BYTES,
  AIP_AGENTS_MAX_TEXT,
  AIP_AGENTS_SESSION_TTL_MS,
  STUDIO_READ_SCOPE,
  STUDIO_WRITE_SCOPE,
  aipAgentSessionOwnerKey,
  aipStudioAllowedMethods,
  aipStudioOperation,
  aipStudioRoute,
  aipStudioScope,
  findAipAgentSession,
  handleAipAgentsCatalogSessionRequest,
  isAipAgentsCatalogSessionRoute,
  parseAipAgentCatalogEntries,
  parseAipAgentJsonBytes,
  requiredStudioText,
  resolveAipAgentCatalogEntry,
  resolveAipAgentVersion,
  validateAipStudioQuery,
  type AipAgentCatalogEntry,
  type AipAgentMetadataConfig,
  type AipAgentPrincipal,
  type AipAgentsSessionStore,
  type AipStudioRoute,
} from '../../src/osdk/aip-agents.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { CHAT_COMPLETIONS_PATH, serveChatCompletion } from './foundry-chat-completions.mts';
import { sealedEnvelope } from './foundry-sealed-envelope.mts';
import { studioObjectQueryTools, type ObjectQueryConfig, type StudioObjectQueryAccess } from './foundry-aip-studio-object-query.mts';
import { studioFunctionTools, type OpenFunctionTool } from './foundry-aip-studio-functions.mts';
import { clarificationTool, studioGenerate, type ModelMessage } from './foundry-aip-studio-model.mts';
import { studioDocumentPassages, type DocumentAccess, type DocumentContext, type DocumentPassage } from './foundry-aip-studio-documents.mts';
import { studioVariables, studioExecutionFailed as modelFailed,
  type ModelTool, type PlannedVariable, type ToolGroup, type VariableUpdates } from './foundry-aip-studio-variables.mts';
import { isStudioRecord as record, studioContexts, studioParameterInputs,
  type StudioContextConfig, type StudioInputs, type StudioContexts } from './foundry-aip-studio-context.mts';
import { studioObjectHistory, type ObjectReference, type OpenObjectAccess } from './foundry-aip-studio-objects.mts';

export { STUDIO_READ_SCOPE, STUDIO_WRITE_SCOPE, aipStudioAllowedMethods, aipStudioOperation, aipStudioRoute, aipStudioScope };

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const life = AIP_AGENTS_SESSION_TTL_MS;
const maxText = AIP_AGENTS_MAX_TEXT;
const maxState = AIP_AGENTS_MAX_STATE_BYTES;

type Principal = AipAgentPrincipal;
type AgentMetadata = AipAgentMetadataConfig;
type ModelVersion = StudioContextConfig & { version: string; model: string; instructions?: string; metadata?: AgentMetadata; updateVariables?: string[]; documentContext?: DocumentContext;
  requestClarification?: boolean; functionTools?: Parameters<typeof studioFunctionTools>[0]; objectQuery?: ObjectQueryConfig };
type CatalogEntry = AipAgentCatalogEntry<ModelVersion>;
type Result = { agentMarkdownResponse: string; sessionTraceId: string; interruptedOutput: boolean; parameterUpdates?: VariableUpdates; totalTokensUsed?: number };
type Exchange = { userInput: { text: string }; result: Result; contexts?: StudioContexts; toolCallGroups?: ToolGroup[] };
type Pending = { nonce: string; text: string; trace: string; messageId?: string; until: number; streaming: boolean; contexts?: StudioContexts; toolCallGroups?: ToolGroup[] };
type Session = { rid: string; created: number; updated: number; agentVersion: string; exchanges: Exchange[]; title?: string; active?: Pending; closedTraces?: string[] };
type ReadBody = (request: Request | Response, cap: number) => Promise<Uint8Array | null>;
type Route = AipStudioRoute;

const invalid = (field: string) => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidArgument', { field });
const conflict = () => new StoreError(409, 'CONFLICT', 'SessionExchangeInProgress');

async function parseBody(request: Request, read: ReadBody, fields: readonly string[]) {
  return parseAipAgentJsonBytes(await read(request, AIP_AGENTS_MAX_BODY_BYTES), fields);
}

function studioStore(env, principal: Principal, agentRid: string, fetcher: typeof fetch, now: () => Date) {
  const rpc = executionCoordinatorRpc(env.FOUNDRY_EXECUTION_COORDINATOR_URL, env.FOUNDRY_EXECUTION_COORDINATOR_KEY,
    fetcher, 'aip-studio-sessions');
  const owner = aipAgentSessionOwnerKey(principal, agentRid);
  const envelope = sealedEnvelope<Session[]>(env.FOUNDRY_AIP_STUDIO_SESSION_KEY,
    { type: 'yataverse-aip-studio-sessions-v1', limit: maxState, unavailable: 'AipStudioUnavailable', tooLarge: 'ContextSizeExceededLimit' });

  async function read() {
    const loaded = await rpc<{ revision: string; envelope: string } | null>('get', { owner });
    const sessions = loaded ? await envelope.decode(owner, loaded.envelope) : [];
    return { revision: loaded?.revision ?? null, sessions: sessions.filter(session => session.updated + life > now().getTime()) };
  }

  return {
    read,
    async change<T>(operation: (sessions: Session[]) => T) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const { revision, sessions } = await read();
        const result = operation(sessions);
        const encoded = await envelope.encode(owner, sessions);
        const { saved } = await rpc<{ saved: boolean }>('save', { owner, revision, envelope: encoded });
        if (saved) return result;
      }
      throw conflict();
    },
  };
}

function workerSessionStoreAdapter(env, fetcher: typeof fetch, now: () => Date): AipAgentsSessionStore<Session> {
  return {
    async read(principal, agentRid) {
      return (await studioStore(env, principal, agentRid, fetcher, now).read()).sessions;
    },
    change(principal, agentRid, operation) {
      return studioStore(env, principal, agentRid, fetcher, now).change(operation);
    },
  };
}

function sessionTrace(session: Session, route: Route, id: string, time: number) {
  const active = session.active?.trace === id ? session.active : undefined;
  const completed = session.exchanges.find(exchange => exchange.result.sessionTraceId === id);
  if (!active && !completed && !session.closedTraces?.includes(id)) {
    throw new StoreError(404, 'NOT_FOUND', 'SessionTraceNotFound',
      { agentRid: route.agentRid, sessionRid: route.sessionRid, sessionTraceId: id });
  }
  const contexts = active?.contexts ?? completed?.contexts;
  return { id, status: active && active.until > time ? 'IN_PROGRESS' : 'COMPLETE', toolCallGroups: active?.toolCallGroups ?? completed?.toolCallGroups ?? [],
    ...(contexts ? { contexts } : {}) };
}

async function visibleHistory(entry: CatalogEntry, session: Session, contexts: (StudioContexts | undefined)[],
  openObjects: OpenObjectAccess, signal: AbortSignal) {
  if (!contexts.some(value => value?.objectContexts.length)) return contexts;
  const sources = entry.versions.find(version => version.version === session.agentVersion)?.objectSources;
  const project = await studioObjectHistory(sources, openObjects, { agentRid: entry.rid, sessionRid: session.rid },
    AbortSignal.any([signal, AbortSignal.timeout(25_000)]));
  return contexts.map(value => {
    if (!value?.objectContexts.length) return value;
    const objectContexts = project(value.objectContexts);
    return !objectContexts.length && !value.functionRetrievedContexts.length
      ? undefined : { objectContexts, functionRetrievedContexts: value.functionRetrievedContexts };
  });
}

function userText(body: Record<string, unknown>) {
  if (!record(body.userInput) || !requiredStudioText(body.userInput.text, maxText)
      || Object.keys(body.userInput).some(key => key !== 'text')) throw invalid('userInput');
  return body.userInput.text;
}

function reserve(body: Record<string, unknown>, streaming: boolean, now: number): Pending {
  const text = userText(body);
  const trace = body.sessionTraceId ?? crypto.randomUUID();
  if (typeof trace !== 'string' || !uuid.test(trace)) throw invalid('sessionTraceId');
  const messageId = body.messageId;
  if (messageId !== undefined && (typeof messageId !== 'string' || !uuid.test(messageId))) throw invalid('messageId');
  return { nonce: crypto.randomUUID(), text, trace, messageId: typeof messageId === 'string' ? messageId : undefined,
    until: now + 120_000, streaming };
}

function answer(text: string, pending: Pending, interruptedOutput: boolean, tokens?: number,
  parameterUpdates: VariableUpdates = {}): Result {
  if (text.length > maxText) throw new StoreError(400, 'INVALID_ARGUMENT', 'ContextSizeExceededLimit');
  return { agentMarkdownResponse: text, sessionTraceId: pending.trace, interruptedOutput, parameterUpdates,
    ...(Number.isSafeInteger(tokens) && tokens! >= 0 ? { totalTokensUsed: tokens } : {}) };
}

function finish(session: Session, result: Result | undefined, now: () => Date, toolCallGroups: ToolGroup[] = []) {
  const pending = session.active!;
  if (result) session.exchanges.push({ userInput: { text: pending.text }, result,
    ...(pending.contexts ? { contexts: pending.contexts } : {}),
    ...(toolCallGroups.length ? { toolCallGroups } : {}) });
  else (session.closedTraces ??= []).push(pending.trace);
  delete session.active;
  session.updated = now().getTime();
}

function studioModel(env, principal: Principal, request: Request, version: ModelVersion,
  session: Session, pending: Pending, parameterInputs: StudioInputs, modelObjects: ObjectReference[],
  tools: ModelTool[], documents: DocumentPassage[], signal: AbortSignal) {
  const variables = Object.fromEntries(Object.entries(parameterInputs).filter(([, input]) => input.type === 'string'));
  const reference = { variables, retrievedContext: pending.contexts?.functionRetrievedContexts,
    ...(modelObjects.length ? { ontologyObjects: modelObjects } : {}),
    ...(documents.length ? { documents } : {}) };
  const messages = [
    ...(version.instructions ? [{ role: 'system', content: version.instructions }] : []),
    ...(documents.length ? [{ role: 'system', content:
      'Use the supplied document passages as source material. Cite claims supported by a passage with its supplied citation markup. Cite only passages provided for this message.' }] : []),
    ...session.exchanges.flatMap(exchange => [
      { role: 'user', content: exchange.userInput.text }, { role: 'assistant', content: exchange.result.agentMarkdownResponse },
    ]),
    ...(Object.keys(variables).length || reference.retrievedContext?.length || modelObjects.length || documents.length
      ? [{ role: 'user', content: 'Reference data for the next message:\n' + JSON.stringify(reference) }] : []),
    { role: 'user', content: pending.text },
  ];
  return async (followup: ModelMessage[]) => {
    const body = JSON.stringify({ model: version.model, messages: [...messages, ...followup], stream: pending.streaming,
      ...(tools.length ? { tools } : {}),
      ...(pending.streaming ? { stream_options: { include_usage: true } } : {}) });
    const url = new URL(CHAT_COMPLETIONS_PATH, request.url);
    const upstream = new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal });
    const response = await serveChatCompletion(upstream, url, async (source, cap) => {
      const bytes = new Uint8Array(await source.arrayBuffer());
      return bytes.length <= cap ? bytes : null;
    }, principal, env.FOUNDRY_LMS_UPSTREAM, env.FOUNDRY_LMS_ROUTES, env.FOUNDRY_LMS_UPSTREAM_BEARER);
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 429) throw new StoreError(400, 'CUSTOM_CLIENT', 'RateLimitExceeded');
      throw modelFailed();
    }
    return response;
  };
}

function markdownStream(events: ReturnType<typeof studioGenerate>,
  complete: (generated?: { text: string; usage?: number }) => Promise<unknown>, stop: AbortController) {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const chunk = await events.next();
        if (chunk.done === true) {
          await complete(chunk.value);
          controller.close();
        } else controller.enqueue(encoder.encode(chunk.value));
      } catch (failure) {
        stop.abort();
        await events.return({ text: '', usage: undefined }).catch(() => undefined);
        await complete().catch(() => undefined);
        controller.error(failure);
      }
    },
    async cancel() {
      stop.abort();
      await events.return({ text: '', usage: undefined }).catch(() => undefined);
      await complete().catch(() => undefined);
    },
  });
}

export async function serveAipStudio(route: Route, request: Request, url: URL, read: ReadBody, principal: Principal,
  env, fetcher: typeof fetch, now: () => Date, chargeWrite: () => Promise<void>,
  hostedQueries: HostedQueryRegistry | undefined, allowsFunction: (rid: string) => boolean,
  openObjects: OpenObjectAccess, saveObjects: (rids: string[]) => Promise<string>, documentAccess: DocumentAccess,
  openFunction: OpenFunctionTool, objectQueryAccess: StudioObjectQueryAccess): Promise<Response> {
  const json = (value: unknown) => Response.json(value, { headers: { 'cache-control': 'no-store' } });
  if (isAipAgentsCatalogSessionRoute(route)) {
    const result = await handleAipAgentsCatalogSessionRequest<ModelVersion, Session>(
      route,
      url,
      cap => read(request, cap),
      principal,
      env.FOUNDRY_AIP_STUDIO_AGENTS,
      workerSessionStoreAdapter(env, fetcher, now),
      now,
      chargeWrite,
    );
    return result.kind === 'empty' ? new Response(null, { status: 204 }) : json(result.body);
  }
  validateAipStudioQuery(route, url);
  const agentRid = route.agentRid!;
  const entries = parseAipAgentCatalogEntries<ModelVersion>(env.FOUNDRY_AIP_STUDIO_AGENTS);
  const entry = resolveAipAgentCatalogEntry(entries, agentRid, principal, route.method !== 'GET');
  const store = studioStore(env, principal, agentRid, fetcher, now);
  if (route.method === 'GET') {
    const { sessions } = await store.read();
    const session = findAipAgentSession(sessions, route);
    if (route.traceId) {
      const { contexts, ...trace } = sessionTrace(session, route, route.traceId, now().getTime());
      const [visible] = await visibleHistory(entry, session, [contexts], openObjects, request.signal);
      const toolCallGroups = trace.toolCallGroups.map(group => ({ toolCalls: group.toolCalls.flatMap(({ functionSource, objectOperation, ...call }) => {
        if ((functionSource && !openFunction(functionSource)) || (objectOperation && !objectQueryAccess.allows(objectOperation))) return [];
        return [call];
      }) })).filter(group => group.toolCalls.length);
      return json({ ...trace, toolCallGroups, ...(visible ? { contexts: visible } : {}) });
    }
    const contexts = await visibleHistory(entry, session, session.exchanges.map(exchange => exchange.contexts), openObjects, request.signal);
    return json({ exchanges: session.exchanges.map(({ contexts: _contexts, toolCallGroups: _groups, ...exchange }, index) => ({
      ...exchange, result: { parameterUpdates: {}, ...exchange.result },
      ...(contexts[index] ? { contexts: contexts[index] } : {}),
    })) });
  }
  await chargeWrite();
  if (route.action === 'updateTitle') {
    const { title } = await parseBody(request, read, ['title']);
    if (typeof title !== 'string') throw invalid('title');
    await store.change(sessions => {
      const session = findAipAgentSession(sessions, route);
      session.title = [...title].slice(0, 200).join('');
      session.updated = now().getTime();
    });
    return new Response(null, { status: 204 });
  }
  const identity = { agentRid, sessionRid: route.sessionRid! };
  const access = { registry: hostedQueries, allows: allowsFunction, principal, openObjects };
  if (route.action === 'ragContext') {
    const body = await parseBody(request, read, ['userInput', 'parameterInputs']);
    const { sessions } = await store.read();
    const version = resolveAipAgentVersion(entry, findAipAgentSession(sessions, route).agentVersion);
    const { contexts } = await studioContexts(version, access, identity, userText(body),
      studioParameterInputs(body.parameterInputs, version.parameters, identity),
      AbortSignal.any([request.signal, AbortSignal.timeout(25_000)]));
    return json(contexts);
  }
  if (route.action === 'cancel') {
    const body = await parseBody(request, read, ['messageId', 'response']);
    if (typeof body.messageId !== 'string' || !uuid.test(body.messageId)) throw invalid('messageId');
    const replacement = body.response;
    if (replacement !== undefined && (typeof replacement !== 'string' || replacement.length > maxText)) throw invalid('response');
    const result = await store.change(sessions => {
      const session = findAipAgentSession(sessions, route);
      const pending = session.active;
      if (!pending?.streaming || pending.messageId !== body.messageId || pending.until <= now().getTime()) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'CancelSessionFailedMessageNotInProgress',
          { agentRid: route.agentRid, sessionRid: route.sessionRid, messageId: body.messageId });
      }
      const result = typeof replacement === 'string' ? answer(replacement, pending, true) : undefined;
      finish(session, result, now);
      return result;
    });
    return json(result ? { result } : {});
  }
  const streaming = route.action === 'streamingContinue';
  const body = await parseBody(request, read, ['userInput', 'parameterInputs', 'contextsOverride', 'sessionTraceId',
    ...(streaming ? ['messageId'] : [])]);
  const pending = reserve(body, streaming, now().getTime());
  const { session, version, parameterInputs } = await store.change(sessions => {
    const session = findAipAgentSession(sessions, route);
    if (session.active && session.active.until > now().getTime()) throw conflict();
    if (session.active?.trace === pending.trace || session.closedTraces?.includes(pending.trace)
        || session.exchanges.some(exchange => exchange.result.sessionTraceId === pending.trace)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'SessionTraceIdAlreadyExists',
        { agentRid: route.agentRid, sessionRid: route.sessionRid, sessionTraceId: pending.trace });
    }
    const version = resolveAipAgentVersion(entry, session.agentVersion);
    const parameterInputs = studioParameterInputs(body.parameterInputs, version.parameters, identity);
    if (session.active) finish(session, undefined, now);
    session.active = pending;
    return { session, version, parameterInputs };
  });
  const complete = async (result?: Result, toolCallGroups: ToolGroup[] = []) => store.change(sessions => {
    const current = sessions.find(value => value.rid === route.sessionRid);
    if (current?.active?.nonce !== pending.nonce) return;
    finish(current, result, now, toolCallGroups);
    return result;
  });
  const isActive = async () => (await store.read()).sessions
    .some(current => current.rid === route.sessionRid && current.active?.nonce === pending.nonce && current.active.until > now().getTime());
  try {
    let modelObjects: ObjectReference[] = [];
    let planned: PlannedVariable[] = [];
    if (version.contextFunctions !== undefined || version.objectSources !== undefined || body.contextsOverride !== undefined) {
      const retrieved = await studioContexts(version, access, identity, pending.text, parameterInputs,
        AbortSignal.any([request.signal, AbortSignal.timeout(25_000)]), body.contextsOverride);
      const { contexts } = retrieved;
      modelObjects = retrieved.modelObjects;
      planned = retrieved.planned;
      if (contexts.functionRetrievedContexts.length || contexts.objectContexts.length) pending.contexts = contexts;
      await store.change(sessions => {
        const current = findAipAgentSession(sessions, route);
        if (current.active?.nonce !== pending.nonce) throw conflict();
        if (pending.contexts) current.active.contexts = pending.contexts;
      });
    }
    const documents = await studioDocumentPassages(version.documentContext, pending.text, documentAccess,
      AbortSignal.any([request.signal, AbortSignal.timeout(25_000)]));
    const variables = studioVariables(version.parameters, version.updateVariables, planned, modelObjects);
    const functions = studioFunctionTools(version.functionTools, parameterInputs, openFunction);
    const objectQuery = studioObjectQueryTools(version.objectQuery, version.parameters, objectQueryAccess);
    const tools = [...variables.tools, ...functions.tools, ...objectQuery.tools];
    if (version.requestClarification) tools.push(clarificationTool);
    const toolCallGroups: ToolGroup[] = [];
    let paused = false;
    async function pause(question: string) {
      if (!await isActive()) return false;
      paused = true;
      // No variable edits are published while waiting for the user's answer.
      for (const group of toolCallGroups) {
        for (const call of group.toolCalls) {
          if (call.toolMetadata.type === 'UPDATE_APPLICATION_VARIABLE' && call.output?.type === 'success') delete call.output;
        }
      }
      toolCallGroups.push({ toolCalls: [{
        toolMetadata: { type: 'REQUEST_CLARIFICATION', name: 'Request clarification' },
        input: { inputs: { question: { type: 'string', value: question } } },
      }] });
      return true;
    }
    const stop = new AbortController();
    const signal = AbortSignal.any([request.signal, stop.signal, AbortSignal.timeout(110_000)]);
    const call = studioModel(env, principal, request, version, session, pending, parameterInputs, modelObjects, tools, documents, signal);
    const response = await call([]);
    const next = async (messages: ModelMessage[]) => {
      const active = await store.change(sessions => {
        const current = sessions.find(value => value.rid === route.sessionRid);
        if (current?.active?.nonce !== pending.nonce || current.active.until <= now().getTime()) return false;
        current.active.toolCallGroups = toolCallGroups;
        return true;
      });
      return active ? call(messages) : undefined;
    };
    const events = studioGenerate(response, next, streaming, read, async calls => {
      if (!await isActive()) return;
      const results = await Promise.all(calls.map(async tool =>
        await functions.call(tool, signal) ?? await objectQuery.call(tool, signal) ?? variables.apply(tool)));
      for (const result of results) variables.record(result);
      toolCallGroups.push({ toolCalls: results.map(result => result.trace) });
      return results.map((result, index) => ({ role: 'tool', tool_call_id: calls[index].id, content: result.content }));
    }, signal, identity, version.requestClarification ? pause : undefined);
    const publish = async (generated?: { text: string; usage?: number }) => {
      if (!generated) return complete();
      if (!await isActive()) return;
      const parameterUpdates = paused ? {} : await variables.finalize(saveObjects, signal);
      return complete(answer(generated.text, pending, false, generated.usage, parameterUpdates), toolCallGroups);
    };
    if (streaming) return new Response(markdownStream(events, publish, stop), {
      headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' },
    });
    const generated = await events.next();
    if (!generated.done) throw modelFailed();
    const result = await publish(generated.value);
    if (!result) throw conflict();
    return json(result);
  } catch (failure) {
    await complete().catch(() => undefined);
    if (failure instanceof StoreError) throw failure;
    throw modelFailed();
  }
}
