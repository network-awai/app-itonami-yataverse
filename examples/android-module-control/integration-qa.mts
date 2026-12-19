const awaiOs = 'https://github.com/network-awai/awai-os';
const revision = '4ec24c8d7d39376106b41e5ff9bfd89727160289';
const source = `${awaiOs}/blob/${revision}`;
const issues = 'https://linear.app/kotobalabs/issue';
const runtimeIssue = `${issues}/AWAI-4249`;
const launcherPr = `${awaiOs}/pull/623`;
const inferencePr = `${awaiOs}/pull/625`;
const chatSource = `${source}/otehon/shell/src/shell/bot_chat.cljs#L328-L355`;
const inferenceSource = `${source}/apps/murakumo/README.md`;
const ipcSource = `${source}/apps/murakumo/src-tauri/gen/android/app/src/main/java/network/awai/murakumo/Models.kt#L157-L163`;
const netSource = `${source}/apps/murakumo-net/README.md`;
const homeSource = `${source}/android/client/client.js#L127-L131`;
const normalPackagePr = `${awaiOs}/pull/196`;
const targetFilesRecord = `${issues}/AWAI-3064#comment-95bbaa5c-d761-498c-ad76-0b1e1c9c3cfd`;

export const androidApps = [
  {
    appId: 'awai-launcher-android', productId: 'awai-launcher', name: 'Awai Launcher',
    packageName: 'com.android.launcher3', status: 'baseline-packaged-pilot-in-draft',
    definition: 'Launcher3QuickStep をベースに HOME、Recents とアプリの起動を担う非自律のシステムアプリ。',
    sourceUrl: launcherPr,
  },
  {
    appId: 'itonami-android', productId: 'itonami', name: 'Itonami',
    packageName: 'network.itonami.app', status: 'observed-development-package',
    definition: 'Itonami の Android アプリ。Bot の選択・会話と実行基盤への接続を提供し、端末内推論を Murakumo に要求する。',
    sourceUrl: `${source}/apps/itonami/README.md`,
  },
  {
    appId: 'murakumo-android', productId: 'murakumo', name: 'Murakumo',
    packageName: 'network.awai.murakumo', status: 'observed-development-package',
    definition: 'ローカル推論 API とモデルのロード・アンロードを担当する Android アプリ。インターネット権限を持たない。',
    sourceUrl: inferenceSource,
  },
  {
    appId: 'murakumo-net-android', productId: 'murakumo-net', name: 'Murakumo Net',
    packageName: 'network.awai.murakumo.net', status: 'source-defined-companion-package',
    definition: '明示承認されたモデルを取得・検証し、Murakumo に渡す Android コンパニオンアプリ。',
    sourceUrl: netSource,
  },
  {
    appId: 'manimani-android', productId: 'manimani', name: 'Manimani',
    status: 'proposed-package-unassigned',
    definition: '利用者が承認して開始・停止する常駐エージェントと音声会話の独立 Android アプリ案。パッケージ名は未決定。',
    sourceUrl: runtimeIssue,
  },
];

export const terms = [
  {
    termId: 'app', name: 'App（Android アプリ）',
    definition: 'Android のパッケージ ID で識別され、APK としてビルド・インストールされる配布単位。システムアプリも含む。製品概念、Bot、他の APK 内の画面とは別の識別子を持つ。',
    sourceUrl: `${source}/android/desktop/mainline-standard-apps/README.md`,
  },
  {
    termId: 'itonami', name: 'Itonami',
    definition: 'Bot の実行、個別の権限、profile・wallet・DID と自律経済を扱うエージェントハーネスの正式製品名。Android アプリの表示名も Itonami。',
    sourceUrl: `${issues}/AWAI-4247`,
  },
  {
    termId: 'build-inclusion', name: 'ビルド収録',
    definition: '対象ビルドの target-files と APK のバイトで、対象アプリまたは機能がイメージに含まれることを照合した状態。',
    sourceUrl: targetFilesRecord,
  },
  {
    termId: 'on-demand-model-load', name: 'モデルの遅延ロード',
    definition: '承認済み推論要求を受けた時点で、導入と検証を済ませた既定モデルをロードする。既にロード済みのモデルは再利用する。',
    sourceUrl: inferencePr,
  },
  {
    termId: 'android-ipc-signature-match', name: 'Android IPC の同一署名照合',
    definition: 'パッケージの許可リストに加え、PackageManager が呼び出し元と提供元の署名一致を認めることを求める現行 IPC 契約。',
    sourceUrl: ipcSource,
  },
  {
    termId: 'standalone-android-apk', name: '独立 Android APK',
    definition: '独自の Android package と Activity を持つ配布単位。Manimani では Home からの明示的な引き継ぎと、利用者が制御するマイク・常駐のライフサイクルを指す。',
    sourceUrl: runtimeIssue,
  },
];

export const integrationQaItems = [
  {
    qaId: '7735hs-launcher-623-inclusion', appId: 'awai-launcher-android', termId: 'build-inclusion',
    name: 'Awai Launcher #623 の収録と HOME・Recents', status: 'not-in-inspected-build',
    unverified: '左レールを含む Soong ビルド、製品イメージでの収録、7735HS での表示と操作。',
    acceptance: '対象 target-files と APK のハッシュおよび DEX を照合し、HOME、Recents、アプリ起動・切替、右側の実ウィンドウ位置、全画面専用アプリ、ロック時とタスクバー設定を確認する。',
    trackingUrl: `${issues}/AWAI-4244`,
  },
  {
    qaId: '7735hs-itonami-on-demand-load', appId: 'itonami-android', termId: 'on-demand-model-load',
    name: 'Itonami の会話画面から Murakumo の遅延ロード', status: 'blocked-in-chat-source',
    unverified: '製品 APK の会話画面から、手動ロードなしで承認済みの初回要求が Murakumo に到達すること。',
    acceptance: '既定モデル導入済み・未ロードの状態から会話を送信し、利用者確認後に初回ロードと返答を確認する。拒否、未導入、キャンセル、アンロード後の再要求も確認する。',
    trackingUrl: runtimeIssue,
  },
  {
    qaId: '7735hs-murakumo-ipc-signatures', appId: 'murakumo-android', termId: 'android-ipc-signature-match',
    name: 'Murakumo IPC と製品 APK の署名', status: 'product-certificates-unverified',
    unverified: 'Itonami、Murakumo、Murakumo Net の製品 APK 証明書と Android IPC の受入。',
    acceptance: '実 APK の証明書ダイジェストを照合する。許可済みの同一署名で推論とモデル引き渡しが成立し、異なる署名または許可外パッケージが拒否されることを確認する。',
    trackingUrl: `${issues}/AWAI-4094`,
  },
  {
    qaId: '7735hs-manimani-standalone-apk', appId: 'manimani-android', termId: 'standalone-android-apk',
    name: 'Home から Manimani 別 APK への引き継ぎ', status: 'standalone-not-implemented',
    unverified: '別 APK のビルド収録、Home からの起動、利用者承認付き常駐・停止、人の発話による音声会話。',
    acceptance: '独立 APK の package・Activity と起動先、ユーザー承認前に開始しないこと、マイク権限の拒否・撤回、停止後のマイクと実行の解放、Itonami への認証済み接続、人の発話から応答までを確認する。',
    trackingUrl: runtimeIssue,
  },
].map(item => ({ ...item, target: 'Awai OS Meiji / Ryzen 7 7735HS x86_64' }));

const historicalQaEvidence = [
  {
    evidenceId: 'launcher-623-draft', qaId: '7735hs-launcher-623-inclusion', scope: 'draft-source-and-resource-check',
    reference: 'Awai OS #623 / e982688c', finding: '左レールのソースと固定版へのパッチ適用、AAPT2 リソース検査の記録。',
    limitation: 'Soong モジュールビルド、製品イメージ収録と実機動作は未検証。', sourceUrl: launcherPr,
  },
  {
    evidenceId: 'launcher-1796262941-target-files', qaId: '7735hs-launcher-623-inclusion', scope: 'target-files-inspection',
    reference: '1796262941 / first-product/prepared-target-files.zip',
    artifactSha256: '1574835d8c4f883d9c0144143582c8affa3c5e54bac6878b3f173521d82dbb56',
    finding: 'Quickstep と PRESIGNED の Itonami Store v16 を収録。Quickstep の DEX に ItonamiTaskbar がなく、Itonami 本体、Murakumo、独立 Manimani APK もこの候補に未収録。',
    limitation: 'user/test-keys の署名前成果物を静的照合。署名済み出荷イメージや実機起動の証跡は未確認。',
    sourceUrl: targetFilesRecord,
  },
  {
    evidenceId: 'itonami-625-merged', qaId: '7735hs-itonami-on-demand-load', scope: 'merged-source-and-component-tests',
    reference: 'Awai OS #625 / 62a3e259', finding: '利用者が承認した Itonami のテキスト要求で遅延ロードする Murakumo 側の処理を統合。Android SDK コンパイルとコンポーネント試験の記録あり。',
    limitation: '製品イメージでの会話画面からの到達を検証していない。', sourceUrl: inferencePr,
  },
  {
    evidenceId: 'itonami-chat-loaded-gate', qaId: '7735hs-itonami-on-demand-load', scope: 'pinned-source-inspection',
    reference: revision, finding: 'ローカル会話画面はテキストの status.loaded が true になるまで送信を禁止する。未ロードのままでは #625 の処理に到達しない。',
    limitation: 'この条件は会話画面に適用される。別の Murakumo 推論パネルには同じ送信制限がない。', sourceUrl: chatSource,
  },
  {
    evidenceId: 'murakumo-ipc-source-contract', qaId: '7735hs-murakumo-ipc-signatures', scope: 'pinned-source-inspection',
    reference: revision, finding: '推論 IPC はパッケージ許可リストと同一署名を要求する。Murakumo Net のモデル引き渡しもパッケージ名と同一署名で照合する。',
    limitation: '製品 APK の証明書と Binder の実機受入は未確認。', sourceUrl: ipcSource,
  },
  {
    evidenceId: 'murakumo-publisher-key-decision', qaId: '7735hs-murakumo-ipc-signatures', scope: 'publisher-signing-decision',
    reference: 'AWAI-4094 / 2026-12-03', finding: '初回出荷用の新規発行元鍵を使う方針の記録。異なる証明書で署名すると現行 IPC の署名条件を満たさない。',
    limitation: '方針決定時点の記録。証明書の割り当て、署名済み APK、IPC の試験結果は未確認。',
    sourceUrl: `${issues}/AWAI-4094#comment-5a2cda13-24a1-4f6d-9a24-8f3beb4c028d`,
  },
  {
    evidenceId: 'murakumo-publisher-role-record', qaId: '7735hs-murakumo-ipc-signatures', scope: 'osdk-signing-policy',
    reference: 'Yataverse #114 / 1e21de6',
    finding: '出荷 Ontology は Itonami、Murakumo、Gaka、Dougaka に共通の Murakumo IPC 発行元ロールを記録する。',
    limitation: '鍵作成の承認とロールの記録。実 APK の証明書は未照合で、Murakumo Net はこの4件の発行元ロールの対象一覧にない。',
    sourceUrl: 'https://github.com/network-awai/app-itonami-yataverse/pull/114',
  },
  {
    evidenceId: 'manimani-home-opens-itonami', qaId: '7735hs-manimani-standalone-apk', scope: 'pinned-source-inspection',
    reference: revision, finding: '現行 Awai Home は Manimani の入口から network.itonami.app を通常起動する。#623 の左レールも Itonami を開く。',
    limitation: '独立 Manimani package と Activity への起動経路は未実装。', sourceUrl: homeSource,
  },
  {
    evidenceId: 'manimani-old-7735hs-synthetic-voice', qaId: '7735hs-manimani-standalone-apk', scope: 'historical-physical-development',
    reference: 'Awai OS #196 / physical development head bb415d3',
    finding: '旧 x86_64 開発機の Itonami 内で合成音声、端末内 ASR、選択 Bot/Muse、端末内再生を確認。',
    limitation: '合成音声の証跡。独立 APK、人の発話、署名済み 7735HS A/B 製品版はいずれも未検証。', sourceUrl: normalPackagePr,
  },
].map(row => ({ ...row, recordedOn: '2026-12-03' }));

export const integrationQaEvidence = [
  ...historicalQaEvidence,
  {
    evidenceId: 'buildhost-20261204-itonami-launch-and-local-text', qaId: '7735hs-murakumo-ipc-signatures',
    scope: 'isolated-buildhost-vm-runtime', recordedOn: '2026-12-04',
    reference: 'buildhost/awai-4244-native-N3A38x/vm-qa/apps · 60-independent-apps.png · 71-inference-consent.png · 72-local-inference.png',
    artifactSha256: '9ae3ae5a1ecc07197927fa685b37f9d80f0fd05f89f1882bc8d5a7923a5e9771',
    finding: 'Itonami は独立 APK として起動。個別承認のダイアログから Murakumo にテキスト生成を要求し、応答 Hello! を会話画面で観察。両 APK の署名証明書 SHA-256 は 24cb740848c3fd946decb46f3d0b6b871b7d3ce097a30eb30f5ddcd5d81c67f4。',
    limitation: '検証 VM で手動ロードしたモデルを利用。Itonami を開き直すとロード状態を取得。Bot 実行にはウォレットまたはスマートフォンによる認証が必要。7735HS と出荷イメージは未検証。',
  },
  {
    evidenceId: 'buildhost-20261204-murakumo-launch-and-model-load', qaId: '7735hs-murakumo-ipc-signatures',
    scope: 'isolated-buildhost-vm-runtime', recordedOn: '2026-12-04',
    reference: 'buildhost/awai-4244-native-N3A38x/vm-qa/apps · 62-murakumo-launch.png · 67-model-loaded.png',
    artifactSha256: '92203413174d7a24aed93cf6471c468936e40d7759ea58e12cff7b3c610fcd36',
    finding: 'Murakumo は別アプリとして起動。SHA-256 9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031 の Qwen3 0.6B Q8_0 をファイルから取り込み、CPU エンジンでロードした。',
    limitation: 'モデルは検証 VM 上で明示的にインポート。Murakumo Net の引き渡し、異署名拒否、7735HS は未検証。',
  },
];
