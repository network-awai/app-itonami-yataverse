import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cometOperations, fiveMinuteSetupProven, fleetBlockers, fleetStages, measuredStages, openBlockers, personSeconds, securityRules, surfaces, targetTotalSeconds } from '../../examples/android-os/comet-kvm.mts';

test('every surface confirms disruptive operations, and every operation has a unique id', () => {
  assert.deepEqual(surfaces.map(s => s.surfaceId).sort(), ['acp', 'cli', 'mcp']);
  for (const surface of surfaces) assert.ok(surface.disruptiveConfirmation.length > 0, surface.surfaceId);
  assert.equal(new Set(cometOperations.map(o => o.operationId)).size, cometOperations.length);
  for (const id of ['reboot', 'boot-menu', 'media-upload', 'media-connect', 'atx-power']) {
    assert.equal(cometOperations.find(o => o.operationId === id)?.operationClass, 'disruptive', id);
  }
});

test('an operation is called working on the Comet Q only with a device observation', () => {
  for (const operation of cometOperations) {
    if (operation.state === 'works-on-comet-q') assert.equal(operation.basis, 'observed-device', operation.operationId);
  }
  assert.ok(securityRules.some(rule => rule.ruleId === 'tls-pin'));
});

test('the fleet plan fits five minutes on paper and keeps the person part small', () => {
  assert.ok(targetTotalSeconds() <= 300, String(targetTotalSeconds()));
  assert.ok(personSeconds() <= 60, String(personSeconds()));
  assert.equal(new Set(fleetStages.map(s => s.stageId)).size, fleetStages.length);
});

test('blockers are recorded, owner decisions are visible, and nothing is called proven without measurements', () => {
  const ids = new Set(fleetBlockers.map(b => b.blockerId));
  for (const s of fleetStages) {
    for (const blocker of s.blockedBy) assert.ok(ids.has(blocker), `${s.stageId}: ${blocker}`);
    assert.equal(s.state === 'ready', s.blockedBy.length === 0, s.stageId);
  }
  assert.deepEqual(openBlockers().map(b => b.blockerId).sort(), [...ids].sort());
  assert.ok(fleetBlockers.some(b => b.needsOwner));
  assert.deepEqual(measuredStages(), []);
  assert.equal(fiveMinuteSetupProven(), false);
});
