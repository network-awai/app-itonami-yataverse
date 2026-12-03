type Kind = 'host' | 'device' | 'storage' | 'cache' | 'source' | 'artifact' | 'trust' | 'service' | 'lock';
type Resource = [
  resourceId: string, kind: Kind, label: string, location: string, status: string,
  stageId: string, sourceId: string, detail: string, fingerprint?: string, sizeBytes?: string,
];

const ota = 'awai-shipment-ota';
const efi = 'awai-generic-efi-handoff';
const keys = '7735hs-initial-signing-decision';
const fdroid = 'awai-shipment-fdroid';
const signerRef = 'awai-release-timing';
const signingRoot = '21mbp:${PRODUCT_SIGNING_DIR}';
const otaDir = signingRoot + '/independent-verification.wpBvrDHO';

const resources: Resource[] = [
  ['gad', 'host', 'gad ビルドホスト', 'ssh-host:gad', 'observed', 'build', ota, '32論理 CPU、総 RAM 92,156 MiB の観測。計画の予約は別に管理。'],
  ['mbp21', 'host', '21mbp', 'host:21mbp', 'observed', 'transfer', ota, '成果物受領と署名の実行ホスト。'],
  ['comet', 'device', 'Comet リモート KVM', 'device:comet', 'observed', 'firmware-hil', ota, '映像・入力・仮想媒体の経路。端末の受入結果は別途記録。'],
  ['7735hs', 'device', '7735HS 実機', 'device:PC-7735HS-01', 'acceptance-pending', 'nvme', ota, '同じ実機で UEFI、NVMe 起動、A/B 切替、Recovery、データ保持を確認。'],
  ['7735hs-nvme', 'storage', '7735HS 内蔵 NVMe', 'device:PC-7735HS-01/internal-nvme', 'readback-required', 'nvme', ota, '実機読戻しで SSD と GPT を照合。識別が未取得の箇所は未確定。'],
  ['persist-partition', 'storage', '同一 NVMe の永続状態領域', 'partition:persist', 'integration-pending', 'firmware-persist', efi, 'GPT identity、原子的更新と旧書き込み経路の無効化を検証。'],
  ['7735hs-tpm', 'device', '7735HS の TPM 2.0 NV', 'device:PC-7735HS-01/tpm2/nv', 'provisioning-pending', 'firmware-tpm', efi, 'AVB の位置 0・値 1 は候補から読戻し済み。TPM ハンドル・Name・割当は未確認。'],
  ['tpm-fixture', 'device', '隔離 TPM 試験環境', 'fixture:tpm2', 'planned', 'firmware-tpm', efi, '製品 TPM と区別する。試験の利用可能性を開始時に確認。'],
  ['state-fixture', 'storage', '永続状態試験の専用媒体', 'fixture:nvme-state', 'planned', 'firmware-persist', efi, '電源断・短書込み・旧経路の拒否試験で使用。'],
  ['extreme-apfs', 'storage', '21mbp Extreme SSD（署名側）', '21mbp:/Volumes/Extreme SSD', 'observed', 'transfer', ota, 'AOSP の NBD 原本と署名済み成果物の保存先。'],
  ['aosp-nbd-ro', 'storage', 'AOSP の読み取り専用 NBD', 'gad:/dev/nbd14 (${AOSP_REUSE_ROOT})', 'observed', 'build', ota, '初回候補のビルド出力を再利用する入力。再接続後は媒体と読み出しを再照合。'],
  ['aosp-nbd-rw', 'storage', 'AOSP の作業用 NBD', 'gad:/dev/nbd13 (${AOSP_WORK_ROOT})', 'observed', 'build', ota, '独立した作業出力を確保。既存6アプリの出力とは別にする。'],
  ['aosp-cache', 'cache', 'AOSP の Soong / Ninja 既存出力', 'gad:${AOSP_REUSE_ROOT}/generic-cp2a-user-4734f8d7/output', 'observed', 'build', ota, 'du の表示は約127 GiB。再利用時にソース、ターゲット、ツール、署名範囲を照合。'],
  ['aosp-source', 'source', 'Mainline Generic OS の固定入力', 'git:network-awai/awai-os@a0f151899248e42c1e46e07037b432ad2bbaea15', 'observed', 'inputs', ota, '初回署名候補に対応するソースリビジョン。'],
  ['aosp-next-output', 'storage', 'OS 本体専用の次版出力', 'gad:${OS_ONLY_OUT_DIR}', 'planned', 'ota-build', ota, '実パスと隔離を開始前に検証。'],
  ['gad-build-lock', 'lock', 'gad 共通ビルドロック', 'gad:~/awai-desktop-e0b6e768', 'observed', 'build', ota, 'このロックを共有する AOSP と EFI の処理は重ねない。'],
  ['gbl-ssd', 'storage', 'gad の GBL 固定資材 SSD', 'gad:/dev/disk/by-uuid/7E0B-CD04', 'observed', 'firmware-link', efi, '21mbp の APFS ボリュームとは別。観測時は exFAT 上の ext4 原本を読取専用で利用。'],
  ['gbl-closure', 'cache', 'GBL の閉域 Bazel 資材', 'gad:${GBL_USB_ROOT}/awai-gbl-linux-96g-work.ext4', 'observed', 'firmware-link', efi, '閉域依存を保持。GBL の x64 リンク検証実績あり。'],
  ['gbl-source', 'source', 'GBL x64 固定ソース', 'gad:${GBL_RETAINED_SOURCE}', 'observed', 'firmware-link', efi, '固定値はローカル GBL オーバーレイのコミット。Awai の EFI 連携差分は PR #614 で追跡。大文字・小文字を区別できる作業領域が必要。', 'git-commit:f0b55183f5bff06ebe0d7b6877ef35c4d35c91a5'],
  ['efi-reference', 'artifact', '未署名の x64 EFI 参照ビルド', 'gad:${GBL_REFERENCE_JOB}/output/unsigned-reference.efi', 'unsigned-reference', 'firmware-link', 'awai-efi-reference-build', '受入を拒否する参照バックエンド。製品署名には使用しない。', 'sha256:e40e6ad58b8995118c977bceabeba7157bad254d9b8982d84c2f6ffec2878e3d', '1068032'],
  ['efi-signed-product', 'artifact', '署名済み製品 EFI', 'artifact:7735hs/product-efi', 'pending', 'firmware-link', efi, 'TPM と永続状態の製品バックエンド、製品署名、実機受入が必要。'],
  ['nvme-install-media', 'artifact', '7735HS 製品 NVMe 導入媒体', 'artifact:7735hs/product-nvme-install-media', 'pending', 'nvme', ota, '固定した製品 EFI と署名済み初回版を使用。媒体形式、SHA-256 と実機読戻しの記録が必要。'],
  ['nvme-inspection-iso', 'artifact', '7735HS NVMe 調査用 ISO', '21mbp:${RELEASE_ARTIFACT_ROOT}/nvme-inspection.yskoJyHe/7735HS-NVMe-Inspect.iso', 'inspection-only', 'firmware-hil', ota, 'ディスクを検査する媒体。製品 EFI または NVMe への導入媒体として扱わない。', undefined, '1433141248'],
  ['uefi-trust-role', 'trust', 'UEFI EFI 署名・信頼の役割', 'trust-role:7735hs-uefi', 'approval-pending', 'firmware-trust', efi, '承認済み公開証明書と実機 db/dbx の照合待ち。'],
  ['avb-public', 'trust', '製品 AVB 公開鍵（RSA4096）', '21mbp:${AVB_PUBLIC_DIR}/avb-release.avbpubkey', 'verified', 'keys', keys, '署名済み候補の root vbmeta 埋込み公開鍵と一致。', 'sha256:d637b5d7d0c95a5b2e0891a3bb664c1f9945e2422e503ae6f97ad67057231906', '1032'],
  ['ota-certificate', 'trust', 'Android OTA 製品署名証明書', 'trust-role:7735hs-ota', 'verified', 'keys', ota, 'OTA パッケージの公開証明書 SHA-256。', 'sha256:7e0b9ffd7f423b8967ceadd810fdcd85c8ff908e25c23d1c7a6663667f946327'],
  ['apk-apex-roles', 'trust', '製品 APK / APEX の署名ロール', 'trust-role:7735hs-apk-apex', 'approved', 'keys', keys, 'APK、APEX コンテナ、ペイロード署名を分けて扱う。'],
  ['21mbp-signer', 'service', '21mbp 製品署名経路', '21mbp:${PRODUCT_SIGNING_DIR}', 'observed', 'sign', signerRef, 'AVB 製品鍵は Keychain で扱う。ここには鍵の参照情報と公開指紋のみを保持。'],
  ['target-files-unsigned', 'artifact', '初回候補の AOSP 出力 target-files', 'gad:${AOSP_REUSE_ROOT}/generic-cp2a-user-4734f8d7/output/target/product/Generic_x86_64/obj/PACKAGING/target_files_intermediates/lineage_Generic_x86_64_awai_ab-target_files.zip', 'build-recorded', 'build', ota, '元のビルド出力。ハッシュは当時の build ログの観測で、再使用時に再照合する。', 'sha256:1286f3a1615efcf824de0fa1faadd02bef5f6b12dad7ba06cd8a98958815a933'],
  ['target-files-prepared', 'artifact', '初回候補の整形済み署名入力', signingRoot + '/prepared-target-files.zip', 'verified', 'sign', signerRef, 'ビルド1796262941の署名器が受け取った入力。', 'sha256:1574835d8c4f883d9c0144143582c8affa3c5e54bac6878b3f173521d82dbb56'],
  ['otatools', 'artifact', '同一候補の otatools', 'gad:${AOSP_REUSE_ROOT}/generic-cp2a-user-4734f8d7/run/otatools.sha256', 'recorded', 'build', ota, '場所はハッシュ記録のパス。実行前に対応するツール ZIP と照合。'],
  ['target-files-signed', 'artifact', '製品署名済み target-files 1796262941', signingRoot + '/signed-target-files.zip', 'verified', 'sign', ota, '初回製品候補の OTA 生成入力。', 'sha256:bbff8d909692c8f9b0d7831499cb9c2e9652dea3c9ac5c18dfa86df921744366', '3605681947'],
  ['ota-full-1796262941', 'artifact', '正式署名済みフル OTA 1796262941', otaDir + '/Awai-Meiji-7735HS-1796262941-full.zip', 'verified-unpublished', 'verify', ota, 'Android ZIP・payload・ストリーミングを照合。初回候補を導入した場合、更新試験には新しい版を使用する。', 'sha256:be02db76e73430aa1e8dcaf7cee1dd1320ee9215a3395e976cc70606a2355ecd', '1251095232'],
  ['ota-manifest', 'artifact', '配信マニフェスト', otaDir + '/os-only-draft.oD8R5JKJ/ota-manifest.json', 'verified-unpublished', 'verify', 'awai-ota-draft-assets', 'ドラフトの配信メタデータ。', 'sha256:aaf5210a6aa5bdabc23caa76726261e191346d5be11bafdb11928e0e3140e259', '400'],
  ['ota-manifest-signature', 'artifact', '配信マニフェストの分離署名', otaDir + '/os-only-draft.oD8R5JKJ/ota-manifest.sig', 'verified-unpublished', 'verify', 'awai-ota-draft-assets', 'マニフェストを検証する署名データ。', 'sha256:9fa11204fd7265dfb8f578dfd30fc04d59531ec0b79e1c749bf77cac6e6c6924', '89'],
  ['manifest-signing-role', 'trust', 'OTA マニフェスト署名の役割', 'trust-role:ota-manifest-ed25519', 'verified', 'verify', 'awai-ota-draft-assets', 'Android ZIP の署名証明書とは別の配信マニフェスト署名。'],
  ['ota-draft', 'service', 'GitHub の非公開リリースドラフト', 'https://github.com/network-awai/awai-os/releases/tag/untagged-7a7c67f222781cc9e0c6', 'draft', 'verify', 'awai-ota-draft-assets', 'アップロード済み ZIP・マニフェスト・分離署名の3点を照合。'],
  ['ota-feed', 'service', '公開 OTA pilot フィード', 'https://ota.awai.network/v1/pc/pilot/Generic_x86_64/1796262941/builds.json', 'publication-pending', 'ota-publish', ota, '直近の読戻しは空配列。公開は実機受入と承認後。'],
  ['ota-next', 'artifact', '後続 OS 本体 OTA', 'artifact:7735hs/next-os-ota', 'planned', 'ota-build', ota, '初回より新しい版。署名と SHA-256 を発行後に追記。'],
  ['standard-apps-target-files', 'artifact', '標準アプリ6本入り target-files 1796277878', '21mbp:${RELEASE_ARTIFACT_ROOT}/signing/generic-a0f15189.OYvPD2Iw/six-app-product.CS3rycGv/gad-target-files.fast-verified.zip', 'unsigned-deferred', 'app-stage', 'awai-standard-apps-stage', '転送時にハッシュを照合。標準アプリを含む候補で、OS 本体先行の公開入力には使わない。', 'sha256:14210a56b3740901fa2959fa69bbf1bd7f9d7befee0d6660c3cf3a1e6e857ad7', '2883905876'],
  ['fdroid-repo', 'service', '7735HS F-Droid 配信先', 'https://ota.awai.network/v1/pc/standard-apps/fdroid/repo/', 'deferred', 'app-publish', fdroid, 'OS 本体先行計画の外。アプリ、本番インデックス、実機読戻しを別工程で追跡。'],
  ['fdroid-repo-cert', 'trust', '7735HS F-Droid リポジトリ署名証明書', 'trust-role:7735hs-fdroid-production', 'verified', 'repo-sign', '7735hs-fdroid-repository-signer-decision', '既存リポジトリ署名ベースラインと同じ公開指紋。', 'sha256:c20608ffac16c5aacbdb014586b1b9f406c1ff29b2739c1d1f1085ea8f087e4c'],
];

export const releaseResources = resources.map(([resourceId, kind, label, location, status, stageId, sourceId,
  detail, fingerprint = 'unknown', sizeBytes = 'unknown']) =>
  ({ resourceId, kind, label, location, status, stageId, sourceId, detail, fingerprint, sizeBytes }));

const usage: Record<string, Record<string, string[]>> = {
  'uefi-trust': { inspect: ['7735hs', 'comet', 'uefi-trust-role'] },
  'tpm-policy': { compute: ['gad'], test: ['tpm-fixture'], reference: ['7735hs-tpm'] },
  persist: { compute: ['gad'], test: ['state-fixture'], design: ['persist-partition'] },
  'aosp-ota': { compute: ['gad'], lock: ['gad-build-lock'], input: ['aosp-source', 'aosp-cache', 'aosp-nbd-ro'],
    output: ['aosp-nbd-rw', 'aosp-next-output'] },
  'sign-ota': { compute: ['mbp21'], lock: ['21mbp-signer'], input: ['aosp-next-output', 'otatools', 'extreme-apfs'],
    verify: ['ota-certificate', 'avb-public', 'apk-apex-roles'], output: ['ota-next'] },
  'efi-build': { compute: ['gad'], lock: ['gad-build-lock'],
    input: ['gbl-ssd', 'gbl-closure', 'gbl-source', 'avb-public', 'uefi-trust-role'], output: ['efi-signed-product'] },
  'efi-hil': { lock: ['7735hs'], test: ['efi-signed-product', '7735hs-nvme', '7735hs-tpm', 'persist-partition', 'comet'] },
  'firmware-gate': { verify: ['efi-signed-product', '7735hs', '7735hs-tpm'] },
  'nvme-install': { lock: ['7735hs'], input: ['nvme-install-media'], destination: ['7735hs-nvme'] },
  'ota-hil': { lock: ['7735hs'], test: ['ota-next', 'ota-certificate', '7735hs-nvme', 'persist-partition', 'comet'] },
  'ota-publication': { lock: ['ota-feed'], input: ['ota-next'], reference: ['ota-draft', 'ota-manifest', 'ota-manifest-signature'] },
};

export const releaseResourceUses = Object.entries(usage).flatMap(([stepId, roles]) =>
  Object.entries(roles).flatMap(([role, ids]) => ids.map(resourceId => ({
    useId: `${stepId}-${role}-${resourceId}`, stepId, role, resourceId,
  }))));

const relationships: [string, string, string][] = [
  ['aosp-cache', 'stored-on', 'aosp-nbd-ro'],
  ['aosp-nbd-ro', 'backed-by', 'extreme-apfs'],
  ['aosp-nbd-rw', 'backed-by', 'extreme-apfs'],
  ['aosp-next-output', 'stored-on', 'aosp-nbd-rw'],
  ['gbl-closure', 'stored-on', 'gbl-ssd'],
  ['gbl-ssd', 'attached-to', 'gad'],
  ['efi-reference', 'built-from', 'gbl-source'],
  ['efi-reference', 'uses', 'gbl-closure'],
  ['efi-signed-product', 'requires', 'uefi-trust-role'],
  ['nvme-install-media', 'planned-from', 'efi-signed-product'],
  ['nvme-install-media', 'planned-from', 'target-files-signed'],
  ['target-files-unsigned', 'built-from', 'aosp-source'],
  ['target-files-prepared', 'prepared-from', 'target-files-unsigned'],
  ['target-files-signed', 'signed-from', 'target-files-prepared'],
  ['target-files-signed', 'embeds', 'avb-public'],
  ['target-files-signed', 'signed-with', 'apk-apex-roles'],
  ['ota-full-1796262941', 'generated-from', 'target-files-signed'],
  ['ota-full-1796262941', 'verified-with', 'ota-certificate'],
  ['ota-manifest', 'describes', 'ota-full-1796262941'],
  ['ota-manifest-signature', 'signs', 'ota-manifest'],
  ['ota-manifest-signature', 'verified-with', 'manifest-signing-role'],
  ['ota-draft', 'contains', 'ota-full-1796262941'],
  ['ota-draft', 'contains', 'ota-manifest'],
  ['ota-draft', 'contains', 'ota-manifest-signature'],
  ['ota-next', 'planned-from', 'aosp-next-output'],
  ['ota-next', 'planned-destination', 'ota-feed'],
  ['7735hs-nvme', 'installed-in', '7735hs'],
  ['persist-partition', 'resides-on', '7735hs-nvme'],
  ['7735hs-tpm', 'installed-in', '7735hs'],
  ['comet', 'observes', '7735hs'],
  ['nvme-inspection-iso', 'inspects', '7735hs-nvme'],
  ['fdroid-repo', 'verified-with', 'fdroid-repo-cert'],
];

export const releaseResourceRelations = relationships.map(([resourceId, relationKind, relatedResourceId]) =>
  ({ relationId: `${resourceId}-${relationKind}-${relatedResourceId}`, resourceId, relationKind, relatedResourceId }));
