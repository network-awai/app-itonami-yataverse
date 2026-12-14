import type { Hit } from './query.mts';
import { StoreError } from './store.mts';

export type PropertyMarkingSummary = {
  conjunctive?: string[];
  disjunctive?: string[][];
  containerConjunctive?: string[];
  containerDisjunctive?: string[][];
};
export type PropertyMarkingLookup = (hit: Hit, property: string, element?: number) => readonly PropertyMarkingSummary[] | undefined;

export type PropertySecurities = {
  disjunction: Array<({ type: 'propertyMarkingSummary' } & PropertyMarkingSummary) | { type: 'errorComputingSecurity' }>;
};

type Json = Record<string, any>;
const unwrappedObjectMetadata = new Set(['__apiName', '__rid', '__score', '$apiName', '$rid', '$score']);

export function objectPropertySecurityTable(lookup?: PropertyMarkingLookup) {
  const securities: PropertySecurities[] = [];
  const indices = new Map<string, number>();

  function index(summary: readonly PropertyMarkingSummary[] | undefined): number {
    const key = JSON.stringify(summary ?? null);
    const existing = indices.get(key);
    if (existing !== undefined) return existing;
    const position = securities.length;
    indices.set(key, position);
    securities.push({
      disjunction: summary
        ? summary.map(entry => ({ type: 'propertyMarkingSummary', ...entry }))
        : [{ type: 'errorComputingSecurity' }],
    });
    return position;
  }

  function secure(projected: Json, hit: Hit, primaryKey: string, titleProperty: string,
    sourceIndices?: ReadonlyMap<string, number>): Json {
    for (const [name, value] of Object.entries(projected)) {
      if (unwrappedObjectMetadata.has(name)) continue;
      if (value == null) {
        delete projected[name];
        continue;
      }
      const property = name === '__primaryKey' || name === '$primaryKey' ? primaryKey
        : name === '__title' || name === '$title' ? titleProperty : name;
      const fromSource = !hit.derived || !Object.hasOwn(hit.derived, name);
      const secured = (field: unknown, element?: number) => ({
        value: field,
        propertySecurityIndex: index(fromSource && field != null ? lookup?.(hit, property, sourceIndices?.get(property) ?? element) : undefined),
      });
      projected[name] = Array.isArray(value) ? value.map(secured) : secured(value);
    }
    return projected;
  }

  return { securities, secure };
}

/** A materialized result can contain markings for values on several pages. */
export function remapPropertySecurities(data: Json[], source: PropertySecurities[]) {
  const propertySecurities: PropertySecurities[] = [];
  const indices = new Map<number, number>();

  function remap(value: unknown) {
    if (!value || typeof value !== 'object' || !('value' in value) || !('propertySecurityIndex' in value)) return value;
    const previous = value.propertySecurityIndex;
    if (typeof previous !== 'number' || !Number.isInteger(previous) || previous < 0 || previous >= source.length) {
      throw new StoreError(409, 'CONFLICT', 'ConsistentSnapshotError');
    }
    let position = indices.get(previous);
    if (position === undefined) {
      position = propertySecurities.length;
      indices.set(previous, position);
      propertySecurities.push(source[previous]);
    }
    return { ...value, propertySecurityIndex: position };
  }

  return {
    data: data.map(row => Object.fromEntries(Object.entries(row)
      .map(([name, value]) => [name, Array.isArray(value) ? value.map(remap) : remap(value)]))),
    propertySecurities,
  };
}
