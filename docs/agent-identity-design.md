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
- オフでも Durable Object のクラスと namespace は残る（migration で作られたもの）。

## 復旧（前に進める）

Cloudflare は、Durable Object のクラスの作成・削除・名前変更をまたぐ version rollback を受け付けない（[Rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)）。だから migration のあとに問題が起きたら:

1. `AGENT_IDENTITY_EVAL` を外して deploy する（var の変更は新しい version）。経路は止まり、台帳は呼ばれなくなる。
2. 直すコードは前に進めて deploy する。`AgentIdLedger` の export、`durable_objects.bindings`、`migrations` の `v1-agent-id-ledger` は**消さない**。クラスを消すには `deleted_classes` の migration が要り、それは台帳の全データを消す。
3. どうしても台帳を捨てるときは、`deleted_classes` の migration を別のオーナー承認で行う。捨てると、その日の枠の数え直しが始まる（1 日分の枠が増え得る）。
4. migration 前の version への rollback はしない（Cloudflare が拒む）。

## alarm

- 台帳の alarm は、最初の nonce の期限か、次の UTC の日の終わりの 5 秒後の、早いほうに置かれる。
- alarm が動くと、期限の切れた nonce を消し、終わった日を古い順に全部閉じ（日ごとの集計を残し、その日のカウンタを消す）、次の alarm を置く。遅れて動いても、日はそれぞれのカウンタで閉じる。2 回動いても同じ日を 2 度閉じない。
- 残る nonce もカウンタもなければ、次の alarm は置かない。
- 経路をオフにしても、すでに置かれた alarm は動く。上の処理をして、残りがなくなれば止まる。クラスのコードは残っているので（上の 2）、alarm が失敗することはない。

## 原子性

台帳の各操作（nonce の発行と消費、枠の消費と返却、日を閉じる処理、期限切れの削除）は、Durable Object の SQLite の `transactionSync` 1 回で行う。途中で失敗すると全部戻る（テストで、3 つ目のカウンタの書き込みを失敗させて確かめた）。

## 日付の境目

- 枠は UTC の日で数える。ID の枠カウンタ（回数とバイトだけ）は日の終わりちょうどに失効する。
- 日の終わりより前に始まった要求が、その日を閉じたあとに台帳へ届いたら、開いている次の日に数える（集計の `lateCharges`）。
- 閉じた日の書き込みの返却は、その日の集計と累計から引く（`lateRefunds`）。
- 全体の上限をちょうど使い切った日も、上限に達した日として数える（その後に断られた要求がなくても）。
