# Arm D: Awai client runtime（規則台帳 v1、final）

AWAI-4320 の条件 D（Arm D）に渡す宣言的入力です。対象は `clientRuntimeProblems`（kotoba-lang/kotoba@3ce4e9f8）です。
AwaiSpec が規則台帳を v1 で固定しました（msg_e3b24532fd62）。意味論の承認は head d9b2610c の宣言契約（D 入力）と観測範囲に限られます。
D 入力は承認された head d9b2610c とバイト単位で同一です（`manifest.mts --check` が sha256 で照合します）。D 入力の中の `status` 文字列は承認時のまま残しています。

## 範囲と立場

- **すべての葉を写しました。** 評価 IR に `unrepresented` の手順はありません（手順 196、述語 192）。
  公開 vector 13 件で 13/13 一致し、レビュー専用の合成入力 289 件でも、固定 JS と 289/289 一致しました（diff.md §7）。
  全入力での等価性は主張しません。
- **共通入口と例外は AwaiSpec が採用しました（msg_7f4b55e4ce29）。** 入口は決まった順に検査して最初の 1 件だけを reject-input で返し、検証器を起動しません。
  評価中の例外は fail-closed の exception で、既知の 3 経路以外は実装不一致として別に記録します（diff.md §5）。
- **契約の一覧は手で書き写していません。** プログラム名、拡張子、呼び出し名、action とキー集合などの一覧は、
  `derive-lists.mts` が固定 SHA の JS（sha256 を照合）から定数名で読み出し、`derived/lists.json` に書き出します。
  規則の本文は「js:<行> の定数 <名前> と同一（生成物 derived/lists.json、sha256 …）」とだけ書きます（`ledger.md` §3.1）。
- **Foundry の実行証跡ではありません。** 評価 IR（`eval-ir.v1`）で出した結果は、Foundry ネイティブ条件を実行した証跡として扱いません。
  OSDK の書込み Action は一度も適用しません。
- **提出言語は Python 3 です（C／D 共通）。** このパッケージは D の宣言的入力と、その独立確認用のツールです。
  Node のツールは提出実装に含めません。
  実行可能な評価器、固定 JS（参照実装）、隠し採点、合成入力は、D の入力に含めません。
- **正本は固定 SHA の `lib/kotoba.wasmWebcomponent/docs/client-runtime.md` です。**
  相対参照もこのディレクトリを基準にしています。

## ファイル

| 区分 | ファイル | 内容 |
|---|---|---|
| D の入力 | `ontology.mts` | 型制約（Object 型）と述語（Action の action-level validation） |
| D の入力 | `derived/lists.json` | 固定 SHA の JS から生成した契約の一覧（定数 23 個）。`ontology.mts` が読む |
| D の入力 | `osdk-ir.json` | `ontology.mts` を @osdk/maker でコンパイルした IR（機械可読） |
| D の入力 | `eval-ir.v1.mts` | 版付きの宣言的評価 IR。射影・順序・短絡・反復・委譲・入れ子の評価・蓄積・selector・例外・入口・判定を型付きで宣言する |
| D の入力 | `eval-ir.v1.json` | 上の IR の機械可読版 |
| D の入力 | `fixtures/public-vectors.json` | 公開 vector。全 arm に同じものを渡す。sha256 bb27bddc… |
| D の入力 | `fixtures/index.json` | 13 件を正（allow）と負（refuse）に分けた一覧 |
| 固定仕様 | `rules.md` | 規則台帳 v1（final）。subject ごとの写像、前版の未写像葉の行き先、R09.update-set、到達しない手順、補助定義 |
| 固定仕様 | `ledger.md` | 規則台帳 v1 の生成物。全葉の一覧と、規則 ⇔ D 入力の双方向表 |
| 固定仕様 | `addendum.v1.md` | 全 arm 共通追補 v1（裁定済み）。各項目を固定 JS 互換規則（採点に使う）と製品裁定（D 入力・採点の対象外）に分ける |
| レビュー用 | `diff.md` | 表現の分担、索引・実装の差、追補 v1 の要約（§4）、採用済みの共通契約（§5）、言語の保留事項、素朴な Python 3 との差（§8） |
| レビュー用 | `fixtures/awaispec-r-index-v0.1.txt` | AwaiSpec の R01–R09 索引（最終版ではない） |
| レビュー専用の比較 | `review/synthetic-cases.json` | 合成入力 289 件。D の入力でも隠しテストでもない。期待値はなく、Arm D と固定 JS の比較にだけ使う |
| 独立評価 | `review/entry-cases.json` | 共通入口のベクトル 44 件。複数の違反が同時にある入力、エスケープ違いの重複キーなど。期待値は採用済みの順序と固定 JS から生成 |
| 独立評価 | `review/boundary-cases.json` | 素朴な Python 3 で差が出る境界。演算 69 件（固定 JS の結果つき）と、記述子 26 件（固定 JS の判定が期待値） |
| 独立評価 | `review/python-naive.json` | 演算 69 件を素朴な Python 3 で計算した結果と、固定 JS との差の一覧 |
| 確認用 | `derive-lists.mts` | `derived/lists.json` を生成する。`--check` で固定 SHA のソースと一致するか確かめる |
| 確認用 | `export.mts` | `osdk-ir.json` と `eval-ir.v1.json` を生成する。`--check` で生成物の鮮度を確認する |
| 確認用 | `verify.mts` | 独立確認。Arm D の IR を解釈した結果と参照実装を比べる。束縛と引数の型、subject と述語の参照も確かめる |
| 確認用 | `review/synthetic.mts` | 合成入力を作る（候補の生成と選択） |
| 確認用 | `review/ledger.mts` | `ledger.md` を生成する。`--check` で鮮度と対応の欠けを確かめる |
| 確認用 | `review/entry.mts`, `review/boundary.mts` | 独立評価のベクトルを生成する。`--check` で鮮度を確かめる |
| 確認用 | `review/python_naive.py` | 素朴な Python 3 の計算。`python3 -I` で実行する（標準ライブラリだけ） |
| 確認用 | `manifest.mts`, `MANIFEST.json` | 区分ごとに、各ファイルの sha256 と CIDv1（raw、sha2-256）を記録する |

## 実行（確認用）

```sh
git init .agent-output/839/kotoba
git -C .agent-output/839/kotoba fetch --depth 1 https://github.com/kotoba-lang/kotoba.git 3ce4e9f80c232ff0b6e97d4a60916eb8d8ef5d16
git -C .agent-output/839/kotoba checkout FETCH_HEAD
pnpm install --frozen-lockfile
pnpm run armd:client-runtime:derive -- --check
pnpm run armd:client-runtime:export -- --check
pnpm run armd:client-runtime:verify      # 公開 vector 13 件。-- --reference <dir> / -- --json <file>
pnpm run armd:client-runtime:synthetic   # 合成入力 289 件（Arm D と固定 JS の比較だけ）
node ontology/arm-d/awai-client-runtime/review/ledger.mts --check
pnpm run armd:client-runtime:entry       # 共通入口 44 件（--check で鮮度を確認してから verify）
pnpm run armd:client-runtime:boundary    # Python 3 境界の記述子 26 件
python3 -I ontology/arm-d/awai-client-runtime/review/python_naive.py \
  ontology/arm-d/awai-client-runtime/review/boundary-cases.json ontology/arm-d/awai-client-runtime/review/python-naive.json
pnpm run armd:client-runtime:manifest -- --check
```

`verify` の終了コードは 0、1、2 のどれかです。

- 1 になる条件：expected、Arm D、参照実装のどこかで判定か診断配列が食い違う（合成入力では Arm D と参照実装だけ）。診断配列は、並び順と field、error、selector、details を比べる。例外は種類と js 行を比べる。入力が書き換わった場合と、参照実装の例外が既知の 3 経路以外で起きた場合（IMPLEMENTATION MISMATCH）も 1
- 2 になる条件：前提の照合に失敗した。対象は vector、参照ソースの sha256、IR の鮮度、束縛と引数の型、述語と subject の参照、config の入口検査

## Researcher による独立確認の手順

リポジトリの root で実行します。Node のツールを使わなくても確かめられるように、1〜2 は `shasum` と `python3 -I`（標準ライブラリだけ）で書いています。

### 1. D 入力の同一性（digest の照合）

```sh
cd ontology/arm-d/awai-client-runtime
# MANIFEST.json の dInputs と実ファイルの sha256 を照合する（全行 OK になること）
python3 -I -c 'import json; [print(e["sha256"] + "  " + e["path"]) for e in json.load(open("MANIFEST.json"))["dInputs"]]' | shasum -a 256 -c
# 承認された head d9b2610c の D 入力と同じバイト列であること（出力が空なら同一）
for f in $(python3 -I -c 'import json; print(" ".join(e["path"] for e in json.load(open("MANIFEST.json"))["dInputs"]))'); do
  git show d9b2610c0d553a12b82743f6c7e7410a141f8074:ontology/arm-d/awai-client-runtime/$f | cmp -s - $f || echo "DIFFERS $f"; done
# CIDv1（raw、sha2-256、base32）を sha256 から計算し直して照合する（False が出ないこと）
python3 -I -c 'import json,base64,hashlib
m=json.load(open("MANIFEST.json"))
for g in ("dInputs","fixedSpecification"):
  for e in m[g]:
    d=hashlib.sha256(open(e["path"],"rb").read()).digest()
    print(g, e["path"], "b"+base64.b32encode(bytes([1,0x55,0x12,0x20])+d).decode().lower().rstrip("=")==e["cid"])'
```

追補 v1（`addendum.v1.md`）と最終台帳（`rules.md`、`ledger.md`）の完全な sha256 と CID は、MANIFEST.json の `fixedSpecification` にあります。共通契約（入口と例外）の digest は `commonContract.sha256` で、`eval-ir.v1.json` の `input` と `exception` を、キーを並べ替えて空白なしで JSON にしたものの sha256 です。

### 2. レビュー専用資料の隔離

- D 入力は MANIFEST.json の `dInputs` の 7 ファイルだけです。`review/` 配下、`reviewOnlyComparison`（合成入力）、`independentEvaluation`（入口・境界のベクトルと素朴な Python 3 の結果）、`fixedSpecification` の追補と台帳は D 入力ではありません。
- D 入力が読むのは、`ontology.mts` の `import` にある `derived/lists.json` だけです（`grep -n '^import' ontology.mts`）。
- D 入力の中に、レビュー専用資料への参照や製品裁定がないこと（出力が空なら問題なし）:

```sh
python3 -I -c 'import json; print("\n".join(e["path"] for e in json.load(open("MANIFEST.json"))["dInputs"]))' \
  | xargs grep -n -e 'review/' -e 'addendum' -e 'ledger.md' -e '製品裁定' -e '製品要件' -e 'msg_e3b24532fd62'
```

- `node manifest.mts --check` は、上の 2 つに加えて、追補の各項目の製品裁定の文（8 項目）が D 入力に現れないこと、区分が互いに重ならないことも検査します。結果は MANIFEST.json の `separation` に記録しています。

### 3. 共通評価器の診断と採点境界

| 段 | 判定 | 診断 | 採点で比べるもの |
|---|---|---|---|
| 共通入口（diff.md §5.1） | `reject-input` | 最初に失敗した 1 件 `{field, error}`。検証器は起動しない | 判定と、その 1 件 |
| 検証器（diff.md §5.2） | `allow`／`refuse` | 検証器の診断配列 | 判定と、診断配列の並び順と field、error、selector、details |
| 評価中の例外（diff.md §5.3） | `exception` | `{field: 'client-runtime', error: 'contract-exception'}` 1 件。途中の診断は返さない | 例外の種類と固定 JS の場所（js:937、js:1934、js:275）だけ。Python の行番号と例外の文字列は比べない |
| 既知の 3 経路以外の例外 | 拒否（fail-closed） | 同上 | 一致とは数えない。実装不一致として別に記録する |

- 採点に使う規則は、規則台帳 v1（`rules.md`、`ledger.md`）、追補 v1 の「固定 JS 互換規則」欄、共通契約（diff.md §5）です。
- 追補の「製品裁定」欄、`review/` 配下の資料、独立評価の結果（入口 44 件・境界 26 件の Node 比較と、素朴な Python 3 の差）は採点に使いません。独立評価の材料です。
- 公開 vector 13 件の期待値は `fixtures/public-vectors.json`。比較の実装例は `verify.mts`（確認用。提出実装ではない）です。
