// Run with Node 22.18+ or 24. This check makes only unauthenticated GET requests.
type Payload = Record<string, unknown>;

const issuer = 'https://auth.awai.network';
const yataverse = 'https://yataverse.com';

function httpsEndpoint(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const url = URL.parse(value);
  return !!url && url.protocol === 'https:' && !url.username && !url.password && !url.hash;
}

function supports(values: unknown, value: string): boolean {
  return Array.isArray(values) && values.includes(value);
}

function oauthMetadata(data: Payload): boolean {
  return data.issuer === issuer
    && httpsEndpoint(data.authorization_endpoint)
    && httpsEndpoint(data.token_endpoint)
    && supports(data.response_types_supported, 'code')
    && supports(data.code_challenge_methods_supported, 'S256');
}

async function probe(name: string, url: string, accepts: (data: Payload, response: Response) => boolean) {
  try {
    const response = await fetch(url, {
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    const json = await response.json().catch(() => null);
    return {
      name,
      status: response.status,
      passed: !!json && typeof json === 'object' && accepts(json, response),
    };
  } catch {
    return { name, status: null, passed: false };
  }
}

const probes = await Promise.all([
  probe('oidc-discovery', issuer + '/.well-known/openid-configuration',
    (data, response) => response.status === 200 && oauthMetadata(data) && httpsEndpoint(data.jwks_uri)),
  probe('oauth-discovery', issuer + '/.well-known/oauth-authorization-server',
    (data, response) => response.status === 200 && oauthMetadata(data)),
  probe('foundry-v2-bearer-challenge', yataverse + '/api/v2/ontologies?pageSize=1',
    (data, response) => response.status === 401
      && /^Bearer(?:\s|$)/i.test(response.headers.get('www-authenticate') ?? '')
      && typeof data.errorCode === 'string' && typeof data.errorName === 'string'
      && typeof data.errorInstanceId === 'string'),
]);

const passed = probes.filter((result) => result.passed).length;
process.stdout.write(JSON.stringify({ passed, total: probes.length, probes }, null, 2) + '\n');
process.exitCode = passed === probes.length ? 0 : 1;
