import { parseInt64 } from '../ontology-sql-int64.mts';
import { resolveObjectType, type OntologyModel, type WireDataType } from './model.mts';
import { StoreError, type PrimaryKey } from './store.mts';

// OSDK reads long as a decimal string, even when SQL and the store can use a
// safe number. Keep those internal values intact for joins, edits and cursors.
function longString(value: unknown): string {
  const integer = parseInt64(value);
  if (integer === undefined) throw new Error('Invalid signed 64-bit ontology value');
  return String(integer);
}

export function wirePrimaryKey(model: OntologyModel, name: string, key: PrimaryKey): PrimaryKey {
  const type = resolveObjectType(model, name);
  if (!type) throw new StoreError(404, 'NOT_FOUND', 'ObjectTypeNotFound', { objectType: name });
  return type.properties[type.primaryKey].dataType.type === 'long' ? longString(key) : key;
}

export function wireProperty(type: WireDataType | undefined, value: unknown): unknown {
  if (value == null) return value;
  switch (type?.type) {
    case 'long': return longString(value);
    case 'array':
      return Array.isArray(value) ? value.map(item => wireProperty(type.subType as WireDataType, item)) : value;
    case 'struct': {
      if (typeof value !== 'object' || Array.isArray(value)) return value;
      const fields: Record<string, unknown> = { ...value };
      for (const { apiName, dataType } of type.structFieldTypes ?? []) {
        if (Object.hasOwn(fields, apiName)) fields[apiName] = wireProperty(dataType, fields[apiName]);
      }
      return fields;
    }
    case 'map':
      return Array.isArray(value) ? value.map(([key, item]) =>
        [wireProperty(type.keyType as WireDataType, key), wireProperty(type.valueType as WireDataType, item)]) : value;
    default: return value;
  }
}
