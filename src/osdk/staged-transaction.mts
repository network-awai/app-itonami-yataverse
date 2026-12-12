import { visiblePairs } from './link-pairs.mts';
import { randomUUID } from 'node:crypto';
import type { LinkModel, OntologyModel } from './model.mts';
import { record, scalar } from './object-set-validation.mts';
import { findLink } from './query.mts';
import { OntologyStore, StoreError, pkKey, type Change, type Edit, type EditPlanner, type PrimaryKey, type Row } from './store.mts';

function objectKey(type: string, key: PrimaryKey): string {
  return JSON.stringify([type, key]);
}

function invalidTransactionEdit(errorName = 'InvalidTransactionEdits'): never {
  throw new StoreError(400, 'INVALID_ARGUMENT', errorName);
}

interface TransactionEditPolicy {
  allowObject(type: string): void;
  allowLink(type: string, name: string): void;
  validateProperties(type: string, properties: Row): void;
}

interface LinkEdit {
  type: 'addLink' | 'deleteLink';
  linkTypeApiNameAtoB: string;
  linkTypeApiNameBtoA?: string;
  aSideObject: { objectType: string; primaryKey: PrimaryKey };
  bSideObject: { objectType: string; primaryKey: PrimaryKey };
}

class TransactionView extends OntologyStore {
  readonly observe: (type: string, key: PrimaryKey) => void;

  constructor(model: OntologyModel, observe: (type: string, key: PrimaryKey) => void) {
    super(model);
    this.observe = observe;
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
  readonly id = `ri.ontology.yataverse.transaction.${randomUUID()}`;
  readonly #observed = new Map<string, Row | undefined>();
  readonly #conflicts = new Set<string>();
  readonly #writes = new Map<string, Map<string, Change>>();
  readonly #journal: Edit[] = [];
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
    this.#unsubscribe = owner.onChange(changes => {
      for (const { objectType, primaryKey } of changes) {
        const key = objectKey(objectType, primaryKey);
        if (this.#observed.has(key)) this.#conflicts.add(key);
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
    const view = new TransactionView(this.model, (type, key) => this.observe(type, key));
    const snapshot = Object.fromEntries(Object.values(this.model.objectTypes).map(type => {
      const name = type.apiName;
      const rows = new Map(this.owner.all(name).map(row => [pkKey(row[type.primaryKey]), row]));
      for (const [key, { after }] of this.#writes.get(name) ?? []) {
        if (after) rows.set(key, after);
        else rows.delete(key);
      }
      return [name, [...rows.values()]];
    }));
    view.replaceAll(snapshot, visiblePairs(this.model, snapshot, this.owner.linkPairs()));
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

  stage(plan: EditPlanner): Change[] {
    const view = this.view();
    const edits: Edit[] = [];
    const transaction = this;
    const changes = view.commit(function* (read) {
      for (const edit of plan((type, key) => {
        transaction.observe(type, key);
        return read(type, key);
      })) {
        const type = view.type(edit.objectType);
        const key = edit.type === 'addObject' ? view.primaryKey(edit.objectType, edit.row[type.primaryKey]) : edit.primaryKey;
        transaction.observe(edit.objectType, key);
        edits.push(edit);
        yield edit;
      }
    }, { persist: false });
    if (changes.length) this.#stageRevision += 1;
    this.#journal.push(...edits);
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

  commit(operationId?: string): Change[] {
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
    this.close();
    return this.#journal.length || operationId ? this.owner.commit(this.#journal, { operationId }) : [];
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
): EditPlanner {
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
        if (!read(objectType, sourceKey) || !read(link.targetType, linkedKey)) {
          throw new StoreError(404, 'NOT_FOUND', 'LinkedObjectNotFound', { objectType, linkType: link.apiName });
        }
        const linkedType = link.cardinality === 'ONE' ? objectType : link.targetType;
        const foreignKey = link.cardinality === 'ONE' ? sourceKey : linkedKey;
        const foreignValue = link.cardinality === 'ONE' ? linkedKey : sourceKey;
        if (!link.foreignKeyProperty || link.foreignKeyProperty === store.type(linkedType).primaryKey) {
          invalidTransactionEdit('UnsupportedTransactionLink');
        }
        const previous = read(linkedType, foreignKey)?.[link.foreignKeyProperty] as PrimaryKey | undefined;
        const adding = raw.type === 'addLink';
        if (adding ? previous === foreignValue : previous !== foreignValue) continue;
        yield { type: 'modifyObject', objectType: linkedType, primaryKey: foreignKey,
          values: { [link.foreignKeyProperty]: adding ? foreignValue : null } };
        if (previous !== undefined) {
          const from = link.cardinality === 'ONE' ? sourceKey : previous;
          const to = link.cardinality === 'ONE' ? previous : linkedKey;
          links.push(linkEdit(transaction.model, link, 'deleteLink', from, to));
        }
        if (adding) links.push(linkEdit(transaction.model, link, 'addLink', sourceKey, linkedKey));
      } else invalidTransactionEdit();
    }
  };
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
