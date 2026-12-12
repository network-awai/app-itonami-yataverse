import { createHash } from 'node:crypto';
import type { HostedQueryRegistry } from '../../src/osdk/async-query.mts';
import { executionCoordinatorRpc } from '../../src/osdk/remote-function-executions.mts';
import { page } from '../../src/osdk/query.mts';
import { requireStreamingQueryPreview } from '../../src/osdk/streaming-query.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { CHAT_COMPLETIONS_PATH, serveChatCompletion } from './foundry-chat-completions.mts';
import { sealedEnvelope } from './foundry-sealed-envelope.mts';
import { studioObjectQueryTools, type ObjectQueryConfig, type StudioObjectQueryAccess } from './foundry-aip-studio-object-query.mts';
import { studioFunctionTools, type OpenFunctionTool } from './foundry-aip-studio-functions.mts';
import { clarificationTool, studioGenerate, type ModelMessage } from './foundry-aip-studio-model.mts';
import { studioDocumentPassages, type DocumentAccess, type DocumentContext, type DocumentPassage } from './foundry-aip-studio-documents.mts';
import { studioVariables, studioExecutionFailed as modelFailed,
  type ModelTool, type PlannedVariable, type ToolGroup, type VariableUpdates } from './foundry-aip-studio-variables.mts';
import { isStudioRecord as record, studioContexts, studioParameterDefinitions, studioParameterInputs,
  type StudioContextConfig, type StudioInputs, type StudioContexts } from './foundry-aip-studio-context.mts';
import { studioObjectHistory, type ObjectReference, type OpenObjectAccess } from './foundry-aip-studio-objects.mts';

export const STUDIO_READ_SCOPE = 'api:aip-agents-read';
export const STUDIO_WRITE_SCOPE = 'api:aip-agents-write';
const root = '/api/v2/aipAgents/agents';
const catalogRoute = /^\/api\/v2\/aipAgents\/agents\/(ri\.aip-agents\.[A-Za-z0-9_-]*\.agent\.[A-Za-z0-9_-]+)(?:\/agentVersions(?:\/([A-Za-z0-9_.-]+))?)?$/;
const traceSuffix = /\/sessionTraces\/([A-Za-z0-9_-]+)$/;
const routePattern = /^\/api\/v2\/aipAgents\/agents\/(ri\.aip-agents\.[A-Za-z0-9_-]*\.agent\.[A-Za-z0-9_-]+)\/sessions(?:\/(ri\.aip-agents\.[A-Za-z0-9_-]*\.session\.[A-Za-z0-9_-]+)(?:\/(content|blockingContinue|streamingContinue|cancel|updateTitle|ragContext))?)?$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const life = 24 * 60 * 60 * 1000;
const maxText = 16 * 1024;
const maxState = 256 * 1024;
const previewOnly = new Set(['preview']);
const listFields = new Set(['preview', 'pageSize', 'pageToken']);
const agentFields = new Set(['preview', 'version']);

type Principal = { issuer: string; subject: string; clientId?: string };
type AgentMetadata = { displayName: string; description?: string; inputPlaceholder?: string; suggestedPrompts: string[] };
type ModelVersion = StudioContextConfig & { version: string; model: string; instructions?: string; metadata?: AgentMetadata; updateVariables?: string[]; documentContext?: DocumentContext;
  requestClarification?: boolean; functionTools?: Parameters<typeof studioFunctionTools>[0]; objectQuery?: ObjectQueryConfig };
type CatalogEntry = { rid: string; latestVersion: string; versions: ModelVersion[]; metadata?: AgentMetadata;
  readers: Principal[]; writers: Principal[] };
type Result = { agentMarkdownResponse: string; sessionTraceId: string; interruptedOutput: boolean; parameterUpdates?: VariableUpdates; totalTokensUsed?: number };
type Exchange = { userInput: { text: string }; result: Result; contexts?: StudioContexts; toolCallGroups?: ToolGroup[] };
type Pending = { nonce: string; text: string; trace: string; messageId?: string; until: number; streaming: boolean; contexts?: StudioContexts; toolCallGroups?: ToolGroup[] };
type Session = { rid: string; created: number; updated: number; agentVersion: string; exchanges: Exchange[]; title?: string; active?: Pending; closedTraces?: string[] };
type ReadBody = (request: Request | Response, cap: number) => Promise<Uint8Array | null>;
type Route = { agentRid?: string; sessionRid?: string; action?: string; method: string; version?: string; traceId?: string };

const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'AipStudioUnavailable');
const invalid = (field: string) => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidArgument', { field });
const agentMissing = (agentRid: string) => new StoreError(404, 'NOT_FOUND', 'AgentNotFound', { agentRid });
const sessionMissing = ({ agentRid, sessionRid }: Route) => new StoreError(404, 'NOT_FOUND', 'SessionNotFound', { agentRid, sessionRid });
const conflict = () => new StoreError(409, 'CONFLICT', 'SessionExchangeInProgress');

export function aipStudioRoute(pathname: string, method: string): Route | undefined {
  if (pathname === root + '/allSessions') return { method: 'GET', action: 'allSessions' };
  const metadata = catalogRoute.exec(pathname);
  if (metadata) return { method: 'GET', agentRid: metadata[1],
    action: pathname.includes('/agentVersions') ? 'versions' : 'agent', version: metadata[2] };
  const trace = traceSuffix.exec(pathname);
  const match = routePattern.exec(trace ? pathname.slice(0, trace.index) : pathname);
  if (!match) return;
  const [, agentRid, sessionRid, action] = match;
  if (trace) return sessionRid && !action ? { method: 'GET', agentRid, sessionRid, traceId: trace[1] } : undefined;
  let expected = 'GET';
  if (action === 'updateTitle' || action === 'ragContext') expected = 'PUT';
  else if (action && action !== 'content') expected = 'POST';
  else if (sessionRid && !action && method === 'DELETE') expected = 'DELETE';
  else if (!sessionRid && method === 'POST') expected = 'POST';
  return { agentRid, sessionRid, action, method: expected };
}

export function aipStudioScope(route: Route): string {
  return route.method === 'GET' && route.action !== 'allSessions' ? STUDIO_READ_SCOPE : STUDIO_WRITE_SCOPE;
}

export function aipStudioOperation(route: Route): string | undefined {
  if (route.version !== undefined) return [root, route.agentRid, 'agentVersions', '{agentVersionString}'].join('/');
  if (!route.sessionRid) return;
  const suffix = route.traceId ? ['sessionTraces', '{sessionTraceId}'] : route.action ? [route.action] : [];
  return [root, route.agentRid, 'sessions', '{sessionRid}', ...suffix].join('/');
}

function requiredText(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maximum;
}

function catalogEntries(encoded: unknown): CatalogEntry[] {
  let entries: unknown;
  try { entries = typeof encoded === 'string' ? JSON.parse(encoded) : []; }
  catch { throw unavailable(); }
  if (!Array.isArray(entries)) throw unavailable();
  return entries;
}

function matchesPrincipal(value: Principal, principal: Principal): boolean {
  return value?.issuer === principal.issuer && value.subject === principal.subject && value.clientId === principal.clientId;
}

function catalog(entries: CatalogEntry[], agentRid: string, principal: Principal, write: boolean): CatalogEntry {
  const matched = entries.filter(entry => entry?.rid === agentRid);
  if (matched.length === 0) throw agentMissing(agentRid);
  const entry = matched[0];
  const matches = (value: Principal) => matchesPrincipal(value, principal);
  if (matched.length !== 1 || !Array.isArray(entry.readers) || !Array.isArray(entry.writers) || !Array.isArray(entry.versions)
      || !requiredText(entry.latestVersion, 100) || !entry.versions.some(version => version?.version === entry.latestVersion)
      || entry.versions.some(version => !requiredText(version?.version, 100) || !requiredText(version.model, 256)
        || (version.requestClarification !== undefined && typeof version.requestClarification !== 'boolean')
        || (version.instructions !== undefined && !requiredText(version.instructions, maxText)))
      || new Set(entry.versions.map(version => version.version)).size !== entry.versions.length) throw unavailable();
  if (!entry.readers.some(matches)) throw agentMissing(agentRid);
  if (write && !entry.writers.some(matches)) {
    throw new StoreError(403, 'PERMISSION_DENIED', 'AipStudioSessionPermissionDenied', { agentRid });
  }
  return entry;
}

function versionOf(entry: CatalogEntry, version: unknown) {
  if (version !== undefined && !requiredText(version, 100)) throw invalid('agentVersion');
  const picked = entry.versions.find(candidate => candidate.version === (version ?? entry.latestVersion));
  if (!picked) throw new StoreError(404, 'NOT_FOUND', 'AgentVersionNotFound', { agentRid: entry.rid, agentVersionString: version });
  return picked;
}

function agentVersionMetadata({ version }: ModelVersion) {
  const match = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.exec(version);
  if (!match) throw unavailable();
  const major = Number(match[1]);
  const minor = Number(match[2]);
  if (![major, minor].every(Number.isSafeInteger)) throw unavailable();
  return { string: version, version: { major, minor } };
}

function agentMetadata(entry: CatalogEntry, version: ModelVersion) {
  const source = version.metadata ?? entry.metadata;
  if (source && (!requiredText(source.displayName, 256)
      || !Array.isArray(source.suggestedPrompts) || !source.suggestedPrompts.every(text => typeof text === 'string')
      || (source.description !== undefined && typeof source.description !== 'string')
      || (source.inputPlaceholder !== undefined && typeof source.inputPlaceholder !== 'string'))) throw unavailable();
  const metadata = source ? { displayName: source.displayName, suggestedPrompts: source.suggestedPrompts,
    ...(source.description === undefined ? {} : { description: source.description }),
    ...(source.inputPlaceholder === undefined ? {} : { inputPlaceholder: source.inputPlaceholder }) }
    : { displayName: entry.rid, suggestedPrompts: [] };
  return { rid: entry.rid, version: version.version, metadata, parameters: studioParameterDefinitions(version.parameters) };
}

async function parseBody(request: Request, read: ReadBody, fields: readonly string[]) {
  const bytes = await read(request, 64 * 1024);
  if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
  try {
    const body: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (record(body) && Object.keys(body).every(field => fields.includes(field))) return body;
  } catch { /* Invalid input is reported without echoing it. */ }
  throw invalid('body');
}

function studioStore(env, principal: Principal, agentRid: string, fetcher: typeof fetch, now: () => Date) {
  const rpc = executionCoordinatorRpc(env.FOUNDRY_EXECUTION_COORDINATOR_URL, env.FOUNDRY_EXECUTION_COORDINATOR_KEY,
    fetcher, 'aip-studio-sessions');
  const owner = createHash('sha256').update(JSON.stringify([principal.issuer, principal.subject, principal.clientId, agentRid])).digest('hex');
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

function metadata(session: Session, agentRid: string) {
  const title = session.title ?? session.exchanges[0]?.userInput.text.slice(0, 120) ?? '';
  return { rid: session.rid, agentRid, agentVersion: session.agentVersion, metadata: {
    createdTime: new Date(session.created).toISOString(),
    updatedTime: new Date(session.updated).toISOString(),
    estimatedExpiresTime: new Date(session.updated + life).toISOString(),
    messageCount: session.exchanges.length * 2,
    title,
  } };
}

function findSession(sessions: Session[], route: Route) {
  const session = sessions.find(value => value.rid === route.sessionRid);
  if (!session) throw sessionMissing(route);
  return session;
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

function sessionPage(sessions: ReturnType<typeof metadata>[], principal: Principal, url: URL, target: string) {
  const size = url.searchParams.get('pageSize') ?? '100';
  if (Number(size) > 100) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageSize', { pageSize: size });
  sessions.sort((a, b) => b.metadata.updatedTime.localeCompare(a.metadata.updatedTime) || a.rid.localeCompare(b.rid));
  return page(sessions, size, url.searchParams.get('pageToken'),
    [principal, target, sessions.map(item => [item.rid, item.metadata.updatedTime])]);
}

function userText(body: Record<string, unknown>) {
  if (!record(body.userInput) || !requiredText(body.userInput.text, maxText)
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
  const agentRid = route.agentRid;
  const versions = route.action === 'versions' && route.version === undefined;
  const list = route.method === 'GET' && !route.action && !route.sessionRid;
  requireStreamingQueryPreview(url, list || versions || route.action === 'allSessions' ? listFields
    : route.action === 'agent' ? agentFields : previewOnly);
  const entries = catalogEntries(env.FOUNDRY_AIP_STUDIO_AGENTS);
  const json = (value: unknown) => Response.json(value, { headers: { 'cache-control': 'no-store' } });
  if (!agentRid) {
    const accessible = entries.filter(entry => Array.isArray(entry?.readers)
      && entry.readers.some(principalEntry => matchesPrincipal(principalEntry, principal)));
    const groups = await Promise.all(accessible.map(async entry => {
      if (typeof entry.rid !== 'string' || !catalogRoute.test(root + '/' + entry.rid)) throw unavailable();
      const checked = catalog(entries, entry.rid, principal, false);
      const { sessions } = await studioStore(env, principal, checked.rid, fetcher, now).read();
      return sessions.map(session => metadata(session, checked.rid));
    }));
    return json(sessionPage(groups.flat(), principal, url, 'allSessions'));
  }
  const entry = catalog(entries, agentRid, principal, route.method !== 'GET');
  if (route.action === 'agent') return json(agentMetadata(entry, versionOf(entry, url.searchParams.get('version') ?? undefined)));
  if (route.action === 'versions') {
    if (route.version !== undefined) return json(agentVersionMetadata(versionOf(entry, route.version)));
    const items = entry.versions.map(agentVersionMetadata).sort((a, b) =>
      b.version.major - a.version.major || b.version.minor - a.version.minor);
    return json(page(items, url.searchParams.get('pageSize'), url.searchParams.get('pageToken'),
      [principal, agentRid, 'agentVersions', items.map(item => item.string)]));
  }
  const store = studioStore(env, principal, agentRid, fetcher, now);
  if (route.method === 'GET') {
    const { sessions } = await store.read();
    if (list) return json(sessionPage(sessions.map(session => metadata(session, agentRid)), principal, url, agentRid));
    const session = findSession(sessions, route);
    if (route.traceId) {
      const { contexts, ...trace } = sessionTrace(session, route, route.traceId, now().getTime());
      const [visible] = await visibleHistory(entry, session, [contexts], openObjects, request.signal);
      const toolCallGroups = trace.toolCallGroups.map(group => ({ toolCalls: group.toolCalls.flatMap(({ functionSource, objectOperation, ...call }) => {
        if ((functionSource && !openFunction(functionSource)) || (objectOperation && !objectQueryAccess.allows(objectOperation))) return [];
        return [call];
      }) })).filter(group => group.toolCalls.length);
      return json({ ...trace, toolCallGroups, ...(visible ? { contexts: visible } : {}) });
    }
    if (route.action === 'content') {
      const contexts = await visibleHistory(entry, session, session.exchanges.map(exchange => exchange.contexts), openObjects, request.signal);
      return json({ exchanges: session.exchanges.map(({ contexts: _contexts, toolCallGroups: _groups, ...exchange }, index) => ({
        ...exchange, result: { parameterUpdates: {}, ...exchange.result },
        ...(contexts[index] ? { contexts: contexts[index] } : {}),
      })) });
    }
    return json(metadata(session, agentRid));
  }
  await chargeWrite();
  if (route.method === 'DELETE') {
    await store.change(sessions => {
      const session = findSession(sessions, route);
      sessions.splice(sessions.indexOf(session), 1);
    });
    return new Response(null, { status: 204 });
  }
  if (route.action === 'updateTitle') {
    const { title } = await parseBody(request, read, ['title']);
    if (typeof title !== 'string') throw invalid('title');
    await store.change(sessions => {
      const session = findSession(sessions, route);
      session.title = [...title].slice(0, 200).join('');
      session.updated = now().getTime();
    });
    return new Response(null, { status: 204 });
  }
  if (!route.sessionRid) {
    const body = await parseBody(request, read, ['agentVersion']);
    const time = now().getTime();
    const session = { rid: 'ri.aip-agents..session.' + crypto.randomUUID(), created: time, updated: time,
      agentVersion: versionOf(entry, body.agentVersion).version, exchanges: [] };
    await store.change(sessions => {
      if (sessions.length >= 64) throw new StoreError(429, 'RESOURCE_EXHAUSTED', 'AipStudioSessionLimit');
      sessions.push(session);
    });
    return json(metadata(session, agentRid));
  }
  const identity = { agentRid, sessionRid: route.sessionRid };
  const access = { registry: hostedQueries, allows: allowsFunction, principal, openObjects };
  if (route.action === 'ragContext') {
    const body = await parseBody(request, read, ['userInput', 'parameterInputs']);
    const { sessions } = await store.read();
    const version = versionOf(entry, findSession(sessions, route).agentVersion);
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
      const session = findSession(sessions, route);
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
    const session = findSession(sessions, route);
    if (session.active && session.active.until > now().getTime()) throw conflict();
    if (session.active?.trace === pending.trace || session.closedTraces?.includes(pending.trace)
        || session.exchanges.some(exchange => exchange.result.sessionTraceId === pending.trace)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'SessionTraceIdAlreadyExists',
        { agentRid: route.agentRid, sessionRid: route.sessionRid, sessionTraceId: pending.trace });
    }
    const version = versionOf(entry, session.agentVersion);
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
        const current = findSession(sessions, route);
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
