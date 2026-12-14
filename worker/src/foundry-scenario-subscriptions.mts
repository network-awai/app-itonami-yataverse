import { captureLinkMembership, diffLinkMembership } from '../../src/osdk/link-subscriptions.mts';
import { record, supportsObjectSet } from '../../src/osdk/object-set-validation.mts';
import { evaluateObjectSet, type EvalContext } from '../../src/osdk/query.mts';
import { isScenarioRid } from '../../src/osdk/scenario-wire.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { type MembershipLimits, captureObjectMembership, diffObjectMembership, groupSubscriptions, subscriptionError, subscriptionFields, subscriptionFrames, subscriptionKey } from '../../src/osdk/subscription-wire.mts';
import type { PublishedSeries } from '../../src/osdk/time-series.mts';

type Json = Record<string, any>;
type ReadView = <T>(rid: string, branch: string | undefined, read: (
  context: EvalContext, catalog?: ReadonlyMap<string, PublishedSeries>,
) => T | Promise<T>) => Promise<T>;
type RevisionFeed = (rid: string) => Promise<WebSocket>;

type Membership =
  | { kind: 'links'; members: ReturnType<typeof captureLinkMembership> }
  | { kind: 'objects'; members: ReturnType<typeof captureObjectMembership> };

type Snapshot = Membership & { bytes: number };
type Registration = { baseline?: Snapshot; added: boolean };
type ReadResult = { snapshot: Snapshot; denyNew?: boolean } | { failure: unknown; retryAfterRelease?: boolean };

interface Watch {
  key: string;
  rid: string;
  branch?: string;
  expands: boolean;
  capture: (context: EvalContext, catalog: ReadonlyMap<string, PublishedSeries> | undefined, limits: MembershipLimits) => Promise<Membership>;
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

const scopeKey = (watch: Watch) => subscriptionKey([watch.rid, watch.branch]);
const MAX_VIEWS = 16;
const MAX_REPLIES_PER_BATCH = 32;
const MAX_REQUEST_BYTES = 32 * 1024;
const MAX_PENDING_BATCHES = 8;
const MAX_PENDING_REPLIES = 2 * MAX_REPLIES_PER_BATCH;
// Bound the number of independently addressed listeners by the number
// of single-listener releases we can queue. Keep the former evaluation
// ceiling for queries that can expand into more sets or link types.
const MAX_LISTENERS = MAX_PENDING_REPLIES;
const MAX_EXPANDING_WATCHES = 32;

// A valid object or link request takes more than 32 bytes. Bound the
// positional error array even for frames full of malformed tiny entries.
const MAX_REQUEST_ENTRIES = MAX_REQUEST_BYTES / 32;
const MAX_MEMBERS = 10_000;
const MAX_FRAME_BYTES = 1024 * 1024;
const SUBSCRIPTION_LIMITS = { maxMembers: MAX_MEMBERS, maxBytes: MAX_FRAME_BYTES };
const encoder = new TextEncoder();
const bad = (name: string) => new StoreError(400, 'INVALID_ARGUMENT', name);

// Single-source queries need no temporary-set reads or set expansion.
// The frame, per-capture and aggregate snapshot budgets apply to both.
function expands(request: Json, linkStream: boolean): boolean {
  if (linkStream) return !Array.isArray(request.linkTypes) || new Set(request.linkTypes).size > 1;
  const set = request.objectSet;
  return !(set?.type === 'base' || set?.type === 'static'
    || (set?.type === 'filter' && set.objectSet?.type === 'base'));
}

interface RegistrationBatch {
  requests: unknown[];
  replies: { id: string; count: number; keep?: number[] }[];
  removing: boolean;
  bytes: number;
  idBytes: number;
  positions: number;
}

// The SDK sends complete lists. Share a capture only within one scope
// and one direction. Re-adding a removed request must allocate a new ID.
function requestSequence(requests: unknown[]): string[] | undefined {
  const first = requests[0];
  if (!requests.length) return [];
  if (!record(first)) return;
  const keys: string[] = [];
  for (const request of requests) {
    if (!record(request) || request.branch !== first.branch || request.scenarioRid !== first.scenarioRid) return;
    try { keys.push(JSON.stringify(request)); } catch { return; }
  }
  return keys;
}

// A shrinking frame must be an ordered subsequence of its predecessor.
// Keep the positions in that predecessor, not a copy of each request.
function retainedPositions(previous: string[], current: string[]): number[] | undefined {
  if (previous.length > MAX_LISTENERS || current.length >= previous.length) return;
  const keep: number[] = [];
  let cursor = 0;
  for (const key of current) {
    while (cursor < previous.length && previous[cursor] !== key) cursor++;
    if (cursor === previous.length) return;
    keep.push(cursor++);
  }
  return keep;
}

// Equivalent requests have no client identity. Match each surviving
// occurrence to the earliest remaining ID of that watch, as for individual
// frames. [A, B, A] -> [B, A] keeps the first A, not the last one.
function selectRetained(positions: number[], keep: number[], slots: Subscription[]) {
  const byKey = groupSubscriptions(positions, i => slots[i]?.watch.key);
  return keep.map(index => {
    const position = positions[index];
    const key = slots[position]?.watch.key;
    return key === undefined ? position : byKey.get(key)!.shift()!;
  });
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
  let pendingBatches = 0;
  let pendingReplies = 0;
  let previousSequence: string[] | undefined = [];
  let mayShrink = true;
  let tail: RegistrationBatch | undefined;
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
    previousSequence = undefined;
    tail = undefined;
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

  // One authorized view per (scenario, branch) per pass. The callback
  // cannot publish any results until readView has checked the revision.
  async function readBatch(
    watches: Watch[], reserved: Subscription[], registration?: Map<Watch, Registration>, retries = 2,
  ): Promise<Map<Watch, ReadResult>> {
    const { rid, branch } = watches[0];
    const results = new Map<Watch, ReadResult>();
    // Preserve the previous aggregate ceiling of sixteen full snapshots.
    // Aliases share a charge only when they share the exact baseline.
    let bytesLeft = MAX_VIEWS * MAX_FRAME_BYTES;
    let membersLeft = MAX_VIEWS * MAX_MEMBERS;
    for (const snapshot of new Set(reserved.map(sub => sub.before))) {
      bytesLeft -= snapshot.bytes;
      membersLeft -= snapshot.members.size;
    }
    try {
      await readView(rid, branch, async (context, catalog) => {
        for (const watch of watches) {
          try {
            let bytes = 0;
            const membership = await watch.capture(context, catalog, {
              ...SUBSCRIPTION_LIMITS, onBytes: size => { bytes = size; },
            });
            const snapshot = { ...membership, bytes };
            // A refresh replaces all baselines in this scope. During
            // registration, only new listeners need a fresh baseline.
            const entry = registration?.get(watch);
            const baseline = entry?.baseline;
            if (baseline && (!entry.added || !changes(baseline, snapshot))) {
              results.set(watch, { snapshot: baseline });
              continue;
            }
            if (bytes > bytesLeft || snapshot.members.size > membersLeft) {
              if (!baseline) {
                results.set(watch, { failure: bad('SUBSCRIPTION_MEMORY_LIMIT_EXCEEDED'), retryAfterRelease: true });
                continue;
              }
              // A late alias may need a different baseline during a commit.
              // Refusing that extra allocation must not evict its peers.
              results.set(watch, { snapshot: baseline, denyNew: true });
              continue;
            }
            bytesLeft -= bytes;
            membersLeft -= snapshot.members.size;
            results.set(watch, { snapshot });
          } catch (failure) {
            results.set(watch, { failure });
          }
        }
      });
    } catch (failure) {
      // Refreshes are rescheduled by the feed. A registration has to
      // answer this request in order, using only a committed view.
      if (registration && failure instanceof StoreError && failure.errorName === 'SubscriptionViewChanged') {
        results.clear();
        if (closed) return results;
        if (!retries) throw failure; // enqueue closes with 1013 so the SDK can resynchronize.
        if (now().getTime() >= expiresAt) {
          close(1008, 'Access token expired');
          return results;
        }
        if (verifyActivity && !await stillAuthorized()) return results;
        return readBatch(watches, reserved, registration, retries - 1);
      }
      for (const watch of watches) results.set(watch, { failure });
    }
    return results;
  }

  function refreshSoon(rid: string) {
    // Never move an acknowledgement across a revision notification.
    tail = undefined;
    if (closed || refreshing.has(rid)) return;
    refreshing.add(rid);
    enqueue(async () => {
      refreshing.delete(rid);
      const listeners = groupSubscriptions(subscriptions.filter(sub => sub.watch.rid === rid), sub => sub.watch);
      for (const [scope, watches] of groupSubscriptions(listeners.keys(), scopeKey)) {
        if (closed) return;
        const reserved = subscriptions.filter(sub => scopeKey(sub.watch) !== scope);
        for (const [watch, result] of await readBatch(watches, reserved)) {
          const peers = listeners.get(watch)!;
          if ('failure' in result) {
            const { failure } = result;
            if (!(failure instanceof StoreError)) throw failure;
            if (failure.errorName === 'SubscriptionViewChanged') {
              refreshSoon(rid);
              continue;
            }
            if (![403, 404, 451].includes(failure.status) && failure.errorName !== 'SUBSCRIPTION_MEMORY_LIMIT_EXCEEDED') throw failure;
            subscriptions = subscriptions.filter(active => active.watch !== watch);
            for (const sub of peers) {
              await send({ type: 'subscriptionClosed', id: sub.id, cause: { type: 'error', error: failure.errorName, args: [] } });
            }
            continue;
          }
          for (const [before, group] of groupSubscriptions(peers, sub => sub.before)) {
            const change = changes(before, result.snapshot);
            for (const sub of group) {
              sub.before = result.snapshot;
              if (change) await send({ ...change, id: sub.id });
            }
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
      return { rid, branch, key, expands: expands(request, linkStream), capture: async (context, _catalog, limits) => ({
        kind: 'links', members: captureLinkMembership(context, request, limits),
      }) };
    }
    if (!supportsObjectSet(request.objectSet)) throw bad('UnsupportedObjectSet');
    const fields = subscriptionFields(request);
    const key = subscriptionKey([rid, branch, request.objectSet, fields]);
    return { rid, branch, key, expands: expands(request, linkStream), capture: async (context, catalog, limits) => {
      const resolved = await resolveObjectSet(request.objectSet);
      const result = evaluateObjectSet(resolved, { ...context, forSubscription: true });
      return { kind: 'objects', members: captureObjectMembership(context.store.model, result, fields, catalog, limits) };
    } };
  }

  type Pending = Pick<RegistrationBatch, 'requests' | 'replies'>;
  async function reconcile(batch: Pending): Promise<Pending | undefined> {
    // The SDK replaces the full request list on each change. Preserve
    // positional responses and distinct IDs, even for equivalent requests.
    const existing = groupSubscriptions(subscriptions, sub => sub.watch.key);
    const groups = new Map<string, { watch: Watch; indexes: number[] }>();
    const additions: { index: number; watch: Watch }[] = [];
    const expanding = new Set<string>();
    let remaining = MAX_LISTENERS;
    const responses: Json[] = [];
    const slots: Subscription[] = [];
    const retryAfterRelease = new Set<number>();
    for (const [index, request] of batch.requests.entries()) {
      try {
        const watch = prepare(request);
        const group = groups.get(watch.key);
        // Match each previous listener at most once. Extra occurrences of
        // an existing key compete with other additions in wire order.
        if ((group?.indexes.length ?? 0) < (existing.get(watch.key)?.length ?? 0)) {
          remaining--;
          if (watch.expands) expanding.add(watch.key);
        } else additions.push({ index, watch });
        if (group) group.indexes.push(index);
        else groups.set(watch.key, { watch, indexes: [index] });
      } catch (failure) {
        responses[index] = subscriptionError(failure instanceof StoreError ? failure.errorName : 'SubscriptionUnavailable');
      }
    }

    // Reject only excess positions, before resolving references, reading
    // views or opening feeds. Previously admitted IDs survive a prepend.
    let rejected = false;
    for (const { index, watch } of additions) {
      if (!remaining || (watch.expands && expanding.size >= MAX_EXPANDING_WATCHES && !expanding.has(watch.key))) {
        responses[index] = subscriptionError('SUBSCRIPTION_MEMORY_LIMIT_EXCEEDED');
        rejected = true;
        continue;
      }
      if (watch.expands) expanding.add(watch.key);
      remaining--;
    }
    if (rejected) {
      for (const [key, group] of groups) {
        group.indexes = group.indexes.filter(index => !responses[index]);
        if (!group.indexes.length) groups.delete(key);
      }
    }

    const reserved: Subscription[] = [];
    const registration = new Map<Watch, Registration>();
    const activeScopes = new Set<string>();
    for (const { watch, indexes } of groups.values()) {
      const retained = existing.get(watch.key) ?? [];
      if (retained.length) {
        activeScopes.add(scopeKey(watch));
        reserved.push(...retained.slice(0, indexes.length));
      }
      registration.set(watch, { baseline: retained[0]?.before, added: indexes.length > retained.length });
    }
    // Reserve retained scopes first, even when the SDK prepends new requests.
    const watches = Array.from(groups.values(), group => group.watch);
    for (const [scope, scoped] of groupSubscriptions(watches, scopeKey)) {
      if (closed) return;
      if (!activeScopes.has(scope) && activeScopes.size >= MAX_VIEWS) {
        for (const watch of scoped) {
          for (const index of groups.get(watch.key)!.indexes) responses[index] = subscriptionError('SUBSCRIPTION_MEMORY_LIMIT_EXCEEDED');
        }
        continue;
      }
      activeScopes.add(scope);
      for (const [watch, result] of await readBatch(scoped, reserved, registration)) {
        const { indexes } = groups.get(watch.key)!;
        const retained = existing.get(watch.key) ?? [];
        try {
          if ('failure' in result) {
            if (result.retryAfterRelease) for (const index of indexes) retryAfterRelease.add(index);
            throw result.failure;
          }
          await ensureFeed(watch.rid);
          for (const [position, index] of indexes.entries()) {
            if (!retained[position] && result.denyNew) {
              retryAfterRelease.add(index);
              responses[index] = subscriptionError('SUBSCRIPTION_MEMORY_LIMIT_EXCEEDED');
              continue;
            }
            const id = retained[position]?.id ?? crypto.randomUUID();
            slots[index] = { id, watch, before: retained[position]?.before ?? result.snapshot };
            if (!retained[position]) reserved.push(slots[index]);
            responses[index] = { type: 'success', id };
          }
        } catch (failure) {
          const error = failure instanceof StoreError ? failure : 'SubscriptionUnavailable';
          for (const index of indexes) {
            responses[index] = subscriptionError(error, linkStream ? undefined : batch.requests[index]);
          }
        }
      }
    }
    let positions: number[] = [];
    for (const [offset, { id, count, keep }] of batch.replies.entries()) {
      if (closed) return;
      positions = keep ? selectRetained(positions, keep, slots) : Array.from({ length: count }, (_, i) => i);
      // A smaller list can free snapshot bytes or members. A cached refusal
      // for a surviving request would disagree with processing it separately.
      // Restart at this reply only, keeping later offsets relative to it.
      if (keep && positions.some(i => retryAfterRelease.has(i))) {
        return {
          requests: positions.map(i => batch.requests[i]),
          replies: [{ id, count }, ...batch.replies.slice(offset + 1)],
        };
      }
      const previous = subscriptions;
      subscriptions = positions.map(i => slots[i]).filter(Boolean);
      const activeKeys = new Set(subscriptions.map(sub => sub.watch.key));
      await send({ type: 'subscribeResponses', id, responses: positions.map(i => responses[i]) });
      for (const sub of previous) {
        if (closed) return;
        if (!activeKeys.has(sub.watch.key)) await send({ type: 'subscriptionClosed', id: sub.id, cause: { type: 'reason', reason: 'USER_CLOSED' } });
      }
    }
    const activeRids = new Set(subscriptions.map(sub => sub.watch.rid));
    for (const [rid, feed] of feeds) if (!activeRids.has(rid)) disconnectFeed(rid, feed);
  }

  socket.addEventListener('message', ({ data }) => {
    if (closed) return;
    const bytes = typeof data === 'string' ? encoder.encode(data).byteLength : Infinity;
    if (typeof data !== 'string' || bytes > MAX_REQUEST_BYTES) {
      close(1009, 'Subscription request too large');
      return;
    }
    let value;
    try { value = JSON.parse(data); } catch { close(1007, 'Invalid JSON'); return; }
    if (!record(value) || typeof value.id !== 'string' || !Array.isArray(value.requests) || value.requests.length > MAX_REQUEST_ENTRIES) {
      close(1008, 'Invalid subscription request');
      return;
    }
    if (pendingReplies >= MAX_PENDING_REPLIES) { close(1013, 'Too many queued subscription requests'); return; }
    const { id, requests } = value;
    const sequence = requestSequence(requests);
    const extendsPrevious = sequence && previousSequence?.every((key, index) => sequence[index] === key);
    const keep = mayShrink && sequence && previousSequence ? retainedPositions(previousSequence, sequence) : undefined;
    // Dropping a watch may make a previously rejected query eligible.
    // Re-evaluate the smaller list instead of replaying a capacity error.
    mayShrink = requests.length <= MAX_EXPANDING_WATCHES || (!!sequence &&
      new Set(sequence.filter((_, i) => expands(requests[i], linkStream))).size <= MAX_EXPANDING_WATCHES);
    previousSequence = sequence;
    const reply = { id, count: requests.length };
    const idBytes = encoder.encode(JSON.stringify(id)).byteLength;
    pendingReplies++;
    // Keep the largest list and the other acknowledgement IDs. A removal
    // switches direction and starts a separate batch, as does re-addition.
    // A running read, a reorder or a revision notification ends sharing.
    if (tail && (tail.removing ? keep : extendsPrevious)
        && tail.positions + reply.count <= MAX_REQUEST_ENTRIES && tail.replies.length < MAX_REPLIES_PER_BATCH) {
      const combined = tail.removing ? tail.bytes + idBytes : tail.idBytes + bytes;
      if (combined <= MAX_REQUEST_BYTES) {
        if (!tail.removing) tail.requests = requests;
        tail.replies.push({ ...reply, keep });
        tail.bytes = combined;
        tail.idBytes += idBytes;
        tail.positions += reply.count;
        return;
      }
    }
    if (++pendingBatches > MAX_PENDING_BATCHES) { close(1013, 'Too many queued subscription requests'); return; }
    const batch: RegistrationBatch = { requests, replies: [reply], removing: !!keep, bytes, idBytes, positions: reply.count };
    tail = (extendsPrevious || keep) && requests.length ? batch : undefined;
    enqueue(async () => {
      if (tail === batch) tail = undefined;
      try {
        let pending: Pending | undefined = batch;
        while (pending && !closed) pending = await reconcile(pending);
      } finally {
        pendingBatches--;
        pendingReplies -= batch.replies.length;
      }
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
