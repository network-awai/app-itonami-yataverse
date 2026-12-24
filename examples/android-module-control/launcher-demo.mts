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

// AWAI-4244 Stage 3: merged Awai OS changes and the Android OS VM-first
// Cuttlefish QA (2026-12-22 / 2026-12-24). Evidence stays separated as Source,
// Image, VM, Distribution, Physical and Unverified; a VM pass is never counted
// as a signed-image, distribution or 7735HS physical acceptance.
const awaiOsPr = (n: number) => `https://github.com/network-awai/awai-os/pull/${n}`;
const mergedSources = [
  [623, '31ec38ddc15bf0ff42f53f6d45226ac98effe14c', 'Awai Launcher の ItonamiTaskbar 左レール（試験導入）'],
  [1146, '663130b670296669aa88314a3a1b3b95c4559eb2', 'apply-itonami-launcher.py と OSDK の itonami-launcher プロファイル'],
  [1390, 'c523b60d99ce6cab0dec1b00fc722f7feee2fa5a', 'ItonamiTaskbar.isSupported() が ARM64 開発 AVD lineage_sdk_awai_arm64 を許可'],
  [1392, 'b5efa3e1397f24d1135ab186325b72403096d34c', 'lineage_cf_phone_x86_64 の左レールと OSDK cuttlefish-launcher-qa'],
  [1393, '172ee70da02d188cfe371eb2fea5630d63407ee1', 'OSDK image-apk-inventory と cuttlefish-manimani-ipc-qa'],
  [1415, '8857b1633b0e6cf0f2f157ed7f56e4c14498f3b7', 'RC 1796450148 の fleet manifest、ship-os と rc148-inventory-02 の記録'],
  [1416, 'cc6d51afb5691974fc5302d8c834324eba9dbc5b', '署名済み RC 148 APK での Home → Itonami → Murakumo の Cuttlefish QA'],
] as const;
const cfComparisonId = 'awai-launcher-cuttlefish-vm-first';
const cfEnv = 'awai-vm-android-cuttlefish-x86_64';
const cfLauncherQaId = 'cf-launcher-qa-quickstep';
const rc147Id = 'rc-1796450147-super-image';
const rc148Id = 'rc-1796450148-super-image';
const homeApkId = 'rc148-awai-home-v26-apk';
const itonamiApkId = 'rc148-itonami-v1005-apk';
const murakumoApkId = 'rc148-murakumo-v1001-apk';
const murakumoNetApkId = 'rc148-murakumo-net-v1000-apk';
const ipcSigner = '24cb740848c3fd946decb46f3d0b6b871b7d3ce097a30eb30f5ddcd5d81c67f4';
const vmObservedOn = '2026-12-22 / 2026-12-24 JST';

const artifacts = [
  {
    artifactId: candidateId, name: 'Awai Launcher #623 デモイメージ',
    kind: 'proposed-bootable-demo-image', status: 'module-built-image-not-assembled',
    target: 'Mainline Generic x86_64 / Generic_x86_64',
    revision: 'merged 31ec38ddc15bf0ff42f53f6d45226ac98effe14c（旧 PR head e982688c は履歴）/ Launcher3 pin 3e0e4f1955992788768547ae2c4115537bc957a6',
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
    revision: '旧 PR head e982688c87c1b25fcbbc880ebed9eca493975526 でビルド（merged 31ec38dd 以前の履歴記録）',
    digest: '8de2314c6be5e9f05486ace82b9aae4100fc0a28b5feee53746f8dc5eae21270', sourceUrl: launcherPr,
  },
  {
    artifactId: macX86ControlId, name: 'Mac QEMU の VirtIO x86_64 基準ディスク',
    kind: 'existing-qemu-control', status: 'stopped-before-android-ui',
    target: 'lineage_virtio_x86_64 / user/test-keys', revision: '1796108160', sourceUrl: launcherPr,
  },
  {
    artifactId: armTargetId, name: 'Awai Launcher ARM64 開発 AVD イメージ',
    kind: 'built-development-avd-image', status: 'image-built-vm-boot-unverified',
    target: 'lineage_sdk_awai_arm64 / Android arm64-v8a / 開発 AVD',
    revision: 'avd-build.20261222071829 / ZIP sha256 先頭 b93bc849 / Quickstep APK sha256 先頭 d06acb96（classes2.dex に ItonamiTaskbar ×3、lineage_sdk_awai_arm64 ×1）',
    sourceUrl: awaiOsPr(1390),
  },
  // Source: merged Awai OS changes.
  ...mergedSources.map(([n, sha, name]) => ({
    artifactId: `awai-os-pr-${n}`, name: `Awai OS #${n}: ${name}`,
    kind: 'merged-source-change', status: 'merged',
    target: 'network-awai/awai-os main', revision: sha, sourceUrl: awaiOsPr(n),
  })),
  // Image: separated by candidate.
  {
    artifactId: cfLauncherQaId, name: 'Cuttlefish 開発イメージの Quickstep APK',
    kind: 'development-vm-image-apk', status: 'vm-launcher-qa-passed',
    target: 'lineage_cf_phone_x86_64 / vsoc_x86_64 / 開発イメージ（Awai OS 出荷イメージではない）',
    revision: 'source-build-overlay.20261222141936（ItonamiTaskbar 参照 11）',
    digest: 'ff54541f779dff450766ce7719ee34c1921dd8eb157a6e56d6bad2cbaf339e68', sourceUrl: awaiOsPr(1392),
  },
  {
    artifactId: rc147Id, name: 'RC 1796450147 super イメージの APK 棚卸し',
    kind: 'release-candidate-image', status: 'inventoried-blocked-for-offline-pairing',
    target: 'super-1796450147.raw.zst / 7735HS x86_64', revision: '1796450147',
    sourceUrl: awaiOsPr(1393),
  },
  {
    artifactId: rc148Id, name: 'RC 1796450148 super イメージ',
    kind: 'release-candidate-image', status: 'inventoried-rc148-inventory-02',
    target: 'super-1796450148.raw.zst / 7735HS x86_64', revision: '1796450148 / rc148-inventory-02',
    digest: '520adbf4372a65959268476fd355c32097e545bf0ac6091bce01f3e8e7c9af18', sourceUrl: awaiOsPr(1415),
  },
  {
    artifactId: homeApkId, name: 'AwaiHome v26 APK', kind: 'signed-release-apk', status: 'verified-in-rc148-inventory',
    target: '5,030,127 B / 署名者 c1bb6041（Home pin）', revision: 'versionCode 26',
    digest: 'f0110423fc70ddb353ba5f1729a17e67bd191a4e15845d968b81a4bda996b3b4', sourceUrl: awaiOsPr(1416),
  },
  {
    artifactId: itonamiApkId, appId: 'itonami-android', name: 'AwaiStandardItonami v1005 APK',
    kind: 'signed-release-apk', status: 'verified-in-rc148-inventory',
    target: `94,525,534 B / 署名者 ${ipcSigner} / INTERNET なし / arm64-v8a・x86_64`, revision: 'versionCode 1005',
    digest: 'ddfc3e903aa7cb46d9aeb2b0708a48915dffda6fd7c752963435c224e5a6189e', sourceUrl: awaiOsPr(1416),
  },
  {
    artifactId: murakumoApkId, appId: 'murakumo-android', name: 'AwaiStandardMurakumo v1001 APK',
    kind: 'signed-release-apk', status: 'verified-in-rc148-inventory',
    target: `37,083,664 B / 署名者 ${ipcSigner} / INTERNET なし / arm64-v8a・x86_64`, revision: 'versionCode 1001',
    digest: '69cde32b417f2867387094dd8c7392f92519b12754de493e1236a724c31018b5', sourceUrl: awaiOsPr(1416),
  },
  {
    artifactId: murakumoNetApkId, appId: 'murakumo-net-android', name: 'AwaiStandardMurakumoNet v1000 APK',
    kind: 'signed-release-apk', status: 'recorded-separately-holds-internet',
    target: '24,630,331 B / 署名者 24cb7408 / INTERNET あり（設計どおり）', revision: 'versionCode 1000',
    digest: '720728f84b9132173f81bcaa5c4a03bb6c3fcacf4faf219c58debd106c8da640', sourceUrl: awaiOsPr(1416),
  },
].map(artifact => ({ appId: 'awai-launcher-android', ...artifact }));

const comparisons = [{
  comparisonId, artifactId: candidateId, name: 'ビルドホスト KVM と Mac TCG の同一イメージ比較',
  status: 'cancelled-by-owner',
  imageAdmission: '同一の #623 収録済み起動イメージを SHA-256 で固定。target-files と Quickstep APK の DEX で ItonamiTaskbar を照合。Generic_x86_64 と主ディスプレイ条件を確認。',
  controls: '元イメージは読み取り専用で各 VM に個別オーバーレイを用意。画面サイズ・DPI、アプリ、マウス・キーボード、操作順、初期状態をそろえる。vCPU、RAM、描画方式、QEMU 版、加速方式、ホスト負荷は記録し、差は比較条件に残す。',
  procedure: '旧計画は中止。2026-12-03 JST のオーナー指示により Mac の x86 エミュレーションは再開しない。後継は Android OS VM-first のベアメタル KVM 上の Cuttlefish（awai-launcher-cuttlefish-vm-first）。',
}, {
  comparisonId: armComparisonId, artifactId: armTargetId, name: 'ARM64 開発 AVD の Awai Launcher 経路',
  status: 'arm64-image-built-vm-boot-unverified',
  imageAdmission: 'avd-build.20261222071829 の ZIP と Quickstep APK を SHA-256 で固定し、classes2.dex の ItonamiTaskbar と lineage_sdk_awai_arm64 の参照を照合済み（#1390）。',
  controls: '出荷イメージ、製品署名、実機経路から分離する。Mac ローカルの GUI・エミュレーターでは判定しない。ARM64 AVD の起動と左レール表示は独立して判定する。',
  procedure: '受入済みの ARM64 Android VM ノード（awai-vm-android）が 0 台のため起動は未実施。ノード受入後に OSDK Action（VALIDATE_ONLY → VALIDATE_AND_EXECUTE）で起動し、左レール、HOME・Recents、起動・切替を記録する。',
}, {
  comparisonId: cfComparisonId, artifactId: rc148Id, name: 'Android OS VM-first の Cuttlefish QA（Launcher と Manimani IPC）',
  status: 'vm-qa-passed-distribution-and-physical-unverified',
  imageAdmission: 'Source は merged #623・#1146・#1390・#1392・#1393・#1415・#1416。Image は候補ごとに分離（Cuttlefish 開発イメージ、RC 147、RC 148 の rc148-inventory-02 と署名済み APK）。',
  controls: 'ベアメタル KVM ノードの awai-vm-android（Cuttlefish x86_64、instance 7）で実行。Cuttlefish は開発イメージで Awai OS 出荷イメージではない。VM の合格を配布・実機の合格に集計しない。',
  procedure: 'OSDK Action cuttlefish-launcher-qa、image-apk-inventory、cuttlefish-manimani-ipc-qa を VALIDATE_ONLY → VALIDATE_AND_EXECUTE で実行し、validate receipt と証跡の SHA-256 を記録する。',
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
    environmentId: avd, comparisonId: armComparisonId, name: 'M1 Max Mac · Android Emulator（退役した Mac ローカル経路）', role: 'retired-mac-local-arm64-avd',
    hostCpu: 'Apple M1 Max / arm64 / 32 GiB', hostOs: 'macOS 26.4 (25E246)', guestAbi: 'arm64-v8a',
    accelerator: 'ARM64 同一 ISA 加速の候補', executableVersion: 'Android Emulator 36.3.10.0 / build 14472402',
    executableSha256: 'ef55321a27b3aaaa33f43d6555774546c807fbc8e7028f7fee40e2dae590023d',
    scope: 'SDK バージョンとホスト実行ファイルを 2026-12-03 に確認した履歴記録。ADR-0011 により Mac ローカルでは起動判定しない。ARM64 AVD の起動は受入済み ARM64 Android VM ノードで行う。',
    sourceUrl: androidEmulator,
  },
].map(environment => ({ comparisonId, ...environment, observedOn }));
environments.push({
  environmentId: cfEnv, comparisonId: cfComparisonId, name: 'Awai VM（awai-vm-android）· Cuttlefish x86_64 · ベアメタル KVM',
  role: 'android-os-vm-first-qa', hostCpu: 'x86_64', hostOs: 'Linux / ベアメタル KVM（/dev/kvm）', guestAbi: 'x86_64',
  accelerator: 'KVM', executableVersion: 'Cuttlefish lineage_cf_phone_x86_64 / OSDK cuttlefish-launcher-qa・cuttlefish-manimani-ipc-qa',
  executableSha256: '1979d07c2f022f3737c1c4c44fd5e9ddeecb29e7710b4da743425244ca7d21fc',
  scope: 'Cuttlefish host package の SHA-256 を記録。instance 7 のみ使用し、実行後にランタイムを削除。Awai OS 出荷イメージでの起動ではない。',
  sourceUrl: awaiOsPr(1392), observedOn: vmObservedOn,
});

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
cases.push(...[
  ['cf-source-merged', 'Source: merged Awai OS 変更', 'source', 'merged',
    '左レール、適用スクリプト、ARM64・Cuttlefish 許可条件、QA Action、RC 148 記録が main に merge 済み。',
    'PR URL と merge commit SHA'],
  ['cf-image-admission', 'Image: 候補ごとの APK 棚卸し', 'image', 'inventoried',
    '候補イメージごとに APK のバイト数、SHA-256、署名者、権限、ABI を照合する。',
    'image-apk-inventory の結果、super イメージと APK の SHA-256'],
  ['cf-launcher-qa', 'VM: Cuttlefish の Launcher 左レール', 'vm', 'pass',
    'Cuttlefish 開発イメージで左レール、レールからの起動、Recents、履歴復帰が動く。',
    'cuttlefish-launcher-qa の runId、Quickstep の SHA-256、画面記録'],
  ['cf-manimani-ipc-qa', 'VM: Home → Itonami → Murakumo', 'vm', 'pass',
    '署名済み RC 148 APK で同一署名の LOCAL_INFERENCE、拒否経路、Home の確認、モデル遅延ロードと取消・解放・再ロードが動く。',
    'validate receipt、証跡の SHA-256、各判定'],
  ['cf-distribution', 'Distribution: 配布経路', 'distribution', 'unverified',
    '本番 F-Droid フィードと RC 148 の OTA 公開から同じ APK が取得できる。',
    'フィード応答、OTA 公開記録'],
  ['cf-physical-7735hs', 'Physical: 7735HS 実機受入', 'physical', 'unverified',
    '7735HS 実機に署名済みイメージを導入し、同じ Home → Itonami → Murakumo の経路を確認する。',
    '実機のシリアル・ABI・イメージハッシュの棚卸しと受入記録'],
].map(([caseId, name, phase, status, expected, evidenceRequired]) =>
  ({ caseId, comparisonId: cfComparisonId, name, phase, status, expected, evidenceRequired })));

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
  // Source
  ...mergedSources.map(([n, sha, name]) => ({
    observationId: `source-awai-os-${n}-merged`, caseId: 'cf-source-merged', artifactId: `awai-os-pr-${n}`,
    name: `Source: #${n} merged`, scope: 'source', result: 'merged',
    finding: `${name}。merge commit ${sha}。`,
    limitation: 'ソースの merge のみ。イメージ収録、VM、配布、実機の結果はそれぞれ別記録。', sourceUrl: awaiOsPr(n),
  })),
  // Image
  {
    observationId: 'image-arm64-avd-20261222071829', caseId: 'mac-arm64-build-admission', artifactId: armTargetId,
    name: 'Image: ARM64 開発 AVD のビルド', scope: 'image', result: 'image-verified',
    finding: 'avd-build.20261222071829。ZIP sha256 先頭 b93bc849、Quickstep APK sha256 先頭 d06acb96。classes2.dex に ItonamiTaskbar ×3、lineage_sdk_awai_arm64 ×1。',
    limitation: 'イメージの照合のみ。ARM64 VM の起動は未確認。', sourceUrl: awaiOsPr(1390),
  },
  {
    observationId: 'image-rc147-apk-inventory', caseId: 'cf-image-admission', artifactId: rc147Id,
    name: 'Image: RC 147 の APK 棚卸し', scope: 'image', result: 'inventoried-blocked',
    finding: '100 APK を棚卸し、Awai APK 8 本。Itonami 1004 は INTERNET を要求し、Home v25。Dougaka と Drive は x86_64 のみ。',
    limitation: 'Itonami 1004 が INTERNET を持つため端末内の会話は提供されない。RC 148 で置換。', sourceUrl: awaiOsPr(1393),
  },
  {
    observationId: 'image-rc148-inventory-02', caseId: 'cf-image-admission', artifactId: rc148Id,
    name: 'Image: RC 148 の rc148-inventory-02', scope: 'image', result: 'inventoried',
    finding: `主要 APK 13 本を照合。AwaiHome v26、AwaiStandardItonami v1005、AwaiStandardMurakumo v1001 は記録の SHA-256 と一致。Itonami と Murakumo は署名者 ${ipcSigner}、INTERNET なし、arm64-v8a・x86_64。`,
    limitation: 'イメージの棚卸し。OTA 公開と 7735HS 実機への導入は別記録。', sourceUrl: awaiOsPr(1415),
  },
  {
    observationId: 'image-rc148-murakumo-net-separate', caseId: 'cf-image-admission', artifactId: murakumoNetApkId,
    name: 'Image: Murakumo Net v1000 は別記録', scope: 'image', result: 'recorded-separately',
    finding: 'AwaiStandardMurakumoNet v1000 は設計どおり INTERNET を持つ。端末内 IPC の判定には含めない。',
    limitation: 'ネットワーク経路の受入はこの記録の対象外。', sourceUrl: awaiOsPr(1416),
  },
  {
    observationId: 'unverified-standalone-manimani-apk', caseId: 'cf-image-admission', artifactId: rc148Id,
    name: 'Unverified: 独立 Manimani APK', scope: 'unverified', result: 'unverified',
    finding: '独立した Manimani APK は存在しない。Manimani の入口は Home と Itonami 側。',
    limitation: '独立 APK の package と受入は未決定・未確認。', sourceUrl: awaiOsPr(1416),
  },
  // VM
  {
    observationId: 'vm-cuttlefish-launcher-qa-20261222143533', caseId: 'cf-launcher-qa', artifactId: cfLauncherQaId,
    environmentId: cfEnv, name: 'VM: cuttlefish-launcher-qa', scope: 'vm', result: 'pass',
    finding: 'cuttlefish-launcher-qa.20261222143533（instance 7）が合格。左レール表示、レールからの起動、Recents、履歴の復帰を確認。',
    limitation: 'Cuttlefish 開発イメージ。Awai OS 出荷イメージ、ARM64、7735HS 実機の結果ではない。', sourceUrl: awaiOsPr(1392),
  },
  {
    observationId: 'vm-cuttlefish-manimani-ipc-qa-20261224141739', caseId: 'cf-manimani-ipc-qa', artifactId: itonamiApkId,
    environmentId: cfEnv, name: 'VM: cuttlefish-manimani-ipc-qa', scope: 'vm', result: 'pass',
    finding: 'cuttlefish-manimani-ipc-qa.20261224141739（instance 7）。validate receipt 5a0318a9986dd67608fe5f0eb8b1f619b72f98a39d11333975ecdfc94e5e8bcb、証跡 dd31f6b410288c92e66ae8b63905fda5add78dfab50149ebcec0128b08b45571。同一署名の LOCAL_INFERENCE、shell uid 2000 の拒否、AOSP test key で再署名した Itonami の拒否（homeShowsUntrusted=false は参考値: Home は再署名版を外し端末内モードに戻る）、Home の FLAG_SECURE 確認の拒否・承認、Murakumo の拒否・戻る・承認、model-not-loaded、固定 GGUF の遅延ロード応答、生成中の取消、解放、再ロードが合格。',
    limitation: '署名済み RC 148 APK を Cuttlefish 開発イメージに導入した VM 試験。音声・マイクは未確認。', sourceUrl: awaiOsPr(1416),
  },
  {
    observationId: 'unverified-voice-mic-capture', caseId: 'cf-manimani-ipc-qa', artifactId: itonamiApkId,
    environmentId: cfEnv, name: 'Unverified: 音声・マイク入力', scope: 'unverified', result: 'unverified',
    finding: 'Cuttlefish にはマイクがなく、音声入力は試験していない。',
    limitation: '実機または音声入力のある VM で別途確認する。', sourceUrl: awaiOsPr(1416),
  },
  {
    observationId: 'unverified-arm64-avd-vm-boot', caseId: 'mac-arm64-rail-boot', artifactId: armTargetId,
    name: 'Unverified: ARM64 AVD の VM 起動', scope: 'unverified', result: 'unverified',
    finding: '受入済みの ARM64 Android VM ノードが 0 台のため、ARM64 AVD は起動していない。',
    limitation: 'ARM64 の左レール実画面は未確認。', sourceUrl: awaiOsPr(1390),
  },
  // Distribution
  {
    observationId: 'distribution-fdroid-and-ota', caseId: 'cf-distribution', artifactId: rc148Id,
    name: 'Distribution: F-Droid フィードと OTA 公開', scope: 'distribution', result: 'unverified',
    finding: '本番 F-Droid フィードは 404（#1393 時点）。何も公開していない。RC 148 の OTA 公開は AWAI-4683 で別管理。',
    limitation: '配布経路からの取得と更新は未確認。', sourceUrl: awaiOsPr(1393),
  },
  // Physical
  {
    observationId: 'physical-7735hs-acceptance', caseId: 'cf-physical-7735hs', artifactId: rc148Id,
    name: 'Physical: 7735HS 実機受入', scope: 'physical', result: 'unverified',
    finding: '7735HS 実機では何も実行していない。',
    limitation: '実機の棚卸し（シリアル・ABI・イメージハッシュ）と受入が未完了。', sourceUrl: awaiOsPr(1416),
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
