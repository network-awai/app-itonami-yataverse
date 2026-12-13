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
