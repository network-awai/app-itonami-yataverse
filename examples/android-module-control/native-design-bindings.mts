const figma = 'https://www.figma.com/design/umqCqP5KSjLWh9fhCI1HaN';
const wizard = 'https://github.com/LineageOS/android_packages_apps_SetupWizard/blob/1d158e23847b5d9f9523ce6cfc51df2b0c54f6cd/app/src/main/AndroidManifest.xml';
const launcher = 'https://github.com/LineageOS/android_packages_apps_Launcher3/tree/3e0e4f1955992788768547ae2c4115537bc957a6/quickstep';
const awai = 'https://github.com/network-awai/awai-os/blob/e982688c87c1b25fcbbc880ebed9eca493975526/android/desktop/mainline-generic';
const welcomePatch = awai + '/patches/setupwizard-awai-desktop-welcome.patch';
const taskbarPatch = awai + '/patches/launcher3-itonami-taskbar.patch';
const taskbar = awai + '/itonami-launcher/ItonamiTaskbar.java';

type Change = 'inherit' | 'resource-and-layout' | 'behavior-extension' | 'rebrand-proposal';
type Binding = readonly [
  pageId: string, name: string, nativeElement: string, changeKind: Change,
  platformContract: string, designGap: string, implementationUrl?: string, figmaNodeId?: string,
];

const setupBindings = [
  ['bluetooth_setup', '入力機器の接続', '.network.BluetoothSetupActivity', 'inherit', '端末条件、ペアリング、スキップに従う。', '実機で表示される条件の接続・未接続フレームが必要。'],
  ['welcome', 'ようこそ', 'WelcomeActivity · awai_welcome_activity (w600dp) · welcome_title · start · launch_accessibility', 'resource-and-layout',
    '通常の広幅端末で Awai のリソースを使用。Start→言語とユーザー補助を既存の Activity に接続。管理対象プロファイルは既存 Welcome。', 'フレームには独立した言語行と装飾がある。実装済みの Start／ユーザー補助の操作と分け、ネイティブで対応が必要な表現を追跡する。', welcomePatch, '241:3'],
  ['locale', '言語と地域', '.locale.WelcomeLocaleActivity · .locale.LocaleActivity · ItemGroup · SectionItem', 'behavior-extension',
    '言語一覧で日本語を先頭に置き、地域モードの並びと選択処理を維持する。', 'Welcome の言語行は一覧フレームの代用にせず、言語一覧、日本語先頭、地域選択の個別フレームが必要。', welcomePatch],
  ['network_setup', 'インターネット', '.network.NetworkSetupActivity', 'inherit', '接続、失敗時の再試行、許可されるスキップを既存フローに委ねる。', '接続成功・失敗・オフラインのネイティブ状態に対応するフレームが必要。'],
  ['sim_missing', 'SIM なし', '.network.SimMissingActivity', 'inherit', 'SIM が必要な端末条件とスキップを維持する。', '表示の該当端末と非該当状態を区別する。'],
  ['datetime', '日時', '.time.DateTimeActivity', 'inherit', '日時・タイムゾーン・入力形式を既存の機能に接続する。', '自動と手動編集のフレームが必要。'],
  ['restore', 'バックアップ復元', '.backup.RestoreIntroActivity', 'inherit', '復元の提供元への遷移、戻る、スキップを維持する。', 'アカウント引き継ぎ案とは別に復元提供元と既存操作を表示する。'],
  ['location_settings', '位置情報', '.privacy.LocationSettingsActivity', 'inherit', '取得できる設定と従属項目を実際の位置情報状態に合わせる。', '共有のプライバシー案の説明と既存の位置情報トグルを区別する。'],
  ['device_specific', '端末固有の設定', '.system.DeviceSpecificActivity', 'inherit', '対応端末で提供される画面への移動、取消と戻るを維持する。', '該当端末と表示条件が特定されたときに個別フレームを対応させる。'],
  ['recovery_update', 'リカバリー更新', '.system.UpdateRecoveryActivity', 'inherit', 'SetupWizard 内の選択とスキップに従う。', 'リカバリー更新の設定画面として扱い、リカバリー本体のデザインと区別する。'],
  ['lineage_settings', 'デバイスの機能', '.settings.LineageSettingsActivity · metricsItem', 'behavior-extension',
    '診断送信は既定でオフ。利用者が選んだ値と実際の送付先を維持する。', '共有プライバシー案と区別し、実際の送信先と既定オフのフレームが必要。', welcomePatch],
  ['biometric_settings', '生体認証', '.user.BiometricActivity', 'inherit', '利用できる場合に OS の登録、取消・スキップへ接続する。', '対応・非対応と登録取消の状態を定義する。'],
  ['lockscreen_settings', '画面ロック', '.user.ScreenLockActivity', 'inherit', 'OS の入力・確認、取消、スキップ確認に委ねる。', 'PIN 解錠用 SystemUI フレームとは別に、初期設定の選択とスキップを対応させる。'],
  ['theme_settings', 'テーマ', '.settings.ThemeSettingsActivity', 'inherit', '初期設定は既存のシステム表示モードに接続する。', 'Awai の Asa・Hiru・Yoru と System 追従の選択案は Launcher のデザイン要件。SetupWizard で採用する場合は選択肢と設定の書き込み先を別途照合する。'],
  ['navigation_settings', 'ナビゲーション', '.settings.NavigationSettingsActivity', 'inherit', '既存のジェスチャー／ボタン設定と戻る・次へを維持する。', '両選択肢を既存設定に対応させたフレームが必要。'],
  ['finish', '完了', '.FinishActivity', 'rebrand-proposal', '完了処理と HOME 解決は Android の既存経路に従う。', '完了フレームの確認項目は表示案。実装では Awai のロゴ、実際の設定状態、オフライン完了を照合する。', wizard, '241:348'],
] as const satisfies readonly Binding[];

const launcherBindings = [
  ['rail', '左タスクバー', 'Launcher3QuickStep · TaskbarActivityContext · ItonamiTaskbar', 'behavior-extension',
    '表示は対象の主画面、セットアップ完了、解除済み、固定設定、デスクトップモードなどが条件。表示中のみ下部の重複ショートカットを抑える。',
    '左 224dp のレールに対応。Figma の Itonami Launcher 表記は現行フレーム名。Awai Launcher 表記と保護中の非表示を受け入れで確認する。', taskbarPatch, '940:1013'],
  ['apps', 'アプリ一覧', 'ItonamiTaskbar · LauncherApps', 'behavior-extension', '現在のプロファイルの起動可能 Activity を取得して開く。', 'Figma は「すべてのアプリ」の入口のみ。展開、空欄、フォーカス、複数プロファイルのフレームが必要。', taskbar, '940:1026'],
  ['manimani', 'Manimani の入口', 'ItonamiTaskbar · LauncherApps · 明示 Intent', 'behavior-extension', 'Itonami を起動し、条件に応じて Awai Home に接続する。会話や入力は起動先が所有する。', '左レールの入口に対応。右側の会話見本は起動先 APK の表示領域。', taskbar, '940:1024'],
  ['store', 'Store の入口', 'ItonamiTaskbar · LauncherApps · 明示 Intent', 'behavior-extension', '利用可能な Store の起動 Activity がある場合に表示する。', 'Figma の入口と実際のパッケージ・利用可否を照合する。', taskbar, '940:1028'],
  ['settings', 'Settings の入口', 'ItonamiTaskbar · Settings Intent · WindowManager', 'behavior-extension', 'Android Settings に委譲する。全画面の設定画面で操作を覆わないことが受け入れ条件。', 'Figma は入口のみ。Screen lock など全画面への遷移と復帰状態は追加フレームが必要。', taskbar, '940:1030'],
  ['workspace', 'Android のアプリ表示領域', 'ItonamiTaskbar.launch · ActivityOptions.setLaunchBounds · WindowManager', 'behavior-extension',
    '右側の freeform 初期位置を要求する。最終位置とフルスクリーンの扱いは WindowManager が決める。',
    'Figma の境界は初期配置案。全画面アプリにも Android の左インセットが予約されるという意味では使わない。', taskbar, '940:1017'],
  ['navigation', 'HOME・Recents・システム操作', 'Launcher3 HOME · Quickstep Recents · Android SystemUI navigation', 'inherit',
    '既存の HOME 解決、Recents、3ボタン／ジェスチャーを維持する。', 'Figma の左レールとは別に、既存ナビゲーションに対応する確認フレームが必要。'],
] as const satisfies readonly Binding[];

const launcherCanonicalNames: Record<string, string> = {
  rail: 'com.android.launcher3.taskbar.TaskbarActivityContext',
  apps: 'android.content.pm.LauncherApps',
  manimani: 'android.content.Intent.CATEGORY_LAUNCHER',
  store: 'android.content.Intent.CATEGORY_LAUNCHER',
  settings: 'android.provider.Settings.ACTION_SETTINGS',
  workspace: 'android.app.ActivityOptions.setLaunchBounds',
  navigation: 'android.content.Intent.CATEGORY_HOME',
};

function bind(moduleId: string, rows: readonly Binding[], upstreamUrl: string) {
  return rows.map(([pageId, name, nativeElement, changeKind, platformContract, designGap, implementationUrl, figmaNodeId]) => ({
    bindingId: `${moduleId}-${pageId}`,
    moduleId, pageId, name, nativeElement, changeKind, platformContract, designGap, upstreamUrl,
    canonicalName: moduleId === 'setupwizard'
      ? `org.lineageos.setupwizard.${nativeElement.split(' · ')[0].replace(/^\./, '')}`
      : launcherCanonicalNames[pageId],
    implementationUrl: implementationUrl ?? upstreamUrl,
    figmaNodeId: figmaNodeId ?? '',
    figmaUrl: figmaNodeId ? `${figma}?node-id=${figmaNodeId.replace(':', '-')}` : '',
    designStatus: figmaNodeId ? 'reference-with-reviewed-gap' : 'frame-needed',
  }));
}

export const nativeDesignBindings = [
  ...bind('setupwizard', setupBindings, wizard),
  ...bind('launcher3-quickstep', launcherBindings, launcher),
];
