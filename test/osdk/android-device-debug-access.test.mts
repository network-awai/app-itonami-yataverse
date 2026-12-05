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

test('the release image cannot be OTA-debugged without a person; the lab image can', () => {
  assert.deepEqual(unattendedGaps('release'), ['read-logs', 'transfer-ota']);
  assert.deepEqual(unattendedGaps('lab'), []);
});

test('blocked routes are never offered', () => {
  const transfer = routesFor('transfer-ota', 'release').map(route => route.routeId);
  assert.deepEqual(transfer, ['browser-download-ota']);
  assert.deepEqual(routesFor('transfer-ota', 'lab', true).map(route => route.routeId), ['adb-tcp-lab']);
});
