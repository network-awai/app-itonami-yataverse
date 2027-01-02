# 検証レシート v2: Yataverse Ontology SQL 全20 PR 同期・Ostrom 64-hex・実測集計 (`AWAI-5254`)

- **Linear**: `AWAI-5254` (parent `AWAI-5199`, Kotoba Labs) / Bot Item `2008` / Handan Scope `codex:AWAI-5254`
- **検証日時**: `2027-01-02T00:00:00.000Z`
- **スキーマ版**: `awai.spirit-rd.secret-safe-sql.v2` (v1 互換: `awai.spirit-rd.secret-safe-sql.v1`) / エンベロープ版: `n1-envelope-v1`
- **v1 DDL SHA-256 (不変維持)**: `sha256:9df2101325b1467c490d759c8b8b0c3223cab4f6fa388ecc23c4550b546ce91c`
- **v2 DDL SHA-256 (追記テーブル込)**: `sha256:5213fbf042c9166a22e4784194caf3234bf36ca6ddbf4d00b13c02442348de6b`
- **Seed 集計データ**: **20 PR / 120 行** (v1 69 行を先頭完全保持) / `sha256:0046e3e9c24fbc23459fc3b10ce7b68a64c8da000112fd109bf6672e5a1fdc75`
- **Ostrom 64-hex 監査ダイジェスト**: **4 行** / `sha256:d534ad54b99211948c95d404f50a7519b46ff246e8b3eec9b929fd731cdbb168`
- **実測・提案・未測定集計**: **36 行** / `sha256:721dcbccdc04e1aa73080dd70bd178c38b48d40349bd7d661d1e6af368f056a4`
- **決定論的レシート SHA-256**: `sha256:a31cbb376ed11cabf002d12ca2082b9594c08a6b3cce0df9d3dd6394e6343533`
- **総合判定**: `PASS`

## 秘密安全・G2/G3/G8/G10・ADR-0093 ガードレール

- `proposal_only: 1` / `grants_authority: false` / `data_equals_authority: 0` / `pii_excluded: 1` / `r2Used: false`
- 個人情報・Issue 本文・URL・生トランスクリプト・個人ランキング・秘密鍵 **0 件**
- v1 レシート (`docs/evidence/spirit-rd-secret-safe-sql-20270102.{json,md}`) は未変更のまま保持

## マージ済 R&D 20 PR サマリー (`q_rd_track_summary`)

| Track | Issue | PR | Epistemic Class | Metrics | Measured |
| --- | --- | --- | --- | ---: | ---: |
| `itonami-dapp-spirit-panel` | `AWAI-5236` | `cloud-itonami/itonami#1132` | `audit` | 7 | 7 |
| `org-power-of-dynamics-abm` | `AWAI-5200` | `network-awai/network-awai-apex#745` | `synthetic-benchmark` | 8 | 8 |
| `ripo-inc-reverify` | `KOTOBA-1140` | `com-junkawasaki/ripo#13` | `reverification` | 8 | 8 |
| `spirit-deckgl-ui` | `JUN-1904` | `network-awai/app-spirit#6` | `synthetic-benchmark` | 3 | 3 |
| `spirit-field-force` | `JUN-1898` | `network-awai/app-spirit#4` | `synthetic-benchmark` | 9 | 9 |
| `spirit-immunity-to-change-view5` | `JUN-1907` | `com-junkawasaki/org-spirit-in-physics#59` | `synthetic-benchmark` | 4 | 4 |
| `spirit-invisible-influence-llm` | `JUN-1908` | `network-awai/app-spirit#8` | `synthetic-benchmark` | 4 | 4 |
| `spirit-n1-envelope-core` | `JUN-1903` | `com-junkawasaki/org-spirit-in-physics#57` | `synthetic-benchmark` | 2 | 2 |
| `spirit-n1-local-pilot` | `JUN-1902` | `com-junkawasaki/org-spirit-in-physics#56` | `design-only` | 4 | 4 |
| `spirit-pod-survey-ews` | `JUN-1906` | `com-junkawasaki/org-spirit-in-physics#58` | `synthetic-benchmark` | 3 | 3 |
| `spirit-power-of-dynamics` | `JUN-1905` | `network-awai/app-spirit#7` | `synthetic-benchmark` | 4 | 4 |
| `spirit-revisit-guard` | `JUN-1901` | `network-awai/app-spirit#5` | `synthetic-benchmark` | 4 | 4 |
| `spirit-shadow-eval` | `JUN-1899` | `com-junkawasaki/org-spirit-in-physics#54` | `synthetic-benchmark` | 8 | 8 |
| `spirit-wave2-resilience` | `JUN-1900` | `com-junkawasaki/org-spirit-in-physics#55` | `synthetic-benchmark` | 7 | 7 |
| `wakuwaku-org-design` | `AWAI-5196` | `network-awai/network-awai-apex#739` | `external-concept-adaptation` | 9 | 9 |
| `yakuwari-implicit-contract-audit` | `AWAI-5219` | `network-awai/app-yakuwari#28` | `audit` | 6 | 6 |
| `yakuwari-ostrom-missing-contracts` | `AWAI-5225` | `network-awai/app-yakuwari#29` | `audit` | 3 | 3 |
| `yakuwari-policy-audit` | `AWAI-5197` | `network-awai/app-yakuwari#26` | `audit` | 11 | 11 |
| `yakuwari-policy-binding` | `AWAI-5198` | `network-awai/app-yakuwari#27` | `audit` | 9 | 9 |
| `yataverse-secret-safe-sql` | `AWAI-5199` | `network-awai/app-itonami-yataverse#611` | `audit` | 7 | 7 |

## Ostrom 完全 64-hex 監査ダイジェスト (`q_ostrom_contract_digests`)

| PR | Role | SHA-256 | Evidenced/Partial/Missing |
| --- | --- | --- | --- |
| `network-awai/app-yakuwari#28` | `pr28_audit_digest` | `c752eb71c856603129e1baedeec72570ec8c19bcd002dfe9b2e5dc6ce08a17ac` | 2/3/3 |
| `network-awai/app-yakuwari#28` | `pr28_json_sha256` | `34f9dd0fe019271d4790c24804ae20c12a3768d24df03d1ee54cd6af7b098887` | 2/3/3 |
| `network-awai/app-yakuwari#29` | `pr29_json_sha256` | `695f3b26d9f766dc140e1c4880f85b17c3667123d06b7d493876f0dab0d09ee0` | 2/3/3 |
| `network-awai/app-yakuwari#29` | `pr29_post_contract_audit_digest` | `7dab0205b447d547445ead18bce936783d6e501225ebd661957e392385564e12` | 2/3/3 |

## 集計専用スナップショット (`q_empirical_aggregates_summary`)

| Dataset | Window | Status | Metrics | Non-Null | Null (Unmeasured) |
| --- | --- | --- | ---: | ---: | ---: |
| `jun-stale-68-triage-proposal` | `gt30d-snapshot-2027-01-02` | `proposal-only-aggregate` | 9 | 9 | 0 |
| `kotoba-labs-linear-n750` | `2026-10-17..2027-01-02` | `observed-aggregate` | 13 | 13 | 0 |
| `owner-n1-local-pilot` | `awaiting-day0-itonami-app` | `unmeasured` | 2 | 1 | 1 |
| `spirit-pilot-published` | `arxiv-submission-main-tex` | `published-baseline` | 12 | 12 | 0 |

## SQLite × DuckDB 7 クエリ一致検証

- **SQLite**: `3.51.0 2025-06-12 13:14:41 f0ca7bba1c5e232e5d279fad6338121ab55af0c8c68c84cdfb18ba5114dcaapl (64-bit)`
- **DuckDB**: `v1.5.1 (Variegata) 7dbb2e646f`
- `q_rd_track_summary`: 20 行 / 一致=`true`
- `q_n1_envelope_completeness`: 5 行 / 一致=`true`
- `q_secret_safe_audit`: 1 行 / 一致=`true`
- `q_yakuwari_policy_coverage`: 16 行 / 一致=`true`
- `q_ostrom_contract_digests`: 4 行 / 一致=`true`
- `q_empirical_aggregates_summary`: 4 行 / 一致=`true`
- `q_rd_wave_totals`: 1 行 / 一致=`true`

## 暗号・漏洩・SQL 制約の負の対照試験

- 暗号・漏洩バリデータ負の対照: **13/13 PASS**
- SQL CHECK 制約 (SQLite × DuckDB): **12/12 REJECT**

| SQL CHECK 制約 | SQLite | DuckDB |
| --- | --- | --- |
| `reject_unlogged_revisit_status` | REJECT | REJECT |
| `reject_non_aes_gcm_cipher_suite` | REJECT | REJECT |
| `reject_invalid_kdf` | REJECT | REJECT |
| `reject_invalid_lag_day` | REJECT | REJECT |
| `reject_invalid_metadata_scope` | REJECT | REJECT |
| `reject_missing_payload_and_cid` | REJECT | REJECT |
| `reject_authority_escalation_rd_track_runs` | REJECT | REJECT |
| `reject_invalid_observation_status_empirical` | REJECT | REJECT |
| `reject_pii_not_excluded_empirical` | REJECT | REJECT |
| `reject_authority_escalation_empirical` | REJECT | REJECT |
| `reject_short_digest_ostrom` | REJECT | REJECT |
| `reject_authority_escalation_ostrom` | REJECT | REJECT |

- JSON レシート: [spirit-rd-secret-safe-sql-v2-20270102.json](./spirit-rd-secret-safe-sql-v2-20270102.json)
