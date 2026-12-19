import { interfaceFieldName, interfaceKeyConflicts, type InterfaceSchema } from './interface-field.mts';

// Preserve the SDK's ObjectSet identity: it uses a WeakMap to serialize
// operands of union/intersect/subtract. Wrap methods only, never the set itself.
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
  let active: ReturnType<typeof subscribe> | undefined;
  void (async () => {
    let error = 'SubscriptionConnectionFailed';
    try {
      const definition = await metadata();
      if (cancelled) return;
      const type = { apiName, properties: definition.properties };
      const names = requested.map(name => interfaceFieldName(name, type));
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

type Limits = { rid?: string; ambiguous: Set<string>; qualified: Set<string> };

function indexInterfaces(metadata: InterfaceSchema) {
  const index = new Map<string, Limits>();
  for (const type of Object.values(metadata.interfaceTypes)) {
    if (index.has(type.apiName)) throw new TypeError('Duplicate interface metadata');
    index.set(type.apiName, { rid: type.rid, ambiguous: new Set(), qualified: new Set() });
  }
  for (const { interfaceType, key, reason } of interfaceKeyConflicts(metadata)) {
    const limits = index.get(interfaceType)!;
    limits.ambiguous.add(key);
    limits.qualified.add(key);
    // A short, unqualified declaration can also collide when the SDK adds
    // its namespace to HTTP projections and predicates. Grouping uses it as-is.
    if (reason === 'runtime-strips-namespace') limits.qualified.add(key.slice(key.lastIndexOf('.') + 1));
  }
  return index;
}

function predicateKey(clause: unknown, invalid: Set<string>): string | undefined {
  if (!clause || typeof clause !== 'object') return;
  for (const [key, value] of Object.entries(clause)) {
    if (invalid.has(key)) return key;
    if (key === '$not' || key === '$and' || key === '$or') {
      for (const child of Array.isArray(value) ? value : [value]) {
        const bad = predicateKey(child, invalid);
        if (bad !== undefined) return bad;
      }
    }
  }
}

function projectionKey(fields: unknown, invalid: Set<string>): string | undefined {
  return Array.isArray(fields) && fields.length
    ? fields.find(key => invalid.has(key)) : invalid.values().next().value;
}

function checkMethods(set: object, interfaceType: string, { ambiguous, qualified }: Limits) {
  for (const op of ['where', 'nearestNeighbors', 'fetchPage', 'fetchPageWithErrors', 'asyncIter', 'aggregate']) {
    const method = Reflect.get(set, op);
    if (typeof method !== 'function') continue;
    Reflect.set(set, op, new Proxy(method, {
      apply(target, receiver, args) {
        const options = args[0];
        let property: string | undefined;
        if (op === 'where') property = predicateKey(options, qualified);
        else if (op === 'nearestNeighbors') property = ambiguous.has(args[2]) ? args[2] : undefined;
        else if (op === 'aggregate') {
          property = Object.keys(options?.$groupBy ?? {}).find(key => ambiguous.has(key))
            ?? Object.keys(options?.$select ?? {}).map(key => key.slice(0, key.lastIndexOf(':'))).find(key => ambiguous.has(key));
        } else {
          property = projectionKey(options?.$select, qualified)
            ?? Object.keys(options?.$orderBy ?? {}).find(key => qualified.has(key));
        }
        if (property === undefined) return Reflect.apply(target, receiver, args);
        const error = Object.assign(new Error('Ambiguous interface property: ' + interfaceType + '.' + property),
          { name: 'AmbiguousInterfaceProperty', interfaceType, property });
        if (op === 'fetchPageWithErrors') return Promise.resolve({ error });
        if (op === 'asyncIter') return (async function* () { throw error; })();
        if (op === 'where' || op === 'nearestNeighbors') throw error;
        return Promise.reject(error);
      },
    }));
  }
}

/**
 * For existing generated SDKs, check keys before the client converts them to
 * indistinguishable wire names. Supply canonical fullMetadata from the same
 * ontology and branch. Also enables namespaced subscription projections.
 */
export function withCheckedInterfaces<T extends (...args: never[]) => unknown>(
  client: T, metadata: InterfaceSchema,
): T {
  return decorateClient(client, undefined, indexInterfaces(metadata));
}


/**
 * Opt an OSDK client or hydration function into namespaced subscription
 * selection. Its SDK instance owns metadata, auth and socket creation.
 * The Node adapter alone supplies the optional listener hook.
 */
export function withInterfaceSubscriptions<T extends (...args: never[]) => unknown>(
  client: T, adaptListener?: (listener: object) => object,
): T {
  return decorateClient(client, adaptListener);
}

function decorateClient<T extends (...args: never[]) => unknown>(
  client: T, adaptListener?: (listener: object) => object, index?: Map<string, Limits>,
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
    const def = Reflect.get(value, '$objectSetInternals')?.def;
    const limits = def?.type === 'interface' ? index?.get(def.apiName) : undefined;
    if (index && def?.type === 'interface') {
      const rid = def.internalDoNotUseMetadata?.rid;
      if (!limits || (rid && limits.rid && rid !== limits.rid)) {
        throw Object.assign(new Error('Missing or mismatched interface metadata: ' + def.apiName),
          { name: 'InterfaceMetadataMissing' });
      }
      if (limits.ambiguous.size) checkMethods(value, def.apiName, limits);
    }
    value.subscribe = new Proxy(value.subscribe, {
      apply(target, receiver, args) {
        if (adaptListener) args[0] = adaptListener(args[0]);
        const options = args[1];
        if (limits && projectionKey(options?.properties, limits.ambiguous) !== undefined) {
          let cancelled = false;
          queueMicrotask(() => {
            if (!cancelled) {
              try {
                args[0].onError?.({ subscriptionClosed: true, error: [{ error: 'AmbiguousInterfaceProperty', args: [] }] });
              } catch { /* Isolate terminal listener errors as in projectSubscription. */ }
            }
          });
          return { async unsubscribe() { cancelled = true; } };
        }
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
