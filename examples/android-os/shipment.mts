import { readFileSync } from 'node:fs';
import type { OntologyModel } from '../../src/osdk/model.mts';
import { startAndroidCatalog } from './build.mts';
import { releaseCaptureRows, type ReleaseCapture } from './release-capture.mts';
import { shipmentRows } from './shipment-data.mts';
import { signingSessionRows, type SigningSession } from './signing-sessions.mts';
export { shipmentObservedOn } from './shipment-data.mts';

export const shipmentModel: OntologyModel = JSON.parse(readFileSync(
  new URL('./shipment.model.json', import.meta.url), 'utf8',
));

export function startShipmentCatalog(
  directory: string,
  captures: ReleaseCapture[] = [],
  signingSessions: SigningSession[] = [],
) {
  const captured = releaseCaptureRows(captures);
  return startAndroidCatalog(directory, shipmentModel, {
    ...shipmentRows,
    AndroidSigningSession: signingSessionRows(signingSessions, shipmentRows.AndroidSigningBaseline),
    AndroidReleaseAttempt: [...shipmentRows.AndroidReleaseAttempt, ...captured.attempts],
    AndroidReleaseMeasurement: [...shipmentRows.AndroidReleaseMeasurement, ...captured.measurements],
  });
}
