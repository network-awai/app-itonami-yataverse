import assert from 'node:assert/strict';
import test from 'node:test';
import { parseImportRows } from '../../src/osdk/import-rows.mts';

test('osdk:import reads a { Type: [rows] } document', () => {
  assert.deepEqual(parseImportRows(JSON.stringify({ A: [{ id: 'a1' }], B: [{ id: 'b1' }, { id: 'b2' }] })), [
    { objectType: 'A', row: { id: 'a1' } },
    { objectType: 'B', row: { id: 'b1' } },
    { objectType: 'B', row: { id: 'b2' } },
  ]);
});

test('osdk:import reads { objectType, row } and { objectType, properties } lines alike', () => {
  const text = [
    JSON.stringify({ objectType: 'A', row: { id: 'a1' } }),
    '',
    JSON.stringify({ objectType: 'A', properties: { id: 'a2', n: 2 } }),
    '',
  ].join('\n');
  assert.deepEqual(parseImportRows(text), [
    { objectType: 'A', row: { id: 'a1' } },
    { objectType: 'A', row: { id: 'a2', n: 2 } },
  ]);
  // A single line is one JSON document with objectType, so it is a line too.
  assert.deepEqual(parseImportRows(JSON.stringify({ objectType: 'A', properties: { id: 'a3' } })), [{ objectType: 'A', row: { id: 'a3' } }]);
});

test('osdk:import rejects lines with both, neither, or a non-object row', () => {
  assert.throws(() => parseImportRows(JSON.stringify({ objectType: 'A', row: { id: 'a' }, properties: { id: 'a' } })), /line 1: give exactly one of "row" or "properties"/);
  assert.throws(() => parseImportRows(`${JSON.stringify({ objectType: 'A', row: { id: 'a' } })}\n${JSON.stringify({ objectType: 'A' })}`), /line 2: give exactly one/);
  assert.throws(() => parseImportRows(JSON.stringify({ objectType: 'A', properties: ['secret-value'] })), (error: Error) => /"properties" must be an object/.test(error.message) && !error.message.includes('secret-value'));
  assert.throws(() => parseImportRows(`${JSON.stringify({ objectType: 'A', row: { id: 'a' } })}\n${JSON.stringify({ row: { id: 'b' } })}`), /line 2: expected/);
});
