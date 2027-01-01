# Apex domain modules in Yataverse Ontology SQL (codex:kotoba-domains-sql, codex:kotoba-domains-sql-all)

A network-awai-apex domain module (`ontology/domains/<name>.kotoba`) is read at a pinned apex commit and turned into one `yataverse.ontology.snapshot/v1` snapshot on Backblaze B2 (never R2). The snapshot can be queried at `POST https://yataverse.com/ontology/sql {cid, query}`. The kotoba module stays canonical and is never edited here.

## What a snapshot holds

Schema metadata is kept apart from the reference data the module states:

| Table | Holds |
|---|---|
| `KotobaModule` | the module meta, plus the source repo, commit, path and sha256 |
| `KotobaKurasu` | one row per class: required and optional properties, meaning, instance count |
| `KotobaZokusei` | one row per property: class, column, range, cardinality, identity role, allowed values |
| `KotobaKankei` | one row per relation: from class, to class, foreign-key column |
| `KotobaKansoku` | only in the five sekai-related modules: one row per sekai table whose observed rows are canonical in the sekai SQL epoch (epoch CID, dataset, table, readback count and sha256, the module class of the same name if any) |
| one table per class (e.g. `Kikan`, `Madoguchi`) | the instances exactly as the module states them; a class with no instance is an empty table with its declared columns |

A property that an instance does not state is stored as NULL. Nothing is inferred and no observation is added. An instance property that its class does not declare fails the build.

## Observed data stays canonical in the sekai epoch

gaika-junbi, jyuyo-infra, koshoku, travel-collector and tsuka-kawase have observed rows that are canonical in the sekai SQL epoch (`ontology/sekai/canonical.json`, docs/sekai-ontology-sql.md). Their domain snapshots never copy, overwrite or extend those rows:

- the per-class tables hold only the module's own instances (for example the travel-collector `Kuko` table has 0 rows, while sekai `Kuko` has 86,551);
- `KotobaKansoku` records the relation: the sekai epoch CID, each related dataset and table with the count and sha256 from the sekai readback, and the same-named module class with its module instance count. `role` is `observed-rows-canonical-in-sekai`, plus `module-class-reference-rows` where the module declares a class of that name;
- the related datasets are `SEKAI_DATASETS` in `scripts/kotoba-domains.mts` (jyuyo-infra relates to `jyuyo-infra`, `seisai` and `ci-registry`; travel-collector to `travel`; the others to the dataset of their own name).

jyuyo-infra itself states 181 `KokkaCiRegistry` and 65 `SeisaiKankei` instances. They are the class definitions' examples in the apex module, and the sekai shards were once extracted from them. Here they are module reference rows, labelled as such in `KotobaKansoku`; the observed rows are canonical only in the sekai epoch.

The drift check fails when a sekai-related module has no relation recorded, when its epoch is not in `canonical.json`'s history, or when the recorded tables differ from the head epoch's readback (while the recorded epoch is the head).

## The 26 persisted domain modules (apex `9403c02b`; keiji-tetsuzuki at `1529477a`; kokusai-cyber-sousa at `8c6846ac`; intellectual-lineage at `220622ea`; keishicho-sosa-twin at `1c7e9d1e`; shiteki-jinmyaku-e2ee at `283e1193`; jinbutsu-chishiki at `2fafc7a3`)

All 26 snapshots are on B2. Each car-put returned a verified signed storage receipt (`receiptCid` in the registry). keiji-tetsuzuki is v3 (network-awai/network-awai-apex#535, JUN-1870): `KanrenHorei` (38 rows) is new, `KihanKisoku` has 43 rows and `BetsukiYoshiki` 2, with 135 properties and 10 relations. kokusai-cyber-sousa is Wave 2 (`osdk.v2`, network-awai/network-awai-apex#648, JUN-1872): 462 instances (`Shutten` 187, `KuniCoverage` 30 with required `:ks.coverage/in-un-baseline`, `SousaKikan` 121, `ShinkokuMadoguchi` 58, `KyojoChuoTokyoku` 22, `KokusaiNettowaku` 4, `Mikakunin` 40), 66 properties and 3 relations. intellectual-lineage is v1 (network-awai/network-awai-apex#649, AWAI-4704): 656 instances (`ShisouKeifu` 14, `Shisouka` 109, `ShisouGainen` 123, `ShisouShutten` 114, `AwaiSeikabutsu` 51, `ShisoukaKankei` 100, `EikyoKankei` 145), 63 properties and 9 single-valued FK relations. keishicho-sosa-twin is `osdk.v2` (JUN-1880 / JUN-1893, pinned apex `1c7e9d1e`): 380 instances (`Keisatsusho` 102, `SoshikiBusho` 78, `TetsuzukiEdge` 43, `JikenBunya` 9, `Shutten` 46, `Mikakunin` 11, `YakuwariShoku` 21 [zero personal names], `KengenLink` 44, `MadoguchiDenwa` 22, `ReorgSnapshot` 4), 99 properties, 8 relations, and 8 verified joins (`join:parent-busho` = 68, `join:keisatsusho-homen` = 102, `join:edge-from` = 43, `join:edge-to` = 43, `join:shoku-busho` = 21, `join:kengen-from` = 44, `join:kengen-to` = 44, `join:denwa-busho` = 22). shiteki-jinmyaku-e2ee is v1 (`osdk.v1`, network-awai/network-awai-apex#655, JUN-1882, synthetic schema & contracts ONLY — zero real PII or keys): 38 instances (`MarkingDef` 5, `OspRule` 4, `PspRule` 6, `DangoDelegationContract` 3, `KeyCustodyProfile` 3, `StorageProfile` 2, `PrivateContact` 3, `BusinessCardRecord` 2, `PrivateMeetingNote` 2, `PrivateAffiliationLink` 4, `Mikakunin` 4), 90 properties and 5 single-valued FK relations. jinbutsu-chishiki is Wave 3 (network-awai/network-awai-apex#723, AWAI-5112, primary bounded packed RDF `yataverse.ontology.quads.deflate/v1` + 12 extension shards in `ontology/kotoba-domains/jinbutsu-chishiki-wave3-shards.json`, zero PII/rankings/psychometrics, 0 forbidden properties, `0018`/`0024` dates sanitized to `unknown`): primary snapshot holds 3,165 instances (`JinbutsuBunya` 8, `Jinbutsu` 392, `Soshiki` 316, `ShozokuKankei` 370, `EikyoFactoid` 448, `JinbutsuShutten` 393, `KenkyuKonkyo` 15, `KouhyouShisanFactoid` 516, `JinbutsuJireki` 707), 101 properties and 10 single-valued FK relations; combined 13-snapshot corpus holds 11,854 instances (`JinbutsuBunya` 8, `Jinbutsu` 2,174 [2,115/2,116 = 99.95% Wikidata P2218], `Soshiki` 1,055, `ShozokuKankei` 1,265, `EikyoFactoid` 451 [+182 P737], `JinbutsuShutten` 2,175, `KenkyuKonkyo` 15, `KouhyouShisanFactoid` 2,311 [118 multi-point holders], `JinbutsuJireki` 2,400).

On 2026-12-25 `check --apex` still names 7 apex modules that are not persisted (awai-network-topology, awai-vm-cuttlefish-verification, global-payment-rails, network-protocol-gap-toc, network-protocol-priority, robotics-factory-warehouse, standard-vocabulary) and one that changed since it was persisted (handan-work).

| module | classes (empty tables) | properties | relations | instances | joins checked | sekai relation | snapshot CID | live readback |
|---|---|---|---|---|---|---|---|---|
| awai-auth | 6 (6) | 52 | 5 | 0 | 4 | - | `bafyreigaezp3jjjafsqy2fdtpebswpg7exj62l5p5mk7nqqlgkr4nan6pm` | all match |
| awai-vm-console | 4 (4) | 41 | 3 | 0 | 2 | - | `bafyreiflnuuniwamd5enxopdg2uvkwhs5a5r2bj2rkx3wzmom7v423j2gq` | all match |
| en-ledger-placement | 5 (2) | 37 | 2 | 54 | 2 | - | `bafyreib2uu55cahrfharm376ox5wfpmb5nt6zl4kdsnb2qctqo7r23jrw4` | all match |
| gaika-junbi | 10 (4) | 89 | 6 | 35 | 5 | gaika-junbi (5 tables) | `bafyreidsvzwqoiutaswefsc2oa2t334xzecidhay3wuo4ltjels5svv34y` | all match |
| global-ontology-atlas | 5 (5) | 5 | 4 | 0 | 0 | - | `bafyreiho5vavros5kfrokfdtai4tjyshroerk37dpopi4of5vtjcuwp6kq` | all match |
| handan-work | 46 (38) | 394 | 25 | 60 | 18 | - | `bafyreidg4opq6erbs67sewnlk5biz5hgdl62bbjtxiwd2eyhsg5b27hxne` | all match |
| hikouki-chosa | 9 (0) | 68 | 6 | 120 | 3 | - | `bafyreid5wnbg6az5f4eqvau64bawsem7mf6cubttgg6bl7kdjbm3kr6d7u` | all match |
| identity-auth-web3 | 7 (7) | 43 | 5 | 0 | 0 | - | `bafyreiddl2t2jsfc42ut6ausgmdtalbamynznlgf7nvbnbcob44xdqpvt4` | all match |
| intellectual-lineage | 7 (0) | 63 | 9 | 656 | 9 | - | `bafyreicxszjjc4vym3ngm2fwejjg3cu7vvr37fwamnmar6hjb3gtauuhaa` | all match |
| jinbutsu-chishiki | 9 (0) | 101 | 10 | 3165 | 10 | - | `bafyreigwts3bq4ku7e4n4s25imcotxmbjftreoxzq6r2ek26vgx2kejy5e` | all match |
| jyuyo-infra | 20 (9) | 156 | 0 | 365 | 0 | jyuyo-infra, seisai, ci-registry (8 tables) | `bafyreiec67kr2k7voxxykjrktxxz4dctxecosm2cgepin5nuromqp44keu` | all match |
| kansei | 14 (13) | 104 | 8 | 4 | 8 | - | `bafyreic5mjfab3kofvddrspxlbt6jyh6oluvxtronbnlynk3vxdz2pnsci` | all match |
| keiji-tetsuzuki | 15 (0) | 135 | 10 | 256 | 4 | - | `bafyreidb35huaxltuwgfceypefrs6jwsnabbda56c6qdvdqsnvze3ytcpq` | all match |
| keishicho-sosa-twin | 10 (0) | 99 | 8 | 380 | 8 | - | `bafyreibrn52gn7da456fc7sqzjkjeznjxwr5xb7wumyysr2perdnr3pldi` | all match |
| kokusai-cyber-sousa | 7 (0) | 66 | 3 | 462 | 3 | - | `bafyreial4iwte5s7m27spkjfgn2wdwvlaplgzvcob62if63choiq2k6674` | all match |
| koshoku | 5 (4) | 42 | 0 | 5 | 0 | koshoku (4 tables) | `bafyreife4dx4d6me67uiyvye22szuhsr22f5abariohsct45fpy7trrp64` | all match |
| koukuugaisha-unko | 14 (14) | 93 | 8 | 0 | 8 | - | `bafyreihhwwqix4ipumzy7fappjte2jlsx4xbvoicbpne5fnuhsiyoiyiga` | all match |
| kuko-kanri | 10 (9) | 55 | 2 | 16 | 1 | - | `bafyreigfs7pnrlr3vhaoml6534km7h4ncfytrciioiz5aayaw5iksqcf4q` | all match |
| murakumo-7735hs-toc | 10 (10) | 45 | 6 | 0 | 0 | - | `bafyreiew6hi7bddlah3b6c5zfjioxrckwyskleutawhrvvo3nk3zmtea7m` | all match |
| network-protocol | 5 (5) | 46 | 4 | 0 | 0 | - | `bafyreiej4ke47vbhp342iyf3hm5hw3ki4jasauzqn3rcslioa6oyyf3w4q` | all match |
| oac-contract-execution | 7 (7) | 72 | 6 | 0 | 6 | - | `bafyreibfn3q2u3kki4x4zxql522bstbok5xlm4vsswuvbx7gccnhxthv6y` | all match |
| shiteki-jinmyaku-e2ee | 11 (0) | 90 | 5 | 38 | 5 | - | `bafyreig64rkizsiweo3pvkvdnkchb5sjkrtkt24igxtle7fkft5oq3mb4e` | all match |
| spacex-starlink-mobile | 16 (16) | 197 | 14 | 0 | 0 | - | `bafyreihzgf7ksog7hvkmylzpfm2hbffzdmimgodzjwlsi5bmbxcxdtegqi` | all match |
| torihiki | 16 (4) | 96 | 10 | 68 | 8 | - | `bafyreieo2ixced5x3jkylmfqvz2pl6uvg3kgkl6ho3ojyatxqzjilsscka` | all match |
| travel-collector | 18 (15) | 143 | 13 | 84 | 11 | travel (9 tables) | `bafyreiefi2f2xptjnqhuek5lj7ppzhcwiaw2gr4f37xieyn2uobzzrc5em` | all match |
| tsuka-kawase | 16 (13) | 126 | 11 | 197 | 8 | tsuka-kawase (2 tables) | `bafyreibets4gc2ksojbtwwlnhwv2kid7yr4vzaganww6wbfrwpvassh544` | all match |

Totals: 302 classes (302 tables, 185 of them empty because the module states no instance), 2,458 properties, 183 relations and 5,965 instances across the 26 primary snapshots (plus 8,689 instances in the 12 `jinbutsu-chishiki` Wave 3 extension shards; 11,854 total for `jinbutsu-chishiki`).

### `jinbutsu-chishiki` Wave 3 Extension Shards (`AWAI-5112`, apex `2fafc7a3`)

Recorded and drift-checked in `ontology/kotoba-domains/jinbutsu-chishiki-wave3-shards.json` (`scripts/jinbutsu-wave3-shards.mts check [--live]`). All 12 extension shards inherit the primary schema and are persisted on Backblaze B2 (`r2Used=false`, `piiExcluded=true`, `fullTextBytesHeld=0`, `0018`/`0024` residual `0`, forbidden properties `0`):

| shard | basisCid | receiptCid | instances | carBytes | live readback |
|---|---|---|---|---|---|
| shard-01 | `bafyreiffrc7yx25tdgdd4lzzyruxcaabndptldhxg3k2bnb5rnxj2cu2qi` | `bafyreigqvhc2fb3ij3ygollnfzo3yooozmy723f26bfr6ugl7t7gylms6i` | 753 | 3026096 | all match |
| shard-02 | `bafyreicmwi6bkgmno4iym5jxouw2fvtl2vzyrpwoyuueoxu46vpezvkeay` | `bafyreic7iasvfej2kptpqsryktuj6zdfbzzwpngtsvmhtcf53fnbui5jgq` | 753 | 2994649 | all match |
| shard-03 | `bafyreieirdl67h7ugzrnud3l5iufulov34gxeqkg2d6thzycnb32qovbla` | `bafyreico53yzt37qjxa7mgt3pgvhn3xw5vowmmg2pqokhp2viycjhyr5ie` | 747 | 2941689 | all match |
| shard-04 | `bafyreia3muc4xiejhyzpwvscrps24umjcmbo4my24g6fluu2acqdr7m7nu` | `bafyreigxtbnzbgx5fx7qf4fdllaoxt7n6epby4mnucm75sgzzkpezk74ti` | 751 | 2958562 | all match |
| shard-05 | `bafyreidemfaq4rjqeoafikeycbk57p2rgyzztv4zbti6mvhwuc36d7mch4` | `bafyreihqpaz5lmkwpbvjlqm6gjynmvn444miilqpmxmnl552elzmugnrbu` | 751 | 2975941 | all match |
| shard-06 | `bafyreihdwo3lcvgkpmtuubmgzxx24xihesarm5k2y4ilohrn4kmgwuptoq` | `bafyreiakbqzzaphazeviy4xngskvwbk55dirt7hu7vw6j6j4svph5iha3m` | 753 | 2928399 | all match |
| shard-07 | `bafyreihknhehcugizoi3snufnzjwx2dkwjo7yq2x3pqvkdhc4yl52wb2qe` | `bafyreie5uhrf4u4pb7xdxmmbvpcqegbjam2nk5gj223tt7iacmk2nivi5e` | 751 | 2950837 | all match |
| shard-08 | `bafyreidjueqv4ff433vcvhhxbmer7jb6blvivnx4szq7btxkmme26omyiy` | `bafyreia2gpszsg2swxdc4mdvlrt4wi6ziip32nkknwrr7oiuvbdsg5pkum` | 747 | 2973204 | all match |
| shard-09 | `bafyreibkzwuisqt44r6zdbhgbrfbtskiigbqkwcsgc3lglpfhgmfjpkwyy` | `bafyreifnfvh4rxlz25ntvzef2atiq3xwlgkd37vtvrsbpd7c554gqk5k6q` | 752 | 2993322 | all match |
| shard-10 | `bafyreigasdl4fanr56nquxyiviaui6f65dnikkp3w5kbkggauy5tkvdevm` | `bafyreidksaepcpgetyjjf32px7udmnlakt7lutm7kjfcjog6qgqpyuiblm` | 754 | 3016295 | all match |
| shard-11 | `bafyreiciih2hfvlvttzvpidxw27zwnxwln7em6cd3dhwdiiilgoq5inlpq` | `bafyreictdviurv4wibfhkpty4456rpjbnbxjbmokvc7mh4ybat4w7seboe` | 751 | 2927456 | all match |
| shard-12 | `bafyreibdcdhagsu3socv35q4lzmjsq3l4bl3nxoyxbzd6veikm7vbqjw6a` | `bafyreiezdz6ms2hwovyhrgzoheu75icyjqjiyccxbg6wgm72uukkksh4yu` | 426 | 1812510 | all match |

The live readback (`ontology/kotoba-domains/<name>.readback.json`) runs on `POST https://yataverse.com/ontology/sql`:

- every class table vs the module: count and sha256 over all declared columns;
- every metadata table (`KotobaModule`, `KotobaKurasu`, `KotobaZokusei`, `KotobaKankei`, `KotobaKansoku`) vs the facts that the module implies, by count and sha256 over all columns;
- one join per relation whose foreign key is a single-valued column with a primary key on the other side, `SELECT COUNT(*) AS n FROM A f JOIN B t ON t.pk = f.fk`. The count must equal the count computed from the module (123 joins; keiji-tetsuzuki `Madoguchi JOIN Kikan` gives 14, as in #434; keishicho-sosa-twin `Keisatsusho JOIN SoshikiBusho` gives 102 and `KengenLink JOIN YakuwariShoku` gives 44);
- the schema-metadata queries and, for the sekai-related modules, the `KotobaKansoku` listing.

## No module silently falls out

`ontology/kotoba-domains/registry.json` lists every apex domain module, either as persisted or as pending with a reason. A persisted entry has the pinned source (commit, path, sha256), the snapshot CID, the storage receipt CID, the counts, the sekai relation where there is one, and the readback file with its sha256. Today 26 are persisted, and `pending` is empty; the apex modules still missing are named above.

`node scripts/kotoba-domains.mts check` (Awai CI `kotoba-domains-drift`) fails on any of these:

- a readback file is missing, or its sha256 differs from the registry;
- a readback is not live, does not match everywhere, or a query failed;
- registry and readback name different snapshots, sources or receipts;
- a registry count differs from the readback;
- the number of class tables differs from the number of classes;
- the sekai relation is missing or stale;
- storage is not B2;
- a pending entry has no reason.

`check --apex DIR` also fails on an apex domain module that is in neither list, on one whose sha256 differs from the pinned one, and on a registry module that the apex no longer has. `check --live` reads every snapshot's `KotobaModule` row back from yataverse.com and compares the source and counts. The tests cover each failure. On the apex side, `yataverse-persist.mts` carries every domain module in the OAC epoch, and an apex test fails if one is missing.

## Commands

```
node scripts/kotoba-domains.mts build    --apex ../network-awai-apex --module NAME[,NAME...]|all [--commit REV]
node scripts/kotoba-domains.mts publish  --module NAME[,NAME...]
node scripts/kotoba-domains.mts readback --apex ../network-awai-apex --module NAME[,NAME...]|all [--commit REV] --live
node scripts/kotoba-domains.mts check    [--apex ../network-awai-apex] [--live]
```

Snapshots and state are kept in `~/.local/share/yataverse/kotoba-domains` (`YATAVERSE_KOTOBA_DOMAINS_DIR`).

## Limitations

- A snapshot is pinned to one apex commit. If a module changes, `check --apex` fails until build, publish and readback run again; `readback` refuses a module whose sha256 or commit differs from the one it built.
- Awai CI runs the offline check, without an apex checkout. A new or changed apex module is caught by `check --apex` and by the apex-side test, not by this repo's CI alone.
- 185 of the 302 class tables are empty, because the module declares the class and states no instance. 9 modules have no instance at all (awai-auth, awai-vm-console, global-ontology-atlas, identity-auth-web3, koukuugaisha-unko, murakumo-7735hs-toc, network-protocol, oac-contract-execution, spacex-starlink-mobile), and kansei has 4. Nothing is filled in.
- Relations without a single-valued foreign key (many-to-many, or no `:foreign-key`) get no join check. 123 of the 183 relations have one.
- Class columns are typed string in the snapshot, whatever the declared range, because the builder compares the cardinality keyword (`:one`) with `one`, without the leading colon. The values are kept as written. Changing this would change every CID, including keiji-tetsuzuki's, so it is left as it is.
- The sekai relation names the epoch head at build time. When a new sekai epoch is cut, the recorded epoch stays valid (it is kept in the history), and the table check only applies while it is the head.
- List-valued properties are stored as comma-joined strings, and map values as JSON text.
