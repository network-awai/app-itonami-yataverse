# 差分: 規則台帳案 ↔ AwaiSpec 契約 ↔ ソース

**台帳固定前の下書き。** AwaiSpec の規則台帳固定と意味論承認の前に作ったので、レビューは保留です。
規則 ID は rules.md と共通です。

## 1. 表現不能（OSDK の condition に写せない規則）

ここに挙げた規則は、OSDK の condition では表せません。`ontology.mts` には条件として入れず、
type class の注記にとどめました。注記の解釈は `verify.mts` が担います（rules.md の「評価器契約」）。
解釈が正しいかどうかは、AwaiSpec の承認を受ける必要があります。

| # | 規則 | 表現できない理由 | 下書きでの扱い |
|---|---|---|---|
| 1 | X01 順序 | OSDK の action validation は、失敗した規則を集めるだけで、出力の順序を定めない | IR の規則の並び（"0".."n"）を順序とみなす |
| 2 | X02 短絡（stop-subject、stop-all） | OSDK の condition には「この失敗の後は評価しない」という意味がない | `armd.on-fail` を付ける |
| 3 | R03.each-worker、R06.each-operation（入力順の反復） | 1 つの action は 1 つの subject しか評価しない。配列の要素ごとに action を呼ぶ仕組みがない | `armd.each` を付ける |
| 4 | R08.disclosure（details への集約） | 別の action の失敗を集め、1 件の診断の配列フィールドにまとめる仕組みがない | `armd.delegate` を付ける。failureMessage の `$details` に入れる |
| 5 | R03.duplicate-worker-id、R08.duplicate-operation | 要素をまたぐ状態（先に見た id や selector の集合）を持てない。ほかの要素を参照する形の condition もない | `armd.accumulate` で集合を作り、パラメータとして渡す。比較は INTERSECTS |
| 6 | selector（`JSON.stringify([capability, service, operation])`） | 文字列の連結や JSON 化を表す値の種類がない | `computed` 射影として評価器が組み立てる |
| 7 | R08.disclosure.foreign-info-url（validHttpsUrl：`new URL(v).href === v`） | URL を正規化した結果との一致は regex で書けない（パーセントエンコード、パス正規化、IDNA） | GAP.disclosure.foreign-info-url |
| 8 | validOrigin の IDNA（`xn--` ラベル） | punycode の復号と検証は regex で書けない | GAP.origin.punycode。ほかの非正規化（`:443`、数字で終わるホスト）は regex で写した |
| 9 | R09.update-set（update-operations-disagree） | 全 operation にわたる集合の一致（package、鍵の canonical 形、platform）は condition で書けない | GAP.transport（https）の後ろにあるので、到達しない |
| 10 | X04 副作用なし | validation の性質で、condition の規則ではない。また action の addObjectRule は、適用すれば書き込みになる | verify.mts が、凍結した入力の前後一致を確認する。addObjectRule は評価しない |

## 2. 未写像（下書きの範囲外。OSDK では原理上表現できる見込み）

次の分岐はまだ写していません。入力がここに達すると、Arm D は `unrepresented` を返します。
allow にも refuse にもしないので、評価の誤りとしては表に出ません。公開 vector 13 件は、どれもここには達しません。

| GAP 規則 | 対象の分岐と診断 |
|---|---|
| GAP.host-local（R04） | clientHostLocalProblems の全コード：invalid-host-local-keys、invalid-host-local-schema、invalid-app-id、invalid-calls、storage-calls-need-storage-and-stores、invalid-storage、storage-must-be-device-only-excluded-encrypted-erasable、limit-over-global-cap、invalid-stores、invalid-keys、device-save-needs-save、invalid-save、octet-stream-needs-extensions、save-extension-not-allowed、save-type-not-allowed、device-open-link-needs-links、invalid-links、internal-address-requires-lan-scope |
| GAP.transport（R06） | ssh（sshOperationProblem）、https 更新（appUpdateOperationProblem と update-operations-disagree）、native-process（agentOperationProblem）、libp2p と nearby の endpoint 形 |
| GAP.scope-lan（R07） | lan での内部宛先の許可、lan-scope-requires-internal-addresses |
| GAP.endpoint.path-params-or-routes | path-params の制約（validPathParams）、routes（validEndpointRoute と canonical 形の重複）、generic 判定のうち path-params の免除 |
| GAP.operation.artifact-or-redirects | validArtifactDeclaration、redirect-origins の形、redirect-origin-is-app-origin、redirects-require-read-only-fixed-query、browser-operation-has-http-options、artifact-requires-read-only-fixed-query |
| GAP.operation.body（R09） | body-declaration-requires-http-endpoint、invalid-body-declaration、bytes-limit-over-global-cap、invalid-content-type、invalid-timeout、host-local-body-requires-storage |

GAP 規則は保守的に置いています。例えば `transport` キーがあれば、値が何であっても GAP になります。
実装では未知の transport は invalid-operation になるので、そこでも unrepresented が出ます。

## 3. AwaiSpec 索引 v0.1（R01–R09）とソースの差・曖昧

| ID | 差 |
|---|---|
| I-01 R03 | 索引の「ID重複」は、ソースでは**有効な worker の id 同士**だけを比べる。invalid-worker になった要素の id は集合に入らない（src:752-759） |
| I-02 R04 | clientHostLocalProblems は、キーが不正なら `invalid-host-local-keys` だけを返して止まる（src:909）。索引はこの短絡に触れていない |
| I-03 R06 | 専用 transport の診断に selector が付くのは、service が NAME のときだけ（src:791 ほか）。索引には書かれていない |
| I-04 R07 | endpoint の形の検査は lan=true で行う（内部宛先を許す、src:818）。そのため、予約アドレス（IPv4 の 224 以上、IPv6 の予約域）は internal-address-requires-lan-scope ではなく invalid-operation になる。索引は「非 LAN の内部宛先」だけを挙げている |
| I-05 R08 | `duplicate-operation` には selector が付かない（src:845）。公開 vector の duplicate はこれと一致する。索引は付くかどうかを書いていない |
| I-06 R08 | `redirect-origin-is-app-origin` は、アプリ origin を許す redirect origin ごとに 1 件出る（src:855-859）。重複は畳まない |
| I-07 R08 | duplicate 判定の集合に入るのは、invalid-operation、internal-address、generic、transport、scope で止まらなかった operation の selector だけ（src:845-846） |
| I-08 R09 | ソースの body 診断には `bytes-limit-over-global-cap`（src:971）があるが、索引の R09 にはない。body の診断は最初の 1 件だけ（`return`） |
| I-09 R08／doc | disclosure で、note が不正かつ pending のときは `invalid-note` が 2 回出る（src:182-183）。索引にも仕様にも書かれていない |
| I-10 全体 | 索引の末尾には「補助規則と期待診断の平文化は残件」とある。この下書きの補助規則（rules.md の「補助定義」）は、ソースから起こした案にすぎない |

## 4. 共通契約（AWAI-4320 c1c9afbf）・仕様とソースの差・曖昧・未定義の分岐

| ID | 種別 | 内容 |
|---|---|---|
| D-01 | 差 | 依頼文の `docs/client-runtime.md` は、この commit ではリポジトリ直下にない。正本は `lib/kotoba.wasmWebcomponent/docs/client-runtime.md`（sha256 `028d3d12…774e`）。どのファイルを指すのか、AwaiSpec に確定してほしい |
| D-02 | 差 | 共通契約は「C/D は Python 3 を推奨」としている。しかし Arm D は @osdk/maker（TypeScript）で書く指定なので、この評価器は Node（.mts）になった。言語を事前登録するときに整合を取る必要がある。Python で書くなら、整数の精度（JS の double と Python の int の違い）と regex の方言が変わる |
| D-03 | 曖昧 | OSDK／Foundry の regex condition の方言は、ECMAScript と同じだとは保証されていない。この下書きは次の ECMAScript 固有の記法に依存している：後読み、`[^]`、`\s` の範囲、フラグなしでの UTF-16 コード単位の扱い。Foundry 上で実行したときの等価性は未確認 |
| D-04 | 曖昧 | `INTERSECTS` は本来リスト同士の比較。スカラーとリストを比べたときに「所属」とみなすのは、この評価器の取り決め |
| D-05 | 未定義 | config がないとき、実装では appOrigins の既定値が `globalThis.location?.origin` になる（Node では undefined）。Arm D は origins がなければ空集合として扱う。共通契約は「欠落 config の扱いは評価器契約で固定」としているが、まだ値が決まっていない |
| D-06 | 差 | 実装は appOrigins に単一の文字列も受け付ける（src:728）。Arm D の `list` 射影は、配列でなければ空集合にする。config.origins が文字列だと結果が変わる（公開 vector は配列なので影響しない） |
| D-07 | 未定義 | JSON 構文エラー、BOM、重複キーへの応答（どの診断を出すか、例外にするか）は、共通契約で未固定。verify.mts は vector ファイルについて検査し、違反があれば終了する |
| D-08 | 曖昧 | safe integer の境界は「JS を再現」と決まっている。`9007199254740993` は JSON.parse で `9007199254740992` に丸められてから拒否される。`1.0` は整数として受理される。どちらも JSON.parse の挙動に依存する |
| D-09 | 差 | 仕様（doc:68）の note の条件は「制御文字なし」だけ。実装（src:155-160）は、加えて bidi 制御、ゼロ幅文字、U+2028–202E、U+2066–2069、BOM、孤立サロゲートも拒否し、前後の空白も認めない |
| D-10 | 差 | 次の規則は実装にだけあり、仕様の段落にない：schema の値、entry の文法、workers（R03）、push provider の endpoint（A3）、countryStatus pending（AWAI-3883）、`net/http-post`、selector の JSON 形、disclosure の閉じたキー集合（invalid-disclosure-keys） |
| D-11 | 差 | 仕様（doc:103）は generic を「名前によらず」形で拒否するとしている。実装は加えて、名前による `generic-network-capability` も残している（src:879-882） |
| D-12 | 未定義 | 仕様（doc:42-46）は「ユーザーデータを扱うアプリは restricted-wasm-v1 必須」としている。しかし validator はこれを検査しない（入力に判断材料がない）。契約外なので Arm D にも入れていない |
| D-13 | 曖昧 | A2 と A3 は同じキー集合を持ち、recipient の値で区別される。A2 の browser-action は NAME なら何でもよいが、A3 は push の 3 値に限られる。仕様（doc:188-191）は A2 だけを記述している |

## 5. 公開 vector で確かめた範囲

公開 vector 13 件で、Arm D は expected と 13/13 一致しました。参照実装（固定 SHA）とも 13/13 一致です。
各 vector を拒否した規則は次のとおりです。

| vector | 拒否した規則 |
|---|---|
| invalid-shape | R01.shape |
| missing | R02.keys と R06.operations |
| unknown | R02.keys |
| schema | R02.schema |
| version-over | R05.local-state |
| consent | R07.operation.consent |
| duplicate | R08.duplicate-operation |
| unrequested | R08.capability-not-requested |
| same-origin | R08.service-origin-is-app-origin |
| missing-disclosure | R08.disclosure.missing |

allow の 3 件（local、declared、version-max）は、R07.operation.endpoint の A4、disclosure の国内・one-time の経路、
safe integer の上限を通ります。

それ以外の規則（R02.target／profile／entry、R03、R06.generic-*、R07.scope、R07.operation の名前・カテゴリ・
endpoint の否定側、R07.internal-address、disclosure の大半の細目、R09.generic-network-capability）は、
公開 vector では一度も失敗していません。これらの正しさは未検証です。共通契約に従い、隠し入力と派生 oracle は作っていません。
