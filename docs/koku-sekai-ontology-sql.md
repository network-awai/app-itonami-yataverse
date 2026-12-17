# World airlines in Yataverse Ontology SQL

Scope `codex:koku-sekai-ontology-sql`, item 1231. This is wave 1 of extending the JAL dataset of #427 (`docs/ribo-jal-ontology-sql.md`) to ANA, the other Japanese carriers and every airline with an IATA or ICAO designator.

It uses the same pattern as #427:

- ObjectTypes are code.
- Facts are content-addressed DAG-CBOR snapshots.
- CARs are stored through `car-put` on the Backblaze B2 bytes plane.
- Queries are read-only SELECT through `POST https://yataverse.com/ontology/sql`.

| Piece | Where |
|---|---|
| ObjectTypes, links, snapshot, store, SQL, Kotoba | `src/koku-sekai.mts` |
| Facts and shards | `src/koku-sekai-facts.mts` |
| Raw downloads → committed JSON (`kaiseki`) | `src/koku-sekai-kaiseki.mts` |
| World registry join (Wikidata ∪ OpenFlights) | `src/koku-sekai-registry.mts` |
| Parsers: 約款 PDF text, EUR-Lex, eCFR, e-Gov, OpenFlights, OurAirports, Wikipedia fleet tables | `src/koku-sekai-parse.mts` |
| Murakumo items, schemas and the deterministic validator | `src/koku-sekai-murakumo.mts` |
| Parsed public data (codes, numbers, excerpts, hashes) | `ontology/koku-sekai/*.json` |
| SPARQL queries, Wikipedia title list, fetcher | `ontology/koku-sekai/fetch/` |
| Kotoba OaC (generated, checked by the tests) | `ontology/koku-sekai/koku-sekai.kotoba` |
| CLI | `scripts/koku-sekai.mts` (`pnpm koku-sekai …`) |
| Tests | `test/koku-sekai.test.mts` |

## Shards

The public Worker accepts a snapshot of at most 8 MiB, 10,000 facts and 50,000 quads. The data is therefore split into 18 snapshots. A region that does not fit is split by airline key (`r-EU-1` … `r-EU-4`).

Each snapshot carries copies of the rows its links point to, so every link resolves inside one snapshot. For example, `domei` carries the member airlines, and `jp` carries the hub airports.

| Snapshot | Contents | Objects | CAR bytes | Basis CID (2026-12-17) |
|---|---|---|---|---|
| `jp` | Japanese carriers in depth: fleet, hubs, cabins, loyalty, co-brand cards, figures, sources | 290 | 1,150,569 | `bafyreiftfnnrazujipdkev2yod6bsjuzuj5hh2z64ts77ocoitotgwlrlm` |
| `jp-koro` | Routes of the Japanese carriers (OpenFlights, 2014) | 1,585 | 6,439,803 | `bafyreibdrrkhborsse6pq563mwzslpynjhpx5t6v3gxw3lbzgrvhd2smpe` |
| `kisei` | Regulations, 運送約款, which rule governs what, EU Air Safety List | 500 | 2,614,292 | `bafyreidujrjmo44sp72skdrncnfmluf2kioumxlmjiwmducacsa5dq7xiu` |
| `domei` | Star Alliance, oneworld, SkyTeam, their members, loyalty programs worldwide | 641 | 3,096,289 | `bafyreickte7243uuyyqdftxuts6hltnrlvsvfj2lb3akg7qyeeuggv5ie4` |
| `zaimu` | Public financial figures | 217 | 1,019,330 | `bafyreihfwlzc2vpmk5of2zgp6malltu76djoqulbu2r4ij3flsvbx5ysoy` |
| `r-AS-1`, `r-AS-2` | Registry, Asia | 2,196 | 9,975,209 | `bafyreifr7cohmxifjpzsxdsuq36s4umes2gkamddhfeg4sczq3n7gzcvku`, `bafyreifki5beezk6tmtrqd6gywtxtthmgm7vcazzqdiya7pmxb6qfpbvyy` |
| `r-EU-1` … `r-EU-4` | Registry, Europe | 4,239 | 19,369,661 | `bafyreicvy7lsfvf2a3wxaqfcjt5du2g4xtmjw52n2mplou4rjcfqel2z2e`, `bafyreidhi3lw4o3xrh5gl65v7m4o4y47z7bd7nbu7utt3mu5dob4m5dehi`, `bafyreiaaco63kgakgkkgbvvmrqbyknr4uem67ksjulqmz5ek5246kewh2i`, `bafyreic4pakmu34zzxovul3evgqonk57kwfoz7yk67xropoubiqfyyao3e` |
| `r-NA-1` … `r-NA-3` | Registry, North America | 3,104 | 14,278,036 | `bafyreihkvkuudkgt76bjuq2nqqau6qa2cry3z4jdsn6nv3z44pqh3dwzsm`, `bafyreicxqcj4gmoqg6t2shcf53ocala3ydaunc5k7z6kvpchffck6axd54`, `bafyreifciec2b2ytnh7nrq7q44653canqhnxwvnqnqj3oz5nkfuot34ks4` |
| `r-SA` | Registry, South America | 584 | 2,725,723 | `bafyreidh4wcw47rjw5npg4mpig2tva55gyzjx6wy233rctkqewh2h3lslm` |
| `r-AF` | Registry, Africa | 1,320 | 6,086,756 | `bafyreidz5yijg6u4cyalins7zxxloinjduejbqhcwvqnvdcn6k73osn4wm` |
| `r-OC` | Registry, Oceania | 397 | 1,787,241 | `bafyreifsayeuwppl4eh6m74pidxuk5mrb3wybeypvcoaa4eo4b6gszf2l4` |
| `r-XX` | Registry, country unknown | 215 | 955,208 | `bafyreib3b6jusp7oizgetfxiz4xllyxqcopm5v5mjpmagfwrdomq4iwe4e` |

A CAR is about 7 to 8.5 times the JSON size of its facts. The splitter therefore keeps each shard under 1/9.5 of 8 MiB of JSON, and also under 90% of the fact limit and 85% of the quad limit.

## Coverage

| | Count |
|---|---|
| ObjectTypes | 21 |
| Objects (each counted once) | 14,195 |
| Links (foreign keys, all resolve within each shard) | 11,368 |
| Distinct sources | 78 |
| Hypothesis objects | 1,638 |

**Airlines: 7,791 known, 17 Japanese carriers in depth.**

- 7,791 airlines have an IATA or ICAO designator. The registry is the union of Wikidata (3,851 airlines with a code) and OpenFlights (6,136 rows with a valid code), joined on 2,158 airlines.
- 874 airlines are marked operating. An airline is operating when Wikidata has no dissolution date and OpenFlights marks it active or lists routes. 847 designators are shared by more than one airline. The operating one keeps `kokugaisha:<code>`, and the others get `kokugaisha:<code>:<Q-id | of<id>>`.
- By region: Europe 2,611, North America 2,271, Asia 1,191, Africa 941, South America 391, Oceania 223, unknown 163.

The 17 carriers covered in depth are ANA, ANA Wings, Air Japan, Peach, Skymark, Jetstar Japan, StarFlyer, AIRDO, Solaseed Air, ZIPAIR, Spring Japan, FDA, IBEX, ORC, Amakusa Airlines, Toki Air and 新中央航空. For each one the data has:

- 2,874 hubs, from Wikidata P113 and from the extraction for the Japanese carriers.
- 984 airports, keyed by OurAirports ident.
- 53 fleet rows by type. ANA has 20 types, for example 787-9: 44 in service and 27 on order.
- 14 cabin classes.
- 1,371 routes, from OpenFlights 2014. These are `hypothesis` rows: a historical snapshot, not the current network.

Alliances and loyalty:

- 275 alliance memberships from the Wikipedia member tables, each checked against the page text. Members without a match fall back to Wikidata P114 and are marked `wikidata-listed` / `hypothesis`.
- Star Alliance has 24 full members.
- 83 loyalty programs: 77 from Wikidata, linked to the operating airline, plus Japanese programs. There are 5 tiers.

Co-brand cards:

- 28 co-brand cards. ANA has 26, with issuers 三井住友カード, JCB, 三井住友トラストクラブ, アメリカン・エキスプレス, クレディセゾン, 楽天カード and others.
- The issuer keys follow the 金融・法律 ontology (#428) and #427, for example `jigyosha:mitsubishi-ufj-nicos` and `jigyosha:jcb`.

Conditions of carriage, all primary PDFs:

- 5 国内旅客運送約款 with 171 articles: ANA/ANAウイングス 2026-04-01, AIRDO 2026-10-01, Skymark 2024-12-28, Solaseed 2025-04-28, StarFlyer 2026-05-19.
- Each article has a heading, an excerpt of at most 125 characters, a topic (`bunrui`), a paraphrase (`yoshi`), its key numbers and a text sha256.

Regulations, 140 articles in 7 Kisei:

- EU 261/2004: 19 articles.
- Montreal Convention 1999: 57 articles.
- 14 CFR 250 / 254 / 259 / 260: 36 sections.
- 航空法: the 28 articles on licensing, safety management, fares, 運送約款 approval (第106条) and foreign carriers.

Which rule governs what:

- 126 `Tekiyo` rows, for each Japanese carrier × topic (refund, change/cancel, baggage, denied boarding, delay, liability).
- They cover domestic flights (the carrier's 約款), international carriage (Montreal), EU departures (EU261) and US airports (14 CFR).
- They are a rule of thumb, not legal advice.

Safety and financials:

- 25 EU Air Safety List rows, from the Wikipedia list. The Commission page throttled automated access.
- 157 financial figures: Wikidata quantities, SEC 10-K FY2025 figures for the six largest US carriers, and figures for the Japanese carriers and ANAホールディングス.

**Provenance.** Every fact carries `sourceUrl`, `retrievedAt`, `han` (版: Wikipedia revision, 約款 effective date, law revision, `10-K FY2025`, `OpenFlights 2014-06`), `confidence` and `jotai`.

**No personal data.** There are no member, card or contact fields. Personal names are excluded from the extraction prompts' output, and the tests reject card-number-like strings.

**Copyright.** Articles are stored as excerpts of at most 125 characters, a paraphrase, the URL and the sha256 of the text. The full text is not stored.

## How it was produced

Heavy work ran on the Awai network, not on 21mbp:

1. **Fetch, on `gad`.** `pnpm run worker:offload:probe` in `cloud-itonami/itonami` admitted `gad` and rejected the Lab LAN Mac minis, because their Awai VM was not running. No extra Mac worktree was created. `gad` downloaded the following, sending a plain research User-Agent and respecting robots.txt:
   - OpenFlights, OurAirports and Wikidata SPARQL (`ontology/koku-sekai/fetch/*.rq`).
   - Wikipedia wikitext via the MediaWiki API (`fetch/wiki-fetch.mts`, one request every 4 s, 30 s back-off on 429).
   - The five 約款 PDFs, EUR-Lex, eCFR, e-Gov and SEC companyfacts.
2. **Extract, on Murakumo.** Qwen4-35B-A3B on the 8 Mac mini lanes behind `dan-lan` ran via `~/.orca/tools/murakumo-qwen4-mcp/batch.mts`, the Wave 13b batch runner, at `--concurrency 6`. It classified and paraphrased every article and extracted the alliance tables, the EU list and the Japanese carriers. The batch validator rejects:
   - an unknown topic
   - a paraphrase over 160 characters
   - a paraphrase that copies 40 characters of the source
3. **Check, deterministically.** `kaiseki` marks an extracted row `_checked` only when its key strings and numbers occur in the source text. Fleet rows come from a deterministic parser of the English Wikipedia fleet table when there is one (`parseWikiFleet`). Unchecked rows stay `hypothesis`.

| Murakumo pass | Items | Accepted | Aggregate tok/s | Median tok/s per request | Peak in flight (ours / pool) |
|---|---|---|---|---|---|
| 1 | 329 | 205 | 89.4 | 33.3 | 6 / 6 |
| 2 (relaxed schema, alliance and EU items) | 129 | 124 | 175.4 | 36.5 | 6 / 8 |
| 3 (Japanese carriers, explicit key template) | 5 | 5 | 79.7 | 28.5 | 5 / 5 |
| 4 (ANAカード, ANAマイレージクラブ) | 2 | 2 | 101.2 | 73 | 2 / 3 |

Across all four passes, 336 of 336 items were accepted. The passes produced 88,101 completion tokens, and all 8 nodes served requests.

## What could not be obtained

- **運送約款.** Peach and Jetstar did not answer from the worker (timeout), and ZIPAIR returned 403. Their `Tekiyo` rows point to 航空法第106条 and are marked `hypothesis`.
- **JAL.** JAL's 約款 is left to the JAL gap-fill worker (`ctx_b6352347d852`), and JAL keeps its #427 rows.
- **International 約款.** None were fetched in this wave.
- **Fare and booking classes (予約クラス).** No public primary source was fetched in this wave, so there is no ObjectType for them yet.
- **Loyalty program tiers.** These cover ANA and StarFlyer only. Accrual tables and expiry rules come from Wikipedia text and are hypotheses.
- **Co-brand card annual fees.** The Wikipedia articles do not state them.
- **Fleet by type outside Japan.** The registry carries only the OpenFlights aircraft codes per airline (`kishuCodes`, 2014).
- **IOSA registry.** It is a search application, so no list was fetched.
- **EU Air Safety List.** The Commission page answered 429 twice. The Wikipedia list (secondary) is used, and the page is recorded as a `blocked-429` source.
- **Alliance pages.** Star Alliance and SkyTeam returned 403, so membership comes from Wikipedia.
- **EDINET.** The API needs a subscription key, which is a credential, so it was not used. Japanese figures come from Wikipedia.
- **Operating status.** For about 6,900 airlines it is unknown or ceased. OpenFlights flags date from 2017, and Wikidata often has no dissolution date.

## Example queries

Run them locally with `pnpm koku-sekai sql --snapshot <name> "<SQL>"`. Add `--live` to send them to `POST /ontology/sql`, or run all of them with `pnpm koku-sekai probe`.

Airlines by alliance (snapshot `domei`):

```sql
SELECT d.meisho, m.kubun, COUNT(*) AS n FROM DomeiKaiin m JOIN KokuDomei d ON d.domeiId = m.domeiId
GROUP BY d.meisho, m.kubun ORDER BY d.meisho, n DESC
```

ANA fleet by type (snapshot `jp`):

```sql
SELECT kishuMei, kisu, chumon, jotai FROM Kishu WHERE kokugaishaId = 'kokugaisha:ANA' ORDER BY kisu DESC
```

Co-brand cards by issuer (snapshot `jp`):

```sql
SELECT j.meisho AS hakkosha, COUNT(*) AS n FROM TeikeiKado c JOIN Jigyosha j ON j.jigyoshaId = c.hakkoshaId
GROUP BY j.meisho ORDER BY n DESC
```

Which rule governs refunds for an ANA ticket (snapshot `kisei`):

```sql
SELECT t.bin, t.joken, COALESCE(y.meisho, g.meisho) AS bunsho
FROM Tekiyo t LEFT JOIN UnsoYakkan y ON y.yakkanId = t.yakkanId LEFT JOIN Kisei g ON g.kiseiId = t.kiseiId
WHERE t.bunrui = 'haraimodoshi' AND (t.kokugaishaId = 'kokugaisha:ANA' OR t.kokugaishaId IS NULL) ORDER BY t.bin
```

The query returns four rows:

- `jp-domestic`: the ANA 国内旅客運送約款.
- `international`: the Montreal Convention.
- `eu-departure-or-eu-carrier-arrival`: EU 261/2004.
- `us-airport`: 14 CFR Part 260.

The full list is `EXAMPLES` in `scripts/koku-sekai.mts`.

## Live probe, 2026-12-17T04:09Z

`pnpm koku-sekai probe` against `https://yataverse.com/ontology/sql`:

| Query | Snapshot | Rows |
|---|---|---|
| Star Alliance full members | domei | 24 |
| airlines by alliance (members and affiliates) | domei | 18 |
| loyalty programs and their airline | domei | 78 |
| ANA fleet by type | jp | 20 |
| fleet of Japanese carriers by type | jp | 53 |
| ANA Mileage Club tiers | jp | 2 |
| co-brand cards by issuer | jp | 10 |
| Japanese carriers and their hubs | jp | 41 |
| which rule governs refunds for ANA | kisei | 4 |
| refund articles of the ANA conditions of carriage | kisei | 4 |
| EU261 articles | kisei | 19 |
| baggage rules across the five Japanese 運送約款 | kisei | 29 |
| Asian airlines in the registry by country (top 15) | r-AS | 15 |
| EU Air Safety List rows | kisei | 25 |
| US airline revenues from SEC 10-K | zaimu | 6 |
| sources that refused automated access | jp | 7 |

## Shared keys

| Key | Form | Shared with |
|---|---|---|
| `Kokugaisha` | `kokugaisha:<ICAO>`, else `kokugaisha:<IATA>` (`kokugaisha:JAL`, `kokugaisha:ANA`) | #427 |
| `Kuko` | `kuko:<OurAirports ident>` | #427, travel collector |
| `Koro` | `koro:<airline>:<from>-<to>` | travel collector |
| `Jigyosha` | `jigyosha:<slug>` | #427, #428 |

The travel collector is `network-awai-apex` `ontology/domains/travel-collector.kotoba`. Its `Kokugaisha` is keyed by the OpenFlights id, which is kept here as `openflightsId`.

## Next waves

1. Deep rows for the alliance members: fleet tables via `parseWikiFleet`, loyalty tiers, co-brand cards and 約款, starting with oneworld, Star Alliance and SkyTeam.
2. LCCs, then the rest by region.
3. Every wave reuses `kaiseki → build → publish → probe`.

## Refresh

```
# on gad: downloads into ~/work/koku-sekai (see "How it was produced")
pnpm koku-sekai murakumo-input --raw RAW --out items.jsonl
~/.orca/tools/murakumo-qwen4-mcp/batch.mts --in items.jsonl --out ledger.jsonl --concurrency 6 --validator V.mts
pnpm koku-sekai kaiseki --raw RAW --ledger ledger.jsonl
pnpm koku-sekai kotoba
pnpm koku-sekai build && pnpm koku-sekai publish && pnpm koku-sekai probe
```
