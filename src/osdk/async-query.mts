import { StoreError } from './store.mts';
import {
  functionDataEvent, functionErrorEvent, queryNotFound, selectOntologyQueryVersion, selectStreamingQuery,
  type OntologyQuerySelection, type QuerySelection,
} from './streaming-query.mts';

type QueryDataType = Readonly<{ type: string; [key: string]: unknown }>;
type QueryParameter = Readonly<{ dataType: QueryDataType; required?: boolean; description?: string }>;

type FunctionDefinition = {
  readonly apiName: string;
  readonly rid: string;
  readonly version: string;
  readonly description?: string;
  readonly displayName?: string;
  readonly typeReferences?: Readonly<Record<string, QueryDataType>>;
  readonly publishedAt?: string;
  readonly ontology?: string;
  readonly branch?: string;
  readonly parameters: Readonly<Record<string, QueryParameter>>;
};

/** A published TypeScript Function supplied by the trusted server entry point. */
export interface AsyncQuery extends FunctionDefinition {
  readonly elementType: QueryDataType;
  execute(parameters: Readonly<Record<string, unknown>>, signal: AbortSignal): AsyncIterable<unknown>;
}

export interface QueryFunction extends FunctionDefinition {
  readonly output: QueryDataType;
  execute(parameters: Readonly<Record<string, unknown>>, signal: AbortSignal): unknown | Promise<unknown>;
}

export type HostedQuery = AsyncQuery | QueryFunction;

export function isAsyncQuery(query: HostedQuery): query is AsyncQuery {
  return 'elementType' in query;
}

const defaultVersion = { latestVersionResolution: 'SEMANTIC_VERSION' } as const;

function branchKey(branch: string | undefined) {
  return branch === 'main' || branch === 'master' ? undefined : branch;
}

export function registerHostedQueries(queries: readonly HostedQuery[]) {
  const registrations = new Map<string, HostedQuery[]>();
  for (const query of queries) {
    if (!/^[A-Za-z_][A-Za-z0-9_-]{0,127}$/.test(query.apiName)
      || !query.rid.startsWith('ri.function-registry.') || !query.version
      || typeof query.execute !== 'function' || !(isAsyncQuery(query) ? query.elementType : query.output)?.type || !query.parameters) {
      throw new Error(`Invalid Function registration: ${query.apiName}`);
    }
    const versions = registrations.get(query.apiName) ?? [];
    if (versions.some(other => other.ontology === query.ontology && branchKey(other.branch) === branchKey(query.branch)
      && other.version === query.version)) {
      throw new Error(`Duplicate Function registration: ${query.apiName} ${query.version}`);
    }
    versions.push(query);
    registrations.set(query.apiName, versions);
  }
  function scopedVersions(apiName: string, ontology: readonly (string | undefined)[], branch?: string) {
    const candidates = (registrations.get(apiName) ?? []).filter(query =>
      ontology.includes(query.ontology) && branchKey(query.branch) === branchKey(branch));
    const versions = new Set(candidates.map(query => query.version));
    if (versions.size !== candidates.length) {
      throw new StoreError(503, 'UNAVAILABLE', 'StreamingQueryRegistrationInvalid', { queryApiName: apiName });
    }
    return candidates;
  }
  return {
    ontologyCatalog(identities: readonly string[], branch?: string) {
      return Array.from(registrations.keys()).flatMap(name => scopedVersions(name, identities, branch));
    },
    catalog: queries.filter(query => branchKey(query.branch) === undefined)
      .map(query => ({ ...hostedQueryMetadata(query), publishedAt: query.publishedAt })),
    get(
      ontology: readonly (string | undefined)[], apiName: string, branch?: string,
      selection: QuerySelection | OntologyQuerySelection = defaultVersion,
    ) {
      const candidates = scopedVersions(apiName, ontology, branch);
      if (!candidates.length) return undefined;
      const query = 'kind' in selection ? selectOntologyQueryVersion(candidates, apiName, selection)
        : selectStreamingQuery(candidates, apiName, selection);
      if (!query) throw queryNotFound(apiName);
      return query;
    },
  };
}

export type HostedQueryRegistry = ReturnType<typeof registerHostedQueries>;

export function hostedQueryMetadata(query: HostedQuery) {
  const { apiName, rid, version, description = '', displayName, typeReferences, parameters } = query;
  const output = isAsyncQuery(query) ? { type: 'array', subType: query.elementType } : query.output;
  return { apiName, rid, version, description, displayName, typeReferences, parameters, output };
}

export function hostedOntologyQueryType(query: HostedQuery) {
  return { ...hostedQueryMetadata(query), typeReferences: query.typeReferences ?? {} };
}

export function asyncQueryNeedsStreaming(query: AsyncQuery): never {
  throw new StoreError(400, 'INVALID_ARGUMENT', 'StreamingQueryRequiresStreamingExecute', { queryApiName: query.apiName });
}

export function requireQueryParameters(query: HostedQuery, parameters: Record<string, unknown>) {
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

}

export async function executeQueryFunction(
  query: HostedQuery, parameters: Record<string, unknown>, signal: AbortSignal = new AbortController().signal,
) {
  if (isAsyncQuery(query)) asyncQueryNeedsStreaming(query);
  requireQueryParameters(query, parameters);
  try {
    const value = await query.execute(parameters, signal);
    return { value: value ?? null };
  } catch {
    throw new StoreError(500, 'INTERNAL', 'QueryRuntimeError');
  }
}

/** Pull one Function value per event and cancel the producer if the consumer leaves. */
export function streamAsyncQuery(
  query: AsyncQuery, parameters: Record<string, unknown>, requestSignal?: AbortSignal,
): ReadableStream<Uint8Array> {
  requireQueryParameters(query, parameters);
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

/** Async iterables emit batches. A normal Function emits its whole result once. */
export async function hostedQueryEvents(
  query: HostedQuery, parameters: Record<string, unknown>, signal?: AbortSignal,
): Promise<string | ReadableStream<Uint8Array>> {
  if (isAsyncQuery(query)) return streamAsyncQuery(query, parameters, signal);
  try {
    return functionDataEvent((await executeQueryFunction(query, parameters, signal)).value);
  } catch (failure) {
    if (!(failure instanceof StoreError) || failure.errorName !== 'QueryRuntimeError') throw failure;
    return functionErrorEvent(failure.errorCode, failure.errorName);
  }
}
