# 規則台帳案: Arm D（Awai client runtime）

**台帳固定前の下書き。** AwaiSpec の規則台帳固定と意味論承認より前に作った参照用の案です。
規則 ID は AwaiSpec の R01–R09 レビュー索引 v0.1 に合わせています。
AwaiSpec の判断 4 点（msg_31b7b6fa6ce9、msg_a449d3c66e4d）を反映済みです。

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
| 型制約と述語 | `ontology.mts` → `osdk-ir.json` | @osdk/maker の Object 型 4 つと Action 4 つ。Action の action-level validation 1 件が述語 1 つ（`armd.predicate` = 規則 ID または `reach.<葉>`）。条件は OSDK の true／and／or／not／comparison／regex で、regex は ECMAScript（フラグなし） |
| 評価意味論 | `eval-ir.v1.mts` → `eval-ir.v1.json`（`awai.arm-d.eval-ir.v1`） | 版付きの宣言的評価 IR。入力の束縛、手順の順序（配列順）、短絡、反復、委譲、蓄積、selector 算出、判定を型付きで宣言する。型制約とは独立 |

OSDK の書込み Action（addObjectRule）は一度も適用しません。

この IR で計算した結果は、Foundry ネイティブ条件の実行証跡ではありません。

## 評価 IR の意味論（eval-ir.v1）

| 要素 | 宣言 | 意味 |
|---|---|---|
| 順序 | `subjects.<名>.steps` の配列順 | 手順は配列の順に評価する。番号文字列のソートには頼らない。`each` は入力配列の順に要素を評価する |
| 短絡 | `onFalse.shortCircuit` | `none`：続ける<br>`current-element`：現在の要素（root では記述子全体）の残りの手順を省く<br>`whole-evaluation`：評価全体を止め、そこまでの診断を返す |
| 反復 | `kind: each` | `predicate` が成り立つときだけ、`path` の配列を `subject` で入力順に評価する。出た診断は親の診断列のその位置に入る |
| 委譲 | `kind: delegate` | `path` の値を `subject` で評価する。得られた `detail` を手順順に `details` に入れる。空でなければ、`projection.emit` の診断として 1 件出す |
| 蓄積 | `check.accumulator` | 述語を評価（集合と照合）した**後**に、`value` を集合 `name` に追加する（`update: after-check`）。集合の有効範囲は 1 回の評価 |
| selector | `selector` | `JSON.stringify([capability, service, operation])`（js:691-693） |
| 未写像 | `kind: unrepresented` | 述語が偽なら、その分岐の葉に到達したとみなす。判定は allow でも refuse でもなく `unrepresented`。現在の要素はそこで止まる |
| 入口 | `input.bytes`、`input.config` | 入力 bytes は UTF-8、BOM なし、重複キーなし。config は requested と origins の両キーを明示し、origins は配列。違反は共通入口で拒否し、空配列には読み替えない。拒否の診断は全 arm 共通仕様の確定待ち（diagnostic: null） |
| 副作用 | `sideEffects` | 外部評価器が観測する。OSDK の書込み Action は適用しない |

## 横断規則

| ID | 規則 | 根拠 | IR での表し方 |
|---|---|---|---|
| X01 順序 | 診断の出る順序は次のとおり：ルートの手順順 → workers の入力順 → ルートの残り → operations の入力順。operation の中は手順順、details は disclosure の手順順 | js:726-886、索引 R02, R03, R06 | `steps` の配列順と `each`（input-order） |
| X02 短絡 | R01 は評価全体を止める。worker、operation、disclosure は、表の「短絡」列が current-element の規則で現在の要素を止める。ルートの診断は累積する | js:730, 752-756, 785-833, 169 | `onFalse.shortCircuit` |
| X03 既定拒否 | 診断が空なら allow、空でなければ refuse。未写像の葉に到達したら unrepresented（allow にしない） | 共通境界（コメント c1c9afbf） | `verdict` |
| X04 副作用なし | 入力も config も変更しない。ネットワーク、ストレージ、Worker にアクセスしない | js:726-886 は純粋。AwaiSpec の監視ではアクセス 0 件 | `sideEffects`。確認用の verify.mts は、凍結した入力が評価の前後で変わらないことを見る |
| X05 入口 | bytes と config は共通入口で検査する。拒否の診断は保留 | 共通境界、AwaiSpec 追補 | `input` |

## 規則と葉

列の読み方：

- 「順」：IR での位置（`<subject>#<手順番号>`）。未写像の葉では、IR で到達を判定する位置
- 「契約順」：実装で評価される位置（js 行）
- 「外/委」：診断の出どころ
  - 外 = 外側の診断。形が合わないと、まとめて `invalid-operation` などになる
  - 委 = 委譲した検査のコードがそのまま出る
- 「状態」：写像済み／**unrepresented**／shadowed
- 「vector」：その規則で拒否される公開 vector

### ルート（descriptor）と workers

| ID | 正本 | 期待診断 | 順 | 契約順 | 外/委 | 状態 | vector |
|---|---|---|---|---|---|---|---|
| R01.shape | （正本に段落なし。D-10） | `{field:'client-runtime', error:'invalid-shape'}` のみ（全体短絡） | descriptor#1 | js:730 | 外 | 写像済み | invalid-shape |
| R02.keys | （段落なし） | `{field:'client-runtime', error:'invalid-keys'}` | descriptor#2 | js:731-735 | 外 | 写像済み | missing, unknown |
| R02.schema | （段落なし。スキーマ名だけが契約にある） | `{field:'schema', error:'invalid-schema'}` | #3 | js:736-738 | 外 | 写像済み | schema |
| R02.target | client-runtime.md:205-206 | `{field:'target', error:'invalid-target'}` | #4 | js:741, 1874 | 外 | 写像済み | — |
| R02.profile | client-runtime.md:40-50 | `{field:'profile', error:'invalid-profile'}` | #5 | js:742-744 | 外 | 写像済み | — |
| R02.entry | （段落なし） | `{field:'entry', error:'invalid-entry'}` | #6 | js:745, 225-234 | 外 | 写像済み | — |
| R03.workers | （段落なし） | `{field:'workers', error:'invalid-workers'}` | #7 | js:747-749 | 外 | 写像済み | — |
| R03.each-worker | — | （反復。配列のときだけ） | #8 | js:750-761 | — | 写像済み | — |
| R03.worker | — | `{field:'workers', error:'invalid-worker'}`、要素短絡 | worker#1 | js:752-756 | 外 | 写像済み | — |
| R03.duplicate-worker-id | — | `{field:'workers', error:'duplicate-worker-id'}`。照合後に id を蓄積する | worker#2 | js:758-759 | 外 | 写像済み | — |
| R04.host-local.* | client-runtime.md:132-145 | `{field:'host-local', error:<code>}`。clientHostLocalProblems の順序を保つ | descriptor#9 | js:766-768, 907-958 | 委 | **unrepresented** | — |
| R05.local-state | client-runtime.md:13-19 | `{field:'local-state', error:'invalid-local-state'}` | #10 | js:770-777 | 外 | 写像済み | version-over |
| R06.operations | client-runtime.md:21-23 | `{field:'operations', error:'invalid-operations'}` | #11 | js:779-780 | 外 | 写像済み | missing |
| R06.each-operation | — | （反復） | #12 | js:784-882 | — | 写像済み | — |
| R09.update-set | （段落なし） | `{field:'operations', error:'update-operations-disagree'}`（ループ後に 1 件） | — | js:884-885, 2558-2565 | 外 | **shadowed**（R06.transport.https-update で先に止まる） | — |

R04.host-local.* の葉は、次のコードを `js:` の行順に返します。

| 行 | コード |
|---|---|
| 909 | `invalid-host-local-keys`（これを返したらほかは出さない） |
| 911 | `invalid-host-local-schema` |
| 912 | `invalid-app-id` |
| 915 | `invalid-calls` |
| 917 | `storage-calls-need-storage-and-stores` |
| 920, 925 | `invalid-storage` |
| 921 | `storage-must-be-device-only-excluded-encrypted-erasable` |
| 923, 941, 952 | `limit-over-global-cap` |
| 928 | `invalid-stores` |
| 931 | `invalid-keys` |
| 932 | `device-save-needs-save` |
| 936, 943 | `invalid-save` |
| 937 | `octet-stream-needs-extensions` |
| 940 | `save-extension-not-allowed` |
| 944 | `save-type-not-allowed` |
| 946 | `device-open-link-needs-links` |
| 951, 954 | `invalid-links` |
| 955 | `internal-address-requires-lan-scope` |

### operation（operations の各要素）

| ID | 正本 | 期待診断 | 順 | 契約順 | 外/委 | 状態 | vector |
|---|---|---|---|---|---|---|---|
| R06.generic-origin | client-runtime.md:102-103 | `{field:'operations', error:'generic-network-endpoint'}`（selector なし）、要素短絡 | operation#1 | js:785-788, 445 | 外 | 写像済み | — |
| R07.endpoint.path-params | client-runtime.md:152-154 | generic 判定の免除（js:446-450）。形が不正なら外側の `invalid-operation` | #2 | js:785, 279-283, 426, 446-450 | 外 | **unrepresented** | — |
| R07.endpoint.routes | client-runtime.md:162-164 | generic 判定（js:451）。形が不正なら外側の `invalid-operation`（validEndpointRoute、canonical の重複） | #3 | js:785, 431-437, 451, 454-478 | 外 | **unrepresented** | — |
| R06.generic-path | client-runtime.md:102-103 | `{field:'operations', error:'generic-network-endpoint'}`、要素短絡 | #4 | js:785-788, 446-450 | 外 | 写像済み | — |
| R06.transport.ssh | client-runtime.md:207-210 | sshOperationProblem の最初のコード（`ssh-requires-desktop-target`、`ssh-scope-is-per-host`、`ssh-operation-has-http-options`、**clientSshEndpointProblems の先頭コード**、`ssh-frequency-must-be-one-time`、`agent-launch-recipient-unconfirmed`）。service が NAME なら selector を付ける。要素短絡。通過すれば後続へ進む | #5 | js:789-792, 1999-2011, 1966 | 委 | **unrepresented** | — |
| R06.transport.https-update | （正本に段落なし。D-14） | appUpdateOperationProblem の最初のコード（`update-requires-desktop-target`、`update-scope-not-allowed`、`update-operation-has-page-options`、**clientAppUpdateEndpointProblems の先頭コード**、`service-origin-is-app-origin`、`update-frequency-must-be-one-time`）。selector の付け方は ssh と同じ | #6 | js:793-796, 2544-2556, 2516 | 委 | **unrepresented** | — |
| R06.transport.native-process | （正本に段落なし。D-14） | agentOperationProblem の最初のコード（`agent-requires-desktop-target`、`agent-scope-not-allowed`、`agent-operation-has-page-options`、**clientAgentEndpointProblems の先頭コード**、`agent-frequency-must-be-one-time`、`agent-recipient-unconfirmed`、`agent-data-categories-incomplete`） | #7 | js:797-800, 2804-2818, 2786 | 委 | **unrepresented** | — |
| R07.scope | client-runtime.md:91-95 | `{field:'operations', error:'invalid-scope'}`、要素短絡 | #8 | js:801-805 | 外 | 写像済み | — |
| R07.scope-lan | client-runtime.md:91-98 | lan のときの形の検査は内部宛先も許す（js:818、validEndpoint の lan 引数） | #9 | js:801, 818, 830 | 外 | **unrepresented** | — |
| R07.operation.keys | client-runtime.md:160-161 | `{field:'operations', error:'invalid-operation'}`、要素短絡 | #10 | js:806-809 | 外 | 写像済み | — |
| R07.operation.capability／service／operation | client-runtime.md:160-161 | invalid-operation | #11／#12／#13 | js:810／811／812 | 外 | 写像済み | — |
| R07.operation.data-categories | client-runtime.md:160-161 | invalid-operation | #14 | js:813-816 | 外 | 写像済み | — |
| R07.operation.consent | client-runtime.md:160-161 | invalid-operation | #15 | js:825 | 外 | 写像済み | consent |
| R09.artifact | client-runtime.md:218-231 | 形が不正なら外側の `invalid-operation`（js:819、validArtifactDeclaration）。後段では `{…, error:'artifact-requires-read-only-fixed-query', selector}`（js:876-878）と `browser-operation-has-http-options`（js:864-867） | #16 | js:819, 864-867, 876-878, 2966 | 外 | **unrepresented** | — |
| R09.redirect | client-runtime.md:174-177 | 形が不正なら外側の `invalid-operation`（js:820-824）。後段では redirect ごとに `redirect-origin-is-app-origin`（js:855-859）、`redirects-require-read-only-fixed-query`（js:860-863）、`browser-operation-has-http-options`（js:864-867） | #17 | js:820-824, 855-867 | 外 | **unrepresented** | — |
| R07.endpoint.libp2p | client-runtime.md:91-98（peer address の部分） | clientPeerEndpointProblems のコードは**出ない**。外側の `invalid-operation` だけ | #18 | js:410, 350 | 外 | **unrepresented** | — |
| R07.endpoint.nearby | （正本に段落なし。D-14） | clientNearbyEndpointProblems のコードは出ない。外側の `invalid-operation` だけ | #19 | js:411, 383 | 外 | **unrepresented** | — |
| R07.endpoint.origin | client-runtime.md:162-165 | validOrigin（js:236-239）。ORIGIN の regex、既定ポート、数字で終わるホストは写像済み | （R07.operation.endpoint の中） | js:236-239 | 外 | 写像済み（IDNA を除く） | — |
| R07.endpoint.origin.idna | client-runtime.md:162-165 | `xn--` ラベルの検査（`new URL` の IDNA） | #20 | js:236-239 | 外 | **unrepresented** | — |
| R07.operation.endpoint | client-runtime.md:162-165, 179-199 | 外側の `invalid-operation`。写像した選択肢は A1 `{origin, browser-action}`、A2 share、A3 push、A4 `{origin, method, path}`。予約アドレス（IPv4 の 224 以上）もここ | #21 | js:818, 407-438 | 外 | 写像済み（ほかの形は上の葉で止まる） | — |
| R07.internal-address | client-runtime.md:91-95 | `{…, error:'internal-address-requires-lan-scope', selector}`、要素短絡 | #22 | js:829-833 | 外 | 写像済み | — |
| R08.disclosure | client-runtime.md:54-56 | `{…, error:'invalid-disclosure', selector, details:[…]}`。details は下の disclosure 手順の順で、短絡しない | #23 | js:834-837 | 委 | 写像済み | missing-disclosure |
| R08.lan-addresses | client-runtime.md:95-96 | `{…, error:'lan-scope-requires-internal-addresses', selector}` | （#9 で到達） | js:838-844 | 外 | **unrepresented** | — |
| R08.duplicate-operation | （段落なし） | `{field:'operations', error:'duplicate-operation'}`（**selector なし**）。照合後に selector を蓄積する | #24 | js:845-846 | 外 | 写像済み | duplicate |
| R08.capability-not-requested | client-runtime.md:112-114 | `{…, error:'capability-not-requested', selector}` | #25 | js:847-849 | 外 | 写像済み | unrequested |
| R08.service-origin-is-app-origin | client-runtime.md:165 | `{…, error:'service-origin-is-app-origin', selector}` | #26 | js:850-854 | 外 | 写像済み | same-origin |
| R09.body | client-runtime.md:124-131, 146-151 | bodyDeclarationProblem の最初のコード（`body-declaration-requires-http-endpoint`、`invalid-body-declaration`、`bytes-limit-over-global-cap`、`invalid-content-type`、`invalid-timeout`）と selector。続いて `host-local-body-requires-storage` | #27 | js:868-875, 962-978 | 委 | **unrepresented** | — |
| R09.generic-network-capability | （正本は名前によらない規則。D-11） | `{…, error:'generic-network-capability', selector}` | #28 | js:880-882 | 外 | 写像済み | — |

**外側の invalid-operation と委譲診断の違い**

- 外側の invalid-operation：endpoint の形が合わないと、どの選択肢でも 1 件の `invalid-operation` にまとまります（js:818 の `validEndpoint`）。libp2p、nearby、path-params、routes、artifact、redirect の形の不正もここに含まれ、内側の検査コードは出ません。
- 委譲診断：transport の ssh、https、native-process の検査（js:789-800）は、内側の endpoint 検査の先頭コードを**そのまま**診断の error に使います。host-local（R04）と disclosure（R08）も同じく委譲です。

### disclosure（R08.disclosure の委譲先）

| ID | 正本 | detail コード | 順 | 契約順 | 状態 |
|---|---|---|---|---|---|
| R08.disclosure.missing | client-runtime.md:54-56 | `missing-disclosure`（このコードだけを出して止まる） | disclosure#1 | js:169 | 写像済み |
| R08.disclosure.keys | client-runtime.md:58-68 | `invalid-disclosure-keys` | #2 | js:170-179 | 写像済み |
| R08.disclosure.note | client-runtime.md:68 | `invalid-note` | #3 | js:182 | 写像済み |
| R08.disclosure.note-pending | （段落なし） | `invalid-note`（#3 と重なると 2 回出る） | #4 | js:183 | 写像済み |
| R08.disclosure.recipient | client-runtime.md:60 | `invalid-recipient` | #5 | js:184 | 写像済み |
| R08.disclosure.country-status | （段落なし） | `invalid-country-status` | #6 | js:185 | 写像済み |
| R08.disclosure.country-pending | （段落なし） | `invalid-country` | #7 | js:188 | 写像済み |
| R08.disclosure.confirm-condition | （段落なし） | `invalid-confirm-condition` | #8 | js:189 | 写像済み |
| R08.disclosure.country | client-runtime.md:61 | `invalid-country` | #9 | js:190 | 写像済み |
| R08.disclosure.data | client-runtime.md:63 | `invalid-data` | #10 | js:191 | 写像済み |
| R08.disclosure.special-care | client-runtime.md:64 | `invalid-special-care` | #11 | js:192 | 写像済み |
| R08.disclosure.special-care-kinds | client-runtime.md:64 | `invalid-special-care-kinds` | #12 | js:193 | 写像済み |
| R08.disclosure.purpose | client-runtime.md:65 | `invalid-purpose` | #13 | js:194 | 写像済み |
| R08.disclosure.frequency | client-runtime.md:66 | `invalid-frequency` | #14 | js:195 | 写像済み |
| R08.disclosure.withdrawal | client-runtime.md:67, 155-156 | `invalid-withdrawal` | #15 | js:196 | 写像済み |
| R08.disclosure.country-name | client-runtime.md:62 | `invalid-country-name` | #16 | js:198 | 写像済み |
| R08.disclosure.foreign-info-url | client-runtime.md:62 | `invalid-foreign-info-url`（validHttpsUrl） | #17 | js:199, 163-166 | **unrepresented** |

## 補助定義（述語に使う正規表現）

- NAME `^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$`（js:1）、ENTRY（js:2）、ORIGIN（js:3）。
- validOrigin（js:236-239）は ORIGIN に一致し、かつ `new URL(v).origin === v`。ORIGIN に一致する文字列で
  この等式が崩れるのは次の 3 つだけ。
  - 既定ポート（`:443`）
  - 最後のラベルが数字のホスト（WHATWG の IPv4 解釈）。ただし正規化済みの 4 つ組は除く
  - IDNA（R07.endpoint.origin.idna）
- clientAddressScope（js:111-125）：予約は IPv4 の第 1 オクテットが 224 以上。内部は 0/8、127/8、
  10/8、172.16/12、192.168/16、169.254/16、100.64/10 と、localhost、`.localhost`、`.local`、
  `.home.arpa`、`.internal`。
- plainWords と plainList（js:155-162）は、値の JSON 表現に対して判定する。制御文字と孤立サロゲートは
  JSON のエスケープになるので拒否する。長さは UTF-16 コード単位で 1 単位ずつ数え、`.length` と一致させる。
- 束縛の射影（`as`）は次の 9 種類。
  - `type`：absent／null／boolean／integer／number／string／array／object
  - `string`、`number`、`boolean`：その型の値。それ以外は null
  - `json`：`JSON.stringify` の結果
  - `keys`：整列したキーを 1 つずつ JSON 化し、`;` で終端したもの
  - `items`：配列の各要素を JSON 化し、`\n` で終端したもの
  - `list`：配列。配列でなければ入口で拒否済み
  - `nonempty-string-list`：空でない文字列だけを残した配列（js:728-729）
- 比較演算の扱い
  - `EQUALS`：厳密等価。null は何とも等しくない
  - `INTERSECTS`：スカラーは 1 要素の集合として扱う。null は空集合
  - `GREATER_THAN_EQUALS`／`LESS_THAN_EQUALS`：両辺が数値のときだけ評価する
  - regex：文字列以外には偽
