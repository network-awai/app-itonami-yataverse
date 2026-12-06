// Online backup and verified restore for the loopback OSDK store.
//
// A store directory holds `objects.json` (a snapshot stamped with the last
// sequence number it contains) and `edits.jsonl` (one line per later commit,
// each with its sequence number). The server rewrites the snapshot with an
// atomic rename and only then truncates the journal, so a copy taken while it
// runs is consistent when it is read in this order:
//
//   1. read the journal, 2. read the snapshot (sequence S),
//   3. keep the complete journal lines with sequence > S,
//   4. require them to run S+1, S+2, ... without a gap.
//
// A compaction between steps 1 and 2 only makes the snapshot newer, so the
// lines it already holds are dropped in step 3. A gap or a half-read line in
// the middle means the journal was truncated mid-read; the copy is retried.
// The server is never paused and no lock is taken.
//
// Each backup carries manifest.json: per ontology the snapshot sequence, the
// journal's first and last sequence, file sizes and sha256, row counts per
// type, and the sha256 of the replayed state (rows in canonical order). A
// restore checks all of them before and after writing.
//
// State digest versions. Version 2 (manifests with `stateDigestVersion: 2`)
// hashes only the object types that hold rows, so adding an empty type to the
// model leaves the digest of the same data unchanged. Version 1 (manifests
// without the field, written before Yataverse 617's follow-up) also hashed the
// name of every empty type of the model that made the backup. Such a manifest
// is checked by recomputing the version-1 digest over the current model's type
// list and over each type list in legacy-digest-types.json (every committed
// model up to then). The hashed text is `<type>\n` followed by one canonical
// JSON row per line; a row starts with `{` and a type name never does, so the
// text determines the type list and every row. A matching candidate therefore
// still proves the replayed rows are exactly the ones the backup recorded.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { OntologyModel } from './model.mts';
import { OntologyStore, type Row } from './store.mts';
import legacyDigestTypes from './legacy-digest-types.json' with { type: 'json' };

export const BACKUP_FORMAT = 'yataverse-osdk-backup/1';
export const STATE_DIGEST_VERSION = 2;

export interface FileDigest { bytes: number; sha256: string }

export interface OntologyBackup {
  snapshotSeq: number;
  journalEntries: number;
  journalFirstSeq: number | null;
  journalLastSeq: number | null;
  headSeq: number;
  modelSource: string | null;
  files: { 'objects.json': FileDigest; 'edits.jsonl': FileDigest };
  rowCount: number;
  rowsByType: Record<string, number>;
  stateSha256: string;
  /** Absent means version 1 (empty types hashed too). */
  stateDigestVersion?: typeof STATE_DIGEST_VERSION;
  attempts: number;
}

export interface BackupManifest {
  format: typeof BACKUP_FORMAT;
  createdAt: string;
  sourceDataDir: string;
  ontologies: Record<string, OntologyBackup>;
}

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const digestOf = (data: Buffer): FileDigest => ({ bytes: data.length, sha256: sha256(data) });

/** Stable JSON: object keys sorted at every depth. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Row).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Row)[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Row counts and a sha256 over every row, independent of insertion order and of empty types (digest version 2). */
export function stateDigest(store: OntologyStore): { rowCount: number; rowsByType: Record<string, number>; stateSha256: string } {
  const hash = createHash('sha256');
  const rowsByType: Record<string, number> = {};
  let rowCount = 0;
  for (const typeName of Object.keys(store.model.objectTypes).sort()) {
    const rows = store.all(typeName).map(canonical).sort();
    if (!rows.length) continue;
    rowsByType[typeName] = rows.length;
    rowCount += rows.length;
    hash.update(`${typeName}\n`);
    for (const row of rows) hash.update(`${row}\n`);
  }
  return { rowCount, rowsByType, stateSha256: hash.digest('hex') };
}

/**
 * The version-1 digest: every name in `typeNames` is hashed, empty or not.
 * A name the current model lacks is hashed as an empty type; rows of such a
 * type cannot be replayed, which the row-count check catches.
 */
export function legacyStateSha256(store: OntologyStore, typeNames: readonly string[]): string {
  const hash = createHash('sha256');
  for (const typeName of [...new Set(typeNames)].sort()) {
    hash.update(`${typeName}\n`);
    if (!store.model.objectTypes[typeName]) continue;
    for (const row of store.all(typeName).map(canonical).sort()) hash.update(`${row}\n`);
  }
  return hash.digest('hex');
}

/** Type lists a version-1 manifest of `ontologyId` may have been hashed over: the current model's, then each committed one. */
function legacyTypeLists(store: OntologyStore): string[][] {
  const committed = (legacyDigestTypes.ontologies as Record<string, { objectTypes: string[] }[]>)[store.model.id] ?? [];
  return [Object.keys(store.model.objectTypes), ...committed.map((entry) => entry.objectTypes)];
}

/** The replayed state's digest in the manifest's digest version, and whether it matches the manifest. */
export function matchingStateSha256(store: OntologyStore, entry: Pick<OntologyBackup, 'stateSha256' | 'stateDigestVersion'>): { stateSha256: string; matched: boolean } {
  if (entry.stateDigestVersion === STATE_DIGEST_VERSION) {
    const { stateSha256 } = stateDigest(store);
    return { stateSha256, matched: stateSha256 === entry.stateSha256 };
  }
  if (entry.stateDigestVersion !== undefined) throw new Error(`unknown state digest version ${entry.stateDigestVersion}`);
  let first = '';
  for (const types of legacyTypeLists(store)) {
    const stateSha256 = legacyStateSha256(store, types);
    first ||= stateSha256;
    if (stateSha256 === entry.stateSha256) return { stateSha256, matched: true };
  }
  return { stateSha256: first, matched: false };
}

/** Replay a store directory in memory without writing to it. */
function replay(model: OntologyModel, dataDir: string): OntologyStore {
  const store = new OntologyStore(model, dataDir);
  if (!store.load({ readOnly: true })) throw new Error(`${path.join(dataDir, model.id)} holds no objects.json`);
  return store;
}

interface ConsistentCopy { snapshot: Buffer; journal: Buffer; snapshotSeq: number; seqs: number[] }

/** Read one ontology directory as a consistent (snapshot, journal) pair. */
export function readConsistent(dir: string, { attempts = 10, between }: { attempts?: number; between?: (attempt: number) => void } = {}): ConsistentCopy & { attempts: number } {
  let lastError = '';
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const journalFile = path.join(dir, 'edits.jsonl');
    const journalText = existsSync(journalFile) ? readFileSync(journalFile, 'utf8') : '';
    between?.(attempt);
    const snapshot = readFileSync(path.join(dir, 'objects.json'));
    const saved = JSON.parse(snapshot.toString('utf8'));
    if (typeof saved.seq !== 'number') {
      throw new Error(`${dir}: snapshot has no sequence number; start the server once with this version so it rewrites the snapshot, then back up`);
    }
    const lines = journalText.split('\n');
    lines.pop(); // the text after the last newline is empty or a line still being written
    const kept: string[] = [];
    const seqs: number[] = [];
    let ok = true;
    for (const line of lines) {
      if (!line.trim()) continue;
      let entry;
      try { entry = JSON.parse(line); } catch { ok = false; lastError = 'unparsable journal line'; break; }
      if (typeof entry.seq !== 'number') { ok = false; lastError = 'journal line without a sequence number'; break; }
      if (entry.seq <= saved.seq) continue;
      const expected = (seqs.at(-1) ?? saved.seq) + 1;
      if (entry.seq !== expected) { ok = false; lastError = `sequence gap: expected ${expected}, found ${entry.seq}`; break; }
      kept.push(line);
      seqs.push(entry.seq);
    }
    if (ok) {
      const journal = Buffer.from(kept.length ? `${kept.join('\n')}\n` : '', 'utf8');
      return { snapshot, journal, snapshotSeq: saved.seq, seqs, attempts: attempt };
    }
  }
  throw new Error(`${dir}: no consistent copy after ${attempts} attempts (${lastError})`);
}

/**
 * Back up every model's store under `dataDir` into `outDir` (which must not
 * exist). Ontologies without a snapshot are skipped. Returns the manifest.
 */
export function backupStores(models: OntologyModel[], dataDir: string, outDir: string, options: { between?: (attempt: number) => void } = {}): BackupManifest {
  if (existsSync(outDir)) throw new Error(`${outDir} already exists; backups are never overwritten`);
  const staging = `${outDir}.partial-${process.pid}`;
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  const manifest: BackupManifest = { format: BACKUP_FORMAT, createdAt: new Date().toISOString(), sourceDataDir: path.resolve(dataDir), ontologies: {} };
  try {
    for (const model of models) {
      const dir = path.join(dataDir, model.id);
      if (!existsSync(path.join(dir, 'objects.json'))) continue;
      const copy = readConsistent(dir, { between: options.between });
      const target = path.join(staging, model.id);
      mkdirSync(target, { recursive: true });
      writeFileSync(path.join(target, 'objects.json'), copy.snapshot);
      writeFileSync(path.join(target, 'edits.jsonl'), copy.journal);
      const store = replay(model, staging);
      manifest.ontologies[model.id] = {
        snapshotSeq: copy.snapshotSeq,
        journalEntries: copy.seqs.length,
        journalFirstSeq: copy.seqs[0] ?? null,
        journalLastSeq: copy.seqs.at(-1) ?? null,
        headSeq: store.seq,
        modelSource: model.source?.sha256 ?? null,
        files: { 'objects.json': digestOf(copy.snapshot), 'edits.jsonl': digestOf(copy.journal) },
        ...stateDigest(store),
        stateDigestVersion: STATE_DIGEST_VERSION,
        attempts: copy.attempts,
      };
    }
    writeFileSync(path.join(staging, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    mkdirSync(path.dirname(outDir), { recursive: true });
    renameSync(staging, outDir);
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
  return manifest;
}

/** Check a backup's files and replayed state against its manifest. */
export function verifyBackup(models: OntologyModel[], backupDir: string): BackupManifest {
  const manifest = JSON.parse(readFileSync(path.join(backupDir, 'manifest.json'), 'utf8')) as BackupManifest;
  if (manifest.format !== BACKUP_FORMAT) throw new Error(`${backupDir}: unknown backup format ${manifest.format}`);
  for (const [id, entry] of Object.entries(manifest.ontologies)) {
    const model = models.find((item) => item.id === id);
    if (!model) throw new Error(`${backupDir}: ontology ${id} is not served by this version`);
    for (const name of ['objects.json', 'edits.jsonl'] as const) {
      const actual = digestOf(readFileSync(path.join(backupDir, id, name)));
      if (actual.sha256 !== entry.files[name].sha256 || actual.bytes !== entry.files[name].bytes) {
        throw new Error(`${backupDir}/${id}/${name}: sha256 ${actual.sha256} does not match the manifest ${entry.files[name].sha256}`);
      }
    }
    const store = replay(model, backupDir);
    if (store.seq !== entry.headSeq) throw new Error(`${id}: replay ends at sequence ${store.seq}, manifest says ${entry.headSeq}`);
    const rowCount = store.count();
    const state = matchingStateSha256(store, entry);
    if (rowCount !== entry.rowCount || !state.matched) {
      throw new Error(`${id}: replayed state (${rowCount} rows, ${state.stateSha256}) does not match the manifest (${entry.rowCount} rows, ${entry.stateSha256}, digest version ${entry.stateDigestVersion ?? 1})`);
    }
  }
  return manifest;
}

export interface RestoreResult { ontology: string; rowCount: number; stateSha256: string; headSeq: number; movedAside: string | null }

/**
 * Restore a verified backup into `dataDir`. An ontology directory that already
 * holds a snapshot is refused unless `replace` is set, in which case it is
 * renamed aside (never deleted). The restored directory is replayed and
 * checked against the manifest before this returns.
 */
export function restoreStores(models: OntologyModel[], backupDir: string, dataDir: string, { replace = false } = {}): RestoreResult[] {
  const manifest = verifyBackup(models, backupDir);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const occupied = Object.keys(manifest.ontologies).filter((id) => existsSync(path.join(dataDir, id)) && readdirSync(path.join(dataDir, id)).length);
  if (occupied.length && !replace) throw new Error(`${dataDir} already holds ${occupied.join(', ')}; pass --replace to move them aside`);
  const results: RestoreResult[] = [];
  mkdirSync(dataDir, { recursive: true });
  for (const [id, entry] of Object.entries(manifest.ontologies)) {
    const model = models.find((item) => item.id === id)!;
    const target = path.join(dataDir, id);
    const staging = `${target}.restore-${process.pid}`;
    rmSync(staging, { recursive: true, force: true });
    cpSync(path.join(backupDir, id), staging, { recursive: true });
    let movedAside: string | null = null;
    if (existsSync(target)) {
      movedAside = `${target}.pre-restore-${stamp}`;
      renameSync(target, movedAside);
    }
    renameSync(staging, target);
    const store = replay(model, dataDir);
    const rowCount = store.count();
    const state = matchingStateSha256(store, entry);
    if (!state.matched || rowCount !== entry.rowCount || store.seq !== entry.headSeq) {
      throw new Error(`${id}: restored state does not match the manifest`);
    }
    results.push({ ontology: id, rowCount, stateSha256: state.stateSha256, headSeq: store.seq, movedAside });
  }
  return results;
}
