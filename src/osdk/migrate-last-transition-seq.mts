// One-time fill of lastTransitionSeq (Kanji #512) for jobs stored before the
// guarded transition actions existed. The guards compare seq against the
// job's lastTransitionSeq and fail closed on null, so every guarded
// transition of such a job is rejected until it is filled.
//
// Rule, per job without lastTransitionSeq: the highest seq among the job's
// transitions, or 0 when it has none. KanjiJob.updatedAt, when missing, is
// the `at` of that same transition. A value that is already present is never
// changed, so a second run plans nothing. Rows are only modified, never
// added or deleted. Any job whose state differs from its last transition's
// toState, or whose highest seq is ambiguous, stops the whole migration.
import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { backupStores } from './backup.mts';
import type { OntologyModel } from './model.mts';
import { OntologyStore, type Edit, type Row } from './store.mts';

export interface JobSpec { ontology: string; jobType: string; transitionType: string; fillUpdatedAt: boolean }

export const JOB_SPECS: JobSpec[] = [
  { ontology: 'pc-7735hs-shipment', jobType: 'KanjiJob', transitionType: 'KanjiJobTransition', fillUpdatedAt: true },
  { ontology: 'storage-worktree', jobType: 'CapacityRecoveryJob', transitionType: 'CapacityJobTransition', fillUpdatedAt: false },
];

export interface JobChange {
  jobId: string;
  state: unknown;
  before: { lastTransitionSeq: unknown; updatedAt?: unknown };
  after: { lastTransitionSeq: number; updatedAt?: unknown };
}

export interface OntologyPlan {
  ontology: string;
  jobType: string;
  jobs: number;
  transitions: number;
  unchanged: number;
  changes: JobChange[];
  mismatches: string[];
}

/** Plan the fill for one loaded store; does not write. */
export function planStore(store: OntologyStore, spec: JobSpec): OntologyPlan {
  const jobs = store.all(spec.jobType);
  const last = new Map<string, Row[]>();
  for (const t of store.all(spec.transitionType)) {
    const id = String(t.jobId);
    const top = last.get(id);
    if (!top || (t.seq as number) > (top[0].seq as number)) last.set(id, [t]);
    else if (t.seq === top[0].seq) top.push(t);
  }
  const mismatches: string[] = [];
  const changes: JobChange[] = [];
  let unchanged = 0;
  for (const job of jobs) {
    const id = String(job.jobId);
    const tops = last.get(id);
    if (tops) {
      const toStates = new Set(tops.map((t) => t.toState));
      if (toStates.size > 1) mismatches.push(`${id}: ${tops.length} transitions share the highest seq ${tops[0].seq} with different toState`);
      else if (tops[0].toState !== job.state) mismatches.push(`${id}: state ${job.state} but last transition (seq ${tops[0].seq}) has toState ${tops[0].toState}`);
    }
    const seq = tops ? (tops[0].seq as number) : 0;
    const fillSeq = job.lastTransitionSeq == null;
    const fillAt = spec.fillUpdatedAt && job.updatedAt == null && tops !== undefined && tops[0].at != null;
    if (!fillSeq && !fillAt) { unchanged += 1; continue; }
    changes.push({
      jobId: id,
      state: job.state,
      before: { lastTransitionSeq: job.lastTransitionSeq ?? null, ...(spec.fillUpdatedAt ? { updatedAt: job.updatedAt ?? null } : {}) },
      after: { lastTransitionSeq: fillSeq ? seq : (job.lastTransitionSeq as number), ...(spec.fillUpdatedAt ? { updatedAt: fillAt ? tops![0].at : job.updatedAt ?? null } : {}) },
    });
  }
  return { ontology: spec.ontology, jobType: spec.jobType, jobs: jobs.length, transitions: store.all(spec.transitionType).length, unchanged, changes, mismatches };
}

export function editsFor(plan: OntologyPlan): Edit[] {
  return plan.changes.map((change) => {
    const values: Row = {};
    if (change.before.lastTransitionSeq == null) values.lastTransitionSeq = change.after.lastTransitionSeq;
    if ('updatedAt' in change.before && change.before.updatedAt == null && change.after.updatedAt != null) values.updatedAt = change.after.updatedAt;
    return { type: 'modifyObject', objectType: plan.jobType, primaryKey: change.jobId, values };
  });
}

export interface MigrationResult { apply: boolean; plans: OntologyPlan[]; changed: number; written: Array<{ ontology: string; seq: number; rows: number }> }

/**
 * Plan (and with `apply`, write) the fill over a stopped data directory.
 * Every ontology is planned before anything is written; a mismatch anywhere
 * throws before any write.
 */
export function migrateLastTransitionSeq(models: OntologyModel[], dataDir: string, { apply = false } = {}): MigrationResult {
  const loaded: Array<{ spec: JobSpec; store: OntologyStore; plan: OntologyPlan }> = [];
  for (const spec of JOB_SPECS) {
    const model = models.find((m) => m.id === spec.ontology);
    if (!model) throw new Error(`model ${spec.ontology} is not loaded`);
    if (!model.objectTypes[spec.jobType]?.properties.lastTransitionSeq) throw new Error(`${spec.ontology}.${spec.jobType} has no lastTransitionSeq; compile the guarded models first`);
    if (!existsSync(path.join(dataDir, spec.ontology, 'objects.json'))) continue;
    const store = new OntologyStore(model, dataDir);
    store.load({ readOnly: true });
    loaded.push({ spec, store, plan: planStore(store, spec) });
  }
  const mismatches = loaded.flatMap(({ plan }) => plan.mismatches.map((m) => `${plan.ontology}/${m}`));
  if (mismatches.length) {
    const error = new Error(`${mismatches.length} jobs do not match their last transition; nothing was written:\n  ${mismatches.join('\n  ')}`);
    (error as Error & { mismatches?: string[] }).mismatches = mismatches;
    throw error;
  }
  const written: MigrationResult['written'] = [];
  if (apply) {
    for (const { store, plan } of loaded) {
      const edits = editsFor(plan);
      if (!edits.length) continue;
      store.commitSnapshot(edits);
      written.push({ ontology: plan.ontology, seq: store.seq, rows: edits.length });
    }
  }
  return { apply, plans: loaded.map(({ plan }) => plan), changed: loaded.reduce((n, { plan }) => n + plan.changes.length, 0), written };
}

/** True when anything accepts (or holds) a TCP connection on 127.0.0.1:port. */
export function listening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.setTimeout(1000);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('timeout', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

export interface RunOptions { apply?: boolean; port: number; backupOut?: string; log?: (line: string) => void }

/**
 * The command: a dry run by default. With `apply`, refuse while the port has
 * a listener, plan (a mismatch stops here), back up when anything will
 * change, check the port again, then write.
 */
export async function runMigration(models: OntologyModel[], dataDir: string, options: RunOptions): Promise<MigrationResult & { backup: string | null }> {
  const log = options.log ?? (() => {});
  let backup: string | null = null;
  if (options.apply) {
    if (await listening(options.port)) throw new Error(`something listens on 127.0.0.1:${options.port}; stop the server (ops/launchd/osdk-resident.sh unload) before --apply`);
    if (migrateLastTransitionSeq(models, dataDir).changed === 0) {
      log('nothing to change; no backup taken');
    } else {
      backup = path.resolve(options.backupOut ?? `${dataDir}-backups/${new Date().toISOString().replace(/[:.]/g, '-')}`);
      backupStores(models, dataDir, backup);
      log(`backup: ${backup}`);
      if (await listening(options.port)) throw new Error(`a server started on 127.0.0.1:${options.port} during the backup; nothing was written`);
    }
  }
  return { ...migrateLastTransitionSeq(models, dataDir, { apply: options.apply }), backup };
}
