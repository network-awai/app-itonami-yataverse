import assert from 'node:assert/strict';
import type { ExecuteOntologySqlQueryRequest } from '@osdk/foundry.sqlqueries';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';

type Bindings = Omit<ExecuteOntologySqlQueryRequest, 'query'>;
type Call = (query: string, options: Bindings) => Promise<Response>;

export async function assertOntologySqlCalendar(call: Call) {
  const read = async (query: string, options: Bindings = {}) => {
    const response = await call(query, options);
    const { schema, rows } = decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()));
    return { types: schema.map(field => field.type), rows };
  };
  const select = `SELECT date_add(d, 1) AS added, date_sub(d, 1) AS subtracted,
    date_diff(d, DATE '0099-12-31') AS diff, year(d) AS yr, month(d) AS mo,
    day(d) AS dy, quarter(d) AS q, date_format(d, 'yyyy-MM-dd') AS formatted FROM `;
  const types = ['Date32', 'Date32', 'Int32', 'Int32', 'Int32', 'Int32', 'Int32', 'Utf8'];
  assert.deepEqual(await read(select + "(VALUES (DATE '0100-01-01'), (DATE '0099-12-31')) AS t(d)"), {
    types, rows: [
      { added: '0100-01-02', subtracted: '0099-12-31', diff: 1, yr: 100, mo: 1, dy: 1, q: 1, formatted: '0100-01-01' },
      { added: '0100-01-01', subtracted: '0099-12-30', diff: 0, yr: 99, mo: 12, dy: 31, q: 4, formatted: '0099-12-31' },
    ],
  });
  assert.deepEqual(await read(select + "(VALUES (DATE '2024-02-29')) AS t(d) WHERE 1=0"), { types, rows: [] });
  assert.deepEqual(await read(select + "(VALUES (CAST(NULL AS DATE))) AS t(d)"), {
    types, rows: [{ added: null, subtracted: null, diff: null, yr: null, mo: null, dy: null, q: null, formatted: null }],
  });
  assert.deepEqual(await read(`SELECT date_add(?, ?) AS leap, date_sub(?, 1) AS prior,
    date_diff(TIMESTAMP '1970-01-01 00:00:00Z', ?) AS elapsed,
    date_add(TIMESTAMP '2024-03-31 23:30:00-05:30', 0) AS utc`, {
    parameters: { type: 'unnamedParameterValues', values: [
      { type: 'date', value: '2024-02-28' }, { type: 'integer', value: 1 },
      { type: 'date', value: '0001-01-01' }, { type: 'timestamp', value: '1969-12-31T23:59:59.999999Z' },
    ] },
  }), {
    types: ['Date32', 'Date32', 'Int32', 'Date32'],
    rows: [{ leap: '2024-02-29', prior: '0000-12-31', elapsed: 1, utc: '2024-04-01' }],
  });
  assert.deepEqual(await read("SELECT date_diff('2020-01-01','2020-01-02') AS days"), {
    types: ['Int32'], rows: [{ days: -1 }],
  });
  assert.deepEqual(await read("SELECT date_add(DATE '9999-12-31',1) AS future, date_sub(DATE '0000-01-01',1) AS prior"), {
    types: ['Date32', 'Date32'], rows: [{ future: '+010000-01-01', prior: '-000001-12-31' }],
  });
  const clock = await read(`WITH times AS (SELECT CURRENT_TIMESTAMP AS ts FROM (VALUES (1), (2)) AS t(n))
    SELECT ts, current_timestamp() AS again, current_date AS today, CURRENT_DATE() AS also FROM times`);
  assert.deepEqual(clock.types, ['TimestampMicrosecond', 'TimestampMicrosecond', 'Date32', 'Date32']);
  assert.equal(clock.rows.length, 2);
  const ts = clock.rows[0].ts;
  assert.equal(typeof ts, 'string');
  const today = String(ts).slice(0, 10);
  for (const row of clock.rows) assert.deepEqual(row, { ts, again: ts, today, also: today });
  for (const expr of ['year()', 'current_timestamp(1)', "date_add('2022-01-01')", "date_sub('2022-01-01', 1.5)"]) {
    for (const dryRun of [true, false]) {
      await assert.rejects(call('SELECT ' + expr, { dryRun }), { statusCode: 400, errorName: 'QueryParseError' });
    }
  }
}
