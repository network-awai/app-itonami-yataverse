import type { InterfaceDeclaration, InterfaceLinkDeclaration } from './interface-sets.mts';
import type { LinkModel, ObjectTypeModel } from './model.mts';
import { interfaceFieldName } from './interface-field.mts';
import { interfaceHierarchy, inheritImplementations } from './interface-inheritance.mts';

type Json = Record<string, any>;

function declarations(id: string, input: Json[]): Record<string, InterfaceLinkDeclaration> {
  if (!Array.isArray(input)) throw new Error(`invalid links on ${id}`);
  const links = new Map<string, InterfaceLinkDeclaration>();
  for (const def of input) {
    const name = def?.metadata?.apiName;
    const target = def?.linkedEntityTypeId;
    const kind = target?.type;
    if (typeof name !== 'string' || !name || links.has(name)
        || (kind !== 'interfaceType' && kind !== 'objectType')
        || typeof target[kind] !== 'string' || !target[kind]
        || (def.cardinality !== 'SINGLE' && def.cardinality !== 'MANY')
        || typeof def.required !== 'boolean') {
      throw new Error(`invalid interface link ${id}.${name}`);
    }
    links.set(name, {
      linkedEntityApiName: {
        type: kind === 'interfaceType' ? 'interfaceTypeApiName' : 'objectTypeApiName',
        apiName: target[kind],
      },
      cardinality: def.cardinality === 'SINGLE' ? 'ONE' : 'MANY',
      required: def.required,
      displayName: def.metadata.displayName ?? name,
      ...(def.metadata.description !== undefined ? { description: def.metadata.description } : {}),
    });
  }
  return Object.fromEntries(links);
}

function implementsSide(link: LinkModel, ref: Json) {
  if (!ref || link.linkTypeId !== ref.linkTypeRid) return false;
  const side = ref.startingFromLinkTypeSide;
  if (link.pairSide) return side?.type === 'manyToManyLinkTypeSide'
    && side.manyToManyLinkTypeSide === link.pairSide + '_SIDE';
  return side?.type === 'oneToManyLinkTypeSide'
    && side.oneToManyLinkTypeSide === (link.cardinality === 'MANY' ? 'ONE_SIDE' : 'MANY_SIDE');
}

export function bindMakerLinks(ontology: Json, items: InterfaceDeclaration[],
  objectTypes: Record<string, ObjectTypeModel>, links: LinkModel[], importedInterfaces: Record<string, Json> = {}) {
  for (const item of items) {
    const input = (ontology.interfaceTypes?.[item.id] ?? importedInterfaces?.[item.id])?.interfaceType?.links;
    if (input !== undefined) {
      const declared = declarations(item.id, input);
      if (Object.keys(declared).length) item.links = declared;
    }
  }
  const hierarchy = interfaceHierarchy(items);
  const bySource = new Map<string, LinkModel[]>();
  for (const link of links) {
    const sides = bySource.get(link.sourceType) ?? [];
    sides.push(link);
    bySource.set(link.sourceType, sides);
  }
  const catalog = new Map(items.map(item => [item.id, item]));
  for (const item of items) {
    const keys = Object.fromEntries(hierarchy.get(item.id)!.links);
    const byType = new Map<string, Record<string, string[]>>();
    for (const type of item.implementingTypes ?? []) {
      if (!Object.hasOwn(ontology.objectTypes ?? {}, type)) continue;
      const impl = ontology.objectTypes[type].objectType.implementsInterfaces2
        .find((entry: Json) => entry.interfaceTypeApiName === item.id);
      const bindings = impl.linksV2 === undefined ? {} : impl.linksV2;
      if (!bindings || typeof bindings !== 'object' || Array.isArray(bindings)) {
        throw new Error(`invalid linksV2 on ${type}.${item.id}`);
      }
      const outgoing = bySource.get(type) ?? [];
      const names = new Map<string, string[]>();
      for (const [key, refs] of Object.entries(bindings)) {
        const name = interfaceFieldName(key, { apiName: item.id, properties: keys });
        if (!Object.hasOwn(keys, name) || names.has(name) || !Array.isArray(refs) || !refs.length) {
          throw new Error(`invalid interface link mapping ${type}.${key}`);
        }
        const sides = refs.map(ref => {
          const matches = outgoing.filter(link => implementsSide(link, ref));
          // Runtime lookup uses the source and side name. Two distinct
          // relations with that same key would unintentionally broaden it.
          if (matches.length !== 1 || outgoing.filter(link => link.apiName === matches[0].apiName).length !== 1) {
            throw new Error(`invalid implementing side ${type}.${key}`);
          }
          return matches[0].apiName;
        });
        if (new Set(sides).size !== sides.length) throw new Error(`duplicate implementing side ${type}.${key}`);
        names.set(name, sides);
      }
      if (names.size) byType.set(type, Object.fromEntries(names));
    }
    if (byType.size) item.linkMapping = Object.fromEntries(byType);
  }
  // Include inherited implementations when verifying a target interface.
  const expanded = inheritImplementations(items, hierarchy);
  const targets = new Map(expanded.map(item => [item.id, new Set(item.implementingTypes)]));
  for (const item of expanded) {
    for (const [name, owner] of hierarchy.get(item.id)!.links) {
      const def = catalog.get(owner)!.links![name];
      const target = def.linkedEntityApiName;
      const accepts = target.type === 'interfaceTypeApiName' ? targets.get(target.apiName)
        : Object.hasOwn(objectTypes, target.apiName) ? new Set([target.apiName]) : undefined;
      if (!accepts) throw new Error(`unknown interface link target ${item.id}.${name}`);
      for (const type of item.implementingTypes ?? []) {
        const mapping = item.linkMapping?.[type];
        const sides = mapping && Object.hasOwn(mapping, name) ? mapping[name] : [];
        if (def.required && !sides.length) throw new Error(`missing required interface link ${type}.${name}`);
        for (const side of sides) {
          const link = bySource.get(type)!.find(link => link.apiName === side)!;
          if (!accepts.has(link.targetType)) throw new Error(`invalid interface link target ${type}.${name}`);
          const fk = ontology.linkTypes?.[link.linkTypeId]?.linkType?.definition?.oneToMany;
          if (def.cardinality === 'ONE' && link.cardinality !== 'ONE' && fk?.cardinalityHint !== 'ONE_TO_ONE') {
            throw new Error(`invalid interface link cardinality ${type}.${name}`);
          }
        }
      }
    }
  }
  return expanded;
}
