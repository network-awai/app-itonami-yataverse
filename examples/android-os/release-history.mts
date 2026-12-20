import { bootDiagnosticObservations, bootDiagnosticScenarios, bootDiagnosticSources } from './boot-diagnostics.mts';
import { bootPreflightEvidence } from './boot-preflight.mts';
import { firmwareEvidence } from './firmware-evidence.mts';
import { evaluateOtaPreflight, otaPreflightScenarios } from './ota-preflight.mts';
import { provisioningEvidence } from './provisioning-evidence.mts';
import { releaseProcedureDependencies, releaseProcedureSources, releaseProcedureSteps } from './release-procedure.mts';
import { shipmentSources } from './shipment-data.mts';

const issue3612 = 'https://linear.app/kotobalabs/issue/AWAI-3612#comment-';
const gptRefusal = '7735hs-physical-primary-gpt-refusal';
const efiNvmeReadback = 'awai-shipment-physical-efi-nvme-readback';
const userdataFinding = 'awai-1796280975-userdata-finding';

const earlySources = [
  { sourceId: gptRefusal, label: '出荷機の診断 EFI によるプライマリ GPT 拒否',
    url: issue3612 + '2a422e2e-2560-4624-b728-91b6768906b4', reviewedOn: '2026-12-04' },
  { sourceId: efiNvmeReadback, label: '出荷機と隔離 VM の EFI NVMe 読み取り比較',
    url: issue3612 + '759b3375-8e83-4c76-b317-c2c73eae694b', reviewedOn: '2026-12-04' },
  { sourceId: userdataFinding, label: '1796280975 の /data 設定確認',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3064#comment-04cb2fbf-3e3c-4f57-8dfc-0d4d9a40c90e', reviewedOn: '2026-12-03' },
].map(source => ({ ...source, publisher: 'Awai Network', revision: 'issue' }));

// The NVMe reads before the low-memory buffer was found (see the low-dma-gpt observation).
const earlyObservations = [
  { observationId: 'diagnostic-efi-v2-primary-gpt', sourceId: gptRefusal, scope: 'shipment-device', outcome: 'blocked',
    evidence: '診断 EFI v2 を Comet から起動し、内蔵 NVMe の検査が PRIMARY_GPT / DISK_OR_GPT_REJECTED。個別の不一致はこの試行では未確定。NVMe への書き込みなし。待機後に Ubuntu に復帰し、Comet の CD を解除。',
    resume: 'EFI の読み取り、GUID、ヘッダー CRC、配置、配列 CRC の結果を個別に採取。' },
  { observationId: 'physical-efi-nvme-read-failure', sourceId: efiNvmeReadback, scope: 'shipment-device', outcome: 'blocked',
    evidence: '診断 EFI は内蔵 NVMe を1台認識。Block I/O の LBA 1/512 B、LBA 0/4096 B、Disk I/O のオフセット 512 B がすべて EFI_UNSUPPORTED (0x8000000000000003)。GPT の内容検証に入る前の読み取りで停止。書き込みなし。',
    resume: '読み取りバッファの位置と起動元を変えて同じ3経路を比較。' },
  { observationId: 'efi-nvme-read-vm-control', sourceId: efiNvmeReadback, scope: 'isolated-vm', outcome: 'observed',
    evidence: 'KVM/OVMF の 500118192 セクターの仮想 NVMe では、同じ ISO の3経路すべてで読み取りに成功し、GPT シグネチャを検出。',
    resume: '出荷機のファームウェアと SSD の組み合わせは、この対照の範囲外。' },
].map(observation => ({ ...observation, stepId: 'preflight-efi-nvme-io', observedOn: '2026-12-04' }));

const earlyScenarios = [
  { scenarioId: 'efi-nvme-external-boot-path', observationId: 'physical-efi-nvme-read-failure', layer: 'uefi-block-io', assessment: 'candidate',
    hypothesis: '外部メディアから起動した際のファームウェアの NVMe アクセス経路が読み取りを拒否した。',
    reasoning: '2026-12-04 時点の第一候補。GPT を取得していないため、GPT や媒体の破損は判定不能だった。その後、同じ端末で通常バッファは EFI_UNSUPPORTED、4 GiB 未満のページでは読み取り成功を観測した（low-dma-gpt）。',
    nextObservation: 'low-dma-gpt と prior-device-low-page-efi-install の記録を参照。' },
];

const userdataCandidate = {
  buildId: '1796280975',
  targetFilesSha256: 'e1223d1971c80018b33b326dcd70aea968e5045fcf0e8f5648be6763d4e6b907',
};

const procedureRows = {
  ReleaseProcedureStep: releaseProcedureSteps,
  ReleaseProcedureDependency: releaseProcedureDependencies,
  ReleaseProcedureObservation: [
    ...provisioningEvidence, ...firmwareEvidence, ...bootPreflightEvidence, ...bootDiagnosticObservations, ...earlyObservations,
  ],
  BootDiagnosticScenario: [...bootDiagnosticScenarios, ...earlyScenarios],
  OtaPreflightScenario: otaPreflightScenarios.map(({ checkpointId: _checkpointId, ...scenario }) => scenario),
  // Only what was measured on this build; the other scenarios were not run on it.
  OtaPreflightFinding: evaluateOtaPreflight(userdataCandidate, [{
    ...userdataCandidate, scenarioId: 'userdata-mount', environment: 'target-files',
    outcome: 'fail', sourceId: userdataFinding,
    detail: '収録された fstab と init に NVMe userdata への /data マウント経路が見つからなかった',
  }]).findings.filter(finding => finding.outcome !== 'unverified'),
};

const cited = new Set([
  ...procedureRows.ReleaseProcedureStep, ...procedureRows.ReleaseProcedureObservation, ...procedureRows.OtaPreflightFinding,
].map(row => row.sourceId));

export const releaseHistoryRows = {
  ...procedureRows,
  ReleaseHistorySource: [...releaseProcedureSources, ...bootDiagnosticSources, ...earlySources,
    ...shipmentSources.map(({ sourceId, label, publisher, url, revision, reviewedOn }) =>
      ({ sourceId, label, publisher, url, revision, reviewedOn }))]
    .filter(source => cited.has(source.sourceId)),
};
