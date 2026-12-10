import { actionEdits, editsResponse, validateAction } from '../../src/osdk/actions.mts';
import type { EvalContext } from '../../src/osdk/query.mts';
import { OntologyStore, pkKey, StoreError, type Edit, type Row } from '../../src/osdk/store.mts';

type ActionContext = EvalContext['store'];
type Json = Record<string, any>;
const record = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);

export function findCarAction(store: Pick<ActionContext, 'model'>, name: string) {
  if (!Object.hasOwn(store.model.actionTypes, name)) {
    throw new StoreError(404, 'NOT_FOUND', 'ActionTypeNotFound', { actionType: name });
  }
  return store.model.actionTypes[name];
}

/** Stage edits atomically against the verified rows addressed by this request. */
export function stageCarScenarioEdits(base: ActionContext, requested: Edit[]) {
  const store = new OntologyStore(base.model);
  const initialRows = new Map<string, Map<string, Row>>();
  const loaded = new Set<string>();
  const normalized = requested.map(edit => {
    const type = base.type(edit.objectType);
    const pk = store.primaryKey(edit.objectType, edit.type === 'addObject' ? edit.row[type.primaryKey] : edit.primaryKey);
    const key = pkKey(pk);
    const locator = `${edit.objectType}\0${key}`;
    if (!loaded.has(locator)) {
      loaded.add(locator);
      const row = base.get(edit.objectType, pk);
      if (row) {
        let rows = initialRows.get(edit.objectType);
        if (!rows) {
          rows = new Map();
          initialRows.set(edit.objectType, rows);
        }
        // Derived values belong to the CAR projection and are recomputed from the edits.
        rows.set(key, Object.fromEntries(Object.entries(row).filter(([name]) => type.properties[name].dataType.type !== 'any')));
      }
    }
    return edit.type === 'addObject'
      ? { ...edit, row: store.normalizeRow(edit.objectType, edit.row) }
      : edit.type === 'modifyObject'
        ? { ...edit, primaryKey: pk, values: store.normalizeRow(edit.objectType, edit.values, { partial: true }) }
        : { ...edit, primaryKey: pk };
  });
  store.replaceAll(Object.fromEntries([...initialRows].map(([type, rows]) => [type, [...rows.values()]])));
  return { changes: store.commit(normalized, { persist: false }), edits: normalized };
}

export function planCarScenarioAction(base: ActionContext, name: string, body: Json, batch: boolean) {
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
  if (options.mode === 'VALIDATE_ONLY' || validation.result === 'INVALID') return { output: { validation }, edits: [], changes: [] };
  const { changes, edits } = stageCarScenarioEdits(base, checked.flatMap(entry => [...actionEdits(action, entry.values)]));
  const output = batch ? {} : { validation };
  const details = editsResponse(changes, options.returnEdits);
  return { output: details ? { ...output, edits: details } : output, edits, changes };
}
