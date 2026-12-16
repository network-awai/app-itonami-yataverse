// The owner's switch for live writes on pds.yataverse.com (set-pds-live-writes, requiresOwner;
// codex:aozora-pds-yataverse, owner decision item 1177). An agent prepares; only the owner runs
// `enable`.
//
//   node scripts/pds-live-writes.mts plan    --owner-decision <ref> [--repos pds/live-repos.proposed.json]
//   node scripts/pds-live-writes.mts enable  --owner-decision <ref> [--repos pds/live-repos.proposed.json]
//   node scripts/pds-live-writes.mts disable
//
// --no-broker: redeploy only (a broker is already running), e.g. after adding a PdsBotAccount.
// The production broker attests CAR imports for every hosted DID, so it runs with all of them
// in --dids; each bot account runs its own broker for its key (scripts/pds-bot-post.mts).
//
// enable, in order, stopping at the first failure:
//   1. applies set-pds-live-writes (VALIDATE_AND_EXECUTE) with the owner as actor; INVALID stops;
//   2. checks the repos file: each account is signed by the production Secure Enclave key
//      (KeyCustody yataverse-pds-prod) and is pinned in the bytes plane's SERVICE_AUTH_PDS_KEYS;
//   3. the PDS deploy gate (merged main, clean tree, tests);
//   4. deploys yataverse-pds-relay (production) and then yataverse-pds with a derived config:
//      pds/wrangler.jsonc + RELAY binding + PDS_LIVE_WRITES=on + the decision ref + PDS_REPOS;
//   5. live probes: writes on, relay bound, OAuth metadata, an unauthenticated write is 401;
//   6. runs the signing broker in this terminal (host-confirm prompts for every sign-in).
// It prints the rollback commands before it deploys. disable redeploys pds/wrangler.jsonc as is
// (writes off, no relay binding); the relay can stay or be deleted.
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { stripJsonc } from './pds-deploy.mts';
import { DEFAULT_PDS_TARGET, KEY_CUSTODY, PDS_BOT_ACCOUNTS, PDS_ORIGIN, applySetPdsLiveWrites } from '../pds/src/ontology.mts';
import { hostedRepos } from '../pds/src/repo.mts';

const ROOT = new URL('..', import.meta.url);
const read = (p: string) => JSON.parse(stripJsonc(readFileSync(new URL(p, ROOT), 'utf8')));
const PROD_KEY = KEY_CUSTODY.find((k) => k.environment === 'production')!;

export function checkRepos(reposJson: string, bytesCfg, relayCfg?): string[] {
  const problems: string[] = [];
  const { repos, invalid } = hostedRepos({ PDS_REPOS: reposJson });
  if (invalid || !repos.length) return ['repos file is invalid or empty'];
  for (const r of repos) {
    const bot = PDS_BOT_ACCOUNTS.find((b) => b.did === r.did);
    if (bot) {
      // A bot account (PdsBotAccount): its own Secure Enclave key, pinned in the relay.
      if (r.handle !== bot.handle || r.signingKey !== bot.publicKeyMultibase) problems.push(`${r.did}: handle or signingKey differs from PdsBotAccount`);
      if (relayCfg && !String(relayCfg?.vars?.SIGNER_KEYS ?? '').includes(bot.publicKeyMultibase)) problems.push(`${r.did}: relay SIGNER_KEYS does not pin the bot key`);
    } else if (r.did !== DEFAULT_PDS_TARGET.serviceDid || r.signingKey !== PROD_KEY.publicKeyMultibase) {
      problems.push(`${r.did}: not the service account with the yataverse-pds-prod Secure Enclave key, and not a PdsBotAccount`);
    }
  }
  const pins = String(bytesCfg?.vars?.SERVICE_AUTH_PDS_KEYS ?? '');
  if (!pins.includes(`${DEFAULT_PDS_TARGET.serviceDid}=${PROD_KEY.publicKeyMultibase}`)) problems.push('bytes plane does not pin the production PDS key (worker/wrangler.jsonc SERVICE_AUTH_PDS_KEYS)');
  if (!String(bytesCfg?.vars?.SERVICE_AUTH_PDS ?? '').includes(PDS_ORIGIN)) problems.push('bytes plane SERVICE_AUTH_PDS does not list the PDS');
  // The bytes plane checks getRepoStatus on pds.yataverse.com, which is on its own zone; without this
  // flag that subrequest skips the PDS Worker and every import is refused (issuer-not-hosted-by-pds).
  if (!(bytesCfg?.compatibility_flags ?? []).includes('global_fetch_strictly_public')) problems.push('bytes plane lacks compatibility flag global_fetch_strictly_public (same-zone PDS checks would fail)');
  return problems;
}

/** The live version before this deploy: `wrangler deployments list --json` is oldest first. */
export function currentVersionId(deploymentsJson: string): string {
  const list = JSON.parse(deploymentsJson);
  return (Array.isArray(list) ? list.at(-1)?.versions?.[0]?.version_id : undefined) ?? '<previous version id>';
}

/** pds/wrangler.jsonc with the relay binding and live writes on; staging env dropped. */
export function liveConfig(base, ownerDecision: string, reposJson: string) {
  const cfg = structuredClone(base);
  delete cfg.env;
  cfg.services = [...(cfg.services ?? []).filter((s) => s.binding !== 'RELAY'), { binding: 'RELAY', service: 'yataverse-pds-relay', entrypoint: 'PdsRelayRpc' }];
  cfg.vars = { ...cfg.vars, PDS_LIVE_WRITES: 'on', PDS_LIVE_WRITES_OWNER_DECISION: ownerDecision, PDS_REPOS: reposJson };
  return cfg;
}

function opt(args: string[], n: string) { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; }

async function probe(): Promise<{ name: string; ok: boolean; detail?: unknown }[]> {
  const out = [];
  const h = await (await fetch(`${PDS_ORIGIN}/xrpc/_health`)).json();
  out.push({ name: 'writes-on-relay-bound', ok: h.writes === 'on' && h.relay === true, detail: h });
  const as = await (await fetch(`${PDS_ORIGIN}/.well-known/oauth-authorization-server`)).json();
  out.push({ name: 'oauth-metadata', ok: as.issuer === PDS_ORIGIN });
  const w = await fetch(`${PDS_ORIGIN}/xrpc/com.atproto.repo.createRecord`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  out.push({ name: 'unauthenticated-write-401', ok: w.status === 401, detail: w.status });
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, ...args] = process.argv.slice(2);
  const decision = opt(args, '--owner-decision') ?? '';
  const reposPath = opt(args, '--repos') ?? 'pds/live-repos.proposed.json';
  const run = (cwd: string, a: string[]) => execFileSync('npx', ['wrangler', ...a], { cwd: new URL(cwd, ROOT), stdio: 'inherit' });
  if (cmd === 'plan' || cmd === 'enable') {
    const reposJson = JSON.stringify(JSON.parse(readFileSync(new URL(reposPath, ROOT), 'utf8')));
    const action = applySetPdsLiveWrites(DEFAULT_PDS_TARGET, { target: DEFAULT_PDS_TARGET.targetId, liveWritesEnabled: true, ownerDecisionRef: decision },
      { mode: cmd === 'plan' ? 'VALIDATE_ONLY' : 'VALIDATE_AND_EXECUTE', actor: { kind: 'owner', id: 'owner' } });
    const problems = [...action.validation.reasons, ...checkRepos(reposJson, read('worker/wrangler.jsonc'), read('pds-relay/wrangler.jsonc'))];
    console.log(JSON.stringify({ command: cmd, validation: action.validation, edits: action.edits ?? null, repos: JSON.parse(reposJson), problems }, null, 2));
    if (problems.length) process.exit(1);
    if (cmd === 'plan') process.exit(0);
    execFileSync(process.execPath, ['scripts/pds-deploy.mts', 'gate'], { cwd: ROOT, stdio: 'inherit' });
    const before = execFileSync('npx', ['wrangler', 'deployments', 'list', '--name', 'yataverse-pds', '--json'], { cwd: ROOT, encoding: 'utf8' });
    const prev = currentVersionId(before);
    console.error(`Rollback: npx wrangler rollback ${prev} --name yataverse-pds  (or: node scripts/pds-live-writes.mts disable)`);
    const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    run('pds-relay/', ['deploy', '--var', `SOURCE_COMMIT:${commit}`]);
    writeFileSync(new URL('pds/.wrangler.live.json', ROOT), JSON.stringify({ ...liveConfig(read('pds/wrangler.jsonc'), decision, reposJson), main: 'src/index.mts' }, null, 2));
    run('pds/', ['deploy', '-c', '.wrangler.live.json', '--var', `SOURCE_COMMIT:${commit}`]);
    // A deploy takes a few seconds to reach every colo: retry the probe for up to a minute.
    let checks = await probe();
    for (let i = 0; i < 12 && !checks.every((c) => c.ok); i++) {
      await new Promise((r) => setTimeout(r, 5000));
      checks = await probe();
    }
    console.log(JSON.stringify({ probe: checks }, null, 2));
    if (!checks.every((c) => c.ok)) { console.error('probe failed: run `node scripts/pds-live-writes.mts disable`'); process.exit(1); }
    if (args.includes('--no-broker')) process.exit(0);
    const dids = JSON.parse(reposJson).map((r) => r.did).join(',');
    spawn(process.execPath, ['scripts/pds-signing-broker.mts', 'run', '--pds', PDS_ORIGIN, '--key-ref', PROD_KEY.keyRef, '--dids', dids, '--approve', 'prompt'], { cwd: ROOT, stdio: 'inherit' });
  } else if (cmd === 'disable') {
    run('pds/', ['deploy']);
  } else {
    console.error('usage: node scripts/pds-live-writes.mts plan|enable --owner-decision <ref> [--repos file] | disable');
    process.exit(2);
  }
}
