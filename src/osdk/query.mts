// Object-set evaluation, where-clause filters, ordering, aggregation and
// pagination for the Foundry Ontology API v2 request shapes that
// @osdk/client 2.x sends.
import { createHash } from 'node:crypto';
import { compareDecimals } from '../ontology-sql-decimal.mts';
import { longMetric, longOperand, metricValue } from './long-calculations.mts';
import { parseSqlTimestamp } from '../ontology-sql-datetime.mts';
import { int64ToJson, parseInt64 } from '../ontology-sql-int64.mts';
import { withDerivedProperties } from './derived-properties.mts';
import { nearestNeighbors } from './nearest-neighbors.mts';
import { compileGeoFilter, geoPropertyValue, isGeoFilter, isGeoProperty } from './geo-filters.mts';
import { compileRegexFilter } from './regex-filter.mts';
import { compileIntervalFilter } from './interval-filter.mts';
import { isTermSearch, matchesTextTerms, searchTerms as terms, supportsTermSearch } from './search-terms.mts';
import { interfaceFieldName } from './interface-field.mts';
import { interfaceRow, requireInterface, requireInterfaceLink, type InterfaceScope } from './interface-sets.mts';
import { resolveObjectType, type LinkModel, type ObjectTypeModel, type OntologyModel, type PropertyModel, type WireDataType } from './model.mts';
import { type OntologyStore, StoreError, pkKey, type PrimaryKey, type Row } from './store.mts';
import { objectSetNotFound } from './temporary-object-set.mts';

export interface Hit { type: string; row: Row; derived?: Row; score?: number }
export interface ObjectSetResult {
  types: Set<string>;
  hits: Hit[];
  scope?: InterfaceScope;
  includeAllBaseObjectProperties?: boolean;
  derivedProperties?: Record<string, PropertyModel>;
  hasRelevance?: boolean;
}

export function objectSetRow(hit: Hit, scope?: InterfaceScope): Row {
  const row = scope ? interfaceRow(scope, hit.type, hit.row) : hit.row;
  return hit.derived ? { ...row, ...hit.derived } : row;
}

function objectSetType(type: ObjectTypeModel, result: Pick<ObjectSetResult, 'derivedProperties'>): ObjectTypeModel {
  return result.derivedProperties ? { ...type, properties: { ...type.properties, ...result.derivedProperties } } : type;
}

type Json = Record<string, any>;

const bad = (errorName: string, parameters: Record<string, unknown> = {}) =>
  new StoreError(400, 'INVALID_ARGUMENT', errorName, parameters);

export function objectRid(model: OntologyModel, typeName: string, pk: PrimaryKey): string {
  const ownerId = model.typeOntologyIds?.[typeName] ?? model.id;
  return `ri.phonograph2-objects.yataverse.object.${ownerId}.${typeName}.${encodeURIComponent(pkKey(pk))}`;
}

export function parseObjectRid(model: OntologyModel, rid: string): { type: string; pk: PrimaryKey } | undefined {
  const prefix = `ri.phonograph2-objects.yataverse.object.${model.id}.`;
  if (typeof rid !== 'string' || !rid.startsWith(prefix)) return undefined;
  const rest = rid.slice(prefix.length);
  // Both the qualified API name and the encoded JSON key can contain dots.
  // Try the original boundary first (including fractional numeric keys), then
  // only boundaries belonging to registered types, never every dot in a key.
  const first = rest.indexOf('.');
  if (first <= 0) return undefined;
  function at(dot: number) {
    const type = rest.slice(0, dot);
    if (!Object.hasOwn(model.objectTypes, type)) return undefined;
    try {
      const pk: unknown = JSON.parse(decodeURIComponent(rest.slice(dot + 1)));
      if (typeof pk === 'string' || typeof pk === 'boolean' || (typeof pk === 'number' && Number.isFinite(pk))) {
        return { type, pk };
      }
    } catch { /* This prefix did not end at the key. */ }
    return undefined;
  }
  // JSON string keys start with an encoded quote, which cannot appear in
  // an API name. This also keeps ordinary qualified string reads O(RID length).
  const quoted = rest.indexOf('.%22');
  if (quoted !== -1) return at(quoted);
  const direct = at(first);
  if (direct || !rest.includes('.', first + 1)) return direct;
  for (const name of Object.keys(model.objectTypes)) {
    if (name.length <= first || !rest.startsWith(name + '.')) continue;
    const match = at(name.length);
    if (match) return match;
  }
  return undefined;
}

export function linksFrom(model: OntologyModel, typeName: string): LinkModel[] {
  return model.links.filter((link) => link.sourceType === typeName);
}

export function findLink(model: OntologyModel, typeName: string, linkName: string): LinkModel {
  const link = model.links.find((item) => item.sourceType === typeName && item.apiName === linkName);
  if (!link) throw new StoreError(404, 'NOT_FOUND', 'LinkTypeNotFound', { objectType: typeName, linkType: linkName });
  return link;
}

export function traverse(store: ReadOntologyStore, link: LinkModel, source: Row, targetStore: ReadOntologyStore = store): Row[] {
  const key = source[link.sourceKey];
  if (key === undefined) return [];
  const target = targetStore.model.objectTypes[link.targetType];
  if (!target) {
    throw new StoreError(404, 'NOT_FOUND', 'ObjectTypeNotFound', { objectType: link.targetType, linkType: link.apiName });
  }
  if (link.pairSide) {
    const targets = store.linkTargets?.(link, key as PrimaryKey) ?? [];
    return targets.flatMap(id => {
      const row = targetStore.get(link.targetType, id);
      return row ? [row] : [];
    });
  }
  if (link.targetKey === target.primaryKey) {
    const row = targetStore.get(link.targetType, key as PrimaryKey);
    return row ? [row] : [];
  }
  const wanted = pkKey(key);
  return targetStore.all(link.targetType).filter((row) => row[link.targetKey] !== undefined && pkKey(row[link.targetKey]) === wanted);
}

// ---------------------------------------------------------------- where

function localFieldName(name: string, type: ObjectTypeModel): string {
  return name.includes('.') && !Object.hasOwn(type.properties, name) ? name.split('.').pop()! : name;
}

function fieldOf(clause: Json, type: ObjectTypeModel, resolve?: typeof localFieldName): string {
  const id = clause.propertyIdentifier;
  if (id) {
    if (id.type === 'primaryKeyProperty') return type.primaryKey;
    if (id.type === 'titleProperty') return type.titleProperty;
    if (id.type === 'property') return resolve ? resolve(id.apiName, type) : id.apiName;
    throw bad('UnsupportedPropertyIdentifier', { propertyIdentifier: id.type });
  }
  if (typeof clause.field === 'string') return (resolve ?? localFieldName)(clause.field, type);
  throw bad('MissingFilterField', { type: clause.type });
}

// Fractional numeric cutoffs (e.g. id > 2.5) can be compared directly to
// bigint. Unsafe integer numbers, however, may already identify another row.
function longBound(value: unknown): bigint | number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && !Number.isInteger(value)) return value;
  return parseInt64(value);
}

function validateLongBound(value: unknown, property: string, propertyFilter: string): void {
  if (value != null && longBound(value) === undefined) {
    throw bad('InvalidPropertyFilterValue', { property, propertyFilter, propertyFilterValue: value, expectedType: 'long' });
  }
}

export function comparable(a: unknown, b: unknown, dataType?: string): [number | string | bigint, number | string | bigint] {
  if (dataType === 'timestamp') {
    const lhs = parseSqlTimestamp(a);
    const rhs = parseSqlTimestamp(b);
    if (lhs && rhs) return [lhs.microsSinceEpoch, rhs.microsSinceEpoch];
  }
  if (dataType === 'long') {
    const lhs = parseInt64(a);
    const rhs = longBound(b);
    if (lhs !== undefined && rhs !== undefined) return [lhs, rhs];
    if (a != null && b != null) throw bad('InvalidPropertyValue', { expectedType: 'long' });
  }
  if (typeof a === 'number' && typeof b === 'number') return [a, b];
  if (typeof a === 'string' && typeof b === 'string') {
    if (dataType === 'date' && /^\d{4}-\d{2}-\d{2}/.test(a) && /^\d{4}-\d{2}-\d{2}/.test(b)) {
      const ta = Date.parse(a);
      const tb = Date.parse(b);
      if (!Number.isNaN(ta) && !Number.isNaN(tb)) return [ta, tb];
    }
    return [a, b];
  }
  if (typeof a === 'boolean' && typeof b === 'boolean') return [Number(a), Number(b)];
  return [String(a), String(b)];
}

function same(a: unknown, b: unknown, dataType?: string): boolean {
  if (a === undefined || b === undefined) return false;
  const [x, y] = comparable(a, b, dataType);
  return x === y;
}

export function matches(where: Json | undefined, row: Row, type: ObjectTypeModel, resolve?: typeof localFieldName): boolean {
  if (!where) return true;
  switch (where.type) {
    case 'and': return (where.value as Json[]).every((item) => matches(item, row, type, resolve));
    case 'or': return (where.value as Json[]).some((item) => matches(item, row, type, resolve));
    case 'not': return !matches(where.value, row, type, resolve);
  }
  const selector = where.propertyIdentifier;
  if (selector?.type === 'structField') return matchesStructField(where, row, type, selector, resolve ?? localFieldName);
  const field = fieldOf(where, type, resolve);
  if (!Object.hasOwn(type.properties, field)) throw bad('PropertyNotFound', { objectType: type.apiName, property: field });
  return matchesPropertyValue(where, row[field], type.properties[field].dataType, type.apiName, field);
}

function isEmptyInFilter(where: Json): boolean {
  return where.type === 'in' && Array.isArray(where.value) && where.value.length === 0;
}

function matchesStructField(where: Json, row: Row, type: ObjectTypeModel, selector: Json, resolve: typeof localFieldName): boolean {
  const { propertyApiName, structFieldApiName } = selector;
  if (typeof propertyApiName !== 'string' || typeof structFieldApiName !== 'string') throw bad('InvalidStructFieldSelector');
  const field = resolve(propertyApiName, type);
  const params = { objectType: type.apiName, property: field, structField: structFieldApiName };
  if (!Object.hasOwn(type.properties, field)) throw bad('PropertyNotFound', params);
  const property = type.properties[field].dataType;
  const array = property.type === 'array';
  const struct = array ? property.subType as WireDataType | undefined : property;
  if (struct?.type !== 'struct') throw bad('InvalidStructProperty', params);
  const subfield = struct.structFieldTypes?.find(item => item.apiName === structFieldApiName);
  if (!subfield) throw bad('StructFieldNotFound', params);
  const actual = Object.hasOwn(row, field) ? row[field] : undefined;
  const elements = array ? actual : [actual];
  const values = (Array.isArray(elements) ? elements : []).flatMap(item => {
    if (item === null || typeof item !== 'object' || !Object.hasOwn(item, structFieldApiName)) return [];
    const value = item[structFieldApiName];
    return value == null ? [] : [value];
  });
  const test = (value: unknown) => matchesPropertyValue(where, value, subfield.dataType, type.apiName, field);
  if (where.type === 'isNull' || isEmptyInFilter(where)) return test(values[0]);
  if (!values.length) {
    test(undefined); // Validate the operator even when this field has no indexed value.
    return false;
  }
  return values.some(test);
}

function matchesPropertyValue(where: Json, actual: unknown, dataType: WireDataType, objectType: string, field: string): boolean {
  const propertyType = dataType.type;
  if (propertyType === 'array' && where.type !== 'isNull' && where.type !== 'contains') {
    // The SDK serializes a scalar $contains predicate as a filter on the array field.
    const element = dataType.subType as WireDataType | undefined;
    if (!element) throw bad('InvalidArrayProperty', { objectType, property: field });
    const test = (item: unknown) => matchesPropertyValue(where, item, element, objectType, field);
    if (Array.isArray(actual) && actual.some(item => item != null && test(item))) return true;
    test(undefined); // Validate typed filters even when there are no concrete members.
    return false;
  }
  const value = where.value;
  // Schema validation calls this with an empty row. Check every operand
  // before an IN match, a boolean short circuit or a missing PK can hide it.
  if (actual === undefined) {
    if (propertyType === 'long' && where.type === 'in' && Array.isArray(value)) {
      for (const operand of value) validateLongBound(operand, field, where.type);
    } else if ((propertyType === 'long' && ['eq', 'gt', 'gte', 'lt', 'lte'].includes(where.type))
        || (propertyType === 'array' && where.type === 'contains' && (dataType.subType as WireDataType | undefined)?.type === 'long')) {
      validateLongBound(value, field, where.type);
    }
  }
  if (isTermSearch(where.type)) {
    const analyzer = where.analyzerSelection;
    if (analyzer !== undefined && analyzer !== 'BASE_ANALYZER') {
      throw bad('UnsupportedSearchAnalyzer', { analyzerSelection: analyzer });
    }
    if (where.fuzzy !== undefined && !supportsTermSearch(where)) throw bad('InvalidFuzzySearch');
    if (where.fuzzy === true && propertyType !== 'string') throw bad('InvalidFuzzySearchProperty', { objectType, property: field });
  }
  if (isGeoFilter(where.type)) {
    const filter = compileGeoFilter(where);
    if (!filter) throw bad('InvalidGeoFilter', { type: where.type });
    if (!isGeoProperty(propertyType) || (filter.pointOnly && propertyType === 'geoshape')) {
      throw bad('InvalidGeospatialProperty', { objectType, property: field });
    }
    const parsed = geoPropertyValue(propertyType, actual);
    return parsed !== undefined && filter.matches(parsed);
  }
  switch (where.type) {
    case 'eq': return same(actual, value, propertyType);
    case 'gt': case 'lt': case 'gte': case 'lte': {
      if (actual === undefined || value === undefined || value === null) return false;
      const [x, y] = comparable(actual, value, propertyType);
      return where.type === 'gt' ? x > y : where.type === 'lt' ? x < y : where.type === 'gte' ? x >= y : x <= y;
    }
    case 'in': return isEmptyInFilter(where) || (Array.isArray(value) && value.some(item => same(actual, item, propertyType)));
    case 'isNull': return value === false ? actual !== undefined : actual === undefined;
    case 'contains':
      return Array.isArray(actual) ? actual.some((item) => same(item, value, (dataType.subType as WireDataType | undefined)?.type))
        : typeof actual === 'string' && typeof value === 'string' && actual.includes(value);
    case 'startsWith': case 'containsAllTermsInOrderPrefixLastTerm':
      return typeof actual === 'string' && compileIntervalFilter(where)?.(actual) === true;
    case 'containsAllTermsInOrder': {
      const have = ` ${terms(actual).join(' ')} `;
      return have.includes(` ${terms(value).join(' ')} `);
    }
    case 'containsAllTerms': case 'containsAnyTerm': return matchesTextTerms(where, actual);
    case 'interval': {
      if (propertyType !== 'string') throw bad('InvalidIntervalProperty', { objectType, property: field });
      const filter = compileIntervalFilter(where);
      if (!filter) throw bad('InvalidIntervalRule');
      return typeof actual === 'string' && filter(actual);
    }
    case 'regex': {
      if (propertyType !== 'string') throw bad('InvalidRegexProperty', { objectType, property: field });
      const expression = compileRegexFilter(where);
      if (!expression) throw bad('InvalidRegex');
      return typeof actual === 'string' && expression.matches(actual);
    }
    default:
      throw bad('UnsupportedFilterType', { type: where.type });
  }
}

// ---------------------------------------------------------------- object sets

export type ReadOntologyStore = Pick<OntologyStore, 'model' | 'type' | 'all' | 'get' | 'primaryKey'> & Partial<Pick<OntologyStore, 'linkTargets'>>;

export interface EvalContext {
  store: ReadOntologyStore;
  interfaces?: readonly InterfaceScope[];
  followLink?: (link: LinkModel, source: Row) => Row[];
  resolveType?: (typeName: string) => ObjectTypeModel;
  validateFilterSchema?: boolean;
  forSubscription?: boolean;
  temporary: Pick<Map<string, Json>, 'get'>;
  preparedObjectSets?: WeakMap<object, ObjectSetResult>;
}

function single(hits: Hit[], label: string): string | undefined {
  const types = new Set(hits.map((hit) => hit.type));
  if (types.size > 1) throw bad('ObjectSetMixesObjectTypes', { operation: label });
  return [...types][0];
}

function extractPkEqValue(where: Json | undefined, type: ObjectTypeModel): { found: boolean; value?: unknown } {
  if (!where || typeof where !== 'object') return { found: false };
  if (where.type === 'eq') {
    if (fieldOf(where, type) === type.primaryKey) {
      return { found: true, value: where.value };
    }
    return { found: false };
  }
  if (where.type === 'and' && Array.isArray(where.value)) {
    for (const item of where.value as Json[]) {
      const res = extractPkEqValue(item, type);
      if (res.found) return res;
    }
  }
  return { found: false };
}

function tryPkFastPath(
  store: ReadOntologyStore,
  typeName: string,
  where: Json | undefined,
): { types: Set<string>; hits: Hit[] } | null {
  const type = store.type(typeName);
  const extracted = extractPkEqValue(where, type);
  if (!extracted.found || !where) return null;
  validateFilterFields(where, type);
  const rawVal = extracted.value;
  if (rawVal === undefined) return { types: new Set([typeName]), hits: [] };
  const pkProp = type.properties[type.primaryKey];
  const pkKind = pkProp?.dataType?.type;
  let row: Row | undefined;
  if (pkKind === 'string') {
    row = store.get(typeName, String(rawVal));
  } else if (pkKind === 'long') {
    const integer = parseInt64(rawVal);
    if (integer === undefined) return { types: new Set([typeName]), hits: [] };
    row = store.get(typeName, int64ToJson(integer));
  } else if (pkKind === 'integer' || pkKind === 'short' || pkKind === 'byte') {
    const num = typeof rawVal === 'number'
      ? rawVal
      : (typeof rawVal === 'string' && /^-?\d+$/.test(rawVal) ? Number(rawVal) : Number.NaN);
    if (!Number.isSafeInteger(num)) return { types: new Set([typeName]), hits: [] };
    row = store.get(typeName, num);
  } else if (pkKind === 'boolean') {
    if (typeof rawVal === 'boolean') row = store.get(typeName, rawVal);
    else if (rawVal === 'true' || rawVal === 'false') row = store.get(typeName, rawVal === 'true');
    else return { types: new Set([typeName]), hits: [] };
  } else {
    // timestamp / date or other coercible PK types: try normalized lookup, fall back on error/miss.
    try {
      row = store.get(typeName, store.primaryKey(typeName, rawVal));
    } catch {
      return null;
    }
    if (!row) return null;
  }
  if (!row) return { types: new Set([typeName]), hits: [] };
  return {
    types: new Set([typeName]),
    hits: matches(where, row, type) ? [{ type: typeName, row }] : [],
  };
}

export function validateFilterFields(where: Json, type: ObjectTypeModel, resolve?: typeof localFieldName): void {
  if (where.type === 'and' || where.type === 'or') {
    for (const child of where.value) validateFilterFields(child, type, resolve);
  } else if (where.type === 'not') {
    validateFilterFields(where.value, type, resolve);
  } else matches(where, Object.create(null), type, resolve);
}

function requiresFilterTypeValidation(where: Json | undefined, depth = 0): boolean {
  if (!where || depth > 32) return false;
  if (where.type === 'and' || where.type === 'or') {
    return Array.isArray(where.value) && where.value.some(item => requiresFilterTypeValidation(item, depth + 1));
  }
  if (where.type === 'not') return requiresFilterTypeValidation(where.value, depth + 1);
  return where.propertyIdentifier?.type === 'structField' || where.type === 'regex' || where.type === 'interval'
    || isGeoFilter(where.type) || where.fuzzy === true || where.analyzerSelection === 'PHONETIC_ANALYZER';
}

export function followInterfaceLink(source: ObjectSetResult, ctx: EvalContext, apiName: string): ObjectSetResult {
  if (!source.scope) throw bad('UnsupportedObjectSet', { interfaceLink: apiName });
  const definition = requireInterfaceLink(source.scope, apiName);
  const target = definition.linkedEntityApiName;
  const scope = target.type === 'interfaceTypeApiName' ? requireInterface(ctx.interfaces, target.apiName) : undefined;
  const types = scope ? new Set(scope.mappings.keys()) : new Set([target.apiName]);
  const mappings = source.scope.linkMappings.get(apiName)!;
  const seen = new Map<string, Hit>();
  for (const hit of source.hits) {
    let firstKey: string | undefined;
    for (const link of mappings.get(hit.type) ?? []) {
      const pk = (ctx.resolveType ? ctx.resolveType(link.targetType) : ctx.store.type(link.targetType)).primaryKey;
      const rows = ctx.followLink ? ctx.followLink(link, hit.row) : traverse(ctx.store, link, hit.row);
      for (const row of rows) {
        const key = `${link.targetType}\0${pkKey(row[pk])}`;
        if (definition.cardinality === 'ONE' && firstKey !== undefined && firstKey !== key) {
          throw bad('UnsupportedObjectSet', { interfaceLink: apiName });
        }
        firstKey = key;
        seen.set(key, { type: link.targetType, row });
      }
    }
  }
  return { types, hits: [...seen.values()], scope };
}

export function evaluateObjectSet(objectSet: Json, ctx: EvalContext, depth = 0): ObjectSetResult {
  if (depth > 32) throw bad('ObjectSetTooDeep');
  // Apply the streaming contract at every node, including the definition
  // behind a temporary reference. A prepared read can hide a nested pivot.
  if (ctx.forSubscription && (objectSet?.type === 'searchAround'
      || objectSet?.type === 'interfaceLinkSearchAround' || objectSet?.type === 'withProperties')) {
    throw bad('UnsupportedObjectSet');
  }
  const prepared = !ctx.forSubscription && objectSet && ctx.preparedObjectSets?.get(objectSet);
  if (prepared) return prepared;
  const { store } = ctx;
  switch (objectSet?.type) {
    case 'base': {
      store.type(objectSet.objectType);
      return { types: new Set([objectSet.objectType]), hits: store.all(objectSet.objectType).map((row) => ({ type: objectSet.objectType, row })) };
    }
    case 'interfaceBase': {
      const scope = requireInterface(ctx.interfaces, objectSet.interfaceType);
      const types = new Set(scope.mappings.keys());
      const hits = [...types].flatMap(type => store.all(type).map(row => ({ type, row })));
      return { scope, types, hits, includeAllBaseObjectProperties: objectSet.includeAllBaseObjectProperties === true };
    }
    case 'static': {
      const hits: Hit[] = [];
      const types = new Set<string>();
      const seen = new Set<string>();
      for (const rid of objectSet.objects ?? []) {
        const parsed = parseObjectRid(store.model, rid);
        if (!parsed) continue;
        const identity = objectRid(store.model, parsed.type, parsed.pk);
        if (seen.has(identity)) continue;
        seen.add(identity);
        types.add(parsed.type);
        const row = store.get(parsed.type, parsed.pk);
        if (row) hits.push({ type: parsed.type, row });
      }
      return { types, hits };
    }
    case 'reference': {
      const saved = ctx.temporary.get(objectSet.reference);
      if (!saved) throw objectSetNotFound(objectSet.reference);
      return evaluateObjectSet(saved, ctx, depth + 1);
    }
    case 'filter': {
      const validateTypes = requiresFilterTypeValidation(objectSet.where);
      if (!validateTypes && !ctx.validateFilterSchema && objectSet.objectSet?.type === 'base' && typeof objectSet.objectSet.objectType === 'string') {
        const fast = tryPkFastPath(store, objectSet.objectSet.objectType, objectSet.where);
        if (fast) return fast;
      }
      const inner = evaluateObjectSet(objectSet.objectSet, ctx, depth + 1);
      const scope = inner.scope;
      if (scope) validateFilterFields(objectSet.where, objectSetType(scope.type, inner), interfaceFieldName);
      else {
        for (const type of inner.types) {
          const resolved = ctx.resolveType ? ctx.resolveType(type) : store.type(type);
          validateFilterFields(objectSet.where, objectSetType(resolved, inner));
        }
      }
      const filterTypes = new Map<string, ObjectTypeModel>();
      return { ...inner, hits: inner.hits.filter(hit => {
        let type = filterTypes.get(hit.type);
        if (!type) {
          const base = scope?.type ?? (ctx.resolveType ? ctx.resolveType(hit.type) : store.type(hit.type));
          type = objectSetType(base, inner);
          filterTypes.set(hit.type, type);
        }
        return matches(objectSet.where, objectSetRow(hit, scope), type, scope ? interfaceFieldName : undefined);
      }) };
    }
    case 'withProperties': {
      return withDerivedProperties(objectSet.derivedProperties, evaluateObjectSet(objectSet.objectSet, ctx, depth + 1), ctx);
    }
    case 'nearestNeighbors':
      return nearestNeighbors(objectSet, evaluateObjectSet(objectSet.objectSet, ctx, depth + 1), store.model);
    case 'asType': {
      const inner = evaluateObjectSet(objectSet.objectSet, ctx, depth + 1);
      const entity = objectSet.entityType;
      if (Object.hasOwn(store.model.objectTypes, entity)) {
        return { derivedProperties: inner.derivedProperties, hasRelevance: inner.hasRelevance,
          types: new Set([entity]), hits: inner.hits.filter(hit => hit.type === entity) };
      }
      const scope = requireInterface(ctx.interfaces, entity);
      return {
        scope, derivedProperties: inner.derivedProperties, hasRelevance: inner.hasRelevance,
        types: new Set([...inner.types].filter(type => scope.mappings.has(type))),
        hits: inner.hits.filter(hit => scope.mappings.has(hit.type)),
      };
    }
    case 'asBaseObjectTypes': {
      const { types, hits, derivedProperties, hasRelevance } = evaluateObjectSet(objectSet.objectSet, ctx, depth + 1);
      return { types, hits, derivedProperties, hasRelevance };
    }
    case 'union': case 'intersect': case 'subtract': {
      const parts = (objectSet.objectSets as Json[]).map((item) => evaluateObjectSet(item, ctx, depth + 1));
      if (!parts.length) return { types: new Set(), hits: [] };
      // SDK hydration intersects a declared base with a saved set. The right
      // side supplies identities only, so its derived filters need no column merge.
      const membership = objectSet.type === 'intersect' && parts.length === 2
        && ['base', 'interfaceBase'].includes(objectSet.objectSets[0].type);
      if (parts.some((part, index) => !(membership && index === 1)
          && part.derivedProperties && Object.keys(part.derivedProperties).length)) {
        throw bad('UnsupportedDerivedPropertySetOperation');
      }
      const pkFor = (type: string) => (ctx.resolveType ? ctx.resolveType(type) : store.type(type)).primaryKey;
      const key = (hit: Hit) => `${hit.type}\0${pkKey(hit.row[pkFor(hit.type)])}`;
      const types = new Set(parts.flatMap((part) => [...part.types]));
      const [first, ...rest] = parts;
      const hasRelevance = parts.every(part => part.hasRelevance);
      if (objectSet.type === 'union') {
        if (parts.some(part => part.scope !== first.scope)) throw bad('UnsupportedMixedObjectSetScopes');
        const seen = new Map<string, Hit>();
        for (const part of parts) for (const hit of part.hits) seen.set(key(hit), hit);
        return { ...first, types, hits: [...seen.values()], hasRelevance };
      }
      const sets = rest.map((part) => new Set(part.hits.map(key)));
      const hits = first.hits.filter((hit) => objectSet.type === 'intersect'
        ? sets.every((set) => set.has(key(hit)))
        : sets.every((set) => !set.has(key(hit))));
      const includeAllBaseObjectProperties = first.includeAllBaseObjectProperties || (
        objectSet.type === 'intersect' && first.scope !== undefined
        && rest.some(part => part.scope === first.scope && part.includeAllBaseObjectProperties)
      );
      return { ...first, hits, includeAllBaseObjectProperties, hasRelevance };
    }
    case 'interfaceLinkSearchAround':
      return followInterfaceLink(evaluateObjectSet(objectSet.objectSet, ctx, depth + 1), ctx, objectSet.interfaceLink);
    case 'searchAround': {
      const inner = evaluateObjectSet(objectSet.objectSet, ctx, depth + 1);
      if (inner.scope) throw bad('UnsupportedObjectSetInterfaceTraversal');
      const sourceType = single(inner.hits, 'searchAround') ?? [...inner.types][0];
      if (!sourceType) return { types: new Set(), hits: [] };
      const link = findLink(store.model, sourceType, objectSet.link);
      const targetType = ctx.resolveType ? ctx.resolveType(link.targetType) : store.type(link.targetType);
      const seen = new Map<string, Hit>();
      const pk = targetType.primaryKey;
      for (const hit of inner.hits) {
        const rows = ctx.followLink ? ctx.followLink(link, hit.row) : traverse(store, link, hit.row);
        for (const row of rows) seen.set(pkKey(row[pk]), { type: link.targetType, row });
      }
      return { types: new Set([link.targetType]), hits: [...seen.values()] };
    }
    default:
      throw bad('UnsupportedObjectSetType', { type: objectSet?.type ?? null });
  }
}

// ---------------------------------------------------------------- ordering & paging

export function order(hits: Hit[], model: OntologyModel, orderBy: Json | undefined, scope?: InterfaceScope,
  derivedProperties?: ObjectSetResult['derivedProperties']): Hit[] {
  const type = scope && objectSetType(scope.type, { derivedProperties });
  const fields: Array<{ field: string; direction?: string }> = orderBy?.fields ?? [];
  const keys = fields.map(({ field, direction }) => ({
    name: type ? interfaceFieldName(field, type) : field.slice(field.lastIndexOf('.') + 1),
    direction,
  }));
  if (type) {
    for (const { name } of keys) {
      if (!Object.hasOwn(type.properties, name)) {
        throw bad('PropertyNotFound', { objectType: type.apiName, property: name });
      }
    }
  }
  const projected = scope || hits.some(hit => hit.derived)
    ? new Map(hits.map(hit => [hit, objectSetRow(hit, scope)])) : undefined;
  const sorted = [...hits];
  sorted.sort((a, b) => {
    if (orderBy?.orderType === 'relevance' && a.score !== b.score) {
      if (a.score === undefined) return 1;
      if (b.score === undefined) return -1;
      return b.score - a.score;
    }
    for (const { name, direction } of keys) {
      const x = (projected?.get(a) ?? a.row)[name];
      const y = (projected?.get(b) ?? b.row)[name];
      if (x === y) continue;
      if (x === undefined) return 1; // nulls last
      if (y === undefined) return -1;
      // Use the same projected schema as filtering. A derived long may be
      // stored as a decimal string and must sort numerically before paging.
      const aType = resolveObjectType(model, a.type);
      const property = derivedProperties?.[name] ?? scope?.type.properties[name] ?? aType?.properties[name];
      const [p, q] = comparable(x, y, property?.dataType.type);
      const cmp = p < q ? -1 : p > q ? 1 : 0;
      if (cmp) return String(direction).toLowerCase() === 'desc' ? -cmp : cmp;
    }
    if (a.type !== b.type) return a.type < b.type ? -1 : 1;
    const type = resolveObjectType(model, a.type)!;
    const [p, q] = comparable(a.row[type.primaryKey], b.row[type.primaryKey], type.properties[type.primaryKey]?.dataType.type);
    return p < q ? -1 : p > q ? 1 : 0;
  });
  return sorted;
}

export const MAX_PAGE_SIZE = 10_000;
export const DEFAULT_PAGE_SIZE = 1_000;

function tokenDigest(context: unknown, offset: number): string {
  return createHash('sha256').update(JSON.stringify([context, offset])).digest('base64url').slice(0, 32);
}

function pageWindow(rawSize: unknown, token: unknown, context: unknown, previousContext?: unknown) {
  const size = rawSize === undefined || rawSize === null ? DEFAULT_PAGE_SIZE : Number(rawSize);
  if (!Number.isInteger(size) || size < 1 || size > MAX_PAGE_SIZE) throw bad('InvalidPageSize', { pageSize: rawSize });
  let offset = 0;
  if (token !== undefined && token !== null && token !== '') {
    const match = typeof token === 'string' ? /^y1\.([1-9]\d{0,8})\.([\w-]{32})$/.exec(token) : null;
    offset = Number(match?.[1]);
    if (!match || (match[2] !== tokenDigest(context, offset)
      && (previousContext === undefined || match[2] !== tokenDigest(previousContext, offset)))) {
      throw bad('InvalidPageToken');
    }
  }
  return { offset, size };
}

/** Bind the continuation to the first row not returned, even on a short page. */
export function continuationToken(length: number, end: number, context: unknown) {
  return end < length ? `y1.${end}.${tokenDigest(context, end)}` : undefined;
}

export function pageRange(length: number, rawSize: unknown, token: unknown, context: unknown, previousContext?: unknown) {
  const { offset, size } = pageWindow(rawSize, token, context, previousContext);
  const end = Math.min(offset + size, length);
  const nextPageToken = continuationToken(length, end, context);
  return { offset, end, nextPageToken };
}

/** Offset pagination whose tokens are bound to the request (minus the token). */
export function page<T>(
  items: T[] | { length: number; slice(start: number, end: number): T[] },
  rawSize: unknown, token: unknown, context: unknown, previousContext?: unknown,
): { data: T[]; nextPageToken?: string } {
  const { offset, end, nextPageToken } = pageRange(items.length, rawSize, token, context, previousContext);
  const data = items.slice(offset, end);
  return nextPageToken ? { data, nextPageToken } : { data };
}

/** Materialize only the requested page, including when a group spans pages. */
export function pageIterable<T>(
  items: Iterable<T>, rawSize: unknown, token: unknown, context: unknown,
): { data: T[]; nextPageToken?: string } {
  const { offset, size } = pageWindow(rawSize, token, context);
  const data: T[] = [];
  let skipped = 0;
  for (const item of items) {
    if (skipped < offset) {
      skipped++;
      continue;
    }
    if (data.length === size) {
      const next = offset + size;
      return { data, nextPageToken: `y1.${next}.${tokenDigest(context, next)}` };
    }
    data.push(item);
  }
  return { data };
}

// ---------------------------------------------------------------- aggregation

function numeric(value: unknown): number | undefined {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return undefined;
  return undefined;
}

function aggregationField(spec: Json, type: ObjectTypeModel): string {
  const field = fieldOf(spec, type);
  if (!Object.hasOwn(type.properties, field)) throw bad('PropertyNotFound', { objectType: type.apiName, property: field });
  return field;
}

export function propertyMetric(spec: Json, rows: Row[], type: ObjectTypeModel): unknown {
  if (spec.type === 'count') return rows.length;
  const field = aggregationField(spec, type);
  const values = rows.map((row) => row[field]).filter((value) => value != null);
  const kind = type.properties[field].dataType.type;
  if (kind === 'long' && spec.type !== 'exactDistinct' && spec.type !== 'approximateDistinct') {
    return longMetric(spec.type, values, spec.approximatePercentile);
  }
  switch (spec.type) {
    case 'exactDistinct': case 'approximateDistinct':
      return new Set(values.map(value => pkKey(kind === 'timestamp' ? parseSqlTimestamp(value)?.toString() ?? value : value))).size;
    case 'min': case 'max': {
      if (!values.length) return undefined;
      const sorted = [...values].sort((a, b) => { const [x, y] = comparable(a, b, kind); return x < y ? -1 : x > y ? 1 : 0; });
      return spec.type === 'min' ? sorted[0] : sorted[sorted.length - 1];
    }
    case 'sum': case 'avg': {
      const nums = values.map(numeric).filter((value): value is number => value !== undefined);
      if (nums.length !== values.length) throw bad('InvalidAggregationProperty', { property: field, metric: spec.type });
      if (spec.type === 'sum') return nums.reduce((a, b) => a + b, 0);
      return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : undefined;
    }
    case 'approximatePercentile': {
      const nums = values.map(numeric).filter((value): value is number => value !== undefined).sort((a, b) => a - b);
      if (!nums.length) return undefined;
      const p = Number(spec.approximatePercentile ?? 0.5);
      return nums[Math.min(nums.length - 1, Math.max(0, Math.ceil(p * nums.length) - 1))];
    }
    default:
      throw bad('UnsupportedAggregationType', { type: spec.type });
  }
}

const millisecondsPerDay = 86_400_000;
const durationUnits = new Map([
  ['MILLISECONDS', 1], ['SECONDS', 1000], ['MINUTES', 60_000], ['HOURS', 3_600_000], ['DAYS', millisecondsPerDay],
]);
const calendarUnits = new Set(['WEEKS', 'MONTHS', 'QUARTERS', 'YEARS']);

export function validAggregationDuration(spec: Json): boolean {
  if (!Number.isSafeInteger(spec.value) || spec.value < 1) return false;
  if (calendarUnits.has(spec.unit)) return spec.value === 1;
  const width = durationUnits.get(spec.unit);
  return width !== undefined && Number.isSafeInteger(width * spec.value);
}

function durationBucket(spec: Json, value: unknown, isDate: boolean): string | undefined {
  if (typeof value !== 'string') return undefined;
  const instant = Date.parse(value);
  if (!Number.isFinite(instant)) return undefined;
  const width = durationUnits.get(spec.unit);
  let start: Date;
  if (width !== undefined) {
    const step = width * spec.value;
    start = new Date(Math.floor(instant / step) * step);
  } else {
    start = new Date(instant);
    start.setUTCHours(0, 0, 0, 0);
    if (spec.unit === 'WEEKS') {
      start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
    } else {
      const month = start.getUTCMonth();
      const firstMonth = spec.unit === 'YEARS' ? 0 : spec.unit === 'QUARTERS' ? month - month % 3 : month;
      start.setUTCMonth(firstMonth, 1);
    }
  }
  if (!Number.isFinite(start.getTime())) throw bad('InvalidAggregationDuration');
  const iso = start.toISOString();
  return isDate ? iso.split('T')[0] : iso;
}

// Compute the lower bound in decimal units so a boundary such as 0.3 / 0.1
// does not fall into the preceding bucket due to binary rounding.
function fixedWidthStart(value: number | bigint, width: number): number | string {
  if ((typeof value === 'number' && !Number.isFinite(value)) || !Number.isFinite(width) || width <= 0) {
    throw bad('UnsupportedAggregation');
  }
  if (typeof value === 'number' && Number.isSafeInteger(value) && Number.isSafeInteger(width)) {
    return Math.floor(value / width) * width;
  }
  const decimal = (n: number | bigint) => {
    const [digits, exp] = n.toString().split('e');
    const fraction = digits.split('.')[1]?.length ?? 0;
    return { units: BigInt(digits.replace('.', '')), power: Number(exp ?? 0) - fraction };
  };
  const x = decimal(value);
  const w = decimal(width);
  const power = Math.min(x.power, w.power);
  const numerator = x.units * 10n ** BigInt(x.power - power);
  const step = w.units * 10n ** BigInt(w.power - power);
  const index = numerator / step - (numerator % step < 0n ? 1n : 0n);
  if (typeof value === 'bigint') {
    const units = index * step;
    if (power === 0) return String(units);
    const digits = String(units < 0n ? -units : units).padStart(1 - power, '0');
    const fraction = digits.slice(power).replace(/0+$/, '');
    return (units < 0n ? '-' : '') + digits.slice(0, power) + (fraction ? '.' + fraction : '');
  }
  const start = Number(String(index * step) + 'e' + power);
  if (!Number.isFinite(start)) throw bad('UnsupportedAggregation');
  return start;
}

function groupKey(spec: Json, row: Row, type: ObjectTypeModel): { skip: boolean; value: unknown } {
  const field = aggregationField(spec, type);
  const value = row[field];
  const kind = type.properties[field].dataType.type;
  switch (spec.type) {
    case 'exact':
      if (kind === 'long') {
        const key = value ?? (spec.includeNullValues ? null : spec.defaultValue);
        if (key != null) return { skip: false, value: String(longOperand(key)) };
      }
      if (value == null) return spec.includeNullValues ? { skip: false, value: null } : spec.defaultValue !== undefined ? { skip: false, value: spec.defaultValue } : { skip: true, value };
      return { skip: false, value: kind === 'timestamp' ? parseSqlTimestamp(value)?.toString() ?? value : value };
    case 'fixedWidth': {
      if (kind === 'long' && value != null) return { skip: false, value: fixedWidthStart(longOperand(value), spec.fixedWidth) };
      if (typeof value !== 'number') return { skip: true, value };
      return { skip: false, value: fixedWidthStart(value, spec.fixedWidth) };
    }
    case 'duration': {
      const bucket = durationBucket(spec, value, type.properties[field].dataType.type === 'date');
      return { skip: bucket === undefined, value: bucket };
    }
    case 'ranges': {
      if (value == null) return { skip: true, value };
      for (const range of spec.ranges ?? []) {
        const lo = range.startValue;
        const hi = range.endValue;
        const [v, l] = comparable(value, lo ?? value, kind);
        const [w, h] = comparable(value, hi ?? value, kind);
        if ((lo === undefined || lo === null || v >= l) && (hi === undefined || hi === null || w < h)) return { skip: false, value: { startValue: lo, endValue: hi } };
      }
      return { skip: true, value };
    }
    default:
      throw bad('UnsupportedGroupByType', { type: spec.type });
  }
}

export function aggregate(result: ObjectSetResult, model: OntologyModel, body: Json): Json {
  const { hits, scope, types } = result;
  const typeName = scope ? undefined : single(hits, 'aggregate') ?? (types.size === 1 ? [...types][0] : undefined);
  const inputType = scope?.type ?? (typeName ? resolveObjectType(model, typeName) : undefined);
  const type = inputType && objectSetType(inputType, result);
  // Preserve the original labels in metrics and groups. An explicit identifier
  // also prevents the legacy dotted-field fallback from crossing namespaces.
  function resolve(spec: Json): Json {
    if (!scope || !type) return spec;
    const id = spec.propertyIdentifier;
    if (id?.type === 'property') return { ...spec, propertyIdentifier: { ...id, apiName: interfaceFieldName(id.apiName, type) } };
    if (id || typeof spec.field !== 'string') return spec;
    return { ...spec, propertyIdentifier: { type: 'property', apiName: interfaceFieldName(spec.field, type) } };
  }
  const aggregations: Json[] = (body.aggregation ?? []).map(resolve);
  const requestedGroups: Json[] = body.groupBy ?? [];
  const groupBy = requestedGroups.map(resolve);
  if (type) {
    for (const spec of aggregations) if (spec.type !== 'count') aggregationField(spec, type);
    for (const spec of groupBy) {
      const property = aggregationField(spec, type);
      if (spec.type === 'ranges' && type.properties[property].dataType.type === 'long') {
        for (const range of spec.ranges ?? []) {
          validateLongBound(range.startValue, property, 'ranges');
          validateLongBound(range.endValue, property, 'ranges');
        }
      }
      if (spec.type === 'duration') {
        if (!validAggregationDuration(spec)) throw bad('InvalidAggregationDuration', { property });
        const kind = type.properties[property].dataType.type;
        if (kind !== 'timestamp' && !(kind === 'date' && (spec.unit === 'DAYS' || calendarUnits.has(spec.unit)))) {
          throw bad('InvalidAggregationProperty', { property, groupBy: 'duration' });
        }
      }
    }
  }
  const names = aggregations.map((spec, i) => spec.name ?? (spec.type === 'count' ? 'count' : `${spec.field ?? i}.${spec.type}`));
  if (!hits.length) {
    if (groupBy.length) return { accuracy: 'ACCURATE', data: [] };
    const metrics = aggregations.flatMap((spec, i) =>
      ['count', 'exactDistinct', 'approximateDistinct'].includes(spec.type) ? [{ name: names[i], value: 0 }] : []);
    return { accuracy: 'ACCURATE', data: [{ group: {}, metrics }] };
  }
  const fields = requestedGroups.map(spec => scope && !spec.propertyIdentifier ? spec.field : fieldOf(spec, type!));
  const rowsOf = hits.map(hit => objectSetRow(hit, scope));
  const buckets = new Map<string, { group: Json; rows: Row[] }>();
  if (!groupBy.length) buckets.set('', { group: {}, rows: rowsOf });
  else {
    for (const row of rowsOf) {
      const group: Json = {};
      let skip = false;
      for (const [index, spec] of groupBy.entries()) {
        const key = groupKey(spec, row, type!);
        if (key.skip) { skip = true; break; }
        group[fields[index]] = key.value;
      }
      if (skip) continue;
      const id = JSON.stringify(group);
      if (!buckets.has(id)) buckets.set(id, { group, rows: [] });
      buckets.get(id)!.rows.push(row);
    }
  }
  let data = [...buckets.values()].map(({ group, rows }) => ({
    group, size: rows.length,
    metrics: aggregations.map((spec, i) => ({ name: names[i], value: type ? propertyMetric(spec, rows, type) : rows.length })),
  }));
  const ordered = aggregations.findIndex((spec) => spec.direction);
  if (ordered >= 0) {
    const direction = String(aggregations[ordered].direction).toUpperCase() === 'DESC' ? -1 : 1;
    data.sort((a, b) => {
      const x = a.metrics[ordered].value;
      const y = b.metrics[ordered].value;
      if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
      const decimal = compareDecimals(x, y);
      if (decimal !== undefined) return decimal * direction;
      return x === y ? 0 : (x < y ? -1 : 1) * direction;
    });
  } else {
    data.sort((a, b) => (JSON.stringify(a.group) < JSON.stringify(b.group) ? -1 : 1));
  }
  // A limit belongs to an exact grouping, within each preceding group.
  // Apply it to distinct values after ordering. Keep every child of a
  // retained value and count excluded objects only once across all levels.
  let excludedItems = 0;
  for (const [level, spec] of groupBy.entries()) {
    if (spec.type !== 'exact') continue;
    const limit = spec.maxGroupCount ?? 10_000;
    if (data.length <= limit) continue;
    const parents = new Map<string, Set<string>>();
    const prefix = fields.slice(0, level);
    data = data.filter(({ group, size }) => {
      const parent = JSON.stringify(prefix.map(field => group[field]));
      const key = JSON.stringify(group[fields[level]]);
      let selected = parents.get(parent);
      if (!selected) parents.set(parent, selected = new Set());
      if (selected.has(key)) return true;
      if (selected.size < limit) {
        selected.add(key);
        return true;
      }
      if (body.accuracy === 'REQUIRE_ACCURATE') throw bad('AggregationAccuracyNotSupported');
      excludedItems += size;
      return false;
    });
  }
  return {
    accuracy: excludedItems ? 'APPROXIMATE' : 'ACCURATE',
    ...(excludedItems ? { excludedItems } : {}),
    data: data.map((entry) => ({ group: entry.group, metrics: entry.metrics
      .filter(m => m.value !== undefined).map(({ name, value }) => ({ name, value: metricValue(value) })) })),
  };
}
