import assert from 'node:assert/strict';
import type { ExecuteOntologySqlQueryRequest, ParameterValue } from '@osdk/foundry.sqlqueries';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';

type Bindings = Omit<ExecuteOntologySqlQueryRequest, 'query'>;
type Call = (query: string, options: Bindings) => Promise<Response>;

export async function assertOntologySqlParameterTransport(call: Call) {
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
  const read = async (query: string, options: Bindings) =>
    decodeArrowIpcStream(new Uint8Array(await (await call(query, options)).arrayBuffer()), { strictTypes: true });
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
  const sql = "SELECT (:entry).amount + 0.1250 AS total, ELEMENT_AT(:lookup, 'entry') AS smallest";
  const projected = await read(sql, named);
  assert.deepEqual(projected.schema.map(field => field.type), ['Decimal', 'Int64']);
  assert.deepEqual(projected.rows, [{ total: '90071992547409931234.2500', smallest: '-9223372036854775808' }]);
  assert.equal((await read(sql, { ...named, dryRun: true })).rowCount, 0);

  const exact = await read('SELECT ? AS values', { parameters: { type: 'unnamedParameterValues', values: [{
    type: 'list', elementType: { type: 'decimal', precision: 8, scale: 3 },
    values: [{ type: 'decimal', value: '1.2' }],
  }] } });
  assert.deepEqual(exact.rows, [{ values: ['1.200'] }]);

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
