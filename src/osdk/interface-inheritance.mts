import type { InterfaceDeclaration } from './interface-sets.mts';
import type { SnapshotRegistry } from './car-object-sets.mts';

type Lineage = {
  ancestors: string[];
  fields: Map<string, string>;
  links: Map<string, string>;
};

function names(declaration: InterfaceDeclaration) {
  return Array.isArray(declaration.properties) ? declaration.properties : Object.keys(declaration.properties);
}

// Keep the declaring interface for each member. A diamond can visit a
// declaration twice, but two independent declarations cannot share a key.
export function interfaceHierarchy(declarations: InterfaceDeclaration[]) {
  const catalog = new Map(declarations.map(item => [item.id, item]));
  const resolved = new Map<string, Lineage>();
  const active = new Set<string>();
  function visit(id: string): Lineage {
    const known = resolved.get(id);
    if (known) return known;
    const item = catalog.get(id);
    if (!item) throw new Error(`unknown parent interface ${id}`);
    if (active.has(id)) throw new Error(`cyclic interface inheritance at ${id}`);
    active.add(id);
    const parents = item.extendsInterfaces ?? [];
    if (!Array.isArray(parents) || new Set(parents).size !== parents.length) {
      throw new Error(`invalid parent interfaces on ${id}`);
    }
    const ancestors = new Set(parents);
    const fields = new Map(names(item).map(key => [key, id]));
    const links = new Map(Object.keys(item.links ?? {}).map(key => [key, id]));
    for (const parent of parents) {
      const inherited = visit(parent);
      for (const ancestor of inherited.ancestors) ancestors.add(ancestor);
      for (const [source, target] of [[inherited.fields, fields], [inherited.links, links]]) {
        for (const [key, owner] of source) {
          if (target.has(key) && target.get(key) !== owner) throw new Error(`ambiguous interface member ${id}.${key}`);
          target.set(key, owner);
        }
      }
    }
    active.delete(id);
    const value = { ancestors: [...ancestors], fields, links };
    resolved.set(id, value);
    return value;
  }
  for (const item of declarations) visit(item.id);
  return resolved;
}

// Preserve only the mappings for members of the target ancestor. Never
// infer that an object implementing a parent also implements its children.
export function inheritImplementations(declarations: InterfaceDeclaration[], hierarchy = interfaceHierarchy(declarations)) {
  if (!declarations.some(item => item.extendsInterfaces?.length)) return declarations;
  const result = new Map(declarations.map(item => [item.id, {
    ...item, implementingTypes: [...(item.implementingTypes ?? [])],
    propertyMapping: { ...item.propertyMapping }, linkMapping: { ...item.linkMapping },
  }]));
  for (const item of declarations) {
    for (const ancestor of hierarchy.get(item.id)!.ancestors) {
      const target = result.get(ancestor)!;
      const lineage = hierarchy.get(ancestor)!;
      for (const type of item.implementingTypes ?? []) {
        const seen = target.implementingTypes.includes(type);
        if (!seen) target.implementingTypes.push(type);
        for (const kind of ['propertyMapping', 'linkMapping'] as const) {
          const keys = kind === 'propertyMapping' ? lineage.fields : lineage.links;
          const mapping = item[kind]?.[type] ?? {};
          const previous = target[kind][type] ?? {};
          const subset = Object.fromEntries(Object.entries(mapping).filter(([name]) => keys.has(name)));
          if (seen) {
            for (const name of keys.keys()) {
              if (JSON.stringify(previous[name]) !== JSON.stringify(subset[name])) {
                throw new Error(`conflicting implementation of ${ancestor}.${name} on ${type}`);
              }
            }
          } else target[kind][type] = subset;
        }
      }
    }
  }
  return [...result.values()];
}

export function registryInterfaces(registry: Pick<SnapshotRegistry, 'interfaces' | 'objectTypes'>) {
  return (registry.interfaces ?? []).map(iface => {
    const implementingTypes = registry.objectTypes.filter(type =>
      type.implements?.includes(iface.id) || (iface.rid && type.implements?.includes(iface.rid)));
    return {
      ...iface, implementingTypes: implementingTypes.map(type => type.id),
      propertyMapping: Object.fromEntries(implementingTypes.map(type => [
        type.id, type.propertyMapping?.[iface.id] ?? (iface.rid ? type.propertyMapping?.[iface.rid] : undefined) ?? {},
      ])),
      linkMapping: Object.fromEntries(implementingTypes.map(type => [
        type.id, type.linkMapping?.[iface.id] ?? (iface.rid ? type.linkMapping?.[iface.rid] : undefined) ?? {},
      ])),
    };
  });
}

export function inheritedMembers(declarations: InterfaceDeclaration[]) {
  const hierarchy = interfaceHierarchy(declarations);
  const catalog = new Map(declarations.map(item => [item.id, item]));
  return inheritImplementations(declarations, hierarchy).map(item => {
    const lineage = hierarchy.get(item.id)!;
    const properties = Object.fromEntries([...lineage.fields].map(([key, owner]) => {
      const props = catalog.get(owner)!.properties;
      return [key, Array.isArray(props) ? undefined : props[key]];
    }));
    const links = Object.fromEntries([...lineage.links].map(([key, owner]) => [key, catalog.get(owner)!.links![key]]));
    return { ...item, properties, links, lineage };
  });
}
