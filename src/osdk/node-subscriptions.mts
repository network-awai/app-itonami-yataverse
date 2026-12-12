// Opt in at startup: node --import ./src/osdk/node-subscriptions.mts app.mts
// In the Node build of @osdk/client, two cold subscriptions can construct
// sockets before either has registered listeners. Closing the unused candidate
// while CONNECTING emits an unhandled 'error' in ws. Use Node's WebSocket
// (the browser transport contract) for subscription modules in ESM and the SDK's CJS build.
// This affects every matching client loaded in this process, including aliases.
import { SubscriptionConnection } from './subscription-connection.mts';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

if (typeof globalThis.WebSocket !== 'function') throw new Error('OSDK subscriptions need the Node WebSocket API');

// The SDK only needs the ready-state constants, events, send and close.
// Defer network I/O until it has chosen a candidate and attached listeners.
class SubscriptionSocket extends SubscriptionConnection {
  static readonly CONNECTING = WebSocket.CONNECTING;
  static readonly OPEN = WebSocket.OPEN;
  static readonly CLOSING = WebSocket.CLOSING;
  static readonly CLOSED = WebSocket.CLOSED;

  constructor(...args: ConstructorParameters<typeof WebSocket>) {
    super(async () => args);
  }
}

// Also support require("isomorphic-ws") in the SDK's CommonJS chunks.
export { SubscriptionSocket as default, SubscriptionSocket as 'module.exports' };

function subscriptionModule(parent: string): boolean {
  if (!parent.startsWith('file:')) return false;
  const esm = /\/build\/esm\/objectSet\/(?:ObjectSetListener|LinkSubscription|Subscription)Websocket\.js$/.test(parent);
  // CommonJS caches relative resolution by directory, including index.cjs.
  const cjs = /\/build\/cjs\/[^/]+\.cjs$/.test(parent);
  if (!esm && !cjs) return false;
  // Resolve against the importer, including pnpm aliases and nested installs.
  // Bundlers can generate identically named chunks in unrelated packages.
  const manifest = new URL(esm ? '../../../package.json' : '../../package.json', parent);
  try {
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
    return pkg.name === '@osdk/client' && pkg.version.startsWith('2.');
  } catch {
    return false;
  }
}

registerHooks({
  resolve(name, context, next) {
    if (name === 'isomorphic-ws' && context.parentURL && subscriptionModule(context.parentURL)) {
      return { shortCircuit: true, url: import.meta.url };
    }
    return next(name, context);
  },
});
