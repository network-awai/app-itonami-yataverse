import { StoreError } from './store.mts';
import { functionDataEvent, functionErrorEvent, queryNotFound, selectStreamingQuery, type QuerySelection } from './streaming-query.mts';

type QueryDataType = Readonly<{ type: string; [key: string]: unknown }>;
type QueryParameter = Readonly<{ dataType: QueryDataType; required?: boolean; description?: string }>;

/** A published TypeScript Function supplied by the trusted server entry point. */
export interface AsyncQuery {
  readonly apiName: string;
  readonly rid: string;
  readonly version: string;
  readonly description?: string;
  readonly publishedAt?: string;
  readonly ontology?: string;
  readonly branch?: string;
  readonly parameters: Readonly<Record<string, QueryParameter>>;
  readonly elementType: QueryDataType;
  execute(parameters: Readonly<Record<string, unknown>>, signal: AbortSignal): AsyncIterable<unknown>;
}

const defaultVersion = { latestVersionResolution: 'SEMANTIC_VERSION' } as const;

function branchKey(branch: string | undefined) {
  return branch === 'main' || branch === 'master' ? undefined : branch;
}

export function registerAsyncQueries(queries: readonly AsyncQuery[]) {
  const registrations = new Map<string, AsyncQuery[]>();
  for (const query of queries) {
    if (!/^[A-Za-z_][A-Za-z0-9_-]{0,127}$/.test(query.apiName)
      || !query.rid.startsWith('ri.function-registry.') || !query.version
      || typeof query.execute !== 'function' || !query.elementType?.type || !query.parameters) {
      throw new Error(`Invalid streaming Function registration: ${query.apiName}`);
    }
    const versions = registrations.get(query.apiName) ?? [];
    if (versions.some(other => other.ontology === query.ontology && branchKey(other.branch) === branchKey(query.branch)
      && other.version === query.version)) {
      throw new Error(`Duplicate streaming Function registration: ${query.apiName} ${query.version}`);
    }
    versions.push(query);
    registrations.set(query.apiName, versions);
  }
  return {
    get(ontology: readonly (string | undefined)[], apiName: string, branch?: string, selection: QuerySelection = defaultVersion) {
      const scoped = registrations.get(apiName)?.filter(query => ontology.includes(query.ontology));
      if (!scoped?.length) return undefined;
      const candidates = scoped.filter(query => branchKey(query.branch) === branchKey(branch));
      if (!candidates.length) return undefined;
      const registeredVersions = new Set(candidates.map(entry => entry.version));
      if (registeredVersions.size !== candidates.length) {
        throw new StoreError(503, 'UNAVAILABLE', 'StreamingQueryRegistrationInvalid', { queryApiName: apiName });
      }
      const query = selectStreamingQuery(candidates, apiName, selection);
      if (!query) throw queryNotFound(apiName);
      return query;
    },
  };
}

export type AsyncQueryRegistry = ReturnType<typeof registerAsyncQueries>;

export function asyncQueryMetadata(query: AsyncQuery) {
  const { apiName, rid, version, description = '', parameters, elementType } = query;
  return { apiName, rid, version, description, parameters, output: { type: 'array', subType: elementType } };
}

export function asyncQueryNeedsStreaming(query: AsyncQuery): never {
  throw new StoreError(400, 'INVALID_ARGUMENT', 'StreamingQueryRequiresStreamingExecute', { queryApiName: query.apiName });
}

/** Pull one Function value per event and cancel the producer if the consumer leaves. */
export function streamAsyncQuery(
  query: AsyncQuery, parameters: Record<string, unknown>, requestSignal?: AbortSignal,
): ReadableStream<Uint8Array> {
  for (const [name, parameter] of Object.entries(query.parameters)) {
    if (parameter.required && !Object.hasOwn(parameters, name)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidQueryParameters', { parameter: name });
    }
  }
  for (const name of Object.keys(parameters)) {
    if (!Object.hasOwn(query.parameters, name)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidQueryParameters', { parameter: name });
    }
  }

  const abort = new AbortController();
  const encoder = new TextEncoder();
  let iterator: AsyncIterator<unknown> | undefined;
  let detach = () => {};
  function stop(reason?: unknown) {
    if (abort.signal.aborted) return;
    detach();
    abort.abort(reason);
    // Some iterators finish asynchronously after an in-flight next() has settled.
    // A disconnected consumer must not have to wait for that cleanup.
    void Promise.resolve().then(() => iterator?.return?.()).catch(() => {});
  }

  return new ReadableStream<Uint8Array>({
    start(controller) {
      if (!requestSignal) return;
      const onAbort = () => {
        stop(requestSignal.reason);
        controller.close();
      };
      if (requestSignal.aborted) onAbort();
      else {
        requestSignal.addEventListener('abort', onAbort, { once: true });
        detach = () => requestSignal.removeEventListener('abort', onAbort);
      }
    },
    async pull(controller) {
      try {
        iterator ??= query.execute(parameters, abort.signal)[Symbol.asyncIterator]();
        const entry = await iterator.next();
        if (abort.signal.aborted) return;
        if (entry.done) {
          detach();
          controller.close();
        } else {
          controller.enqueue(encoder.encode(functionDataEvent([entry.value])));
        }
      } catch {
        if (abort.signal.aborted) return;
        controller.enqueue(encoder.encode(functionErrorEvent('INTERNAL', 'QueryRuntimeError')));
        controller.close();
        stop();
      }
    },
    cancel(reason) {
      stop(reason);
    },
  }, { highWaterMark: 0 });
}
