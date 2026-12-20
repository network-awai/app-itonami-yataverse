# 規則台帳 v1（final）: Arm D（Awai client runtime）

**規則台帳 v1（final）。** AwaiSpec msg_e3b24532fd62 で固定しました。意味論の承認は head d9b2610c の宣言契約（D 入力）と観測範囲に限られ、全入力での等価性は主張しません。
葉ごとの一覧は生成物 `ledger.md`（同じ版）、正本との差の裁定は `addendum.v1.md` にあります。
規則 ID は AwaiSpec の R01–R09 レビュー索引 v0.1 に合わせています。

反映済みの入力:

- AwaiSpec の判断 4 点（msg_31b7b6fa6ce9、msg_a449d3c66e4d）
- draft PR #259 へのレビュー（msg_1d402d2ce85d）
- 一覧の扱いの指示（msg_f1bca2945460）：契約の定数一覧は手で書き写さず、固定 SHA のソースから生成する
- 共通入口と例外の採用（msg_7f4b55e4ce29、2026-12-07）：diff.md §5.1–5.2 を全 arm 共通の入口に、§5.3 を実験上の fail-closed な exception にする
- 裁定と台帳の固定（msg_e3b24532fd62、2026-12-07）：§4 の固定 JS 互換規則を全 arm 共通の実験仕様として採用（addendum v1）。製品裁定は D 入力と採点から外す

## 正本と参照の書き方

| 対象 | 値 |
|---|---|
| 正本 | `kotoba-lang/kotoba@3ce4e9f80c232ff0b6e97d4a60916eb8d8ef5d16` の `lib/kotoba.wasmWebcomponent/docs/client-runtime.md`（sha256 `028d3d12221a06dd011d0d1ec01dad9fbbb964118050b7db054cc5cb17b0774e`） |
| 実装 | 同じ commit の `lib/kotoba.wasmWebcomponent/src/kotoba-client-runtime.js` にある `clientRuntimeProblems(runtime, requestedCapabilities, appOrigins)`（sha256 `8401a32a1d44de79e4751a9ee292e55446067b518d45d071888112ed81872755`） |
| 公開 vector | `fixtures/public-vectors.json`（sha256 `bb27bddc…a44a8c`、AWAI-4320 コメント c1c9afbf） |
| 規則 ID 索引 | `fixtures/awaispec-r-index-v0.1.txt`（sha256 `eb1ab24a…d91b`、コメント 0352761f、最終版ではない） |

参照はすべて `lib/kotoba.wasmWebcomponent/docs/` を基準にした相対パスです。

- `client-runtime.md:N`：正本の行番号
- `js:N`：`../src/kotoba-client-runtime.js` の行番号
- `client-runtime-desktop-host-consent.md` などの同じディレクトリの文書は補助資料で、正本ではありません

正本と実装が食い違う箇所は、diff.md の差分表に保留として残しています。D だけの規則は追加していません。

## 表現の分担

| 層 | ファイル | 中身 |
|---|---|---|
| 契約の一覧 | `derive-lists.mts` → `derived/lists.json` | 固定 SHA の JS（sha256 を照合してから読む）から、名前を指定した定数 23 個を、値も順序も変えずに書き出す。プログラム名、拡張子、呼び出し名、action、endpoint のキー集合などの一覧はここにだけある |
| 型制約と述語 | `ontology.mts` → `osdk-ir.json` | @osdk/maker の Object 型 5 つと Action 31 個（評価 IR の subject 1 つに Action 1 つ）。Action の action-level validation 1 件が述語 1 つ（typeClass `armd.predicate` = 葉の ID）。条件は OSDK の and／or／not／comparison／regex。regex は ECMAScript（フラグなし、`[^]` は使わず `[\s\S]`）。一覧は `derived/lists.json` から読む |
| 評価意味論 | `eval-ir.v1.mts` → `eval-ir.v1.json`（`awai.arm-d.eval-ir.v1`） | 版付きの宣言的評価 IR。入力の束縛（射影）、手順の順序（配列順）、短絡、反復、委譲、入れ子の評価、蓄積、selector 算出、例外、判定を型付きで宣言する。型制約とは独立 |
| 対応表 | `review/ledger.mts` → `ledger.md` | 上の D 入力だけから生成する。葉の一覧と、規則 ⇔ D 入力の双方向表 |

OSDK の書込み Action（addObjectRule）は一度も適用しません。

この IR で計算した結果は、Foundry ネイティブ条件の実行証跡ではありません。

## 契約の一覧の書き方

一覧を使う規則の本文は、次の形だけで書きます。値は書き写しません。

> js:<行> の定数 <名前> と同一（生成物 derived/lists.json、sha256 …）

23 個の定数それぞれの本文と、その定数を使う葉は `ledger.md` §3.1 にあります。
`derived/lists.json` の sha256 と CID は MANIFEST.json の `dInputs` に記録しています。
`pnpm run armd:client-runtime:derive -- --check` は、固定 SHA のソースから作り直した結果がファイルとバイト単位で一致することを確かめます。

## 評価 IR の意味論（eval-ir.v1）

| 要素 | 宣言 | 意味 |
|---|---|---|
| 順序 | `subjects.<名>.steps` の配列順 | 手順は配列の順に評価する。番号文字列のソートには頼らない。要素は入力の順に評価する |
| 条件 | 述語の and／or | 左から評価し、結果が決まった時点で止める。束縛は条件が最初に読んだときに射影する。入れ子の評価（`evaluate`）も、契約がそこまで進むときだけ走る |
| 短絡 | `onFalse.shortCircuit` | `none`：続ける<br>`current-element`：現在の subject の残りの手順を省く<br>`whole-evaluation`：評価全体を止め、そこまでの診断を返す |
| 検査 | `kind: check` | 述語が偽なら診断 `{field, error, selector?}` を 1 件出す |
| detail | `kind: detail` | 述語が偽なら、その subject の detail コードを 1 件積む（委譲先や入れ子の評価で使う） |
| 反復 | `kind: each` | `predicate` が成り立つときだけ、`path` の配列を `subject` で入力順に評価する。出た診断は親の診断列のその位置に入る |
| 委譲 | `kind: delegate` | `when` が成り立つときだけ、`path` の値（`over: elements` なら各要素）を `subject` で評価する。得た detail の使い方は `projection` で決める<br>`details`：1 件の診断の details にする（R08.disclosure）<br>`error`：最初の detail を error にした診断にする。selector は条件付き（R06.transport.*、R09.body）<br>`errors`：detail ごとに 1 件の診断にする（R04.host-local）<br>`own-details`：最初の detail を自分の detail にする。要素では最初に detail を出した要素で止まる |
| 入れ子の評価 | 射影 `from: evaluate` | `subject` を値（`value`）、配列の各要素（`elements`）、record の各項目 `{key, value}`（`entries`）に当てる。どこも detail を出さなければ真。最初に detail を出したところで止まる。配列・record でなければ null。要素の親は、その配列を持つ record |
| 例外 | `kind: throw`、射影の `throwsAt`、`exception` | 契約がそこで TypeError を投げる。評価全体が終わり、判定は `exception`。途中までの診断は返さず、共通評価器の記録に `{field: 'client-runtime', error: 'contract-exception'}` を 1 件付ける。比べるのは例外の種類と固定 JS の場所（js 行）だけで、Python の行番号や例外の文字列は比べない。既知の場所は `exception.knownSites`（js:937、js:1934、js:275）。それ以外の場所の例外も拒否するが、一致とは数えず実装不一致として別に記録する（`exception.unknownSite`） |
| 蓄積 | `check.accumulator` | 述語を評価（集合と照合）した**後**に、`value` を集合 `name` に追加する（`update: after-check`）。集合の有効範囲は 1 回の評価 |
| selector | `selector` | `JSON.stringify([capability, service, operation])`（js:691-693）。`of: parent` は親の subject の selector |
| 入口 | `input.checks`、`input.stop`、`input.result` | 採用済みの共通入口（diff.md §5.1）。`checks` の `order` の順に、UTF-8 → BOM → JSON 構文 → 全階層の重複キー → config の必須キー → requested が配列 → origins が配列、を検査する。最初に失敗した 1 件だけを `reject-input` の診断 `{field, error}` として返し、検証器は起動しない。重複キーはエスケープを復号したキーで比べる（`input.duplicateKeys`）。config の要素は入口で強制変換も追加の拒否もしない（`input.configElements`） |
| 副作用 | `sideEffects` | 外部評価器が観測する。OSDK の書込み Action は適用しない |

`unrepresented` の手順はありません。すべての葉が述語と手順に写っています。

## 横断規則

| ID | 規則 | 根拠 | IR での表し方 |
|---|---|---|---|
| X01 順序 | 診断の出る順序は次のとおり：ルートの手順順 → workers の入力順 → host-local → ルートの残り → operations の入力順 → update の集合。operation の中は手順順、details は disclosure の手順順 | js:726-888、索引 R02, R03, R06 | `steps` の配列順と `each`（input-order） |
| X02 短絡 | R01 は評価全体を止める。worker と operation は、`current-element` の手順で現在の要素を止める。transport 別の検査、body、ssh／agent／update の endpoint は、契約の関数が最初の問題を返して戻るところで止まる | js:730, 752-756, 785-833, 962-978, 1999-2011, 2544-2556, 2804-2817 | `onFalse.shortCircuit`、委譲の `pick: first` |
| X03 既定拒否 | 入口で拒否したら reject-input。例外がなく診断が空なら allow、空でなければ refuse。例外に達したら exception（allow にしない。fail-closed）。既知の 3 経路以外の例外も allow にしない | 共通境界（コメント c1c9afbf）、AwaiSpec msg_7f4b55e4ce29 | `verdict`、`exception` |
| X04 副作用なし | 入力も config も変更しない。ネットワーク、ストレージ、Worker にアクセスしない | js:726-888 は純粋。AwaiSpec の監視ではアクセス 0 件 | `sideEffects`。確認用の verify.mts は、凍結した入力が評価の前後で変わらないことを見る |
| X05 入口 | bytes と config は共通入口で、決まった順に検査し、最初の 1 件だけで止める。検証器は起動しない | 共通境界、AwaiSpec msg_7f4b55e4ce29（diff.md §5.1–5.2 を採用） | `input.checks`（`order`）、`input.stop: first-failure`、`input.result` |

## 規則と葉

**全 196 手順（述語 192 個）の一覧は `ledger.md` §1 にあります（生成物）。** 各行に、規則 ID、手順の種類、偽のときの診断か detail、短絡、契約根拠（js 行）を書いています。
ここでは subject ごとに、契約のどの関数を写したかをまとめます。

「外/委」の区別は前版と同じです。

- 外 = 外側の診断。形が合わないと、まとめて `invalid-operation` などになる
- 委 = 委譲した検査のコードがそのまま出る

| subject | Action | 写した契約 | 手順数 | 入口 | 外/委 |
|---|---|---|---|---|---|
| descriptor | admit-client-runtime | clientRuntimeProblems（js:726-888） | 13 | 評価の入口 | 外 |
| worker | admit-client-runtime-worker | workers の 1 要素（js:750-761） | 2 | descriptor の each | 外 |
| host-local | admit-client-runtime-host-local | clientHostLocalProblems（js:907-958） | 24 | descriptor の delegate（errors） | 委 |
| host-local-key | admit-client-runtime-host-local-key | 鍵宣言 1 件（js:929-930） | 1 | host-local の evaluate | 委 |
| link-target | admit-client-runtime-link-target | validLinkTarget（js:287-299） | 1 | host-local の evaluate | 委 |
| link-query-param | admit-client-runtime-link-query-param | links の query-params 1 項目（js:296-297） | 1 | link-target の evaluate | 委 |
| operation | admit-client-runtime-operation | operations の 1 要素（js:784-882） | 29 | descriptor の each | 外 |
| route | admit-client-runtime-route | validEndpointRoute（js:454-478） | 1 | operation の evaluate | 外 |
| route-query-value | admit-client-runtime-route-query-value | query-values 1 項目（js:472-477） | 1 | route の evaluate | 外 |
| route-generic | admit-client-runtime-route-generic | genericNetworkEndpoint の routes 部分（js:451） | 1 | operation の evaluate | 外 |
| route-redirect | admit-client-runtime-route-redirect | endpointSupportsDeclaredRedirects の 1 経路（js:559-569） | 1 | operation の evaluate | 外 |
| path-param | admit-client-runtime-path-param | validPathParams の 1 項目（js:279-283） | 1 | operation・route・link-target の evaluate | 外 |
| param-rule | admit-client-runtime-param-rule | validParamRule（js:272-278） | 1 | path-param・link-query-param の evaluate | 外 |
| redirect-shape | admit-client-runtime-redirect-shape | validRedirectOrigin（js:248-250） | 1 | operation の evaluate | 外 |
| redirect-origin | admit-client-runtime-redirect-origin | redirect ごとの app origin 判定（js:855-859, 252-265） | 1 | operation の each | 外 |
| peer-endpoint | admit-client-runtime-peer-endpoint | clientPeerEndpointProblems（js:350-372） | 1 | operation の evaluate | 外 |
| peer-address | admit-client-runtime-peer-address | literalPeerAddress（js:326-340） | 1 | peer-endpoint の evaluate | 外 |
| nearby-endpoint | admit-client-runtime-nearby-endpoint | clientNearbyEndpointProblems（js:383-396） | 1 | operation の evaluate | 外 |
| ssh-operation | admit-client-runtime-ssh-operation | sshOperationProblem（js:1999-2011） | 6 | operation の delegate（error） | 委 |
| ssh-endpoint | admit-client-runtime-ssh-endpoint | clientSshEndpointProblems（js:1966-1996） | 16 | ssh-operation の delegate | 委 |
| ssh-command | admit-client-runtime-ssh-command | sshCommandProblem（js:1932-1950） | 7 | ssh-endpoint の delegate（要素） | 委 |
| ssh-agent | admit-client-runtime-ssh-agent | sshAgentProblem（js:1954-1962） | 10 | ssh-endpoint の delegate（要素） | 委 |
| ssh-placeholder | admit-client-runtime-ssh-placeholder | 引数のプレースホルダ 1 件とその規則（js:1939-1941, 1946-1948） | 1 | ssh-command・ssh-agent の evaluate | 委 |
| ssh-param-rule | admit-client-runtime-ssh-param-rule | validSshParamRule（js:1925-1931） | 1 | ssh-placeholder の evaluate | 委 |
| update-operation | admit-client-runtime-update-operation | appUpdateOperationProblem（js:2544-2556） | 6 | operation の delegate（error） | 委 |
| update-endpoint | admit-client-runtime-update-endpoint | clientAppUpdateEndpointProblems（js:2516-2541） | 10 | update-operation の delegate | 委 |
| agent-operation | admit-client-runtime-agent-operation | agentOperationProblem（js:2804-2817） | 7 | operation の delegate（error） | 委 |
| agent-endpoint | admit-client-runtime-agent-endpoint | clientAgentEndpointProblems（js:2786-2800） | 7 | agent-operation の delegate | 委 |
| agent-template | admit-client-runtime-agent-template | agentTemplateProblem（js:2756-2783） | 15 | agent-endpoint の delegate（要素） | 委 |
| body | admit-client-runtime-body | bodyDeclarationProblem（js:962-978） | 11 | operation の delegate（error） | 委 |
| disclosure | admit-client-runtime-disclosure | clientDisclosureProblems（js:168-202） | 17 | operation の delegate（details） | 委 |

### 前版で unrepresented だった 15 葉と R09.update-set

| 葉 | 写した先 | 主な手順 |
|---|---|---|
| R04.host-local.* | host-local、host-local-key、link-target、link-query-param | 24 手順。js:937 の例外は `throw` |
| R07.endpoint.path-params | path-param、param-rule、operation の束縛 `pathParamsValid` | js:275 の ToPropertyKey の例外は射影の `throwsAt` |
| R07.endpoint.routes | route、route-query-value、route-generic | operation の `R06.generic-routes` と `R07.operation.endpoint` |
| R06.transport.ssh | ssh-operation、ssh-endpoint、ssh-command、ssh-agent、ssh-placeholder、ssh-param-rule | js:1934 の ToString の例外は射影の `throwsAt` |
| R06.transport.https-update | update-operation、update-endpoint | |
| R06.transport.native-process | agent-operation、agent-endpoint、agent-template | テンプレートの command 検査は ssh-command と同じ手順を共有する |
| R07.scope-lan | operation の `R07.operation.endpoint`（lan のときは内部宛先も形として許す）と `R07.internal-address` | |
| R08.lan-addresses | operation の check | |
| R09.artifact | operation の `R09.artifact`、`R09.artifact.read-only`、`R09.browser-http-options` | |
| R09.redirect | redirect-shape、redirect-origin、route-redirect | redirect ごとに 1 件（js:855-859） |
| R07.endpoint.libp2p | peer-endpoint、peer-address | 外側の `invalid-operation` だけ |
| R07.endpoint.nearby | nearby-endpoint | 外側の `invalid-operation` だけ |
| R07.endpoint.origin.idna | `validOrigin`：ORIGIN の regex と、WHATWG URL の origin が値と等しいこと | 束縛 `originUrlOrigin`（射影 `url`） |
| R09.body | body | |
| R08.disclosure.foreign-info-url | disclosure の detail | 束縛 `foreignInfoUrl*`（射影 `url`） |
| R09.update-set | descriptor#13（operations のループの後） | 下を参照 |

**R09.update-set は到達します（前版の shadowed は誤り）。**
js:884-885 は operations のループの後で、`appUpdateDescriptorProblem(runtime.operations)`（js:2558-2565）を呼びます。
この関数は record の operation のうち、record の endpoint の `transport` が `'https'` のものを集めます。
各 operation が個別の検査を通ったかどうかは見ません。

- 2 つの update operation がどちらも有効で、package-id だけが違うと、`update-operations-disagree` だけが出る（合成入力 `update-set:package-id:package-id differs`）
- 2 つ目の operation が `invalid-update-package-id` で止まっても、集合の検査は行われ、`update-operations-disagree` が続く（`update-set:invalid-second`）
- package-id の比較は `new Set(...)`（SameValueZero）。record や配列の値は、見た目が同じでも別の要素になる（`update-set:package-id:equal-records`）。IR では射影 `set-items` がこの同一性を表す
- publisher-key と platforms の比較は canonical JSON（js:695-701）。IR では射影 `canonical-items`

### 到達しない手順（6 件）

契約の関数を 1 対 1 で写したために手順はありますが、`clientRuntimeProblems` からは偽になりません。合成入力 28,128 件でも一度も偽になりませんでした。

| 手順 | 理由 |
|---|---|
| R06.transport.ssh.endpoint.record | 委譲の条件 `R06.transport.ssh.applies` が、record であることと `transport === 'ssh'` を既に保証している |
| R06.transport.https-update.endpoint.record | 同じく `R06.transport.https-update.applies` |
| R06.transport.native-process.endpoint.record | 同じく `R06.transport.native-process.applies` |
| R06.transport.native-process.template.command.unique-placeholders | テンプレートの手前の検査（`template.placeholders`、`template.conversation-once`）が、プレースホルダを `:conversation` 1 個だけに絞っている |
| R06.transport.native-process.template.command.constrained | 同じ理由。js:2780 は、プレースホルダがあるときだけ arg-params を付ける |
| R06.transport.native-process.template.command.arg-params | 同じ理由。付ける arg-params は固定の enum 1 個（js:2780） |

## 補助定義（述語に使う正規表現と射影）

- NAME `^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$`（js:1）、ENTRY（js:2）、ORIGIN（js:3）。
- validOrigin（js:236-239）は ORIGIN に一致し、かつ `new URL(v).origin === v`。後半は射影 `url`（component `origin`）で表す。
- clientAddressScope（js:114-125）：予約は IPv4 の第 1 オクテットが 224 以上と、IPv6 の ff00::/8 などの対応する形。内部は 0/8、127/8、10/8、172.16/12、192.168/16、169.254/16、100.64/10 と、localhost、`.localhost`、`.local`、`.home.arpa`、`.internal`。
- plainWords と plainList（js:155-162）は、値の JSON 表現に対して判定する。制御文字と孤立サロゲートは JSON のエスケープになるので拒否する。長さは UTF-16 コード単位で 1 単位ずつ数え、`.length` と一致させる。後読みを使うのはこの単位だけ。
- SSH_COMMAND_ID（js:1902）、SSH_PROGRAM（js:1904）、SSH_LITERAL_ARG（js:1913）は正規表現として転記している。一覧ではないので `derived/lists.json` には入れていない。
- 束縛の射影（`as`）。意味の定義は `eval-ir.v1.json` の `projections` にある。
  - `type`：absent／null／boolean／integer／number／string／array／object
  - `string`、`number`、`boolean`：その型の値。それ以外は null。`integer` は safe integer のときだけ
  - `json`：`JSON.stringify` の結果。`canonical`：canonical JSON（js:695-701）
  - `to-string`：ECMAScript の ToString／ToPropertyKey。投げる値なら `throwsAt` の js 行で例外
  - `keys`：整列したキーを 1 つずつ JSON 化し、`;` で終端したもの。`count`：キーの数か、条件に合う要素の数
  - `items`：配列の各要素を JSON 化し、`\n` で終端したもの。`canonical-items`、`set-items`（record と配列は位置ごとに別の値）、`url-items` はその変種
  - `url`：WHATWG URL Standard で解析した結果の部品。解析できなければ null
  - `list`、`nonempty-string-list`：config と蓄積の集合（js:728-729）
  - 配列の前処理：`append`、`skip`、`where`、`field`、`filter`、`index`。文字列の `capture`
  - `concat`：部品を区切り文字でつなぐ。null の部品は空文字列
- 比較演算の扱い
  - `EQUALS`：厳密等価。null は何とも等しくない
  - `INTERSECTS`：スカラーは 1 要素の集合として扱う。null は空集合
  - `GREATER_THAN`／`GREATER_THAN_EQUALS`／`LESS_THAN_EQUALS`：両辺が数値のときだけ評価する
  - regex：文字列以外には偽
- 引数の型は名前で決める（`…Int`／`…Num` は double、`…Valid`／`…Bool` は boolean、`…List` は stringList、ほかは string）。verify.mts は、束縛の射影がその型を返すことを確かめる。
