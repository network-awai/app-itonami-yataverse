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
    note: 'Tab、矢印、Enter、Space、文字入力が届く。Settings の検索から Updater まで開ける。ブラウザのカスタムタブでは Escape と URL 欄への移動が効かない。',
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
    note: 'ラボの有線 LAN には DHCP が無い。gad で実機の MAC だけに応える DHCP を動かす。アドレスだけでは Android は接続済みにしない。ゲートウェイと DNS も渡す。',
    basis: 'observed-device' },
  { routeId: 'browser-download-ota', label: '実機のブラウザで gad から OTA を取得', image: 'release', state: 'untested', needsPerson: true,
    operations: ['transfer-ota'], blockedBy: [],
    note: 'URL 欄のクリックにマウスが要る。アドレスだけの DHCP では ERR_ADDRESS_UNREACHABLE だった。',
    basis: 'observed-device' },
  { routeId: 'updater-local-install', label: 'Updater の Install local update', image: 'any', state: 'untested', needsPerson: false,
    operations: ['apply-ota'], blockedBy: [],
    note: 'Settings > System > System updates までキーボードで開ける。ファイル選択から先は未確認。',
    basis: 'observed-device' },
  { routeId: 'adb-wireless-debugging', label: 'Wireless debugging', image: 'release', state: 'blocked', needsPerson: true,
    operations: ['read-logs', 'run-shell', 'transfer-ota'], blockedBy: ['wifi-supplicant-add-iface'],
    note: 'Wi-Fi 接続時だけ有効になる。有線では使えない。ADB over network の項目は無い。',
    basis: 'observed-device' },
  { routeId: 'adb-tcp-lab', label: 'ラボ版の adb（有線、TCP 5555、事前承認キー）', image: 'lab', state: 'untested', needsPerson: false,
    operations: ['read-logs', 'run-shell', 'transfer-ota', 'apply-ota', 'verify-slot-and-build'], blockedBy: [],
    note: '認証は有効のまま、/product/etc/security/adb_keys の公開鍵だけを受け付ける。起動後に init が adbd を TCP で起動する。出荷しない。',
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
    evidence: 'androidboot.fstab_suffix=generic_awai_ab。vendor/etc/fstab.generic_awai_ab に voldmanaged の行が無い。fstab.generic にある mmc、cdrom、usb の 3 行が引き継がれていない。ドライバと fsck は入っている。',
    basis: 'read-from-build', fixCarrier: 'ota' },
  { findingId: 'wifi-supplicant-add-iface', label: 'Wi-Fi を有効にしてもすぐ無効に戻る', area: 'product', state: 'open',
    evidence: 'rtw89_8851be はファーム 0.29.41.5 を読み込み wlan0 を作る。ISupplicant.addStaInterface が service specific exception（code 1）で失敗し ClientModeManager start failed。wpa_supplicant への SELinux 拒否は無い。ログは 1796440390 のラボ版。',
    basis: 'read-from-device-log', fixCarrier: 'ota' },
  { findingId: 'wired-needs-dhcp', label: '有線 LAN は DHCP が無いと接続にならない', area: 'lab', state: 'fixed-on-device',
    evidence: 'eth0（r8169）はリンクアップし DHCPDISCOVER を出すが応答が無い。gad の DHCP から 10.10.10.251 を取得し ping に応答。',
    basis: 'observed-device', fixCarrier: 'lab-setup' },
  { findingId: 'no-wired-adb', label: 'user ビルドで有線の adb を使えない', area: 'lab', state: 'open',
    evidence: 'TCP 5555 は接続拒否。Settings に ADB over network が無く、Wireless debugging は Wi-Fi 接続時のみ。',
    basis: 'observed-device', fixCarrier: 'none' },
  { findingId: 'lineage-branding', label: 'Updater とセットアップに LineageOS の表記が残る', area: 'product', state: 'open',
    evidence: 'System updates に「LineageOS 24.0」。Recent changes は download.lineageos.org を開く。セットアップに LineageOS features の画面。',
    basis: 'observed-device', fixCarrier: 'ota' },
  { findingId: 'comet-large-image-upload', label: 'Comet が 1.4 GB のイメージを取り込めない', area: 'lab', state: 'open',
    evidence: 'Upload From URL が GET の直後に失敗（3 回、.img と .iso）。表示の空きは 5.12 GB。理由は未特定。',
    basis: 'observed-device', fixCarrier: 'none' },
  { findingId: 'signing-needs-owner', label: '起動できるイメージの作成には毎回オーナーの 1Password 承認が要る', area: 'lab', state: 'open',
    evidence: 'vbmeta は製品 AVB 鍵、OTA は ota-release 鍵で署名する。鍵は 1Password にあり、承認はオーナー本人が行う。',
    basis: 'observed-device', fixCarrier: 'none' },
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
