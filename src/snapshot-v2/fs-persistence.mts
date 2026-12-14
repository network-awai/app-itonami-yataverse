// Optional Node.js Filesystem Persistence Helper for `SnapshotV2OntologyStore`.
//
// Deliberately isolated from the `workerd`-safe core modules (`src/snapshot-v2/*.mts`):
//   - Persists immutable sealed CARv2 `0x0401` packs write-once (`packs/<manifestCid>.car`)
//     via temp-file + atomic `renameSync` — NEVER mutating sealed CARv2 packs in place!
//   - Persists content-addressed commit DAG blocks (`commits/<commitCid>.cbor`) and
//     schema descriptors (`schemas/<schemaCid>.cbor`).
//   - Updates branch head pointers atomically (`heads.json`) via temp-file + `renameSync`.
//   - Verifies every commit CID and CARv2 archive integrity on reload.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { OntologyModel } from '../osdk/model.mts';
import { SnapshotV2Error, decodeCanonicalDagCbor, verifyBlock } from './codec.mts';
import type { SchemaDescriptor, SchemaEvolutionKind } from './commit-dag.mts';
import { SnapshotV2OntologyStore } from './store-persistence.mts';

export const STORE_HEADS_SCHEMA = 'yataverse.snapshot-v2.store-heads/v1';

interface PersistedHeadsFile {
  schema: typeof STORE_HEADS_SCHEMA;
  ontologyId: string;
  defaultBranch: string;
  branches: Record<string, { headCommitCid: string | null; schemaCid: string; seq: number }>;
  commitOrder: string[];
  commitToManifestCid: Record<string, string>;
  commitToSeq: Record<string, number>;
  commitToModel: Record<string, OntologyModel>;
  schemaCids: string[];
  schemaEvolutionEdges: Array<{
    parentSchemaCid: string;
    childSchemaCid: string;
    evolutionKind: SchemaEvolutionKind;
  }>;
}

let tempCounter = 0;

function writeAtomic(filePath: string, data: Uint8Array | string): void {
  const dir = path.dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${++tempCounter}.tmp`;
  writeFileSync(tmpPath, data);
  renameSync(tmpPath, filePath);
}

/** Write-once atomic file creation: never overwrites an existing immutable content-addressed file. */
function writeImmutableOnce(filePath: string, data: Uint8Array): boolean {
  if (existsSync(filePath)) return false;
  writeAtomic(filePath, data);
  return true;
}

export interface SaveStoreDirectoryResult {
  readonly dir: string;
  readonly packsWritten: number;
  readonly commitsWritten: number;
  readonly schemasWritten: number;
  readonly headsFile: string;
}

/**
 * Persist all immutable CARv2 packs, commit DAG blocks, schema descriptors, and atomic
 * branch head pointers under `dir`.
 */
export function saveSnapshotV2StoreToDir(
  store: SnapshotV2OntologyStore,
  dir: string,
): SaveStoreDirectoryResult {
  const packsDir = path.join(dir, 'packs');
  const commitsDir = path.join(dir, 'commits');
  const schemasDir = path.join(dir, 'schemas');
  mkdirSync(packsDir, { recursive: true });
  mkdirSync(commitsDir, { recursive: true });
  mkdirSync(schemasDir, { recursive: true });

  let packsWritten = 0;
  for (const [manifestCid, carBytes] of store.packsByManifestCid.entries()) {
    const packPath = path.join(packsDir, `${manifestCid}.car`);
    if (writeImmutableOnce(packPath, carBytes)) packsWritten += 1;
  }

  let commitsWritten = 0;
  for (const commitCid of store.commitOrder) {
    const raw = store.commitDag.blocks.get(commitCid);
    if (!raw) continue;
    const commitPath = path.join(commitsDir, `${commitCid}.cbor`);
    if (writeImmutableOnce(commitPath, raw)) commitsWritten += 1;
  }

  let schemasWritten = 0;
  const schemaCids: string[] = [];
  for (const schemaCid of store.commitDag.schemas.keys()) {
    schemaCids.push(schemaCid);
    const raw = store.commitDag.blocks.get(schemaCid);
    if (!raw) continue;
    const schemaPath = path.join(schemasDir, `${schemaCid}.cbor`);
    if (writeImmutableOnce(schemaPath, raw)) schemasWritten += 1;
  }

  const meta = store._exportPersistenceMetadata();
  const headsDoc: PersistedHeadsFile = {
    schema: STORE_HEADS_SCHEMA,
    ontologyId: meta.ontologyId,
    defaultBranch: meta.defaultBranch,
    branches: meta.branches,
    commitOrder: meta.commitOrder,
    commitToManifestCid: meta.commitToManifestCid,
    commitToSeq: meta.commitToSeq,
    commitToModel: meta.commitToModel,
    schemaCids,
    schemaEvolutionEdges: meta.schemaEvolutionEdges,
  };

  const headsFile = path.join(dir, 'heads.json');
  writeAtomic(headsFile, JSON.stringify(headsDoc, null, 2) + '\n');

  return { dir, packsWritten, commitsWritten, schemasWritten, headsFile };
}

/**
 * Reload a `SnapshotV2OntologyStore` from `dir`, verifying every schema block, commit CID,
 * and sealed CARv2 `0x0401` pack before returning.
 */
export function loadSnapshotV2StoreFromDir(
  model: OntologyModel,
  dir: string,
): SnapshotV2OntologyStore {
  const headsFile = path.join(dir, 'heads.json');
  if (!existsSync(headsFile)) {
    throw new SnapshotV2Error(':store/not-found', `heads.json not found in ${dir}`);
  }
  const heads = JSON.parse(readFileSync(headsFile, 'utf8')) as PersistedHeadsFile;
  if (heads.schema !== STORE_HEADS_SCHEMA) {
    throw new SnapshotV2Error(':store/invalid-heads', `unsupported heads schema: ${String(heads.schema)}`);
  }
  if (heads.ontologyId !== model.id) {
    throw new SnapshotV2Error(
      ':store/ontology-mismatch',
      `persisted ontology "${heads.ontologyId}" != requested "${model.id}"`,
    );
  }

  const schemas = new Map<string, SchemaDescriptor>();
  for (const sCid of heads.schemaCids ?? []) {
    const sPath = path.join(dir, 'schemas', `${sCid}.cbor`);
    const raw = new Uint8Array(readFileSync(sPath));
    verifyBlock(sCid, raw);
    const decoded = decodeCanonicalDagCbor<SchemaDescriptor>(raw);
    schemas.set(sCid, decoded);
  }

  const orderedCommits: Array<{
    commitCid: string;
    rawBytes: Uint8Array;
    manifestCid: string;
    carv2Bytes: Uint8Array;
    model: OntologyModel;
    seq: number;
  }> = [];

  for (const commitCid of heads.commitOrder) {
    const commitPath = path.join(dir, 'commits', `${commitCid}.cbor`);
    const rawBytes = new Uint8Array(readFileSync(commitPath));
    const manifestCid = heads.commitToManifestCid[commitCid];
    if (!manifestCid) {
      throw new SnapshotV2Error(':block/missing', `missing manifest mapping for commit ${commitCid}`);
    }
    const packPath = path.join(dir, 'packs', `${manifestCid}.car`);
    const carv2Bytes = new Uint8Array(readFileSync(packPath));
    orderedCommits.push({
      commitCid,
      rawBytes,
      manifestCid,
      carv2Bytes,
      model: heads.commitToModel[commitCid] ?? model,
      seq: heads.commitToSeq[commitCid] ?? 1,
    });
  }

  const store = new SnapshotV2OntologyStore(model, { defaultBranch: heads.defaultBranch });
  store._restoreVerifiedState({
    schemas,
    schemaEvolutionEdges: heads.schemaEvolutionEdges ?? [],
    orderedCommits,
    branches: heads.branches,
  });
  return store;
}
