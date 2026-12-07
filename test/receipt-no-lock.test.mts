// Receipts and other personal data are never written under Object Lock (item 864,
// docs/receipt-retention-erasure.md §3(d)): a compliance lock cannot be removed or shortened, so a
// locked receipt could not be erased on an APPI art. 35 request. Only the block of a lease its
// issuer asked for is locked (writeLeasedBlock -> putLocked).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../worker/src/index.mts', import.meta.url), 'utf8');

test('only putLocked sends Object Lock headers, and only writeLeasedBlock calls it', () => {
  const sends = [...src.matchAll(/'x-amz-object-lock-mode'\s*:/g)];
  assert.equal(sends.length, 1, 'exactly one request sets a lock mode');
  const putLocked = src.indexOf('putLocked: (');
  assert.ok(putLocked > 0 && sends[0].index > putLocked && sends[0].index - putLocked < 400, 'the lock header belongs to putLocked');
  assert.ok(!/x-amz-object-lock-legal-hold/.test(src), 'no legal hold is set');
  const callers = src.split('\n').filter((l) => /\.putLocked\(/.test(l));
  assert.equal(callers.length, 1);
  const fn = src.lastIndexOf('async function ', src.indexOf('.putLocked('));
  assert.match(src.slice(fn, fn + 60), /async function writeLeasedBlock\(/);
});

test('receipt records are written with the ordinary key and no lock header', () => {
  for (const name of ['putReceipt', 'putArchiveReceipt']) {
    const at = src.indexOf(`${name}: (`);
    assert.ok(at > 0, name);
    const def = src.slice(at, src.indexOf('}),', at) + 3);
    assert.match(def, /=> call\('PUT'/, `${name} uses the ordinary key`);
    assert.doesNotMatch(def, /lockCall|object-lock/i, `${name} sets no lock`);
  }
});
