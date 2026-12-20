const platformId = 'android-aosp';
export const desktopPlatformLayers = [
  ['launcher3-quickstep', 'Launcher3 / Quickstep', 'ホーム、アプリ一覧、Overview / Recents'],
  ['taskbar', 'Taskbar', 'アプリの起動、固定、切り替え。Quickstep 側の構成要素'],
  ['systemui', 'SystemUI', 'システムバー、通知、端末操作'],
  ['wm-shell', 'WindowManager Shell', 'デスクトップモード、ウィンドウ操作、マルチタスク'],
  ['framework', 'Android Framework', 'ディスプレイ、ウィンドウ、入力のシステム契約'],
].map(([layerId, name, responsibility]) => ({ layerId, name, responsibility, platformId }));

const inventory = [
  ['workspace', 'Workspace', 'ホーム画面'], ['hotseat', 'Hotseat', 'ホームの固定アプリ'],
  ['taskbar', 'Taskbar', 'アプリ起動・切替'], ['all-apps', 'All Apps', 'アプリ一覧'],
  ['app-drawer', 'App Drawer', 'アプリ一覧パネル'], ['overview-recents', 'Overview / Recents', '最近使用したアプリ'],
  ['widgets', 'Widgets', 'ホームウィジェット'], ['widget-picker', 'Widget Picker', 'ウィジェット選択'],
  ['app-folder', 'App Folder', 'アプリフォルダ'], ['search-bar', 'Search Bar', 'アプリ等の検索'],
  ['smartspace', 'Smartspace', 'コンテキスト情報'], ['app-shortcuts', 'App Shortcuts', '長押しメニュー'],
  ['app-predictions', 'App Predictions', 'アプリの起動予測'], ['app-pairs', 'App Pairs', 'アプリの組み合わせ起動'],
  ['quick-switch', 'Quick Switch', 'アプリの高速切り替え'], ['launcher-settings', 'Launcher Settings', 'ホーム画面設定'],
  ['status-bar', 'Status Bar', '時刻・通信・バッテリー'], ['navigation-bar', 'Navigation Bar', 'OS ナビゲーション'],
  ['gesture-handle', 'Gesture Handle', 'ジェスチャーナビゲーション'], ['notification-shade', 'Notification Shade', '通知パネル'],
  ['quick-settings', 'Quick Settings', 'システム設定パネル'], ['quick-settings-tiles', 'Quick Settings Tiles', '設定タイル'],
  ['keyguard', 'Keyguard', 'ロック画面'], ['always-on-display', 'Always-on Display', '常時表示'],
  ['power-menu', 'Power Menu', '電源メニュー'], ['volume-panel', 'Volume Panel', '音量調整'],
  ['media-controls', 'Media Controls', 'メディア操作'], ['screenshot-ui', 'Screenshot UI', 'スクリーンショット操作'],
  ['screen-recording-ui', 'Screen Recording UI', '画面録画'], ['privacy-indicators', 'Privacy Indicators', 'カメラ・マイク使用表示'],
  ['clipboard-overlay', 'Clipboard Overlay', 'コピー内容のプレビュー'], ['accessibility-menu', 'Accessibility Menu', 'アクセシビリティ操作'],
  ['biometric-ui', 'Biometric UI', '生体認証'], ['user-switcher', 'User Switcher', 'ユーザー切り替え'],
  ['keyboard-shortcut-helper', 'Keyboard Shortcut Helper', 'キーボードショートカット一覧'], ['internet-panel', 'Internet Panel', 'ネットワーク切り替え'],
  ['desktop-windowing', 'Desktop Windowing', 'デスクトップウィンドウ管理'], ['freeform-window', 'Freeform Window', '自由配置'],
  ['window-decoration', 'Window Decoration', 'ウィンドウ装飾'], ['caption-bar', 'Caption Bar', 'ウィンドウタイトルバー'],
  ['split-screen', 'Split Screen', '画面分割'], ['split-divider', 'Split Divider', '分割境界の操作'],
  ['picture-in-picture', 'Picture-in-Picture', '小型フローティング画面'], ['bubbles', 'Bubbles', 'フローティングアプリ'],
  ['drag-and-drop', 'Drag and Drop', 'ドラッグ＆ドロップ'], ['window-snap-tiling', 'Window Snap / Tiling', 'ウィンドウ整列'],
  ['one-handed-mode', 'One-handed Mode', '片手操作'], ['desktop-wallpaper-activity', 'Desktop Wallpaper Activity', 'デスクトップ背景管理'],
  ['external-display', 'External Display', '外部ディスプレイ'], ['multi-window', 'Multi-window', 'マルチウィンドウ'],
  ['input-devices', 'Input Devices', 'キーボード、マウスなどの入力'],
] as const;

type Evidence = readonly [status: string, note: string, designBindingId?: string];
const evidence: Readonly<Record<string, Evidence>> = {
  workspace: ['vm-observed', '3ボタンで Awai Home への復帰を VM で確認。Workspace の全操作は未検証。', 'launcher3-quickstep-navigation'],
  hotseat: ['source-change', '#623 は左レール表示中の下部の重複ショートカットを抑える。'],
  taskbar: ['vm-observed', '左レールとアプリ起動を VM で確認。製品 APK の収録と全幅画面での復帰は未確認。', 'launcher3-quickstep-rail'],
  'all-apps': ['vm-observed', '左レールの入口を確認。ネイティブの一覧とすべての入力法は未受入。', 'launcher3-quickstep-apps'],
  'overview-recents': ['vm-observed', '3ボタンの Recents から電卓の結果を保持したまま戻れた。', 'launcher3-quickstep-navigation'],
  smartspace: ['provider-unverified', '提供元と製品ビルドへの収録を確認する。'],
  'navigation-bar': ['pc-design', 'PC は3ボタンとする方針。旧 VM で操作確認済み、製品の既定値は未受入。', 'setupwizard-navigation_settings'],
  'gesture-handle': ['out-of-pc-flow', 'PC の初期設定ではジェスチャーを選ばせない。'],
  'desktop-windowing': ['vm-observed', 'Desktop の Recents と Settings・Calculator の表示を確認。移動・リサイズは未受入。', 'launcher3-quickstep-workspace'],
  'freeform-window': ['source-and-vm', 'Launcher が右側を初期位置として要求。実タスクの bounds と全画面専用アプリは未受入。', 'launcher3-quickstep-workspace'],
  'caption-bar': ['vm-observed', '旧 VM の Desktop 概観でタイトルと閉じるボタンが見える。個別操作は未受入。'],
  'external-display': ['unverified', '主画面以外では左レールを表示しないソース条件。外部画面の着脱は未受入。'],
};

export const desktopPlatformComponents = inventory.map(([componentId, name, functionLabel], index) => {
  const layerId = componentId === 'taskbar' ? 'taskbar'
    : index < 16 ? 'launcher3-quickstep' : index < 36 ? 'systemui' : index < 48 ? 'wm-shell' : 'framework';
  const [status, finding, designBindingId] = evidence[componentId] ?? ['unverified', '対象イメージの機能と動作は未確認。'];
  return { componentId, name, functionLabel, layerId, status, finding, designBindingId: designBindingId ?? '' };
});
