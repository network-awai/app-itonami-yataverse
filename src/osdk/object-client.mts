import { getMaxListeners, setMaxListeners } from 'node:events';
import { setImmediate } from 'node:timers';
import type { createClient } from '@osdk/client';
import { createClientWithSubscriptionConnection, type SubscriptionConnection } from '@osdk/client/unstable-do-not-use';
import type { StreamMessage } from '@osdk/foundry.ontologies';

type Args = Parameters<typeof createClient>;
type Pending = { id: string; count: number };
const ontologyRid = /^ri\.[A-Za-z0-9._-]+$/;

// The SDK can create competing candidates and close the losers while they
// are still CONNECTING. Only the selected candidate receives listeners.
class ObjectConnection extends EventTarget implements SubscriptionConnection {
  readyState: number = WebSocket.CONNECTING;
  #start?: () => void;
  #socket?: WebSocket;
  #timer?: ReturnType<typeof setTimeout>;
  #limit = getMaxListeners(this);
  #failedRequests?: Pending[];

  constructor(base: URL, ontology: Args[1], tokenProvider: Args[2]) {
    super();
    // During startup the SDK installs one temporary listener per subscriber.
    // Restore the original local warning threshold as soon as startup settles.
    setMaxListeners(0, this);
    this.#start = () => {
      if (this.readyState !== WebSocket.CONNECTING) return;
      this.#timer = setTimeout(() => this.#fail('SubscriptionConnectionTimeout'), 30_000);
      void this.#connect(base, ontology, tokenProvider);
    };
  }

  override addEventListener(...args: Parameters<EventTarget['addEventListener']>) {
    super.addEventListener(...args);
    const start = this.#start;
    this.#start = undefined;
    if (start) queueMicrotask(start);
  }

  async #connect(base: URL, ontology: Args[1], tokenProvider: Args[2]) {
    try {
      const rid = await ontology;
      if (!ontologyRid.test(rid)) throw new Error();
      if (this.readyState !== WebSocket.CONNECTING) return;
      const url = new URL('api/v2/ontologySubscriptions/ontologies/' + rid + '/streamSubscriptions', base);
      url.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
      const token = await tokenProvider();
      if (this.readyState !== WebSocket.CONNECTING) return;
      if (!token) throw new Error();
      const socket = this.#socket = new WebSocket(url, ['Bearer-' + token]);
      socket.addEventListener('open', () => {
        if (this.readyState !== WebSocket.CONNECTING) return;
        this.#open();
      });
      socket.addEventListener('message', event => {
        if (this.readyState === WebSocket.OPEN && !this.#failedRequests) {
          this.dispatchEvent(new MessageEvent('message', { data: event.data }));
        }
      });
      socket.addEventListener('error', () => this.#fail('SubscriptionConnectionFailed'));
      socket.addEventListener('close', () => {
        if (this.readyState === WebSocket.CONNECTING) this.#fail('SubscriptionConnectionFailed');
        else if (this.readyState === WebSocket.OPEN && !this.#failedRequests) this.#end();
      });
    } catch {
      this.#fail('SubscriptionConnectionFailed');
    }
  }

  #open() {
    clearTimeout(this.#timer);
    this.readyState = WebSocket.OPEN;
    this.dispatchEvent(new Event('open'));
    setMaxListeners(this.#limit, this);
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

  #end() {
    if (this.readyState === WebSocket.CLOSED) return;
    this.close();
    this.dispatchEvent(new Event('close'));
  }

  close() {
    clearTimeout(this.#timer);
    this.#start = undefined;
    setMaxListeners(this.#limit, this);
    this.readyState = WebSocket.CLOSED;
    this.#socket?.close();
  }
}

/** Node 22+ OSDK client with lazy object subscription connections. Link subscriptions use the SDK's own transport. */
export function createObjectClient(...args: Args) {
  const [baseUrl, ontology, tokenProvider] = args;
  const base = new URL(baseUrl);
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(base.hostname);
  if (typeof ontology === 'string' && !ontologyRid.test(ontology)) throw new TypeError('Invalid ontology RID');
  if (base.username || base.password || base.search || base.hash ||
      !(base.protocol === 'https:' || (local && base.protocol === 'http:'))) {
    throw new TypeError('Expected an HTTPS or loopback HTTP stack URL without credentials, query or fragment');
  }
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  return createClientWithSubscriptionConnection(() => new ObjectConnection(base, ontology, tokenProvider), ...args);
}
