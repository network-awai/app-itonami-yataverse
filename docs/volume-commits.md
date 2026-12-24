# 1 つの volume の commit の順序（AWAI-4133）

端末が Awai FS の volume を同期するとき、サーバは commit に 1 ずつ増える番号（epoch）を付ける。
古い状態を元にした commit は、理由を付けて断る。実装は `worker/src/volume-commits.mts`、試験は
`test/worker-volume-commits.test.mts`。

**今は止めてある。** `VOLUME_COMMIT_ALLOWLIST` に volume を書くまで、どの volume にも応答しない。

## 経路

| 要求 | 応答 |
| --- | --- |
| `POST /awai-drive/v1/volumes/<volume>/commits` | 201 で追加。同じ commit の再送は 200 と `repeated: true` |
| `GET .../commits/head` | 最新の commit とその digest |
| `GET .../commits/<epoch>` | 指定した commit |

commit の項目は `v`、`volume`、`epoch`、`baseEpoch`、`base`、`root`、`key`、`sig` の 8 つだけで、余分な項目があれば断る。

- `volume` は署名鍵（Ed25519 の公開鍵）の SHA-256。名前から書き手が決まるので、登録は要らない。
- `epoch` は必ず `baseEpoch + 1`。`base` は元にした commit の digest で、最初の commit だけ `null`。
- `root` は暗号文の CID。平文、path、鍵は送らない。

## 断る理由

| 応答 | 意味 | client がすること |
| --- | --- | --- |
| 409 `base-epoch-stale` | 元にした状態より新しい commit がある。`headEpoch` と `headDigest` を返す | 新しい状態を取り込んでから、利用者の変更を作り直す。黙って付け替えない |
| 409 `base-epoch-unknown` | サーバにない番号を元にしている | 止まって利用者に知らせる。サーバが古い状態に戻った可能性がある |
| 409 `base-mismatch` | 番号は合うが、元の commit が違う | 止まって利用者に知らせる。履歴が分かれている |
| 409 `commit-in-progress` | 同じ番号を別の要求が書いている | 5 秒後に同じ commit を送る |
| 503 `reservation-…` | 順番を決める仕組みに届かない。何も書いていない | 後で同じ commit を送る |

## 順序の決め方

1. commit は 1 件ずつ別の object として B2 に置き、置き換えない。
2. B2 には「なければ作る」という操作がない（条件付きの PutObject は 501）。そこで、書く前に epoch の権利を
   `RESERVATION_URL` の予約から 1 人だけが取る。支払いの依頼番号と同じ仕組みを使う（AWAI-4325）。
3. 予約を取った後に最新の commit をもう一度読み、書いた後に読み戻して照合する。
4. `hint` は読み始める場所を示すだけで、最新かどうかは次の番号がないことで決める。`hint` が古くても答えは変わらない。

Durable Object、KV、D1、R2 は、この Worker に足していない（ADR 0031 D1、2026-12-22 の決定）。
書く途中で止まった要求は、その epoch を最長 10 分ふさぐ。同じ commit は 2 分後から送り直せる。

## できないこと

- **サーバが古い状態を見せても、サーバだけでは分からない。** client が最後に見た epoch と digest を覚えておき、
  返ってきた commit がそこからつながるかを確かめる必要がある（AWAI-4130）。初めて使う端末には、覚えているものがない。
- 読み取りに認証はない。volume の名前を知っている人は、commit の数と `root` を読める。
- commit は消さない。1 件は約 500 byte。
- 遅い応答がある。書き手が並ぶと、まれに 20〜32 秒かかる。client の待ち時間（30 秒）を超えたら、同じ commit をもう一度送る。

## 本番での確認（2026-12-24）

本番と同じ source（`e6ec976`）を 0% の version として置き、この確認のために作った volume を 1 つだけ許した。
version を指定した要求だけがそこに届く。確認の間、普通の要求には 404 `volume-not-served` を返していた。
実際の B2 と x402.nexus の予約を通した。

| 確認 | 結果 |
| --- | --- |
| 同じ commit を元に、5 つの書き手が違う内容を同時に送る。12 回、60 件 | 毎回ちょうど 1 件が 201。2 件が通った回はない |
| 直後の最新の commit（後の 7 回で照合） | 201 を受けた書き手の commit と毎回一致 |
| 断られた書き手（後の 7 回の 28 件） | `commit-in-progress` 24 件、`base-epoch-stale` 4 件 |
| 古い状態の端末から awai-fs の client で保存 | `base-epoch-stale` で止まり、何も送り直さない |
| 最新の commit の読み取り（9 回） | 0.6〜1.4 秒 |

ほかに 1 回、読み取りが 30 秒で終わらず、確認の script が止まった。書き手はどれも同じ 1 台の Mac から送った。
終わった後、0% の version を外し、確認用の鍵を捨てた。B2 には、この volume の小さい commit が 14 件残っている。

**止めたままにする。** まだどの app も commit を送らないので、点数では「app が同期するまで止める」137、
「試験用の volume を 1 つ開く」122、「すべて開く」66 だった（`decisions/awai-4133-switch-on.json`）。
最初の app が同期するときに、その volume だけを開く。
