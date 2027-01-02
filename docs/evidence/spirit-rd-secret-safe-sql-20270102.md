# Wave 4a 検証レシート: Yataverse Ontology SQL 秘密安全保存スキーマ (`AWAI-5199`)

- **Linear**: `AWAI-5199` (parent `AWAI-5196`, Kotoba Labs) / Bot Item `1852` / Handan Scope `codex:AWAI-5199`
- **検証日時**: `2027-01-02T00:00:00.000Z`
- **スキーマ版**: `awai.spirit-rd.secret-safe-sql.v1` / エンベロープ版: `n1-envelope-v1` / バンドル版: `awai.spirit.n1-envelope-bundle.v1`
- **DDL SHA-256**: `sha256:9df2101325b1467c490d759c8b8b0c3223cab4f6fa388ecc23c4550b546ce91c`
- **Seed 集計データ SHA-256** (69 行 / 9 マージ済 PR): `sha256:a59849ea0b30e29178bb69f622ea325f88ba8b086a33b8829f64627fa82bedd9`
- **決定論的レシート SHA-256**: `sha256:82d29b310dfb5d03592ab15a3a2e57c4f1528c46c875afca29ea0c8b65f95ac0`
- **総合判定**: `PASS`

## 秘密安全・権限制御ガードレール

- `proposal_only: 1` / `grants_authority: false` / `data_equals_authority: 0` / `r2Used: false`
- `cipher_suite: "AES-256-GCM"` / `kdf: "HKDF-SHA256"` / `metadata_scope: "exploratory-within-person-only"`
- 暗号鍵・平文・PII 保存ゼロ（デモ用 CSPRNG 鍵はメモリ内一時利用後にゼロ消去、`keyPersisted: false`）
- ポート `8788` / 本番 DNS / 本番バケットへの変更ゼロ

## R&D 9 PR 集計サマリー (`q_rd_track_summary`)

| Track | Issue | PR | Epistemic Class | Metrics | Measured |
| --- | --- | --- | --- | ---: | ---: |
| `ripo-inc-reverify` | `KOTOBA-1140` | `com-junkawasaki/ripo#13` | `reverification` | 8 | 8 |
| `spirit-field-force` | `JUN-1898` | `network-awai/app-spirit#4` | `synthetic-benchmark` | 9 | 9 |
| `spirit-n1-local-pilot` | `JUN-1902` | `com-junkawasaki/org-spirit-in-physics#56` | `design-only` | 4 | 4 |
| `spirit-revisit-guard` | `JUN-1901` | `network-awai/app-spirit#5` | `synthetic-benchmark` | 4 | 4 |
| `spirit-shadow-eval` | `JUN-1899` | `com-junkawasaki/org-spirit-in-physics#54` | `synthetic-benchmark` | 8 | 8 |
| `spirit-wave2-resilience` | `JUN-1900` | `com-junkawasaki/org-spirit-in-physics#55` | `synthetic-benchmark` | 7 | 7 |
| `wakuwaku-org-design` | `AWAI-5196` | `network-awai/network-awai-apex#739` | `external-concept-adaptation` | 9 | 9 |
| `yakuwari-policy-audit` | `AWAI-5197` | `network-awai/app-yakuwari#26` | `audit` | 11 | 11 |
| `yakuwari-policy-binding` | `AWAI-5198` | `network-awai/app-yakuwari#27` | `audit` | 9 | 9 |

## SQLite × DuckDB 4クエリ一致検証

- **SQLite**: `3.51.0 2025-06-12 13:14:41 f0ca7bba1c5e232e5d279fad6338121ab55af0c8c68c84cdfb18ba5114dcaapl (64-bit)`
- **DuckDB**: `v1.5.1 (Variegata) 7dbb2e646f`
- `q_rd_track_summary`: 9 行 / 一致=`true` / `sha256:7541872ccedf8d9d245ea987836548c49e913da73f538d3e4125ff631c32201b`
- `q_n1_envelope_completeness`: 5 行 / 一致=`true`
- `q_secret_safe_audit`: 1 行 / 一致=`true` (全件 `total=5`, 違反件数すべて `0`)
- `q_yakuwari_policy_coverage`: 16 行 / 一致=`true` (`18/39 → 39/39`)

## 暗号・漏洩・SQL 制約の負の対照試験

- 暗号・漏洩バリデータ負の対照: **11/11 PASS** (誤鍵・改ざん暗号文・改ざんタグ・AAD lag 改ざん・`unlogged`・平文キー・シークレット正規表現)

| SQL CHECK 制約 | SQLite | DuckDB |
| --- | --- | --- |
| `reject_unlogged_revisit_status` | REJECT | REJECT |
| `reject_non_aes_gcm_cipher_suite` | REJECT | REJECT |
| `reject_invalid_kdf` | REJECT | REJECT |
| `reject_invalid_lag_day` | REJECT | REJECT |
| `reject_invalid_metadata_scope` | REJECT | REJECT |
| `reject_missing_payload_and_cid` | REJECT | REJECT |
| `reject_authority_escalation_rd_track_runs` | REJECT | REJECT |

- JSON レシート: [spirit-rd-secret-safe-sql-20270102.json](./spirit-rd-secret-safe-sql-20270102.json)
