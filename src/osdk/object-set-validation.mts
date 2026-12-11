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

export function supportsWhere(where: unknown, depth: number, maxDepth = 12): boolean {
  if (!record(where) || depth > maxDepth) return false;
  const { type, value } = where;
  if (type === 'and' || type === 'or') {
    return Array.isArray(value) && value.length <= 128 && value.every((item) => supportsWhere(item, depth + 1, maxDepth));
  }
  if (type === 'not') return supportsWhere(value, depth + 1, maxDepth);
  if (!field(where)) return false;
  if (type === 'in') return Array.isArray(value) && value.length <= 128 && value.every(scalar);
  if (type === 'isNull') return value === undefined || typeof value === 'boolean';
  if (['eq', 'lt', 'gt', 'lte', 'gte', 'contains'].includes(type)) return scalar(value);
  // The local evaluator's regular expressions use the JS engine, so that
  // operator needs a bounded implementation before it can run on the Worker.
  return ['startsWith', 'containsAnyTerm', 'containsAllTerms', 'containsAllTermsInOrder',
    'containsAllTermsInOrderPrefixLastTerm'].includes(type) && typeof value === 'string';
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
