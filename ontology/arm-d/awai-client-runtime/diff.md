# 差分: 規則台帳案 ↔ AwaiSpec 契約 ↔ 正本 ↔ 実装

**台帳固定前の下書き。** 規則台帳が固定され、AwaiSpec が意味論を承認するまで、ここに挙げた差はすべてレビュー保留です。

- 参照は `lib/kotoba.wasmWebcomponent/docs/` からの相対パスで書いています（`client-runtime.md:N`、`js:N` = `../src/kotoba-client-runtime.js:N`）。
- 正本は固定 SHA の `client-runtime.md` です。正本と実装が食い違う箇所は §4 の差分表に保留として残し、D 専用の規則は足していません。

## 1. OSDK 条件では表せない規則と、評価 IR での表し方

述語（`ontology.mts`）に入れられない規則は、版付きの評価 IR（`eval-ir.v1`）で宣言しています。
評価 IR は型制約から独立しています。この IR で出した結果は、Foundry ネイティブ条件を実行した証跡にはなりません。

| # | 規則 | OSDK 条件で表せない理由 | eval-ir.v1 での宣言 |
|---|---|---|---|
| 1 | X01 順序 | action validation には、出力の順序という概念がない | `steps` の配列順。番号文字列をソートして並べることはしない |
| 2 | X02 短絡 | 「この失敗のあとは評価しない」を条件として書けない | `onFalse.shortCircuit`：`none`／`current-element`／`whole-evaluation` |
| 3 | R03.each-worker、R06.each-operation | 1 つの action は 1 つの subject しか評価できない | `kind: each`（`order: input-order`） |
| 4 | R08.disclosure | 別の subject で集めた結果を、1 件の診断の配列にまとめられない | `kind: delegate`（`into: details`、`order: delegated-detail-order`、`emitWhen: non-empty`） |
| 5 | R03.duplicate-worker-id、R08.duplicate-operation | 要素をまたいで状態を持てない | `check.accumulator`（`update: after-check`）。集合の有効範囲は 1 回の評価 |
| 6 | selector | 文字列の連結や JSON 化を表す値型がない | `selector: {encoding: json-array, fields}` |
| 7 | X04 副作用なし | 条件ではなく、評価器の性質だから | `sideEffects: {observedBy: external-evaluator, osdkWriteActions: never-applied}` |
| 8 | R08.disclosure.foreign-info-url、R07.endpoint.origin.idna | URL の正規化（href 比較、IDNA）は regex では書けない | `unrepresented` |

## 2. 未写像の葉（unrepresented。隠さずに表に出す）

ここに挙げた葉は、条件をまだ写していません。入力がこの葉に到達すると、Arm D は判定を `unrepresented` にします。allow にも refuse にもしません。
葉の契約段落、期待診断、評価順は `rules.md` に書いてあります。公開 vector 13 件は、どの葉にも到達しません。

| 葉 | IR 上の到達点 | 期待診断（要約） | 外/委 |
|---|---|---|---|
| R04.host-local.* | descriptor#9 | `{field:'host-local', error}` × n。18 種のコード、js:909-955 | 委 |
| R07.endpoint.path-params | operation#2 | generic 判定の免除、形が不正なら invalid-operation | 外 |
| R07.endpoint.routes | operation#3 | generic 判定、形が不正なら invalid-operation | 外 |
| R06.transport.ssh | operation#5 | ssh 検査の最初のコード、selector は条件付き | 委 |
| R06.transport.https-update | operation#6 | 更新検査の最初のコード | 委 |
| R06.transport.native-process | operation#7 | agent 検査の最初のコード | 委 |
| R07.scope-lan | operation#9 | lan で内部宛先を許可する | 外 |
| R08.lan-addresses | operation#9 | lan-scope-requires-internal-addresses | 外 |
| R09.artifact | operation#16 | invalid-operation、artifact-requires-read-only-fixed-query、browser-operation-has-http-options | 外 |
| R09.redirect | operation#17 | invalid-operation、redirect-origin-is-app-origin（redirect ごと）、redirects-require-read-only-fixed-query、browser-operation-has-http-options | 外 |
| R07.endpoint.libp2p | operation#18 | invalid-operation（内側の検査コードは出ない） | 外 |
| R07.endpoint.nearby | operation#19 | invalid-operation（内側の検査コードは出ない） | 外 |
| R07.endpoint.origin.idna | operation#20 | invalid-operation | 外 |
| R09.body | operation#27 | body 検査の最初のコード、host-local-body-requires-storage | 委 |
| R08.disclosure.foreign-info-url | disclosure#17 | detail `invalid-foreign-info-url` | 委 |
| R09.update-set | （shadowed） | update-operations-disagree。R06.transport.https-update で先に止まるため、到達しない | 外 |

**到達判定は保守的です。** transport が ssh・https・native-process・libp2p・nearby 以外の値なら写像済みの経路で評価が進み、外側の `invalid-operation` になります。実装も同じ結果になります。
一方、ssh・https・native-process の検査を通る操作も、Arm D はこの到達点で止めて `unrepresented` にします。

## 3. AwaiSpec 索引 v0.1（R01–R09）と実装の差・曖昧な点

| ID | 差 |
|---|---|
| I-01 R03 | 重複する id を判定するとき、比較するのは有効な worker の id 同士だけ。invalid-worker になった要素の id は集合に入らない（js:752-759） |
| I-02 R04 | host-local のキーが不正なときは `invalid-host-local-keys` だけを返して止まる（js:909） |
| I-03 R06 | 専用 transport の診断に selector が付くのは、service が NAME のときだけ（js:791, 795, 799）。transport の検査を通った操作は、そのまま後続の検査に進む |
| I-04 R07 | 予約アドレスは、外側の invalid-operation になる（形の検査が lan=true で行われるため。js:818） |
| I-05 R08 | `duplicate-operation` には selector が付かない（js:845） |
| I-06 R08 | `redirect-origin-is-app-origin` は、該当する redirect ごとに 1 件ずつ出る（js:855-859） |
| I-07 R08 | 重複判定の集合に入るのは、要素短絡せずにここまで来た operation の selector だけ（js:845-846） |
| I-08 R09 | 実装には `bytes-limit-over-global-cap`（js:971）があるが、索引にはない。body の診断は最初の 1 件だけが出る |
| I-09 R08 | disclosure が pending で note が不正なら、`invalid-note` が 2 回出る（js:182-183） |
| I-10 R07／R09 | 外側の invalid-operation と委譲診断の区別（rules.md の注記）を、索引は明示していない |
| I-11 全体 | 索引の末尾に「補助規則の平文化は残件」とある。この下書きの補助定義は、実装から起こした案にすぎない |

## 4. 正本（client-runtime.md）と実装の差（保留。D 専用の規則にはしない）

| ID | 内容 |
|---|---|
| D-01 | 依頼文の `docs/client-runtime.md` は、リポジトリ直下には存在しない。正本は `lib/kotoba.wasmWebcomponent/docs/client-runtime.md`。AwaiSpec の判断 3 でこちらに確定し、相対参照もこのディレクトリを基準にした |
| D-09 | note の制約が食い違う。正本（client-runtime.md:68）は「制御文字なし」だけ。実装（js:155-160）は、加えて次のものも拒否する：bidi 制御、ゼロ幅文字、U+2028–202E、U+2066–2069、BOM、孤立サロゲート、前後の空白 |
| D-10 | 正本に段落がなく、実装にだけある規則：入力の形（R01）、schema の値、entry の文法、workers（R03）、push provider の endpoint、countryStatus の pending、selector の JSON 形、disclosure の閉じたキー集合、duplicate-operation。これらは索引 R01–R09 に従って台帳に入れているが、段落の根拠は保留 |
| D-11 | 正本（client-runtime.md:103）は generic を「名前によらず」拒否するとしている。実装は、それとは別に名前で判定する `net/http-post` の検査も残している（js:879-882） |
| D-12 | 正本（client-runtime.md:42-46）の「ユーザーデータを扱うアプリは restricted-wasm-v1」は、validator では検査しない。そのため台帳にも入れていない |
| D-13 | 正本（client-runtime.md:188-191）には share（user-selected-app）だけが書かれている。push provider（js:6-8, 424-425）は実装にしかない |
| D-14 | https-update（app-update）、native-process（agent）、nearby には、正本に段落がない。補助資料（client-runtime-desktop-host-consent.md など）にだけ書かれている。葉は unrepresented のまま |

## 5. 入口（bytes と config）の保留

| ID | 内容 |
|---|---|
| E-01 | config の扱い（AwaiSpec 追補案）：requested と origins の両キーを必須にし、origins は配列に限る。文字列などの不正な config を黙って空配列に読み替えず、共通入口で拒否する。eval-ir.v1 の `input.config` に宣言し、確認用の verify もこれに従う。実装は、origins に単一の文字列を受け取り、requested が配列でなければ空集合として扱う（js:728, 782）。この差は共通入口で吸収する |
| E-02 | bytes／config を拒否するときの診断は、全 arm 共通仕様の確定待ち。D 側では規則を足さず、`diagnostic: null` のままにしている |
| E-03 | 数値の扱い：JS の double と safe integer の境界を再現する。`9007199254740993` は JSON.parse で丸められてから拒否され、`1.0` は整数として受理される。Python 3 で提出するときは、`int` と `float` の扱いを共通入口で合わせる必要がある |

## 6. 言語と提出物

| ID | 内容 |
|---|---|
| L-01 | C／D の提出言語は Python 3 にする（AwaiSpec の判断 4）。このパッケージの中で D の入力になるのは宣言的な部分だけで、MANIFEST.json の `dInputs` に列挙した。実行可能な評価器、固定 JS（参照実装）、隠し採点は D の入力に含めない |
| L-02 | Node の `verify.mts`、`export.mts`、`manifest.mts` は独立確認用（`confirmationOnly`）。提出実装ではない |
| L-03 | regex は ECMAScript の方言を前提にしている（後読み、`[^]`、`\s` の範囲、フラグなしの UTF-16 コード単位）。Python 3 の `re` や Foundry とは方言が違うため、等価性は未確認 |
| L-04 | 比較演算子 `INTERSECTS` で、スカラーとリストを比べたときに「所属」とみなすのは評価 IR 側の取り決め |

## 7. 確かめた範囲

- 公開 vector 13 件で、Arm D は expected と 13/13 一致し、参照実装（固定 SHA）とも 13/13 一致した。unrepresented は 0 件、入力の変化も 0 件。
- **これは公開範囲での一致にすぎない。全分岐での等価性は保留。**
- 公開 vector で一度も失敗しない規則の正しさは確かめていない。例：target、profile、entry、workers、generic、scope、名前とカテゴリ、endpoint の否定側、internal-address、disclosure の細目の大半、net/http-post。
- 隠し入力や派生 oracle は作っていない。
