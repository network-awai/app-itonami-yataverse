# World ontology in Yataverse Ontology SQL (codex:oac-ontology-sql-world, codex:oac-ontology-sql-canonical)

Yataverse Ontology SQL is the canonical source (正本) of the world observation data. The snapshots are on Backblaze B2 behind `https://yataverse.com` (never R2), and they are queryable locally or live at `POST https://yataverse.com/ontology/sql {cid, query}`:

- gaika-junbi: reserves time series
- koshoku: offices, holders and the curated career checks
- tsuka-kawase: rate observations and mid-rates
- jyuyo-infra: Kokka, registries and probes
- SeisaiKankei and KokkaCiRegistry, each in its own shard and snapshot
- travel: airports, airlines, routes, lodging and car rental brands and offices
- coverage and gaps for every dataset (`DatasetMoura`, `Kesson`, `HokanProbe`)

## Canonical boundary

| What | Canonical in | Notes |
|---|---|---|
| Observation rows (every dataset above) | Yataverse Ontology SQL: the epoch named by `ontology/sekai/canonical.json` | versioned, CID-addressed, append-only, with an as-of date |
| Class and schema definitions | network-awai-apex `ontology/*.kotoba` and `ontology/domains/*.kotoba` | owner decision of 2026-12-16; the OSDK `.mts` files are generated from them |
| `ontology/sekai/sekai.kotoba` | generated from `src/sekai.mts` | `node scripts/sekai.mts kotoba`; never edit it by hand |
| `ontology/sekai/gap-register.json` | generated export of the `moura` snapshot | `node scripts/sekai.mts canon`; never edit it by hand |
| `ontology/sekai/sources.json`, `kotoba-shards.json`, `hokan.json`, `readback-receipt.json`, `canonical.json` | pointers | each holds CIDs, counts and sha256 only, no rows |
| SeisaiKankei stance paraphrases (65) | owner review | not touched here; `stance-reviewed-by-owner` stays 0 of 65 |

What moved: the rows that `ontology/sekai/jyuyo-infra-instances.json` held are gone from the repo. SeisaiKankei (65) and KokkaCiRegistry (181) are now NDJSON shards on B2 (`kotoba-shards.json`: `bafkreibqjgljsu77…` and `bafkreidwjijxvwas…`), extracted once from apex `jyuyo-infra.kotoba` at commit `2a1ac553`, and they have their own `seisai` and `ci-registry` snapshots. The apex instances stay where they are as the class definitions' examples. The apex check `ontology/scripts/sekai-canonical.mts --check` fails when their id sets drift from the SQL shard.

### Epoch chain and rollback

`node scripts/sekai.mts canon` writes one DAG-CBOR epoch block (`yataverse.sekai.epoch/v1`) to B2. The block holds:

- the as-of date
- the pinned source manifests
- every snapshot CID
- the per-table count and sha256 from the live readback
- a `prev` link to the previous epoch

`ontology/sekai/canonical.json` names the head epoch and keeps the whole history, newest first. Old epochs and snapshots are never deleted from B2. To roll back, set `head` to an earlier entry in the history; its snapshots stay readable by CID.

| | CID |
|---|---|
| head epoch (2026-12-17, first in the chain) | `bafyreidyzaqbrwffxqfax6tx6fh75ebtdzqa4fvstukia3htfwt72sill4` |
| `kokka` hub | `bafyreie3yyylm5ra67euvqdjhnrt6pfd7etmbhfbluvbuvgvswltnow23e` |
| `moura` (coverage and gaps) | `bafyreifoakbj23cjj3k2f66bhmz6vq5m27sdt45gnbfpjdd3f6jlmklj4m` |
| `seisai` | `bafyreifc2wh2fz7pjx2ndd6x6lhxgkq6ptf7m4esiqruwzfmtp6pkddywi` |
| `ci-registry` | `bafyreiala26ayan2nq47jbrfa74qiogarunsu34hzsmbk2s3bnkdpkyfzu` |
| `travel` index | `bafyreigm2gywk6h5tis262jdf7rcqhn5ynpeib32onjnu4kjquzjxcajtm` |

There are 115 snapshots in all; `canonical.json` lists every one.

### Drift checks (Awai CI, `.awai/ci.json`)

- `sekai-canonical-drift` runs `node scripts/sekai.mts check`. It fails on any of these:
  - a repo row file has come back
  - a pointer's sha256 differs from its file
  - the head epoch does not match the readback receipt, table by table
  - the gap register count differs from `Kesson`
- `check --live` also reads every epoch and snapshot back from B2.
- Apex runs `pnpm run sekai:check`. It fails when a collector receipt names a run that the SQL epoch does not pin, so a new run needs `pnpm run sekai:sync`. Every apex `*:execute` collector script chains that sync.

## How the data is read

1. `ontology/sekai/sources.json` pins the collector run manifests from apex `ontology/evidence/*-receipt.json` (gaika-junbi, koshoku, tsuka-kawase, jyuyo-infra and travel; `node scripts/sekai.mts pin --apex DIR`). Each manifest is a DAG-CBOR block that lists raw NDJSON shards.
2. `scripts/sekai.mts build` GETs every manifest and shard from `https://yataverse.com/ipfs/<cid>`, which is B2. It refuses any block that does not hash to its CID.
3. The rows are mapped to ObjectTypes keyed by ISO 3166-1 alpha-2 (`kokkaId`) and an as-of date (`kijunBi`). They are then pinned as `yataverse.ontology.snapshot/v1` snapshots within the public Worker limits (8 MiB, 10,000 facts and 50,000 quads per snapshot, and 20,000 scanned rows per query).
4. `publish` sends every snapshot to B2 with `yataverse car-put`, and the signed storage receipt is verified. `readback --live` then queries every table on the live Worker and compares the result with the B2 shard rows.

## Unknown is never zero

A value that the source does not publish is stored as NULL, with a reason column. A 0 appears only where the source printed 0 (for example IMF `RXDR_REVS = 0`).

| Where | Column | Values |
|---|---|---|
| JunbiSaishin | `riyu` | `not-in-imf-il-or-world-bank`, `no-total-reserves-series-published`, `pooled-at-chiiki:bceao` |
| JunbiGetsuji / JunbiNenji | `ketsuraku` | the series codes the IMF or World Bank did not publish for that holder and date |
| KoshokuWaku | `riyu`, `kikan`, `hoho` | for example `wbg-title-names-other-office;cia-page-prints-no-entry`, `held-by-head-of-state-per-source`, `no-holder-per-source`, `name-not-printed-in-un-protocol-list` |
| DatasetMoura | `michi`, `gaito`, `kitai` | unknown and not-applicable counts; `kitai` is NULL where no source exists |
| ChukanRate | `rate`, `kairiBps`, `riyu` | NULL unless `hantei = ok`. The source stores `''` and `0` for these, which are not observations |

An empty string in a source row is stored as NULL.

## Sanctions model

- `SeisaiKankei` is flat and two-sided: issuer > target, with the instrument, scope (`hanI`), legal basis, and stance as the issuer states it. There is no ranking between relations.
- `KokkaScreen` has one row for each of the 249 Kokka.
  - `screenCollection = allowed`: public, read-only probing, the rule the collectors run under.
  - `screenDistribution = deny-by-default` with `haifuKyokaId = NULL`: no owner clearance is recorded here, so no distribution, payment, contract or contact path passes.
  - `directRevenue = false` on every row. No table has a revenue or price column.
- Personal data is limited to the public office records that were already on B2 (name and title as printed on the UN Protocol, CIA World Leaders and World Bank Group lists). The data includes no contact details, private life or addresses, and nothing here does any outreach.

## Readback (live, `ontology/sekai/readback-receipt.json`)

Each table is compared with its B2 shard rows by count and by sha256 over the sorted tuples. The reserves tables are unpivoted back to `(holder, series, jiten, value)`, so every published cell is checked. All 24 comparisons match.

| Table | SQL rows = B2 rows | Snapshots |
|---|---|---|
| Kokka | 249 | 1 |
| KokkaTsuka | 201 | 1 |
| ChukanRate | 154 | 1 |
| RateKansoku | 391 | 1 |
| KoshokuKiroku / KoshokuShogo / KoshokuPeji | 1,219 / 99 / 8 | 1 |
| ShushuProbe / Moura | 820 / 14 | 1 |
| CoferKosei | 1,782 | 1 |
| SeisaiKankei (own shard, plus the copy in `kokka`) | 65 | 2 |
| KokkaCiRegistry (own shard) | 181 | 1 |
| JunbiGetsuji cells | 274,703 | 23 |
| JunbiNenji cells | 30,974 | 2 |
| Kuko | 86,551 | 44 |
| Koro | 67,663 | 30 |
| Kokugaisha | 6,161 | 3 |
| ShukuhakuShisetsu / ShukuhakuBurando | 6,218 / 347 | 3 / 1 |
| RentacarEigyosho / RentacarBurando | 2,638 / 53 | 2 / 1 |
| TravelMoura / HokanProbe | 14 / 9 | 1 |

The derived tables (KoshokuWaku, JunbiSaishin, KokkaScreen, SekaiShard, DatasetMoura, Kesson) have no source counterpart. The receipt records their counts and checksums. `viewChecks` confirms that the coverage views return exactly the DatasetMoura rows.

## Coverage before and after

"Before" is PR #431, the repo-held rows. "After" is the head epoch. Observed / expected; *unknown* counts rows where the value is unknown (never 0), and *n/a* counts rows where it does not apply.

| Dataset | Table / axis | Before | After | Unknown | n/a |
|---|---|---|---|---|---|
| koshoku | central bank governor | 101 / 195 | 110 / 195 | 85 | 0 |
| koshoku | finance minister | 157 / 195 | 180 / 195 | 15 | 0 |
| koshoku | foreign minister | 190 / 195 | 190 / 195 | 4 | 1 |
| koshoku | head of government | 140 / 195 | 140 / 195 | 2 | 53 (held by the head of state) |
| koshoku | head of state | 194 / 195 | 194 / 195 | 1 | 0 |
| koshoku | holders with a curated career (Keireki) | 6 / 290 | 6 / 290 | 284 | 0 |
| gaika-junbi | latest total reserves | 178 / 199 | 178 / 199 | 13 | 8 (WAEMU pooled) |
| gaika-junbi | states with a monthly / annual total | 172 / 173 of 195 | 172 / 173 of 195 | 23 / 22 | 0 |
| tsuka-kawase | USD mid-rate (≥3 independent groups) | 29 / 154 | 32 / 154 | 122 | 0 |
| ci-registry | UN members with a named authority | 159 / 193 | 159 / 193 | 34 | 0 |
| ci-registry | of those, observed on the official page | 143 / 193 | 143 / 193 | 50 | 0 |
| seisai | official source reachable | 57 / 65 | 57 / 65 | 8 | 0 |
| seisai | stance reviewed by the owner | 0 / 65 | 0 / 65 | 65 | 0 |
| travel | rows in Ontology SQL | 0 (not in SQL) | 169,631 | see the gap register | |

Changes:

- **Koshoku.** The apex office rule is ported (curated office page > World Bank Group governor or alternate matched by title > CIA World Leaders > UN Protocol). Not observed fell from 193 to 107, and 54 rows that do not apply are no longer counted as gaps.
- **Tsuka-kawase.** NBU (bank.gov.ua, UAH) and CBU (cbu.uz, UZS) were added as rate sources in apex (separate PR), and the live run added 3 mid-rates. A group counts only when one source publishes both legs, so this does not close the single-source pairs: 42 of them still have fewer than 3 groups.
- **Travel.** The travel collector run is in SQL for the first time.

## Gap register (head epoch, `ontology/sekai/gap-register.json`, 619 rows)

| Dataset | Table | Reason code | Rows | Why it stays open |
|---|---|---|---|---|
| koshoku | KoshokuWaku | `office-not-named-by-source` | 100 | 85 central bank governors and 15 finance ministers. No public official list names the office: the WBG list titles name another office and CIA World Leaders prints no entry. The IMF governors page has no office titles, and the BIS central bank list (`bis.org/cbanks.htm`) returns 404. |
| koshoku | KoshokuWaku | `name-not-printed` | 7 | the UN Protocol list prints no name for the office |
| koshoku | Keireki | `curation-required` | 284 | career biographies need a curated official page per holder; no machine-readable public source |
| gaika-junbi | JunbiSaishin | `source-absent` | 13 | not in IMF IL or World Bank WDI. For Cuba, bc.gob.cu and onei.gob.cu are reachable but publish no reserves figure. |
| gaika-junbi | JunbiSaishin | `structural-pooled` | 8 | WAEMU states. BCEAO (bceao.int, edenpub.bceao.int) publishes pooled reserves only, recorded at `chiiki:bceao`, and no per-state figure. |
| gaika-junbi | JunbiSaishin | `stale-over-2-years` | 17 | the latest published figure is over 2 years old (Cuba's is 2016); no newer official figure exists |
| tsuka-kawase | ChukanRate | `source-absent` | 78 | no pinned central bank publishes the pair |
| tsuka-kawase | ChukanRate | `fewer-than-3-groups` | 42 | fewer than 3 independent groups publish both legs |
| tsuka-kawase | ChukanRate | `stale-source` | 2 | the source date is older than the window |
| ci-registry | KokkaCiRegistry | `authority-not-identified` | 12 | no public registry authority is identified for the UN member |
| ci-registry | KokkaCiRegistry | `authority-not-named` | 22 | the authority exists but its official page names no registry |
| ci-registry | KokkaCiRegistry | `unreachable` / `blocked-by-host` / `robots-disallowed` / `not-confirmed-on-official-page` | 10 / 2 / 1 / 3 | as probed; robots and host blocks are honoured, not worked around |
| seisai | SeisaiKankei | `unreachable` / `redirect` | 4 / 4 | the official source did not answer, or redirected (redirects are not followed) |
| seisai | SeisaiKankei | `owner-review-required` | 1 (covers 65 stances) | owner only; the 65 paraphrases are untouched |
| travel | HikoukiUnchin, Jikokuhyo, Kushitsu, Kyakushitsu, RentacarRyokin, ShukuhakuRyokin | `no-open-source` | 6 | no open official source for fares, timetables, rooms or rates; the expected count is NULL, not 0 |
| travel | ShukuhakuShisetsu, RentacarEigyosho, Koro | `partial` | 3 | the collector run holds 6,218 of 41,125, 2,638 of 35,690 and part of the route set |

Every attempt to close a gap is a row in `HokanProbe`, with its host, robots outcome and HTTP outcome. Run `node scripts/sekai.mts sql "SELECT host, url, robots, outcome FROM HokanProbe" --snapshot moura --live` to see them. The probes are HTTPS only, go only to declared hosts, are SSRF guarded and honour robots.txt. They do not follow redirects and read at most 4 MiB.

## Example queries (live row counts)

| Query (`SqlView` in `kokka`) | Rows |
|---|---|
| sanctioned states with foreign minister and latest reserves | 24 |
| office holders without an observed source (PR #431 figures; see the coverage table for the current ones) | 193 |
| reserves unknown, not zero | 21 |
| mid-rates for currencies of sanctioned states | 26 |
| screenDistribution default deny (249 of 249, 24 of them sanction targets) | 1 |
| monthly reserves time series, JP (`shard:getsuji:JP`) | 323 |
| annual reserves, KP: IMF and World Bank publish none, so JunbiSaishin carries the reason | 0 |
| annual reserves, RU | 26 |
| SeisaiKankei by probe outcome and kitei | 5 |

```sql
SELECT k.kokkaId, k.namaeEn, COUNT(DISTINCT s.kankeiId) AS seisaiSu, w.namae AS gaimuDaijin, w.riyu AS gaimuRiyu,
       j.getsujiJiten, j.getsujiTrgmv, j.nenjiJiten, j.nenjiTrgmv, j.wbJiten, j.wbTotal, j.riyu AS junbiRiyu, c.screenDistribution
FROM SeisaiKankei s JOIN Kokka k ON k.kokkaId = s.taisho
LEFT JOIN KoshokuWaku w ON w.kokkaId = k.kokkaId AND w.koshoku = 'foreign-minister'
LEFT JOIN JunbiSaishin j ON j.kokkaId = k.kokkaId
JOIN KokkaScreen c ON c.kokkaId = k.kokkaId
WHERE s.taishoShubetsu = 'state'
GROUP BY k.kokkaId, k.namaeEn, w.namae, w.riyu, j.getsujiJiten, j.getsujiTrgmv, j.nenjiJiten, j.nenjiTrgmv, j.wbJiten, j.wbTotal, j.riyu, c.screenDistribution
ORDER BY seisaiSu DESC, k.kokkaId
```

The first rows are IR (reserves NULL, `no-total-reserves-series-published`), KP (`not-in-imf-il-or-world-bank`), and RU (monthly 2025-11 and annual 2024). Every row has `screenDistribution = deny-by-default`.

## Differences from apex

- The run manifests themselves (run metadata: counts and guards) are decoded but not stored as tables; their contents are in the apex receipts.
- KoshokuWaku follows the apex office rule. Where the World Bank Group list names a different office, or a source prints no holder, the row stays unknown with that reason. It is not filled in from another office.

## Commands

```
node scripts/sekai.mts sync --apex ../network-awai-apex      # pin + build + publish + readback --live + canon (one command)
node scripts/sekai.mts pin --apex DIR                         # receipts -> sources.json (manifest CIDs)
node scripts/sekai.mts import --apex DIR                      # one-off: kotoba SeisaiKankei / KokkaCiRegistry -> B2 shards
node scripts/sekai.mts hokan                                  # guarded probes of public official sources -> hokan.json
node scripts/sekai.mts build                                  # B2 shards -> verified snapshots (local store)
node scripts/sekai.mts publish [--shard i/n] [--reverse]      # car-put; skips a snapshot only when all its blocks are on B2
node scripts/sekai.mts readback --live                        # count + sha256 per table -> readback-receipt.json
node scripts/sekai.mts canon                                  # epoch on B2 -> canonical.json, gap-register.json
node scripts/sekai.mts sql "SELECT ..." [--snapshot kokka|moura|shard:getsuji:JP] [--live]
node scripts/sekai.mts kotoba [--check] | check [--live]      # generated module, drift (Awai CI)
```

`YATAVERSE_SEKAI_CACHE` (the block cache) and `YATAVERSE_SEKAI_DIR` (the snapshot store) override the default directories under `~/.cache` and `~/.local/share`.
