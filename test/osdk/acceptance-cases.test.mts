// osdk:accept with actions guarded by submission criteria (AWAI-4331). Synthetic
// values cannot satisfy criteria, so the source gives valid cases to commit.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { criteriaOnly, parseAcceptanceCases } from '../../src/osdk/acceptance.mts';

const root = resolve(import.meta.dirname, '../..');
const digest = 'a'.repeat(64);
const source = (cases: string) => `
import { defineCreateObjectAction, defineObject } from '@osdk/maker';
const signing = defineObject({
  apiName: 'Signing', displayName: 'Signing', pluralDisplayName: 'Signings',
  primaryKeyPropertyApiName: 'id', titlePropertyApiName: 'id',
  properties: { id: { type: 'string' }, sha256: { type: 'string' } },
});
defineCreateObjectAction({
  objectType: signing, apiName: 'record-signing', primaryKeyOption: 'userInput',
  actionLevelValidation: [{
    condition: { type: 'comparison', comparison: { operator: 'MATCHES',
      left: { type: 'parameterId', parameterId: 'sha256' },
      right: { type: 'staticValue', staticValue: { type: 'string', string: '^[0-9a-f]{64}$' } } } },
    displayMetadata: { failureMessage: 'sha256: 64 hex digits', typeClasses: [] },
  }],
} as never);
${cases}`;

test('criteriaOnly excuses failed criteria, never a bad parameter', () => {
  const criterion = { result: 'INVALID', configuredFailureMessage: 'needs a gate' };
  assert.deepEqual(criteriaOnly({ result: 'INVALID', parameters: { a: { result: 'VALID' } }, submissionCriteria: [criterion, { result: 'VALID' }] }), ['needs a gate']);
  assert.equal(criteriaOnly({ result: 'INVALID', parameters: { a: { result: 'INVALID' } }, submissionCriteria: [criterion] }), undefined);
  assert.equal(criteriaOnly({ result: 'INVALID', parameters: {}, submissionCriteria: [] }), undefined);
  assert.equal(criteriaOnly({ result: 'VALID', submissionCriteria: [] }), undefined);
  assert.equal(criteriaOnly(undefined), undefined);
});

test('acceptanceCases must name actions of the ontology and give parameters', () => {
  const model = { actionTypes: { 'record-signing': {} } } as never;
  assert.deepEqual(parseAcceptanceCases([{ action: 'record-signing', params: { id: 'x' } }], model), [{ action: 'record-signing', params: { id: 'x' } }]);
  for (const bad of [{}, [null], [{ action: 'other', params: {} }], [{ action: 'toString', params: {} }], [{ action: 'record-signing' }], [{ action: 'record-signing', params: [] }]]) {
    assert.throws(() => parseAcceptanceCases(bad, model), /acceptanceCases/);
  }
});

test('stage commits the given cases, warns about uncovered criteria and refuses a case that is not valid', t => {
  const scratch = join(root, '.agent-output');
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, 'acceptance-cases-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Stage mutates its registry and vendored sources. Run a disposable copy.
  for (const item of ['src', 'scripts/osdk', 'package.json']) cpSync(join(root, item), join(dir, item), { recursive: true });
  const file = join(dir, 'input', 'guarded', 'ontology.mts');
  mkdirSync(join(dir, 'input', 'guarded'), { recursive: true });
  const stage = (cases: string, status: number, ...extra: string[]) => {
    writeFileSync(file, source(cases));
    const result = spawnSync(process.execPath, ['scripts/osdk/accept-ontology.mts', 'stage', '--id', 'guarded', '--workspace', 'guarded',
      '--display-name', 'Guarded', '--description', 'Guarded', ...extra], {
      cwd: dir, encoding: 'utf8', env: { ...process.env, YATAVERSE_OSDK_WORKSPACES: join(dir, 'input') },
    });
    assert.equal(result.status, status, result.stderr + result.stdout);
    const report = JSON.parse(readFileSync(join(dir, '.agent-output/accept/guarded/stage-report.json'), 'utf8'));
    return { report, codes: report.findings.map((item: { code: string }) => item.code) };
  };
  const given = (sha256: string) => `export const acceptanceCases = [{ action: 'record-signing', params: { id: 'one', sha256: '${sha256}' } }];`;

  const refused = stage(given('not-a-digest'), 2);
  assert.equal(refused.report.rolledBack, true);
  assert.equal(refused.report.smoke.cases[0].validateOnly, 'INVALID');
  assert.ok(refused.codes.includes('smoke'));

  // The case is not in force under the resident profile, but its action stays validate-only there.
  const covered = stage(given(digest), 0, '--resident', '{"objectTypes":["Signing"],"actions":{"record-signing":"validate-only"}}');
  assert.equal(covered.report.smoke.actions[0].validateOnly, 'INVALID');
  assert.equal(covered.report.smoke.cases[0].returnEdits.added, 1);
  assert.equal(covered.report.smoke.cases[0].returnEditsPersisted, true);
  assert.equal(covered.report.residentSmoke.actions[0].nonValidateRefused, true);
  assert.ok(covered.codes.includes('smoke-criteria') && !covered.codes.includes('smoke-criteria-uncovered'));

  // Removing the export also removes the case of the previous compile.
  const uncovered = stage('', 0, '--update');
  assert.equal(uncovered.report.smoke.cases, undefined);
  assert.ok(uncovered.codes.includes('smoke-criteria-uncovered'));
});
