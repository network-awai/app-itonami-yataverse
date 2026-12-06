import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findings, routes, routesFor, unattendedGaps } from '../../examples/android-os/device-debug-access.mts';

test('every blocker named by a route is a recorded finding', () => {
  const ids = new Set(findings.map(finding => finding.findingId));
  for (const route of routes) {
    for (const blocker of route.blockedBy) assert.ok(ids.has(blocker), `${route.routeId}: ${blocker}`);
    assert.equal(route.state === 'blocked', route.blockedBy.length > 0, route.routeId);
  }
  assert.equal(new Set(routes.map(route => route.routeId)).size, routes.length);
  assert.equal(ids.size, findings.length);
});

test('both images can be OTA-debugged without a person', () => {
  assert.deepEqual(unattendedGaps('release'), []);
  assert.deepEqual(unattendedGaps('lab'), []);
});

test('blocked routes are never offered', () => {
  // Wireless debugging is offered once the Wi-Fi finding no longer blocks it, but only with a person present.
  assert.deepEqual(routesFor('transfer-ota', 'release').map(route => route.routeId), ['browser-download-ota', 'adb-wireless-debugging']);
  assert.deepEqual(routesFor('transfer-ota', 'release', true).map(route => route.routeId), ['browser-download-ota']);
  assert.deepEqual(routesFor('transfer-ota', 'lab', true).map(route => route.routeId), ['adb-tcp-lab']);
  assert.deepEqual(routesFor('read-logs', 'release', true).map(route => route.routeId), ['bugreport-upload']);
});
