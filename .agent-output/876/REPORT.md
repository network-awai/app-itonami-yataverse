# item 876: AI agent がその場で ID を作って書き込む方式の比較（合成データのみ）

- 日付: 2026-12-08。ブランチ `item-876-agent-identity-eval`（draft PR #264、merge しない、deploy しない）。
- 判断の出どころ: Owner bot msg_bbdcdb5bf921（既定は現行の書き込み範囲を維持、比較は隔離した合成データで先行）。範囲の追加: Decision msg_354d5a626b11、Legal msg_b45cc97a2033。**Decision の裁定 msg_516a5d4a4181**: 方式 A（wallet 署名を誰でも使える、無料枠を超えたら x402）、passkey なし、上限は §1 の表、数えるのは Durable Object だけ、濫用の基準は §7。
- **本番の既定は変えていない。** 新しい経路は `AGENT_IDENTITY_EVAL=on`、`AGENT_ID_*` の 4 つの値、secret `AGENT_ID_PEPPER` がそろったときだけ動く。どれも設定していない。`worker/wrangler.jsonc` には裁定どおり Durable Object の binding（`AGENT_ID_LEDGER`）と migration（`v1-agent-id-ledger`、SQLite）だけを足した。route、secret、flag は変えていない。次の deploy で空の Durable Object クラスができるが、flag がオフなので使われない。これは ADR 0031 D1（Durable Object を使わない）の例外で、wrangler.jsonc の注記に裁定の番号を書いた。
- 鍵はすべてテストと計測の中でメモリに作って捨てた。ディスク、ログ、コメントには書いていない。
- 数字の出どころ:
  - workerd の実測: `node scripts/agent-id-bench/run.mts .agent-output/876/workerd.json`（miniflare 4.20260730.0、ローカルのみ。Cloudflare のアカウントには触れていない）。この workerd が受け付ける互換日付は 2026-08-06 までなので、計測だけその日付で動かした（本番の設定は 2026-11-01）。
  - Node の模擬: `node scripts/agent-identity-eval.mts .agent-output/876/results.json`（in-memory B2、KV の模擬）。
  - テスト: `test/agent-identity.test.mts`（21 件）、workerd の回帰テスト `scripts/agent-id-bench/workerd.test.mts`（4 件、CI の `workerd-ledger` ジョブ）。件数は §10。
- **Dev のレビュー（review 6224430678、msg_5995efcd5e7c）への対応は §11。** Legal の確認（msg_f13b41b5f928 の索引、msg_7f3fddbbb537 の erasure と枠）も反映した。

## 実装したもの

| ファイル | 内容 |
|---|---|
| `worker/src/agent-identity.mts` | `Authorization: AgentSIWE <base64url JSON>` の検証（did:pkh eip155 は EIP-191 で address を復元、did:key は Ed25519）、requester と ネットワークの HMAC、無料枠の台帳（規則は 1 つ、保存先は Durable Object の SQLite、比較用に KV）、nonce 発行の全体上限、日ごとの集計と濫用の判定（`metrics`）、`AgentIdLedgerCore`（Durable Object の中身） |
| `worker/src/agent-id-ledger-do.mts`、`worker/src/entry.mts` | workerd 用の `AgentIdLedger extends DurableObject`。`entry.mts` から export（`cloudflare:workers` は workerd にしかないので、Node のテストは `AgentIdLedgerCore` を使う） |
| `worker/src/index.mts` | flag がオンで `AgentSIWE` のときだけ `writeAgentBlock` に分岐。`GET /agent-id/nonce`、`POST /agent-id/requests?action=erase|disclose`、`GET /agent-id/metrics`（運営の token、`AGENT_ID_METRICS_TOKEN_SHA256` がなければ 404）。オフでは従来どおり |
| `worker/wrangler.jsonc` | `durable_objects.bindings` と `migrations` だけ |
| `docs/agent-identity-runbook.md` | 上限、計測、濫用の基準、止め方、索引と削除・開示の手順、pepper の版とローテーション |
| `docs/agent-identity-design.md` | 設計の記録: ADR 0031 D1 の例外の範囲、migration の承認、前に進める復旧、alarm、原子性、日付の境目 |
| `worker/src/cacao-auth.mts` | Ed25519 の did:key を正規の綴りと素数位数の点に限り、検証を RFC 8032 の厳格な形にした（CACAO の書き込みにも効く） |
| `.github/workflows/ci-node22-24.yml` | workerd の回帰テストのジョブ `workerd-ledger` |
| `scripts/agent-id-bench/` | workerd での実測（miniflare は本体の依存に入れず、この中で別に入れる） |
| `test/agent-identity.test.mts`、`test/agent-identity-fixtures.mts`、`scripts/agent-identity-eval.mts` | テストと模擬 |

対象はブロックの `PUT /ipfs/<cid>` だけ。CAR、リース付き書き込みは無料枠の対象外。

## 1. 上限（Decision の裁定、UTC の 1 日）

| 対象 | 回数 | バイト | 変える値 |
|---|---:|---:|---|
| ID ごと | 20 | 4 MiB | `AGENT_FREE_ID_WRITES_PER_DAY`、`AGENT_FREE_ID_BYTES_PER_DAY` |
| ネットワーク（/24・/48）ごと | 200 | 32 MiB | `AGENT_FREE_NET_WRITES_PER_DAY`、`AGENT_FREE_NET_BYTES_PER_DAY` |
| 全体（開始時） | 10,000 | 256 MiB | `AGENT_FREE_GLOBAL_WRITES_PER_DAY`、`AGENT_FREE_GLOBAL_BYTES_PER_DAY` |
| nonce の発行（全体） | 50,000 | — | `AGENT_NONCE_GLOBAL_PER_DAY` |

`DEFAULT_LIMITS` がこの値で、テストで固定した。nonce の上限はテストで 4 件目が 429、翌日に戻ることを確かめた。

## 2. 方式ごとの比較（まとめ）

| 項目 | A: wallet 署名で ID をその場で作る + 無料枠 + x402（採用） | B: x402 だけ（現行、基準） |
|---|---|---|
| 同じ主体の再登録 | 冪等。同じ wallet は chain id や大文字小文字が違っても 1 つの requester・1 つの枠 | ID がない |
| sybil で漏れる無料枠（1 日） | 主体ごとの枠は鍵を作れば増える。止めるのはネットワーク枠と全体枠。最悪は全体枠（10,000 回・256 MiB） | 0 |
| 枠の正確さ | Durable Object（workerd 実測）で並行 1,000 件でも上限ちょうど。KV は超える | 該当なし |
| 保存する個人データ | HMAC だけ（§6） | 受領証に SHA-256(did:pkh)。address から誰でも再計算できる |
| 月額の最悪値 | 約 $11〜12（§8） | 書き込みごとに支払い |

## 3. sybil: 無料枠がどれだけ漏れるか（Node の模擬、§1 の上限、1 件 200 KiB）

| 攻撃のしかた | wallet 数 | ネットワーク数 | 通った無料書き込み | 漏れたバイト | 止めた枠 |
|---|---:|---:|---:|---:|---|
| 1 wallet、1 ネットワーク | 1 | 1 | 20 | 3.9 MiB | ID |
| 1,000 wallet、1 ネットワーク | 1,000 | 1 | 163 | 31.8 MiB | ネットワーク |
| 1,000 wallet、50 ネットワーク（クラウドの IP） | 1,000 | 50 | 1,310 | 255.9 MiB | 全体 |
| 20,000 wallet、5,000 ネットワーク（botnet） | 20,000 | 5,000 | 1,310 | 255.9 MiB | 全体 |

- 鍵を作る費用はほぼ 0 なので、主体ごとの枠は sybil を止めない。止めるのはネットワーク枠と全体枠。
- 8 個の /24 で全体のバイト上限（256 MiB）に届く。そうなると正規の agent も x402 に回る。この偏りは §7 の基準 2（上位 10 のネットワークが半分以上）で検出する。
- ネットワーク枠は CGNAT（100.64.0.0/10）や大きな NAT の利用者をまとめて止めることがある。

## 4. 枠の正確さと行の書き込み数（workerd で実測）

### Durable Object（workerd、SQLite、1 オブジェクト）に同じ ID の枠消費を同時に送る（上限 50）

| 同時に送った数 | 通った数 | 行の書き込み | 行の読み込み | かかった時間 |
|---:|---:|---:|---:|---:|
| 50 | 50 | 150 | 147 | 54 ms |
| 200 | 50 | 150 | 597 | 129 ms |
| 1,000 | 50 | 150 | 2,997 | 410 ms |

- **上限ちょうど。** 断られた枠消費は行を書かない（読むだけ）。
- 1,000 件を約 0.4 秒で処理した（このマシンのローカル値、本番の性能ではない）。全体上限 10,000 件/日は平均毎秒 0.12 件なので、1 オブジェクトで足りる。

### 書き込み 1 回あたりの行（実際の Worker の経路を workerd で通した。100 件、4 KiB）

| 操作 | 行の書き込み | 内訳 |
|---|---:|---|
| nonce の発行 | 2 | nonce 1 行、nonce の日ごとのカウンタ 1 行 |
| 受け付けた無料書き込み（nonce の発行を含む） | **6** | 上の 2 + nonce の削除 1 + ID・ネットワーク・全体のカウンタ 3 |
| 枠を超えて断った書き込み（nonce の発行を含む） | **3** | 上の 2 + nonce の削除 1（429 または 402） |
| 行の読み込み（受け付けた 1 回あたり） | 5.5 | |

B2 への要求は 1 回あたり PUT 3（ブロック、受領証、索引の空オブジェクト）、GET 2、HEAD 1。受領証は 628 バイト、索引は 0 バイト。

### workerd の回帰テスト（`scripts/agent-id-bench/workerd.test.mts`、CI でも動く）

| テスト | 結果 |
|---|---|
| nonce を 300 件同時に発行（上限 120） | 120 件だけ発行、すべて別の値、残りは `nonce-quota-exhausted`、行の書き込みは 240（断ったものは 0） |
| 同じ nonce を 200 件同時に消費 | 1 件だけ成功 |
| 1 つのネットワークから 400 の ID が同時に（上限 40） | 40 件だけ通る、残りは `free-quota-exhausted-net` |
| 600 のネットワークと ID から同時に（全体の上限 75 回、または 75 回分のバイト） | どちらも 75 件だけ通り、上限に達した日として数える |

### KV との比較（Node の模擬。前回と同じ）

| 並行数 | 拠点数 | Durable Object | KV（同時） | KV（1 秒おき、拠点を回る） |
|---:|---:|---:|---:|---:|
| 200 | 1 / 4 / 16 | 50 / 50 / 50 | 200 / 200 / 200 | 50 / 194 / 200 |
| 1,000 | 1 / 4 / 16 | 50 / 50 / 50 | 1,000 / 1,000 / 1,000 | 50 / 194 / 680 |

KV は上限を守れないので使わない（裁定どおり）。

## 5. 拒否のケース（すべて何も保存しない）

| ケース | 応答 |
|---|---|
| 一度使った nonce をもう一度使う | 401 `agent-siwe-nonce-not-valid` |
| このサービスが出していない nonce | 401 `agent-siwe-nonce-not-valid` |
| 期限（180 秒）を過ぎた nonce | 401 `agent-siwe-nonce-not-valid` |
| 署名した文の期限切れ | 401 `agent-siwe-expired` |
| 発行時刻が未来（30 秒超） | 401 `agent-siwe-issued-in-the-future` |
| 有効期間が 300 秒を超える | 401 `agent-siwe-lifetime-too-long` |
| 別のドメイン（`evil.example`、サブドメイン `ipfs.yataverse.com`） | 401 `agent-siwe-wrong-domain` |
| 別の URI | 401 `agent-siwe-wrong-domain` |
| 規約の文（statement）が違う | 403 `agent-siwe-terms-not-accepted` |
| resources に規約と方針の URL がない | 403 `agent-siwe-resources-do-not-match` |
| 別のブロックの CID に署名したもの | 403 `agent-siwe-resources-do-not-match` |
| 別の wallet の DID を名乗った署名 | 401 `agent-siwe-bad-signature` |
| 同じ鍵の別の綴りの did:key（base58btc の先頭に 0 のバイト） | 401 `agent-siwe-issuer-not-accepted` |
| 位数の小さい鍵（単位元など。ZIP-215 ではどの文にも署名が通る） | 401 `agent-siwe-issuer-not-accepted` |
| 正規でない点の表し方（y ≥ p） | 401 `agent-siwe-issuer-not-accepted` |
| 拒否リストにある ID | 403 `agent-id-denied` |
| 無料枠を使い切った（x402 あり / なし） | 402 と x402 の支払い条件 / 429 |
| nonce の発行が全体上限（50,000 件/日）に達した | 429 `nonce-quota-exhausted` |
| フラグがオフ | 401 `unauthorized`（従来どおり） |

nonce は使った時点で消し、使われなければ期限の時刻に alarm が消す。検証の順序は、署名と文の確認 → nonce の消費 → 本文の読み込み → 枠の消費 → 保存。保存に失敗したら枠を返す。

## 6. 保存するデータ（Legal 向け）

| データ | 保存するか | 形 | どこに | いつまで |
|---|---|---|---|---|
| wallet address、DID | しない | — | — | — |
| 署名した SIWE の文、CACAO の全文 | しない | — | — | — |
| requester | する | HMAC-SHA-256(pepper, 正規化した DID)。pepper は Workers secret `AGENT_ID_PEPPER`、版は `AGENT_ID_PEPPER_VERSION`（テストでは毎回使い捨て） | 受領証（B2 `ipld/receipts/by-request/<requestId>`） | 180 日（既存の受領証の保持期間） |
| 索引 | する | 空のオブジェクト。名前が `ipld/receipts/by-requester/<pepper 版>/<HMAC>/<requestId>` | B2（private） | 受領証と同じ 180 日（lifecycle の規則はオーナー確認、未設定）。削除の請求で受領証と一緒に消す |
| 書いた内容 | する | ブロック（CID） | B2 | 取り消しは難しい（statement で本人に示す） |
| 受領証のほかの項目 | する | 種類、CID、サイズ、digest、requestId、受付時刻、結果 | 受領証 | 180 日 |
| nonce | 一時的 | 期限とランダム値 | Durable Object | 使った時点、または 180 秒後の期限に alarm が削除 |
| ID ごとの枠カウンタ | 一時的 | 値は回数とバイトだけ。キーは requester の HMAC と日付 | Durable Object | その日の終わり（UTC）ちょうどで失効し、日を閉じる alarm が消す。**erasure でも消さない**（Legal msg_7f3fddbbb537 が確認済み。枠が戻らないようにするため） |
| ネットワークごとの枠カウンタ | 一時的 | 値は回数とバイト。キーは HMAC(pepper, IPv4 /24 または IPv6 /48) と日付 | Durable Object | 終わった日を閉じるとき（通常は日の終わりの 5 秒後）に消す。alarm が遅れても 7 日が上限 |
| 上限に達した日の印 | する | 日付だけ（`m:cap:<日付>`） | Durable Object | 31 日 |
| 日ごとの集計 | する | 回数、バイト、ネットワーク数、上位 10 の合計（HMAC は含まない） | Durable Object | 31 日。累計の回数とバイトは残す |
| IP アドレスの平文 | しない | — | — | — |
| ログ | する | `{event, scheme: "agent-siwe", kind, bytes}` だけ | Workers Logs | 既存の設定どおり |

テストで、保存したもの全部（B2 の全オブジェクト、ログ、台帳）に address、DID、IP の一部が含まれないことを確かめた。

Legal の開放条件の対応:

| 条件 | 状態 |
|---|---|
| 1. requester は HMAC-SHA-256、pepper は Workers secret、ログの短縮ハッシュも同じ HMAC | 満たす。ログには requester を出さない（item 864 の方針）ので短縮ハッシュも出さない |
| 2. 受領証に CACAO 全文と address の平文を残さない。nonce は 1 回で消し TTL は数分。枠のカウンタは HMAC をキーにし、TTL は枠の期間。IP の平文は使わない | 満たす（表 5） |
| 3. SIWE の statement と resources に規約・方針の URL と 2 つの文 | 満たす。statement は `AGENT_ID_STATEMENT` と完全一致、resources は [規約 URL、方針 URL、書き込む対象] の順で完全一致。規約と方針の URL は仮（`AGENT_ID_TERMS_URL`、`AGENT_ID_POLICY_URL`） |
| 4. 方針の公開 | **未充足**（この PR の範囲外） |
| 5. 削除・開示請求の本人確認は wallet での 1 回の署名、確認後にその HMAC の受領証を削除・開示 | 流れをテストで示した。`POST /agent-id/requests?action=erase|disclose` に署名を付けると、pepper の版ごとの HMAC を返す。erase の答えには Legal が決めた文（その日の枠カウンタは日の終わりまで残る旨）が入る。枠カウンタは消さない（Legal msg_7f3fddbbb537 で確認済み、上限に達したあとの erasure でも枠が戻らないことをテストした）。オペレータは索引 `by-requester/` を列挙して、受領証と索引を消す（テストで、他人の受領証が残ることも確かめた）。受領証の削除と開示はオペレータが HMAC で照合して行う。そのための管理鍵の要件と手順は `docs/agent-identity-runbook.md` §5（鍵はまだなく、作成はオーナー確認事項）。同じ署名の再送と、他人の DID を名乗る署名は拒否 |
| 6. 本番の削除経路と 451 | **未充足**（この PR の範囲外） |

## 7. 濫用の基準と計測

手順の本体は `docs/agent-identity-runbook.md`。

**基準（Decision の裁定）:** 次のどちらかに当たったら、ネットワーク上限を半分（100 回・16 MiB）にして Decision に報告する。

1. 全体上限に 3 日続けて達した。
2. ある日、上位 10 のネットワーク（/24・/48）が全体の無料枠の半分以上を使った（回数かバイトのどちらか）。

**計測（実装済み、テストあり）:** Durable Object が次を持ち、`GET /agent-id/metrics`（運営の token）で返す。集計だけで、HMAC も IP も含まない。

| 計測 | どう数えるか |
|---|---|
| 全体上限に達した日数 | 全体上限で断ったとき、または**ちょうど使い切ったとき**、その日の印（日付だけ）を 31 日残す。`capDays` と、今日までの連続日数 `capStreak` |
| 上位 /24 の偏り | 日ごとに、ネットワークごとのカウンタから上位 10 の回数とバイトを合計し、全体上限に対する割合（`topShareOfCap`）と、その日使われた分に対する割合（`topShareOfUsed`）を出す |
| 保存量 | 終わった UTC の日を alarm が閉じるとき（日の終わりの 5 秒後。遅れても、その日のカウンタで閉じる）に日ごとの回数とバイトを残し、累計（`storedFreeBytes`、`storedFreeWrites`）に足す。まだ閉じていない終わった日はカウンタから数える |
| 判定 | `abuse.capStreak`、`abuse.topNetworks`、当たれば `abuse.action` に手順 |

テストで確かめたこと: 3 日続けて上限に達すると `capStreak` 3 と `action`、1 日空くと 0 に戻る。40 ネットワークに散らばると上位 10 は 33% で当たらない。5 ネットワークに偏ると 60% で当たる。token がなければ 404、違えば 401。workerd でも `metrics` が今日の集計を返した（25 ネットワーク、上位 10 が使った分の 40%）。

**止め方（runbook §4）:** ネットワーク上限を半分、1 つの ID を `AGENT_ID_DENY` で止める、全体を 0 にして x402 だけ、nonce の上限を下げる、`AGENT_IDENTITY_EVAL` を外して経路ごと止める（`wrangler secret delete AGENT_ID_PEPPER` でも止まるが、これはその場で新しい version を deploy する）。pepper のローテーションは停止とは別の手順（runbook §6）。

**受領証の一覧・削除（runbook §5）:** 索引 `ipld/receipts/by-requester/<pepper 版>/<HMAC>/<requestId>` を受領証と一緒に書くので、全件を読まずに prefix の一覧で探せる。鍵は新しく作らず、[受領証の保持と消去](../../docs/receipt-retention-erasure.md) §4 の `yataverse-usage-ro`（特定）と `yataverse-receipts-erase`（削除、prefix `ipld/receipts` が索引にも届く）を使う。**削除の鍵の作成と、by-requester の lifecycle の規則はオーナー確認事項で、どちらもしていない。** Hold の台帳には HMAC と pepper 版も書く。

## 8. 費用（Decision 向け）

### 料金表（2026-12-08 に取得）

| 項目 | 料金 | 出典 |
|---|---|---|
| B2 保存 | $6.95 / TB / 30 日（最初の 10 GB 無料） | https://www.backblaze.com/pricing.md |
| B2 取引 | Class A・B・C は無料。アップロードは無料 | 同上 |
| B2 egress | 保存量の 3 倍まで無料。Cloudflare 経由は無料 | 同上 |
| Workers リクエスト | 月 1,000 万件込み、超過 $0.30 / 100 万件 | https://developers.cloudflare.com/workers/platform/pricing/ |
| Workers CPU | 月 3,000 万 ms 込み、超過 $0.02 / 100 万 ms | 同上 |
| Durable Objects リクエスト | 月 100 万件込み、超過 $0.15 / 100 万件 | https://developers.cloudflare.com/durable-objects/platform/pricing/ |
| Durable Objects 実行時間 | 月 40 万 GB-s 込み、超過 $12.50 / 100 万 GB-s | 同上 |
| Durable Objects SQLite 行の書き込み | 月 5,000 万行込み、超過 $1.00 / 100 万行 | 同上 |

### 月額の最悪値（裁定の上限、30 日、込み枠は本番の他の利用で使い切っている前提）

最悪は、nonce を毎日 50,000 件出させ（全部使われる）、無料書き込みを毎日 10,000 回・256 MiB 使い切られる場合。行の数は §4 の実測（nonce の発行 2、消費 1、受け付けた書き込みのカウンタ 3）。

| 項目 | 計算 | 月額 |
|---|---|---:|
| Durable Object 行の書き込み | nonce 150 万件 × 3 行 + 書き込み 30 万回 × 3 行 = 540 万行 | $5.40 |
| Durable Object 実行時間 | 128 MB で 1 か月ずっと動いた場合 | $4.05 |
| Durable Object リクエスト | nonce 150 万件 × 3（発行、消費、枠消費） | $0.68 |
| Workers リクエスト | nonce 150 万件 + PUT 150 万件 | $0.90 |
| Workers CPU | PUT 5 ms、nonce 1 ms の見積り | $0.18 |
| B2 の索引 | 1 回あたり PUT 1 件、0 バイト（Class A は無料） | $0 |
| B2 保存（新しい分） | 256 MiB/日 × 30 日 = 8 GB | 1 か月目 $0.06、12 か月目 $0.67（たまり続ける） |
| 受領証 | 10,000 件/日 × 628 B、180 日で削除 | $0.01 |
| **合計** | | **1 か月目 約 $11.3、12 か月目 約 $11.9** |

- 前回の案（全体 1 GiB・10 万回/日、nonce の上限なし）の約 $23〜25 から半分になった。nonce の全体上限で、断られた書き込みの費用にも上限がついた（前回は botnet なら上限なし）。
- 一番大きいのは Durable Object の行。nonce を保存しない形（HMAC 付きの使い捨て値で、使ったものだけ記録）にすれば nonce あたり 3 行が 2 行になる。
- 1 回の原価は込み枠を除いて約 $0.000006。方式 B の最小価格 $0.001 の約 160 分の 1。

## 9. わかったこと

1. 主体ごとの枠は sybil を止めない。費用の上限は全体枠で、公平さの崩れはネットワークの偏り（基準 2）で見る。
2. Durable Object は workerd でも上限ちょうど。断られた要求は行を書かないので、費用に効くのは nonce の発行と受け付けた書き込みだけ。
3. 受け付けた無料書き込みは 6 行、断った書き込みは 3 行（実測）。
4. 裁定の上限での最悪値は月 $11〜12 で、ほとんどが Durable Object。保存はたまり続けるが、256 MiB/日なら 1 年で $0.67/月。
5. 方式 B（現行）は台帳も漏れも要らない。方式 A の利点は、支払い手段を持たない agent が最初の数件を書けること。

## 10. 未充足・範囲外・検証

- Legal 条件 4（方針の公開）、6（本番の削除経路と 451）は未充足。
- 受領証の管理鍵はない（作成はオーナー確認事項、runbook §5）。
- 規約と方針の本番 URL、CAR の無料枠、`by-requester` の目印（Legal の確認が要る）。
- workerd の実測はローカルの miniflare。互換日付は 2026-08-06（この workerd の上限）。本番の Cloudflare では測っていない。
- passkey は裁定どおり評価していない。
- 索引の lifecycle（180 日）と削除の鍵の作成はオーナー確認事項。本番の B2 は変えていない。
- erase の答えは本人確認の時点で返り、受領証と索引を消すのはその後のオペレータの作業（runbook §5 で同じ日のうちに終える手順にした）。Legal の文は「消した」と言うので、自動の削除経路（Legal 条件 6）ができるまでは、この順序を Legal に確認してほしい。
- `worker/src/e2ee-packs.mts` の署名の検証は、まだ noble の既定（ZIP-215）のまま（この PR の範囲外。鍵は同じ `ed25519PubFromDidKey` を通るので、退化鍵と別の綴りは拒否される）。
- `pnpm test`: 945 件、880 pass、0 fail、65 skip（skip は既存）。新しいテストは `test/agent-identity.test.mts` の 21 件。workerd の回帰テスト: 4 件、4 pass、0 fail、0 skip。

## 11. Dev のレビュー（6224430678）への対応

| 指摘 | 対応 | テスト |
|---|---|---|
| 1. Ed25519 の ID を正規化・厳格検証してから requester を作る | did:key は base58btc の正規の綴りだけ（再エンコードして一致）。鍵は正規の点の表し方で、位数が小さくなく、ねじれのない点に限る。署名は `zip215: false`（RFC 8032）。CACAO の書き込み（`cacao-auth.mts`）にも同じ関数を使う | 別の綴りと退化鍵（ZIP-215 では通る署名）の拒否、y ≥ p の拒否、同じ鍵の 2 回の書き込みで受領証と索引の requester が同じ |
| 2. erasure で当日の ID の枠を戻さない | erasure は枠カウンタに触れない。受領証と索引の削除はオペレータ。Legal が確認済み（msg_7f3fddbbb537）で、答えに Legal の文を入れた | 上限に達したあとに erasure しても 402 のまま、カウンタの行は回数とバイトだけ |
| 3. nonce の保持と日ごとの集計 | nonce は期限を名前に持ち、alarm が期限の時刻に消す。alarm は終わった UTC の日を古い順に全部閉じる（遅れても、その日のカウンタで、2 度は閉じない）。閉じた日に届いた課金は開いている日に数え（`lateCharges`）、閉じた日の返却は集計と累計を直す（`lateRefunds`）。ちょうど使い切った日も上限の日に数える。各操作は `transactionSync` 1 回 | 日の境目（23:59:59.999 と 00:00:00.000）、3 日遅れの alarm、2 回目の close、遅れた課金と返却、ちょうど使い切る日、3 つ目の行の失敗で全部戻る（メモリと SQLite の両方） |
| 4. migration の復旧と ADR の例外の範囲 | `docs/agent-identity-design.md`。例外はこの台帳だけ（e14355）、最初の migration の deploy は別承認（e14370）、クラスと namespace を残して flag を外す前進の復旧、alarm の挙動。runbook の停止の行に「secret delete はその場で新しい version を deploy する」と書き、pepper のローテーションを §6 に分けた（版付きの requester、古い版は受領証の保持期間が終わるまで残す） | wrangler.jsonc の binding と migration のテスト |
| 5. workerd の回帰テスト | `scripts/agent-id-bench/workerd.test.mts` と CI のジョブ | 同じ nonce の並行発行と並行消費、ネットワークの上限、全体の上限（回数とバイト） |

