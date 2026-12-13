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
  propertyMapping?: Record<string, Record<string, string>>;
  links?: Record<string, InterfaceLinkDeclaration>;
  linkMapping?: Record<string, Record<string, string[]>>;
}

type InterfaceLink = InterfaceLinkDeclaration & { apiName: string; rid: string; displayName: string; required: boolean };

export interface InterfaceScope {
  type: ObjectTypeModel;
  rid: string;
  mappings: ReadonlyMap<string, Record<string, string>>;
  links: Map<string, InterfaceLink>;
  linkMappings: Map<string, Map<string, LinkModel[]>>;
}

export function interfaceScopes(model: OntologyModel, declarations: InterfaceDeclaration[]): InterfaceScope[] {
  const scopes = new Map<string, InterfaceScope>();
  for (const { id, rid, name, properties, implementingTypes, propertyMapping, explicitProperties } of declarations) {
    const declared = Array.isArray(properties) ? properties.map(key => [key, undefined] as const) : Object.entries(properties);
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
      rid: rid ?? `ri.ontology.yataverse.interface-type.${model.id}.${id}`,
      mappings,
      links: new Map(),
      linkMappings: new Map(),
      type: {
        apiName: id, displayName: name ?? id, pluralDisplayName: name ?? id,
        primaryKey: '', titleProperty: '', status: 'ACTIVE', visibility: 'NORMAL',
        properties: Object.fromEntries(declared.map(([key, dataType]) => [
          key, { dataType: dataType ? parseOntologyType(dataType) : types.get(key) ?? { type: 'string' } },
        ])),
      },
    });
  }
  for (const declaration of declarations) {
    const scope = scopes.get(declaration.id)!;
    for (const [apiName, definition] of Object.entries(declaration.links ?? {})) {
      const target = definition.linkedEntityApiName;
      const targetScope = target.type === 'interfaceTypeApiName' ? scopes.get(target.apiName) : undefined;
      if (target.type === 'interfaceTypeApiName' ? !targetScope : !Object.hasOwn(model.objectTypes, target.apiName)) continue;
      scope.links.set(apiName, {
        ...definition, apiName, rid: definition.rid ?? `${scope.rid}.link.${apiName}`,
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
  const { type, rid } = scope;
  const propertiesV2 = Object.fromEntries(Object.entries(type.properties).map(([apiName, property]) => [
    apiName, { apiName, rid: `${rid}.property.${apiName}`, displayName: apiName, dataType: timeSeriesMetadataType(property.dataType), requireImplementation: false },
  ]));
  const links = Object.fromEntries(scope.links);
  return {
    apiName: type.apiName, rid, displayName: type.displayName,
    properties: {}, allProperties: {}, propertiesV2: Object.fromEntries(Object.entries(propertiesV2).map(([name, definition]) => [
      name, { ...definition, type: 'interfaceDefinedPropertyType' },
    ])),
    allPropertiesV2: propertiesV2,
    extendsInterfaces: [], allExtendsInterfaces: [], links, allLinks: links,
    implementedByObjectTypes: [...scope.mappings.keys()],
  };
}

// TypeScript OSDK 2.x generates short property keys in the interface's
// own namespace, but its subscription filter matches metadata keys literally.
// Add lookup keys only in the SDK's per-type runtime responses. Keep the
// canonical property definition, RID and generator inputs unchanged.
export function runtimeInterfaceFields<T>(
  scope: InterfaceScope, fields: Record<string, T>, fetchUserAgent: unknown,
): Record<string, T> {
  const prefix = scope.type.apiName.slice(0, scope.type.apiName.lastIndexOf('.') + 1);
  if (!prefix || typeof fetchUserAgent !== 'string' || !/(?:^|[ ,])osdk-client\/2\./.test(fetchUserAgent)) return fields;
  const aliases = Object.entries(fields).flatMap(([key, value]) => {
    if (!key.startsWith(prefix)) return [];
    const short = key.slice(prefix.length);
    if (short.split('.').some(part => !part || part.startsWith('$') || part in Object.prototype)
        || Object.hasOwn(scope.type.properties, short)) return [];
    return [[short, value] as const];
  });
  return aliases.length ? { ...fields, ...Object.fromEntries(aliases) } : fields;
}

export function runtimeInterfaceMetadata(scope: InterfaceScope, fetchUserAgent: unknown) {
  const meta = interfaceMetadata(scope);
  return { ...meta, allPropertiesV2: runtimeInterfaceFields(scope, meta.allPropertiesV2, fetchUserAgent) };
}
