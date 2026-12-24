# 政治データの置き場所と重複の扱い（AWAI-2843）

複数の収集プログラムが同じ政治データを集めても、正本は 1 つに決まる。この文書は、置き場所、形式、権限、重複したときの規則を決める。
**データはまだ 1 件も入れていない。** 収集は AWAI-2838 から AWAI-2840 で扱う。

正本の持ち方は [`sekai-ontology-sql.md`](sekai-ontology-sql.md) と同じにする。行と原文は Backblaze B2 に CID で置き、
Ontology SQL で読む。R2 と Durable Object は使わない（ADR 0031 D1、2026-12-22 の決定）。

## 置き場所

```
/politics/raw/{jurisdiction}/{source}/{date}/
/politics/normalized/{jurisdiction}/{source}/{date}/
```

- `jurisdiction`: ISO 3166-1 alpha-2 の小文字。州や県は ISO 3166-2（例 `jp`、`jp-13`）。国をまたぐものは `int`。
- `source`: 収集元の短い名前。小文字の英数字とハイフンだけ。
- `date`: 取得日。UTC の `YYYY-MM-DD`。

このパスは一覧の見出しで、同一性は持たない。中身を特定するのは CID だけである。

## 形式

| 層 | 中身 |
| --- | --- |
| raw | 取得した bytes をそのまま 1 block。付帯情報は別の DAG-CBOR block に置き、bytes の CID を指す |
| normalized | 1 行 1 record の NDJSON shard。各行は raw の付帯情報 block の CID を持つ |

raw の付帯情報は次の項目を必ず持つ。分からない値は空文字や 0 にせず `null` とし、理由を書く。

| 項目 | 意味 |
| --- | --- |
| `source_url` | 取得した URL |
| `publisher` | 公表した機関 |
| `retrieved_at` | 取得日。UTC の `YYYY-MM-DD` |
| `content_cid` | 取得した bytes の CID。本文を保存しない場合も計算して書く |
| `license` | `status`（`confirmed` か `unconfirmed`）、`id`、`evidence_url` |

どの収集プログラムがいつ入れたか（`collector_id`、`ingested_at`）は、付帯情報には入れない。
入れると、同じものを 2 つのプログラムが集めたときに CID が変わる。受付の記録として別に残す。

## 重複したときの規則

正準キーは `(source_url, publisher, retrieved_at, record_id)`。raw では `record_id` を空にする。

| 入ってきたもの | 結果 |
| --- | --- |
| 同じキー、同じ内容 | 同じ CID になる。何も増えない。受付の記録だけが 1 件増える |
| 同じキー、違う内容 | 別の版として両方残す。上書きしない |
| 違うキー、同じ内容 | bytes の block は共有する。付帯情報は別に持つ |

1. キーを作る前に `source_url` をそろえる。scheme と host は小文字、既定の port と `#` 以降は除く。
   query は並べ替えも削除もしない。別のページを指すことがあるためである。
2. 正規化した行は、キーを RFC 8785（JCS）の順に並べてから CID を計算する。
3. 版が複数あるときに読むのは、受付の記録が最も新しい版。同時刻なら CID の文字列順で後のものとする。
   どの版を選んでも、ほかの版は CID で読める。
4. 削除や訂正も新しい版として足す。元の版は、下の「消す場合」を除いて残す。

## 権限と公開

- 書けるのは、収集プログラムに渡した書き込み用の委任だけ。読む権限や再委任する権限は付けない。
- `license.status` が `confirmed` でない場合、残すのは付帯情報だけにする。本文は保存せず、`normalized` にも公開の Ontology SQL にも入れない。
  利用条件を確認できたら、あらためて取得する。
- `confirmed` には、利用条件のページを示す `evidence_url` が要る。無ければ `unconfirmed` として扱う。
- 公開する前提のデータなので、暗号化はしない。公にされていない個人の情報、連絡先、寄付者の住所は、公表資料に載っていても入れない。
- 政治家や政党の順位、点数、支持の推定は作らない。
- 消す場合: 権利者の求めや法令で必要になったときは、block を消し、キー、CID、消した日、理由を残す。

## `electoral` と `senkyo`

参照だけにする。両方の行をここへ写さず、必要なら相手の CID か URL を指す（AWAI-2840）。

## 入れる前にそろえるもの

- 収集プログラムの出力が上の必須項目を満たすことを確かめる試験
- 同じ入力を 2 回入れて CID と件数が変わらないことの確認
- `ontology/sekai/canonical.json` と同じ形の、版の一覧と戻し方
