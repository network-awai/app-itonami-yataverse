// docs/ontology-sql-sparql-viewer.md states the SQL function counts and limits; keep them equal to the source
// (codex:ontology-spec-design-refresh, item 1322).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  AGGREGATE_FUNC_NAMES, CAST_TYPE_NAMES, GENERATOR_FUNC_NAMES, SCALAR_FUNC_NAMES, WINDOW_ONLY_FUNC_NAMES,
} from '../src/ontology-sql-functions.mts';
import { DEFAULT_SQL_LIMITS, PALANTIR_MAX_RESULT_ROWS } from '../src/ontology-sql.mts';
import { WORKER_SQL_LIMITS } from '../worker/src/ontology.mts';

const doc = readFileSync(new URL('../docs/ontology-sql-sparql-viewer.md', import.meta.url), 'utf8');
const fmt = (n: number) => n.toLocaleString('en-US');

test('viewer doc: function counts equal the registered function sets', () => {
  assert.ok(doc.includes(`${SCALAR_FUNC_NAMES.size} scalar functions (\`SCALAR_FUNC_NAMES\``));
  assert.ok(doc.includes(`${AGGREGATE_FUNC_NAMES.size} aggregates (\`AGGREGATE_FUNC_NAMES\`)`));
  assert.ok(doc.includes(`${GENERATOR_FUNC_NAMES.size} generators (\`GENERATOR_FUNC_NAMES\`)`));
  assert.ok(doc.includes(`(\`WINDOW_ONLY_FUNC_NAMES\`, ${WINDOW_ONLY_FUNC_NAMES.size})`));
  assert.ok(doc.includes(`${CAST_TYPE_NAMES.size} type names in \`CAST_TYPE_NAMES\``));
  for (const fn of ['FORMAT_MESSAGE', 'LOCALE_FALLBACK_RANK', 'CANONICAL_LANGUAGE_TAG', 'VALID_AT']) {
    assert.ok(SCALAR_FUNC_NAMES.has(fn) && doc.includes(fn), fn);
  }
});

test('viewer doc: the limits table equals DEFAULT_SQL_LIMITS and WORKER_SQL_LIMITS', () => {
  const rows: [string, number, number][] = [
    ['maxQueryBytes', DEFAULT_SQL_LIMITS.maxQueryBytes, WORKER_SQL_LIMITS.maxQueryBytes],
    ['maxScanRows', DEFAULT_SQL_LIMITS.maxScanRows, WORKER_SQL_LIMITS.maxScanRows],
    ['maxResultRows', DEFAULT_SQL_LIMITS.maxResultRows, WORKER_SQL_LIMITS.maxResultRows],
    ['maxOutputBytes', DEFAULT_SQL_LIMITS.maxOutputBytes, WORKER_SQL_LIMITS.maxOutputBytes],
  ];
  for (const [key, lib, worker] of rows) {
    const line = doc.split('\n').find(l => l.startsWith(`| \`${key}\` |`));
    assert.ok(line, key);
    assert.ok(line.includes(`| ${fmt(lib)}`) && line.includes(`| ${fmt(worker)}`), line);
  }
  assert.equal('timeoutMs' in WORKER_SQL_LIMITS, false);
  assert.ok(doc.includes(`| \`timeoutMs\` | ${fmt(DEFAULT_SQL_LIMITS.timeoutMs)} ms |`));
  assert.ok(doc.includes(`\`PALANTIR_MAX_RESULT_ROWS\` = ${fmt(PALANTIR_MAX_RESULT_ROWS)}`));
  assert.ok(!/Refused[^\n]*`WITH`, `UNION`, subqueries, window functions/.test(doc), 'stale refusal list');
});
