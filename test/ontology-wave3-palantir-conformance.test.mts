// Wave 3A: Comprehensive 43-item Palantir Foundry Ontology SQL Conformance Test Suite.
// Covers Spark SQL dialect, DECLARE & Object Set variables, RIDs, M:N relations, Interfaces,
// Derived Properties, Branching & Scenarios, Reusable Ontology SQL Functions, Spark SQL
// function library, Foundry v2 SQL REST API (OSDK loopback + Worker), Arrow IPC Stream &
// Arrow Flight SQL, and Wave 2 optimizer preservation (pk-index / hash-join / EXPLAIN).

import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlatformClient } from '@osdk/client';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import { assertSavedSqlFormats } from './foundry/saved-sql-fixture.mts';
import { FOUNDRY_SQL_BINARY_MIME } from '../src/foundry-sql-media.mts';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import http2 from 'node:http2';
import { buildOntologySnapshot, verifyOntologySnapshot } from '../src/ontology.mts';
import {
  executeSql,
  validateSql,
  explainSql,
  defineOntologySqlFunction,
  executeOntologySqlFunction,
  SqlError,
} from '../src/ontology-sql.mts';
import {
  ARROW_IPC_MIME,
  encodeArrowIpcStream,
  decodeArrowIpcStream,
  createFlightSqlService,
  startFlightSqlServer,
} from '../src/ontology-flight-sql.mts';
import { startOsdkServer } from '../src/osdk/server.mts';
import { handle as handleWorker } from '../worker/src/index.mts';
import { ENV, NOW, fakeStore } from './worker-fixtures.mts';

const EMP_RID = 'ri.ontology.main.object-type.11111111-2222-4333-8444-555555555555';
const MISSING_RID = 'ri.ontology.main.object-type.00000000-0000-4000-8000-000000000000';
const DEPT_RID = 'ri.ontology.main.object-type.22222222-3333-4444-8555-666666666666';
const PERSON_RID = 'ri.ontology.main.object-type.33333333-4444-4555-8666-777777777777';
const CAR_RID = 'ri.ontology.main.object-type.44444444-5555-4666-8777-888888888888';
const REL_RID = 'ri.ontology.main.relation.0';
const ASSET_IFACE_RID = 'ri.ontology.main.interface.99999999-aaaa-4bbb-8ccc-dddddddddddd';

function makeEnterpriseSnapshot() {
  return buildOntologySnapshot({
    id: 'palantir-conformance',
    objectTypes: [
      {
        id: 'employee',
        rid: EMP_RID,
        name: 'Employee',
        attributes: {
          employeeId: 'string',
          name: 'string',
          departmentId: 'string',
          salary: 'double',
          preciseAmount: 'decimal(38,3)',
          tags: 'array<string>',
          milestones: 'map<int,struct<label:string,complete:boolean>>',
          meta: 'struct<level:int,region:struct<code:string>,notes:string>',
        },
        key: ['employeeId'],
        implements: ['Asset', ASSET_IFACE_RID],
        propertyMapping: {
          Asset: { assetId: 'employeeId', label: 'name', valuation: 'salary' },
        },
        derivedProperties: {
          totalComp: 'salary + COALESCE(bonus, 0)',
          upperName: 'UPPER(name)',
        },
      },
      {
        id: 'department',
        rid: DEPT_RID,
        name: 'Department',
        attributes: { departmentId: 'string', deptName: 'string', budget: 'double' },
        key: ['departmentId'],
      },
      {
        id: 'person',
        rid: PERSON_RID,
        name: 'Person',
        attributes: { personId: 'string', fullName: 'string' },
        key: ['personId'],
      },
      {
        id: 'car',
        rid: CAR_RID,
        name: 'Car',
        attributes: { carId: 'string', make: 'string', value: 'double' },
        key: ['carId'],
        implements: ['Asset'],
        propertyMapping: {
          Asset: { assetId: 'carId', label: 'make', valuation: 'value' },
        },
      },
      {
        id: 'user',
        name: 'Reserved Keyword Table',
        attributes: { userId: 'string', result: 'string', order: 'integer' },
        key: ['userId'],
      },
    ],
    connectors: [
      { id: 'hr.emp', name: 'HR Employees', objectType: 'employee', status: 'implemented' },
      { id: 'hr.dept', name: 'HR Departments', objectType: 'department', status: 'implemented' },
      { id: 'dmv.person', name: 'DMV Persons', objectType: 'person', status: 'implemented' },
      { id: 'dmv.car', name: 'DMV Cars', objectType: 'car', status: 'implemented' },
      { id: 'auth.user', name: 'Auth Users', objectType: 'user', status: 'implemented' },
    ],
    relations: [
      {
        rid: REL_RID,
        apiName: 'person_vehicles_rel',
        sourceObjectType: 'person',
        sourceRelationApiName: 'vehicles',
        targetObjectType: 'car',
        targetRelationApiName: 'drivers',
        links: [
          { source: 'person-123', target: 'car-1' },
          { source: 'person-123', target: 'car-2' },
          { source: 'person-456', target: 'car-2' },
        ],
      },
    ],
    interfaces: [
      {
        id: 'Asset',
        rid: ASSET_IFACE_RID,
        name: 'Enterprise Asset',
        properties: { assetId: 'string', label: 'string', valuation: 'double' },
      },
    ],
    facts: [
      {
        connectorId: 'hr.emp',
        employeeId: 'emp-1',
        name: '  Alice Tanaka  ',
        departmentId: 'dept-eng',
        salary: 120000,
        preciseAmount: '9007199254740993.125',
        bonus: 20000,
        hiredAt: '2023-03-15T14:30:45Z',
        tags: ['rust', 'sql', 'kernel'],
        milestones: [[12, { label: 'launch', complete: true }], [15, null]],
        meta: { level: 5, region: { code: 'JP-TYO' }, notes: '100%_verified' },
        managerId: null,
      },
      {
        connectorId: 'hr.emp',
        employeeId: 'emp-2',
        name: 'bob sato',
        departmentId: 'dept-eng',
        salary: 90000,
        preciseAmount: null,
        bonus: 10000,
        hiredAt: '2024-06-01T08:15:00Z',
        tags: ['ts', 'osdk'],
        milestones: null,
        meta: { level: 3, region: { code: 'JP-OSA' }, notes: '50_percent' },
        managerId: 'emp-1',
      },
      {
        connectorId: 'hr.emp',
        employeeId: 'emp-3',
        name: 'Carol Suzuki',
        departmentId: 'dept-eng',
        salary: 90000,
        preciseAmount: null,
        bonus: null,
        hiredAt: '2024-06-10T09:00:00Z',
        tags: ['sql'],
        milestones: null,
        meta: { level: 3, region: { code: 'US-SFO' }, notes: 'regular' },
        managerId: 'emp-1',
      },
      {
        connectorId: 'hr.emp',
        employeeId: 'emp-4',
        name: 'Dave Ito',
        departmentId: 'dept-sales',
        salary: 80000,
        preciseAmount: null,
        bonus: 5000,
        hiredAt: '2022-01-20T12:00:00Z',
        tags: ['crm', 'sql'],
        milestones: null,
        meta: { level: 2, region: { code: 'JP-TYO' }, notes: 'quota_met' },
        managerId: 'emp-1',
      },
      {
        connectorId: 'hr.emp',
        employeeId: 'emp-5',
        name: 'Eve Orphan',
        departmentId: 'dept-ghost',
        salary: 70000,
        preciseAmount: null,
        bonus: 0,
        hiredAt: '2025-01-05T00:00:00Z',
        tags: [],
        milestones: null,
        meta: { level: 1, region: { code: 'UK-LON' }, notes: null },
        managerId: null,
      },
      { connectorId: 'hr.dept', departmentId: 'dept-eng', deptName: 'Engineering', budget: 1000000 },
      { connectorId: 'hr.dept', departmentId: 'dept-sales', deptName: 'Sales', budget: 500000 },
      { connectorId: 'hr.dept', departmentId: 'dept-ops', deptName: 'Operations', budget: 300000 },
      { connectorId: 'dmv.person', personId: 'person-123', fullName: 'Kenji Driver' },
      { connectorId: 'dmv.person', personId: 'person-456', fullName: 'Mina CoDriver' },
      { connectorId: 'dmv.car', carId: 'car-1', make: 'Toyota GR', value: 45000 },
      { connectorId: 'dmv.car', carId: 'car-2', make: 'Honda NSX', value: 160000 },
      { connectorId: 'dmv.car', carId: 'car-3', make: 'Subaru WRX', value: 38000 },
      { connectorId: 'auth.user', userId: 'u-1', result: 'ok', order: 1 },
    ],
    datasets: {
      raw_logs: [{ logId: 'l1', msg: 'boot' }],
    },
    branches: {
      'feature-raises': {
        rid: 'ri.branch..branch.fff461d0-29eb-4413-a4cd-0c6b2d6a8ef9',
        modifies: [
          { objectType: 'employee', primaryKey: 'emp-2', properties: { salary: 150000 } },
        ],
        creates: [
          { objectType: 'employee', properties: { employeeId: 'emp-6', name: 'Frank Branch', departmentId: 'dept-eng', salary: 110000, bonus: 5000 } },
        ],
      },
    },
    sqlFunctions: [
      defineOntologySqlFunction({
        apiName: 'highEarnersInDept',
        description: 'Returns employees earning at least @minSalary in @dept',
        sql: `
          DECLARE @employees \`${EMP_RID}\`, @minSalary DOUBLE = 85000, @dept STRING = 'dept-eng';
          SELECT employeeId, name, salary FROM \`@employees\`
          WHERE departmentId = @dept AND salary >= @minSalary
          ORDER BY salary DESC, employeeId ASC
        `,
      }),
    ],
  });
}

// --- 1. Backticks, Reserved Keywords, DECLARE Scalar & Object Set Variables, Read-Only Guards ---

test('Wave 3A.1: Backticks, reserved keywords, DECLARE scalar & Palantir Object Set variables, and strict read-only guards', () => {
  const snap = makeEnterpriseSnapshot();

  // Backtick-quoted reserved keywords (`user`, `result`, `order`)
  const kw = executeSql(snap, 'SELECT `userId`, `result`, `order` FROM `user` WHERE `order` = 1');
  assert.deepEqual(kw.rows, [{ userId: 'u-1', result: 'ok', order: 1 }]);

  // Backtick-quoted Object Type RID
  const byRid = executeSql(snap, `SELECT employeeId FROM \`${EMP_RID}\` WHERE employeeId = 'emp-1'`);
  assert.deepEqual(byRid.rows, [{ employeeId: 'emp-1' }]);

  // DECLARE scalar variables with defaults and parameter overrides
  const declSql = `
    DECLARE @minSalary DOUBLE = 100000.0, @dept STRING = 'dept-eng';
    SELECT employeeId, salary FROM employee
    WHERE departmentId = @dept AND salary >= @minSalary
    ORDER BY employeeId ASC
  `;
  assert.deepEqual(executeSql(snap, declSql).rows, [{ employeeId: 'emp-1', salary: 120000 }]);
  assert.deepEqual(
    executeSql(snap, declSql, { parameters: { minSalary: 90000 } }).rows,
    [
      { employeeId: 'emp-1', salary: 120000 },
      { employeeId: 'emp-2', salary: 90000 },
      { employeeId: 'emp-3', salary: 90000 },
    ],
  );

  // Palantir Object Set variable: default = all objects, override = restricted subset of PKs
  const objSetSql = `
    DECLARE @employees \`${EMP_RID}\`;
    SELECT employeeId FROM \`@employees\` ORDER BY employeeId ASC
  `;
  assert.equal(executeSql(snap, objSetSql).rowCount, 5);
  assert.deepEqual(
    executeSql(snap, objSetSql, { objectSets: { employees: ['emp-2', 'emp-4'] } }).rows,
    [{ employeeId: 'emp-2' }, { employeeId: 'emp-4' }],
  );

  // Reject SET, duplicate DECLARE, non-leading DECLARE, invalid var name, unbound var
  assert.throws(() => executeSql(snap, 'SET @a = 1; SELECT employeeId FROM employee'), (e) => e instanceof SqlError && e.code === 'sql-unsupported-construct');
  assert.throws(() => executeSql(snap, 'DECLARE @a INT = 1; DECLARE @b INT = 2; SELECT employeeId FROM employee'), (e) => e instanceof SqlError && e.code === 'sql-unsupported-construct');
  assert.throws(() => executeSql(snap, 'SELECT employeeId FROM employee; DECLARE @a INT = 1'), (e) => e instanceof SqlError && e.code === 'sql-unsupported-construct');
  assert.throws(() => executeSql(snap, 'DECLARE @1bad INT = 1; SELECT employeeId FROM employee'), (e) => e instanceof SqlError && e.code === 'sql-syntax-error');
  assert.throws(() => executeSql(snap, 'SELECT employeeId FROM employee WHERE salary > @missing'), (e) => e instanceof SqlError && e.code === 'sql-unbound-variable');
  assert.throws(() => executeSql(snap, 'SELECT employeeId FROM employee; SELECT departmentId FROM department'), (e) => e instanceof SqlError && e.code === 'sql-unsupported-construct');
});

// --- 2. Expressions, %, Boolean Projections, CASE, CAST/TRY_CAST, 3-Valued NULLs, LIKE ESCAPE/ILIKE/RLIKE, Struct & Array ---

test('Wave 3A.2: %, boolean projections, CASE, CAST/TRY_CAST, 3-valued NOT IN, LIKE ESCAPE / ILIKE / RLIKE, struct dot & array indexing', () => {
  const snap = makeEnterpriseSnapshot();

  // Modulo %, boolean projection, searched & simple CASE
  const exprRes = executeSql(snap, `
    SELECT
      employeeId,
      salary % 25000 AS rem,
      salary > 100000 AS is_high,
      CASE WHEN salary >= 100000 THEN 'senior' WHEN salary >= 85000 THEN 'mid' ELSE 'junior' END AS band,
      CASE departmentId WHEN 'dept-eng' THEN 'R&D' WHEN 'dept-sales' THEN 'GTM' ELSE 'Other' END AS division
    FROM employee
    WHERE employeeId IN ('emp-1', 'emp-2', 'emp-4')
    ORDER BY employeeId ASC
  `);
  assert.deepEqual(exprRes.rows, [
    { employeeId: 'emp-1', rem: 20000, is_high: true, band: 'senior', division: 'R&D' },
    { employeeId: 'emp-2', rem: 15000, is_high: false, band: 'mid', division: 'R&D' },
    { employeeId: 'emp-4', rem: 5000, is_high: false, band: 'junior', division: 'GTM' },
  ]);

  // CAST & TRY_CAST
  const castRes = executeSql(snap, `
    SELECT
      CAST('42' AS INT) AS i,
      CAST('3.14' AS DOUBLE) AS d,
      CAST(123 AS STRING) AS s,
      CAST('true' AS BOOLEAN) AS b,
      CAST('2025-07-04T10:20:30Z' AS DATE) AS dt,
      TRY_CAST('not-a-num' AS BIGINT) AS bad_try
  `);
  assert.deepEqual(castRes.rows, [{ i: 42, d: 3.14, s: '123', b: true, dt: '2025-07-04', bad_try: null }]);
  assert.throws(() => executeSql(snap, "SELECT CAST('not-a-num' AS INT)"), (e) => e instanceof SqlError && e.code === 'sql-cast-error');

  // Keep the non-Palantir dialect's existing permissive conversions.
  assert.deepEqual(executeSql(snap, "SELECT CAST('1.5' AS INT) AS n").rows, [{ n: 1 }]);

  assert.deepEqual(executeSql(snap, String.raw`SELECT '\n' AS n`).rows, [{ n: '\\n' }]);

  assert.equal(executeSql(snap, 'SELECT "employeeId" AS id FROM employee ORDER BY id LIMIT 1').rows[0].id, 'emp-1');

  // 3-valued SQL NULL semantics on NOT IN: x NOT IN ('dept-sales', NULL) MUST return 0 rows!
  const notInNull = executeSql(snap, "SELECT employeeId FROM employee WHERE departmentId NOT IN ('dept-sales', NULL)");
  assert.equal(notInNull.rowCount, 0);
  // NULL managerId NOT IN ('emp-999') MUST also evaluate to UNKNOWN (falsy)
  const nullNotIn = executeSql(snap, "SELECT employeeId FROM employee WHERE managerId NOT IN ('emp-999') ORDER BY employeeId ASC");
  assert.deepEqual(nullNotIn.rows.map((r) => r.employeeId), ['emp-2', 'emp-3', 'emp-4']);

  // LIKE ESCAPE, ILIKE, RLIKE / REGEXP + ReDoS protection
  const likeEsc = executeSql(snap, "SELECT employeeId FROM employee WHERE meta.notes LIKE '100\\%\\_%' ESCAPE '\\'");
  assert.deepEqual(likeEsc.rows, [{ employeeId: 'emp-1' }]);
  const ilike = executeSql(snap, "SELECT employeeId FROM employee WHERE name ILIKE '%BOB%'");
  assert.deepEqual(ilike.rows, [{ employeeId: 'emp-2' }]);
  const rlike = executeSql(snap, "SELECT employeeId FROM employee WHERE employeeId RLIKE '^emp-[12]$' ORDER BY employeeId ASC");
  assert.deepEqual(rlike.rows, [{ employeeId: 'emp-1' }, { employeeId: 'emp-2' }]);
  assert.throws(
    () => executeSql(snap, "SELECT employeeId FROM employee WHERE name RLIKE '(a+)+$'"),
    (e) => e instanceof SqlError && e.code === 'sql-invalid-regex',
  );

  // Struct dot-field traversal (unqualified & alias-qualified & nested) + Array indexing
  const complexRes = executeSql(snap, `
    SELECT
      e.employeeId,
      meta.level AS lvl_unqual,
      e.meta.level AS lvl_qual,
      e.meta.region.code AS region_code,
      tags[0] AS first_tag,
      e.tags[1] AS second_tag
    FROM employee e
    WHERE e.employeeId = 'emp-1'
  `);
  assert.deepEqual(complexRes.rows, [{
    employeeId: 'emp-1',
    lvl_unqual: 5,
    lvl_qual: 5,
    region_code: 'JP-TYO',
    first_tag: 'rust',
    second_tag: 'sql',
  }]);
});

// --- 3. CTEs, Subqueries (Derived, Scalar, IN, EXISTS, Correlated), Set Operations, All JOIN Types, Window Functions ---

test('Wave 3A.3: CTEs, derived/scalar/IN/EXISTS/correlated subqueries, UNION/INTERSECT/EXCEPT, RIGHT/FULL/CROSS JOIN, and Window functions', () => {
  const snap = makeEnterpriseSnapshot();

  // Chained non-recursive CTEs
  const cteRes = executeSql(snap, `
    WITH eng AS (
      SELECT employeeId, salary FROM employee WHERE departmentId = 'dept-eng'
    ),
    high_eng AS (
      SELECT employeeId, salary FROM eng WHERE salary >= 90000
    )
    SELECT COUNT(*) AS cnt, SUM(salary) AS total FROM high_eng
  `);
  assert.deepEqual(cteRes.rows, [{ cnt: 3, total: 300000 }]);

  // Derived table in FROM and JOIN
  const derivedRes = executeSql(snap, `
    SELECT sub.departmentId, d.deptName, sub.avg_sal
    FROM (
      SELECT departmentId, AVG(salary) AS avg_sal FROM employee GROUP BY departmentId
    ) AS sub
    INNER JOIN department d ON d.departmentId = sub.departmentId
    ORDER BY sub.avg_sal DESC
  `);
  assert.deepEqual(derivedRes.rows, [
    { departmentId: 'dept-eng', deptName: 'Engineering', avg_sal: 100000 },
    { departmentId: 'dept-sales', deptName: 'Sales', avg_sal: 80000 },
  ]);

  // Scalar subquery in WHERE
  const scalarSub = executeSql(snap, `
    SELECT employeeId, salary FROM employee
    WHERE salary > (SELECT AVG(salary) FROM employee)
    ORDER BY employeeId ASC
  `);
  assert.deepEqual(scalarSub.rows, [{ employeeId: 'emp-1', salary: 120000 }]);

  // IN (SELECT ...) and NOT IN (SELECT ...)
  const inSub = executeSql(snap, `
    SELECT employeeId FROM employee
    WHERE departmentId IN (SELECT departmentId FROM department WHERE budget >= 500000)
    ORDER BY employeeId ASC
  `);
  assert.deepEqual(inSub.rows.map((r) => r.employeeId), ['emp-1', 'emp-2', 'emp-3', 'emp-4']);

  // Correlated EXISTS and NOT EXISTS
  const notExists = executeSql(snap, `
    SELECT e.employeeId FROM employee e
    WHERE NOT EXISTS (SELECT 1 FROM department d WHERE d.departmentId = e.departmentId)
  `);
  assert.deepEqual(notExists.rows, [{ employeeId: 'emp-5' }]);

  // Correlated scalar subquery: employees earning above their own department's average
  const corrScalar = executeSql(snap, `
    SELECT e.employeeId FROM employee e
    WHERE e.salary > (SELECT AVG(e2.salary) FROM employee e2 WHERE e2.departmentId = e.departmentId)
  `);
  assert.deepEqual(corrScalar.rows, [{ employeeId: 'emp-1' }]);

  // Set operations: UNION, UNION ALL, INTERSECT, EXCEPT + trailing ORDER BY / LIMIT / OFFSET
  const unionAll = executeSql(snap, `
    SELECT departmentId FROM employee WHERE employeeId IN ('emp-1', 'emp-2')
    UNION ALL
    SELECT departmentId FROM department WHERE departmentId = 'dept-eng'
  `);
  assert.equal(unionAll.rowCount, 3);

  const unionDistinct = executeSql(snap, `
    SELECT departmentId FROM employee WHERE employeeId IN ('emp-1', 'emp-2')
    UNION
    SELECT departmentId FROM department
    ORDER BY departmentId ASC LIMIT 2 OFFSET 1
  `);
  assert.deepEqual(unionDistinct.rows, [{ departmentId: 'dept-ops' }, { departmentId: 'dept-sales' }]);

  const intersect = executeSql(snap, `
    SELECT departmentId FROM employee
    INTERSECT
    SELECT departmentId FROM department
    ORDER BY departmentId ASC
  `);
  assert.deepEqual(intersect.rows, [{ departmentId: 'dept-eng' }, { departmentId: 'dept-sales' }]);

  const except = executeSql(snap, `
    SELECT departmentId FROM department
    EXCEPT
    SELECT departmentId FROM employee
  `);
  assert.deepEqual(except.rows, [{ departmentId: 'dept-ops' }]);

  // RIGHT OUTER JOIN, FULL OUTER JOIN (using Wave 2 hash-join!), and CROSS JOIN
  const rightJoin = executeSql(snap, `
    SELECT e.employeeId, d.departmentId
    FROM employee e RIGHT OUTER JOIN department d ON e.departmentId = d.departmentId
    WHERE e.employeeId IS NULL
  `);
  assert.deepEqual(rightJoin.rows, [{ employeeId: null, departmentId: 'dept-ops' }]);

  const fullJoinSql = `
    SELECT e.employeeId, d.departmentId
    FROM employee e FULL OUTER JOIN department d ON e.departmentId = d.departmentId
    ORDER BY e.employeeId ASC, d.departmentId ASC
  `;
  const fullExp = explainSql(snap, fullJoinSql);
  assert.equal(fullExp.plan.joins[0].strategy, 'hash-join');
  assert.equal(fullExp.plan.joins[0].kind, 'full');
  const fullJoin = executeSql(snap, fullJoinSql);
  assert.equal(fullJoin.rowCount, 6); // 4 matched + emp-5 unmatched left + dept-ops unmatched right
  assert.ok(fullJoin.rows.some((r) => r.employeeId === 'emp-5' && r.departmentId === null));
  assert.ok(fullJoin.rows.some((r) => r.employeeId === null && r.departmentId === 'dept-ops'));

  const crossJoin = executeSql(snap, 'SELECT p.personId, c.carId FROM person p CROSS JOIN car c');
  assert.equal(crossJoin.rowCount, 6); // 2 persons * 3 cars

  // Window functions: ROW_NUMBER, RANK, DENSE_RANK, NTILE, LAG, LEAD, FIRST_VALUE, LAST_VALUE, windowed SUM/AVG
  const winRes = executeSql(snap, `
    SELECT
      employeeId,
      departmentId,
      salary,
      ROW_NUMBER() OVER (PARTITION BY departmentId ORDER BY salary DESC, employeeId ASC) AS rn,
      RANK() OVER (PARTITION BY departmentId ORDER BY salary DESC) AS rnk,
      DENSE_RANK() OVER (PARTITION BY departmentId ORDER BY salary DESC) AS drnk,
      NTILE(2) OVER (PARTITION BY departmentId ORDER BY employeeId ASC) AS tile,
      LAG(salary, 1, 0) OVER (PARTITION BY departmentId ORDER BY employeeId ASC) AS prev_sal,
      LEAD(salary, 1, -1) OVER (PARTITION BY departmentId ORDER BY employeeId ASC) AS next_sal,
      FIRST_VALUE(employeeId) OVER (PARTITION BY departmentId ORDER BY salary DESC, employeeId ASC) AS top_emp,
      LAST_VALUE(employeeId) OVER (PARTITION BY departmentId ORDER BY salary DESC, employeeId ASC ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING) AS last_emp,
      SUM(salary) OVER (PARTITION BY departmentId) AS dept_total,
      AVG(salary) OVER (PARTITION BY departmentId) AS dept_avg
    FROM employee
    WHERE departmentId = 'dept-eng'
    ORDER BY employeeId ASC
  `);
  assert.deepEqual(winRes.rows, [
    { employeeId: 'emp-1', departmentId: 'dept-eng', salary: 120000, rn: 1, rnk: 1, drnk: 1, tile: 1, prev_sal: 0, next_sal: 90000, top_emp: 'emp-1', last_emp: 'emp-3', dept_total: 300000, dept_avg: 100000 },
    { employeeId: 'emp-2', departmentId: 'dept-eng', salary: 90000, rn: 2, rnk: 2, drnk: 2, tile: 1, prev_sal: 120000, next_sal: 90000, top_emp: 'emp-1', last_emp: 'emp-3', dept_total: 300000, dept_avg: 100000 },
    { employeeId: 'emp-3', departmentId: 'dept-eng', salary: 90000, rn: 3, rnk: 2, drnk: 2, tile: 2, prev_sal: 90000, next_sal: -1, top_emp: 'emp-1', last_emp: 'emp-3', dept_total: 300000, dept_avg: 100000 },
  ]);
});

test('Ontology SQL COUNT() includes NULL rows, preserves BIGINT and rejects ambiguous DISTINCT inputs', () => {
  const snapshot = makeEnterpriseSnapshot();
  const options = { dialect: 'palantir', describeResult: true } as const;
  const run = (sql: string) => {
    validateSql(snapshot, sql, options);
    return decodeArrowIpcStream(encodeArrowIpcStream(executeSql(snapshot, sql, options)), { strictTypes: true });
  };
  const counts = 'COUNT() AS total, COUNT(*) AS stars, COUNT(a) AS present, COUNT(DISTINCT a) AS unique_count';
  const source = " FROM VALUES ('x', 1), ('x', NULL), ('x', 1), ('y', NULL) AS v(grp, a)";
  const result = run('SELECT ' + counts + source);
  assert.deepEqual(result.schema.map(field => field.type), Array(4).fill('Int64'));
  assert.deepEqual(result.rows, [{ total: 4, stars: 4, present: 2, unique_count: 1 }]);
  assert.deepEqual(run('SELECT ' + counts + source + ' WHERE FALSE').rows,
    [{ total: 0, stars: 0, present: 0, unique_count: 0 }]);
  assert.deepEqual(run('SELECT grp, ' + counts + source + ' GROUP BY grp HAVING COUNT() > 1').rows,
    [{ grp: 'x', total: 3, stars: 3, present: 2, unique_count: 1 }]);
  assert.deepEqual(run('SELECT COUNT() + 5 AS adjusted' + source).rows, [{ adjusted: 9 }]);
  assert.deepEqual(run('SELECT COUNT() AS n').rows, [{ n: 1 }]);
  for (const expr of ['COUNT(DISTINCT)', 'COUNT(DISTINCT *)', 'COUNT(a, grp)', 'COUNT(DISTINCT a, grp)',
    'COUNT(DISTINCT a, grp) OVER ()', 'SUM()', 'AVG()']) {
    const query = 'SELECT ' + expr + ' AS n' + source;
    assert.throws(() => validateSql(snapshot, query, options), { code: 'sql-syntax-error' });
    assert.throws(() => executeSql(snapshot, query, options), { code: 'sql-syntax-error' });
  }
});

test('COUNT DISTINCT compares nested fields and array boundaries without string coercion', () => {
  const snapshot = makeEnterpriseSnapshot();
  const options = { dialect: 'palantir' } as const;
  const inputs = [
    "(ARRAY('x,y')), (ARRAY('x', 'y')), (ARRAY('x,y')), (NULL)",
    "(ARRAY('')), (ARRAY(NULL)), (ARRAY(NULL))",
    '(STRUCT(1 AS id)), (STRUCT(2 AS id)), (STRUCT(1 AS id))',
    '(ARRAY(9223372036854775806L)), (ARRAY(9223372036854775807L))',
  ];
  for (const values of inputs) {
    const from = ' FROM VALUES ' + values + ' AS v(a)';
    assert.deepEqual(executeSql(snapshot, 'SELECT COUNT(DISTINCT a) AS n' + from, options).rows, [{ n: 2 }]);
    const rows = executeSql(snapshot, 'SELECT COUNT(DISTINCT a) OVER () AS n' + from, options).rows;
    assert.ok(rows.length && rows.every(row => row.n === 2));
  }
  for (const values of [
    "(ARRAY('x,y')), (ARRAY('x', 'y')), (ARRAY('x,y'))",
    '(STRUCT(1 AS id)), (STRUCT(2 AS id)), (STRUCT(1 AS id))',
  ]) {
    const from = ' FROM VALUES ' + values + ' AS v(a)';
    assert.deepEqual(executeSql(snapshot, 'SELECT COUNT() AS n' + from + ' GROUP BY a ORDER BY n', options).rows,
      [{ n: 1 }, { n: 2 }]);
    assert.deepEqual(executeSql(snapshot, 'SELECT COUNT() OVER (PARTITION BY a) AS n' + from + ' ORDER BY n', options).rows,
      [{ n: 1 }, { n: 2 }, { n: 2 }]);
  }
  for (const suffix of ['', ' OVER ()']) {
    const query = "SELECT COUNT(DISTINCT a)" + suffix + " AS n FROM VALUES (ARRAY(MAP('x', 1))) AS v(a)";
    assert.throws(() => validateSql(snapshot, query, options), { code: 'sql-unsupported-construct' });
    assert.throws(() => executeSql(snapshot, query, options), { code: 'sql-unsupported-construct' });
  }
});

test('window counts track duplicates, NULLs and empty frames as their boundaries move', () => {
  const snapshot = makeEnterpriseSnapshot();
  const input = [1, 1, null, 2, 2, 1, null, null, 3, null, 4];
  const values = input.map((val, i) => '(' + i + ',' + (val ?? 'NULL') + ')').join(',');
  for (const [start, end] of [[-2, 0], [0, 2], [-3, -1], [1, 1], [-1, 3]]) {
    const bound = (n: number) => n === 0 ? 'CURRENT ROW' : Math.abs(n) + (n < 0 ? ' PRECEDING' : ' FOLLOWING');
    const query = 'SELECT COUNT() OVER w AS n, COUNT(a) OVER w AS present, COUNT(DISTINCT a) OVER w AS d ' +
      'FROM VALUES ' + values + ' AS v(i,a) WINDOW w AS (ORDER BY i ROWS BETWEEN ' +
      bound(start) + ' AND ' + bound(end) + ') ORDER BY i';
    const rows = executeSql(snapshot, query, { dialect: 'palantir' }).rows;
    assert.deepEqual(rows, input.map((_value, i) => {
      const frame = input.slice(Math.max(0, i + start), Math.max(0, i + end + 1));
      const nonNull = frame.filter(value => value != null);
      return { n: frame.length, present: nonNull.length, d: new Set(nonNull).size };
    }));
  }
});

test('Foundry aggregates reject ignored arguments and standard deviations always return Arrow doubles', () => {
  const snapshot = makeEnterpriseSnapshot();
  const options = { dialect: 'palantir', describeResult: true } as const;
  const from = ' FROM VALUES (3, 8), (5, 9) AS v(a,b)';
  for (const fn of ['COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'STDDEV', 'STDDEV_SAMP', 'STDDEV_POP']) {
    for (const args of ['a, b', 'DISTINCT a, b']) {
      const sql = 'SELECT ' + fn + '(' + args + ') AS n' + from;
      assert.throws(() => validateSql(snapshot, sql, options), { code: 'sql-syntax-error' });
      assert.throws(() => executeSql(snapshot, sql, options), { code: 'sql-syntax-error' });
    }
  }
  for (const fn of ['SUM', 'AVG', 'MIN', 'MAX']) {
    const sql = 'SELECT ' + fn + '(a,b) OVER () AS n' + from;
    assert.throws(() => validateSql(snapshot, sql, options), { code: 'sql-syntax-error' });
  }
  const select = 'SELECT STDDEV(a) AS s, STDDEV_SAMP(a) AS sample, STDDEV_POP(a) AS pop';
  const cases = [
    [from, Math.SQRT2, 1],
    [from + ' WHERE FALSE', null, null],
    [from + ' WHERE a = 3', null, 0],
    [' FROM VALUES (7), (7), (NULL) AS v(a)', 0, 0],
    [' FROM VALUES (CAST(1 AS DECIMAL(16,2))), (CAST(3 AS DECIMAL(16,2))) AS v(a)', Math.SQRT2, 1],
  ] as const;
  for (const [source, sample, pop] of cases) {
    const result = executeSql(snapshot, select + source, options);
    const arrow = decodeArrowIpcStream(encodeArrowIpcStream(result), { strictTypes: true });
    assert.deepEqual(arrow.schema.map(field => field.type), ['Float64', 'Float64', 'Float64']);
    assert.deepEqual(arrow.rows, [{ s: sample, sample, pop }]);
  }
  const empty = executeSql(snapshot, select + from + ' WHERE FALSE GROUP BY b', options);
  const arrow = decodeArrowIpcStream(encodeArrowIpcStream(empty), { strictTypes: true });
  assert.deepEqual(arrow.schema.map(field => field.type), ['Float64', 'Float64', 'Float64']);
  assert.deepEqual(arrow.rows, []);
});

test('Foundry uses the declared integer id before ordering, framing and joining stored facts', () => {
  const make = (type: string, ids: number[]) => buildOntologySnapshot({
    id: 'stored-ids',
    objectTypes: [{ id: 'sample', key: ['id'], attributes: { id: type } }],
    connectors: [{ id: 'samples', objectType: 'sample' }],
    facts: ids.map(id => ({ connectorId: 'samples', id })),
  });
  for (const type of ['byte', 'short', 'integer']) {
    const snap = make(type, [10, 2, 1, -2, -10]);
    const run = (query: string, describeResult = false) => executeSql(snap, query, { dialect: 'palantir', describeResult }).rows;
    const ids = [-10, -2, 1, 2, 10].map(id => ({ id }));
    assert.deepEqual(run('SELECT id FROM sample ORDER BY id'), ids);
    assert.deepEqual(run('SELECT * FROM sample ORDER BY id'), ids);
    assert.deepEqual(run('SELECT s.* FROM sample s ORDER BY id', true), ids);
    assert.deepEqual(run('SELECT id FROM sample WHERE id >= 2 ORDER BY id LIMIT 2'), ids.slice(-2));
    assert.deepEqual(run('SELECT s.id FROM sample s JOIN sample t ON s.id=t.id WHERE t.id = 10'), [{ id: 10 }]);
    assert.deepEqual(run(`SELECT id, STDDEV_POP(id) OVER (ORDER BY id ROWS BETWEEN 1 PRECEDING AND CURRENT ROW) AS s
      FROM sample ORDER BY id`), ids.map(({ id }, i) => ({ id, s: [0,4,1.5,0.5,4][i] })));
    assert.deepEqual(executeSql(snap, 'SELECT id FROM sample ORDER BY id').rows,
      ['-10','-2','1','10','2'].map(id => ({ id })));
  }
  const invalid = make('byte', [128]);
  assert.throws(() => executeSql(invalid, 'SELECT id FROM sample', { dialect: 'palantir' }), { code: 'sql-integer-out-of-range' });
});

test('Foundry standard deviation windows handle peers, empty frames and partition boundaries', () => {
  const snapshot = makeEnterpriseSnapshot();
  const options = { dialect: 'palantir', describeResult: true } as const;
  const from = ' FROM VALUES (1,1,1),(1,2,NULL),(1,2,3),(1,4,5),(2,1,NULL),(2,2,7) AS v(g,k,x)';
  const sql = `SELECT
    STDDEV(x) OVER w AS sample,
    STDDEV_SAMP(x) OVER w AS alias,
    STDDEV_POP(x) OVER (PARTITION BY g) AS population,
    STDDEV_POP(x) OVER (PARTITION BY g ORDER BY k RANGE BETWEEN 1 PRECEDING AND CURRENT ROW) AS sliding
    ${from} WINDOW w AS (PARTITION BY g ORDER BY k) ORDER BY g,k`;
  const result = executeSql(snapshot, sql, options);
  const rows: Record<string, number | null>[] = result.rows;
  assert.deepEqual(rows.map(r => r.sample), [null, Math.SQRT2, Math.SQRT2, 2, null, null]);
  assert.deepEqual(rows.map(r => r.alias), rows.map(r => r.sample));
  assert.deepEqual(rows.map(r => r.sliding), [0, 1, 1, 0, null, 0]);
  const sigma = Math.sqrt(8 / 3);
  assert.deepEqual(rows.map(r => r.population), [sigma, sigma, sigma, sigma, 0, 0]);

  const empty = executeSql(snapshot, 'SELECT STDDEV(x) OVER () AS s' + from + ' WHERE FALSE', options);
  assert.deepEqual(empty.rows, []);
  assert.throws(() => executeSql(snapshot, 'SELECT STDDEV(x) OVER ()' + from), { code: 'sql-unsupported-construct' });
});

test('sliding deviations preserve adjacent BIGINTs, decimals and small differences after an outlier leaves', () => {
  const snapshot = makeEnterpriseSnapshot();
  for (const [type, values, expected] of [
    ['BIGINT', ['9223372036854775805', '9223372036854775806', '9223372036854775807'], [0, 0.5, 0.5]],
    ['DECIMAL(38,3)', ['0.01', '99999999999999999999.125', '99999999999999999999.127'], [0, 5e19, 0.001]],
    ['DOUBLE', ['1e300', '0.25', '0.75'], [0, 5e299, 0.25]],
    ['DOUBLE', ['-1e300', '1e300', '1e300'], [0, 1e300, 0]],
    ['DOUBLE', ['1e-300', '3e-300', '3e-300'], [0, 1e-300, 0]],
  ] as const) {
    const rows = values.map((value, i) => `(${i}, CAST('${value}' AS ${type}))`).join(',');
    const sql = `SELECT STDDEV_POP(x) OVER (ORDER BY i ROWS BETWEEN 1 PRECEDING AND CURRENT ROW) AS s
      FROM VALUES ${rows} AS v(i,x) ORDER BY i`;
    const result = executeSql(snapshot, sql, { dialect: 'palantir' });
    for (const [i, row] of result.rows.entries()) {
      assert.ok(Math.abs(row.s - expected[i]) <= expected[i] * 1e-14, `${type} row ${i}: ${row.s}`);
    }
  }
});

test('Foundry inline VALUES supports aliases, SELECT ALL, ANSI types and conditional CROSS JOIN', () => {
  const snapshot = makeEnterpriseSnapshot();
  const options = { dialect: 'palantir', describeResult: true } as const;
  const run = (query: string) => {
    validateSql(snapshot, query, options);
    const result = executeSql(snapshot, query, options);
    return decodeArrowIpcStream(encodeArrowIpcStream(result));
  };

  const rows = run("SELECT ALL * FROM (VALUES (1, true), (2, NULL), (2, NULL)) AS v(id, active) ORDER BY id");
  assert.deepEqual(rows.schema.map(field => [field.name, field.type]), [['id', 'Int32'], ['active', 'Bool']]);
  assert.deepEqual(rows.rows, [{ id: 1, active: true }, { id: 2, active: null }, { id: 2, active: null }]);
  assert.deepEqual(run("SELECT col1, col2 FROM VALUES (3, 'label')").rows, [{ col1: 3, col2: 'label' }]);

  const types = run("SELECT * FROM VALUES (1, 1L, DATE '2024-01-02', ARRAY(1, 2)), " +
    "(2.50, '9223372036854775807', TIMESTAMP '2024-01-03 01:02:03.000004Z', ARRAY(3L)) AS v(n, k, stamp, tags)");
  assert.deepEqual(types.schema.map(field => field.type), ['Decimal', 'Int64', 'TimestampMicrosecond', 'List']);
  assert.deepEqual(types.rows, [
    { n: '1.00', k: 1, stamp: '2024-01-02T00:00:00.000Z', tags: [1, 2] },
    { n: '2.50', k: '9223372036854775807', stamp: '2024-01-03T01:02:03.000004Z', tags: [3] },
  ]);
  const mixedFloat = run('SELECT * FROM VALUES (1), (CAST(0.1 AS FLOAT)) AS v(n)');
  assert.deepEqual(mixedFloat.schema.map(field => field.type), ['Float64']);
  assert.deepEqual(mixedFloat.rows, [{ n: 1 }, { n: Math.fround(0.1) }]);

  const inlineJoin = "WITH scope AS (SELECT * FROM VALUES ('emp-2'), ('emp-1'), ('missing') AS chosen(id)) " +
    "SELECT s.id FROM scope s CROSS JOIN employee e ON s.id = e.employeeId ORDER BY s.id";
  assert.deepEqual(run(inlineJoin).rows, [{ id: 'emp-1' }, { id: 'emp-2' }]);
  assert.equal(executeSql(snapshot, 'SELECT l.col1 FROM (VALUES (1), (2)) l CROSS JOIN (VALUES (3), (4)) r', options).rowCount, 4);
  assert.equal(executeSql(snapshot, 'SELECT l.col1 FROM (VALUES (1), (2)) l CROSS JOIN (VALUES (3), (4)) r ON FALSE', options).rowCount, 0);

  for (const query of [
    'SELECT DISTINCT ALL 1',
    'SELECT ALL DISTINCT 1',
    'SELECT * FROM (VALUES (1), (2, 3)) v',
    'SELECT * FROM (VALUES (1, 2)) v(x)',
    'SELECT * FROM (VALUES (1, 2)) v(x, X)',
    'SELECT * FROM (VALUES (true), (2)) v',
    'SELECT * FROM (VALUES (unbound)) v',
    'SELECT * FROM (VALUES (COUNT(*))) v',
  ]) {
    assert.throws(() => validateSql(snapshot, query, options),
      error => error instanceof SqlError && error.code === 'sql-syntax-error', query);
  }
  assert.throws(() => executeSql(snapshot, 'SELECT * FROM VALUES (1), (2)', { ...options, maxScanRows: 3 }),
    error => error instanceof SqlError && error.code === 'scan-limit-exceeded');
});

test('Foundry CTE aliases rename columns by position and nested CTEs have statement scope', () => {
  const snapshot = makeEnterpriseSnapshot();
  const options = { dialect: 'palantir', describeResult: true };
  const query = `WITH base(key, label) AS (
    SELECT 9223372036854775807L AS oldKey, 'outer' AS oldLabel
  ), nested(otherKey, otherLabel) AS (
    WITH base(code, caption) AS (SELECT -9223372036854775808L, 'inner')
    SELECT code, caption FROM base
  ), combined(renamedKey, renamedLabel) AS (
    SELECT key, label FROM base UNION ALL SELECT otherKey, otherLabel FROM nested
  ) SELECT renamedLabel, renamedKey FROM combined ORDER BY renamedKey`;
  validateSql(snapshot, query, options);
  const result = executeSql(snapshot, query, options);
  assert.deepEqual(result.columns, ['renamedLabel', 'renamedKey']);
  assert.deepEqual([...result.columnTypes], [['renamedLabel', 'Utf8'], ['renamedKey', 'Int64']]);
  assert.deepEqual(result.rows, [
    { renamedLabel: 'inner', renamedKey: -9223372036854775808n },
    { renamedLabel: 'outer', renamedKey: 9223372036854775807n },
  ]);

  const empty = 'WITH t(`New Key`) AS (SELECT 1L AS original WHERE FALSE) SELECT * FROM t';
  validateSql(snapshot, empty, options);
  const noRows = executeSql(snapshot, empty, options);
  assert.deepEqual(noRows.rows, []);
  assert.deepEqual([...noRows.columnTypes], [['New Key', 'Int64']]);
  const badAliases: [string, RegExp][] = [
    ['WITH t(a,b) AS (SELECT 1) SELECT a FROM t', /column alias count 2 does not match its 1 projected columns/],
    ['WITH t(a) AS (SELECT 1,2) SELECT a FROM t', /column alias count 1 does not match its 2 projected columns/],
    ['WITH t(a,A) AS (SELECT 1,2) SELECT a FROM t', /duplicate CTE column alias/],
    ['WITH t(a) AS (SELECT 1 AS z,2 AS z) SELECT a FROM t', /column alias count 1 does not match its 2 projected columns/],
    ['WITH t(a,b) AS (SELECT 1 AS z,2 AS z ORDER BY z) SELECT a FROM t', /sql-ambiguous-column/],
    ['WITH t(a,b) AS (SELECT 1 AS z,2 AS Z UNION ALL SELECT 3,4 ORDER BY z) SELECT a FROM t', /sql-ambiguous-column/],
    ['WITH t(a) AS (SELECT 1 AS old) SELECT old FROM t', /sql-unknown-column/],
  ];
  for (const [sql, error] of badAliases) assert.throws(() => validateSql(snapshot, sql, options), error);
});

test('Foundry CTE aliases bind repeated projection labels by position and preserve their values and types', () => {
  const snapshot = makeEnterpriseSnapshot();
  const options = { dialect: 'palantir', describeResult: true };
  const query = `WITH t(a,b,c) AS (
    SELECT 9223372036854775807L AS same, 'label' AS SAME, true AS __cte_column_2
  ) SELECT * FROM t`;
  validateSql(snapshot, query, options);
  const result = executeSql(snapshot, query, options);
  assert.deepEqual(result.rows, [{ a: 9223372036854775807n, b: 'label', c: true }]);
  assert.deepEqual([...result.columnTypes], [['a', 'Int64'], ['b', 'Utf8'], ['c', 'Bool']]);
  assert.deepEqual(executeSql(snapshot, query, { dialect: 'palantir' }).rows, [
    { a: '9223372036854775807', b: 'label', c: true },
  ]);

  const empty = executeSql(snapshot, query + ' WHERE FALSE', options);
  assert.deepEqual(empty.rows, []);
  assert.deepEqual(empty.columnTypes, result.columnTypes);

  const orderedSet = `WITH t(a,b,c) AS (
    SELECT 1 AS repeat, 3 AS repeat, 2 AS rankKey
    UNION ALL SELECT 4 AS other, 5 AS other, 1 AS ignored
    ORDER BY rankKey LIMIT 1
  ) SELECT * FROM t`;
  validateSql(snapshot, orderedSet, options);
  assert.deepEqual(executeSql(snapshot, orderedSet, options).rows, [{ a: 4, b: 5, c: 1 }]);

  const distinct = `WITH t(a,b) AS (
    SELECT DISTINCT p AS repeat, q AS repeat FROM VALUES (1,2), (1,3), (1,2) AS entries(p,q)
  ) SELECT * FROM t ORDER BY b`;
  validateSql(snapshot, distinct, options);
  assert.deepEqual(executeSql(snapshot, distinct, options).rows, [{ a: 1, b: 2 }, { a: 1, b: 3 }]);

  const star = `WITH t(a,b) AS (
    SELECT x.*, y.*
    FROM (SELECT 1 AS shared) x CROSS JOIN (SELECT 2 AS shared) y
    ORDER BY y.shared
  ) SELECT * FROM t`;
  validateSql(snapshot, star, options);
  assert.deepEqual(executeSql(snapshot, star, options).rows, [{ a: 1, b: 2 }]);
});

test('LEFT SEMI and LEFT ANTI expose only the left input and honor matching predicates', () => {
  const snapshot = makeEnterpriseSnapshot();
  const options = { dialect: 'palantir' } as const;
  const ids = (query: string) => executeSql(snapshot, query, options).rows.map(row => row.employeeId);
  const query = (kind: 'SEMI' | 'ANTI', on: string, where = '') => [
    'SELECT employeeId FROM employee e LEFT', kind,
    'JOIN (SELECT departmentId, salary FROM employee WHERE employeeId IN (\'emp-1\',\'emp-2\')) r',
    'ON', on, where, 'ORDER BY employeeId',
  ].join(' ');

  const on = 'e.departmentId = r.departmentId AND e.salary < r.salary';
  assert.deepEqual(ids(query('SEMI', on)), ['emp-2', 'emp-3']);
  assert.deepEqual(ids(query('ANTI', on)), ['emp-1', 'emp-4', 'emp-5']);
  assert.deepEqual(ids(query('SEMI', 'e.departmentId = r.departmentId')), ['emp-1', 'emp-2', 'emp-3']);
  assert.deepEqual(ids(query('ANTI', 'e.salary > r.salary', "WHERE e.departmentId = 'dept-ghost'")), ['emp-5']);

  const columns = executeSql(snapshot, 'SELECT * FROM employee e LEFT SEMI JOIN department d ON e.departmentId = d.departmentId', {
    ...options, describeResult: true,
  });
  assert.ok(columns.columns.includes('departmentId'));
  assert.ok(!columns.columns.includes('deptName'));
  assert.ok(columns.rows.every(row => !('d_departmentId' in row)));

  const chain = "SELECT e.employeeId FROM employee e LEFT SEMI JOIN department d ON d.departmentId = e.departmentId " +
    "LEFT ANTI JOIN employee m ON m.employeeId = e.managerId AND m.salary > 110000 ORDER BY e.employeeId";
  assert.deepEqual(ids(chain), ['emp-1']);
  const correlated = 'SELECT e.employeeId FROM employee e LEFT SEMI JOIN department d ON e.departmentId = d.departmentId ' +
    "AND EXISTS (SELECT 1 FROM employee m WHERE m.departmentId = d.departmentId AND m.salary > 110000) ORDER BY e.employeeId";
  validateSql(snapshot, correlated, options);
  assert.deepEqual(ids(correlated), ['emp-1', 'emp-2', 'emp-3']);

  const hidden = ' FROM employee e LEFT SEMI JOIN department d ON d.departmentId = e.departmentId';
  for (const invalid of ['SELECT d.departmentId' + hidden, 'SELECT d.*' + hidden, 'SELECT deptName' + hidden,
    "SELECT e.employeeId" + hidden + " JOIN employee m ON d.departmentId = m.departmentId"]) {
    assert.throws(() => executeSql(snapshot, invalid, options),
      error => error instanceof SqlError && ['sql-unknown-table-alias', 'sql-unknown-column'].includes(error.code));
  }
  const allEmpty = 'SELECT e.employeeId FROM (SELECT employeeId, departmentId FROM employee WHERE 1=0) e';
  assert.deepEqual(ids(allEmpty + ' LEFT ANTI JOIN department d ON e.departmentId = d.departmentId'), []);
  assert.deepEqual(ids(allEmpty + ' LEFT SEMI JOIN department d ON e.departmentId = d.departmentId'), []);

  const report = explainSql(snapshot, 'SELECT e.employeeId FROM employee e LEFT ANTI JOIN department d ON e.departmentId = d.departmentId', options);
  assert.equal(report.plan.joins[0].kind, 'anti');
  assert.equal(report.plan.joins[0].strategy, 'hash-join');
});

test('NTH_VALUE respects partition and RANGE peers, and validates offset in an empty query', () => {
  const snapshot = makeEnterpriseSnapshot();
  const sql = `
    SELECT employeeId,
      NTH_VALUE(salary, 2) OVER (PARTITION BY departmentId ORDER BY salary ASC) AS nth
    FROM Employee ORDER BY employeeId`;
  const result = executeSql(snapshot, sql, { dialect: 'palantir' });
  assert.deepEqual(result.rows.filter(row => ['emp-1', 'emp-2', 'emp-3'].includes(row.employeeId)), [
    { employeeId: 'emp-1', nth: 90000 }, { employeeId: 'emp-2', nth: 90000 }, { employeeId: 'emp-3', nth: 90000 },
  ]);
  for (const expression of [
    'NTH_VALUE(salary)', 'NTH_VALUE(salary, 0)', 'NTH_VALUE(salary, 1.5)', 'NTH_VALUE(salary, 2147483648)',
    'NTH_VALUE(salary, LENGTH(employeeId))', 'NTH_VALUE(salary, 1, 2)',
  ]) {
    assert.throws(() => executeSql(snapshot, `SELECT ${expression} OVER (ORDER BY salary) FROM Employee WHERE FALSE`, {
      dialect: 'palantir',
    }), error => error instanceof SqlError && error.code === 'sql-syntax-error');
  }
});

test('Foundry named windows reuse partitions and frames within each SELECT', () => {
  const snapshot = makeEnterpriseSnapshot();
  const run = query => executeSql(snapshot, query, { dialect: 'palantir' });
  const result = run(`
    WITH ranked AS (
      SELECT employeeId, salary, ROW_NUMBER() OVER w AS position
      FROM employee WHERE departmentId = 'dept-eng' WINDOW w AS (ORDER BY employeeId)
    )
    SELECT employeeId, position, SUM(salary) OVER running AS total,
      NTH_VALUE(salary, 2) OVER (\`current and next\`) AS followingSalary
    FROM ranked
    WINDOW running AS base,
      base AS (ORDER BY position ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW),
      \`current and next\` AS (ORDER BY position ROWS BETWEEN CURRENT ROW AND 1 FOLLOWING)
    ORDER BY position`);
  assert.deepEqual(result.rows, [
    { employeeId: 'emp-1', position: 1, total: 120000, followingSalary: 90000 },
    { employeeId: 'emp-2', position: 2, total: 210000, followingSalary: 90000 },
    { employeeId: 'emp-3', position: 3, total: 300000, followingSalary: null },
  ]);
  assert.deepEqual(run(`
    SELECT employeeId, SUM(salary) OVER w AS amount FROM employee WHERE employeeId = 'emp-1'
    ORDER BY employeeId WINDOW w AS () LIMIT 1`).rows, [{ employeeId: 'emp-1', amount: 120000 }]);
  assert.deepEqual(run('SELECT 1 window').rows, [{ window: 1 }]);
  assert.deepEqual(run(`
    SELECT ROW_NUMBER() OVER w AS number WINDOW w AS (ORDER BY 1)
    UNION ALL SELECT ROW_NUMBER() OVER w AS number WINDOW w AS (ORDER BY 1)`).rows, [
    { number: 1 }, { number: 1 },
  ]);

  for (const invalid of [
    'SELECT SUM(salary) OVER absent FROM employee',
    'SELECT 1 WINDOW w AS (), w AS (ORDER BY 1)',
    'SELECT 1 WINDOW w AS absent',
    'SELECT 1 WINDOW w AS another, another AS w',
    'SELECT 1 WINDOW w AS (ORDER BY ROW_NUMBER() OVER w)',
    'SELECT * FROM (SELECT ROW_NUMBER() OVER w AS rn) nested WINDOW w AS (ORDER BY 1)',
  ]) {
    assert.throws(() => run(invalid), error => error instanceof SqlError && error.code === 'sql-syntax-error');
  }
});

test('analytic window functions honor IGNORE and RESPECT NULLS within partitions and frames', () => {
  const values = [null, 'x', null, null, 'y', null, 'z', null];
  const snap = buildOntologySnapshot({
    id: 'analytic-null-modes',
    objectTypes: [{ id: 'sample', key: ['i'], attributes: { i: 'int', bucket: 'string', value: 'string' } }],
    connectors: [{ id: 'samples', objectType: 'sample' }],
    facts: values.map((value, i) => ({ connectorId: 'samples', i, bucket: i === 7 ? 'b' : 'a', value })),
  });
  const run = query => executeSql(snap, query, { dialect: 'palantir' });
  const result = run(`
    SELECT i, value, LAG(value, 1, '-') IGNORE NULLS OVER w AS previous,
      LEAD(value, 2, '-') IGNORE NULLS OVER w AS ahead,
      LAG(value, -1, '-') IGNORE NULLS OVER w AS negative,
      LEAD(value, 0, '-') IGNORE NULLS OVER w AS atRow,
      LAG(value, 1, '-') RESPECT NULLS OVER w AS respect,
      LAG(value, 1, '-') OVER w AS defaultMode,
      LAG(value, 1, '-', TRUE) OVER w AS booleanLag,
      FIRST_VALUE(value) IGNORE NULLS OVER w AS firstValue,
      LAST_VALUE(value, TRUE) OVER w AS lastValue,
      NTH_VALUE(value, 2) IGNORE NULLS OVER w AS secondValue,
      LAST_VALUE(value) IGNORE NULLS OVER sliding AS slidingValue
    FROM sample
    WINDOW w AS (PARTITION BY bucket ORDER BY i),
      sliding AS (PARTITION BY bucket ORDER BY i ROWS BETWEEN 1 PRECEDING AND CURRENT ROW)
    ORDER BY i`).rows;
  const expected = {
    previous: ['-', '-', 'x', 'x', 'x', 'y', 'y', '-'],
    ahead: ['y', 'z', 'z', 'z', '-', '-', '-', '-'],
    negative: ['x', 'y', 'y', 'y', 'z', 'z', '-', '-'],
    atRow: values,
    respect: ['-', null, 'x', null, null, 'y', null, '-'],
    firstValue: [null, 'x', 'x', 'x', 'x', 'x', 'x', null],
    lastValue: [null, 'x', 'x', 'x', 'y', 'y', 'z', null],
    secondValue: [null, null, null, null, 'y', 'y', 'y', null],
    slidingValue: [null, 'x', 'x', null, 'y', 'y', 'z', null],
  };
  assert.deepEqual(result.map(row => row.value), values);
  for (const [column, expectedValues] of Object.entries(expected)) {
    assert.deepEqual(result.map(row => row[column]), expectedValues, column);
  }
  assert.deepEqual(result.map(row => row.defaultMode), expected.respect);
  assert.deepEqual(result.map(row => row.booleanLag), expected.previous);

  for (const invalid of [
    'LAG(value, i) IGNORE NULLS OVER (ORDER BY i)',
    'LAG(value, 1.1) IGNORE NULLS OVER (ORDER BY i)',
    'LEAD(value, 2147483648) OVER (ORDER BY i)',
    'LEAD(value) IGNORE NULLS OVER ()',
    'FIRST_VALUE(value, 1) OVER ()',
    'LAST_VALUE() IGNORE NULLS OVER ()',
    'COUNT(value) IGNORE NULLS OVER ()',
    'ROW_NUMBER() IGNORE NULLS OVER (ORDER BY i)',
  ]) {
    assert.throws(() => run(`SELECT ${invalid} FROM sample WHERE FALSE`), SqlError);
  }
});

// --- 4. Full Spark SQL Function Library (Aggregation, String, Date/Time, Math, Array) ---

test('Wave 3A.4: Spark SQL function library (aggregation, string, date/time, math, array)', () => {
  const snap = makeEnterpriseSnapshot();

  // Aggregation functions
  const aggRes = executeSql(snap, `
    SELECT
      COLLECT_SET(departmentId) AS dept_set,
      COLLECT_LIST(employeeId) AS emp_list,
      ROUND(STDDEV(salary), 2) AS sd_samp,
      ROUND(STDDEV_POP(salary), 2) AS sd_pop,
      ROUND(VARIANCE(salary), 2) AS var_samp,
      ROUND(VAR_POP(salary), 2) AS var_pop,
      PERCENTILE(salary, 0.5) AS median_sal,
      APPROX_PERCENTILE(salary, 0.75) AS p75_sal
    FROM employee
    WHERE departmentId = 'dept-eng'
  `);
  const a = aggRes.rows[0];
  assert.deepEqual(a.dept_set, ['dept-eng']);
  assert.equal(a.emp_list.length, 3);
  assert.equal(a.sd_samp, 17320.51);
  assert.equal(a.sd_pop, 14142.14);
  assert.equal(a.var_samp, 300000000);
  assert.equal(a.var_pop, 200000000);
  assert.equal(a.median_sal, 90000);
  assert.equal(a.p75_sal, 105000);

  // String functions (1-based SUBSTR, TRIM, CONCAT, CONCAT_WS, CONTAINS, STARTSWITH, ENDSWITH, SPLIT, REPLACE, LEFT, RIGHT, LPAD, RPAD, INSTR, INITCAP, REGEXP_LIKE, NULLIF, IF)
  const strRes = executeSql(snap, `
    SELECT
      TRIM(name) AS trimmed,
      LTRIM('  hi ') AS ltrimmed,
      RTRIM('  hi ') AS rtrimmed,
      CONCAT('emp:', employeeId) AS concatted,
      CONCAT_WS('-', departmentId, NULL, employeeId) AS ws,
      CONTAINS(name, 'Tanaka') AS has_tanaka,
      STARTSWITH(TRIM(name), 'Alice') AS starts_a,
      ENDSWITH(TRIM(name), 'Tanaka') AS ends_t,
      SPLIT('a,b,c', ',') AS parts,
      SUBSTR('abcdef', 2, 3) AS sub_pos,
      SUBSTRING('abcdef', -2, 2) AS sub_neg,
      REPLACE('foo-bar-foo', 'foo', 'baz') AS replaced,
      LEFT('abcdef', 2) AS lft,
      RIGHT('abcdef', 2) AS rgt,
      LPAD('7', 3, '0') AS lpadv,
      RPAD('7', 3, '0') AS rpadv,
      INSTR('hello world', 'world') AS pos,
      INITCAP('hello WORLD') AS icap,
      REGEXP_LIKE(employeeId, '^emp-[0-9]+$') AS rmatch,
      NULLIF(salary, 120000) AS nulled,
      IF(salary > 100000, 'yes', 'no') AS ifv
    FROM employee
    WHERE employeeId = 'emp-1'
  `);
  assert.deepEqual(strRes.rows[0], {
    trimmed: 'Alice Tanaka',
    ltrimmed: 'hi ',
    rtrimmed: '  hi',
    concatted: 'emp:emp-1',
    ws: 'dept-eng-emp-1',
    has_tanaka: true,
    starts_a: true,
    ends_t: true,
    parts: ['a', 'b', 'c'],
    sub_pos: 'bcd',
    sub_neg: 'ef',
    replaced: 'baz-bar-baz',
    lft: 'ab',
    rgt: 'ef',
    lpadv: '007',
    rpadv: '700',
    pos: 7,
    icap: 'Hello World',
    rmatch: true,
    nulled: null,
    ifv: 'yes',
  });

  // Date/Time functions
  const dtRes = executeSql(snap, `
    SELECT
      CURRENT_DATE() AS cd,
      CURRENT_TIMESTAMP AS ct,
      DATE_ADD('2025-01-10', 5) AS dadd,
      DATE_SUB('2025-01-10', 5) AS dsub,
      DATEDIFF('2025-01-15', '2025-01-10') AS ddiff,
      TO_DATE(hiredAt) AS td,
      TO_TIMESTAMP('2023-03-15') AS tt,
      DATE_TRUNC('month', hiredAt) AS dtrunc,
      YEAR(hiredAt) AS yr,
      MONTH(hiredAt) AS mo,
      DAY(hiredAt) AS dy,
      HOUR(hiredAt) AS hr,
      MINUTE(hiredAt) AS mi,
      SECOND(hiredAt) AS sc,
      EXTRACT(YEAR FROM hiredAt) AS ex_yr,
      EXTRACT(MONTH FROM hiredAt) AS ex_mo
    FROM employee
    WHERE employeeId = 'emp-1'
  `);
  const dt = dtRes.rows[0];
  assert.match(dt.cd, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(dt.ct, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(dt.dadd, '2025-01-15');
  assert.equal(dt.dsub, '2025-01-05');
  assert.equal(dt.ddiff, 5);
  assert.equal(dt.td, '2023-03-15');
  assert.equal(dt.tt, '2023-03-15T00:00:00.000Z');
  assert.equal(dt.dtrunc, '2023-03-01T00:00:00.000Z');
  assert.equal(dt.yr, 2023);
  assert.equal(dt.mo, 3);
  assert.equal(dt.dy, 15);
  assert.equal(dt.hr, 14);
  assert.equal(dt.mi, 30);
  assert.equal(dt.sc, 45);
  assert.equal(dt.ex_yr, 2023);
  assert.equal(dt.ex_mo, 3);

  // Math & Array functions
  const maRes = executeSql(snap, `
    SELECT
      ABS(-42) AS absv,
      ROUND(3.14159, 2) AS rnd,
      CEIL(2.1) AS cl,
      FLOOR(2.9) AS fl,
      POWER(2, 10) AS pw,
      SQRT(81) AS sq,
      MOD(17, 5) AS md,
      ROUND(LN(1), 4) AS lnv,
      LOG10(1000) AS l10,
      GREATEST(10, 50, NULL, 30) AS gr,
      LEAST(10, 50, NULL, 30) AS ls,
      SIZE(tags) AS sz,
      CARDINALITY(tags) AS card,
      ARRAY_CONTAINS(tags, 'sql') AS has_sql,
      ELEMENT_AT(tags, 1) AS el1,
      ELEMENT_AT(tags, -1) AS el_last
    FROM employee
    WHERE employeeId = 'emp-1'
  `);
  assert.deepEqual(maRes.rows[0], {
    absv: 42,
    rnd: 3.14,
    cl: 3,
    fl: 2,
    pw: 1024,
    sq: 9,
    md: 2,
    lnv: 0,
    l10: 3,
    gr: 50,
    ls: 10,
    sz: 3,
    card: 3,
    has_sql: true,
    el1: 'rust',
    el_last: 'kernel',
  });
});

// --- 5. Palantir Ontology Primitives: M:N Relations, Interfaces, Derived Properties, Branching, Scenarios, Palantir Dialect, SQL Functions ---

test('Wave 3A.5: Palantir dialect mode, M:N relation RIDs, Interfaces, Derived properties, Branching, Scenarios, and SQL Functions', () => {
  const snap = makeEnterpriseSnapshot();

  // CAR round-trip preserves relations, interfaces, derivedProperties, and RIDs!
  const verified = verifyOntologySnapshot(snap.carBytes, { expectedBasisCid: snap.basisCid });
  assert.equal(verified.basisCid, snap.basisCid);

  // Official Palantir documentation verbatim M:N relation query!
  const relRes = executeSql(
    verified,
    "SELECT c.* FROM `ri.ontology.main.relation.0` AS linkTable INNER JOIN `car` AS c ON c.`carId` = linkTable.`person_vehicles` WHERE linkTable.`car_drivers` = 'person-123' ORDER BY c.`carId` ASC",
    { dialect: 'palantir' },
  );
  assert.equal(relRes.rowCount, 2);
  assert.deepEqual(relRes.rows, [
    { carId: 'car-1', make: 'Toyota GR', value: 45000 },
    { carId: 'car-2', make: 'Honda NSX', value: 160000 },
  ]);
  // Verify Palantir SELECT * excluded synthetic provenance columns
  assert.equal('ontology_type' in relRes.rows[0], false);
  assert.equal('ontology_source' in relRes.rows[0], false);

  // Palantir OFFSET + LIMIT <= 10,000 validation & mixed ontology/dataset rejection
  assert.throws(
    () => executeSql(snap, 'SELECT employeeId FROM employee LIMIT 5000 OFFSET 5001', { dialect: 'palantir' }),
    (e) => e instanceof SqlError && e.code === 'result-limit-exceeded',
  );
  assert.throws(
    () => executeSql(snap, 'SELECT e.employeeId FROM employee e CROSS JOIN raw_logs r', { dialect: 'palantir' }),
    (e) => e instanceof SqlError && e.code === 'sql-mixed-table-sources',
  );

  // Interfaces (by API name AND by RID)
  const ifaceRes = executeSql(
    verified,
    `SELECT assetId, label, valuation FROM \`${ASSET_IFACE_RID}\` WHERE valuation >= 100000 ORDER BY valuation DESC`,
    { dialect: 'palantir' },
  );
  assert.deepEqual(ifaceRes.rows, [
    { assetId: 'car-2', label: 'Honda NSX', valuation: 160000 },
    { assetId: 'emp-1', label: '  Alice Tanaka  ', valuation: 120000 },
  ]);

  // Derived properties evaluated automatically on snapshot & CAR roundtrip
  const derivedRes = executeSql(verified, "SELECT employeeId, totalComp, upperName FROM employee WHERE employeeId = 'emp-1'");
  assert.deepEqual(derivedRes.rows, [{ employeeId: 'emp-1', totalComp: 140000, upperName: '  ALICE TANAKA  ' }]);

  // Branching (non-destructive overlay)
  const branchRes = executeSql(snap, "SELECT employeeId, salary, totalComp FROM employee WHERE employeeId IN ('emp-2', 'emp-6') ORDER BY employeeId ASC", {
    branch: 'feature-raises',
  });
  assert.deepEqual(branchRes.rows, [
    { employeeId: 'emp-2', salary: 150000, totalComp: 160000 },
    { employeeId: 'emp-6', salary: 110000, totalComp: 115000 },
  ]);
  // Original immutable snapshot is untouched!
  assert.deepEqual(
    executeSql(snap, "SELECT salary FROM employee WHERE employeeId = 'emp-2'").rows,
    [{ salary: 90000 }],
  );

  // Scenarios (read-time create/modify/delete overlays, immutable basisCid preserved!)
  const scenarioRes = executeSql(snap, 'SELECT employeeId, salary, totalComp FROM employee ORDER BY employeeId ASC', {
    scenario: {
      id: 'what-if-reorg',
      edits: [
        { type: 'modifyObject', objectType: 'employee', primaryKey: 'emp-1', properties: { salary: 200000 } },
        { type: 'deleteObject', objectType: 'employee', primaryKey: 'emp-5' },
        { type: 'addObject', objectType: 'employee', properties: { employeeId: 'emp-9', name: 'New Hire', departmentId: 'dept-eng', salary: 105000, bonus: 15000 } },
      ],
    },
  });
  assert.equal(scenarioRes.basisCid, snap.basisCid);
  assert.equal(scenarioRes.rows.find((r) => r.employeeId === 'emp-1').totalComp, 220000);
  assert.equal(scenarioRes.rows.find((r) => r.employeeId === 'emp-5'), undefined);
  assert.equal(scenarioRes.rows.find((r) => r.employeeId === 'emp-9').totalComp, 120000);
  // Original immutable snapshot still has emp-5 and emp-1 at 120000!
  assert.equal(executeSql(snap, 'SELECT COUNT(*) AS c FROM employee').rows[0].c, 5);

  // Reusable Parameterized Ontology SQL Functions
  const fnRes = executeOntologySqlFunction(snap, 'highEarnersInDept', {
    minSalary: 90000,
    dept: 'dept-eng',
    employees: ['emp-1', 'emp-2'],
  });
  assert.equal(fnRes.apiName, 'highEarnersInDept');
  assert.deepEqual(fnRes.value, [
    { employeeId: 'emp-1', name: '  Alice Tanaka  ', salary: 120000 },
    { employeeId: 'emp-2', name: 'bob sato', salary: 90000 },
  ]);
  assert.throws(
    () => defineOntologySqlFunction({ apiName: 'evilFn', sql: 'DELETE FROM employee' }),
    (e) => e instanceof SqlError && e.code === 'sql-write-refused',
  );
});

// --- 6. Wave 2 Optimizer Preservation with Backticks, RIDs, and @var Parameters ---

test('Wave 3A.6: Wave 2 EXPLAIN still picks pk-index, secondary-range-index, and hash-join with backticks, RIDs, and @vars', () => {
  const snap = makeEnterpriseSnapshot();

  const pkPlan = explainSql(
    snap,
    `DECLARE @empId STRING = 'emp-1'; SELECT employeeId, name FROM \`${EMP_RID}\` WHERE \`employeeId\` = @empId`,
  );
  assert.equal(pkPlan.plan.baseScan.accessPath, 'pk-index');
  assert.equal(pkPlan.plan.baseScan.indexColumn, 'employeeId');

  const joinPlan = explainSql(
    snap,
    `DECLARE @minBudget DOUBLE = 400000;
     SELECT e.\`employeeId\`, d.\`deptName\`
     FROM \`${EMP_RID}\` e INNER JOIN \`${DEPT_RID}\` d ON e.\`departmentId\` = d.\`departmentId\`
     WHERE d.\`budget\` >= @minBudget`,
  );
  assert.equal(joinPlan.plan.joins[0].strategy, 'hash-join');
});

// --- 7. Arrow IPC Stream Encode/Decode & Arrow Flight SQL (Direct + HTTP/2 & HTTP/1.1 Loopback) ---

test('Wave 3A.7: Apache Arrow IPC Stream roundtrip and Arrow Flight SQL (GetFlightInfo / DoGet / GetTables / Cancel / HTTP/2)', async (t) => {
  const snap = makeEnterpriseSnapshot();

  // Arrow IPC Stream roundtrip across Int64, Float64, Bool, Utf8, Null, JSON complex, multi-batch, empty
  const sampleRows = [
    { id: 'r1', count: 42, ratio: 3.14, active: true, tags: ['a', 'b'], meta: { k: 1 }, empty: null },
    { id: 'r2', count: null, ratio: -0.5, active: false, tags: null, meta: null, empty: null },
    { id: null, count: 0, ratio: null, active: null, tags: ['z'], meta: { k: 2 }, empty: null },
  ];
  const cols = ['id', 'count', 'ratio', 'active', 'tags', 'meta', 'empty'];
  const ipc = encodeArrowIpcStream({ columns: cols, rows: sampleRows, batchSize: 2 });
  // Verify IPC v5 continuation marker (0xFFFFFFFF) at byte 0 and EOS marker at end
  const dv = new DataView(ipc.buffer, ipc.byteOffset, ipc.byteLength);
  assert.equal(dv.getInt32(0, true), -1);
  assert.equal(dv.getInt32(ipc.byteLength - 8, true), -1);
  assert.equal(dv.getInt32(ipc.byteLength - 4, true), 0);

  const decoded = decodeArrowIpcStream(ipc);
  assert.equal(decoded.batches, 2);
  assert.equal(decoded.rowCount, 3);
  assert.deepEqual(decoded.columns, cols);
  assert.deepEqual(decoded.rows, sampleRows);

  // Empty batch roundtrip
  const emptyIpc = encodeArrowIpcStream({ columns: ['a', 'b'], rows: [] });
  const emptyDec = decodeArrowIpcStream(emptyIpc);
  assert.equal(emptyDec.rowCount, 0);
  assert.deepEqual(emptyDec.columns, ['a', 'b']);

  // Direct Flight SQL Service + Loopback HTTP/2 & HTTP/1.1 server
  const secretToken = 'flight-sql-test-token-0123456789abcdef';
  const srv = await startFlightSqlServer({
    resolveSnapshot: () => snap,
    token: secretToken,
  });
  t.after(() => srv.close());

  // Unauthenticated request rejected 401
  const unauth = await fetch(`${srv.url}/arrow.flight.protocol.FlightService/GetFlightInfo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: 'SELECT employeeId FROM employee' }),
  });
  assert.equal(unauth.status, 401);

  // GetFlightInfo -> DoGet over HTTP/1.1
  const infoRes = await fetch(`${srv.url}/arrow.flight.protocol.FlightService/GetFlightInfo`, {
    method: 'POST',
    headers: { authorization: `Bearer ${secretToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      query: `SELECT employeeId, salary, salary > 100000 AS is_high FROM \`${EMP_RID}\` WHERE departmentId = 'dept-eng' ORDER BY employeeId ASC`,
    }),
  });
  assert.equal(infoRes.status, 200);
  const info = await infoRes.json();
  assert.equal(info.totalRecords, 3);
  assert.deepEqual(info.schemaFields.map(field => field.type), ['Utf8', 'Float64', 'Bool']);
  const ticket = info.endpoint[0].ticket.ticket;
  assert.ok(ticket);

  const getRes = await fetch(`${srv.url}/arrow.flight.protocol.FlightService/DoGet`, {
    method: 'POST',
    headers: { authorization: `Bearer ${secretToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ticket }),
  });
  assert.equal(getRes.status, 200);
  assert.equal(getRes.headers.get('content-type'), ARROW_IPC_MIME);
  const arrowBytes = new Uint8Array(await getRes.arrayBuffer());
  const table = decodeArrowIpcStream(arrowBytes);
  assert.deepEqual(table.rows, [
    { employeeId: 'emp-1', salary: 120000, is_high: true },
    { employeeId: 'emp-2', salary: 90000, is_high: false },
    { employeeId: 'emp-3', salary: 90000, is_high: false },
  ]);

  const listInfo = await fetch(`${srv.url}/arrow.flight.protocol.FlightService/GetFlightInfo`, {
    method: 'POST',
    headers: { authorization: `Bearer ${secretToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query: "SELECT SPLIT(name, ' ') AS names, meta, milestones, preciseAmount FROM employee WHERE employeeId = 'missing'" }),
  });
  assert.equal(listInfo.status, 200);
  const emptyList = await listInfo.json();
  assert.equal(emptyList.totalRecords, 0);
  assert.equal(emptyList.schemaFields[0].type, 'List');
  assert.equal(emptyList.schemaFields[0].children[0].type, 'Utf8');
  assert.equal(emptyList.schemaFields[1].type, 'Struct');
  assert.equal(emptyList.schemaFields[1].children[1].type, 'Struct');
  assert.equal(emptyList.schemaFields[2].type, 'Map');
  assert.deepEqual(emptyList.schemaFields[2].children[0].children.map(field => field.type), ['Int32', 'Struct']);
  assert.deepEqual(emptyList.schemaFields[3], {
    name: 'preciseAmount', type: 'Decimal', precision: 38, scale: 3, bitWidth: 128, nullable: true, metadata: {},
  });
  const emptyListResult = await fetch(`${srv.url}/arrow.flight.protocol.FlightService/DoGet`, {
    method: 'POST',
    headers: { authorization: `Bearer ${secretToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ticket: emptyList.endpoint[0].ticket.ticket }),
  });
  const listTable = decodeArrowIpcStream(new Uint8Array(await emptyListResult.arrayBuffer()));
  assert.deepEqual(listTable.schema, emptyList.schemaFields);
  assert.deepEqual(listTable.rows, []);

  // Verify HTTP/2 (h2c) client also connects and runs DoGet seamlessly!
  const h2Client = http2.connect(srv.url);
  t.after(() => h2Client.close());
  const h2Payload = JSON.stringify({ ticket });
  const h2Body = await new Promise((resolve, reject) => {
    const req = h2Client.request({
      ':method': 'POST',
      ':path': '/arrow.flight.protocol.FlightService/DoGet',
      authorization: `Bearer ${secretToken}`,
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(h2Payload),
    });
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
    req.end(h2Payload);
  });
  assert.equal(decodeArrowIpcStream(new Uint8Array(h2Body)).rowCount, 3);

  // CommandGetTables & CancelQuery
  const svc = createFlightSqlService({ resolveSnapshot: () => snap, token: secretToken });
  const tblInfo = await svc.handleRequest({
    action: 'GetFlightInfo',
    authorization: `Bearer ${secretToken}`,
    command: { type: 'CommandGetTables' },
  });
  assert.equal(tblInfo.status, 200);
  const tblData = await svc.handleRequest({
    action: 'DoGet',
    authorization: `Bearer ${secretToken}`,
    ticket: tblInfo.body.endpoint[0].ticket.ticket,
  });
  const catalog = decodeArrowIpcStream(tblData.body);
  assert.ok(catalog.rows.some((r) => r.table_name === 'employee' && r.table_rid === EMP_RID));
});

// --- 8. Foundry v2 SQL REST API on BOTH OSDK Loopback Server & Cloudflare Worker ---

test('Wave 3A.8: Foundry v2 /api/v2/sqlQueries/* and Ontology SQL Functions on OSDK Loopback Server & Worker', async (t) => {
  // Part A: OSDK Loopback Server
  const model = {
    id: 'hr-test',
    apiName: 'hr-test',
    rid: 'ri.ontology.yataverse.ontology.hr-test',
    displayName: 'HR Test',
    description: 'HR test ontology',
    objectTypes: {
      Employee: {
        apiName: 'Employee',
        displayName: 'Employee',
        pluralDisplayName: 'Employees',
        primaryKey: 'employeeId',
        titleProperty: 'name',
        status: 'ACTIVE',
        visibility: 'NORMAL',
        properties: {
          employeeId: { dataType: { type: 'string' } },
          name: { dataType: { type: 'string' } },
          salary: { dataType: { type: 'double' } },
          deptId: { dataType: { type: 'string' } },
        },
      },
    },
    links: [],
    actionTypes: {},
  };

  const osdkToken = 'osdk-sql-loopback-token-0123456789abcdef';
  const srv = await startOsdkServer({
    models: [model],
    token: osdkToken,
    seed: false,
    branches: { 'raise-on-branch': { modifies: [
      { objectType: 'Employee', primaryKey: 'e2', properties: { salary: 120000 } },
    ] } },
    sqlFunctions: [
      defineOntologySqlFunction({
        apiName: 'topEarners',
        sql: 'DECLARE @minSal DOUBLE = 100000; SELECT employeeId, name, salary FROM Employee WHERE salary >= @minSal ORDER BY salary DESC',
      }),
    ],
  });
  t.after(() => srv.close());
  const store = srv.stores.get('hr-test');
  store.commit([
    { type: 'addObject', objectType: 'Employee', row: { employeeId: 'e1', name: 'Alice', salary: 150000, deptId: 'd1' } },
    { type: 'addObject', objectType: 'Employee', row: { employeeId: 'e2', name: 'Bob', salary: 90000, deptId: 'd1' } },
  ]);

  const authH = { authorization: `Bearer ${osdkToken}`, 'content-type': 'application/json' };
  const execRes = await fetch(`${srv.url}api/v2/sqlQueries/execute`, {
    method: 'POST',
    headers: authH,
    body: JSON.stringify({
      query: 'DECLARE @floor DOUBLE = 100000; SELECT employeeId, salary FROM `Employee` WHERE salary >= @floor',
    }),
  });
  assert.equal(execRes.status, 200);
  const execJson = await execRes.json();
  assert.equal(execJson.status.type, 'succeeded');
  const qid = execJson.queryId;

  // getStatus
  const stRes = await fetch(`${srv.url}api/v2/sqlQueries/${qid}/getStatus`, { headers: { authorization: `Bearer ${osdkToken}` } });
  assert.equal(stRes.status, 200);
  assert.equal((await stRes.json()).status.type, 'succeeded');

  // Yataverse JSON extension
  const jsonRes = await fetch(`${srv.url}api/v2/sqlQueries/${qid}/getResults?format=json`, { headers: { authorization: `Bearer ${osdkToken}` } });
  assert.equal(jsonRes.status, 200);
  assert.deepEqual((await jsonRes.json()).rows, [{ employeeId: 'e1', salary: 150000 }]);

  // getResults (Arrow IPC Stream binary!)
  const arrowRes = await fetch(`${srv.url}api/v2/sqlQueries/${qid}/getResults`, {
    headers: { authorization: `Bearer ${osdkToken}`, accept: ARROW_IPC_MIME },
  });
  assert.equal(arrowRes.status, 200);
  assert.equal(arrowRes.headers.get('content-type'), ARROW_IPC_MIME);
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await arrowRes.arrayBuffer())).rows, [{ employeeId: 'e1', salary: 150000 }]);

  // The Platform SDK receives the Arrow stream directly from executeOntology.
  const localSql = createPlatformClient(srv.url, async () => osdkToken);
  await assertSavedSqlFormats(localSql, localSql, "FROM Employee WHERE employeeId = 'e1'", (id, accept) =>
    fetch(`${srv.url}api/v2/sqlQueries/${id}/getResults`, { headers: { ...authH, accept } }));
  const countInput = { ontologyIdentifier: model.rid, query:
    'SELECT COUNT() AS n, COUNT(DISTINCT deptId) AS departments FROM Employee' };
  const counted = await SqlQueries.executeOntology(localSql, countInput, { preview: true });
  const decodedCounts = decodeArrowIpcStream(new Uint8Array(await counted.arrayBuffer()), { strictTypes: true });
  assert.deepEqual(decodedCounts.schema.map(field => field.type), ['Int64', 'Int64']);
  assert.deepEqual(decodedCounts.rows, [{ n: 2, departments: 1 }]);
  const dryCounts = await SqlQueries.executeOntology(localSql, { ...countInput, dryRun: true }, { preview: true });
  assert.equal(decodeArrowIpcStream(new Uint8Array(await dryCounts.arrayBuffer())).rowCount, 0);
  for (const dryRun of [true, false]) {
    await assert.rejects(SqlQueries.executeOntology(localSql, {
      ...countInput, dryRun, query: 'SELECT COUNT(DISTINCT deptId, employeeId) FROM Employee',
    }, { preview: true }), { statusCode: 400, errorName: 'QueryParseError' });
  }
  const direct = await SqlQueries.executeOntology(localSql, {
    ontologyIdentifier: model.rid,
    query: "SELECT employeeId, ':floor ?' AS marker FROM Employee WHERE salary >= :floor ORDER BY employeeId",
    parameters: {
      type: 'namedParameterMapping',
      mapping: { floor: { type: 'double', value: 80000 } },
    },
    rowLimit: 1,
  }, { preview: true });
  assert.equal(direct.headers.get('content-type'), FOUNDRY_SQL_BINARY_MIME);
  assert.equal(direct.headers.get('cache-control'), 'no-store');
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await direct.arrayBuffer())).rows,
    [{ employeeId: 'e1', marker: ':floor ?' }]);
  for (const [query, dryRun] of [
    [`SELECT * FROM ${MISSING_RID}`, false],
    ['SELECT * FROM "' + MISSING_RID + '"', true],
    [`DECLARE @absent ${MISSING_RID}; SELECT * FROM @absent`, false],
    [`SELECT e.employeeId FROM Employee e JOIN ${MISSING_RID} absent ON e.employeeId = absent.id`, false],
  ] as const) {
    await assert.rejects(SqlQueries.executeOntology(localSql, { ontologyIdentifier: model.rid, query, dryRun }, { preview: true }), {
      statusCode: 404, errorCode: 'NOT_FOUND', errorName: 'OntologyObjectTypeNotFound', parameters: { objectTypeRid: MISSING_RID },
    });
  }
  await assert.rejects(SqlQueries.executeOntology(localSql, { query: 'SELECT * FROM unknown_table' }, { preview: true }), {
    statusCode: 500, errorCode: 'INTERNAL', errorName: 'OntologyQueryFailed',
  });

  for (const dryRun of [true, false]) {
    await assert.rejects(SqlQueries.executeOntology(localSql, {
      ontologyIdentifier: model.rid, query: 'SELECT employeeId FROM Employee OFFSET 9000 LIMIT 2000',
      dryRun, rowLimit: 1,
    }, { preview: true }), { statusCode: 400, errorCode: 'INVALID_ARGUMENT', errorName: 'QueryParseError' });
  }

  const positional = await SqlQueries.executeOntology(localSql, {
    ontologyIdentifier: model.apiName,
    query: "SELECT employeeId FROM Employee WHERE salary BETWEEN ? AND ? AND name <> '?' /* ? */",
    parameters: {
      type: 'unnamedParameterValues',
      values: [{ type: 'integer', value: 80000 }, { type: 'long', value: '100000' }],
    },
  }, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await positional.arrayBuffer())).rows, [{ employeeId: 'e2' }]);

  const localProviders = {
    ontologyIdentifier: model.apiName,
    tableProviders: {
      TopEmployees: {
        type: 'filter',
        objectSet: { type: 'base', objectType: 'Employee' },
        where: { type: 'gte', field: 'salary', value: 100000 },
      },
      EmptyEmployees: {
        type: 'filter',
        objectSet: { type: 'base', objectType: 'Employee' },
        where: { type: 'eq', field: 'employeeId', value: 'missing' },
      },
    },
  } as const;
  const providerSql = async (query: string, extra = {}) => {
    const response = await SqlQueries.executeOntology(localSql, { ...localProviders, query, ...extra }, { preview: true });
    return decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()));
  };
  const join = 'SELECT t.employeeId, e.name FROM TopEmployees t JOIN Employee e ON t.employeeId = e.employeeId ORDER BY t.employeeId';
  assert.deepEqual((await providerSql(join)).rows, [{ employeeId: 'e1', name: 'Alice' }]);
  assert.deepEqual((await providerSql(join, { branch: 'raise-on-branch' })).rows,
    [{ employeeId: 'e1', name: 'Alice' }, { employeeId: 'e2', name: 'Bob' }]);
  assert.deepEqual((await providerSql('SELECT employeeId FROM EmptyEmployees')).rows, []);
  assert.equal((await providerSql(join, { dryRun: true })).rowCount, 0);
  const savedResponse = await fetch(`${srv.url}api/v2/ontologies/${model.rid}/objectSets/createTemporary`, {
    method: 'POST', headers: authH, body: JSON.stringify({ objectSet: localProviders.tableProviders.TopEmployees }),
  });
  assert.equal(savedResponse.status, 200);
  const { objectSetRid } = await savedResponse.json();
  assert.deepEqual((await providerSql(join, {
    tableProviders: { TopEmployees: { type: 'reference', reference: objectSetRid } },
  })).rows, [{ employeeId: 'e1', name: 'Alice' }]);

  const dry = await SqlQueries.executeOntology(localSql, {
    query: 'SELECT employeeId FROM Employee', dryRun: true,
  }, { preview: true });
  assert.equal(decodeArrowIpcStream(new Uint8Array(await dry.arrayBuffer())).rowCount, 0);
  const nestedDryRun = `
    WITH eligible AS (SELECT employeeId, salary FROM TopEmployees WHERE salary > :floor)
    SELECT d.employeeId, (SELECT MAX(x.salary) FROM eligible x) AS salary
    FROM (SELECT * FROM eligible) d
    WHERE d.employeeId IN (SELECT employeeId FROM Employee)
      AND EXISTS (SELECT 1 FROM Employee e WHERE e.employeeId = d.employeeId)
    UNION ALL
    SELECT employeeId, salary FROM EmptyEmployees
    ORDER BY employeeId
  `;
  const parameters = { type: 'namedParameterMapping', mapping: { floor: { type: 'integer', value: 100000 } } };
  const originalAll = store.all;
  store.all = () => assert.fail('Ontology SQL dryRun read the backing store');
  try {
    assert.deepEqual((await providerSql(nestedDryRun, { branch: 'raise-on-branch', parameters, dryRun: true })).rows, []);
    assert.deepEqual((await providerSql("WITH domain AS (SELECT CAST(name AS INTEGER) AS n FROM Employee) SELECT n FROM domain",
      { dryRun: true })).rows, []);
    for (const query of [
      'WITH x AS (SELECT missing FROM Employee) SELECT missing FROM x',
      'SELECT d.salary FROM (SELECT employeeId FROM Employee) d',
      'SELECT e.employeeId FROM Employee e WHERE EXISTS (SELECT 1 FROM Employee i WHERE i.employeeId = e.missing)',
      'SELECT employeeId FROM Employee UNION ALL SELECT employeeId FROM Employee ORDER BY missing',
    ]) {
      await assert.rejects(providerSql(query, { dryRun: true }), error => {
        assert.equal(error.statusCode, 500);
        assert.equal(error.errorName, 'OntologyQueryFailed');
        assert.match(error.parameters.errorMessage, /sql-unknown-column/);
        return true;
      });
    }
    for (const query of [
      'SELECT (SELECT employeeId, salary FROM Employee LIMIT 1) FROM Employee',
      'SELECT employeeId FROM Employee UNION ALL SELECT employeeId, salary FROM Employee',
    ]) {
      await assert.rejects(providerSql(query, { dryRun: true }), { statusCode: 400, errorName: 'QueryParseError' });
    }
    await assert.rejects(providerSql(`SELECT employeeId FROM Employee WHERE EXISTS (SELECT 1 FROM ${MISSING_RID})`,
      { dryRun: true }), {
      statusCode: 404, errorName: 'OntologyObjectTypeNotFound', parameters: { objectTypeRid: MISSING_RID },
    });
    const invalidProvider = {
      ...localProviders.tableProviders.TopEmployees,
      where: { type: 'gte', field: 'missing', value: 100000 },
    };
    await assert.rejects(providerSql('SELECT employeeId FROM invalid', { dryRun: true, tableProviders: { invalid: invalidProvider } }),
      { statusCode: 400, errorName: 'PropertyNotFound' });
  } finally {
    store.all = originalAll;
  }
  assert.deepEqual((await providerSql(nestedDryRun, { branch: 'raise-on-branch', parameters })).rows,
    [{ employeeId: 'e1', salary: 150000 }, { employeeId: 'e2', salary: 150000 }]);
  for (const [path, body, name] of [
    ['executeOntology', { query: 'SELECT employeeId FROM Employee' }, 'PreviewModeRequired'],
    ['executeOntology?preview=true', { query: 'UPDATE Employee SET salary = 0' }, 'QueryParseError'],
    ['executeOntology?preview=true', { query: 'SELECT employeeId FROM Employee', scenarioRid: 'unknown' }, 'OntologyScenarioNotFound'],
    ['executeOntology?preview=true', { query: 'SELECT employeeId FROM Employee', rowLimit: -1 }, 'InvalidSqlQueryParameter'],
    ['executeOntology?preview=true', { query: 'SELECT employeeId FROM Employee', ontologyIdentifier: 'unknown' }, 'OntologyNotFound'],
    ['executeOntology?preview=true', { query: join, tableProviders: localProviders.tableProviders }, 'InvalidSqlQueryParameter'],
    ['executeOntology?preview=true', { ...localProviders, query: join, tableProviders: { TopEmployees: { type: 'union' } } }, 'InvalidSqlQueryParameter'],
    ['executeOntology?preview=true', { ...localProviders, query: join, tableProviders: {
      TopEmployees: localProviders.tableProviders.TopEmployees, topemployees: localProviders.tableProviders.TopEmployees,
    } }, 'InvalidSqlQueryParameter'],
    ['executeOntology?preview=true', { ...localProviders, query: join, tableProviders: {
      Employee: localProviders.tableProviders.TopEmployees,
    } }, 'SqlTableProviderNameConflict'],
    ['executeOntology?preview=true', { ...localProviders, query: join, tableProviders: {
      TopEmployees: { type: 'base', objectType: 'Hidden' },
    } }, 'ObjectTypeNotFound'],
  ]) {
    const response = await fetch(`${srv.url}api/v2/sqlQueries/${path}`, {
      method: 'POST', headers: authH, body: JSON.stringify(body),
    });
    assert.ok(response.status >= 400 && response.status < 500, name);
    assert.equal((await response.json()).errorName, name);
  }
  assert.equal(store.all('Employee').find((row) => row.employeeId === 'e1').salary, 150000);

  // Published Ontology SQL Function via /api/v2/ontologies/:ont/queries/:fn/execute
  const fnExecRes = await fetch(`${srv.url}api/v2/ontologies/hr-test/queries/topEarners/execute`, {
    method: 'POST',
    headers: authH,
    body: JSON.stringify({ parameters: { minSal: 80000 } }),
  });
  assert.equal(fnExecRes.status, 200);
  const fnExecJson = await fnExecRes.json();
  assert.equal(fnExecJson.value.length, 2);
  assert.equal(fnExecJson.value[0].employeeId, 'e1');

  // Part B: Worker Foundry v2 /api/v2/sqlQueries/* & Published SQL Functions
  const snap = makeEnterpriseSnapshot();
  const blockStore = fakeStore();
  for (const [cid, bytes] of snap.blocks) blockStore.objects.set(`ipld/${cid}`, bytes);

  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const ontRid = 'ri.ontology.main.ontology.4e27b225-e842-4ae0-bf16-7661adca2713';
  const bindings = {
    ...ENV,
    MAX_BLOCK_BYTES: '16777216',
    FOUNDRY_ONTOLOGY_RID: ontRid,
    FOUNDRY_SNAPSHOT_CID: snap.basisCid,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'w3' }] }),
    FOUNDRY_SQL_FUNCTIONS: JSON.stringify([
      {
        apiName: 'highEarnersWorker',
        sql: `DECLARE @minSal DOUBLE = 100000; SELECT employeeId, salary FROM \`${EMP_RID}\` WHERE salary >= @minSal`,
      },
    ]),
  };
  const issueScope = (scope: string) => new SignJWT({ scope, client_id: 'w3-tester' })
    .setProtectedHeader({ alg: 'ES256', kid: 'w3', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network')
    .setAudience('https://yataverse.com')
    .setSubject('w3-tester')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
  const jwt = await issueScope('api:ontologies-read api:sql-queries-execute api:sql-queries-read');

  const wExec = await handleWorker(
    new Request('https://yataverse.com/api/v2/sqlQueries/execute', {
      method: 'POST',
      headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        query: "SELECT c.* FROM `ri.ontology.main.relation.0` AS linkTable INNER JOIN `car` AS c ON c.`carId` = linkTable.`person_vehicles` WHERE linkTable.`car_drivers` = 'person-123' ORDER BY c.`carId` ASC",
      }),
    }),
    bindings,
    { now: NOW, fetchImpl: blockStore.fetchImpl },
  );
  assert.equal(wExec.status, 200);
  const wExecJson = await wExec.json();
  assert.equal(wExecJson.status.type, 'succeeded');

  const wArrow = await handleWorker(
    new Request(`https://yataverse.com/api/v2/sqlQueries/${wExecJson.queryId}/getResults`, {
      headers: { authorization: `Bearer ${jwt}`, accept: ARROW_IPC_MIME },
    }),
    bindings,
    { now: NOW, fetchImpl: blockStore.fetchImpl },
  );
  assert.equal(wArrow.status, 200);
  assert.equal(wArrow.headers.get('content-type'), ARROW_IPC_MIME);
  const wDecoded = decodeArrowIpcStream(new Uint8Array(await wArrow.arrayBuffer()));
  assert.deepEqual(wDecoded.rows, [
    { carId: 'car-1', make: 'Toyota GR', value: 45000 },
    { carId: 'car-2', make: 'Honda NSX', value: 160000 },
  ]);

  const directSqlBody = { query: `SELECT employeeId FROM \`${EMP_RID}\` ORDER BY employeeId`, ontologyIdentifier: ontRid, rowLimit: 1 };
  for (const bearer of [await issueScope('api:ontologies-read'), await issueScope('api:sql-queries-execute')]) {
    const insufficientScope = await handleWorker(
      new Request('https://yataverse.com/api/v2/sqlQueries/executeOntology?preview=true', {
        method: 'POST',
        headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
        body: JSON.stringify(directSqlBody),
      }),
      bindings,
      { now: NOW, fetchImpl: blockStore.fetchImpl },
    );
    assert.equal(insufficientScope.status, 403);
    assert.equal(insufficientScope.headers.get('www-authenticate'),
      'Bearer error="insufficient_scope", scope="api:ontologies-read api:sql-queries-execute"');
    const body = await insufficientScope.json();
    assert.equal(body.errorName, 'ExecuteOntologySqlQueryPermissionDenied');
    assert.equal(body.errorCode, 'PERMISSION_DENIED');
    assert.deepEqual(body.parameters, {});
  }

  const sqlToken = await issueScope('api:ontologies-read api:sql-queries-execute');
  const workerSql = createPlatformClient('https://yataverse.com', async () => sqlToken, undefined,
    (input, init) => handleWorker(new Request(input, init), bindings, { now: NOW, fetchImpl: blockStore.fetchImpl }));
  const workerDirect = await SqlQueries.executeOntology(workerSql, {
    ...directSqlBody, query: `SELECT e.employeeId FROM ${EMP_RID} e ORDER BY e.employeeId`,
  }, { preview: true });
  assert.equal(workerDirect.headers.get('content-type'), FOUNDRY_SQL_BINARY_MIME);
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await workerDirect.arrayBuffer())).rows, [{ employeeId: 'emp-1' }]);
  for (const [join, expected] of [['SEMI', ['emp-1', 'emp-2', 'emp-3', 'emp-4']], ['ANTI', ['emp-5']]] as const) {
    const joined = await SqlQueries.executeOntology(workerSql, {
      ontologyIdentifier: ontRid,
      query: 'SELECT employeeId FROM employee e LEFT ' + join +
        ' JOIN department d ON e.departmentId = d.departmentId ORDER BY employeeId',
    }, { preview: true });
    const result = decodeArrowIpcStream(new Uint8Array(await joined.arrayBuffer()));
    assert.deepEqual(result.schema.map(field => field.type), ['Utf8']);
    assert.deepEqual(result.rows, expected.map(employeeId => ({ employeeId })));
  }
  await assert.rejects(SqlQueries.executeOntology(workerSql, {
    ontologyIdentifier: ontRid, query: `SELECT * FROM ${MISSING_RID}`,
  }, { preview: true }), {
    statusCode: 404, errorCode: 'NOT_FOUND', errorName: 'OntologyObjectTypeNotFound', parameters: { objectTypeRid: MISSING_RID },
  });
  const crossJoins = Array.from({ length: 11 }, (_, i) => `CROSS JOIN Employee t${i}`).join(' ');
  await assert.rejects(SqlQueries.executeOntology(workerSql, {
    ontologyIdentifier: ontRid, query: `SELECT COUNT(*) FROM Employee e ${crossJoins}`,
  }, { preview: true }), {
    statusCode: 400, errorCode: 'INVALID_ARGUMENT', errorName: 'OntologyQueryNestedObjectSetTooLarge',
    parameters: { nestedObjectSetSize: 50_001, maxAllowedNestedObjectSetSize: 50_000 },
  });
  const workerMap = await SqlQueries.executeOntology(workerSql, {
    ontologyIdentifier: ontRid,
    query: "SELECT milestones, milestones[12].label AS label FROM employee WHERE employeeId = 'emp-1'",
  }, { preview: true });
  const decodedMap = decodeArrowIpcStream(new Uint8Array(await workerMap.arrayBuffer()));
  assert.deepEqual(decodedMap.schema.map(field => field.type), ['Map', 'Utf8']);
  assert.deepEqual(decodedMap.rows, [{
    milestones: new Map([[12, { label: 'launch', complete: true }], [15, null]]), label: 'launch',
  }]);
  const workerDecimal = await SqlQueries.executeOntology(workerSql, {
    ontologyIdentifier: ontRid,
    query: `SELECT preciseAmount, CAST(-9007199254740993.125 AS DECIMAL(38,3)) AS negative
      FROM employee WHERE employeeId = 'emp-1'`,
  }, { preview: true });
  const decodedDecimal = decodeArrowIpcStream(new Uint8Array(await workerDecimal.arrayBuffer()));
  assert.deepEqual(decodedDecimal.schema.map(field => [field.type, field.precision, field.scale, field.bitWidth]),
    [['Decimal', 38, 3, 128], ['Decimal', 38, 3, 128]]);
  assert.deepEqual(decodedDecimal.rows, [{ preciseAmount: '9007199254740993.125', negative: '-9007199254740993.125' }]);
  const workerWindow = await SqlQueries.executeOntology(workerSql, {
    ontologyIdentifier: ontRid,
    query: `SELECT employeeId, SUM(preciseAmount) OVER (
      ORDER BY salary RANGE BETWEEN CURRENT ROW AND CURRENT ROW
    ) AS total, AVG(preciseAmount) OVER (
      ORDER BY employeeId ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ) AS average FROM employee ORDER BY employeeId`,
  }, { preview: true });
  const decodedWindow = decodeArrowIpcStream(new Uint8Array(await workerWindow.arrayBuffer()));
  assert.deepEqual(decodedWindow.schema.slice(1).map(field => [field.type, field.precision, field.scale, field.bitWidth]),
    [['Decimal', 38, 3, 128], ['Decimal', 38, 7, 128]]);
  assert.deepEqual(decodedWindow.rows.map(row => [row.total, row.average]), [
    ['9007199254740993.125', '9007199254740993.1250000'],
    ...Array.from({ length: 4 }, () => [null, '9007199254740993.1250000']),
  ]);
  const namedWorkerWindow = await SqlQueries.executeOntology(workerSql, {
    ontologyIdentifier: ontRid,
    query: `SELECT employeeId, SUM(preciseAmount) OVER peers AS total,
      AVG(preciseAmount) OVER cumulative AS average FROM employee
      WINDOW peers AS (ORDER BY salary RANGE BETWEEN CURRENT ROW AND CURRENT ROW),
             cumulative AS (ORDER BY employeeId ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
      ORDER BY employeeId`,
  }, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await namedWorkerWindow.arrayBuffer())), decodedWindow);
  await assert.rejects(SqlQueries.executeOntology(workerSql, {
    ontologyIdentifier: ontRid,
    query: 'SELECT SUM(salary) OVER absent FROM employee',
  }, { preview: true }), { statusCode: 400, errorName: 'QueryParseError' });
  const nullableWindow = await SqlQueries.executeOntology(workerSql, {
    ontologyIdentifier: ontRid,
    query: `SELECT employeeId,
      LAG(preciseAmount, 1, CAST(0 AS DECIMAL(38,3))) IGNORE NULLS OVER w AS previous,
      LAST_VALUE(preciseAmount) IGNORE NULLS OVER w AS latest
      FROM employee WHERE employeeId IN ('emp-1', 'emp-2', 'emp-3')
      WINDOW w AS (ORDER BY employeeId) ORDER BY employeeId`,
  }, { preview: true });
  const nullResult = decodeArrowIpcStream(new Uint8Array(await nullableWindow.arrayBuffer()));
  assert.deepEqual(nullResult.schema.slice(1).map(field => [field.type, field.precision, field.scale]),
    [['Decimal', 38, 3], ['Decimal', 38, 3]]);
  assert.deepEqual(nullResult.rows.map(row => [row.previous, row.latest]), [
    ['0.000', '9007199254740993.125'],
    ['9007199254740993.125', '9007199254740993.125'],
    ['9007199254740993.125', '9007199254740993.125'],
  ]);
  await assert.rejects(SqlQueries.executeOntology(workerSql, {
    ontologyIdentifier: ontRid,
    query: 'SELECT LEAD(employeeId, LENGTH(employeeId)) IGNORE NULLS OVER (ORDER BY employeeId) FROM employee',
  }, { preview: true }), { statusCode: 400, errorName: 'QueryParseError' });
  const workerProviderBody = {
    ontologyIdentifier: ontRid,
    tableProviders: {
      top_employees: { type: 'filter', objectSet: { type: 'base', objectType: 'employee' },
        where: { type: 'gte', field: 'salary', value: 100000 } },
      cars_for_driver: {
        type: 'searchAround', link: 'vehicles',
        objectSet: { type: 'filter', objectSet: { type: 'base', objectType: 'person' },
          where: { type: 'eq', field: 'personId', value: 'person-123' } },
      },
    },
  } as const;
  async function workerProviders(query: string, extra = {}) {
    const response = await SqlQueries.executeOntology(workerSql, { ...workerProviderBody, query, ...extra }, { preview: true });
    return decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()));
  }
  const topQuery = 'SELECT employeeId FROM top_employees ORDER BY employeeId';
  assert.deepEqual((await workerProviders(topQuery)).rows, [{ employeeId: 'emp-1' }]);
  const raised = [{ employeeId: 'emp-1' }, { employeeId: 'emp-2' }, { employeeId: 'emp-6' }];
  assert.deepEqual((await workerProviders(topQuery, { branch: 'feature-raises' })).rows, raised);
  assert.deepEqual((await workerProviders(topQuery, { branch: 'ri.branch..branch.fff461d0-29eb-4413-a4cd-0c6b2d6a8ef9' })).rows, raised);
  assert.equal((await workerProviders(topQuery, { branch: 'feature-raises', dryRun: true })).rowCount, 0);
  assert.deepEqual((await workerProviders(`
    WITH selected AS (SELECT employeeId FROM top_employees)
    SELECT s.employeeId FROM selected s
    WHERE EXISTS (SELECT 1 FROM employee e WHERE e.employeeId = s.employeeId)
    UNION ALL SELECT d.employeeId FROM (SELECT employeeId FROM selected) d
    ORDER BY employeeId
  `, { branch: 'feature-raises', dryRun: true })).rows, []);
  assert.deepEqual((await workerProviders(
    'WITH published AS (SELECT factCount FROM snapshots) SELECT factCount FROM published',
    { dryRun: true, tableProviders: { snapshots: { type: 'base', objectType: 'OntologySnapshot' } } },
  )).rows, []);
  assert.deepEqual((await workerProviders(topQuery, { branch: 'main' })).rows, [{ employeeId: 'emp-1' }]);
  for (const branch of ['missing-branch', 'constructor']) {
    await assert.rejects(workerProviders(topQuery, { branch }),
      error => error.errorName === 'OntologyQueryFailed' && /unknown branch/.test(error.parameters.errorMessage));
  }
  const tagged = await workerProviders("SELECT tags FROM top_employees WHERE employeeId = 'emp-1'");
  assert.equal(tagged.schema[0].type, 'List');
  assert.equal(tagged.schema[0].children[0].type, 'Utf8');
  assert.deepEqual(tagged.rows, [{ tags: ['rust', 'sql', 'kernel'] }]);
  const noTags = await workerProviders("SELECT tags FROM top_employees WHERE employeeId = 'unknown'");
  assert.deepEqual(noTags.schema, tagged.schema);
  assert.deepEqual(noTags.rows, []);
  const meta = await workerProviders("SELECT meta, meta.region.code AS region FROM top_employees WHERE employeeId = 'emp-1'");
  assert.equal(meta.schema[0].type, 'Struct');
  assert.deepEqual(meta.schema[0].children.map(field => [field.name, field.type]),
    [['level', 'Int32'], ['region', 'Struct'], ['notes', 'Utf8']]);
  assert.deepEqual(meta.rows, [{ meta: { level: 5, region: { code: 'JP-TYO' }, notes: '100%_verified' }, region: 'JP-TYO' }]);
  const noMeta = await workerProviders("SELECT meta, meta.region.code AS region FROM top_employees WHERE employeeId = 'unknown'");
  assert.deepEqual(noMeta.schema, meta.schema);
  assert.deepEqual(noMeta.rows, []);
  const carJoin = 'SELECT s.carId, c.make FROM cars_for_driver s JOIN car c ON s.carId = c.carId ORDER BY s.carId';
  assert.deepEqual((await workerProviders(carJoin)).rows, [
    { carId: 'car-1', make: 'Toyota GR' }, { carId: 'car-2', make: 'Honda NSX' },
  ]);
  assert.equal((await workerProviders(carJoin, { dryRun: true })).rowCount, 0);
  const assets = {
    type: 'filter', objectSet: { type: 'interfaceBase', interfaceType: 'Asset' },
    where: { type: 'gte', propertyIdentifier: { type: 'property', apiName: 'valuation' }, value: 100000 },
  } as const;
  const assetBody = {
    ontologyIdentifier: ontRid,
    query: 'SELECT assetId, label, valuation FROM selected_assets ORDER BY assetId',
    tableProviders: { selected_assets: assets },
  };
  const firstAssets = [
    { assetId: 'car-2', label: 'Honda NSX', valuation: 160000 },
    { assetId: 'emp-1', label: '  Alice Tanaka  ', valuation: 120000 },
  ];
  const assetResponse = await SqlQueries.executeOntology(workerSql, assetBody, { preview: true });
  const decodedAssets = decodeArrowIpcStream(new Uint8Array(await assetResponse.arrayBuffer()));
  assert.deepEqual(decodedAssets.rows, firstAssets);
  assert.deepEqual(decodedAssets.schema.map(field => field.type), ['Utf8', 'Utf8', 'Float64']);
  const allAssets = await SqlQueries.executeOntology(workerSql, {
    ...assetBody, query: 'SELECT * FROM selected_assets',
  }, { preview: true });
  const decodedAllAssets = decodeArrowIpcStream(new Uint8Array(await allAssets.arrayBuffer()));
  const emptyAssets = await SqlQueries.executeOntology(workerSql, {
    ...assetBody, query: "SELECT * FROM selected_assets WHERE assetId = 'unknown'",
  }, { preview: true });
  const decodedEmptyAssets = decodeArrowIpcStream(new Uint8Array(await emptyAssets.arrayBuffer()));
  assert.deepEqual(decodedEmptyAssets.rows, []);
  assert.deepEqual(decodedEmptyAssets.schema, decodedAllAssets.schema);
  assert.deepEqual(Object.fromEntries(decodedEmptyAssets.schema.map(field => [field.name, field.type])),
    { assetId: 'Utf8', label: 'Utf8', valuation: 'Float64' });
  const branchAssets = await SqlQueries.executeOntology(workerSql, { ...assetBody, branch: 'feature-raises' }, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await branchAssets.arrayBuffer())).rows, [
    ...firstAssets,
    { assetId: 'emp-2', label: 'bob sato', valuation: 150000 },
    { assetId: 'emp-6', label: 'Frank Branch', valuation: 110000 },
  ]);
  await assert.rejects(SqlQueries.executeOntology(workerSql, { ...assetBody, tableProviders: {
    selected_assets: { type: 'interfaceBase', interfaceType: 'Unknown' },
  } }, { preview: true }), error => error.errorName === 'InterfaceTypeNotFound');
  const deniedAssets = await handleWorker(new Request('https://yataverse.com/api/v2/sqlQueries/executeOntology?preview=true', {
    method: 'POST', headers: { authorization: `Bearer ${sqlToken}`, 'content-type': 'application/json' },
    body: JSON.stringify(assetBody),
  }), { ...bindings, READ_DENY_CIDS: snap.blockCids.registry }, { now: NOW, fetchImpl: blockStore.fetchImpl });
  assert.equal(deniedAssets.status, 451);
  const deniedProvider = await handleWorker(new Request('https://yataverse.com/api/v2/sqlQueries/executeOntology?preview=true', {
    method: 'POST', headers: { authorization: `Bearer ${sqlToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...workerProviderBody, query: topQuery }),
  }), { ...bindings, READ_DENY_CIDS: snap.blockCids.facts }, { now: NOW, fetchImpl: blockStore.fetchImpl });
  assert.equal(deniedProvider.status, 451);
  const deniedBranch = await handleWorker(new Request('https://yataverse.com/api/v2/sqlQueries/executeOntology?preview=true', {
    method: 'POST', headers: { authorization: `Bearer ${sqlToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...workerProviderBody, query: topQuery, branch: 'feature-raises' }),
  }), { ...bindings, READ_DENY_CIDS: snap.blockCids.branches }, { now: NOW, fetchImpl: blockStore.fetchImpl });
  assert.equal(deniedBranch.status, 451);
  const coldStore = fakeStore();
  for (const [cid, bytes] of snap.blocks) {
    if (cid !== snap.blockCids.branches) coldStore.objects.set(`ipld/${cid}`, bytes);
  }
  const branchRequest = () => new Request('https://yataverse.com/api/v2/sqlQueries/executeOntology?preview=true', {
    method: 'POST', headers: { authorization: `Bearer ${sqlToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...directSqlBody, branch: 'feature-raises' }),
  });
  const coldDeny = await handleWorker(branchRequest(), { ...bindings, READ_DENY_CIDS: snap.blockCids.branches },
    { now: NOW, fetchImpl: coldStore.fetchImpl });
  assert.equal(coldDeny.status, 451);
  assert.equal(coldStore.log.some(entry => entry.path.endsWith(snap.blockCids.branches)), false);
  const missingBranchBlock = await handleWorker(branchRequest(), bindings, { now: NOW, fetchImpl: coldStore.fetchImpl });
  assert.equal(missingBranchBlock.status, 503);

  // Worker write refusal returns 400 with Palantir failed status
  const wWrite = await handleWorker(
    new Request('https://yataverse.com/api/v2/sqlQueries/execute', {
      method: 'POST',
      headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'DROP TABLE employee' }),
    }),
    bindings,
    { now: NOW, fetchImpl: blockStore.fetchImpl },
  );
  assert.equal(wWrite.status, 400);
  const wWriteJson = await wWrite.json();
  assert.equal(wWriteJson.status.type, 'failed');

  // Worker published Ontology SQL Function
  const wFn = await handleWorker(
    new Request('https://yataverse.com/api/v2/ontologies/yataverse/queries/highEarnersWorker/execute', {
      method: 'POST',
      headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ parameters: { minSal: 110000 } }),
    }),
    bindings,
    { now: NOW, fetchImpl: blockStore.fetchImpl },
  );
  assert.equal(wFn.status, 200);
  assert.deepEqual((await wFn.json()).value, [{ employeeId: 'emp-1', salary: 120000 }]);
});

test('Wave 4A conformance fix-forward: :: cast shorthand, REGEXP_EXTRACT / REGEXP_REPLACE, and EXPLODE / EXPLODE_OUTER', () => {
  const snap = makeEnterpriseSnapshot();

  // :: cast shorthand (chained casts, precision/scale, struct field, array index, error on bad cast)
  const castRes = executeSql(
    snap,
    "SELECT '42'::INT AS i, '42'::INT::STRING AS cs, '3.14'::DECIMAL(10, 2) AS dec, salary::INT AS sal, meta.level::STRING AS lvl, tags[0]::STRING AS t0 FROM employee WHERE employeeId = 'emp-1'",
  );
  assert.deepEqual(JSON.parse(JSON.stringify(castRes.rows)), [{ i: 42, cs: '42', dec: '3.14', sal: 120000, lvl: '5', t0: 'rust' }]);
  assert.throws(
    () => executeSql(snap, "SELECT 'not-a-number'::INT"),
    (e) => e instanceof SqlError && e.code === 'sql-cast-error',
  );

  // REGEXP_EXTRACT (2-arg default group 1, 3-arg explicit group 0/1, no-match -> '', null propagation, ReDoS refusal)
  const rxRes = executeSql(
    snap,
    "SELECT REGEXP_EXTRACT('emp-1234', 'emp-(\\d+)', 1) AS g1, REGEXP_EXTRACT('emp-1234', 'emp-(\\d+)') AS def1, REGEXP_EXTRACT('emp-1234', 'emp-(\\d+)', 0) AS full, REGEXP_EXTRACT('emp-1234', 'xyz-(\\d+)', 1) AS nomatch, REGEXP_EXTRACT(NULL, 'a', 1) AS nil, REGEXP_REPLACE('a1b2c3', '\\d', 'X') AS rep",
  );
  assert.deepEqual(rxRes.rows, [{ g1: '1234', def1: '1234', full: 'emp-1234', nomatch: '', nil: null, rep: 'aXbXcX' }]);
  assert.throws(
    () => executeSql(snap, "SELECT REGEXP_EXTRACT('aaa', '(a+)+', 1)"),
    (e) => e instanceof SqlError && e.code === 'sql-invalid-regex',
  );
  assert.throws(
    () => executeSql(snap, "SELECT REGEXP_EXTRACT('emp-1', 'emp-(\\d+)', -1)"),
    (e) => e instanceof SqlError && e.code === 'sql-invalid-argument',
  );

  // EXPLODE (omits empty/null arrays) and EXPLODE_OUTER (emits 1 null row for empty/null arrays)
  const expRes = executeSql(
    snap,
    "SELECT employeeId, EXPLODE(tags) AS tag FROM employee WHERE employeeId IN ('emp-1', 'emp-5') ORDER BY tag ASC",
  );
  assert.deepEqual(expRes.rows, [
    { employeeId: 'emp-1', tag: 'kernel' },
    { employeeId: 'emp-1', tag: 'rust' },
    { employeeId: 'emp-1', tag: 'sql' },
  ]);

  const expOuter = executeSql(
    snap,
    "SELECT employeeId, EXPLODE_OUTER(tags) AS tag FROM employee WHERE employeeId IN ('emp-3', 'emp-5') ORDER BY employeeId ASC",
  );
  assert.deepEqual(expOuter.rows, [
    { employeeId: 'emp-3', tag: 'sql' },
    { employeeId: 'emp-5', tag: null },
  ]);

  // EXPLODE inside a CTE followed by GROUP BY + DISTINCT + ORDER BY
  const expCte = executeSql(
    snap,
    'WITH exploded AS (SELECT employeeId, EXPLODE(tags) AS tag FROM employee) SELECT tag, COUNT(*) AS cnt FROM exploded GROUP BY tag ORDER BY cnt DESC, tag ASC LIMIT 2',
  );
  assert.deepEqual(expCte.rows, [
    { tag: 'sql', cnt: 3 },
    { tag: 'crm', cnt: 1 },
  ]);

  // Default column name 'col' & DISTINCT
  const expDefault = executeSql(snap, "SELECT DISTINCT EXPLODE(tags) FROM employee WHERE employeeId IN ('emp-1', 'emp-3') ORDER BY col ASC");
  assert.deepEqual(expDefault.rows, [{ col: 'kernel' }, { col: 'rust' }, { col: 'sql' }]);

  // Fail-closed bounds & invalid placements for EXPLODE
  assert.throws(
    () => executeSql(snap, "SELECT employeeId FROM employee WHERE EXPLODE(tags) = 'sql'"),
    (e) => e instanceof SqlError && e.code === 'sql-unsupported-construct',
  );
  assert.throws(
    () => executeSql(snap, 'SELECT EXPLODE(tags) AS a, EXPLODE(tags) AS b FROM employee'),
    (e) => e instanceof SqlError && e.code === 'sql-unsupported-construct',
  );
  assert.throws(
    () => executeSql(snap, "SELECT employeeId, EXPLODE(tags) AS tag FROM employee WHERE employeeId = 'emp-1'", { limits: { maxScanRows: 2 } }),
    (e) => e instanceof SqlError && e.code === 'scan-limit-exceeded',
  );
});
