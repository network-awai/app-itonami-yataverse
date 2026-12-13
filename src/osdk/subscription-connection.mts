import { getMaxListeners, setMaxListeners } from 'node:events';
import { createRequire } from 'node:module';
import { setImmediate } from 'node:timers';
import type { SubscriptionConnection as SdkConnection } from '@osdk/client/unstable-do-not-use';
import type { StreamMessage } from '@osdk/foundry.ontologies';

// Node's built-in WebSocket retries a 401 with the same bearer subprotocol.
// Use ws only after candidate selection and leave retries to the SDK.
const Socket: typeof WebSocket = createRequire(import.meta.url)('ws');

type Pending = { id: string; count: number };
type Prepare = (active: () => boolean) => Promise<ConstructorParameters<typeof WebSocket> | undefined>;

type Lifecycle = {
  readonly onOpen?: () => void;
  readonly onError?: (event: { readonly type: string }) => void;
  readonly onClose?: (event: { readonly code: number; readonly reason: string; readonly wasClean: boolean }) => void;
};

// @osdk/client 2.105 calls the lifecycle hooks synchronously from its open
// listener. Scope the marker to that dispatch, never to later async work.
let localFailure = false;

/**
 * Use for EXPERIMENTAL__websocketLifecycleCbs with this module's Node
 * transport. A local rejection drain is an abnormal connection failure,
 * not a peer handshake. The subscription's own terminal error follows.
 */
export function subscriptionLifecycle(callbacks: Lifecycle): Lifecycle {
  return {
    onOpen() {
      if (!localFailure) return callbacks.onOpen?.();
      try {
        callbacks.onError?.({ type: 'error' });
      } finally {
        callbacks.onClose?.({ code: 1006, reason: '', wasClean: false });
      }
    },
    onError(event) { callbacks.onError?.(event); },
    onClose(event) { callbacks.onClose?.(event); },
  };
}

// Preserve the SDK's ObjectSet identity: it uses a WeakMap to serialize
// operands of union/intersect/subtract. Only wrap subscription entry points
// and the public methods returning a fresh set, never the set itself.
const setBuilders = [
  'where', 'pivotTo', 'union', 'intersect', 'subtract', 'nearestNeighbors', 'withProperties', 'narrowToType',
] as const;

function listenerWithLifecycle(listener: { EXPERIMENTAL__websocketLifecycleCbs?: Lifecycle }) {
  const callbacks = listener?.EXPERIMENTAL__websocketLifecycleCbs;
  if (!callbacks) return listener;
  // Delegate to the caller's listener, including class methods. Frozen
  // listeners are valid and can be reused with a different client.
  const lifecycle = subscriptionLifecycle(callbacks);
  return new Proxy({}, {
    get(_, key) {
      return key === 'EXPERIMENTAL__websocketLifecycleCbs' ? lifecycle : Reflect.get(listener, key);
    },
  });
}

// The SDK silently drops short interface names before sending a request.
// Once dropped, an empty list is indistinguishable from a default projection.
function projectSubscription(
  apiName: string, properties: string[], metadata: () => Promise<{ properties: object }>,
  subscribe: (names: string[]) => { unsubscribe(): Promise<void> },
  listener: { onError?: (event: unknown) => void },
) {
  let cancelled = false;
  const requested = [...properties];
  const prefix = apiName.slice(0, apiName.lastIndexOf('.') + 1);
  let active: ReturnType<typeof subscribe> | undefined;
  void (async () => {
    let error = 'SubscriptionConnectionFailed';
    try {
      const definition = await metadata();
      if (cancelled) return;
      const names = requested.map(name =>
        name.includes('.') || Object.hasOwn(definition.properties, name) ? name : prefix + name);
      if (names.every(name => Object.hasOwn(definition.properties, name))) {
        active = subscribe([...new Set(names)]);
        return;
      }
      error = 'PropertiesNotFound';
    } catch {
      // Never forward credentials, provider exceptions or metadata bodies.
    }
    if (!cancelled) {
      try {
        listener.onError?.({ subscriptionClosed: true, error: [{ error, args: [] }] });
      } catch { /* The SDK also isolates failures in terminal callbacks. */ }
    }
  })();
  return {
    async unsubscribe() {
      if (cancelled) return;
      cancelled = true;
      await active?.unsubscribe();
    },
  };
}

/** Keep the SDK client callable and its metadata/context properties intact. */
export function withSubscriptionLifecycle<T extends (...args: never[]) => unknown>(client: T, lifecycle = true): T {
  const seen = new WeakSet<object>();
  function decorate(value: unknown, owner: unknown) {
    if (!value || typeof value !== 'object' || seen.has(value)) return value;
    seen.add(value);
    if (lifecycle && 'subscribeToNoTypeObjectSet' in value && typeof value.subscribeToNoTypeObjectSet === 'function') {
      value.subscribeToNoTypeObjectSet = new Proxy(value.subscribeToNoTypeObjectSet, {
        apply(target, receiver, args) {
          args[1] = listenerWithLifecycle(args[1]);
          return Reflect.apply(target, receiver, args);
        },
      });
    }
    if (!('subscribe' in value) || typeof value.subscribe !== 'function') return value;
    value.subscribe = new Proxy(value.subscribe, {
      apply(target, receiver, args) {
        if (lifecycle) args[0] = listenerWithLifecycle(args[0]);
        const def = Reflect.get(value, '$objectSetInternals')?.def;
        const options = args[1];
        if (def?.type === 'interface' && def.apiName.includes('.') && Array.isArray(options?.properties)
            && options.properties.length && typeof owner === 'function' && 'fetchMetadata' in owner) {
          const fetchMetadata = Reflect.get(owner, 'fetchMetadata');
          if (typeof fetchMetadata !== 'function') throw new TypeError('Expected SDK metadata provider');
          return projectSubscription(def.apiName, options.properties, () => fetchMetadata.call(owner, def),
            properties => Reflect.apply(target, receiver, [args[0], { ...options, properties }]), args[0]);
        }
        return Reflect.apply(target, receiver, args);
      },
    });
    for (const key of setBuilders) {
      const method = Reflect.get(value, key);
      if (typeof method !== 'function') continue;
      Reflect.set(value, key, new Proxy(method, {
        apply(target, receiver, args) {
          return decorate(Reflect.apply(target, receiver, args), owner);
        },
      }));
    }
    return value;
  }
  return new Proxy(client, {
    apply(target, receiver, args) {
      // Hydration functions take the SDK client as their first argument.
      return decorate(Reflect.apply(target, receiver, args), 'fetchMetadata' in target ? target : args[0]);
    },
  });
}

// The SDK can create competing candidates and close the losers while they
// are still CONNECTING. Only the selected candidate receives listeners.
export class SubscriptionConnection extends EventTarget implements SdkConnection {
  readyState: number = WebSocket.CONNECTING;
  #start?: () => void;
  #socket?: WebSocket;
  #timer?: ReturnType<typeof setTimeout>;
  #limit = getMaxListeners(this);
  #failedRequests?: Pending[];

  constructor(prepare: Prepare) {
    super();
    // During startup the SDK installs one temporary listener per subscriber.
    // Restore the original local warning threshold as soon as startup settles.
    setMaxListeners(0, this);
    this.#start = () => {
      if (this.readyState !== WebSocket.CONNECTING) return;
      this.#timer = setTimeout(() => this.#fail('SubscriptionConnectionTimeout'), 30_000);
      void this.#connect(prepare);
    };
  }

  override addEventListener(...args: Parameters<EventTarget['addEventListener']>) {
    super.addEventListener(...args);
    const start = this.#start;
    this.#start = undefined;
    if (start) queueMicrotask(start);
  }

  async #connect(prepare: Prepare) {
    try {
      const args = await prepare(() => this.readyState === WebSocket.CONNECTING);
      if (!args || this.readyState !== WebSocket.CONNECTING) return;
      // Keep the WebSocket URL restrictions even though ws also supports
      // Unix-domain sockets and credentials embedded in a URL.
      const url = new URL(args[0]);
      if (!['ws:', 'wss:', 'http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) {
        throw new TypeError('Invalid subscription URL');
      }
      const socket = this.#socket = new Socket(...args);
      let established = false;
      socket.addEventListener('open', () => {
        if (this.readyState !== WebSocket.CONNECTING) return;
        established = true;
        this.#open();
      });
      socket.addEventListener('message', event => {
        if (this.readyState === WebSocket.OPEN && !this.#failedRequests) {
          this.dispatchEvent(new MessageEvent('message', { data: event.data }));
        }
      });
      socket.addEventListener('error', () => this.#fail('SubscriptionConnectionFailed'));
      socket.addEventListener('close', ({ code, reason, wasClean }) => {
        if (!established) {
          this.#fail('SubscriptionConnectionFailed');
          return;
        }
        // The SDK keeps the close listener when it retires a socket locally.
        // Deliver the actual handshake result on our own event target.
        if (this.readyState !== WebSocket.CLOSED) this.close();
        const details = { code, reason, wasClean };
        // Some Node releases expose WebSocket without a global CloseEvent.
        this.dispatchEvent(typeof CloseEvent === 'function'
          ? new CloseEvent('close', details)
          : Object.assign(new Event('close'), details));
      }, { once: true });
    } catch {
      this.#fail('SubscriptionConnectionFailed');
    }
  }

  #open() {
    clearTimeout(this.#timer);
    this.readyState = WebSocket.OPEN;
    const previous = localFailure;
    localFailure = this.#failedRequests !== undefined;
    try {
      this.dispatchEvent(new Event('open'));
    } finally {
      localFailure = previous;
      setMaxListeners(this.#limit, this);
    }
  }

  // SDK reconnects are fire-and-forget. Rejecting the factory or its open
  // promise there can escape as an unhandled rejection. In that case open
  // only the local transport to return terminal errors to the SDK's pending
  // requests. Listeners receive onError without a successful subscription.
  #fail(error: string) {
    if (this.readyState !== WebSocket.CONNECTING || this.#failedRequests) return;
    const failed: Pending[] = [];
    this.#failedRequests = failed;
    this.#socket?.close();
    this.#open();
    // Allow all pending SDK open promises to submit their requests. Stop
    // sending before callbacks can synchronously trigger a resubscribe.
    setImmediate(() => {
      if (this.readyState === WebSocket.CLOSED) return;
      this.close();
      for (const { id, count } of failed) {
        const response: StreamMessage = {
          type: 'subscribeResponses', id,
          responses: Array.from({ length: count }, () => ({ type: 'error', errors: [{ error, args: [] }] })),
        };
        this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(response) }));
      }
      this.dispatchEvent(new Event('close'));
    });
  }

  send(data: string) {
    if (this.#failedRequests) {
      const { id, requests } = JSON.parse(data);
      this.#failedRequests.push({ id, count: requests.length });
    } else {
      this.#socket?.send(data);
    }
  }

  close() {
    clearTimeout(this.#timer);
    this.#start = undefined;
    setMaxListeners(this.#limit, this);
    this.readyState = WebSocket.CLOSED;
    this.#socket?.close();
  }
}

const ontologyRid = /^ri\.[A-Za-z0-9._-]+$/;

export function subscriptionBase(baseUrl: string, ontology: string | Promise<string>) {
  const base = new URL(baseUrl);
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(base.hostname);
  if (typeof ontology === 'string' && !ontologyRid.test(ontology)) throw new TypeError('Invalid ontology RID');
  if (base.username || base.password || base.search || base.hash ||
      !(base.protocol === 'https:' || (local && base.protocol === 'http:'))) {
    throw new TypeError('Expected an HTTPS or loopback HTTP stack URL without credentials, query or fragment');
  }
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  return base;
}

// Acquire a token only for the selected candidate. In 2.105.0 a rejection
// before the socket is constructed escapes the SDK's reconnect promise.
export function objectConnection(baseUrl: string, ontology: string | Promise<string>, tokenProvider: () => Promise<string>) {
  return new SubscriptionConnection(async active => {
    const base = subscriptionBase(baseUrl, ontology);
    const rid = await ontology;
    if (!ontologyRid.test(rid)) throw new Error();
    if (!active()) return;
    const url = new URL('api/v2/ontologySubscriptions/ontologies/' + rid + '/streamSubscriptions', base);
    url.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
    const token = await tokenProvider();
    if (!token) throw new Error();
    return [url, ['Bearer-' + token]];
  });
}
