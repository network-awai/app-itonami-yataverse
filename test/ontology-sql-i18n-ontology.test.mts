// The ontology-as-code record of the multilingual SQL capability matches the engine (codex:ontology-sql-i18n).
import test from 'node:test';
import assert from 'node:assert/strict';
import { SCALAR_FUNC_NAMES } from '../src/ontology-sql-functions.mts';
import { SQL_COLLATION_ERROR } from '../src/ontology-sql-collation.mts';
import {
  designDecisionTotals, designDefaultCriteria, sqlCollateCapability, sqlCollateDesignDecision, sqlI18nDesignDecision,
  sqlI18nFunctions,
} from '../ontology/sql-i18n/sql-i18n.mts';

test('sql-i18n ontology: every described function is registered in the engine', () => {
  for (const fn of sqlI18nFunctions) assert.ok(SCALAR_FUNC_NAMES.has(fn.name), fn.name);
});

test('sql-i18n ontology: DesignDecision uses design-default weights 4/3/3/2/1 and the winner is the top total', () => {
  assert.deepEqual(designDefaultCriteria.map(c => c.weight), [4, 3, 3, 2, 1]);
  for (const option of sqlI18nDesignDecision.options) {
    assert.deepEqual(option.scores.map(s => s.criterionId), designDefaultCriteria.map(c => c.id), option.id);
    for (const s of option.scores) assert.ok(s.score >= 0 && s.score <= 10 && s.evidence, option.id);
  }
  const totals = designDecisionTotals();
  assert.deepEqual(totals, [
    { optionId: 'a-ts-mf2-subset', total: 111 },
    { optionId: 'b-messageformat-in-engine', total: 97 },
    { optionId: 'c-app-side-only', total: 85 },
  ]);
  assert.ok(totals[0].total > totals[1].total, 'no tie');
  assert.equal(sqlI18nDesignDecision.requiresOwner, false);
});

test('sql-i18n ontology: COLLATE DesignDecision picks the native ORDER BY clause with design-default weights', () => {
  for (const option of sqlCollateDesignDecision.options) {
    assert.deepEqual(option.scores.map(s => s.criterionId), designDefaultCriteria.map(c => c.id), option.id);
    for (const s of option.scores) assert.ok(s.score >= 0 && s.score <= 10 && s.evidence, option.id);
  }
  const totals = designDecisionTotals(sqlCollateDesignDecision);
  assert.deepEqual(totals, [
    { optionId: 'a-order-by-collate-clause', total: 109 },
    { optionId: 'c-both', total: 96 },
    { optionId: 'b-sort-key-function', total: 70 },
  ]);
  assert.ok(totals[0].total > totals[1].total, 'no tie');
  assert.equal(sqlCollateDesignDecision.requiresOwner, false);
  assert.equal(sqlCollateCapability.foundryStrict, 'rejected');
  assert.ok(sqlCollateCapability.errors.some(e => e.startsWith(SQL_COLLATION_ERROR)));
});
