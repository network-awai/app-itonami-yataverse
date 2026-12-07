# F. Opaque-origin execution on yataverse.com (option 1): implementation and local verification

Status: **Draft.** Code, tests and local evidence only. Nothing is deployed. DNS, TLS,
`READ_FALLBACK_URL` and every fallback are unchanged. The route is off unless `RUN_EXECUTION`
is `on`, and `worker/wrangler.jsonc` does not set it.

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
| F-O4 | Turning `/run` on (`RUN_EXECUTION`) and deploying are separate, approved operations | owner |
| F-O5 | `frame-ancestors 'self'` by default; Awai apps on other origins need `RUN_FRAME_ANCESTORS` | owner |
