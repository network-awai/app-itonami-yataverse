import { createHash } from 'node:crypto';
import { loadDeviceAppOntologies, model } from '../../src/device-app-ontology.mts';

export const FOUNDRY_ONTOLOGIES_PATH = '/api/v2/ontologies';
const MAX_PAGE_SIZE = 1000;
const objectTypes = new Map(model.objectTypes.map((type) => [type.apiName, type]));
const links = model.links.flatMap(({ apiName, source, target, reverseApiName, multiplicity, foreignKey }) => {
  const outward = multiplicity === 'one-to-many';
  return [
    { apiName, source, target, foreignKey, outward },
    { apiName: reverseApiName, source: target, target: source, foreignKey, outward: !outward },
  ];
});

function ontologyMetadata({ apiName, snapshot }) {
  return {
    apiName,
    rid: `ri.yataverse.main.ontology.${snapshot.basisCid}`,
    displayName: apiName,
    description: 'Synthetic device-app ontology fixture',
  };
}

function typeMetadata(type, ontologyRid) {
  const typeApiName = type.apiName;
  return {
    apiName: type.apiName,
    rid: `${ontologyRid}.type.${type.apiName}`,
    displayName: type.entity,
    status: 'EXPERIMENTAL',
    pluralDisplayName: type.pluralDisplayName,
    primaryKey: type.primaryKey,
    titleProperty: type.titleProperty,
    properties: Object.fromEntries(Object.entries(type.properties).map(([name, dataType]) =>
      [name, { rid: `${ontologyRid}.type.${typeApiName}.property.${name}`, dataType: { type: dataType } }])),
  };
}

function pageContext(path, basis, fields, size, offset) {
  return createHash('sha256')
    .update(JSON.stringify([path, basis, fields, size, offset]))
    .digest('base64url');
}

function paginate(url, basis, fields, data, json, objects = false) {
  const rawSize = url.searchParams.get('pageSize') ?? String(MAX_PAGE_SIZE);
  const size = Number(rawSize);
  if (!/^\d{1,4}$/.test(rawSize) || size < 1 || size > MAX_PAGE_SIZE) {
    return json(400, { errorCode: 'INVALID_ARGUMENT', errorName: 'InvalidPageSize' });
  }

  let offset = 0;
  const token = url.searchParams.get('pageToken');
  if (token !== null) {
    const match = /^v1\.(\d{1,5})\.([\w-]{43})$/.exec(token);
    offset = Number(match?.[1]);
    if (!match || offset < 1 || offset >= data.length
      || match[2] !== pageContext(url.pathname, basis, fields, size, offset)) {
      return json(400, { errorCode: 'INVALID_ARGUMENT', errorName: 'InvalidPageToken' });
    }
  }
  const result = { data: data.slice(offset, offset + size) };
  if (objects) result.totalCount = String(data.length);
  const next = offset + size;
  if (next < data.length) result.nextPageToken = `v1.${next}.${pageContext(url.pathname, basis, fields, size, next)}`;
  return json(200, result);
}

/**
 * Route selection for `/api/v2/ontologies`, shared with the OAuth handler in foundry-v2.mts.
 * A request reaches this public, read-only handler only when it carries no Authorization and no
 * Origin header and either lists the catalog or names a public device-app ontology by API name or
 * gateway RID. Every other request, including any token (valid or not) and any browser request,
 * goes to the OAuth handler, so a bad token is never downgraded to an anonymous read.
 */
export function isPublicFoundryRequest(request, url) {
  if (request.headers.has('authorization') || request.headers.has('origin')) return false;
  if (url.pathname === FOUNDRY_ONTOLOGIES_PATH) return true;
  if (!url.pathname.startsWith(FOUNDRY_ONTOLOGIES_PATH + '/')) return false;
  let selector;
  try {
    selector = decodeURIComponent(url.pathname.slice(FOUNDRY_ONTOLOGIES_PATH.length + 1).split('/')[0]);
  } catch {
    return false;
  }
  return loadDeviceAppOntologies().some((entry) =>
    entry.apiName === selector || ontologyMetadata(entry).rid === selector);
}

export function handleFoundryOntology(request, url, { assertAllowed, json }) {
  const error = (status, errorCode, errorName) => json(status, { errorCode, errorName });
  const missing = (name) => error(404, 'NOT_FOUND', name);
  if (url.searchParams.has('scenarioRid')) return error(400, 'INVALID_ARGUMENT', 'UnsupportedParameter');
  if (request.method !== 'GET') {
    return json(405, { errorCode: 'METHOD_NOT_ALLOWED', errorName: 'MethodNotAllowed' }, { allow: 'GET' });
  }
  let path;
  try {
    const suffix = url.pathname.slice(FOUNDRY_ONTOLOGIES_PATH.length);
    path = suffix ? suffix.slice(1).split('/').map(decodeURIComponent) : [];
  } catch {
    return error(400, 'INVALID_ARGUMENT', 'InvalidPath');
  }

  if (path.length < 2 && url.search) {
    return error(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
  }
  const ontologies = loadDeviceAppOntologies();
  if (path.length === 0) {
    // Listing only exposes metadata for readable ontologies.
    return json(200, { data: ontologies.filter(({ cids }) => assertAllowed(cids, { omitDenied: true }))
      .map(ontologyMetadata) });
  }
  const [apiName, collection, objectType, key, linkCollection, linkName] = path;
  const ontology = ontologies.find((entry) => entry.apiName === apiName || ontologyMetadata(entry).rid === apiName);
  if (!ontology) return missing('OntologyNotFound');
  assertAllowed(ontology.cids);
  const { snapshot } = ontology;
  const metadata = ontologyMetadata(ontology);
  if (path.length === 1) return json(200, metadata);

  const allowedParams = collection === 'objectTypes' && path.length === 2
    ? ['pageSize', 'pageToken'] : [];
  if (collection === 'objects') {
    allowedParams.push('select');
    if (path.length === 3 || path.length === 6) allowedParams.push('pageSize', 'pageToken', 'snapshot');
  }
  if ([...url.searchParams.keys()].some((name) => !allowedParams.includes(name))
    || ['pageSize', 'pageToken', 'snapshot'].some((name) => url.searchParams.getAll(name).length > 1)
    || (url.searchParams.has('snapshot') && !['true', 'false'].includes(url.searchParams.get('snapshot')))) {
    return error(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
  }

  if (collection === 'objectTypes') {
    if (path.length === 2) {
      return paginate(url, snapshot.basisCid, [], model.objectTypes.map((type) => typeMetadata(type, metadata.rid)), json);
    }
    if (path.length === 3) {
      const type = objectTypes.get(objectType);
      return type ? json(200, typeMetadata(type, metadata.rid)) : missing('ObjectTypeNotFound');
    }
  }
  if (collection !== 'objects' || ![3, 4, 6].includes(path.length)
    || (path.length === 6 && linkCollection !== 'links')) return missing('RouteNotFound');

  let type = objectTypes.get(objectType);
  if (!type) return missing('ObjectTypeNotFound');
  const rowsFor = (name) => snapshot.facts.filter((fact) => fact['ontology/type'] === name);
  let rows = rowsFor(objectType);
  if (path.length > 3) {
    const row = rows.find((fact) => fact[type.primaryKey] === key);
    if (!row) return missing('ObjectNotFound');
    rows = [row];
    if (path.length === 6) {
      const link = links.find((item) => item.source === objectType && item.apiName === linkName);
      if (!link) return missing('LinkTypeNotFound');
      const linkedType = objectTypes.get(link.target);
      rows = rowsFor(link.target).filter((fact) => link.outward
        ? fact[link.foreignKey] === row[type.primaryKey]
        : fact[linkedType.primaryKey] === row[link.foreignKey]);
      type = linkedType;
    }
  }

  const selects = url.searchParams.getAll('select');
  const fields = selects.length ? [...new Set(selects.flatMap((value) => value.split(',')))].sort()
    : Object.keys(type.properties).sort();
  if (fields.some((name) => !Object.hasOwn(type.properties, name))) {
    return error(400, 'INVALID_ARGUMENT', 'PropertyNotFound');
  }
  const data = rows.map((row) => ({
    __apiName: type.apiName,
    __primaryKey: row[type.primaryKey],
    __rid: `${metadata.rid}.object.${type.apiName}.${encodeURIComponent(row[type.primaryKey])}`,
    ...Object.fromEntries(fields.filter((name) => row[name] != null).map((name) => [name, row[name]])),
  }));
  return path.length === 4 ? json(200, data[0]) : paginate(url, snapshot.basisCid, fields, data, json, true);
}
