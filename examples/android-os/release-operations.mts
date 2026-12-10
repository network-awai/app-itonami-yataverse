export const releaseStages = [
  ['inputs', 'ソース・ビルド入力を固定', 'ota', 'リビジョン、マニフェスト、入力と再利用するキャッシュを確認'],
  ['build', 'gad の AOSP ビルド', 'ota', 'target-files と otatools の生成、再利用の有無とハッシュを確認'],
  ['transfer', '21mbp への成果物転送', 'ota', '送信側と受信側でバイト数とハッシュを照合'],
  ['keys', '製品署名前の鍵照合', 'ota', 'APK・APEX、OTA、AVB の役割と公開鍵を照合'],
  ['sign', 'OS の製品署名', 'ota', '製品配信向けの OS 組み込み APK・APEX と AVB を承認済みの鍵で署名する。発行元署名済みの標準 APK は内容と既存署名を維持する'],
  ['sign-apk', 'SignApk の APK 署名処理', 'ota', '署名証明書、入力と出力 APK、処理構成を照合'],
  ['verify', '署名済み成果物の独立検証', 'ota', '公開鍵、証明書、対象ビルド、内容とハッシュを検証'],
  ['firmware', '署名済み EFI と TPM の構成', 'ota', '製品 EFI の起動信頼、TPM ロールバック保護、同一 NVMe の永続状態を、同じ実機候補で受入'],
  ['firmware-trust', 'UEFI Secure Boot の信頼と EFI 署名', 'ota', '承認済みの署名経路と公開証明書を特定。7735HS の Secure Boot 有効状態と db/dbx を読み戻し、製品 EFI の Authenticode 署名と照合する'],
  ['firmware-tpm', 'TPM 2.0 NV の登録とロールバック保護', 'ota', 'AVB の各 rollback location を TPM NV に割り当て、公開 Name・属性・ポリシーを実機から照合。新スロット成功後のみ単調に進め、旧値と未承認の書込みを拒否する'],
  ['firmware-persist', '同じ NVMe の保護された更新状態', 'ota', 'UEFI の whole-media handle、ディスク GPT GUID、persist PARTUUID を結合。A/B 状態と AVB persistent values を電源断に耐える手順で更新し、旧経路の直接書込みを排除する'],
  ['firmware-link', '製品 x64 EFI に保護バックエンドをリンク', 'ota', '固定 GBL と実バックエンドを完全リンクし、製品 AVB 公開鍵を結合。両プロトコルの登録と、欠落時・異なるディスクでの拒否、locked green 後の slot/PARTUUID/fstab 引継ぎを確認する'],
  ['firmware-hil', '7735HS で署名済み EFI を実機検証', 'ota', '承認範囲の試験媒体で、同一候補の正常起動、異なる鍵・改変・巻き戻しの拒否、署名済み復旧、電源断後の状態整合を確認する'],
  ['nvme', '7735HS NVMe への初回導入', 'ota', 'NVMe A/B の冷間起動、AVB と初期セットアップを実機確認'],
  ['ota-dev-sign', '開発用 OS 本体 OTA の署名', 'ota', '新しい OS 本体の OTA とペイロードを、対象の開発機が信頼する開発用鍵で署名する。AVB も開発機の起動時の信頼と照合する'],
  ['ota-dev-test', '開発機で OS 本体 OTA を検証', 'ota', '署名済み開発 OTA を同じ鍵系統の開発機で適用し、新しいビルドと切替先スロットを読み戻す'],
  ['ota-build', '製品 OS 本体 OTA の生成と署名', 'ota', '製品 OS の署名を照合し、新しい OTA とペイロードを専用 OTA 鍵で署名する。内容が変わらず、端末の信頼設定と互換性がある標準 APK、F-Droid インデックス、EFI は既存の署名済み成果物を使用する'],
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
  firmware: ['firmware-hil'],
  'firmware-link': ['firmware-tpm', 'firmware-persist'],
  'firmware-hil': ['verify', 'firmware-trust', 'firmware-link'],
  'ota-dev-sign': ['transfer'], 'ota-dev-test': ['ota-dev-sign'],
  'ota-build': ['verify'], 'ota-canary': ['nvme', 'ota-build'], 'ota-publish': ['ota-canary'],
  'app-build': ['inputs'], 'repo-sign': ['app-build'], 'app-stage': ['repo-sign'],
  'app-canary': ['app-stage', 'ota-canary'], 'app-publish': ['app-canary'],
};

export const releaseDependencies = Object.entries(prerequisites).flatMap(([stageId, parents]) =>
  parents.map(prerequisiteId => ({ dependencyId: `${stageId}-requires-${prerequisiteId}`, stageId, prerequisiteId })));

type SigningObservation = { releaseId: string; stageId: string; scope: string; status: string; recordedAt: string };

export const osOtaSigningStages = ['ota-dev-sign', 'ota-dev-test', 'ota-build', 'ota-publish'] as const;

export function osOtaSigningGate(
  stageId: (typeof osOtaSigningStages)[number],
  releaseId: string,
  observations: readonly SigningObservation[],
) {
  const scopes = stageId === 'ota-dev-sign' ? ['development', 'product']
    : stageId === 'ota-dev-test' ? ['development'] : ['product'];
  const missing = prerequisites[stageId].filter(prerequisiteId => {
    const latest = observations.filter(row => row.releaseId === releaseId && row.stageId === prerequisiteId
      && scopes.includes(row.scope)).sort((left, right) =>
      Date.parse(right.recordedAt) - Date.parse(left.recordedAt)
      || Number(left.status === 'succeeded') - Number(right.status === 'succeeded'))[0];
    return latest?.status !== 'succeeded';
  });
  return { stageId, releaseId, ready: missing.length === 0, missing };
}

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
  { configurationId: 'vm-product-ram-virtiofs', label: '正式署名で鍵を RAM、イメージを共有 SSD に配置',
    runner: '21mbp Lima arm64 / Rosetta x86_64', storage: '鍵は noswap tmpfs、APK・APEX と全イメージは Extreme SSD',
    custody: 'AVB 署名は 21mbp Keychain。独立署名照合にはゲストの AArch64 JVM を使用', qualification: 'reference' },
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
  { configurationId: '7735hs-product-efi', label: '7735HS 製品 x64 EFI',
    runner: 'PC-7735HS-01 / UEFI x64', storage: '同一 NVMe の GPT と persist、TPM 2.0 NV',
    custody: 'UEFI の署名・信頼は AVB と OTA の製品鍵から独立', qualification: 'pending-device-evidence' },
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

const signedInput = 'sha256:1574835d8c4f883d9c0144143582c8affa3c5e54bac6878b3f173521d82dbb56';
const signedOutput = 'sha256:bbff8d909692c8f9b0d7831499cb9c2e9652dea3c9ac5c18dfa86df921744366';

const signingReadbacks = [
  ['prod-sign-completed', 'sign', 'full-target-files', signedInput, '2026-12-03T05:30:59Z',
    '正式署名した target-files を生成。最初のタイムスタンプ付きログから出力ファイル mtime まで 62分21秒。鍵照合は計測外。' + signedOutput],
  ['prod-sign-pre-image', 'sign', 'before-image-generation', signedInput, '2026-12-03T05:24:49Z',
    '最初の署名ログからイメージ生成開始の推定時刻まで。準備と APK・APEX を含み、個別 APK/APEX の所要時間は未計測。'],
  ['prod-sign-images', 'sign', 'releasetools-image-generation', signedInput, '2026-12-03T05:28:03Z',
    'releasetools がイメージ生成に 194.152520 秒を記録。'],
  ['prod-sign-assemble', 'sign', 'signed-archive-assembly', signedInput, '2026-12-03T05:30:59Z',
    'ZIP コマンドのログ時刻から signed target-files の mtime まで。秒単位の観測窓。'],
  ['prod-sign-independent-verify', 'verify', 'android-signers-and-avb-readback', signedOutput, '2026-12-03T05:34:42Z',
    '独立検証で APK 137、APEX 内 APK 29、APEX コンテナ・ペイロード 58、署名維持 APEX 1 と AVB・A/B 構成を確認。最初の証明書検証で Rosetta Java が SIGBUS。ゲストの AArch64 JVM と公開鍵のみで再検証した。'],
] as const;

const firmwareReadbacks = [
  ['firmware-trust', 'blocked', 'UEFI 証明書と署名経路の承認、Secure Boot と db/dbx の実機読戻し待ち。既存の AVB Keychain 鍵と OTA 鍵はそれぞれ別の役割。'],
  ['firmware-tpm', 'blocked', '署名済み 1796262941 のルート vbmeta は location 0 / rollback index 1。TPM NV handle とは別の番号。対応する NV の Name・属性・権限と実機での進行条件は未確認。'],
  ['firmware-persist', 'blocked', '同一ディスクと persist UUID を照合するコードあり。原子的な永続書込みと、旧 EFI・Android・Recovery からの直接書込みを防ぐ製品バックエンドは未実装。'],
  ['firmware-link', 'blocked', 'PR #614 でホストの参照バックエンド拒否と bootconfig のテストを通過。製品用の完全リンクと、実バックエンド付きの署名済み EFI は未確認。'],
  ['firmware-hil', 'pending', '正規 EFI・TPM の登録と同一 NVMe の確認待ち。7735HS の冷間起動、拒否、復旧と電源断後の実測は未取得。'],
] as const;

export const releaseAttempts = [
  ...firmwareReadbacks.map(([stageId, status, outcome]) => ({
    releaseId: '7735hs-1796262941', attemptId: `${stageId}-qualification-readback`,
    stageId, status, outcome, scope: 'product', workload: 'release-qualification-readback',
    sourceId: 'awai-generic-efi-handoff', configurationId: '7735hs-product-efi',
    inputIdentity: stageId === 'firmware-tpm' ? signedOutput : 'cf763e3261bf5f5d7b96806129c5b71ea29cd725',
    recordedAt: '2026-12-03T06:37:48Z',
  })),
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
  ...signingReadbacks.map(([attemptId, stageId, workload, inputIdentity, recordedAt, outcome]) => ({
    ...fixture, attemptId, stageId, configurationId: 'vm-product-ram-virtiofs',
    workload, inputIdentity, recordedAt, outcome, scope: 'product',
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
  ...[
    ['prod-sign-completed', 'logged-window-duration', 3741000],
    ['prod-sign-pre-image', 'logged-window-duration', 3371000],
    ['prod-sign-images', 'run-duration', 194153],
    ['prod-sign-assemble', 'logged-window-duration', 175000],
  ].map(([attemptId, metric, value]) => ({
    measurementId: `${attemptId}-duration`, attemptId: String(attemptId), metric: String(metric),
    value: Number(value), unit: 'ms',
  })),
];
