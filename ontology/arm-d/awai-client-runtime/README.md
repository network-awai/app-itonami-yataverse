# Arm D 下書き: Awai client runtime

**台帳固定前の下書きです。** AWAI-4320 の条件 D（Arm D）に渡す宣言的入力の案です。
対象は `clientRuntimeProblems`（kotoba-lang/kotoba@3ce4e9f8）です。
AwaiSpec が規則台帳を固定して意味論を承認するまでは、評価にも採点にも使いません。

## 範囲と立場

- **一致したのは公開範囲だけです。** 公開 vector 13 件で 13/13 一致しました。
  全分岐での等価性は確かめておらず、保留です。
  写していない葉は `unrepresented` として表に出しています（diff.md §2）。
- **Foundry の実行証跡ではありません。** 評価 IR（`eval-ir.v1`）で出した結果は、Foundry ネイティブ条件を実行した証跡として扱いません。
  OSDK の書込み Action は一度も適用しません。
- **提出言語は Python 3 です（C／D 共通）。** このパッケージは D の宣言的入力と、その独立確認用のツールです。
  Node の検証器は提出実装に含めません。
  実行可能な評価器、固定 JS（参照実装）、隠し採点は、D の入力に含めません。
- **正本は固定 SHA の `lib/kotoba.wasmWebcomponent/docs/client-runtime.md` です。**
  相対参照もこのディレクトリを基準にしています。

## ファイル

| 区分 | ファイル | 内容 |
|---|---|---|
| D の入力 | `ontology.mts` | 型制約（Object 型）と述語（Action の action-level validation） |
| D の入力 | `osdk-ir.json` | `ontology.mts` を @osdk/maker でコンパイルした IR（機械可読） |
| D の入力 | `eval-ir.v1.mts` | 版付きの宣言的評価 IR。順序・短絡・反復・委譲・蓄積・selector・入口・判定を型付きで宣言する |
| D の入力 | `eval-ir.v1.json` | 上の IR の機械可読版 |
| D の入力 | `fixtures/public-vectors.json` | 公開 vector。全 arm に同じものを渡す。sha256 bb27bddc… |
| D の入力 | `fixtures/index.json` | 13 件を正（allow）と負（refuse）に分けた一覧 |
| レビュー用 | `rules.md` | 規則台帳案。規則・葉ごとに、正本の段落、期待診断、評価順、外側か委譲か、状態を書く |
| レビュー用 | `diff.md` | 表現不能な規則、unrepresented の葉、索引・正本・実装の差、入口と言語の保留事項 |
| レビュー用 | `fixtures/awaispec-r-index-v0.1.txt` | AwaiSpec の R01–R09 索引（最終版ではない） |
| 確認用 | `export.mts` | `osdk-ir.json` と `eval-ir.v1.json` を生成する。`--check` で生成物の鮮度を確認する |
| 確認用 | `verify.mts` | 独立確認。Arm D の IR を解釈した結果と参照実装を、公開 vector 13 件で比べる |
| 確認用 | `manifest.mts`, `MANIFEST.json` | 区分ごとに、各ファイルの sha256 と CIDv1（raw、sha2-256）を記録する |

## 実行（確認用）

```sh
git init .agent-output/839/kotoba
git -C .agent-output/839/kotoba fetch --depth 1 https://github.com/kotoba-lang/kotoba.git 3ce4e9f80c232ff0b6e97d4a60916eb8d8ef5d16
git -C .agent-output/839/kotoba checkout FETCH_HEAD
pnpm install --frozen-lockfile
pnpm run armd:client-runtime:export -- --check
pnpm run armd:client-runtime:verify   # -- --reference <dir> / -- --json <file>
pnpm run armd:client-runtime:manifest -- --check
```

`verify` の終了コードは 0、1、2 のどれかです。

- 1 になる条件：expected、Arm D、参照実装のどこかで判定か診断配列が食い違う。診断配列は、並び順と field、error、selector、details を比べる。unrepresented に到達した場合と、入力が書き換わった場合も 1
- 2 になる条件：前提の照合に失敗した。対象は vector、参照ソースの sha256、IR の鮮度、config の入口検査
