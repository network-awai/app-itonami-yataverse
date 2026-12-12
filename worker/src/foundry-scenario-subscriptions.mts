import { captureLinkMembership, diffLinkMembership } from '../../src/osdk/link-subscriptions.mts';
import { wireObject } from '../../src/osdk/object-wire.mts';
import { record, supportsObjectSet } from '../../src/osdk/object-set-validation.mts';
import { evaluateObjectSet, type EvalContext, type ObjectSetResult } from '../../src/osdk/query.mts';
import { isScenarioRid } from '../../src/osdk/scenario-wire.mts';
import { pkKey, StoreError } from '../../src/osdk/store.mts';
import { subscriptionKey, subscriptionSelection } from '../../src/osdk/subscription-wire.mts';
import type { OntologyModel } from '../../src/osdk/model.mts';

type Json = Record<string, any>;
type ReadView = <T>(rid: string, branch: string | undefined, read: (context: EvalContext) => T | Promise<T>) => Promise<T>;
type RevisionFeed = (rid: string) => Promise<WebSocket>;

interface Member {
  object: Json;
  locator: Json;
  signature: string;
}
interface Subscription {
  id: string;
  key: string;
  rid: string;
  refresh: () => Promise<Json[]>;
}

const MAX_REQUESTS = 16;
const MAX_MEMBERS = 10_000;
const MAX_FRAME_BYTES = 1024 * 1024;
const LINK_LIMITS = { maxMembers: MAX_MEMBERS, maxBytes: MAX_FRAME_BYTES };
const encoder = new TextEncoder();
const bad = (name: string) => new StoreError(400, 'INVALID_ARGUMENT', name);

function snapshot(model: OntologyModel, result: ObjectSetResult, properties: string[], includeRids: boolean) {
  if (result.hits.length > MAX_MEMBERS) throw bad('SUBSCRIPTION_MEMORY_LIMIT_EXCEEDED');
  const members = new Map<string, Member>();
  let bytes = 0;
  for (const { type, row } of result.hits) {
    const pk = model.objectTypes[type].primaryKey;
    const key = `${type}\0${pkKey(row[pk])}`;
    const object = wireObject(model, type, row, subscriptionSelection(model, type, properties, result.scope), !includeRids);
    const signature = subscriptionKey([row, object]);
    bytes += encoder.encode(signature).byteLength;
    if (bytes > MAX_FRAME_BYTES) throw bad('SUBSCRIPTION_MEMORY_LIMIT_EXCEEDED');
    const locator = { __apiName: type, __primaryKey: row[pk], [pk]: row[pk],
      ...(includeRids ? { __rid: object.__rid } : {}) };
    members.set(key, { object, locator, signature });
  }
  return members;
}

function diff(before: Map<string, Member>, after: Map<string, Member>) {
  const changes: Json[] = [];
  for (const [key, member] of before) {
    if (!after.has(key)) changes.push({ type: 'object', state: 'REMOVED', object: member.locator });
  }
  for (const [key, member] of after) {
    if (before.get(key)?.signature !== member.signature) {
      changes.push({ type: 'object', state: 'ADDED_OR_UPDATED', object: member.object });
    }
  }
  return changes;
}

export function serveScenarioSubscriptions({
  protocol, urlScope, urlBranch, mainScope, expiresAt, now, linkStream, readView, resolveObjectSet, connect, verifyActivity,
}: {
  protocol?: string; urlScope: string | null; urlBranch: string | null;
  mainScope: string;
  expiresAt: number; now: () => Date; linkStream: boolean; readView: ReadView;
  resolveObjectSet: (objectSet: Json) => Promise<Json>; connect: RevisionFeed;
  verifyActivity?: () => Promise<boolean>;
}): Response {
  const { 0: client, 1: socket } = new WebSocketPair();
  const feeds = new Map<string, WebSocket>();
  const refreshing = new Set<string>();
  let subscriptions: Subscription[] = [];
  let queue = Promise.resolve();
  let pendingRequests = 0;
  let closed = false;

  const expiry = setTimeout(() => close(1008, 'Access token expired'),
    Math.max(0, Math.min(expiresAt - now().getTime(), 2_147_483_647)));

  function disconnectFeed(rid: string, feed: WebSocket) {
    feeds.delete(rid);
    if (feed.readyState === 1) {
      try { feed.close(1000, 'Subscription released'); } catch { /* feed closed concurrently */ }
    }
  }

  function cleanup() {
    closed = true;
    clearTimeout(expiry);
    subscriptions = [];
    for (const [rid, feed] of feeds) disconnectFeed(rid, feed);
  }

  function close(code: number, reason: string) {
    cleanup();
    if (socket.readyState === 1) socket.close(code, reason);
  }

  function enqueue(work: () => Promise<void>) {
    queue = queue.then(async () => {
      if (closed) return;
      if (now().getTime() >= expiresAt) {
        close(1008, 'Access token expired');
        return;
      }
      if (verifyActivity && !await stillAuthorized()) return;
      await work();
    }).catch(() => close(1013, 'Subscription resynchronization required'));
  }

  async function stillAuthorized() {
    if (await verifyActivity!()) return true;
    close(1008, 'Access token revoked');
    return false;
  }

  async function send(message: Json) {
    if (verifyActivity && !await stillAuthorized()) return;
    if (closed || socket.readyState !== 1) return;
    if (now().getTime() >= expiresAt) {
      close(1008, 'Access token expired');
      return;
    }
    const output = JSON.stringify(message);
    if (encoder.encode(output).byteLength + (socket.bufferedAmount ?? 0) > MAX_FRAME_BYTES) {
      close(1013, 'Subscription resynchronization required');
      return;
    }
    socket.send(output);
  }

  function refreshSoon(rid: string) {
    if (closed || refreshing.has(rid)) return;
    refreshing.add(rid);
    enqueue(async () => {
      refreshing.delete(rid);
      for (const sub of subscriptions) {
        if (sub.rid !== rid || closed) continue;
        try {
          const updates = await sub.refresh();
          if (updates.length) await send({ type: linkStream ? 'updates' : 'objectSetChanged', id: sub.id, updates });
        } catch (failure) {
          if (!(failure instanceof StoreError)) throw failure;
          if (failure.errorName === 'SubscriptionViewChanged') {
            refreshSoon(rid);
            continue;
          }
          if (![403, 404, 451].includes(failure.status)) throw failure;
          subscriptions = subscriptions.filter(active => active !== sub);
          await send({ type: 'subscriptionClosed', id: sub.id, cause: { type: 'error', error: failure.errorName, args: [] } });
        }
      }
      const feed = feeds.get(rid);
      if (feed && !subscriptions.some(sub => sub.rid === rid)) disconnectFeed(rid, feed);
    });
  }

  async function ensureFeed(rid: string) {
    if (feeds.has(rid)) return;
    const feed = await connect(rid);
    if (closed) {
      feed.accept();
      feed.close(1000, 'Subscription released');
      throw bad('SubscriptionClosed');
    }
    feeds.set(rid, feed);
    const gone = () => {
      if (feeds.get(rid) === feed) close(1013, 'Revision feed closed');
    };
    feed.addEventListener('message', () => refreshSoon(rid));
    feed.addEventListener('close', gone);
    feed.addEventListener('error', gone);
    feed.accept();
    // Catch commits made in the gap between the initial snapshot and feed registration.
    refreshSoon(rid);
  }

  async function reconcile(message: Json) {
    const existing = Map.groupBy([...subscriptions].reverse(), sub => sub.key);
    const next: Subscription[] = [];
    const responses = [];
    for (const request of message.requests) {
      try {
        if (!record(request)) throw bad(linkStream ? 'InvalidLinkSubscription' : 'UnsupportedObjectSet');
        const scenarioRid = request.scenarioRid ?? urlScope;
        if ((Object.hasOwn(request, 'scenarioRid') && !isScenarioRid(request.scenarioRid))
            || (urlScope && scenarioRid !== urlScope)) {
          throw bad('InvalidScenarioSubscription');
        }
        const rid = scenarioRid ?? mainScope;
        const branch = request.branch ?? urlBranch ?? undefined;
        if (branch !== undefined && (typeof branch !== 'string' || !branch)) throw bad('InvalidScenarioSubscription');
        let key: string;
        let refresh: Subscription['refresh'];
        if (linkStream) {
          const capture = () => readView(rid, branch, context => captureLinkMembership(context, request, LINK_LIMITS));
          const initial = await capture();
          key = subscriptionKey([rid, branch, request.selectedObjects, [...new Set(request.linkTypes)].sort()]);
          refresh = watch(initial, capture, diffLinkMembership);
        } else {
          if (!supportsObjectSet(request.objectSet)) throw bad('UnsupportedObjectSet');
          const properties = request.propertySet ?? [];
          if (!Array.isArray(properties) || !properties.every(name => typeof name === 'string')) throw bad('InvalidPropertySet');
          if (request.referenceSet !== undefined && (!Array.isArray(request.referenceSet) || request.referenceSet.length)) {
            throw bad('UnsupportedReferenceSet');
          }
          const includeRids = request.objectLoadingResponseOptions?.shouldLoadObjectRids === true;
          key = subscriptionKey([rid, branch, request.objectSet, [...new Set(properties)].sort(), includeRids]);
          const capture = () => readView(rid, branch, async context => {
            const resolved = await resolveObjectSet(request.objectSet);
            const result = evaluateObjectSet(resolved, { ...context, allowDerivedProperties: false });
            return snapshot(context.store.model, result, properties, includeRids);
          });
          refresh = watch(await capture(), capture, diff);
        }
        const retained = existing.get(key)?.pop();
        if (retained) {
          next.push(retained);
          responses.push({ type: 'success', id: retained.id });
          continue;
        }
        await ensureFeed(rid);
        const id = crypto.randomUUID();
        next.push({ id, key, rid, refresh });
        responses.push({ type: 'success', id });
      } catch (failure) {
        const name = failure instanceof StoreError ? failure.errorName : 'SubscriptionUnavailable';
        responses.push({ type: 'error', errors: [{ error: name, args: [] }] });
      }
    }
    if (closed) return;
    const activeKeys = new Set(next.map(sub => sub.key));
    const activeRids = new Set(next.map(sub => sub.rid));
    const previous = subscriptions;
    subscriptions = next;
    for (const [rid, feed] of feeds) if (!activeRids.has(rid)) disconnectFeed(rid, feed);
    await send({ type: 'subscribeResponses', id: message.id, responses });
    for (const sub of previous) {
      if (!activeKeys.has(sub.key)) await send({ type: 'subscriptionClosed', id: sub.id, cause: { type: 'reason', reason: 'USER_CLOSED' } });
    }
  }

  socket.addEventListener('message', ({ data }) => {
    if (typeof data !== 'string' || encoder.encode(data).byteLength > 32 * 1024) {
      close(1009, 'Subscription request too large');
      return;
    }
    let value;
    try { value = JSON.parse(data); } catch { close(1007, 'Invalid JSON'); return; }
    if (!record(value) || typeof value.id !== 'string' || !Array.isArray(value.requests) || value.requests.length > MAX_REQUESTS) {
      close(1008, 'Invalid subscription request');
      return;
    }
    if (++pendingRequests > 8) { close(1013, 'Too many queued subscription requests'); return; }
    enqueue(async () => {
      try { await reconcile(value); } finally { pendingRequests--; }
    });
  });
  socket.addEventListener('close', cleanup);
  socket.addEventListener('error', cleanup);
  socket.accept();
  return new Response(null, {
    status: 101,
    headers: { 'cache-control': 'no-store', ...(protocol ? { 'sec-websocket-protocol': protocol } : {}) },
    webSocket: client,
  });
}

function watch<T>(initial: T, capture: () => Promise<T>, compare: (before: T, after: T) => Json[]) {
  let before = initial;
  return async () => {
    const after = await capture();
    const updates = compare(before, after);
    before = after;
    return updates;
  };
}
