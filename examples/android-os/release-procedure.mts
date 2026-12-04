import { factoryInstallPolicySourceId } from './factory-install-policy.mts';
import { physicalFactorySignedSourceId, productionFullOtaSourceId, productionOtaParitySourceId } from './release-operations.mts';

export const releaseProcedureSources = [
  { sourceId: '7735hs-product-efi-design', label: '7735HS 製品 EFI・保護された NVMe 起動の実装と受入',
    publisher: 'Awai Network', revision: 'pull-request', url: 'https://github.com/network-awai/awai-os/pull/614' },
  { sourceId: 'aosp-ab-update-spec', label: 'AOSP A/B OTA とスロット成功確定',
    publisher: 'AOSP', revision: 'documentation', url: 'https://source.android.com/docs/core/ota/ab' },
  { sourceId: 'tcg-tpm-library-spec', label: 'TCG TPM 2.0 Library Specification',
    publisher: 'Trusted Computing Group', revision: '2.0', url: 'https://trustedcomputinggroup.org/resources/tpm-library-specification/' },
].map(source => ({ ...source, reviewedOn: '2026-12-04' }));

type Scope = 'artifact' | 'isolated-vm' | 'shipment-device' | 'public-https';

type Procedure = readonly [
  stepId: string, stageId: string, label: string, sourceId: string, evidenceScope: Scope,
  procedure: string, passEvidence: string, onFailure: string, requires: readonly string[],
];

const efi = '7735hs-product-efi-design';
const ota = 'awai-shipment-ota';
const ab = 'aosp-ab-update-spec';
const recovery = 'awai-shipment-product-recovery-uki-readback';
const trust = 'awai-shipment-uefi-secure-boot-specification';

const procedures: readonly Procedure[] = [
  ['pin-release', 'inputs', '出荷対象と更新ペアを固定', ota, 'artifact',
    '7735HS Mainline Generic x86_64、ソース、repo manifest、製品チャネル、初回版・更新先、ボード/GPU 条件を固定する。各成果物の不変 ID と SHA-256 を台帳に結ぶ。',
    '対象機の識別条件、初回版、更新先、ビルド入力、許容する配信先の一覧。',
    '一致しない成果物は保留し、確定した入力から準備し直す。', []],
  ['prepare-target-files', 'build', '署名前入力とツールを準備', ota, 'artifact',
    'gad の target-files・otatools を固定する。既存出力を利用するときはリビジョンと出力の整合性を検証する。',
    '生成または再利用に使った構成と ZIP・ツールの SHA-256。',
    '欠落・不整合のある出力を差し戻し、影響範囲を再生成する。', ['pin-release']],
  ['verify-transfer', 'transfer', '転送した署名入力を照合', ota, 'artifact',
    '承認済みの署名環境へ必要ファイルを転送し、同じ入力を両端で照合する。',
    '送受信のサイズ・SHA-256 が一致し、所要時間と利用した経路が記録されている。',
    '不一致のファイルを隔離し、検証済み経路で転送し直す。', ['prepare-target-files']],
  ['check-signing-authority', 'keys', '製品鍵の役割と保管を確認', 'awai-shipment-uefi-trust-custody', 'artifact',
    'UEFI PK・KEK・db、Android AVB・OTA、OS 内 APK・APEX の鍵割当を確認する。秘密鍵本体は承認済み保管先で管理し、公開情報のみ記録する。dbx は失効データとして出典を確認する。',
    '用途別の公開指紋、保管と承認の参照、dbx の更新元。',
    '用途や指紋が違う場合は署名対象を保留し、鍵割当の承認を確認する。', ['pin-release']],
  ['sign-android', 'sign', '製品 Android イメージを署名', physicalFactorySignedSourceId, 'artifact',
    '初回版と更新先の target-files を製品の APK・APEX・AVB 鍵で署名する。署名ツール・鍵の公開指紋・開始終了・再試行を記録する。',
    '署名済み target-files、イメージ、署名結果とハッシュ。',
    '失敗段階を記録し、影響のある出力のみ破棄して検証する。', ['verify-transfer', 'check-signing-authority']],
  ['verify-android', 'verify', 'Android 署名と整合性を独立検証', physicalFactorySignedSourceId, 'artifact',
    'APK・APEX の証明書、AVB 信頼ルート・vbmeta チェーン・ロールバック情報を製品の公開情報と照合する。',
    '両版のビルド識別子、公開指紋、署名・構成の照合ログ、成果物 SHA-256。',
    '取り違え・未署名・構成不整合がある版を除外する。', ['sign-android']],
  ['build-verify-efi', 'firmware', '製品 x64 EFI の生成・Authenticode 署名', efi, 'artifact',
    '保護された同一 NVMe の A/B 状態と TPM の製品バックエンドを使う構成を固定し、x64 EFI を製品 db 鍵で署名する。',
    'ソースとビルド設定、EFI ABI、署名前後の SHA-256、製品 db 証明書での独立検証、採用した署名環境。',
    'バックエンドや署名が未確定なら製品 EFI の受入を保留する。', ['check-signing-authority']],
  ['qualify-uefi', 'firmware', 'Secure Boot の登録キットと拒否対照を隔離検証', trust, 'isolated-vm',
    '隔離 UEFI で製品 db の EFI と Recovery を起動し、別署名、改変、失効対象の拒否を確認する。',
    'キットのハッシュ、PK・KEK・db の公開指紋、dbx の出典・ダイジェストと起動・拒否ログ。',
    '信頼関係や拒否条件を修正して隔離試験を繰り返す。', ['build-verify-efi']],
  ['enroll-secure-boot', 'firmware', '出荷実機の UEFI 信頼を読み戻す', trust, 'shipment-device',
    '現行 Secure Boot 状態を読み、対象機の承認済み手順で製品 PK・KEK・db と必要な dbx を登録・照合する。',
    '機体識別子、再起動後の SecureBoot=1、SetupMode=0、UEFI の各公開指紋と dbx ダイジェスト。',
    '識別や読戻しに矛盾があれば導入保留。承認済みファームウェア復旧情報を使う。', ['qualify-uefi']],
  ['verify-tpm-policy', 'firmware', 'TPM 2.0 の永続状態と書き込みポリシーを確認', 'tcg-tpm-library-spec', 'shipment-device',
    '製品設計で指定する TPM NV インデックス、公開 Name、属性、ポリシーダイジェスト、初期の下限を実機で照合する。許可された更新と拒否条件を確認する。',
    '対象実機の TPM と NV 公開情報、冷間再起動後の永続状態、製品ポリシーに基づく許可・拒否のログ。',
    '対応や永続性を確認できない場合は製品起動・更新の合格を保留する。', ['enroll-secure-boot']],
  ['prepare-recovery', 'firmware', '独立 Recovery と診断経路を準備', recovery, 'artifact',
    '内蔵 Recovery と外部 Recovery を準備し、製品 db で署名された UKI と配布イメージの対応を確認する。',
    '署名・SHA-256、起動メディア、診断の認証とログ採取条件。',
    '独立起動経路を確認できるまで実機の書き込み前工程に戻る。', ['check-signing-authority']],
  ['recovery-external', 'nvme', '外部 Recovery から出荷機を診断', recovery, 'shipment-device',
    'Secure Boot 下で外部署名済み Recovery を起動し、内蔵 NVMe が利用不能な場合の起動・認証付き診断を確認する。',
    '機体・GPU・NVMe・Secure Boot の読戻しと、内蔵データに変更なしで診断できた証跡。',
    '外部 Recovery の署名、信頼設定またはメディアを再照合する。', ['prepare-recovery', 'enroll-secure-boot']],
  ['assemble-nvme', 'nvme', 'NVMe 初回導入イメージを生成・照合', 'awai-shipment-factory-boot-state-readback', 'artifact',
    '署名済み製品 EFI、初回 Android A/B、内蔵 Recovery、同一ディスク上の保護状態シードを組み立てる。',
    'ESP/GPT とパーティション配置、初期スロット状態とバージョン床、成果物 SHA-256、隔離試験の参照。',
    'パーティション・シード・製品署名の不一致を解消する。', ['verify-android', 'build-verify-efi', 'prepare-recovery']],
  ['install-nvme', 'nvme', '出荷機の内蔵 NVMe に初回導入', factoryInstallPolicySourceId, 'shipment-device',
    '既存出荷ポリシーで承認された個体・内蔵 NVMe・製品イメージを照合して書き込み、導入メディアを外す。',
    '機体とディスク識別子、書き込み元の SHA-256、GPT/ESP と導入結果の読戻し。',
    '対象不一致なら書き込みを保留。途中失敗は Recovery から読戻して差し戻す。',
    ['assemble-nvme', 'recovery-external', 'verify-tpm-policy']],
  ['cold-boot-nvme', 'nvme', 'Secure Boot 下の NVMe 冷間起動を確認', efi, 'shipment-device',
    '内蔵 NVMe で電源断から起動し、使用 EFI、AVB、アクティブスロット、Welcome→Start→Home、GPU とネットワークを確認する。',
    '個体・時刻・ビルドとスロット、UEFI/Android 起動ログ、実画面、ネットワーク確認。',
    '署名、ESP、TPM、同一ディスク状態、AVB の段階別に切り分け、独立 Recovery から採取する。', ['install-nvme']],
  ['recovery-internal', 'nvme', '内蔵 Recovery の独立起動と復帰を確認', recovery, 'shipment-device',
    '通常 Android の両スロットに依存しない内蔵 Recovery を明示的に起動し、診断後に NVMe 通常起動へ戻る。',
    'Secure Boot 下での署名済み Recovery 起動、読取専用診断、通常起動への復帰ログ。',
    'Recovery の配置・EFI エントリと診断認証を確認する。', ['cold-boot-nvme']],
  ['package-ota', 'ota-build', 'OS フル OTA を生成・署名', productionFullOtaSourceId, 'artifact',
    '署名済み更新先 target-files から製品フル OTA を生成し、ZIP と payload に対応する署名、対象機・版・ストリーミング情報を揃える。',
    '初回版と更新先の対応、ZIP SHA-256、payload ハッシュ、署名者とメタデータ。',
    'ZIP/payload の片方でも不整合ならアップロード前に再生成する。', ['verify-android']],
  ['verify-ota', 'ota-build', '配送前に OTA の署名と実データを照合', productionOtaParitySourceId, 'artifact',
    '独立した検証環境で ZIP・payload 署名と streaming メタデータを確認し、含まれる全対象パーティションを更新先と照合する。',
    '検証ログ、ファイルサイズ、payload オフセット、パーティションごとの照合結果、最終 SHA-256。',
    '不一致品を隔離し、固定した target-files と OTA 生成手順へ戻す。', ['package-ota']],
  ['stage-ota', 'ota-canary', '同じ OTA を限定配信して初回版から確認', ota, 'shipment-device',
    '限定配信に確定済み ZIP を置く。初回版 Updater の製品チャネルと取得予定の識別子を確認し、更新前スロットとテスト用 userdata を記録する。',
    '機器からの HTTPS 応答、オファーの対象・版・ハッシュ、開始スロットとテスト用データの SHA-256。',
    '版・経路・ハッシュが違えば適用を保留する。', ['verify-ota', 'cold-boot-nvme']],
  ['apply-ota', 'ota-canary', 'update_engine の適用と再起動を確認', ab, 'shipment-device',
    'Updater から実際に取得し、update_engine が非使用スロットを更新することを確認。再起動して新しいスロット・版・AVB と userdata を照合し、起動の成功確定を読み戻す。',
    '取得・適用・再起動時間、更新前後の Fingerprint/slot、AVB、成功確定前後の状態、userdata の SHA-256。',
    '最後に安全な状態と update_engine、BootControl、Recovery のログを保存する。', ['stage-ota']],
  ['test-rollback', 'ota-canary', '中断・旧スロット復帰・禁止ロールバックを確認', efi, 'shipment-device',
    '管理された再試験で、適用中断からの復旧、成功確定前の旧スロット復帰、成功後に禁止される旧版と別署名・改変の拒否を切り分ける。TPM のロールバック下限は、起動の成功確定まで前進しないことを確認する。',
    '各試験の初期状態と結果、成功確定前後の TPM 状態、旧スロットの可用性、拒否ログ、復帰後の userdata。',
    '誤受理、復帰不能、データ消失のいずれかで公開保留。独立 Recovery でログを残す。', ['apply-ota', 'recovery-internal']],
  ['qualify-incremental-ota', 'ota-canary', '増分 OTA を出す場合は配信元ビルドごとに確認', ab, 'shipment-device',
    '増分 OTA を配布するときは宛先と対応するベースビルドを固定し、フル版と同じ機体受入を別試行で行う。',
    '正しいベースからの適用、対象外ベースの拒否、再起動後のスロットと userdata の一致。',
    '増分版だけを保留し、受入済みフル OTA を提供する。', ['test-rollback']],
  ['publish-ota', 'ota-publish', '受入済み OS OTA を本番フィードで公開', ota, 'public-https',
    '公開前の承認と受入証跡を確認し、実機受入と同じ SHA-256 の署名済み ZIP と配信メタデータを awai.network の対象フィードに出す。',
    '公開時刻、対象機・チャネル・版、ZIP SHA-256、変更前後のマニフェストと公開承認の参照。',
    '公開条件が不足した場合は限定配信に留める。', ['test-rollback']],
  ['verify-public-ota', 'ota-publish', '公開 HTTPS と端末の更新オファーを読み戻す', ota, 'public-https',
    '公開経路からフィードと ZIP を取得し、署名・ハッシュ・Range 応答を確認する。対象 7735HS の初回版から公開オファーを実測し、自動確認・適用の設定と挙動も記録する。',
    '公開 URL の応答、同一 SHA-256 と署名、対応端末のオファー、対象外ビルドの非提示、設定と実挙動の差。',
    '配信先の錯誤・検証失敗ではオファーを取り下げ、既適用端末の復旧判断は A/B と TPM 状態に基づく。', ['publish-ota']],
];

export const releaseProcedureSteps = procedures.map(
  ([stepId, stageId, label, sourceId, evidenceScope, procedure, passEvidence, onFailure]) =>
    ({ stepId, stageId, label, sourceId, evidenceScope, procedure, passEvidence, onFailure }),
);

export const releaseProcedureDependencies = procedures.flatMap(([stepId, , , , , , , , requires]) =>
  requires.map(prerequisiteId => ({
    dependencyId: `${stepId}-requires-${prerequisiteId}`, stepId, prerequisiteId,
  })),
);
