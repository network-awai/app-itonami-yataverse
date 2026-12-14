import type { ActionMetadata } from '@osdk/api';
import { ActionTypesV2 } from '@osdk/foundry.ontologies';
import { Actions } from '@osdk/foundry.ontologies';
import { Actions as KeyedActions } from 'osdk-ontologies-293';
import { createClient, createPlatformClient } from '@osdk/client';
import test from 'node:test';
import assert from 'node:assert/strict';
import { makerInput } from './maker-input.mts';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { validateCarActionTypes } from '../../src/osdk/car-action-types.mts';
import { validateIr } from '../../src/osdk/acceptance.mts';
import { loadModels } from '../../src/osdk/models.mts';
import { fromMakerIr } from '../../src/osdk/model.mts';
import { admitAction, finishAction, interruptActions } from '../../src/osdk/action-receipts.mts';
import { validateAction } from '../../src/osdk/actions.mts';
import { OntologyStore } from '../../src/osdk/store.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { planCarScenarioAction } from '../../worker/src/foundry-scenario-actions.mts';

const input = makerInput();
const name = 'record-decision';
const model = (ir = input) => fromMakerIr(ir, { id: 'decisions', displayName: 'Decisions', description: '' });
const config = (ir: typeof input) => ir.ontology.actionTypes[name].actionType.actionTypeLogic.validation.parameterValidations;

const lists = makerInput('list-action');
const listName = 'record-list';
const listSettings = (ir: typeof lists) =>
  ir.ontology.actionTypes[listName].actionType.actionTypeLogic.validation.parameterValidations;

test('list length controls minimum, maximum, per-entry validation, conditions and numeric bounds', () => {
  const store = new OntologyStore(model(lists));
  const run = (p: Record<string, unknown>) =>
    validateAction(store, store.model.actionTypes[listName], { id: '1', ...p }).validation;
  for (const p of [{}, { tags: null }, { tags: [] }, { tags: ['a'] }, { tags: ['a', 'b', 'c', 'd'] }]) {
    assert.deepEqual(run(p).parameters.tags.evaluatedConstraints, [{ type: 'arraySize', gte: 2, lte: 3 }]);
  }
  assert.deepEqual(run({ tags: ['a', ''] }).parameters.tags.evaluatedConstraints, [{ type: 'stringLength', gte: 1 }]);
  assert.equal(run({ tags: ['a', 'b'] }).result, 'VALID');
  assert.equal(run({ tags: ['a', 'b', 'c'] }).parameters.limit.required, true);
  assert.equal(run({ tags: ['a', 'b', 'c'], limit: 3 }).result, 'VALID');
  assert.deepEqual(run({ tags: ['a', 'b'], limit: 3 }).parameters.limit.evaluatedConstraints, [{ type: 'range', lte: 2 }]);
  assert.deepEqual(run({ tags: ['a'], limit: 2 }).parameters.limit.evaluatedConstraints, [{ type: 'unevaluable' }]);
});

test('conditional list size replaces the base requirement for that request only', () => {
  const ir = structuredClone(lists);
  const tags = listSettings(ir).tags;
  tags.conditionalOverrides = [{ condition: { type: 'comparison', comparison: {
    left: { type: 'parameterId', parameterId: 'id' }, operator: 'EQUALS',
    right: { type: 'staticValue', staticValue: { type: 'string', string: 'empty' } },
  } }, parameterBlockOverrides: [{ type: 'parameterRequired', parameterRequired: {
    required: { type: 'listLengthValidation', listLengthValidation: { minLength: 0, maxLength: 0 } },
  } }] }];
  const store = new OntologyStore(model(ir));
  const run = (id: string, tags?: string[]) =>
    validateAction(store, store.model.actionTypes[listName], { id, tags }).validation;
  assert.equal(run('empty').result, 'VALID');
  assert.equal(run('empty').parameters.tags.required, false);
  assert.equal(run('empty', ['a']).result, 'INVALID');
  assert.equal(run('regular').result, 'INVALID');
  assert.equal(run('regular', ['a', 'b']).result, 'VALID');
});

test('Maker and CAR reject invalid list lengths and dependencies', () => {
  for (const minLength of [-1, 1.5, 4, '2']) {
    const ir = structuredClone(lists);
    listSettings(ir).tags.defaultValidation.validation.required.listLengthValidation.minLength = minLength;
    assert.throws(() => model(ir), /invalid Action constraint/);
  }
  for (const parameterId of ['id', 'limit', 'missing']) {
    const ir = structuredClone(lists);
    const limit = listSettings(ir).limit;
    limit.defaultValidation.validation.allowedValues.range.range.maximum.value.parameterLength.parameterId = parameterId;
    assert.throws(() => model(ir), /invalid Action constraint/);
  }
  const actions = model(lists).actionTypes;
  const types = new Map([['ListSample', { key: ['id'], attributes: { id: 'string', tags: 'string[]', limit: 'integer' } }]]);
  const check = () => validateCarActionTypes(actions, types, new Map());
  assert.doesNotThrow(check);
  actions[listName].parameters.tags.arraySize = { gte: 3, lte: 1 };
  assert.throws(check, /invalid Action constraint/);
});

test('official SDK reads both list constraints, and rejects invalid list batches atomically', async t => {
  const ontology = model(lists);
  const token = randomBytes(32).toString('hex');
  const server = await startOsdkServer({ models: [ontology], token, seed: false });
  t.after(() => server.close());
  const sdk = createPlatformClient(server.url, async () => token);
  const store = server.stores.get(ontology.id)!;
  const { parameters } = await ActionTypesV2.get(sdk, ontology.rid, listName);
  assert.equal(parameters.tags.required, true);
  assert.deepEqual(parameters.tags.validation?.defaultValidation, {
    arraySize: { gte: 2, lte: 3 }, allowedValues: { type: 'text', gte: 1 },
  });
  assert.deepEqual(parameters.limit.validation?.defaultValidation.allowedValues,
    { type: 'range', lte: { type: 'parameterLength', parameterId: 'tags' } });
  const good = { parameters: { id: 'ok', tags: ['a', 'b'], limit: 2 } };
  const bad = { parameters: { id: 'bad', tags: ['a'] } };
  const check = await Actions.apply(sdk, ontology.rid, listName, { ...bad, options: { mode: 'VALIDATE_ONLY' } });
  assert.deepEqual(check.validation?.parameters.tags.evaluatedConstraints, [{ type: 'arraySize', gte: 2, lte: 3 }]);
  await assert.rejects(Actions.applyBatch(sdk, ontology.rid, listName, { requests: [good, bad] }), { statusCode: 400 });
  assert.equal(store.all('ListSample').length, 0);
  await Actions.apply(sdk, ontology.rid, listName, good);
  assert.deepEqual(store.get('ListSample', 'ok')?.tags, ['a', 'b']);
});

const periods = makerInput('datetime-action');
const clock = '2026-03-01T00:00:00.123456Z';

test('Maker date defaults, ordered date references, now and overrides use UTC calendar days', () => {
  const store = new OntologyStore(model(periods));
  const action = store.model.actionTypes['add-period'];
  const run = (p: Record<string, unknown>) => validateAction(store, action, { id: 'a', ...p }, undefined,
    { uniqueIdentifierLinkIdValues: {}, actionExecutionTime: '2026-02-28T19:00:00-05:00' });
  assert.equal(run({}).values.start, '2026-01-01');
  assert.equal(run({ end: '2026-01-02' }).validation.result, 'VALID');
  assert.deepEqual(run({ end: '2026-01-01' }).validation.parameters.end.evaluatedConstraints,
    [{ type: 'range', gt: '2026-01-01' }]);
  assert.deepEqual(run({ start: null, end: '2026-01-01' }).validation.parameters.end.evaluatedConstraints,
    [{ type: 'unevaluable' }]);
  assert.deepEqual(run({ start: '2025-12-31' }).validation.parameters.start.evaluatedConstraints,
    [{ type: 'range', gte: '2026-01-01' }]);
  assert.equal(run({ id: 'special', start: '2025-12-31' }).validation.result, 'VALID');
  assert.equal(run({ id: 'special', start: '2026-02-28' }).validation.result, 'VALID');
  assert.deepEqual(run({ id: 'special', start: '2026-03-01' }).validation.parameters.start.evaluatedConstraints,
    [{ type: 'range', lt: '2026-03-01' }]);
  assert.equal(run({ start: '2026-02-29' }).validation.result, 'INVALID');
  assert.equal(run({ cutoff: '2026-02-29T12:00:00Z' }).validation.result, 'INVALID');
});

test('relative and fixed timestamp limits distinguish offsets and single microseconds', () => {
  const store = new OntologyStore(model(periods));
  const action = store.model.actionTypes['add-period'];
  const run = (p: Record<string, unknown>) => validateAction(store, action, { id: 'a', ...p }, undefined,
    { uniqueIdentifierLinkIdValues: {}, actionExecutionTime: clock }).validation;
  const bounds = [{ type: 'range', gte: '2026-02-22T00:00:00.123456Z', lt: '2026-03-01T00:05:00.123456Z' }];
  assert.deepEqual(run({ event: '2026-02-22T00:00:00.123455Z' }).parameters.event.evaluatedConstraints, bounds);
  assert.deepEqual(run({ event: '2026-03-01T09:05:00.123456+09:00' }).parameters.event.evaluatedConstraints, bounds);
  assert.equal(run({ event: '2026-02-21T19:00:00.123456-05:00' }).result, 'VALID');
  assert.equal(run({ event: '2026-03-01T00:05:00.123455Z' }).result, 'VALID');
  assert.equal(run({ cutoff: '2026-06-01T01:00:00.000001+01:00' }).result, 'VALID');
  assert.equal(run({ cutoff: '2026-06-01T00:00:00.000002Z' }).result, 'INVALID');
});

test('relative offsets cover seconds, hours and days across a leap day without changing the Action clock', () => {
  const ir = structuredClone(periods);
  const config = ir.ontology.actionTypes['add-period'].actionType.actionTypeLogic.validation.parameterValidations;
  const range = config.event.defaultValidation.validation.allowedValues.datetime.datetime;
  range.minimum.value.relative = { duration: 24, unit: 'HOUR', tense: 'PAST' };
  range.maximum.value.relative = { duration: 30, unit: 'SECOND', tense: 'FUTURE' };
  config.start.defaultValidation.validation.allowedValues.datetime.datetime.minimum.value = {
    type: 'relative', relative: { duration: 1, unit: 'DAY', tense: 'PAST' },
  };
  const store = new OntologyStore(model(ir));
  const actionExecutionTime = '2024-03-01T00:00:00.000001Z';
  const run = (start: string, event: string) => validateAction(store, store.model.actionTypes['add-period'],
    { id: 'a', start, event }, undefined, { uniqueIdentifierLinkIdValues: {}, actionExecutionTime });
  const invalid = run('2024-02-28', '2024-03-01T00:00:30.000001Z');
  assert.deepEqual(invalid.validation.parameters.start.evaluatedConstraints, [{ type: 'range', gte: '2024-02-29' }]);
  assert.deepEqual(invalid.validation.parameters.event.evaluatedConstraints, [
    { type: 'range', gte: '2024-02-29T00:00:00.000001Z', lt: '2024-03-01T00:00:30.000001Z' },
  ]);
  assert.equal(invalid.generated?.time, actionExecutionTime);
  assert.equal(run('2024-02-29', '2024-02-29T00:00:00.000001Z').validation.result, 'VALID');
});

test('Maker and CAR reject malformed datetime references, offsets and calendar bounds', () => {
  const limits = (ir: typeof periods, name: string) => ir.ontology.actionTypes['add-period'].actionType
    .actionTypeLogic.validation.parameterValidations[name].defaultValidation.validation.allowedValues.datetime.datetime;
  for (const change of [{ duration: -1 }, { duration: 1.5 }, { unit: 'YEAR' }, { tense: 'AFTER' }]) {
    const ir = structuredClone(periods);
    Object.assign(limits(ir, 'event').minimum.value.relative, change);
    assert.throws(() => model(ir), /invalid Action constraint/);
  }
  for (const parameterId of ['id', 'end', 'missing', 'cutoff']) {
    const ir = structuredClone(periods);
    limits(ir, 'end').minimum.value.fixed.parameterId = parameterId;
    assert.throws(() => model(ir), /invalid Action constraint/);
  }
  const ir = structuredClone(periods);
  const start = limits(ir, 'start');
  start.minimum.value.fixed.staticValue.date.dateValue = '2026-02-30';
  assert.throws(() => model(ir), /invalid Action constraint/);
  start.minimum.value.fixed.staticValue.date.dateValue = '2026-01-01';
  start.maximum = { ...start.minimum, inclusive: false };
  assert.throws(() => model(ir), /invalid Action constraint/);
  const actions = model(periods).actionTypes;
  const types = new Map([['Period', { key: ['id'], attributes: {
    id: 'string', start: 'date', end: 'date', event: 'timestamp', cutoff: 'timestamp',
  } }]]);
  const check = () => validateCarActionTypes(actions, types, new Map());
  assert.doesNotThrow(check);
  const event = actions['add-period'].parameters.event.constraint;
  assert.ok(event?.type === 'datetime' && event.bounds.gte?.type === 'relative');
  event.bounds.gte.duration = 'NaN';
  assert.throws(check, /invalid Action constraint/);
});

test('official SDK reads base datetime metadata and applies each batch item against its own clock', async t => {
  const ontology = model(periods);
  const token = randomBytes(32).toString('hex');
  const server = await startOsdkServer({ models: [ontology], token, seed: false });
  t.after(() => server.close());
  const store = server.stores.get(ontology.id)!;
  const sdk = createPlatformClient(server.url, async () => token);
  const action = 'add-period';
  const { parameters } = await ActionTypesV2.get(sdk, ontology.rid, action);
  assert.deepEqual(parameters.event.validation?.defaultValidation.allowedValues, {
    type: 'datetime', gte: { type: 'relative', duration: '1', unit: 'WEEK', tense: 'PAST' },
    lt: { type: 'relative', duration: '5', unit: 'MINUTE', tense: 'FUTURE' },
  });
  assert.deepEqual(parameters.start.validation?.defaultValidation.allowedValues, {
    type: 'datetime', gte: { type: 'fixed', value: { type: 'static', value: '2026-01-01' } },
  });
  const item = (id: string, actionExecutionTime: string, event: string) => ({
    parameters: { id, event }, overrides: { uniqueIdentifierLinkIdValues: {}, actionExecutionTime },
  });
  const later = '2026-05-01T00:00:00Z';
  const first = item('a', clock, clock);
  const invalid = item('b', later, clock);
  const preview = await Actions.applyWithOverrides(sdk, ontology.rid, action, {
    request: { parameters: invalid.parameters, options: { mode: 'VALIDATE_ONLY' } }, overrides: invalid.overrides,
  }, { preview: true });
  assert.equal(preview.validation?.result, 'INVALID');
  const apply = (second: typeof first) => Actions.applyBatchWithOverrides(sdk, ontology.rid, action,
    { requests: [first, second] }, { preview: true });
  await assert.rejects(apply(invalid), { statusCode: 400 });
  assert.equal(store.all('Period').length, 0);
  await apply(item('b', later, later));
  assert.equal(store.all('Period').length, 2);
  assert.equal(store.get('Period', 'b')?.start, '2026-01-01');
});

const constrained = makerInput('constrained-action');

test('official SDK returns only base validation, including labels, open choices and type classes', async t => {
  const ir = structuredClone(constrained);
  ir.ontology.actionTypes[name].actionType.metadata.parameters.code.displayMetadata.typeClasses = [
    { kind: 'format', name: 'code' },
  ];
  const { zone, amount } = config(ir);
  zone.defaultValidation.validation.allowedValues = { type: 'oneOf', oneOf: { type: 'oneOf', oneOf: {
    labelledValues: [{ label: 'West region', value: { type: 'string', string: 'west' } }],
    otherValueAllowed: { allowed: true },
  } } };
  amount.defaultValidation.validation.allowedValues.range.range.maximum = {
    inclusive: false, value: { type: 'parameterId', parameterId: 'floor' },
  };
  const ontology = model(ir);
  const [orders] = loadModels(['itonami-torihiki']);
  const token = randomBytes(32).toString('hex');
  const server = await startOsdkServer({ models: [ontology, orders], token, seed: false });
  t.after(() => server.close());
  const sdk = createPlatformClient(server.url, async () => token);
  const { parameters: metadata } = await ActionTypesV2.get(sdk, ontology.rid, name);
  assert.deepEqual(metadata.id.typeClasses, []);
  assert.deepEqual(metadata.code.typeClasses, [{ kind: 'format', name: 'code' }]);
  assert.deepEqual(metadata.code.validation?.defaultValidation.allowedValues, { type: 'text', lte: 1 });
  assert.deepEqual(metadata.amount.validation?.defaultValidation.allowedValues, {
    type: 'range', gte: { type: 'static', value: 1 }, lt: { type: 'parameterValue', parameterId: 'floor' },
  });
  assert.deepEqual(metadata.zone.validation?.defaultValidation.allowedValues, {
    type: 'oneOf', options: [{ displayName: 'West region', value: 'west' }], otherValuesAllowed: true,
  });
  assert.doesNotMatch(JSON.stringify(metadata), /conditionalOverrides|prefill|defaultValue|east|regex/);
  const preview = await Actions.apply(sdk, ontology.rid, name, {
    parameters: { id: '1', zone: 'north', amount: 9 }, options: { mode: 'VALIDATE_ONLY' },
  });
  assert.equal(preview.validation?.result, 'VALID');
  const action = 'preview-order-draft';
  const { parameters } = await ActionTypesV2.get(sdk, orders.rid, action);
  const side = { type: 'oneOf', otherValuesAllowed: false, options: [
    { displayName: 'Buy', value: 'buy' }, { displayName: 'Sell', value: 'sell' },
  ] };
  assert.deepEqual(parameters.side.validation?.defaultValidation.allowedValues, side);
  assert.deepEqual(parameters.draftId.validation?.defaultValidation.allowedValues,
    { type: 'text', regex: '^fixture-[a-z0-9-]{1,32}$', configuredFailureMessage: 'Invalid input' });
  const rejected = await Actions.apply(sdk, orders.rid, action, {
    parameters: { draftId: 'fixture-test', side: 'hold', quantity: 1 }, options: { mode: 'VALIDATE_ONLY' },
  });
  assert.deepEqual(rejected.validation?.parameters.side.evaluatedConstraints, [side]);
});

test('acceptance warnings follow compiled validation and still flag unsupported constraints', () => {
  const warnings = (ir: typeof input) => validateIr(ir, 'test').findings.filter(f => f.code === 'parameter-allowed-values');
  assert.deepEqual(warnings(constrained), []);
  assert.deepEqual(warnings(periods), []);
  const ir = structuredClone(constrained);
  config(ir).code.defaultValidation.validation.allowedValues = { type: 'unsupported', unsupported: { limit: 1 } };
  assert.equal(warnings(ir).length, 1);
});

test('Maker text and numeric constraints replace base settings and use earlier coerced values', () => {
  const store = new OntologyStore(model(constrained));
  const action = store.model.actionTypes[name];
  const run = (params: Record<string, unknown>) => validateAction(store, action, { id: '1', ...params }).validation;
  const base = run({ code: 'xx', amount: 30 });
  assert.deepEqual(base.parameters.code.evaluatedConstraints, [{ type: 'stringLength', lte: 1 }]);
  assert.deepEqual(base.parameters.amount.evaluatedConstraints, [{ type: 'range', gte: 1, lte: 5 }]);
  assert.equal(run({ code: '🟢', amount: 1 }).result, 'VALID');
  assert.equal(run({ code: null, amount: 5 }).result, 'VALID');
  assert.equal(run({ zone: 'east', code: 'AB', amount: 10 }).result, 'VALID');
  assert.equal(run({ zone: 'east', code: 'ABCDE', amount: 20 }).result, 'VALID');
  const east = run({ zone: 'east', code: 'a', amount: 11, floor: '12' });
  assert.deepEqual(east.parameters.code.evaluatedConstraints, [
    { type: 'stringLength', gte: 2, lte: 5 },
    { type: 'stringRegexMatch', regex: '[A-Z]+', configuredFailureMessage: 'Invalid input' },
  ]);
  assert.deepEqual(east.parameters.amount.evaluatedConstraints, [{ type: 'range', gte: 12, lte: 20 }]);
  for (const floor of [null, 'bad']) {
    assert.deepEqual(run({ zone: 'east', floor, amount: 15 }).parameters.amount.evaluatedConstraints, [{ type: 'unevaluable' }]);
  }
  assert.equal(run({ zone: 'east', code: 'AAa' }).result, 'INVALID');
  assert.equal(run({ zone: 'east', code: 'ABCDEF' }).result, 'INVALID');
  assert.equal(run({ code: 'AB', amount: 10 }).result, 'INVALID');
});

test('open overrides clear base constraints and exclusive numeric bounds apply to every entry', () => {
  const ir = structuredClone(constrained);
  const { code, amount } = config(ir);
  code.conditionalOverrides[0].parameterBlockOverrides[0].allowedValues.allowedValues.text.text = {};
  amount.defaultValidation.validation.allowedValues.range.range.maximum.inclusive = false;
  const store = new OntologyStore(model(ir));
  const action = store.model.actionTypes[name];
  action.parameters.amount.dataType = { type: 'array', subType: { type: 'integer' } };
  const run = (zone: string, amount: (number | null)[]) => validateAction(store, action, { id: '1', zone, code: 'abc', amount }).validation;
  assert.equal(run('east', [10, 20]).result, 'VALID');
  assert.equal(run('east', [10, null]).result, 'INVALID');
  const result = run('west', [2, 5]);
  assert.equal(result.parameters.code.result, 'INVALID');
  assert.deepEqual(result.parameters.amount.evaluatedConstraints, [{ type: 'range', gte: 1, lt: 5 }]);
});

test('text and oneOf replace one another in both directions', () => {
  const ir = structuredClone(constrained);
  const code = config(ir).code;
  const base = code.defaultValidation.validation;
  const east = code.conditionalOverrides[0].parameterBlockOverrides[0].allowedValues;
  const closed = config(input).code.conditionalOverrides[0].parameterBlockOverrides[0].allowedValues.allowedValues;
  const inspect = (value: string) => {
    const store = new OntologyStore(model(ir));
    return validateAction(store, store.model.actionTypes[name], { id: '1', zone: 'east', code: value }).validation;
  };
  base.allowedValues = closed;
  assert.equal(inspect('AB').result, 'VALID');
  assert.equal(inspect('ok').result, 'INVALID');
  base.allowedValues = east.allowedValues;
  east.allowedValues = closed;
  assert.equal(inspect('ok').result, 'VALID');
  assert.equal(inspect('AB').result, 'INVALID');
});

test('CAR validation rechecks compiled constraints in form order before loading a snapshot', () => {
  const actions = model(constrained).actionTypes;
  const types = new Map([['Decision', { key: ['id'], attributes: { id: 'string', code: 'string',
    zone: 'string', floor: 'integer', amount: 'integer' } }]]);
  const check = () => validateCarActionTypes(actions, types, new Map());
  assert.doesNotThrow(check);
  actions[name].parameters.amount.conditionalOverrides![0].constraint = {
    type: 'range', minimum: { inclusive: true, parameterId: 'amount' },
  };
  assert.throws(check, /invalid Action constraint/);
});

test('invalid regex, inverted limits, non-numeric and forward references fail during import', () => {
  for (const id of ['code', 'amount', 'zone', 'missing']) {
    const ir = structuredClone(constrained);
    const block = config(ir).amount.conditionalOverrides[0].parameterBlockOverrides[0];
    block.allowedValues.allowedValues.range.range.minimum.value.parameterId = id;
    assert.throws(() => model(ir), /invalid Action constraint/);
  }
  const ir = structuredClone(constrained);
  const { code, amount } = config(ir);
  const text = code.conditionalOverrides[0].parameterBlockOverrides[0].allowedValues.allowedValues.text.text;
  text.regex.regex = '[';
  assert.throws(() => model(ir), /invalid Action constraint/);
  text.regex.regex = 'a';
  text.maxLength = 1;
  assert.throws(() => model(ir), /invalid Action constraint/);
  text.maxLength = 2;
  amount.defaultValidation.validation.allowedValues.range.range.minimum.value.staticValue.integer = 6;
  assert.throws(() => model(ir), /invalid Action constraint/);
});

test('official SDK rejects invalid bounds without applying an item or a partial batch', async t => {
  const ontology = model(constrained);
  const token = randomBytes(32).toString('hex');
  const server = await startOsdkServer({ models: [ontology], token, seed: false });
  t.after(() => server.close());
  const store = server.stores.get(ontology.id)!;
  const sdk = createPlatformClient(server.url, async () => token);
  const parameters = { id: 'bad', zone: 'east', amount: 9, code: 'abc' };
  for (const mode of ['VALIDATE_ONLY', 'VALIDATE_AND_EXECUTE'] as const) {
    const result = await Actions.apply(sdk, ontology.rid, name, { parameters, options: { mode } });
    assert.equal(result.validation?.result, 'INVALID');
    assert.deepEqual(result.validation?.parameters.amount.evaluatedConstraints, [{ type: 'range', gte: 10, lte: 20 }]);
    assert.equal(store.get('Decision', 'bad'), undefined);
  }
  const good = { parameters: { id: 'good', amount: 5, code: 'x' } };
  await assert.rejects(Actions.applyBatch(sdk, ontology.rid, name, { requests: [good, { parameters }] }),
    { statusCode: 400 });
  assert.equal(store.get('Decision', 'good'), undefined);
  await Actions.apply(sdk, ontology.rid, name, good);
  assert.equal(store.get('Decision', 'good')?.amount, 5);
});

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

test('official Action overrides bind repeated IDs and timestamps per item, with atomic batch failure', async t => {
  const ontology = fromMakerIr(makerInput('generated-action'), { id: 'generated', displayName: 'Generated', description: '' });
  const token = randomBytes(32).toString('hex');
  const server = await startOsdkServer({ models: [ontology], token, seed: false });
  t.after(() => server.close());
  const store = server.stores.get(ontology.id)!;
  const sdk = createPlatformClient(server.url, async () => token);
  const parameters = { label: 'explicit' };
  const actionExecutionTime = '2025-10-25T13:00:00Z';
  const overrides = { uniqueIdentifierLinkIdValues: { 'new-key': 'custom' }, actionExecutionTime };
  const apply = (mode: 'VALIDATE_ONLY' | 'VALIDATE_AND_EXECUTE') =>
    Actions.applyWithOverrides(sdk, ontology.rid, 'add-entry', {
      request: { parameters, options: { mode, returnEdits: 'ALL' } }, overrides,
    }, { preview: true });
  assert.equal((await apply('VALIDATE_ONLY')).validation?.result, 'VALID');
  assert.equal(store.all('Entry').length, 0);
  assert.equal((await apply('VALIDATE_AND_EXECUTE')).validation?.result, 'VALID');
  assert.equal(store.get('Entry', 'custom')?.copyId, 'custom');
  assert.equal(Date.parse(String(store.get('Entry', 'custom')?.created)), Date.parse(actionExecutionTime));
  const first = { parameters, overrides: { ...overrides, uniqueIdentifierLinkIdValues: { 'new-key': 'second' } } };
  const batch = (second: { parameters: { label: string }; overrides?: typeof overrides }) =>
    Actions.applyBatchWithOverrides(sdk, ontology.rid, 'add-entry', { requests: [first, second], options: { returnEdits: 'ALL' } }, { preview: true });
  await assert.rejects(batch({ parameters, overrides }));
  assert.equal(store.get('Entry', 'second'), undefined);
  const before = Date.now();
  await batch({ parameters: { label: 'generated' } });
  await Actions.apply(sdk, ontology.rid, 'add-entry', { parameters: { label: 'ordinary' } });
  assert.equal(store.all('Entry').length, 4);
  for (const row of store.all('Entry')) {
    assert.equal(row.id, row.copyId);
    assert.equal(row.created, row.mirrored);
    if (row.label === 'explicit') {
      assert.equal(Date.parse(String(row.created)), Date.parse(actionExecutionTime));
    } else {
      assert.match(String(row.id), /^[0-9a-f-]{36}$/);
      assert.ok(Date.parse(String(row.created)) >= before);
    }
  }
  const invalid = async (operation: string, body: object, error: string) => {
    const response = await fetch(server.url + 'api/v2/ontologies/generated/actions/add-entry/' + operation, {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json() as { errorName: string }).errorName, error);
  };
  for (const bad of [{ uniqueIdentifierLinkIdValues: { other: 'bad' } }, { ...overrides, actionExecutionTime: '2025-02-30T00:00:00Z' }]) {
    await invalid('applyWithOverrides', { request: { parameters }, overrides: bad }, 'InvalidActionOverrides');
    await invalid('applyBatchWithOverrides', { requests: [{ parameters }, { parameters, overrides: bad }] }, 'InvalidActionOverrides');
  }
  await invalid('applyWithOverrides', { request: { parameters }, overrides, options: { mode: 'VALIDATE_ONLY' } }, 'InvalidActionRequest');
  await invalid('applyWithOverrides', { request: { parameters, options: { mode: 'BAD' } }, overrides }, 'InvalidActionOptions');
  await invalid('applyBatchWithOverrides', { requests: [{ parameters }], options: { mode: 'VALIDATE_ONLY' } }, 'InvalidActionOptions');
  await invalid('apply', { parameters, overrides }, 'InvalidActionRequest');
  await invalid('applyBatch', { requests: [first] }, 'InvalidActionRequest');
  await invalid('applyWithOverrides', { parameters, overrides }, 'InvalidActionRequest');
  assert.equal(store.all('Entry').length, 4);
});

test('keyed applyWithOverrides journals completion with edits and isolates scenarios after restart', async t => {
  const ontology = model();
  const token = randomBytes(32).toString('hex');
  const dataDir = mkdtempSync(join(fileURLToPath(new URL('../../.agent-output/', import.meta.url)), 'apply-replay-'));
  const start = () => startOsdkServer({ models: [ontology], token, dataDir, seed: false });
  let server = await start();
  t.after(async () => { await server.close(); rmSync(dataDir, { recursive: true }); });
  const key = randomUUID();
  const post = (path: string, body: unknown, auth = token) => fetch(server.url + 'api/v2/ontologies/decisions/' + path, {
    method: 'POST', headers: { authorization: 'Bearer ' + auth, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const apply = (id: string, suffix = '', mode = 'VALIDATE_AND_EXECUTE', auth = token, value = key) =>
    post('actions/' + name + '/applyWithOverrides?idempotencyKey=' + value + suffix, {
      request: { parameters: { id, detail: 'ok' }, options: { mode } }, overrides: { uniqueIdentifierLinkIdValues: {} },
    }, auth);
  const conflict = async (response: Response, value = key) => {
    assert.equal(response.status, 409);
    const body = await response.json();
    assert.equal(body.errorCode, 'CONFLICT');
    assert.equal(body.errorName, 'ApplyActionAlreadyCompleted');
    assert.match(body.errorDescription, /operationId/);
    assert.deepEqual(body.parameters, { idempotencyKey: value, actionRid: body.parameters.actionRid });
    assert.match(body.parameters.actionRid, /^[a-f0-9-]{36}$/);
    return body.parameters.actionRid;
  };
  assert.equal((await apply('bad', '&idempotencyKey=' + key)).status, 400);
  assert.equal((await apply('bad', '', undefined, token, 'bad')).status, 400);
  assert.equal((await apply('one', '', 'VALIDATE_ONLY')).status, 200);
  const store = server.stores.get(ontology.id)!;
  assert.equal(store.all('Decision').length, 0);
  const official = () => KeyedActions.applyWithOverrides(createPlatformClient(server.url, async () => token),
    ontology.rid, name, {
      request: { parameters: { id: 'one', detail: 'ok' }, options: { mode: 'VALIDATE_AND_EXECUTE' } },
      overrides: { uniqueIdentifierLinkIdValues: {} },
    }, { idempotencyKey: key, preview: true, branch: 'main' });
  const applied = await official();
  assert.equal(applied.validation?.result, 'VALID');
  const main = await conflict(await apply('two'));
  assert.equal(applied.operationId, main);
  await assert.rejects(official(), { statusCode: 409, errorName: 'ApplyActionAlreadyCompleted' });
  assert.equal(await conflict(await apply('two', '', undefined, token, key.toUpperCase()), key.toUpperCase()), main);
  assert.equal((await apply('two', '', undefined, 'wrong')).status, 401);
  const replay = new OntologyStore(ontology, dataDir);
  assert.ok(replay.load({ readOnly: true }));
  assert.equal(replay.actionKeys.snapshot()?.[0].id, main);
  assert.equal(replay.all('Decision').length, 1);
  const scenario = await post('scenarios/create', {});
  assert.equal(scenario.status, 200);
  const scope = '&scenarioRid=' + (await scenario.json()).scenarioRid;
  const scenarioApplied = await apply('two', scope);
  assert.equal(scenarioApplied.status, 200);
  const local = await conflict(await apply('three', scope));
  assert.equal((await scenarioApplied.json()).operationId, local);
  assert.notEqual(local, main);
  await server.close();
  server = await start();
  assert.equal(await conflict(await apply('two')), main);
  assert.equal(await conflict(await apply('three', scope)), local);
  assert.equal(server.stores.get(ontology.id)!.all('Decision').length, 1);
  const retry = randomUUID();
  const failed = await apply('one', '', undefined, token, retry);
  assert.ok(failed.status >= 400);
  assert.equal((await apply('next', '', undefined, token, retry)).status, 200);
  await conflict(await apply('again', '', undefined, token, retry), retry);
});

test('concurrent keyed staged applyWithOverrides returns one stable operation and executes only once', { timeout: 10000 }, async t => {
  const ontology = model();
  const token = randomBytes(32).toString('hex');
  const gate = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  const staged = 'keyed-write';
  ontology.actionTypes[staged] = { ...ontology.actionTypes[name], apiName: staged, rules: [] };
  let calls = 0;
  const server = await startOsdkServer({ models: [ontology], token, seed: false, stagedActions: [{
    ontology: ontology.id, actionType: staged, invokeActions: [name], editObjectTypes: ['Decision'],
    async execute({ baseUrl, token, transactionId }) {
      calls++;
      entered.resolve();
      await gate.promise;
      await Actions.apply(createPlatformClient(baseUrl, async () => token), ontology.rid, name,
        { parameters: { id: 'one', detail: 'ok' } }, { transactionId });
    },
  }] });
  t.after(() => { gate.resolve(); return server.close(); });
  const key = randomUUID();
  const post = () => fetch(server.url + 'api/v2/ontologies/decisions/actions/' + staged + '/applyWithOverrides?idempotencyKey=' + key, {
    method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ request: { parameters: { id: 'one', detail: 'ok' } }, overrides: { uniqueIdentifierLinkIdValues: {} } }),
  });
  const first = post();
  const early = await Promise.race([entered.promise, first]);
  if (early) assert.fail(await early.text());
  const pending = await post();
  assert.equal(pending.status, 409);
  const before = await pending.json();
  assert.equal(before.errorName, 'ApplyActionAlreadyStarted');
  assert.equal(before.parameters.idempotencyKey, key);
  gate.resolve();
  const applied = await first;
  assert.equal(applied.status, 200);
  assert.equal((await applied.json()).operationId, before.parameters.actionRid);
  assert.match(before.errorDescription, /still being processed/);
  const after = await post();
  assert.equal(after.status, 409);
  const done = await after.json();
  assert.equal(done.errorName, 'ApplyActionAlreadyCompleted');
  assert.deepEqual(done.parameters, before.parameters);
  assert.equal(calls, 1);
  assert.equal(server.stores.get(ontology.id)!.all('Decision').length, 1);
});

test('official applyAsync returns before a staged action finishes and shutdown drains accepted work', { timeout: 8000 }, async t => {
  const ontology = model();
  const token = randomBytes(32).toString('hex');
  const gate = Promise.withResolvers<void>();
  const staged = 'deferred-write';
  ontology.actionTypes[staged] = { ...ontology.actionTypes[name], apiName: staged, rules: [] };
  let calls = 0;
  const server = await startOsdkServer({ models: [ontology], token, seed: false, stagedActions: [{
    ontology: ontology.id, actionType: staged, invokeActions: [name],
    async execute({ baseUrl, token, transactionId }, values) {
      calls++;
      await gate.promise;
      const scoped = createPlatformClient(baseUrl, async () => token);
      await Actions.apply(scoped, ontology.rid, name, { parameters: { id: values.id as string, detail: 'ok' } }, { transactionId });
    },
    editObjectTypes: ['Decision'],
  }] });
  t.after(() => { gate.resolve(); return server.close(); });
  const sdk = createPlatformClient(server.url, async () => token);
  const store = server.stores.get(ontology.id)!;
  const response = await Actions.applyAsync(sdk, ontology.rid, staged, { parameters: { id: 'after', detail: 'ok' } }, { preview: true });
  assert.deepEqual(Object.keys(response), ['operationId']);
  assert.equal(store.actionStatus(response.operationId), 'running');
  assert.equal(store.get('Decision', 'after'), undefined);
  const closing = server.close();
  gate.resolve();
  await closing;
  assert.equal(calls, 1);
  assert.equal(store.actionStatus(response.operationId), 'succeeded');
  assert.equal(store.get('Decision', 'after')?.detail, 'ok');
});

test('async receipt and edits replay together, invalid or interrupted work is never retried', async t => {
  const ontology = model();
  const token = randomBytes(32).toString('hex');
  const dataDir = mkdtempSync(join(fileURLToPath(new URL('../../.agent-output/', import.meta.url)), 'async-replay-'));
  const server = await startOsdkServer({ models: [ontology], token, dataDir, seed: false });
  t.after(async () => { await server.close(); rmSync(dataDir, { recursive: true }); });
  const sdk = createPlatformClient(server.url, async () => token);
  const store = server.stores.get(ontology.id)!;
  const submit = (parameters: Record<string, string>) =>
    Actions.applyAsync(sdk, ontology.rid, name, { parameters }, { preview: true, branch: 'main' });
  const first = await submit({ id: 'one', detail: 'ok' });
  const duplicate = await submit({ id: 'one', detail: 'duplicate' });
  const invalid = await submit({ id: 'two' });
  const results = [first, duplicate, invalid].map(r => r.operationId);
  assert.equal(new Set(results).size, 3);
  for (let i = 0; i < 100 && results.some(id => store.actionStatus(id) === 'running'); i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  const interrupted = store.beginAction();
  const replay = new OntologyStore(ontology, dataDir);
  assert.ok(replay.load({ readOnly: true }));
  assert.deepEqual(results.map(id => replay.actionStatus(id)), ['succeeded', 'failed', 'failed']);
  assert.equal(replay.actionStatus(interrupted), 'interrupted');
  assert.equal(replay.actionStatus('unknown'), undefined);
  assert.equal(replay.get('Decision', 'one')?.detail, 'ok');
  assert.equal(replay.get('Decision', 'two'), undefined);
  assert.throws(() => store.commit([{ type: 'deleteObject', objectType: 'Decision', primaryKey: 'one' }],
    { operationId: first.operationId }), { errorName: 'ActionOperationNotRunning' });
  assert.equal(store.get('Decision', 'one')?.detail, 'ok');
  for (const extra of [{ options: { mode: 'VALIDATE_ONLY' } }, { overrides: {} }, { parameters: [] }]) {
    const response = await fetch(server.url + 'api/v2/ontologies/decisions/actions/' + name + '/applyAsync', {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ parameters: { id: 'bad', detail: 'bad' }, ...extra }),
    });
    assert.equal(response.status, 400);
  }
  await assert.rejects(Actions.applyAsync(sdk, ontology.rid, name, { parameters: {} }, { branch: 'other' }), { statusCode: 400 });
  await server.close();
  const snapshot = new OntologyStore(ontology, dataDir);
  assert.ok(snapshot.load());
  assert.equal(snapshot.all('Decision').length, 1);
  assert.deepEqual(results.map(id => snapshot.actionStatus(id)), ['succeeded', 'failed', 'failed']);
  assert.equal(snapshot.actionStatus(interrupted), 'interrupted');
});

test('receipts bound active work and never allow a later commit after interruption or failure', () => {
  const store = new OntologyStore(model());
  const ids = Array.from({ length: 256 }, () => store.beginAction());
  assert.throws(() => store.beginAction(), { errorName: 'ActionOperationCapacityExceeded' });
  store.failAction(ids[1]);
  assert.throws(() => store.commit([], { operationId: ids[1] }), { errorName: 'ActionOperationNotRunning' });
  const next = store.beginAction();
  assert.equal(store.actionStatus(next), 'running');
  assert.equal(store.actionStatus(ids[1]), undefined);
  assert.equal(store.actionStatus(ids[0]), 'running');
  const records = admitAction([], 'first', 100)!;
  const later = admitAction(records, 'second', 101)!;
  const fenced = interruptActions(later, 100);
  assert.equal(finishAction(fenced, 'first', 'succeeded'), undefined);
  assert.equal(finishAction(fenced, 'second', 'succeeded')?.[1].status, 'succeeded');
});
