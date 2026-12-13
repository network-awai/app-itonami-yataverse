import assert from 'node:assert/strict';
import test from 'node:test';
import { aggregate, evaluateObjectSet, validateFilterFields } from '../../src/osdk/query.mts';
import { longExpression } from '../../src/osdk/long-calculations.mts';
import { OntologyStore } from '../../src/osdk/store.mts';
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

test('long predicates validate the whole condition before PK lookup, including misses', () => {
  const schema = deleteProbe();
  const item = schema.objectTypes[type];
  item.properties.itemId.dataType = { type: 'long' };
  item.properties.weight.dataType = { type: 'long' };
  const store = new OntologyStore(schema);
  store.replaceAll({ ProbeItem: [{ itemId: bigger, weight: smaller, label: 'one', parentId: 'a' }] });
  let scans = 0;
  const all = store.all.bind(store);
  store.all = name => { scans++; return all(name); };
  const load = (where: object) => evaluateObjectSet({
    type: 'filter', objectSet: { type: 'base', objectType: type }, where,
  }, { store, temporary: new Map() }).hits;
  const eq = (value: string | number) => ({ type: 'eq', field: 'itemId', value });
  const invalid = { status: 400, errorCode: 'INVALID_ARGUMENT', errorName: 'InvalidPropertyFilterValue' };
  assert.equal(load(eq(bigger)).length, 1);
  assert.equal(load(eq(smaller)).length, 0);
  for (const value of [2 ** 53, -(2 ** 53), '9223372036854775808', '-9223372036854775809', '1e10', 'abc']) {
    assert.throws(() => load(eq(value)), invalid);
    assert.throws(() => load({ type: 'and', value: [eq(0), { type: 'gt', field: 'weight', value }] }), invalid);
  }
  assert.equal(scans, 0);
  assert.throws(() => load({ type: 'or', value: [eq(bigger), eq(2 ** 53)] }), invalid);
  assert.throws(() => load({ type: 'not', value: eq(2 ** 53) }), invalid);
  assert.throws(() => load({ type: 'in', field: 'weight', value: [smaller, 2 ** 53] }), invalid);
  assert.equal(load({ type: 'in', field: 'weight', value: [] }).length, 1);
  assert.equal(load({ type: 'gt', field: 'weight', value: 99.5 }).length, 1);
  store.replaceAll({ ProbeItem: [] });
  assert.throws(() => load({ type: 'lte', field: 'weight', value: 2 ** 53 }), invalid);
});

test('collection and struct filters validate long operands against the element type', () => {
  const item = deleteProbe().objectTypes[type];
  const long = { type: 'long' };
  item.properties.ids = { dataType: { type: 'array', subType: long } };
  item.properties.address = { dataType: { type: 'struct', structFieldTypes: [{ apiName: 'code', rid: 'code', typeClasses: [], dataType: long }] } };
  for (const clause of [
    { type: 'contains', field: 'ids' }, { type: 'eq', field: 'ids' },
    { type: 'gte', propertyIdentifier: { type: 'structField', propertyApiName: 'address', structFieldApiName: 'code' } },
  ]) {
    validateFilterFields({ ...clause, value: max }, item);
    assert.throws(() => validateFilterFields({ ...clause, value: 2 ** 53 }, item),
      { errorName: 'InvalidPropertyFilterValue' });
  }
  validateFilterFields({ type: 'eq', field: 'label', value: '99999999999999999999' }, item);
  item.properties.weight.dataType = { type: 'double' };
  validateFilterFields({ type: 'gt', field: 'weight', value: 2 ** 53 }, item);
});

test('long range bounds are checked even for empty input and unreachable buckets', () => {
  const ranges = (values: unknown[], startValue: unknown) => run(values, [{ type: 'count' }],
    [{ type: 'ranges', field: 'weight', ranges: [{ endValue: 0 }, { startValue }] }]);
  for (const values of [[], [-1], [bigger]]) {
    assert.throws(() => ranges(values, 2 ** 53), { errorName: 'InvalidPropertyFilterValue' });
  }
  assert.equal(ranges([smaller, bigger], bigger).data[0].metrics[0].value, 1);
  assert.equal(ranges([smaller, bigger], 99.5).data[0].metrics[0].value, 2);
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
