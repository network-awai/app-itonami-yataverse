import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOntologySnapshot, buildVisibilityFilter } from '../src/ontology.mts';
import {
  executeSql,
  explainSql,
  parseSql,
  SqlError,
  DEFAULT_SQL_LIMITS,
  clearSqlAstCache,
  getSqlAstCacheStats,
} from '../src/ontology-sql.mts';
import {
  SQL_AST_CACHE_MAX_ENTRIES,
  MAX_SECONDARY_INDEXES_PER_TABLE,
  compareValues,
  getTableIndexStats,
} from '../src/ontology-sql-planner.mts';

// --- Unoptimized Reference SQL Evaluator for Correctness-Parity Verification ---
// Straightforward full-scan + nested-loop + full-sort reference implementation matching Wave 1 semantics.

function refLikeMatch(value, pattern) {
  if (value === null || value === undefined || pattern === null || pattern === undefined) return false;
  const s = String(value);
  const p = String(pattern);
  let si = 0, pi = 0, starIdx = -1, matchIdx = 0;
  while (si < s.length) {
    if (pi < p.length && (p[pi] === '_' || p[pi] === s[si])) { si += 1; pi += 1; }
    else if (pi < p.length && p[pi] === '%') { starIdx = pi++; matchIdx = si; }
    else if (starIdx !== -1) { pi = starIdx + 1; si = ++matchIdx; }
    else return false;
  }
  while (pi < p.length && p[pi] === '%') pi += 1;
  return pi === p.length;
}

function refLookup(rowCtx, table, column) {
  const colLower = column.toLowerCase();
  if (table) {
    const tObj = rowCtx.byAlias.get(table.toLowerCase());
    if (!tObj) throw new SqlError('sql-unknown-table-alias', table);
    for (const [k, v] of Object.entries(tObj)) {
      if (k.toLowerCase() === colLower) return v;
    }
    return null;
  }
  if (rowCtx.projected && Object.hasOwn(rowCtx.projected, column)) return rowCtx.projected[column];
  let found = false;
  let value = null;
  for (const tObj of rowCtx.byAlias.values()) {
    if (!tObj) continue;
    for (const [k, v] of Object.entries(tObj)) {
      if (k.toLowerCase() === colLower) {
        if (found) throw new SqlError('sql-ambiguous-column', column);
        found = true;
        value = v;
      }
    }
  }
  return value;
}

function refEval(expr, rowCtx, groupRows = null) {
  switch (expr.kind) {
    case 'literal': return expr.value;
    case 'column': return refLookup(rowCtx, expr.table, expr.column);
    case 'unary': {
      const v = refEval(expr.expr, rowCtx, groupRows);
      return v === null || v === undefined ? null : -Number(v);
    }
    case 'not': return !refEval(expr.expr, rowCtx, groupRows);
    case 'is_null': {
      const v = refEval(expr.expr, rowCtx, groupRows);
      const isNull = v === null || v === undefined;
      return expr.negated ? !isNull : isNull;
    }
    case 'in': {
      const v = refEval(expr.expr, rowCtx, groupRows);
      const matched = expr.items.some((it) => {
        const iv = refEval(it, rowCtx, groupRows);
        return v !== null && v !== undefined && iv !== null && iv !== undefined && compareValues(v, iv) === 0;
      });
      return expr.negated ? !matched : matched;
    }
    case 'like': {
      const m = refLikeMatch(refEval(expr.expr, rowCtx, groupRows), refEval(expr.pattern, rowCtx, groupRows));
      return expr.negated ? !m : m;
    }
    case 'between': {
      const v = refEval(expr.expr, rowCtx, groupRows);
      const lo = refEval(expr.low, rowCtx, groupRows);
      const hi = refEval(expr.high, rowCtx, groupRows);
      const m = v !== null && v !== undefined && lo !== null && lo !== undefined && hi !== null && hi !== undefined
        && compareValues(v, lo) >= 0 && compareValues(v, hi) <= 0;
      return expr.negated ? !m : m;
    }
    case 'call': {
      const vals = expr.args.map((a) => refEval(a, rowCtx, groupRows));
      if (expr.fn === 'LOWER') return vals[0] == null ? null : String(vals[0]).toLowerCase();
      if (expr.fn === 'UPPER') return vals[0] == null ? null : String(vals[0]).toUpperCase();
      if (expr.fn === 'LENGTH') return vals[0] == null ? null : String(vals[0]).length;
      if (expr.fn === 'COALESCE') return vals.find((v) => v !== null && v !== undefined) ?? null;
      throw new SqlError('sql-unsupported-function', expr.fn);
    }
    case 'agg': {
      if (expr.fn === 'COUNT' && expr.arg.kind === 'star') return groupRows.length;
      let vals = groupRows.map((r) => refEval(expr.arg, r, null)).filter((v) => v !== null && v !== undefined);
      if (expr.distinct) {
        const seen = new Set();
        vals = vals.filter((v) => {
          const k = `${typeof v}:${String(v)}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
      }
      if (expr.fn === 'COUNT') return vals.length;
      if (vals.length === 0) return null;
      if (expr.fn === 'MIN') return vals.reduce((a, b) => (compareValues(a, b) <= 0 ? a : b));
      if (expr.fn === 'MAX') return vals.reduce((a, b) => (compareValues(a, b) >= 0 ? a : b));
      const nums = vals.map(Number).filter(Number.isFinite);
      if (nums.length === 0) return null;
      const sum = nums.reduce((a, b) => a + b, 0);
      return expr.fn === 'SUM' ? sum : sum / nums.length;
    }
    case 'binary': {
      if (expr.op === 'AND') return Boolean(refEval(expr.left, rowCtx, groupRows)) && Boolean(refEval(expr.right, rowCtx, groupRows));
      if (expr.op === 'OR') return Boolean(refEval(expr.left, rowCtx, groupRows)) || Boolean(refEval(expr.right, rowCtx, groupRows));
      const l = refEval(expr.left, rowCtx, groupRows);
      const r = refEval(expr.right, rowCtx, groupRows);
      if (expr.op === '+' || expr.op === '-' || expr.op === '*' || expr.op === '/') {
        if (l === null || r === null || l === undefined || r === undefined) return null;
        const ln = Number(l), rn = Number(r);
        if (!Number.isFinite(ln) || !Number.isFinite(rn)) return null;
        if (expr.op === '+') return ln + rn;
        if (expr.op === '-') return ln - rn;
        if (expr.op === '*') return ln * rn;
        return rn === 0 ? null : ln / rn;
      }
      if (l === null || r === null || l === undefined || r === undefined) return false;
      const c = compareValues(l, r);
      if (expr.op === '=') return c === 0;
      if (expr.op === '!=') return c !== 0;
      if (expr.op === '<') return c < 0;
      if (expr.op === '<=') return c <= 0;
      if (expr.op === '>') return c > 0;
      if (expr.op === '>=') return c >= 0;
      throw new SqlError('sql-unsupported-operator', expr.op);
    }
    default:
      throw new SqlError('sql-unsupported-expression', expr.kind);
  }
}

function refHasAgg(expr) {
  if (!expr) return false;
  if (expr.kind === 'agg') return true;
  if (expr.kind === 'binary') return refHasAgg(expr.left) || refHasAgg(expr.right);
  if (expr.kind === 'unary' || expr.kind === 'not' || expr.kind === 'is_null') return refHasAgg(expr.expr);
  if (expr.kind === 'call') return expr.args.some(refHasAgg);
  if (expr.kind === 'in') return refHasAgg(expr.expr) || expr.items.some(refHasAgg);
  if (expr.kind === 'like') return refHasAgg(expr.expr) || refHasAgg(expr.pattern);
  if (expr.kind === 'between') return refHasAgg(expr.expr) || refHasAgg(expr.low) || refHasAgg(expr.high);
  return false;
}

function refDefaultCol(expr, i) {
  if (expr.kind === 'column') return expr.column;
  if (expr.kind === 'agg') {
    const inner = expr.arg.kind === 'star' ? 'all' : (expr.arg.kind === 'column' ? expr.arg.column : `expr${i}`);
    return `${expr.fn.toLowerCase()}_${inner}`;
  }
  return `col_${i + 1}`;
}

function executeReferenceSql(snapshot, sql, opts = {}) {
  const ast = parseSql(sql);
  const visible = buildVisibilityFilter(opts);
  const baseRows = snapshot.tables.get(ast.from.table.toLowerCase()).rows.filter(visible);
  const baseAlias = ast.from.alias.toLowerCase();
  let working = baseRows.map((r) => ({ byAlias: new Map([[baseAlias, r]]) }));

  for (const j of ast.joins) {
    const rightRows = snapshot.tables.get(j.table.toLowerCase()).rows.filter(visible);
    const rightAlias = j.alias.toLowerCase();
    const next = [];
    for (const leftCtx of working) {
      let matched = false;
      for (const rr of rightRows) {
        const merged = new Map(leftCtx.byAlias);
        merged.set(rightAlias, rr);
        const cand = { byAlias: merged };
        if (refEval(j.on, cand)) { next.push(cand); matched = true; }
      }
      if (!matched && j.kind === 'left') {
        const merged = new Map(leftCtx.byAlias);
        merged.set(rightAlias, {});
        next.push({ byAlias: merged });
      }
    }
    working = next;
  }

  if (ast.where) working = working.filter((ctx) => Boolean(refEval(ast.where, ctx)));

  const isAgg = Boolean(ast.groupBy) || ast.select.some((s) => refHasAgg(s.expr)) || refHasAgg(ast.having);
  let entries = [];
  if (isAgg) {
    const groups = new Map();
    if (ast.groupBy && ast.groupBy.length > 0) {
      for (const ctx of working) {
        const k = JSON.stringify(ast.groupBy.map((g) => refEval(g, ctx)));
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(ctx);
      }
    } else {
      groups.set('__all__', working);
    }
    for (const groupRows of groups.values()) {
      const sampleCtx = groupRows[0] ?? { byAlias: new Map([[baseAlias, {}]]) };
      if (ast.having && !refEval(ast.having, sampleCtx, groupRows)) continue;
      const projected = {};
      ast.select.forEach((item, i) => {
        projected[item.alias ?? refDefaultCol(item.expr, i)] = refEval(item.expr, sampleCtx, groupRows);
      });
      entries.push({ projected, ctx: { ...sampleCtx, projected }, groupRows });
    }
  } else {
    for (const ctx of working) {
      const projected = {};
      ast.select.forEach((item, i) => {
        if (item.expr.kind === 'star') {
          if (item.expr.table) {
            const tObj = ctx.byAlias.get(item.expr.table.toLowerCase());
            for (const [k, v] of Object.entries(tObj)) projected[k] = v;
          } else {
            for (const [al, tObj] of ctx.byAlias.entries()) {
              for (const [k, v] of Object.entries(tObj)) {
                const key = ctx.byAlias.size > 1 && Object.hasOwn(projected, k) ? `${al}_${k}` : k;
                projected[key] = v;
              }
            }
          }
        } else {
          projected[item.alias ?? refDefaultCol(item.expr, i)] = refEval(item.expr, ctx);
        }
      });
      entries.push({ projected, ctx: { ...ctx, projected }, groupRows: null });
    }
  }

  if (ast.distinct) {
    const seen = new Set();
    entries = entries.filter((e) => {
      const k = JSON.stringify(e.projected);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  if (ast.orderBy && ast.orderBy.length > 0) {
    entries.sort((a, b) => {
      for (const spec of ast.orderBy) {
        const c = compareValues(refEval(spec.expr, a.ctx, a.groupRows), refEval(spec.expr, b.ctx, b.groupRows));
        if (c !== 0) return spec.dir === 'DESC' ? -c : c;
      }
      return 0;
    });
  }

  const sliced = ast.offset > 0 ? entries.slice(ast.offset) : entries;
  const limited = ast.limit !== null ? sliced.slice(0, ast.limit) : sliced;
  return limited.map((e) => e.projected);
}

// --- Fixture Builders ---

function buildOrgSnapshot({ empCount = 120, deptCount = 8, projCount = 20 } = {}) {
  const facts = [];
  const regions = ['jp-east', 'jp-west', 'us-west', 'eu-central'];
  const statuses = ['active', 'active', 'active', 'leave', 'inactive'];

  for (let d = 0; d < deptCount; d++) {
    facts.push({
      id: `dept-${d}`,
      connectorId: d % 2 === 0 ? 'hr.dept.primary' : 'hr.dept.partner',
      departmentId: `dept-${d}`,
      deptName: `Department ${d}`,
      region: regions[d % regions.length],
      minSalary: 95_000 + d * 5_000,
      jurisdiction: d % 3 === 0 ? 'jp-tokyo' : 'jp-national',
    });
  }

  for (let p = 0; p < projCount; p++) {
    facts.push({
      id: `proj-${p}`,
      connectorId: 'hr.proj',
      projectId: `proj-${p}`,
      title: `Project ${p}`,
      budget: 500_000 + p * 25_000,
      active: p % 4 !== 0,
      jurisdiction: p % 3 === 0 ? 'jp-tokyo' : 'jp-national',
    });
  }

  let assignId = 0;
  for (let e = 0; e < empCount; e++) {
    // Deliberately include ties in salary, some NULL salaries, and some unmatched dept IDs for LEFT JOIN tests
    const salary = e % 17 === 0 ? null : 80_000 + ((e * 7) % 19) * 5_000;
    const bonus = 5_000 + (e % 7) * 2_500;
    const deptId = e % 13 === 0 ? 'dept-unmatched' : (e % 23 === 0 ? null : `dept-${e % deptCount}`);
    const empId = `emp-${String(e).padStart(4, '0')}`;
    facts.push({
      id: empId,
      connectorId: e % 4 === 0 ? 'hr.emp.partner' : 'hr.emp.core',
      employeeId: empId,
      name: `Employee ${e}`,
      departmentId: deptId,
      region: regions[e % regions.length],
      salary,
      bonus,
      status: statuses[e % statuses.length],
      level: (e % 6) + 1,
      jurisdiction: e % 3 === 0 ? 'jp-tokyo' : 'jp-national',
    });

    // Assign 0 to 3 projects per employee (M:N junction)
    const numProjs = e % 5 === 0 ? 0 : (e % 3) + 1;
    for (let k = 0; k < numProjs; k++) {
      const pid = `proj-${(e + k * 3) % projCount}`;
      const aid = `asgn-${assignId++}`;
      facts.push({
        id: aid,
        connectorId: 'hr.assign',
        assignmentId: aid,
        employeeId: empId,
        projectId: pid,
        role: k === 0 ? 'lead' : 'member',
        hours: 10 + ((e + k) % 4) * 10,
        jurisdiction: e % 3 === 0 ? 'jp-tokyo' : 'jp-national',
      });
    }
  }

  return buildOntologySnapshot({
    id: 'wave2-org-fixture',
    includeDefaults: false,
    objectTypes: [
      {
        id: 'employee',
        name: 'Employee',
        attributes: { employeeId: 'string', name: 'string' },
        key: ['employeeId'],
      },
      {
        id: 'department',
        name: 'Department',
        attributes: { departmentId: 'string', deptName: 'string' },
        key: ['departmentId'],
      },
      {
        id: 'project',
        name: 'Project',
        attributes: { projectId: 'string', title: 'string' },
        key: ['projectId'],
      },
      {
        id: 'employee_project',
        name: 'EmployeeProject',
        attributes: { assignmentId: 'string', employeeId: 'string', projectId: 'string' },
        key: ['assignmentId'],
      },
    ],
    connectors: [
      { id: 'hr.emp.core', objectType: 'employee' },
      { id: 'hr.emp.partner', objectType: 'employee' },
      { id: 'hr.dept.primary', objectType: 'department' },
      { id: 'hr.dept.partner', objectType: 'department' },
      { id: 'hr.proj', objectType: 'project' },
      { id: 'hr.assign', objectType: 'employee_project' },
    ],
    facts,
  }, {
    limits: { maxFacts: 100_000, maxQuads: 500_000, maxBytes: 64 * 1024 * 1024 },
  });
}

// --- 1. Prepared AST LRU Cache ---

test('Wave 2.1: SQL AST LRU cache hits on repeated queries, evicts cleanly past 256, and still enforces maxQueryBytes', () => {
  clearSqlAstCache();
  const snap = buildOrgSnapshot({ empCount: 20, deptCount: 4, projCount: 5 });

  const q1 = "SELECT employeeId, name FROM employee WHERE employeeId = 'emp-0005'";
  const r1 = executeSql(snap, q1);
  assert.equal(r1.rowCount, 1);
  assert.equal(getSqlAstCacheStats().misses, 1);
  assert.equal(getSqlAstCacheStats().hits, 0);

  // Repeat with surrounding whitespace -> cache hit
  const r2 = executeSql(snap, `   ${q1}  `);
  assert.deepEqual(r2.rows, r1.rows);
  assert.equal(getSqlAstCacheStats().misses, 1);
  assert.equal(getSqlAstCacheStats().hits, 1);

  // Enforce maxQueryBytes BEFORE cache lookup
  assert.throws(
    () => parseSql(q1, { maxQueryBytes: 10 }),
    (e) => e instanceof SqlError && e.code === 'sql-query-too-large',
  );

  // Fill past SQL_AST_CACHE_MAX_ENTRIES (256) and verify bounded size
  for (let i = 0; i < SQL_AST_CACHE_MAX_ENTRIES + 20; i++) {
    parseSql(`SELECT employeeId FROM employee WHERE level = ${i}`);
  }
  const stats = getSqlAstCacheStats();
  assert.equal(stats.entries, SQL_AST_CACHE_MAX_ENTRIES);

  const legacy = parseSql('SELECT 1L', { dialect: 'yataverse' });
  const spark = parseSql('SELECT 1L', { dialect: 'palantir' });
  assert.equal(legacy.select[0].alias, 'L');
  assert.equal(legacy.select[0].expr.value, 1);
  assert.equal(spark.select[0].alias, null);
  assert.equal(spark.select[0].expr.value, 1n);
  assert.equal(parseSql(' SELECT 1L ', { dialect: 'yataverse' }), legacy);
  assert.equal(parseSql(' SELECT 1L ', { dialect: 'palantir' }), spark);
});

// --- 2. Correctness Parity: Indexes, Pushdown, Hash Join, Top-N Heap, Aggs, LEFT JOIN ---

test('Wave 2.2: exact result parity vs unoptimized reference across PK, IN, range, joins, LEFT JOIN edge cases, GROUP BY, DISTINCT, ORDER BY/Top-N', () => {
  const snap = buildOrgSnapshot({ empCount: 120, deptCount: 8, projCount: 15 });

  const queries = [
    // PK lookup (=, reversed, miss, IN with duplicates & NULL)
    "SELECT employeeId, name, salary FROM employee WHERE employeeId = 'emp-0042'",
    "SELECT employeeId, name FROM employee WHERE 'emp-0042' = employeeId",
    "SELECT employeeId, name FROM employee WHERE employeeId = 'emp-9999'",
    "SELECT employeeId, name FROM employee WHERE employeeId IN ('emp-0001', 'emp-0010', 'emp-0001', 'emp-missing') ORDER BY employeeId ASC",
    "SELECT employeeId FROM employee WHERE employeeId IN ('emp-0003', NULL) ORDER BY employeeId ASC",
    'SELECT employeeId FROM employee WHERE employeeId = NULL',

    // Secondary hash index (=, IN, case-insensitive column identifiers)
    "SELECT employeeId, name FROM employee WHERE departmentId = 'dept-3' ORDER BY employeeId ASC",
    "SELECT EMPLOYEEID, SALARY FROM employee WHERE DEPARTMENTID IN ('dept-1', 'dept-4') AND status = 'active' ORDER BY employeeId ASC",
    "SELECT employeeId FROM employee WHERE departmentId = 'dept-none'",

    // Secondary sorted range index (>, >=, <, <=, BETWEEN, reversed, combined bounds, empty contradiction)
    'SELECT employeeId, salary FROM employee WHERE salary >= 150000 ORDER BY salary DESC, employeeId ASC',
    'SELECT employeeId, salary FROM employee WHERE salary > 120000 AND salary <= 145000 ORDER BY employeeId ASC',
    'SELECT employeeId, salary FROM employee WHERE 110000 <= salary AND 130000 > salary ORDER BY employeeId ASC',
    'SELECT employeeId, salary FROM employee WHERE salary BETWEEN 100000 AND 125000 ORDER BY salary ASC, employeeId ASC',
    'SELECT employeeId FROM employee WHERE salary > 200000 AND salary < 100000',
    'SELECT employeeId FROM employee WHERE salary BETWEEN 150000 AND 100000',

    // Non-sargable fallback predicates
    'SELECT employeeId, salary, bonus FROM employee WHERE salary + bonus >= 160000 ORDER BY employeeId ASC',
    "SELECT employeeId FROM employee WHERE LOWER(departmentId) = 'dept-2' ORDER BY employeeId ASC",
    "SELECT employeeId FROM employee WHERE name LIKE 'Employee 1_' ORDER BY employeeId ASC",
    'SELECT employeeId FROM employee WHERE salary IS NULL ORDER BY employeeId ASC',
    "SELECT employeeId FROM employee WHERE status != 'active' AND salary IS NOT NULL ORDER BY employeeId ASC",

    // 1:N INNER JOIN (normal & reversed ON, composite multi-key, residual non-equi ON)
    'SELECT e.employeeId, d.deptName, e.salary FROM employee e INNER JOIN department d ON e.departmentId = d.departmentId ORDER BY e.employeeId ASC',
    'SELECT e.employeeId, d.deptName FROM employee e INNER JOIN department d ON d.departmentId = e.departmentId WHERE d.region = \'jp-east\' ORDER BY e.employeeId ASC',
    'SELECT e.employeeId, d.deptName FROM employee e INNER JOIN department d ON e.departmentId = d.departmentId AND e.region = d.region ORDER BY e.employeeId ASC',
    'SELECT e.employeeId, d.deptName, e.salary, d.minSalary FROM employee e INNER JOIN department d ON e.departmentId = d.departmentId AND e.salary >= d.minSalary ORDER BY e.employeeId ASC',
    "SELECT e.employeeId, d.deptName FROM employee e INNER JOIN department d ON e.departmentId = d.departmentId WHERE e.employeeId = 'emp-0010'",

    // 3-way M:N INNER JOIN (normal order AND reversed table order to exercise cardinality-aware reordering!)
    "SELECT e.employeeId, ep.role, p.title FROM employee e INNER JOIN employee_project ep ON e.employeeId = ep.employeeId INNER JOIN project p ON ep.projectId = p.projectId WHERE e.employeeId = 'emp-0007' ORDER BY p.projectId ASC",
    "SELECT e.employeeId, ep.role, p.title FROM project p INNER JOIN employee_project ep ON p.projectId = ep.projectId INNER JOIN employee e ON ep.employeeId = e.employeeId WHERE e.employeeId = 'emp-0007' ORDER BY p.projectId ASC",
    "SELECT e.employeeId, p.title FROM project p INNER JOIN employee_project ep ON p.projectId = ep.projectId INNER JOIN employee e ON ep.employeeId = e.employeeId WHERE e.departmentId = 'dept-2' AND p.active = true ORDER BY e.employeeId ASC, p.projectId ASC",

    // ANSI LEFT JOIN edge cases (NULL preservation, WHERE right IS NULL, WHERE right = 'x', ON right filter, ON left filter, non-equi ON, nested-loop ON)
    'SELECT e.employeeId, d.deptName FROM employee e LEFT JOIN department d ON e.departmentId = d.departmentId ORDER BY e.employeeId ASC',
    'SELECT e.employeeId, d.deptName FROM employee e LEFT JOIN department d ON e.departmentId = d.departmentId WHERE d.deptName IS NULL ORDER BY e.employeeId ASC',
    "SELECT e.employeeId, d.deptName FROM employee e LEFT JOIN department d ON e.departmentId = d.departmentId WHERE d.region = 'jp-east' ORDER BY e.employeeId ASC",
    "SELECT e.employeeId, d.deptName FROM employee e LEFT JOIN department d ON e.departmentId = d.departmentId AND d.region = 'jp-east' ORDER BY e.employeeId ASC",
    'SELECT e.employeeId, d.deptName FROM employee e LEFT JOIN department d ON e.departmentId = d.departmentId AND e.salary >= 150000 ORDER BY e.employeeId ASC',
    'SELECT e.employeeId, d.deptName FROM employee e LEFT JOIN department d ON e.departmentId = d.departmentId AND e.salary >= d.minSalary ORDER BY e.employeeId ASC',
    'SELECT e.employeeId, d.deptName FROM employee e LEFT JOIN department d ON e.salary > d.minSalary AND e.employeeId = \'emp-0005\' WHERE e.employeeId IN (\'emp-0001\', \'emp-0005\') ORDER BY e.employeeId ASC, d.departmentId ASC',

    // GROUP BY + HAVING + aggregates
    'SELECT departmentId, COUNT(*) AS cnt, COUNT(salary) AS non_null_sal, SUM(salary) AS sum_sal, AVG(salary) AS avg_sal, MIN(salary) AS min_sal, MAX(salary) AS max_sal FROM employee GROUP BY departmentId HAVING COUNT(*) >= 10 ORDER BY cnt DESC, departmentId ASC',
    'SELECT departmentId, status, COUNT(DISTINCT level) AS lvls, SUM(bonus) AS total_bonus FROM employee GROUP BY departmentId, status ORDER BY departmentId ASC, status ASC',
    "SELECT COUNT(*) AS c, SUM(salary) AS s, MIN(salary) AS mn FROM employee WHERE status = 'nonexistent'",
    "SELECT departmentId, COUNT(*) AS c FROM employee WHERE status = 'nonexistent' GROUP BY departmentId",

    // DISTINCT + ORDER BY + LIMIT + OFFSET
    'SELECT DISTINCT region, status FROM employee ORDER BY region ASC, status DESC LIMIT 6 OFFSET 2',

    // Top-N Heap & Schwartzian Sort (ties, NULLs, ASC/DESC, multi-column, computed alias, OFFSET)
    'SELECT employeeId, salary FROM employee ORDER BY salary DESC LIMIT 15',
    'SELECT employeeId, salary FROM employee ORDER BY salary DESC LIMIT 10 OFFSET 7',
    'SELECT employeeId, salary FROM employee ORDER BY salary ASC LIMIT 15',
    'SELECT employeeId, salary FROM employee ORDER BY salary ASC LIMIT 10 OFFSET 5',
    'SELECT employeeId, departmentId, salary FROM employee ORDER BY departmentId ASC, salary DESC, employeeId ASC LIMIT 12 OFFSET 4',
    'SELECT employeeId, salary + bonus AS comp FROM employee ORDER BY comp DESC, employeeId ASC LIMIT 10 OFFSET 3',
    'SELECT employeeId, salary FROM employee ORDER BY salary DESC LIMIT 0',
  ];

  for (const sql of queries) {
    const actual = executeSql(snap, sql);
    const expected = executeReferenceSql(snap, sql);
    assert.deepEqual(actual.rows, expected, `Result mismatch for query:\n  ${sql}`);
  }

  // Now that sorted range index on `salary` was warmed above, verify `index-order` scan parity (DESC & ASC with ties + NULLs)
  const expDesc = explainSql(snap, 'SELECT employeeId, salary FROM employee ORDER BY salary DESC LIMIT 12 OFFSET 4');
  assert.equal(expDesc.plan.sort.strategy, 'index-order');
  for (const sql of [
    'SELECT employeeId, salary FROM employee ORDER BY salary DESC LIMIT 12 OFFSET 4',
    'SELECT employeeId, salary FROM employee ORDER BY salary ASC LIMIT 15 OFFSET 2',
    'SELECT employeeId, salary FROM employee ORDER BY salary DESC LIMIT 120',
  ]) {
    const actual = executeSql(snap, sql);
    const expected = executeReferenceSql(snap, sql);
    assert.deepEqual(actual.rows, expected, `Index-order mismatch for query:\n  ${sql}`);
  }
});

// --- 3. EXPLAIN Plan Introspection & EXPLAIN SELECT Syntax ---

test('Wave 2.3: EXPLAIN & explainSql report exact access paths, predicate pushdown, join strategies, reordering, and sort strategies', () => {
  const snap = buildOrgSnapshot({ empCount: 120, deptCount: 8, projCount: 15 });

  // 1. PK index (= and IN)
  const pkEq = explainSql(snap, "SELECT name FROM employee WHERE employeeId = 'emp-0010'");
  assert.equal(pkEq.plan.baseScan.accessPath, 'pk-index');
  assert.equal(pkEq.plan.baseScan.indexColumn, 'employeeId');
  assert.equal(pkEq.plan.baseScan.pushedPredicates.length, 1);

  const pkIn = explainSql(snap, "SELECT name FROM employee WHERE employeeId IN ('emp-0001', 'emp-0002')");
  assert.equal(pkIn.plan.baseScan.accessPath, 'pk-index');

  // 2. Secondary hash index
  const secHash = explainSql(snap, "SELECT name FROM employee WHERE departmentId = 'dept-1'");
  assert.equal(secHash.plan.baseScan.accessPath, 'secondary-hash-index');
  assert.equal(secHash.plan.baseScan.indexColumn, 'departmentId');

  // 3. Secondary range index
  const secRange = explainSql(snap, 'SELECT name FROM employee WHERE salary >= 150000');
  assert.equal(secRange.plan.baseScan.accessPath, 'secondary-range-index');
  assert.equal(secRange.plan.baseScan.indexColumn, 'salary');

  // 4. Non-sargable -> table-scan
  const nonSarg = explainSql(snap, 'SELECT name FROM employee WHERE salary + bonus >= 155000');
  assert.equal(nonSarg.plan.baseScan.accessPath, 'table-scan');
  assert.equal(nonSarg.plan.baseScan.indexColumn, null);

  const fnScan = explainSql(snap, "SELECT name FROM employee WHERE LOWER(departmentId) = 'dept-1'");
  assert.equal(fnScan.plan.baseScan.accessPath, 'table-scan');

  // 5. Equi-Hash Join + Predicate Pushdown
  const hashJoin = explainSql(
    snap,
    "SELECT e.name, d.deptName FROM employee e INNER JOIN department d ON e.departmentId = d.departmentId WHERE e.status = 'active' AND d.region = 'jp-east'",
  );
  assert.equal(hashJoin.plan.joins[0].strategy, 'hash-join');
  assert.equal(hashJoin.plan.baseScan.pushedPredicates.length, 1);
  assert.equal(hashJoin.plan.joins[0].pushedRightPredicates.length, 1);
  assert.equal(hashJoin.plan.residualWhere.length, 0);

  // 6. LEFT JOIN: WHERE predicate on right table MUST stay in residualWhere (NOT pushed!)
  const leftJoin = explainSql(
    snap,
    "SELECT e.name, d.deptName FROM employee e LEFT JOIN department d ON e.departmentId = d.departmentId AND d.region = 'jp-east' WHERE d.deptName IS NULL",
  );
  assert.equal(leftJoin.plan.joins[0].strategy, 'hash-join');
  assert.deepEqual(leftJoin.plan.joins[0].pushedRightPredicates, ["d.region = 'jp-east'"]);
  assert.deepEqual(leftJoin.plan.residualWhere, ['d.deptName IS NULL']);

  // 7. Non-equi JOIN -> nested-loop fallback
  const nlJoin = explainSql(
    snap,
    'SELECT e.name, d.deptName FROM employee e INNER JOIN department d ON e.salary > d.minSalary',
  );
  assert.equal(nlJoin.plan.joins[0].strategy, 'nested-loop');

  // 8. Chained 3-way INNER JOIN cardinality-aware reordering
  const reordered = explainSql(
    snap,
    "SELECT e.name, p.title FROM project p INNER JOIN employee_project ep ON p.projectId = ep.projectId INNER JOIN employee e ON ep.employeeId = e.employeeId WHERE e.employeeId = 'emp-0007'",
  );
  assert.equal(reordered.plan.baseScan.table, 'employee');
  assert.equal(reordered.plan.baseScan.accessPath, 'pk-index');
  assert.equal(reordered.plan.joins[0].reordered, true);
  assert.equal(reordered.plan.joins[0].strategy, 'hash-join');
  assert.equal(reordered.plan.joins[1].strategy, 'hash-join');

  // 9. Sort strategies: top-n-heap, full-sort, and index-order (once sorted index exists)
  const topN = explainSql(snap, 'SELECT employeeId, salary FROM employee ORDER BY salary DESC LIMIT 10');
  assert.equal(topN.plan.sort.strategy, 'top-n-heap');

  const fullSort = explainSql(snap, 'SELECT employeeId, salary FROM employee ORDER BY salary DESC');
  assert.equal(fullSort.plan.sort.strategy, 'full-sort');

  // Warm range index on salary, then check index-order
  executeSql(snap, 'SELECT employeeId FROM employee WHERE salary >= 150000');
  const idxOrder = explainSql(snap, 'SELECT employeeId, salary FROM employee ORDER BY salary DESC LIMIT 10');
  assert.equal(idxOrder.plan.sort.strategy, 'index-order');

  // 10. EXPLAIN SELECT ... syntax through executeSql
  const viaExec = executeSql(snap, "EXPLAIN SELECT name FROM employee WHERE employeeId = 'emp-0010'");
  assert.equal(viaExec.rowCount, 1);
  assert.equal(viaExec.scannedRows, 0);
  assert.deepEqual(viaExec.columns, ['plan']);
  assert.equal(viaExec.plan.baseScan.accessPath, 'pk-index');
  assert.deepEqual(viaExec.rows[0], viaExec.plan);

  // EXPLAIN still fails closed on writes/DDL
  assert.throws(
    () => executeSql(snap, 'EXPLAIN DROP TABLE employee'),
    (e) => e instanceof SqlError && e.code === 'sql-write-refused',
  );
  assert.throws(
    () => executeSql(snap, 'EXPLAIN DELETE FROM employee'),
    (e) => e instanceof SqlError && e.code === 'sql-write-refused',
  );
});

// --- 4. Fail-Closed Visibility Policy Enforcement Across All Index Paths ---

test('Wave 2.4: visibility policies (jurisdiction, allowedSources, visible) remain strictly fail-closed across PK, secondary hash, range, index-order, and index-probe joins', () => {
  const snap = buildOrgSnapshot({ empCount: 80, deptCount: 6, projCount: 10 });

  // Warm secondary hash + range indexes first with unfiltered queries
  executeSql(snap, "SELECT employeeId FROM employee WHERE departmentId = 'dept-1'");
  executeSql(snap, 'SELECT employeeId FROM employee WHERE salary >= 120000');

  const policies = [
    { jurisdiction: 'jp-tokyo' },
    { jurisdiction: [] },
    { allowedSources: ['hr.emp.core', 'hr.dept.primary', 'hr.proj', 'hr.assign'] },
    { allowedSources: [] },
    { visible: (r) => r.status !== 'inactive' },
  ];

  const queries = [
    "SELECT employeeId, name FROM employee WHERE employeeId = 'emp-0003'", // pk-index
    "SELECT employeeId, name FROM employee WHERE employeeId = 'emp-0004'", // pk-index (different source/jurisdiction)
    "SELECT employeeId FROM employee WHERE departmentId = 'dept-1' ORDER BY employeeId ASC", // secondary-hash-index
    'SELECT employeeId, salary FROM employee WHERE salary >= 120000 ORDER BY employeeId ASC', // secondary-range-index
    'SELECT employeeId, salary FROM employee ORDER BY salary DESC LIMIT 15', // index-order
    "SELECT e.employeeId, d.deptName FROM employee e INNER JOIN department d ON e.departmentId = d.departmentId WHERE e.employeeId = 'emp-0003'", // pk-probe join
    "SELECT e.employeeId, p.title FROM employee e INNER JOIN employee_project ep ON e.employeeId = ep.employeeId INNER JOIN project p ON ep.projectId = p.projectId WHERE e.employeeId = 'emp-0003' ORDER BY p.projectId ASC", // index-probe M:N
  ];

  for (const policy of policies) {
    for (const sql of queries) {
      const actual = executeSql(snap, sql, policy);
      const expected = executeReferenceSql(snap, sql, policy);
      assert.deepEqual(actual.rows, expected, `Visibility parity mismatch for policy=${JSON.stringify(policy)} sql=${sql}`);
    }
  }
});

// --- 5. Secondary Index Bounded LRU Cache (Max 16 Per Table) ---

test('Wave 2.5: lazy secondary index cache is strictly bounded to 16 indexes per table on the immutable snapshot', () => {
  const facts = Array.from({ length: 40 }, (_, i) => {
    const f = { id: `row-${i}`, connectorId: 'wide.conn' };
    for (let c = 0; c < 24; c++) f[`col_${c}`] = (i + c) % 7;
    return f;
  });
  const snap = buildOntologySnapshot({
    id: 'wide-table-lru',
    includeDefaults: false,
    objectTypes: [{ id: 'wide', name: 'Wide', attributes: {}, key: ['id'] }],
    connectors: [{ id: 'wide.conn', objectType: 'wide' }],
    facts,
  });

  // Trigger 24 distinct secondary hash indexes on `wide`
  for (let c = 0; c < 24; c++) {
    const res = executeSql(snap, `SELECT id FROM wide WHERE col_${c} = 3`);
    assert.ok(res.rowCount > 0);
  }
  const stats = getTableIndexStats(snap.tables.get('wide'));
  assert.equal(stats.total, MAX_SECONDARY_INDEXES_PER_TABLE);
  assert.equal(stats.maxPerTable, 16);
});

// --- 6. Wall-Clock Query Timeout (`sql-timeout`) & Limit Clamping ---

test('Wave 2.6: cooperative timeoutMs enforces sql-timeout and rejects caller limit escalation', () => {
  const snap = buildOrgSnapshot({ empCount: 200, deptCount: 4, projCount: 5 });

  assert.equal(DEFAULT_SQL_LIMITS.timeoutMs, 20_000);

  // Caller cannot raise timeoutMs above hardCaps
  assert.throws(
    () => executeSql(snap, 'SELECT employeeId FROM employee', { limits: { timeoutMs: 999_999 } }),
    (e) => e instanceof SqlError && e.code === 'invalid-limit',
  );
  assert.throws(
    () => executeSql(snap, 'SELECT employeeId FROM employee', { timeoutMs: 0 }),
    (e) => e instanceof SqlError && e.code === 'invalid-limit',
  );

  // Deterministic timeout test with timeoutMs: 1 over a scan loop that exceeds 1ms
  const bigRows = Array.from({ length: 20_000 }, (_, i) => ({ id: `r-${i}`, val: i }));
  const colMap = new Map([['id', 'id'], ['val', 'val']]);
  const bigSnap = {
    basisCid: snap.basisCid,
    tables: new Map([['big', { name: 'big', rows: bigRows, pkColumn: 'id', pkIndex: null, columnMap: colMap }]]),
  };
  assert.throws(
    () => executeSql(bigSnap, 'SELECT id FROM big WHERE val + 1 > 0', {
      timeoutMs: 1,
      visible: () => {
        // Burn a tiny amount of CPU per row so 1,024 rows deterministically exceed 1ms
        let acc = 0;
        for (let k = 0; k < 400; k++) acc += k;
        return acc >= 0;
      },
    }),
    (e) => e instanceof SqlError && e.code === 'sql-timeout',
  );
});

// --- 7. Scale & Scanned-Rows Verification (PK Lookup & 3-Way M:N JOIN Well Inside maxScanRows=50,000) ---

test('Wave 2.7: 3-way M:N JOIN and PK lookup on large tables execute in tiny scannedRows well inside default maxScanRows=50,000', () => {
  const N = 10_000;
  const employees = new Array(N);
  const empPk = new Map();
  const projects = new Array(200);
  const projPk = new Map();
  const assignments = new Array(N * 3);
  const assignPk = new Map();

  for (let p = 0; p < 200; p++) {
    const row = { projectId: `proj-${p}`, title: `Project ${p}`, budget: 100_000 + p * 1000 };
    projects[p] = row;
    projPk.set(row.projectId, row);
  }
  let aIdx = 0;
  for (let i = 0; i < N; i++) {
    const eid = `emp-${String(i).padStart(6, '0')}`;
    const eRow = { employeeId: eid, name: `Employee ${i}`, departmentId: `dept-${i % 50}`, salary: 70_000 + (i % 100) * 1000, bonus: 5000 };
    employees[i] = eRow;
    empPk.set(eid, eRow);
    for (let k = 0; k < 3; k++) {
      const aid = `a-${aIdx}`;
      const aRow = { assignmentId: aid, employeeId: eid, projectId: `proj-${(i + k * 7) % 200}`, role: k === 0 ? 'lead' : 'dev' };
      assignments[aIdx++] = aRow;
      assignPk.set(aid, aRow);
    }
  }

  const makeColMap = (sample) => new Map(Object.keys(sample).map((k) => [k.toLowerCase(), k]));
  const largeSnap = {
    basisCid: 'bafyreigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
    tables: new Map([
      ['employee', { name: 'employee', rows: employees, pkColumn: 'employeeId', pkIndex: empPk, columnMap: makeColMap(employees[0]) }],
      ['project', { name: 'project', rows: projects, pkColumn: 'projectId', pkIndex: projPk, columnMap: makeColMap(projects[0]) }],
      ['employee_project', { name: 'employee_project', rows: assignments, pkColumn: 'assignmentId', pkIndex: assignPk, columnMap: makeColMap(assignments[0]) }],
    ]),
  };

  // PK lookup touches exactly 1 row!
  const pkRes = executeSql(largeSnap, "SELECT employeeId, name, salary FROM employee WHERE employeeId = 'emp-000500'");
  assert.equal(pkRes.rowCount, 1);
  assert.equal(pkRes.scannedRows, 1);
  assert.equal(pkRes.rows[0].name, 'Employee 500');

  // 3-way M:N JOIN (10k emp x 30k assignments x 200 projects) succeeds cleanly with default maxScanRows=50,000 and touches only 7 rows!
  const mnSql = "SELECT e.employeeId, ep.role, p.title FROM employee e INNER JOIN employee_project ep ON e.employeeId = ep.employeeId INNER JOIN project p ON ep.projectId = p.projectId WHERE e.employeeId = 'emp-000500' ORDER BY p.projectId ASC";
  const mnRes = executeSql(largeSnap, mnSql);
  assert.equal(mnRes.rowCount, 3);
  assert.equal(mnRes.scannedRows, 7);

  // Reversed table order also reorders to start at employee and touches only 7 rows!
  const mnRevSql = "SELECT e.employeeId, ep.role, p.title FROM project p INNER JOIN employee_project ep ON p.projectId = ep.projectId INNER JOIN employee e ON ep.employeeId = e.employeeId WHERE e.employeeId = 'emp-000500' ORDER BY p.projectId ASC";
  const mnRevRes = executeSql(largeSnap, mnRevSql);
  assert.deepEqual(mnRevRes.rows, mnRes.rows);
  assert.equal(mnRevRes.scannedRows, 7);
});
