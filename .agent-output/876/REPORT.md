# item 876: AI agent がその場で ID を作って書き込む方式の比較（合成データのみ）

- 日付: 2026-12-08。ブランチ `item-876-agent-identity-eval`（draft PR、merge しない）。
- 判断の出どころ: Owner bot msg_bbdcdb5bf921（既定は現行の書き込み範囲を維持、比較は隔離した合成データで先行）。範囲の追加: Decision msg_354d5a626b11、Legal msg_b45cc97a2033。
- **本番の既定は変えていない。** 新しい経路（方式 A）は `AGENT_IDENTITY_EVAL=on` と 5 つの値と Durable Object の binding が全部そろったときだけ動く。`worker/wrangler.jsonc`、secret、route は変えていない。deploy していない。公開していない。
- passkey（方式 C）は Legal の指示で評価から外した。方式 A を中心に、方式 B（x402 だけ、現行）を基準にした。
- 鍵はすべてテストの中でメモリに作って捨てた。ディスク、ログ、コメントには書いていない。
- 数字の出どころ: `node scripts/agent-identity-eval.mts .agent-output/876/results.json`（in-memory B2、Durable Object の代わりの直列化ストア、KV の模擬）と `test/agent-identity.test.mts`（11 件）。`pnpm test` 全体は 934 件中 869 pass、0 fail、65 skip（skip は既存）。

## 実装したもの（評価用、既定オフ）

| ファイル | 内容 |
|---|---|
| `worker/src/agent-identity.mts` | `Authorization: AgentSIWE <base64url JSON>` の検証（did:pkh eip155 は EIP-191 で address を復元、did:key は Ed25519）、requester の HMAC、ネットワークの HMAC、無料枠の台帳（Durable Object 用と KV 用の 2 つのアダプタ、規則は共通）、`AgentIdLedger`（Durable Object クラス。`entry.mts` から export せず、wrangler にも bind しない）、受領証から requester を読む関数 |
| `worker/src/index.mts` | フラグがオンで `AgentSIWE` のときだけ `writeAgentBlock` に分岐。`GET /agent-id/nonce`、`POST /agent-id/requests?action=erase|disclose`。オフでは分岐に入らず、従来どおり（未知の方式は 401、`/agent-id/*` は経路なし） |
| `test/agent-identity.test.mts`、`test/agent-identity-fixtures.mts` | 合成の wallet・did:key、署名、台帳、KV の模擬 |
| `scripts/agent-identity-eval.mts` | 下の表の数字を出す |

対象はブロックの `PUT /ipfs/<cid>` だけ。CAR、リース付き書き込みは無料枠の対象外（リース付きは 400 で拒否）。

## 1. 方式ごとの比較（まとめ）

| 項目 | A: wallet 署名で ID をその場で作る + 無料枠 + x402 | B: x402 だけ（現行） |
|---|---|---|
| 同じ主体の再登録 | 冪等。同じ wallet は chain id（1, 8453, 10）や大文字小文字の違いがあっても 1 つの requester・1 つの枠（テストで確認） | ID がない。payer の address が receipt の requester になる |
| sybil で漏れる無料枠（1 日） | 主体ごとの枠は鍵を作れば無限に増える。止めるのはネットワーク枠と全体枠。最悪は全体枠（案では 1 GiB・10 万件/日） | 0（無料枠がない） |
| 枠の正確さ | Durable Object なら並行 1,000 件でも上限ちょうど。KV では超える（表 3） | 該当なし（毎回支払い） |
| nonce の再利用・期限切れ・ドメイン違い | すべて拒否（表 4） | x402 の EIP-3009 nonce と期限で facilitator が拒否（既存） |
| 保存する個人データ | requester の HMAC、ネットワークの HMAC（1 日で消える）、CID、日時、結果（表 5） | 受領証に SHA-256(did:pkh) が残る。address から誰でも再計算できる |
| 費用の最悪値 | 全体枠で頭打ち。1 か月目 約 $23、12 か月目 約 $25（表 6） | 書き込みごとに支払われる。最小 $0.001、1 MiB あたり $0.01 |
| 運用 | 台帳（Durable Object）、pepper、拒否リスト、枠の監視が増える | 増えない |

## 2. sybil: 無料枠がどれだけ漏れるか

上限案（`DEFAULT_LIMITS`、環境変数で変えられる）: ID ごと 20 件・4 MiB/日、ネットワーク（IPv4 /24、IPv6 /48）ごと 200 件・32 MiB/日、全体 10 万件・1 GiB/日。1 件 200 KiB で試した。

| 攻撃のしかた | wallet 数 | ネットワーク数 | 通った無料書き込み | 漏れたバイト |
|---|---:|---:|---:|---:|
| 1 wallet、1 ネットワーク | 1 | 1 | 20 | 3.9 MiB（ID 枠で止まる） |
| 1,000 wallet、1 ネットワーク | 1,000 | 1 | 163 | 31.8 MiB（ネットワーク枠で止まる） |
| 1,000 wallet、50 ネットワーク（クラウドの IP） | 1,000 | 50 | 5,242 | 1,023.8 MiB（全体枠で止まる） |
| 20,000 wallet、5,000 ネットワーク（botnet） | 20,000 | 5,000 | 5,242 | 1,023.8 MiB（全体枠で止まる） |

- 鍵を作る費用はほぼ 0 なので、**主体ごとの枠は sybil を止めない**。止めるのはネットワーク枠と全体枠だけ。
- 50 個の /24 を持つ攻撃者 1 人で全体枠を使い切れる。そうなると正規の agent も x402 に回る（無料枠の飢餓）。費用は全体枠で上限が決まるが、無料枠の公平さは守れない。
- ネットワーク枠は CGNAT（100.64.0.0/10）や大きな NAT の利用者をまとめて止めることがある。
- 時間あたり: 枠は UTC の日ごとで、日付が変わると戻る。1 日の上限がそのまま時間の上限になる（細かくは既存の `WRITE_REQUEST_LIMITER`、`WRITE_MIB_LIMITER` が IP ごと・1 分ごとに抑える）。

## 3. 枠の正確さ: Durable Object と KV

ID 枠 50 件に対して、同じ ID で書き込みを送った。KV の模擬は Cloudflare の文書どおり「compare-and-set がない」「書いた拠点は自分の書き込みを読むが、他の拠点は最大 60 秒古い値を返す」。

| 並行数 | 拠点数 | Durable Object | KV（同時） | KV（1 秒おきに順番、拠点を回る） |
|---:|---:|---:|---:|---:|
| 50 | 1 / 4 / 16 | 50 / 50 / 50 | 50 / 50 / 50 | 50 / 50 / 50 |
| 200 | 1 / 4 / 16 | 50 / 50 / 50 | 200 / 200 / 200 | 50 / 194 / 200 |
| 1,000 | 1 / 4 / 16 | 50 / 50 / 50 | 1,000 / 1,000 / 1,000 | 50 / 194 / 680 |

- **Durable Object は上限ちょうど**（1 つのオブジェクトが呼び出しを 1 つずつ処理し、読んで確かめて書く間に他の呼び出しが入らない）。
- **KV は上限を守れない。** 同時に来ると全部通る（読む→書くの間に割り込まれる）。同時でなくても、拠点が多いと古いキャッシュで数え直して上限の最大 13 倍通った。KV は費用の上限には使えない。
- Durable Object を 1 つにすると、全体の書き込みがそこに集まる（1 オブジェクトの処理能力の目安は毎秒 数百〜1,000 件程度）。全体枠 10 万件/日（平均毎秒 1.2 件）なら足りる。

## 4. 拒否のケース（すべて何も保存しない）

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
| 拒否リストにある ID | 403 `agent-id-denied` |
| 無料枠を使い切った（x402 あり / なし） | 402 と x402 の支払い条件 / 429 |
| フラグがオフ | 401 `unauthorized`（従来どおり） |

nonce は使った時点で消す。検証の順序は、署名と文の確認 → nonce の消費 → 本文の読み込み → 枠の消費 → 保存。保存に失敗したら枠を返す。

## 5. 保存するデータ（Legal 向け）

| データ | 保存するか | 形 | どこに | いつまで |
|---|---|---|---|---|
| wallet address、DID | しない | — | — | — |
| 署名した SIWE の文、CACAO の全文 | しない | — | — | — |
| requester | する | HMAC-SHA-256(pepper, 正規化した DID)。pepper は Workers secret `AGENT_ID_PEPPER`（テストでは毎回使い捨て） | 受領証（B2 `ipld/receipts/by-request/<requestId>`） | 180 日（既存の受領証の保持期間） |
| 書いた内容 | する | ブロック（CID） | B2 | 取り消しは難しい（statement で本人に示す） |
| 受領証のほかの項目 | する | 種類、CID、サイズ、digest、requestId、受付時刻、結果 | 受領証 | 180 日 |
| nonce | 一時的 | ランダム値 | Durable Object | 使った時点、または 180 秒で削除 |
| ID ごとの枠カウンタ | 一時的 | キーは requester の HMAC と日付 | Durable Object | その日の終わり（UTC）で失効 |
| ネットワークごとの枠カウンタ | 一時的 | キーは HMAC(pepper, IPv4 /24 または IPv6 /48) | Durable Object | その日の終わりで失効 |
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
| 5. 削除・開示請求の本人確認は wallet での 1 回の署名、確認後にその HMAC の受領証を削除・開示 | 流れをテストで示した。`POST /agent-id/requests?action=erase|disclose` に署名を付けると、その wallet の HMAC を返し、erase では枠カウンタも消す。受領証の削除と開示はオペレータが HMAC で照合して行う（gateway の B2 鍵は一覧も削除もできない）。同じ署名の再送と、他人の DID を名乗る署名は拒否 |
| 6. 本番の削除経路と 451 | **未充足**（この PR の範囲外） |

## 6. 費用（Decision 向け）

### 料金表（2026-12-08 に取得）

| 項目 | 料金 | 出典 |
|---|---|---|
| B2 保存 | $6.95 / TB / 30 日（byte-hour 課金、最初の 10 GB 無料） | https://www.backblaze.com/pricing.md |
| B2 取引 | Class A・B・C は無料（pay-as-you-go）。アップロードは無料 | 同上 |
| B2 egress | 保存量の 3 倍まで無料。Cloudflare 経由は無料 | 同上 |
| Workers リクエスト | 月 1,000 万件込み、超過 $0.30 / 100 万件 | https://developers.cloudflare.com/workers/platform/pricing/ |
| Workers CPU | 月 3,000 万 ms 込み、超過 $0.02 / 100 万 ms | 同上 |
| Durable Objects リクエスト | 月 100 万件込み、超過 $0.15 / 100 万件 | https://developers.cloudflare.com/durable-objects/platform/pricing/ |
| Durable Objects 実行時間 | 月 40 万 GB-s 込み、超過 $12.50 / 100 万 GB-s | 同上 |
| Durable Objects SQLite 行の書き込み | 月 5,000 万行込み、超過 $1.00 / 100 万行 | 同上 |
| KV 書き込み（比較用） | 月 100 万件込み、超過 $5.00 / 100 万件 | https://developers.cloudflare.com/kv/platform/pricing/ |

### 1 回の無料書き込みの原価（合成負荷 500 件・4 KiB で測定）

| 項目 | 1 回あたり | 測定・根拠 |
|---|---:|---|
| Workers リクエスト | 2（nonce + PUT） | 経路の構成 |
| B2 PUT / GET / HEAD | 2 / 2 / 1 | in-memory B2 のログ（1,001 PUT、1,000 GET、500 HEAD。PUT の 1 件は方針ブロック） |
| B2 に増えるバイト | ブロック + 受領証 628 バイト | 測定 |
| Durable Object 呼び出し | 3（nonce 発行、nonce 消費、枠の消費） | 経路の構成 |
| Durable Object 行の書き込み | 5（nonce の追加と削除、カウンタ 3 つ） | 経路の構成 |
| 署名の確認 | 約 1.5 ms（did:pkh、did:key とも。この Mac での値で、Worker の CPU の目安にすぎない） | 測定 |
| 込み枠を除いた計算の原価 | 約 $0.000006 / 回 | 上の料金表から |
| 保存の原価 | 1 MiB を 1 か月で約 $0.0000073 | 上の料金表から |

方式 B の価格（`X402_PRICE_MIN` $0.001、`X402_PRICE_PER_MIB` $0.01）は、1 回の原価の約 160 倍以上になる。

### 無料枠の上限案と月額の最悪値

上限案: **ID ごと 20 件・4 MiB/日、ネットワークごと 200 件・32 MiB/日、全体 10 万件・1 GiB/日。** 最悪は、全体枠を毎日使い切り、件数も上限まで使うとき。込み枠は本番の他の利用で使い切っている前提（上乗せ分をそのまま数える）。

| 項目 | 計算 | 月額 |
|---|---|---:|
| B2 保存（新しい分） | 1 GiB/日 × 30 日 = 32 GB | 1 か月目 $0.22、12 か月目 $2.69（たまり続ける） |
| 受領証 | 10 万件/日 × 628 B、180 日で削除 | 最大 $0.08 |
| Workers リクエスト | 2 × 300 万件 | $1.80 |
| Workers CPU | 5 ms × 300 万件（見積り） | $0.30 |
| Durable Object 呼び出し | 3 × 300 万件 | $1.35 |
| Durable Object 行の書き込み | 5 × 300 万件 | $15.00 |
| Durable Object 実行時間 | 128 MB で 1 か月ずっと動いた場合 | $4.05 |
| **合計** | | **1 か月目 約 $23、12 か月目 約 $25** |

- 費用の大半は Durable Object の行の書き込み。nonce を HMAC 付きの使い捨て値（保存せず、使ったものだけ記録）にすれば 5 行が 4 行に減る。
- 枠を超えて拒否されたリクエストにも費用がかかる。nonce の発行 100 万件で約 $1.45（Workers $0.30 + DO $0.15 + 行 $1.00）。nonce の発行は既存の `WRITE_REQUEST_LIMITER`（IP ごと、1 分ごと）で抑えるが、botnet が相手だと上限はない。nonce 発行の全体の上限が別に必要。
- 全体枠を 10 GiB/日にすると、保存は 12 か月目で約 $27/月になる。保存は消さない限りたまり続ける点が、上限を決めるうえで一番大事。

## 7. 濫用を止める手段（runbook の案）

| 段階 | すること | 効き目 |
|---|---|---|
| 平常 | 全体枠の使用率（Durable Object の `q:all:<日付>`）を毎時確認。80% を超えたら通知 | 早めに気づく |
| 1 つの ID を止める | 受領証から requester の HMAC を見つけ、`AGENT_ID_DENY` に足す（カンマ区切り） | その ID は 403。同じ wallet は別の chain でも同じ HMAC なので止まる。鍵を作り直せば抜けられる |
| ネットワークを絞る | `AGENT_FREE_NET_WRITES_PER_DAY`、`AGENT_FREE_NET_BYTES_PER_DAY` を下げる | 1 か所からの大量 wallet を抑える |
| 無料枠を止めて x402 だけにする | `AGENT_FREE_GLOBAL_BYTES_PER_DAY=0` | 全員に 402 と支払い条件を返す（方式 B と同じになる） |
| 経路ごと止める | `wrangler secret delete AGENT_ID_PEPPER`（deploy なしで効く）、または `AGENT_IDENTITY_EVAL` を外して deploy | `AgentSIWE` は未知の方式として 401 |
| 後始末 | 濫用の受領証を `ipld/receipts-hold/<caseId>/` にコピー（既存の保持の例外） | 証拠を残す |

注意: pepper を変えると、すべての requester HMAC と枠が変わる（同じ wallet が別人になる）。止めるとき以外は変えない。

テストで確かめたこと: `AGENT_ID_DENY` で 1 つの ID だけ 403、全体枠 0 で 402、pepper を消すと経路がオフ。

## 8. わかったこと

1. 方式 A の無料枠は、sybil に対しては全体枠でしか上限が決まらない。主体ごとの枠は正規の利用者の公平さのためのもので、濫用対策にはならない。
2. 枠の上限を守るには Durable Object が必要。KV は並行でも拠点の違いでも上限を超えるので、費用の上限には使えない。
3. 同じ wallet の再登録は、address を小文字にして chain id を外せば冪等になる。そうしないと 1 つの wallet が chain の数だけ枠を持つ。
4. 費用の最悪値は全体枠 1 GiB/日なら月 $25 程度で、ほとんどが Durable Object の行。保存はたまり続ける。
5. 方式 B（現行）は無料枠の漏れも台帳も要らない。方式 A の利点は、支払い手段を持たない agent が最初の数件を書けることだけ。

## 9. 未充足・範囲外

- Legal 条件 4（方針の公開）、6（本番の削除経路と 451）。
- 受領証の削除・開示はオペレータの手作業（B2 の gateway 鍵は一覧も削除もできない）。本番では requester HMAC からの索引か、別の鍵での削除手順が要る。
- `AgentIdLedger` の wrangler への binding と migration、規約・方針の本番 URL、CAR の無料枠。
- 実機の Cloudflare（miniflare / workerd）での Durable Object の測定はしていない。ここでの Durable Object は「呼び出しを 1 つずつ処理する」性質を直列化で再現したもの。
- passkey（方式 C）は Legal の指示で評価していない。
