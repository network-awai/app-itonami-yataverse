import test from 'node:test';
import assert from 'node:assert/strict';
import type { OntologyModel } from '../../src/osdk/model.mts';
import { OntologyStore } from '../../src/osdk/store.mts';
import { evaluateObjectSet, matches } from '../../src/osdk/query.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';

function employeeModel(): OntologyModel {
  return {
    id: 'perf-hr',
    apiName: 'perf-hr',
    displayName: 'Perf HR',
    rid: 'ri.ontology.main.ontology.perf-hr',
    objectTypes: {
      Employee: {
        apiName: 'Employee',
        displayName: 'Employee',
        pluralDisplayName: 'Employees',
        primaryKey: 'employeeId',
        titleProperty: 'name',
        rid: 'ri.ontology.main.object-type.perf-hr.employee',
        properties: {
          employeeId: { apiName: 'employeeId', displayName: 'Employee ID', dataType: { type: 'string' }, nullable: false },
          name: { apiName: 'name', displayName: 'Name', dataType: { type: 'string' }, nullable: false },
          dept: { apiName: 'dept', displayName: 'Department', dataType: { type: 'string' }, nullable: false },
          level: { apiName: 'level', displayName: 'Level', dataType: { type: 'integer' }, nullable: false },
        },
      },
      Ticket: {
        apiName: 'Ticket',
        displayName: 'Ticket',
        pluralDisplayName: 'Tickets',
        primaryKey: 'ticketNumber',
        titleProperty: 'title',
        rid: 'ri.ontology.main.object-type.perf-hr.ticket',
        properties: {
          ticketNumber: { apiName: 'ticketNumber', displayName: 'Ticket Number', dataType: { type: 'integer' }, nullable: false },
          title: { apiName: 'title', displayName: 'Title', dataType: { type: 'string' }, nullable: false },
          open: { apiName: 'open', displayName: 'Open', dataType: { type: 'boolean' }, nullable: false },
        },
      },
    },
    links: [],
    actionTypes: {},
  };
}

test('OSDK PK fast-path: O(1) lookup without store.all() scan and 100% parity with full scan', async (t) => {
  const model = employeeModel();
  const store = new OntologyStore(model);
  const N = 10_000;
  const employees = Array.from({ length: N }, (_, i) => ({
    employeeId: `emp-${String(i).padStart(5, '0')}`,
    name: `Employee ${i}`,
    dept: i % 2 === 0 ? 'eng' : 'ops',
    level: (i % 7) + 1,
  }));
  const tickets = Array.from({ length: 100 }, (_, i) => ({
    ticketNumber: 1000 + i,
    title: `Ticket ${i}`,
    open: i % 2 === 0,
  }));
  store.replaceAll({ Employee: employees, Ticket: tickets });

  // Spy on store.all to prove PK eq queries never perform a full scan
  let allCalls = 0;
  const origAll = store.all.bind(store);
  store.all = (typeName: string) => {
    allCalls += 1;
    return origAll(typeName);
  };

  const ctx = { store, temporary: new Map() };
  const fullScan = (typeName: string, where: Record<string, any>) =>
    origAll(typeName).filter((row) => matches(where, row, model.objectTypes[typeName]));

  const cases: Array<{ type: string; where: Record<string, any> }> = [
    { type: 'Employee', where: { type: 'eq', field: 'employeeId', value: 'emp-07531' } },
    { type: 'Employee', where: { type: 'eq', field: 'employeeId', value: 'emp-missing' } },
    { type: 'Employee', where: { type: 'eq', propertyIdentifier: { type: 'primaryKeyProperty' }, value: 'emp-00042' } },
    {
      type: 'Employee',
      where: {
        type: 'and',
        value: [
          { type: 'eq', field: 'employeeId', value: 'emp-00042' },
          { type: 'eq', field: 'dept', value: 'eng' },
        ],
      },
    },
    {
      type: 'Employee',
      where: {
        type: 'and',
        value: [
          { type: 'eq', field: 'dept', value: 'ops' },
          { type: 'eq', field: 'employeeId', value: 'emp-00042' },
        ],
      },
    },
    {
      type: 'Employee',
      where: {
        type: 'and',
        value: [
          { type: 'and', value: [{ type: 'eq', field: 'employeeId', value: 'emp-09999' }] },
          { type: 'gte', field: 'level', value: 1 },
        ],
      },
    },
    // Integer PK (both number and numeric string)
    { type: 'Ticket', where: { type: 'eq', field: 'ticketNumber', value: 1042 } },
    { type: 'Ticket', where: { type: 'eq', field: 'ticketNumber', value: '1042' } },
    { type: 'Ticket', where: { type: 'eq', field: 'ticketNumber', value: 999999 } },
    {
      type: 'Ticket',
      where: {
        type: 'and',
        value: [
          { type: 'eq', field: 'ticketNumber', value: 1042 },
          { type: 'eq', field: 'open', value: true },
        ],
      },
    },
  ];

  for (const c of cases) {
    const before = allCalls;
    const fast = evaluateObjectSet(
      { type: 'filter', objectSet: { type: 'base', objectType: c.type }, where: c.where },
      ctx,
    );
    assert.equal(allCalls, before, `expected zero store.all() calls for ${JSON.stringify(c.where)}`);
    const expected = fullScan(c.type, c.where);
    assert.deepEqual(
      fast.hits.map((h) => h.row),
      expected,
      `parity mismatch for ${JSON.stringify(c.where)}`,
    );
  }

  // End-to-end HTTP POST /objects/Employee/search at N=10,000
  const token = 'pk-fast-path-test-token-0123456789abcdef';
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  server.stores.get('perf-hr')!.replaceAll({ Employee: employees, Ticket: tickets });

  const res = await fetch(new URL('/api/v2/ontologies/perf-hr/objects/Employee/search', server.url), {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      where: { type: 'eq', field: 'employeeId', value: 'emp-08888' },
    }),
  });
  assert.equal(res.status, 200);
  const body = await res.json() as { data: Array<Record<string, unknown>>; totalCount: string };
  assert.equal(body.totalCount, '1');
  assert.equal(body.data.length, 1);
  assert.equal(body.data[0].employeeId, 'emp-08888');
  assert.equal(body.data[0].name, 'Employee 8888');
});
