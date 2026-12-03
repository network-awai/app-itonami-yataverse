const familyId = 'awai-meiji-lineage-24';
const awaiRevision = '9639d4eda1df27eeba5a49e77ee3ebcca86e4fb5';
const awai = 'https://github.com/network-awai/awai-os/blob/' + awaiRevision;
const motoRevision = '10b4a8610452f72d5706672e80d0a5e7767c288e';
const genericRevision = '3d402dc58aa2086a960abd076204836259387a79';

export const buildSources = [
  ['same-build-24', 'Awai 共通ソースビルド', awai + '/scripts/operator/same-build/README.md', 'Awai Network', awaiRevision],
  ['generic-pinned', '7735HS Mainline Generic マニフェスト', awai + '/android/desktop/manifest/pinned-manifest.xml', 'Awai Network', awaiRevision],
  ['generic-ab-candidate', '7735HS A/B 製品スタージング', awai + '/android/desktop/mainline-generic/ab/stage-build-candidate.md', 'Awai Network', awaiRevision],
  ['lamu-upstream-product', 'LineageOS lamu 製品定義', 'https://github.com/LineageOS/android_device_motorola_lamu/blob/' + motoRevision + '/AndroidProducts.mk', 'LineageOS', motoRevision],
].map(([sourceId, label, url, publisher, revision]) => ({ sourceId, label, url, publisher, revision, reviewedOn: '2026-12-03' }));

export const buildFamilies = [{
  familyId, label: 'Awai OS Meiji', upstream: 'AOSP / LineageOS 24.0', androidApi: 'Android 17 / API 37',
  sourceId: 'same-build-24',
  desktopManifestSha256: '61c11f507fa14329229c16a635890b2c6d5f2f4e5a648a77045a09f7f4194d7d',
  sharedRevisionEvidence: '共通のソース系統と同一チェックアウトを使うキットあり。上記はリポジトリの PC 入力マニフェスト。各成果物の実効マニフェスト SHA・Awai パッチ・APK 版の一致は個別に照合する。',
}];

export const buildTargets = [
  {
    buildTargetId: '7735hs-generic-dev', targetId: 'awai-desktop-7735hs',
    productName: 'lineage_Generic_x86_64', deviceCode: 'Generic_x86_64', abi: 'x86_64',
    priority: 'primary-development', qualification: 'development-reference',
    sourceId: 'generic-pinned', deviceRevision: genericRevision,
    updateRoute: '開発 ISO・PXE。従来レイアウトは A/B OTA 無効。', signingScope: '開発用の署名と製品署名を分離。',
  },
  {
    buildTargetId: '7735hs-generic-awai-ab', targetId: 'awai-desktop-7735hs',
    productName: 'lineage_Generic_x86_64_awai_ab', deviceCode: 'Generic_x86_64', abi: 'x86_64',
    priority: 'primary-shipment', qualification: 'production-candidate',
    sourceId: 'generic-ab-candidate', deviceRevision: genericRevision,
    updateRoute: 'NVMe launch A/B、専用 BootControl、update_engine、製品 HTTPS OTA。実機の更新受入待ち。',
    signingScope: '7735HS 専用製品 AVB と OTA 署名。Moto 向け payload、vbmeta、署名運用は別。',
  },
  {
    buildTargetId: 'moto-g05-lamu', targetId: 'moto-g05', productName: 'lineage_lamu',
    deviceCode: 'lamu', abi: 'arm64-v8a', priority: 'reference-only', qualification: 'upstream-reference',
    sourceId: 'lamu-upstream-product', deviceRevision: motoRevision,
    updateRoute: 'lamu 専用 otapackage。既存 nightly 上の APK 実績は Awai 製品 ROM・OTA の受入と区別。',
    signingScope: 'Moto の製品署名・AVB・OTA 系譜は未確定。7735HS 用の署名済み成果物は別。',
  },
].map(target => ({ ...target, familyId }));

export const buildLayers = [
  ['android-framework', 'Android Framework・Soong', 'shared-source', '共通 revision をターゲットごとの実効マニフェストで照合。'],
  ['awai-apps', 'Awai APK・Kotoba / Amu', 'shared-source', 'アプリの版と署名者を照合。ネイティブライブラリは x86_64 / arm64 の収録内容を確認。'],
  ['updater', 'Updater・update_engine', 'shared-source', 'ソースは共通化可能。update_engine、BootControl、OTA の設定・受入は製品ごと。'],
  ['signing-infra', '署名・鍵管理と配信基盤', 'shared-infrastructure', '運用基盤を共有し、機種別の AVB／OTA 署名と feed identity を管理。'],
  ['hardware', 'カーネル・BSP・HAL・firmware', 'per-target', '各デバイスツリー、モジュール、vendor 入力を固定。'],
  ['boot-layout', 'ブートローダー・パーティション', 'per-target', 'PC の UEFI/GRUB/NVMe と Moto のブート・recovery を個別に記録。'],
  ['release-binary', '署名済み target-files・OTA', 'per-target', '対象機種、build fingerprint、署名、ダイジェスト、ロールバックと実機証跡を固定。'],
].map(([layerId, label, scope, constraint]) => ({ layerId, label, scope, constraint, familyId }));
