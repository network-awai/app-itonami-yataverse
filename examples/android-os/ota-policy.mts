// 7735HS: what the OTA path does today, which protections are shown where, and what a
// semi-forced update still needs. Device values were first read on 2026-12-06 (build 1796450120); the negative and
// recovery tests of AWAI-4296 were run again on 2026-12-18 from build 1796450132, and the readings below are from
// after them (1796450134, slot _a). Code was read from network-awai/awai-os origin/main 2b0a75c3.
// shipment-data.mts reads otaPolicySources and otaPolicyCheckpoints, so every check is a row of the
// shipment record. The policy, the readings and the delegation state are read from this file only.
// The rows needed the shipment snapshot ceiling raised from 1 MiB to 2 MiB (owner decision 2026-12-06, AWAI-4301).

export const otaPolicySourceId = 'awai-7735hs-ota-policy-20261206';

export const otaPolicySources = [{
  sourceId: otaPolicySourceId,
  label: '7735HS の OTA の現状・安全対策・半強制 OTA の不足（1796450120、2026-12-06）',
  url: 'https://linear.app/kotobalabs/issue/AWAI-4293',
  publisher: 'Awai Network',
  revision: 'issue',
  reviewedOn: '2026-12-06',
  tracker: 'AWAI-4293',
}];

// Where a statement comes from. A VM result is not a device result, and a read of source is neither.
export type Basis = 'observed-device' | 'observed-vm' | 'read-from-code' | 'inferred';
// device-verified: seen on the 7735HS with the product-signed image.
// vm-verified: seen under KVM on the virtio device with test keys, never on the 7735HS.
// configured: present in the build or host tooling, behaviour not exercised.
export type CheckState = 'device-verified' | 'vm-verified' | 'configured' | 'unverified' | 'missing';

export type Reading = { key: string; value: string; basis: Basis; evidence: string };

export const deviceReadings: Reading[] = [
  { key: 'ro.build.version.incremental', value: '1796450134', basis: 'observed-device', evidence: 'adb shell getprop。2026-12-18、起動しない版からの戻りの試験の後。134 は 132 に、実行されない vendor init の行を足した試験用の版' },
  { key: 'ro.boot.slot_suffix', value: '_a', basis: 'observed-device', evidence: 'adb shell getprop。2026-12-18 は 132（_b）→ 134（_a）→ 135（_b、起動しない）→ 自動で _a に戻った' },
  { key: 'ro.build.type', value: 'user', basis: 'observed-device', evidence: 'adb shell getprop' },
  { key: 'ro.boot.verifiedbootstate', value: 'green', basis: 'observed-device', evidence: 'adb shell getprop' },
  { key: 'ro.boot.vbmeta.device_state', value: 'locked', basis: 'observed-device', evidence: 'adb shell getprop' },
  { key: 'ro.boot.veritymode', value: 'enforcing', basis: 'observed-device', evidence: 'adb shell getprop' },
  { key: 'ro.ota.allow_downgrade', value: '(unset)', basis: 'observed-device', evidence: 'adb shell getprop' },
  { key: 'lineage.updater.uri', value: '(unset)', basis: 'observed-device', evidence: 'adb shell getprop。APK に埋めた配信先が使われる' },
  { key: 'otacerts', value: '/system/etc/security/otacerts.zip がある', basis: 'observed-device', evidence: 'adb shell ls' },
  { key: 'updater-feed-url', value: '自前の OTA 配信元（URL は載せない）', basis: 'observed-device',
    evidence: '実機の Updater.apk（sha256 e5dbaf03af3e0aa9…）の文字列。download.lineageos.org は画面用のリンクとして残る' },
  { key: 'updater-awai-classes', value: 'PcMaintenance、PcPackagePolicy、automatic_pc_maintenance がある', basis: 'observed-device',
    evidence: '実機の Updater.apk の classes.dex' },
  { key: 'feed-answer', value: 'HTTP 200。1796450121 には 1 件（1796450122、type UNOFFICIAL、version 24.0）。1796450119、1796450120、1796450122 には []', basis: 'observed-device',
    evidence: '2026-12-06 07:39 UTC に /v1/pc/pilot/Generic_x86_64/{build}/builds.json を取得。Worker の version 281261e0、awai-os 81f10179' },
];

// What the Updater does today when automatic maintenance is switched on.
export type Behaviour = { topic: string; today: string; basis: Basis; evidence: string };

export const automaticMaintenance: Behaviour[] = [
  { topic: '既定値', today: 'オフ。定期確認とストリーミング更新の両方がオンのときだけ切り替えられる。', basis: 'read-from-code',
    evidence: 'awai-os android/desktop/pc-ab-device/patches/updater-pc-maintenance.patch:239-249' },
  { topic: '対象の端末', today: 'A/B で、device が virtio_x86_64 または Generic_x86_64。7735HS は対象。', basis: 'read-from-code',
    evidence: 'updater-generic-auto-maintenance.patch:9-12。実機の APK に PcPackagePolicy がある' },
  { topic: '動く条件', today: '画面が消えている、初期設定が済んでいる、従量制でない検証済みの回線、外部電源（または電池なし）。', basis: 'read-from-code',
    evidence: 'updater-pc-maintenance.patch:160-179' },
  { topic: '取得と書き込み', today: '配信情報のうち現在のビルドより新しいものを 1 つ選び、裏のスロットへストリーミングで書く。', basis: 'read-from-code',
    evidence: 'updater-pc-maintenance.patch:195-221' },
  { topic: '再起動', today: '書き込みが済み、同じ配信がまだ出ていて、画面が消えているときだけ自動で再起動する。約 20 分後から倍々の間隔で 6 回試す。', basis: 'read-from-code',
    evidence: 'updater-pc-maintenance.patch:61-74,301-330' },
  { topic: '通知・延期・期限', today: '無い。常に使われている PC は再起動されない。', basis: 'read-from-code',
    evidence: 'patch 全体に該当するコードが無い' },
  { topic: '配信の取り下げ', today: '配信情報が空になると、まだ取得を始めていない配信を消す。', basis: 'read-from-code',
    evidence: 'updater-empty-feed-withdrawal.patch:6-18' },
  { topic: '必須・最低版', today: '無い。配信情報にも署名付き manifest にも項目が無い。', basis: 'read-from-code',
    evidence: 'updater-feed.py:359-370、android/release-signing/manifest.mjs:70-113' },
];

export type Check = {
  checkId: string;
  label: string;
  state: CheckState;
  basis: Basis;
  result: string;
  evidence: string;
  // Follow-up that would raise the state; empty when nothing is left to do.
  tracker: string;
  // Day of the latest observation; 2026-12-06 when absent.
  observedOn?: string;
};

export const securityChecks: Check[] = [
  { checkId: 'verified-boot', label: '検証起動（AVB）で起動している', state: 'device-verified', basis: 'observed-device',
    result: 'green、locked、enforcing。', evidence: 'deviceReadings', tracker: '' },
  { checkId: 'ota-apply', label: '製品鍵で署名した全体 OTA が入り、スロットが切り替わる', state: 'device-verified', basis: 'observed-device',
    result: '1796450118（_a）→ 1796450119（_b）→ 1796450120（_a）。無線 adb で ZIP を渡し、Updater のローカル更新で適用した。120 は委譲署名（AWAI-4298）で署名し、update_engine が otacerts で payload の署名を検証した。',
    evidence: 'AWAI-3612、AWAI-4296。logcat 05:34 Verified correct signature 1 out of 1 signatures', tracker: '' },
  { checkId: 'feed-install', label: '配信情報から更新を見つけ、公開の URL から取得して入る（操作は人）', state: 'device-verified', basis: 'observed-device',
    result: 'pilot の配信元に 1796450121 向けの 1 件を公開。Updater の Check for updates で見つかり、Install で update_engine が GitHub の公開 URL から streaming で取得、payload の署名を検証して kSuccess（約 70 秒）。再起動後は 1796450122、_b、green、locked。',
    evidence: '2026-12-06 07:40〜07:48 UTC。logcat: initial url https://github.com/network-awai/awai-os/releases/download/awai-meiji-7735hs-1796450122-os-ota/456b9d25….zip、Verified correct signature 1 out of 1 signatures、Update successfully applied。AWAI-4304', tracker: '' },
  { checkId: 'feed-auto-install', label: '配信情報から自動で取得して入る', state: 'unverified', basis: 'observed-device',
    result: '自動メンテナンスをオンにした実機で、配信に 1 件が出た後に画面を消して 5 分待ったが始まらなかった。定期確認（Check every: Day）の時刻を待つ仕組みと読めるが、自動の取得・適用・再起動は一度も観測していない。',
    evidence: '2026-12-06 07:40〜07:45 UTC。mWakefulness=Dozing、外部電源、Wi-Fi。update_engine のログなし。AWAI-4304。2026-12-18 の AWAI-4296 の試験 6（pilot への 1 件の公開と無人の適用の観察）は、リリース manifest の鍵の参照が無く、未実行のまま', tracker: 'AWAI-4295' },
  { checkId: 'reject-unsigned', label: '署名の無い ZIP を受け付けない', state: 'device-verified', basis: 'observed-device',
    result: 'Updater の取り込みで拒否。UpdateImporter: Verification failed, file has been deleted。スロットは _b のまま。2026-12-18 に 1796450132 で再試験し、同じく拒否（_b、green のまま）。',
    evidence: '2026-12-06、4648 バイトの試験用 ZIP（sha256 9ea80c266481e0fd…）。logcat 04:42:38。2026-12-18: 727 バイトの OTA の形の ZIP（sha256 deb2418b…、post-timestamp 1796450199）、logcat 12:22:50', tracker: '', observedOn: '2026-12-18' },
  { checkId: 'reject-wrong-key', label: '別の鍵で署名した ZIP を受け付けない（Updater の全体署名の検査）', state: 'device-verified', basis: 'observed-device',
    result: '使い捨ての RSA-4096 の鍵で正しい形式の全体署名を付けた ZIP を、取り込みで拒否。UpdateImporter: Verification failed。',
    evidence: '2026-12-06、6634 バイトの試験用 ZIP（sha256 d3ce5f270ef792bd…）。logcat 04:43:23。鍵は作成後に削除。2026-12-18 に 1796450132 で再試験: 2738 バイト（sha256 0eac780e…）、logcat 12:23:41 で拒否', tracker: '', observedOn: '2026-12-18' },
  { checkId: 'reject-tampered', label: '製品鍵の署名の後で 1 バイト変えた ZIP を受け付けない', state: 'device-verified', basis: 'observed-device',
    result: '署名済みの 1796450132 全体 OTA の 1 バイト（offset 659474175）を変えた ZIP を、取り込みで拒否。UpdateImporter: Verification failed。スロットは _b のまま。',
    evidence: '2026-12-18、sha256 12929f53…9071。logcat 12:32:33', tracker: '', observedOn: '2026-12-18' },
  { checkId: 'accept-product-signed', label: '製品鍵で署名した ZIP は取り込みの検査を通る（対照）', state: 'device-verified', basis: 'observed-device',
    result: '署名済みの 1796450118 全体 OTA は「Update imported」になった。拒否が署名の有無と鍵で決まっていることの対照。',
    evidence: '2026-12-06、1252649258 バイト（sha256 738417fd0ea8d772…）。2026-12-18 は署名済みの 1796450131（sha256 2ffd5412…）と 1796450132（sha256 0c046f97…）が取り込みを通った', tracker: '', observedOn: '2026-12-18' },
  { checkId: 'reject-downgrade', label: '古い版を入れさせない（Updater の検査）', state: 'device-verified', basis: 'observed-device',
    result: '取り込んだ 1796450118（post-timestamp 1796450118 < ro.build.date.utc 1796450119）は「This build is older than the installed system and cannot be applied.」と表示され、インストールの操作が出ない。',
    evidence: '2026-12-06。前回の更新の残りを消してから取り込み直し、表示がこの ZIP のものであることを確かめた。2026-12-18 に 1796450132 の実機へ署名済みの 1796450131 を取り込み、同じ表示（「このビルドはインストールされているシステムよりも古いため適用できません」）で削除の操作だけが出た', tracker: '', observedOn: '2026-12-18' },
  { checkId: 'same-build-install', label: '入っているのと同じ版の ZIP に Install を出さない', state: 'missing', basis: 'observed-device',
    result: '実機と同じ版の署名済み ZIP を取り込むと Install の操作が出る。古い版は止めるが、同じ版は止めない。自動の経路は新しい版だけを選ぶので、手動の取り込みだけの話。',
    evidence: '2026-12-06 の Updater の画面。AWAI-4296 の進行表。2026-12-18 にも 1796450132 の実機で 132 の ZIP に Install が出て、裏のスロットへの適用まで進んだ', tracker: 'AWAI-4295', observedOn: '2026-12-18' },
  { checkId: 'engine-payload-key', label: 'update_engine が別の鍵の payload を拒否する', state: 'vm-verified', basis: 'observed-vm',
    result: 'kDownloadPayloadPubKeyVerificationError。スロットは変わらない。拒否は裏のスロットへ書いた後（78 秒）。実機では Updater の検査が先に止めるので、この段には届かない。',
    evidence: 'awai-os android/desktop/ota-reference-check/evidence/ota-reference-kvm-20261119.json T3、pc-ab-device/evidence/ota-rejection-kvm-20261120.json',
    tracker: 'AWAI-4296' },
  { checkId: 'engine-timestamp', label: 'update_engine が古い payload を拒否する', state: 'vm-verified', basis: 'observed-vm',
    result: 'ro.ota.allow_downgrade が無いと kPayloadTimestampError。実機は値が無いことまで確認。user ビルドでは update_engine を直接呼べない（update_engine_client は shell から使えない）。',
    evidence: 'ota-reference-kvm-20261119.json T5、ota-rejection-kvm-20261120.json。deviceReadings の ro.ota.allow_downgrade',
    tracker: 'AWAI-4296' },
  { checkId: 'boot-fallback', label: '新しいスロットが起動しないとき前のスロットに戻る', state: 'device-verified', basis: 'observed-device',
    result: '製品鍵で署名した 1796450135（init の最初で端末をリセットし、Android の起動完了に届かない版）を Updater で _b に入れ、adb reboot。86 秒（通常の再起動は約 31 秒）の後、人の操作なしに _a（1796450134）で起動、green、locked、35 秒で起動成功の印。GBL の再試行回数（3 回）の経路。user ビルドでは回数そのものは読めないので、根拠は起動したスロットと時間。KVM でも同じ GBL で 3 回の失敗の後に戻ることを確かめた。',
    evidence: '2026-12-18 15:27〜15:29 UTC。logcat: 135 の Verified correct signature と Update successfully applied（15:28:04）、戻った起動で Checkpoint: Marked slot as booted successfully（15:29:34）と update_engine の Clearing update complete marker。ラボの KVM（factory イメージ、実機と同じ GBL）で再試行 X、XX、XXX の後に active=a。最初の 134 は vendor init に行を置いたため vendor_init の制限で実行されず、普通に起動した（試験の誤り）。Ctrl+Alt+Del を連打した 12-18 の前の試験は、起動の早い時期の押下が効いたか確かめられず、結論なし',
    tracker: '', observedOn: '2026-12-18' },
  { checkId: 'interrupted-update', label: '更新の途中で再起動しても復旧する', state: 'device-verified', basis: 'observed-device',
    result: '120 の適用を 46% で adb reboot して止めた。35 秒で前のスロット（_b、119、green）で起動。Updater は自動では再開せず、Install を押し直すと update_engine が 51% から再開して kSuccess。再起動後は _a、120、green、locked。KVM で出た kNewRootfsVerificationError は出なかった。',
    evidence: '2026-12-06 05:32〜05:36 UTC。logcat: type: resume、Resuming after 495/967 operations (51%)、FilesystemVerifierAction kSuccess', tracker: '' },
  { checkId: 'power-loss-update', label: '更新の途中で電源が落ちても復旧する', state: 'device-verified', basis: 'observed-device',
    result: '1796450132 の適用中（22%）に owner が電源ケーブルを抜いて挿し直した。前のスロット（_a、132、green、locked）で起動し、起動成功の印は 18.5 秒。Updater は自動では再開せず、Install を押すと update_engine が 25% から再開して署名を検証し、kSuccess。再起動後は _b、132、green、locked。KVM で出た kNewRootfsVerificationError は出なかった。',
    evidence: '2026-12-18 13:35 UTC ごろ電源断。logcat: type: resume、Resuming after 258/1014 operations (25%)、Update successfully applied 13:39:40。最初の試行は適用の完了後に電源が切れたので数えない。KVM の結果は awai-os android/desktop/ota-reference-check/evidence/ota-reference-kvm-20261119.json T7、T7b',
    tracker: '', observedOn: '2026-12-18' },
  { checkId: 'auto-resume', label: '中断した更新を Updater が自分で再開する', state: 'missing', basis: 'observed-device',
    result: '再起動後の Updater は「Download completed」に戻り、人が Install を押すまで何もしない。無人の更新では止まったままになる。',
    evidence: '2026-12-06 05:33 UTC の Updater の画面。2026-12-18 の電源断の後も同じで、Install を押すまで再開しなかった', tracker: 'AWAI-4295', observedOn: '2026-12-18' },
  { checkId: 'rollback-index', label: '起動時に巻き戻し番号（AVB rollback index）を強制する', state: 'configured', basis: 'read-from-code',
    result: 'ビルドは番号が無いと止まり、公開時に番号が下がらないことを検査する。起動時に保護された保存先と照合する仕組みは文書だけで未実装。',
    evidence: 'awai-os android/desktop/mainline-generic/ab/boot-image-board.mk:31、updater-feed.py:484-490、ab/boot-packaging.md:36-52',
    tracker: 'AWAI-3612' },
  { checkId: 'feed-signature', label: '配信情報の署名を端末で検証する', state: 'missing', basis: 'read-from-code',
    result: 'HTTPS だけ。builds.json に署名は無く、証明書の固定も無い。更新そのものは update_engine が payload の署名で守る。',
    evidence: 'awai-os deploy/ota-feed/README.md:3-5,109-112', tracker: 'AWAI-4294' },
  { checkId: 'manifest-on-device', label: 'Ed25519 のリリース manifest を端末で検証する', state: 'missing', basis: 'read-from-code',
    result: '検証は公開時のホスト側だけ。', evidence: 'awai-os deploy/ota-feed/scripts/publish-index.py:58-67', tracker: 'AWAI-4294' },
  { checkId: 'package-url-digest', label: '自前の配信元のパッケージ URL にも SHA-256 の一致を求める', state: 'missing', basis: 'read-from-code',
    result: 'GitHub の URL はファイル名が SHA-256。自前の配信元の URL には求めていない。',
    evidence: 'updater-pc-maintenance.patch:373-402', tracker: 'AWAI-4294' },
  { checkId: 'build-path-pins', label: 'Generic のビルド手順に OTA の patch と検査が固定されている', state: 'missing', basis: 'read-from-code',
    result: 'updater-generic-auto-maintenance.patch が未固定。古い版を止める vendor の patch と verify-target-files は Generic の手順に無い。',
    evidence: 'awai-os android/desktop/manifest/manifest-inputs.sha256:18-20、pc-ab-device/apply.sh:97-108', tracker: 'AWAI-4297' },
];

// Proposed semi-forced policy. Nothing here is implemented; values marked ownerDecision are proposals.
export type PolicyRule = {
  ruleId: string;
  label: string;
  proposal: string;
  implemented: boolean;
  ownerDecision: boolean;
  dependsOn: string[];
  tracker: string;
};

export const semiForcedPolicy: PolicyRule[] = [
  { ruleId: 'auto-check-download', label: '確認と裏のスロットへの書き込みは自動',
    proposal: '自動メンテナンスを既定でオンにする。使用中でも裏のスロットへ書く（A/B なので作業は止まらない）。従量制の回線では書かない。',
    implemented: false, ownerDecision: true, dependsOn: [], tracker: 'AWAI-4295' },
  { ruleId: 'deferrable-reboot', label: '再起動は期限まで延期できる',
    proposal: '準備ができたら「今すぐ再起動」「あとで」を出す。通常の更新は 7 日、安全上の重要な更新は 72 時間で期限。画面が消えていれば期限前でも再起動する（今の動作）。',
    implemented: false, ownerDecision: true, dependsOn: ['signed-policy-fields'], tracker: 'AWAI-4295' },
  { ruleId: 'deadline-reboot', label: '期限を過ぎたら再起動する',
    proposal: '期限の 1 時間前と 10 分前に警告し、期限で再起動する。再起動を止める設定は置かない。',
    implemented: false, ownerDecision: true, dependsOn: ['deferrable-reboot'], tracker: 'AWAI-4295' },
  { ruleId: 'signed-policy-fields', label: '最低版・期限・必須は署名付きで届ける',
    proposal: '配信情報に Ed25519 の署名を付け、端末が公開鍵で検証する。検証できない配信情報は捨てる。必須や期限を署名の無い項目にはしない。',
    implemented: false, ownerDecision: true, dependsOn: [], tracker: 'AWAI-4294' },
  { ruleId: 'minimum-version', label: '最低版より古い端末への案内',
    proposal: '最低版より古い端末は、更新の画面を前面に出す。ネットワークや Store は止めない（止めると更新も取れなくなる）。',
    implemented: false, ownerDecision: true, dependsOn: ['signed-policy-fields'], tracker: 'AWAI-4294' },
  { ruleId: 'staged-rollout', label: '段階配信',
    proposal: '端末ごとの乱数で 5% → 25% → 100% に広げ、起動失敗の戻りが出たら配信を取り下げる（取り下げは今もできる）。',
    implemented: false, ownerDecision: true, dependsOn: ['signed-policy-fields'], tracker: 'AWAI-2982' },
  { ruleId: 'no-downgrade', label: '古い版は入れない',
    proposal: 'user ビルドだけを出荷する。ラボ用の userdebug にも古い版を止める patch を当てる。',
    implemented: true, ownerDecision: false, dependsOn: [], tracker: 'AWAI-4297' },
];

export type OwnerDecision = { decisionId: string; question: string; recommended: string; tracker: string };

export const ownerDecisions: OwnerDecision[] = [
  { decisionId: 'manifest-signing', question: 'Ed25519 のリリース manifest 署名を配信情報に使うか', recommended: '使う。半強制の前提。', tracker: 'AWAI-4294' },
  { decisionId: 'manifest-key-delegation', question: 'Ed25519 の manifest 鍵を委譲署名（AWAI-4298）に入れるか',
    recommended: '入れない。配信の公開は顧客の端末に届くので、公開ごとに owner が署名する。', tracker: 'AWAI-4294' },
  { decisionId: 'default-on', question: '自動メンテナンスを既定でオンにするか', recommended: 'オン。初回設定で説明を出す。', tracker: 'AWAI-4295' },
  { decisionId: 'deadlines', question: '延期できる期間', recommended: '通常 7 日、重要 72 時間。', tracker: 'AWAI-4295' },
  { decisionId: 'feed-publish', question: '顧客向けの配信を公開するか（現在 0 件）', recommended: '実機の負のテスト（AWAI-4296）の後。', tracker: 'AWAI-3064' },
  { decisionId: 'device-negative-tests', question: '実機で再起動を伴う負のテストを行う時間帯', recommended: '実機を使う他の作業が止まっているとき。', tracker: 'AWAI-4296' },
];

// Signing without the owner at the keyboard (AWAI-4298). The tool is awai-os
// android/release-signing/delegated/delegated-sign.py; the owner's one-time setup activates it.
export type DelegationState = 'delegated-tooling-ready' | 'owner-approval-each-time';

export const signingDelegation = {
  tracker: 'AWAI-4298',
  // The owner completed the one-time setup on 2026-12-06. How the keys are held is not recorded here.
  ownerSetupDone: true,
  firstUse: '試験用 digest 2 個（台帳 1〜2 行目）の後、1796450120 の vbmeta、payload 2 個、全体署名（台帳 3〜6 行目）に承認の画面なしで署名した。実機はこの OTA を受け入れ、検証起動 green で起動した。',
  mechanism: '委譲用の鍵だけを読める読み取り専用の資格情報。保管の詳細はここに載せない。',
  keys: [
    { keyId: 'ota-release', uses: ['ota-payload', 'ota-whole-file'], state: 'delegated-tooling-ready' as DelegationState,
      note: 'OTA の payload と全体署名。' },
    { keyId: 'avb-release', uses: ['vbmeta'], state: 'delegated-tooling-ready' as DelegationState,
      note: '最上位の vbmeta。owner が委譲用に鍵を写したときだけ使える。' },
    { keyId: 'release-manifest', uses: ['feed-manifest'], state: 'owner-approval-each-time' as DelegationState,
      note: 'Ed25519。配信情報の公開に使うことは 2026-12-06 に承認。初代の鍵は見つからず、release-2026-12 を発行して最初の manifest に署名した（AWAI-4304）。' },
    { keyId: 'uefi-pk', uses: ['secure-boot'], state: 'owner-approval-each-time' as DelegationState,
      note: '委譲しない。' },
  ],
  rules: [
    '許可した鍵と用途だけ。使えるのは owner が委譲用に写した鍵だけ',
    '鍵ごとに、署名済みのビルド番号より古いものは拒否',
    'Linear の issue を指定',
    '24 時間で 12 回まで',
    '同じ digest は 1 回だけ',
    'STOP ファイルで停止',
    '台帳の行を書いてから署名を出す。行は前の行のハッシュでつながる',
  ],
  notCovered: ['顧客向けの配信の公開', '実機への適用の判断'],
  limits: [
    '規則は呼び出す側のプロセスで動くので、トークンを持つプロセスを止める境界ではない',
    '境界は資格情報の範囲、利用記録、取り消し',
  ],
};

// A new OTA needs a vbmeta signature as well, so unattended signing covers a build only when
// every key that build needs is delegated and the owner setup is done.
export const unattendedSigningFor = (keyIds: string[]) => signingDelegation.ownerSetupDone
  && keyIds.every(keyId => signingDelegation.keys.find(key => key.keyId === keyId)?.state === 'delegated-tooling-ready');

// Places where a document disagrees with what the device or the code shows.
export const documentMismatches = [
  { document: 'awai-os android/desktop/mainline-generic/7735hs-nvme-handoff.md:15',
    says: '実機は単一スロット、テスト鍵、OTA 未実施',
    observed: 'A/B のスロット _b、製品鍵、検証起動 green、OTA 1 回（deviceReadings）', tracker: 'AWAI-4297' },
  { document: 'awai-os android/desktop/ota-reference-check/README.md:7',
    says: 'lineage_Generic_x86_64 は AB_OTA_UPDATER := false で update_engine が無い',
    observed: '出荷した Generic の A/B 候補は update_engine で OTA を適用した（securityChecks の ota-apply）', tracker: 'AWAI-4297' },
];

// OTA packages signed for the 7735HS line and what happened to them. Nothing is published to customers.
export const signedReleases = [{
  build: '1796450120',
  file: 'Awai-Meiji-7735HS-1796450120-full.zip',
  bytes: 1252649214,
  sha256: 'b7956ce70c1dbb1e2c74a89c83c42d4786d3fd1aa3b8bef899d10006b922de59',
  vbmetaSha256: 'b764c297c76e03100def903ae7986bc83b972205e8fe473c943cf07456b7e44c',
  signing: '委譲署名。台帳 3〜6 行目（vbmeta、payload 2 個、全体署名）',
  appliedOnDevice: true,
  publishedToCustomers: false,
  tracker: 'AWAI-4296',
}, {
  build: '1796450122',
  file: '456b9d25a24d6ec72ada8f4b3c7e2cbd02ba9eeea17804ac9d70660064b86461.zip',
  bytes: 1252649234,
  sha256: '456b9d25a24d6ec72ada8f4b3c7e2cbd02ba9eeea17804ac9d70660064b86461',
  vbmetaSha256: '8a66e9d16f25ab4ce41e062df600d39857c7b435f5229bde6027a7d380583c21',
  signing: '委譲署名。台帳 7〜10 行目。manifest は release-2026-12 で署名',
  appliedOnDevice: true,
  // Offered on the pilot feed to build 1796450121 only, as a public pre-release asset. Not a customer release.
  publishedToCustomers: false,
  tracker: 'AWAI-4304',
}, {
  build: '1796450133',
  file: 'Awai-Meiji-7735HS-1796450133-full.zip',
  bytes: 1318947877,
  sha256: '6bf97f6295635a186302593c375c6163fce36804a76753cd06d7da7d369d8f58',
  vbmetaSha256: '',
  signing: '委譲署名。台帳 57〜60 行目。132 から版と日付だけを変えた。AWAI-4296 の試験 6（pilot）用で、manifest は未署名',
  appliedOnDevice: false,
  publishedToCustomers: false,
  tracker: 'AWAI-4296',
}, {
  build: '1796450134',
  file: 'Awai-Meiji-7735HS-1796450134-full.zip',
  bytes: 1318948397,
  sha256: 'b74b0c72b369b68317a822c03361963f593a1670bcf09da8fe913172312f62f9',
  vbmetaSha256: '',
  signing: '委譲署名。台帳 61〜64 行目。起動を止める行を vendor init に置いた試験用の版。行は vendor_init の制限で実行されず、普通に起動した。ZIP は削除済み、どの配信にも載せていない。実機には入ったまま',
  appliedOnDevice: true,
  publishedToCustomers: false,
  tracker: 'AWAI-4296',
}, {
  build: '1796450135',
  file: 'Awai-Meiji-7735HS-1796450135-full.zip',
  bytes: 1318946147,
  sha256: 'cdedba7c1b1d3e06b2731ed51b3760a8d3604fe62c7163d98ebc73277f95c812',
  vbmetaSha256: '',
  signing: '委譲署名。台帳 65〜68 行目。system の init の最初で端末をリセットし、起動しない試験用の版。ZIP は削除済み、どの配信にも載せていない',
  appliedOnDevice: true,
  publishedToCustomers: false,
  tracker: 'AWAI-4296',
}];

export const checksIn = (state: CheckState) => securityChecks.filter(check => check.state === state);

// A semi-forced update is ready only when every rule is implemented and every protection
// it relies on has been seen on the device.
export const semiForcedBlockers = () => [
  ...semiForcedPolicy.filter(rule => !rule.implemented).map(rule => `policy:${rule.ruleId}`),
  ...securityChecks.filter(check => check.state !== 'device-verified').map(check => `check:${check.checkId}`),
];

export const semiForcedReady = () => semiForcedBlockers().length === 0;

// The checks as rows of the shipment record (AndroidShipmentCheckpoint). The device column is
// derived from the state, so a VM result can never read as a device result there.
const deviceColumn: Record<CheckState, string> = {
  'device-verified': '7735HS の実機で確認',
  'vm-verified': 'KVM で確認。7735HS の実機は未確認',
  configured: 'ビルドとホスト側の設定のみ。実機の動作は未確認',
  unverified: '実機で未確認',
  missing: '未実装',
};

export const otaPolicyCheckpoints = securityChecks.map(check => ({
  checkpointId: `ota-check-${check.checkId}`,
  group: 'ota',
  label: check.label,
  subject: 'Awai OS Meiji 7735HS',
  observedOn: check.observedOn ?? '2026-12-06',
  artifact: check.result,
  publication: check.tracker ? `残作業 ${check.tracker}` : '残作業なし',
  device: deviceColumn[check.state],
  sourceId: otaPolicySourceId,
}));
