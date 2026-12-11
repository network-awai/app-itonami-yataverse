import { launcherDemoCatalog } from '../../examples/android-module-control/launcher-demo.mts';
import storedModel from '../../examples/android-module-control/model.json' with { type: 'json' };
import shipmentModel from '../../examples/android-os/shipment.model.json' with { type: 'json' };
import { shipmentRows } from '../../examples/android-os/shipment-data.mts';
import { androidApps, integrationQaEvidence, integrationQaItems, terms } from '../../examples/android-module-control/integration-qa.mts';
import { products } from '../../examples/android-module-control/products.mts';
import type { OntologyModel } from '../../src/osdk/model.mts';
import { fullMetadata, ontologyV2, wireObject } from '../../src/osdk/object-wire.mts';
import { findLink, order, page, traverse } from '../../src/osdk/query.mts';
import { objectListingQuery, selection } from '../../src/osdk/object-set-reads.mts';
import { projectSnapshotRows } from '../../src/osdk/object-set-snapshot.mts';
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

export function androidOntologyCatalogs(): readonly { model: OntologyModel; store: OntologyStore }[] {
  return catalogs;
}

export function androidOntologyByIdentifier(selector: string) {
  return catalogs.find(({ model }) => selector === model.apiName || selector === model.rid);
}

export function androidOntologyPath(pathname: string) {
  const [, , , , selector, ...parts] = pathname.split('/');
  const catalog = androidOntologyByIdentifier(selector);
  return catalog ? { catalog, parts } : undefined;
}

export function androidListingQuery(url: URL, parts: string[]) {
  const paginated = parts[0] === 'objects' && (parts.length === 2 || (parts.length === 5 && parts[3] === 'links'));
  if (!paginated) return undefined;
  const allowed = ['pageSize', 'pageToken', 'snapshot', 'orderBy', 'excludeRid', 'sdkPackageRid', 'sdkVersion'];
  const valid = [...url.searchParams.keys()].every(name => name === 'select'
    || (allowed.includes(name) && url.searchParams.getAll(name).length === 1));
  const excludeRid = url.searchParams.get('excludeRid');
  if (!valid || (excludeRid !== null && excludeRid !== 'true' && excludeRid !== 'false')) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
  }
  return objectListingQuery(url);
}

export async function readAndroidOntology(
  url: URL,
  { catalog: { model, store }, parts }: NonNullable<ReturnType<typeof androidOntologyPath>>,
  listing = androidListingQuery(url, parts), materialize = false,
): Promise<object> {
  const [collection, typeName, key, links, linkName, linkedKey] = parts;
  const metadataPreview = collection === 'objectTypes' && key === 'fullMetadata' && url.search === '?preview=true';
  if (url.search && !metadataPreview && !listing) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
  }
  function list(type: string, rows: Row[]) {
    const body = listing!;
    const { pageSize, pageToken, orderBy, excludeRid } = body;
    const fields = selection(model, [type], body);
    const ordered = orderBy ? order(rows.map(row => ({ type, row })), model, orderBy).map(hit => hit.row) : rows;
    const context = [url.pathname, type, pageSize ?? null];
    if (orderBy || fields || excludeRid) context.push(JSON.stringify([orderBy, fields, excludeRid]));
    const result = materialize ? { data: ordered } : page(ordered, pageSize, pageToken, context);
    return { ...result, totalCount: String(ordered.length),
      data: projectSnapshotRows(result.data, row => wireObject(model, type, row, fields, excludeRid), materialize) };
  }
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
