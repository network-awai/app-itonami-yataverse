import assert from 'node:assert/strict';
import test from 'node:test';
import { aggregate } from '../../src/osdk/query.mts';
import { longExpression } from '../../src/osdk/long-calculations.mts';
import { deleteProbe } from './load.mts';

const type = 'ProbeItem';
const model = deleteProbe();
model.objectTypes[type].properties.weight.dataType = { type: 'long' };
const min = '-9223372036854775808', max = '9223372036854775807';
const bigger = '9007199254740993', smaller = '9007199254740992';
function run(values: unknown[], aggregation: object[], groupBy: object[] = []) {
  return aggregate({
    types: new Set([type]),
    hits: values.map((weight, i) => ({ type, row: { itemId: String(i), weight } })),
  }, model, { aggregation, groupBy });
}

test('long aggregations preserve cancellation, decimal means and percentile ranks', () => {
  const metrics = ['min', 'max', 'sum', 'avg', 'exactDistinct', 'approximateDistinct', 'approximatePercentile']
    .map(type => ({ type, field: 'weight', name: type }));
  const results = (values: unknown[]) => run(values, metrics).data[0].metrics.map((m: { value: unknown }) => m.value);
  assert.deepEqual(results([min, null, max]), [min, max, '-1', '-0.5', 2, 2, min]);
  assert.deepEqual(results([bigger, 2, '-' + smaller]), ['-' + smaller, bigger, '3', '1', 3, 3, '2']);
  assert.deepEqual(results([max, max]), [max, max, '18446744073709551614', max, 1, 1, max]);
  assert.deepEqual(results([0, 1, 1]), ['0', '1', '2', '0.6666666666666666667', 2, 2, '1']);
  assert.deepEqual(results([]), [0, 0]);
  assert.throws(() => results([2 ** 53]), { errorName: 'InvalidAggregationProperty' });
});

test('long groups use numeric metric order before limiting and exact floor for negative boundaries', () => {
  const exact = { type: 'exact', field: 'weight' };
  const count = [{ type: 'count' }];
  for (const type of ['min', 'max', 'sum', 'avg']) {
    const ranked = run([2, 10, smaller, bigger, min], [{ type, field: 'weight', direction: 'DESC' }], [{ ...exact, maxGroupCount: 3 }]);
    assert.deepEqual(ranked.data.map((row: { group: { weight: string } }) => row.group.weight), [bigger, smaller, '10']);
    assert.equal(ranked.excludedItems, 2);
  }
  const merged = run([2, null], count, [{ ...exact, defaultValue: '2' }]);
  assert.equal(merged.data.length, 1);
  assert.equal(merged.data[0].metrics[0].value, 2);
  const fixed = (values: unknown[], fixedWidth: number) =>
    run(values, count, [{ type: 'fixedWidth', field: 'weight', fixedWidth }]).data.map((row: { group: { weight: string } }) => row.group.weight).sort();
  assert.deepEqual(fixed([max, min], 10), ['-9223372036854775810', '9223372036854775800']);
  assert.deepEqual(fixed([-1, 0, 1, null], 0.3), ['-1.2', '0', '0.9']);
  assert.deepEqual(fixed([bigger, '-' + bigger], 0.5), ['-' + bigger, bigger]);
});

test('derived long operations stay in range or fail explicitly', () => {
  assert.equal(longExpression('add', [min, max]), -1);
  assert.equal(longExpression('subtract', [bigger, smaller]), 1);
  assert.equal(longExpression('multiply', [bigger, -1]), '-' + bigger);
  assert.equal(longExpression('divide', ['-' + bigger, 2]), -4503599627370496);
  assert.equal(longExpression('divide', [bigger, 0]), undefined);
  assert.equal(longExpression('least', [null, bigger, smaller]), smaller);
  assert.equal(longExpression('greatest', [bigger, smaller]), bigger);
  assert.equal(longExpression('absoluteValue', ['-' + bigger]), bigger);
  assert.equal(longExpression('negate', ['-' + max]), max);
  assert.equal(longExpression('add', [bigger, null]), undefined);
  for (const [operation, input] of [['negate', [min]], ['add', [max, 1]], ['divide', [min, -1]]] as const) {
    assert.throws(() => longExpression(operation, [...input]), { errorName: 'InvalidDerivedPropertyOperand' });
  }
});
