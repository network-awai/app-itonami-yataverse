import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createClient } from '@osdk/client';
import { generateClientSdkVersionTwoPointZero } from '@osdk/generator';
import { build } from 'esbuild';
import { join } from 'node:path';
import test from 'node:test';
import { analyzeRelease } from '../../examples/android-os/release-analysis.mts';
import { estimateReleaseSchedule, releaseStepsReady } from '../../examples/android-os/release-schedule.mts';
import { shipmentModel, startShipmentCatalog } from '../../examples/android-os/shipment.mts';

test('7735HS shipment checkpoints link OTA and signed app progress to sources', async () => {
  const scratch = join(import.meta.dirname, '..', '..', '.agent-output');
  await mkdir(scratch, { recursive: true });
  const directory = await mkdtemp(join(scratch, 'shipment-test-'));
  try {
    const capture = {
      attemptId: 'test-capture', releaseId: 'test-release', stageId: 'sign-apk', configurationId: 'vm-ram-signapk',
      workload: 'sdk-test', inputSha256: '1'.repeat(64), scope: 'fixture', status: 'failed',
      recordedAt: '2026-12-03T03:15:00Z', durationMs: 19, queueMs: 0,
    } as const;
    const server = await startShipmentCatalog(join(directory, 'store'), [capture]);
    try {
      const api = new URL(`/api/v2/ontologies/${shipmentModel.rid}/`, server.url);
      const headers = { authorization: `Bearer ${server.token}` };
      const read = async (route: string) => {
        const response = await fetch(new URL(route, api), { headers });
        assert.equal(response.status, 200);
        return response.json();
      };
      const { data } = await read('objects/AndroidShipmentCheckpoint');
      assert.equal(data.length, 9);
      assert.deepEqual(data.filter(row => row.group === 'app').map(row => row.subject).sort(), [
        'network.awai.drive', 'network.awai.gaka', 'network.awai.murakumo',
        'network.awai.store', 'network.itonami.app', 'network.itonami.dougaka',
      ]);
      assert.ok(data.every(row => row.targetId === 'awai-desktop-7735hs' && row.sourceId));
      const ota = await read('objects/AndroidShipmentCheckpoint/ota');
      const source = await read('objects/AndroidSource/' + ota.sourceId);
      assert.match(source.url, /AWAI-3064$/);
      assert.match(ota.device, /未確認/);
      const metadata = await read('fullMetadata');
      const sdk = join(directory, 'sdk');
      await generateClientSdkVersionTwoPointZero({ ...metadata, actionTypesFullMetadata: {} },
        shipmentModel.id, fs, sdk, 'module');
      const bundle = join(directory, 'sdk.mjs');
      await build({ entryPoints: [join(sdk, 'index.ts')], outfile: bundle, bundle: true, format: 'esm', platform: 'node' });
      const { AndroidBuildFamily, AndroidBuildTarget, AndroidSigningBaseline, AndroidAppPublisherSigning, AndroidRepositorySigning, AndroidReleaseStage, AndroidReleaseAttempt, AndroidReleaseOptimizationPlan, AndroidReleaseScheduleStep, AndroidReleaseResource } = await import(pathToFileURL(bundle).href);
      const client = createClient(server.url, shipmentModel.rid, async () => server.token);
      const family = await client(AndroidBuildFamily).fetchOne('awai-meiji-lineage-24');
      const targets = await family.$link.buildTargets.fetchPage({ $pageSize: 10 });
      assert.deepEqual(targets.data.map(row => row.productName).sort(), [
        'lineage_Generic_x86_64', 'lineage_Generic_x86_64_awai_ab', 'lineage_lamu',
      ]);
      const moto = await client(AndroidBuildTarget).fetchOne('moto-g05-lamu');
      assert.equal(moto.priority, 'reference-only');
      assert.equal((await moto.$link.hardware.fetchOne()).architecture, 'arm64');
      const otaCandidate = await client(AndroidBuildTarget).fetchOne('7735hs-generic-awai-ab');
      assert.equal(otaCandidate.priority, 'primary-shipment');
      const [schedule] = (await otaCandidate.$link.releaseSchedules.fetchPage()).data;
      assert.equal(schedule.status, 'estimate');
      assert.deepEqual(
        [schedule.parallelMinMinutes, schedule.parallelMaxMinutes, schedule.serialMinMinutes, schedule.serialMaxMinutes],
        [645, 1680, 895, 2370],
      );
      assert.match((await schedule.$link.basis.fetchOne()).url, /AWAI-4260$/);
      const planned = await client(AndroidReleaseScheduleStep).fetchOne('ota-hil');
      const edges = (await planned.$link.dependencies.fetchPage()).data;
      assert.deepEqual((await Promise.all(edges.map(row => row.$link.prerequisite.fetchOne())))
        .map(row => row.stepId).sort(), ['nvme-install', 'sign-ota']);
      assert.equal((await planned.$link.releaseStage.fetchOne()).stageId, 'ota-canary');
      const buildStep = await client(AndroidReleaseScheduleStep).fetchOne('aosp-ota');
      const uses = (await buildStep.$link.resourceUses.fetchPage({ $pageSize: 20 })).data;
      assert.ok(uses.some(use => use.role === 'lock' && use.resourceId === buildStep.exclusiveResource));
      const cacheUse = uses.find(use => use.resourceId === 'aosp-cache');
      assert.equal(cacheUse?.role, 'input');
      const cache = await cacheUse.$link.resource.fetchOne();
      assert.match(cache.location, /AOSP_REUSE_ROOT.*\/output$/);
      assert.equal((await cache.$link.outgoingRelations.fetchPage()).data[0].relatedResourceId, 'aosp-nbd-ro');
      const otaFile = await client(AndroidReleaseResource).fetchOne('ota-full-1796262941');
      assert.equal(otaFile.status, 'verified-unpublished');
      assert.equal(otaFile.sizeBytes, '1251095232');
      assert.equal(otaFile.fingerprint, 'sha256:be02db76e73430aa1e8dcaf7cee1dd1320ee9215a3395e976cc70606a2355ecd');
      const generatedFrom = (await otaFile.$link.outgoingRelations.fetchPage()).data
        .find(edge => edge.relationKind === 'generated-from');
      const signedFiles = await generatedFrom.$link.relatedResource.fetchOne();
      assert.equal(signedFiles.resourceId, 'target-files-signed');
      const signedFrom = (await signedFiles.$link.outgoingRelations.fetchPage()).data
        .find(edge => edge.relationKind === 'signed-from');
      assert.match((await signedFrom.$link.relatedResource.fetchOne()).location, /prepared-target-files\.zip$/);
      const physical = await client(AndroidReleaseResource).fetchOne('7735hs');
      assert.equal(physical.status, 'acceptance-pending');
      assert.ok((await physical.$link.incomingRelations.fetchPage()).data
        .some(edge => edge.resourceId === '7735hs-nvme' && edge.relationKind === 'installed-in'));
      assert.equal((await otaCandidate.$link.hardware.fetchOne()).architecture, 'x86_64');
      const { data: baselines } = await otaCandidate.$link.signingBaselines.fetchPage();
      assert.deepEqual(baselines.map(row => row.baselineId), ['7735hs-nvme-first-product']);
      const baseline = await client(AndroidSigningBaseline).fetchOne('7735hs-nvme-first-product');
      assert.equal(baseline.approvalStatus, 'owner-approved');
      assert.equal(baseline.approvedOn, '2026-12-03');
      assert.deepEqual([baseline.signedArtifactStatus, baseline.deviceAcceptanceStatus, baseline.publicationStatus],
        ['verified', 'not-yet-verified', 'not-yet-verified']);
      assert.match(baseline.apkApexSigning, /発行元署名は維持/);
      assert.match(baseline.otaSigning, /専用 OTA 証明書/);
      assert.match(baseline.avbSigning, /専用の製品 AVB 鍵/);
      assert.equal((await baseline.$link.buildTarget.fetchOne()).buildTargetId, otaCandidate.buildTargetId);
      const decision = await baseline.$link.decisionSource.fetchOne();
      assert.match(decision.url, /AWAI-3064#comment-/);
      assert.equal((await decision.$link.signingBaselines.fetchPage()).data[0].baselineId, baseline.baselineId);
      assert.equal((await moto.$link.signingBaselines.fetchPage()).data.length, 0);
      const publisherRows = await client(AndroidAppPublisherSigning).fetchPage({ $pageSize: 10 });
      assert.equal(publisherRows.data.length, 6);
      const signedCandidates: Record<string, number> = {
        'network.awai.murakumo': 1000, 'network.itonami.app': 1004, 'network.awai.gaka': 1001,
        'network.itonami.dougaka': 1000, 'network.awai.drive': 1000, 'network.awai.store': 17,
      };
      for (const app of publisherRows.data) {
        assert.equal(app.signedCandidateVersionCode, signedCandidates[app.packageName]);
        const checkpoint = await app.$link.shipmentCheckpoint.fetchOne();
        assert.equal(checkpoint.subject, app.packageName);
        const decisionSource = await app.$link.decisionSource.fetchOne();
        assert.match(decisionSource.url, /AWAI-4094#comment-/);
        if (app.packageName === 'network.awai.store') {
          assert.equal(app.status, 'existing-certificate-verified');
          assert.match(app.certificateEvidence, /^[a-f0-9]{64}$/);
        } else {
          assert.equal(app.status, 'custody-verified');
          assert.equal(app.role, app.packageName === 'network.awai.drive'
            ? 'Awai Android Publisher — network.awai.drive'
            : 'Awai Android Publisher — Murakumo IPC');
          assert.equal(app.certificateEvidence, app.packageName === 'network.awai.drive'
            ? '0edfbeb60127d4b69e98fd584206f8e9323b623d768b02e33280d66c90c95a85'
            : '24cb740848c3fd946decb46f3d0b6b871b7d3ce097a30eb30f5ddcd5d81c67f4');
        }
      }
      const repository = await client(AndroidRepositorySigning).fetchOne('7735hs-fdroid-production');
      assert.equal(repository.role, 'Awai F-Droid Repository — 7735HS Production');
      assert.equal(repository.repositoryUrl, 'https://ota.awai.network/v1/pc/standard-apps/fdroid/repo/');
      assert.match(repository.certificateSha256, /^[a-f0-9]{64}$/);
      assert.ok(publisherRows.data.every(row => row.certificateEvidence !== repository.certificateSha256));
      assert.equal(repository.custodyStatus, 'vault-readback-verified');
      assert.equal(repository.publicationStatus, 'not-yet-published');
      const fdroid = await repository.$link.shipmentCheckpoint.fetchOne();
      assert.equal(fdroid.checkpointId, 'fdroid');
      assert.equal((await fdroid.$link.repositorySigningRecords.fetchPage()).data[0].repositorySigningId,
        repository.repositorySigningId);
      assert.match((await repository.$link.decisionSource.fetchOne()).url, /AWAI-4261#comment-/);
      const layers = await family.$link.layers.fetchPage({ $pageSize: 10 });
      assert.equal(layers.data.find(row => row.layerId === 'release-binary').scope, 'per-target');
      const stages = await otaCandidate.$link.releaseStages.fetchPage({ $pageSize: 30 });
      assert.equal(stages.data.length, 22);
      const nvme = await client(AndroidReleaseStage).fetchOne('nvme');
      const requirements = await nvme.$link.dependencies.fetchPage();
      assert.deepEqual(requirements.data.map(row => row.prerequisiteId).sort(), ['firmware', 'verify']);
      for (const [stageId, dependencies, status] of [
        ['firmware-trust', [], 'blocked'],
        ['firmware-tpm', [], 'blocked'],
        ['firmware-persist', [], 'blocked'],
        ['firmware-link', ['firmware-persist', 'firmware-tpm'], 'blocked'],
        ['firmware-hil', ['firmware-link', 'firmware-trust', 'verify'], 'pending'],
      ] as const) {
        const stage = await client(AndroidReleaseStage).fetchOne(stageId);
        assert.deepEqual((await stage.$link.dependencies.fetchPage()).data.map(row => row.prerequisiteId).sort(), dependencies);
        const [readback] = (await stage.$link.attempts.fetchPage()).data;
        assert.equal(readback.status, status);
        assert.match((await readback.$link.evidence.fetchOne()).url, /cf763e32/);
      }
      const otaBuild = await client(AndroidReleaseStage).fetchOne('ota-build');
      assert.deepEqual((await otaBuild.$link.dependencies.fetchPage()).data.map(row => row.prerequisiteId), ['verify']);
      const signed = await client(AndroidReleaseAttempt).fetchOne('test-capture');
      assert.equal((await signed.$link.stage.fetchOne()).stageId, 'sign-apk');
      assert.equal((await signed.$link.configuration.fetchOne()).configurationId, 'vm-ram-signapk');
      assert.deepEqual((await signed.$link.measurements.fetchPage()).data.map(row => [row.metric, row.value]),
        [['run-duration', 19], ['queue-duration', 0]]);
      assert.equal(analyzeRelease('test-release', [capture]).comparisons.length, 0);
      const analysis = analyzeRelease('7735hs-1796262941');
      assert.deepEqual(analysis.comparisons.filter(row => row.scope === 'product' && row.stageId === 'sign')
        .map(row => [row.workload, row.configurations[0]?.medianMs]), [['releasetools-image-generation', 194153]]);
      const signedTarget = analysis.observations.find(row => row.attemptId === 'prod-sign-completed');
      assert.equal(signedTarget?.status, 'succeeded');
      assert.deepEqual(signedTarget?.measurements.map(row => [row.metric, row.value]),
        [['logged-window-duration', 3741000]]);
      assert.deepEqual(analysis.comparisons.find(row => row.workload === 'signapk-229950')?.configurations
        .map(row => [row.configurationId, row.sampleCount, row.medianMs]), [
          ['vm-ram-signapk', 1, 97175], ['vm-virtiofs', 1, 203454],
        ]);
      assert.equal(analysis.observations.filter(row => row.status === 'interrupted').length, 2);
      assert.ok(analysis.stages.some(row => row.stageId === 'ota-publish' && row.productAttemptCount === 0));
      const optimization = await client(AndroidReleaseOptimizationPlan).fetchPage({ $pageSize: 10 });
      assert.equal(optimization.data.length, 7);
      for (const plan of optimization.data) {
        assert.equal(plan.status, 'proposed');
        assert.equal(plan.unit, 'ms');
        assert.equal(plan.minimumRunsPerArm, 3);
        const prerequisites = await plan.$link.prerequisites.fetchPage({ $pageSize: 10 });
        for (const dependency of prerequisites.data) {
          assert.ok((await dependency.$link.prerequisite.fetchOne()).wave < plan.wave);
        }
      }
      const apex = await client(AndroidReleaseOptimizationPlan).fetchOne('apex-scratch-layout');
      assert.equal((await apex.$link.stage.fetchOne()).stageId, 'sign');
      const { data: observations } = await apex.$link.observations.fetchPage({ $pageSize: 10 });
      const attempts = await Promise.all(observations.map(observation => observation.$link.attempt.fetchOne()));
      assert.deepEqual(attempts.map(attempt => attempt.status), ['observed-lower-bound', 'observed-lower-bound']);
      const apexMeasurements = await Promise.all(attempts.map(attempt => attempt.$link.measurements.fetchPage()));
      assert.deepEqual(apexMeasurements.flatMap(page => page.data.map(row => [row.metric, row.value])),
        [['elapsed-lower-bound', 369000], ['elapsed-lower-bound', 75000]]);
      assert.ok(analysis.observations.some(row => row.attemptId === 'gad-nbd-read-error' && row.status === 'failed'));
      assert.ok(!analysis.comparisons.some(row => row.workload === 'apex-single-extraction'));
      assert.ok(server.snapshot.carBytes.length < 2 * 1024 * 1024);
    } finally {
      await server.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('release forecast overlaps independent work and respects resource reservations', () => {
  const beforePublication = new Set(estimateReleaseSchedule('minMinutes').steps.map(step => step.stepId));
  beforePublication.delete('ota-publication');
  assert.ok(!releaseStepsReady(beforePublication, new Set()).some(step => step.stepId === 'ota-publication'));
  assert.ok(releaseStepsReady(beforePublication, new Set(), 3, new Set(['ota-publication']))
    .some(step => step.stepId === 'ota-publication'));
  const firmwareInputs = new Set(['tpm-policy', 'persist']);
  assert.ok(!releaseStepsReady(firmwareInputs, new Set(['aosp-ota']), 3, new Set(['efi-signing']))
    .some(step => step.stepId === 'efi-build'));
  for (const bound of ['minMinutes', 'maxMinutes'] as const) {
    const { steps } = estimateReleaseSchedule(bound);
    const get = (id: string) => steps.find(step => step.stepId === id)!;
    assert.equal(get('tpm-policy').startMinute, get('persist').startMinute);
    assert.ok(get('aosp-ota').startMinute < get('persist').endMinute);
    assert.ok(get('efi-build').startMinute >= get('aosp-ota').endMinute);
    assert.ok(get('ota-publication').startMinute >= get('ota-hil').endMinute);
    for (const { startMinute } of steps) {
      const active = steps.filter(step => step.startMinute <= startMinute && startMinute < step.endMinute);
      assert.ok(active.length <= 3);
      assert.ok(active.reduce((sum, step) => sum + step.gadThreads, 0) <= 24);
      assert.ok(active.reduce((sum, step) => sum + step.gadMemoryGiB, 0) <= 64);
      const locks = active.map(step => step.exclusiveResource).filter(lock => lock !== 'none');
      assert.equal(new Set(locks).size, locks.length);
    }
  }
});
