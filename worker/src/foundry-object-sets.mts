import { loadBulkObjectLinks, loadObjectLinksPage, loadObjectsPage, parseBulkObjectLinks, type ObjectSetPagination } from '../../src/osdk/object-set-reads.mts';
import { aggregate, evaluateObjectSet, validAggregationDuration, validateFilterFields, type ReadOntologyStore } from '../../src/osdk/query.mts';
import { field, record, scalar, supportsObjectSet, supportsWhere } from '../../src/osdk/object-set-validation.mts';
import { StoreError, type OntologyStore } from '../../src/osdk/store.mts';

type Json = Record<string, any>;
type ReadBody = (request: Request, limit: number) => Promise<Uint8Array | null>;

const readOperations = ['loadObjects', 'loadObjectsMultipleObjectTypes', 'loadObjectsOrInterfaces', 'aggregate', 'loadLinks'] as const;
export type ObjectSetRead = typeof readOperations[number] | 'searchObjects' | 'aggregateObjects' | 'countObjects' | 'loadLinksByType';
type ObjectSetOperation = typeof readOperations[number] | 'createTemporary';

export function objectSetRead(parts: string[]): typeof readOperations[number] | undefined {
  if (parts.length !== 2 || parts[0] !== 'objectSets') return undefined;
  return readOperations.find((operation) => operation === parts[1]);
}

export function usesInterfaceObjectSet(set: Json): boolean {
  switch (set.type) {
    case 'interfaceBase': case 'interfaceLinkSearchAround': return true;
    case 'filter': case 'searchAround': case 'asType': case 'asBaseObjectTypes': case 'withProperties': case 'nearestNeighbors':
      return usesInterfaceObjectSet(set.objectSet);
    case 'union': case 'intersect': case 'subtract':
      return set.objectSets.some(usesInterfaceObjectSet);
    default: return false;
  }
}

export function supportsReadQuery(url: URL, extra: readonly string[] = []): boolean {
  const allowed = new Set(['preview', 'sdkPackageRid', 'sdkVersion', ...extra]);
  return [...url.searchParams].every(([key, value]) => allowed.has(key) && value.length > 0
    && url.searchParams.getAll(key).length === 1 && (key !== 'preview' || value === 'true'));
}

function supportsProjection(body: Json, search = false): boolean {
  return (body.select === undefined || (Array.isArray(body.select) && body.select.every((name) => typeof name === 'string')))
    && (body.selectV2 === undefined || (Array.isArray(body.selectV2)
      && body.selectV2.every((entry) => record(entry) && (
        (entry.type === 'property' && typeof entry.apiName === 'string')
        || (search && ['primaryKeyProperty', 'titleProperty'].includes(entry.type))
      ))));
}

function supportsOrdering(orderBy: unknown): boolean {
  if (record(orderBy) && orderBy.orderType === 'relevance') {
    return orderBy.fields === undefined || (Array.isArray(orderBy.fields) && orderBy.fields.length === 0);
  }
  return orderBy === undefined || (record(orderBy) && Array.isArray(orderBy.fields)
    && orderBy.fields.every((entry: unknown) => record(entry) && typeof entry.field === 'string'
      && (entry.direction === undefined || ['ASC', 'DESC', 'asc', 'desc'].includes(entry.direction))));
}

function supportsLoadOptions(body: Json, operation: ObjectSetOperation): boolean {
  return supportsProjection(body) && supportsOrdering(body.orderBy)
    && (body.snapshot === undefined || typeof body.snapshot === 'boolean')
    && (body.loadPropertySecurities === undefined || body.loadPropertySecurities === false
      || (body.loadPropertySecurities === true && (operation === 'loadObjects' || operation === 'loadObjectsMultipleObjectTypes')))
    && body.defaultLoadLevel === undefined;
}

function supportsGroup(spec: unknown): boolean {
  if (!record(spec) || !field(spec)) return false;
  switch (spec.type) {
    case 'exact': return (spec.defaultValue === undefined || scalar(spec.defaultValue))
      && (spec.includeNullValues === undefined || typeof spec.includeNullValues === 'boolean')
      && (spec.maxGroupCount === undefined || (Number.isInteger(spec.maxGroupCount) && spec.maxGroupCount >= 0));
    case 'fixedWidth': return typeof spec.fixedWidth === 'number' && Number.isFinite(spec.fixedWidth) && spec.fixedWidth > 0;
    case 'duration': return validAggregationDuration(spec);
    case 'ranges': return Array.isArray(spec.ranges) && spec.ranges.every((range: unknown) => record(range)
      && (range.startValue === undefined || scalar(range.startValue))
      && (range.endValue === undefined || scalar(range.endValue)));
    default: return false;
  }
}

async function readObjectSetJson(request: Request, readBody: ReadBody, limit = 32 * 1024): Promise<unknown> {
  const bytes = await readBody(request, limit);
  if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  }
}

function validatePageOptions(body: Json) {
  if (body.pageSize !== undefined && (!Number.isInteger(body.pageSize) || body.pageSize < 1 || body.pageSize > 10_000)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageSize');
  }
  if (body.pageToken !== undefined && typeof body.pageToken !== 'string') {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageToken');
  }
}

const searchFields = new Set([
  'where', 'orderBy', 'pageSize', 'pageToken', 'select', 'selectV2', 'defaultLoadLevel',
  'loadOntologyDefinedDerivedProperties', 'excludeRid', 'snapshot', 'referenceSigningOptions',
]);
const aggregateFields = new Set(['where', 'aggregation', 'groupBy', 'accuracy']);
const aggregationTypes = ['count', 'exactDistinct', 'approximateDistinct', 'min', 'max', 'avg', 'sum', 'approximatePercentile'];

function searchWhere(where: Json): Json {
  if (where.type === 'and' || where.type === 'or') return { ...where, value: where.value.map(searchWhere) };
  if (where.type === 'not') return { ...where, value: searchWhere(where.value) };
  return where.type === 'startsWith' ? { ...where, type: 'containsAllTermsInOrderPrefixLastTerm' } : where;
}

function supportsMetric(metric: unknown, direct: boolean): boolean {
  if (!record(metric) || !aggregationTypes.includes(metric.type) || (metric.type !== 'count' && !field(metric))
      || (metric.name !== undefined && typeof metric.name !== 'string')
      || (metric.direction !== undefined && !['ASC', 'DESC', 'asc', 'desc'].includes(metric.direction))) return false;
  const percentile = metric.approximatePercentile;
  if (percentile === undefined) return !direct || metric.type !== 'approximatePercentile';
  return typeof percentile === 'number' && percentile >= 0 && percentile <= 1;
}

function validateAggregateOptions(body: Json, direct = false) {
  if ((body.aggregation !== undefined && (!Array.isArray(body.aggregation) || !body.aggregation.every(metric => supportsMetric(metric, direct))))
    || (body.groupBy !== undefined && (!Array.isArray(body.groupBy) || !body.groupBy.every(supportsGroup)))
    || (body.accuracy !== undefined && !['REQUIRE_ACCURATE', 'ALLOW_APPROXIMATE'].includes(body.accuracy))) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedAggregation');
  }
}

export async function readAggregateObjectsRequest(request: Request, url: URL, objectType: string, readBody: ReadBody): Promise<Json> {
  if (!supportsReadQuery(url)) throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
  const body = await readObjectSetJson(request, readBody);
  if (!record(body) || Object.keys(body).some(key => !aggregateFields.has(key))) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidAggregateObjectsRequest');
  }
  if (body.where !== undefined && !supportsWhere(body.where, 1)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedSearchFilter');
  }
  validateAggregateOptions(body, true);
  const base = { type: 'base', objectType };
  const { where, ...options } = body;
  return { ...options, objectSet: where ? { type: 'filter', objectSet: base, where: searchWhere(where) } : base };
}

export async function readCountObjectsRequest(request: Request, url: URL, objectType: string, readBody: ReadBody): Promise<Json> {
  if (!supportsReadQuery(url)) throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
  if (request.body && (await readBody(request, 1))?.byteLength !== 0) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidCountObjectsRequest');
  }
  return { objectSet: { type: 'base', objectType } };
}

export async function readBulkObjectLinksRequest(request: Request, url: URL, objectType: string, readBody: ReadBody) {
  const bulkLinks = parseBulkObjectLinks(await readObjectSetJson(request, readBody, 1024 * 1024), url);
  return { bulkLinks, objectSet: { type: 'base', objectType } };
}

export async function readSearchObjectsRequest(request: Request, url: URL, objectType: string, readBody: ReadBody): Promise<Json> {
  const inMemory = url.searchParams.get('executeInMemoryOnly');
  if (!supportsReadQuery(url, ['executeInMemoryOnly']) || (inMemory !== null && !['true', 'false'].includes(inMemory))) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
  }
  const body = await readObjectSetJson(request, readBody);
  if (!record(body) || Object.keys(body).some(key => !searchFields.has(key))) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidSearchObjectsRequest');
  }
  validatePageOptions(body);
  if (body.where !== undefined && !supportsWhere(body.where, 1, 3)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedSearchFilter');
  }
  if (!supportsOrdering(body.orderBy) || (body.orderBy?.orderType !== undefined && body.orderBy.orderType !== 'fields')) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedSearchOrdering');
  }
  if (!supportsProjection(body, true) || (body.select?.length && body.selectV2?.length)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidSearchProjection');
  }
  const flags = ['loadOntologyDefinedDerivedProperties', 'excludeRid', 'snapshot'];
  if (flags.some(flag => body[flag] !== undefined && typeof body[flag] !== 'boolean')
      || (body.defaultLoadLevel !== undefined && (!record(body.defaultLoadLevel) || body.defaultLoadLevel.type !== 'noLoadLevel'))
      || body.referenceSigningOptions !== undefined) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedSearchOption');
  }
  const base = { type: 'base', objectType };
  const { where, ...options } = body;
  return { ...options, objectSet: where ? { type: 'filter', objectSet: base, where: searchWhere(where) } : base };
}

export async function readObjectSetRequest(request: Request, url: URL, operation: ObjectSetOperation, readBody: ReadBody): Promise<Json> {
  if (operation !== 'createTemporary' && !supportsReadQuery(url)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
  }
  const body = await readObjectSetJson(request, readBody);
  if (!record(body) || !supportsObjectSet(body.objectSet)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedObjectSet');
  }
  if (operation === 'createTemporary') return body;
  validatePageOptions(body);
  if (operation === 'aggregate') {
    validateAggregateOptions(body);
  } else if (operation !== 'loadLinks' && !supportsLoadOptions(body, operation)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedObjectSet');
  }
  return body;
}

export function validateSearchFields(store: ReadOntologyStore, objectSet: Json): void {
  if (objectSet.type === 'filter' && objectSet.objectSet.type === 'base') {
    validateFilterFields(objectSet.where, store.type(objectSet.objectSet.objectType));
  }
}

export function queryObjectSet(store: OntologyStore, operation: ObjectSetRead, body: Json, pagination: ObjectSetPagination, materialize = false): Json {
  if (operation === 'loadLinksByType') return loadBulkObjectLinks(store.model, store, body.objectSet.objectType, body.bulkLinks, pagination);
  if (operation === 'searchObjects' || operation === 'aggregateObjects') validateSearchFields(store, body.objectSet);
  const result = evaluateObjectSet(body.objectSet, { store, temporary: new Map() });
  if (operation === 'countObjects') return { count: result.hits.length };
  if (operation === 'aggregate' || operation === 'aggregateObjects') return aggregate(result, store.model, body);
  if (operation === 'loadLinks') {
    const path = typeof pagination === 'string' ? pagination : pagination.previousPath;
    return loadObjectLinksPage(store.model, store, result.hits, body, path);
  }
  return loadObjectsPage(store.model, result, body, pagination, operation, materialize);
}

export async function resolveObjectSetReferences(
  objectSet: Json, load: (rid: unknown) => Promise<Json>, onlyObjectType?: string,
): Promise<Json> {
  const references = new Map<string, Json>();
  let visited = 0;
  async function resolve(set: Json, depth: number): Promise<Json> {
    if (depth > 12 || ++visited > 2048) throw new StoreError(400, 'INVALID_ARGUMENT', 'ObjectSetTooComplex');
    switch (set.type) {
      case 'reference': {
        let definition = references.get(set.reference);
        if (!definition) {
          if (references.size >= 8) throw new StoreError(400, 'INVALID_ARGUMENT', 'TooManyObjectSetReferences');
          definition = await load(set.reference);
          if (!supportsObjectSet(definition)) throw new StoreError(503, 'UNAVAILABLE', 'TemporaryObjectSetsUnavailable');
          references.set(set.reference, definition);
        }
        // References have their own lifetime, even when another set refers to them.
        return resolve(definition, depth + 1);
      }
      case 'filter': case 'searchAround': case 'interfaceLinkSearchAround': case 'asType': case 'asBaseObjectTypes': case 'withProperties': case 'nearestNeighbors': {
        const inner = await resolve(set.objectSet, depth + 1);
        return inner === set.objectSet ? set : { ...set, objectSet: inner };
      }
      case 'union': case 'intersect': case 'subtract': {
        const [base, reference] = set.objectSets;
        if (onlyObjectType && set.type === 'intersect' && set.objectSets.length === 2
            && base.type === 'base' && base.objectType === onlyObjectType && reference.type === 'reference') {
          // hydrateObjectSetFromRid uses this intersection to constrain the result type.
          // The snapshot catalog has just this type, including explicitly published roots.
          const resolved = await resolve(reference, depth + 1);
          // Interface sets use the CAR's object types, outside the snapshot metadata catalog.
          return usesInterfaceObjectSet(resolved) ? { ...set, objectSets: [base, resolved] } : resolved;
        }
        const objectSets = [];
        for (const child of set.objectSets) objectSets.push(await resolve(child, depth + 1));
        return { ...set, objectSets };
      }
      default: return set;
    }
  }
  return resolve(objectSet, 0);
}
