import { productEfiSourceId, productEfiScenarios, productEfiTasks } from './product-efi-plan.mts';
import { releaseOptimizationAttempts, releaseOptimizationDependencies, releaseOptimizationEvidence, releaseOptimizationMeasurements, releaseOptimizationPlans, releaseOptimizationSources } from './release-optimization.mts';
import { postEfiOtaPlanSourceId, postEfiOtaScenarios, postEfiOtaTasks } from './post-efi-ota-plan.mts';
import { otaPolicyCheckpoints, otaPolicySources } from './ota-policy.mts';
import { buildFamilies, buildLayers, buildSources, buildTargets } from './build-targets.mts';
import { factoryInstallPolicies, factoryInstallPolicySourceId } from './factory-install-policy.mts';
import { gblCheckoutSourceId, macNativeEfiFixtureSourceId, nativeSigningCutoverSourceId, physicalFactorySignedSourceId, physicalFactorySignTimingSource, productionFullOtaSourceId, productionOtaParitySourceId, releaseAttempts, releaseConfigurations, releaseDependencies, releaseMeasurements, releaseRouteDecisions, releaseRouteDecisionSourceId, releaseStages, vmOtaBootBSource } from './release-operations.mts';

const targetId = 'awai-desktop-7735hs';
export const shipmentObservedOn = '2026-12-03';
const awai = 'https://github.com/network-awai/awai-os';
const revision = '9639d4eda1df27eeba5a49e77ee3ebcca86e4fb5';
const apps = 'awai-shipment-apps';
const initialSigningDecision = '7735hs-initial-signing-decision';
const publisherDecisionId = '7735hs-standard-app-publisher-decision';
const repositoryDecisionId = '7735hs-fdroid-repository-signer-decision';
const otaRouteReadbackId = 'awai-shipment-product-ota-route-readback';
const nvmeBootReadbackId = 'awai-shipment-nvme-vbmeta-readback';
const signingFstabReadbackId = 'awai-shipment-signing-fstab-readback';
const androidBootstrapReadbackId = 'awai-shipment-android-bootstrap-readback';
const bootControlReadbackId = 'awai-shipment-boot-control-readback';
const drmAuditReadbackId = 'awai-shipment-drm-audit-readback';
const welcomeReadbackId = 'awai-shipment-welcome-readback';
const vmOtaReadbackId = 'awai-shipment-vm-ota-readback';
const vmUpdateCheckSourceId = 'awai-shipment-vm-ota-https-readback';
const isoFeedDeploymentSourceId = 'awai-shipment-iso-feed-deployment';
const physicalGpuReadbackSourceId = 'awai-shipment-physical-gpu-readback';
const recoveryDecisionSourceId = 'awai-shipment-recovery-decision';
const androidRecoveryDecisionSourceId = 'awai-7735hs-vendor-boot-recovery-decision';
const recoveryUkiReadbackSourceId = 'awai-shipment-recovery-uki-readback';
const productRecoverySourceId = 'awai-shipment-product-recovery-uki-readback';
const factorySeedSourceId = 'awai-shipment-factory-boot-state-readback';
const physicalSigningFailureSourceId = 'awai-shipment-physical-signing-failure';
const physicalSigningPreflightSourceId = 'awai-shipment-physical-signing-preflight';
const physicalSecureBootReadbackSourceId = 'awai-shipment-physical-secure-boot-readback';
const firmwareTrustCustodySourceId = 'awai-shipment-uefi-trust-custody';
const uefiTrustSpecificationSourceId = 'awai-shipment-uefi-secure-boot-specification';
const fdroidSnapshotReadbackId = 'awai-shipment-fdroid-snapshot-readback';
const signedCandidateVersions: Record<string, number> = {
  murakumo: 1000, itonami: 1004, gaka: 1001, dougaka: 1000, drive: 1000, store: 18,
};

export const shipmentSources = [
  ...releaseOptimizationSources,
  { sourceId: productEfiSourceId, label: '7735HS 製品 EFI から Android 初回起動まで',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3612#comment-6fa3f084-ab06-43cb-a7df-7563e97535bb' },
  { sourceId: postEfiOtaPlanSourceId, label: '製品 EFI 実機起動後の OTA 工程と見積もり',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3064#comment-8649f8bd-055b-4480-bf80-f0084f833548' },
  { sourceId: vmOtaReadbackId, label: '隔離 VM の署名検証と Updater の NVMe エラー',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3612#comment-31188ddb-12b4-4513-824c-b71aedd08150' },
  { sourceId: vmOtaBootBSource, label: '隔離 NVMe の OTA 再起動とデータ保持の再試験',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3612#comment-0e202541-c145-4ece-99e1-92a17a3fc65d' },
  { sourceId: vmUpdateCheckSourceId, label: '隔離 NVMe の Updater と公開 HTTPS 更新一覧の照合',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3612#comment-f9f7dd25-0e54-4e95-a621-016a07a0913b' },
  { sourceId: isoFeedDeploymentSourceId, label: '本番 Worker と ISO 配信経路の読戻し',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3064#comment-37ba8cae-514d-4d25-9537-35ff49860824' },
  { sourceId: physicalGpuReadbackSourceId, label: '7735HS 出荷機の Radeon PCI パス実測',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3612#comment-6f7081c7-3aef-4bc4-b936-956de12a88ef' },
  { sourceId: recoveryDecisionSourceId, label: '出荷用の独立 Recovery と診断経路の方針',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3600#comment-bea73565-33dc-4d54-8766-5ce507a920f6' },
  { sourceId: androidRecoveryDecisionSourceId, label: '7735HS 出荷版の Android Recovery 構成と実機受入条件',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3612#comment-c0f9712d-058f-45de-ac53-47886606f34b' },
  { sourceId: recoveryUkiReadbackSourceId, label: 'Recovery UKI の署名と Secure Boot VM の読戻し',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3600#comment-07c652f5-4488-4125-9495-10df6144a4a7e' },
  { sourceId: productRecoverySourceId, label: '製品 db 署名の Awai OS Recovery と隔離 UEFI の起動読戻し',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3600#comment-80fcfdc9-ae24-49df-9f96-676eb5c22ce6' },
  { sourceId: macNativeEfiFixtureSourceId, label: 'Mac ネイティブでの Recovery EFI 署名試験',
    url: 'https://linear.app/kotobalabs/issue/AWAI-4259#comment-344ddcc8-45e9-46b8-978c-4c6c39a2d5f9' },
  { sourceId: releaseRouteDecisionSourceId, label: '7735HS の署名経路の除外と次回候補の決定',
    url: 'https://linear.app/kotobalabs/issue/AWAI-4259#comment-cceb651b-03a9-467a-b86f-b571224b827d' },
  { sourceId: nativeSigningCutoverSourceId, label: '7735HS 次回署名の Lima 非依存経路と確認結果',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3064#comment-dd0ea654-6451-4014-b9f2-637c84930254' },
  { sourceId: gblCheckoutSourceId, label: 'AWAI-3612 固定 GBL 展開時の BUILD 欠落',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3612#comment-8b18aea5-50bc-459e-abe4-8e4236174438' },
  { sourceId: productionFullOtaSourceId, label: '正式フル OTA 1796339154 の署名と配信形式の検証',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3064#comment-94a8749c-955d-478f-aa2d-66f1424491b8' },
  { sourceId: productionOtaParitySourceId, label: '正式フル OTA 1796339154 の全7パーティション読戻し',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3064#comment-907b47c0-837d-4b50-93c9-96f5f8c1a87c' },
  { sourceId: factorySeedSourceId, label: '初回 NVMe 用の保護状態シードと拒否対照',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3612#comment-6519ee08-3ace-4043-91ee-8a651a19c09e' },
  { sourceId: physicalSigningFailureSourceId, label: '本番署名の停止原因と生成メタデータの再検査',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3064#comment-b9ae1e2c-f6f9-4f3d-8377-500997692122' },
  { sourceId: physicalSigningPreflightSourceId, label: '7735HS 本番署名再試行の入力と鍵割当の照合',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3064#comment-f6f54c02-abe6-495f-8c6c-fc711bbf016b' },
  { sourceId: physicalFactorySignedSourceId, label: '7735HS 初回 NVMe の正式 Android 署名と読戻し',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3064#comment-cf19e16a-325d-43c4-aa3d-41595c0b7fbe' },
  { sourceId: physicalSecureBootReadbackSourceId, label: '出荷機の Secure Boot、TPM と OTA フィードの読戻し',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3612#comment-4509df19-0cde-440d-bc09-c7f6735a5cac' },
  { sourceId: firmwareTrustCustodySourceId, label: '製品 UEFI 鍵の保管・読戻し',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3612#comment-3f629e8b-6fc9-44a8-8f7b-8fd7683b3182' },
  { sourceId: uefiTrustSpecificationSourceId, label: 'UEFI 2.11 Secure Boot の信頼と署名データベース',
    url: 'https://uefi.org/specs/UEFI/2.11/32_Secure_Boot_and_Driver_Signing.html' },
  { sourceId: physicalFactorySignTimingSource, label: '初回 NVMe 版の署名・イメージ生成の区間計測',
    url: 'https://linear.app/kotobalabs/issue/AWAI-4259#comment-3fe2e223-68d8-44a7-8a07-a75b52e3b2be' },
  { sourceId: factoryInstallPolicySourceId, label: '出荷用セットアップの内蔵 NVMe 上書き承認',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3600#comment-7a6579df-37af-47b9-b0b2-ef7af4ae66fc' },
  { sourceId: 'awai-release-timing', label: '7735HS リリースの計測証跡',
    url: 'https://linear.app/kotobalabs/issue/AWAI-4259' },
  { sourceId: apps, label: '標準アプリ署名の出荷入力', url: awai + '/blob/' + revision + '/android/desktop/mainline-standard-apps/README.md' },
  { sourceId: repositoryDecisionId, label: '7735HS 専用 F-Droid リポジトリ鍵の承認',
    url: 'https://linear.app/kotobalabs/issue/AWAI-4261#comment-ea510e8d-1d71-467b-87f4-daee5f0b9694' },
  { sourceId: publisherDecisionId, label: '7735HS 初回標準 APK の発行元鍵決定',
    url: 'https://linear.app/kotobalabs/issue/AWAI-4094#comment-5a2cda13-24a1-4f6d-9a24-8f3beb4c028d' },
  { sourceId: initialSigningDecision, label: '7735HS 初回 NVMe 製品版の署名承認',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3064#comment-5d2aa7f4-bf35-4b74-a4d7-0bb672aade6e' },
  { sourceId: 'awai-shipment-ota', label: 'AWAI-3064 署名付き OTA 受入', url: 'https://linear.app/kotobalabs/issue/AWAI-3064' },
  { sourceId: 'awai-shipment-1796285576-signed-ota', label: '1796285576 のフル OTA 署名と配信マニフェストの照合',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3064#comment-d9fdd263-e667-43db-96cd-c38a39dfc133' },
  { sourceId: otaRouteReadbackId, label: '製品候補3件の Updater APK と公開 HTTPS 応答の照合',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3064#comment-66bab0a3-313f-4010-b590-c002de156ce6' },
  { sourceId: signingFstabReadbackId, label: '旧候補3件の初期マウント設定と本番署名前検査',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3064#comment-75e4f0e3-9e72-4b7a-b78f-3faf28e653ec' },
  { sourceId: nvmeBootReadbackId, label: 'Secure Boot VM の NVMe 起動と初期マウントの調査',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3612#comment-6bc85d6c-98ca-4523-b050-8ab115b1f505' },
  { sourceId: androidBootstrapReadbackId, label: 'NVMe の初期マウント通過とグラフィックス APEX の選択停止',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3612#comment-3d0c5356-f0ab-4b0b-94ad-1f59e4223886' },
  { sourceId: bootControlReadbackId, label: 'APEX の有効化と BootControl の待機を確認した VM ログ',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3612#comment-0a037f55-4123-4094-9879-d1b61778a93b' },
  { sourceId: drmAuditReadbackId, label: '隔離 VM の DRM ノード待機と SELinux 監査',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3612#comment-9bf85de3-3eb6-489e-bad3-db8b09a9c454' },
  { sourceId: welcomeReadbackId, label: '隔離 VM での Welcome 表示と Start 操作',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3612#comment-b779f5dd-6d6a-4b2a-9c8e-fc977a54130d' },
  { sourceId: fdroidSnapshotReadbackId, label: '保管済み署名付きスナップショットと公開 URL の再検証',
    url: 'https://linear.app/kotobalabs/issue/AWAI-4261#comment-d85aedfa-7ab2-433b-9e74-aa56115f1fb2' },
  { sourceId: 'awai-shipment-fdroid', label: '署名付き F-Droid リポジトリ手順', url: awai + '/blob/' + revision + '/deploy/fdroid/README.md' },
  { sourceId: 'awai-shipment-installer', label: 'Mainline Generic へのインストーラ統合', url: awai + '/pull/622' },
  { sourceId: 'awai-shipment-store-v17', label: 'Store v17 署名と QA 照合', url: 'https://linear.app/kotobalabs/issue/AWAI-4094' },
].map(source => ({ ...source, publisher: 'Awai Network', revision: source.url.startsWith('https://linear.app/') ? 'issue' : revision, reviewedOn: shipmentObservedOn }));

export const shipmentCheckpoints = [
  { checkpointId: 'ota', group: 'os', label: '署名付き A/B OTA', subject: 'Awai OS Meiji',
    artifact: '1796285576 フル A/B OTA 1,251,103,792 bytes。パッケージ、ペイロード、ストリーミング範囲、Awai 配信マニフェスト署名を照合。SHA-256 ce35cc0196e30ebcefa65d9bd3640e0c0e140372b7fa3f8b101e788367a9fd9f',
    publication: '製品 OTA 未公開', device: 'NVMe 上の実機更新未確認',
    sourceId: 'awai-shipment-1796285576-signed-ota' },
  { checkpointId: 'ota-product-route', group: 'os', label: '製品 A/B OTA の配信経路', subject: 'Awai OS Meiji 7735HS',
    artifact: '署名前の初回 NVMe 1796290298、OS 単体 1796300684、標準アプリ統合 1796301725 で Generic_x86_64、A/B、Updater APK の HTTPS テンプレートを照合。本番署名は未確認',
    publication: '3つのビルド ID の公開 HTTPS フィードが HTTP 200 と空配列を返した。照合対象は旧候補 1796290298、1796300684、1796301725。観測時点では更新オファー未公開',
    device: '実機の NVMe 起動と UpdateEngine によるインターネット更新は未確認',
    sourceId: otaRouteReadbackId },
  { checkpointId: 'ota-signing-inputs', group: 'os', label: '製品署名の入力検査', subject: 'Awai OS Meiji 7735HS',
    artifact: '旧候補 1796290298、1796300684、1796301725 は avb=vbmeta が欠落。署名バッチは鍵の読み出し前に旧候補を拒否する。修正版 1796312738 は検証対象',
    publication: '旧候補は製品署名と OTA 公開の対象から除外。後継版の署名と公開は未確認',
    device: '修正版の初期マウントは隔離 VM で確認。実機の OTA を要確認',
    sourceId: signingFstabReadbackId },
  { checkpointId: 'nvme-boot', group: 'os', label: 'NVMe A/B 起動と初期マウント', subject: 'Awai OS Meiji 7735HS',
    artifact: '隔離 VM の 1796290298 は Secure Boot、TPM、AVB locked green を通過し、Android generic_init が起動 NVMe を認識。初期マウントは Missing vbmeta partitions で停止。avb=vbmeta を指定した修正を libfstab で A/B 両スロット確認',
    publication: '製品 EFI と初回 NVMe イメージの公開は未確認',
    device: '1796312738 は隔離 VM で初期マウントを通過。7735HS 実機の冷間起動と初期セットアップは未確認',
    sourceId: nvmeBootReadbackId },
  { checkpointId: 'android-bootstrap', group: 'os', label: 'Android 起動時のハードウェア検出', subject: 'Awai OS Meiji 7735HS',
    artifact: '隔離 VM の 1796312738 で /metadata、/system、/vendor、/system_dlkm、/vendor_dlkm のマウントに成功。init_dev_config が呼び出す Generic ハードウェア検出の定義が Android の参照先になく、apexd-bootstrap がグラフィックス APEX の選択で停止',
    publication: 'このビルドの製品署名と OTA 公開は未実施',
    device: '後続候補 1796315636 の隔離 VM でハードウェア検出が正常終了。7735HS 実機の初期セットアップは未確認',
    sourceId: androidBootstrapReadbackId },
  { checkpointId: 'boot-control-checkpoint', group: 'os', label: 'BootControl と userdata のチェックポイント', subject: 'Awai OS Meiji 7735HS',
    artifact: '隔離 VM の 1796315636 で 53 個の APEX を有効化。userdata の復元処理はデバイスを開く権限エラーを返し、vold は IBootControl/default を待機',
    publication: '専用 OTA 証明書向けの署名前アーカイブを検証。本番署名と OTA 公開は未実施',
    device: '隔離 VM の APEX 有効化まで確認。7735HS 実機の NVMe 起動、セットアップ、OTA 更新は未確認',
    sourceId: bootControlReadbackId },
  { checkpointId: 'drm-audit', group: 'os', label: 'DRM デバイス検出と初期画面', subject: 'Awai OS Meiji 7735HS',
    artifact: '1796318830 の隔離 VM で BootControl の AIDL 登録と Zygote 開始を確認。監査用クローンで init の card0 getattr が拒否され、待機がタイムアウト。hardware_detect の drmGetDevice は失敗し、SurfaceFlinger が異常終了',
    publication: '署名前アーカイブの SHA-256 は 3e09f50154b991f487844c593fd05b554b55fea7a501f85a63cf1aba773c973d。この候補の製品署名と公開は未実施',
    device: '隔離 VM の Welcome 画面、7735HS 実機の NVMe 起動と OTA は未確認',
    sourceId: drmAuditReadbackId },
  { checkpointId: 'vm-welcome', group: 'os', label: '隔離 VM の Welcome と初回セットアップ', subject: 'Awai OS Meiji 7735HS',
    artifact: '診断版 1796322840 の SHA-256 b7da143a972ae4003d3b5b7d24d75c82e1472a88403ad683ac20cca549b4cd76。隔離 VM で sys.boot_completed=1、AVB green、Mesa virgl を確認。Welcome to Awai OS を撮影し、Start から Language へ進むと日本語が先頭に表示された',
    publication: '診断 ADB を含むため製品署名対象外。製品 OTA は未公開',
    device: '7735HS 実機の冷間起動、セットアップ、OTA による A/B 切替は未確認',
    sourceId: welcomeReadbackId },
  { checkpointId: 'vm-ota-apply', group: 'os', label: '隔離 VM の署名付き A/B OTA 適用', subject: 'Awai OS Meiji 7735HS',
    artifact: '隔離 VM の 1796322840 から 1796323580 への試験 OTA。SHA-256 2f6dde6f576d9716245090fa6bb83544a14faa5f94907e41a92fab8608d55b9f。ZIP とペイロードの署名を検証し、Updater の取り込みと端末側メタデータ署名を確認',
    publication: 'AOSP 試験鍵で署名。製品署名・インターネット配信は未実施',
    device: 'update_engine は A から B を選択。fstab の /misc が見つからず、super を開く権限も拒否。B への切替、新しいビルドの起動、検証ファイルの保持は未確認',
    sourceId: vmOtaReadbackId },
  { checkpointId: 'vm-ota-boot-b', group: 'os', label: '隔離 VM の B スロット起動とデータ保持', subject: 'Awai OS Meiji 7735HS',
    artifact: '初回起動の状態データに snapshot merge status none を設定し、1796324701 から 1796324702 への署名付きローカル OTA を Updater で再試験',
    publication: 'AOSP 試験鍵。製品署名、インターネット配信、7735HS 実機での適用は未確認',
    device: '隔離 NVMe の A から B に切り替わり、新ビルドの起動完了、AVB green、SELinux Enforcing、検証ファイルの SHA-256 一致を確認',
    sourceId: vmOtaBootBSource },
  { checkpointId: 'vm-ota-https-check', group: 'os', label: '隔離 VM の公開 HTTPS 更新確認', subject: 'Awai OS Meiji 7735HS',
    artifact: '1796324702 の組み込み Updater で 2026-12-03 20:19:04 UTC に更新確認を実行し、最終確認時刻と同時刻の HTTPS 通信を照合',
    publication: '公開 OS OTA 一覧は証明書検証付きで HTTP 200、空配列。更新バイナリの取得・本番署名は未確認',
    device: '隔離 VM の B スロットで AVB green、SELinux Enforcing。7735HS 実機の更新は未確認',
    sourceId: vmUpdateCheckSourceId },
  { checkpointId: 'pc-iso-feed-deployment', group: 'os', label: '本番の PC ISO 配信経路', subject: 'OTA 配信基盤',
    artifact: 'Worker 4530a0f6-0d31-40e3-967a-5eddb80fc3cf を 2026-12-03 20:14:34 UTC に配備',
    publication: '2 台の独立クライアントで Generic の ISO 一覧が HTTP 404 から HTTP 200 の空配列へ変化。ISO・OS OTA・F-Droid の成果物は未公開',
    device: '出荷用 ISO の取得、7735HS の NVMe 起動と更新は未確認',
    sourceId: isoFeedDeploymentSourceId },
  { checkpointId: 'physical-gpu-readback', group: 'os', label: '出荷機の GPU と製品ビルド入力', subject: 'Awai OS Meiji 7735HS',
    artifact: '実測 PCI パスを初回 NVMe 候補 1796337753 と OS OTA 更新先候補 1796337754 のビルド入力に固定',
    publication: '製品署名、内蔵 NVMe での起動、更新ファイルの公開は未確認',
    device: '出荷機の Ubuntu で Radeon 680M (1002:1681)、/sys/devices/pci0000:00/0000:00:08.1/0000:05:00.0、card1 と renderD128 を確認',
    sourceId: physicalGpuReadbackSourceId },
  { checkpointId: 'physical-signing-apex-readback', group: 'os', label: '本番署名の APEX 展開と再ビルド', subject: 'Awai OS Meiji 7735HS',
    artifact: '1796337753 と 1796337754 の署名バッチは1回承認後に APEX 展開で停止。同じ APEX の展開を virtiofs で再現し、外付け SSD の loop-ext4 で成功',
    publication: '署名済み成果物は未生成。再利用出力に残った AVB メタデータも再生成するため、初回 1796339153 と OTA 更新先 1796339154 をビルド開始',
    device: 'GPU の実測は確認済み。署名済み NVMe 起動と公開 OTA の実機適用は未確認',
    sourceId: physicalSigningFailureSourceId },
  { checkpointId: 'physical-signing-preflight-readback', group: 'os', label: '本番署名再試行の入力固定', subject: 'Awai OS Meiji 7735HS',
    observedOn: '2026-12-04',
    artifact: '初回 NVMe 1796339153 とフル OTA 更新先 1796339154 の署名前 target-files を SHA-256 で固定。SYSTEM/VENDOR と AVB の fingerprint、A/B 構成、Radeon の SELinux 対象パスを再検査',
    publication: '2026-12-04 JST の署名開始時点で 58 APEX の ext4 展開と 99 件の鍵割当を確認。署名済み成果物と公開はこの時点では未確認',
    device: '出荷機の Radeon 680M に対応する候補。署名済み NVMe 起動と実機 OTA はこの時点では未確認',
    sourceId: physicalSigningPreflightSourceId },
  { checkpointId: 'physical-factory-signed-readback', group: 'os', label: '初回 NVMe 版の Android 署名', subject: 'Awai OS Meiji 7735HS',
    observedOn: '2026-12-04',
    artifact: '1796339153 の正式 signed target-files を生成。SHA-256 dab029123d23eef0675e9d978f3caa03fed01006a5d213f10b97d4a2597e54cd。APK 137、APEX 内 APK 29、APEX 58、PRESIGNED APEX 1 の維持、内蔵 OTA 証明書を読戻し',
    publication: '署名済み Android 入力は生成済み。署名済み EFI、初回導入用の NVMe イメージ、公開はこの時点では未確認',
    device: '実機の NVMe 起動と OTA は受入前',
    sourceId: physicalFactorySignedSourceId },
  { checkpointId: 'physical-production-full-ota-readback', group: 'os', label: '正式フル OTA 1796339154 の完成', subject: 'Awai OS Meiji 7735HS',
    observedOn: '2026-12-04',
    artifact: '1,251,108,190 bytes。SHA-256 4f21c9c7abdfc2a3687bc7c9ce4e0017eef2cef202cd1ba383ed6d326e5d7145。ZIP・ペイロード署名、ストリーミング、展開した7パーティションの一致を検証',
    publication: '本番用ファイルは完成。公開フィードは実機受入待ち',
    device: '初回 1796339153 の署名済み NVMe 起動、製品 Android EFI・TPM と 1796339154 の実機 OTA 適用は保留',
    sourceId: productionOtaParitySourceId },
  { checkpointId: 'physical-firmware-setup-readback', group: 'os', label: '出荷機の Secure Boot と OTA 公開前確認', subject: 'Awai OS Meiji 7735HS',
    observedOn: '2026-12-04',
    artifact: '初回 1796339153 の Android target-files を署名済み。製品 EFI の Authenticode 証明書と保護バックエンドは製品用の照合待ち',
    publication: '初回版用の HTTPS フィードが HTTP 200 と空の配信一覧を返した。NVMe 初回導入、実機 OTA、公開は保留',
    device: 'Comet 接続先 aiueos-6600hs で Secure Boot disabled・Setup Mode。TPM と 238.5 GiB NVMe を認識。PK は未登録。KEK・db・dbx の内容は未照合',
    sourceId: physicalSecureBootReadbackSourceId },
  { checkpointId: 'physical-firmware-trust-custody', group: 'os', label: '7735HS 製品 UEFI 鍵の保管', subject: 'Awai OS Meiji 7735HS',
    observedOn: '2026-12-04',
    artifact: 'PK、KEK、db を個別の RSA-2048/SHA-256 鍵として格納し、読戻し後に証明書と照合',
    publication: '各公開指紋を登録済み。製品 EFI、独立 Recovery の製品署名と公開は保留',
    device: 'ファームウェアの PK・KEK・db 登録、TPM NV 保護、NVMe での受入は保留',
    sourceId: firmwareTrustCustodySourceId },
  { checkpointId: 'recovery-uki-qa', group: 'os', label: '独立 Recovery の Secure Boot 試験', subject: 'Awai OS Meiji 7735HS',
    artifact: '診断カーネルと initramfs を単一のテスト署名 UKI に固定。SHA-256 23303e71f08c2f0b36726a927efa5f09bf77278ca64658c04ba2199c0f5c8ce5',
    publication: 'テスト証明書のみ。製品署名・出荷イメージへの収録・公開は未実施',
    device: 'OVMF Secure Boot の隔離 VM で内蔵ディスクなし・ネット接続なしの PCI 診断を完走。異なる証明書で署名した対照は Access Denied。7735HS 実機の Recovery は未確認',
    sourceId: recoveryUkiReadbackSourceId },
  { checkpointId: 'recovery-uki-product-signed', group: 'os', label: 'Awai OS Recovery の製品 db 署名', subject: 'Awai OS Meiji 7735HS',
    observedOn: '2026-12-04',
    artifact: '製品 db 鍵で Authenticode 署名した読み取り専用 x64 UKI。SHA-256 9c4e6a8ae34c8be6b6e3ca46c60badb798db8d5a0bcac1fbf2eee1802192027d',
    publication: '製品署名を検証。Android 起動用 EFI の署名、出荷イメージへの収録、公開は未確認',
    device: '製品 PK・KEK・db を使用した隔離 OVMF で起動し、ディスクをマウントせず診断完了。旧 QA 署名を拒否。実機未確認',
    sourceId: productRecoverySourceId },
  { checkpointId: 'physical-factory-boot-state-seed', group: 'os', label: '初回 NVMe 用の保護状態シード', subject: 'Awai OS Meiji 7735HS',
    observedOn: '2026-12-04',
    artifact: 'A は初回起動待ち、B は無効、snapshot merge は none として 1 MiB を生成。SHA-256 feb31fc68b9c2fd6469e910fa592ef6fb728b5f2357d57f0a7a19e0be55eeda9',
    publication: 'merge 中の入力を拒否。署名済み製品 EFI と組み立てた NVMe 出荷イメージは未確認',
    device: '出荷機の NVMe に未書き込み。EFI・Android 間の保護状態と初回起動は受入前',
    sourceId: factorySeedSourceId },
  { checkpointId: 'fdroid', group: 'os', label: '署名付き F-Droid リポジトリ', subject: '標準アプリ6種',
    artifact: '保管済み v2 インデックスのリポジトリ署名と、6本の APK の発行元署名、版、SHA-256 を再検証',
    publication: 'OS OTA を先行。公開 HTTPS の entry.jar と catalog-envelope.json は 404',
    device: '実機での取得と署名検証は未確認', sourceId: fdroidSnapshotReadbackId },
  { checkpointId: 'installer', group: 'os', label: 'PackageInstaller と特権 AIDL', subject: 'Itonami Store / Awai Update Installer',
    artifact: 'Mainline Generic 用ステージを main に統合', publication: '製品イメージへの収録未確認',
    device: '実機での承認・更新・データ保持は未確認', sourceId: 'awai-shipment-installer' },
  ...[
    ['murakumo', 'Murakumo', 'network.awai.murakumo', '発行元署名済みの候補 APK v1000 を照合'],
    ['itonami', 'Itonami', 'network.itonami.app', '発行元署名済みの候補 APK v1004 を照合'],
    ['gaka', 'Gaka', 'network.awai.gaka', '発行元署名済みの候補 APK v1001 を照合'],
    ['dougaka', 'Dougaka', 'network.itonami.dougaka', '発行元署名済みの候補 APK v1000 を照合'],
    ['drive', 'Awai Drive', 'network.awai.drive', '発行元署名済みの候補 APK v1000 を照合'],
    ['store', 'Itonami Store', 'network.awai.store', '製品署名済み v18 の APK を保管済み F-Droid スナップショットで照合'],
  ].map(([checkpointId, label, subject, artifact]) => ({
    checkpointId, group: 'app', label, subject, artifact,
    sourceId: checkpointId === 'store' ? fdroidSnapshotReadbackId : apps,
    publication: '7735HS 向け F-Droid 配信未確認',
    device: '署名付き更新とデータ保持は未確認',
  })),
  ...otaPolicyCheckpoints,
].map(checkpoint => ({ observedOn: shipmentObservedOn, ...checkpoint, targetId }));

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
  avbSigning: '7735HS 専用の製品 AVB 鍵を使用する。秘密鍵は承認済みの鍵管理境界で管理する。',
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
  repositoryUrl: '(自前の OTA 配信元。URL は載せない)',
  certificateSha256: 'c20608ffac16c5aacbdb014586b1b9f406c1ff29b2739c1d1f1085ea8f087e4c',
  custodyStatus: 'custody-readback-verified',
  publicationStatus: 'not-yet-published',
  approvedOn: '2026-12-03',
}];

const diagnosticRecoveryProfiles = [
  {
    profileId: '7735hs-nvme-recovery', label: 'Awai OS Recovery',
    bootLocation: '通常 Android の A/B スロットから独立した内蔵 NVMe Recovery 領域。固定した LineageOS/AOSP bootable/recovery を基に、Awai OS Meiji のロゴ・配色と日英の画面を提供する',
    bootSelection: 'NVMe の起動メニューで Awai OS Recovery を選択して一回起動。通常起動が既定で、Recovery の起動で A/B の試行回数を消費しない',
    diagnosticAccess: '通常 OS へのログイン不要。GPU・NVMe・起動ログを画面で閲覧し、機密値を除いた診断ログを明示操作で持ち出せる。遠隔診断は登録済み Comet または期限付きの端末認証を使用',
    diskWritePolicy: '診断は読み取り専用。署名済み OTA は製品証明書・対象機種・更新元条件を検証し、Android の Recovery 更新経路で適用する。初期化は消去対象の表示と明示確認後に Android のデータ初期化を実行する',
    completionEvidence: 'Android の両スロットが起動不能でもログイン不要で起動。Awai 画面とログ、正規 OTA 適用後のスロットとデータ保持、不正署名・対象外 OTA の拒否、初期化の確認と消去後の Welcome、通常起動への復帰を同一実機で照合',
  },
  {
    profileId: '7735hs-external-recovery', label: '外部メディアの独立 Recovery',
    bootLocation: 'Comet 仮想 USB または物理 USB の署名付き Recovery ISO',
    bootSelection: '初回導入・全体復元、または内蔵 NVMe Recovery が利用不能な場合に UEFI から明示的に一回起動',
    completionEvidence: '内蔵 NVMe 不在でも起動し、署名不正・期限切れ・別端末用の診断要求を拒否。内蔵データの非変更を確認',
  },
].map(profile => ({
  targetId,
  sourceId: recoveryDecisionSourceId,
  status: 'planned',
  imageTrust: '製品 UEFI Secure Boot が検証する署名付き起動イメージ。署名と成果物 SHA-256 を登録',
  diagnosticAccess: '登録済み Comet または期限付きの機器にひも付いた認証セッションで診断。通常 OS へのログイン不要',
  diskWritePolicy: '診断は読み取り専用。書き込みは対象機・内蔵 SSD・イメージを照合する既存の出荷承認で別途実行',
  ...profile,
}));

const recoveryProfiles = [...diagnosticRecoveryProfiles, {
  profileId: '7735hs-android-vendor-boot-recovery',
  targetId,
  sourceId: androidRecoveryDecisionSourceId,
  status: 'planned',
  label: '出荷版 Android Recovery',
  bootLocation: '内蔵 NVMe の vendor_boot_a/b に Recovery ramdisk を組み込み、選択スロットの boot と照合',
  bootSelection: '同じ製品 EFI から Recovery に一度入り、Recovery の Reboot system now で通常起動へ戻る',
  imageTrust: 'UEFI Secure Boot と選択スロットの AVB を確認し、製品 EFI と両方の vendor_boot の SHA-256 を記録',
  diagnosticAccess: '登録済み Comet で同一 7735HS の製品 EFI、Android Recovery、通常起動を観測',
  diskWritePolicy: '受入では初期化や sideload を実行せず、試験用 userdata の保持を読み戻す',
  completionEvidence: '実機未検証。端末識別子、NVMe、ビルド ID、成果物のハッシュ、Secure Boot、AVB、スロット、Recovery 到達、通常起動と userdata の復帰を同一実機の証跡で確認する',
}];

const firmwareTrustRoles = [
  {
    role: 'PK', label: 'Platform Key',
    purpose: '機器の Secure Boot 所有権と KEK 更新を管理',
    custody: '専用の鍵文書に格納し読戻し済み。プラットフォーム所有権の操作に限定',
    status: 'custody-readback-verified',
    publicFingerprint: '0ef3e8bfc865b3b1032ba481b824288a52fec187acfcfbed103a12ab3285221c',
    enrollmentEvidence: '出荷機は Setup Mode。製品 PK の独立した公開指紋と登録後の実機読戻しを要求',
  },
  {
    role: 'KEK', label: 'Key Exchange Key',
    purpose: '許可リスト db と失効リスト dbx の更新を認証',
    custody: '専用の鍵文書に格納し読戻し済み。許可と失効リストの更新に使用',
    status: 'custody-readback-verified',
    publicFingerprint: '2af00756556a29a0cc9fc73cfbcfdcf5900b6161a19f8a8c51c7d6dcd505c195',
    enrollmentEvidence: '製品 KEK の公開指紋を実機の KEK と個別に照合',
  },
  {
    role: 'db', label: 'EFI 実行ファイル署名の信頼証明書',
    purpose: '製品 EFI と独立 Recovery の Authenticode 署名をファームウェアで検証',
    custody: '専用の鍵文書に格納し読戻し済み。Android AVB・OTA 署名とは別の信頼境界',
    status: 'custody-readback-verified',
    publicFingerprint: 'f3cf86caba4898bd24346ab02a3646872da53b0c21f8d969b72214dc752284ab',
    enrollmentEvidence: 'EFI と Recovery を署名した公開証明書の SHA-256 を db と照合し、同じ EFI で冷間起動',
  },
  {
    role: 'dbx', label: '失効署名データベース',
    purpose: '許可リストと一致しても失効した EFI の起動を拒否',
    custody: 'ファームウェアの失効リスト。専用の EFI 署名秘密鍵を持つ役割ではない',
    status: 'unconfirmed',
    publicFingerprint: 'unknown',
    enrollmentEvidence: '更新元と実機の dbx ダイジェストを記録。製品 EFI と Recovery の起動試験で確認',
  },
].map(role => ({
  ...role,
  roleId: `7735hs-uefi-${role.role.toLowerCase()}`,
  targetId,
  sourceId: uefiTrustSpecificationSourceId,
}));

export const shipmentRows = {
  AndroidFactoryInstallPolicy: factoryInstallPolicies,
  AndroidRecoveryProfile: recoveryProfiles,
  AndroidFirmwareTrustRole: firmwareTrustRoles,
  AndroidReleaseStage: releaseStages,
  AndroidShipmentScheduleScenario: [...postEfiOtaScenarios, ...productEfiScenarios],
  AndroidShipmentScheduleTask: [...postEfiOtaTasks, ...productEfiTasks],
  AndroidReleaseDependency: releaseDependencies,
  AndroidReleaseConfiguration: releaseConfigurations,
  AndroidReleaseRouteDecision: releaseRouteDecisions,
  AndroidReleaseAttempt: [...releaseAttempts, ...releaseOptimizationAttempts],
  AndroidReleaseMeasurement: [...releaseMeasurements, ...releaseOptimizationMeasurements],
  AndroidReleaseOptimizationPlan: releaseOptimizationPlans,
  AndroidReleaseOptimizationDependency: releaseOptimizationDependencies,
  AndroidReleaseOptimizationEvidence: releaseOptimizationEvidence,
  AndroidShipmentCheckpoint: shipmentCheckpoints,
  AndroidSource: [...shipmentSources, ...buildSources,
    ...otaPolicySources.map(({ tracker: _tracker, ...source }) => source)],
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
