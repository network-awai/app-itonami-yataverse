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

## Launcher3 と SetupWizard の上流比較

`AndroidModulePolicy.maturityChecks` から、固定した上流版の挙動、Awai の
ソース差分、隔離 VM の観測、7735HS 実機の状態、次の合格条件を照会できる。
上流のリビジョンは各 `AndroidModulePolicy.upstream` にある。
比較の上流欄はソース上の仕様。上流と Awai を同じ装置で測った性能比較ではない。

- Launcher の VM 記録は #623 の Quickstep APK を組み込んだ ビルドホスト の隔離デモ。
- Launcher の現行記録は Android OS VM-first の Cuttlefish（`awai-vm-android`、ベアメタル KVM）。
  `AndroidDemoComparison` `awai-launcher-cuttlefish-vm-first` の各 `AndroidDemoCase` は
  Source・Image・VM・Distribution・Physical に分かれ、未確認の項目は `result: unverified`。
  Source は merged の [awai-os#623](https://github.com/network-awai/awai-os/pull/623)
  （`31ec38dd`）、[#1146](https://github.com/network-awai/awai-os/pull/1146)、
  [#1390](https://github.com/network-awai/awai-os/pull/1390)、
  [#1392](https://github.com/network-awai/awai-os/pull/1392)、
  [#1393](https://github.com/network-awai/awai-os/pull/1393)、
  [#1415](https://github.com/network-awai/awai-os/pull/1415)、
  [#1416](https://github.com/network-awai/awai-os/pull/1416)。
  VM は OSDK Action `cuttlefish-launcher-qa`・`image-apk-inventory`・`cuttlefish-manimani-ipc-qa`
  を `VALIDATE_ONLY` → `VALIDATE_AND_EXECUTE` で実行した記録。Mac の x86 エミュレーションと
  Mac ローカルの AVD は退役した履歴記録として残す。
- Wizard の記録はその VM が搭載していた APK の見え方。特に日本語の順序は
  Mainline Generic のパッチ記述と異なるため、そのパッチを焼き込んだ APK を
  特定して再試験するまで候補の合否は保留する。

## QA とデバッグ体験の評価

`AndroidModuleMaturityCheck.qualityEvaluations` から操作手順、合格条件、
判定、観測範囲、証跡を読む。QA は画面操作と状態保持を、デバッグは原因を
再現して切り分けられるかを評価する。判定は `pass`、`fail`、`partial`、
`blocked`、`not-run`。VM の観測を製品版や実機の合格に集計しない。

保存済み画像とシリアルログは、VM 証跡ディレクトリを指定して照合できる。

```sh
node examples/android-module-control/check-quality-evidence.mts "$AWAI_VM_EVIDENCE_DIR"
```

Wizard の製品収録確認では、Awai OS の既存 `verify-target-files --expect-apk`
に、ビルド出力から確定した ZIP 内のパスと SHA-256 を渡す。収録の合格後に
同じ候補で初期設定を再現する。

`AndroidModulePolicy.surfaceOperations` は Launcher の7画面・操作領域と、
固定版 SetupWizard の通常デスクトップ経路16ページの台帳。ハードウェアや
外部の復元サービスに依存する項目には条件を付ける。外部アプリの内部画面は、
この台帳では起動・取消・戻りの境界を評価する。

`AndroidSurfaceMetrics` でモジュールごとの集計を照会できる。

- 実行網羅率は（合格 + 不合格 + 部分確認）÷ 登録操作。
- 合格率は合格 ÷（合格 + 不合格）。
- 証跡充足率は照合できる証跡付きの実行操作 ÷ 実行操作。
- 分母がゼロなら未定義。必須操作に合格以外が残るか、不合格が一件でもあれば製品ゲートは保留。
- 既存の VM をベースラインとして保持し、修正版には新しい試験記録が必要。

## Codex の UI 方針と Orca の機能参照

`AwaiProduct.desktopSurfaces` から、表示領域、Bots、Accounts、Ports、Hosts の
各設計を照会できる。ユーザー提供の Codex 画像を UI の構成・操作感の基準にし、
Orca で確認した機能は `observed` に記録する。Awai の実装状態は
`implementationStatus` で管理する。

`AndroidLauncherRegistration` は別 APK の登録契約。Bots は Itonami のアプリ。
Accounts、Ports、Hosts は一つの接続管理 APK に三つの固定入口を置く案。
実際の package と署名指紋は候補 APK 作成時に固定する。
`AndroidDesktopAcceptanceTarget` の数値は設計の合格基準で、実測値は未取得。

### Awai Desktop プレビュー

```sh
node examples/android-module-control/desktop-view/build.mts
```

`.agent-output/awai-desktop-view/index.html` はローカル OSDK API から
読み戻した設計と受入基準を、生成 SDK とともに同梱する。
会話・接続・ポート・ホストにはサンプルを使う。閲覧中の通信は行わず、
選択、ペイン固定、会話メモはビューを開いている間だけ保持する。

プレビューの「参照比較」では `AwaiProduct.desktopReferenceMappings` の内容を
領域別に閲覧できる。ユーザー提供画像、Orca のメニュー実操作、公式資料で
確認した内容と、Awai 側の実装状況・Android の責務・合格条件を記録する。

`AwaiProduct.desktopDesignTokens` から Light / Dark のデザイントークン、
`AwaiProduct.desktopDesignComponents` から部品と操作ごとの仕様・受入条件を取得できる。
[Awai Design System](https://www.figma.com/design/umqCqP5KSjLWh9fhCI1HaN) の
Android v2 semantic、Spacing、Radius、共有部品と文字スタイルを参照する。
デスクトップ固有の幅・ブレークポイント等は設計判断を記録し、Figma 由来の値には
元の変数名を持たせる。プレビューの Light / Dark は端末設定に従い、読み戻した
OSDK の値で生成する。Android APK と 7735HS 実機への反映は
`pending-native-validation` で追跡する。

### Figma と Android ネイティブ要素の対応

`AndroidModulePolicy.nativeDesignBindings` に、固定版 LineageOS SetupWizard
16画面と Launcher3 Quickstep 7画面・領域の対応を持つ。各対応は SDK で
`operations` にたどれる。既存 Activity・Quickstep の責務、Awai の変更種別、
Figma のノード、設計上の差分を記録する。Figma ノード欄が空の項目は
`frame-needed` とし、共有デザインの画面をネイティブ実装の代用にしない。

Welcome は既存の Start／ユーザー補助と幅条件、Finish は既存の完了から HOME への
移行を基準にする。左レールは `TaskbarActivityContext` が管理する
`ItonamiTaskbar`、右側は Android の freeform 初期配置。埋め込み風に見える
Manimani の本体は起動先 APK の表示。Web プレビューのサイドバーやテーマは別契約とする。
この対応表のレビューは、APK 収録・7735HS の合格判定と独立している。

### OSDK の意味と命名の優先順

1. **Android AOSP**。OS のライフサイクル、権限、ナビゲーション、ウィンドウ管理を意味の起点にする。
2. **固定版 Launcher3 / SetupWizard とコンポーネント名**。`moduleTarget` に Soong 名、`canonicalName` に Android のクラス・API・Intent 名を保存する。`nativeElement` に Awai の拡張やリソースを記録する。既存のオブジェクト ID は保持する。
3. **Codex・Orca・Agent OS**。Codex は操作体験、Orca は機能比較、Agent OS は会話・エージェント・作業の責務の参照。`nativeAnchor` と `semanticScope` で、プラットフォーム挙動、ネイティブ拡張、ホスト境界、アプリが所有する機能を区別する。
4. **Awai Design Token**。`AndroidDesktopDesignTokenUse` が表示部品にトークンを適用する。デスクトップの CSS や Figma の変数は表示の属性として保持する。

生成 SDK で Token → `uses` → `designComponent` → `experienceReference` →
`nativeAnchor` → `policy` → `platform` とたどれる。SetupWizard の対応も
同じ AndroidPlatform に属する。Launcher のデスクトップトークンはこの範囲で記録する。

### 操作プレビュー

`index.html#setup` は OSDK の `AndroidPreviewSetupStep` を使って初期設定を始める。
既存の `nativeDesignBinding` に紐づく 11 画面のオフライン経路を操作できる。
言語・位置情報・診断・ナビゲーションはプレビュー内での選択。端末設定やネットワークは変更しない。
完了すると、左タスクバーを備えたデスクトップに進む。全幅の画面ロック見本を開くと
左タスクバーを外し、戻ると復帰する。これらは Android 実機の検証とは別の Web プレビュー。
`AndroidThemeChoice` は Asa・Hiru・Yoru と System を定義する。
System は端末の外観に合わせ、手動の選択はプレビューのブラウザーに保持する。

### デスクトップと SetupWizard のソース台帳

- `AndroidDesktopPlatformLayer` の5層から、提示された48項目と Framework の3項目をたどれる。
- `AndroidDesktopFeatureFlag` は34件。公開参照と製品固定ソースで見つかった宣言、実機の有効値を別属性に持つ。実機の有効値とアクセス区分は未測定。
- `AndroidDesktopConfigurationMethod` は10方式。ビルド、配置、署名、適用に必要な条件を記録する。
- SetupWizard は23.2 の18 Activity／1 Receiver と、固定版の20 Activity／1 Receiver を比較できる。カスタマイズ候補18件と、Phone／Tablet／Desktop／Headless の構成案19件は独立して追跡する。
- Web の標準 PC は11画面、端末見本の「条件付き画面も表示」では固定版スクリプト順に全16画面をたどれる。PC のナビゲーションは3ボタンを表示する。各画面の「Android での確認項目」から実機側の残件を確認できる。
- Android 16 S1 のソース位置・シンボルは `AndroidLauncherSourceAnchor`、Figma に使う操作・時間・イージングは `AndroidLauncherPrototypeMotion`。モーション時間はデザイン値であり AOSP の実測値ではない。

### 開発途中の見た目の確認

Launcher の候補ビルドを VM で起動したら、最終の受け入れ前に
1920×1080 の HOME を QEMU P6 PPM で保存する。OSDK のテーマで
期待する値を選び、候補 APK の SHA-256 と一緒に測定する。

```sh
node examples/android-module-control/visual-qa.mts \
  --capture "$HOME_CAPTURE_PPM" --run "$QA_RUN_ID" --build "$LAUNCHER_APK_SHA256" \
  --date "$QA_DATE" --theme yoru --reference "$APPROVED_HOME_PPM" > "$QA_REPORT_JSON"
```

JSON は標準出力、判定は標準エラーに出る。差分または要レビューが
あると終了コードは 1。壁紙の承認済み参照が未準備なら
`--reference` を外して実測を収録できる。壁紙は要レビューとなる。
`ANDROID_VISUAL_QA_REPORT` に新しい JSON のパスを指定して
`server.mts` を起動すると、今回の観測を既存の観測に追加して読める。
実機の合否とは別の観測で、壁紙の構図や素材は目視も行う。

### Awai Account

`AwaiAccountPolicy` から認証方式と Itonami の引き継ぎ規則を参照できる。
Awai Home で連携済みのアカウントは、認可された Itonami に
`awai.host-account.v1` の短期証明で渡す。端末のロック解除は
OS が扱い、セットアップ時の本人確認はウォレット署名または
`awai.network` のパスキーを使う。ゲートは本物のアカウントで確認する。

### 初期アプリの UX 評価

デスクトッププレビューの「初期アプリ評価」は OSDK React で画面定義・指標・所見を読み出す。初期アプリ候補とコンパニオンの11項目を定義した。Android 標準搭載の全システムアプリのパッケージ一覧ではない。

Codex の作業の見つけやすさ、履歴の復帰、必要時に開く詳細を参照した。合格しきい値は Awai の検証値としてオントロジーに定義している。画像の所見は撮影環境と SHA-256 付きで記録する。画像で判断した操作の表示と、操作完了・アクセシビリティ・応答時間の実測は個別に扱う。未測定の値は採点しない。APK と製品イメージの受入も個別の記録とする。

2026-12-04 の画像は Android 15 ARM64 の開発用 APK からオフラインで取得した。Manimani は Itonami 内の入口。Murakumo は単体 APK。Itonami Store の取得候補は QA fixture だったため、ストア画面の証拠には使用していない。証跡はこの作業ツリーの `.agent-output/initial-app-ux/` に保存した。

#### 2026-12-04 改善後の再検証

初回の観測は保持した。修正済み APK で実測した項目だけを、APK と画像の SHA-256 を付けた再検証として追記した。評価ビューでは同じ指標の測定値を「初回 → 再検証」の順に表示する。Bot 一覧を閉じた後の復帰、接続詳細の開閉、モデル未ロード時の推論画面は Android 15 ARM64 のエミュレーターで確認した。7735HS、配布用イメージ、外部サービス接続、生成物は今回の受入対象外。
