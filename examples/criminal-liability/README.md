# 刑事責任の原則オントロジー（JUN-1550）

問い「刑法はなぜ結果だけで判断せず、故意・過失（内心）を考慮するようになったか」を整理したオントロジーを、canonical DAG-CBOR の ontology snapshot（CARv1）として Yataverse に置いたもの。

## 正本はこのリポジトリではない

* 正本: `cloud-itonami/app-itonami-global-legislation-datoms` の `ontology/criminal-liability.edn`（Itonami の法令カタログ）。
* `spec.json` は同リポジトリの生成物 `ontology/criminal-liability.yataverse-spec.json` を、マージコミット `f808d404ae34ece27bcd661bb13032380cd69b3a` から変更せずにコピーしたもの（sha256 `88033d42f872d1d0eb04a9ec0372c996677c8dfc3dcb4d01c163e34a7cf62079`。`publish.mts` が一致を確かめる）。内容を直すときは、Itonami 側を直して生成し直し、ここにコピーし直す。

## 中身

| object type | 件数 | 結合 |
|---|---|---|
| `cl_era` 時代 | 7 | — |
| `cl_doctrine` 概念・原則・理論 | 18 | `doctrine_era`、`doctrine_supersedes`（責任主義 → 結果責任 など） |
| `cl_rationale` 移行の理由 | 6 | `rationale_supports` |
| `cl_thinker` 思想家 | 6 | `thinker_era`、`thinker_doctrine` |
| `cl_provision` 条文 | 9 | `provision_embodies`、`provision_law` |
| `cl_law` 法令 | 3 | 刑法・旧刑法・日本国憲法。`text_cid` で Yataverse 上の e-Gov 本文を指す |

## 公開記録（2026-12-05）

* root: `bafyreig6s6w27jy3jln2cc4c22u7dapwbnvrbabkmewvlv76igg2tyks7m`（5 blocks、49 facts、509 quads、7 joins、CAR 183,079 bytes）
* `publish-receipt.json`: 署名付き storage receipt（storeClass 1、retentionUntil 0）。receipt 検証済み、全 block を読み戻して一致、`verifyRemote` も一致。
* 閲覧: <https://yataverse.com/ontology/viewer?cid=bafyreig6s6w27jy3jln2cc4c22u7dapwbnvrbabkmewvlv76igg2tyks7m>

## 再構築・検証

```sh
node examples/criminal-liability/publish.mts                 # build + verify + サンプル SQL（オフライン、決定的）
node examples/criminal-liability/publish.mts --car out.car   # CARv1 も書き出す
node examples/criminal-liability/publish.mts --publish       # Yataverse に import（承認を得てから）
```

`publish.mts` は `yataverse car-put` と同じクライアント経路（`src/client.mts` の `putCar`）を使う。学説の要約は一般的な整理で、法的助言ではない。
