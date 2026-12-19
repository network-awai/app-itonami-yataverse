const design = 'https://www.figma.com/design/umqCqP5KSjLWh9fhCI1HaN';
const launcherRevision = '3e0e4f1955992788768547ae2c4115537bc957a6';
const wizardRevision = '1d158e23847b5d9f9523ce6cfc51df2b0c54f6cd';
const launcherSourceDigest = 'd81c89ad4e788b7f0fd4b5791c1ed197156833705b5d2fa3b6a6fc97950aef0e';
const wizardPatchDigest = 'dff368ffd855c39239da9e3289b8951905364527e609fcd7af3db6e618cd605c';

const launcherApkDigest = 'a26a54dd2031e250b4685afad3b10de566a746e477b6e3f6115c837cdbcdad0e';
const wizardApkDigest = 'ae8af93856774ccbbcab117423cdc337fec4b29c82971fa2fce7d5e0d7b8fbab';

const checks = [
  ['left-taskbar', '左タスクバーとアプリアイコン', 'launcher3-quickstep-rail', '946-71',
    'セットアップ後の Desktop に左 224dp のレールが表示される。実アプリのアイコンをクリックすると起動し、アクセシビリティ名を取得できる。',
    'ItonamiTaskbar の Figma トークン、LauncherActivityInfo.getBadgedIcon、Quickstep アプリ一覧を固定 Launcher3 に照合。', launcherRevision],
  ['window-move-resize', 'ウィンドウの移動とリサイズ', 'launcher3-quickstep-workspace', '946-71',
    '設定と電卓を開き、タイトルバーのドラッグで移動し、端のドラッグでリサイズできる。操作前後のタスク ID と境界を採取する。',
    'アイコン起動時に右側の freeform 初期位置を指定。移動とリサイズは Android WindowManager Shell の操作。', launcherRevision],
  ['fullscreen-overlap', '全幅時の重なりと復帰', 'launcher3-quickstep-workspace', '946-215',
    '全画面と全幅 freeform の両方でアプリ操作への左レール重なりが 0px。デスクトップへ戻るとレールが再表示される。',
    'タスク変更リスナーで fullscreen と左右端に達する freeform を判定。', launcherRevision],
  ['overview-resume', '履歴からの復帰', 'launcher3-quickstep-navigation', '946-144',
    '電卓の入力を残して履歴を開き、同じタスク ID のカードへ戻る。入力値と復帰後のウィンドウ状態を照合する。',
    '左レールの履歴を Quickstep のタスクバーナビゲーションに接続。', launcherRevision],
  ['setupwizard-three-button', 'SetupWizard の3ボタン設定', 'setupwizard-navigation_settings', null,
    '初回セットアップの PC ナビゲーションで3ボタンを選択済みにし、完了後に戻る・ホーム・履歴をマウスで操作できる。',
    'Generic_x86_64 で3ボタン RRO が存在する場合に表示を切り替え、Upstream の NAVIGATION_OPTION_KEY に保存。', wizardRevision],
] as const;

const vmRunId = 'buildhost/awai-4244-native-N3A38x/vm-qa';
const vmChecks: Record<(typeof checks)[number][0], { vmStatus: string; vmEvidence: string }> = {
  'left-taskbar': {
    vmStatus: 'pass',
    vmEvidence: '左レールに実アプリアイコン3個。設定アイコンで右側に設定を起動。All Apps の一覧と検索から電卓を起動できた。グリッドの電卓アイコンを直接クリックした試行では一覧が閉じ、電卓の表示を確認できなかった。23-home.png、24-settings.png、29-apps.png、34-calculator-from-home.png、48-calculator-search-open.png。',
  },
  'window-move-resize': {
    vmStatus: 'pass',
    vmEvidence: '1920×1080 で設定の右下をドラッグして縮小し、タイトルバーをドラッグして右下に移動。画面座標で位置と大きさの変化を確認。27-settings-resized.png、28-settings-moved.png。',
  },
  'fullscreen-overlap': {
    vmStatus: 'fail',
    vmEvidence: '通常のフルスクリーンでは設定の左端が見え、ホームへ戻るとレールが再表示。デスクトップの最大化では左レールが残り、設定の検索欄・メニュー左端を覆う。25-settings-maximized.png、43-fullscreen-open.png、44-rail-returns.png。',
  },
  'overview-resume': {
    vmStatus: 'partial',
    vmEvidence: '左レールの Open apps から設定を開き直し Internet 画面を保持。電卓では右下の履歴から戻り入力値 5 を保持。タスク ID は取得していない。35-settings-internet.png、36-recents.png、37-settings-resumed.png、49-calculator-value.png、50-calculator-recents.png、51-calculator-resumed.png。',
  },
  'setupwizard-three-button': {
    vmStatus: 'fail',
    vmEvidence: '候補 APK は SetupWizardActivity と WizardManager で android:colorPrimary (0x01010433) を解決できずクラッシュ。3ボタン選択画面への到達は未確認。対照の旧 SetupWizard では手動で3ボタンを選び、ホーム表示を確認。21-navigation-control.png、23-home.png、45-candidate-setupwizard-crash.png、45-candidate-setupwizard-serial.log。',
  },
};

export const nativeAcceptanceRecords = checks.map(
  ([checkId, name, nativeDesignBindingId, node, expected, sourceEvidence, revision]) => ({
    checkId, name, nativeDesignBindingId, expected,
    target: '7735HS / LineageOS Mainline Generic',
    observedOn: '2026-12-04 JST',
    vmRunId,
    vmEnvironment: revision === wizardRevision
      ? 'ビルドホスト QEMU/KVM、既存 VirtIO ベース、Generic_x86_64 を設定、候補 APK 2本を組み込み。'
      : 'ビルドホスト QEMU/KVM、既存 VirtIO ベース、Generic_x86_64 を設定、候補 Launcher とベース版 SetupWizard。',
    ...vmChecks[checkId],
    ...(node ? { figmaUrl: `${design}?node-id=${node}` } : {}),
    sourceEvidence: `${sourceEvidence} 固定ソース ${revision} に差分を適用し逆適用チェックを通過。SHA-256 ${revision === wizardRevision ? wizardPatchDigest : launcherSourceDigest}`,
    apkStatus: 'development-apk-verified',
    apkSha256: revision === wizardRevision ? wizardApkDigest : launcherApkDigest,
    physicalStatus: 'blocked',
    blocker: '署名ホストとビルドホストの ADB に対象端末が未接続。稼働中のビルド指紋と APK の署名互換性が未確認。',
  }),
);
