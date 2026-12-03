import { launcherDemoCatalog } from '../../examples/android-module-control/launcher-demo.mts';
import storedModel from '../../examples/android-module-control/model.json' with { type: 'json' };
import shipmentModel from '../../examples/android-os/shipment.model.json' with { type: 'json' };
import { shipmentRows } from '../../examples/android-os/shipment-data.mts';
import { androidApps, integrationQaEvidence, integrationQaItems, terms } from '../../examples/android-module-control/integration-qa.mts';
import { products } from '../../examples/android-module-control/products.mts';
import type { OntologyModel } from '../../src/osdk/model.mts';
import { fullMetadata, ontologyV2, wireObject } from '../../src/osdk/object-wire.mts';
import { evaluateObjectSet, findLink, page, traverse } from '../../src/osdk/query.mts';
import { OntologyStore, StoreError, type Row } from '../../src/osdk/store.mts';

const catalog = {
  AwaiProduct: products.filter(product => androidApps.some(app => app.productId === product.productId)),
  AwaiAndroidApp: androidApps,
  AwaiTerm: terms,
  AndroidIntegrationQaItem: integrationQaItems,
  AndroidIntegrationQaEvidence: integrationQaEvidence,
  ...launcherDemoCatalog,
};
const moduleModel: OntologyModel = {
  ...storedModel as OntologyModel,
  objectTypes: Object.fromEntries(Object.entries(storedModel.objectTypes).filter(([name]) => Object.hasOwn(catalog, name))),
  links: (storedModel as OntologyModel).links.filter(link => Object.hasOwn(catalog, link.sourceType) && Object.hasOwn(catalog, link.targetType)),
  actionTypes: {},
};
const catalogs = [
  { model: moduleModel, rows: catalog },
  { model: shipmentModel as OntologyModel, rows: shipmentRows },
].map(({ model, rows }) => {
  const store = new OntologyStore(model);
  store.replaceAll(rows);
  return { model, store };
});

export function androidOntologyPath(pathname: string) {
  const [, , , , selector, ...parts] = pathname.split('/');
  const catalog = catalogs.find(({ model }) => selector === model.apiName || selector === model.rid);
  return catalog ? { catalog, parts } : undefined;
}

function supportedObjectSet(set: any, depth = 0): boolean {
  if (depth > 4 || !set) return false;
  switch (set.type) {
    case 'base': return typeof set.objectType === 'string';
    case 'static': return Array.isArray(set.objects) && set.objects.length <= 40
      && set.objects.every(rid => typeof rid === 'string');
    case 'filter': return set.where?.type === 'eq' && typeof set.where.field === 'string'
      && typeof set.where.value === 'string' && supportedObjectSet(set.objectSet, depth + 1);
    case 'searchAround': return typeof set.link === 'string' && supportedObjectSet(set.objectSet, depth + 1);
    default: return false;
  }
}

export async function readAndroidOntology(
  request: Request,
  url: URL,
  { catalog: { model, store }, parts }: NonNullable<ReturnType<typeof androidOntologyPath>>,
  readBody: (request: Request, limit: number) => Promise<Uint8Array | null>,
): Promise<object> {
  const [collection, typeName, key, links, linkName, linkedKey] = parts;
  const paginated = collection === 'objects' && (parts.length === 2 || parts.length === 5);
  const metadataPreview = collection === 'objectTypes' && key === 'fullMetadata' && url.search === '?preview=true';
  const pageOptions = paginated && [...url.searchParams.keys()].every(name =>
    ['pageSize', 'pageToken'].includes(name) && url.searchParams.getAll(name).length === 1);
  if (url.search && !metadataPreview && !pageOptions) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
  }
  const list = (type: string, rows: Row[], options: { pageSize?: unknown; pageToken?: unknown } = {}) => ({
    ...page(rows.map(row => wireObject(model, type, row, undefined, false)),
      options.pageSize ?? url.searchParams.get('pageSize'), options.pageToken ?? url.searchParams.get('pageToken'),
      [url.pathname, type, options.pageSize ?? url.searchParams.get('pageSize')]),
    totalCount: String(rows.length),
  });
  if (!parts.length) return ontologyV2(model);
  if (collection === 'fullMetadata' && parts.length === 1) {
    return {
      ontology: ontologyV2(model),
      objectTypes: Object.fromEntries(Object.values(model.objectTypes).map(type => [type.apiName, fullMetadata(model, type)])),
      actionTypes: {}, queryTypes: {}, interfaceTypes: {}, sharedPropertyTypes: {}, valueTypes: {},
    };
  }
  if (collection === 'objectTypes' && typeName && key === 'fullMetadata' && parts.length === 3) {
    return fullMetadata(model, store.type(typeName));
  }
  if (collection === 'objectSets' && typeName === 'loadObjects' && parts.length === 2) {
    const bytes = await readBody(request, 8192);
    if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
    const body = JSON.parse(new TextDecoder().decode(bytes));
    if (url.search || !supportedObjectSet(body?.objectSet) || body.orderBy
        || body.select?.length || body.selectV2?.length) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedObjectSet');
    }
    const { hits } = evaluateObjectSet(body.objectSet, { store, temporary: new Map() });
    return {
      ...page(hits.map(hit => wireObject(model, hit.type, hit.row, undefined, body.excludeRid === true)),
        body.pageSize, body.pageToken, [url.pathname, body.objectSet, body.pageSize]),
      totalCount: String(hits.length),
    };
  }
  if (collection === 'objects' && typeName && parts.length <= 6) {
    const type = store.type(typeName);
    if (key === undefined) return list(typeName, store.all(typeName));
    const row = store.get(typeName, store.primaryKey(typeName, decodeURIComponent(key)));
    if (!row) throw new StoreError(404, 'NOT_FOUND', 'ObjectNotFound');
    if (links === undefined) return wireObject(model, type.apiName, row, undefined, false);
    if (links === 'links' && linkName) {
      const link = findLink(model, typeName, linkName);
      const targets = traverse(store, link, row);
      if (linkedKey === undefined) return list(link.targetType, targets);
      const target = targets.find(entry => entry[model.objectTypes[link.targetType].primaryKey] === decodeURIComponent(linkedKey));
      if (target) return wireObject(model, link.targetType, target, undefined, false);
      throw new StoreError(404, 'NOT_FOUND', 'LinkedObjectNotFound');
    }
  }
  throw new StoreError(404, 'NOT_FOUND', 'EndpointNotFound');
}
