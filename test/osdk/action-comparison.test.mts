import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { compare, localCases, referenceCases } from '../../scripts/osdk/action-comparison.mts';

const env = {
  FOUNDRY_BASE_URL: 'https://example.invalid',
  FOUNDRY_TOKEN: 'synthetic-only',
  FOUNDRY_ONTOLOGY_RID: 'ri.ontology.main.ontology.synthetic',
};
let local: Awaited<ReturnType<typeof localCases>>;
before(async () => { local = await localCases(); });

test('SDK comparison permits only three metadata reads and fifteen fixed VALIDATE_ONLY requests', async () => {
  let count = 0;
  const reference = await referenceCases(env, async input => {
    const req = new Request(input);
    const row = local[count++];
    const base = env.FOUNDRY_BASE_URL + '/api/v2/ontologies/' + env.FOUNDRY_ONTOLOGY_RID;
    assert.equal(req.redirect, 'error');
    assert.equal(req.headers.get('authorization'), 'Bearer synthetic-only');
    if (row.operation === 'getActionType') {
      assert.equal(req.method, 'GET');
      assert.equal(req.url, base + '/actionTypes/' + row.action);
      return Response.json({ parameters: row.parameters });
    }
    assert.equal(req.method, 'POST');
    assert.equal(req.url, base + '/actions/' + row.action + '/applyWithOverrides?preview=true');
    const body = await req.json() as { request: typeof row.request };
    assert.equal(body.request.options.mode, 'VALIDATE_ONLY');
    assert.deepEqual(body, { request: row.request, overrides: row.overrides });
    return Response.json({ validation: row.validation });
  });
  assert.equal(count, 18);
  assert.equal(reference.filter(r => r.operation === 'getActionType').length, 3);
  assert.equal(reference.filter(r => (r.validation as { result?: string })?.result === 'INVALID').length, 9);
  assert.equal(compare(local, reference.reverse()).filter(r => r.result === 'match').length, 18);
});

test('HTTP 200 with altered bounds, required flags, result or edits is a redacted mismatch', () => {
  const rows = JSON.parse(JSON.stringify(local));
  rows[0].parameters.start.validation.defaultValidation.allowedValues.gte.value.value = 'private-value';
  rows[1].validation.parameters.start.required = true;
  rows[2].validation.result = 'INVALID';
  rows[3].edits = {};
  rows[4].validation['private-key'] = 'private-value';
  rows[5].status = 403;
  delete rows[6].parameters;
  const results = compare(local, rows);
  assert.deepEqual(results.slice(0, 5).map(r => r.path), [
    'parameters.start.validation.defaultValidation.allowedValues.gte.value.value',
    'validation.parameters.start.required', 'validation.result', 'edits', 'validation',
  ]);
  assert.equal(results.filter(r => r.result === 'different').length, 5);
  assert.equal(results.filter(r => r.result === 'unavailable').length, 2);
  assert.doesNotMatch(JSON.stringify(results), /private/);
});

test('reject missing, extra, duplicated, changed and executing samples', () => {
  assert.throws(() => compare(local, local.slice(1)));
  assert.throws(() => compare(local, [...local, local[0]]));
  assert.throws(() => compare(local, [local[1], ...local.slice(1)]));
  const rows = JSON.parse(JSON.stringify(local));
  rows[1].request.options.mode = 'VALIDATE_AND_EXECUTE';
  assert.throws(() => compare(local, rows));
  rows[1] = structuredClone(local[1]);
  rows[1].overrides.actionExecutionTime = '2026-03-01T00:00:00Z';
  assert.throws(() => compare(local, rows));
});

test('invalid target or missing credentials send nothing, HTTP failures stop at the first request', async () => {
  let count = 0;
  const denied = async () => { count++; return Response.json({ message: 'private' }, { status: 403 }); };
  for (const base of ['http://example.invalid', 'https://user@example.invalid', 'https://example.invalid/path',
    'https://example.invalid?x', 'https://example.invalid/#x']) {
    await assert.rejects(referenceCases({ ...env, FOUNDRY_BASE_URL: base }, denied));
  }
  await assert.rejects(referenceCases({ ...env, FOUNDRY_TOKEN: '' }, denied));
  await assert.rejects(referenceCases({ ...env, FOUNDRY_ONTOLOGY_RID: '../' }, denied));
  assert.equal(count, 0);
  const rows = await referenceCases(env, denied);
  assert.equal(count, 1);
  assert.equal(rows[0].status, 403);
  assert.doesNotMatch(JSON.stringify(rows), /private|synthetic-only/);
  assert.throws(() => compare(local, rows));
});
