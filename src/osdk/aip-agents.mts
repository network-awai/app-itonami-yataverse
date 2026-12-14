import { createHash } from 'node:crypto';
import type { HostedQueryRegistry } from './async-query.mts';
import {
  AIP_AGENTS_MAX_TEXT,
  clarificationTool,
  isStudioRecord,
  requiredStudioText,
  studioConfigError,
  studioContexts,
  studioDocumentPassages,
  studioExecutionFailed,
  studioFunctionTools,
  studioGenerate,
  studioObjectHistory,
  studioObjectQueryTools,
  studioParameterDefinitions,
  studioParameterInputs,
  studioVariables,
  type ContextFunction,
  type DocumentAccess,
  type DocumentContext,
  type DocumentPassage,
  type FunctionTool,
  type ModelMessage,
  type ModelTool,
  type ObjectQueryConfig,
  type ObjectReference,
  type ObjectSource,
  type OpenFunctionTool,
  type OpenObjectAccess,
  type PlannedVariable,
  type StudioContextConfig,
  type StudioContexts,
  type StudioInputs,
  type StudioObjectQueryAccess,
  type StudioParameter,
  type ToolGroup,
  type VariableUpdates,
} from './aip-agents-runtime.mts';
import {
  CHAT_COMPLETIONS_PATH,
  serveChatCompletion,
  type LlmProxyEndpointConfig,
} from './llm-openai-proxy.mts';
import { page } from './query.mts';
import { requireStreamingQueryPreview } from './streaming-query.mts';
import { StoreError } from './store.mts';

export {
  AIP_AGENTS_MAX_TEXT,
  isStudioRecord,
  requiredStudioText,
  studioConfigError,
  studioParameterDefinitions,
  type StudioParameter,
};

export const STUDIO_READ_SCOPE = 'api:aip-agents-read';
export const STUDIO_WRITE_SCOPE = 'api:aip-agents-write';
export const AIP_AGENTS_ROOT = '/api/v2/aipAgents/agents';
export const AIP_AGENTS_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const AIP_AGENTS_MAX_STATE_BYTES = 256 * 1024;
export const AIP_AGENTS_MAX_BODY_BYTES = 64 * 1024;
export const AIP_AGENTS_MAX_SESSIONS_PER_AGENT = 64;

const catalogRoute = /^\/api\/v2\/aipAgents\/agents\/(ri\.aip-agents\.[A-Za-z0-9_-]*\.agent\.[A-Za-z0-9_-]+)(?:\/agentVersions(?:\/([A-Za-z0-9_.-]+))?)?$/;
const traceSuffix = /\/sessionTraces\/([A-Za-z0-9_-]+)$/;
const routePattern = /^\/api\/v2\/aipAgents\/agents\/(ri\.aip-agents\.[A-Za-z0-9_-]*\.agent\.[A-Za-z0-9_-]+)\/sessions(?:\/(ri\.aip-agents\.[A-Za-z0-9_-]*\.session\.[A-Za-z0-9_-]+)(?:\/(content|blockingContinue|streamingContinue|cancel|updateTitle|ragContext))?)?$/;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const previewOnly = new Set(['preview']);
const listFields = new Set(['preview', 'pageSize', 'pageToken']);
const agentFields = new Set(['preview', 'version']);

export type AipAgentPrincipal = {
  issuer: string;
  subject: string;
  clientId?: string;
};

export type AipAgentMetadataConfig = {
  displayName: string;
  description?: string;
  inputPlaceholder?: string;
  suggestedPrompts: string[];
};

export type AipAgentVersionConfig = StudioContextConfig & {
  version: string;
  model: string;
  instructions?: string;
  metadata?: AipAgentMetadataConfig;
  parameters?: Record<string, StudioParameter>;
  updateVariables?: string[];
  documentContext?: DocumentContext;
  requestClarification?: boolean;
  functionTools?: FunctionTool[];
  objectQuery?: ObjectQueryConfig;
  contextFunctions?: ContextFunction[];
  objectSources?: ObjectSource[];
};

export type AipAgentCatalogEntry<TVersion extends AipAgentVersionConfig = AipAgentVersionConfig> = {
  rid: string;
  latestVersion: string;
  versions: TVersion[];
  metadata?: AipAgentMetadataConfig;
  readers: AipAgentPrincipal[];
  writers: AipAgentPrincipal[];
};

export type AipAgentStudioResult = {
  agentMarkdownResponse: string;
  sessionTraceId: string;
  interruptedOutput: boolean;
  parameterUpdates?: VariableUpdates;
  totalTokensUsed?: number;
};

export type AipAgentSessionExchange = {
  userInput: { text: string };
  result: AipAgentStudioResult;
  contexts?: StudioContexts;
  toolCallGroups?: ToolGroup[];
  [key: string]: unknown;
};

export type AipAgentStudioPending = {
  nonce: string;
  text: string;
  trace: string;
  messageId?: string;
  until: number;
  streaming: boolean;
  contexts?: StudioContexts;
  toolCallGroups?: ToolGroup[];
};

export type AipAgentSessionRecord = {
  rid: string;
  created: number;
  updated: number;
  agentVersion: string;
  exchanges: AipAgentSessionExchange[];
  title?: string;
  active?: AipAgentStudioPending;
  closedTraces?: string[];
};

export type AipAgentSessionMetadataResponse = {
  rid: string;
  agentRid: string;
  agentVersion: string;
  metadata: {
    createdTime: string;
    updatedTime: string;
    estimatedExpiresTime: string;
    messageCount: number;
    title: string;
  };
};

export type AipStudioRoute = {
  agentRid?: string;
  sessionRid?: string;
  action?: string;
  method: string;
  version?: string;
  traceId?: string;
};

export interface AipAgentsSessionStore<TSession extends AipAgentSessionRecord = AipAgentSessionRecord> {
  read(principal: AipAgentPrincipal, agentRid: string): Promise<TSession[]>;
  change<T>(
    principal: AipAgentPrincipal,
    agentRid: string,
    operation: (sessions: TSession[]) => T,
  ): Promise<T>;
}

export interface AipAgentsConfig {
  agents: readonly AipAgentCatalogEntry[] | string;
  principal: AipAgentPrincipal;
  /** Optional explicit OAuth scopes granted to the bearer token (defaults to read + write + ontology/function access when omitted). */
  scopes?: readonly string[];
  /** Optional clock override for deterministic tests. */
  now?: () => Date;
  /** Optional session store override (defaults to an isolated per-server in-memory store). */
  store?: AipAgentsSessionStore;
  /** Optional LLM chat proxy endpoint override (defaults to server options.llmProxy?.chat). */
  llm?: LlmProxyEndpointConfig;
  /** Optional LLM embeddings proxy endpoint override (defaults to server options.llmProxy?.embeddings). */
  embeddings?: LlmProxyEndpointConfig;
  /** Optional vector embedding model selector mapping for semanticSearch objectSources. */
  vectorEmbeddingModels?: unknown;
  /** Optional ontology selector (apiName or RID) for objectSources/objectQuery when multiple models are mounted. */
  ontology?: string;
  /** Optional function RID allowlist predicate (defaults to allowing all registered hosted functions). */
  allowsFunction?: (rid: string) => boolean;
}

export type AipAgentsCatalogSessionResult =
  | { kind: 'json'; body: unknown }
  | { kind: 'empty' };

export interface ServeAipAgentsOptions<
  TVersion extends AipAgentVersionConfig = AipAgentVersionConfig,
  TSession extends AipAgentSessionRecord = AipAgentSessionRecord,
> {
  route: AipStudioRoute;
  requestUrl: URL;
  signal: AbortSignal;
  readRequestBody: (cap: number) => Promise<Uint8Array | null>;
  readResponseBody?: (response: Response, cap: number) => Promise<Uint8Array<ArrayBuffer> | null>;
  principal: AipAgentPrincipal;
  catalogSource: unknown;
  store: AipAgentsSessionStore<TSession>;
  now: () => Date;
  chargeWrite?: () => Promise<void>;
  llm?: LlmProxyEndpointConfig;
  hostedQueries?: HostedQueryRegistry;
  allowsFunction: (rid: string) => boolean;
  openObjects: OpenObjectAccess;
  saveObjects: (rids: string[]) => Promise<string>;
  documentAccess: DocumentAccess;
  openFunction: OpenFunctionTool;
  objectQueryAccess: StudioObjectQueryAccess;
}

const invalid = (field: string) => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidArgument', { field });
const conflict = () => new StoreError(409, 'CONFLICT', 'SessionExchangeInProgress');
const agentMissing = (agentRid: string) => new StoreError(404, 'NOT_FOUND', 'AgentNotFound', { agentRid });
const sessionMissing = ({ agentRid, sessionRid }: Pick<AipStudioRoute, 'agentRid' | 'sessionRid'>) =>
  new StoreError(404, 'NOT_FOUND', 'SessionNotFound', { agentRid, sessionRid });

export async function readCappedWebBody(source: Request | Response, cap: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!source.body) return new Uint8Array(new ArrayBuffer(0));
  const reader = source.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > cap) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(new ArrayBuffer(size));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export function aipStudioRoute(pathname: string, method: string): AipStudioRoute | undefined {
  if (pathname === AIP_AGENTS_ROOT + '/allSessions') return { method: 'GET', action: 'allSessions' };
  const metadata = catalogRoute.exec(pathname);
  if (metadata) {
    return {
      method: 'GET',
      agentRid: metadata[1],
      action: pathname.includes('/agentVersions') ? 'versions' : 'agent',
      version: metadata[2],
    };
  }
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

/**
 * True for the 8 AIP Agents 1/2 (catalog, versions, session CRUD/list/get/delete/allSessions)
 * operations. Excludes the 7 AIP Agents 2/2 execution/mutation/trace routes
 * (content, updateTitle, ragContext, blockingContinue, streamingContinue, cancel, sessionTraces).
 */
export function isAipAgentsCatalogSessionRoute(route: AipStudioRoute): boolean {
  if (route.action === 'allSessions' || route.action === 'agent' || route.action === 'versions') return true;
  return !route.action && !route.traceId;
}

export function aipAgentsCatalogSessionRoute(pathname: string, method: string): AipStudioRoute | undefined {
  const route = aipStudioRoute(pathname, method);
  return route && isAipAgentsCatalogSessionRoute(route) ? route : undefined;
}

export function aipStudioAllowedMethods(route: AipStudioRoute): readonly string[] {
  if (route.action === 'allSessions' || route.action === 'agent' || route.action === 'versions'
      || route.action === 'content' || Boolean(route.traceId)) {
    return ['GET'];
  }
  if (route.action === 'updateTitle' || route.action === 'ragContext') return ['PUT'];
  if (route.action) return ['POST'];
  if (route.sessionRid) return ['GET', 'DELETE'];
  return ['GET', 'POST'];
}

export function aipStudioScope(route: AipStudioRoute): string {
  return route.method === 'GET' && route.action !== 'allSessions' ? STUDIO_READ_SCOPE : STUDIO_WRITE_SCOPE;
}

export function aipStudioOperation(route: AipStudioRoute): string | undefined {
  if (route.version !== undefined) return [AIP_AGENTS_ROOT, route.agentRid, 'agentVersions', '{agentVersionString}'].join('/');
  if (!route.sessionRid) return;
  const suffix = route.traceId ? ['sessionTraces', '{sessionTraceId}'] : route.action ? [route.action] : [];
  return [AIP_AGENTS_ROOT, route.agentRid, 'sessions', '{sessionRid}', ...suffix].join('/');
}

export function parseAipAgentCatalogEntries<TVersion extends AipAgentVersionConfig = AipAgentVersionConfig>(
  encoded: unknown,
): AipAgentCatalogEntry<TVersion>[] {
  if (encoded === undefined) return [];
  if (Array.isArray(encoded)) return encoded as AipAgentCatalogEntry<TVersion>[];
  if (typeof encoded !== 'string') throw studioConfigError();
  let entries: unknown;
  try { entries = JSON.parse(encoded); }
  catch { throw studioConfigError(); }
  if (!Array.isArray(entries)) throw studioConfigError();
  return entries as AipAgentCatalogEntry<TVersion>[];
}

export function matchesAipAgentPrincipal(value: AipAgentPrincipal, principal: AipAgentPrincipal): boolean {
  return value?.issuer === principal.issuer && value.subject === principal.subject && value.clientId === principal.clientId;
}

export function resolveAipAgentCatalogEntry<TVersion extends AipAgentVersionConfig = AipAgentVersionConfig>(
  entries: readonly AipAgentCatalogEntry<TVersion>[],
  agentRid: string,
  principal: AipAgentPrincipal,
  write: boolean,
): AipAgentCatalogEntry<TVersion> {
  const matched = entries.filter(entry => entry?.rid === agentRid);
  if (matched.length === 0) throw agentMissing(agentRid);
  const entry = matched[0];
  const matches = (value: AipAgentPrincipal) => matchesAipAgentPrincipal(value, principal);
  if (matched.length !== 1 || !Array.isArray(entry.readers) || !Array.isArray(entry.writers) || !Array.isArray(entry.versions)
      || !requiredStudioText(entry.latestVersion, 100) || !entry.versions.some(version => version?.version === entry.latestVersion)
      || entry.versions.some(version => !requiredStudioText(version?.version, 100) || !requiredStudioText(version.model, 256)
        || (version.requestClarification !== undefined && typeof version.requestClarification !== 'boolean')
        || (version.instructions !== undefined && !requiredStudioText(version.instructions, AIP_AGENTS_MAX_TEXT)))
      || new Set(entry.versions.map(version => version.version)).size !== entry.versions.length) {
    throw studioConfigError();
  }
  if (!entry.readers.some(matches)) throw agentMissing(agentRid);
  if (write && !entry.writers.some(matches)) {
    throw new StoreError(403, 'PERMISSION_DENIED', 'AipStudioSessionPermissionDenied', { agentRid });
  }
  return entry;
}

export function resolveAipAgentVersion<TVersion extends AipAgentVersionConfig = AipAgentVersionConfig>(
  entry: AipAgentCatalogEntry<TVersion>,
  version: unknown,
): TVersion {
  if (version !== undefined && !requiredStudioText(version, 100)) throw invalid('agentVersion');
  const picked = entry.versions.find(candidate => candidate.version === (version ?? entry.latestVersion));
  if (!picked) {
    throw new StoreError(404, 'NOT_FOUND', 'AgentVersionNotFound', {
      agentRid: entry.rid,
      agentVersionString: version,
    });
  }
  return picked;
}

export function formatAipAgentVersionMetadata({ version }: Pick<AipAgentVersionConfig, 'version'>) {
  const match = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.exec(version);
  if (!match) throw studioConfigError();
  const major = Number(match[1]);
  const minor = Number(match[2]);
  if (![major, minor].every(Number.isSafeInteger)) throw studioConfigError();
  return { string: version, version: { major, minor } };
}

export function formatAipAgentMetadata<TVersion extends AipAgentVersionConfig = AipAgentVersionConfig>(
  entry: AipAgentCatalogEntry<TVersion>,
  version: TVersion,
) {
  const source = version.metadata ?? entry.metadata;
  if (source && (!requiredStudioText(source.displayName, 256)
      || !Array.isArray(source.suggestedPrompts) || !source.suggestedPrompts.every(text => typeof text === 'string')
      || (source.description !== undefined && typeof source.description !== 'string')
      || (source.inputPlaceholder !== undefined && typeof source.inputPlaceholder !== 'string'))) {
    throw studioConfigError();
  }
  const metadata = source
    ? {
      displayName: source.displayName,
      suggestedPrompts: source.suggestedPrompts,
      ...(source.description === undefined ? {} : { description: source.description }),
      ...(source.inputPlaceholder === undefined ? {} : { inputPlaceholder: source.inputPlaceholder }),
    }
    : { displayName: entry.rid, suggestedPrompts: [] };
  return {
    rid: entry.rid,
    version: version.version,
    metadata,
    parameters: studioParameterDefinitions(version.parameters),
  };
}

export function formatAipAgentSessionMetadata(
  session: AipAgentSessionRecord,
  agentRid: string,
): AipAgentSessionMetadataResponse {
  const title = session.title ?? session.exchanges[0]?.userInput.text.slice(0, 120) ?? '';
  return {
    rid: session.rid,
    agentRid,
    agentVersion: session.agentVersion,
    metadata: {
      createdTime: new Date(session.created).toISOString(),
      updatedTime: new Date(session.updated).toISOString(),
      estimatedExpiresTime: new Date(session.updated + AIP_AGENTS_SESSION_TTL_MS).toISOString(),
      messageCount: session.exchanges.length * 2,
      title,
    },
  };
}

export function findAipAgentSession<TSession extends AipAgentSessionRecord>(
  sessions: readonly TSession[],
  route: Pick<AipStudioRoute, 'agentRid' | 'sessionRid'>,
): TSession {
  const session = sessions.find(value => value.rid === route.sessionRid);
  if (!session) throw sessionMissing(route);
  return session;
}

export function paginateAipAgentSessions(
  sessions: AipAgentSessionMetadataResponse[],
  principal: AipAgentPrincipal,
  url: URL,
  target: string,
) {
  const size = url.searchParams.get('pageSize') ?? '100';
  if (Number(size) > 100) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageSize', { pageSize: size });
  sessions.sort((a, b) => b.metadata.updatedTime.localeCompare(a.metadata.updatedTime) || a.rid.localeCompare(b.rid));
  return page(sessions, size, url.searchParams.get('pageToken'),
    [principal, target, sessions.map(item => [item.rid, item.metadata.updatedTime])]);
}

export function parseAipAgentJsonBytes(bytes: Uint8Array | null, fields: readonly string[]): Record<string, unknown> {
  if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
  try {
    const body: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (isStudioRecord(body) && Object.keys(body).every(field => fields.includes(field))) return body;
  } catch { /* Invalid input is reported without echoing it. */ }
  throw invalid('body');
}

export function validateAipStudioQuery(route: AipStudioRoute, url: URL): void {
  const versions = route.action === 'versions' && route.version === undefined;
  const list = route.method === 'GET' && !route.action && !route.sessionRid;
  requireStreamingQueryPreview(url, list || versions || route.action === 'allSessions' ? listFields
    : route.action === 'agent' ? agentFields : previewOnly);
}

export function aipAgentSessionOwnerKey(principal: AipAgentPrincipal, agentRid: string): string {
  return createHash('sha256')
    .update(JSON.stringify([principal.issuer, principal.subject, principal.clientId, agentRid]))
    .digest('hex');
}

export function createMemoryAipAgentsSessionStore<TSession extends AipAgentSessionRecord = AipAgentSessionRecord>(
  now: () => Date = () => new Date(),
): AipAgentsSessionStore<TSession> {
  const buckets = new Map<string, string>();
  const encoder = new TextEncoder();
  const readOwner = (owner: string): TSession[] => {
    const raw = buckets.get(owner);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as TSession[];
    const cutoff = now().getTime();
    return parsed.filter(session => session.updated + AIP_AGENTS_SESSION_TTL_MS > cutoff);
  };
  return {
    async read(principal, agentRid) {
      return readOwner(aipAgentSessionOwnerKey(principal, agentRid));
    },
    async change<T>(principal: AipAgentPrincipal, agentRid: string, operation: (sessions: TSession[]) => T): Promise<T> {
      const owner = aipAgentSessionOwnerKey(principal, agentRid);
      const sessions = readOwner(owner);
      const result = operation(sessions);
      const encoded = JSON.stringify(sessions);
      if (encoder.encode(encoded).byteLength > AIP_AGENTS_MAX_STATE_BYTES) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'ContextSizeExceededLimit');
      }
      buckets.set(owner, encoded);
      return result;
    },
  };
}

export async function handleAipAgentsCatalogSessionRequest<
  TVersion extends AipAgentVersionConfig = AipAgentVersionConfig,
  TSession extends AipAgentSessionRecord = AipAgentSessionRecord,
>(
  route: AipStudioRoute,
  url: URL,
  readBody: (cap: number) => Promise<Uint8Array | null>,
  principal: AipAgentPrincipal,
  catalogSource: unknown,
  store: AipAgentsSessionStore<TSession>,
  now: () => Date,
  chargeWrite?: () => Promise<void>,
): Promise<AipAgentsCatalogSessionResult> {
  validateAipStudioQuery(route, url);
  const entries = parseAipAgentCatalogEntries<TVersion>(catalogSource);
  const agentRid = route.agentRid;
  if (!agentRid) {
    const accessible = entries.filter(entry => Array.isArray(entry?.readers)
      && entry.readers.some(principalEntry => matchesAipAgentPrincipal(principalEntry, principal)));
    const groups = await Promise.all(accessible.map(async entry => {
      if (typeof entry.rid !== 'string' || !catalogRoute.test(AIP_AGENTS_ROOT + '/' + entry.rid)) {
        throw studioConfigError();
      }
      const checked = resolveAipAgentCatalogEntry(entries, entry.rid, principal, false);
      const sessions = await store.read(principal, checked.rid);
      return sessions.map(session => formatAipAgentSessionMetadata(session, checked.rid));
    }));
    return { kind: 'json', body: paginateAipAgentSessions(groups.flat(), principal, url, 'allSessions') };
  }
  const entry = resolveAipAgentCatalogEntry(entries, agentRid, principal, route.method !== 'GET');
  if (route.action === 'agent') {
    return {
      kind: 'json',
      body: formatAipAgentMetadata(entry, resolveAipAgentVersion(entry, url.searchParams.get('version') ?? undefined)),
    };
  }
  if (route.action === 'versions') {
    if (route.version !== undefined) {
      return { kind: 'json', body: formatAipAgentVersionMetadata(resolveAipAgentVersion(entry, route.version)) };
    }
    const items = entry.versions.map(formatAipAgentVersionMetadata).sort((a, b) =>
      b.version.major - a.version.major || b.version.minor - a.version.minor);
    return {
      kind: 'json',
      body: page(items, url.searchParams.get('pageSize'), url.searchParams.get('pageToken'),
        [principal, agentRid, 'agentVersions', items.map(item => item.string)]),
    };
  }
  if (route.method === 'GET') {
    const sessions = await store.read(principal, agentRid);
    if (!route.sessionRid) {
      return {
        kind: 'json',
        body: paginateAipAgentSessions(sessions.map(session => formatAipAgentSessionMetadata(session, agentRid)), principal, url, agentRid),
      };
    }
    const session = findAipAgentSession(sessions, route);
    return { kind: 'json', body: formatAipAgentSessionMetadata(session, agentRid) };
  }
  if (chargeWrite) await chargeWrite();
  if (route.method === 'DELETE') {
    await store.change(principal, agentRid, sessions => {
      const session = findAipAgentSession(sessions, route);
      sessions.splice(sessions.indexOf(session), 1);
    });
    return { kind: 'empty' };
  }
  const body = parseAipAgentJsonBytes(await readBody(AIP_AGENTS_MAX_BODY_BYTES), ['agentVersion']);
  const time = now().getTime();
  const session = {
    rid: 'ri.aip-agents..session.' + globalThis.crypto.randomUUID(),
    created: time,
    updated: time,
    agentVersion: resolveAipAgentVersion(entry, body.agentVersion).version,
    exchanges: [],
  } as TSession;
  await store.change(principal, agentRid, sessions => {
    if (sessions.length >= AIP_AGENTS_MAX_SESSIONS_PER_AGENT) {
      throw new StoreError(429, 'RESOURCE_EXHAUSTED', 'AipStudioSessionLimit');
    }
    sessions.push(session);
  });
  return { kind: 'json', body: formatAipAgentSessionMetadata(session, agentRid) };
}

// ============================================================================
// AIP Agents 2/2 Execution, Mutation & Trace Engine (Shared Node + Worker)
// ============================================================================

function sessionTrace(session: AipAgentSessionRecord, route: AipStudioRoute, id: string, time: number) {
  const active = session.active?.trace === id ? session.active : undefined;
  const completed = session.exchanges.find(exchange => exchange.result.sessionTraceId === id);
  if (!active && !completed && !session.closedTraces?.includes(id)) {
    throw new StoreError(404, 'NOT_FOUND', 'SessionTraceNotFound',
      { agentRid: route.agentRid, sessionRid: route.sessionRid, sessionTraceId: id });
  }
  const contexts = active?.contexts ?? completed?.contexts;
  return {
    id,
    status: active && active.until > time ? 'IN_PROGRESS' : 'COMPLETE',
    toolCallGroups: active?.toolCallGroups ?? completed?.toolCallGroups ?? [],
    ...(contexts ? { contexts } : {}),
  };
}

async function visibleHistory<TVersion extends AipAgentVersionConfig>(
  entry: AipAgentCatalogEntry<TVersion>,
  session: AipAgentSessionRecord,
  contexts: (StudioContexts | undefined)[],
  openObjects: OpenObjectAccess,
  signal: AbortSignal,
) {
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

function userText(body: Record<string, unknown>): string {
  if (!isStudioRecord(body.userInput) || !requiredStudioText(body.userInput.text, AIP_AGENTS_MAX_TEXT)
      || Object.keys(body.userInput).some(key => key !== 'text')) throw invalid('userInput');
  return body.userInput.text;
}

function reserveExchange(body: Record<string, unknown>, streaming: boolean, nowMs: number): AipAgentStudioPending {
  const text = userText(body);
  const trace = body.sessionTraceId ?? globalThis.crypto.randomUUID();
  if (typeof trace !== 'string' || !uuidPattern.test(trace)) throw invalid('sessionTraceId');
  const messageId = body.messageId;
  if (messageId !== undefined && (typeof messageId !== 'string' || !uuidPattern.test(messageId))) throw invalid('messageId');
  return {
    nonce: globalThis.crypto.randomUUID(),
    text,
    trace,
    messageId: typeof messageId === 'string' ? messageId : undefined,
    until: nowMs + 120_000,
    streaming,
  };
}

function makeExchangeAnswer(
  text: string,
  pending: AipAgentStudioPending,
  interruptedOutput: boolean,
  tokens?: number,
  parameterUpdates: VariableUpdates = {},
): AipAgentStudioResult {
  if (text.length > AIP_AGENTS_MAX_TEXT) throw new StoreError(400, 'INVALID_ARGUMENT', 'ContextSizeExceededLimit');
  return {
    agentMarkdownResponse: text,
    sessionTraceId: pending.trace,
    interruptedOutput,
    parameterUpdates,
    ...(Number.isSafeInteger(tokens) && tokens! >= 0 ? { totalTokensUsed: tokens } : {}),
  };
}

function finishExchange(
  session: AipAgentSessionRecord,
  result: AipAgentStudioResult | undefined,
  now: () => Date,
  toolCallGroups: ToolGroup[] = [],
) {
  const pending = session.active!;
  if (result) {
    session.exchanges.push({
      userInput: { text: pending.text },
      result,
      ...(pending.contexts ? { contexts: pending.contexts } : {}),
      ...(toolCallGroups.length ? { toolCallGroups } : {}),
    });
  } else {
    (session.closedTraces ??= []).push(pending.trace);
  }
  delete session.active;
  session.updated = now().getTime();
}

function studioModelCaller(
  llm: LlmProxyEndpointConfig | undefined,
  principal: AipAgentPrincipal,
  requestUrl: URL,
  version: AipAgentVersionConfig,
  session: AipAgentSessionRecord,
  pending: AipAgentStudioPending,
  parameterInputs: StudioInputs,
  modelObjects: ObjectReference[],
  tools: ModelTool[],
  documents: DocumentPassage[],
  signal: AbortSignal,
) {
  const variables = Object.fromEntries(Object.entries(parameterInputs).filter(([, input]) => input.type === 'string'));
  const reference = {
    variables,
    retrievedContext: pending.contexts?.functionRetrievedContexts,
    ...(modelObjects.length ? { ontologyObjects: modelObjects } : {}),
    ...(documents.length ? { documents } : {}),
  };
  const messages = [
    ...(version.instructions ? [{ role: 'system', content: version.instructions }] : []),
    ...(documents.length ? [{
      role: 'system',
      content: 'Use the supplied document passages as source material. Cite claims supported by a passage with its supplied citation markup. Cite only passages provided for this message.',
    }] : []),
    ...session.exchanges.flatMap(exchange => [
      { role: 'user', content: exchange.userInput.text },
      { role: 'assistant', content: exchange.result.agentMarkdownResponse },
    ]),
    ...(Object.keys(variables).length || reference.retrievedContext?.length || modelObjects.length || documents.length
      ? [{ role: 'user', content: 'Reference data for the next message:\n' + JSON.stringify(reference) }] : []),
    { role: 'user', content: pending.text },
  ];
  return async (followup: ModelMessage[]) => {
    const body = JSON.stringify({
      model: version.model,
      messages: [...messages, ...followup],
      stream: pending.streaming,
      ...(tools.length ? { tools } : {}),
      ...(pending.streaming ? { stream_options: { include_usage: true } } : {}),
    });
    const url = new URL(CHAT_COMPLETIONS_PATH, requestUrl);
    const upstream = new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal });
    const response = await serveChatCompletion(
      upstream,
      url,
      async (source, cap) => {
        const bytes = new Uint8Array(await source.arrayBuffer());
        return bytes.length <= cap ? bytes : null;
      },
      principal,
      llm?.upstream,
      llm?.routes,
      llm?.upstreamBearer,
    );
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 429) throw new StoreError(400, 'CUSTOM_CLIENT', 'RateLimitExceeded');
      throw studioExecutionFailed();
    }
    return response;
  };
}

function markdownStream(
  events: ReturnType<typeof studioGenerate>,
  complete: (generated?: { text: string; usage?: number }) => Promise<unknown>,
  stop: AbortController,
) {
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

export async function serveAipAgentsRequest<
  TVersion extends AipAgentVersionConfig = AipAgentVersionConfig,
  TSession extends AipAgentSessionRecord = AipAgentSessionRecord,
>(options: ServeAipAgentsOptions<TVersion, TSession>): Promise<Response> {
  const {
    route,
    requestUrl,
    signal: requestSignal,
    readRequestBody,
    readResponseBody = readCappedWebBody,
    principal,
    catalogSource,
    store,
    now,
    chargeWrite,
    llm,
    hostedQueries,
    allowsFunction,
    openObjects,
    saveObjects,
    documentAccess,
    openFunction,
    objectQueryAccess,
  } = options;
  const json = (value: unknown) => Response.json(value, { headers: { 'cache-control': 'no-store' } });
  if (isAipAgentsCatalogSessionRoute(route)) {
    const result = await handleAipAgentsCatalogSessionRequest<TVersion, TSession>(
      route,
      requestUrl,
      readRequestBody,
      principal,
      catalogSource,
      store,
      now,
      chargeWrite,
    );
    return result.kind === 'empty' ? new Response(null, { status: 204 }) : json(result.body);
  }

  validateAipStudioQuery(route, requestUrl);
  const agentRid = route.agentRid!;
  const entries = parseAipAgentCatalogEntries<TVersion>(catalogSource);
  const entry = resolveAipAgentCatalogEntry(entries, agentRid, principal, route.method !== 'GET');

  if (route.method === 'GET') {
    const sessions = await store.read(principal, agentRid);
    const session = findAipAgentSession(sessions, route);
    if (route.traceId) {
      const { contexts, ...trace } = sessionTrace(session, route, route.traceId, now().getTime());
      const [visible] = await visibleHistory(entry, session, [contexts], openObjects, requestSignal);
      const toolCallGroups = trace.toolCallGroups.map(group => ({
        toolCalls: group.toolCalls.flatMap(({ functionSource, objectOperation, ...call }) => {
          if ((functionSource && !openFunction(functionSource)) || (objectOperation && !objectQueryAccess.allows(objectOperation))) return [];
          return [call];
        }),
      })).filter(group => group.toolCalls.length);
      return json({ ...trace, toolCallGroups, ...(visible ? { contexts: visible } : {}) });
    }
    const contexts = await visibleHistory(entry, session, session.exchanges.map(exchange => exchange.contexts), openObjects, requestSignal);
    return json({
      exchanges: session.exchanges.map(({ contexts: _contexts, toolCallGroups: _groups, ...exchange }, index) => ({
        ...exchange,
        result: { parameterUpdates: {}, ...exchange.result },
        ...(contexts[index] ? { contexts: contexts[index] } : {}),
      })),
    });
  }

  if (chargeWrite) await chargeWrite();
  const parseBody = async (fields: readonly string[]) =>
    parseAipAgentJsonBytes(await readRequestBody(AIP_AGENTS_MAX_BODY_BYTES), fields);

  if (route.action === 'updateTitle') {
    const { title } = await parseBody(['title']);
    if (typeof title !== 'string') throw invalid('title');
    await store.change(principal, agentRid, sessions => {
      const session = findAipAgentSession(sessions, route);
      session.title = [...title].slice(0, 200).join('');
      session.updated = now().getTime();
    });
    return new Response(null, { status: 204 });
  }

  const identity = { agentRid, sessionRid: route.sessionRid! };
  const access = { registry: hostedQueries, allows: allowsFunction, principal, openObjects };

  if (route.action === 'ragContext') {
    const body = await parseBody(['userInput', 'parameterInputs']);
    const sessions = await store.read(principal, agentRid);
    const version = resolveAipAgentVersion(entry, findAipAgentSession(sessions, route).agentVersion);
    const { contexts } = await studioContexts(
      version,
      access,
      identity,
      userText(body),
      studioParameterInputs(body.parameterInputs, version.parameters, identity),
      AbortSignal.any([requestSignal, AbortSignal.timeout(25_000)]),
    );
    return json(contexts);
  }

  if (route.action === 'cancel') {
    const body = await parseBody(['messageId', 'response']);
    if (typeof body.messageId !== 'string' || !uuidPattern.test(body.messageId)) throw invalid('messageId');
    const replacement = body.response;
    if (replacement !== undefined && (typeof replacement !== 'string' || replacement.length > AIP_AGENTS_MAX_TEXT)) throw invalid('response');
    const result = await store.change(principal, agentRid, sessions => {
      const session = findAipAgentSession(sessions, route);
      const pending = session.active;
      if (!pending?.streaming || pending.messageId !== body.messageId || pending.until <= now().getTime()) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'CancelSessionFailedMessageNotInProgress',
          { agentRid: route.agentRid, sessionRid: route.sessionRid, messageId: body.messageId });
      }
      const nextResult = typeof replacement === 'string' ? makeExchangeAnswer(replacement, pending, true) : undefined;
      finishExchange(session, nextResult, now);
      return nextResult;
    });
    return json(result ? { result } : {});
  }

  const streaming = route.action === 'streamingContinue';
  const body = await parseBody(['userInput', 'parameterInputs', 'contextsOverride', 'sessionTraceId',
    ...(streaming ? ['messageId'] : [])]);
  const pending = reserveExchange(body, streaming, now().getTime());
  const { session, version, parameterInputs } = await store.change(principal, agentRid, sessions => {
    const current = findAipAgentSession(sessions, route);
    if (current.active && current.active.until > now().getTime()) throw conflict();
    if (current.active?.trace === pending.trace || current.closedTraces?.includes(pending.trace)
        || current.exchanges.some(exchange => exchange.result.sessionTraceId === pending.trace)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'SessionTraceIdAlreadyExists',
        { agentRid: route.agentRid, sessionRid: route.sessionRid, sessionTraceId: pending.trace });
    }
    const resolvedVersion = resolveAipAgentVersion(entry, current.agentVersion);
    const resolvedInputs = studioParameterInputs(body.parameterInputs, resolvedVersion.parameters, identity);
    if (current.active) finishExchange(current, undefined, now);
    current.active = pending;
    return { session: current, version: resolvedVersion, parameterInputs: resolvedInputs };
  });

  const complete = async (result?: AipAgentStudioResult, toolCallGroups: ToolGroup[] = []) =>
    store.change(principal, agentRid, sessions => {
      const current = sessions.find(value => value.rid === route.sessionRid);
      if (current?.active?.nonce !== pending.nonce) return;
      finishExchange(current, result, now, toolCallGroups);
      return result;
    });
  const isActive = async () => (await store.read(principal, agentRid))
    .some(current => current.rid === route.sessionRid && current.active?.nonce === pending.nonce && current.active.until > now().getTime());

  try {
    let modelObjects: ObjectReference[] = [];
    let planned: PlannedVariable[] = [];
    if (version.contextFunctions !== undefined || version.objectSources !== undefined || body.contextsOverride !== undefined) {
      const retrieved = await studioContexts(
        version,
        access,
        identity,
        pending.text,
        parameterInputs,
        AbortSignal.any([requestSignal, AbortSignal.timeout(25_000)]),
        body.contextsOverride,
      );
      const { contexts } = retrieved;
      modelObjects = retrieved.modelObjects;
      planned = retrieved.planned;
      if (contexts.functionRetrievedContexts.length || contexts.objectContexts.length) pending.contexts = contexts;
      await store.change(principal, agentRid, sessions => {
        const current = findAipAgentSession(sessions, route);
        if (current.active?.nonce !== pending.nonce) throw conflict();
        if (pending.contexts) current.active.contexts = pending.contexts;
      });
    }
    const documents = await studioDocumentPassages(
      version.documentContext,
      pending.text,
      documentAccess,
      AbortSignal.any([requestSignal, AbortSignal.timeout(25_000)]),
    );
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
      for (const group of toolCallGroups) {
        for (const call of group.toolCalls) {
          if (call.toolMetadata.type === 'UPDATE_APPLICATION_VARIABLE' && call.output?.type === 'success') delete call.output;
        }
      }
      toolCallGroups.push({
        toolCalls: [{
          toolMetadata: { type: 'REQUEST_CLARIFICATION', name: 'Request clarification' },
          input: { inputs: { question: { type: 'string', value: question } } },
        }],
      });
      return true;
    }
    const stop = new AbortController();
    const signal = AbortSignal.any([requestSignal, stop.signal, AbortSignal.timeout(110_000)]);
    const call = studioModelCaller(llm, principal, requestUrl, version, session, pending, parameterInputs, modelObjects, tools, documents, signal);
    const response = await call([]);
    const next = async (messages: ModelMessage[]) => {
      const active = await store.change(principal, agentRid, sessions => {
        const current = sessions.find(value => value.rid === route.sessionRid);
        if (current?.active?.nonce !== pending.nonce || current.active.until <= now().getTime()) return false;
        current.active.toolCallGroups = toolCallGroups;
        return true;
      });
      return active ? call(messages) : undefined;
    };
    const events = studioGenerate(
      response,
      next,
      streaming,
      readResponseBody,
      async calls => {
        if (!await isActive()) return;
        const results = await Promise.all(calls.map(async tool =>
          await functions.call(tool, signal) ?? await objectQuery.call(tool, signal) ?? variables.apply(tool)));
        for (const result of results) variables.record(result);
        toolCallGroups.push({ toolCalls: results.map(result => result.trace) });
        return results.map((result, index) => ({ role: 'tool', tool_call_id: calls[index].id, content: result.content }));
      },
      signal,
      identity,
      version.requestClarification ? pause : undefined,
    );
    const publish = async (generated?: { text: string; usage?: number }) => {
      if (!generated) return complete();
      if (!await isActive()) return;
      const parameterUpdates = paused ? {} : await variables.finalize(saveObjects, signal);
      return complete(makeExchangeAnswer(generated.text, pending, false, generated.usage, parameterUpdates), toolCallGroups);
    };
    if (streaming) {
      return new Response(markdownStream(events, publish, stop), {
        headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' },
      });
    }
    const generated = await events.next();
    if (!generated.done) throw studioExecutionFailed();
    const result = await publish(generated.value);
    if (!result) throw conflict();
    return json(result);
  } catch (failure) {
    await complete().catch(() => undefined);
    if (failure instanceof StoreError) throw failure;
    throw studioExecutionFailed();
  }
}
