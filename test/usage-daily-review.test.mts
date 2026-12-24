import test from 'node:test';
import assert from 'node:assert/strict';
import { FIRST, dayOf, keepUsd, reviewOf, writePrice, yearsPaid } from '../scripts/usage/daily-review.mts';
import { buildRecord, storageCostUsdPerMonth, summarize } from '../scripts/usage/s0-core.mts';

test('the first record: storage is known, sales and serving are unknown, so no margin is claimed', () => {
  const r = reviewOf(FIRST);
  assert.equal(r.gbDays, 1.83009889);
  assert.equal(r.storageUsd.toFixed(6), '0.000424');
  assert.equal(r.margin, 'unknown');
  assert.equal(r.verdict, 'not-decidable');
  assert.deepEqual(r.missing, ['servedBytes', 'restores', 'restoresVerified', 'externalPaidWrites', 'externalUsdc', 'internalUsdc', 'computeUsd']);
});

test('a counted 0 is 0 and gives a verdict; our own payments never count as sales', () => {
  const counted = { ...FIRST, externalUsdc: 0, internalUsdc: 5, computeUsd: 0 };
  assert.equal(reviewOf(counted).verdict, 'does-not-cover-its-cost');
  assert.equal(reviewOf({ ...counted, externalUsdc: 0.01 }).verdict, 'covers-its-cost');
  assert.equal(reviewOf({ ...counted, computeUsd: 'unknown' }).verdict, 'not-decidable');
});

test('the price of a write follows the published rule, and the same data in two copies costs twice as much', () => {
  assert.equal(writePrice(2 ** 20), 0.01);
  assert.equal(writePrice(1), 0.001);
  assert.equal(writePrice(2 ** 30), 10.24);
  assert.equal(keepUsd(1e12, 30, 1), 6.95);
  assert.equal(yearsPaid(1), 2 * yearsPaid(2));
  assert.equal(Math.round(yearsPaid(2)), 56);
});

test('it reads the record that s0.mts writes, with the same storage cost, and refuses another file', () => {
  const summary = summarize([{ fileName: 'ipld/a', fileId: '1', action: 'upload', contentLength: 5e12, uploadTimestamp: 1 }], 'ipld/');
  const record = buildRecord({ at: '2026-12-25T00:00:00Z', bucket: 'b', prefix: 'ipld/', keyName: 'k', summary, listCalls: 1 });
  const day = dayOf(record);
  assert.equal(Math.round(reviewOf(day).storageUsd * 30 * 100) / 100, storageCostUsdPerMonth(5e12));
  assert.throws(() => dayOf({ kind: 'other' }), /not an S0/);
});
