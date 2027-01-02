#!/usr/bin/env node
// Watchlist alert probe over the published epoch5 email index (AWAI-4533 Track A).
//
//   node scripts/leak-watchlist-probe.mts [--json] [--out FILE]
//     [--index-file FILE] [--pack-cid CID] [--expected-sha256 HEX]
//     [--watchlist-file FILE] [--init-from-git-identity]
//
// Default path: stream the hash-only email index from B2
// (ipld/epoch5-email-index/<packCid>.json), verify its sha256 against the
// published digest (fail closed on mismatch), then match the watchlist by
// sha256(email)[:16] for exact hits and by hashed domain for domain hits.
// The 1.84GB index is never materialized as a string or parsed graph.
//
// Watchlist source, in order:
//   --watchlist-file FILE      (tests / offline; never logged)
//   LEAK_WATCHLIST_FILE / LEAK_WATCHLIST env
//   macOS login keychain generic password `yataverse-leak-watchlist`
//   --init-from-git-identity   seed the keychain entry from
//                              `git config user.email` (value never printed)
//
// Reports carry counts, emailHash16 / domainHash16 references, and
// member/archive locators only. No raw address or domain is ever printed,
// logged, or written. Safe to run unattended (Orca automation):
// exit 0 = verified probe completed, exit 1 = fail-closed error.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import {
  EPOCH5_EMAIL_INDEX_KEY,
  EPOCH5_EMAIL_INDEX_SHA256,
  EPOCH5_PACK_CID,
  WATCHLIST_KEYCHAIN_SERVICE,
  parseWatchlistText,
  probeIndexStream,
  watchlistRefs,
  type WatchlistProbeReport,
} from '../src/leak-watchlist-probe.mts';
import { loadB2GatewayOpts } from '../src/torrent-peer-sync.mts';
import { signV4, regionFromEndpoint, sha256Hex } from '../src/sigv4.mts';

const strFlag = (argv: string[], key: string): string | undefined => {
  const i = argv.indexOf(`--${key}`);
  if (i < 0) return undefined;
  const eq = argv[i]!.indexOf('=');
  if (eq >= 0) return argv[i]!.slice(eq + 1);
  return argv[i + 1]?.startsWith('--') ? undefined : argv[i + 1];
};
const hasFlag = (argv: string[], key: string): boolean => argv.includes(`--${key}`);

const keychainAccount = (): string =>
  process.env.YATAVERSE_KEYCHAIN_ACCOUNT || process.env.USER || os.userInfo().username;

function keychainRead(service: string, account: string): string | null {
  try {
    const out = execFileSync('security', ['find-generic-password', '-s', service, '-a', account, '-w'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 30_000,
    });
    return out.trim() || null;
  } catch {
    return null;
  }
}

function keychainWrite(service: string, account: string, value: string): boolean {
  try {
    execFileSync('security', ['add-generic-password', '-s', service, '-a', account, '-j', 'AWAI-4533 leak watchlist (hash-probed locally only)', '-w', value], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 30_000,
    });
    return keychainRead(service, account) === value;
  } catch {
    return false;
  }
}

function gitIdentityEmail(): string | null {
  try {
    const out = execFileSync('git', ['config', 'user.email'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15_000 });
    const email = out.trim().toLowerCase();
    return email.includes('@') ? email : null;
  } catch {
    return null;
  }
}

function loadWatchlistForProbe(argv: string[]): { emails: string[]; source: string } {
  const file = strFlag(argv, 'watchlist-file') ?? process.env.LEAK_WATCHLIST_FILE;
  if (file && fs.existsSync(path.resolve(file))) {
    return { emails: parseWatchlistText(fs.readFileSync(path.resolve(file), 'utf8')), source: 'file' };
  }
  if (process.env.LEAK_WATCHLIST) {
    return { emails: parseWatchlistText(process.env.LEAK_WATCHLIST), source: 'env' };
  }
  if (process.platform === 'darwin') {
    const account = keychainAccount();
    const secret = keychainRead(WATCHLIST_KEYCHAIN_SERVICE, account);
    if (secret) return { emails: parseWatchlistText(secret), source: `keychain:${WATCHLIST_KEYCHAIN_SERVICE}/${account}` };
    if (hasFlag(argv, 'init-from-git-identity')) {
      const email = gitIdentityEmail();
      if (!email) throw new Error('leak-watchlist-init-git-identity-unavailable');
      if (!keychainWrite(WATCHLIST_KEYCHAIN_SERVICE, account, email)) {
        throw new Error('leak-watchlist-keychain-write-failed');
      }
      return { emails: [email], source: `keychain:${WATCHLIST_KEYCHAIN_SERVICE}/${account}:seeded-from-git-identity` };
    }
  }
  throw new Error('leak-watchlist-unavailable: no watchlist file/env/keychain entry (see --init-from-git-identity)');
}

async function* fetchB2IndexStream(key: string): AsyncIterable<Uint8Array> {
  const opts = loadB2GatewayOpts();
  const endpoint = opts.endpoint ?? 'https://s3.us-west-004.backblazeb2.com';
  const region = opts.region ?? regionFromEndpoint(endpoint) ?? undefined;
  if (!opts.keyId || !opts.secret || !region) throw new Error('b2-credentials-incomplete');
  const base = endpoint.endsWith('/') ? endpoint.slice(0, -1) : endpoint;
  const url = `${base}/${opts.bucket ?? 'yataverse-blocks'}/${opts.prefix ?? 'ipld/'}${key}`;
  const headers = signV4({ method: 'GET', url, headers: {}, payloadHash: sha256Hex(new Uint8Array(0)), keyId: opts.keyId, secret: opts.secret, region });
  const got = await fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(1_800_000), redirect: 'manual' });
  if (!got.ok) throw new Error(`b2-email-index-get-failed:${got.status}`);
  if (!got.body) throw new Error('b2-email-index-get-empty-body');
  const reader = got.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) yield value;
  }
}

async function* fileStream(filePath: string): AsyncIterable<Uint8Array> {
  for await (const part of fs.createReadStream(path.resolve(filePath), { highWaterMark: 4 * 1024 * 1024 })) {
    yield part as Buffer;
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const startedAt = Date.now();
  const { emails, source } = loadWatchlistForProbe(argv);
  if (!emails.length) throw new Error('leak-watchlist-empty');
  const refs = watchlistRefs(emails);
  const packCid = strFlag(argv, 'pack-cid') ?? EPOCH5_PACK_CID;
  const indexKey = strFlag(argv, 'b2-key') ?? (packCid === EPOCH5_PACK_CID ? EPOCH5_EMAIL_INDEX_KEY : `epoch5-email-index/${packCid}.json`);
  const expectedSha256 = (strFlag(argv, 'expected-sha256') ?? EPOCH5_EMAIL_INDEX_SHA256).toLowerCase();
  const indexFile = strFlag(argv, 'index-file');
  const stream = indexFile ? fileStream(indexFile) : fetchB2IndexStream(indexKey);
  const scanned = await probeIndexStream(stream, refs, {
    watchlistSource: source,
    probed: refs.byHash.size,
    startedAt,
  });
  const verified = scanned.indexSha256 === expectedSha256;
  const report: WatchlistProbeReport = { ...scanned, indexSha256Verified: verified };
  const outText = JSON.stringify({ ok: verified, ...report }, null, 2) + '\n';
  const outFile = strFlag(argv, 'out');
  if (outFile) {
    fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.resolve(outFile), outText, { mode: 0o600 });
  }
  process.stdout.write(outText);
  if (!verified) {
    process.stderr.write(`leak-watchlist-probe-sha256-mismatch: expected=${expectedSha256} actual=${scanned.indexSha256}\n`);
    process.exitCode = 1;
  }
}

main().catch((e) => {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = 1;
});
