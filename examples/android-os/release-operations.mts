export const releaseStages = [
  ['inputs', 'ソース・ビルド入力を固定', 'ota', 'リビジョン、マニフェスト、入力と再利用するキャッシュを確認'],
  ['build', 'gad の AOSP ビルド', 'ota', 'target-files と otatools の生成、再利用の有無とハッシュを確認'],
  ['transfer', '21mbp への成果物転送', 'ota', '送信側と受信側でバイト数とハッシュを照合'],
  ['keys', '製品署名前の鍵照合', 'ota', 'APK・APEX、OTA、AVB の役割と公開鍵を照合'],
  ['sign', 'APK・APEX・AVB の正式署名', 'ota', '対象の署名と AVB を再検証できる signed target-files を生成'],
  ['sign-apk', 'SignApk の APK 署名処理', 'ota', '署名証明書、入力と出力 APK、処理構成を照合'],
  ['verify', '署名済み成果物の独立検証', 'ota', '公開鍵、証明書、対象ビルド、内容とハッシュを検証'],
  ['firmware', '署名済み EFI と TPM の構成', 'ota', 'UEFI 信頼、same-disk 更新状態、TPM ロールバック保護を確認'],
  ['nvme', '7735HS NVMe への初回導入', 'ota', 'NVMe A/B の冷間起動、AVB と初期セットアップを実機確認'],
  ['ota-build', '後続 OTA と署名済みペイロード生成', 'ota', '新ビルド、切替先スロット、専用 OTA 署名を検証'],
  ['ota-canary', '実機での OTA 受入', 'ota', 'OS 更新、中断復旧、ロールバック、userdata 保持を実機確認'],
  ['ota-publish', '本番の OTA フィード公開と読戻し', 'ota', '公開 HTTPS 経由で取得し署名と配信先を検証'],
  ['app-build', '標準アプリ6種のビルドと発行元署名', 'fdroid', '各 APK の package、version、発行元証明書を確認'],
  ['repo-sign', 'F-Droid index 生成と署名', 'fdroid', '公開予定 index と全 APK の署名、ハッシュ、版を照合'],
  ['app-stage', 'OS・Store・特権 AIDL の組み込み', 'installer', '製品 APK と配信リポジトリ、AIDL 証明書を照合'],
  ['app-canary', 'PackageInstaller と AIDL の実機受入', 'installer', '利用者承認、署名拒否、6種の更新、データ保持を確認'],
  ['app-publish', 'F-Droid 配信と公開読戻し', 'fdroid', '公開 HTTPS で index と6種の APK を署名検証'],
].map(([stageId, label, checkpointId, acceptance]) =>
  ({ stageId, label, checkpointId, acceptance, buildTargetId: '7735hs-generic-awai-ab' }));

const prerequisites: Record<string, string[]> = {
  build: ['inputs'], transfer: ['build'], keys: ['inputs'], sign: ['transfer', 'keys'],
  'sign-apk': ['keys'], verify: ['sign'], nvme: ['verify', 'firmware'],
  'ota-build': ['verify', 'app-stage'], 'ota-canary': ['nvme', 'ota-build'], 'ota-publish': ['ota-canary'],
  'app-build': ['inputs'], 'repo-sign': ['app-build'], 'app-stage': ['repo-sign'],
  'app-canary': ['app-stage', 'ota-canary'], 'app-publish': ['app-canary'],
};

export const releaseDependencies = Object.entries(prerequisites).flatMap(([stageId, parents]) =>
  parents.map(prerequisiteId => ({ dependencyId: `${stageId}-requires-${prerequisiteId}`, stageId, prerequisiteId })));

export const releaseConfigurations = [
  { configurationId: 'vm-virtiofs', label: 'ゲスト共有 virtiofs',
    runner: '21mbp Lima arm64 / Rosetta x86_64', storage: 'Extreme SSD を virtiofs で共有',
    custody: '製品鍵はゲストの noswap tmpfs、AVB は 21mbp Keychain', qualification: 'reference' },
  { configurationId: 'vm-loop-ext4', label: '外付け SSD の loop-ext4',
    runner: '21mbp Lima arm64 / Rosetta x86_64', storage: '共有 SSD 上の loop-ext4',
    custody: '製品鍵はゲストの noswap tmpfs、AVB は 21mbp Keychain', qualification: 'experimental' },
  { configurationId: 'vm-ram-signapk', label: 'SignApk の入出力のみゲスト RAM',
    runner: '21mbp Lima arm64 / Rosetta x86_64', storage: '短命 noswap tmpfs。バルク成果物は Extreme SSD',
    custody: '既存の製品鍵境界を維持。署名済み APK を検証後に SSD へ戻す', qualification: 'fixture-only' },
  { configurationId: 'vm-nbd', label: 'SSH 経由 NBD',
    runner: '21mbp Lima arm64', storage: 'Extreme SSD とゲストをローカル SSH 経由 NBD で接続',
    custody: '公開可能な書き込みフィクスチャのみ', qualification: 'fixture-only' },
  { configurationId: 'host-extreme', label: 'Extreme SSD ホスト直書き',
    runner: '21mbp macOS', storage: 'Extreme SSD を直接使用',
    custody: '公開可能な書き込みフィクスチャのみ', qualification: 'fixture-only' },
  { configurationId: 'gad-build-nbd', label: 'gad の外付けビルド NBD',
    runner: 'gad Linux', storage: '21mbp の Extreme SSD 上のビルドボリュームを NBD で接続',
    custody: 'ソースとビルド出力。製品鍵は署名環境で管理', qualification: 'readback-failed' },
  { configurationId: 'native-x86-signer', label: '鍵管理境界内のネイティブ x86_64 ランナー',
    runner: '要資格確認', storage: 'ホストのネイティブブロックデバイス',
    custody: '製品鍵を別ホストへ移す前に鍵管理方針と資格を検証', qualification: 'proposed' },
];

const fixture = { releaseId: '7735hs-1796262941', sourceId: 'awai-release-timing', status: 'succeeded',
  scope: 'fixture', recordedAt: '2026-12-03T04:14:34Z' };

const samples = [
  ['small-virtiofs', 'sign', 'vm-virtiofs', '2500-small-writes', 8470, '2,500 回の4バイト書き込みと fsync'],
  ['small-loop-ext4', 'sign', 'vm-loop-ext4', '2500-small-writes', 29, '2,500 回の4バイト書き込みと fsync'],
  ['bulk-host', 'sign', 'host-extreme', '256mib-buffered-write', 337, '256 MiB のバッファ書き込みと fsync'],
  ['bulk-nbd', 'sign', 'vm-nbd', '256mib-direct-write', 113390, '256 MiB の direct I/O と fdatasync。ホスト直接計測とは同期経路が異なる'],
  ['signapk-virtiofs', 'sign-apk', 'vm-virtiofs', 'signapk-229950', 203454, '試験鍵で署名。RAM 経路の出力と SHA-256 が一致'],
  ['signapk-ram', 'sign-apk', 'vm-ram-signapk', 'signapk-229950', 97175, '同じ APK と試験鍵。virtiofs 経路と SHA-256 が一致'],
] as const;

export const releaseAttempts = [
  ...samples.map(([attemptId, stageId, configurationId, workload, , outcome]) => ({
    ...fixture, attemptId, stageId, configurationId, workload, inputIdentity: workload, outcome,
  })),
  {
    ...fixture, attemptId: 'transfer-readback-01', stageId: 'transfer', configurationId: 'host-extreme',
    workload: 'received-target-files-sha256', scope: 'product', recordedAt: '2026-12-03T04:22:30.888Z',
    inputIdentity: 'sha256:1574835d8c4f883d9c0144143582c8affa3c5e54bac6878b3f173521d82dbb56',
    outcome: '21mbp で転送済み入力の SHA-256 を照合。転送処理そのものの時間は未計測。',
  },
  ...[
    ['prod-sign-virtiofs', 'vm-virtiofs', '署名中に APEX コンテナ5個を観測'],
    ['prod-sign-ext4', 'vm-loop-ext4', '署名中に APEX コンテナ1個を観測'],
  ].map(([attemptId, configurationId, outcome]) => ({
    ...fixture, attemptId, stageId: 'sign', configurationId,
    outcome: outcome + '。その後、VM 停止を確認。署名済み製品成果物なし。',
    status: 'interrupted', recordedAt: '2026-12-03T04:20:06Z',
    scope: 'product', workload: 'full-target-files',
    inputIdentity: 'sha256:1574835d8c4f883d9c0144143582c8affa3c5e54bac6878b3f173521d82dbb56',
  })),
];

export const releaseMeasurements = [
  ...samples.map(([attemptId, , , , value]) => ({
    measurementId: `${attemptId}-duration`, attemptId, metric: 'run-duration', value, unit: 'ms',
  })),
  { measurementId: 'transfer-readback-01-duration', attemptId: 'transfer-readback-01',
    metric: 'run-duration', value: 9924, unit: 'ms' },
  ...[
    ['prod-sign-virtiofs', 1748000], ['prod-sign-ext4', 447000],
  ].map(([attemptId, value]) => ({
    measurementId: `${attemptId}-elapsed`, attemptId: String(attemptId), metric: 'elapsed-at-observation',
    value: Number(value), unit: 'ms',
  })),
];
