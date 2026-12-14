import { MAX_VECTOR_NEIGHBORS, vectorValues } from '../ontology-vector-types.mts';
import { compileGeoFilter, isGeoFilter } from './geo-filters.mts';
import { compileRegexFilter } from './regex-filter.mts';
import { compileIntervalFilter } from './interval-filter.mts';
import { supportsTermSearch } from './search-terms.mts';

type Json = Record<string, any>;

export function record(value: unknown): value is Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function scalar(value: unknown): boolean {
  return value === null || typeof value === 'string' || typeof value === 'boolean'
    || (typeof value === 'number' && Number.isFinite(value));
}

export function field(spec: Json): boolean {
  const identifier = spec.propertyIdentifier;
  return identifier === undefined
    ? typeof spec.field === 'string'
    : record(identifier) && (identifier.type === 'primaryKeyProperty' || identifier.type === 'titleProperty'
      || (identifier.type === 'property' && typeof identifier.apiName === 'string'));
}

function structFieldSelector(value: unknown): boolean {
  return record(value) && value.type === 'structField'
    && typeof value.propertyApiName === 'string' && value.propertyApiName.length > 0
    && typeof value.structFieldApiName === 'string' && value.structFieldApiName.length > 0;
}

export function supportsWhere(where: unknown, depth: number, maxDepth = 12): boolean {
  if (!record(where) || depth > maxDepth) return false;
  const { type, value } = where;
  if (type === 'and' || type === 'or') {
    return Array.isArray(value) && value.length <= 128 && value.every((item) => supportsWhere(item, depth + 1, maxDepth));
  }
  if (type === 'not') return supportsWhere(value, depth + 1, maxDepth);
  if (!field(where) && !structFieldSelector(where.propertyIdentifier)) return false;
  if (isGeoFilter(type)) return compileGeoFilter(where) !== undefined;
  if (type === 'in') return Array.isArray(value) && value.length <= 128 && value.every(scalar);
  if (type === 'isNull') return value === undefined || typeof value === 'boolean';
  if (['eq', 'lt', 'gt', 'lte', 'gte', 'contains'].includes(type)) return scalar(value);
  if (type === 'regex') return compileRegexFilter(where) !== undefined;
  if (type === 'interval') return compileIntervalFilter(where) !== undefined;
  return supportsTermSearch(where);
}

const derivedAggregations = new Set([
  'get', 'sum', 'avg', 'min', 'max', 'exactDistinct', 'approximateDistinct',
  'approximatePercentile', 'collectList', 'collectSet',
]);

function supportsDerivedSource(source: unknown, depth: number): boolean {
  if (!record(source) || depth > 12) return false;
  switch (source.type) {
    case 'methodInput': return true;
    case 'searchAround': return typeof source.link === 'string' && supportsDerivedSource(source.objectSet, depth + 1);
    case 'filter': return supportsWhere(source.where, depth) && supportsDerivedSource(source.objectSet, depth + 1);
    default: return false;
  }
}

function supportsDerivedExpression(expression: unknown, depth: number): boolean {
  if (!record(expression) || depth > 12) return false;
  const valid = (operand: unknown) => supportsDerivedExpression(operand, depth + 1);
  switch (expression.type) {
    case 'property': return typeof expression.apiName === 'string';
    case 'absoluteValue': case 'negate': return valid(expression.property);
    case 'extract': return ['DAYS', 'MONTHS', 'QUARTERS', 'YEARS'].includes(expression.part) && valid(expression.property);
    case 'subtract': case 'divide': return valid(expression.left) && valid(expression.right);
    case 'greatest': case 'least': case 'add': case 'multiply':
      return Array.isArray(expression.properties) && expression.properties.length >= 2
        && expression.properties.length <= 16 && expression.properties.every(valid);
    case 'selection': {
      const op = expression.operation;
      if (!record(op) || !supportsDerivedSource(expression.objectSet, depth + 1)) return false;
      if (op.type === 'count') return true;
      if (!derivedAggregations.has(op.type) || typeof op.selectedPropertyApiName !== 'string') return false;
      if (op.type === 'approximatePercentile') return typeof op.approximatePercentile === 'number'
        && op.approximatePercentile >= 0 && op.approximatePercentile <= 1;
      if (op.type === 'collectList' || op.type === 'collectSet') return Number.isInteger(op.limit) && op.limit >= 1 && op.limit <= 100;
      return true;
    }
    default: return false;
  }
}

export function supportsDerivedProperties(definitions: unknown): definitions is Json {
  if (!record(definitions)) return false;
  const entries = Object.entries(definitions);
  return entries.length <= 32 && entries.every(([name, value]) =>
    /^[a-zA-Z_][a-zA-Z0-9_]{0,127}$/.test(name) && !name.startsWith('__')
      && name !== 'constructor' && name !== 'prototype' && supportsDerivedExpression(value, 0));
}

export function supportsNearestNeighbors(node: Json): boolean {
  const { numNeighbors, propertyIdentifier, query, similarityThreshold } = node;
  return Number.isInteger(numNeighbors) && numNeighbors >= 1 && numNeighbors <= MAX_VECTOR_NEIGHBORS
    && record(propertyIdentifier) && propertyIdentifier.type === 'property'
    && typeof propertyIdentifier.apiName === 'string' && propertyIdentifier.apiName.length > 0
    && (similarityThreshold === undefined || (typeof similarityThreshold === 'number' && Number.isFinite(similarityThreshold)))
    && record(query) && ((query.type === 'vector' && vectorValues(query.value))
      || (query.type === 'text' && typeof query.value === 'string' && query.value.trim().length > 0));
}

export function derivedLinkDepth(expression: Json): number {
  switch (expression.type) {
    case 'selection': {
      let depth = 0;
      for (let source = expression.objectSet; source.type !== 'methodInput'; source = source.objectSet) {
        if (source.type === 'searchAround') depth++;
      }
      return depth;
    }
    case 'subtract': case 'divide':
      return Math.max(derivedLinkDepth(expression.left), derivedLinkDepth(expression.right));
    case 'absoluteValue': case 'negate': case 'extract':
      return derivedLinkDepth(expression.property);
    case 'greatest': case 'least': case 'add': case 'multiply':
      return Math.max(...expression.properties.map(derivedLinkDepth));
    default: return 0;
  }
}

export function supportsObjectSet(set: unknown, depth = 0): boolean {
  if (!record(set) || depth > 12) return false;
  switch (set.type) {
    case 'base': return typeof set.objectType === 'string';
    case 'interfaceBase': return typeof set.interfaceType === 'string' && set.interfaceType.length > 0
      && (set.includeAllBaseObjectProperties === undefined || typeof set.includeAllBaseObjectProperties === 'boolean');
    case 'static': return Array.isArray(set.objects) && set.objects.length <= 128
      && set.objects.every((rid) => typeof rid === 'string');
    case 'reference': return typeof set.reference === 'string';
    case 'filter': return supportsWhere(set.where, depth) && supportsObjectSet(set.objectSet, depth + 1);
    case 'withProperties': return supportsDerivedProperties(set.derivedProperties) && supportsObjectSet(set.objectSet, depth + 1);
    case 'nearestNeighbors': return supportsNearestNeighbors(set) && supportsObjectSet(set.objectSet, depth + 1);
    case 'searchAround': return typeof set.link === 'string' && supportsObjectSet(set.objectSet, depth + 1);
    case 'interfaceLinkSearchAround': return typeof set.interfaceLink === 'string' && set.interfaceLink.length > 0
      && supportsObjectSet(set.objectSet, depth + 1);
    case 'asType': return typeof set.entityType === 'string' && supportsObjectSet(set.objectSet, depth + 1);
    case 'asBaseObjectTypes': return supportsObjectSet(set.objectSet, depth + 1);
    case 'union': case 'intersect': case 'subtract':
      return Array.isArray(set.objectSets) && set.objectSets.length <= 32
        && set.objectSets.every((item) => supportsObjectSet(item, depth + 1));
    default: return false;
  }
}
