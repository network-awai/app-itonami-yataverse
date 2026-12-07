# 7735HS の Android モジュール管理

[ontology.mts](ontology.mts) は型と Action の正本。[catalog.mts](catalog.mts) には
SystemUI PIN RRO の既存 SystemUI ビルドでの実機記録、7735HS が採用する
SetupWizard と Launcher3QuickStep、未採用の Trebuchet を出典付きで記録する。
SystemUI PIN RRO の 7735HS 実機検証はこれから行う。開発時の APK 更新条件と
製品の A/B OTA 条件を各モジュールから照会できる。

`request-module-validation` は既存のモジュールを参照し、対象の
`validationScope` が `isolated` の場合に検証依頼を記録する。
検証依頼からビルドや NVMe 書き込み、OTA 公開を起動する実行器は未接続。
例のローカル API では、依頼はプロセスのメモリに保持する。

## Java で照会と Action を試す

リポジトリのルートで実行する。Java 17 以上と Maven が必要。

```sh
pnpm osdk:compile:check android-module-control
mkdir -p .agent-output/module-java/classes
mvn -q -f examples/android-module-control/java/pom.xml \
  -DoutputDirectory="$PWD/.agent-output/module-java" dependency:copy-dependencies
javac --release 17 -cp .agent-output/module-java/json-20250517.jar \
  -d .agent-output/module-java/classes \
  examples/android-module-control/java/src/main/java/network/awai/osdk/AndroidModuleControl.java
export ANDROID_MODULE_JAVA_CLASSPATH="$PWD/.agent-output/module-java/classes:$PWD/.agent-output/module-java/json-20250517.jar"
node --test test/osdk/android-module-control.test.mts
```

Java クライアントは認証付きの Foundry Ontology API v2 互換のループバック
エンドポイントで検証した。Palantir Developer Console で生成する Java OSDK を
使う場合は、対象の Ontology に型と Action を登録し、SDK の Maven group ID、
artifact、version と OAuth のスコープを設定する。生成されたクライアントで
同じモジュール照会、許可・拒否、依頼の読み戻しを確認する。
[Palantir Java OSDK](https://www.palantir.com/docs/foundry/ontology-sdk/java-osdk)

## Awai and Itonami products

`AwaiProduct` records stable product IDs and their autonomy,
responsibilities, and current or proposed Android identities.
`AwaiProductRelationship` links each product to the platform, runtime, or
distribution role with typed subject and destination links. These are product
classification facts. The existing isolated module validation Action has no
product mutation, Android launch, or install operation.

Use the Java command `product awai-launcher` to inspect a product. The existing
`network.awai.store` APK is currently labelled Itonami Store; the record lists
it as a proposed Awai Store binding. The separate Itonami Store package identity
is undecided. AWAI-4247 tracks the owner decision and implementation mapping.

## 製品の設計参照

`AwaiProductReference` は `AwaiProduct` と `AwaiDesignReference` を結び、
対応する設計範囲、Awai 側の製品境界、未検証項目を記録する。各参照先に一次資料を
付けた。リンクの意味は `conceptual-reference` で、コードの取り込み、互換性、
実行権限はこの記録の対象外。

- Awai Launcher → Orca。エージェントやアプリの起動と作業領域の切り替え。
- Murakumo → Ollama。推論コアと API、モデルのロード・アンロードと取得。
  Murakumo は端末内で推論し、インターネット経由のモデル配布は Murakumo Net が担う。
- Manimani → OpenAI Dots。OS のライフサイクルと明示的な同意で制御する常駐エージェント。
- Itonami → Codex。Bot の実行を支えるエージェントハーネス。Bot の profile、wallet、
  DID と自律経済は Itonami の責務。

## Manimani と Itonami の Android 画面機能

`AndroidScreenCapability` と `AndroidScreenCapabilityBinding` に、
3つの機能案と製品ごとの役割を記録する。Manimani は依頼と本人への確認、
Itonami は許可された依頼の仲介と監査、Awai OS は権限・対象・停止の強制を担う。

| 参照機能 | Android での構成案 | 利用者が制御する範囲 |
| --- | --- | --- |
| Appshots | MediaProjection で選択したウィンドウを1回取得し、アプリ・ウィンドウ・プロファイルの出所を添えてプレビュー | 取得と添付を自分で確定。保存と外部送信には別の同意 |
| Computer History | 対象を選んで保存・検索する、端末内のアプリ専用履歴 | 既定は無効。アプリ、データ種別、保持期限、停止と削除を選択 |
| Computer Use | AccessibilityService を OS が仲介し、許可範囲の UI を観察・操作 | 本人がタスクと期限を選び、入力は操作ごとに承認。対象外や停止・撤回後は拒否 |

保護画面と対象外プロファイルを除外し、画面情報のアップロードは既定で無効。
既存の Itonami Screen Tools には明示同意付きの録画と限定ナビゲーションがある。
単発添付、履歴、一般 UI 操作の 7735HS 受け入れは未実施。このローカル API は
設計レコードを読み出し、画面取得データや操作要求を扱わない。
[設計の追跡 — AWAI-4250](https://linear.app/kotobalabs/issue/AWAI-4250)

## 7735HS の Android 統合デバッグ・QA

`AwaiProduct` の正式製品名と、`AwaiAndroidApp` の Android パッケージ・実装状態を
型付きで結ぶ。Itonami の正式表記は **Itonami**、Android アプリの package は
`network.itonami.app`。独立 Manimani の package は未決定。`AwaiTerm` は
App、Itonami、ビルド収録、遅延ロード、Android IPC の同一署名、
独立 Android APK の用語を定義する。

`AndroidIntegrationQaItem` の `unverified` と `acceptance` は未検証項目と受入条件。
既存記録はリンク `evidence` から `AndroidIntegrationQaEvidence` を照会し、
出典、対象リビジョンや成果物、確認範囲、その限界を読み出す。
デバッグ・QA の対象は #623 の収録、Itonami 会話の遅延ロード、
Murakumo IPC の署名、Manimani 別 APK の4件。旧開発機の試験は
署名済み製品版の実機受入に加えない。
