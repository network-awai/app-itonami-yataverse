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
| `days` | 過去 31 日の日ごとの同じ集計。Durable Object の alarm が、終わった UTC の日を（遅れて動いてもその日のカウンタで）閉じて残す。まだ閉じていない終わった日も、カウンタから数えて含める |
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
| 経路ごと止める | `AGENT_IDENTITY_EVAL` を外して deploy する。急ぐときは `wrangler secret delete AGENT_ID_PEPPER` でもよいが、これは**その場で新しい version を deploy する**（secret の変更は deploy と同じ）。消す前に pepper を §6 の保管場所に残すこと（残さないと、それまでの受領証の requester を誰のものか計算できず、削除・開示の請求に答えられない） | `AgentSIWE` は未知の方式として 401 |
| 証拠を残す | 濫用の受領証を `ipld/receipts-hold/<caseId>/` にコピー（受領証の保持の例外） | 案件の終了から 30 日残る |

経路の停止と pepper のローテーションは別の操作で、混ぜない。ローテーションは §6。

## 5. 受領証の索引と、削除・開示の手順

### 索引（Legal msg_f13b41b5f928）

wallet 署名の書き込みは、受領証（`ipld/receipts/by-request/<requestId>`）と一緒に、空のオブジェクト `ipld/receipts/by-requester/<pepper 版>/<requester HMAC>/<requestId>` を書く。索引は受領証より先に書く（受領証があれば索引も必ずある。索引だけ残るのは書き込みが途中で失敗したときで、削除のときに一緒に消す）。bucket は private のまま。

要件（本番 B2 の設定は**オーナー確認事項で、変えていない**）:
- lifecycle: [受領証の保持](receipt-retention-erasure.md) の L1 と同じ規則を `ipld/receipts/by-requester/` にも置く（`daysFromUploadingToHiding: 180`、`daysFromHidingToDeleting: 1`）。受領証と索引は同じ日に消える。
- Hold: 案件で受領証を `ipld/receipts-hold/<caseId>/` にコピーするとき、Hold の台帳（運営者の非公開の作業記録）に **requester の HMAC と pepper 版**も書く。lifecycle で索引が消えたあとも、その HMAC の Hold を探せるようにするため。

### 鍵

新しい鍵は作らない。[受領証の保持と消去](receipt-retention-erasure.md) §4 の鍵をそのまま使う（作成はオーナー、同 §7）。
- 特定: 既存の読み取り専用鍵 `yataverse-usage-ro`（`ipld/`、`listFiles` `readFiles`）。
- 削除: `yataverse-receipts-erase`（`namePrefix: ipld/receipts`、`deleteFiles` `listFiles` `listBuckets`）。prefix が `by-request/` と `by-requester/` の両方に届く。
- どちらの鍵も Worker の secret にしない。gateway の鍵（[入口の鍵](gateway-b2-key.md)）は一覧も削除もできない（意図どおり）。

オーナーに確認すること: (1) 削除の鍵を作ってよいか（作るなら上の prefix と権限）、請求ごとに作って消すか、(2) lifecycle の L1 と by-requester の規則を入れてよいか、(3) 作業者と記録の置き場所。

### 手順（請求 1 件）

1. 本人確認: 請求者がその wallet で `POST /agent-id/requests?action=erase`（開示なら `disclose`）に署名する。答えの `requesters`（pepper 版ごとの HMAC）を控える。erase の答えには Legal が決めた次の文が入る: "We have deleted your publishing records and their index entries. Today's free-quota counter (write count and bytes only) remains until the end of the current UTC day so that the free allowance is not reset, and is then deleted automatically." この答えは本人確認の時点で返るので、手順 3〜5 は請求を受けたその日のうちに終える。
2. 保全の確認: Hold の台帳にその HMAC があれば、その案件の受領証は終了まで消さない。
3. 一覧: 各 pepper 版について `ipld/receipts/by-requester/<版>/<HMAC>/` を列挙する（`yataverse-usage-ro`）。名前の最後が `requestId`。
4. 開示ならここで、`ipld/receipts/by-request/<requestId>` を読んで渡す。削除なら、各 `requestId` について受領証と索引の**全 version を version id を指定して**消す（[受領証の保持と消去](receipt-retention-erasure.md) §3(b) 手順 4、名前だけの DELETE は hide marker を付けるだけ）。
5. 確認: 手順 3 の一覧が 0 件、受領証が 404 であることを確かめ、§5 の作業記録に件数と日時を書く（HMAC と CID は記録に残さない）。
6. 枠: その日の ID の枠カウンタ（回数とバイトだけ）は消さない（Legal msg_7f3fddbbb537）。UTC の日の終わりに失効し、Durable Object の alarm が消す。

索引があるので、全件を読んで照合する必要はない。

## 6. pepper の版とローテーション

- requester は `HMAC-SHA-256(pepper, "requester:" + DID)`。版は `AGENT_ID_PEPPER_VERSION`（既定 `1`）で、索引の名前に入る。
- ローテーション（漏れた疑いがあるときだけ）: (1) 今の pepper を `AGENT_ID_RETIRED_PEPPERS`（secret、JSON `{"<版>": "<pepper>"}`）に足す、(2) 新しい pepper を `AGENT_ID_PEPPER` に、`AGENT_ID_PEPPER_VERSION` を次の版にする、(3) deploy。どれも secret か var の変更なので、その場で新しい version になる。
- 新しい版では同じ wallet が別の HMAC になり、その日の枠も別に数えられる（1 日だけ枠が 2 倍になり得る）。
- 古い版は、その版の最後の受領証が lifecycle で消えるまで（最後の書き込みから 180 日と 1 日）と、その版の Hold が終わるまで `AGENT_ID_RETIRED_PEPPERS` に残す。削除・開示の答えは全部の版の HMAC を返す。
- pepper の写しは運営者の手元の暗号化した場所にも置く（secret は読み戻せない）。

## 7. Durable Object の migration と復旧

設計の記録は [agent-identity-design.md](agent-identity-design.md)。要点:
- `AgentIdLedger` の migration（`v1-agent-id-ledger`）を含む最初の deploy は、別のオーナー承認（item 876 e14370）がいる。
- その deploy のあとは、Durable Object のクラスの変更をまたぐ version rollback を Cloudflare が受け付けない。戻すときは**前に進める**: クラス、binding、namespace は残したまま、`AGENT_IDENTITY_EVAL` を外して deploy する。
