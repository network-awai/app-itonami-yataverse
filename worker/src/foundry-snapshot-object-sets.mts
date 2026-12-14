import { ontologySnapshot, parentSnapshotLink } from '../../ontology/yataverse.mts';
import type { OntologyModel } from '../../src/osdk/model.mts';
import { derivedLinkDepth } from '../../src/osdk/object-set-validation.mts';
import { loadBulkObjectLinks, type ObjectSetPagination } from '../../src/osdk/object-set-reads.mts';
import { evaluateObjectSet, findLink, objectRid, parseObjectRid, type Hit } from '../../src/osdk/query.mts';
import { OntologyStore, pkKey, StoreError, type PrimaryKey } from '../../src/osdk/store.mts';
import { queryObjectSet, type ObjectSetRead, validateSearchFields } from './foundry-object-sets.mts';

type Json = Record<string, any>;
type OntologyIdentity = Pick<OntologyModel, 'apiName' | 'rid' | 'displayName' | 'description'>;
type ReadSnapshot = (cid: string) => Promise<{ basisCid: string; parentBasisCid?: string | null; stats: { facts: number } }>;

const typeName = ontologySnapshot.apiName;
const primaryKey = ontologySnapshot.primaryKeyPropertyApiName;
const parentProperty = '\0parentSnapshot';
const maxCatalogReads = 8;

function requestedKeys(where: Json): string[] | undefined {
  if (where.type === 'and') {
    for (const child of where.value) {
      const keys = requestedKeys(child);
      if (keys) return keys;
    }
    return undefined;
  }
  const identifier = where.propertyIdentifier;
  const keyField = identifier === undefined ? where.field === primaryKey
    : identifier.type === 'primaryKeyProperty' || identifier.type === 'titleProperty'
      || (identifier.type === 'property' && identifier.apiName === primaryKey);
  if (!keyField) return undefined;
  if (where.type === 'eq' && typeof where.value === 'string') return [where.value];
  if (where.type === 'in' && where.value.length > 0) return where.value.filter((cid: unknown): cid is string => typeof cid === 'string');
  return undefined;
}

export function snapshotModel(ontology: OntologyIdentity): OntologyModel {
  return {
    ...ontology,
    id: ontology.apiName,
    objectTypes: {
      [typeName]: {
        apiName: typeName, rid: ontologySnapshot.rid,
        displayName: ontologySnapshot.displayName,
        pluralDisplayName: ontologySnapshot.pluralDisplayName,
        status: 'ACTIVE',
        visibility: 'NORMAL',
        primaryKey,
        titleProperty: primaryKey,
        properties: Object.fromEntries(Object.entries(ontologySnapshot.properties).map(
          ([name, property]) => [name, { dataType: { type: property.type } }],
        )),
      },
    },
    links: [{
      apiName: parentSnapshotLink.apiName,
      displayName: parentSnapshotLink.displayName,
      linkTypeId: parentSnapshotLink.linkTypeRid, rid: parentSnapshotLink.linkTypeRid,
      cardinality: 'ONE',
      sourceType: typeName, targetType: typeName,
      sourceKey: parentProperty, targetKey: primaryKey,
      foreignKeyProperty: parentProperty,
    }],
    actionTypes: {},
  };
}

export function snapshotLinkCatalog(
  ontology: OntologyIdentity, primary: string | undefined,
  approvedKey: (cid: string) => string | undefined,
  approvedParent: (cid: string) => string | undefined, read: ReadSnapshot,
) {
  if (!primary) throw new StoreError(503, 'UNAVAILABLE', 'SnapshotUnavailable');
  const model = snapshotModel(ontology);
  const store = new OntologyStore(model);
  const context = { store, temporary: new Map<string, Json>() };

  async function load(cid: string): Promise<void> {
    if (store.get(typeName, cid)) return;
    if (store.count() >= maxCatalogReads) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'TooManyOntologySnapshots', { maxCatalogReads });
    }
    let snapshot: Awaited<ReturnType<ReadSnapshot>>;
    try {
      snapshot = await read(cid);
    } catch (failure) {
      if (failure instanceof StoreError) throw failure;
      if ((failure as { status?: number })?.status === 451) {
        throw new StoreError(451, 'PERMISSION_DENIED', 'SnapshotUnavailable');
      }
      throw new StoreError(503, 'UNAVAILABLE', 'SnapshotUnavailable');
    }
    if (snapshot.basisCid !== cid) throw new StoreError(503, 'UNAVAILABLE', 'SnapshotUnavailable');
    const row = { [primaryKey]: cid, factCount: snapshot.stats.facts };
    store.commit([{ type: 'addObject', objectType: typeName, row }], { persist: false });
    if (snapshot.parentBasisCid && snapshot.parentBasisCid === approvedParent(cid)) {
      Object.defineProperty(store.get(typeName, cid), parentProperty, { value: snapshot.parentBasisCid });
    }
  }

  async function loadParents(hits: Hit[]): Promise<Hit[]> {
    const parents = new Set<string>();
    for (const hit of hits) {
      const parent = hit.row[parentProperty];
      if (typeof parent === 'string') parents.add(parent);
    }
    const resolved: Hit[] = [];
    for (const parent of parents) {
      await load(parent);
      const row = store.get(typeName, parent);
      if (row) resolved.push({ type: typeName, row });
    }
    return resolved;
  }

  async function disclosed(keys: string[]): Promise<Json> {
    const objects = [];
    for (const requested of new Set(keys)) {
      const cid = approvedKey(requested);
      if (!cid) continue;
      await load(cid);
      objects.push(objectRid(model, typeName, cid));
    }
    return { type: 'static', objects };
  }

  async function prepareSources(keys: readonly PrimaryKey[]) {
    const selected = evaluateObjectSet(await disclosed(keys.map(key => store.primaryKey(typeName, key) as string)), context).hits;
    await loadParents(selected);
    // Loading a parent as a target does not make it an independently published source.
    return new Set(selected.map(hit => pkKey(hit.row[primaryKey])));
  }

  return { model, store, context, disclosed, loadParents, prepareSources, revision: primary };
}

export async function readSnapshotObjectSet(
  ontology: OntologyIdentity, operation: ObjectSetRead, body: Json, pagination: ObjectSetPagination,
  primary: string | undefined, approvedKey: (cid: string) => string | undefined,
  approvedParent: (cid: string) => string | undefined, read: ReadSnapshot, materialize = false,
): Promise<Json> {
  const { model, store, context, disclosed, loadParents, prepareSources } = snapshotLinkCatalog(ontology, primary, approvedKey, approvedParent, read);
  if (operation === 'searchObjects' || operation === 'aggregateObjects') validateSearchFields(store, body.objectSet);
  if (operation === 'loadLinksByType') {
    const { bulkLinks } = body;
    for (const name of bulkLinks.links) findLink(model, typeName, name);
    const sourceKeys = await prepareSources(bulkLinks.primaryKeys);
    return loadBulkObjectLinks(model, store, typeName, bulkLinks, pagination, undefined, sourceKeys);
  }

  // Resolve each base independently. A parent fetched for a link traversal
  // must not enter another base set or bypass explicit CID publication.
  async function prepare(set: Json): Promise<Json> {
    switch (set.type) {
      case 'base':
        store.type(set.objectType);
        return disclosed([primary!]);
      case 'static':
        return disclosed(set.objects.flatMap((rid: string) => {
          const parsed = parseObjectRid(model, rid);
          return parsed?.type === typeName && typeof parsed.pk === 'string' ? [parsed.pk] : [];
        }));
      case 'filter': {
        const keys = set.objectSet.type === 'base' && set.objectSet.objectType === typeName ? requestedKeys(set.where) : undefined;
        return { ...set, objectSet: await (keys ? disclosed(keys) : prepare(set.objectSet)) };
      }
      case 'searchAround': {
        if (set.link !== parentSnapshotLink.apiName) {
          throw new StoreError(404, 'NOT_FOUND', 'LinkTypeNotFound', { linkType: set.link });
        }
        const objectSet = await prepare(set.objectSet);
        await loadParents(evaluateObjectSet(objectSet, context).hits);
        return { ...set, objectSet };
      }
      case 'asType':
        store.type(set.entityType);
        return { ...set, objectSet: await prepare(set.objectSet) };
      case 'asBaseObjectTypes': case 'nearestNeighbors':
        return { ...set, objectSet: await prepare(set.objectSet) };
      case 'withProperties': {
        const objectSet = await prepare(set.objectSet);
        const depth = Math.max(0, ...Object.values(set.derivedProperties as Record<string, Json>).map(derivedLinkDepth));
        if (depth) {
          let hits = evaluateObjectSet(objectSet, context).hits;
          for (let level = 0; level < depth && hits.length; level++) hits = await loadParents(hits);
        }
        return { ...set, objectSet };
      }
      case 'union': case 'intersect': case 'subtract': {
        const objectSets = [];
        for (const item of set.objectSets) objectSets.push(await prepare(item));
        return { ...set, objectSets };
      }
      default:
        throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedObjectSet');
    }
  }

  const objectSet = await prepare(body.objectSet);
  if (operation === 'loadLinks' && Array.isArray(body.links) && body.links.includes(parentSnapshotLink.apiName)) {
    await loadParents(evaluateObjectSet(objectSet, context).hits);
  }
  return queryObjectSet(store, operation, { ...body, objectSet }, pagination, materialize);
}
