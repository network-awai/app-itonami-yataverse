# OSDK loopback server (Foundry Ontology API v2)

A resident Node server on 21mbp that the official `@osdk/client` 2.96.0 (and `@osdk/react` 2.96.0 / `@osdk/react-components` 0.74.0 in a browser or Tauri WebView, see [osdk-react-spec-gaps.md](osdk-react-spec-gaps.md)) connects to directly with `createClient(baseUrl, ontologyRid, auth)`. It serves three `@osdk/maker` ontologies that other agents maintain, and accepts Actions as well as reads. It is separate from the Worker's read-only `/api/v2/ontologies` routes for the device-app fixture ([foundry-ontology-v2.md](foundry-ontology-v2.md)).

## Ontologies

The models are compiled from each source `ontology.mts` exactly as it is on disk. `pnpm osdk:compile` reads each source, records its SHA-256 and copies it into `.agent-output/osdk-src/<id>/`. It then runs `@osdk/maker` 0.94.0 on the copy and writes a compact model to `src/osdk/fixtures/<id>.model.json`. The source folders are never written. `pnpm osdk:compile:check` fails if a committed model is stale. Compile runs in a task worktree: it refuses to write in the checkout that the resident server's LaunchAgent runs from (see [`ops/launchd/README.md`](../ops/launchd/README.md)).

| Ontology API name | Source | Source SHA-256 | Types | Directed links | Actions | Maker IR equals the folder's `ontology.json` |
| --- | --- | --- | --- | --- | --- | --- |
| `pc-7735hs-shipment` | `kanji/pc-7735hs-shipment-ontology/ontology.mts` (includes the Kanji job ledger types used by `job-control.mts`) | `611afff62433a7a8a076e616709ca23b9364c7dd9f3811f842051ec1b78e7274` | 51 | 136 | 23 | yes |
| `bot-execution` | `shared/bot-execution-ontology/ontology.mts` (`gate.mts`) | `7ceed65acd57bb4923687314580fee77c6e61ed2282defeb73d7bca528b63403` | 22 | 46 | 16 | yes |
| `storage-worktree` | `kanji/storage-worktree-ontology/ontology.mts` | `5ee4961ab24a1a90406d2481216c5e5844968e36a13f6a073fa79eaa69cad01a` | 20 | 42 | 20 | yes |

The sources keep changing under active use. During this work `storage-worktree` moved from `51788b2e…ef9a1288` (10 types, 5 actions) to `588d5242…`, and the models were recompiled. On 2026-12-02 (Kanji #512) `pc-7735hs-shipment` moved from `ca13890c…` (50 types, 20 actions) and `storage-worktree` from `588d5242…` (15 types, 10 actions) to `4280ee00…` (51 types, 21 actions) and `dfbc5875…` (20 types, 18 actions); their `@osdk/client` clients need the new actions. Later on 2026-12-02 Kanji closed gaps 12(a)–(d) in all three sources (bot-execution from `22fb3be4…`, 15 actions), giving the hashes above; see [Guarded job transitions](#guarded-job-transitions). Re-run `pnpm osdk:compile` after a source changes, and restart the server so it serves the new model. Rows stored for a type that has since been removed are dropped when the snapshot loads.

`kanji-itonami-p0-dapps` (from `kanji/itonami-p0-dapp-ontology`; served as `itonami-p0-dapp` too, see the registry `aliases`) and `itonami-ui` (the OSDK React kit's `shared/itonami-osdk-react-kit/ontology`) are vendored (Yataverse item 538). Their registry entries carry `"vendored": "ontology/vendor/<id>"`, and compile reads that committed byte-for-byte copy, so CI and any checkout reproduce the model without other workspaces. `PROVENANCE.json` records the copy's SHA-256. `pnpm osdk:vendor <id>` refreshes the copy from upstream. `pnpm osdk:vendor:check` reports drift on hosts that have the upstream folder and skips the check on hosts that do not. The kit's UI review types are a separate `itonami-ui` ontology and are not merged into `kanji-itonami-p0-dapps`, because merging would mean editing Kanji's source rather than copying it.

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
pnpm osdk:import -- --ontology <id> --file <rows.json|jsonl>   # add-only row import into a stopped store; lines are {objectType, row} or {objectType, properties}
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
- `import`, `import-history`, `restore` and `sync` also refuse while a server is listening on the port.

A fresh data directory starts empty. `--seed-synthetic` fills it instead with deterministic synthetic rows, 12 per type, with foreign keys that follow the links; use that only for conformance runs on a scratch directory. A running server takes rows through its Actions, which is how Kanji's `backfill` loads its history. `osdk:import` adds rows to a stopped store: it is add-only and idempotent, and any row that differs from a stored row with the same primary key aborts the whole import. `osdk:import-history` replaces a store with rows from the source workspaces' `history/` JSON files, read only. It matches rows to object types by schema and prints counts, never values. Imported host data stays in the data directory and is never committed.

### Scenario state

Unexpired [Ontology Scenarios](foundry-ontology-v2.md#loopback-ontology-scenarios)
can be reopened by RID after restarting with the same data directory. The
server writes the captured base and current rows in one flushed file under
`.ontology-scenarios/<profile>/` and publishes it by rename. Each data
directory supports one running server. An owner marker prevents two local
servers from writing it concurrently. A restart can reclaim a marker when its
local process has exited. The server refuses an owner from another host or an
unrecognized marker.

The Scenario files contain ontology rows and inherit the data directory's
local access restrictions. They are separate from the model snapshots exported
by `osdk:backup`. Copy Scenario files alongside the rest of the data directory
with the server stopped when moving a local instance. The server ignores
scenarios for a different ontology or visible object schema and removes expired
files when loading them.

### Syncing a regenerated export: `pnpm osdk:sync:agent-dijkstra-planner`

`agent-dijkstra-planner` (Yataverse item 930) is vendored from `shared/agent-dijkstra-planner-ontology/ontology.mts` together with Kanji's `yataverse-model.json` summary. `osdk:compile` refuses the model unless the summary pins the vendored source's sha256 and names exactly the compiled object, link and action types. Its rows are not vendored. The workspace rewrites `exports/yataverse-rows.jsonl` and `exports/manifest.json` (`yataverse.osdk-export.v1`) after every agent run, and the sync loads that snapshot into a stopped store:

```sh
pnpm osdk:sync:agent-dijkstra-planner -- --data-dir <dir> --port <port> [--manifest <manifest.json>] [--apply] [--prune] [--resident]
```

- `--data-dir` and `--port` are required. Port 8788 or the default data directory needs `--resident`. Like `osdk:import`, the sync refuses while a server answers on `--port`.
- It is a dry run unless you pass `--apply`. `--apply` commits all edits as one snapshot rename.
- It refuses the snapshot unless the rows' sha256, total count and per-type counts equal the manifest, the file ends with a newline, the manifest did not change during the read, every line carries the model's RID, `primaryKey` equals the row's key property, and no key repeats. Every row must also be valid for the model, with no extra coercion: booleans must be `true`/`false`.
- Rows are upserted by primary key. A new key is added. A changed row is replaced whole, so a property the export drops is cleared. An identical row is left alone, so a second run of the same snapshot makes no edits and leaves `objects.json` byte-identical.
- Deletion: a stored row whose key the snapshot no longer has is reported as `stale` and kept. `--prune` deletes stale rows. Stale rows are kept by default because the ontology's 14 actions can also create rows that the export never carried. Use `--prune` when the store is fed only by the export.
- It prints counts, timing and peak memory, never row values. On 21mbp the full snapshot of 14,022 rows (9.6 MB) reads, checks and commits in about 0.65 s with a peak RSS of about 230 MiB. That is well inside the server's limits: pages of up to 10,000, and no row cap.

### Authentication

- Each `start` generates a 256-bit bearer token. It reaches the server process on stdin and the login Keychain through `security -i` on stdin: service `yataverse-osdk-loopback`, account `127.0.0.1:<port>`. It never appears in argv, the environment of the server, a file or a log. `stop` deletes the Keychain item.
- Clients read the token with `security find-generic-password -s yataverse-osdk-loopback -a 127.0.0.1:8788 -w`, or `clientToken(port)` from `src/osdk/token.mts`. A caller-supplied `YATAVERSE_OSDK_TOKEN` is used instead when set.
- Every HTTP request except `GET /healthz` needs `Authorization: Bearer <token>`. WebSocket upgrades take the same header or the client's `Bearer-<token>` subprotocol. Comparison is constant time.
- The server binds `127.0.0.1` only. It answers 421 unless the `Host` header is `127.0.0.1:<port>` or `localhost:<port>`, which guards against DNS rebinding.

### Browser access (CORS)

React and Tauri WebView UIs (`@osdk/react`, `@osdk/react-components`) call the server cross-origin (Yataverse item 538). The rules are in `src/osdk/cors.mts`, and the Worker's `/api/v2/ontologies` route shares them.

- Allowed origins are an explicit list: `http://127.0.0.1[:port]` and `http://localhost[:port]` (dev servers on any port), `tauri://localhost` (macOS, Linux and iOS WebViews) and `http://tauri.localhost` (Windows and Android WebViews). Nothing else matches: not `*`, `null`, `https://localhost`, `http://localhost.example`, or another port on `tauri.localhost`.
- A preflight (`OPTIONS` with an allowed `Origin`) gets 204 without the bearer token. It carries `Access-Control-Allow-Origin: <that origin>` (never `*`), `Vary: Origin, Access-Control-Request-Method, Access-Control-Request-Headers`, `Access-Control-Allow-Methods: GET, POST`, `Access-Control-Allow-Headers: Authorization, Content-Type, Fetch-User-Agent` and `Access-Control-Max-Age: 600`. It also carries `Access-Control-Allow-Private-Network: true` when the request asks for it. `Fetch-User-Agent` is on the list because `@osdk/client` sends it on every request.
- Every other response to an allowed origin echoes it in `Access-Control-Allow-Origin` with `Vary: Origin`, errors included, so the page can read a 401. The bearer token is still required.
- A request or WebSocket upgrade whose `Origin` is not allowed gets 403 `OriginNotAllowed` and no `Access-Control-Allow-Origin`, even when it carries the right token. A token that leaked into a page on another origin is therefore useless there. Requests without `Origin` (CLI, Node, agents) behave as before.
- The `Host` check comes first, for preflights too, so a DNS-rebound name still gets 421.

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
| Actions | `POST actions/{a}/apply` with `VALIDATE_ONLY` or `VALIDATE_AND_EXECUTE` and `returnEdits`, and `POST actions/{a}/applyBatch` (up to 20, atomic). Parameters are checked against their types, `required`, closed `allowedValues` (`oneOf`) sets and object-reference existence. A created object must have a primary key. Submission criteria come from the IR plus an optional overlay. Rules: `addObject`, `modifyObject` (an omitted optional parameter leaves the property unchanged) and `deleteObject`. Edits commit atomically. A duplicate primary key returns 409 `ObjectAlreadyExists`. |
| Subscriptions | WebSocket `ontologySubscriptions/ontologies/{o}/streamSubscriptions` using the client's protocol. A subscribe message replaces the connection's subscription set and gets `subscribeResponses`. Each commit sends `objectSetChanged` with `ADDED_OR_UPDATED` for objects in the set and `REMOVED` for objects that left it or were deleted. |

Invalid submissions return HTTP 200 with `validation.result = "INVALID"`, which `@osdk/client` turns into `ActionValidationError`. Other errors use the Foundry error body (`errorCode`, `errorName`, `errorInstanceId`, `parameters`).

## Conformance

[`osdk-conformance.md`](osdk-conformance.md) is the latest in-process run. `pnpm test:osdk` runs the same cases plus the loopback, authentication and persistence tests. Every case uses only the official client. Expectations are computed from data the client listed, so the suite also runs against a resident server that holds imported history. Writes use unique primary keys, so the resident run leaves those objects in place.

[`osdk-conformance-resident-synthetic.md`](osdk-conformance-resident-synthetic.md) is a run against the resident server on 21mbp (`pnpm osdk:start -- --criteria-overlay test/osdk/criteria-overlay.json`, data and logs on the Extreme SSD, synthetic seed). The delete-probe cases are in-process only, because the resident server loads only the three ontologies.

## Spec-Gaps

1. **Submission criteria.** Before Kanji #512 none of the three ontologies defined any; the guarded job transitions now do (item 12). The server evaluates IR conditions `true`, `false`, `and`, `or`, `not` and `comparison` (`EQUALS`, `NOT_EQUALS`, `GREATER_THAN[_OR_EQUALS]`, `LESS_THAN[_OR_EQUALS]`, `INTERSECTS`, `MATCHES`) over parameters and static values. It also evaluates `objectParameterPropertyValue`, which reads the current stored value of an object parameter's property, so an ontology can state a transition guard such as `job.state == fromState`. Any other operand, including user, group and marking operands, fails closed. The conformance rejection case runs against a loopback overlay, `test/osdk/criteria-overlay.json`, in the IR condition shape.
2. **Modify and delete actions.** Each ontology has modify actions now (`release-workspace-lease`, `update-kanji-job`, `update-capacity-job-release`, and the modify rule of the guarded transitions). None of the three has a delete action. A test-only maker ontology, `test/osdk/fixtures/delete-probe`, covers `deleteObject` and the `REMOVED` subscription event.
3. **Optional primary keys.** Maker emits create-action primary-key parameters as `notRequired`. The server reports a missing primary key as an invalid parameter rather than creating a keyless object.
4. **Invalid submissions.** These return 200 with an `INVALID` validation. This matches what the client checks, but the HTTP status a Foundry stack uses for `VALIDATE_AND_EXECUTE` failures has not been compared. `applyBatch` returns 400 `ActionValidationFailed`. One exception: a value outside a closed `oneOf` set (maker `allowedValues`, `otherValueAllowed: false`) returns 400 `ActionValidationFailed` when executed, and 200 `INVALID` with a `oneOf` evaluated constraint under `VALIDATE_ONLY`; neither writes anything ([Spec Gap #3](osdk-react-spec-gaps.md#spec-gap-3-allowedvalues--oneof-enforced-server-side)).
5. **Storage model.** Objects live in a JSON snapshot plus edit journal. They are not content-addressed in the Yataverse IPLD ontology store (#83). The Worker's CID read-deny policy does not apply to them, and edits are neither signed nor CID-addressed. Live pages use offsets, so concurrent writes can shift later pages. Object Set requests and GET object and linked object lists with snapshots enabled retain the initial ordered results in bounded memory for up to ten minutes. A process restart or eviction ends that traversal.
6. **Unsupported operations.** Transactions (`transactionId` returns 400). Value types, media, time series, ciphertext and `editsHistory`. Object sets `methodInput`, `withProperties`, `nearestNeighbors`, `text` and `vector`. Group-by `duration`. Geo and `interval` filters. Many-to-many and object-backed links. Link edits.
7. **Search semantics.** Term filters tokenize and match exactly, with no fuzzy or phonetic analyzers. `approximateDistinct` is exact and `approximatePercentile` uses nearest rank.
8. **Subscriptions.** The local server serves object-set and link-type subscriptions. Link subscriptions send the membership changes (`ADDED` and `REMOVED`) of registered links for selected primary keys after a commit. Both link endpoints must be visible to the resident profile. Reference-property updates, `refreshObjectSet` and `qos` are outside this implementation.
9. **Identity.** There is one bearer token per start, with no users, OAuth scopes, markings or property security. RIDs are gateway-local and are not Foundry RIDs. The WebSocket handshake echoes the selected `Bearer-<token>` subprotocol, as the client protocol requires, over loopback only.
10. **History import.** Rows are matched heuristically by schema. Types with no matching history rows stay empty after an import.
11. **Worker route overlap (resolved).** On `main`, #92 serves an OAuth-protected `/api/v2/ontologies` from `worker/src/foundry-v2.mts`. It shadowed the public device-app read routes from #89. #89 now merges `main` and routes the shared prefix by credentials and selector: anonymous non-browser reads of the catalog or of a device-app ontology go to the public handler, and every request with `Authorization` or `Origin` goes to the OAuth handler ([routing](foundry-ontology-v2.md#routing)). This branch merges that #89, so it now carries #92 as well. The loopback server does not depend on either Worker route.
12. **Kanji #512 gaps 12(a)–(d) (resolved in the ontology sources).** Until 2026-12-02 the three models had no transition guards, no modify action for `KanjiJob` or `CapacityRecoveryJob`, only `evidenceSha256` as transition evidence, and no way to record `ExecutionRequest` or `releasedBy`. Kanji closed all four in the `.mts` sources; the compiled models and what the server enforces are described in [Guarded job transitions](#guarded-job-transitions). Two limits of the evaluator remain, so these checks stay local: a rule value cannot be `objectParameterPropertyValue` (the guarded actions take `jobId` as a string and a criterion checks it equals `job.jobId`), and there is no arithmetic, so `seq > lastTransitionSeq` stands in for `seq == lastTransitionSeq + 1`. The server does not check that `evidenceJson` hashes to `evidenceSha256`.

## Local attachment uploads

Pass a `File` or a value returned by `createAttachmentUpload` to a TypeScript
OSDK Action with an attachment parameter. The SDK uploads each file before
passing its RID to the Action. Attachment properties return metadata and
content through the SDK. Action validation and unsuccessful batches leave
their uploads pending for one hour. A pending file is accessible to the same
loopback bearer. Once a file is attached, reads follow the server's current
object and Scenario visibility.

Use a data directory to keep bytes across restarts. Files and metadata stay
under its private `.osdk-attachments` directory. The server removes expired
pending files and retains unlinked files for two weeks after observing them
without references. `osdk:backup` includes the files referenced by replayed
main-ontology rows and their SHA-256 digests in the version 2 manifest.
`osdk:restore` checks the files and the destination's existing RIDs before
publishing rows. Scenario-local files and pending uploads stay in the live
data directory. Foundry's ten-object lifetime limit for a reused attachment is open.

## Guarded job transitions

`apply-kanji-job-transition` (pc-7735hs-shipment) and `apply-capacity-job-transition` (storage-worktree) take the job as an object parameter `job`. They add the transition row, with `evidenceJson` (and, for capacity jobs, `expectedReleaseBytes`/`actualReleaseBytes`), and modify the job's `state`, `updatedAt`, `lastTransitionSeq` and `blockers` in the same commit. Five submission criteria must hold, and a failing one names itself in `configuredFailureMessage`:

| Criterion | Rejects |
| --- | --- |
| `job-unknown-or-mismatch` | a `jobId` that is not the `job` object's key (a missing job already fails as an invalid object parameter) |
| `stale-from-state` | `fromState` different from the job's stored `state` |
| `illegal-transition` | an edge outside planned→admitted/blocked, admitted→running/blocked, running→collected/blocked, collected→archived/blocked, archived→removed, blocked→planned; `removed` is terminal |
| `stale-seq` | `seq` not greater than the job's `lastTransitionSeq`, so a replay of the same seq |
| `gate-admission-missing` | `admitted` without `gateAdmissionId` |

`update-kanji-job` modifies the other job fields but has no `state` or `lastTransitionSeq` parameter, so state moves only through the guard; `update-capacity-job-release` sets only the release bytes and `updatedAt`. `record-execution-request` creates `ExecutionRequest`, and `release-workspace-lease` now carries `releasedBy`. The older `transition-kanji-job`, `admit-kanji-job` and `transition-capacity-job` stay in the models for clients that still use them; they bypass the guard and should be removed from the sources once every client uses the guarded actions. `test/osdk/guarded-transitions.test.mts` covers each criterion, the atomic job update, the modify actions and the bot-execution keys.

### Data stored under the previous models

Checked on a restored copy of the resident store's backup of 2026-12-02T14:09Z (`pnpm osdk:restore -- --from <backup> --data-dir <scratch copy>`; the resident store was not touched). All 47, 5,215 and 3,802 rows load under the new models with the same `stateSha256`, and `release-workspace-lease` with `releasedBy`, `record-execution-request` and `update-capacity-job-release` validate against existing rows. Guarded transitions do not: none of the 15 `KanjiJob` or 646 `CapacityRecoveryJob` rows has `lastTransitionSeq`, the `stale-seq` comparison against null fails closed, and every guarded transition of an existing job is rejected. After setting `lastTransitionSeq` to the highest `seq` among each job's transitions (and `KanjiJob.updatedAt` to that transition's `at`), the next seq validates and applies, and a replay of the last seq is rejected. In that copy every job's `state` already equals its last transition's `toState`.

So the resident store needs a one-time fill before clients use the guarded actions. That keeps the existing rows, and with them Kanji's reconcile result. 1,646 existing leases have no `releasedBy`, which is optional and stays empty.

### Migration: `pnpm osdk:migrate:last-transition-seq`

```sh
pnpm osdk:migrate:last-transition-seq                  # dry run: counts and, per job, before/after
ops/launchd/osdk-resident.sh unload
pnpm osdk:migrate:last-transition-seq -- --apply       # backs up first, prints the backup path
ops/launchd/osdk-resident.sh load
```

- **Rule.** For each `KanjiJob` and `CapacityRecoveryJob` without `lastTransitionSeq`, the highest `seq` among the job's transitions, or 0 when it has none. For a `KanjiJob` without `updatedAt`, the `at` of that same transition. A value that is already present is never changed, so a second run plans nothing and writes nothing. Rows are only modified, never added or deleted.
- **Stop conditions.** Every ontology is planned before anything is written. If any job's `state` differs from its last transition's `toState`, or two transitions share its highest `seq` with different `toState`, the command lists those jobs and writes nothing.
- **`--apply`.** It refuses while anything listens on the port (default 8788). It then takes an `osdk:backup` (default `<data dir>-backups/<UTC timestamp>`, or `--backup-out`) and prints its path, and checks the port again. Only then does it write each changed ontology as one commit with a new sequence number, through a single atomic snapshot rename (`objects.json` via a temporary file, then the journal is emptied, as compaction does). When nothing needs to change it takes no backup.
- **On the copy of the 2026-12-02T14:09Z backup.**
  - The dry run planned 661 jobs, 15 `KanjiJob` (12 `updatedAt` filled, 3 jobs with no transitions set to 0) and 646 `CapacityRecoveryJob`, with no mismatch.
  - `--apply` wrote seq 48 and 3,803, and a second run changed nothing.
  - With the new models, all 47 / 5,215 / 3,802 rows read back and no job lacks `lastTransitionSeq`. On four jobs per ontology, through the official client, the next seq applied and the same seq again was rejected.
