import macQemuPackages from './qemu-mac-spdx-packages.json' with { type: 'json' };

const launcherPr = 'https://github.com/network-awai/awai-os/pull/623';
const archive = 'https://linear.app/kotobalabs/issue/AWAI-3064#comment-95bbaa5c-d761-498c-ad76-0b1e1c9c3cfd';
const cfSmoke = 'https://linear.app/kotobalabs/issue/AWAI-4240#comment-303c100c-00b7-43cc-9972-300300e3df31';
const cfBuild = 'https://linear.app/kotobalabs/issue/AWAI-4240#comment-758394e2-91b6-4aaf-8a12-3fe7c19f13a7';
const utm = 'https://docs.getutm.app/settings-qemu/system/#architecture';
const androidEmulator = 'https://developer.android.com/studio/run/emulator-acceleration';
const comparisonId = 'awai-launcher-623-same-image';
const candidateId = 'quickstep-623-demo-image';
const archiveId = 'generic-1796262941-unsigned';
const cfId = 'gad-cuttlefish-cp4a-261205-010';
const gad = 'gad-x86-qemu-kvm';
const mac = 'mac-m1-max-x86-qemu-tcg';
const avd = 'mac-m1-max-arm64-avd';
const observedOn = '2026-12-03 JST';

const artifacts = [
  {
    artifactId: candidateId, name: 'Awai Launcher #623 デモイメージ',
    kind: 'proposed-bootable-demo-image', status: 'no-build-evidence',
    target: 'Mainline Generic x86_64 / Generic_x86_64',
    revision: 'PR head e982688c87c1b25fcbbc880ebed9eca493975526 / Launcher3 pin 3e0e4f1955992788768547ae2c4115537bc957a6',
    sourceUrl: launcherPr,
  },
  {
    artifactId: archiveId, name: 'Generic 1796262941 署名前 target-files',
    kind: 'existing-target-files', status: 'pilot-class-absent',
    target: 'lineage_Generic_x86_64_awai_ab / Generic_x86_64 / user/test-keys', revision: '1796262941',
    digest: '1574835d8c4f883d9c0144143582c8affa3c5e54bac6878b3f173521d82dbb56', sourceUrl: archive,
  },
  {
    artifactId: cfId, name: 'gad の上流 AOSP Cuttlefish',
    kind: 'upstream-control-image', status: 'historical-kvm-smoke-observed',
    target: 'aosp_cf_x86_64_only_phone/userdebug', revision: 'CP4A.261205.010', sourceUrl: cfSmoke,
  },
].map(artifact => ({ ...artifact, appId: 'awai-launcher-android' }));

const comparisons = [{
  comparisonId, artifactId: candidateId, name: 'gad KVM と Mac TCG の同一イメージ比較',
  status: 'not-run-awaiting-pilot-image',
  imageAdmission: '同一の #623 収録済み起動イメージを SHA-256 で固定。target-files と Quickstep APK の DEX で ItonamiTaskbar を照合。Generic_x86_64 と主ディスプレイ条件を確認。',
  controls: '元イメージは読み取り専用で各 VM に個別オーバーレイを用意。画面サイズ・DPI、アプリ、マウス・キーボード、操作順、初期状態をそろえる。vCPU、RAM、描画方式、QEMU 版、加速方式、ホスト負荷は記録し、差は比較条件に残す。',
  procedure: '収録確認 → 両環境で冷間起動 → 各環境で冷間起動を3回、アプリ操作を10回ずつ反復 → ケースごとの動画・WindowManager・Perfetto 証跡を採取。全サンプル、件数と中央値を残し、機能判定と性能を独立に記録。7735HS 実機 NVMe/OTA は別の受入。',
}];

const environments = [
  {
    environmentId: gad, name: 'gad · QEMU/KVM', role: 'same-image-comparison-primary',
    hostCpu: 'AMD Ryzen AI Max+ 395 / x86_64', hostOs: 'Linux 7.0.0-38-generic',
    guestAbi: 'x86_64', accelerator: 'KVM', executableVersion: 'QEMU 8.2.2 / Ubuntu 1:8.2.2+ds-0ubuntu1.18',
    executableSha256: '8a35ccba41582fc6c38b9df85fc9e35fa1d42f414d2d7d8090ee9b2f5e7c0854',
    scope: '現在のホストで QEMU バイナリ・Debian パッケージ・/dev/kvm を読み取り確認。過去の Cuttlefish 実行バイナリのハッシュは未記録。',
    sourceUrl: cfSmoke,
  },
  {
    environmentId: mac, name: 'M1 Max Mac · QEMU/TCG', role: 'same-image-comparison-local',
    hostCpu: 'Apple M1 Max / arm64 / 32 GiB', hostOs: 'macOS 26.4 (25E246)', guestAbi: 'x86_64',
    accelerator: 'TCG', executableVersion: 'Homebrew QEMU 11.1.3',
    executableSha256: '0dba441e49c3cda068f3b33916ad9d2146d173d9bb65a6a62ce2e61d3211baaf',
    scope: 'ローカル QEMU の -accel help は tcg のみ。UTM Emulate は候補 UI。#623 イメージは未起動。',
    sourceUrl: utm,
  },
  {
    environmentId: avd, name: 'M1 Max Mac · Android Emulator', role: 'app-only-control',
    hostCpu: 'Apple M1 Max / arm64 / 32 GiB', hostOs: 'macOS 26.4 (25E246)', guestAbi: 'arm64-v8a',
    accelerator: 'ARM64 同一 ISA 加速の候補', executableVersion: 'Android Emulator 36.3.10.0 / build 14472402',
    executableSha256: 'ef55321a27b3aaaa33f43d6555774546c807fbc8e7028f7fee40e2dae590023d',
    scope: 'SDK バージョンと実行ファイルを確認。ARM64 AVD は #623 の Generic_x86_64 条件を満たさず、アプリ単体確認に使う。',
    sourceUrl: androidEmulator,
  },
].map(environment => ({ ...environment, comparisonId, observedOn }));

const cases = [
  ['623-image-inclusion', '左レールのビルド収録', 'artifact-admission', 'awaiting-pilot-build',
    'Soong ビルドを完了し、Quickstep の実 APK に ItonamiTaskbar がある。',
    'PR head、Launcher3 pin、target-files・起動イメージ・APK の SHA-256、DEX 照合結果'],
  ['same-image-boot', '同一イメージの冷間起動', 'vm-bringup', 'not-run',
    'gad と Mac が同じ #623 イメージから起動し、boot_completed=1 と同一のビルド識別を示す。',
    '両環境の起動ログ、ビルド fingerprint、イメージハッシュ、冷間起動時間'],
  ['rail-visible', '左レールの表示', 'launcher-ui', 'not-run',
    'セットアップとロック解除後に主ディスプレイに表示され、アプリ一覧・Manimani・Store・設定が見える。',
    '画面録画、primary display 設定、タスクバー設定'],
  ['app-start-switch', 'アプリ2本の起動と切替', 'launcher-ui', 'not-run',
    '左レールから固定した2アプリが起動し、マウスとキーボードで切り替えられる。',
    '動画、タスク ID、入力と描画の Perfetto タイムスタンプ'],
  ['right-workspace', '右作業領域の実ウィンドウ境界', 'launcher-ui', 'not-run',
    'freeform 対応アプリの実境界が左レールと重ならず、全画面専用アプリの挙動を確認できる。',
    'WindowManager の表示サイズ・タスク境界・windowing mode、スクリーンショット'],
  ['home-recents', 'HOME・Recents と復帰', 'launcher-ui', 'not-run',
    'HOME、Recents、直前タスクへの復帰を両方の VM で操作し、既存契約が保たれる。',
    '既定 HOME のコンポーネント、Recents 遷移と復帰の動画、Activity 状態'],
  ['rail-safety', 'ロック・設定変更・表示切断', 'launcher-ui', 'not-run',
    'ロック中はレールが非表示になり、タスクバー設定の無効化、回転または再接続でも既存挙動を保つ。',
    'ロック前後、設定変更前後、表示再構成時の動画と状態ログ'],
].map(([caseId, name, phase, status, expected, evidenceRequired]) =>
  ({ caseId, comparisonId, name, phase, status, expected, evidenceRequired }));

const evidence = [
  {
    observationId: '623-draft-resource-validation', caseId: '623-image-inclusion', artifactId: candidateId,
    name: 'ドラフト PR のパッチ適用と AAPT2', scope: 'draft-resource-check', result: 'observed',
    finding: '固定ソースへの適用・再適用と日英リソースの AAPT2 が通過。',
    limitation: 'Soong と対象イメージの APK 収録は未確認。', sourceUrl: launcherPr,
  },
  {
    observationId: '1796262941-dex-inspection', caseId: '623-image-inclusion', artifactId: archiveId,
    name: '1796262941 Quickstep DEX 照合', scope: 'existing-target-files', result: 'pilot-absent',
    finding: '既存 Quickstep は収録済み。ItonamiTaskbar は DEX に存在しない。',
    limitation: '署名前の旧候補。この結果は将来のデモ用イメージの収録結果を表さない。', sourceUrl: archive,
  },
  {
    observationId: 'gad-upstream-aosp-boot', caseId: 'same-image-boot', artifactId: cfId, environmentId: gad,
    name: '上流 Cuttlefish の起動と再起動', scope: 'upstream-kvm-control', result: 'boot-observed',
    finding: 'x86_64/userdebug で boot_completed=1。同じ fingerprint で再起動し boot ID が変化。',
    limitation: '#623 のイメージおよび Mac との同一イメージ比較は未実施。', sourceUrl: cfSmoke,
  },
  {
    observationId: 'gad-upstream-launcher3-home', caseId: 'home-recents', artifactId: cfId, environmentId: gad,
    name: '上流 Cuttlefish の Launcher3 HOME', scope: 'upstream-kvm-control', result: 'home-observed',
    finding: '上流 Cuttlefish の Launcher3 HOME を確認。',
    limitation: '#623、Recents、直前タスクへの復帰についてはこの記録に測定なし。', sourceUrl: cfSmoke,
  },
];

const sboms = [
  {
    sbomId: 'mac-qemu-11-1-3-spdx', environmentId: mac, name: 'Homebrew QEMU 11.1.3 の SPDX',
    format: 'SPDX-2.3', coverage: 'Homebrew インストール済みパッケージに付属する文書。32パッケージ・31関係。構成一覧は文書の名前・バージョン・宣言ライセンスを抽出。個別実行時ロードやゲストイメージは範囲外。',
    manifestSha256: '74e323055ea4a6adb9d5f9a8ff6d78052a1535a597f1cc176fd14d2dca38819b',
    packageCount: macQemuPackages.length, packageInventory: JSON.stringify(macQemuPackages),
    sourceUrl: 'https://formulae.brew.sh/formula/qemu',
  },
  {
    sbomId: 'gad-qemu-dpkg-inventory', environmentId: gad, name: 'gad QEMU/Cuttlefish の導入パッケージ',
    format: 'dpkg-inventory', coverage: '現行ホストの対象5パッケージを読み取り。完全な SPDX、依存関係の閉包と過去の実行時構成は未取得。',
    packageCount: 5,
    packageInventory: JSON.stringify([
      ...['qemu-system-x86', 'qemu-system-common', 'qemu-system-data', 'qemu-utils']
        .map(name => ({ name, version: '1:8.2.2+ds-0ubuntu1.18' })),
      { name: 'cuttlefish-base', version: '1.57.15' },
    ]),
    sourceUrl: cfSmoke,
  },
  {
    sbomId: 'mac-android-emulator-sdk-notice', environmentId: avd, name: 'Android Emulator SDK の package/NOTICE',
    format: 'sdk-package-and-license-notice', coverage: 'SDK source.properties・package.xml と NOTICE.csv の読み取り。通知文書は完全 SBOM ではなく、コンポーネント総数・依存閉包は未確認。',
    manifestSha256: '28929191d205dc2062e5649c37b7da03b86dcdd01dabdee2cb093d875caff671',
    packageInventory: JSON.stringify({
      name: 'emulator', version: '36.3.10', buildId: '14472402',
      sourcePropertiesSha256: '29bd3ff3cad33cd40ae43b89ac53bb7728037ab3bf4d69e27a0defd8082ce540',
      packageXmlSha256: '2d51aa4dbf364a4bef02f2a19c692215cad5692d253cfe617108181520737739',
      bundledArm64QemuSha256: '43a4249f8c3c7b93e2e25cbe31ae8120dfc8f61c177e55729a2cad5fdef4303b',
    }),
    sourceUrl: 'https://developer.android.com/studio/releases/emulator',
  },
].map(sbom => ({ ...sbom, observedOn }));

const performance = [
  {
    metricId: 'gad-upstream-build-duration', caseId: 'same-image-boot', artifactId: cfId, environmentId: gad,
    name: '上流 AOSP のビルド所要時間', status: 'observed', scope: 'historical-upstream-build',
    value: 6892, unit: 's', method: '既存ビルド記録の 01:54:52 を秒に換算。VM 起動時間とは別の指標。', sourceUrl: cfBuild,
  },
  {
    metricId: 'gad-upstream-perfetto-capture-duration', caseId: 'same-image-boot', artifactId: cfId, environmentId: gad,
    name: '上流 VM の Perfetto 収録設定', status: 'observed', scope: 'historical-upstream-trace-metadata',
    value: 4, unit: 's', method: 'sched/freq/idle/am/wm/gfx の収録設定。応答時間の測定値ではない。', sourceUrl: cfSmoke,
  },
  {
    metricId: 'gad-upstream-perfetto-capture-size', caseId: 'same-image-boot', artifactId: cfId, environmentId: gad,
    name: '上流 VM の Perfetto ファイルサイズ', status: 'observed', scope: 'historical-upstream-trace-metadata',
    value: 1783526, unit: 'B',
    method: '既存トレース SHA-256 8cd1e1f144f361bbfa11d0c86a60a6a3882fe05ec82f63c0920fdfce527d78d8。',
    sourceUrl: cfSmoke,
  },
  ...[
    ['cold-boot', 'same-image-boot', 'VM の冷間起動時間', 'ms', 'ホストの VM 開始から guest boot_completed=1 まで。スナップショット復帰は除外。'],
    ['app-launch', 'app-start-switch', 'アプリ起動遅延', 'ms', 'ホスト表示の転送時間と分離し、ゲスト入力から最初の表示フレームまで。'],
    ['app-switch', 'app-start-switch', 'アプリ切替遅延', 'ms', '同じ2アプリでゲスト入力から切替後の描画まで。'],
    ['frame-jank', 'app-start-switch', '期限超過フレーム率', '%', '同一操作区間で FrameTimeline の期限超過フレーム数を対象フレーム総数で割る。'],
    ['peak-host-rss', 'same-image-boot', 'ホスト側 QEMU のピーク RSS', 'MiB', '同じ起動から操作終了までの QEMU プロセスを測定。OS ごとの RSS 定義とサンプル間隔を記録。'],
  ].flatMap(([metric, caseId, name, unit, method]) => [gad, mac].map(environmentId => ({
    metricId: `623-${metric}-${environmentId}`, caseId, artifactId: candidateId, environmentId, name,
    status: 'not-measured', scope: 'same-image-comparison', unit, method, sourceUrl: launcherPr,
  }))),
];

export const launcherDemoCatalog = {
  AndroidDemoArtifact: artifacts,
  AndroidDemoComparison: comparisons,
  AndroidDemoEnvironment: environments,
  AndroidDemoCase: cases,
  AndroidDemoCaseEvidence: evidence,
  AndroidEmulatorSbom: sboms,
  AndroidDemoPerformance: performance,
};
