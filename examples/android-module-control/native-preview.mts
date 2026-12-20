import { nativeDesignBindings } from './native-design-bindings.mts';

const nativeScript = 'https://github.com/LineageOS/android_packages_apps_SetupWizard/blob/1d158e23847b5d9f9523ce6cfc51df2b0c54f6cd/app/src/main/res/raw/lineage_wizard_script.xml';

const steps = [
  ['bluetooth_setup', '入力機器の接続', '次へ', 'キーボードやマウスを接続できます。', 'bluetooth', '実機で入力機器の検出、登録、スキップを確認'],
  ['welcome', 'ようこそ', 'はじめる', 'この端末の初期設定を始めます。', '', '実機で Welcome、ユーザー補助、戻る動作を確認'],
  ['locale', '言語と地域', '次へ', 'セットアップで使う言語と地域を選択します。', '', 'Android の言語・地域一覧、実際の言語反映を確認。Web には代表値のみ収録'],
  ['network_setup', 'インターネット', '次へ', 'ネットワークを選ぶか、オフラインで進めます。', '', 'Android Settings の接続委譲と、接続成功・失敗・再試行を実機で確認'],
  ['sim_missing', 'SIM が見つかりません', 'スキップ', 'SIM の状態を再確認できます。', 'sim', 'サブスクリプションの有無と上流の表示条件を実機で確認'],
  ['datetime', '日時', '次へ', '日付、時刻、タイムゾーンを設定できます。', '', 'Android の設定値、国別の選択肢、時刻形式への反映を実機で確認'],
  ['restore', 'バックアップ復元', '復元せずに続行', '既存のバックアップを選んで復元できます。', '', '実際の復元プロバイダーへの引き継ぎ、取消後の復帰を実機で確認'],
  ['location_settings', '位置情報', '次へ', '位置情報を使うか選択します。', '', '位置情報と利用可能な従属設定の実機反映を確認'],
  ['device_specific', '端末固有の設定', '次へ', '製品固有の設定画面を開けます。', 'device', '製品が登録した Activity と結果コードを確認'],
  ['recovery_update', 'リカバリーの更新', '次へ', 'OS 更新時にリカバリーも更新するか選びます。', 'recovery', '対象製品の対応有無、設定値の読み戻しを確認'],
  ['lineage_settings', '診断データ', '次へ', '診断データの共有は既定でオフです。', '', '既定オフ、明示した値、実際の送付先を実機で照合'],
  ['biometric_settings', '生体認証', '次へ', '対応する端末では生体認証を登録できます。', 'biometric', 'センサーと Android の登録画面、取消を実機で確認'],
  ['lockscreen_settings', '画面ロック', '次へ', 'PIN、パターン、パスワード、またはスキップを選びます。', '', 'Android の認証画面、入力不一致、資格情報の保存とロック解除を実機で確認'],
  ['theme_settings', '外観', '次へ', 'Awai の外観を選択します。', '', '上流のライト／ダーク／純黒と Awai の4択の対応・永続化を確認'],
  ['navigation_settings', 'ナビゲーション', '次へ', 'PC では戻る・ホーム・履歴を3ボタンで操作します。', '', 'PC 製品の初回起動で3ボタンが選択・反映されることを確認'],
  ['finish', '準備ができました', 'Awai をひらく', '選択した設定を確認して、デスクトップへ進みます。', '', '初期設定完了の保存、Android HOME、再起動後の非再表示を実機で確認'],
] as const;

export const previewSetupSteps = steps.map(([stepId, name, action, description, condition, nativeGap], index) => {
  const nativeDesignBindingId = `setupwizard-${stepId}`;
  if (!nativeDesignBindings.some(binding => binding.bindingId === nativeDesignBindingId)) {
    throw new Error(`Unresolved setup preview binding: ${stepId}`);
  }
  return { stepId, name, action, description, nativeDesignBindingId, position: index + 1,
    previousId: steps[index - 1]?.[0] ?? '', nextId: steps[index + 1]?.[0] ?? '',
    condition, nativeGap, nativeStatus: 'not-qualified', sourceUrl: nativeScript };
});

export const pcNavigation = {
  navigationPolicyId: 'pc-three-button',
  stepId: 'navigation_settings',
  name: '3ボタン',
  controls: '戻る・ホーム・履歴',
  appliesTo: 'Awai Android PC',
  nativeMode: 'config_navBarInteractionMode=0',
  nativeStatus: 'not-qualified',
};

export const themeChoices = [
  ['system', 'システムに従う', '追加の設定なしで端末の外観に合わせる', 'light dark'],
  ['asa', 'Asa', '白とやわらかな青', 'light'],
  ['hiru', 'Hiru', '空色の作業面', 'light'],
  ['yoru', 'Yoru', '墨色と明るい青', 'dark'],
].map(([themeId, name, description, colorScheme], position) => ({ themeId, name, description, colorScheme, position }));

export const hiruColors: Readonly<Record<string, string>> = {
  canvas: '#eaf7ff', panel: '#dceffc', surface: '#dceffc', selected: '#a8cfed', hover: '#c7e2f6',
  ink: '#102b43', muted: '#355b76', line: '#7a9db7', accent: '#1e50a2',
};
