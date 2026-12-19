// Candidate plans and observations are published independently of release acceptance.
const planSource = 'awai-release-optimization-plan';
const phaseSource = 'awai-release-signing-phase-observation';
const compressionReuseSource = 'awai-release-verified-compression-reuse';
const compressionFollowupSource = 'awai-release-native-compression-roundtrip';
const compressionSource = 'awai-release-native-x86-compression';
const storageSource = 'awai-release-storage-incident';

export const releaseOptimizationSources = [
  { sourceId: planSource, label: '出荷高速化の実験・採用計画', url: 'https://linear.app/kotobalabs/issue/AWAI-4260' },
  { sourceId: phaseSource, label: '正式署名の工程別観測', url: 'https://linear.app/kotobalabs/issue/AWAI-3064#comment-8c66fac3-ee1e-40c6-8f5a-2a4baf77b16a' },
  { sourceId: compressionReuseSource, label: '圧縮済み ramdisk の検証付き再利用', url: 'https://github.com/network-awai/awai-os/pull/641' },
  { sourceId: compressionFollowupSource, label: '圧縮の往復と ARM ネイティブの実測', url: 'https://linear.app/kotobalabs/issue/AWAI-4260#comment-cd91b831-78e1-4979-b21c-343d3a1f95f6' },
  { sourceId: compressionSource, label: '同一 vendor_boot 圧縮のホスト実測', url: 'https://linear.app/kotobalabs/issue/AWAI-4260#comment-e34a1e86-9af1-4ae4-b906-aa585df20fb8' },
  { sourceId: storageSource, label: 'ビルドホストの外付け NBD の読み取り障害', url: 'https://linear.app/kotobalabs/issue/AWAI-3064#comment-3dd32dc7-e11c-4658-96c0-e883666eb605' },
];

const signedIdentity = '候補 ID、入力 SHA-256、署名鍵の公開指紋、パッケージ内容と署名を固定・独立照合。再現可能な試験入力では出力 SHA-256 も一致すること。';
const deviceIdentity = '同じ NVMe 上の 7735HS、実起動と A/B スロット、AVB/UEFI/TPM、更新とロールバック、利用者データ保持の実機証跡を候補 SHA-256 に紐づける。';

type Metric = 'stage-wall-duration' | 'verified-read-duration' | 'build-wall-duration' | 'release-lead-time';
type Proposal = {
  planId: string; label: string; stageId: string; wave: number;
  hypothesis: string; comparison: string; metric: Metric; acceptance: string;
  releaseGate: string; fallback: string; prerequisites: string[]; observations: string[];
};

const nativeCompressionRuns = [16070, 16100, 16050].map((durationMs, index) => ({
  attemptId: `vendor-boot-lz4-buildhost-${index + 1}`, durationMs,
}));
const compressionRoundtrips = [
  [75499, 877, 11808, 509, 16841, 45408, 45],
  [46069, 2488, 13882, 615, 17123, 11917, 32],
  [88458, 1237, 33070, 660, 17274, 36186, 22],
].map((durationsMs, index) => ({ attemptId: `vendor-boot-lz4-roundtrip-${index + 1}`, durationsMs }));
const roundtripMetrics = [
  'run-duration', 'prepare-input-duration', 'upload-duration', 'verify-input-duration',
  'remote-compress-duration', 'download-duration', 'verify-output-duration',
];
const compressionReuseRuns = [520, 320, 350].map((durationMs, index) => ({
  attemptId: `vendor-boot-lz4-reuse-${index + 1}`, durationMs,
}));
const armCompressionId = 'vendor-boot-lz4-signhost-arm';
const translatedCompressionId = 'vendor-boot-lz4-lima-product-window';
const vendorRamdiskInput = 'sha256:3cc5d9665cda7bd332a45c1bf4352de56b7949b0f6ecb1f1e9a76716b1d529a7';
const vendorRamdiskOutput = 'sha256:40575dd05396b280e7786807b42361a99c98e4d191a6638c8fc65ad24e0baa92';
const vendorCompressionAttempt = {
  releaseId: '7735hs-1796285576', stageId: 'sign', workload: 'vendor-boot-lz4',
  sourceId: compressionSource, inputIdentity: vendorRamdiskInput, recordedAt: '2026-12-03T09:30:29Z',
};

const proposals: Proposal[] = [
  {
    planId: 'signing-baseline', label: '署名工程の計測境界を固定', stageId: 'sign', wave: 1,
    hypothesis: '入力照合・鍵取得・APEX 展開・再構築・内外署名・独立検証を区間化すると律速の移動を識別できる。',
    comparison: '同一入力・同一ホスト・同一鍵境界で、計測なしと計測ありの非公開対照を交互に実行。区間 elapsed、待ち、完了状態、入出力バイト、ノードとツール版を記録。',
    metric: 'stage-wall-duration',
    acceptance: '計測ありで全区間の開始・終了または中断が紐付き、中央値の計測オーバーヘッドは5%以下。',
    releaseGate: signedIdentity,
    fallback: '測定漏れや時間差が大きい場合は比較を未確定とし、既存ログに戻して再計測。',
    prerequisites: [], observations: ['signing-preparation-observed', 'apex-extraction-observed', 'apex-rebuild-observed', 'signing-sample-window'],
  },
  {
    planId: 'build-volume-readback', label: '外付け NBD の読み取りと再接続を検証', stageId: 'build', wave: 1,
    hypothesis: 'ボリュームの接続状態だけでなく既知バイトの読み戻しを先に確認すると、ビルド途中の EIO による再試行を避けられる。',
    comparison: '故障時に同一チェックアウトを上書きせず、復旧した経路と認定済みの独立作業ボリュームで固定ファイル群のハッシュを再接続後も照合し、転送時間と EIO を記録。',
    metric: 'verified-read-duration',
    acceptance: '各経路3回の読戻しと再接続試験でハッシュ一致、EIO 0件、同じソースとキャッシュの出所を証明。',
    releaseGate: '既存データと唯一の出力を保持。読み戻し、空き容量、出力先とマウントを確認した経路だけをビルドに使う。',
    fallback: 'EIO、誤接続、ハッシュ差なら対象ボリュームへの書き込みを止め、別途承認済みで検証済みの独立ボリュームに限定する。',
    prerequisites: [], observations: ['buildhost-nbd-read-error'],
  },
  {
    planId: 'uefi-tpm-lane', label: 'UEFI・TPM の信頼検証を別レーンで準備', stageId: 'firmware', wave: 1,
    hypothesis: 'UEFI 鍵の照合、TPM 保護ストレージと証跡の準備を候補の署名待ちと並行することで、実機受入の待ち時間を短縮できる。',
    comparison: '直列に準備した対照と並行に準備した候補を、証跡チェックリストを揃えたリハーサルで比較。承認待ちは作業時間と別に記録。',
    metric: 'release-lead-time',
    acceptance: '承認を省略せず、同じ検証手順の中央値で実機受入前の待ち時間が短縮。',
    releaseGate: deviceIdentity,
    fallback: '信頼鍵、ロールバック保護または起動証跡が欠けたら出荷を保留し、従来の受入順序に戻す。',
    prerequisites: [], observations: [],
  },
  {
    planId: 'ram-signapk', label: 'SignApk の一時入出力を RAM に移す', stageId: 'sign-apk', wave: 2,
    hypothesis: '制限付き noswap tmpfs 上の一時入出力で、小刻みな共有 SSD I/O を減らせる。',
    comparison: 'virtiofs と RAM を同一 APK・試験鍵・JDK・ツール版で交互に比較。229950 bytes の既知サンプルを再現し、異なるサイズと並行数でも計測。',
    metric: 'stage-wall-duration',
    acceptance: '3対以上で中央値20%以上短縮、試験出力のダイジェスト一致、容量超過や失敗の増加がないこと。',
    releaseGate: signedIdentity + ' 正式候補で鍵管理境界と AVB の既存承認経路を維持。',
    fallback: '容量制限、スワップ設定、出力差または署名不一致で処理中断。一時領域を破棄し、承認済みの従来経路を使う。',
    prerequisites: ['signing-baseline'], observations: ['signapk-virtiofs', 'signapk-ram', 'signing-sample-window'],
  },
  {
    planId: 'apex-scratch-layout', label: 'APEX 展開・再構築の一時領域を個別比較', stageId: 'sign', wave: 2,
    hypothesis: 'debugfs の多数の小さいファイルアクセスと apexer の再構築では最適な一時領域が異なる。',
    comparison: '同一 APEX 断片・payload・ツール版で、共有 SSD と容量制限付きローカル領域を比較。deapexer と apexer を別区間にし、署名用 APK の退避と再構築を分ける。',
    metric: 'stage-wall-duration',
    acceptance: '同一 APEX の各区間を3対以上比較し、中央値20%以上の短縮と manifest・payload・署名検証の一致を確認。',
    releaseGate: signedIdentity + ' APEX 内 APK の署名と AVB payload を再検証。',
    fallback: '容量不足、不可解な内容差、データ読み取りエラー、または鍵持ち出しの必要が生じたら承認済みの一時領域に戻す。',
    prerequisites: ['signing-baseline'], observations: ['apex-extraction-observed', 'apex-rebuild-observed'],
  },
  {
    planId: 'native-x86-vendor-boot', label: 'vendor_boot のネイティブ圧縮と転送を比較', stageId: 'sign', wave: 2,
    hypothesis: 'x86_64 の既存 lz4 をネイティブ実行すると、ARM ゲスト内で Rosetta を通す経路より圧縮時間を短縮できる。',
    comparison: 'x86_64 では同じ lz4 バイナリ、ARM では AOSP の固定ソースからビルドした lz4 を使い、CPIO と引数を固定。圧縮、入力転送、出力読戻しを別区間で比較し、製品ログの区間を区別する。',
    metric: 'stage-wall-duration',
    acceptance: '各ホスト3回以上で圧縮バイトと展開後 CPIO の SHA-256 が一致し、転送・読戻し込みの中央値が短縮。',
    releaseGate: signedIdentity + ' 圧縮工程にも製品鍵を渡さず、署名・AVB は既存の鍵管理境界内で行う。',
    fallback: '転送込みで改善しない場合、出力差が出る場合、または鍵管理境界を変更する必要がある場合は、既存の製品署名経路を維持。',
    prerequisites: ['signing-baseline'], observations: [translatedCompressionId, ...nativeCompressionRuns.map(run => run.attemptId),
      ...compressionRoundtrips.map(run => run.attemptId), armCompressionId,
      ...compressionReuseRuns.map(run => run.attemptId)],
  },
  {
    planId: 'native-x86-aosp-build', label: 'AOSP のビルドホストとストレージを比較', stageId: 'build', wave: 2,
    hypothesis: 'ビルドホストは Linux x86_64 ホスト。7735HS 向け x86_64 ターゲットの AOSP ホストツールはビルドホストでネイティブ実行できる。署名ホストの ARM64 ゲストで x86_64 ホストツールを変換実行する場合に比べ、変換と共有ストレージの負荷を避けられる可能性がある。',
    comparison: '同じ 7735HS ターゲット、manifest、ツール版、並列度、出力・キャッシュ条件でクリーンと増分をそれぞれ計測。まず同一ビルドホストでローカル NVMe と署名ホストの有線 SSD を比較。次に同等のストレージ条件で、利用可能なら ARM64 ホストのネイティブ／変換実行を比較し、ツール非対応も記録する。Soong、Ninja、イメージ生成、転送、CPU 実行時間、I/O 待ち、キャッシュヒットを記録する。',
    metric: 'build-wall-duration',
    acceptance: '各経路3回以上でクリーンと増分の中央値を個別比較し、対象 ABI、パーティション構成と成果物を照合する。チェックアウト・転送込みの総所要時間で採否を判断する。vendor_boot の圧縮実測から全体短縮率を推定しない。',
    releaseGate: signedIdentity + ' ビルドホストの変更は未署名工程で検証し、正式署名は承認済みの鍵管理境界で行う。',
    fallback: 'ストレージ条件を揃えられない場合は経路全体の比較として報告し、CPU の効果は未確定とする。現行のビルドホストのネイティブビルドと既存出力を利用する。',
    prerequisites: ['build-volume-readback'], observations: ['buildhost-nbd-read-error', 'transfer-readback-01'],
  },
  {
    planId: 'incremental-next-build', label: '次版の増分ビルドと再利用を検証', stageId: 'build', wave: 2,
    hypothesis: 'ツールチェーン、製品ターゲット、依存を固定した入力キャッシュで次版のビルド時間を短縮できる。',
    comparison: '同じ確定済みリビジョン・変種・ツール・APK ロックでクリーンと増分を比較。キャッシュヒット、CPU、壁時計時間、成果物と OTA の出所を検証。',
    metric: 'build-wall-duration',
    acceptance: '3対以上で中央値20%以上短縮し、変更対象、ビルド ID、メタデータ、A/B パーティション構成、署名が独立検証を通る。',
    releaseGate: signedIdentity + ' 同じ次版リビジョンの出力だけを受入候補にする。',
    fallback: '入力証跡欠落、ビルド出力の混在、または差分で期待しないパーティションが変わった場合は隔離クリーンビルド。',
    prerequisites: ['build-volume-readback'], observations: ['buildhost-nbd-read-error', 'transfer-readback-01'],
  },
  {
    planId: 'verification-publication-overlap', label: '独立検証・非公開配信準備を並行化', stageId: 'ota-publish', wave: 2,
    hypothesis: '独立検証の準備、候補の非公開ステージング、F-Droid メタデータと読戻し手順の準備を重ねると公開前の待ち時間が短くなる。',
    comparison: '同じ署名候補・チェックリストに対して直列の対照と提案順序をリハーサル比較し、検証完了と配信承認までの経過を計測。',
    metric: 'release-lead-time',
    acceptance: '3対以上で公開前リードタイムの中央値が短縮し、署名独立検証・実機受入・公開後の HTTPS 読戻しをすべて通過。',
    releaseGate: signedIdentity + ' ' + deviceIdentity + ' 独立検証済みの候補と公開 OTA および6本の APK、署名付き index のダイジェストを一致させる。',
    fallback: '実機・公開読戻し失敗や領域間の不一致時は告知と配信切替を停止。直列の再検証を行う。',
    prerequisites: ['signing-baseline'], observations: [],
  },
];

export const releaseOptimizationPlans = proposals.map(({ prerequisites: _prerequisites, observations: _observations, ...plan }) =>
  ({ ...plan, minimumRunsPerArm: 3, sourceId: planSource, status: 'proposed', unit: 'ms' }));

export const releaseOptimizationDependencies = proposals.flatMap(({ planId, prerequisites }) =>
  prerequisites.map(prerequisiteId => ({ dependencyId: `${planId}-after-${prerequisiteId}`, planId, prerequisiteId })));

export const releaseOptimizationEvidence = proposals.flatMap(({ planId, observations }) =>
  observations.map(attemptId => ({ evidenceId: `${planId}-evidence-${attemptId}`, planId, attemptId })));

const observations = [
  ['signing-preparation-observed', 'keys', 'signing-preparation', 'completed-phase',
    '入力・JDK の照合、署名入力の取得・搬送が重なる区間。区間内の作業時間は別途計測する。',
    [['phase-wall-duration', 125000, 'ms']]],
  ['apex-extraction-observed', 'sign', 'apex-single-extraction', 'observed-lower-bound',
    '正式署名中の deapexer 1プロセス。全 APEX の展開所要時間ではない。',
    [['elapsed-lower-bound', 369000, 'ms']]],
  ['apex-rebuild-observed', 'sign', 'apex-single-rebuild', 'observed-lower-bound',
    '正式署名中の apexer 1プロセス。全 APEX の再構築所要時間ではない。',
    [['elapsed-lower-bound', 75000, 'ms']]],
  ['signing-sample-window', 'sign', 'signer-child-observations', 'sampled',
    '13:48:02–13:49:21 JST の子プロセス観測。点数は全工程の時間比率に外挿しない。',
    [['window-total-samples', 75, 'samples'], ['java-samples', 33, 'samples'],
     ['deapexer-samples', 20, 'samples'], ['other-samples', 22, 'samples']]],
] as const;

const compressionFollowup = {
  ...vendorCompressionAttempt, sourceId: compressionFollowupSource, scope: 'fixture',
  status: 'succeeded', recordedAt: '2026-12-03T09:36:06Z',
};

export const releaseOptimizationAttempts = [
  ...compressionReuseRuns.map(({ attemptId }) => ({
    ...vendorCompressionAttempt, attemptId, workload: 'vendor-boot-lz4-verified-reuse',
    configurationId: 'host-verified-vendor-boot-reuse', sourceId: compressionReuseSource,
    scope: 'fixture', status: 'succeeded', recordedAt: '2026-12-03T09:38:00Z',
    outcome: `現在の入力 CPIO と保存済みの圧縮バイトをそれぞれ SHA-256 で照合し、再利用。出力 ${vendorRamdiskOutput}。事前準備・製品署名は計測外。`,
  })),
  ...compressionRoundtrips.map(({ attemptId }) => ({
    ...compressionFollowup, attemptId, workload: 'vendor-boot-lz4-roundtrip',
    configurationId: 'buildhost-native-vendor-boot-relay',
    outcome: `署名ホストで zstd 圧縮した20,387,842バイトをビルドホストへ送信し、入力確認後に lz4 で圧縮。25,860,461バイトを戻して ${vendorRamdiskOutput} と照合。`,
  })),
  {
    ...compressionFollowup, attemptId: armCompressionId, configurationId: 'host-arm-vendor-boot-fixture',
    outcome: `AOSP external/lz4 734e07032602e9a72fcc9701028b0aee45147fcd を ARM64 用にビルドし、出力 ${vendorRamdiskOutput} を照合した単発試験。製品署名ジョブは未変更。`,
  },
  {
    ...vendorCompressionAttempt, attemptId: translatedCompressionId,
    configurationId: 'vm-product-ram-virtiofs', scope: 'product', status: 'completed-phase',
    outcome: `18:16:51–18:28:50 JST の lz4 起動から mkbootimg 起動まで。ストリームと共有ストレージを含む単発のログ区間。製品 ramdisk ${vendorRamdiskOutput}。`,
  },
  ...nativeCompressionRuns.map(({ attemptId }) => ({
    ...vendorCompressionAttempt, attemptId, configurationId: 'buildhost-native-vendor-boot-fixture',
    scope: 'fixture', status: 'succeeded',
    outcome: `ビルドホストの Linux x86_64 で同じ lz4 をローカル実行。転送、署名を含めず、出力 ${vendorRamdiskOutput} は製品から抽出した ramdisk と一致。`,
  })),
  ...observations.map(([attemptId, stageId, workload, status, outcome]) => ({
    attemptId, stageId, workload, status, outcome, releaseId: '7735hs-1796262941',
    configurationId: 'vm-ram-signapk', sourceId: phaseSource, scope: 'product',
    inputIdentity: 'sha256:1574835d8c4f883d9c0144143582c8affa3c5e54bac6878b3f173521d82dbb56',
    recordedAt: '2026-12-03T04:49:21Z',
  })),
  {
    attemptId: 'buildhost-nbd-read-error', stageId: 'build', workload: 'existing-build-volume-readback',
    status: 'failed', outcome: 'ビルドホストで外付け NBD 経由のビルドログ読戻しが EIO。読み取り専用の復旧診断で既存マウント、ソース、出力を変更していない。',
    releaseId: '7735hs-1796262941', configurationId: 'buildhost-build-nbd', sourceId: storageSource,
    scope: 'product', inputIdentity: 'buildhost-existing-build-volume', recordedAt: '2026-12-03T04:46:00Z',
  },
];

export const releaseOptimizationMeasurements = [
  ...observations.flatMap(([attemptId, , , , , metrics]) =>
    metrics.map(([metric, value, unit]) => ({ measurementId: `${attemptId}-${metric}`, attemptId, metric, value, unit }))),
  { measurementId: `${translatedCompressionId}-logged-window-duration`, attemptId: translatedCompressionId,
    metric: 'logged-window-duration', value: 719000, unit: 'ms' },
  ...compressionReuseRuns.map(({ attemptId, durationMs }) => ({
    measurementId: `${attemptId}-run-duration`, attemptId, metric: 'run-duration', value: durationMs, unit: 'ms',
  })),
  ...compressionRoundtrips.flatMap(({ attemptId, durationsMs }) =>
    durationsMs.map((value, index) => ({
      measurementId: `${attemptId}-${roundtripMetrics[index]}`, attemptId,
      metric: roundtripMetrics[index], value, unit: 'ms',
    }))),
  { measurementId: `${armCompressionId}-run-duration`, attemptId: armCompressionId,
    metric: 'run-duration', value: 19700, unit: 'ms' },
  ...nativeCompressionRuns.map(({ attemptId, durationMs }) => ({
    measurementId: `${attemptId}-run-duration`, attemptId, metric: 'run-duration', value: durationMs, unit: 'ms',
  })),
];
