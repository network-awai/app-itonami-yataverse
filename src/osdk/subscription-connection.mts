import { getMaxListeners, setMaxListeners } from 'node:events';
import { setImmediate } from 'node:timers';
import type { SubscriptionConnection as SdkConnection } from '@osdk/client/unstable-do-not-use';
import type { StreamMessage } from '@osdk/foundry.ontologies';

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
      const socket = this.#socket = new WebSocket(...args);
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
