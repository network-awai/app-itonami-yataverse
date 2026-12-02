// Node 22.18+ or 24. The default checks send no credentials and make only GET requests.
import { encodeCarV1 } from '../src/car.mjs';
import { CODEC_DAG_CBOR, SHA2_256, parseCid, rawCid } from '../src/cid.mjs';

import { createAwaiOsdkTokenProvider } from './awai-osdk-token.mts';

const issuer = 'https://auth.awai.network';
const yataverse = 'https://yataverse.com';
const ontologyPath = '/api/v2/ontologies';
const readScope = 'api:ontologies-read';

type Payload = Record<string, unknown>;
type Acceptance = { snapshotCid?: string; parentCid?: string; validateAction?: boolean };
type Sample = { status: number | null; data: Payload | null; headers: Headers };

function object(value: unknown): value is Payload {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function supports(values: unknown, value: string): boolean {
  return Array.isArray(values) && values.includes(value);
}

async function sample(fetcher: typeof fetch, url: string, accessToken?: string, payload?: Payload): Promise<Sample> {
  const headers = new Headers({ accept: 'application/json' });
  if (accessToken) headers.set('authorization', 'Bearer ' + accessToken);
  if (payload) headers.set('content-type', 'application/json');
  try {
    const response = await fetcher(url, {
      headers, redirect: 'error', signal: AbortSignal.timeout(10_000),
      ...(payload ? { method: 'POST', body: JSON.stringify(payload) } : {}),
    });
    const decoded: unknown = await response.json().catch(() => null);
    return { status: response.status, data: object(decoded) ? decoded : null, headers: response.headers };
  } catch {
    return { status: null, data: null, headers: new Headers() };
  }
}

function oauthDiscovery(data: Payload | null): data is Payload {
  return data?.issuer === issuer && data.token_endpoint === issuer + '/oauth/token'
    && data.jwks_uri === issuer + '/oauth/jwks' && supports(data.scopes_supported, readScope);
}

function publicSigningKeys(sample: Sample) {
  const keys = sample.data?.keys;
  return sample.status === 200 && Array.isArray(keys) && keys.length > 0
    && keys.every(key => object(key) && key.kty === 'EC' && key.crv === 'P-256'
      && key.alg === 'ES256' && typeof key.kid === 'string' && key.kid.length > 0
      && typeof key.x === 'string' && /^[A-Za-z0-9_-]{43}$/.test(key.x)
      && typeof key.y === 'string' && /^[A-Za-z0-9_-]{43}$/.test(key.y) && !('d' in key))
    && new Set(keys.map(key => key.kid)).size === keys.length;
}

export async function checkOsdk(fetcher = fetch, accessToken?: string, acceptance: Acceptance = {}) {
  const [oauth, oidc, keys, challenge] = await Promise.all([
    sample(fetcher, issuer + '/.well-known/oauth-authorization-server'),
    sample(fetcher, issuer + '/.well-known/openid-configuration'),
    sample(fetcher, issuer + '/oauth/jwks'),
    sample(fetcher, yataverse + ontologyPath + '?pageSize=1'),
  ]);
  const discovered = oauth.status === 200 && oauthDiscovery(oauth.data) ? oauth.data : null;
  const probes = [
    { name: 'oauth-discovery', status: oauth.status, passed: discovered !== null },
    {
      name: 'machine-client-credentials', status: oauth.status,
      passed: !!discovered && supports(discovered.grant_types_supported, 'client_credentials')
        && supports(discovered.token_endpoint_auth_methods_supported, 'client_secret_basic'),
    },
    {
      name: 'browser-authorization-code-s256', status: oauth.status,
      passed: !!discovered && discovered.authorization_endpoint === issuer + '/oauth/authorize'
        && supports(discovered.response_types_supported, 'code')
        && supports(discovered.grant_types_supported, 'authorization_code')
        && supports(discovered.token_endpoint_auth_methods_supported, 'none')
        && supports(discovered.code_challenge_methods_supported, 'S256'),
    },
    { name: 'issuer-public-jwks', status: keys.status, passed: publicSigningKeys(keys) },
    {
      name: 'foundry-v2-bearer-challenge', status: challenge.status,
      passed: challenge.status === 401 && /^Bearer(?:\s|$)/i.test(challenge.headers.get('www-authenticate') ?? '')
        && challenge.data?.errorCode === 'UNAUTHORIZED' && typeof challenge.data.errorName === 'string'
        && typeof challenge.data.errorInstanceId === 'string',
    },
  ];

  if (accessToken) {
    // Never send a supplied credential to discovery endpoints, redirects, or response-provided URLs.
    const result = await sample(fetcher, yataverse + ontologyPath, accessToken);
    const definitions = result.data?.data;
    const listed = result.status === 200 && Array.isArray(definitions)
      && definitions.some(definition => object(definition) && definition.apiName === 'yataverse'
        && typeof definition.rid === 'string' && definition.rid.startsWith('ri.ontology.main.ontology.'));
    probes.push({ name: 'authorized-ontology-list', status: result.status, passed: listed });
    probes.push(...await checkDataOperations(fetcher, accessToken, acceptance));
  } else if (acceptance.snapshotCid || acceptance.parentCid || acceptance.validateAction) {
    probes.push({ name: 'authorized-probe-token-required', status: null, passed: false });
  }
  return {
    passed: probes.filter(result => result.passed).length,
    total: probes.length,
    probes,
    observations: {
      oidcDiscoveryStatus: oidc.status,
      authorizedApiChecked: !!accessToken,
    },
  };
}

function matchesSnapshot(record: unknown, cid: string) {
  return object(record) && record.__apiName === 'OntologySnapshot' && record.__primaryKey === cid
    && record.basisCid === cid && typeof record.factCount === 'number' && Number.isSafeInteger(record.factCount)
    && record.factCount >= 0;
}

async function checkDataOperations(fetcher: typeof fetch, token: string, options: Acceptance) {
  const base = yataverse + ontologyPath + '/yataverse';
  const objectPath = base + '/objects/OntologySnapshot';
  const results = [];
  const { snapshotCid, parentCid, validateAction } = options;
  const isCid = (cid: string) => {
    if (!/^[a-z2-7]{59}$/.test(cid)) return false;
    const parsed = parseCid(cid);
    return parsed?.version === 1 && parsed.codec === CODEC_DAG_CBOR && parsed.hashCode === SHA2_256;
  };
  if ((snapshotCid && !isCid(snapshotCid)) || (parentCid && (!snapshotCid || !isCid(parentCid)))) {
    return [{ name: 'expected-snapshot-configuration', status: null, passed: false }];
  }
  if (snapshotCid) {
    const [one, query] = await Promise.all([
      sample(fetcher, objectPath + '/' + snapshotCid, token),
      sample(fetcher, base + '/queries/countSnapshotQuads/execute', token, { parameters: { basisCid: snapshotCid } }),
    ]);
    results.push({
      name: 'authorized-object', status: one.status,
      passed: one.status === 200 && matchesSnapshot(one.data, snapshotCid),
    }, {
      name: 'authorized-function', status: query.status,
      passed: query.status === 200 && typeof query.data?.value === 'number'
        && Number.isSafeInteger(query.data.value) && query.data.value >= 0,
    });
  }
  if (snapshotCid && parentCid) {
    const linked = await sample(fetcher, objectPath + '/' + snapshotCid + '/links/parentSnapshot', token);
    const data = linked.data?.data;
    results.push({
      name: 'authorized-parent-link', status: linked.status,
      passed: linked.status === 200 && Array.isArray(data) && data.length === 1 && matchesSnapshot(data[0], parentCid),
    });
  }
  if (validateAction) {
    const bytes = new TextEncoder().encode('Yataverse OSDK acceptance fixture for validation only');
    const cid = rawCid(bytes);
    const carBase64 = Buffer.from(encodeCarV1([cid], [{ cid, bytes }])).toString('base64');
    const validation = await sample(fetcher, base + '/actions/importCar/apply', token, {
      parameters: { carBase64 }, options: { mode: 'VALIDATE_ONLY', returnEdits: 'NONE' },
    });
    results.push({
      name: 'authorized-action-validation-only', status: validation.status,
      passed: validation.status === 200 && object(validation.data?.validation)
        && validation.data.validation.result === 'VALID' && !validation.headers.has('yataverse-receipt-cid'),
    });
  }
  return results;
}

if (import.meta.main) {
  const { OSDK_ACCEPTANCE_CLIENT_ID: clientId, OSDK_ACCEPTANCE_CLIENT_SECRET: clientSecret } = process.env;
  const validateAction = process.env.OSDK_ACCEPTANCE_VALIDATE_ACTION === '1';
  let token = process.env.OSDK_ACCEPTANCE_ACCESS_TOKEN;
  if (clientId || clientSecret) {
    if (token || !clientId || !clientSecret) throw new Error('Provide either an access token or both Awai client credentials');
    token = await createAwaiOsdkTokenProvider({ clientId, clientSecret, write: validateAction })();
  }
  const result = await checkOsdk(fetch, token, {
    snapshotCid: process.env.OSDK_ACCEPTANCE_SNAPSHOT_CID,
    parentCid: process.env.OSDK_ACCEPTANCE_PARENT_CID,
    validateAction,
  });
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  process.exitCode = result.passed === result.total ? 0 : 1;
}
