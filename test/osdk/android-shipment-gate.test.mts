import assert from 'node:assert/strict';
import { test } from 'node:test';
import { securityChecks } from '../../examples/android-os/ota-policy.mts';
import { gateCriticalPath, gateItems, gatePath, isClosed, openItems, shipDecision } from '../../examples/android-os/shipment-gate.mts';

test('every gate item is unique and points at OTA checks that exist', () => {
  assert.equal(new Set(gateItems.map(item => item.itemId)).size, gateItems.length);
  const checkIds = new Set(securityChecks.map(check => check.checkId));
  for (const item of gateItems) for (const checkId of item.otaChecks) assert.ok(checkIds.has(checkId), `${item.itemId}: ${checkId}`);
});

test('every OTA check is placed in exactly one gate item, except the VM-only engine checks', () => {
  const placed = gateItems.flatMap(item => item.otaChecks);
  assert.equal(new Set(placed).size, placed.length);
  const missing = securityChecks.map(check => check.checkId).filter(checkId => !placed.includes(checkId));
  assert.deepEqual(missing.sort(), ['engine-payload-key', 'engine-timestamp']);
});

test('what an update cannot repair, and the update path, are never deferred', () => {
  for (const item of gateItems) {
    if (item.reason === 'ota-path' || item.reason === 'reach-feed' || item.reason === 'not-ota-changeable') assert.equal(item.gateClass, 'before-ship', item.itemId);
    if (item.reason === 'remote-fixable') assert.equal(item.gateClass, 'ota-later', item.itemId);
  }
});

test('an item backed by OTA checks is closed only by device verification', () => {
  const byId = new Map(gateItems.map(item => [item.itemId, item]));
  assert.equal(isClosed(byId.get('ota-applies')!), true);
  assert.equal(isClosed(byId.get('ota-rejects-bad')!), true);
  assert.equal(isClosed(byId.get('ota-survives-reboot')!), true);
  assert.equal(isClosed(byId.get('ota-from-feed')!), true);
  assert.equal(isClosed(byId.get('ota-reaches-user')!), false, 'a manual install from the feed does not show unattended delivery');
  assert.equal(isClosed(byId.get('ota-bad-build-falls-back')!), true, 'closed by the 1796450135 run on the device');
  assert.equal(isClosed(byId.get('ota-survives-power-loss')!), true, 'closed by the power cut on the device');
});

test('the decision is hold while a before-ship item is open, and deferred items do not block', () => {
  const decision = shipDecision();
  assert.equal(decision.decision, 'hold');
  assert.deepEqual(decision.blockers, openItems('before-ship').map(item => item.itemId));
  assert.ok(!decision.blockers.includes('ota-from-feed'));
  assert.ok(decision.blockers.includes('ota-reaches-user'));
  assert.ok(!decision.blockers.includes('itonami-signin-off'));
  assert.ok(decision.deferred.includes('itonami-signin-off'));
  assert.ok(!decision.deferred.includes('itonami-crash'), 'fixed on the device with 1796450121');
  for (const itemId of decision.ownerDecisions) assert.ok(decision.blockers.includes(itemId));
});

test('the path closes every open before-ship item and has no unknown or cyclic dependency', () => {
  const taskIds = gatePath.map(task => task.taskId);
  for (const [index, task] of gatePath.entries()) for (const dep of task.dependsOn) assert.ok(taskIds.indexOf(dep) >= 0 && taskIds.indexOf(dep) < index, `${task.taskId} → ${dep}`);
  const closes = new Set(gatePath.flatMap(task => task.closes));
  for (const item of openItems('before-ship')) assert.ok(closes.has(item.itemId), item.itemId);
  const itemIds = new Set(gateItems.map(item => item.itemId));
  for (const itemId of closes) assert.ok(itemIds.has(itemId), itemId);
});

test('the critical path runs from the build through the feed to the fresh-device acceptance', () => {
  const path = gateCriticalPath();
  assert.deepEqual(path.taskIds, ['build-ship-candidate', 'feed-update-on-device', 'fresh-device-acceptance']);
  assert.equal(path.minutes, 200 + 90 + 90);
  assert.deepEqual(path.waitingOnOwner, []);
});
