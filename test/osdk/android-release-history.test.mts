import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { verifiedCatalog } from '../../examples/android-os/build.mts';
import { bootPreflightDimensions, evaluateBootPreflight, productV4BootPreflight } from '../../examples/android-os/boot-preflight.mts';
import { evaluateOtaPreflight, otaPreflightScenarios } from '../../examples/android-os/ota-preflight.mts';
import { releaseHistoryRows as rows } from '../../examples/android-os/release-history.mts';

const model = JSON.parse(readFileSync(new URL('../../examples/android-os/release-history.model.json', import.meta.url), 'utf8'));

test('every row matches its object type and every link resolves', () => {
  assert.deepEqual(Object.keys(model.objectTypes).sort(), Object.keys(rows).sort());
  for (const [name, list] of Object.entries(rows)) {
    const properties = Object.keys(model.objectTypes[name].properties).sort();
    for (const row of list) assert.deepEqual(Object.keys(row).sort(), properties, name);
  }
  verifiedCatalog(rows, model);
});

test('each procedure step follows its prerequisites', () => {
  const order = new Map(rows.ReleaseProcedureStep.map(({ stepId }, index) => [stepId, index]));
  assert.equal(order.size, rows.ReleaseProcedureStep.length);
  for (const { stepId, prerequisiteId } of rows.ReleaseProcedureDependency) {
    assert.ok(order.get(prerequisiteId)! < order.get(stepId)!, `${stepId} must follow ${prerequisiteId}`);
  }
  const requires = (step: string) => rows.ReleaseProcedureDependency
    .filter(row => row.stepId === step).map(row => row.prerequisiteId);
  assert.ok(requires('install-nvme').includes('inventory-tpm-nv'));
  assert.ok(requires('sign-android').includes('check-firmware-before-signing'));
  assert.deepEqual(requires('review-ota-promotion'), ['test-rollback', 'qualify-ota-firmware']);
  assert.deepEqual(requires('publish-ota'), ['review-ota-promotion']);
});

test('observations are dated and keep device, VM and artifact evidence apart', () => {
  const observation = (id: string) => rows.ReleaseProcedureObservation.find(row => row.observationId === id)!;
  for (const row of rows.ReleaseProcedureObservation) {
    assert.match(row.observedOn, /^2026-12-0[45]$/, row.observationId);
    assert.ok(['observed', 'verified', 'blocked', 'unverified', 'unresolved'].includes(row.outcome), row.observationId);
  }
  assert.equal(observation('low-page-esp-repair-on-device').scope, 'shipment-device');
  assert.equal(observation('low-page-esp-repair-on-device').outcome, 'verified');
  assert.equal(observation('low-page-recovery-vm-restart').scope, 'isolated-vm');
  assert.match(observation('tpm-nv-uninitialized').evidence, /0x14a/);
  assert.match(observation('physical-efi-nvme-read-failure').evidence, /EFI_UNSUPPORTED/);
  assert.equal(observation('efi-nvme-read-vm-control').scope, 'isolated-vm');
  const assessment = (id: string) => rows.BootDiagnosticScenario.find(row => row.scenarioId === id)?.assessment;
  assert.equal(assessment('physical-low-page-repair'), 'confirmed');
  assert.equal(assessment('efi-nvme-external-boot-path'), 'candidate');
  assert.equal(assessment('v4-zygote-cause'), 'excluded-for-attempt');
});

test('the history names no internal host, feed URL or key store', () => {
  assert.doesNotMatch(JSON.stringify(rows),
    /21mbp|(?<![A-Za-z0-9])gad(?![A-Za-z0-9])|Ryzen AI|ota\.awai\.network|1Password|Keychain|errSec|op:\/\//i);
});

test('boot preflight reports mismatches and missing evidence', () => {
  assert.deepEqual(productV4BootPreflight.mismatches, ['radio-firmware']);
  const evidence = { expected: 'required-value', observed: 'required-value', sourceId: 'test' };
  const inputs = Object.fromEntries(bootPreflightDimensions.map(dimension => [dimension, evidence]));
  assert.equal(evaluateBootPreflight(inputs).status, 'static-matched');
  assert.deepEqual(evaluateBootPreflight({ ...inputs, graphics: { ...evidence, observed: 'different' } }).mismatches, ['graphics']);
  assert.deepEqual(evaluateBootPreflight({ ...inputs, storage: { ...evidence, sourceId: '' } }).unverified, ['storage']);
});

test('OTA preflight rejects missing, conflicting and out-of-scope evidence', () => {
  const candidate = {
    buildId: 'new-build', targetFilesSha256: 'a'.repeat(64), otaSha256: 'b'.repeat(64),
    deviceId: 'lab-unit', sourceBuildId: 'old-build',
  };
  const pass = otaPreflightScenarios.map(({ scenarioId, environment }) => ({
    ...candidate, scenarioId, environment, outcome: 'pass' as const, sourceId: 'collector', detail: 'verified fixture',
  }));
  assert.equal(evaluateOtaPreflight(candidate, pass).publicationReady, true);
  assert.equal(evaluateOtaPreflight(candidate, []).signingReady, false);
  const failure = { ...pass[0], outcome: 'fail' as const };
  assert.equal(evaluateOtaPreflight(candidate, [...pass, failure]).signingReady, false);
  for (const [id, overrides] of [
    ['userdata-mount', { targetFilesSha256: 'c'.repeat(64) }],
    ['baseline-boot', { environment: 'kvm-home' }],
    ['userdata-layout', { deviceId: 'another-unit' }],
    ['userdata-retention', { environment: 'host-replay' }],
    ['userdata-retention', { sourceBuildId: 'different-base' }],
    ['streaming-readback', { otaSha256: 'c'.repeat(64) }],
  ] as const) {
    const result = evaluateOtaPreflight(candidate, pass.map(row =>
      row.scenarioId === id ? { ...row, ...overrides } : row));
    assert.equal(result.publicationReady, false, id);
    assert.equal(result.findings.find(row => row.scenarioId === id)?.outcome, 'unverified', id);
  }
});
