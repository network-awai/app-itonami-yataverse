import type { LinkPair } from './link-pairs.mts';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import path from 'node:path';
import type { Rows } from './store.mts';

export interface ScenarioFile {
  editHistory?: import('./edit-history.mts').HistoryBlock[];
  actionKeys?: import('./action-idempotency.mts').ActionClaim[];
  version: 1;
  rid: string;
  ontologyId: string;
  ontologyRid: string;
  schema: string;
  branch?: string;
  expiresAt: number;
  baseSeq?: number;
  revision?: string;
  baseLinks?: LinkPair[];
  links?: LinkPair[];
  base: Rows;
  objects: Rows;
}

const scenarioFileName = /^ri\.actions\.\.scenario\.[a-f0-9-]{36}\.json$/;

function isRows(value: unknown): value is Rows {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.values(value).every(Array.isArray);
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException).code;
}

function removeEmptyDirectory(dir: string): void {
  try {
    rmdirSync(dir);
  } catch (error) {
    // Another writer may already have taken ownership after the old marker was removed.
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(errorCode(error) ?? '')) throw error;
  }
}

function removeDeadWriter(directory: string): void {
  let entries: string[];
  try {
    entries = readdirSync(directory);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return;
    throw error;
  }
  if (entries.length === 0) {
    removeEmptyDirectory(directory);
    return;
  }
  if (entries.length !== 1 || !/^owner-[a-f0-9-]{36}$/.test(entries[0])) {
    throw new Error('OSDK Scenario writer directory has an unrecognized owner');
  }
  const marker = path.join(directory, entries[0]);
  let owner: { pid: number; host: string };
  try {
    owner = JSON.parse(readFileSync(marker, 'utf8'));
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return;
    throw error;
  }
  if (!Number.isSafeInteger(owner?.pid) || owner.pid <= 0 || owner.host !== hostname()) {
    throw new Error('OSDK Scenario writer belongs to an unknown process or host');
  }
  try {
    process.kill(owner.pid, 0);
  } catch (error) {
    if (errorCode(error) !== 'ESRCH') throw error;
    // Remove only the unique stale marker, even if two startups race recovery.
    rmSync(marker, { force: true });
    removeEmptyDirectory(directory);
    return;
  }
  throw new Error('OSDK Scenario data directory is already in use by a running server');
}

/** Publish the owner marker and directory together using a same-volume rename. */
function acquireWriter(root: string): () => void {
  const directory = path.join(root, 'writer');
  const staging = mkdtempSync(path.join(root, '.writer-'));
  const marker = `owner-${randomUUID()}`;
  try {
    writeFileSync(path.join(staging, marker), JSON.stringify({ pid: process.pid, host: hostname() }), { mode: 0o600 });
    for (;;) {
      try {
        renameSync(staging, directory);
        break;
      } catch (error) {
        if (!['EEXIST', 'ENOTEMPTY'].includes(errorCode(error) ?? '')) throw error;
        removeDeadWriter(directory);
      }
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  return () => {
    rmSync(path.join(directory, marker), { force: true });
    removeEmptyDirectory(directory);
  };
}

export function acquireOntologyWriter(dataDir: string): () => void {
  const root = path.join(dataDir, '.ontology-scenarios');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  return acquireWriter(root);
}

export class ScenarioFiles {
  readonly #directory: string;
  readonly #release: () => void;

  constructor(dataDir: string, profile: 'full' | 'resident') {
    const root = path.join(dataDir, '.ontology-scenarios');
    this.#directory = path.join(root, profile);
    mkdirSync(this.#directory, { recursive: true, mode: 0o700 });
    this.#release = acquireOntologyWriter(dataDir);
  }

  *read(): Iterable<ScenarioFile> {
    for (const name of readdirSync(this.#directory)) {
      if (!scenarioFileName.test(name)) continue;
      const file = path.join(this.#directory, name);
      const saved = JSON.parse(readFileSync(file, 'utf8')) as ScenarioFile;
      if (saved?.version !== 1 || `${saved.rid}.json` !== name || typeof saved.ontologyId !== 'string'
        || typeof saved.ontologyRid !== 'string' || typeof saved.schema !== 'string'
        || !Number.isSafeInteger(saved.expiresAt) || (saved.branch !== undefined && typeof saved.branch !== 'string')
        || (saved.baseSeq !== undefined && (!Number.isSafeInteger(saved.baseSeq) || saved.baseSeq < 0))
        || (saved.revision !== undefined && typeof saved.revision !== 'string')
        || !isRows(saved.base) || !isRows(saved.objects)) {
        throw new Error(`Invalid OSDK Scenario file ${name}`);
      }
      if (saved.expiresAt > Date.now()) yield saved;
      else rmSync(file);
    }
  }

  write(scenario: ScenarioFile): void {
    const file = path.join(this.#directory, `${scenario.rid}.json`);
    const temp = path.join(this.#directory, `.snapshot-${randomUUID()}`);
    try {
      writeFileSync(temp, JSON.stringify(scenario), { flag: 'wx', flush: true, mode: 0o600 });
      renameSync(temp, file);
    } catch (error) {
      rmSync(temp, { force: true });
      throw error;
    }
  }

  delete(rid: string): void {
    rmSync(path.join(this.#directory, `${rid}.json`), { force: true });
  }

  close(): void {
    this.#release();
  }
}
