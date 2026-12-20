import { isDeepStrictEqual } from 'node:util';
import { StoreError, type Change, type Edit, type ReadStagedRow } from './store.mts';

function conflict(scenarioRid: string, change: Change, property?: string): StoreError {
  return new StoreError(409, 'CONFLICT', 'OntologyScenarioMergeConflict', {
    scenarioRid, objectType: change.objectType, primaryKey: change.primaryKey,
    ...(property === undefined ? {} : { property }),
  });
}

export function editForScenarioChange({ objectType, primaryKey, before, after }: Change): Edit {
  if (!after) return { type: 'deleteObject', objectType, primaryKey };
  if (!before) return { type: 'addObject', objectType, row: after };
  const values = Object.fromEntries([...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(name => !isDeepStrictEqual(before[name], after[name]))
    .map(name => [name, Object.hasOwn(after, name) ? after[name] : null]));
  return { type: 'modifyObject', objectType, primaryKey, values };
}

/** Compare the Scenario's net edits to the target, including earlier rules in the transaction. */
export function* mergeScenarioChanges(
  scenarioRid: string, changes: Iterable<Change>, read: ReadStagedRow,
): Iterable<Edit> {
  for (const change of changes) {
    const { objectType, primaryKey, before, after } = change;
    if (isDeepStrictEqual(before, after)) continue;
    const target = read(objectType, primaryKey);
    if (isDeepStrictEqual(target, after)) continue;
    const edit = editForScenarioChange(change);
    if (edit.type !== 'modifyObject') {
      if (!isDeepStrictEqual(target, before)) throw conflict(scenarioRid, change);
      yield edit;
      continue;
    }
    if (!target || !before || !after) throw conflict(scenarioRid, change);
    const values = Object.fromEntries(Object.entries(edit.values).filter(([name]) => {
      if (isDeepStrictEqual(target[name], after[name])) return false;
      if (!isDeepStrictEqual(target[name], before[name])) throw conflict(scenarioRid, change, name);
      return true;
    }));
    if (Object.keys(values).length) yield { ...edit, values };
  }
}
