import macQemuPackages from './qemu-mac-spdx-packages.json' with { type: 'json' };

const launcherPr = 'https://github.com/network-awai/awai-os/pull/623';
const archive = 'https://linear.app/kotobalabs/issue/AWAI-3064#comment-95bbaa5c-d761-498c-ad76-0b1e1c9c3cfd';
const cfSmoke = 'https://linear.app/kotobalabs/issue/AWAI-4240#comment-303c100c-00b7-43cc-9972-300300e3df31';
const cfBuild = 'https://linear.app/kotobalabs/issue/AWAI-4240#comment-758394e2-91b6-4aaf-8a12-3fe7c19f13a7';
const utm = 'https://docs.getutm.app/settings-qemu/system/#architecture';
const androidEmulator = 'https://developer.android.com/studio/run/emulator-acceleration';
const comparisonId = 'awai-launcher-623-same-image';
const armComparisonId = 'awai-launcher-mac-arm64';
const x86ApkId = 'quickstep-623-generic-module-apk';
const armTargetId = 'awai-launcher-mac-arm64-demo-image';
const macX86ControlId = 'mac-virtio-1796108160-x86-control';
const awaiVmPr = 'https://github.com/network-awai/awai-os/pull/632';
const candidateId = 'quickstep-623-demo-image';
const archiveId = 'generic-1796262941-unsigned';
const cfId = 'buildhost-cuttlefish-cp4a-261205-010';
const buildHost = 'buildhost-x86-qemu-kvm';
const mac = 'mac-m1-max-x86-qemu-tcg';
const avd = 'mac-m1-max-arm64-avd';
const observedOn = '2026-12-03 JST';

const artifacts = [
  {
    artifactId: candidateId, name: 'Awai Launcher #623 デモイメージ',
    kind: 'proposed-bootable-demo-image', status: 'module-built-image-not-assembled',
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
    artifactId: cfId, name: 'ビルドホストの上流 AOSP Cuttlefish',
    kind: 'upstream-control-image', status: 'historical-kvm-smoke-observed',
    target: 'aosp_cf_x86_64_only_phone/userdebug', revision: 'CP4A.261205.010', sourceUrl: cfSmoke,
  },
  {
    artifactId: x86ApkId, name: 'Awai Launcher #623 Quickstep APK',
    kind: 'isolated-module-apk', status: 'dex-verified-not-booted',
    target: 'lineage_Generic_x86_64 / cp2a / userdebug / AOSP testkey',
    revision: 'e982688c87c1b25fcbbc880ebed9eca493975526',
    digest: '8de2314c6be5e9f05486ace82b9aae4100fc0a28b5feee53746f8dc5eae21270', sourceUrl: launcherPr,
  },
  {
    artifactId: macX86ControlId, name: 'Mac QEMU の VirtIO x86_64 基準ディスク',
    kind: 'existing-qemu-control', status: 'stopped-before-android-ui',
    target: 'lineage_virtio_x86_64 / user/test-keys', revision: '1796108160', sourceUrl: launcherPr,
  },
  {
    artifactId: armTargetId, name: 'Awai VM 用 ARM64 開発イメージ',
    kind: 'proposed-bootable-demo-image', status: 'awaiting-verified-arm64-build',
    target: 'lineage_sdk_awai_arm64 / Apple Silicon / Android arm64-v8a', revision: 'ビルド成果物の manifest・fingerprint を受領後に固定',
    sourceUrl: awaiVmPr,
  },
].map(artifact => ({ ...artifact, appId: 'awai-launcher-android' }));

const comparisons = [{
  comparisonId, artifactId: candidateId, name: 'ビルドホスト KVM と Mac TCG の同一イメージ比較',
  status: 'cancelled-by-owner',
  imageAdmission: '同一の #623 収録済み起動イメージを SHA-256 で固定。target-files と Quickstep APK の DEX で ItonamiTaskbar を照合。Generic_x86_64 と主ディスプレイ条件を確認。',
  controls: '元イメージは読み取り専用で各 VM に個別オーバーレイを用意。画面サイズ・DPI、アプリ、マウス・キーボード、操作順、初期状態をそろえる。vCPU、RAM、描画方式、QEMU 版、加速方式、ホスト負荷は記録し、差は比較条件に残す。',
  procedure: '旧計画は中止。2026-12-03 JST のオーナー指示により、この Mac で x86 エミュレーションを再開せず、Apple Silicon では ARM64 の Awai VM に切り替える。ビルドホストの x86_64 KVM は Mac とは別経路。',
}, {
  comparisonId: armComparisonId, artifactId: armTargetId, name: 'Apple Silicon 向け Awai VM の ARM64 開発経路',
  status: 'coordinating-arm64-build',
  imageAdmission: 'Awai VM のコンテナ構成側と一つの ARM64 ビルドを共有。manifest、lunch、成果物の SHA-256、ゲスト ABI と VM 用起動条件を受領して照合する。',
  controls: 'この Mac は同一 ISA の ARM64 仮想化を使う。出荷イメージ、製品署名、実機経路から分離する。ARM64 AVD の起動と #623 の左レール表示は独立して判定する。',
  procedure: '#632 側の ARM64 成果物を照合 → Mac の Awai VM/Android Emulator で起動 → ARM64 デモ用の製品許可条件に合わせ、ゲスト内で Quickstep HOME と主ディスプレイを確認 → 左レール、HOME・Recents、起動・切替、右側の実境界を記録。',
}];

const environments = [
  {
    environmentId: buildHost, name: 'ビルドホスト · QEMU/KVM', role: 'same-image-comparison-primary',
    hostCpu: 'x86_64', hostOs: 'Linux',
    guestAbi: 'x86_64', accelerator: 'KVM', executableVersion: 'QEMU 8.2.2 / Ubuntu 1:8.2.2+ds-0ubuntu1.18',
    executableSha256: '8a35ccba41582fc6c38b9df85fc9e35fa1d42f414d2d7d8090ee9b2f5e7c0854',
    scope: '現在のホストで QEMU バイナリ・Debian パッケージ・/dev/kvm を読み取り確認。過去の Cuttlefish 実行バイナリのハッシュは未記録。',
    sourceUrl: cfSmoke,
  },
  {
    environmentId: mac, name: 'M1 Max Mac · QEMU/TCG', role: 'retired-x86-emulation-control',
    hostCpu: 'Apple M1 Max / arm64 / 32 GiB', hostOs: 'macOS 26.4 (25E246)', guestAbi: 'x86_64',
    accelerator: 'TCG', executableVersion: 'Homebrew QEMU 11.1.3',
    executableSha256: '0dba441e49c3cda068f3b33916ad9d2146d173d9bb65a6a62ce2e61d3211baaf',
    scope: 'QEMU/TCG で VirtIO x86_64 の基準イメージを試行後に停止。オーナー指示によりこの Mac の x86 エミュレーションは中止。#623 は未起動。',
    sourceUrl: utm,
  },
  {
    environmentId: avd, comparisonId: armComparisonId, name: 'M1 Max Mac · Awai VM / Android Emulator', role: 'arm64-demo-target',
    hostCpu: 'Apple M1 Max / arm64 / 32 GiB', hostOs: 'macOS 26.4 (25E246)', guestAbi: 'arm64-v8a',
    accelerator: 'ARM64 同一 ISA 加速の候補', executableVersion: 'Android Emulator 36.3.10.0 / build 14472402',
    executableSha256: 'ef55321a27b3aaaa33f43d6555774546c807fbc8e7028f7fee40e2dae590023d',
    scope: 'SDK バージョンとホスト実行ファイルを確認。Awai OS ARM64 の起動と左レールは未確認。#623 の現行 Generic_x86_64 制限をそのまま満たす環境ではない。',
    sourceUrl: androidEmulator,
  },
].map(environment => ({ comparisonId, ...environment, observedOn }));

const cases = [
  ['623-image-inclusion', '左レールのビルド収録', 'artifact-admission', 'module-verified-image-not-assembled',
    '対象イメージに収録した Quickstep APK と ItonamiTaskbar を照合する。',
    'PR head、Launcher3 pin、target-files・起動イメージ・APK の SHA-256、DEX 照合結果'],
  ['same-image-boot', '同一イメージの冷間起動', 'vm-bringup', 'cancelled-not-run',
    'ビルドホストと Mac が同じ #623 イメージから起動し、boot_completed=1 と同一のビルド識別を示す。',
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
  ['mac-arm64-build-admission', 'ARM64 開発イメージの受入', 'artifact-admission', 'awaiting-build',
    '連携側の ARM64 イメージとビルドの入力を照合し、起動に使う成果物を確定する。',
    'manifest、lunch、ARM64 guest ABI、ビルド fingerprint、各成果物の SHA-256'],
  ['mac-arm64-rail-boot', 'Apple Silicon での起動と左レール', 'launcher-ui', 'not-run',
    'ARM64 の Awai VM を起動し、#623 のデバイス条件を満たすデモ構成で左レールを表示する。',
    '起動ログ、ゲスト ABI、HOME、Launcher APK と ItonamiTaskbar の照合、実画面'],
].map(([caseId, name, phase, status, expected, evidenceRequired]) =>
  ({ caseId, comparisonId: caseId.startsWith('mac-arm64-') ? armComparisonId : comparisonId,
    name, phase, status, expected, evidenceRequired }));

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
    observationId: 'buildhost-upstream-aosp-boot', caseId: 'same-image-boot', artifactId: cfId, environmentId: buildHost,
    name: '上流 Cuttlefish の起動と再起動', scope: 'upstream-kvm-control', result: 'boot-observed',
    finding: 'x86_64/userdebug で boot_completed=1。同じ fingerprint で再起動し boot ID が変化。',
    limitation: '#623 のイメージおよび Mac との同一イメージ比較は未実施。', sourceUrl: cfSmoke,
  },
  {
    observationId: 'buildhost-upstream-launcher3-home', caseId: 'home-recents', artifactId: cfId, environmentId: buildHost,
    name: '上流 Cuttlefish の Launcher3 HOME', scope: 'upstream-kvm-control', result: 'home-observed',
    finding: '上流 Cuttlefish の Launcher3 HOME を確認。',
    limitation: '#623、Recents、直前タスクへの復帰についてはこの記録に測定なし。', sourceUrl: cfSmoke,
  },
  {
    observationId: '623-isolated-quickstep-apk-verified', caseId: '623-image-inclusion', artifactId: x86ApkId,
    name: '隔離 Quickstep APK のビルドと DEX 照合', scope: 'isolated-linux-module-build', result: 'apk-class-observed',
    finding: 'ビルドホストの隔離 Soong ビルドで Quickstep APK が完成。DEX の ItonamiTaskbar と AOSP testkey の証明書を照合。',
    limitation: 'x86_64 対象の開発 APK。起動イメージへの収録、ARM64 ビルド、左レールの実画面は未確認。', sourceUrl: launcherPr,
  },
  {
    observationId: 'mac-x86-control-stopped', caseId: 'same-image-boot',
    artifactId: macX86ControlId, environmentId: mac,
    name: 'Mac の x86 エミュレーションを停止', scope: 'mac-qemu-tcg-control', result: 'stopped-before-android-ui',
    finding: '専用 COW ディスクを使った QEMU で UEFI、GRUB、Android init と起動アニメーションを確認後、QMP quit で停止。',
    limitation: '#623 を含まない基準イメージ。HOME・左レールの表示、起動時間の実測、同一イメージ比較は未完了。',
    sourceUrl: launcherPr,
  },
  {
    observationId: 'mac-arm64-demo-adapter-fixture', caseId: 'mac-arm64-rail-boot', artifactId: armTargetId,
    environmentId: avd, name: 'Awai ARM64 AVD 向けデモ許可条件', scope: 'isolated-source-fixture', result: 'patch-reapplication-verified',
    finding: '既存 Generic_x86_64 条件に lineage_sdk_awai_arm64 の製品名を追加し、主ディスプレイと既存のセットアップ・ピン留め・ウィンドウ条件を維持。隔離 fixture で適用・再適用を確認し、ARM64 ビルド担当と共有。',
    limitation: 'パッチ適用の試験。ARM64 イメージのビルド、ゲスト起動、左レールの実画面は未確認。',
    sourceUrl: awaiVmPr,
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
    sbomId: 'buildhost-qemu-dpkg-inventory', environmentId: buildHost, name: 'ビルドホスト QEMU/Cuttlefish の導入パッケージ',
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
    metricId: 'buildhost-upstream-build-duration', caseId: 'same-image-boot', artifactId: cfId, environmentId: buildHost,
    name: '上流 AOSP のビルド所要時間', status: 'observed', scope: 'historical-upstream-build',
    value: 6892, unit: 's', method: '既存ビルド記録の 01:54:52 を秒に換算。VM 起動時間とは別の指標。', sourceUrl: cfBuild,
  },
  {
    metricId: 'buildhost-upstream-perfetto-capture-duration', caseId: 'same-image-boot', artifactId: cfId, environmentId: buildHost,
    name: '上流 VM の Perfetto 収録設定', status: 'observed', scope: 'historical-upstream-trace-metadata',
    value: 4, unit: 's', method: 'sched/freq/idle/am/wm/gfx の収録設定。応答時間の測定値ではない。', sourceUrl: cfSmoke,
  },
  {
    metricId: 'buildhost-upstream-perfetto-capture-size', caseId: 'same-image-boot', artifactId: cfId, environmentId: buildHost,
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
  ].flatMap(([metric, caseId, name, unit, method]) => [buildHost, mac].map(environmentId => ({
    metricId: `623-${metric}-${environmentId}`, caseId, artifactId: candidateId, environmentId, name,
    status: 'not-measured', scope: 'cancelled-same-image-comparison', unit, method, sourceUrl: launcherPr,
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
