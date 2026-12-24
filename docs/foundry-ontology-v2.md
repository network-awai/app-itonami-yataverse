# Foundry Ontology API v2 read compatibility

The gateway serves the [versioned OpenAPI contract](foundry-ontology-v2.openapi.yaml) under `/api/v2/ontologies`. The public catalog contains two immutable synthetic snapshots, `device-app-v0.1-initial` and `device-app-v0.1-updated`. The adapter imports the fixture rows into the existing ontology store model. The gateway applies its existing CID read policy to the ontology snapshot closure and the fixture's source, data root and declared release CIDs.

| Foundry operation or capability | Status | Gateway behavior |
| --- | --- | --- |
| `listOntologies`, `getOntology` | Supported | Lists readable fixture ontologies in `data`. Get accepts the API name or a gateway-issued RID. |
| `listObjectTypes`, `getObjectType` | Supported subset | Returns four types with string primary keys and properties. Type names are case-sensitive. Type metadata uses gateway RIDs and omits Foundry-specific icon and datasource metadata. |
| `listObjects`, `getObject` | Supported subset | Uses Foundry-style identity fields and top-level properties. Gateway-issued RIDs are local identifiers. Percent-encode the complete primary key, including any slash. Null and missing properties are omitted. |
| `listLinkedObjects` | Supported subset | Resolves declared directional links. A known object with no matches returns an empty `data` array. |
| `select` | Supported subset | Accepts repeated or comma-separated property names. Omit for all properties. Identity fields are always present. An unknown property is a 400. |
| `pageSize`, `pageToken` | Supported subset | Object types, objects and linked objects support sizes 1–1000, default 1000. Reuse the path, normalized selection and size. The terminal page omits `nextPageToken`. Objects and links include a decimal-string `totalCount`. |
| `snapshot` | Supported | Object and linked object lists accept the boolean flag. Fixture pages already read from an immutable snapshot. |
| Access and errors | Difference | Uses the gateway's public CID read policy. A denied dependency hides the ontology from discovery and blocks scoped reads with 451, including page continuation. Malformed deny configuration returns 503. Those refusals preserve the existing gateway error payload. |
| Other Foundry APIs and options | Unsupported | Actions, writes, search, interfaces, branch and scenario selection, SDK telemetry parameters, dynamic tenant or private ontology registration, and Foundry OAuth scopes are outside this contract. |

## Routing

The Worker also serves an OAuth-protected Foundry v2 API under the same prefix (`worker/src/foundry-v2.mts`, #92). One rule picks the handler for each request to `/api/v2/ontologies`:

| Request | Handler |
| --- | --- |
| No `Authorization` and no `Origin` header, and the path is the catalog root or names `device-app-v0.1-initial` or `device-app-v0.1-updated` by API name or gateway RID | This public, read-only contract |
| Any other request: an `Authorization` header (valid or not), an `Origin` header (browsers), `OPTIONS` preflight, or another ontology selector | The OAuth API |

So an anonymous catalog list returns the public device-app ontologies, and a catalog list with a token returns the OAuth ontology. A token is never downgraded to an anonymous read: an invalid token gets 401 and a valid token gets 404 for a device-app ontology. Browser requests stay under the OAuth API's origin allowlist, as this contract has no CORS support.

| Source type | Link | Destination | Reverse |
| --- | --- | --- | --- |
| `device` (`deviceId`) | `hasInstallation` | `installation` (`installationId`) | `device` |
| `installation` (`installationId`) | `usesRelease` | `appRelease` (`releaseCid`) | `installations` |
| `appRelease` (`releaseCid`) | `releaseOf` | `app` (`appId`) | `releases` |

The endpoint shapes follow Palantir's published reference. [Ontology catalog](https://www.palantir.com/docs/foundry/api/ontologies-v2-resources/ontologies/list-ontologies), [object types](https://www.palantir.com/docs/foundry/api/ontologies-v2-resources/object-types/get-object-type), [objects](https://www.palantir.com/docs/foundry/api/ontologies-v2-resources/ontology-objects/list-objects), [linked objects](https://www.palantir.com/docs/foundry/api/ontologies-v2-resources/linked-objects/list-linked-objects)

## Pinned inputs

| Input | Commit | SHA-256 |
| --- | --- | --- |
| Synthetic fixture manifest v0.1 | [Kotoba #1386](https://github.com/kotoba-lang/kotoba/tree/d1e26778adad12df5ab9c4a8361b2eb988cb9aaa/examples/device-app-ontology/fixture) | `ed46054657e61250b0402b8d1826ae421becd06b5333ac2c49cbc6be4df786a8` |
| Maker definition `.mts` | [Kotoba #1387](https://github.com/kotoba-lang/kotoba/tree/5c3ee11049704d218a706d9c0aaacfac823b6b1e/examples/device-app-ontology/sdk/generated) | `e41cbe6208f495ad1c757d0182df45fa59216413f608270395ae3ec68cc513fe` |
| Generated JSON model | [Kotoba #1387](https://github.com/kotoba-lang/kotoba/tree/5c3ee11049704d218a706d9c0aaacfac823b6b1e/examples/device-app-ontology/sdk/generated/ontology) | `0d518bef6bc7da31f1855157b0afee6e1f2b645f04276d5fe0ddb0b4f00b1e76` |

## Verification

| Input | Execution path | Result |
| --- | --- | --- |
| Synthetic v0.1 | Real Worker handler on loopback HTTP | Seven GET operations, projection, continuation and termination, six link directions, and CID denial on direct, linked and continued reads passed. |
| Synthetic v0.1 | Unmodified generated SDKs via local wire-to-HTTP bridge | TypeScript 9/9, Python 9/9, Java 9/9. Seven cases per SDK sent HTTP requests. Two basis/source mismatch cases were handled by the bridge before HTTP. |
| Pinned `.mts` | Local Maker 0.94.0 validation, followed by real loopback HTTP readback | Passed. Model matches the pinned JSON, and all four types, properties, object keys and six directed link traversals match both snapshots. |
| Pinned `.mts` | Official Palantir OSDK direct connection | Unverified. The pin supplies a Maker definition and Kotoba local-executable SDKs. No Palantir-generated client was connected. |
| Both | Stub responses | No stub runs. The HTTP server dispatches to the production Worker handler. |

The bridge takes basis and observation metadata from the SDK's pinned snapshot inputs. It reads the device issuer and installation rows through HTTP. The seven GETs do not expose the native SDK's distinction between an observed empty inventory and an unobserved scope. The bridge uses the input's observation record for that distinction and checks that the gateway returns no rows for the unobserved scope.

Reproduce with Node.js 24, pnpm, authenticated GitHub CLI access to the pins, Python 3 and JDK 17 or later. Keep the Maker workspace on a volume that supports symlinks and supply a writable executable output directory for the harness.

```sh
pnpm install --no-lockfile
pnpm test
mkdir -p .agent-output/maker
printf '%s\n' '{"private":true,"type":"module","dependencies":{"@osdk/maker":"0.94.0"}}' > .agent-output/maker/package.json
pnpm -C .agent-output/maker install --no-lockfile
node test/foundry/run-sdk.mts .agent-output/foundry-http .agent-output/maker
```

For separate storage, add `--store-dir <package-store> --package-import-method=copy` to the pnpm installs and pass the external output directory as the first argument to `run-sdk.mjs`.

## Server-side OAuth with the official SDK

Use `https://yataverse.com` as the base URL for both
`@osdk/oauth`'s `createConfidentialOauthClient` and the OSDK or Platform SDK
client. Pass the scopes assigned to the registered Awai service client
explicitly. For example, an Ontology reader requests `api:ontologies-read`.
An Ontology SQL client requests `api:ontologies-read` and
`api:sql-queries-execute`, subject to its issuer registration.

The Yataverse Worker implements `POST /multipass/api/oauth2/token` for
server-side `client_credentials`. Use Basic authentication or send
`client_id` and `client_secret` together in the URL-encoded form body. The
Worker forwards the grant using Basic authentication to
`https://auth.awai.network/oauth/token`. The issuer authenticates the client
and issues the token with the Yataverse audience.

## Browser OAuth with the official SDK

Register the public client and its exact HTTPS callback with Awai Authn. Set
`FOUNDRY_BROWSER_ORIGIN` on Yataverse to that callback origin. Use
`https://yataverse.com` as the SDK base, with `scopes: ['api:ontologies-read']`
and `tokenStorage: 'none'` for the interactive read grant. The Worker sends
authorization requests to Awai's passkey sign-in and consent flow. It relays
the one-time PKCE code exchange for the configured application origin. The
callback and the access token use the issuer `https://yataverse.com/multipass`.
Refresh tokens and token revocation require additional support.

`pnpm run check:browser-oauth --authn DIR` runs the official browser SDK
(`createPublicOauthClient`) through this Worker and the Awai issuer in one process.
DIR is the `authn` folder of a `network-awai/kotobase-control-plane` checkout. It
covers sign-in, consent, the Ontology read, a reused code, a foreign origin, another
verifier and a changed state. The passkey session is synthetic.

## Restricted Developer Console clients

For a public browser client, use the same restricted operation policy with
the client ID registered in Authn's `YATAVERSE_OAUTH_RESTRICTED_BROWSER_CLIENTS`
registry. Configure its origin for browser requests. The browser may request
Ontology, Admin and Dataset read scopes through the Multipass S256 flow.
It may also request `api:use-sql-queries-execute` with Ontology read.
Yataverse checks the signed client and the live Authn grant on each API
request, then applies the existing data permissions of the signed-in user.

Authn can issue restricted client-credentials tokens for
`api:use-ontologies-read`, `api:use-ontologies-write`, `api:use-admin-read`
and `api:use-datasets-read`, along with the SQL scopes below. The Worker verifies the signed restricted client
claim and matches the request against the same client's
`FOUNDRY_RESTRICTED_CLIENT_OPERATIONS` binding. For example:

```json
[
  {
    "clientId": "orders-reader",
    "operations": [
      { "method": "GET", "path": "/api/v2/admin/users/getCurrent" },
      { "method": "GET", "path": "/api/v2/ontologies/pilot/objectTypes/Order/fullMetadata" },
      { "method": "POST", "path": "/api/v2/ontologies/pilot/objectSets/loadObjects" },
      { "method": "GET", "path": "/api/v2/datasets/ri.foundry.main.dataset.00000000-0000-4000-8000-000000000001" }
    ]
  }
]
```

Use the exact method and concrete pathname the SDK sends, including any
metadata operation the SDK uses to resolve a type before querying it. The
policy covers supported public Ontology metadata, object and Object Set reads,
Admin reads, and Dataset detail and schema reads. The existing snapshot,
Dataset and Admin grants still determine which data the authenticated client
can see. A missing operation grant, cross-namespace scope, Conjure call or
WebSocket subscription returns `ApiUsageDenied`. Scope and grant denials
are independent of the resource permissions. Use a fresh client ID when
configuring this mode.

A restricted confidential client can create a temporary Object Set with
both `api:use-ontologies-read` and `api:use-ontologies-write` plus an explicit
`POST /api/v2/ontologies/{ontology}/objectSets/createTemporary` grant. Replace
`{ontology}` with the exact identifier used in the request. The existing
snapshot access checks, encrypted storage configuration and write limits
apply. Creation grants no read operations. To fetch the definition, grant
`GET /api/v2/ontologies/{ontology}/objectSets/{objectSetRid}` with the literal
`{objectSetRid}` placeholder or the specific RID. To load its rows, grant the
relevant Object Set read operation separately. Restricted browser clients
cannot request the write scope.

Ontology Actions require both Ontology scopes, plus the exact
`POST /api/v2/ontologies/{ontology}/actions/{action}/apply` or `applyBatch`
path in the restricted policy. Main writeback also requires the configured
main-writer identity. Scenario operations still check Scenario ownership and
snapshot permissions. Scenario creation and rebase require both scopes.
For Scenario reads and rebase, a grant can use `{scenarioRid}` as one path
segment immediately after `/scenarios/`. Each remaining segment identifies
the operation and any concrete resource names. The same checks apply to
validation-only requests.

SQL operations use the following restricted scopes and separate operation
grants. For `getStatus`, `getResults` and `cancel`, use `{sqlQueryId}` in the
position shown to grant the operation across submitted queries.

| Operation | Method and path | Scope |
| --- | --- | --- |
| Ontology SQL | `POST /api/v2/sqlQueries/executeOntology` | `api:use-ontologies-read` and `api:use-sql-queries-execute` |
| Submit Dataset SQL | `POST /api/v2/sqlQueries/execute` | `api:use-sql-queries-execute` |
| Query status | `GET /api/v2/sqlQueries/{sqlQueryId}/getStatus` | `api:use-sql-queries-read` |
| Query results | `GET /api/v2/sqlQueries/{sqlQueryId}/getResults` | `api:use-sql-queries-read` |
| Cancel a query | `POST /api/v2/sqlQueries/{sqlQueryId}/cancel` | `api:use-sql-queries-execute` |

Browser grants can use synchronous Ontology SQL. Saved Dataset queries use
confidential credentials. They support Dataset inputs and SELECTs with no
inputs. The Worker applies ownership and rechecks all referenced Dataset
inputs before releasing a saved result. Deploy the updated execution
coordinator alongside the Worker when async SQL is enabled. Its scope
validator accepts an empty Dataset input list for source-free queries.

### Function resource grants

For a restricted application, add `functionRids` to its operation policy
entry. A function is visible or executable only if its selected RID appears
in this list. The policy filters named metadata, RID lookups, batches,
Ontology Query Type listings and the Query Types in full Ontology metadata.
The same RID check applies to built-in, hosted and published SQL functions.
Value Type metadata retains its exact path and Functions read scope.

Use `api:use-functions-read` for Functions metadata and
`api:use-functions-execute` for synchronous, asynchronous and streaming
execution. Explicitly grant each method and path the SDK calls. Generated
OSDK clients can load `/api/v2/ontologies/{ontology}/queryTypes/{queryApiName}`
before executing a query. Ontology Query routes use
`api:use-ontologies-read` and the same Function RID grant. Browser grants
can use this Ontology Query path.

For asynchronous result retrieval and cancellation, configure
`POST /api/v2/functions/executions/{executionId}/getResult` and
`POST /api/v2/functions/executions/{executionId}/cancel`.
Yataverse checks the execution owner and current Function RID grant.
Deploy the updated execution coordinator alongside the Worker when using
remote Function executions. The new coordinator RPCs enforce RID access
before returning status or canceling an execution.

### Generated Agent and model permissions

Restricted confidential clients can use `api:use-agents-read` for Agent
definition versions, session metadata and state. Session creation and event
delivery require `api:use-agents-write`. Add each Agent API name to
`agentApiNames` in the client's operation policy. The name is scoped to the
Worker's configured Ontology, and existing Agent readers and writers grant
access to the authenticated identity. The Worker checks the policy again
when accessing a stored session. Grant a dynamic session path through the
single `{agentSessionId}` segment in the operation policy.

For `api:use-language-models-execute`, grant the exact
`POST /api/v2/llm/proxy/openai/v1/chat/completions` operation. The Worker
also matches the authenticated caller and model in `FOUNDRY_LMS_ROUTES`
and checks project attribution before forwarding the request. Standalone
LMS callers continue to use their configured model grants. Model selection
and attribution are governed by the same model registry for both modes.

## Platform Admin user reads

The Worker recognizes these Foundry SDK routes under `/api/v2/admin/users`:

- `GET /getCurrent` returns the caller's current user.
- `GET /{userId}` returns a visible user of the requested status.
- `GET /api/v2/admin/users` lists visible users and accepts `include`, `pageSize` and `pageToken`.
- `GET /{userId}/getMarkings` returns the configured membership view for an authorized user.

Each request requires a verified access token with `api:admin-read` and an exact
issuer, subject and client ID match in the operator's directory projection.
Supply that projection via the private Worker binding
`FOUNDRY_ADMIN_USER_DIRECTORY`. Its `users` array contains entries with a
Foundry-shaped `profile` and optional `markings` array. Each profile supplies
`id`, `username`, `realm`, `status` and `attributes` using authoritative
directory values. A `readers` entry contains `issuer`, `subject`, `clientId`,
optional `currentUserId`, visible user IDs in `users`, and the user IDs whose
membership can be read in `markingUsers`. Empty membership requires an
explicit empty `markings` array in the corresponding user entry.

Listing tokens are scoped to the caller, request and directory revision.
An unavailable or invalid projection returns `AdminApiUnavailable`. An
explicitly registered Multipass browser client can request Admin read with the
ontology read scope after consent when Authn enables
`YATAVERSE_OAUTH_BROWSER_ALLOW_ADMIN=true`. Register the browser issuer
`https://yataverse.com/multipass`, the Authn-issued subject and the public
client ID together in the directory view. The Worker verifies grant status
before serving Admin reads. App integrations continue to use the shared
operation consent broker.

[Foundry Admin Users API](https://www.palantir.com/docs/foundry/api/admin-v2-resources/users/get-current-user)

## Platform Admin markings and CBAC

The same Worker binding can contain a `markingDirectory` with Foundry-shaped
`categories` and `markings` arrays. In each reader grant, `markingCategories`
lists the categories visible to that issuer, subject and client. A category's
`markings` array must match the member records in the directory. Both list
routes support marking type, deleted-record filtering and caller-bound
pagination with a maximum page size of 100.

For CBAC, a reader needs `cbac: true` and visibility of the applicable
categories. A directory's `cbac` object supplies:

- `implications`, a map from a classification marking ID to the markings it implies.
- `restrictions`, a list of rules with `whenAll` marking IDs, `disallow` marking
  IDs and `requireAny` groups. An active group requires at least one of its IDs
  in the request.
- `banners`, keyed by `PORTION_MARKING` or `BANNER_LINE`. Each layout has ordered
  `groups`, a layout `join` string, an `emptyLabel` and ordered `styles`. A group
  supplies `categoryId`, a map of marking IDs to `labels` in display order,
  `join` and optional `prefix` and `suffix`. A style supplies `whenAll`,
  `textColor` and `backgroundColors`. The first matching style is used.

The restrictions endpoint needs `preview=true` and an explicit membership
list for the caller's current user. It evaluates conjunctions across
categories and disjunctions within the categories configured for OR. The
response reports classification validity and caller membership separately.
Configure rules and rendering from the institution's policy. An absent
CBAC policy returns `CbacUnavailable`. The Admin API rejects classifications
that would disclose markings outside the caller's catalog view.

[Foundry Markings](https://www.palantir.com/docs/foundry/api/admin-v2-resources/markings/list-markings)
· [Foundry CBAC banner](https://www.palantir.com/docs/foundry/api/admin-v2-resources/cbac-banners/get-cbac-banner)
· [Foundry CBAC restrictions](https://www.palantir.com/docs/foundry/api/admin-v2-resources/cbac-marking-restrictions-objects/get-cbac-marking-restrictions)

## AIP Chat Completions

Official AIP `generateText` and `streamText` use
`POST /api/v2/llm/proxy/openai/v1/chat/completions`. Yataverse requires a
verified access token with `api:use-language-models-execute`. Supply the private
`FOUNDRY_LMS_ROUTES` array with entries containing the API-facing `model`,
`upstreamModel`, and a `grants` array. Each grant names an `issuer`,
`subject`, and `clientId`. Its optional `attribution` array names the project
RIDs the caller can use. Model API names and registered model RIDs are matched
exactly against the configured entries.

Bind `FOUNDRY_LMS_UPSTREAM` to the authorized OpenAI-compatible inference
service. The binding receives requests at
`https://api.murakumo.cloud/v1/chat/completions`. An optional
`FOUNDRY_LMS_UPSTREAM_BEARER` secret supplies the downstream service's own
credential. Yataverse sends the authorized request fields and maps the model
identifier. JSON responses and server-sent events pass through with cache
control set to `no-store`. Request and response lifetimes follow the caller's
connection. Request JSON is bounded to 16 MiB.

The existing Authn registration needs a grant for the LMS scope, and the
deployment needs a separately provisioned and authorized inference service
binding and model catalog. End-user app integrations use the shared
operation consent broker.

[Foundry Chat Completions API](https://www.palantir.com/docs/foundry/api/v1/llm-apis/models/openai-chat-completions-proxy)
· [Kotoba end-user app environment](https://github.com/kotoba-lang/kotoba/blob/main/lib/kotoba.wasmWebcomponent/docs/app-environment-contract.md)

## Additional OAuth snapshot

An operator can publish reviewed public CARs by listing their exact CIDs in
`FOUNDRY_ADDITIONAL_SNAPSHOT_CIDS` (comma separated) after verifying their bytes
and storage receipts. The legacy `FOUNDRY_ADDITIONAL_SNAPSHOT_CID` remains
supported. The existing OAuth reader scope authorizes the same metadata reads.
Use the CID with `fetchOne`, an exact `basisCid` object-set filter, or
`countSnapshotQuads`. Unfiltered listings retain the configured primary
snapshot. The configured parent applies to the primary snapshot. A stored CID
outside these bindings is unavailable through the OAuth Foundry endpoint.

## Private OAuth Ontology CARs

A deployment can keep a new Ontology snapshot in encrypted storage and read it
through the authenticated Foundry routes. Seal the CAR offline with a dedicated
32-byte base64url key supplied as `FOUNDRY_PRIVATE_SNAPSHOT_KEY`.

```
node scripts/osdk/seal-private-ontology-car.mts ONTOLOGY_RID INPUT.car OUTPUT.jwe
```

Store the encrypted file at the command's `storeKey` under the Worker's
`B2_PREFIX`. Only upload that envelope to the private key. Supply the same
encryption key as a Worker secret. This path uses the existing primary and
additional snapshot approval settings. List each private CID separately in
`FOUNDRY_PRIVATE_SNAPSHOTS`, with the OAuth subjects and client IDs allowed to
read that snapshot.

```json
{
  "<basisCid>": [{ "subject": "<oauth-subject>", "clientId": "<oauth-client-id>" }]
}
```

The Worker checks the route's OAuth scopes, the current snapshot approval, and
the matching reader pair. It verifies the encrypted envelope's Ontology and
basis CID, the complete CAR, and the CID read deny list before returning data.
An unavailable or invalid envelope fails the request on the private path.
Use an empty reader array to revoke all readers while keeping a CID classified
as private. A reader entry without a view can read the whole snapshot and
its available branches.

A reader entry can include a view with explicit row and property grants.
For example, this configuration grants one row and one ordinary property:

    {
      "<basisCid>": [{
        "subject": "<oauth-subject>",
        "clientId": "<oauth-client-id>",
        "view": { "rows": [{ "objectType": "Child", "primaryKey": "old", "properties": ["label"] }] }
      }]
    }

Rows absent from the view are invisible. The selected row's primary key
is always readable. Other properties absent from the grant are null in SQL
and follow the OSDK response's normal null representation. The Worker builds
the read view before computing derived values, filtering, joining or
aggregating. A relation requires both visible endpoints. RDF for this view
comes from its projected facts. Per-row source provenance is withheld. Direct media reads require a visible and
declared reference to the item. A configuration change invalidates stored
SQL results and materialized page continuations for the former configuration.

The operator can attach evaluated marking summaries to a row grant through
its optional `markings` map. Each key names a property readable through
that grant, including the primary key. Provide only outcomes for the
configured reader and verified basis. For example:

    {
      "objectType": "Child",
      "primaryKey": "old",
      "properties": ["label", "aliases"],
      "markings": {
        "label": { "disjunction": [{ "conjunctive": ["marking-id"] }] },
        "aliases": { "elements": [
          { "disjunction": [{ "containerConjunctive": ["source-marking-id"] }] },
          null
        ] }
      }
    }

A `disjunction` contains the known alternative marking summaries for a
single value, or an entire array whose elements share the same summary. An
`elements` list follows the order and length of the stored array. A `null`
entry or omitted marking summary returns `errorComputingSecurity` when
requested for a visible value. Each Object Set page includes only the
marking summaries referenced by the values in that page. Markings on values
computed by a query still require their own evaluated outcomes. A derived
property with a declared CAR type exposes that type to the SDK, which can
then decode the secured value.

Each restricted reader may also have a `branches` map alongside `view`.
Keys are the names in the verified CAR's branch map. Each value has the
same `rows` format as the main view, including optional cell markings:

    {
      "<basisCid>": [{
        "subject": "<oauth-subject>",
        "clientId": "<oauth-client-id>",
        "view": { "rows": [] },
        "branches": {
          "lab": { "rows": [{ "objectType": "Child", "primaryKey": "old", "properties": ["label"] }] }
        }
      }]
    }

The Worker resolves a branch name or its declared RID against the approved
CAR and applies the named view to the facts and links after the branch edits.
A name with no matching grant is refused. Saved SQL selects the first
existing `fallbackBranchIds` candidate, or the default basis if none
exists. An existing candidate requires its own grant. Stored SQL results
are tied to that branch and the current private access configuration.

Restricted readers can also have a `scenarios` map alongside `view`
and `branches`. The key is the scenario RID. The grant contains the stored
coordinator revision and a view for that exact revision of the scenario.
Use `null` for the immutable creation record before a coordinator revision
exists. This grant is still inside the reader entry for the approved basis CID.

    {
      "<basisCid>": [{
        "subject": "<oauth-subject>",
        "clientId": "<oauth-client-id>",
        "view": { "rows": [] },
        "scenarios": {
          "<scenarioRid>": {
            "revision": "<storedRevision>",
            "view": { "rows": [{ "objectType": "Child", "primaryKey": "old", "properties": ["label"] }] }
          }
        }
      }]
    }

The Worker verifies scenario ownership, expiration and the stored revision.
It applies the saved branch and object edits before projecting the view, and
only links between visible rows survive. Object and Object Set reads, property
attachment and media reads, and synchronous Ontology SQL can use this view.
A continuation reauthorizes the scenario, and an edit or rebase requires a
fresh revision grant and a new page token.

Restricted readers can subscribe to objects and links on an authorized
published main or named branch, or in a saved Scenario. The Worker evaluates membership and changes
using the same row and cell projection as a read. An authorized publication
change can produce object and link updates. The Worker rechecks the current
publication or Scenario after capturing a restricted view. A change during
capture triggers a fresh read before any update is sent. A reader who loses
access receives a terminal error for the affected subscription. Scenario edits
require a fresh revision grant before the reader can subscribe again.

Restricted readers have read access. Scenario creation, diff listings, edits,
merges, main writeback and publication changes require wider permissions. The
deployment operator supplies the evaluated views and marking summaries.

[Foundry Scenarios](https://www.palantir.com/docs/foundry/ontology/overview-ontology-scenario)

[Foundry Ontology branching](https://www.palantir.com/docs/foundry/ontologies/branching-ontology) ·
[Saved SQL branch selection](https://www.palantir.com/docs/foundry/api/sql-queries-v2-resources/sql-queries/execute-sql-query)

[Foundry Object Set Load](https://www.palantir.com/docs/foundry/api/ontologies-v2-resources/ontology-object-sets/load-object-set) ·
[Property security markings](https://www.palantir.com/docs/foundry/security/property-security-markings)

Keep plaintext private CARs and their blocks outside public IPFS imports and
mirrors. A previously published plaintext block may still be available from
the public store or elsewhere.

## OAuth temporary Object Sets

`POST /api/v2/ontologies/{ontology}/objectSets/createTemporary` accepts the
same supported Object Set definitions as the authenticated catalog reads. It
requires `api:ontologies-read` and `api:ontologies-write`. The returned
`objectSetRid` can be used in a reference expression or passed to the
Platform SDK's preview Object Set definition endpoint. These reads require
`api:ontologies-read` and are scoped to the creating OAuth subject and ontology,
including requests that use the ontology's other identifier. The definition
expires one hour after creation. Loading its objects evaluates the current
catalog and its current CID read and publication policy.

The Worker stores encrypted definitions under
`<B2_PREFIX>foundry-temporary-object-sets/`. Configure the prefix's B2 lifecycle
rule to hide objects after one day and delete hidden versions after one day
before enabling the feature. The API enforces the one-hour expiry independently
of physical deletion. Enable it with a separate
`FOUNDRY_TEMPORARY_OBJECT_SET_KEY` secret containing 32 random bytes in unpadded
base64url. Replacing that key invalidates outstanding RIDs. Keep the existing
B2 prefix permissions and write-limit bindings in place. Production acceptance
requires a provisioned key, the lifecycle rule and an authorized OAuth round trip.

[Foundry Create Temporary Object Set](https://www.palantir.com/docs/foundry/api/ontologies-v2-resources/ontology-object-sets/create-temporary-object-set) ·
[Backblaze B2 lifecycle rules](https://www.backblaze.com/docs/cloud-storage-lifecycle-rules)

## Consistent Object Set and GET list pages

The official TypeScript SDK's `asyncIter()` and `fetchPage({ $snapshot: true })`
request a fixed result across `loadObjects`, `loadObjectsMultipleObjectTypes`,
and `loadObjectsOrInterfaces`. The first request fixes the projected rows,
their order, and the interface mappings. Continue with the same selector,
branch, Scenario, page size, and projection. The Worker binds the cursor to
the authenticated OAuth subject and client and checks the current publication
policy and CID read denial for the original data before returning each page.
Current Scenario access also applies.

When `snapshot=false` or the flag is omitted, all three Object Set load
operations read the current publication, branch or Scenario on every page.
The cursor binds the caller and original request, including any temporary
Object Set reference. Each continuation still resolves the reference and
checks current access. Rows can repeat or be skipped if edits shift the
offset. Previously issued live cursors remain valid in their original
revision. Subsequent cursors use the new request binding.

The Platform SDK's GET object and linked object lists also accept
`snapshot=true`. The same cursor keeps the initial projection, ordering
and membership for authenticated CAR and Android catalog reads. An
object edit or deletion of the link source can change a fresh request
while traversal with the original cursor still returns the initial rows.
Authenticated CAR traversal continues to check the original CID policy.
[List Objects](https://www.palantir.com/docs/foundry/api/v2/ontologies-v2-resources/ontology-objects/list-objects) ·
[List Linked Objects](https://www.palantir.com/docs/foundry/api/ontologies-v2-resources/linked-objects/list-linked-objects)

With `snapshot=false` or the default, the authenticated CAR GET lists
read the current publication, branch or Scenario on every page. An edit can
shift an offset and therefore repeat or skip rows. New cursors are scoped to
the OAuth caller, query and selected view. Cursors issued before this change
can continue while their original CAR and edit revision still match.

For a result with additional pages, the Worker retains up to 4 MiB of result
and cursor state for ten minutes. It encrypts the record with the existing
`FOUNDRY_TEMPORARY_OBJECT_SET_KEY` and stores the ciphertext under
`<B2_PREFIX>foundry-temporary-object-sets/pages/`, covered by the same B2
lifecycle rule and write budgets. A first request that fits on one page
does not store a cursor. An expired or unavailable result returns
`ConsistentSnapshotError` or a storage error. A cursor with changed query
arguments or a different principal returns `InvalidPageToken`. The loopback
server keeps the same result in bounded process memory.

[Foundry snapshot pagination](https://www.palantir.com/docs/foundry/api/general/overview/paging)

## Search Objects

The authenticated Worker handles
`POST /api/v2/ontologies/{ontology}/objects/{objectType}/search` with the
`api:ontologies-read` scope. Search uses the same verified CAR and typed
filter evaluation as Object Sets. It accepts comparison, null, membership,
boolean and term filters, field ordering, and property projection through
`select` or plain property, primary-key and title selectors in `selectV2`.
The initial request can select a named branch or an owned Scenario. Search
also works on the OAuth Android catalogs and the OntologySnapshot catalog.

For CAR object types, `snapshot=true` retains the original search result
under the same cursor limits and CID checks as Object Sets. A live search
reads the current revision on each page and may shift results when rows
change. Either cursor must be used by the same caller with the same query and
scope. The Worker performs the search in memory and supports
`executeInMemoryOnly`.

Relevance ranking, vector filters, regular expressions, struct
selectors and reducers, and reference signing are outside this coverage.
Text analysis and error behavior still need comparison with a live tenant.
[Foundry Search Objects](https://www.palantir.com/docs/foundry/api/v2/ontologies-v2-resources/ontology-objects/search-objects)

## Geospatial filters

The loopback Object Set and authenticated Worker Object Set and Search
Objects routes handle the official OSDK `$within` and `$intersects`
filters on geospatial properties. Search also accepts
`doesNotIntersectBoundingBox`, `doesNotIntersectPolygon`, and
`geoShapeV2` with envelope or GeoJSON geometry. A filter is evaluated
within the selected ontology, branch or Scenario. It can be used inside an
Ontology SQL table provider.

Point data can use a GeoJSON Point, a WGS 84 `latitude,longitude` string,
or a geohash. Shape data accepts GeoJSON geometries, including GeoJSON
strings. Reads project the geometry in GeoJSON. Distance uses a
great-circle calculation for point properties. Region predicates use JSTS
planar topology and include boundaries. A bounding box with west longitude
greater than east is split at the antimeridian. Individual geometries are
bounded to 8,192 positions. Foundry's exact boundary and distance
behavior still needs tenant comparison.

[Palantir OSDK geospatial filters](https://palantir.github.io/osdk-ts/sdk/filtering#geospatial-filters) ·
[Foundry geospatial properties](https://www.palantir.com/docs/foundry/geospatial/ontology)

## Runtime derived properties

The TypeScript OSDK sends `withProperties` as part of an Object Set. The
loopback server and OAuth Worker evaluate the definitions against the current
authorized rows and links. The results can be selected, filtered, ordered,
paged, and aggregated without changing the underlying objects. A branch or
Scenario uses that view's links. SQL table providers expose the computed names
as columns, including when validating a dry run.

The adapter handles direct values, single-link values, filtered and chained
link aggregations, and the numeric and date expressions emitted by the pinned
`@osdk/client` 2.96.0. The Interface REST response can project computed
values. The pinned client's Interface conversion omits runtime aliases from
the returned Interface instance. Derived Interface link traversal needs
separate verification. Foundry subscriptions exclude sets with
`withProperties`.

[Palantir OSDK derived properties](https://palantir.github.io/osdk-ts/sdk/derived-properties) ·
[Palantir OSDK subscriptions](https://palantir.github.io/osdk-ts/sdk/subscriptions)

## Vector nearest neighbors

The official TypeScript OSDK sends `nearestNeighbors` as part of an Object
Set. Loopback and the OAuth Worker search the rows visible to that set and
branch or Scenario and return at most the requested 1–500 neighbors. The
vector property's metadata sets its dimension, up to 2,048, and its
similarity function. CAR registries declare these with
`vector<2,COSINE_SIMILARITY>`, `DOT_PRODUCT`, or `EUCLIDEAN_DISTANCE`.
Vector properties are returned when explicitly selected.

`$orderBy: "relevance"` orders by descending score and exposes `$score`.
The adapter uses a bounded exact scan. Scores use `(1 + cosine) / 2`
with a positive floor, `1 + dot` for nonnegative dot products and
`1 / (1 - dot)` for negative products, and `1 / (1 + distance)` for
Euclidean distance. The optional threshold applies to the returned score.
Foundry's exact score scale and approximate rankings require tenant
comparison. Text input requires a configured embedding model and currently
returns `EmbeddingModelUnavailable`.

[Palantir TypeScript OSDK nearest neighbors](https://www.palantir.com/docs/foundry/ontology-sdk/typescript-osdk#nearest-neighbors)

## Aggregate Objects

The authenticated Worker implements
`POST /api/v2/ontologies/{ontology}/objects/{objectType}/aggregate`
with `api:ontologies-read`. It uses the same current CAR, branch or owned
Scenario and CID checks as Object Set reads. Filters, metrics, grouping
and accuracy share the Object Set aggregation engine.

The Platform SDK's preview `POST /objects/{objectType}/count` uses the same
view and returns the number of objects of that type as `count`.

The engine supports exact, fixed-width, range and duration groups.
Duration buckets return the start as an ISO date or timestamp. Fixed
durations use the UTC epoch, and calendar buckets use UTC boundaries
with weeks starting on Monday. Dates accept days and calendar units.
Timestamps also accept milliseconds, seconds, minutes and hours.
Weeks, months, quarters and years accept a width of one.
Bucket alignment and approximate results still need comparison with a live
Foundry tenant.
[Foundry Aggregate Objects](https://www.palantir.com/docs/foundry/api/v2/ontologies-v2-resources/ontology-objects/aggregate-objects) ·
[Date and time grouping in OSDK](https://www.palantir.com/docs/foundry/ontology-sdk/typescript-osdk#datetime-grouping)

## Load links by object type

The OAuth Worker and loopback server accept
`POST /api/v2/ontologies/{ontology}/objects/{objectType}/loadLinks`.
The request supplies up to 5,000 distinct source primary keys and between
1 and 50 concrete link names. The response groups links by source and includes
only `__apiName` and `__primaryKey` on each source and target locator. Missing
sources and sources without links are omitted.

Pages are sized in links. A source can reappear on the next page. Keep the
same ordered source keys, link names, and page size for continuation.
The Worker binds the cursor to the authenticated caller and the current
publication and edit revision. Authorized CAR branches and Scenarios use
the same visibility and CID checks as other object reads. The snapshot
catalog permits only published sources and their authorized parent links.

The loopback route supports configured branches and Scenarios. Exact
page sizing, cursor lifetime, and link ordering still need comparison with a
live Foundry tenant. The optional `computeUsage` field is currently omitted.
[Palantir Platform SDK load links](https://github.com/palantir/foundry-platform-python/blob/develop/foundry_sdk/v2/ontologies/ontology_object.py)

## Staged writes in loopback Actions

A trusted loopback host can register a function on an existing Action type
with `startOsdkServer({ stagedActions })`. Each registration names the
ontology and Action, the object and link types it can edit, and any nested
Actions it may invoke. The host executes the function with a dedicated local
bearer and the supplied `transactionId`, and awaits the SDK's pending edits
before the execution returns. `VALIDATE_ONLY` continues to check Action
parameters without running the function.

The official WriteableClient sends ordered batches to
`POST /api/v2/ontologies/{ontology}/transactions/{transactionId}/edits`.
The execution reads its unpublished writes and the latest committed values
for other objects. Nested registered Actions and published Ontology SQL
Functions reuse the private transaction.
On success the store commits the edit batch atomically and notifies
subscribers. If an execution fails or a concurrent commit changes an object it
writes, the server discards all staged changes. Failed edit batches leave
earlier successful batches in the same execution intact.

This loopback path covers registered main-view Actions and foreign-key
links. Scenario and Branch transactions, registered Action batches, and
direct staging of SQL requests are outside this coverage. The Foundry
lifecycle and exact error behavior still need live comparison.
[Foundry staged writes](https://www.palantir.com/docs/foundry/functions/typescript-v2-staged-writes) ·
[Action consistency and isolation](https://www.palantir.com/docs/foundry/action-types/consistency-guarantees#current-staged-writes-behavior)

## Staged writes in Worker Actions

A trusted Worker entry point can use `createWorker({ stagedActions })`. The
approved CAR must declare the Action with `execution: 'staged'` and an empty
`rules` array. Each server-side registration names the ontology and Action,
the object and link types it can edit, and any other Actions it may call.
The existing main-writer OAuth and browser restrictions apply to invocation.

Construct the official WriteableClient with the supplied transaction ID,
base URL, ontology RID, token provider and `fetch`. The provided Fetch stays
inside the Action execution and resolves the SDK's transaction edit, object,
link, aggregation and published SQL Function requests against the private
view. Await the SDK's pending edits before returning. `VALIDATE_ONLY` validates
the Action parameters without calling the function.

The Worker reads current committed revisions and overlays its own staged
edits. It commits one encrypted main revision on success using the existing
Durable Object compare-and-set. Concurrent revisions of objects or links
written by the Action cause a conflict, including a change followed by a
revert. A new source publication also invalidates the transaction. Failures
discard all pending edits. Successful revision changes follow the existing
subscription path.

Coverage is for registered main Actions in a Worker built with the function
registration. Scenario and Branch transactions, registered Action batches,
saved transaction Object Sets, snapshot pagination and live Foundry
comparison remain open. The default Worker entry point has no staged
function registrations.

## Experimental OSDK bulk links

The official TypeScript OSDK's experimental `getBulkLinks()` uses these
read-only Conjure routes on the OAuth Worker and loopback.

| Method | Path | Result |
| --- | --- | --- |
| POST | `/ontology-metadata/api/ontology/ontology/ontologies/load/all` | Visible ontology identities and their current version reference |
| POST | `/ontology-metadata/api/ontology/ontology/bulkLoadEntities` | Requested object-type and property metadata, including the primary-key RID |
| POST | `/ontology-metadata/api/ontology/linkTypesForObjectTypes` | Link metadata with source and target directions |
| PUT | `/object-set-service/api/bulk-links` | Source locators, links with typed target locators, and a continuation token |

The adapter serves the current readable schema and uses the same type and
link RIDs as the other ontology routes. Link requests contain up to 5,000
source locators and page by source, including sources without links. The
Worker checks the read scope and current publication and CID policy on each
request and binds continuation to the caller and applicable revision. CORS
allows PUT for the bulk-link route under the existing origin allowlist.

The metadata adapter covers the object-type and link metadata requests used
by the pinned client. Stored schema versions, non-link metadata entities,
workstate and fork reads, and usage-cost reporting remain outside this
coverage. Foundry's internal route behavior still needs live comparison.
[Official OSDK bulk-link iterator](https://github.com/palantir/osdk-ts/blob/main/packages/client/src/__unstable/createBulkLinksAsyncIterFactory.ts)

## Attachments from published CARs

An object type can declare `attachment` or `array<attachment>` attributes.
Facts use `{"rid":"ri.attachments.main.attachment.<id>"}` references, with an
array of references for a multi-value property. Include an `attachments`
array in the snapshot build input. Each record supplies `rid`, `filename`,
`mediaType`, and either `bytes` as a `Uint8Array` or `contentBase64` as a
standard padded base64 string in JSON. The snapshot root links the records
and bytes in a verified DAG-CBOR block included in the existing size limit.
Publish only public bytes and filenames because the CAR blocks can also be
addressed through the public bytes API.

With `api:ontologies-read`, the TypeScript SDK reads metadata and bytes by
attachment RID for attachments referenced by a readable main object. The
object-property endpoints also read the selected named branch or an authorized
Scenario. For a multi-value property, specify the attachment RID when
requesting contents. The Worker rejects requests blocked by the snapshot
allowlist or the CID read-deny policy.

[Foundry Get Attachment](https://www.palantir.com/docs/foundry/api/v2/ontologies-v2-resources/attachments/get-attachment) ·
[Foundry List Property Attachments](https://www.palantir.com/docs/foundry/api/v2/ontologies-v2-resources/attachment-properties/list-property-attachments)

## Private attachment uploads

The authenticated Worker accepts
`POST /api/v2/ontologies/attachments/upload?filename=...` with
`api:ontologies-write`. The official SDK uploads a `File` or
`createAttachmentUpload(blob, filename)` before applying the Action.
Main and Scenario Actions validate single and multiple attachment parameters.
An owned Scenario can carry its attachment references into main through
an authorized Apply Scenario Action.

Configure `FOUNDRY_ATTACHMENT_KEY` as a Worker secret containing a
base64url-encoded 32-byte key. The Worker uses the existing B2 credential
to store encrypted chunks and a manifest under
`<B2_PREFIX>foundry-private-attachments/`. The manifest becomes visible
after the chunks are written. Uploads have the same 200,000,000-byte
application limit as loopback and are subject to the gateway's write
budgets and the hosting plan's request size limit. Browser uploads through
the public Worker follow its existing Action write boundary.

The OAuth subject and client that uploaded a file can access it for one
hour. After that, access requires a reference in a readable main, branch,
or owned Scenario view. A file submitted by an unauthorized caller cannot
be associated with an object. Attachment downloads authenticate and
decrypt each chunk while streaming.

The gateway's B2 credential supports reads and writes. Physical removal
of expired ciphertext and abandoned upload chunks, Foundry's lifetime
reuse limits, and live tenant comparison remain open.
[Foundry Upload Attachment](https://www.palantir.com/docs/foundry/api/v2/ontologies-v2-resources/attachments/upload-attachment) ·
[Cloudflare Worker limits](https://developers.cloudflare.com/workers/platform/limits/)

## Media references from published CARs

Declare a `mediaReference` property on the object type and set its value to
`{ mimeType, reference: { type: "mediaSetViewItem", mediaSetViewItem: { mediaSetRid, mediaSetViewRid, mediaItemRid } } }`.
Supply the media in the snapshot build input's `mediaItems` array. Each item
contains `mediaSetRid`, `mediaItemRid`, a nonempty `mediaSetViewRids` array,
`mediaType`, and either `bytes` (Uint8Array) or `contentBase64` (padded
standard base64). Optional fields are `path` and a Foundry media `metadata`
object such as `{ type: "imagery", format: "PNG", dimensions: { width, height } }`.
The response derives sizes from the stored bytes. Publish only public data,
including paths and metadata. The CAR blocks can be addressed directly through
the bytes API. The builder and verifier check every reference's item, view and
MIME type against the media block.

With `api:ontologies-read`, the official TypeScript SDK can use
`fetchContents()` and `fetchMetadata()` on the object property. The property
endpoints require `preview=true`, support named branches and accept an owner's
`scenarioRid`. SDK 2.96.0 forwards the branch but omits the Scenario RID on
these property requests. The SDK's `fetchFullMetadata()` calls the Media Sets
metadata endpoint with `api:mediasets-read`. That scope also permits reading
the bytes directly by set and item RID within the active published CAR. Media
reads apply the snapshot allowlist and CID read-deny policy. Content supports
single byte ranges with an explicit start.

[Foundry Read Media Content](https://www.palantir.com/docs/foundry/api/ontologies-v2-resources/media-reference-properties/read-media-content) ·
[Foundry Get Media Item Metadata](https://www.palantir.com/docs/foundry/api/v2/media-sets-v2-resources/media-sets/get-media-item-metadata)

## Time series from published CARs

Declare a `numericTimeseries`, `stringTimeseries`, `sensorTimeseries`, or
`geotimeSeriesReference` property in the snapshot registry. The snapshot
input's `timeSeries` array contains records with an `id`, `kind` (`numeric`,
`string`, `sensor`, or `geo`), and `points`. Each point has an ISO timestamp
in `time` and a `value`. Use a finite number for numeric series, text for
string series, either for sensors, and a GeoJSON Point for geo series.
Set numeric, string, and sensor properties to the series ID. For geo, use
`{ geotimeSeriesId, geotimeSeriesIntegrationRid }` and supply the corresponding
`id` and `integrationRid` on the geo series. Publish only public series data.
The snapshot commits the points in ascending time order, rejects duplicate
instants in one series, and validates references in facts and branch edits.
Both the snapshot size and the existing `maxQuads` ceiling bound series input.

The OAuth Worker serves `firstPoint`, `lastPoint`, and JSON `streamPoints`,
plus the Value Bank operations `latestValue` and JSON `streamValues`, with
`api:ontologies-read`. Each read resolves the object and series within
the active approved CAR and applies CID denial. Streams use the
`{"data":[...]}` format consumed by the official SDK. Absolute and relative
ranges include the start and exclude the end. Relative months and years use
the UTC calendar and clamp the day at the end of shorter months. Empty
series return an empty stream or 204 for first, last, and latest. The exact
Foundry first/last empty response has not been compared with a live tenant.

HTTP calls can select a named branch. The pinned TypeScript SDK 2.96.0
forwards that branch for the Value Bank methods and omits it on
`getFirstPoint()`, `getLastPoint()`, and `asyncIterPoints()`.

### Aggregate numeric points

The Platform SDK's JSON `streamPoints` request supports an `aggregate`
field with a `method` and `strategy`. Use `cumulative`, `rolling` with a
`pointsCount` or fixed `duration` window, or `periodic` with a fixed
`windowSize` and a `START` or `END` label. Durations accept the contract's
fixed units from nanoseconds to weeks. A periodic window defaults to UTC
epoch alignment and omits empty windows. The START interval includes the
start and excludes the end. END and duration-based rolling include the
end and exclude the start.

For numeric samples, the supported methods are `SUM`, `MEAN`,
`STANDARD_DEVIATION`, `MAX`, `MIN`, `PERCENT_CHANGE`, `DIFFERENCE`,
`PRODUCT`, `COUNT`, `FIRST`, and `LAST`. For example, a rolling mean over
the current point and four predecessors uses this request:

```json
{
  "aggregate": {
    "method": "MEAN",
    "strategy": { "type": "rolling", "windowSize": { "type": "pointsCount", "count": 5 } }
  }
}
```

The output range filters aggregate timestamps and retains input history for
each window. Standard deviation uses the population convention. Percent
change is the fractional difference relative to the first value in a
window. An undefined or non-finite selected result, such as percent change
from zero, returns HTTP 400. These conventions and exact error mappings
still need comparison with a live Foundry tenant. Arrow output and live
sources require separate implementation and verification.

[Foundry Stream Points](https://www.palantir.com/docs/foundry/api/ontologies-v2-resources/time-series-properties/stream-points) ·
[Foundry Stream Values](https://www.palantir.com/docs/foundry/api/v2/ontologies-v2-resources/time-series-value-bank-properties/stream-values) ·
[FoundryTS rolling aggregation](https://www.palantir.com/docs/foundry/foundryts/functions-rolling-aggregate) ·
[FoundryTS periodic aggregation](https://www.palantir.com/docs/foundry/foundryts/functions-periodic-aggregate)

## Stored SQL query results

For the published Ontology CAR on the Worker and the selected Ontology on
loopback, submit a query with
`POST /api/v2/sqlQueries/execute`. The returned query ID identifies a
completed result in synchronous mode. The execute request selects `serializationFormat` as
`ARROW` (the default) or `CSV`.
`GET /api/v2/sqlQueries/{queryId}/getResults` uses that format. CSV supports
scalar columns and reports `ColumnTypesNotSupported` for nested ones.
Yataverse's JSON response is available with `?format=json`.
Canceling a completed query returns 204 with the stored result still available.

Worker execute and cancel require `api:sql-queries-execute`.
Status and results require `api:sql-queries-read`. On continuation the
Worker checks the original Ontology, OAuth subject and client, and current
access to the exact source CAR. The loopback server uses its normal bearer.

Set the Worker secret `FOUNDRY_SQL_RESULT_KEY` to a dedicated random 32-byte
base64url key to retain results across instances and restarts. The Worker
stores authenticated encrypted records under
`<B2_PREFIX>foundry-sql-results/` and issues query IDs beginning with
`ysq1-`. Records expire for readers after an hour. The deployment's B2
lifecycle policy controls physical deletion under that prefix. Changing the
key makes records written with the previous key unavailable. The result
record is limited to 16 MiB before encryption.

Without the secret, synchronous submissions use the instance cache.
Persistent IDs always require the configured private store.

For asynchronous submissions, set `FOUNDRY_SQL_ASYNC_ENABLED=true`, configure
the result key, and use a node running the updated execution coordinator
with `FOUNDRY_EXECUTION_COORDINATOR_URL` and
`FOUNDRY_EXECUTION_COORDINATOR_KEY`. The node's HTTPS ingress must route
`/v1/saved-sql-executions/*` to the coordinator. The Worker checks the input, returns
a `running` status with an ID beginning with `ysa1-`, and runs the query
in the background. Another Worker using the same coordinator and encrypted
store can check the status, cancel or wait for results. Result requests poll
for up to a minute. The coordinator gives a query 25 seconds to finish and
retains its terminal state for an hour. Its SQL records store ownership
as a keyed digest, the input scope and the outcome.

Cancellation and completion compete for the same terminal state. A
cancellation that wins returns `QueryCanceled` from the result endpoint,
even if a result write was already in flight. Cancellation is checked
before and after synchronous SQL evaluation. The evaluator can consume CPU
within its existing budget if cancellation arrives during that interval.
Long-running engines are outside this contract.

[Foundry execute](https://www.palantir.com/docs/foundry/api/sql-queries-v2-resources/sql-queries/execute-sql-query) ·
[Get results](https://www.palantir.com/docs/foundry/api/sql-queries-v2-resources/sql-queries/get-results-sql-query) ·
[Get status](https://www.palantir.com/docs/foundry/api/sql-queries-v2-resources/sql-queries/get-status-sql-query) ·
[Cancel](https://www.palantir.com/docs/foundry/api/sql-queries-v2-resources/sql-queries/cancel-sql-query)

### Dataset SQL

On the Worker, saved SQL also resolves Dataset references in
`POST /api/v2/sqlQueries/execute`. Build a CAR with a `datasetTables` block
and register each readable Dataset in the `FOUNDRY_SQL_DATASETS` binding.
The Dataset tables have ordered declared columns and rows. For example, a
snapshot build input can contain:

```json
{
  "datasetTables": {
    "orders": {
      "columns": [
        { "name": "sku", "type": "string" },
        { "name": "quantity", "type": "integer" }
      ],
      "rows": [{ "sku": "A-1", "quantity": 7 }]
    }
  }
}
```

The catalog binding is a JSON array. The following object shows one entry.
Each pin identifies an approved CAR and an exact table in its verified
`datasetTables` block. Replace the illustrative CIDs with verified basis CIDs.

```json
{
  "rid": "ri.foundry.main.dataset.orders",
  "path": "/Pilot/Orders",
  "defaultBranch": "master",
  "branches": {
    "master": { "basisCid": "<master CID>", "table": "orders" },
    "lab": { "basisCid": "<lab CID>", "table": "orders" }
  },
  "transactions": {
    "ri.foundry.main.transaction.initial": {
      "branch": "master", "basisCid": "<historical CID>", "table": "orders"
    }
  },
  "readers": [{ "subject": "analyst", "clientId": "example-app" }]
}
```

A query can select a Dataset by its exact path or RID, a branch with
`branch_<name>` or a quoted branch prefix, and a registered transaction with
`VERSION AS OF`. Without an explicit branch, each input uses the first
existing branch named in `fallbackBranchIds`, or its catalog default when
no fallbacks were supplied. Dataset input tables can be combined with
SELECT, joins, CTEs and subqueries. Legacy Ontology tables are outside the
Dataset query's table catalog.

The optional `readers` list limits the Dataset to exact OAuth subjects and
clients. The request also needs whole-snapshot read access to every pinned
CAR. Published unencrypted CARs remain publicly readable directly. The
Worker compares every selected pin and its current permissions again for
status, results and cancellation. A changed branch pin invalidates results
that used that pin. Registered immutable transactions remain available
while their own pins and permissions stay valid.

Synchronous and asynchronous saved SQL can both serve these inputs.
Yataverse currently executes them using its bounded SQL evaluator. Foundry
Dataset management, Furnace execution and comparison against a live
Foundry tenant remain separate.

[Foundry Execute SQL Query](https://www.palantir.com/docs/foundry/api/sql-queries-v2-resources/sql-queries/execute-sql-query) ·
[Foundry SQL dialect](https://www.palantir.com/docs/foundry/sql-warehousing/sql-dialect) ·
[SQL Studio](https://www.palantir.com/docs/foundry/sql-warehousing/sql-studio)

### Dataset REST reads

The Worker exposes these Foundry v2 reads for entries in the same
`FOUNDRY_SQL_DATASETS` catalog. Every call requires `api:datasets-read`.

| GET path under `/api/v2/datasets/{datasetRid}` | Result |
| --- | --- |
| Dataset root | RID, final path segment as the dataset name, and parent folder RID. |
| `/branches` | Readable branch heads, with `pageSize` and `pageToken`. |
| `/branches/{branchName}` | Branch name and head transaction. Percent-encode the entire branch name. |
| `/getSchema` | Ordered Foundry fields and a version ID. Accepts `branchName`, `endTransactionRid` and `versionId`. |
| `/readTable` | Arrow or CSV with optional branch, column projection, row limit and a pinned transaction. |
| `/transactions/{transactionRid}` | A committed transaction with registered metadata. |
| `/transactions?preview=true` | Paginated transaction history ordered by newest creation time. |
| `/branches/{branchName}/transactions?preview=true` | Paginated history for the named branch. The default page size is 20 and the maximum is 50. |
| `/files` | Paginated file metadata with optional `pathPrefix`. |
| `/files/{filePath}` | File metadata, including its last modifying transaction. |
| `/files/{filePath}/content` | The selected file's bytes as `application/octet-stream`. |

For a batch, send `POST /api/v2/datasets/getSchemaBatch` with an array of up
to 1,000 entries. Each entry has a `datasetRid` and can specify
`branchName`, `endTransactionRid` and `versionId` as in the single schema
read. The `data` map omits missing or inaccessible selections. The last
selection wins if a Dataset RID appears more than once. Batch reads apply
the same 16 MiB aggregate CAR read limit as registered Dataset SQL.

Every Dataset read requires access to its registered CAR and the complete
registered Dataset input. The catalog's optional `readers` also restricts the
OAuth subject and client. Read-only views with object-level or property-level
restrictions do not expose Dataset metadata, rows or files. Branch page tokens
are scoped to the caller, dataset and visible heads.

Set `parentFolderRid` on a Dataset entry to preserve a known Foundry folder RID.
Without it the Worker derives a local folder RID from the parent path. Set
`transactionRid` on a branch pin to preserve a known head transaction; create
a new RID when importing a different transaction. Unspecified head identifiers
are derived from the dataset, branch and pinned table. Current heads can be
read by transaction RID in both REST and Dataset SQL. Register past heads
explicitly under `transactions` to retain access after a branch advances.

To expose a committed transaction in the history, supply a
`transactionMetadata` object on its branch or historical pin. The object
contains `transactionType` (`APPEND`, `UPDATE`, `SNAPSHOT` or `DELETE`),
`createdTime`, and an optional `closedTime` in ISO 8601 with a time zone.
Use the recorded transaction times. Duplicate pins for the same head must
agree on the metadata when both supply it. Legacy pins without metadata
remain addressable in SQL, schema and table reads. The history lists readable
committed entries with registered metadata. Branch history also requires
access to the current branch head. History page tokens are bound to the
reader, dataset, branch scope and visible transaction list.

The schema ID identifies the ordered schema of the selected snapshot. All
fields are nullable in the snapshot's table representation, apart from map
keys. A schema version must match the selected snapshot. By default the reads
use the catalog's default branch. For a historical snapshot, choose its
branch and supply `endTransactionRid`. `readTable` also accepts the same RID
in both transaction parameters. A range spanning distinct transactions
requires file history. The Worker accepts repeated column parameters from
the SDK or a comma-separated list. CSV supports scalar columns. Read-table
responses are bounded to 10,000 rows and 4 MiB. Dataset writes, file uploads
and deletions, open and aborted transaction lifecycle, tabular reads over a
multi-transaction range, and Foundry tenant readback require further work.

#### Dataset files

Store the changes for a committed transaction under
`datasetFileChanges[table]` in its CAR. Use the same `table` key in the
approved Dataset pin. A file addition or replacement has `path`,
`updatedTime` in ISO 8601, and either binary `bytes` or `contentBase64` on
build input. A deletion has `path` and `deleted: true`. An empty array
records that the transaction has no file changes. Paths are relative and
the entire path is percent-encoded as one path parameter.

Supply `parentTransactionRid` on the branch pin or historical pin that owns
the transaction. An explicit null denotes the lineage root. The registered
transaction type controls how changes apply. `SNAPSHOT` starts a fresh view,
`APPEND` adds, `UPDATE` adds or replaces, and `DELETE` removes. A fork can
reference an ancestor registered on another branch.

File APIs use the latest view of the selected branch by default. Set
`endTransactionRid` for a historical view, or set both transaction
parameters for an inclusive range. Equal RIDs select only that
transaction's file changes. A later snapshot resets the selected view
inside a range. Every contributing CAR and any explicitly selected
boundaries must be readable. Missing change history returns
`DatasetFileHistoryUnavailable`. The Worker uses its 8 MiB per-CAR and
16 MiB aggregate CAR read limits. An optional `pathPrefix` matches just the
exact path when a file with that name exists. Page tokens are bound to the
reader, the selected transaction range and the prefix.

[Foundry Get Dataset](https://www.palantir.com/docs/foundry/api/datasets-v2-resources/datasets/get-dataset) ·
[Get Branch](https://www.palantir.com/docs/foundry/api/v2/datasets-v2-resources/branches/get-branch) ·
[List Branches](https://www.palantir.com/docs/foundry/api/datasets-v2-resources/branches/list-branches) ·
[Get Dataset Schema](https://www.palantir.com/docs/foundry/api/datasets-v2-resources/datasets/get-dataset-schema) ·
[Get Schema Datasets Batch](https://www.palantir.com/docs/foundry/api/v2/datasets-v2-resources/datasets/get-schema-datasets-batch) ·
[Read Table Dataset](https://www.palantir.com/docs/foundry/api/v2/datasets-v2-resources/datasets/read-table-dataset) ·
[Get Transaction](https://www.palantir.com/docs/foundry/api/v2/datasets-v2-resources/transactions/get-transaction) ·
[List Transactions Of Dataset](https://www.palantir.com/docs/foundry/api/datasets-v2-resources/datasets/list-transactions-of-dataset) ·
[Get Branch Transaction History](https://www.palantir.com/docs/foundry/api/v2/datasets-v2-resources/branches/get-branch-transaction-history) ·
[List Files](https://www.palantir.com/docs/foundry/api/v2/datasets-v2-resources/files/list-files) ·
[Get File](https://www.palantir.com/docs/foundry/api/v2/datasets-v2-resources/files/get-file) ·
[Get File Content](https://www.palantir.com/docs/foundry/api/v2/datasets-v2-resources/files/get-file-content)

## Ontology SQL table providers

`POST /api/v2/sqlQueries/executeOntology?preview=true` accepts
`tableProviders` together with `ontologyIdentifier`. Each provider binds a
Foundry Object Set definition to a table name used in the SQL query. The
table exposes the object's declared property columns even when the selection
is empty. Duplicate names and collisions with existing tables are rejected.
Providers use the existing ontology reads, including the resident model's
visibility on loopback and publication and deny checks for Worker snapshots
and saved references. Worker OAuth requires both `api:ontologies-read` and
`api:sql-queries-execute`.

With `dryRun: true`, the endpoint binds names and validates projections in
CTEs, derived tables, scalar and correlated subqueries, and set operations.
Object Set providers use their declared schema. The Worker still verifies
access to the requested snapshot before validation. A successful dry run
returns an empty Arrow stream, without evaluating SQL expressions against
stored rows.

Ontology table RIDs can be used bare or as quoted identifiers. A missing or
inaccessible object type RID in a query returns HTTP 404
`OntologyObjectTypeNotFound` with `objectTypeRid`. The Worker returns HTTP 403
`ExecuteOntologySqlQueryPermissionDenied` if either of the two scopes is
missing. The SQL scan budget returns HTTP 400
`OntologyQueryNestedObjectSetTooLarge` with the observed
`nestedObjectSetSize` at the point of interruption and
`maxAllowedNestedObjectSetSize`.

The adapter does not model Object Storage V1 or enforce a Foundry per-cell
string size limit. Those errors and exact execution thresholds still need
comparison against a Foundry tenant.

Both the loopback endpoint and the Worker can select a named branch or its
declared Foundry RID using the request's `branch` field. For the Worker, the
published CAR must include a `branches` map in its build input. Each value can
declare an optional `rid`, ordered object edits and relation changes. The
snapshot commits the map to its own DAG-CBOR child block, and the gateway
applies its read-deny policy to that block, including cached reads. Omitting
`branches` or using an empty map preserves the branchless snapshot CID.
Both endpoints accept `scenarioRid` for Ontology SQL. The Worker resolves a
Scenario against its verified CAR and applies its committed overlay. Mixed
object sets without a shared interface and untyped empty static sets remain
unsupported.

An `interfaceBase` provider projects the interface's declared properties over
its implementing object types. Filters use interface property names, and
empty results keep the declared column names. On the Worker, declarations and
mappings come from the verified CAR registry. The selected branch supplies the
rows, with the same publish and read-deny checks as object-type providers.

Arrow responses retain resolved scalar types even when the result has no rows
or a column contains only nulls. Supported native types are UTF-8, boolean,
signed 8/16/32/64-bit integers, 32/64-bit floats, dates in days and UTC
timestamps in microseconds. Declared object and interface fields carry these
types through aliases, Object Set providers, and derived table or CTE
projections. Explicit casts and supported aggregate result types also carry
through. Columns whose SQL type cannot be resolved still use value inference.
SQL arithmetic and casts still use JavaScript numbers. Native Arrow encoding
does not extend the SQL engine's safe integer range.

For declared array fields with supported element types, the response uses
native Arrow List buffers, including nested Lists. Loopback models retain the
array subtype and CAR registries can declare types such as `array<string>`
and `array<array<int>>`. SQL array construction, casts, `SPLIT`,
`COLLECT_LIST` and `COLLECT_SET` preserve a resolved element type. Array
indexing, `ELEMENT_AT`, and `EXPLODE` can expose that element type in a
scalar result column. Bare array declarations without an element type still
use value inference.

Declared structures and statically typed `STRUCT` and `NAMED_STRUCT`
expressions use native Arrow Struct fields. Named fields and their order are
preserved. CAR registry declarations can use
`struct<name:string,samples:array<struct<count:int,valid:boolean>>>`.
The parent validity bitmap distinguishes a null structure from a present
structure with null fields. Structs and Lists can nest within one another and
retain their schemas when no rows match. Struct casts and exact Decimal
types remain outside this coverage.

Declared `map<K,V>` columns and supported Map expressions use native Arrow
Map with non-null keys and nullable values. JSON-backed data can represent a
Map as a string-keyed object or as an array of key/value pairs for typed keys.
Typed empty and null maps are distinct, and zero-row results retain the Map
schema. The SQL engine supports `MAP`, `MAP_FROM_ARRAYS`, `MAP_FROM_ENTRIES`,
`MAP_CONCAT`, `MAP_KEYS`, `MAP_VALUES`, `MAP_ENTRIES`, `MAP_CONTAINS_KEY`,
`ELEMENT_AT`, indexing and casts between supported Map types. Map keys must
be unique and scalar. Map-specific generators and lambda transforms are
outside this coverage.

[Apache Arrow Map schema](https://github.com/apache/arrow/blob/main/format/Schema.fbs) ·
[Spark SQL Map functions](https://spark.apache.org/docs/latest/api/sql/map-functions/)

[Apache Arrow List layout](https://arrow.apache.org/docs/format/Columnar.html#list-layout) ·
[Apache Arrow Struct layout](https://arrow.apache.org/docs/format/Columnar.html#struct-layout)

For loopback, pass interface declarations and their implementing types and
property mappings in `OsdkServerOptions.interfaces`. An optional `ontology`
scopes a declaration by ontology name, ID or RID. The official TypeScript OSDK
can discover these interfaces and load filtered or sorted pages. The resident
allowlist also limits which types implement an interface in that view.

The authenticated Worker reads Interface metadata and the implementing object
types' full metadata from the configured primary CAR snapshot. The same snapshot
provides rows for Object Sets that begin with `interfaceBase`, including nested
filters, casts, and resolved temporary references. The two Object Set load
endpoints return interface properties directly or return concrete properties
with implementation mappings. Page continuations are bound to the snapshot CID.
These calls require `api:ontologies-read` and apply the existing CAR publication
and deny checks. The loopback server and Worker also support
`POST /api/v2/ontologies/{ontology}/objectSets/aggregate` for Interface sets.
Metrics and groups use the Interface property mappings for each implementing
type. An empty set returns zero for count and no grouped rows. An exact request
with more groups than its limit returns `AggregationAccuracyNotSupported`.
Both servers expose outgoing Interface link metadata and evaluate the
`interfaceLinkSearchAround` requests used by the official SDK's `pivotTo()`.
An Interface declaration names each link and its target type, and each
implementing object type maps that name to its concrete outgoing relation
names. In a CAR registry these fields are `interfaces[].links` and
`objectTypes[].linkMapping`. A link can target an Interface or an Object Type.
The same traversal works inside an Ontology SQL `tableProviders` definition.
Interface link subscriptions, grouped `loadLinks` on Interface sets, and the
legacy `/interfaces/{interfaceType}` routes are outside this coverage.

[Foundry Interface Object Sets](https://www.palantir.com/docs/foundry/api/v2/ontologies-v2-resources/ontology-object-sets/load-object-set-objects-or-interfaces)

[Foundry Aggregate Object Set](https://www.palantir.com/docs/foundry/api/v2/ontologies-v2-resources/ontology-object-sets/aggregate-object-set)

[Foundry Interface link types](https://www.palantir.com/docs/foundry/interfaces/interface-link-types-overview)

[Foundry Execute Ontology SQL](https://www.palantir.com/docs/foundry/api/sql-queries-v2-resources/sql-queries/execute-ontology-sql-query)

## Scenario edit and conflict lists on the Worker

The OAuth Worker accepts the following GET routes below
`/api/v2/ontologies/{ontology}/scenarios/{scenarioRid}`.

| Path | Result |
| --- | --- |
| `/objectTypes/edited` | Object type API names with net edits |
| `/objectTypes/{objectType}/outgoingLinkTypes/edited` | Outgoing many-to-many link type API names with net edits |
| `/objects/{objectType}/edited` | Edited object locators without property payloads |
| `/objects/{objectType}/links/{linkType}/edited` | Edited link locators grouped by source in the requested direction |
| `/objects/{objectType}/conflicting` | Objects edited both in the scenario and on its current base |

The Worker checks `api:ontologies-read`, scenario ownership and expiry, and
access to the pinned CAR. Conflict reads also check access to the current CAR
and branch. The conflict page size bounds the number of scenario edits examined
and an empty page can have a continuation. The paginated routes scope cursors
to the caller, route, page size and scenario revision. Conflict cursors also
include the current base revision.

New scenarios on main record the per-object writeback revisions of their base.
If an object is changed and restored on main, its edit can still appear in the
conflict list. Existing scenarios without those revisions compare the rows
from the pinned and the current base. The workerd regression suite exercises
these routes with the official Ontology SDK and Platform SDK.

[Foundry scenario edited objects](https://www.palantir.com/docs/foundry/api/v2/ontologies-v2-resources/ontology-scenarios/list-scenario-edited-objects) ·
[Foundry scenario edited links](https://www.palantir.com/docs/foundry/api/v2/ontologies-v2-resources/ontology-scenarios/list-scenario-edited-links) ·
[Foundry scenario conflicting objects](https://www.palantir.com/docs/foundry/api/v2/ontologies-v2-resources/ontology-scenarios/list-scenario-conflicting-objects)

## Loopback Ontology Scenarios

The official OSDK can create a scenario from main or a configured branch
name or RID. The same scenario RID scopes Object Sets, object and link reads,
Actions, functions, and Ontology SQL. Object edit and conflict endpoints return
locators. A rebase incorporates the current base and reapplies the scenario's
object edits without altering main. Edited properties take precedence within
the scenario when the same property also changed in the base.

The default lifetime is 31 days and a caller can supply an earlier expiry.
With a data directory, the server saves the base, edited rows, branch and
expiry together before acknowledging changes or notifying subscribers. A
restart restores unexpired scenarios for the same ontology, object schema and
server profile. Access requires the current loopback bearer token, including
after token rotation. Without a data directory, scenarios live in process
memory.

Object subscription messages can carry the branch and Scenario RID. The Worker
accepts those selectors in link subscriptions as well. The pinned TypeScript
OSDK's experimental link subscription leaves both selectors out of its request.
Scenario merge, automatic rebase and public Worker Scenario calls remain
separate compatibility work.

[Palantir Ontology Scenario basics](https://www.palantir.com/docs/foundry/api/v2/ontologies-v2-resources/ontology-scenarios)

## Streaming Function execution

`POST /api/v2/functions/queries/{queryApiName}/streamingExecute?preview=true`
returns `text/event-stream`. Include an ontology API name or RID in the JSON
body. The Worker requires `api:functions-execute`. Ontology Query Type metadata
still uses `api:ontologies-read`, which the TypeScript OSDK needs when it
resolves a Function signature before execution.

Registered SQL Functions and the existing Worker Functions each return a
single SSE data event containing the complete result, including an empty
array. A Function execution error emits a terminal error event. SQL Functions
read branch overlays and use private staged data when invoked with the active
transaction's SDK credentials. Query versions default to the latest stable
semantic version. Publish-time resolution across multiple registered versions
uses their `publishedAt` timestamps.

The server entry point can register trusted TypeScript Functions through
`streamingFunctions` on `startOsdkServer` or `createWorker`. Register their
Function RID, version, parameter metadata, result element type, and optional
Ontology and branch. The Function returns an `AsyncIterable`. Each yielded
value becomes an SSE data batch immediately, and the execution signal is
aborted when the consumer disconnects. Scoped registrations also expose
Query Type metadata for the OSDK. Omit the registration's Ontology to expose
a global Function for REST calls that omit the Ontology in the request.

Functions v2 also serves `GET /api/v2/functions/queries/{queryApiName}`,
`GET /api/v2/functions/queries/getByRid`, and
`POST /api/v2/functions/queries/getByRidBatch` with `preview=true` and
`api:functions-read`. A batch accepts up to 100 identifiers and omits
missing definitions. These endpoints return Function metadata from trusted
registrations and the Ontology Function catalog.

Register a normal Function through `functions` on the same server entry
points. Its parameters and result use Foundry JSON encodings such as strings
for Long values. When this registration has no Ontology, the preview
`POST /api/v2/functions/queries/{queryApiName}/execute` endpoint uses
`api:functions-execute` and returns a JSON result. The same definition can
return one result event through `streamingExecute`. A registration scoped
to an Ontology uses the Ontology execute endpoint for a JSON result.

[Palantir Streaming Execute Query](https://www.palantir.com/docs/foundry/api/functions-v2-resources/queries/streaming-execute-query)

## Awai VM forecasts and public-site registry

These Functions use the existing OAuth read scope and generated Yataverse OSDK.
They only return derived or already public data. They perform no storage,
publishing, settlement, device enrollment, or job dispatch.

| Function | Parameter | Result |
| --- | --- | --- |
| `forecastAwaiVm` | `scenarioJson` containing `awai.vm.forecast.v1` | Versioned JPY gross, fee, energy, net and resource contribution for 1, 24 and 720 hours. |
| `listAwaiPublicResources` | `pathPrefix`, for example `/` or `/network/os/vm/` | Entries from the deployed awai.network manifest. Each entry describes a canonical route, purpose, allowed methods or artifact metadata. |
| `getAwaiVmUiPolicy` | none | The versioned resource limits, headroom thresholds and earnings labels for the Awai VM screen, from `ontology/awai-vm-ui.json`. |

Generate the client with `generateYataverseSdk`, then use
`client(forecastAwaiVm).executeFunction({ scenarioJson })` or
`client(listAwaiPublicResources).executeFunction({ pathPrefix })`. Parse the
returned strings as JSON. The forecast scenario in
[`examples/awai-vm-forecast.json`](../examples/awai-vm-forecast.json) uses
illustrative rates. The unit basis is JPY/vCPU-hour, JPY/GiB-hour for memory
and disk, JPY/GPU-hour for GPU and JPY/GB for outbound bytes; for the latter,
capacity means GB transferred per billable active hour. The example gives
unknown GPU and outbound delivery capacity a zero billable quantity.

## 7735HS Android integration QA catalog

The production OAuth reader can resolve `android-module-control` by API name
or `ri.ontology.yataverse.ontology.android-module-control` by RID. Its
`fullMetadata` response generates a read-only OSDK for the product, Android
app, terminology, QA item and evidence types registered in PR #115. The
catalog supports individual objects, pagination and the declared links. The
generated client's object-set reads support base, exact equality, static
object references and link traversal. The existing primary snapshot
discovery contract is unchanged. The Android catalog requires the existing
`api:ontologies-read` scope and exposes no Action.

The Worker packages the reviewed catalog rows from
`examples/android-module-control`. QA acceptance criteria and observed
evidence remain separate. Production readback can compare every recorded
field and link with the source using the same generated-SDK verifier as the
Worker integration test.

The same catalog exposes the Awai Launcher #623 comparison under
`AndroidDemoComparison` with the key `awai-launcher-623-same-image`. Follow its
artifact, environments and cases. Observations are scoped to the candidate,
an inspected archive or a historical upstream Cuttlefish control. The
same-image KVM/TCG comparison was cancelled. The stopped Mac x86 control
boot and the pending Apple Silicon ARM64 build are distinct records. The ARM64
work is tracked under `awai-launcher-mac-arm64`. Environment links identify emulator package inventories
and SBOM coverage. Performance rows distinguish historical measurements and
trace metadata from the unmeasured pilot metrics; pending values are absent.

### 7735HS release measurements

The authenticated reader accepts the `awai-7735hs-distribution` selector and its
ontology RID. The catalog exposes the release stages, dependency links,
configurations, recorded attempts, and measurements. Read the build target
`7735hs-generic-awai-ab` and its `releaseStages`, or read an attempt and follow
its `measurements` and `evidence` links. It uses the existing ontology read
scope. The Worker serves the reviewed, source-controlled catalog. The
[local shipment catalog](../examples/android-os/README.md#7735hs-出荷工程の計測)
can also load additional local captures for a release.

## Shared Functions execution state

Functions v2 asynchronous execution can share state between Workers through a
Yataverse node. On the node, supply a 32-byte base64url
FOUNDRY_EXECUTION_COORDINATOR_KEY secret and start the coordinator:

    node scripts/osdk/serve-function-executions.mts --data-dir /path/to/private-data --port 8790

Place the loopback listener behind the node's trusted HTTPS ingress. Supply its
HTTPS origin as FOUNDRY_EXECUTION_COORDINATOR_URL and the same coordinator
secret as FOUNDRY_EXECUTION_COORDINATOR_KEY on each participating Worker or
loopback server. Keep this server-to-server secret separate from OAuth tokens.
The coordinator stores results in a private SQLite directory on the node. A
Worker sends the authenticated execution identity and metadata over that
channel. Requests carrying an end user's token still enter through the
Functions API.

The coordinator commits one terminal outcome per execution. An authorized
cancellation may arrive at any participating Worker, and the original
invocation checks for it before committing a result. Terminal results survive
a coordinator restart on the same disk and expire after five minutes. A
Function is bounded to 25 seconds. If its executing Worker stops before
committing a result, the coordinator reports a timeout at the deadline.

With both settings absent, newly submitted executions use the local registry.
Configure both values together to enable the shared registry. A configured but
unreachable coordinator returns a service error. Select the shared registry
before serving new submissions through multiple instances.

## AIP Chatbot Studio sessions

The preview session API uses `@osdk/foundry.aipagents` and the
`/api/v2/aipAgents/agents/{agentRid}/sessions` prefix. The current
implementation accepts the following requests with `preview=true`:

| Method | Suffix | Operation |
| --- | --- | --- |
| GET | | List the caller's sessions |
| POST | | Create a session for a configured agent version |
| GET | `/{sessionRid}` | Read session metadata |
| DELETE | `/{sessionRid}` | Delete the caller's session |
| GET | `/{sessionRid}/content` | Read completed exchanges in order |
| PUT | `/{sessionRid}/updateTitle` | Set a custom title |
| POST | `/{sessionRid}/blockingContinue` | Generate a complete Markdown reply |
| POST | `/{sessionRid}/streamingContinue` | Stream Markdown as UTF-8 bytes |
| POST | `/{sessionRid}/cancel` | Remove or replace an in-flight exchange |
| PUT | `/{sessionRid}/ragContext` | Retrieve relevant context through configured query Functions |
| GET | `/{sessionRid}/sessionTraces/{sessionTraceId}` | Poll a trace and its retrieved context |

The catalogue operations use `GET /api/v2/aipAgents/agents/{agentRid}`,
`GET /api/v2/aipAgents/agents/{agentRid}/agentVersions`, and
`GET /api/v2/aipAgents/agents/{agentRid}/agentVersions/{agentVersionString}`.
The list at `GET /api/v2/aipAgents/agents/allSessions` requires the write
scope and returns only the caller's sessions for agents the caller can read.

Register confidential clients with `api:aip-agents-read` and
`api:aip-agents-write` as needed. Restricted confidential clients use
`api:use-aip-agents-read` and `api:use-aip-agents-write`. In the restricted
operation list, use the exact configured agent RID in the path. Session
routes accept the literal `{sessionRid}`, version detail supports
`{agentVersionString}`, and the trace route also accepts `{sessionTraceId}`.
Allow `/api/v2/aipAgents/agents/allSessions` as its own operation.

Configure `FOUNDRY_AIP_STUDIO_AGENTS` as a JSON array of entries with
`rid`, `latestVersion`, `versions`, `readers`, and `writers`. Each version
has a `major.minor` version string, a `model` from `FOUNDRY_LMS_ROUTES`,
and optional `instructions` and `metadata`. Agent-level metadata supplies
defaults for versions. Metadata contains `displayName`, `suggestedPrompts`,
and optionally `description` and `inputPlaceholder`. Principal entries identify `issuer`, `subject`, and
`clientId`. A model call also requires that principal's existing model
grant and the existing upstream model configuration.

Enable the node execution coordinator described above and upgrade it with
the Worker. Set `FOUNDRY_AIP_STUDIO_SESSION_KEY` to a dedicated 32-byte
base64url secret shared by the Workers that serve those sessions. The
Worker encrypts each caller's session records before it sends them to the
node's SQLite store. Session access is partitioned by agent, issuer, user,
and OAuth client. Session records expire after 24 hours of inactivity.
The coordinator uses a revision check to prevent concurrent updates from
overwriting one another.

A version can declare `READ_ONLY` and `READ_WRITE` parameters of type
`string` or `objectSet`. String variables can have defaults. Declare the
allowed object types in `expectedObjectTypes` for an object-set variable.
A source may set `outputParameter` to a writable variable of the matching
type. Context Functions produce string outputs, and Ontology sources
produce object-set outputs.

List parameters in the version's `updateVariables` array to let the model
call the application variable update tool. This tool accepts a new string
or a list of RIDs of the allowed types from the current Ontology context.
The model receives the tool result and continues the conversation. Successful
updates are returned in `parameterUpdates` when the exchange completes.
For a streaming request, read the completed exchange through `Contents.get`.
The session trace records tool calls and outcomes. A read of the context
endpoint, canceled exchange, or failed model response publishes no updates.

Object-set output is a temporary Object Set RID bound to the issuer,
subject, OAuth client, and Ontology. The restriction policy can explicitly
permit `GET /api/v2/ontologies/{ontology}/objectSets/{objectSetRid}`. The
definition and subsequent Object Sets loading apply current Ontology access.

For Ontology context, add `objectSources` entries with `objectType` and
optional `objectSet`, `properties`, `limit`, and `parameter`. A source
starts with the whole type or its configured Object Set. If it names an
object-set variable, the source intersects that input with the configured
set. The caller supplies the active Ontology RID or API name in the
variable. The result uses the caller's authorized default-branch snapshot.
Restricted clients also need the Ontology read scope and permission for the
corresponding `POST /api/v2/ontologies/{ontology}/objectSets/loadObjects`
operation. The session records object and property RIDs. History and trace
requests check current access before returning those RIDs.

For Function-backed context, add `contextFunctions` entries with `apiName`,
`functionRid`, and `functionVersion`. Register the exact function in the
Worker entry point through `createWorker({ functions })`. The function
receives `userInput` (text), `parameterInputs` (typed variables), and
`caller` (verified issuer, subject, and OAuth client). Use the caller to
enforce access to source records when retrieving context. The function
returns the retrieved prompt as a string, with the empty string for no
match. Restricted clients must also have each context Function RID in
their `functionRids` grant.

The model adapter automatically runs configured retrieval. It accepts
`functionRetrievedContext` overrides for permitted Function versions and
`objectContext` overrides for objects and properties still allowed by the
configured source and current grants. It sends selected property values
to the model and stores their RIDs with the exchange. Client-supplied
object-set selectors are evaluated by the Ontology and the model receives
the authorized projection.

For semantic retrieval, add `semanticSearch: { property, similarityThreshold? }`
to the source. It ranks the authorized, filtered Object Set using that vector
property and returns up to the source's `limit` results. Only the user
message is sent for embedding. Context overrides and history recheck the
allowed objects without generating another embedding.

### Embedding service

The public endpoint is `POST /api/v2/llm/proxy/openai/v1/embeddings`.
It forwards OpenAI-compatible embedding requests through the
`FOUNDRY_LMS_EMBEDDING_UPSTREAM` service binding, which must handle
`/v1/embeddings`. Set the per-model upstream name and principal grants in
`FOUNDRY_LMS_EMBEDDING_ROUTES`. If the binding requires server-side
authentication, use `FOUNDRY_LMS_EMBEDDING_UPSTREAM_BEARER`. Clients of
the public proxy need `api:use-language-models-execute`. A restricted
client must also be allowed to invoke the specific proxy path.

The CAR Object Set routes also accept OSDK `nearestNeighbors()` with a
text query. For each vector property, configure a
`FOUNDRY_VECTOR_EMBEDDING_MODELS` entry with `objectType`, `property`,
and the public `model` RID. It must identify the same embedding model
used to generate the stored vectors. If the property declares a model
RID, the explicit configuration must agree. Internal search also checks
the caller's model grant. It validates the returned vector dimension
before running the same metric and relevance ordering as numeric queries.

### PDF document context

Set the agent version's `documentContext.documents` to a list of
`{ mediaSetRid, mediaItemRid }` references to native PDFs. Use
`mode: fullText` to supply all embedded page text, or
`mode: relevantChunks` with `embeddingModel` to rank page chunks by
similarity to the user's message. Chunk settings are `chunkSize`,
`overlap`, and `limit`. They default to 4,096 characters, 512 characters
of overlap, and five passages. The Worker keeps page boundaries for
citations. It accepts up to eight PDFs, 8 MiB and 128 pages per PDF,
and 64 candidate chunks.

The Worker opens each document through the existing Media Set content
operation using the caller's identity. A standalone client needs
`api:mediasets-read`. A restricted confidential client needs
`api:use-mediasets-read` and the exact GET content operation for each
document. Every source must pass authorization before the Worker sends
any document passage to the embedding model. Each exchange reads the
source again.

Continuations send selected passages to the model with
`mediaSetKey`, `mediaItemKey`, and page citations. The published RAG
response and context override types carry Ontology and Function contexts.
Document passages go to generation directly, while any citations the model
generates are preserved in its Markdown response.

### Function tools

Configure `functionTools` on an agent version. Each entry identifies a
hosted Function registered through `createWorker({ functions })` by
`apiName` and `functionRid`. Set `functionVersion` to pin the release, or
omit it to select the latest semantic version. Set `ontology` to the
configured Ontology RID or API name for an ontology-scoped query. For
example:

```json
{
  "apiName": "quoteOrder",
  "functionRid": "ri.function-registry.main.function.quote-order",
  "functionVersion": "1.0.0",
  "parametersFromVariables": { "orderId": "selectedOrder" }
}
```

Native model tool calls use the published Function's input declaration.
The Worker accepts scalar and bounded array or set arguments and validates
them before execution. `parametersFromVariables` binds an existing string
application variable without letting the model replace that argument.
Function tool results can share a trace group with application variable
updates. The SDK trace returns string inputs and outputs using the
documented `FUNCTION` tool metadata. The model receives the result for
the next generation round. Tool arguments and results are each capped at
8 KiB. Failures supply a correction without the underlying exception.

A caller needs the existing Function execution permission. Global
Functions use `POST /api/v2/functions/queries/{apiName}/execute` and the
Functions execute scope. Ontology-scoped Functions use
`POST /api/v2/ontologies/{ontology}/queries/{apiName}/execute` and the
Ontology read scope. Restricted clients need permission for the exact
operation in addition to the Studio continuation and scope. Applicable
Function RID grants must permit the resource. A caller lacking permission
will not receive the Function as a model tool. Trace readback rechecks
access to the executed Function version for each recorded call.

See [Palantir Studio tools](https://www.palantir.com/docs/foundry/chatbot-studio/tools)
and [application variables](https://www.palantir.com/docs/foundry/chatbot-studio/application-state).


### Object Query tools

Configure `objectQuery.sources` on an agent version. A source declares its
`objectType`, the list of exposed `properties`, and optional outbound
`links`. The model can filter and project those properties, apply Foundry
aggregations and groupings, or follow a configured link to another configured
object type. Each traversal hop may have its own filter. The Worker evaluates
the query against the caller's authorized Ontology view, including object,
property, and link access. It supports up to three link hops, eight metrics,
and three grouping expressions per tool call. A listing returns up to the
source's `limit` of 1–32 objects (default 10).

A restricted caller needs the Ontology read scope and the corresponding
`POST /api/v2/ontologies/{ontology}/objectSets/loadObjects` or
`POST /api/v2/ontologies/{ontology}/objectSets/aggregate` operation grant.
Listing and aggregation require their own operation permissions. The model
can only receive options for permitted operations.

Set a source's `outputParameter` to a `READ_WRITE` object-set variable
that accepts its object type. A successful listing, including the result
of a traversal to that source, records the returned set. If a response
contains multiple listings for the same variable, the last successful
listing in the order of model tool calls determines that variable's
value. The variable is published when generation completes. Reading the
temporary Object Set applies current visibility. Aggregations do not set
the object-set variable.

The Studio SDK trace records `OBJECT_QUERY`, the operation, and a
success result, a correction, or the temporary set RID for a mapped query.
It omits row payloads, filter values, and aggregate values. The Worker
rechecks the relevant operation permission when the SDK reads the trace.
See [Palantir Studio tools](https://www.palantir.com/docs/foundry/chatbot-studio/tools)
and [application variables](https://www.palantir.com/docs/foundry/chatbot-studio/application-state).
