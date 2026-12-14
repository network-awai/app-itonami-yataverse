import assert from 'node:assert/strict';
import type { ExecuteOntologySqlQueryRequest } from '@osdk/foundry.sqlqueries';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';

type Bindings = Omit<ExecuteOntologySqlQueryRequest, 'query'>;
type Call = (query: string, options: Bindings) => Promise<Response>;

export async function assertOntologySqlStrings(call: Call) {
  const read = async (query: string, options: Bindings = {}) => {
    const response = await call(query, options);
    const { schema, rows } = decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()));
    return { types: schema.map(field => field.type), rows };
  };
  // Only SQL literals are decoded. Markers in escaped text are not bindings.
  const escaped = String.raw`SELECT CAST(' 1\t' AS TINYINT) AS n,
    '\0\b\n\r\t\Z' AS controls, '\101\u3042\U0001F4A1' AS codes,
    '\u005cn' AS once, '\\' AS slash, 'can\'t' AS quoted,
    r'\t\u3042' AS raw_s, R"\n" AS raw_d, 'a''b' AS doubled,
    'x_y' LIKE 'x\_y' AS matched, 'xay' LIKE r'x\_y' AS rejected,
    'a%b' ILIKE 'A\%B' AS percent, 'a_b' LIKE 'a!_b' ESCAPE '!' AS custom`;
  assert.deepEqual((await read(escaped)).rows, [{
    n: 1, controls: '\0\b\n\r\t\x1a', codes: 'Aあ💡', once: '\\n', slash: '\\', quoted: "can't",
    raw_s: '\\t\\u3042', raw_d: '\\n', doubled: "a'b", matched: true, rejected: false, percent: true, custom: true,
  }]);
  assert.deepEqual((await read(escaped, { dryRun: true })).rows, []);
  const marker = String.raw`SELECT CONCAT('a\'? :x ; -- ', :n) AS s`;
  assert.deepEqual((await read(marker, { parameters: { type: 'namedParameterMapping',
    mapping: { n: { type: 'string', value: '\\t' } } } })).rows, [{ s: "a'? :x ; -- \\t" }]);
  for (const query of [String.raw`SELECT 'end\'`, "SELECT r'not closed", 'SELECT R"not closed']) {
    for (const dryRun of [false, true]) {
      await assert.rejects(call(query, { dryRun }), { statusCode: 400, errorName: 'QueryParseError' });
    }
  }
  // Spark uses double quotes for text and backticks for columns. A table or
  // explicit alias still accepts an existing double-quoted identifier.
  const adjacent = 'SELECT "x" AS label, `x` AS item, "a" /* gap */ \'b\' r\'\\n\' AS s, ' +
    '"" AS empty_s, "say \\"hi\\"" AS "greeting", "? :n" AS markers FROM (VALUES (7)) AS t(x)';
  assert.deepEqual((await read(adjacent)).rows, [
    { label: 'x', item: 7, s: 'ab\\n', empty_s: '', greeting: 'say "hi"', markers: '? :n' },
  ]);
  assert.deepEqual((await read(adjacent, { dryRun: true })).rows, []);
  assert.deepEqual((await read('SELECT "abc", \'d\' "e" \'f\'')).rows.map(row => Object.values(row)), [['abc', 'def']]);
  assert.deepEqual((await read('SELECT "left" || ? AS s', { parameters: {
    type: 'unnamedParameterValues', values: [{ type: 'string', value: ' "right"' }],
  } })).rows, [{ s: 'left "right"' }]);
  const select = `SELECT contains(s, 'ell') AS has, concat(s, '!') AS joined,
    length(s) AS n, char_length(s) AS n2, character_length(s) AS n3,
    lower(s) AS lo, upper(s) AS up, trim(s) AS trimmed, replace(s, 'l', 'x') AS changed,
    substr(s, 2, 3) AS part, substring(s, 2, 3) AS part2, startswith(s, 'he') AS prefix,
    url_encode(s) AS enc, url_decode(s) AS dec, regexp_extract(s, '[0-9]+') AS digits,
    regexp_replace(s, '[0-9]+', 'X') AS masked FROM `;
  const types = ['Bool', 'Utf8', 'Int32', 'Int32', 'Int32', 'Utf8', 'Utf8', 'Utf8',
    'Utf8', 'Utf8', 'Utf8', 'Bool', 'Utf8', 'Utf8', 'Utf8', 'Utf8'];
  const sample = {
    has: true, joined: 'hello123!', n: 8, n2: 8, n3: 8, lo: 'hello123', up: 'HELLO123',
    trimmed: 'hello123', changed: 'hexxo123', part: 'ell', part2: 'ell', prefix: true,
    enc: 'hello123', dec: 'hello123', digits: '123', masked: 'helloX',
  };
  assert.deepEqual(await read(select + "(VALUES ('hello123')) AS t(s) WHERE 1=0"), { types, rows: [] });
  assert.deepEqual(await read(select + '(VALUES (CAST(NULL AS STRING))) AS t(s)'), {
    types, rows: [Object.fromEntries(Object.keys(sample).map(key => [key, null]))],
  });
  assert.deepEqual(await read(select + "(VALUES ('hello123')) AS t(s)"), { types, rows: [sample] });
  assert.deepEqual(await read(`WITH t AS (SELECT upper('ok') AS s)
    SELECT contains(s, 'X') AS has, regexp_extract(s, 'X') AS digits FROM t WHERE 1=0`),
    { types: ['Bool', 'Utf8'], rows: [] });
  // Patterns with captures keep Spark's first-group default. Explicit indices always win.
  const groups = await read(`SELECT regexp_extract(?, ?) AS digits,
    regexp_extract('abc123', 'abc([0-9]+)') AS captured, regexp_extract('abc123', 'abc([0-9]+)', 0) AS full,
    regexp_extract('ab', 'a(b)?(z)?', 2) AS optionalGroup,
    regexp_extract('abc', '[0-9]+') AS absent, regexp_extract('abc', 'a(?:b)') AS noncapturing,
    regexp_extract('abc', 'a(z)?') AS skippedGroup, replace('abc', 'b') AS removed`, {
    parameters: { type: 'unnamedParameterValues', values: [
      { type: 'string', value: '雪123日45' }, { type: 'string', value: '[0-9]+' },
    ] },
  });
  assert.deepEqual(groups.rows, [{
    digits: '123', captured: '123', full: 'abc123', optionalGroup: '',
    absent: '', noncapturing: 'ab', skippedGroup: '', removed: 'ac',
  }]);
  for (const expr of [
    'upper()', "lower('a', 'b')", 'length()', 'char_length()', "character_length('a', 'b')",
    "startswith('a')", "replace('a')", "replace('x', 'x', 'y', 'z')", "contains('abc')",
    "regexp_extract('a')", "regexp_extract('x', 'x', 0, 1)", "regexp_replace('a', 'x')",
  ]) {
    for (const dryRun of [true, false]) {
      await assert.rejects(call('SELECT ' + expr, { dryRun }), { statusCode: 400, errorName: 'QueryParseError' });
    }
  }
}
