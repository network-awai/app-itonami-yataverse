# MUFGカード リボ規約 and JAL group in Yataverse Ontology SQL

Scope `codex:mufg-jal-ontology-sql`. This follows the fleet-fs pattern (`docs/fleet-fs-ontology-sql.md`): ObjectTypes as code, facts as content-addressed DAG-CBOR snapshots, CARs stored through `car-put` on the Backblaze B2 bytes plane, and read-only SELECT through `POST https://yataverse.com/ontology/sql`.

| Piece | Where |
|---|---|
| ObjectTypes, links, snapshot, store, SQL | `src/ribo-jal.mts` |
| Dataset A: 規約, 別表, fees, late damages, prepayment, states and rules | `src/ribo-kiyaku.mts`, `src/ribo-kiyaku-parse.mts`, `src/ribo-kiyaku-yoshi.mts` |
| Dataset B: JAL group, fleet, airports, oneworld, JMB, JALカード, IR | `src/jal-zentai.mts` |
| Dataset B follow-up: EDINET ownership and fleet by company, group-carrier routes, booking classes, 運送約款, 航空法 | `src/jal-hokan.mts` |
| Parsed public data (excerpts, numbers, hashes) | `ontology/ribo-jal/*.json` |
| Kotoba OaC (generated, checked by the tests) | `ontology/ribo-jal/ribo-jal.kotoba` |
| CLI | `scripts/ribo-jal.mts` (`pnpm ribo-jal …`) |
| Tests | `test/ribo-jal.test.mts` |

## Two snapshots

The public Worker loads a snapshot of at most 8 MiB, so each ontology is its own snapshot:

| Snapshot | Contents | Objects | Quads | CAR bytes |
|---|---|---|---|---|
| `kiyaku` | Dataset A, plus copies of the Jigyosha rows its links point to | 1,553 | 28,160 | 7,955,352 |
| `jal` | Dataset B, plus copies of the two Kiyaku rows | 670 | 10,928 | 2,759,531 |

Basis CIDs published on 2026-12-17 (follow-up):

- `kiyaku`: `bafyreie4ff5reu5is7ieutjey3dr3scw3ymveql75hhifddsx34n2kstyy`
- `jal`: `bafyreibqnjqg7ou43rcpgzq7ha5n7qsq6vhfhlrbpb3qvshlv2ngoa2m64`

The first publication (PR #427) was `bafyreibex5ol…` and `bafyreia4gfci…`; those CARs stay readable.

The kiyaku snapshot has about 5% headroom. To keep it small:

- Every fact carries a short subject IRI (`urn:rj:<sha256 prefix>`). The long key stays queryable as `id`.
- 項 and 号 rows store 分類 and リボ関連 only when they differ from the default. Read them from the 条 row (`oyaId`).
- In the 2026-10 version, an unchanged 項/号 of an article not related to リボ is not repeated. It is the 2023-04 row with the same position, and `kaiteiSa = 'onaji'`.

## Coverage

| | Count |
|---|---|
| ObjectTypes | 39 (33 in PR #427) |
| Objects (each counted once) | 2,219 (2,002) |
| Links (foreign keys, all resolve) | 3,059 (2,671) |
| Distinct sources | 65 (44) |
| Hypothesis objects | 195 (166): states, transitions and day counts inferred from the terms, plus the rows that rest on third-party pages or search-engine excerpts |
| Flagged conflicts (`Mujun`) | 8 |

**Dataset A**

- Both versions of the terms: 2023年4月版 (`index_02.html`) and the current 2026年10月30日版 (`agreement.html`, 附則 2025-12-09).
- Each version has 134 条. The 2023 version is stored in full at 条/項/号 level: 349 項 and 209 号.
- The 2023 version has a hand-written 要旨 for every 条, and for the 項 and 号 of 第58-128条.
- 別表1-6, including the 別表5 image (read by hand, `confidence 0.85`).
- 22 courses with 104 bands.
- Fees from 第66条 and 第77条.
- 第112条 late damages: 14.55% / 19.92% / 所定率 in 2023, 14.40% / 19.92% in 2026.
- 22 prepayment channels (一部/全額 × ATM/WEB/電話 × 引落/振込) and the 8 MUFGカード vs NICOSカード page conflicts.
- 第111条 (payment other than direct debit), 第118条 (acceleration), 第119条 (allocation), 第127条 (cancellation), 第128条 (suspension).
- States 延滞 / 通常 / 通知済 / 支払済, their transitions and rules R1-R5.
- The payoff formula and day counts.

**Dataset B**

- 20 companies, including 三菱UFJニコス, MUFG and JCB.
- 34 airlines: the JAL group, oneworld and JMB partners.
- 28 oneworld memberships.
- 11 aircraft types.
- 135 airports served, keyed by OurAirports ident as in the travel-collector `Kuko`.
- 7 cabin classes, 6 JMB tiers, 7 mileage rules.
- 42 JALカード with issuer, fee and mile rate, linked to the governing Kiyaku when the issuer is 三菱UFJニコス.
- 4 lounge rows, 4 partner rows and 12 FY2025 IR figures.

**No personal data.** There is no contract number, balance, bank account or statement. Payoff queries take the balance as a literal, and the examples use the placeholder 100,000 円. The tests reject attributes named like personal fields and card-number-like strings.

**Copyright.** Terms are stored as excerpts of at most 125 characters (60 for 項/号), plus a paraphrase (`yoshi`), the URL and the HTML sha256. The full text is never stored.

## Follow-up: JAL gaps filled from public documents

On 2026-12-17 jal.co.jp, jal.com and press.jal.co.jp were tested again with a single plain GET and a normal browser User-Agent. They still answered 403, robots.txt included, so they were not used. They are recorded as `Shutten` rows with `status = 'blocked-403'`. These sources were read instead:

| Gap | Source | Rows | Confidence |
|---|---|---|---|
| Ownership of group companies, the JAL Pay operator, JALキャピタル | 有価証券報告書 第76期 (EDINET S100W1KL), 関係会社の状況 and 沿革 | Jigyosha (3 new, 13 updated) | 0.95; JALキャピタル 0.6 (absent from the 2025-03-31 list, so presumed no longer a group company) |
| Fleet by company on 2025-03-31 | 同 主要な設備の状況 | KitaiHoyu 12 | 0.95 |
| FY2025 consolidated figures | 2026年3月期 決算短信 (TDnet) | Zaimu 5 re-sourced | 0.95 |
| Group-carrier routes (J-AIR, JAC, HAC, JTA, RAC) | ja.wikipedia route lists (revision ids in Shutten) and OurAirports | Koro 100, Kuko +20 | 0.7 |
| 2026-era リボ rate | 三菱UFJニコス change notices of 2024-10-01 and 2026-07-01 | TesuryoRitsuRireki 32 | 0.95 (one NICOS column 0.75) |
| JALカード fees incl. tax and boarding bonuses | cr.mufg.jp JALカード pages | JalKado 11 updated | 0.95 |
| Legal basis of fares and 運送約款 | e-Gov 法令API, 航空法 第105-107条 | HoreiKonkyo 3 | 0.95 |
| 運送約款 | Search-engine excerpts of the blocked jal.co.jp pages: names, the five companies bound and the versions | Yakkan 3 | 0.4-0.5, hypothesis |
| International booking classes | mile-tokutoku.com (third party) | YoyakuKurasu 22 | 0.5, hypothesis |
| Lounges at Haneda T1 and Narita T2 | Search-engine excerpts of the blocked jal.co.jp pages | Raunji +4 | 0.5, hypothesis |

Findings:

- **リボ rate (MUFGカード brand):**
  - 15.00% applies through the 2025年5月 billing.
  - 18.00% applies from the 2025年6月 billing (notice of 2024-10-01).
  - 19.80% applies from the 2027年2月 billing (notice of 2026-07-01). It also applies to balances incurred before the change.
  - A payoff on 2026-12-20 is therefore charged at 18.00%. The fee goes into the 2027-01-10 billing, and the payoff on 100,000 円 is 101,676 円 (34 days).
- **JAL Pay** is operated by JALペイメント・ポート株式会社. JAL holds 84.9% of the voting rights (16.5% direct, 68.5% indirect).
- **Ownership:** JAC 60.0%, HAC 57.4%, JTA 72.8%, RAC 74.5% (indirect), Spring Japan 66.7%, ジャルカード 50.6%, JALUX 69.7%. Jetstar Japan (50.0%) is an equity-method affiliate.
- **運送約款:** the domestic terms are shared by JAL, J-AIR, JAC, HAC and JTA, but JTA-operated JTA flights fall under JTA's own terms. Under 航空法 第106条 the terms need the minister's approval (認可). Their articles remain unobtained.

## What could not be obtained

- The text and key articles of the 国内線/国際線 旅客運送約款. They are only published on jal.co.jp, which returns 403. `Yakkan` records the documents and their legal basis, with `honbunShutoku = 'blocked-403'`.
- Domestic fare types (運賃種別) and the per-fare JMB accrual rates for domestic flights.
- First-hand international booking classes. The only source is a third-party chart.
- Current JMB tier rules (FLY ON / Life Status) from JAL itself. The tiers come from ja.wikipedia and may predate the 2024 programme changes.
- Lounge details beyond Haneda T1 and Narita T2.
- JMB partner hotels and car-rental companies.
- The JAL Pay reward rate.
- 第112条 号 are table rows inside 項, so the late-damage rows link to 項 level.

## Example queries

Run them locally with `pnpm ribo-jal sql --snapshot kiyaku "<SQL>"`. Add `--live` to send them to `POST /ontology/sql`, or run all of them with `pnpm ribo-jal probe`.

Which articles govern prepayment (snapshot `kiyaku`):

```sql
SELECT kiyakuJoId, midashi, yoshi FROM KiyakuJo
WHERE kiyakuId = 'kiyaku:mitsubishi-ufj-nicos:mufg-card-kojin-kaiin:2023-04'
  AND bunrui = 'kuriage-hensai' AND level = 'jo' ORDER BY jo
```

Payoff on 2026-12-20 at rate X (here 15.0%) for a placeholder balance. The formula is payoff = balance + daily fee up to the day before + unpaid late damages (snapshot `kiyaku`):

```sql
SELECT h.kijunBi, h.kaishiBi, h.nissu,
       FLOOR(100000 * 15.0 / 100 * h.nissu / 365) AS hiwariTesuryo,
       100000 + FLOOR(100000 * 15.0 / 100 * h.nissu / 365) AS kansaiGaku
FROM HiwariKikan h JOIN KansaiShiki s ON s.kiyakuId = 'kiyaku:mitsubishi-ufj-nicos:mufg-card-kojin-kaiin:2023-04'
WHERE h.kijunBi = '2026-12-20'
```

- Add unpaid late damages as a literal.
- `payoff()` in `src/ribo-kiyaku.mts` computes the same thing and also truncates the balance to 100円 units.
- `HiwariKikan` covers 2026-12-01 to 2027-03-31. Its rows are hypotheses derived from 第105条 (締切 15日, 支払 10日).

JAL aircraft by type (snapshot `jal`):

```sql
SELECT kishuMei, zaiseki, chumon, gokei, haichi FROM Kishu ORDER BY zaiseki DESC
```

JALカード issued by 三菱UFJニコス, with the governing 規約 (snapshot `jal`):

```sql
SELECT c.meisho, c.burando, c.nenkaihi, j.meisho AS hakkosha, k.meisho AS kiyaku, k.han
FROM JalKado c JOIN Jigyosha j ON j.jigyoshaId = c.hakkoshaId
LEFT JOIN Kiyaku k ON k.kiyakuId = c.kiyakuId
WHERE c.hakkoshaId = 'jigyosha:mitsubishi-ufj-nicos' ORDER BY c.nenkaihi DESC
```

The full list is `EXAMPLES` in `scripts/ribo-jal.mts`.

## Live probe, 2026-12-17 (follow-up)

`pnpm ribo-jal probe` against `https://yataverse.com/ontology/sql` returned rows for all 22 examples:

| Query | Snapshot | Rows |
|---|---|---|
| which articles govern prepayment | kiyaku | 5 |
| prepayment channels and their governing articles | kiyaku | 22 |
| flagged MUFGカード vs NICOSカード conflicts | kiyaku | 8 |
| payoff for 2026-12-20 at 15.00% (100,000 円 → 101,397 円, 34 days) | kiyaku | 1 |
| payoff for 2026-12-20 at each Kiyaku rate | kiyaku | 2 |
| late damages (第112条) by version | kiyaku | 4 |
| what changed in リボ-related articles, 2023-04 → 2026-10 | kiyaku | 26 |
| リボ rate in force on 2026-12-20 (18.00%, 100,000 円 → 101,676 円) | kiyaku | 1 |
| リボ and 分割 fee-rate history | kiyaku | 30 |
| JAL aircraft by type | jal | 11 |
| JALカード issued by 三菱UFJニコス | jal | 22 |
| JAL group airlines (operating) | jal | 9 |
| JAL domestic network | jal | 37 |
| fleet held by each group company on 2025-03-31 | jal | 12 |
| group-carrier routes per airline (J-AIR 41, JAC 21, JTA 18, RAC 11, HAC 9) | jal | 5 |
| routes from Okinawa/Naha | jal | 21 |
| international booking classes and JMB accrual | jal | 22 |
| 運送約款 and their legal basis in 航空法 | jal | 3 |
| JAL Pay operator and other mile/finance companies | jal | 6 |
| JALカード by 三菱UFJニコス with fees incl. tax and bonuses | jal | 11 |
| lounges at Haneda and Narita | jal | 4 |
| sources that refused automated access | jal | 25 |

## Shared keys

These keys are agreed with the kinyu-horitsu ontology so that both can link to the same rows:

- `Jigyosha`: `jigyosha:<slug>`
- `Kiyaku`: `kiyaku:mitsubishi-ufj-nicos:mufg-card-kojin-kaiin:2023-04` and `:2026-10`
- `KiyakuJo`: `<kiyakuId>:jo<N>[:ko<M>[:go<K>]]`

`riboKiyakuFacts()` in `src/ribo-kiyaku.mts` exports the rows.

The airport, airline and route keys follow the travel collector (`network-awai-apex` `ontology/domains/travel-collector.kotoba`):

- `Kuko`: OurAirports ident
- `Kokugaisha`: designator
- `Koro`: `koro:<airline ICAO>:<from IATA>-<to IATA>`

The 航空法 rows (`HoreiKonkyo`) use the kinyu-horitsu `HoreiJo` key format, `horei:327AC0000000231:jo<N>`. The kinyu-horitsu ontology (PR #428) has no 航空法 rows, so these are not duplicates. The rows can move to `HoreiJo` if it adds that statute.

## Refresh

```
pnpm ribo-jal kaiseki --kiyaku-2023 F.html --kiyaku-2026 F.html --dest-wiki en-dest.wiki --airports airports.csv   # also writes jal-kuko-hokan.json
pnpm ribo-jal kotoba
pnpm ribo-jal build && pnpm ribo-jal publish && pnpm ribo-jal probe
```
