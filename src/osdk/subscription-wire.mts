import type { InterfaceScope } from './interface-sets.mts';
import type { OntologyModel } from './model.mts';

export function subscriptionKey(value: unknown): string {
  return JSON.stringify(value, (_key, entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
    return Object.fromEntries(Object.keys(entry).sort().map(key => [key, entry[key]]));
  });
}

export function subscriptionSelection(model: OntologyModel, type: string, properties: string[], scope?: InterfaceScope) {
  if (!scope) return properties;
  const mapping = scope.mappings.get(type) ?? {};
  const requested = properties.length ? properties : Object.keys(scope.type.properties);
  const selected = requested.flatMap(name => Object.hasOwn(mapping, name) ? [mapping[name]] : []);
  // wireObject uses an empty list to select every property.
  return selected.length ? selected : [model.objectTypes[type].primaryKey];
}
