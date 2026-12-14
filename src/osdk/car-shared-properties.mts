import { parseOntologyType } from '../ontology-sql-types.mts';
import { sharedTypeClasses, type SharedCatalog } from './shared-properties.mts';

export interface CarSharedProperty {
  type: string;
  displayName?: string;
  description?: string;
  rid?: string;
  typeClasses?: { kind: string; name: string }[];
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function valid(name: string) {
  return /^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/.test(name) && !['constructor', 'prototype'].includes(name);
}

export function carCatalog(input: unknown): Record<string, CarSharedProperty> {
  if (input === undefined) return {};
  if (!record(input)) throw new Error('invalid shared property catalog');
  const rids = new Set<string>();
  return Object.fromEntries(Object.entries(input).map(([name, raw]) => {
    if (!valid(name) || !record(raw) || typeof raw.type !== 'string' || !raw.type.trim()
        || (raw.rid !== undefined && (typeof raw.rid !== 'string' || !raw.rid || rids.has(raw.rid)))
        || (raw.displayName !== undefined && typeof raw.displayName !== 'string')
        || (raw.description !== undefined && typeof raw.description !== 'string')) {
      throw new Error(`invalid shared property ${name}`);
    }
    if (raw.rid) rids.add(raw.rid);
    return [name, {
      type: raw.type, typeClasses: sharedTypeClasses(raw.typeClasses),
      ...(raw.rid ? { rid: raw.rid } : {}),
      ...(raw.displayName ? { displayName: raw.displayName } : {}),
      ...(raw.description ? { description: raw.description } : {}),
    }];
  }));
}

export function carSharedModel(catalog: Record<string, CarSharedProperty>): SharedCatalog {
  return Object.fromEntries(Object.entries(catalog).map(([name, { type, typeClasses, ...meta }]) => [
    name, { ...meta, dataType: parseOntologyType(type), typeClasses: typeClasses ?? [] },
  ]));
}

export function validateSharedBindings(
  catalog: Record<string, CarSharedProperty>,
  objects: Iterable<{ id: string; attributes: Record<string, string>; sharedPropertyTypeMapping?: unknown }>,
  interfaces: Iterable<{
    id: string; properties: Record<string, string>; sharedProperties?: unknown;
    implementingTypes?: string[]; propertyMapping?: Record<string, Record<string, string>>;
  }>,
) {
  const check = (name: string, fields: Record<string, string>, field: string, id: string) => {
    if (!Object.hasOwn(catalog, name) || !Object.hasOwn(fields, field)
        || JSON.stringify(parseOntologyType(catalog[name].type)) !== JSON.stringify(parseOntologyType(fields[field]))) {
      throw new Error(`incompatible shared property ${name} on ${id}.${field}`);
    }
  };
  const columns = new Map<string, Record<string, string>>();
  for (const { id, attributes, sharedPropertyTypeMapping: mapping } of objects) {
    columns.set(id, attributes);
    if (mapping === undefined) continue;
    if (!record(mapping)) throw new Error(`invalid shared bindings on ${id}`);
    const seen = new Set<string>();
    for (const [name, field] of Object.entries(mapping)) {
      if (typeof field !== 'string' || seen.has(field)) throw new Error(`invalid shared binding on ${id}`);
      check(name, attributes, field, id);
      seen.add(field);
    }
  }
  for (const { id, properties, sharedProperties, implementingTypes, propertyMapping } of interfaces) {
    if (sharedProperties === undefined) continue;
    if (!record(sharedProperties)) throw new Error(`invalid shared declarations on ${id}`);
    for (const [name, required] of Object.entries(sharedProperties)) {
      if (typeof required !== 'boolean') throw new Error(`invalid implementation requirement on ${id}.${name}`);
      check(name, properties, name, id);
      for (const type of implementingTypes ?? []) {
        const local = columns.get(type)!;
        const mapped = propertyMapping?.[type]?.[name];
        if (!required && mapped === undefined && !Object.hasOwn(local, name)) continue;
        check(name, local, mapped ?? name, type);
      }
    }
  }
}
