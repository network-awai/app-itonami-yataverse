import { experienceQualityEvaluations } from './experience-quality.mts';

type Verdict = 'pass' | 'fail' | 'partial' | 'blocked' | 'not-run';
type Operation = readonly [id: string, action: string, expected: string, verdict?: Verdict, evaluationId?: string];
type Page = readonly [id: string, name: string, applicability: 'required' | 'conditional', operations: readonly Operation[]];

const launcher = [
  ['rail', '左タスクバー', 'required', [
    ['visible', 'セットアップ・ロック解除を完了', '主画面の左に起動ボタンが表示される', 'pass', 'qa-launcher-app'],
    ['label', '名前を読む', 'Awai Launcher と表示する', 'fail', 'qa-launcher-label'],
    ['preference', '無効化 → 再起動 → 有効化', '利用者の設定が保持される', 'not-run', 'qa-launcher-preference'],
    ['protected', 'セットアップ、画面ロック、通知、画面固定を開始・解除', '保護中は左レールを隠し、解除後に復帰する', 'partial', 'qa-launcher-preference'],
    ['display', '解像度を縮小し、外部画面を着脱', '設定条件を満たす主画面にだけ表示する'],
  ]],
  ['apps', 'All apps', 'required', [
    ['expand', 'アプリ一覧を開く', '現在のプロファイルの起動可能アプリを表示する', 'pass', 'qa-launcher-app'],
    ['collapse', 'アプリ一覧を閉じる', '固定ショートカットだけに戻る'],
    ['input', 'スクロールし、Tab・Enter・マウスで選ぶ', '画面外の項目に到達し、選択項目が起動する'],
    ['refresh', 'アプリを追加・削除し、プロファイルを切り替える', '一覧に最新状態を反映し、別プロファイルのアプリを漏らさない'],
  ]],
  ['manimani', 'Manimani', 'required', [
    ['open', 'ショートカットを押す', '利用できる Itonami の画面を開く'],
    ['fallback', 'Itonami 未導入の環境で開く', '利用可能な Awai Home を開くか、利用不可を明示する'],
    ['resume', '別アプリに移動して同じ会話へ戻る', '会話名と状態が分かり、同じ作業を再開できる', 'not-run', 'qa-launcher-agent-context'],
  ]],
  ['store', 'Store', 'conditional', [
    ['open', 'Store が導入済みの状態で押す', '正しいパッケージの Store が開く'],
    ['absent', 'Store 未導入の状態で一覧を表示', '機能しないショートカットを表示しない'],
  ]],
  ['settings', 'Settings・全幅画面', 'required', [
    ['open', 'Settings を押す', '右側に設定が開く', 'pass', 'qa-launcher-app'],
    ['full-width', '全幅の Screen lock 設定を開き戻る', 'レールの重なりは 0 px、戻ると左レールが復帰', 'fail', 'qa-launcher-fullscreen'],
  ]],
  ['workspace', '右の作業領域', 'required', [
    ['launch', '電卓を起動し 2+3 を計算', '右側で起動し、5 が表示される', 'pass', 'qa-launcher-app'],
    ['resize', '移動・リサイズ・最大化・最小化・再表示', '操作でき、左レールが操作領域を隠さない'],
    ['fullscreen-only', '全画面専用アプリを開く', 'アプリの左端が読め、操作できる'],
    ['task-log', '同じ起動のタスク情報を取得', 'windowing mode、実際の座標、display ID を特定できる', 'not-run', 'debug-launcher-window'],
  ]],
  ['navigation', 'Android ナビゲーション', 'required', [
    ['home-recents', '3ボタンで Home → Recents → 電卓', '電卓が結果を保持する', 'pass', 'qa-launcher-state'],
    ['gesture', '既定ジェスチャーで Home → Recents → 電卓', '同じアプリと状態に復帰する'],
    ['keyboard', 'キーボードでアプリ間を移動する', 'フォーカスが見え、正しいアプリに復帰する'],
  ]],
] as const satisfies readonly Page[];

const wizard = [
  ['bluetooth_setup', '入力機器の接続', 'conditional', [['pair', '検索・ペアリング・スキップ', '接続状態が分かり、接続なしでも進める']]],
  ['welcome', 'ようこそ', 'required', [
    ['start', 'Start を押す', 'Language が開く', 'pass', 'debug-wizard-input'],
    ['accessibility', 'アクセシビリティ・情報を開き戻る', '機能を選べ、同じページに戻る'],
  ]],
  ['locale', '言語と地域', 'required', [
    ['default', '言語一覧を開き英語を選ぶ', '選択を反映してネットワークに進む', 'pass'],
    ['japanese', '日本語の位置と選択・反映を調べる', '先頭にあり、続きが日本語で表示される', 'blocked', 'qa-wizard-language'],
    ['region', '地域の選択と戻るを試す', '選択した地域を保持し、戻るが機能する'],
  ]],
  ['network_setup', 'インターネット', 'required', [
    ['skip', '接続なしで Skip を押す', '日時へ進む', 'pass'],
    ['connect', '接続成功と接続失敗を試す', '成功後は進め、失敗後は再試行かスキップできる'],
  ]],
  ['sim_missing', 'SIM がない場合', 'conditional', [['skip', '条件を満たす構成で SIM なしの画面へ進む', '再確認とスキップが分かる']]],
  ['datetime', '日時', 'required', [
    ['next', '初期値で次へ進む', '次の有効なページを表示する', 'pass'],
    ['manual', '日時・タイムゾーン・24時間表示を変更', '設定値を保持する'],
  ]],
  ['restore', 'バックアップ復元', 'required', [
    ['skip', '復元をスキップ', '復元なしで次へ進む', 'pass'],
    ['handoff', '復元を開き、提供元から戻る', '復元先が明確で、取消後に復帰できる'],
    ['copy', '復元案内の文言を読む', '製品名の誤認を招かず Seedvault を案内する', 'fail'],
  ]],
  ['location_settings', '位置情報', 'required', [
    ['off', '位置情報を無効にして次へ', '無効のまま進める', 'pass'],
    ['persist', 'オン・オフと拡張項目を切り替え、戻る', '従属項目と保存状態が一致する'],
  ]],
  ['device_specific', '端末固有の設定', 'conditional', [['handoff', '対応機能がある構成で次へ・戻る', '対応する画面だけ開き、取消後も継続できる']]],
  ['recovery_update', 'リカバリー更新', 'conditional', [['opt', '機能を表示し、選択またはスキップ', '選択状態が反映され、フローを妨げない']]],
  ['lineage_settings', 'デバイスの機能', 'required', [
    ['visual', 'タイトル、製品ロゴ、診断の送付先を読む', '製品表示と実際の診断先を区別できる', 'fail'],
    ['consent', '既定値・オン・再オフを試す', '既定はオフで、明示した選択だけ保持する', 'partial'],
  ]],
  ['biometric_settings', '生体認証', 'conditional', [['choice', '登録・取消・スキップ', '登録可否が明示され、選択に応じて戻るか進む']]],
  ['lockscreen_settings', '画面ロック', 'required', [
    ['skip', 'Not now → Skip anyway', '確認を経て次へ進む', 'pass'],
    ['secure', 'PIN、パターン、パスワードを選ぶ', '確認入力、エラー、取消を扱い、成功時だけ保護される'],
  ]],
  ['theme_settings', 'テーマ', 'required', [
    ['next', '初期設定で次へ進む', 'ナビゲーションへ進む', 'pass'],
    ['choice', 'ライト、ダーク、純黒を切り替える', 'プレビューと実際のテーマが一致する'],
  ]],
  ['navigation_settings', 'ナビゲーション', 'required', [
    ['next', 'ジェスチャーで次へ進む', 'Finish を表示する', 'pass'],
    ['choice', '3ボタンを選び、戻る・次へを試す', '選択が完了画面とホームに反映される'],
  ]],
  ['finish', '完了', 'required', [
    ['finish', 'Finish を押す', 'オフラインで Awai Home に到達する', 'pass'],
    ['brand', '完了画面のマークを見る', 'Awai のマークを表示する', 'fail'],
    ['alternate', '上スワイプ、Enter、Home で完了', '各環境で選べる操作から完了できる'],
    ['restart', '完了後に再起動', 'SetupWizard を再表示しない'],
  ]],
] as const satisfies readonly Page[];

const evaluations = new Map(experienceQualityEvaluations.map(item => [item.evaluationId, item.evidence]));
const scopes: [string, readonly Page[]][] = [['launcher3-quickstep', launcher], ['setupwizard', wizard]];

const operations = scopes.flatMap(([moduleId, pages]) => pages.flatMap(([pageId, name, applicability, actions]) =>
  actions.map(([id, operation, expected, verdict = 'not-run', evaluationId]) => ({
    operationId: `${moduleId}-${pageId}-${id}`, moduleId, pageId, name, applicability,
    nativeDesignBindingId: `${moduleId}-${pageId}`,
    operation, expected, verdict, evidence: evaluationId ? evaluations.get(evaluationId) || '' : '',
  }))
));

const rate = (numerator: number, denominator: number) => denominator === 0 ? undefined
  : Math.round(1000 * numerator / denominator) / 10;

const metrics = scopes.map(([moduleId, pages]) => {
  const checks = operations.filter(row => row.moduleId === moduleId);
  const count = (verdict: Verdict) => checks.filter(row => row.verdict === verdict).length;
  const passCount = count('pass');
  const failCount = count('fail');
  const exercised = passCount + failCount + count('partial');
  const evidenced = checks.filter(row => row.evidence && ['pass', 'fail', 'partial'].includes(row.verdict)).length;
  const requiredOpen = checks.filter(row => row.applicability === 'required' && row.verdict !== 'pass').length;
  return {
    moduleId, name: moduleId, pages: pages.length, operations: checks.length, passCount, failCount,
    partialCount: count('partial'), blockedCount: count('blocked'), notRunCount: count('not-run'),
    requiredOpen, exercised, evidenced, coveragePercent: rate(exercised, checks.length),
    passPercent: rate(passCount, passCount + failCount), evidencePercent: rate(evidenced, exercised),
    releaseGate: failCount || requiredOpen ? 'blocked' : 'eligible-for-device-validation',
    scope: '2026-12-03 ビルドホスト VM baseline; corrected candidate requires a new run',
  };
});

export const surfaceCoverageCatalog = {
  AndroidSurfaceOperation: operations,
  AndroidSurfaceMetrics: metrics,
};
