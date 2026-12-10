import { publicDeclarations, verifiedDeclarations } from './desktop-flag-declarations.mts';

const entries = [
  ['enable_taskbar_pinning', '固定と一時表示の切り替え', 'taskbar'],
  ['enable_taskbar_no_recreate', 'Taskbar の不要な再生成の抑制', 'taskbar'],
  ['enable_taskbar_connected_displays', '接続ディスプレイの Taskbar', 'external-display'],
  ['enable_taskbar_customization', 'Taskbar のカスタマイズ', 'taskbar'],
  ['enable_recents_in_taskbar', '最近使ったアプリの表示', 'overview-recents'],
  ['enable_multi_instance_menu_taskbar', '複数インスタンスの操作', 'taskbar'],
  ['taskbar_overflow', '収まりきらないアプリの表示', 'taskbar'],
  ['taskbar_quiet_mode_change_support', 'プロファイルの Quiet Mode 対応', 'taskbar'],
  ['show_taskbar_pinning_popup_from_anywhere', '固定設定メニューの表示', 'taskbar'],
  ['enable_taskbar_behind_shade', '通知パネル背面への配置', 'notification-shade'],
  ['enable_taskbar_for_direct_boot', 'ロック解除前の初期化', 'taskbar'],
  ['sync_app_launch_with_taskbar_stash', '起動・格納アニメーションの同期', 'taskbar'],
  ['expressive_theme_in_taskbar_and_navigation', 'Taskbar とナビゲーションの Expressive テーマ', 'navigation-bar'],
  ['enable_desktop_windowing', 'デスクトップウィンドウ', 'desktop-windowing'],
  ['enable_desktop_windowing_mode', 'デスクトップモード', 'desktop-windowing'],
  ['enable_cascading_windows', 'ウィンドウの階段状配置', 'freeform-window'],
  ['enable_desktop_windowing_wallpaper_activity', 'デスクトップ背景', 'desktop-wallpaper-activity'],
  ['enable_desktop_windowing_modals_policy', 'モーダル制御', 'desktop-windowing'],
  ['enable_themed_app_headers', 'タイトルバーのテーマ', 'caption-bar'],
  ['enable_desktop_windowing_quick_switch', 'アプリの切り替え', 'quick-switch'],
  ['enable_app_header_with_task_density', 'タスク密度に合わせたヘッダー', 'caption-bar'],
  ['enable_desktop_windowing_size_constraints', 'ウィンドウサイズ制約', 'freeform-window'],
  ['enable_windowing_dynamic_initial_bounds', '初期ウィンドウ境界の決定', 'freeform-window'],
  ['enable_desktop_windowing_task_limit', 'デスクトップタスク数の制限', 'desktop-windowing'],
  ['enable_launcher_overview_in_window', 'Recents のウィンドウ表示', 'overview-recents'],
  ['enable_alt_tab_kqs_on_connected_displays', '接続画面の Alt+Tab', 'quick-switch'],
  ['enable_scalability_for_desktop_experience', 'デスクトップ向けグリッド', 'workspace'],
  ['enable_mouse_interaction_changes', 'マウス操作の変更', 'input-devices'],
  ['enable_cursor_hover_states', 'マウスホバー', 'input-devices'],
  ['enable_focus_outline', 'Launcher のフォーカス枠', 'input-devices'],
  ['enable_app_pairs', 'アプリペア', 'app-pairs'],
  ['enable_split_contextual', 'コンテキストに応じた画面分割', 'split-screen'],
  ['enable_pip2_implementation', 'PiP の新実装', 'picture-in-picture'],
  ['enable_left_right_split_in_portrait', '縦画面での左右分割', 'split-screen'],
] as const;

const declarationMap: Readonly<Record<string, readonly [packageName: string, sourceUrl: string]>> = verifiedDeclarations;
const publicMap: typeof declarationMap = publicDeclarations;
export const desktopFlags = entries.map(([flagName, purpose, componentId], index) => {
  const declaration = declarationMap[flagName];
  const reference = publicMap[flagName];
  return {
    flagId: flagName.replaceAll('_', '-'), flagName, purpose, componentId,
    group: index < 13 ? 'taskbar' : 'desktop',
    packageName: declaration?.[0] ?? '', declarationUrl: declaration?.[1] ?? '',
    declarationStatus: declaration ? 'declared-in-pinned-source' : 'unconfirmed-in-inspected-pinned-sources',
    publicPackage: reference?.[0] ?? '', publicSourceUrl: reference?.[1] ?? '',
    effectiveValue: 'unknown', accessMode: 'unknown',
    validation: '対象製品の release config・ビルド済みフラグ・実機の挙動を照合する。',
  };
});

export const desktopConfigurationMethods = [
  ['aconfig-rw', 'aconfig Read/Write', '実行時に切替可能な機能', '端末の権限と製品設定次第。キャッシュの反映に再起動が必要な場合がある'],
  ['aconfig-ro', 'aconfig Read Only', '固定されたリリースフラグ', '対象コンテナ／モジュールのビルドとイメージ反映'],
  ['build-flags', 'Build Flags', 'ビルド時の構成と成果物選択', '変更を取り込む必要範囲の再ビルド'],
  ['rro', 'Runtime Resource Overlay', 'オーバーレイ可能な UI 寸法・色・設定リソース', '既存 overlay の切替や適切な署名・配置。対象の overlayable ポリシーに従う'],
  ['system-properties', 'System Properties', 'システム動作とブート時の設定', 'プロパティの種類、SELinux、起動時の読み込み方による'],
  ['settings-global', 'Settings.Global', '端末全体の設定', '対応する既存キーと書き込み権限が必要'],
  ['settings-secure', 'Settings.Secure', 'ユーザー単位のシステム設定', '対応する既存キーと書き込み権限が必要'],
  ['device-config', 'DeviceConfig', 'サービスが参照する機能パラメータ', '対象の名前空間、アクセス権、製品の同期・反映動作による'],
  ['launcher-preferences', 'Launcher Preferences', 'Launcher の利用者設定', '既存設定の変更。初期値のコード変更は Launcher の再ビルドが必要'],
  ['apk-replacement', 'APK 差し替え', 'Launcher UI と実装を更新', '特権アプリではパッケージ、署名、権限、版、配布経路を照合する'],
].map(([methodId, name, purpose, deploymentImpact]) => ({ methodId, name, purpose, deploymentImpact, platformId: 'android-aosp' }));
