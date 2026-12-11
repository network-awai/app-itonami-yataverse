import { attachProvenance, ROW_PROVENANCE } from '../../src/ontology.mts';
import { relationDirections } from '../../src/osdk/actions.mts';
import type { LinkModel, OntologyModel } from '../../src/osdk/model.mts';
import type { EvalContext } from '../../src/osdk/query.mts';
import type { sqlObjectSetView, SqlTable } from '../../src/osdk/sql-object-set-tables.mts';
import { pkKey, StoreError, type Edit, type PrimaryKey, type Row } from '../../src/osdk/store.mts';

type Provenance = { sources: Array<string | null>; jurisdictions: Array<string | null> };
type ProvenancedRow = Row & { [ROW_PROVENANCE]?: Provenance };

export interface CarLinkEdit {
  type: 'addLink' | 'deleteLink';
  relationRid: string;
  sourceKey: PrimaryKey;
  targetKey: PrimaryKey;
  lastRevision?: string;
}

export function isCarLinkEdit(edit: Edit | CarLinkEdit): edit is CarLinkEdit {
  return edit.type === 'addLink' || edit.type === 'deleteLink';
}

export function linkEditKey(edit: CarLinkEdit): string {
  return JSON.stringify([edit.relationRid, edit.sourceKey, edit.targetKey]);
}

export function objectEditKey(type: string, key: PrimaryKey): string {
  return `${type}\0${pkKey(key)}`;
}

/** The latest edit for an edge survives later CAR publications, including removals. */
export function mergeCarLinkEdits(...revisions: CarLinkEdit[][]): CarLinkEdit[] {
  const links = new Map<string, CarLinkEdit>();
  for (const edits of revisions) {
    for (const edit of edits) links.set(linkEditKey(edit), edit);
  }
  return [...links.values()];
}

export function readCarLink(context: EvalContext, edit: CarLinkEdit): boolean {
  const { forward } = relationDirections(context.store.model, edit.relationRid);
  const source = context.store.get(forward.sourceType, edit.sourceKey);
  return !!source && context.followLink?.(forward, source).some(row => row[forward.targetKey] === edit.targetKey) === true;
}

export function wireCarLink(model: OntologyModel, edit: CarLinkEdit) {
  const { forward, reverse } = relationDirections(model, edit.relationRid);
  return {
    type: edit.type, linkTypeApiNameAtoB: forward.apiName, linkTypeApiNameBtoA: reverse.apiName,
    aSideObject: { objectType: forward.sourceType, primaryKey: edit.sourceKey },
    bSideObject: { objectType: forward.targetType, primaryKey: edit.targetKey },
  };
}

/** Project link edits on copies of the relation tables shared by SQL and OSDK. */
export function projectCarLinkTables(
  tables: Map<string, SqlTable>, view: ReturnType<typeof sqlObjectSetView>, linkEdits: CarLinkEdit[], objectEdits: Edit[],
) {
  const { store } = view.context;
  const removedObjects = new Set<string>();
  for (const edit of objectEdits) {
    if (edit.type === 'deleteObject') removedObjects.add(objectEditKey(edit.objectType, edit.primaryKey));
    if (edit.type === 'addObject') {
      const { primaryKey } = store.type(edit.objectType);
      const key = store.primaryKey(edit.objectType, edit.row[primaryKey]);
      removedObjects.delete(objectEditKey(edit.objectType, key));
    }
  }
  if (!linkEdits.length && !removedObjects.size) return tables;
  const byRelation = Map.groupBy(mergeCarLinkEdits(linkEdits), edit => edit.relationRid);
  for (const rid of byRelation.keys()) relationDirections(store.model, rid);

  const replacements = new Map<SqlTable, SqlTable>();
  for (const table of new Set(tables.values())) {
    if (table.ontologyKind !== 'relation') continue;
    const edits = byRelation.get(table.name) ?? [];
    if (!edits.length && !removedObjects.size) continue;
    const links = store.model.links.filter(link => link.linkTypeId === table.name);
    if (links.length < 2) continue;
    const [forward, reverse] = links;
    const sourceColumn = `${forward.targetType}_${reverse.apiName}`;
    const targetColumn = `${forward.sourceType}_${forward.apiName}`;
    const pending = new Map(edits.map(edit => [linkEditKey(edit), edit]));
    const isRemoved = ({ sourceKey, targetKey }: CarLinkEdit) =>
      removedObjects.has(objectEditKey(forward.sourceType, sourceKey))
      || removedObjects.has(objectEditKey(forward.targetType, targetKey));
    const rows = table.rows.filter(row => {
      const existing = tableEdge(row, forward, sourceColumn, targetColumn, store);
      if (!existing) return true;
      if (isRemoved(existing)) return false;
      const key = linkEditKey(existing);
      if (pending.get(key)?.type === 'deleteLink') return false;
      pending.delete(key);
      return true;
    });
    for (const edit of pending.values()) {
      if (edit.type === 'deleteLink' || isRemoved(edit)) continue;
      const source = store.get(forward.sourceType, edit.sourceKey);
      const target = store.get(forward.targetType, edit.targetKey);
      if (!source || !target) continue;
      const provenance = [source, target].map(row => (view.sqlRow(row) as ProvenancedRow)[ROW_PROVENANCE]);
      rows.push(attachProvenance({ [sourceColumn]: edit.sourceKey, [targetColumn]: edit.targetKey },
        provenance.flatMap(value => value?.sources ?? [null]), provenance.flatMap(value => value?.jurisdictions ?? [null])));
    }
    replacements.set(table, { ...table, rows });
  }
  return new Map([...tables].map(([name, table]) => [name, replacements.get(table) ?? table]));
}

function tableEdge(row: Row, link: LinkModel, sourceColumn: string, targetColumn: string, store: EvalContext['store']): CarLinkEdit | null {
  try {
    return {
      type: 'addLink', relationRid: link.linkTypeId,
      sourceKey: store.primaryKey(link.sourceType, row[sourceColumn]),
      targetKey: store.primaryKey(link.targetType, row[targetColumn]),
    };
  } catch (failure) {
    if (failure instanceof StoreError && failure.errorName === 'InvalidPrimaryKey') return null;
    throw failure;
  }
}
