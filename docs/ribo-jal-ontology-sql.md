# MUFGカード リボ規約 and JAL group in Yataverse Ontology SQL

Scope `codex:mufg-jal-ontology-sql`. This follows the fleet-fs pattern (`docs/fleet-fs-ontology-sql.md`): ObjectTypes as code, facts as content-addressed DAG-CBOR snapshots, CARs stored through `car-put` on the Backblaze B2 bytes plane, and read-only SELECT through `POST https://yataverse.com/ontology/sql`.

| Piece | Where |
|---|---|
| ObjectTypes, links, snapshot, store, SQL | `src/ribo-jal.mts` |
| Dataset A: 規約, 別表, fees, late damages, prepayment, states and rules | `src/ribo-kiyaku.mts`, `src/ribo-kiyaku-parse.mts`, `src/ribo-kiyaku-yoshi.mts` |
| Dataset B: JAL group, fleet, airports, oneworld, JMB, JALカード, IR | `src/jal-zentai.mts` |
| Parsed public data (excerpts, numbers, hashes) | `ontology/ribo-jal/*.json` |
| Kotoba OaC (generated, checked by the tests) | `ontology/ribo-jal/ribo-jal.kotoba` |
| CLI | `scripts/ribo-jal.mts` (`pnpm ribo-jal …`) |
| Tests | `test/ribo-jal.test.mts` |

## Two snapshots

The public Worker loads a snapshot of at most 8 MiB, so each ontology is its own snapshot:

| Snapshot | Contents | Objects | Quads | CAR bytes |
|---|---|---|---|---|
| `kiyaku` | Dataset A, plus copies of the Jigyosha and Shutten rows its links point to | 1,577 | 28,275 | 7,988,624 |
| `jal` | Dataset B, plus copies of the two Kiyaku rows | 485 | 7,831 | 1,972,041 |

Basis CIDs published on 2026-12-17:

- `kiyaku`: `bafyreibex5olcjnoeqr5grehdlae3pivttwdigl5szhcria2tlfgkm2rcu`
- `jal`: `bafyreia4gfciqxklqnrcyn42vbt7va7zhtru2ibvli6zkupwryenxdnzwy`

The kiyaku snapshot has about 5% headroom. To keep it small:

- Every fact carries a short subject IRI (`urn:rj:<sha256 prefix>`). The long key stays queryable as `id`.
- 項 and 号 rows store 分類 and リボ関連 only when they differ from the default. Read them from the 条 row (`oyaId`).
- In the 2026-10 version, an unchanged 項/号 of an article not related to リボ is not repeated. It is the 2023-04 row with the same position, and `kaiteiSa = 'onaji'`.

## Coverage

| | Count |
|---|---|
| ObjectTypes | 33 |
| Objects (each counted once) | 2,002 |
| Links (foreign keys, all resolve) | 2,671 |
| Distinct sources | 44 |
| Hypothesis objects | 166 (states, transitions and day-count rows inferred from the terms) |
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

## What could not be obtained

- `jal.co.jp` and `jal.com` return HTTP 403 to automated fetches. They are recorded as `Shutten` rows with `status = 'blocked-403'` and were not bypassed. As a result, the following come from Wikipedia (with revision ids) or are missing:
  - 運送約款 (conditions of carriage)
  - fare and booking classes
  - JMB earn tables
  - lounge details
  - partner hotels and car rental
  - the JAL Pay issuer
  - JALキャピタル
- Domestic routes of the group carriers, beyond the JAL mainline destination list.
- The 2026年10月版 リボ rate before 2027年2月請求分. The page gives only the new 19.80%. `KansaiShiki.tekiyoKaishi` says so.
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

## Live probe, 2026-12-17T03:05Z

`pnpm ribo-jal probe` against `https://yataverse.com/ontology/sql`:

| Query | Snapshot | Rows |
|---|---|---|
| which articles govern prepayment | kiyaku | 5 |
| prepayment channels and their governing articles | kiyaku | 22 |
| flagged MUFGカード vs NICOSカード conflicts | kiyaku | 8 |
| payoff for 2026-12-20 at 15.00% (100,000 円 → 101,397 円, 34 days) | kiyaku | 1 |
| payoff for 2026-12-20 at each Kiyaku rate | kiyaku | 2 |
| late damages (第112条) by version | kiyaku | 4 |
| what changed in リボ-related articles, 2023-04 → 2026-10 | kiyaku | 26 |
| JAL aircraft by type | jal | 11 |
| JALカード issued by 三菱UFJニコス | jal | 22 |
| JAL group airlines (operating) | jal | 9 |
| JAL domestic network | jal | 37 |
| sources that refused automated access | jal | 18 |

## Shared keys

These keys are agreed with the kinyu-horitsu ontology so that both can link to the same rows:

- `Jigyosha`: `jigyosha:<slug>`
- `Kiyaku`: `kiyaku:mitsubishi-ufj-nicos:mufg-card-kojin-kaiin:2023-04` and `:2026-10`
- `KiyakuJo`: `<kiyakuId>:jo<N>[:ko<M>[:go<K>]]`

`riboKiyakuFacts()` in `src/ribo-kiyaku.mts` exports the rows.

The airport, airline and route keys follow the travel collector (`network-awai-apex` `ontology/domains/travel-collector.kotoba`):

- `Kuko`: OurAirports ident
- `Kokugaisha`: designator
- `Koro`: `<airline>:<from>-<to>`

## Refresh

```
pnpm ribo-jal kaiseki --kiyaku-2023 F.html --kiyaku-2026 F.html --dest-wiki en-dest.wiki --airports airports.csv
pnpm ribo-jal kotoba
pnpm ribo-jal build && pnpm ribo-jal publish && pnpm ribo-jal probe
```
