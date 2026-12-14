import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import type { ObjectMetadata, PropertyDef } from '@osdk/api';
import { createClient, createPlatformClient } from '@osdk/client';
import { aggregate } from '../../src/osdk/query.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { assertGroupedItems, groupedItems } from '../foundry/grouped-items.mts';
import { deleteProbe } from './load.mts';

test('OSDK limits each exact grouping, separates range and fixed-width shapes and counts empty sets', async t => {
  const model = deleteProbe();
  model.objectTypes.ProbeItem.properties.units = { dataType: { type: 'long' } };
  const token = randomBytes(32).toString('hex');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({ ProbeItem: groupedItems });
  await assertGroupedItems(createPlatformClient(server.url, async () => token), model.rid);
  const client = createClient(server.url, model.rid, async () => token);
  const definition: {
    type: 'object'; apiName: 'ProbeItem';
    __DefinitionMetadata?: Omit<ObjectMetadata, 'properties'> & {
      properties: Record<'itemId' | 'parentId' | 'label', PropertyDef<'string'>> & { weight: PropertyDef<'integer'>; units: PropertyDef<'long'> };
    };
  } = { type: 'object', apiName: 'ProbeItem' };
  const items = client(definition);
  const $select = { $count: 'unordered', 'weight:sum': 'unordered' } as const;
  const metrics = await items.aggregate({
    $select: { 'units:sum': 'unordered', 'units:avg': 'unordered', 'units:exactDistinct': 'unordered' },
  });
  assert.deepEqual(metrics.units, { sum: '63', avg: '10.5', exactDistinct: 6 });
  const page = await items.withProperties({
    difference: base => base.selectProperty('units').subtract(base.selectProperty('units')),
    doubled: base => base.selectProperty('units').add(base.selectProperty('units')),
  }).fetchPage();
  assert.equal(page.data.length, 6);
  for (const row of page.data) {
    assert.equal(row.difference, '0');
    assert.ok(typeof row.units === 'string');
    assert.equal(row.doubled, String(BigInt(row.units) * 2n));
  }
  const negatives = items.withProperties({ negated: base => base.selectProperty('units').negate() })
    .where({ negated: { $lt: 0 } });
  const ordered = [];
  let $nextPageToken: string | undefined;
  do {
    const result = await negatives.fetchPage({ $orderBy: { negated: 'asc' }, $pageSize: 2, $nextPageToken });
    ordered.push(...result.data.map(row => row.negated));
    $nextPageToken = result.nextPageToken;
  } while ($nextPageToken);
  assert.deepEqual(ordered, ['-9007199254740993', '-30', '-20', '-10', '-2']);
  const groups = await items.aggregate({ $select, $groupBy: { parentId: 'exact', label: { $exactWithLimit: 2 } } });
  assert.equal(groups.length, 4);
  const capped = await items.aggregate({ $select, $groupBy: { parentId: 'exact', label: { $exact: { $limit: 1 } } } });
  assert.deepEqual(capped.map(row => row.$group.parentId), ['A', 'B']);
  const fixed = await items.aggregate({ $select, $groupBy: { weight: { $fixedWidth: 2 } } });
  assert.deepEqual(fixed.map(row => row.$group.weight), [-2, 0, 2, 4]);
  const ranges = await items.aggregate({ $select, $groupBy: { weight: { $ranges: [[-2, 0], [0, 2], [2, 6]] } } });
  assert.deepEqual(ranges.map(row => row.$group.weight), [
    { startValue: -2, endValue: 0 }, { startValue: 0, endValue: 2 }, { startValue: 2, endValue: 6 },
  ]);
  const empty = items.where({ label: 'missing' });
  assert.deepEqual(await empty.aggregate({
    $select: { ...$select, 'label:exactDistinct': 'unordered', 'label:approximateDistinct': 'unordered' },
  }), { $count: 0, weight: { sum: undefined }, label: { exactDistinct: 0, approximateDistinct: 0 } });
  assert.deepEqual(await empty.aggregate({ $select, $groupBy: { parentId: 'exact' } }), []);
});

test('Object Set limits count excluded rows once and respect decimal bucket boundaries', () => {
  const model = deleteProbe();
  model.objectTypes.ProbeItem.properties.weight.dataType = { type: 'double' };
  const run = (values: number[], grouping: object) => aggregate({
    hits: values.map((weight, i) => ({ type: 'ProbeItem', row: { itemId: String(i), weight } })),
    types: new Set(['ProbeItem']),
  }, model, { aggregation: [{ type: 'count' }], groupBy: [{ field: 'weight', ...grouping }] });
  const fractions = run([0.3, 0.31, -0.3, -0.31], { type: 'fixedWidth', fixedWidth: 0.1 });
  assert.deepEqual(fractions.data.map((row: { group: { weight: number }; metrics: { value: number }[] }) =>
    [row.group.weight, row.metrics[0].value]),
    [[-0.3, 1], [-0.4, 1], [0.3, 2]]);
  const limit = run(Array.from({ length: 10_001 }, (_, i) => i), { type: 'exact' });
  assert.equal(limit.data.length, 10_000);
  assert.equal(limit.excludedItems, 1);
  assert.equal(limit.accuracy, 'APPROXIMATE');
  const zero = run([1, 2, 3], { type: 'exact', maxGroupCount: 0 });
  assert.deepEqual(zero, { accuracy: 'APPROXIMATE', excludedItems: 3, data: [] });
});
