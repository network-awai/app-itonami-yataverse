# Android OS 開発オントロジー

RRO、SetupWizard とランチャーの採用状況、個別ビルドの検証依頼は
[Android module control](../android-module-control/README.md) に記録する。

AOSP の構成要素、互換性要件、検証手順と、Awai OS の製品候補を同じモデルで追跡する。スキーマの正本は [ontology.mts](ontology.mts)、出典と知識の正本は [catalog.mts](catalog.mts)。派生するコンパクトモデルは [android-os-development.model.json](android-os-development.model.json)。

- 分野 → 概念 → 出典。概念間の関係には方向と述語があり、関係そのものにも出典が付く。
- 概念 → 要件 → 検証手順。Android 16・17 CDD の収録条項は適用条件と版を持ち、開発チェックは `engineering-check` として記録する。
- 対象 → ビルド → 署名・ハッシュ付き成果物 → 検証証拠。検証証拠には対応する手順と観測時刻が付く。出典は URL、版または rolling の区分、確認日を持つ。
- `AndroidRuntimeObservation` は、実機の対象、起動方式、稼働中のビルド fingerprint、観測日時と検証手順、出典を結ぶ。7735HS の RAM Live では、データの揮発性、NVMe と A/B の状態、Verified Boot、ADB の経路、HTTPS 到達性を記録した。NVMe A/B の受入手順は `ab-7735-boot`。

## 再生成と検証

リポジトリのルートから実行する。既存の Yataverse のポートやデータディレクトリを使わず、一時的なループバック API からメタデータを読み、TypeScript OSDK、型ごとの行を格納した `rows.json`、検証済み CAR を `.agent-output/android-os-*/` に出力する。

```sh
pnpm install --frozen-lockfile
pnpm osdk:compile:check android-os-development
node examples/android-os/build.mts
node --test test/osdk/android-os.test.mts test/worker-foundry-v2.test.mts
```

型やリンクを変更した後は `pnpm osdk:compile android-os-development` でコンパクトモデルを再生成する。生成した `sdk/index.ts` はアプリの TypeScript ビルドから読み込める。ローカルで検証するときは `build.mts` の `startAndroidCatalog(directory)` に未使用の作業ディレクトリを渡す。戻り値の `url` と `token`、生成 SDK の `$ontologyRid` で接続し、読み取り後に `close()` を呼ぶ。

```ts
import { createClient } from '@osdk/client';
import { $ontologyRid, AndroidConcept } from './sdk/index.js';

const client = createClient(baseUrl, $ontologyRid, async () => token);
const concept = await client(AndroidConcept).fetchOne('incremental-ota');
const dependencies = await concept.$link.outgoingRelationships.fetchPage({ $pageSize: 20 });
```

型付き互換 API はループバックの `/api/v2/ontologies/android-os-development` で検証する。Worker の OAuth 対応 Foundry v2 API では、その Worker に設定された `OntologySnapshot` として CAR の basis CID を照会する。初版のテストは隔離した Worker を使う。本番の型付き API 登録・CAR 保存・OAuth 読み戻しは運用側で別途確認する。

## Ontology SQL

生成コマンドが返す `carPath` と `basisCid` を使う。[queries.sql](queries.sql) の各 SELECT は個別に実行できる。

```sh
node bin/yataverse.mjs ontology verify "$carPath" --basis "$basisCid"
node bin/yataverse.mjs ontology sql "$carPath" --basis "$basisCid" \
  --query "SELECT label, scope FROM android_requirement ORDER BY requirement_id"
```

Yataverse の SQL 実行面は `POST /ontology/sql`。Palantir Foundry の Ontology SQL は Spark SQL 方言と Foundry の登録済みオブジェクトを使う。このリポジトリでの照会試験は Yataverse の実装を対象にしている。[Yataverse SQL](../../docs/ontology-sql-sparql-viewer.md) · [Palantir OSDK](https://www.palantir.com/docs/foundry/ontology-sdk/overview/) · [Palantir Ontology SQL](https://www.palantir.com/docs/foundry/sql-warehousing/ontology-sql)

Palantir Foundry へ登録する際は、各オブジェクト型に対応するデータセットに 生成した `rows.json` の行を割り当てる。Foundry で採番された型 RID とプロパティ API 名を使う。次の例の RID は登録後の値で置換する。

```sql
SELECT conceptId, label, sourceId
FROM `ri.ontology.main.object-type.<AndroidConceptのRID>`
WHERE domainId = 'updates';
```

## 収録範囲の拡張

各分野の `nextCoverage` に次に必要な情報を記録した。版の異なる CDD 条項、HAL・パーティション・モジュールの機種別インベントリ、CTS/VTS 等のテスト結果と配布時の物理端末の結果を追加し、概念・要件・手順・観測結果をそれぞれ数える。仮想端末の結果は対象とともに記録し、7735HS 実機の受入には実機の証拠を紐づける。

## 上流開発の系譜

[upstream.mts](upstream.mts) では、AOSP と LineageOS、CyanogenMod の系譜に、Virtio、Arm と x86 のアーキテクチャ、Cuttlefish、Awai Desktop の接点を記録する。Arm64 と x86-64 の Virtio デバイス設定は、一次資料の `BoardConfig.mk` をコミットに固定して参照する。

- `AndroidContribution` はエンジニア、役割を担った組織、対象技術、出典、時期をつなぐ。委員会やプロジェクトでの役割を記録し、雇用関係は属性に含めない。
- `AndroidMilestone` の日付は資料の精度に合わせる。`1985-04` は月単位の記録。
- [repository-observations.json](repository-observations.json) は公開 GitHub REST API と Gitiles の観測。コミットには SHA、Git の著者表示名、コミッター時刻、観測時刻、読取元を付ける。`branch-head` は観測時点のブランチ先端。`awai-manifest-pin` は固定版の Awai Desktop マニフェストで照合した入力。
- `AndroidRepositoryObservation.starCount` は観測時点の GitHub リポジトリの整数値。Gitiles には観測行を作らない。SQL の LEFT JOIN では未観測が `NULL` になり、観測値の `0` と区別できる。
- 再収集には GitHub の `GET /repos/{owner}/{repo}` と `GET /repos/{owner}/{repo}/commits/{ref}`、Gitiles の `/+/refs/heads/{ref}?format=JSON` を使い、スター数とブランチ先端は、新しい観測時刻の行として追加する。既存の観測と固定 SHA は履歴として保持する。

この版の RDF 名前空間は `urn:yataverse:android-os:`。短い名前空間を使い、追加データを含む CAR を Yataverse Worker の既存サイズ上限内に収めている。以前の CAR は対応する旧 CID で照会できる。

## 7735HS shipment view

Build the read-only Japanese release view from the dedicated
`awai-7735hs-distribution` ontology with its generated OSDK:

```sh
node --import ./scripts/osdk/deps-fallback.mts examples/android-os/build-shipment-view.mts
```

Open `.agent-output/android-shipment/index.html`. The build reads
`AndroidShipmentCheckpoint` and its cited `AndroidSource` rows from a
temporary Yataverse Foundry API compatibility endpoint. The page uses
Palantir `OsdkProvider` and `useOsdkObjects` against the embedded snapshot.
It can be opened offline. The dated records describe artifact readiness,
publication, and physical verification independently. Update the source-linked
records in `shipment.mts` when the underlying evidence changes.

The same read-only ontology has an `AndroidBuildFamily` for Meiji,
three `AndroidBuildTarget` records, and `AndroidBuildLayer` records for shared
source, shared infrastructure and per-target inputs. Follow `buildTargets`
and `layers` from the family with the generated SDK. Each build target links
to its hardware and a pinned source. The Moto G05 upstream reference and
the 7735HS product candidates have independent release acceptance.

The `7735hs-generic-awai-ab` target links to `AndroidSigningBaseline` through
`signingBaselines`. The initial NVMe release records the owner decision, the
APK/APEX, OTA and AVB signing roles, and the baseline for subsequent updates.
Artifact, device and publication verification are tracked independently of approval.

## 7735HS 出荷工程の計測

`awai-7735hs-distribution` の `AndroidReleaseStage` は gad ビルドから
NVMe 導入、OS OTA、F-Droid、PackageInstaller と AIDL の
実機受入・公開までを定義する。`AndroidReleaseDependency` が前提工程を、
`AndroidReleaseConfiguration` が実行場所、ストレージ、鍵の管理境界を持つ。
工程ごとに試行を分け、同じ候補は `releaseId`、同一入力は SHA-256、
試行と証跡は `AndroidReleaseAttempt` と `AndroidSource` で紐づける。

工程をラップすると実行の経過時間を単調時計で収集できる。
`AWAI_RELEASE_QUEUED_AT` を設定した場合はキューの待ち時間も記録する。
工程に渡したコマンド、引数、標準出力、資格情報は計測 JSON に保存しない。
各試行に固有のファイルと識別子を使用する。

```sh
mkdir -p .agent-output/release-metrics
node examples/android-os/release-capture.mts \
  .agent-output/release-metrics/transfer-readback-01.json transfer-readback-01 \
  7735hs-1796262941 transfer host-extreme product product-target-files "$INPUT_SHA256" \
  -- shasum -a 256 -c "$CHECKSUM_FILE"
node examples/android-os/release-analysis.mts 7735hs-1796262941 \
  .agent-output/release-metrics/transfer-readback-01.json
```

OSDK で追加試行を読めるようにするには、
`loadReleaseCaptures(paths)` の結果を `startShipmentCatalog(directory, captures)` に渡す。
BuildTarget → releaseStages → attempts → measurements で読み取れる。

OS 本体優先の並行試算は、BuildTarget → releaseSchedules → steps と依存リンクから
取得できる。各ステップに分単位の下限・上限、gad の CPU/RAM 予約、排他資源、
承認条件と見積もり根拠を記録する。実測は従来の attempts と measurements に記録する。

```sh
node examples/android-os/release-schedule.mts
```

試算は必要な前提が完了し、担当枠と資源を確保できるステップを開始する。
gad の既存ビルドロック、同一の7735HS、署名機と公開フィードは、各資源を使う
ステップ同士で排他。`releaseStepsReady` は完了・稼働中・承認を指定すると
開始可能な候補を返す。CLI の出力は承認待ちを除いた経過分と開始・終了分のシミュレーションで、
ジョブ起動、承認、実機受入、公開を実行する権限は持たない。

工程が利用する資源は ScheduleStep → resourceUses → resource、出所は
resource → evidence、派生・保存先・配信先は outgoingRelations /
incomingRelations から取得できる。ハッシュ、サイズ、配置、観測状態を
別のフィールドで保持する。未取得のサイズや指紋は `unknown` とし、
`planned` や `pending` のレコードを実在・実行済みとして扱わない。

物理パスに含まれる `${…}` は操作側で照合するルート名。観測時の主な解決先は
次のとおりで、再接続後はパスと媒体を照合してから使用する。

| ルート | 観測時の場所 |
| --- | --- |
| AOSP_REUSE_ROOT / AOSP_WORK_ROOT | gad の `~/github/workspaces/codex/awai-3064-mainline-real-build/.agent-output/gad-nbd-client.17YBCYGr/source-ro` / 同じ親の `source-rw` |
| RELEASE_ARTIFACT_ROOT | 21mbp の `/Volumes/Extreme SSD/awai-7735hs-build.1UuHT71C` |
| PRODUCT_SIGNING_DIR | 21mbp の `/Volumes/Extreme SSD/awai-7735hs-build.1UuHT71C/signing/generic-a0f15189.OYvPD2Iw/first-product-ram.IIU8NkaR` |
| AVB_PUBLIC_DIR | 21mbp の `/Volumes/Extreme SSD/awai-7735hs-build.1UuHT71C/signing/avb-public` |
| GBL_USB_ROOT | gad で UUID `7E0B-CD04` を読み取り専用で接続した作業時のマウント |
| GBL_RETAINED_SOURCE | gad の `~/github/workspaces/codex/awai-3064-mainline-real-build/.agent-output/awai-3612-exact-stage.AiSkR3qM/source` |
| GBL_REFERENCE_JOB | gad の `~/github/workspaces/codex/awai-3064-mainline-real-build/.agent-output/awai-3612-exact-stage.AiSkR3qM/bazel-full.2N0ZGzFS` |
| OS_ONLY_OUT_DIR | 次回の隔離作業出力。配置は未確定 |

署名関係の資源にはロール、公開指紋、署名済み成果物を記録する。鍵の秘密値、
ペアリングコード、稼働中の署名器の秘密配置は入力にしない。
既存の出荷チェックポイントと、要求される実機証跡は同じオントロジー上にある。
集計は入力、工程、計測対象と計測範囲が一致する完了サンプルのみを比較し、
構成ごとの件数と中央値を返す。中断時は観測できた経過時間を保持する。
未計測は測定行がない状態で表し、ゼロは実測した場合に限る。

小さな書き込み試験で loop-ext4 は改善した一方、ブロック経由のバルク転送は遅かった。
試験 APK の SignApk では RAM と共有 SSD の出力ハッシュが一致し、RAM が 97.175 秒、
共有 SSD が 203.454 秒だった。各1回の比較。
一時 APK のみをゲストの noswap tmpfs で処理し、バルク成果物を SSD に置く構成を
次に製品入力で検証する。製品署名のジョブと実機 OTA の所要時間は未確定。

### 7735HS 出荷高速化の採用計画

`AndroidReleaseStage` から `optimizationPlans` をたどると、仮説、比較条件、
測定単位、必要試行数、採用条件、署名・実機の合格条件、切り戻しが得られる。
`prerequisites` は改善計画間の順序を示す。各計画の `observations` から試行、
測定値と出典を確認できる。採用前の提案は `proposed` として扱う。

| 優先順 | 並行で進める計画 |
| --- | --- |
| 1 | 署名工程の区間計測、gad 外付け NBD の読戻しと復旧検証、UEFI／TPM の信頼検証準備 |
| 2 | SignApk の RAM 入出力と APEX 展開・再構築の一時領域比較、次版の増分ビルド検証、独立検証・非公開配信準備 |

APEX 展開369秒と再構築75秒は各1プロセスの下限、準備125秒は重なる
作業を含む壁時計時間。75観測点の Java 33、deapexer 20、その他22は観測窓内の
件数で、正式署名全体の所要時間には外挿しない。RAM／virtiofs の SignApk
比較は同一出力を得た試験 APK 1対。正式候補への採用には、記載した比較回数と
同一性・実機の条件を満たす必要がある。公開前の必須依存は既存の出荷工程に従う。
