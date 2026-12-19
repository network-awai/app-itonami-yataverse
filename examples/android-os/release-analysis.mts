import { pathToFileURL } from 'node:url';
import { shipmentRows } from './shipment-data.mts';
import { loadReleaseCaptures, releaseCaptureRows, type ReleaseCapture } from './release-capture.mts';
import { osOtaSigningGate, osOtaSigningStages } from './release-operations.mts';

function median(values: number[]) {
  values.sort((left, right) => left - right);
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

export function analyzeRelease(releaseId: string, captures: ReleaseCapture[] = []) {
  const captured = releaseCaptureRows(captures);
  const records = [...shipmentRows.AndroidReleaseAttempt, ...captured.attempts].filter(attempt => attempt.releaseId === releaseId);
  const attempts = new Map(records.map(attempt => [attempt.attemptId, attempt]));
  if (attempts.size !== records.length) throw new Error('Duplicate release attempt ID');
  const measurements = [...shipmentRows.AndroidReleaseMeasurement, ...captured.measurements];

  const comparable = new Map<string, {
    scope: string; stageId: string; workload: string; inputIdentity: string; metric: string;
    samples: Map<string, number[]>;
  }>();
  for (const measurement of measurements) {
    const attempt = attempts.get(measurement.attemptId);
    if (!attempt || attempt.status !== 'succeeded' || measurement.metric !== 'run-duration') continue;
    const { scope, stageId, workload, inputIdentity, configurationId } = attempt;
    const key = JSON.stringify([scope, stageId, workload, inputIdentity, measurement.metric]);
    const group = comparable.get(key) ?? { scope, stageId, workload, inputIdentity, metric: measurement.metric,
      samples: new Map<string, number[]>() };
    const durations = group.samples.get(configurationId) ?? [];
    durations.push(measurement.value);
    group.samples.set(configurationId, durations);
    comparable.set(key, group);
  }
  const observations = [...attempts.values()].map(attempt => ({
    ...attempt,
    measurements: measurements.filter(row => row.attemptId === attempt.attemptId),
  }));
  return {
    releaseId,
    osOtaSigningGates: osOtaSigningStages.map(stageId => osOtaSigningGate(stageId, releaseId, records)),
    stages: shipmentRows.AndroidReleaseStage.map(stage => ({
      ...stage,
      productAttemptCount: observations.filter(row => row.stageId === stage.stageId && row.scope === 'product').length,
    })),
    configurations: shipmentRows.AndroidReleaseConfiguration,
    observations,
    comparisons: [...comparable.values()].map(({ samples, ...group }) => ({
      ...group,
      configurations: [...samples].map(([configurationId, durations]) => ({
        configurationId, sampleCount: durations.length, medianMs: median(durations),
      })).sort((left, right) => left.medianMs - right.medianMs),
    })),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , releaseId = '7735hs-1796262941', ...paths] = process.argv;
  console.log(JSON.stringify(analyzeRelease(releaseId, await loadReleaseCaptures(paths)), null, 2));
}
