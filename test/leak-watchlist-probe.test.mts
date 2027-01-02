import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildEmailLookupIndex } from '../src/leak-email-lookup.mts';
import {
  domainHash16,
  parseWatchlistText,
  probeIndexStream,
  scanIndexText,
  watchlistRefs,
} from '../src/leak-watchlist-probe.mts';

const sha256hex = (s: string) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

// Synthetic fixtures only: example-domain addresses, never a real address.
const HIT = 'watched.person@example.com';
const BYSTANDER = 'bystander@example.com';
const ANOTHER_DOMAIN = 'other@sample.test';

function fixtureIndexBytes(): Buffer {
  const index = buildEmailLookupIndex([
    { memberPath: 'a.tar.gz::combo1.txt', archiveId: 'a.tar.gz', memberSha256: 'aa', text: `${HIT}:pw1 ${BYSTANDER}:pw2`, byteSize: 40 },
    { memberPath: 'b.tar.gz::dump.txt', archiveId: 'b.tar.gz', memberSha256: 'bb', text: `${HIT} unrelated ${ANOTHER_DOMAIN}`, byteSize: 25 },
    { memberPath: 'c.tar.gz::notes.txt', archiveId: 'c.tar.gz', memberSha256: 'cc', text: 'no addresses here', byteSize: 10 },
  ]);
  return Buffer.from(JSON.stringify(index) + '\n', 'utf8');
}

async function* chunksOf(bytes: Uint8Array, size: number): AsyncIterable<Uint8Array> {
  for (let off = 0; off < bytes.length; off += size) yield bytes.subarray(off, off + size);
}

test('probe finds exact hits by hash with locators, misses clean addresses', async () => {
  const bytes = fixtureIndexBytes();
  const refs = watchlistRefs([HIT, 'clean.absent@example.com']);
  const report = await probeIndexStream(chunksOf(bytes, 64), refs, { watchlistSource: 'test', probed: refs.byHash.size });
  assert.equal(report.indexSha256, sha256hex(bytes.toString('utf8')));
  assert.equal(report.indexEntries, 4);
  assert.equal(report.exactWithHits, 1);
  assert.equal(report.exactTotalHits, 2);
  assert.deepEqual(report.exactHits[0]!.archiveIds, ['a.tar.gz', 'b.tar.gz']);
  assert.equal(report.exactHits[0]!.emailHash16, sha256hex(HIT).slice(0, 16));
});

test('probe reports domain hits by domain hash only, never the raw domain', async () => {
  const bytes = fixtureIndexBytes();
  const refs = watchlistRefs(['someone@sample.test']);
  const report = await probeIndexStream(chunksOf(bytes, 128), refs, { watchlistSource: 'test', probed: 1 });
  assert.equal(report.exactWithHits, 0);
  assert.equal(report.domainWithHits, 1);
  assert.equal(report.domainTotalHits, 1);
  assert.equal(report.domainHits[0]!.domainHash16, domainHash16('sample.test'));
  const serialized = JSON.stringify(report);
  assert.ok(!serialized.includes('sample.test'), 'raw domain must not appear in the report');
  assert.ok(!serialized.includes('someone@'), 'raw local part must not appear in the report');
});

test('self-hash: an address hashes to its own index entry', async () => {
  const bytes = fixtureIndexBytes();
  const refs = watchlistRefs([BYSTANDER.toUpperCase()]);
  const report = await probeIndexStream(chunksOf(bytes, 33), refs, { watchlistSource: 'test', probed: 1 });
  assert.equal(report.exactWithHits, 1);
  assert.equal(report.exactTotalHits, 1);
  assert.deepEqual(report.exactHits[0]!.archiveIds, ['a.tar.gz']);
});

test('streaming scan is chunk-boundary safe and sha256 covers every byte', async () => {
  const bytes = fixtureIndexBytes();
  for (const size of [1, 7, 64, 4096]) {
    const refs = watchlistRefs([HIT]);
    const report = await probeIndexStream(chunksOf(bytes, size), refs, { watchlistSource: 'test', probed: 1 });
    assert.equal(report.indexEntries, 4, `chunk size ${size}`);
    assert.equal(report.indexSha256, sha256hex(bytes.toString('utf8')), `chunk size ${size}`);
    assert.equal(report.exactTotalHits, 2, `chunk size ${size}`);
  }
});

test('truncated index stream fails closed instead of reporting partial hits', async () => {
  const bytes = fixtureIndexBytes();
  const cut = bytes.subarray(0, Math.floor(bytes.length / 2));
  const refs = watchlistRefs([HIT]);
  await assert.rejects(
    probeIndexStream(chunksOf(cut, 128), refs, { watchlistSource: 'test', probed: 1 }),
    /truncated-entry/,
  );
});

test('watchlist text parsing handles lines, commas, comments, and case', () => {
  const parsed = parseWatchlistText('# private\nWatched@Example.com\nx@sample.test, y@sample.test # note\n\n');
  assert.deepEqual(parsed.sort(), ['watched@example.com', 'x@sample.test', 'y@sample.test']);
});

test('scanIndexText retains only the incomplete trailing entry', () => {
  const bytes = fixtureIndexBytes().toString('utf8');
  const seen: string[] = [];
  const tail = scanIndexText(bytes.slice(0, 40), (e) => seen.push(e.emailHash16));
  assert.ok(tail.length <= 120);
  assert.equal(seen.length, 0);
  const tail2 = scanIndexText(bytes, (e) => seen.push(e.emailHash16));
  assert.equal(seen.length, 4);
  assert.ok(tail2.trim() === ']' || tail2.trim() === '');
});
