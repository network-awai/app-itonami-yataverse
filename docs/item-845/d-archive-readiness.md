# D. Archive readiness for the 12 retired-service repos

Status: readiness assessment only. No repo was archived. Linear: AWAI-297
(item 845). Evidence date: 2026-12-07.

## D0. Sources

- **Repo state.** `gh api repos/<r>`: archived flag, visibility, default branch,
  last push. HEAD SHA from `commits/<branch>`. Tags and releases from the API;
  **none of the 12 repos has a tag or a release.**
- **Deploy config.** Worker names and routes come from every `wrangler.json(c)`
  at that HEAD.
- **What is not covered: the live state.** The Cloudflare API token on 21mbp has
  expired, and refreshing it would write a credential. So "deployed now" is
  **unknown** for every worker. The table shows what the repo *would* deploy.
- **Inbound references.** Two sources:
  - inventory rows that name a host the repo's worker serves (all groups, runtime
    rows);
  - GitHub code search for the repo name in our four orgs, excluding the repo
    itself. Code search is known to miss results, so treat it as a lower bound.
- **Deploy owner.** For a repo with workflows: its GitHub Actions `production`
  environment, with secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
  The environment's admin is the repo owner. No bot owner is recorded except
  `kotobase-b2` for the B2/R2 storage.
- **What to keep.** In every case:
  - keep the repo itself, archived, read-only, never deleted;
  - record the HEAD SHA in the Linear issue;
  - export the wrangler configs and the list of workflow secret **names** (not
    values) to `evidence/`.

## D1. Readiness table

| # | Repo | Visibility, archived? | HEAD (main) | Workers and routes in config | Inbound references | Deploy owner | Clear before archiving | Ready? |
|---|---|---|---|---|---|---|---|---|
| 1 | network-awai/kotobase-control-plane | private, **no**, pushed 2026-12-07T00:12Z (active) | `a42cf6790e462ab98cc5f5d6f35318a82d4d0007` | `kotobase-authn`: **auth.kotoba.cloud, auth.murakumo.cloud**, auth.kotobase.net · `net-kotobase` (api-gateway): kotobase.net, www., datomic., smtp., kotobase-d1.aozora.app, kotobase.gftd.ai/* · `kotobase-cf-wasm-*` (graph-database): datoms.kotobase.net, **datoms.yataverse.com**, witness1/2.kotobase.net, kotobase-cf-wasm-testnet.aozora.app · `kotobase-protocols-worker`: atproto., graphql., gremlin., pinning., s3., sparql.kotobase.net · `kotobase-status`: status.kotobase.net · `kotobase-mail`: mail-ingest.kotobase.net · `inga-replica-testnet`, `kotoba-cloud-storage`: no routes | Host refs, all groups: kotobase.net 8,410 rows / 116 repos; s3. 39/19; atproto. 31/16; auth.kotobase.net 35/5; datomic. 4/2 | Actions `production` environment, with 19 workflows including authn, graph-database, api-gateway, protocols-worker and b2-dr-drill | 1. **The live auth issuer** (`auth.kotoba.cloud`, `auth.murakumo.cloud`) is deployed from here. Per C-Q11 (decided), its deploy source moves to `network-awai/awai-authn`, keeping worker names, bindings and host contracts. The cutover needs the owner's confirmation, and archiving is decided in #844. 2. `datoms.yataverse.com` is a live Yataverse name; give it an owner repo. 3. The R2 binding `KOTOBASE_R2` → `kotobase-graph-database-production` holds the only copy of 5 unsecured bundles (A4); keep the bucket until A4 is resolved. 4. The B2 DR drill workflow. 5. The `kotobase.gftd.ai/*` route belongs to GFTD: **do not touch**; report it to the owner | **No.** Live auth and an active repo |
| 2 | network-awai/kotobase-docs | public, **yes** (already archived) | `0de23e969cab8ae909e69c697b850b2e5815fb5a` | none | docs.kotobase.net 2 rows / 1 repo | — | — | Done |
| 3 | kotoba-lang/kotobase-worker-shell | public, **no**, pushed 2026-11-16 | `fcb140d44bfb3a730d3b5575f4f8060ce788a3b6` | none (library: CACAO verification, R2 store, query dialects) | Code search: kotoba-lang/kotobase. 39 inventory rows mention the name | none (no workflows) | Confirm whether kotoba-lang/kotobase, or the protocols worker in #1, imports it as a dependency at runtime. An archived repo stays fetchable for git deps, so archiving does not break builds; it only stops changes. The CACAO verifier here holds the `aud` logic (C2), so decide whether C's verifier change lands here or in its successor | **Almost.** Needs a decision on where C2's verifier change lands |
| 4 | network-awai/kotobase-ipfs | private, **yes** | `5d2f0f44a0eab19d72fe1fa7dcb1eb053910352d` | `net-kotobase-ipfs`: ipfs.kotobase.net, ipni.kotobase.net, *.ipfs/ipns.yataverse.com, *.ipfs/ipns.itonami.cloud, ipfs.itonami.cloud, ipns.itonami.cloud, **yataverse.com**, **`*.itonami.app/*`** · `net-kotobase-private-ipni-drain`: no routes | ipfs.kotobase.net 58/24; ipni. 59/17; *.ipni. 42/14. Code search: kotoba-lang/amu, kotoba-lang/kotoba-lang | unknown (repo archived; a deployed worker may still exist) | The repo is archived, but its config claims `yataverse.com` and `*.itonami.app/*`, which the live Yataverse worker also claims. **Confirm with read access to the Cloudflare account that `net-kotobase-ipfs` is not deployed**, or that it no longer holds those routes, before B adds `*.ipfs.itonami.app` | Repo done; **worker state unknown** |
| 5 | network-awai/kotobase-search-origin | private, **yes** | `11f911cbfdae1d2b0d6de1a68aa5b329555036a1` | `net-kotobase-search-origin`: search.kotobase.net, **search.yataverse.com** | search.kotobase.net 6 rows / 1 repo | unknown | `search.yataverse.com` is a Yataverse name served by an archived repo. Confirm the live owner, or retire the route | Repo done; route owner unknown |
| 6 | network-awai/kotobase-engine-worker | private, **yes** | `51b3176b3123c0a724b3909707e20157d49597ed` | `kotobase-engine-candidate` (several envs): backend.kotobase.net | backend.kotobase.net 20 rows / 17 repos | unknown | The 17 repos with `backend.kotobase.net` are group C (C-Q5) | Repo done; references remain |
| 7 | network-awai/app-itonami-kotobase-storage-d1 | public, **no**, pushed 2026-11-21 | `172f6bd622a40a46abd16d09cf327b11491d5ec9` | `kotobase-storage-d1`: kotobase-storage-d1.aozora.app | Code search: kotoba-lang/kotoba-lang, kotoba-lang/kotobase | Actions (test.yml only; no deploy workflow) | 1. Find out whether the D1 database behind it holds data that is not elsewhere. 2. Decide whether the two kotoba-lang references are runtime or docs. 3. Retire the route on aozora.app, which is a DNS/route change and out of scope here | **No.** Data ownership unknown |
| 8 | network-awai/kotobase-commoncrawler | private, **no**, pushed 2026-09-24 | `9572365b6678f136bfb86dc860bca4cb97a0a6e1` | none (ingestion job; writes to kotobase.net through `IStore`) | 19 inventory rows mention the name; no code-search hits | Actions (ci.yml only) | No live target (kotobase.net is gone). Nothing depends on it | **Yes** |
| 9 | network-awai/kotobase-delegation-rootkeys | public, **no**, pushed 2026-08-19 | `6cc2f27acd7ddf0f99b28203a135e618059e5222` | none (a public mirror "fetched over plain HTTPS" of `com-junkawasaki/root` `manifest/delegation-rootkeys/`) | 5 inventory rows. Edges fetch it at runtime by design | none | Archiving keeps raw files readable, so fetchers keep working. But the mirror can no longer be **updated**: a root-key rotation in `com-junkawasaki/root` would not reach edges. Move the mirror to a non-kotobase repo, or decide that rotations stop (Dev/Decision) | **No.** A key-distribution decision is needed |
| 10 | network-awai/kotobase-control-plane-retired | private, **yes** | `2e4d7e0384f538c731ff11ef3c697ff9a1fefca1` | `ai-gftd-project-kotobase`: no routes | 1 row | — | GFTD-named worker: **not touched**, only listed | Done (repo) |
| 11 | network-awai/kotobase-cypher | private, **yes** | `a1065c2d7e063cfe330231ed511ff29af3b3f099` | `net-kotobase-cypher`: cypher.kotobase.net | cypher. 4 rows / 2 repos | unknown | Group C references only | Done (repo) |
| 12 | network-awai/kotobase-lake-worker | private, **yes** | `df1b6f8ad96a54826b6615de28d053856aff9729` | `net-kotobase-lake`: lake.kotobase.net | no row names lake.kotobase.net | unknown | — | Done (repo) |

## D2. Summary

- **Already archived (7):** kotobase-docs, kotobase-ipfs,
  kotobase-search-origin, kotobase-engine-worker, kotobase-control-plane-retired,
  kotobase-cypher, kotobase-lake-worker.
  - Two of them, kotobase-ipfs and kotobase-search-origin, carry routes on live
    Yataverse names in their configs (`yataverse.com`, `*.itonami.app/*`,
    `search.yataverse.com`). Their deployed state is unknown.
- **Ready to archive now (1):** kotobase-commoncrawler.
- **Ready after one decision (1):** kotobase-worker-shell (where C2's verifier
  change lands).
- **Blocked (3):**
  - kotobase-control-plane: live auth issuer, Yataverse `datoms.` route, the R2
    bucket that holds A4's bytes, and a GFTD route;
  - app-itonami-kotobase-storage-d1: D1 data ownership;
  - kotobase-delegation-rootkeys: key-mirror updates.

Evidence to keep, for every repo:

- the HEAD SHA above;
- the wrangler configs;
- the workflow and secret names.

No tags exist, so the SHA is the version of record. Archiving makes a repo
read-only and keeps it fetchable. It does not delete workers, routes, buckets
or secrets; retiring those is a separate, approved operation.
