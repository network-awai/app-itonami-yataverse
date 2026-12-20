# 全 arm 共通追補 v1（Awai client runtime）

- 版：addendum v1（裁定済み）
- 裁定：AwaiSpec msg_e3b24532fd62（2026-12-07）
- 対象：kotoba-lang/kotoba@3ce4e9f80c232ff0b6e97d4a60916eb8d8ef5d16 の `clientRuntimeProblems`（`lib/kotoba.wasmWebcomponent/src/kotoba-client-runtime.js`、sha256 8401a32a1d44de79e4751a9ee292e55446067b518d45d071888112ed81872755）
- 正本：同じ commit の `lib/kotoba.wasmWebcomponent/docs/client-runtime.md`。参照（`client-runtime.md:N`、`js:N`）は `lib/kotoba.wasmWebcomponent/docs/` からの相対パス

## 1. この追補の読み方

正本と固定 JS が食い違う箇所、および正本に段落がない箇所について、AwaiSpec の裁定を記録します。各項目は 2 つの欄に分かれています。

| 欄 | 効力 | D 入力 | 採点 |
|---|---|---|---|
| **固定 JS 互換規則（採用）** | 全 arm 共通の実験仕様。固定 SHA の js をそのまま再現する | 写す（固定 JS の事実だけ） | 使う |
| **製品裁定（D 入力・採点の対象外）** | 製品の正本と validator に向けた裁定 | **入れない** | **使わない** |

- 製品裁定は、この追補の「製品裁定」欄にだけ書きます。D 入力（MANIFEST.json の `dInputs`）にも採点にも入りません。`manifest.mts --check` が、製品裁定の文が D 入力に現れないことを検査します。
- 意味論の承認は、head d9b2610c の宣言契約（D 入力）と観測範囲に限られます。全入力での等価性は主張しません。
- 実験の採点では、共通入口と例外の契約（diff.md §5、AwaiSpec msg_7f4b55e4ce29。digest は MANIFEST.json の `commonContract`）を全 arm に適用します。

## 2. 項目

### D-01 正本の場所

- 差：依頼文の `docs/client-runtime.md` はリポジトリ直下に存在しない。
- 固定 JS 互換規則（採用）：参照の基準は `lib/kotoba.wasmWebcomponent/docs/`。規則の内容は固定 JS のとおりで、この項目で変わるものはない。
- 製品裁定（D 入力・採点の対象外）：正本は lib/kotoba.wasmWebcomponent/docs/client-runtime.md とする。

### D-09 note と平文の制約

- 差：正本（client-runtime.md:68）は「制御文字なし」だけ。実装の plainWords（js:155-160）は、加えて bidi 制御、ゼロ幅文字、U+2028–202E、U+2066–2069、BOM、孤立サロゲート、前後の空白を拒否する。
- 固定 JS 互換規則（採用）：js:155-160 のとおりに判定する。文字クラス、長さの上限（`.length`）、孤立サロゲートの判定は UTF-16 コード単位で行い、trim は ECMAScript の空白の定義に従う。
- 製品裁定（D 入力・採点の対象外）：固定 JS の拒否文字範囲、前後空白の禁止、UTF-16 コード単位の上限を正本で明文化する。

### D-10 正本に段落がない実装の規則

- 差：入力の形（R01）、schema の値、entry の文法、workers（R03）、push provider の endpoint、countryStatus の pending、selector の JSON 形、disclosure の閉じたキー集合、duplicate-operation、update の集合（R09.update-set）は、実装にだけある。
- 固定 JS 互換規則（採用）：索引 R01–R09 に従い、これらの規則を固定 JS のとおりに採点する。
- 製品裁定（D 入力・採点の対象外）：列挙された規則を正本で明文化し、現行の検査を維持する。

### D-11 generic な network の判定

- 差：正本（client-runtime.md:103）は generic を「名前によらず」拒否するとしている。実装は、それとは別に名前で判定する `net/http-post` の検査も持つ（js:879-882）。
- 固定 JS 互換規則（採用）：名前によらない判定と名前による判定の両方を、固定 JS の順序で行う。
- 製品裁定（D 入力・採点の対象外）：名前に依存しない拒否を必須とし、net/http-post の名前による拒否も互換条件として明記する。

### D-12 ユーザーデータを扱うアプリの restricted-wasm-v1

- 差：正本（client-runtime.md:42-46）の要件を、validator は検査しない。
- 固定 JS 互換規則（採用）：validator では検査しない。台帳にも葉はない。
- 製品裁定（D 入力・採点の対象外）：データ取扱いの申告と restricted-wasm-v1 の適合は、Store 審査とホストの起動認可で担保する。

### D-13 push provider

- 差：正本（client-runtime.md:188-191）には share（user-selected-app）だけが書かれている。push provider（js:6-8, 424-425）は実装にしかない。
- 固定 JS 互換規則（採用）：固定 JS の push provider の検査（js:424-425）を再現する。push の action の一覧は、固定 JS から定数名で生成した `BROWSER_PUSH_ACTIONS`（`derived/lists.json`）を使う。
- 製品裁定（D 入力・採点の対象外）：push provider の endpoint と action 許可リストを版付き正本で管理し、正本から検証用定数を生成する。

### D-14 https-update、native-process、nearby

- 差：正本に段落がなく、補助資料（client-runtime-desktop-host-consent.md など）にだけ書かれている。
- 固定 JS 互換規則（採用）：葉は固定 SHA の js から写す。補助資料は採点の根拠に使わない。
- 製品裁定（D 入力・採点の対象外）：各 transport の補助仕様を、版固定の規範参照として正本に列挙する。

### D-15 評価中の例外

- 差：js:937、js:1934、js:275 の TypeError は正本に書かれていない。
- 固定 JS 互換規則（採用）：採用済みの例外契約（diff.md §5.3）を適用する。判定は `exception`、記録は `{field: 'client-runtime', error: 'contract-exception'}` 1 件、比較は例外の種類と固定 JS の場所だけ。既知の 3 経路以外の例外は拒否し、実装不一致として別に記録する。
- 製品裁定（D 入力・採点の対象外）：製品では mime-types を文字列配列、command id と charset を文字列として型検査し、安定した拒否診断を返す。

## 3. 版の扱い

- この追補を変えるときは版を上げ（addendum v2 など）、MANIFEST.json の `fixedSpecification` の sha256 と CID を更新します。
- 固定 JS 互換規則の欄を変えると、採点の仕様が変わります。製品裁定の欄だけを変えても、D 入力と採点は変わりません。
