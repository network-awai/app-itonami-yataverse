# F. Opaque-origin execution on yataverse.com (option 1): implementation and local verification

Status: **Draft.** Code, tests and local evidence only. Nothing is deployed. DNS, TLS,
`READ_FALLBACK_URL` and every fallback are unchanged.

**`/run` stays off.** Off is the technical default: the route answers only when `RUN_EXECUTION`
is exactly `on`, and `worker/wrangler.jsonc` does not set it, so the deployed Worker would answer
404 on `/run`. Turning it on in production is a separate owner decision (owner msg_951e1414e589).
It also waits for condition (a) to be met (§F3, §F6, §F7). The origin choice is deferred (F-O6).

- Linear: AWAI-297 (item 845). Approval: owner #844/e13766. Spec: msg_fedb237f4e20.
- Design: [B](b-cid-origins.md) and the option comparison with acceptance conditions (a)–(c)
  from the #845 report §2.1, repeated in §F3 below.

## F1. What changes

| Part | File | What it does |
|---|---|---|
| Execution path | `worker/src/run.mts`, hooked in `worker/src/index.mts` | `GET`/`HEAD /run/<cid>/<path>`: the root must be a CIDv1 sha2-256 dag-pb UnixFS **directory**. A path names a file in it; a directory answers with its `index.html`. Every response, errors included, carries `Content-Security-Policy: sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads; frame-ancestors 'self'; object-src 'none'`. There is no `allow-same-origin`, no `Set-Cookie`, no `WWW-Authenticate`, and `Access-Control-Allow-Origin: *` without credentials. The handler reads no cookie or `Authorization` header |
| `/ipfs` | unchanged | Raw bytes as an `attachment`, as before. `test/worker-run.test.mts` pins the headers, the 504 `read-fallback-unreachable` on a B2 miss with an unreachable fallback, and the 404. It also checks that `/ipfs/<dir>` stays an attachment with no CSP when `/run` is on |
| Host broker | `src/run-host-broker.mts` | Creates the `/run/<cid>/` frame with `sandbox` (no `allow-same-origin`), `credentialless`, `allow=""` and `referrerpolicy=no-referrer`. It accepts a message only from that exact frame (`event.source`) while it holds its first document. It requires the `"null"` origin but does not trust it. It is deny-by-default, and every granted operation still goes to `invoke`, the canonical `kotoba-client-runtime` broker with each-operation consent. A second load closes it |
| Shared helpers | `worker/src/names.mts` | `typeOf`, `segmentsOf`, `checkChunks` and `LoadError` are exported for reuse; their behaviour is unchanged |

**Why a path, `/run/<cid>/`, and not a query mode.** A page's relative URLs must resolve under
its CID. With `/run/<cid>/` as the base, `app.js` resolves to `/run/<cid>/app.js`. With a query
mode (`/ipfs/<cid>?mode=run`), relative URLs drop the query and land on `/ipfs/...`, which serves
attachments. A separate prefix also keeps `/ipfs` byte-for-byte unchanged, and needs no new host,
DNS record or certificate.

**Limits that are deliberate.**
- A raw block or a single-file root is refused (400 `run-needs-a-unixfs-directory`), because a
  content type comes from a file name.
- The read deny list applies to every block of the file, as on name hosts.

## F2. Tests in CI

- `test/worker-run.test.mts`: 8 tests. They cover the `/ipfs` pins, `/run` off by default,
  index, files, redirects, HEAD and 304, credentials ignored (identical response with and
  without `Cookie`/`Authorization`), refusals keeping the sandbox header, the deny list, the
  fallback 504, and `RUN_FRAME_ANCESTORS` validation.
- `test/run-host-broker.test.mts`: 6 tests with a fake window. They cover the frame attributes,
  granted calls reaching `invoke` once each, the negatives (wrong source, no source, non-opaque
  origin, not-granted operation, malformed message, before load), deny by default, consent
  refusal, a `Response` bridged without headers, and navigation closing the broker.

## F3. Local verification in real engines (2026-12-07)

Harness: [`evidence/f-sandbox/server.mts`](evidence/f-sandbox/server.mts) runs the real Worker
`handle()` over an in-memory B2 with two synthetic CIDs (A, B) on `https://localhost:8443`, with
a self-signed certificate. [`run.mts`](evidence/f-sandbox/run.mts) drives Playwright
(`playwright-core` 1.49.1). For each client it:

1. seeds four host-only cookies on the host: `Strict`, `Lax`, `None`, and one with no
   `SameSite`;
2. opens a host page with brokered frames A and B, plus one frame with **no** sandbox attribute,
   to test the header alone;
3. opens B top-level.

The server records the cookie **names** and whether `Authorization` was present on every request.

Results: [`evidence/f-sandbox/results.json`](evidence/f-sandbox/results.json), with screenshots
next to it.

| Check | Chromium 131.0.6778.33 | Firefox 132.0 | WebKit 18.2 |
|---|---|---|---|
| **P4** execution render mode (`/run` serves the page, module script, image and fetch under the CID) | pass | pass | pass |
| **T10** CSP sandbox from the header alone (bare frame and top-level): `origin` is `"null"` | pass | pass | pass |
| No cookie access (`document.cookie` read and write throw); no cookie set by a CID afterwards | pass | pass | pass |
| No storage: localStorage, sessionStorage, IndexedDB, Cache Storage | pass (all throw) | pass | pass |
| No Service Worker | pass (throws) | pass (rejects) | pass (throws) |
| No cross-frame access (parent, the other CID) | pass | pass | pass |
| `fetch(..., {credentials:'include'})` from the page | fails (CORS `*`) as intended | same | same |
| Broker: granted `echo` reaches `invoke` once per frame | pass | pass | pass |
| Broker: not-granted `secret.read` refused | pass | pass | pass |
| Broker: the other frame's messages refused as `wrong-source` | pass | pass | pass |
| `Authorization` on any `/run` request | none | none | none |
| **(a) No cookie on any `/run` request** | **fail**: see below | **fail** | **fail** |

Which seeded cookie names reached the server on `/run` requests:

| Request | Chromium | Firefox | WebKit |
|---|---|---|---|
| Frame navigation (the first load) | brokered frames (`credentialless`): **none**; bare frame: all four | all four | all four |
| Top-level navigation | all four | not observed: served from the HTTP cache | all four |
| Image (`no-cors`) from the page | `None` | `None`, no-`SameSite` | all four |
| `fetch` (`cors`) from the page | `None` (with `credentials:'include'`) | `None`, no-`SameSite` | all four |
| Module script (`cors`, same-origin credentials) | none | none | none |

**Reading.** The sandbox does what it should *inside* the page: no cookie, storage, Service Worker
or cross-frame access, in all three engines, from the header alone. It does **not** stop the
browser from **sending** cookies that the execution host already holds:

- on the first navigation, in every engine except a Chromium `credentialless` frame;
- on top-level navigation;
- on some subresource requests. WebKit sends even `Strict` and `Lax` cookies on an image or a
  fetch from the opaque page.

So acceptance condition (a) holds only if **the execution host holds no cookies at all**. Headers
on `/run` cannot achieve it. Ways to meet it, for the owner to choose; none is implemented here:

1. **A cookie-free host.** yataverse.com sets no cookie anywhere: not the Worker (true today), not
   a Cloudflare feature (for example bot management cookies), and no `*.yataverse.com` host sets
   `Domain=yataverse.com`. This is P3, made a rule and checked live. Then nothing exists to send.
2. A Chromium-only `credentialless` frame covers the first navigation in Chromium only.
3. A dedicated execution host does not help on its own: a `Domain=yataverse.com` cookie still
   reaches it.
4. `Clear-Site-Data: "cookies"` on `/run` would erase every yataverse.com cookie. Not proposed.

## F4. Unverified clients

Each of these is **unverified**: no run was possible here.

- Tauri on macOS (WKWebView in the app shell). Playwright WebKit 18.2 is the engine, not the
  shell; ITP and storage policies differ.
- Tauri on Windows (WebView2).
- Tauri on Linux (WebKitGTK).
- Android WebView (Awai Android, Tauri mobile).
- iOS / iPadOS WKWebView and Safari.
- Branded Chrome and Edge stable, Firefox ESR, and mobile Chrome/Firefox.
- The live yataverse.com: not deployed. Its Cloudflare features and current cookies are not
  checked.

## F5. Open items

| # | Item | Owner |
|---|---|---|
| F-O1 | Choose how condition (a) is met (§F3 options); option 1 needs a live cookie audit of yataverse.com and every `*.yataverse.com` host | owner, Node Ops |
| F-O2 | The broker takes `invoke` from the canonical `kotoba-client-runtime`; no product wires it yet. Before calling a product integrated, its builder must import the canonical module | product owners |
| F-O3 | The clients in §F4 | Dev |
| F-O4 | `/run` stays off (`RUN_EXECUTION` unset). Turning it on and deploying are separate, approved operations | owner |
| F-O6 | **Deferred** (owner msg_dfd05822530e, 2026-12-07). Neither option is chosen, and `/run` stays off. F7a is not chosen because buying a new domain would reverse the #844 decision not to buy one. Enabling `/run` needs a new owner decision that cites the §F6 cookie audit, the F7a cost (§F7) and #844 | owner |
| F-O7 | Read-only check of the Cloudflare zone's cookie-setting features for yataverse.com (bot management, challenge and similar cookies) once the wrangler token is renewed. They are unknown in §F6 | Node Ops |
| F-O5 | `frame-ancestors 'self'` by default; Awai apps on other origins need `RUN_FRAME_ANCESTORS` | owner |

## F6. Cookie audit of the public yataverse.com routes (read-only, 2026-12-07T15:06Z)

Method: plain HTTPS `HEAD` and `GET` from Node `fetch`, with no cookie sent, redirects not
followed, no login and no form. Only these were recorded: whether `Set-Cookie` was present, its
attribute **names**, and whether the cookie name has a `__Host-` or `__Secure-` prefix. No cookie
name or value was recorded.

Hosts: the apex, `www`, `api`, `datoms`, `wiki`, `search`, `auth`, `ipfs`, `ipns`, and one
`<cid>.ipfs` host. These come from the earlier DNS map and from the worker configs that name
yataverse.com hosts. Script: [`evidence/f-sandbox/cookie-audit.mts`](evidence/f-sandbox/cookie-audit.mts).
Results: [`evidence/f-sandbox/cookie-audit-2026-12-07.json`](evidence/f-sandbox/cookie-audit-2026-12-07.json).

| Host | Paths (HEAD and GET) | Result | `Set-Cookie` |
|---|---|---|---|
| `yataverse.com` | `/`, `/health`, `/.well-known/did.json` | 200 | **none** |
| `yataverse.com` | `/ipfs/<stored CID>` | 200 | **none** |
| `yataverse.com` | `/ipfs/<CID not in B2>` | 504 (fallback) | **none** |
| `yataverse.com` | `/ipfs/<CID>` read from the fallback | timeout at 15 s | not observed |
| `yataverse.com` | `/run/x/`, `/no-such-route` | 404 (`/run` is not deployed) | **none** |
| `datoms.yataverse.com` | `/` 200; `/health`, `/.well-known/did.json` 405 | answered | **none** |
| `wiki.yataverse.com` | `/` and `/health` 200; `/.well-known/did.json` 404 | answered | **none** |
| `ipfs.yataverse.com` (the `READ_FALLBACK_URL` reader) | all three | timeout at 8 s | not observed |
| `<cid>.ipfs.yataverse.com` | all three | TLS handshake failure: no certificate | not observed |
| `www`, `api`, `search`, `auth`, `ipns` | all three | no DNS record (`ENOTFOUND`) | n/a |

**Reading.**

- No answering yataverse.com route set a cookie on a cookie-less request.
- This is an observation, not a guarantee:
  - A Cloudflare zone feature can add a cookie only under some conditions. Bot management and
    challenge cookies are examples. Those settings are **unknown**: the wrangler token has
    expired, and it was not refreshed.
  - A host that did not answer (`ipfs.`) could not be checked.
  - A future host or Worker change could add a cookie.
- So option 1 rests on an **operating rule**: no yataverse.com host and no Cloudflare feature
  sets a cookie, ever, enforced by review and a live check.

## F7. Alternative: a separate execution domain where cookies cannot arrive

Serve `/run/<cid>/` only from a **dedicated registrable domain** that hosts nothing else. An
example is `yatacid.dev`, from the domain research for B (layout 7 in [B](b-cid-origins.md)). The
host page stays on yataverse.com, or in an Awai app, and frames
`https://<exec-domain>/run/<cid>/` through the same broker. `openRunFrame` already takes the
execution origin as a parameter.

Why cookies cannot arrive:

- A browser sends a request only the cookies **in scope for the target host**. Cookies of
  yataverse.com or its subdomains, including `Domain=yataverse.com`, are never in scope for
  another registrable domain.
- The only parties that can create a cookie for `<exec-domain>` are its own hosts, the Worker on
  it and its Cloudflare zone. The domain serves only the `/run` code, which never sets a cookie
  (pinned by `test/worker-run.test.mts`). The CID pages themselves cannot set one: they are
  opaque, as tested in §F3.
- So condition (a) holds **by construction** on the first navigation, on top-level navigation and
  on every subresource, in every client. It does not depend on SameSite behaviour, which differs
  between engines (§F3: WebKit sends `Strict` cookies from opaque pages).
- What is left is one zone's settings: no cookie-setting Cloudflare feature on that zone. That is
  a single checklist item, with no rule spread across every yataverse.com host.

Two variants:

| | F7a: one execution host, opaque sandbox (not chosen; F-O6) | F7b: per-CID subdomains plus a PSL entry (layout 7) |
|---|---|---|
| URL | `https://<exec-domain>/run/<cid>/` | `https://<cid>.<exec-domain>/` |
| Isolation between CIDs | Opaque origin per page, as in option 1. No per-CID storage, which is constraint (c) | Real per-CID origins, with storage, after the PSL entry is picked up |
| Condition (a) | **Holds by construction** (above) | Holds by construction, and the PSL also stops CID-to-CID cookies |
| PSL | **Not needed** | Needed. Blocked today on the 2,000–3,000 users threshold; needs a term of 2+ years, a `_psl` record, and an abuse site with mailboxes |
| Cost class | One ordinary domain, about USD 10–13 a year (domain research, 2026-12-07); Universal SSL covers it; no ACM | The same domain with a term of 3+ years (about USD 31–36 for 3 years), plus running the abuse site and mailboxes |
| Client effects | The frame is cross-site to the host page. The opaque page has no storage either way, so third-party storage partitioning changes nothing. `frame-ancestors` must list each host origin (`RUN_FRAME_ANCESTORS`) | Same, plus PSL pickup per client: months for Apple and Linux webviews, during which the sandbox stays the fallback |
| Lead time | Purchase, a DNS zone, Worker route and settings; days | Weeks to months for PSL review, plus client pickup |
| Code change | Docs-level now. Before go-live: answer `/run` only on the execution host, and keep `RUN_EXECUTION` off on yataverse.com | Per-host routing and B's acceptance tests T1–T11 |

**Comparison on condition (a).**

| | Option 1 on yataverse.com | F7a separate domain |
|---|---|---|
| First navigation (frame) | Fails if any yataverse.com cookie exists (§F3), except in a Chromium `credentialless` frame | Holds: no cookie exists in scope |
| Top-level navigation | Fails if any cookie exists | Holds |
| Subresources from the page | Fails for `SameSite=None` cookies, and in WebKit for all of them | Holds |
| What keeps it true | An operating rule over every yataverse.com host and its Cloudflare zone, forever (§F6) | Code that never sets a cookie, plus one zone's settings |
| Cost | none | one domain |

Not done here, because each is a separate approved operation:

- buying the domain;
- creating DNS records;
- TLS;
- the Worker route;
- deploying.

Verification once a staging host exists:

- rerun the §F3 harness with the host page and the execution host on two different sites;
- seed cookies on both;
- record that no `/run` request carries a cookie in each client;
- rerun the §F6 audit on the execution domain.
