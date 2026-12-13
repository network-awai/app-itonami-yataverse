// Opt in at startup: node --import ./src/osdk/node-subscriptions.mts app.mts
// In the Node build of @osdk/client, two cold subscriptions can construct
// sockets before either has registered listeners. Closing the unused candidate
// while CONNECTING emits an unhandled 'error' in ws. Only start the chosen
// transport, after the SDK has registered its listeners.
// This affects every matching client loaded in this process, including aliases.
import { objectConnection, SubscriptionConnection, withSubscriptionLifecycle } from './subscription-connection.mts';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';

if (typeof globalThis.WebSocket !== 'function') throw new Error('OSDK subscriptions need the Node WebSocket API');

// The SDK only needs the ready-state constants, events, send and close.
// Defer network I/O until it has chosen a candidate and attached listeners.
class SubscriptionSocket extends SubscriptionConnection {
  // The generated SDK facades load this same constructor in source and
  // single-file packages, including when require() uses module.exports.
  static readonly withSubscriptionLifecycle = withSubscriptionLifecycle;
  static readonly objectConnection = objectConnection;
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

// Only 2.105.0 has been checked for synchronous lifecycle callbacks.
// Keep both public entry paths resolvable on disk. The wrapper re-exports
// the original SDK from the same directory with its own dependency graph.
const originals = new Map<string, string>();
const adapter = new URL(import.meta.url);
function originalUrl(url: string) {
  return url.replace(/\/(?:index|internal)\.(c?js)$/, '/yataverse-original.$1');
}

function lifecycleFacade(url: string) {
  if (!url.startsWith('file:')) return;
  const entry = /\/build\/(?:cjs|esm)\/(index|public\/internal)\.(c?js)$/.exec(url);
  if (!entry) return;
  const internal = entry[1] === 'public/internal';
  let lifecycle: boolean;
  try {
    const manifest = new URL(internal ? '../../../package.json' : '../../package.json', url);
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
    if (pkg.name !== '@osdk/client' || !['2.95.0', '2.96.0', '2.105.0'].includes(pkg.version)) return;
    lifecycle = pkg.version === '2.105.0';
  } catch {
    return;
  }
  // The hydration functions return a set directly, bypassing client(type).
  // Wrap the functions so their return values keep the SDK's set identity.
  // Resolve the factory from the caller's own 2.105.0 installation. It
  // shares the original object-set registry even for aliased SDK packages.
  const factory = './public/unstable-do-not-use.' + entry[2];
  // Older releases retain their SDK connection and callback implementation.
  const wrap = (value: string) => 'withSubscriptionLifecycle(' + value + ', ' + lifecycle + ')';
  const wrappers = internal ? [
    ['hydrateObjectSetFromRid', wrap('sdk.hydrateObjectSetFromRid')],
    ['hydrateObjectSetFromObjectRids', wrap('sdk.hydrateObjectSetFromObjectRids')],
  ] : [
    ['createClient', '(...args) => ' + wrap(lifecycle
      ? 'createClientWithSubscriptionConnection(() => objectConnection(...args), ...args)' : 'sdk.createClient(...args)')],
    ['withScenario', '(...args) => ' + wrap('sdk.withScenario(...args)')],
    ['createScenario', 'async (...args) => ' + wrap('await sdk.createScenario(...args)')],
  ];
  if (entry[2] === 'cjs') {
    const overrides = wrappers.map(([key, value]) =>
      `properties.${key} = { enumerable: true, value: ${value} };`).join('\n');
    return {
      format: 'commonjs',
      source: `
        const sdk = require('yataverse:original-client');
        ${internal || !lifecycle ? '' : "const { createClientWithSubscriptionConnection } = require(" + JSON.stringify(factory) + ");"}
        const { withSubscriptionLifecycle, objectConnection } = require(${JSON.stringify(fileURLToPath(adapter))});
        const properties = Object.getOwnPropertyDescriptors(sdk);
        ${overrides}
        module.exports = Object.defineProperties({}, properties);
      `,
    };
  }
  const exports = wrappers.map(([key, value]) => `export const ${key} = ${value};`).join('\n');
  return {
    format: 'module',
    source: `
      export * from 'yataverse:original-client';
      import * as sdk from 'yataverse:original-client';
      ${internal || !lifecycle ? '' : "import { createClientWithSubscriptionConnection } from " + JSON.stringify(factory) + ";"}
      import Socket from ${JSON.stringify(adapter.href)};
      const { withSubscriptionLifecycle, objectConnection } = Socket;
      ${exports}
    `,
  };
}

registerHooks({
  resolve(name, context, next) {
    if (name === 'isomorphic-ws' && context.parentURL && subscriptionModule(context.parentURL)) {
      return { shortCircuit: true, url: import.meta.url };
    }
    if (name === 'yataverse:original-client' && context.parentURL) {
      const url = originalUrl(context.parentURL);
      if (originals.get(url) === context.parentURL) return { shortCircuit: true, url };
    }
    return next(name, context);
  },
  load(url, context, next) {
    const original = originals.get(url);
    if (original) return next(original, context);
    const facade = lifecycleFacade(url);
    if (!facade) return next(url, context);
    originals.set(originalUrl(url), url);
    return { shortCircuit: true, ...facade };
  },
});
