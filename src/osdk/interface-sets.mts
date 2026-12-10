import { parseOntologyType } from '../ontology-sql-types.mts';
import type { ObjectTypeModel, OntologyModel, PropertyModel } from './model.mts';
import { StoreError, type Row } from './store.mts';

export interface InterfaceDeclaration {
  id: string;
  rid?: string;
  name?: string;
  ontology?: string;
  properties: string[] | Record<string, string>;
  implementingTypes?: string[];
  propertyMapping?: Record<string, Record<string, string>>;
}

export interface InterfaceScope {
  type: ObjectTypeModel;
  rid: string;
  mappings: ReadonlyMap<string, Record<string, string>>;
}

export function interfaceScopes(model: OntologyModel, declarations: InterfaceDeclaration[]): InterfaceScope[] {
  return declarations.map(({ id, rid, name, properties, implementingTypes, propertyMapping }) => {
    const declared = Array.isArray(properties) ? properties.map(key => [key, undefined] as const) : Object.entries(properties);
    const mappings = new Map<string, Record<string, string>>();
    const types = new Map<string, PropertyModel['dataType']>();
    for (const apiName of new Set(implementingTypes)) {
      if (!Object.hasOwn(model.objectTypes, apiName)) continue;
      const objectType = model.objectTypes[apiName];
      const mapping = propertyMapping?.[apiName];
      const entries = declared.flatMap(([property]) => {
        const local = mapping && Object.hasOwn(mapping, property) ? mapping[property] : property;
        if (!Object.hasOwn(objectType.properties, local)) return [];
        if (!types.has(property)) types.set(property, objectType.properties[local].dataType);
        return [[property, local] as const];
      });
      mappings.set(apiName, Object.fromEntries(entries));
    }
    return {
      rid: rid ?? `ri.ontology.yataverse.interface-type.${model.id}.${id}`,
      mappings,
      type: {
        apiName: id, displayName: name ?? id, pluralDisplayName: name ?? id,
        primaryKey: '', titleProperty: '', status: 'ACTIVE', visibility: 'NORMAL',
        properties: Object.fromEntries(declared.map(([key, dataType]) => [
          key, { dataType: dataType ? parseOntologyType(dataType) : types.get(key) ?? { type: 'string' } },
        ])),
      },
    };
  });
}

export function requireInterface(scopes: readonly InterfaceScope[] | undefined, apiName: string): InterfaceScope {
  const scope = scopes?.find(item => item.type.apiName === apiName);
  if (!scope) throw new StoreError(404, 'NOT_FOUND', 'InterfaceTypeNotFound', { interfaceType: apiName });
  return scope;
}

export function interfaceRow(scope: InterfaceScope, type: string, row: Row): Row {
  return Object.fromEntries(Object.entries(scope.mappings.get(type) ?? {}).flatMap(([name, local]) =>
    Object.hasOwn(row, local) ? [[name, row[local]]] : []));
}

export function interfacePropertyMappings(scope: InterfaceScope, type: string) {
  return Object.fromEntries(Object.entries(scope.mappings.get(type) ?? {}).map(([name, propertyApiName]) =>
    [name, { type: 'localPropertyImplementation', propertyApiName }]));
}

export function interfaceMetadata(scope: InterfaceScope) {
  const { type, rid } = scope;
  const propertiesV2 = Object.fromEntries(Object.entries(type.properties).map(([apiName, property]) => [
    apiName, { apiName, rid: `${rid}.property.${apiName}`, displayName: apiName, dataType: property.dataType, requireImplementation: false },
  ]));
  return {
    apiName: type.apiName, rid, displayName: type.displayName,
    properties: {}, allProperties: {}, propertiesV2: Object.fromEntries(Object.entries(propertiesV2).map(([name, definition]) => [
      name, { ...definition, type: 'interfaceDefinedPropertyType' },
    ])),
    allPropertiesV2: propertiesV2,
    extendsInterfaces: [], allExtendsInterfaces: [], links: {}, allLinks: {},
    implementedByObjectTypes: [...scope.mappings.keys()],
  };
}
