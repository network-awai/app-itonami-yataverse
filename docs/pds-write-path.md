# Aozora PDS write path on pds.yataverse.com

Scope `codex:aozora-pds-yataverse`. Owner decision item 1177: "Publish only the OAuth client
metadata first, and get writes ready too." Production writes stay off; turning them on is one
owner step (end of this memo).

## 1. OAuth client metadata (live)

`yataverse-oauth-client` (`oauth-client/`) is a static Worker on the route
`yataverse.com/oauth/*`. A Worker route on the same hostname takes precedence over the
`yataverse-bytes` custom domain, so nothing else on `yataverse.com` changes and there is no DNS
change.

- `GET /oauth/client-metadata.json`: `client_id` is that URL, `redirect_uris`
  `[https://yataverse.com/oauth/callback]`, `scope` `atproto transition:generic`,
  `dpop_bound_access_tokens: true`, `token_endpoint_auth_method: none` (public client, no keys),
  `application_type: web`. These are the values Aozora's `PRODUCTION_PDS_TARGET` uses.
- `GET /oauth/callback`: a no-store page with a hash-pinned CSP that only shows the callback URL to
  paste into Aozora. It makes no requests. Request logs are off, so codes are not logged.
- Gate and probe: `node scripts/oauth-client-deploy.mts gate|probe`. Rollback: `wrangler rollback`;
  removal (`wrangler delete --name yataverse-oauth-client`) hands `/oauth/*` back to yataverse-bytes.

## 2. Components of the write path

```
 Aozora (WebView)          pds.yataverse.com (yataverse-pds)        yataverse-pds-relay (DO "main")
  OAuth client  ── PAR/authorize/token ──►  oauth.mts  ── RPC ──►  OAuth state, DPoP jti, nonces
  XRPC writes   ── DPoP token ─────────►  writes.mts ── RPC ──►  repo heads (compare and swap)
                                            │   ▲         sign ──►  ── WebSocket ──► 21mbp broker
                                            │   └ signature, verified again          (outbound only)
                                            ▼                                         │
                              yataverse-bytes  POST /ipfs/ (CAR)                      ▼
                              ES256 PDS-attested token  ──► Backblaze B2       Secure Enclave key
```

| Piece | Where | Holds |
|---|---|---|
| `yataverse-pds` | `pds/` | nothing secret; public keys in `PDS_REPOS` |
| `yataverse-pds-relay` | `pds-relay/`, one Durable Object | repo heads, OAuth request/code/token digests, DPoP jti, nonces |
| signing broker | 21mbp, `scripts/pds-signing-broker.mts` | nothing secret; drives the Secure Enclave helper |
| Secure Enclave helper | 21mbp, `ops/keystore/se-p256.swift` | the P-256 key, inside the Secure Enclave |
| bytes plane | `yataverse-bytes` (existing) | blocks on Backblaze B2 |

No R2, KV or D1. The only Durable Object class is new and lives in its own Worker, so removing that
Worker is its rollback, and the PDS's own version rollbacks stay possible.

## 3. Signing key custody (ADR-0093)

Two P-256 keys were created inside the Secure Enclave of the 21mbp host with
`node scripts/pds-signing-broker.mts key create <keyRef>`. The private key never leaves the
Secure Enclave. The login Keychain holds only CryptoKit's `dataRepresentation`, a blob wrapped by
this Secure Enclave that no other device or process can turn into a key. `KeyCustody` (in
`pds/src/ontology.mts`) records the key reference and public key only:

| keyRef | environment | Multikey | SHA-256 of public key |
|---|---|---|---|
| `yataverse-pds-staging` | staging | `zDnaef5kpbm9Hy2TatTosnNrBcRFxQ8gCve19cT7ucBMpb5ka` | `926b04531bd879c88bec318689fad3791f08fbfc862aad3b1e4e4958acff2d5d` |
| `yataverse-pds-prod` | production | `zDnaeS45epmK2xjARWDXiCNzmv9L41qVmKbxtbH77BgVjVbtr` | `f6afa45b855a480eedbacb2935e0f6b32027dda3691f2ea8110341d9aa0748b5` |

Each key is both the PDS's service key (it signs the bytes-plane tokens) and the repo signing key of
the accounts that environment hosts.

### Starting the broker after a reboot

`scripts/pds-signing-broker-autostart.mts` starts the broker when the owner logs in to 21mbp
(owner decision 2026-12-30, AWAI-4783). launchd opens a Terminal window titled "PDS signing broker",
and the broker runs in it, so "Approve? [y/N]" is asked in a window the owner can see and answer.
Nothing answers that question for the owner: Enter, a closed window or no terminal all mean no.

```
node scripts/pds-signing-broker-autostart.mts install    # pack merged main, start at every login
node scripts/pds-signing-broker-autostart.mts status     # installed copy and running brokers
node scripts/pds-signing-broker-autostart.mts start      # open the window now
node scripts/pds-signing-broker-autostart.mts rehearse   # the same window with a made-up question
node scripts/pds-signing-broker-autostart.mts off        # turn it off; a running broker goes on
node scripts/pds-signing-broker-autostart.mts remove     # turn it off and delete the copies
```

- The server, key reference, eight accounts and `--approve prompt` are fixed in `APPROVED`. Changing
  any of them needs a new owner decision.
- One broker at a time: nothing starts while another runs, however that one was started, and the
  window holds a lock while its broker lives. When the process list cannot be read, nothing starts.
- FileVault is on, so nothing starts between a reboot and the owner's login.
- It starts once per login. A broker that is stopped stays stopped until `start` or the next login.
- `~/.local/state/yataverse-pds-broker/autostart.log` holds times and outcomes only.

## 4. How the Worker gets signatures: the signing broker

A Worker cannot call into the 21mbp host, which has no inbound route, and the rules allow no
tunnel, new hostname or DNS change. So the broker calls out:

1. The broker opens a WebSocket to `wss://<pds>/broker/connect`. The PDS forwards it to the relay
   Durable Object over the service binding.
2. The relay sends a random challenge. The broker signs `yataverse-pds-broker-hello\n<nonce>` with
   the Secure Enclave key. The relay accepts the connection only if the signature verifies under a
   key pinned in `SIGNER_KEYS` (public keys only). Only the key holder can attach.
3. For a commit, the PDS calls `relay.sign(key, "commit", bytes)`. The relay forwards the request to
   the attached broker and waits up to 15 s. It folds the signature to low-S and checks it before it
   answers. The PDS verifies it again under the account's key before it writes anything.
4. The broker signs only what it can check itself (`refuseReason`):
   - `commit`: a DAG-CBOR commit v3 with exactly `did, version, data, rev, prev`, `prev` null, a TID
     `rev`, for one of its `--dids`;
   - `service-auth`: an ES256 JWT for the bytes plane (`aud did:web:yataverse.com`,
     `lxm com.yataverse.importCar`, `iss` = this PDS, `sub` one of its DIDs, issued now, at most 300 s);
   - `approve`: an OAuth approval for this PDS and one of its DIDs, after host-confirm.
   Anything else is refused and logged by kind only.

Residual risk: the broker trusts the PDS to authorize writes, so a compromised PDS Worker could
get commits signed for the hosted DIDs. It still cannot get other kinds of statements signed, use
the key elsewhere, or take the key.

## 5. OAuth authorization server (`pds/src/oauth.mts`)

- PAR is required (`/oauth/par`, form body). DPoP proofs are ES256 with a public P-256 JWK. `htm`
  and `htu` must match, `iat` must be within 300 s, `jti` is single-use (the relay keeps it), and the
  server nonce rotates every 3 minutes in the relay (`use_dpop_nonce` + `DPoP-Nonce`).
- Clients: only `PDS_OAUTH_CLIENTS` (default Aozora's client ID). The metadata is fetched and checked:
  `client_id` equals its URL, DPoP-bound, `token_endpoint_auth_method: none`, and `redirect_uri` and
  `scope` are within it. Scopes: `atproto` (required) and `transition:generic`.
- PKCE S256 only. `login_hint` picks the account; with one writable account it is the default.
- No passwords and no app passwords (ADR-0093). `createSession`, `refreshSession` and `createAccount`
  answer `AuthMethodNotSupported`. The grant is approved by the key holder. `/oauth/authorize` shows
  the client, account, scope and an 8-letter user code, and asks the broker for an approval. On the
  21mbp host, the owner compares the code and answers `y` (host-confirm). The broker then signs
  `yataverse-pds-oauth-approval\n{aud, request, client_id, redirect_uri, scope, sub, user_code, exp}`.
  The page polls `/oauth/authorize/status`, and the code is issued only if that signature verifies
  under the account's pinned key. It redirects with `code`, `state` and `iss`.
- Tokens are random and opaque. Only their SHA-256 is stored, bound to the DPoP key thumbprint.
  Access tokens last 15 minutes and refresh tokens 30 days, and refresh rotates both.
  `/oauth/revoke` deletes both. Codes are single-use and last 60 s.
- The resource server accepts `Authorization: DPoP <token>` plus a proof with `ath`, from the same
  key. Repo writes need `transition:generic`, and the token's `sub` must be the repo.

## 6. Repository writes (`pds/src/writes.mts`, `pds/src/mst.mts`)

`createRecord`, `putRecord`, `deleteRecord`, `applyWrites` (create/update/delete, up to 200) and
`uploadBlob`:

1. read the head from the relay (or the pinned head), prefetch the repo CAR from the bytes plane and
   check every block against its CID;
2. apply the operations to the full key list and rebuild the MST. The MST is deterministic, so
   unchanged nodes keep their CIDs. It matches the ATProto interop vectors (tests);
3. build the unsigned commit (v3, `prev` null, TID `rev` greater than the last one), have it signed
   (section 4), and verify the signature;
4. import one CAR of the new blocks (commit, changed MST nodes, records) into the bytes plane
   (`POST /ipfs/`), authorized by a PDS-attested ES256 token. The bytes plane checks every block,
   the roots and the closure, stores the blocks on B2, reads them back, and returns a signed receipt.
   `uploadBlob` imports one raw block the same way;
5. move the head with compare and swap in the relay. A lost swap is retried from the new head
   (3 attempts), or answers `InvalidSwap` when `swapCommit` was given.

The head never names a block that is not stored. Bounds: `PDS_MAX_REPO_RECORDS` (2000),
`PDS_MAX_BLOB_BYTES` (1 MB), and the bytes plane's CAR export limits for reads.

Bytes-plane change: `worker/src/service-auth.mts` now accepts PDS-attested tokens signed with a
pinned P-256 key (`ES256`), because the Secure Enclave holds only P-256 keys. The header `alg` must
match the pinned key's type, high-S is refused, and a person's own token is still ES256K only.
`SERVICE_AUTH_PDS` and `SERVICE_AUTH_PDS_KEYS` pin `did:web:pds.yataverse.com` (production key)
and the staging Worker (staging key).

## 7. Staging

`yataverse-pds-staging` on `https://yataverse-pds-staging.04-feasts-minded.workers.dev`
(`pds/wrangler.jsonc` `env.staging`) and `yataverse-pds-relay-staging`. Its one test account is the
staging service DID, `did:web:yataverse-pds-staging.04-feasts-minded.workers.dev`, whose DID document
the staging PDS serves with the staging key as `#atproto`. The handle resolves through
`/.well-known/atproto-did`. Writes are switched by `PDS_STAGING_WRITES`, which never applies to
`pds.yataverse.com`. Blocks go to the production bytes plane (B2), content-addressed and attributed
to the staging DID.

E2E: `node scripts/pds-e2e.mts https://yataverse-pds-staging.04-feasts-minded.workers.dev` with the
broker running (`--key-ref yataverse-pds-staging --approve auto-test`; auto-approval is refused for
any key that is not `*-staging`).

## 8. Turning live writes on (owner, one step)

Decision needed: which accounts go into `PDS_REPOS`. Proposed (`pds/live-repos.proposed.json`):
`did:web:pds.yataverse.com`, handle `pds.yataverse.com`, signed by `yataverse-pds-prod`. It needs no
PLC registration, DNS change or account migration, because the PDS serves both the DID document
and the handle. Other options are each a separate owner decision: a new `did:plc` (an external PLC
write), or moving an existing account such as `awai.aozora.app` (an account migration).

The step, on 21mbp, from merged main:

```
node scripts/pds-live-writes.mts enable --owner-decision <decision ref>
```

It validates `set-pds-live-writes` with the owner as actor, checks the repos file against KeyCustody
and the bytes-plane pins, runs the deploy gate, and prints the rollback. It then deploys
`yataverse-pds-relay` and `yataverse-pds` with the relay bound and `PDS_LIVE_WRITES=on`, probes
the live PDS, and leaves the broker running in that terminal for host-confirm. Use `plan` instead of
`enable` to dry-run it. `disable` redeploys the checked-in config, which has writes off.
