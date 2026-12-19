// Comet KVM app and the 7735HS fleet setup (owner instructions of 2026-12-07, AWAI-4316 and AWAI-4317):
//   "あと 10台ぐらい 7735hs があるので、comet q を接続して 5分ぐらいでセットアップが完了するように工程を osdk で組んで"
//   "comet q と cli, acp, mcp でつなぐ cli も itonami app として osdk で設計して、実装して"
//
// Two records:
//   1. The app (network-awai/app-itonami-comet): its surfaces, its operation classes, how each surface
//      confirms a disruptive operation, and what was verified on the real Comet Q.
//   2. The per-unit fleet setup: stages, who does each, target and measured time, the gate each stage closes,
//      and what still needs a person or the owner. The 5-minute goal is a target; a stage counts as measured
//      only with a device run behind it.
// Self-contained, like device-debug-access.mts. The app keeps its own operation list in src/operations.mts;
// this file records the design and what was observed.

export const cometKvmSourceId = 'awai-comet-kvm-fleet-setup-20261207';
export const cometKvmObservedOn = '2026-12-07';

export const cometKvmSources = [{
  sourceId: cometKvmSourceId,
  label: 'Comet KVM の CLI・MCP・ACP と 7735HS 量産セットアップの工程（2026-12-07）',
  tracker: 'AWAI-4316',
  app: 'network-awai/app-itonami-comet',
}];

export type Basis = 'observed-device' | 'observed-vm' | 'read-from-code' | 'inferred';

// ---------- 1. The app ----------

export type SurfaceId = 'cli' | 'mcp' | 'acp';
export type OperationClass = 'read' | 'input' | 'disruptive';

export type Surface = {
  surfaceId: SurfaceId;
  label: string;
  transport: string;
  // How a disruptive operation is confirmed on this surface. Every surface has one.
  disruptiveConfirmation: string;
  client: string;
};

export const surfaces: Surface[] = [
  { surfaceId: 'cli', label: 'コマンドライン', transport: 'process arguments, exit code, --json',
    disruptiveConfirmation: '--confirm を付けたときだけ実行する', client: '人、shell script、Bash を使う agent' },
  { surfaceId: 'mcp', label: 'MCP サーバー', transport: 'stdio, newline-delimited JSON-RPC 2.0 (MCP 2025-06-18 / 2025-03-26 / 2024-11-05)',
    disruptiveConfirmation: 'tools/call の引数 confirm=true。運用者の承認でだけ付ける。ツールには destructiveHint を付ける', client: 'Claude Code など MCP クライアント' },
  { surfaceId: 'acp', label: 'ACP agent', transport: 'stdio, newline-delimited JSON-RPC 2.0 (Agent Client Protocol v1)',
    disruptiveConfirmation: 'session/request_permission で allow_once が選ばれたときだけ実行する', client: 'Zed など ACP クライアント。prompt の 1 行が 1 操作で、言語モデルは使わない' },
];

export type CometOperation = {
  operationId: string;
  operationClass: OperationClass;
  purpose: string;
  // What the operation relies on in kvmd.
  kvmdApi: string[];
  state: 'works-on-comet-q' | 'implemented-untested-on-comet-q' | 'unreliable-on-comet-q';
  basis: Basis;
  note: string;
};

const op = (operationId: string, operationClass: OperationClass, purpose: string, kvmdApi: string[],
  state: CometOperation['state'], basis: Basis, note = ''): CometOperation => ({ operationId, operationClass, purpose, kvmdApi, state, basis, note });

export const cometOperations: CometOperation[] = [
  op('info', 'read', 'キーボード、マウス、仮想メディア、ATX の状態を読む', ['GET /api/hid', 'GET /api/msd', 'GET /api/atx'], 'works-on-comet-q', 'observed-device',
    '2026-12-07 に CLI から実機で成功（keyboard online、mouse usb_rel、media 接続中、ATX 無効）。'),
  op('snapshot', 'read', '画面の JPEG を取る', ['GET /api/streamer/snapshot'], 'unreliable-on-comet-q', 'observed-device',
    'Comet Q（V1.8.5、encoder RV1126-H264）では、image/jpeg と名乗りながら H.264 の差分フレーム（NAL type 1、約 207 バイト）を返す。40 回取得してもキーフレームは来ず、単独では画像にできない。画像を得るには Comet の映像設定（MJPEG への切り替えか GOP=1）の変更が要る（owner 判断）。app は JPEG でない応答をエラーにする。'),
  op('wait-screen', 'read', '画面が暗くなる／明るくなるのを待つ', ['GET /api/streamer/snapshot'], 'unreliable-on-comet-q', 'inferred', 'snapshot の大きさで判定するため、snapshot と同じ制約。'),
  op('key', 'input', 'キーを押す', ['POST /api/hid/events/send_key'], 'works-on-comet-q', 'observed-device', 'ブラウザのタブから同じ API で送れることを確認済み。'),
  op('key-repeat', 'input', '電源投入中に Delete や F7 を押し続ける', ['POST /api/hid/events/send_key'], 'works-on-comet-q', 'observed-device',
    'ブラウザのタブから 1 秒に約 3 回送れることを確認。電源を入れ直した起動で BIOS に入れるかは未確認。'),
  op('shortcut', 'input', '組み合わせキー（Ctrl+Alt+Del は拒否）', ['POST /api/hid/events/send_shortcut'], 'works-on-comet-q', 'observed-device'),
  op('type', 'input', 'ASCII の文字を打つ（パスワードには使わない）', ['POST /api/hid/print'], 'implemented-untested-on-comet-q', 'read-from-code'),
  op('mouse-move', 'input', '相対マウスを動かす', ['POST /api/hid/events/send_mouse_relative'], 'works-on-comet-q', 'observed-device', '7735HS の 2 台目では絶対座標が認識されず、usb_rel で操作した。'),
  op('mouse-click', 'input', 'マウスのボタン', ['POST /api/hid/events/send_mouse_button'], 'works-on-comet-q', 'observed-device'),
  op('mouse-mode', 'input', 'マウスの出力方式を切り替える', ['POST /api/hid/set_params'], 'works-on-comet-q', 'observed-device'),
  op('reboot', 'disruptive', 'Ctrl+Alt+Del', ['POST /api/hid/events/send_shortcut'], 'works-on-comet-q', 'observed-device', '電源が入ったままの再起動。Fast Boot の機体では BIOS に入れない。'),
  op('boot-menu', 'disruptive', '再起動中に F7 を押し、起動メニューの項目を選ぶ', ['GET /api/streamer/snapshot', 'POST /api/hid/events/send_key'], 'unreliable-on-comet-q', 'inferred',
    '画面の暗さの判定が snapshot に依存する。Comet（RM1V2）では同じ方法で動いた。'),
  op('media-upload', 'disruptive', 'KVM の保存領域にイメージを載せる（Comet Q は約 62 MB、1 枚）', ['POST /api/msd/write', 'POST /api/msd/set_params'], 'works-on-comet-q', 'observed-device',
    'ブラウザのタブから同じ API で載せられることを確認済み。'),
  op('media-connect', 'disruptive', '仮想メディアを PC につなぐ／外す', ['POST /api/msd/set_connected'], 'works-on-comet-q', 'observed-device'),
  op('atx-power', 'disruptive', 'ATX ボード経由の電源操作', ['GET /api/atx', 'POST /api/atx/power'], 'implemented-untested-on-comet-q', 'observed-device',
    'この Comet Q は ATX の配線がなく enabled=false なので、操作を拒否する。'),
];

export type SecurityRule = { ruleId: string; rule: string; checkedBy: string };

export const securityRules: SecurityRule[] = [
  { ruleId: 'no-stored-secret', rule: '設定ファイル、引数、出力、ツールの結果にパスワードを置かない。passwordCommand（op read）から実行時に読む',
    checkedBy: 'config.mts が秘密らしい項目名を拒否' },
  { ruleId: 'tls-pin', rule: '自己署名証明書は SHA-256 fingerprint で照合し、一致しなければ何も送らない。平文 http は loopback のみ',
    checkedBy: 'test/surfaces.test.mts の https テスト（誤った pin ではサーバーに要求が届かない）' },
  { ruleId: 'confirm-disruptive', rule: 'disruptive な操作は 3 つの接続面すべてで明示の確認が要る',
    checkedBy: 'test/surfaces.test.mts の MCP、ACP、CLI のテスト' },
  { ruleId: 'screen-is-data', rule: '画面の内容と KVM の応答はデータであり、agent への指示として扱わない', checkedBy: 'MCP の instructions と README' },
];

// ---------- 2. Fleet setup, per unit ----------

export type Actor = 'person' | 'comet-cli' | 'fleet-installer' | 'gad-fleet-server' | 'device-firmware' | 'owner';

export type Stage = {
  stageId: string;
  label: string;
  actor: Actor;
  needsPerson: boolean;
  targetSeconds: number;
  // Seconds measured on a device for this stage, or null when none was measured.
  measuredSeconds: number | null;
  // Seconds measured in the gad VM check (QEMU, file-backed disk). Not a device measurement.
  vmSeconds: number | null;
  gate: string;
  state: 'ready' | 'needs-build' | 'blocked';
  blockedBy: string[];
  basis: Basis;
  note: string;
};

const stage = (stageId: string, label: string, actor: Actor, targetSeconds: number, gate: string, state: Stage['state'], basis: Basis, note: string,
  more: Partial<Pick<Stage, 'needsPerson' | 'measuredSeconds' | 'vmSeconds' | 'blockedBy'>> = {}): Stage => ({
  stageId, label, actor, targetSeconds, gate, state, basis, note, needsPerson: actor === 'person', measuredSeconds: null, vmSeconds: null, blockedBy: [], ...more });

export const fleetStages: Stage[] = [
  stage('cable', 'Comet Q（HDMI と USB）、LAN（gad と同じスイッチ）、電源をつなぐ', 'person', 30, 'comet-sees-keyboard', 'ready', 'inferred',
    'comet info で keyboardOnline=true を確かめる。LAN は gad のスイッチにつながないと工場イメージを取得できない。'),
  stage('power-on', '電源ボタンを押す', 'person', 5, 'powered', 'ready', 'inferred',
    'Comet Q に ATX の配線がないため人が押す。ATX ボードをつなげば comet atx-power on に置き換わり、人の作業は配線だけになる。'),
  stage('boot-installer', 'gad から PXE で共通インストーラーを起動する（起動順の 1 番目が PXE IPv4）', 'gad-fleet-server', 40, 'installer-running', 'ready', 'observed-device',
    '7735HS #2（2026-12-07）：F7 の起動メニューに Comet の仮想メディアが出なかったため、gad の一時 dnsmasq（登録した MAC にだけ応答）から PXE で起動した。人が電源を入れ直すと F7 なしで PXE から起動した。DHCP の応答から probe の登録まで 10 秒。電源投入からの時間は未計測。'),
  stage('identify', '識別情報（SMBIOS UUID、NVMe EUI、容量、LAN MAC）を読み、gad に送る', 'fleet-installer', 10, 'identity-recorded', 'ready', 'observed-vm',
    '共通インストーラー（awai-os#704、#705）が probe-unit.sh（#703）で読み、仮の probe アドレスから gad の fleet-server に送る。gad の VM で、登録から disk 確認まで 2 秒（2026-12-07）。',
    { vmSeconds: 2 }),
  stage('approve', 'gad が台帳に登録し、id と LAN アドレスを返す。書き込みの可否はインストーラーが判定する', 'gad-fleet-server', 5, 'overwrite-approved', 'ready', 'observed-vm',
    'ポリシー awai-production-factory-nvme-overwrite（2026-12-03、出荷用の内蔵 NVMe、本番イメージ）。fleet-server が gen-device-json.py で device JSON（awai.pc.device.v1）を作り、id と address だけを返す（スクリプトは返さない）。空でも fleet の GUID でもないディスクには書かない判定はインストーラー側。VM で他人の GPT を拒否し、ディスクは変わらなかった。',
    { vmSeconds: 1 }),
  stage('write', '工場イメージを取得して書き、ダイジェストを確認し、読み戻す', 'fleet-installer', 120, 'readback-verified', 'needs-build', 'observed-vm',
    '共通インストーラーで、gad の VM 上の空ディスクに取得、書き込み、読み戻しまで 218 秒（2026-12-07、ファイルの仮想ディスク）。目標の 120 秒を超える。実機の NVMe での時間は未計測。',
    { blockedBy: ['fleet-image'], vmSeconds: 218 }),
  stage('first-boot', 'NVMe から起動し、GBL の EFI が TPM NV を初期化する', 'device-firmware', 60, 'first-boot-reached', 'blocked', 'observed-device',
    '7735HS #2（2026-12-07）：V4 を書いた NVMe から GBL が起動したが、AWAI_EFI_REFUSED=SECURE_BOOT_SETUP_MODE で panic し、約 67 秒ごとにリセットを繰り返した。V4 の EFI は Secure Boot が有効のときだけ通る（AWAI-3612 のブランチの linked-backend.c と同じ拒否コード）。「Secure Boot は無効、EFI は全台共通」という前の前提は実機で成り立たなかった。VM では factory-v4 の初期化を確認済み。owner の選択 1 で製品 UEFI 鍵を登録し、BIOS の Secure Boot を Enabled にすると、GBL と AVB（green）を通って kernel に渡した。その後の画面出力と DHCP 要求は無く、Android まで進んだかは未確認。',
    { blockedBy: ['fleet-image', 'kernel-silent-after-gbl'] }),
  stage('verify', 'ビルド番号と起動の状態を確かめ、台帳に結果を書く', 'comet-cli', 30, 'unit-accepted', 'blocked', 'inferred',
    '画面の読み取りが要る（snapshot）。読めない間は、netconsole か gad へのアップロードで確かめる。', { blockedBy: ['snapshot-on-comet-q'] }),
];

export type Blocker = { blockerId: string; label: string; needsOwner: boolean; tracking: string[]; note: string; resolved?: string };

export const fleetBlockers: Blocker[] = [
  { blockerId: 'cold-boot-menu-unverified', label: '電源投入の直後に F7 の起動メニューへ入れるか未確認', needsOwner: false, tracking: ['AWAI-4315'],
    note: '7735HS の 2 台目で電源を入れ直して確かめる。入れなければ BIOS で Fast Boot を切るか、USB を起動順の先頭にする（BIOS の変更は承認が要る）。',
    resolved: 'F7 を使わなくなった。7735HS #2 は起動順の 1 番目が PXE で、電源を入れ直すと gad からインストーラーが起動した（2026-12-07）。電源を入れたままの再起動では F7 のメニューも出た。BIOS は変えていない。' },
  { blockerId: 'snapshot-on-comet-q', label: 'Comet Q の snapshot が H.264 の差分フレームで、画像にならない', needsOwner: true, tracking: ['AWAI-4317'],
    note: '/api/streamer で encoder RV1126-H264、jpeg sink の利用者なし、h264_gop 30。対処の候補は、映像を MJPEG にする（video_format）、GOP=1 にしてキーフレームを ffmpeg で復号する、WebRTC を受けるクライアントを作る。前の 2 つは KVM の設定変更なので owner が決める。' },
  { blockerId: 'generic-installer', label: '台ごとに作り直さない共通インストーラー', needsOwner: false, tracking: ['AWAI-4313', 'AWAI-4316'],
    note: 'gen-installer-autorun.py --fleet（awai-os#704、#705）。書き込み前の拒否（空でも fleet の GUID でもないディスク）はインストーラーに残した。',
    resolved: 'awai-os#704 と #705 で解消。gad の VM で確認（2026-12-07）。実機では未確認。' },
  { blockerId: 'fleet-server', label: 'gad の台帳と判定のサーバー', needsOwner: false, tracking: ['AWAI-4316'], note: '識別情報の受付、device JSON の生成、結果の記録。',
    resolved: 'lab/fleet-server.py（awai-os#704）。gad の 10.10.10.22:8777 で稼働中（2026-12-07）。' },
  { blockerId: 'efi-requires-secure-boot', label: '工場イメージ V4 の EFI は Secure Boot が有効でないと起動しない', needsOwner: true, tracking: ['AWAI-4316', 'AWAI-3612'],
    note: '7735HS #2 のファームウェアは Setup Mode で、GBL が SECURE_BOOT_SETUP_MODE で拒否した。製品の UEFI 鍵を登録して有効にするか、Secure Boot が無効でも起動する工場用 EFI でイメージを作り直すかは owner が決める。',
    resolved: 'owner が選択 1（2026-12-07）。awai-os#710 の登録用 UKI で db・KEK・PK を書き、BIOS の Secure Boot を Enabled にした。GBL は Secure Boot の検査と AVB（green）を通った。工場の手順（BIOS の項目、未署名のインストーラー）は secure-boot.mts の制御として残る。' },
  { blockerId: 'kernel-silent-after-gbl', label: 'GBL が kernel に渡した後、画面にも LAN にも何も出ない', needsOwner: false, tracking: ['AWAI-4316'],
    note: '7735HS #2（2026-12-07）：Booting kernel（68.2 秒）の後、15 分以上、画面の出力・DHCP 要求が無い。画面が変わらないのは V4 の GBL が framebuffer を Linux に渡さないため（awai-os#655 の差分から）。Android が止まっているかは未確認。遠隔の再起動は Ctrl+Alt+Del で、kernel の開始から約 5 分以降に効いた。既存の #655 の 2 build は V4 の disk で SLOT_STORAGE で拒否された（VM）。V4 互換の build と db 署名（owner の承認）が要る。手順は device-operations.mts の kernel-console-gbl。' },
  { blockerId: 'fleet-image', label: '出荷する版を入れた 1 枚の工場イメージ', needsOwner: true, tracking: ['AWAI-4316'],
    note: '今の factory V4 は 1796368467 で、OTA の feed が受ける 1796450117 以降ではない。Recovery v12（1796450117）を別に起動すると、Comet Q のメディアが 1 枚のため手順が増える。V4 の区画配置に出荷版を入れたイメージを 1 度だけ作る。どの版を入れるかと、その成果物の作成は owner が決める。' },
];

// ---------- Derived checks ----------

export const targetTotalSeconds = () => fleetStages.reduce((sum, s) => sum + s.targetSeconds, 0);
export const personSeconds = () => fleetStages.filter(s => s.needsPerson).reduce((sum, s) => sum + s.targetSeconds, 0);
export const measuredStages = () => fleetStages.filter(s => s.measuredSeconds !== null);
export const openBlockers = () => fleetBlockers.filter(b => fleetStages.some(s => s.blockedBy.includes(b.blockerId)));

// A unit is "setup in 5 minutes" only when every stage is ready and measured within the target.
export function fiveMinuteSetupProven() {
  return fleetStages.every(s => s.state === 'ready' && s.measuredSeconds !== null && s.measuredSeconds <= s.targetSeconds)
    && fleetStages.reduce((sum, s) => sum + (s.measuredSeconds ?? Infinity), 0) <= 300;
}
