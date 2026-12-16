import { interfaceFieldName } from './interface-field.mts';
import { projection, supportsProjection } from './property-load.mts';
import { interfacePropertyMappings, interfaceRow } from './interface-sets.mts';
import { projectSnapshotRows, snapshotProjection, staleSnapshot, type SnapshotProjection } from './object-set-snapshot.mts';
import { objectPropertySecurityTable, remapPropertySecurities, type PropertyMarkingLookup } from './property-security.mts';
import { resolveObjectType, type OntologyModel, type PropertyModel } from './model.mts';
import { wirePrimaryKey, wireProperty } from './wire-values.mts';
import { wireObject } from './object-wire.mts';
import { continuationToken, findLink, MAX_PAGE_SIZE, order, page, pageIterable, pageRange, traverse, type EvalContext, type Hit, type ObjectSetResult, type ReadOntologyStore } from './query.mts';
import { pkKey, type PrimaryKey, StoreError } from './store.mts';
import { record } from './object-set-validation.mts';

type Json = Record<string, any>;
export type ObjectSetPage = 'loadObjects' | 'loadObjectsMultipleObjectTypes' | 'loadObjectsOrInterfaces' | 'searchObjects';
export type ObjectSetPagination = string | { requestKey: string; previousPath: string };

export function orderByFromQuery(url: URL): Json | undefined {
  const raw = url.searchParams.get('orderBy');
  if (!raw) return undefined;
  return {
    fields: raw.split(',').map((part) => {
      const [field, direction] = part.replace(/^properties\./, '').split(':');
      return { field, direction: direction ?? 'asc' };
    }),
  };
}

/** JSON fields must retain their wire types. GET parameters arrive as strings. */
export function validatePageOptions(body: Json): void {
  if (body.pageSize !== undefined && (!Number.isInteger(body.pageSize) || body.pageSize < 1 || body.pageSize > MAX_PAGE_SIZE)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageSize');
  }
  if (body.pageToken !== undefined && (typeof body.pageToken !== 'string' || !body.pageToken)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageToken');
  }
}

export function objectListingQuery(url: URL) {
  const params = url.searchParams;
  const snapshot = params.get('snapshot');
  if (params.getAll('pageToken').length > 1 || params.get('pageToken') === '') {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageToken');
  }
  if (params.getAll('pageSize').length > 1 || (params.has('pageSize') && !/^\d+$/.test(params.get('pageSize')!))) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageSize');
  }
  if (params.getAll('snapshot').length > 1 || (snapshot !== null && snapshot !== 'true' && snapshot !== 'false')) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidSnapshotOption');
  }
  return {
    snapshot: snapshot === null ? undefined : snapshot === 'true',
    pageSize: params.get('pageSize') ?? undefined,
    pageToken: params.get('pageToken') ?? undefined,
    select: params.getAll('select').flatMap(value => value.split(',')).filter(Boolean),
    orderBy: orderByFromQuery(url),
    excludeRid: params.get('excludeRid') === 'true',
    derivedProperties: params.get('loadOntologyDefinedDerivedProperties'),
  };
}

export function selection(model: OntologyModel, types: Iterable<string>, body: Json,
  derivedProperties?: Record<string, PropertyModel>): string[] | undefined {
  const names: string[] = body.select ?? [];
  if (!names.length) return undefined;
  for (const typeName of types) {
    const type = resolveObjectType(model, typeName);
    if (!type) throw new StoreError(404, 'NOT_FOUND', 'ObjectTypeNotFound', { objectType: typeName });
    for (const name of names) {
      if (!Object.hasOwn(type.properties, name) && !(derivedProperties && Object.hasOwn(derivedProperties, name))) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'PropertiesNotFound', { objectType: typeName, properties: [name] });
      }
    }
  }
  return names;
}

/** A source whose primary keys and requested order have already been checked. */
export type OrderedHits = Iterable<Hit> & {
  length: number;
  range(start: number, end: number): Iterable<Hit>;
  slice(start: number, end: number): Hit[];
};
type PageInput = Omit<ObjectSetResult, 'hits'> & {
  hits: Hit[] | OrderedHits;
  /** Validated per-implementation selection for the direct /interfaces endpoints. */
  concreteFields?: ReadonlyMap<string, readonly string[]>;
};

export function loadObjectsPage(
  model: OntologyModel, { types, hits, scope, includeAllBaseObjectProperties, derivedProperties, hasRelevance, concreteFields }: PageInput,
  body: Json, pagination: ObjectSetPagination, operation: ObjectSetPage, materialize = false, lookupMarkings?: PropertyMarkingLookup, snapshot?: { maxBytes: number; stream: boolean; verifiedFactBytes?: number },
): Json & { data: Json[] } {
  const carriesPropertySecurities = operation === 'loadObjects' || operation === 'loadObjectsMultipleObjectTypes';
  const loadSecurities = body.loadPropertySecurities === true;
  if (body.loadPropertySecurities !== undefined && body.loadPropertySecurities !== false
      && (!carriesPropertySecurities || !loadSecurities)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedObjectSet');
  }
  if (scope && operation === 'loadObjects') {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedObjectSetInterface');
  }
  if (!supportsProjection(body)) throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedObjectSet');
  // Resolve title and primary key against each concrete type, including types with no hits.
  const projections = new Map<string, ReturnType<typeof projection>>();
  if (scope) {
    const plan = projection(body, undefined, name => derivedProperties && Object.hasOwn(derivedProperties, name)
      ? name : interfaceFieldName(name, scope.type));
    const missing = plan.select?.filter(name => !Object.hasOwn(scope.type.properties, name)
      && !(derivedProperties && Object.hasOwn(derivedProperties, name)));
    if (missing?.length) throw new StoreError(400, 'INVALID_ARGUMENT', 'PropertiesNotFound', {
      interfaceType: scope.type.apiName, properties: missing,
    });
    for (const name of types) projections.set(name, plan);
  } else {
    for (const name of types) {
      const type = resolveObjectType(model, name);
      if (!type) throw new StoreError(404, 'NOT_FOUND', 'ObjectTypeNotFound', { objectType: name });
      const plan = projection(body, type);
      selection(model, [name], plan, derivedProperties);
      projections.set(name, plan);
    }
    if (operation === 'searchObjects' && body.orderBy?.fields?.length) {
      selection(model, types, { select: body.orderBy.fields.map(({ field }: { field: string }) => field.split('.').pop()) });
    }
  }
  const includeScore = hasRelevance && body.orderBy?.orderType === 'relevance' && !body.orderBy?.fields?.length;
  const sorted = !Array.isArray(hits) ? hits : order(hits, model, body.orderBy?.orderType === 'relevance' && !includeScore ? undefined : body.orderBy, scope, derivedProperties);
  const live = typeof pagination !== 'string';
  const path = live ? pagination.previousPath : pagination;
  const select = projections.values().next().value?.select;
  const previousContext = [path, body.objectSet, body.orderBy ?? null, select ?? null, body.pageSize ?? null, model.id];
  if (operation === 'searchObjects') previousContext.push(body.excludeRid === true, body.loadOntologyDefinedDerivedProperties === true);
  if (loadSecurities) previousContext.push(true);
  if (body.defaultLoadLevel || body.selectV2?.some((entry: Json) => entry.type !== 'property')) {
    previousContext.push(body.selectV2 ?? [], body.defaultLoadLevel ?? null);
  }
  const context = live ? ['objectSet', pagination.requestKey] : previousContext;
  const range = pageRange(sorted.length, body.pageSize, materialize ? undefined : body.pageToken,
    context, live ? previousContext : undefined);
  const hitsForPage = materialize ? sorted : Array.isArray(sorted)
    ? sorted.slice(range.offset, range.end) : sorted.range(range.offset, range.end);
  const excludeRid = body.excludeRid === true;
  const project = (hit: Hit, indices?: Map<string, number>): Json => {
    if (concreteFields) {
      const fields = concreteFields.get(hit.type);
      if (!fields?.length) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidSearchProjection');
      const object = wireObject(model, hit.type, hit.row, [...fields], excludeRid);
      return Object.fromEntries(Object.entries(object).filter(([, value]) => value != null));
    }
    const { select, apply } = projections.get(hit.type)!;
    const derived = hit.derived && Object.fromEntries(Object.entries(hit.derived).filter(([name]) => !select || select.includes(name)));
    if (derived && derivedProperties) {
      for (const name of Object.keys(derived)) derived[name] = wireProperty(derivedProperties[name]?.dataType, derived[name]);
      apply(derived, derivedProperties);
    }
    const mapping = scope?.mappings.get(hit.type);
    const interfaceSelection = scope && (select ?? Object.keys(scope.type.properties)
      .filter(name => scope.type.properties[name].dataType.type !== 'vector'));
    const concreteSelection = mapping && !(includeAllBaseObjectProperties && !select)
      ? interfaceSelection!.flatMap(name => Object.hasOwn(mapping, name) ? [mapping[name]] : [])
      : mapping ? undefined : select;
    const hitType = resolveObjectType(model, hit.type)!;
    const row = wireObject(model, hit.type, hit.row, concreteSelection, excludeRid);
    const useInterface = scope && operation === 'loadObjectsOrInterfaces' && !(includeAllBaseObjectProperties && !select);
    if (!useInterface) apply(row, hitType.properties, mapping, indices);
    if (includeScore && hit.score !== undefined && (operation === 'loadObjects' || operation === 'searchObjects')) row.__score = hit.score;
    if (operation === 'loadObjects' || operation === 'searchObjects') return derived ? { ...row, ...derived } : row;
    const { __apiName, __primaryKey, __rid, __title, ...concrete } = row;
    const properties = useInterface
      ? Object.fromEntries(Object.entries(interfaceRow(scope, hit.type, hit.row)).filter(([name]) => interfaceSelection!.includes(name)))
      : concreteSelection?.length === 0 ? { [hitType.primaryKey]: __primaryKey } : concrete;
    if (useInterface) {
      for (const name of Object.keys(properties)) properties[name] = wireProperty(scope.type.properties[name]?.dataType, properties[name]);
      apply(properties, scope.type.properties);
    }
    return {
      ...properties, ...derived, $apiName: __apiName, $primaryKey: __primaryKey,
      ...(includeScore && hit.score !== undefined ? { $score: hit.score } : {}),
      ...(__rid === undefined ? {} : { $rid: __rid }),
      ...(__title === undefined ? {} : { $title: __title }),
    };
  };
  const security = loadSecurities ? objectPropertySecurityTable(lookupMarkings) : undefined;
  const render = security ? (hit: Hit) => {
    const type = resolveObjectType(model, hit.type)!;
    const sourceIndices = new Map<string, number>();
    return security.secure(project(hit, sourceIndices), hit, type.primaryKey, type.titleProperty, sourceIndices);
  } : project;
  const out: Json & { data: Json[]; [snapshotProjection]?: SnapshotProjection } = {
    data: [], totalCount: String(sorted.length),
  };
  if (carriesPropertySecurities) out.propertySecurities = security?.securities ?? [];
  if (!materialize && range.nextPageToken) out.nextPageToken = range.nextPageToken;
  if (!snapshot?.stream) {
    out.data = projectSnapshotRows(hitsForPage, render, materialize, snapshot?.maxBytes);
  } else {
    // Stream large snapshots to storage. A request for the whole set may
    // still need a cursor if its wire representation exceeds one page.
    function* projected() {
      for (const hit of hitsForPage) yield render(hit);
    }
    const rows = projected();
    if (materialize && range.nextPageToken) {
      out[snapshotProjection] = { length: sorted.length, rows };
    } else {
      let bytes = 0;
      for (let item = rows.next(); !item.done; item = rows.next()) {
        bytes += Buffer.byteLength(JSON.stringify(item.value)) + 1;
        if (bytes > snapshot.maxBytes) {
          if (!out.data.length) throw staleSnapshot();
          if (materialize) {
            // Replay only the already rendered prefix, then resume the
            // original iterator. Markings must not be evaluated twice.
            const prefix = out.data;
            prefix.push(item.value);
            out.data = [];
            out[snapshotProjection] = { length: sorted.length, rows: (function* () {
              yield* prefix;
              yield* rows;
            })() };
          } else {
            out.nextPageToken = continuationToken(sorted.length, range.offset + out.data.length, context);
            // Drop any security metadata for the first omitted row.
            if (security) Object.assign(out, remapPropertySecurities(out.data, security.securities));
          }
          break;
        }
        out.data.push(item.value);
      }
    }
  }
  const projectedRows = out[snapshotProjection];
  if (projectedRows && snapshot?.verifiedFactBytes !== undefined) projectedRows.verifiedFactBytes = snapshot.verifiedFactBytes;
  if (operation === 'loadObjectsMultipleObjectTypes') {
    out.interfaceToObjectTypeMappings = {};
    out.interfaceToObjectTypeMappingsV2 = scope ? {
      [scope.type.apiName]: Object.fromEntries([...types].map(type => [type, interfacePropertyMappings(scope, type)])),
    } : {};
  }
  return out;
}

export function loadObjectLinksPage(
  model: OntologyModel, store: ReadOntologyStore, hits: Hit[], body: Json, pathKey: string,
  followLink?: EvalContext['followLink'],
): Json {
  const names = body.links ?? [];
  if (!Array.isArray(names) || names.some((name) => typeof name !== 'string')) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidLinkTypes');
  }
  const result = page(hits, body.pageSize, body.pageToken, [pathKey, body.objectSet, names, body.pageSize ?? null]);
  const linkTypes = new Set<string>(names);
  let linksRemaining = 100_000;
  const data = [];
  for (const hit of result.data) {
    if (linksRemaining === 0) break;
    const sourceObject = {
      __apiName: hit.type,
      __primaryKey: wirePrimaryKey(model, hit.type, hit.row[model.objectTypes[hit.type].primaryKey] as PrimaryKey),
    };
    const linkedObjects = [];
    for (const name of linkTypes) {
      if (linksRemaining === 0) break;
      const link = findLink(model, hit.type, name);
      const target = resolveObjectType(model, link.targetType);
      if (!target) throw new StoreError(404, 'NOT_FOUND', 'ObjectTypeNotFound', { objectType: link.targetType, linkType: name });
      const pk = target.primaryKey;
      for (const row of followLink ? followLink(link, hit.row) : traverse(store, link, hit.row)) {
        linkedObjects.push({ linkType: name, targetObject: { __apiName: link.targetType, __primaryKey: wirePrimaryKey(model, link.targetType, row[pk] as PrimaryKey) } });
        if (--linksRemaining === 0) break;
      }
    }
    data.push({ sourceObject, linkedObjects });
  }
  return { ...result, data };
}

export interface BulkObjectLinksRequest {
  primaryKeys: (string | number | boolean)[];
  links: string[];
  pageSize?: number;
  pageToken?: string;
}

export function parseBulkObjectLinks(body: unknown, url: URL): BulkObjectLinksRequest {
  const queryFields = ['preview', 'sdkPackageRid', 'sdkVersion', 'executeInMemoryOnly'];
  if ([...url.searchParams].some(([key, value]) => !queryFields.includes(key) || !value
      || url.searchParams.getAll(key).length !== 1
      || (key === 'preview' && value !== 'true')
      || (key === 'executeInMemoryOnly' && value !== 'true' && value !== 'false'))) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
  }
  const fields = ['primaryKeys', 'links', 'pageSize', 'pageToken', 'includeComputeUsage'];
  if (!record(body) || Object.keys(body).some(key => !fields.includes(key))
      || (body.includeComputeUsage !== undefined && typeof body.includeComputeUsage !== 'boolean')) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidLoadObjectLinksRequest');
  }
  if (!Array.isArray(body.primaryKeys) || !body.primaryKeys.length || body.primaryKeys.some(key =>
    typeof key !== 'string' && typeof key !== 'boolean' && (typeof key !== 'number' || !Number.isFinite(key)))) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPrimaryKeys');
  }
  if (!Array.isArray(body.links) || body.links.length < 1 || body.links.length > 50
      || body.links.some(name => typeof name !== 'string' || !name)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidLinkTypes');
  }
  validatePageOptions(body);
  return { primaryKeys: body.primaryKeys, links: body.links, pageSize: body.pageSize, pageToken: body.pageToken };
}

export function loadBulkObjectLinks(
  model: OntologyModel, store: ReadOntologyStore, typeName: string, body: BulkObjectLinksRequest,
  scope: unknown, followLink?: EvalContext['followLink'], sourceKeys?: ReadonlySet<string>,
) {
  const type = store.type(typeName);
  const primaryKeys = new Map(body.primaryKeys.map(raw => {
    const key = store.primaryKey(typeName, raw);
    return [pkKey(key), key];
  }));
  if (primaryKeys.size > 5_000) throw new StoreError(400, 'INVALID_ARGUMENT', 'TooManyPrimaryKeys', { maxPrimaryKeys: 5_000 });
  const names = [...new Set(body.links)];
  const links = names.map(name => findLink(model, typeName, name));

  function* edges() {
    for (const [id, key] of primaryKeys) {
      if (sourceKeys && !sourceKeys.has(id)) continue;
      const row = store.get(typeName, key);
      if (!row) continue;
      const sourceObject = { __apiName: typeName, __primaryKey: wirePrimaryKey(model, typeName, row[type.primaryKey] as PrimaryKey) };
      for (const link of links) {
        const targetModel = resolveObjectType(model, link.targetType);
        if (!targetModel) throw new StoreError(404, 'NOT_FOUND', 'ObjectTypeNotFound', { objectType: link.targetType, linkType: link.apiName });
        const pk = targetModel.primaryKey;
        for (const target of followLink ? followLink(link, row) : traverse(store, link, row)) {
          yield { sourceObject, linkType: link.apiName, targetObject: { __apiName: link.targetType, __primaryKey: wirePrimaryKey(model, link.targetType, target[pk] as PrimaryKey) } };
        }
      }
    }
  }

  const page = pageIterable(edges(), body.pageSize, body.pageToken,
    [scope, model.rid, typeName, [...primaryKeys.keys()], names, body.pageSize ?? null]);
  const groups = new Map<string, { sourceObject: { __apiName: string; __primaryKey: unknown }; linkedObjects: Array<{
    linkType: string;
    targetObject: { __apiName: string; __primaryKey: unknown };
  }> }>();
  for (const { sourceObject, linkType, targetObject } of page.data) {
    const key = pkKey(sourceObject.__primaryKey);
    const group = groups.get(key) ?? { sourceObject, linkedObjects: [] };
    group.linkedObjects.push({ linkType, targetObject });
    groups.set(key, group);
  }
  return { ...page, data: [...groups.values()] };
}
