import { readFile } from 'node:fs/promises';
import { releaseProcedureSteps } from './release-procedure.mts';

// One shipment run binds a device and a factory/target build pair. A result
// says whether a procedure step was accepted for that run, which the shared
// observation rows cannot: they mix builds and report what was seen.
export type ReleaseRunRecord =
  | { type: 'run'; runId: string; targetId: string; deviceId: string; factoryBuild: string; targetBuild: string; startedOn: string }
  | { type: 'result'; runId: string; stepId: string; outcome: 'passed' | 'failed' | 'blocked'; scope: string;
      evidence: string; recordedAt: string; recordedBy: string; basis: 'verified' | 'reported'; note?: string }
  // A grant notes that the owner cleared a gate for this run. It is a record, never an authorization.
  | { type: 'grant'; runId: string; resource: string; grantedAt: string; expiresAt?: string; recordedBy: string; note?: string };

const safeId = /^[a-z0-9][a-z0-9-]{0,95}$/;
const stepIds = new Set(releaseProcedureSteps.map(step => step.stepId));
const instant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

export function releaseRunRows(records: ReleaseRunRecord[]) {
  const runs = new Map<string, Extract<ReleaseRunRecord, { type: 'run' }>>();
  const results = [];
  for (const record of records) {
    if (!safeId.test(record.runId)) throw new Error('Invalid release run ID');
    if (record.type === 'grant') continue;
    if (record.type === 'run') {
      if (runs.has(record.runId) || !/^\d{4}-\d{2}-\d{2}$/.test(record.startedOn)) throw new Error('Invalid release run');
      runs.set(record.runId, record);
      continue;
    }
    if (!runs.has(record.runId) || !stepIds.has(record.stepId) || !instant.test(record.recordedAt)
        || !['passed', 'failed', 'blocked'].includes(record.outcome) || !['verified', 'reported'].includes(record.basis)
        || !/^https:\/\//.test(record.evidence)) {
      throw new Error(`Invalid release result for ${record.runId}/${record.stepId}`);
    }
    const { type: _type, note: _note, ...row } = record;
    results.push({ ...row, resultId: `${record.runId}-${record.stepId}-${results.length}` });
  }
  return {
    runs: [...runs.values()].map(({ type: _type, ...row }) => row),
    results,
  };
}

export async function loadReleaseRuns(paths: string[]) {
  const records: ReleaseRunRecord[] = [];
  for (const path of paths) {
    for (const line of (await readFile(path, 'utf8')).split('\n')) {
      if (line.trim()) records.push(JSON.parse(line) as ReleaseRunRecord);
    }
  }
  releaseRunRows(records);
  return records;
}
