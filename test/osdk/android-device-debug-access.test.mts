import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appChecks, coreExperience, findings, humanGates, modelCandidates, recommendedSetSizeGb, routes, routesFor, unattendedGaps } from '../../examples/android-os/device-debug-access.mts';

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
  // A full OTA cycle ran over wireless adb alone, so it is offered next to the wired browser route.
  assert.deepEqual(routesFor('transfer-ota', 'release').map(route => route.routeId), ['browser-download-ota', 'adb-wireless-debugging']);
  assert.deepEqual(routesFor('transfer-ota', 'release', true).map(route => route.routeId), ['browser-download-ota', 'adb-wireless-debugging']);
  assert.deepEqual(routesFor('apply-ota', 'release', true).map(route => route.routeId), ['updater-local-install', 'adb-wireless-debugging']);
  assert.deepEqual(routesFor('transfer-ota', 'lab', true).map(route => route.routeId), ['adb-tcp-lab']);
  assert.deepEqual(routesFor('read-logs', 'release', true).map(route => route.routeId), ['bugreport-upload', 'adb-wireless-debugging']);
  assert.deepEqual(routesFor('run-shell', 'release', true).map(route => route.routeId), ['adb-wireless-debugging']);
});

test('app checks name a build and keep unrun steps visible', () => {
  for (const check of appChecks) assert.match(check.build, /^\d{10}$/, check.step);
  assert.ok(appChecks.some(check => check.result === 'not-run'));
  assert.equal(appChecks.filter(check => check.result === 'fails').length, 0);
});

test('the core experience lists every step and claims acceptance only with device evidence', () => {
  assert.equal(new Set(coreExperience.map(step => step.stepId)).size, coreExperience.length);
  assert.equal(coreExperience.length, 9);
  for (const step of coreExperience) {
    if (step.state === 'accepted-on-device') assert.equal(step.basis, 'observed-device', step.stepId);
  }
});

test('signing stays an owner decision and no gate is called removed without device evidence', () => {
  assert.equal(humanGates.find(gate => gate.gateId === 'ota-signing')?.state, 'owner-decision');
  for (const gate of humanGates) {
    if (gate.state === 'removed') assert.equal(gate.basis, 'observed-device', gate.gateId);
  }
});

test('the recommended model set covers every role once and fits the free memory after boot', () => {
  const roles = modelCandidates.filter(model => model.recommended).map(model => model.role).sort();
  assert.deepEqual(roles, ['image', 'speech-to-text', 'text', 'text-to-speech']);
  assert.ok(recommendedSetSizeGb() < 20.9, String(recommendedSetSizeGb()));
});

