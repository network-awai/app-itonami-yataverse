import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { applyOverlayToTables, DEFAULT_LIMITS, findOntologyBranch, verifyOntologySnapshot } from '../ontology.mts';
import { carObjectSetSchema } from './car-object-sets.mts';
import type { LinkPair } from './link-pairs.mts';
import type { OsdkServerOptions } from './server.mts';
import type { SqlTable } from './sql-object-set-tables.mts';
import type { PrimaryKey } from './store.mts';

// Check the same descriptor we read, including when the path changes during startup.
// Bound the allocation before parsing, and do not echo file contents in CLI errors.
function readCar(path: string, expectedBasisCid: string) {
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || !stat.size || stat.size > DEFAULT_LIMITS.maxBytes) throw new Error();
      const bytes = Buffer.alloc(stat.size);
      for (let offset = 0; offset < bytes.length;) {
        const n = readSync(fd, bytes, offset, bytes.length - offset, null);
        if (!n) throw new Error();
        offset += n;
      }
      if (readSync(fd, Buffer.alloc(1), 0, 1, null)) throw new Error();
      const snapshot = verifyOntologySnapshot(bytes);
      if (snapshot.basisCid !== expectedBasisCid) throw new Error();
      return snapshot;
    } finally {
      closeSync(fd);
    }
  } catch {
    throw new Error('CAR verification failed');
  }
}

/** Use the same verified model, rows and series as the Worker, without merging local state. */
export function loopbackCar(path: string, id: string, expectedBasisCid: string, branch?: string): Omit<OsdkServerOptions, 'token'> {
  if (!expectedBasisCid || !path || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(id)) throw new Error('invalid snapshot arguments');
  const snapshot = readCar(path, expectedBasisCid);
  if (snapshot.id !== id) throw new Error('snapshot ID mismatch');
  const overlay = findOntologyBranch(snapshot.branches, branch);
  if (branch !== undefined && !overlay) throw new Error('unknown snapshot branch');
  const registry = overlay?.relations?.length
    ? { ...snapshot.registry, relations: [...snapshot.registry.relations, ...overlay.relations] }
    : snapshot.registry;
  const schema = carObjectSetSchema({
    rid: 'ri.ontology.yataverse.ontology.' + id, apiName: id, displayName: id, description: '',
  }, registry, DEFAULT_LIMITS.maxJoinedRows);
  const { model, declarations, pairSides } = schema;
  if (Object.keys(model.objectTypes).length !== snapshot.registry.objectTypes.length) {
    throw new Error('loopback CAR requires single-key object types');
  }
  const tables: Map<string, SqlTable> = applyOverlayToTables(snapshot, overlay);
  const { context } = schema.view(tables);
  const rows = Object.fromEntries(Object.keys(model.objectTypes).map(name => [name, context.store.all(name)]));
  const links: LinkPair[] = [];
  // The schema builds two directed traversals per relation. Materialize each edge once.
  for (const link of model.links) {
    if (pairSides.get(link) !== 'A') continue;
    const sourceKey = model.objectTypes[link.sourceType].primaryKey;
    const targetKey = model.objectTypes[link.targetType].primaryKey;
    for (const row of rows[link.sourceType]) {
      for (const target of context.followLink!(link, row)) {
        links.push({ relationRid: link.linkTypeId, sourceKey: row[sourceKey] as PrimaryKey,
          targetKey: target[targetKey] as PrimaryKey });
      }
    }
  }
  model.links = model.links.map(link => ({ ...link, pairSide: pairSides.get(link) }));
  return {
    models: [model], seed: false, profile: 'full', interfaces: declarations,
    initialGraph: { modelId: model.id, rows, links },
    mediaItems: snapshot.mediaItems,
    timeSeriesByModel: new Map([[model.id, snapshot.timeSeries ?? new Map()]]),
    // The mounted branch is already materialized. Its name and RID alias this view without replaying edits.
    branches: overlay ? Object.fromEntries(Object.entries(snapshot.branches!).filter(([, item]) => item === overlay)
      .map(([name]) => [name, { rid: overlay.rid }])) : snapshot.branches,
    sqlFunctions: Object.values(snapshot.sqlFunctions ?? {}),
  };
}
