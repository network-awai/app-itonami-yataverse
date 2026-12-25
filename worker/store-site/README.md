# store-site

Serves `https://store.itonami.app` from the site root in `wrangler.jsonc` (`SITE_ROOT`).
The `_dnslink` record of that name is not read while the route `store.itonami.app/*` exists.

- **New release:** upload the site to Yataverse, set `SITE_ROOT`, merge, and run
  `wrangler deploy --config worker/store-site/wrangler.jsonc` from main. Then read
  `https://store.itonami.app/site-manifest.json`.
- **Look first:** the same site also answers on the `workers.dev` address of `store-site`.
- **Way back:** delete the route `store.itonami.app/*`. The name plane then serves the root in the `_dnslink` record again.
- **When a DNS token exists** and the record is updated by `store/site/sync-from-pointer.mts` (awai-os): delete the
  route first, or this Worker keeps showing its own root.
