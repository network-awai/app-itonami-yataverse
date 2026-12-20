export const postEfiOtaPlanSourceId = 'awai-7735hs-post-efi-ota-plan';

export type Step = {
  key: string;
  label: string;
  stageId: string;
  lane: string;
  min: number;
  max: number;
  after: string[];
  evidence: string;
};

const device = '実機担当 · Comet／7735HS';
const release = '配信担当 · 署名ホスト／公開基盤';
const verify = '照合担当 · ビルドホスト／独立 HTTPS クライアント';
const start = 'T0 は製品 EFI の同一 7735HS での起動確認。署名済み初回版と OTA は固定し、NVMe 導入済みかを開始時に記録する。';
const stop = '候補、署名、スロット、データまたは復旧の照合に失敗した場合は公開を保留。T+140分時点で実機受入が終わっていなければ残りを再見積もりする。公開後の異常は対象 build の offer を withdraw し、既適用端末は別途復旧する。';

const steps: Step[] = [
  { key: 'baseline', label: 'NVMe 初回版の起動と端末同一性', stageId: 'nvme', lane: device, min: 15, max: 20, after: [],
    evidence: '1796339153、A スロット、内蔵 NVMe、Secure Boot、AVB green、TPM と Home を読み戻す。' },
  { key: 'network', label: 'HTTPS と Updater の事前検査', stageId: 'ota-canary', lane: device, min: 10, max: 20, after: ['baseline'],
    evidence: 'TLS、Range、候補 SHA-256 とテストデータを照合。製品 Updater が受け入れる限定 HTTPS 経路で同一 ZIP に到達する。経路は未確認。ローカル適用は回線試験の証跡に使わない。' },
  { key: 'apply', label: '中断・再開と A/B OTA 適用', stageId: 'ota-canary', lane: device, min: 30, max: 45, after: ['network'],
    evidence: '制御可能な中断後の再開、UpdateEngine 結果、A→B への切替を確認。手動適用と自動実行の証跡を分ける。自動再起動の初回確認は適用後約20分。' },
  { key: 'reboot', label: '更新先 B の再起動とデータ保持', stageId: 'ota-canary', lane: device, min: 15, max: 20, after: ['apply'],
    evidence: '1796339154、AVB green、Home、ネットワーク、テストデータのハッシュを読み戻す。' },
  { key: 'recovery', label: '失敗時の旧スロット復帰と復旧', stageId: 'ota-canary', lane: device, min: 25, max: 35, after: ['reboot'],
    evidence: '不正署名・旧版の拒否と、未成功の試験起動から許容スロットへの復帰を検証し、正常な出荷状態へ戻す。確定した TPM フロアを下げる試験は行わない。' },
  { key: 'stage-asset', label: '固定アセットの非公開ステージング', stageId: 'ota-publish', lane: release, min: 25, max: 35, after: [],
    evidence: '1,251,108,190 B の同一 ZIP をダイジェスト名でドラフトへステージ。公開フィードにはまだ登録しない。' },
  { key: 'prepare-feed', label: '公開マニフェストと配信切戻しの準備', stageId: 'ota-publish', lane: release, min: 20, max: 30, after: ['stage-asset'],
    evidence: '既存 Ed25519 マニフェスト署名、正しいソースリビジョン、専用 OTA 証明書、両 target-files、withdraw の手順を照合。' },
  { key: 'publish', label: 'Go 判定・アセット昇格と配信切替', stageId: 'ota-publish', lane: release, min: 10, max: 15, after: ['recovery', 'prepare-feed'],
    evidence: '実機試験の合格を確認しアセット公開後に publisher で完全ダウンロード・HTTP 206・署名を検証して対象 build のみを公開。' },
  { key: 'readback', label: '公開 HTTPS の独立読戻し', stageId: 'ota-publish', lane: verify, min: 15, max: 20, after: ['publish'],
    evidence: '1796339153 向け応答、別 build への非配信、本文・サイズ・SHA-256 と必要な Range を独立経路で照合。' },
];

const install: Step = {
  key: 'install', label: '初回用イメージの残作業と NVMe 導入', stageId: 'nvme', lane: device,
  min: 30, max: 60, after: [],
  evidence: '組み立て済みかつ検査済みのイメージと既存の書込み承認を前提に、対象 NVMe を照合して導入。再ビルドや再署名が必要なら別途見積もる。',
};

const plans = [
  { scenarioId: '7735hs-parallel-post-efi', label: '実機と配信準備を並行', status: 'selected',
    assumption: 'T0 で初回版を内蔵 NVMe に導入済み。署名済み ZIP と承認済み配信担当が揃い、検証用 HTTPS を使える。1.251 GB の全量1回は20 Mbpsで約8分20秒、10 Mbpsで約16分41秒の理論値。T0 前に転送経路と時間を確認する。工数は手動で開始する受入を基準とし、自動実行の待機は別計測。',
    staffing: '実機担当と配信担当を固定。公開読戻しは照合担当。Comet は実機担当のみが操作。',
    steps },
  { scenarioId: '7735hs-serial-post-efi', label: '単独担当の直列実行', status: 'comparison',
    assumption: '同じ確認項目を順番に実行。端末と配信を並行操作できない。',
    staffing: '一人が実機から配信へ移り、公開結果は別の通信経路で照合。',
    steps: steps.map(step => step.key === 'stage-asset' ? { ...step, after: ['recovery'] } : step) },
  { scenarioId: '7735hs-install-post-efi', label: 'T0 後に NVMe 初回導入が残る', status: 'contingency',
    assumption: 'EFI は実機で起動するが、初回 Android の永続起動は未確認。固定済み導入イメージが使用可能。',
    staffing: '実機担当が導入を先行し、その間に配信担当が非公開準備を進める。',
    steps: [install, ...steps.map(step => step.key === 'baseline' ? { ...step, after: ['install'] } : step)] },
];

export function scheduleRows(
  orderedSteps: Step[], finalStep: string,
) {
  const completion = new Map<string, { early: number; late: number }>();
  const tasks = orderedSteps.map(({ key, min, max, after, ...step }) => {
    const predecessors = after.map(prerequisite => {
      const end = completion.get(prerequisite);
      if (!end) throw new Error(`Schedule dependency is unknown or out of order: ${prerequisite}`);
      return end;
    });
    const earliestStartMinutes = Math.max(0, ...predecessors.map(end => end.early));
    const latestPlannedStartMinutes = Math.max(0, ...predecessors.map(end => end.late));
    completion.set(key, { early: earliestStartMinutes + min, late: latestPlannedStartMinutes + max });
    return { ...step, taskId: key,
      minMinutes: min, maxMinutes: max, earliestStartMinutes, latestPlannedStartMinutes, after };
  });
  const end = completion.get(finalStep);
  if (!end) throw new Error(`Schedule must include its completion step: ${finalStep}`);
  return { tasks, minMinutes: end.early, maxMinutes: end.late,
    schedule: JSON.stringify(tasks.map(({ label, evidence, lane, ...task }) => task)) };
}

function planRows(plan: typeof plans[number]) {
  const { tasks, ...timing } = scheduleRows(plan.steps, 'readback');
  const { steps: _steps, ...scenario } = plan;
  return { tasks, scenario: { ...scenario, ...timing,
    targetMaxMinutes: 180, sourceId: postEfiOtaPlanSourceId, start, stop,
    basis: '推定。隔離 VM のローカル OTA 64.156秒・再起動と読戻し27秒、本番 ZIP 検証後のビルドホストでの独立確認140秒は観測済み。実機・公開の所要時間は未計測。' } };
}

const rows = plans.map(planRows);
export const postEfiOtaScenarios = rows.map(row => row.scenario);
export const postEfiOtaTasks = [...steps, install].map(({ key, after: _after, min: _min, max: _max, ...task }) => ({
  ...task, taskId: key, sourceId: postEfiOtaPlanSourceId,
}));
