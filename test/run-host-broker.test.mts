// The /run host broker (src/run-host-broker.mts) with a fake window and DOM: exact-source check,
// "null" origin required but not trusted, deny by default, per-operation grants through `invoke`,
// and closing on a second navigation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openRunFrame, RUN_OPERATION, RUN_RESULT, RUN_FRAME_SANDBOX } from '../src/run-host-broker.mts';

const CID = 'bafybeignfxpfg6pvo5gxnjymm3ni5wo43dgfgvi7ywvh73tj7cirresgva';

function fakeWorld() {
  const listeners = new Map<string, Set<Function>>();
  const win = {
    addEventListener: (t: string, f: Function) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t)!.add(f); },
    removeEventListener: (t: string, f: Function) => listeners.get(t)?.delete(f),
  };
  const mkWindow = () => { const inbox: any[] = []; return { inbox, postMessage: (m: any, target: string) => inbox.push({ m, target }) }; };
  const doc: any = {
    createElement: () => {
      const attrs: Record<string, string> = {}; const ev = new Map<string, Function[]>();
      const el: any = { attrs, src: '', contentWindow: mkWindow(), removed: false,
        setAttribute: (k: string, v: string) => { attrs[k] = v; },
        addEventListener: (t: string, f: Function) => ev.set(t, [...(ev.get(t) ?? []), f]),
        fire: (t: string) => (ev.get(t) ?? []).forEach((f) => f()),
        remove: () => { el.removed = true; } };
      return el;
    },
  };
  const container = { ownerDocument: doc, children: [] as any[], append(el: any) { this.children.push(el); } };
  const dispatch = async (event: any) => { for (const f of [...(listeners.get('message') ?? [])]) await f(event); };
  return { win, container, dispatch, mkWindow, listeners };
}

const op = (id: string, selector: string, payload: unknown = {}) => ({ protocol: RUN_OPERATION, id, selector, payload });

test('the frame is sandboxed, credentialless, delegates no permission and points at /run/<cid>/', () => {
  const w = fakeWorld();
  const { frame } = openRunFrame({ win: w.win, container: w.container, executionOrigin: 'https://yataverse.com', cid: CID, invoke: async () => null });
  assert.equal(frame.src, `https://yataverse.com/run/${CID}/`);
  assert.equal(frame.attrs.sandbox, RUN_FRAME_SANDBOX); assert.ok(!/allow-same-origin/.test(frame.attrs.sandbox));
  assert.equal(frame.attrs.allow, ''); assert.equal(frame.attrs.credentialless, ''); assert.equal(frame.attrs.referrerpolicy, 'no-referrer');
  assert.throws(() => openRunFrame({ win: w.win, container: w.container, executionOrigin: 'https://yataverse.com', cid: 'x/../y', invoke: async () => null }));
});

test('a granted operation from the exact frame reaches invoke once per call; the reply goes to that frame only', async () => {
  const w = fakeWorld(); const calls: any[] = [];
  const { frame } = openRunFrame({ win: w.win, container: w.container, executionOrigin: 'https://yataverse.com', cid: CID,
    grants: ['storage.put'], invoke: async (sel, payload) => { calls.push([sel, payload]); return { stored: true }; } });
  frame.fire('load');
  await w.dispatch({ source: frame.contentWindow, origin: 'null', data: op('a1', 'storage.put', { k: 1 }) });
  await w.dispatch({ source: frame.contentWindow, origin: 'null', data: op('a2', 'storage.put', { k: 2 }) });
  assert.deepEqual(calls, [['storage.put', { k: 1 }], ['storage.put', { k: 2 }]]);
  assert.deepEqual(frame.contentWindow.inbox.map((x: any) => [x.m.protocol, x.m.id, x.m.ok]), [[RUN_RESULT, 'a1', true], [RUN_RESULT, 'a2', true]]);
});

test('negatives: wrong source, a non-opaque origin, an ungranted operation, malformed data, before load', async () => {
  const w = fakeWorld(); const calls: any[] = []; const rejects: string[] = [];
  const { frame } = openRunFrame({ win: w.win, container: w.container, executionOrigin: 'https://yataverse.com', cid: CID,
    grants: ['storage.put'], invoke: async (sel) => { calls.push(sel); return 1; }, onReject: (r) => rejects.push(r) });
  await w.dispatch({ source: frame.contentWindow, origin: 'null', data: op('b0', 'storage.put') });       // before load
  frame.fire('load');
  const other = w.mkWindow();                                                                             // another CID's frame
  await w.dispatch({ source: other, origin: 'null', data: op('b1', 'storage.put') });
  await w.dispatch({ source: null, origin: 'null', data: op('b2', 'storage.put') });
  await w.dispatch({ source: frame.contentWindow, origin: 'https://yataverse.com', data: op('b3', 'storage.put') });
  await w.dispatch({ source: frame.contentWindow, origin: 'null', data: op('b4', 'wallet.sign') });
  await w.dispatch({ source: frame.contentWindow, origin: 'null', data: { ...op('b5', 'storage.put'), protocol: 'other' } });
  await w.dispatch({ source: frame.contentWindow, origin: 'null', data: op('../b6', 'storage.put') });
  assert.deepEqual(calls, [], 'invoke is never reached');
  assert.deepEqual(rejects, ['not-the-admitted-document', 'wrong-source', 'wrong-source', 'not-opaque', 'operation-not-granted', 'malformed', 'malformed']);
  assert.deepEqual(frame.contentWindow.inbox.map((x: any) => [x.m.id, x.m.ok, x.m.error]), [['b4', false, 'operation-not-granted']]);
  assert.deepEqual(other.inbox, []);
});

test('deny by default: with no grants nothing reaches invoke', async () => {
  const w = fakeWorld(); let called = false;
  const { frame } = openRunFrame({ win: w.win, container: w.container, executionOrigin: 'https://yataverse.com', cid: CID, invoke: async () => { called = true; } });
  frame.fire('load');
  await w.dispatch({ source: frame.contentWindow, origin: 'null', data: op('c1', 'storage.get') });
  assert.equal(called, false); assert.equal(frame.contentWindow.inbox[0].m.error, 'operation-not-granted');
});

test('a refusal from invoke (the consent decision) reaches the page as an error, and a Response is bridged as text', async () => {
  const w = fakeWorld();
  const { frame } = openRunFrame({ win: w.win, container: w.container, executionOrigin: 'https://yataverse.com', cid: CID, grants: ['a', 'b'],
    invoke: async (sel) => { if (sel === 'a') throw new Error('user denied'); return new Response('ok-body', { status: 200, headers: { 'set-cookie': 'x=1' } }); } });
  frame.fire('load');
  await w.dispatch({ source: frame.contentWindow, origin: 'null', data: op('d1', 'a') });
  await w.dispatch({ source: frame.contentWindow, origin: 'null', data: op('d2', 'b') });
  const [r1, r2] = frame.contentWindow.inbox.map((x: any) => x.m);
  assert.deepEqual([r1.ok, r1.error], [false, 'user denied']);
  assert.deepEqual(r2.result, { status: 200, content: 'ok-body' }, 'headers (cookies, transport) never cross');
});

test('a second load (navigation) closes the broker and removes the frame', async () => {
  const w = fakeWorld(); const calls: any[] = [];
  const { frame } = openRunFrame({ win: w.win, container: w.container, executionOrigin: 'https://yataverse.com', cid: CID, grants: ['a'], invoke: async (s) => { calls.push(s); } });
  frame.fire('load'); frame.fire('load');
  assert.equal(frame.removed, true); assert.equal(w.listeners.get('message')?.size ?? 0, 0);
  await w.dispatch({ source: frame.contentWindow, origin: 'null', data: op('e1', 'a') });
  assert.deepEqual(calls, []);
});
