// The objects of fleet-ota-ontology.mts with the values observed up to 2026-12-07 (AWAI-4316), and the functions
// over them. Stages, blockers and KVM operations come from comet-kvm.mts so that one record is not kept twice.
//
// Rules for the values:
//   - Each row names its basis and its source. 'unknown' is written where nothing was observed; it is never 0
//     and never a guess.
//   - A VM run is kept apart from a device measurement.
//   - No password, 1Password item reference or private key belongs here. The Comet's password command is
//     left out on purpose; only its URL and certificate pin (public values) are recorded.
import { cometOperations, fleetBlockers, fleetStages, type Actor } from './comet-kvm.mts';

export const fleetOtaObservedOn = '2026-12-07';

export type Basis = 'observed-device' | 'observed-vm' | 'observed-host' | 'read-from-code' | 'owner-statement' | 'unknown';
const awaiOs = 'https://github.com/network-awai/awai-os';
const awaiRev = 'a8e39a7e1730bbe7abcf8d34b39c3b7ffa26ddb8';
const file = (path: string) => `${awaiOs}/blob/${awaiRev}/${path}`;
const pcab = 'android/desktop/pc-ab-device';

// ---------- Sources ----------

export type Source = { sourceId: string; label: string; kind: string; ref: string; revision: string; recordedOn: string };
const src = (sourceId: string, label: string, kind: string, ref: string, revision = '', recordedOn = fleetOtaObservedOn): Source =>
  ({ sourceId, label, kind, ref, revision, recordedOn });

export const sources: Source[] = [
  src('fleet-json', 'fleet の定義 7735hs-fleet-1.json', 'file', file(`${pcab}/devices/fleets/7735hs-fleet-1.json`), awaiRev),
  src('shipment-device-json', '出荷機の device JSON 7735hs-shipment-1.json', 'file', file(`${pcab}/devices/7735hs-shipment-1.json`), awaiRev),
  src('lab-6600h-json', '6600H の device JSON lab-6600h-1.json', 'file', file(`${pcab}/devices/lab-6600h-1.json`), awaiRev),
  src('fleet-server-code', 'lab/fleet-server.py', 'file', file(`${pcab}/lab/fleet-server.py`), awaiRev),
  src('autorun-golden', '共通インストーラーの autorun（golden）', 'file', file(`${pcab}/devices/fleets/golden/7735hs-fleet-1.autorun.sh`), awaiRev),
  src('awai-os-703', 'probe-unit.sh と gen-device-json.py', 'pull-request', `${awaiOs}/pull/703`, '6ef8c2ff'),
  src('awai-os-704', '共通インストーラーと fleet-server', 'pull-request', `${awaiOs}/pull/704`, 'fa324ea5'),
  src('awai-os-705', 'report に unit id を付ける', 'pull-request', `${awaiOs}/pull/705`, '0ab8487c'),
  src('awai-os-706', 'probe アドレスを .100–.149 に移す', 'pull-request', `${awaiOs}/pull/706`, '6a7ae481'),
  src('awai-os-685', 'pilot feed に 1796450117 → 1796450123 を載せた', 'pull-request', `${awaiOs}/pull/685`),
  src('comet-3', 'comet の mouse-to', 'pull-request', 'https://github.com/network-awai/app-itonami-comet/pull/3', 'b8f4e369'),
  src('comet-kvm-record', 'Comet KVM と量産セットアップの記録', 'file', 'examples/android-os/comet-kvm.mts'),
  src('gad-status-read', 'gad の fleet-server の GET /status', 'command', 'curl http://10.10.10.22:8777/status（gad 上、2026-12-07T01:14:24Z）'),
  src('gad-vm-runs', 'gad の VM での共通インストーラーの実行ログ', 'file', 'gad: github/workspaces/claude/awai-4316-fleet/.agent-output/vm-fleet-{1,2}.log'),
  src('mac-installer-copy', 'Mac に置いたインストーラーの sha256', 'command', 'shasum -a 256 github/workspaces/claude/awai-4316-fleet/.agent-output/fleet-installer.img'),
  src('gad-lan-99-4a', 'gad から見た MAC 99:4a の機体の LAN', 'command', 'gad: ip neigh、ping6、TCP 接続（2026-12-07）'),
  src('gad-lan-9d-34', 'gad の近隣表に出た MAC 9d:34', 'command', 'gad: ip neigh（2026-12-07T01:31Z）'),
  src('unit2-bios-screen', '7735HS #2 の F7 メニューと BIOS 設定画面（見ただけ）', 'screen', 'Chrome の Comet 画面（WebRTC）、2026-12-07 10:29〜10:31 JST'),
  src('unit2-probe', '7735HS #2 の probe（awai.pc.probe.v1）', 'file', 'gad: awai-4316-fleet/live/state/units/7735hs-609d34/probe.json'),
  src('gad-fleet-events', 'fleet-server の events.jsonl', 'file', 'gad: awai-4316-fleet/live/state/events.jsonl'),
  src('gad-pxe-log', 'gad の一時 dnsmasq（PXE）のログ', 'file', 'gad: awai-4316-fleet/live/pxe/dnsmasq.log'),
  src('unit2-gbl-refused', '7735HS #2 の NVMe 起動時の GBL の表示（Comet の映像をページ内で保存して読んだ）', 'screen', 'Chrome の Comet 画面、2026-12-07 11:03 JST'),
  src('awai-os-efi-refusal-code', 'GBL の拒否コード（AWAI-3612 のブランチ、main 未マージ）', 'file', `${awaiOs}/blob/af00e381f9cb4475c5b91951f9d605069edfea74/android/desktop/mainline-generic/efi/linked-backend.c`, 'af00e381'),
  src('awai-os-709', 'インストーラーの自己再起動と PXE の一覧', 'pull-request', `${awaiOs}/pull/709`, '87f42d82'),
  src('awai-os-708', 'owner が承認した 1 台のディスクだけ上書きする', 'pull-request', `${awaiOs}/pull/708`, 'a8e39a7e'),
  src('comet-info-20261207', 'comet info の出力', 'command', 'comet info（Mac から、2026-12-07）'),
  src('comet-config', 'comet CLI の設定（URL と証明書の pin だけ）', 'file', '~/.config/itonami-comet/config.json'),
  src('secure-boot-record', '7735HS の Secure Boot の前提と制御（secure-boot.mts）', 'file', 'examples/android-os/secure-boot.mts'),
  src('awai-os-710', '製品 UEFI 鍵の登録（uefi-keys/）', 'pull-request', `${awaiOs}/pull/710`, 'd3299d6b'),
  src('unit2-gbl-enforcing', '7735HS #2 の BIOS 変更後の GBL の表示（AVB green、Booting kernel）', 'screen', 'Chrome の Comet 画面、2026-12-07 02:50Z 頃'),
  src('device-operations-record', '画面と無人の手順（device-operations.mts）', 'file', 'examples/android-os/device-operations.mts'),
  src('owner-chat-20261207', 'owner の指示と回答（2026-12-07）', 'owner-statement', 'Claude Code session b1e335ef'),
  src('fleet-image-selinux-20261207', 'factory V4（1796368467）と RC 1796450117 の system_a・vendor_a（lpunpack、erofs を読み取り専用で mount）の比較と、GBL・vbmeta の AVB 公開鍵のバイト列の照合', 'file',
    'gad: workspaces/claude/awai-4316-uefi-enroll/src/mac-perm-compare.sh、mac-perm-read.sh、apk-cert.sh、macperm.kn4Hvt/'),
  src('gbl-v2-source', 'v2 の GBL の source と VM の移行の予行', 'file',
    'gad: workspaces/claude/awai-3612-v2-transition.1F6zGgHW/efi/gbl-product-v2/gbl/efi/awai/linked-backend.c:162–173、product-v2-profile.c、vm/rehearse.log'),
  src('vm-v4p-rc-20261207', 'gad の VM：V4 の TPM の profile と v2 の AVB 鍵で build した GBL（未署名 adf5094b…）で RC 1796450117 を新しい disk と TPM から起動（device-operations.mts の v4-profile-v2-key-gbl-boots-rc、yataverse #247）', 'file',
    'gad: workspaces/claude/awai-4316-uefi-enroll/gbl-v4p-v2key/'),
  src('seinfo-check-20261207', 'awai-os の check-seinfo-certs.py（awai-os#661）を展開した V4 と RC 1796450117 の image に掛けた結果（yataverse #245）', 'file',
    'gad: workspaces/claude/awai-4316-uefi-enroll/macperm.kn4Hvt/out-v4.txt、out-rc.txt'),
  src('dbx-auth-scan-20261207', 'dbx の追加の auth 2 つに KEK v1 の証明書と失効させる hash が入っているかをバイト列で確かめた', 'file',
    'gad: codex/awai-3064-mainline-real-build/.agent-output/awai-3612-esp-recovery.LpbXqiAs/production-dbx.auth、claude/awai-3612-v2-transition.1F6zGgHW/dbx/Awai-7735HS-Dbx-V2/append.auth'),
  src('linear-awai-4316', '7735HS 量産セットアップ', 'linear', 'https://linear.app/kotobalabs/issue/AWAI-4316'),
  src('linear-awai-4315', 'F7 起動メニューと識別の食い違い', 'linear', 'https://linear.app/kotobalabs/issue/AWAI-4315'),
  src('linear-awai-4317', 'Comet Q の snapshot', 'linear', 'https://linear.app/kotobalabs/issue/AWAI-4317'),
  src('unit2-ota-123-20261207', '7735HS #2 の OTA 1796450117 → 1796450123（2026-12-07 08:58–09:18Z）：gad の dnsmasq、Comet の画面と HID、公開 feed の読み出し', 'screen',
    'Chrome の Comet 画面、gad: awai-4316-fleet/live/pxe/dnsmasq.log と dnsmasq.conf（.bak-20261207-ota）、https://ota.awai.network/v1/pc/pilot/Generic_x86_64/{1796450117,1796450123}/builds.json'),
];

// ---------- Hardware, image, hosts, services, fleet, installer ----------

export type HardwareModel = { modelId: string; cpu: string; bios: string; basis: Basis; sourceId: string; note: string };
export const hardwareModels: HardwareModel[] = [
  { modelId: '7735hs', cpu: 'AMD Ryzen 7 7735HS', bios: 'unknown', basis: 'read-from-code', sourceId: 'shipment-device-json',
    note: 'device JSON の model.cpu。BIOS の版は 7735HS ではどの記録にも無い。' },
  { modelId: '6600h', cpu: 'AMD Ryzen 5 6600H', bios: 'AMI Aptio 5.24, SELPV1_FP7RD9ZMM_4800_016, 2026-08-21', basis: 'read-from-code', sourceId: 'lab-6600h-json',
    note: 'lab-6600h-1.json の値。7735HS #2 の probe でも BIOS の版は同じ SELPV1_FP7RD9ZMM_4800_016 だった。' },
];

export type Image = {
  imageId: string; fileName: string; build: string; rawBytes: number; rawSha256: string; zstSha256: string;
  diskGuid: string; partitionCount: number; osLine: string; osLineBasis: Basis; sourceId: string;
};
export const images: Image[] = [
  { imageId: 'factory-v4-1796368467', fileName: 'Awai-7735HS-1796368467-Factory-V4.raw.zst', build: '1796368467',
    rawBytes: 34359738368, rawSha256: '51c577fd6a26decc1d0fd126052dba4ca719215d80438fe229a735d9111cba22',
    zstSha256: 'd5d7644bdd12bd94defbdf97c7666b7b2440c338230596a3ca00d89b11edb136',
    diskGuid: 'DE8E770F-775E-4D96-8ACD-E3AF4ED8DF1D', partitionCount: 14,
    // The OS line was read from documents only. build.prop inside the image was not read.
    osLine: 'unknown', osLineBasis: 'unknown', sourceId: 'fleet-json' },
];

export type Host = { hostId: string; label: string; kind: string; address: string; firmware: string; basis: Basis; sourceId: string; note: string };
export const hosts: Host[] = [
  { hostId: 'gad', label: 'gad（台帳とイメージの配信）', kind: 'linux-server', address: '10.10.10.22', firmware: 'unknown', basis: 'observed-host', sourceId: 'gad-status-read',
    note: 'fleet-server を動かす。' },
  { hostId: 'comet-q-1', label: 'Comet Q（GL.iNet KVM）', kind: 'ip-kvm', address: 'https://glkvm.local', firmware: 'V1.8.5', basis: 'observed-device', sourceId: 'comet-kvm-record',
    note: 'encoder RV1126-H264。ATX は配線なし（enabled=false）。仮想メディアは約 62 MB、1 枚。証明書の pin は comet-config。' },
  { hostId: '21mbp', label: '運用者の Mac', kind: 'operator-workstation', address: 'unknown', firmware: 'unknown', basis: 'observed-host', sourceId: 'mac-installer-copy',
    note: 'comet CLI、Linear、PR を扱う。インストーラーの写しを置く。' },
];

export type Service = { serviceId: string; hostId: string; label: string; endpoint: string; code: string; state: string; observedAt: string; basis: Basis; sourceId: string };
export const services: Service[] = [
  { serviceId: 'fleet-server', hostId: 'gad', label: 'fleet-server（probe 登録、report、status、イメージ）', endpoint: 'http://10.10.10.22:8777',
    code: `${pcab}/lab/fleet-server.py@${awaiRev.slice(0, 8)}`, state: 'running, units=0', observedAt: '2026-12-07T01:14:24Z', basis: 'observed-host', sourceId: 'gad-status-read' },
  { serviceId: 'kvmd', hostId: 'comet-q-1', label: 'kvmd（HID、MSD、streamer、ATX）', endpoint: 'https://glkvm.local/api',
    code: 'comet firmware V1.8.5', state: 'reachable', observedAt: fleetOtaObservedOn, basis: 'observed-device', sourceId: 'comet-kvm-record' },
  { serviceId: 'pxe-dnsmasq', hostId: 'gad', label: '一時の PXE（DHCP と TFTP）。eno1 だけで、登録した MAC にだけ応答する', endpoint: 'udp 67 / 69 on 10.10.10.22',
    code: 'dnsmasq（gad の live/pxe/dnsmasq.conf）', state: 'running', observedAt: '2026-12-07T01:45:48Z', basis: 'observed-host', sourceId: 'gad-pxe-log' },
];

export type Fleet = {
  fleetId: string; reference: string; idPrefix: string; serviceId: string; imageId: string;
  lanPool: string; probePool: string; plannedUnits: string; plannedUnitsBasis: Basis; sourceId: string;
};
export const fleets: Fleet[] = [
  { fleetId: '7735hs-fleet-1', reference: '7735hs-shipment-1', idPrefix: '7735hs', serviceId: 'fleet-server', imageId: 'factory-v4-1796368467',
    lanPool: '10.10.10.31-60/24', probePool: '10.10.10.100-149/24', plannedUnits: '約 10 台', plannedUnitsBasis: 'owner-statement', sourceId: 'fleet-json' },
];

export type Installer = {
  installerId: string; fleetId: string; fileName: string; sha256: string; bytes: number; builtOn: string;
  builtWith: string; location: string; verifiedIn: string; sourceId: string;
};
export const installers: Installer[] = [
  { installerId: 'fleet-installer-c648cf57', fleetId: '7735hs-fleet-1', fileName: 'fleet-installer.img',
    sha256: 'c648cf579faea60a7adf42feca818f5a670c21920e97c5c8feeb3d1d1a55e1ab', bytes: 25165824, builtOn: '2026-12-07',
    builtWith: 'gen-installer-autorun.py --fleet と build-fleet-uki.sh（gad）', location: 'gad の作業場所と Mac の .agent-output',
    verifiedIn: 'vm', sourceId: 'mac-installer-copy' },
  { installerId: 'fleet-installer-efi-3109658a', fleetId: '7735hs-fleet-1', fileName: 'installer-fleet.efi',
    sha256: '3109658aa357a1b72a008715fb7e7a228a5061a1f99abe1703d5c7215966d2f6', bytes: 20267008, builtOn: '2026-12-07',
    builtWith: 'build-fleet-uki.sh（gad）、awai-os#708 の autorun', location: 'gad の /srv/awai-fleet-pxe（PXE で配る）',
    verifiedIn: 'device', sourceId: 'awai-os-708' },
];

// ---------- Units ----------

export type Unit = {
  unitId: string; label: string; modelId: string; fleetId: string; lanMac: string; smbiosUuid: string; diskBytes: string;
  currentOs: string; network: string; state: string; basis: Basis; sourceId: string; note: string;
};
export const units: Unit[] = [
  { unitId: '7735hs-shipment-1', label: '7735HS 出荷機（基準の device JSON）', modelId: '7735hs', fleetId: '7735hs-fleet-1', lanMac: 'unknown',
    smbiosUuid: 'E17C4588-8669-66FC-1CAF-0C47A9609D20', diskBytes: '256060514304', currentOs: 'unknown', network: 'unknown',
    state: 'shipped', basis: 'read-from-code', sourceId: 'shipment-device-json',
    note: 'device JSON の status は "Shipped unit"。comet-kvm.mts の「1 台目」と同じ機体かはこの記録では未確認。' },
  { unitId: '7735hs-609d34', label: '7735HS #2（Comet Q と gad の LAN につないだ機体）', modelId: '7735hs', fleetId: '7735hs-fleet-1', lanMac: '0c:47:a9:60:9d:34',
    smbiosUuid: 'C918AE26-AFDD-61FE-9693-0C47A9609D34', diskBytes: '256060514304', currentOs: 'factory V4（1796368467）。製品 UEFI 鍵を登録し Secure Boot 有効。GBL と AVB（green）は通り kernel に渡したが、その後の画面出力と DHCP 要求は無い（2026-12-07）',
    network: 'PXE で gad の一時 dnsmasq から 10.10.10.99、インストーラーは 10.10.10.31',
    state: 'written', basis: 'observed-device', sourceId: 'unit2-probe',
    note: 'id は fleet-server が MAC の末尾から付けた。前の記録では MAC を 99:4a と取り違えていた（BIOS の画面と probe で 9d:34 と確認）。' },
  { unitId: 'lab-6600h-1', label: '6600H（ラボ機）', modelId: '6600h', fleetId: '', lanMac: '0c:47:a9:60:99:4a',
    smbiosUuid: '1C969B33-CEAA-7C1F-27AA0C47A960994A', diskBytes: 'unknown', currentOs: 'unknown',
    network: 'gad の LAN に MAC 99:4a の機体がいる。IPv6 link-local のみ',
    state: 'unknown', basis: 'read-from-code', sourceId: 'lab-6600h-json',
    note: 'LAN にいる 99:4a の機体がこの 6600H かは、MAC が JSON と一致する以外に確かめていない。' },
];

// ---------- KVM operations, stages, installer steps, reports, measurements ----------

export type KvmOperation = { operationId: string; hostId: string; operationClass: string; purpose: string; kvmdApi: string[]; state: string; basis: string; note: string };
export const kvmOperations: KvmOperation[] = cometOperations.map(o => ({
  operationId: o.operationId, hostId: 'comet-q-1', operationClass: o.operationClass, purpose: o.purpose, kvmdApi: o.kvmdApi,
  state: o.state, basis: o.basis === 'inferred' ? 'unknown' : o.basis, note: o.note,
}));

const hostOfActor: Record<Actor, string> = {
  person: '', 'comet-cli': 'comet-q-1', 'fleet-installer': '', 'gad-fleet-server': 'gad', 'device-firmware': '', owner: '',
};

export type Stage = {
  stageId: string; order: number; label: string; actor: string; hostId: string; needsPerson: boolean;
  targetSeconds: number; gate: string; state: string; basis: string; note: string;
};
// 'inferred' in comet-kvm.mts means a plan, not an observation; here it is written as 'unknown'.
export const stages: Stage[] = fleetStages.map((s, index) => ({
  stageId: s.stageId, order: index + 1, label: s.label, actor: s.actor, hostId: hostOfActor[s.actor], needsPerson: s.needsPerson,
  targetSeconds: s.targetSeconds, gate: s.gate, state: s.state, basis: s.basis === 'inferred' ? 'unknown' : s.basis, note: s.note,
}));

export type InstallerStep = { stepId: string; stageId: string; outcome: 'progress' | 'refused' | 'done'; meaning: string; codeRef: string };
const step = (stepId: string, stageId: string, outcome: InstallerStep['outcome'], meaning: string, line: number): InstallerStep =>
  ({ stepId, stageId, outcome, meaning, codeRef: `${file(`${pcab}/devices/fleets/golden/7735hs-fleet-1.autorun.sh`)}#L${line}` });
// The report names the golden autorun sends, in order.
export const installerSteps: InstallerStep[] = [
  step('registered', 'approve', 'progress', 'fleet-server が id と address を返した', 51),
  step('disk-size', 'identify', 'progress', 'ディスクの容量とセクタの大きさ（disk-size=<bytes>-ss=<bytes> で送る）', 54),
  step('mounted-refused', 'approve', 'refused', '書き込み先がマウントされているので止めた', 58),
  step('existing-device-guid-rewrite', 'approve', 'progress', 'fleet のディスク GUID を持つディスクを書き直す', 63),
  step('existing-data-not-written', 'approve', 'refused', '空でも fleet の GUID でもないディスクには書かない', 68),
  step('approved-wipe', 'approve', 'progress', 'owner が承認した GUID のディスクを書き直す（awai-os#708）', 65),
  step('blank-disk', 'approve', 'progress', '空のディスク', 73),
  step('fetching', 'write', 'progress', 'gad からイメージを取得中', 77),
  step('writing', 'write', 'progress', '書き込み中', 82),
  step('readback-verified', 'write', 'progress', '読み戻しのダイジェストが一致', 86),
  step('done', 'write', 'done', 'インストーラーの終わり', 91),
];

export type InstallerReport = { reportId: string; unitId: string; stepId: string; sender: string; receivedAt: string; environment: 'device' | 'vm'; serviceId: string };
// The reports of the 7735HS #2 in gad's events.jsonl. The first run stopped on its disk; the second ran after the
// owner's approval (awai-os#708). The step part of 'disk-size=...' is recorded under the step 'disk-size'.
const report = (n: number, stepId: string, receivedAt: string): InstallerReport => ({
  reportId: `7735hs-609d34-${String(n).padStart(2, '0')}`, unitId: '7735hs-609d34', stepId, sender: '10.10.10.31',
  receivedAt, environment: 'device', serviceId: 'fleet-server',
});
export const installerReports: InstallerReport[] = [
  report(1, 'registered', '2026-12-07T01:33:39Z'), report(2, 'disk-size', '2026-12-07T01:33:39Z'),
  report(3, 'existing-data-not-written', '2026-12-07T01:33:39Z'),
  report(4, 'registered', '2026-12-07T01:46:00Z'), report(5, 'disk-size', '2026-12-07T01:46:00Z'),
  report(6, 'approved-wipe', '2026-12-07T01:46:00Z'), report(7, 'fetching', '2026-12-07T01:46:00Z'),
  report(8, 'writing', '2026-12-07T01:46:34Z'), report(9, 'readback-verified', '2026-12-07T01:50:22Z'),
  report(10, 'done', '2026-12-07T01:50:23Z'),
];

export type StageRun = { runId: string; stageId: string; unitId: string; environment: 'device' | 'vm'; seconds: number; observedOn: string; sourceId: string; note: string };
export const stageRuns: StageRun[] = [
  ...fleetStages.filter(s => s.vmSeconds !== null).map(s => ({
    runId: `vm-${s.stageId}-20261207`, stageId: s.stageId, unitId: '', environment: 'vm' as const, seconds: s.vmSeconds!,
    observedOn: fleetOtaObservedOn, sourceId: 'gad-vm-runs', note: 'gad の QEMU、ファイルの仮想ディスク。実機の計測ではない。',
  })),
  // The 7735HS #2, second run (events.jsonl, whole seconds).
  { runId: 'device-identify-7735hs-609d34', stageId: 'identify', unitId: '7735hs-609d34', environment: 'device', seconds: 2,
    observedOn: fleetOtaObservedOn, sourceId: 'gad-fleet-events', note: 'probe-registered 01:45:58 から disk-size 01:46:00 まで。' },
  { runId: 'device-approve-7735hs-609d34', stageId: 'approve', unitId: '7735hs-609d34', environment: 'device', seconds: 0,
    observedOn: fleetOtaObservedOn, sourceId: 'gad-fleet-events', note: 'disk-size と approved-wipe が同じ秒（01:46:00）。1 秒未満。' },
  { runId: 'device-write-7735hs-609d34', stageId: 'write', unitId: '7735hs-609d34', environment: 'device', seconds: 263,
    observedOn: fleetOtaObservedOn, sourceId: 'gad-fleet-events',
    note: 'fetching 01:46:00 から done 01:50:23 まで。取得と検証 34 秒、書き込みと読み戻し 228 秒。目標 120 秒を超える。' },
];

// ---------- Owner decisions, blockers ----------

export type Decision = { decisionId: string; question: string; options: string[]; state: 'pending' | 'decided' | 'not-yet-needed'; choice: string; decidedOn: string; tracker: string; sourceId: string };
export const decisions: Decision[] = [
  { decisionId: 'unit2-wipe-or-keep', question: '7735HS #2 を共通インストーラーで消して入れ直すか、今のディスクを残して adb を通すか',
    options: ['A: 共通インストーラーで factory V4（1796368467）を書く（ディスクは消える）', 'B: 今のディスクを残し、adb を通す'],
    state: 'decided', choice: 'A', decidedOn: '2026-12-07', tracker: 'AWAI-4316', sourceId: 'owner-chat-20261207' },
  { decisionId: 'fleet-image-release', question: '共通の工場イメージに入れる版と、その成果物を作るか',
    options: [
      '今の factory V4（1796368467）のまま（mac_permissions と mediaswcodec の seccomp の不備が残り、#2 では Android が起動しない）',
      'RC 1796450117 を入れた工場イメージにする（GBL も v2 にする。v2 の GBL は dbx に前の EFI 3 つが要り、V4 の GBL を失効させる）',
      'V4 の GBL の設定のまま v2 の AVB 鍵を入れた GBL（未署名 adf5094b…、build 済み）で RC の版を入れる（VM の新しい TPM で COMMISSIONED、AVB green、kernel console まで確認。db 鍵の署名が要る。V4 で commission 済みの #2 は、TPM の clear か、V4 の index を移す GBL（device-operations.mts の v4-migration-gbl-recovers-unit、VM で確認）が要る）',
      'V4 の mac_permissions と seccomp だけを直した版を作る（v1 の AVB 鍵での署名が要る。その鍵の所在は未確認）',
    ],
    state: 'pending', choice: '', decidedOn: '', tracker: 'AWAI-4316', sourceId: 'fleet-image-selinux-20261207' },
  { decisionId: 'unit2-dbx-append', question: '7735HS #2 の dbx に前の EFI 3 つ（234f9573… = 今の V4 の GBL、2010dafe…、546b88a7…）を KEK で追加し、v2 の GBL と Recovery v12 で RC 1796450117 に戻すか',
    options: ['追加して RC 1796450117 に戻す（#2 では V4 の GBL が起動しなくなる。ディスクも書き換える）', '追加しない（fleet-image-release の別の案を待つ）'],
    state: 'pending', choice: '', decidedOn: '', tracker: 'AWAI-4316', sourceId: 'gbl-v2-source' },
  { decisionId: 'lab-6600h-1-pxe', question: 'MAC 99:4a の機体（lab-6600h-1）が gad の PXE を繰り返し要求している。どう扱うか',
    options: ['何もしない（ignore のまま）', 'この機体の用途と持ち主を確かめてから扱う'],
    state: 'pending', choice: '', decidedOn: '', tracker: 'AWAI-4316', sourceId: 'gad-pxe-log' },
  { decisionId: 'comet-video-format', question: 'Comet Q の映像設定を変えて画面を読めるようにするか',
    options: ['MJPEG にする（video_format）', 'GOP=1 にしてキーフレームを復号する', '設定は変えず WebRTC を受けるクライアントを作る'],
    state: 'pending', choice: '', decidedOn: '', tracker: 'AWAI-4317', sourceId: 'linear-awai-4317' },
  { decisionId: 'bios-boot-order', question: '電源投入の直後に F7 のメニューへ入れない場合、BIOS で Fast Boot を切るか USB を先頭にするか',
    options: ['Fast Boot を切る', 'USB を起動順の先頭にする', 'BIOS は変えない'],
    state: 'not-yet-needed', choice: '', decidedOn: '', tracker: 'AWAI-4315', sourceId: 'linear-awai-4315' },
  { decisionId: 'first-boot-secure-boot', question: '工場イメージ V4 の EFI が Secure Boot の無効・Setup Mode を拒否する。鍵を登録して有効にするか、無効でも起動する工場用 EFI でイメージを作り直すか',
    options: ['製品の UEFI 鍵を登録し Secure Boot を有効にする（製品鍵の署名・登録の承認が要る）', 'Secure Boot が無効でも起動する工場用 EFI でイメージを作り直す', '他の方法'],
    state: 'decided', choice: '製品の UEFI 鍵を登録し Secure Boot を有効にする（製品鍵の署名・登録の承認が要る）', decidedOn: '2026-12-07', tracker: 'AWAI-4316', sourceId: 'owner-chat-20261207' },
  { decisionId: 'secure-boot', question: 'Secure Boot を有効にして鍵を登録するか', options: ['無効のまま', '製品鍵を登録して有効にする'],
    state: 'decided', choice: '製品鍵を登録して有効にする', decidedOn: '2026-12-07', tracker: 'AWAI-4316', sourceId: 'owner-chat-20261207' },
];

export type Blocker = { blockerId: string; label: string; decisionId: string; unitId: string; tracker: string[]; state: 'open' | 'resolved'; resolution: string; sourceId: string; note: string };
const decisionOfBlocker: Record<string, string> = {
  'cold-boot-menu-unverified': 'bios-boot-order', 'snapshot-on-comet-q': 'comet-video-format', 'fleet-image': 'fleet-image-release',
  'efi-requires-secure-boot': 'first-boot-secure-boot',
};
export const blockers: Blocker[] = [
  ...fleetBlockers.map(b => ({
    blockerId: b.blockerId, label: b.label, decisionId: decisionOfBlocker[b.blockerId] ?? '', unitId: '', tracker: b.tracker,
    state: b.resolved ? 'resolved' as const : 'open' as const, resolution: b.resolved ?? '', sourceId: 'comet-kvm-record', note: b.note,
  })),
  { blockerId: 'unit2-disk-not-blank', label: '7735HS #2 のディスクの中身を観測していない。空でも fleet の GUID でもなければインストーラーは書かない',
    decisionId: 'unit2-wipe-or-keep', unitId: '7735hs-609d34', tracker: ['AWAI-4316'], state: 'resolved', sourceId: 'awai-os-708',
    resolution: 'ディスクは GUID C6138627-326F-473F-988A-11488443072D（EFI、awai_generic、metadata、userdata）。owner の判断 A を wipe-approvals.json に書き、awai-os#708 のインストーラーが approved-wipe で書いた。',
    note: '最初の実行は existing-data-not-written で止まり、何も書かなかった（設計どおり）。' },
  { blockerId: 'unit2-identity-conflict', label: 'lab-6600h-1.json の識別情報が 7735HS #2 の MAC と一致する（取り違え）', decisionId: '', unitId: '7735hs-609d34',
    tracker: ['AWAI-4315', 'AWAI-4312'], state: 'resolved', sourceId: 'unit2-probe',
    resolution: '衝突ではなかった。7735HS #2 の MAC は 9d:34（BIOS と probe）。99:4a は gad の LAN にいる別の機体で、lab-6600h-1.json の MAC と一致する。',
    note: '99:4a の観測を 7735HS #2 のものとして記録したのが誤りだった。' },
  { blockerId: 'unit2-comet-usb-not-bootable', label: '7735HS #2 の F7 メニューに Comet の仮想メディア（USB）が出ない', decisionId: '', unitId: '7735hs-609d34',
    tracker: ['AWAI-4315'], state: 'resolved', sourceId: 'unit2-bios-screen',
    resolution: 'USB を使わず、gad から PXE で起動した（起動順の 1 番目が PXE IPv4）。インストーラーの Linux からは Comet のメディアが sda として見える。',
    note: 'メディアをつなぎ直して 2 回試しても出なかった。BIOS の Boot 画面に USB の候補も Fast Boot の項目も無い。原因は未確認。' },
  { blockerId: 'unit2-fleet-v4-selinux', label: '工場イメージ V4 の mac_permissions の platform 証明書が APK の署名と違い、mediaswcodec の seccomp に sched_setaffinity が無い',
    decisionId: 'fleet-image-release', unitId: '7735hs-609d34', tracker: ['AWAI-4316', 'AWAI-3612'], state: 'open', resolution: '', sourceId: 'fleet-image-selinux-20261207',
    note: 'awai-os の check-seinfo-certs.py は V4 で不一致 4 件（exit 1）、RC 1796450117 で 0 件（seinfo-check-20261207）。V4 の plat と vendor の mac_permissions は AOSP の test 証明書、framework-res.apk は Awai OS の platform 証明書。RC 1796450117 は両方直っていて、#2 で Welcome まで届いた（AWAI-3612、2026-12-05）。V4 にこの 2 点だけを直して #2 で起動したことは無い。' },
  { blockerId: 'unit2-v2-gbl-dbx-empty', label: 'v2 の GBL は前の EFI 3 つが dbx に無いと毎回 PRODUCT_PROVIDER_POLICY で拒否する。#2 の dbx は空',
    decisionId: 'unit2-dbx-append', unitId: '7735hs-609d34', tracker: ['AWAI-4316'], state: 'open', resolution: '', sourceId: 'gbl-v2-source',
    note: 'linked-backend.c:162–173。VM の予行では、dbx に追加しないと拒否、追加すると TPM_NV_MIGRATED と green。RC 1796450117 の vbmeta は v2 の AVB 鍵だけで、今の V4 の GBL は v1 の鍵だけ。' },
  { blockerId: 'unit2-dbx-auth-kek-unknown', label: 'dbx の追加の auth（Product-Dbx、Dbx-V2）が今の KEK v1 で署名されているか未確認',
    decisionId: '', unitId: '7735hs-609d34', tracker: ['AWAI-4316'], state: 'resolved', sourceId: 'dbx-auth-scan-20261207',
    resolution: '2 つの auth は既にある。production-dbx.auth（234f9573、2010dafe）と Dbx-V2 の append.auth（546b88a7）は、どちらも KEK v1 の証明書（uefi-keys/certs/7735hs-KEK-v1.pem の DER）をバイト列として含む。残りは owner の承認（unit2-dbx-append）だけ',
    note: '#2 の鍵は 2026-12-07 に登録し直した。証明書が含まれることは確かめたが、ファームウェアが受け付けるか（時刻つき認証の検証）は機体でも VM でも試していない。' },
  { blockerId: 'unit2-v2-gbl-tpm-unknown', label: 'fleet の入れ直しの後の #2 の TPM を v2 の GBL が受け付けるか未確認',
    decisionId: '', unitId: '7735hs-609d34', tracker: ['AWAI-4316'], state: 'open', resolution: '', sourceId: 'gbl-v2-source',
    note: 'v2 の GBL は source 0x01500026/27 を読んで 0x01500028/29 に移す。V4 の GBL は 0x01500024/25。#2 の NV index は読めていない。2026-12-07 05:35Z の TPM の棚卸し（tpminv-u2-1）は何も読まずに戻った（理由は画面を読めず未確認）。VM での再現（V4 → 移行 → v2 → V4 の入れ直し → v2）は未実施。NV の policy は PCR4 と PCR7 の PolicyPCR（tpm-nv-rollback.c:156–191）なので、GBL を替えるには移行か clear が要る。V4 の index（24/25）を移す GBL なら、V4 が commission した TPM の写しを VM で clear せずに移せた（v4-migration-gbl-recovers-unit、yataverse #249）。#2 の NV24/25 の policy digest と空いている index は未読（recover-unit2-v4-migration の inventory v3）。' },
  { blockerId: 'unit2-gbl-attempts-low', label: '7735HS #2 の入れ直し（04:22Z）の後の GBL の試行の残りは 0 か 1',
    decisionId: '', unitId: '7735hs-609d34', tracker: ['AWAI-4316'], state: 'open', resolution: '', sourceId: 'device-operations-record',
    note: 'device-operations.mts の tpminv-u2-1 の記録から。awai_boot_state は読んでいない。残りが 0 なら、次の NVMe からの起動は GBL の panic（slot-a-attempts-exhausted）になり、戻すにはディスクの書き換え（reinstall-signed-installer か restore-rc-1796450117）が要る。' },
  { blockerId: 'lab-6600h-1-pxe-loop', label: 'MAC 99:4a の機体（lab-6600h-1）が gad の PXE を約 4 時間繰り返し要求している',
    decisionId: 'lab-6600h-1-pxe', unitId: 'lab-6600h-1', tracker: ['AWAI-4316'], state: 'open', resolution: '', sourceId: 'gad-pxe-log',
    note: 'pxe.hosts に無いので dnsmasq が無視している。2026-12-07 の作業ではこの機体に触っていない。' },
];

export type StageBlock = { blockId: string; stageId: string; blockerId: string };
export const stageBlocks: StageBlock[] = fleetStages.flatMap(s => s.blockedBy.map(blockerId => ({ blockId: `${s.stageId}:${blockerId}`, stageId: s.stageId, blockerId })));

// ---------- Observations ----------

export type Observation = { observationId: string; subjectKind: 'unit' | 'host'; unitId: string; hostId: string; fact: string; method: string; observedAt: string; basis: Basis; sourceId: string };
const seen = (observationId: string, subjectKind: Observation['subjectKind'], id: string, fact: string, method: string, observedAt: string, basis: Basis, sourceId: string): Observation =>
  ({ observationId, subjectKind, unitId: subjectKind === 'unit' ? id : '', hostId: subjectKind === 'host' ? id : '', fact, method, observedAt, basis, sourceId });
export const observations: Observation[] = [
  seen('lan-99-4a-ipv6', 'unit', 'lab-6600h-1', 'MAC 99:4a の機体の fe80::e47:a9ff:fe60:994a が ping6 に応答（lab-6600h-1.json と同じ MAC）', 'gad から ping6', '2026-12-07', 'observed-device', 'gad-lan-99-4a'),
  seen('lan-99-4a-no-ipv4', 'unit', 'lab-6600h-1', 'MAC 99:4a の機体に IPv4 アドレスなし', 'gad の ip -4 neigh', '2026-12-07', 'observed-device', 'gad-lan-99-4a'),
  seen('lan-99-4a-ports-closed', 'unit', 'lab-6600h-1', 'MAC 99:4a の機体の adb（5555）、SSH（22）、HTTP（80）に接続できない', 'gad から link-local へ TCP 接続', '2026-12-07', 'observed-device', 'gad-lan-99-4a'),
  seen('lan-99-4a-dhcp-ignored', 'unit', 'lab-6600h-1', 'MAC 99:4a の DHCPDISCOVER を一時 dnsmasq が無視した', 'dnsmasq のログ', '2026-12-07T01:33:36Z', 'observed-host', 'gad-pxe-log'),
  seen('unit2-is-7735hs', 'unit', '7735hs-609d34', 'Comet と LAN につないだのは 7735HS #2', 'owner の回答', '2026-12-07', 'owner-statement', 'owner-chat-20261207'),
  seen('unit2-mac', 'unit', '7735hs-609d34', 'LAN の MAC は 0c:47:a9:60:9d:34', 'BIOS の Advanced 画面、gad の ip neigh、probe', '2026-12-07', 'observed-device', 'unit2-probe'),
  seen('unit2-bios', 'unit', '7735hs-609d34', 'AMI 5.24、SELPV1_FP7RD9ZMM_4800_016（2026-08-21）、Ryzen 7 7735HS、メモリ 24576 MB', 'BIOS の Main 画面', '2026-12-07', 'observed-device', 'unit2-bios-screen'),
  seen('unit2-boot-order', 'unit', '7735hs-609d34', '起動順は #1 PXE IPv4（Realtek）、#2 UEFI OS（YXF800E3-256GT）。Fast Boot の項目は無い', 'BIOS の Boot 画面', '2026-12-07', 'observed-device', 'unit2-bios-screen'),
  seen('unit2-f7-warm', 'unit', '7735hs-609d34', '電源を入れたままの Ctrl+Alt+Del の後、F7 を押し続けると起動メニューが出た。Comet の USB は候補に無い', 'Comet の画面（Chrome）', '2026-12-07', 'observed-device', 'unit2-bios-screen'),
  seen('unit2-disk', 'unit', '7735hs-609d34', 'NVMe YXF800E3-256GT、eui.541d61c0310e2930、256060514304 バイト、GUID C6138627-326F-473F-988A-11488443072D', 'probe-unit.sh', '2026-12-07T01:33:37Z', 'observed-device', 'unit2-probe'),
  seen('unit2-pxe', 'unit', '7735hs-609d34', 'PXE で 10.10.10.99 を受け、installer.efi を TFTP で取得した', 'dnsmasq のログ', '2026-12-07T01:33:27Z', 'observed-host', 'gad-pxe-log'),
  seen('unit2-pxe-cold', 'unit', '7735hs-609d34', '人が電源を入れ直すと、F7 なしで PXE からインストーラーが起動した', 'dnsmasq のログと Comet の画面', '2026-12-07T01:45:48Z', 'observed-device', 'gad-pxe-log'),
  seen('unit2-pxe-ignored-after-done', 'unit', '7735hs-609d34', '書き終えたあとの起動で、PXE の要求を dnsmasq が無視した（pxe.hosts の ignore）', 'dnsmasq のログ', '2026-12-07T01:58:42Z', 'observed-host', 'gad-pxe-log'),
  seen('unit2-gbl-refused', 'unit', '7735hs-609d34', 'GBL（prod/mainline-18/eng.gad.2026-12-04、gbl-mainline:f0b55183f5bf-dirty）が AWAI_EFI_REFUSED=SECURE_BOOT_SETUP_MODE で panic した', 'Comet の映像', '2026-12-07T02:03:03Z', 'observed-device', 'unit2-gbl-refused'),
  seen('unit2-boot-loop', 'unit', '7735hs-609d34', 'PXE（無視）→ GBL の拒否 → リセットを約 67 秒ごとに繰り返す', 'dnsmasq のログの間隔と Comet の映像', '2026-12-07T02:04:17Z', 'observed-device', 'gad-pxe-log'),
  seen('unit2-secure-boot-setup-mode', 'unit', '7735hs-609d34', 'ファームウェアの Secure Boot は Setup Mode（GBL の判定による）', 'GBL の表示と拒否コード', '2026-12-07T02:03:03Z', 'observed-device', 'awai-os-efi-refusal-code'),
  seen('unit2-uefi-enrolled', 'unit', '7735hs-609d34', '製品 UEFI の db・KEK・PK を書き、読み戻しが一致（915・896・894 bytes）。dbx は空', '登録用 UKI の報告', '2026-12-07T02:33Z', 'observed-device', 'awai-os-710'),
  seen('unit2-user-mode-sb-disabled', 'unit', '7735hs-609d34', 'リセット後は System Mode User。BIOS の Secure Boot の項目は Disabled で、GBL は SECURE_BOOT_DISABLED で拒否。管理者パスワードは未設定', 'BIOS の Security 画面と GBL の表示', '2026-12-07', 'observed-device', 'secure-boot-record'),
  seen('image-v4-mac-permissions', 'host', 'gad', '工場イメージ V4（1796368467）の plat_mac_permissions.xml と vendor_mac_permissions.xml の platform の signer は AOSP の test 証明書（O=Android、Mountain View）。V4 の framework-res.apk の署名は Awai OS の platform 証明書', 'lpunpack と erofs の読み取り専用 mount、openssl pkcs7', '2026-12-07T05:10Z', 'observed-host', 'fleet-image-selinux-20261207'),
  seen('image-v4-swcodec-seccomp', 'host', 'gad', '工場イメージ V4 の vendor の mediaswcodec.policy に sched_setaffinity が無い。RC 1796450117 にはある', 'diff', '2026-12-07T05:10Z', 'observed-host', 'fleet-image-selinux-20261207'),
  seen('image-rc-1796450117-mac-permissions', 'host', 'gad', 'RC 1796450117 の plat と vendor の mac_permissions の platform の signer は Awai OS の platform 証明書', 'lpunpack と erofs の読み取り専用 mount', '2026-12-07T05:10Z', 'observed-host', 'fleet-image-selinux-20261207'),
  seen('avb-key-v4-gbl-v1-only', 'host', 'gad', 'V4 の GBL（3050d8cf）は v1 の AVB 鍵だけを持つ。v2 の GBL（ec5484f7）と RC 1796450117 の vbmeta（8260438d）は v2 の鍵だけ', 'release-avb-key.h の 1032 byte をバイト列で探した', '2026-12-07T05:00Z', 'observed-host', 'fleet-image-selinux-20261207'),
  seen('v2-gbl-dbx-gate', 'host', 'gad', 'v2 の GBL の revoked_images の 1 つ目 234f9573… は V4 の GBL の Authenticode digest。migration のある profile は、これらが dbx に無いと AWAI_EFI_PROVIDER_POLICY を返す', 'source の読みと osslsigncode の digest', '2026-12-07T05:20Z', 'read-from-code', 'gbl-v2-source'),
  seen('seinfo-check-v4-rc', 'host', 'gad', 'check-seinfo-certs.py：V4 は mismatches 4（media・network_stack・platform の役割、exit 1）、RC 1796450117 は mismatches 0（exit 0）。どちらも unchecked 4', 'awai-os の check-seinfo-certs.py を展開した image に掛けた', '2026-12-07', 'observed-host', 'seinfo-check-20261207'),
  seen('vm-v4p-gbl-boots-rc', 'host', 'gad', 'V4 の TPM の profile と v2 の AVB 鍵の GBL（未署名 adf5094b…、試験用の鍵で署名）が、新しい TPM と RC 1796450117 の区画で AWAI_EFI_TPM2_NV=COMMISSIONED、AVB green、Booting kernel、framebuffer を渡す。2 回目も green。機体では未起動', 'gad の QEMU', '2026-12-07', 'observed-vm', 'vm-v4p-rc-20261207'),
  seen('lan-99-4a-pxe-retry', 'unit', 'lab-6600h-1', 'MAC 99:4a の DHCPDISCOVER が 01:33:36Z から 05:24:30Z までに 775 回。すべて ignored', 'dnsmasq のログ', '2026-12-07T05:24:30Z', 'observed-host', 'gad-pxe-log'),
  seen('unit2-gbl-avb-green', 'unit', '7735hs-609d34', 'BIOS で Secure Boot を Enabled にした後、GBL が AVB verification passed（unlocked: false、green）、Boot image V4、68.2 秒で Booting kernel', 'Comet の映像', '2026-12-07T02:50Z', 'observed-device', 'unit2-gbl-enforcing'),
  seen('unit2-silent-after-kernel', 'unit', '7735hs-609d34', 'Booting kernel の後、画面に出力なし、リセットなし、DHCP 要求なし（02:49:57Z 以降）', 'Comet の映像と dnsmasq のログ', '2026-12-07T02:57Z', 'observed-device', 'gad-pxe-log'),
  seen('unit2-cad-reboots-late', 'unit', '7735hs-609d34', 'Android の kernel が動いている間の Ctrl+Alt+Del（Comet の HID）は、kernel の開始から約 5 分以降に送ったものだけ再起動した（4 回の試行）', 'dnsmasq のログの DHCPDISCOVER', '2026-12-07T03:20:50Z', 'observed-device', 'device-operations-record'),
  seen('unit2-unsigned-pxe-refused', 'unit', '7735hs-609d34', '未署名の EFI を PXE で渡すと「Secure Boot Violation」で止まり、Enter で NVMe へ進んだ', 'Comet の画面', '2026-12-07T03:14Z', 'observed-device', 'device-operations-record'),
  seen('unit2-diag-pxe', 'unit', '7735hs-609d34', 'db 署名の読み取り専用診断が PXE から起動し、区画を表示、PSTORE_EMPTY', 'Comet の画面', '2026-12-07T03:21Z', 'observed-device', 'device-operations-record'),
  seen('unit2-installer-stopped-no-cad', 'unit', '7735hs-609d34', '止まったインストーラーは Ctrl+Alt+Del で再起動しない（init が無限に待つ）', 'Comet の画面', '2026-12-07', 'observed-device', 'unit2-bios-screen'),
  seen('unit2-android-dhcp-inet', 'unit', '7735hs-609d34', 'Android が 10.10.10.99 と router 10.10.10.1、DNS 1.1.1.1・8.8.8.8 を受けた。PXEClient の要求は同じ MAC でも無視（tag inet と pxe）', 'dnsmasq のログ', '2026-12-07T09:00:05Z', 'observed-host', 'unit2-ota-123-20261207'),
  seen('comet-mouse-usb-rel', 'host', 'comet-q-1', 'mouse_output を usb から usb_touch に変えると online、Android では無反応。usb_rel（相対）でクリックとホイールが効いた。左上に寄せてから 10 単位ずつ動かす（約 0.6 画面 px／単位）', 'POST /api/hid/set_params、/api/hid/events/send_mouse_relative・send_mouse_button・send_mouse_wheel', '2026-12-07T09:05Z', 'observed-device', 'unit2-ota-123-20261207'),
  seen('unit2-setup-wizard-done', 'unit', '7735hs-609d34', '初期設定を完了：日本語、復元はスキップ、位置情報と診断データは既定のまま、画面ロックは後で（未設定）、ジェスチャー', 'Comet の画面', '2026-12-07T09:08Z', 'observed-device', 'unit2-ota-123-20261207'),
  seen('unit2-updater-offer-123', 'unit', '7735hs-609d34', 'Updater（設定 › システム › システムアップデート）に 12月5日、1.3 GB、フルインストールの offer が 1 件。feed の 1796450117 は datetime 1796450123、efeffdd5…c90c、1252649166 バイトの 1 件だけ', 'Comet の画面と feed の GET', '2026-12-07T09:10Z', 'observed-device', 'unit2-ota-123-20261207'),
  seen('unit2-ota-applied-123', 'unit', '7735hs-609d34', 'インストールを 09:12:08Z に押し、09:13:5x までに「保留中の再起動を更新」（約 1 分 45 秒、GitHub の asset から streaming）。自動の適用は使っていない', 'Comet の画面', '2026-12-07T09:13:50Z', 'observed-device', 'unit2-ota-123-20261207'),
  seen('unit2-ota-reboot-123', 'unit', '7735hs-609d34', '再起動 09:14:05Z。ファームウェアの PXE は dnsmasq が無視（09:14:22、09:14:30）、Esc で次の起動項目へ、09:15Z に Android のロック画面。GBL の表示は読めていない', 'Comet の画面と dnsmasq のログ', '2026-12-07T09:15Z', 'observed-device', 'unit2-ota-123-20261207'),
  seen('unit2-ota-installed-123', 'unit', '7735hs-609d34', '再起動後の 09:18 の確認で Updater は「アップデートはありません」。feed の 1796450117 は 1796450123 を出し、1796450123 は [] を返すので、導入済みの incremental は 1796450123 以降（画面と feed からの推論、getprop は読んでいない）。ビルド番号 CP2A.260605.016、LineageOS 24.0-20261203-UNOFFICIAL-Generic_x86_64_awai_ab、稼働 2 分 14 秒', 'Comet の画面と feed の GET', '2026-12-07T09:18Z', 'observed-device', 'unit2-ota-123-20261207'),
  seen('unit2-ota-slot-b-green', 'unit', '7735hs-609d34', 'OTA の後 2 回目の起動（Ctrl+Alt+Del 09:23:45Z、PXE を Esc 09:24:10Z）で GBL が AVB verification passed、unlocked: false、Color: green、Boot image V4。読まないとした区画は dtb_b・dtbo_b・vendor_kernel_boot_b で、起動したのは slot b。09:25Z に Android のロック画面', 'Comet の映像を 0.15 秒ごとにページ内で保存して読んだ', '2026-12-07T09:24:14Z', 'observed-device', 'unit2-ota-123-20261207'),
  seen('feed-123-coverage', 'host', '21mbp', 'ota.awai.network の pilot feed を Mac から読んだ。owner が顧客向けの公開を承認（2026-12-07）。公開の時点で pilot feed（唯一の配信路）は 1796450117 と 1796450122 に 1796450123（efeffdd5）を、1796450121 に 1796450122 を出していた。1796450123 と工場の V4（1796368467）は []。GitHub release awai-meiji-7735hs-1796450123-os-ota は公開済み（pre-release、2026-12-06T08:39:34Z）、ZIP は 206 で取れる。feed と index に変更は不要だった', 'GET /v1/pc/pilot/Generic_x86_64/<incr>/builds.json、gh release view、awai-os の deploy/ota-feed/indexes/indexes.json', '2026-12-07T10:32Z', 'observed-host', 'unit2-ota-123-20261207'),
  seen('unit2-adb-unreachable', 'unit', '7735hs-609d34', 'owner の承認（Yes, enable adb）で開発者向けオプションと USB デバッグをオンにした（10:39–10:41Z）。gad から 10.10.10.99 の全 TCP ポートを走査して開いたポートなし。ワイヤレス デバッグは「Wi-Fi ネットワークに接続してください」で始まらない（有線 LAN だけ）。USB は PC 側が host なので gad の adb からは届かない。10:42Z に開発者向けオプションをオフに戻し、USB とワイヤレスのデバッグもオフ', 'Comet の画面と HID、gad の nmap -p-', '2026-12-07T10:42Z', 'observed-device', 'unit2-ota-123-20261207'),
  seen('unit2-ota-unknowns-123', 'unit', '7735hs-609d34', '未確認：logcat の「Marked slot as booted successfully」、ro.build.date.utc（getprop）。user build で TCP の adb が無く、同じ LAN からも読めていない。OTA の直後の 1 回目の起動の GBL の表示は取り込んでいない', '—', '2026-12-07T09:25Z', 'unknown', 'unit2-ota-123-20261207'),
  seen('gad-status-empty', 'host', 'gad', 'fleet-server の /status に登録済みの機体なし', 'GET /status', '2026-12-07T01:14:24Z', 'observed-host', 'gad-status-read'),
  seen('comet-snapshot-h264', 'host', 'comet-q-1', 'snapshot が image/jpeg を名乗る H.264 の差分フレーム（約 207 バイト）。40 回でキーフレームなし', 'GET /api/streamer/snapshot', '2026-12-07', 'observed-device', 'comet-kvm-record'),
  seen('comet-no-atx', 'host', 'comet-q-1', 'ATX は enabled=false', 'GET /api/atx', '2026-12-07', 'observed-device', 'comet-kvm-record'),
  seen('comet-mouse-offline', 'host', 'comet-q-1', 'HID のマウスが offline', 'comet info', '2026-12-07', 'observed-device', 'comet-info-20261207'),
  seen('mac-installer-sha', 'host', '21mbp', 'fleet-installer.img の sha256 は c648cf57…e1ab で、gad の installer-fleet.sha256 と一致', 'shasum -a 256', '2026-12-07', 'observed-host', 'mac-installer-copy'),
];

// ---------- Functions ----------
// Query definitions in the shape of ontology/yataverse.mts. The loopback OSDK server does not serve queryTypes
// (docs/osdk-react-spec-gaps.md G2), so each has a pure implementation below and the tests call those.

type QueryDefinition = {
  apiName: string; displayName: string; description: string; rid: string; version: string;
  parameters: Record<string, { dataType: { type: 'string' }; required: boolean }>; output: { type: 'string' };
};
const query = (apiName: string, uuid: string, displayName: string, description: string, parameters: string[] = []): QueryDefinition => ({
  apiName, displayName, description, rid: `ri.function-registry.main.function.${uuid}`, version: '1.0.0',
  parameters: Object.fromEntries(parameters.map(name => [name, { dataType: { type: 'string' as const }, required: true }])),
  output: { type: 'string' },
});

export const fleetFunctions: QueryDefinition[] = [
  query('fleetStageReadiness', '021c8df2-8e00-4fb1-9248-8ada274d6f30', 'Fleet stage readiness', '各工程の状態と、止めている未解決の blocker と owner 判断'),
  query('fleetUnitNextAction', 'a868e1bc-38d1-432f-9ee2-662e753eb8ab', 'Next action for a unit', '1 台について、次にできることと、止めているもの', ['unitId']),
  query('fleetIdentityConflicts', '71c8ee4e-8e08-454c-93b3-918c20975ddd', 'Identity conflicts', 'MAC か SMBIOS UUID が重なる記録の組'),
  query('fleetImageInFeed', '44ab34ab-7d92-4f86-b244-a9d31b2c8e12', 'Image in OTA feed', 'イメージのビルドが pilot feed の更新元に入っているか', ['imageId']),
  query('fleetPendingOwnerDecisions', '58234382-8686-419b-906e-a63bc73e5eac', 'Pending owner decisions', 'owner の判断待ちと、それが止めているもの'),
  query('fleetUnsourcedRecords', 'e3442a48-696a-477e-9a9c-d58b9827ff13', 'Unsourced records', '出典か根拠が欠けた行（空であるべき）'),
  query('fleetFiveMinuteSetupProven', 'de6ef73b-89d9-4507-93cc-f235c7185a80', 'Five-minute setup proven', '全工程が実機で計測され、合計 300 秒以内か'),
];

const openBlockerIds = new Set(blockers.filter(b => b.state === 'open').map(b => b.blockerId));

export function fleetStageReadiness() {
  return stages.map(s => {
    const open = stageBlocks.filter(b => b.stageId === s.stageId && openBlockerIds.has(b.blockerId)).map(b => b.blockerId);
    const waitingOn = open.map(id => blockers.find(b => b.blockerId === id)!.decisionId).filter(Boolean);
    return { stageId: s.stageId, state: s.state, openBlockers: open, ownerDecisions: [...new Set(waitingOn)] };
  });
}

export function fleetUnitNextAction(unitId: string) {
  const unit = units.find(u => u.unitId === unitId);
  if (!unit) return { unitId, action: 'unknown-unit', blockedBy: [] as string[], ownerDecisions: [] as string[] };
  // A written unit's next stage is its first boot, so that stage's open blockers apply to it too.
  const nextStage: Record<string, string> = { written: 'first-boot' };
  const stageBlockers = stageBlocks.filter(b => b.stageId === nextStage[unit.state]).map(b => b.blockerId);
  const open = blockers.filter(b => (b.unitId === unitId || stageBlockers.includes(b.blockerId)) && b.state === 'open');
  const pending = [...new Set(open.map(b => b.decisionId).filter(id => decisions.find(d => d.decisionId === id)?.state === 'pending'))];
  const next: Record<string, string> = { shipped: 'none', written: 'verify-first-boot', accepted: 'none' };
  const action = pending.length ? 'wait-for-owner' : open.length ? 'resolve-blockers' : next[unit.state] ?? 'run-installer';
  return { unitId, action, blockedBy: open.map(b => b.blockerId), ownerDecisions: pending };
}

export function fleetIdentityConflicts() {
  const known = (value: string) => value !== '' && value !== 'unknown';
  const macOf = (u: Unit) => known(u.lanMac) ? u.lanMac.toLowerCase().replace(/:/g, '') : '';
  const conflicts: { unitIds: [string, string]; field: string; value: string }[] = [];
  for (let i = 0; i < units.length; i++) for (let j = i + 1; j < units.length; j++) {
    const [a, b] = [units[i], units[j]];
    if (macOf(a) && macOf(a) === macOf(b)) conflicts.push({ unitIds: [a.unitId, b.unitId], field: 'lanMac', value: a.lanMac });
    if (known(a.smbiosUuid) && a.smbiosUuid === b.smbiosUuid) conflicts.push({ unitIds: [a.unitId, b.unitId], field: 'smbiosUuid', value: a.smbiosUuid });
  }
  return conflicts;
}

// The pilot feed (awai-os#685) offers 1796450117 → 1796450123. Only builds the feed names count; nothing else is assumed.
export const pilotFeedFromBuilds = ['1796450117'];
export function fleetImageInFeed(imageId: string) {
  const image = images.find(i => i.imageId === imageId);
  if (!image) return { imageId, inFeed: false, reason: 'unknown-image' };
  const inFeed = pilotFeedFromBuilds.includes(image.build);
  return { imageId, inFeed, reason: inFeed ? 'feed-names-build' : `build ${image.build} is not a from-build of the pilot feed` };
}

export function fleetPendingOwnerDecisions() {
  return decisions.filter(d => d.state === 'pending').map(d => ({
    decisionId: d.decisionId, tracker: d.tracker,
    blocks: blockers.filter(b => b.decisionId === d.decisionId && b.state === 'open').map(b => b.blockerId),
  }));
}

export function fleetUnsourcedRecords() {
  const sourceIds = new Set(sources.map(s => s.sourceId));
  const rows: [string, { sourceId: string }[]][] = [
    ['hardwareModel', hardwareModels], ['image', images], ['host', hosts], ['service', services], ['fleet', fleets],
    ['installer', installers], ['unit', units], ['stageRun', stageRuns], ['decision', decisions], ['blocker', blockers], ['observation', observations],
  ];
  return rows.flatMap(([kind, list]) => list.filter(row => !sourceIds.has(row.sourceId)).map(row => ({ kind, row })));
}

export function fleetFiveMinuteSetupProven() {
  const device = stageRuns.filter(r => r.environment === 'device');
  const perStage = stages.map(s => device.filter(r => r.stageId === s.stageId).map(r => r.seconds));
  return perStage.every(list => list.length > 0) && perStage.reduce((sum, list) => sum + Math.min(...list), 0) <= 300;
}

export const fleetFunctionImplementations: Record<string, (...args: string[]) => unknown> = {
  fleetStageReadiness, fleetUnitNextAction, fleetIdentityConflicts, fleetImageInFeed,
  fleetPendingOwnerDecisions, fleetUnsourcedRecords, fleetFiveMinuteSetupProven,
};
