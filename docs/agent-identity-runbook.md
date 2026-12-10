# Agent identity の無料枠: 濫用の基準と止め方、受領証の一覧と削除

item 876。対象は `worker/src/agent-identity.mts`（wallet 署名の ID、無料枠、x402）。**この経路は既定でオフ**で、本番では動いていない。オンにするには `AGENT_IDENTITY_EVAL=on`、`AGENT_ID_*` の値、secret `AGENT_ID_PEPPER` が要る（どれも未設定）。

**開く条件（Legal msg_2203c6ce72a5 (3)）:** そのうえ `AGENT_ID_ERASURE_READY=on` と secret `AGENT_ID_OPERATOR_TOKEN_SHA256`（運営の token の SHA-256 hex）がそろうまで、経路全体はオフのまま。digest は運用者の入口の認証と同じ検証（カンマ区切りの 64 桁の hex、1 つでも形が違えば不可）を通るときだけ有効で、通らなければ受付も書き込みも閉じたまま。`AGENT_ID_ERASURE_READY=on` にしてよいのは、(1) §5 の削除の鍵をオーナーが承認し、(2) §5 の手順を毎日回す作業者と記録の置き場所が決まっているときだけ。受け付けの文の「normally within the same UTC day」はこの前提で言っている。手順が整う前に開く必要が出たら、先に受け付けの文を「without delay, normally within a few days」のような正直な期間に変えて Legal に確認する（msg_1241c6719fc4）。上限と基準は Decision の裁定（msg_516a5d4a4181、2026-12-08）による。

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
| 1 つの ID を止める | 受領証から requester の HMAC を見つけ、`AGENT_ID_DENY` に足す（カンマ区切り、どの pepper 版の HMAC でもよい） | その ID は 403。deny は全部の pepper 版（deny only の版も）で照合するので、ローテーションのあとも止まったまま。同じ wallet は chain や大文字小文字が違っても同じ HMAC。新しい鍵では抜けられる |
| 無料枠を止めて x402 だけにする | `AGENT_FREE_GLOBAL_BYTES_PER_DAY=0` | 全員に 402 と支払い条件 |
| nonce の乱発を止める | `AGENT_NONCE_GLOBAL_PER_DAY` を下げる | nonce の発行は 429 `nonce-quota-exhausted` |
| 経路ごと止める | `AGENT_IDENTITY_EVAL` を外して deploy する（`AGENT_ID_ERASURE_READY` を外す、nonce の上限を 0 にするのも同じ扱い）。**受け付け済みの削除の請求は止めない**: ledger の binding と `AGENT_ID_OPERATOR_TOKEN_SHA256` が残っていれば、状態（`GET /agent-id/requests/<id>`）と運用者の入口（`/agent-id/erasures`）は同じ認可で動き続ける。だから止めるときも operator の secret は消さない。急ぐときは `wrangler secret delete AGENT_ID_PEPPER` でもよいが、これは**その場で新しい version を deploy する**（secret の変更は deploy と同じ）。消す前に pepper を §6 の保管場所に残すこと（残さないと、それまでの受領証の requester を誰のものか計算できず、削除・開示の請求に答えられない） | `AgentSIWE` は未知の方式として 401 |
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

### 手順（請求 1 件、2 段階。Legal msg_2203c6ce72a5）

1. 受け付け（自動）: 請求者がその wallet で `POST /agent-id/requests?action=erase` に署名する。台帳が請求を残し、答えは request ID、状態の URL、Legal の受け付けの文（"We have received your erasure request (request ID …). Your publishing records and their index entries will be deleted, normally within the same UTC day. …"）。この時点では「消した」とは言わない。開示（`disclose`）は答えの `requesters`（pepper 版ごとの HMAC）を使う。
2. 一覧（毎日、例: 00:30 UTC の確認と一緒に）: `GET /agent-id/erasures`（`Authorization: Bearer <運営の token>`）が受け付け済みの請求と、その `requesters` を返す。
3. 索引の列挙: 各 pepper 版について `ipld/receipts/by-requester/<版>/<HMAC>/` を列挙する（`yataverse-usage-ro`）。名前の最後が `requestId`。**索引は探す手がかりにすぎない。**
4. 受領証の取得: 各 `requestId` について `ipld/receipts/by-request/<requestId>` の**全 version**（`b2_list_file_versions`、`prefix` をその名前にして、`nextFileName` が返らなくなるまで）を列挙して読む。入力には requestId ごとに列挙の結果を書く（Dev 6225673529）:
   - `{"listing": "complete", "versions": [...]}`: 列挙が最後まで、エラーなしで終わったときだけ。0 件なら `"versions": []`。
   - `{"listing": "partial", "versions": [...]}`: 途中でエラーになった、打ち切った、続きのページを取っていない。取れた分だけ書く。
   - 書かない: まだ列挙していない。
   **「列挙していない」と「列挙して 0 件」は別のもの**として書く。`partial` と書かないものは `pending`（`listing-incomplete`、`not-listed`）になり、その索引は消さず、請求は完了にしない。0 件を stale（`no-receipt`）として索引を消すのは `complete` のときだけ。
5. 持ち主の確認（Dev 6224993701 の 1、6225424649 の 1）: `node scripts/agent-id-erasure-plan.mts <input.json>` に、公開鍵（`/.well-known/yataverse-receipt-keys.json`）、`requesters`、索引、列挙した version（ダウンロードしたものは `file`）、Hold の台帳でその HMAC に当たる `requestId` を渡す。各 version は次の 3 つのどれかになる。
   - `owned`（請求者のもの）: 署名が検証でき、署名された requester が請求の HMAC のどれかで、requestId が名前と同じ。
   - 他者のもの（`skipped`、理由 `other-requester` か `other-request`）: 署名が検証でき、別の requester か別の requestId に署名されている。触らない。
   - **照合できていない（`pending`）**: 署名の鍵がまだ手元の鍵の一覧にない（`keys-not-available`、`key-not-available:*`）、まだダウンロードしていない（`not-downloaded`）、署名が検証できない（`not-verified:*`、壊れた写しは持ち主について何も言わない）。他者のものとは扱わない。
   索引は、列挙が `complete` で、指す version が全部「他者のもの」か、0 件（`stale-index-entry`、`no-receipt`）のときだけ stale として消す。
6. 開示ならここで、`disclose` の version だけを渡す。`pending` があれば、その分はあとで渡すと伝える。
7. 削除: `deleteVersions` の各 version を version id を指定して消す（[受領証の保持と消去](receipt-retention-erasure.md) §3(b) 手順 4、名前だけの DELETE は hide marker を付けるだけ）。`deleteIndex` の索引（請求者自身の HMAC の名前）も全 version を消す。**`pending` の version がある索引は `deleteIndex` に入らない。消さずに残す。**
8. Hold: Hold の台帳にある案件の受領証は、**持ち主を確かめた version だけ**を残す（出力の `kept`）。持ち主の確認できない version に Hold を掛けない。残した受領証の索引も残す。
9. 照合が残ったら: 出力の `complete` が `false`（`pending` がある）なら、**完了にしない**。鍵の一覧を取り直す、残りをダウンロードするなどして、次の日の作業で手順 4 からやり直す。2 日続けて同じ version が `not-verified` なら、壊れた写しとして Dev に回す（他者のものと決めない）。状態は「is being processed」のまま。
10. 確認と完了: `complete` が `true` になったら、手順 3 の一覧が `kept` の分だけ、`deleteVersions` の受領証が 404 であることを確かめ、作業記録に件数と日時を書く（HMAC と CID は記録に残さない）。そのうえで `POST /agent-id/erasures/<requestId>/complete`（運営の token）。Hold で残したものがあれば本文 `{"kept": {"count": <残した受領証の数>, "reason": "legal-hold"}}`。台帳は requester を消し、状態だけを 90 日残す。請求者が `GET /agent-id/requests/<requestId>` で見る状態は「Deleted on <UTC 時刻>.」、残したものがあれば「Part of your records was not deleted: n record(s) are kept because they are under a legal hold (…).」。経路を止めたあとでも、この完了と状態は動く（§4）。
11. 枠: その日の ID の枠カウンタ（回数とバイトだけ）は消さない（Legal msg_7f3fddbbb537）。UTC の日の終わりに失効し、Durable Object の alarm が消す。

索引があるので、全件を読んで照合する必要はない。照合するのは索引が指す受領証の version だけ。

## 6. pepper の版とローテーション

- requester は `HMAC-SHA-256(pepper, "requester:" + DID)`。版は `AGENT_ID_PEPPER_VERSION`（既定 `1`）で、索引の名前に入る。ネットワークの鍵も同じ pepper の HMAC。
- 版の役割:

| 役割 | 設定 | 検索（削除・開示） | deny | 枠 |
|---|---|---|---|---|
| current | `AGENT_ID_PEPPER`、`AGENT_ID_PEPPER_VERSION` | ○ | ○ | ○（ここに足す） |
| next | `AGENT_ID_NEXT_PEPPER`（secret）、`AGENT_ID_NEXT_PEPPER_VERSION` | — | ○ | ○ |
| retired | `AGENT_ID_RETIRED_PEPPERS`（secret、JSON `{"<版>": "<pepper>"}`） | ○ | ○ | ○ |
| deny only | `AGENT_ID_RETIRED_PEPPERS` の `{"<版>": {"pepper": "<pepper>", "lookup": false}}` | — | ○ | — |

- 枠は、ID とネットワークのカウンタを枠の版全部で足して比べ、current にだけ足す。だから日の途中のローテーションで枠は戻らない。
- ローテーション（漏れた疑いがあるときだけ）。古い deploy と新しい deploy が並んで動く間も枠が戻らないように 2 回に分ける:
  1. 新しい pepper を `AGENT_ID_NEXT_PEPPER`、版を `AGENT_ID_NEXT_PEPPER_VERSION` に置いて deploy する。この deploy が全体に行き渡るのを待つ（gradual deploy なら 100% になるまで）。
  2. 今の pepper を `AGENT_ID_RETIRED_PEPPERS` に足し、新しい pepper を `AGENT_ID_PEPPER`、版を `AGENT_ID_PEPPER_VERSION` に移し、next を消して deploy する。1 と 2 の deploy は両方とも両方の版を知っているので、並んで動いても枠は同じに数える。
  どれも secret か var の変更なので、その場で新しい version になる。1 を飛ばすと、古い deploy が残っている間は新しい版のカウンタを見ないので、その間だけ枠が増え得る。
- 古い版は、その版の最後の受領証が lifecycle で消えるまで（最後の書き込みから 180 日と 1 日）と、その版の Hold が終わるまで retired に置く。そのあとは `"lookup": false`（deny only）にする。**`AGENT_ID_DENY` にその版の HMAC が残っている間は消さない**（消すと deny が外れる）。
- 設定が壊れている（短い pepper、current と同じ版、版のない next）と、経路全体がオフになる（黙って版を落とさない）。deploy のあと `/agent-id/nonce` が 200 を返すことを確かめる。
- 削除・開示の答えは検索の版（current と retired）の HMAC を返す。
- pepper の写しは運営者の手元の暗号化した場所にも置く（secret は読み戻せない）。

## 7. Durable Object の migration と復旧

設計の記録は [agent-identity-design.md](agent-identity-design.md)。要点:
- `AgentIdLedger` の migration（`v1-agent-id-ledger`）を含む最初の deploy は、別のオーナー承認（item 876 e14370）がいる。
- その deploy のあとは、Durable Object のクラスの変更をまたぐ version rollback を Cloudflare が受け付けない。戻すときは**前に進める**: クラス、binding、namespace は残したまま、`AGENT_IDENTITY_EVAL` を外して deploy する。
