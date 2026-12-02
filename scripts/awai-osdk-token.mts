const tokenEndpoint = 'https://auth.awai.network/oauth/token';
const audience = 'https://yataverse.com';
const readScope = 'api:ontologies-read';
const writeScope = 'api:ontologies-write';

type Credentials = {
  clientId: string;
  clientSecret: string;
  write?: boolean;
};

function encodeFormValue(value: string) {
  return new URLSearchParams({ v: value }).toString().slice(2);
}

/** Node token provider for the official OSDK createClient. */
export function createAwaiOsdkTokenProvider(credentials: Credentials, fetcher = fetch) {
  const { clientId, clientSecret, write = false } = credentials;
  if (!clientId || !clientSecret) throw new Error('Awai OSDK client credentials are required');
  const basic = Buffer.from(encodeFormValue(clientId) + ':' + encodeFormValue(clientSecret)).toString('base64');
  const scope = write ? readScope + ' ' + writeScope : readScope;
  let cached: { value: string; renewAt: number } | undefined;
  let pending: Promise<string> | undefined;

  async function refresh() {
    const startedAt = Date.now();
    const response = await fetcher(tokenEndpoint, {
      method: 'POST',
      headers: { authorization: 'Basic ' + basic, accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', resource: audience, scope }),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    }).catch(() => { throw new Error('Could not reach the Awai OAuth issuer'); });
    if (!response.ok) throw new Error(`Awai OSDK token request failed (HTTP ${response.status})`);
    const result = await response.json().catch(() => null);
    if (typeof result?.access_token !== 'string' || !result.access_token
        || typeof result.token_type !== 'string' || result.token_type.toLowerCase() !== 'bearer'
        || result.scope !== scope || !Number.isInteger(result.expires_in) || result.expires_in < 1 || result.expires_in > 300) {
      throw new Error('Invalid Awai OSDK token response');
    }
    const lifetimeMs = result.expires_in * 1000;
    if (Date.now() >= startedAt + lifetimeMs) throw new Error('Awai OSDK token expired in transit');
    cached = { value: result.access_token, renewAt: startedAt + lifetimeMs - Math.min(30_000, lifetimeMs / 10) };
    return cached.value;
  }

  return async function getToken(): Promise<string> {
    if (cached && Date.now() < cached.renewAt) return cached.value;
    return pending ??= refresh().finally(() => { pending = undefined; });
  };
}
