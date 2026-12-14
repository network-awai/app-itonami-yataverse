import assert from 'node:assert/strict';
import type { ExecuteOntologySqlQueryRequest } from '@osdk/foundry.sqlqueries';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';

type Bindings = Omit<ExecuteOntologySqlQueryRequest, 'query'>;
type Call = (query: string, options: Bindings) => Promise<Response>;

export async function assertOntologySqlNumeric(call: Call) {
  const read = async (query: string, options: Bindings = {}) => {
    const response = await call(query, options);
    const { schema, rows } = decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()));
    return { types: schema.map(field => field.type), rows };
  };
  // Arrow types follow the expression even for NULLs and empty results.
  const arithmetic = `SELECT 2Y + 3Y AS tiny, 3S - 1Y AS small, ? * 5 AS product,
    2147483647 + 1L AS wide, 5 / 2 AS quotient, 16777217 + 0F AS precise,
    2F + 3F AS single, CAST(NULL AS INT) % 0 AS absent, 3 + NULL AS missing,
    CASE WHEN FALSE THEN 2 / 0 ELSE 1D END AS guarded`;
  const params: Bindings = { parameters: { type: 'unnamedParameterValues', values: [{ type: 'integer', value: 7 }] } };
  const widths = ['Int8', 'Int16', 'Int32', 'Int64', 'Float64', 'Float64', 'Float32', 'Int32', 'Int32', 'Float64'];
  assert.deepEqual(await read(arithmetic, params), {
    types: widths, rows: [{ tiny: 5, small: 2, product: 35, wide: 2147483648, quotient: 2.5,
      precise: 16777217, single: 5, absent: null, missing: null, guarded: 1 }],
  });
  assert.deepEqual(await read(arithmetic + ' WHERE FALSE', params), { types: widths, rows: [] });
  // A condition chooses a value, never its type. The implicit cast belongs
  // inside the branch, before the next operation but after short-circuiting.
  const choice = `SELECT CASE WHEN flag THEN n ELSE 0F END AS searched,
    CASE n WHEN 16777217 THEN n ELSE 0F END AS simple,
    COALESCE(NULL, n, 0F) - 16777216F AS delta, IF(flag, n, 0F) AS selected,
    GREATEST(NULL, n, 0F) AS high, LEAST(n, 16777220F) AS low,
    COALESCE(CAST(NULL AS DECIMAL(4,2)), 7) AS amount,
    CASE WHEN NULL THEN 2.50 WHEN flag THEN 1S ELSE 0.1 END AS scaled,
    CASE WHEN NOT flag THEN 1.25 ELSE 0F END AS approximate,
    CAST(CASE WHEN flag THEN 2 ELSE CAST(1 AS DECIMAL(8,3)) END AS STRING) AS formatted,
    IF(NULL, 1 / 0, 7) AS guarded, COALESCE(3, 1 / 0) AS first_value_only,
    CASE WHEN NOT flag THEN n WHEN NULL THEN 0F END AS absent,
    COALESCE(7, 'unused') AS widened, COALESCE('12', 3) + 1 AS parsed
    FROM (VALUES (TRUE, 16777217)) AS inputs(flag, n)`;
  for (const empty of [false, true]) {
    const response = await call(choice + (empty ? ' WHERE FALSE' : ''), {});
    const { schema, rows } = decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()), { strictTypes: true });
    assert.deepEqual(schema.map(f => f.type === 'Decimal' ? [f.precision, f.scale, f.bitWidth] : f.type), [
      'Float64', 'Float64', 'Float64', 'Float64', 'Float64', 'Float64', [12, 2, 128], [7, 2, 128],
      'Float64', 'Utf8', 'Float64', 'Float64', 'Float64', 'Int64', 'Int64',
    ]);
    assert.deepEqual(rows, empty ? [] : [{
      searched: 16777217, simple: 16777217, delta: 1, selected: 16777217, high: 16777217, low: 16777217,
      amount: '7.00', scaled: '1.00', approximate: 0, formatted: '2.000', guarded: 7,
      first_value_only: 3, absent: null, widened: 7, parsed: 13,
    }]);
  }
  for (const expr of ['CASE WHEN 1 THEN 2 END', 'IF(0, 1, 2)', 'CASE WHEN TRUE THEN 1 ELSE FALSE END',
    'COALESCE(TRUE, 1)', "LEAST('1', 2)", 'GREATEST(MAP_FROM_ARRAYS(ARRAY(1), ARRAY(2)), NULL)']) {
    for (const dryRun of [true, false]) {
      await assert.rejects(call('SELECT ' + expr + ' AS result', { dryRun }),
        { statusCode: 400, errorName: 'QueryParseError' }, expr);
    }
  }
  const predicates = `SELECT NULL IS TRUE AS t, NULL IS NOT FALSE AS nf, NULL <=> NULL AS same,
    NULL IS DISTINCT FROM 1 AS different, '01' IS NOT DISTINCT FROM 1 AS equal,
    1 BETWEEN 2 AND NULL AS below, 3 NOT BETWEEN NULL AND 2 AS above,
    3 BETWEEN 2 AND NULL AS unknown_bound, 1 BETWEEN 2 AND (1 / 0) AS skipped_bound,
    NULLIF('01', 2) AS kept, NULLIF('yes', TRUE) AS nulled, 'no' IN (TRUE, FALSE) AS member,
    CASE 'yes' WHEN TRUE THEN 1 WHEN 2 THEN 2 END AS chosen, 1 IN (1, 'unused') AS found,
    9007199254740993L = 9007199254740992D AS promoted`;
  const flags = ['Bool', 'Bool', 'Bool', 'Bool', 'Bool', 'Bool', 'Bool', 'Bool', 'Bool',
    'Utf8', 'Utf8', 'Bool', 'Int32', 'Bool', 'Bool'];
  assert.deepEqual(await read(predicates), { types: flags, rows: [{
    t: false, nf: true, same: true, different: true, equal: true, below: false, above: true,
    unknown_bound: null, skipped_bound: false, kept: '01', nulled: null, member: true, chosen: 1,
    found: true, promoted: true,
  }] });
  assert.deepEqual(await read(predicates + ' WHERE FALSE'), { types: flags, rows: [] });
  const strings = "(VALUES ('01'),('1'),('002')) AS s(x)";
  for (const source of [
    strings + ' WHERE x = 1', strings + ' WHERE 1 = x', strings + ' WHERE x IN (1, 3)',
    strings + ' JOIN (VALUES (1)) AS n(y) ON x = y',
    '(VALUES (1)) AS n(y) JOIN ' + strings + ' ON y = x',
  ]) {
    const result = await read('SELECT x FROM ' + source + ' ORDER BY x');
    assert.deepEqual(result.rows, [{ x: '01' }, { x: '1' }], source);
  }
  assert.deepEqual((await read("SELECT x FROM (VALUES ('yes'), ('no')) AS s(x) WHERE x IN (SELECT TRUE)")).rows,
    [{ x: 'yes' }]);
  // Reuse the statement with a different binding. A dry run must validate
  // subquery comparison types without polluting the cached expression.
  const bindIn = 'SELECT ? IN (SELECT TRUE) AS member';
  for (const dryRun of [true, false]) {
    for (const expr of ['FALSE = 0', 'NULLIF(1, TRUE)', '1 IN (SELECT TRUE)', 'TRUE BETWEEN 1 AND 2']) {
      await assert.rejects(call('SELECT ' + expr, { dryRun }), { statusCode: 400, errorName: 'QueryParseError' }, expr);
    }
    await assert.rejects(call(bindIn, { dryRun, parameters: params.parameters }), { errorName: 'QueryParseError' });
    const ok = await read(bindIn, { dryRun, parameters: {
      type: 'unnamedParameterValues', values: [{ type: 'boolean', value: true }],
    } });
    assert.deepEqual(ok.rows, dryRun ? [] : [{ member: true }]);
  }
  for (const sql of ["SELECT 1 = '1.5'", "SELECT 1D = '0x01'", "SELECT NULLIF(2, 'bad')",
    "SELECT x FROM (VALUES ('01'), ('bad')) AS s(x) WHERE x = 1",
    "SELECT x FROM (VALUES ('01'), ('bad')) AS s(x) WHERE x IN (1,2)",
    "SELECT x FROM (VALUES ('01'), ('bad')) AS s(x) WHERE x BETWEEN 1 AND 2",
    "SELECT x FROM (VALUES ('01'), ('bad')) AS s(x) JOIN (VALUES (1)) AS n(y) ON x = y"]) {
    assert.deepEqual((await read(sql, { dryRun: true })).rows, []);
    await assert.rejects(call(sql, {}), { statusCode: 500, errorName: 'OntologyQueryFailed' }, sql);
  }
  // A scalar subquery carries its projected type even when no row is produced.
  // Planning must not evaluate a skipped branch or cache its first outer row.
  const scalar = `SELECT (SELECT 7Y WHERE FALSE) AS absent, (SELECT (SELECT 8S)) AS nested,
    CASE WHEN TRUE THEN 4 ELSE (SELECT 1 / 0) END AS skipped,
    (SELECT 16777217) - 16777216F AS delta, (SELECT 'yes') = TRUE AS same`;
  const scalarTypes = ['Int8', 'Int16', 'Float64', 'Float64', 'Bool'];
  assert.deepEqual(await read(scalar), {
    types: scalarTypes, rows: [{ absent: null, nested: 8, skipped: 4, delta: 1, same: true }],
  });
  assert.deepEqual(await read(scalar + ' WHERE FALSE'), { types: scalarTypes, rows: [] });
  assert.deepEqual(await read(`SELECT (SELECT x) AS inherited, (SELECT t.x) AS qualified,
    (SELECT x FROM (VALUES (7Y)) AS s(x)) AS shadowed, EXISTS (SELECT 1 WHERE x = 2) AS present
    FROM (VALUES (1Y),(2Y)) AS t(x) ORDER BY t.x`), {
    types: ['Int8', 'Int8', 'Int8', 'Bool'],
    rows: [
      { inherited: 1, qualified: 1, shadowed: 7, present: false },
      { inherited: 2, qualified: 2, shadowed: 7, present: true },
    ],
  });
  for (const dryRun of [true, false]) {
    for (const expr of ['1 = (SELECT TRUE)', '(SELECT 1) IN (SELECT TRUE)', '(SELECT 1 AS x, 2 AS x)',
      '1 IN (SELECT 1 AS x, 2 AS x)', 'CASE WHEN FALSE THEN (SELECT 1,2) ELSE 0 END']) {
      await assert.rejects(call('SELECT ' + expr + ' WHERE FALSE', { dryRun }),
        { statusCode: 400, errorName: 'QueryParseError' }, expr);
    }
    const sql = 'SELECT (SELECT ?) = TRUE AS ok';
    await assert.rejects(call(sql, { ...params, dryRun }), { errorName: 'QueryParseError' });
    const rebound = await read(sql, { dryRun, parameters: {
      type: 'unnamedParameterValues', values: [{ type: 'boolean', value: true }],
    } });
    assert.deepEqual(rebound.rows, dryRun ? [] : [{ ok: true }]);
  }
  for (const sql of ['SELECT (SELECT 127Y) + 1Y', 'SELECT (SELECT 1 UNION ALL SELECT 2)', "SELECT 1 = (SELECT 'bad')"]) {
    assert.deepEqual((await read(sql, { dryRun: true })).rows, []);
    await assert.rejects(call(sql, {}), { statusCode: 500, errorName: 'OntologyQueryFailed' }, sql);
  }
  const membership = `SELECT NULL IN (SELECT 1 WHERE FALSE) AS absent,
    NULL NOT IN (SELECT 1 LIMIT 0) AS excluded,
    NULL IN (SELECT NULL) AS null_row, NULL NOT IN (SELECT 1) AS nonempty`;
  assert.deepEqual(await read(membership), {
    types: ['Bool', 'Bool', 'Bool', 'Bool'],
    rows: [{ absent: false, excluded: true, null_row: null, nonempty: null }],
  });
  assert.deepEqual((await read(membership, { dryRun: true })).rows, []);
  assert.deepEqual((await read(`SELECT x, NULL IN (SELECT 1 WHERE t.x = 2) AS present,
    NULL NOT IN (SELECT NULL WHERE t.x = 2) AS missing
    FROM (VALUES (1), (2), (3)) AS t(x) ORDER BY x`)).rows, [
    { x: 1, present: false, missing: true },
    { x: 2, present: null, missing: null },
    { x: 3, present: false, missing: true },
  ]);
  assert.deepEqual((await read(`SELECT x FROM (VALUES (CAST(NULL AS INT)), (1)) AS t(x)
    WHERE x NOT IN (SELECT 1 WHERE FALSE) ORDER BY x NULLS LAST`)).rows, [{ x: 1 }, { x: null }]);
  // Resolve set operands by position before deduplication, counting, or sorting.
  const sets = `SELECT 1 AS n, 2.00 AS amount, 16777217 AS precise, TRUE AS flag
    UNION SELECT '01', 2, 16777216F, 'true' ORDER BY precise DESC`;
  const setRows = await read(sets);
  assert.deepEqual(setRows, { types: ['Int64', 'Decimal', 'Float64', 'Bool'], rows: [
    { n: 1, amount: '2.00', precise: 16777217, flag: true },
    { n: 1, amount: '2.00', precise: 16777216, flag: true },
  ] });
  const left = 'SELECT x AS n FROM (VALUES (1), (1), (1), (2), (NULL)) AS a(x)';
  const right = "SELECT y FROM (VALUES ('01'), ('1'), ('10'), (NULL)) AS b(y)";
  for (const [op, values] of Object.entries({
    UNION: [null, 1, 2, 10], 'UNION ALL': [null, null, 1, 1, 1, 1, 1, 2, 10],
    INTERSECT: [null, 1], 'INTERSECT ALL': [null, 1, 1], EXCEPT: [2], 'EXCEPT ALL': [1, 2],
  })) {
    assert.deepEqual(await read(left + ' ' + op + ' ' + right + ' ORDER BY n NULLS FIRST'),
      { types: ['Int64'], rows: values.map(n => ({ n })) }, op);
  }
  assert.deepEqual(await read("SELECT 1 AS n INTERSECT SELECT '2'"), { types: ['Int64'], rows: [] });
  assert.deepEqual(await read("SELECT 1 AS n UNION ALL (SELECT '2' LIMIT 0)"),
    { types: ['Int64'], rows: [{ n: 1 }] });
  assert.deepEqual(await read('SELECT 1 AS n UNION ALL SELECT 2 INTERSECT SELECT 2 LIMIT 0'),
    { types: ['Int32'], rows: [] });
  const mixed = 'SELECT ? AS n UNION SELECT TRUE';
  for (const dryRun of [true, false]) {
    await assert.rejects(call(mixed, { ...params, dryRun }), { statusCode: 400, errorName: 'QueryParseError' });
    assert.deepEqual((await read(mixed, { dryRun, parameters: {
      type: 'unnamedParameterValues', values: [{ type: 'boolean', value: true }],
    } })).rows, dryRun ? [] : [{ n: true }]);
  }
  assert.deepEqual((await read("SELECT 1 AS n UNION ALL SELECT '2' ORDER BY 1 DESC")).rows, [{ n: 2 }, { n: 1 }]);
  for (const dryRun of [true, false]) {
    await assert.rejects(call('SELECT 1 AS n UNION ALL SELECT 2 ORDER BY 2', { dryRun }),
      { statusCode: 400, errorName: 'QueryParseError' });
  }
  assert.deepEqual((await read("SELECT ARRAY(1) AS a UNION SELECT ARRAY('01')")).rows, [{ a: [1] }]);
  await assert.rejects(call("SELECT ARRAY(1) AS a UNION SELECT ARRAY('1.5')", {}),
    { statusCode: 500, errorName: 'OntologyQueryFailed' });
  const invalidSet = "SELECT 1 AS n EXCEPT SELECT '1.5'";
  assert.deepEqual((await read(invalidSet, { dryRun: true })).rows, []);
  await assert.rejects(call(invalidSet, {}), { statusCode: 500, errorName: 'OntologyQueryFailed' });

  // Only numeric values truncate. In ANSI mode decimal *text* cannot be parsed
  // as an integer, including nested values and selected common-type branches.
  for (const expr of [
    "CAST('1.5' AS TINYINT)", "'-2.0'::SHORT", "CAST(' +00.01 ' AS INT)",
    "CAST('9223372036854775807.1' AS BIGINT)", "CAST(ARRAY('1.5') AS ARRAY<INT>)",
    "IF(TRUE, '1.5', 1)", "CASE WHEN FALSE THEN 1 ELSE '-3.0' END",
    "COALESCE(CAST(NULL AS INT), '1.5')", "IF(TRUE, ARRAY('1.5'), ARRAY(1))",
  ]) {
    const sql = 'SELECT ' + expr + ' AS n';
    assert.deepEqual((await read(sql, { dryRun: true })).rows, [], expr);
    await assert.rejects(call(sql, {}), { statusCode: 500, errorName: 'OntologyQueryFailed' }, expr);
  }
  const boundCast = 'SELECT CAST(? AS BIGINT) AS n';
  const bindText = (value: string): Bindings => ({
    parameters: { type: 'unnamedParameterValues', values: [{ type: 'string', value }] },
  });
  await assert.rejects(call(boundCast, bindText('67891.25')), error => {
    assert.equal(error.statusCode, 500);
    assert.equal(error.errorName, 'OntologyQueryFailed');
    assert.doesNotMatch(error.parameters.errorMessage, /67891/);
    return true;
  });
  assert.deepEqual((await read(boundCast, bindText(' +00042 '))).rows, [{ n: 42 }]);
  assert.deepEqual((await read(`SELECT CAST(-1.9 AS INT) AS d, CAST(2.5D AS SHORT) AS f,
    IF(FALSE, '1.5', 1) AS i, CASE WHEN TRUE THEN 2 ELSE '1.5' END AS c,
    COALESCE(3, '1.5') AS first_n, COALESCE(NULL, '1.5', 1, 1.5D) AS wide`)).rows,
    [{ d: -1, f: 2, i: 1, c: 2, first_n: 3, wide: 1.5 }]);

  // DECIMAL(38,10) and DECIMAL(38,20) need 28 integral digits.
  // The fractional input rounds at the new scale, even in reverse order.
  const wide = "CAST('9999999999999999999999999999' AS DECIMAL(38,10))";
  const fraction = "CAST('-0.12345678905000000000' AS DECIMAL(38,20))";
  const large = '9999999999999999999999999999.0000000000';
  for (const empty of [false, true]) {
    const response = await call(`SELECT ${wide} AS n, ${fraction} AS reverse_n
      UNION ALL SELECT ${fraction}, ${wide} ORDER BY n DESC${empty ? ' LIMIT 0' : ''}`, {});
    const { schema, rows } = decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()), { strictTypes: true });
    assert.deepEqual(schema.map(f => [f.type, f.precision, f.scale, f.bitWidth]), [
      ['Decimal', 38, 10, 128], ['Decimal', 38, 10, 128],
    ]);
    assert.deepEqual(rows, empty ? [] : [
      { n: large, reverse_n: '-0.1234567891' }, { n: '-0.1234567891', reverse_n: large },
    ]);
  }
  assert.deepEqual((await read(`SELECT COALESCE(${wide}, ${fraction}) AS n,
    IF(FALSE, CAST(1 AS DECIMAL(38,0)), CAST('-0.50' AS DECIMAL(38,2))) AS whole,
    CASE WHEN TRUE THEN 9223372036854775807L ELSE CAST(0 AS DECIMAL(38,30)) END AS mixed`)).rows,
  [{ n: large, whole: '-1', mixed: '9223372036854775807.000000000000000000' }]);
  // Check each operation before an outer expression can hide an overflow.
  for (const expr of ['(127Y + 1Y) - 1Y', '-32768S - 1S', '50000 * 50000',
    '-(-2147483648) - 1', '1 / 0', '5L % 0L', 'MOD(3,0)', '1D / -0D', '3F % 0F',
    'CAST(42 AS DECIMAL(4,1)) / CAST(0 AS DECIMAL(4,1))']) {
    const query = 'SELECT ' + expr + ' AS result';
    assert.deepEqual((await read(query, { dryRun: true })).rows, []);
    await assert.rejects(call(query, {}), { statusCode: 500, errorName: 'OntologyQueryFailed' }, expr);
  }
  // A literal multiplier must not consume the precision of an entire INT column.
  const decimals = `SELECT x * 2 AS product, -2L * x AS reversed, x * CAST(2 AS INT) AS explicitInt,
    x * n AS fromColumn, d * 2Y AS byteProduct, d / 2S AS divided, 2 + d AS added,
    d + NULL AS absent, NULL * d AS missing, d / NULL AS nullDivisor, NULL / d AS nullDividend,
    MOD(d, 2Y) AS remainder FROM (VALUES (CAST('1.234567891234567890' AS DECIMAL(38,18)),
    2, CAST(1.25 AS DECIMAL(4,2)))) AS inputs(x, n, d)`;
  for (const empty of [false, true]) {
    const response = await call(decimals + (empty ? ' WHERE FALSE' : ''), {});
    const { schema, rows } = decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()), { strictTypes: true });
    assert.deepEqual(schema.map(f => f.type === 'Decimal' ? [f.precision, f.scale, f.bitWidth] : f.type), [
      [38, 16, 128], [38, 16, 128], [38, 7, 128], [38, 7, 128], [8, 2, 128], [8, 6, 128],
      [5, 2, 128], [5, 2, 128], [9, 4, 128], [11, 7, 128], 'Float64', [4, 2, 128],
    ]);
    assert.deepEqual(rows, empty ? [] : [{
      product: '2.4691357824691358', reversed: '-2.4691357824691358', explicitInt: '2.4691358',
      fromColumn: '2.4691358', byteProduct: '2.50', divided: '0.625000', added: '3.25',
      absent: null, missing: null, nullDivisor: null, nullDividend: null, remainder: '1.25',
    }]);
  }
  // For two distinct observations the population deviation is half
  // their distance. The sample deviation is sqrt(2) times that value.
  const deviation = 'SELECT stddev(x) AS sd, stddev_samp(x) AS sample, stddev_pop(x) AS pop FROM ';
  const doubles = ['Float64', 'Float64', 'Float64'];
  const pair = async (source: string, expected: number, options?: Bindings) => {
    const { types, rows } = await read(deviation + source, options);
    assert.deepEqual(types, doubles);
    assert.equal(rows.length, 1);
    for (const [key, factor] of [['sd', Math.SQRT2], ['sample', Math.SQRT2], ['pop', 1]] as const) {
      const value = rows[0][key];
      assert.ok(typeof value === 'number' && Math.abs(value - expected * factor) <= 4 * Number.EPSILON * expected,
        key + ' expected ' + expected * factor + ', got ' + String(value));
    }
  };
  await pair('VALUES (?), (?), (NULL) AS t(x)', 0.5, {
    parameters: { type: 'unnamedParameterValues', values: [
      { type: 'long', value: '9223372036854775806' }, { type: 'long', value: '9223372036854775807' },
    ] },
  });
  await pair(`VALUES (CAST('99999999999999999999.000000000000000001' AS DECIMAL(38,18))),
    (CAST('99999999999999999999.000000000000000003' AS DECIMAL(38,18))) AS t(x)`, 1e-18);
  for (const [x, y, expected] of [
    ['10000000000000000', '10000000000000002', 1],
    ['-1e300', '1e300', 1e300], ['-1e-300', '1e-300', 1e-300], ['1e308', '1e308', 0],
  ] as const) {
    await pair(`VALUES (CAST('${x}' AS DOUBLE)), (CAST('${y}' AS DOUBLE)) AS t(x)`, expected);
  }
  const grouped = `VALUES (1, CAST('9007199254740992' AS BIGINT)), (1, CAST('9007199254740993' AS BIGINT)),
    (1, CAST('9007199254740993' AS BIGINT)), (1, NULL), (2, 0), (3, NULL) AS v(k,x)`;
  assert.deepEqual(await read(deviation.replaceAll('(x)', '(DISTINCT x)') + grouped + ' GROUP BY k ORDER BY k'), {
    types: doubles, rows: [
      { sd: Math.SQRT1_2, sample: Math.SQRT1_2, pop: 0.5 },
      { sd: null, sample: null, pop: 0 }, { sd: null, sample: null, pop: null },
    ],
  });
  assert.deepEqual(await read(deviation + grouped + ' WHERE FALSE'), {
    types: doubles, rows: [{ sd: null, sample: null, pop: null }],
  });

  const next = '9007199254740993';
  assert.deepEqual(await read(`SELECT round(?, 0) AS exact, ceil(?) AS ceiling, floor(-?) AS floored,
    round(CAST(-25 AS BIGINT), -1) AS tens, round(-2.5D, 0) AS halves, round(-12.35D, 1) AS negative,
    round(1.005D, 2) AS positive, round(2.5D, NULL) AS nil, round(2.5D, 400) AS fine,
    round(2.5D, -400) AS coarse, round(15, ?) AS bound`, {
    parameters: { type: 'unnamedParameterValues', values: [
      { type: 'long', value: next }, { type: 'long', value: next }, { type: 'long', value: next },
      { type: 'integer', value: -1 },
    ] },
  }), {
    types: ['Int64', 'Int64', 'Int64', 'Int64', 'Float64', 'Float64', 'Float64', 'Float64', 'Float64', 'Float64', 'Int32'],
    rows: [{ exact: next, ceiling: next, floored: '-' + next, tens: -30, halves: -3, negative: -12.4,
      positive: 1.01, nil: null, fine: 2.5, coarse: 0, bound: 20 }],
  });
  const select = `SELECT abs(i) AS magnitude, ceil(x) AS ceiling, ceiling(x) AS also, floor(x) AS floored,
    mod(i,3) AS remainder, power(x,2) AS squared, round(x,2) AS rounded, sqrt(x) AS root,
    nullif(i,0) AS nulled, if(i>0,i,0) AS chosen, greatest(i,0) AS high, least(i,0) AS low FROM `;
  const types = ['Int32', 'Int64', 'Int64', 'Int64', 'Int32', 'Float64', 'Float64', 'Float64',
    'Int32', 'Int32', 'Int32', 'Int32'];
  const input = '(VALUES (4, CAST(4 AS DOUBLE))) AS t(i,x)';
  assert.deepEqual(await read(select + input + ' WHERE 1=0'), { types, rows: [] });
  assert.deepEqual(await read(select + input), {
    types, rows: [{ magnitude: 4, ceiling: 4, also: 4, floored: 4, remainder: 1, squared: 16,
      rounded: 4, root: 2, nulled: 4, chosen: 4, high: 4, low: 0 }],
  });
  assert.deepEqual(await read(select + '(VALUES (CAST(NULL AS INT), CAST(NULL AS DOUBLE))) AS t(i,x)'), {
    types, rows: [{ magnitude: null, ceiling: null, also: null, floored: null, remainder: null, squared: null,
      rounded: null, root: null, nulled: null, chosen: 0, high: 0, low: 0 }],
  });
  assert.deepEqual(await read(`SELECT round(25, -1) AS up, round(-25, -1) AS down,
    round(5.75F, 1) AS single, round(0.000000000000000000025D, 20) AS tiny`), {
    types: ['Int32', 'Int32', 'Float32', 'Float64'], rows: [{ up: 30, down: -30, single: Math.fround(5.8), tiny: 3e-20 }],
  });
  for (const expr of ['abs(1,2)', 'sqrt()', 'power(1)', 'ceil()', 'floor(1,2)', 'greatest(1)',
    'least()', 'nullif(1)', 'if(true,1)', 'coalesce()']) {
    for (const dryRun of [true, false]) {
      await assert.rejects(call('SELECT ' + expr, { dryRun }), { statusCode: 400, errorName: 'QueryParseError' });
    }
  }
  for (const dryRun of [true, false]) {
    for (const query of ['SELECT round(1.25D, 0.6)', 'SELECT round(1.25D, n) FROM (VALUES (1)) AS t(n)']) {
      await assert.rejects(call(query, { dryRun }), { statusCode: 500, errorName: 'OntologyQueryFailed' });
    }
  }
  for (const expr of ["round(CAST('9223372036854775807' AS BIGINT), -1)", 'round(2147483647, -1)', 'abs(CAST(-2147483648 AS INT))']) {
    await assert.rejects(call('SELECT ' + expr, {}), { errorName: 'OntologyQueryFailed' });
  }
}
