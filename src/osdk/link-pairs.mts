import { wirePrimaryKey } from './wire-values.mts';
import type { LinkModel, OntologyModel } from './model.mts';
import { StoreError, type Edit, type PrimaryKey, type Rows, type ReadStagedRow } from './store.mts';

export type LinkPair = { relationRid: string; sourceKey: PrimaryKey; targetKey: PrimaryKey };
export type PairEdit = LinkPair & { type: 'addLink' | 'deleteLink' };
export type GraphEdit = Edit | PairEdit;
export type GraphPlan = (read: ReadStagedRow) => Iterable<GraphEdit>;

export function pairKey(edge: LinkPair) {
  return JSON.stringify([edge.relationRid, edge.sourceKey, edge.targetKey]);
}

export function pairSides(model: OntologyModel, relationRid: string) {
  const sides = model.links.filter(side => side.linkTypeId === relationRid);
  const forward = sides.find(side => side.pairSide === 'A');
  const reverse = sides.find(side => side.pairSide === 'B');
  if (!forward || !reverse) throw new StoreError(404, 'NOT_FOUND', 'LinkTypeNotFound', { linkType: relationRid });
  return { forward, reverse };
}

export function visiblePairs(model: OntologyModel, rows: Rows, pairs: LinkPair[]): LinkPair[] {
  if (!pairs.length) return [];
  const keys = new Map<string, Set<unknown>>();
  function contains(name: string, id: PrimaryKey) {
    if (!keys.has(name)) keys.set(name, new Set(rows[name].map(row => row[model.objectTypes[name].primaryKey])));
    return keys.get(name)!.has(id);
  }
  return pairs.filter(pair => {
    const side = model.links.find(link => link.pairSide === 'A' && link.linkTypeId === pair.relationRid);
    return side && contains(side.sourceType, pair.sourceKey) && contains(side.targetType, pair.targetKey);
  });
}

export function pairTable(model: OntologyModel, relationRid: string) {
  const { forward, reverse } = pairSides(model, relationRid);
  return {
    rid: 'ri.ontology.yataverse.link-type.' + model.id + '.' + relationRid,
    target: forward.sourceType + '_' + forward.apiName,
    source: reverse.sourceType + '_' + reverse.apiName,
  };
}

export function wirePair(model: OntologyModel, edit: PairEdit) {
  const { forward, reverse } = pairSides(model, edit.relationRid);
  return {
    type: edit.type, linkTypeApiNameAtoB: forward.apiName, linkTypeApiNameBtoA: reverse.apiName,
    aSideObject: { objectType: forward.sourceType, primaryKey: edit.sourceKey },
    bSideObject: { objectType: forward.targetType, primaryKey: edit.targetKey },
  };
}

/** A pair has one canonical orientation, independent of the order of the link names. */
export class LinkPairs {
  #pairs = new Map<string, LinkPair>();
  #targets?: Map<string, PrimaryKey[]>;

  constructor(pairs: readonly LinkPair[] = []) {
    for (const pair of pairs) this.#pairs.set(pairKey(pair), pair);
  }

  rows(): LinkPair[] {
    return Array.from(this.#pairs.values(), pair => ({ ...pair }));
  }

  targets(link: LinkModel, source: PrimaryKey): readonly PrimaryKey[] {
    if (!this.#targets) {
      const index = new Map<string, PrimaryKey[]>();
      const add = (key: string, target: PrimaryKey) => {
        const values = index.get(key);
        if (values) values.push(target);
        else index.set(key, [target]);
      };
      for (const { relationRid, sourceKey, targetKey } of this.#pairs.values()) {
        add(JSON.stringify([relationRid, 'A', sourceKey]), targetKey);
        add(JSON.stringify([relationRid, 'B', targetKey]), sourceKey);
      }
      this.#targets = index;
    }
    return this.#targets.get(JSON.stringify([link.linkTypeId, link.pairSide, source])) ?? [];
  }

  apply(model: OntologyModel, edit: PairEdit, read: ReadStagedRow) {
    const { relationRid, sourceKey, targetKey } = edit;
    const { forward } = pairSides(model, relationRid);
    if (edit.type === 'addLink') {
      for (const [objectType, primaryKey] of [[forward.sourceType, sourceKey], [forward.targetType, targetKey]] as const) {
        if (!read(objectType, primaryKey)) throw new StoreError(404, 'NOT_FOUND', 'ObjectNotFound', { objectType, primaryKey });
      }
    }
    this.#write(edit);
  }

  #write(edit: PairEdit) {
    const { relationRid, sourceKey, targetKey } = edit;
    const key = pairKey(edit);
    if (edit.type === 'addLink') {
      this.#pairs.set(key, { relationRid, sourceKey, targetKey });
    } else if (edit.type === 'deleteLink') this.#pairs.delete(key);
    else throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidLinkEdit');
    this.#targets = undefined;
  }

  /** Replay already validated changes onto a refreshed transaction view, in edit order. */
  overlay(model: OntologyModel, journal: readonly GraphEdit[]) {
    for (const edit of journal) {
      if ('relationRid' in edit) this.#write(edit);
      else if (edit.type === 'deleteObject') this.removeIncident(model, edit.objectType, edit.primaryKey);
    }
  }

  removeIncident(model: OntologyModel, type: string, id: PrimaryKey) {
    for (const link of model.links) {
      if (!link.pairSide || link.sourceType !== type) continue;
      for (const other of this.targets(link, id)) {
        const [sourceKey, targetKey] = link.pairSide === 'A' ? [id, other] : [other, id];
        this.#pairs.delete(pairKey({ relationRid: link.linkTypeId, sourceKey, targetKey }));
      }
    }
    this.#targets = undefined;
  }

  changesTo(next: LinkPairs): PairEdit[] {
    const edits: PairEdit[] = [];
    for (const [id, edge] of this.#pairs) if (!next.#pairs.has(id)) edits.push({ ...edge, type: 'deleteLink' });
    for (const [id, edge] of next.#pairs) if (!this.#pairs.has(id)) edits.push({ ...edge, type: 'addLink' });
    return edits;
  }
}

export function groupedEdges(
  model: OntologyModel, edges: LinkPair[], forward: boolean, sourceType: string, targetType: string, linkType: string,
) {
  const locator = (type: string, key: PrimaryKey) => ({ __apiName: type, __primaryKey: wirePrimaryKey(model, type, key) });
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
