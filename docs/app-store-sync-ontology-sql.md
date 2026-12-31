# App Store & Cloud Sites Sync Ontology SQL (`app-store-sync`)

Canonical single source of truth reconciling `https://itonami.cloud` and `https://store.itonami.app` against `network-awai/awai-os` (`codex:AWAI-3758`, `codex:AWAI-4412`, `AWAI-3729`, Bot Item `1552`).

- **Domain ID / RID**: `app-store-sync` / `ri.ontology.yataverse.domain.app-store-sync`
- **JSON Schema**: `awai.app-store-sync.v1`
- **Storage Plane**: Backblaze B2 (`<B2_PREFIX>app-store-sync-latest/v1.json` + content-addressed JSON block and CARv1 snapshot) with verified in-repo seed fallback. Zero Durable Objects migrations, zero R2 (`r2Used: false`).
- **Privacy & Safety**: `fullTextBytesHeld: 0`, `piiExcluded: true`, `proposalOnly: true`, `grantsAuthority: false`. Zero writes to `gftdcojp/*` (`open-business.json` is strictly read-only metadata). Zero secrets in commits/logs (ADR-0093).

## Ontology SQL Tables & View

| Table / View | PascalCase Alias | Primary Key | Description |
| --- | --- | --- | --- |
| `cloud_site_apps` | `CloudSiteApp` | `site_key` | Entries from `itonami.cloud/sites/`, `marketplace.json` (800 ISIC/ISCO/UNSPSC), `open-business.json` (read-only blueprints), and `public-bot-app-profiles`. |
| `store_catalog_apps` | `StoreCatalogApp` | `package_id` | Shipped Android packages from `network-awai/awai-os` signed catalog + live `store.itonami.app/site-manifest.json` presence + `Catalog.java` allowlist-only entries. |
| `app_correspondence` | `AppCorrespondence` | `mapping_id` | Deterministic correspondences: `exact-match`, `classification-only`, `handover-pair`, `store-only`, `cloud-only`, `allowlist-only`. |
| `v_app_sync_drift` | `AppSyncDrift` | `drift_id` | Drift summary comparing `live_site_rev` vs `repo_catalog_rev`, `live_site_pointer_seq` vs `repo_pointer_seq`, expiry status, days until expiry, counts by `relation_type`, and stale/unlinked lists. |

### Columns

- `cloud_site_apps`: `site_key` (`string`), `org` (`string`), `repo` (`string`), `status` (`string`), `repository_url` (`string`), `app_url` (`string`), `classification_family` (`string`), `classification_code` (`string`), `source_face` (`string`), `observed_at` (`string`).
- `store_catalog_apps`: `package_id` (`string`), `display_name` (`string`), `version_name` (`string`), `version_code` (`long`), `sha256` (`string`), `signer_key_id` (`string`), `repo_pointer_seq` (`long`), `repo_catalog_rev` (`long`), `repo_expires_at` (`string`), `live_site_rev` (`long`), `live_site_pointer_seq` (`long`), `is_allowlist_only` (`boolean`), `handover_target_id` (`string`), `source_url` (`string`), `observed_at` (`string`).
- `app_correspondence`: `mapping_id` (`string`), `package_id` (`string`), `site_key` (`string`), `classification_code` (`string`), `relation_type` (`string`), `confidence` (`double`), `evidence_ref` (`string`), `updated_at` (`string`).
- `v_app_sync_drift`: `drift_id` (`string`), `sync_status` (`string`), `live_site_rev` (`long`), `repo_catalog_rev` (`long`), `catalog_rev_delta` (`long`), `live_site_pointer_seq` (`long`), `repo_pointer_seq` (`long`), `pointer_seq_delta` (`long`), `live_site_expires_at` (`string`), `repo_pointer_expires_at` (`string`), `live_site_expired` (`boolean`), `repo_pointer_expired` (`boolean`), `days_until_expiry` (`long`), `live_site_days_until_expiry` (`long`), `exact_match_count` (`long`), `classification_only_count` (`long`), `handover_pair_count` (`long`), `store_only_count` (`long`), `cloud_only_count` (`long`), `allowlist_only_count` (`long`), `unlinked_store_apps_json` (`string`), `stale_store_apps_json` (`string`), `unlinked_cloud_sites_json` (`string`), `observed_at` (`string`).

### Example SQL Queries

```sql
-- Drift & expiry summary
SELECT drift_id, sync_status, live_site_rev, repo_catalog_rev, catalog_rev_delta,
       live_site_pointer_seq, repo_pointer_seq, pointer_seq_delta,
       live_site_expired, repo_pointer_expired, days_until_expiry,
       exact_match_count, classification_only_count, handover_pair_count,
       store_only_count, cloud_only_count, allowlist_only_count
FROM v_app_sync_drift;

-- Correspondence breakdown
SELECT relation_type, COUNT(*) AS mapping_count
FROM app_correspondence
GROUP BY relation_type
ORDER BY relation_type;

-- Cross-face exact and classification matches
SELECT c.mapping_id, c.relation_type, c.package_id, s.display_name, c.site_key,
       cs.app_url, c.classification_code, c.confidence
FROM app_correspondence c
LEFT JOIN store_catalog_apps s ON c.package_id = s.package_id
LEFT JOIN cloud_site_apps cs ON c.site_key = cs.site_key
WHERE c.relation_type IN ('exact-match', 'classification-only')
ORDER BY c.relation_type, c.package_id, c.site_key;

-- Allowlist-only apps (e.g., network.itonami.soudan, network.itonami.bengoshi)
SELECT package_id, source_url, repo_catalog_rev, observed_at
FROM store_catalog_apps
WHERE is_allowlist_only = TRUE
ORDER BY package_id;
```

## HTTP API & Read-Only CORS Contract

| Method | Path | Purpose |
| --- | --- | --- |
| `GET`, `HEAD`, `OPTIONS` | `/api/v1/app-store-sync` | Full `awai.app-store-sync.v1` JSON snapshot. Optional `?relationType=...`, `?face=sites|marketplace|open-business|bot-profiles|all`, `?source=auto|b2|seeded` (`source=b2` fails closed with `syncStatus: "unmeasured"` when no B2 snapshot is published). |
| `PUT` | `/api/v1/app-store-sync/latest` | Non-browser authenticated (CACAO or gateway write token) update of B2 pointer `<B2_PREFIX>app-store-sync-latest/v1.json`. |
| `GET`, `HEAD`, `OPTIONS` | `/ontology/v1/domains/app-store-sync/objects` | Defaults to `AppCorrespondence` (`limit=250`, `< 256 KiB`) returning `correspondences`, `rows`, `objects`, `storePointer`, `summary`, `driftView`, and `sqlQueries` with `cloud-itonami` PR #903 consumer fields (`id`, `matchKind`, `packageId`, `storeName`, `cloudOrg`, `cloudRepo`, `handoverTargetPackageId`, `classificationCode`, `note`) alongside canonical SQL columns. Explicit `?type=CloudSiteApp|StoreCatalogApp|AppCorrespondence|AppSyncDrift`, `?relationType=...`, `?q=...`, `?limit=1..250`, `?offset=0..10000`. |
| `GET`, `HEAD`, `OPTIONS` | `/ontology/v1/domains/app-store-sync/objects/:type/:pk` | Single object row plus `outboundLinks`. |
| `POST`, `OPTIONS` | `/ontology/v1/domains/app-store-sync/sql` | Bounded read-only SQL (`{ sql, params?, limit? }`). Rejects DDL/DML/multi-statement/unknown tables with `400`. |
| `GET`, `HEAD` | `/ontology/v1/domains/app-store-sync` | Unified public domain catalog entry. |

### CORS Policy

Allowed browser origins (exact HTTPS match, never wildcard `*`, zero credentials, `Vary: Origin`, `403` for unlisted origins):
- All 14 `PRODUCTION_WEB_ORIGINS` (including `https://itonami.cloud`, `https://yataverse.com`, `https://awai.network`, `https://itonami.app`)
- `https://store.itonami.app`

### Consumer Contract (`awai.app-store-sync.v1`)

```json
{
  "ok": true,
  "schema": "awai.app-store-sync.v1",
  "domainId": "app-store-sync",
  "generatedAt": "2026-12-24T12:14:10.521Z",
  "syncStatus": "drift-detected",
  "unmeasuredReason": null,
  "basisCid": "bafyreieio37enpw4gwsvxpxjeh3f63v7ihbswxjtkobk4wyurnf3q4akly",
  "snapshotSource": "seeded-verified",
  "proposalOnly": true,
  "grantsAuthority": false,
  "r2Used": false,
  "fullTextBytesHeld": 0,
  "piiExcluded": true,
  "storePointer": {
    "liveSiteRev": 109,
    "liveSitePointerSeq": 3,
    "liveSiteExpiresAt": "2026-12-21T23:59:59.000Z",
    "liveSiteExpired": true,
    "repoCatalogRev": 115,
    "repoPointerSeq": 6,
    "repoPointerExpiresAt": "2027-01-15T16:34:45.000Z",
    "repoPointerExpired": false,
    "daysUntilExpiry": 22,
    "catalogRevDelta": 6,
    "pointerSeqDelta": 3
  },
  "summary": {},
  "driftView": {},
  "correspondences": [],
  "cloudSiteApps": [],
  "storeCatalogApps": [],
  "sqlQueries": {}
}
```

When required store upstreams (`storeSiteManifest`, `repoPointerEnvelope`, `repoCatalogEnvelope`) or a requested B2 snapshot (`?source=b2`) are unreachable or corrupt, the engine returns `syncStatus: "unmeasured"` with `null` values for unmeasured numeric/boolean fields instead of fabricating `0` or `"in-sync"`.

## CLI & Continuous Sync Trigger (Zero `.sh`/`.mjs`)

```sh
# Validate live upstreams & run SQL conformance checks (no writes)
node scripts/app-store-sync.mts sync --mode validate-only

# Write snapshot JSON + CARv1 (default out: /Volumes/Extreme SSD/261201-development/.tmp/app-store-sync)
node scripts/app-store-sync.mts sync --mode validate-and-execute

# Update repo seed snapshot & generated .mts module
node scripts/app-store-sync.mts sync --mode validate-and-execute --write-repo-seed

# Publish to Backblaze B2 (requires YATAVERSE_WRITE_TOKEN env var; never committed)
node scripts/app-store-sync.mts sync --mode validate-and-execute --publish-b2 --endpoint https://yataverse.com

# Offline validation + Ontology SQL query check
node scripts/app-store-sync.mts check

# Emit continuous sync trigger specs (gad systemd user timer at /home/gad/.config/systemd/user/awai-app-store-sync.{service,timer} using /home/gad/.config/yataverse-app-store-sync.env; OnCalendar=*:0/15, RandomizedDelaySec=60, Persistent=true)
node scripts/app-store-sync.mts trigger-spec --format systemd
node scripts/app-store-sync.mts trigger-spec --format orca
```

## Zero-DNS-Token Automatic `store-site` Root Updates (`AWAI-4412` / `AWAI-3758`)

`store.itonami.app` is served by `worker/store-site` without a Cloudflare DNS API token (`Zone:DNS:Edit`/`Read`). Design decision `yataverse.store-site.auto-root` selects `a-b2-sync-dynamic-root-with-pinned-floor` (`requiresOwner: false`):

1. **`storeSiteRoot` inside `awai.app-store-sync.v1`**: Optional verified metadata validated by `validateStoreSiteRoot()` with exact keys `cid` (canonical CIDv1 `dag-pb` `sha2-256`), `pointerSequence`, `catalogRevision`, `sourceRevision`, `manifestSha256`, `appCount`, `verifiedAt`, and `source` (`live-verified | gad-built-verified | receipt-verified`).
2. **Producer (`scripts/store-site-auto-update.mts` + `scripts/app-store-sync.mts`)**:
   - Runs every 15 min on `gad` via `awai-app-store-sync.timer` (`OnCalendar=*:0/15`, `RandomizedDelaySec=60`, `Persistent=true` — avoiding monotonic `OnBootSec=`/`OnUnitActiveSec=` so `Persistent=true` works across re-enables instead of leaving `active (elapsed)` / `Trigger: n/a`) with `--auto-build-store-site --refresh-awai-os --awai-os-dir /home/gad/workspaces/awai-os --store-site-receipt /home/gad/.local/state/awai-store-site/last-receipt.json` (supersedes the masked legacy `awai-store-site-sync.{service,timer}` unit).
   - Emits `store-site-correspondence.json` (`{ schema, entries }` contract expected by `awai-os/store/site/build.mjs`), and atomically refreshes `--store-site-receipt` (`last-receipt.json`, `0600`) on verified `validate-and-execute` runs so receipts never drift stale.
   - When `repo` is ahead of live, checks explicit CID, live root, receipt CID, then builds `store/site/build.mjs`, verifies file SHA-256 digests, packs UnixFS CARs, uploads missing blocks to `POST /ipfs/` with `YATAVERSE_WRITE_TOKEN`, and independently verifies readback over `/ipfs/<cid>` before publishing `storeSiteRoot` into Backblaze B2 (`r2Used: false`).
3. **Consumer (`worker/store-site/index.mts`)**:
   - Reads `SYNC_API_URL` (`https://yataverse.com/api/v1/app-store-sync?source=b2&face=bot-profiles&relationType=exact-match`, 5s timeout, 60s plain-object isolate cache, 15s fallback backoff).
   - Accepts dynamic `storeSiteRoot` only when `snapshotSource === "b2-latest"`, `pointerSequence >= MIN_POINTER_SEQUENCE` (floor `"9"`), `index.html` and `site-manifest.json` exist in the UnixFS directory, every fetched block passes `verifyBlock`, and manifest `schema`/`pointerSequence`/`catalogRevision`/`manifestSha256`/`appCount`/`sourceRevision` all match.
   - Fails closed to immutable `env.SITE_ROOT` (`bafybeia5x5bu4jqgsrm2h3zqxleyfran7rtnmgouybu2xds6tsitpcv3au`, r118 / seq 9) on any error, downgrade attempt, or mismatch.
   - Emits `x-store-site-root`, `x-store-site-root-source` (`b2-latest` or `pinned`), and `x-store-site-pointer-sequence`.

### Verification & Rollback

```sh
# Verify live store-site headers and manifest
curl -sD - https://store.itonami.app/site-manifest.json | head -n 30

# Verify B2-backed app-store-sync publishes storeSiteRoot
curl -sS 'https://yataverse.com/api/v1/app-store-sync?source=b2&face=bot-profiles&relationType=exact-match'

# Instant pin kill switch (skips sync API completely): set "PINNED_ONLY": "1" in worker/store-site/wrangler.jsonc and deploy
pnpm exec wrangler deploy --config worker/store-site/wrangler.jsonc

# Rollback Worker to previous r118 pinned version (b8af7926-0ed4-4022-8bc4-f5c164623b7f)
pnpm exec wrangler rollback --config worker/store-site/wrangler.jsonc
```
