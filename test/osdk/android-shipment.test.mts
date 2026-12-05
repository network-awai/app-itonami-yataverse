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
import { bootPreflightDimensions, evaluateBootPreflight, productV4BootPreflight } from '../../examples/android-os/boot-preflight.mts';
import { criticalPath, debugRouteActivities, debugRouteDependencies } from '../../examples/android-os/debug-routes.mts';
import { evaluateFactoryInstall } from '../../examples/android-os/factory-install-policy.mts';
import { releaseProcedureDependencies, releaseProcedureSteps } from '../../examples/android-os/release-procedure.mts';
import { releaseRunRows, type ReleaseRunRecord } from '../../examples/android-os/release-run.mts';
import { shipmentModel, startShipmentCatalog } from '../../examples/android-os/shipment.mts';

test('7735HS shipment checkpoints link OTA and signed app progress to sources', async t => {
  const scratch = join(import.meta.dirname, '..', '..', '.agent-output');
  await mkdir(scratch, { recursive: true });
  const directory = await mkdtemp(join(scratch, 'shipment-test-'));
  try {
    const capture = {
      attemptId: 'test-capture', releaseId: 'test-release', stageId: 'sign-apk', configurationId: 'vm-ram-signapk',
      workload: 'sdk-test', inputSha256: '1'.repeat(64), scope: 'fixture', status: 'failed',
      recordedAt: '2026-12-03T03:15:00Z', durationMs: 19, queueMs: 0,
    } as const;
    const runRecords: ReleaseRunRecord[] = [
      { type: 'run', runId: 'fixture-run', targetId: 'awai-desktop-7735hs', deviceId: 'fixture-pc',
        factoryBuild: '1796368467', targetBuild: '1796368468', startedOn: '2026-12-05' },
      { type: 'result', runId: 'fixture-run', stepId: 'pin-release', outcome: 'passed', scope: 'artifact',
        evidence: 'https://linear.app/kotobalabs/issue/AWAI-4273', recordedAt: '2026-12-05T00:00:00Z',
        recordedBy: 'test', basis: 'verified' },
      { type: 'grant', runId: 'fixture-run', resource: 'uefi-db-key', grantedAt: '2026-12-05T00:00:00Z', recordedBy: 'test' },
    ];
    assert.throws(() => releaseRunRows([{ ...runRecords[1], stepId: 'unknown-step' } as ReleaseRunRecord]), /Invalid release result/);
    assert.throws(() => releaseRunRows([runRecords[1]]), /Invalid release result/);
    const server = await startShipmentCatalog(join(directory, 'store'), [capture], runRecords);
    try {
      const api = new URL(`/api/v2/ontologies/${shipmentModel.rid}/`, server.url);
      const headers = { authorization: `Bearer ${server.token}` };
      const read = async (route: string) => {
        const response = await fetch(new URL(route, api), { headers });
        assert.equal(response.status, 200);
        return response.json();
      };
      const policy = await read('objects/AndroidFactoryInstallPolicy/awai-production-factory-nvme-overwrite');
      const policySource = await read('objects/AndroidSource/' + policy.sourceId);
      assert.match(policySource.url, /AWAI-3600#comment-/);
      const imageDigest = 'a'.repeat(64);
      const installRequest = {
        operation: 'factory-install', devicePurpose: 'shipment', diskScope: 'internal-nvme',
        imageChannel: 'production', shipmentDeviceId: 'aiueos-6600hs', connectedDeviceId: 'aiueos-6600hs',
      };
      assert.deepEqual(evaluateFactoryInstall(policy, installRequest), {
        policyId: policy.policyId, overwriteApproved: true, installReady: false,
        reason: 'verified-product-image-required',
      });
      const ready = { ...installRequest, verifiedProductImageSha256: imageDigest, installImageSha256: imageDigest };
      assert.equal(evaluateFactoryInstall(policy, ready).installReady, true);
      assert.equal(evaluateFactoryInstall(policy, { ...ready, installImageSha256: 'b'.repeat(64) }).installReady, false);
      for (const outside of [
        { devicePurpose: 'development' }, { diskScope: 'external-usb' }, { operation: 'ota' },
        { imageChannel: 'development' }, { connectedDeviceId: 'different-pc' },
      ]) {
        assert.deepEqual(evaluateFactoryInstall(policy, { ...ready, ...outside }), {
          overwriteApproved: false, installReady: false, reason: 'outside-policy',
        });
      }
      const { data } = await read('objects/AndroidShipmentCheckpoint');
      assert.equal(data.length, 30);
      assert.deepEqual(data.filter(row => row.group === 'app').map(row => row.subject).sort(), [
        'network.awai.drive', 'network.awai.gaka', 'network.awai.murakumo',
        'network.awai.store', 'network.itonami.app', 'network.itonami.dougaka',
      ]);
      assert.ok(data.every(row => row.targetId === 'awai-desktop-7735hs' && row.sourceId));
      const ota = await read('objects/AndroidShipmentCheckpoint/ota');
      const source = await read('objects/AndroidSource/' + ota.sourceId);
      assert.match(source.url, /AWAI-3064#comment-d9fdd263-e667-43db-96cd-c38a39dfc133$/);
      assert.match(ota.artifact, /ce35cc0196e30ebcefa65d9bd3640e0c0e140372b7fa3f8b101e788367a9fd9f/);
      assert.match(ota.publication, /未公開/);
      assert.match(ota.device, /未確認/);
      const productRoute = await read('objects/AndroidShipmentCheckpoint/ota-product-route');
      assert.match(productRoute.artifact, /署名前.*Generic_x86_64.*本番署名は未確認/);
      assert.match(productRoute.publication, /HTTP 200 と空配列.*旧候補 1796290298、1796300684、1796301725.*未公開/);
      assert.match(productRoute.device, /UpdateEngine.*未確認/);
      const productRouteEvidence = await read('objects/AndroidSource/' + productRoute.sourceId);
      assert.match(productRouteEvidence.url, /AWAI-3064#comment-66bab0a3-313f-4010-b590-c002de156ce6$/);
      const signingInputs = await read('objects/AndroidShipmentCheckpoint/ota-signing-inputs');
      assert.match(signingInputs.artifact, /1796290298、1796300684、1796301725.*1Password 認証前.*拒否/);
      assert.match(signingInputs.publication, /旧候補.*対象から除外.*後継版の署名と公開は未確認/);
      const signingInputSource = await read('objects/AndroidSource/' + signingInputs.sourceId);
      assert.match(signingInputSource.url, /AWAI-3064#comment-75e4f0e3-9e72-4b7a-b78f-3faf28e653ec$/);
      const nvmeBoot = await read('objects/AndroidShipmentCheckpoint/nvme-boot');
      assert.match(nvmeBoot.artifact, /隔離 VM.*1796290298.*AVB locked green.*Missing vbmeta partitions.*avb=vbmeta/);
      assert.match(nvmeBoot.device, /1796312738.*隔離 VM.*初期マウントを通過.*7735HS 実機の冷間起動.*未確認/);
      const androidBootstrap = await read('objects/AndroidShipmentCheckpoint/android-bootstrap');
      assert.match(androidBootstrap.artifact, /1796312738.*マウントに成功.*init_dev_config.*apexd-bootstrap.*停止/);
      assert.match(androidBootstrap.device, /1796315636.*隔離 VM.*正常終了.*7735HS 実機.*未確認/);
      const bootstrapSource = await read('objects/AndroidSource/' + androidBootstrap.sourceId);
      assert.match(bootstrapSource.url, /AWAI-3612#comment-3d0c5356-f0ab-4b0b-94ad-1f59e4223886$/);
      const bootControl = await read('objects/AndroidShipmentCheckpoint/boot-control-checkpoint');
      assert.match(bootControl.artifact, /1796315636.*53 個の APEX.*userdata.*権限エラー.*IBootControl\/default.*待機/);
      assert.match(bootControl.device, /隔離 VM.*7735HS 実機.*OTA 更新は未確認/);
      const bootControlSource = await read('objects/AndroidSource/' + bootControl.sourceId);
      assert.match(bootControlSource.url, /AWAI-3612#comment-0a037f55-4123-4094-9879-d1b61778a93b$/);
      const drmAudit = await read('objects/AndroidShipmentCheckpoint/drm-audit');
      assert.match(drmAudit.artifact, /1796318830.*隔離 VM.*card0 getattr が拒否.*drmGetDevice は失敗/);
      assert.match(drmAudit.publication, /3e09f50154b991f487844c593fd05b554b55fea7a501f85a63cf1aba773c973d.*製品署名と公開は未実施/);
      assert.match(drmAudit.device, /Welcome 画面、7735HS 実機.*未確認/);
      const drmSource = await read('objects/AndroidSource/' + drmAudit.sourceId);
      assert.match(drmSource.url, /AWAI-3612#comment-9bf85de3-3eb6-489e-bad3-db8b09a9c454$/);
      const welcome = await read('objects/AndroidShipmentCheckpoint/vm-welcome');
      assert.match(welcome.artifact, /1796322840.*sys.boot_completed=1.*AVB green.*Welcome to Awai OS.*Start.*日本語が先頭/);
      assert.match(welcome.publication, /診断 ADB.*製品署名対象外.*製品 OTA は未公開/);
      assert.match(welcome.device, /7735HS 実機.*A\/B 切替は未確認/);
      const welcomeSource = await read('objects/AndroidSource/' + welcome.sourceId);
      assert.match(welcomeSource.url, /AWAI-3612#comment-b779f5dd-6d6a-4b2a-9c8e-fc977a54130d$/);
      const vmOta = await read('objects/AndroidShipmentCheckpoint/vm-ota-apply');
      assert.match(vmOta.artifact, /1796322840.*1796323580.*2f6dde6f.*ZIP とペイロードの署名.*端末側メタデータ署名/);
      assert.match(vmOta.publication, /AOSP 試験鍵.*製品署名・インターネット配信は未実施/);
      assert.match(vmOta.device, /A から B.*\/misc.*super.*保持は未確認/);
      const vmOtaSource = await read('objects/AndroidSource/' + vmOta.sourceId);
      assert.match(vmOtaSource.url, /AWAI-3612#comment-31188ddb-12b4-4513-824c-b71aedd08150$/);
      const vmBootB = await read('objects/AndroidShipmentCheckpoint/vm-ota-boot-b');
      assert.match(vmBootB.artifact, /snapshot merge status none.*1796324701.*1796324702/);
      assert.match(vmBootB.device, /A から B.*AVB green.*SELinux Enforcing.*SHA-256 一致/);
      assert.match(vmBootB.publication, /試験鍵.*7735HS 実機での適用は未確認/);
      const vmUpdateCheck = await read('objects/AndroidShipmentCheckpoint/vm-ota-https-check');
      assert.match(vmUpdateCheck.artifact, /1796324702.*Updater.*HTTPS/);
      assert.match(vmUpdateCheck.publication, /HTTP 200、空配列.*取得.*未確認/);
      const isoFeed = await read('objects/AndroidShipmentCheckpoint/pc-iso-feed-deployment');
      assert.match(isoFeed.publication, /HTTP 404.*HTTP 200.*空配列.*成果物は未公開/);
      const physicalGpu = await read('objects/AndroidShipmentCheckpoint/physical-gpu-readback');
      assert.match(physicalGpu.device, /1002:1681.*0000:00:08\.1\/0000:05:00\.0.*card1.*renderD128/);
      assert.match(physicalGpu.artifact, /初回 NVMe 候補 1796337753.*OTA 更新先候補 1796337754/);
      assert.match(physicalGpu.publication, /製品署名.*未確認/);
      const signingFailure = await read('objects/AndroidShipmentCheckpoint/physical-signing-apex-readback');
      assert.match(signingFailure.artifact, /1回承認後に APEX 展開で停止.*loop-ext4 で成功/);
      assert.match(signingFailure.publication, /署名済み成果物は未生成.*1796339153.*1796339154/);
      const signingPreflight = await read('objects/AndroidShipmentCheckpoint/physical-signing-preflight-readback');
      assert.match(signingPreflight.artifact, /初回 NVMe 1796339153.*フル OTA 更新先 1796339154.*SHA-256.*AVB/);
      assert.match(signingPreflight.publication, /58 APEX.*99 件.*署名済み成果物と公開はこの時点では未確認/);
      const factorySigned = await read('objects/AndroidShipmentCheckpoint/physical-factory-signed-readback');
      assert.match(factorySigned.artifact, /1796339153.*dab02912.*APK 137.*APEX 58.*OTA 証明書/);
      assert.match(factorySigned.publication, /EFI.*NVMe イメージ.*公開はこの時点では未確認/);
      const fullOtaSigned = await read('objects/AndroidShipmentCheckpoint/physical-production-full-ota-readback');
      assert.match(fullOtaSigned.artifact, /4f21c9c7.*7パーティションの一致/);
      assert.match(fullOtaSigned.device, /1796339153.*1796339154.*実機 OTA 適用は保留/);
      const firmwareReadback = await read('objects/AndroidShipmentCheckpoint/physical-firmware-setup-readback');
      assert.equal(firmwareReadback.observedOn, '2026-12-04');
      assert.match(firmwareReadback.device, /Setup Mode.*PK は未登録。KEK・db・dbx の内容は未照合/);
      assert.match(firmwareReadback.publication, /HTTP 200 と空の配信一覧.*公開は保留/);
      const firmwareRoles = (await read('objects/AndroidFirmwareTrustRole')).data;
      assert.deepEqual(firmwareRoles.map(row => row.role).sort(), ['KEK', 'PK', 'db', 'dbx']);
      const vaultRoles = firmwareRoles.filter(row => row.status === 'vault-readback-verified');
      assert.equal(vaultRoles.length, 3);
      assert.ok(vaultRoles.every(row => /^[0-9a-f]{64}$/.test(row.publicFingerprint)));
      assert.equal(new Set(vaultRoles.map(row => row.publicFingerprint)).size, 3);
      assert.equal(firmwareRoles.find(row => row.role === 'dbx').publicFingerprint, 'unknown');
      const firmwareCustody = await read('objects/AndroidShipmentCheckpoint/physical-firmware-trust-custody');
      assert.match(firmwareCustody.device, /NVMe での受入は保留/);
      const recoveryUki = await read('objects/AndroidShipmentCheckpoint/recovery-uki-qa');
      assert.match(recoveryUki.device, /Secure Boot.*内蔵ディスクなし.*Access Denied.*実機.*未確認/);
      assert.match(recoveryUki.publication, /テスト証明書のみ.*未実施/);
      const productRecovery = await read('objects/AndroidShipmentCheckpoint/recovery-uki-product-signed');
      assert.match(productRecovery.artifact, /製品 db.*9c4e6a8a/);
      assert.match(productRecovery.device, /隔離 OVMF.*旧 QA 署名を拒否.*実機未確認/);
      const bootStateSeed = await read('objects/AndroidShipmentCheckpoint/physical-factory-boot-state-seed');
      assert.match(bootStateSeed.artifact, /B は無効.*snapshot merge は none.*feb31fc6/);
      const routes = (await read('objects/AndroidReleaseRouteDecision')).data;
      assert.deepEqual(routes.filter(row => row.disposition === 'excluded').map(row => row.configurationId).sort(), [
        'vm-nbd', 'vm-virtiofs',
      ]);
      assert.ok(routes.some(row => row.configurationId === 'vm-loop-ext4' && row.disposition === 'fallback-only'));
      assert.ok(routes.some(row => row.configurationId === 'mac-native-efi-signer' && row.stageId === 'firmware'));
      assert.ok(routes.some(row => row.configurationId === 'gad-wired-payload' && row.disposition === 'qualification-required'));
      const internalRecovery = await read('objects/AndroidRecoveryProfile/7735hs-nvme-recovery');
      const externalRecovery = await read('objects/AndroidRecoveryProfile/7735hs-external-recovery');
      assert.match(internalRecovery.completionEvidence, /両スロットが起動不能.*ログイン不要/);
      assert.match(externalRecovery.completionEvidence, /NVMe 不在.*署名不正.*期限切れ/);
      for (const recovery of [internalRecovery, externalRecovery]) {
        assert.equal(recovery.targetId, 'awai-desktop-7735hs');
        assert.equal(recovery.status, 'planned');
        assert.match(recovery.diskWritePolicy, /読み取り専用/);
        const decision = await read('objects/AndroidSource/' + recovery.sourceId);
        assert.match(decision.url, /AWAI-3600#comment-bea73565-33dc-4d54-8766-5ce507a920f6$/);
      }
      const nvmeEvidence = await read('objects/AndroidSource/' + nvmeBoot.sourceId);
      assert.match(nvmeEvidence.url, /AWAI-3612#comment-6bc85d6c-98ca-4523-b050-8ab115b1f505$/);
      const metadata = await read('fullMetadata');
      const sdk = join(directory, 'sdk');
      await generateClientSdkVersionTwoPointZero({ ...metadata, actionTypesFullMetadata: {} },
        shipmentModel.id, fs, sdk, 'module');
      const bundle = join(directory, 'sdk.mjs');
      await build({ entryPoints: [join(sdk, 'index.ts')], outfile: bundle, bundle: true, format: 'esm', platform: 'node' });
      const { AndroidBuildFamily, AndroidBuildTarget, AndroidSigningBaseline, AndroidAppPublisherSigning, AndroidRepositorySigning, AndroidReleaseStage, AndroidReleaseAttempt, AndroidReleaseOptimizationPlan, AndroidReleaseProcedureStep, AndroidReleaseProcedureObservation, AndroidBootDiagnosticScenario, AndroidReleaseProcedureGate, AndroidReleaseRun , AndroidDebugRouteActivity, AndroidDebugRouteDependency, AndroidDebugRouteCoverage } = await import(pathToFileURL(bundle).href);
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
      assert.equal((await otaCandidate.$link.hardware.fetchOne()).architecture, 'x86_64');
      const { data: baselines } = await otaCandidate.$link.signingBaselines.fetchPage();
      assert.deepEqual(baselines.map(row => row.baselineId), ['7735hs-nvme-first-product']);
      const baseline = await client(AndroidSigningBaseline).fetchOne('7735hs-nvme-first-product');
      assert.equal(baseline.approvalStatus, 'owner-approved');
      assert.equal(baseline.approvedOn, '2026-12-03');
      assert.deepEqual([baseline.signedArtifactStatus, baseline.deviceAcceptanceStatus, baseline.publicationStatus],
        ['not-yet-verified', 'not-yet-verified', 'not-yet-verified']);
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
        'network.itonami.dougaka': 1000, 'network.awai.drive': 1000, 'network.awai.store': 18,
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
      assert.match(fdroid.artifact, /保管済み v2.*6本の APK.*SHA-256/);
      assert.match(fdroid.publication, /公開 HTTPS.*404/);
      assert.equal((await fdroid.$link.repositorySigningRecords.fetchPage()).data[0].repositorySigningId,
        repository.repositorySigningId);
      assert.match((await repository.$link.decisionSource.fetchOne()).url, /AWAI-4261#comment-/);
      const layers = await family.$link.layers.fetchPage({ $pageSize: 10 });
      assert.equal(layers.data.find(row => row.layerId === 'release-binary').scope, 'per-target');
      const stages = await otaCandidate.$link.releaseStages.fetchPage({ $pageSize: 30 });
      assert.equal(stages.data.length, 17);
      const nvme = await client(AndroidReleaseStage).fetchOne('nvme');
      const requirements = await nvme.$link.dependencies.fetchPage();
      assert.deepEqual(requirements.data.map(row => row.prerequisiteId).sort(), ['firmware', 'verify']);
      const procedureOrder = new Map(releaseProcedureSteps.map(({ stepId }, index) => [stepId, index]));
      assert.equal(procedureOrder.size, releaseProcedureSteps.length);
      for (const { stepId, prerequisiteId } of releaseProcedureDependencies) {
        assert.ok(procedureOrder.get(prerequisiteId) < procedureOrder.get(stepId),
          `${stepId} must follow its prerequisite ${prerequisiteId}`);
      }
      const nvmeProcedure = await nvme.$link.procedureSteps.fetchPage({ $pageSize: 20 });
      const steps = new Map(nvmeProcedure.data.map(row => [row.stepId, row]));
      assert.equal(steps.get('assemble-nvme')?.evidenceScope, 'artifact');
      assert.equal(steps.get('cold-boot-nvme')?.evidenceScope, 'shipment-device');
      const prerequisiteIds = (step: string) => releaseProcedureDependencies
        .filter(row => row.stepId === step).map(row => row.prerequisiteId);
      assert.ok(prerequisiteIds('install-nvme').includes('inventory-tpm-nv'));
      assert.ok(!prerequisiteIds('install-nvme').includes('verify-tpm-policy'));
      assert.ok(prerequisiteIds('measure-product-pcr').includes('install-nvme'));
      assert.deepEqual(prerequisiteIds('verify-tpm-policy'), ['define-tpm-nv']);
      assert.deepEqual(prerequisiteIds('cold-boot-nvme'), ['verify-tpm-policy']);
      assert.deepEqual(prerequisiteIds('preflight-ota-transport'), ['verify-ota']);
      assert.ok(prerequisiteIds('sign-android').includes('check-firmware-before-signing'));
      assert.ok(prerequisiteIds('sign-android').includes('check-boot-parity'));
      assert.deepEqual(prerequisiteIds('check-boot-parity'), ['check-firmware-before-signing']);
      assert.ok(prerequisiteIds('assemble-nvme').includes('readback-signed-firmware'));
      assert.deepEqual(prerequisiteIds('package-ota'), ['readback-signed-firmware']);
      assert.ok(prerequisiteIds('stage-ota').includes('qualify-factory-firmware'));
      assert.deepEqual(prerequisiteIds('qualify-ota-firmware'), ['apply-ota']);
      const developmentFirmware = await client(AndroidReleaseProcedureStep).fetchOne('diagnose-development-firmware');
      const { data: firmwareObservations } = await developmentFirmware.$link.observations.fetchPage();
      const wifi = firmwareObservations.find(row => row.observationId === 'development-realtek-wifi-firmware');
      assert.equal(wifi?.outcome, 'blocked');
      assert.match(wifi?.evidence ?? '', /8 秒、68 秒、130 秒/);
      assert.match((await wifi.$link.source.fetchOne()).url, /AWAI-3600#comment-/);
      const physicalRecovery = await client(AndroidReleaseProcedureObservation).fetchOne('comet-visible-recovery-preflight');
      const diagnoses = (await physicalRecovery.$link.diagnosticScenarios.fetchPage()).data;
      assert.equal(physicalRecovery.scope, 'shipment-device');
      assert.equal((await physicalRecovery.$link.step.fetchOne()).stepId, 'recovery-external');
      assert.match((await physicalRecovery.$link.source.fetchOne()).url, /20b94ee3/);
      const assessment = (rows, id) => rows.find(row => row.scenarioId === id)?.assessment;
      assert.equal(assessment(diagnoses, 'visible-dbx-predicate'), 'confirmed');
      assert.equal(assessment(diagnoses, 'visible-dbx-input'), 'candidate');
      assert.equal(assessment(diagnoses, 'visible-firmware-rejected-efi'), 'excluded-for-attempt');
      const oldUsb = await client(AndroidReleaseProcedureObservation).fetchOne('buffalo-old-black-return');
      const usbDiagnoses = (await oldUsb.$link.diagnosticScenarios.fetchPage()).data;
      assert.equal(usbDiagnoses.length, 2);
      assert.ok(usbDiagnoses.every(row => row.assessment === 'candidate'));
      const reconnect = await client(AndroidBootDiagnosticScenario).fetchOne('client-view-hid-independent');
      assert.equal(reconnect.assessment, 'confirmed');
      assert.equal((await reconnect.$link.observation.fetchOne()).scope, 'shipment-device');
      const dbx = await client(AndroidReleaseProcedureObservation).fetchOne('dbx-hybrid-acceptance');
      assert.equal(dbx.outcome, 'verified');
      assert.match(dbx.evidence, /AWAI_DBX_APPEND_VERIFIED/);
      const recoveryReady = await client(AndroidBootDiagnosticScenario).fetchOne('external-recovery-after-revocation');
      assert.equal(recoveryReady.assessment, 'confirmed');
      assert.equal((await recoveryReady.$link.observation.fetchOne()).observationId, 'post-dbx-recovery-ready');
      const writeFailure = await client(AndroidReleaseProcedureObservation).fetchOne('enrolled-esp-restore-failure');
      assert.equal(writeFailure.outcome, 'blocked');
      assert.match((await writeFailure.$link.source.fetchOne()).url, /058742c7/);
      const fileDiagnoses = (await writeFailure.$link.diagnosticScenarios.fetchPage()).data;
      assert.equal(assessment(fileDiagnoses, 'esp-restore-stage'), 'confirmed');
      assert.equal(assessment(fileDiagnoses, 'esp-fat-file-mutation'), 'candidate');
      assert.equal(assessment(fileDiagnoses, 'esp-flush-or-readback'), 'candidate');
      assert.equal(assessment(fileDiagnoses, 'current-esp-transfer-buffer'), 'candidate');
      const priorLowPage = await client(AndroidBootDiagnosticScenario).fetchOne('prior-low-page-file-readback');
      assert.equal(priorLowPage.assessment, 'confirmed');
      assert.equal((await priorLowPage.$link.observation.fetchOne()).observationId, 'prior-device-low-page-efi-install');
      const vmLowPage = await client(AndroidBootDiagnosticScenario).fetchOne('vm-low-page-repair-and-reboot');
      assert.equal(vmLowPage.assessment, 'confirmed');
      const simulatedRestart = await vmLowPage.$link.observation.fetchOne();
      assert.equal(simulatedRestart.scope, 'isolated-vm');
      assert.match((await simulatedRestart.$link.source.fetchOne()).url, /bea5988a/);
      const repaired = await client(AndroidBootDiagnosticScenario).fetchOne('physical-low-page-repair');
      const deviceRepair = await repaired.$link.observation.fetchOne();
      assert.equal(deviceRepair.scope, 'shipment-device');
      assert.equal(deviceRepair.outcome, 'verified');
      assert.match(deviceRepair.evidence, /AWAI_ESP_RECOVERY_VERIFIED/);
      const slotHypothesis = await client(AndroidBootDiagnosticScenario).fetchOne('slot-retries-before-factory-restore');
      assert.equal(slotHypothesis.assessment, 'candidate');
      assert.equal((await slotHypothesis.$link.observation.fetchOne()).observationId, 'factory-retry-kernel-handoff');
      const firmwareHypothesis = await client(AndroidBootDiagnosticScenario).fetchOne('firmware-path-at-device-probe');
      assert.equal(firmwareHypothesis.assessment, 'candidate');
      assert.equal((await firmwareHypothesis.$link.observation.fetchOne()).stepId, 'diagnose-product-android-boot');
      const deviceFb = await client(AndroidBootDiagnosticScenario).fetchOne('device-no-card-fb-mapper-abort');
      assert.equal(deviceFb.assessment, 'confirmed');
      const crash = await deviceFb.$link.observation.fetchOne();
      assert.equal(crash.scope, 'shipment-device');
      assert.equal(crash.outcome, 'verified');
      assert.match(crash.evidence, /mapper\/fb/);
      assert.match(deviceFb.reasoning, /未採取/);
      assert.equal((await client(AndroidBootDiagnosticScenario).fetchOne('device-basic-card-other-cause')).assessment, 'excluded-for-attempt');
      const firmwareInit = await client(AndroidReleaseProcedureObservation).fetchOne('physical-amdgpu-firmware-init-failed');
      assert.match(firmwareInit.evidence, /yellow_carp_toc\.bin/);
      const gmAbort = await client(AndroidBootDiagnosticScenario).fetchOne('amdgpu-gm-mapper-abort-after-firmware');
      const labels = await gmAbort.$link.observation.fetchOne();
      assert.equal(labels.scope, 'artifact');
      assert.match(labels.evidence, /mapper\.gm\.so/);
      const textureAbort = await client(AndroidBootDiagnosticScenario).fetchOne('fb-path-texture-abort');
      assert.equal((await textureAbort.$link.observation.fetchOne()).scope, 'isolated-vm');
      const firstExit = await client(AndroidBootDiagnosticScenario).fetchOne('device-loop-first-exit-unknown');
      assert.equal(firstExit.assessment, 'confirmed');
      assert.match(firstExit.reasoning, /シグナル番号は読めていない/);
      const { data: routeActivities } = await client(AndroidDebugRouteActivity).fetchPage({ $pageSize: 100 });
      const { data: routeEdges } = await client(AndroidDebugRouteDependency).fetchPage({ $pageSize: 100 });
      assert.equal(routeActivities.length, debugRouteActivities.length);
      assert.equal(routeEdges.length, debugRouteDependencies.length);
      assert.deepEqual(routeActivities.filter(row => row.basis === 'measured').map(row => row.activityId), ['comet-capture-loop']);
      assert.ok(routeActivities.every(row => row.optimisticSec <= row.expectedSec && row.expectedSec <= row.pessimisticSec));
      const cpm = (routeId: string, phase: string, estimate: 'optimisticSec' | 'expectedSec' | 'pessimisticSec' = 'expectedSec') =>
        criticalPath(routeActivities, routeEdges, routeId, phase, estimate);
      const cometSetup = cpm('comet', 'setup');
      assert.equal(cometSetup.total, 2280);
      assert.deepEqual(cometSetup.critical,
        ['comet-open-session', 'comet-reboot', 'comet-capture-boot', 'comet-read-boot', 'comet-update-scenarios']);
      assert.deepEqual(cometSetup.gates, ['comet-session', 'device-power']);
      assert.equal(cometSetup.activities.find(row => row.activityId === 'comet-read-loop')!.slack, 460);
      const directSetup = cpm('direct', 'setup');
      assert.equal(directSetup.total, 21900);
      assert.deepEqual(directSetup.critical, ['direct-early-sshd', 'direct-repack', 'direct-vm-proof', 'direct-write-image',
        'direct-first-boot', 'direct-read-logs', 'direct-update-scenarios']);
      assert.deepEqual(directSetup.gates, ['comet-session', 'device-power', 'owner-decision', 'uefi-db-key']);
      assert.deepEqual([cpm('comet', 'setup', 'optimisticSec').total, cpm('comet', 'setup', 'pessimisticSec').total], [1140, 4920]);
      assert.deepEqual([cpm('direct', 'setup', 'optimisticSec').total, cpm('direct', 'setup', 'pessimisticSec').total], [11400, 44400]);
      assert.deepEqual([cpm('comet', 'cycle').total, cpm('direct', 'cycle').total], [900, 660]);
      assert.deepEqual(cpm('direct', 'cycle').gates, []);
      assert.throws(() => criticalPath(routeActivities, [...routeEdges,
        { activityId: 'comet-open-session', prerequisiteId: 'comet-update-scenarios' }], 'comet', 'setup'), /cycle/);
      const abortCoverage = await client(AndroidDebugRouteCoverage).where({ question: 'abort-message' }).fetchPage();
      assert.deepEqual(abortCoverage.data.map(row => [row.routeId, row.answer]).sort(), [['comet', 'no'], ['direct', 'yes']]);
      const asIs = await client(AndroidDebugRouteCoverage).fetchOne('direct-product-image-as-is');
      assert.equal(asIs.answer, 'no');
      const override = await client(AndroidBootDiagnosticScenario).fetchOne('product-override-signature-warning');
      assert.equal((await override.$link.observation.fetchOne()).scope, 'shipment-device');
      const vmControl = await client(AndroidBootDiagnosticScenario).fetchOne('vm-readonly-specific-status');
      const vmFileError = await vmControl.$link.observation.fetchOne();
      assert.equal(vmFileError.scope, 'isolated-vm');
      assert.equal(vmFileError.outcome, 'verified');
      assert.match(vmFileError.evidence, /0x800000000000000F/);
      const explicitComet = await client(AndroidBootDiagnosticScenario).fetchOne('selected-comet-recovery-write');
      const selectedAttempt = await explicitComet.$link.observation.fetchOne();
      assert.equal(selectedAttempt.scope, 'shipment-device');
      assert.equal(selectedAttempt.outcome, 'blocked');
      assert.match((await selectedAttempt.$link.source.fetchOne()).url, /c7048e45/);
      const originalEsp = await client(AndroidReleaseProcedureObservation).fetchOne('factory-1796368467-esp-baseline');
      assert.equal(originalEsp.scope, 'artifact');
      assert.match((await originalEsp.$link.source.fetchOne()).url, /d2935805/);
      const asBuilt = (await originalEsp.$link.diagnosticScenarios.fetchPage()).data;
      assert.equal(assessment(asBuilt, 'as-built-esp-readonly'), 'excluded-for-attempt');
      assert.equal(assessment(asBuilt, 'as-built-esp-full'), 'excluded-for-attempt');
      const zygoteScenario = await client(AndroidBootDiagnosticScenario).fetchOne('v4-zygote-cause');
      assert.equal(zygoteScenario.assessment, 'excluded-for-attempt');
      assert.equal((await zygoteScenario.$link.observation.fetchOne()).observationId, 'internal-v4-invalid-input');
      const vmBootFailure = await client(AndroidReleaseProcedureObservation).fetchOne('product-v4-vm-zygote-onrestart');
      assert.equal(vmBootFailure.scope, 'isolated-vm');
      assert.equal(vmBootFailure.outcome, 'blocked');
      assert.equal((await vmBootFailure.$link.step.fetchOne()).stepId, 'diagnose-product-android-boot');
      assert.match((await vmBootFailure.$link.source.fetchOne()).url, /82667260/);
      const physicalBoot = await client(AndroidReleaseProcedureObservation).fetchOne('development-physical-early-boot');
      assert.equal(physicalBoot.scope, 'shipment-device');
      assert.match(physicalBoot.evidence, /開発版/);
      const parity = await client(AndroidReleaseProcedureObservation).fetchOne('product-v4-parity-preflight');
      assert.match(parity.evidence, /mismatch \(radio-firmware\)/);
      assert.equal(productV4BootPreflight.status, 'mismatch');
      assert.deepEqual(productV4BootPreflight.mismatches, ['radio-firmware']);
      const otaParity = await client(AndroidReleaseProcedureObservation).fetchOne('product-ota-parity-preflight');
      assert.match(otaParity.evidence, /1796368468.*mismatch \(radio-firmware\)/);
      const evidence = { expected: 'required-value', observed: 'required-value', sourceId: 'test' };
      const inputs = Object.fromEntries(bootPreflightDimensions.map(dimension => [dimension, evidence]));
      assert.equal(evaluateBootPreflight(inputs).status, 'static-matched');
      assert.deepEqual(evaluateBootPreflight({ ...inputs, graphics: { ...evidence, observed: 'different' } }).mismatches, ['graphics']);
      assert.deepEqual(evaluateBootPreflight({ ...inputs, storage: { ...evidence, sourceId: '' } }).unverified, ['storage']);
      for (const productStep of ['qualify-factory-firmware', 'qualify-ota-firmware']) {
        const step = await client(AndroidReleaseProcedureStep).fetchOne(productStep);
        assert.equal(step.evidenceScope, 'shipment-device');
        assert.deepEqual((await step.$link.observations.fetchPage()).data, []);
      }
      const tpm = await client(AndroidReleaseProcedureStep).fetchOne('verify-tpm-policy');
      const { data: tpmObservations } = await tpm.$link.observations.fetchPage();
      const nvBlocked = tpmObservations.find(row => row.observationId === 'tpm-nv-uninitialized');
      assert.equal(nvBlocked?.outcome, 'blocked');
      assert.equal(nvBlocked?.scope, 'shipment-device');
      assert.match(nvBlocked?.evidence ?? '', /0x14a/);
      assert.match((await nvBlocked.$link.source.fetchOne()).url, /8dfaaecb/);
      const physicalOta = await client(AndroidReleaseProcedureObservation).fetchOne('ota-ab-pending');
      assert.equal(physicalOta.outcome, 'unverified');
      const transport = await client(AndroidReleaseProcedureObservation).fetchOne('ota-delivery-byte-readback');
      assert.equal(transport.scope, 'public-https');
      assert.equal(transport.outcome, 'observed');
      assert.equal((await transport.$link.step.fetchOne()).stepId, 'preflight-ota-transport');
      const labTransfer = await client(AndroidReleaseProcedureObservation).fetchOne('ota-1796368468-lan-readback');
      assert.equal(labTransfer.scope, 'private-wired-http');
      assert.equal(labTransfer.outcome, 'observed');
      assert.equal(labTransfer.observedOn, '2026-12-05');
      assert.match((await labTransfer.$link.source.fetchOne()).url, /23062caa/);
      assert.equal((await labTransfer.$link.step.fetchOne()).evidenceScope, 'public-https');
      const pendingDevice = await client(AndroidReleaseProcedureObservation).fetchOne('ota-1796368468-device-pending');
      assert.equal(pendingDevice.scope, 'shipment-device');
      assert.equal(pendingDevice.outcome, 'unverified');
      assert.equal((await pendingDevice.$link.step.fetchOne()).stepId, 'apply-ota');
      const publicInput = await client(AndroidReleaseProcedureObservation).fetchOne('ota-1796368468-publication-input');
      assert.equal(publicInput.scope, 'artifact');
      assert.equal(publicInput.outcome, 'observed');
      assert.equal((await publicInput.$link.step.fetchOne()).stepId, 'verify-ota');
      const signerStatus = await client(AndroidReleaseProcedureObservation).fetchOne('ota-1796368468-manifest-signer');
      assert.equal(signerStatus.outcome, 'blocked');
      assert.equal((await signerStatus.$link.step.fetchOne()).stepId, 'publish-ota');
      assert.equal(signerStatus.sourceId, publicInput.sourceId);
      const publish = await client(AndroidReleaseProcedureStep).fetchOne('publish-ota');
      assert.deepEqual((await publish.$link.gates.fetchPage()).data.map(gate => [gate.actor, gate.kind, gate.resource]),
        [['owner', 'credential-approval', 'ota-manifest-key']]);
      const coldBoot = await client(AndroidReleaseProcedureStep).fetchOne('cold-boot-nvme');
      assert.deepEqual((await coldBoot.$link.gates.fetchPage()).data.map(gate => gate.resource).sort(), ['comet-session', 'device-power']);
      const pin = await client(AndroidReleaseProcedureStep).fetchOne('pin-release');
      assert.deepEqual((await pin.$link.gates.fetchPage()).data, []);
      const dbGates = await client(AndroidReleaseProcedureGate).where({ resource: 'uefi-db-key' }).fetchPage();
      assert.deepEqual(dbGates.data.map(gate => gate.stepId).sort(), ['build-verify-efi', 'prepare-recovery']);
      const run = await client(AndroidReleaseRun).fetchOne('fixture-run');
      assert.equal((await run.$link.target.fetchOne()).targetId, 'awai-desktop-7735hs');
      const { data: runResults } = await run.$link.results.fetchPage();
      assert.deepEqual(runResults.map(result => [result.stepId, result.outcome, result.basis]), [['pin-release', 'passed', 'verified']]);
      assert.deepEqual((await pin.$link.results.fetchPage()).data.map(result => result.runId), ['fixture-run']);
      const postOta = await client(AndroidReleaseProcedureStep).fetchOne('verify-public-ota');
      assert.equal(postOta.evidenceScope, 'public-https');
      assert.match((await postOta.$link.reference.fetchOne()).url, /AWAI-3064/);
      const prerequisites = await postOta.$link.prerequisites.fetchPage();
      const publication = await prerequisites.data[0].$link.prerequisite.fetchOne();
      assert.equal(publication.stepId, 'publish-ota');
      const releaseGate = await publication.$link.prerequisites.fetchPage();
      const promotionReview = await releaseGate.data[0].$link.prerequisite.fetchOne();
      assert.equal(promotionReview.stepId, 'review-ota-promotion');
      assert.deepEqual(prerequisiteIds(promotionReview.stepId), ['test-rollback', 'qualify-ota-firmware']);
      const osOta = await client(AndroidReleaseStage).fetchOne('ota-build');
      const osOtaRequirements = await osOta.$link.dependencies.fetchPage();
      assert.deepEqual(osOtaRequirements.data.map(row => row.prerequisiteId), ['verify']);
      const fdroidPublication = await client(AndroidReleaseStage).fetchOne('app-publish');
      const fdroidRequirements = await fdroidPublication.$link.dependencies.fetchPage();
      assert.deepEqual(fdroidRequirements.data.map(row => row.prerequisiteId).sort(), ['app-canary', 'ota-publish']);
      const signed = await client(AndroidReleaseAttempt).fetchOne('test-capture');
      const vmCanary = await client(AndroidReleaseAttempt).fetchOne('vm-ota-1796324702-canary');
      assert.equal(vmCanary.scope, 'fixture');
      assert.equal((await vmCanary.$link.configuration.fetchOne()).configurationId, 'gad-isolated-nvme-updater');
      assert.deepEqual((await vmCanary.$link.measurements.fetchPage()).data.map(row => [row.metric, row.value]).sort(),
        [['apply-ui-elapsed', 71700], ['reboot-readback-elapsed', 27000], ['update-engine-install-duration', 64156]]);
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
      const snapshotBudgetBytes = 2064 * 1024;
      t.diagnostic(`Shipment snapshot: ${server.snapshot.carBytes.length} bytes (budget ${snapshotBudgetBytes})`);
      assert.ok(server.snapshot.carBytes.length < snapshotBudgetBytes,
        `Shipment snapshot is ${server.snapshot.carBytes.length} bytes (budget ${snapshotBudgetBytes})`);
    } finally {
      await server.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
