# Agent identity の無料枠: 濫用の基準と止め方、受領証の一覧と削除

item 876。対象は `worker/src/agent-identity.mts`（wallet 署名の ID、無料枠、x402）。**この経路は既定でオフ**で、本番では動いていない。オンにするには `AGENT_IDENTITY_EVAL=on`、`AGENT_ID_*` の値、secret `AGENT_ID_PEPPER` が要る（どれも未設定）。上限と基準は Decision の裁定（msg_516a5d4a4181、2026-12-08）による。

## 1. 上限（UTC の 1 日、Durable Object `AgentIdLedger` だけで数える）

| 対象 | 回数 | バイト | 変える値 |
|---|---:|---:|---|
| ID（requester の HMAC）ごと | 20 | 4 MiB | `AGENT_FREE_ID_WRITES_PER_DAY`、`AGENT_FREE_ID_BYTES_PER_DAY` |
| ネットワーク（IPv4 /24、IPv6 /48）ごと | 200 | 32 MiB | `AGENT_FREE_NET_WRITES_PER_DAY`、`AGENT_FREE_NET_BYTES_PER_DAY` |
| 全体（開始時） | 10,000 | 256 MiB | `AGENT_FREE_GLOBAL_WRITES_PER_DAY`、`AGENT_FREE_GLOBAL_BYTES_PER_DAY` |
| nonce の発行（全体） | 50,000 | — | `AGENT_NONCE_GLOBAL_PER_DAY` |

KV では数えない（並行や拠点の違いで上限を超える。`.agent-output/876/REPORT.md` §3）。

## 2. 計測（`GET /agent-id/metrics`）

secret `AGENT_ID_METRICS_TOKEN_SHA256`（運営の token の SHA-256 hex）を置いたときだけ答える。置かなければ 404。`Authorization: Bearer <token>` が要る。中身は集計だけで、HMAC も IP も含まない。

| 項目 | 意味 |
|---|---|
| `today` | 今日の回数、バイト、ネットワーク数、全体上限に達したか、nonce 発行数、上位 10 ネットワークの回数とバイト、`topShareOfCap`（上位 10 が全体上限の何割を使ったか。回数とバイトの大きいほう）、`topShareOfUsed`（今日使われた無料枠のうち上位 10 の割合） |
| `days` | 過去 31 日の日ごとの同じ集計。Durable Object の alarm が毎日 23:59 UTC に残す |
| `capDays`、`capStreak` | 全体上限に達した日の一覧と、今日（今日がまだなら昨日）までの連続日数 |
| `storedFreeBytes`、`storedFreeWrites` | 無料枠で書かれた量の累計（保存量。消していない限り B2 に残っている） |
| `abuse` | 下の基準のどちらかに当たると `action` に手順が入る |

## 3. 濫用の基準

次のどちらかに当たったら、§4 の「ネットワークを絞る」でネットワーク上限を半分にし、Decision に報告する。

1. 全体上限に **3 日続けて** 達した（`capStreak >= 3`）。
2. ある日、**上位 10 のネットワークが全体の無料枠の半分以上**を使った（`topShareOfCap >= 0.5`）。

確認は毎日 1 回（例: 00:30 UTC）、`/agent-id/metrics` を読む。報告には `today`、直近の `days`、`capStreak`、`storedFreeBytes` を付ける（集計だけなので、そのまま渡してよい）。

## 4. 止め方

| 段階 | すること | 効き目 |
|---|---|---|
| ネットワークを絞る（基準に当たったとき） | `AGENT_FREE_NET_WRITES_PER_DAY=100`、`AGENT_FREE_NET_BYTES_PER_DAY=16777216`（いまの半分）にして deploy | 1 か所からの大量 wallet を半分に抑える。CGNAT の利用者も巻き込む |
| 1 つの ID を止める | 受領証から requester の HMAC を見つけ、`AGENT_ID_DENY` に足す（カンマ区切り） | その ID は 403。同じ wallet は chain や大文字小文字が違っても同じ HMAC。新しい鍵では抜けられる |
| 無料枠を止めて x402 だけにする | `AGENT_FREE_GLOBAL_BYTES_PER_DAY=0` | 全員に 402 と支払い条件 |
| nonce の乱発を止める | `AGENT_NONCE_GLOBAL_PER_DAY` を下げる | nonce の発行は 429 `nonce-quota-exhausted` |
| 経路ごと止める | `wrangler secret delete AGENT_ID_PEPPER`（deploy なしで効く） | `AgentSIWE` は未知の方式として 401 |
| 証拠を残す | 濫用の受領証を `ipld/receipts-hold/<caseId>/` にコピー（受領証の保持の例外） | 案件の終了から 30 日残る |

pepper を変えると、全員の HMAC と枠が変わる（同じ wallet が別人になる）。止めるとき以外は変えない。

## 5. 受領証を一覧・削除する管理鍵（オーナー確認事項）

**この節は要件と手順だけで、鍵はまだない。鍵の作成と ACL の変更はオーナーが行う。** 削除と開示の請求（Legal 条件 5）に答えるのに要る。gateway の B2 鍵（`docs/gateway-b2-key.md`）は一覧も削除もできない（意図どおり）ので、別の鍵が要る。

### 要件

| 項目 | 値 | 理由 |
|---|---|---|
| バケット | `yataverse-blocks` だけ | |
| file name prefix | `ipld/receipts/by-request/` | 受領証の記録だけに届く。ブロック、方針、`ipld/receipts-hold/`（保全中のもの）には届かない |
| 権限 | `listBuckets`、`listFiles`、`readFiles`、`deleteFiles` | 一覧（全 version）、中身を読んで requester を照合、version ごとの削除。S3 API でバケット名を引くのに `listBuckets` |
| 入れない権限 | `writeFiles`、retention と legal hold の権限、鍵とバケットの権限 | 受領証を書き換えない。ロックを外さない |
| 期限 | 作るときに `validDurationInSeconds` を付ける（例: 7 日）。請求ごとに作って消す | 漏れたときの影響を短くする |
| 置き場所 | 運営の作業機の `~/.config/yataverse/receipt-admin-key.json`（mode 0600）。Worker の secret にはしない | Worker が削除できる必要はない |

オーナーに確認すること:
1. この鍵を作ってよいか、上の prefix と権限でよいか。
2. 請求ごとに作って消すか、期限付きで持ち続けるか。
3. 鍵を使う人（作業者）と、削除の記録をどこに残すか（会計記録には件数だけ）。

### 手順（請求 1 件）

1. 本人確認: 請求者がその wallet で `POST /agent-id/requests?action=erase`（開示なら `disclose`）に署名する。答えの `requester`（HMAC、64 桁の hex）を控える。erase は同時に、その HMAC の枠カウンタを消す。
2. 保全の確認: その HMAC が `ipld/receipts-hold/` の案件に入っていないか確かめる。入っていれば、その分は案件の終了まで消さない（受領証の保持の例外 (a)）。
3. 一覧: 管理鍵で `ipld/receipts/by-request/` の全 version を列挙する（B2 `b2_list_file_versions`、または S3 `ListObjectVersions`）。
4. 照合: 各 version を読み、`receiptRequesterHex`（`worker/src/agent-identity.mts`）で requester を取り出し、控えた HMAC と比べる。
5. 開示ならここで、合った受領証（CID、日時、結果）を請求者に渡す。削除なら、合った名前の **全 version を version id を指定して** 消す（名前だけの DELETE は hide marker を付けるだけで、中身が残る）。
6. 確認: もう一度列挙し、その HMAC の受領証が 0 件であることを確かめる。消した件数と日時を記録する（HMAC と CID は記録に残さない）。
7. 鍵を消す（請求ごとに作る運用のとき）。

量の目安: 全体上限 10,000 件/日、保持 180 日で、受領証は最大約 180 万件。列挙は 1 回 1,000 件で約 1,800 回、読み込みは最大 180 万回（B2 の Class B・C の取引は無料）。時間がかかる。そこで、受領証を書くときに `ipld/receipts/by-requester/<HMAC>/<requestId>` という空の目印も置けば、手順 3〜4 は prefix の一覧だけで済む。これは保存するものが増えるので、Legal の確認が要る（未実装）。
