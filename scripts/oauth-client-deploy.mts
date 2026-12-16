// Deploy gate and live probe for yataverse-oauth-client (yataverse.com/oauth/*, codex:aozora-pds-yataverse).
//
//   node scripts/oauth-client-deploy.mts gate              pre-deploy checks; exit 1 on any failure
//   node scripts/oauth-client-deploy.mts probe [origin]    live HTTPS probes after a deploy; exit 1 on failure
//
// gate: HEAD is origin/main, the tracked tree is clean, oauth-client/wrangler.jsonc declares only
// the yataverse.com/oauth/* route with no custom domain, bindings or storage, and the tests pass.
// probe: the client metadata document follows the ATProto OAuth spec and its client_id is its URL,
// the callback page is served no-store with a CSP, and yataverse.com outside /oauth/ is unchanged.
// Neither command deploys or changes anything.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { stripJsonc } from './pds-deploy.mts';

const ORIGIN = 'https://yataverse.com';
type Check = { name: string; ok: boolean; detail?: string };

export function configChecks(cfg): Check[] {
  const routes = cfg.routes ?? [];
  const bindings = ['services', 'durable_objects', 'migrations', 'r2_buckets', 'kv_namespaces', 'd1_databases', 'queues', 'secrets_store_secrets'];
  return [
    { name: 'only-oauth-route', ok: routes.length === 1 && routes[0]?.pattern === 'yataverse.com/oauth/*' && routes[0]?.zone_name === 'yataverse.com' && !routes[0]?.custom_domain },
    { name: 'workers-dev-off', ok: cfg.workers_dev === false },
    { name: 'no-bindings-or-storage', ok: bindings.every((k) => !cfg[k]) },
    { name: 'request-logs-off', ok: cfg.observability?.enabled === false },
  ];
}

/** ATProto OAuth client metadata rules for a public web client with DPoP. */
export function metadataChecks(m, url: string): Check[] {
  const redirects: string[] = Array.isArray(m?.redirect_uris) ? m.redirect_uris : [];
  const scopes = String(m?.scope ?? '').split(' ');
  return [
    { name: 'client-id-is-url', ok: m?.client_id === url },
    { name: 'redirect-uris-https-same-origin', ok: redirects.length > 0 && redirects.every((r) => new URL(r).origin === new URL(url).origin && r.startsWith('https://')) },
    { name: 'scope-atproto-transition-generic', ok: scopes.includes('atproto') && scopes.includes('transition:generic') },
    { name: 'dpop-bound', ok: m?.dpop_bound_access_tokens === true },
    { name: 'public-client', ok: m?.token_endpoint_auth_method === 'none' && !m?.jwks && !m?.jwks_uri },
    { name: 'grant-and-response-types', ok: JSON.stringify(m?.grant_types) === '["authorization_code","refresh_token"]' && JSON.stringify(m?.response_types) === '["code"]' },
    { name: 'application-type-web', ok: m?.application_type === 'web' },
  ];
}

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();

function gate(): Check[] {
  const checks: Check[] = [];
  git('fetch', '-q', 'origin', 'main');
  const head = git('rev-parse', 'HEAD'), main = git('rev-parse', 'origin/main');
  checks.push({ name: 'head-is-merged-main', ok: head === main, detail: `${head.slice(0, 12)} vs origin/main ${main.slice(0, 12)}` });
  checks.push({ name: 'tracked-tree-clean', ok: git('status', '--porcelain', '--untracked-files=no') === '' });
  const cfg = JSON.parse(stripJsonc(readFileSync(new URL('../oauth-client/wrangler.jsonc', import.meta.url), 'utf8')));
  checks.push(...configChecks(cfg));
  let testsOk = true;
  try { execFileSync(process.execPath, ['--test', 'test/oauth-client.test.mts'], { stdio: 'pipe' }); } catch { testsOk = false; }
  checks.push({ name: 'oauth-client-tests-pass', ok: testsOk });
  return checks;
}

async function probe(origin = ORIGIN): Promise<Check[]> {
  const checks: Check[] = [];
  const add = async (name: string, f: () => Promise<boolean | string | Check[]>) => {
    try {
      const r = await f();
      if (Array.isArray(r)) checks.push(...r.map((c) => ({ ...c, name: `${name}:${c.name}` })));
      else checks.push({ name, ok: r === true, ...(typeof r === 'string' ? { detail: r } : {}) });
    } catch (e) { checks.push({ name, ok: false, detail: String((e as Error).message ?? e) }); }
  };
  const url = `${origin}/oauth/client-metadata.json`;
  await add('client-metadata', async () => {
    const r = await fetch(url, { headers: { accept: 'application/json' }, redirect: 'error' });
    if (!r.ok || !String(r.headers.get('content-type')).startsWith('application/json')) return `HTTP ${r.status} ${r.headers.get('content-type')}`;
    return metadataChecks(await r.json(), url);
  });
  await add('callback-page', async () => {
    const r = await fetch(`${origin}/oauth/callback?code=probe&state=probe&iss=https%3A%2F%2Fpds.yataverse.com`, { redirect: 'error' });
    const body = await r.text();
    return r.ok && r.headers.get('cache-control') === 'no-store' && /script-src 'sha256-/.test(r.headers.get('content-security-policy') ?? '') && body.includes('Aozora') || `HTTP ${r.status}`;
  });
  await add('apex-did-unchanged', async () => {
    const r = await fetch(`${origin}/.well-known/did.json`, { headers: { accept: 'application/json' }, redirect: 'error' });
    const b = await r.json();
    return r.ok && b.id === 'did:web:yataverse.com' || `HTTP ${r.status}`;
  });
  return checks;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, arg] = process.argv.slice(2);
  const checks = cmd === 'gate' ? gate() : cmd === 'probe' ? await probe(arg) : null;
  if (!checks) { console.error('usage: node scripts/oauth-client-deploy.mts gate | probe [origin]'); process.exit(2); }
  const ok = checks.every((c) => c.ok);
  console.log(JSON.stringify({ command: cmd, ok, at: new Date().toISOString(), checks }, null, 2));
  process.exit(ok ? 0 : 1);
}
