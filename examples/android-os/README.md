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
