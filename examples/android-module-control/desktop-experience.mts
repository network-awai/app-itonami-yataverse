const designBaseline = 'Codex desktop の提供画像。左に作業の選択、中央に会話と入力、必要に応じて右に作業詳細。Awai の配色・タイポグラフィ・操作部品を使用する。';
const observedOn = '2026-12-03 JST';

const surfaces = [
  {
    surfaceId: 'desktop-layout', productId: 'awai-launcher', name: 'デスクトップの表示領域',
    placement: '左のナビゲーション、中央のアプリ領域、必要時のみ展開する右ペイン、下部の短い状態表示。',
    referenceStatus: 'user-provided-design-reference',
    observed: 'Codex の提供画像で作業の選択状態と会話入力が見え、分割ペインから別の作業を参照できる。',
    contract: 'Launcher は登録アプリを起動し、選択を明示する。右ペインの開閉は中央の作業を維持する。全幅 Android 画面では左レールとフッターが操作領域を覆わない。',
    stateModel: 'sidebar selection; active workspace; right pane closed/open; footer expanded/collapsed',
    boundary: '作業履歴と実行はアプリ側の責務。Android の Home、Recents と全画面入力を優先する。',
  },
  {
    surfaceId: 'bots', productId: 'itonami', name: 'Bots アプリ',
    placement: '登録された Bots APK を左のナビゲーションから開く。アプリ内でボット一覧、選択した会話、必要時のみ作業詳細を表示。',
    referenceStatus: 'orca-menu-opened',
    observed: 'Orca でボット別の Home Chat・サイドチャット、未読・要対応・実行中、検索と展開を確認。オプションに並べ替え、一時停止中とアイドルの非表示がある。',
    contract: 'Bot を開くと Home Chat に入り、サイドチャットも選べる。同じ Bot・会話・作業詳細へ復帰する。未読と要対応を別に示す。検索・絞り込みで現在の選択を失わない。',
    stateModel: 'BotProfile → Conversation → WorkItem; unread, needs-attention, running, waiting, paused, completed, failed; distinct IDs per profile',
    boundary: 'Itonami が Bot と会話の状態を所有する。Launcher からはボットの起動・停止・自動実行を委譲しない。',
  },
  {
    surfaceId: 'accounts', productId: 'awai-launcher', name: '複数アカウント',
    placement: 'フッターに現在のプロバイダーとアカウント状態を表示。タップで登録済みの接続管理 APK の Accounts を開く。',
    referenceStatus: 'orca-menu-opened',
    observed: 'Orca の Antigravity 会話フッターで Google アカウント、Gemini API キー、Google Agent Platform、サインイン設定を確認。Orca 本体のプロフィールには独立したアカウントメニューがある。',
    contract: '同一プロバイダーに複数接続し、ワークスペース・会話の選択で使用する接続を明示する。切替は次の実行から適用し、実行中の接続は保持する。追加、再認証、切断、取消を扱う。',
    stateModel: 'Provider → AccountConnection → Workspace or Conversation binding; connected, expired, reconnecting, disconnected; active run pins connectionId',
    boundary: '接続管理 APK が認証と Android Keystore による保護を担当する。Launcher と OSDK の表示用データは別名、状態、接続 ID に限定。Orca で同一プロバイダーの複数アカウントを接続・切替する操作は未確認。',
  },
  {
    surfaceId: 'ports', productId: 'awai-launcher', name: 'Ports 一覧',
    placement: '右下に件数または未取得の状態を表示。タップで接続管理 APK の Ports を開く。',
    referenceStatus: 'orca-menu-opened',
    observed: 'Orca のポップオーバーはワークスペースと外部ポートを別集計し、行にアドレスのコピー・ブラウザーで開く・プロセス停止を表示する。',
    contract: '現在のワークスペースと許可されたホストの観測を、対象・鮮度付きで表示する。その他の可視範囲は別区分とし、端末の状態が取れない場合は未取得と示す。コピーと開くは対象行に対する利用者の操作で行う。',
    stateModel: 'Host → Workspace → PortObservation; protocol, local port, source, observed time, attribution, live/stale/unavailable',
    boundary: '初回の履行範囲は観測、コピー、開く。プロセス停止や外部公開を伴う転送は個別の権限が必要で、Launcher の起動契約には含めない。',
  },
  {
    surfaceId: 'hosts', productId: 'awai-launcher', name: 'Hosts 一覧',
    placement: '右下に接続状態、タップで接続管理 APK の Hosts を開く。Ports から同じホスト詳細にも遷移できる。',
    referenceStatus: 'orca-menu-opened',
    observed: 'Orca のリモートホストメニューで接続済みの一覧と「リモートホストを管理…」を確認。接続・再接続操作は未実施。',
    contract: 'ローカルと登録済みリモートを区別し、接続状態、最後の確認時刻、現在の対象を表示する。切断時は対象への操作を無効化し、明示的な再接続と取消の導線を出す。',
    stateModel: 'RegisteredHost; local/remote; connected, connecting, disconnected, stale; lastSeen and selectedHostId',
    boundary: '接続管理 APK がホストの登録と接続状態を所有する。Launcher の登録に SSH 鍵、接続文字列、IP アドレスを含めない。',
  },
].map(row => ({ ...row, designBaseline, observedOn, implementationStatus: 'proposed' }));

const registrations = [
  ['bots', 'bots', 'left-navigation', 'itonami-bots-apk'],
  ['accounts', 'accounts', 'footer-left', 'connection-manager-apk'],
  ['ports', 'ports', 'footer-right', 'connection-manager-apk'],
  ['hosts', 'hosts', 'footer-right', 'connection-manager-apk'],
].map(([surfaceId, route, slot, apkRole]) => ({
  entryId: `desktop-${route}`, surfaceId, name: route, route, slot, apkRole,
  registrationState: 'design-only',
  installIdentity: 'packageName、exported Activity、署名証明書 SHA-256 とサポートする契約版を製品設定で固定。実際の識別子は APK 作成時に承認する。',
  launchContract: '登録・署名・Activity の照合後に明示 Intent で固定ルートを開く。対象のワークスペース ID は必要時のみ渡し、受け側で Android ユーザーとアクセス権を再確認する。',
  fallback: '未導入、署名不一致、契約不一致では入口を非表示または利用不可とし、理由を状態表示する。',
}));

type Target = readonly [
  id: string, surfaceId: string, name: string, unit: string, operator: 'lte' | 'gte' | 'eq',
  target: number, protocol: string,
];
const targets = [
  ['layout-occlusion', 'desktop-layout', '操作領域への重なり', 'px', 'eq', 0,
    '1280×720・1920×1080で、全幅設定のタイトル・戻る・入力領域との最大の重なりを画面座標で測る。'],
  ['bots-resume', 'bots', '同じ会話と作業詳細への復帰', '成功回', 'eq', 10,
    '別 APK へ移動して Bots に戻る操作を10回。Bot ID、会話 ID、作業 ID が全て一致した回数。'],
  ['bots-resume-time', 'bots', '作業に戻るまでの P95', 'ms', 'lte', 1000,
    'ウォーム状態で選択から同じ会話と作業詳細が操作可能になるまでを30回測る。時計は Android 側で統一。'],
  ['accounts-two-connections', 'accounts', '同一プロバイダーの接続数', '接続', 'gte', 2,
    '隔離済みの2テスト接続を追加し、一方の有効期限切れで他方が利用可能なことを確認。'],
  ['accounts-cross-use', 'accounts', '誤アカウントでの実行', '件', 'eq', 0,
    '切り替え・期限切れ・取消・実行中切り替えを含む10試行で実際の connectionId を照合する。'],
  ['ports-open', 'ports', 'Ports 一覧までの操作数', '操作', 'lte', 1,
    'Launcher の右下から、現在の対象と取得状態を含む一覧までのクリック数を数える。'],
  ['ports-identity', 'ports', 'ポートの帰属や鮮度の誤表示', '件', 'eq', 0,
    '同じ番号を持つ2ホスト、停止したポート、未観測ホストを用意。10件の期待する表示と比較。'],
  ['hosts-state', 'hosts', '接続状態の反映時間 P95', 'ms', 'lte', 2000,
    '状態イベントの受信からラベル更新までを30回測る。ネットワーク自体の故障検出時間は別計測。'],
  ['hosts-wrong-target', 'hosts', '誤ホストへの操作', '件', 'eq', 0,
    '同名の2ホスト、切断、再接続、ワークスペース切替で、期待する hostId を10試行とも照合。'],
  ['apk-admission', 'desktop-layout', '非承認 APK の起動', '件', 'eq', 0,
    '未導入、別署名、Activity 無効、対応外の契約版、異なる Android ユーザーを使う否定試験。'],
] as const satisfies readonly Target[];

export const desktopExperienceCatalog = {
  AndroidDesktopSurface: surfaces,
  AndroidLauncherRegistration: registrations,
  AndroidDesktopAcceptanceTarget: targets.map(([targetId, surfaceId, name, unit, operator, targetValue, protocol]) =>
    ({ targetId, surfaceId, name, unit, operator, targetValue, protocol, measurementStatus: 'not-measured' })),
};
