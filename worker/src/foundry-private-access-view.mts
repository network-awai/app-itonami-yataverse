import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';
import { factToQuads, projectTables, ROW_AUTO_ID, snapshotFactRows, snapshotPayloadBudget } from '../../src/ontology.mts';
import { parseOntologyType } from '../../src/ontology-sql-types.mts';
import { mediaItemKey, referencedMediaItem } from '../../src/osdk/media-references.mts';
import { StoreError, pkKey, type PrimaryKey } from '../../src/osdk/store.mts';
import type { openPrivateOntologyCar } from '../../src/osdk/private-ontology-car.mts';
import { lookupCellMarkings, parseRowMarkings, validateRowMarkings, type RowMarkings } from './foundry-private-property-markings.mts';
import type { WORKER_SNAPSHOT_LIMITS } from './ontology.mts';

type Snapshot = Awaited<ReturnType<typeof openPrivateOntologyCar>>;
type Grant = { objectType: string; primaryKey: PrimaryKey; properties: string[]; markings?: RowMarkings };
export type PrivateAccessView = { rows: Grant[] };
export type PrivateAccessBranch = { name: string; rid?: string };
export type PrivateAccessScenario = { rid: string; revision: string | null };

export function accessViewRevision(config: string | undefined): string | undefined {
  if (config === undefined) return undefined;
  return bytesToHex(sha256(new TextEncoder().encode(config)));
}

export function parsePrivateAccessView(value: unknown): PrivateAccessView {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 1
      || !('rows' in value) || !Array.isArray(value.rows)) throw new Error('Invalid access view');
  const seen = new Set<string>();
  const rows: Grant[] = [];
  for (const row of value.rows) {
    if (!row || typeof row !== 'object' || Object.keys(row).some(key => !['objectType', 'primaryKey', 'properties', 'markings'].includes(key))
        || typeof row.objectType !== 'string' || !row.objectType
        || (typeof row.primaryKey !== 'string' && typeof row.primaryKey !== 'boolean' && !Number.isSafeInteger(row.primaryKey))
        || !Array.isArray(row.properties) || row.properties.some(property => typeof property !== 'string' || !property)
        || new Set(row.properties).size !== row.properties.length) throw new Error('Invalid access row');
    const id = pkKey([row.objectType, row.primaryKey]);
    if (seen.has(id)) throw new Error('Duplicate access row');
    seen.add(id);
    rows.push({
      objectType: row.objectType, primaryKey: row.primaryKey, properties: row.properties,
      ...(Object.hasOwn(row, 'markings') ? { markings: parseRowMarkings(row.markings) } : {}),
    });
  }
  return { rows };
}

export function projectPrivateAccessView(snapshot: Snapshot, view: PrivateAccessView, revision: string,
  limits: typeof WORKER_SNAPSHOT_LIMITS, accessViewBranch?: PrivateAccessBranch, accessViewScenario?: PrivateAccessScenario) {
  const { maxQuads } = snapshotPayloadBudget(limits, snapshot.blockCids);
  const types = new Map(snapshot.registry.objectTypes.map(type => [type.id, type]));
  const grants = new Map(view.rows.map(row => [pkKey([row.objectType, row.primaryKey]), row]));
  const unmatched = new Set(grants.keys());
  const markingsByObject = new Map<string, RowMarkings>();
  const facts: Snapshot['facts'] = [];
  const quads: Snapshot['quads'] = [];
  const mediaItems = new Map();
  for (const fact of snapshotFactRows(snapshot)) {
    const type = types.get(fact['ontology/type']);
    if (!type || type.key.length !== 1) continue;
    const primaryKey = type.key[0];
    const identity = pkKey([type.id, fact[primaryKey]]);
    const grant = grants.get(identity);
    if (!grant) continue;
    if (!unmatched.delete(identity)) throw new Error('Ambiguous access row');
    const fields = new Set([primaryKey, ...grant.properties]);
    for (const field of grant.properties) {
      if (!Object.hasOwn(type.attributes ?? {}, field)) throw new Error('Unknown access property');
    }
    if (grant.markings?.size) {
      validateRowMarkings(grant.markings, fields, fact);
      markingsByObject.set(identity, grant.markings);
    }
    const projected = {
      ...Object.fromEntries(Object.keys(type.attributes ?? {}).map(field => [field, fields.has(field) ? fact[field] ?? null : null])),
      id: fields.has('id') ? fact.id : null,
      'ontology/type': type.id,
      'ontology/source': null,
      [primaryKey]: fact[primaryKey],
    };
    if (fact[ROW_AUTO_ID]) Object.defineProperty(projected, ROW_AUTO_ID, { value: true });
    facts.push(projected);
    for (const field of fields) {
      const attribute = type.attributes?.[field];
      if (attribute === undefined || parseOntologyType(attribute).type !== 'mediaReference') continue;
      const item = referencedMediaItem(projected[field], snapshot.mediaItems);
      if (item) mediaItems.set(mediaItemKey(item.mediaSetRid, item.mediaItemRid), item);
    }
    // A fact needs an RDF subject even when its separate internal id is hidden.
    const rdfFact = projected.id === null ? { ...projected, id: String(fact[primaryKey]) } : projected;
    for (const quad of factToQuads(rdfFact, { baseIri: snapshot.baseIri })) {
      if (quads.length >= maxQuads) throw new Error('Access view exceeds quad limit');
      quads.push(quad);
    }
  }
  if (unmatched.size) throw new Error('Unknown access row');
  const propertyMarkings = markingsByObject.size
    ? (objectType: string, primaryKey: unknown, property: string, element?: number) =>
      lookupCellMarkings(markingsByObject.get(pkKey([objectType, primaryKey])), property, element)
    : undefined;
  // Spreading the original snapshot would eagerly load the source RDF
  // and facts just to overwrite both. Copy only the other descriptors.
  const { facts: _facts, quads: _quads, ...metadata } = Object.getOwnPropertyDescriptors(snapshot);
  const retained = Object.defineProperties({}, metadata) as Omit<Snapshot, 'facts' | 'quads'>;
  const scoped = {
    ...retained, facts, quads, mediaItems, branches: [], datasetTables: undefined, datasetFileChanges: undefined,
    accessViewRevision: revision, accessViewBranch, accessViewScenario, propertyMarkings,
    stats: { ...snapshot.stats, facts: facts.length, quads: quads.length },
  };
  return { ...scoped, tables: projectTables(scoped, { maxJoinedRows: limits.maxJoinedRows, requireVisibleLinkEndpoints: true }) };
}

export function matchingPrivateAccessBranch(snapshot: { accessViewBranch?: PrivateAccessBranch } | null | undefined,
  branch: string | undefined,
): PrivateAccessBranch | undefined {
  const applied = snapshot?.accessViewBranch;
  if (branch !== undefined && applied && (applied.name === branch || applied.rid === branch)) return applied;
}

export function restrictedOntologySnapshot(): StoreError {
  return new StoreError(403, 'PERMISSION_DENIED', 'RestrictedOntologySnapshot');
}

export function requireUnrestrictedSnapshot(snapshot: { accessViewRevision?: string }): void {
  if (snapshot.accessViewRevision) throw restrictedOntologySnapshot();
}
