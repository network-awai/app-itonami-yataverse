import { pathToFileURL } from 'node:url';
import { releaseDependencies } from './release-operations.mts';

// Planning reserves, not observed consumption. The observed 32 threads and
// approximately 86 GiB available on gad informed the headroom below.
export const releaseSchedule = {
  scheduleId: '7735hs-os-first', buildTargetId: '7735hs-generic-awai-ab',
  label: '7735HS OS 本体優先の出荷試算', sourceId: 'awai-release-optimization-plan',
  status: 'estimate', gadThreads: 24, gadMemoryGiB: 64, workSlots: 3,
  assumptions: '初回候補の署名検証完了を開始条件とし、署名経路・担当者・試験媒体を確保済みと仮定。外部承認や実機の空き待ちは含まない。標準アプリは別工程。',
};

type Step = [
  stepId: string, stageId: string, label: string, minMinutes: number, maxMinutes: number,
  gadThreads: number, gadMemoryGiB: number, exclusiveResource: string, basis: string,
];

const steps: Step[] = [
  ['uefi-trust', 'firmware-trust', 'UEFI 信頼と署名経路の照合', 30, 90, 0, 0, '7735hs',
    '従来の作業見積もり。実機と承認済み公開証明書が必要。'],
  ['tpm-policy', 'firmware-tpm', 'TPM NV 実装と隔離試験', 120, 360, 2, 4, 'tpm-fixture',
    '従来の作業見積もり。実機登録は EFI 実機試験で確認。'],
  ['persist', 'firmware-persist', 'NVMe 永続状態の実装と障害試験', 360, 960, 4, 8, 'state-fixture',
    '従来の作業見積もり。専用の試験媒体・出力を使用。'],
  ['aosp-ota', 'ota-build', '後続 AOSP イメージの差分ビルド', 30, 120, 16, 40, 'gad-build-lock',
    '暫定。キャッシュ再利用と既存 NBD の隔離出力を前提。未計測。'],
  ['sign-ota', 'ota-build', '後続 OTA の署名と独立検証', 70, 120, 0, 0, '21mbp-signer',
    '正式署名の観測約62分に、パッケージ生成と検証を加えた暫定値。'],
  ['efi-build', 'firmware-link', '製品 EFI の完全リンク・署名', 60, 150, 12, 24, 'gad-build-lock',
    '参照版の Bazel 単体と別に、製品バックエンド統合・署名までを見積もる。'],
  ['efi-hil', 'firmware-hil', '署名済み EFI の実機受入', 120, 300, 0, 0, '7735hs',
    '冷間起動、改変・旧版拒否、Recovery、電源断後の状態を確認。'],
  ['firmware-gate', 'firmware', 'EFI・TPM の受入集約', 0, 0, 0, 0, 'none',
    'すべての前提が完了したことを示すマイルストーン。'],
  ['nvme-install', 'nvme', '製品版の初回 NVMe 導入', 30, 90, 0, 0, '7735hs',
    '暫定。同じ実機で NVMe 起動とセットアップを確認。'],
  ['ota-hil', 'ota-canary', 'OS OTA の実機受入', 60, 150, 0, 0, '7735hs',
    '既存見積もり。署名済み後続版でリブート後の切替・データ保持を確認。'],
  ['ota-publication', 'ota-publish', '配信公開と HTTPS 読み戻し', 15, 30, 0, 0, 'ota-feed',
    '暫定。実機受入と公開承認が済んだ場合の作業時間。'],
];

const gatedSteps: Record<string, string> = {
  'efi-build': 'efi-signing',
  'efi-hil': 'hardware-test',
  'nvme-install': 'nvme-install',
  'ota-publication': 'ota-publication',
};

export const releaseScheduleSteps = steps.map(([stepId, stageId, label, minMinutes, maxMinutes,
  gadThreads, gadMemoryGiB, exclusiveResource, basis]) => ({
  stepId, stageId, label, minMinutes, maxMinutes, gadThreads, gadMemoryGiB, exclusiveResource, basis,
  scheduleId: releaseSchedule.scheduleId, requiredApproval: gatedSteps[stepId] ?? 'none',
}));

const assumedCompleteStages = new Set(['verify']);

export const releaseScheduleDependencies = releaseScheduleSteps.flatMap((step, index) => {
  const previous = releaseScheduleSteps.slice(0, index).findLast(row => row.stageId === step.stageId);
  const parents = previous ? [previous.stepId] : releaseDependencies
    .filter(row => row.stageId === step.stageId && !assumedCompleteStages.has(row.prerequisiteId))
    .map(row => {
      const parent = releaseScheduleSteps.findLast(item => item.stageId === row.prerequisiteId);
      if (!parent) throw new Error(`Missing schedule prerequisite ${row.prerequisiteId}`);
      return parent.stepId;
    });
  return parents.map(prerequisiteId => ({
    dependencyId: `${step.stepId}-after-${prerequisiteId}`, stepId: step.stepId, prerequisiteId,
  }));
});

type ScheduleStep = (typeof releaseScheduleSteps)[number];

export function releaseStepsReady(completed: ReadonlySet<string>, active: ReadonlySet<string>,
  workSlots = releaseSchedule.workSlots, approvals: ReadonlySet<string> = new Set()) {
  if (!Number.isInteger(workSlots) || workSlots < 1) throw new Error('At least one work slot is required');
  const reserved = releaseScheduleSteps.filter(step => active.has(step.stepId));
  if (reserved.length !== active.size || [...active].some(id => completed.has(id))) {
    throw new Error('Active schedule steps are invalid');
  }
  let freeThreads = releaseSchedule.gadThreads - reserved.reduce((sum, step) => sum + step.gadThreads, 0);
  let freeMemory = releaseSchedule.gadMemoryGiB - reserved.reduce((sum, step) => sum + step.gadMemoryGiB, 0);
  let freeSlots = workSlots - reserved.length;
  const busy = new Set(reserved.map(step => step.exclusiveResource));
  const ready: ScheduleStep[] = [];
  for (const step of releaseScheduleSteps) {
    if (step.requiredApproval !== 'none' && !approvals.has(step.requiredApproval)) continue;
    if (completed.has(step.stepId) || active.has(step.stepId) || releaseScheduleDependencies
      .some(row => row.stepId === step.stepId && !completed.has(row.prerequisiteId))) continue;
    if (step.maxMinutes > 0) {
      if (freeSlots <= 0 || step.gadThreads > freeThreads || step.gadMemoryGiB > freeMemory ||
        (step.exclusiveResource !== 'none' && busy.has(step.exclusiveResource))) continue;
      freeSlots--;
      freeThreads -= step.gadThreads;
      freeMemory -= step.gadMemoryGiB;
      busy.add(step.exclusiveResource);
    }
    ready.push(step);
  }
  return ready;
}

export function estimateReleaseSchedule(bound: 'minMinutes' | 'maxMinutes', workSlots = releaseSchedule.workSlots) {
  const running: Array<ScheduleStep & { startMinute: number; endMinute: number }> = [];
  const scheduled: typeof running = [];
  const complete = new Set<string>();
  const approvals = new Set(Object.values(gatedSteps));
  let minute = 0;
  while (complete.size < releaseScheduleSteps.length) {
    for (const job of running.filter(job => job.endMinute === minute)) complete.add(job.stepId);
    for (let i = running.length - 1; i >= 0; i--) {
      if (complete.has(running[i].stepId)) running.splice(i, 1);
    }
    const ready = releaseStepsReady(complete, new Set(running.map(job => job.stepId)), workSlots, approvals);
    for (const job of ready) {
      const entry = { ...job, startMinute: minute, endMinute: minute + job[bound] };
      scheduled.push(entry);
      if (entry.endMinute === minute) complete.add(job.stepId);
      else running.push(entry);
    }
    if (ready.some(job => job[bound] === 0)) continue;
    if (running.length) minute = Math.min(...running.map(job => job.endMinute));
    else if (complete.size < releaseScheduleSteps.length) {
      throw new Error('No stage can proceed within the declared resource and dependency limits');
    }
  }
  return { elapsedMinutes: minute, steps: scheduled };
}

export function summarizeReleaseSchedule() {
  const bounds = ['minMinutes', 'maxMinutes'] as const;
  const parallel = bounds.map(bound => estimateReleaseSchedule(bound));
  const sequentialMinutes = bounds.map(bound => estimateReleaseSchedule(bound, 1).elapsedMinutes);
  return { parallel, sequentialMinutes };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { parallel, sequentialMinutes } = summarizeReleaseSchedule();
  console.log(JSON.stringify({ ...releaseSchedule, parallel, sequentialMinutes }, null, 2));
}
