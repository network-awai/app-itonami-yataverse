import { record } from './object-set-validation.mts';
import { pageIterable } from './query.mts';
import { selectOntologyQueryVersion } from './streaming-query.mts';
import { StoreError } from './store.mts';

type QueryTypeIdentity = { apiName: string; rid: string; version?: string; publishedAt?: string };
type QueryTypeMetadata = Record<string, unknown>;
type Entry = QueryTypeIdentity & { metadata(): QueryTypeMetadata | undefined };
type Collection = { entries: Entry[]; missingSemanticVersion?: 'first' | 'last' };
type CatalogRoute = { kind: 'list'; method: 'GET' } | { kind: 'batch'; method: 'POST' };

export function queryTypeCatalogRoute(parts: string[], method: string): CatalogRoute | undefined {
  if (parts[0] !== 'queryTypes') return;
  if (parts.length === 1) return { kind: 'list', method: 'GET' };
  if (parts.length === 2 && parts[1] === 'getByRidBatch' && method === 'POST') return { kind: 'batch', method: 'POST' };
}

export function queryTypeEntries<T extends QueryTypeIdentity>(
  definitions: Iterable<T>, metadata: (definition: T) => QueryTypeMetadata | undefined,
): Entry[] {
  return Array.from(definitions, definition => {
    const { apiName, rid, version, publishedAt } = definition;
    return { apiName, rid, version, publishedAt, metadata: () => metadata(definition) };
  });
}

export function validateQueryTypeCatalogQuery(route: CatalogRoute, url: URL) {
  const allowed = new Set(['branch', 'preview', 'sdkPackageRid', 'sdkVersion', 'transactionId']);
  if (route.kind === 'list') {
    allowed.add('pageSize');
    allowed.add('pageToken');
  }
  for (const [name, value] of url.searchParams) {
    if (!allowed.has(name) || !value || url.searchParams.getAll(name).length !== 1
        || (name === 'preview' && value !== 'true' && value !== 'false')) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter', { parameter: name });
    }
  }
}

const queryRid = /^ri\.function-registry\.(?:[a-z0-9][a-z0-9-]*)?\.function\.[a-zA-Z0-9._-]+$/;

export function queryTypeBatchRequest(body: unknown) {
  const invalid = (parameter: string): never => {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBatchRequest', { parameter, maximumBatchSize: 100 });
  };
  if (!record(body) || Object.keys(body).length !== 1 || !Array.isArray(body.requests)
      || body.requests.length < 1 || body.requests.length > 100) return invalid('requests');
  return body.requests.map((request, index) => {
    if (!record(request) || Object.keys(request).some(key => key !== 'queryTypeRid' && key !== 'functionVersion')
        || typeof request.queryTypeRid !== 'string' || !queryRid.test(request.queryTypeRid)) {
      return invalid(`requests[${index}].queryTypeRid`);
    }
    const { queryTypeRid: rid, functionVersion: version } = request;
    if (version !== undefined && (typeof version !== 'string' || !version.trim())) {
      return invalid(`requests[${index}].functionVersion`);
    }
    return { rid, version };
  });
}

function queryTypesByName(sources: Collection[]) {
  const visible = new Map<string, Collection>();
  for (const { entries, missingSemanticVersion } of sources) {
    const names = new Map<string, Entry[]>();
    for (const entry of entries) {
      if (visible.has(entry.apiName)) continue;
      const versions = names.get(entry.apiName) ?? [];
      versions.push(entry);
      names.set(entry.apiName, versions);
    }
    for (const [name, versions] of names) visible.set(name, { entries: versions, missingSemanticVersion });
  }
  return visible;
}

function select(name: string, { entries, missingSemanticVersion }: Collection, version?: string) {
  const chosen = selectOntologyQueryVersion(entries, name, version);
  return (chosen ?? (version === undefined && missingSemanticVersion
    ? entries.at(missingSemanticVersion === 'last' ? -1 : 0) : undefined))?.metadata();
}

export function queryTypeLookup(sources: Collection[]) {
  const visible = queryTypesByName(sources);
  return (name: string, version?: string) => {
    const versions = visible.get(name);
    return versions && select(name, versions, version);
  };
}

export function* queryTypeMetadataEntries(sources: Collection[]): Iterable<[string, QueryTypeMetadata]> {
  const visible = queryTypesByName(sources);
  for (const name of [...visible.keys()].sort()) {
    const metadata = select(name, visible.get(name)!);
    if (metadata !== undefined) yield [name, metadata];
  }
}

export function readQueryTypeCatalog(
  sources: Collection[], url: URL, scope: readonly unknown[], requests?: ReturnType<typeof queryTypeBatchRequest>,
) {
  if (requests) {
    const visible = queryTypesByName(sources);
    const byRid = new Map<string, Collection>();
    for (const { entries, missingSemanticVersion } of visible.values()) {
      for (const entry of entries) {
        const matches = byRid.get(entry.rid) ?? { entries: [], missingSemanticVersion };
        matches.entries.push(entry);
        byRid.set(entry.rid, matches);
      }
    }
    return { data: requests.flatMap(({ rid, version }) => {
      const matches = byRid.get(rid);
      if (!matches) return [];
      const name = matches.entries[0].apiName;
      if (matches.entries.some(entry => entry.apiName !== name)) {
        throw new StoreError(503, 'UNAVAILABLE', 'QueryTypeRidAmbiguous', { queryTypeRid: rid });
      }
      const metadata = select(name, matches, version);
      return metadata === undefined ? [] : [metadata];
    }) };
  }
  function* items() {
    for (const [, metadata] of queryTypeMetadataEntries(sources)) yield metadata;
  }
  const size = url.searchParams.get('pageSize') ?? '100';
  return pageIterable(items(), size, url.searchParams.get('pageToken'), [...scope, size]);
}
