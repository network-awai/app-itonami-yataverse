import { interfacePropertyMappings, interfaceRow } from './interface-sets.mts';
import { projectSnapshotRows } from './object-set-snapshot.mts';
import type { OntologyModel, PropertyModel } from './model.mts';
import { wireObject } from './object-wire.mts';
import { findLink, MAX_PAGE_SIZE, order, page, pageIterable, traverse, type EvalContext, type Hit, type ObjectSetResult, type ReadOntologyStore } from './query.mts';
import { pkKey, StoreError, type OntologyStore } from './store.mts';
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

export function objectListingQuery(url: URL) {
  const params = url.searchParams;
  const snapshot = params.get('snapshot');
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

function selectedNames(body: Json): string[] {
  return [
    ...(Array.isArray(body.select) ? body.select : []),
    ...(Array.isArray(body.selectV2) ? body.selectV2.map((entry: Json) => entry.type === 'property' ? entry.apiName : entry.propertyIdentifier?.apiName) : []),
  ].filter((name): name is string => typeof name === 'string');
}

export function selection(model: OntologyModel, types: Iterable<string>, body: Json,
  derivedProperties?: Record<string, PropertyModel>): string[] | undefined {
  const names = selectedNames(body);
  if (!names.length) return undefined;
  for (const typeName of types) {
    const type = model.objectTypes[typeName];
    for (const name of names) {
      if (!Object.hasOwn(type.properties, name) && !(derivedProperties && Object.hasOwn(derivedProperties, name))) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'PropertiesNotFound', { objectType: typeName, properties: [name] });
      }
    }
  }
  return names;
}

const unwrappedObjectMetadata = new Set(['__apiName', '__rid', '__score', '$apiName', '$rid', '$score']);

function secureProjectedValues(row: Json): Json {
  const secured = (value: unknown) => ({ value, propertySecurityIndex: 0 });
  for (const [name, value] of Object.entries(row)) {
    if (unwrappedObjectMetadata.has(name)) continue;
    if (value == null) delete row[name];
    else row[name] = Array.isArray(value) ? value.map(secured) : secured(value);
  }
  return row;
}

export function loadObjectsPage(
  model: OntologyModel, { types, hits, scope, includeAllBaseObjectProperties, derivedProperties, hasRelevance }: ObjectSetResult,
  body: Json, pagination: ObjectSetPagination, operation: ObjectSetPage, materialize = false,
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
  let select: string[] | undefined;
  if (scope) {
    const names = selectedNames(body);
    const missing = names.filter(name => !Object.hasOwn(scope.type.properties, name)
      && !(derivedProperties && Object.hasOwn(derivedProperties, name)));
    if (missing.length) throw new StoreError(400, 'INVALID_ARGUMENT', 'PropertiesNotFound', {
      interfaceType: scope.type.apiName, properties: missing,
    });
    if (names.length) select = names;
  } else {
    const [typeName] = types;
    const type = typeName && model.objectTypes[typeName];
    const selectors = operation === 'searchObjects' && type && Array.isArray(body.selectV2)
      ? body.selectV2.map((entry: Json) => {
        if (entry.type === 'primaryKeyProperty') return { type: 'property', apiName: type.primaryKey };
        if (entry.type === 'titleProperty') return { type: 'property', apiName: type.titleProperty };
        return entry;
      })
      : body.selectV2;
    select = selection(model, types, selectors === body.selectV2 ? body : { ...body, selectV2: selectors }, derivedProperties);
    if (operation === 'searchObjects' && body.orderBy?.fields?.length) {
      selection(model, types, { select: body.orderBy.fields.map(({ field }: { field: string }) => field.split('.').pop()) });
    }
  }
  const includeScore = hasRelevance && body.orderBy?.orderType === 'relevance' && !body.orderBy?.fields?.length;
  const sorted = order(hits, model, body.orderBy?.orderType === 'relevance' && !includeScore ? undefined : body.orderBy, scope);
  const live = typeof pagination !== 'string';
  const path = live ? pagination.previousPath : pagination;
  const previousContext = [path, body.objectSet, body.orderBy ?? null, select ?? null, body.pageSize ?? null, model.id];
  if (operation === 'searchObjects') previousContext.push(body.excludeRid === true, body.loadOntologyDefinedDerivedProperties === true);
  if (loadSecurities) previousContext.push(true);
  const context = live ? ['objectSet', pagination.requestKey] : previousContext;
  const result = materialize ? { data: sorted }
    : page(sorted, body.pageSize, body.pageToken, context, live ? previousContext : undefined);
  const excludeRid = body.excludeRid === true;
  const project = (hit: Hit): Json => {
    const derived = hit.derived && select
      ? Object.fromEntries(Object.entries(hit.derived).filter(([name]) => select.includes(name))) : hit.derived;
    const mapping = scope?.mappings.get(hit.type);
    const interfaceSelection = scope && (select ?? Object.keys(scope.type.properties)
      .filter(name => scope.type.properties[name].dataType.type !== 'vector'));
    const concreteSelection = mapping && !(includeAllBaseObjectProperties && !select)
      ? interfaceSelection!.flatMap(name => Object.hasOwn(mapping, name) ? [mapping[name]] : [])
      : mapping ? undefined : select;
    const row = wireObject(model, hit.type, hit.row, concreteSelection, excludeRid);
    if (includeScore && hit.score !== undefined && (operation === 'loadObjects' || operation === 'searchObjects')) row.__score = hit.score;
    if (operation === 'loadObjects' || operation === 'searchObjects') return derived ? { ...row, ...derived } : row;
    const { __apiName, __primaryKey, __rid, __title, ...concrete } = row;
    const properties = scope && operation === 'loadObjectsOrInterfaces' && !(includeAllBaseObjectProperties && !select)
      ? Object.fromEntries(Object.entries(interfaceRow(scope, hit.type, hit.row)).filter(([name]) => interfaceSelection!.includes(name)))
      : concreteSelection?.length === 0 ? { [model.objectTypes[hit.type].primaryKey]: __primaryKey } : concrete;
    return {
      ...properties, ...derived, $apiName: __apiName, $primaryKey: __primaryKey,
      ...(includeScore && hit.score !== undefined ? { $score: hit.score } : {}),
      ...(__rid === undefined ? {} : { $rid: __rid }),
      ...(__title === undefined ? {} : { $title: __title }),
    };
  };
  const data = projectSnapshotRows(result.data, loadSecurities ? hit => secureProjectedValues(project(hit)) : project, materialize);
  const out: Json & { data: Json[] } = { data, totalCount: String(sorted.length) };
  if (result.nextPageToken) out.nextPageToken = result.nextPageToken;
  if (carriesPropertySecurities) {
    // Read scope comes from the server's existing view; it does not supply per-value markings.
    out.propertySecurities = loadSecurities && data.length ? [{ disjunction: [{ type: 'errorComputingSecurity' }] }] : [];
  }
  if (operation === 'loadObjectsMultipleObjectTypes') {
    out.interfaceToObjectTypeMappings = {};
    out.interfaceToObjectTypeMappingsV2 = scope ? {
      [scope.type.apiName]: Object.fromEntries([...types].map(type => [type, interfacePropertyMappings(scope, type)])),
    } : {};
  }
  return out;
}

export function loadObjectLinksPage(
  model: OntologyModel, store: OntologyStore, hits: Hit[], body: Json, pathKey: string,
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
      __primaryKey: hit.row[model.objectTypes[hit.type].primaryKey],
    };
    const linkedObjects = [];
    for (const name of linkTypes) {
      if (linksRemaining === 0) break;
      const link = findLink(model, hit.type, name);
      const pk = model.objectTypes[link.targetType].primaryKey;
      for (const row of followLink ? followLink(link, hit.row) : traverse(store, link, hit.row)) {
        linkedObjects.push({ linkType: name, targetObject: { __apiName: link.targetType, __primaryKey: row[pk] } });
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
  if (body.pageSize !== undefined && (!Number.isInteger(body.pageSize) || body.pageSize < 1 || body.pageSize > MAX_PAGE_SIZE)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageSize');
  }
  if (body.pageToken !== undefined && (typeof body.pageToken !== 'string' || !body.pageToken)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageToken');
  }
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
      const sourceObject = { __apiName: typeName, __primaryKey: row[type.primaryKey] };
      for (const link of links) {
        const pk = model.objectTypes[link.targetType].primaryKey;
        for (const target of followLink ? followLink(link, row) : traverse(store, link, row)) {
          yield { sourceObject, linkType: link.apiName, targetObject: { __apiName: link.targetType, __primaryKey: target[pk] } };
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
