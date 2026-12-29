// Deploy gate and live probe for yataverse-pds (pds.yataverse.com, codex:aozora-pds-yataverse).
//
//   node scripts/pds-deploy.mts gate              pre-deploy checks; exit 1 on any failure
//   node scripts/pds-deploy.mts probe [origin]    live HTTPS probes after a deploy; exit 1 on failure
//   node scripts/pds-deploy.mts drift [origin]    live vs ontology drift check (writes, brokers, repos, handles)
//
// gate: HEAD is origin/main and the tracked tree is clean; pds/wrangler.jsonc declares exactly
// the one approved custom domain, no Durable Objects, migrations, R2, KV or D1, and live writes
// off; the PDS tests pass. probe: describeServer, did:web, both OAuth metadata documents,
// Aozora CORS (and none for another origin), a refused write, and the yataverse.com did.json
// #atproto_pds service. Neither command deploys or changes anything.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { PDS_BOT_ACCOUNTS, expectedLiveRepos, pdsRoutePatterns } from '../pds/src/ontology.mts';

const PDS = 'https://pds.yataverse.com';
const APEX_DID_DOC = 'https://yataverse.com/.well-known/did.json';
const AOZORA_ORIGIN = 'http://tauri.localhost';

type Check = { name: string; ok: boolean; detail?: string };

export function stripJsonc(text: string): string {
  let out = '', i = 0, inStr = false;
  while (i < text.length) {
    const c = text[i], n = text[i + 1];
    if (inStr) { out += c; if (c === '\\') { out += n; i += 2; continue; } if (c === '"') inStr = false; i++; continue; }
    if (c === '"') { inStr = true; out += c; i++; continue; }
    if (c === '/' && n === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') { i = text.indexOf('*/', i + 2) + 2; continue; }
    out += c; i++;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();

export function configChecks(cfg): Check[] {
  const routes = cfg.routes ?? [];
  return [
    // pds.yataverse.com and one custom domain per PdsBotAccount (west-manifest rule 30), nothing else.
    { name: 'approved-custom-domains', ok: JSON.stringify(routes.map((r) => r?.pattern)) === JSON.stringify(pdsRoutePatterns()) && routes.every((r) => r?.custom_domain === true) },
    { name: 'account-key-auth-is-bot-accounts', ok: String(cfg.vars?.PDS_ACCOUNT_KEY_AUTH_DIDS ?? '') === PDS_BOT_ACCOUNTS.map((b) => b.did).join(',') },
    { name: 'repos-match-ontology-and-proposed', ok: (() => {
      try { return JSON.stringify(JSON.parse(String(cfg.vars?.PDS_REPOS ?? 'null'))) === JSON.stringify(expectedLiveRepos()); }
      catch { return false; }
    })() },
    { name: 'workers-dev-off', ok: cfg.workers_dev === false },
    { name: 'no-durable-objects', ok: !cfg.durable_objects && !cfg.migrations },
    { name: 'no-r2-kv-d1', ok: !cfg.r2_buckets && !cfg.kv_namespaces && !cfg.d1_databases },
    { name: 'live-writes-off', ok: cfg.vars?.PDS_LIVE_WRITES === 'off' && !cfg.vars?.PDS_LIVE_WRITES_OWNER_DECISION },
    // Production has no signing relay bound: the owner's enable step (scripts/pds-live-writes.mts) adds it.
    { name: 'no-relay-binding-in-production', ok: !(cfg.services ?? []).some((x) => x.binding === 'RELAY') },
    // The staging environment is another Worker on workers.dev, never pds.yataverse.com.
    { name: 'staging-is-separate', ok: !cfg.env?.staging || (cfg.env.staging.name !== cfg.name && !(cfg.env.staging.routes ?? []).length
      && !String(cfg.env.staging.vars?.PDS_PUBLIC_ORIGIN ?? '').includes('pds.yataverse.com') && cfg.env.staging.vars?.PDS_ENVIRONMENT === 'staging') },
  ];
}

function gate(): Check[] {
  const checks: Check[] = [];
  git('fetch', '-q', 'origin', 'main');
  const head = git('rev-parse', 'HEAD'), main = git('rev-parse', 'origin/main');
  checks.push({ name: 'head-is-merged-main', ok: head === main, detail: `${head.slice(0, 12)} vs origin/main ${main.slice(0, 12)}` });
  checks.push({ name: 'tracked-tree-clean', ok: git('status', '--porcelain', '--untracked-files=no') === '' });
  const cfg = JSON.parse(stripJsonc(readFileSync(new URL('../pds/wrangler.jsonc', import.meta.url), 'utf8')));
  checks.push(...configChecks(cfg));
  const proposed = JSON.parse(readFileSync(new URL('../pds/live-repos.proposed.json', import.meta.url), 'utf8'));
  checks.push({ name: 'proposed-repos-match-ontology', ok: JSON.stringify(proposed) === JSON.stringify(expectedLiveRepos()) });
  const relayCfg = JSON.parse(stripJsonc(readFileSync(new URL('../pds-relay/wrangler.jsonc', import.meta.url), 'utf8')));
  const signerKeys = new Set(String(relayCfg.vars?.SIGNER_KEYS ?? '').split(',').map((s) => s.trim()).filter(Boolean));
  const missingSignerKeys = expectedLiveRepos().filter((r) => !signerKeys.has(r.signingKey)).map((r) => r.did);
  checks.push({ name: 'relay-pins-all-signer-keys', ok: missingSignerKeys.length === 0, ...(missingSignerKeys.length ? { detail: missingSignerKeys.join(',') } : {}) });
  let testsOk = true;
  try { execFileSync(process.execPath, ['--test', 'test/pds.test.mts', 'test/pds-writes.test.mts', 'test/pds-bot.test.mts'], { stdio: 'pipe' }); } catch { testsOk = false; }
  checks.push({ name: 'pds-tests-pass', ok: testsOk });
  return checks;
}

export async function probe(origin = PDS): Promise<Check[]> {
  const checks: Check[] = [];
  const get = (url: string, headers: Record<string, string> = {}) => fetch(url, { headers: { accept: 'application/json', ...headers }, redirect: 'error' });
  const add = async (name: string, f: () => Promise<boolean | string>) => {
    try { const r = await f(); checks.push({ name, ok: r === true, ...(typeof r === 'string' ? { detail: r } : {}) }); }
    catch (e) { checks.push({ name, ok: false, detail: String((e as Error).message ?? e) }); }
  };
  await add('describeServer', async () => {
    const r = await get(`${origin}/xrpc/com.atproto.server.describeServer`, { origin: AOZORA_ORIGIN });
    const b = await r.json();
    return r.ok && b.did === 'did:web:pds.yataverse.com' && r.headers.get('access-control-allow-origin') === AOZORA_ORIGIN || `HTTP ${r.status} ${JSON.stringify(b)}`;
  });
  await add('did-web', async () => {
    const r = await get(`${origin}/.well-known/did.json`, { origin: AOZORA_ORIGIN });
    const b = await r.json();
    return r.ok && b.id === 'did:web:pds.yataverse.com' && b.service?.[0]?.serviceEndpoint === origin && r.headers.get('access-control-allow-origin') === AOZORA_ORIGIN || `HTTP ${r.status}`;
  });
  for (const b of PDS_BOT_ACCOUNTS) {
    await add(`bot-did-web:${b.handle}`, async () => {
      const r = await get(`https://${b.handle}/.well-known/did.json`);
      const d = await r.json();
      return r.ok && d.id === b.did && d.alsoKnownAs?.[0] === `at://${b.handle}` && d.verificationMethod?.[0]?.publicKeyMultibase === b.publicKeyMultibase
        && d.service?.[0]?.serviceEndpoint === origin || `HTTP ${r.status} ${JSON.stringify(d).slice(0, 200)}`;
    });
    await add(`bot-handle:${b.handle}`, async () => {
      const t = await (await fetch(`https://${b.handle}/.well-known/atproto-did`, { redirect: 'error' })).text();
      const rh = await (await get(`${origin}/xrpc/com.atproto.identity.resolveHandle?handle=${b.handle}`)).json();
      return t.trim() === b.did && rh.did === b.did || `${t.slice(0, 80)} ${JSON.stringify(rh)}`;
    });
  }
  await add('oauth-protected-resource', async () => {
    const b = await (await get(`${origin}/.well-known/oauth-protected-resource`)).json();
    return b.resource === origin && b.authorization_servers?.[0] === origin || JSON.stringify(b);
  });
  await add('oauth-authorization-server', async () => {
    const b = await (await get(`${origin}/.well-known/oauth-authorization-server`)).json();
    return b.issuer === origin && b.token_endpoint === `${origin}/oauth/token` || JSON.stringify(b);
  });
  await add('cors-refuses-other-origin', async () => {
    const r = await get(`${origin}/xrpc/com.atproto.server.describeServer`, { origin: 'https://example.com' });
    await r.arrayBuffer();
    return r.headers.get('access-control-allow-origin') === null;
  });
  await add('write-refused', async () => {
    const r = await fetch(`${origin}/xrpc/com.atproto.repo.createRecord`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const b = await r.json();
    // Production may be intentionally writes-on with a live broker; an unauthenticated write
    // must still be refused (401 InvalidToken), while a writes-off target returns 403.
    return (r.status === 401 && b.error === 'InvalidToken') || (r.status === 403 && b.error === 'LiveWritesDisabled' && b.requiresOwner === true) || `HTTP ${r.status} ${b.error}`;
  });
  await add('apex-did-names-pds', async () => {
    const r = await get(APEX_DID_DOC, { origin: AOZORA_ORIGIN });
    const b = await r.json();
    const s = (b.service ?? []).find((x) => x.id === '#atproto_pds');
    return s?.type === 'AtprotoPersonalDataServer' && s?.serviceEndpoint === PDS && r.headers.get('access-control-allow-origin') === AOZORA_ORIGIN || JSON.stringify(b.service ?? null);
  });
  return checks;
}

export type LiveDriftInput = {
  health: { writes?: string; relay?: boolean; brokers?: number; commit?: string | null };
  liveRepos: { did: string; head?: string; active?: boolean }[];
  expectedRepos: { did: string; handle: string; signingKey: string }[];
  resolvedHandles?: Record<string, string | null>;
};

export function evaluateLiveDrift(input: LiveDriftInput): Check[] {
  const liveDids = new Set(input.liveRepos.map((r) => r.did));
  const expectedDids = new Set(input.expectedRepos.map((r) => r.did));
  const missingRepos = input.expectedRepos.filter((r) => !liveDids.has(r.did)).map((r) => r.did);
  const unexpectedRepos = input.liveRepos.filter((r) => !expectedDids.has(r.did)).map((r) => r.did);
  const checks: Check[] = [
    { name: 'writes-on', ok: input.health.writes === 'on', detail: String(input.health.writes ?? 'missing') },
    { name: 'relay-bound', ok: input.health.relay === true, detail: String(input.health.relay ?? false) },
    { name: 'brokers-online', ok: Number(input.health.brokers ?? 0) >= 1, detail: String(input.health.brokers ?? 0) },
    { name: 'no-missing-repos', ok: missingRepos.length === 0, ...(missingRepos.length ? { detail: missingRepos.join(',') } : {}) },
    { name: 'no-unexpected-repos', ok: unexpectedRepos.length === 0, ...(unexpectedRepos.length ? { detail: unexpectedRepos.join(',') } : {}) },
  ];
  if (input.resolvedHandles) {
    const badHandles = input.expectedRepos.filter((r) => input.resolvedHandles![r.handle] !== r.did).map((r) => r.handle);
    checks.push({ name: 'all-handles-resolve', ok: badHandles.length === 0, ...(badHandles.length ? { detail: badHandles.join(',') } : {}) });
  }
  return checks;
}

export async function drift(origin = PDS): Promise<Check[]> {
  const expectedRepos = expectedLiveRepos();
  const health = await (await fetch(`${origin}/xrpc/_health`, { redirect: 'error' })).json() as LiveDriftInput['health'];
  const lr = await (await fetch(`${origin}/xrpc/com.atproto.sync.listRepos`, { redirect: 'error' })).json() as { repos?: LiveDriftInput['liveRepos'] };
  const resolvedHandles: Record<string, string | null> = {};
  for (const r of expectedRepos) {
    try {
      const res = await fetch(`${origin}/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(r.handle)}`, { redirect: 'error' });
      const b = await res.json().catch(() => null) as { did?: string } | null;
      resolvedHandles[r.handle] = res.ok && b?.did ? b.did : null;
    } catch {
      resolvedHandles[r.handle] = null;
    }
  }
  return evaluateLiveDrift({ health, liveRepos: lr.repos ?? [], expectedRepos, resolvedHandles });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, arg] = process.argv.slice(2);
  const checks = cmd === 'gate' ? gate() : cmd === 'probe' ? await probe(arg) : cmd === 'drift' ? await drift(arg) : null;
  if (!checks) { console.error('usage: node scripts/pds-deploy.mts gate | probe [origin] | drift [origin]'); process.exit(2); }
  const ok = checks.every((c) => c.ok);
  console.log(JSON.stringify({ command: cmd, ok, at: new Date().toISOString(), checks }, null, 2));
  process.exit(ok ? 0 : 1);
}
