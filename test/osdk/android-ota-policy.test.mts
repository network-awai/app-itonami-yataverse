import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  automaticMaintenance, checksIn, deviceReadings, documentMismatches, ownerDecisions, securityChecks,
  otaPolicyCheckpoints, otaPolicySourceId, otaPolicySources, signedReleases,
  semiForcedBlockers, semiForcedPolicy, semiForcedReady, signingDelegation, unattendedSigningFor,
} from '../../examples/android-os/ota-policy.mts';

test('every check states where it was seen and what is left', () => {
  assert.equal(new Set(securityChecks.map(check => check.checkId)).size, securityChecks.length);
  for (const check of securityChecks) {
    assert.ok(check.result && check.evidence, check.checkId);
    // A device claim needs a device observation, and a VM claim a VM run.
    if (check.state === 'device-verified') assert.equal(check.basis, 'observed-device', check.checkId);
    if (check.state === 'vm-verified') assert.equal(check.basis, 'observed-vm', check.checkId);
    // Anything short of a clean device result names the issue that would finish it.
    if (check.state !== 'device-verified') assert.match(check.tracker, /^AWAI-\d+$/, check.checkId);
  }
});

test('VM results are not counted as device results', () => {
  assert.deepEqual(checksIn('device-verified').map(check => check.checkId), 
    ['verified-boot', 'ota-apply', 'feed-install', 'reject-unsigned', 'reject-wrong-key', 'reject-tampered', 'accept-product-signed',
      'reject-downgrade', 'boot-fallback', 'interrupted-update', 'power-loss-update']);
  assert.deepEqual(checksIn('vm-verified').map(check => check.checkId), ['engine-payload-key', 'engine-timestamp']);
  assert.deepEqual(checksIn('missing').map(check => check.checkId),
    ['same-build-install', 'auto-resume', 'feed-signature', 'manifest-on-device', 'package-url-digest', 'build-path-pins']);
});

test('rejections seen on the device name the Updater check, not update_engine', () => {
  const result = (checkId: string) => securityChecks.find(item => item.checkId === checkId)?.result ?? '';
  assert.match(result('reject-unsigned'), /Verification failed/);
  assert.match(result('reject-wrong-key'), /Verification failed/);
  assert.match(result('reject-downgrade'), /older than the installed system/);
  assert.match(result('reject-tampered'), /Verification failed/);
  // The update_engine checks behind them were never reached on the device.
  for (const checkId of ['engine-payload-key', 'engine-timestamp']) {
    assert.notEqual(securityChecks.find(item => item.checkId === checkId)?.state, 'device-verified', checkId);
  }
});

test('the device is a locked user build with no downgrade opt-in', () => {
  const value = (key: string) => deviceReadings.find(reading => reading.key === key)?.value;
  assert.equal(value('ro.build.type'), 'user');
  assert.equal(value('ro.boot.verifiedbootstate'), 'green');
  assert.equal(value('ro.boot.vbmeta.device_state'), 'locked');
  assert.equal(value('ro.ota.allow_downgrade'), '(unset)');
  assert.doesNotMatch(value('updater-feed-url') ?? '', /https?:\/\//);
});

test('today there is no prompt, deferral, deadline or mandatory update', () => {
  const today = (topic: string) => automaticMaintenance.find(item => item.topic === topic)?.today ?? '';
  assert.match(today('既定値'), /^オフ/);
  assert.match(today('通知・延期・期限'), /^無い/);
  assert.match(today('必須・最低版'), /^無い/);
});

test('semi-forced OTA is not ready, and each missing rule has an issue', () => {
  assert.equal(semiForcedReady(), false);
  const ids = new Set(semiForcedPolicy.map(rule => rule.ruleId));
  assert.equal(ids.size, semiForcedPolicy.length);
  for (const rule of semiForcedPolicy) {
    assert.match(rule.tracker, /^AWAI-\d+$/, rule.ruleId);
    for (const dependency of rule.dependsOn) assert.ok(ids.has(dependency), `${rule.ruleId}: ${dependency}`);
  }
  // Only the downgrade rule holds today; a deadline or a mandatory flag must not ship unsigned.
  assert.deepEqual(semiForcedPolicy.filter(rule => rule.implemented).map(rule => rule.ruleId), ['no-downgrade']);
  for (const ruleId of ['deferrable-reboot', 'minimum-version', 'staged-rollout']) {
    assert.ok(semiForcedPolicy.find(rule => rule.ruleId === ruleId)?.dependsOn.includes('signed-policy-fields'), ruleId);
  }
  assert.ok(semiForcedBlockers().includes('check:feed-signature'));
  assert.ok(semiForcedBlockers().includes('policy:deadline-reboot'));
});

test('owner decisions and document mismatches point at issues', () => {
  assert.equal(new Set(ownerDecisions.map(decision => decision.decisionId)).size, ownerDecisions.length);
  for (const decision of ownerDecisions) assert.match(decision.tracker, /^AWAI-\d+$/, decision.decisionId);
  for (const rule of semiForcedPolicy.filter(item => item.ownerDecision)) {
    assert.ok(ownerDecisions.some(decision => decision.tracker === rule.tracker) || rule.tracker === 'AWAI-2982', rule.ruleId);
  }
  assert.equal(documentMismatches.length, 2);
  for (const mismatch of documentMismatches) assert.equal(mismatch.tracker, 'AWAI-4297');
});

test('the OTA and AVB keys are delegated after the owner setup, and the other keys are not', () => {
  const delegated = signingDelegation.keys.filter(key => key.state === 'delegated-tooling-ready').map(key => key.keyId);
  assert.deepEqual(delegated, ['ota-release', 'avb-release']);
  assert.equal(signingDelegation.ownerSetupDone, true);
  assert.equal(unattendedSigningFor(['ota-release', 'avb-release']), true);
  assert.equal(unattendedSigningFor(['ota-release', 'release-manifest']), false);
  assert.match(signingDelegation.firstUse, /1796450120/);
  // The manifest and UEFI keys stay with the owner whatever the setup state.
  for (const keyId of ['release-manifest', 'uefi-pk']) {
    assert.equal(signingDelegation.keys.find(key => key.keyId === keyId)?.state, 'owner-approval-each-time', keyId);
  }
  assert.ok(signingDelegation.notCovered.includes('顧客向けの配信の公開'));
});

test('an interrupted update recovers on the device only when a person retries it', () => {
  const check = (checkId: string) => securityChecks.find(item => item.checkId === checkId);
  assert.match(check('interrupted-update')?.result ?? '', /51% から再開して kSuccess/);
  // The power cut of 2026-12-18 recovered too, but only after Install was pressed again.
  assert.equal(check('power-loss-update')?.state, 'device-verified');
  assert.match(check('power-loss-update')?.result ?? '', /25% から再開/);
  assert.equal(check('power-loss-update')?.observedOn, '2026-12-18');
  assert.equal(check('auto-resume')?.state, 'missing');
  assert.equal(check('auto-resume')?.tracker, 'AWAI-4295');
});

test('the signed 1796450120 package is applied on the device and not published', () => {
  const [release] = signedReleases;
  assert.equal(release.build, '1796450120');
  assert.match(release.sha256, /^[0-9a-f]{64}$/);
  assert.equal(release.appliedOnDevice, true);
  assert.equal(release.publishedToCustomers, false);
  // The AWAI-4296 test builds of 2026-12-18 were never put on any feed.
  for (const build of ['1796450133', '1796450134', '1796450135']) {
    assert.equal(signedReleases.find(item => item.build === build)?.publishedToCustomers, false, build);
  }
  assert.ok(ownerDecisions.some(decision => decision.decisionId === 'manifest-key-delegation'));
  assert.deepEqual(otaPolicySources.map(source => [source.sourceId, source.url]),
    [[otaPolicySourceId, 'https://linear.app/kotobalabs/issue/AWAI-4293']]);
});

test('the shipment rows keep VM and device results apart', () => {
  assert.equal(otaPolicyCheckpoints.length, securityChecks.length);
  const device = (checkId: string) => otaPolicyCheckpoints.find(row => row.checkpointId === `ota-check-${checkId}`)?.device ?? '';
  assert.equal(device('boot-fallback'), '7735HS の実機で確認');
  assert.match(device('engine-timestamp'), /KVM で確認。7735HS の実機は未確認/);
  const observedOn = (checkId: string) => otaPolicyCheckpoints.find(row => row.checkpointId === `ota-check-${checkId}`)?.observedOn;
  assert.equal(observedOn('boot-fallback'), '2026-12-18');
  assert.equal(observedOn('verified-boot'), '2026-12-06');
  assert.equal(device('auto-resume'), '未実装');
  // Only a device-verified check may say it was confirmed on the device.
  for (const check of securityChecks) {
    assert.equal(device(check.checkId) === '7735HS の実機で確認', check.state === 'device-verified', check.checkId);
  }
});
