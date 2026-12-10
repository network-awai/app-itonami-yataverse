import type { LinkModel, OntologyModel } from './model.mts';
import { findLink, traverse } from './query.mts';
import { StoreError, type Change, type OntologyStore, type PrimaryKey } from './store.mts';

interface Locator {
  objectType: string;
  primaryKey: Record<string, PrimaryKey>;
}

interface Selection {
  source: Locator;
  sourceKey: PrimaryKey;
  link: LinkModel;
}

interface LinkState {
  selectedSide: Locator;
  linkedSide: Locator;
  linkType: string;
}

export interface LinkSubscription {
  kind: 'links';
  id: string;
  store: OntologyStore;
  changes: (changes: Change[]) => Array<LinkState & { state: 'ADDED' | 'REMOVED' }>;
}

const bad = () => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidLinkSubscription');

export function createLinkSubscription(
  id: string, store: OntologyStore, visible: OntologyModel, request: Record<string, unknown>,
): LinkSubscription {
  if (!Array.isArray(request?.selectedObjects) || request.selectedObjects.length === 0
      || !Array.isArray(request.linkTypes) || request.linkTypes.length === 0
      || request.linkTypes.some((name) => typeof name !== 'string')) throw bad();
  const names = new Set<string>(request.linkTypes);
  const selections: Selection[] = [];
  const observedTypes = new Set<string>();

  for (const selected of request.selectedObjects) {
    if (!selected || typeof selected.objectType !== 'string' || !selected.primaryKey
        || typeof selected.primaryKey !== 'object' || Array.isArray(selected.primaryKey)) throw bad();
    const type = selected.objectType;
    if (!Object.hasOwn(visible.objectTypes, type)) {
      throw new StoreError(404, 'NOT_FOUND', 'ObjectTypeNotFound', { objectType: type });
    }
    const pk = visible.objectTypes[type].primaryKey;
    if (!Object.hasOwn(selected.primaryKey, pk) || Object.keys(selected.primaryKey).length !== 1) throw bad();
    const sourceKey = store.primaryKey(type, selected.primaryKey[pk]);
    const source: Locator = { objectType: type, primaryKey: { [pk]: sourceKey } };
    for (const name of names) {
      const link = findLink(visible, type, name);
      if (!Object.hasOwn(visible.objectTypes, link.targetType)) {
        throw new StoreError(404, 'NOT_FOUND', 'LinkTypeNotFound', { objectType: type, linkType: name });
      }
      observedTypes.add(type);
      observedTypes.add(link.targetType);
      selections.push({ source, sourceKey, link });
    }
  }

  function membership(): Map<string, LinkState> {
    const edges = new Map<string, LinkState>();
    for (const { source, sourceKey, link } of selections) {
      const row = store.get(link.sourceType, sourceKey);
      if (!row) continue;
      const targetPk = visible.objectTypes[link.targetType].primaryKey;
      for (const target of traverse(store, link, row)) {
        const targetKey = target[targetPk] as PrimaryKey;
        const key = JSON.stringify([link.sourceType, sourceKey, link.apiName, link.targetType, targetKey]);
        edges.set(key, {
          selectedSide: source,
          linkedSide: { objectType: link.targetType, primaryKey: { [targetPk]: targetKey } },
          linkType: link.apiName,
        });
      }
    }
    return edges;
  }

  let previous = membership();
  return {
    kind: 'links',
    id,
    store,
    changes(changes) {
      if (!changes.some((change) => observedTypes.has(change.objectType))) return [];
      const next = membership();
      const updates: ReturnType<LinkSubscription['changes']> = [];
      for (const [key, edge] of previous) if (!next.has(key)) updates.push({ ...edge, state: 'REMOVED' });
      for (const [key, edge] of next) if (!previous.has(key)) updates.push({ ...edge, state: 'ADDED' });
      previous = next;
      return updates;
    },
  };
}
