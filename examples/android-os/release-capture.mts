import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { releaseConfigurations, releaseStages } from './release-operations.mts';

export type ReleaseCapture = {
  attemptId: string;
  releaseId: string;
  stageId: string;
  configurationId: string;
  scope: 'product' | 'development' | 'fixture';
  workload: string;
  inputSha256: string;
  recordedAt: string;
  status: 'succeeded' | 'failed';
  durationMs: number;
  queueMs?: number;
};

const safeId = /^[a-z0-9][a-z0-9-]{0,95}$/;
const stageIds = new Set(releaseStages.map(row => row.stageId));
const configurations = new Set(releaseConfigurations.map(row => row.configurationId));
const milliseconds = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function validate(capture: ReleaseCapture) {
  if (![capture.attemptId, capture.releaseId, capture.workload].every(value => typeof value === 'string' && safeId.test(value))
      || !['product', 'development', 'fixture'].includes(capture.scope)
      || !stageIds.has(capture.stageId) || !configurations.has(capture.configurationId)
      || typeof capture.inputSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(capture.inputSha256)
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(capture.recordedAt)
      || !Number.isFinite(Date.parse(capture.recordedAt)) || !['succeeded', 'failed'].includes(capture.status)
      || !milliseconds(capture.durationMs) || (capture.queueMs !== undefined && !milliseconds(capture.queueMs))) {
    throw new Error('Invalid release observation');
  }
}

export function releaseCaptureRows(captures: ReleaseCapture[]) {
  for (const capture of captures) validate(capture);
  return {
    attempts: captures.map(capture => ({
      attemptId: capture.attemptId, releaseId: capture.releaseId, stageId: capture.stageId,
      configurationId: capture.configurationId, workload: capture.workload, scope: capture.scope,
      inputIdentity: `sha256:${capture.inputSha256}`, recordedAt: capture.recordedAt, status: capture.status,
      sourceId: 'awai-release-timing', outcome: capture.status === 'succeeded' ? '子プロセス正常終了' : '子プロセス異常終了',
    })),
    measurements: captures.flatMap(capture => [
      { measurementId: `${capture.attemptId}-duration`, attemptId: capture.attemptId,
        metric: 'run-duration', value: capture.durationMs, unit: 'ms' },
      ...(capture.queueMs === undefined ? [] : [{
        measurementId: `${capture.attemptId}-queue`, attemptId: capture.attemptId,
        metric: 'queue-duration', value: capture.queueMs, unit: 'ms',
      }]),
    ]),
  };
}

export async function loadReleaseCaptures(paths: string[]) {
  const captures: ReleaseCapture[] = await Promise.all(paths.map(async path =>
    JSON.parse(await readFile(path, 'utf8')) as ReleaseCapture));
  for (const capture of captures) validate(capture);
  return captures;
}

async function captureCommand(args: string[]) {
  const separator = args.indexOf('--');
  if (separator !== 8 || !args[separator + 1]) {
    throw new Error('Usage: capture <file> <attempt> <release> <stage> <configuration> <product|development|fixture> <workload> <input-sha256> -- <command> [arguments]');
  }
  const [file, attemptId, releaseId, stageId, configurationId, scope, workload, inputSha256] = args;
  const capture: ReleaseCapture = {
    attemptId, releaseId, stageId, configurationId, scope: scope as ReleaseCapture['scope'], workload, inputSha256,
    status: 'failed', durationMs: 0, recordedAt: new Date().toISOString(),
  };
  validate(capture);
  const queuedAt = process.env.AWAI_RELEASE_QUEUED_AT;
  if (queuedAt !== undefined) {
    const queuedAtMs = Date.parse(queuedAt);
    if (!Number.isFinite(queuedAtMs) || queuedAtMs > Date.now()) throw new Error('Invalid queued timestamp');
    capture.queueMs = Date.now() - queuedAtMs;
  }
  const started = performance.now();
  const status = await new Promise<number>(resolve => {
    const child = spawn(args[separator + 1], args.slice(separator + 2), { stdio: 'inherit' });
    child.once('error', () => resolve(1));
    child.once('close', (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
  capture.durationMs = Math.round(performance.now() - started);
  capture.recordedAt = new Date().toISOString();
  capture.status = status === 0 ? 'succeeded' : 'failed';
  await writeFile(file, JSON.stringify(capture) + '\n', { mode: 0o600, flag: 'wx' });
  process.exitCode = status;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await captureCommand(process.argv.slice(2));
}
