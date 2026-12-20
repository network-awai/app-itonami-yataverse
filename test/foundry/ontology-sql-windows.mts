import assert from 'node:assert/strict';
import type { ExecuteOntologySqlQueryRequest } from '@osdk/foundry.sqlqueries';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';

type Bindings = Omit<ExecuteOntologySqlQueryRequest, 'query'>;
type Call = (query: string, options: Bindings) => Promise<Response>;

export async function assertOntologySqlWindows(call: Call) {
  const read = async (query: string, options: Bindings = {}) => {
    const response = await call(query, options);
    const { schema, rows } = decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()), { strictTypes: true });
    return { schema, types: schema.map(field => field.type), rows };
  };
  const readTyped = async (query: string, options: Bindings = {}) => {
    const { types, rows } = await read(query, options);
    return { types, rows };
  };

  // Ranking functions (ROW_NUMBER, RANK, DENSE_RANK) with PARTITION BY, ties, NULLS FIRST / NULLS LAST,
  // and named WINDOW clause.
  const rankSource = ` FROM VALUES
    (1, 'a', 10),
    (2, 'a', 20),
    (3, 'a', 20),
    (4, 'a', NULL),
    (5, 'b', 5),
    (6, 'b', NULL),
    (7, NULL, 1),
    (8, NULL, 1)
    AS r(id, grp, score)`;
  const rankQuery = `SELECT id, grp, score,
    ROW_NUMBER() OVER asc_last AS rn_asc_last,
    RANK() OVER asc_last AS rnk_asc_last,
    DENSE_RANK() OVER asc_last AS drnk_asc_last,
    RANK() OVER (PARTITION BY grp ORDER BY score DESC NULLS FIRST) AS rnk_desc_first,
    RANK() OVER (PARTITION BY grp ORDER BY score ASC) AS rnk_default_asc,
    RANK() OVER (PARTITION BY grp ORDER BY score DESC) AS rnk_default_desc`
    + rankSource
    + ' WINDOW asc_last AS (PARTITION BY grp ORDER BY score ASC NULLS LAST, id ASC) ORDER BY id';
  const rankTypes = ['Int32', 'Utf8', 'Int32', 'Int32', 'Int32', 'Int32', 'Int32', 'Int32', 'Int32'];

  for (const empty of [false, true]) {
    const result = await read(empty
      ? `SELECT id, grp, score,
        ROW_NUMBER() OVER (PARTITION BY grp ORDER BY score ASC NULLS LAST, id ASC) AS rn_asc_last,
        RANK() OVER (PARTITION BY grp ORDER BY score ASC NULLS LAST, id ASC) AS rnk_asc_last,
        DENSE_RANK() OVER (PARTITION BY grp ORDER BY score ASC NULLS LAST, id ASC) AS drnk_asc_last,
        RANK() OVER (PARTITION BY grp ORDER BY score DESC NULLS FIRST) AS rnk_desc_first,
        RANK() OVER (PARTITION BY grp ORDER BY score ASC) AS rnk_default_asc,
        RANK() OVER (PARTITION BY grp ORDER BY score DESC) AS rnk_default_desc`
        + rankSource + ' WHERE FALSE ORDER BY id'
      : rankQuery);
    assert.deepEqual(result.types, rankTypes);
    assert.deepEqual(result.rows, empty ? [] : [
      { id: 1, grp: 'a', score: 10, rn_asc_last: 1, rnk_asc_last: 1, drnk_asc_last: 1, rnk_desc_first: 4, rnk_default_asc: 2, rnk_default_desc: 3 },
      { id: 2, grp: 'a', score: 20, rn_asc_last: 2, rnk_asc_last: 2, drnk_asc_last: 2, rnk_desc_first: 2, rnk_default_asc: 3, rnk_default_desc: 1 },
      { id: 3, grp: 'a', score: 20, rn_asc_last: 3, rnk_asc_last: 3, drnk_asc_last: 3, rnk_desc_first: 2, rnk_default_asc: 3, rnk_default_desc: 1 },
      { id: 4, grp: 'a', score: null, rn_asc_last: 4, rnk_asc_last: 4, drnk_asc_last: 4, rnk_desc_first: 1, rnk_default_asc: 1, rnk_default_desc: 4 },
      { id: 5, grp: 'b', score: 5, rn_asc_last: 1, rnk_asc_last: 1, drnk_asc_last: 1, rnk_desc_first: 2, rnk_default_asc: 2, rnk_default_desc: 1 },
      { id: 6, grp: 'b', score: null, rn_asc_last: 2, rnk_asc_last: 2, drnk_asc_last: 2, rnk_desc_first: 1, rnk_default_asc: 1, rnk_default_desc: 2 },
      { id: 7, grp: null, score: 1, rn_asc_last: 1, rnk_asc_last: 1, drnk_asc_last: 1, rnk_desc_first: 1, rnk_default_asc: 1, rnk_default_desc: 1 },
      { id: 8, grp: null, score: 1, rn_asc_last: 2, rnk_asc_last: 2, drnk_asc_last: 2, rnk_desc_first: 1, rnk_default_asc: 1, rnk_default_desc: 1 },
    ]);
  }
  assert.deepEqual((await read(rankQuery, { dryRun: true })).rows, []);

  // Ties on single ORDER BY key: RANK skips, DENSE_RANK does not.
  assert.deepEqual(await readTyped(`SELECT id,
    RANK() OVER (ORDER BY score ASC) AS rnk,
    DENSE_RANK() OVER (ORDER BY score ASC) AS drnk
    FROM VALUES (1, 10), (2, 10), (3, 20), (4, 20), (5, 30) AS t(id, score) ORDER BY id`), {
    types: ['Int32', 'Int32', 'Int32'],
    rows: [
      { id: 1, rnk: 1, drnk: 1 },
      { id: 2, rnk: 1, drnk: 1 },
      { id: 3, rnk: 3, drnk: 2 },
      { id: 4, rnk: 3, drnk: 2 },
      { id: 5, rnk: 5, drnk: 3 },
    ],
  });

  // Value functions: LAG, LEAD (with offsets, defaults, widened default types, negative/zero offset,
  // RESPECT/IGNORE NULLS), FIRST_VALUE, LAST_VALUE, NTH_VALUE (with frames & IGNORE NULLS).
  const valueQuery = `SELECT id,
    LAG(val) OVER w AS lag1,
    LAG(val, 1, 0L) OVER w AS lag_wide,
    LAG(val, 1, -1) IGNORE NULLS OVER w AS lag_ign,
    LEAD(val, 1, -9) OVER w AS lead1,
    LEAD(val, 1, -9) IGNORE NULLS OVER w AS lead_ign,
    LAG(val, 0, -1) OVER w AS lag0,
    LAG(val, -1, -1) OVER w AS lag_neg,
    LAG(NULL, 1, 42) OVER w AS lag_null_typed,
    FIRST_VALUE(val) OVER w AS fv_def,
    FIRST_VALUE(val) IGNORE NULLS OVER w AS fv_ign,
    LAST_VALUE(val) OVER full_frame AS lv_full,
    LAST_VALUE(val) IGNORE NULLS OVER full_frame AS lv_full_ign,
    NTH_VALUE(val, 2) OVER full_frame AS nth2,
    NTH_VALUE(val, 2) IGNORE NULLS OVER full_frame AS nth2_ign
    FROM VALUES (1, NULL), (2, 10), (3, NULL), (4, 20), (5, NULL) AS t(id, val)
    WINDOW w AS (ORDER BY id),
           full_frame AS (ORDER BY id ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
    ORDER BY id`;
  const valueTypes = [
    'Int32', 'Int32', 'Int64', 'Int32', 'Int32', 'Int32', 'Int32', 'Int32', 'Int32',
    'Int32', 'Int32', 'Int32', 'Int32', 'Int32', 'Int32',
  ];
  assert.deepEqual(await readTyped(valueQuery), {
    types: valueTypes,
    rows: [
      { id: 1, lag1: null, lag_wide: 0, lag_ign: -1, lead1: 10, lead_ign: 10, lag0: null, lag_neg: 10, lag_null_typed: 42, fv_def: null, fv_ign: null, lv_full: null, lv_full_ign: 20, nth2: 10, nth2_ign: 20 },
      { id: 2, lag1: null, lag_wide: null, lag_ign: -1, lead1: null, lead_ign: 20, lag0: 10, lag_neg: null, lag_null_typed: null, fv_def: null, fv_ign: 10, lv_full: null, lv_full_ign: 20, nth2: 10, nth2_ign: 20 },
      { id: 3, lag1: 10, lag_wide: 10, lag_ign: 10, lead1: 20, lead_ign: 20, lag0: null, lag_neg: 20, lag_null_typed: null, fv_def: null, fv_ign: 10, lv_full: null, lv_full_ign: 20, nth2: 10, nth2_ign: 20 },
      { id: 4, lag1: null, lag_wide: null, lag_ign: 10, lead1: null, lead_ign: -9, lag0: 20, lag_neg: null, lag_null_typed: null, fv_def: null, fv_ign: 10, lv_full: null, lv_full_ign: 20, nth2: 10, nth2_ign: 20 },
      { id: 5, lag1: 20, lag_wide: 20, lag_ign: 20, lead1: -9, lead_ign: -9, lag0: null, lag_neg: -1, lag_null_typed: null, fv_def: null, fv_ign: 10, lv_full: null, lv_full_ign: 20, nth2: 10, nth2_ign: 20 },
    ],
  });
  assert.deepEqual((await read(valueQuery, { dryRun: true })).rows, []);

  // Windowed aggregates (COUNT, COUNT(DISTINCT), SUM, AVG, MIN, MAX) across:
  // - empty OVER (), PARTITION BY only, default RANGE cumulative peers,
  // - ROWS sliding & empty frames, RANGE numeric & DATE offsets, and DECIMAL precision.
  const aggWinQuery = `SELECT id,
    COUNT(*) OVER () AS total_rows,
    COUNT(x) OVER (PARTITION BY grp) AS part_non_null,
    COUNT(DISTINCT x) OVER (PARTITION BY grp) AS part_distinct,
    SUM(x) OVER (PARTITION BY grp ORDER BY k) AS range_peers_sum,
    SUM(x) OVER (PARTITION BY grp ORDER BY id ROWS BETWEEN 1 PRECEDING AND 1 FOLLOWING) AS rows_sliding_sum,
    AVG(x) OVER (PARTITION BY grp ORDER BY id ROWS BETWEEN 1 PRECEDING AND CURRENT ROW) AS rows_moving_avg,
    MIN(x) OVER (PARTITION BY grp ORDER BY id ROWS BETWEEN 2 FOLLOWING AND 3 FOLLOWING) AS future_min,
    COUNT(*) OVER (PARTITION BY grp ORDER BY id ROWS BETWEEN 2 FOLLOWING AND 3 FOLLOWING) AS future_cnt,
    MAX(dec) OVER (PARTITION BY grp ORDER BY k RANGE BETWEEN 1 PRECEDING AND 1 FOLLOWING) AS range_dec_max,
    SUM(dec) OVER (PARTITION BY grp ORDER BY dt RANGE BETWEEN 2 PRECEDING AND CURRENT ROW) AS date_range_sum
    FROM VALUES
      (1, 'a', 1, 10, CAST(1.50 AS DECIMAL(6,2)), DATE '2024-03-01'),
      (2, 'a', 1, 20, CAST(2.50 AS DECIMAL(6,2)), DATE '2024-03-02'),
      (3, 'a', 2, NULL, CAST(3.00 AS DECIMAL(6,2)), DATE '2024-03-04'),
      (4, 'a', 4, 10, CAST(4.00 AS DECIMAL(6,2)), DATE '2024-03-08'),
      (5, 'b', 1, NULL, NULL, DATE '2024-03-01')
      AS t(id, grp, k, x, dec, dt)
    ORDER BY id`;
  const aggWinTypes = [
    'Int32', 'Int64', 'Int64', 'Int64', 'Int64', 'Int64', 'Float64', 'Int32', 'Int64', 'Decimal', 'Decimal',
  ];
  const aggWinResult = await read(aggWinQuery);
  assert.deepEqual(aggWinResult.types, aggWinTypes);
  assert.deepEqual([aggWinResult.schema[9].precision, aggWinResult.schema[9].scale], [6, 2]);
  assert.deepEqual([aggWinResult.schema[10].precision, aggWinResult.schema[10].scale], [16, 2]);
  assert.deepEqual(aggWinResult.rows, [
    { id: 1, total_rows: 5, part_non_null: 3, part_distinct: 2, range_peers_sum: 30, rows_sliding_sum: 30, rows_moving_avg: 10, future_min: 10, future_cnt: 2, range_dec_max: '3.00', date_range_sum: '1.50' },
    { id: 2, total_rows: 5, part_non_null: 3, part_distinct: 2, range_peers_sum: 30, rows_sliding_sum: 30, rows_moving_avg: 15, future_min: 10, future_cnt: 1, range_dec_max: '3.00', date_range_sum: '4.00' },
    { id: 3, total_rows: 5, part_non_null: 3, part_distinct: 2, range_peers_sum: 30, rows_sliding_sum: 30, rows_moving_avg: 20, future_min: null, future_cnt: 0, range_dec_max: '3.00', date_range_sum: '5.50' },
    { id: 4, total_rows: 5, part_non_null: 3, part_distinct: 2, range_peers_sum: 40, rows_sliding_sum: 10, rows_moving_avg: 10, future_min: null, future_cnt: 0, range_dec_max: '4.00', date_range_sum: '4.00' },
    { id: 5, total_rows: 5, part_non_null: 0, part_distinct: 0, range_peers_sum: null, rows_sliding_sum: null, rows_moving_avg: null, future_min: null, future_cnt: 0, range_dec_max: null, date_range_sum: null },
  ]);
  assert.deepEqual((await read(aggWinQuery, { dryRun: true })).rows, []);

  // Bound parameter in LAG/LEAD offset & default, and window function directly in ORDER BY.
  const boundWin = `SELECT id, LAG(v, ?, ?) OVER (ORDER BY id) AS lagged
    FROM VALUES (1, 100), (2, 200), (3, 300) AS t(id, v)
    ORDER BY ROW_NUMBER() OVER (ORDER BY id DESC)`;
  const boundParams: Bindings = {
    parameters: {
      type: 'unnamedParameterValues',
      values: [{ type: 'integer', value: 1 }, { type: 'integer', value: -1 }],
    },
  };
  assert.deepEqual(await readTyped(boundWin, boundParams), {
    types: ['Int32', 'Int32'],
    rows: [
      { id: 3, lagged: 200 },
      { id: 2, lagged: 100 },
      { id: 1, lagged: -1 },
    ],
  });
  assert.deepEqual((await read(boundWin, { ...boundParams, dryRun: true })).rows, []);

  // Runtime errors (dryRun succeeds, execution fails with HTTP 500 OntologyQueryFailed).
  for (const sql of [
    'SELECT SUM(x) OVER () AS s FROM VALUES (9223372036854775807L), (1L) AS t(x)',
    "SELECT SUM(CAST('99999999999999999999999999999999999999' AS DECIMAL(38,0))) OVER () AS s FROM VALUES (1), (2) AS t(x)",
    "SELECT LAG(x, 1, 'bad') OVER (ORDER BY id) AS p FROM VALUES (1, 10), (2, 20) AS t(id, x)",
  ]) {
    assert.deepEqual((await read(sql, { dryRun: true })).rows, [], sql);
    await assert.rejects(call(sql, {}), { statusCode: 500, errorName: 'OntologyQueryFailed' }, sql);
  }

  // Compile-time / syntax / invalid window errors (HTTP 400 QueryParseError on dryRun & execution).
  for (const sql of [
    'SELECT ROW_NUMBER() AS rn FROM VALUES (1) AS t(a)',
    'SELECT LAG(a) AS prev FROM VALUES (1) AS t(a)',
    'SELECT a FROM VALUES (1) AS t(a) WHERE ROW_NUMBER() OVER (ORDER BY a) = 1',
    'SELECT a FROM VALUES (1) AS t(a) GROUP BY ROW_NUMBER() OVER (ORDER BY a)',
    'SELECT a, COUNT(*) AS c FROM VALUES (1) AS t(a) GROUP BY a HAVING ROW_NUMBER() OVER (ORDER BY a) = 1',
    'SELECT a, ROW_NUMBER() OVER (ORDER BY a) AS rn FROM VALUES (1) AS t(a) GROUP BY a HAVING rn = 1',
    'SELECT SUM(ROW_NUMBER() OVER (ORDER BY a)) OVER () AS nested FROM VALUES (1) AS t(a)',
    'SELECT ROW_NUMBER(1) OVER (ORDER BY a) AS rn FROM VALUES (1) AS t(a)',
    'SELECT RANK(a) OVER (ORDER BY a) AS rnk FROM VALUES (1) AS t(a)',
    'SELECT DENSE_RANK(a) OVER (ORDER BY a) AS drnk FROM VALUES (1) AS t(a)',
    'SELECT ROW_NUMBER() OVER () AS rn FROM VALUES (1) AS t(a)',
    'SELECT RANK() OVER (PARTITION BY a) AS rnk FROM VALUES (1) AS t(a)',
    'SELECT DENSE_RANK() OVER () AS drnk FROM VALUES (1) AS t(a)',
    'SELECT ROW_NUMBER() OVER (ORDER BY a ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS rn FROM VALUES (1) AS t(a)',
    'SELECT RANK() OVER (ORDER BY a RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS rnk FROM VALUES (1) AS t(a)',
    'SELECT DENSE_RANK() OVER (ORDER BY a ROWS 1 PRECEDING) AS drnk FROM VALUES (1) AS t(a)',
    'SELECT LAG(a) OVER () AS p FROM VALUES (1) AS t(a)',
    'SELECT LEAD(a) OVER (PARTITION BY a) AS n FROM VALUES (1) AS t(a)',
    'SELECT LAG(a) OVER (ORDER BY a ROWS BETWEEN 1 PRECEDING AND CURRENT ROW) AS p FROM VALUES (1) AS t(a)',
    'SELECT LEAD(a) OVER (ORDER BY a RANGE CURRENT ROW) AS n FROM VALUES (1) AS t(a)',
    'SELECT LAG(a, a) OVER (ORDER BY a) AS p FROM VALUES (1) AS t(a)',
    'SELECT LEAD(a, 1.5) OVER (ORDER BY a) AS n FROM VALUES (1) AS t(a)',
    'SELECT LAG(a, NULL) OVER (ORDER BY a) AS p FROM VALUES (1) AS t(a)',
    'SELECT LAG(1, 1, TRUE) OVER (ORDER BY a) AS p FROM VALUES (1) AS t(a)',
    'SELECT LEAD(ARRAY(1), 1, 0) OVER (ORDER BY a) AS n FROM VALUES (1) AS t(a)',
    "SELECT LAG(a, 1, 0, 'true') OVER (ORDER BY a) AS p FROM VALUES (1) AS t(a)",
    'SELECT NTH_VALUE(a, 0) OVER (ORDER BY a) AS v FROM VALUES (1) AS t(a)',
    'SELECT NTH_VALUE(a, -1) OVER (ORDER BY a) AS v FROM VALUES (1) AS t(a)',
    'SELECT NTH_VALUE(a, 1) OVER () AS v FROM VALUES (1) AS t(a)',
    'SELECT NTH_VALUE(a) OVER (ORDER BY a) AS v FROM VALUES (1) AS t(a)',
    'SELECT FIRST_VALUE() OVER () AS v FROM VALUES (1) AS t(a)',
    'SELECT LAST_VALUE(a, 1) OVER () AS v FROM VALUES (1) AS t(a)',
    'SELECT ROW_NUMBER() IGNORE NULLS OVER (ORDER BY a) AS rn FROM VALUES (1) AS t(a)',
    'SELECT SUM(a) IGNORE NULLS OVER () AS s FROM VALUES (1) AS t(a)',
    'SELECT SUM(a) OVER (ORDER BY a ROWS 1 FOLLOWING) AS s FROM VALUES (1) AS t(a)',
    'SELECT SUM(a) OVER (ORDER BY a RANGE 1 FOLLOWING) AS s FROM VALUES (1) AS t(a)',
    'SELECT SUM(a) OVER (ORDER BY a ROWS BETWEEN CURRENT ROW AND 1 PRECEDING) AS s FROM VALUES (1) AS t(a)',
    'SELECT SUM(a) OVER (ORDER BY a ROWS BETWEEN 1 FOLLOWING AND CURRENT ROW) AS s FROM VALUES (1) AS t(a)',
    'SELECT SUM(a) OVER (ORDER BY a ROWS BETWEEN 1 FOLLOWING AND 1 PRECEDING) AS s FROM VALUES (1) AS t(a)',
    'SELECT SUM(a) OVER (ORDER BY a ROWS BETWEEN UNBOUNDED FOLLOWING AND CURRENT ROW) AS s FROM VALUES (1) AS t(a)',
    'SELECT SUM(a) OVER (ORDER BY a ROWS BETWEEN CURRENT ROW AND UNBOUNDED PRECEDING) AS s FROM VALUES (1) AS t(a)',
    'SELECT SUM(a) OVER (ORDER BY a ROWS 0.5 PRECEDING) AS s FROM VALUES (1) AS t(a)',
    'SELECT SUM(a) OVER (RANGE 1 PRECEDING) AS s FROM VALUES (1) AS t(a)',
    'SELECT SUM(a) OVER (ORDER BY a, b RANGE 1 PRECEDING) AS s FROM VALUES (1, 2) AS t(a, b)',
    'SELECT SUM(a) OVER missing_win AS s FROM VALUES (1) AS t(a)',
    'SELECT SUM(a) OVER w AS s FROM VALUES (1) AS t(a) WINDOW w AS (ORDER BY a), w AS (ORDER BY a)',
    'SELECT SUM(TRUE) OVER () AS s FROM VALUES (1) AS t(a)',
    "SELECT AVG('1') OVER () AS s FROM VALUES (1) AS t(a)",
    'SELECT a, ROW_NUMBER() OVER (ORDER BY a) AS rn FROM VALUES (1) AS t(a) QUALIFY rn = 1',
  ]) {
    for (const dryRun of [true, false]) {
      await assert.rejects(call(sql, { dryRun }), { statusCode: 400, errorName: 'QueryParseError' }, sql);
    }
  }

  // RANGE numeric offset on non-numeric/non-DATE column (HTTP 500 OntologyQueryFailed on dryRun & execution).
  for (const dryRun of [true, false]) {
    await assert.rejects(
      call("SELECT SUM(a) OVER (ORDER BY s RANGE BETWEEN 1 PRECEDING AND CURRENT ROW) AS total FROM VALUES (1, 'x') AS t(a, s)", { dryRun }),
      { statusCode: 500, errorName: 'OntologyQueryFailed' },
    );
  }

  // Explicit Ontology SQL unsupported window boundaries (HTTP 500 OntologyQueryFailed on dryRun & execution).
  for (const sql of [
    'SELECT NTILE(2) OVER (ORDER BY x) AS b FROM VALUES (1), (2) AS t(x)',
    'SELECT STDDEV(x) OVER (ORDER BY x) AS s FROM VALUES (1), (2) AS t(x)',
    'SELECT STDDEV_SAMP(x) OVER (ORDER BY x) AS s FROM VALUES (1), (2) AS t(x)',
    'SELECT STDDEV_POP(x) OVER (ORDER BY x) AS s FROM VALUES (1), (2) AS t(x)',
    'SELECT PERCENT_RANK() OVER (ORDER BY x) AS p FROM VALUES (1), (2) AS t(x)',
    'SELECT CUME_DIST() OVER (ORDER BY x) AS c FROM VALUES (1), (2) AS t(x)',
  ]) {
    for (const dryRun of [true, false]) {
      await assert.rejects(call(sql, { dryRun }), { statusCode: 500, errorName: 'OntologyQueryFailed' }, sql);
    }
  }
}
