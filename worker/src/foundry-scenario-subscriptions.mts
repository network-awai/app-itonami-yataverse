import { captureLinkMembership, diffLinkMembership } from '../../src/osdk/link-subscriptions.mts';
import { record, supportsObjectSet } from '../../src/osdk/object-set-validation.mts';
import { evaluateObjectSet, type EvalContext } from '../../src/osdk/query.mts';
import { isScenarioRid } from '../../src/osdk/scenario-wire.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { captureObjectMembership, diffObjectMembership, groupSubscriptions, subscriptionError, subscriptionFields, subscriptionFrames, subscriptionKey } from '../../src/osdk/subscription-wire.mts';
import type { PublishedSeries } from '../../src/osdk/time-series.mts';

type Json = Record<string, any>;
type ReadView = <T>(rid: string, branch: string | undefined, read: (
  context: EvalContext, catalog?: ReadonlyMap<string, PublishedSeries>,
) => T | Promise<T>) => Promise<T>;
type RevisionFeed = (rid: string) => Promise<WebSocket>;

type Snapshot =
  | { kind: 'links'; members: ReturnType<typeof captureLinkMembership> }
  | { kind: 'objects'; members: ReturnType<typeof captureObjectMembership> };

interface Watch {
  key: string;
  rid: string;
  capture: () => Promise<Snapshot>;
}

interface Subscription {
  id: string;
  watch: Watch;
  before: Snapshot;
}

function changes(before: Snapshot, after: Snapshot): Json | undefined {
  if (before.kind === 'objects' && after.kind === 'objects') return diffObjectMembership(before.members, after.members);
  if (before.kind === 'links' && after.kind === 'links') {
    const updates = diffLinkMembership(before.members, after.members);
    return updates.length ? { type: 'updates', updates } : undefined;
  }
  throw new Error('Subscription stream changed');
}

const MAX_WATCHES = 16;
const MAX_REQUESTS = 32;
const MAX_MEMBERS = 10_000;
const MAX_FRAME_BYTES = 1024 * 1024;
const SUBSCRIPTION_LIMITS = { maxMembers: MAX_MEMBERS, maxBytes: MAX_FRAME_BYTES };
const encoder = new TextEncoder();
const bad = (name: string) => new StoreError(400, 'INVALID_ARGUMENT', name);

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
    const frames = subscriptionFrames(message, MAX_FRAME_BYTES, socket.bufferedAmount ?? 0);
    if (frames === undefined) {
      close(1013, 'Subscription resynchronization required');
      return;
    }
    for (const frame of frames) socket.send(frame);
  }

  function refreshSoon(rid: string) {
    if (closed || refreshing.has(rid)) return;
    refreshing.add(rid);
    enqueue(async () => {
      refreshing.delete(rid);
      for (const [watch, listeners] of groupSubscriptions(subscriptions, sub => sub.watch)) {
        if (watch.rid !== rid || closed) continue;
        try {
          const after = await watch.capture();
          // Listeners joining during a commit can have a newer baseline.
          // Diff once per baseline, then converge on the same snapshot.
          for (const [before, peers] of groupSubscriptions(listeners, sub => sub.before)) {
            const change = changes(before, after);
            for (const sub of peers) {
              sub.before = after;
              if (change) await send({ ...change, id: sub.id });
            }
          }
        } catch (failure) {
          if (!(failure instanceof StoreError)) throw failure;
          if (failure.errorName === 'SubscriptionViewChanged') {
            refreshSoon(rid);
            continue;
          }
          if (![403, 404, 451].includes(failure.status)) throw failure;
          subscriptions = subscriptions.filter(active => active.watch !== watch);
          for (const sub of listeners) {
            await send({ type: 'subscriptionClosed', id: sub.id, cause: { type: 'error', error: failure.errorName, args: [] } });
          }
        }
      }
      const feed = feeds.get(rid);
      if (feed && !subscriptions.some(sub => sub.watch.rid === rid)) disconnectFeed(rid, feed);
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

  function prepare(request: unknown): Watch {
    if (!record(request)) throw bad(linkStream ? 'InvalidLinkSubscription' : 'UnsupportedObjectSet');
    const scenarioRid = request.scenarioRid ?? urlScope;
    if ((Object.hasOwn(request, 'scenarioRid') && !isScenarioRid(request.scenarioRid))
        || (urlScope && scenarioRid !== urlScope)) {
      throw bad('InvalidScenarioSubscription');
    }
    const rid = scenarioRid ?? mainScope;
    const branch = Object.hasOwn(request, 'branch') ? request.branch : urlBranch ?? undefined;
    if ((branch !== undefined && (typeof branch !== 'string' || !branch))
        || (urlBranch !== null && branch !== urlBranch)) throw bad('InvalidScenarioSubscription');
    if (linkStream) {
      if (!Array.isArray(request.linkTypes) || request.linkTypes.some(name => typeof name !== 'string')) {
        throw bad('InvalidLinkSubscription');
      }
      const key = subscriptionKey([rid, branch, request.selectedObjects, [...new Set(request.linkTypes)].sort()]);
      const capture = () => readView(rid, branch, context => captureLinkMembership(context, request, SUBSCRIPTION_LIMITS));
      return { rid, key, capture: async () => ({ kind: 'links', members: await capture() }) };
    }
    if (!supportsObjectSet(request.objectSet)) throw bad('UnsupportedObjectSet');
    const fields = subscriptionFields(request);
    const key = subscriptionKey([rid, branch, request.objectSet, fields]);
    const capture = () => readView(rid, branch, async (context, catalog) => {
      const resolved = await resolveObjectSet(request.objectSet);
      const result = evaluateObjectSet(resolved, { ...context, allowDerivedProperties: false });
      return captureObjectMembership(context.store.model, result, fields, catalog, SUBSCRIPTION_LIMITS);
    });
    return { rid, key, capture: async () => ({ kind: 'objects', members: await capture() }) };
  }

  async function reconcile(message: Json) {
    // The SDK replaces the full request list on each change. Preserve
    // positional responses and distinct IDs, even for equivalent requests.
    const groups = new Map<string, { watch: Watch; indexes: number[] }>();
    const responses: Json[] = [];
    const slots: Subscription[] = [];
    for (const [index, request] of message.requests.entries()) {
      try {
        const watch = prepare(request);
        const group = groups.get(watch.key);
        if (group) group.indexes.push(index);
        else groups.set(watch.key, { watch, indexes: [index] });
      } catch (failure) {
        responses[index] = subscriptionError(failure instanceof StoreError ? failure.errorName : 'SubscriptionUnavailable');
      }
    }

    // Reserve existing watches first, regardless of request order. A
    // failed read still consumes one slot in this reconciliation.
    const existing = groupSubscriptions(subscriptions, sub => sub.watch.key);
    let available = MAX_WATCHES;
    for (const key of groups.keys()) if (existing.has(key)) available--;
    for (const { watch, indexes } of groups.values()) {
      const retained = existing.get(watch.key) ?? [];
      try {
        if (!retained.length) {
          if (!available) throw bad('SUBSCRIPTION_MEMORY_LIMIT_EXCEEDED');
          available--;
        }
        // Always reauthorize. Retained listeners still need changes since
        // their previous delivery, while new listeners start at this read.
        let initial = await watch.capture();
        await ensureFeed(watch.rid);
        const baseline = retained[0]?.before;
        if (indexes.length > retained.length && baseline && !changes(baseline, initial)) initial = baseline;
        for (const [position, index] of indexes.entries()) {
          const id = retained[position]?.id ?? crypto.randomUUID();
          slots[index] = { id, watch, before: retained[position]?.before ?? initial };
          responses[index] = { type: 'success', id };
        }
      } catch (failure) {
        const name = failure instanceof StoreError ? failure.errorName : 'SubscriptionUnavailable';
        for (const index of indexes) responses[index] = subscriptionError(name);
      }
    }
    const next = slots.filter(Boolean);
    if (closed) return;
    const activeKeys = new Set(next.map(sub => sub.watch.key));
    const activeRids = new Set(next.map(sub => sub.watch.rid));
    const previous = subscriptions;
    subscriptions = next;
    for (const [rid, feed] of feeds) if (!activeRids.has(rid)) disconnectFeed(rid, feed);
    await send({ type: 'subscribeResponses', id: message.id, responses });
    for (const sub of previous) {
      if (!activeKeys.has(sub.watch.key)) await send({ type: 'subscriptionClosed', id: sub.id, cause: { type: 'reason', reason: 'USER_CLOSED' } });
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
