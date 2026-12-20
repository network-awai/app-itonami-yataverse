export const releaseStages = [
  ['inputs', 'ソース・ビルド入力を固定', 'ota', 'リビジョン、マニフェスト、入力と再利用するキャッシュを確認'],
  ['build', 'ビルドホストの AOSP ビルド', 'ota', 'target-files と otatools の生成、再利用の有無とハッシュを確認'],
  ['transfer', '署名ホストへの成果物転送', 'ota', '送信側と受信側でバイト数とハッシュを照合'],
  ['keys', '製品署名前の鍵照合', 'ota', 'APK・APEX、OTA、AVB の役割と公開鍵を照合'],
  ['sign', 'APK・APEX・AVB の正式署名', 'ota', '対象の署名と AVB を再検証できる signed target-files を生成'],
  ['sign-apk', 'SignApk の APK 署名処理', 'ota', '署名証明書、入力と出力 APK、処理構成を照合'],
  ['verify', '署名済み成果物の独立検証', 'ota', '公開鍵、証明書、対象ビルド、内容とハッシュを検証'],
  ['firmware', '署名済み EFI と TPM の構成', 'ota', '製品 EFI、TPM、NVMe を同じ候補で受入'],
  ['firmware-trust', 'UEFI Secure Boot の信頼と EFI 署名', 'ota', '署名、公開証明書、Secure Boot と db/dbx を照合'],
  ['firmware-tpm', 'TPM 2.0 NV の登録とロールバック保護', 'ota', 'AVB rollback と TPM NV の属性・進行を検証'],
  ['firmware-persist', '同じ NVMe の保護された更新状態', 'ota', '同一 NVMe の識別と保護状態の永続化を確認'],
  ['gbl-checkout-preflight', 'GBL チェックアウト先の事前検査', 'ota', '固定 Git ツリーの大文字・小文字の衝突を検出し、大小文字を区別する作業先に展開して未変更を確認'],
  ['firmware-link', '製品 x64 EFI に保護バックエンドをリンク', 'ota', '固定 GBL と保護バックエンドを完全リンクして読戻し'],
  ['firmware-hil', '7735HS で署名済み EFI を実機検証', 'ota', '実機で正常、拒否、復旧、電源断の各経路を確認'],
  ['nvme', '7735HS NVMe への初回導入', 'ota', 'NVMe A/B の冷間起動、AVB と初期セットアップを実機確認'],
  ['ota-dev-sign', '開発用 OS 本体 OTA の署名', 'ota', '対象の開発機が信頼する開発用鍵で OTA とペイロードを署名し、AVB も照合'],
  ['ota-dev-test', '開発機で OS 本体 OTA を検証', 'ota', '同じ鍵系統の開発機に適用し、新ビルドと切替先スロットを読戻し'],
  ['ota-build', 'OS 単体 OTA の署名済みペイロード生成', 'ota', '新ビルド、切替先スロット、専用 OTA 署名を検証'],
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
  'firmware-link': ['gbl-checkout-preflight', 'firmware-tpm', 'firmware-persist'],
  'firmware-hil': ['verify', 'firmware-trust', 'firmware-link'],
  'ota-dev-sign': ['transfer'], 'ota-dev-test': ['ota-dev-sign'],
  'ota-build': ['verify'], 'ota-canary': ['nvme', 'ota-build'], 'ota-publish': ['ota-canary'],
  'app-build': ['inputs'], 'repo-sign': ['app-build'], 'app-stage': ['repo-sign'],
  'app-canary': ['app-stage', 'ota-canary'], 'app-publish': ['app-canary', 'ota-publish'],
};

export const releaseDependencies = Object.entries(prerequisites).flatMap(([stageId, parents]) =>
  parents.map(prerequisiteId => ({ dependencyId: `${stageId}-requires-${prerequisiteId}`, stageId, prerequisiteId })));

type SigningObservation = { releaseId: string; stageId: string; scope: string; status: string; recordedAt: string };

export const osOtaSigningStages = ['ota-dev-sign', 'ota-dev-test', 'ota-build', 'ota-publish'] as const;

// Development OTA signing does not wait for product signing; product stages accept product evidence only.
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
    runner: '署名ホスト Lima arm64 / Rosetta x86_64', storage: 'Extreme SSD を virtiofs で共有',
    custody: '製品鍵はゲストの noswap tmpfs、AVB は承認済みの鍵管理境界', qualification: 'reference' },
  { configurationId: 'vm-loop-ext4', label: '外付け SSD の loop-ext4',
    runner: '署名ホスト Lima arm64 / Rosetta x86_64', storage: '共有 SSD 上の loop-ext4',
    custody: '製品鍵はゲストの noswap tmpfs、AVB は承認済みの鍵管理境界', qualification: 'experimental' },
  { configurationId: 'vm-ram-signapk', label: 'SignApk の入出力のみゲスト RAM',
    runner: '署名ホスト Lima arm64 / Rosetta x86_64', storage: '短命 noswap tmpfs。バルク成果物は Extreme SSD',
    custody: '既存の製品鍵境界を維持。署名済み APK を検証後に SSD へ戻す', qualification: 'fixture-only' },
  { configurationId: 'vm-product-ram-virtiofs', label: '正式署名で鍵を RAM、イメージを共有 SSD に配置',
    runner: '署名ホスト Lima arm64 / Rosetta x86_64', storage: '鍵は noswap tmpfs、APK・APEX と全イメージは Extreme SSD',
    custody: 'AVB 署名は承認済みの鍵管理境界。独立署名照合にはゲストの AArch64 JVM を使用', qualification: 'reference' },
  { configurationId: 'vm-nbd', label: 'SSH 経由 NBD',
    runner: '署名ホスト Lima arm64', storage: 'Extreme SSD とゲストをローカル SSH 経由 NBD で接続',
    custody: '公開可能な書き込みフィクスチャのみ', qualification: 'fixture-only' },
  { configurationId: 'host-extreme', label: 'Extreme SSD ホスト直書き',
    runner: '署名ホスト macOS', storage: 'Extreme SSD を直接使用',
    custody: '公開可能な書き込みフィクスチャのみ', qualification: 'fixture-only' },
  { configurationId: 'signhost-internal-apfs', label: '署名ホスト内蔵の標準 APFS',
    runner: '署名ホスト macOS', storage: '大小文字を区別しない APFS のデータボリューム',
    custody: '固定 GBL ソースのチェックアウト先として照合', qualification: 'gbl-checkout-incompatible' },
  { configurationId: 'buildhost-build-nbd', label: 'ビルドホストの外付けビルド NBD',
    runner: 'ビルドホスト Linux', storage: '署名ホストの Extreme SSD 上のビルドボリュームを NBD で接続',
    custody: 'ソースとビルド出力。製品鍵は署名環境で管理', qualification: 'readback-failed' },
  { configurationId: 'buildhost-native-vendor-boot-fixture', label: 'ビルドホストのネイティブ x86_64 圧縮',
    runner: 'ビルドホスト Linux x86_64',
    storage: 'ビルドホストのローカル ext4、転送時間は圧縮に含めない',
    custody: 'CPIO と圧縮ツールのみ、製品鍵は既存の署名環境内', qualification: 'fixture-only' },
  { configurationId: 'buildhost-native-vendor-boot-relay', label: '署名ホストからビルドホストへ圧縮を往復',
    runner: '署名ホスト macOS arm64 / ビルドホスト Linux x86_64',
    storage: 'CPIO を zstd 圧縮して既存 SSH 経路で送り、戻した結果の SHA-256 を照合',
    custody: 'CPIO と圧縮データのみ、製品鍵は既存の署名環境内', qualification: 'fixture-only' },
  { configurationId: 'host-arm-vendor-boot-fixture', label: '署名ホストの ARM64 ネイティブ圧縮',
    runner: '署名ホスト macOS arm64 / AOSP ソースの lz4 v1.10.0',
    storage: '署名ホストのローカル。転送なし',
    custody: 'CPIO と圧縮ツールのみ、製品鍵は既存の署名環境内', qualification: 'fixture-only' },
  { configurationId: 'host-verified-vendor-boot-reuse', label: '一致する圧縮済み ramdisk を再利用',
    runner: '署名ホスト macOS arm64 / Awai の lz4 ランチャー',
    storage: 'ローカルの CPIO と圧縮済み ramdisk を別々のピンで照合',
    custody: 'CPIO と圧縮済みバイトのみ。製品署名は従来経路', qualification: 'fixture-only' },
  { configurationId: 'buildhost-isolated-nvme-updater', label: 'ビルドホストの隔離 NVMe の Updater',
    runner: 'ビルドホスト Linux / KVM / OVMF', storage: '隔離 VM 内の仮想 NVMe',
    custody: 'AOSP 試験鍵と隔離 VM 向けの EFI 信頼設定', qualification: 'fixture-only' },
  { configurationId: 'native-x86-signer', label: '鍵管理境界内のネイティブ x86_64 ランナー',
    runner: '要資格確認', storage: 'ホストのネイティブブロックデバイス',
    custody: '製品鍵を別ホストへ移す前に鍵管理方針と資格を検証', qualification: 'proposed' },
  { configurationId: 'mac-native-efi-signer', label: 'macOS arm64 のネイティブ EFI 署名',
    runner: '署名ホスト macOS arm64 / osslsigncode 2.16', storage: '公開 EFI だけを作業ディレクトリに保存',
    custody: '試験鍵はプロセスのメモリとパイプに限定。製品 db 鍵では未実施', qualification: 'fixture-only' },
  { configurationId: 'vm-linux-efi-signer', label: '署名用 Linux VM の EFI 署名',
    runner: '署名ホスト Lima arm64 / sbsign', storage: '署名の一時領域は swap 無し tmpfs',
    custody: 'db 鍵のみ一時読み出し。PK・KEK は読まない', qualification: 'product-recovery-verified' },
  { configurationId: 'buildhost-wired-payload', label: 'ビルドホストの有線 RPC のフル OTA ペイロード生成',
    runner: 'ビルドホスト Linux へ有線転送', storage: '鍵を含まないパーティションイメージに限定',
    custody: '製品署名は別途既存の鍵保管境界で実行', qualification: 'dispatch-unverified' },
  { configurationId: 'buildhost-native-keyless-ota', label: 'ビルドホストのネイティブの鍵なし OTA 準備・生成',
    runner: 'ビルドホスト Linux x86_64 / AOSP releasetools', storage: 'ビルドホストのローカル ext4',
    custody: '対象入力と出力のダイジェストを照合し、製品鍵は承認済み署名境界内で使用', qualification: 'tool-smoke-only' },
  { configurationId: 'buildhost-native-ota-readback', label: 'ビルドホストのネイティブ OTA 読戻し',
    runner: 'ビルドホスト Linux x86_64 / 固定 ota_extractor', storage: '有線転送した公開可能な ZIP と展開用の独立領域',
    custody: '署名済み成果物と公開指紋のみ。秘密鍵は不要', qualification: 'product-package-verified' },
];

export const releaseRouteDecisionSourceId = 'awai-7735hs-release-route-prune-decision';

export const nativeSigningCutoverSourceId = 'awai-7735hs-native-signing-cutover';
export const gblCheckoutSourceId = 'awai-gbl-checkout-case-collision';

export const releaseRouteDecisions = [
  { decisionId: 'exclude-direct-virtiofs', label: '直接 VirtioFS を Android 署名から除外',
    stageId: 'sign', configurationId: 'vm-virtiofs', disposition: 'excluded',
    scope: '新規 Android 製品署名',
    observation: '実製品 APEX の展開で失敗。同じ APEX は ext4 で成功し、58 件を展開できた',
    nextValidation: '比較証跡は保持。新規の署名用 scratch に使用しない' },
  { decisionId: 'exclude-nbd-signing-io', label: 'NBD を署名の大量入出力から除外',
    stageId: 'sign', configurationId: 'vm-nbd', disposition: 'excluded',
    scope: '新規の署名用 scratch・大量の同期書き込み',
    observation: '256 MiB の direct I/O と fdatasync に113.390秒。ホストの buffered I/O と単純な倍率比較はできない',
    nextValidation: '既存ビルド用 NBD と証跡は別管理。署名の一時領域にはローカルブロックストレージを使用' },
  { decisionId: 'retain-active-lima-ext4', label: '進行中の Lima 署名を保持し新規既定から外す',
    stageId: 'sign', configurationId: 'vm-loop-ext4', disposition: 'fallback-only',
    scope: 'Android 署名と読戻し',
    observation: '後続製品の署名開始から ZIP まで76分25秒、ZIP 後の独立検証32分35秒。共有 SSD 上の ext4 で I/O 待ちを観測',
    nextValidation: '進行中のバッチと成果物は保持。新規 Lima は自動選択せず、明示選択に限定',
    sourceId: nativeSigningCutoverSourceId },
  { decisionId: 'prefer-native-x86-android', label: 'ネイティブ x86_64 Linux を Android の次の候補にする',
    stageId: 'sign', configurationId: 'native-x86-signer', disposition: 'preferred-candidate',
    scope: '次回の Android target-files、署名、独立検証',
    observation: 'Linux 向けの固定 AOSP ツールを Apple Silicon 上で変換実行しており、入出力と実行条件を切り分ける必要がある',
    nextValidation: 'ローカルブロックストレージで同じ入力と出力の署名・内容を検証。鍵を使う前に保管境界を確認' },
  { decisionId: 'retain-linux-efi-fallback', label: 'Lima EFI 署名を復旧用に限定',
    stageId: 'firmware', configurationId: 'vm-linux-efi-signer', disposition: 'fallback-only',
    scope: 'EFI の Authenticode 署名のみ',
    observation: '製品 Recovery を署名し独立 Secure Boot VM でも起動した。Mac ネイティブ経路も試験で通過した',
    nextValidation: 'Mac で製品 EFI の資格を確認するまで、再現と復旧用に環境と証跡を保持' },
  { decisionId: 'prefer-native-mac-efi', label: '次回 EFI 署名は Mac ネイティブで実行',
    stageId: 'firmware', configurationId: 'mac-native-efi-signer', disposition: 'selected-for-qualification',
    scope: '次回 EFI Authenticode 署名（2026-12-04 の決定）',
    observation: '同一 Recovery UKI の試験署名は121ms、独立 sbverify と Secure Boot 下の起動を確認。別試行の試験鍵での署名・検証は368ms',
    nextValidation: '承認済み db 指紋、製品出力の独立検証、同一実機の Secure Boot 起動を照合',
    sourceId: nativeSigningCutoverSourceId },
  { decisionId: 'hold-wired-payload-until-dispatch', label: 'ビルドホストのペイロード生成の有効化を実効経路で判定',
    stageId: 'ota-build', configurationId: 'buildhost-wired-payload', disposition: 'qualification-required',
    scope: 'フル OTA の鍵を使わないペイロード生成',
    observation: '有線で到達できても、後続製品の実行で有線 RPC へ生成要求が届かず Lima で delta_generator が起動した',
    nextValidation: '実際のツール選択、ビルドホスト受信、同一入力のダイジェストと出力 receipt を照合してから採用' },
  { decisionId: 'select-buildhost-native-keyless-ota', label: '次回の鍵なし OTA 準備・生成はビルドホストを優先',
    stageId: 'ota-build', configurationId: 'buildhost-native-keyless-ota', disposition: 'selected-for-qualification',
    scope: '固定入力での鍵なし準備、ペイロード生成と読戻し（2026-12-04 の決定）',
    observation: 'ビルドホストの Linux x86_64 とローカル ext4 で、ota_from_target_files と delta_generator の起動を確認',
    nextValidation: '同一入力の実 dispatch と戻りデータを照合。製品 APK/APEX/AVB と OTA の署名は承認済みネイティブ環境で別途受入',
    sourceId: nativeSigningCutoverSourceId },
].map(decision => ({ ...decision, sourceId: decision.sourceId ?? releaseRouteDecisionSourceId }));

export const vmOtaBootBSource = 'awai-shipment-vm-ota-boot-b-readback';
export const physicalFactorySignTimingSource = 'awai-shipment-physical-factory-sign-timing';
export const physicalFactorySignedSourceId = 'awai-shipment-physical-factory-signed';
export const macNativeEfiFixtureSourceId = 'awai-shipment-mac-native-efi-fixture';
export const productionFullOtaSourceId = 'awai-shipment-production-full-ota-1796339154';
export const productionOtaParitySourceId = 'awai-shipment-production-ota-parity-1796339154';
const vmOtaCanary = 'vm-ota-1796324702-canary';
const vmOtaDigest = 'dba68901abbdffb4c65b09c9646401e870c8fb2df7d3c05e4742d57bb000409b';
const physicalFactoryImages = 'prod-sign-1796339153-images';
const physicalFactorySign = 'prod-sign-1796339153';
const physicalFactoryVerify = 'prod-verify-1796339153';
const physicalFactoryPreparedSha = '21e780e0bdcec024d177d90da9dfd2708fdf70169193a25a0d655e24e149c93b';
const physicalFactorySignedSha = 'dab029123d23eef0675e9d978f3caa03fed01006a5d213f10b97d4a2597e54cd';
const macNativeEfiFixture = 'recovery-mac-native-efi-fixture';
const macNativeEfiWrapperFixture = 'recovery-mac-native-efi-wrapper-fixture';
const productionFullOta = 'prod-full-ota-1796339154';
const productionOtaParity = 'prod-full-ota-parity-1796339154';
const productionOtaTargetSha = 'a414f1a4a527b3b4c2fc1dcb1cbf56e55060ce34c4dbe9981395376089fe9b51';
const productionFullOtaSha = '4f21c9c7abdfc2a3687bc7c9ce4e0017eef2cef202cd1ba383ed6d326e5d7145';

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

export const releaseAttempts = [
  { ...fixture, attemptId: 'gbl-checkout-case-collision', stageId: 'gbl-checkout-preflight',
    sourceId: gblCheckoutSourceId, configurationId: 'signhost-internal-apfs', status: 'failed',
    recordedAt: '2026-12-03T06:47:03Z', workload: 'pinned-gbl-tree-path-compatibility',
    inputIdentity: 'f0b55183f5bff06ebe0d7b6877ef35c4d35c91a5',
    outcome: '固定 Git ツリーの gbl/libabr/BUILD ファイルと gbl/libabr/build/ ディレクトリが、署名ホスト内蔵の APFS で衝突し、BUILD の削除差分が出た' },
  { attemptId: macNativeEfiWrapperFixture, releaseId: '7735hs-recovery-efi-qa', stageId: 'firmware',
    sourceId: nativeSigningCutoverSourceId, configurationId: 'mac-native-efi-signer', status: 'succeeded',
    scope: 'fixture', recordedAt: '2026-12-04T08:46:34Z', workload: 'recovery-efi-wrapper-sign-and-verify',
    inputIdentity: 'sha256:f6f63bd3f48ae7b8db5c005cdb0f9df43b482c8a42eb247cc5a93660c1fb752c',
    outcome: '入力ハッシュ、証明書の指紋、署名を検証。ハッシュと指紋の不一致、既存出力の上書きを拒否。この時点で製品鍵と実機 Secure Boot は未検証' },
  { attemptId: productionFullOta, releaseId: '7735hs-1796339154', stageId: 'ota-build',
    sourceId: productionFullOtaSourceId, configurationId: 'vm-loop-ext4', status: 'succeeded',
    scope: 'product', recordedAt: '2026-12-04T02:46:08Z', workload: 'android-signed-full-ota',
    inputIdentity: 'sha256:' + productionOtaTargetSha,
    outcome: 'フル A/B OTA を生成し、ZIP 全体と payload の署名およびストリーミング範囲を検証。初回候補 1796339153 からの実機更新は未確認' },
  { attemptId: productionOtaParity, releaseId: '7735hs-1796339154', stageId: 'verify',
    sourceId: productionOtaParitySourceId, configurationId: 'buildhost-native-ota-readback', status: 'succeeded',
    scope: 'product', recordedAt: '2026-12-04T02:48:28Z', workload: 'full-ota-extracted-partition-readback',
    inputIdentity: 'sha256:' + productionFullOtaSha,
    outcome: 'フル OTA の7パーティションを展開し、署名済み target-files と全てバイト数・SHA-256 一致。出荷機への適用は未確認' },
  { attemptId: macNativeEfiFixture, releaseId: '7735hs-recovery-efi-qa', stageId: 'firmware',
    sourceId: macNativeEfiFixtureSourceId, configurationId: 'mac-native-efi-signer', status: 'succeeded',
    scope: 'fixture', recordedAt: '2026-12-04T02:07:46Z', workload: 'recovery-uki-authenticode-signing',
    inputIdentity: 'sha256:e9135012f0e87e639cff08ea0a0d20b67266bc004f3529d65aaa664be23e3767',
    outcome: 'Mac arm64 で試験署名。独立 sbverify、別証明書の拒否、Secure Boot 有効の隔離 VM で診断起動を確認。製品署名・実機受入とは別' },
  { attemptId: physicalFactorySign, releaseId: '7735hs-1796339153', stageId: 'sign',
    sourceId: physicalFactorySignedSourceId, configurationId: 'vm-loop-ext4', status: 'succeeded',
    scope: 'product', recordedAt: '2026-12-04T00:16:30Z', workload: 'full-target-files',
    inputIdentity: 'sha256:' + physicalFactoryPreparedSha,
    outcome: '初回 NVMe 版 signed target-files を生成。計測は最初のタイムスタンプ付き署名ログからアーカイブ mtime まで' },
  { attemptId: physicalFactoryVerify, releaseId: '7735hs-1796339153', stageId: 'verify',
    sourceId: physicalFactorySignedSourceId, configurationId: 'vm-loop-ext4', status: 'succeeded',
    scope: 'product', recordedAt: '2026-12-04T00:21:38Z', workload: 'android-signers-and-ab-readback',
    inputIdentity: 'sha256:' + physicalFactorySignedSha,
    outcome: 'APK 137、APEX 内 APK 29、APEX 58、PRESIGNED APEX 1 の保持と OTA 証明書を照合。A/B の NVMe 実機起動は受入前' },
  { attemptId: physicalFactoryImages, releaseId: '7735hs-1796339153', stageId: 'sign',
    sourceId: physicalFactorySignTimingSource, configurationId: 'vm-loop-ext4', status: 'succeeded',
    scope: 'product', recordedAt: '2026-12-03T23:52:24Z', workload: 'releasetools-image-generation',
    inputIdentity: 'sha256:' + physicalFactoryPreparedSha,
    outcome: '初回 NVMe 版のイメージ生成が完了。署名開始ログからイメージ生成開始までと、生成全体に含まれる system EROFS の観測窓も記録。アーカイブ組み立てと独立検証は計測外' },
  { attemptId: vmOtaCanary, releaseId: '7735hs-qa-1796324702', stageId: 'ota-canary',
    sourceId: vmOtaBootBSource, configurationId: 'buildhost-isolated-nvme-updater', status: 'succeeded',
    scope: 'fixture', recordedAt: '2026-12-03T19:39:12Z', workload: 'local-signed-full-ota-and-reboot',
    inputIdentity: 'sha256:' + vmOtaDigest,
    outcome: '隔離 VM の Updater で A から B へ適用。B で AVB green、SELinux Enforcing、検証ファイルの SHA-256 一致を確認。計測はローカル ZIP の取り込み後に開始' },
  ...samples.map(([attemptId, stageId, configurationId, workload, , outcome]) => ({
    ...fixture, attemptId, stageId, configurationId, workload, inputIdentity: workload, outcome,
  })),
  {
    ...fixture, attemptId: 'transfer-readback-01', stageId: 'transfer', configurationId: 'host-extreme',
    workload: 'received-target-files-sha256', scope: 'product', recordedAt: '2026-12-03T04:22:30.888Z',
    inputIdentity: 'sha256:1574835d8c4f883d9c0144143582c8affa3c5e54bac6878b3f173521d82dbb56',
    outcome: '署名ホストで転送済み入力の SHA-256 を照合。転送処理そのものの時間は未計測。',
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
  { measurementId: `${macNativeEfiWrapperFixture}-sign-and-verify-wall`, attemptId: macNativeEfiWrapperFixture,
    metric: 'sign-and-verify-duration', value: 368, unit: 'ms' },
  { measurementId: `${productionFullOta}-generation-and-verification`, attemptId: productionFullOta,
    metric: 'generator-to-signed-receipt', value: 2106000, unit: 'ms' },
  { measurementId: `${productionOtaParity}-verification-readback`, attemptId: productionOtaParity,
    metric: 'signed-receipt-to-independent-readback', value: 140000, unit: 'ms' },
  { measurementId: `${macNativeEfiFixture}-sign-wall`, attemptId: macNativeEfiFixture, metric: 'run-duration', value: 121, unit: 'ms' },
  ...([
    [physicalFactorySign, 'signing-logged-window', 3014000],
    [physicalFactorySign, 'archive-assembly-logged-window', 1446000],
    [physicalFactoryVerify, 'artifact-to-verified-receipt', 308000],
  ] as const).map(([attemptId, metric, value]) => ({
    measurementId: `${attemptId}-${metric}`, attemptId, metric, value, unit: 'ms',
  })),
  ...([
    ['pre-image', 'pre-image-logged-window', 796000],
    ['images', 'image-generation-duration', 771976],
    ['system-erofs', 'system-erofs-logged-window', 320000],
  ] as const).map(([suffix, metric, value]) => ({
    measurementId: `${physicalFactoryImages}-${suffix}`, attemptId: physicalFactoryImages, metric, value, unit: 'ms',
  })),
  ...[
    ['apply-ui-observed', 'apply-ui-elapsed', 71700],
    ['apply-update-engine', 'update-engine-install-duration', 64156],
    ['reboot-and-readback', 'reboot-readback-elapsed', 27000],
  ].map(([suffix, metric, value]) => ({
    measurementId: `${vmOtaCanary}-${suffix}`, attemptId: vmOtaCanary, metric: String(metric),
    value: Number(value), unit: 'ms',
  })),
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
