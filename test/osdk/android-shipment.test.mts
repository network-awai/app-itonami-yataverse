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
import { evaluateFactoryInstall } from '../../examples/android-os/factory-install-policy.mts';
import { osOtaSigningGate } from '../../examples/android-os/release-operations.mts';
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
    const session = {
      sessionId: 'test-signing-session', baselineId: '7735hs-nvme-first-product',
      inputSha256: '2'.repeat(64), scope: 'os-target-files-and-full-ota', state: 'signing',
      authenticationObservedAt: '2026-12-03T03:19:00Z', observedAt: '2026-12-03T03:20:00Z', maximumRuntimeSeconds: 6900,
      internalFixtureField: 'excluded-from-osdk',
    } as const;
    await assert.rejects(async () =>
      startShipmentCatalog(join(directory, 'invalid-store'), [], [{ ...session, baselineId: 'no-baseline' }]),
    /Invalid signing-session observation/);
    const successor = {
      ...session, sessionId: 'test-signing-successor', inputSha256: '3'.repeat(64),
      credentialAuthorizationId: session.sessionId, scope: 'os-target-files-and-incremental-ota',
    } as const;
    await assert.rejects(async () =>
      startShipmentCatalog(join(directory, 'invalid-authorization'), [], [successor]),
    /Invalid signing-session observation/);
    const transfer = { ...capture, attemptId: 'dev-transfer', stageId: 'transfer', scope: 'development', status: 'succeeded' } as const;
    const devSigning = { ...transfer, attemptId: 'dev-signing', stageId: 'ota-dev-sign' } as const;
    const devCanary = { ...transfer, attemptId: 'dev-canary', stageId: 'ota-canary' } as const;
    const server = await startShipmentCatalog(join(directory, 'store'), [capture, transfer, devSigning, devCanary], [session, successor]);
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
      assert.equal(data.length, 51);
      const otaChecks = data.filter(row => row.group === 'ota');
      assert.equal(otaChecks.length, 21);
      assert.ok(otaChecks.every(row => row.sourceId === 'awai-7735hs-ota-policy-20261206'
        && ['2026-12-06', '2026-12-18'].includes(row.observedOn)));
      assert.match((await read('objects/AndroidSource/awai-7735hs-ota-policy-20261206')).url, /AWAI-4293$/);
      assert.equal((await read('objects/AndroidShipmentCheckpoint/ota-check-interrupted-update')).device, '7735HS の実機で確認');
      assert.equal((await read('objects/AndroidShipmentCheckpoint/ota-check-boot-fallback')).device, '7735HS の実機で確認');
      assert.match((await read('objects/AndroidShipmentCheckpoint/ota-check-engine-timestamp')).device, /実機は未確認/);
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
      assert.match(signingInputs.artifact, /1796290298、1796300684、1796301725.*鍵の読み出し前.*拒否/);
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
      const vaultRoles = firmwareRoles.filter(row => row.status === 'custody-readback-verified');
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
      assert.ok(routes.some(row => row.configurationId === 'buildhost-wired-payload' && row.disposition === 'qualification-required'));
      assert.deepEqual(routes.filter(row => row.sourceId === 'awai-7735hs-native-signing-cutover')
        .map(row => [row.configurationId, row.disposition]).sort(), [
        ['buildhost-native-keyless-ota', 'selected-for-qualification'],
        ['mac-native-efi-signer', 'selected-for-qualification'],
        ['vm-loop-ext4', 'fallback-only'],
      ]);
      const nativeMeasurement = await read('objects/AndroidReleaseMeasurement/recovery-mac-native-efi-wrapper-fixture-sign-and-verify-wall');
      assert.equal(nativeMeasurement.value, 368);
      const schedule = (await read('objects/AndroidShipmentScheduleScenario')).data;
      const otaScenarios = schedule.filter(row => row.sourceId === 'awai-7735hs-post-efi-ota-plan');
      assert.deepEqual(otaScenarios.map(row => [row.status, row.minMinutes, row.maxMinutes]).sort(), [
        ['comparison', 165, 240], ['contingency', 150, 235], ['selected', 120, 175],
      ]);
      const scheduleTasks = JSON.parse(otaScenarios.find(row => row.status === 'selected').schedule);
      const publish = scheduleTasks.find(row => row.taskId === 'publish');
      assert.equal(publish.latestPlannedStartMinutes, 140);
      assert.deepEqual(publish.after, ['recovery', 'prepare-feed']);
      assert.match((await read('objects/AndroidShipmentScheduleTask/publish')).evidence, /HTTP 206/);
      const efiPlan = schedule.find(row => row.scenarioId === '7735hs-product-efi-parallel');
      assert.deepEqual([efiPlan.minMinutes, efiPlan.maxMinutes], [150, 280]);
      const coldBoot = JSON.parse(efiPlan.schedule).find(row => row.taskId === 'efi-cold-boot');
      assert.deepEqual(coldBoot.after, ['efi-assemble', 'efi-enroll']);
      assert.match((await read('objects/AndroidShipmentScheduleTask/efi-cold-boot')).evidence, /AVB green/);
      const internalRecovery = await read('objects/AndroidRecoveryProfile/7735hs-nvme-recovery');
      const externalRecovery = await read('objects/AndroidRecoveryProfile/7735hs-external-recovery');
      const androidRecovery = await read('objects/AndroidRecoveryProfile/7735hs-android-vendor-boot-recovery');
      assert.equal(androidRecovery.targetId, 'awai-desktop-7735hs');
      assert.equal(androidRecovery.status, 'planned');
      assert.match(androidRecovery.bootLocation, /vendor_boot_a\/b/);
      assert.match(androidRecovery.bootSelection, /製品 EFI.*Reboot system now.*通常起動/);
      assert.match(androidRecovery.completionEvidence, /実機未検証.*userdata/);
      const androidRecoveryDecision = await read('objects/AndroidSource/' + androidRecovery.sourceId);
      assert.match(androidRecoveryDecision.url, /AWAI-3612#comment-c0f9712d-058f-45de-ac53-47886606f34b$/);
      assert.match(internalRecovery.completionEvidence, /両スロットが起動不能.*ログイン不要/);
      assert.equal(internalRecovery.label, 'Awai OS Recovery');
      assert.match(internalRecovery.bootSelection, /NVMe の起動メニュー.*試行回数を消費しない/);
      assert.match(internalRecovery.diskWritePolicy, /署名済み OTA.*明示確認.*データ初期化/);
      assert.match(internalRecovery.completionEvidence, /データ保持.*不正署名.*消去後の Welcome/);
      assert.match(externalRecovery.bootLocation, /Comet 仮想 USB または物理 USB/);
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
      const { AndroidBuildFamily, AndroidBuildTarget, AndroidSigningBaseline, AndroidSigningSession, AndroidAppPublisherSigning, AndroidRepositorySigning, AndroidReleaseStage, AndroidReleaseAttempt, AndroidReleaseOptimizationPlan } = await import(pathToFileURL(bundle).href);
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
      const sessions = await baseline.$link.signingSessions.fetchPage();
      assert.deepEqual(sessions.data.map(row => row.sessionId).sort(), [session.sessionId, successor.sessionId]);
      const reused = await client(AndroidSigningSession).fetchOne(successor.sessionId);
      assert.equal(reused.credentialAuthorizationId, session.sessionId);
      assert.equal(reused.scope, 'os-target-files-and-incremental-ota');
      const observedSession = await client(AndroidSigningSession).fetchOne(session.sessionId);
      assert.equal(observedSession.state, 'signing');
      assert.equal(observedSession.maximumRuntimeSeconds, 6900);
      assert.equal(observedSession.inputSha256, session.inputSha256);
      assert.equal((await observedSession.$link.baseline.fetchOne()).baselineId, baseline.baselineId);
      const storedSession = await read('objects/AndroidSigningSession/' + session.sessionId);
      assert.equal(storedSession.internalFixtureField, undefined);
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
      assert.doesNotMatch(repository.repositoryUrl, /https?:\/\//);
      assert.match(repository.certificateSha256, /^[a-f0-9]{64}$/);
      assert.ok(publisherRows.data.every(row => row.certificateEvidence !== repository.certificateSha256));
      assert.equal(repository.custodyStatus, 'custody-readback-verified');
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
      assert.equal(stages.data.length, 25);
      const nvme = await client(AndroidReleaseStage).fetchOne('nvme');
      const requirements = await nvme.$link.dependencies.fetchPage();
      assert.deepEqual(requirements.data.map(row => row.prerequisiteId).sort(), ['firmware', 'verify']);
      for (const [stageId, dependencies] of [
        ['firmware-trust', []],
        ['firmware-tpm', []],
        ['firmware-persist', []],
        ['firmware-link', ['firmware-persist', 'firmware-tpm', 'gbl-checkout-preflight']],
        ['firmware-hil', ['firmware-link', 'firmware-trust', 'verify']],
      ] as const) {
        const stage = await client(AndroidReleaseStage).fetchOne(stageId);
        assert.deepEqual((await stage.$link.dependencies.fetchPage()).data.map(row => row.prerequisiteId).sort(), dependencies);
      }
      const osOta = await client(AndroidReleaseStage).fetchOne('ota-build');
      const osOtaRequirements = await osOta.$link.dependencies.fetchPage();
      assert.deepEqual(osOtaRequirements.data.map(row => row.prerequisiteId), ['verify']);
      const fdroidPublication = await client(AndroidReleaseStage).fetchOne('app-publish');
      const fdroidRequirements = await fdroidPublication.$link.dependencies.fetchPage();
      assert.deepEqual(fdroidRequirements.data.map(row => row.prerequisiteId).sort(), ['app-canary', 'ota-publish']);
      const signingEvidence = await Promise.all([transfer, devSigning, devCanary].map(row =>
        client(AndroidReleaseAttempt).fetchOne(row.attemptId)));
      assert.equal(osOtaSigningGate('ota-dev-sign', transfer.releaseId, signingEvidence).ready, true);
      assert.equal(osOtaSigningGate('ota-dev-test', transfer.releaseId, signingEvidence).ready, true);
      assert.deepEqual(osOtaSigningGate('ota-build', transfer.releaseId, signingEvidence).missing, ['verify']);
      assert.deepEqual(osOtaSigningGate('ota-publish', transfer.releaseId, signingEvidence).missing, ['ota-canary']);
      assert.deepEqual(osOtaSigningGate('ota-dev-sign', 'other-release', signingEvidence).missing, ['transfer']);
      const checkoutFailure = await client(AndroidReleaseAttempt).fetchOne('gbl-checkout-case-collision');
      assert.equal(checkoutFailure.status, 'failed');
      assert.equal((await checkoutFailure.$link.configuration.fetchOne()).qualification, 'gbl-checkout-incompatible');
      assert.match((await checkoutFailure.$link.evidence.fetchOne()).url, /AWAI-3612#comment-/);
      const signed = await client(AndroidReleaseAttempt).fetchOne('test-capture');
      const vmCanary = await client(AndroidReleaseAttempt).fetchOne('vm-ota-1796324702-canary');
      assert.equal(vmCanary.scope, 'fixture');
      assert.equal((await vmCanary.$link.configuration.fetchOne()).configurationId, 'buildhost-isolated-nvme-updater');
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
      assert.equal(optimization.data.length, 9);
      for (const plan of optimization.data) {
        assert.equal(plan.status, 'proposed');
        assert.equal(plan.unit, 'ms');
        assert.equal(plan.minimumRunsPerArm, 3);
        const prerequisites = await plan.$link.prerequisites.fetchPage({ $pageSize: 10 });
        for (const dependency of prerequisites.data) {
          assert.ok((await dependency.$link.prerequisite.fetchOne()).wave < plan.wave);
        }
      }
      const compression = analyzeRelease('7735hs-1796285576');
      assert.deepEqual(compression.comparisons.map(row => [row.scope, row.workload, row.configurations]), [
        ['fixture', 'vendor-boot-lz4-verified-reuse', [{ configurationId: 'host-verified-vendor-boot-reuse', sampleCount: 3, medianMs: 350 }]],
        ['fixture', 'vendor-boot-lz4-roundtrip', [{ configurationId: 'buildhost-native-vendor-boot-relay', sampleCount: 3, medianMs: 75499 }]],
        ['fixture', 'vendor-boot-lz4', [
          { configurationId: 'buildhost-native-vendor-boot-fixture', sampleCount: 3, medianMs: 16070 },
          { configurationId: 'host-arm-vendor-boot-fixture', sampleCount: 1, medianMs: 19700 },
        ]],
      ]);
      const translated = compression.observations.find(row => row.attemptId === 'vendor-boot-lz4-lima-product-window');
      assert.equal(translated?.scope, 'product');
      assert.deepEqual(translated.measurements.map(row => [row.metric, row.value]), [['logged-window-duration', 719000]]);
      const nativePlan = await client(AndroidReleaseOptimizationPlan).fetchOne('native-x86-vendor-boot');
      assert.equal((await nativePlan.$link.observations.fetchPage({ $pageSize: 15 })).data.length, 11);
      const apex = await client(AndroidReleaseOptimizationPlan).fetchOne('apex-scratch-layout');
      assert.equal((await apex.$link.stage.fetchOne()).stageId, 'sign');
      const { data: observations } = await apex.$link.observations.fetchPage({ $pageSize: 10 });
      const attempts = await Promise.all(observations.map(observation => observation.$link.attempt.fetchOne()));
      assert.deepEqual(attempts.map(attempt => attempt.status), ['observed-lower-bound', 'observed-lower-bound']);
      const apexMeasurements = await Promise.all(attempts.map(attempt => attempt.$link.measurements.fetchPage()));
      assert.deepEqual(apexMeasurements.flatMap(page => page.data.map(row => [row.metric, row.value])),
        [['elapsed-lower-bound', 369000], ['elapsed-lower-bound', 75000]]);
      assert.ok(analysis.observations.some(row => row.attemptId === 'buildhost-nbd-read-error' && row.status === 'failed'));
      assert.ok(!analysis.comparisons.some(row => row.workload === 'apex-single-extraction'));
      // Ceiling raised from 1 MiB on 2026-12-06 (owner decision, AWAI-4301) to hold the OTA checks; 1,142,177 bytes then.
      assert.ok(server.snapshot.carBytes.length < 2 * 1024 * 1024, String(server.snapshot.carBytes.length));
    } finally {
      await server.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
