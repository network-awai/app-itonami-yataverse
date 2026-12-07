// How a 7735HS is operated without a person at it (AWAI-4316): the screens the firmware, the boot loader and the
// diagnostics show, the items on them and what each unit showed, and the procedures (ordered steps) that drive them
// through Comet (HID keys, video) and gad (PXE, fleet-server), with every run recorded.
// Owner instruction 2026-12-07: "bios 画面なども記憶して全て osdk で定義記録, 次回の操作手順なども object, link, action で把握".
// Links are foreign keys. Actions are the only writes. Functions are in device-operations.mts.
import { defineCreateObjectAction, defineLink, defineModifyObjectAction, defineObject } from '@osdk/maker';

type Property = { type: 'string' | 'integer'; array?: true };
const string = (): Property => ({ type: 'string' });
const integer = (): Property => ({ type: 'integer' });
const oneOf = (...values: string[]) => ({
  type: 'oneOf' as const,
  oneOf: values.map(value => ({ label: value, value: { type: 'string' as const, string: value } })),
});
const object = (apiName: string, displayName: string, pluralDisplayName: string, primaryKey: string, title: string,
  properties: Record<string, Property>) =>
  defineObject({ apiName, displayName, pluralDisplayName, primaryKeyPropertyApiName: primaryKey, titlePropertyApiName: title, properties });

export const source = object('AwaiOpSource', 'Source', 'Sources', 'sourceId', 'label', {
  sourceId: string(), label: string(), kind: string(), ref: string(), recordedOn: string(),
});

// A screen as it appears on the unit's display (read through Comet's video).
export const screen = object('AwaiOpScreen', 'Screen', 'Screens', 'screenId', 'label', {
  screenId: string(), label: string(), producer: string(), kind: string(), parentScreenId: string(), reachedBy: string(),
  firmware: string(), basis: string(), sourceId: string(),
});

// An item on a screen: a value, a submenu, an option or a button. position is its row counted from 1, or 0 when unknown.
export const item = object('AwaiOpItem', 'Screen item', 'Screen items', 'itemId', 'label', {
  itemId: string(), screenId: string(), label: string(), kind: string(), position: integer(), opensScreenId: string(),
  values: string(), basis: string(), sourceId: string(), note: string(),
});

// What one unit showed for one item at one time.
export const reading = object('AwaiOpReading', 'Item reading', 'Item readings', 'readingId', 'readingId', {
  readingId: string(), unitId: string(), itemId: string(), value: string(), observedAt: string(), basis: string(), sourceId: string(),
});

export const procedure = object('AwaiOpProcedure', 'Procedure', 'Procedures', 'procedureId', 'label', {
  procedureId: string(), label: string(), purpose: string(), preconditions: string(), state: string(), needsOwner: string(),
  changesFirmware: string(), writesDisk: string(), tracker: string(), sourceId: string(),
});

// One step of a procedure, in order. actor says who acts; screenId and itemId say where, when on a screen.
export const step = object('AwaiOpStep', 'Procedure step', 'Procedure steps', 'stepId', 'instruction', {
  stepId: string(), procedureId: string(), seq: integer(), actor: string(), screenId: string(), itemId: string(),
  instruction: string(), input: string(), expect: string(), onFailure: string(), state: string(), basis: string(), sourceId: string(),
});

export const run = object('AwaiOpRun', 'Procedure run', 'Procedure runs', 'runId', 'runId', {
  runId: string(), procedureId: string(), unitId: string(), startedAt: string(), result: string(), finding: string(), sourceId: string(),
});

// An explanation not yet settled, with the procedure that would test it.
export const hypothesis = object('AwaiOpHypothesis', 'Hypothesis', 'Hypotheses', 'hypothesisId', 'statement', {
  hypothesisId: string(), statement: string(), status: string(), evidenceFor: string(), evidenceAgainst: string(),
  testProcedureId: string(), sourceId: string(),
});

const link = (apiName: string, one: ReturnType<typeof defineObject>, oneSide: string,
  many: ReturnType<typeof defineObject>, manySide: string, foreignKey: string) => defineLink({
  apiName, one: { object: one, metadata: { apiName: oneSide } },
  toMany: { object: many, metadata: { apiName: manySide } }, manyForeignKeyProperty: foreignKey,
});
link('op-screen-items', screen, 'items', item, 'screen', 'screenId');
link('op-screen-children', screen, 'childScreens', screen, 'parentScreen', 'parentScreenId');
link('op-item-opens', screen, 'openedBy', item, 'opens', 'opensScreenId');
link('op-item-readings', item, 'readings', reading, 'item', 'itemId');
link('op-procedure-steps', procedure, 'steps', step, 'procedure', 'procedureId');
link('op-screen-steps', screen, 'steps', step, 'screen', 'screenId');
link('op-item-steps', item, 'steps', step, 'item', 'itemId');
link('op-procedure-runs', procedure, 'runs', run, 'procedure', 'procedureId');
link('op-procedure-hypotheses', procedure, 'tests', hypothesis, 'testProcedure', 'testProcedureId');
for (const [name, target] of [
  ['screens', screen], ['items', item], ['readings', reading], ['procedures', procedure], ['steps', step], ['runs', run],
  ['hypotheses', hypothesis],
] as const) link(`op-source-${name}`, source, name, target, 'source', 'sourceId');

const observed = oneOf('observed-device', 'observed-vm');
defineCreateObjectAction({ objectType: screen, apiName: 'record-screen', parameterConfiguration: { basis: { required: true, allowedValues: observed } } });
defineCreateObjectAction({ objectType: item, apiName: 'record-screen-item', parameterConfiguration: { basis: { required: true, allowedValues: observed } } });
defineCreateObjectAction({ objectType: reading, apiName: 'record-item-reading', parameterConfiguration: { basis: { required: true, allowedValues: oneOf('observed-device') } } });
defineCreateObjectAction({
  objectType: step, apiName: 'add-procedure-step',
  parameterConfiguration: { state: { required: true, allowedValues: oneOf('verified', 'unverified') } },
});
defineModifyObjectAction({
  objectType: procedure, apiName: 'set-procedure-state', excludedProperties: ['label', 'purpose'],
  parameterConfiguration: { state: { required: true, allowedValues: oneOf('verified', 'partial', 'planned') } },
});
defineCreateObjectAction({
  objectType: run, apiName: 'record-procedure-run',
  parameterConfiguration: { result: { required: true, allowedValues: oneOf('pass', 'fail', 'aborted') } },
});
defineModifyObjectAction({
  objectType: hypothesis, apiName: 'set-hypothesis-status', excludedProperties: ['statement'],
  parameterConfiguration: { status: { required: true, allowedValues: oneOf('untested', 'supported', 'refuted') } },
});
