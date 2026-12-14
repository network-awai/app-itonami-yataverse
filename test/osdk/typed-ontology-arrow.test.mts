import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { createClient, createPlatformClient } from '@osdk/client';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import { executeFoundryOntologySql, parseOntologySqlRequest } from '../../src/foundry-ontology-sql.mts';
import { decodeArrowIpcStream, encodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { executeSql } from '../../src/ontology-sql.mts';
import { buildOntologySnapshot, verifyOntologySnapshot } from '../../src/ontology.mts';
import { datasetSqlTable } from '../../src/foundry-dataset-tables.mts';
import { fromMakerIr } from '../../src/osdk/model.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import {
  ASYNC_SQL_LAB_BRANCH,
  ASYNC_SQL_MEASUREMENT_ROWS,
  assertAsyncSqlClients,
  assertAsyncSqlLifecycleClients,
  assertOntologySqlClients,
  type AsyncSqlGate,
} from '../foundry/ontology-sql-clients.mts';
import { assertOntologySqlMediaNegotiation, assertOntologySqlParameterTransport } from '../foundry/ontology-sql-parameter-fixture.mts';
import { deleteProbe } from './load.mts';

test('Ontology SQL publishes declared Arrow types for rows, nulls, and empty Object Sets', async (t) => {
  const model = deleteProbe();
  Object.assign(model.objectTypes.ProbeItem.properties, {
    byteValue: { dataType: { type: 'byte' } },
    shortValue: { dataType: { type: 'short' } },
    longValue: { dataType: { type: 'long' } },
    floatValue: { dataType: { type: 'float' } },
    measurement: { dataType: { type: 'double' } },
    valid: { dataType: { type: 'boolean' } },
    effectiveDate: { dataType: { type: 'date' } },
    observedAt: { dataType: { type: 'timestamp' } },
  });
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false, ontologySqlExtensions: true });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({ ProbeItem: [
    { itemId: 'empty' },
    { itemId: 'typed', byteValue: -128, shortValue: 32767, weight: 1, longValue: Number.MAX_SAFE_INTEGER,
      floatValue: 1.25, measurement: 9, valid: false, effectiveDate: '1969-12-31',
      observedAt: '1970-01-02T03:04:05.006+01:00' },
  ] });
  const platform = createPlatformClient(server.url, async () => token);
  const run = async (query: string, extra = {}) => {
    const response = await SqlQueries.executeOntology(platform, { query, ontologyIdentifier: model.rid, ...extra }, { preview: true });
    return decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()));
  };
  const names = 'byteValue, shortValue, weight AS reading, longValue, floatValue, measurement, valid, effectiveDate, observedAt';
  const types = [ 'Int8', 'Int16', 'Int32', 'Int64', 'Float32', 'Float64', 'Bool', 'Date32', 'TimestampMicrosecond' ];
  for (const [id, expectedRows] of [
    ['missing', []],
    ['empty', [{ byteValue: null, shortValue: null, reading: null, longValue: null, floatValue: null,
      measurement: null, valid: null, effectiveDate: null, observedAt: null }]],
    ['typed', [{ byteValue: -128, shortValue: 32767, reading: 1, longValue: Number.MAX_SAFE_INTEGER, floatValue: 1.25,
      measurement: 9, valid: false, effectiveDate: '1969-12-31', observedAt: '1970-01-02T02:04:05.006Z' }]],
  ] as const) {
    const result = await run(`SELECT ${names} FROM ProbeItem WHERE itemId = '${id}'`);
    assert.deepEqual(result.schema.map(field => field.type), types);
    assert.deepEqual(result.rows, expectedRows);
  }
  const filteredProvider = {
    tableProviders: { selected: { type: 'filter', objectSet: { type: 'base', objectType: 'ProbeItem' },
      where: { type: 'eq', field: 'itemId', value: 'missing' } } },
  };
  const star = await run('SELECT a.* FROM selected AS a', filteredProvider);
  assert.equal(star.rowCount, 0);
  assert.equal(star.schema.find(field => field.name === 'measurement')?.type, 'Float64');
  assert.equal(star.schema.find(field => field.name === 'observedAt')?.type, 'TimestampMicrosecond');

  const compound = await run(`WITH projected AS (
    SELECT measurement AS v FROM selected
  )
  SELECT v FROM projected UNION ALL SELECT CAST(NULL AS DOUBLE) AS v`, filteredProvider);
  assert.deepEqual(compound.schema.map(field => [field.name, field.type]), [['v', 'Float64']]);
  assert.deepEqual(compound.rows, [{ v: null }]);

  const expressions = await run(`SELECT COUNT(*) AS n, MIN(weight) AS minimum,
    AVG(weight) AS average, SUM(weight) AS total, CAST(NULL AS FLOAT) AS measured
    FROM ProbeItem WHERE itemId = 'missing'`);
  assert.deepEqual(expressions.schema.map(field => field.type), ['Int64', 'Int32', 'Float64', 'Int64', 'Float32']);
  assert.deepEqual(expressions.rows, [{ n: 0, minimum: null, average: null, total: null, measured: null }]);
  const cast = await run('SELECT TRY_CAST(128 AS TINYINT) AS too_large, CAST(127 AS TINYINT) AS fits');
  assert.deepEqual(cast.schema.map(field => field.type), ['Int8', 'Int8']);
  assert.deepEqual(cast.rows, [{ too_large: null, fits: 127 }]);
  await assert.rejects(run('SELECT CAST(128 AS TINYINT) AS too_large'), error => error.errorName === 'OntologyQueryFailed');
});

test('Arrow IPC writes signed 64-bit and sub-millisecond values without rounding them to JS numbers', () => {
  const schema = [
    { name: 'big', type: 'Int64' },
    { name: 'at', type: 'TimestampMicrosecond' },
  ];
  const rows = [
    { big: '9223372036854775807', at: '1969-12-31T23:59:59.999999Z' },
    { big: '-9223372036854775808', at: '1970-01-01T00:00:00.000001Z' },
    { big: null, at: null },
  ];
  const result = decodeArrowIpcStream(encodeArrowIpcStream({ schema, rows, batchSize: 1 }));
  assert.deepEqual(result.rows, rows);
  assert.equal(result.schema[1].type, 'TimestampMicrosecond');
  assert.throws(() => encodeArrowIpcStream({
    schema: [{ name: 'n', type: 'Int32' }], rows: [{ n: 2 ** 31 }],
  }), { code: 'sql-arrow-value-out-of-range' });
});

test('Ontology SQL formats typed floating-point values as Spark text', async t => {
  const model = deleteProbe();
  Object.assign(model.objectTypes.ProbeItem.properties, {
    single: { dataType: { type: 'float' } },
    wide: { dataType: { type: 'double' } },
  });
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false, ontologySqlExtensions: true });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({
    ProbeItem: [{ itemId: 'typed', single: 1.2, wide: 1 }, { itemId: 'nulls' }],
  });
  const platform = createPlatformClient(server.url, async () => token);
  const run = async (query: string, extra = {}) => {
    const response = await SqlQueries.executeOntology(platform, {
      ontologyIdentifier: model.rid, query, ...extra,
    }, { preview: true });
    return decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()));
  };
  const literals = await run(`SELECT CAST(1.2F AS STRING) AS single_text, CAST(1.0D AS STRING) AS double_text,
    CAST(ABS(-1.2F) AS STRING) AS computed, CAST(-0.0D AS STRING) AS signed_zero,
    CAST(0.001D AS STRING) AS fixed_point, CAST(0.0001D AS STRING) AS small_exponent,
    CAST(1E7 AS STRING) AS large_exponent, CAST(1.4E-45F AS STRING) AS float_subnormal,
    CAST(4.9E-324D AS STRING) AS double_subnormal,
    CAST(1.0000000596046447753906250001F AS STRING) AS rounded,
    ARRAY_JOIN(ARRAY(1.0D,4.25D), ',') AS joined,
    CAST(CAST(CAST(1.2 AS FLOAT) AS DOUBLE) AS STRING) AS widened`);
  assert.deepEqual(literals.rows, [{
    single_text: '1.2', double_text: '1.0', computed: '1.2', signed_zero: '-0.0',
    fixed_point: '0.001', small_exponent: '1.0E-4', large_exponent: '1.0E7',
    float_subnormal: '1.4E-45', double_subnormal: '4.9E-324', rounded: '1.0000001', joined: '1.0,4.25',
    widened: '1.2000000476837158',
  }]);
  assert(literals.schema.every(field => field.type === 'Utf8'));

  const projections = `SELECT CAST(single AS STRING) AS single_text, TRY_CAST(wide AS STRING) AS double_text,
    ARRAY_JOIN(ARRAY(single, NULL), '/', '~') AS joined FROM ProbeItem`;
  assert.deepEqual((await run(`${projections} WHERE itemId = 'typed'`)).rows,
    [{ single_text: '1.2', double_text: '1.0', joined: '1.2/~' }]);
  assert.deepEqual((await run(`${projections} WHERE itemId = 'nulls'`)).rows,
    [{ single_text: null, double_text: null, joined: '~/~' }]);
  const empty = await run(`${projections} WHERE itemId = 'missing'`);
  assert.equal(empty.rowCount, 0);
  assert.deepEqual(empty.schema.map(field => field.type), ['Utf8', 'Utf8', 'Utf8']);

  const parameters = await run(`SELECT CAST(? AS STRING) AS single_text, CAST(? AS STRING) AS double_text,
    CAST(? AS STRING) AS integer_text, ARRAY_JOIN(?, '/') AS joined,
    CAST(CAST(? AS DOUBLE) AS STRING) AS widened`, {
    parameters: { type: 'unnamedParameterValues', values: [
      { type: 'float', value: 1.2 }, { type: 'double', value: 1 }, { type: 'integer', value: 1 },
      { type: 'list', values: [{ type: 'float', value: 1.2 }, { type: 'null' }, { type: 'float', value: 4 }] },
      { type: 'float', value: 1.2 },
    ] },
  });
  assert.deepEqual(parameters.rows, [{
    single_text: '1.2', double_text: '1.0', integer_text: '1', joined: '1.2/4.0', widened: '1.2000000476837158',
  }]);
  const declared = await run(`DECLARE @f FLOAT = 1.2F, @text STRING = CAST(1.0D AS STRING);
    SELECT CAST(@f AS STRING) AS single_text, @text AS double_text`);
  assert.deepEqual(declared.rows, [{ single_text: '1.2', double_text: '1.0' }]);
  const emptySnapshot = buildOntologySnapshot({ id: 'legacy-float-text', objectTypes: [], connectors: [], facts: [] });
  assert.deepEqual(executeSql(emptySnapshot, 'SELECT CAST(CAST(1 AS DOUBLE) AS STRING) AS legacy').rows, [{ legacy: '1' }]);
});

test('Ontology SQL supports array access, sizing, joining, and three-valued membership', async t => {
  const model = deleteProbe();
  Object.assign(model.objectTypes.ProbeItem.properties, {
    postings: { dataType: { type: 'array', subType: { type: 'long' } } },
  });
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({
    ProbeItem: [{ itemId: 'typed', postings: ['9223372036854775807'] }],
  });
  const platform = createPlatformClient(server.url, async () => token);
  const run = async (query: string, dryRun = false) => {
    const response = await SqlQueries.executeOntology(platform, {
      ontologyIdentifier: model.rid, query, dryRun,
    }, { preview: true });
    return decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()));
  };

  const result = await run(`SELECT get(array(10, NULL, 30), 0) AS first,
    get(array(10, NULL, 30), 1) AS null_element,
    get(array(10, NULL, 30), -1) AS negative,
    get(array(10, NULL, 30), 3) AS past_end,
    get(array(10), 4294967296L) AS long_index,
    get(array(10), NULL) AS null_index,
    get(CAST(NULL AS ARRAY<INT>), 0) AS null_array,
    array_size(array('a', NULL, 'b')) AS count,
    array_size(array()) AS empty_count,
    array_size(NULL) AS null_count,
    array_join(array('a', NULL, 'b'), '・') AS skipped,
    array_join(array('a', NULL, 'b'), '・', '∅') AS replaced,
    array_join(array(1, NULL, 2), ',', '-') AS numeric,
    array_join(array(), ',') AS empty,
    array_join(array('a'), ',', NULL) AS null_replacement,
    array_join(array('a'), NULL) AS null_separator,
    array_contains(array(1, NULL, 2), 2) AS found,
    array_contains(array(1, NULL), 2) AS unknown,
    array_contains(array(1, 3), 2) AS absent`);
  assert.deepEqual(result.rows, [{
    first: 10, null_element: null, negative: null, past_end: null, long_index: 10,
    null_index: null, null_array: null, count: 3, empty_count: 0, null_count: null,
    skipped: 'a・b', replaced: 'a・∅・b', numeric: '1,-,2', empty: '',
    null_replacement: null, null_separator: null, found: true, unknown: null, absent: false,
  }]);
  assert.deepEqual(result.schema.map(field => field.type), [
    ...Array(10).fill('Int32'), ...Array(6).fill('Utf8'), ...Array(3).fill('Bool'),
  ]);
  const getLong = 'SELECT get(postings, 0) AS exact FROM ProbeItem';
  assert.deepEqual((await run(getLong)).rows, [{ exact: '9223372036854775807' }]);
  const empty = await run(`${getLong} WHERE itemId = 'missing'`);
  assert.deepEqual(empty.rows, []);
  assert.deepEqual(empty.schema.map(field => field.type), ['Int64']);
  assert.equal((await run('SELECT get(array(1), 0) AS item', true)).rowCount, 0);
  for (const invalid of [
    'get(array(1))', 'get(array(1), 1.0)', 'get(array(1), 0D)',
    'get(array(1), \'0\')', 'array_size(1)', 'array_size(array(), 0)',
    'array_join(array(1), 0)', 'array_join(array(array(1)), \',\')',
    'array_join(array(1), \',\', \'x\', \'extra\')',
  ]) {
    await assert.rejects(run(`SELECT ${invalid} AS result`, true), error => error.errorName === 'QueryParseError', invalid);
  }
});

test('Ontology SQL parses Spark numeric literals with their declared Arrow types', async t => {
  const model = deleteProbe();
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  const platform = createPlatformClient(server.url, async () => token);
  const call = (query: string, options = {}) =>
    SqlQueries.executeOntology(platform, { query, ontologyIdentifier: model.rid, ...options }, { preview: true });
  const run = async (query: string, options = {}) =>
    decodeArrowIpcStream(new Uint8Array(await (await call(query, options)).arrayBuffer()));
  const result = await run(`SELECT -128y AS tiny, 32767S AS shortValue,
    -9223372036854775808l AS minimum, 9223372036854775807L AS maximum,
    1.1f AS singleValue, 1.1D AS doubleValue, 1e0 AS exponentDouble,
    .00120bD AS exactFraction, -1.20E-2BD AS negativeExponent,
    2E3BD AS positiveExponent, 1.20 AS plainDecimal, -2147483648 AS defaultInt,
    +2147483648 AS inferredLong, 9223372036854775808 AS inferredDecimal`);
  assert.deepEqual(result.schema.map(field => field.type), [
    'Int8', 'Int16', 'Int64', 'Int64', 'Float32', 'Float64', 'Float64',
    'Decimal', 'Decimal', 'Decimal', 'Decimal', 'Int32', 'Int64', 'Decimal',
  ]);
  assert.deepEqual(result.schema.filter(field => field.type === 'Decimal').map(field => [field.precision, field.scale]),
    [[5, 5], [4, 4], [4, 0], [3, 2], [19, 0]]);
  assert.deepEqual(result.rows, [{
    tiny: -128, shortValue: 32767, minimum: '-9223372036854775808', maximum: '9223372036854775807',
    singleValue: Math.fround(1.1), doubleValue: 1.1, exponentDouble: 1, exactFraction: '0.00120',
    negativeExponent: '-0.0120', positiveExponent: '2000', plainDecimal: '1.20', defaultInt: -2147483648,
    inferredLong: 2147483648, inferredDecimal: '9223372036854775808',
  }]);

  const bound = await run('SELECT 0.1 + 0.2 AS exact, ? AS bound, 1 L', {
    parameters: { type: 'unnamedParameterValues', values: [{ type: 'long', value: '9223372036854775807' }] },
  });
  assert.deepEqual(bound.rows, [{ exact: '0.3', bound: '9223372036854775807', L: 1 }]);
  assert.deepEqual(bound.schema.map(field => field.type), ['Decimal', 'Int64', 'Int32']);
  const midpoint = await run(`SELECT 1.000000059604644775390625F AS tie,
    1.0000000596046447753906250001F AS above,
    -1.0000000596046447753906250001F AS negative,
    0.999999970197677612304687499999F AS below`);
  assert.deepEqual(midpoint.rows, [{
    tie: 1, above: 1 + 2 ** -23, negative: -(1 + 2 ** -23), below: 1 - 2 ** -24,
  }]);
  const approximate = await run('SELECT (16777216F + 1F) - 16777216F AS rounded, 1D + 2D AS doubleSum');
  assert.deepEqual(approximate.schema.map(field => field.type), ['Float32', 'Float64']);
  assert.deepEqual(approximate.rows, [{ rounded: 0, doubleSum: 3 }]);
  const declared = await run(`DECLARE @amount DECIMAL(30,28) = 0.1000000000000000000000000001BD + 0.2;
    SELECT @amount AS value`);
  assert.deepEqual(declared.rows, [{ value: '0.3000000000000000000000000001' }]);
  assert.equal((await call('SELECT -9223372036854775808L, .125BD', { dryRun: true })).status, 200);
  for (const literal of ['-129Y', '32768S', '9223372036854775808L', '-9223372036854775809L',
    '1.5L', '3.5e38F', '3.4028235e38F', '1e309D', '1.79769313486231571e308D', '1e-39BD', '1e38BD']) {
    await assert.rejects(call(`SELECT ${literal} AS invalid`, { dryRun: true }), { errorName: 'QueryParseError' });
  }
});

test('Foundry long and Ontology SQL BIGINT retain signed 64-bit values through Arrow', async (t) => {
  const model = deleteProbe();
  model.objectTypes.ProbeItem.properties.longValue = { dataType: { type: 'long' } };
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false, ontologySqlExtensions: true });
  t.after(() => server.close());
  const low = '-9223372036854775808';
  const high = '9223372036854775807';
  const near = '9007199254740992';
  const next = '9007199254740993';
  server.stores.get(model.id)!.replaceAll({ ProbeItem: [
    { itemId: 'a', longValue: next },
    { itemId: 'b', longValue: near },
    { itemId: 'c', longValue: low },
    { itemId: 'd', longValue: high },
    { itemId: 'e', longValue: 9 },
    { itemId: 'f' },
  ] });
  const platform = createPlatformClient(server.url, async () => token);
  const call = (query: string, options = {}) =>
    SqlQueries.executeOntology(platform, { query, ontologyIdentifier: model.rid, ...options }, { preview: true });
  const run = async (query: string, options = {}) =>
    decodeArrowIpcStream(new Uint8Array(await (await call(query, options)).arrayBuffer()));
  const parameter = (value: string) => ({ type: 'long' as const, value });
  const positional = (values: string[]) => ({
    parameters: { type: 'unnamedParameterValues', values: values.map(parameter) },
  });

  const projected = await run('SELECT ? AS low, ? AS high, ? AS small', positional([low, high, '1']));
  assert.deepEqual(projected.schema.map(field => field.type), ['Int64', 'Int64', 'Int64']);
  assert.deepEqual(projected.rows, [{ low, high, small: 1 }]);
  const named = { parameters: { type: 'namedParameterMapping', mapping: { wanted: parameter(next) } } };
  const selected = await run('SELECT itemId, longValue FROM ProbeItem WHERE longValue = :wanted', named);
  assert.deepEqual(selected.rows, [{ itemId: 'a', longValue: next }]);
  assert.equal((await call('SELECT :wanted', { ...named, dryRun: true })).status, 200);
  for (const outside of ['9223372036854775808', '-9223372036854775809']) {
    await assert.rejects(call('SELECT ?', positional([outside])), { errorName: 'InvalidSqlQueryParameter' });
  }

  const arithmetic = await run(`SELECT ${low} AS lowest, CAST(${high} AS BIGINT) AS highest,
    CAST('${next}' AS LONG) - 1 AS difference, ${next} * -1 AS negated,
    MOD(${next}, 2) AS parity, ABS(-${next}) AS magnitude,
    TRY_CAST('9223372036854775808' AS BIGINT) AS outside, CAST(${high} AS STRING) AS text`);
  assert.deepEqual(arithmetic.schema.map(field => field.type), [
    'Int64', 'Int64', 'Int64', 'Int64', 'Int64', 'Int64', 'Int64', 'Utf8',
  ]);
  assert.deepEqual(arithmetic.rows, [{
    lowest: low, highest: high, difference: near, negated: '-' + next,
    parity: 1, magnitude: next, outside: null, text: high,
  }]);
  await assert.rejects(call(`SELECT ${high} + 1`), { errorName: 'OntologyQueryFailed' });
  await assert.rejects(call(`SELECT ABS(CAST('${low}' AS LONG))`), { errorName: 'OntologyQueryFailed' });

  const order = await run('SELECT itemId FROM ProbeItem ORDER BY longValue ASC NULLS LAST');
  assert.deepEqual(order.rows.map(row => row.itemId), ['c', 'e', 'b', 'a', 'd', 'f']);
  const grouped = await run(`SELECT longValue, COUNT(*) AS n FROM ProbeItem
    WHERE longValue IN (${near}, ${next}) GROUP BY longValue ORDER BY longValue`);
  assert.deepEqual(grouped.rows, [{ longValue: near, n: 1 }, { longValue: next, n: 1 }]);
  const joined = await run(`SELECT a.itemId AS leftId, b.itemId AS rightId FROM ProbeItem a
    JOIN ProbeItem b ON a.longValue = b.longValue WHERE a.longValue IN (${near}, ${next}) ORDER BY leftId`);
  assert.deepEqual(joined.rows, [{ leftId: 'a', rightId: 'a' }, { leftId: 'b', rightId: 'b' }]);

  const totals = await run(`SELECT SUM(longValue) AS total, SUM(DISTINCT longValue) AS distinctTotal,
    MIN(longValue) AS smallest, MAX(longValue) AS largest FROM ProbeItem WHERE itemId IN ('a', 'b')`);
  const total = String(BigInt(next) + BigInt(near));
  assert.deepEqual(totals.rows, [{ total, distinctTotal: total, smallest: near, largest: next }]);
  const windows = await run(`SELECT itemId, SUM(longValue) OVER (
    ORDER BY longValue RANGE BETWEEN 1 PRECEDING AND CURRENT ROW) AS nearSum,
    LAG(longValue) OVER (ORDER BY longValue) AS previous
    FROM ProbeItem WHERE itemId IN ('a', 'b') ORDER BY longValue`);
  assert.deepEqual(windows.rows, [
    { itemId: 'b', nearSum: near, previous: null }, { itemId: 'a', nearSum: total, previous: near },
  ]);
  await assert.rejects(call("SELECT SUM(longValue) FROM ProbeItem WHERE itemId IN ('a', 'd')"), { errorName: 'OntologyQueryFailed' });
  const empty = await run("SELECT SUM(longValue) AS total FROM ProbeItem WHERE itemId = 'missing'");
  assert.deepEqual(empty.rows, [{ total: null }]);
  assert.equal(empty.schema[0].type, 'Int64');

  const legacyUrl = new URL('api/v2/sqlQueries/execute', server.url);
  const authorization = 'Bearer ' + token;
  const legacy = await fetch(legacyUrl, {
    method: 'POST', headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify({ ontology: model.rid, query: `WITH selected AS (
      SELECT longValue FROM ProbeItem WHERE itemId IN ('a', 'b')
    ) SELECT SUM(longValue) AS total, CAST(1 AS BIGINT) AS small FROM selected` }),
  });
  assert.equal(legacy.status, 200);
  const { queryId } = await legacy.json();
  const resultsUrl = new URL(`api/v2/sqlQueries/${queryId}/getResults`, server.url);
  resultsUrl.searchParams.set('format', 'json');
  const json = await fetch(resultsUrl, { headers: { authorization } });
  assert.deepEqual((await json.json()).rows, [{ total, small: 1 }]);
  resultsUrl.searchParams.set('format', 'arrow');
  const ipc = await fetch(resultsUrl, { headers: { authorization } });
  const decoded = decodeArrowIpcStream(new Uint8Array(await ipc.arrayBuffer()));
  assert.deepEqual(decoded.schema.map(field => field.type), ['Int64', 'Int64']);
  assert.deepEqual(decoded.rows, [{ total, small: 1 }]);
});

test('Ontology SQL counts, slices and matches Unicode code points with stable Arrow types', async (t) => {
  const model = deleteProbe();
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({ ProbeItem: [
    { itemId: 'unicode', label: 'A💡𠮷e\u0301' },
    { itemId: 'empty', label: '' },
    { itemId: 'null' },
  ] });
  const platform = createPlatformClient(server.url, async () => token);
  const run = async (query: string) => {
    const response = await SqlQueries.executeOntology(platform, { query, ontologyIdentifier: model.rid }, { preview: true });
    return decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()));
  };

  const select = `SELECT LENGTH(label) AS n, CHAR_LENGTH(label) AS n1, CHARACTER_LENGTH(label) AS n2,
    SUBSTRING(label, 2, 2) AS middle, SUBSTR(label, -2, 2) AS tail,
    label LIKE 'A__e_' AS matches FROM ProbeItem WHERE itemId = `;
  const schema = ['Int32', 'Int32', 'Int32', 'Utf8', 'Utf8', 'Bool'];
  for (const [key, row] of [
    ['unicode', { n: 5, n1: 5, n2: 5, middle: '💡𠮷', tail: 'e\u0301', matches: true }],
    ['empty', { n: 0, n1: 0, n2: 0, middle: '', tail: '', matches: false }],
    ['null', { n: null, n1: null, n2: null, middle: null, tail: null, matches: null }],
    ['absent', undefined],
  ] as const) {
    const result = await run(`${select}'${key}'`);
    assert.deepEqual(result.schema.map(field => field.type), schema);
    assert.deepEqual(result.rows, row ? [row] : []);
  }
  const patterns = await run(`SELECT '💡A' ILIKE '_a' AS insensitive,
    '💡' NOT LIKE '__' AS single, 'x💡_' LIKE '%_!_' ESCAPE '!' AS escaped,
    SUBSTR('💡𠮷', -3, 2) AS clipped, SUBSTRING('💡𠮷', 2) AS remaining`);
  assert.deepEqual(patterns.rows, [
    { insensitive: true, single: true, escaped: true, clipped: '💡', remaining: '𠮷' },
  ]);
});

test('Ontology SQL accepts Spark substring and trim keyword forms with Unicode and NULL', async t => {
  const model = deleteProbe();
  model.objectTypes.ProbeItem.properties.leading = { dataType: { type: 'string' } };
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({
    ProbeItem: [{ itemId: 'a', leading: ' x ', label: ' x 💡 x ' }],
  });
  const platform = createPlatformClient(server.url, async () => token);
  const call = (query: string, options = {}) =>
    SqlQueries.executeOntology(platform, { query, ontologyIdentifier: model.rid, ...options }, { preview: true });
  const run = async (query: string, options = {}) =>
    decodeArrowIpcStream(new Uint8Array(await (await call(query, options)).arrayBuffer()));

  const slices = await run(`SELECT substring('A💡界' FROM 2 FOR 1) AS keyword,
    substr('A💡界', 2 FOR 1) AS mixedFor, substr('A💡界' FROM 2, 1) AS mixedFrom,
    substr('A💡界' FROM -2) AS tail, substring('A💡界' FROM 2 FOR 0) AS empty,
    substring('A💡界' FROM NULL FOR 1) AS missing, substring('A💡界' FROM 2 FOR NULL) AS missingLength`);
  assert.deepEqual(slices.rows, [{
    keyword: '💡', mixedFor: '💡', mixedFrom: '💡', tail: '💡界', empty: '', missing: null, missingLength: null,
  }]);
  assert.ok(slices.schema.every(field => field.type === 'Utf8'));

  const trims = await run(`SELECT trim(BOTH '界💡' FROM '界💡💢漢💢界💡') AS ends,
    trim(LEADING '界' FROM '界界A界') AS startValue, trim(TRAILING '界' FROM '界A界界') AS endValue,
    trim(FROM '  A  ') AS fromOnly, trim(LEADING FROM '  A  ') AS leadingSpace,
    trim(TRAILING FROM '  A  ') AS trailingSpace, trim(' \tA\n ') AS asciiSpace,
    trim('💡', '💡A💡') AS commaValue, trim('' FROM ' A ') AS emptySet,
    trim(BOTH NULL FROM ' A ') AS nullChars, trim(TRAILING FROM NULL) AS nullSource`);
  assert.deepEqual(trims.rows, [{
    ends: '💢漢💢', startValue: 'A界', endValue: '界A', fromOnly: 'A', leadingSpace: 'A  ',
    trailingSpace: '  A', asciiSpace: '\tA\n', commaValue: 'A', emptySet: ' A ',
    nullChars: null, nullSource: null,
  }]);
  assert.ok(trims.schema.every(field => field.type === 'Utf8'));

  const bound = await run('SELECT trim(BOTH ? FROM ?) AS value', {
    parameters: { type: 'unnamedParameterValues', values: [
      { type: 'string', value: '💡' }, { type: 'string', value: '💡A💡' },
    ] },
  });
  assert.deepEqual(bound.rows, [{ value: 'A' }]);
  const names = await run('SELECT trim(leading) AS name, trim(leading::STRING FROM label) AS middle FROM ProbeItem');
  assert.deepEqual(names.rows, [{ name: 'x', middle: '💡' }]);
  const dryRun = `SELECT trim(BOTH '💡' FROM substring(label FROM 1 FOR 8)) AS value FROM ProbeItem`;
  assert.equal((await call(dryRun, { dryRun: true })).status, 200);
  const empty = await run(`${dryRun} WHERE itemId = 'not-found'`);
  assert.equal(empty.rowCount, 0);
  assert.equal(empty.schema[0].type, 'Utf8');
  for (const query of ["SELECT substring('x' FOR 1)", "SELECT trim(BOTH 'x')", "SELECT trim('x', 'y', 'z')"]) {
    await assert.rejects(call(query, { dryRun: true }), { errorName: 'QueryParseError' });
  }
  await assert.rejects(call("SELECT substring('x' FROM 2147483648L FOR 1)"), { errorName: 'OntologyQueryFailed' });

  const native = buildOntologySnapshot({ id: 'legacy-trim', objectTypes: [], connectors: [], facts: [] });
  assert.deepEqual(executeSql(native, "SELECT trim('xAx', 'x') AS value, trim(' \tA\n ', NULL) AS whitespace").rows,
    [{ value: 'A', whitespace: 'A' }]);
});

test('Ontology SQL implements UTF-8 form URL encoding and decoding through the Platform SDK', async t => {
  const model = deleteProbe();
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({ ProbeItem: [{ itemId: 'a', label: '日本 語💡' }] });
  const platform = createPlatformClient(server.url, async () => token);
  const call = (query: string, options = {}) =>
    SqlQueries.executeOntology(platform, { query, ontologyIdentifier: model.rid, ...options }, { preview: true });
  const run = async (query: string, options = {}) =>
    decodeArrowIpcStream(new Uint8Array(await (await call(query, options)).arrayBuffer()));
  const query = `SELECT url_encode(label) AS encoded, url_decode(url_encode(label)) AS roundtrip,
    url_encode('a b+&=~/!*''()_-.') AS delimiters, url_decode('a+b%2b%26%3d') AS decoded,
    url_decode('%2520') AS once, url_decode('%EF%BB%BF%00') AS bom, url_decode('%ED%A0%80%FF') AS repaired,
    url_encode('') AS empty, url_decode('') AS emptyDecoded, url_encode(NULL) AS nullEncoded,
    url_decode(CAST(NULL AS STRING)) AS nullDecoded FROM ProbeItem`;
  const result = await run(query);
  assert.deepEqual(result.rows, [{
    encoded: '%E6%97%A5%E6%9C%AC+%E8%AA%9E%F0%9F%92%A1', roundtrip: '日本 語💡',
    delimiters: 'a+b%2B%26%3D%7E%2F%21*%27%28%29_-.', decoded: 'a b+&=',
    once: '%20', bom: '\uFEFF\0', repaired: '\uFFFD\uFFFD', empty: '', emptyDecoded: '',
    nullEncoded: null, nullDecoded: null,
  }]);
  assert.ok(result.schema.every(field => field.type === 'Utf8'));
  const empty = await run(query + " WHERE itemId = 'not-found'");
  assert.equal(empty.rowCount, 0);
  assert.deepEqual(empty.schema, result.schema);

  const compatibleEscapes = await run("SELECT url_decode('%+A%-0%４１%٤٢') AS value");
  assert.deepEqual(compatibleEscapes.rows, [{ value: '\n\0AB' }]);
  assert.equal((await call('SELECT url_encode(label) FROM ProbeItem', { dryRun: true })).status, 200);
  for (const sql of ['SELECT url_encode()', "SELECT url_decode('a', 'b')"]) {
    await assert.rejects(call(sql, { dryRun: true }), { errorName: 'QueryParseError' });
  }
  for (const invalid of ['%', '%A', '%GG', '%-1', '%A%41']) {
    await assert.rejects(call(`SELECT url_decode('${invalid}')`), { errorName: 'OntologyQueryFailed' });
  }
});

test('declared lists and nested lists preserve nulls, element types and SQL array operations', async (t) => {
  const model = deleteProbe();
  const array = (subType: object) => ({ type: 'array', subType });
  const utf8List = array({ type: 'string' });
  const nestedIntList = array(array({ type: 'integer' }));
  Object.assign(model.objectTypes.ProbeItem.properties, {
    labels: { dataType: utf8List },
    matrix: { dataType: nestedIntList },
  });
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false, ontologySqlExtensions: true, interfaces: [{
    id: 'Labeled',
    properties: { names: 'array<string>' },
    implementingTypes: ['ProbeItem'],
    propertyMapping: { ProbeItem: { names: 'labels' } },
  }] });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({ ProbeItem: [
    { itemId: 'a' },
    { itemId: 'b', labels: [], matrix: [] },
    { itemId: 'c', labels: ['cat', null, '犬'], matrix: [[1], null, [], [2, null]] },
  ] });
  const platform = createPlatformClient(server.url, async () => token);
  const run = async (query: string, extra = {}) => {
    const response = await SqlQueries.executeOntology(platform, { query, ontologyIdentifier: model.rid, ...extra }, { preview: true });
    return decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()));
  };
  const main = await run('SELECT itemId, labels, matrix FROM ProbeItem ORDER BY itemId');
  assert.deepEqual(main.schema.map(field => [field.name, field.type]), [['itemId', 'Utf8'], ['labels', 'List'], ['matrix', 'List']]);
  assert.equal(main.schema[1].children[0].type, 'Utf8');
  assert.equal(main.schema[2].children[0].children[0].type, 'Int32');
  assert.deepEqual(main.rows, [
    { itemId: 'a', labels: null, matrix: null },
    { itemId: 'b', labels: [], matrix: [] },
    { itemId: 'c', labels: ['cat', null, '犬'], matrix: [[1], null, [], [2, null]] },
  ]);
  const empty = await run("SELECT itemId, labels, matrix FROM ProbeItem WHERE itemId = 'unknown'");
  assert.deepEqual(empty.rows, []);
  assert.deepEqual(empty.schema, main.schema);

  const provider = await run('WITH wrapped AS (SELECT names FROM chosen) SELECT names FROM wrapped', {
    tableProviders: { chosen: { type: 'interfaceBase', interfaceType: 'Labeled' } },
  });
  assert.equal(provider.schema[0].children[0].type, 'Utf8');
  assert.deepEqual(provider.rows, main.rows.map(row => ({ names: row.labels })));

  const constructed = await run(`SELECT
    CAST(ARRAY(ARRAY(1, NULL), ARRAY(2)) AS ARRAY<ARRAY<BIGINT>>) AS numbers,
    CAST(ARRAY() AS ARRAY<STRING>) AS empty_array,
    TRY_CAST(ARRAY('bad', '8') AS ARRAY<INT>) AS parsed,
    CAST(NULL AS ARRAY<INT>) AS absent,
    SPLIT('x,y', ',') AS parts`);
  const [numbers, emptyArray, parsed, absent, parts] = constructed.schema;
  assert.equal(numbers.children[0].children[0].type, 'Int64');
  assert.equal(emptyArray.children[0].type, 'Utf8');
  assert.equal(parsed.children[0].type, 'Int32');
  assert.equal(absent.children[0].type, 'Int32');
  assert.equal(parts.children[0].type, 'Utf8');
  assert.deepEqual(constructed.rows, [{
    numbers: [[1, null], [2]], empty_array: [], parsed: [null, 8], absent: null, parts: ['x', 'y'],
  }]);

  const aggregate = await run("SELECT COLLECT_LIST(labels) AS grouped FROM ProbeItem WHERE itemId = 'unknown'");
  assert.equal(aggregate.schema[0].children[0].children[0].type, 'Utf8');
  assert.deepEqual(aggregate.rows, [{ grouped: [] }]);
  const elements = await run("SELECT EXPLODE(labels) AS word FROM ProbeItem WHERE itemId = 'c'");
  assert.equal(elements.schema[0].type, 'Utf8');
  assert.deepEqual(elements.rows, [{ word: 'cat' }, { word: null }, { word: '犬' }]);
  const indexed = await run("SELECT ELEMENT_AT(matrix[3], 2) AS entry FROM ProbeItem WHERE itemId = 'c'");
  assert.equal(indexed.schema[0].type, 'Int32');
  assert.deepEqual(indexed.rows, [{ entry: null }]);
});

test('Maker Struct declarations and SQL constructors retain ordered nested Arrow fields and parent nulls', async (t) => {
  const profile = { type: 'struct', struct: { structFields: [
    { apiName: 'name', fieldType: { type: 'string' } },
    { apiName: 'samples', fieldType: { type: 'array', array: { subtype: { type: 'struct', struct: { structFields: [
      { apiName: 'count', fieldType: { type: 'integer' } },
      { apiName: 'valid', fieldType: { type: 'boolean' } },
    ] } } } } },
  ] } };
  const model = fromMakerIr({
    ontology: { objectTypes: { Probe: { objectType: {
      primaryKeys: ['id'], propertyTypes: { id: { type: { type: 'string' } }, profile: { type: profile } },
    } } } },
  }, { id: 'struct-probe', displayName: 'Struct probe', description: '' });
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false, ontologySqlExtensions: true });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  const sample = { name: 'example', samples: [{ count: 3, valid: null }, null, { count: null, valid: false }] };
  store.replaceAll({ Probe: [
    { id: 'a' }, { id: 'b', profile: { name: null, samples: null } }, { id: 'c', profile: sample },
  ] });
  assert.throws(() => store.commit([{ type: 'modifyObject', objectType: 'Probe', primaryKey: 'c',
    values: { profile: { extra: 0 } } }]), { errorName: 'InvalidPropertyValue' });
  const client = createClient(server.url, model.rid, async () => token);
  const object = await client({ type: 'object', apiName: 'Probe' }).fetchOne('c');
  assert.deepEqual(object.profile, sample);
  const profileKeys = async (name: unknown) => (await client({ type: 'object', apiName: 'Probe' })
    .where({ profile: { name } }).fetchPage({ $orderBy: { id: 'asc' } })).data.map(row => row.$primaryKey);
  assert.deepEqual(await profileKeys('example'), ['c']);
  assert.deepEqual(await profileKeys({ $isNull: true }), ['a', 'b']);

  const platform = createPlatformClient(server.url, async () => token);
  const run = async (query: string, extra = {}) => {
    const response = await SqlQueries.executeOntology(platform, { query, ontologyIdentifier: model.rid, ...extra }, { preview: true });
    return decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()));
  };
  const result = await run('SELECT id, profile FROM Probe ORDER BY id');
  assert.deepEqual(result.schema[1].children.map(field => [field.name, field.type]), [['name', 'Utf8'], ['samples', 'List']]);
  assert.deepEqual(result.schema[1].children[1].children[0].children.map(field => [field.name, field.type]),
    [['count', 'Int32'], ['valid', 'Bool']]);
  assert.deepEqual(result.rows, [{ id: 'a', profile: null }, { id: 'b', profile: { name: null, samples: null } }, { id: 'c', profile: sample }]);

  const viaProvider = await run('WITH copied AS (SELECT profile FROM supplied) SELECT profile FROM copied', {
    tableProviders: { supplied: { type: 'filter', objectSet: { type: 'base', objectType: 'Probe' },
      where: { type: 'eq', field: 'id', value: 'missing' } } },
  });
  assert.deepEqual(viaProvider.rows, []);
  assert.deepEqual(viaProvider.schema, result.schema.slice(1));

  const projected = await run("SELECT profile.Name AS name, profile.samples[0].count AS first FROM Probe WHERE id = 'c'");
  assert.deepEqual(projected.schema.map(field => field.type), ['Utf8', 'Int32']);
  assert.deepEqual(projected.rows, [{ name: 'example', first: 3 }]);
  const constructed = await run(`SELECT STRUCT(id AS alias, CAST(NULL AS INT), profile.samples AS nested) AS parcel,
    NAMED_STRUCT('letter', id, 'flag', CAST(NULL AS BOOLEAN)) AS named
    FROM Probe WHERE id = 'a'`);
  assert.equal(constructed.schema[0].children[1].type, 'Int32');
  assert.equal(constructed.schema[0].children[2].children[0].type, 'Struct');
  assert.deepEqual(constructed.rows, [{ parcel: { alias: 'a', col2: null, nested: null }, named: { letter: 'a', flag: null } }]);
  await assert.rejects(run("SELECT NAMED_STRUCT('field', 1, 'Field', 2) AS bad"),
    error => error.errorName === 'QueryParseError');
});

test('Ontology SQL retains typed Map keys, nullable values, empty maps and zero-row schemas', async (t) => {
  const model = deleteProbe();
  model.objectTypes.ProbeItem.properties.samples = {
    dataType: { type: 'map', keyType: { type: 'integer' }, valueType: { type: 'array', subType: { type: 'string' } } },
  };
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false, ontologySqlExtensions: true });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({ ProbeItem: [
    { itemId: 'a' }, { itemId: 'b', samples: [] }, { itemId: 'c', samples: [[7, ['ready', null]], [2, null]] },
  ] });
  const sdk = createPlatformClient(server.url, async () => token);
  async function run(query: string) {
    const response = await SqlQueries.executeOntology(sdk, { query, ontologyIdentifier: model.rid }, { preview: true });
    return decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()));
  }

  const direct = await run('SELECT samples FROM ProbeItem ORDER BY itemId');
  const [field] = direct.schema;
  assert.equal(field.type, 'Map');
  const [entries] = field.children;
  assert.deepEqual([entries.name, entries.type, entries.nullable], ['entries', 'Struct', false]);
  assert.deepEqual(entries.children.map(child => [child.name, child.type, child.nullable]),
    [['key', 'Int32', false], ['value', 'List', true]]);
  assert.equal(entries.children[1].children[0].type, 'Utf8');
  assert.deepEqual(direct.rows, [
    { samples: null }, { samples: new Map() }, { samples: new Map([[7, ['ready', null]], [2, null]]) },
  ]);
  const absent = await run("SELECT samples FROM ProbeItem WHERE itemId = 'missing'");
  assert.deepEqual(absent.schema, direct.schema);
  assert.deepEqual(absent.rows, []);

  const projected = await run(`WITH copy AS (SELECT samples FROM ProbeItem WHERE itemId = 'c')
    SELECT samples[7][0] AS first_sample, ELEMENT_AT(samples, 2) AS nothing,
      MAP_CONTAINS_KEY(samples, 2) AS contains, MAP_KEYS(samples) AS keys,
      MAP_ENTRIES(samples) AS entries, MAP_VALUES(samples) AS vals, SIZE(samples) AS size FROM copy`);
  assert.deepEqual(projected.schema.map(col => col.type), ['Utf8', 'List', 'Bool', 'List', 'List', 'List', 'Int32']);
  assert.deepEqual(projected.rows, [{
    first_sample: 'ready', nothing: null, contains: true, keys: [7, 2],
    entries: [{ key: 7, value: ['ready', null] }, { key: 2, value: null }], vals: [['ready', null], null], size: 2,
  }]);

  const constructed = await run(`SELECT MAP_CONCAT(MAP(3, ARRAY(MAP('flag', TRUE))),
      MAP_FROM_ARRAYS(ARRAY(4), ARRAY(CAST(NULL AS ARRAY<MAP<STRING,BOOLEAN>>)))) AS colors,
      MAP_FROM_ENTRIES(ARRAY(STRUCT('a', 1), STRUCT('b', 2))) AS pairs,
      CAST(MAP() AS MAP<INT,STRING>) AS empty_map,
      CAST(NULL AS MAP<INT,STRING>) AS null_map,
      MAP('computed', 1 + 2) AS computed`);
  assert.deepEqual(constructed.schema.map(col => col.type), ['Map', 'Map', 'Map', 'Map', 'Map']);
  assert.deepEqual(constructed.rows, [{
    colors: new Map([[3, [new Map([['flag', true]])]], [4, null]]),
    pairs: new Map([['a', 1], ['b', 2]]), empty_map: new Map(), null_map: null, computed: new Map([['computed', 3]]),
  }]);
  await assert.rejects(run("SELECT MAP('a', 1, 'a', 2) AS invalid"), error => error.errorName === 'OntologyQueryFailed');
  await assert.rejects(run('SELECT MAP(NULL, 1) AS invalid'), error => error.errorName === 'OntologyQueryFailed');
  for (const query of [
    'SELECT COUNT(*) FROM ProbeItem GROUP BY samples',
    'SELECT samples FROM ProbeItem ORDER BY samples',
    'SELECT DISTINCT samples FROM ProbeItem',
    'SELECT samples FROM ProbeItem UNION SELECT samples FROM ProbeItem',
  ]) await assert.rejects(run(query), error => error.errorName === 'QueryParseError');
  assert.throws(() => encodeArrowIpcStream({
    columns: ['m'], rows: [{ m: new Map([[16_777_216, 'a'], [16_777_217, 'b']]) }],
    columnTypes: new Map([['m', { kind: 'Map', key: 'Float32', value: 'Utf8' }]]),
  }), error => error.code === 'sql-duplicate-map-key');
});

test('qualified DECIMAL retains precision in official SDK queries over stored values, arithmetic, and empty results', async (t) => {
  const model = deleteProbe();
  const decimal = { type: 'decimal', precision: 22, scale: 3 };
  Object.assign(model.objectTypes.ProbeItem.properties, {
    amount: { dataType: decimal },
    series: { dataType: { type: 'array', subType: decimal } },
  });
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false, ontologySqlExtensions: true });
  t.after(() => server.close());
  const high = '9007199254740993.125';
  const low = '9007199254740993.124';
  server.stores.get(model.id)!.replaceAll({ ProbeItem: [
    { itemId: 'a', amount: high, series: [high, null, '-0.125'] },
    { itemId: 'b', amount: low, series: [] },
    { itemId: 'c', amount: '-9', series: [null] },
    { itemId: 'd' },
  ] });
  const client = createPlatformClient(server.url, async () => token);
  const run = async (query: string) => {
    const response = await SqlQueries.executeOntology(client, { query, ontologyIdentifier: model.rid }, { preview: true });
    return decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()));
  };
  const fields = result => result.schema.map(({ name, type, precision, scale, bitWidth }) => [name, type, precision, scale, bitWidth]);
  const exact = await run(`SELECT amount, series FROM ProbeItem WHERE amount = ${high}`);
  assert.deepEqual(fields(exact)[0], ['amount', 'Decimal', 22, 3, 128]);
  assert.equal(exact.schema[1].children[0].type, 'Decimal');
  assert.deepEqual(exact.rows, [{ amount: high, series: [high, null, '-0.125'] }]);
  const ordered = await run('SELECT amount FROM ProbeItem WHERE amount IS NOT NULL ORDER BY amount');
  assert.deepEqual(ordered.rows.map(row => row.amount), ['-9.000', low, high]);
  const joined = await run(`SELECT a.itemId AS item FROM ProbeItem AS a JOIN ProbeItem AS b
    ON a.amount = CAST(b.amount AS DECIMAL(23,4)) WHERE b.itemId = 'a'`);
  assert.deepEqual(joined.rows, [{ item: 'a' }]);
  assert.deepEqual((await run("SELECT amount FROM ProbeItem WHERE itemId = 'd'")).rows, [{ amount: null }]);
  const empty = await run("SELECT amount, SUM(amount) AS total FROM ProbeItem WHERE itemId = 'missing' GROUP BY amount");
  assert.deepEqual(empty.rows, []);
  assert.deepEqual(fields(empty), [['amount', 'Decimal', 22, 3, 128], ['total', 'Decimal', 32, 3, 128]]);

  const expression = await run(`SELECT CAST(${high} AS DECIMAL(22,3)) - CAST(${low} AS NUMERIC(22,3)) AS delta,
    CAST(1.25 AS DECIMAL(5,2)) + 0.125 AS mixed,
    CAST(1.25 AS DECIMAL(5,2)) * CAST(2.0 AS DECIMAL(3,1)) AS product,
    -2.005::DECIMAL(5,2) AS negative, CAST(-2.005 AS DECIMAL(5,2)) AS ties,
    CAST(1 AS DECIMAL(2)) / CAST(8 AS DECIMAL(2)) AS quotient,
    CAST(7.25 AS DECIMAL(4,2)) % CAST(2 AS DECIMAL(2)) AS remainder,
    CAST(2.5 AS DECIMAL) AS default_scale,
    CAST(CAST(${high} AS DECIMAL(22,3)) AS STRING) AS exact_text,
    TRY_CAST('999.95' AS DECIMAL(4,1)) AS overflow,
    CAST('99999999999999999999999999999999999999' AS DECIMAL(38)) AS max`);
  assert.deepEqual(expression.rows, [{ delta: '0.001', mixed: '1.375', product: '2.500', negative: '-2.01', ties: '-2.01',
    quotient: '0.125000', remainder: '1.25', default_scale: '3', exact_text: high, overflow: null,
    max: '99999999999999999999999999999999999999' }]);
  assert.deepEqual(fields(expression).find(field => field[0] === 'overflow'), ['overflow', 'Decimal', 4, 1, 128]);
  await assert.rejects(run("SELECT CAST('999.95' AS DECIMAL(4,1)) AS overflow"), { errorName: 'OntologyQueryFailed' });
  for (const type of ['DECIMAL(39,2)', 'DECIMAL(2,3)', 'DECIMAL(1.0)', 'DECIMAL(1e0)', 'DECIMAL(0)']) {
    await assert.rejects(run(`SELECT TRY_CAST(1 AS ${type})`), { errorName: 'QueryParseError' });
  }

  const decimalMath = `ROUND(amount, CAST(1 + 1 AS INT)) AS rounded, ROUND(-amount, 2) AS negative_tie,
    ROUND(amount, -2) AS hundreds, ROUND(amount, 8) AS original_scale, ROUND(amount) AS whole,
    CEIL(amount) AS ceiling, CEILING(-amount) AS negative_ceiling, FLOOR(-amount) AS floor,
    MOD(amount, CAST(2 AS DECIMAL(2))) AS remainder, MOD(-amount, CAST(-2 AS DECIMAL(2))) AS negative_remainder,
    ROUND(amount, CAST(NULL AS INT)) AS null_scale, ROUND(amount, -100) AS far_left`;
  const math = await run(`SELECT ${decimalMath} FROM ProbeItem WHERE itemId = 'a'`);
  assert.deepEqual(math.rows, [{ rounded: '9007199254740993.13', negative_tie: '-9007199254740993.13',
    hundreds: '9007199254741000', original_scale: high, whole: '9007199254740993',
    ceiling: '9007199254740994', negative_ceiling: '-9007199254740993', floor: '-9007199254740994',
    remainder: '1.125', negative_remainder: '-1.125', null_scale: null, far_left: '0' }]);
  assert.deepEqual(fields(math).map(field => field.slice(1)), [
    ['Decimal', 22, 2, 128], ['Decimal', 22, 2, 128], ['Decimal', 20, 0, 128], ['Decimal', 23, 3, 128],
    ['Decimal', 20, 0, 128], ['Decimal', 20, 0, 128], ['Decimal', 20, 0, 128], ['Decimal', 20, 0, 128],
    ['Decimal', 5, 3, 128], ['Decimal', 5, 3, 128], ['Decimal', 20, 0, 128], ['Decimal', 38, 0, 128],
  ]);
  const emptyMath = await run(`SELECT ${decimalMath} FROM ProbeItem WHERE itemId = 'missing'`);
  assert.deepEqual(emptyMath.rows, []);
  assert.deepEqual(fields(emptyMath), fields(math));
  const nullMath = await run(`SELECT ${decimalMath} FROM ProbeItem WHERE itemId = 'd'`);
  assert.ok(Object.values(nullMath.rows[0]).every(v => v === null));
  assert.deepEqual(fields(nullMath), fields(math));
  const integralRemainders = await run(`SELECT MOD(amount, 2) AS small, MOD(amount, -2L) AS negative_long,
    MOD(amount, CAST(2 AS BIGINT)) AS explicit_long, MOD(amount, 2147483647) AS large,
    amount % 2 AS operator FROM ProbeItem WHERE itemId = 'a'`);
  assert.deepEqual(integralRemainders.rows, [{ small: '1.125', negative_long: '1.125', explicit_long: '1.125',
    large: '4194305.125', operator: '1.125' }]);
  assert.deepEqual(fields(integralRemainders).map(field => field.slice(1)), [
    ['Decimal', 4, 3, 128], ['Decimal', 4, 3, 128], ['Decimal', 22, 3, 128], ['Decimal', 13, 3, 128],
    ['Decimal', 4, 3, 128],
  ]);
  await assert.rejects(run("SELECT MOD(amount, 0) FROM ProbeItem WHERE itemId = 'a'"), { errorName: 'OntologyQueryFailed' });
  await assert.rejects(run("SELECT ROUND(amount, CAST(amount AS INT)) FROM ProbeItem WHERE itemId = 'a'"),
    { errorName: 'OntologyQueryFailed' });

  const aggregate = await run("SELECT SUM(amount) AS total, AVG(amount) AS average, MIN(amount) AS minimum, MAX(amount) AS maximum FROM ProbeItem WHERE itemId IN ('a', 'b')");
  assert.deepEqual(aggregate.rows, [{ total: '18014398509481986.249', average: '9007199254740993.1245000',
    minimum: low, maximum: high }]);
  assert.deepEqual(fields(aggregate).slice(0, 2), [['total', 'Decimal', 32, 3, 128], ['average', 'Decimal', 26, 7, 128]]);
});

test('windowed DECIMAL uses exact totals, typed empty frames, and value-based RANGE in the Platform SDK', async (t) => {
  const model = deleteProbe();
  const decimal = { type: 'decimal', precision: 22, scale: 3 };
  Object.assign(model.objectTypes.ProbeItem.properties, {
    amount: { dataType: decimal },
    sortValue: { dataType: decimal },
    day: { dataType: { type: 'date' } },
  });
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({ ProbeItem: [
    { itemId: 'a', amount: '9007199254740993.125', sortValue: '9007199254740993.000', day: '2026-12-01' },
    { itemId: 'b', amount: '-9007199254740993.124', sortValue: '9007199254740993.000', day: '2026-12-01' },
    { itemId: 'c', amount: '0.111', sortValue: '9007199254740993.125', day: '2026-12-03' },
    { itemId: 'd', amount: '0.005', sortValue: '9007199254740993.500', day: '2026-12-06' },
    { itemId: 'e', sortValue: '9007199254740993.625', day: '2026-12-06' },
    { itemId: 'f' },
  ] });
  const client = createPlatformClient(server.url, async () => token);
  const run = async (query: string) => {
    const response = await SqlQueries.executeOntology(client, { query, ontologyIdentifier: model.rid }, { preview: true });
    return decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()));
  };

  const result = await run(`SELECT itemId,
    SUM(amount) OVER (ORDER BY itemId ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS running,
    AVG(amount) OVER (ORDER BY itemId ROWS BETWEEN 1 PRECEDING AND CURRENT ROW) AS moving,
    SUM(amount) OVER (ORDER BY sortValue NULLS LAST RANGE BETWEEN 0.125 PRECEDING AND CURRENT ROW) AS prior,
    SUM(amount) OVER (ORDER BY sortValue DESC NULLS FIRST RANGE BETWEEN CURRENT ROW AND 0.125 FOLLOWING) AS descending,
    SUM(amount) OVER (ORDER BY sortValue NULLS LAST) AS cumulative_peers,
    MIN(amount) OVER (ORDER BY sortValue NULLS LAST RANGE CURRENT ROW) AS peer_min,
    MAX(amount) OVER () AS maximum,
    LAST_VALUE(amount) OVER (ORDER BY itemId ROWS BETWEEN 1 FOLLOWING AND 1 FOLLOWING) AS next_value,
    LAG(amount) OVER (ORDER BY itemId) AS lagged,
    SUM(amount) OVER (ORDER BY itemId ROWS BETWEEN 1 FOLLOWING AND 1 FOLLOWING) AS next_total,
    COUNT(*) OVER (ORDER BY day NULLS LAST RANGE BETWEEN 2 PRECEDING AND CURRENT ROW) AS day_rows
    FROM ProbeItem ORDER BY itemId`);
  assert.deepEqual(result.rows.map(row => [
    row.itemId, row.running, row.moving, row.prior, row.descending,
    row.cumulative_peers, row.peer_min, row.next_value, row.lagged, row.next_total, row.day_rows,
  ]), [
    ['a', '9007199254740993.125', '9007199254740993.1250000', '0.001', '0.001',
      '0.001', '-9007199254740993.124', '-9007199254740993.124', null, '-9007199254740993.124', 2],
    ['b', '0.001', '0.0005000', '0.001', '0.001',
      '0.001', '-9007199254740993.124', '0.111', '9007199254740993.125', '0.111', 2],
    ['c', '0.112', '-4503599627370496.5065000', '0.112', '0.112',
      '0.112', '0.111', '0.005', '-9007199254740993.124', '0.005', 3],
    ['d', '0.117', '0.0580000', '0.005', '0.005', '0.117', '0.005', null, '0.111', null, 2],
    ['e', '0.117', '0.0050000', '0.005', '0.005', '0.117', null, null, '0.005', null, 2],
    ['f', '0.117', null, null, null, '0.117', null, null, null, null, 1],
  ]);
  assert.ok(result.rows.every(row => row.maximum === '9007199254740993.125'));
  const shape = result => result.schema.map(field => [field.type, field.precision, field.scale, field.bitWidth]);
  assert.deepEqual(shape(result).slice(1, 4), [['Decimal', 32, 3, 128], ['Decimal', 26, 7, 128], ['Decimal', 32, 3, 128]]);
  const empty = await run(`SELECT SUM(amount) OVER () AS s, AVG(amount) OVER () AS a, FIRST_VALUE(amount) OVER () AS v
    FROM ProbeItem WHERE itemId = 'absent'`);
  assert.deepEqual(empty.rows, []);
  assert.deepEqual(shape(empty), [['Decimal', 32, 3, 128], ['Decimal', 26, 7, 128], ['Decimal', 22, 3, 128]]);

  const partitions = await run(`SELECT COUNT(*) OVER (
    PARTITION BY CASE WHEN itemId = 'a' THEN CAST(1 AS DECIMAL(3,1)) ELSE CAST(1 AS DECIMAL(3,2)) END, weight
  ) AS count, LAG(amount, 1, 9007199254740993.123) OVER (ORDER BY itemId) AS prior
    FROM ProbeItem WHERE itemId IN ('a','b') ORDER BY itemId`);
  assert.deepEqual(partitions.rows, [
    { count: 2, prior: '9007199254740993.123' },
    { count: 2, prior: '9007199254740993.125' },
  ]);

  const max = '99999999999999999999999999999999999999';
  await assert.rejects(run(`SELECT SUM(CAST('${max}' AS DECIMAL(38))) OVER () AS value
    FROM ProbeItem WHERE itemId IN ('a', 'b')`), { errorName: 'OntologyQueryFailed' });
  const bounds = await run(`SELECT SUM(CAST(1 AS DECIMAL(2))) OVER (
    ORDER BY CAST('${max}' AS DECIMAL(38)) RANGE BETWEEN CURRENT ROW AND 1 FOLLOWING
  ) AS total FROM ProbeItem WHERE itemId IN ('a', 'b')`);
  assert.deepEqual(bounds.rows, [{ total: '2' }, { total: '2' }]);

  for (const frame of ['ORDER BY itemId ROWS 0.5 PRECEDING',
    'ORDER BY sortValue, itemId RANGE 1 PRECEDING', 'RANGE 1 PRECEDING']) {
    await assert.rejects(run(`SELECT SUM(amount) OVER (${frame}) FROM ProbeItem`), { errorName: 'QueryParseError' });
  }
});

test('Ontology SQL formats Spark calendar patterns and returns typed quarter values', async (t) => {
  const model = deleteProbe();
  model.objectTypes.ProbeItem.properties.observed = { dataType: { type: 'timestamp' } };
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({ ProbeItem: [
    { itemId: 'a', observed: '2024-06-30T21:15:03.007-04:00' }, { itemId: 'b' },
  ] });
  const client = createPlatformClient(server.url, async () => token);
  const run = async (query: string) => {
    const response = await SqlQueries.executeOntology(client, { query, ontologyIdentifier: model.rid }, { preview: true });
    return decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()));
  };
  const expression = "DATE_FORMAT(observed, 'yyyy-MM-dd''T''HH:mm:ss.SSSSSSSSSXXX') AS formatted, QUARTER(observed) AS period";
  const rows = await run("SELECT " + expression + " FROM ProbeItem ORDER BY itemId");
  assert.deepEqual(rows.schema.map(field => field.type), ['Utf8', 'Int32']);
  assert.deepEqual(rows.rows, [{ formatted: '2024-07-01T01:15:03.007000000Z', period: 3 }, { formatted: null, period: null }]);
  const empty = await run("SELECT " + expression + " FROM ProbeItem WHERE itemId = 'missing'");
  assert.deepEqual(empty.rows, []);
  assert.deepEqual(empty.schema.map(field => field.type), ['Utf8', 'Int32']);
  const literals = await run(`SELECT DATE '2024-02-29' AS leap, TIMESTAMP '2024-04-01 00:00:00.123456789Z' AS instant,
    DATE_FORMAT(TIMESTAMP '2024-01-15 10:30:00 Asia/Tokyo', 'yyyy-MM-dd HH:mm VV') AS named_zone,
    DATE_FORMAT(CAST('1969-12-31 23:59:59.999999Z' AS TIMESTAMP), 'SSSSSSXXX') AS fraction,
    DATE_FORMAT(DATE '-0001-04-01', 'G y yy yyyy D') AS era,
    DATE_FORMAT(DATE '2024-02-29', '[yyyy[-MM[-dd]]] ''it''''s'' ''''') AS words,
    QUARTER('2024-06-30 21:15:00-04:00') AS local_quarter,
    DATE_FORMAT(DATE '2024-01-15', NULL) AS null_pattern, DATE '-0001-04-01' AS early_date,
    TIMESTAMP '-0001-04-01 00:00:00Z' AS early_instant`);
  assert.deepEqual(literals.schema.map(field => field.type), [
    'Date32', 'TimestampMicrosecond', 'Utf8', 'Utf8', 'Utf8', 'Utf8', 'Int32', 'Utf8', 'Date32', 'TimestampMicrosecond',
  ]);
  assert.deepEqual(literals.rows, [{
    leap: '2024-02-29', instant: '2024-04-01T00:00:00.123456Z',
    named_zone: '2024-01-15 01:30 UTC', fraction: '999999Z', era: 'BC 2 02 0002 91',
    words: "2024-02-29 it's '", local_quarter: 2, null_pattern: null,
    early_date: '-000001-04-01', early_instant: '-000001-04-01T00:00:00.000Z',
  }]);
  for (const pattern of ['YYYY', 'MMMMM', 'HHH', 'yyyy]', '#']) {
    await assert.rejects(run("SELECT DATE_FORMAT(DATE '2024-01-15', '" + pattern + "')"), { errorName: 'OntologyQueryFailed' });
  }
  await assert.rejects(run("SELECT DATE_FORMAT('invalid date', 'yyyy-MM-dd')"), { errorName: 'OntologyQueryFailed' });
  await assert.rejects(run("SELECT DATE '2024-02-30'"), { errorName: 'QueryParseError' });
});

test('Ontology timestamps survive Action writes, a restart, Object Set predicates, and SQL at microsecond precision', async (t) => {
  const dataDir = mkdtempSync(join(process.cwd(), '.agent-output', 'timestamp-store-'));
  const model = deleteProbe();
  model.objectTypes.ProbeItem.properties.observed = { dataType: { type: 'timestamp' } };
  const add = model.actionTypes['create-probe-item'];
  add.parameters.observed = { dataType: { type: 'timestamp' }, required: true, displayName: 'Observed' };
  add.parameterOrdering.push('observed');
  for (const rule of add.rules) {
    if (rule.type === 'addObject') rule.propertyValues.observed = { type: 'parameterId', parameterId: 'observed' };
  }
  const epoch = '1970-01-01T00:00:00.000Z';
  const before = '1969-12-31T23:59:59.999999Z';
  const after = '1970-01-01T00:00:00.000001Z';
  const equivalent = '1969-12-31T19:00:00.000001-05:00';
  model.actionTypes['guard-timestamp'] = {
    ...add,
    apiName: 'guard-timestamp',
    parameters: { ...add.parameters, existing: { dataType: { type: 'object', objectTypeApiName: 'ProbeItem' }, required: true, displayName: 'Existing' } },
    parameterOrdering: [...add.parameterOrdering, 'existing'],
    criteria: [{ condition: { type: 'comparison', comparison: {
      operator: 'GREATER_THAN',
      left: { type: 'objectParameterPropertyValue', objectParameterPropertyValue: { parameterId: 'existing', propertyTypeId: 'observed' } },
      right: { type: 'parameterId', parameterId: 'observed' },
    } } }],
  };
  const token = randomBytes(32).toString('base64url');
  const options = { models: [model], token, seed: false, dataDir };
  let server = await startOsdkServer(options);
  t.after(async () => {
    await server.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  server.stores.get(model.id)!.replaceAll({ ProbeItem: [{ itemId: 'a-epoch', observed: epoch }] });
  const definition = { type: 'object', apiName: 'ProbeItem' } as const;
  const action = { type: 'action', apiName: add.apiName } as const;
  const first = createClient(server.url, model.rid, async () => token);
  await first(action as any).applyAction({ itemId: 'z-before', observed: before });
  await first(action as any).applyAction({ itemId: 'b-after', observed: equivalent });
  const read = async (client, key) => (await client(definition as any).fetchOne(key)).observed;
  assert.equal(await read(first, 'z-before'), before);
  assert.equal(await read(first, 'b-after'), after);

  await server.close();
  server = await startOsdkServer(options);
  const sdk = createClient(server.url, model.rid, async () => token);
  assert.equal(await read(sdk, 'a-epoch'), epoch);
  assert.equal(await read(sdk, 'b-after'), after);
  const guard = sdk({ type: 'action', apiName: 'guard-timestamp' } as any);
  const validation = observed => guard.applyAction({ itemId: 'validate', existing: 'b-after', observed }, { $validateOnly: true });
  assert.equal((await validation(epoch)).result, 'VALID');
  assert.equal((await validation(equivalent)).result, 'INVALID');
  const view = sdk(definition as any);
  const fetchedIds = result => result.data.map(row => row.$primaryKey);
  assert.deepEqual(fetchedIds(await view.where({ observed: { $gt: epoch } }).fetchPage({ $pageSize: 10 })), ['b-after']);
  assert.deepEqual(fetchedIds(await view.where({ observed: { $eq: equivalent } }).fetchPage({ $pageSize: 10 })), ['b-after']);
  assert.deepEqual(fetchedIds(await view.where({ observed: { $lt: after } })
    .fetchPage({ $pageSize: 10, $orderBy: { observed: 'asc' } })), ['z-before', 'a-epoch']);
  assert.deepEqual(fetchedIds(await view.fetchPage({ $pageSize: 10, $orderBy: { observed: 'asc' } })),
    ['z-before', 'a-epoch', 'b-after']);
  assert.deepEqual(await view.aggregate({
    $select: { 'observed:min': 'unordered', 'observed:max': 'unordered', 'observed:exactDistinct': 'unordered' },
  }), { observed: { min: before, max: after, exactDistinct: 3 } });

  const platform = createPlatformClient(server.url, async () => token);
  const run = async (query, extra = {}) => {
    const response = await SqlQueries.executeOntology(platform, { query, ontologyIdentifier: model.rid, ...extra }, { preview: true });
    return decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()));
  };
  const sorted = await run('SELECT itemId, observed FROM ProbeItem ORDER BY observed LIMIT 10');
  assert.deepEqual(sorted.schema.map(field => field.type), ['Utf8', 'TimestampMicrosecond']);
  assert.deepEqual(sorted.rows, [
    { itemId: 'z-before', observed: before }, { itemId: 'a-epoch', observed: epoch }, { itemId: 'b-after', observed: after },
  ]);
  assert.deepEqual((await run("SELECT itemId FROM ProbeItem WHERE observed > TIMESTAMP '1970-01-01 00:00:00Z'")).rows,
    [{ itemId: 'b-after' }]);
  const equality = await run('SELECT itemId, ? AS echoed FROM ProbeItem WHERE observed = ?', {
    parameters: { type: 'unnamedParameterValues', values: [
      { type: 'timestamp', value: equivalent }, { type: 'timestamp', value: equivalent },
    ] },
  });
  assert.deepEqual(equality.schema.map(field => field.type), ['Utf8', 'TimestampMicrosecond']);
  assert.deepEqual(equality.rows, [{ itemId: 'b-after', echoed: after }]);
  assert.deepEqual((await run("SELECT itemId FROM ProbeItem WHERE observed IN ('" + equivalent + "')")).rows,
    [{ itemId: 'b-after' }]);
  assert.deepEqual((await run('SELECT MIN(observed) AS earliest, MAX(observed) AS latest FROM ProbeItem')).rows,
    [{ earliest: before, latest: after }]);
  const window = await run('SELECT observed, LAG(observed) OVER (ORDER BY observed) AS previous FROM ProbeItem ORDER BY observed');
  assert.deepEqual(window.rows, [
    { observed: before, previous: null }, { observed: epoch, previous: before }, { observed: after, previous: epoch },
  ]);
  assert.deepEqual((await run(`SELECT a.itemId FROM ProbeItem a JOIN ProbeItem b
    ON a.observed = CAST(b.observed AS TIMESTAMP) WHERE b.itemId = 'b-after'`)).rows, [{ itemId: 'b-after' }]);
});

test('Dataset SQL compares and groups independently stored binary values by content', () => {
  const tables = {
    left_data: { columns: [{ name: 'id', type: 'integer' }, { name: 'payload', type: 'binary' }], rows: [
      { id: 1, payload: Uint8Array.of(16, 0) },
      { id: 2, payload: Uint8Array.of(2, 0) },
      { id: 3, payload: Uint8Array.of(16, 0) },
      { id: 4, payload: null },
    ] },
    right_data: { columns: [{ name: 'id', type: 'integer' }, { name: 'payload', type: 'binary' }], rows: [
      { id: 5, payload: Uint8Array.of(16, 0) },
      { id: 6, payload: Uint8Array.of(2, 0) },
    ] },
  };
  const built = buildOntologySnapshot({ id: 'binary-dataset', datasetTables: tables });
  const snapshot = verifyOntologySnapshot(built.blocks, { expectedBasisCid: built.basisCid, rootCid: built.basisCid });
  assert.deepEqual(snapshot.datasetTables, tables);
  const sqlSnapshot = { ...snapshot, tables: new Map(Object.entries(snapshot.datasetTables)
    .map(([name, table]) => [name, datasetSqlTable(name, table)])) };
  const run = query => executeSql(sqlSnapshot, query, { dialect: 'palantir', preserveBigInt: true }).rows;
  assert.deepEqual(run('SELECT id FROM left_data ORDER BY payload NULLS LAST, id'), [{ id: 2 }, { id: 1 }, { id: 3 }, { id: 4 }]);
  assert.deepEqual(run('SELECT l.id, r.id AS other FROM left_data l JOIN right_data r ON l.payload = r.payload ORDER BY l.id'),
    [{ id: 1, other: 5 }, { id: 2, other: 6 }, { id: 3, other: 5 }]);
  assert.deepEqual(run('SELECT payload, COUNT(*) AS count FROM left_data GROUP BY payload ORDER BY payload NULLS LAST'), [
    { payload: Uint8Array.of(2, 0), count: 1 }, { payload: Uint8Array.of(16, 0), count: 2 }, { payload: null, count: 1 },
  ]);
  assert.deepEqual(run("SELECT LENGTH(CAST('夏' AS BINARY)) AS bytes, CAST(CAST('夏' AS BINARY) AS STRING) AS text FROM right_data LIMIT 1"),
    [{ bytes: 3, text: '夏' }]);
});

test('Ontology SQL keeps no-capture regex defaults separate across cached dialects', () => {
  const snapshot = buildOntologySnapshot({ id: 'regex-dialect', objectTypes: [], connectors: [], facts: [] });
  const sql = "SELECT regexp_extract('hello123', '[0-9]+') AS digits, regexp_extract('hello123', '[0-9]+', 1) AS explicitGroup";
  assert.deepEqual(executeSql(snapshot, sql).rows, [{ digits: '', explicitGroup: '' }]);
  assert.deepEqual(executeSql(snapshot, sql, { dialect: 'palantir' }).rows, [{ digits: '123', explicitGroup: '' }]);
  assert.deepEqual(executeSql(snapshot, sql).rows, [{ digits: '', explicitGroup: '' }]);
});

test('Ontology SQL isolates Spark replacements and LIKE escapes across cached dialects and enforces output limits', () => {
  const snapshot = buildOntologySnapshot({ id: 'pattern-dialects', objectTypes: [], connectors: [], facts: [] });
  const sql = "SELECT regexp_replace('ab', '(.)', '[$0]') AS rendered";
  const palantir = { dialect: 'palantir' } as const;
  assert.deepEqual(executeSql(snapshot, sql).rows, [{ rendered: '[$0][$0]' }]);
  assert.deepEqual(executeSql(snapshot, sql, palantir).rows, [{ rendered: '[a][b]' }]);
  assert.deepEqual(executeSql(snapshot, sql).rows, [{ rendered: '[$0][$0]' }]);
  const like = "SELECT 'ab' LIKE 'a!b' ESCAPE '!' AS ok";
  assert.deepEqual(executeSql(snapshot, like).rows, [{ ok: true }]);
  assert.throws(() => executeSql(snapshot, like, palantir), { code: 'sql-invalid-argument' });
  assert.deepEqual(executeSql(snapshot, like).rows, [{ ok: true }]);
  const expand = "SELECT length(regexp_replace('abcdefgh', '(.+)', '" + '$1'.repeat(40) + "')) AS n";
  assert.deepEqual(executeSql(snapshot, expand, palantir).rows, [{ n: 320 }]);
  assert.throws(() => executeSql(snapshot, expand, { ...palantir, maxOutputBytes: 256 }), { code: 'output-size-exceeded' });
});

test('Ontology SQL preserves the official SDK parameter types over loopback HTTP', async t => {
  const model = deleteProbe();
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  await assertOntologySqlClients(t, server.url, model.rid, token, fetch);
  await assertOntologySqlMediaNegotiation((accept, query) => fetch(`${server.url}api/v2/sqlQueries/executeOntology?preview=true`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json',
      ...(accept === undefined ? {} : { accept }) },
    body: JSON.stringify({ query, ontologyIdentifier: model.rid }),
  }));
});

test('Ontology SQL allows execution before 20 seconds and classifies deadline exhaustion', t => {
  let now = 1_000;
  t.mock.method(performance, 'now', () => now);
  const snapshot = { basisCid: 'deadline-fixture', tables: new Map() };
  const request = parseOntologySqlRequest({ query: 'SELECT 42 AS value' });
  const run = (elapsed: number) => executeFoundryOntologySql(snapshot, request, undefined, tables => {
    now += elapsed;
    return tables;
  });

  assert.deepEqual(decodeArrowIpcStream(run(19_999)).rows, [{ value: 42 }]);
  assert.throws(() => run(20_000), {
    status: 500, errorCode: 'INTERNAL', errorName: 'NotEnoughSparkResources',
  });
  assert.deepEqual(decodeArrowIpcStream(run(0)).rows, [{ value: 42 }]);

  assert.throws(() => executeFoundryOntologySql(snapshot, parseOntologySqlRequest({ query: 'SELECT (' })), {
    status: 400, errorCode: 'INVALID_ARGUMENT', errorName: 'QueryParseError',
  });
});

test('Ontology SQL refreshes the clock on each execution of the same statement', t => {
  const snapshot = buildOntologySnapshot({ id: 'statement-time', objectTypes: [], connectors: [], facts: [] });
  const query = 'SELECT CURRENT_TIMESTAMP AS ts, CURRENT_DATE AS today';
  const before = '2024-02-29T23:59:59.999Z';
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(before) });
  const run = () => executeSql(snapshot, query, { dialect: 'palantir' }).rows;
  assert.deepEqual(run(), [{ ts: before, today: '2024-02-29' }]);
  t.mock.timers.tick(1);
  assert.deepEqual(run(), [{ ts: '2024-03-01T00:00:00.000Z', today: '2024-03-01' }]);
});

test('Ontology SQL function profile is server-controlled and isolated across cached parses', async t => {
  const model = deleteProbe();
  const token = randomBytes(32).toString('base64url');
  const client = async (ontologySqlExtensions?: boolean) => {
    const server = await startOsdkServer({ models: [model], token, seed: false, ontologySqlExtensions });
    t.after(() => server.close());
    return createPlatformClient(server.url, async () => token);
  };
  const strict = await client();
  const extended = await client(true);
  const execute = (platform: typeof strict, query: string, dryRun: boolean) =>
    SqlQueries.executeOntology(platform, { query, ontologyIdentifier: model.rid, dryRun }, { preview: true });
  for (const query of [
    "SELECT try_cast('7' AS INT) AS x",
    ...[
      "ELEMENT_AT(ARRAY(1,2), 1)", "MAP('a', 1)", "MAP_KEYS(MAP('a', 1))", "MAP_VALUES(MAP('a', 1))",
      "ELEMENT_AT(MAP('a', 1), 'a')", "SIZE(MAP('a', 1))", "CARDINALITY(MAP('a', 1))", "STRUCT(1, 'x')",
      "MINUTE(TIMESTAMP '2024-01-01 05:06:07')", "SECOND(TIMESTAMP '2024-01-01 05:06:07')",
      "DATE_TRUNC('day', TIMESTAMP '2024-01-01 05:06:07')", "TO_DATE('2024-01-01')",
      "TO_TIMESTAMP('2024-01-01 05:06:07')", "DAYOFMONTH(DATE '2024-01-01')",
      "LN(1)", "CONCAT_WS(':', 'a', 'b')", "INITCAP('hello')", "LPAD('a', 3, 'b')", "RPAD('b', 3, 'c')",
      "LTRIM(' a')", "RTRIM('b ')", "RIGHT('ab', 1)", "SPLIT('a:b', ':')", "INSTR('ab', 'b')",
      "REGEXP_LIKE('abc', '[a-z]')", "RLIKE('abc', '[a-z]')",
    ].map(expression => 'SELECT ' + expression + ' AS x'),
    ...[
      'VARIANCE(x)', 'VAR_SAMP(x)', 'COLLECT_LIST(x)', 'COLLECT_SET(x)', 'PERCENTILE(x, 0.5)',
      'APPROX_PERCENTILE(x, 0.5)',
    ].map(expression => 'SELECT ' + expression + ' AS v FROM VALUES (1), (2) AS t(x)'),
    'SELECT /* an alias */ pOw (3, 2) AS x',
    'WITH q AS (SELECT NVL(NULL, 1) AS x) SELECT x FROM q',
    'SELECT CASE WHEN TRUE THEN 1 ELSE HOUR(CURRENT_TIMESTAMP()) END AS x',
    'SELECT 1 AS x WHERE FALSE UNION ALL SELECT IFNULL(NULL, 2) AS x',
    'SELECT (SELECT LOG10(100) AS x) AS result',
    'SELECT VAR_POP(x) AS v FROM VALUES (1), (2) AS t(x)',
    'SELECT NTILE(2) OVER (ORDER BY x) AS bucket FROM VALUES (1), (2) AS t(x)',
  ]) {
    for (const dryRun of [false, true]) {
      assert.equal((await execute(extended, query, dryRun)).status, 200);
      await assert.rejects(execute(strict, query, dryRun), { errorName: 'OntologyQueryFailed' });
    }
  }
  const response = await execute(strict, "SELECT 'POW(2,3)' AS text, POWER(2,3) AS `POW`", false);
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer())).rows, [{ text: 'POW(2,3)', POW: 8 }]);
  await assertOntologySqlParameterTransport((query, options) =>
    SqlQueries.executeOntology(extended, { query, ontologyIdentifier: model.rid, ...options }, { preview: true }), true);
});

function asyncSqlMeasurementModel() {
  const model = deleteProbe();
  model.objectTypes.Measurement = {
    apiName: 'Measurement',
    displayName: 'Measurement',
    pluralDisplayName: 'Measurements',
    primaryKey: 'id',
    titleProperty: 'id',
    status: 'ACTIVE',
    visibility: 'NORMAL',
    properties: {
      id: { dataType: { type: 'string' }, displayName: 'Id' },
      reading: { dataType: { type: 'long' }, displayName: 'Reading' },
      amount: { dataType: { type: 'decimal', precision: 22, scale: 3 }, displayName: 'Amount' },
      observed: { dataType: { type: 'timestamp' }, displayName: 'Observed' },
    },
  };
  return model;
}

test('Async SQL Queries v2 (ID 51-54) contract matches across three official TypeScript clients on Node', async t => {
  const model = asyncSqlMeasurementModel();
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({
    models: [model],
    token,
    seed: false,
    branches: { lab: ASYNC_SQL_LAB_BRANCH },
  });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({ Measurement: [...ASYNC_SQL_MEASUREMENT_ROWS] });
  await assertAsyncSqlClients(t, server.url, model.rid, token, fetch);
});

test('Async SQL Queries v2 (ID 51-54) running, cancel and failure lifecycle matches across three official clients on Node', async t => {
  const model = asyncSqlMeasurementModel();
  const token = randomBytes(32).toString('base64url');
  let pendingGate: { entering: () => void; resume: Promise<void> } | undefined;
  const releases: Array<() => void> = [];
  const gate: AsyncSqlGate = {
    blockNext() {
      const entering = Promise.withResolvers<void>();
      const resume = Promise.withResolvers<void>();
      pendingGate = { entering: entering.resolve, resume: resume.promise };
      releases.push(resume.resolve);
      return { entered: entering.promise, release: resume.resolve };
    },
  };
  const server = await startOsdkServer({
    models: [model],
    token,
    seed: false,
    branches: { lab: ASYNC_SQL_LAB_BRANCH },
    asyncSql: {
      resultWaitMs: 400,
      defer: async () => {
        if (!pendingGate) return;
        const active = pendingGate;
        pendingGate = undefined;
        active.entering();
        await active.resume;
      },
    },
  });
  t.after(async () => {
    for (const release of releases) release();
    await server.close();
  });
  server.stores.get(model.id)!.replaceAll({ Measurement: [...ASYNC_SQL_MEASUREMENT_ROWS] });
  await assertAsyncSqlLifecycleClients(t, server.url, token, fetch, gate);
});
