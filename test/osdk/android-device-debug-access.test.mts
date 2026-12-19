import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appChecks, coreExperience, deviceInferenceRuns, experienceGaps, findings, humanGates, inferencePath, inferenceRuntimes, modelCandidates, practicalOnDevice, recommendedSetSizeGb, remainingCriticalPath, routes, routesFor, staffPicks, unattendedGaps } from '../../examples/android-os/device-debug-access.mts';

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


test('a staff pick is called practical only when a device run at or above the threshold exists', () => {
  assert.equal(inferenceRuntimes.filter(runtime => runtime.loadsBonsai25 === 'yes').length, 1);
  const practical = deviceInferenceRuns.filter(practicalOnDevice);
  for (const pick of staffPicks) {
    if (pick.state === 'measured-practical') assert.ok(practical.length > 0, pick.role);
  }
});

test('the critical path has no unknown dependency and ends at the loader screen', () => {
  const ids = new Set(inferencePath.tasks.map(task => task.taskId));
  for (const task of inferencePath.tasks) for (const dep of task.dependsOn) assert.ok(ids.has(dep), `${task.taskId}: ${dep}`);
  const path = remainingCriticalPath();
  // The loader screen is blocked and not estimated, so the remaining minutes can be 0.
  assert.ok(path.minutes >= 0);
  assert.equal(path.taskIds.at(-1), 'loader-ui');
});

test('every experience gap names where it is tracked', () => {
  assert.equal(new Set(experienceGaps.map(gap => gap.gapId)).size, experienceGaps.length);
  for (const gap of experienceGaps) for (const key of gap.tracking) assert.match(key, /^[A-Z]+-\d+$/, gap.gapId);
  for (const area of ['text', 'image', 'agent', 'first-screen']) assert.ok(experienceGaps.some(gap => gap.area === area), area);
});

test('the text default is the model that reached a practical speed on the device', () => {
  const pick = staffPicks.find(entry => entry.role === 'text');
  assert.equal(pick?.state, 'measured-practical');
  assert.ok(deviceInferenceRuns.some(run => run.model.includes('2-9B') && practicalOnDevice(run)));
  assert.equal(modelCandidates.find(model => model.role === 'text' && model.recommended)?.repo, 'prism-ml/Ternary-Bonsai-2-9B-gguf');
});

test('both owner defaults are decided and the remaining path is only the loader screen', () => {
  for (const pick of staffPicks) assert.equal(pick.state, 'measured-practical', pick.role);
  assert.deepEqual(remainingCriticalPath().taskIds, ['loader-ui']);
});
