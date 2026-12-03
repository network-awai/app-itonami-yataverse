import { releaseOptimizationAttempts, releaseOptimizationDependencies, releaseOptimizationEvidence, releaseOptimizationMeasurements, releaseOptimizationPlans, releaseOptimizationSources } from './release-optimization.mts';
import { buildFamilies, buildLayers, buildSources, buildTargets } from './build-targets.mts';
import { releaseAttempts, releaseConfigurations, releaseDependencies, releaseMeasurements, releaseStages } from './release-operations.mts';
import { releaseSchedule, releaseScheduleDependencies, releaseScheduleSteps, summarizeReleaseSchedule } from './release-schedule.mts';
import { releaseResourceRelations, releaseResources, releaseResourceUses } from './release-resources.mts';

const targetId = 'awai-desktop-7735hs';
export const shipmentObservedOn = '2026-12-03';
const awai = 'https://github.com/network-awai/awai-os';
const revision = '9639d4eda1df27eeba5a49e77ee3ebcca86e4fb5';
const apps = 'awai-shipment-apps';
const initialSigningDecision = '7735hs-initial-signing-decision';
const publisherDecisionId = '7735hs-standard-app-publisher-decision';
const repositoryDecisionId = '7735hs-fdroid-repository-signer-decision';
const signedCandidateVersions: Record<string, number> = {
  murakumo: 1000, itonami: 1004, gaka: 1001, dougaka: 1000, drive: 1000, store: 17,
};

export const shipmentSources = [
  ...releaseOptimizationSources,
  { sourceId: 'awai-release-timing', label: '7735HS リリースの計測証跡',
    url: 'https://linear.app/kotobalabs/issue/AWAI-4259' },
  { sourceId: 'awai-efi-reference-build', label: 'gad の x64 EFI 参照ビルド照合',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3612#comment-ad386af1-c849-4d6f-9ed1-e732353cefbf' },
  { sourceId: 'awai-ota-draft-assets', label: '正式 OTA 候補のドラフトと配信ファイル',
    url: awai + '/releases/tag/untagged-7a7c67f222781cc9e0c6' },
  { sourceId: 'awai-standard-apps-stage', label: '標準アプリの収録と署名の追跡',
    url: 'https://linear.app/kotobalabs/issue/AWAI-4094' },
  { sourceId: 'awai-generic-efi-handoff', label: 'AWAI-3612 x64 EFI 実装と製品要件',
    url: awai + '/blob/cf763e3261bf5f5d7b96806129c5b71ea29cd725/android/desktop/mainline-generic/efi/README.md',
    revision: 'cf763e3261bf5f5d7b96806129c5b71ea29cd725' },
  { sourceId: apps, label: '標準アプリ署名の出荷入力', url: awai + '/blob/' + revision + '/android/desktop/mainline-standard-apps/README.md' },
  { sourceId: repositoryDecisionId, label: '7735HS 専用 F-Droid リポジトリ鍵の承認',
    url: 'https://linear.app/kotobalabs/issue/AWAI-4261#comment-ea510e8d-1d71-467b-87f4-daee5f0b9694' },
  { sourceId: publisherDecisionId, label: '7735HS 初回標準 APK の発行元鍵決定',
    url: 'https://linear.app/kotobalabs/issue/AWAI-4094#comment-5a2cda13-24a1-4f6d-9a24-8f3beb4c028d' },
  { sourceId: initialSigningDecision, label: '7735HS 初回 NVMe 製品版の署名承認',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3064#comment-5d2aa7f4-bf35-4b74-a4d7-0bb672aade6e' },
  { sourceId: 'awai-shipment-ota', label: 'AWAI-3064 署名付き OTA 受入', url: 'https://linear.app/kotobalabs/issue/AWAI-3064' },
  { sourceId: 'awai-shipment-fdroid', label: '署名付き F-Droid リポジトリ手順', url: awai + '/blob/' + revision + '/deploy/fdroid/README.md' },
  { sourceId: 'awai-shipment-installer', label: 'Mainline Generic へのインストーラ統合', url: awai + '/pull/622' },
  { sourceId: 'awai-shipment-store-v17', label: 'Store v17 署名と QA 照合', url: 'https://linear.app/kotobalabs/issue/AWAI-4094' },
].map(source => ({ ...source, publisher: 'Awai Network', revision: ('revision' in source && source.revision) || (source.url.startsWith('https://linear.app/') ? 'issue' : revision), reviewedOn: shipmentObservedOn }));

export const shipmentCheckpoints = [
  { checkpointId: 'ota', group: 'os', label: '署名付き A/B OTA', subject: 'Awai OS Meiji',
    artifact: 'ビルド 1796262941 の製品署名済み A/B OTA を独立検証済み', publication: 'GitHub ドラフトに格納。公開フィードでは未配信',
    device: 'NVMe 上の実機更新未確認', sourceId: 'awai-shipment-ota' },
  { checkpointId: 'fdroid', group: 'os', label: '署名付き F-Droid リポジトリ', subject: '標準アプリ6種',
    artifact: '署名済みインデックスの検証コードあり', publication: '6種が揃った公開 HTTPS スナップショットは未確認',
    device: '実機での取得と署名検証は未確認', sourceId: 'awai-shipment-fdroid' },
  { checkpointId: 'installer', group: 'os', label: 'PackageInstaller と特権 AIDL', subject: 'Itonami Store / Awai Update Installer',
    artifact: 'Mainline Generic 用ステージを main に統合', publication: '製品イメージへの収録未確認',
    device: '実機での承認・更新・データ保持は未確認', sourceId: 'awai-shipment-installer' },
  ...[
    ['murakumo', 'Murakumo', 'network.awai.murakumo', '発行元署名済みの候補 APK v1000 を照合'],
    ['itonami', 'Itonami', 'network.itonami.app', '発行元署名済みの候補 APK v1004 を照合'],
    ['gaka', 'Gaka', 'network.awai.gaka', '発行元署名済みの候補 APK v1001 を照合'],
    ['dougaka', 'Dougaka', 'network.itonami.dougaka', '発行元署名済みの候補 APK v1000 を照合'],
    ['drive', 'Awai Drive', 'network.awai.drive', '発行元署名済みの候補 APK v1000 を照合'],
    ['store', 'Itonami Store', 'network.awai.store', '製品署名済み v17 の APK を QA リポジトリで照合'],
  ].map(([checkpointId, label, subject, artifact]) => ({
    checkpointId, group: 'app', label, subject, artifact,
    sourceId: checkpointId === 'store' ? 'awai-shipment-store-v17' : apps,
    publication: '7735HS 向け F-Droid 配信未確認',
    device: '署名付き更新とデータ保持は未確認',
  })),
].map(checkpoint => ({ ...checkpoint, targetId, observedOn: shipmentObservedOn }));

export const signingBaselines = [{
  baselineId: '7735hs-nvme-first-product',
  label: 'Awai OS Meiji 7735HS 初回 NVMe 製品版',
  buildTargetId: '7735hs-generic-awai-ab',
  sourceId: initialSigningDecision,
  approvedOn: '2026-12-03',
  approvalStatus: 'owner-approved',
  installRoute: '初回は製品版を NVMe の A/B 構成で導入する。',
  apkApexSigning: '今回承認された製品 APK・APEX 鍵セットを使用する。個々の標準アプリの発行元署名は維持する。',
  otaSigning: '7735HS 用の専用 OTA 証明書を使用する。証明書の照合と署名チャレンジを検証済み。',
  avbSigning: '7735HS 専用の製品 AVB 鍵を使用する。秘密鍵は 21mbp の Keychain で管理する。',
  otaLineage: '今回の初回製品版を以後の OTA の起点とする。旧署名の開発版からの OTA 互換は未確認。',
  signedArtifactStatus: 'verified',
  deviceAcceptanceStatus: 'not-yet-verified',
  publicationStatus: 'not-yet-verified',
}];

export const appPublisherSigning = shipmentCheckpoints.filter(row => row.group === 'app').map(row => ({
  packageName: row.subject,
  label: row.label,
  checkpointId: row.checkpointId,
  sourceId: publisherDecisionId,
  approvedOn: '2026-12-03',
  signedCandidateVersionCode: signedCandidateVersions[row.checkpointId],
  continuity: '次版では同じ package と記録済み発行元証明書を照合する。鍵変更時の移行とデータ保持は別に検証する。',
  ...(row.checkpointId === 'store' ? {
    status: 'existing-certificate-verified',
    role: 'Awai OS Production Store Release',
    certificateEvidence: '424f814de7f56a3302f38dcb5a72ed14c2eb7692816a435145dfbc4493f849d5',
  } : {
    status: 'custody-verified',
    role: row.checkpointId === 'drive'
      ? 'Awai Android Publisher — network.awai.drive'
      : 'Awai Android Publisher — Murakumo IPC',
    continuity: row.checkpointId === 'drive'
      ? '次版では同じ package と記録済み発行元証明書を照合する。'
      : '現行の許可パッケージ間 IPC は同一署名を要求する。次版で4パッケージの発行元証明書を照合する。',
    certificateEvidence: row.checkpointId === 'drive'
      ? '0edfbeb60127d4b69e98fd584206f8e9323b623d768b02e33280d66c90c95a85'
      : '24cb740848c3fd946decb46f3d0b6b871b7d3ce097a30eb30f5ddcd5d81c67f4',
  }),
}));

export const repositorySigning = [{
  repositorySigningId: '7735hs-fdroid-production',
  checkpointId: 'fdroid',
  sourceId: repositoryDecisionId,
  role: 'Awai F-Droid Repository — 7735HS Production',
  repositoryUrl: 'https://ota.awai.network/v1/pc/standard-apps/fdroid/repo/',
  certificateSha256: 'c20608ffac16c5aacbdb014586b1b9f406c1ff29b2739c1d1f1085ea8f087e4c',
  custodyStatus: 'vault-readback-verified',
  publicationStatus: 'not-yet-published',
  approvedOn: '2026-12-03',
}];

const { parallel, sequentialMinutes } = summarizeReleaseSchedule();

export const shipmentRows = {
  AndroidReleaseStage: releaseStages,
  AndroidReleaseSchedule: [{ ...releaseSchedule,
    parallelMinMinutes: parallel[0].elapsedMinutes, parallelMaxMinutes: parallel[1].elapsedMinutes,
    serialMinMinutes: sequentialMinutes[0], serialMaxMinutes: sequentialMinutes[1],
  }],
  AndroidReleaseScheduleStep: releaseScheduleSteps,
  AndroidReleaseScheduleDependency: releaseScheduleDependencies,
  AndroidReleaseResource: releaseResources,
  AndroidReleaseResourceUse: releaseResourceUses,
  AndroidReleaseResourceRelation: releaseResourceRelations,
  AndroidReleaseDependency: releaseDependencies,
  AndroidReleaseConfiguration: releaseConfigurations,
  AndroidReleaseAttempt: [...releaseAttempts, ...releaseOptimizationAttempts],
  AndroidReleaseMeasurement: [...releaseMeasurements, ...releaseOptimizationMeasurements],
  AndroidReleaseOptimizationPlan: releaseOptimizationPlans,
  AndroidReleaseOptimizationDependency: releaseOptimizationDependencies,
  AndroidReleaseOptimizationEvidence: releaseOptimizationEvidence,
  AndroidShipmentCheckpoint: shipmentCheckpoints,
  AndroidSource: [...shipmentSources, ...buildSources],
  AndroidBuildFamily: buildFamilies,
  AndroidBuildTarget: buildTargets,
  AndroidBuildLayer: buildLayers,
  AndroidSigningBaseline: signingBaselines,
  AndroidAppPublisherSigning: appPublisherSigning,
  AndroidRepositorySigning: repositorySigning,
  AndroidTarget: [
    { targetId, label: 'Awai Desktop Ryzen 7 7735HS', environment: 'physical', architecture: 'x86_64' },
    { targetId: 'moto-g05', label: 'Motorola moto g05', environment: 'physical', architecture: 'arm64' },
  ],
};
