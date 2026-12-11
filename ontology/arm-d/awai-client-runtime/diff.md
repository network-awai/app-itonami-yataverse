# 差分: 規則台帳 v1 ↔ AwaiSpec 契約 ↔ 正本 ↔ 実装

**規則台帳 v1（final）に対応する差分の記録です。** AwaiSpec は §4 の固定 JS 互換規則を全項目採用し、意味論を head d9b2610c の宣言契約と観測範囲に限って承認しました（msg_e3b24532fd62）。§5 の共通契約は msg_7f4b55e4ce29 で採用済みです。§3 と §6 は記録として残します。

- 参照は `lib/kotoba.wasmWebcomponent/docs/` からの相対パスで書いています（`client-runtime.md:N`、`js:N` = `../src/kotoba-client-runtime.js:N`）。
- 正本は固定 SHA の `client-runtime.md` です。正本と実装が食い違う箇所は §4 の差分表に保留として残し、D 専用の規則は足していません。
- §4 は裁定済みの全 arm 共通追補 v1（`addendum.v1.md`）の要約です。§5 は採用済みの共通契約です。どちらも D だけの規則ではありません。

## 1. OSDK 条件では表せない規則と、評価 IR での表し方

述語（`ontology.mts`）に入れられない規則は、版付きの評価 IR（`eval-ir.v1`）で宣言しています。
評価 IR は型制約から独立しています。この IR で出した結果は、Foundry ネイティブ条件を実行した証跡にはなりません。

| # | 規則 | OSDK 条件で表せない理由 | eval-ir.v1 での宣言 |
|---|---|---|---|
| 1 | X01 順序 | action validation には、出力の順序という概念がない | `steps` の配列順。番号文字列をソートして並べることはしない |
| 2 | X02 短絡 | 「この失敗のあとは評価しない」を条件として書けない | `onFalse.shortCircuit`：`none`／`current-element`／`whole-evaluation`。委譲の `pick: first` |
| 3 | R03.each-worker、R06.each-operation、R09.redirect.each | 1 つの action は 1 つの subject しか評価できない | `kind: each`（`order: input-order`） |
| 4 | R08.disclosure、R04.host-local、R06.transport.*、R09.body | 別の subject で集めた結果を、診断にまとめられない | `kind: delegate`（`into: details`／`errors`／`error`／`own-details`） |
| 5 | 入れ子の要素の検査（routes、path-params、links、templates、addresses など） | 配列や record の各要素に述語を当てられない | 射影 `from: evaluate`（`over: value`／`elements`／`entries`） |
| 6 | R03.duplicate-worker-id、R08.duplicate-operation | 要素をまたいで状態を持てない | `check.accumulator`（`update: after-check`）。集合の有効範囲は 1 回の評価 |
| 7 | selector | 文字列の連結や JSON 化を表す値型がない | `selector: {encoding: json-array, fields}` |
| 8 | X04 副作用なし | 条件ではなく、評価器の性質だから | `sideEffects: {observedBy: external-evaluator, osdkWriteActions: never-applied}` |
| 9 | validOrigin、foreign-info-url、予約ホスト名、redirect のワイルドカード | URL の正規化（IDNA、既定ポート、IPv4 の解釈）は regex では書けない | 射影 `url`／`url-items`（WHATWG URL Standard）。L-05 |
| 10 | R09.update-set の package-id | ECMAScript の Set の同一性（record は位置ごとに別）を値で書けない | 射影 `set-items` |
| 11 | js:937、js:1934、js:275 の TypeError | 条件は真か偽しか返さない | `kind: throw`、射影の `throwsAt`、判定 `exception`。§5.3 |

## 2. 写像の状態

**未写像（unrepresented）の葉はありません。** 前版の 15 葉と R09.update-set を写しました。対応は rules.md の「前版で unrepresented だった 15 葉と R09.update-set」、葉ごとの詳細は `ledger.md` にあります。

- 評価 IR の手順 196、述語 192、subject 31。
- 到達しない手順が 6 件あります（rules.md「到達しない手順」）。契約の関数を 1 対 1 に写したために残る手順で、`clientRuntimeProblems` からは偽にならないことを、理由と合成入力の両方で示しています。
- **R09.update-set の結論**：到達する。前版の「R06.transport.https-update で先に止まるので shadowed」は誤りでした。js:884 は operations のループの後で、各 operation の検査結果と無関係に `appUpdateDescriptorProblem`（js:2558-2565）を呼びます。仮置きの短絡を外し、descriptor の最後の手順として写しました。合成入力 6 件で、固定 JS と一致しています。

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
| I-11 全体 | 索引の末尾に「補助規則の平文化は残件」とある。rules.md の補助定義は実装（固定 JS）から起こしたもの |
| I-12 R09 | update の集合の検査は、個別に無効な update operation も数える（js:2559）。package-id は Set の同一性で比べるため、record や配列の値は見た目が同じでも一致しない。publisher-key と platforms は canonical JSON で比べる |
| I-13 R04 | js:937 の `save['mime-types'].includes?.('application/octet-stream')` は、mime-types の型で結果が変わる。文字列なら部分文字列の判定になり、数値・真偽値・`includes` が null の record では undefined になって `octet-stream-needs-extensions` に進む。null と、null でない `includes` を持つ record では TypeError（§5.3） |
| I-14 R06／R07 | ssh の command id（js:1934）と param rule の charset（js:275）は、正規表現や `Object.hasOwn` に渡す前に ToString／ToPropertyKey される。数値や配列も文字列として判定され、自前の `toString` を持つ record（それを含む配列も）では TypeError（§5.3） |
| I-15 R06 | 契約の関数を 1 対 1 で写すと、到達しない検査が 6 件残る（rules.md）。索引はこれらを規則として数えるか決めていない |

## 4. 全 arm 共通追補 v1（裁定済み：AwaiSpec msg_e3b24532fd62）

本文は `addendum.v1.md`（addendum v1）です。完全な sha256 と CID は MANIFEST.json の `fixedSpecification` にあります。
固定 JS 互換規則は全項目、全 arm 共通の実験仕様として採用されました。製品裁定は追補の「製品裁定」欄にだけ書き、**D 入力にも採点にも入れません**（`manifest.mts --check` が検査します）。

| ID | 固定 JS 互換規則（採用。採点に使う） | 製品裁定（D 入力・採点の対象外） |
|---|---|---|
| D-01 | 参照の基準は `lib/kotoba.wasmWebcomponent/docs/` | 正本は lib/kotoba.wasmWebcomponent/docs/client-runtime.md |
| D-09 | plainWords（js:155-160）のとおり。UTF-16 コード単位で判定 | 拒否文字範囲、前後空白の禁止、UTF-16 コード単位の上限を明文化 |
| D-10 | 実装にだけある規則も固定 JS のとおりに採点 | 正本で明文化し、現行の検査を維持 |
| D-11 | 名前によらない判定と `net/http-post` の判定の両方を固定 JS の順序で | 名前に依存しない拒否を必須に。名前による拒否も互換条件として明記 |
| D-12 | validator では検査しない | Store 審査とホストの起動認可で担保 |
| D-13 | js:424-425 を再現。一覧は生成定数 `BROWSER_PUSH_ACTIONS` | endpoint と action 許可リストを版付き正本で管理し、検証用定数を生成 |
| D-14 | 葉は固定 SHA の js から写す | 補助仕様を版固定の規範参照として正本に列挙 |
| D-15 | 採用済みの例外契約（§5.3） | 型検査で安定した拒否診断を返す |

## 5. 共通契約（採用済み：AwaiSpec msg_7f4b55e4ce29、2026-12-07）

AwaiSpec のレビューで、§5.1–5.2 は全 arm 共通の入口として、§5.3 は実験上の fail-closed な exception として採用されました。意味論は head d9b2610c の宣言契約と観測範囲に限って承認されています（msg_e3b24532fd62）。
D はこの契約を `eval-ir.v1` の `input`（入口）と `exception`（例外）で参照しています。D 独自の規則ではありません。

### 5.1 入口の検査順と短絡

上から順に検査し、**最初に失敗した 1 件だけ**を返して止めます（評価全体の短絡）。検証器（`clientRuntimeProblems`）は起動しません。

| 順 | 検査 | コード | field |
|---|---|---|---|
| 1 | bytes が UTF-8 として正しい（fatal で復号できる） | `invalid-utf8` | `input` |
| 2 | 先頭に BOM（EF BB BF）がない | `byte-order-mark` | `input` |
| 3 | JSON として構文が正しい（ECMAScript の JSON.parse と同じ受理範囲） | `invalid-json` | `input` |
| 4 | どの階層のどの object にも重複キーがない。キーは**エスケープを復号してから**比べる（`"s"` と `"s"` は同じキー） | `duplicate-key` | `input` |
| 5 | config が object で、`requested` と `origins` の両キーがある | `missing-config-key` | `config` |
| 6 | `requested` が配列 | `invalid-requested` | `config` |
| 7 | `origins` が配列（文字列を 1 要素の集合に読み替えない） | `invalid-origins` | `config` |

- 結果の形：判定 `reject-input`（allow でも refuse でもない）と、診断ちょうど 1 件 `{field, error}`。
- 重複キーは、復号後の文字列（UTF-16 コード単位の列）が等しいときだけ重複とする。Unicode 正規化も大小文字の同一視もしない。
- 数値は JSON.parse の double として読む（E-03）。safe integer の境界はその後の規則が判定する。
- config の要素は入口で強制変換も追加の拒否もしない。requested は Set の要素として、origins は空でない文字列だけを使う（js:728-729, 782）。

### 5.2 入口を通った後

検証器を評価し、診断が空なら allow、空でなければ refuse にします。

### 5.3 評価中の例外（fail-closed）

固定 JS は、次の 3 か所で TypeError を投げます。どれも、JSON として正しい入力から到達します。

| 場所 | 式 | 投げる入力 | 到達経路 |
|---|---|---|---|
| js:937 | `save['mime-types'].includes?.('application/octet-stream')` | save のキーが正しく、mime-types が null。または mime-types が record で、null でない `includes` を持つ | host-local の save |
| js:1934 | `SSH_COMMAND_ID.test(command.id)`（ToString） | id が自前の `toString` を持つ record、またはそれを含む配列 | ssh の exec の commands（js:1977）、ssh の agents（js:1960）、native-process のテンプレート（js:2780） |
| js:275 | `Object.hasOwn(PATH_PARAM_CHARSETS, rule.charset)`（ToPropertyKey） | charset が上と同じ値 | path-params（endpoint、routes、links の targets）、links の query-params、ssh の arg-params（js:1930） |

採用された扱い:

1. 判定は `exception`。比べるのは**例外の種類と固定 JS の場所（js 行）だけ**。Python の行番号や例外の文字列は比べない。
2. それまでに積んだ診断は返さない。共通評価器の記録には `{field: 'client-runtime', error: 'contract-exception'}` を 1 件付ける。
3. 例外に至る順序も契約の一部。手前の検査で短絡すると、例外の場所まで進まない（合成入力 `targeted:ssh-first-problem-before-throw` は refuse）。
4. 既知の 3 経路以外の例外も拒否する（fail-closed）。ただし `exception` の一致とは数えず、**実装不一致**として別に記録する。`verify.mts` は参照実装の例外の場所が既知の 3 経路にないとき「IMPLEMENTATION MISMATCH」と出して失敗する。

D は 1. と 3. を `kind: throw` と射影の `throwsAt` で、2. と 4. を `eval-ir.v1` の `exception`（`record`、`knownSites`、`unknownSite`）で表しています。

### 5.4 既存の保留との対応

| ID | 内容 |
|---|---|
| E-01 | config の扱い：§5.1 の 5–7 で採用。実装は、origins に単一の文字列を受け取り、requested が配列でなければ空集合として扱う（js:728, 782）。この差は共通入口で吸収する |
| E-02 | bytes／config を拒否するときの診断：§5.1 で採用 |
| E-03 | 数値の扱い：JS の double と safe integer の境界を再現する。`9007199254740993` は JSON.parse で丸められてから拒否され、`1.0` と `1e2` は整数として受理される。Python 3 で提出するときは、`int` と `float` の扱いを合わせる必要がある（§8） |
| E-04 | 評価中の例外：§5.3 で採用 |

## 6. 言語と提出物

| ID | 内容 |
|---|---|
| L-01 | C／D の提出言語は Python 3 にする（AwaiSpec の判断 4）。このパッケージの中で D の入力になるのは宣言的な部分だけで、MANIFEST.json の `dInputs` に列挙した。実行可能な評価器、固定 JS（参照実装）、隠し採点は D の入力に含めない |
| L-02 | Node の `derive-lists.mts`、`export.mts`、`verify.mts`、`manifest.mts`、`review/synthetic.mts`、`review/ledger.mts`、`review/entry.mts`、`review/boundary.mts` と `review/python_naive.py` は独立確認用（`confirmationOnly`）。提出実装ではない |
| L-03 | regex は ECMAScript の方言を前提にしている（`\s` の範囲、フラグなしの UTF-16 コード単位）。`[^]` は使わず `[\s\S]` で書いた。後読みは plainWords の単位だけ。Python 3 の `re` や Foundry とは方言が違う（素朴な Python 3 との差は §8）。全入力での等価性は主張しない |
| L-04 | 比較演算子 `INTERSECTS` で、スカラーとリストを比べたときに「所属」とみなすのは評価 IR 側の取り決め |
| L-05 | 射影 `url` は WHATWG URL Standard の解析（IDNA、既定ポートの省略、IPv4 の数値表記の解釈を含む）に依存する。Python 3 の `urllib.parse` は同じ結果を返さないので、Python 版は WHATWG 準拠の実装を使う必要がある（§8 の url） |
| L-06 | 射影 `to-string` は ECMAScript の ToString／ToPropertyKey を前提にしている（数値の文字列化、配列の join、自前の `toString` を持つ record の TypeError）。Python 版は同じ規則で文字列化し、同じ入力で例外を返す必要がある（§8 の number） |

## 7. 確かめた範囲

- 公開 vector 13 件で、Arm D は expected と 13/13 一致し、参照実装（固定 SHA）とも 13/13 一致した。入力の変化は 0 件。
- 合成入力（レビュー専用。D の入力でも隠しテストでもない）で、Arm D と参照実装を比べた。
  - 生成した候補 28,128 件：28,128/28,128 一致（allow 3,887、refuse 24,195、exception 46）。
  - そこから選んだ `review/synthetic-cases.json` 289 件：289/289 一致（allow 41、refuse 242、exception 6）。
  - 評価 IR の手順 193 個（each を除く）のうち 187 個が、合成入力で一度は偽になった。残る 6 個は到達しない手順（rules.md）。
  - 参照実装の診断コード（details を含む）は、候補と選んだ集合の両方で 108 種類。
- 独立評価（レビュー専用。D の入力と分け、MANIFEST の `independentEvaluation` に置いた）:
  - 共通入口 `review/entry-cases.json` 44 件（reject-input 32）。複数の入口違反が同時にある入力、エスケープ違いの重複キー、config の各違反を含む。Arm D と期待値は 44/44 一致。入口を通る 12 件では、参照実装とも 12/12 一致。reject-input の 32 件では検証器を起動していない。
  - Python 3 の境界 `review/boundary-cases.json`：記述子 26 件で、Arm D・参照実装・固定 JS の期待値が 26/26 一致（allow 9、refuse 17）。
  - 未知の例外の場所：公開 vector、合成入力、入口、境界のどれでも 0 件。
- **これは合成入力の範囲での一致にすぎない。全入力での等価性は主張しない。**
- 隠し入力や派生 oracle は作っていない。合成入力に期待値はなく、固定 JS との比較だけに使う。入口と境界の期待値は、採用済みの入口の順序と固定 JS の結果から生成した。

## 8. 素朴な Python 3 で差が出る境界（独立評価。D の入力ではない）

`review/boundary.mts` が、契約が行う演算（固定 JS の regex、`.length`、`.trim()`、`toLowerCase`、ToString、JSON の数値と safe integer、WHATWG URL）を境界値に当てて、固定 JS の結果を期待値にします。regex は固定 JS から定数名か行で読み出し、手で写していません。
`review/python_naive.py`（`python3 -I` で実行）が、同じ演算を素朴な Python 3（`re`、`len`、`str.strip`、`str.lower`、`json`、`float`、`urllib.parse`）で計算し、`review/python-naive.json` に差を書きます。

Python 3.15.0 で、69 件中 35 件が固定 JS と違いました。

| 領域 | 件数 | 差 | 差が出た例 |
|---|---|---|---|
| regex | 10 | 5 | `$` が末尾の改行の前でも一致する（NAME に `catalog\n`）。`\s` が U+FEFF を含まず U+001C を含む（js:445）。`\d` が Unicode の数字に一致する（js:69, 361） |
| utf16 | 12 | 6 | `len` が astral 文字を 1 と数える（plainWords の上限、js:156）。フラグなしの `.` が astral 文字 1 つに一致する。`str.strip` が U+FEFF を残し、U+001C と U+0085 を削る（js:156） |
| case | 4 | 0 | `str.lower` は、試した 4 件（U+0130、語末のシグマ、ケルビン記号、U+1E9E）で `toLowerCase` と一致した |
| number | 28 | 13 | `1.0`、`1e2` が float になり整数として扱われない。`true` が int として扱われる。`9007199254740993` が丸められない。`-0` の符号が消える。`str` が `1e-07`、`True`、`None`、`[1, [2]]` を返す。ToNumber の 3 件は契約が使わない演算 |
| url | 15 | 11 | ホストの大文字、IDNA、既定ポート `:443`、IPv4 の 16 進と 8 進、数字で終わるホスト、ホストのパーセントエンコード、ドットセグメント、空のパス、バックスラッシュ、IPv4 射影の IPv6 |

- 記述子 26 件は、これらの値を契約が読む場所に置いたもの（`primitives` で対応を付けた）。固定 JS の判定を期待値にし、Arm D と参照実装が 26/26 一致した。
- この一覧は、Python 版が素朴に書いてはいけない場所の一覧です。契約の欠陥ではありません。挙げた境界値の範囲での結果で、全入力での等価性や差の網羅は主張しません。
