# S0 usage measurement (保存量・転送量・原価の見込み)

Tracking: [AWAI-3997](https://linear.app/kotobalabs/issue/AWAI-3997). Design:
[ADR 0053](https://github.com/network-awai/network-awai-apex/blob/main/docs/adr/0053-capacity-plans-and-subscription.md)
§段階 S0 — record storage, transfer and a cost estimate once a day, and write what cannot be
measured as `unknown`, never 0.

## Run

```bash
node scripts/usage/s0.mts --out <ledger.jsonl>
```

It authorizes with a B2 key, lists every version under the key's prefix with
`b2_list_file_versions` (API v4), prints one JSON record and appends it to `--out`.
Pure logic is in `scripts/usage/s0-core.mts`, tested by `test/usage-s0.test.mts`.

## Key

- `yataverse-usage-ro`, created 2026-12-05: bucket `yataverse-blocks`, prefix `ipld/`,
  capabilities `listBuckets` `listFiles` `readFiles`, no expiry.
- Read from `~/.config/yataverse/usage-ro-key.json` (or `YATAVERSE_USAGE_KEY_FILE`). The script
  refuses a file readable by group or others, a key not restricted to one bucket, and a key with any
  `write*`, `delete*` or `bypass*` capability.
- Checked on 2026-12-05 with the key alone: listing `ipld/` is allowed; listing the bucket root or
  another bucket, writing or hiding under `ipld/`, and listing keys are refused.

## Record

| Field | Meaning |
|---|---|
| `storage.current` | names whose newest version is an upload — what readers see |
| `storage.stored` | every uploaded version — what B2 stores and bills |
| `storage.*.byClass` | `blocks`, `drive-packs`, `e2ee-packs`, `receipts`, `other`, from the store layout in `worker/src/index.mts` |
| `storage.awaiDrive` | Drive packs plus E2EE packs (stored versions) |
| `cost.storageUsdPerMonth` | `stored` bytes × the rate in `cost.rate` (source URL and date recorded) |
| `perAccount`, `quotaRatio`, `transfer`, `cost.transferUsdPerMonth` | `unknown`, with the reason |

Why the `unknown` fields stay unknown:

- **Per account:** plain Drive packs carry no requester (owner decision 2026-11-18). E2EE pack
  owners live in the registry Durable Object, which the script does not read.
- **Quota ratio:** no `CapacityGrant` exists until ADR 0053 S1.
- **Transfer:** needs a Cloudflare API token that can read analytics.
- **Cost rate:** $6.95 per TB (10^12 bytes) per 30 days, read from
  <https://www.backblaze.com/pricing.md> on 2026-12-05. The 10 GB free tier is account-wide and the
  account holds other buckets, so no free tier is applied here.

## First record (2026-12-05T07:20:52Z)

| | files | bytes |
|---|---:|---:|
| current | 14,798 | 1,740,992,544 |
| stored | 16,163 | 1,830,098,890 |
| stored: blocks | 13,898 | 1,735,103,391 |
| stored: drive-packs | 88 | 93,629,717 |
| stored: e2ee-packs | 0 | 0 |
| stored: receipts | 2,177 | 1,365,782 |

Estimated storage cost: USD 0.01 per month. Two list calls, about 6 seconds.

The daily run is not scheduled yet; S0 counts as done after 7 daily records.
