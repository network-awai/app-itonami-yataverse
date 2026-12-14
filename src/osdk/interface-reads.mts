import { validateAggregateOptions } from './aggregation-validation.mts';
import { interfaceFieldName } from './interface-field.mts';
import { requireInterface, type InterfaceScope } from './interface-sets.mts';
import type { OntologyModel } from './model.mts';
import { loadObjectsPage, objectListingQuery, validatePageOptions } from './object-set-reads.mts';
import { pageRequestKey } from './object-set-snapshot.mts';
import { record, supportsWhere } from './object-set-validation.mts';
import { objectNotFoundParameters } from './object-wire.mts';
import { aggregate, evaluateObjectSet, followInterfaceLink, type EvalContext, type ObjectSetResult } from './query.mts';
import { StoreError } from './store.mts';

type Json = Record<string, any>;
const route = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/interfaces\/([^/]+)(?:\/(?:(search|aggregate)|([^/]+)\/([^/]+)\/links\/([^/]+)))?$/;

export function interfaceReadRoute(path: string) {
  const match = route.exec(path);
  if (!match) return undefined;
  return {
    ontology: match[1], name: match[2], method: match[3] ? 'POST' : 'GET',
    kind: match[3] ?? (match[4] ? 'linked' : 'list'),
    source: match[4] ? { type: match[4], key: match[5], link: match[6] } : undefined,
  };
}

type Route = NonNullable<ReturnType<typeof interfaceReadRoute>>;
const nameArrays = ['selectedObjectTypes', 'otherInterfaceTypes', 'selectedSharedPropertyTypes', 'selectedInterfacePropertyTypes'];
const augmentations = ['augmentedProperties', 'augmentedSharedPropertyTypes', 'augmentedInterfacePropertyTypes'];
const searchFields = new Set(['where', 'orderBy', 'pageSize', 'pageToken', ...nameArrays, ...augmentations]);
const aggregateFields = new Set(['where', 'groupBy', 'aggregation', 'accuracy']);
const names = (input: unknown): input is string[] =>
  Array.isArray(input) && input.every(name => typeof name === 'string' && name.length > 0);
const invalid = (errorName: string, parameters: Json = {}) => new StoreError(400, 'INVALID_ARGUMENT', errorName, parameters);

function decode(value: string) {
  try { return decodeURIComponent(value); } catch { throw invalid('InvalidPath'); }
}

// Validate the direct API before constructing any Object Set. In particular the
// caller cannot supply its own base, traverse arbitrary links or change scope.
export function interfaceRequest(endpoint: Route, url: URL, input?: unknown): Json {
  const allowed = new Set(['branch', 'preview', 'sdkPackageRid', 'sdkVersion']);
  if (endpoint.method === 'GET') {
    for (const name of ['select', 'excludeRid', 'snapshot', 'orderBy', 'pageSize', 'pageToken']) allowed.add(name);
    if (endpoint.source) allowed.add('loadOntologyDefinedDerivedProperties');
  }
  for (const [parameter, value] of url.searchParams) {
    if (!allowed.has(parameter) || (parameter !== 'select' && (!value || url.searchParams.getAll(parameter).length !== 1))
        || (parameter === 'preview' && value !== 'true')
        || (['excludeRid', 'loadOntologyDefinedDerivedProperties'].includes(parameter) && !['true', 'false'].includes(value))) {
      throw invalid('UnsupportedQueryParameter', { parameter });
    }
  }

  let body: Json;
  if (endpoint.method === 'GET') {
    const listing = objectListingQuery(url);
    if (url.searchParams.get('orderBy')?.split(',').some(part => !/^(?:(?:p|properties)\.)?[\w.-]+(?::(?:asc|desc))?$/i.test(part))) {
      throw invalid('UnsupportedSearchOrdering');
    }
    body = { ...listing, pageSize: listing.pageSize === undefined ? undefined : Number(listing.pageSize) };
    for (const item of body.orderBy?.fields ?? []) item.field = item.field.replace(/^p\./, '');
  } else {
    const aggregating = endpoint.kind === 'aggregate';
    const fields = aggregating ? aggregateFields : searchFields;
    if (!record(input) || Object.keys(input).some(name => !fields.has(name))) {
      throw invalid(aggregating ? 'InvalidAggregateObjectsRequest' : 'InvalidSearchObjectsRequest');
    }
    body = input;
    if (body.where !== undefined && !supportsWhere(body.where, 1, aggregating ? 12 : 3)) throw invalid('UnsupportedSearchFilter');
    if (aggregating) validateAggregateOptions(body, true);
    else {
      for (const name of nameArrays) {
        if (body[name] !== undefined && !names(body[name])) throw invalid('InvalidSearchProjection', { parameter: name });
      }
      for (const name of augmentations) {
        const map = body[name];
        if (map !== undefined && (!record(map) || !Object.values(map).every(names))) {
          throw invalid('InvalidSearchProjection', { parameter: name });
        }
      }
    }
  }
  validatePageOptions(body);
  const order = body.orderBy;
  if (order !== undefined && (!record(order) || (order.orderType !== undefined && order.orderType !== 'fields')
      || !Array.isArray(order.fields) || !order.fields.every((item: unknown) => record(item)
        && typeof item.field === 'string' && item.field && (item.direction === undefined
          || ['asc', 'desc', 'ASC', 'DESC'].includes(item.direction))))) throw invalid('UnsupportedSearchOrdering');
  return body;
}

function linked(ctx: EvalContext, scope: InterfaceScope, source: NonNullable<Route['source']>) {
  const type = decode(source.type);
  if (!scope.mappings.has(type)) throw new StoreError(404, 'NOT_FOUND', 'ObjectTypeNotFound', { objectType: type });
  const key = ctx.store.primaryKey(type, decode(source.key));
  const row = ctx.store.get(type, key);
  if (!row) throw new StoreError(404, 'NOT_FOUND', 'ObjectNotFound', objectNotFoundParameters(ctx.store.type(type), key));
  return followInterfaceLink({ types: new Set([type]), scope, hits: [{ type, row }] }, ctx, decode(source.link));
}

function selectConcreteFields(model: OntologyModel, result: ObjectSetResult, ctx: EvalContext, body: Json) {
  const { scope, types } = result;
  const plans = new Map<string, Set<string>>();
  for (const name of types) {
    if (!Object.hasOwn(model.objectTypes, name)) throw new StoreError(404, 'NOT_FOUND', 'ObjectTypeNotFound', { objectType: name });
    // A missing optional mapping must return just the key, never expand to every property.
    plans.set(name, new Set([model.objectTypes[name].primaryKey]));
  }
  const missing = (type: string, property: string) => invalid('PropertiesNotFound', { objectType: type, properties: [property] });
  const add = (name: string, fields: string[]) => {
    const plan = plans.get(name);
    if (!plan) throw new StoreError(404, 'NOT_FOUND', 'ObjectTypeNotFound', { objectType: name });
    for (const field of fields) {
      if (!Object.hasOwn(model.objectTypes[name].properties, field)) throw missing(name, field);
      plan.add(field);
    }
  };
  const mapped = (iface: InterfaceScope, selected: string[]) => {
    for (const field of selected) {
      const name = interfaceFieldName(field, iface.type);
      if (!Object.hasOwn(iface.type.properties, name)) throw missing(iface.type.apiName, field);
      for (const [type, plan] of plans) {
        const map = iface.mappings.get(type);
        if (map && Object.hasOwn(map, name)) plan.add(map[name]);
      }
    }
  };
  const selected: string[] = [...(body.select ?? []), ...(body.selectedInterfacePropertyTypes ?? []),
    ...(body.selectedSharedPropertyTypes ?? [])];
  const extra = augmentations.some(field => Object.keys(body[field] ?? {}).length);
  const defaults = (properties: typeof model.objectTypes[string]['properties']) =>
    Object.keys(properties).filter(name => properties[name].dataType.type !== 'vector');
  if (scope) {
    mapped(scope, selected.length || extra ? selected : defaults(scope.type.properties));
  } else {
    for (const name of types) add(name, selected.length ? selected : defaults(model.objectTypes[name].properties));
  }
  for (const name of body.otherInterfaceTypes ?? []) {
    const iface = requireInterface(ctx.interfaces, name);
    mapped(iface, defaults(iface.type.properties));
  }
  for (const [name, fields] of Object.entries<string[]>(body.augmentedProperties ?? {})) add(name, fields);
  for (const field of ['augmentedSharedPropertyTypes', 'augmentedInterfacePropertyTypes']) {
    for (const [name, fields] of Object.entries<string[]>(body[field] ?? {})) mapped(requireInterface(ctx.interfaces, name), fields);
  }
  return new Map([...plans].map(([name, fields]) => [name, [...fields]] as const));
}

export function readInterfaceObjects(
  endpoint: Route, body: Json, model: OntologyModel, ctx: EvalContext, pageScope: readonly unknown[],
  materialize: boolean, budget?: { maxBytes: number; stream: boolean; derived?: (name: string) => object | undefined },
) {
  const interfaceType = decode(endpoint.name);
  const scope = requireInterface(ctx.interfaces, interfaceType);
  const base = { type: 'interfaceBase', interfaceType };
  const result = endpoint.source ? linked(ctx, scope, endpoint.source)
    : evaluateObjectSet(body.where ? { type: 'filter', objectSet: base, where: body.where } : base, ctx);
  if (endpoint.kind === 'aggregate') return aggregate(result, model, body);
  if (body.selectedObjectTypes?.length) {
    const selected = new Set<string>(body.selectedObjectTypes);
    for (const name of selected) {
      if (!result.types.has(name)) throw new StoreError(404, 'NOT_FOUND', 'ObjectTypeNotFound', { objectType: name });
    }
    result.types = selected;
    result.hits = result.hits.filter(hit => selected.has(hit.type));
  }
  const concreteFields = selectConcreteFields(model, result, ctx, body);
  if (body.derivedProperties === 'false' && !body.select?.length && budget?.derived) {
    for (const [type, fields] of concreteFields) {
      const derived = budget.derived(type);
      if (derived) concreteFields.set(type, fields.filter(field =>
        field === model.objectTypes[type].primaryKey || !Object.hasOwn(derived, field)));
    }
  }
  const { pageSize, pageToken, orderBy, excludeRid } = body;
  const page = loadObjectsPage(model, { ...result, concreteFields }, { pageSize, pageToken, orderBy, excludeRid },
    pageRequestKey(pageScope, body), 'searchObjects', materialize, undefined, budget);
  if (endpoint.source) delete page.totalCount;
  return page;
}
