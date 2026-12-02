import { createLocalJWKSet, jwtVerify } from 'jose';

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

export async function handleFoundryOntologies(request, url, env) {
  const detail = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)$/.exec(url.pathname);
  if (url.pathname !== FOUNDRY_ONTOLOGIES && !detail) {
    return error(404, 'NOT_FOUND', 'EndpointNotFound');
  }
  if (request.method !== 'GET') {
    return error(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed', { allow: 'GET' });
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
  const params = [...url.searchParams];
  // List returns the single configured ontology. Accept pageSize as an SDK convention.
  if (params.length && (detail || params.length !== 1 || params[0][0] !== 'pageSize' || !/^[1-9][0-9]{0,2}$/.test(params[0][1]))) {
    return error(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
  }
  if (!detail) return reply({ data: [ontology] });
  if (detail[1] !== ontology.apiName && detail[1] !== ontology.rid) {
    return error(404, 'NOT_FOUND', 'OntologyNotFound');
  }
  return reply(ontology);
}
