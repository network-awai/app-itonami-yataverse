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
