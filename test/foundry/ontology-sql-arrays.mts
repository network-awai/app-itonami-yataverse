import assert from 'node:assert/strict';
import type { ExecuteOntologySqlQueryRequest } from '@osdk/foundry.sqlqueries';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';

type Bindings = Omit<ExecuteOntologySqlQueryRequest, 'query'>;
type Call = (query: string, options: Bindings) => Promise<Response>;

export async function assertOntologySqlArrays(call: Call) {
  const read = async (query: string, options: Bindings = {}) => {
    const response = await call(query, options);
    const { schema, rows } = decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()), { strictTypes: true });
    return { schema, types: schema.map(field => field.type), rows };
  };

  // ARRAY(...) element coercion, common-type widening, empty/null arrays, and nested lists.
  const constructed = `SELECT ARRAY() AS empty,
    ARRAY(NULL, NULL) AS nulls,
    ARRAY(1, NULL, 2L) AS widened,
    ARRAY(16777217, 0F) AS promoted,
    ARRAY(CAST(1.50 AS DECIMAL(5,2)), 7) AS exact,
    ARRAY(1, '01') AS parsed,
    ARRAY(DATE '2024-01-01', TIMESTAMP '2024-01-02 00:00:00Z') AS instants,
    ARRAY(ARRAY(1, NULL), ARRAY(2L)) AS nested`;
  for (const empty of [false, true]) {
    const result = await read(constructed + (empty ? ' WHERE FALSE' : ''));
    assert.deepEqual(result.types, Array(8).fill('List'));
    assert.deepEqual(result.schema.map(field => {
      const child = field.children[0];
      if (child.type === 'Decimal') return [child.precision, child.scale, child.bitWidth];
      if (child.type === 'List') return ['List', child.children[0].type];
      return child.type;
    }), ['Null', 'Null', 'Int64', 'Float64', [12, 2, 128], 'Int64', 'TimestampMicrosecond', ['List', 'Int64']]);
    assert.deepEqual(result.rows, empty ? [] : [{
      empty: [],
      nulls: [null, null],
      widened: [1, null, 2],
      promoted: [16777217, 0],
      exact: ['1.50', '7.00'],
      parsed: [1, 1],
      instants: ['2024-01-01T00:00:00.000Z', '2024-01-02T00:00:00.000Z'],
      nested: [[1, null], [2]],
    }]);
  }
  assert.deepEqual((await read(constructed, { dryRun: true })).rows, []);

  // Sizing (ARRAY_SIZE / SIZE / CARDINALITY), joining (2-arg & 3-arg nullReplacement),
  // 0-based indexing (GET & subscript []), and three-valued ARRAY_CONTAINS.
  const operations = `SELECT ARRAY_SIZE(ARRAY('a', NULL, 'b')) AS asize,
    SIZE(ARRAY(1, 2)) AS sz,
    CARDINALITY(ARRAY()) AS card,
    ARRAY_SIZE(CAST(NULL AS ARRAY<INT>)) AS null_asize,
    SIZE(CAST(NULL AS ARRAY<STRING>)) AS null_sz,
    CARDINALITY(NULL) AS null_card,
    ARRAY_JOIN(ARRAY('a', NULL, 'b'), ',') AS joined_skip,
    ARRAY_JOIN(ARRAY('a', NULL, 'b'), ',', 'N/A') AS joined_fill,
    ARRAY_JOIN(ARRAY(NULL, NULL), '|', '~') AS joined_all_null_fill,
    ARRAY_JOIN(ARRAY(NULL, NULL), '|') AS joined_all_null_skip,
    ARRAY_JOIN(ARRAY(), ',') AS joined_empty,
    ARRAY_JOIN(ARRAY('a', NULL), ',', NULL) AS joined_null_repl,
    ARRAY_JOIN(ARRAY('a'), NULL) AS joined_null_delim,
    ARRAY_JOIN(CAST(NULL AS ARRAY<STRING>), ',') AS joined_null_arr,
    ARRAY_JOIN(ARRAY(1, 2.50), ',') AS joined_decimal,
    ARRAY_JOIN(ARRAY(TRUE, NULL, FALSE), '-', '?') AS joined_bool,
    ARRAY_JOIN(ARRAY(DATE '2024-02-29', NULL), '|', 'none') AS joined_date,
    GET(ARRAY(10, NULL, 30), 0) AS get_first,
    GET(ARRAY(10, NULL, 30), 1) AS get_null_elem,
    GET(ARRAY(10, NULL, 30), -1) AS get_neg,
    GET(ARRAY(10, NULL, 30), 3) AS get_oob,
    GET(ARRAY(10), 4294967296L) AS get_long_wrap,
    GET(ARRAY(10), NULL) AS get_null_idx,
    GET(CAST(NULL AS ARRAY<INT>), 0) AS get_null_arr,
    ARRAY(10, NULL, 30)[0] AS idx_first,
    ARRAY(10, NULL, 30)[1] AS idx_null_elem,
    ARRAY(10, NULL, 30)[2] AS idx_last,
    ARRAY(10, NULL, 30)[-1] AS idx_neg,
    ARRAY(10, NULL, 30)[3] AS idx_oob,
    ARRAY(10, NULL, 30)[0L] AS idx_long,
    ARRAY(10, NULL, 30)[NULL] AS idx_null,
    (CAST(NULL AS ARRAY<INT>))[0] AS idx_null_arr,
    GET(ARRAY(ARRAY('x', 'y'), ARRAY('z'))[0], 1) AS nested_get,
    ARRAY(ARRAY(9007199254740993L))[0][0] AS nested_long`;
  const opTypes = [
    ...Array(6).fill('Int32'),
    ...Array(11).fill('Utf8'),
    ...Array(15).fill('Int32'),
    'Utf8', 'Int64',
  ];
  for (const empty of [false, true]) {
    const result = await read(operations + (empty ? ' WHERE FALSE' : ''));
    assert.deepEqual(result.types, opTypes);
    assert.deepEqual(result.rows, empty ? [] : [{
      asize: 3, sz: 2, card: 0, null_asize: null, null_sz: null, null_card: null,
      joined_skip: 'a,b', joined_fill: 'a,N/A,b', joined_all_null_fill: '~|~', joined_all_null_skip: '',
      joined_empty: '', joined_null_repl: null, joined_null_delim: null, joined_null_arr: null,
      joined_decimal: '1.00,2.50', joined_bool: 'true-?-false', joined_date: '2024-02-29|none',
      get_first: 10, get_null_elem: null, get_neg: null, get_oob: null, get_long_wrap: 10,
      get_null_idx: null, get_null_arr: null,
      idx_first: 10, idx_null_elem: null, idx_last: 30, idx_neg: null, idx_oob: null,
      idx_long: 10, idx_null: null, idx_null_arr: null,
      nested_get: 'y', nested_long: '9007199254740993',
    }]);
  }
  assert.deepEqual((await read(operations, { dryRun: true })).rows, []);

  // Three-valued ARRAY_CONTAINS including cross-type ANSI comparisons and nested containers.
  const membership = `SELECT ARRAY_CONTAINS(ARRAY(1, NULL, 2), 2) AS found,
    ARRAY_CONTAINS(ARRAY(1, NULL), 2) AS unknown,
    ARRAY_CONTAINS(ARRAY(1, 3), 2) AS absent,
    ARRAY_CONTAINS(ARRAY(), 1) AS empty_absent,
    ARRAY_CONTAINS(ARRAY(), NULL) AS empty_null,
    ARRAY_CONTAINS(CAST(NULL AS ARRAY<INT>), 1) AS null_arr,
    ARRAY_CONTAINS(ARRAY(1, 2), NULL) AS null_needle,
    ARRAY_CONTAINS(ARRAY(1, 2), '01') AS coerced_str,
    ARRAY_CONTAINS(ARRAY('yes', 'no'), TRUE) AS coerced_bool,
    ARRAY_CONTAINS(ARRAY(9007199254740993L), 9007199254740992D) AS promoted_float,
    ARRAY_CONTAINS(ARRAY(CAST(1.00 AS DECIMAL(4,2))), 1) AS decimal_eq,
    ARRAY_CONTAINS(ARRAY(ARRAY(1, 2), ARRAY(3, 4)), ARRAY(1, 2)) AS nested_match,
    ARRAY_CONTAINS(ARRAY(ARRAY(1, 2)), ARRAY(1, 10)) AS nested_miss,
    ARRAY_CONTAINS(ARRAY(NAMED_STRUCT('a', 1)), NAMED_STRUCT('a', 1)) AS struct_match,
    ARRAY_CONTAINS(ARRAY(NAMED_STRUCT('a', 1)), NAMED_STRUCT('a', 2)) AS struct_miss`;
  for (const empty of [false, true]) {
    const result = await read(membership + (empty ? ' WHERE FALSE' : ''));
    assert.deepEqual(result.types, Array(15).fill('Bool'));
    assert.deepEqual(result.rows, empty ? [] : [{
      found: true, unknown: null, absent: false, empty_absent: false, empty_null: null,
      null_arr: null, null_needle: null, coerced_str: true, coerced_bool: true,
      promoted_float: true, decimal_eq: true, nested_match: true, nested_miss: false,
      struct_match: true, struct_miss: false,
    }]);
  }
  assert.deepEqual((await read(membership, { dryRun: true })).rows, []);

  // Bound parameter list operations across unnamed and named parameters.
  const bound = `SELECT ARRAY_SIZE(:items) AS n,
    SIZE(:items) AS s,
    CARDINALITY(:items) AS c,
    GET(:items, 0) AS head,
    :items[2] AS tail,
    ARRAY_JOIN(:items, :sep, :fallback) AS joined,
    ARRAY_CONTAINS(:items, 9007199254740993L) AS has_exact`;
  const boundParams: Bindings = {
    parameters: {
      type: 'namedParameterMapping',
      mapping: {
        items: {
          type: 'list',
          elementType: { type: 'long' },
          values: [{ type: 'long', value: '9007199254740993' }, { type: 'null' }, { type: 'long', value: '-7' }],
        },
        sep: { type: 'string', value: '/' },
        fallback: { type: 'string', value: '_' },
      },
    },
  };
  const boundResult = await read(bound, boundParams);
  assert.deepEqual(boundResult.types, ['Int32', 'Int32', 'Int32', 'Int64', 'Int64', 'Utf8', 'Bool']);
  assert.deepEqual(boundResult.rows, [{
    n: 3, s: 3, c: 3, head: '9007199254740993', tail: -7, joined: '9007199254740993/_/-7', has_exact: true,
  }]);
  assert.deepEqual((await read(bound, { ...boundParams, dryRun: true })).rows, []);

  // Compile-time / parse / type errors (HTTP 400 QueryParseError on dryRun and execution).
  for (const expr of [
    'ARRAY(1, TRUE)',
    'ARRAY(DATE \'2024-01-01\', 1)',
    'ARRAY_SIZE()',
    'ARRAY_SIZE(ARRAY(1), 2)',
    'ARRAY_SIZE(1)',
    'SIZE()',
    'SIZE(ARRAY(1), 2)',
    'SIZE(1)',
    'CARDINALITY()',
    'CARDINALITY(ARRAY(1), 2)',
    "CARDINALITY('abc')",
    "ARRAY_JOIN(ARRAY('a'))",
    "ARRAY_JOIN(ARRAY('a'), ',', 'x', 'y')",
    "ARRAY_JOIN(123, ',')",
    "ARRAY_JOIN(ARRAY('a'), 1)",
    "ARRAY_JOIN(ARRAY('a'), ',', 1)",
    "ARRAY_JOIN(ARRAY(ARRAY(1)), ',')",
    "ARRAY_JOIN(ARRAY(NAMED_STRUCT('a', 1)), ',')",
    'ARRAY_CONTAINS()',
    'ARRAY_CONTAINS(ARRAY(1))',
    'ARRAY_CONTAINS(ARRAY(1), 1, 2)',
    'ARRAY_CONTAINS(123, 1)',
    'ARRAY_CONTAINS(ARRAY(1, 2), TRUE)',
    'ARRAY_CONTAINS(CAST(NULL AS ARRAY<INT>), TRUE)',
    'GET(ARRAY(1))',
    'GET(ARRAY(1), 0, 1)',
    'GET(123, 0)',
    'GET(ARRAY(1), 1.5)',
    "GET(ARRAY(1), '0')",
    'GET(ARRAY(1), TRUE)',
    "ARRAY(1)['0']",
    'ARRAY(1)[1.5]',
    'ARRAY(1)[TRUE]',
    '(123)[0]',
  ]) {
    for (const dryRun of [true, false]) {
      await assert.rejects(call('SELECT ' + expr + ' AS v', { dryRun }),
        { statusCode: 400, errorName: 'QueryParseError' }, expr);
    }
  }

  // Runtime ANSI coercion failures (dryRun succeeds, execution fails with HTTP 500 OntologyQueryFailed).
  for (const expr of [
    "ARRAY(1, '1.5')",
    "ARRAY_CONTAINS(ARRAY(1, 2), '1.5')",
    "ARRAY_CONTAINS(ARRAY('02', 'bad'), 1)",
  ]) {
    const sql = 'SELECT ' + expr + ' AS v';
    assert.deepEqual((await read(sql, { dryRun: true })).rows, [], expr);
    await assert.rejects(call(sql, {}), { statusCode: 500, errorName: 'OntologyQueryFailed' }, expr);
  }

  // Explicit Ontology SQL unsupported boundaries (ELEMENT_AT and Map overloads of SIZE/CARDINALITY).
  for (const expr of [
    'ELEMENT_AT(ARRAY(1, 2), 1)',
    'SIZE(MAP_FROM_ARRAYS(ARRAY(1), ARRAY(2)))',
    'CARDINALITY(MAP_FROM_ARRAYS(ARRAY(1), ARRAY(2)))',
  ]) {
    for (const dryRun of [true, false]) {
      await assert.rejects(call('SELECT ' + expr + ' AS v', { dryRun }),
        { statusCode: 500, errorName: 'OntologyQueryFailed' }, expr);
    }
  }
}
