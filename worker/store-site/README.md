# store-site

Serves `https://store.itonami.app` without a Cloudflare DNS token (`AWAI-4412` / `AWAI-3758`).
The `_dnslink` record of that name is not read while the route `store.itonami.app/*` exists.

## Automatic root resolution

- `wrangler.jsonc` keeps `SITE_ROOT` (`bafybeia5x5bu4jqgsrm2h3zqxleyfran7rtnmgouybu2xds6tsitpcv3au`, r118 / seq 9) as the immutable pinned fallback and `MIN_POINTER_SEQUENCE` (`"9"`) as the anti-downgrade floor.
- `gad`'s 15-minute `awai-app-store-sync.timer` runs `scripts/app-store-sync.mts` with `scripts/store-site-auto-update.mts`, verifies any new release (`live-verified`, `receipt-verified`, or `gad-built-verified` via UnixFS pack + CAR upload + readback verification), and publishes `storeSiteRoot` in the B2-backed `awai.app-store-sync.v1` snapshot.
- On every `GET`/`HEAD` (cached in-isolate for 60s as plain data, 15s backoff on fallback), this Worker reads `SYNC_API_URL` (`https://yataverse.com/api/v1/app-store-sync?source=b2&face=bot-profiles&relationType=exact-match`), requires `snapshotSource === "b2-latest"` and `pointerSequence >= MIN_POINTER_SEQUENCE`, independently verifies `index.html` and `site-manifest.json` from `https://yataverse.com/ipfs/<cid>` using `verifyBlock`, and checks manifest `schema`, `pointerSequence`, `catalogRevision`, `manifestSha256`, `appCount`, and `sourceRevision`.
- Any failure, timeout, non-`b2-latest` source, downgrade attempt, or verification mismatch fails closed cleanly to `env.SITE_ROOT`.
- Diagnostic headers on every `GET`/`HEAD` response:
  - `x-store-site-root`: active root CID served
  - `x-store-site-root-source`: `b2-latest` or `pinned`
  - `x-store-site-pointer-sequence`: active pointer sequence when known

## Manual verification & rollback

- **Check live:** `curl -sI https://store.itonami.app/site-manifest.json` and read `https://store.itonami.app/site-manifest.json`.
- **Look first:** the same site also answers on the `workers.dev` address of `store-site`.
- **Instant pin kill switch:** set `"PINNED_ONLY": "1"` in `worker/store-site/wrangler.jsonc` and deploy (skips sync lookup completely and serves `env.SITE_ROOT`).
- **Rollback Worker version:** `pnpm exec wrangler rollback --config worker/store-site/wrangler.jsonc` (previous r118 pinned version: `b8af7926-0ed4-4022-8bc4-f5c164623b7f`).
- **Way back to DNS:** delete the route `store.itonami.app/*` only after updating `_dnslink.store.itonami.app` to the current root.
- **When a DNS token exists** and the record is updated by `store/site/sync-from-pointer.mts` (awai-os): delete the route first, or this Worker keeps showing its own root.
