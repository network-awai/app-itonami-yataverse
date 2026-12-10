# Agent identity の無料枠の台帳: 設計の記録（item 876）

## ADR 0031 D1 の例外

- ADR 0031 D1 は「bytes plane の Worker は KV、D1、Durable Object、R2 を使わない」と決めている。
- 例外は **agent identity の無料枠の台帳 `AgentIdLedger`（Durable Object 1 クラス、SQLite）だけ**。承認: item 876 の Decision msg_516a5d4a4181 と e14355。
  - 理由: 無料枠の上限は、並行と拠点の違いを越えて正確に数える必要がある。KV は上限を超えた（REPORT §4）。
  - 入れるもの: nonce、日ごとの枠カウンタ、日ごとの集計（集計は識別子を含まない）。ブロック、受領証、個人データの原本は入れない。
- この例外を、ほかの機能（E2EE の登録など）の Durable Object の根拠にしない。それぞれ別に承認を取る。
- migration（`v1-agent-id-ledger`、`new_sqlite_classes: ["AgentIdLedger"]`）を含む**最初の deploy は別のオーナー承認（e14370）**がいる。それまで wrangler.jsonc の binding は deploy されない。

## 経路のオン・オフ

- 既定はオフ。`AGENT_IDENTITY_EVAL=on`、`AGENT_ID_DOMAIN`、`AGENT_ID_URI`、`AGENT_ID_TERMS_URL`、`AGENT_ID_POLICY_URL`、secret `AGENT_ID_PEPPER` のどれかが欠けると、`AgentSIWE` は未知の方式（401）で、`/agent-id/*` は経路がない。
- **開く条件（Legal msg_2203c6ce72a5 (3)）:** さらに `AGENT_ID_ERASURE_READY=on` と secret `AGENT_ID_OPERATOR_TOKEN_SHA256` がそろうまで、経路全体（書き込み、nonce、削除・開示の請求）はオフのまま。digest は運用者の入口が認証に使う `tokenDigests` と同じ検証を通るときだけ有効（形の違う値では受付も書き込みも開かない、Dev 6225424649 の 3）。`AGENT_ID_ERASURE_READY=on` にしてよいのは、削除の管理鍵（runbook §5）がオーナーに承認され、オペレータの手順（runbook §5）が動いているときだけ。受け付けの文の「normally within the same UTC day」はこの前提で言っている。手順が整う前に開く必要が出たら、その前に文を「without delay, normally within a few days」のような正直な期間に変える（Legal msg_1241c6719fc4）。
- pepper の版の設定が壊れている（短い pepper、現在と同じ版の retired、版のない next など）と、黙って版を落とさずに経路全体をオフにする。
- **止めても受け付け済みの請求は残る（Dev 6225424649 の 2）:** `AGENT_IDENTITY_EVAL` を外す、pepper を消す、`AGENT_ID_ERASURE_READY` を外す、nonce の上限を 0 にする、のどれでも、ledger の binding と有効な operator digest があれば、状態（`GET /agent-id/requests/<id>`）と運用者の入口（`/agent-id/erasures`、完了）は同じ認可で動く（`erasureServiceOpen`）。本番の既定（operator digest なし）では `/agent-id/` は何も答えない。
- オフでも Durable Object のクラスと namespace は残る（migration で作られたもの）。

## 削除の請求（2 段階、Legal msg_2203c6ce72a5）

1. 受け付け: `POST /agent-id/requests?action=erase` に wallet の署名。台帳に請求（`e:<requestId>`、状態 `accepted`、pepper の版ごとの requester）を残し、202 で request ID、状態の URL、Legal の受け付けの文を返す。「deleted」とは言わない。
2. 完了: オペレータが受領証と索引を消したあと（runbook §5）、`POST /agent-id/erasures/<requestId>/complete`（運営の token）。台帳は requester を消し、状態だけを 90 日（`ERASURE_STATUS_DAYS`）残す。Hold で残した受領証があれば `{"kept": {"count": n, "reason": "legal-hold"}}` を付け、状態は一部を消していないことと理由を言う（APPI 35 条 7 項、36 条）。
3. 状態: `GET /agent-id/requests/<requestId>`（署名なし。request ID は 128 bit の乱数で、答えに requester は含まない）。完了後は「Deleted on <UTC 時刻>.」。B2 の hide から削除までの間は既存の告知が覆うので、完了の状態は「deleted」と言ってよい（msg_2203c6ce72a5 (4)）。

## 受領証の持ち主の確認（Dev 6224993701 の 1）

索引 `by-requester/<版>/<HMAC>/<requestId>` は探すための手がかりにすぎない（受領証の書き込みが失敗した残りや、名前だけの置き場所は中身を保証しない）。開示・削除・Hold の前に、`by-request/<requestId>` の**各 version** を公開鍵で検証し、署名された requester が請求の HMAC のどれかで、署名された requestId が名前と同じものだけを対象にする（`src/agent-id-erasure.mts`、`scripts/agent-id-erasure-plan.mts`）。version は 3 つに分ける: 請求者のもの、他者のもの（署名が検証でき、別の requester か requestId）、照合できていない（鍵が手元にない、ダウンロードしていない、署名が検証できない）。他者のものと確定した version と、指す version が全部他者のものか何も指さない索引（stale）だけを対象外にする。照合できていない version がある索引は消さず、その請求は完了にしないで、あとでもう一度照合する（Dev 6225424649 の 1）。stale と決めるのは、その requestId の version の列挙が最後まで終わったと入力が明示したとき（`listing: "complete"`）だけ。列挙していない、途中で失敗した requestId は、0 件と同じ空の配列にせず `pending` にする（Dev 6225673529）。Hold は持ち主を確かめた version だけに掛ける。

## pepper の版（Dev 6224993701 の 2）

- 版の役割: current（新しい requester、検索・deny・枠）、next（ローテーションの前に置く。枠だけ）、retired（検索・deny・枠）、deny only（`{"pepper": ..., "lookup": false}`。deny だけ）。
- deny は全部の版の HMAC で照合する。だから受領証から写した古い版の HMAC で止めた ID は、ローテーションのあとも、その版の検索期間が終わったあとも止まったまま。
- 枠は、ID とネットワークのカウンタを枠の版（current、next、retired）全部で足して比べ、current にだけ足す。日の途中のローテーションでも枠は戻らない。古い deploy と新しい deploy が並んで動く間も、両方が両方の版を知っているように、先に next を置いた deploy を全体に行き渡らせてから current を替える（runbook §6）。next を置かずに替えると、古い deploy は新しい版のカウンタを見ないので、その間だけ枠が増え得る。

## 復旧（前に進める）

Cloudflare は、Durable Object のクラスの作成・削除・名前変更をまたぐ version rollback を受け付けない（[Rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)）。だから migration のあとに問題が起きたら:

1. `AGENT_IDENTITY_EVAL` を外して deploy する（var の変更は新しい version）。経路は止まり、台帳は呼ばれなくなる。
2. 直すコードは前に進めて deploy する。`AgentIdLedger` の export、`durable_objects.bindings`、`migrations` の `v1-agent-id-ledger` は**消さない**。クラスを消すには `deleted_classes` の migration が要り、それは台帳の全データを消す。
3. どうしても台帳を捨てるときは、`deleted_classes` の migration を別のオーナー承認で行う。捨てると、その日の枠の数え直しが始まる（1 日分の枠が増え得る）。
4. migration 前の version への rollback はしない（Cloudflare が拒む）。

## alarm（Dev 6224993701 の 3）

- 行の名前は消える順に並ぶ: nonce は `n:<期限>:`、カウンタは `d:<日付>:`（id、net、all、nonce）、日ごとの集計は `m:day:<日付>`、完了した削除の請求の期限は `x:<期限>:<requestId>`。期限切れの処理は、消す範囲だけを読む（範囲 1 つずつ）。prefix 全体は読まない。
- alarm の 2 つの仕事を分けた:
  - nonce の掃除: 最初の nonce の期限に動き（ただし前回から 60 秒（`NONCE_SWEEP_MS`）以上あける）、期限切れの nonce の範囲を消す。ほかに読むのは、次の alarm と日を閉じるかの判断に使う先頭の 1 行ずつ（`n:`、`d:`、`x:`）だけ。期限切れの nonce は使えない（消費のときに期限を見る）ので、物理的に消えるのは期限から最大 60 秒あと。
  - 日を閉じる: 終わった日のカウンタ（`d:` の先頭が今日より前）か、期限の来た `x:` があるときだけ。UTC の日の終わりの 5 秒後に動き、日ごとの集計を残し、その日の `d:<日付>:` を範囲で消し、31 日より古い集計と、期限の来た削除の請求の状態を範囲で消す。遅れて動いても、日はそれぞれのカウンタで閉じる。2 回動いても同じ日を 2 度閉じない。猶予（7 日）より古いカウンタは集計せずに消す。
- 次の alarm は、先頭の nonce（60 秒あけて）、カウンタのある日の終わり、先頭の `x:` の期限の、いちばん早いもの。どれもなければ置かない。
- 実測（REPORT §4）: nonce の掃除 1 回の読み込みは、消した nonce の数 + 12 行（workerd の数え方）。全体上限分（10,000 回、全部別の ID とネットワーク）の日を閉じると、書き込み 19,749 行、読み込み 58,994 行。
- 経路をオフにしても、すでに置かれた alarm は動く。上の処理をして、残りがなくなれば止まる。クラスのコードは残っているので（上の 2）、alarm が失敗することはない。

## 原子性

台帳の各操作（nonce の発行と消費、枠の消費と返却、日を閉じる処理、期限切れの削除）は、Durable Object の SQLite の `transactionSync` 1 回で行う。途中で失敗すると全部戻る（テストで、3 つ目のカウンタの書き込みを失敗させて確かめた）。

## 日付の境目

- 枠は UTC の日で数える。ID の枠カウンタ（回数とバイトだけ）は日の終わりちょうどに失効する。
- 日の終わりより前に始まった要求が、その日を閉じたあとに台帳へ届いたら、開いている次の日に数える（集計の `lateCharges`）。
- 閉じた日の書き込みの返却は、その日の集計と累計から引く（`lateRefunds`）。
- 全体の上限をちょうど使い切った日も、上限に達した日として数える（その後に断られた要求がなくても）。

## CACAO の厳格な Ed25519 検証（展開の注意、Dev 6224993701 の 4）

- `worker/src/cacao-auth.mts` の Ed25519 の検証（did:key の正規の綴り、素数位数の点、`zip215: false`）は、**`AGENT_IDENTITY_EVAL` がオフでも CACAO の書き込み全部に効く**。この PR を deploy すると、今まで通っていた非正規の did:key や、ZIP-215 でだけ通る署名の CACAO は 401 になる。正規の鍵と RFC 8032 の署名を使う既存の client は影響を受けない。deploy の前に、本番の CACAO の書き込みにそういう client がないことをログで確かめる（Workers Logs に did は出さないので、401 の増え方を deploy の前後で比べる）。
- E2EE の文の署名の検証（`worker/src/e2ee-packs.mts`）は、まだ noble の既定（ZIP-215）のまま。これは別の項目として残す（鍵は同じ `ed25519PubFromDidKey` を通るので、退化鍵と別の綴りはすでに拒否される）。
