const decisionUrl = 'https://linear.app/kotobalabs/issue/AWAI-4250';
const codexGuide = 'https://developers.openai.com/training/walkthroughs/using-your-computer-and-browser';
const androidSource = 'https://github.com/network-awai/awai-os/blob/9639d4eda1df27eeba5a49e77ee3ebcca86e4fb5/apps/itonami/src-tauri/gen/android/app/src/main/java/network/itonami/app';
const screenTools = androidSource + '/ScreenToolsPlugin.kt';
const screenNavigation = androidSource + '/ScreenNavigationService.kt';
const secureWindowSourceUrl = 'https://developer.android.com/reference/android/view/WindowManager.LayoutParams#FLAG_SECURE';

export const screenCapabilities = [
  {
    capabilityId: 'android-appshot', name: 'Android Appshot', referenceName: 'Appshots',
    androidAdapter: 'MediaProjection の単一アプリ共有を使い、選択された画面の1フレームと取得可能なテキストだけを一時プレビューへ渡す。',
    androidSourceUrl: 'https://developer.android.com/media/grow/media-projection',
    implementationEvidenceUrl: screenTools,
    implementationEvidence: 'Itonami Screen Tools は前面 Activity で Android の同意画面を使った録画を要求する。単発の添付は今回確認したソースでは観測していない。',
    evidenceStatus: 'source-observed-partial',
    consent: '取得のたびに本人が対象を選び、Android の同意画面で許可する。添付の確定はプレビューで行う。後続の保存と外部送信には別の同意が必要。',
    scope: 'OS が照合した Android のプロファイル、アプリ、ウィンドウ、取得時刻を添える。出所が確認できない場合は添付を拒否。',
    protection: 'FLAG_SECURE とプロファイル制限を守り、保護された画素やテキストを渡さない。保護状態が不明なら拒否。',
    retention: '既定は端末内の一時プレビュー。確定しない画像やテキストは破棄し、履歴保存や外部アップロードは既定で無効。',
    stop: '1フレームの取得、キャンセル、対象変更または OS の投影停止でリソースを解放。',
    verificationPending: '7735HS で単一ウィンドウ、出所、拒否、保護画面と停止後の画面取得不可を確認。',
  },
  {
    capabilityId: 'android-computer-history', name: 'Android Computer History', referenceName: 'Computer History',
    androidAdapter: 'OS が選択範囲を確認した履歴項目をアプリ専用の端末内ストレージに記録し、検索・削除を提供する。',
    androidSourceUrl: 'https://developer.android.com/training/data-storage/app-specific',
    implementationEvidenceUrl: screenTools,
    implementationEvidence: '確認した Screen Tools の録画操作は、範囲付き履歴の索引、保管または検索を示す証拠ではない。',
    evidenceStatus: 'not-observed-in-reviewed-source',
    consent: '既定は無効。本人が保存を有効にして対象アプリ、期間と保存データ種別を決める。検索・利用も承認済み範囲の端末内に限定。',
    scope: '許可済みアプリとプロファイルの、本人が選んだ履歴項目のみを対象とする。常時収集は既定で無効。',
    protection: '保護画面、秘匿入力、対象外プロファイルを索引やログに書き込まない。',
    retention: '期限と容量を設け、手動削除と期限切れで元データ、索引、派生プレビューを削除。既定で同期、バックアップ、外部アップロードを行わない。',
    stop: '停止または承認の撤回で新規収集を止める。停止と削除の履歴は内容を含めない監査記録で確認できる。',
    verificationPending: '7735HS で既定無効、対象除外、期限切れ、検索範囲、削除と再起動後の停止を確認。',
  },
  {
    capabilityId: 'android-computer-use', name: 'Android Computer Use', referenceName: 'Computer use',
    androidAdapter: 'Android AccessibilityService のウィンドウ情報と許可済みの入力を、OS が仲介するタスクセッションで使う設計。',
    androidSourceUrl: 'https://developer.android.com/reference/android/accessibilityservice/AccessibilityService',
    implementationEvidenceUrl: screenNavigation,
    implementationEvidence: 'Screen Navigation のアクセシビリティ実装は、明示的に有効化した場合の GLOBAL_ACTION_RECENTS のみ。イベントを破棄し、一般 UI ツリーやジェスチャー操作は未確認。',
    evidenceStatus: 'source-observed-partial',
    consent: '本人が観察するタスク、対象と期限を許可し、入力は具体的な操作ごとに別途承認する。',
    scope: '許可されたタスクのアプリ、ウィンドウとプロファイルを読み取り前・入力前に照合。対象が変わるか特定できない場合は操作を拒否。',
    protection: '保護された画面や秘匿入力は観察・操作の対象から外す。入力承認を画面データの外部送信へ流用しない。',
    retention: '端末内に承認、対象、実行結果と停止理由の最小限の監査情報だけを記録。画素、取得テキストや入力値の保存と外部送信は既定で無効。',
    stop: '本人による停止、対象外への遷移、ロック、期限切れまたは権限撤回で観察と入力を止め、保留中の操作も無効にする。',
    verificationPending: '7735HS で UI 照合、許可入力、対象逸脱時の拒否、本人停止、権限撤回とその監査を確認。',
  },
].map(capability => ({
  ...capability, status: 'proposed', referenceUrl: codexGuide, secureWindowSourceUrl, decisionUrl,
}));

const roles = [
  { productId: 'manimani', role: 'request-and-review',
    responsibility: '本人に対象・範囲を示し、依頼、プレビュー、拒否、停止、履歴削除の操作を提供する。常駐状態は承認を代替しない。',
    sourceUrl: 'https://github.com/network-awai/app-manimani/tree/2748b416785900f62145a1f724a209ea99bda6cc',
    sourceEvidence: 'この app-manimani リビジョンからは Android ネイティブホストを確認していない。' },
  { productId: 'itonami', role: 'dispatch-and-audit',
    responsibility: 'Bot ハーネスで本人の依頼を OS へ仲介し、許可済みタスクの結果を受けて内容を含まない監査記録を扱う。',
    sourceUrl: screenTools,
    sourceEvidence: '既存の Android Screen Tools は同意付き録画や限定されたナビゲーションを提供する。' },
  { productId: 'awai-os', role: 'enforce-permissions-and-stop',
    responsibility: 'Android のアプリ、ウィンドウ、プロファイル、保護状態、同意と停止を強制し、拒否時は結果も入力も渡さない。',
    sourceUrl: secureWindowSourceUrl,
    sourceEvidence: 'Android の保護画面の仕様を参照する。Awai OS の各機能への統合は検証待ち。' },
] as const;

export const screenCapabilityBindings = screenCapabilities.flatMap(({ capabilityId }) => roles.map(binding => ({
  bindingId: `${capabilityId}:${binding.productId}`,
  capabilityId,
  ...binding,
  status: 'proposed',
})));
