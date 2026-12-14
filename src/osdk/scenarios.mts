import type { ActionIdentity, HistoryBlock } from './edit-history.mts';
import type { ActionClaim } from './action-idempotency.mts';
import { LinkPairs, visiblePairs, type GraphEdit, type GraphPlan, type LinkPair, type PairEdit } from './link-pairs.mts';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { OntologyModel } from './model.mts';
import { ScenarioFiles } from './scenario-files.mts';
import { parseScenarioCreate, SCENARIO_RID_PREFIX, scenarioNotFound } from './scenario-wire.mts';
import { editForScenarioChange, mergeScenarioChanges } from './scenario-merge.mts';
import { OntologyStore, StoreError, pkKey, type Change, type Edit, type PrimaryKey, type ReadStagedRow, type Row, type Rows } from './store.mts';

type ReadBase = (owner: OntologyStore, branch: string | undefined) => Rows;
type Scenario = {
  rid: string;
  owner: OntologyStore;
  store: OntologyStore;
  branch?: string;
  expiresAt: number;
  schema: string;
  baseSeq?: number;
  revision: string;
  baseLinks: LinkPair[];
  base: Rows;
};

const MAX_OPEN_SCENARIOS = 64;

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

/** Apply only properties edited in the source. A conflicting target aborts the whole transaction. */
export function* scenarioMergeEdits(scenario: Scenario, objectTypes: string[], read: ReadStagedRow): Iterable<Edit> {
  for (const objectType of new Set(objectTypes)) {
    yield* mergeScenarioChanges(scenario.rid, scenarioChanges(scenario, objectType), read);
  }
}

export function scenarioLinkChanges(scenario: Scenario): PairEdit[] {
  return new LinkPairs(scenario.baseLinks).changesTo(new LinkPairs(scenario.store.linkPairs()));
}

function schemaDigest(model: OntologyModel): string {
  const schema = Object.keys(model.objectTypes).sort().map(name => {
    const type = model.objectTypes[name];
    const properties = Object.keys(type.properties).sort().map(key => [key, type.properties[key].dataType]);
    return [name, type.primaryKey, properties];
  });
  const pairs = model.links.filter(link => link.pairSide);
  return createHash('sha256').update(JSON.stringify(pairs.length ? [schema, pairs] : schema)).digest('hex');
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
      store.replaceAll(saved.base, saved.baseLinks);
      const baseLinks = store.linkPairs();
      const base = store.snapshotData();
      store.replaceAll(saved.objects, saved.links);
      store.actionKeys.restore(saved.actionKeys);
      store.restoreHistory(saved.editHistory);
      const { rid, branch, expiresAt, schema } = saved;
      this.#entries.set(rid, { rid, owner, store, branch, expiresAt, schema, base, baseLinks, baseSeq: saved.baseSeq, revision: saved.revision ?? randomUUID() });
    }
    return [...this.#entries.values()];
  }

  close(): void {
    this.#files?.close();
    this.#files = undefined;
  }

  #write(scenario: Scenario, base: Rows, objects: Rows, revision: string, baseSeq: number | undefined,
    baseLinks: LinkPair[], links: LinkPair[], claim?: ActionClaim, history = scenario.store.editHistory): void {
    this.#files?.write({
      version: 1, rid: scenario.rid, ontologyId: scenario.owner.model.id, ontologyRid: scenario.owner.model.rid,
      actionKeys: scenario.store.actionKeys.snapshot(claim),
      ...(history.length ? { editHistory: [...history] } : {}),
      schema: scenario.schema, branch: scenario.branch, expiresAt: scenario.expiresAt, base, objects, baseSeq, revision,
      ...(baseLinks.length || links.length ? { baseLinks, links } : {}),
    });
  }

  commit(scenario: Scenario, edits: GraphEdit[] | GraphPlan, linkChanges?: PairEdit[], claim?: ActionClaim, actor?: ActionIdentity, beforePersist?: () => void): Change[] {
    const revision = randomUUID();
    const writeSnapshot = this.#files && ((objects: Rows, links: LinkPair[], history: HistoryBlock[]) =>
      this.#write(scenario, scenario.base, objects, revision, scenario.baseSeq, scenario.baseLinks, links, claim, history));
    const changes = scenario.store.commit(edits, { writeSnapshot, linkChanges, claim, actor, beforePersist });
    scenario.revision = revision;
    return changes;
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
    const { branch, expiresAt } = parseScenarioCreate(body, now);
    const store = new OntologyStore(model);
    const rows = readBase(owner, branch);
    const baseLinks = visiblePairs(model, rows, owner.linkPairs());
    store.replaceAll(rows, baseLinks);
    const rid = SCENARIO_RID_PREFIX + randomUUID();
    const scenario = { rid, owner, store, branch, expiresAt, schema: schemaDigest(model), base: store.snapshotData(),
      baseLinks, baseSeq: owner.seq, revision: randomUUID() };
    this.#write(scenario, scenario.base, scenario.base, scenario.revision, scenario.baseSeq, baseLinks, baseLinks);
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

  activeStores(): OntologyStore[] {
    const now = Date.now();
    return [...this.#entries.values()].filter(entry => entry.expiresAt > now).map(entry => entry.store);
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
    const baseLinks = visiblePairs(next.model, rebased, scenario.owner.linkPairs());
    const rows = Object.fromEntries(Object.entries(indexes).map(([name, index]) => [name, [...index.values()]]));
    next.replaceAll(rows, visiblePairs(next.model, rows, baseLinks));
    next.commit(scenarioLinkChanges(scenario), { persist: false });
    const edits: GraphEdit[] = changesFrom(scenario.store.snapshotData(), next).map(editForScenarioChange);
    edits.push(...new LinkPairs(scenario.store.linkPairs()).changesTo(new LinkPairs(next.linkPairs())));
    const revision = randomUUID();
    const baseSeq = scenario.owner.seq;
    const writeSnapshot = this.#files && ((objects: Rows, links: LinkPair[]) =>
      this.#write(scenario, rebased, objects, revision, baseSeq, baseLinks, links));
    scenario.store.commit(edits, { writeSnapshot });
    scenario.base = rebased;
    scenario.baseLinks = baseLinks;
    scenario.baseSeq = baseSeq;
    scenario.revision = revision;
  }

  conflicts(scenario: Scenario, objectType: string, candidates: Change[], readBase: ReadBase): Change[] {
    const { primaryKey } = scenario.store.type(objectType);
    const branch = scenario.branch && primaryKeyIndex(readBase(scenario.owner, scenario.branch)[objectType], primaryKey);
    return candidates.filter(change => {
      if (scenario.baseSeq !== undefined && scenario.owner.editedSince(objectType, change.primaryKey, scenario.baseSeq)) return true;
      const current = branch ? branch.get(pkKey(change.primaryKey)) : scenario.owner.get(objectType, change.primaryKey);
      return !isDeepStrictEqual(change.before, current);
    });
  }
}
