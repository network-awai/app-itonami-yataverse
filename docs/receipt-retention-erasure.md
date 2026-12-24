# 受領証の保持期間と消去の手順（item 864）

- Status: **手順と設計だけ。** 鍵の作成、権限の変更、lifecycle の設定、実データの削除はこの文書の PR では行わない。§7 は owner の確認事項。
- 依頼: Legal msg_d9e3a2ecdd5c（APPI 35 条の利用停止・消去の請求）、msg_b2ce508ca0fc（review memo addendum 4）。
- 保持期間の決定: Kanji が確定した「**サーバー発行時刻（UTC）から 180 日**」（#844/e13817、設計承認済み、**未適用**）。
- 関係する文書: [受領証の設計](storage-receipt-design.md) §12、[保持の設計](retention-design.md) §17、[入口の B2 鍵](gateway-b2-key.md)、[ログ](log-privacy.md)。

## 1. 対象

B2 bucket `yataverse-blocks`（region `us-west-004`、allPrivate、SSE-B2、Object Lock 有効・既定の保持なし、lifecycle 0 件、2026-12-07 の実測）の次の名前。

| 名前 | 中身 | 書く鍵 | lock |
|---|---|---|---|
| `ipld/receipts/by-request/<requestId hex>` | 受領証（DAG-CBOR）。`requestId`、`requester`、`subject`（CID など）、`size`、`contentDigest`、`acceptedAt`、署名 | 入口の通常の鍵 | なし |
| `ipld/receipts/archive/by-request/<requestId hex>` | lease つき書込みの受領証（上に `leaseId` と lock の versionId・期限） | 同上 | なし |

`requester` は、書込みに使った資格の SHA-256 である（`worker/src/index.mts` の `importCar` と `receipts.mts`）。

| 書込みの方式 | `requester` = SHA-256 of |
|---|---|
| 書込み token | `Authorization` header の値（`src/receipt.mts` の `requesterFor`） |
| CACAO | 書いた人の `did:key` |
| ATProto service auth | 書いた人の DID（`did:plc` など） |
| OAuth | `oauth:https://auth.awai.network:<sub>` |
| x402 の支払い | `did:pkh:<network>:<小文字の address>`（例 `did:pkh:eip155:8453:0x…`） |
| Drive pack | 0（認証なし） |

DID や address を知っていれば計算し直せるので、`requester` は仮名化された個人データとして扱う。block の中身（CID で指される bytes）はこの手順の対象外である（§6）。

## 2. 保持期間

| 案 | 内容 | 判断 |
|---|---|---|
| A | 発行から 90 日 | 再送（冪等）と書込みの紛争の確認には足りるが、四半期の照合に足りない |
| **B（決定）** | **発行（`acceptedAt`、UTC）から 180 日** | Kanji 確定（#844/e13817） |
| C | 1 年 | 必要より長い |
| D | 無期限（今の状態） | 35 条の請求がない限り残り続ける。採らない |

適用の方法（推奨は L1）:

- **L1 B2 の lifecycle rule:** `fileNamePrefix: "ipld/receipts/by-request/"`、`daysFromUploadingToHiding: 181`、`daysFromHidingToDeleting: 7`（AWAI-297 の Kanji review で 180 + 1 から変更。根拠は [item-845 E](item-845/e-receipt-retention.md) §E1）。upload 時刻と `acceptedAt` の差は実測で 65〜530 ms（2,178 件、2026-12-07）なので、1 日の余裕で 180 日より前に非表示になることはない。7 日は誤った非表示を戻せる期間である。B2 の lifecycle は非同期で、処理の遅れに公表された上限が無い。だから告知は削除の日数を約束せず、「発行から 180 日保持し、その後は使わない。通常の処理でおおむね 2 週間以内に削除する」とする（Legal addendum 6）。180 日を過ぎた受領証は、lifecycle の処理を待たずに、読む側がすべて無いものとして扱う（§E3）。既存のファイルにも適用される（最古の受領証は 2026-11-18 なので、180 日を過ぎるものは 2027-05 まで無い）。
- L2 定期 job が消す: 削除の鍵を常時動く job に持たせることになるので採らない。

lifecycle の prefix は `ipld/receipts/by-request/` にし、`ipld/receipts/archive/` を含めない。lease の受領証は lease の期限（`ARCHIVE_MAX_LOCK_DAYS`、既定 90 日）と結びつくので、その保持期間は §7 で別に決める。

受領証が消えたあとの再送（同じ `requestId`）は、新しい受領証（`acceptedAt` が新しい）を受け取る。Protocol v0.1 の「同じ request の再送には同じ receipt」は 180 日の間だけ保証する、と policy に書く。

## 3. 例外

### 3(a) Hold（請求・紛争・保全要請・不正調査）

B2 の lifecycle は個別のファイルを除外できない。だから**消さない理由のある受領証は、lifecycle の外の prefix にコピーする。**

1. 案件 ID（`<caseId>`、英数字と `-`）を決め、案件の記録（§5）に理由・開始日・担当を書く。
2. 対象の受領証を `ipld/receipts-hold/<caseId>/<requestId hex>` に `b2_copy_file` でコピーする（Hold の鍵、§4）。元のファイルは lifecycle に任せてよい。
3. コピーを読み戻し、元と同じ sha256 であることを確かめ、記録に書く。
4. 案件が終わったら終了日を記録し、**終了から 30 日後**に §3(b) の手順 4〜6 で `ipld/receipts-hold/<caseId>/` の全 version を消す。

Hold のコピーに Object Lock（compliance も governance も）や B2 の legal hold はかけない（§3(d)）。Hold 中の 35 条の請求を断るかどうかは Legal が案件ごとに判断する。

### 3(b) 早期の消去（35 条の請求、1 人の requester）

1. **受付と本人確認:** 請求を記録し（§5）、請求者がその資格を持つことを確かめる。DID なら server が出した challenge への署名、wallet なら EIP-191 の署名、token なら token の持ち主であることを運営者の発行記録で確かめる。確認の方法は §7 で決める。
2. **requester の計算:** §1 の表の文字列から SHA-256 を計算する。文字列は Worker と 1 文字も違わないこと（`did:pkh` の address は小文字）。
3. **対象の特定:**
   - 請求者が手元の受領証（`requestId`）を出せれば、その名前を使う。
   - 出せなければ、既存の読み取り専用鍵 `yataverse-usage-ro`（`ipld/`、`listFiles` `readFiles`）で `ipld/receipts/by-request/` と `ipld/receipts/archive/by-request/` を列挙し、各ファイルを読んで DAG-CBOR の `receipt.requester` が一致するものを選ぶ。この読み取りのコードはまだ無い（§7）。結果の一覧は運営者の手元（暗号化した場所）にだけ置き、repo や issue に書かない。
   - `ipld/receipts-hold/` に同じ `requestId` があれば Hold 中である。Legal の判断を待つ。
   - x402 の受領証は、§3(c) の会計記録があることを先に確かめる。
4. **削除:** 削除の鍵（§4）で、対象の名前ごとに `b2_list_file_versions`（`prefix` = その名前）で全 version と hide marker を列挙し、それぞれを `b2_delete_file_version`（`fileName`、`fileId`）で消す。S3 の `DELETE`（version 指定なし）は hide marker を足すだけで bytes が残るので使わない。
5. **読み戻し:** 各名前について、`b2_list_file_versions` が 0 件、`GET` が 404 であることを確かめる。`yataverse.com` の書込みを同じ `requestId` で送り直さない（新しい受領証ができる）。
6. **記録:** §5 の項目を記録し、請求者に結果を伝える。

### 3(c) 会計（支払いつき書込み）

今の受領証には金額も tx hash も入っていない。支払いの記録は、chain 上の USDC の移転（`X402_PAY_TO` への入金）と、client に返す `PAYMENT-RESPONSE` header だけである。だから**受領証から切り出すのではなく、書込みのときに別の会計記録を書く**設計にする（実装は別の PR）。

| 項目 | 値 |
|---|---|
| 置き場所 | `ipld/accounting/x402/<YYYY-MM>/<requestId hex>`（lifecycle の prefix の外。削除の鍵の prefix の外） |
| 中身 | `acceptedAt`（UTC）、`amount`（USDC の最小単位）、`asset`、`network`、`transaction`（tx hash）、`requestId` |
| 入れないもの | `requester`、payer の address、CID、URL |
| 書く時点 | settle が成功し、受領証を書いた直後（`worker/src/index.mts` の x402 の経路） |
| 保持 | 法人税法の帳簿書類の保存期間（7 年、欠損金のある年度は 10 年）。期間は税理士と owner が確定する |

tx hash から chain 上の payer の address を引けるので、会計記録も間接的に個人を識別し得る。それでも会計記録は法令上の保存義務の対象として残し、35 条の消去の対象から外す、という整理を Legal が確認する（§7）。会計記録にも Object Lock はかけない。

**支払いの記録（AWAI-4326）:** 上の会計記録とは別に、`ipld/receipts/payments/<requestId hex>` に支払いの途中の状態を書く。二重の請求を防ぐためのもので、payer の address、金額、nonce、状態、`PAYMENT-RESPONSE` を含み、署名は含まない。payer の address があるので個人データとして扱う。受領証と同じ `ipld/receipts` の下にあり、削除の鍵が届く。消去の請求では、同じ `requestId` のこの記録も一緒に消す。ただし状態が `settling` のものは、支払いの結果を確かめてから消す。

### 3(d) Object Lock に入れないもの

- 受領証、Hold のコピー、会計記録、その他の個人データは、`operator-archive` の **compliance Object Lock の対象にしない。** compliance の lock は誰も外せず期限も縮められないので（[保持の設計](retention-design.md) §3.1、§16 で実測）、35 条の消去ができなくなる。
- lock をかけるのは、**block の発行者本人が lease を要求した block だけ**である（`worker/src/index.mts` の `writeLeasedBlock` が呼ぶ `putLocked`）。受領証は lock の鍵ではなく通常の鍵で、lock の header をつけずに書く。`test/receipt-no-lock.test.mts` がこれを固定している。
- bucket に既定の保持期間を設定しない（設定するとすべての新しいファイルに lock がかかる）。

## 4. 鍵の要件（作成は owner、§7）

| 鍵 | bucket | `namePrefix` | capabilities | 使う人 |
|---|---|---|---|---|
| 削除の鍵 `yataverse-receipts-erase` | `yataverse-blocks` | `ipld/receipts`（`receipts/` と `receipts-hold/` の両方に届き、block、pack、会計記録には届かない） | `deleteFiles`、`listFiles`（version の列挙に要る）、`listBuckets`（無いと 404 が 403 になる、[入口の鍵](gateway-b2-key.md) §2） | 運営者 1 人。手元の暗号化した場所に置き、Worker の secret にしない |
| Hold の鍵 `yataverse-receipts-hold` | 同上 | `ipld/receipts` | `readFiles`、`writeFiles`、`listBuckets` | 同上 |

入れないもの: `bypassGovernance`、`writeFileRetentions`、`writeFileLegalHolds`、`writeBucketRetentions`、bucket と鍵の操作。期限は 1 回の作業ごとに短く（例 1 日）作るか、無期限にして作業記録に使った日を残すかを owner が決める。特定（§3(b) 3）は既存の `yataverse-usage-ro` で足り、削除の鍵に `readFiles` を足さない。

## 5. 記録

運営者の非公開の作業記録（この repo には置かない）に、1 件ごとに次を書く。

- 案件 ID、種類（35 条の消去／Hold の開始／Hold の終了）、受付日、完了日、担当
- 本人確認の方法（署名の値そのものは書かない）
- 消したファイルの件数と、消した名前の一覧の sha256（一覧そのものは書かない）
- 読み戻しの結果（各名前で version 0 件、`GET` 404）
- Hold なら理由の種類、終了日、消去の予定日

記録そのものの保持期間は §7 で決める。

## 6. この手順が扱わないもの

- **block の中身:** CID で指される bytes は内容のアドレスで、同じ bytes を複数の人が書くことがある。消去するかどうかは内容と request ごとに Legal が判断する。公開の読み出しを止めるだけなら `READ_DENY_CIDS`（[read-deny-log](read-deny-log.md)）がある。lock つきの block は期限まで消せない（§3(d)）。
- **Workers Logs:** 個別に消せない。この PR 以降は識別子を入れない（[log-privacy](log-privacy.md)）。それ以前の記録は保持期間（最大 7 日）で消える。
- **Drive pack と E2EE pack:** `requester` が 0、または owner 登録が Durable Object にある。別の手順が要る。

## 7. owner の確認事項（この PR では行わない）

1. 削除の鍵と Hold の鍵の作成（§4）と、その期限の決め方。
2. lifecycle rule L1 の設定（§2）。設定後に `b2_get_bucket` で読み戻す。
3. `ipld/receipts/archive/` の受領証の保持期間（推奨: lease の `retentionUntil` から 180 日）。
4. 会計記録（§3(c)）の実装と保存期間。会計記録を 35 条の消去から外す整理を Legal が確認する。
5. §3(b) 1 の本人確認の方法。
6. requester で受領証を探す読み取り専用の script（§3(b) 3）を作るか。
7. 作業記録（§5）の置き場所と保持期間。
