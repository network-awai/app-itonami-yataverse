import assert from 'node:assert/strict';
import type { createPlatformClient } from '@osdk/client';
import { OntologyObjectSets, type AggregateObjectSetRequestV2 } from '@osdk/foundry.ontologies';

export const groupedItems = [
  { itemId: 'a', units: '9007199254740993', parentId: 'A', label: 'x', weight: 1 },
  { itemId: 'b', units: '2', parentId: 'A', label: 'x', weight: 2 },
  { itemId: 'c', units: '-9007199254740992', parentId: 'A', label: 'y', weight: 1 },
  { itemId: 'd', units: '10', parentId: 'B', label: 'x', weight: -1 },
  { itemId: 'e', units: '20', parentId: 'B', label: 'y', weight: 4 },
  { itemId: 'f', units: '30', parentId: 'B', label: 'y', weight: 4 },
];

export async function assertGroupedItems(platform: ReturnType<typeof createPlatformClient>, ontology: string) {
  const objectSet = { type: 'base', objectType: 'ProbeItem' } as const;
  const count = { type: 'count', name: 'n' } as const;
  const parent = { type: 'exact', field: 'parentId' } as const;
  const label = { type: 'exact', propertyIdentifier: { type: 'property', apiName: 'label' } } as const;
  const run = (groupBy: AggregateObjectSetRequestV2['groupBy'], accuracy: AggregateObjectSetRequestV2['accuracy'] = 'ALLOW_APPROXIMATE') =>
    OntologyObjectSets.aggregate(platform, ontology, { objectSet, groupBy, aggregation: [count], accuracy });

  // The projected long is stored as a mix of numbers and decimal strings.
  // Read it across page boundaries without selecting the original column.
  for (const direction of ['asc', 'desc'] as const) {
    const body = {
      objectSet: { type: 'withProperties', objectSet,
        derivedProperties: { projected: { type: 'property', apiName: 'units' } } } as const,
      select: ['projected'], selectV2: [], pageSize: 2,
      orderBy: { fields: [{ field: 'projected', direction }] },
    };
    const expected = ['-9007199254740992', '2', '10', '20', '30', '9007199254740993'];
    if (direction === 'desc') expected.reverse();
    let pageToken: string | undefined;
    for (let offset = 0; offset < expected.length; offset += 2) {
      const page = await OntologyObjectSets.load(platform, ontology, { ...body, pageToken });
      assert.deepEqual(page.data.map(row => row.projected), expected.slice(offset, offset + 2));
      pageToken = page.nextPageToken;
      assert.equal(!!pageToken, offset + 2 < expected.length);
    }
  }

  for (const value of [2 ** 53, '9223372036854775808']) {
    await assert.rejects(OntologyObjectSets.load(platform, ontology, {
      objectSet: { type: 'filter', objectSet, where: { type: 'in', field: 'units', value: ['2', value] } },
      select: ['itemId'], selectV2: [],
    }), { statusCode: 400, errorName: 'InvalidPropertyFilterValue' });
    await assert.rejects(run([{ type: 'ranges', field: 'units', ranges: [{ startValue: value, endValue: '9223372036854775807' }] }]),
      { statusCode: 400, errorName: 'InvalidPropertyFilterValue' });
  }

  const metrics = await OntologyObjectSets.aggregate(platform, ontology, {
    objectSet, groupBy: [parent], aggregation: [
      { type: 'sum', name: 'sum', field: 'units' },
      { type: 'avg', name: 'mean', field: 'units' },
      { type: 'min', name: 'min', field: 'units' },
      { type: 'max', name: 'max', field: 'units' },
    ],
  });
  assert.deepEqual(metrics.data.map(row => row.metrics.map(metric => metric.value)), [
    ['3', '1', '-9007199254740992', '9007199254740993'], ['60', '20', '10', '30'],
  ]);
  const buckets = await run([{ type: 'fixedWidth', field: 'units', fixedWidth: 10 }]);
  assert.deepEqual(buckets.data.map(row => row.group.units).sort(),
    ['-9007199254741000', '0', '10', '20', '30', '9007199254740990']);
  const full = await run([parent, { ...label, maxGroupCount: 2 }], 'REQUIRE_ACCURATE');
  assert.equal(full.accuracy, 'ACCURATE');
  assert.equal(full.excludedItems ?? 0, 0);
  assert.deepEqual(full.data.map(row => [row.group.parentId, row.group.label, row.metrics[0].value]),
    [['A', 'x', 2], ['A', 'y', 1], ['B', 'x', 1], ['B', 'y', 2]]);

  const firstParent = { ...parent, maxGroupCount: 1 };
  const firstLabel = { ...label, maxGroupCount: 1 };
  const outer = await run([firstParent, label]);
  assert.deepEqual(outer.data.map(row => row.group.label), ['x', 'y']);
  assert.equal(outer.excludedItems, 3);
  const inner = await run([parent, firstLabel]);
  assert.equal(inner.accuracy, 'APPROXIMATE');
  assert.deepEqual(inner.data.map(row => row.group.parentId), ['A', 'B']);
  assert.equal(inner.excludedItems, 3);
  const both = await run([firstParent, firstLabel]);
  assert.equal(both.data.length, 1);
  assert.equal(both.excludedItems, 4);
  await assert.rejects(run([firstParent, firstLabel], 'REQUIRE_ACCURATE'),
    { statusCode: 400, errorName: 'AggregationAccuracyNotSupported' });
  const ranked = await OntologyObjectSets.aggregate(platform, ontology, {
    objectSet, groupBy: [firstParent], aggregation: [{ type: 'sum', field: 'weight', direction: 'DESC', name: 'sum' }],
  });
  assert.deepEqual(ranked.data, [{ group: { parentId: 'B' }, metrics: [{ name: 'sum', value: 7 }] }]);
  assert.equal(ranked.excludedItems, 3);
  const fixed = await run([{ type: 'fixedWidth', field: 'weight', fixedWidth: 2 }]);
  assert.deepEqual(fixed.data.map(row => [row.group.weight, row.metrics[0].value]), [[-2, 1], [0, 2], [2, 1], [4, 2]]);
  for (const groupBy of [
    [{ ...label, field: 'parentId' }],
    [{ type: 'fixedWidth', field: 'weight', fixedWidth: 0 }],
    [{ ...parent, maxGroupCount: -1 }],
  ] satisfies AggregateObjectSetRequestV2['groupBy'][]) {
    await assert.rejects(run(groupBy), { statusCode: 400, errorName: 'UnsupportedAggregation' });
  }
  await assert.rejects(OntologyObjectSets.aggregate(platform, ontology, {
    objectSet, groupBy: [], aggregation: [{ type: 'sum', field: 'weight', propertyIdentifier: { type: 'primaryKeyProperty' } }],
  }), { statusCode: 400, errorName: 'UnsupportedAggregation' });
}
