// Host-side broker for a CID page running in an opaque origin under /run/<cid>/ (item 845,
// option 1; docs/item-845/f-opaque-sandbox.md). Browser module, no dependencies.
//
// The page has no cookies, no storage and no authority of its own. Everything it may do on the
// host's behalf goes through this broker:
//   - a message is accepted only from the exact frame this broker created (event.source), and only
//     while that frame still holds the first document it loaded; a later navigation closes the broker.
//   - the "null" origin is not an identity. It is required (a message from a real origin means
//     the frame is not sandboxed or has navigated away) but never trusted on its own.
//   - deny by default: only selectors the host admitted from the app's
//     kotoba.app.client-runtime.v1 descriptor are granted, and every call still goes to `invoke`,
//     which is the canonical kotoba-client-runtime broker with its each-operation consent. This
//     module never decides consent, never mints or keeps an approval, and never passes the host's
//     tokens, cookies or transport to the page.
//
// Wire format, page -> host: { protocol: 'kotoba.run.operation.v1', id, selector, payload }
//             host -> page: { protocol: 'kotoba.run.result.v1', id, ok, result? | error? }

export const RUN_OPERATION = 'kotoba.run.operation.v1';
export const RUN_RESULT = 'kotoba.run.result.v1';
export const RUN_FRAME_SANDBOX = 'allow-scripts allow-forms allow-modals allow-popups allow-downloads';
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const SELECTOR = /^[A-Za-z0-9_.:/-]{1,200}$/;
const CID = /^b[a-z2-7]{20,120}$/;
const MAX_RESULT_BYTES = 1_048_576;

type Invoke = (selector: string, payload: unknown, options: { signal: AbortSignal }) => Promise<unknown>;
type Reject = (reason: string) => void;

function plain(value: unknown): boolean {
  return value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
}

/**
 * Create the frame for `/run/<cid>/` on `executionOrigin` inside `container` and broker its
 * messages. `grants` is the list of operation selectors the host admitted for this page; empty
 * means the page can call nothing. Returns { frame, close }.
 */
export function openRunFrame({ win = globalThis as any, container, executionOrigin, cid, grants = [], invoke, onReject = () => {} }:
  { win?: any; container: any; executionOrigin: string; cid: string; grants?: string[]; invoke: Invoke; onReject?: Reject }) {
  if (!CID.test(cid)) throw new TypeError('bad cid');
  const origin = new URL(executionOrigin).origin;
  if (typeof invoke !== 'function') throw new TypeError('invoke (the canonical client-runtime broker) is required');
  const granted = new Set(grants.filter((g) => SELECTOR.test(g)));
  const doc = container.ownerDocument;
  const frame = doc.createElement('iframe');
  frame.setAttribute('sandbox', RUN_FRAME_SANDBOX);      // the response's CSP sandbox is the primary control
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.setAttribute('allow', '');                        // no permission is delegated
  frame.setAttribute('credentialless', '');               // anonymous iframe where supported (Chromium)
  frame.src = `${origin}/run/${cid}/`;
  const lifetime = new AbortController();
  let loads = 0; let closed = false;

  const reject = (reason: string) => { try { onReject(reason); } catch { /* audit hook only */ } };
  const reply = (target: any, id: string, body: Record<string, unknown>) => {
    // The target is an opaque origin, which has no serialisable origin to name; the reply goes to
    // that one window object only.
    if (!closed) target.postMessage({ protocol: RUN_RESULT, id, ...body }, '*');
  };

  async function onMessage(event: any) {
    if (closed) return;
    if (event.source !== frame.contentWindow || event.source == null) { reject('wrong-source'); return; }
    if (event.origin !== 'null') { reject('not-opaque'); return; }
    if (loads !== 1) { reject('not-the-admitted-document'); return; }
    const data = event.data;
    if (!plain(data) || data.protocol !== RUN_OPERATION || typeof data.id !== 'string' || !ID.test(data.id)
        || typeof data.selector !== 'string' || !SELECTOR.test(data.selector)) { reject('malformed'); return; }
    const target = event.source;
    if (!granted.has(data.selector)) { reject('operation-not-granted'); reply(target, data.id, { ok: false, error: 'operation-not-granted' }); return; }
    try {
      let result = await invoke(data.selector, data.payload, { signal: lifetime.signal });
      if (result && typeof (result as any).arrayBuffer === 'function' && typeof (result as any).status === 'number') {
        const bytes = new Uint8Array(await (result as any).arrayBuffer());
        if (bytes.byteLength > MAX_RESULT_BYTES) throw new Error('result exceeds byte budget');
        result = { status: (result as any).status, content: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
      }
      reply(target, data.id, { ok: true, result });
    } catch (error: any) {
      reply(target, data.id, { ok: false, error: String(error?.message ?? error).slice(0, 1024) });
    }
  }

  function close() {
    if (closed) return;
    closed = true; lifetime.abort();
    win.removeEventListener('message', onMessage);
    frame.remove();
  }
  frame.addEventListener('load', () => {
    loads++;
    // A second completed load is a navigation that replaced the admitted page.
    if (loads > 1) close();
  });
  win.addEventListener('message', onMessage);
  container.append(frame);
  return { frame, close };
}
