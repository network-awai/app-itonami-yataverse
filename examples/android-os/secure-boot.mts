// The objects of secure-boot-ontology.mts with the values known on 2026-12-07 (AWAI-4316), and the functions over
// them. Every row names its basis and source; 'unknown' stays 'unknown'. Public values only: certificate and file
// fingerprints, never key material or vault item references.
export const secureBootObservedOn = '2026-12-07';

export type Basis = 'observed-device' | 'observed-vm' | 'observed-host' | 'read-from-code' | 'read-from-document' | 'owner-statement' | 'unknown';
const awaiOs = 'https://github.com/network-awai/awai-os';
const gblRev = 'af00e381f9cb4475c5b91951f9d605069edfea74';
const enrollRev = 'd3299d6b';

// ---------- Sources ----------

export type Source = { sourceId: string; label: string; kind: string; ref: string; revision: string; recordedOn: string };
const src = (sourceId: string, label: string, kind: string, ref: string, revision = '', recordedOn = secureBootObservedOn): Source =>
  ({ sourceId, label, kind, ref, revision, recordedOn });

export const sources: Source[] = [
  src('gbl-linked-backend', 'GBL の起動条件（Secure Boot、AVB 鍵、TPM NV、起動状態）', 'file',
    `${awaiOs}/blob/${gblRev}/android/desktop/mainline-generic/efi/linked-backend.c`, 'af00e381'),
  src('awai-os-710', '製品 UEFI 鍵の登録（uefi-keys/）', 'pull-request', `${awaiOs}/pull/710`, enrollRev),
  src('uefi-trust-receipt', '製品 UEFI 鍵の公開証明書の受領記録（2026-12-04）', 'file',
    'gad: workspaces/codex/awai-pci-probe.mW3RTNiS/uefi-product-public-preflight/run.03Q802Oe/public-trust-receipt.json', '', '2026-12-04'),
  src('signing-custody', '署名鍵の保管と承認（signing-custody.mts）', 'file', 'examples/android-os/signing-custody.mts'),
  src('db-inventory-20261207', '製品 db v1 で署名された EFI の棚卸し（Mac と gad）', 'command',
    'Mac: osslsigncode verify -CAfile 7735hs-db-v1.pem、gad: sbverify --cert（github/wt と github/workspaces の *.efi、2026-12-07）'),
  src('ovmf-enroll-20261207', 'OVMF での登録と起動の確認', 'file', 'gad: workspaces/claude/awai-4316-uefi-enroll/vm-enroll.BtEwx9/'),
  src('unit2-enroll-20261207', '7735HS #2 の登録時の報告（fleet-server の log）', 'file', 'gad: awai-4316-fleet/live/server.log（02:33Z）'),
  src('unit2-gbl-after-enroll', '7735HS #2 の登録後の GBL の表示（Comet の映像）', 'screen', 'Chrome の Comet 画面、2026-12-07 02:43Z'),
  src('unit2-gbl-before-enroll', '7735HS #2 の登録前の GBL の表示（SECURE_BOOT_SETUP_MODE で約 67 秒ごとにリセット）', 'file',
    'examples/android-os/comet-kvm.mts（7735HS #2 の記録）'),
  src('unit2-bios-20261207', '7735HS #2 の BIOS Security 画面（Comet、owner 承認の選択肢 1 で Secure Boot を Enabled に変更）', 'screen',
    'Chrome の Comet 画面、2026-12-07'),
  src('unit2-gbl-enforcing', '7735HS #2 の BIOS 変更後の GBL の表示（AVB green、Booting kernel）', 'screen', 'Chrome の Comet 画面、2026-12-07 02:50Z 頃'),
  src('gad-dnsmasq-20261207', 'gad の PXE の dnsmasq log（7735HS #2 の DHCP 要求）', 'file', 'gad: awai-4316-fleet/live/pxe/dnsmasq.log'),
  src('gad-pxe-sbverify-20261207', 'gad の PXE で配る EFI の署名確認', 'command', 'gad: sbverify --cert db-v1.pem /srv/awai-fleet-pxe/*.efi（2026-12-07）'),
  src('bios-6600h-20261206', '6600H の BIOS 画面（読み取りのみ）', 'screen', 'device-debug-access.mts の lab-6600h BIOS 記録', '', '2026-12-06'),
  src('owner-chat-20261207', 'owner の指示と回答（2026-12-07）', 'owner-statement', 'Claude Code session b1e335ef'),
  src('shipment-gate-20261206', '出荷判定（Secure Boot 無効で出す、2026-12-06）', 'file', 'examples/android-os/shipment-gate.mts', '', '2026-12-06'),
  src('unit2-unsigned-refused', '7735HS #2 で未署名の EFI を PXE から起動（Secure Boot Violation の画面）', 'screen', 'Chrome の Comet 画面と gad の dnsmasq log、2026-12-07 03:13Z'),
  src('unit2-diag-pxe', '7735HS #2 で db 署名の読み取り専用診断を PXE から起動', 'screen', 'Chrome の Comet 画面と gad の dnsmasq log、2026-12-07 03:21Z'),
  src('awai-os-655', '製品 EFI で kernel の初期出力を残す（GBL が UEFI の framebuffer を Linux に渡す）', 'pull-request', `${awaiOs}/pull/655`),
  src('vm-pr655-20261207', 'gad の VM：V4 → PR655 の GBL → V4 を同じ TPM と変数で起動', 'file', 'gad: workspaces/claude/awai-4316-uefi-enroll/vm-pr655.r7UZR2/、vm-pr655v4.*'),
  src('owner-chat-20261207b', 'owner の指示（2026-12-07、鍵の作り直しと耐量子の確認）', 'owner-statement', 'Claude Code session b1e335ef'),
  src('nist-ir-8547', 'NIST IR 8547 量子耐性暗号への移行（最終版 2026-10-27。二次資料で確認、本文は未読）', 'spec', 'https://labs.cloudsecurityalliance.org/research/csa-research-note-nist-ir8547-pqc-transition-20261030-csa-st/'),
  src('nist-fips-204-205-208', 'FIPS 204（ML-DSA）、FIPS 205（SLH-DSA）、SP 800-208（LMS、XMSS）', 'spec', 'https://csrc.nist.gov/projects/post-quantum-cryptography'),
  src('uefi-pqc-whitepaper', 'UEFI Forum の PQC 更新の白書（Secure Boot の署名は量子計算機に弱い。ML-DSA、SLH-DSA を UEFI 2.12 へ）', 'spec', 'https://uefi.org/sites/default/files/resources/UEFI_PQC_Update_Whitepaper_Final.pdf'),
  src('libavb-algorithms', 'libavb の署名アルゴリズム（AvbAlgorithmType は SHA256/SHA512 と RSA2048/4096/8192 だけ）', 'file', 'https://android.googlesource.com/platform/external/avb/+/refs/heads/main/libavb/avb_crypto.h'),
  src('awai-os-712', 'db 鍵での EFI の署名（uefi-keys/sign-efi.py）と fleet installer の署名の記録', 'pull-request', 'https://github.com/network-awai/awai-os/pull/712'),
  src('uefi-spec-2-11', 'UEFI 2.11 Secure Boot と署名データベース', 'spec', 'https://uefi.org/specs/UEFI/2.11/32_Secure_Boot_and_Driver_Signing.html'),
];

// ---------- Keys and variables ----------

export type Key = { keyId: string; label: string; role: string; algorithm: string; certificateSha256: string; notAfter: string;
  custody: string; approval: string; status: string; basis: Basis; sourceId: string; note: string };
export const keys: Key[] = [
  { keyId: 'uefi-pk-v1', label: 'Awai OS 7735HS UEFI Secure Boot PK v1', role: 'PK', algorithm: 'rsa-2048',
    certificateSha256: '0ef3e8bfc865b3b1032ba481b824288a52fec187acfcfbed103a12ab3285221c', notAfter: '2036-12-01',
    custody: 'op-owner-vault', approval: 'owner-each-time', status: 'active', basis: 'observed-host', sourceId: 'uefi-trust-receipt',
    note: 'PK と KEK の登録データだけに使う。2026-12-07 に PK.auth と KEK.auth を署名した。' },
  { keyId: 'uefi-kek-v1', label: 'Awai OS 7735HS UEFI Secure Boot KEK v1', role: 'KEK', algorithm: 'rsa-2048',
    certificateSha256: '2af00756556a29a0cc9fc73cfbcfdcf5900b6161a19f8a8c51c7d6dcd505c195', notAfter: '2036-12-01',
    custody: 'op-owner-vault', approval: 'owner-each-time', status: 'active', basis: 'observed-host', sourceId: 'uefi-trust-receipt',
    note: 'db と dbx の更新を署名する。2026-12-07 に db.auth を署名した。dbx の追加（失効）もこの鍵。' },
  { keyId: 'uefi-db-v1', label: 'Awai OS 7735HS UEFI Secure Boot db v1', role: 'db', algorithm: 'rsa-2048',
    certificateSha256: 'f3cf86caba4898bd24346ab02a3646872da53b0c21f8d969b72214dc752284ab', notAfter: '2031-12-03',
    custody: 'op-owner-vault', approval: 'owner-each-time', status: 'active', basis: 'observed-host', sourceId: 'uefi-trust-receipt',
    note: 'EFI 実行ファイルの Authenticode 署名。この鍵の署名がある EFI は、dbx に無い限り全部ファームウェアが起動する。' },
];

export type Variable = { variableId: string; name: string; vendorGuid: string; signerKeyId: string; holds: string; sourceId: string };
export const variables: Variable[] = [
  { variableId: 'PK', name: 'PK', vendorGuid: '8be4df61-93ca-11d2-aa0d-00e098032b8c', signerKeyId: 'uefi-pk-v1',
    holds: 'プラットフォームの持ち主の証明書。登録すると Setup Mode を出る', sourceId: 'uefi-spec-2-11' },
  { variableId: 'KEK', name: 'KEK', vendorGuid: '8be4df61-93ca-11d2-aa0d-00e098032b8c', signerKeyId: 'uefi-pk-v1',
    holds: 'db と dbx の更新を許す証明書', sourceId: 'uefi-spec-2-11' },
  { variableId: 'db', name: 'db', vendorGuid: 'd719b2cb-3d3a-4596-a3bc-dad00e67656f', signerKeyId: 'uefi-kek-v1',
    holds: '起動を許す証明書またはハッシュ', sourceId: 'uefi-spec-2-11' },
  { variableId: 'dbx', name: 'dbx', vendorGuid: 'd719b2cb-3d3a-4596-a3bc-dad00e67656f', signerKeyId: 'uefi-kek-v1',
    holds: '起動を拒むハッシュまたは証明書。db より優先', sourceId: 'uefi-spec-2-11' },
];

// ---------- Boot artifacts signed with db v1 (inventory 2026-12-07) ----------

export type Artifact = { artifactId: string; fileName: string; sha256: string; kind: string; purpose: string; signerKeyId: string;
  intendedToBoot: 'ship' | 'factory' | 'service' | 'lab-only' | 'superseded' | 'unknown'; writesDisk: string; revokedInDbx: boolean;
  location: string; basis: Basis; sourceId: string };
const efi = (artifactId: string, fileName: string, sha256: string, kind: string, purpose: string,
  intendedToBoot: Artifact['intendedToBoot'], writesDisk: string, location: string): Artifact =>
  ({ artifactId, fileName, sha256, kind, purpose, signerKeyId: 'uefi-db-v1', intendedToBoot, writesDisk, revokedInDbx: false,
    location, basis: 'observed-host', sourceId: 'db-inventory-20261207' });
const mac = 'Mac', gad = 'gad', both = 'Mac と gad';
// sha256 is the first 16 hex digits read in the inventory; the full value comes from the file at the location.
export const artifacts: Artifact[] = [
  efi('factory-v4-gbl', 'BOOTX64.EFI（factory V4 の ESP）', '3050d8cf2fc1d5e4', 'gbl', '工場イメージ V4 の起動。今の出荷機の EFI', 'factory', 'no', both),
  efi('factory-v4-original', 'AWAI-FACTORY-ORIGINAL.EFI', '33eda4c50f5eeb52', 'gbl', '工場イメージの ESP にある前の版', 'superseded', 'no', both),
  efi('product-v2', 'Awai-7735HS-Product-V2.efi', '18c55973e89669f9', 'gbl', '移行用の製品 EFI v2', 'unknown', 'no', both),
  efi('pr655-product', 'Awai-7735HS-PR655-Product.efi', '1bbc87e7be3311ea', 'gbl', '起動コンソール付きの製品 EFI（PR655）', 'lab-only', 'no', both),
  efi('product-migration', 'Awai-7735HS-Product-Migration.efi', 'd5f435a1762464b5', 'gbl', 'TPM 状態の移行', 'superseded', 'tpm', both),
  efi('recovery-x64', 'Awai-7735HS-Recovery-X64.efi', '9c4e6a8ae34c8be6', 'recovery', '製品署名の Recovery UKI（2026-12-04）', 'unknown', 'nvme', gad),
  efi('recovery-1796368467', 'Awai-7735HS-1796368467-Recovery.efi', 'c363c434a60b42c9', 'recovery', 'Recovery（1796368467）', 'superseded', 'nvme', mac),
  efi('recovery-1796368467-v2', 'Awai-7735HS-1796368467-Recovery-v2.efi', 'cef97b21634eb91d', 'recovery', 'Recovery（1796368467、修正版）', 'superseded', 'nvme', mac),
  efi('recovery-lan', 'Awai-7735HS-1796368467-Recovery-LAN.efi', '08c85dc9283bdedd', 'recovery', 'LAN から書く Recovery', 'superseded', 'nvme', mac),
  efi('recovery-v6', 'Awai-7735HS-1796434513-Recovery-v6.efi', '110102a0f7df520e', 'recovery', 'Recovery v6', 'superseded', 'nvme', both),
  efi('recovery-v7', 'Awai-7735HS-1796440390-Recovery-v7.efi', 'fcd545ebfb571513', 'recovery', 'Recovery v7', 'superseded', 'nvme', mac),
  efi('recovery-v8-netconsole', 'Awai-7735HS-1796440390-Recovery-v8-netconsole.efi', '7b2ec363b3565707', 'recovery', 'netconsole 付きのデバッグ版', 'lab-only', 'nvme', mac),
  efi('recovery-v9-audit', 'Awai-7735HS-1796440390-Recovery-v9-audit.efi', '8f6bdf762b319731', 'recovery', 'audit のデバッグ版', 'lab-only', 'nvme', mac),
  efi('recovery-v10-audit2', 'Awai-7735HS-1796440390-Recovery-v10-audit2.efi', 'f09664e2fc6790f9', 'recovery', 'audit のデバッグ版 2', 'lab-only', 'nvme', mac),
  efi('recovery-v11-audit3', 'Awai-7735HS-1796440390-Recovery-v11-audit3.efi', '45aa0153a2ec88af', 'recovery', 'audit のデバッグ版 3', 'lab-only', 'nvme', mac),
  efi('recovery-v12', 'Awai-7735HS-1796450117-Recovery-v12.efi', '96f4a3f36dbce743', 'recovery', 'Recovery v12（1796450117）', 'service', 'nvme', mac),
  efi('esp-recovery', 'Awai-7735HS-ESP-Recovery.efi', '3ad00523238e5d74', 'recovery', 'ESP の 2 ファイルを戻す Recovery', 'superseded', 'esp', both),
  efi('esp-recovery-visible', 'Awai-7735HS-ESP-Recovery-Visible.efi', '4bb27ff0120d0b9d', 'recovery', 'ESP Recovery（表示付き）', 'superseded', 'esp', both),
  efi('esp-v2', 'Awai-7735HS-ESP-V2.efi', '9404497adf39ffc7', 'recovery', 'ESP Recovery v2', 'unknown', 'esp', both),
  efi('esp-low4k', 'Awai-7735HS-ESP-Low4K.efi', '907e95d6b5c4a892', 'diagnostic', 'ESP 書き込みの診断', 'lab-only', 'esp', mac),
  { ...efi('fleet-installer-db-v1', 'installer-db-v1.efi（fleet installer の UKI、gad の /srv/awai-fleet-pxe）', '70a468f70fd31835', 'installer',
    'Secure Boot 有効の機体を V4 の工場の状態に入れ直す（2026-12-07、7735HS #2）', 'factory', 'nvme', gad), sourceId: 'awai-os-712' },
  efi('product-dbx', 'Awai-7735HS-Product-Dbx.efi', '5b82977260ba1b65', 'firmware-tool', '前の EFI を dbx で失効させる', 'superseded', 'firmware', both),
  efi('dbx-v2', 'Awai-7735HS-Dbx-V2.efi', '8b8ae5db46269773', 'firmware-tool', 'dbx の追加 v2', 'unknown', 'firmware', both),
  efi('tpm-provision', 'Awai-7735HS-TPM-Provision-X64.efi', '7ec5ea84e6077871', 'firmware-tool', 'TPM NV の初期設定', 'unknown', 'tpm', mac),
  efi('tpm-provision-v1', 'Awai-7735HS-TPM-Provision-X64-v1.efi', '672f7498cd06f755', 'firmware-tool', 'TPM NV の初期設定 v1', 'superseded', 'tpm', mac),
  efi('tpm-diagnostic', 'Awai-7735HS-TPM-Diagnostic-X64.efi', '0090e4c2ce6e6af6', 'diagnostic', 'TPM の診断', 'lab-only', 'no', mac),
  efi('tpm-migration-inventory', 'Awai-7735HS-TPM-Migration-Inventory.efi', '3bbdc18973dd0df0', 'diagnostic', 'TPM 移行前の棚卸し', 'lab-only', 'no', both),
  efi('tpm-inventory-v2', 'Awai-7735HS-TPM-Inventory-v2.efi', 'e8d01009f967386b', 'diagnostic', 'TPM の棚卸し v2', 'lab-only', 'no', mac),
  efi('read-only-diagnostic', 'Awai-7735HS-Read-Only-Boot-Diagnostic.efi', '0b8b601adbda7b95', 'diagnostic', '読み取りだけの起動診断', 'service', 'no', both),
  efi('diag-v1', 'Awai-7735HS-Diag-v1.efi', '5698b1b39df6137b', 'diagnostic', '診断 v1', 'lab-only', 'no', mac),
];

// ---------- Units ----------

export type UnitState = { stateId: string; unitId: string; observedAt: string; setupMode: string; secureBoot: string; pkBytes: string;
  kekBytes: string; dbBytes: string; dbxBytes: string; biosSecureBootOption: string; biosPassword: string; method: string; basis: Basis; sourceId: string };
export const unitStates: UnitState[] = [
  { stateId: '7735hs-609d34@before-enroll', unitId: '7735hs-609d34', observedAt: '2026-12-07T02:33Z', setupMode: '1', secureBoot: '0',
    pkBytes: '0', kekBytes: '0', dbBytes: '0', dbxBytes: '0', biosSecureBootOption: 'unknown', biosPassword: 'unknown',
    method: '登録用 UKI が efivarfs を読んで fleet-server に報告', basis: 'observed-device', sourceId: 'unit2-enroll-20261207' },
  { stateId: '7735hs-609d34@after-write', unitId: '7735hs-609d34', observedAt: '2026-12-07T02:33Z', setupMode: '1', secureBoot: '0',
    pkBytes: '894', kekBytes: '896', dbBytes: '915', dbxBytes: '0', biosSecureBootOption: 'unknown', biosPassword: 'unknown',
    method: '同じ起動のうちに書いた直後に読んだ（再起動前）', basis: 'observed-device', sourceId: 'unit2-enroll-20261207' },
  { stateId: '7735hs-609d34@after-reset', unitId: '7735hs-609d34', observedAt: '2026-12-07T02:4xZ', setupMode: '0', secureBoot: '0',
    pkBytes: 'unknown', kekBytes: 'unknown', dbBytes: 'unknown', dbxBytes: 'unknown', biosSecureBootOption: 'Disabled', biosPassword: 'none',
    method: 'BIOS の Security 画面で System Mode が User、Secure Boot の項目が Disabled、管理者パスワードは未設定。GBL は SECURE_BOOT_DISABLED で拒否',
    basis: 'observed-device', sourceId: 'unit2-bios-20261207' },
  { stateId: '7735hs-609d34@enforcing', unitId: '7735hs-609d34', observedAt: '2026-12-07T02:50Z', setupMode: '0', secureBoot: '1',
    pkBytes: 'unknown', kekBytes: 'unknown', dbBytes: 'unknown', dbxBytes: 'unknown', biosSecureBootOption: 'Enabled', biosPassword: 'none',
    method: 'BIOS で Secure Boot を Enabled にして保存・リセット。GBL は Secure Boot の検査を通り、AVB の検証まで進んだ（GBL は enforcing のときだけ通す）',
    basis: 'observed-device', sourceId: 'unit2-gbl-enforcing' },
];

// ---------- Premises ----------

export type PremiseStatus = 'verified' | 'refuted' | 'assumed' | 'unverified';
export type Premise = { premiseId: string; statement: string; status: PremiseStatus; basis: Basis; evidence: string; howToVerify: string; sourceId: string };
export const premises: Premise[] = [
  { premiseId: 'gbl-requires-enforcing', statement: 'GBL は Secure Boot が有効（enforcing）でないと Android を起動しない。無効・Setup Mode・読めない時は拒否する',
    status: 'verified', basis: 'observed-device', evidence: 'linked-backend.c 43–48 行。7735HS #2 で Setup Mode のとき SECURE_BOOT_SETUP_MODE、User Mode で BIOS の項目が Disabled のとき SECURE_BOOT_DISABLED で拒否。Enabled にすると通った（2026-12-07）',
    howToVerify: '—', sourceId: 'gbl-linked-backend' },
  { premiseId: 'gbl-pins-avb-key', statement: 'GBL は 7735HS の製品 AVB 鍵だけで vbmeta を受け入れる',
    status: 'verified', basis: 'read-from-code', evidence: 'linked-backend.c の awai_avb_key_matches(awai_7735hs_release_avb_key)',
    howToVerify: '別の鍵で署名した vbmeta で拒否されることを VM で見る', sourceId: 'gbl-linked-backend' },
  { premiseId: 'gbl-tpm-rollback', statement: 'GBL は TPM NV のロールバック値に結び付いてから起動する',
    status: 'verified', basis: 'read-from-code', evidence: 'linked-backend.c の awai_tpm_nv_bind_tcg2。実機の TPM NV の値は未読',
    howToVerify: '実機の TPM NV の public area と値を読む', sourceId: 'gbl-linked-backend' },
  { premiseId: 'firmware-enforces-db', statement: 'PK を登録したファームウェアは、db の証明書で署名された EFI だけを起動する',
    status: 'verified', basis: 'observed-device', evidence: 'OVMF では Access Denied。7735HS #2（AMI）で未署名の登録用 UKI を PXE から起動すると「Secure Boot Violation / Invalid signature detected」で止まった（2026-12-07 03:13Z）。db 署名の読み取り専用診断は PXE から起動した（03:21Z）',
    howToVerify: '—', sourceId: 'unit2-unsigned-refused' },
  { premiseId: 'ami-leaves-setup-after-reset', statement: 'AMI のファームウェアは PK を書いた後、リセットで Setup Mode を出る',
    status: 'verified', basis: 'observed-device', evidence: '書いた直後は SetupMode=1 のまま。リセット後は BIOS が System Mode User を表示し、GBL の拒否が SECURE_BOOT_DISABLED に変わった',
    howToVerify: '—', sourceId: 'unit2-bios-20261207' },
  { premiseId: 'bios-secure-boot-option-on', statement: '7735HS の BIOS の Secure Boot の項目が出荷時に Enabled になっている',
    status: 'refuted', basis: 'observed-device', evidence: '7735HS #2 では Disabled だった（6600H は Enabled）。鍵を登録しても、この項目を Enabled にするまで Secure Boot は有効にならない。#2 は 2026-12-07 に Enabled に変更',
    howToVerify: '—', sourceId: 'unit2-bios-20261207' },
  { premiseId: 'bios-admin-password', statement: 'BIOS の管理者パスワードが設定され、利用者が Secure Boot を切ったり鍵を消したりできない',
    status: 'refuted', basis: 'observed-device', evidence: '7735HS #2 は未設定。手元にいる人が Secure Boot を切ったり鍵を消したりできる（GBL は拒否する側に倒れる）',
    howToVerify: '—', sourceId: 'unit2-bios-20261207' },
  { premiseId: 'db-signs-only-shipping', statement: '製品 db 鍵の署名がある EFI は、出荷機で起動してよいものだけである',
    status: 'refuted', basis: 'observed-host', evidence: '棚卸しで 29 種。デバッグ版の Recovery（netconsole、audit）、診断、TPM の初期設定、ESP の書き込み診断など、出荷機で起動させないものが含まれる',
    howToVerify: '—', sourceId: 'db-inventory-20261207' },
  { premiseId: 'dbx-empty', statement: '7735HS #2 の dbx は空である',
    status: 'verified', basis: 'observed-device', evidence: '登録の前後とも dbx=0 bytes', howToVerify: '—', sourceId: 'unit2-enroll-20261207' },
  { premiseId: 'keys-owner-approved', statement: 'PK・KEK・db の秘密鍵は owner の 1Password にだけあり、使うたびに owner が承認する',
    status: 'assumed', basis: 'owner-statement', evidence: 'signing-custody.mts（2026-12-06 の owner 決定）。2026-12-07 の PK と KEK の使用は承認画面を通った',
    howToVerify: '1Password の保管庫と共有範囲を owner が確かめる', sourceId: 'signing-custody' },
  { premiseId: 'auth-replay-setup-only', statement: '登録データ（.auth）を盗まれても、Setup Mode の機体にしか書けない',
    status: 'verified', basis: 'observed-vm', evidence: 'UEFI 仕様の時刻つき認証。OVMF で登録後の再実行は refused-not-setup-mode',
    howToVerify: '—', sourceId: 'ovmf-enroll-20261207' },
  { premiseId: 'fleet-efis-db-signed', statement: 'Secure Boot が有効な機体に PXE で配る EFI（インストーラー等）は製品 db 鍵で署名されている',
    status: 'refuted', basis: 'observed-host', evidence: 'installer.efi（fc68acccef564253）と enroll-product-v1.efi（4f271be58feb3730）は sbverify で db v1 の署名なし',
    howToVerify: '—', sourceId: 'gad-pxe-sbverify-20261207' },
  { premiseId: 'factory-v4-boots-android-enforcing', statement: 'factory V4 は Secure Boot が有効な 7735HS で Android の初回セットアップまで起動する',
    status: 'unverified', basis: 'observed-device',
    evidence: '7735HS #2：AVB green、Boot image V4、68.2 秒で Booting kernel。その後 5 分以上、画面の出力・リセット・DHCP 要求のいずれも無し。原因は未確認',
    howToVerify: 'シリアルか画面で kernel の出力を読む。Android の Ethernet の DHCP 要求、または Welcome 画面を見る', sourceId: 'unit2-gbl-enforcing' },
  { premiseId: 'gbl-passes-framebuffer', statement: 'factory V4 の GBL は UEFI の framebuffer を Linux に渡し、kernel の出力が画面に出る',
    status: 'refuted', basis: 'read-from-code',
    evidence: 'awai-os#655 は「製品の x64 GBL が framebuffer を Linux に渡す」変更で未マージ。V4 の GBL（gbl-mainline:f0b55183）はその前。7735HS #2 では Booting kernel の後に画面が変わらず、同じ機体で systemd-stub の診断 kernel は文字を出した',
    howToVerify: '—', sourceId: 'awai-os-655' },
  { premiseId: 'unsigned-refusal-unattended', statement: '未署名の EFI を拒否した機体は、人の操作なしに次の起動先へ進む',
    status: 'refuted', basis: 'observed-device', evidence: '7735HS #2 の Secure Boot Violation の画面は Ok のキー入力を待つ。Comet から Enter を送ると NVMe から起動した',
    howToVerify: '—', sourceId: 'unit2-unsigned-refused' },
  { premiseId: 'firmware-supports-pqc', statement: '7735HS の UEFI ファームウェアが耐量子の署名（ML-DSA など）で EFI と変数を検証できる',
    status: 'unverified', basis: 'read-from-document',
    evidence: 'UEFI Forum は PQC の署名を UEFI 2.12 で入れる方針（白書）。7735HS の AMI 5.24（2026-08-21）が対応するかは未確認',
    howToVerify: 'ML-DSA で署名した db と EFI を作り、OVMF と 7735HS で読み込ませる。AMI の版の仕様を確かめる', sourceId: 'uefi-pqc-whitepaper' },
  { premiseId: 'avb-supports-pqc', statement: 'AVB（libavb）が耐量子の署名で vbmeta を検証できる',
    status: 'refuted', basis: 'read-from-code', evidence: 'libavb の AvbAlgorithmType は RSA（2048/4096/8192）と SHA256/SHA512 だけ',
    howToVerify: '—', sourceId: 'libavb-algorithms' },
];

// ---------- Threats, controls ----------

export type Threat = { threatId: string; label: string; actor: string; access: string; consequence: string; sourceId: string };
export const threats: Threat[] = [
  { threatId: 'unsigned-boot', label: '別の OS や改造した起動ローダーを起動する', actor: '手元にいる人', access: 'USB か LAN', consequence: 'ディスクの読み書き、鍵の抽出', sourceId: 'uefi-spec-2-11' },
  { threatId: 'signed-tool-misuse', label: '製品署名のある診断・Recovery・デバッグ版を起動する', actor: '手元にいる人', access: 'USB か LAN と、その EFI のファイル', consequence: 'NVMe や TPM NV の書き換え、デバッグ経路の有効化', sourceId: 'db-inventory-20261207' },
  { threatId: 'firmware-reset', label: 'BIOS で Secure Boot を切る、鍵を消す', actor: '手元にいる人', access: 'キーボードと画面', consequence: '起動不能（GBL が拒否）。署名検証を外した OS の起動', sourceId: 'gbl-linked-backend' },
  { threatId: 'old-image-rollback', label: '古い版の起動イメージに戻す', actor: '手元にいる人か配信経路', access: 'ディスクか OTA', consequence: '修正済みの脆弱性の再発', sourceId: 'gbl-linked-backend' },
  { threatId: 'quantum-forgery', label: '量子計算機で RSA の秘密鍵を求め、製品署名を偽造する', actor: '十分な量子計算機を持つ者', access: '公開鍵（証明書、vbmeta）', consequence: '任意の EFI・vbmeta・OTA を信頼させる', sourceId: 'nist-ir-8547' },
  { threatId: 'key-misuse', label: '製品鍵を承認なしに使う', actor: '開発機や保管庫に入れる人', access: '1Password', consequence: '任意の EFI を信頼させる', sourceId: 'signing-custody' },
];

export type ControlState = 'in-place' | 'partial' | 'missing' | 'planned';
export type Control = { controlId: string; label: string; layer: string; enforcedBy: string; codeRef: string; requiredFor: string; state: ControlState; sourceId: string; note: string };
export const controls: Control[] = [
  { controlId: 'firmware-db-only', label: 'ファームウェアは db の証明書で署名された EFI だけを起動する', layer: 'firmware', enforcedBy: 'UEFI Secure Boot（PK・KEK・db の登録）',
    codeRef: `${awaiOs}/tree/${enrollRev}/android/desktop/pc-ab-device/uefi-keys`, requiredFor: 'ship', state: 'in-place', sourceId: 'awai-os-710',
    note: '7735HS #2 で db 署名の GBL と診断は起動し、未署名の EFI は拒否された（2026-12-07）。' },
  { controlId: 'gbl-refuses-not-enforcing', label: 'GBL は Secure Boot が有効でなければ起動しない', layer: 'bootloader', enforcedBy: 'GBL linked backend',
    codeRef: `${awaiOs}/blob/${gblRev}/android/desktop/mainline-generic/efi/linked-backend.c#L43-L48`, requiredFor: 'ship', state: 'in-place', sourceId: 'gbl-linked-backend', note: '' },
  { controlId: 'avb-key-pinned', label: 'AVB は製品の鍵で署名された vbmeta だけを受け入れる', layer: 'bootloader', enforcedBy: 'GBL + libavb',
    codeRef: `${awaiOs}/blob/${gblRev}/android/desktop/mainline-generic/efi/linked-backend.c`, requiredFor: 'ship', state: 'in-place', sourceId: 'gbl-linked-backend', note: '' },
  { controlId: 'tpm-rollback-floor', label: 'TPM NV のロールバック値より古い版を起動しない', layer: 'bootloader', enforcedBy: 'GBL + TPM 2.0 NV',
    codeRef: `${awaiOs}/blob/${gblRev}/android/desktop/mainline-generic/efi/linked-backend.c`, requiredFor: 'ship', state: 'in-place', sourceId: 'gbl-linked-backend', note: '実機の NV の値は未読。' },
  { controlId: 'dbx-revokes-non-shipping', label: '出荷機で起動させない製品署名の EFI を dbx で失効させる', layer: 'firmware', enforcedBy: 'KEK で署名した dbx の追加',
    codeRef: '', requiredFor: 'ship', state: 'missing', sourceId: 'db-inventory-20261207',
    note: '29 種のうち出荷・工場・サービス用以外。別案は db 鍵を作り直し、出荷用だけに署名すること（owner 判断）。' },
  { controlId: 'bios-locked', label: 'BIOS の管理者パスワードで Secure Boot と鍵の設定を守る', layer: 'firmware', enforcedBy: 'AMI BIOS',
    codeRef: '', requiredFor: 'ship', state: 'missing', sourceId: 'unit2-bios-20261207', note: '7735HS #2 は未設定。設定するか、保管先は owner 判断。' },
  { controlId: 'enroll-only-setup-mode', label: '登録は Setup Mode の機体にだけ書く。書いた後は読み戻して比べる', layer: 'factory', enforcedBy: 'enroll-autorun.sh',
    codeRef: `${awaiOs}/blob/${enrollRev}/android/desktop/pc-ab-device/uefi-keys/enroll-autorun.sh`, requiredFor: 'factory', state: 'in-place', sourceId: 'awai-os-710', note: '' },
  { controlId: 'key-use-owner-approved', label: '製品 UEFI 鍵は使うたびに owner が 1Password で承認する。鍵はプロセスの外に出さない', layer: 'process', enforcedBy: 'sign-request.py、db-sign.py',
    codeRef: `${awaiOs}/blob/${enrollRev}/android/desktop/pc-ab-device/uefi-keys/sign-request.py`, requiredFor: 'ship', state: 'in-place', sourceId: 'awai-os-710', note: '' },
  { controlId: 'signing-ledger', label: '製品 UEFI 鍵の署名を全部台帳に残す', layer: 'process', enforcedBy: '未定',
    codeRef: '', requiredFor: 'ship', state: 'missing', sourceId: 'signing-custody',
    note: 'OTA と AVB には delegated-sign.py の台帳がある。UEFI 鍵には無く、2026-12-04 以前の db 署名は棚卸しからしか分からない。' },
  { controlId: 'pqc-hybrid-in-owned-verifiers', label: '自分で持つ検証器（GBL、Updater、manifest の検証）で、RSA に加えて耐量子の署名も確かめる', layer: 'bootloader', enforcedBy: '未定',
    codeRef: '', requiredFor: 'later', state: 'planned', sourceId: 'nist-ir-8547',
    note: 'ファームウェアと libavb は RSA だけ。GBL・Updater・manifest の検証は自分のコードなので、先に ML-DSA か LMS を足せる。NIST IR 8547 の期限（2030 年以降は非推奨、2035 年以降は不可）より前に入れる。' },
  { controlId: 'factory-bios-secure-boot', label: '工場で BIOS の Secure Boot の項目を Enabled にし、有効になったことを読む', layer: 'factory', enforcedBy: '未定（今は Comet で手作業）',
    codeRef: '', requiredFor: 'factory', state: 'missing', sourceId: 'unit2-bios-20261207',
    note: '7735HS の出荷時の値は Disabled。鍵の登録だけでは有効にならない。' },
  { controlId: 'fleet-efis-signed', label: 'Secure Boot が有効な機体に配る EFI（インストーラー、Recovery）を製品 db 鍵で署名し、署名を台帳に残す', layer: 'factory', enforcedBy: '未定',
    codeRef: '', requiredFor: 'factory', state: 'missing', sourceId: 'gad-pxe-sbverify-20261207',
    note: '今の installer.efi は未署名。登録済みの機体には PXE から書けない。順序は「書く → 鍵を登録 → BIOS で有効」か、署名済みのインストーラーにする（owner 判断）。' },
  { controlId: 'ship-image-boots-enforced', label: '出荷イメージが Secure Boot 有効の機体で Android の初回セットアップまで起動する', layer: 'image', enforcedBy: '実機の受入',
    codeRef: '', requiredFor: 'ship', state: 'partial', sourceId: 'unit2-gbl-enforcing',
    note: 'GBL と AVB は通った。kernel に渡した後が未確認。' },
];

export type ControlPremise = { linkId: string; controlId: string; premiseId: string };
const needs = (controlId: string, ...premiseIds: string[]): ControlPremise[] =>
  premiseIds.map(premiseId => ({ linkId: `${controlId}:${premiseId}`, controlId, premiseId }));
export const controlPremises: ControlPremise[] = [
  ...needs('firmware-db-only', 'firmware-enforces-db', 'ami-leaves-setup-after-reset', 'bios-secure-boot-option-on', 'keys-owner-approved', 'db-signs-only-shipping'),
  ...needs('gbl-refuses-not-enforcing', 'gbl-requires-enforcing'),
  ...needs('avb-key-pinned', 'gbl-pins-avb-key'),
  ...needs('tpm-rollback-floor', 'gbl-tpm-rollback'),
  ...needs('dbx-revokes-non-shipping', 'dbx-empty', 'keys-owner-approved'),
  ...needs('bios-locked', 'bios-admin-password'),
  ...needs('enroll-only-setup-mode', 'auth-replay-setup-only'),
  ...needs('key-use-owner-approved', 'keys-owner-approved'),
  ...needs('factory-bios-secure-boot', 'bios-secure-boot-option-on'),
  ...needs('pqc-hybrid-in-owned-verifiers', 'firmware-supports-pqc', 'avb-supports-pqc'),
  ...needs('fleet-efis-signed', 'fleet-efis-db-signed', 'keys-owner-approved'),
  ...needs('ship-image-boots-enforced', 'factory-v4-boots-android-enforcing', 'gbl-requires-enforcing'),
];

export type Mitigation = { linkId: string; threatId: string; controlId: string };
const mitigates = (threatId: string, ...controlIds: string[]): Mitigation[] =>
  controlIds.map(controlId => ({ linkId: `${threatId}:${controlId}`, threatId, controlId }));
export const mitigations: Mitigation[] = [
  ...mitigates('unsigned-boot', 'firmware-db-only', 'gbl-refuses-not-enforcing'),
  ...mitigates('signed-tool-misuse', 'dbx-revokes-non-shipping'),
  ...mitigates('firmware-reset', 'bios-locked', 'gbl-refuses-not-enforcing', 'factory-bios-secure-boot'),
  ...mitigates('old-image-rollback', 'tpm-rollback-floor', 'avb-key-pinned'),
  ...mitigates('key-misuse', 'key-use-owner-approved', 'signing-ledger'),
  ...mitigates('quantum-forgery', 'pqc-hybrid-in-owned-verifiers'),
];

// ---------- Checks, signings, decisions ----------

export type Check = { checkId: string; controlId: string; environment: 'device' | 'vm' | 'host'; result: 'pass' | 'fail'; observedAt: string; method: string; sourceId: string };
export const checks: Check[] = [
  { checkId: 'ovmf-unsigned-refused', controlId: 'firmware-db-only', environment: 'vm', result: 'pass', observedAt: '2026-12-07',
    method: 'product-v1 を登録した OVMF で未署名の UKI が Access Denied、factory V4 の EFI は読み込まれた', sourceId: 'ovmf-enroll-20261207' },
  { checkId: 'ovmf-reenroll-refused', controlId: 'enroll-only-setup-mode', environment: 'vm', result: 'pass', observedAt: '2026-12-07',
    method: '登録後に db 署名の登録用 UKI を起動すると refused-not-setup-mode で何も書かない', sourceId: 'ovmf-enroll-20261207' },
  { checkId: 'unit2-enroll-readback', controlId: 'enroll-only-setup-mode', environment: 'device', result: 'pass', observedAt: '2026-12-07T02:33Z',
    method: 'db・KEK・PK を書いて読み戻しが一致（894・896・915 bytes）', sourceId: 'unit2-enroll-20261207' },
  { checkId: 'unit2-gbl-refused-setup', controlId: 'gbl-refuses-not-enforcing', environment: 'device', result: 'pass', observedAt: '2026-12-07',
    method: '鍵を登録する前（Setup Mode）の 7735HS #2 で GBL が SECURE_BOOT_SETUP_MODE を表示して panic、約 67 秒ごとにリセット', sourceId: 'unit2-gbl-before-enroll' },
  { checkId: 'unit2-gbl-refused-disabled', controlId: 'gbl-refuses-not-enforcing', environment: 'device', result: 'pass', observedAt: '2026-12-07',
    method: '鍵の登録後（User Mode）、BIOS の Secure Boot が Disabled の 7735HS #2 で GBL が SECURE_BOOT_DISABLED で拒否', sourceId: 'unit2-gbl-after-enroll' },
  { checkId: 'unit2-unsigned-refused', controlId: 'firmware-db-only', environment: 'device', result: 'pass', observedAt: '2026-12-07T03:13Z',
    method: '未署名の登録用 UKI（r2、deb5e7f8）を PXE で渡すと AMI が「Secure Boot Violation / Invalid signature detected」を表示し、実行しなかった（fleet-server に報告なし）', sourceId: 'unit2-unsigned-refused' },
  { checkId: 'unit2-db-signed-pxe-boots', controlId: 'firmware-db-only', environment: 'device', result: 'pass', observedAt: '2026-12-07T03:21Z',
    method: 'db 署名の読み取り専用診断（0b8b601a）を PXE で渡すと起動し、NVMe を読み取り専用にして区画を表示、PSTORE_EMPTY、DIAGNOSTIC_COMPLETE', sourceId: 'unit2-diag-pxe' },
  { checkId: 'unit2-avb-green-enforcing', controlId: 'avb-key-pinned', environment: 'device', result: 'pass', observedAt: '2026-12-07T02:50Z',
    method: 'Secure Boot 有効の 7735HS #2 で「AVB verification passed. Device is unlocked: false. Missed partitions: 0. Color: green」', sourceId: 'unit2-gbl-enforcing' },
];

export type Signing = { signingId: string; keyId: string; subject: string; subjectSha256: string; approval: 'owner-1password-prompt' | 'delegated-ledger'; signedOn: string; sourceId: string };
export const signings: Signing[] = [
  { signingId: 'pk-auth-v1', keyId: 'uefi-pk-v1', subject: 'PK.tosign（PK の登録データ）', subjectSha256: '04846c0f56cad494a1a395d360e7fce5e2092231ff0510ac2fee2f7c025b97af',
    approval: 'owner-1password-prompt', signedOn: '2026-12-07', sourceId: 'awai-os-710' },
  { signingId: 'kek-auth-v1', keyId: 'uefi-pk-v1', subject: 'KEK.tosign（KEK の登録データ）', subjectSha256: '91092be6e6c25331877c4959d3d4792b39b99a5b3e61f4fdcb5a7ca20715077b',
    approval: 'owner-1password-prompt', signedOn: '2026-12-07', sourceId: 'awai-os-710' },
  { signingId: 'db-auth-v1', keyId: 'uefi-kek-v1', subject: 'db.tosign（db の登録データ）', subjectSha256: '93d5e55fb0201e0f25e519098ad265c93533af486a28a2e1b6ef7cba6453d0f2',
    approval: 'owner-1password-prompt', signedOn: '2026-12-07', sourceId: 'awai-os-710' },
  { signingId: 'fleet-installer-db-v1', keyId: 'uefi-db-v1', subject: 'fleet installer の UKI（installer-fleet.efi、署名後 70a468f7…62ee）',
    subjectSha256: 'fc68acccef564253f17e9c121957ff27600b2dc42cb7dbc6ff2ff4dec5584250', approval: 'owner-1password-prompt', signedOn: '2026-12-07', sourceId: 'awai-os-712' },
];

export type Decision = { decisionId: string; question: string; options: string[]; state: 'pending' | 'decided'; choice: string; decidedOn: string; supersedes: string; tracker: string; sourceId: string };
export const decisions: Decision[] = [
  { decisionId: 'ship-secure-boot-off', question: '今回の出荷で Secure Boot をどうするか', options: ['無効のまま出す', '製品鍵を登録して有効にする'],
    state: 'decided', choice: '無効のまま出す', decidedOn: '2026-12-06', supersedes: '', tracker: 'AWAI-3612', sourceId: 'shipment-gate-20261206' },
  { decisionId: 'ship-secure-boot-enforced', question: '工場イメージの GBL が Setup Mode を拒否する。鍵を登録して有効にするか、無効でも起動する EFI で作り直すか',
    options: ['製品の UEFI 鍵を登録し Secure Boot を有効にする', 'Secure Boot が無効でも起動する工場用 EFI で作り直す'],
    state: 'decided', choice: '製品の UEFI 鍵を登録し Secure Boot を有効にする', decidedOn: '2026-12-07', supersedes: 'ship-secure-boot-off',
    tracker: 'AWAI-4316', sourceId: 'owner-chat-20261207' },
  { decisionId: 'production-shipments', question: '今回以降の出荷の扱い', options: ['本出荷として扱う'],
    state: 'decided', choice: '本出荷として扱う。次のサイクルまで時間がある', decidedOn: '2026-12-07', supersedes: '', tracker: 'AWAI-4316', sourceId: 'owner-chat-20261207' },
  { decisionId: 'non-shipping-signed-efis', question: '製品 db 鍵で署名済みの、出荷機で起動させない EFI をどうするか',
    options: ['KEK で dbx に追加して失効させる（機体ごとに書く）', 'db 鍵を作り直し、出荷用の EFI だけに署名して v1 を登録しない', 'そのまま（手元のファイルの管理だけ）'],
    state: 'pending', choice: '', decidedOn: '', supersedes: '', tracker: 'AWAI-4316', sourceId: 'db-inventory-20261207' },
  { decisionId: 'bios-admin-password', question: 'BIOS の管理者パスワードを設定するか、その保管先', options: ['設定して 1Password に保管', '設定しない'],
    state: 'pending', choice: '', decidedOn: '', supersedes: '', tracker: 'AWAI-4316', sourceId: 'unit2-bios-20261207' },
  { decisionId: 'key-rotation', question: '製品の UEFI 鍵などを作り直してよいか', options: ['必要であれば作り直してよい'],
    state: 'decided', choice: '必要であれば作り直してよい', decidedOn: '2026-12-07', supersedes: '', tracker: 'AWAI-4316', sourceId: 'owner-chat-20261207b' },
  { decisionId: 'factory-enforce-order', question: '工場で Secure Boot をいつ有効にするか（今の PXE のインストーラーは未署名）',
    options: ['未署名のインストーラーで書いてから鍵を登録し、BIOS で有効にする', 'インストーラーと Recovery を db 鍵で署名し、先に有効にする'],
    state: 'pending', choice: '', decidedOn: '', supersedes: '', tracker: 'AWAI-4316', sourceId: 'gad-pxe-sbverify-20261207' },
];

// ---------- Algorithms and signature uses (post-quantum standing) ----------

const rsaStatus = 'NIST IR 8547（最終版）: 2030 年より後は非推奨、2035 年より後は使用不可。鍵長によらない（二次資料による）';
export type Algorithm = { algorithmId: string; label: string; family: string; standard: string; quantumResistant: 'yes' | 'no'; nistStatus: string; basis: Basis; sourceId: string };
export const algorithms: Algorithm[] = [
  { algorithmId: 'rsa2048-sha256', label: 'RSA-2048 / SHA-256（PKCS#7、Authenticode）', family: 'rsa', standard: 'FIPS 186-5',
    quantumResistant: 'no', nistStatus: rsaStatus, basis: 'read-from-document', sourceId: 'nist-ir-8547' },
  { algorithmId: 'rsa4096-sha256', label: 'RSA-4096 / SHA-256', family: 'rsa', standard: 'FIPS 186-5',
    quantumResistant: 'no', nistStatus: rsaStatus, basis: 'read-from-document', sourceId: 'nist-ir-8547' },
  { algorithmId: 'ed25519', label: 'Ed25519', family: 'ecc', standard: 'FIPS 186-5',
    quantumResistant: 'no', nistStatus: rsaStatus.replace('鍵長によらない', '楕円曲線も同じ'), basis: 'read-from-document', sourceId: 'nist-ir-8547' },
  { algorithmId: 'ml-dsa-87', label: 'ML-DSA-87', family: 'lattice', standard: 'FIPS 204',
    quantumResistant: 'yes', nistStatus: '承認済みの耐量子署名', basis: 'read-from-document', sourceId: 'nist-fips-204-205-208' },
  { algorithmId: 'slh-dsa', label: 'SLH-DSA', family: 'hash', standard: 'FIPS 205',
    quantumResistant: 'yes', nistStatus: '承認済みの耐量子署名（状態を持たないハッシュ署名）', basis: 'read-from-document', sourceId: 'nist-fips-204-205-208' },
  { algorithmId: 'lms-sha256', label: 'LMS（SHA-256/192）', family: 'hash', standard: 'SP 800-208',
    quantumResistant: 'yes', nistStatus: '承認済み（状態を持つハッシュ署名。署名回数の管理が要る）。ファームウェアの署名向け', basis: 'read-from-document', sourceId: 'nist-fips-204-205-208' },
];

export type CryptoUse = { useId: string; label: string; layer: string; keyId: string; algorithmId: string; verifier: string;
  verifierOwner: 'vendor' | 'upstream' | 'ours'; pqcPath: string; pqcBlockedBy: string; basis: Basis; sourceId: string };
export const cryptoUses: CryptoUse[] = [
  { useId: 'uefi-pk-kek-auth', label: 'PK・KEK の登録と db・dbx の更新（時刻つき認証）', layer: 'firmware', keyId: 'uefi-pk-v1', algorithmId: 'rsa2048-sha256',
    verifier: 'AMI のファームウェア', verifierOwner: 'vendor', pqcPath: 'UEFI 2.12 の PQC 対応ファームウェアが出たら、ML-DSA の鍵で作り直す',
    pqcBlockedBy: 'firmware-supports-pqc', basis: 'observed-device', sourceId: 'awai-os-710' },
  { useId: 'uefi-db-authenticode', label: 'EFI 実行ファイルの Authenticode 署名', layer: 'firmware', keyId: 'uefi-db-v1', algorithmId: 'rsa2048-sha256',
    verifier: 'AMI のファームウェア', verifierOwner: 'vendor', pqcPath: '同上。移行期間は RSA と ML-DSA の両方で署名（UEFI の複数署名）',
    pqcBlockedBy: 'firmware-supports-pqc', basis: 'observed-device', sourceId: 'unit2-unsigned-refused' },
  { useId: 'avb-vbmeta', label: 'vbmeta の署名（AVB）', layer: 'bootloader', keyId: 'avb-release-v2', algorithmId: 'rsa4096-sha256',
    verifier: 'GBL の libavb', verifierOwner: 'upstream', pqcPath: 'GBL（自分の build）で vbmeta に別の ML-DSA 署名を足して確かめる。libavb は RSA だけ',
    pqcBlockedBy: 'avb-supports-pqc', basis: 'read-from-code', sourceId: 'libavb-algorithms' },
  { useId: 'ota-payload', label: 'OTA の payload と ZIP 全体', layer: 'update', keyId: 'ota-release', algorithmId: 'rsa4096-sha256',
    verifier: 'update_engine と Updater', verifierOwner: 'ours', pqcPath: 'Updater（自分の app）で取り込み時に ML-DSA の署名も確かめる。update_engine は RSA のまま',
    pqcBlockedBy: '', basis: 'read-from-code', sourceId: 'signing-custody' },
  { useId: 'release-manifest', label: '配信するファイルの manifest', layer: 'update', keyId: 'release-manifest-2026-12', algorithmId: 'ed25519',
    verifier: 'publish-index.py（端末は検証しない）', verifierOwner: 'ours', pqcPath: 'manifest に ML-DSA の署名を足し、端末側でも検証する',
    pqcBlockedBy: '', basis: 'read-from-code', sourceId: 'signing-custody' },
];

// ---------- Functions ----------

type QueryDefinition = {
  apiName: string; displayName: string; description: string; rid: string; version: string;
  parameters: Record<string, { dataType: { type: 'string' }; required: boolean }>; output: { type: 'string' };
};
const query = (apiName: string, uuid: string, displayName: string, description: string, parameters: string[] = []): QueryDefinition => ({
  apiName, displayName, description, rid: `ri.function-registry.main.function.${uuid}`, version: '1.0.0',
  parameters: Object.fromEntries(parameters.map(name => [name, { dataType: { type: 'string' as const }, required: true }])),
  output: { type: 'string' },
});

export const secureBootFunctions: QueryDefinition[] = [
  query('sbOpenPremises', '7d1f6a52-5d0e-4b8f-9c1d-2a8e4b7c6f01', 'Open premises', '確かめていない・否定された前提と、それに頼る制御'),
  query('sbThreatCoverage', 'b4e2c9a1-3f6d-4e7a-8b5c-1d9f0e2a3b02', 'Threat coverage', '脅威ごとに、実機で確かめた制御があるか'),
  query('sbBootableOnUnit', 'c8a3d5e7-2b1f-4c9e-a6d4-3e7f1b5c9d03', 'Bootable on unit', '機体の最新の状態で、ファームウェアが起動させる製品署名の EFI', ['unitId']),
  query('sbRevocationGaps', 'e1f7b3c9-4a2d-4f8e-b5c1-6d3a9e7f2b04', 'Revocation gaps', '出荷機で起動させないのに失効していない製品署名の EFI'),
  query('sbShipReadiness', 'f5c9e1a7-6b3d-4a2f-9e8c-7b1d4f6a3c05', 'Ship readiness', '出荷に要る制御と前提が全部そろっているか、欠けているもの'),
  query('sbPqcExposure', '2b7e4f19-6c3a-4d8e-9f1b-8a5c2e7d4f07', 'Post-quantum exposure', '耐量子でない署名の使用箇所、検証器の持ち主、移行を止めている前提'),
  query('sbUnsourcedRecords', 'a9d3f7b1-8c5e-4b6a-a2f9-5c8e1d3b7f06', 'Unsourced records', '出典が欠けた行（空であるべき）'),
];

const premiseOpen = (p: Premise) => p.status !== 'verified';

export function sbOpenPremises() {
  return premises.filter(premiseOpen).map(p => ({
    premiseId: p.premiseId, status: p.status, howToVerify: p.howToVerify,
    controls: controlPremises.filter(l => l.premiseId === p.premiseId).map(l => l.controlId),
  }));
}

const deviceVerified = (controlId: string) =>
  checks.some(c => c.controlId === controlId && c.environment === 'device' && c.result === 'pass');

export function sbThreatCoverage() {
  return threats.map(t => {
    const ids = mitigations.filter(m => m.threatId === t.threatId).map(m => m.controlId);
    const list = ids.map(id => {
      const c = controls.find(control => control.controlId === id)!;
      return { controlId: id, state: c.state, deviceVerified: deviceVerified(id) };
    });
    return { threatId: t.threatId, controls: list, covered: list.some(c => c.state === 'in-place' && c.deviceVerified) };
  });
}

// What the unit's firmware would start: in Setup Mode or with Secure Boot off, anything; enforcing, the db-signed
// artifacts that are not in dbx. Unknown state answers unknown.
export function sbBootableOnUnit(unitId: string) {
  const latest = unitStates.filter(s => s.unitId === unitId).sort((a, b) => a.observedAt.localeCompare(b.observedAt)).at(-1);
  if (!latest) return { unitId, mode: 'unknown', bootable: [] as string[] };
  if (latest.setupMode === '1' || latest.secureBoot === '0') return { unitId, mode: 'not-enforcing', bootable: ['any'] };
  if (latest.setupMode !== '0' || latest.secureBoot !== '1') return { unitId, mode: 'unknown', bootable: [] as string[] };
  return { unitId, mode: 'enforcing', bootable: artifacts.filter(a => a.signerKeyId === 'uefi-db-v1' && !a.revokedInDbx).map(a => a.artifactId) };
}

export function sbRevocationGaps() {
  return artifacts.filter(a => !a.revokedInDbx && !['ship', 'factory', 'service'].includes(a.intendedToBoot))
    .map(a => ({ artifactId: a.artifactId, intendedToBoot: a.intendedToBoot, writesDisk: a.writesDisk }));
}

export function sbShipReadiness() {
  const required = controls.filter(c => c.requiredFor === 'ship');
  const missing = required.filter(c => c.state !== 'in-place' || !deviceVerified(c.controlId)).map(c => c.controlId);
  const openPremises = [...new Set(controlPremises.filter(l => required.some(c => c.controlId === l.controlId))
    .map(l => premises.find(p => p.premiseId === l.premiseId)!).filter(premiseOpen).map(p => p.premiseId))];
  const pending = decisions.filter(d => d.state === 'pending').map(d => d.decisionId);
  return { ready: missing.length === 0 && openPremises.length === 0 && pending.length === 0, missingControls: missing, openPremises, pendingDecisions: pending };
}

export function sbPqcExposure() {
  return cryptoUses.map(u => {
    const a = algorithms.find(x => x.algorithmId === u.algorithmId)!;
    const blocker = premises.find(p => p.premiseId === u.pqcBlockedBy);
    return { useId: u.useId, algorithmId: u.algorithmId, quantumResistant: a.quantumResistant, verifierOwner: u.verifierOwner,
      blockedBy: blocker ? `${blocker.premiseId}:${blocker.status}` : '' };
  });
}

export function sbUnsourcedRecords() {
  const ids = new Set(sources.map(s => s.sourceId));
  const rows: [string, { sourceId: string }[]][] = [
    ['key', keys], ['variable', variables], ['artifact', artifacts], ['unitState', unitStates], ['premise', premises], ['threat', threats],
    ['control', controls], ['check', checks], ['signing', signings], ['decision', decisions], ['algorithm', algorithms], ['cryptoUse', cryptoUses],
  ];
  return rows.flatMap(([kind, list]) => list.filter(row => !ids.has(row.sourceId)).map(row => ({ kind, row })));
}

export const secureBootFunctionImplementations: Record<string, (...args: string[]) => unknown> = {
  sbOpenPremises, sbThreatCoverage, sbBootableOnUnit, sbRevocationGaps, sbShipReadiness, sbPqcExposure, sbUnsourcedRecords,
};
