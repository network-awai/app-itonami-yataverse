# Kotoba / Awai ディスク研究の OSDK 記録

[日本語論文](https://kotoba-lang.org/ja/research/disk-format-filesystem-20261201/)の実測・公開読戻し・未測定項目を、Yataverse OSDK のオブジェクトとして照会できます。

| オブジェクト | 内容 |
|---|---|
| `DiskResearchRecord` | 実測値（ms、中央値または単回）、公開 URL と確認時の SHA-256、未測定の理由 |
| `DiskResearchEvidence` | データを確認できる URL と固定 Git リビジョン |

`status` は `measured`、`published`、`unmeasured` のいずれかです。未測定の行に計測値はありません。各行の `scope` に測定経路を保存しています。通常イメージ、仮想ブロック、ネイティブ Forest I/O、実 POSIX マウントを区別します。公開の時刻とハッシュは 2026-12-01 JST の読戻しの記録です。

リポジトリルートで Node.js 22.18 以降を使います。

```sh
pnpm install --frozen-lockfile
pnpm osdk:compile:check disk-research
node examples/disk-research/query.mts unmeasured
node examples/disk-research/query.mts published
node examples/disk-research/query.mts measured raw-r1-full-scan-ms
```

照会コマンドは記録をメモリに読み込み、一時的な loopback サーバーに公式 `@osdk/client` で接続します。条件検索と出典リンクの取得を行い、JSON を出力して終了します。常駐 OSDK サービスとは独立した、操作アクションを持たないカタログです。

データは固定された [Kotoba 論文公開コミット](https://github.com/kotoba-lang/kotoba-lang/commit/b2f954e6a32b2f78eaa45fa5ac823cbd2d1afabb) の証跡から再生成できます。

```sh
python3 examples/disk-research/create-records.py /absolute/path/to/kotoba-lang
```
