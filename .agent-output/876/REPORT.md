# item 876: AI agent がその場で ID を作って書き込む方式の比較（合成データのみ）

- 日付: 2026-12-08。ブランチ `item-876-agent-identity-eval`（draft PR #264、merge しない、deploy しない）。
- 判断の出どころ: Owner bot msg_bbdcdb5bf921（既定は現行の書き込み範囲を維持、比較は隔離した合成データで先行）。範囲の追加: Decision msg_354d5a626b11、Legal msg_b45cc97a2033。**Decision の裁定 msg_516a5d4a4181**: 方式 A（wallet 署名を誰でも使える、無料枠を超えたら x402）、passkey なし、上限は §1 の表、数えるのは Durable Object だけ、濫用の基準は §7。
- **本番の既定は変えていない。** 新しい経路は `AGENT_IDENTITY_EVAL=on`、`AGENT_ID_*` の 4 つの値、secret `AGENT_ID_PEPPER` に加えて、開く条件 `AGENT_ID_ERASURE_READY=on` と secret `AGENT_ID_OPERATOR_TOKEN_SHA256`（削除の管理鍵の承認と手順の稼働が前提、Legal msg_2203c6ce72a5）がそろったときだけ動く。どれも設定していない。`worker/wrangler.jsonc` には裁定どおり Durable Object の binding（`AGENT_ID_LEDGER`）と migration（`v1-agent-id-ledger`、SQLite）だけを足した。route、secret、flag は変えていない。次の deploy で空の Durable Object クラスができるが、flag がオフなので使われない。これは ADR 0031 D1（Durable Object を使わない）の例外で、wrangler.jsonc の注記に裁定の番号を書いた。
- 鍵はすべてテストと計測の中でメモリに作って捨てた。ディスク、ログ、コメントには書いていない。
- 数字の出どころ:
  - workerd の実測: `node scripts/agent-id-bench/run.mts .agent-output/876/workerd.json`（miniflare 4.20260730.0、ローカルのみ。Cloudflare のアカウントには触れていない）。この workerd が受け付ける互換日付は 2026-08-06 までなので、計測だけその日付で動かした（本番の設定は 2026-11-01）。
  - Node の模擬: `node scripts/agent-identity-eval.mts .agent-output/876/results.json`（in-memory B2、KV の模擬）。
  - テスト: `test/agent-identity.test.mts`（33 件）、workerd の回帰テスト `scripts/agent-id-bench/workerd.test.mts`（5 件、CI の `workerd-ledger` ジョブ）。件数は §10。
- **Dev のレビュー（review 6224430678、msg_5995efcd5e7c）への対応は §11。** Legal の確認（msg_f13b41b5f928 の索引、msg_7f3fddbbb537 の erasure と枠）も反映した。
- **削除の 2 段階（Legal msg_2203c6ce72a5）と Dev の再レビュー（review 6224993701）への対応は §12。Dev の 3 回目のレビュー（review 6225424649）への対応は §13、4 回目（review 6225673529）は §14。**

## 実装したもの

| ファイル | 内容 |
|---|---|
| `worker/src/agent-identity.mts` | `Authorization: AgentSIWE <base64url JSON>` の検証（did:pkh eip155 は EIP-191 で address を復元、did:key は Ed25519）、requester と ネットワークの HMAC、無料枠の台帳（規則は 1 つ、保存先は Durable Object の SQLite、比較用に KV）、nonce 発行の全体上限、日ごとの集計と濫用の判定（`metrics`）、`AgentIdLedgerCore`（Durable Object の中身） |
| `worker/src/agent-id-ledger-do.mts`、`worker/src/entry.mts` | workerd 用の `AgentIdLedger extends DurableObject`。`entry.mts` から export（`cloudflare:workers` は workerd にしかないので、Node のテストは `AgentIdLedgerCore` を使う） |
| `worker/src/index.mts` | flag がオンで `AgentSIWE` のときだけ `writeAgentBlock` に分岐。`GET /agent-id/nonce`、`POST /agent-id/requests?action=erase|disclose`、`GET /agent-id/requests/<requestId>`（削除の状態）、`GET /agent-id/erasures` と `POST /agent-id/erasures/<requestId>/complete`（運営の token）、`GET /agent-id/metrics`（運営の token、`AGENT_ID_METRICS_TOKEN_SHA256` がなければ 404）。オフでは従来どおり |
| `src/agent-id-erasure.mts`、`scripts/agent-id-erasure-plan.mts` | 削除・開示の前に、受領証の各 version の署名と requester を確かめて対象を決める（オペレータ用、B2 には触れない） |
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

### 期限切れの処理（Dev 6224993701 の 3、workerd で実測）

行の名前を消える順に並べ（nonce は `n:<期限>:`、カウンタは `d:<日付>:`）、alarm の仕事を nonce の掃除と日を閉じる処理に分けた。

| 場面 | 結果 |
|---|---|
| 使われない nonce 5,000 件、10 秒おき（約 14 時間）。ほかに 1 万 ID・1 万ネットワークのカウンタがある | 掃除は 835 回（60 秒に 1 回まで）。1 回の読み込みは、消した nonce + 固定の 12 行（最大 18 行）。書き込みは消した nonce 1 件に 1 行。カウンタ、集計、削除の請求の行には触れない |
| 全体上限分（10,000 回、全部別の ID とネットワーク）の日を閉じる | 書き込み 19,749 行、読み込み 58,994 行（その日の `d:` の範囲だけ） |
| 受け付けた無料書き込み 1 回（nonce を含む、§4 の経路） | 書き込み 6 行、読み込み 7.1 行（版ごとのカウンタを 1 行ずつ読むので前回の 5.5 から増えた） |

前の形は、nonce の alarm のたびに `q:` と `m:` の prefix 全体を読み、次の alarm を決めるのにも全部の nonce とカウンタを列挙していた。nonce が 1 日 50,000 件でカウンタが 2 万行あると、1 回の alarm で 2 万行以上を読み、alarm も nonce ごとに動いた。

### workerd の回帰テスト（`scripts/agent-id-bench/workerd.test.mts`、CI でも動く）

| テスト | 結果 |
|---|---|
| nonce を 300 件同時に発行（上限 120） | 120 件だけ発行、すべて別の値、残りは `nonce-quota-exhausted`、行の書き込みは 240（断ったものは 0） |
| 同じ nonce を 200 件同時に消費 | 1 件だけ成功 |
| 1 つのネットワークから 400 の ID が同時に（上限 40） | 40 件だけ通る、残りは `free-quota-exhausted-net` |
| 600 のネットワークと ID から同時に（全体の上限 75 回、または 75 回分のバイト） | どちらも 75 件だけ通り、上限に達した日として数える |
| 使われない nonce 300 件（7 秒おき）と 4,002 行のカウンタ | 掃除の 1 回の読み込みは消した nonce + 16 行以下、回数は 60 秒に 1 回まで、カウンタは日を閉じるまで残る |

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
| nonce | 一時的 | 期限とランダム値 | Durable Object | 使った時点で削除。使われなければ 180 秒後の期限で使えなくなり、alarm の掃除が期限から 60 秒以内に削除 |
| 削除の請求 | 一時的 | request ID、受付時刻、状態。受付中だけ pepper 版ごとの requester の HMAC | Durable Object | 完了で requester を消し、状態（受付時刻、完了時刻、残した件数と理由）だけを 90 日 |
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
| 5. 削除・開示請求の本人確認は wallet での 1 回の署名、確認後にその HMAC の受領証を削除・開示 | 流れをテストで示した。削除は 2 段階（Legal msg_2203c6ce72a5）: 署名で**受け付け**（request ID、状態の URL、Legal の受け付けの文。「deleted」とは言わない）、オペレータが受領証と索引を消して**完了**にすると、状態は「Deleted on <UTC 時刻>.」、Hold で残したものがあれば一部を消していないことと理由。開示は pepper の版ごとの HMAC を返す。枠カウンタは消さない（Legal msg_7f3fddbbb537）。索引は手がかりにすぎず、各受領証の version の署名と requester を確かめてから開示・削除・Hold する（他人の version、壊れた署名、stale な索引を対象にしないことをテストした）。管理鍵がオーナーに承認され、手順が動くまで経路全体はオフ（開く条件）。同じ署名の再送と、他人の DID を名乗る署名は拒否 |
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

最悪は、nonce を毎日 50,000 件出させ（全部使われる、または全部使われずに掃除される。どちらも 1 件 3 行）、無料書き込みを毎日 10,000 回・256 MiB を全部別の ID とネットワークで使い切られる場合。行の数は §4 の実測（nonce の発行 2、消費か掃除 1、受け付けた書き込みのカウンタ 3、その日を閉じる 19,749）。

| 項目 | 計算 | 月額 |
|---|---|---:|
| Durable Object 行の書き込み | nonce 150 万件 × 3 行 + 書き込み 30 万回 × 3 行 + 日を閉じる 30 回 × 19,749 行 = 599 万行 | $5.99 |
| Durable Object 行の読み込み | 書き込み 1 回 7.1 行、掃除 1 日 1,440 回 × 12 行、日を閉じる 1 回 59,000 行など。月 2,500 万行未満（込み枠は 250 億行、超過 $0.001 / 100 万行） | $0.03 未満 |
| Durable Object 実行時間 | 128 MB で 1 か月ずっと動いた場合 | $4.05 |
| Durable Object リクエスト | nonce 150 万件 × 3（発行、消費、枠消費）+ alarm 月 43,000 回まで（掃除は 60 秒に 1 回まで） | $0.68 |
| Workers リクエスト | nonce 150 万件 + PUT 150 万件 | $0.90 |
| Workers CPU | PUT 5 ms、nonce 1 ms の見積り | $0.18 |
| B2 の索引 | 1 回あたり PUT 1 件、0 バイト（Class A は無料） | $0 |
| B2 保存（新しい分） | 256 MiB/日 × 30 日 = 8 GB | 1 か月目 $0.06、12 か月目 $0.67（たまり続ける） |
| 受領証 | 10,000 件/日 × 628 B、180 日で削除 | $0.01 |
| **合計** | | **1 か月目 約 $11.9、12 か月目 約 $12.5** |

- 前回の案（全体 1 GiB・10 万回/日、nonce の上限なし）の約 $23〜25 から半分になった。nonce の全体上限で、断られた書き込みの費用にも上限がついた（前回は botnet なら上限なし）。
- 前回の表（$11.3）は日を閉じるときのカウンタの削除を数えていなかった。今回はそれを足し（+$0.59）、alarm の回数の上限（前の形は nonce ごとに alarm が動き得た、月 150 万回で +$0.23）を入れた。
- 一番大きいのは Durable Object の行。nonce を保存しない形（HMAC 付きの使い捨て値で、使ったものだけ記録）にすれば nonce あたり 3 行が 2 行になる。
- 1 回の原価は込み枠を除いて約 $0.000006。方式 B の最小価格 $0.001 の約 160 分の 1。

## 9. わかったこと

1. 主体ごとの枠は sybil を止めない。費用の上限は全体枠で、公平さの崩れはネットワークの偏り（基準 2）で見る。
2. Durable Object は workerd でも上限ちょうど。断られた要求は行を書かないので、費用に効くのは nonce の発行と受け付けた書き込みだけ。
3. 受け付けた無料書き込みは 6 行、断った書き込みは 3 行（実測）。
4. 裁定の上限での最悪値は月 $12〜13 で、ほとんどが Durable Object。保存はたまり続けるが、256 MiB/日なら 1 年で $0.67/月。
5. 方式 B（現行）は台帳も漏れも要らない。方式 A の利点は、支払い手段を持たない agent が最初の数件を書けること。

## 10. 未充足・範囲外・検証

- Legal 条件 4（方針の公開）、6（本番の削除経路と 451）は未充足。
- 受領証の管理鍵はない（作成はオーナー確認事項、runbook §5）。
- 規約と方針の本番 URL、CAR の無料枠、`by-requester` の目印（Legal の確認が要る）。
- workerd の実測はローカルの miniflare。互換日付は 2026-08-06（この workerd の上限）。本番の Cloudflare では測っていない。
- passkey は裁定どおり評価していない。
- 索引の lifecycle（180 日）と削除の鍵の作成はオーナー確認事項。本番の B2 は変えていない。
- 削除は 2 段階にした（Legal msg_2203c6ce72a5）。受け付けの文の「normally within the same UTC day」は、管理鍵の承認と手順の稼働を開く条件（`AGENT_ID_ERASURE_READY`）にして守る。
- **展開の注意: CACAO の厳格な Ed25519 検証は、`AgentSIWE` がオフでも CACAO の書き込み全部に効く**（非正規の did:key と、ZIP-215 でだけ通る署名は 401 になる）。deploy の前後で CACAO の 401 の増え方を比べる（`docs/agent-identity-design.md` の最後）。
- **別の項目:** `worker/src/e2ee-packs.mts` の E2EE の文の署名の検証は、まだ noble の既定（ZIP-215）のまま（この PR の範囲外。鍵は同じ `ed25519PubFromDidKey` を通るので、退化鍵と別の綴りは拒否される）。
- `pnpm test`: 957 件、892 pass、0 fail、65 skip（skip は既存）。`test/agent-identity.test.mts` は 33 件。workerd の回帰テスト: 5 件、5 pass、0 fail、0 skip。

## 11. Dev のレビュー（6224430678）への対応

| 指摘 | 対応 | テスト |
|---|---|---|
| 1. Ed25519 の ID を正規化・厳格検証してから requester を作る | did:key は base58btc の正規の綴りだけ（再エンコードして一致）。鍵は正規の点の表し方で、位数が小さくなく、ねじれのない点に限る。署名は `zip215: false`（RFC 8032）。CACAO の書き込み（`cacao-auth.mts`）にも同じ関数を使う | 別の綴りと退化鍵（ZIP-215 では通る署名）の拒否、y ≥ p の拒否、同じ鍵の 2 回の書き込みで受領証と索引の requester が同じ |
| 2. erasure で当日の ID の枠を戻さない | erasure は枠カウンタに触れない。受領証と索引の削除はオペレータ。Legal が確認済み（msg_7f3fddbbb537）で、答えに Legal の文を入れた | 上限に達したあとに erasure しても 402 のまま、カウンタの行は回数とバイトだけ |
| 3. nonce の保持と日ごとの集計 | nonce は期限を名前に持ち、alarm が期限の時刻に消す。alarm は終わった UTC の日を古い順に全部閉じる（遅れても、その日のカウンタで、2 度は閉じない）。閉じた日に届いた課金は開いている日に数え（`lateCharges`）、閉じた日の返却は集計と累計を直す（`lateRefunds`）。ちょうど使い切った日も上限の日に数える。各操作は `transactionSync` 1 回 | 日の境目（23:59:59.999 と 00:00:00.000）、3 日遅れの alarm、2 回目の close、遅れた課金と返却、ちょうど使い切る日、3 つ目の行の失敗で全部戻る（メモリと SQLite の両方） |
| 4. migration の復旧と ADR の例外の範囲 | `docs/agent-identity-design.md`。例外はこの台帳だけ（e14355）、最初の migration の deploy は別承認（e14370）、クラスと namespace を残して flag を外す前進の復旧、alarm の挙動。runbook の停止の行に「secret delete はその場で新しい version を deploy する」と書き、pepper のローテーションを §6 に分けた（版付きの requester、古い版は受領証の保持期間が終わるまで残す） | wrangler.jsonc の binding と migration のテスト |
| 5. workerd の回帰テスト | `scripts/agent-id-bench/workerd.test.mts` と CI のジョブ | 同じ nonce の並行発行と並行消費、ネットワークの上限、全体の上限（回数とバイト） |


## 12. 削除の 2 段階（Legal msg_2203c6ce72a5）と Dev の再レビュー（6224993701）への対応

| 指摘 | 対応 | テスト |
|---|---|---|
| Legal (1) 受け付けでは「deleted」と言わない | 署名を確かめたら請求を台帳に残し、202 で request ID、状態の URL、Legal の文（msg_1241c6719fc4）を返す | 文の完全一致、「deleted on」「have deleted」を含まない、答えに requester がない |
| Legal (2) request ID の状態と完了 | `GET /agent-id/requests/<id>`（受付中は「received on … and is being processed」）。オペレータが `POST /agent-id/erasures/<id>/complete` で完了にすると「Deleted on <UTC 時刻>.」。Hold で残したら `kept` を付け、一部を消していないことと理由（APPI 35 条 7 項、36 条）。完了で requester を消し、状態は 90 日 | token なし 401、2 回目の完了 409、理由の値が違えば 400、未知の ID 404、完了後に台帳の請求に requester がない、90 日後に 404 |
| Legal (3) 手順が整うまで経路を開かない | `AGENT_ID_ERASURE_READY=on` と `AGENT_ID_OPERATOR_TOKEN_SHA256` がないと経路全体がオフ。runbook と設計の記録の開く条件に書いた。手順の前に開くなら文を正直な期間に変える | 片方でも欠けるとオフ |
| Legal (4) hide と削除の間 | 既存の告知が覆うので、完了の状態は「Deleted on」 | 上の文のテスト |
| Dev 1. 索引は手がかり、持ち主を確かめる | `src/agent-id-erasure.mts` の `erasurePlan` と `scripts/agent-id-erasure-plan.mts`。各 version を公開鍵で検証し、署名された requester が請求の HMAC で、署名された requestId が名前と同じものだけを開示・削除・Hold の対象にする。合わない version と stale な索引は対象にしない。請求者自身の索引は消す。runbook §5 を書き直した | 同じ requestId に他人の requester を署名した version、署名の壊れた version、別の requestId の受領証の version、他人の受領証を指す索引、何も指さない索引。Hold は持ち主を確かめた version だけに掛かる |
| Dev 2. deny と枠が pepper のローテーションで外れない | deny は全部の版（current、next、retired、deny only）の HMAC で照合。retired は検索期間のあと `{"pepper", "lookup": false}` で deny だけ残す。枠は ID とネットワークのカウンタを枠の版で足して比べ、current にだけ足す。ローテーションは next を先に置く 2 回の deploy（runbook §6）。壊れた版の設定は経路をオフにする | 止めた ID を retired と deny only のどちらでも 403、日の途中のローテーションと、staged と rotated の deploy の交互の書き込みで ID 枠 4 とネットワーク枠 6 がちょうど、deny only の版は検索に出ない、壊れた設定 4 種でオフ |
| Dev 3. 期限切れの処理の上限と費用 | 行の名前を日付の先に（`d:<日付>:`）、削除の請求の期限の索引 `x:`。nonce の掃除は期限切れの範囲だけを消し、次の alarm は先頭の 1 行ずつで決める（60 秒に 1 回まで）。日を閉じるのは終わった日のカウンタか期限の来た `x:` があるときだけ。実測と月額は §4、§8 | Node: nonce 2,000 件で掃除 1 回の固定の読み込みは 5 行以下、カウンタと請求の行に触れない、日を閉じたら `d:` が 0、請求の状態は期限に消える。workerd: §4 の回帰テスト |
| Dev 4. CACAO の厳格な検証は flag オフでも効く | 展開の注意として設計の記録と §10 に書いた。E2EE の文の検証（ZIP-215）は別の項目として §10 に残した | — |

## 13. Dev の 3 回目のレビュー（6225424649、head 85dbe0e）への対応

| 指摘 | 対応 | テスト |
|---|---|---|
| 1. 照合できなかった version を他者のものと分ける | `src/agent-id-erasure.mts` の `classifyVersion` は、version を請求者のもの、他者のもの（署名が検証でき、別の requester か別の requestId）、照合できていない（`pending`: 署名の鍵が手元の一覧にない、ダウンロードしていない、署名が検証できない）に分ける。`pending` のある索引は消さず、`complete: false` を返す。運用者は完了にせず、あとでもう一度照合する。対象外は他者と確定した version と stale な索引だけ。runbook §5 の手順 5〜10 を書き直した | 3 つに分けた: 鍵がない（鍵の一覧なし、空、別の鍵）、ダウンロード前、署名が壊れた写し → `pending`、索引は残り未完了、鍵と全 version がそろうと完了。stale（何も指さない、他者の受領証だけを指す）→ 索引だけ消す。他者と確定（同じ requestId に他人の requester、別の requestId）→ 触らない、Hold は自分の version だけ |
| 2. 止めても受け付け済みの請求を閉じない | 状態と運用者の入口を `erasureServiceRoute` に分け、ledger の binding と有効な operator digest があれば、受付と書き込みが閉じていても同じ認可で答える（`erasureServiceOpen`）。runbook §4 の停止の行に、operator の secret を消さないことを書いた | 受付 → 停止（flag を外す、pepper を消す、`AGENT_ID_ERASURE_READY` を外す、nonce の上限 0 の 4 通り）→ 書き込みは 401、nonce は出ない → 同じ ID の状態、token なしは 401、未処理の一覧、完了、「Deleted on」 |
| 3. operator digest は認証と同じ検証で有効なときだけ開く | `tokenDigests`（カンマ区切りの 64 桁 hex、1 つでも形が違えば null）を、開く条件と運用者の入口の認証（`operatorAllowed`）の両方で使う | 形の違う 9 通り（`-`、hex でない、63 桁、末尾のカンマ、1 つだけ不正、空白、空、未設定、65 桁）で、設定が null、書き込みは 401、受付と nonce は経路なし、何も保存しない |

`pnpm test`: 954 件、889 pass、0 fail、65 skip（既存）。workerd の回帰テスト: 5 件、5 pass。

## 14. Dev の 4 回目のレビュー（6225673529、head 0741d9e）への対応

| 指摘 | 対応 | テスト |
|---|---|---|
| 削除計画の入力で「version の一覧を取れていない」と「全件を列挙して 0 件」が同じ空配列になり、索引の削除と `complete: true` を出し得る | 入力を requestId ごとに `{ listing: "complete" \| "partial", versions }` にした。stale（`no-receipt`、`stale-index-entry`）にするのは `complete` のときだけ。requestId がない、形が違う（古い配列の形、`listing` なし、`versions` なし、null）は `pending`（`not-listed`）、`partial` は `pending`（`listing-incomplete`）。どちらも索引を残し、請求は未完了。`partial` でも取れた version は判定する。CLI の入力の説明と runbook §5 の手順 4（`b2_list_file_versions` を `nextFileName` がなくなるまで、結果の書き方）に境界を書いた | 3 つに分けた: 入力の欠落（5 通り）→ pending、索引は残り、ほかの requestId は進む。途中までの列挙（空の 1 ページ、1 件取れて失敗）→ pending、取れた分は判定。正しく 0 件 → `no-receipt` で索引を消し、完了 |

`pnpm test`: 957 件、892 pass、0 fail、65 skip（既存）。workerd の回帰テスト: 5 件、5 pass。
