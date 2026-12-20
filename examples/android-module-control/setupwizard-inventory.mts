const repo = 'https://github.com/LineageOS/android_packages_apps_SetupWizard';
const pin = '1d158e23847b5d9f9523ce6cfc51df2b0c54f6cd';
const manifest = `${repo}/blob/${pin}/app/src/main/AndroidManifest.xml`;
const baseline = `${repo}/blob/lineage-23.2/AndroidManifest.xml`;

const components = [
  ['wizard-manager', 'wizardmanager.WizardManager', 'フロー管理', '', 'wizardmanager.WizardManager'],
  ['setup-wizard-activity', 'SetupWizardActivity', '初期設定の起動', '', 'SetupWizardActivity'],
  ['bluetooth-setup', 'network.BluetoothSetupActivity', 'Bluetooth 入力機器', 'bluetooth_setup', 'BluetoothSetupActivity'],
  ['welcome', 'WelcomeActivity', 'ようこそ', 'welcome', 'WelcomeActivity'],
  ['welcome-locale', 'locale.WelcomeLocaleActivity', 'Welcome からの言語選択', 'locale', ''],
  ['locale', 'locale.LocaleActivity', '言語・地域', 'locale', 'LocaleActivity'],
  ['date-time', 'time.DateTimeActivity', '日付・時刻・タイムゾーン', 'datetime', 'DateTimeActivity'],
  ['sim-missing', 'network.SimMissingActivity', 'SIM なしの案内', 'sim_missing', 'SimMissingActivity'],
  ['network-setup', 'network.NetworkSetupActivity', 'ネットワーク接続', 'network_setup', 'NetworkSetupActivity'],
  ['location-settings', 'privacy.LocationSettingsActivity', '位置情報', 'location_settings', 'LocationSettingsActivity'],
  ['device-info', 'system.DeviceInfoActivity', '端末情報', '', ''],
  ['update-recovery', 'system.UpdateRecoveryActivity', 'リカバリー更新', 'recovery_update', 'UpdateRecoveryActivity'],
  ['device-specific', 'system.DeviceSpecificActivity', '端末固有設定', 'device_specific', 'DeviceSpecificActivity'],
  ['lineage-settings', 'settings.LineageSettingsActivity', 'LineageOS 設定', 'lineage_settings', 'LineageSettingsActivity'],
  ['navigation-settings', 'settings.NavigationSettingsActivity', 'ナビゲーション', 'navigation_settings', 'NavigationSettingsActivity'],
  ['biometric', 'user.BiometricActivity', '生体認証', 'biometric_settings', 'BiometricActivity'],
  ['screen-lock', 'user.ScreenLockActivity', '画面ロック', 'lockscreen_settings', 'ScreenLockActivity'],
  ['restore-intro', 'backup.RestoreIntroActivity', 'バックアップ復元', 'restore', 'backup.RestoreIntroActivity'],
  ['theme-settings', 'settings.ThemeSettingsActivity', 'テーマ', 'theme_settings', 'ThemeSettingsActivity'],
  ['finish', 'FinishActivity', '初期設定の完了', 'finish', 'FinishActivity'],
  ['partner-receiver', 'receiver.PartnerReceiver', 'パートナー設定用ブロードキャスト', '', 'PartnerReceiver'],
] as const;
export const setupWizardManifestComponents = components.map(([componentId, className, purpose, stepId, baselineClass]) => ({
  componentId, moduleId: 'setupwizard', name: className.split('.').at(-1)!,
  canonicalName: `org.lineageos.setupwizard.${className}`, purpose, stepId,
  componentKind: componentId === 'partner-receiver' ? 'receiver' : 'activity',
  manifest, baseline, baselineCanonicalName: baselineClass ? `org.lineageos.setupwizard.${baselineClass}` : '',
  coverageStatus: stepId ? 'preview-step-linked' : 'manifest-only',
}));

export const setupWizardCustomizationAreas = [
  ['logo', 'ロゴ', 'Drawable / RRO', 'low'], ['branding', 'ブランド名', 'Strings / RRO', 'low'],
  ['palette', '配色', 'Theme / RRO', 'low'], ['font', 'フォント', 'Resources / Theme', 'low'],
  ['buttons', 'ボタン', 'Layout XML', 'low'], ['illustration', 'イラスト', 'Drawable', 'low'],
  ['localization', '多言語対応', 'values-*', 'low'], ['layout', '画面レイアウト', 'Layout XML', 'low'],
  ['large-screen', '大画面対応', 'Resource Qualifiers', 'medium'], ['non-touch', '非タッチ端末対応', 'Config / Activity', 'medium'],
  ['ordering', '設定順序', 'Wizard Script・フロー実装', 'medium'], ['skip', '不要画面の省略', 'Activity・フロー実装', 'medium'],
  ['custom-activity', '独自画面の追加', 'Activity', 'medium'], ['account', 'アカウント認証', 'Activity / API', 'medium'],
  ['enrollment', 'デバイス登録', 'Activity / API', 'medium'], ['backup', '独自バックアップ', 'Backup Provider', 'high'],
  ['managed-provisioning', '法人端末管理', 'Managed Provisioning', 'high'], ['agent-setup', 'AI による初期設定', 'Activity', 'medium'],
].map(([areaId, name, mechanism, difficulty]) => ({ areaId, moduleId: 'setupwizard', name, mechanism, difficulty,
  estimateBasis: '構成案の目安。RRO は対象リソースと overlayable 制約に従う。' }));

export const setupWizardDeviceRules = [
  ['welcome', 'Welcome', 'show', 'show', 'show', 'none'],
  ['locale', '言語・地域', 'show', 'show', 'show', 'automatic'],
  ['keyboard', 'キーボード設定', 'optional', 'optional', 'show', 'none'],
  ['bluetooth', 'Bluetooth', 'optional', 'optional', 'show', 'none'],
  ['ethernet', 'Ethernet', 'none', 'optional', 'show', 'show'],
  ['wifi', 'Wi-Fi', 'show', 'show', 'show', 'optional'],
  ['sim', 'SIM / eSIM', 'show', 'optional', 'none', 'none'],
  ['display', 'ディスプレイ設定', 'optional', 'show', 'show', 'none'],
  ['screen-lock', '画面ロック', 'show', 'show', 'show', 'none'],
  ['biometric', '生体認証', 'optional', 'optional', 'optional', 'none'],
  ['theme', 'テーマ', 'show', 'show', 'show', 'none'],
  ['taskbar', 'Taskbar 設定', 'optional', 'show', 'show', 'none'],
  ['desktop-mode', 'Desktop Mode', 'none', 'optional', 'show', 'none'],
  ['awai-account', 'Awai Account / DID', 'show', 'show', 'show', 'show'],
  ['awai-drive', 'Awai Drive 復元', 'optional', 'optional', 'optional', 'optional'],
  ['ai-agent', 'AI Agent 設定', 'show', 'show', 'show', 'show'],
  ['network-participation', '分散ネットワーク参加', 'optional', 'optional', 'optional', 'optional'],
  ['resource-sharing', 'リソース提供設定', 'optional', 'optional', 'optional', 'optional'],
  ['finish', 'セットアップ完了', 'show', 'show', 'show', 'automatic'],
].map(([ruleId, name, phone, tablet, desktop, headless]) => ({ ruleId, moduleId: 'setupwizard', name,
  phone, tablet, desktop, headless, status: 'proposed', condition: '端末能力と製品設定で適用を決定する。' }));

export const setupWizardSources = [
  ['manifest-23-2', '23.2 Manifest', baseline],
  ['manifest-pinned', '7735HS 固定版 Manifest', manifest],
  ['config-23-2', '23.2 基本設定', `${repo}/blob/lineage-23.2/res/values/config.xml`],
  ['wizard-script-23-2', '23.2 初期設定フロー', `${repo}/blob/lineage-23.2/res/raw/wizard_script.xml`],
  ['user-script-23-2', '23.2 追加ユーザー向けフロー', `${repo}/blob/lineage-23.2/res/raw/wizard_script_user.xml`],
  ['android-bp-23-2', '23.2 ビルド定義', `${repo}/blob/lineage-23.2/Android.bp`],
  ['branch-24', 'LineageOS 24.0 ブランチ', `${repo}/tree/lineage-24.0`],
  ['wizard-script-pinned', '7735HS 固定版 Lineage 初期設定フロー', `${repo}/blob/${pin}/app/src/main/res/raw/lineage_wizard_script.xml`],
].map(([sourceId, name, url]) => ({ sourceId, moduleId: 'setupwizard', name, url }));
