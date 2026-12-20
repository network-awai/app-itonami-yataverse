# Murakumo Cloud の OpenAI API 互換契約

クライアントの接続先は `https://api.murakumo.cloud/v1` とする。SDK の `baseURL` または `base_url` をこの URL に向け、Murakumo のトークンを Bearer 認証で送る。モデル名には `GET /models` で当該トークンに公開された Murakumo のモデル ID を使う。

| API | 初回の契約 | 現在の根拠 |
| --- | --- | --- |
| `GET /models` | OpenAI 形式のモデル一覧。権限と稼働中の登録モデルを反映 | 公開ルート未確認 |
| `POST /chat/completions` | テキストと既存クライアントを維持。非ストリームと SSE を個別に受入 | ゲートウェイソースにルートあり |
| `POST /responses` | ステートレスなテキスト入出力を先行。SSE を後続検証 | 設計 |
| `POST /images/generations` | 同期の PNG 一枚、`data[].b64_json`。対応サイズのみ | ゲートウェイソースにルートあり |
| `POST /videos` | SDK の multipart 入力から動画ジョブを作成 | 設計 |
| `GET /videos/{video_id}` | 動画ジョブの状態と取得可能な進捗・失敗情報 | 設計 |
| `GET /videos/{video_id}/content` | 完了した動画の MP4 本体 | 設計 |

公式仕様は [Models](https://developers.openai.com/api/reference/resources/models/methods/list)、[Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)、[Responses](https://developers.openai.com/api/reference/resources/responses/methods/create)、[Images](https://developers.openai.com/api/reference/resources/images/methods/generate)、[Videos](https://developers.openai.com/api/reference/resources/videos/methods/create) を参照する。

## Semantics

モデル ID、入出力、許可条件、対象ジョブの所有権を API ごとに定義する。能力の範囲外のオプションは対象パラメータ付きの 400 で拒否する。エラーは `error.message`、`error.type`、`error.param`、`error.code` の形式で返し、認証、権限、存在、レート制限と基盤障害を 401・403・404・429・5xx で区別する。内部例外と資格情報はレスポンスに含めない。

## Kinetics

Chat Completions の SSE は `chat.completion.chunk` と `[DONE]` で検証する。Responses の SSE は `response.created`、`response.output_text.delta`、`response.completed` などの型付きイベントで別に検証する。動画は `queued`、`in_progress`、`completed` または `failed` を返す。完了したジョブから動画を取得し、生成が受理された後の画面側の再試行は同じジョブ ID を使う。

## Dynamic

公開モデル、対応するサイズと動画尺、状態、利用量、成果物の有効期限は、実バックエンドの情報を反映する。取得できなかった計測値は未測定として扱う。SDK 受入では HTTP 状態と応答構造、ストリーム終端、ジョブ所有権、MP4 の映像ストリーム・長さ・SHA-256 を観測する。

## 導入順と受入

最初に Models と既存 Chat Completions の互換契約をテストで固定し、Responses のテキスト、同期画像、非同期動画の順に受入を行う。OpenAI の Python・TypeScript SDK をローカル契約テストに向け、成功、無効モデル、未対応パラメータ、認証失敗、ジョブの越権取得拒否を測る。公開サービスへの SDK 接続試験は独立の受入項目にする。

Dougaka が使う `generation.murakumo.cloud/api/v1/generation/*` は既存の契約として維持する。互換アダプターは API サービス側に置く。クライアントの接続先を追加する際は、Kotoba のブローカーに操作ごとの送信先、方法、データ種別を宣言し、画面で個別に同意を得る。既存の動画ジョブの取消と OpenAI の動画削除は別の操作として扱う。

## 2026-12-04 セッション終了時点

ローカル OSDK の `MurakumoOpenAiApiRoute` に7ルートを収録し、テストで読み出した。サービスの互換アダプターの実装と OpenAI SDK による通信試験は未実施。実装再開時はゲートウェイのソースから既存 Chat Completions を固定し、最初に Models の一覧と権限を契約テストに加える。

Android の推論、画像、動画の観測は [生成 QA の記録](generation-qualification-evidence.json) に収録した。ローカル実測と製品版の受入は [標準アプリの出荷課題](https://linear.app/kotobalabs/issue/AWAI-4094) で追跡する。
