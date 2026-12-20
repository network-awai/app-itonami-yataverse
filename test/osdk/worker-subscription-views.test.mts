import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setImmediate as drain } from 'node:timers/promises';
import { OntologyStore, StoreError } from '../../src/osdk/store.mts';
import { serveScenarioSubscriptions } from '../../worker/src/foundry-scenario-subscriptions.mts';
import { deleteProbe } from './load.mts';

class Endpoint extends EventTarget {
  readyState = 1;
  messages: Record<string, any>[] = [];
  accept() {}
  closeCode?: number;
  close(code?: number) { this.closeCode = code; this.readyState = 3; this.dispatchEvent(new Event('close')); }
  send(frame: string) { this.messages.push(JSON.parse(frame)); }
  async signal(message = {}) {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }));
    await drain();
  }
}

// Exercise the Worker's real queue, captures and diffing with a controlled
// revision race. Only the socket transport and backing view are synthetic.
function fixture(t: TestContext, linkStream = false, verifyActivity?: () => Promise<boolean>, model = deleteProbe()) {
  const socket = new Endpoint();
  const feeds = new Map<string, Endpoint>();
  const reads: string[] = [];
  const resolved: unknown[] = [];
  const store = new OntologyStore(model);
  const original = globalThis.Response;
  Object.assign(globalThis, { Response: class {}, WebSocketPair: class { 0 = {}; 1 = socket; } });
  t.after(() => {
    socket.close();
    globalThis.Response = original;
    Reflect.deleteProperty(globalThis, 'WebSocketPair');
  });
  const populate = (label?: string) => store.replaceAll({
    ProbeParent: [{ parentId: 'p' }],
    ProbeItem: label ? [{ itemId: 'item', parentId: 'p', weight: 1, label }] : [],
  });
  populate();
  const race = { once: false, always: false, denied: false };
  serveScenarioSubscriptions({
    urlScope: null, urlBranch: null, mainScope: 'main', linkStream, verifyActivity,
    expiresAt: Date.now() + 60_000, now: () => new Date(), resolveObjectSet: async set => { resolved.push(set); return set; },
    connect: async rid => {
      const feed = new Endpoint();
      feeds.set(rid, feed);
      return feed as unknown as WebSocket;
    },
    readView: async (rid, branch, read) => {
      reads.push([rid, branch].join('/'));
      const result = await read({ store, temporary: new Map() });
      if (race.denied) throw new StoreError(403, 'PERMISSION_DENIED', 'SnapshotPermissionDenied');
      if (race.once || race.always) {
        race.once = false;
        populate('current');
        throw new StoreError(409, 'CONFLICT', 'SubscriptionViewChanged');
      }
      return result;
    },
  });
  async function subscribe(requests: unknown[]) {
    await socket.signal({ id: 'register', requests });
    return socket.messages.shift()!.responses as Record<string, any>[];
  }
  return { subscribe, socket, feeds, reads, resolved, race, populate };
}

const objects = (i: number) => ({
  objectSet: { type: 'filter', objectSet: { type: 'base', objectType: 'ProbeItem' },
    where: { type: 'not', value: { type: 'eq', field: 'itemId', value: String(i) } } }, propertySet: ['label'],
});
const capacity = { type: 'error', errors: [{ error: 'SUBSCRIPTION_MEMORY_LIMIT_EXCEEDED', args: [] }] };

test('a stale batch retries without advancing any baseline or sending the discarded view', async t => {
  const { subscribe, socket, feeds, reads, race, populate } = fixture(t);
  const results = await subscribe(Array.from({ length: 17 }, (_, i) => objects(i)));
  assert.deepEqual(reads, ['main/', 'main/']);
  populate('discarded');
  race.once = true;
  await feeds.get('main')!.signal();
  assert.equal(reads.length, 4);
  assert.deepEqual(socket.messages.map(m => m.id), results.map(r => r.id));
  assert.equal(socket.messages.length, 17);
  for (const change of socket.messages) assert.equal(change.updates[0].object.label, 'current');
});

test('link view sharing is bounded and isolated by scenario and branch, including invalid peers', async t => {
  const { subscribe, feeds, reads } = fixture(t, true);
  const scenarioRid = 'ri.actions..scenario.' + crypto.randomUUID();
  const link = { selectedObjects: [{ objectType: 'ProbeParent', primaryKey: { parentId: 'p' } }], linkTypes: ['items'] };
  const branches = Array.from({ length: 15 }, (_, i) => ({ ...link, branch: String(i) }));
  const requests = [...branches, { ...link, branch: '0', scenarioRid }];
  const results = await subscribe([...requests, { ...branches[0], linkTypes: ['absent'] }]);
  assert.ok(results.slice(0, 16).every(r => r.type === 'success'));
  assert.equal(results[16].errors[0].error, 'LinkTypeNotFound');
  assert.equal(reads.length, 32);
  reads.length = 0;
  await feeds.get(scenarioRid)!.signal();
  assert.deepEqual(reads, [scenarioRid + '/0']);
  assert.deepEqual(await subscribe([{ ...link, branch: 'extra' }, ...requests]), [capacity, ...results.slice(0, 16)]);
  assert.ok(!reads.includes('main/extra'));
});

test('aggregate byte budget counts shared baselines once and isolates oversized changes', async t => {
  const { subscribe, socket, feeds, populate } = fixture(t);
  populate('x'.repeat(340_000));
  const requests = Array.from({ length: 16 }, (_, i) => objects(i));
  const small = { objectSet: { type: 'base', objectType: 'ProbeParent' } };
  const first = await subscribe([...requests, requests[0], objects(16), small]);
  assert.ok(first.slice(0, 17).every(r => r.type === 'success'));
  assert.deepEqual(first[17], capacity);
  assert.equal(first[18].type, 'success');
  populate('y'.repeat(340_000));
  assert.deepEqual(await subscribe([...requests, requests[0], requests[0], small]), [...first.slice(0, 17), capacity, first[18]]);
  populate('z'.repeat(360_000));
  await feeds.get('main')!.signal();
  assert.deepEqual(socket.messages.map(m => m.id).sort(), first.slice(0, 17).map(r => r.id).sort());
  for (const msg of socket.messages.splice(0)) {
    assert.equal(msg.type, 'subscriptionClosed');
    assert.equal(msg.cause.error, 'SUBSCRIPTION_MEMORY_LIMIT_EXCEEDED');
  }
  assert.deepEqual(await subscribe([small]), [first[18]]);
});

for (const lateAlias of [false, true]) {
  const kind = lateAlias ? 'a late alias' : 'a distinct watch';
  test(`a shrinking burst rechecks snapshot capacity for ${kind} after a release`, async t => {
    const { subscribe, socket, populate, reads } = fixture(t);
    populate('x'.repeat(340_000));
    const full = Array.from({ length: 16 }, (_, i) => objects(i));
    const small = { objectSet: { type: 'base', objectType: 'ProbeParent' } };
    const initial = await subscribe([...full, small]);
    assert.ok(initial.every(r => r.type === 'success'));
    // A listener joining after the edit needs a separate baseline until the next revision.
    if (lateAlias) populate('y'.repeat(340_000));
    const requests = [...full, lateAlias ? full[3] : objects(16)];
    const denied = [...initial.slice(0, 16), capacity];
    assert.deepEqual(await subscribe([...requests, small]), [...denied, initial[16]]);
    reads.length = 0;
    await Promise.all([
      socket.signal({ id: 'drop-small', requests }),
      socket.signal({ id: 'drop-large', requests: requests.slice(1) }),
      socket.signal({ id: 'drop-next', requests: requests.slice(2) }),
    ]);
    assert.deepEqual(reads, ['main/', 'main/']);
    const replies = socket.messages.filter(m => m.type === 'subscribeResponses');
    assert.deepEqual(replies[0], { type: 'subscribeResponses', id: 'drop-small', responses: denied });
    const accepted = replies[1].responses;
    assert.deepEqual(accepted.slice(0, 15), initial.slice(1, 16));
    assert.equal(accepted[15].type, 'success');
    assert.equal(new Set(accepted.map((r: any) => r.id)).size, 16);
    assert.deepEqual(replies[2].responses, accepted.slice(1));
    assert.deepEqual(socket.messages.map(m => m.id), [
      'drop-small', initial[16].id, 'drop-large', initial[0].id, 'drop-next', initial[1].id,
    ]);
    socket.messages.length = 0;
    assert.deepEqual(await subscribe(requests.slice(2)), accepted.slice(1));
  });
}

test('overflow reserves retained occurrences before additions, without resolving rejected queries', async t => {
  const { subscribe, socket, feeds, reads, resolved, populate } = fixture(t);
  const same = objects(1);
  const copies = Array(63).fill(same);
  const first = await subscribe([...copies, objects(2), same, objects(3)]);
  assert.equal(new Set(first.slice(0, 64).map(r => r.id)).size, 64);
  assert.deepEqual(first.slice(64), [capacity, capacity]);
  assert.equal(resolved.length, 4); // Two watches, initial capture plus catch-up.
  reads.length = resolved.length = 0;
  const other = { ...objects(4), scenarioRid: 'ri.actions..scenario.' + crypto.randomUUID() };
  const excess = { objectSet: { type: 'reference', reference: 'unused' } };
  const kept = [first[63], ...first.slice(0, 63)];
  const next = await subscribe([other, objects(2), ...copies, excess, same]);
  assert.deepEqual(next, [capacity, ...kept, capacity, capacity]);
  assert.deepEqual(reads, ['main/']);
  assert.deepEqual([...feeds.keys()], ['main']);
  assert.deepEqual(resolved, [objects(2).objectSet, same.objectSet]);
  populate('after overflow');
  await feeds.get('main')!.signal();
  assert.deepEqual(socket.messages.map(m => m.id).sort(), kept.map(r => r.id).sort());
  assert.ok(socket.messages.every(m => m.updates[0].object.label === 'after overflow'));
});

test('invalid entries do not consume slots and tiny malformed lists remain bounded', async t => {
  const { subscribe, socket, reads } = fixture(t);
  const invalid = { type: 'error', errors: [{ error: 'UnsupportedObjectSet', args: [] }] };
  const results = await subscribe([null, ...Array(64).fill(objects(0)), null, objects(1)]);
  assert.deepEqual(results[0], invalid);
  assert.ok(results.slice(1, 65).every(r => r.type === 'success'));
  assert.deepEqual(results.slice(65), [invalid, capacity]);
  reads.length = 0;
  await socket.signal({ id: 'malformed', requests: Array(1025).fill(0) });
  assert.equal(socket.closeCode, 1008);
  assert.deepEqual(reads, []);
  assert.deepEqual(socket.messages, []);
});

test('unstarted prefixes share one view with ordered, individually addressed replies', async t => {
  const { subscribe, socket, reads, resolved } = fixture(t);
  const requests = Array.from({ length: 32 }, (_, i) => objects(i));
  const [first] = await subscribe(requests.slice(0, 1));
  reads.length = resolved.length = 0;
  await Promise.all(requests.map((_, i) => socket.signal({ id: String(i), requests: requests.slice(0, i + 1) })));
  assert.deepEqual(reads, ['main/']);
  assert.equal(resolved.length, 32);
  assert.equal(socket.messages.length, 32);
  const final = socket.messages.at(-1)!.responses;
  assert.deepEqual(final[0], first);
  for (const [i, message] of socket.messages.entries()) {
    assert.deepEqual(message, { type: 'subscribeResponses', id: String(i), responses: final.slice(0, i + 1) });
  }
});

test('removal, re-addition and feed changes break queued prefix sharing', async t => {
  const { subscribe, socket, feeds, populate } = fixture(t);
  const requests = [objects(1), objects(2)];
  const [first, second] = await subscribe(requests);
  await Promise.all([
    socket.signal({ id: 'remove', requests: [requests[0]] }),
    socket.signal({ id: 'add', requests }),
  ]);
  const [remove, closed, add] = socket.messages.splice(0);
  assert.deepEqual(remove, { type: 'subscribeResponses', id: 'remove', responses: [first] });
  assert.deepEqual(closed, { type: 'subscriptionClosed', id: second.id, cause: { type: 'reason', reason: 'USER_CLOSED' } });
  assert.equal(add.id, 'add');
  assert.notEqual(add.responses[1].id, second.id);
  populate('changed');
  await Promise.all([
    socket.signal({ id: 'before', requests }),
    feeds.get('main')!.signal(),
    socket.signal({ id: 'after', requests: [...requests, objects(3)] }),
  ]);
  assert.deepEqual(socket.messages.map(m => m.id), ['before', first.id, add.responses[1].id, 'after']);
  assert.deepEqual(socket.messages[3].responses.slice(0, 2), add.responses);
});

test('revocation between burst acknowledgements stops delivery and releases the feed', async t => {
  const f = fixture(t, false, async () => f.socket.messages.length === 0);
  await Promise.all(['one', 'two', 'three'].map(id => f.socket.signal({ id, requests: [objects(1)] })));
  assert.deepEqual(f.socket.messages.map(m => m.id), ['one']);
  assert.equal(f.socket.closeCode, 1008);
  assert.equal(f.feeds.get('main')!.readyState, 3);
});

test('unrelated lists, large request IDs and excessive repeated replies still have bounded queues', async t => {
  for (const [label, count] of [['unrelated', 9], ['large', 9], ['repeated', 65]] as const) {
    await t.test(label, async t => {
      const { socket, reads } = fixture(t);
      await Promise.all(Array.from({ length: count }, (_, i) => socket.signal({
        id: (label === 'large' ? 'x'.repeat(17_000) : '') + i, requests: [objects(label === 'unrelated' ? i : 0)],
      })));
      assert.equal(socket.closeCode, 1013);
      assert.deepEqual(reads, []);
      assert.deepEqual(socket.messages, []);
    });
  }
});

test('repeated oversized lists keep the first 64 IDs and bound response fan-out per read', async t => {
  const { subscribe, socket, reads } = fixture(t, true);
  const requests = Array.from({ length: 65 }, (_, i) => ({
    selectedObjects: [{ objectType: 'ProbeParent', primaryKey: { parentId: String(i) } }], linkTypes: ['items'],
  }));
  const [first] = await subscribe(requests.slice(0, 1));
  reads.length = 0;
  await Promise.all(Array.from({ length: 32 }, (_, i) => socket.signal({ id: String(i), requests })));
  assert.equal(socket.messages.length, 32);
  assert.equal(reads.length, 3); // At most 15 × 65 positions per batch.
  const responses = socket.messages[0].responses;
  assert.deepEqual(responses[0], first);
  assert.equal(new Set(responses.slice(0, 64).map((r: any) => r.id)).size, 64);
  assert.deepEqual(responses[64], capacity);
  for (const [i, message] of socket.messages.entries()) {
    assert.deepEqual(message, { type: 'subscribeResponses', id: String(i), responses });
  }
});

test('shrinking lists preserve first alias IDs and release the final feed in order', async t => {
  const { subscribe, socket, reads, feeds } = fixture(t);
  const [a, b, c] = [objects(1), objects(2), objects(3)];
  const [first, second, alias, third] = await subscribe([a, b, a, c]);
  assert.notEqual(first.id, alias.id);
  reads.length = 0;
  const feed = feeds.get('main')!;
  await Promise.all([[a, b, a], [b, a], [b], []].map((requests, i) => socket.signal({ id: String(i), requests })));
  const ack = (id: string, responses: unknown[]) => ({ type: 'subscribeResponses', id, responses });
  const ended = (id: string) => ({ type: 'subscriptionClosed', id, cause: { type: 'reason', reason: 'USER_CLOSED' } });
  assert.deepEqual(socket.messages, [
    ack('0', [first, second, alias]), ended(third.id),
    ack('1', [second, first]),
    ack('2', [second]), ended(first.id),
    ack('3', []), ended(second.id),
  ]);
  assert.deepEqual(reads, ['main/']);
  assert.equal(feed.readyState, 3);
});

test('a revision between removals reaches only the listeners active at that step', async t => {
  const { subscribe, socket, feeds, populate } = fixture(t);
  const requests = [objects(1), objects(2), objects(3), objects(4)];
  const [a, b, c, d] = await subscribe(requests);
  populate('newer');
  await Promise.all([
    socket.signal({ id: 'drop-a', requests: requests.slice(1) }),
    socket.signal({ id: 'drop-b', requests: requests.slice(2) }),
    feeds.get('main')!.signal(),
    socket.signal({ id: 'drop-c', requests: requests.slice(3) }),
    socket.signal({ id: 'restore', requests: requests.slice(2) }),
  ]);
  assert.deepEqual(socket.messages.map(m => m.id), ['drop-a', a.id, 'drop-b', b.id, c.id, d.id, 'drop-c', c.id, 'restore']);
  assert.deepEqual(socket.messages.slice(4, 6).map(m => m.updates[0].object.label), ['newer', 'newer']);
  assert.notEqual(socket.messages.at(-1)!.responses[0].id, c.id);
  assert.deepEqual(socket.messages.at(-1)!.responses[1], d);
});

test('revocation blocks later acknowledgements and closures in a removal batch', async t => {
  const f = fixture(t, false, async () => f.socket.messages.length < 2);
  const requests = [objects(1), objects(2), objects(3)];
  const [a, b, c] = await f.subscribe(requests);
  await Promise.all([2, 1, 0].map(n => f.socket.signal({ id: String(n), requests: requests.slice(0, n) })));
  assert.deepEqual(f.socket.messages, [
    { type: 'subscribeResponses', id: '2', responses: [a, b] },
    { type: 'subscriptionClosed', id: c.id, cause: { type: 'reason', reason: 'USER_CLOSED' } },
  ]);
  assert.equal(f.socket.closeCode, 1008);
  assert.equal(f.feeds.get('main')!.readyState, 3);
});

test('removal batches respect the original frame size and never cross a reorder', async t => {
  const { subscribe, socket, reads } = fixture(t);
  const [a, b, c, d] = [objects(1), objects(2), objects(3), objects(4)];
  const [one, two] = await subscribe([a, b, c, d]);
  reads.length = 0;
  const large = 'z'.repeat(17_000);
  await Promise.all([
    socket.signal({ id: large + '1', requests: [a, b, c] }),
    socket.signal({ id: large + '2', requests: [a, b] }),
    socket.signal({ id: 'reorder', requests: [b, a] }),
  ]);
  assert.deepEqual(reads, ['main/', 'main/', 'main/']);
  assert.deepEqual(socket.messages.at(-1), { type: 'subscribeResponses', id: 'reorder', responses: [two, one] });
});

test('expanding queries share captures across aliases and leave room for direct reads', async t => {
  const { subscribe, resolved, socket, populate, feeds } = fixture(t);
  const sets = Array.from({ length: 33 }, (_, i) => ({
    objectSet: { type: 'union', objectSets: [objects(i).objectSet] },
  }));
  const full = sets.slice(0, 32);
  const first = await subscribe(full);
  assert.ok(first.every(r => r.type === 'success'));
  resolved.length = 0;
  const extra = { objectSet: { type: 'reference', reference: 'never-resolve' } };
  const next = await subscribe([extra, sets[32], ...full, sets[0], objects(44)]);
  assert.deepEqual(next.slice(0, 34), [capacity, capacity, ...first]);
  assert.equal(new Set(next.slice(2).map(r => r.id)).size, 34);
  assert.ok(next.slice(2).every(r => r.type === 'success'));
  assert.equal(resolved.length, 33);
  assert.ok(!resolved.some(set => JSON.stringify(set) === JSON.stringify(extra.objectSet)));
  populate('updated');
  await feeds.get('main')!.signal();
  assert.deepEqual(socket.messages.map(m => m.id).sort(), next.slice(2).map(r => r.id).sort());
});

test('shrinking an oversubscribed query list retries the watch that now fits', async t => {
  const { subscribe, socket } = fixture(t);
  const sets = Array.from({ length: 33 }, (_, i) => ({
    objectSet: { type: 'union', objectSets: [objects(i).objectSet] },
  }));
  const first = await subscribe([...sets, objects(123)]);
  assert.deepEqual(first[32], capacity);
  await Promise.all([
    socket.signal({ id: 'drop-direct', requests: sets }),
    socket.signal({ id: 'drop-set', requests: sets.slice(1) }),
  ]);
  const replies = socket.messages.filter(m => m.type === 'subscribeResponses');
  assert.deepEqual(replies[0].responses, first.slice(0, 33));
  assert.deepEqual(replies[1].responses.slice(0, 31), first.slice(1, 32));
  assert.equal(replies[1].responses[31].type, 'success');
});

test('a full queue of releases keeps a single original listener across read boundaries', async t => {
  const { subscribe, reads, socket, feeds, populate } = fixture(t);
  const sets = Array.from({ length: 64 }, (_, i) => objects(i));
  const first = await subscribe(sets);
  assert.ok(first.every(r => r.type === 'success'));
  reads.length = 0;
  await Promise.all(sets.slice(1).map((_, i) => socket.signal({ id: String(i), requests: sets.slice(i + 1) })));
  assert.equal(reads.length, 3);
  for (let i = 0; i < 63; i++) {
    assert.deepEqual(socket.messages.shift(), { type: 'subscribeResponses', id: String(i), responses: first.slice(i + 1) });
    assert.deepEqual(socket.messages.shift(), { type: 'subscriptionClosed', id: first[i].id, cause: { type: 'reason', reason: 'USER_CLOSED' } });
  }
  populate('survivor');
  await feeds.get('main')!.signal();
  assert.deepEqual(socket.messages.map(m => m.id), [first[63].id]);
});

test('multiple link types share a watch across reordered names and do not displace retained IDs', async t => {
  const model = deleteProbe();
  const items = model.links.find(link => link.apiName === 'items')!;
  model.links = [...model.links, { ...items, apiName: 'otherItems', linkTypeId: 'other-items' }];
  const { subscribe } = fixture(t, true, undefined, model);
  const requests = Array.from({ length: 33 }, (_, i) => ({
    selectedObjects: [{ objectType: 'ProbeParent', primaryKey: { parentId: String(i) } }],
    linkTypes: ['items', 'otherItems'],
  }));
  const full = requests.slice(0, 32);
  const first = await subscribe(full);
  assert.ok(first.every(r => r.type === 'success'));
  const next = await subscribe([requests[32], ...full,
    { ...requests[0], linkTypes: ['otherItems', 'items'] },
    { ...requests[32], linkTypes: ['items', 'items'] },
  ]);
  assert.deepEqual(next.slice(0, 33), [capacity, ...first]);
  assert.ok(next.slice(33).every(r => r.type === 'success'));
  assert.equal(new Set(next.slice(1).map(r => r.id)).size, 34);
});

test('a registration revision race preserves the existing baseline and retries new aliases on the current view', async t => {
  const { subscribe, socket, feeds, populate, race, reads } = fixture(t);
  const request = objects(0);
  populate('original');
  const [first] = await subscribe([request]);
  populate('discarded');
  reads.length = 0;
  race.once = true;
  const next = await subscribe([request, request]);
  assert.deepEqual(next[0], first);
  assert.equal(next[1].type, 'success');
  assert.notEqual(next[1].id, first.id);
  assert.deepEqual(reads, ['main/', 'main/']);
  assert.equal(socket.messages.length, 0);
  await feeds.get('main')!.signal();
  assert.deepEqual(socket.messages.map(m => [m.id, m.updates[0].object.label]), [[first.id, 'current']]);
});

test('a registration retry rechecks authority and never sends a stale acknowledgement', async t => {
  let checks = 0;
  const { socket, race, reads, feeds } = fixture(t, false, async () => ++checks === 1);
  race.once = true;
  await socket.signal({ id: 'subscribe', requests: [objects(1)] });
  assert.deepEqual(reads, ['main/']);
  assert.equal(socket.closeCode, 1008);
  assert.equal(feeds.size, 0);
  assert.deepEqual(socket.messages, []);
});

test('registration retries are bounded on revision churn and never retry permission denial', async t => {
  await t.test('churn', async t => {
    const { socket, race, reads, feeds } = fixture(t);
    race.always = true;
    await socket.signal({ id: 'subscribe', requests: [objects(1)] });
    assert.equal(reads.length, 3);
    assert.equal(socket.closeCode, 1013);
    assert.deepEqual(socket.messages, []);
    assert.equal(feeds.size, 0);
  });
  await t.test('permission denied', async t => {
    const { subscribe, race, reads, feeds } = fixture(t);
    race.denied = true;
    assert.deepEqual(await subscribe([objects(1)]), [
      { type: 'error', errors: [{ error: 'SnapshotPermissionDenied', args: [] }] },
    ]);
    assert.equal(reads.length, 1);
    assert.equal(feeds.size, 0);
  });
});
