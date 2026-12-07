import { createLocalJWKSet, jwtVerify } from 'jose';
import { androidOntologyPath, readAndroidOntology } from './foundry-android-module.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { CORS_ALLOW_METHODS, isAllowedOrigin } from '../../src/osdk/cors.mts';
import { countSnapshotQuads, forecastAwaiVmQuery, importCarAction, listAwaiPublicResources, ontologySnapshot, parentSnapshotLink, snapshotTypeMetadata } from '../../ontology/yataverse.mts';

import { forecastAwaiVm } from '../../src/awai-vm-forecast.mts';

export const FOUNDRY_ONTOLOGIES = '/api/v2/ontologies';
const issuer = 'https://auth.awai.network';
const audience = 'https://yataverse.com';
const readScope = 'api:ontologies-read';
const writeScope = 'api:ontologies-write';
const maxActionCarBytes = 1024 * 1024;
const maxCarBase64 = 4 * Math.ceil(maxActionCarBytes / 3);
const algorithms = ['ES256', 'RS256', 'EdDSA'];
const browserHeaders = ['accept', 'authorization', 'content-type', 'fetch-user-agent', 'x-osdk-request-context'];

function reply(body, status = 200, headers = {}) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('cache-control', 'no-store');
  return Response.json(body, { status, headers: responseHeaders });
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

export async function handleFoundryOntologies(request, url, env, readCapped, loadSnapshot, importCar, fetchImpl) {
  const origin = request.headers.get('origin');
  const headers = new Headers({ vary: 'Origin', 'cache-control': 'no-store' });
  if (origin !== null) {
    // Explicit allowlist: the configured https production origin, plus the
    // loopback and Tauri WebView origins of local React UIs (src/osdk/cors.mts).
    const configured = URL.parse(env.FOUNDRY_BROWSER_ORIGIN ?? '');
    const configuredMatch = configured?.protocol === 'https:' && configured.origin === env.FOUNDRY_BROWSER_ORIGIN && origin === configured.origin;
    if (!configuredMatch && !isAllowedOrigin(origin)) {
      return error(403, 'PERMISSION_DENIED', 'BrowserOriginNotAllowed', headers);
    }
    // Browser pages stay read-only on the public Worker (AWAI-4238); Actions
    // from a React UI go to the loopback server, which allows them.
    if (/\/actions\/[^/]+\/apply$/.test(url.pathname)) {
      return error(403, 'PERMISSION_DENIED', 'BrowserActionNotAllowed', headers);
    }
    headers.set('access-control-allow-origin', origin);
  }
  if (request.method === 'OPTIONS') {
    headers.set('vary', 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers');
    const requested = request.headers.get('access-control-request-method');
    const names = (request.headers.get('access-control-request-headers') ?? '')
      .split(',').map(name => name.trim().toLowerCase()).filter(Boolean);
    if (origin === null || !['GET', 'POST'].includes(requested) || names.some(name => !browserHeaders.includes(name))) {
      return error(403, 'PERMISSION_DENIED', 'BrowserPreflightNotAllowed', headers);
    }
    headers.set('access-control-allow-methods', CORS_ALLOW_METHODS);
    headers.set('access-control-allow-headers', browserHeaders.join(', '));
    headers.set('access-control-max-age', '600');
    return new Response(null, { status: 204, headers });
  }
  const response = await serveFoundryOntologies(request, url, env, readCapped, loadSnapshot, importCar, fetchImpl);
  const responseHeaders = new Headers(response.headers);
  for (const [key, value] of headers) responseHeaders.set(key, value);
  return new Response(response.body, { status: response.status, headers: responseHeaders });
}

async function serveFoundryOntologies(request, url, env, readCapped, loadSnapshot, importCar, fetchImpl) {
  const androidOntology = androidOntologyPath(url.pathname);
  const androidOntologyLoad = androidOntology?.parts.join('/') === 'objectSets/loadObjects';
  const detail = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)$/.exec(url.pathname);
  const objects = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objects\/OntologySnapshot(?:\/([a-z0-9]+))?$/.exec(url.pathname);
  const links = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objects\/OntologySnapshot\/([a-z0-9]+)\/links\/parentSnapshot$/.exec(url.pathname);
  const action = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/actions\/([a-zA-Z0-9_-]+)\/apply$/.exec(url.pathname);
  const actionType = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/actionTypes\/([a-zA-Z0-9_-]+)$/.exec(url.pathname);
  const query = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/queries\/([a-zA-Z0-9_-]+)\/execute$/.exec(url.pathname);
  const queryType = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/queryTypes\/([a-zA-Z0-9_-]+)$/.exec(url.pathname);
  const load = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objectSets\/loadObjects$/.exec(url.pathname);
  const metadata = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objectTypes\/OntologySnapshot\/fullMetadata$/.exec(url.pathname);
  if (url.pathname !== FOUNDRY_ONTOLOGIES && !androidOntology && !detail && !objects && !links && !load && !metadata && !query && !queryType && !action && !actionType) {
    return error(404, 'NOT_FOUND', 'EndpointNotFound');
  }
  const method = androidOntologyLoad || load || query || action ? 'POST' : 'GET';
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
  const scopes = typeof claims.scope === 'string' ? claims.scope.split(' ') : [];
  if (!scopes.includes(readScope)) {
    return error(403, 'PERMISSION_DENIED', 'PermissionDenied', {
      'www-authenticate': `Bearer error="insufficient_scope", scope="${readScope}"`,
    });
  }
  if (androidOntology) {
    try {
      return reply(await readAndroidOntology(request, url, androidOntology, readCapped));
    } catch (failure) {
      if (failure instanceof StoreError) return error(failure.status, failure.errorCode, failure.errorName);
      if (failure instanceof SyntaxError || failure instanceof URIError) {
        return error(400, 'INVALID_ARGUMENT', 'InvalidRequest');
      }
      throw failure;
    }
  }
  const selector = (objects ?? links ?? load ?? metadata ?? query ?? queryType ?? action ?? actionType ?? detail)?.[1];
  if (selector && selector !== ontology.apiName && selector !== ontology.rid) {
    return error(404, 'NOT_FOUND', 'OntologyNotFound');
  }
  const actionName = (action ?? actionType)?.[2];
  if (actionName) {
    if (actionName !== importCarAction.apiName) return error(404, 'NOT_FOUND', 'ActionTypeNotFound');
    if (url.search) return unsupportedQuery();
    if (actionType) return reply(importCarAction);
    if (!scopes.includes(writeScope)) {
      return error(403, 'PERMISSION_DENIED', 'PermissionDenied', {
        'www-authenticate': `Bearer error="insufficient_scope", scope="${writeScope}"`,
      });
    }
    if (!env.FOUNDRY_CAR_WRITER_CLIENT_ID || claims.client_id !== env.FOUNDRY_CAR_WRITER_CLIENT_ID
        || claims.sub !== claims.client_id) return error(403, 'PERMISSION_DENIED', 'PermissionDenied');
    return applyImportCar(request, readCapped, importCar, claims.sub);
  }
  const functionName = (query ?? queryType)?.[2];
  if (functionName) {
    const definition = [countSnapshotQuads, forecastAwaiVmQuery, listAwaiPublicResources].find(item => item.apiName === functionName);
    if (!definition) return error(404, 'NOT_FOUND', 'QueryTypeNotFound');
    const versions = url.searchParams.getAll('version');
    if (url.searchParams.size && (url.searchParams.size !== 1 || versions[0] !== definition.version)) {
      return unsupportedQuery();
    }
    if (queryType) return reply(definition);
    if (definition === forecastAwaiVmQuery) return executeAwaiVmForecast(request, readCapped);
    if (definition === listAwaiPublicResources) return executePublicResourceList(request, readCapped, fetchImpl);
    return executeSnapshotCount(request, env, readCapped, loadSnapshot);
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
    const cid = approvedSnapshot(env, selection.basisCid);
    if (env.FOUNDRY_SNAPSHOT_CID && !cid) return emptyPage();
    if (selection.parent) return linkedParent(cid, approvedParent(env, cid), loadSnapshot);
    return snapshotObjects(url, cid, undefined, loadSnapshot);
  }
  if (links) {
    if (url.search && (url.searchParams.size !== 1 || !/^[1-9][0-9]{0,2}$/.test(url.searchParams.get('pageSize') ?? ''))) {
      return unsupportedQuery();
    }
    const cid = approvedSnapshot(env, links[2]);
    if (!cid) return error(404, 'NOT_FOUND', 'ObjectNotFound');
    return linkedParent(cid, approvedParent(env, cid), loadSnapshot);
  }
  if (objects) {
    const cid = approvedSnapshot(env, objects[2]) ?? env.FOUNDRY_SNAPSHOT_CID;
    return snapshotObjects(url, cid, objects[2], loadSnapshot);
  }
  const params = [...url.searchParams];
  // List returns the single configured ontology. Accept pageSize as an SDK convention.
  if (params.length && (detail || params.length !== 1 || params[0][0] !== 'pageSize' || !/^[1-9][0-9]{0,2}$/.test(params[0][1]))) {
    return unsupportedQuery();
  }
  if (!detail) return reply({ data: [ontology] });
  return reply(ontology);
}

function approvedSnapshot(env, requested = env.FOUNDRY_SNAPSHOT_CID) {
  if (!env.FOUNDRY_SNAPSHOT_CID) return undefined;
  const additional = typeof env.FOUNDRY_ADDITIONAL_SNAPSHOT_CIDS === 'string'
    ? env.FOUNDRY_ADDITIONAL_SNAPSHOT_CIDS.split(',').map(cid => cid.trim()).filter(Boolean)
    : [];
  return requested === env.FOUNDRY_SNAPSHOT_CID || requested === env.FOUNDRY_ADDITIONAL_SNAPSHOT_CID
    || additional.includes(requested) ? requested : undefined;
}

function approvedParent(env, cid) {
  return cid === env.FOUNDRY_SNAPSHOT_CID ? env.FOUNDRY_PARENT_SNAPSHOT_CID : undefined;
}

async function snapshotObjects(url, cid, primaryKey, loadSnapshot) {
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

async function readBoundedJson(request, readCapped, cap = 4096) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return null;
  const bytes = await readCapped(request, cap);
  if (!bytes) return null;
  const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
}

async function executeAwaiVmForecast(request, readCapped) {
  try {
    const body = await readBoundedJson(request, readCapped);
    const scenario = body?.parameters?.scenarioJson;
    if (Object.keys(body).length !== 1 || Object.keys(body.parameters).length !== 1
        || typeof scenario !== 'string' || scenario.length > 4096) return unsupportedQuery();
    return reply({ value: JSON.stringify(forecastAwaiVm(JSON.parse(scenario))) });
  } catch {
    return error(400, 'INVALID_ARGUMENT', 'InvalidQueryParameters');
  }
}

async function executePublicResourceList(request, readCapped, fetchImpl) {
  let pathPrefix;
  try {
    const body = await readBoundedJson(request, readCapped);
    pathPrefix = body?.parameters?.pathPrefix;
    if (Object.keys(body).length !== 1 || Object.keys(body.parameters).length !== 1
        || typeof pathPrefix !== 'string' || !/^\/[A-Za-z0-9/._{}%-]{0,180}$/.test(pathPrefix)) {
      return unsupportedQuery();
    }
  } catch {
    return error(400, 'INVALID_ARGUMENT', 'InvalidQueryParameters');
  }

  try {
    const response = await fetchImpl('https://awai.network/network/public-resources.json', {
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'application/json') {
      throw new Error('Public resource registry unavailable');
    }
    const bytes = await readCapped(response, 262_144);
    if (!bytes) throw new Error('Public resource registry exceeds limit');
    const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (manifest.schema !== 'awai.public.site.manifest.v1' || manifest.origin !== 'https://awai.network'
        || !Array.isArray(manifest.resources) || manifest.resources.length > 1000
        || manifest.resources.some(resource => typeof resource?.path !== 'string' || !resource.path.startsWith('/'))) {
      throw new Error('Invalid public resource registry');
    }
    return reply({ value: JSON.stringify({
      schema: manifest.schema,
      origin: manifest.origin,
      resources: manifest.resources.filter(resource => resource.path.startsWith(pathPrefix)),
    }) });
  } catch {
    return error(503, 'UNAVAILABLE', 'PublicResourceRegistryUnavailable');
  }
}

async function executeSnapshotCount(request, env, readCapped, loadSnapshot) {
  let body;
  try {
    body = await readBoundedJson(request, readCapped);
  } catch {
    return error(400, 'INVALID_ARGUMENT', 'InvalidQueryParameters');
  }
  const parameters = body?.parameters;
  if (!body || Object.keys(body).length !== 1 || !parameters || typeof parameters.basisCid !== 'string'
      || Object.keys(parameters).length !== 1) return error(400, 'INVALID_ARGUMENT', 'InvalidQueryParameters');
  if (!env.FOUNDRY_SNAPSHOT_CID) return error(503, 'UNAVAILABLE', 'SnapshotUnavailable');
  const cid = approvedSnapshot(env, parameters.basisCid);
  if (!cid) return error(404, 'NOT_FOUND', 'ObjectNotFound');
  try {
    return reply({ value: (await loadSnapshot(cid)).stats.quads });
  } catch (failure) {
    return snapshotError(failure);
  }
}

async function applyImportCar(request, readCapped, importCar, subject) {
  let body;
  try {
    body = await readBoundedJson(request, readCapped, maxCarBase64 + 4096);
  } catch {
    return error(400, 'INVALID_ARGUMENT', 'InvalidActionParameters');
  }
  const encoded = body?.parameters?.carBase64;
  const options = body?.options ?? {};
  const mode = options.mode ?? 'VALIDATE_AND_EXECUTE';
  if (!body || Object.keys(body).some(key => key !== 'parameters' && key !== 'options')
      || typeof encoded !== 'string' || Object.keys(body.parameters).length !== 1
      || !encoded.length || encoded.length > maxCarBase64 || encoded.length % 4 !== 0
      || !/^[a-zA-Z0-9+/]+={0,2}$/.test(encoded)
      || typeof options !== 'object' || Array.isArray(options)
      || Object.keys(options).some(key => key !== 'mode' && key !== 'returnEdits')
      || !['VALIDATE_AND_EXECUTE', 'VALIDATE_ONLY'].includes(mode)
      || (options.returnEdits !== undefined && options.returnEdits !== 'NONE')) {
    return error(400, 'INVALID_ARGUMENT', 'InvalidActionParameters');
  }
  const car = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
  if (car.length > maxActionCarBytes) return error(413, 'INVALID_ARGUMENT', 'CarTooLarge');
  const headers = new Headers({ 'content-type': 'application/vnd.ipld.car' });
  for (const name of ['cf-connecting-ip', 'yataverse-request-id']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const carRequest = new Request(request.url, { method: 'POST', headers, body: car });
  const response = await importCar(carRequest, { subject, validateOnly: mode === 'VALIDATE_ONLY' });
  if (!response.ok) {
    const status = response.status;
    if (status === 429) return error(status, 'RATE_LIMITED', 'TooManyRequests', { 'retry-after': '60' });
    if (status >= 500) return error(status, 'UNAVAILABLE', 'CarImportUnavailable');
    if (status === 409) return error(status, 'CONFLICT', 'CarImportConflict');
    return error(status, 'INVALID_ARGUMENT', 'InvalidCar');
  }
  const validation = { result: 'VALID', submissionCriteria: [], parameters: {} };
  if (mode === 'VALIDATE_ONLY') return reply({ validation });
  const { receiptCid } = await response.json();
  return reply({ validation }, 200, { 'yataverse-receipt-cid': receiptCid });
}
