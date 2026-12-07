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
const awaiRev = '6a7ae481dc3714a371c0a412d7af9e3f5dcf66ec';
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
  src('gad-lan-unit2', 'gad から見た 7735HS #2 の LAN', 'command', 'gad: ip neigh、ping6、TCP 接続（2026-12-07）'),
  src('comet-info-20261207', 'comet info の出力', 'command', 'comet info（Mac から、2026-12-07）'),
  src('comet-config', 'comet CLI の設定（URL と証明書の pin だけ）', 'file', '~/.config/itonami-comet/config.json'),
  src('owner-chat-20261207', 'owner の指示と回答（2026-12-07）', 'owner-statement', 'Claude Code session b1e335ef'),
  src('linear-awai-4316', '7735HS 量産セットアップ', 'linear', 'https://linear.app/kotobalabs/issue/AWAI-4316'),
  src('linear-awai-4315', 'F7 起動メニューと識別の食い違い', 'linear', 'https://linear.app/kotobalabs/issue/AWAI-4315'),
  src('linear-awai-4317', 'Comet Q の snapshot', 'linear', 'https://linear.app/kotobalabs/issue/AWAI-4317'),
];

// ---------- Hardware, image, hosts, services, fleet, installer ----------

export type HardwareModel = { modelId: string; cpu: string; bios: string; basis: Basis; sourceId: string; note: string };
export const hardwareModels: HardwareModel[] = [
  { modelId: '7735hs', cpu: 'AMD Ryzen 7 7735HS', bios: 'unknown', basis: 'read-from-code', sourceId: 'shipment-device-json',
    note: 'device JSON の model.cpu。BIOS の版は 7735HS ではどの記録にも無い。' },
  { modelId: '6600h', cpu: 'AMD Ryzen 5 6600H', bios: 'AMI Aptio 5.24, SELPV1_FP7RD9ZMM_4800_016, 2026-08-21', basis: 'read-from-code', sourceId: 'lab-6600h-json',
    note: 'lab-6600h-1.json の値。この JSON の識別情報は 7735HS #2 から読んだ疑いがある（blocker unit2-identity-conflict）。' },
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
  { unitId: '7735hs-2', label: '7735HS #2（Comet Q と gad の LAN につないだ機体）', modelId: '7735hs', fleetId: '7735hs-fleet-1', lanMac: '0c:47:a9:60:99:4a',
    smbiosUuid: 'unknown', diskBytes: 'unknown', currentOs: 'unknown', network: 'IPv6 link-local fe80::e47:a9ff:fe60:994a のみ。IPv4 なし',
    state: 'awaiting-owner-decision', basis: 'observed-device', sourceId: 'gad-lan-unit2',
    note: 'owner が「The 7735HS #2」と回答（2026-12-07）。fleet-server には未登録。入っている OS とビルドは観測していない。' },
  { unitId: 'lab-6600h-1', label: '6600H（ラボ機）', modelId: '6600h', fleetId: '', lanMac: '0c:47:a9:60:99:4a',
    smbiosUuid: '1C969B33-CEAA-7C1F-27AA0C47A960994A', diskBytes: 'unknown', currentOs: 'unknown', network: 'unknown',
    state: 'unknown', basis: 'read-from-code', sourceId: 'lab-6600h-json',
    note: 'JSON の lanMac が 7735HS #2 の観測した MAC と同じ。JSON はまだ直していない。' },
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
  step('registered', 'approve', 'progress', 'fleet-server が id と address を返した', 50),
  step('disk-size', 'identify', 'progress', 'ディスクの容量とセクタの大きさ（disk-size=<bytes>-ss=<bytes> で送る）', 53),
  step('mounted-refused', 'approve', 'refused', '書き込み先がマウントされているので止めた', 57),
  step('existing-device-guid-rewrite', 'approve', 'progress', 'fleet のディスク GUID を持つディスクを書き直す', 62),
  step('existing-data-not-written', 'approve', 'refused', '空でも fleet の GUID でもないディスクには書かない', 65),
  step('blank-disk', 'approve', 'progress', '空のディスク', 70),
  step('fetching', 'write', 'progress', 'gad からイメージを取得中', 74),
  step('writing', 'write', 'progress', '書き込み中', 79),
  step('readback-verified', 'write', 'progress', '読み戻しのダイジェストが一致', 83),
  step('done', 'write', 'done', 'インストーラーの終わり', 88),
];

export type InstallerReport = { reportId: string; unitId: string; stepId: string; sender: string; receivedAt: string; environment: 'device' | 'vm'; serviceId: string };
// GET /status on 2026-12-07T01:14:24Z listed no unit. No device report exists yet; the VM runs used their own state.
export const installerReports: InstallerReport[] = [];

export type StageRun = { runId: string; stageId: string; unitId: string; environment: 'device' | 'vm'; seconds: number; observedOn: string; sourceId: string; note: string };
export const stageRuns: StageRun[] = fleetStages.filter(s => s.vmSeconds !== null).map(s => ({
  runId: `vm-${s.stageId}-20261207`, stageId: s.stageId, unitId: '', environment: 'vm' as const, seconds: s.vmSeconds!,
  observedOn: fleetOtaObservedOn, sourceId: 'gad-vm-runs', note: 'gad の QEMU、ファイルの仮想ディスク。実機の計測ではない。',
}));

// ---------- Owner decisions, blockers ----------

export type Decision = { decisionId: string; question: string; options: string[]; state: 'pending' | 'decided' | 'not-yet-needed'; choice: string; decidedOn: string; tracker: string; sourceId: string };
export const decisions: Decision[] = [
  { decisionId: 'unit2-wipe-or-keep', question: '7735HS #2 を共通インストーラーで消して入れ直すか、今のディスクを残して adb を通すか',
    options: ['A: 共通インストーラーで factory V4（1796368467）を書く（ディスクは消える）', 'B: 今のディスクを残し、adb を通す'],
    state: 'pending', choice: '', decidedOn: '', tracker: 'AWAI-4316', sourceId: 'owner-chat-20261207' },
  { decisionId: 'fleet-image-release', question: '共通の工場イメージに入れる版と、その成果物を作るか',
    options: ['今の factory V4（1796368467）のまま', 'V4 の区画配置に出荷版を入れたイメージを作る（版は owner が指定）'],
    state: 'pending', choice: '', decidedOn: '', tracker: 'AWAI-4316', sourceId: 'comet-kvm-record' },
  { decisionId: 'comet-video-format', question: 'Comet Q の映像設定を変えて画面を読めるようにするか',
    options: ['MJPEG にする（video_format）', 'GOP=1 にしてキーフレームを復号する', '設定は変えず WebRTC を受けるクライアントを作る'],
    state: 'pending', choice: '', decidedOn: '', tracker: 'AWAI-4317', sourceId: 'linear-awai-4317' },
  { decisionId: 'bios-boot-order', question: '電源投入の直後に F7 のメニューへ入れない場合、BIOS で Fast Boot を切るか USB を先頭にするか',
    options: ['Fast Boot を切る', 'USB を起動順の先頭にする', 'BIOS は変えない'],
    state: 'not-yet-needed', choice: '', decidedOn: '', tracker: 'AWAI-4315', sourceId: 'linear-awai-4315' },
  { decisionId: 'secure-boot', question: 'Secure Boot を有効にして鍵を登録するか', options: ['無効のまま', '製品鍵を登録して有効にする'],
    state: 'decided', choice: '無効のまま', decidedOn: '2026-12-06', tracker: 'AWAI-4316', sourceId: 'comet-kvm-record' },
];

export type Blocker = { blockerId: string; label: string; decisionId: string; unitId: string; tracker: string[]; state: 'open' | 'resolved'; resolution: string; sourceId: string; note: string };
const decisionOfBlocker: Record<string, string> = {
  'cold-boot-menu-unverified': 'bios-boot-order', 'snapshot-on-comet-q': 'comet-video-format', 'fleet-image': 'fleet-image-release',
};
export const blockers: Blocker[] = [
  ...fleetBlockers.map(b => ({
    blockerId: b.blockerId, label: b.label, decisionId: decisionOfBlocker[b.blockerId] ?? '', unitId: '', tracker: b.tracker,
    state: b.resolved ? 'resolved' as const : 'open' as const, resolution: b.resolved ?? '', sourceId: 'comet-kvm-record', note: b.note,
  })),
  { blockerId: 'unit2-disk-not-blank', label: '7735HS #2 のディスクの中身を観測していない。空でも fleet の GUID でもなければインストーラーは書かない',
    decisionId: 'unit2-wipe-or-keep', unitId: '7735hs-2', tracker: ['AWAI-4316'], state: 'open', resolution: '', sourceId: 'owner-chat-20261207',
    note: 'A を選べばインストーラーの判定（autorun の 62〜70 行目）に従う。中身を残すなら B。' },
  { blockerId: 'unit2-no-network-service', label: '7735HS #2 に IPv4 がなく、adb・SSH・HTTP に接続できない', decisionId: '', unitId: '7735hs-2',
    tracker: ['AWAI-4316'], state: 'open', resolution: '', sourceId: 'gad-lan-unit2',
    note: 'ping6 には応答。OTA を LAN から始められない。' },
  { blockerId: 'unit2-identity-conflict', label: 'lab-6600h-1.json の識別情報が 7735HS #2 の MAC と一致する', decisionId: '', unitId: '7735hs-2',
    tracker: ['AWAI-4315', 'AWAI-4312'], state: 'open', resolution: '', sourceId: 'lab-6600h-json',
    note: '両方の機体で probe-unit.sh を走らせて直す。直るまで 6600H 用のインストーラーは使わない。' },
];

export type StageBlock = { blockId: string; stageId: string; blockerId: string };
export const stageBlocks: StageBlock[] = fleetStages.flatMap(s => s.blockedBy.map(blockerId => ({ blockId: `${s.stageId}:${blockerId}`, stageId: s.stageId, blockerId })));

// ---------- Observations ----------

export type Observation = { observationId: string; subjectKind: 'unit' | 'host'; unitId: string; hostId: string; fact: string; method: string; observedAt: string; basis: Basis; sourceId: string };
const seen = (observationId: string, subjectKind: Observation['subjectKind'], id: string, fact: string, method: string, observedAt: string, basis: Basis, sourceId: string): Observation =>
  ({ observationId, subjectKind, unitId: subjectKind === 'unit' ? id : '', hostId: subjectKind === 'host' ? id : '', fact, method, observedAt, basis, sourceId });
export const observations: Observation[] = [
  seen('unit2-mac', 'unit', '7735hs-2', 'LAN の MAC は 0c:47:a9:60:99:4a', 'gad の ip neigh と ping6', '2026-12-07', 'observed-device', 'gad-lan-unit2'),
  seen('unit2-ipv6', 'unit', '7735hs-2', 'fe80::e47:a9ff:fe60:994a が ping6 に応答', 'gad から ping6', '2026-12-07', 'observed-device', 'gad-lan-unit2'),
  seen('unit2-no-ipv4', 'unit', '7735hs-2', 'IPv4 アドレスなし', 'gad の ip -4 neigh', '2026-12-07', 'observed-device', 'gad-lan-unit2'),
  seen('unit2-ports-closed', 'unit', '7735hs-2', 'adb（5555）、SSH（22）、HTTP（80）に接続できない', 'gad から link-local へ TCP 接続', '2026-12-07', 'observed-device', 'gad-lan-unit2'),
  seen('unit2-is-7735hs', 'unit', '7735hs-2', 'Comet と LAN につないだのは 7735HS #2', 'owner の回答', '2026-12-07', 'owner-statement', 'owner-chat-20261207'),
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
  const open = blockers.filter(b => b.unitId === unitId && b.state === 'open');
  const pending = [...new Set(open.map(b => b.decisionId).filter(id => decisions.find(d => d.decisionId === id)?.state === 'pending'))];
  const action = pending.length ? 'wait-for-owner' : open.length ? 'resolve-blockers' : unit.state === 'shipped' ? 'none' : 'run-installer';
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
