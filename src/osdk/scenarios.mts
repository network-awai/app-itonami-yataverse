import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { OntologyModel } from './model.mts';
import { ScenarioFiles } from './scenario-files.mts';
import { OntologyStore, StoreError, pkKey, type Change, type Edit, type EditPlanner, type PrimaryKey, type ReadStagedRow, type Row, type Rows } from './store.mts';

type ReadBase = (owner: OntologyStore, branch: string | undefined) => Rows;
type Scenario = {
  rid: string;
  owner: OntologyStore;
  store: OntologyStore;
  branch?: string;
  expiresAt: number;
  schema: string;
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

function mergeConflict(scenario: Scenario, change: Change, property?: string): StoreError {
  return new StoreError(409, 'CONFLICT', 'OntologyScenarioMergeConflict', {
    scenarioRid: scenario.rid, objectType: change.objectType, primaryKey: change.primaryKey,
    ...(property === undefined ? {} : { property }),
  });
}

/** Apply only properties edited in the source. A conflicting target aborts the whole transaction. */
export function* scenarioMergeEdits(scenario: Scenario, objectTypes: string[], read: ReadStagedRow): Iterable<Edit> {
  for (const objectType of new Set(objectTypes)) {
    for (const change of scenarioChanges(scenario, objectType)) {
      const target = read(objectType, change.primaryKey);
      if (isDeepStrictEqual(target, change.after)) continue;
      const edit = editForChange(change);
      if (edit.type !== 'modifyObject') {
        if (!isDeepStrictEqual(target, change.before)) throw mergeConflict(scenario, change);
        yield edit;
        continue;
      }
      if (!target) throw mergeConflict(scenario, change);
      const values = Object.fromEntries(Object.entries(edit.values).filter(([name]) => {
        if (isDeepStrictEqual(target[name], change.after![name])) return false;
        if (!isDeepStrictEqual(target[name], change.before![name])) throw mergeConflict(scenario, change, name);
        return true;
      }));
      if (Object.keys(values).length) yield { ...edit, values };
    }
  }
}

function schemaDigest(model: OntologyModel): string {
  const schema = Object.keys(model.objectTypes).sort().map(name => {
    const type = model.objectTypes[name];
    const properties = Object.keys(type.properties).sort().map(key => [key, type.properties[key].dataType]);
    return [name, type.primaryKey, properties];
  });
  return createHash('sha256').update(JSON.stringify(schema)).digest('hex');
}

export class OntologyScenarios {
  #entries = new Map<string, Scenario>();
  #files?: ScenarioFiles;

  constructor(dataDir?: string, profile: 'full' | 'resident' = 'full') {
    if (dataDir) this.#files = new ScenarioFiles(dataDir, profile);
  }

  restore(owners: Map<string, OntologyStore>, modelFor: (store: OntologyStore) => OntologyModel): Scenario[] {
    if (!this.#files) return [];
    for (const saved of this.#files.read()) {
      const owner = owners.get(saved.ontologyId);
      if (!owner || owner.model.rid !== saved.ontologyRid) continue;
      const model = modelFor(owner);
      if (schemaDigest(model) !== saved.schema) continue;
      const store = new OntologyStore(model);
      store.replaceAll(saved.base);
      const base = store.snapshotData();
      store.replaceAll(saved.objects);
      const { rid, branch, expiresAt, schema } = saved;
      this.#entries.set(rid, { rid, owner, store, branch, expiresAt, schema, base });
    }
    return [...this.#entries.values()];
  }

  close(): void {
    this.#files?.close();
    this.#files = undefined;
  }

  #write(scenario: Scenario, base: Rows, objects: Rows): void {
    this.#files?.write({
      version: 1, rid: scenario.rid, ontologyId: scenario.owner.model.id, ontologyRid: scenario.owner.model.rid,
      schema: scenario.schema, branch: scenario.branch, expiresAt: scenario.expiresAt, base, objects,
    });
  }

  commit(scenario: Scenario, edits: Edit[] | EditPlanner): Change[] {
    const writeSnapshot = this.#files && ((objects: Rows) => this.#write(scenario, scenario.base, objects));
    return scenario.store.commit(edits, { writeSnapshot });
  }

  create(owner: OntologyStore, model: OntologyModel, body: Record<string, unknown>, readBase: ReadBase): Scenario {
    const now = Date.now();
    for (const [rid, entry] of this.#entries) {
      if (entry.expiresAt > now) continue;
      this.#files?.delete(rid);
      this.#entries.delete(rid);
    }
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
    const scenario = { rid, owner, store, branch, expiresAt, schema: schemaDigest(model), base: store.snapshotData() };
    this.#write(scenario, scenario.base, scenario.base);
    this.#entries.set(rid, scenario);
    return scenario;
  }

  get(rid: string, owner?: OntologyStore): Scenario {
    const entry = this.#entries.get(rid);
    if (!entry) throw scenarioNotFound(rid);
    if (entry.expiresAt <= Date.now()) throw scenarioNotFound(rid);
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
    if (this.#files) {
      scenario.store.commit(edits, { writeSnapshot: (objects) => {
        this.#write(scenario, rebased, objects);
        scenario.base = rebased;
      } });
    } else {
      scenario.store.commit(edits);
      scenario.base = rebased;
    }
  }

  conflicts(scenario: Scenario, objectType: string, readBase: ReadBase): Change[] {
    const { primaryKey } = scenario.store.type(objectType);
    const latest = primaryKeyIndex(readBase(scenario.owner, scenario.branch)[objectType], primaryKey);
    return scenarioChanges(scenario, objectType)
      .filter(change => !isDeepStrictEqual(change.before, latest.get(pkKey(change.primaryKey))));
  }
}
