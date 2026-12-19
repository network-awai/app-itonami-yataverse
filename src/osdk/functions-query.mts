import { StoreError } from './store.mts';
import {
  parseStreamingQueryRequest, requireStreamingQueryPreview, selectStreamingQuery, type QuerySelection,
} from './streaming-query.mts';

export const FUNCTIONS_READ_SCOPE = 'api:functions-read';
const routePattern = /^\/api\/v2\/functions\/queries\/([A-Za-z0-9_-]+)(\/(?:execute|executeAsync))?$/;
const commonQuery = ['preview', 'sdkPackageRid', 'sdkVersion'];
const selectionFields = ['version', 'includePrerelease', 'latestVersionResolution'];
const previewFields = new Set(commonQuery);
const byNameFields = new Set([...commonQuery, ...selectionFields]);
const byRidFields = new Set([...commonQuery, 'rid', 'version', 'includePrerelease']);
const executeFields = new Set([...commonQuery, 'transactionId']);

type QueryMetadata = {
  apiName: string;
  rid: string;
  version?: string;
  publishedAt?: string;
  output: unknown;
  parameters?: unknown;
  description?: string;
  displayName?: string;
  typeReferences?: unknown;
};

export function functionsQueryRoute(path: string, method = 'GET') {
  if (method === 'POST' && path === '/api/v2/functions/queries/executeAsyncV2') {
    return { kind: 'executeAsync', method: 'POST', apiName: undefined } as const;
  }
  const match = routePattern.exec(path);
  if (!match) return undefined;
  const apiName = match[1];
  if (match[2] === '/executeAsync') return { kind: 'executeAsync', method: 'POST', apiName } as const;
  if (match[2]) return { kind: 'execute', method: 'POST', apiName } as const;
  if (apiName === 'getByRidBatch') return { kind: 'batch', method: 'POST' } as const;
  if (apiName === 'getByRid') return { kind: 'rid', method: 'GET' } as const;
  return { kind: 'name', method: 'GET', apiName } as const;
}

export type FunctionsQueryRoute = NonNullable<ReturnType<typeof functionsQueryRoute>>;

export function requireFunctionsQueryPreview(route: FunctionsQueryRoute, url: URL) {
  switch (route.kind) {
    case 'executeAsync':
    case 'execute': return requireStreamingQueryPreview(url, executeFields);
    case 'name': return requireStreamingQueryPreview(url, byNameFields);
    case 'rid': return requireStreamingQueryPreview(url, byRidFields);
    case 'batch': return requireStreamingQueryPreview(url, previewFields);
  }
}

function requireRid(value: unknown) {
  if (typeof value !== 'string' || !/^ri\.function-registry\.[a-zA-Z0-9_-]+\.function\.[a-zA-Z0-9_-]+$/.test(value)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidFunctionRid', { parameter: 'rid' });
  }
  return value;
}

// In V2 the identifier is a tagged union. Never fall back from an unknown
// RID to an API name, or allow a top-level ontology to override the tag.
export function parseAsyncFunction(apiName: string | undefined, body: unknown) {
  if (apiName !== undefined) return { apiName, rid: undefined, input: parseStreamingQueryRequest(body) };
  const invalid = () => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidExecuteAsyncV2QueryRequest');
  if (!body || typeof body !== 'object' || Array.isArray(body) || 'ontology' in body
      || !('parameters' in body) || !('query' in body)) throw invalid();
  const { query, ...rest } = body;
  if (!query || typeof query !== 'object' || Array.isArray(query) || !('type' in query)) throw invalid();
  if (query.type === 'rid' && 'rid' in query && Object.keys(query).length === 2) {
    const rid = requireRid(query.rid);
    return { apiName: rid, rid, input: parseStreamingQueryRequest(rest, false) };
  }
  if (query.type === 'ontology' && 'apiName' in query && 'ontology' in query && Object.keys(query).length === 3
      && typeof query.apiName === 'string' && /^[A-Za-z0-9_-]+$/.test(query.apiName)
      && typeof query.ontology === 'string' && query.ontology.trim()) {
    return { apiName: query.apiName, rid: undefined, input: parseStreamingQueryRequest({ ...rest, ontology: query.ontology }) };
  }
  throw invalid();
}

export function functionVersionsByRid<T extends { apiName: string; rid?: string }>(entries: Iterable<T>, rid: string) {
  const matched = [...entries].filter(entry => typeof entry?.apiName === 'string'
    && (entry.rid ?? `ri.function-registry.main.function.${entry.apiName.trim()}`) === rid);
  if (new Set(matched.map(entry => entry.apiName)).size > 1
      || new Set(matched.map(entry => 'version' in entry ? entry.version ?? '1.0.0' : '1.0.0')).size !== matched.length) {
    throw new StoreError(503, 'UNAVAILABLE', 'FunctionNameAmbiguous');
  }
  return matched;
}

function parseRidSelection(version: unknown, includePrerelease: unknown) {
  if (includePrerelease !== undefined && typeof includePrerelease !== 'boolean') {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidStreamingExecuteQueryRequest', { field: 'includePrerelease' });
  }
  return parseStreamingQueryRequest({ version, includePrerelease: version === undefined ? includePrerelease : undefined });
}

function parseSelection(search: URLSearchParams, byRid: boolean) {
  const version = search.get('version') ?? undefined;
  const raw = search.get('includePrerelease');
  const includePrerelease = raw === 'true' ? true : raw === 'false' ? false : raw ?? undefined;
  return byRid ? parseRidSelection(version, includePrerelease)
    : parseStreamingQueryRequest({ version, includePrerelease, latestVersionResolution: search.get('latestVersionResolution') ?? undefined });
}

function wireMetadata(entry: QueryMetadata) {
  const { apiName, rid, version = '1.0.0', output, parameters = {}, description, displayName, typeReferences } = entry;
  return { apiName, rid, version, output, parameters, description, displayName, typeReferences };
}

type QueryMetadataRequest = { rid: string; selection: QuerySelection } | { apiName: string; selection: QuerySelection };

function selectMetadata<T extends QueryMetadata>(candidates: T[], request: QueryMetadataRequest) {
  if (candidates.length === 0) return undefined;
  const names = new Set(candidates.map(query => query.rid));
  if (names.size > 1) {
    throw new StoreError(503, 'UNAVAILABLE', 'FunctionNameAmbiguous', { queryApiName: candidates[0].apiName });
  }
  return selectStreamingQuery(candidates, candidates[0].apiName, request.selection);
}

type QueryIdentity = Pick<QueryMetadata, 'apiName' | 'rid'>;

export async function readFunctionsQueryMetadata(
  route: Exclude<FunctionsQueryRoute, { kind: 'execute' | 'executeAsync' }>, url: URL, body: unknown,
  registered: QueryMetadata[], loadPublished: (matches: (entry: QueryIdentity) => boolean) => Promise<QueryMetadata[]> = async () => [],
) {
  async function lookup(request: QueryMetadataRequest) {
    const matches = (entry: QueryIdentity) => 'rid' in request ? entry.rid === request.rid : entry.apiName === request.apiName;
    return selectMetadata(registered.filter(matches), request) ?? selectMetadata(await loadPublished(matches), request);
  }
  if (route.kind === 'batch') {
    if (!Array.isArray(body) || body.length > 100) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBatchRequest', { maximumBatchSize: '100' });
    }
    const requests = body.map(entry => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)
        || Object.keys(entry).some(key => !['rid', 'version', 'includePrerelease'].includes(key))) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBatchRequest');
      }
      return {
        rid: requireRid(entry.rid),
        selection: parseRidSelection(entry.version, entry.includePrerelease),
      };
    });
    const data = [];
    for (const request of requests) {
      const query = await lookup(request);
      if (query) data.push(wireMetadata(query));
    }
    return { data };
  }
  const selection = parseSelection(url.searchParams, route.kind === 'rid');
  const filter = route.kind === 'rid' ? { rid: requireRid(url.searchParams.get('rid')) } : { apiName: route.apiName };
  const query = await lookup({ ...filter, selection });
  if (!query) {
    throw new StoreError(404, 'NOT_FOUND', 'QueryNotFound',
      route.kind === 'name' ? { queryApiName: route.apiName } : filter);
  }
  return wireMetadata(query);
}
