# source.android.com (?hl=ja) Redistributable OSDK Pack Integration

Palantir/Yataverse OSDK ontology integration referencing **only** the cleaned, legally redistributable `source.android.com (?hl=ja)` ontology and technical search pack (`source-android-ja-redistributable-2026-12-03`).

## Clean Pack & Storage Pointers

- **Source Ontology RID**: `ri.ontology.main.ontology.source-android-ja`
- **Yataverse OSDK Model ID**: `source-android-ja` (`ri.ontology.yataverse.ontology.source-android-ja`)
- **Verified Root CID**: `bafyreihaylgtjjse46hahevxvk653nwuzztapmcic3q2l2qca7n75rzznm` (`4,706` B, SHA-256 `e0c2cd34a644e78e0392b7aabdddb6d4ce6607b04816e1a5ea0207dbfec7396b`)
- **Verified Pack Structure**: `9` leaf raw blocks (`12,631,235` B total payload), `2` CARv1 chunks (`12,636,775` B total CAR bytes), `10/10` blocks verified
- **Corpus Scope**: `4,763` clean pages included (`58` excluded), `747` sections, `49,956` headings, `51,507` links, `10,516` entities
- **Live Yataverse Pin Status (`https://yataverse.com`)**: Already pinned and verified (do not re-run `car-put`)
  - `part-001.car` (`9` leaf blocks, `12,631,972` B): receipt `bafyreihtp65xzqmvhp3e4v6rqujrxeikpnrxpoqcy23qbxbkkolrnz6z5m`
  - `part-002.car` (`1` root DAG-CBOR block, `4,803` B): receipt `bafyreiegkmrzpi2z2loqrkmhfmgk3as466yrnezp5vkrbjiwui5d2totpy`
- **Private DataLad Repository**: `https://github.com/network-awai/data-source-android-ja` (PR #1, branch `update/redistributable-pack`, with `9/9` live `https://yataverse.com/ipfs/<cid>` git-annex URLs registered; zero third-party blobs stored in Git)

## Compliance Guardrails (Enforced in OSDK Schema & Validators)

1. **Per-Page Attribution**: Every registered `SourceAndroidCleanPage` record requires an `originalUrl` on `https://source.android.com/` (with zero `authuser=` query parameters) and the AOSP `"modifications based on"` attribution notice in both English and Japanese (enforced via `register-clean-aosp-page` submission criteria and `assertCleanPageAttributionCompliant`).
2. **Dual License References**: References both **Apache License, Version 2.0** ([licenses/LICENSE-APACHE-2.0.txt](licenses/LICENSE-APACHE-2.0.txt), SHA-256 `cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30`) and **Creative Commons Attribution 4.0 International (CC BY 4.0)** (`https://creativecommons.org/licenses/by/4.0/legalcode`), as summarized in [NOTICE-AND-TRADEMARKS.md](NOTICE-AND-TRADEMARKS.md).
3. **Trademarks & Non-Endorsement**: Preserves Android (Google LLC) and Java/OpenJDK (Oracle) trademark notices and the independent non-endorsement disclaimer.
4. **Permitted Use & ML Training Prohibition**: Strictly restricted to **`ontology-indexing`** and **`technical-search`** only. **Machine learning model training, AI model training, and LLM pretraining/fine-tuning are strictly prohibited** (`schedule-source-android-recrawl` and `assertPermittedUse` reject any other use).
5. **Future Re-crawl Throttle Cap (`msg_f49be0e5487a`)**: Any scheduled or manual future re-crawl against `source.android.com` MUST enforce **`<= 2 req/s`**, **`concurrency <= 4`**, and **`respectRobotsTxt = true`** (enforced in both `schedule-source-android-recrawl` submission criteria and `assertRecrawlThrottleCompliant`).

## Verification & Regeneration

Run from the repository root with Node 24 and pnpm:

```sh
pnpm osdk:compile:check source-android-ja
node examples/source-android-ja/build.mts
node --test test/osdk/source-android-ja.test.mts
```

After updating [ontology.mts](ontology.mts), recompile [source-android-ja.model.json](source-android-ja.model.json) in a task worktree with `pnpm osdk:compile source-android-ja`.
