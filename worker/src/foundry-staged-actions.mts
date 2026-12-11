import { relationDirections } from '../../src/osdk/actions.mts';
import type { EvalContext } from '../../src/osdk/query.mts';
import { findLink } from '../../src/osdk/query.mts';
import { record } from '../../src/osdk/object-set-validation.mts';
import { StoreError, type Change, type Edit, type PrimaryKey } from '../../src/osdk/store.mts';
import { linkEditKey, mergeCarLinkEdits, objectEditKey, type CarLinkEdit } from './foundry-car-link-edits.mts';
import type { MainRevision } from './foundry-main-writeback.mts';
import { stageCarScenarioEdits } from './foundry-scenario-actions.mts';

export interface WorkerStagedActionContext {
  baseUrl: string;
  ontologyRid: string;
  transactionId: string;
  token: string;
  fetch: typeof fetch;
}

export interface WorkerStagedAction {
  ontology: string;
  actionType: string;
  editObjectTypes?: readonly string[];
  editLinks?: readonly { objectType: string; linkType: string }[];
  invokeActions?: readonly string[];
  /** Wait for the function and all its SDK edits before returning. */
  execute(context: WorkerStagedActionContext, parameters: Record<string, unknown>): unknown | Promise<unknown>;
}

type Planned = Edit | CarLinkEdit;
const MAX_EDITS = 1000;
export const transactionNotFound = () => new StoreError(404, 'NOT_FOUND', 'OntologyTransactionNotFound');
const invalid = () => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidTransactionEdits');

export function transactionEdits(context: EvalContext, binding: WorkerStagedAction, body: unknown): Planned[] {
  if (!record(body) || Object.keys(body).length !== 1 || !Array.isArray(body.edits)) throw invalid();
  const { store } = context;
  return body.edits.map(raw => {
    if (!record(raw) || typeof raw.objectType !== 'string') throw invalid();
    const objectType = store.type(raw.objectType).apiName;
    if (raw.type === 'addLink' || raw.type === 'removeLink') {
      if (typeof raw.linkType !== 'string') throw invalid();
      const link = findLink(store.model, objectType, raw.linkType);
      if (!binding.editLinks?.some(entry => entry.objectType === objectType && entry.linkType === link.apiName)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'TransactionEditNotPermitted', { objectType, linkType: link.apiName });
      }
      const from = store.primaryKey(objectType, raw.primaryKey);
      const to = store.primaryKey(link.targetType, raw.linkedObjectPrimaryKey);
      const { forward } = relationDirections(store.model, link.linkTypeId);
      return {
        type: raw.type === 'addLink' ? 'addLink' : 'deleteLink', relationRid: link.linkTypeId,
        sourceKey: link === forward ? from : to, targetKey: link === forward ? to : from,
      };
    }
    if (!binding.editObjectTypes?.includes(objectType)) {
      throw new StoreError(403, 'PERMISSION_DENIED', 'TransactionEditNotPermitted', { objectType });
    }
    if (raw.type === 'deleteObject') return { type: 'deleteObject', objectType, primaryKey: store.primaryKey(objectType, raw.primaryKey) };
    if ((raw.type !== 'addObject' && raw.type !== 'modifyObject') || !record(raw.properties)) throw invalid();
    const { properties } = store.type(objectType);
    for (const property of Object.keys(raw.properties)) {
      if (property === 'connectorId' || !Object.hasOwn(properties, property) || properties[property].dataType.type === 'any') {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'PropertyNotFound', { objectType, property });
      }
    }
    if (raw.type === 'addObject') return { type: 'addObject', objectType, row: raw.properties };
    return { type: 'modifyObject', objectType, primaryKey: store.primaryKey(objectType, raw.primaryKey), values: raw.properties };
  });
}

function revisions(saved: MainRevision) {
  return {
    objects: new Map(saved.edits.map(edit => [objectEditKey(edit.objectType, edit.primaryKey), edit.lastRevision])),
    links: new Map(saved.linkEdits?.map(edit => [linkEditKey(edit), edit.lastRevision])),
  };
}

/** Private to one Worker invocation. The shared main revision is updated by one CAS. */
export class WorkerStagedTransaction {
  readonly id = `ri.ontology.yataverse.transaction.${crypto.randomUUID()}`;
  readonly #observed = new Map<string, string | undefined>();
  readonly #observedLinks = new Map<string, string | undefined>();
  readonly #rows = new Map<string, Change>();
  readonly #edits: Edit[] = [];
  #linkEdits: CarLinkEdit[] = [];
  #pending = Promise.resolve();
  #active = true;
  #failed = false;
  revision = 0;

  assertActive() {
    if (!this.#active || this.#failed) throw transactionNotFound();
  }

  fail() {
    this.#failed = true;
  }

  close() {
    this.#active = false;
  }

  observeObjects(saved: MainRevision) {
    const current = revisions(saved).objects;
    return (type: string, pk: PrimaryKey) => {
      const key = objectEditKey(type, pk);
      if (!this.#observed.has(key)) this.#observed.set(key, current.get(key));
    };
  }

  observe(context: EvalContext, saved: MainRevision): EvalContext {
    const capture = this.observeObjects(saved);
    const links = revisions(saved).links;
    const { store, followLink } = context;
    return {
      ...context,
      store: {
        ...store,
        get: (type, pk) => {
          capture(type, pk);
          return store.get(type, pk);
        },
        all: type => {
          const rows = store.all(type);
          const pk = store.type(type).primaryKey;
          for (const row of rows) capture(type, row[pk] as PrimaryKey);
          return rows;
        },
      },
      followLink: followLink && ((link, source) => {
        const targets = followLink(link, source);
        capture(link.sourceType, source[link.sourceKey] as PrimaryKey);
        for (const target of targets) {
          capture(link.targetType, target[link.targetKey] as PrimaryKey);
          const { forward } = relationDirections(store.model, link.linkTypeId);
          const from = source[link.sourceKey] as PrimaryKey;
          const to = target[link.targetKey] as PrimaryKey;
          const key = linkEditKey({ type: 'addLink', relationRid: link.linkTypeId,
            sourceKey: link === forward ? from : to, targetKey: link === forward ? to : from });
          if (!this.#observedLinks.has(key)) this.#observedLinks.set(key, links.get(key));
        }
        return targets;
      }),
    };
  }

  overlay(committed: EvalContext['store']) {
    const edits: Edit[] = [];
    for (const { objectType, primaryKey, after } of this.#rows.values()) {
      const current = committed.get(objectType, primaryKey);
      if (!after && current) {
        edits.push({ type: 'deleteObject', objectType, primaryKey });
      } else if (after && !current) {
        edits.push({ type: 'addObject', objectType, row: after });
      } else if (after && current) {
        const type = committed.type(objectType);
        // Preserve fact provenance and recompute derived values in the private view.
        const cleared = Object.fromEntries(Object.keys(current)
          .filter(name => !Object.hasOwn(after, name) && type.properties[name].dataType.type !== 'any')
          .map(name => [name, null]));
        edits.push({ type: 'modifyObject', objectType, primaryKey, values: { ...cleared, ...after } });
      }
    }
    return { edits, linkEdits: this.#linkEdits };
  }

  stage(
    load: () => Promise<{ context: EvalContext; saved: MainRevision }>,
    plan: (view: EvalContext) => Planned[] | Promise<Planned[]>,
    validate: (view: EvalContext, changes: Change[]) => Promise<void>,
    isActive: () => boolean,
  ) {
    const staged = this.#pending.then(async () => {
      this.assertActive();
      if (!isActive()) throw transactionNotFound();
      const { context, saved } = await load();
      const requested = await plan(context);
      if (this.#edits.length + this.#linkEdits.length + requested.length > MAX_EDITS) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'OntologyWritebackEditLimitExceeded');
      }
      const result = stageCarScenarioEdits(context.store, requested, context, true);
      await validate(context, result.changes);
      this.assertActive();
      if (!isActive()) throw transactionNotFound();
      const links = revisions(saved).links;
      for (const edit of result.linkEdits) {
        const key = linkEditKey(edit);
        if (!this.#observedLinks.has(key)) this.#observedLinks.set(key, links.get(key));
      }
      this.#edits.push(...result.edits);
      this.#linkEdits = mergeCarLinkEdits(this.#linkEdits, result.linkEdits);
      for (const change of result.changes) this.#rows.set(objectEditKey(change.objectType, change.primaryKey), change);
      if (result.edits.length || result.linkEdits.length) this.revision += 1;
      return result;
    });
    // A rejected batch leaves earlier successful batches intact.
    this.#pending = staged.then(() => {}, () => {});
    return staged;
  }

  get hasEdits() {
    return this.#edits.length > 0 || this.#linkEdits.length > 0;
  }

  prepareCommit(context: EvalContext, saved: MainRevision) {
    this.assertActive();
    const current = revisions(saved);
    for (const [key, { objectType, primaryKey }] of this.#rows) {
      if (current.objects.get(key) !== this.#observed.get(key)) {
        throw new StoreError(409, 'CONFLICT', 'OntologyTransactionConflict', { objectType, primaryKey });
      }
    }
    for (const edit of this.#linkEdits) {
      const key = linkEditKey(edit);
      const { forward } = relationDirections(context.store.model, edit.relationRid);
      for (const [type, pk] of [[forward.sourceType, edit.sourceKey], [forward.targetType, edit.targetKey]] as const) {
        const object = objectEditKey(type, pk);
        if (this.#observed.has(object) && current.objects.get(object) !== this.#observed.get(object)) {
          throw new StoreError(409, 'CONFLICT', 'OntologyTransactionConflict', { objectType: type, primaryKey: pk });
        }
      }
      if (current.links.get(key) !== this.#observedLinks.get(key)) {
        throw new StoreError(409, 'CONFLICT', 'OntologyTransactionConflict', { linkType: forward.apiName });
      }
    }
    return stageCarScenarioEdits(context.store, [...this.#edits, ...this.#linkEdits], context);
  }
}
