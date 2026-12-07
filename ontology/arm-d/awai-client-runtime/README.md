# Arm D 下書き: Awai client runtime

**台帳固定前の下書き。** AWAI-4320 の条件 D（Arm D）で使う等価パッケージの案です。
対象は `clientRuntimeProblems`（kotoba-lang/kotoba@3ce4e9f8）です。
AwaiSpec が規則台帳を固定し、意味論を承認するまでは、評価にも採点にも使いません。

| ファイル | 内容 |
|---|---|
| `rules.md` | 規則台帳案（R01–R09 と横断規則 X01–X05、期待診断、ソース行、写像先） |
| `ontology.mts` | @osdk/maker の Object 型と Action。規則 1 件を action-level validation 1 件に写す |
| `diff.md` | 表現不能、未写像（GAP）、索引・契約・ソースとの差 |
| `fixtures/public-vectors.json` | AWAI-4320 コメント c1c9afbf の公開 vector（バイト単位で同一、sha256 bb27bddc…） |
| `fixtures/index.json` | 13 件を正（allow）と負（refuse）に分けた一覧 |
| `fixtures/awaispec-r-index-v0.1.txt` | AwaiSpec の R01–R09 レビュー索引（コメント 0352761f、sha256 eb1ab24a…） |
| `verify.mts` | 検証コマンド |
| `manifest.mts`, `MANIFEST.json` | 各ファイルの sha256 と CID（CIDv1、raw、sha2-256） |

## 実行

参照実装は固定 SHA の浅い clone を使います。既定の置き場所は、ワークツリー内の `.agent-output/839/kotoba` です。

```sh
git init .agent-output/839/kotoba
git -C .agent-output/839/kotoba fetch --depth 1 https://github.com/kotoba-lang/kotoba.git 3ce4e9f80c232ff0b6e97d4a60916eb8d8ef5d16
git -C .agent-output/839/kotoba checkout FETCH_HEAD
pnpm install --frozen-lockfile
pnpm run armd:client-runtime:verify                # 別の clone を使うなら: -- --reference <dir>、結果を残すなら: -- --json <file>
pnpm run armd:client-runtime:manifest -- --check   # MANIFEST.json と実ファイルの照合
```

`verify` が確かめることは次の 4 つです。どれか 1 件でも不一致なら終了コード 1 で終わります。
前提の照合（vector、参照ソースの sha256）に失敗した場合は 2 です。

1. 13 件それぞれで、allow／refuse の判定と診断配列が expected と一致する。診断配列は順序と
   field／error／selector／details を比べる
2. 同じ比較を、参照実装と expected の間で行う
3. Arm D と参照実装の出力が一致する
4. 評価の前後で入力が変わらない
