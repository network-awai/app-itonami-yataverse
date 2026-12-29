import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildEmailLookupIndex,
  domainOfEmail,
  emailHash16,
  emailHitsToFacts,
  extractEmails,
  loadWatchlist,
  normalizeDomain,
  probeWatchlistIndex,
  queryDomainLookup,
  queryEmailLookup,
} from '../src/leak-email-lookup.mts';

const sha256hex = (s: string) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

test('email hash matches the leak-monitor sha16 convention', () => {
  assert.equal(emailHash16('Owner@Example.com'), sha256hex('owner@example.com').slice(0, 16));
  assert.equal(emailHash16('  owner@example.com  '), emailHash16('owner@example.com'));
});

test('domain normalization strips case and trailing dot', () => {
  assert.equal(normalizeDomain('Example.COM.'), 'example.com');
  assert.equal(domainOfEmail('user@Sub.Example.com'), 'sub.example.com');
  assert.equal(domainOfEmail('not-an-email'), null);
});

test('extractEmails is deterministic, bounded, and deduped', () => {
  const text = 'a@example.com and A@example.com plus b@example.net, not-an-email@, x@y.zz';
  const out = extractEmails(text);
  assert.deepEqual(out, ['a@example.com', 'b@example.net', 'x@y.zz']);
  const many = Array.from({ length: 600 }, (_, i) => `u${i}@example.com`).join(' ');
  assert.equal(extractEmails(many, 500).length, 500);
});

test('exact-email pointLookup hits only the queried address', () => {
  const index = buildEmailLookupIndex([
    { memberPath: 'a.tar.gz::combo1.txt', archiveId: 'a.tar.gz', memberSha256: 'aa', text: 'alice@example.com:pw1 bob@example.net:pw2', byteSize: 40 },
    { memberPath: 'b.tar.gz::dump.txt', archiveId: 'b.tar.gz', memberSha256: 'bb', text: 'alice@example.com unrelated', byteSize: 25 },
  ]);
  const hit = queryEmailLookup(index, 'ALICE@example.com');
  assert.equal(hit.hitCount, 2);
  assert.deepEqual(hit.archiveIds, ['a.tar.gz', 'b.tar.gz']);
  assert.equal(hit.memberPaths.length, 2);
  const miss = queryEmailLookup(index, 'nobody@example.com');
  assert.equal(miss.hitCount, 0);
  assert.deepEqual(miss.memberPaths, []);
  // Bob is untouched by the alice query.
  const bob = queryEmailLookup(index, 'bob@example.net');
  assert.equal(bob.hitCount, 1);
  assert.deepEqual(bob.archiveIds, ['a.tar.gz']);
});

test('domain pointLookup aggregates across members and archives', () => {
  const index = buildEmailLookupIndex([
    { memberPath: 'a::m1', archiveId: 'a', memberSha256: 'aa', text: 'u1@example.com u2@example.com', byteSize: 10 },
    { memberPath: 'b::m2', archiveId: 'b', memberSha256: 'bb', text: 'u3@example.com', byteSize: 10 },
  ]);
  const hit = queryDomainLookup(index, 'EXAMPLE.com.');
  assert.equal(hit.hitCount, 3);
  assert.deepEqual(hit.archiveIds, ['a', 'b']);
  assert.equal(queryDomainLookup(index, 'other.example').hitCount, 0);
});

test('index JSON carries hashes and locators, never raw addresses', () => {
  const raw = 'secret-local-part-xyz@example.com';
  const index = buildEmailLookupIndex([
    { memberPath: 'a::m', archiveId: 'a', memberSha256: 'aa', text: `${raw}:hunter2`, byteSize: 30 },
  ]);
  const serialized = JSON.stringify(index);
  assert.ok(!serialized.includes('secret-local-part-xyz'), 'raw local part must not appear in the index');
  assert.ok(serialized.includes(emailHash16(raw)), 'hash must be present for lookup');
  // Facts likewise carry no raw address.
  const report = probeWatchlistIndex(index, [raw], 'file');
  const facts = emailHitsToFacts(report);
  assert.ok(!JSON.stringify(facts).includes('secret-local-part-xyz'));
  assert.equal(facts[0]!.emailHash16, emailHash16(raw));
});

test('watchlist loads from a private file, never hardcoded', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'watchlist-'));
  const file = path.join(dir, 'watchlist.txt');
  fs.writeFileSync(file, '# private\nOwner@Example.com\n\nfriend@example.net # comment\n', { mode: 0o600 });
  const got = loadWatchlist({ file, env: {} });
  assert.deepEqual(got.emails, ['owner@example.com', 'friend@example.net']);
  assert.equal(got.source, 'file');
  const fromEnv = loadWatchlist({ file: path.join(dir, 'missing.txt'), env: { LEAK_WATCHLIST: 'a@example.com, a@example.com' } });
  assert.deepEqual(fromEnv.emails, ['a@example.com']);
  assert.equal(fromEnv.source, 'env');
  assert.deepEqual(loadWatchlist({ file: path.join(dir, 'missing.txt'), env: {} }).emails, []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('watchlist probe reports counts and locators only', () => {
  const index = buildEmailLookupIndex([
    { memberPath: 'c1::combo.txt', archiveId: 'c1.tar.gz', memberSha256: 'cc', text: 'watched@example.com:x', byteSize: 20 },
  ]);
  const report = probeWatchlistIndex(index, ['watched@example.com', 'clean@example.org'], 'env');
  assert.equal(report.probed, 2);
  assert.equal(report.withHits, 1);
  assert.equal(report.totalHits, 1);
  assert.deepEqual(report.hits[0]!.archiveIds, ['c1.tar.gz']);
});
