import { wirePrimaryKey, wireProperty } from './wire-values.mts';
import { createHash } from 'node:crypto';
import { interfacePropertyMappings, runtimeInterfaceFields, withInterfaceAliases, type InterfaceScope } from './interface-sets.mts';
import { geoPropertyValue, isGeoProperty } from './geo-filters.mts';
import { resolveObjectType, type LinkModel, type ObjectTypeModel, type OntologyModel } from './model.mts';
import { linksFrom, objectRid } from './query.mts';
import type { PrimaryKey, Row } from './store.mts';
import { timeSeriesMetadataType } from './time-series.mts';

type Json = Record<string, any>;
const ICON = { type: 'blueprint', name: 'cube', color: '#2D72D2' };

type OntologyIdentity = Pick<OntologyModel, 'apiName' | 'displayName' | 'description' | 'rid'>;

export function ontologyV2(identity: OntologyIdentity, schema: unknown): Json {
  const { apiName, displayName, description, rid } = identity;
  const canonical = JSON.stringify([rid, apiName, displayName, description, schema], (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  const digest = createHash('sha256').update(canonical).digest();
  // Deterministic RFC 9562 version 8 UUID for this default-branch schema.
  digest[6] = (digest[6] & 0x0f) | 0x80;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.subarray(0, 16).toString('hex');
  const defaultBranchOntologyVersion = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
  return { apiName, displayName, description, rid, defaultBranchOntologyVersion };
}

export function objectNotFoundParameters(type: ObjectTypeModel, key: PrimaryKey) {
  return { objectType: type.apiName, primaryKey: { [type.primaryKey]: key } };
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
      dataType: prop.dataType.type === 'keyword' ? { type: 'string' } : timeSeriesMetadataType(prop.dataType),
      rid: propertyTypeRid(rid, name),
      ...(prop.displayName ? { displayName: prop.displayName } : {}),
      ...(prop.description ? { description: prop.description } : {}),
    }])),
    rid,
    icon: ICON,
    aliases: [],
    datasources: [],
    visibility: type.visibility,
  };
}

export function linkTypeSide(model: OntologyModel, link: LinkModel): Json {
  // For an FK, the referenced side is forward even when the CAR relation
  // was declared in the opposite order. Independent pairs designate A.
  const forward = link.foreignKeyProperty ? link.cardinality === 'MANY'
    : link.pairSide ? link.pairSide === 'A' : link.metadataForward;
  return {
    ...(forward === undefined ? {} : { forward }),
    apiName: link.apiName,
    displayName: link.displayName,
    status: 'ACTIVE',
    objectTypeApiName: link.targetType,
    cardinality: link.cardinality,
    ...(link.cardinality === 'ONE' ? { foreignKeyPropertyApiName: link.foreignKeyProperty } : {}),
    linkTypeRid: linkTypeRid(model, link),
  };
}

export function fullMetadata(model: OntologyModel, type: ObjectTypeModel, interfaces: readonly InterfaceScope[] = [],
  options: { bulk: true } | { bulk?: false; fetchUserAgent?: unknown } = {}): Json {
  const implementations = interfaces.filter(scope => scope.mappings.has(type.apiName));
  return {
    objectType: objectTypeV2(model, type),
    linkTypes: linksFrom(model, type.apiName).map((link) => linkTypeSide(model, link)),
    implementsInterfaces: implementations.map(scope => scope.type.apiName),
    implementsInterfaces2: Object.fromEntries(implementations.map(scope => [scope.type.apiName, {
      apiName: scope.type.apiName, rid: scope.rid, properties: { ...scope.legacyBindings?.[type.apiName] },
      // The stock generator copies implementation keys literally. Its
      // generated $as types look up the relative interface property names.
      propertiesV2: options.bulk
        ? withInterfaceAliases(scope, interfacePropertyMappings(scope, type.apiName))
        : runtimeInterfaceFields(scope, interfacePropertyMappings(scope, type.apiName), options.fetchUserAgent),
      links: Object.fromEntries([...scope.linkMappings].flatMap(([name, byType]) => {
        const links = byType.get(type.apiName);
        return links ? [[name, links.map(link => link.apiName)]] : [];
      })),
      actionTypes: {},
    }])),
    sharedPropertyTypeMapping: { ...type.sharedPropertyTypeMapping },
  };
}

export function wireObject(model: OntologyModel, typeName: string, row: Row, select: string[] | undefined, excludeRid: boolean): Json {
  const type = resolveObjectType(model, typeName);
  if (!type) throw new Error(`Object type ${typeName} not found in model ${model.id}`);
  const pk = row[type.primaryKey] as PrimaryKey;
  const props = select?.length ? select : Object.keys(type.properties).filter(name => type.properties[name].dataType.type !== 'vector');
  const out: Json = { __apiName: typeName, __primaryKey: wirePrimaryKey(model, typeName, pk) };
  if (!excludeRid) out.__rid = objectRid(model, typeName, pk);
  const title = row[type.titleProperty];
  if (title != null) out.__title = String(title);
  for (const name of props) {
    if (row[name] === undefined) continue;
    const propertyType = type.properties[name]?.dataType.type;
    const value = propertyType && isGeoProperty(propertyType) ? geoPropertyValue(propertyType, row[name]) : row[name];
    if (value !== undefined) out[name] = wireProperty(type.properties[name]?.dataType, value);
  }
  // The primary key property is always present.
  out[type.primaryKey] = out.__primaryKey;
  return out;
}
