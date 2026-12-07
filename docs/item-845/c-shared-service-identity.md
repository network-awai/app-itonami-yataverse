# C. Shared service: planes, identity, CACAO audience and Biscuit scopes

Status: design with open spec questions. Linear: AWAI-297 (item 845).
Basis: ADR 0050 D2 and D4 (kotobase is a library, Yataverse is the service).
Evidence: `inv3.csv`, group C, 2026-12-07.

## C0. Scope of the evidence

Group C means runtime references to the old service API and identity, outside
the 12 retired repos, the GHSA forks and murakumo. It has **1,178 rows in 72
repositories**. These rows are not changed by this slice.

| Kind of reference (first match per row) | Rows | Repos |
|---|---|---|
| Other `https://…kotobase.net` URL (API base, docs, links) | 384 | 43 |
| Other literal (`kotobase.net` in config, comments or strings) | 281 | 28 |
| `did:web:kotobase.net`: CACAO `aud`, operator or peer DID | 260 | 30 |
| `KOTOBA_URL`, `KOTOBASE_*` or backend default URL | 132 | 34 |
| APEX or host-routing tables | 57 | 4 |
| `/xrpc/` endpoint | 31 | 7 |
| authn, CACAO or SIWE wording without a DID | 25 | 6 |
| datom or query | 6 | 4 |
| Biscuit scope `kotoba://tenant/did:web:kotobase.net…` | 2 | 1 |

Cross-cutting counts (a row can match more than one):

| Reference | Rows | Repos |
|---|---|---|
| `did:web:kotobase.net` | 262 | 31 |
| … of which state it as the CACAO `aud` | 50 | 16 |
| `auth.kotobase.net` (issuer, WebAuthn registration origin, Biscuit exchange) | 24 | 4 |
| `xrpc` | 31 | 7 |
| datom or datomic | 26 | 5 |

Largest holders of group C rows:

| Repo | Rows |
|---|---|
| kotoba-lang/kotoba | 327 |
| network-awai/app-aozora | 128 |
| network-awai/app-hyakka | 125 |
| network-awai/app-aozora-engine | 99 |
| com-junkawasaki/root | 77 (Hermes cron prompts) |
| network-awai/cloud-itonami | 71 |
| network-awai/cloud-murakumo | 56 |
| kotoba-lang/kotoba-lang | 43 |

The full list is in `evidence/c-analysis.txt`.

Two facts from the deploy configs shape this design:

- **Auth is already on other hosts.** The `kotobase-authn` worker
  (`kotobase-control-plane/authn/wrangler.jsonc`) routes
  `auth.kotoba.cloud`, `auth.murakumo.cloud` and `auth.kotobase.net`, so the
  issuer is reachable on non-kotobase hosts.
- **Every kotobase.net host fails.** kotobase.net has no A record, and every
  `*.kotobase.net` host fails. Any client that still builds a request to
  `kotobase.net` is already failing at runtime. So the migration fixes broken
  calls; it does not move working traffic.

## C1. Keep the planes separate

| Plane | Operations | Target | Not allowed |
|---|---|---|---|
| **Bytes / read** | `GET /ipfs/<cid>` (raw block), and later `HEAD`; uploads only through the authorized uploader | `yataverse.com/ipfs/<cid>`, later the per-CID origins of B | No auth cookies, no CACAO, no Biscuit on read. The client checks the digest |
| **Datom / query / xrpc** | `xrpc` methods, datom transact and query, SPARQL, GraphQL and similar adapters, the MCP recording channel | A Yataverse service host that is **not** `yataverse.com/ipfs`; the host is an open question (C-Q1) | No byte serving. Never on the bytes origin or the CID origins |
| **Identity / auth** | DID document, CACAO verification, Biscuit minting (`/v1/biscuit/token`), passkeys | The authn worker: `auth.kotoba.cloud` already serves it | Not on the bytes origin, CID origins or `itonami.app` |

Rules:

- **No shared session.** A token for the datom plane is never accepted by the
  bytes plane, and the reverse also holds.
- **Separate hosts.** The two planes do not share a host or a cookie scope.
- **Library or service.** Kotobase stays a library inside these services. No new
  host, service or repository is named "kotobase" (ADR 0050).

## C2. `did:web:kotobase.net`

What it is used for:

1. the service DID that CACAO messages name as `aud`;
2. the operator or peer DID in configs;
3. the prefix of tenant DIDs (`did:web:kotobase.net:tenant:<id>`), which appear
   inside Biscuit scopes.

`did:web` resolves by fetching `https://kotobase.net/.well-known/did.json`.
kotobase.net no longer resolves in DNS, so the DID **cannot be resolved by
anyone today**. A verifier that resolves the DID fails, while one that compares
it as a string still works.

**Compatibility**

- **Verifiers.** The authn worker and pods check `aud` against a configured
  string, for example the commitment-ledger note "pod enforces
  aud == did:web:kotobase.net". During the transition, verifiers accept a set:
  `{did:web:kotobase.net, <new service DID>}`. Each accepted value is logged, so
  the old one can be dropped later based on data.
- **Signers.** Clients and SDKs switch `aud` to the new DID in one release per
  client. Old clients keep working while the set includes the old value.
- **Tenant DIDs** (`did:web:kotobase.net:tenant:…`) are identifiers that are
  stored in data and in Biscuit scopes. Renaming them changes the identity of
  every tenant. **Proposal:** keep them as stored, immutable strings. Map them to
  the new DID method only in the resolver. See C-Q3.

**Migration order**

1. Publish the new service DID document on the chosen host (C-Q2).
2. Deploy verifiers that accept the set, behind a config flag.
3. Release SDK and client changes that sign with the new `aud`. The largest
   holders are kotoba-lang/kotoba, app-aozora, app-aozora-engine, cloud-murakumo
   and app-hyakka (see C0).
4. Measure the share of CACAO messages that still use the old `aud`.
5. Drop the old value only when the owner approves.

**Rollback:** restore the accepted set to include the old value (a config flip).
The signers' change is backward compatible as long as the set has both values.

## C3. CACAO audience

CACAO (SIWE-style) messages in the code carry:

- `aud: "did:web:kotobase.net"`
- `domain: "kotobase.net"`
- `version: "1"`

The cloud-itonami 6492 loan-edge bundle shows this. `domain` must match the
origin that presents the message. Because kotobase.net no longer exists as an
origin, the clients that set `domain: "kotobase.net"` are either signing for an
origin they do not run on or never reach the verifier.

- **Compatibility.** Verifiers accept `domain` from the allow-list of real app
  origins plus the old value, for the transition only. `aud` follows C2.
- **Migration.** Change `domain` to the actual app origin and `aud` to the new
  service DID, in the same client release.
- **Rollback.** Config flip on the verifier.

## C4. Biscuit scopes `kotoba://tenant/did:web:kotobase.net…`

- **Where they appear.** Only 2 runtime rows: both in
  `network-awai/nexus-x402` `test/nexus/admin_biscuit_test.cljk` L53 and L55, as
  test fixtures. Production scopes are minted by the authn worker at
  `POST /v1/biscuit/token`, which is referenced at `auth.kotobase.net` in
  com-junkawasaki/root Hermes cron prompts and in app-hyakka.
- **Compatibility.** A scope string names a tenant DID. If tenant DIDs stay
  immutable (C2 proposal), the scope strings do not change. Only the token
  endpoint host changes, from `auth.kotobase.net` to `auth.kotoba.cloud`.
- **Migration.** Update callers of the token endpoint to the live host. No scope
  rewrite is needed.
- **Rollback.** None needed for the scopes. Callers can revert to the old host
  string, but it does not resolve, so revert only for code history, not for
  function.
- **If tenant DIDs are renamed instead (C-Q3 answered "rename").** Use
  dual-scope tokens: the verifier accepts either form. Mint both forms for a
  transition period. A Biscuit is append-only, so a new block cannot widen an
  existing token; tokens must be reissued.

## C5. WebAuthn RP ID

`app-itonami-cloud-itonami-app` tests use `:rp-id "kotobase.net"` and the
registration origin `https://auth.kotobase.net`.

- Passkeys are bound to their RP ID and **cannot be moved** to another domain.
- Any passkey registered under `kotobase.net` is lost to users once the host is
  gone. Today it is already unusable.
- New registrations must use the RP ID of the live auth host. Existing users need
  a recovery or re-registration path (C-Q6).

## C6. Open spec questions

The coordinator takes these to the spec-owner bots.

**For Awai OS/Dev (descriptor and runtime):**

- **C-Q1.** Which host serves the datom/query/xrpc plane? Candidates: a
  Yataverse service subdomain such as `api.yataverse.com`, or the existing
  kotoba.cloud API. It must not be `yataverse.com/ipfs` or a CID origin.
- **C-Q4.** Does the app descriptor (`kotoba.app.client-runtime.v1`) declare the
  datom-plane endpoints as separate operations from the bytes-plane read, so
  that consent is per plane?
- **C-Q5.** What happens to `KOTOBA_URL` and `KOTOBASE_*` env and backend
  defaults (132 rows, 34 repos)? One new default, or no default (fail closed)?
- **C-Q7.** What does the 57-row APEX and host-routing table (4 repos) map the
  retired hosts to? Should they be removed, or should they map to the new hosts?
- **C-Q9.** Which module is the registry/market resolver that A changes? The
  candidates are in `kotoba-lang/kotoba-lang` (`install.kotoba` or
  `projection/publication.kotoba`).
- **C-Q10.** Should the CORS allow-list on the path gateway
  (`IPFS_READ_ORIGINS`) grow per app origin, or should browser apps read through
  the per-CID origins of B only?

**For Dev/Decision (keys and signing):**

- **C-Q2.** What is the new service DID? `did:web:auth.kotoba.cloud`, a
  Yataverse DID, or a non-web method? Who holds its key, and where?
- **C-Q3.** Should tenant DIDs `did:web:kotobase.net:tenant:<id>` stay as
  immutable stored identifiers, or be renamed? Renaming means reissuing every
  Biscuit and rewriting stored data.
- **C-Q6.** Recovery for passkeys bound to RP ID `kotobase.net`: re-registration
  under the live RP ID, and how is account ownership proven?
- **C-Q8.** How long does the verifier accept the old `aud` and `domain` values,
  and what measured share of old-`aud` messages is the drop condition?
- **C-Q11.** Does the authn worker stay in `kotobase-control-plane`, a repo named
  "kotobase", or move to a Yataverse or kotoba-cloud repo before
  `kotobase-control-plane` can be archived? See D.
