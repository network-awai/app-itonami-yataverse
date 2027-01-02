import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CidLink, encodeRawBlock, encodeUtf8 } from '../src/snapshot-v2/codec.mts';
import {
  analysisToEntity,
  countEmailIndexEntries,
  countEmailIndexEntriesInFile,
  dedupeAnalyses,
  emailHitToEntity,
} from '../scripts/leak-epoch5-seal.mts';
import type { MurakumoAnalysis } from '../src/leak-pipeline.mts';

const sourceCid = new CidLink(encodeRawBlock(encodeUtf8('test-source')).cid, ':cid/source-form');

const mkAnalysis = (path: string, prompt: string): MurakumoAnalysis => ({
  path,
  kind: 'combo-list',
  summary: 'synthetic',
  actorHints: [],
  domains: ['example.com'],
  hasEmails: true,
  hasPasswords: false,
  severity: 'high',
  promptSha256: prompt,
  model: 'qwen4-35b-a3b',
});

test('dedupeAnalyses collapses epoch4-style repeats by path+prompt', () => {
  const a = mkAnalysis('f::m1.txt', 'p'.repeat(64));
  const { unique, duplicates } = dedupeAnalyses([a, { ...a }, mkAnalysis('f::m2.txt', 'p'.repeat(64)), mkAnalysis('f::m1.txt', 'q'.repeat(64))]);
  assert.equal(unique.length, 3);
  assert.equal(duplicates, 1);
});

test('analysisToEntity keeps the epoch entity shape with txEpoch 5', () => {
  const e = analysisToEntity(mkAnalysis('a.tar.gz::m.txt', 'p'.repeat(64)), sourceCid, 7n);
  assert.equal(e.eid, 7n);
  assert.equal(e.entityClass, ':leak/MurakumoAnalysis');
  assert.equal(e.txEpoch, 5n);
  assert.equal(e.entityKey, 'combo-list');
  assert.equal(e.externalId, 'p'.repeat(64));
});

test('countEmailIndexEntries counts entries by byte scan without decoding the file', () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  assert.equal(countEmailIndexEntries(enc('[]')), 0);
  assert.equal(countEmailIndexEntries(enc('[{"emailHash16":"0123456789abcdef","domain":"example.com"}]')), 1);
  const many = enc('[{"emailHash16":"aaaaaaaaaaaaaaaa"},{"emailHash16":"bbbbbbbbbbbbbbbb"},{"emailHash16":"cccccccccccccccc"}]');
  assert.equal(countEmailIndexEntries(many), 3);
  // Agrees with a real parse on well-formed input, and tolerates a Uint8Array view.
  const view = many.subarray(5, many.length - 2);
  assert.equal(countEmailIndexEntries(view), 2);
  assert.equal(countEmailIndexEntries(enc('{"notAnEntry":true}')), 0);
});

test('countEmailIndexEntriesInFile streams and survives a needle split across chunks', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch5-index-'));
  const file = path.join(dir, 'index.json');
  const boundary = 4 * 1024 * 1024;
  const head = '[' + 'x'.repeat(boundary - 8);
  const body = '"emailHash16":"0123456789abcdef"},{"emailHash16":"aaaaaaaaaaaaaaaa"}]';
  fs.writeFileSync(file, head + body);
  assert.equal(await countEmailIndexEntriesInFile(file), 2);
  const empty = path.join(dir, 'empty.json');
  fs.writeFileSync(empty, '[]');
  assert.equal(await countEmailIndexEntriesInFile(empty), 0);
});

test('emailHitToEntity carries hashes and locators, never raw addresses', () => {
  const e = emailHitToEntity(
    { emailHash16: '477ae1a56a4b1c1a', hitCount: 2, memberPaths: ['a.tar.gz::combo.txt'], archiveIds: ['a.tar.gz'] },
    sourceCid,
    9n,
  );
  assert.equal(e.entityClass, ':leak/EmailHit');
  assert.equal(e.externalId, '477ae1a56a4b1c1a');
  for (const field of [e.name, e.relPath, String(e.externalId), String(e.entityKey)]) {
    assert.ok(!field.includes('@'), `raw address must not appear in ${field}`);
  }
});
