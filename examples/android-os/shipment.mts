import { readFileSync } from 'node:fs';
import type { OntologyModel } from '../../src/osdk/model.mts';
import { startAndroidCatalog } from './build.mts';
import { releaseCaptureRows, type ReleaseCapture } from './release-capture.mts';
import { releaseRunRows, type ReleaseRunRecord } from './release-run.mts';
import { shipmentRows } from './shipment-data.mts';
export { shipmentObservedOn } from './shipment-data.mts';

export const shipmentModel: OntologyModel = JSON.parse(readFileSync(
  new URL('./shipment.model.json', import.meta.url), 'utf8',
));

export function startShipmentCatalog(directory: string, captures: ReleaseCapture[] = [], runRecords: ReleaseRunRecord[] = []) {
  const captured = releaseCaptureRows(captures);
  const recorded = releaseRunRows(runRecords);
  return startAndroidCatalog(directory, shipmentModel, {
    ...shipmentRows,
    AndroidReleaseAttempt: [...shipmentRows.AndroidReleaseAttempt, ...captured.attempts],
    AndroidReleaseMeasurement: [...shipmentRows.AndroidReleaseMeasurement, ...captured.measurements],
    AndroidReleaseRun: recorded.runs,
    AndroidReleaseProcedureResult: recorded.results,
  });
}
