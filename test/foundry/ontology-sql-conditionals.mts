import assert from 'node:assert/strict';
import type { ExecuteOntologySqlQueryRequest } from '@osdk/foundry.sqlqueries';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';

type Bindings = Omit<ExecuteOntologySqlQueryRequest, 'query'>;
type Call = (query: string, options: Bindings) => Promise<Response>;

export async function assertOntologySqlConditionals(call: Call) {
  const read = async (query: string, options: Bindings = {}) => {
    const response = await call(query, options);
    const { schema, rows } = decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()), { strictTypes: true });
    return { schema, types: schema.map(field => field.type), rows };
  };

  // CASE (searched & simple), COALESCE, NULLIF, IF, GREATEST, LEAST with NULL propagation,
  // short-circuiting, cross-type promotion, and container ordering.
  const branches = `SELECT CASE NULL WHEN NULL THEN 1 ELSE 2 END AS simple_null,
    CASE WHEN FALSE THEN 1 WHEN NULL THEN 2 END AS omitted_else,
    CASE WHEN TRUE THEN 1 ELSE 1 / 0 END AS short_searched,
    CASE 1 WHEN 1 THEN 'ok' WHEN 1 / 0 THEN 'boom' END AS short_simple,
    CASE WHEN flag THEN DATE '2024-01-01' ELSE TIMESTAMP '2024-01-02 00:00:00Z' END AS temporal_case,
    CASE WHEN flag THEN ARRAY(1) ELSE ARRAY(2L) END AS list_case,
    CASE WHEN flag THEN CAST(NULL AS INT) ELSE CAST(NULL AS BIGINT) END AS null_widened,
    COALESCE(42) AS single_coalesce,
    COALESCE(NULL, NULL, 'hit', 'skip') AS multi_coalesce,
    COALESCE(CAST(NULL AS DATE), NULL) AS typed_null_coalesce,
    COALESCE(NULL, NULL) AS untyped_null_coalesce,
    NULLIF(5, 5) AS nullif_eq,
    NULLIF(5, 6) AS nullif_neq,
    NULLIF(CAST(NULL AS INT), 1) AS nullif_null_left,
    NULLIF(1, NULL) AS nullif_null_right,
    NULLIF(1, '01') AS nullif_coerced,
    NULLIF(ARRAY(1, 2), ARRAY(1, 2)) AS nullif_arr_eq,
    NULLIF(ARRAY(1, 2), ARRAY(1, 3)) AS nullif_arr_neq,
    IF(TRUE, 1, 1 / 0) AS if_true,
    IF(FALSE, 1 / 0, 2) AS if_false,
    IF(NULL, 1 / 0, 3) AS if_null,
    IF(FALSE, ARRAY(1), ARRAY(2L)) AS if_list,
    GREATEST(NULL, 'b', 'a', 'c') AS max_str,
    LEAST(NULL, 'b', 'a', 'c') AS min_str,
    GREATEST(FALSE, TRUE, NULL) AS max_bool,
    LEAST(FALSE, TRUE, NULL) AS min_bool,
    GREATEST(DATE '2024-01-01', DATE '2024-12-31', NULL) AS max_date,
    LEAST(TIMESTAMP '2024-01-01 00:00:00.000002Z', TIMESTAMP '2024-01-01 00:00:00.000001Z') AS min_ts,
    GREATEST(CAST(1.50 AS DECIMAL(5,2)), 2) AS max_dec,
    GREATEST(9007199254740992L, 9007199254740993L) AS max_long,
    GREATEST(ARRAY(1, 2), ARRAY(1, 10), NULL) AS max_arr,
    LEAST(ARRAY(1, 2), ARRAY(1, 10), NULL) AS min_arr,
    GREATEST(CAST(NULL AS INT), NULL) AS max_all_null,
    LEAST(CAST(NULL AS DATE), NULL) AS min_all_null
    FROM (VALUES (TRUE)) AS inputs(flag)`;
  const branchTypes = [
    'Int32', 'Int32', 'Float64', 'Utf8', 'TimestampMicrosecond', 'List', 'Int64',
    'Int32', 'Utf8', 'Date32', 'Null',
    'Int32', 'Int32', 'Int32', 'Int32', 'Int32', 'List', 'List',
    'Float64', 'Float64', 'Float64', 'List',
    'Utf8', 'Utf8', 'Bool', 'Bool', 'Date32', 'TimestampMicrosecond',
    'Decimal', 'Int64', 'List', 'List', 'Int32', 'Date32',
  ];
  for (const empty of [false, true]) {
    const result = await read(branches + (empty ? ' WHERE FALSE' : ''));
    assert.deepEqual(result.types, branchTypes);
    assert.equal(result.schema[5].children[0].type, 'Int64');
    assert.equal(result.schema[21].children[0].type, 'Int64');
    assert.deepEqual([result.schema[28].precision, result.schema[28].scale, result.schema[28].bitWidth], [12, 2, 128]);
    assert.deepEqual(result.rows, empty ? [] : [{
      simple_null: 2, omitted_else: null, short_searched: 1, short_simple: 'ok',
      temporal_case: '2024-01-01T00:00:00.000Z', list_case: [1], null_widened: null,
      single_coalesce: 42, multi_coalesce: 'hit', typed_null_coalesce: null, untyped_null_coalesce: null,
      nullif_eq: null, nullif_neq: 5, nullif_null_left: null, nullif_null_right: 1, nullif_coerced: null,
      nullif_arr_eq: null, nullif_arr_neq: [1, 2],
      if_true: 1, if_false: 2, if_null: 3, if_list: [2],
      max_str: 'c', min_str: 'a', max_bool: true, min_bool: false,
      max_date: '2024-12-31', min_ts: '2024-01-01T00:00:00.000001Z',
      max_dec: '2.00', max_long: '9007199254740993', max_arr: [1, 10], min_arr: [1, 2],
      max_all_null: null, min_all_null: null,
    }]);
  }
  assert.deepEqual((await read(branches, { dryRun: true })).rows, []);

  // CAST(... AS ...) and :: shorthand across scalar, temporal, decimal, and array types.
  const casts = `SELECT CAST(127 AS BYTE) AS max_byte,
    (-128)::BYTE AS min_byte,
    CAST('127' AS TINYINT) AS str_tiny,
    CAST(-32768 AS SMALLINT) AS min_short,
    '42'::INT::STRING AS chained,
    CAST(9007199254740993L AS STRING) AS long_str,
    CAST(16777217 AS FLOAT) AS rounded_float,
    CAST(16777217 AS FLOAT) = 16777216D AS float_eq_double,
    CAST('1.25' AS DOUBLE) AS str_double,
    CAST('12.345' AS DECIMAL(6, 2)) AS rounded_dec,
    CAST(1 AS BOOLEAN) AS int_true,
    CAST(0 AS BOOLEAN) AS int_false,
    CAST('yes' AS BOOLEAN) AS str_true,
    CAST('no' AS BOOLEAN) AS str_false,
    CAST(TRUE AS INT) AS bool_int,
    CAST(FALSE AS DOUBLE) AS bool_double,
    CAST('2024-02-29' AS DATE) AS leap_date,
    CAST(TIMESTAMP '2024-03-01 12:34:56Z' AS DATE) AS ts_to_date,
    CAST(DATE '2024-03-01' AS TIMESTAMP) AS date_to_ts,
    CAST(CAST(NULL AS INT) AS STRING) AS null_cast,
    CAST(ARRAY('1', NULL, '2') AS ARRAY<BIGINT>) AS arr_cast,
    CAST(ARRAY(1, 2) AS STRING) AS arr_to_str`;
  const castTypes = [
    'Int8', 'Int8', 'Int8', 'Int16', 'Utf8', 'Utf8', 'Float32', 'Bool', 'Float64', 'Decimal',
    'Bool', 'Bool', 'Bool', 'Bool', 'Int32', 'Float64', 'Date32', 'Date32', 'TimestampMicrosecond',
    'Utf8', 'List', 'Utf8',
  ];
  for (const empty of [false, true]) {
    const result = await read(casts + (empty ? ' WHERE FALSE' : ''));
    assert.deepEqual(result.types, castTypes);
    assert.deepEqual([result.schema[9].precision, result.schema[9].scale, result.schema[9].bitWidth], [6, 2, 128]);
    assert.equal(result.schema[20].children[0].type, 'Int64');
    assert.deepEqual(result.rows, empty ? [] : [{
      max_byte: 127, min_byte: -128, str_tiny: 127, min_short: -32768,
      chained: '42', long_str: '9007199254740993',
      rounded_float: 16777216, float_eq_double: true, str_double: 1.25, rounded_dec: '12.35',
      int_true: true, int_false: false, str_true: true, str_false: false,
      bool_int: 1, bool_double: 0,
      leap_date: '2024-02-29', ts_to_date: '2024-03-01', date_to_ts: '2024-03-01T00:00:00.000Z',
      null_cast: null, arr_cast: [1, null, 2], arr_to_str: '[1,2]',
    }]);
  }
  assert.deepEqual((await read(casts, { dryRun: true })).rows, []);

  // Bound parameters with COALESCE / IF / CAST.
  const bound = 'SELECT COALESCE(?, ?, 99) AS chosen, IF(?, CAST(? AS BYTE), 0Y) AS flag_byte';
  const boundParams: Bindings = {
    parameters: {
      type: 'unnamedParameterValues',
      values: [
        { type: 'null' },
        { type: 'integer', value: 17 },
        { type: 'boolean', value: true },
        { type: 'string', value: '120' },
      ],
    },
  };
  assert.deepEqual(await read(bound, boundParams).then(({ types, rows }) => ({ types, rows })), {
    types: ['Int32', 'Int8'],
    rows: [{ chosen: 17, flag_byte: 120 }],
  });
  assert.deepEqual((await read(bound, { ...boundParams, dryRun: true })).rows, []);

  // Compile-time / parse / type errors (HTTP 400 QueryParseError on dryRun and execution).
  for (const expr of [
    "CASE WHEN 'true' THEN 1 END",
    "CASE 1 WHEN TRUE THEN 'a' ELSE 'b' END",
    'CASE WHEN TRUE THEN ARRAY(1) ELSE 1 END',
    'COALESCE()',
    "COALESCE(DATE '2024-01-01', 1)",
    'NULLIF()',
    'NULLIF(1, 2, 3)',
    'IF(TRUE, 1, 2, 3)',
    "IF('true', 1, 2)",
    'GREATEST()',
    'GREATEST(1)',
    'LEAST(1)',
    'GREATEST(ARRAY(1), 1)',
    'LEAST(TRUE, 1)',
    'CAST(1 AS ARRAY<INT>)',
    'CAST(ARRAY(1) AS INT)',
    'CAST(ARRAY(1) AS ARRAY<ARRAY<INT>>)',
    'CAST(1 AS DECIMAL(39, 0))',
    'CAST(1 AS DECIMAL(4, 5))',
  ]) {
    for (const dryRun of [true, false]) {
      await assert.rejects(call('SELECT ' + expr + ' AS v', { dryRun }),
        { statusCode: 400, errorName: 'QueryParseError' }, expr);
    }
  }

  // Runtime CAST overflow / invalid text / invalid calendar errors (dryRun succeeds, execution fails 500).
  for (const expr of [
    'CAST(128 AS BYTE)',
    'CAST(-129 AS TINYINT)',
    'CAST(32768 AS SHORT)',
    'CAST(2147483648L AS INT)',
    "CAST('9223372036854775808' AS BIGINT)",
    'CAST(1e300 AS FLOAT)',
    "CAST('0x10' AS DOUBLE)",
    "CAST('not-a-number' AS DOUBLE)",
    "CAST('maybe' AS BOOLEAN)",
    "CAST('2023-02-29' AS DATE)",
    "CAST('2024-02-30 12:00:00Z' AS DATE)",
    'CAST(123 AS DATE)',
    "CAST('2024-02-30T00:00:00Z' AS TIMESTAMP)",
    'CAST(1000 AS DECIMAL(3, 1))',
    "NULLIF(1, '1.5')",
  ]) {
    const sql = 'SELECT ' + expr + ' AS v';
    assert.deepEqual((await read(sql, { dryRun: true })).rows, [], expr);
    await assert.rejects(call(sql, {}), { statusCode: 500, errorName: 'OntologyQueryFailed' }, expr);
  }

  // Ensure bound parameter values are never echoed in ANSI CAST errors.
  await assert.rejects(call('SELECT CAST(? AS DOUBLE) AS v', {
    parameters: { type: 'unnamedParameterValues', values: [{ type: 'string', value: 'secret-float-99123' }] },
  }), error => {
    assert.equal(error.statusCode, 500);
    assert.equal(error.errorName, 'OntologyQueryFailed');
    assert.doesNotMatch(error.parameters.errorMessage, /99123/);
    return true;
  });

  // Explicit Ontology SQL unsupported boundaries (TRY_CAST, NVL, IFNULL, BINARY/MAP casts).
  for (const expr of [
    "TRY_CAST('1' AS INT)",
    'NVL(NULL, 1)',
    'IFNULL(NULL, 1)',
    "CAST('a' AS BINARY)",
    'CAST(NULL AS MAP<STRING, INT>)',
  ]) {
    for (const dryRun of [true, false]) {
      await assert.rejects(call('SELECT ' + expr + ' AS v', { dryRun }),
        { statusCode: 500, errorName: 'OntologyQueryFailed' }, expr);
    }
  }
}
