// Deterministic synthetic rows for an ontology model, plus a schema-driven
// importer for local history JSON.
//
// Synthetic rows are what CI and a fresh data directory use. They contain no
// host data: every value is derived from property names and row indices.
// Foreign keys follow the model's links so every link direction has matches.
import type { OntologyModel, WireDataType } from './model.mts';
import { coerceValue, type Row } from './store.mts';
import { attachmentCardinality } from './attachment-values.mts';

const BASE_TIME = Date.UTC(2026, 11, 1, 0, 0, 0);

function syntheticValue(dataType: WireDataType, prop: string, i: number): unknown {
  switch (dataType.type) {
    case 'string': return `${prop}-${'abc'[i % 3]}`;
    case 'integer': case 'short': case 'byte': case 'long': return (i * 7) % 50;
    case 'double': case 'float': case 'decimal': return i * 1.5;
    case 'boolean': return i % 2 === 0;
    case 'timestamp': return new Date(BASE_TIME + i * 3_600_000).toISOString();
    case 'date': return new Date(BASE_TIME + i * 86_400_000).toISOString().slice(0, 10);
    case 'array': return attachmentCardinality(dataType) === 'multiple'
      ? [] : [syntheticValue(dataType.subType as WireDataType, prop, i)];
    case 'struct': return dataType.structFieldTypes && Object.fromEntries(dataType.structFieldTypes.map(field =>
      [field.apiName, syntheticValue(field.dataType, field.apiName, i) ?? null]));
    default: return undefined;
  }
}

function syntheticKey(dataType: WireDataType, prop: string, i: number): unknown {
  switch (dataType.type) {
    case 'string': return `${prop}:${String(i).padStart(3, '0')}`;
    case 'timestamp': return new Date(BASE_TIME + i * 1000).toISOString();
    case 'date': return new Date(BASE_TIME + i * 86_400_000).toISOString().slice(0, 10);
    default: return i + 1;
  }
}

export function syntheticRows(model: OntologyModel, perType = 12): Record<string, Row[]> {
  const out: Record<string, Row[]> = {};
  for (const type of Object.values(model.objectTypes)) {
    const rows: Row[] = [];
    for (let i = 0; i < perType; i++) {
      const row: Row = {};
      for (const [name, prop] of Object.entries(type.properties)) {
        if (name === type.primaryKey) row[name] = syntheticKey(prop.dataType, name, i);
        else if (i % 4 !== 3) {
          const value = syntheticValue(prop.dataType, name, i);
          if (value !== undefined) row[name] = value;
        }
      }
      rows.push(row);
    }
    out[type.apiName] = rows;
  }
  // Point foreign keys at existing rows on the one side, in model order.
  for (const link of model.links) {
    if (link.pairSide || link.cardinality !== 'MANY') continue;
    const sources = out[link.sourceType];
    const targets = out[link.targetType];
    const targetType = model.objectTypes[link.targetType];
    if (!sources || !targets || !targetType) continue;
    const usable = sources.filter((row) => row[link.sourceKey] !== undefined);
    if (!usable.length) continue;
    if (link.foreignKeyProperty === targetType.primaryKey) {
      out[link.targetType] = targets.slice(0, usable.length).map((row, i) => ({ ...row, [link.targetKey]: usable[i][link.sourceKey] }));
    } else {
      // Three targets per source, so MANY links return more than one row.
      targets.forEach((row, i) => { row[link.targetKey] = usable[Math.floor(i / 3) % usable.length][link.sourceKey]; });
    }
  }
  return out;
}

/**
 * Collect rows for `model` from arbitrary history JSON documents.
 *
 * A document contributes rows when it has `{ <ObjectTypeApiName>: [rows] }`
 * maps at any depth, or arrays of objects that carry a type's primary key and
 * whose keys are all properties of exactly one type. Values that do not fit a
 * property's type are dropped; later documents overwrite earlier rows.
 */
export function rowsFromHistory(model: OntologyModel, documents: Iterable<unknown>): Record<string, Row[]> {
  const found = new Map<string, Map<string, Row>>();
  const types = Object.values(model.objectTypes);
  const add = (typeName: string, raw: Record<string, unknown>) => {
    const type = model.objectTypes[typeName];
    const row: Row = {};
    for (const [name, value] of Object.entries(raw)) {
      const prop = type.properties[name];
      if (!prop || value === null || value === undefined) continue;
      try {
        const coerced = coerceValue(prop.dataType, value);
        if (coerced !== undefined) row[name] = coerced;
      } catch { /* drop values that do not match the declared type */ }
    }
    if (row[type.primaryKey] === undefined) return;
    if (!found.has(typeName)) found.set(typeName, new Map());
    found.get(typeName)!.set(JSON.stringify(row[type.primaryKey]), row);
  };
  const matchType = (item: Record<string, unknown>) => {
    const keys = Object.keys(item);
    const candidates = types.filter((type) => item[type.primaryKey] !== undefined
      && keys.every((key) => key in type.properties));
    return candidates.length === 1 ? candidates[0].apiName : undefined;
  };
  const walk = (node: unknown, depth: number) => {
    if (depth > 8 || node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          const typeName = matchType(item as Record<string, unknown>);
          if (typeName) { add(typeName, item as Record<string, unknown>); continue; }
        }
        walk(item, depth + 1);
      }
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (model.objectTypes[key] && Array.isArray(value)) {
        for (const item of value) if (item && typeof item === 'object') add(key, item as Record<string, unknown>);
      } else if (model.objectTypes[key] && value && typeof value === 'object') {
        add(key, value as Record<string, unknown>);
      } else {
        walk(value, depth + 1);
      }
    }
  };
  for (const document of documents) walk(document, 0);
  return Object.fromEntries([...found].map(([name, rows]) => [name, [...rows.values()]]));
}
