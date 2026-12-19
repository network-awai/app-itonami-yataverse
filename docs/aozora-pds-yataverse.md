# Aozora PDS on pds.yataverse.com

Scope `codex:aozora-pds-yataverse`. Owner decision item 1164: the PDS runs on a separate
subdomain, `pds.yataverse.com`, not on the `yataverse.com` apex.

## Findings (2026-12-16)

- `yataverse.com` is served by the `yataverse-bytes` Worker (`worker/`, this repository,
  Cloudflare account `cloud-kotoba`). Its `did.json` had no `#atproto_pds` service, it had no
  XRPC or OAuth metadata, and it sent no CORS headers on `/.well-known/did.json`.
- `network-awai/app-aozora` already has a PDS (`packages/engine/pds`, ClojureScript Worker
  `app-aozora-pds`, live on `pds.aozora.app`). It binds R2 buckets (`aozora-pds-blobs`,
  `aozora-auth-data`) and D1, issues sessions, and takes writes. It does not meet the
  constraints of this scope (B2 only, no R2, no credentials, writes off), so it is not reused.
- `app-aozora-appview` and `app-aozora-engine` contain AppView and engine code, no PDS that
  could be hosted on yataverse.com.
- Aozora (`packages/appview/awai`) probes `${pdsOrigin}/xrpc/com.atproto.server.describeServer`
  and expects a `did` string, then reads `didResolutionUrl` and expects `id === serviceDid`.
  OAuth discovery requires `protected-resource.resource === pdsOrigin` and an authorization
  server whose `issuer` matches; it fails closed on a different origin.

## Decision

A separate Worker, `yataverse-pds` (`pds/`), in this repository, on the custom domain
`pds.yataverse.com`:

- Separate from `yataverse-bytes`, so it has its own deploy and rollback. It has no Durable
  Objects, R2, KV, D1 or secrets, so every version rollback is possible.
- Blocks come from the bytes plane (Backblaze B2 behind `yataverse.com`) through a service
  binding: the whole repository as one CAR (`/ipfs/<head>?format=car`), and per block
  (`?format=raw`) if that fails. Every block is checked against its CID before it is decoded.
- Hosted repositories are pinned in `PDS_REPOS` (`{did, handle, head}`); empty at first.
- Reads: `describeServer`, `identity.resolveHandle`, `repo.describeRepo`, `repo.getRecord`,
  `repo.listRecords`, `sync.getRepo` (CAR of commit, MST and records), `sync.getLatestCommit`,
  `sync.getRepoStatus`, `sync.listRepos`.
- OAuth metadata: the protected resource and the authorization server are both
  `https://pds.yataverse.com`. The `/oauth/*` endpoints answer `temporarily_unavailable`:
  no grants, sessions, credentials or app passwords are issued (ADR-0093).
- CORS: `PDS_ALLOWED_ORIGINS` only (`https://aozora.app`, `http://tauri.localhost`,
  `https://tauri.localhost`, `tauri://localhost`), never with credentials.
- Writes: every `POST /xrpc/*` goes through `liveWriteGate`. Off by default:
  `403 LiveWritesDisabled`, `requiresOwner: true`.

`describeServer.did` is the PDS's own service DID, `did:web:pds.yataverse.com`, whose document
(`/.well-known/did.json` on the PDS) names the PDS as `#atproto_pds` and holds no keys. Aozora's
host broker declares did:web resolution on the PDS origin, so this is the document its probe
reads. In addition, `yataverse-bytes` now publishes
`{id: "#atproto_pds", type: "AtprotoPersonalDataServer", serviceEndpoint: "https://pds.yataverse.com"}`
in that DID document (`ATPROTO_PDS_ENDPOINT`), with read-only CORS for the same origins
(`DID_DOC_READ_ORIGINS`).

## Ontology

`pds/src/ontology.mts`: object type `YataversePdsTarget` (`liveWritesEnabled: false`,
`liveWritesRequiresOwner: true`, `authServerOrigin === pdsOrigin`) and action
`set-pds-live-writes`. `VALIDATE_ONLY` returns the validation only; `VALIDATE_AND_EXECUTE`
returns edits only when valid. Turning writes on needs an owner actor and an owner decision
reference; an agent gets `INVALID`, `requiresOwner: true`. The Worker's effective state comes
only from the deployed vars `PDS_LIVE_WRITES` and `PDS_LIVE_WRITES_OWNER_DECISION`, and even
when both are set writes return `501 WritePathNotProvisioned`, because there is no write path
and no credentials.

## Deploy and rollback

`node scripts/pds-deploy.mts gate` must pass before a deploy (merged main, clean tree, one
custom domain, no DO/R2/KV/D1, writes off, tests), and `node scripts/pds-deploy.mts probe`
after it.


- `yataverse-pds`: `cd pds && CLOUDFLARE_ACCOUNT_ID=<cloud-kotoba> npx wrangler deploy --var SOURCE_COMMIT:<main>`.
  Adds the custom domain `pds.yataverse.com` (owner approved). Rollback:
  `wrangler rollback <version> --name yataverse-pds`; removal: `wrangler delete --name yataverse-pds`.
- `yataverse-bytes`: production runs a zero-DO version (no Durable Object bindings,
  `FOUNDRY_AYATORI_ZERO_DO=true`). Upload with a config derived from `worker/wrangler.jsonc`
  without `durable_objects` and `migrations`, through `wrangler versions upload` and
  `wrangler versions deploy`, so no Durable Object migration runs. Rollback target: the
  previous version id.
- Live probes after deploy: `describeServer`, both OAuth metadata documents, `did.json`, CORS
  for an Aozora origin and refusal for another origin, and `POST createRecord -> 403`.

## Owner decisions left

- Turning on live writes (`set-pds-live-writes`, requiresOwner).
- Credentials: account creation, sessions, OAuth grants, signing keys (ADR-0093).
- Which repositories to host (`PDS_REPOS`).
