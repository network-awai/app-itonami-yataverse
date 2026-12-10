import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { OntologyModel } from './model.mts';
import { OntologyStore, StoreError, pkKey, type Change, type Edit, type PrimaryKey, type Row } from './store.mts';

type Rows = Record<string, Row[]>;
type ReadBase = (owner: OntologyStore, branch: string | undefined) => Rows;
type Scenario = {
  rid: string;
  owner: OntologyStore;
  store: OntologyStore;
  branch?: string;
  expiresAt: number;
  base: Rows;
};

const DEFAULT_LIFETIME_MS = 31 * 24 * 60 * 60 * 1000;
const MAX_OPEN_SCENARIOS = 64;
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function scenarioNotFound(rid: string): StoreError {
  return new StoreError(404, 'NOT_FOUND', 'OntologyScenarioNotFound', { scenarioRid: rid });
}

export function scenarioQueryParameters(search: URLSearchParams, paginated = false): void {
  const allowed = paginated ? ['preview', 'pageSize', 'pageToken'] : ['preview'];
  for (const [key, value] of search) {
    if (!allowed.includes(key) || search.getAll(key).length !== 1 || (key === 'preview' && value !== 'true')) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedParameter', { parameter: key });
    }
  }
}

function primaryKeyIndex(rows: Row[], property: string): Map<string, Row> {
  return new Map(rows.map(row => [pkKey(row[property]), row]));
}

function mergeChangedProperties(before: Row, after: Row, latest: Row): Row {
  const merged = { ...latest };
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (isDeepStrictEqual(before[key], after[key])) continue;
    if (Object.hasOwn(after, key)) merged[key] = after[key];
    else delete merged[key];
  }
  return merged;
}

function changesFrom(baseline: Rows, store: OntologyStore, objectType?: string): Change[] {
  const names = objectType ? [objectType] : Object.keys(store.model.objectTypes);
  return names.flatMap(name => {
    const { primaryKey } = store.type(name);
    const before = primaryKeyIndex(baseline[name], primaryKey);
    const after = primaryKeyIndex(store.all(name), primaryKey);
    const changes: Change[] = [];
    for (const id of new Set([...before.keys(), ...after.keys()])) {
      const old = before.get(id);
      const next = after.get(id);
      if (!isDeepStrictEqual(old, next)) {
        changes.push({ objectType: name, primaryKey: (next ?? old)![primaryKey] as PrimaryKey, before: old, after: next });
      }
    }
    return changes;
  });
}

export function scenarioChanges(scenario: Scenario, objectType?: string): Change[] {
  return changesFrom(scenario.base, scenario.store, objectType);
}

function editForChange({ objectType, primaryKey, before, after }: Change): Edit {
  if (!after) return { type: 'deleteObject', objectType, primaryKey };
  if (!before) return { type: 'addObject', objectType, row: after };
  const values = Object.fromEntries([...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(key => !isDeepStrictEqual(before[key], after[key]))
    .map(key => [key, Object.hasOwn(after, key) ? after[key] : null]));
  return { type: 'modifyObject', objectType, primaryKey, values };
}

export class OntologyScenarios {
  #entries = new Map<string, Scenario>();

  create(owner: OntologyStore, model: OntologyModel, body: Record<string, unknown>, readBase: ReadBase): Scenario {
    const now = Date.now();
    for (const [rid, entry] of this.#entries) if (entry.expiresAt <= now) this.#entries.delete(rid);
    if (this.#entries.size >= MAX_OPEN_SCENARIOS) {
      throw new StoreError(429, 'RESOURCE_EXHAUSTED', 'TooManyOntologyScenarios');
    }
    const { base, expireAfter } = body;
    let branch: string | undefined;
    if (base !== undefined) {
      const spec = base as Record<string, unknown> | null;
      if (spec?.type !== 'branch' || typeof spec.branch !== 'string' || !spec.branch) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidOntologyScenarioBase');
      }
      branch = spec.branch;
    }
    const expiresAt = expireAfter === undefined ? now + DEFAULT_LIFETIME_MS
      : typeof expireAfter === 'string' && timestamp.test(expireAfter) ? Date.parse(expireAfter) : Number.NaN;
    if (!Number.isFinite(expiresAt) || expiresAt <= now || expiresAt > now + DEFAULT_LIFETIME_MS) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidOntologyScenarioExpiration');
    }
    const store = new OntologyStore(model);
    store.replaceAll(readBase(owner, branch));
    const rid = `ri.actions..scenario.${randomUUID()}`;
    const scenario = { rid, owner, store, branch, expiresAt, base: store.snapshotData() };
    this.#entries.set(rid, scenario);
    return scenario;
  }

  get(rid: string, owner?: OntologyStore): Scenario {
    const entry = this.#entries.get(rid);
    if (!entry) throw scenarioNotFound(rid);
    if (entry.expiresAt <= Date.now()) {
      this.#entries.delete(rid);
      throw scenarioNotFound(rid);
    }
    if (owner && entry.owner !== owner) throw scenarioNotFound(rid);
    return entry;
  }

  rebase(scenario: Scenario, readBase: ReadBase): void {
    const candidate = new OntologyStore(scenario.store.model);
    candidate.replaceAll(readBase(scenario.owner, scenario.branch));
    const rebased = candidate.snapshotData();
    const indexes = Object.fromEntries(Object.entries(rebased).map(([name, rows]) =>
      [name, primaryKeyIndex(rows, candidate.type(name).primaryKey)]));
    for (const change of scenarioChanges(scenario)) {
      const index = indexes[change.objectType];
      const id = pkKey(change.primaryKey);
      const latest = index.get(id);
      if (!change.after) index.delete(id);
      else index.set(id, change.before && latest ? mergeChangedProperties(change.before, change.after, latest) : change.after);
    }
    // Validate the complete overlay before changing the live scenario view.
    const next = new OntologyStore(scenario.store.model);
    next.replaceAll(Object.fromEntries(Object.entries(indexes).map(([name, index]) => [name, [...index.values()]])));
    const edits = changesFrom(scenario.store.snapshotData(), next).map(editForChange);
    scenario.store.commit(edits);
    scenario.base = rebased;
  }

  conflicts(scenario: Scenario, objectType: string, readBase: ReadBase): Change[] {
    const { primaryKey } = scenario.store.type(objectType);
    const latest = primaryKeyIndex(readBase(scenario.owner, scenario.branch)[objectType], primaryKey);
    return scenarioChanges(scenario, objectType)
      .filter(change => !isDeepStrictEqual(change.before, latest.get(pkKey(change.primaryKey))));
  }
}
