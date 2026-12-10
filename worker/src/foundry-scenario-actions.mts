import { actionEdits, editsResponse, validateAction } from '../../src/osdk/actions.mts';
import type { EvalContext } from '../../src/osdk/query.mts';
import { mergeScenarioChanges } from '../../src/osdk/scenario-merge.mts';
import { OntologyStore, pkKey, StoreError, type Change, type Edit, type PrimaryKey, type Row } from '../../src/osdk/store.mts';

type ActionContext = EvalContext['store'];
type Json = Record<string, any>;
type ScenarioMerge = { type: 'applyScenario'; rid: string; changes: Change[] };
type PlannedEdit = Edit | ScenarioMerge;
const record = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);
const MAX_SCENARIO_SOURCES = 20;

export function findCarAction(store: Pick<ActionContext, 'model'>, name: string) {
  if (!Object.hasOwn(store.model.actionTypes, name)) {
    throw new StoreError(404, 'NOT_FOUND', 'ActionTypeNotFound', { actionType: name });
  }
  return store.model.actionTypes[name];
}

/** Stage edits atomically against the verified rows addressed by this request. */
export function stageCarScenarioEdits(base: ActionContext, requested: PlannedEdit[]) {
  const store = new OntologyStore(base.model);
  const initialRows = new Map<string, Map<string, Row>>();
  const loaded = new Set<string>();

  function loadRow(objectType: string, primaryKey: unknown) {
    const type = base.type(objectType);
    const pk = store.primaryKey(objectType, primaryKey);
    const key = pkKey(pk);
    const locator = `${objectType}\0${key}`;
    if (loaded.has(locator)) return;
    loaded.add(locator);
    const row = base.get(objectType, pk);
    if (!row) return;
    let rows = initialRows.get(objectType);
    if (!rows) {
      rows = new Map();
      initialRows.set(objectType, rows);
    }
    // Derived values belong to the CAR projection and are recomputed from the edits.
    rows.set(key, Object.fromEntries(Object.entries(row).filter(([name]) => type.properties[name].dataType.type !== 'any')));
  }

  function normalize(edit: Edit): Edit {
    const objectType = edit.objectType;
    if (edit.type === 'addObject') return { ...edit, row: store.normalizeRow(objectType, edit.row) };
    const primaryKey = store.primaryKey(objectType, edit.primaryKey);
    if (edit.type === 'deleteObject') return { ...edit, primaryKey };
    return { ...edit, primaryKey, values: store.normalizeRow(objectType, edit.values, { partial: true }) };
  }

  const prepared = requested.map(edit => {
    if (edit.type === 'applyScenario') {
      for (const change of edit.changes) loadRow(change.objectType, change.primaryKey);
      return edit;
    }
    const pk = edit.type === 'addObject' ? edit.row[base.type(edit.objectType).primaryKey] : edit.primaryKey;
    loadRow(edit.objectType, pk);
    return normalize(edit);
  });
  store.replaceAll(Object.fromEntries([...initialRows].map(([type, rows]) => [type, [...rows.values()]])));
  const edits: Edit[] = [];
  const changes = store.commit(function* (read) {
    const readTarget = (type: string, pk: PrimaryKey) => read(type, store.primaryKey(type, pk));
    for (const entry of prepared) {
      const planned = entry.type === 'applyScenario' ? mergeScenarioChanges(entry.rid, entry.changes, readTarget) : [entry];
      for (const edit of planned) {
        const next = entry.type === 'applyScenario' ? normalize(edit) : edit;
        edits.push(next);
        yield next;
      }
    }
  }, { persist: false });
  return { changes, edits };
}

export function carScenarioChanges(base: ActionContext, scenarioEdits: Edit[]): Change[] {
  const { changes } = stageCarScenarioEdits(base, scenarioEdits);
  const objects = new Map<string, Change>();
  for (const change of changes) {
    const key = `${change.objectType}\0${pkKey(change.primaryKey)}`;
    const earlier = objects.get(key);
    objects.set(key, earlier ? { ...earlier, after: change.after } : change);
  }
  return [...objects.values()];
}

export async function planCarScenarioAction(
  base: ActionContext, name: string, body: Json, batch: boolean,
  readScenarioChanges: (rid: string) => Promise<Change[]>,
) {
  const action = findCarAction(base, name);
  const options = body.options ?? {};
  if (!record(options) || (options.returnEdits !== undefined && !['NONE', 'ALL', 'ALL_V2_WITH_DELETIONS'].includes(options.returnEdits))
      || (options.mode !== undefined && !['VALIDATE_ONLY', 'VALIDATE_AND_EXECUTE'].includes(options.mode))
      || (batch && options.mode === 'VALIDATE_ONLY')) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidActionOptions');
  }
  if (batch && (!Array.isArray(body.requests) || !body.requests.length || body.requests.length > 20 || !body.requests.every(record))) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBatchSize');
  }
  const requests: Json[] = batch ? body.requests : [body];
  const checked = requests.map(({ parameters }, requestIndex) => {
    if (parameters !== undefined && !record(parameters)) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidActionParameters');
    const { validation, values } = validateAction(base, action, parameters ?? {});
    if (validation.result === 'INVALID' && (batch || (options.mode !== 'VALIDATE_ONLY'
        && Object.values(validation.parameters).some(param => param.evaluatedConstraints.some(constraint => constraint.type === 'oneOf'))))) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'ActionValidationFailed', {
        actionType: name, ...(batch ? { requestIndex } : { validation }),
      });
    }
    return { validation, values };
  });
  const validation = checked[0].validation;
  const validationOnly = options.mode === 'VALIDATE_ONLY';
  const mergeRules = action.rules.filter(rule => rule.type === 'applyScenario');
  const validationResult = { output: { validation }, edits: [], changes: [] };
  if (validation.result === 'INVALID' || (validationOnly && !mergeRules.length)) return validationResult;
  const sources = new Map<string, Change[]>();
  const planned: PlannedEdit[] = [];
  for (const { values } of checked) {
    for (const rule of mergeRules) {
      const rid = values[rule.scenarioParameter] as string;
      if (sources.has(rid)) continue;
      if (sources.size >= MAX_SCENARIO_SOURCES) throw new StoreError(400, 'INVALID_ARGUMENT', 'TooManyOntologyScenarioSources');
      sources.set(rid, await readScenarioChanges(rid));
    }
    planned.push(...actionEdits<ScenarioMerge>(action, values, (rule, rid) => [{
      type: 'applyScenario', rid, changes: sources.get(rid)!.filter(change => rule.objectTypes.includes(change.objectType)),
    }]));
  }
  const { changes, edits } = stageCarScenarioEdits(base, planned);
  if (validationOnly) return validationResult;
  const output = batch ? {} : { validation };
  const details = editsResponse(changes, options.returnEdits);
  return { output: details ? { ...output, edits: details } : output, edits, changes };
}
