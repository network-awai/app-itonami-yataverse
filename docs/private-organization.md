# 法人の Private Ontology を作成し、共有し、検索する手順

AWAI-4572 · 2026-12-20 · v1 提案。対象は [Yataverse](../AGENTS.md) の信頼済みクライアント。ここでいう「作成」は、法人の管理者が、特定の閲覧範囲に対して、復旧できる最初の版と検索権限を確立すること。B2 にファイルがあるだけでは作成完了としない。

## どの仕様を使うか

| 状態 | 仕組みと信頼境界 |
| --- | --- |
| 既存の設計方針 | [Awai OS 保存契約](https://github.com/network-awai/awai-os/blob/main/docs/otehon/app-storage.md) と [Awai FS](https://github.com/network-awai/network-awai-apex/blob/main/docs/awai-fs-storage-architecture.md) では、AwaiFS/WNFS が私有領域、Kotobase が履歴・関係・索引、Yataverse がバイトの保存を担当する。[ADR 0041 D4](https://github.com/network-awai/network-awai-apex/blob/main/docs/adr/0041-yataverse-proof-of-storage-network.md) と [ADR 0048 §10](https://github.com/network-awai/network-awai-apex/blob/main/docs/adr/0048-android-key-and-approval-service.md) は暗号文だけを預ける。後者のデータ鍵の章は設計段階。 |
| 既存の別経路 | [Foundry Private OAuth CAR](foundry-ontology-v2.md#private-oauth-ontology-cars) は運用者が CAR を封印し、Worker にも復号鍵を設定する。承認済み basis CID と OAuth の subject、clientId で判定し、行・列・ブランチ等の view を適用できる。動的な法人開設機能ではない。Worker に復号を許すデータだけに使う。 |
| 今回の実装 | [クライアント](../src/osdk/private-organization.mts) と [運用CLI](../scripts/osdk/private-organization.mts) は、既に認証したホスト、専用鍵、決定済みの許可、検証対象の CAR を入力とする。暗号化と権限判定と SQL はクライアント内。既存の [Drive pack](../src/drive-packs.mts) と [B2 保存処理](../worker/src/drive-packs.mts) を使う。 |
| 追加統合が必要 | 以下の管理画面、法人資格の審査、鍵の発行・配布・復旧、dango の委任判定、WNFS の最新版ポインタ更新、Kotobase への自動反映は目標仕様。今回のバッチはこれらを代行しない。[v2 のページ単位の暗号化](snapshot-v2.md) は大規模化の移行候補。 |

## 管理者と利用者の操作順

例は架空の甲社と乙社。最初は甲社の一部門で開始する。乙社が取引先であること、同じ人が二社の代表者であること、両社が同じグループであることは、いずれも閲覧許可を生まない。

1. **法人を選ぶ**。人は Awai アカウントでサインインする。管理サービスは本人、クライアント、所属、管理委任の範囲、失効を照合する。新規なら法人の識別子と管理者の権限を検証し、既存なら同じ ID に戻す。社名変更で ID を変えない。個人の手元にある記録は当初は個人所有。対象法人を文中の社名から自動決定しない。
2. **用途と開示範囲を選ぶ**。例は「甲社の契約管理」「法務のみ」「監査目的」。原本の保管場所、保持条件、訂正権限、復旧責任者を定める。法人内でも人事と営業のように閲覧者が異なる範囲は別の RID、私有領域、鍵に分ける。各 RID に検索用の短い別名を割り当てる。別名は権限を持たない。
3. **鍵を準備する**。管理者が OS の鍵サービスで、法人・開示範囲・世代専用のデータ鍵を作成するか既存の鍵参照を選ぶ。アカウント署名鍵、bot 運用鍵、B2 アプリ鍵を流用しない。ホストは鍵参照の所属と世代、復旧手段を確認する。復旧には別の許可端末等で保護した鍵と暗号化した目録の両方が要る。鍵をチャット、Git、Linear、Worker、平文ファイルに出さない。鍵を確認できない場合も、入力の検査まで進められる。
4. **根拠を取り込む**。原本は元の権限下に残す。許可した項目だけを OSDK の型に変換し、出来事、主張、出典、根拠リンクを別の行にする。主張には確認済み・推論・未確認を区別して入れる。発生日、資料日、採録時刻を別々に記録する。出典リンクは原本の閲覧権を付与しない。初版も更新も [buildOntologySnapshot](../src/ontology.mts) で CAR を作り、元の件数、代表的な SQL 結果、basis CID、SHA-256 を固定する。
5. **保存を検証する**。ホストが publish の権限、対象組織、RID、全 ObjectType、basis、原本ダイジェスト、書込先を照合する。VALIDATE_ONLY では外部送信しない。返る照合値は実行許可を与えない。入力、許可、目的、鍵参照が変わった場合はやり直す。
6. **保存して読み戻す**。VALIDATE_AND_EXECUTE で再検証し、ランダム IV の AES-256-GCM で CAR を暗号化する。保存要求は暗号文を格納した CAR だけ。署名した受領証を既知の公開鍵で検証し、GET の SHA-256、復号後の法人・版の一致、CAR の各 CID を確認する。失敗したら旧版を保持し、候補を検索対象にしない。
7. **最新版を切り替える**。管理サービスは保存結果の packId と basis、鍵世代、受領証を私有目録に記録する。候補版の閲覧を限定して再検索し、元データの件数と根拠の結合を照合する。独立した端末からの復旧確認後に旧版を前提とする条件付き更新で最新ポインタを進める。競合時は再読して再計画する。現 CLI の到達点は候補版の受領証ファイルまで。切替は別操作。
8. **共有する**。管理者が相手の本人または bot、クライアント、利用目的、許す操作、版、型、期限を指定する。所有者の委任、担当ロール、実行環境の許可、原本の開示条件の積集合を使う。鍵の使用は信頼済みホストに閉じる。行・列限定の相手には事前に別の開示用 CAR を作る。生の復号鍵を持つ人には SQL 側の絞り込みを強制できない。
9. **横断検索する**。利用者が甲社と乙社、目的、問い合わせを選ぶ。両社で同じ目的に対する query と federate の両方が許可済みの場合にだけそれぞれを読み戻し、端末内で型付きテーブルを別名付きで公開する。明示した対象に一つでも不足があれば全体を拒否する。結果を第三者に渡す権限は別途判定する。結果を再保存するときは入力全体の閲覧条件を引き継ぐ。
10. **異動・退職・漏洩に対応する**。許可を失効させ、古いセッションとキャッシュを無効にし、新世代の鍵で再封印する。残る読者だけに新しい参照を配る。既に相手が取得した過去の平文や鍵は回収できない。事業移管時は移管元を保持し、承継対象を審査してから移管先に新しい版を作る。資格や登録の自動承継を推定しない。
11. **復旧する**。承認済みの別端末で保護された目録と対応する世代の鍵を復旧し、手順6の読戻しと手順7の検索照合を再実行する。旧版へ戻す場合も現在の許可を適用する。鍵の紛失や原本との不一致があれば、復旧未完了として残す。

## 実装の入出力と制限

| 対象 | v1 の契約 |
| --- | --- |
| 信頼する入力 | 管理ホストが認証した session と authorize(alias) の現在の許可。subject、clientId、purpose の完全一致と expiresAt（UTCミリ秒）、操作、版を検査。識別子をブラウザの自己申告から作らない。 |
| 版の識別 | org、ontologyRid、basisCid、keyRef をプロファイル名とともに順序固定の JSON 配列にし、その SHA-256 を CAR の前に置いて一緒に認証暗号化。keyRef は世代ごとに変える。鍵は非抽出の AES-GCM 256 bit CryptoKey。 |
| バイト保存 | 外側は単一 raw ブロックの CARv1。JWE ヘッダーは alg、enc、typ のみ。PUT /awai-drive/v1/packs/{暗号パックのSHA-256} → B2 の drive-packs/ 配下。GET は ID を知る誰でも可能。通信先にはサイズ・時刻・アクセスパターンが見える。平文 backend へのフォールバックなし。 |
| 保存の証拠 | [固定した鍵](../app/receipt-trust.json) で edge-gateway の署名、対象、サイズ、digest を検査。Drive の GET に加えて再度 GET し、復号と basis の再検証後に保存結果を返す。[受領証](storage-receipt-design.md) が示すのはその時点の保存と読戻し。将来の保持、Object Lock、独立レプリカは別の証明を要する。 |
| SQL | 一度に1〜8法人、1法人1版。入力は1版8 MiB以下かつ [Workerの上限](../src/osdk/snapshot-limits.mts) 以内。alias は英小文字で始まる英小文字・数字32字以内。テーブル名は alias__ObjectType。個別に許可した型だけを提供。生の facts、quads、未指定版、branch、scenario を公開しない。結果の basis は許可集合を表すローカル識別子。公開CARのCIDとしては使えない。 |
| 障害 | 許可期限、鍵、対象の読戻し、受領証のどれかが不正なら失敗。PUT 後の中断では未参照の暗号文が残り得る。再封印では別の packId ができるため自動削除しない。 |

### 運用バッチの手順

バッチは管理者の専用アカウントでのみ実行する。設定を編集できる利用者に対する認可境界にはならない。複数人向けには、信頼済みホスト側でセッション、最新の認可、鍵ハンドルを供給する。ブラウザにはこの CLI を公開しない。アプリから外部操作を行う場合は既存の承認 broker を介する。

下は架空の設定。~/.config/yataverse/private-organizations.json（所有者専用のディレクトリとファイル）を管理するのはホスト。設定に鍵本体は含めない。入力ディレクトリは所有者専用で、index.json に basisCid と sha256、その隣に対応する <basisCid>.car を置く。

```json
{
  "session": {"subject":"operator","clientId":"audit","purpose":"audit"},
  "grants": [{
    "alias":"alpha","org":"org-a","ontologyRid":"ri.awai.ontology.a",
    "basisCid":"<verified-basis>","keyRef":"org-a/legal/epoch-1",
    "subject":"operator","clientId":"audit","purpose":"audit","expiresAt":0,
    "actions":["publish"],"objectTypes":["BusinessEvent","CaseClaim","EvidenceRef","EvidenceLink"]
  }]
}
```

例は期限切れ。運用時は許可元が決定した期限と対象版を使う。検証は鍵不要。実行と検索は鍵プロバイダーが子プロセスの FD 3 に鍵参照から32バイトの base64url 値への JSON 辞書を一度だけ pipe で渡す場合に限る。コマンド行、環境変数、ファイルに鍵を置かない。ホストで非抽出鍵を直接使える場合はライブラリの key(ref) に委譲する。

```console
node scripts/osdk/private-organization.mts VALIDATE_ONLY alpha /private/input
node scripts/osdk/private-organization.mts VALIDATE_AND_EXECUTE alpha /private/input <validation>
node scripts/osdk/private-organization.mts query alpha,beta < authorized-query.sql
```

保存成功時に入力と同じディレクトリに private-<alias>-<basisCid>.json ができる。管理者が署名・保存先を確認し、候補版の query 許可に対応する packId を設定する。既存ファイルは上書きしない。乙社も同様に独立した鍵・許可を用意する。単独参照は query、複数法人の同時参照は各社に query と federate が必要。検索例は、両社で照合を許された共通参照番号がある場合に限定する。

```sql
SELECT a.referenceCode, a.eventDay AS firstDay, b.eventDay AS nextDay
FROM alpha__BusinessEvent a
JOIN beta__BusinessEvent b ON a.referenceCode = b.referenceCode
```

### 受入と運用上の残件

- [回帰テスト](../test/osdk/private-organization.test.mts) では、二社の結合、片側の失効、範囲外の型、別法人・別版、鍵の相違、破損、署名拒否を検査する。CI では合成データとメモリ上の B2 を使う。
- 実移行の判定は、原本のハッシュ一致、署名済み受領証、独立した再読、型ごとの件数、根拠リンクの全件結合、否定条件、無許可の閲覧拒否を記録する。監査には相関IDと判定だけを残す。鍵、原文、結果行、個人名、私有リンクをログに残さない。
- 退職者の再認可拒否、鍵の世代交代、別端末での目録復元は管理サービスの受入条件。単一端末での検索成功をこれらの実績に含めない。

## Awai OS での本人限定開設（AWAI-4574）

上記の運用バッチとは別に、Android の Yataverse に本人用の初版作成を実装した。手順1〜3のうち、法人の審査、端末の登録、本人専用の復旧先の確認、法人の署名は開設前に済ませる。汎用の管理画面、複数の閲覧者、二台目の端末での復旧画面、WNFS 最新版の切替はこの操作に含めない。

### 管理者による事前登録

Android の管理対象アプリ設定 `awai_ontology_v1` に JSON 文字列を配る。形式は `{organizations: Organization[], revoked: string[]}`。型と署名対象は [organization-admission.mts](../src/osdk/organization-admission.mts)、テスト専用の互換例は [回帰テスト](../test/osdk/organization-owner.test.mts) にある。テスト鍵は登録しない。公開設定を手入力で差し替える機能は持たない。

- 管理者は法人の固定 ID（org）、表示名（name）、その法人の信頼済み Ed25519 公開鍵（issuer）、本人の passkey DID（holder）、本人だけが復旧できる別の保管先の P-256 ECDH 公開座標（recovery.x と y）を確認する。復旧鍵の所持と本人への帰属は登録元で検証する。管理ポリシーの発行者が信頼の起点であり、アプリ単独では法人格や秘密鍵の所持を証明できない。
- [Kotoba dango](https://github.com/kotoba-lang/kotoba/tree/d07d66579e63bbd3f2f9668512ad8948d7278e1d/lib/kotoba.dango) の root と present を使う。単一ブロック、caveats は空、before は失効する時刻の Unix 秒。唯一の権限は `[:ontology/create "kotoba://storage/<holder>/ontology/<ownerScope>"]`。本人の私有初版の作成、当該版の本人による閲覧と復旧だけを許す。ownerScope は上記の関数で計算する。nextKey、signature（root の署名）、seal（末尾鍵の署名）と各公開鍵のバイトはパディングなし base64url で渡す。多段委任や任意の条件付き証明は未対応。
- revoked は失効したブロック CID の配列。配布済みの最新版を各通信の前後で再確認する。端末への失効情報の到着には管理プレーンの遅延がある。issuer の変更や復旧鍵の更新は別途移行・再封印が必要。旧世代の鍵は復旧を検証するまで保持する。

### 利用者の操作

Awai Home と同じ署名の Android 版 Yataverse で Private Ontology を開き、法人を選ぶ。初期データがあるときは許可済みの単一 CAR を選択する。省略時は空の Note を用意する。作成を押し、Home のアカウント確認と Kotoba broker の通信ごとの確認に応答する。復旧 ID を別の安全な保管先に残す。再度同じ法人を選び作成を押すと既存 ID を表示する。初版を上書きしない。

[開設処理](../src/osdk/organization-owner.mts) は端末側で専用 AES-256 鍵を生成し、データと復旧用目録を暗号化して二つの Drive pack に保存する。復旧用目録にはデータ鍵と対象版、パック ID、受領証を収める。復旧用は ECDH-ES+A256KW と A256GCM、端末用は Android Keystore で保護された Drive secret から用途と領域を分けて HKDF で導出した鍵で封印する。処理中のデータ鍵は信頼済み WebView のメモリに入る。両方の署名と読戻しを検証し、端末用目録を開き直して本人限定 SQL を確認した後に、Android の暗号化保管領域に排他的に登録する。途中の中止では参照のない暗号文が残り得る。

復旧ホストは同じ法人と本人の現在の許可を再確認し、信頼する控えの recoveryId と本人の非抽出 ECDH 秘密鍵ハンドルを `recover` に渡す。取得先から示された任意の ID を受け入れない。新しい保管領域での再読込と SQL 検証に成功して初めて復旧完了とする。検索は `query` と `owner__型名` を使う。他の法人、社員や bot に対する閲覧・横断権限は生成しない。

## Awai OS で初回の発行も行う場合（AWAI-4576）

管理済み端末で本人専用の法人領域を新規登録する。管理者が発行済みの dango と復旧先を配布する AWAI-4574 の手順も引き続き使える。同じ法人を二つの方式に重複登録できない。

1. Android の管理者が確認済みの法人 ID、表示名、本人の Awai Home パスキー DID、期限（Unix 秒）だけを管理設定 `awai_ontology_v1` の `registrations` に配布する。例の構造は `{"organizations":[],"revoked":[],"registrations":[{"org":"example","name":"Example","holder":"<本人の did:key>","before":<期限>}]}`。この設定が発行権限の根拠。自由入力による法人の自称、法人登記、他のサービスで使える代表権の発行は扱わない。
2. 本人が法人を選び、必要なら初版の CAR を選択して作成する。署名が一致する Home のアカウント証明と holder が一致したときだけ、[初回登録](../src/osdk/owner-enrollment.mts) が本人用 P-256 復旧鍵と、この領域に限った Ed25519 署名鍵を発行し、上記形式の dango を署名・封印する。署名秘密鍵は保存しない。自動生成した issuer は外部の法人署名として信頼しない。
3. 本人は Android の保護画面に一度だけ出る復旧コードを安全な別の場所に保管する。確認前にパックを送信しない。各通信は Kotoba broker の承認を経る。データ、復旧目録、復旧用の秘密鍵と委任を格納した包みの順に、暗号化した三つの CAR を保存する。最後の包みはランダムな 256 ビットのコードを鍵にした A256GCM JWE。発行時は信頼済み WebView のメモリで秘密鍵の書き出しと暗号化を行う。コードと復旧 ID の両方を持つ者はアプリ外で復号し得るため、管理者や bot には渡さない。
4. 署名済み受領証を検証し、保存先から三つを再取得して鍵の再取込、対象版の一致と SQL を確認した後、端末の暗号化目録に初回だけ登録する。表示された復旧 ID も保管する。途中の失敗で孤立した暗号文が残る場合がある。登録済みの場合は既存 ID を表示し、選んだファイルで上書きしない。端末間の同時新規発行を排他する共有台帳はない。
5. 別端末では同じ管理設定と本人の Home アカウントで同じ法人を選び、復旧画面で ID とコードを入力する。登録時と同じ確認を経て新しい端末鍵で目録を封印する。元のコードを再表示する機能はない。

失効時は管理設定の revoked に [invitationId](../src/osdk/owner-enrollment.mts) または dango の CID を追加する。設定の削除・変更、期限切れ、本人の変更でもアプリでの利用を拒否する。期限と表示名も登録時の値に固定するので、変更・期限到来の前に再封印を計画する。自動更新は未実装。失効は既に取得済みのコードやデータを消去しない。[テスト](../test/osdk/owner-enrollment.test.mts) は試験用の本人証明と保存先を使用する。実機での受入には登録先と署名、本人確認、管理設定、実際の保存と独立した復旧の証拠がそれぞれ必要になる。
