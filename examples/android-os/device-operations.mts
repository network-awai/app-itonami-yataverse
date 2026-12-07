// The objects of device-operations-ontology.mts with what was seen on 2026-12-07 (AWAI-4316), and the functions
// over them. Every row names its basis and source; a position or value that was not seen stays 0 or 'unknown'.
export const deviceOperationsObservedOn = '2026-12-07';
const unit2 = '7735hs-609d34';
const awaiOs = 'https://github.com/network-awai/awai-os';
const ami = 'AMI Aptio 5.24、SELPV1_FP7RD9ZMM_4800_016（2026-08-21）';

export type Basis = 'observed-device' | 'observed-vm' | 'read-from-code' | 'owner-statement' | 'unknown';

export type Source = { sourceId: string; label: string; kind: string; ref: string; recordedOn: string };
const src = (sourceId: string, label: string, kind: string, ref: string, recordedOn = deviceOperationsObservedOn): Source =>
  ({ sourceId, label, kind, ref, recordedOn });
export const sources: Source[] = [
  src('comet-bios-20261207', '7735HS #2 の BIOS 設定画面（Comet の映像、キー入力はページから /api/hid/events）', 'screen', 'Chrome の Comet 画面、2026-12-07 02:46–02:49Z'),
  src('comet-bios-boot-20261207', '7735HS #2 の BIOS の Main、Advanced、Boot 画面（見ただけ）', 'screen', 'fleet-ota.mts の unit2-bios、unit2-mac、unit2-boot-order'),
  src('comet-boot-20261207', '7735HS #2 の起動画面（PXE、GBL、Secure Boot Violation、診断）', 'screen', 'Chrome の Comet 画面、2026-12-07 02:03–03:22Z'),
  src('gad-dnsmasq-20261207', 'gad の PXE の dnsmasq log', 'file', 'gad: awai-4316-fleet/live/pxe/dnsmasq.log'),
  src('gad-fleet-server-20261207', 'gad の fleet-server の log（登録用 UKI の報告）', 'file', 'gad: awai-4316-fleet/live/server.log'),
  src('vm-refuse-20261207', 'gad の VM：登録用 UKI r2 の拒否と再起動', 'file', 'gad: workspaces/claude/awai-4316-uefi-enroll/vm-refuse.R759Fy/'),
  src('vm-pr655-20261207', 'gad の VM：V4 → PR655 の GBL → V4（同じ TPM と変数）', 'file', 'gad: workspaces/claude/awai-4316-uefi-enroll/vm-pr655.r7UZR2/、vm-pr655v4.*'),
  src('awai-os-710', '製品 UEFI 鍵の登録（uefi-keys/）', 'pull-request', `${awaiOs}/pull/710`),
  src('awai-os-655', '製品 EFI で kernel の初期出力を残す', 'pull-request', `${awaiOs}/pull/655`),
  src('secure-boot-record', 'Secure Boot の前提と制御', 'file', 'examples/android-os/secure-boot.mts'),
  src('owner-chat-20261207', 'owner の指示（2026-12-07）', 'owner-statement', 'Claude Code session b1e335ef'),
  src('comet-boot-loop-20261207', '7735HS #2 の電源の入れ直し後の起動の繰り返し（Comet の映像を 0.1 秒ごとに取り込み）', 'screen', 'Chrome の Comet 画面、2026-12-07 03:37–03:47Z'),
  src('gbl-v4-source', 'V4 の GBL の source（pinned-gbl）', 'code',
    'gad: codex/awai-3064-mainline-real-build/.agent-output/awai-3612-boot-console.fcHG9kae/pinned-gbl/gbl（efi/app/main.rs:183、efi/src/ops.rs:1086–1104、efi/awai/avb-platform.c:18–27、94–140）'),
  src('vm-slot-attempts-20261207', 'gad の VM：db 署名の V4 の GBL を同じ disk・TPM・変数で 5 回起動し、毎回 awai_boot_state の slot 状態を読む', 'file',
    'gad: workspaces/claude/awai-4316-uefi-enroll/src/vm-slot-attempts.sh、vm-attempts.xMe6Kt/'),
  src('vm-pr655-order-20261207', 'gad の VM：PR655 の GBL を新しい disk と TPM で最初に起動、V4 の後に入れ直した disk で起動', 'file',
    'gad: workspaces/claude/awai-4316-uefi-enroll/src/vm-pr655-fresh.sh、vm-pr655-signed-fresh.sh、vm-pr655-reinstall.sh'),
  src('vm-android-console-20261207', 'gad の VM：V4 の GBL の後の Android を、仮想画面（virtio-vga の tty0）の 0.5〜60 秒ごとの取り込みと macOS Vision の OCR、NIC の pcap、disk の書き込み範囲で読む', 'file',
    'gad: workspaces/claude/awai-4316-uefi-enroll/src/vm-android-boot.sh、vm-android-screen.sh、vm-android-rapid.sh、vm-android-*/'),
  src('fleet-installer', 'gad の fleet installer（installer.efi = installer-fleet.efi、fc68accc…、未署名の UKI）', 'file', 'gad: awai-4316-fleet/autorun-fleet.sh、installer-fleet.sha256'),
  src('fleet-image-selinux-20261207', 'gad：factory V4（1796368467）と RC 1796450117 の super から system_a・vendor_a を lpunpack し、erofs を読み取り専用で mount して mac_permissions、mediaswcodec の seccomp、APK の署名証明書を比べた', 'file',
    'gad: workspaces/claude/awai-4316-uefi-enroll/src/mac-perm-compare.sh、mac-perm-read.sh、apk-cert.sh、macperm.kn4Hvt/'),
  src('recovery-v12-1796450117', 'Recovery v12（1796450117）：#2 専用の RAM recovery と、gad の serve-recovery.py（10.10.10.22:8772、assets-1796450117、2026-12-05 から動作中）', 'file',
    'gad: workspaces/claude/awai-3612-v2-transition.1F6zGgHW/recovery/（recovery-manifest-v12、ram-v12/root-install-nvme.sh）'),
  src('avb-key-scan-20261207', 'GBL と vbmeta に入っている AVB 公開鍵（release-avb-key.h の v1 = f514fffb…、v2 = 09689088… の 1032 byte）をバイト列で探した', 'file',
    'gad: factory-v4-BOOTX64.EFI（3050d8cf）、efi/product-v2-unsigned.efi（ec5484f7）、product-vbmeta-1796450117.img（8260438d）'),
  src('gbl-v2-source', 'v2 の GBL の source（gbl-product-v2）と VM の移行の予行', 'code',
    'gad: workspaces/claude/awai-3612-v2-transition.1F6zGgHW/efi/gbl-product-v2/gbl/efi/awai/linked-backend.c:162–173、product-v2-profile.c（old_images）、vm/rehearse.log'),
  src('vm-tpminv-20261207', 'gad の VM：製品の PK・KEK・db v1 の証明書を登録し、#2 の SMBIOS UUID と NVMe の EUI、V4 の工場 disk、swtpm で TPM inventory（e8d01009）と V4 の GBL を起動', 'file',
    'gad: workspaces/claude/awai-4316-uefi-enroll/src/vm-tpminv.sh、vm-tpminv.JwD7jD/、vm-tpminv.LLtCGP/、vm-tpminv.hSpEbF/'),
  src('inventory-v3-20261207', 'TPM inventory v3（未署名、571ac334…）：各確認の結果を出し、拒否でも hlt で止まる。source は inventory-v3.c。GBL の prebuilt LLVM で build。VM の試験用鍵で 4 通り確認', 'file',
    'gad: workspaces/claude/awai-4316-uefi-enroll/inv-v3/、src/build-inv.sh、src/vm-inv-v3.sh、vm-inv-v3.OPP6Rs/'),
  src('vm-v4p-rc-20261207', 'gad の VM：V4 の TPM の profile（product-v4-profile.c、aa5a26bf）と v2 の AVB 鍵（09689088）で build した GBL（未署名 adf5094b…）を、Recovery v12 と同じ書き方で RC 1796450117 を入れた新しい disk と新しい TPM で起動', 'file',
    'gad: workspaces/claude/awai-4316-uefi-enroll/gbl-v4p-v2key/（build.sh、build.log、v4p-unsigned.efi）、src/vm-v4p-rc.sh、src/vm-v4p-long.sh、vm-v4p-rc.vob7yO/'),
  src('vm-v4mig-20261207', 'gad の VM：V4 が commission した TPM（vm-inv-v3.OPP6Rs の写し、inventory v3 で NV24・25 の policy は da2e7aa5…）で、24/25 から 28/29 へ移す GBL（v2 の AVB 鍵、失効の対象は V4 の 234f9573 だけ、未署名 496001a8…）を、RC 1796450117 の disk で起動。dbx なし → dbx あり → 2 回目の順', 'file',
    'gad: workspaces/claude/awai-4316-uefi-enroll/gbl-v4p-v2key/v4mig-vm-profile.c（2127b117）、build-v4mig-vm.log、v4mig-vm-unsigned.efi、src/vm-v4mig.sh（b726a006）、src/authenticode.py、vm-v4mig.TXeuIV/'),
  src('gbl-tpm-policy-source', 'GBL の TPM の policy の source：tpm-nv-rollback.c:156–191（derive_boot_policy は PCR4 と PCR7 の PolicyPCR に NV_Write・NV_WriteLock の PolicyCommandCode を付け、PolicyOR でまとめる）、mainline-generic/efi/README.md の「Measured EFI replacement」（EFI を替えると PCR4/7 の policy が変わり、直接の置き換えは拒否。移行の profile は前の index の組と policy digest と前の EFI の Authenticode SHA-256 を持ち、それらが dbx に入ってから移す）', 'file',
    'gad: workspaces/claude/awai-4316-uefi-enroll/gbl-v4p-v2key/android/desktop/mainline-generic/efi/'),
  src('vm-chain-609d34-20261207', 'gad の VM：#2 の回復の全工程（V4 の commission → inventory → dbx の追加 → ESP の回復 → Recovery v13 → 移行の起動 → 2 回目）を 1 つの VM と swtpm で通した。1 回目（vm-chain-609d34.frzYE1）は VM の disk が 32 GiB で Recovery v13 の大きさの確認で止まり、2 回目（vm-chain-609d34.Ihbmkp）で全段が通った', 'file',
    'gad: workspaces/claude/awai-4316-uefi-enroll/src/vm-chain-609d34.sh、vm-chain-609d34.Ihbmkp/、rec-609d34/、dev-609d34/SHA256SUMS'),
  src('unit2-chain-device-20261207', '#2 での回復の実行（2026-12-07 08:29–08:45Z、gad の PXE と Comet）：dbx の追加 → V4 の拒否 → ESP の回復 → Recovery v13 → 移行の起動 → 2 回目の起動', 'file',
    'gad: workspaces/claude/awai-4316-uefi-enroll/dev-609d34/（device-recovery-v13-result.log、device-recovery-v13-serve.log、pxe-*.log、SHA256SUMS）、awai-4316-fleet/live/pxe/dnsmasq.log'),
  src('awai-os-713', 'db v2 の鍵、KEK 署名の db・dbx の追加、#2 の回復の工程と VM の予行、署名の台帳', 'pull-request', `${awaiOs}/pull/713`),
  src('session-transcript-20261207', 'Claude Code session b1e335ef の発言の時刻（agent の質問から owner の返事までの秒数を数えた）', 'owner-statement', 'Claude Code session b1e335ef'),
  src('linear-awai-3612', 'AWAI-3612 の Codex の記録：RC 1796450117 は #2 で Welcome まで届いた（2026-12-05、再起動後も）。1796450117 → 1796450118 の A→B OTA も機体で通った', 'issue',
    'https://linear.app/kotobalabs/issue/AWAI-3612', '2026-12-05'),
];

// ---------- Screens and items ----------

export type Screen = { screenId: string; label: string; producer: string; kind: string; parentScreenId: string; reachedBy: string;
  firmware: string; basis: Basis; sourceId: string };
const scr = (screenId: string, label: string, producer: string, kind: string, parentScreenId: string, reachedBy: string,
  sourceId: string, firmware = ami): Screen => ({ screenId, label, producer, kind, parentScreenId, reachedBy, firmware, basis: 'observed-device', sourceId });
export const screens: Screen[] = [
  scr('ami-post-pxe', 'PXE の開始（Checking Media Presence / Start PXE over IPv4 on MAC）', 'firmware', 'post', '', '電源投入か再起動。起動順の 1 番目が PXE IPv4', 'comet-boot-20261207'),
  scr('ami-boot-menu', 'F7 の起動メニュー', 'firmware', 'menu', '', 'POST 中に F7 を押し続ける（電源を入れたままの再起動で出た）', 'comet-bios-boot-20261207'),
  scr('ami-setup-main', 'BIOS 設定 Main', 'firmware', 'setup-tab', '', 'POST 中に Delete を約 0.7 秒ごとに送る', 'comet-bios-20261207'),
  scr('ami-setup-advanced', 'BIOS 設定 Advanced', 'firmware', 'setup-tab', 'ami-setup-main', 'Main から ArrowRight 1 回', 'comet-bios-boot-20261207'),
  scr('ami-setup-security', 'BIOS 設定 Security', 'firmware', 'setup-tab', 'ami-setup-main', 'Main から ArrowRight 3 回', 'comet-bios-20261207'),
  scr('ami-setup-secure-boot', 'Security の Secure Boot', 'firmware', 'setup-submenu', 'ami-setup-security', 'Security の Secure Boot で Enter', 'comet-bios-20261207'),
  scr('ami-setup-boot', 'BIOS 設定 Boot', 'firmware', 'setup-tab', 'ami-setup-main', 'タブを移動（回数は記録なし）', 'comet-bios-boot-20261207'),
  scr('ami-dialog-create-password', 'Create New Password（Administrator）', 'firmware', 'dialog', 'ami-setup-security', 'Administrator Password で Enter', 'comet-bios-20261207'),
  scr('ami-dialog-secure-boot-option', 'Secure Boot の選択（Disabled / Enabled）', 'firmware', 'dialog', 'ami-setup-secure-boot', 'Secure Boot の項目で Enter', 'comet-bios-20261207'),
  scr('ami-dialog-save-reset', '保存して再起動の確認', 'firmware', 'dialog', 'ami-setup-main', '設定画面で F4', 'comet-bios-20261207'),
  scr('ami-secure-boot-violation', 'Secure Boot Violation（Invalid signature detected. Check Secure Boot Policy in Setup）', 'firmware', 'dialog', '',
    'Secure Boot 有効の機体に未署名の EFI を渡す', 'comet-boot-20261207'),
  scr('gbl-console', 'GBL の表示（Fingerprint、AWAI_EFI_*、AVB、Booting kernel）', 'gbl', 'bootloader', '', 'NVMe の ESP の BOOTX64.EFI', 'comet-boot-20261207', 'factory V4 の GBL（gbl-mainline:f0b55183）'),
  scr('diag-readonly-console', '読み取り専用診断（READ_ONLY、NVMe の区画、PSTORE、DIAGNOSTIC_COMPLETE）', 'diagnostic', 'os-console', '', 'PXE で diag-readonly.efi', 'comet-boot-20261207', 'Awai-7735HS-Read-Only-Boot-Diagnostic.efi（0b8b601a、db v1 署名）'),
];

export type Item = { itemId: string; screenId: string; label: string; kind: 'value' | 'submenu' | 'option' | 'button' | 'text';
  position: number; opensScreenId: string; values: string; basis: Basis; sourceId: string; note: string };
const it = (itemId: string, screenId: string, label: string, kind: Item['kind'], position: number, sourceId: string,
  extra: Partial<Pick<Item, 'opensScreenId' | 'values' | 'note'>> = {}): Item =>
  ({ itemId, screenId, label, kind, position, opensScreenId: extra.opensScreenId ?? '', values: extra.values ?? '',
    basis: 'observed-device', sourceId, note: extra.note ?? '' });
export const items: Item[] = [
  it('main-bios', 'ami-setup-main', 'BIOS の版', 'value', 0, 'comet-bios-boot-20261207'),
  it('main-cpu', 'ami-setup-main', 'CPU', 'value', 0, 'comet-bios-boot-20261207'),
  it('main-memory', 'ami-setup-main', 'メモリ', 'value', 0, 'comet-bios-boot-20261207'),
  it('main-access-level', 'ami-setup-main', 'Access Level', 'value', 0, 'comet-bios-20261207'),
  it('advanced-lan-mac', 'ami-setup-advanced', 'LAN の MAC', 'value', 0, 'comet-bios-boot-20261207'),
  it('security-admin-password', 'ami-setup-security', 'Administrator Password', 'submenu', 1, 'comet-bios-20261207',
    { opensScreenId: 'ami-dialog-create-password', note: 'タブを開いた時のカーソル位置。Enter でパスワード作成の画面が開く' }),
  it('security-secure-boot', 'ami-setup-security', 'Secure Boot', 'submenu', 0, 'comet-bios-20261207',
    { opensScreenId: 'ami-setup-secure-boot', note: 'Administrator Password から ArrowDown 1 回で入った（1 回の観測。直前に送った ArrowDown 2 回の一部が効いた可能性があり、行は未確定）' }),
  it('password-dialog-cancel', 'ami-dialog-create-password', 'Escape で取り消し', 'button', 0, 'comet-bios-20261207', { note: 'Escape で何も設定せずに閉じた' }),
  it('sb-system-mode', 'ami-setup-secure-boot', 'System Mode', 'value', 0, 'comet-bios-20261207', { values: 'Setup / User' }),
  it('sb-secure-boot', 'ami-setup-secure-boot', 'Secure Boot', 'option', 1, 'comet-bios-20261207',
    { opensScreenId: 'ami-dialog-secure-boot-option', values: 'Disabled / Enabled（右に Active / Not Active）', note: 'サブメニューを開いた時のカーソル位置で Enter が効いた' }),
  it('sb-option-enabled', 'ami-dialog-secure-boot-option', 'Enabled', 'option', 2, 'comet-bios-20261207', { note: 'Disabled の下。ArrowDown 1 回、Enter' }),
  it('save-reset-yes', 'ami-dialog-save-reset', 'Yes', 'button', 1, 'comet-bios-20261207', { note: 'Enter で保存して再起動した' }),
  it('boot-option-1', 'ami-setup-boot', 'Boot Option #1', 'option', 0, 'comet-bios-boot-20261207'),
  it('boot-option-2', 'ami-setup-boot', 'Boot Option #2', 'option', 0, 'comet-bios-boot-20261207'),
  it('boot-fast-boot', 'ami-setup-boot', 'Fast Boot', 'option', 0, 'comet-bios-boot-20261207', { note: '項目が無い' }),
  it('violation-ok', 'ami-secure-boot-violation', 'Ok', 'button', 1, 'comet-boot-20261207', { note: 'キー入力を待つ。Enter で次の起動先（NVMe）へ進んだ' }),
  it('gbl-refusal', 'gbl-console', 'AWAI_EFI_REFUSED', 'text', 0, 'comet-boot-20261207', { values: 'SECURE_BOOT_SETUP_MODE / SECURE_BOOT_DISABLED' }),
  it('gbl-avb', 'gbl-console', 'AVB verification', 'text', 0, 'comet-boot-20261207'),
  it('gbl-booting-kernel', 'gbl-console', 'Booting kernel', 'text', 0, 'comet-boot-20261207'),
  it('gbl-panic', 'gbl-console', 'Fatal error! panicked at …', 'text', 0, 'comet-boot-loop-20261207',
    { note: 'Hardware triggered boot mode override の行の直後。AVB の行より前' }),
  it('diag-partitions', 'diag-readonly-console', 'NVMe の区画（PARTNAME）', 'text', 0, 'comet-boot-20261207'),
  it('diag-pstore', 'diag-readonly-console', 'PSTORE', 'text', 0, 'comet-boot-20261207'),
];

export type Reading = { readingId: string; unitId: string; itemId: string; value: string; observedAt: string; basis: Basis; sourceId: string };
const read = (readingId: string, itemId: string, value: string, observedAt: string, sourceId: string): Reading =>
  ({ readingId, unitId: unit2, itemId, value, observedAt, basis: 'observed-device', sourceId });
export const readings: Reading[] = [
  read('u2-bios', 'main-bios', ami, '2026-12-07', 'comet-bios-boot-20261207'),
  read('u2-cpu', 'main-cpu', 'AMD Ryzen 7 7735HS', '2026-12-07', 'comet-bios-boot-20261207'),
  read('u2-memory', 'main-memory', '24576 MB', '2026-12-07', 'comet-bios-boot-20261207'),
  read('u2-access-level', 'main-access-level', 'Administrator', '2026-12-07T02:47Z', 'comet-bios-20261207'),
  read('u2-mac', 'advanced-lan-mac', '0c:47:a9:60:9d:34', '2026-12-07', 'comet-bios-boot-20261207'),
  read('u2-admin-password', 'security-admin-password', '未設定（Create New Password が開いた。Escape で取り消し）', '2026-12-07T02:48:08Z', 'comet-bios-20261207'),
  read('u2-system-mode-user', 'sb-system-mode', 'User', '2026-12-07T02:48:26Z', 'comet-bios-20261207'),
  read('u2-secure-boot-disabled', 'sb-secure-boot', 'Disabled、Not Active', '2026-12-07T02:48:26Z', 'comet-bios-20261207'),
  read('u2-secure-boot-enabled', 'sb-secure-boot', 'Enabled（保存前。再起動後に有効）', '2026-12-07T02:48:48Z', 'comet-bios-20261207'),
  read('u2-boot-1', 'boot-option-1', 'PXE IPv4（Realtek）', '2026-12-07', 'comet-bios-boot-20261207'),
  read('u2-boot-2', 'boot-option-2', 'UEFI OS（YXF800E3-256GT）', '2026-12-07', 'comet-bios-boot-20261207'),
  read('u2-fast-boot', 'boot-fast-boot', '項目なし', '2026-12-07', 'comet-bios-boot-20261207'),
  read('u2-gbl-setup-mode', 'gbl-refusal', 'SECURE_BOOT_SETUP_MODE（panic、約 67 秒ごとにリセット）', '2026-12-07T02:03Z', 'comet-boot-20261207'),
  read('u2-gbl-disabled', 'gbl-refusal', 'SECURE_BOOT_DISABLED', '2026-12-07T02:4xZ', 'comet-boot-20261207'),
  read('u2-gbl-avb-green', 'gbl-avb', 'passed、unlocked: false、Missed partitions: 0、Color: green', '2026-12-07T02:50Z', 'comet-boot-20261207'),
  read('u2-gbl-kernel', 'gbl-booting-kernel', '68.2 秒で Booting kernel。その後、画面は変わらない', '2026-12-07T02:50Z', 'comet-boot-20261207'),
  read('u2-violation', 'violation-ok', 'Invalid signature detected. Check Secure Boot Policy in Setup', '2026-12-07T03:14Z', 'comet-boot-20261207'),
  read('u2-diag-partitions', 'diag-partitions', 'vbmeta_b、userdata、awai_boot_state、super、misc、persist、awai_ab_metadata、firmware、vendor_boot_a、vendor_boot_b、boot_a ほか（画面に入った分）', '2026-12-07T03:21Z', 'comet-boot-20261207'),
  read('u2-diag-pstore', 'diag-pstore', 'PSTORE_EMPTY', '2026-12-07T03:21Z', 'comet-boot-20261207'),
  read('u2-gbl-panic', 'gbl-panic', 'external/gbl+/efi/app/main.rs:183:21: called `Result::unwrap()` on an `Err` value: UnificationError(InvalidInput)。Resetting...（GBL の開始から約 6 秒。PXE の待ちを入れて約 67 秒ごとに繰り返す）',
    '2026-12-07T03:46:40Z', 'comet-boot-loop-20261207'),
];

// ---------- Procedures ----------

export type Procedure = { procedureId: string; label: string; purpose: string; preconditions: string; state: 'verified' | 'partial' | 'planned';
  needsOwner: string; changesFirmware: 'yes' | 'no'; writesDisk: 'yes' | 'no'; tracker: string; sourceId: string };
export const procedures: Procedure[] = [
  { procedureId: 'remote-reboot', label: 'Comet のキーボードで再起動する（Ctrl+Alt+Del）', purpose: 'ATX の無い Comet で、人なしに機体を再起動する',
    preconditions: 'Linux の kernel が動いていて、キーボードを受け付ける状態', state: 'partial', needsOwner: 'no', changesFirmware: 'no', writesDisk: 'no',
    tracker: 'AWAI-4316', sourceId: 'gad-dnsmasq-20261207' },
  { procedureId: 'pxe-boot-one', label: '1 台に 1 回だけ PXE で EFI を渡す', purpose: '登録用 UKI、診断、インストーラーを指定の機体にだけ渡す',
    preconditions: 'gad の一時 dnsmasq（live/pxe）が動いている。渡す EFI が /srv/awai-fleet-pxe にある', state: 'verified', needsOwner: 'no',
    changesFirmware: 'no', writesDisk: 'no', tracker: 'AWAI-4316', sourceId: 'gad-dnsmasq-20261207' },
  { procedureId: 'enter-bios-setup', label: 'BIOS の設定画面に入る', purpose: 'BIOS の状態を読む、設定を変える',
    preconditions: 'remote-reboot が効く状態か、POST 中', state: 'verified', needsOwner: 'no', changesFirmware: 'no', writesDisk: 'no',
    tracker: 'AWAI-4316', sourceId: 'comet-bios-20261207' },
  { procedureId: 'bios-enable-secure-boot', label: 'BIOS で Secure Boot を Enabled にする', purpose: '鍵を登録した機体で Secure Boot を有効にする',
    preconditions: 'System Mode が User（鍵を登録済み）。BIOS の変更の承認（2026-12-07 の選択 1）', state: 'verified', needsOwner: 'BIOS の変更の承認',
    changesFirmware: 'yes', writesDisk: 'no', tracker: 'AWAI-4316', sourceId: 'comet-bios-20261207' },
  { procedureId: 'enroll-product-keys', label: '製品 UEFI 鍵（db・KEK・PK）を登録する', purpose: 'Setup Mode の機体に製品の鍵を書く',
    preconditions: 'System Mode が Setup。pxe-boot-one で登録用 UKI を渡す', state: 'verified', needsOwner: '鍵の登録の承認', changesFirmware: 'yes', writesDisk: 'no',
    tracker: 'AWAI-4316', sourceId: 'awai-os-710' },
  { procedureId: 'check-unsigned-refused', label: '未署名の EFI が拒否されることを見る', purpose: 'ファームウェアが db 以外を起動しないことを確かめる',
    preconditions: 'Secure Boot 有効。渡す EFI は Setup Mode 以外では何も書かないもの', state: 'verified', needsOwner: 'no', changesFirmware: 'no', writesDisk: 'no',
    tracker: 'AWAI-4316', sourceId: 'comet-boot-20261207' },
  { procedureId: 'readonly-diagnostic', label: '読み取り専用診断で NVMe と pstore を読む', purpose: 'Android が画面にも LAN にも何も出さない時に、ディスクと前回の kernel の記録を読む',
    preconditions: 'db 署名の診断 EFI。pxe-boot-one', state: 'partial', needsOwner: 'no', changesFirmware: 'no', writesDisk: 'no', tracker: 'AWAI-4316', sourceId: 'comet-boot-20261207' },
  { procedureId: 'kernel-console-gbl', label: 'framebuffer を渡す V4 互換の GBL で、Android の kernel の出力を画面で読む',
    purpose: 'Booting kernel の後に何が起きているかを読む', preconditions: 'TPM の index を作ったのが #655 の GBL であること（tpm-bound-to-first-gbl）。V4 で起動した機体（#2）は TPM の clear が要る（BIOS の変更、owner の承認）。slot a の試行が残っている（Android が成功を記録しないと、1 回の入れ直しで 3 回まで）。V4 と同じ区画・TPM の設定で、#655 の framebuffer の変更を入れた GBL。VM で V4 の disk を green で起動。db 鍵の署名（owner の承認）',
    state: 'planned', needsOwner: 'db 鍵での署名の承認', changesFirmware: 'no', writesDisk: 'no', tracker: 'AWAI-4316', sourceId: 'vm-pr655-20261207' },
  { procedureId: 'reinstall-signed-installer', label: 'db 署名の fleet installer で 1 台を入れ直す', purpose: 'Secure Boot 有効の機体を V4 の工場の状態（slot a の試行 0 回）に戻す',
    preconditions: 'installer.efi（fc68accc…）に db 鍵で署名（owner の承認）。その機体のディスクの書き換えの承認。gad の fleet-server（:8777）と V4 の factory image',
    state: 'verified', needsOwner: 'db 鍵での installer の署名と、ディスクの書き換えの承認', changesFirmware: 'no', writesDisk: 'yes', tracker: 'AWAI-4316', sourceId: 'fleet-installer' },
  { procedureId: 'rekey-db-v2', label: 'db 鍵を作り直し、出荷用の EFI だけに署名して登録し直す', purpose: '出荷機で起動させない製品署名の EFI（29 種）を信頼しない',
    preconditions: '鍵の作り直しは owner が許可（2026-12-07）。BIOS で鍵を消して Setup Mode に戻す手順は画面を見ていない', state: 'planned',
    needsOwner: '新しい鍵の 1Password での生成と署名の承認', changesFirmware: 'yes', writesDisk: 'no', tracker: 'AWAI-4316', sourceId: 'owner-chat-20261207' },
  { procedureId: 'tpm-nv-inventory', label: 'TPM の NV index（0x01500024〜2B）の公開情報を読む',
    purpose: 'v2 の GBL が #2 の TPM を受け付けるか（0x01500026〜29 の有無）を、書かずに確かめる',
    preconditions: 'Awai-7735HS-TPM-Inventory-v2.efi（e8d01009、db v1 の署名を確認。署名を外すと inventory.c から作った未署名の c221efee と PE の CheckSum 以外は同じ）。TPM2_NV_ReadPublic だけを送り、終わると hlt で止まる（戻すには人の電源の入れ直し）。拒否すると戻り、firmware は次の起動先（NVMe）に進んで GBL の試行を使う。gad の dnsmasq に dhcp-boot=tag:tpminv,tpm-inventory-v2.efi',
    state: 'partial', needsOwner: 'no', changesFirmware: 'no', writesDisk: 'no', tracker: 'AWAI-4316', sourceId: 'gad-dnsmasq-20261207' },
  { procedureId: 'restore-rc-1796450117', label: '#2 を RC 1796450117（機体で Welcome まで届いた版）に戻す',
    purpose: 'fleet の V4 の工場イメージでは Android が起動しないので、AWAI-3612 で Welcome と A→B OTA が通った版で #2 の OTA の検証を続ける',
    preconditions: 'ESP の GBL を v2（Awai-7735HS-Product-V2.efi、18c55973、db 署名済み。署名を外すと未署名の ec5484f7 と PE の CheckSum 以外は同じ）にする。今の V4 の GBL（3050d8cf）は v1 の AVB 鍵だけを持ち、RC の vbmeta（v2 の鍵）を検証できない（v4-gbl-lacks-v2-avb-key）。v2 の GBL の TPM の設定は source 0x01500026/27・enrolled 0x01500028/29、V4 は source 0x01500024/25・enrolled 0x01500026/27。v2 の GBL は前の EFI 3 つ（234f9573… = 今の V4 の GBL の Authenticode digest、2010dafe…、546b88a7…）が dbx に無いと毎回 PRODUCT_PROVIDER_POLICY で拒否する（v2-gbl-needs-dbx-predecessors）。#2 の dbx は空（2026-12-07 の登録の前後）なので、KEK で署名した dbx の追加（firmware の変更、owner の承認）が先に要る。追加すると #2 では V4 の GBL（fleet の工場イメージ）が起動しなくなる。dbx の追加の auth は 2 つとも既にあり、KEK v1 の証明書を含む（gad：awai-3612-esp-recovery.LpbXqiAs/production-dbx.auth、awai-3612-v2-transition/dbx/Awai-7735HS-Dbx-V2/append.auth）。2026-12-07 の fleet の入れ直しの後の #2 の TPM を v2 の GBL が受け付けるかも未確認。Recovery v12（96f4a3f3、db 署名済み = 未署名の 590925ed）は #2 専用（SMBIOS E17C4588…609D20、NVMe の EUI、disk GUID DE8E770F）で、ESP と TPM は書かない。ディスクの書き換えの承認',
    state: 'planned', needsOwner: 'dbx の追加（V4 の GBL の失効）とディスクの書き換えの承認', changesFirmware: 'yes', writesDisk: 'yes', tracker: 'AWAI-4316', sourceId: 'recovery-v12-1796450117' },
  { procedureId: 'recover-unit2-v4-migration', label: '#2 の TPM を clear せずに、V4 の index を移す GBL で RC 1796450117 に戻す',
    purpose: 'V4 の工場イメージで止まっている #2 を、TPM の clear（BIOS の変更）なしで、Welcome と A→B OTA が通った RC に戻す',
    preconditions: '工程は AwaiOpProcess（opNextActions で次にやることを引く）。4 つの EFI は db v2 で署名済み（dev-609d34/SHA256SUMS）。VM の予行は全段が通った（vm-chain-609d34-20261207）。機体での実行は owner が承認（2026-12-07 08:28Z）。dbx の追加の後、#2 は V4 の GBL では起動しない',
    state: 'verified', needsOwner: '署名と機体での実行の承認（AwaiOpGate、2026-12-07 にすべて済み）。db v1 の失効は未承認', changesFirmware: 'yes', writesDisk: 'yes', tracker: 'AWAI-4316', sourceId: 'unit2-chain-device-20261207' },
];

export type Step = { stepId: string; procedureId: string; seq: number; actor: 'comet-hid' | 'comet-video' | 'gad' | 'firmware' | 'unit' | 'operator';
  screenId: string; itemId: string; instruction: string; input: string; expect: string; onFailure: string; state: 'verified' | 'unverified'; basis: Basis; sourceId: string };
const steps_ = (procedureId: string, sourceId: string, rows: [Step['actor'], string, string, string, string, string, string, Step['state']?][]): Step[] =>
  rows.map(([actor, screenId, itemId, instruction, input, expect, onFailure, state = 'verified'], i) => ({
    stepId: `${procedureId}-${i + 1}`, procedureId, seq: i + 1, actor, screenId, itemId, instruction, input, expect, onFailure, state,
    basis: state === 'verified' ? 'observed-device' : 'unknown', sourceId,
  }));
const cad = 'POST /api/hid/events/send_shortcut?keys=ControlLeft,AltLeft,Delete';
const key = (k: string) => `POST /api/hid/events/send_key?key=${k}`;
export const steps: Step[] = [
  ...steps_('remote-reboot', 'gad-dnsmasq-20261207', [
    ['comet-hid', '', '', '30 秒ごとに Ctrl+Alt+Del を送る。GET /api/hid の keyboard.online も見る', cad, 'gad の dnsmasq log にこの MAC の DHCPDISCOVER が出る',
      'kernel の開始から約 5 分より前は効かなかった。送り続ける。10 分で出なければ人が電源を入れ直す'],
    ['gad', '', '', 'DHCPDISCOVER を見たら送るのを止める', 'clearInterval', '再起動した', ''],
  ]),
  ...steps_('pxe-boot-one', 'gad-dnsmasq-20261207', [
    ['gad', '', '', 'pxe.hosts をその機体の tag にする', '<mac>,set:<tag>,10.10.10.99（tag は enroll か diag）', 'dnsmasq.conf に dhcp-boot=tag:<tag>,<file> がある', 'tag の行が無ければ追加し dnsmasq を再起動'],
    ['gad', '', '', 'dnsmasq に読み直させる', 'kill -HUP <dnsmasq の pid>', 'log に read /srv/awai-fleet-pxe/pxe.hosts', ''],
    ['comet-hid', '', '', '機体を再起動する（remote-reboot）', cad, 'DHCPDISCOVER → bootfile-name <file>', ''],
    ['gad', '', '', 'TFTP で送り終えるまで待つ', 'log の sent /srv/awai-fleet-pxe/<file>', '送信の行が出る',
      '送る前に ignore に戻すと DHCPREQUEST が無視され、NVMe から起動する（2026-12-07 03:20Z に 1 回起きた）'],
    ['gad', '', '', 'pxe.hosts を ignore に戻し、読み直させる', '<mac>,ignore と kill -HUP', '次の起動は NVMe から', ''],
  ]),
  ...steps_('enter-bios-setup', 'comet-bios-20261207', [
    ['comet-hid', '', '', '機体を再起動する（remote-reboot）', cad, 'POST が始まる', ''],
    ['comet-hid', 'ami-setup-main', '', 'Delete を約 0.7 秒ごとに送る', key('Delete'), 'Main 画面と Access Level: Administrator', ''],
    ['comet-hid', 'ami-setup-main', '', 'Delete を止める', '', '', ''],
  ]),
  ...steps_('bios-enable-secure-boot', 'comet-bios-20261207', [
    ['comet-hid', 'ami-setup-security', '', 'ArrowRight を 3 回、1 回ずつ画面を見て送る', key('ArrowRight'), 'Security タブ', ''],
    ['comet-hid', 'ami-setup-security', 'security-secure-boot', 'ArrowDown を 1 回ずつ送り、Secure Boot を選ぶ', key('ArrowDown'), 'Secure Boot の行が選ばれる',
      'まとめて送ると取りこぼし、Administrator Password で Enter が押されて Create New Password が開いた。Escape で閉じる。パスワードは決して入れない'],
    ['comet-hid', 'ami-setup-secure-boot', 'security-secure-boot', 'Enter', key('Enter'), 'System Mode と Secure Boot [Disabled] Not Active', ''],
    ['comet-hid', 'ami-dialog-secure-boot-option', 'sb-secure-boot', 'Secure Boot の項目で Enter', key('Enter'), 'Disabled / Enabled の選択', ''],
    ['comet-hid', 'ami-dialog-secure-boot-option', 'sb-option-enabled', 'ArrowDown 1 回、Enter', `${key('ArrowDown')} → ${key('Enter')}`, 'Secure Boot [Enabled]', ''],
    ['comet-hid', 'ami-dialog-save-reset', 'save-reset-yes', 'F4、確認で Enter', `${key('F4')} → ${key('Enter')}`, '再起動', ''],
    ['comet-video', 'gbl-console', 'gbl-avb', 'GBL の表示を読む', '', 'AVB verification passed、Color: green', 'SECURE_BOOT_DISABLED なら設定が保存されていない'],
  ]),
  ...steps_('enroll-product-keys', 'awai-os-710', [
    ['gad', '', '', 'pxe-boot-one で enroll-product-v1.efi（r2、deb5e7f8）を渡す', 'tag enroll', '', ''],
    ['unit', '', '', '登録用 UKI が SetupMode と auth ファイルの SHA-256 を確かめ、db・KEK・PK の順に書いて読み戻す', '', 'fleet-server に uefi-enrolled-db、-KEK、-PK、done', '拒否は uefi-refused-* を報告して再起動（r2 から）'],
    ['gad', '', '', 'done を見たら pxe.hosts を ignore に戻す', '', '', ''],
    ['comet-hid', '', '', 'enter-bios-setup → Security → Secure Boot で System Mode が User と読む', '', 'System Mode: User', 'AMI は書いた直後は SetupMode=1 のまま。リセット後に User'],
  ]),
  ...steps_('check-unsigned-refused', 'comet-boot-20261207', [
    ['gad', '', '', 'pxe-boot-one で未署名の EFI を渡す（登録用 UKI。Setup Mode 以外では何も書かない）', 'tag enroll', '', ''],
    ['comet-video', 'ami-secure-boot-violation', 'violation-ok', 'Secure Boot Violation の画面を読む', '', 'Invalid signature detected', 'fleet-server に uefi- の報告が来たら拒否されていない'],
    ['comet-hid', 'ami-secure-boot-violation', 'violation-ok', 'Enter で閉じる', key('Enter'), 'NVMe から起動', 'Enter を送らないと止まったまま'],
  ]),
  ...steps_('readonly-diagnostic', 'comet-boot-20261207', [
    ['gad', '', '', 'pxe-boot-one で diag-readonly.efi を渡す', 'tag diag', '', ''],
    ['comet-video', 'diag-readonly-console', 'diag-partitions', '画面を読む', '', 'READ_ONLY、区画、PSTORE、DIAGNOSTIC_COMPLETE', ''],
    ['operator', 'diag-readonly-console', '', '人が電源を入れ直して NVMe に戻す', '電源ボタン', 'PXE は ignore なので NVMe から起動',
      '診断は Ctrl+Alt+Del で再起動しない（2026-12-07 03:34Z、4 回。Comet の /api/hid の keyboard.online が false）。診断の前に、戻し方を用意してから渡す'],
  ]),
  ...steps_('kernel-console-gbl', 'vm-pr655-order-20261207', [
    ['gad', '', '', 'db 署名済みの #655 の GBL（Awai-7735HS-PR655-Product.efi、1bbc87e7）を使う。新しい disk と TPM で最初に起動すれば green（VM で 2 回）', '', 'AWAI_EFI_KERNEL_CONSOLE frame buffer available',
      'V4 が TPM の index を作った後では SLOT_STORAGE か PRODUCT_PROVIDER_POLICY で拒否（tpm-bound-to-first-gbl）', 'unverified'],
    ['comet-hid', '', '', 'BIOS で TPM を clear する（項目の場所は未読）', '', 'TPM の index が消える', 'BIOS の変更。owner の承認が要る', 'unverified'],
    ['gad', '', '', '工場イメージの ESP の BOOTX64.EFI を 1bbc87e7 に替えた image と、その digest を持つ installer を作り、installer を db 鍵で署名する', 'uefi-keys/sign-efi.py（owner の承認）', '', '', 'unverified'],
    ['gad', '', '', 'reinstall-signed-installer の流れで入れ直す', 'tag install', 'readback-verified、done', '', 'unverified'],
    ['comet-video', 'gbl-console', '', 'GBL の後の kernel の出力を Comet で読む', '', 'Linux の console の文字が画面に出る', '', 'unverified'],
  ]),
  ...steps_('reinstall-signed-installer', 'fleet-installer', [
    ['operator', '', '', 'owner の承認で installer.efi に db 鍵で署名する', 'uefi-keys/sign-efi.py（1Password の承認画面）', 'sbverify --cert db-v1.pem で Signature verification OK',
      '1Password の承認が無いと op が待ち続ける（2026-12-07 の 1 回目は 5 分で打ち切り）'],
    ['gad', '', '', '署名した installer を /srv/awai-fleet-pxe/installer-db-v1.efi に置き、dnsmasq.conf に dhcp-boot=tag:install,installer-db-v1.efi を足して dnsmasq を起動し直す', '', 'fleet-server（:8777）が動いている', ''],
    ['gad', '', '', 'pxe.hosts を <mac>,set:install,10.10.10.99 にする（GBL の panic の繰り返し中は、次の PXE の試行で来る）', '', 'sent /srv/awai-fleet-pxe/installer-db-v1.efi', ''],
    ['unit', '', '', 'installer が登録し、ディスクを V4 の工場イメージで書き換えて読み戻す', '', 'registered、existing-device-guid-rewrite、writing、readback-verified、done、rebooting（約 4.5 分）', ''],
    ['gad', '', '', 'fleet-server が done で pxe.hosts を <mac>,ignore に戻す', '', 'pxe.hosts が ignore', '戻らなければ手で ignore にして kill -HUP'],
    ['comet-video', 'gbl-console', 'gbl-avb', 'GBL の表示を読む', '', 'AVB verification passed、Booting kernel', '入れ直しの後も、Android が成功を記録しない限り slot a は 3 回で止まる'],
  ]),
  ...steps_('tpm-nv-inventory', 'gad-dnsmasq-20261207', [
    ['operator', '', '', 'inventory v3（Awai-7735HS-TPM-Inventory-v3-unsigned.efi、571ac334…）に db 鍵で署名する（owner の承認）。v2（e8d01009）は #2 で何も出さずに戻るので使わない', 'uefi-keys/sign-efi.py', 'db v1 で verify OK',
      'VM（試験用の鍵）：新しい TPM で全 index を読んで HALT、照合が合わない時は CHECK_* を出して REFUSED、HALT（NVMe に進まない）、V4 の commission の後は NV24・25 だけ', 'unverified'],
    ['comet-video', '', '', 'Comet のページで video を 0.2 秒ごとに canvas に取り込み、変わった frame だけ残し始める（再起動の前に）', '', '取り込みが動いている',
      '2026-12-07 05:35 は取り込みを始める前に inventory の画面が流れ、拒否の理由を読めなかった', 'unverified'],
    ['gad', '', '', 'pxe-boot-one で tag tpminv を使い、remote-reboot する', 'tag tpminv', 'sent /srv/awai-fleet-pxe/tpm-inventory-v2.efi', ''],
    ['comet-video', '', '', '画面を読む', '', 'AWAI_TPM_MIGRATION_PREFLIGHT_SECURE_BOOT_ON、NV24〜NV2B の policy digest か NV_ABSENT、AWAI_TPM_MIGRATION_PREFLIGHT_DONE',
      'AWAI_TPM_PREFLIGHT_REFUSED なら firmware が NVMe に進み、GBL の試行を 1 回以上使う', 'unverified'],
    ['operator', '', '', '人が電源を入れ直して NVMe に戻す', '電源ボタン', '', '', 'unverified'],
  ]),
  ...steps_('restore-rc-1796450117', 'recovery-v12-1796450117', [
    ['operator', '', '', 'dbx に 234f9573…、2010dafe…、546b88a7… を KEK で署名して追加する（owner の承認。#2 で V4 の GBL が失効する）', 'Awai-7735HS-Product-Dbx.efi（5b829772、auth は 234f9573・2010dafe）と Awai-7735HS-Dbx-V2.efi（8b8ae5db、auth は 546b88a7）を pxe-boot-one で順に渡す。2 つの auth とも KEK v1 の証明書を含む（新しい署名は要らない）。updater は対象の機体と TPM の policy が違うと AWAI_DBX_TARGET_OR_TPM_REFUSED で何も書かない（VM で確認）', 'dbx に 3 つの hash', '1 つでも無いと v2 の GBL は PRODUCT_PROVIDER_POLICY', 'unverified'],
    ['gad', '', '', 'ESP の 2 つの boot file を v2 の GBL（18c55973）にする方法を決める（esp-v2 の中身は未読）', '', '', '', 'unverified'],
    ['gad', '', '', 'V4 の GBL が作った TPM の後に v2 の GBL を起動する組み合わせを VM（vm-v2 の profile）で試すか、tpm-inventory-v2 で #2 の NV index を読む', '', '0x01500026/27 があり、v2 の GBL が拒否しない', '拒否なら TPM の移行（product-migration）か clear が要る', 'unverified'],
    ['gad', '', '', '10.10.10.22:8772 の serve-recovery.py が assets-1796450117 を配っていることを確かめる（GET /ready）', '', '200', '', 'unverified'],
    ['gad', '', '', 'pxe-boot-one で Awai-7735HS-1796450117-Recovery-v12.efi（96f4a3f3）を渡す', 'tag の行を足す', '', '', 'unverified'],
    ['unit', '', '', 'recovery が super、vendor_boot a/b、vbmeta a/b、misc、awai_ab_metadata、userdata、awai_boot_state を書いて読み戻す', '', 'NVME_RELEASE_1796450117_READBACK_VERIFIED', '書く前の hash の不一致は書かずに止まる', 'unverified'],
    ['comet-video', 'gbl-console', 'gbl-avb', 'GBL の表示と Android の画面を読む', '', 'AVB verification passed、Android の Welcome', '', 'unverified'],
  ]),
  ...steps_('recover-unit2-v4-migration', 'unit2-chain-device-20261207', [
    ['gad', '', '', 'pxe-boot-one で Awai-7735HS-609d34-Dbx-V4.efi（527acfc9）を渡す。UKI は dbx に追記し、読み戻して、自分で再起動する', 'dnsmasq の tag dbxv4', 'AWAI_UEFI appended-dbx、AWAI_UEFI done（#2：dbx 0 → 152 byte）', 'refused-* か write-failed-dbx なら書かずに止まる。dbx は変わらない', 'verified'],
    ['comet-video', 'gbl-console', '', 'NVMe の起動が firmware に拒否されることを見る。#2 では「Secure Boot Violation」を 2 回（Enter で OK）出して Setup に入った。次の起動は Setup › Save & Exit › Boot Override › UEFI: PXE IPv4（1 回限り、設定は保存しない）', 'Enter', 'Secure Boot Violation、その後 Aptio Setup', 'V4 が起動したら dbx の追加が効いていない', 'verified'],
    ['gad', '', '', 'pxe-boot-one で Awai-7735HS-609d34-ESP-Recovery.efi（4e1d58c9）を渡す', 'dnsmasq の tag esprec', 'AWAI_ESP_RECOVERY_SECURE_BOOT_ON、AWAI_ESP_RECOVERY_READY', 'PREFLIGHT_NO_WRITE なら dbx に 234f9573 が無い。REFUSED_TARGET なら EUI か ESP の GUID が違う', 'verified'],
    ['comet-hid', '', '', 'R を押して ESP の 2 つの boot file を移行の GBL に書き換え、VERIFIED の後は Esc で firmware に戻る（Enter だと Recovery v13 の前に新しい GBL が起動する）', key('KeyR'), 'AWAI_ESP_RECOVERY_VERIFIED', 'WRITE_FAILED なら Enter で戻り、ESP は書きかけ。もう一度同じ EFI で書く', 'verified'],
    ['gad', '', '', 'gad で serve-recovery.py を 10.10.10.22:8779（client 10.10.10.250、assets-1796450117）で動かし、pxe-boot-one で Awai-7735HS-609d34-Recovery-v13.efi（71558e5a）を渡す', 'dnsmasq の tag rec13。同じ firmware の session で 2 回目の Boot Override の PXE は DHCP をやり直さず、前の file 名と大きさを使う（tag が効かない）。Setup の Discard Changes and Reset で起動し直すと PXE（disk より前）が新しく DHCP する', 'NVME_RELEASE_1796450117_READBACK_VERIFIED、30 秒後に再起動', 'MISMATCH なら書かずに止まる。書き込み中の失敗は同じ recovery でやり直す', 'verified'],
    ['comet-video', 'gbl-console', 'gbl-avb', 'NVMe から起動した GBL の表示を読む', '', 'AWAI_EFI_TPM_NV_MIGRATED、AVB green、Booting kernel', 'PRODUCT_PROVIDER_POLICY なら dbx か digest の誤り', 'verified'],
    ['comet-video', '', '', 'Android の Welcome まで見る。もう一度起動して（Comet の Ctrl+Alt+Del）green を見る', '', 'Welcome to Awai OS（2 回とも）', '', 'verified'],
  ]),
  ...steps_('rekey-db-v2', 'owner-chat-20261207', [
    ['operator', '', '', '1Password で db v2 の鍵を作る（owner の承認）', '', '', '', 'unverified'],
    ['operator', '', '', '出荷・工場・サービス用の EFI だけに db v2 で署名し、台帳に残す', '', '', '', 'unverified'],
    ['comet-hid', 'ami-setup-secure-boot', '', 'BIOS で鍵を消して Setup Mode に戻す（項目は未読）', '', 'System Mode: Setup', '', 'unverified'],
    ['gad', '', '', 'enroll-product-keys を db v2 の auth で行う', '', '', '', 'unverified'],
  ]),
];

export type Run = { runId: string; procedureId: string; unitId: string; startedAt: string; result: 'pass' | 'fail' | 'aborted'; finding: string; sourceId: string };
export const runs: Run[] = [
  { runId: 'enroll-u2-1', procedureId: 'enroll-product-keys', unitId: unit2, startedAt: '2026-12-07T02:33Z', result: 'pass',
    finding: '読み戻し一致。直後は SetupMode=1。最初の版は再起動せず止まった', sourceId: 'gad-fleet-server-20261207' },
  { runId: 'bios-u2-1', procedureId: 'bios-enable-secure-boot', unitId: unit2, startedAt: '2026-12-07T02:47Z', result: 'pass',
    finding: 'Disabled → Enabled。途中で Create New Password が開き、Escape で取り消した', sourceId: 'comet-bios-20261207' },
  { runId: 'cad-u2-1', procedureId: 'remote-reboot', unitId: unit2, startedAt: '2026-12-07T03:05Z', result: 'pass', finding: 'kernel 開始から約 15 分後。03:06:05 に DHCPDISCOVER', sourceId: 'gad-dnsmasq-20261207' },
  { runId: 'cad-u2-2', procedureId: 'remote-reboot', unitId: unit2, startedAt: '2026-12-07T03:10Z', result: 'fail', finding: 'kernel 開始から約 2.5 分。再起動しない', sourceId: 'gad-dnsmasq-20261207' },
  { runId: 'cad-u2-3', procedureId: 'remote-reboot', unitId: unit2, startedAt: '2026-12-07T03:12:40Z', result: 'pass', finding: 'kernel 開始から約 5 分。03:12:53 に DHCPDISCOVER', sourceId: 'gad-dnsmasq-20261207' },
  { runId: 'cad-u2-4', procedureId: 'remote-reboot', unitId: unit2, startedAt: '2026-12-07T03:15:30Z', result: 'pass',
    finding: '03:15:30 の 3 回と、30 秒ごとの 03:18:03〜03:20:03 の 5 回は効かず、03:20:35 の送信で 03:20:50 に DHCPDISCOVER。kernel の開始は Ok の後の GBL の約 68 秒から 03:16 頃（推定）', sourceId: 'gad-dnsmasq-20261207' },
  { runId: 'unsigned-u2-1', procedureId: 'check-unsigned-refused', unitId: unit2, startedAt: '2026-12-07T03:13Z', result: 'pass',
    finding: 'Secure Boot Violation。Enter で NVMe へ', sourceId: 'comet-boot-20261207' },
  { runId: 'pxe-u2-diag-1', procedureId: 'pxe-boot-one', unitId: unit2, startedAt: '2026-12-07T03:20Z', result: 'pass',
    finding: 'TFTP の前に ignore に戻したため最初の要求は無視されたが、PXE が再試行して 03:21:10 に送った', sourceId: 'gad-dnsmasq-20261207' },
  { runId: 'cad-u2-diag', procedureId: 'remote-reboot', unitId: unit2, startedAt: '2026-12-07T03:34Z', result: 'fail',
    finding: '読み取り専用診断の動作中に 4 回送ったが再起動しない。Comet の keyboard.online は false（03:12 に Android から再起動できた時は true）', sourceId: 'gad-dnsmasq-20261207' },
  { runId: 'boot-u2-after-diag', procedureId: 'readonly-diagnostic', unitId: unit2, startedAt: '2026-12-07T03:37:50Z', result: 'fail',
    finding: '人の電源の入れ直しで NVMe に戻ったが、GBL が UnificationError(InvalidInput) で panic してリセットを繰り返す（slot-a-attempts-exhausted）', sourceId: 'comet-boot-loop-20261207' },
  { runId: 'reinstall-u2-1', procedureId: 'reinstall-signed-installer', unitId: unit2, startedAt: '2026-12-07T04:18:12Z', result: 'pass',
    finding: 'db 署名の installer（70a468f7）が Secure Boot 有効で起動（lockdown）。04:22:52 readback-verified、done。再起動後の GBL は AVB passed で kernel へ（新しい install の 1 回目）', sourceId: 'gad-fleet-server-20261207' },
  { runId: 'tpminv-u2-1', procedureId: 'tpm-nv-inventory', unitId: unit2, startedAt: '2026-12-07T05:34:45Z', result: 'fail',
    finding: 'Ctrl+Alt+Del（keyboard.online は false だったが効いた）で 05:35:15 に DHCPDISCOVER、05:35:23 に inventory を送った。inventory は止まらずに戻り（拒否と見られるが画面は読めていない）、GBL が 23.3 秒に始まって kernel に届かずに終わり、PXE の再試行（ignore）の後、2 回目の GBL が 67 秒に Booting kernel。入れ直し（04:22）の後の GBL の試行は 2 回か 3 回で、残りは 0 か 1（awai_boot_state は読んでいない）',
    sourceId: 'gad-dnsmasq-20261207' },
  { runId: 'tpminv-u2-2', procedureId: 'tpm-nv-inventory', unitId: unit2, startedAt: '2026-12-07T05:57:39Z', result: 'fail',
    finding: '取り込み（0.1 秒ごと、変化した frame だけ）を先に始めた。pxe.hosts を tpminv のままにし、05:57:54〜05:59:07 に inventory を 7 回送った。毎回 PXE の直後に V4 の GBL の表示（10.68 秒、Block #1 GPT sync まで）が出て、約 6 秒で POST からやり直した。inventory の文字は 1 frame も取れなかった。ignore に戻すと 05:59:42 の後 NVMe から起動し、GBL は 67 秒に AVB passed、Booting kernel。入れ直し（04:22）の後に kernel まで進んだ GBL は 3 回（04:23、05:36、06:00 頃）',
    sourceId: 'gad-dnsmasq-20261207' },
  { runId: 'diag-u2-1', procedureId: 'readonly-diagnostic', unitId: unit2, startedAt: '2026-12-07T03:21Z', result: 'pass',
    finding: 'db 署名の診断が起動。区画を表示、PSTORE_EMPTY', sourceId: 'comet-boot-20261207' },
];

export type Hypothesis = { hypothesisId: string; statement: string; status: 'untested' | 'supported' | 'refuted'; evidenceFor: string;
  evidenceAgainst: string; testProcedureId: string; sourceId: string };
export const hypotheses: Hypothesis[] = [
  { hypothesisId: 'blank-because-no-framebuffer', statement: 'Booting kernel の後に画面が変わらないのは、V4 の GBL が framebuffer を Linux に渡さないから',
    status: 'supported', evidenceFor: '#655 の差分（V4 の GBL の後の変更）。同じ機体で systemd-stub の診断 kernel は文字を出した。VM（virtio-vga）では kernel の出力が出た',
    evidenceAgainst: '', testProcedureId: 'kernel-console-gbl', sourceId: 'awai-os-655' },
  { hypothesisId: 'android-userspace-stalled', statement: 'Android の起動がどこかで止まり、GPU と LAN の driver が使われない',
    status: 'supported', evidenceFor: '15 分以上、GPU による画面の切り替えも DHCP 要求も無い。kernel まで進んだ 3 回とも、Android が slot a の成功を記録しなかった（slot-a-attempts-exhausted）。VM（同じ V4 の disk）では、Android は userdata（474 MB）と awai_ab_metadata に書くところまで進むが、SurfaceFlingerAIDL が登録されず system_server が繰り返し殺され、boot completed に届かない（system-server-loop-surfaceflinger）。8 分間、NIC から Android の送信は無い', evidenceAgainst: 'Ctrl+Alt+Del は kernel 開始から約 5 分後に効くようになる（kernel は動いている）',
    testProcedureId: 'kernel-console-gbl', sourceId: 'gad-dnsmasq-20261207' },
  { hypothesisId: 'slot-a-attempts-exhausted', statement: 'GBL の panic（UnificationError(InvalidInput)）は、成功の記録の無い slot a の試行 3 回を使い切り、slot b も起動できないため',
    status: 'supported',
    evidenceFor: 'source: InvalidInput は awai_efi_prepare_android_slot が false の時（ops.rs:1099–1100）。成功していない slot は 3 回まで（avb-platform.c:21–24）、slot b に切り替えても priority 0 なら false（110–114）。工場の状態は slot_a_is_successful=false、slot_b_is_bootable=false（product-v4-profile.c）。Secure Boot 有効で kernel まで進んだのは 3 回（BIOS の変更の後、cad-u2-1 の後、unsigned-u2-1 の後）で、4 回目が拒否された',
    evidenceAgainst: '#2 のディスクの abootctrl_slot_a_retry_count は読んでいない（#2 の試行の数は記録からの数え上げ）。VM では同じ挙動を観測（vm-slot-attempts-20261207）：1〜3 回目は AVB green・Booting kernel、4・5 回目は main.rs:183:21 の同じ panic。retry_count は X が増え、4 回目以降は変わらない',
    testProcedureId: 'reinstall-signed-installer', sourceId: 'vm-slot-attempts-20261207' },
  { hypothesisId: 'pr655-slot-storage-build-config', statement: '#655 の build が SLOT_STORAGE で拒否されるのは、V4 と build の設定が違うため',
    status: 'refuted',
    evidenceFor: '',
    evidenceAgainst: '#655 の 2 つの build（c8e963f9、e3547e66 = db 署名の 1bbc87e7）は、新しい disk と TPM で最初に起動すると AVB green、Booting kernel、AWAI_EFI_KERNEL_CONSOLE frame buffer available（2 回とも）。build は動く（tpm-bound-to-first-gbl）',
    testProcedureId: 'kernel-console-gbl', sourceId: 'vm-pr655-order-20261207' },
  { hypothesisId: 'tpm-bound-to-first-gbl', statement: 'TPM の rollback index（0x01500024、25）は、最初にそれを作った GBL の binary に結びつく。別の GBL は TPM に attach できず、工場の状態の disk の時だけ作り直しに進むが、index が既にあるので拒否される',
    status: 'supported',
    evidenceFor: 'VM：V4 の後の #655 は SLOT_STORAGE、#655 の後の V4 も SLOT_STORAGE（対称）。V4 で作った TPM のまま disk を工場の状態に戻して #655 を起動すると PRODUCT_PROVIDER_POLICY（COMMISSION_LAST_CC=0x169、PCR_SOURCE=LINKED_EFI）。source：linked-backend.c は TPM の attach の後に bind_partition、作り直しの時は工場の状態の snapshot と比べる（L170–185）',
    evidenceAgainst: 'どの PCR の値が違うかは機体で読んでいない。source では policy は PCR4（読み込んだ EFI を含む）と PCR7 の PolicyPCR（gbl-tpm-policy-source）で、GBL の binary が変われば PCR4 が変わる。移行の profile を持つ GBL なら clear なしで移せる（v4-migration-gbl-recovers-unit）', testProcedureId: 'kernel-console-gbl', sourceId: 'vm-pr655-order-20261207' },
  { hypothesisId: 'system-server-loop-surfaceflinger', statement: 'V4 の Android は SurfaceFlinger が登録されないため system_server が再起動を繰り返し、boot completed（成功の記録）にも LAN の起動にも届かない',
    status: 'untested',
    evidenceFor: 'VM：53 秒から 8 分まで、servicemanager の「SurfaceFlingerAIDL could not be found」と system_server の SIGKILL が続く。init は surfaceflinger を起動し（109 秒、pid 3227）、allocator も見つかるが、登録まで進まない。0.15 秒ごとの取り込みでは、surfaceflinger は起動のたびに登録せずに終わる（例：pid 1933 が exited with status 0。128.87 秒に pid 2156 で再起動）。traced は boot completed の前に 4 回落ち UPDATABLE_CRASHING。Android の送信は無い（pcap は QEMU の RA だけ）',
    evidenceAgainst: 'VM の GPU（virtio-vga）は 7735HS（AMD）と違う。機体では Android の画面も記録も読めていない。surfaceflinger が登録しない理由は kernel console に出ない（logcat が要る。adb も LAN も使えない）',
    testProcedureId: 'kernel-console-gbl', sourceId: 'vm-android-console-20261207' },
  { hypothesisId: 'fleet-image-v4-mac-permissions', statement: 'V4 の工場イメージ（1796368467）の Android が boot completed に届かないのは、mac_permissions の platform 証明書が APK の署名と違い、platform の app が正しい SELinux の domain に入れないため。RC 1796450117 ではこれが直っている',
    status: 'supported',
    evidenceFor: 'V4 の plat_mac_permissions.xml と vendor_mac_permissions.xml の platform の signer は AOSP の test 証明書（O=Android、Mountain View、308204a8…b3998086）。V4 の framework-res.apk の署名は Awai OS の platform 証明書（3082042b…5b2670ef）。RC 1796450117 の 2 つの mac_permissions は Awai OS の platform 証明書。V4 の mediaswcodec.policy には sched_setaffinity が無く、RC にはある。RC 1796450117 は #2 で Welcome まで届いた（linear-awai-3612）。awai-os の check-seinfo-certs.py（#661、main）を展開した image に掛けると、V4 は 4 件の不一致（plat の media・network_stack・platform、vendor の platform）で exit 1、RC は不一致 0 で exit 0（gad：macperm.kn4Hvt/out-v4.txt、out-rc.txt）。awai-os の android/release-signing/README.md は、この不一致で zygote の子が abort し reboot,RescueParty で Welcome の前に再起動すると書いている（1796440390 の機体で起きた）',
    evidenceAgainst: '#2 で V4 のこの 2 点だけを直して起動したことは無い。V4 の機体の logcat は読めていない',
    testProcedureId: 'restore-rc-1796450117', sourceId: 'fleet-image-selinux-20261207' },
  { hypothesisId: 'v2-gbl-needs-dbx-predecessors', statement: 'v2 の GBL（移行の profile）は、前の EFI 3 つが dbx に無い機体では TPM の状態によらず毎回 PRODUCT_PROVIDER_POLICY で拒否する。#2 の dbx は空なので、今の #2 では起動しない',
    status: 'supported',
    evidenceFor: 'source：linked-backend.c:162–173 は migration があると awai_efi_predecessors_revoked が false なら AWAI_EFI_PROVIDER_POLICY を返す。product-v2-profile.c の old_images の 1 つ目 234f9573… は、#2 の ESP の V4 の GBL（3050d8cf）の Authenticode digest と同じ（osslsigncode で計算）。VM の予行（2026-12-05）：dbx に追加しない場合は AWAI_EFI_REFUSED=PRODUCT_PROVIDER_POLICY、追加した場合は TPM_NV_MIGRATED と green。#2 の dbx は 0 byte（secure-boot.mts の dbx-empty）',
    evidenceAgainst: '#2 で v2 の GBL を起動していない', testProcedureId: 'restore-rc-1796450117', sourceId: 'gbl-v2-source' },
  { hypothesisId: 'tpminv-refused-device-only', statement: 'TPM inventory が #2 で読まずに戻ったのは、VM に無い #2 の firmware の違い（TCG2 の bind か SMBIOS の表）による',
    status: 'untested',
    evidenceFor: 'VM（製品鍵、#2 の SMBIOS UUID と NVMe の EUI、V4 の disk）では、新しい TPM でも SMBIOS なし（NVMe の照合だけ）でも、AWAI_TPM_MIGRATION_PREFLIGHT_SECURE_BOOT_ON から DONE まで出て止まる。ESP の partition GUID（622834EC…）と EUI は inventory の期待と一致。この inventory を #2 で動かした記録は 2026-12-05 にも無い',
    evidenceAgainst: '#2 の画面を読んでいないので、inventory が起動したかどうかも確かめていない', testProcedureId: 'tpm-nv-inventory', sourceId: 'vm-tpminv-20261207' },
  { hypothesisId: 'gbl-resets-after-other-efi', statement: '同じ起動で別の EFI（PXE の inventory）が先に動くと、V4 の GBL は GPT の読み取りの後にリセットする。firmware が読み込んだ EFI を PCR4 に記録し、GBL の TPM の policy（PCR_SOURCE=LINKED_EFI）と合わなくなるため',
    status: 'untested',
    evidenceFor: 'tpminv-u2-2：inventory の後の GBL は 8 回とも Block #1 GPT sync の後にリセット。inventory を挟まない起動では同じ GBL が AVB passed と Booting kernel まで進む。このリセットは slot の試行を使っていない（8 回の後も kernel まで起動した）',
    evidenceAgainst: 'GBL のリセットの理由の文字は読めていない。PCR4 の値も読んでいない。inventory が何を出して戻ったかも読めていない', testProcedureId: 'tpm-nv-inventory', sourceId: 'gad-dnsmasq-20261207' },
  { hypothesisId: 'v4-profile-v2-key-gbl-boots-rc', statement: 'V4 の TPM の profile（NV 0x01500024/25、dbx の前提なし）に v2 の AVB 鍵を入れた GBL なら、新しい機体（新しい TPM）で RC 1796450117 の区画をそのまま起動できる。fleet の工場イメージの候補になる',
    status: 'supported',
    evidenceFor: 'VM（試験用の鍵、#2 の SMBIOS と EUI）：1 回目は AWAI_EFI_TPM2_NV=COMMISSIONED、AVB green、Booting kernel、AWAI_EFI_KERNEL_CONSOLE frame buffer available。2 回目も green と kernel。V4 の GBL と違い framebuffer を kernel に渡す（#655 の変更が source にある）',
    evidenceAgainst: '機体では起動していない。db 鍵の署名が要る（owner の承認）。VM では 420 秒で slot a が成功にならない（VM の surfaceflinger の経路は機体と違う：linear-awai-3612）。V4 で commission 済みの機体（#2）では tpm-bound-to-first-gbl により TPM の clear が要る見込み',
    testProcedureId: 'restore-rc-1796450117', sourceId: 'vm-v4p-rc-20261207' },
  { hypothesisId: 'v4-migration-gbl-recovers-unit', statement: 'V4 が commission した TPM（NV24・25）でも、その policy digest と V4 の GBL の Authenticode（234f9573）を持つ移行の GBL なら、V4 を dbx に入れた後に TPM を clear せずに新しい index へ移して RC 1796450117 を起動できる',
    status: 'supported',
    evidenceFor: 'VM（試験用の鍵、#2 の SMBIOS と EUI、V4 が commission した TPM の写し）：dbx に 234f9573 が無いと AWAI_EFI_REFUSED=PRODUCT_PROVIDER_POLICY で止まる。dbx に足すと AWAI_EFI_TPM_NV_MIGRATED、AVB green、Booting kernel、AWAI_EFI_KERNEL_CONSOLE frame buffer available。2 回目は移行なしで green と kernel。V4 の GBL の Authenticode は 234f9573（src/authenticode.py。署名の有無で同じ）で、Product-Dbx の auth が既に含む',
    evidenceAgainst: '機体（#2、2026-12-07 08:42Z）でも通った：dbx に 234f9573 を足し、ESP を移行の GBL（224dec9b）に、disk を RC 1796450117 にした後、AWAI_EFI_TPM_NV_MIGRATED、AVB green、Booting kernel、Android の Welcome。2 回目も green と Welcome。TPM の clear はしていない。残り：NV28・29 を inventory で読み戻していない（GBL の表示だけ）。1 台だけ',
    testProcedureId: 'recover-unit2-v4-migration', sourceId: 'unit2-chain-device-20261207' },
  { hypothesisId: 'v4-only-tpm-blocks-v2', statement: 'V4 の GBL だけが commission した TPM（NV24・25 だけ）では、v2 の GBL は移行元の 0x01500026/27 が無いため起動しない。その場合は product-migration（24/25 → 26/27）が先に要る',
    status: 'supported',
    evidenceFor: 'VM：V4 の GBL（3050d8cf）が TPM2_NV=COMMISSIONED で green の後、inventory は NV24・25 が policy d883f9bc…、NV26〜2B は NV_ABSENT。source：linked-backend.c:186–190 は commission が要って migration がある時、awai_tpm_nv_migrate_enrolled_policy が失敗すると PROVIDER_POLICY',
    evidenceAgainst: '#2 の TPM には 2026-12-05 の移行で作った 26〜29 が残っている可能性がある（TPM を clear した記録は無い）。#2 の NV は読めていない', testProcedureId: 'tpm-nv-inventory', sourceId: 'vm-tpminv-20261207' },
  { hypothesisId: 'v4-gbl-lacks-v2-avb-key', statement: '今の #2 の ESP の V4 の GBL（3050d8cf）は v1 の AVB 鍵だけを持ち、v2 の鍵で署名した RC 1796450117 の vbmeta を検証できない',
    status: 'supported',
    evidenceFor: 'factory-v4-BOOTX64.EFI には v1 の鍵（1032 byte）があり v2 の鍵は無い。v2 の GBL（ec5484f7）には v2 だけ。RC の vbmeta（8260438d、recovery v12 の中と同じ）には v2 だけ',
    evidenceAgainst: 'この組み合わせを機体でも VM でも起動していない（バイト列の確認だけ）', testProcedureId: 'restore-rc-1796450117', sourceId: 'avb-key-scan-20261207' },
  { hypothesisId: 'cad-needs-usb-keyboard', statement: 'Ctrl+Alt+Del が効くのは、機体の OS が USB キーボードを使える時だけ（Comet の keyboard.online が true）',
    status: 'untested', evidenceFor: 'Android から再起動できた 03:12 は online:true。診断（nvme の module だけ）では online:false で効かない。Android では kernel 開始から約 5 分以降だけ効いた',
    evidenceAgainst: '2026-12-07 05:34:45Z、V4 の Android（kernel 開始から約 70 分）で keyboard.online が false でも効いた（tpminv-u2-1）', testProcedureId: 'remote-reboot', sourceId: 'gad-dnsmasq-20261207' },
];

// ---------- Process flow of recover-unit2-v4-migration ----------
// State as of 2026-12-07T08:49Z. The device part is driven by Claude Code session b1e335ef; it moves these rows
// with set-process-state, set-artifact-state and record-measure. An agent picks its next process with opNextActions.

export const processFlowObservedAt = '2026-12-07T08:49Z';
const procU2 = 'recover-unit2-v4-migration';
const sessionU2 = 'claude-code:b1e335ef';
const dev = 'gad: workspaces/claude/awai-4316-uefi-enroll/dev-609d34/';
const signCmd = 'awai-os uefi-keys/sign-efi.py --key v2 <osslsigncode> UNSIGNED.efi SHA256 OUT.efi（1Password の承認。op document get を手で呼ばない）';

export type ProcessState = 'pending' | 'ready' | 'in-progress' | 'done' | 'failed';
export type Process = { processId: string; procedureId: string; seq: number; label: string;
  actor: 'agent' | 'gad' | 'owner' | 'unit' | 'comet-hid' | 'comet-video'; resource: 'agent' | 'gad-cpu' | 'owner' | 'unit-2' | 'comet';
  kind: 'read' | 'build' | 'vm-test' | 'sign' | 'stage' | 'device-run' | 'observe'; afterProcessId: string; gateId: string;
  state: ProcessState; runbook: string; expect: string; onFailure: string; sessionRef: string; sourceId: string };
const pr = (seq: number, processId: string, label: string, actor: Process['actor'], resource: Process['resource'], kind: Process['kind'],
  afterProcessId: string, gateId: string, state: ProcessState, runbook: string, expect: string, onFailure: string, sourceId: string): Process =>
  ({ processId, procedureId: procU2, seq, label, actor, resource, kind, afterProcessId, gateId, state, runbook, expect, onFailure,
    sessionRef: sessionU2, sourceId });
export const processes: Process[] = [
  pr(1, 'u2-identify', '#2 の識別子を fleet の probe で確かめる', 'agent', 'agent', 'read', '', '', 'done',
    'gad: awai-4316-fleet/live/state/units/7735hs-609d34/device.json の SMBIOS・NVMe の wwid・disk GUID を正にする（devices/7735hs-shipment-1.json は別の機体）',
    'C918AE26-AFDD-61FE-9693-0C47A9609D34、eui.541d61c0310e2930、DE8E770F-…', '一致しなければ以降の EFI は作らない', 'vm-chain-609d34-20261207'),
  pr(2, 'u2-build-inventory', '#2 専用の TPM inventory v3 を build する', 'gad', 'gad-cpu', 'build', 'u2-identify', '', 'done',
    'gad: src/inventory-v3-609d34.c を src/build-inv.sh で build し、src/vm-inv-609d34.sh で 4 通り確かめる', 'CHECK_* が一致、別の識別子では REFUSED で hlt', '', 'inventory-v3-20261207'),
  pr(3, 'u2-sign-inventory', 'inventory に db v2 で署名する', 'owner', 'owner', 'sign', 'u2-build-inventory', 'g-sign-inventory', 'done',
    signCmd, '69d40ad1…', '1Password が返さなければ owner に再送を尋ねる', 'session-transcript-20261207'),
  pr(4, 'u2-run-inventory', '#2 で inventory を走らせ、NV24・25 の policy を読む', 'gad', 'unit-2', 'device-run', 'u2-sign-inventory', 'g-power-inventory', 'done',
    'gad: src/pxe-one-inv.sh（tag tpminv3 を 1 回だけ。2 時間で ignore に戻す）。Comet の映像を 0.1 秒ごとに取り込む（出力は約 30 秒で消える）',
    'NV24/25 POLICY f5fdb150…61bc、NV26〜2B は NV_ABSENT', 'inventory は hlt で止まる。戻すには人の電源の入れ直し', 'session-transcript-20261207'),
  pr(5, 'u2-build-gbl', '読んだ policy で移行の GBL を build する', 'gad', 'gad-cpu', 'build', 'u2-run-inventory', '', 'done',
    'gad: gbl-v4p-v2key/build.sh v4mig-609d34 v4mig-609d34-profile.c（source 24/25 + f5fdb150、失効 234f9573、enrolled 28/29、v2 の AVB 鍵）',
    '0f5fbe8b…（Authenticode 518b4172…）', '', 'vm-chain-609d34-20261207'),
  pr(6, 'u2-build-recovery', 'Recovery v13（#2 の識別子、asset server 8779）を build する', 'gad', 'gad-cpu', 'build', 'u2-identify', 'g-build-chain', 'done',
    'gad: rec-609d34/（ram-v12 の写しの root-install-nvme.sh と autorun.sh だけを変え、rebuild-uki.py で .initrd を差し替え）。test-vm.sh で正と負 2 通り',
    '12ad5f29…、VM で READBACK_VERIFIED、別の SMBIOS・wwid では書かずに止まる', '', 'vm-chain-609d34-20261207'),
  pr(7, 'u2-build-dbx', 'V4 を失効させる dbx の追加の UKI を build する', 'gad', 'gad-cpu', 'build', 'u2-identify', 'g-build-chain', 'done',
    'gad: dbv2/keys/build-append-uki.sh OUT.efi dbx=v4-hash.bin:production-dbx.auth', '289a5e44…', '', 'vm-chain-609d34-20261207'),
  pr(8, 'u2-vm-chain', '全工程を VM で通す', 'gad', 'gad-cpu', 'vm-test', 'u2-build-gbl', 'g-build-chain', 'done',
    'gad: src/vm-chain-609d34.sh（9 段。製品の PK・KEK・db v1 と db v2 の代わりの VM 鍵、#2 の SMBIOS と EUI、256060514304 byte の disk）',
    'CHAIN_DONE、8-migrate で AWAI_EFI_TPM_NV_MIGRATED と AVB green', '止まった段の rig か EFI を直して最初から', 'vm-chain-609d34-20261207'),
  pr(9, 'u2-sign-batch', '移行の GBL、Recovery v13、dbx の UKI に db v2 で署名する', 'owner', 'owner', 'sign', 'u2-vm-chain', 'g-sign-batch', 'done',
    signCmd, '224dec9b…、71558e5a…、527acfc9…、sbverify OK', '', 'session-transcript-20261207'),
  pr(10, 'u2-build-esp', '署名済みの GBL を埋め込んだ ESP の回復を build する', 'gad', 'gad-cpu', 'build', 'u2-sign-batch', '', 'done',
    'gad: build-esp-recovery.py --product-efi GBL-V4mig.efi --cert 7735hs-db-v2.pem --eui 541d61c0310e2930 --esp-guid 622834EC-… --predecessor 234f9573…',
    '2dade734…', '', 'vm-chain-609d34-20261207'),
  pr(11, 'u2-sign-esp', 'ESP の回復に db v2 で署名する', 'owner', 'owner', 'sign', 'u2-build-esp', 'g-sign-esp', 'done',
    signCmd, '4e1d58c9…', '', 'session-transcript-20261207'),
  pr(12, 'u2-stage', '署名済みの 4 つを PXE と asset server に置く', 'gad', 'gad-cpu', 'stage', 'u2-sign-esp', 'g-run-unit', 'done',
    'gad: /srv/awai-fleet-pxe に置き、自分の dnsmasq（live/pxe/dnsmasq.conf）に tag を足して起動し直す。serve-recovery.py を 8779 で。他の session の 8772・8777 は触らない',
    '#2 の次の PXE の要求に tag が当たる', '', 'session-transcript-20261207'),
  pr(13, 'u2-run-dbx', '#2 で dbx に V4 の hash を追加する', 'gad', 'unit-2', 'device-run', 'u2-stage', 'g-run-unit', 'done',
    'device-operations の手順 recover-unit2-v4-migration の 1 段目', 'AWAI_UEFI appended-dbx', '書かずに止まった時は報告を読む。dbx は変わらない', 'vm-chain-609d34-20261207'),
  pr(14, 'u2-check-v4-refused', 'V4 が拒否され PXE に戻ることを見る', 'comet-video', 'comet', 'observe', 'u2-run-dbx', '', 'done',
    '2 段目', 'V4 の GBL が起動しない', '', 'vm-chain-609d34-20261207'),
  pr(15, 'u2-run-esp', '#2 の ESP を移行の GBL に書き換える', 'comet-hid', 'unit-2', 'device-run', 'u2-check-v4-refused', 'g-run-unit', 'done',
    '3・4 段目（R は Comet の HID）', 'AWAI_ESP_RECOVERY_VERIFIED', '', 'vm-chain-609d34-20261207'),
  pr(16, 'u2-run-recovery', '#2 に RC 1796450117 を書く', 'gad', 'unit-2', 'device-run', 'u2-run-esp', 'g-run-unit', 'done',
    '5 段目', 'NVME_RELEASE_1796450117_READBACK_VERIFIED', '', 'vm-chain-609d34-20261207'),
  pr(17, 'u2-boot-migrated', '移行の GBL で起動し、TPM の index が移ったことを見る', 'comet-video', 'comet', 'observe', 'u2-run-recovery', '', 'done',
    '6 段目', 'AWAI_EFI_TPM_NV_MIGRATED、AVB green', '', 'vm-chain-609d34-20261207'),
  pr(18, 'u2-check-welcome', 'Android の Welcome と 2 回目の起動を見る', 'comet-video', 'comet', 'observe', 'u2-boot-migrated', '', 'done',
    '7 段目', 'Welcome', '', 'vm-chain-609d34-20261207'),
  pr(19, 'u2-revoke-db-v1', 'db v1 を dbx で失効させる', 'gad', 'unit-2', 'device-run', 'u2-check-welcome', 'g-revoke-db-v1', 'pending',
    'awai-os uefi-keys/product-v2/dbx-append-db-v1.auth を入れた append の UKI（db v2 署名）。#2 が起動する EFI がすべて db v2 署名になってから',
    'v1 署名の EFI が Access Denied、v2 署名は起動', '', 'awai-os-713'),
];

export type Artifact = { artifactId: string; label: string; kind: 'efi' | 'auth' | 'reading'; unsignedSha256: string; signedSha256: string;
  signer: 'db-v2' | 'kek-v1' | 'none'; location: string; producedByProcessId: string; state: 'built' | 'signed' | 'staged' | 'applied' | 'superseded'; sourceId: string };
const af = (artifactId: string, label: string, kind: Artifact['kind'], unsignedSha256: string, signedSha256: string, signer: Artifact['signer'],
  location: string, producedByProcessId: string, state: Artifact['state'], sourceId = 'vm-chain-609d34-20261207'): Artifact =>
  ({ artifactId, label, kind, unsignedSha256, signedSha256, signer, location, producedByProcessId, state, sourceId });
export const artifacts: Artifact[] = [
  af('inv-609d34-unsigned', 'TPM inventory v3 for 609d34（未署名）', 'efi', '3a4bab022ccfab21947c227351cacdb520200467ac0b19be09ef538eea0b7528', '', 'none',
    'gad: workspaces/claude/awai-4316-uefi-enroll/inv-609d34/', 'u2-build-inventory', 'superseded', 'inventory-v3-20261207'),
  af('inv-609d34', 'TPM inventory v3 for 609d34', 'efi', '3a4bab022ccfab21947c227351cacdb520200467ac0b19be09ef538eea0b7528',
    '69d40ad1f858b8037f6f9f5e103a6631d76966f7c5efc9d5d47e9f9ffe56d1d2', 'db-v2', 'Mac: wt/claude/awai-4316-sign-installer/.agent-output/inv-v3-signed/', 'u2-sign-inventory', 'applied', 'inventory-v3-20261207'),
  af('u2-nv-policy', '#2 の NV24・25 の policy digest（f5fdb1502406e486d118f751781965fd0e8cc737984113f83a08db7df40d61bc）', 'reading', '', '', 'none',
    'Comet の映像（2026-12-07 07:3x）', 'u2-run-inventory', 'applied', 'session-transcript-20261207'),
  af('production-dbx-auth', 'production-dbx.auth（KEK v1 署名、APPEND_WRITE、234f9573 と 2010dafe を失効）', 'auth',
    'a7b1bc4f62bf121d4b9b82060a0e5cc626312259d1ec879743600774584b878b', '', 'kek-v1',
    'gad: codex/awai-3064-mainline-real-build/.agent-output/awai-3612-esp-recovery.LpbXqiAs/', '', 'applied', 'unit2-chain-device-20261207'),
  af('gbl-v4mig-609d34', '移行の GBL（Awai-7735HS-609d34-GBL-V4mig）', 'efi', '0f5fbe8b83ca9c2842908132a71a7bda0cda055cbd771f2968899669b8632d6a',
    '224dec9bb5040191cdf4c110ef1c9688da135d32e26cbcf80774d0c9e3065b34', 'db-v2', dev, 'u2-build-gbl', 'applied', 'unit2-chain-device-20261207'),
  af('recovery-v13-609d34', 'Recovery v13（Awai-7735HS-609d34-Recovery-v13）', 'efi', '12ad5f294ea573c3e27c8b2339c5efdecf13ff5340e8a5382b5dbb7a5c14bc2f',
    '71558e5aca559a948595304ec9c1f5d9ac56bebf19aee78d811a07b0b372cf7c', 'db-v2', dev, 'u2-build-recovery', 'applied', 'unit2-chain-device-20261207'),
  af('dbx-v4-609d34', 'dbx の追加の UKI（Awai-7735HS-609d34-Dbx-V4）', 'efi', '289a5e448c944185136c972d16335092f83fbf4392cf2e227c824e2ea7ee4d0b',
    '527acfc9ff0740a8dd16bc4bee1b9a39b8dee8ae4136d125f801e1fe74155398', 'db-v2', dev, 'u2-build-dbx', 'applied', 'unit2-chain-device-20261207'),
  af('esp-recovery-609d34', 'ESP の回復（Awai-7735HS-609d34-ESP-Recovery、移行の GBL 224dec9b を埋め込む）', 'efi',
    '2dade734c07840f04c4577f4c4b7cd3d4c121e39e0c0c55b3b214e6974ffe952', '4e1d58c91dcb2f9817958d046aeb1f8d089d8a75605686ae537cbf511d554f6b', 'db-v2', dev, 'u2-build-esp', 'applied', 'unit2-chain-device-20261207'),
  af('dbx-db-v1-auth', 'dbx-append-db-v1.auth（KEK v1 署名、db v1 を失効）', 'auth', '483a0cf5', '', 'kek-v1', 'awai-os: uefi-keys/product-v2/', '', 'built', 'awai-os-713'),
];

export type ProcessArtifact = { ioId: string; processId: string; artifactId: string; role: 'input' | 'output' };
const io = (processId: string, artifactId: string, role: ProcessArtifact['role']): ProcessArtifact => ({ ioId: `${processId}:${role}:${artifactId}`, processId, artifactId, role });
export const processArtifacts: ProcessArtifact[] = [
  io('u2-build-inventory', 'inv-609d34-unsigned', 'output'),
  io('u2-sign-inventory', 'inv-609d34-unsigned', 'input'), io('u2-sign-inventory', 'inv-609d34', 'output'),
  io('u2-run-inventory', 'inv-609d34', 'input'), io('u2-run-inventory', 'u2-nv-policy', 'output'),
  io('u2-build-gbl', 'u2-nv-policy', 'input'), io('u2-build-gbl', 'gbl-v4mig-609d34', 'output'),
  io('u2-build-recovery', 'recovery-v13-609d34', 'output'),
  io('u2-build-dbx', 'production-dbx-auth', 'input'), io('u2-build-dbx', 'dbx-v4-609d34', 'output'),
  io('u2-vm-chain', 'production-dbx-auth', 'input'), io('u2-vm-chain', 'recovery-v13-609d34', 'input'),
  io('u2-sign-batch', 'gbl-v4mig-609d34', 'input'), io('u2-sign-batch', 'recovery-v13-609d34', 'input'), io('u2-sign-batch', 'dbx-v4-609d34', 'input'),
  io('u2-build-esp', 'gbl-v4mig-609d34', 'input'), io('u2-build-esp', 'esp-recovery-609d34', 'output'),
  io('u2-sign-esp', 'esp-recovery-609d34', 'input'),
  io('u2-stage', 'dbx-v4-609d34', 'input'), io('u2-stage', 'esp-recovery-609d34', 'input'), io('u2-stage', 'recovery-v13-609d34', 'input'),
  io('u2-run-dbx', 'dbx-v4-609d34', 'input'), io('u2-run-esp', 'esp-recovery-609d34', 'input'), io('u2-run-recovery', 'recovery-v13-609d34', 'input'),
  io('u2-revoke-db-v1', 'dbx-db-v1-auth', 'input'),
];

export type Gate = { gateId: string; label: string; kind: 'owner-approval' | 'person-at-unit'; holder: 'owner'; state: 'open' | 'passed' | 'refused';
  decision: string; decidedAt: string; sourceId: string };
const gt = (gateId: string, label: string, kind: Gate['kind'], state: Gate['state'], decision: string, decidedAt: string): Gate =>
  ({ gateId, label, kind, holder: 'owner', state, decision, decidedAt, sourceId: 'session-transcript-20261207' });
export const gates: Gate[] = [
  gt('g-sign-inventory', 'inventory の db 鍵の署名', 'owner-approval', 'passed', '1Password での承認（日時は記録していない）', 'unknown'),
  gt('g-power-inventory', 'inventory が hlt で止まった #2 の電源の入れ直し', 'person-at-unit', 'passed', 'Done, power-cycled', '2026-12-07T07:35:44Z'),
  gt('g-build-chain', '#2 の回復を build して VM で全工程を試す', 'owner-approval', 'passed', 'Yes, build it', '2026-12-07T07:41:17Z'),
  gt('g-sign-batch', '移行の GBL、Recovery v13、dbx の UKI の署名', 'owner-approval', 'passed', 'Yes, sign them', '2026-12-07T08:09:35Z'),
  gt('g-sign-esp', 'ESP の回復の署名', 'owner-approval', 'passed', 'Yes, sign it（1 回目は 1Password が返さず、Yes, resend で 2 回目）', '2026-12-07T08:27:27Z'),
  gt('g-run-unit', '#2 での dbx の追加と disk の書き換え', 'owner-approval', 'passed', 'Yes, run it', '2026-12-07T08:28:20Z'),
  gt('g-revoke-db-v1', '#2 の dbx に db v1 を追加する（db v1 の失効）', 'owner-approval', 'open', '', ''),
];

// seconds: digits, or 'unknown'. wait-for-holder runs from the agent's question to the holder's answer.
export type Measure = { measureId: string; processId: string; resource: Process['resource']; metric: 'wait-for-holder' | 'work' | 'wall';
  seconds: string; startedAt: string; endedAt: string; basis: 'session-transcript' | 'file-times' | 'tool-output'; sourceId: string };
const ms = (measureId: string, processId: string, resource: Measure['resource'], metric: Measure['metric'], seconds: string,
  startedAt: string, endedAt: string, basis: Measure['basis'], sourceId: string): Measure =>
  ({ measureId, processId, resource, metric, seconds, startedAt, endedAt, basis, sourceId });
const tx = 'session-transcript-20261207', vmc = 'vm-chain-609d34-20261207';
export const measures: Measure[] = [
  ms('m-sign-inventory', 'u2-sign-inventory', 'owner', 'wait-for-holder', 'unknown', '', '', 'session-transcript', tx),
  ms('m-comet-reconnect', 'u2-run-inventory', 'comet', 'wait-for-holder', '941', '2026-12-07T07:12:49Z', '2026-12-07T07:28:30Z', 'session-transcript', tx),
  ms('m-power-inventory', 'u2-run-inventory', 'owner', 'wait-for-holder', '61', '2026-12-07T07:34:43Z', '2026-12-07T07:35:44Z', 'session-transcript', tx),
  ms('m-build-gbl', 'u2-build-gbl', 'gad-cpu', 'work', '13', '', '', 'tool-output', vmc),
  ms('m-approve-build', 'u2-build-recovery', 'owner', 'wait-for-holder', '179', '2026-12-07T07:38:18Z', '2026-12-07T07:41:17Z', 'session-transcript', tx),
  ms('m-recovery-vm', 'u2-build-recovery', 'gad-cpu', 'work', '52', '2026-12-07T07:45:43Z', '2026-12-07T07:46:35Z', 'tool-output', vmc),
  ms('m-vm-chain-rework', 'u2-vm-chain', 'gad-cpu', 'wall', '702', '2026-12-07T07:48:19Z', '2026-12-07T08:00:01Z', 'file-times', vmc),
  ms('m-vm-chain', 'u2-vm-chain', 'gad-cpu', 'wall', '434', '2026-12-07T08:00:15Z', '2026-12-07T08:07:29Z', 'file-times', vmc),
  ms('m-approve-sign-batch', 'u2-sign-batch', 'owner', 'wait-for-holder', '26', '2026-12-07T08:09:09Z', '2026-12-07T08:09:35Z', 'session-transcript', tx),
  ms('m-approve-sign-esp', 'u2-sign-esp', 'owner', 'wait-for-holder', '1041', '2026-12-07T08:10:21Z', '2026-12-07T08:27:42Z', 'session-transcript', tx),
  ms('m-approve-run', 'u2-stage', 'owner', 'wait-for-holder', '17', '2026-12-07T08:28:03Z', '2026-12-07T08:28:20Z', 'session-transcript', tx),
  ms('m-run-dbx', 'u2-run-dbx', 'unit-2', 'wall', '43', '2026-12-07T08:29:08Z', '2026-12-07T08:29:51Z', 'tool-output', 'unit2-chain-device-20261207'),
  ms('m-pxe-stale', 'u2-run-recovery', 'unit-2', 'wall', '146', '2026-12-07T08:37:07Z', '2026-12-07T08:39:33Z', 'tool-output', 'unit2-chain-device-20261207'),
  ms('m-recovery-unit', 'u2-run-recovery', 'unit-2', 'work', '75', '2026-12-07T08:39:44Z', '2026-12-07T08:40:59Z', 'tool-output', 'unit2-chain-device-20261207'),
];

// ---------- Functions ----------

type QueryDefinition = { apiName: string; displayName: string; description: string; rid: string; version: string;
  parameters: Record<string, { dataType: { type: 'string' }; required: boolean }>; output: { type: 'string' } };
const query = (apiName: string, uuid: string, displayName: string, description: string, parameters: string[] = []): QueryDefinition => ({
  apiName, displayName, description, rid: `ri.function-registry.main.function.${uuid}`, version: '1.0.0',
  parameters: Object.fromEntries(parameters.map(name => [name, { dataType: { type: 'string' as const }, required: true }])),
  output: { type: 'string' },
});
export const deviceOperationsFunctions: QueryDefinition[] = [
  query('opProcedurePlan', '4c1e8a2f-7b3d-4e9a-8f6c-1d2b3a4c5e01', 'Procedure plan', '手順の段を順に、画面と項目と、まだ確かめていない段', ['procedureId']),
  query('opScreenPath', '5d2f9b3a-8c4e-4fab-9a7d-2e3c4b5d6f02', 'Screen path', '画面までのたどり方（親の画面と入り方）', ['screenId']),
  query('opUnitLatest', '6e3a0c4b-9d5f-4a0c-ab8e-3f4d5c6e7a03', 'Unit latest readings', '機体の項目ごとの最新の値', ['unitId']),
  query('opRunnableUnattended', '7f4b1d5c-ae6a-4b1d-bc9f-4a5e6d7f8b04', 'Runnable unattended', '人も owner の承認も要らず、全段が確かめ済みの手順'),
  query('opNextActions', '8a5c2e6d-bf7b-4c2e-8daf-5b6f7e8a9c05', 'Next actions', '手順で次にやること：agent が進める工程（run・continue）と、持ち主の判断を待つ工程（ask）', ['procedureId']),
  query('opProcessFlow', '9b6d3f7e-c08c-4d3f-9eb0-6c7a8f9bad06', 'Process flow', '工程を順に、状態、担い手、関門、入出力の成果物', ['procedureId']),
  query('opConstraint', 'ac7e4a8f-d19d-4e4a-afc1-7d8b9a0cbe07', 'Constraint', '資源ごとの計測済みの秒数、unknown の数、開いた関門の数。秒数の多い順（先頭が制約の候補）', ['procedureId']),
  query('opArtifactLineage', 'bd8f5b9a-e2ae-4f5b-b0d2-8e9cab1dcf08', 'Artifact lineage', '成果物を作った工程とその入力を、元までたどる', ['artifactId']),
];

export function opProcedurePlan(procedureId: string) {
  return steps.filter(s => s.procedureId === procedureId).sort((a, b) => a.seq - b.seq)
    .map(s => ({ seq: s.seq, actor: s.actor, screenId: s.screenId, itemId: s.itemId, instruction: s.instruction, input: s.input, expect: s.expect, state: s.state }));
}

export function opScreenPath(screenId: string) {
  const path: { screenId: string; reachedBy: string }[] = [];
  for (let s = screens.find(x => x.screenId === screenId); s; s = screens.find(x => x.screenId === s!.parentScreenId))
    path.unshift({ screenId: s.screenId, reachedBy: s.reachedBy });
  return path;
}

export function opUnitLatest(unitId: string) {
  const latest = new Map<string, Reading>();
  for (const r of readings.filter(x => x.unitId === unitId).sort((a, b) => a.observedAt.localeCompare(b.observedAt))) latest.set(r.itemId, r);
  return [...latest.values()].map(r => ({ itemId: r.itemId, value: r.value, observedAt: r.observedAt }));
}

export function opRunnableUnattended() {
  return procedures.filter(p => p.needsOwner === 'no' && steps.filter(s => s.procedureId === p.procedureId).every(s => s.state === 'verified' && s.actor !== 'operator'))
    .map(p => p.procedureId);
}

// What the agent does next. A process is actionable when its predecessor is done. If its gate is not passed, the
// agent asks the holder instead of acting. Owner-only work (sign) is 'ask' even after approval: the owner approves
// each 1Password prompt. A failed process returns 'retry' with its onFailure.
export function opNextActions(procedureId: string) {
  const byId = new Map(processes.map(p => [p.processId, p]));
  const gateOf = (id: string) => gates.find(g => g.gateId === id);
  const out: { processId: string; action: 'run' | 'continue' | 'ask' | 'retry'; actor: string; holder: string; runbook: string; expect: string }[] = [];
  for (const p of processes.filter(x => x.procedureId === procedureId).sort((a, b) => a.seq - b.seq)) {
    if (p.state === 'done') continue;
    if (p.afterProcessId && byId.get(p.afterProcessId)?.state !== 'done') continue;
    const gate = p.gateId ? gateOf(p.gateId) : undefined;
    const row = { processId: p.processId, actor: p.actor, runbook: p.runbook, expect: p.expect };
    if (gate && gate.state !== 'passed') out.push({ ...row, action: 'ask', holder: gate.holder });
    else if (p.state === 'failed') out.push({ ...row, action: 'retry', holder: '', runbook: p.onFailure || p.runbook });
    else if (p.state === 'in-progress') out.push({ ...row, action: 'continue', holder: '' });
    else if (p.actor === 'owner') out.push({ ...row, action: 'ask', holder: 'owner' });
    else out.push({ ...row, action: 'run', holder: '' });
  }
  return out;
}

export function opProcessFlow(procedureId: string) {
  return processes.filter(p => p.procedureId === procedureId).sort((a, b) => a.seq - b.seq).map(p => ({
    seq: p.seq, processId: p.processId, state: p.state, actor: p.actor, resource: p.resource, gate: p.gateId
      ? `${p.gateId}:${gates.find(g => g.gateId === p.gateId)?.state ?? 'missing'}` : '',
    inputs: processArtifacts.filter(x => x.processId === p.processId && x.role === 'input').map(x => x.artifactId),
    outputs: processArtifacts.filter(x => x.processId === p.processId && x.role === 'output').map(x => x.artifactId),
  }));
}

// Theory of constraints, step 1: where the time went. Only measured seconds are summed; 'unknown' is counted, never 0.
export function opConstraint(procedureId: string) {
  const ids = new Set(processes.filter(p => p.procedureId === procedureId).map(p => p.processId));
  const rows = new Map<string, { resource: string; seconds: number; waitSeconds: number; unknown: number; openGates: number }>();
  const at = (r: string) => rows.get(r) ?? rows.set(r, { resource: r, seconds: 0, waitSeconds: 0, unknown: 0, openGates: 0 }).get(r)!;
  for (const m of measures.filter(x => ids.has(x.processId))) {
    const row = at(m.resource);
    if (!/^\d+$/.test(m.seconds)) { row.unknown++; continue; }
    row.seconds += Number(m.seconds);
    if (m.metric === 'wait-for-holder') row.waitSeconds += Number(m.seconds);
  }
  for (const p of processes.filter(x => ids.has(x.processId) && x.state !== 'done' && x.gateId))
    if (gates.find(g => g.gateId === p.gateId)?.state === 'open') at('owner').openGates++;
  return [...rows.values()].sort((a, b) => b.seconds - a.seconds);
}

export function opArtifactLineage(artifactId: string): { artifactId: string; processId: string }[] {
  const seen = new Set<string>();
  const walk = (id: string): { artifactId: string; processId: string }[] => {
    if (seen.has(id)) return [];
    seen.add(id);
    const a = artifacts.find(x => x.artifactId === id);
    if (!a) return [];
    const by = a.producedByProcessId;
    const inputs = processArtifacts.filter(x => x.processId === by && x.role === 'input').map(x => x.artifactId);
    return [{ artifactId: id, processId: by }, ...inputs.flatMap(walk)];
  };
  return walk(artifactId);
}

export const deviceOperationsFunctionImplementations: Record<string, (...args: string[]) => unknown> = {
  opProcedurePlan, opScreenPath, opUnitLatest, opRunnableUnattended, opNextActions, opProcessFlow, opConstraint, opArtifactLineage,
};
