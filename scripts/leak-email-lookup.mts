#!/usr/bin/env node
// Private deterministic email/domain leak lookup (owner Mac only).
//
//   node scripts/leak-email-lookup.mts --index FILE [--watchlist FILE] [--out FILE] [--json]
//   node scripts/leak-email-lookup.mts --build-index --dir DIR --index-out FILE [--json]
//
// --index probes a hash-only index (built by leak-resume-run.mts
//   --email-index-out, or by --build-index from a local samples dir) against
//   a private watchlist file (0600, one address per line; LEAK_WATCHLIST_FILE
//   or LEAK_WATCHLIST env also work). The owner email is NEVER hardcoded and
//   NEVER printed: output carries sha16 hashes plus hit counts and
//   member/archive locators only. No network, no LLM, no B2 involved.
import fs from 'node:fs';
import path from 'node:path';
import {
  buildEmailLookupIndex,
  emailHitsToFacts,
  loadWatchlist,
  probeWatchlistIndex,
  queryDomainLookup,
  queryEmailLookup,
  type LeakCorpusMember,
} from '../src/leak-email-lookup.mts';

const strFlag = (argv: string[], key: string): string | undefined => {
  const i = argv.indexOf(`--${key}`);
  if (i < 0) return undefined;
  return argv[i + 1]?.startsWith('--') ? undefined : argv[i + 1];
};
const hasFlag = (argv: string[], key: string): boolean => argv.includes(`--${key}`);

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const asJson = hasFlag(argv, 'json');
  if (hasFlag(argv, 'build-index')) {
    const dir = strFlag(argv, 'dir');
    const indexOut = strFlag(argv, 'index-out');
    if (!dir || !indexOut) throw new Error('usage: leak-email-lookup.mts --build-index --dir DIR --index-out FILE');
    const members: LeakCorpusMember[] = [];
    const { createHash } = await import('node:crypto');
    for (const f of fs.readdirSync(path.resolve(dir)).sort()) {
      const full = path.join(path.resolve(dir), f);
      if (!fs.statSync(full).isFile()) continue;
      const bytes = fs.readFileSync(full);
      members.push({
        memberPath: f,
        archiveId: f,
        memberSha256: createHash('sha256').update(bytes).digest('hex'),
        text: new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 256 * 1024)),
        byteSize: bytes.length,
      });
    }
    const index = buildEmailLookupIndex(members);
    fs.mkdirSync(path.dirname(path.resolve(indexOut)), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.resolve(indexOut), JSON.stringify(index) + '\n', { mode: 0o600 });
    process.stdout.write(asJson ? JSON.stringify({ ok: true, members: members.length, entries: index.length }) + '\n' : `index members=${members.length} entries=${index.length}\n`);
    return;
  }
  const indexFile = strFlag(argv, 'index');
  if (!indexFile) throw new Error('usage: leak-email-lookup.mts --index FILE [--watchlist FILE] [--email ADDR] [--domain DOM] [--out FILE] [--json]');
  const index = JSON.parse(fs.readFileSync(path.resolve(indexFile), 'utf8')) as Array<{ emailHash16: string; domain: string; memberPath: string; archiveId: string; memberSha256: string; byteSize: number }>;
  const singleEmail = strFlag(argv, 'email');
  const singleDomain = strFlag(argv, 'domain');
  const outFile = strFlag(argv, 'out');
  let result: unknown;
  if (singleEmail) {
    result = { mode: 'email', ...queryEmailLookup(index, singleEmail) };
  } else if (singleDomain) {
    result = { mode: 'domain', ...queryDomainLookup(index, singleDomain) };
  } else {
    const watchlist = loadWatchlist({ file: strFlag(argv, 'watchlist') });
    const report = probeWatchlistIndex(index, watchlist.emails, watchlist.source);
    result = { mode: 'watchlist', ...report, facts: emailHitsToFacts(report) };
  }
  // Strip any echoed input address: hashes and locators only.
  const out = JSON.stringify({ ok: true, ...(result as Record<string, unknown>) }, null, 2) + '\n';
  if (outFile) {
    fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.resolve(outFile), out, { mode: 0o600 });
  }
  process.stdout.write(asJson ? out : out);
}

main().catch((e) => {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = 1;
});
