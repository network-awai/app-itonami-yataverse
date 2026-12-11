export const launcherS1Revision = '2f5b9b869d86620fdb899bc2df53d523dc9dc6ea';
const source = `https://android.googlesource.com/platform/packages/apps/Launcher3/+/${launcherS1Revision}/`;
const refs = [
  ['workspace', 'src/com/android/launcher3/Workspace.java', 'onStateTransitionComplete, startDrag', 'ホームへの復帰とページ・配置のライフサイクル。'],
  ['hotseat', 'src/com/android/launcher3/Hotseat.java', 'resetLayout, setIconsAlpha', 'ホームの固定アプリと視認性。'],
  ['taskbar', 'quickstep/src/com/android/launcher3/taskbar/TaskbarActivityContext.java', 'onTaskbarIconClicked, toggleTaskbarStash, getActivityLaunchDesktopOptions', 'タスクバーの入力、状態、起動オプション。'],
  ['taskbar', 'quickstep/src/com/android/launcher3/taskbar/TaskbarViewController.java', 'updateIconViewsRunningStates, setLauncherIconAlignment', '表示位置と実行中のインジケーター。'],
  ['all-apps', 'src/com/android/launcher3/allapps/ActivityAllAppsContainerView.java', 'setSearchResults, animateToSearchState', 'アプリ一覧と検索状態。'],
  ['app-drawer', 'src/com/android/launcher3/allapps/ActivityAllAppsContainerView.java', 'onAppsUpdated, updateSearchResultsVisibility', 'アプリ一覧パネルと検索結果の表示。'],
  ['overview-recents', 'quickstep/src/com/android/quickstep/views/RecentsView.java', 'setOverviewStateEnabled, launchRunningDesktopTaskView', '履歴表示と実行中のデスクトップへの復帰。'],
  ['desktop-windowing', 'quickstep/src/com/android/quickstep/views/DesktopTaskView.kt', 'launchTaskWithDesktopController', 'Overview のデスクトップカードから Shell のタスクに戻る。'],
  ['widget-picker', 'src/com/android/launcher3/widget/picker/WidgetsFullSheet.java', 'enterSearchMode, onWidgetsBound', '選べるウィジェットと検索。'],
  ['app-folder', 'src/com/android/launcher3/folder/Folder.java', 'animateOpen, animateClosed', 'フォルダーの開閉とフォーカス。'],
  ['launcher-settings', 'src/com/android/launcher3/settings/SettingsActivity.java', 'onResume', 'Launcher 固有設定への導線。'],
  ['widgets', 'src/com/android/launcher3/widget/LauncherAppWidgetHost.java', 'onCreateView, clearViews', 'ホームウィジェットのホスト View を作成・解放する。'],
  ['search-bar', 'src/com/android/launcher3/allapps/ActivityAllAppsContainerView.java', 'getSearchView, getSearchResultList', '検索入力と検索結果コンテナー。'],
  ['app-shortcuts', 'src/com/android/launcher3/popup/PopupContainerWithArrow.java', 'showForIcon, loadAppShortcuts', 'アイコン長押しのメニューとショートカット。'],
  ['app-predictions', 'quickstep/src/com/android/launcher3/model/QuickstepModelDelegate.java', 'bindPredictionItems, recreatePredictors', '予測結果の取得とモデルへの反映。'],
  ['app-pairs', 'quickstep/src/com/android/quickstep/util/AppPairsController.java', 'canSaveAppPair, saveAppPair, launchAppPair', 'アプリペアの可否・保存・起動。'],
  ['quick-switch', 'quickstep/src/com/android/quickstep/AbsSwipeUpHandler.java', 'startNewTask', 'Quickstep のタスク切替処理。PC での公開操作は3ボタンの履歴を基準とする。'],
] as const;

export const launcherS1SourceAnchors = refs.map(([componentId, path, symbols, behavior], i) => ({
  anchorId: `launcher16-s1-${componentId}-${i + 1}`, componentId, path, symbols, behavior,
  name: path.split('/').at(-1)!, revision: launcherS1Revision, sourceUrl: source + path,
}));

const prototypeBase = 'https://www.figma.com/design/umqCqP5KSjLWh9fhCI1HaN';
const prototypeNodes: Readonly<Record<string, string>> = {
  Home: '946-9', 'All Apps': '946-41', Desktop: '946-71', Overview: '946-144',
  Fullscreen: '946-215', 'Overview · reduced motion': '946-238',
};
const prototypeUrl = (state: string) => `${prototypeBase}?node-id=${prototypeNodes[state]}`;

export const launcherPrototypeMotions = [
  ['apps-open', 'all-apps', 'Home', 'All Apps', 'click', 'smart-animate', 220, 'ease-out', 'アプリ一覧を作業領域側へ開く。'],
  ['app-open', 'desktop-windowing', 'All Apps', 'Desktop', 'click', 'smart-animate', 230, 'ease-out', 'タスクの初期位置は左レールの右側。'],
  ['overview-open', 'overview-recents', 'Desktop', 'Overview', 'click', 'smart-animate', 250, 'ease-out', 'ウィンドウの内容を履歴カードとして並べる。'],
  ['overview-resume', 'overview-recents', 'Overview', 'Desktop', 'click', 'smart-animate', 200, 'ease-out', 'カードから同じ作業中のタスクへ戻る。'],
  ['full-width-open', 'desktop-windowing', 'Desktop', 'Fullscreen', 'click', 'smart-animate', 220, 'ease-out', '全幅では左レールを隠し、戻る操作を露出させる。'],
  ['full-width-return', 'desktop-windowing', 'Fullscreen', 'Desktop', 'click', 'smart-animate', 180, 'ease-out', '全幅を閉じると元の並びと左レールに戻る。'],
  ['reduced-motion', 'desktop-windowing', 'Desktop', 'Overview · reduced motion', 'click', 'instant', 0, 'linear', '動きを抑える経路では即時に切り替える。'],
].map(([motionId, componentId, fromState, toState, trigger, animation, durationMs, easing, behavior]) =>
  ({ motionId: String(motionId), componentId: String(componentId), fromState, toState, trigger, animation,
     durationMs: Number(durationMs), easing, behavior, figmaFromUrl: prototypeUrl(String(fromState)),
     figmaToUrl: prototypeUrl(String(toState)), status: 'design-target' }));
