const decisionUrl = 'https://linear.app/kotobalabs/issue/AWAI-4247';
const runtimeIssue = 'https://linear.app/kotobalabs/issue/AWAI-4249';

export const products = [
  {
    productId: 'awai-os', name: 'Awai OS', role: 'android-platform', autonomy: 'non-autonomous',
    responsibility: 'Android 基盤。アプリ起動、ウィンドウ、端末権限、鍵と署名付き OTA を担う。',
    androidIdentity: 'Android AOSP / 7735HS', identityStatus: 'target',
  },
  {
    productId: 'awai-launcher', name: 'Awai Launcher', role: 'system-launcher', autonomy: 'non-autonomous',
    responsibility: '左側のエージェント・会話・アプリと右側の作業領域を提供する。宣言済み MCP 操作の仲介と Android APK への引き継ぎを担う。',
    androidIdentity: 'com.android.launcher3 / Launcher3QuickStep', identityStatus: 'candidate',
  },
  {
    productId: 'itonami', name: 'Itonami', role: 'bot-economy-runtime', autonomy: 'autonomous-bots',
    responsibility: 'Itonami はエージェントハーネスと Bot の自律経済を提供する製品。Android アプリは network.itonami.app。Bot の profile、wallet、DID と個別の権限を扱う。',
    androidIdentity: 'network.itonami.app', identityStatus: 'observed-package',
  },
  {
    productId: 'murakumo', name: 'Murakumo', role: 'local-inference-runtime', autonomy: 'non-autonomous',
    responsibility: '端末内で推論 API とモデルのロード・アンロードを提供する。推論プロセスはインターネットへ接続せず、モデル取得は Murakumo Net の経路を使う。',
    androidIdentity: 'network.awai.murakumo', identityStatus: 'candidate',
  },
  {
    productId: 'murakumo-net', name: 'Murakumo Net', role: 'model-distribution-service', autonomy: 'unspecified',
    responsibility: '明示的な取得操作に対してモデル成果物を配布する。端末内推論へのプロンプトは配布経路に含めない。',
    androidIdentity: 'network.awai.murakumo.net', identityStatus: 'source-defined-companion-package',
  },
  {
    productId: 'manimani', name: 'Manimani', role: 'resident-agent', autonomy: 'user-authorized-resident-agent',
    responsibility: '常駐エージェントの製品方針。開始と停止は OS のライフサイクルに従い、音声・マイクと外部操作には該当する利用者同意を適用する。',
    androidIdentity: 'separate Android app', identityStatus: 'proposed-resident-integration',
  },
  {
    productId: 'awai-store', name: 'Awai Store', role: 'android-app-distribution', autonomy: 'non-autonomous',
    responsibility: 'Awai OS 用 Android アプリの配布と更新。署名付きリポジトリ、PackageInstaller、OS の AIDL 更新サービスを使う。',
    androidIdentity: 'network.awai.store', identityStatus: 'proposed-binding-for-legacy-package',
  },
  {
    productId: 'itonami-store', name: 'Itonami Store', role: 'bot-dapp-distribution', autonomy: 'unspecified',
    responsibility: 'Itonami の Bot と dapp の発見・配布。Bot と dapp の実行・経済操作は Itonami が担う。',
    androidIdentity: 'undecided', identityStatus: 'not-established',
  },
].map(product => ({ ...product, decisionUrl }));

export const productRelationships = [
  ['launcher-platform', 'awai-launcher', 'runs-on', 'awai-os'],
  ['itonami-platform', 'itonami', 'runs-on', 'awai-os'],
  ['launcher-itonami', 'awai-launcher', 'opens-app-and-brokers-declared-tools', 'itonami'],
  ['manimani-os', 'manimani', 'uses-explicit-lifecycle-and-consent-from', 'awai-os'],
  ['manimani-itonami', 'manimani', 'uses-bot-runtime-from', 'itonami'],
  ['murakumo-model-delivery', 'murakumo', 'obtains-models-via', 'murakumo-net'],
  ['awai-store-platform', 'awai-store', 'uses-android-install-authority', 'awai-os'],
  ['itonami-store-economy', 'itonami-store', 'serves-bot-dapp-distribution-for', 'itonami'],
].map(([relationshipId, subjectId, relationship, objectId]) => ({
  relationshipId, subjectId, relationship, objectId,
}));

export const designReferences = [
  {
    referenceId: 'orca', name: 'Orca', publisher: 'Stably AI',
    sourceUrl: 'https://github.com/stablyai/orca',
    evidence: '公開リポジトリはエージェントの起動、複数エージェントの作業領域、ツールの切り替えを説明する。',
  },
  {
    referenceId: 'ollama', name: 'Ollama', publisher: 'Ollama',
    sourceUrl: 'https://docs.ollama.com/faq#how-do-i-keep-a-model-loaded-in-memory-or-make-it-unload-immediately',
    supplementalUrl: 'https://docs.ollama.com/api/pull',
    evidence: 'Local FAQ は API のモデル常駐とアンロードを、Pull API はモデルの取得を説明する。',
  },
  {
    referenceId: 'openai-dots', name: 'OpenAI Dots', publisher: 'OpenAI',
    sourceUrl: 'https://openai.com/index/introducing-dots/',
    evidence: '会話での呼称は Codex Dots。OpenAI の公式発表は継続的に稼働する Dots と Codex へのタスク委譲を説明する。',
  },
  {
    referenceId: 'codex', name: 'Codex', publisher: 'OpenAI',
    sourceUrl: 'https://developers.openai.com/codex/app-server/',
    evidence: 'App Server の仕様はスレッド、ターン、イベントと承認を扱うエージェントの実行接点を説明する。',
  },
].map(reference => ({ ...reference, reviewedOn: '2026-12-03' }));

export const productReferences = [
  {
    mappingId: 'launcher-orca', productId: 'awai-launcher', referenceId: 'orca',
    scope: 'エージェントやアプリを起動し、作業領域を切り替える OS 上の Launcher の設計。',
    boundary: 'Awai Launcher は非自律。起動や切り替えを担い、Bot 実行は Itonami が担う。',
    verificationPending: '7735HS の HOME、Recents、アプリ切り替えと宣言済み操作の引き継ぎ。',
    trackingUrl: 'https://linear.app/kotobalabs/issue/AWAI-4244',
  },
  {
    mappingId: 'murakumo-ollama', productId: 'murakumo', referenceId: 'ollama',
    scope: '推論コアとローカル API、モデルのオンデマンドロード・アンロード、モデル取得の設計。',
    boundary: '推論プロセスはインターネットへ接続しない。モデルは Murakumo Net の経路で明示的な承認を経て取得し、配布元とダイジェストを検証する。',
    verificationPending: '7735HS のネイティブ推論、メモリ回収、承認付きモデル取得とダイジェスト照合。',
    trackingUrl: runtimeIssue,
  },
  {
    mappingId: 'manimani-dots', productId: 'manimani', referenceId: 'openai-dots',
    scope: '利用者が開始・停止でき、継続して作業を支援する常駐エージェントの製品方針。',
    boundary: '常駐の有効化・停止、音声・外部操作は Awai OS のライフサイクルと利用者同意に従う。',
    verificationPending: '独立 APK と音声 UI、開始・停止、再起動時の状態、マイク同意と撤回を 7735HS で検証。',
    trackingUrl: runtimeIssue,
  },
  {
    mappingId: 'itonami-codex', productId: 'itonami', referenceId: 'codex',
    scope: '会話、ターン、ツール、承認を扱うエージェントハーネスの設計。',
    boundary: 'Bot の profile、wallet、DID と自律経済は Itonami が担う。Bot の操作には個別の権限を適用する。',
    verificationPending: 'Android 上の Bot ライフサイクルとツールの権限、経済操作の承認・実行を各製品タスクで検証。',
    trackingUrl: decisionUrl,
  },
].map(mapping => ({ ...mapping, relationship: 'conceptual-reference', decisionUrl }));
