# OSDK loopback server (Foundry Ontology API v2)

A resident Node server on 21mbp that the official `@osdk/client` 2.95.0 connects to directly with `createClient(baseUrl, ontologyRid, auth)`. It serves three `@osdk/maker` ontologies that other agents maintain, and accepts Actions as well as reads. It is separate from the Worker's read-only `/api/v2/ontologies` routes for the device-app fixture ([foundry-ontology-v2.md](foundry-ontology-v2.md)).

## Ontologies

The models are compiled from each source `ontology.mts` exactly as it is on disk. `pnpm osdk:compile` reads each source, records its SHA-256 and copies it into `.agent-output/osdk-src/<id>/`. It then runs `@osdk/maker` 0.94.0 on the copy and writes a compact model to `src/osdk/fixtures/<id>.model.json`. The source folders are never written. `pnpm osdk:compile:check` fails if a committed model is stale.

| Ontology API name | Source | Source SHA-256 | Types | Directed links | Actions | Maker IR equals the folder's `ontology.json` |
| --- | --- | --- | --- | --- | --- | --- |
| `pc-7735hs-shipment` | `kanji/pc-7735hs-shipment-ontology/ontology.mts` (includes the Kanji job ledger types used by `job-control.mts`) | `4280ee0068c9b0d9b7603eeba62e2ca4a7960b5f5d0575bdc0fb5d7b10c2a8c2` | 51 | 136 | 21 | yes |
| `bot-execution` | `shared/bot-execution-ontology/ontology.mts` (`gate.mts`) | `22fb3be4e6db62c9a3755fe029214fb48d4c9616fdf69260e18fea2a011609c3` | 22 | 46 | 15 | yes |
| `storage-worktree` | `kanji/storage-worktree-ontology/ontology.mts` | `dfbc587501af97431828620efd7dbfd93e0b8a54ce3c65af821706783763b864` | 20 | 42 | 18 | yes |

The sources keep changing under active use. During this work `storage-worktree` moved from `51788b2e…ef9a1288` (10 types, 5 actions) to `588d5242…`, and the models were recompiled. On 2026-12-02 (Kanji #512) `pc-7735hs-shipment` moved from `ca13890c…` (50 types, 20 actions) and `storage-worktree` from `588d5242…` (15 types, 10 actions) to the hashes above; their `@osdk/client` clients need the new actions. Re-run `pnpm osdk:compile` after a source changes, and restart the server so it serves the new model. Rows stored for a type that has since been removed are dropped when the snapshot loads.

The ontology RID is `ri.ontology.yataverse.ontology.<api name>`. `createClient` requires the RID form. URL paths accept either the RID or the API name.

## Run it

Use Node.js 22.18 or later (tested on 24.20 and 26.0). Install with `pnpm install`. On a host where installs are gated, set `YATAVERSE_OSDK_DEPS_FROM` to a directory whose `node_modules` already holds the pinned versions. `scripts/osdk/deps-fallback.mts` then resolves any bare import this worktree lacks from there. It only reads that directory.

```sh
pnpm osdk:check        # placement check for the data directory; writes nothing
pnpm osdk:start        # start on 127.0.0.1:8788 with an empty store (add --seed-synthetic --criteria-overlay test/osdk/criteria-overlay.json for conformance)
pnpm osdk:status       # pid, /healthz, authenticated probe, volume and file-system type
pnpm osdk:logs -- --lines 200 [--follow]
pnpm osdk:stop         # SIGTERM to the recorded pid if, and only if, it runs serve.mts for this port
pnpm osdk:plist        # print a launchd template; it is never loaded by these scripts
pnpm osdk:import -- --ontology <id> --file <rows.json|jsonl>   # add-only row import into a stopped store
pnpm osdk:import-history   # replace a store with rows matched from each source's history/ (server stopped; --replace if it holds rows)
pnpm osdk:backup [-- --out <dir>]           # consistent copy while the server runs, with a sha256 manifest
pnpm osdk:verify-backup -- --from <dir>     # check a backup against its manifest
pnpm osdk:restore -- --from <dir> [--replace]   # verified restore into a stopped data directory
pnpm osdk:conformance -- --resident    # official-client suite against the resident server
```

Options: `--port` (default 8788), `--data-dir` (default `~/Library/Application Support/yataverse/osdk`), or `YATAVERSE_OSDK_PORT` / `YATAVERSE_OSDK_DATA_DIR`.

Starting or loading the launchd service creates a resident process. On 21mbp, first run the bot-execution gate with `--op process-spawn` and proceed only on `allow`.

### Resident service (launchd)

The resident server on 21mbp is a LaunchAgent owned by Yataverse: label `com.yataverse.osdk-loopback.8788`, port 8788, loopback only, data in `~/Library/Application Support/yataverse/osdk` (internal APFS), empty store at start. See [`ops/launchd/README.md`](../ops/launchd/README.md) for install, load, unload, status, the port decision and the backup and restore procedure.

### Data and logs

| Path under the data directory | Content |
| --- | --- |
| `<ontology>/objects.json` | Snapshot of all objects with `seq`, the last commit it contains. Rewritten atomically by temp file and rename |
| `<ontology>/edits.jsonl` | Append-only Action edits since the snapshot, one line per commit with its `seq`. Compacted after 500 lines and on stop |
| `logs/server-<port>.log` | JSON lines: time, method, path, status, duration. No headers, query strings, bodies or tokens |
| `run/server-<port>.json` | pid, port and start time |

Replay skips journal lines whose `seq` the snapshot already holds, so a crash between the snapshot rename and the journal truncation does not apply edits twice. A torn final line from a crash mid-append ends the replay, and the store then rewrites its snapshot so later appends are not lost behind it. A snapshot from before `seq` existed is rewritten on first load.

The default data directory is on the internal APFS volume, under `~/Library/Application Support/yataverse/`. The store is small, and the Extreme SSD is not approved for it. exFAT still works when chosen explicitly with `--data-dir`, because the store writes plain files and renames only. `start`, `import` and `import-history` refuse to run in four cases:

- A `/Volumes/...` path whose volume is not mounted. It would otherwise resolve to the internal Data volume.
- Another path on the internal disk, outside `~/Library/Application Support/yataverse/`, unless you pass `--allow-internal-disk`.
- A path on a disk image, such as a sparsebundle.
- `import`, `import-history` and `restore` also refuse while a server is listening on the port.

A fresh data directory starts empty. `--seed-synthetic` fills it instead with deterministic synthetic rows, 12 per type, with foreign keys that follow the links; use that only for conformance runs on a scratch directory. A running server takes rows through its Actions, which is how Kanji's `backfill` loads its history. `osdk:import` adds rows to a stopped store: it is add-only and idempotent, and any row that differs from a stored row with the same primary key aborts the whole import. `osdk:import-history` replaces a store with rows from the source workspaces' `history/` JSON files, read only. It matches rows to object types by schema and prints counts, never values. Imported host data stays in the data directory and is never committed.

### Authentication

- Each `start` generates a 256-bit bearer token. It reaches the server process on stdin and the login Keychain through `security -i` on stdin: service `yataverse-osdk-loopback`, account `127.0.0.1:<port>`. It never appears in argv, the environment of the server, a file or a log. `stop` deletes the Keychain item.
- Clients read the token with `security find-generic-password -s yataverse-osdk-loopback -a 127.0.0.1:8788 -w`, or `clientToken(port)` from `src/osdk/token.mts`. A caller-supplied `YATAVERSE_OSDK_TOKEN` is used instead when set.
- Every HTTP request except `GET /healthz` needs `Authorization: Bearer <token>`. WebSocket upgrades take the same header or the client's `Bearer-<token>` subprotocol. Comparison is constant time.
- The server binds `127.0.0.1` only. It answers 421 unless the `Host` header is `127.0.0.1:<port>` or `localhost:<port>`, which guards against DNS rebinding.

```ts
import { createClient } from "@osdk/client";
const client = createClient("http://127.0.0.1:8788/", "ri.ontology.yataverse.ontology.bot-execution", async () => token);
const leases = await client({ type: "object", apiName: "WorkspaceLease" } as any).where({ state: "active" }).fetchPage();
```

## Supported API surface

| Area | Endpoints and behavior |
| --- | --- |
| Metadata | `GET ontologies`, `ontologies/{o}`, `{o}/fullMetadata`, `objectTypes[/{t}[/fullMetadata \| /outgoingLinkTypes[/{l}]]]`, `actionTypes[/{a} \| /byRid/{rid}]`. `interfaceTypes`, `queryTypes` and `valueTypes` return empty lists. |
| Objects | `GET objects/{t}` and `objects/{t}/{pk}` with `select`, `pageSize`, `pageToken`, `orderBy` and `excludeRid`. `POST objects/{t}/search`, `objects/{t}/aggregate` and `objects/{t}/count`. |
| Object sets | `POST objectSets/loadObjects`, `loadObjectsMultipleObjectTypes`, `loadObjectsOrInterfaces`, `aggregate`, `createTemporary` and `loadLinks`. Set types: `base`, `filter`, `static`, `reference`, `union`, `intersect`, `subtract`, `searchAround` and `asType` for the same type. |
| Where | `and`, `or`, `not`, `eq`, `gt`, `gte`, `lt`, `lte`, `in`, `isNull`, `contains`, `startsWith`, `containsAnyTerm`, `containsAllTerms`, `containsAllTermsInOrder`, `containsAllTermsInOrderPrefixLastTerm` and anchored `regex`. Properties are named by `field` or by `propertyIdentifier` (`property`, `primaryKeyProperty` or `titleProperty`). |
| Aggregation | Metrics `count`, `min`, `max`, `sum`, `avg`, `exactDistinct`, `approximateDistinct` and `approximatePercentile`. Group by `exact` (with `maxGroupCount`, `includeNullValues` and `defaultValue`), `fixedWidth` or `ranges`. |
| Links | `GET objects/{t}/{pk}/links/{l}[/{pk2}]` and `searchAround`, in both directions of every one-to-many link. The ONE side reports `foreignKeyPropertyApiName`. |
| Pagination | Offset tokens bound to the path or object set, select, order and page size. A forged or mismatched token returns 400 `InvalidPageToken`. Page size is 1 to 10,000, default 1,000. Lists include `totalCount`. |
| Actions | `POST actions/{a}/apply` with `VALIDATE_ONLY` or `VALIDATE_AND_EXECUTE` and `returnEdits`, and `POST actions/{a}/applyBatch` (up to 20, atomic). Parameters are checked against their types, `required` and object-reference existence. A created object must have a primary key. Submission criteria come from the IR plus an optional overlay. Rules: `addObject`, `modifyObject` (an omitted optional parameter leaves the property unchanged) and `deleteObject`. Edits commit atomically. A duplicate primary key returns 409 `ObjectAlreadyExists`. |
| Subscriptions | WebSocket `ontologySubscriptions/ontologies/{o}/streamSubscriptions` using the client's protocol. A subscribe message replaces the connection's subscription set and gets `subscribeResponses`. Each commit sends `objectSetChanged` with `ADDED_OR_UPDATED` for objects in the set and `REMOVED` for objects that left it or were deleted. |

Invalid submissions return HTTP 200 with `validation.result = "INVALID"`, which `@osdk/client` turns into `ActionValidationError`. Other errors use the Foundry error body (`errorCode`, `errorName`, `errorInstanceId`, `parameters`).

## Conformance

[`osdk-conformance.md`](osdk-conformance.md) is the latest in-process run. `pnpm test:osdk` runs the same cases plus the loopback, authentication and persistence tests. Every case uses only the official client. Expectations are computed from data the client listed, so the suite also runs against a resident server that holds imported history. Writes use unique primary keys, so the resident run leaves those objects in place.

[`osdk-conformance-resident-synthetic.md`](osdk-conformance-resident-synthetic.md) is a run against the resident server on 21mbp (`pnpm osdk:start -- --criteria-overlay test/osdk/criteria-overlay.json`, data and logs on the Extreme SSD, synthetic seed). The delete-probe cases are in-process only, because the resident server loads only the three ontologies.

## Spec-Gaps

1. **Submission criteria.** None of the three ontologies defines any. Every action-level rule is `true`. The server evaluates IR conditions `true`, `false`, `and`, `or`, `not` and `comparison` (`EQUALS`, `NOT_EQUALS`, `GREATER_THAN[_OR_EQUALS]`, `LESS_THAN[_OR_EQUALS]`, `INTERSECTS`, `MATCHES`) over parameters and static values. It also evaluates `objectParameterPropertyValue`, which reads the current stored value of an object parameter's property, so an ontology can state a transition guard such as `job.state == fromState`. Any other operand, including user, group and marking operands, fails closed. The Kanji transition actions cannot use it yet: `transition-kanji-job` and `transition-capacity-job` take `jobId` as a string, not an object reference, and no action updates `state` (see item 12). The rejection case runs against a loopback overlay, `test/osdk/criteria-overlay.json`, in the IR condition shape.
2. **Modify and delete actions.** Only `bot-execution` has a modify action (`release-workspace-lease`). None of the three has a delete action. A test-only maker ontology, `test/osdk/fixtures/delete-probe`, covers `deleteObject` and the `REMOVED` subscription event.
3. **Optional primary keys.** Maker emits create-action primary-key parameters as `notRequired`. The server reports a missing primary key as an invalid parameter rather than creating a keyless object.
4. **Invalid submissions.** These return 200 with an `INVALID` validation. This matches what the client checks, but the HTTP status a Foundry stack uses for `VALIDATE_AND_EXECUTE` failures has not been compared. `applyBatch` returns 400 `ActionValidationFailed`.
5. **Storage model.** Objects live in a JSON snapshot plus edit journal. They are not content-addressed in the Yataverse IPLD ontology store (#83). The Worker's CID read-deny policy does not apply to them, and edits are neither signed nor CID-addressed. Pages use offsets with no snapshot isolation, so concurrent writes can shift later pages.
6. **Not implemented.** Branches, scenarios and transactions (`branch`, `scenarioRid`, `transactionId` return 400). Interfaces, queries, value types, attachments, media, time series, ciphertext and `editsHistory`. Object sets `interfaceBase`, `methodInput`, `withProperties`, `nearestNeighbors`, `text` and `vector`. Group-by `duration`. Geo and `interval` filters. Many-to-many and object-backed links. Link edits; the ontologies define no link rules.
7. **Search semantics.** Term filters tokenize and match exactly, with no fuzzy or phonetic analyzers. `approximateDistinct` is exact and `approximatePercentile` uses nearest rank.
8. **Subscriptions.** Object-set subscriptions only. Link subscriptions (`linkTypeSubscriptions`) and reference-property updates are not served. `refreshObjectSet` and `qos` are never sent. Membership is recomputed for each commit.
9. **Identity.** There is one bearer token per start, with no users, OAuth scopes, markings or property security. RIDs are gateway-local and are not Foundry RIDs. The WebSocket handshake echoes the selected `Bearer-<token>` subprotocol, as the client protocol requires, over loopback only.
10. **History import.** Rows are matched heuristically by schema. Types with no matching history rows stay empty after an import.
11. **Worker route overlap (resolved).** On `main`, #92 serves an OAuth-protected `/api/v2/ontologies` from `worker/src/foundry-v2.mts`. It shadowed the public device-app read routes from #89. #89 now merges `main` and routes the shared prefix by credentials and selector: anonymous non-browser reads of the catalog or of a device-app ontology go to the public handler, and every request with `Authorization` or `Origin` goes to the OAuth handler ([routing](foundry-ontology-v2.md#routing)). This branch merges that #89, so it now carries #92 as well. The loopback server does not depend on either Worker route.
12. **Kanji #512 gaps owned by the ontology specs, not this server** (Yataverse item 518). Reproduction and expected spec:
    - **(a) No transition guards.** Every `criteria` in the three models is empty, so the server accepts any `fromState`/`toState`. Reproduce (empty store, official client): after `plan-kanji-job` for `j1`, `transition-kanji-job` applies twice with the same `seq: 1` and `fromState: "planned"`, applies `done -> done`, and applies for a `jobId` that has no `KanjiJob`. `transition-capacity-job` behaves the same. Expected: the transition actions take the job as an object parameter and define criteria such as `job.state == fromState`, an allowed `(fromState, toState)` set and a non-null `gateAdmissionId` for gated states. The server evaluates these now; sequence and blocker rules that need other objects than the parameter remain local.
    - **(b) No modify action for `KanjiJob` or `CapacityRecoveryJob`.** Reproduce: the only actions writing these types are `plan-kanji-job` and `plan-capacity-job` (create); a second apply with the same `jobId` returns 409, and nothing updates `state`, `expectedReleaseBytes`, `actualReleaseBytes` or `updatedAt`. Expected: the transition actions also modify the job (`state`, `updatedAt`), plus a modify action for the late release fields.
    - **(c) Transition evidence is only `evidenceSha256`.** Reproduce: `KanjiJobTransition` and `CapacityRecoveryJobTransition` have no property for the evidence body or its release bytes. Expected: either evidence properties on the transition (or an evidence object type linked to it), or a content address the server can resolve.
    - **(d) Gate history keys are dropped.** Reproduce: in `bot-execution`, `ExecutionRequest` has `targetPath`, `actorName` and `operation`, but no action creates an `ExecutionRequest`; `releasedBy` is not a property of any type, and `release-workspace-lease` has no parameter for it. Expected: a `record-execution-request` create action with those parameters, and `releasedBy` on `WorkspaceLease` with a matching parameter on `release-workspace-lease`.
