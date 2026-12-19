import { scheduleRows, type Step } from './post-efi-ota-plan.mts';

export const productEfiSourceId = 'awai-7735hs-product-efi-plan';
const lab = 'ビルドホスト · GBL・隔離試験';
const signing = '署名ホスト · 署名・イメージ';
const device = 'Comet · 出荷機';

const steps: Step[] = [
  { key: 'efi-profile', stageId: 'firmware', label: '製品リンクプロファイルを確定', lane: lab, min: 60, max: 120, after: [],
    evidence: '同一 GPT 媒体の状態、耐久書込み、TPM の対象インデックス、AVB 公開鍵と初回シードを固定。承認済みの製品プロファイルは未確認。' },
  { key: 'efi-trust-preflight', stageId: 'firmware', label: 'UEFI 鍵と回復メディアの事前照合', lane: signing, min: 15, max: 25, after: [],
    evidence: 'PK・KEK・db の公開証明書、署名済み Recovery、元の UEFI 設定の記録手順を照合。既存の dbx を保持。' },
  { key: 'efi-archive-preflight', stageId: 'verify', label: '署名済み Android と状態シードを照合', lane: signing, min: 10, max: 15, after: [],
    evidence: '初回1796339153と更新先1796339154が #650 の protected-v3 製品検査に合格。両 vbmeta の AVB 鍵は #614 のピンと一致し、rollback 5 / location 0。初回 A・B 無効・snapshot idle のシードを別途照合。' },
  { key: 'efi-link', stageId: 'firmware', label: 'GBL 完全リンクと隔離試験', lane: lab, min: 20, max: 35, after: ['efi-profile'],
    evidence: '同一 NVMe での起動と拒否条件を検査し、AMD64 PE と製品バックエンドのハッシュを固定。' },
  { key: 'efi-sign', stageId: 'firmware', label: '製品 db 署名と独立検証', lane: signing, min: 10, max: 20, after: ['efi-link', 'efi-trust-preflight'],
    evidence: '承認済み署名経路で署名し、証明書と署名済み PE の SHA-256 を読み戻す。macOS ネイティブは試験鍵の実績まで。' },
  { key: 'efi-assemble', stageId: 'nvme', label: '署名済み初回 NVMe イメージを組み立て', lane: signing, min: 20, max: 35, after: ['efi-sign', 'efi-archive-preflight'],
    evidence: 'v3 で A/B、保護状態シード、同じ EFI と署名付き回復経路を組み立て、GPT と ESP 内容を読み戻す。' },
  { key: 'efi-enroll', stageId: 'firmware', label: '実機 UEFI 信頼と TPM NV の構成', lane: device, min: 35, max: 60, after: ['efi-sign'],
    evidence: 'aiueos-6600hs で PK・KEK・db の指紋、Secure Boot enforcement、同じ EFI の PCR4/7、TPM public area と復旧可能性を確認。' },
  { key: 'efi-cold-boot', stageId: 'nvme', label: '書き込み・NVMe 冷間起動・Android 読戻し', lane: device, min: 25, max: 45, after: ['efi-assemble', 'efi-enroll'],
    evidence: '1796339153、内蔵 NVMe、A スロット、AVB green、TPM rollback floor、Radeon と Home を読戻し、外部メディアなしで冷間起動。OTA 検証の T0 を記録。' },
];

const plans = [
  { scenarioId: '7735hs-product-efi-parallel', label: '製品 EFI の資格確認と導入を分業', status: 'selected',
    staffing: 'ビルドホストが製品リンク、署名ホストが署名と組み立て、Comet 単独担当が実機操作。',
    ordered: steps },
  { scenarioId: '7735hs-product-efi-serial', label: '製品 EFI と実機を単独担当で順次処理', status: 'comparison',
    staffing: 'ビルドホスト、署名ホスト、Comet の作業を順に実施。',
    ordered: steps.map((step, index) => index === 0 ? step : { ...step, after: [steps[index - 1].key] }) },
];

export const productEfiScenarios = plans.map(({ ordered, ...plan }) => {
  const { tasks, ...timing } = scheduleRows(ordered, 'efi-cold-boot');
  return { ...plan, ...timing, sourceId: productEfiSourceId, targetMaxMinutes: 280,
    assumption: '保護プロファイルに必要な既存実装を再利用。全面設計、追加承認の待機、実機 UEFI 画面の未確認手続きにかかる追加時間は未計測。',
    basis: '推定。参照 EFI のビルドホスト Bazel ビルドは53.916秒。正式 Android アーカイブの protected-v3 構造は読戻し済み。製品 EFI と実機の所要時間は未計測。',
    start: '製品プロファイルの実装・選定を開始。同時に Android と公開 UEFI 証明書を固定。',
    stop: '署名、同一媒体、TPM、回復経路のどれかが未検証なら当該作業を保留。NVMe 冷間起動・Android 初回版の読戻しが成功したら OTA の T0。' };
});

export const productEfiTasks = steps.map(({ key, after: _after, min: _min, max: _max, ...task }) => ({
  ...task, taskId: key, sourceId: productEfiSourceId,
}));
