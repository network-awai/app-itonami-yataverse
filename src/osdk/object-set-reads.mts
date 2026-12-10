import type { OntologyModel } from './model.mts';
import { wireObject } from './object-wire.mts';
import { findLink, order, page, traverse, type Hit } from './query.mts';
import { StoreError, type OntologyStore } from './store.mts';

type Json = Record<string, any>;
export type ObjectSetPage = 'loadObjects' | 'loadObjectsMultipleObjectTypes' | 'loadObjectsOrInterfaces';

export function selection(model: OntologyModel, types: Iterable<string>, body: Json): string[] | undefined {
  const names = [
    ...(Array.isArray(body.select) ? body.select : []),
    ...(Array.isArray(body.selectV2) ? body.selectV2.map((entry: Json) => entry.type === 'property' ? entry.apiName : entry.propertyIdentifier?.apiName) : []),
  ].filter((name): name is string => typeof name === 'string');
  if (!names.length) return undefined;
  for (const typeName of types) {
    const type = model.objectTypes[typeName];
    for (const name of names) {
      if (!Object.hasOwn(type.properties, name)) throw new StoreError(400, 'INVALID_ARGUMENT', 'PropertiesNotFound', { objectType: typeName, properties: [name] });
    }
  }
  return names;
}

export function loadObjectsPage(
  model: OntologyModel, { types, hits }: { types: Iterable<string>; hits: Hit[] },
  body: Json, pathKey: string, operation: ObjectSetPage,
): Json {
  const select = selection(model, types, body);
  const sorted = order(hits, model, body.orderBy);
  const context = [pathKey, body.objectSet, body.orderBy ?? null, select ?? null, body.pageSize ?? null, model.id];
  const result = page(sorted, body.pageSize, body.pageToken, context);
  const excludeRid = body.excludeRid === true;
  const out: Json = {
    data: result.data.map((hit) => {
      const row = wireObject(model, hit.type, hit.row, select, excludeRid);
      if (operation === 'loadObjects') return row;
      const { __apiName, __primaryKey, __rid, __title, ...properties } = row;
      return {
        ...properties, $apiName: __apiName, $primaryKey: __primaryKey,
        ...(__rid === undefined ? {} : { $rid: __rid }),
        ...(__title === undefined ? {} : { $title: __title }),
      };
    }),
    totalCount: String(sorted.length),
  };
  if (result.nextPageToken) out.nextPageToken = result.nextPageToken;
  if (operation !== 'loadObjectsOrInterfaces') out.propertySecurities = [];
  if (operation === 'loadObjectsMultipleObjectTypes') {
    out.interfaceToObjectTypeMappings = {};
    out.interfaceToObjectTypeMappingsV2 = {};
  }
  return out;
}

export function loadObjectLinksPage(
  model: OntologyModel, store: OntologyStore, hits: Hit[], body: Json, pathKey: string,
): Json {
  const names = body.links ?? [];
  if (!Array.isArray(names) || names.some((name) => typeof name !== 'string')) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidLinkTypes');
  }
  const result = page(hits, body.pageSize, body.pageToken, [pathKey, body.objectSet, names, body.pageSize ?? null]);
  const linkTypes = new Set<string>(names);
  let linksRemaining = 100_000;
  const data = [];
  for (const hit of result.data) {
    if (linksRemaining === 0) break;
    const sourceObject = {
      __apiName: hit.type,
      __primaryKey: hit.row[model.objectTypes[hit.type].primaryKey],
    };
    const linkedObjects = [];
    for (const name of linkTypes) {
      if (linksRemaining === 0) break;
      const link = findLink(model, hit.type, name);
      const pk = model.objectTypes[link.targetType].primaryKey;
      for (const row of traverse(store, link, hit.row)) {
        linkedObjects.push({ linkType: name, targetObject: { __apiName: link.targetType, __primaryKey: row[pk] } });
        if (--linksRemaining === 0) break;
      }
    }
    data.push({ sourceObject, linkedObjects });
  }
  return { ...result, data };
}
