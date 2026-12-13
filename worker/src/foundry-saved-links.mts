import { applyOverlayToTables } from '../../src/ontology.mts';
import { carObjectSetSchema, type SnapshotRegistry } from '../../src/osdk/car-object-sets.mts';
import type { LinkModel, OntologyModel } from '../../src/osdk/model.mts';
import type { ReadOntologyStore } from '../../src/osdk/query.mts';
import { StoreError, type Edit, type PrimaryKey } from '../../src/osdk/store.mts';
import { linkEditKey, mergeCarLinkEdits, objectEditKey, type CarLinkEdit } from './foundry-car-link-edits.mts';
import type { ScenarioBasis } from './foundry-scenarios.mts';

export const MAX_INTERFACE_SCAN_ROWS = 50_000;

type Assignment = {
  side: LinkModel; key: PrimaryKey; added?: PrimaryKey; removed: Set<PrimaryKey>;
};

// An old revision records the last operation per pair, not a chronological
// transaction. Resolve each FK once, independently of the order of the pairs.
export function restoreSavedLinks(model: OntologyModel, saved: CarLinkEdit[], read: () => ReadOntologyStore) {
  const sides = new Map(model.links.filter(link => link.cardinality === 'ONE' && link.foreignKeyProperty)
    .map(link => [link.linkTypeId, link]));
  const first = new Map<string, LinkModel>();
  for (const link of model.links) if (!first.has(link.linkTypeId)) first.set(link.linkTypeId, link);
  const assignments = new Map<string, Assignment>();
  const origins = new Map<string, Assignment>();
  const links: CarLinkEdit[] = [];
  const edits: Edit[] = [];
  let store: ReadOntologyStore | undefined;
  for (const edge of mergeCarLinkEdits(saved)) {
    const side = sides.get(edge.relationRid);
    if (!side) {
      links.push(edge);
      continue;
    }
    store ??= read();
    const forward = side === first.get(edge.relationRid);
    const key = store.primaryKey(side.sourceType, forward ? edge.sourceKey : edge.targetKey);
    const peer = store.primaryKey(side.targetType, forward ? edge.targetKey : edge.sourceKey);
    const id = JSON.stringify([side.linkTypeId, key]);
    const group: Assignment = assignments.get(id) ?? { side, key, removed: new Set() };
    if (edge.type === 'deleteLink') group.removed.add(peer);
    else {
      if (group.added !== undefined && group.added !== peer) {
        throw new StoreError(409, 'CONFLICT', 'OntologyLinkAssignmentConflict', { linkType: side.apiName });
      }
      group.added = peer;
    }
    assignments.set(id, group);
    origins.set(linkEditKey(edge), group);
  }
  for (const { side, key, added, removed } of assignments.values()) {
    const row = store!.get(side.sourceType, key);
    if (!row) continue;
    const field = side.foreignKeyProperty;
    const previous = row[field] == null ? undefined : store!.primaryKey(side.targetType, row[field]);
    // A missing endpoint cannot introduce a dangling key. Preserve its saved
    // edge for a later publication, and still honor explicit removals.
    const next = added !== undefined && store!.get(side.targetType, added) ? added
      : previous !== undefined && removed.has(previous) ? null : previous;
    if (next === previous) continue;
    edits.push({ type: 'modifyObject', objectType: side.sourceType, primaryKey: key, values: { [field]: next } });
  }

  // A read must never change an encrypted revision. On a real commit retire
  // only overrides superseded by writes to that exact FK or row lifetime.
  function retainedAfter(writes: Edit[]) {
    if (!origins.size) return saved;
    const touched = Map.groupBy(writes, edit => objectEditKey(edit.objectType, edit.type === 'addObject'
      ? store!.primaryKey(edit.objectType, edit.row[store!.type(edit.objectType).primaryKey]) : edit.primaryKey));
    return saved.filter(edge => {
      const assignment = origins.get(linkEditKey(edge));
      if (!assignment) return true;
      const { side, key } = assignment;
      return !touched.get(objectEditKey(side.sourceType, key))?.some(edit =>
        edit.type !== 'modifyObject' || Object.hasOwn(edit.values, side.foreignKeyProperty));
    });
  }
  return { edits, links, retainedAfter };
}

type Overlay = { edits?: unknown[]; relations?: SnapshotRegistry['relations'] };

// The pinned base and the scenario are distinct layers. Resolve the base
// first so a later scenario edit can replace it, including in private views.
export function restoreScenarioLinks(
  snapshot: { registry: SnapshotRegistry }, branch: Overlay | undefined, saved: ScenarioBasis,
): ScenarioBasis & { retainedAfter?: (writes: Edit[]) => CarLinkEdit[] } {
  if (!saved.baseLinkEdits?.length && !saved.linkEdits?.length) return saved;
  const registry = branch?.relations?.length
    ? { ...snapshot.registry, relations: [...snapshot.registry.relations, ...branch.relations] } : snapshot.registry;
  const schema = carObjectSetSchema({
    rid: saved.basisCid, apiName: saved.basisCid, displayName: '', description: '',
  }, registry, MAX_INTERFACE_SCAN_ROWS);
  const view = (edits: Edit[]) => schema.view(applyOverlayToTables(snapshot, {
    ...branch, edits: [...(branch?.edits ?? []), ...edits],
  }), true).context.store;
  const base = restoreSavedLinks(schema.model, saved.baseLinkEdits ?? [], () => view(saved.baseEdits ?? []));
  const baseEdits = [...(saved.baseEdits ?? []), ...base.edits];
  const own = restoreSavedLinks(schema.model, saved.linkEdits ?? [], () => view([...baseEdits, ...(saved.edits ?? [])]));
  return { ...saved, baseEdits, baseLinkEdits: base.links, edits: [...(saved.edits ?? []), ...own.edits], linkEdits: own.links,
    retainedAfter: own.retainedAfter };
}
