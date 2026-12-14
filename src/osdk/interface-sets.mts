import { sharedMetadata } from './shared-properties.mts';
import { inheritedMembers } from './interface-inheritance.mts';
import { parseOntologyType } from '../ontology-sql-types.mts';
import { geoPropertyValue, isGeoProperty } from './geo-filters.mts';
import type { LinkModel, ObjectTypeModel, OntologyModel, PropertyModel } from './model.mts';
import { StoreError, type Row } from './store.mts';
import { timeSeriesMetadataType } from './time-series.mts';

export interface InterfaceLinkDeclaration {
  linkedEntityApiName: { type: 'objectTypeApiName' | 'interfaceTypeApiName'; apiName: string };
  cardinality: 'ONE' | 'MANY';
  rid?: string;
  displayName?: string;
  description?: string;
  required?: boolean;
}

export interface InterfaceDeclaration {
  id: string;
  rid?: string;
  name?: string;
  ontology?: string;
  properties: string[] | Record<string, string>;
  implementingTypes?: string[];
  /** Maker's propertiesV2 map is exhaustive, including when empty. */
  explicitProperties?: boolean;
  extendsInterfaces?: string[];
  /** Shared API name to implementation requirement, excluding inherited members. */
  sharedProperties?: Record<string, boolean>;
  legacyBindings?: Record<string, Record<string, string>>;
  propertyDefinitions?: Record<string, PropertyModel & { requireImplementation: boolean }>;
  propertyMapping?: Record<string, Record<string, string>>;
  links?: Record<string, InterfaceLinkDeclaration>;
  linkMapping?: Record<string, Record<string, string[]>>;
}

type InterfaceLink = InterfaceLinkDeclaration & { apiName: string; rid: string; displayName: string; required: boolean };

export interface InterfaceScope {
  type: ObjectTypeModel;
  requiredProperties?: ReadonlySet<string>;
  legacyBindings?: Record<string, Record<string, string>>;
  shared?: ReadonlyMap<string, ReturnType<typeof sharedMetadata> & { required: boolean }>;
  inheritance?: {
    parents: string[]; ancestors: string[];
    fields: Map<string, string>; links: Map<string, string>;
  };
  rid: string;
  mappings: ReadonlyMap<string, Record<string, string>>;
  links: Map<string, InterfaceLink>;
  linkMappings: Map<string, Map<string, LinkModel[]>>;
}

export function interfaceScopes(model: OntologyModel, declarations: InterfaceDeclaration[]): InterfaceScope[] {
  const scopes = new Map<string, InterfaceScope>();
  const expanded = inheritedMembers(declarations);
  const sharedByOwner = new Map(declarations.map(item => [item.id, item.sharedProperties]));
  const definitions = new Map(declarations.map(item => [item.id, item.propertyDefinitions]));
  const rids = new Map(declarations.map(item => [item.id, item.rid ?? `ri.ontology.yataverse.interface-type.${model.id}.${item.id}`]));
  for (const { id, name, properties, implementingTypes, propertyMapping, explicitProperties, extendsInterfaces, legacyBindings, lineage } of expanded) {
    const declared = Object.entries(properties);
    const shared = new Map([...lineage.fields].flatMap(([key, owner]) => {
      const bindings = sharedByOwner.get(owner);
      if (!bindings || !Object.hasOwn(bindings, key)) return [];
      return [[key, { ...sharedMetadata(model, key), required: bindings[key] }] as const];
    }));
    const members = new Map([...lineage.fields].map(([key, owner]) => [key, definitions.get(owner)?.[key]]));
    const mappings = new Map<string, Record<string, string>>();
    const types = new Map<string, PropertyModel['dataType']>();
    for (const apiName of new Set(implementingTypes)) {
      if (!Object.hasOwn(model.objectTypes, apiName)) continue;
      const objectType = model.objectTypes[apiName];
      const mapping = propertyMapping?.[apiName];
      const entries = declared.flatMap(([property]) => {
        if (explicitProperties && (!mapping || !Object.hasOwn(mapping, property))) return [];
        const local = mapping && Object.hasOwn(mapping, property) ? mapping[property] : property;
        if (!Object.hasOwn(objectType.properties, local)) return [];
        if (!types.has(property)) types.set(property, objectType.properties[local].dataType);
        return [[property, local] as const];
      });
      mappings.set(apiName, Object.fromEntries(entries));
    }
    scopes.set(id, {
      rid: rids.get(id)!,
      shared, legacyBindings,
      requiredProperties: new Set(declared.filter(([key]) => members.get(key)?.requireImplementation).map(([key]) => key)),
      ...(extendsInterfaces?.length ? { inheritance: {
        ...lineage, parents: extendsInterfaces,
        fields: new Map([...lineage.fields].map(([key, owner]) => [key, rids.get(owner)!])),
        links: new Map([...lineage.links].map(([key, owner]) => [key, rids.get(owner)!])),
      } } : {}),
      mappings,
      links: new Map(),
      linkMappings: new Map(),
      type: {
        apiName: id, displayName: name ?? id, pluralDisplayName: name ?? id,
        primaryKey: '', titleProperty: '', status: 'ACTIVE', visibility: 'NORMAL',
        properties: Object.fromEntries(declared.map(([key, dataType]) => [
          key, members.get(key) ?? { dataType: dataType ? parseOntologyType(dataType) : types.get(key) ?? { type: 'string' } },
        ])),
      },
    });
  }
  for (const declaration of expanded) {
    const scope = scopes.get(declaration.id)!;
    for (const [apiName, definition] of Object.entries(declaration.links ?? {})) {
      const target = definition.linkedEntityApiName;
      const targetScope = target.type === 'interfaceTypeApiName' ? scopes.get(target.apiName) : undefined;
      if (target.type === 'interfaceTypeApiName' ? !targetScope : !Object.hasOwn(model.objectTypes, target.apiName)) continue;
      scope.links.set(apiName, {
        ...definition, apiName, rid: definition.rid ?? `${scope.inheritance?.links.get(apiName) ?? scope.rid}.link.${apiName}`,
        displayName: definition.displayName ?? apiName, required: definition.required ?? false,
      });
      const byType = new Map<string, LinkModel[]>();
      for (const type of scope.mappings.keys()) {
        const declared = declaration.linkMapping?.[type];
        const names = new Set(declared && Object.hasOwn(declared, apiName) ? declared[apiName] : []);
        const matching = model.links.filter(link => link.sourceType === type && names.has(link.apiName)
          && (targetScope ? targetScope.mappings.has(link.targetType) : link.targetType === target.apiName));
        if (matching.length) byType.set(type, matching);
      }
      scope.linkMappings.set(apiName, byType);
    }
  }
  return [...scopes.values()];
}

export function requireInterface(scopes: readonly InterfaceScope[] | undefined, apiName: string): InterfaceScope {
  const scope = scopes?.find(item => item.type.apiName === apiName);
  if (!scope) throw new StoreError(404, 'NOT_FOUND', 'InterfaceTypeNotFound', { interfaceType: apiName });
  return scope;
}

export function interfaceRow(scope: InterfaceScope, type: string, row: Row): Row {
  return Object.fromEntries(Object.entries(scope.mappings.get(type) ?? {}).flatMap(([name, local]) => {
    if (!Object.hasOwn(row, local)) return [];
    const propertyType = scope.type.properties[name]?.dataType.type;
    if (!propertyType || !isGeoProperty(propertyType)) return [[name, row[local]]];
    const value = geoPropertyValue(propertyType, row[local]);
    return value === undefined ? [] : [[name, value]];
  }));
}

export function requireInterfaceLink(scope: InterfaceScope, apiName: string): InterfaceLink {
  const link = scope.links.get(apiName);
  if (!link) {
    throw new StoreError(404, 'NOT_FOUND', 'InterfaceLinkTypeNotFound', {
      interfaceTypeApiName: scope.type.apiName, interfaceTypeRid: scope.rid,
      interfaceLinkTypeApiName: apiName, interfaceLinkTypeRid: null,
    });
  }
  return link;
}

export function interfacePropertyMappings(scope: InterfaceScope, type: string) {
  return Object.fromEntries(Object.entries(scope.mappings.get(type) ?? {}).map(([name, propertyApiName]) =>
    [name, { type: 'localPropertyImplementation', propertyApiName }]));
}

export function interfaceMetadata(scope: InterfaceScope) {
  const { type, rid, inheritance } = scope;
  const direct = (key: string) => !inheritance || inheritance.fields.get(key) === rid;
  const allShared = [...(scope.shared ?? [])];
  const propertiesV2 = Object.fromEntries(Object.entries(type.properties).map(([apiName, property]) => {
    const shared = scope.shared?.get(apiName);
    const description = shared?.description ?? property.description;
    return [apiName, {
      apiName, rid: shared?.rid ?? `${inheritance?.fields.get(apiName) ?? rid}.property.${apiName}`,
      displayName: shared?.displayName ?? property.displayName ?? apiName,
      ...(description ? { description } : {}),
      dataType: shared?.dataType ?? timeSeriesMetadataType(property.dataType),
      requireImplementation: shared?.required ?? scope.requiredProperties?.has(apiName) ?? false,
    }];
  }));
  const own = Object.entries(propertiesV2).filter(([name]) => direct(name));
  const links = Object.fromEntries([...scope.links].filter(([name]) => !inheritance || inheritance.links.get(name) === rid));
  return {
    apiName: type.apiName, rid, displayName: type.displayName,
    properties: Object.fromEntries(allShared.filter(([name]) => direct(name))),
    allProperties: Object.fromEntries(allShared),
    propertiesV2: Object.fromEntries(own.map(([name, definition]) => {
      const shared = scope.shared?.get(name);
      return [name, shared
        ? { ...shared, type: 'interfaceSharedPropertyType' }
        : { ...definition, type: 'interfaceDefinedPropertyType', typeClasses: [] }];
    })),
    allPropertiesV2: propertiesV2,
    extendsInterfaces: inheritance?.parents ?? [], allExtendsInterfaces: inheritance?.ancestors ?? [],
    links, allLinks: Object.fromEntries(scope.links),
    implementedByObjectTypes: [...scope.mappings.keys()],
  };
}

// TypeScript OSDK 2.x strips one namespace from interface fields. Keep
// canonical keys and add only aliases that do not hide a declared field.
export function withInterfaceAliases<T>(
  scope: InterfaceScope, fields: Record<string, T>,
): Record<string, T> {
  const prefix = scope.type.apiName.slice(0, scope.type.apiName.lastIndexOf('.') + 1);
  if (!prefix) return fields;
  const aliases = Object.entries(fields).flatMap(([key, value]) => {
    if (!key.startsWith(prefix)) return [];
    const short = key.slice(prefix.length);
    if (short.split('.').some(part => !part || part.startsWith('$') || part in Object.prototype)
        || Object.hasOwn(scope.type.properties, short) || Object.hasOwn(fields, short)) return [];
    return [[short, value] as const];
  });
  return aliases.length ? { ...fields, ...Object.fromEntries(aliases) } : fields;
}

// The subscription filter matches keys literally. Only the SDK's per-type
// lookups need aliases on the interface definitions themselves.
export function runtimeInterfaceFields<T>(
  scope: InterfaceScope, fields: Record<string, T>, fetchUserAgent: unknown,
): Record<string, T> {
  return typeof fetchUserAgent === 'string' && /(?:^|[ ,])osdk-client\/2\./.test(fetchUserAgent)
    ? withInterfaceAliases(scope, fields) : fields;
}

export function runtimeInterfaceMetadata(scope: InterfaceScope, fetchUserAgent: unknown) {
  const meta = interfaceMetadata(scope);
  return { ...meta, allPropertiesV2: runtimeInterfaceFields(scope, meta.allPropertiesV2, fetchUserAgent) };
}
