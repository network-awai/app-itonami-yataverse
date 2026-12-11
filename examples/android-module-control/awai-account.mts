const source = 'https://github.com/network-awai/awai-os/blob/e982688c87c1b25fcbbc880ebed9eca493975526';
const identity = source + '/otehon/shell/src/identity/link.js';
const policyId = 'awai-account';

export const awaiAccountCatalog = {
  AwaiAccountPolicy: [{
    policyId, name: 'Awai Account',
    identifier: '本人が管理する Web3 DID。ウォレットは did:pkh、Awai パスキーは did:key。照合前の別 DID は別アカウント。',
    deviceIdentifier: '端末鍵の did:key をアカウント DID と別に保持する。',
    setupOwner: 'OS 初期セットアップから Awai Home のアカウント画面へ引き継ぐ。Awai Home が本人確認と端末連携を担当。',
    setupPolicy: 'セットアップ中にウォレット署名または Awai パスキーを案内。既存アカウントはスマートフォンでの本人確認も選択可能。スキップは未連携として記録。',
    custody: '秘密鍵・シード・PIN・パスキー資格情報は認証器側の管理。OSDK は方式と検証結果の台帳。',
    lifecycle: '本人確認 → 端末へ連携 → 連携解除・失効。アカウント変更は新しい本人確認を要求する。',
    runtimeStatus: 'home-source-defined; privileged-setupwizard-handoff-and-production-acceptance-pending',
    sourceUrl: source + '/docs/otehon/android-shared-setup.md',
  }],
  AwaiAccountAuthentication: [
    { authId: 'wallet-siwe', policyId, name: 'Web3 ウォレット',
      didMethod: 'did:pkh:eip155:<chain-id>:<address>', ceremony: 'Awai の端末連携チャレンジへ SIWE 署名',
      verification: '署名者、チェーン、端末 DID、nonce、発行・失効時刻を検証。', sourceUrl: identity },
    { authId: 'awai-passkey', policyId, name: 'Awai パスキー',
      didMethod: 'did:key（P-256 公開鍵）', ceremony: 'awai.network の WebAuthn。端末またはスマートフォンで本人確認。',
      verification: 'RP ID、オリジン、チャレンジ、署名とユーザー検証フラグを検証。', sourceUrl: identity },
  ],
  AwaiAccountAppGrantPolicy: [{
    grantId: 'itonami-os-account', policyId, appId: 'itonami-android', name: 'Itonami への認可済みアカウント引き継ぎ',
    scope: 'Itonami が Awai Home で認可済みのアカウント DID と認証方式を読み出し、再サインインなしで使用する。',
    proofSchema: 'awai.host-account.v1',
    preconditions: '連携済みアカウント、ロック設定と解除、同じ Android ユーザー、同一署名、固定 package・provider・UID・nonce の照合。Itonami が別のアカウントでサインイン済み、または引き継ぎ停止中の場合はその選択を尊重する。',
    lifetime: '証明は発行から最大30秒。元のアカウント連携の失効時刻を上限とする。',
    freshApproval: 'Bot への送信やツール実行、ウォレット署名・取引には、各操作で所定の確認を行う。',
    denial: '未連携・ロック・署名不一致・失効時は引き継ぎを拒否。端末内会話またはサインインを提示する。',
    status: 'offline-android-emulator-verified; signed-image-and-real-account-acceptance-pending',
    runtimeEvidence: '2026-12-04 Android API 35 ARM64 オフライン、開発署名 APK。Wallet と Passkey の検証用署名から Itonami の再サインインなしの起動を確認。署名不一致と連携解除後の拒否も確認。4/4。Itonami APK SHA-256 f83dcb2d1d111eb179f052beb26659b6196ed4776578a994d857b6ffffbac2ae。',
    sourceUrl: source + '/otehon/shell/src/identity/host-account.js',
  }],
};
