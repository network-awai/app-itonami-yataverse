import { readFileSync } from 'node:fs';
import type { OntologyModel } from '../../src/osdk/model.mts';
import { startAndroidCatalog } from './build.mts';
import { buildFamilies, buildLayers, buildSources, buildTargets } from './build-targets.mts';

import { releaseAttempts, releaseConfigurations, releaseDependencies, releaseMeasurements, releaseStages } from './release-operations.mts';
import { releaseCaptureRows, type ReleaseCapture } from './release-capture.mts';

const targetId = 'awai-desktop-7735hs';
export const shipmentObservedOn = '2026-12-03';
const awai = 'https://github.com/network-awai/awai-os';
const revision = '9639d4eda1df27eeba5a49e77ee3ebcca86e4fb5';
const apps = 'awai-shipment-apps';
const initialSigningDecision = '7735hs-initial-signing-decision';
const publisherDecisionId = '7735hs-standard-app-publisher-decision';

export const shipmentSources = [
  { sourceId: 'awai-release-timing', label: '7735HS リリースの計測証跡',
    url: 'https://linear.app/kotobalabs/issue/AWAI-4259' },
  { sourceId: apps, label: '標準アプリ署名の出荷入力', url: awai + '/blob/' + revision + '/android/desktop/mainline-standard-apps/README.md' },
  { sourceId: publisherDecisionId, label: '7735HS 初回標準 APK の発行元鍵決定',
    url: 'https://linear.app/kotobalabs/issue/AWAI-4094#comment-5a2cda13-24a1-4f6d-9a24-8f3beb4c028d' },
  { sourceId: initialSigningDecision, label: '7735HS 初回 NVMe 製品版の署名承認',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3064#comment-5d2aa7f4-bf35-4b74-a4d7-0bb672aade6e' },
  { sourceId: 'awai-shipment-ota', label: 'AWAI-3064 署名付き OTA 受入', url: 'https://linear.app/kotobalabs/issue/AWAI-3064' },
  { sourceId: 'awai-shipment-fdroid', label: '署名付き F-Droid リポジトリ手順', url: awai + '/blob/' + revision + '/deploy/fdroid/README.md' },
  { sourceId: 'awai-shipment-installer', label: 'Mainline Generic へのインストーラ統合', url: awai + '/pull/622' },
  { sourceId: 'awai-shipment-store-v17', label: 'Store v17 署名と QA 照合', url: 'https://linear.app/kotobalabs/issue/AWAI-4094' },
].map(source => ({ ...source, publisher: 'Awai Network', revision: source.url.startsWith('https://linear.app/') ? 'issue' : revision, reviewedOn: shipmentObservedOn }));

export const shipmentCheckpoints = [
  { checkpointId: 'ota', group: 'os', label: '署名付き A/B OTA', subject: 'Awai OS Meiji',
    artifact: '製品署名済み A/B 成果物は未照合', publication: '製品 OTA の公開未確認',
    device: 'NVMe 上の実機更新未確認', sourceId: 'awai-shipment-ota' },
  { checkpointId: 'fdroid', group: 'os', label: '署名付き F-Droid リポジトリ', subject: '標準アプリ6種',
    artifact: '署名済みインデックスの検証コードあり', publication: '6種が揃った公開 HTTPS スナップショットは未確認',
    device: '実機での取得と署名検証は未確認', sourceId: 'awai-shipment-fdroid' },
  { checkpointId: 'installer', group: 'os', label: 'PackageInstaller と特権 AIDL', subject: 'Itonami Store / Awai Update Installer',
    artifact: 'Mainline Generic 用ステージを main に統合', publication: '製品イメージへの収録未確認',
    device: '実機での承認・更新・データ保持は未確認', sourceId: 'awai-shipment-installer' },
  ...[
    ['murakumo', 'Murakumo', 'network.awai.murakumo', '出荷用署名未確認'],
    ['itonami', 'Itonami', 'network.itonami.app', '出荷用署名未確認'],
    ['gaka', 'Gaka', 'network.awai.gaka', '出荷用署名未確認'],
    ['dougaka', 'Dougaka', 'network.itonami.dougaka', '出荷用署名未確認'],
    ['drive', 'Awai Drive', 'network.awai.drive', '出荷用署名未確認'],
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
  signedArtifactStatus: 'not-yet-verified',
  deviceAcceptanceStatus: 'not-yet-verified',
  publicationStatus: 'not-yet-verified',
}];

export const appPublisherSigning = shipmentCheckpoints.filter(row => row.group === 'app').map(row => ({
  packageName: row.subject,
  label: row.label,
  checkpointId: row.checkpointId,
  sourceId: publisherDecisionId,
  approvedOn: '2026-12-03',
  continuity: '次版では同じ package と記録済み発行元証明書を照合する。鍵変更時の移行とデータ保持は別に検証する。',
  ...(row.checkpointId === 'store' ? {
    status: 'existing-certificate-verified',
    role: 'Awai OS Production Store Release',
    certificateEvidence: '424f814de7f56a3302f38dcb5a72ed14c2eb7692816a435145dfbc4493f849d5',
  } : {
    status: 'creation-approved',
    role: row.checkpointId === 'drive'
      ? 'Awai Android Publisher — network.awai.drive'
      : 'Awai Android Publisher — Murakumo IPC',
    continuity: row.checkpointId === 'drive'
      ? '次版では同じ package と記録済み発行元証明書を照合する。'
      : '現行の許可パッケージ間 IPC は同一署名を要求する。次版で4パッケージの発行元証明書を照合する。',
    certificateEvidence: '発行元証明書の SHA-256 は作成と照合の後に記録する。',
  }),
}));

export const shipmentModel: OntologyModel = JSON.parse(readFileSync(
  new URL('./shipment.model.json', import.meta.url), 'utf8',
));

export function startShipmentCatalog(directory: string, captures: ReleaseCapture[] = []) {
  const captured = releaseCaptureRows(captures);
  return startAndroidCatalog(directory, shipmentModel, {
    AndroidReleaseStage: releaseStages,
    AndroidReleaseDependency: releaseDependencies,
    AndroidReleaseConfiguration: releaseConfigurations,
    AndroidReleaseAttempt: [...releaseAttempts, ...captured.attempts],
    AndroidReleaseMeasurement: [...releaseMeasurements, ...captured.measurements],
    AndroidShipmentCheckpoint: shipmentCheckpoints,
    AndroidSource: [...shipmentSources, ...buildSources],
    AndroidBuildFamily: buildFamilies,
    AndroidBuildTarget: buildTargets,
    AndroidBuildLayer: buildLayers,
    AndroidSigningBaseline: signingBaselines,
    AndroidAppPublisherSigning: appPublisherSigning,
    AndroidTarget: [
      { targetId, label: 'Awai Desktop Ryzen 7 7735HS', environment: 'physical', architecture: 'x86_64' },
      { targetId: 'moto-g05', label: 'Motorola moto g05', environment: 'physical', architecture: 'arm64' },
    ],
  });
}
