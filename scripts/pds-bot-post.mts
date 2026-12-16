// Writes of an Itonami bot account on pds.yataverse.com, run on the 21mbp host
// (codex:itonami-aozora-activity-report; west-manifest rule 31 evaluateBotActivityPost).
//
// The bot account (PdsBotAccount, pds/src/ontology.mts) signs each request with its own Secure
// Enclave key (account-key JWT, pds/src/account-auth.mts); its commit is signed by the same key
// through the relay, so for the duration of one write this script also runs the account's
// signing broker (scripts/pds-signing-broker.mts, no sign-in approvals). The key never leaves the
// Secure Enclave; nothing secret is printed.
//
//   node scripts/pds-bot-post.mts post    --bot gishi --text <text> [--pds <origin>]
//   node scripts/pds-bot-post.mts delete  --bot gishi --uri at://<did>/app.bsky.feed.post/<rkey> [--pds <origin>]
//   node scripts/pds-bot-post.mts profile --bot gishi [--description <text>] [--pds <origin>]
//   ... --staging   the same write on the staging PDS, as its test account (staging key)
//
// The caller (cloud-itonami/itonami publish-activity-report) has already run the ontology action
// and the content guard; this script only refuses what is not a bot post or profile.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Enclave } from './pds-signing-broker.mts';
import { b64url, toLowS } from '../pds/src/keys.mts';
import { KEY_CUSTODY, PDS_BOT_ACCOUNTS, PDS_ORIGIN, type PdsBotAccount } from '../pds/src/ontology.mts';

export const STAGING_ORIGIN = 'https://yataverse-pds-staging.04-feasts-minded.workers.dev';
export function stagingBot(b: PdsBotAccount): PdsBotAccount {
  const k = KEY_CUSTODY.find((x) => x.keyRef === 'yataverse-pds-staging')!;
  const host = new URL(STAGING_ORIGIN).hostname;
  return { ...b, did: `did:web:${host}`, handle: host, keyRef: k.keyRef, publicKeyMultibase: k.publicKeyMultibase, publicKeyFingerprint: k.publicKeyFingerprint };
}

const enc = (o: unknown) => b64url.encode(new TextEncoder().encode(JSON.stringify(o)));

/** Signing input of an account-key JWT; sign it with the account key and append `.sig`. */
export function accountKeyJwtInput(o: { iss: string; aud: string; lxm: string; nowS?: number; lifetimeS?: number; jti?: string }): string {
  const iat = o.nowS ?? Math.floor(Date.now() / 1000);
  return `${enc({ typ: 'JWT', alg: 'ES256' })}.${enc({ iss: o.iss, aud: o.aud, lxm: o.lxm, iat, exp: iat + (o.lifetimeS ?? 60), jti: o.jti ?? b64url.encode(randomBytes(18)) })}`;
}

/** UTF-8 byte-range link facets for every https URL in the text. */
export function linkFacets(text: string) {
  const out = [];
  const te = new TextEncoder();
  for (const m of text.matchAll(/https:\/\/[^\s]+/g)) {
    const byteStart = te.encode(text.slice(0, m.index)).length;
    out.push({ index: { byteStart, byteEnd: byteStart + te.encode(m[0]).length }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: m[0] }] });
  }
  return out;
}

export function postRecord(text: string, createdAt = new Date().toISOString()) {
  const facets = linkFacets(text);
  return { $type: 'app.bsky.feed.post', text, createdAt, langs: ['ja'], ...(facets.length ? { facets } : {}) };
}

/** The account's broker for one write: resolves when the relay says ready. */
function startBroker(pds: string, bot: PdsBotAccount): Promise<{ stop: () => void }> {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [fileURLToPath(new URL('./pds-signing-broker.mts', import.meta.url)), 'run', '--pds', pds, '--key-ref', bot.keyRef, '--dids', bot.did, '--approve', 'prompt'], { stdio: ['ignore', 'ignore', 'pipe'] });
    const t = setTimeout(() => { p.kill(); reject(new Error('bot broker did not become ready in 30 s')); }, 30_000);
    createInterface({ input: p.stderr }).on('line', (l) => {
      let e; try { e = JSON.parse(l); } catch { return; }
      if (e.event === 'ready') { clearTimeout(t); resolve({ stop: () => p.kill() }); }
      if (e.event === 'refused') console.error(JSON.stringify({ broker: 'refused', kind: e.kind, why: e.why }));
    });
    p.on('exit', (c) => { clearTimeout(t); reject(new Error(`bot broker exited ${c}`)); });
  });
}

export async function botWrite(opts: { bot: PdsBotAccount; pds: string; method: string; body: Record<string, unknown> }) {
  const se = new Enclave();
  const broker = await startBroker(opts.pds, opts.bot);
  try {
    const aud = `did:web:${new URL(opts.pds).hostname}`;
    const input = accountKeyJwtInput({ iss: opts.bot.did, aud, lxm: opts.method });
    const sig = toLowS(await se.sign(opts.bot.keyRef, new TextEncoder().encode(input)));
    const res = await fetch(`${opts.pds}/xrpc/${opts.method}`, {
      method: 'POST', redirect: 'error',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${input}.${b64url.encode(sig)}` },
      body: JSON.stringify({ repo: opts.bot.did, ...opts.body }),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${opts.method}: HTTP ${res.status} ${out.error ?? ''} ${String(out.message ?? '').slice(0, 160)}`);
    return out;
  } finally { broker.stop(); se.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, ...a] = process.argv.slice(2);
  const opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
  const staging = a.includes('--staging');
  const pds = staging ? STAGING_ORIGIN : (opt('--pds') ?? PDS_ORIGIN);
  // Staging (workers.dev has no per-bot subdomains): the staging test account stands in for the bot,
  // with the staging Secure Enclave key, through the same account-key path.
  const prodBot = PDS_BOT_ACCOUNTS.find((b) => b.botLabel === opt('--bot'));
  const bot = staging && prodBot ? stagingBot(prodBot) : prodBot;
  if (!bot) { console.error(`unknown --bot; known: ${PDS_BOT_ACCOUNTS.map((b) => b.botLabel).join(', ')}`); process.exit(2); }
  if (pds !== PDS_ORIGIN && pds !== STAGING_ORIGIN) { console.error('--pds must be the production PDS (or use --staging)'); process.exit(2); }
  let out;
  if (cmd === 'post' && opt('--text')) {
    out = await botWrite({ bot, pds, method: 'com.atproto.repo.createRecord', body: { collection: 'app.bsky.feed.post', record: postRecord(opt('--text')!) } });
  } else if (cmd === 'delete' && opt('--uri')) {
    const m = /^at:\/\/([^/]+)\/app\.bsky\.feed\.post\/([a-z2-7]{13})$/.exec(opt('--uri')!);
    if (!m || m[1] !== bot.did) { console.error('--uri must be a post of this bot'); process.exit(2); }
    out = await botWrite({ bot, pds, method: 'com.atproto.repo.deleteRecord', body: { collection: 'app.bsky.feed.post', rkey: m[2] } });
  } else if (cmd === 'profile') {
    const record = { $type: 'app.bsky.actor.profile', displayName: bot.displayName, description: opt('--description') ?? 'Itonami の Bot です。マージされた変更などの節目を報告します。' };
    out = await botWrite({ bot, pds, method: 'com.atproto.repo.putRecord', body: { collection: 'app.bsky.actor.profile', rkey: 'self', record } });
  } else {
    console.error('usage: node scripts/pds-bot-post.mts post --bot <label> --text <t> | delete --bot <label> --uri <at-uri> | profile --bot <label> [--description <t>]');
    process.exit(2);
  }
  console.log(JSON.stringify(out, null, 2));
}
