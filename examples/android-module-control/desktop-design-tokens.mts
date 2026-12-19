import { hiruColors } from './native-preview.mts';

const figma = 'https://www.figma.com/design/umqCqP5KSjLWh9fhCI1HaN';
const android = 'Awai Android v2 · semantic';
const status = 'Awai DS · market & status';

const colors = [
  ['canvas', '#ffffff', '#14110f', android, 'android/background', '作業面'],
  ['panel', '#f5f6f8', '#272422', android, 'android/surface', '左右ペイン・フッター'],
  ['surface', '#f5f6f8', '#272422', android, 'android/surface', '入力・ダイアログ'],
  ['selected', '#e1eaff', '#26354e', android, 'android/container', '選択・情報の面'],
  ['hover', '#e7ebf1', '#33302e', 'Awai OS · Brand colors', 'surface/choice', 'ホバー時の候補面'],
  ['ink', '#182332', '#ffffff', android, 'android/text', '本文・見出し・ラベル'],
  ['muted', '#485c74', '#b8b8b7', android, 'android/muted', '補助ラベル・プレースホルダー'],
  ['line', '#d9dee7', '#4f4d4b', android, 'android/border', '構造を示す区切り'],
  ['control-line', '#72706f', '#72706f', 'Primitives', 'sumi-5', '入力欄の境界'],
  ['accent', '#1e50a2', '#b5cfff', android, 'android/primary', '主要操作・フォーカス・リンク'],
  ['on-accent', '#ffffff', '#182332', android, 'android/onPrimary', '主要操作のラベル'],
  ['accent-hover', '#1d4890', '#e1eaff', 'Primitives', 'key/700 · Awai Android v2 additions/container-light', '主要操作のホバー'],
  ['state-warning', '#7a4f00', '#ffcf70', status, 'status/warning', '要対応の文字'],
  ['state-warning-bg', '#fff1d6', '#3d2c07', status, 'status/warning-container', '要対応の背景'],
  ['seal', '#bc002d', '#faebee', 'Color', 'seal/primary', 'Manimani の識別印'],
  ['seal-bg', '#faebee', '#8d0525', 'Color', 'seal/bg', 'Manimani の識別印の背景'],
  ['scrim', '#0b1220', '#000000', status, 'status/scrim', 'ダイアログ背面'],
] as const;

const dimensions = [
  ['type', 'font-family', '"Noto Sans JP", "Hiragino Sans", "Yu Gothic", system-ui, sans-serif', 'Body/13 Regular / family', '日本語・英語の書体と端末の予備書体'],
  ['type', 'type-meta', '.75rem', 'Body/12 Regular', '補助ラベル・状態'],
  ['type', 'type-label', '.8125rem', 'Body/13 Regular', '操作ラベルと一覧'],
  ['type', 'type-body', '1rem', 'Awai Web/Body', '会話本文'],
  ['type', 'type-subheading', '1rem', 'Heading/16 Bold', '作業詳細や会話内の見出し'],
  ['type', 'type-heading', '1.25rem', 'Display/20 Bold', '画面見出し'],
  ['type', 'line-compact', '1.5', 'Body/13 Regular', 'ラベル・見出しの行高'],
  ['type', 'line-reading', '1.75', 'Awai Web/Body', '会話本文の行高'],
  ['type', 'weight-regular', '400', 'Body/13 Regular', '本文・ボタン'],
  ['type', 'weight-medium', '500', 'Awai Web/Heading', '補助見出し・一覧'],
  ['type', 'weight-bold', '700', 'Display/20 Bold', '作業・画面の見出し'],
  ['spacing', 'space-1', '.25rem', 'spacing/xs', '同じ項目内の間隔'],
  ['spacing', 'space-2', '.5rem', 'spacing/sm', '隣り合う操作'],
  ['spacing', 'space-3', '.75rem', 'Awai Android v2 additions/space/compact', '密な操作の余白'],
  ['spacing', 'space-4', '1rem', 'spacing/md', '一覧・入力内の余白'],
  ['spacing', 'space-6', '1.5rem', 'spacing/lg', 'ペインと本文の余白'],
  ['spacing', 'space-8', '2rem', 'spacing/xl', '広い作業面の余白'],
  ['spacing', 'space-12', '3rem', 'spacing/2xl', '作業面の余白上限'],
  ['shape', 'radius-control', '.5rem', 'radius/md · Button 37:14', 'ボタン・入力'],
  ['shape', 'radius-card', '.75rem', 'radius/lg · ConsentCard 40:2', '一覧・ダイアログ'],
  ['shape', 'radius-composer', '1.25rem', 'Awai Android v2 additions/shape/medium', '作業メモ欄'],
  ['shape', 'radius-pill', '999px', 'radius/full', '状態ラベル'],
  ['size', 'target-desktop', '2rem', '', 'マウス用の補助操作の最低高さ'],
  ['size', 'target-touch', '3rem', 'Awai Android v2 additions/target/min · Button 37:14', 'タッチおよび主要操作の最低高さ'],
  ['size', 'measure-reading', '44rem', '', '会話・入力の共通最大幅'],
  ['size', 'sidebar-width', '16rem', '', '左ナビゲーションの基準幅'],
  ['size', 'detail-width', '19rem', '', '右詳細ペインの基準幅'],
  ['size', 'side-min', '12rem', '', '二列以上の最小ナビゲーション幅'],
  ['size', 'detail-min', '15rem', '', '三列の最小詳細幅'],
  ['size', 'stack-details', '66rem', '', '右ペインを作業面の下に移す幅'],
  ['size', 'stack-all', '40rem', '', '全ペインを一列にする幅'],
  ['size', 'focus-ring', '2px', '', 'フォーカスリングの線幅'],
  ['size', 'border-width', '1px', '', '静的な面の区切り・入力の境界'],
  ['size', 'brand-mark', '2rem', '', 'ヘッダーの Awai ロゴの枠'],
  ['size', 'composer-min', '4rem', '', '入力欄の初期高さ'],
  ['size', 'conversation-min', '11rem', '', '会話本文の最低表示領域'],
  ['size', 'mobile-list-max', '12rem', '', '狭い画面の会話一覧の最大高さ'],
  ['size', 'dialog-max', '34rem', '', '受入基準ダイアログの最大幅'],
  ['state', 'disabled-opacity', '.45', 'Button 37:14', '操作不可表示の不透明度'],
  ['state', 'scrim-opacity', '.48', '', 'ダイアログ背面の不透明度'],
] as const;

const common = { ownerId: 'awai-launcher', androidStatus: 'pending-native-validation' };
function token(category: string, tokenId: string, value: string, darkValue: string, figmaToken: string, appliesTo: string, decision: string) {
  return { ...common, tokenId, cssVariable: `--${tokenId}`, category, value, darkValue, hiruValue: hiruColors[tokenId] ?? '', hiruSource: hiruColors[tokenId] ? 'Awai OS · Brand colors / Hiru' : '',
    figmaToken, appliesTo, decision, reference: figmaToken ? figma : '' };
}

export const desktopDesignTokens = [
  ...colors.map(([id, light, dark, collection, name, role]) => token('color', id, light, dark,
    `${collection} / ${name}`, role, id === 'control-line' ? '入力の境界にはコントラストを確保できる墨色を割り当てる。' : 'Light / Dark の実値をデスクトップの用途に割り当てる。')),
  ...dimensions.map(([category, id, value, source, role]) => token(category, id, value, '', source, role,
    id === 'font-family' ? 'Figma の指定書体を優先し、未導入端末は端末の日本語書体にフォールバックする。' : source ? 'Figma の定義値を画面内の用途に割り当てる。' : 'デスクトップの表示と操作のための補完値。')),
];

export const desktopDesignComponents = [
  ['shell', 'ワークスペース', '.desktop, .workspace', 'canvas panel line sidebar-width detail-width side-min detail-min stack-details stack-all space-8 space-12', '左右の作業領域を分離し、狭い幅では右側から順に積む。', '5幅で主要ルートの重なりと横はみ出しが0。', '58:2'],
  ['navigation', '会話の検索・選択', '.sidebar, .thread', 'panel selected hover accent border-width focus-ring type-label type-meta weight-medium weight-bold space-1 space-2 radius-control target-touch mobile-list-max seal seal-bg', '現在の機能と選択中の会話に異なる強さを付ける。会話の選択面はホバー中も保持する。', '検索で絞り込み、別画面から作業と下書きに戻れる。', '41:14'],
  ['conversation', '会話本文', '.conversation, .message', 'canvas ink muted font-family type-body type-heading type-subheading line-compact line-reading weight-regular weight-bold measure-reading conversation-min', '本文と入力を同じ読み幅に揃え、投稿の種類を背景と配置で示す。', '日本語と英語の混在および長文が折り返す。', '58:2'],
  ['composer', '作業メモ', '.composer', 'surface control-line radius-composer composer-min target-touch disabled-opacity accent on-accent accent-hover', '入力と主操作を一つの面にまとめ、空欄時は登録を無効にする。', '空欄・入力中・登録後・別画面からの復帰を確認。', '37:14'],
  ['detail', '作業詳細と固定', '.detail', 'panel canvas selected radius-card detail-width type-subheading space-6', '作業詳細の固定と現在の会話の選択を独立させる。', '別会話に移っても固定した詳細が表示される。', '40:2'],
  ['lists', '接続・ポート・ホスト・比較の一覧', '.rows, .row', 'canvas panel selected line space-3 radius-card radius-pill state-warning state-warning-bg', '主ラベル、補助情報、状態の順に目線を揃える。', '期限切れ・未取得を文字でも識別できる。', '41:14'],
  ['footer', '現在の接続への入口', '.statusbar', 'panel line muted ink space-4 target-desktop target-touch', 'アカウントを左、Ports と Hosts を右に配置する。', 'フッターから各一覧へ一操作で到達できる。', ''],
  ['dialog', '受入基準ダイアログ', 'dialog', 'canvas radius-card scrim scrim-opacity dialog-max focus-ring', 'フォーカスをダイアログ内に置き、閉じたら元の操作へ戻す。', 'Escape で閉じ、起点のボタンにフォーカスが戻る。', ''],
  ['chrome', 'ブランド・表示操作', '.toolbar', 'canvas ink muted accent border-width brand-mark type-label', '既存の Awai ロゴを使い、ページ名と表示操作を一列に並べる。', '狭い幅でも参照比較と詳細の表示切替が行える。', ''],
].map(([componentId, name, selector, tokenIds, behavior, acceptance, nodeId]) => ({
  ...common, componentId, name, selector, tokenIds, behavior, acceptance,
  reference: nodeId ? `${figma}?node-id=${nodeId.replace(':', '-')}` : '',
}));
