import {
  pairKey, LinkPairs, pairSides, visiblePairs, wirePair, type GraphEdit, type GraphPlan, type PairEdit,
} from './link-pairs.mts';
import { ActionKeys, type ActionClaim } from './action-idempotency.mts';
import { randomUUID } from 'node:crypto';
import type { LinkModel, OntologyModel } from './model.mts';
import { record, scalar } from './object-set-validation.mts';
import { findLink } from './query.mts';
import { OntologyStore, StoreError, pkKey, type Change, type ReadStagedRow, type PrimaryKey, type Row } from './store.mts';

function objectKey(type: string, key: PrimaryKey): string {
  return JSON.stringify([type, key]);
}

function sideKey(side: LinkModel, key: PrimaryKey) {
  return JSON.stringify([side.linkTypeId, side.pairSide, key]);
}

function invalidTransactionEdit(errorName = 'InvalidTransactionEdits'): never {
  throw new StoreError(400, 'INVALID_ARGUMENT', errorName);
}

interface TransactionEditPolicy {
  allowObject(type: string): void;
  allowLink(type: string, name: string): void;
  validateProperties(type: string, properties: Row): void;
}

export interface LinkEdit {
  type: 'addLink' | 'deleteLink';
  linkTypeApiNameAtoB: string;
  linkTypeApiNameBtoA?: string;
  aSideObject: { objectType: string; primaryKey: PrimaryKey };
  bSideObject: { objectType: string; primaryKey: PrimaryKey };
}

class TransactionView extends OntologyStore {
  readonly observe: (type: string, key: PrimaryKey) => void;
  readonly observedSides: Set<string>;

  constructor(model: OntologyModel, observe: (type: string, key: PrimaryKey) => void, observedSides: Set<string>) {
    super(model);
    this.observe = observe;
    this.observedSides = observedSides;
  }

  override linkTargets(link: LinkModel, key: PrimaryKey) {
    this.observedSides.add(sideKey(link, key));
    return super.linkTargets(link, key);
  }

  override get(type: string, key: PrimaryKey) {
    this.observe(type, key);
    return super.get(type, key);
  }

  override all(type: string) {
    const rows = super.all(type);
    const key = this.type(type).primaryKey;
    for (const row of rows) this.observe(type, row[key] as PrimaryKey);
    return rows;
  }
}

/** Current committed rows overlaid by one Action's private edit batch. */
export class StagedOntologyTransaction {
  readonly actionKeys = new ActionKeys();
  readonly id = `ri.ontology.yataverse.transaction.${randomUUID()}`;
  readonly #observed = new Map<string, Row | undefined>();
  readonly #conflicts = new Set<string>();
  readonly #writes = new Map<string, Map<string, Change>>();
  readonly #journal: GraphEdit[] = [];
  readonly #observedSides = new Set<string>();
  readonly #writtenPairs = new Set<string>();
  readonly #changedPairs = new Set<string>();
  readonly #deletedObjects = new Set<string>();
  readonly #changedMembership = new Set<string>();
  readonly #linkEdits: LinkEdit[] = [];
  readonly #unsubscribe: () => void;
  #active = true;
  #failed = false;
  #view?: TransactionView;
  #ownerVersion = -1;
  #stageRevision = 0;

  readonly owner: OntologyStore;
  readonly model: OntologyModel;

  constructor(owner: OntologyStore, model: OntologyModel) {
    this.owner = owner;
    this.model = model;
    this.#unsubscribe = owner.onChange((changes, links) => {
      for (const { objectType, primaryKey, after } of changes) {
        const key = objectKey(objectType, primaryKey);
        if (!this.#observed.has(key)) continue;
        this.#conflicts.add(key);
        if (!after) this.#deletedObjects.add(key);
      }
      for (const edit of links) {
        const { forward, reverse } = pairSides(owner.model, edit.relationRid);
        const a = objectKey(forward.sourceType, edit.sourceKey);
        const b = objectKey(forward.targetType, edit.targetKey);
        const id = pairKey(edit);
        if (this.#writtenPairs.has(id) || this.#observedSides.has(sideKey(forward, edit.sourceKey))
          || this.#observedSides.has(sideKey(reverse, edit.targetKey))) {
          this.#changedPairs.add(id);
        }
        // Only a staged object deletion would remove *all* incident links.
        if (this.#observed.has(a)) this.#changedMembership.add(a);
        if (this.#observed.has(b)) this.#changedMembership.add(b);
      }
    });
  }

  assertActive() {
    if (!this.#active || this.#failed) {
      throw new StoreError(404, 'NOT_FOUND', 'OntologyTransactionNotFound');
    }
  }

  view(): OntologyStore {
    this.assertActive();
    if (this.#view && this.#ownerVersion === this.owner.version) return this.#view;
    const view = new TransactionView(this.model, (type, key) => this.observe(type, key), this.#observedSides);
    const snapshot = Object.fromEntries(Object.values(this.model.objectTypes).map(type => {
      const name = type.apiName;
      const rows = new Map(this.owner.all(name).map(row => [pkKey(row[type.primaryKey]), row]));
      for (const [key, { after }] of this.#writes.get(name) ?? []) {
        if (after) rows.set(key, after);
        else rows.delete(key);
      }
      return [name, [...rows.values()]];
    }));
    const links = new LinkPairs(this.owner.linkPairs());
    links.overlay(this.model, this.#journal);
    view.replaceAll(snapshot, visiblePairs(this.model, snapshot, links.rows()));
    view.version = this.owner.version + this.#stageRevision;
    this.#view = view;
    this.#ownerVersion = this.owner.version;
    return view;
  }

  observe(type: string, key: PrimaryKey) {
    if (!Object.hasOwn(this.model.objectTypes, type)) {
      throw new StoreError(404, 'NOT_FOUND', 'ObjectTypeNotFound', { objectType: type });
    }
    const id = objectKey(type, key);
    if (!this.#observed.has(id)) this.#observed.set(id, this.owner.get(type, key));
  }

  stage(plan: GraphPlan, linkChanges?: PairEdit[]): Change[] {
    const view = this.view();
    const edits: GraphEdit[] = [];
    const transaction = this;
    const changes = view.commit(function* (read) {
      for (const edit of plan((type, key) => {
        transaction.observe(type, key);
        return read(type, key);
      })) {
        if ('relationRid' in edit) {
          const { forward } = pairSides(transaction.model, edit.relationRid);
          transaction.observe(forward.sourceType, edit.sourceKey);
          transaction.observe(forward.targetType, edit.targetKey);
          edits.push(edit);
          yield edit;
          continue;
        }
        const type = view.type(edit.objectType);
        const key = edit.type === 'addObject' ? view.primaryKey(edit.objectType, edit.row[type.primaryKey]) : edit.primaryKey;
        transaction.observe(edit.objectType, key);
        edits.push(edit);
        yield edit;
      }
    }, { persist: false, linkChanges });
    this.#stageRevision = view.version - this.#ownerVersion;
    for (const edit of edits) {
      if ('relationRid' in edit) this.#writtenPairs.add(pairKey(edit));
      this.#journal.push(edit);
    }
    for (const change of changes) {
      let byKey = this.#writes.get(change.objectType);
      if (!byKey) this.#writes.set(change.objectType, byKey = new Map());
      byKey.set(pkKey(change.primaryKey), change);
    }
    return changes;
  }

  postEdits(body: unknown, policy: TransactionEditPolicy) {
    const links: LinkEdit[] = [];
    this.stage(transactionEdits(this, body, policy, links));
    this.#linkEdits.push(...links);
  }

  get linkEdits(): LinkEdit[] {
    return this.#linkEdits.slice();
  }

  #validateCommit() {
    if (this.#failed) throw new StoreError(500, 'INTERNAL', 'StagedActionExecutionFailed');
    this.assertActive();
    for (const [type, changes] of this.#writes) {
      for (const { primaryKey } of changes.values()) {
        const id = objectKey(type, primaryKey);
        if (this.#conflicts.has(id) || this.owner.get(type, primaryKey) !== this.#observed.get(id)) {
          throw new StoreError(409, 'CONFLICT', 'OntologyTransactionConflict', { objectType: type, primaryKey });
        }
      }
    }
    // A pair is one independent write. An unrelated pair or a property edit
    // on a read-only endpoint does not conflict with it.
    for (const edit of this.#journal) {
      if ('relationRid' in edit) {
        const { forward } = pairSides(this.model, edit.relationRid);
        if (this.#changedPairs.has(pairKey(edit))
          || this.#deletedObjects.has(objectKey(forward.sourceType, edit.sourceKey))
          || this.#deletedObjects.has(objectKey(forward.targetType, edit.targetKey))) {
          throw new StoreError(409, 'CONFLICT', 'OntologyTransactionConflict', { linkType: forward.apiName });
        }
      } else if (edit.type === 'deleteObject' && this.#changedMembership.has(objectKey(edit.objectType, edit.primaryKey))) {
        throw new StoreError(409, 'CONFLICT', 'OntologyTransactionConflict', { objectType: edit.objectType, primaryKey: edit.primaryKey });
      }
    }
  }

  preview() {
    this.#validateCommit();
    const length = this.#journal.length, version = this.owner.version;
    const changes = this.owner.commit(this.#journal, { validateOnly: true });
    return { changes, verify: () => {
      if (length !== this.#journal.length || version !== this.owner.version) {
        throw new StoreError(409, 'CONFLICT', 'OntologyTransactionConflict');
      }
    } };
  }

  commit(operationId?: string, claim?: ActionClaim, actor?: import('./edit-history.mts').ActionIdentity, beforePersist?: () => void): Change[] {
    this.#validateCommit();
    this.close();
    if (!this.#journal.length && !operationId && !claim) return [];
    const linkChanges: PairEdit[] = [];
    const changes = this.owner.commit(this.#journal, { operationId, linkChanges, claim, actor, beforePersist });
    for (const change of linkChanges) {
      if (this.model.links.some(link => link.linkTypeId === change.relationRid)) {
        this.#linkEdits.push(wirePair(this.model, change));
      }
    }
    return changes;
  }

  fail() {
    this.#failed = true;
  }

  close() {
    this.#active = false;
    this.#unsubscribe();
  }
}

function transactionEdits(
  transaction: StagedOntologyTransaction, body: unknown,
  { allowObject, allowLink, validateProperties }: TransactionEditPolicy, links: LinkEdit[],
): GraphPlan {
  if (!record(body) || Object.keys(body).length !== 1 || !Array.isArray(body.edits)) invalidTransactionEdit();
  const store = transaction.view();
  return function* (read) {
    for (const raw of body.edits) {
      if (!record(raw) || typeof raw.objectType !== 'string') invalidTransactionEdit();
      const type = store.type(raw.objectType);
      const objectType = type.apiName;
      if (raw.type === 'addObject' || raw.type === 'modifyObject') {
        allowObject(objectType);
        if (!record(raw.properties)) invalidTransactionEdit();
        for (const name of Object.keys(raw.properties)) {
          if (!Object.hasOwn(type.properties, name)) {
            throw new StoreError(400, 'INVALID_ARGUMENT', 'PropertyNotFound', { objectType, property: name });
          }
        }
        validateProperties(objectType, raw.properties);
        if (raw.type === 'addObject') {
          yield { type: 'addObject', objectType, row: raw.properties };
        } else {
          yield { type: 'modifyObject', objectType, primaryKey: store.primaryKey(objectType, raw.primaryKey), values: raw.properties };
        }
      } else if (raw.type === 'deleteObject') {
        allowObject(objectType);
        yield { type: 'deleteObject', objectType, primaryKey: store.primaryKey(objectType, raw.primaryKey) };
      } else if (raw.type === 'addLink' || raw.type === 'removeLink') {
        if (typeof raw.linkType !== 'string' || !scalar(raw.primaryKey) || !scalar(raw.linkedObjectPrimaryKey)) invalidTransactionEdit();
        const link = findLink(transaction.model, objectType, raw.linkType);
        allowLink(objectType, link.apiName);
        const sourceKey = store.primaryKey(objectType, raw.primaryKey);
        const linkedKey = store.primaryKey(link.targetType, raw.linkedObjectPrimaryKey);
        yield* planDirectedLink(store, read, link, sourceKey, linkedKey, raw.type === 'addLink', links);
      } else invalidTransactionEdit();
    }
  };
}


/** Read staged rows so repeated link edits in a batch see earlier assignments. */
export function* planDirectedLink(store: OntologyStore, read: ReadStagedRow, link: LinkModel,
  sourceKey: PrimaryKey, linkedKey: PrimaryKey, adding: boolean, links: LinkEdit[]): Iterable<GraphEdit> {
  const objectType = link.sourceType;
  if (!read(objectType, sourceKey) || !read(link.targetType, linkedKey)) {
    throw new StoreError(404, 'NOT_FOUND', 'LinkedObjectNotFound', { objectType, linkType: link.apiName });
  }
  if (link.pairSide) {
    const forward = link.pairSide === 'A';
    yield {
      type: adding ? 'addLink' : 'deleteLink', relationRid: link.linkTypeId,
      sourceKey: forward ? sourceKey : linkedKey, targetKey: forward ? linkedKey : sourceKey,
    };
    return;
  }
  const linkedType = link.cardinality === 'ONE' ? objectType : link.targetType;
  const foreignKey = link.cardinality === 'ONE' ? sourceKey : linkedKey;
  const foreignValue = link.cardinality === 'ONE' ? linkedKey : sourceKey;
  if (!link.foreignKeyProperty || link.foreignKeyProperty === store.type(linkedType).primaryKey) {
    invalidTransactionEdit('UnsupportedTransactionLink');
  }
  const previous = read(linkedType, foreignKey)?.[link.foreignKeyProperty] as PrimaryKey | undefined;
  if (adding ? previous === foreignValue : previous !== foreignValue) return;
  yield { type: 'modifyObject', objectType: linkedType, primaryKey: foreignKey,
    values: { [link.foreignKeyProperty]: adding ? foreignValue : null } };
  if (previous !== undefined) {
    const from = link.cardinality === 'ONE' ? sourceKey : previous;
    const to = link.cardinality === 'ONE' ? previous : linkedKey;
    links.push(linkEdit(store.model, link, 'deleteLink', from, to));
  }
  if (adding) links.push(linkEdit(store.model, link, 'addLink', sourceKey, linkedKey));
}

function linkEdit(model: OntologyModel, link: LinkModel, type: LinkEdit['type'], from: PrimaryKey, to: PrimaryKey): LinkEdit {
  const inverse = model.links.find(other => other !== link && other.linkTypeId === link.linkTypeId
    && other.sourceType === link.targetType && other.targetType === link.sourceType);
  const reversed = link.cardinality === 'ONE' && inverse;
  const aSideObject = { objectType: link.sourceType, primaryKey: from };
  const bSideObject = { objectType: link.targetType, primaryKey: to };
  return {
    type,
    linkTypeApiNameAtoB: reversed ? inverse.apiName : link.apiName,
    linkTypeApiNameBtoA: reversed ? link.apiName : inverse?.apiName,
    aSideObject: reversed ? bSideObject : aSideObject,
    bSideObject: reversed ? aSideObject : bSideObject,
  };
}
