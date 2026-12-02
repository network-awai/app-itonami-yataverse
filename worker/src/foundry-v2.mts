import { createLocalJWKSet, jwtVerify } from 'jose';
import { countSnapshotQuads, ontologySnapshot, parentSnapshotLink, snapshotTypeMetadata } from '../../ontology/yataverse.mts';

export const FOUNDRY_ONTOLOGIES = '/api/v2/ontologies';
const issuer = 'https://auth.awai.network';
const audience = 'https://yataverse.com';
const readScope = 'api:ontologies-read';
const algorithms = ['ES256', 'RS256', 'EdDSA'];

function reply(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
}

function error(status, errorCode, errorName, headers) {
  return reply({ errorCode, errorName, errorInstanceId: crypto.randomUUID(), parameters: {} }, status, headers);
}

function configuredOntology(env) {
  const rid = env.FOUNDRY_ONTOLOGY_RID;
  if (!/^ri\.ontology\.main\.ontology\.[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(rid ?? '')) {
    throw new Error('Invalid ontology RID');
  }
  return { rid, apiName: 'yataverse', displayName: 'Yataverse', description: 'Yataverse ontology' };
}

function configuredKeys(env) {
  const jwks = JSON.parse(env.FOUNDRY_OAUTH_JWKS ?? 'null');
  if (!Array.isArray(jwks?.keys) || !jwks.keys.length
      || jwks.keys.some(key => !key || !['RSA', 'EC', 'OKP'].includes(key.kty) || 'd' in key)) {
    throw new Error('Expected public OAuth signing keys');
  }
  return createLocalJWKSet(jwks);
}

export async function handleFoundryOntologies(request, url, env, readCapped, loadSnapshot) {
  const detail = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)$/.exec(url.pathname);
  const objects = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objects\/OntologySnapshot(?:\/([a-z0-9]+))?$/.exec(url.pathname);
  const links = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objects\/OntologySnapshot\/([a-z0-9]+)\/links\/parentSnapshot$/.exec(url.pathname);
  const query = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/queries\/([a-zA-Z0-9_-]+)\/execute$/.exec(url.pathname);
  const queryType = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/queryTypes\/([a-zA-Z0-9_-]+)$/.exec(url.pathname);
  const load = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objectSets\/loadObjects$/.exec(url.pathname);
  const metadata = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objectTypes\/OntologySnapshot\/fullMetadata$/.exec(url.pathname);
  if (url.pathname !== FOUNDRY_ONTOLOGIES && !detail && !objects && !links && !load && !metadata && !query && !queryType) {
    return error(404, 'NOT_FOUND', 'EndpointNotFound');
  }
  const method = load || query ? 'POST' : 'GET';
  if (request.method !== method) {
    return error(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed', { allow: method });
  }
  const authorization = request.headers.get('authorization') ?? '';
  if (authorization.length > 8192 || !/^Bearer [A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){2}$/i.test(authorization)) {
    return error(401, 'UNAUTHORIZED', 'Unauthorized', { 'www-authenticate': 'Bearer' });
  }

  let keys;
  let ontology;
  try {
    keys = configuredKeys(env);
    ontology = configuredOntology(env);
  } catch {
    return error(503, 'UNAVAILABLE', 'OntologyApiUnavailable');
  }

  let claims;
  try {
    ({ payload: claims } = await jwtVerify(authorization.slice(7), keys, {
      issuer, audience, algorithms, typ: 'at+jwt',
      requiredClaims: ['exp', 'iat', 'sub'],
    }));
    if (typeof claims.sub !== 'string' || !claims.sub) throw new Error('Missing subject');
  } catch {
    return error(401, 'UNAUTHORIZED', 'Unauthorized', { 'www-authenticate': 'Bearer error="invalid_token"' });
  }
  if (typeof claims.scope !== 'string' || !claims.scope.split(' ').includes(readScope)) {
    return error(403, 'PERMISSION_DENIED', 'PermissionDenied', {
      'www-authenticate': `Bearer error="insufficient_scope", scope="${readScope}"`,
    });
  }
  const selector = (objects ?? links ?? load ?? metadata ?? query ?? queryType ?? detail)?.[1];
  if (selector && selector !== ontology.apiName && selector !== ontology.rid) {
    return error(404, 'NOT_FOUND', 'OntologyNotFound');
  }
  const functionName = (query ?? queryType)?.[2];
  if (functionName) {
    if (functionName !== countSnapshotQuads.apiName) return error(404, 'NOT_FOUND', 'QueryTypeNotFound');
    const versions = url.searchParams.getAll('version');
    if (url.searchParams.size && (url.searchParams.size !== 1 || versions[0] !== countSnapshotQuads.version)) {
      return unsupportedQuery();
    }
    if (queryType) return reply(countSnapshotQuads);
    return executeSnapshotCount(request, env.FOUNDRY_SNAPSHOT_CID, readCapped, loadSnapshot);
  }
  if (metadata) {
    if (url.search && url.search !== '?preview=true') return unsupportedQuery();
    if (!env.FOUNDRY_SNAPSHOT_CID) return error(503, 'UNAVAILABLE', 'SnapshotUnavailable');
    return reply(snapshotTypeMetadata());
  }
  if (load) {
    if (url.search) return unsupportedQuery();
    const selection = await readSnapshotSelection(request, readCapped);
    if (!selection) return unsupportedQuery();
    const cid = env.FOUNDRY_SNAPSHOT_CID;
    if (cid && selection.basisCid !== undefined && selection.basisCid !== cid) return emptyPage();
    if (selection.parent) return linkedParent(cid, env.FOUNDRY_PARENT_SNAPSHOT_CID, loadSnapshot);
    return snapshotObjects(url, cid, undefined, loadSnapshot);
  }
  if (links) {
    if (url.search && (url.searchParams.size !== 1 || !/^[1-9][0-9]{0,2}$/.test(url.searchParams.get('pageSize') ?? ''))) {
      return unsupportedQuery();
    }
    if (links[2] !== env.FOUNDRY_SNAPSHOT_CID) return error(404, 'NOT_FOUND', 'ObjectNotFound');
    return linkedParent(env.FOUNDRY_SNAPSHOT_CID, env.FOUNDRY_PARENT_SNAPSHOT_CID, loadSnapshot);
  }
  if (objects) return snapshotObjects(url, env.FOUNDRY_SNAPSHOT_CID, objects[2], loadSnapshot);
  const params = [...url.searchParams];
  // List returns the single configured ontology. Accept pageSize as an SDK convention.
  if (params.length && (detail || params.length !== 1 || params[0][0] !== 'pageSize' || !/^[1-9][0-9]{0,2}$/.test(params[0][1]))) {
    return unsupportedQuery();
  }
  if (!detail) return reply({ data: [ontology] });
  return reply(ontology);
}

async function snapshotObjects(url, cid, primaryKey, loadSnapshot) {
  // One explicitly published snapshot. Never resolve an arbitrary CID from a request.
  if (!cid) return error(503, 'UNAVAILABLE', 'SnapshotUnavailable');
  if (primaryKey && primaryKey !== cid) return error(404, 'NOT_FOUND', 'ObjectNotFound');
  for (const [key, value] of url.searchParams) {
    if (key !== 'pageSize' || primaryKey || !/^[1-9][0-9]{0,2}$/.test(value) || url.searchParams.getAll(key).length !== 1) {
      return unsupportedQuery();
    }
  }

  try {
    const object = projectSnapshot(await loadSnapshot(cid));
    return reply(primaryKey ? object : { data: [object], totalCount: '1' });
  } catch (failure) {
    return snapshotError(failure);
  }
}

function projectSnapshot(snapshot) {
  return {
    __apiName: ontologySnapshot.apiName,
    __primaryKey: snapshot.basisCid,
    basisCid: snapshot.basisCid,
    factCount: snapshot.stats.facts,
  };
}

function snapshotError(failure) {
  if (failure?.status === 451) return error(451, 'PERMISSION_DENIED', 'SnapshotUnavailable');
  return error(503, 'UNAVAILABLE', 'SnapshotUnavailable');
}

function emptyPage() {
  return reply({ data: [], totalCount: '0' });
}

async function linkedParent(cid, approvedParentCid, loadSnapshot) {
  if (!cid) return error(503, 'UNAVAILABLE', 'SnapshotUnavailable');
  try {
    const child = await loadSnapshot(cid);
    if (!approvedParentCid || child.parentBasisCid !== approvedParentCid) return emptyPage();
    const parent = projectSnapshot(await loadSnapshot(approvedParentCid));
    return reply({ data: [parent], totalCount: '1' });
  } catch (failure) {
    return snapshotError(failure);
  }
}

function unsupportedQuery() {
  return error(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
}

async function readSnapshotSelection(request, readCapped) {
  try {
    const body = await readBoundedJson(request, readCapped);
    if (!body) return null;
    const { objectSet: root, ...options } = body;
    const parent = root?.type === 'searchAround';
    if (parent && (root.link !== parentSnapshotLink.apiName || Object.keys(root).length !== 3)) return null;
    const objectSet = parent ? root.objectSet : root;
    const base = objectSet?.type === 'filter' ? objectSet.objectSet : objectSet;
    if (base?.type !== 'base' || base.objectType !== ontologySnapshot.apiName || Object.keys(base).length !== 2) return null;
    const validOptions = Object.entries(options).every(([key, value]) => {
        switch (key) {
          case 'select':
          case 'selectV2': return Array.isArray(value) && value.length === 0;
          case 'loadPropertySecurities':
          case 'snapshot': return value === false;
          case 'excludeRid': return value === true;
          case 'pageSize': return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 999;
          default: return false;
        }
      });
    if (!validOptions) return null;
    if (objectSet === base) return { parent };
    const where = objectSet.where;
    if (Object.keys(objectSet).length !== 3 || where?.type !== 'eq'
        || where.field !== ontologySnapshot.primaryKeyPropertyApiName
        || typeof where.value !== 'string' || Object.keys(where).length !== 3) return null;
    return { basisCid: where.value, parent };
  } catch {
    return null;
  }
}

async function readBoundedJson(request, readCapped) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return null;
  const bytes = await readCapped(request, 4096);
  if (!bytes) return null;
  const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
}

async function executeSnapshotCount(request, cid, readCapped, loadSnapshot) {
  let body;
  try {
    body = await readBoundedJson(request, readCapped);
  } catch {
    return error(400, 'INVALID_ARGUMENT', 'InvalidQueryParameters');
  }
  const parameters = body?.parameters;
  if (!body || Object.keys(body).length !== 1 || !parameters || typeof parameters.basisCid !== 'string'
      || Object.keys(parameters).length !== 1) return error(400, 'INVALID_ARGUMENT', 'InvalidQueryParameters');
  if (!cid) return error(503, 'UNAVAILABLE', 'SnapshotUnavailable');
  if (parameters.basisCid !== cid) return error(404, 'NOT_FOUND', 'ObjectNotFound');
  try {
    return reply({ value: (await loadSnapshot(cid)).stats.quads });
  } catch (failure) {
    return snapshotError(failure);
  }
}
