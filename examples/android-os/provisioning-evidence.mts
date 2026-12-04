const boot = 'https://linear.app/kotobalabs/issue/AWAI-3612#comment-';
const ota = 'https://linear.app/kotobalabs/issue/AWAI-3064#comment-';

export const provisioningSources = [
  { sourceId: '7735hs-control-reboot', label: 'インストーラーでの遠隔再起動の切り分け', url: boot + '6eed7627-e9dd-42dc-93b6-2e9a3b933972' },
  { sourceId: '7735hs-device-binding-attempts', label: '実機識別の再試行と TPM 定義の読戻し', url: boot + 'fd8e1de9-f797-4876-aa4f-995f298d62df' },
  { sourceId: '7735hs-efi-nvme-io', label: 'EFI NVMe I/O と低位メモリでの読戻し', url: boot + 'b53e08cd-afdd-41a6-a0ca-3d4b4715b18b' },
  { sourceId: '7735hs-product-efi-signed', label: '製品 EFI の署名と ESP 読戻し', url: boot + '1a265e94-b0fe-4644-819e-382ebdda4fcf' },
  { sourceId: '7735hs-factory-written', label: '内蔵 NVMe の書込みと GPT 読戻し', url: boot + 'fda5db74-3565-4c98-b188-c07580703d22' },
  { sourceId: '7735hs-secure-boot-active', label: 'Secure Boot の実機登録と NVMe の製品 EFI 起動', url: boot + '01654872-19c5-43dd-8df3-5d8bc2a279ca' },
  { sourceId: '7735hs-enrollment-vm', label: '隔離 VM の信頼登録と署名拒否対照', url: boot + 'e9f6de1f-30f8-4d87-9a44-3066ee78821b' },
  { sourceId: '7735hs-tpm-uninitialized', label: '実機 TPM の未初期化状態と読み取り専用診断', url: boot + '8dfaaecb-93b9-4433-9857-0dc5828986c8' },
  { sourceId: '7735hs-commission-trace', label: '製品 EFI 内の TPM コマンド・応答トレース', url: boot + 'eb88cd2d-45ea-47aa-8de3-674099304cc0' },
  { sourceId: '7735hs-ota-transport-readback', label: 'OTA ZIP の公開検証アセットの匿名・Range 読戻し', url: ota + '0c0ada85-e8e6-4f3d-9c58-236c22bd2209' },
  { sourceId: '7735hs-ota-1796368468-wired-readback', label: '1796368468 の有線 LAN 全量と Range 読戻し', url: ota + '23062caa-56ba-4b2d-b3b5-b81828a47715' },
].map(source => ({ ...source, publisher: 'Awai Network', revision: 'release-evidence' }));

type Observation = readonly [
  id: string, stepId: string, sourceId: string, scope: 'artifact' | 'isolated-vm' | 'shipment-device' | 'public-https' | 'private-wired-http',
  outcome: 'observed' | 'blocked' | 'unverified', evidence: string, resume: string,
  observedOn?: string,
];

const observations: readonly Observation[] = [
  ['installer-restart-limited', 'preflight-remote-control', '7735hs-control-reboot', 'shipment-device', 'blocked',
    '書込み用 Linux は有線応答あり。SSH 待受、xHCI/HID、Comet 電源アクセサリーなし。',
    '書込み後の再起動出口と HID をメディアの隔離試験と同型機で確認。必要時は現地対応を予約。'],
  ['uefi-direct-control', 'preflight-remote-control', '7735hs-secure-boot-active', 'shipment-device', 'observed',
    'WebRTC の黒画面から Direct H.264 に切り替えて F7 と UEFI のキー入力を確認。UEFI からの再起動を実測。',
    'OS やインストーラーでの制御可能性は別の結果を参照。'],
  ['ami-v1-binding-rejected', 'preflight-device-binding', '7735hs-device-binding-attempts', 'shipment-device', 'blocked',
    'v1 は実機の SMBIOS 照合で停止。TPM 書込み前。',
    'v2 の NVMe 名前空間 EUI と ESP 固有 GUID・LBA 範囲を含む照合へ。'],
  ['ami-v2-binding-verified', 'preflight-device-binding', '7735hs-device-binding-attempts', 'shipment-device', 'observed',
    'v2 は実機で動作。追加した識別子の組と媒体ハッシュは元証拠を参照。',
    '別機・SSD交換・GPT再生成の場合は対象を再照合。'],
  ['low-dma-gpt', 'preflight-efi-nvme-io', '7735hs-efi-nvme-io', 'shipment-device', 'observed',
    '通常バッファでは EFI_UNSUPPORTED。4 GiB 未満のページで実機 GPT を読み戻し。16 KiB 診断範囲は電源断後の読戻し成功。',
    '範囲外の耐久性と一般的な電源断パターンは別試験。'],
  ['efi-trust-vm', 'qualify-uefi', '7735hs-enrollment-vm', 'isolated-vm', 'observed',
    'VM で PK・KEK・db の登録と読戻し、署名済み EFI の実行と署名前 EFI の拒否を観測。',
    '実機の起動結果は対応する実機記録を参照。'],
  ['nvme-1796339153-written', 'install-nvme', '7735hs-factory-written', 'shipment-device', 'observed',
    '初回版 1796339153 の内蔵書込み・32 GiB 範囲の照合・GPT 検査に成功。転送開始から照合162秒。',
    '再試行前に GPT と対象版を照合し、書込み証跡がある場合は次の未確認工程から再開。'],
  ['nvme-product-efi-pcr-read', 'measure-product-pcr', '7735hs-secure-boot-active', 'shipment-device', 'observed',
    '製品 db 登録後に UEFI Active／Standard。内蔵 NVMe の製品 EFI で Secure Boot ON と PCR 4/7 完全取得を観測。',
    '次の EFI ハッシュや起動経路が変われば PCR と NV ポリシーの対応を再照合。'],
  ['tpm-policy-defined', 'define-tpm-nv', '7735hs-device-binding-attempts', 'shipment-device', 'observed',
    '0x01500020／0x01500021 の NV public policy を実機で読戻し。',
    '製品 EFI による初期値とハンドオフを別の工程で確認。'],
  ['tpm-nv-uninitialized', 'verify-tpm-policy', '7735hs-tpm-uninitialized', 'shipment-device', 'blocked',
    '製品 EFI は PRODUCT_PROVIDER_POLICY。読み取り専用診断で public policy 一致、両 NV_Read は 0x14a。診断 EFI 自身のポリシーセッションは成立。',
    '製品 EFI の最初の失敗コマンド／TPM RC を採取。既存 NV 内容と回復条件を確認してから変更を検討。'],
  ['commission-trace-host-check', 'verify-tpm-policy', '7735hs-commission-trace', 'artifact', 'observed',
    'TPM commissioning の失敗ログを追加した C ホストチェックを確認。',
    '同じトレースの x86_64 製品 EFI を隔離検証。新しい EFI で再測定してから実機で使う。'],
  ['android-cold-boot-pending', 'cold-boot-nvme', '7735hs-tpm-uninitialized', 'shipment-device', 'unverified',
    '確認した試行は Android ハンドオフ前に停止。',
    'TPM 初期値、AVB、slot A、Android UI と実機ネットワークを揃える。'],
  ['ota-delivery-byte-readback', 'preflight-ota-transport', '7735hs-ota-transport-readback', 'public-https', 'observed',
    '署名済み 1796339154 の検証用 prerelease は匿名全体取得、SHA-256 と指定 Range を照合済み。',
    '実機受入の前に正規チャネルと同一 ZIP を照合。顧客オファーの状態は公開直前に再確認。'],
  ['ota-ab-pending', 'apply-ota', '7735hs-ota-transport-readback', 'shipment-device', 'unverified',
    'この証拠セットに同一出荷機の 1796339153 A → 1796339154 B の適用記録はない。',
    'slot B、AVB、起動成功、merge 完了、テスト用 userdata の一致を実機で記録。'],
  ['ota-1796368468-lan-readback', 'preflight-ota-transport', '7735hs-ota-1796368468-wired-readback', 'private-wired-http', 'observed',
    '21mbp が GAD の署名済み ZIP 1,252,650,096 bytes を有線で読み戻した。全量・Range 等の検査は 10.66 秒。ZIP、payload、metadata の SHA-256 が一致し、payload ヘッダと properties が各 206、範囲外は 416。初回版 1796368467 の顧客フィードは空配列。',
    '同じ SHA-256 を使い、候補の HTTPS 配信と実機の Updater を各経路で確認する。', '2026-12-05'],
  ['ota-1796368468-device-pending', 'apply-ota', '7735hs-ota-1796368468-wired-readback', 'shipment-device', 'unverified',
    '初回版 1796368467 の NVMe 起動・セットアップと更新先 1796368468 の実機受入は未確認。',
    'セットアップ後に slot A とテスト用 userdata の SHA-256 を記録。更新後の版・slot B・起動成功・merge と同じデータを照合する。', '2026-12-05'],
];

export const provisioningEvidence = observations.map(
  ([observationId, stepId, sourceId, scope, outcome, evidence, resume, observedOn = '2026-12-04']) =>
    ({ observationId, stepId, sourceId, scope, outcome, evidence, resume, observedOn }),
);
