import { releaseProcedureSteps } from './release-procedure.mts';

// Who has to act before an agent can finish a procedure step. A gate names the
// actor, the kind of action and the resource it touches, so pending owner work
// can be listed once and done in one sitting instead of surfacing step by step.
export const releaseGateSourceId = 'awai-release-gate-review';

export const releaseGateSources = [{
  sourceId: releaseGateSourceId, label: '7735HS 出荷工程の承認・物理操作の棚卸し',
  publisher: 'Awai Network', revision: 'release-evidence', reviewedOn: '2026-12-05',
  url: 'https://linear.app/kotobalabs/issue/AWAI-4273',
}];

export type ReleaseGateKind = 'credential-approval' | 'physical-action' | 'owner-decision' | 'console-session';

type Gate = readonly [stepId: string, kind: ReleaseGateKind, resource: string, label: string];

const approval = 'credential-approval';
const physical = 'physical-action';

const explicitGates: readonly Gate[] = [
  ['sign-android', approval, 'android-release-keys', '1Password で Android の APK・APEX・AVB 製品鍵の利用を承認'],
  ['package-ota', approval, 'android-release-keys', '1Password で OTA の ZIP・payload 署名鍵の利用を承認'],
  ['build-verify-efi', approval, 'uefi-db-key', '1Password で製品 db 鍵による EFI 署名を承認'],
  ['prepare-recovery', approval, 'uefi-db-key', '1Password で製品 db 鍵による Recovery 署名を承認'],
  ['enroll-secure-boot', approval, 'uefi-kek-db-enrollment', '1Password で KEK・db の登録データ署名を承認'],
  ['publish-ota', approval, 'ota-manifest-key', '配布マニフェストの Ed25519 署名鍵を利用可能にして承認'],
  ['review-ota-promotion', 'owner-decision', 'publication-approval', '実機受入の結果を見て顧客向け公開を承認'],
  ['verify-tpm-policy', physical, 'device-power', '電源を切って入れ直す（NV の永続性確認）'],
  ['cold-boot-nvme', physical, 'device-power', '電源断からの起動'],
  ['qualify-factory-firmware', physical, 'device-power', '電源断からの起動'],
  ['test-rollback', physical, 'device-power', '適用中の電源断と再投入'],
];

// Every step whose evidence comes from the shipment device needs a live,
// authenticated controller session before any key or capture can be sent.
const consoleGates: readonly Gate[] = releaseProcedureSteps
  .filter(step => step.evidenceScope === 'shipment-device')
  .map(step => [step.stepId, 'console-session', 'comet-session', 'Comet にログインし、実機の映像と入力を確認'] as const);

export const releaseProcedureGates = [...explicitGates, ...consoleGates].map(([stepId, kind, resource, label]) => ({
  gateId: `${stepId}-${resource}`, stepId, actor: 'owner', kind, resource, label, sourceId: releaseGateSourceId,
}));
