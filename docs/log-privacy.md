# Workers Logs と個人データ（item 864）

- Status: コードと `worker/wrangler.jsonc` の変更はこの PR。**deploy は別**で、owner の承認を得てから行う。deploy するまでは 2026-12-07 の設定（下の「実測」）が本番に残る。
- 依頼: Legal（APPI 22 条・28 条・35 条の観点、yataverse.com のプライバシー方針の公開前の確認）。

## 実測（2026-12-07 20:17 JST、owner 指示 item 864 e13843）

| 項目 | 値 |
|---|---|
| Worker | `yataverse-bytes`（account `cloud-kotoba`、zone `yataverse.com` は Free プラン） |
| observability | logs persist、`invocation_logs` true、`head_sampling_rate` 1、`redact_query_string` false、logpush false |
| Workers の契約プラン | 手元の権限では読めず **unknown** |

## Workers Logs に入るもの（Cloudflare の公式文書）

| 経路 | 中身 | 出典 |
|---|---|---|
| invocation log | fetch では `<Method> <URL>`、Request・Response と関連 metadata。`invocation_logs = false` で止められる | [Workers Logs — Invocation Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/#invocation-logs) |
| 同上 | 「console.log、例外、request metadata、**headers** は自動で記録される」 | [Changelog 2025-04-07](https://developers.cloudflare.com/changelog/post/2025-04-07-increase-trace-events-limit/)、[Limits — Log size](https://developers.cloudflare.com/workers/platform/limits/#log-size) |
| Tail の event の例 | `event.request.url`、`event.request.headers`、`exceptions[].message` | [Tail Workers](https://developers.cloudflare.com/workers/observability/logs/tail-workers/) |
| `redactQueryString` | 「logs と traces の request URL から query string を除くか。既定 false」 | [Cloudflare config の observability](https://developers.cloudflare.com/cf/projects/cloudflare-config/) |
| traces（参考） | header の値は記録しない。URL と query string は記録する | [Traces FAQ](https://developers.cloudflare.com/observability/traces/#are-request-header-values-captured-in-spans) |

invocation log の header の値を伏せる、という記述は公式文書に見つからなかった。だから**記録されるものとして扱う。**

## このWorker の経路と判定

| 識別子 | 入る経路（変更前） | 変更後 |
|---|---|---|
| 書込み token、OAuth の bearer、CACAO | `Authorization` header → invocation log の headers | `invocation_logs: false` で入らない |
| wallet address | `PAYMENT-SIGNATURE` header（base64 JSON の `authorization.from`）→ 同上 | 同上 |
| IP | `CF-Connecting-IP` header → 同上 | 同上 |
| 平文の DID | header（CACAO、service auth の JWT の `iss`）→ 同上。URL には載らない | 同上 |
| DID・wallet の digest | `logWrite`（`worker/src/index.mts`）が `requester` の先頭 12 hex を出していた。`requester` は SHA-256(DID)、SHA-256(`did:pkh:eip155:8453:<address>`) なので、DID や address を知っている人は計算し直して照合できる | 出さない。`requester` は B2 の受領証にだけ残る |
| URL・CID・DID・address を含む例外 | `storeFailure` が例外の message を 300 文字まで出していた。`handle()` から漏れた例外は Workers Logs が message ごと記録する | message は `worker/src/log-redact.mts` で伏せてから出す。2026-12-25 からは、決まった code と runtime の決まり文句だけを出し、ほかの message は文字数だけを出す（AWAI-2964。JSON の構文 error は本文を引用し、型の一覧では消せなかった）。`handleLogged` が漏れた例外を受けて 500 `internal-error` にし、伏せた形だけを出す |
| query string | invocation log の URL。今の route は query から識別子を読まない（`format`、`dag-scope`、`entity-bytes` と Foundry API の引数だけ） | `redact_query_string: true`。将来の client や誤ったリンクに備える（Legal msg_ffbb112d89b4） |
| path の CID・sha256 | invocation log の URL | `invocation_logs: false` で入らない |

Worker の console の呼び出しは 3 か所だけで、`test/log-privacy.test.mts` が数を固定している。増やす PR はこの文書と test を一緒に直す。

## 失うもの

invocation log を止めると、dashboard で request ごとの method、URL、status、CPU 時間を見られなくなる。件数と error 率は Workers の metrics（GraphQL Analytics）に残る。書込みは `yataverse-write` の行（scheme、kind、bytes）で数えられる。

## 残ること

- 2026-12-07 までに記録された invocation log は、Workers Logs の保持期間（公式文書で最大 7 日）が過ぎるまで残る。個別には消せない。
- 設定は deploy で入る。`wrangler deploy --dry-run` で `redact_query_string` が受け付けられることを、deploy する人が先に確かめる（repo は wrangler を依存に持たない）。
- `AWAI-297` の実データ集計ジョブのコードは、この repo に無い（2026-12-07）。実データを集計する既存のコードは `scripts/usage/s0.mts`（AWAI-3997）で、出力は種類ごとの件数と bytes だけ、例外は API の path と status と B2 の error code だけを出す。requester、DID、CID、IP は出さない。

## 目印を使った検査（AWAI-2964）

`test/operator-canary.test.mts` は、合成の平文、鍵、OAuth token の目印を使う。運営側が読めるもの（console と Worker の log、保存先の object 名と中身）から、目印を探す。

| 場合 | 期待 |
|---|---|
| 封をした記録を、保存する 6 経路（block、CAR、Drive pack、E2EE pack、volume object、volume commit）で書く | 0 件 |
| 目印を path、query、header、body に入れて全 route の組に送る。保存先が正常な場合と、受け取った内容を引用して失敗する場合 | 0 件 |
| 負の対照: 封をしていない block を書く | 保存先で 1 件見つかる。log は 0 件 |

検出器は、そのまま、hex、percent、UTF-16、base64（3 つのずれ）を見つける。

**この検査が示さないこと**: Worker は、届いた bytes に封がしてあるかを判定しない。`/ipfs/` は公開の block の場所で、client が封をせずに送れば平文が残る。封をするのは client の仕事で、Worker の保証ではない。Cloudflare 側の記録（metrics、traces）は、この検査では読んでいない。設定は `test/log-privacy.test.mts` が確かめる。
