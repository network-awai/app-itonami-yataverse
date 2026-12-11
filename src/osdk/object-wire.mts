import { interfacePropertyMappings, type InterfaceScope } from './interface-sets.mts';
import { geoPropertyValue, isGeoProperty } from './geo-filters.mts';
import type { LinkModel, ObjectTypeModel, OntologyModel } from './model.mts';
import { linksFrom, objectRid } from './query.mts';
import type { PrimaryKey, Row } from './store.mts';
import { timeSeriesMetadataType } from './time-series.mts';

type Json = Record<string, any>;
const ICON = { type: 'blueprint', name: 'cube', color: '#2D72D2' };

export function ontologyV2(model: OntologyModel): Json {
  return { apiName: model.apiName, displayName: model.displayName, description: model.description, rid: model.rid };
}

export function objectTypeRid(model: Pick<OntologyModel, 'id'> & Partial<Pick<OntologyModel, 'objectTypes'>>, apiName: string): string {
  const types = model.objectTypes;
  const type = types && Object.hasOwn(types, apiName) ? types[apiName] : undefined;
  return type?.rid ?? `ri.ontology.yataverse.object-type.${model.id}.${apiName}`;
}

export function propertyTypeRid(typeRid: string, apiName: string): string {
  return `${typeRid}.property.${apiName}`;
}

export function linkTypeRid(model: Pick<OntologyModel, 'id'>, link: LinkModel): string {
  return link.rid ?? `ri.ontology.yataverse.link-type.${model.id}.${link.linkTypeId}`;
}

export function objectTypeV2(model: OntologyModel, type: ObjectTypeModel): Json {
  const rid = objectTypeRid(model, type.apiName);
  return {
    apiName: type.apiName,
    displayName: type.displayName,
    pluralDisplayName: type.pluralDisplayName,
    ...(type.description ? { description: type.description } : {}),
    status: type.status,
    primaryKey: type.primaryKey,
    titleProperty: type.titleProperty,
    properties: Object.fromEntries(Object.entries(type.properties).map(([name, prop]) => [name, {
      dataType: timeSeriesMetadataType(prop.dataType),
      rid: propertyTypeRid(rid, name),
      ...(prop.displayName ? { displayName: prop.displayName } : {}),
      ...(prop.description ? { description: prop.description } : {}),
    }])),
    rid,
    icon: ICON,
    visibility: type.visibility,
  };
}

export function linkTypeSide(model: OntologyModel, link: LinkModel): Json {
  return {
    apiName: link.apiName,
    displayName: link.displayName,
    status: 'ACTIVE',
    objectTypeApiName: link.targetType,
    cardinality: link.cardinality,
    ...(link.cardinality === 'ONE' ? { foreignKeyPropertyApiName: link.foreignKeyProperty } : {}),
    linkTypeRid: linkTypeRid(model, link),
  };
}

export function fullMetadata(model: OntologyModel, type: ObjectTypeModel, interfaces: readonly InterfaceScope[] = []): Json {
  const implementations = interfaces.filter(scope => scope.mappings.has(type.apiName));
  return {
    objectType: objectTypeV2(model, type),
    linkTypes: linksFrom(model, type.apiName).map((link) => linkTypeSide(model, link)),
    implementsInterfaces: implementations.map(scope => scope.type.apiName),
    implementsInterfaces2: Object.fromEntries(implementations.map(scope => [scope.type.apiName, {
      apiName: scope.type.apiName, rid: scope.rid, properties: {},
      propertiesV2: interfacePropertyMappings(scope, type.apiName),
      links: Object.fromEntries([...scope.linkMappings].flatMap(([name, byType]) => {
        const links = byType.get(type.apiName);
        return links ? [[name, links.map(link => link.apiName)]] : [];
      })),
      actionTypes: {},
    }])),
    sharedPropertyTypeMapping: {},
  };
}

export function wireObject(model: OntologyModel, typeName: string, row: Row, select: string[] | undefined, excludeRid: boolean): Json {
  const type = model.objectTypes[typeName];
  const pk = row[type.primaryKey] as PrimaryKey;
  const props = select?.length ? select : Object.keys(type.properties).filter(name => type.properties[name].dataType.type !== 'vector');
  const out: Json = { __apiName: typeName, __primaryKey: pk };
  if (!excludeRid) out.__rid = objectRid(model, typeName, pk);
  const title = row[type.titleProperty];
  if (title !== undefined) out.__title = String(title);
  for (const name of props) {
    if (row[name] === undefined) continue;
    const propertyType = type.properties[name]?.dataType.type;
    const value = propertyType && isGeoProperty(propertyType) ? geoPropertyValue(propertyType, row[name]) : row[name];
    if (value !== undefined) out[name] = value;
  }
  // The primary key property is always present.
  out[type.primaryKey] = pk;
  return out;
}
