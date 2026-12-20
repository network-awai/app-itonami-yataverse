const bootIssue = 'https://linear.app/kotobalabs/issue/AWAI-3612#comment-';
const vmSource = '7735hs-product-v4-vm-zygote';
const physicalSource = '7735hs-development-physical-boot';
const radioSource = '7735hs-product-radio-partition-readback';
const factorySource = '7735hs-product-v4-factory-digest';
export const nativeCrashSource = 'aosp-native-crash-diagnostics';

export const bootPreflightSources = [
  { sourceId: vmSource, label: '署名済み 1796368467 V4 の隔離 VM 起動とコンソール証跡',
    publisher: 'Awai Network', revision: '1796368467',
    url: bootIssue + '82667260-4261-4151-95ec-0de908b68a73' },
  { sourceId: physicalSource, label: '同一出荷機での開発 NVMe 起動と Comet の読戻し',
    publisher: 'Awai Network', revision: '2026-12-04',
    url: bootIssue + '8aae8f78-c98c-4331-810e-679fb4d42d43' },
  { sourceId: radioSource, label: '初回・OTA 更新先の製品 vendor イメージで無線ファームウェアを読戻し',
    publisher: 'Awai Network', revision: '1796368467/1796368468',
    url: bootIssue + '5f785d1f-e0c0-4bb3-ae5d-e7e85e834580' },
  { sourceId: factorySource, label: '製品 V4 NVMe raw と EFI のハッシュ',
    publisher: 'Awai Network', revision: '1796368467',
    url: bootIssue + '97b5a1a5-bc16-4eac-a636-b24c3f19e22c' },
  { sourceId: nativeCrashSource, label: 'AOSP native crash の logcat と tombstone',
    publisher: 'AOSP', revision: 'documentation',
    url: 'https://source.android.com/docs/core/tests/debug' },
];

export const bootPreflightDimensions = [
  'artifact', 'kernel-runtime', 'graphics', 'radio-firmware', 'boot-trust', 'storage', 'diagnostic-access',
] as const;
type Dimension = typeof bootPreflightDimensions[number];
type Evidence = { expected: string | null; observed: string | null; sourceId: string };

// Match means that the candidate meets the target's requirement for this check.
// The VM and the shipment device are not expected to report identical hardware.
export function evaluateBootPreflight(evidence: Partial<Record<Dimension, Evidence>>) {
  const checks = bootPreflightDimensions.map(dimension => {
    const check = evidence[dimension];
    if (!check?.expected?.trim() || !check.observed?.trim() || !check.sourceId.trim()) {
      return { dimension, result: 'unverified' as const };
    }
    return { dimension, ...check, result: check.expected === check.observed ? 'match' as const : 'mismatch' as const };
  });
  const mismatches = checks.filter(check => check.result === 'mismatch').map(check => check.dimension);
  const unverified = checks.filter(check => check.result === 'unverified').map(check => check.dimension);
  return { checks, mismatches, unverified, status: mismatches.length ? 'mismatch' :
    unverified.length ? 'incomplete' : 'static-matched' };
}

const factoryV4Digest = '51c577fd6a26decc1d0fd126052dba4ca719215d80438fe229a735d9111cba22';
const radioFirmware = {
  expected: 'RTL8851BU firmware and configuration present in vendor.img',
  observed: 'RTL8851BU firmware and configuration absent from vendor.img',
  sourceId: radioSource,
};
export const productV4BootPreflight = evaluateBootPreflight({
  artifact: { expected: factoryV4Digest, observed: factoryV4Digest, sourceId: factorySource },
  'radio-firmware': radioFirmware,
});
export const productOtaBootPreflight = evaluateBootPreflight({
  'radio-firmware': radioFirmware,
});

const observedOn = '2026-12-04';
export const bootPreflightEvidence = [
  { observationId: 'product-v4-parity-preflight', stepId: 'check-boot-parity', sourceId: radioSource,
    scope: 'artifact', outcome: 'blocked',
    evidence: `1796368467 V4 の静的照合: ${productV4BootPreflight.status} (${productV4BootPreflight.mismatches.join(', ')}); 未照合: ${productV4BootPreflight.unverified.join(', ')}。隔離試行の raw SHA-256 は ${factoryV4Digest}。`,
    resume: '候補の実パーティションで Bluetooth の要求ファイルを照合し直し、ほかの未観測の軸を埋める。' },
  { observationId: 'product-ota-parity-preflight', stepId: 'check-boot-parity', sourceId: radioSource,
    scope: 'artifact', outcome: 'blocked',
    evidence: `1796368468 更新先の静的照合: ${productOtaBootPreflight.status} (${productOtaBootPreflight.mismatches.join(', ')}); 未照合: ${productOtaBootPreflight.unverified.join(', ')}。`,
    resume: '更新先を再生成したら、初回版とは別に入力と署名前後の実パーティションを照合する。' },
  { observationId: 'product-pair-realtek-bt-missing', stepId: 'readback-signed-firmware', sourceId: radioSource,
    scope: 'artifact', outcome: 'blocked',
    evidence: '1796368467 と 1796368468 の btrtl.ko が宣言する rtl_bt/rtl8851bu_fw.bin と rtl_bt/rtl8851bu_config.bin が target-files と EROFS vendor.img に存在しない。Wi-Fi の rtw8851b ファイル2本と regulatory.db は両方に収録されている。Zygote との因果は未確認。',
    resume: 'RTL8851BU の要求ファイルを署名前と署名後の実イメージで照合し、同一実機で初回要求時のアクセスと接続を試験。' },
  { observationId: 'product-v4-vm-zygote-onrestart', stepId: 'diagnose-product-android-boot', sourceId: vmSource,
    scope: 'isolated-vm', outcome: 'blocked',
    evidence: '製品 1796368467 V4、OVMF・QEMU NVMe・VirtIO VGA・swtpm。Secure Boot、TPM NV 初期化、AVB green、/data 暗号化とマウント、APEX、zygote と update_engine 起動の後に zygote onrestart。Welcome 未到達。最初の終了理由・クラッシュスタックは未取得。bpfloader は警告後に status 0。',
    resume: '同一 SHA の起動で zygote/system_server の最初の終了理由、Android crash/events/system バッファ、tombstone 又は Java fatal stack、前段 HAL/VINTF の時刻を結合。採取用ビルドを使用した場合は製品と区別する。' },
  { observationId: 'development-physical-early-boot', stepId: 'diagnose-development-firmware', sourceId: physicalSource,
    scope: 'shipment-device', outcome: 'observed',
    evidence: '内蔵 NVMe の開発版。Radeon 1002:1681 の amdgpu 初期化を確認し、HDMI-A-2 の infoframe エラーと Realtek 無線のファームウェア欠落を観測。製品 V4 の Zygote 停止を実機で観測した試行はない。',
    resume: 'ボード改版・PCI/USB ID・ケーブル/コネクターと要求ファイルを記録。出荷ファイルは署名前と署名後に検査し、製品の同一個体・同一 SHA の起動ログで再検証。' },
].map(observation => ({ ...observation, observedOn }));
