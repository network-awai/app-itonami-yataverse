import assert from 'node:assert/strict';
import type { ExecuteOntologySqlQueryRequest, ParameterValue } from '@osdk/foundry.sqlqueries';
import { ARROW_IPC_MIME, decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { FOUNDRY_SQL_BINARY_MIME } from '../../src/foundry-sql-media.mts';

type Bindings = Omit<ExecuteOntologySqlQueryRequest, 'query'>;
type Call = (query: string, options: Bindings) => Promise<Response>;

export async function assertOntologySqlParameterTransport(call: Call, extensions = false) {
  const amount = '90071992547409931234.1250';
  const day = '2024-02-29';
  const timestamp = '1969-12-31T23:59:59.123456Z';
  const fieldRid = 'ri.ontology.main.struct-field.aabbccdd-eeff-4000-8000-112233445566';
  const structure: ParameterValue = { type: 'struct', structElements: [
    { structElementName: { type: 'structFieldKey', value: 'amount' }, structElementValue: { type: 'decimal', value: amount } },
    { structElementName: { type: 'structFieldRid', value: fieldRid }, structElementValue: { type: 'timestamp', value: timestamp } },
    { structElementName: { type: 'structFieldKey', value: 'values' }, structElementValue: {
      type: 'list', elementType: { type: 'short' }, values: [{ type: 'short', value: 7 }, { type: 'null' }],
    } },
  ] };
  const map: ParameterValue = { type: 'map', values: {
    entry: { type: 'long', value: '-9223372036854775808' }, absent: { type: 'null' },
  } };
  const values: ParameterValue[] = [
    { type: 'short', value: -32768 }, { type: 'integer', value: 2147483647 }, { type: 'decimal', value: amount },
    { type: 'date', value: day }, { type: 'list', elementType: { type: 'decimal', precision: 24, scale: 4 }, values: [] },
    { type: 'list', elementType: { type: 'timestamp' }, values: [{ type: 'null' }] }, structure, map,
    { type: 'list', elementType: {
      type: 'struct', fields: [{ name: 'days', type: { type: 'list', elementType: { type: 'date' } } }],
    }, values: [] },
  ];
  const query = 'SELECT ? AS small, ? AS whole, ? AS amount, ? AS calendar, ? AS empty, ? AS clock, ? AS entry, ? AS lookup, ? AS nested';
  const positional: Bindings = { parameters: { type: 'unnamedParameterValues', values } };
  const read = async (query: string, options: Bindings) => {
    const response = await call(query, options);
    assert.equal(response.headers.get('content-type'), FOUNDRY_SQL_BINARY_MIME);
    return decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()), { strictTypes: true });
  };
  const result = await read(query, positional);
  assert.deepEqual(result.schema.map(field => field.type), ['Int16', 'Int32', 'Decimal', 'Date32', 'List', 'List', 'Struct', 'Map', 'List']);
  assert.deepEqual(result.rows, [{
    small: -32768, whole: 2147483647, amount, calendar: day, empty: [], clock: [null],
    entry: { amount, [fieldRid]: timestamp, values: [7, null] },
    lookup: new Map([['entry', '-9223372036854775808'], ['absent', null]]), nested: [],
  }]);
  assert.deepEqual(result.schema[6].children.map(({ name, type }) => [name, type]), [
    ['amount', 'Decimal'], [fieldRid, 'TimestampMicrosecond'], ['values', 'List'],
  ]);
  assert.equal(result.schema[6].children[2].children[0].type, 'Int16');
  assert.equal(result.schema[5].children[0].type, 'TimestampMicrosecond');
  assert.equal(result.schema[4].children[0].type, 'Decimal');
  assert.equal(result.schema[4].children[0].precision, 24);
  assert.equal(result.schema[4].children[0].scale, 4);
  assert.equal(result.schema[8].children[0].children[0].children[0].type, 'Date32');

  const named: Bindings = { parameters: { type: 'namedParameterMapping', mapping: { entry: structure, lookup: map } } };
  if (!extensions) {
    for (const dryRun of [false, true]) {
      for (const expression of [
        "ELEMENT_AT(:lookup, 'entry')", 'MAP_KEYS(:lookup)', 'MAP_VALUES(:lookup)',
        'SIZE(:lookup)', 'CARDINALITY(:lookup)', "TRY_CAST('7' AS INT)", 'NTILE(2) OVER (ORDER BY 1)',
        'COLLECT_LIST(1)', "RLIKE('abc', 'a')", "HOUR(TIMESTAMP '2024-01-01 05:00:00')",
      ]) {
        await assert.rejects(call('SELECT ' + expression + ' AS value', { ...named, dryRun }),
          { errorName: 'OntologyQueryFailed' }, expression);
      }
    }
    const arrays = await read('SELECT SIZE(ARRAY(1,2)) AS n, CARDINALITY(ARRAY(3)) AS m', {});
    assert.deepEqual(arrays.rows, [{ n: 2, m: 1 }]);
  }
  const limits = await read('SELECT CAST(-32768 AS SHORT) AS low, 32767::SHORT AS high, CAST(NULL AS SHORT) AS empty', {});
  assert.deepEqual(limits.schema.map(field => field.type), ['Int16', 'Int16', 'Int16']);
  assert.deepEqual(limits.rows, [{ low: -32768, high: 32767, empty: null }]);
  for (const value of [-32769, 32768]) {
    await assert.rejects(call(`SELECT CAST(${value} AS SHORT)`, {}), { errorName: 'OntologyQueryFailed' });
  }

  const typed = 'STRUCT<Total:DECIMAL(24,4), `At UTC`: TIMESTAMP, Samples:ARRAY<SHORT>>';
  const structSql = `SELECT CAST(? AS ${typed}) AS result, CAST(NULL AS ${typed}) AS empty`;
  const binding: Bindings = { parameters: { type: 'unnamedParameterValues', values: [structure] } };
  const converted = await read(structSql, binding);
  assert.deepEqual(converted.rows, [{ result: { Total: amount, 'At UTC': timestamp, Samples: [7, null] }, empty: null }]);
  for (const field of converted.schema) {
    assert.equal(field.type, 'Struct');
    assert.deepEqual(field.children.map(({ name, type }: { name: string; type: string }) => [name, type]), [
      ['Total', 'Decimal'], ['At UTC', 'TimestampMicrosecond'], ['Samples', 'List'],
    ]);
    assert.equal(field.children[2].children[0].type, 'Int16');
  }
  assert.equal((await read(structSql, { ...binding, dryRun: true })).rowCount, 0);
  const deeper = await read("SELECT CAST(NAMED_STRUCT('v', NAMED_STRUCT('s', '123')) AS STRUCT<X:STRUCT<Y:SHORT>>) AS item", {});
  assert.deepEqual(deeper.rows, [{ item: { X: { Y: 123 } } }]);
  await assert.rejects(call("SELECT CAST(NAMED_STRUCT('n', '32768') AS STRUCT<n:SHORT>)", {}),
    { errorName: 'OntologyQueryFailed' });
  const nested = await read(`SELECT CAST(ARRAY(:entry, NULL) AS ARRAY<${typed}>) AS items`, named);
  assert.deepEqual(nested.rows, [{ items: [converted.rows[0].result, null] }]);
  const rename = await read("SELECT CAST(NAMED_STRUCT('a', '7', 'b', 'hi') AS STRUCT<n:SHORT, txt: STRING>) AS pair", {});
  assert.deepEqual(rename.rows, [{ pair: { n: 7, txt: 'hi' } }]);
  for (const dryRun of [false, true]) {
    for (const target of ['STRUCT<x:INT>', 'STRUCT<x:INT,X:INT,v:INT>', 'STRUCT<Bad INT>', 'STRUCT<>']) {
      await assert.rejects(call(`SELECT CAST(:entry AS ${target})`, { ...named, dryRun }), { statusCode: 400 }, target);
    }
    await assert.rejects(call('SELECT CAST(ARRAY(:entry) AS ARRAY<STRUCT<Only:SHORT>>)', { ...named, dryRun }),
      { statusCode: 400 });
    await assert.rejects(call('SELECT CAST(? AS STRUCT<a:INT,b:INT,c:INT>), :other', { ...binding, dryRun }),
      { errorName: 'QueryParseError' });
    if (!extensions) {
      for (const sql of [
        "SELECT 'a' RLIKE 'a'", "SELECT 'a' NOT REGEXP 'x'", "SELECT 'a' REGEXP 'a'", "SELECT 'a' NOT RLIKE 'x'",
        "SELECT CAST('a' AS BINARY)", 'SELECT NULL::MAP<STRING,INT>',
        'SELECT CAST(NULL AS STRUCT<entry:ARRAY<BINARY>>)', 'SELECT CAST(NULL AS ARRAY<MAP<INT,INT>>)',
      ]) await assert.rejects(call(sql, { dryRun }), { errorName: 'OntologyQueryFailed' }, sql);
    }
  }
  if (extensions) {
    const regexp = await read("SELECT 'ab' RLIKE '^a' AS yes, 'ab' NOT REGEXP '^a' AS no, LENGTH(CAST('abc' AS BINARY)) AS n", {});
    assert.deepEqual(regexp.rows, [{ yes: true, no: false, n: 3 }]);
  }

  const lookup = extensions ? "ELEMENT_AT(:lookup, 'entry')" : ":lookup['entry']";
  const sql = `SELECT (:entry).amount + 0.1250 AS total, ${lookup} AS smallest`;
  const projected = await read(sql, named);
  assert.deepEqual(projected.schema.map(field => field.type), ['Decimal', 'Int64']);
  assert.deepEqual(projected.rows, [{ total: '90071992547409931234.2500', smallest: '-9223372036854775808' }]);
  assert.equal((await read(sql, { ...named, dryRun: true })).rowCount, 0);

  const identity: Bindings = { parameters: { type: 'namedParameterMapping', mapping: {
    Key: { type: 'integer', value: 11 }, key: { type: 'integer', value: 22 },
    'two words': { type: 'string', value: 'quoted value' },
  } } };
  const identities = await read("SELECT :Key AS a, :key AS b, :`two words` AS quoted, :Key AS again, ':Key ?' AS literal", identity);
  assert.deepEqual(identities.schema.map(field => field.type), ['Int32', 'Int32', 'Utf8', 'Int32', 'Utf8']);
  assert.deepEqual(identities.rows, [{ a: 11, b: 22, quoted: 'quoted value', again: 11, literal: ':Key ?' }]);
  assert.deepEqual((await read(
    'DECLARE @local INT = :Key; SELECT @LOCAL AS localValue, :key AS marker', identity,
  )).rows, [{ localValue: 11, marker: 22 }]);
  assert.deepEqual((await read('SELECT :Key AS n LIMIT ALL OFFSET :skip', {
    parameters: { type: 'namedParameterMapping', mapping: {
      Key: { type: 'integer', value: 11 }, skip: { type: 'integer', value: 0 },
    } },
  })).rows, [{ n: 11 }]);
  assert.deepEqual((await read('WITH sample AS (SELECT ? AS one) SELECT one, ? AS two FROM sample /* :unused */', {
    parameters: { type: 'unnamedParameterValues', values: [{ type: 'integer', value: 10 }, { type: 'integer', value: 20 }] },
  })).rows, [{ one: 10, two: 20 }]);

  const unboundOrMixed: [string, Bindings][] = [
    ['SELECT :KEY', identity],
    ['SELECT :missing', {}],
    ['SELECT ?, ?', { parameters: { type: 'unnamedParameterValues', values: [{ type: 'integer', value: 1 }] } }],
    ['SELECT :Key, ?', identity],
  ];
  for (const [query, options] of unboundOrMixed) {
    await assert.rejects(call(query, options), { statusCode: 400, errorName: 'QueryParseError' });
  }
  await assert.rejects(call('SELECT ?', {
    parameters: { type: 'namedParameterMapping', mapping: { ['\0' + '0']: { type: 'integer', value: 1 } } },
  }), { statusCode: 400, errorName: 'InvalidSqlQueryParameter' });

  const invalidPagination: ParameterValue[] = [
    { type: 'null' }, { type: 'boolean', value: true }, { type: 'string', value: '1' },
    { type: 'short', value: 1 }, { type: 'long', value: '1' }, { type: 'double', value: 1 },
    { type: 'integer', value: -1 },
  ];
  for (const value of invalidPagination) {
    const parameters: Bindings['parameters'] = { type: 'unnamedParameterValues', values: [value] };
    await assert.rejects(call('SELECT 1 LIMIT ?', { parameters }), { statusCode: 400, errorName: 'QueryParseError' });
    await assert.rejects(call('SELECT 1 OFFSET ?', { parameters, dryRun: true }), {
      statusCode: 400, errorName: 'QueryParseError',
    });
  }

  const sequence = `WITH sequence AS (
    SELECT 0 AS n UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5
  ) SELECT n FROM sequence ORDER BY n`;
  const computed = await read(sequence + " OFFSET (:skip + LENGTH('🍎')) LIMIT (CAST(:take AS INT) + 1)", {
    parameters: { type: 'namedParameterMapping', mapping: {
      skip: { type: 'integer', value: 1 }, take: { type: 'short', value: 1 },
    } },
  });
  assert.deepEqual(computed.rows, [{ n: 2 }, { n: 3 }]);
  assert.equal(computed.schema[0].type, 'Int32');
  assert.deepEqual((await read(sequence + " LIMIT LENGTH('SPARK')", {})).rows.map(row => row.n), [0, 1, 2, 3, 4]);
  assert.deepEqual((await read(sequence + ' LIMIT CASE WHEN 2 > 1 THEN COALESCE(CAST(NULL AS INT), 2) ELSE 4 END', {})).rows,
    [{ n: 0 }, { n: 1 }]);
  assert.deepEqual((await read(sequence + " LIMIT ABS(-3) - 1 OFFSET MONTH(DATE '2024-02-01')", {})).rows,
    [{ n: 2 }, { n: 3 }]);
  assert.deepEqual((await read('SELECT 1 AS n UNION ALL SELECT 2 ORDER BY n OFFSET (1 + 0) LIMIT (2 - 1)', {})).rows,
    [{ n: 2 }]);
  assert.deepEqual((await read('DECLARE @pad INT = :base; SELECT 1 AS n LIMIT @PAD + 1', {
    parameters: { type: 'namedParameterMapping', mapping: { base: { type: 'integer', value: 1 } } },
  })).rows, [{ n: 1 }]);
  assert.deepEqual((await read(sequence + ' LIMIT (1 + ?) OFFSET ?', {
    parameters: { type: 'unnamedParameterValues', values: [{ type: 'integer', value: 1 }, { type: 'integer', value: 2 }] },
  })).rows, [{ n: 2 }, { n: 3 }]);

  const invalidExpressions = [
    sequence + ' LIMIT ABS(n)',
    sequence + ' OFFSET (SELECT 1)',
    'SELECT 1 LIMIT (2 - 3)',
    'SELECT 1 LIMIT CAST(NULL AS INT)',
    'SELECT 1 LIMIT 1L + 1',
    'SELECT 1 LIMIT (1 / 1)',
    'SELECT 1 LIMIT (2147483647 + 1) - 2147483647',
    'SELECT 1 LIMIT ABS(-2147483648) - 2147483647',
    'SELECT 1 OFFSET (4500 * 2) LIMIT (1000 + 1000)',
  ];
  for (const dryRun of [true, false]) {
    for (const query of invalidExpressions) {
      await assert.rejects(call(query, { rowLimit: 1, dryRun }), { statusCode: 400, errorName: 'QueryParseError' });
    }
  }
  const validation = await read(sequence + ' LIMIT (2 * 2) OFFSET (3 - 2)', { dryRun: true });
  assert.equal(validation.rowCount, 0);

  const exact = await read('SELECT ? AS values', { parameters: { type: 'unnamedParameterValues', values: [{
    type: 'list', elementType: { type: 'decimal', precision: 8, scale: 3 },
    values: [{ type: 'decimal', value: '1.2' }],
  }] } });
  assert.deepEqual(exact.rows, [{ values: ['1.200'] }]);

  const aggregates = await read(`SELECT STDDEV(x) AS sample, STDDEV_SAMP(x) AS alias, STDDEV_POP(x) AS population
    FROM VALUES (1),(NULL),(3) AS stats(x)`, {});
  assert.deepEqual(aggregates.rows, [{ sample: Math.SQRT2, alias: Math.SQRT2, population: 1 }]);
  if (!extensions) {
    for (const fn of ['STDDEV', 'STDDEV_POP', 'STDDEV_SAMP']) {
      for (const dryRun of [true, false]) {
        await assert.rejects(call(`SELECT ${fn}(x) OVER w AS s FROM VALUES (1),(3) AS stats(x) WINDOW w AS (ORDER BY x)`,
          { dryRun }), { statusCode: 500, errorName: 'OntologyQueryFailed' });
      }
    }
  } else {
    const deviations = `SELECT id,
      STDDEV(value) OVER w AS sample,
      STDDEV_SAMP(value) OVER w AS alias,
      STDDEV_POP(value) OVER (ORDER BY id ROWS BETWEEN 1 FOLLOWING AND 2 FOLLOWING) AS future
      FROM VALUES (1,1),(2,NULL),(3,:v),(4,5) AS data(id,value)
      WINDOW w AS (ORDER BY id ROWS BETWEEN 2 PRECEDING AND CURRENT ROW)
      ORDER BY id`;
    const bindings: Bindings = { parameters: {
      type: 'namedParameterMapping', mapping: { v: { type: 'integer', value: 3 } },
    } };
    const emptyStats = await read(deviations.replace('WINDOW w', 'WHERE FALSE WINDOW w'), bindings);
    assert.deepEqual(emptyStats.schema.slice(1).map(field => field.type), ['Float64', 'Float64', 'Float64']);
    assert.deepEqual(emptyStats.rows, []);
    const stats = await read(deviations, bindings);
    assert.deepEqual(stats.schema.slice(1).map(field => field.type), ['Float64', 'Float64', 'Float64']);
    assert.deepEqual(stats.rows, [
      { id: 1, sample: null, alias: null, future: 0 },
      { id: 2, sample: null, alias: null, future: 1 },
      { id: 3, sample: Math.SQRT2, alias: Math.SQRT2, future: 0 },
      { id: 4, sample: Math.SQRT2, alias: Math.SQRT2, future: null },
    ]);
    assert.equal((await read(deviations, { ...bindings, dryRun: true })).rowCount, 0);
  }
  for (const dryRun of [true, false]) {
    for (const arg of ['*', '1, 2', 'DISTINCT 1']) {
      await assert.rejects(call(`SELECT STDDEV(${arg}) OVER ()`, { dryRun }), { statusCode: 400, errorName: 'QueryParseError' });
    }
  }

  const windowQuery = `
    WITH samples AS (
      SELECT 1 AS id, CAST(11 AS SMALLINT) AS value
      UNION ALL SELECT 2, CAST(NULL AS SMALLINT)
      UNION ALL SELECT 3, CAST(33 AS SMALLINT)
      UNION ALL SELECT 4, CAST(44 AS SMALLINT)
    )
    SELECT id,
      NTH_VALUE(value, :position) RESPECT NULLS OVER (ORDER BY id) AS respecting,
      NTH_VALUE(value, :position) IGNORE NULLS OVER (ORDER BY id) AS ignoring,
      NTH_VALUE(value, 1 + 1, TRUE) OVER (ORDER BY id ROWS BETWEEN 1 PRECEDING AND 1 FOLLOWING) AS moving,
      NTH_VALUE(value, 2) OVER (ORDER BY id ROWS BETWEEN 1 FOLLOWING AND 2 FOLLOWING) AS following
    FROM samples ORDER BY id`;
  const windowOptions: Bindings = { parameters: {
    type: 'namedParameterMapping', mapping: { position: { type: 'integer', value: 2 } },
  } };
  const windowed = await read(windowQuery, windowOptions);
  assert.deepEqual(windowed.schema.slice(1).map(field => field.type), ['Int16', 'Int16', 'Int16', 'Int16']);
  assert.deepEqual(windowed.rows, [
    { id: 1, respecting: null, ignoring: null, moving: null, following: 33 },
    { id: 2, respecting: null, ignoring: null, moving: 33, following: 44 },
    { id: 3, respecting: null, ignoring: 33, moving: 44, following: null },
    { id: 4, respecting: null, ignoring: 33, moving: 44, following: null },
  ]);
  assert.equal((await read(windowQuery, { ...windowOptions, dryRun: true })).rowCount, 0);
  await assert.rejects(call('SELECT NTH_VALUE(1, :position) OVER (ORDER BY 1)', {
    dryRun: true, parameters: { type: 'namedParameterMapping', mapping: { position: { type: 'integer', value: 0 } } },
  }), { errorName: 'QueryParseError', statusCode: 400 });

  const zoneLess = await read(`
    SELECT TIMESTAMP_NTZ '1969-12-31 23:59:59.999999' AS civil,
      TIMESTAMP '1969-12-31 23:59:59.999999Z' AS instant,
      CAST('2024-03-10 02:30:00.123400+09:00' AS TIMESTAMP_NTZ) AS wall,
      CAST(CAST(? AS TIMESTAMP) AS TIMESTAMP_NTZ) AS projected,
      ${extensions ? "TRY_CAST('2024-02-30 00:00:00' AS TIMESTAMP_NTZ)" : 'CAST(NULL AS TIMESTAMP_NTZ)'} AS invalid,
      CAST(TIMESTAMP_NTZ '2024-03-10 02:30:00.123400' AS STRING) AS rendered,
      CAST(${extensions ? "HOUR(TIMESTAMP_NTZ '2024-03-10 02:30:00')"
        : "SUBSTR(CAST(TIMESTAMP_NTZ '2024-03-10 02:30:00' AS STRING), 12, 2)"} AS INT) AS hour,
      ARRAY(TIMESTAMP_NTZ '1970-01-01 00:00:00.000001', NULL) AS nested`, {
    parameters: { type: 'unnamedParameterValues', values: [{ type: 'timestamp', value: '2024-03-10T02:30:00.123400+09:00' }] },
  });
  assert.deepEqual(zoneLess.schema.map(field => field.type), [
    'TimestampMicrosecondNTZ', 'TimestampMicrosecond', 'TimestampMicrosecondNTZ', 'TimestampMicrosecondNTZ',
    'TimestampMicrosecondNTZ', 'Utf8', 'Int32', 'List',
  ]);
  assert.equal(zoneLess.schema[7].children[0].type, 'TimestampMicrosecondNTZ');
  assert.deepEqual(zoneLess.rows, [{
    civil: '1969-12-31T23:59:59.999999', instant: '1969-12-31T23:59:59.999999Z', wall: '2024-03-10T02:30:00.123400',
    projected: '2024-03-09T17:30:00.123400', invalid: null, rendered: '2024-03-10 02:30:00.1234', hour: 2,
    nested: ['1970-01-01T00:00:00.000001', null],
  }]);

  const orderedZoneLess = await read(`
    WITH sample AS (
      SELECT 1 AS id, TIMESTAMP_NTZ '1970-01-01 00:00:00.000002' AS local_time
      UNION ALL SELECT 2, TIMESTAMP_NTZ '1969-12-31 23:59:59.999999+01:00'
      UNION ALL SELECT 3, TIMESTAMP_NTZ '1970-01-01 00:00:00.000001'
    )
    SELECT id, local_time FROM sample
    WHERE local_time <= TIMESTAMP_NTZ '1970-01-01 00:00:00.000001' ORDER BY local_time
  `, {});
  assert.deepEqual(orderedZoneLess.rows, [
    { id: 2, local_time: '1969-12-31T23:59:59.999999' },
    { id: 3, local_time: '1970-01-01T00:00:00.000001' },
  ]);
  assert.equal(orderedZoneLess.schema[1].type, 'TimestampMicrosecondNTZ');
  assert.equal((await read("SELECT TIMESTAMP_NTZ '1970-01-01 00:00:00.000001' AS ntz WHERE FALSE", {})).schema[0].type,
    'TimestampMicrosecondNTZ');
  await assert.rejects(call("SELECT TIMESTAMP_NTZ '2024-02-30 00:00:00'", { dryRun: true }), { errorName: 'QueryParseError' });

  const invalid: ParameterValue[] = [
    { type: 'date', value: '2023-02-29' },
    { type: 'decimal', value: '0.00000000000000000000000000000000000000001' },
    { type: 'list', elementType: { type: 'integer' }, values: [{ type: 'string', value: '33' }] },
    { type: 'list', elementType: { type: 'decimal', precision: 8, scale: 2 }, values: [{ type: 'decimal', value: '1.235' }] },
    { type: 'struct', structElements: [
      { structElementName: { type: 'structFieldKey', value: 'Field' }, structElementValue: { type: 'integer', value: 1 } },
      { structElementName: { type: 'structFieldKey', value: 'field' }, structElementValue: { type: 'integer', value: 2 } },
    ] },
  ];
  for (const item of invalid) await assert.rejects(call('SELECT ?', {
    parameters: { type: 'unnamedParameterValues', values: [item] },
  }), { errorName: 'InvalidSqlQueryParameter' });
}

export async function assertOntologySqlMediaNegotiation(
  call: (accept: string | undefined, query: string) => Promise<Response>,
) {
  const cases: [string | undefined, string][] = [
    [undefined, ARROW_IPC_MIME],
    ['*/*', ARROW_IPC_MIME],
    ['application/json', ARROW_IPC_MIME],
    [ARROW_IPC_MIME, ARROW_IPC_MIME],
    ['Application/Octet-Stream', FOUNDRY_SQL_BINARY_MIME],
    ['application/octet-stream;q=0.4, application/*;q=0.7', ARROW_IPC_MIME],
    [ARROW_IPC_MIME + ';q=0, */*;q=0.5', FOUNDRY_SQL_BINARY_MIME],
    [ARROW_IPC_MIME + ';q=0.4, application/octet-stream;q=0.8', FOUNDRY_SQL_BINARY_MIME],
    ['application/octet-stream;version="a,b;c", ' + ARROW_IPC_MIME, ARROW_IPC_MIME],
  ];
  let reference: Uint8Array | undefined;
  for (const [accept, mime] of cases) {
    const response = await call(accept, 'SELECT 41 AS value');
    assert.equal(response.status, 200, accept);
    assert.equal(response.headers.get('content-type'), mime, accept);
    assert.match(response.headers.get('vary') ?? '', /\bAccept\b/i);
    assert.match(response.headers.get('vary') ?? '', /\bOrigin\b/i);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const bytes = new Uint8Array(await response.arrayBuffer());
    reference ??= bytes;
    assert.deepEqual(bytes, reference);
    assert.deepEqual(decodeArrowIpcStream(bytes).rows, [{ value: 41 }]);
  }

  const error = await call(FOUNDRY_SQL_BINARY_MIME, 'SELECT 1 + ');
  assert.equal(error.status, 400);
  assert.match(error.headers.get('content-type') ?? '', /^application\/json/);
  assert.equal((await error.json()).errorName, 'QueryParseError');
}
