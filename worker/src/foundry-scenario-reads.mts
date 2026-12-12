import { isDeepStrictEqual } from 'node:util';
import { linkTypeMappings, relationDirections } from '../../src/osdk/actions.mts';
import { findLink, page, type EvalContext } from '../../src/osdk/query.mts';
import { StoreError, type PrimaryKey } from '../../src/osdk/store.mts';
import { objectEditKey, type CarLinkEdit } from './foundry-car-link-edits.mts';
import { carScenarioChanges } from './foundry-scenario-actions.mts';
import type { ScenarioBasis } from './foundry-scenarios.mts';

export type ScenarioListing =
  | { kind: 'entityTypes' }
  | { kind: 'objectTypes' }
  | { kind: 'linkTypes' | 'objects' | 'conflicts'; objectType: string }
  | { kind: 'links'; objectType: string; linkType: string };

export function scenarioListing(path: string): ScenarioListing | undefined {
  if (path === 'editedEntityTypes') return { kind: 'entityTypes' };
  if (path === 'objectTypes/edited') return { kind: 'objectTypes' };
  const objectType = /^objectTypes\/([^/]+)\/outgoingLinkTypes\/edited$/.exec(path);
  if (objectType) return { kind: 'linkTypes', objectType: objectType[1] };
  const links = /^objects\/([^/]+)\/links\/([^/]+)\/edited$/.exec(path);
  if (links) return { kind: 'links', objectType: links[1], linkType: links[2] };
  const objects = /^objects\/([^/]+)\/(edited|conflicting)$/.exec(path);
  if (objects) return { kind: objects[2] === 'edited' ? 'objects' : 'conflicts', objectType: objects[1] };
}

type CurrentBasis = {
  context: EvalContext;
  basisCid: string;
  revision?: string;
  objectRevisions?: Record<string, string>;
};

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPath');
  }
}

const locator = (type: string, key: PrimaryKey) => ({ __apiName: type, __primaryKey: key });

export async function readScenarioListing(
  listing: ScenarioListing, url: URL, base: EvalContext, saved: ScenarioBasis, cursor: unknown[],
  currentBasis: () => Promise<CurrentBasis>,
) {
  const { model } = base.store;
  const { changes, links } = carScenarioChanges(base, saved.edits ?? [], saved.linkEdits ?? []);
  const edited = changes.filter(change => !isDeepStrictEqual(change.before, change.after));
  if (listing.kind === 'objectTypes' || listing.kind === 'entityTypes') {
    const objectTypes = [...new Set(edited.map(change => change.objectType))].sort();
    return listing.kind === 'objectTypes' ? { data: objectTypes }
      : { objectTypes, linkTypes: linkTypeMappings(model, links.map(link => link.relationRid)) };
  }
  const { apiName } = base.store.type(decode(listing.objectType));
  const size = url.searchParams.get('pageSize');
  const token = url.searchParams.get('pageToken');
  if (listing.kind === 'linkTypes') {
    const editedRelations = new Set(links.map(link => link.relationRid));
    return { data: model.links
      .filter(link => link.sourceType === apiName && editedRelations.has(link.linkTypeId))
      .map(link => link.apiName).sort() };
  }
  if (listing.kind === 'links') {
    const link = findLink(model, apiName, decode(listing.linkType));
    const { forward } = relationDirections(model, link.linkTypeId);
    const edges = links.filter(edge => edge.relationRid === link.linkTypeId);
    const selected = page(edges, size, token, cursor);
    return { ...selected, data: groupedEdges(selected.data, link === forward, link.sourceType, link.targetType, link.apiName) };
  }
  const objects = edited.filter(change => change.objectType === apiName);
  if (listing.kind === 'objects') return page(objects.map(change => locator(apiName, change.primaryKey)), size, token, cursor);

  const latest = await currentBasis();
  const selected = page(objects, size, token, [...cursor, latest.basisCid, latest.revision]);
  // Foundry limits examined candidates, so an empty result may have a continuation.
  const data = selected.data.filter(({ primaryKey }) => {
    const key = objectEditKey(apiName, primaryKey);
    if (saved.baseObjectRevisions && latest.objectRevisions
        && saved.baseObjectRevisions[key] !== latest.objectRevisions[key]) return true;
    const store = latest.context.store;
    const row = Object.hasOwn(store.model.objectTypes, apiName) ? store.get(apiName, primaryKey) : undefined;
    return !isDeepStrictEqual(base.store.get(apiName, primaryKey), row);
  }).map(({ primaryKey }) => ({ objectTypeApiName: apiName, primaryKeyValue: primaryKey }));
  return { ...selected, data };
}

function groupedEdges(edges: CarLinkEdit[], forward: boolean, sourceType: string, targetType: string, linkType: string) {
  const groups = new Map<PrimaryKey, {
    sourceObject: ReturnType<typeof locator>;
    linkedObjects: Array<{ targetObject: ReturnType<typeof locator>; linkType: string }>;
  }>();
  for (const edge of edges) {
    const source = forward ? edge.sourceKey : edge.targetKey;
    const target = forward ? edge.targetKey : edge.sourceKey;
    let group = groups.get(source);
    if (!group) {
      group = { sourceObject: locator(sourceType, source), linkedObjects: [] };
      groups.set(source, group);
    }
    group.linkedObjects.push({ targetObject: locator(targetType, target), linkType });
  }
  return [...groups.values()];
}
