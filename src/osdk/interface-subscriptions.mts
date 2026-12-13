// Preserve the SDK's ObjectSet identity: it uses a WeakMap to serialize
// operands of union/intersect/subtract. Only wrap subscription entry points
// and the public methods returning a fresh set, never the set itself.
const setBuilders = [
  'where', 'pivotTo', 'union', 'intersect', 'subtract', 'nearestNeighbors', 'withProperties', 'narrowToType',
] as const;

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

/**
 * Opt an OSDK client or hydration function into namespaced subscription
 * selection. Its SDK instance owns metadata, auth and socket creation.
 * The Node adapter alone supplies the optional listener hook.
 */
export function withInterfaceSubscriptions<T extends (...args: never[]) => unknown>(
  client: T, adaptListener?: (listener: object) => object,
): T {
  const seen = new WeakSet<object>();
  function decorate(value: unknown, owner: unknown) {
    if (!value || typeof value !== 'object' || seen.has(value)) return value;
    seen.add(value);
    if (adaptListener && 'subscribeToNoTypeObjectSet' in value && typeof value.subscribeToNoTypeObjectSet === 'function') {
      value.subscribeToNoTypeObjectSet = new Proxy(value.subscribeToNoTypeObjectSet, {
        apply(target, receiver, args) {
          args[1] = adaptListener(args[1]);
          return Reflect.apply(target, receiver, args);
        },
      });
    }
    if (!('subscribe' in value) || typeof value.subscribe !== 'function') return value;
    value.subscribe = new Proxy(value.subscribe, {
      apply(target, receiver, args) {
        if (adaptListener) args[0] = adaptListener(args[0]);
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
