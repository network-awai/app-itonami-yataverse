import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRecord, classify, storageCostUsdPerMonth, summarize, type B2Version } from '../scripts/usage/s0-core.mts';

const P = 'ipld/';
const v = (fileName: string, action: string, contentLength: number, uploadTimestamp: number): B2Version =>
  ({ fileName, fileId: `${fileName}@${uploadTimestamp}`, action, contentLength, uploadTimestamp });

test('classify follows the store layout in worker/src/index.mts', () => {
  assert.equal(classify('ipld/bafkreia22ttd3ou2ty7izuszpjviv2zgduzklg7zbsu74l7dquvfqvhayu', P), 'blocks');
  assert.equal(classify('ipld/drive-packs/ab12', P), 'drive-packs');
  assert.equal(classify('ipld/e2ee-packs/ab12', P), 'e2ee-packs');
  assert.equal(classify('ipld/receipts/by-request/00ff', P), 'receipts');
  assert.equal(classify('ipld/zz-key-check/bafk', P), 'other');
  assert.equal(classify('elsewhere/bafk', P), 'other');
  assert.equal(classify('ipld/', P), 'other');
});

test('summarize separates what readers see from what B2 stores', () => {
  const s = summarize([
    v('ipld/a', 'upload', 100, 1),
    v('ipld/a', 'upload', 120, 2), // newer version of the same name
    v('ipld/b', 'upload', 50, 1),
    v('ipld/b', 'hide', 0, 3), // hidden: not current, still stored
    v('ipld/drive-packs/p', 'upload', 1000, 1),
    v('ipld/big', 'start', 0, 1), // unfinished large file
    v('ipld/x/', 'folder', 0, 0),
  ], P);
  assert.deepEqual(s.current.total, { files: 2, bytes: 1120 });
  assert.deepEqual(s.current.byClass.blocks, { files: 1, bytes: 120 });
  assert.deepEqual(s.stored.total, { files: 4, bytes: 1270 });
  assert.deepEqual(s.stored.byClass.blocks, { files: 3, bytes: 270 });
  assert.deepEqual(s.stored.byClass['drive-packs'], { files: 1, bytes: 1000 });
  assert.equal(s.hideMarkers, 1);
  assert.equal(s.unfinishedLargeFiles, 1);
});

test('summarize does not depend on listing order', () => {
  const a = summarize([v('ipld/a', 'upload', 120, 2), v('ipld/a', 'upload', 100, 1)], P);
  const b = summarize([v('ipld/a', 'upload', 100, 1), v('ipld/a', 'upload', 120, 2)], P);
  assert.deepEqual(a, b);
  assert.deepEqual(a.current.total, { files: 1, bytes: 120 });
});

test('storage cost uses the recorded rate and rejects bad input', () => {
  assert.equal(storageCostUsdPerMonth(0), 0);
  assert.equal(storageCostUsdPerMonth(1e12), 6.95);
  assert.equal(storageCostUsdPerMonth(5e11), 3.48); // 3.475 rounds half up to cents
  assert.throws(() => storageCostUsdPerMonth(-1), RangeError);
  assert.throws(() => storageCostUsdPerMonth(Number.NaN), RangeError);
});

test('the record writes unmeasured values as unknown with a reason, never 0', () => {
  const r = buildRecord({
    at: '2026-12-05T00:00:00.000Z', bucket: 'yataverse-blocks', prefix: P, keyName: 'k', listCalls: 1,
    summary: summarize([v('ipld/drive-packs/p', 'upload', 10, 1), v('ipld/e2ee-packs/q', 'upload', 5, 1)], P),
  });
  for (const u of [r.perAccount, r.quotaRatio, r.transfer, r.cost.transferUsdPerMonth]) {
    assert.equal(u.value, 'unknown');
    assert.ok(u.reason.length > 10);
  }
  assert.deepEqual(r.storage.awaiDrive, { files: 2, bytes: 15 });
  assert.equal(r.issue, 'AWAI-3997');
});
