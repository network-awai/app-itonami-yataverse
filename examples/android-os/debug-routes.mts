// Two ways to observe the 7735HS shipment device while it fails to boot, as
// activity networks. Durations are working time in seconds. Waiting for an
// owner approval or a physical action is not part of a duration: it is the
// gate on the activity, counted separately.
export const debugRouteSourceId = '7735hs-debug-route-comparison-20261205';

export const debugRouteSources = [{
  sourceId: debugRouteSourceId, label: '7735HS 実機デバッグ経路の比較（Comet 経由と 21mbp 直結）',
  publisher: 'Awai Network', revision: 'release-evidence', reviewedOn: '2026-12-05',
  url: 'https://linear.app/kotobalabs/issue/AWAI-3612#comment-746fd2e3-7ef0-4e35-99d4-9d992db37326',
}];

export type DebugRouteId = 'comet' | 'direct';
// setup: done once to get the first reading. cycle: repeated for every candidate image.
export type DebugRoutePhase = 'setup' | 'cycle';
// measured: timed on this device or host. estimated: a planning figure, not an observation.
export type DebugRouteBasis = 'measured' | 'estimated';

type Activity = readonly [
  activityId: string, routeId: DebugRouteId, phase: DebugRoutePhase, label: string,
  optimisticSec: number, expectedSec: number, pessimisticSec: number, basis: DebugRouteBasis,
  gateResource: string, note: string, requires: readonly string[],
];

const min = 60;
export const noGate = 'none';

const activities: readonly Activity[] = [
  // Comet: read the device console through the KVM video. The device image is not changed.
  ['comet-open-session', 'comet', 'setup', 'Chrome で Comet の映像を開く',
    1 * min, 2 * min, 5 * min, 'estimated', 'comet-session',
    'Chrome 拡張の接続が要る。12月5日は接続に手戻りがあった。', []],
  ['comet-capture-loop', 'comet', 'setup', 'ループ中の画面を原寸で連続採取',
    20, 20, 60, 'measured', '',
    '1920x1080 を毎秒6枚、20秒で121枚を採取済み。', ['comet-open-session']],
  ['comet-read-loop', 'comet', 'setup', 'OCR で行を復元し、最初に落ちるサービスを読む',
    3 * min, 8 * min, 20 * min, 'estimated', '',
    'OCR の誤読があるので、複数フレームで同じ行を突き合わせる。', ['comet-capture-loop']],
  ['comet-reboot', 'comet', 'setup', 'Comet から再起動を送る',
    30, 1 * min, 3 * min, 'estimated', 'device-power',
    '電源操作。再起動の合図から映像が戻るまで。', ['comet-open-session']],
  ['comet-capture-boot', 'comet', 'setup', '起動直後から GPU ファームウェア待ちの後までを採取',
    150, 180, 240, 'estimated', '',
    'GPU ファームウェアの直接読取りで約61秒ずつ待つ記録がある。その後まで撮る。', ['comet-reboot']],
  ['comet-read-boot', 'comet', 'setup', 'hardware_detect と [drm] の行を読む',
    5 * min, 12 * min, 30 * min, 'estimated', '',
    '行が画面を流れ切ると読めない。その場合は再起動からやり直す。', ['comet-capture-boot']],
  ['comet-update-scenarios', 'comet', 'setup', 'シナリオを確定・除外に更新',
    10 * min, 20 * min, 40 * min, 'estimated', '',
    '', ['comet-read-loop', 'comet-read-boot']],
  ['comet-cycle-boot', 'comet', 'cycle', '候補を起動して画面を採取',
    150, 180, 240, 'estimated', 'comet-session', '', []],
  ['comet-cycle-read', 'comet', 'cycle', 'OCR で読む',
    5 * min, 12 * min, 30 * min, 'estimated', '', '', ['comet-cycle-boot']],

  // Direct: a diagnostic profile sends logs to 21mbp over the wired link and accepts ssh.
  ['direct-host-tool', 'direct', 'setup', '21mbp 側の配信・受信ツール',
    60 * min, 90 * min, 180 * min, 'estimated', '',
    'en8 で DHCP と HTTP/TFTP、netconsole の UDP、ログの TCP を受ける。', []],
  ['direct-early-netconsole', 'direct', 'setup', 'NIC と netconsole を vendor ramdisk へ移す',
    30 * min, 60 * min, 120 * min, 'estimated', '',
    'r8169 と netconsole は vendor_dlkm のモジュール。第1段 init で読み込む。', []],
  ['direct-early-sshd', 'direct', 'setup', 'early-init の sshd サービスと sepolicy をビルド',
    120 * min, 240 * min, 480 * min, 'estimated', '',
    'ソースビルドが要る。ビルド時間は未計測。', []],
  ['direct-log-push', 'direct', 'setup', 'logcat と tombstone の自動送信サービス',
    30 * min, 60 * min, 120 * min, 'estimated', '',
    '', []],
  ['direct-repack', 'direct', 'setup', '診断イメージを組み直して検証鍵で署名',
    15 * min, 30 * min, 60 * min, 'estimated', '',
    '', ['direct-early-netconsole', 'direct-early-sshd', 'direct-log-push']],
  ['direct-vm-proof', 'direct', 'setup', 'VM でログ受信と ssh を確認',
    30 * min, 45 * min, 90 * min, 'estimated', '',
    'VM の NIC は実機と違う。受信の仕組みだけを確かめる。', ['direct-host-tool', 'direct-repack']],
  ['direct-lab-efi', 'direct', 'setup', '実機用の lab EFI を作る',
    30 * min, 45 * min, 90 * min, 'estimated', 'owner-decision',
    '診断イメージの署名経路は Jun さんの判断。', []],
  ['direct-sign-lab-efi', 'direct', 'setup', 'lab EFI に db 署名',
    5 * min, 10 * min, 20 * min, 'estimated', 'uefi-db-key',
    '', ['direct-lab-efi']],
  ['direct-enable-pxe', 'direct', 'setup', 'BIOS で PXE を有効にする',
    5 * min, 15 * min, 30 * min, 'estimated', 'comet-session',
    'ファームウェアが Secure Boot 有効のまま PXE で EFI を読めるかは未確認。', []],
  ['direct-write-image', 'direct', 'setup', '署名済み Recovery から診断イメージを NVMe に書く',
    10 * min, 20 * min, 40 * min, 'estimated', 'comet-session',
    '有線取得から照合結果の受信まで36秒の記録がある。準備と読戻しを含めた見積り。', ['direct-vm-proof']],
  ['direct-first-boot', 'direct', 'setup', 'PXE で起動し、21mbp でログを受ける',
    3 * min, 5 * min, 15 * min, 'estimated', 'device-power',
    '', ['direct-sign-lab-efi', 'direct-enable-pxe', 'direct-write-image']],
  ['direct-read-logs', 'direct', 'setup', 'ログと ssh で描画経路と最初の異常終了を読む',
    2 * min, 5 * min, 15 * min, 'estimated', '',
    '', ['direct-first-boot']],
  ['direct-update-scenarios', 'direct', 'setup', 'シナリオを確定・除外に更新',
    10 * min, 20 * min, 40 * min, 'estimated', '',
    '', ['direct-read-logs']],
  ['direct-cycle-push', 'direct', 'cycle', '候補を ssh か PXE で送って再起動',
    3 * min, 8 * min, 20 * min, 'estimated', '', '', []],
  ['direct-cycle-read', 'direct', 'cycle', '届いたログを読む',
    1 * min, 3 * min, 10 * min, 'estimated', '', '', ['direct-cycle-push']],
];

export const debugRouteActivities = activities.map(([activityId, routeId, phase, label, optimisticSec, expectedSec,
  pessimisticSec, basis, gateResource, note]) => ({
  // The store rejects empty strings, so an activity without a gate or a note says so.
  activityId, routeId, phase, label, optimisticSec, expectedSec, pessimisticSec, basis,
  gateResource: gateResource || noGate, note: note || '補足なし',
  sourceId: debugRouteSourceId,
}));

export const debugRouteDependencies = activities.flatMap(([activityId, , , , , , , , , , requires]) =>
  requires.map(prerequisiteId => ({ dependencyId: `${activityId}-after-${prerequisiteId}`, activityId, prerequisiteId })));

// Which open question each route can answer on the shipment device.
type Coverage = readonly [question: string, label: string, comet: 'yes' | 'partial' | 'no', direct: 'yes' | 'partial' | 'no', reason: string];

const coverage: readonly Coverage[] = [
  ['graphics-selection', 'hardware_detect が選んだ描画経路', 'yes', 'yes',
    'hardware_detect はカーネルログに書く。画面にもログにも出る。'],
  ['first-exit', '最初に落ちるサービスとシグナル', 'yes', 'yes',
    'init の行はカーネルコンソールに出る。'],
  ['amdgpu-timing', 'amdgpu の登録と検出の前後', 'partial', 'yes',
    '画面では行が流れ切ると失う。ログは全行が残る。'],
  ['abort-message', 'surfaceflinger の abort メッセージ', 'no', 'yes',
    'abort の理由は logcat と tombstone にしか出ない。VM ではメモリダンプで読んだ。'],
  ['gm-path-detail', 'GPU 経路で mapper の先に起きること', 'no', 'yes',
    'logcat、getprop、シェルが要る。'],
  ['product-image-as-is', '出荷イメージそのものの挙動', 'yes', 'no',
    '直結は診断プロファイルのイメージを起動する。出荷イメージの合否は別に確認する。'],
];

export const debugRouteCoverage = coverage.flatMap(([question, label, comet, direct, reason]) => [
  { coverageId: `comet-${question}`, routeId: 'comet', question, label, answer: comet, reason, sourceId: debugRouteSourceId },
  { coverageId: `direct-${question}`, routeId: 'direct', question, label, answer: direct, reason, sourceId: debugRouteSourceId },
]);

export type CpmActivity = { activityId: string; routeId: string; phase: string; gateResource: string } & Record<Estimate, number>;
export type Estimate = 'optimisticSec' | 'expectedSec' | 'pessimisticSec';

// Critical path over one route and phase. Pure: no I/O.
export function criticalPath(
  rows: readonly CpmActivity[], dependencies: readonly { activityId: string; prerequisiteId: string }[],
  routeId: string, phase: string, estimate: Estimate = 'expectedSec',
) {
  const nodes = rows.filter(row => row.routeId === routeId && row.phase === phase);
  const ids = new Set(nodes.map(row => row.activityId));
  const before = new Map(nodes.map(row => [row.activityId, [] as string[]]));
  const after = new Map(nodes.map(row => [row.activityId, [] as string[]]));
  for (const edge of dependencies) {
    if (!ids.has(edge.activityId)) continue;
    if (!ids.has(edge.prerequisiteId)) throw new Error(`${edge.activityId} depends on ${edge.prerequisiteId} outside ${routeId}/${phase}`);
    before.get(edge.activityId)!.push(edge.prerequisiteId);
    after.get(edge.prerequisiteId)!.push(edge.activityId);
  }
  const duration = new Map(nodes.map(row => [row.activityId, row[estimate]]));
  const order: string[] = [];
  const pending = new Map(nodes.map(row => [row.activityId, before.get(row.activityId)!.length]));
  const ready = nodes.filter(row => pending.get(row.activityId) === 0).map(row => row.activityId);
  while (ready.length) {
    const id = ready.shift()!;
    order.push(id);
    for (const next of after.get(id)!) {
      pending.set(next, pending.get(next)! - 1);
      if (pending.get(next) === 0) ready.push(next);
    }
  }
  if (order.length !== nodes.length) throw new Error(`${routeId}/${phase} has a dependency cycle`);
  const earliestStart = new Map<string, number>();
  const earliestFinish = new Map<string, number>();
  for (const id of order) {
    const start = Math.max(0, ...before.get(id)!.map(previous => earliestFinish.get(previous)!));
    earliestStart.set(id, start);
    earliestFinish.set(id, start + duration.get(id)!);
  }
  const total = Math.max(0, ...earliestFinish.values());
  const latestFinish = new Map<string, number>();
  for (const id of [...order].reverse()) {
    const finish = Math.min(total, ...after.get(id)!.map(next => latestFinish.get(next)! - duration.get(next)!));
    latestFinish.set(id, finish);
  }
  const activities = order.map(id => {
    const slack = latestFinish.get(id)! - earliestFinish.get(id)!;
    return {
      activityId: id, duration: duration.get(id)!, earliestStart: earliestStart.get(id)!, earliestFinish: earliestFinish.get(id)!,
      latestStart: latestFinish.get(id)! - duration.get(id)!, latestFinish: latestFinish.get(id)!, slack, critical: slack === 0,
    };
  });
  const gated = (row: CpmActivity) => row.gateResource !== '' && row.gateResource !== noGate;
  const gates = [...new Set(nodes.filter(gated).map(row => row.gateResource))].sort();
  const criticalGates = [...new Set(nodes.filter(row => gated(row)
    && activities.find(activity => activity.activityId === row.activityId)!.critical).map(row => row.gateResource))].sort();
  return {
    routeId, phase, estimate, total, activities,
    critical: activities.filter(activity => activity.critical).map(activity => activity.activityId),
    gates, criticalGates,
  };
}
