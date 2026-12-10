import { loadObjectLinksPage, loadObjectsPage } from '../../src/osdk/object-set-reads.mts';
import { aggregate, evaluateObjectSet } from '../../src/osdk/query.mts';
import { field, record, scalar, supportsObjectSet } from '../../src/osdk/object-set-validation.mts';
import { StoreError, type OntologyStore } from '../../src/osdk/store.mts';

type Json = Record<string, any>;
type ReadBody = (request: Request, limit: number) => Promise<Uint8Array | null>;

const readOperations = ['loadObjects', 'loadObjectsMultipleObjectTypes', 'loadObjectsOrInterfaces', 'aggregate', 'loadLinks'] as const;
export type ObjectSetRead = typeof readOperations[number];
type ObjectSetOperation = ObjectSetRead | 'createTemporary';

export function objectSetRead(parts: string[]): ObjectSetRead | undefined {
  if (parts.length !== 2 || parts[0] !== 'objectSets') return undefined;
  return readOperations.find((operation) => operation === parts[1]);
}

export function usesInterfaceObjectSet(set: Json): boolean {
  switch (set.type) {
    case 'interfaceBase': case 'interfaceLinkSearchAround': return true;
    case 'filter': case 'searchAround': case 'asType': case 'asBaseObjectTypes':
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

function supportsLoadOptions(body: Json): boolean {
  return (body.select === undefined || (Array.isArray(body.select) && body.select.every((name) => typeof name === 'string')))
    && (body.selectV2 === undefined || (Array.isArray(body.selectV2)
      && body.selectV2.every((entry) => record(entry) && entry.type === 'property' && typeof entry.apiName === 'string')))
    && (body.orderBy === undefined || (record(body.orderBy) && Array.isArray(body.orderBy.fields)
      && body.orderBy.fields.every((entry: unknown) => record(entry) && typeof entry.field === 'string'
        && (entry.direction === undefined || ['ASC', 'DESC', 'asc', 'desc'].includes(entry.direction)))))
    && (body.snapshot === undefined || typeof body.snapshot === 'boolean')
    && (body.loadPropertySecurities === undefined || body.loadPropertySecurities === false)
    && body.defaultLoadLevel === undefined;
}

function supportsGroup(spec: unknown): boolean {
  if (!record(spec) || !field(spec)) return false;
  switch (spec.type) {
    case 'exact': return (spec.defaultValue === undefined || scalar(spec.defaultValue))
      && (spec.maxGroupCount === undefined || (Number.isInteger(spec.maxGroupCount) && spec.maxGroupCount >= 0));
    case 'fixedWidth': return typeof spec.fixedWidth === 'number' && Number.isFinite(spec.fixedWidth) && spec.fixedWidth > 0;
    case 'ranges': return Array.isArray(spec.ranges) && spec.ranges.every((range: unknown) => record(range)
      && (range.startValue === undefined || scalar(range.startValue))
      && (range.endValue === undefined || scalar(range.endValue)));
    default: return false;
  }
}

export async function readObjectSetRequest(request: Request, url: URL, operation: ObjectSetOperation, readBody: ReadBody): Promise<Json> {
  if (operation !== 'createTemporary' && !supportsReadQuery(url)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
  }
  const bytes = await readBody(request, 32 * 1024);
  if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  }
  if (!record(body) || !supportsObjectSet(body.objectSet)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedObjectSet');
  }
  if (operation === 'createTemporary') return body;
  if (body.pageSize !== undefined && (!Number.isInteger(body.pageSize) || body.pageSize < 1 || body.pageSize > 10_000)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageSize');
  }
  if (body.pageToken !== undefined && typeof body.pageToken !== 'string') {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageToken');
  }
  if (operation === 'aggregate') {
    if ((body.aggregation !== undefined && (!Array.isArray(body.aggregation) || !body.aggregation.every((metric) =>
      record(metric) && (metric.type === 'count' || field(metric))
      && (metric.name === undefined || typeof metric.name === 'string')
      && (metric.approximatePercentile === undefined || (typeof metric.approximatePercentile === 'number'
        && metric.approximatePercentile >= 0 && metric.approximatePercentile <= 1)))))
      || (body.groupBy !== undefined && (!Array.isArray(body.groupBy) || !body.groupBy.every(supportsGroup)))) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedAggregation');
    }
  } else if (operation !== 'loadLinks' && !supportsLoadOptions(body)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedObjectSet');
  }
  return body;
}

export function queryObjectSet(store: OntologyStore, operation: ObjectSetRead, body: Json, path: string, materialize = false): Json {
  const result = evaluateObjectSet(body.objectSet, { store, temporary: new Map() });
  if (operation === 'aggregate') return aggregate(result, store.model, body);
  if (operation === 'loadLinks') return loadObjectLinksPage(store.model, store, result.hits, body, path);
  return loadObjectsPage(store.model, result, body, path, operation, materialize);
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
      case 'filter': case 'searchAround': case 'interfaceLinkSearchAround': case 'asType': case 'asBaseObjectTypes': {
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
