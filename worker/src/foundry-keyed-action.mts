import { duplicateAction, type ActionClaim, type ActionKey } from '../../src/osdk/action-idempotency.mts';
import { StoreError } from '../../src/osdk/store.mts';
import type { ScenarioRevisions } from './foundry-scenarios.mts';

const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'ActionExecutionUnavailable');

// Call only after authorization, against the same coordinator that commits edits.
export async function runKeyedAction(
  revisions: ScenarioRevisions | undefined, target: string, key: ActionKey,
  execute: (claim: ActionClaim) => Promise<Response>,
): Promise<Response> {
  const owner = revisions?.getByName(target);
  if (!owner?.reserveAction || !owner.settleAction) throw unavailable();
  const reservation = await owner.reserveAction(key.digest).catch(() => { throw unavailable(); });
  if (reservation.state !== 'reserved') {
    throw duplicateAction(key.key, reservation.id, reservation.state === 'completed');
  }
  const claim = { digest: key.digest, id: reservation.id };
  let success = false;
  try {
    const response = await execute(claim);
    // Invalid validation results are HTTP 200 too. Empty valid writes do
    // not produce a revision, so complete those via the coordinator here.
    const result = await response.json() as { validation?: { result: string } };
    success = response.ok && result.validation?.result === 'VALID';
    const headers = new Headers(response.headers);
    headers.delete('content-length');
    return Response.json(success ? { ...result, operationId: claim.id } : result, { status: response.status, headers });
  } finally {
    const settled = await owner.settleAction(claim, success).catch(() => false);
    if (success && !settled) throw unavailable();
  }
}
