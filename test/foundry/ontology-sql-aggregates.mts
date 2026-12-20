import assert from 'node:assert/strict';
import type { ExecuteOntologySqlQueryRequest } from '@osdk/foundry.sqlqueries';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';

type Bindings = Omit<ExecuteOntologySqlQueryRequest, 'query'>;
type Call = (query: string, options: Bindings) => Promise<Response>;

export async function assertOntologySqlAggregates(call: Call) {
  const read = async (query: string, options: Bindings = {}) => {
    const response = await call(query, options);
    const { schema, rows } = decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()), { strictTypes: true });
    return { schema, types: schema.map(field => field.type), rows };
  };
  const readTyped = async (query: string, options: Bindings = {}) => {
    const { types, rows } = await read(query, options);
    return { types, rows };
  };

  // Core ungrouped aggregates across integer, floating, decimal, boolean, string, date,
  // timestamp, array, struct, and untyped NULL inputs — including empty input (WHERE FALSE).
  const coreSource = ` FROM VALUES
    (1Y, 10S, 100, 9007199254740992L, 1.5F, 2.5D, CAST(1.25 AS DECIMAL(6,2)), TRUE, 'beta', DATE '2024-01-10', TIMESTAMP '2024-01-10 00:00:00Z', ARRAY(1, 2)),
    (2Y, 20S, 200, 9007199254740993L, 2.5F, 3.5D, CAST(2.75 AS DECIMAL(6,2)), FALSE, 'alpha', DATE '2024-01-05', TIMESTAMP '2024-01-05 12:30:00.000500Z', ARRAY(1, 1)),
    (2Y, NULL, 100, 9007199254740993L, NULL, 3.5D, CAST(1.25 AS DECIMAL(6,2)), NULL, 'gamma', NULL, NULL, ARRAY(2)),
    (NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL)
    AS t(b, s, i, l, f, d, dec, flag, str, dt, ts, arr)`;
  const coreQuery = `SELECT
    COUNT() AS cnt_bare,
    COUNT(*) AS cnt_star,
    COUNT(i) AS cnt_i,
    COUNT(DISTINCT i) AS cnt_di,
    COUNT(NULL) AS cnt_null,
    SUM(b) AS sum_b,
    SUM(s) AS sum_s,
    SUM(i) AS sum_i,
    SUM(DISTINCT i) AS sum_di,
    SUM(l) AS sum_l,
    SUM(f) AS sum_f,
    SUM(d) AS sum_d,
    SUM(DISTINCT d) AS sum_dd,
    SUM(dec) AS sum_dec,
    SUM(DISTINCT dec) AS sum_ddec,
    SUM(NULL) AS sum_null,
    AVG(i) AS avg_i,
    AVG(DISTINCT i) AS avg_di,
    AVG(f) AS avg_f,
    AVG(dec) AS avg_dec,
    AVG(NULL) AS avg_null,
    MIN(b) AS min_b,
    MAX(s) AS max_s,
    MIN(l) AS min_l,
    MAX(l) AS max_l,
    MIN(f) AS min_f,
    MAX(dec) AS max_dec,
    MIN(flag) AS min_flag,
    MAX(flag) AS max_flag,
    MIN(str) AS min_str,
    MAX(str) AS max_str,
    MIN(dt) AS min_dt,
    MAX(ts) AS max_ts,
    MIN(arr) AS min_arr,
    MAX(arr) AS max_arr,
    MIN(NULL) AS min_null,
    STDDEV(d) AS sd_d,
    STDDEV_SAMP(d) AS sds_d,
    STDDEV_POP(d) AS sdp_d` + coreSource;

  const coreTypes = [
    'Int64', 'Int64', 'Int64', 'Int64', 'Int64',
    'Int64', 'Int64', 'Int64', 'Int64', 'Int64',
    'Float64', 'Float64', 'Float64', 'Decimal', 'Decimal', 'Float64',
    'Float64', 'Float64', 'Float64', 'Decimal', 'Float64',
    'Int8', 'Int16', 'Int64', 'Int64', 'Float32', 'Decimal',
    'Bool', 'Bool', 'Utf8', 'Utf8', 'Date32', 'TimestampMicrosecond',
    'List', 'List', 'Null',
    'Float64', 'Float64', 'Float64',
  ];

  for (const empty of [false, true]) {
    const result = await read(coreQuery + (empty ? ' WHERE FALSE' : ''));
    assert.deepEqual(result.types, coreTypes);
    assert.deepEqual([result.schema[13].precision, result.schema[13].scale, result.schema[13].bitWidth], [16, 2, 128]);
    assert.deepEqual([result.schema[14].precision, result.schema[14].scale, result.schema[14].bitWidth], [16, 2, 128]);
    assert.deepEqual([result.schema[19].precision, result.schema[19].scale, result.schema[19].bitWidth], [10, 6, 128]);
    assert.deepEqual([result.schema[26].precision, result.schema[26].scale, result.schema[26].bitWidth], [6, 2, 128]);
    assert.equal(result.schema[33].children[0].type, 'Int32');
    assert.equal(result.rows.length, 1);
    if (empty) {
      assert.deepEqual(result.rows, [{
        cnt_bare: 0, cnt_star: 0, cnt_i: 0, cnt_di: 0, cnt_null: 0,
        sum_b: null, sum_s: null, sum_i: null, sum_di: null, sum_l: null,
        sum_f: null, sum_d: null, sum_dd: null, sum_dec: null, sum_ddec: null, sum_null: null,
        avg_i: null, avg_di: null, avg_f: null, avg_dec: null, avg_null: null,
        min_b: null, max_s: null, min_l: null, max_l: null, min_f: null, max_dec: null,
        min_flag: null, max_flag: null, min_str: null, max_str: null, min_dt: null, max_ts: null,
        min_arr: null, max_arr: null, min_null: null,
        sd_d: null, sds_d: null, sdp_d: null,
      }]);
    } else {
      const row = result.rows[0];
      assert.deepEqual(
        Object.fromEntries(Object.entries(row).filter(([k]) => !k.startsWith('sd'))),
        {
          cnt_bare: 4, cnt_star: 4, cnt_i: 3, cnt_di: 2, cnt_null: 0,
          sum_b: 5, sum_s: 30, sum_i: 400, sum_di: 300, sum_l: '27021597764222978',
          sum_f: 4, sum_d: 9.5, sum_dd: 6, sum_dec: '5.25', sum_ddec: '4.00', sum_null: null,
          avg_i: 400 / 3, avg_di: 150, avg_f: 2, avg_dec: '1.750000', avg_null: null,
          min_b: 1, max_s: 20, min_l: '9007199254740992', max_l: '9007199254740993', min_f: 1.5, max_dec: '2.75',
          min_flag: false, max_flag: true, min_str: 'alpha', max_str: 'gamma',
          min_dt: '2024-01-05', max_ts: '2024-01-10T00:00:00.000Z',
          min_arr: [1, 1], max_arr: [2], min_null: null,
        },
      );
      assert.ok(Math.abs(row.sd_d - Math.sqrt(1 / 3)) < 1e-12);
      assert.equal(row.sd_d, row.sds_d);
      assert.ok(Math.abs(row.sdp_d - Math.sqrt(2 / 9)) < 1e-12);
    }
  }
  assert.deepEqual((await read(coreQuery, { dryRun: true })).rows, []);

  // GROUP BY with NULL group, all-NULL value group, HAVING (aggregate & alias),
  // expression grouping, multi-column GROUP BY, ORDER BY NULLS FIRST/LAST, LIMIT & OFFSET.
  const groupedSource = ` FROM VALUES
    ('a', 10), ('a', 20), ('a', NULL),
    ('b', NULL), ('b', NULL),
    ('c', 5),
    (NULL, 7), (NULL, 7), (NULL, NULL)
    AS g(k, v)`;
  const groupedQuery = `SELECT k, COUNT(*) AS cnt, COUNT(v) AS non_null, COUNT(DISTINCT v) AS uniq,
    SUM(v) AS total, AVG(v) AS mean, MIN(v) AS lo, MAX(v) AS hi`
    + groupedSource + ' GROUP BY k ORDER BY k ASC NULLS LAST';
  const groupedTypes = ['Utf8', 'Int64', 'Int64', 'Int64', 'Int64', 'Float64', 'Int32', 'Int32'];
  assert.deepEqual(await readTyped(groupedQuery), {
    types: groupedTypes,
    rows: [
      { k: 'a', cnt: 3, non_null: 2, uniq: 2, total: 30, mean: 15, lo: 10, hi: 20 },
      { k: 'b', cnt: 2, non_null: 0, uniq: 0, total: null, mean: null, lo: null, hi: null },
      { k: 'c', cnt: 1, non_null: 1, uniq: 1, total: 5, mean: 5, lo: 5, hi: 5 },
      { k: null, cnt: 3, non_null: 2, uniq: 1, total: 14, mean: 7, lo: 7, hi: 7 },
    ],
  });
  // Empty input with GROUP BY returns 0 rows while preserving schema.
  assert.deepEqual(await readTyped(`SELECT k, COUNT(*) AS cnt, SUM(v) AS total` + groupedSource + ' WHERE FALSE GROUP BY k'), {
    types: ['Utf8', 'Int64', 'Int64'],
    rows: [],
  });

  // HAVING with aggregate predicate, alias reference, ORDER BY + LIMIT + OFFSET, and bound parameter.
  const havingQuery = `SELECT k, COUNT(*) AS cnt, SUM(v) AS total`
    + groupedSource
    + ' GROUP BY k HAVING cnt >= ? AND SUM(v) IS NOT NULL ORDER BY total DESC, k ASC NULLS FIRST LIMIT 2 OFFSET 0';
  const havingParams: Bindings = { parameters: { type: 'unnamedParameterValues', values: [{ type: 'integer', value: 2 }] } };
  assert.deepEqual(await readTyped(havingQuery, havingParams), {
    types: ['Utf8', 'Int64', 'Int64'],
    rows: [
      { k: 'a', cnt: 3, total: 30 },
      { k: null, cnt: 3, total: 14 },
    ],
  });
  assert.deepEqual((await read(havingQuery, { ...havingParams, dryRun: true })).rows, []);

  // HAVING without GROUP BY on empty and non-empty inputs.
  assert.deepEqual(await readTyped('SELECT COUNT(*) AS c FROM VALUES (1), (2) AS t(x) WHERE FALSE HAVING COUNT(*) = 0'), {
    types: ['Int64'], rows: [{ c: 0 }],
  });
  assert.deepEqual(await readTyped('SELECT COUNT(*) AS c FROM VALUES (1), (2) AS t(x) WHERE FALSE HAVING COUNT(*) > 0'), {
    types: ['Int64'], rows: [],
  });
  assert.deepEqual(await readTyped('SELECT 1 AS ok FROM VALUES (1), (2) AS t(x) HAVING FALSE'), {
    types: ['Int32'], rows: [],
  });
  assert.deepEqual(await readTyped('SELECT 1 AS ok FROM VALUES (1), (2) AS t(x) HAVING TRUE'), {
    types: ['Int32'], rows: [{ ok: 1 }],
  });

  // Multi-column GROUP BY (including NULL vs string 'null' & large BIGINT distinction),
  // expression GROUP BY, and SELECT alias in GROUP BY.
  assert.deepEqual(await readTyped(`SELECT id, tag, COUNT(*) AS n
    FROM VALUES (9007199254740993L, NULL), (9007199254740993L, 'null'), (9007199254740993L, NULL), (9007199254740992L, 'null') AS t(id, tag)
    GROUP BY id, tag ORDER BY id ASC, tag ASC NULLS FIRST`), {
    types: ['Int64', 'Utf8', 'Int64'],
    rows: [
      { id: '9007199254740992', tag: 'null', n: 1 },
      { id: '9007199254740993', tag: null, n: 2 },
      { id: '9007199254740993', tag: 'null', n: 1 },
    ],
  });
  assert.deepEqual(await readTyped(`SELECT UPPER(k) AS uk, COUNT(*) AS n
    FROM VALUES ('a', 1), ('A', 2), ('b', 3) AS t(k, v)
    GROUP BY uk ORDER BY uk`), {
    types: ['Utf8', 'Int64'],
    rows: [{ uk: 'A', n: 2 }, { uk: 'B', n: 1 }],
  });

  // AVG over extreme BIGINT values stays exact in Float64 without Int64 overflow.
  assert.deepEqual(await readTyped(`SELECT AVG(x) AS avg_max
    FROM VALUES (9223372036854775807L), (9223372036854775807L) AS t(x)`), {
    types: ['Float64'],
    rows: [{ avg_max: 9223372036854775807 }],
  });

  // Aggregate + window composition over grouped rows (SUM(SUM(v)) OVER ... and RANK() OVER ...).
  assert.deepEqual(await readTyped(`SELECT k, SUM(v) AS total,
    RANK() OVER (ORDER BY SUM(v) DESC) AS rnk,
    SUM(SUM(v)) OVER (ORDER BY k ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS running_total
    FROM VALUES ('a', 10), ('a', 5), ('b', 15), ('c', 20) AS t(k, v)
    GROUP BY k ORDER BY k`), {
    types: ['Utf8', 'Int64', 'Int32', 'Int64'],
    rows: [
      { k: 'a', total: 15, rnk: 2, running_total: 15 },
      { k: 'b', total: 15, rnk: 2, running_total: 30 },
      { k: 'c', total: 20, rnk: 1, running_total: 50 },
    ],
  });

  // Runtime overflow errors (dryRun succeeds, execution fails with HTTP 500 OntologyQueryFailed).
  for (const sql of [
    'SELECT SUM(x) AS s FROM VALUES (9223372036854775807L), (1L) AS t(x)',
    'SELECT SUM(x) AS s FROM VALUES (-9223372036854775808L), (-1L) AS t(x)',
    "SELECT SUM(CAST('99999999999999999999999999999999999999' AS DECIMAL(38,0))) AS s FROM VALUES (1), (2) AS t(x)",
  ]) {
    assert.deepEqual((await read(sql, { dryRun: true })).rows, [], sql);
    await assert.rejects(call(sql, {}), { statusCode: 500, errorName: 'OntologyQueryFailed' }, sql);
  }

  // Compile-time / syntax / analysis errors (HTTP 400 QueryParseError on both dryRun and execution).
  for (const sql of [
    "SELECT a, COUNT(*) AS c FROM VALUES ('x', 1), ('y', 2) AS t(a, b)",
    "SELECT a, b, COUNT(*) AS c FROM VALUES ('x', 1) AS t(a, b) GROUP BY a",
    "SELECT a, COUNT(*) AS c FROM VALUES ('x', 1) AS t(a, b) GROUP BY a HAVING b > 0",
    "SELECT a, COUNT(*) AS c FROM VALUES ('x', 1) AS t(a, b) GROUP BY a ORDER BY b",
    "SELECT a FROM VALUES ('x') AS t(a) HAVING TRUE",
    "SELECT a, ROW_NUMBER() OVER (ORDER BY b) AS rn FROM VALUES ('x', 1) AS t(a, b) GROUP BY a",
    'SELECT *, COUNT(*) AS c FROM VALUES (1) AS t(a) GROUP BY a',
    'SELECT a FROM VALUES (1) AS t(a) WHERE COUNT(*) > 0',
    'SELECT a FROM VALUES (1) AS t(a) GROUP BY COUNT(*)',
    'SELECT COUNT(*) AS cnt FROM VALUES (1) AS t(a) GROUP BY cnt',
    'SELECT SUM(COUNT(*)) AS nested FROM VALUES (1) AS t(a)',
    'SELECT SUM(ROW_NUMBER() OVER (ORDER BY a)) AS bad FROM VALUES (1) AS t(a)',
    'SELECT a, COUNT(*) AS c FROM VALUES (1) AS t(a) GROUP BY a HAVING 1',
    'SELECT SUM(TRUE) AS s FROM VALUES (1) AS t(a)',
    "SELECT AVG('1') AS a FROM VALUES (1) AS t(x)",
    "SELECT STDDEV(DATE '2024-01-01') AS s FROM VALUES (1) AS t(x)",
    'SELECT SUM(ARRAY(1)) AS s FROM VALUES (1) AS t(x)',
    'SELECT SUM(*) AS s FROM VALUES (1) AS t(a)',
    'SELECT COUNT(DISTINCT *) AS c FROM VALUES (1) AS t(a)',
    'SELECT COUNT(a, b) AS c FROM VALUES (1, 2) AS t(a, b)',
    'SELECT SUM() AS s FROM VALUES (1) AS t(a)',
    'SELECT AVG() AS a FROM VALUES (1) AS t(a)',
    'SELECT MIN(a, b) AS m FROM VALUES (1, 2) AS t(a, b)',
    'SELECT a, COUNT(*) AS c FROM VALUES (1) AS t(a) GROUP BY GROUPING SETS ((a), ())',
    'SELECT COUNT(*) FILTER (WHERE a > 0) AS c FROM VALUES (1) AS t(a)',
  ]) {
    for (const dryRun of [true, false]) {
      await assert.rejects(call(sql, { dryRun }), { statusCode: 400, errorName: 'QueryParseError' }, sql);
    }
  }

  // Explicit Ontology SQL unsupported aggregate boundaries (HTTP 500 OntologyQueryFailed).
  for (const sql of [
    'SELECT COLLECT_LIST(x) AS v FROM VALUES (1), (2) AS t(x)',
    'SELECT COLLECT_SET(x) AS v FROM VALUES (1), (2) AS t(x)',
    'SELECT VARIANCE(x) AS v FROM VALUES (1), (2) AS t(x)',
    'SELECT VAR_SAMP(x) AS v FROM VALUES (1), (2) AS t(x)',
    'SELECT VAR_POP(x) AS v FROM VALUES (1), (2) AS t(x)',
    'SELECT PERCENTILE(x, 0.5) AS v FROM VALUES (1), (2) AS t(x)',
    'SELECT APPROX_PERCENTILE(x, 0.5) AS v FROM VALUES (1), (2) AS t(x)',
    'SELECT BOOL_AND(flag) AS v FROM VALUES (TRUE), (FALSE) AS t(flag)',
    'SELECT BOOL_OR(flag) AS v FROM VALUES (TRUE), (FALSE) AS t(flag)',
    'SELECT a, COUNT(*) AS c FROM VALUES (1) AS t(a) GROUP BY ROLLUP(a)',
    'SELECT a, COUNT(*) AS c FROM VALUES (1) AS t(a) GROUP BY CUBE(a)',
  ]) {
    for (const dryRun of [true, false]) {
      await assert.rejects(call(sql, { dryRun }), { statusCode: 500, errorName: 'OntologyQueryFailed' }, sql);
    }
  }
}
