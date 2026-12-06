// 7735HS shipment device: how an operator or an agent reaches the device to debug an OTA,
// and which of those ways work with nobody at the device. Observed on RC 1796450117 (user build)
// on 2026-12-05. Self-contained: not yet linked into the shipment ontology.

export const deviceDebugAccessSourceId = 'awai-7735hs-device-debug-access-20261205';

export const deviceDebugAccessSources = [{
  sourceId: deviceDebugAccessSourceId,
  label: '7735HS 実機のデバッグ経路と OTA の受け渡し経路（RC 1796450117、2026-12-05）',
  tracker: 'AWAI-3612',
}];

export type Basis = 'observed-device' | 'read-from-build' | 'read-from-device-log' | 'inferred';
export type RouteState = 'works' | 'blocked' | 'untested';

// What a debug session needs to do on the device.
export type Operation =
  | 'read-screen' | 'key-input' | 'pointer-input' | 'reflash-factory' | 'read-logs' | 'run-shell'
  | 'transfer-ota' | 'apply-ota' | 'verify-slot-and-build';

export type Route = {
  routeId: string;
  label: string;
  image: 'release' | 'lab' | 'any';
  state: RouteState;
  // True when the route needs a person at the device or at the operator's keyboard for each use.
  needsPerson: boolean;
  operations: Operation[];
  blockedBy: string[];
  note: string;
  basis: Basis;
};

export const routes: Route[] = [
  { routeId: 'comet-screen-keys', label: 'Comet の画面とキーボード', image: 'any', state: 'works', needsPerson: false,
    operations: ['read-screen', 'key-input', 'verify-slot-and-build'], blockedBy: [],
    note: 'Tab、矢印、Enter、Space、小文字と数字の入力が届く。ブラウザ拡張からの Shift、Ctrl、Meta は届かない（「:」は「;」になる）。修飾キーは Comet のツールボックスのショートカットで送る（Shift+Tab を追加済み。Ctrl+Alt+Del は再起動）。修飾キーつきの組み合わせは、ログイン済みのブラウザから Comet の API（POST /api/hid/events/send_shortcut?keys=ControlLeft,AltLeft,Delete）でも送れる。2026-12-06 にこの API で再起動し、約 40 秒で 1796450122・slot b・green に戻った。adb が切れているときの再起動に使える。kernel が止まると効かず、ATX は配線が無いので強制の電源断はできない。Meta+I と Alt+Tab は送っても Android が反応しない。Escape を送ると Comet のキー取り込みが外れるので、映像をクリックし直す。ホームから Settings へ: Tab 2 回と Enter で Clock、Tab 6 回と Enter で Clock の設定、Down 5 回と Enter で Date & time、Left、Up 12 回、Enter で Settings の検索。ブラウザのカスタムタブは、URL 欄にフォーカスを置いて Escape を 2〜3 回送ると閉じる（送るたびに映像をクリックし直す）。URL 欄へは Shift+Tab を 1〜4 回送って入る。',
    basis: 'observed-device' },
  { routeId: 'comet-pointer', label: 'Comet のマウス', image: 'any', state: 'works', needsPerson: true,
    operations: ['pointer-input'], blockedBy: [],
    note: 'Absolute は Android に届かない。Relative は人の操作では動くが、ブラウザのポインタロックが要るため自動操作では保持できない。',
    basis: 'observed-device' },
  { routeId: 'comet-recovery-reflash', label: 'Comet の仮想メディアから Recovery で工場イメージを書き直す', image: 'any', state: 'works', needsPerson: false,
    operations: ['reflash-factory'], blockedBy: [],
    note: 'F7 の起動メニューから ISO（約 32 MB）を起動し、gad の配信から取得して全区画を読み戻す。ユーザーデータは消える。',
    basis: 'observed-device' },
  { routeId: 'comet-virtual-usb-ota', label: 'Comet の仮想 USB に OTA の ZIP を載せる', image: 'any', state: 'blocked', needsPerson: false,
    operations: ['transfer-ota'], blockedBy: ['comet-large-image-upload', 'fstab-no-external-media'],
    note: '1.4 GB の FAT32 イメージの URL 取り込みが開始直後に失敗する（3 回）。載せられても Android は外部メディアをマウントしない。',
    basis: 'observed-device' },
  { routeId: 'usb-stick-ota', label: 'USB メモリで OTA の ZIP を渡す', image: 'release', state: 'blocked', needsPerson: true,
    operations: ['transfer-ota'], blockedBy: ['fstab-no-external-media'],
    note: 'exFAT の USB を差しても Updater のファイル選択に出ない。',
    basis: 'observed-device' },
  { routeId: 'wired-lan-dhcp', label: '有線 LAN（ラボに DHCP を用意）', image: 'any', state: 'works', needsPerson: false,
    operations: [], blockedBy: [],
    note: 'ラボの有線 LAN には DHCP が無い。gad で実機の MAC だけに応える DHCP を動かし、LAN のルーター（10.10.10.1）と公開 DNS を渡す。インターネットに届かない設定ではアプリの通信が出ない（ethernet-needs-validated-network）。DHCP の内容を変えたら実機を再起動する。サブネットマスクは 255.255.255.248、実機は 10.10.10.6 にする。gad（10.10.10.22）が実機から見てリンク外になり、ルーター経由で届く（download-blocked-on-local-network の回避）。',
    basis: 'observed-device' },
  { routeId: 'browser-download-ota', label: '実機のブラウザで gad から OTA を取得', image: 'release', state: 'works', needsPerson: false,
    operations: ['transfer-ota'], blockedBy: [],
    note: 'キーボードだけで URL を入れ、Download file の確認で Download を押す。配信元が実機と同じサブネットにあると取得が始まらない（download-blocked-on-local-network）。DHCP で実機のマスクを /29 にして gad をリンク外にすると、1.25 GB を 12 秒で取得した（2026-12-05 08:31 UTC）。ファイルは Downloads に入る。',
    basis: 'observed-device' },
  { routeId: 'updater-local-install', label: 'Updater の Install local update', image: 'any', state: 'works', needsPerson: false,
    operations: ['apply-ota'], blockedBy: [],
    note: 'Settings > System > System updates > Install local update。ファイル選択の Recent に ota.zip が出る。取り込み後に項目を開いて Install、確認で OK（Tab 1 回で OK）、約 1 分で Update pending reboot、Reboot。1796450117（スロット a）から 1796450118（スロット b、verified boot green）へ更新できた（2026-12-05 08:42 UTC）。',
    basis: 'observed-device' },
  { routeId: 'bugreport-upload', label: 'バグレポートを取り、実機のブラウザから gad へ送る', image: 'any', state: 'works', needsPerson: false,
    operations: ['read-logs', 'verify-slot-and-build'], blockedBy: [],
    note: 'Developer options > Bug report > Report（Tab 4 回で Full report、5 回で Report）。2〜4 分後に Bug reports にできる ZIP を、ブラウザで http://10.10.10.22/up のファイル選択から選んで Upload する。gad の lab-http.py が uploads/ に保存する。logcat、dumpsys、プロパティ（ビルド番号、スロット、verified boot の状態）が読める。取得はその時点までの記録で、連続した監視ではない。',
    basis: 'observed-device' },
  { routeId: 'adb-wireless-debugging', label: 'Wireless debugging', image: 'release', state: 'works', needsPerson: false,
    operations: ['read-screen', 'key-input', 'pointer-input', 'read-logs', 'run-shell', 'transfer-ota', 'apply-ota', 'verify-slot-and-build'], blockedBy: [],
    note: 'Wi-Fi 接続時だけ有効になる。有線 LAN がつながっているあいだは Wi-Fi が接続しないので使えない（wifi-no-connect-while-ethernet）。最初の準備には人が要る: アクセスポイントのパスワード入力、有線を外す、「Allow wireless debugging on this network?」で Always allow を付けて Allow、Developer options > Wireless debugging > Pair device with pairing code。ペアリングは Mac から adb mdns services で _adb-tls-pairing の宛先を取り、adb pair で行う。1796450119 で確認（2026-12-06 00:40 UTC）: ペアリング後に adb connect、getprop でビルド 1796450119、スロット a、verified boot green を読めた。adb reboot の後は誰も操作せずに Wireless debugging が有効に戻り、ポートは変わるが mdns の _adb-tls-connect から再接続できた（ロック画面のまま）。user ビルドなので root は無い。adb だけで OTA を 1 周できた（2026-12-06 00:58 UTC）: adb push で /sdcard/Download/ へ 1.25 GB を 216 秒、実機側の sha256 一致。am start -n org.lineageos.updater/.UpdatesActivity、uiautomator dump で画面要素と座標を読み、input tap で Install local update → Downloads → ファイル → Install → OK。update_engine は ErrorCode::kSuccess、adb reboot の後にスロット b、verified boot green。画面は uiautomator dump と screencap、操作は input tap / keyevent で行う（Comet と違いポインタも効く）。Recent 一覧には adb で置いたファイルが出ないので Downloads から選ぶ。起動成功マークは bootctl が無いので logcat の「Checkpoint: Marked slot as booted successfully」で読む（スロット b で 00:59:38 UTC に確認、その後の再起動でも b のまま）。有線を外しているあいだは gad（10.10.10.22）の配信とアップロードの経路は使えない。 この 1 周を script にした（awai-os#673、android/desktop/pc-ab-device/lab/ota_cycle.py、AWAI-4303）。7735HS で人の操作なしに実行（2026-12-06 06:42〜06:44 UTC）: 署名済みの 1796450121 を再適用、スロット b → a、verified boot green、起動成功マークあり、exit 0、2 分 31 秒。1 回目は「Update imported」の通知で止まり、分岐を足した 2 回目で通った。script は署名をせず、鍵を読まず、ロック画面の認証を入力しない。人が要るのは、新しい版の署名（owner の 1Password 承認）と、/data を消した後の Wi-Fi 設定とペアリング。 公開インターネット経由の 1 周（配信元 ota.awai.network から実機が取得）は awai-os#674 の deploy/ota-feed/REMOTE-OTA-DEBUG.md に手順をまとめた（owner 指示 2026-12-06、AWAI-4305）。この経路は /data を消さないので Wi-Fi の再設定は起きない。人が要るのは release manifest の Ed25519 署名、公開の承認、Updater の「Automatic PC maintenance」を 1 回オンにする操作（既定はオフ）。実機が feed から更新を受け取った記録はまだ無く（gate ota-from-feed）、LAN の外から結果を読む経路も無い（同じ LAN の Mac に Tailscale で入って adb を使う方法だけ）。feed の読み戻しは 2026-12-06 07:00 UTC に HTTP 200 の空配列。gad のラボ用 AP（service awai-lab-ap、開放・隔離）は一度起動して止めた。定義は gad の /etc/awai-lab-ap に残し、service は無効。',
    basis: 'observed-device' },
  { routeId: 'adb-tcp-lab', label: 'ラボ版の adb（有線、TCP 5555、事前承認キー）', image: 'lab', state: 'untested', needsPerson: false,
    operations: ['read-logs', 'run-shell', 'transfer-ota', 'apply-ota', 'verify-slot-and-build'], blockedBy: [],
    note: '認証は有効のまま、/product/etc/security/adb_keys の公開鍵だけを受け付ける。起動後に init が adbd を TCP で起動する。出荷しない。イメージは作成済み（super.raw a8c50b27…、QA 鍵の vbmeta）。製品鍵での vbmeta 署名と実機への書き込みは未実施。',
    basis: 'read-from-build' },
  { routeId: 'netconsole-lab', label: 'ラボ版の netconsole と logcat の kmsg 送出', image: 'lab', state: 'works', needsPerson: false,
    operations: ['read-logs'], blockedBy: [],
    note: 'kernel ログ、logcat、SELinux の拒否を gad の UDP 6666 で受ける。平文で LAN に出る。',
    basis: 'read-from-device-log' },
];

export type Finding = {
  findingId: string;
  label: string;
  area: 'product' | 'lab';
  state: 'open' | 'fix-candidate-built' | 'fixed-on-device';
  evidence: string;
  basis: Basis;
  fixCarrier: 'ota' | 'lab-setup' | 'none';
};

export const findings: Finding[] = [
  { findingId: 'fstab-no-external-media', label: 'USB メモリと SD が Android に出ない', area: 'product', state: 'open',
    evidence: 'androidboot.fstab_suffix=generic_awai_ab。vendor/etc/fstab.generic_awai_ab に voldmanaged の行が無い。fstab.generic にある mmc、cdrom、usb の 3 行が引き継がれていない。ドライバと fsck は入っている。3 行を足したラボ版を作成済み（実機では未確認）。',
    basis: 'read-from-build', fixCarrier: 'ota' },
  { findingId: 'wifi-supplicant-add-iface', label: '新しく起動した wpa_supplicant への最初の Wi-Fi 開始が失敗し、無効に戻る', area: 'product', state: 'fixed-on-device',
    evidence: 'ファームは原因ではない（rtw89_8851be は 0.29.41.5 を読み込み、2 回目のオンでは周囲のネットワークが一覧に出る）。1796450118 で、wifi_on=1 の起動（4 回）と、オフにした後の最初のオン（2026-12-05 14:26:55 UTC）の両方で CMD_STA_START_FAILURE。後者のバグレポートでは、新しく起動した wpa_supplicant が Init sm まで進んだ後、ISupplicantStaIface.addIface が service specific exception（code 1）を返し、Unable to add iface wlan0 になる。固定版ソース（external/wpa_supplicant_8 4d70ee05）では、P2P が有効だと最初に足したインターフェースが P2P 管理用になり、AIDL には P2P オブジェクトとして登録されるので、直後の station 検索が失敗する。この登録の分岐はログに出ないため未観測（ソースからの推定）。次の試行は同じプロセスに 2 つ目の wlan0 を重ねて成功する（成功時だけ Match already configured が 28 行）。修正候補: /vendor/etc/wifi/wpa_supplicant_overlay.conf に p2p_disabled=1（awai-os PR #665、merge 済み）。これを入れた 1796450119 のターゲットファイルを QA 鍵で作成済み（vendor.img 92cff2a3…）。1796450119 を OTA で適用した実機（スロット a、verified boot green）で確認した（2026-12-05 23:55 UTC）: 再起動後は操作なしで Wi-Fi が有効のまま、オフ→オンも 1 回目で有効になる。バグレポートでは新しく起動した wpa_supplicant で Successfully setup Iface wlan0、CMD_STA_START_FAILURE は 0 件、numSetupClientInterfaceFailureDueToSupplicant=0。アクセスポイントへの接続は未確認。',
    basis: 'read-from-device-log', fixCarrier: 'ota' },
  { findingId: 'wifi-no-connect-while-ethernet', label: '有線 LAN の接続中は Wi-Fi がアクセスポイントに接続しない', area: 'lab', state: 'fixed-on-device',
    evidence: '1796450119 で保存済みのネットワークを Settings から選んでも Saved のまま。バグレポート（2026-12-06 00:24 UTC）では connectToUserSelectNetwork の直後に「CMD_START_CONNECT but no requests and not connected, bailing」で、認証まで進まない。同じ時点で有線は Ethernet CONNECTED、検証済み。Settings の Internet に「To switch networks, disconnect ethernet」と表示される。有線が既定のネットワークのあいだは Wi-Fi への接続要求が出ないと読める（フレームワークのコードは未確認）。有線を外すと操作なしで保存済みのアクセスポイントに接続した（2026-12-06 00:38 UTC、wlan0 に DHCP のアドレス、既定のネットワークが Wi-Fi で検証済み、adb から確認）。有線と Wi-Fi を同時に使う設定は無いままで、対処はラボの手順（Wi-Fi を使うあいだは有線を外す）。',
    basis: 'read-from-device-log', fixCarrier: 'lab-setup' },
  { findingId: 'wired-needs-dhcp', label: '有線 LAN は DHCP が無いと接続にならない', area: 'lab', state: 'fixed-on-device',
    evidence: 'eth0（r8169）はリンクアップし DHCPDISCOVER を出すが応答が無い。gad の DHCP から 10.10.10.251 を取得し ping に応答。',
    basis: 'observed-device', fixCarrier: 'lab-setup' },
  { findingId: 'ethernet-needs-validated-network', label: 'インターネットに届かない有線 LAN ではアプリが通信できない', area: 'product', state: 'open',
    evidence: 'ゲートウェイと DNS を gad（インターネットへ中継しない）にした状態: システムは DNS と接続確認（connectivitycheck.gstatic.com、www.google.com、play.googleapis.com、DoT 853）を送るが、ブラウザは同じ LAN の 10.10.10.22 に ERR_ADDRESS_UNREACHABLE で、実機からパケットが出ない。Settings の Internet に有線の項目が出ず「Networks available」。HTTP の 204 だけ返しても変わらない（HTTPS の確認は失敗のまま）。ゲートウェイを LAN のルーターにして再起動すると、時刻同期、Updater の更新確認、ブラウザの表示が通る。原因のコードは未特定。',
    basis: 'observed-device', fixCarrier: 'ota' },
  { findingId: 'download-blocked-on-local-network', label: 'ダウンロードが同じサブネットの配信元に接続できない', area: 'product', state: 'open',
    evidence: 'Jelly で Download を押すと DownloadManager のジョブは動くが、「failed to connect to /10.10.10.22 (port 80) ... after 20000ms」で WAITING_TO_RETRY を繰り返す（バグレポート 2026-12-05 08:23 UTC）。ローカルネットワーク保護が有効で、eth0 の 10.10.10.0/24 は ACCESS_LOCAL_NETWORK を持つ UID だけが通る。ブラウザ（Jelly）の UID は持ち、ダウンロード担当（com.android.providers.downloads）の UID は INTERNET だけ。配信元をリンク外にすると同じジョブが再試行で完了した。製品としての扱い（ダウンロード担当に権限を与えるか）は未決定。',
    basis: 'read-from-device-log', fixCarrier: 'ota' },
  { findingId: 'console-text-over-ui', label: '起動後の画面上端に kernel コンソールの文字が重なる', area: 'product', state: 'open',
    evidence: '1796450118 の起動後、Settings の検索画面の上端に init と kernel のログ行が重なって表示された（2026-12-05 08:45 UTC、2 回）。同じ行に「rtl_bt/rtl8851bu_fw not found」があり、Bluetooth のファームが入っていない。1796450117 では未確認。kernel のコマンドラインは console=tty0 と androidboot.console=tty0 で、quiet と loglevel の指定が無い（device/mainline/generic/BoardConfig.mk の 23 行と 32 行、1796450119 の vendor_boot の vendor_cmdline で確認）。このため kernel のメッセージが画面の VT に出続けると推定。直すには vendor_boot を変える必要がある。また、この表示は実機で使える数少ないログ経路でもある。表示を止めるかどうかは未決定。',
    basis: 'observed-device', fixCarrier: 'ota' },
  { findingId: 'rfkill-unblock-needs-su', label: '起動時の rfkill unblock が user ビルドで実行されない', area: 'product', state: 'open',
    evidence: 'init.generic.rc の early-init に exec u:r:su:s0 -- /vendor/bin/toybox_vendor rfkill unblock all がある（device/mainline/generic/configs/init/init.generic.rc 97 行）。su ドメインは userdebug_or_eng の中でしか定義されない（system/sepolicy/private/su.te）。ro.build.type=user では SELinux コンテキストを設定できず、init の子プロセスは _exit(127) で終わる。実機のログにも status 127 が出ている。toybox_vendor 自体には rfkill が入っている。Wi-Fi は 2 回目のオンで周囲のネットワークを一覧できるので、Wi-Fi は soft block されていないと見る。Bluetooth への影響は、ファームが無いため未確認。',
    basis: 'read-from-build', fixCarrier: 'ota' },
  { findingId: 'no-wired-adb', label: 'user ビルドで有線の adb を使えない', area: 'lab', state: 'fix-candidate-built',
    evidence: 'TCP 5555 は接続拒否。Settings に ADB over network が無く、Wireless debugging は Wi-Fi 接続時のみ。',
    basis: 'observed-device', fixCarrier: 'none' },
  { findingId: 'release-log-errors-1796450119', label: '起動後のログに毎回出るエラー（動作への影響は未確認）', area: 'product', state: 'open',
    evidence: '1796450119、スロット b、起動から約 5 分の logcat 全バッファ（16,189 行、2026-12-06 01:05 UTC、adb で取得）。FATAL EXCEPTION、ANR、Fatal signal は 0 件。avc の拒否は shell から読めるバッファには 0 件（kernel の audit は user ビルドの shell では読めないので、無いとは言えない）。繰り返すエラー: perfetto「Failed to create vsock://-1 … Failed to start the traced service」45 回、ISupplicantStaIface.setSuspendModeEnabled の service specific exception 5 回、stopRxFilter 4 回、AppOpService.setUidMode の RuntimeException 11 回（PermissionPolicyService から）、UsbDeviceManager「Failed to kick USB config」3 回、libgralloc_gm を含む行 3,119 行。Wi-Fi の接続、OTA、Itonami Store の起動は、これらが出ている状態で動いた。',
    basis: 'read-from-device-log', fixCarrier: 'ota' },
  { findingId: 'webview-webgpu-unavailable', label: '実機の WebView で WebGPU が使えない', area: 'product', state: 'open',
    evidence: '1796450119、スロット b、WebView 157.0.8103.78（2026-12-06 01:20 UTC）。Mac で probe ページを配信し、adb reverse で実機の http://localhost:8765/ として Jelly で開いた。isSecureContext は true、navigator.gpu はあるが requestAdapter() が null。WASM SIMD は使える。Vulkan ドライバは動いている（cmd gpu vkjson の deviceName は AMD Radeon 680M (RADV REMBRANDT)、ro.hardware.vulkan=radeon）が、pm list features に android.hardware.vulkan.* は 0 件。2026-11-18 の旧ビルドと同じ結果（awai-os docs/evidence/awai-3487-webgpu-20261118）。原因の候補は 2 つで、どちらも未検証: イメージが Vulkan の機能を宣言していない、または Chromium の Android 版 WebGPU がこの GPU を対象にしていない。Murakumo のブラウザ側 GPU 推論の前提になる（AWAI-4285）。',
    basis: 'observed-device', fixCarrier: 'ota' },
  { findingId: 'store-dev-signing-key', label: 'itonami Store が「開発用の署名鍵による配布です」と表示する', area: 'product', state: 'open',
    evidence: '1796450119 の itonami Store 0.1.17、「更新」タブ（adb、2026-12-06 01:55 UTC）。自動更新はオフで、毎回確認する設定。出荷前に、Store の配布署名が開発用のままでよいかの確認が要る。',
    basis: 'observed-device', fixCarrier: 'ota' },
  { findingId: 'lineage-branding', label: 'Updater とセットアップに LineageOS の表記が残る', area: 'product', state: 'open',
    evidence: 'System updates に「LineageOS 24.0」。Recent changes は download.lineageos.org を開く。セットアップに LineageOS features の画面。インターネットに届くと Updater は LineageOS の更新サーバーに問い合わせ、「No updates available」と表示する。',
    basis: 'observed-device', fixCarrier: 'ota' },
  { findingId: 'comet-large-image-upload', label: 'Comet が 1.4 GB のイメージを取り込めない', area: 'lab', state: 'open',
    evidence: 'Upload From URL が GET の直後に失敗（3 回、.img と .iso）。表示の空きは 5.12 GB。理由は未特定。',
    basis: 'observed-device', fixCarrier: 'none' },
  { findingId: 'comet-no-power-control', label: 'Comet から相手の機械の電源を入れられず、映像が無いと何も読めない', area: 'lab', state: 'open',
    evidence: '2026-12-06 14:41 UTC、Comet Q（RMQ1、kvmd 4.82）を 7735HS か旧型の 6600HS（どちらかは未確認）につないだ状態。API の読み取り: HID のキーボードは online・connected、mouse は offline、streamer の hdmi.signal は false で captured_fps は 0、ATX は enabled=false で電源 LED も読めない。Shift を 1 回送って 15 秒待っても信号は来なかった。機械の電源が切れているか HDMI が外れている（推定）。ATX の配線が無いので、人がいないと電源を入れられず、BIOS や起動画面も読めない。人なしで進めるには、Comet の ATX 基板を配線するか、BIOS の通電時自動起動（AC power on）を有効にする（設定の変更はオーナーの承認が要る）。追記: Comet の UI はログイン画面のままでも、同じブラウザから API（/api/auth/check 200）は使えた。',
    basis: 'observed-device', fixCarrier: 'lab-setup' },
  { findingId: 'lab-6600h-unit', label: 'Comet につないだラボ機は 7735HS ではなく 6600H 機で、内蔵 NVMe から起動できない', area: 'lab', state: 'open',
    evidence: '2026-12-06 14:51〜15:00 UTC、Comet Q（glkvm.local に 1Password で自動ログイン）で BIOS を読み取りだけで確認。AMI Aptio 5.24、UEFI 2.8 / PI 1.7、Project Version SELPV1_FP7RD9ZMM_4800_016 x64、Build 08/21/2026。CPU は AMD Ryzen 5 6600H、メモリ 24576 MB、NVMe YXF800E3-256GT、LAN は Realtek（MAC 0C-47-A9-60-99-4A）。Secure Boot は Enabled だが Not Active（System Mode Setup、PK 未登録）。Auto Power On は Power Off。起動順は PXE IPv4、PXE IPv6、HTTP IPv4、UEFI OS の順で、ネットワーク起動を繰り返す。F7 で UEFI OS を 1 回選んでもすぐ失敗した（起動できる OS が無い。原因は未確認）。Recovery v12 は 7735HS の識別子に固定しているので、この機械では止まる。ラボ機にするかどうか、Auto Power On と起動順を変えるかどうかはオーナーが決める。Serial と SMBIOS UUID は Linear AWAI-4311 に記録。',
    basis: 'observed-device', fixCarrier: 'lab-setup' },
  { findingId: 'lab-7735hs-unit-2', label: '2 台目の 7735HS は旧開発ビルドのままで、ネットワークが無く、Comet からは BIOS にも USB 起動にも入れない', area: 'lab', state: 'open',
    evidence: '2026-12-06 15:57〜16:12 UTC、Comet Q で確認（Linear AWAI-4315）。Android の設定: LineageOS 24.0-20261118-UNOFFICIAL-Generic_x86_64、Android 17、build CP2A.260605.016 test-keys、モデル名 MQ、ストレージ 62% 使用（空き 3.03 GB）。A/B の製品ビルドではない。serial console が有効で、UI が出るまでカーネルログが約 3〜4 分表示される。ロック画面に認証情報は無い。Wi-Fi と Bluetooth のアドレスは Unavailable（カーネルログで rtw89/rtw8851b_fw.bin の読み込みに失敗）、Ethernet も「接続なし」。一方、firmware の PXE は MAC 0C-47-A9-60-9D-34 で Media Present と表示する。gad の eno1 にはこの MAC のパケットが届かない（別のスイッチにつながっているとみられる）。起動順は PXE IPv4 → NVMe。Comet の USB（仮想メディア、読み取り専用の probe イメージ）は NVMe より後ろで、起動されなかった。再起動中に Comet から Delete、F2、F7 を 0.2 秒ごとに送っても Setup に入れなかった（Fast Boot で POST 中の USB キーボードを読まないとみられる。推測）。Comet の絶対座標マウスは認識されず、usb_rel（相対）なら操作できた。人がいないと、コールドブートで BIOS に入ることも、起動順を変えることもできない。',
    basis: 'observed-device', fixCarrier: 'lab-setup' },
  { findingId: 'signing-needs-owner', label: '起動できるイメージの作成には毎回オーナーの 1Password 承認が要る', area: 'lab', state: 'open',
    evidence: 'vbmeta は製品 AVB 鍵、OTA は ota-release 鍵で署名する。鍵は 1Password にあり、承認はオーナー本人が行う。',
    basis: 'observed-device', fixCarrier: 'none' },
  { findingId: 'wifi-2g-slow-transfer', label: 'Wi-Fi 経由の転送が 1〜3 MB/s と遅い', area: 'lab', state: 'fixed-on-device',
    evidence: '原因: 実機が 2.4 GHz の SSID（2432 MHz、20 MHz 幅、11ax）につながり、リンクは 143 Mbps が上限だった（RTL8851BE、rtw89_8851be、1 ストリーム。RSSI -51 dBm、再送と損失は 0）。Mac も同じ AP の 2.4 GHz にいて、Mac → 実機は同じ電波を 2 回使っていた。そのとき Mac 上のファイルの adb push は 7〜15 MB/s、gad → Mac → 実機の流し込みは 1〜3 MB/s、実機の直接ダウンロードは 5.3 MB/s。owner が実機を同じルータの 5 GHz の SSID に替えた後（2026-12-06 04:55 UTC、5180 MHz、送信 600 Mbps、受信 510〜600 Mbps、RSSI -51 dBm。Mac は 5 GHz・80 MHz 幅）: 実機の直接ダウンロードは 13.0 MB/s（300 MB）、adb push は 55.9 MB/s（66 MB）。端末の故障ではなく接続先の帯域の問題だった。/data を消すと Wi-Fi の設定も消えるので、その後は 5 GHz の SSID を選び直す。',
    basis: 'observed-device', fixCarrier: 'lab-setup' },
  { findingId: 'itonami-webview-egl-crash', label: 'Itonami（Tauri の app）が起動直後に落ちる: GPU デバイスの fd が標準出力の番号に載り、Rust の出力付け替えで壊れる', area: 'product', state: 'fixed-on-device',
    evidence: '1796450119 に awai-os main の store/distribution/dev-20261120-r106/itonami.apk（network.itonami.app 0.1.2、versionCode 1002、debug 署名、x86_64 あり）を adb install し、起動は毎回約 0.3 秒で落ちる（6 回、2026-12-06 04:08〜04:30 UTC）。同じ時点で Store と Jelly は cold start で表示できる（どちらも Skia OpenGL）。仕組み（実機で確認）: 起動直後の fd 0・1・2 は /dev/null。その後 gralloc（hardware/mainline/common/interfaces/graphics/allocator/gbm_mesa/src/gralloc_gbm_mesa.cpp:56 の open）が「opened device /dev/dri/renderD128, fd=1」を記録し、run-as で見た /proc/<pid>/fd は 1 と 2 が /dev/dri/renderD128 を指す。Tauri の実行系（tao 0.37 の ndk_glue.rs:335-336）はログ用に dup2(pipe, 1) と dup2(pipe, 2) を行うので、GPU デバイスの fd がパイプに置き換わる。直後に「gbm_bo_import failed: Function not implemented」→ GraphicBuffer の確保失敗 → chromium「eglCreateContext ES 3.0 failed with error EGL_BAD_ALLOC」、MESA「amdgpu: Failed to allocate a buffer」→ abort「drawRenderNode called on a context with no surface!」。Store も GPU デバイスを fd=1 で開くが、Java の app で付け替えをしないので動く。未特定: app のプロセスで fd 1 と 2 を誰が閉じているか。同じ実行系の Tauri の app（Yotei など）も同じ形で落ちる見込み（未実行）。直し方の候補: gralloc と Mesa のローダが開いた fd を 3 以上へ移す（fcntl F_DUPFD_CLOEXEC, 3）。OS 側の修正で、OTA が要る。 fd 1・2 を閉じる側も特定した（2026-12-06、AWAI-4299）: 同じ gralloc の include/log.h:38 の __redirect_standard_outputs() が stderr と stdout を /data/vendor の log へ freopen する。app のプロセスでは開けずに失敗し、失敗した freopen が stream を閉じる。再採取でも fd 1・2 は /dev/null → /dev/dri/renderD128 → pipe の順に変わった。修正: awai-os#671（merge 12821d0c、apply-gralloc-keep-stdio.sh が freopen を外す source patch を当てる。pinned 2856c8d4 に適用できることは確認、コンパイルと実機は未確認）。実機に届くのは次のイメージと OTA から。 実機での確認（2026-12-06 05:19 UTC、OS の patch ではなく前置ライブラリ）: stdout と stderr への freopen を何もしない libkeepstdio.so を wrap.sh の LD_PRELOAD で Itonami の検証用コピー（検証用鍵で署名）に入れると、DRM は fd=81 で開き、fd 1・2 は /dev/dri を指さず、gbm_bo_import と eglCreateContext の失敗は 0 件で、Sign In 画面が描画された。Sign In より先は未確認。 OS 側の修正を実機で確認（2026-12-06 05:52 UTC）: OTA 1796450121（1796450119 + /vendor/lib64/libgralloc_gm.so の freopen 呼び出し 2 か所を NOP にした binary patch、sha256 bf348999… → 8504e68d…）を Updater から適用し、スロット b、verified boot green。手を加えていない r106 の Itonami（前置ライブラリなし）で、fd 0・1・2 は /dev/null → 1・2 が pipe、DRM は fd=99、gbm_bo_import と eglCreateContext の失敗は 0 件、プロセスは生存し、Sign In 画面が描画された。binary patch であり、awai-os#671 の source patch を module として build したものではない。 同じ実行系の Yotei（awai-os main の store/distribution/dev-20261120-r106/yotei.apk、network.itonami.yotei、x86_64 あり）も 1796450121 で起動して一覧画面を描画した（2026-12-06 06:04 UTC、fd 1・2 は pipe、gbm_bo_import と eglCreateContext の失敗 0 件）。',
    basis: 'read-from-device-log', fixCarrier: 'ota' },
  { findingId: 'store-apps-arm64-only', label: 'Store の配布 APK の多くが arm64 だけで、7735HS（x86_64）に入らない', area: 'product', state: 'open',
    evidence: 'awai-os main の store/distribution にある APK 20 個の lib/ を読んだ（2026-12-06）。x86_64 を含むのは itonami（dev-20261116、r106）、yotei r106、hiring r107 の 4 個。native library が無いのは yotei（dev-20261116）、torihiki r103、shirohan r109 の 3 個。残り 13 個（deai、torihiki-bot、registry-assoc、paymentdrafts、securitiesdrafts、animeka、dougaka 2 版、gaka、gameka、isco2641、mangaka、ongakuka）は arm64-v8a だけ。実機で deai r104 の adb install は INSTALL_FAILED_NO_MATCHING_ABIS で失敗した（1796450121）。他の 12 個は実機では未実行。Store がこの機種に arm64 だけの app を見せるかは未確認。',
    basis: 'read-from-build', fixCarrier: 'none' },
];

// Routes that can perform the operation on the given image, optionally only those that need nobody present.
export function routesFor(operation: Operation, image: 'release' | 'lab', unattendedOnly = false): Route[] {
  return routes.filter(route => route.operations.includes(operation)
    && (route.image === 'any' || route.image === image)
    && route.state !== 'blocked'
    && (!unattendedOnly || !route.needsPerson));
}

const otaDebugOperations: Operation[] = ['read-screen', 'key-input', 'read-logs', 'transfer-ota', 'apply-ota', 'verify-slot-and-build'];

// Operations of an OTA debug cycle that no usable route covers without a person, per image.
export function unattendedGaps(image: 'release' | 'lab'): Operation[] {
  return otaDebugOperations.filter(operation => routesFor(operation, image, true).length === 0);
}

// What was exercised in an app on the device, and what was seen. Not defects: a record of coverage.
export type AppCheck = {
  appId: string;
  build: string;
  step: string;
  result: 'works' | 'fails' | 'not-run';
  evidence: string;
  basis: Basis;
};

export const appChecks: AppCheck[] = [
  { appId: 'network.awai.store', build: '1796450119', step: '起動して一覧を表示', result: 'works',
    evidence: 'itonami Store 0.1.17（versionCode 18、/system/product/app/AwaiStandardItonamiStore）。am start -W で COLD 起動 407 ms。Yotei のおすすめ、Torihiki v0.1.15（同梱アプリ）、「署名済みカタログ revision 16（2026-12-27 まで有効）」を表示。2026-12-06 01:03 UTC。',
    basis: 'observed-device' },
  { appId: 'network.awai.store', build: '1796450119', step: 'Torihiki の取得で確認画面が出る', result: 'works',
    evidence: '「取得」で「追加する前に」の画面: 配布元 Awai Network LLC、取得先 この Store に同梱、版 v0.1.15、大きさ 4.2 MB、送る情報、許可の範囲（今回の端末への追加 1 回）を表示。',
    basis: 'observed-device' },
  { appId: 'network.awai.store', build: '1796450119', step: '「今は追加しない」で何も追加されない', result: 'works',
    evidence: '拒否後はアプリの詳細に戻り、パッケージ数は 167 のまま、PackageInstaller のログは 0 件。',
    basis: 'observed-device' },
  { appId: 'network.awai.store', build: '1796450119', step: 'Yotei の詳細を表示', result: 'works',
    evidence: '「アプリの詳細」: Yotei v0.1.15、配布 Awai Network LLC、この Store に同梱、4.2 MB、「外部への送信や同期、通知配信は行いません」、「追加内容を確認」ボタン。画面 store-yotei.png（2026-12-06 01:43 UTC）。',
    basis: 'observed-device' },
  { appId: 'network.awai.store', build: '1796450119', step: '「更新」タブと検索', result: 'works',
    evidence: '「更新」: 自動更新オフ、追加済みアプリの更新なし。検索 torihiki で Torihiki が 1 件。force-stop 後の COLD 起動 386 ms、クラッシュと ANR は 0 件。',
    basis: 'observed-device' },
  { appId: 'network.awai.store', build: '1796450119', step: '「今回の追加を確認」で Torihiki が入り、起動する', result: 'not-run',
    evidence: '同意の操作はオーナーが行うため未実施。',
    basis: 'observed-device' },
  { appId: 'network.awai.store', build: '1796450119', step: '「署名付きカタログを確認」（オンライン）', result: 'not-run',
    evidence: '外部への通信と同意を伴うため未実施。',
    basis: 'observed-device' },
];

// The experience the owner named as the most important one (2026-12-06, AWAI-4285), as steps to accept on the device.
export type ExperienceStep = {
  stepId: string;
  label: string;
  state: 'accepted-on-device' | 'not-on-device' | 'not-run';
  evidence: string;
  basis: Basis;
};

export const coreExperience: ExperienceStep[] = [
  { stepId: 'murakumo-installed', label: 'Murakumo が実機に入り、起動する', state: 'not-on-device',
    evidence: '1796450119 の Awai / Itonami のパッケージは network.awai.store だけ。Store の署名済みカタログ revision 16 に載るのは Yotei と Torihiki の 2 個で、ライブラリは空（adb、2026-12-06 01:10 UTC）。',
    basis: 'observed-device' },
  { stepId: 'ollama-reachable', label: '当面の推論は Ollama を使う（オーナー指示 2026-12-06）: 実機から Ollama に届く', state: 'accepted-on-device',
    evidence: 'gad（Ryzen AI Max+ 395、Radeon 8060S、Ollama は ROCm で VRAM 49.0 GiB を検出）の Ollama 0.24.0（systemctl start で起動、モデル 0 個）に、Mac の ssh -L 11434 と adb reverse tcp:11434 を通して、実機のブラウザ（WebView 157）から GET /api/version が 200、往復 625 ms（2026-12-06 01:35 UTC）。これはデバッグ用の経路で、製品の経路（adb なし、操作ごとの同意）ではない。Mac に Ollama は無い。',
    basis: 'observed-device' },
  { stepId: 'load-text-model', label: 'テキストの推論モデルをロードする（当面は Ollama、のちに Murakumo）', state: 'not-run',
    evidence: '実機の資源: RAM 23.8 GB、AMD Radeon 680M、Vulkan 1.4 のドライバ（vulkan.radeon.so、cmd gpu vkjson が応答）、WebView 157.0.8103.78。/data は 16 GB で空き 10 GB（userdata 区画が 33,554,432 セクタ = 16 GiB で定義されている。Recovery の root-install-nvme.sh）。WebView の WebGPU は使えない（finding webview-webgpu-unavailable）。WASM SIMD は使える。',
    basis: 'observed-device' },
  { stepId: 'load-image-model', label: '画像の推論モデルをロードする（当面は Ollama 側、のちに Murakumo）', state: 'not-run',
    evidence: 'Ollama を使うあいだ、モデルは gad に置く（空き 126 GB）。Ollama が画像生成モデルを扱えるかは未確認。実機に置く場合は /data の空き 10 GB が上限になる。', basis: 'observed-device' },
  { stepId: 'agent-chat-text', label: 'Itonami app で agent と会話し、テキストが生成される', state: 'not-on-device',
    evidence: 'agent の app は実機にも Store のカタログにも無い。', basis: 'observed-device' },
  { stepId: 'agent-image', label: '会話から画像が生成される', state: 'not-run', evidence: '前の項目が先。', basis: 'observed-device' },
  { stepId: 'agent-web-research', label: 'ウェブの検索と調査の workflow が、操作ごとの同意つきで動く', state: 'not-run',
    evidence: '前の項目が先。実機の Wi-Fi はインターネットに届く（1.1.1.1 へ ping 2/2）。', basis: 'observed-device' },
  { stepId: 'awai-drive-encrypted', label: 'データが Awai Drive に分散・暗号化して保存され、再起動後に読める', state: 'not-on-device',
    evidence: 'Awai Drive のパッケージは実機に無い。', basis: 'observed-device' },
  { stepId: 'awai-drive-scale', label: '保存先を増やせる（スケール）', state: 'not-run', evidence: '前の項目が先。', basis: 'observed-device' },
];

// Steps of OTA debugging that still need a person, and what would remove the need.
export type HumanGate = {
  gateId: string;
  label: string;
  // 'removed': no person needed any more (verified). 'prepared': the means exists but is not verified
  // on the device. 'owner-decision': removing it changes who can sign or what the device trusts.
  state: 'removed' | 'prepared' | 'owner-decision';
  unattendedPath: string;
  evidence: string;
  basis: Basis;
};

export const humanGates: HumanGate[] = [
  { gateId: 'wired-wifi-switch', label: '有線と Wi-Fi の切り替え（ケーブルの抜き差し）', state: 'prepared',
    unattendedPath: 'ケーブルは挿したままにし、gad の DHCP を切り替えに使う。gad の awai-3612-device-dhcp/wired-mode.sh on で有線（gad の HTTP、Recovery の取得）、off で Wi-Fi（adb）。リースは 2 分。',
    evidence: '実機の shell に Ethernet を止めるコマンドは無い（cmd ethernet は実装なし、svc に ethernet なし、2026-12-06）。有線は DHCP が無いと接続にならない（finding wired-needs-dhcp）。スクリプトは gad 上で off → on → off を確認し、いまは off。ケーブルを挿した状態での実機の切り替わりは未確認（ケーブルを 1 回挿し直す必要がある）。',
    basis: 'inferred' },
  { gateId: 'adb-pairing', label: 'Wireless debugging の最初のペアリング', state: 'prepared',
    unattendedPath: 'ペアリングは OTA と再起動をまたいで残る。許可のダイアログ、ペアリング画面、コードの読み取りは Comet のキーと画面でできる。人が要るのは /data を消した後のアクセスポイントのパスワード入力だけ。',
    evidence: '1796450119 で OTA（a→b）と再起動 3 回の後も再接続できた。ペアリングの操作は 2026-12-06 に Comet だけで実施。Recovery の書き直しは /data を消す（root-install-nvme.sh が misc、awai_ab_metadata、userdata を工場状態に戻す）ので、その後は Wi-Fi の設定とペアリングが無くなる。OTA の反復だけなら人は要らない。パスワード入力を無くすには、ラボ専用のアクセスポイント（gad の設定変更が要る）か、ラボ版の事前承認キー（route adb-tcp-lab、未検証）が要る。',
    basis: 'observed-device' },
  { gateId: 'ota-signing', label: '新しい OTA と vbmeta の署名（1Password の承認）', state: 'owner-decision',
    unattendedPath: '候補 A: gad に置くラボ専用の鍵と、それを信頼するラボ版イメージで OTA の反復を回し、製品鍵の署名はリリースごとに 1 回だけ承認する。候補 B: 署名専用に範囲を絞った 1Password のサービスアカウント。候補 C: いまのまま、署名の手前（ビルド、ターゲットファイル、未署名 OTA、digest）までを無人で用意し、承認をまとめる。',
    evidence: '製品 AVB 鍵と ota-release 鍵は 1Password にあり、承認はオーナー本人（finding signing-needs-owner）。誰が署名できるか、実機が何を信頼するかを変えるので、エージェントは決めない。',
    basis: 'inferred' },
];

// Models surveyed for the 7735HS itself (RAM 23.8 GB shared with the GPU), from the Hugging Face API on
// 2026-12-06: file sizes and license tags only. Model cards and benchmarks were not read, nothing was
// downloaded, and none has run on the device.
export type ModelCandidate = {
  role: 'text' | 'image' | 'speech-to-text' | 'text-to-speech';
  repo: string;
  sizeGb: number;
  license: string;
  recommended: boolean;
  note: string;
};

export const modelCandidates: ModelCandidate[] = [
  { role: 'text', repo: 'prism-ml/Ternary-Bonsai-2.5-27B-GGUF', sizeGb: 7.88, license: 'apache-2.0', recommended: false,
    note: 'PQ2_0 7.25 GB と画像入力の mmproj 0.63 GB。PTQ1_0 は 5.99 GB。PQ2_0 と PTQ1_0 は PrismML の llama.cpp fork が要る（inferenceRuntimes）。stock 向けの Q2_0 は 7.67 GB。' },
  { role: 'text', repo: 'prism-ml/Ternary-Bonsai-2-9B-gguf', sizeGb: 2.42, license: 'apache-2.0', recommended: true, note: 'PQ2_0。画像入力可。owner 決定 2026-12-06 でテキストの既定。' },
  { role: 'text', repo: 'google/gemma-4-12B-it-qat-q4_0-gguf', sizeGb: 6.98, license: 'apache-2.0', recommended: false, note: '標準の GGUF。' },
  { role: 'text', repo: 'openbmb/MiniCPM5-15B-A2.5B-GGUF', sizeGb: 9.12, license: 'apache-2.0', recommended: false, note: 'Q4_K_M。' },
  { role: 'text', repo: 'unsloth/Qwen3.8-27B-GGUF', sizeGb: 9.9, license: 'apache-2.0', recommended: false, note: 'Q2_K_XL。Q4_K_M は 16.6 GB。' },
  { role: 'image', repo: 'prism-ml/bonsai-image-ternary-4B-gemlite-2bit', sizeGb: 4.53, license: 'apache-2.0', recommended: true, note: 'transformer、text encoder、VAE 込み。' },
  { role: 'image', repo: 'abenzerps/Qwen-Image-2.1-Turbo-Quantized', sizeGb: 4.13, license: 'other', recommended: false, note: 'Q4_0。text encoder は別。' },
  { role: 'speech-to-text', repo: 'openai/whisper-large-v3-turbo', sizeGb: 1.62, license: 'mit', recommended: true, note: '日本語のタグあり。' },
  { role: 'speech-to-text', repo: 'Reson8/Rumble-2-Flash', sizeGb: 1.4, license: 'apache-2.0', recommended: false, note: '日本語のタグあり。' },
  { role: 'text-to-speech', repo: 'openbmb/VoxCPM2', sizeGb: 5.0, license: 'apache-2.0', recommended: true, note: '日本語のタグあり。' },
  { role: 'text-to-speech', repo: 'k2-fsa/OmniVoice', sizeGb: 3.3, license: 'unknown', recommended: false, note: '日本語のタグあり。ライセンスのタグが無い。' },
  { role: 'text-to-speech', repo: 'hexgrad/Kokoro-82M', sizeGb: 0.33, license: 'apache-2.0', recommended: false, note: '日本語のタグなし。' },
];

// Total weight size of the recommended set, in GB. The device has about 20.9 GB free after boot.
export function recommendedSetSizeGb(): number {
  return modelCandidates.filter(model => model.recommended).reduce((sum, model) => sum + model.sizeGb, 0);
}


// Which runtime loads the owner's default text model (measured 2026-12-06 on gad and on the 7735HS).
export type InferenceRuntime = {
  runtimeId: string;
  revision: string;
  loadsBonsai25: 'yes' | 'no' | 'not-run';
  evidence: string;
  basis: Basis;
};

export const inferenceRuntimes: InferenceRuntime[] = [
  { runtimeId: 'ollama', revision: '0.24.0', loadsBonsai25: 'no',
    evidence: 'ollama pull hf.co/prism-ml/Ternary-Bonsai-2.5-27B-GGUF:Q2_0 は成功するが、取得されるのは PQ2_0 のファイル（sha256 103a11c94324…、7.253 GB）で、実行は「tensor output.weight has invalid ggml type 142」で失敗する（gad、2026-12-06 01:51 UTC）。Ollama 自体は 7735HS 上で起動する（glibc 一式を /data/local/tmp/o に置き、CPU のみ、メモリ 22.7 GiB を検出）。',
    basis: 'read-from-device-log' },
  { runtimeId: 'llama.cpp-upstream', revision: 'b13023 (7258196b)', loadsBonsai25: 'no',
    evidence: 'PQ2_0 を「invalid ggml type 142. should be in [0, 44)」で拒否する（gad）。モデルカードは stock 向けに Q2_0（7.673 GB、b11556 以降）を挙げるが、そのファイルは未取得・未実行。',
    basis: 'read-from-device-log' },
  { runtimeId: 'llama.cpp-prismml-fork', revision: 'PrismML-Eng/llama.cpp ba8becbe', loadsBonsai25: 'yes',
    evidence: 'gad で AVX2 向け・CPU のみ（GGML_NATIVE=OFF）でビルドし、PQ2_0 を読んで生成できた。gad の CPU 8 スレッドで prompt 14.9 token/s、生成 5.8 token/s（llama-bench -p 64 -n 32 -r 1）。',
    basis: 'read-from-device-log' },
];

// Generation measured on the 7735HS itself (build 1796450119, 16 threads available, RAM 23.8 GB).
export type DeviceInferenceRun = {
  model: string;
  runtime: string;
  backend: 'cpu' | 'vulkan';
  promptTokensPerSecond: number;
  generatedTokensPerSecond: number;
  residentMemoryGb: number | 'unknown';
  measuredAt: string;
  note: string;
};

export const deviceInferenceRuns: DeviceInferenceRun[] = [
  { model: 'prism-ml/Ternary-Bonsai-2.5-27B-GGUF PQ2_0 + mmproj Q8_0', runtime: 'llama.cpp-prismml-fork', backend: 'cpu',
    promptTokensPerSecond: 12.3, generatedTokensPerSecond: 4.4, residentMemoryGb: 9.3, measuredAt: '2026-12-06T02:47Z',
    note: 'llama-server、8 スレッド、context 8192。日本語の質問 1 回（prompt 63 token、生成 56 token、うち思考 215 文字）で「日本の首都は東京です。」と答えた。読込はページキャッシュに載った状態で 2.2 秒。llama-bench（-p 64 -n 32 -r 1）は 12.5 / 4.35 token/s。ファイルの sha256 は実機上で 103a11c94324… と一致。glibc 一式を /data/local/tmp/o に置いて adb shell から実行したもので、アプリからの実行ではない。' },  { model: 'prism-ml/Ternary-Bonsai-2.5-27B-GGUF PQ2_0', runtime: 'llama.cpp-prismml-fork (Android NDK r27d, Vulkan)', backend: 'vulkan',
    promptTokensPerSecond: 46.2, generatedTokensPerSecond: 4.2, residentMemoryGb: 'unknown', measuredAt: '2026-12-06T03:05Z',
    note: 'llama-bench -ngl 99 -p 64 -n 32 -r 1。bionic ネイティブのバイナリが実機の libvulkan.so を使い、Vulkan0: AMD Radeon 680M (RADV REMBRANDT)、12150 MiB を検出した。CPU と比べて prompt 処理は 3.7 倍、生成は同じ。生成の速さは GPU でも上がらない。' },  { model: 'prism-ml/Ternary-Bonsai-2-9B-gguf PQ2_0', runtime: 'llama.cpp-prismml-fork (Android NDK r27d, Vulkan)', backend: 'cpu',
    promptTokensPerSecond: 80.3, generatedTokensPerSecond: 12.2, residentMemoryGb: 'unknown', measuredAt: '2026-12-06T03:45Z',
    note: 'llama-bench -ngl 0 -t 8 -p 64 -n 64 -r 2。ファイル（2.42 GB）は実機が Hugging Face から直接取得し、sha256 7a89ab48f503… が実機上で一致。' },
  { model: 'prism-ml/Ternary-Bonsai-2-9B-gguf PQ2_0', runtime: 'llama.cpp-prismml-fork (Android NDK r27d, Vulkan)', backend: 'vulkan',
    promptTokensPerSecond: 144.9, generatedTokensPerSecond: 13.5, residentMemoryGb: 3.1, measuredAt: '2026-12-06T03:50Z',
    note: 'llama-bench -ngl 99 は prompt 144.9、生成 13.7 token/s。llama-server（全層 GPU、context 8192）での日本語の会話 1 回は、思考なし（enable_thinking false）で 345 token を 25.5 秒、13.5 token/s。読込 4 秒。メモリは MemAvailable の減り 3.1 GB で見た値。思考ありの既定では 500 token をすべて思考に使い、答えが出なかった。文は自然な日本語だが、京都の観光地の説明に事実の誤りがあった（実在しない地名、場所の取り違え）。' },];

// Slowest generation speed that counts as usable in a conversation on this device. Owner instruction
// 2026-12-06: pick only what generates at a practical speed for a 7735HS user. The number is the
// agent's working threshold, not an owner decision.
// Image generation measured on the 7735HS itself.
export const deviceImageRuns = [
  { pipeline: 'Qwen Image 2.1 Turbo Q4_0 (4.13 GB) + Qwen3-VL-8B abliterated Q4_K_M (5.03 GB, the Ollama model the owner named) + VAE (0.68 GB)',
    runtime: 'stable-diffusion.cpp 6f3aac6 (Android NDK r27d, Vulkan)', size: '512x512', steps: 4, totalSeconds: 49,
    encodeSeconds: 3.4, sampleSeconds: 35.9, decodeSeconds: 8.7, measuredAt: '2026-12-06T04:25Z',
    note: 'adb shell から sd-cli を 1 回。3 ファイルの sha256 は実機上で一致。富士山と桜と分かる絵が出たが、粒状のノイズが多い（gad の GPU の結果と同じ絵で、gad は 12.4 秒）。ステップ数や量子化を変えた比較はまだ無い。' },
];

export const practicalTokensPerSecond = 10;

export function practicalOnDevice(run: DeviceInferenceRun): boolean {
  return run.generatedTokensPerSecond >= practicalTokensPerSecond;
}

// Owner requirement 2026-12-06: when loading a model, the user picks from staff picks and recommended
// models, as in LM Studio. The owner's defaults are below; whether each can be a pick is decided by
// what was measured on the device.
export type StaffPick = {
  role: ModelCandidate['role'];
  ownerDefault: string;
  state: 'measured-practical' | 'measured-too-slow' | 'measured' | 'not-a-fit' | 'not-measured';
  evidence: string;
};

export const staffPicks: StaffPick[] = [
  { role: 'text', ownerDefault: 'Ternary Bonsai 2 9B (prism-ml/Ternary-Bonsai-2-9B-gguf PQ2_0)', state: 'measured-practical',
    evidence: 'owner 決定 2026-12-06: テキストの既定は 9B。実機の GPU（Vulkan、Radeon 680M）で生成 13.5 token/s、メモリ約 3.1 GB（deviceInferenceRuns）。思考を切って使う（思考ありの既定では 500 token を思考に使い切った）。答えに事実の誤りが混じった。それまでの既定だった Bonsai 2.5 27B は CPU 4.4、GPU 4.2 token/s で、選べる候補として残す。' },
  { role: 'image', ownerDefault: 'Qwen Image 2.1 Turbo + eriktonon/qwen-image-2.1-turbo-uncensored (Ollama)', state: 'measured-practical',
    evidence: 'Ollama のモデルは単体では画像を生成しない（/api/show の capabilities は completion と vision、中身は Qwen3-VL-8B の Q4_K_M、5.03 GB）。これは Qwen Image 2.1 のテキストエンコーダにあたる。拡散モデル（abenzerps/Qwen-Image-2.1-Turbo-Quantized の Q4_0、4.13 GB、sha256 b07cd52d7dd2…）と VAE（Comfy-Org/Qwen-Image-2.1、0.68 GB）を足し、stable-diffusion.cpp（6f3aac6、Vulkan）で、gad の GPU（Radeon 8060S）では 512×512・4 ステップの画像 1 枚が合計 12.4 秒で出た（富士山と桜と分かるが粒状のノイズが多い、2026-12-06 03:10 UTC）。3 ファイルで 9.84 GB。実機（Radeon 680M）では同じ設定で 1 枚 49 秒（deviceImageRuns）。owner 決定 2026-12-06: 49 秒 / 枚とこの画質で採用。' },
];

// Critical path (CPM) for "the owner's default models generate at a practical speed on the 7735HS".
// Durations are minutes: measured where done, estimated otherwise. Updated with each progress record.
export type PathTask = {
  taskId: string;
  label: string;
  dependsOn: string[];
  minutes: number;
  state: 'done' | 'running' | 'pending' | 'blocked';
  note: string;
};

export const inferencePath = {
  updatedAt: '2026-12-06T05:00Z',
  tasks: [
    { taskId: 'runtime', label: 'Bonsai 2.5 を読める実行系を特定してビルド', dependsOn: [], minutes: 25, state: 'done', note: 'PrismML fork、CPU。' },
    { taskId: 'transfer-27b', label: '27B を実機へ転送して照合', dependsOn: [], minutes: 65, state: 'done', note: 'Wi-Fi が遅く、接続の張り直しで 1 回やり直した。' },
    { taskId: 'cpu-27b', label: '27B を CPU で実測', dependsOn: ['runtime', 'transfer-27b'], minutes: 5, state: 'done', note: '4.4 token/s。' },
    { taskId: 'vulkan-build', label: 'Android 向けに Vulkan 付きでビルド（NDK）', dependsOn: ['runtime'], minutes: 15, state: 'done', note: 'llama.cpp fork と stable-diffusion.cpp の両方。' },
    { taskId: 'gpu-27b', label: '27B を GPU（Radeon 680M）で実測', dependsOn: ['vulkan-build', 'transfer-27b'], minutes: 5, state: 'done', note: '生成 4.2 token/s。CPU と同じ。' },
    { taskId: 'device-9b', label: '9B を実機へ入れて CPU と GPU で実測', dependsOn: ['vulkan-build'], minutes: 15, state: 'done', note: 'adb push が 2 回失敗（重複と時間切れ）。実機が Hugging Face から直接取得する方式に替えた（5.3 MB/s）。GPU 13.5 token/s。' },
    { taskId: 'text-pick', label: 'テキストの staff pick を実測で決める', dependsOn: ['gpu-27b', 'device-9b'], minutes: 5, state: 'done', note: 'owner 決定 2026-12-06: 9B。' },
    { taskId: 'image-pipeline', label: 'Qwen Image 2.1 Turbo の生成経路を確認', dependsOn: ['vulkan-build'], minutes: 20, state: 'done', note: 'gad の GPU で 12.4 秒 / 枚。' },
    { taskId: 'image-measure', label: '画像生成を実機で実測', dependsOn: ['image-pipeline', 'device-9b'], minutes: 40, state: 'done', note: '1 枚 49 秒。9.84 GB を実機が直接取得した。/data が 16 GB しかないので、適用済みの OTA zip 3 個（3.76 GB）と測り終えた 27B（7.88 GB）を実機から消して空けた。27B と画像一式は同時には入らない。' },
    { taskId: 'image-pick', label: '画像の staff pick を実測で決める', dependsOn: ['image-measure'], minutes: 5, state: 'done', note: 'owner 決定 2026-12-06: 採用。' },
    { taskId: 'loader-ui', label: 'モデル読込画面に staff pick を出す', dependsOn: ['text-pick', 'image-pick'], minutes: 0, state: 'blocked', note: '読込画面を持つ app（Murakumo）が実機に無い。Itonami は 1796450121 で起動するようになったが、Sign In を外した版がまだ入っていない（gap itonami-signin-off）。所要は未見積もり。' },
  ] as PathTask[],
};

// Longest chain of remaining work, in minutes, and the tasks on it.
export function remainingCriticalPath(): { minutes: number; taskIds: string[] } {
  const byId = new Map(inferencePath.tasks.map(task => [task.taskId, task]));
  const best = new Map<string, { minutes: number; taskIds: string[] }>();
  const visit = (taskId: string): { minutes: number; taskIds: string[] } => {
    const known = best.get(taskId);
    if (known) return known;
    const task = byId.get(taskId)!;
    const before = task.dependsOn.map(visit).reduce((a, b) => (b.minutes > a.minutes ? b : a), { minutes: 0, taskIds: [] as string[] });
    const own = task.state === 'done' ? 0 : task.minutes;
    const result = { minutes: before.minutes + own, taskIds: own > 0 || task.state !== 'done' ? [...before.taskIds, taskId] : before.taskIds };
    best.set(taskId, result);
    return result;
  };
  // On a tie the later task wins, so a zero-length blocked task at the end stays on the path.
  return inferencePath.tasks.map(task => visit(task.taskId)).reduce((a, b) => (b.minutes >= a.minutes ? b : a));
}

// What still separates the device from the experience the owner asked for (2026-12-06): text generation,
// image generation and agent operation from Itonami / Manimani shown in the centre of the first screen,
// with a conversation that works by default. Read from awai-os origin/main 2b0a75c3 and from the device.
export type ExperienceGap = {
  gapId: string;
  area: 'text' | 'image' | 'agent' | 'first-screen' | 'storage';
  label: string;
  evidence: string;
  tracking: string[];
  needsOwner: boolean;
};

export const experienceGaps: ExperienceGap[] = [
  { gapId: 'murakumo-runtime', area: 'text', label: 'Murakumo の実行系が実測した構成と違う',
    evidence: 'apps/murakumo は固定版の llama.cpp を CPU だけで使い、既定は Qwen3 0.6B。Bonsai の PQ2_0 は PrismML の fork が要り、GPU は Vulkan のビルドが要る。実機で実用の速さが出たのは fork + Vulkan + 9B（13.5 token/s）。',
    tracking: ['AWAI-4249'], needsOwner: false },
  { gapId: 'murakumo-not-in-image', area: 'text', label: 'Murakumo が署名されておらず、イメージにも Store にも無い',
    evidence: 'mainline-standard-apps の README: unsigned v1000。stage-standard-apps.py は debug 署名を受け付けない。イメージの lock は Store だけ。',
    tracking: ['AWAI-4094', 'AWAI-3771'], needsOwner: true },
  { gapId: 'model-not-provisioned', area: 'text', label: 'モデルが同梱されず、初回に人がファイルを選ぶ',
    evidence: 'Murakumo はモデルを同梱せず、Android のファイル選択で選ぶ。生成のたびに確認が出る。既定で会話が成り立つには、初回のモデル取得（同意つき）か同梱が要る。',
    tracking: ['AWAI-4249'], needsOwner: true },
  { gapId: 'image-app-path', area: 'image', label: '画像生成が app から呼べない',
    evidence: '生成の経路（stable-diffusion.cpp + Qwen Image 2.1 Turbo + Qwen3-VL-8B）は実機の GPU で 1 枚 49 秒（adb shell から）。Gaka は x86_64 の署名済み APK が無く、Murakumo に画像生成の口が無い。',
    tracking: ['AWAI-2927', 'AWAI-258'], needsOwner: false },
  { gapId: 'itonami-crash', area: 'agent', label: 'Itonami の起動修正は実機で確認済み。source build への置き換えと署名台帳への記録が残る',
    evidence: 'finding itonami-webview-egl-crash。原因は gralloc の freopen と特定し、source patch は awai-os#671 で merge 済み。実機に入れるには新しいイメージと OTA が要り、OTA の署名は owner の承認。 同じ動作の前置ライブラリを入れた検証用コピーは実機で Sign In 画面まで出た（2026-12-06）。 次のビルド 1796450120（1796450119 + libgralloc_gm.so の freopen 呼び出し 2 か所を NOP にした binary patch。awai-os#671 の compile ではない）を gad の awai-4299-ota-120 に QA 鍵で用意し、verify_image は成功。OTA 化には製品 vbmeta、payload 2 回、whole-file の署名（owner の 1Password 承認）が残る。 番号 1796450120 は別作業（AWAI-4296）の OTA と重なったので、同じ内容を 1796450121 として作り直した。owner の承認（2026-12-06）で 4 つの署名を得て OTA（sha256 0538528e…a4cf、1252649030 bytes）を実機に適用し、Itonami は起動して Sign In 画面を出す（finding itonami-webview-egl-crash は fixed-on-device）。残り: (1) 実機の修正は binary patch で、awai-os#671 を当てた source build は未実施。次に vendor を build するときに置き換える。(2) この 4 つの署名は旧手順の script で作り、委任署名の台帳（awai-signing-ledger）に記録が無い。(3) 同じ実行系の Yotei も起動を確認した（2026-12-06 06:04 UTC）。',
    tracking: ['AWAI-4285', 'AWAI-4299'], needsOwner: true },
  { gapId: 'default-browser', area: 'first-screen', label: '標準ブラウザを Brave にする（owner 決定 2026-12-06: 出荷用は Brave。同日の「Google Chrome 自体」を置き換え）',
    evidence: '2026-12-06 に検証機へ Brave 1.100.59（com.brave.browser、x86_64 mono APK）を adb で入れ、ブラウザの役割を持たせた（cmd role get-role-holders android.app.role.BROWSER → com.brave.browser）。APK は Brave の GitHub release v1.100.59 から取得し、大きさ 407232737 と SHA-256 e26b7605…2791 が awai-os の android/desktop/mainline-generic/brave の固定値と一致。初回画面では検索データの提供、クラッシュ報告、利用状況の共有をすべて切った。https の VIEW intent で example.com が Brave で表示された（Skia OpenGL、GPU の失敗なし）。残り: awai-os の product.mk は userdebug 以外と RELEASE をエラーにしていて、7735HS の user ビルドには入らない。同 README は、公式 APK を Awai のイメージや公開 OTA に入れるには実行ファイルと商標の配布の根拠が別に要ると書いている（未確認、owner 判断）。イメージ側で標準ブラウザを Brave にする設定も未実装。検証機には Google Chrome 145（Google の emulator image 由来、初回の規約同意は未実施）も入ったまま。 Brave の一次資料（2026-12-06 確認、法的助言ではない）: リポジトリは MPL-2.0、利用規約は実行ファイルを個人の install と使用に限って許諾し再配布の権利を書いていない。商標は Brave の書面の同意が要る。OEM や同梱の記述は無く、連絡先は bizdev@brave.com。',
    tracking: ['AWAI-4094'], needsOwner: true },
  { gapId: 'itonami-unsigned', area: 'agent', label: 'Itonami の製品署名版が無い',
    evidence: '掲載されているのは debug 署名の v1002。非 debug の v1004 は発行者の署名待ち。',
    tracking: ['AWAI-3771', 'AWAI-4094'], needsOwner: true },
  { gapId: 'itonami-signin-off', area: 'agent', label: 'Itonami の Sign In（wallet・電話連携）を Android では当面外した版が、実機に入っていない',
    evidence: 'owner 指示 2026-12-06: Sign In の連携は当面外し、Android 本体の認証を前提にする。awai-os#672（merge 632d2ac2）で、Android の shell は wallet・電話連携の画面を開かず、アカウントは host account（画面ロックが設定済みで解錠中、かつ同じ署名者の Awai Home の HostAccountProvider）だけになった。無いときは端末内の会話に留まる。compile は warning 0。APK は未ビルド: 開発 Mac の決まりが npm と .mjs の実行を止め、Itonami のビルドは両方に依存する。gad には Rust と Android SDK 37 が無い。検証機の Itonami は旧版（r106 の検証用コピー）で Sign In が出る。実機には Awai Home も Murakumo も無い。',
    tracking: ['AWAI-4300', 'AWAI-4285'], needsOwner: true },
  { gapId: 'agent-remote-only', area: 'agent', label: 'agent の会話が端末の外に出る',
    evidence: 'Itonami の Bot 会話と Manimani の入口は固定の tailnet のホスト（POST /v1/bot-chat/turn）へ送る。端末内の会話は Murakumo の IPC で、agent の道具（ウェブ検索、画面操作）とはつながっていない。',
    tracking: ['AWAI-2998', 'AWAI-2903'], needsOwner: false },
  { gapId: 'home-not-in-image', area: 'first-screen', label: 'Awai Home がイメージに入っていない',
    evidence: 'android/home（network.awai.home）は VirtIO の製品パッチでだけ PRODUCT_PACKAGES に入る。7735HS が使う Mainline Generic には入らず、標準の Launcher3 が出る。default_workspace、config_defaultHome、初回の app 配置はどこにも無い。左レールの試作（codex/awai-4244-itonami-launcher）は未 merge。',
    tracking: ['AWAI-4244', 'AWAI-4094'], needsOwner: false },
  { gapId: 'first-screen-design', area: 'first-screen', label: '中央に Itonami と Manimani を置く画面の PC 版が未設計・未決定',
    evidence: 'Figma（AWAI-3773）は「営 ← Manimani（中央、既定）→ Home」の 3 ページで、スマホ寸法だけ。PC のレイアウトは未作図（AWAI-4072）。owner 決定 9 項目（AWAI-3770）が確認待ち。Manimani は独立の Android パッケージが無く、Itonami の既定 Bot。',
    tracking: ['AWAI-3773', 'AWAI-4072', 'AWAI-3770'], needsOwner: true },
  { gapId: 'data-16gb', area: 'storage', label: '/data が 16 GB で、モデル一式が入らない',
    evidence: 'userdata は 16 GiB で定義。27B（7.88 GB）と画像一式（9.84 GB）は同時に入らなかった。9B（2.42 GB）+ 画像一式なら 12.3 GB。Awai Drive は実機に無い。',
    tracking: ['AWAI-3060'], needsOwner: true },
];
