import { createHash } from 'node:crypto';
import { page } from './query.mts';
import { requireStreamingQueryPreview } from './streaming-query.mts';
import { StoreError } from './store.mts';

export const STUDIO_READ_SCOPE = 'api:aip-agents-read';
export const STUDIO_WRITE_SCOPE = 'api:aip-agents-write';
export const AIP_AGENTS_ROOT = '/api/v2/aipAgents/agents';
export const AIP_AGENTS_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const AIP_AGENTS_MAX_TEXT = 16 * 1024;
export const AIP_AGENTS_MAX_STATE_BYTES = 256 * 1024;
export const AIP_AGENTS_MAX_BODY_BYTES = 64 * 1024;
export const AIP_AGENTS_MAX_SESSIONS_PER_AGENT = 64;

const catalogRoute = /^\/api\/v2\/aipAgents\/agents\/(ri\.aip-agents\.[A-Za-z0-9_-]*\.agent\.[A-Za-z0-9_-]+)(?:\/agentVersions(?:\/([A-Za-z0-9_.-]+))?)?$/;
const traceSuffix = /\/sessionTraces\/([A-Za-z0-9_-]+)$/;
const routePattern = /^\/api\/v2\/aipAgents\/agents\/(ri\.aip-agents\.[A-Za-z0-9_-]*\.agent\.[A-Za-z0-9_-]+)\/sessions(?:\/(ri\.aip-agents\.[A-Za-z0-9_-]*\.session\.[A-Za-z0-9_-]+)(?:\/(content|blockingContinue|streamingContinue|cancel|updateTitle|ragContext))?)?$/;
const apiNamePattern = /^[A-Za-z_][A-Za-z0-9_-]{0,127}$/;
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

export type StudioParameter = {
  parameterType:
    | { type: 'string'; defaultValue?: string }
    | { type: 'objectSet'; expectedObjectTypes: string[] };
  access: 'READ_ONLY' | 'READ_WRITE';
  description?: string;
};

export type AipAgentVersionConfig = {
  version: string;
  model: string;
  instructions?: string;
  metadata?: AipAgentMetadataConfig;
  parameters?: Record<string, StudioParameter>;
  requestClarification?: boolean;
};

export type AipAgentCatalogEntry<TVersion extends AipAgentVersionConfig = AipAgentVersionConfig> = {
  rid: string;
  latestVersion: string;
  versions: TVersion[];
  metadata?: AipAgentMetadataConfig;
  readers: AipAgentPrincipal[];
  writers: AipAgentPrincipal[];
};

export type AipAgentSessionExchange = {
  userInput: { text: string };
  result: Record<string, unknown>;
  [key: string]: unknown;
};

export type AipAgentSessionRecord = {
  rid: string;
  created: number;
  updated: number;
  agentVersion: string;
  exchanges: AipAgentSessionExchange[];
  title?: string;
  active?: Record<string, unknown>;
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
  /** Optional explicit OAuth scopes granted to the bearer token (defaults to read + write when omitted). */
  scopes?: readonly string[];
  /** Optional clock override for deterministic tests. */
  now?: () => Date;
  /** Optional session store override (defaults to an isolated per-server in-memory store). */
  store?: AipAgentsSessionStore;
}

export type AipAgentsCatalogSessionResult =
  | { kind: 'json'; body: unknown }
  | { kind: 'empty' };

export const studioConfigError = () => new StoreError(503, 'UNAVAILABLE', 'AipStudioUnavailable');
const invalid = (field: string) => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidArgument', { field });
const agentMissing = (agentRid: string) => new StoreError(404, 'NOT_FOUND', 'AgentNotFound', { agentRid });
const sessionMissing = ({ agentRid, sessionRid }: Pick<AipStudioRoute, 'agentRid' | 'sessionRid'>) =>
  new StoreError(404, 'NOT_FOUND', 'SessionNotFound', { agentRid, sessionRid });

export function isStudioRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function requiredStudioText(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maximum;
}

export function studioParameterDefinitions(
  configured: Record<string, StudioParameter> | undefined,
): Record<string, StudioParameter> {
  if (configured === undefined) return {};
  if (!isStudioRecord(configured)) throw studioConfigError();
  return Object.fromEntries(Object.entries(configured).map(([name, parameter]) => {
    if (!apiNamePattern.test(name) || (parameter?.access !== 'READ_ONLY' && parameter?.access !== 'READ_WRITE')
        || (parameter.description !== undefined && typeof parameter.description !== 'string')) throw studioConfigError();
    const type = parameter.parameterType;
    let parameterType: StudioParameter['parameterType'];
    if (type?.type === 'string' && (type.defaultValue === undefined
        || (typeof type.defaultValue === 'string' && type.defaultValue.length <= AIP_AGENTS_MAX_TEXT))) {
      parameterType = type.defaultValue === undefined ? { type: type.type } : { type: type.type, defaultValue: type.defaultValue };
    } else if (type?.type === 'objectSet' && Array.isArray(type.expectedObjectTypes) && type.expectedObjectTypes.length
        && type.expectedObjectTypes.length <= 16 && new Set(type.expectedObjectTypes).size === type.expectedObjectTypes.length
        && type.expectedObjectTypes.every(entry => typeof entry === 'string' && apiNamePattern.test(entry))) {
      parameterType = { type: type.type, expectedObjectTypes: type.expectedObjectTypes };
    } else throw studioConfigError();
    return [name, {
      parameterType,
      access: parameter.access,
      ...(parameter.description === undefined ? {} : { description: parameter.description }),
    }];
  }));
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
      if (Buffer.byteLength(encoded, 'utf8') > AIP_AGENTS_MAX_STATE_BYTES) {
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
