# B. Per-CID execution origins on a dedicated domain

Status: **decided** (owner, #844 / e13505). This document covers the design that
follows from the decision:

- which domain to use;
- the cookie boundary each choice gives, and the conditions under which per-CID
  cookie isolation holds;
- the other browser boundaries;
- PSL and TLS;
- acceptance tests that must pass on the real domain before go-live;
- a local isolation test.

Nothing here changes DNS, TLS, routes or public settings. Evidence date:
2026-12-07. Linear: AWAI-297 (item 845).

Revision 2 (review of PR #251 at 5de033b): B1–B4 were rewritten around the
RFC 6265 cookie-domain rule. Revision 1 assumed that a PSL entry for
`ipfs.itonami.app` alone isolates CID origins. **That is wrong.** B0 explains
why.

## B0. The rule that decides cookie isolation

[RFC 6265 §5.3](https://httpwg.org/specs/rfc6265.html#storage-model) (storage
model) treats a `Set-Cookie` with `Domain=D`, received from request host `H`, as
follows:

1. **Step 5.** If `D` is a public suffix:
   - if `D` equals `H`, the cookie becomes host-only;
   - otherwise the cookie is **ignored**.
2. **Step 6.** If `H` does not domain-match `D` (`H == D`, or `H` ends with
   `"." + D`), the cookie is **ignored**.
3. Otherwise the cookie is stored for `D`. It is then **sent to every host that
   domain-matches `D`**. Sending never consults the PSL.

Three consequences follow:

- **What the PSL check covers.** It applies only to the `Domain` value itself.
  An entry for `ipfs.itonami.app` makes `Domain=ipfs.itonami.app` fail. It says
  nothing about `Domain=itonami.app`, because `itonami.app` is not a public
  suffix unless it is listed itself.
- **Which ancestors a CID page may use.** Under the RFC, a page on `H` may set a
  cookie for **any ancestor of `H` that is not a public suffix**.
- **Who can reach a CID host.** A cookie that any host sets for an ancestor
  domain is sent to every CID host below that ancestor. This includes the apex,
  a Name-plane site, or any other subdomain.

Chromium adds a check that the RFC does not require: the `Domain` must have the
same registrable domain (eTLD+1) as `H`. With that check, a CID page whose own
host is a registrable domain cannot set a cookie for its parent. This is
implementation behaviour, not a guarantee:

- other engines are unverified;
- it does nothing about cookies that **other** hosts set for the parent.

The design does not rely on it. Test T2 (B5) measures it.

**The isolation condition (RFC-sufficient).** Let `H` be a CID host. Only `H`'s
own cookies can reach `H` when both of these hold:

1. **Every proper ancestor of `H` is a public suffix in the browser's PSL.** Then
   no host anywhere can store a cookie that domain-matches `H`, except a cookie
   for `H` itself. Hosts below `H` could also set one, but the gateway serves no
   hosts below a CID label.
2. **Nothing serves a subdomain of `H`.** The gateway accepts only exactly
   `<cid>.<suffix>`.

When condition 1 does not hold for some ancestor `A`, isolation depends on
**every** host under `A` never setting `Domain=A`. That includes every CID page
running untrusted script. It cannot be guaranteed except by:

- a CSP sandbox without `allow-same-origin` on every page under `A`; or
- an implementation check such as Chromium's.

## B1. Which cookies can reach a CID origin, by domain choice

Notation:

- *own*: host-only cookies set by `H` itself (always present, and wanted);
- *parent-set*: `Domain=<ancestor>` cookies set by some host under that ancestor;
- *CID-tossed*: `Domain=<ancestor>` cookies set by script in another CID page.

| # | Layout | PSL entries | Cookies that can reach `<cid>` host | Per-CID isolation |
|---|---|---|---|---|
| 1 | `<cid>.itonami.app` | none | own; `Domain=itonami.app` set by **any** host under itonami.app: the apex, any Name-plane site, any other CID | **No.** Every CID and every named site can toss cookies to all others |
| 2 | `<cid>.itonami.app` | `itonami.app` | own only. `Domain=itonami.app` is rejected from every subdomain (step 5); from the apex it becomes host-only for the apex | **Yes** (RFC-sufficient). Side effect: every Name-plane site also becomes its own site |
| 3 | `<cid>.ipfs.itonami.app` | `ipfs.itonami.app` only | own; **parent-set** `Domain=itonami.app` from the apex or any Name-plane site (these hosts' registrable domain is itonami.app, so even Chromium accepts them); **CID-tossed** `Domain=itonami.app`, which the RFC permits and Chromium's same-registrable-domain check probably rejects (to be measured by T2). `Domain=ipfs.itonami.app` is rejected | **No.** Named sites run user-published script and can set `Domain=itonami.app`. This was revision 1's recommendation; it is withdrawn |
| 4 | `<cid>.ipfs.itonami.app` | none | own; `Domain=ipfs.itonami.app` and `Domain=itonami.app` from any CID or named site | **No** |
| 5 | `<cid>.ipfs.itonami.app` | `itonami.app` **and** `ipfs.itonami.app` | own only. Both ancestors are public suffixes, so both `Domain=` values are rejected from every host below them | **Yes** (RFC-sufficient). Same Name-plane side effect as row 2 |
| 6 | `<cid>.<new-domain>` | none | own; `Domain=<new-domain>` from any CID page or from any other host on the new domain | **No.** Registering a separate domain only separates CIDs from *other products*, not from each other |
| 7 | `<cid>.<new-domain>` | `<new-domain>` | own only | **Yes** (RFC-sufficient). One entry; no other product is affected |
| 8 | `<cid>.ipfs.<new-domain>` | `ipfs.<new-domain>` only | own; `Domain=<new-domain>` from the apex or any other host on the new domain, and CID-tossed as in row 3 | Only if **no** host on `<new-domain>` other than CID hosts ever serves content. A CID page can still set `Domain=<new-domain>` under the RFC. Not sufficient by itself |

Rows 2, 5 and 7 are the only layouts where isolation follows from the RFC alone.
In every other row it depends on extra conditions (B1.2).

### B1.1 Domain candidates (authority checked read-only)

Rules from the dispatch:

- use only a domain we already control;
- keep it apart from the management and auth surfaces (not itonami.cloud,
  kotobase.net, auth.kotoba.cloud or yataverse.com, nor a parent of them);
- check authority read-only.

The checks used DNS NS and A records, RDAP and crt.sh. The Cloudflare API was not
used: the stored token has expired and was not refreshed. Raw output is in
`evidence/b-domains/`.

| Domain | Authority | Current use | Verdict |
|---|---|---|---|
| itonami.app | Cloudflare NS (everton/vivienne, our pair); Cloudflare Registrar; registered 2026-08-14, **expires 2027-08-14** | Yataverse Name plane (JUN-1414): route `*.itonami.app/*`, `NAME_PLANE_SUFFIXES ".itonami.app"`; wildcard A; no auth host seen | **Only existing candidate**, and only in layout 5 (or 2) |
| awai.network, x402.nexus, kotoba-lang.org, isekai.network | Cloudflare NS | Product, payment or docs surfaces | Excluded: layout 7 would need the whole domain on the PSL, which breaks those products' own cookies |
| murakumo.cloud, aozora.app, etzhayyim.com | Cloudflare NS | crt.sh shows auth hosts (`auth.`, `authn.`, `pds.`) | Excluded: auth surface |
| kotoba.cloud | Cloudflare NS | Parent of `auth.kotoba.cloud` | Excluded by rule |
| awai.app | GoDaddy NS | Not in our account | Excluded: authority not shown |
| itonami.network, yataverse.net | No NS | None | Excluded: not shown to be ours |

### B1.2 Recommendation

1. **Preferred: layout 7, a new domain used only for CID origins, with the whole
   domain listed in the PSL private section.**
   - This is the only layout that needs a single PSL entry and changes nothing
     for any existing product.
   - The apex serves nothing, or a static page that sets no cookie.
   - Registering the domain is outside "domains we already control", so it is
     the **owner's decision**.
2. **Within existing domains: layout 5, `<cid>.ipfs.itonami.app`, with both
   `itonami.app` and `ipfs.itonami.app` in the PSL private section.**
   - Listing `itonami.app` makes every Name-plane site its own site. For a plane
     that serves user-published apps, that is the right isolation too.
   - It still changes the Name plane's cookie semantics: no cookie can be shared
     across named sites. The Name-plane owner must agree. This is an open
     question for Awai OS/Dev.
   - Layout 2 (`<cid>.itonami.app`) also isolates. However, CID labels and Name
     labels would then share one namespace, so the `ipfs.` label is kept.
3. **Not acceptable: layouts 1, 3, 4, 6 and 8.** In these, isolation depends on
   hosts that run untrusted script never setting a parent cookie.

If go-live must happen before the PSL entries are live in the target clients,
then until they are:

- every CID page is served with
  `Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups`,
  **without** `allow-same-origin`;
- the page then has an opaque origin, cannot read or write `document.cookie`, and
  has no storage or Service Worker;
- storage-using bundles wait for the PSL entries.

### B1.3 Risks

1. **itonami.app expiry.** The PSL requires at least 2 years of registration left
   at submission, and itonami.app expires on 2027-08-14. It must be renewed
   first (owner action). This applies equally to a new domain.
2. **PSL timing is outside our control.** Each browser and webview has its own
   PSL copy (B3.1). Until a client has the entry, it behaves like layout 4 or 6,
   with no isolation.
3. **Name-plane impact (layout 5 only).** See B1.2.
4. **Route overlap.** The live Yataverse worker routes `*.itonami.app/*`, and the
   archived `kotobase-ipfs` config claims the same route. Confirm the live owner
   before adding `*.ipfs.itonami.app/*`. Not readable now.
5. **Advanced certificate needed.** A second-level wildcard needs Cloudflare ACM
   (B3.3). Layout 7 needs only a first-level wildcard.

## B2. Boundaries

The gateway enforces the following.

- **Cookies**
  - The gateway sends no `Set-Cookie` on any CID, apex or `ipfs.` host. It
    ignores request cookies.
  - CID apps that use cookies should use the `__Host-` prefix. A `__Host-` cookie
    must be host-only, `Secure` and `Path=/`, so a tossed `Domain=` cookie can
    never carry the same name. This protects integrity, not confidentiality.
  - In layouts 5 and 7 nothing else is needed (B0). In any other layout the
    CSP sandbox above is required.
- **Service Worker**
  - Registration is allowed only inside the CID's own origin, with a maximum
    scope of `/`.
  - The gateway never sends `Service-Worker-Allowed`.
  - Service Workers are per origin, whatever the PSL says.
- **Storage**
  - localStorage, sessionStorage, IndexedDB and Cache Storage are per origin,
    whatever the PSL says.
  - Third-party storage partitioning is keyed by the top-level **site**, so it
    separates CIDs from each other only in layouts 2, 5 and 7.
- **Response headers on every CID response**
  - `Cross-Origin-Opener-Policy: same-origin`
  - `Cross-Origin-Resource-Policy: same-origin`
  - `Origin-Agent-Cluster: ?1`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: no-referrer`
  - The content type comes from the descriptor.
  - `Cache-Control: public, max-age=31536000, immutable`
  - `ETag` is the CID.
  - No CORS by default.
- **Host shape**
  - Exactly one label, `<cid>`, as CIDv1 base32 lower case (59 characters for a
    raw sha256 CID).
  - The gateway rewrites other bases.
  - Other labels and deeper subdomains are rejected.
- **Relative URLs** resolve inside the CID's own origin.

## B3. PSL and TLS

### B3.1 PSL submission

- **What to submit.** A pull request to `publicsuffix/list` (private section).
  - Layout 7: the new domain.
  - Layout 5: `itonami.app` and `ipfs.itonami.app`.
  - Include the organisation and a contact.
- **Proof of control.** A `_psl` TXT record on each listed name, holding the pull
  request URL. That is a DNS write, outside this slice.
- **Registration time.** At least 2 years left (B1.3, risk 1).
- **Rationale.** Security isolation of untrusted, user-published content on
  sibling subdomains, which is what the private section is for.
- **Lead time.**
  - Review takes weeks to months.
  - Browsers then ship the list in their release trains. Chrome and Firefox take
    about one release, 4–6 weeks.
  - Safari, iOS and macOS WebKit, WKWebView (Tauri on macOS and iOS), WebView2
    (Windows) and WebKitGTK (Linux) take OS or library updates. They may lag for
    months, and old installs never get the entry.
  - Plan for 2–4 months for current browsers. Test every target client (B5).

### B3.2 Behaviour before a client has the entry

- In that client, layout 5 behaves like layout 4, and layout 7 like layout 6:
  - cookie tossing between CIDs, and from named sites;
  - SameSite cookies sent between CIDs;
  - a shared partition key;
  - `Sec-Fetch-Site: same-site` between CIDs.
- CORS still stops one CID from reading another's responses.
- Origin isolation of storage and Service Workers still holds.
- The mitigation is the CSP sandbox in B1.2.

### B3.3 Wildcard certificate or one per CID

| | Wildcard | One certificate per CID |
|---|---|---|
| Issuance | Layout 7: `*.<new-domain>`, which Universal SSL covers. Layout 5: `*.ipfs.itonami.app`, which needs an ACM advanced certificate | On demand, one per published CID |
| Certificate Transparency | Logs only the wildcard; CIDs stay private | Every CID is published in CT logs |
| Rate limits | None per CID | Per-account issuance limits, plus first-load latency |
| Blast radius | One key for all CID hosts, held by Cloudflare | Per-CID keys |
| Operations | One renewal | Issuance failures make a CID unreachable |

**Recommendation: one wildcard certificate.** The PSL has no effect on TLS.

## B4. Local 2-CID isolation test (local evidence only)

**This test is local evidence only.** It ran on `*.localhost`, and Chrome treats
sibling `*.localhost` hosts as **cross-site**. That models the **post-PSL**
behaviour of layouts 5 and 7. It does **not** show:

- the cookie boundary of any real domain;
- the pre-PSL case;
- any parent-domain cookie (tests T2, T3, T4a and T4b).

It does not replace B5.

Setup:

- Local only. No deploy, DNS, TLS or public setting was touched.
- Location: `evidence/b-isolation/`. The harness is `server.mts` and `run.mts`;
  the results are `results.json` and three screenshots.
- Browser: system Google Chrome 158.0.8127.108, headless, driven by
  playwright-core 1.49.1.
- Sites: two synthetic sites on `127.0.0.1:47845`, at `http://<cid>.localhost:47845`.
- Run: 2026-12-07T07:16Z.

### B4.1 Results: 14 of 14 checks passed

| Check | Result |
|---|---|
| A: relative link resolves inside A | PASS |
| A: relative subresource resolves inside A and is A's bytes | PASS |
| A: `Domain=localhost` cookie refused (`localhost` behaves as a public suffix); only the host-only cookie is set | PASS |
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

Server-side view of the requests B started toward A: `cookie: null` and
`sec-fetch-site: cross-site`.

### B4.2 Limits

- **No parent below a public suffix.** The `Domain=localhost` refusal is the
  step-5 rule for a public suffix. It says nothing about a non-public parent
  such as `itonami.app`, which is the case that matters (B0).
- **Framed storage was not partitioned.** A framed in B saw its own first-party
  storage (`ls: "from-A"`, db `cid-db`). This is not a leak to B, but it shows
  partitioning cannot be assumed.
- **Plain HTTP.** `Secure` cookies, `__Host-` and HSTS were not covered.

## B5. Acceptance criteria: production-like cookie boundary

Go-live of per-CID origins on a real domain needs **all** of the following.
Running them needs a staging deployment on the chosen domain, which is a
separate, approved dispatch. This document only defines them.

### B5.1 Preconditions

- **P1. PSL entries merged.** The entries for the chosen layout (5 or 7) are
  merged in `publicsuffix/list`, with the commit recorded.
- **P2. Client matrix.** Every client in the matrix ships a PSL that contains
  them, proven by T3 passing in that client. The matrix is:
  - Chrome stable;
  - Firefox stable;
  - Safari (macOS and iOS);
  - WKWebView, WebView2 and WebKitGTK as used by the Tauri apps (`tauri://localhost`, `http://tauri.localhost`).
- **P3. No other cookie-setting hosts.** An inventory of every host under the
  registrable parent shows **zero** responses with a `Set-Cookie` that has a
  `Domain` attribute. Layout 5 means every named site under itonami.app.
- **P4. Gateway policy.** The gateway rejects any host that is not exactly
  `<cid>.<suffix>`, and sends no `Set-Cookie`.

### B5.2 Tests

Run on the real domain with two synthetic CIDs, A and B, over HTTPS, in every
matrix client. The expected results are for layouts 5 and 7. Where a test applies
to one layout only, it says so.

**What proves the PSL listing.** P1 (the entry is merged) plus the cookie tests
T2, T3 and T4a (layout 5) in each client. T9 is a separate requirement on client
storage isolation and proves nothing about the PSL.

| ID | Test | Pass condition |
|---|---|---|
| T1 | A sets a host-only cookie (`__Host-t1=1; Secure; Path=/`) | Present in A's `document.cookie` and in A's request `Cookie` header; **absent** in B's script and in every request to B |
| T2 | A's script sets `Domain=<registrable parent>` (layout 5: `Domain=itonami.app`; layout 7: `Domain=<new-domain>`) | Not stored (absent from A's `document.cookie`), and **not sent** on any request to B, including top-level navigation, subresource and fetch with credentials |
| T3 | A's script sets `Domain=ipfs.<parent>` (layout 5), or the listed suffix (layout 7) | Rejected: not stored, not sent to A or B. Failing T3 in a client means that client lacks the PSL entry (P2) |
| T4a | **Layout 5 only.** A non-apex, non-CID host under the parent (a staging Name-plane site, for example `t4.itonami.app`) sends `Set-Cookie: t4a=1; Domain=itonami.app` | **Rejected**: not stored, and absent from requests to A, to B and to the setting host itself. `itonami.app` is a public suffix that differs from the request host, so RFC 6265 §5.3 step 5 ignores the cookie |
| T4b | **Layouts 5 and 7.** The apex host (layout 5: `itonami.app`; layout 7: `<new-domain>`) sends `Set-Cookie: t4b=1; Domain=<apex>` | **Never sent to A or B**, on any request type. The cookie may be stored as host-only for the apex: step 5 turns a `Domain` value equal to the request host into host-only. "Rejected" is not the pass condition here. Stored-for-apex is acceptable, though P3 still forbids the apex from setting cookies in production |
| T5 | A sets `SameSite=Lax` and `SameSite=Strict` cookies; B then starts a top-level GET navigation, a top-level POST form, an `<img>` subresource and `fetch(…, {credentials:"include"})` to A | `Strict`: not sent on any of them. `Lax`: sent only on the top-level GET navigation. Server sees `Sec-Fetch-Site: cross-site` on all four |
| T6 | A sets `SameSite=None; Secure`; B makes an `<img>` request and a credentialed fetch to A | Record per client. It is sent or blocked by that client's third-party cookie policy, and it never appears in B's script. The response is unreadable by B without CORS |
| T7 | B tries to overwrite A's `__Host-t1` with a `Domain=` or `Path=` variant | Rejected; A still sees only its own value |
| T8 | Repeat the 14 checks of B4 over HTTPS on the real domain | 14/14 |
| T9 | **Client storage isolation** (not a PSL test). A is framed inside B | A's storage in the frame is **partitioned**: it does not see its top-level `from-A` values. This is a requirement on each client's storage partitioning. A T9 result is **not** evidence that the PSL entry is effective, and the PSL being effective is not evidence that T9 passes. Report T9 separately |
| T10 | A bundle served with the CSP sandbox (B1.2) | `document.cookie` read is empty or throws, write has no effect; localStorage and IndexedDB throw; no SW registration |
| T11 | Readback | The bytes served at `https://<cid>.<suffix>/` hash to the CID |

### B5.3 Go and no-go

- **Go:** P1–P4 hold, and every test that applies to the chosen layout passes in
  every client of the matrix. That is T1–T11, with T4a for layout 5 only and T4b
  for both layouts.
- **No-go: cookie boundary or PSL listing.** Any of these, in any client:
  - T2 or T3 fails;
  - T4a fails (layout 5);
  - T4b shows the apex cookie sent to A or B. A T4b cookie stored as host-only
    for the apex is **not** a failure.
- **No-go: client storage isolation.** T9 fails in a client. This is recorded
  separately from the PSL result.
- **Mitigation for either no-go:** the affected client receives only
  CSP-sandboxed CID pages (T10), or go-live waits.
- **Evidence:** record per client the client version, the PSL version or date
  and every result in a dated evidence file in this directory. Do it before
  turning on the production route.
