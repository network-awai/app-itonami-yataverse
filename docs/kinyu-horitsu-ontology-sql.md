# 金融・法律 ontology in Yataverse Ontology SQL (codex:kinyu-horitsu-ontology-sql)

> 本データは公開一次情報に基づく情報提供であり、法的助言ではありません。個別の判断は弁護士・認定司法書士等の専門家にご相談ください。
> Informational only; not legal advice.

The ontology covers Japanese card issuers, banks and other deposit-taking institutions, the payoff models for revolving and loan products, and the financial statutes at article level. A deterministic checker tests contract clauses against those statutes. Every row comes from a public primary source: e-Gov 法令API v2, the 金融庁 and 経済産業省 registers, and the issuers' own pages.

Every row carries `sourceUrl`, `retrievedAt`, `han` (the version) and `confidence`. It also has `jotai`: `observed` for facts read from a source, `derived` for computed rows, and `hypothesis` for rows that have not been checked against the source. Statute text is stored as excerpts of at most 125 characters (`bassui`) or as a paraphrase (`yoshi`), always with the e-Gov URL. Validation fails closed when provenance is missing, an excerpt is too long, a link dangles, or something that looks like personal data (an email address or a phone number) appears. 代表者 names and telephone numbers from the registers are never kept.

## Layout

| Path | Role |
|---|---|
| `src/kinyu-horitsu.mts` | ObjectTypes, LinkTypes, validation, payoff math, the rule checker, the contract template, shard and CARv2 build, the local CAS and SQL |
| `src/kinyu-dataset.mts` | Builds every fact from the committed data, the curated catalog and (optionally) the sibling's 規約 rows |
| `src/kinyu-horei.mts` | e-Gov JSON tree → 条 / 項 / 号 records (本則 only) |
| `src/kinyu-registry.mts` | Parses the 金融庁 xlsx registers and the METI PDF registers (rendered with `pdftotext -layout`) |
| `src/kinyu-xlsx.mts` | A minimal XLSX reader (ZIP plus `inflateRaw`), with no dependency |
| `ontology/kinyu-horitsu/curated.mts` | Hand-curated rows with sources: statute catalog, 所管, 機関, 制度, guidelines, judgments, issuers, products, 繰上返済, 振込, 規約 articles, payoff methods, SQL views, the not-obtainable list |
| `ontology/kinyu-horitsu/data/` | Output of `extract`: `horei/<lawId>.json` for 30 statutes, and `registry.json` |
| `ontology/kinyu-horitsu/kinyu-horitsu.kotoba` | The generated `kotoba/oac/v1` module; a test checks it equals `kotobaModule()` |
| `scripts/kinyu-horitsu.mts` | The CLI (`pnpm kinyu-horitsu <cmd>`) |

## ObjectTypes (19)

| ObjectType | Contents |
|---|---|
| Shokancho | 所管: 金融庁, 経産省, 消費者庁, 法務省, 個人情報保護委員会, 警察庁 |
| Horei | Statute: law ID, number, type, 施行日, revision ID, e-Gov URL, article count |
| HoreiJo | One row per 条, plus 項 / 号 rows where a rule cites them: 条 label, heading, 編・章・節, excerpt, paraphrase |
| Gaidorain | 監督指針 and 自主規制規則 (where they are located; their text is not ingested) |
| Hanrei | Supreme Court judgments (paraphrase only, `hypothesis`) |
| Kikan | CIC, JICC, KSC, the ADR bodies, 消費生活センター, 法テラス, the associations |
| Seido | 預金保険 limits, interest caps, late-damage caps, 総量規制 and similar figures, each linked to its article |
| Jigyosha | Banks, 信金, 信組, 労金, 系統, 貸金業者, 包括 and 個別 信用購入あっせん業者, and the curated issuers |
| Toroku | Registration number by system |
| Shohin | Card and loan products: 実質年率, 遅延損害金, fees |
| KuriageHensai | Prepayment method, channel, full or partial, how to apply |
| Furikomi | Transfer fees and cut-off times |
| Kiyaku / KiyakuJo | 規約 version and article (bunrui, rate, short excerpt) |
| Seiyaku | Rule → statute article link (`which statute constrains what`) |
| TekigoHantei | Checker output: rule, article, result, reason |
| HensaiHoshiki / HensaiSchedule | Payoff method definitions and per-installment schedules |
| SqlView | The example queries, stored as data |

There are 22 link types, among them `HoreiJo.horeiId → Horei`, `TekigoHantei.kiyakuJoId → KiyakuJo`, `TekigoHantei.horeiJoId → HoreiJo`, `Seido.konkyoHoreiJoId → HoreiJo` and `Jigyosha.adrKikanId → Kikan`.

## Checker (deterministic)

`checkClause(clause)` maps a clause's `bunrui` and `torihiki` (1回, 分割, リボ or キャッシング) to the rules below. Each result is one of `tekigo`, `futekigo-utagai`, `yo-kakunin`, `hypothesis` or `taisho-gai`.

| Rule | Statute |
|---|---|
| R-chien-shohisha-9-2 | 消費者契約法9条1項2号: 遅延損害金 at most 14.6% (does not apply to loans, 11条2項) |
| R-chien-kappan-30-3 | 割賦販売法30条の3: 分割 late damages at most the 法定利率 (民法404, 3%) |
| R-chien-risoku-7 | 利息制限法7条: 営業的金銭消費貸借 at most 20% |
| R-rishi-risoku-1 | 利息制限法1条: 20% / 18% / 15% depending on principal |
| R-rishi-shusshi-5-2 | 出資法5条2項: over 20% is a criminal offence |
| R-ribo-tesuryo-hyoji | 割賦販売法30条, 30条の2の3: the rate must be disclosed |
| R-kigen-kappan-30-2-4 | 割賦販売法30条の2の4: 20日以上 written demand before 期限の利益 is lost |
| R-jutou-kappan-30-5 | 割賦販売法30条の5 and 民法490: order of 充当 |
| R-kuriage-minpo-136 | 民法136: prepayment by waiving the 期限の利益 |
| R-henko-minpo-548-4 | 民法548条の4: changing a 定型約款 |
| R-ippoteki-shohisha-10 | 消費者契約法10条 |
| R-shinyo-kappan-30-2 | 割賦販売法30条の2, 貸金業法41条の36: credit information |

A rule returns `hypothesis` rather than `tekigo` where the result depends on wording the rule cannot read, for example "当社の承認を得て" in a prepayment clause.

### The owner's own contracts (requiresOwner)

The owner's signed contracts are not public, so none were ingested and nothing was invented. Run `pnpm kinyu-horitsu template` to print `CONTRACT_TEMPLATE` (`yataverse.kinyu-horitsu.contract-input/v1`, `requiresOwner: true`). Fill it in locally, then run `pnpm kinyu-horitsu check-contract <file.json>`. The same rules run on it, and nothing leaves the machine.

## Sibling integration (codex:mufg-jal-ontology-sql)

The MUFGカード 個人会員規約 (2023-04 and 2026-10) and the JAL rows belong to the sibling worker (`src/ribo-kiyaku.mts`, `riboKiyakuFacts()`, PR #427). This dataset does not copy them. At build time it reads the sibling's 条-level KiyakuJo rows (`KINYU_SIBLING_MODULE`, defaulting to `src/ribo-kiyaku.mts`) and runs them through the checker. It writes only `TekigoHantei` rows keyed by the sibling's `kiyakuJoId` (`kiyaku:mitsubishi-ufj-nicos:mufg-card-kojin-kaiin:<版>:jo<N>`). Nine seed clauses (`:hyo<N>` and `:seed` suffixes) hold the article values the checker needs, such as 第112条 遅延損害金 14.55% and キャッシング 19.92%. The build is valid with or without the sibling module: links into the sibling's rows produce warnings, not errors.

## Commands

```
pnpm kinyu-horitsu fetch      # e-Gov API v2 + FSA xlsx + METI PDF → raw cache (~/.cache/yataverse-kinyu/raw)
pnpm kinyu-horitsu extract    # raw → ontology/kinyu-horitsu/data (committed)
pnpm kinyu-horitsu build      # facts → validated shards (≤2,400 facts / 45k quads each) → CARv2 + DAG-CBOR manifest
pnpm kinyu-horitsu sql "SELECT …"   # local SQL over the verified union of all shards
pnpm kinyu-horitsu examples   # runs every SqlView
pnpm kinyu-horitsu publish    # car-put every shard + put the manifest → yataverse.com (B2 block store)
pnpm kinyu-horitsu live-sql   # probe POST https://yataverse.com/ontology/sql against the core shard
pnpm kinyu-horitsu coverage | kotoba | template | check-contract <file> | status
```

## Published snapshot (2026-12-17)

- The manifest is `bafyreib6a4je4ayexli7c33wvvnhwyype56yl3lnn5fn3n3ycdgzyu3eey`, with 32 shards (core, one per statute, and registry). All 32 were accepted by `car-put`.
- The core shard is `bafyreiaixqjzc6rlp5p4yhhgbdm3pftfmbictlx5eqspkur6vkvgp2l5se`.
- This build includes the sibling's 1,183 KiyakuJo rows, which produced 65 TekigoHantei rows. A plain `pnpm kinyu-horitsu build` on main (after #427) reproduces the same manifest CID.

Live probe (`POST https://yataverse.com/ontology/sql`, `{cid: <core>, query}`): all seven example queries returned HTTP 200.

| Query | Rows | Result |
|---|---|---|
| article-constraints (MUFG 第112条) | 7 | 消費者契約法9条: 14.55% ≤ 14.6% → tekigo. キャッシング 19.92% ≤ 20% (利息制限法7条) → tekigo. The parent 第112条 row has no 取引区分, so the result is yo-kakunin |
| web-full-prepayment | 1 | JCB (MyJCB, リボ) |
| max-late-damage | 2 | 20% (利息制限法7条1項), 14.6% (消費者契約法9条1項2号) |
| payoff (50万円, 18%, 元金定額1万円) | 50 | first installment: 利息 7,397円 |
| payoff-summary | 6 | 元利定額1万円: 92 installments, 利息合計 416,431円 |
| futekigo (not tekigo) | 28 | yo-kakunin and hypothesis rows to review |
| ribo-rates | 5 | NICOS リボ 19.8% and the others |

Example:

```sql
SELECT t.kiyakuJoId, t.kekka, h.horeiMeisho, h.joLabel, h.eGovUrl
FROM TekigoHantei t JOIN HoreiJo h ON h.horeiJoId = t.horeiJoId
WHERE t.kiyakuJoId LIKE 'kiyaku:mitsubishi-ufj-nicos:mufg-card-kojin-kaiin:2023-04:jo112%'
```

## Coverage (without the sibling module)

| Area | Count |
|---|---|
| Statutes (e-Gov, current version) | 30 |
| 条 | 6,210 |
| 項 / 号 rows | 462 |
| 銀行 (都銀, 地銀, 第二地銀, 信託, other) | 132 |
| 外国銀行支店 | 57 |
| 信用金庫 | 255 |
| 信用組合 | 143 |
| 労働金庫 | 14 |
| 系統 | 40 |
| 貸金業者 (registered with a 財務局長) | 245 |
| 包括信用購入あっせん | 240 |
| 個別信用購入あっせん | 140 |
| Registrations | 1,267 |
| Curated issuers | 14, with 12 products, 5 prepayment rows and 8 ゆうちょ fee rows |
| 規約 | 3 (楽天カード, JCB, 三井住友カード セディナビ), 17 articles |
| Statute links (Seiyaku) | 15 |
| Checker results | 33 without the sibling, 65 with it |
| Payoff schedules | 6, with 287 installments. They match JCB's published example (897円, then 917円) and SMBC's (625円) |

Run `pnpm kinyu-horitsu coverage` for the full counts.

## Not obtained in wave 1

- The owner's own signed contracts. They are not public; use the template above (requiresOwner).
- 貸金業者 registered with a 都道府県知事. The 金融庁 list covers only 財務局長 registrations, and the prefectures publish no uniform list.
- The terms of 三井住友カード itself, イオン, オリコ, ジャックス, ポケット, エポス, アプラス, ライフ, PayPay, Amex and others. Their official pages return HTTP 403 to automated clients, or the URL was not found. Figures from third-party sites were not used. (wave 2)
- 振込 cut-off times, fees and 預金規定 for every bank other than ゆうちょ. (wave 2)
- The text of the JCA and JFSA self-regulatory rules and of the 監督指針. Gaidorain rows record only where they are located (`hypothesis`).
- Checking the Supreme Court judgments against courts.go.jp. Hanrei rows are paraphrases (`hypothesis`).
- The e-Gov 附則 and 別表. Only the 本則 is ingested.
- Refining the checker on sibling rows. It returns `yo-kakunin` for リボ articles with no rate (MUFG 第63, 64, 66 and 77条) and for parent articles that have no 取引区分.
