// Shipment gate for the 7735HS under the owner's premise of 2026-12-06: "as long as OTA works, the device can be
// updated remotely". Each gap is put in one class. Only what an update cannot repair, and the update path itself,
// has to be closed before the device leaves. The states of the OTA checks are read from ota-policy.mts, so this
// file follows that record instead of copying it.
import { securityChecks } from './ota-policy.mts';

export const shipmentGateObservedOn = '2026-12-18';

export type GateClass = 'before-ship' | 'before-first-update' | 'ota-later' | 'lab-only';
export type GateReason = 'ota-path' | 'reach-feed' | 'not-ota-changeable' | 'keeps-ota-working' | 'remote-fixable' | 'lab';

export type GateItem = {
  itemId: string;
  label: string;
  gateClass: GateClass;
  reason: GateReason;
  // The OTA checks that close this item. It is closed when every one of them is device-verified.
  otaChecks: string[];
  // Used when there is no OTA check behind the item.
  closed: boolean;
  basis: 'observed-device' | 'observed-vm' | 'read-from-code' | 'inferred';
  note: string;
  tracking: string[];
  needsOwner: boolean;
};

const item = (
  itemId: string, label: string, gateClass: GateClass, reason: GateReason, basis: GateItem['basis'], note: string,
  tracking: string[], more: Partial<Pick<GateItem, 'otaChecks' | 'closed' | 'needsOwner'>> = {},
): GateItem => ({ itemId, label, gateClass, reason, basis, note, tracking, otaChecks: [], closed: false, needsOwner: false, ...more });

export const gateItems: GateItem[] = [
  // The update path itself.
  item('ota-applies', '製品鍵で署名した OTA が入り、スロットが切り替わり、検証起動が green', 'before-ship', 'ota-path', 'observed-device',
    '118 → 119 → 120 を実機で適用した。', ['AWAI-3612', 'AWAI-4296'], { otaChecks: ['ota-apply', 'verified-boot'] }),
  item('ota-rejects-bad', '署名なし、別の鍵、改ざん、古い版を受け付けない', 'before-ship', 'ota-path', 'observed-device',
    'Updater の取り込みの検査で拒否した。2026-12-18 に 1796450132 で再試験し、改ざんした ZIP も拒否した。', ['AWAI-4296'],
    { otaChecks: ['reject-unsigned', 'reject-wrong-key', 'reject-tampered', 'accept-product-signed', 'reject-downgrade'] }),
  item('ota-survives-reboot', '更新の途中で再起動しても、前の版で起動し、更新をやり直せる', 'before-ship', 'ota-path', 'observed-device',
    '46% で再起動し、前のスロットで起動。Install を押し直すと再開して成功した。', ['AWAI-4296'], { otaChecks: ['interrupted-update'] }),
  item('ota-from-feed', '配信元（ota.awai.network）から更新を見つけ、取得して入る', 'before-ship', 'ota-path', 'observed-device',
    '2026-12-06 に pilot の配信元へ 1 件を公開し、実機の Updater が見つけて公開の URL から取得、1796450122 で起動した。取得と適用の開始は人が押した。',
    ['AWAI-3064', 'AWAI-4304'], { otaChecks: ['feed-install'] }),
  item('ota-reaches-user', '利用者が何もしなくても更新が入る、または更新があることが利用者に伝わる', 'before-ship', 'ota-path', 'read-from-code',
    '自動メンテナンスは既定でオフ、通知なし、中断後の自動再開なし。このまま出すと、利用者が Updater を自分で開かない限り最初の更新が入らない。owner 決定 2026-12-06: 既定をオンにし、通知も出す。patch は awai-os#679（AWAI-4306、updater-pc-default-on.patch）で main に入った。Kotlin のコンパイルは Gradle で通った（2026-12-06）。Android のビルドと実機での確認はまだで、出荷候補のビルドで確かめる。ラボの実機は設定でオンにし、確認間隔を Day にした（同日）。',
    ['AWAI-4295'], { otaChecks: ['feed-auto-install', 'auto-resume'] }),
  item('ota-bad-build-falls-back', '起動しない更新を配っても前のスロットに戻る', 'before-ship', 'ota-path', 'observed-device',
    '2026-12-18 に実機で確認: 製品鍵で署名した、Android の起動完了に届かない 1796450135 を入れると、GBL が 3 回の失敗の後に前のスロット（1796450134）で起動した。人の操作は要らなかった。',
    ['AWAI-4296'], { otaChecks: ['boot-fallback'] }),
  item('ota-survives-power-loss', '更新の途中で電源が落ちても、更新できる状態に戻る', 'before-ship', 'ota-path', 'observed-device',
    '2026-12-18 に実機で確認: 適用中に owner が電源ケーブルを抜くと、前のスロットで起動し、Install を押し直すと 25% から再開して成功した。KVM で要った reset_status は要らなかった。再開は人が押すまで始まらない（auto-resume、ota-reaches-user で追う）。',
    ['AWAI-4296'], { otaChecks: ['power-loss-update'] }),
  // Reaching the feed from a device as it leaves.
  item('fresh-device-reaches-feed', '初期化した端末が、初期設定と Wi-Fi 接続だけで配信元に届き、更新が入る', 'before-ship', 'reach-feed', 'inferred',
    '今の実機はラボの設定（無線 adb、手で入れた app、切り替えた Wi-Fi）が残っている。rfkill unblock が user ビルドで実行されない件も、初期化した端末で Wi-Fi が使えることを見て閉じる。未実行。',
    ['AWAI-3612']),
  item('factory-reset-safe', '利用者が Settings から初期化しても起動不能にならない', 'before-ship', 'keeps-ota-working', 'observed-device',
    '2026-12-06 に 1796450122 の実機で Settings の「Erase all data」を実行すると、GBL が recovery の起動モードで panic（UnificationError(SecurityViolation)）し、再起動を繰り返した。wipe は走らず、自力では戻らない。復旧には USB の Recovery、有線 LAN、手作業の電源入れ直しが要った。起動しない端末には OTA も届かない。原因（2026-12-06 に gad の VM で再現）: 製品の GBL が recovery の起動を拒否し（SecurityViolation）、BCB の boot-recovery が消えずに残る。BCB を消すと通常起動に戻り、/data も残る。misc だけを消す Recovery を awai-os#689 で入れ、VM で確認した。実機では未実行。製品側の修正（GBL か初期化の入口）は未着手。',
    ['AWAI-4308', 'AWAI-4307']),
  // What an update cannot change.
  item('firmware-secure-boot', 'UEFI の Secure Boot と鍵の登録', 'before-ship', 'not-ota-changeable', 'observed-device',
    '実機は Secure Boot disabled、Setup Mode、PK 未登録（shipment-data の physical-firmware-setup-readback）。ファームウェアの設定は OTA で変えられない。owner 決定 2026-12-06: 今回の出荷は Secure Boot 無効のまま出す。2026-12-07 に置き換え: factory V4 の GBL が Setup Mode と無効を拒否するため、製品 UEFI 鍵を登録して Secure Boot を有効にする（owner の選択 1）。以後の出荷は本出荷として扱う。7735HS #2 で登録と有効化を済ませ、GBL と AVB（green）は通った。残り（dbx による失効、BIOS の管理者パスワード、工場での BIOS の項目、署名済みのインストーラー、UEFI 鍵の台帳、kernel 以降の起動）は secure-boot.mts の sbShipReadiness で追う。',
    ['AWAI-3612', 'AWAI-4316']),
  item('userdata-size', '/data の大きさ（今は 16 GiB）', 'before-ship', 'not-ota-changeable', 'read-from-code',
    '9B と画像一式で 12.3 GB を使う。OTA では広げられない（2026-12-06 に確認）: OTA が書くのは boot・system・system_dlkm・vbmeta・vendor・vendor_boot・vendor_dlkm だけで、区画表と userdata には触れない（実機の ro.product.ab_ota_partitions）。userdata（p13、16 GiB ちょうど）の直後に awai_boot_state（p14）が置かれていて、その場では伸ばせない（Recovery の root-install-nvme.sh が検査する配置）。起動時に区画と ext4 を広げる仕組みは awai-os に無い。一方、内蔵 SSD は 256 GB で、使っているのは先頭の約 28.8 GiB、残り約 209 GiB は未割り当て。出荷前の入れ直しで大きくする余地はある。そのためには区画の配置と、16 GiB 固定の factory イメージを流し込む Recovery の手順を変える必要があり、未着手。awai-pc-install.py は既定で残り全部を userdata にする設計だが、今の Recovery の経路では使っていない。owner 決定 2026-12-06: 32 GiB を未割り当ての予備に残し、残りを全部 /data にする（256 GB の SSD で約 177 GiB）。予備は将来の区画の追加用で、ハイバネーション（メモリ 23.8 GB）やモデルの同梱も入る大きさ。使うには区画を作り直す仕組みが別に要る。固定区画（12 GiB、A/B で 1 面 6 GiB）の今の使用は 1 面あたり約 1.7 GiB。区画の配置と Recovery の手順の変更は未着手で、この項目は実機で確認するまで開いたまま。',
    ['AWAI-4285'], {}),
  item('factory-install', '出荷する個体に製品イメージを入れ直し、ラボの状態を残さない', 'before-ship', 'not-ota-changeable', 'inferred',
    '内蔵 NVMe の上書きは 2026-12-03 に承認済み（factory-install-policy）。入れ直した後に配信元から最新の版を取らせれば、それが配信の受入にもなる。',
    ['AWAI-3612']),
  // What keeps the update path alive after the first update.
  item('build-keeps-updater', '次のビルドにも OTA の patch と検査が必ず入る', 'before-first-update', 'keeps-ota-working', 'read-from-code',
    'Generic のビルド手順に自動メンテナンスの patch が固定されていない。patch の抜けた版を配ると、その端末は次から更新を取れなくなる。',
    ['AWAI-4297'], { otaChecks: ['build-path-pins'] }),
  item('rollback-index-enforced', '起動時に巻き戻し番号を強制する', 'before-first-update', 'keeps-ota-working', 'read-from-code',
    '古い版の拒否は Updater と update_engine が行う。起動時の照合は未実装。', ['AWAI-3612'], { otaChecks: ['rollback-index'] }),
  // Remote-fixable: these ride on an update after shipment.
  item('feed-integrity', '配信情報の署名、manifest の端末側検証、URL の SHA-256', 'ota-later', 'remote-fixable', 'read-from-code',
    '更新の中身は payload の署名で守られている。配信情報の改ざんでできるのは更新を止めることまで。Updater の更新で直せる。',
    ['AWAI-4294'], { otaChecks: ['feed-signature', 'manifest-on-device', 'package-url-digest'] }),
  item('itonami-crash', 'Itonami が起動直後に落ちる（gralloc が標準出力を閉じる）', 'ota-later', 'remote-fixable', 'observed-device',
    '1796450121（libgralloc_gm.so の binary patch）を OTA で適用した実機で、Itonami が起動して Sign In 画面を出す（2026-12-06）。awai-os#671 を当てた source build への置き換えは残る。', ['AWAI-4299'], { closed: true }),
  item('ota-same-build-not-offered', '入っているのと同じ版の ZIP に Install を出さない', 'ota-later', 'remote-fixable', 'observed-device',
    '手動の取り込みだけの話で、自動の経路は新しい版だけを選ぶ。Updater の変更なので次の更新で直せる（この分類は AWAI-4299 の作業での読みで、gate の持ち主が見直す）。', ['AWAI-4295'],
    { otaChecks: ['same-build-install'] }),
  item('itonami-signin-off', 'Itonami のサインイン連携を外し、Android 本体の認証を使う', 'ota-later', 'remote-fixable', 'read-from-code',
    'ソースは awai-os#672。APK は未ビルド。', ['AWAI-4300']),
  item('murakumo-and-models', 'Murakumo とテキスト・画像のモデルが端末に入る', 'ota-later', 'remote-fixable', 'observed-device',
    'イメージにも Store のカタログにも無い。system の app は OTA、モデルは /data への取得。', ['AWAI-4285']),
  item('awai-home-drive', 'Awai Home と Awai Drive が端末に入る', 'ota-later', 'remote-fixable', 'observed-device',
    '実機に無い。', ['AWAI-4285']),
  item('default-browser', '標準ブラウザ（Brave）', 'ota-later', 'remote-fixable', 'read-from-code',
    'Brave の配布条件は未確認で、製品ビルドには入れない設定のまま。確認が取れてから OTA か Store で入れる。', ['AWAI-4285'], { needsOwner: true }),
  item('branding-and-store-key', 'LineageOS の表記、Store の「開発用の署名鍵」の表示', 'ota-later', 'remote-fixable', 'observed-device',
    '出荷時点では画面に残る。OTA で直せる。', ['AWAI-3612']),
  item('device-polish', '外部メディア、起動後のコンソール文字、WebView の WebGPU、起動ログのエラー、有線 LAN の扱い', 'ota-later', 'remote-fixable', 'observed-device',
    'device-debug-access の findings のうち fixCarrier が ota のもの。', ['AWAI-3612']),
  item('lab-access', '有線 adb、Comet への大きいイメージの取り込み、ラボの回線', 'lab-only', 'lab', 'observed-device',
    '出荷する端末には関係しない。', ['AWAI-3612']),
];

export function isClosed(gateItem: GateItem): boolean {
  if (gateItem.otaChecks.length === 0) return gateItem.closed;
  return gateItem.otaChecks.every(checkId => securityChecks.find(check => check.checkId === checkId)?.state === 'device-verified');
}

export const openItems = (gateClass: GateClass) => gateItems.filter(gateItem => gateItem.gateClass === gateClass && !isClosed(gateItem));

export type ShipDecision = { decision: 'ship' | 'hold'; blockers: string[]; ownerDecisions: string[]; deferred: string[] };

// Ship only when nothing is open in 'before-ship'. Items of the other classes never block shipment.
export function shipDecision(): ShipDecision {
  const blockers = openItems('before-ship');
  return {
    decision: blockers.length === 0 ? 'ship' : 'hold',
    blockers: blockers.map(gateItem => gateItem.itemId),
    ownerDecisions: blockers.filter(gateItem => gateItem.needsOwner).map(gateItem => gateItem.itemId),
    deferred: [...openItems('before-first-update'), ...openItems('ota-later')].map(gateItem => gateItem.itemId),
  };
}

// The path to shipment. Minutes are estimates, not measurements; an owner decision takes 0 minutes of work and
// stays 'blocked' until it is given.
export type GateTask = {
  taskId: string;
  label: string;
  dependsOn: string[];
  minutes: number;
  state: 'done' | 'pending' | 'blocked';
  closes: string[];
  note: string;
};

export const gatePath: GateTask[] = [
  { taskId: 'decide-pilot-feed', label: 'オーナー: ラボの 1 台に向けて配信元へ 1 件を公開してよいか', dependsOn: [], minutes: 0, state: 'done', closes: [],
    note: 'AWAI-3064。2026-12-06 に承認。顧客向けの公開とは別に、pilot の 1 台だけに出す。' },
  { taskId: 'decide-auto-update', label: 'オーナー: 自動メンテナンスを既定でオンにするか、通知にするか', dependsOn: [], minutes: 0, state: 'done', closes: [],
    note: 'AWAI-4295。2026-12-06 に決定: 既定をオンにし、通知も出す。' },
  { taskId: 'decide-firmware-and-data', label: 'オーナー: /data の大きさ', dependsOn: [], minutes: 0, state: 'done',
    closes: ['userdata-size'], note: 'OTA で変えられない件。2026-12-06 に決定済み: Secure Boot は今回は無効のまま、/data は 32 GiB の予備を残して残り全部。大きい /data を作る手順の実装と実機確認は未着手（見積もりなし）。owner 追加決定（同日）: 時間がかかるなら次回出荷からでよい。' },
  { taskId: 'build-ship-candidate', label: '出荷候補をビルドして署名（自動更新の既定、gralloc の修正、OTA の patch の固定）', dependsOn: ['decide-auto-update'],
    minutes: 200, state: 'pending', closes: ['build-keeps-updater'], note: 'ビルド 180 分と委譲署名 20 分の見積もり。フルビルドの実測は無い。自動メンテナンスの既定オンと更新の通知（owner 決定 2026-12-06）の patch は awai-os#679 で入った。Gradle でのコンパイルは通っている。Android のビルド（soong）ではこのビルドが最初になる。 委譲署名が扱うのは vbmeta と OTA の payload・whole-file だけ（awai-os android/release-signing/delegated/README.md）。Updater の APK が変わるこのビルドは OS の APK 署名（sign_target_files_apks、owner の Keychain）が要り、委譲の対象外。1796450117〜122 は APK を変えない組み直しだったので要らなかった。このため、このビルドの署名は owner の承認なしには進まない（コードと文書から読んだ内容で、実行しての確認はしていない）。' },
  { taskId: 'publish-pilot', label: 'pilot の配信元へ最初の 1 件を公開し、実機が配信元から取得して入れる（操作は人）', dependsOn: ['decide-pilot-feed'], minutes: 30,
    state: 'done', closes: ['ota-from-feed'], note: 'AWAI-4304。1796450121 → 1796450122。' },
  { taskId: 'feed-update-on-device', label: '出荷候補を配信元に載せ、実機が自分で取得して入れ、再起動する', dependsOn: ['publish-pilot', 'build-ship-candidate'], minutes: 90, state: 'pending',
    closes: ['ota-reaches-user'], note: '公開 30 分と待ち 60 分の見積もり。画面を消し、電源につないだ状態で、定期確認の時刻まで待つ。' },
  { taskId: 'bad-build-fallback', label: '起動しない版を実機に入れ、前のスロットに戻ることを見る', dependsOn: [], minutes: 120, state: 'done',
    closes: ['ota-bad-build-falls-back'], note: '2026-12-18、AWAI-4296。出荷候補ではなく 132 から作った試験用の 1796450135 で確かめた。戻りを決める GBL と起動状態の区画は OTA で変わらないので、出荷候補でも同じと読む（推定）。' },
  { taskId: 'power-loss', label: '更新の途中で電源を切り、復旧を見る', dependsOn: [], minutes: 40, state: 'done',
    closes: ['ota-survives-power-loss'], note: '2026-12-18、AWAI-4296。owner が電源ケーブルを抜いた。配信元からではなく Updater のローカル更新で 1796450132 を入れる途中で切った。' },
  { taskId: 'fix-factory-reset', label: '初期化で起動不能になる件を直すか、初期化の入口を塞ぎ、実機で見る', dependsOn: [], minutes: 0, state: 'pending',
    closes: ['factory-reset-safe'], note: 'AWAI-4308。原因は特定済み（GBL が recovery の起動を拒否）。押した後の復旧手段（misc だけを消す Recovery、awai-os#689）は VM で確認済み。製品側の修正の見積もりは無い（minutes の 0 は「不明」で、所要 0 分の意味ではない）。候補: GBL が recovery 指定を消して通常起動する、Settings の初期化の入口を無効にする、init_fatal_reboot_target=recovery を外す。' },
  { taskId: 'secure-boot-ship-controls', label: 'Secure Boot 有効の出荷に要る制御をそろえ、実機で見る（secure-boot.mts の sbShipReadiness）', dependsOn: [], minutes: 0, state: 'pending',
    closes: ['firmware-secure-boot'], note: 'AWAI-4316。7735HS #2 で鍵の登録と有効化は済み。残りは kernel 以降の起動、dbx の失効か db の作り直し、BIOS の管理者パスワード、工場での BIOS の項目、署名済みのインストーラー、UEFI 鍵の台帳。見積もりは無い（minutes の 0 は「不明」）。' },
  { taskId: 'fresh-device-acceptance', label: '製品イメージを入れ直し、初期設定と Wi-Fi だけで配信元から最新の版が入ることを見る',
    dependsOn: ['bad-build-fallback', 'power-loss', 'decide-firmware-and-data', 'feed-update-on-device'], minutes: 90, state: 'pending',
    closes: ['fresh-device-reaches-feed', 'factory-install'], note: 'ラボの状態（モデル、無線 adb のペアリング）は消える。2026-12-06 に実機を Recovery v12 で工場の 1796450117 に書き直し、初期設定画面で起動した（Comet の画面で確認）。pilot の配信元には 1796450117 → 1796450123 を載せた（awai-os#685）。初期設定後に更新が入るかは未実行。' },
];

export function gateCriticalPath(): { minutes: number; taskIds: string[]; waitingOnOwner: string[] } {
  const byId = new Map(gatePath.map(task => [task.taskId, task]));
  const best = new Map<string, { minutes: number; taskIds: string[] }>();
  const visit = (taskId: string): { minutes: number; taskIds: string[] } => {
    const known = best.get(taskId);
    if (known) return known;
    const task = byId.get(taskId)!;
    // On a tie the later dependency wins, so a zero-minute owner decision stays on the path.
    const before = task.dependsOn.map(visit).reduce((a, b) => (b.minutes >= a.minutes ? b : a), { minutes: 0, taskIds: [] as string[] });
    const result = task.state === 'done' ? before : { minutes: before.minutes + task.minutes, taskIds: [...before.taskIds, taskId] };
    best.set(taskId, result);
    return result;
  };
  const longest = gatePath.map(task => visit(task.taskId)).reduce((a, b) => (b.minutes >= a.minutes ? b : a));
  return { ...longest, waitingOnOwner: gatePath.filter(task => task.state === 'blocked').map(task => task.taskId) };
}
