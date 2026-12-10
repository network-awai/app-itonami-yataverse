# C. Shared service: planes, identity, CACAO audience and Biscuit scopes

Status: design.

- C-Q2, C-Q3, C-Q6 and C-Q11 are decided.
- C-Q8 is conditional.
- C-Q1, C-Q4, C-Q5, C-Q7, C-Q9 and C-Q10 have recommended answers with named
  owners, but no owner ruling yet. Linear: AWAI-297 (item 845).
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
| **Datom / query / xrpc** | `xrpc` methods, datom transact and query, SPARQL, GraphQL and similar adapters, the MCP recording channel | A Yataverse service host that is **not** `yataverse.com/ipfs`; recommended `api.yataverse.com` (C-Q1; listener unverified) | No byte serving. Never on the bytes origin or the CID origins |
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
  every tenant. **Decided (C-Q3):** keep them as stored, immutable strings. Map
  them to the new DID method only in the resolver.

**Migration order**

1. Publish the service DID document for `did:web:api.yataverse.com` (C-Q2,
   decided) through the Yataverse repo. It lists the active key and a
   pre-registered next key. Key generation needs the owner's prior confirmation.
2. Deploy verifiers that accept the set, behind a config flag.
3. Release SDK and client changes that sign with the new `aud`. The largest
   holders are kotoba-lang/kotoba, app-aozora, app-aozora-engine, cloud-murakumo
   and app-hyakka (see C0).
4. Measure the share of CACAO messages that still use the old `aud`.
5. Drop the old value only when the three C-Q8 conditions hold and #844 decides.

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
- **Not applicable (C-Q3 decided "keep"). Kept for the record: if tenant DIDs were ever renamed,** Use
  dual-scope tokens: the verifier accepts either form. Mint both forms for a
  transition period. A Biscuit is append-only, so a new block cannot widen an
  existing token; tokens must be reissued.

## C5. WebAuthn RP ID

`app-itonami-cloud-itonami-app` tests use `:rp-id "kotobase.net"` and the
registration origin `https://auth.kotobase.net`.

- Passkeys are bound to their RP ID and **cannot be moved** to another domain.
- Any passkey registered under `kotobase.net` is lost to users once the host is
  gone. Today it is already unusable.
- New registrations must use the RP ID of the live auth host.
- Existing users recover through a verified alternative authenticator, which
  returns them to the same Principal. They then register a new passkey
  (C-Q6, decided).
- A user without an alternative factor stays on hold. There is no manual
  recovery.

## C6. Spec questions

**Recommended answers from Itonami, for Awai OS/Dev** (msg_4c58bf79cef9,
relayed by the coordinator on 2026-12-07). These are **recommendations with
named owners, not owner rulings**. Items marked *unverified* have not been
checked against live state.

- **C-Q1. Recommended: `api.yataverse.com`** as the origin for
  datom/query/XRPC.
  - It matches the service DID host (C-Q2).
  - It has its own origin and cookie scope, separate from `/ipfs`, the CID
    origins and the authn issuer ([ADR 0050 L28–50](https://github.com/network-awai/network-awai-apex/blob/627c32e/docs/adr/0050-kotobase-is-a-library-yataverse-is-the-service.md#L28-L50)).
  - **Owners:** Yataverse owns the API contract. Dev owns ingress and cutover.
  - *Unverified:* the `api.yataverse.com` listener and route ownership.
- **C-Q4. Recommended: yes, for operations a guest invokes.**
  - The v1 descriptor already declares, per operation, the
    capability/service/operation tuple, data categories, a bounded endpoint and
    each-operation consent
    ([`client-runtime.md` L105–137 at kotoba@e58ae70](https://github.com/kotoba-lang/kotoba/blob/e58ae70/lib/kotoba.wasmWebcomponent/docs/client-runtime.md#L105-L137)).
  - Bytes reads, datom queries and writes get separate bindings and separate
    consent. Each app declares only the operations it uses.
  - The host's install-time bundle fetch is separate from guest network access.
  - **Owners:** AwaiSpec owns the binding names. Awai OS enforces them in the
    broker.
- **C-Q5. Recommended: remove the implicit legacy default and bind each
  operation explicitly.**
  - Public CID reads go to the path gateway, API calls to the configured origin,
    and auth calls to the configured issuer.
  - A missing binding fails closed.
  - When the 132 rows are classified, credential, audience and tenant values are
    kept apart from transport URLs. Tenant values stay unchanged, per C-Q3.
  - **Owners:** Dev owns the runtime and SDK config contract. App maintainers
    own their callers.
- **C-Q7. Recommended target:** explicit maps from host + method/path to
  service, covering api, auth, bytes and CID execution.
  - Read-only compatibility redirects are allowed only where equivalence has
    been verified.
  - A host being retired goes into the 410 or redirect observation window first.
  - Unverified or non-equivalent routes are left out.
  - **Owners:** Dev coordinates ingress. APEX and each service repo own their
    config.
  - *Unverified:* the live route inventory. It matches the "unknown" live state
    in D.
- **C-Q9. Recommended: apply the moved-set plan of section A**
  ([A2–A3](a-bundle-cid-resolution.md#a2-mechanism)) and keep `:archive`
  unchanged.
  - `kotoba.protocol.install` records the bundle CID, and
    `kotobase.projection.publication` publishes view epochs. Neither is the
    fetch point.
  - The change belongs in the market or registry host adapter that actually
    fetches the bundle.
  - **Owners:** Kotoba Lang confirms the library call chain. Itonami confirms
    the Store consumer.
  - *Unverified:* the deployed market resolver entry point.
- **C-Q10. Recommended: do not add per-app entries to `IPFS_READ_ORIGINS`.**
  - Keep the exact-origin GET/HEAD entries.
  - Bundles use their own CID origin (B) for execution and assets.
  - Cross-origin guest requests go through the broker binding.
  - CID origins are never a wildcard or a credentialed CORS entry.
  - **Owners:** Yataverse owns any narrow path-gateway exception. AwaiSpec owns
    the browser boundary.

**Decided by Dev/Decision** (ruling msg_ee84ca94fec2, relayed by the
coordinator on 2026-12-07). The ruling covers the design text only. It does not
authorize key generation, ACL changes, deploy cutovers or archiving.

- **C-Q2. Decided.** The new service DID is `did:web:api.yataverse.com`, with
  split responsibility.
  - **The DID document is published by Yataverse.** It changes only through a PR
    in the Yataverse repo, review, and the existing deploy path.
  - **The signing key is held by a signer that Dev names**, in an audited store.
    Non-exportable keys (KMS/HSM) are preferred. If 1Password is used, every
    access must be logged.
  - **The DID document lists two keys:** the active key and a pre-registered
    next key.
  - **Revocation.** Dev executes it and Yataverse unpublishes the key. Either side
    can trigger an emergency revocation.
  - **Separate keys.** CACAO user keys, the Biscuit root and the service key are
    three different keys.
  - **Key generation** needs the owner's prior confirmation, raised through
    Decision.
- **C-Q3 and C-Q6. Decided.**
  - **Tenant IDs and Biscuit scopes stay as they are.** This makes the C2
    proposal the rule, and C4's "if renamed" branch does not apply.
  - **Recovery.** A verified alternative authenticator returns the user to the
    same Principal. The user then registers a passkey for the new RP ID.
  - **No alternative factor.** Without one, access stays on hold by default.
  - **No manual recovery for now.** Adding it later needs Legal review and
    two-person approval.
- **C-Q8. Conditional.** Removing the old `aud` and `domain` values is decided
  separately in #844. It requires all three of these:
  1. the old set has stopped issuing;
  2. zero use on every path over an observation window of the maximum token TTL
     plus 30 days;
  3. that zero is measured, not assumed.

  Raise it again after the TTL and usage measurements are in.
- **C-Q11. Decided.** The deploy source of truth for authn moves to a new private
  repo, `network-awai/awai-authn`, managed by Dev. Creating the repo is approved
  (not done by this slice).
  - **Unchanged:** the worker names, Cloudflare bindings, Principal and auth
    data, and host contracts.
  - **Cutover:** the production deploy cutover needs the owner's prior
    confirmation.
  - **Kept until the move is reconciled:** `kotobase-control-plane/authn` and the
    `kotobase-authn` worker. Archiving is decided in #844.

**Dev's detail** (msg_39c8830918b4, adding to the Decision ruling). The sources
are pinned to `kotobase-control-plane@a42cf67`. That repo is private, so the
links need read access.

- **C-Q3**
  - Stored `did:web:kotobase.net:tenant:*` values stay immutable, and there is
    no bulk reissue.
  - Where signature verification needs the old DID document, use the old public
    keys and their history, with provenance verified.
  - Never string-replace the old DID with the new service DID to reinterpret who
    the signer is.
- **C-Q6**
  - An old passkey's RP ID cannot be reset.
  - Recovery has three steps:
    1. the user re-authenticates with an alternative authenticator already bound
       to the same Principal (a passkey or a wallet);
    2. the user registers on the new RP;
    3. the result is read back against the old state.
  - The RP inventory is wider than this document said before. The old docs say
    `kotobase.net`, but the current source falls back to `AUTHN_BASE_DOMAIN`
    `kotobase.net`, which gives the RP ID `auth.kotobase.net`. The RP ID is then
    chosen per allowed host, for example `auth.kotoba.cloud`
    ([`authn/src/authn/worker.cljk` L172–216](https://github.com/network-awai/kotobase-control-plane/blob/a42cf6790e462ab98cc5f5d6f35318a82d4d0007/authn/src/authn/worker.cljk#L172-L216)).
  - Build the inventory from the RP IDs actually stored with credentials and the
    deployed config, not from the docs.
- **C-Q8**
  - A gap in observation does not count as zero use.
  - During the compatibility window, check each allowed combination of issuer,
    audience and origin domain. Check the Biscuit tenant scope and the service
    audience independently.
  - TTL and per-path usage have not been measured yet, so there is no removal
    date.
- **C-Q11**
  - The current config routes both `auth.kotoba.cloud` and `auth.murakumo.cloud`,
    as well as `auth.kotobase.net`
    ([`authn/wrangler.jsonc` L1–46](https://github.com/network-awai/kotobase-control-plane/blob/a42cf6790e462ab98cc5f5d6f35318a82d4d0007/authn/wrangler.jsonc#L1-L46)).
  - `auth.kotoba.cloud/health` returns 200 today.
  - `auth.murakumo.cloud` does not resolve in DNS from 21mbp, so whether it is
    running is unconfirmed.
