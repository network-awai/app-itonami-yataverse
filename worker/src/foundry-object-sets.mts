import { supportsProjection } from '../../src/osdk/property-load.mts';
import { loadBulkObjectLinks, loadObjectLinksPage, loadObjectsPage, parseBulkObjectLinks, validatePageOptions, type ObjectSetPagination } from '../../src/osdk/object-set-reads.mts';
import { aggregate, evaluateObjectSet, MAX_PAGE_SIZE, validateFilterFields, type ReadOntologyStore } from '../../src/osdk/query.mts';
import { validateAggregateOptions } from '../../src/osdk/aggregation-validation.mts';
export { supportsGroup, supportsMetric } from '../../src/osdk/aggregation-validation.mts';
import { record, supportsObjectSet, supportsWhere } from '../../src/osdk/object-set-validation.mts';
import { StoreError, type OntologyStore } from '../../src/osdk/store.mts';
import { executeSql, SqlError } from '../../src/ontology-sql.mts';
import { CidLink, ExactF64, SnapshotV2Error } from '../../src/snapshot-v2/codec.mts';
import {
  detectSnapshotContainerFormat,
  dispatchCarObjectSet,
  isCarV2Bytes,
  openCarObjectSetV2,
  type CarObjectSetV2View,
  type OpenCarObjectSetV2Options,
  type SnapshotContainerFormat,
} from '../../src/snapshot-v2/foundry-object-set-adapter.mts';

export {
  detectSnapshotContainerFormat,
  dispatchCarObjectSet,
  isCarV2Bytes,
  openCarObjectSetV2,
  type CarObjectSetV2View,
  type OpenCarObjectSetV2Options,
  type SnapshotContainerFormat,
};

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

function supportsOrdering(orderBy: unknown): boolean {
  if (record(orderBy) && orderBy.orderType === 'relevance') {
    return orderBy.fields === undefined || (Array.isArray(orderBy.fields) && orderBy.fields.length === 0);
  }
  return orderBy === undefined || (record(orderBy) && Array.isArray(orderBy.fields)
    && orderBy.fields.every((entry: unknown) => record(entry) && typeof entry.field === 'string'
      && (entry.direction === undefined || ['ASC', 'DESC', 'asc', 'desc'].includes(entry.direction))));
}

function supportsReferenceSigning(options: unknown): boolean {
  return options === undefined || (record(options)
    && Object.keys(options).every(key => key === 'signMediaReferences')
    && (options.signMediaReferences === undefined || typeof options.signMediaReferences === 'boolean'));
}

function supportsLoadOptions(body: Json, operation: ObjectSetOperation): boolean {
  return supportsProjection(body) && supportsOrdering(body.orderBy)
    && (body.snapshot === undefined || typeof body.snapshot === 'boolean')
    && (body.loadPropertySecurities === undefined || body.loadPropertySecurities === false
      || (body.loadPropertySecurities === true && (operation === 'loadObjects' || operation === 'loadObjectsMultipleObjectTypes')))
    && supportsReferenceSigning(body.referenceSigningOptions);
}

const objectSetBytes = 32 * 1024;
const bulkBytes = 1024 * 1024;

function directStaticLoad(set: unknown): set is { type: 'static'; objects: string[] } {
  return record(set) && set.type === 'static' && Array.isArray(set.objects)
    && set.objects.length <= MAX_PAGE_SIZE && set.objects.every((id: unknown) => typeof id === 'string');
}

export async function readObjectSetJson(request: Request, readBody: ReadBody, mode?: 'bulkLinks' | 'load'): Promise<unknown> {
  const limit = mode ? bulkBytes : objectSetBytes;
  const bytes = await readBody(request, limit);
  if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  }
  if (mode === 'load' && bytes.length > objectSetBytes) {
    // Only the direct RID array gets the larger budget. Count the original
    // bytes outside that array, including padding and unrecognized options.
    const set = record(body) ? body.objectSet : undefined;
    const extra = directStaticLoad(set) ? new TextEncoder().encode(JSON.stringify(set.objects)).length - 2 : 0;
    if (bytes.length - extra > objectSetBytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
  }
  return body;
}

const searchFields = new Set([
  'where', 'orderBy', 'pageSize', 'pageToken', 'select', 'selectV2', 'defaultLoadLevel',
  'loadOntologyDefinedDerivedProperties', 'excludeRid', 'snapshot', 'referenceSigningOptions',
]);
const aggregateFields = new Set(['where', 'aggregation', 'groupBy', 'accuracy']);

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
  return { ...options, objectSet: where ? { type: 'filter', objectSet: base, where } : base };
}

export async function readCountObjectsRequest(request: Request, url: URL, objectType: string, readBody: ReadBody): Promise<Json> {
  if (!supportsReadQuery(url)) throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
  if (request.body && (await readBody(request, 1))?.byteLength !== 0) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidCountObjectsRequest');
  }
  return { objectSet: { type: 'base', objectType } };
}

export async function readBulkObjectLinksRequest(request: Request, url: URL, objectType: string, readBody: ReadBody) {
  const bulkLinks = parseBulkObjectLinks(await readObjectSetJson(request, readBody, 'bulkLinks'), url);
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
  if (!supportsProjection(body) || (body.select?.length && body.selectV2?.length)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidSearchProjection');
  }
  const flags = ['loadOntologyDefinedDerivedProperties', 'excludeRid', 'snapshot'];
  if (flags.some(flag => body[flag] !== undefined && typeof body[flag] !== 'boolean')
      || !supportsReferenceSigning(body.referenceSigningOptions)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedSearchOption');
  }
  const base = { type: 'base', objectType };
  const { where, ...options } = body;
  return { ...options, objectSet: where ? { type: 'filter', objectSet: base, where } : base };
}

export async function readObjectSetRequest(request: Request, url: URL, operation: ObjectSetOperation, readBody: ReadBody): Promise<Json> {
  if (operation !== 'createTemporary' && !supportsReadQuery(url)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
  }
  // A flat load resolves in the authorized view. Keep the usual per-node
  // limit for composed expressions, links, saved definitions and aggregates.
  const load = operation === 'loadObjects' || operation === 'loadObjectsMultipleObjectTypes';
  const body = await readObjectSetJson(request, readBody, load ? 'load' : undefined);
  if (!record(body) || !(supportsObjectSet(body.objectSet) || (load && directStaticLoad(body.objectSet)))) {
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
  objectSet: Json, load: (rid: unknown) => Promise<Json>, usesSnapshot?: (set: Json) => boolean,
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
        const objectSets = [];
        for (const child of set.objectSets) objectSets.push(await resolve(child, depth + 1));
        const [base, resolved] = objectSets;
        if (usesSnapshot && set.type === 'intersect' && set.objectSets.length === 2
            && set.objectSets[0].type === 'base'
            && set.objectSets[1].type === 'reference' && !usesInterfaceObjectSet(resolved)) {
          const snapshotBase = usesSnapshot(base);
          if (snapshotBase !== usesSnapshot(resolved)) {
            // The snapshot catalog and concrete CAR types are disjoint. Keep the
            // requested base for schema checks, aggregation and SQL column types.
            return { ...set, objectSets: [base, { type: 'static', objects: [] }] };
          }
          // A saved snapshot selector can include published roots beyond the primary.
          if (snapshotBase) return resolved;
        }
        return { ...set, objectSets };
      }
      default: return set;
    }
  }
  return resolve(objectSet, 0);
}

// ── Snapshot v2 (CARv2 0x0401) Foundry ObjectSet v2 Dispatch ─────────────────

export type SnapshotV2ObjectSetOperation =
  | 'loadObjects'
  | 'getObject'
  | 'countObjects'
  | 'followLink'
  | 'traverse2Hop'
  | 'sql';

export interface SnapshotV2ObjectSetRequest {
  readonly operation: SnapshotV2ObjectSetOperation;
  readonly objectType?: string;
  readonly primaryKey?: string | number | bigint | boolean;
  readonly where?: Record<string, string | number | boolean | bigint>;
  readonly limit?: number;
  readonly offset?: number;
  readonly linkType?: string;
  readonly sourceEid?: string | number | bigint;
  readonly startEid?: string | number | bigint;
  readonly relKind?: string;
  readonly query?: string;
  readonly parameters?: Record<string, unknown>;
}

const MAX_V2_OBJECT_SET_LIMIT = 10_000;

function mapSnapshotV2ObjectSetError(err: unknown): never {
  if (err instanceof StoreError) throw err;
  if (err instanceof SqlError) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidObjectSetSqlQuery', { message: err.message });
  }
  if (err instanceof SnapshotV2Error) {
    if (err.code === ':object-set/scan-limit-exceeded') {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'ObjectSetScanLimitExceeded', { message: err.message });
    }
    if (err.code === ':object-set/table-not-found') {
      throw new StoreError(404, 'NOT_FOUND', 'ObjectTypeNotFound', { message: err.message });
    }
    if (err.code === ':car/unsupported-container-format') {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedObjectSetContainer', { message: err.message });
    }
    throw new StoreError(400, 'INVALID_ARGUMENT', 'SnapshotV2ObjectSetError', { code: err.code, message: err.message });
  }
  throw err;
}

function parseSnapshotV2Eid(raw: unknown, fieldName: string): bigint {
  if (typeof raw === 'bigint') return raw;
  if (typeof raw === 'number' && Number.isSafeInteger(raw)) return BigInt(raw);
  if (typeof raw === 'string' && /^-?\d+$/.test(raw.trim())) return BigInt(raw.trim());
  throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidObjectSetParameter', { parameter: fieldName });
}

function serializeSnapshotV2Value(value: unknown): unknown {
  if (typeof value === 'bigint') {
    return value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(value)
      : value.toString();
  }
  if (value instanceof CidLink) return value.cid;
  if (value instanceof ExactF64) return value.toNumber();
  if (Array.isArray(value)) return value.map(serializeSnapshotV2Value);
  if (value instanceof Uint8Array) return Array.from(value);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = serializeSnapshotV2Value(v);
    }
    return out;
  }
  return value;
}

function serializeSnapshotV2Row(row: Record<string, unknown>): Record<string, unknown> {
  return serializeSnapshotV2Value(row) as Record<string, unknown>;
}

function matchesWhereFilter(row: Record<string, unknown>, where: Record<string, unknown>): boolean {
  for (const [key, expected] of Object.entries(where)) {
    const actual = row[key];
    if (actual === expected) continue;
    if (typeof actual === 'bigint' && (typeof expected === 'number' || typeof expected === 'string')) {
      try {
        if (actual === BigInt(expected)) continue;
      } catch {
        return false;
      }
    }
    return false;
  }
  return true;
}

/**
 * Format-aware Worker ObjectSet container dispatcher: routes CARv2 (`snapshot/v2`)
 * archives to `openCarObjectSetV2` and CARv1 archives to `openV1Fallback`, mapping
 * `SnapshotV2Error` failures cleanly into `StoreError`.
 */
export async function dispatchWorkerCarObjectSet<TV1 = unknown>(
  bytes: Uint8Array,
  options: OpenCarObjectSetV2Options & {
    readonly openV1Fallback?: (carv1Bytes: Uint8Array) => TV1 | Promise<TV1>;
  } = {},
): Promise<CarObjectSetV2View | TV1> {
  try {
    return await dispatchCarObjectSet(bytes, options);
  } catch (err) {
    mapSnapshotV2ObjectSetError(err);
  }
}

/**
 * Execute a bounded, read-only ObjectSet v2 operation against a partial-range
 * `CarObjectSetV2View` (zero `node:*` dependencies, safe for Cloudflare `workerd`).
 */
export async function querySnapshotV2ObjectSetView(
  view: CarObjectSetV2View,
  request: SnapshotV2ObjectSetRequest,
): Promise<Json> {
  if (!record(request) || typeof request.operation !== 'string') {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedObjectSetOperation');
  }
  try {
    switch (request.operation) {
      case 'loadObjects': {
        const objectType = typeof request.objectType === 'string' && request.objectType.trim()
          ? request.objectType.trim() : 'entities';
        const limit = request.limit === undefined ? 100 : Number(request.limit);
        const offset = request.offset === undefined ? 0 : Number(request.offset);
        if (!Number.isInteger(limit) || limit < 1 || limit > MAX_V2_OBJECT_SET_LIMIT) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidObjectSetParameter', { parameter: 'limit' });
        }
        if (!Number.isInteger(offset) || offset < 0) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidObjectSetParameter', { parameter: 'offset' });
        }
        if (request.where !== undefined && !record(request.where)) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidObjectSetParameter', { parameter: 'where' });
        }
        const rows = request.where
          ? view.filter(objectType, (row) => matchesWhereFilter(row, request.where!))
          : view.all(objectType);
        const slice = rows.slice(offset, offset + limit).map(serializeSnapshotV2Row);
        return {
          operation: 'loadObjects',
          objectType,
          basisCid: view.basisCid,
          totalCount: rows.length,
          returnedCount: slice.length,
          data: slice,
        };
      }
      case 'getObject': {
        const objectType = typeof request.objectType === 'string' && request.objectType.trim()
          ? request.objectType.trim() : 'entities';
        if (request.primaryKey === undefined || request.primaryKey === null
            || !['string', 'number', 'bigint', 'boolean'].includes(typeof request.primaryKey)) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidObjectSetParameter', { parameter: 'primaryKey' });
        }
        const row = view.get(objectType, request.primaryKey);
        return {
          operation: 'getObject',
          objectType,
          basisCid: view.basisCid,
          found: row !== undefined,
          data: row ? serializeSnapshotV2Row(row) : null,
        };
      }
      case 'countObjects': {
        const objectType = typeof request.objectType === 'string' && request.objectType.trim()
          ? request.objectType.trim() : 'entities';
        const rows = view.all(objectType);
        return {
          operation: 'countObjects',
          objectType,
          basisCid: view.basisCid,
          count: rows.length,
        };
      }
      case 'followLink': {
        if (typeof request.linkType !== 'string' || !request.linkType.trim()) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidObjectSetParameter', { parameter: 'linkType' });
        }
        const sourceEid = parseSnapshotV2Eid(request.sourceEid, 'sourceEid');
        const linked = view.followLink(request.linkType.trim(), { eid: sourceEid }).map(serializeSnapshotV2Row);
        return {
          operation: 'followLink',
          linkType: request.linkType.trim(),
          sourceEid: sourceEid.toString(),
          basisCid: view.basisCid,
          count: linked.length,
          data: linked,
        };
      }
      case 'traverse2Hop': {
        const startEid = parseSnapshotV2Eid(request.startEid, 'startEid');
        const relKind = typeof request.relKind === 'string' && request.relKind.trim()
          ? request.relKind.trim() : undefined;
        const targets = await view.traverse2Hop(startEid, relKind);
        return {
          operation: 'traverse2Hop',
          startEid: startEid.toString(),
          ...(relKind ? { relKind } : {}),
          basisCid: view.basisCid,
          count: targets.length,
          targetEids: targets.map((eid) => eid.toString()),
        };
      }
      case 'sql': {
        if (typeof request.query !== 'string' || !request.query.trim()) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidObjectSetSqlQuery');
        }
        const sqlResult = executeSql(view.toSqlSnapshot(), request.query, {
          basisCid: view.basisCid,
          ...(record(request.parameters) ? { parameters: request.parameters } : {}),
        });
        return {
          operation: 'sql',
          ...sqlResult,
        };
      }
      default:
        throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedObjectSetOperation', { operation: request.operation });
    }
  } catch (err) {
    mapSnapshotV2ObjectSetError(err);
  }
}
