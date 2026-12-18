// The ontology-as-code record of the multilingual SQL capability matches the engine (codex:ontology-sql-i18n).
import test from 'node:test';
import assert from 'node:assert/strict';
import { SCALAR_FUNC_NAMES } from '../src/ontology-sql-functions.mts';
import { existsSync } from 'node:fs';
import { SQL_COLLATION_ERROR } from '../src/ontology-sql-collation.mts';
import { DEFAULT_SQL_LIMITS } from '../src/ontology-sql.mts';
import { WORKER_SQL_LIMITS } from '../worker/src/ontology.mts';
import {
  designDecisionTotals, designDefaultCriteria, sqlCollateCapability, sqlCollateDesignDecision, sqlI18nDeployment,
  sqlI18nDesignDecision, sqlI18nFunctions, sqlI18nGaps, sqlI18nImplementations, sqlI18nResolvedGaps,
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

test('sql-i18n ontology: chosen outcomes are the top totals and match the implementation records', () => {
  const decisions = [sqlI18nDesignDecision, sqlCollateDesignDecision];
  for (const decision of decisions) {
    assert.equal(decision.chosenOptionId, designDecisionTotals(decision)[0].optionId, decision.decisionId);
  }
  assert.deepEqual(
    sqlI18nImplementations.map(i => [i.decisionId, i.chosenOptionId]),
    decisions.map(d => [d.decisionId, d.chosenOptionId]),
  );
  for (const impl of sqlI18nImplementations) {
    for (const file of [...impl.modules, ...impl.tests]) assert.ok(existsSync(new URL('../' + file, import.meta.url)), file);
    assert.match(impl.pr, /^network-awai\/app-itonami-yataverse#\d+$/);
    assert.match(impl.mergeCommit, /^[0-9a-f]{8,40}$/);
  }
});

test('sql-i18n ontology: the deployment record matches the enforced public SQL limits', () => {
  assert.equal(sqlI18nDeployment.status, 'deployed');
  assert.equal(sqlI18nDeployment.worker, 'yataverse-bytes');
  assert.match(sqlI18nDeployment.workerVersionId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.equal(sqlI18nDeployment.includesCommit, sqlI18nImplementations.at(-1)!.mergeCommit);
  assert.deepEqual(sqlI18nDeployment.publicLimits, { ...WORKER_SQL_LIMITS, timeoutMs: DEFAULT_SQL_LIMITS.timeoutMs });
  assert.ok(sqlI18nDeployment.liveProbes.some(p => p.result.includes(SQL_COLLATION_ERROR)));
});

test('sql-i18n ontology: the COLLATE gap is recorded as resolved and the open gaps keep the honest limitations', () => {
  assert.ok(sqlI18nResolvedGaps.some(g => g.resolvedBy.includes('#443') && g.deployedIn === sqlI18nDeployment.workerVersionId));
  assert.ok(!sqlI18nGaps.some(g => /no locale-aware sort|not deployed/i.test(g)));
  assert.ok(sqlI18nGaps.some(g => g.startsWith('COLLATE is accepted only in ORDER BY')));
  assert.ok(sqlI18nGaps.some(g => g.includes('quaternary')));
  assert.ok(sqlI18nGaps.some(g => g.startsWith('Foundry-strict')));
});
