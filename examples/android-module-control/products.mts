const decisionUrl = 'https://linear.app/kotobalabs/issue/AWAI-4247';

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
    responsibility: 'Manimani を含む Bots の実行と自律経済の基盤。Bot の profile、wallet、DID と個別の権限を扱う。',
    androidIdentity: 'network.itonami.app', identityStatus: 'observed-package',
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
  ['awai-store-platform', 'awai-store', 'uses-android-install-authority', 'awai-os'],
  ['itonami-store-economy', 'itonami-store', 'serves-bot-dapp-distribution-for', 'itonami'],
].map(([relationshipId, subjectId, relationship, objectId]) => ({
  relationshipId, subjectId, relationship, objectId,
}));
