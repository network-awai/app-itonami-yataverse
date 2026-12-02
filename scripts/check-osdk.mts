// Node 22.18+ or 24. The default checks send no credentials and make only GET requests.
const issuer = 'https://auth.awai.network';
const yataverse = 'https://yataverse.com';
const ontologyPath = '/api/v2/ontologies';
const readScope = 'api:ontologies-read';

type Payload = Record<string, unknown>;
type Sample = { status: number | null; data: Payload | null; headers: Headers };

function object(value: unknown): value is Payload {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function supports(values: unknown, value: string): boolean {
  return Array.isArray(values) && values.includes(value);
}

async function sample(fetcher: typeof fetch, url: string, accessToken?: string): Promise<Sample> {
  const headers = new Headers({ accept: 'application/json' });
  if (accessToken) headers.set('authorization', 'Bearer ' + accessToken);
  try {
    const response = await fetcher(url, { headers, redirect: 'error', signal: AbortSignal.timeout(10_000) });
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

export async function checkOsdk(fetcher = fetch, accessToken?: string) {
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

if (import.meta.main) {
  const result = await checkOsdk(fetch, process.env.OSDK_ACCEPTANCE_ACCESS_TOKEN);
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  process.exitCode = result.passed === result.total ? 0 : 1;
}
