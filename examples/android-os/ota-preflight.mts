import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const otaPreflightScenarios = [
  ['userdata-mount', '署名前', 'target-files', '永続 /data の設定漏れ', '完成した fstab と init に late-fs の /data があり、新 userdata と暗号化された metadata に結び付く'],
  ['build-identity', '署名前', 'target-files', '別ターゲットやパーティションの混入', '機種・製品・ABI・A/B 区画を照合し、OTA が旧データ・EFI・永続データを上書きしない'],
  ['userdata-layout', '実機更新前', 'device-preflight', '旧 userdata または別 NVMe を選択', '認証済みの同一端末から GPT を読み、起動 NVMe と新旧 userdata の PARTUUID を区別する'],
  ['baseline-boot', '実機更新前', 'device-preflight', 'ADB 不通、RAM Live、誤ったスロット', '認証済みの診断経路で NVMe 起動、更新元ビルド、現在の A/B スロットを確認する'],
  ['signing-continuity', '公開前', 'signed-ota', '試験鍵・別鍵・巻き戻し指数の不整合', '承認済み製品鍵で OTA と AVB を照合し、更新元からの鍵互換と rollback index を確認する'],
  ['streaming-readback', '公開前', 'staging-https', '配信 ZIP の差し替えや Range 非対応', '隔離された公開前 HTTPS 配信でフィード、Range 応答と ZIP 全体のハッシュを照合する'],
  ['userdata-retention', '公開前', 'device-ota', 'OTA 後に /data が消える、または旧領域を読む', '更新前後の /data の NVMe PARTUUID と検証データが一致し、期待ビルドと切替先スロットで起動成功する'],
  ['rollback-recovery', '公開前', 'device-ota', '更新中断や起動失敗で復旧不能', '同一候補で適用中断と起動失敗を試し、復旧後にデータを読み戻す'],
].map(([scenarioId, phase, environment, label, requiredEvidence]) => ({
  scenarioId, phase, environment, label, requiredEvidence, checkpointId: 'ota',
}));

export type OtaCandidate = {
  buildId: string;
  targetFilesSha256: string;
  otaSha256?: string;
  deviceId?: string;
  sourceBuildId?: string;
};

export type OtaEvidence = OtaCandidate & {
  scenarioId: string;
  environment: string;
  outcome: 'pass' | 'fail';
  sourceId: string;
  detail: string;
};

const sha256 = /^[0-9a-f]{64}$/;

export function evaluateOtaPreflight(candidate: OtaCandidate, evidence: readonly OtaEvidence[]) {
  const findings = otaPreflightScenarios.map(scenario => {
    const onDevice = scenario.environment.startsWith('device-');
    const needsOta = ['signed-ota', 'staging-https', 'device-ota'].includes(scenario.environment);
    const matching = evidence.filter(item =>
      candidate.buildId && sha256.test(candidate.targetFilesSha256) &&
      item.scenarioId === scenario.scenarioId && item.environment === scenario.environment &&
      item.sourceId && item.detail &&
      item.buildId === candidate.buildId && item.targetFilesSha256 === candidate.targetFilesSha256 &&
      (!needsOta || (candidate.otaSha256 && sha256.test(candidate.otaSha256) && item.otaSha256 === candidate.otaSha256)) &&
      (!onDevice || (candidate.deviceId && candidate.sourceBuildId &&
        item.deviceId === candidate.deviceId && item.sourceBuildId === candidate.sourceBuildId)));
    const failure = matching.find(item => item.outcome === 'fail');
    const pass = matching.find(item => item.outcome === 'pass');
    const confirmed = failure ?? pass;
    return {
      findingId: `${candidate.buildId}-${scenario.scenarioId}`,
      scenarioId: scenario.scenarioId, buildId: candidate.buildId,
      targetFilesSha256: candidate.targetFilesSha256,
      outcome: failure ? 'fail' : pass ? 'pass' : 'unverified',
      sourceId: confirmed?.sourceId ?? 'awai-shipment-ota',
      detail: confirmed?.detail ?? '成果物・実行環境に一致する検証証跡が未登録',
      phase: scenario.phase,
    };
  });
  const admits = (phase: string) => findings.filter(row => row.phase === phase).every(row => row.outcome === 'pass');
  const signingReady = admits('署名前');
  const deviceUpdateReady = signingReady && admits('実機更新前');
  return { signingReady, deviceUpdateReady, publicationReady: deviceUpdateReady && admits('公開前'), findings };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , file, gate = 'publicationReady'] = process.argv;
  if (!file || !['signingReady', 'deviceUpdateReady', 'publicationReady'].includes(gate)) {
    throw new Error('Usage: node ota-preflight.mts <candidate-and-evidence.json> [signingReady|deviceUpdateReady|publicationReady]');
  }
  const { candidate, evidence } = JSON.parse(readFileSync(file, 'utf8'));
  const decision = evaluateOtaPreflight(candidate, evidence);
  console.log(JSON.stringify(decision, null, 2));
  if (!decision[gate as 'signingReady' | 'deviceUpdateReady' | 'publicationReady']) process.exitCode = 1;
}
