// Repeatable import of a regenerated yataverse.osdk-export.v1 snapshot
// (Yataverse item 930). Kanji's agent-dijkstra-planner workspace rewrites
// exports/yataverse-rows.jsonl and exports/manifest.json after every agent
// run; scripts/osdk/sync-export.mts loads that snapshot into a stopped store.
//
// readExport() refuses a snapshot unless the manifest and the rows agree
// exactly: schema version, ontology RID, sha256 of the rows bytes, total and
// per-type counts, one { ontologyRid, objectType, primaryKey, properties } per
// line with primaryKey equal to the row's primary-key property, no duplicate
// primary keys, and every row valid for the served model with no coercion
// beyond the store's own. The manifest is read before and after the rows, so a
// snapshot rewritten during the read is refused rather than mixed.
//
// planSync() upserts by primary key: a new key is added, a changed row is
// replaced as a whole (a property the export no longer carries is cleared),
// an identical row is left alone, so re-running one snapshot changes nothing.
// Rows in the store whose key the snapshot no longer has are "stale"; they
// are reported and kept unless prune is set, because the server's actions can
// also create rows that the export never carried.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { OntologyModel } from './model.mts';
import { OntologyStore, pkKey, type Edit, type PrimaryKey, type Row } from './store.mts';

export const EXPORT_SCHEMA = 'yataverse.osdk-export.v1';

export interface ExportManifest {
  schemaVersion: string;
  ontologyRid: string;
  generatedAt?: string;
  rowsPath: string;
  totalRows: number;
  sha256: string;
  countsByObjectType: Record<string, number>;
}

export interface ExportSnapshot {
  manifest: ExportManifest;
  manifestSha256: string;
  rowsFile: string;
  bytes: number;
  rows: Array<{ objectType: string; row: Row }>;
}

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export class ExportRefused extends Error {}

/** Read and check a snapshot against its manifest and the model. Messages name lines and types, never values. */
export function readExport(manifestFile: string, model: OntologyModel, rowsOverride?: string): ExportSnapshot {
  const manifestBytes = readFileSync(manifestFile);
  const manifest = JSON.parse(manifestBytes.toString('utf8')) as ExportManifest;
  if (manifest.schemaVersion !== EXPORT_SCHEMA) throw new ExportRefused(`manifest schemaVersion ${manifest.schemaVersion}, expected ${EXPORT_SCHEMA}`);
  if (manifest.ontologyRid !== model.rid) throw new ExportRefused(`manifest names ${manifest.ontologyRid}, expected ${model.rid}`);
  if (typeof manifest.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(manifest.sha256)) throw new ExportRefused('manifest sha256 is missing');
  if (!Number.isSafeInteger(manifest.totalRows) || !manifest.countsByObjectType) throw new ExportRefused('manifest totalRows or countsByObjectType is missing');
  const rowsFile = rowsOverride ?? path.resolve(path.dirname(manifestFile), manifest.rowsPath ?? 'yataverse-rows.jsonl');
  const rowsBytes = readFileSync(rowsFile);
  if (!readFileSync(manifestFile).equals(manifestBytes)) throw new ExportRefused('manifest changed while the rows were read; the export is being rewritten, retry');
  const digest = sha256(rowsBytes);
  if (digest !== manifest.sha256) throw new ExportRefused(`rows sha256 ${digest} does not match the manifest's ${manifest.sha256} (half-written or newer rows file)`);
  const text = rowsBytes.toString('utf8');
  if (text.length && !text.endsWith('\n')) throw new ExportRefused('rows file does not end with a newline (half-written)');

  const store = new OntologyStore(model);
  const counts: Record<string, number> = {};
  const seen = new Set<string>();
  const rows: Array<{ objectType: string; row: Row }> = [];
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    if (!lines[index]) continue;
    const where = `line ${index + 1}`;
    let entry: any;
    try { entry = JSON.parse(lines[index]); } catch { throw new ExportRefused(`${where}: not JSON`); }
    if (entry?.ontologyRid !== model.rid) throw new ExportRefused(`${where}: ontologyRid is not ${model.rid}`);
    const type = model.objectTypes[entry.objectType];
    if (!type) throw new ExportRefused(`${where}: unknown object type ${entry.objectType}`);
    if (!entry.properties || typeof entry.properties !== 'object' || Array.isArray(entry.properties)) throw new ExportRefused(`${where}: properties must be an object`);
    if (entry.properties[type.primaryKey] !== entry.primaryKey) throw new ExportRefused(`${where}: primaryKey differs from ${entry.objectType}.${type.primaryKey}`);
    let row: Row;
    try { row = store.normalizeRow(entry.objectType, entry.properties); } catch (error: any) {
      const detail = error?.parameters ? `${error.errorName} ${error.parameters.objectType}.${error.parameters.property ?? ''} ${error.parameters.reason ?? ''}`.trim() : (error as Error).message;
      throw new ExportRefused(`${where}: ${detail}`);
    }
    const key = `${entry.objectType}\0${pkKey(row[type.primaryKey])}`;
    if (seen.has(key)) throw new ExportRefused(`${where}: duplicate ${entry.objectType} primary key`);
    seen.add(key);
    counts[entry.objectType] = (counts[entry.objectType] ?? 0) + 1;
    rows.push({ objectType: entry.objectType, row });
  }
  if (rows.length !== manifest.totalRows) throw new ExportRefused(`rows file has ${rows.length} rows, manifest says ${manifest.totalRows}`);
  for (const name of new Set([...Object.keys(counts), ...Object.keys(manifest.countsByObjectType)])) {
    if ((counts[name] ?? 0) !== (manifest.countsByObjectType[name] ?? 0)) throw new ExportRefused(`${name}: ${counts[name] ?? 0} rows, manifest says ${manifest.countsByObjectType[name] ?? 0}`);
  }
  return { manifest, manifestSha256: sha256(manifestBytes), rowsFile, bytes: rowsBytes.length, rows };
}

export interface SyncTally { added: number; updated: number; unchanged: number; stale: number; deleted: number }

const canonical = (row: Row) => JSON.stringify(Object.entries(row).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/** Edits that bring the store to the snapshot (upsert by primary key; stale rows deleted only with prune). */
export function planSync(store: OntologyStore, rows: ExportSnapshot['rows'], { prune = false } = {}): { edits: Edit[]; counts: Record<string, SyncTally> } {
  const edits: Edit[] = [];
  const counts: Record<string, SyncTally> = {};
  const tally = (name: string) => (counts[name] ??= { added: 0, updated: 0, unchanged: 0, stale: 0, deleted: 0 });
  const incoming = new Map<string, Set<string>>();
  for (const { objectType, row } of rows) {
    const type = store.type(objectType);
    const pk = row[type.primaryKey] as PrimaryKey;
    if (!incoming.has(objectType)) incoming.set(objectType, new Set());
    incoming.get(objectType)!.add(pkKey(pk));
    const existing = store.get(objectType, pk);
    if (!existing) { edits.push({ type: 'addObject', objectType, row }); tally(objectType).added += 1; continue; }
    if (canonical(existing) === canonical(row)) { tally(objectType).unchanged += 1; continue; }
    const values: Row = { ...row };
    for (const name of Object.keys(existing)) if (!(name in row)) values[name] = null;
    edits.push({ type: 'modifyObject', objectType, primaryKey: pk, values });
    tally(objectType).updated += 1;
  }
  for (const objectType of Object.keys(store.model.objectTypes)) {
    const keep = incoming.get(objectType) ?? new Set<string>();
    const type = store.type(objectType);
    for (const row of store.all(objectType)) {
      const pk = row[type.primaryKey] as PrimaryKey;
      if (keep.has(pkKey(pk))) continue;
      tally(objectType).stale += 1;
      if (prune) { edits.push({ type: 'deleteObject', objectType, primaryKey: pk }); tally(objectType).deleted += 1; }
    }
  }
  return { edits, counts };
}
