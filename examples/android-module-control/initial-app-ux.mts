import evidence from './initial-app-ux-evidence.json' with { type: 'json' };

const source = 'https://github.com/network-awai/awai-os/blob/e982688c87c1b25fcbbc880ebed9eca493975526';
const standardApps = source + '/android/desktop/mainline-standard-apps/README.md';

const criteria = [
  { metricId: 'primary-visible', name: '最初の操作が見える', direction: 'at-least', threshold: 1, unit: '件',
    protocol: '最初の安定画面で主要タスクを始める操作の表示を1、なければ0とする。' },
  { metricId: 'recovery-visible', name: '失敗からの復帰が見える', direction: 'at-least', threshold: 1, unit: '件',
    protocol: '通信不可・依存機能なしの画面で、再試行・設定・ローカル利用のうち実行可能な導線の表示を1、なければ0とする。' },
  { metricId: 'status-locations', name: '同じ状態を伝える場所', direction: 'at-most', threshold: 1, unit: '箇所',
    protocol: '同じ運用上の問いに答える表示領域の数を数える。詳細を開いた後の表示は除く。' },
  { metricId: 'keyboard-path', name: 'キーボードだけで操作できる', direction: 'at-least', threshold: 100, unit: '%',
    protocol: '主要タスク・失敗復帰・戻るの3経路をキーボード操作で完了し、完了した経路の比率を記録する。' },
  { metricId: 'resume-success', name: '同じ作業に戻れる', direction: 'at-least', threshold: 100, unit: '%',
    protocol: 'アプリ切替から5回、再起動から5回、選択・作業位置・未送信の入力が復元された割合を記録する。' },
  { metricId: 'content-p95', name: '初回操作までの時間 p95', direction: 'at-most', threshold: 2000, unit: 'ms',
    protocol: '同じ候補APKと対象機でコールド起動を20回測る。計測区間はランチャー操作から主要アクションが操作可能になるまで。' },
].map(metric => ({ ...metric, referenceId: 'codex' }));

const nativeScopes = [
  { surfaceId: 'itonami', name: 'Itonami', packageName: 'network.itonami.app', distribution: '開発版 APK',
    primaryTask: '作業と履歴を見て、Bot または既存会話を開く',
    composition: '左は作業と履歴。中央は選んだ作業。アカウント・接続・ホストの詳細は必要時に展開する。', sourceUrl: source + '/apps/itonami/README.md' },
  { surfaceId: 'manimani', name: 'Manimani', packageName: 'network.itonami.app', distribution: 'Itonami 内の入口。独立 APK は未確認',
    primaryTask: '前回の会話を再開するか、新しいテキスト／音声会話を始める',
    composition: '会話履歴と入力欄を維持する。Bot、使用マイク、実行状態、停止を必要な場面で明示する。', sourceUrl: standardApps },
  { surfaceId: 'murakumo', name: 'Murakumo', packageName: 'network.awai.murakumo', distribution: '単体 APK の実測は候補ごとに記録',
    primaryTask: '既定モデルの準備状態を知り、端末内推論を試す',
    composition: 'モデル、状態、次の操作を一箇所にまとめる。取得・ロード・実行・停止の操作を現在状態から導く。', sourceUrl: standardApps },
  { surfaceId: 'itonami-store', name: 'Itonami Store', packageName: '', distribution: '現行の独立パッケージは未確認。旧 v16 入力は network.awai.store',
    primaryTask: 'アプリを探し、発行元とインストール／更新の状態を確認する',
    composition: '検索と結果を中央に、発行元・権限・更新内容を詳細に置く。オフラインでは再試行とキャッシュ状態を示す。', sourceUrl: standardApps },
  { surfaceId: 'awai-store', name: 'Awai Store', packageName: 'network.awai.store', distribution: '製品オントロジー上の package。対象ビルド収録は未確認',
    primaryTask: 'Awai アプリを探し、出所と更新チャネルを確認する',
    composition: '製品名、発行元、更新チャネルを最初の一覧から識別できるようにする。', sourceUrl: standardApps },
  { surfaceId: 'gaka', name: 'Gaka', packageName: 'network.awai.gaka', distribution: 'ARM64 開発版 APK',
    primaryTask: '入力から画像制作を開始する',
    composition: '入力と結果を同じ作業画面に保つ。初回やオフラインでも選べる操作と依存サービスを表示する。', sourceUrl: standardApps },
  { surfaceId: 'dougaka', name: 'Dougaka', packageName: 'network.itonami.dougaka', distribution: 'ARM64 開発版 APK',
    primaryTask: 'プロジェクトを開くか動画を新規作成する',
    composition: '最近の作業と新規作成を入口にする。編集中の保存状態と書き出し状態は同じ場所で確認できるようにする。', sourceUrl: standardApps },
  { surfaceId: 'awai-drive', name: 'Awai Drive', packageName: 'network.awai.drive', distribution: 'x86_64 ビルド記録。実行可能な検証候補は未確認',
    primaryTask: 'ファイルを閲覧し、ローカルと同期中の状態を識別する',
    composition: 'フォルダとファイルを主領域に置く。接続を必要とする操作とローカル操作を分かるようにする。', sourceUrl: standardApps },
  { surfaceId: 'murakumo-net', name: 'Murakumo Net', packageName: 'network.awai.murakumo.net', distribution: '任意コンパニオン。収録未確認',
    primaryTask: '取得するモデルとサイズを確認し、ダウンロードを開始または停止する',
    composition: '取得元・サイズ・進捗・検証・引き渡しを順に示す。既存の操作ごとの同意を適用する。', sourceUrl: source + '/apps/murakumo-net/README.md' },
  { surfaceId: 'brave', name: 'Brave', packageName: 'com.brave.browser', distribution: '7735HS 開発イメージ向けの定義あり',
    primaryTask: 'Launcher から開き、アドレス入力を始める',
    composition: 'Awai 側で確認する範囲は起動、ウィンドウの重なり、入力、復帰。', sourceUrl: source + '/android/desktop/mainline-generic/brave/README.md' },
  { surfaceId: 'chrome', name: 'Chrome', packageName: 'com.android.chrome', distribution: '追加要望。収録未確認',
    primaryTask: 'Launcher から開き、アドレス入力を始める',
    composition: 'Awai 側で確認する範囲は起動、ウィンドウの重なり、入力、復帰。', sourceUrl: standardApps },
];

type Observation = { surfaceId: string; metricId: string; value: number; screenshot: string;
  digest: string; finding: string; environment: string; apkSha256?: string };

const observations = (evidence as Observation[]).map(item => {
  const metric = criteria.find(row => row.metricId === item.metricId);
  if (!metric || !nativeScopes.some(row => row.surfaceId === item.surfaceId) ||
      !Number.isFinite(item.value) || !/^[a-f0-9]{64}$/.test(item.digest)) {
    throw new Error(`Invalid initial app UX evidence: ${item.surfaceId}/${item.metricId}`);
  }
  if (item.apkSha256 !== undefined && !/^[a-f0-9]{64}$/.test(item.apkSha256)) {
    throw new Error(`Invalid retest APK digest: ${item.surfaceId}`);
  }
  const passed = metric.direction === 'at-least' ? item.value >= metric.threshold : item.value <= metric.threshold;
  const stage = item.apkSha256 ? 'retest' : 'baseline';
  const id = `${item.surfaceId}/${item.metricId}`;
  return { ...item, stage, observationId: stage === 'retest' ? `${id}/retest` : id, status: passed ? 'pass' : 'fail' };
});
if (new Set(observations.map(row => row.observationId)).size !== observations.length) {
  throw new Error('Duplicate initial app UX evidence');
}

export const initialAppUxCatalog = {
  AndroidInitialAppUxSurface: nativeScopes,
  AndroidInitialAppUxMetric: criteria,
  AndroidInitialAppUxObservation: observations,
};
