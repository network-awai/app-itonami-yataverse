import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createClient, createPlatformClient } from '@osdk/client';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import { decodeArrowIpcStream, encodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { fromMakerIr } from '../../src/osdk/model.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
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
  const server = await startOsdkServer({ models: [model], token, seed: false });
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
  const server = await startOsdkServer({ models: [model], token, seed: false, interfaces: [{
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
  const server = await startOsdkServer({ models: [model], token, seed: false });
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
