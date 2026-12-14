import { base64url } from 'jose';
import { sealedR2 } from './foundry-r2-envelope.mts';
import { StoreError } from './store.mts';
import { requireStreamingQueryPreview } from './streaming-query.mts';
import { permittedAgentVersion, type AgentReader, type AgentVersion } from './foundry-agent-definitions.mts';

export const AGENTS_WRITE_SCOPE = 'api:agents-write';
const base = '/api/v2/agents/agentSessions';
const sessionPath = /^\/api\/v2\/agents\/agentSessions\/([^/]+)(?:\/(getSessionState|sendEvent))?$/;
const previewOnly = new Set(['preview']);
const stateQuery = new Set(['preview', 'consistencyKey']);
const sessionIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const agentRidPattern = /^ri\.agent-engine\.[a-zA-Z0-9_-]*\.agent-definition\.[a-zA-Z0-9_-]+$/;
const inputLimit = 1024 * 1024;
const decoder = new TextDecoder('utf-8', { fatal: true });

type Json = null | boolean | number | string | Json[] | JsonRecord;
type JsonRecord = { [key: string]: Json };
type AgentEvent = { id: string; eventType: string; payload?: Json };
type Status = 'live' | 'completed' | 'canceled' | 'failed';
type AgentState = {
  data: Json;
  status?: Status;
  contextItems?: Record<string, { contextItemType: string; data: Json }>;
  contextItemOrder?: string[];
};
export type HostedAgent = Readonly<{
  ontology: string;
  apiName: string;
  version: string;
  rid: string;
  /** Queued handlers must be replayable. An interrupted claim may be evaluated again. */
  execution?: 'inline' | 'queued';
  initialize(args: Readonly<JsonRecord>): AgentState | Promise<AgentState>;
  /** Keep transitions free of external side effects. A concurrent save can require re-evaluation. */
  receive(state: Readonly<AgentState>, event: Readonly<AgentEvent>): AgentState | Promise<AgentState>;
}>;
type Session = {
  id: string;
  agentRid: string;
  agentApiNameIdentifier: { ontology: string; agentApiName: string };
  agentVersion: string;
};
type StoredSession = {
  owner: string;
  session: Session;
  arguments: JsonRecord;
  state: AgentState | null;
  events: string[];
  pending?: AgentEvent[];
  claim?: { token: string; until: number };
};
type Route = { kind: 'create' } | { kind: 'get' | 'getSessionState' | 'sendEvent'; id: string };

const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'AgentSessionStorageUnavailable');
const invalid = (parameter: string) => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidArgument', { parameter });
const notFound = (id: string) => new StoreError(404, 'NOT_FOUND', 'AgentSessionNotFound', { agentSessionId: id });

const consistencyKey = (sequenceNumber: number) => 'cK_v1_' + base64url.encode(JSON.stringify({ sequenceNumber }));

function readConsistencyKey(key: string | null): number {
  if (key === null) return 0;
  if (/^cK_v1_[A-Za-z0-9_-]{1,96}$/.test(key)) {
    try {
      const { sequenceNumber } = JSON.parse(decoder.decode(base64url.decode(key.slice(6))));
      if (Number.isSafeInteger(sequenceNumber) && sequenceNumber >= 0 && consistencyKey(sequenceNumber) === key) {
        return sequenceNumber;
      }
    } catch { /* reject malformed keys without decoding them into errors */ }
  }
  throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidConsistencyKey', { consistencyKey: key });
}

function record(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function agentSessionRoute(path: string): Route | undefined {
  if (path === base) return { kind: 'create' };
  const match = sessionPath.exec(path);
  if (!match) return undefined;
  const kind = match[2] === 'sendEvent' ? 'sendEvent' : match[2] === 'getSessionState' ? 'getSessionState' : 'get';
  return { kind, id: match[1] };
}

export function agentSessionMethod(route: Route) {
  return route.kind === 'create' || route.kind === 'sendEvent' ? 'POST' : 'GET';
}

const agentKey = (ontology: string, apiName: string, version: string) => JSON.stringify([ontology, apiName, version]);

export function registerHostedAgents(agents: readonly HostedAgent[]) {
  const registry = new Map<string, HostedAgent>();
  for (const agent of agents) {
    const key = agentKey(agent.ontology, agent.apiName, agent.version);
    if (!agent.ontology || !agent.apiName || !agent.version || !agentRidPattern.test(agent.rid)
        || (agent.execution !== undefined && agent.execution !== 'inline' && agent.execution !== 'queued')
        || typeof agent.initialize !== 'function' || typeof agent.receive !== 'function' || registry.has(key)) {
      throw new Error('Invalid or duplicate hosted Agent registration');
    }
    registry.set(key, agent);
  }
  return registry;
}
type Registry = ReturnType<typeof registerHostedAgents>;

function liveState(state: AgentState, metadata: AgentVersion): AgentState {
  if (!state || !Object.hasOwn(state, 'data') || state.data === undefined) throw new Error('Agent returned no state');
  const { data, status = 'live', contextItems = {}, contextItemOrder = Object.keys(contextItems) } = state;
  if (!['live', 'completed', 'canceled', 'failed'].includes(status) || !record(contextItems)
      || new Set(contextItemOrder).size !== contextItemOrder.length
      || contextItemOrder.length !== Object.keys(contextItems).length
      || contextItemOrder.some(id => !Object.hasOwn(contextItems, id))) {
    throw new Error('Agent returned invalid state');
  }
  const knownTypes = new Set(metadata.contextItemDefinitions.map(item => item.contextItemType));
  for (const item of Object.values(contextItems)) {
    if (!item || !Object.hasOwn(item, 'data') || item.data === undefined || !knownTypes.has(item.contextItemType)) {
      throw new Error('Agent returned an invalid context item');
    }
  }
  return { data, status, contextItems, contextItemOrder };
}

const sessionLimit = 4 * 1024 * 1024;

function checkInboxSize(row: StoredSession) {
  // Leave room for a claim even when an event nearly fills the envelope.
  if (new TextEncoder().encode(JSON.stringify(row)).length > sessionLimit - 256) {
    throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'AgentSessionStateTooLarge');
  }
}

function sessionStore(bucket: Parameters<typeof sealedR2>[0], key: unknown) {
  return sealedR2<StoredSession>(bucket, key, {
    prefix: 'agents/sessions/', type: 'yataverse-agent-session-v1', limit: sessionLimit,
    unavailable: 'AgentSessionStorageUnavailable', tooLarge: 'AgentSessionStateTooLarge',
  });
}

type ReadBody = (request: Request, cap: number) => Promise<Uint8Array | null>;
async function requestBody(request: Request, readBody: ReadBody): Promise<JsonRecord> {
  const bytes = await readBody(request, inputLimit);
  if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
  try {
    const value: unknown = JSON.parse(decoder.decode(bytes), (_key, entry: unknown) => {
      if (typeof entry === 'number' && !Number.isFinite(entry)) throw invalid('body');
      return entry;
    });
    if (record(value)) return value;
  } catch { /* report a protocol error without echoing the body */ }
  throw invalid('body');
}

function argumentsFor(value: unknown, metadata: AgentVersion): JsonRecord {
  const args = value === undefined ? {} : value;
  if (!record(args)) throw invalid('arguments');
  const fields = new Set(metadata.argumentDefinitions.map(field => field.name));
  if (Object.keys(args).some(name => !fields.has(name))
      || metadata.argumentDefinitions.some(({ name, requirement }) =>
        typeof name === 'string' && record(requirement) && requirement.type === 'required' && !Object.hasOwn(args, name))) {
    throw invalid('arguments');
  }
  return args;
}

async function evaluateTransition(
  metadata: AgentVersion, name: 'CreateAgentSessionFailed' | 'SendEventFailed',
  run: () => AgentState | Promise<AgentState>, parameters: Record<string, unknown> = {},
) {
  try {
    return liveState(await run(), metadata);
  } catch {
    throw new StoreError(500, 'INTERNAL', name, parameters);
  }
}

type Dispatch = (work: () => Promise<void>) => void;
type SessionStore = ReturnType<typeof sessionStore>;
const claimLifetime = 30_000;

// Only committed IDs count toward the readable consistency key. The encrypted
// inbox reserves the subsequent keys in acceptance order, even across restarts.
async function drainInbox(store: SessionStore, binding: StoredSession, agent: HostedAgent, metadata: AgentVersion) {
  const { id } = binding.session;
  const read = async () => {
    const row = await store.get(id);
    if (!row || row.value.owner !== binding.owner || row.value.session.id !== id
        || row.value.session.agentRid !== agent.rid || row.value.session.agentVersion !== agent.version
        || row.value.session.agentApiNameIdentifier.ontology !== agent.ontology
        || row.value.session.agentApiNameIdentifier.agentApiName !== agent.apiName) throw unavailable();
    return row;
  };
  // A claimant can be interrupted while evaluating a transition. Its successor
  // can reclaim the work, but only the current claim may publish the result.
  for (let conflicts = 0; conflicts < 8;) {
    const row = await read();
    const { state, pending, claim } = row.value;
    if (!pending || (state && !pending.length) || (claim && claim.until > Date.now())) return;
    const token = crypto.randomUUID();
    if (!await store.save(id, { ...row.value, claim: { token, until: Date.now() + claimLifetime } }, row.etag)) { conflicts++; continue; }
    conflicts = 0;
    const event = pending[0];
    let next: AgentState;
    try {
      const result = state
        ? await agent.receive(structuredClone(state), structuredClone(event))
        : await agent.initialize(structuredClone(row.value.arguments));
      next = liveState(result, metadata);
    } catch {
      // Never expose exception text or a partially mutated state to readers.
      next = liveState({ ...(state ?? { data: null }), status: 'failed' }, metadata);
    }
    for (let attempt = 0; ; attempt++) {
      if (attempt >= 8) return;
      const latest = await read();
      if (latest.value.claim?.token !== token) return;
      const tail = latest.value.pending!;
      const count = next.status === 'live' ? (state ? 1 : 0) : tail.length;
      // A terminal transition retires any later accepted IDs without executing
      // them. Clients waiting on those keys must be able to see the final state.
      const update: StoredSession = {
        ...latest.value, state: next, claim: undefined,
        events: latest.value.events.concat(tail.slice(0, count).map(e => e.id)),
        pending: tail.slice(count),
      };
      try {
        if (update.pending?.length) checkInboxSize(update);
        if (await store.save(id, update, latest.etag)) break;
      } catch (error) {
        if (error instanceof StoreError && error.status === 413 && next.status !== 'failed') {
          next = liveState({ ...(state ?? { data: null }), status: 'failed' }, metadata);
          continue;
        }
        throw error;
      }
    }
  }
}

function resumeInbox(store: SessionStore, row: StoredSession, agent: HostedAgent | undefined,
  metadata: AgentVersion, dispatch: Dispatch) {
  if (!agent || agent.rid !== row.session.agentRid || !row.pending || (row.state && !row.pending.length)
      || (row.claim && row.claim.until > Date.now())) return;
  // A lost task is recovered on the next authorized session request. Storage
  // errors must leave the pending record intact, including its reserved key.
  dispatch(() => drainInbox(store, row, agent, metadata).catch(() => {}));
}

export async function serveAgentSession(
  route: Route, request: Request, url: URL, readBody: ReadBody, config: unknown,
  bucket: Parameters<typeof sealedR2>[0], key: unknown, ontology: { rid: string; apiName: string },
  reader: AgentReader, agents: Registry | undefined, chargeWrite: () => Promise<void>,
  dispatch: Dispatch = work => { void work(); },
): Promise<unknown> {
  requireStreamingQueryPreview(url, route.kind === 'getSessionState' ? stateQuery : previewOnly);
  const owner = JSON.stringify([ontology.rid, reader.subject, reader.clientId ?? null]);
  if (route.kind === 'create') {
    await chargeWrite();
    const body = await requestBody(request, readBody);
    const identifier = body.agent;
    if (!record(identifier) || identifier.type !== 'agentApiName' || typeof identifier.agentApiName !== 'string'
        || typeof identifier.ontology !== 'string' || typeof body.agentVersion !== 'string') throw invalid('agent');
    if (identifier.ontology !== ontology.apiName && identifier.ontology !== ontology.rid) {
      throw new StoreError(404, 'NOT_FOUND', 'OntologyNotFound', { apiName: identifier.ontology });
    }
    const agentVersion = body.agentVersion;
    const agentApiName = identifier.agentApiName;
    const metadata = permittedAgentVersion(config, ontology.rid, reader, agentApiName, agentVersion, 'CreateAgentSessionPermissionDenied');
    const agent = agents?.get(agentKey(ontology.rid, agentApiName, agentVersion));
    if (!agent) throw new StoreError(503, 'UNAVAILABLE', 'AgentExecutionUnavailable');
    const args = argumentsFor(body.arguments, metadata);
    const store = sessionStore(bucket, key);
    const session: Session = {
      id: crypto.randomUUID(), agentRid: agent.rid, agentVersion,
      agentApiNameIdentifier: { ontology: ontology.rid, agentApiName },
    };
    if (agent.execution === 'queued') {
      const row: StoredSession = { owner, session, arguments: args, state: null, events: [], pending: [] };
      if (!await store.save(session.id, row)) throw unavailable();
      resumeInbox(store, row, agent, metadata, dispatch);
      return session;
    }
    const state = await evaluateTransition(metadata, 'CreateAgentSessionFailed',
      () => agent.initialize(structuredClone(args)), { ontology: identifier.ontology, agentApiName, agentVersion });
    const saved = await store.save(session.id, { owner, session, arguments: args, state, events: [] });
    if (!saved) throw unavailable();
    return session;
  }

  const id = route.id;
  if (!sessionIdPattern.test(id)) throw notFound(id);
  const store = sessionStore(bucket, key);
  const load = async () => {
    const saved = await store.get(id);
    if (!saved || saved.value.owner !== owner || saved.value.session.id !== id) throw notFound(id);
    return saved;
  };
  let loaded = await load();
  const current = loaded.value;
  const { agentApiName } = current.session.agentApiNameIdentifier;
  const { agentVersion } = current.session;
  let metadata: AgentVersion;
  try {
    metadata = permittedAgentVersion(config, ontology.rid, reader, agentApiName, agentVersion,
      route.kind === 'sendEvent' ? 'SendEventPermissionDenied' : undefined);
  } catch (failure) {
    if (failure instanceof StoreError && failure.status === 404) throw notFound(id);
    if (failure instanceof StoreError && failure.errorName === 'SendEventPermissionDenied') {
      throw new StoreError(403, 'PERMISSION_DENIED', failure.errorName, { agentSessionId: id });
    }
    throw failure;
  }
  const agent = agents?.get(agentKey(ontology.rid, agentApiName, agentVersion));
  if (route.kind !== 'sendEvent') resumeInbox(store, current, agent, metadata, dispatch);
  if (route.kind === 'get') return current.session;
  if (route.kind === 'getSessionState') {
    if (readConsistencyKey(url.searchParams.get('consistencyKey')) > current.events.length) {
      return { type: 'behind' };
    }
    if (!current.state) return { type: 'notReady' };
    const { data, status, contextItems, contextItemOrder } = current.state;
    return {
      type: 'available', arguments: current.arguments, consistencyKey: consistencyKey(current.events.length),
      agentState: { data }, status: { type: status }, contextItems, contextItemOrder,
    };
  }

  await chargeWrite();
  const { event } = await requestBody(request, readBody);
  if (!record(event) || typeof event.id !== 'string' || !event.id || event.id.length > 512
      || typeof event.eventType !== 'string') throw invalid('event');
  const accepted = (index: number) => ({ result: { type: 'accepted', consistencyKey: consistencyKey(index + 1) } });
  const definition = metadata.eventDefinitions.find(def => def.eventType === event.eventType);

  // On a conditional write conflict, re-read the live session before responding.
  // Only a replayable transition may be re-evaluated. Recheck the ID and terminal
  // state on every fresh revision, including after the last write attempt.
  for (let attempt = 0; ; attempt++) {
    const { session, state, events } = loaded.value;
    if (session.agentRid !== current.session.agentRid || session.agentVersion !== agentVersion
        || session.agentApiNameIdentifier.agentApiName !== agentApiName
        || session.agentApiNameIdentifier.ontology !== ontology.rid) throw notFound(id);
    const { pending } = loaded.value;
    if (!state) {
      resumeInbox(store, loaded.value, agent, metadata, dispatch);
      return { result: { type: 'sessionNotReady' } };
    }
    const waiting = pending?.findIndex(item => item.id === event.id) ?? -1;
    if (waiting !== -1) {
      resumeInbox(store, loaded.value, agent, metadata, dispatch);
      return accepted(events.length + waiting);
    }
    const repeated = events.indexOf(event.id);
    if (repeated !== -1) return accepted(repeated);
    if (state.status !== 'live') throw new StoreError(409, 'CONFLICT', 'AgentSessionNotLive', { agentSessionId: id });
    if (!definition) throw invalid('event.eventType');
    if (!agent || agent.rid !== session.agentRid) throw new StoreError(503, 'UNAVAILABLE', 'AgentExecutionUnavailable');
    if (attempt >= 8) throw unavailable();

    const agentEvent: AgentEvent = { id: event.id, eventType: event.eventType };
    if (Object.hasOwn(event, 'payload')) agentEvent.payload = structuredClone(event.payload);
    else if (!record(definition.payloadType) || definition.payloadType.type !== 'nullable') throw invalid('event');
    if (pending) {
      const updated = { ...loaded.value, pending: [...pending, agentEvent] };
      checkInboxSize(updated);
      if (await store.save(id, updated, loaded.etag)) {
        resumeInbox(store, updated, agent, metadata, dispatch);
        return accepted(events.length + pending.length);
      }
      loaded = await load();
      continue;
    }
    const next = await evaluateTransition(metadata, 'SendEventFailed', () => agent.receive(state, agentEvent));
    if (await store.save(id, { ...loaded.value, state: next, events: [...events, event.id] }, loaded.etag)) {
      return accepted(events.length);
    }
    loaded = await load();
  }
}
