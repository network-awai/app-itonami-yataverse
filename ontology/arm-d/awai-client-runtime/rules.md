# 規則台帳案: Arm D（Awai client runtime）

**台帳固定前の下書き。** AwaiSpec が規則台帳を固定し、意味論を承認するまでは参照用です。
AWAI-4320 の公開基準 vector 13 件と、R01–R09 レビュー索引 v0.1 に合わせています。

## 固定対象

| 対象 | 値 |
|---|---|
| 実装 | `kotoba-lang/kotoba@3ce4e9f80c232ff0b6e97d4a60916eb8d8ef5d16` `lib/kotoba.wasmWebcomponent/src/kotoba-client-runtime.js` `clientRuntimeProblems(runtime, requestedCapabilities, appOrigins)`。sha256 `8401a32a1d44de79e4751a9ee292e55446067b518d45d071888112ed81872755` |
| 仕様 | 同じ commit の `lib/kotoba.wasmWebcomponent/docs/client-runtime.md`。sha256 `028d3d12221a06dd011d0d1ec01dad9fbbb964118050b7db054cc5cb17b0774e`。リポジトリ直下に `docs/client-runtime.md` はありません（diff.md D-01） |
| スキーマ | `kotoba.app.client-runtime.v1` |
| 公開 vector | `fixtures/public-vectors.json`。sha256 `bb27bddc5790abe2d1daff2448cbff1379387317052452e4ef2375d263e44a8c`。AWAI-4320 コメント c1c9afbf |
| 規則 ID 索引 | `fixtures/awaispec-r-index-v0.1.txt`。sha256 `eb1ab24a6e729b00666ed07437d85c52f780566dbc53afd9fa6a4c2f83afd91b`。AWAI-4320 コメント 0352761f |

以下で、`src:N` は上の実装ファイルの行番号、`doc:N` は仕様ファイルの行番号です。

## 規則 ID の付け方

- `R01`–`R09` は AwaiSpec 索引の番号です。細分した規則には `R0n.<名前>` と付けます。
- `X01`–`X05` は順序、短絡、既定拒否、副作用なし、評価器境界の横断規則です。
- `GAP.*` は、この下書きで写像していない分岐の目印です。入力が GAP に達すると、Arm D は
  allow とも refuse とも判定せず、`unrepresented` と報告します（X03）。
- 「写像」列は `ontology.mts` 内の action と、その規則の位置を示します。条件は OSDK の
  `regex`／`comparison`／`and`／`or`／`not`／`true` で書き、正規表現は ECMAScript（フラグなし）です。
  これは実装と同じ表記です。

## 段落と規則の対応（docs/client-runtime.md）

| 段落 | 内容 | 規則 |
|---|---|---|
| doc:13-19 | local-state は adapter、schema 名、正の整数 version を宣言する。adapter は memory／indexeddb／opfs／localstorage | R05.local-state |
| doc:21-23 | ローカル専用アプリは `operations: []` を宣言できる | R06.operations, R06.each-operation |
| doc:40-50 | プロファイル trusted-page-v1／restricted-wasm-v1 | R02.profile（利用制限は実装で検査しない。diff.md D-12） |
| doc:54-56 | すべての operation に完全な disclosure が要り、不足は `invalid-disclosure`、内訳は `details` | R08.disclosure |
| doc:58-68 | disclosure の各キー（recipient、country、country-name、foreign-info-url、data、special-care、purpose、frequency、withdrawal、note） | R08.disclosure.* |
| doc:91-98 | 内部宛先は `scope: 'lan'` を宣言しない限り拒否。lan 操作は内部宛先だけ | R07.internal-address, GAP.scope-lan |
| doc:102-103 | ワイルドカード origin、パラメータだけのパスは `generic-network-endpoint` | R06.generic-origin, R06.generic-path |
| doc:124-131 | 宣言 body（request-body、response-body、上限、content-type、timeout-ms） | GAP.operation.body |
| doc:132-145 | host-local 宣言 | GAP.host-local |
| doc:146-151 | 参照 body（`host-local`） | GAP.operation.body |
| doc:152-154 | path-params によるパス制約 | GAP.endpoint.path-params-or-routes |
| doc:155-156 | withdrawal は continuous のときだけ必須 | R08.disclosure.withdrawal |
| doc:160-165 | operation は capability、service、operation、`consent: 'each-operation'`、data-categories、endpoint を宣言する。HTTP endpoint は HTTPS origin と固定 method／path、または route 集合。アプリ origin の endpoint は拒否 | R07.operation.*, R08.service-origin-is-app-origin |
| doc:174-177 | redirect origin は GET／HEAD と固定 query 値が必要 | GAP.operation.artifact-or-redirects |
| doc:179-186 | browser-action endpoint `{origin, 'browser-action'}` | R07.operation.endpoint（選択肢 A1） |
| doc:188-199 | `{'browser-action', recipient: 'user-selected-app'}` | R07.operation.endpoint（選択肢 A2） |
| doc:205-210 | target desktop-tauri と ssh transport | R02.target, GAP.transport |
| doc:218-231 | artifact 宣言 | GAP.operation.artifact-or-redirects |
| 仕様に記述なし | schema 値、entry の文法、workers、push provider、countryStatus pending、`net/http-post`、selector の JSON 形 | 実装だけにある規則。diff.md D-10 |

## 横断規則

| ID | 規則 | 根拠 | 写像 |
|---|---|---|---|
| X01 順序 | 診断の順序は次のとおり。ルートの規則順、`workers` の入力順、ルートの残り、`operations` の入力順。operation 内では規則順。disclosure の `details` は規則順 | src:726-886、索引 R02, R03, R06 | action の validation 規則の並び順（IR のキー "0".."n"）と、`armd.each` による入力順の反復 |
| X02 短絡 | R01 で失敗したら、その診断だけを返す。operation は generic-network-endpoint、transport 診断、invalid-scope、invalid-operation、internal-address-requires-lan-scope のどれかで止まる。worker は invalid-worker で止まる。disclosure は missing-disclosure で止まる。ルートの診断は止めずに累積する | src:730, 785-833, 752-756, 169、索引 R01, R02, R06, R07 | `armd.on-fail` が `stop-all`（R01）、`stop-subject`（上記）、`continue`（その他） |
| X03 既定拒否 | 診断配列が空なら allow、空でなければ refuse。operation が record でない場合は invalid-operation。requestedCapabilities が配列でなければ空集合として扱う。Arm D は GAP に達した入力を allow にしない | src:782、共通境界（コメント c1c9afbf） | 判定の投影は verify.mts。GAP 規則は `armd.kind=gap` |
| X04 副作用なし | 検証器は入力も config も変更しない。ネットワーク、ストレージ、Worker にも触れない | 実装は純関数（src:726-886）。AwaiSpec の監視ではアクセス 0 件 | verify.mts は両評価器に deep-freeze した入力を渡し、前後の JSON が一致することを確認する。OSDK の validation は評価だけを行い、action の addObjectRule は適用しない |
| X05 評価器境界 | 入力は BOM なし、重複キーなしの UTF-8 JSON。明示 config の requested／origins を渡す。origin、操作名、同意文字列は補正しない。数値は JS の double と safe integer の境界に従う | 共通境界（コメント c1c9afbf） | verify.mts が BOM、重複キー、sha256 を検査する。数値は JSON.parse の結果をそのまま使う |

## 規則（期待診断・ソース行・写像）

「期待診断」列の selector は `JSON.stringify([capability, service, operation])` です（src:691-693）。
「vector」列は、その規則で拒否される公開 vector の ID です。

### R01–R05（ルートと workers）

| ID | 規則 | 期待診断 | src | 写像 | vector |
|---|---|---|---|---|---|
| R01.shape | 入力が record（null・配列以外の object）でなければ、invalid-shape だけを返す | `{field:'client-runtime', error:'invalid-shape'}` | 730 | admit-client-runtime #0、`subjectType == object`、stop-all | invalid-shape |
| R02.keys | キーは entry、local-state、operations、profile、schema、target が必須。ほかに host-local、workers を許容。それ以外のキーがあれば拒否 | `{field:'client-runtime', error:'invalid-keys'}` | 731-735 | #1、整列したキー列への regex | missing, unknown |
| R02.schema | `schema === 'kotoba.app.client-runtime.v1'` | `{field:'schema', error:'invalid-schema'}` | 736-738 | #2 EQUALS | schema |
| R02.target | target は browser か desktop-tauri | `{field:'target', error:'invalid-target'}` | 741, 1874 | #3 INTERSECTS（定数リスト） | — |
| R02.profile | profile は trusted-page-v1 か restricted-wasm-v1 | `{field:'profile', error:'invalid-profile'}` | 742-744 | #4 | — |
| R02.entry | validEntry: 文字列、長さ 1–512、ENTRY 文字集合。`/` で始まらず `/` で終わらない。`//` を含まず、`.` や `..` のセグメントを含まない | `{field:'entry', error:'invalid-entry'}` | 745, 225-234 | #5、regex 5 本の and | — |
| R03.workers | workers は任意。あれば配列 | `{field:'workers', error:'invalid-workers'}` | 747-749 | #6 | — |
| R03.each-worker | workers が配列なら、要素を入力順に評価する | — | 750-761 | #7、`armd.each` → admit-client-runtime-worker | — |
| R03.worker | 要素のキーがちょうど entry、id、protocol。id と protocol は NAME、entry は validEntry | `{field:'workers', error:'invalid-worker'}` | 752-756 | admit-client-runtime-worker #0、stop-subject | — |
| R03.duplicate-worker-id | 有効な worker のうち、先に出た id と重複する | `{field:'workers', error:'duplicate-worker-id'}` | 758-759 | worker #1。`armd.accumulate`（workerIds）で INTERSECTS | — |
| R04 | host-local があれば、clientHostLocalProblems の結果を順序を変えずに `{field:'host-local', error}` へ投影する | `{field:'host-local', error:<code>}` × n | 766-768, 907-958 | **GAP.host-local**（#8） | — |
| R05.local-state | local-state のキーがちょうど adapter、schema、version。adapter は memory／indexeddb／opfs／localstorage、schema は NAME。version は整数で、1 以上 9007199254740991 以下 | `{field:'local-state', error:'invalid-local-state'}` | 770-777 | #9。regex、INTERSECTS、型 == integer、GTE 1、LTE 2^53−1 | version-over |

### R06–R07（operations、operation の形）

| ID | 規則 | 期待診断 | src | 写像 | vector |
|---|---|---|---|---|---|
| R06.operations | operations は配列 | `{field:'operations', error:'invalid-operations'}` | 779-780 | admit-client-runtime #10 | missing |
| R06.each-operation | 配列なら要素を入力順に評価する | — | 784-882 | #11 `armd.each` → admit-client-runtime-operation | — |
| R06.generic-origin | operation と endpoint が record で、endpoint.origin が文字列かつ `[*?{}<>\s]` を含む | `{field:'operations', error:'generic-network-endpoint'}`（selector なし） | 785-788, 445 | admit-client-runtime-operation #0、stop-subject | — |
| GAP.endpoint.path-params-or-routes | endpoint に path-params か routes がある | （未写像） | 443-452, 407-441 | #1 | — |
| R06.generic-path | endpoint.path が `/:p` の並びだけでできている（path-params なし） | `{field:'operations', error:'generic-network-endpoint'}` | 785-788, 446-450 | #2、stop-subject | — |
| R06.transport | endpoint.transport が ssh、https、native-process なら、専用の診断を先に評価する。失敗したら後続検査を省く。最後に更新操作セットの一致を確認する | 個別コード。service が NAME なら selector 付き | 789-800, 884-885 | **GAP.transport**（#3） | — |
| R07.scope | scope キーがあり、値が `'lan'` でない | `{field:'operations', error:'invalid-scope'}` | 801-805 | #4、stop-subject | — |
| R07.scope-lan | `scope: 'lan'` では内部宛先を許し、公開宛先は lan-scope-requires-internal-addresses | `{field:'operations', error:'lan-scope-requires-internal-addresses', selector}` | 801, 818, 830, 837-843 | **GAP.scope-lan**（#5） | — |
| R07.operation.keys | capability、consent、data-categories、endpoint、operation、service が必須。ほかに artifact、disclosure、redirect-origins、scope と body の 6 キーを許容 | `{field:'operations', error:'invalid-operation'}` | 806-809 | #6、stop-subject | — |
| R07.operation.capability／service／operation | それぞれ NAME（`^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$`） | invalid-operation | 810／811／812 | #7／#8／#9 | — |
| R07.operation.data-categories | 配列で 32 件以下。各要素は NAME で、重複なし | invalid-operation | 813-816 | #10、要素列への regex と逆参照による重複検出 | — |
| R07.operation.consent | `consent === 'each-operation'` | invalid-operation | 825 | #11 | consent |
| GAP.operation.artifact-or-redirects | artifact か redirect-origins がある | （未写像） | 819-824 | #12 | — |
| GAP.origin.punycode | origin のホストに `xn--` ラベルがある | （未写像） | 236-239 | #13 | — |
| R07.operation.endpoint | validEndpoint(endpoint, lan=true) は次のどれか。A1 `{origin, browser-action}`。A2 `{browser-action, recipient:'user-selected-app'}`。A3 `{browser-action, recipient:'browser-selected-push-provider'}` で、browser-action は push の 3 値のどれか。A4 `{origin, method, path}` で、method は GET／HEAD／POST／PUT／PATCH／DELETE、path は validEndpointPath。いずれの場合も origin は validOrigin で、予約アドレス（IPv4 の第 1 オクテットが 224 以上）は不可 | invalid-operation | 818, 407-441, 236-239, 314-323 | #14、4 択の or と予約アドレスの否定の and | — |
| R07.internal-address | 宛先ホスト（origin）が loopback、private、link-local、cgnat、unspecified、lan-name のどれか | `{field:'operations', error:'internal-address-requires-lan-scope', selector}` | 829-833, 111-134 | #15、stop-subject | — |

### R08–R09（operation の内容）

| ID | 規則 | 期待診断 | src | 写像 | vector |
|---|---|---|---|---|---|
| R08.disclosure | clientDisclosureProblems の結果が空でなければ、details にそれを入れる（短絡しない） | `{field:'operations', error:'invalid-disclosure', selector, details:[…]}` | 834-837 | #16、`armd.delegate` → admit-client-runtime-disclosure | missing-disclosure |
| R08.disclosure.missing | disclosure が record でない | details `['missing-disclosure']`（これだけ） | 169 | disclosure #0、stop-subject | missing-disclosure |
| R08.disclosure.keys | キーの閉集合は条件で変わる。withdrawal は frequency が one-time 以外なら必須、one-time なら任意。special-care-kinds は special-care が true のときだけ。country-name と foreign-info-url は国外（pending でなく country が JP 以外）のときだけ。note と countryStatus は任意。confirmCondition は pending のときだけ | `invalid-disclosure-keys` | 170-179 | #1 | — |
| R08.disclosure.note | note があれば plainWords(200) | `invalid-note` | 182 | #2 | — |
| R08.disclosure.note-pending | pending なら note は plainWords(200)。#2 と重なると `invalid-note` が 2 回出る | `invalid-note` | 183 | #3 | — |
| R08.disclosure.recipient | plainWords(120) | `invalid-recipient` | 184 | #4 | — |
| R08.disclosure.country-status | countryStatus があれば pending か confirmed | `invalid-country-status` | 185 | #5 | — |
| R08.disclosure.country-pending | pending なら country は null | `invalid-country` | 188 | #6 | — |
| R08.disclosure.confirm-condition | pending なら confirmCondition は plainWords(200) | `invalid-confirm-condition` | 189 | #7 | — |
| R08.disclosure.country | pending でなければ `^[A-Z]{2}$` | `invalid-country` | 190 | #8 | — |
| R08.disclosure.data | plainList(80)：1–32 件、重複なし | `invalid-data` | 191 | #9 | — |
| R08.disclosure.special-care | boolean | `invalid-special-care` | 192 | #10 | — |
| R08.disclosure.special-care-kinds | special-care が true なら plainList(60) | `invalid-special-care-kinds` | 193 | #11 | — |
| R08.disclosure.purpose | plainWords(120) | `invalid-purpose` | 194 | #12 | — |
| R08.disclosure.frequency | one-time か continuous | `invalid-frequency` | 195 | #13 | — |
| R08.disclosure.withdrawal | 必須の場合（R08.disclosure.keys）は plainWords(120) | `invalid-withdrawal` | 196 | #14 | — |
| R08.disclosure.country-name | 国外なら plainWords(60) | `invalid-country-name` | 198 | #15 | — |
| R08.disclosure.foreign-info-url | 国外なら validHttpsUrl | `invalid-foreign-info-url` | 199, 163-166 | **GAP.disclosure.foreign-info-url**（#16） | — |
| R08.duplicate-operation | selector が先に出た operation と重複する（ここまで到達した operation だけを数える） | `{field:'operations', error:'duplicate-operation'}`（**selector なし**） | 845-846 | operation #17。`armd.accumulate`（selectors）で INTERSECTS | duplicate |
| R08.capability-not-requested | capability が requestedCapabilities に含まれない | `{…, error:'capability-not-requested', selector}` | 847-849 | #18 | unrequested |
| R08.service-origin-is-app-origin | endpoint.origin がアプリ origin のどれかと一致する | `{…, error:'service-origin-is-app-origin', selector}` | 850-854 | #19 | same-origin |
| R08.redirect-origin-is-app-origin | redirect origin がアプリ origin を許す（一致するものごとに 1 件） | `{…, error:'redirect-origin-is-app-origin', selector}` | 855-859 | GAP.operation.artifact-or-redirects で先に止まる | — |
| R09.redirects | redirect があり、endpoint が GET／HEAD・固定 query でない | `redirects-require-read-only-fixed-query` | 860-863 | 同上 | — |
| R09.browser-http-options | browser-action、libp2p、nearby に artifact か redirect がある | `browser-operation-has-http-options` | 864-867 | 同上 | — |
| R09.body | body の宣言が不正（最初の 1 件）。host-local body で storage がない | `body-declaration-requires-http-endpoint`、`invalid-body-declaration`、`bytes-limit-over-global-cap`、`invalid-content-type`、`invalid-timeout`、`host-local-body-requires-storage` | 868-875, 962-978 | **GAP.operation.body**（#20） | — |
| R09.artifact | artifact があり、endpoint が GET／HEAD・固定 query でない | `artifact-requires-read-only-fixed-query` | 876-878 | GAP.operation.artifact-or-redirects | — |
| R09.generic-network-capability | capability が `'net/http-post'` | `{…, error:'generic-network-capability', selector}` | 880-882 | #21 | — |
| R09.update-set | https 更新操作が 2 件以上あり、package、鍵、platform が一致しない | `{field:'operations', error:'update-operations-disagree'}` | 884-885, 2558-2566 | GAP.transport（https）で先に止まる | — |

### 補助定義（写像に使う正規表現）

- NAME `^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$`（src:1）。ENTRY（src:2）。ORIGIN（src:3）。
- validOrigin（src:236-239）は、ORIGIN に一致し、かつ `new URL(v).origin === v` であること。
  ORIGIN に一致する文字列でこの等式が崩れるのは次の 3 つだけなので、regex で写しています。
  1. 既定ポート `:443`
  2. 最後のラベルが数字（WHATWG の IPv4 解釈）。ただし正規化済みの 4 つ組なら崩れない
  3. punycode（`xn--`）。これは GAP にしています
- clientAddressScope（src:111-125）。予約は IPv4 の第 1 オクテットが 224 以上。内部は 0/8、127/8、
  10/8、172.16/12、192.168/16、169.254/16、100.64/10 と、localhost・`.localhost`・`.local`・`.home.arpa`・`.internal`。
- plainWords／plainList（src:155-162）は値の JSON 表現に regex を当てて写しています。
  JSON 化すると制御文字と孤立サロゲートはエスケープになり、それを拒否します。
  1 単位を 1 UTF-16 コード単位として数えるので、`.length` と一致します。

## 評価器契約（Arm D が OSDK の外に置く部分）

`verify.mts` は `@osdk/maker` で `ontology.mts` を IR にコンパイルし、IR の
`actionTypeLevelValidation.rules` だけを解釈します。OSDK の condition 自体には順序、反復、委譲の
意味論がありません。そのため、次の type class を規則に付けて表しています（diff.md の「表現不能」1–6）。

| type class | 意味 |
|---|---|
| `armd.projection`（パラメータ） | `{source, path, as}`。source は subject（評価中の JSON）、config（requested／origins）、acc（累積）、computed（selector）のどれか。as は次の 9 種類のどれか<br>・`type`：absent／null／boolean／integer／number／string／array／object<br>・`string`、`number`、`boolean`：その型の値か null<br>・`json`：`JSON.stringify` の結果<br>・`keys`：整列したキーをそれぞれ JSON 化し、`;` で終端したもの<br>・`items`：配列の各要素を JSON 化し、`\n` で終端したもの<br>・`list`：配列のうち文字列の要素<br>・`selector` |
| `armd.kind` | `check`：条件が偽なら failureMessage の診断を出す<br>`detail`：条件が偽なら failureMessage のコードを details に足す<br>`gap`：条件が偽なら unrepresented として、その subject の評価を止める<br>`each`／`delegate`：条件は適用条件。真のときだけ実行する |
| `armd.on-fail` | `continue`、`stop-subject`（同じ subject の残りの規則を省く）、`stop-all`（その診断だけを返す） |
| `armd.each` | `{action, path}`。path の配列の要素を、入力順に action で評価する |
| `armd.delegate` | `{action, path}`。path の値を action で評価する。集めた details が空でなければ、`$details` に入れて診断を出す |
| `armd.accumulate` | `{acc, param}`。条件を評価した後で、param の値を acc に追加する（重複検査） |

比較演算の扱いは次のとおりです。

- `EQUALS`：厳密等価。null は何とも等しくない
- `GREATER_THAN_EQUALS`／`LESS_THAN_EQUALS`：両辺が数値のときだけ評価する
- `INTERSECTS`：スカラーは 1 要素の集合として扱う。null は空集合
- regex：文字列以外の値には常に偽
