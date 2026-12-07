# B. Per-CID execution origins on a dedicated domain

Status: **decided** (owner, #844 / e13505). This document covers the design that
follows from the decision: which domain, the browser boundaries, PSL and TLS, and
a local isolation test. Nothing here changes DNS, TLS, routes or public settings.

Evidence date: 2026-12-07. Linear: AWAI-297 (item 845).

## B1. Domain candidates

Rules from the dispatch:

- Use only a domain we already control.
- Keep it apart from the management and auth surfaces. It must not be
  itonami.cloud, kotobase.net, auth.kotoba.cloud or yataverse.com, or any
  parent of them.
- Check authority read-only.

How authority was checked (read-only): public DNS NS and A records, RDAP registrar,
and crt.sh certificate history. The Cloudflare API was not used: the stored
wrangler OAuth token has expired, and refreshing it would write to the credential
file. Raw output: `evidence/b-domains/`.

| Domain | Authority (read-only) | Current use | Verdict |
|---|---|---|---|
| itonami.app | Cloudflare NS (everton/vivienne, same pair as our other zones); Cloudflare Registrar; registered 2026-08-14, **expires 2027-08-14** | Yataverse Name plane (JUN-1414): worker route `*.itonami.app/*`, `NAME_PLANE_SUFFIXES ".itonami.app"` in `app-itonami-yataverse/worker/wrangler.jsonc`. Wildcard A. Probes of apex/www/auth/api/admin: 404 or no answer, no auth host seen | **Recommended, as the sublabel `ipfs.itonami.app`** (see B1.1) |
| awai.network | Cloudflare NS; registered 2026-07-20 | Awai product surface | Excluded: product and management surface |
| x402.nexus | Cloudflare NS; registered 2026-07-09 | Payments (nexus-x402) | Excluded: payment surface |
| kotoba-lang.org | Cloudflare NS; registered 2026-08-03 | Language and docs site | Excluded: shared with tooling and docs |
| isekai.network | Cloudflare NS; registered 2026-06-21 | network-isekai product | Excluded: product surface |
| murakumo.cloud | Cloudflare NS | crt.sh: `auth.`, `api.`, `meter.` and other hosts | Excluded: auth surface (`auth.murakumo.cloud` is also a route of the kotobase-authn worker) |
| aozora.app | Cloudflare NS | crt.sh: `auth.`, `pds.`, `appview.`, kotobase test hosts | Excluded: auth surface |
| etzhayyim.com | Cloudflare NS | crt.sh: `authn.`, `atproto.`, `mcp.` | Excluded: auth surface |
| kotoba.cloud | Cloudflare NS | Parent of `auth.kotoba.cloud` | Excluded by rule |
| awai.app | GoDaddy NS (domaincontrol.com) | Not in our Cloudflare account | Excluded: authority not shown |
| itonami.network, yataverse.net | No NS record | None | Excluded: not shown to be ours |

### B1.1 Recommendation: `<cid>.ipfs.itonami.app`

- **Host shape.** Use one label per CID under a dedicated sublabel:
  `https://<cid>.ipfs.itonami.app/`.
  - `<cid>` is CIDv1 in base32 lower case, 59 characters for a raw sha256 CID,
    which fits the 63-character DNS label limit.
  - The gateway rewrites CIDv0 (`Qm…`) and any other base to this form, and
    rejects other labels.
- **PSL entry.** Submit a private-section entry for `ipfs.itonami.app`. Each
  `<cid>.ipfs.itonami.app` then becomes its own site. The Name plane
  (`<name>.itonami.app`) is not affected and keeps working as it does today.
- **Why this domain.**
  - itonami.app already serves user-published content.
  - No auth or management host was seen on it.
  - It is not a parent of any management surface.
  - It is in the same Cloudflare account and NS pair as the Yataverse zone, so
    no new account or registrar is needed.
- **Why not the bare `<cid>.itonami.app`.** Those hosts would share a site with
  every named app in the Name plane. A PSL entry for all of `itonami.app` would
  fix that, but it would also change cookie and site semantics for the Name plane.
  That change belongs to the Name plane's owner, not to this item.

### B1.2 Risks of the recommendation

1. **Expiry blocks PSL.** The PSL requires at least 2 years of registration left
   when the entry is submitted, and itonami.app expires on 2027-08-14. The domain
   must be renewed for several years before submission. This is an owner action.
2. **Shared registrable domain until the PSL entry ships.** The Name plane and the
   CID origins share `itonami.app` (see B3.2). Until the entry ships, a CID site
   can:
   - set a `Domain=itonami.app` cookie that reaches named sites;
   - make requests that count as same-site.
3. **Route overlap.** The app-itonami-yataverse worker already routes
   `*.itonami.app/*`. The archived `network-awai/kotobase-ipfs` config also
   lists `*.itonami.app/*`.
   - A `*.ipfs.itonami.app/*` route is more specific, so it takes precedence.
   - Before cutover, confirm which worker actually holds the live route. This
     could not be read: the API token has expired.
4. **Advanced certificate needed.** Universal SSL covers only one wildcard level,
   so a second-level wildcard needs an advanced certificate (B3.3).
5. **Ownership.** The Name plane and the CID plane would share one zone, and the
   operators for both must agree on route ownership. This is an open question for
   Awai OS/Dev.

Alternative (the owner decides): register a new domain used only for CID origins.
It removes risks 2, 3 and 5. It is outside "only domains we already control", so
it is listed here as an option, not a recommendation.

## B2. Boundaries

Each CID origin is a security principal. The gateway enforces the following.
Items marked *(test)* were checked by the local test in B4.

- **Cookies**
  - The gateway itself sends no `Set-Cookie`.
  - Any cookie a CID page sets in script must be host-only, with no `Domain=`
    attribute. *(test: `Domain=localhost` was refused; the host-only cookie
    stayed on A.)*
  - With the PSL entry, a `Domain=ipfs.itonami.app` or `Domain=itonami.app`
    cookie from a CID page is refused by the browser. Before the entry ships, it
    is accepted. That is the main pre-PSL risk.
  - No CID origin is a cookie target for auth. Auth hosts stay on their own
    domains (B1).
- **Service Worker**
  - A CID page may register a Service Worker only inside its own origin, with a
    maximum scope of `/`. *(test: scope = A's root)*
  - The gateway never sends `Service-Worker-Allowed`.
  - One origin's Service Worker cannot control another origin. *(test: A's SW
    did not intercept B)*
  - Because the bytes are immutable, a Service Worker cannot change what a CID
    serves to a fresh client. It can only change what the same origin sees later.
- **Storage**
  - localStorage, sessionStorage, IndexedDB and Cache Storage are per origin.
    *(test: B saw none of A's)*
  - Storage partitioning applies only to third-party frames, and it is keyed by
    the top-level site.
    - Without a PSL entry, two CID origins framed inside each other share the
      partition key `itonami.app`.
    - In the local test, A framed inside B still saw A's first-party data. Its
      storage was not partitioned under `.localhost` (B4.2).
  - The design therefore relies on origin isolation, not on partitioning.
- **Response headers on every CID response**
  - `Cross-Origin-Opener-Policy: same-origin`
  - `Cross-Origin-Resource-Policy: same-origin`
  - `Origin-Agent-Cluster: ?1`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: no-referrer`
  - The content type comes from the descriptor, not by sniffing.
  - `Cache-Control: public, max-age=31536000, immutable`
  - `ETag` is the CID.
  - CORS is not opened by default.
- **Relative URLs**
  - A bundle's relative links and subresources must resolve inside its own
    origin. *(test: link, image and fetched sub-page all resolved inside A)*
  - Absolute links to other CIDs go to their own origins.

## B3. PSL and TLS

### B3.1 PSL submission

- The request is a pull request to `publicsuffix/list`, adding `ipfs.itonami.app`
  to the private section, with the organisation name and a contact.
- Proof of control is a DNS TXT record at `_psl.ipfs.itonami.app` that holds the
  pull request URL. Adding it is a DNS write, outside this slice.
- The domain needs at least 2 years of registration left (B1.2, risk 1).
- The maintainers expect a rationale. Ours is security isolation of untrusted
  user content on sibling subdomains, which is the use case the private section
  exists for.
- **Lead time.** Review takes weeks to months. After the merge, browsers pick up
  the list in their own release trains: Chrome and Firefox take about one release
  (4–6 weeks), and other clients take longer.
  - Plan for 2–4 months before most clients have it.
  - We do not control this timeline.

### B3.2 Risk without a PSL entry

All `<cid>.ipfs.itonami.app` hosts, and the Name plane, are then one site
(`itonami.app`). The consequences:

- **Cookie tossing.** A CID page can set a `Domain=itonami.app` or
  `Domain=ipfs.itonami.app` cookie, and it reaches every other CID and named site.
- **SameSite cookies are sent.** `SameSite=Lax` and `Strict` cookies of one CID
  are attached to requests started by another CID, because those requests count
  as same-site. CORS still stops the other CID from reading the response.
- **Shared partition key.** Third-party storage partitioning cannot separate CID
  origins from each other.
- **Server checks lose their signal.** `Sec-Fetch-Site: same-site` and the Origin
  header give the server no cross-CID signal.

Mitigations until the PSL entry ships:

- No product may put an auth or session cookie on any `itonami.app` host.
- The Name-plane worker ignores cookies it did not issue.
- For bundles that need no storage, serve
  `Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups`
  without `allow-same-origin`. That gives the page an opaque origin, so it has no
  cookies or storage at all.
- Ship storage-using bundles on CID origins only after the PSL entry is live in
  the target browsers, if the owner decides so. This is an open question for
  Awai OS/Dev.

### B3.3 Wildcard certificate or one per CID

| | Wildcard `*.ipfs.itonami.app` | One certificate per CID |
|---|---|---|
| Issuance | One Advanced Certificate (Cloudflare ACM) or a custom upload. Universal SSL does not cover a second-level wildcard | One per published CID, on demand |
| Certificate Transparency | Logs only the wildcard; CIDs stay private | Every CID is published in CT logs, so app inventory becomes public |
| Rate limits | None per CID | Let's Encrypt allows 50 certificates per registered domain per week. Once `ipfs.itonami.app` is on the PSL, each CID counts as its own registered domain, but issuance per account is still limited and on-demand issuance adds first-load latency |
| Blast radius | One key covers all CID hosts; it is held by Cloudflare, not by us | Per-CID keys |
| Operations | One renewal | Issuance at first request; failures make a CID unreachable |

**Recommendation: one wildcard advanced certificate for `*.ipfs.itonami.app`.**
The CT privacy and the absence of per-CID failure modes outweigh the shared key.
Cloudflare holds and renews the key. That needs the ACM entitlement on the zone,
which is an owner or billing check.

## B4. Local 2-CID isolation test

- **Setup.** Local only. No deploy, DNS, TLS or public setting was touched.
- **Location.** `evidence/b-isolation/`. The harness is `server.mts` and
  `run.mts`; the results are `results.json`, `run.log` and three screenshots.
- **Browser.** System Google Chrome 158.0.8127.108, headless, driven by
  playwright-core 1.49.1.
- **Sites.** Two synthetic sites on `127.0.0.1:47845`, with origins
  `http://<cid>.localhost:47845`.
- **Run.** 2026-12-07T07:16Z.

### B4.1 Results: 14 of 14 checks passed

| Check | Result |
|---|---|
| A: relative link resolves inside A | PASS |
| A: relative subresource resolves inside A and is A's bytes | PASS |
| A: `Domain=localhost` cookie refused; only the host-only cookie is set | PASS |
| A: Service Worker scope is A's origin root | PASS |
| A: A's Service Worker controls A | PASS |
| B cannot read A's cookies | PASS |
| B cannot read A's localStorage | PASS |
| B cannot read A's sessionStorage | PASS |
| B cannot see A's IndexedDB | PASS |
| B cannot see A's Cache Storage | PASS |
| B cannot see A's Service Worker registration | PASS |
| A's Service Worker does not intercept B | PASS |
| B cannot read A's response cross-origin (CORS) | PASS |
| A framed in B sees only A-scoped state | PASS |

Server-side view of the requests B started toward A's `/whoami`:
`cookie: null` and `sec-fetch-site: cross-site`.

### B4.2 What this test does not show

- **`*.localhost` is not a real registrable domain.** Chrome treats sibling
  `*.localhost` hosts as cross-site. That is the state the PSL entry would
  create, so the test models the **post-PSL** case.
  - It does not reproduce the pre-PSL risk in B3.2, where siblings are same-site
    and A's `SameSite=Lax` cookie would be attached.
  - Testing that case needs a real shared parent, for example a hosts-file test
    zone with a local certificate. That is outside "no DNS or TLS changes".
- **Framed storage was not partitioned.** When A was framed inside B, A saw its
  own first-party localStorage and IndexedDB (`ls: "from-A"`, db `cid-db`).
  - This is not a leak to B: B still cannot reach the frame's storage.
  - It does show that partitioning did not separate the contexts here, which is
    why B2 relies on origin isolation.
- **Plain HTTP.** The test ran over HTTP, so `Secure` cookies and HSTS were not
  covered.
