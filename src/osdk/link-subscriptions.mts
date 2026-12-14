import type { MembershipLimits } from './subscription-wire.mts';
import { wirePrimaryKey } from './wire-values.mts';
import type { LinkModel, OntologyModel } from './model.mts';
import { findLink, traverse, type EvalContext, type ReadOntologyStore } from './query.mts';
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

export type LinkMembership = Map<string, LinkState>;
type LinkUpdate = LinkState & { state: 'ADDED' | 'REMOVED' };

export interface LinkSubscription {
  kind: 'links';
  id: string;
  store: OntologyStore;
  changes: (changes: Change[], context: EvalContext) => LinkUpdate[];
}

const bad = () => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidLinkSubscription');
const tooLarge = () => new StoreError(400, 'INVALID_ARGUMENT', 'SUBSCRIPTION_MEMORY_LIMIT_EXCEEDED');
const encoder = new TextEncoder();

function selectLinks(store: ReadOntologyStore, visible: OntologyModel, request: Record<string, unknown>, max: number) {
  if (!Array.isArray(request?.selectedObjects) || request.selectedObjects.length === 0
      || !Array.isArray(request.linkTypes) || request.linkTypes.length === 0
      || request.linkTypes.some((name) => typeof name !== 'string')) throw bad();
  const names = new Set<string>(request.linkTypes);
  if (request.selectedObjects.length * names.size > max) throw tooLarge();
  const selections: Selection[] = [];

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
    const source: Locator = { objectType: type, primaryKey: { [pk]: wirePrimaryKey(visible, type, sourceKey) } };
    for (const name of names) {
      const link = findLink(visible, type, name);
      if (!Object.hasOwn(visible.objectTypes, link.targetType)) {
        throw new StoreError(404, 'NOT_FOUND', 'LinkTypeNotFound', { objectType: type, linkType: name });
      }
      selections.push({ source, sourceKey, link });
    }
  }

  return selections;
}

function membership(
  { store, followLink }: Pick<EvalContext, 'store' | 'followLink'>, visible: OntologyModel, selections: Selection[],
  limits: MembershipLimits,
): LinkMembership {
  const edges: LinkMembership = new Map();
  let bytes = 0;
  for (const { source, sourceKey, link } of selections) {
    const row = store.get(link.sourceType, sourceKey);
    if (!row) continue;
    const targetPk = visible.objectTypes[link.targetType].primaryKey;
    for (const target of followLink ? followLink(link, row) : traverse(store, link, row)) {
      const targetKey = target[targetPk] as PrimaryKey;
      const key = JSON.stringify([link.sourceType, sourceKey, link.apiName, link.targetType, targetKey]);
      if (edges.has(key)) continue;
      const edge = {
        selectedSide: source,
        linkedSide: { objectType: link.targetType, primaryKey: { [targetPk]: wirePrimaryKey(visible, link.targetType, targetKey) } },
        linkType: link.apiName,
      };
      bytes += encoder.encode(key).byteLength + encoder.encode(JSON.stringify(edge)).byteLength;
      if (edges.size >= limits.maxMembers || bytes > limits.maxBytes) throw tooLarge();
      edges.set(key, edge);
    }
  }
  limits.onBytes?.(bytes);
  return edges;
}

export function captureLinkMembership(
  context: EvalContext, request: Record<string, unknown>, limits: MembershipLimits,
): LinkMembership {
  const { store } = context;
  const selections = selectLinks(store, store.model, request, limits.maxMembers);
  return membership(context, store.model, selections, limits);
}

export function diffLinkMembership(previous: LinkMembership, next: LinkMembership): LinkUpdate[] {
  const updates: LinkUpdate[] = [];
  for (const [key, edge] of previous) if (!next.has(key)) updates.push({ ...edge, state: 'REMOVED' });
  for (const [key, edge] of next) if (!previous.has(key)) updates.push({ ...edge, state: 'ADDED' });
  return updates;
}

export function createLinkSubscription(
  id: string, store: OntologyStore, visible: OntologyModel, request: Record<string, unknown>, context: EvalContext,
  limits: MembershipLimits,
): LinkSubscription {
  const selections = selectLinks(store, visible, request, limits.maxMembers);
  const independent = selections.some(({ link }) => link.pairSide);
  const observedTypes = new Set(selections.flatMap(({ link }) => [link.sourceType, link.targetType]));
  let previous = membership(context, visible, selections, limits);
  return {
    kind: 'links',
    id,
    store,
    changes(changes, current) {
      if (!independent && !changes.some((change) => observedTypes.has(change.objectType))) return [];
      const next = membership(current, visible, selections, limits);
      const updates = diffLinkMembership(previous, next);
      previous = next;
      return updates;
    },
  };
}
