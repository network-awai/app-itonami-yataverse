# Yataverse の設計と保存

Yataverse の構成要素、保存と読み出しの手順、効率に関する証拠を閲覧する OSDK React ダッシュボードです。

## ビルド

リポジトリルートで実行します。Node.js 22.18 以降と pnpm を使用します。

```sh
pnpm install --frozen-lockfile
pnpm osdk:compile:check yataverse-architecture
node examples/yataverse-architecture/build.mts
```

出力された `.agent-output/yataverse-architecture/index.html` をブラウザで開きます。ビルドコマンドの第1引数で出力先を変更できます。スキーマ変更時は `pnpm osdk:compile yataverse-architecture` でモデルを再生成します。

`ontology.mts` は OSDK Maker のオブジェクトとリンクを定義し、`catalog.mts` は対象リビジョンと出典を記録します。ビルドはローカルの Yataverse Foundry v2 API からメタデータとオブジェクトを読み出し、生成した OSDK と読み取り応答を HTML に含めます。ブラウザの `useOsdkObjects` はその応答を使います。HTML は単体で動作し、閲覧時の本番接続や認証情報は不要です。

## 効率の記録

設計上限は対象リビジョンのコードと設定値です。本番観測は 2026-12-03 JST の Android スナップショット1件の読み戻しです。集約された重複排除率、p95 レイテンシ、月額費用は未計測です。

<a id="experiment"></a>

### UnixFS 再現実験

256 KiB のファイル3件を生成し、うち2件に同じ内容を入れます。リポジトリの `packFiles` と `encodeCarV1` で処理した結果を、ビルド時にカタログへ追加します。この入力では 786,432 B を 524,620 B の CAR として出力し、一意なブロックは3件でした。CAR ヘッダーと UnixFS ディレクトリも出力サイズに含みます。この差は指定した入力での実測値です。

## 本番読戻しの表示

ビルドは `yataverse-architecture.car` も出力します。本番から取得した CAR を第2引数に渡すと、ローカルで算出した CID と全ブロックを検証し、その CAR から画面の行を復元します。画面に使用した CID が表示されます。

```sh
yataverse car-get <basis-cid> -o production-readback.car
node examples/yataverse-architecture/build.mts .agent-output/production-dashboard production-readback.car
```
