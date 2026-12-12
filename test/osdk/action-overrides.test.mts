import type { ActionMetadata } from '@osdk/api';
import { createClient } from '@osdk/client';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { fromMakerIr } from '../../src/osdk/model.mts';
import { validateAction } from '../../src/osdk/actions.mts';
import { OntologyStore } from '../../src/osdk/store.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { planCarScenarioAction } from '../../worker/src/foundry-scenario-actions.mts';

// Generate real IR with the repository's pinned Maker in an isolated process.
function makerInput() {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const parent = join(root, '.agent-output');
  mkdirSync(parent, { recursive: true });
  const dir = mkdtempSync(join(parent, 'conditional-action-'));
  try {
    const entry = join(dir, 'ontology.mts');
    const output = join(dir, 'ontology.ir.json');
    copyFileSync(new URL('./fixtures/conditional-action/ontology.mts', import.meta.url), entry);
    execFileSync(process.execPath, [join(root, 'scripts/osdk/compile-ontologies.mts'), '--child', entry, output], { cwd: root });
    return JSON.parse(readFileSync(output, 'utf8'));
  } finally { rmSync(dir, { recursive: true }); }
}

const input = makerInput();
const name = 'record-decision';
const model = (ir = input) => fromMakerIr(ir, { id: 'decisions', displayName: 'Decisions', description: '' });
const config = (ir: typeof input) => ir.ontology.actionTypes[name].actionType.actionTypeLogic.validation.parameterValidations;

test('Maker parameter order, first match, base fallback and explicit inputs are request-local', () => {
  const store = new OntologyStore(model());
  const action = store.model.actionTypes[name];
  const run = (params: Record<string, unknown>) => validateAction(store, action, { id: '1', ...params });
  assert.equal(run({}).values.label, 'preferred');
  assert.equal(run({}).validation.parameters.detail.required, true);
  assert.equal(run({}).validation.result, 'INVALID');
  assert.equal(run({ detail: 'supplied' }).validation.result, 'VALID');
  assert.equal(run({ zone: 'west' }).values.label, 'second');
  assert.equal(run({ zone: 'north' }).values.label, 'base');
  assert.equal(run({ label: null }).values.label, null);
  assert.equal(run({ label: null }).validation.parameters.detail.required, false);
  assert.equal(run({ label: '' }).values.label, '');
  assert.equal(run({ code: 'other' }).validation.parameters.code.result, 'INVALID');
  assert.equal(run({ zone: 'west', code: 'other' }).validation.result, 'VALID');
  assert.equal(action.parameters.detail.required, false);
  assert.equal(action.parameters.code.allowedValues, undefined);
});

test('only the first matching block applies, including all of its settings', () => {
  const ir = structuredClone(input);
  const { label, detail } = config(ir);
  const blocks = label.conditionalOverrides;
  blocks[0].parameterBlockOverrides.push(...detail.conditionalOverrides[0].parameterBlockOverrides);
  const store = new OntologyStore(model(ir));
  const action = store.model.actionTypes[name];
  const result = validateAction(store, action, { id: 'a', label: null });
  assert.equal(result.validation.parameters.label.required, true);
  assert.equal(result.validation.result, 'INVALID');
  assert.equal(validateAction(store, action, { id: 'a', zone: 'west' }).validation.parameters.label.required, false);
  blocks[0].parameterBlockOverrides = [{ type: 'visibility', visibility: { visibility: { type: 'disabled' } } }];
  const other = new OntologyStore(model(ir));
  assert.equal(validateAction(other, other.model.actionTypes[name], { id: 'b' }).values.label, 'base');
});

test('forward, missing, self and malformed override inputs cannot fall back to the base rule', () => {
  for (const parameterId of ['code', 'missing', 'label', 'constructor']) {
    const ir = structuredClone(input);
    config(ir).label.conditionalOverrides[1].condition.or.conditions[1].comparison.left.parameterId = parameterId;
    assert.throws(() => model(ir), /earlier parameter/);
  }
  const ir = structuredClone(input);
  const block = config(ir).label.conditionalOverrides[0];
  block.parameterBlockOverrides.push(block.parameterBlockOverrides[0]);
  assert.throws(() => model(ir), /duplicate parameter override/);
  block.parameterBlockOverrides = [{ type: 'unknown' }];
  assert.throws(() => model(ir), /unsupported parameter override/);
});

test('CAR batch evaluates each row independently and rejects an invalid item before editing', async () => {
  const store = new OntologyStore(model());
  const plan = (...items: object[]) => planCarScenarioAction({ store, temporary: new Map() }, name,
    { requests: items.map(parameters => ({ parameters })) }, true, async () => { throw new Error('unexpected scenario'); });
  const first = { id: '1', zone: 'west' };
  await assert.rejects(plan(first, { id: '2' }), { errorName: 'ActionValidationFailed', parameters: { actionType: name, requestIndex: 1 } });
  assert.equal(store.get('Decision', '1'), undefined);
  const result = await plan(first, { id: '2', detail: 'valid', code: 'ok' });
  assert.deepEqual(result.changes.map(change => change.after?.label), ['second', 'preferred']);
});

test('HTTP validation and execution agree, including batch atomicity and oneOf rejection', async () => {
  const ontology = model();
  const token = randomBytes(32).toString('hex');
  const server = await startOsdkServer({ models: [ontology], token, seed: false });
  try {
    const store = server.stores.get(ontology.id)!;
    const send = async (data: object, status = 200, op = 'apply') => {
      const response = await fetch(server.url + 'api/v2/ontologies/decisions/actions/' + name + '/' + op,
        { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(data) });
      const body = await response.json() as { validation?: { result: string }; errorName?: string };
      assert.equal(response.status, status);
      return body;
    };
    const parameters = { id: 'a', detail: 'valid' };
    const checked = await send({ parameters, options: { mode: 'VALIDATE_ONLY' } });
    assert.equal(checked.validation?.result, 'VALID');
    assert.equal(store.get('Decision', 'a'), undefined);
    assert.equal((await send({ parameters: { ...parameters, code: 'other' } }, 400)).errorName, 'ActionValidationFailed');
    await send({ requests: [{ parameters }, { parameters: { id: 'b' } }] }, 400, 'applyBatch');
    assert.equal(store.get('Decision', 'a'), undefined);
    await send({ parameters, options: { mode: 'VALIDATE_AND_EXECUTE' } });
    assert.equal(store.get('Decision', 'a')?.label, 'preferred');
  } finally { await server.close(); }
});

test('official TypeScript client validates and executes the same conditional Action', async t => {
  const ontology = model();
  const token = randomBytes(32).toString('hex');
  const server = await startOsdkServer({ models: [ontology], token, seed: false });
  t.after(() => server.close());
  const store = server.stores.get(ontology.id)!;
  const client = createClient(server.url, ontology.rid, async () => token);
  const definition: {
    type: 'action'; apiName: typeof name;
    __DefinitionMetadata?: Omit<ActionMetadata, 'parameters'> & {
      signatures: { applyAction: never; batchApplyAction: never };
      parameters: { id: { type: 'string' } } & Record<'zone' | 'label' | 'detail' | 'code', { type: 'string'; nullable: true }>;
    };
  } = { type: 'action', apiName: name };
  const api = client(definition);
  const invalid = await api.applyAction({ id: 'a' }, { $validateOnly: true });
  assert.equal(invalid.result, 'INVALID');
  assert.equal(invalid.parameters.detail.required, true);
  assert.equal(store.get('Decision', 'a'), undefined);
  const params = { id: 'a', detail: 'ok', code: 'ok' };
  assert.equal((await api.applyAction(params, { $validateOnly: true })).result, 'VALID');
  assert.equal(store.get('Decision', 'a'), undefined);
  await api.applyAction(params, { $returnEdits: true });
  await api.batchApplyAction([{ id: 'b', zone: 'west' }, { id: 'c', zone: 'north' }]);
  assert.equal(store.get('Decision', 'b')?.label, 'second');
  assert.equal(store.get('Decision', 'c')?.label, 'base');
  assert.equal(store.get('Decision', 'a')?.label, 'preferred');
});
