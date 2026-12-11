# OSDK React UI conformance and spec gaps (Yataverse item 538)

This page covers what React and Tauri WebView UIs built on `@osdk/react` can do against the loopback OSDK v2 server ([osdk-loopback-server.md](osdk-loopback-server.md)), and what they cannot do yet. Server-wide gaps that do not depend on the UI stay in that page's [Spec-Gaps](osdk-loopback-server.md#spec-gaps) section.

## Verified with the real packages

`test/osdk/react-components.test.mts` renders the published components headlessly. The versions are pinned in `package.json`: `@osdk/react` 2.96.0, `@osdk/react-components` 0.74.0, and `@osdk/client` / `@osdk/api` 2.96.0. The components run in happy-dom with the page at `http://localhost:5173`. They call a server on `127.0.0.1:<ephemeral port>` through happy-dom's `fetch`, which enforces the same-origin policy, so every call goes through a real CORS preflight. Nothing sits between the packages and the server. Each test checks what the component rendered and the requests it made on the wire.

| Component / API | Requests the component makes | Verified |
| --- | --- | --- |
| `ObjectTable` | `GET objectTypes/{t}/fullMetadata`, `POST objectSets/loadObjects` with `pageSize`, `orderBy`, then `pageToken` while scrolling | 5 rows in 3 pages of 2, in `recordedAt desc` order |
| `FilterList` (`LISTOGRAM`) | `POST objectSets/aggregate` with `groupBy exact` on the property | Counts `pass 2` / `fail 3`. The emitted `WhereClause` drives an `ObjectTable` `filter` (`loadObjects` with a `filter` set) |
| `ActionForm` | `GET actionTypes/{a}`, `POST actions/{a}/apply` with `mode: VALIDATE_ONLY`, then with `VALIDATE_AND_EXECUTE` | `itonami-ui` `create-review-item` creates the object. On `kanji-itonami-p0-dapps` `record-p0-evidence`, an INVALID dry run shows "1 issue", disables Submit and writes nothing. A complete form creates the evidence, and an `ObjectTable` then lists it |
| `ObjectTable streamUpdates` | WebSocket `ontologySubscriptions/ontologies/{rid}/streamSubscriptions` (subprotocol `Bearer-<token>`) | Rows that another client creates or modifies appear without a refetch |

Run it with `node --test test/osdk/react-components.test.mts`. `pnpm test` runs it too.

## Spec gaps

`test/osdk/react-spec-gaps.test.mts` reproduces each gap. It pins today's response, so it fails when a gap closes: update this list then. The test starts its own server on an ephemeral port, with a random token and an in-memory store. To reproduce a gap by hand, send the request in the Repro column to a server that you started on your own port and data directory, for example `pnpm osdk:start --port 18788 --data-dir "$PWD/.agent-output/gap-data" --seed-synthetic`, and stop it with `pnpm osdk:stop --port 18788 --data-dir "$PWD/.agent-output/gap-data"`. Never use the resident 8788 service for this.

```sh
node --test test/osdk/react-spec-gaps.test.mts
```

| # | Gap | UI impact | Repro (against `/api/v2/ontologies/itonami-ui`) | Today |
| --- | --- | --- | --- | --- |
| G1 | Interface types | `useOsdkObjects` / `ObjectTable` over an interface, `FilterList` on an interface | `GET interfaceTypes/Reviewable`; `POST objectSets/loadObjectsMultipleObjectTypes {"objectSet":{"type":"interfaceBase","interfaceType":"Reviewable"}}` | Declared loopback interfaces support metadata and OSDK Object Set reads. These maker sources declare none, so the list is empty and unknown interfaces return 404 `InterfaceTypeNotFound`. Interface aggregation, links and subscriptions are still deferred |
| G2 | Query types (Functions) | `useOsdkFunction`, `useOsdkFunctions`, `ObjectTable` function-backed columns (`useFunctionColumnsData`) | `POST queries/anyQuery/execute`; `GET queryTypes` | 404; empty list |
| G3 | Attachments and media | `DocumentViewer`, `PdfViewer`, `ImageViewer`, `VideoViewer`, `SpreadsheetViewer`, `EmailViewer`, `XmlViewer`, `MarkdownViewer` fed from object properties; attachment parameters in `ActionForm` | `POST /api/v2/ontologies/attachments/upload?filename=report.pdf`; `GET objects/ItonamiReviewItem/r1/attachments/summary`; `GET objects/ItonamiReviewItem/r1/media/summary/content`; `GET /api/v2/mediasets/x/items/y` | The local attachment upload and read APIs support attachment-typed properties and Actions. The `summary` string property returns 404 on the attachment route. Media reference and media set requests return 404. Viewers accept a caller-supplied URL or `Blob` |
| G4 | Derived properties | `ObjectTable` `withProperties` and derived columns | `POST objectSets/loadObjects {"objectSet":{"type":"withProperties",...}}` | 200 with the selected runtime properties |
| G5 | Time-bucketed aggregation and `interval` filters | `FilterList` `TIMELINE` and date histograms (`groupBy duration`); full-text `interval` filters | `POST objectSets/aggregate` with `groupBy [{"type":"duration",...}]`; a `where {"type":"interval"}` | Duration aggregation returns UTC bucket starts. The `interval` filter returns 400 `UnsupportedFilterType`. `LISTOGRAM`, `DATE_RANGE` and `NUMBER_RANGE` (`exact`, `fixedWidth`, `ranges`, `gte`/`lte`) work |
| G6 | Link subscriptions (closed for loopback) | `useLinks({ streamUpdates: true })` | WebSocket `ontologySubscriptions/ontologies/itonami-ui/linkTypeSubscriptions` | The official OSDK receives `ADDED` and `REMOVED` events for configured links after object edits. The resident view requires both link endpoints to be visible. The public Worker still lacks this route |
| G7 | Property display names (closed) | `ObjectTable` column headers and `ActionForm` field labels repeated one name | `GET objectTypes/ItonamiReviewItem/fullMetadata` → `summary.displayName == "Summary"`, `recordedAt.displayName == "RecordedAt"` | Resolved upstream: both itonami sources now build each property spec with a factory (`const str = () => ({ type: "string" })`), so maker no longer writes one display name onto a shared object. Re-vendored and recompiled in this repository; 0 duplicate property display names in either model ([Spec Gap #6](#spec-gap-6-itonami-upstream-drift-re-vendored)). The test now checks the distinct names |
| G8 | Actions from browsers on the public Worker | A React page calling `https://yataverse.com/api/v2/ontologies/.../actions/{a}/apply` | From an allowed `Origin` on `/yataverse/actions/importCar/apply`: the `OPTIONS` preflight, the actual `POST`, and a `POST` with `mode: VALIDATE_ONLY` | 403 `BrowserActionNotAllowed` for all three, with no `Access-Control-Allow-Origin`, even with a write-scoped token. Permanent common spec since AWAI-4238. Browser Actions go to the loopback server. The Worker serves only its configured snapshot and Android ontologies, not the loopback registry |
| G9 | Not verified yet | `ActionForm` object-reference pickers (modify actions select `objectToModifyParameter`), `ObjectTable` inline editing, `useOsdkAggregation` with multiple metrics in components, `@osdk/react-devtools`, `@osdk/widget.client-react` | n/a | No test drives these components yet. The underlying endpoints (`loadObjects`, `apply`, `aggregate`) are covered |
| G10 | Ontology-level gaps in the two new sources (no server change needed) | Some UI flows have nothing to call | `pnpm osdk:conformance` → `docs/osdk-conformance.md` | Neither ontology has delete actions or submission criteria, so a "reject" path exists only for a missing or duplicate primary key. `kanji-itonami-p0-dapps` can modify `CloudItonamiAppTrack` (`update-app-track-maturity`), but no action creates one, so the UI cannot create the first track. Add these upstream if the UI needs them |

## Browser access (CORS)

Both the loopback server and the Worker route accept exactly these origins: `http://127.0.0.1[:port]`, `http://localhost[:port]`, `tauri://localhost` and `http://tauri.localhost`. The Worker also accepts its configured `FOUNDRY_BROWSER_ORIGIN`. Never `*`, `null` or `https://localhost`. Preflights advertise `GET, POST` and `Authorization, Content-Type, Fetch-User-Agent`. `Fetch-User-Agent` is on the list because `@osdk/client` sends it on every request, and the components add their names to it. Without it, every preflight from the real client fails. See [osdk-loopback-server.md](osdk-loopback-server.md#browser-access-cors).

## Ontologies for React UIs

- `kanji-itonami-p0-dapps` (RID `ri.ontology.yataverse.ontology.kanji-itonami-p0-dapps`; the alias RID `ri.ontology.yataverse.ontology.itonami-p0-dapp` reaches the same store) has 16 object types, 42 directed links and 6 actions. It is the kit's default `DEFAULT_ITONAMI_ONTOLOGY_RID`.
- `itonami-ui` (RID `ri.ontology.yataverse.ontology.itonami-ui`) holds the OSDK React kit's `ItonamiAppScreen` and `ItonamiReviewItem` types, with `create-review-item` and `modify-review-item`.

Both are committed, byte-for-byte copies under `ontology/vendor/<id>/`, and `PROVENANCE.json` records each copy's SHA-256. CI builds them without any other workspace. `pnpm osdk:vendor:check` reports drift from the upstream workspaces on hosts that have them.

## Wave 1/2 policy for G1–G10

Confirmed by Dev (msg_5846d385708b) and Itonami (msg_3698f4f0be11).

**Common rules.** Wave 1 and Wave 2 deferred G1–G6. The table above records which requests the current server still rejects. An empty list from an ontology with no declarations (for example `GET interfaceTypes` or `GET queryTypes` returning `{ "data": [] }`) is not evidence of support. Every path that is promoted later must be bound to the authenticated principal, the tenant, the ontology and row and property permissions, and its responses, caches and cursors must be bound to the same.

| # | Wave 1/2 | Promote when | Boundary once promoted |
| --- | --- | --- | --- |
| G1 `interfaceTypes` / `interfaceBase` | Loopback reads supported for configured interfaces | The maker source needs declarations and implementing types for the intended UI | Fixed, registered types only, read-only. Interface support is verified with the TypeScript OSDK fixture |
| G2 `queryTypes` / `queries/{q}/execute` | Deferred, rejected | A result computed on the server becomes the source of truth | Pre-registered, typed, side-effect-free queries only |
| G3 attachments and media | The viewers accept an allowed URL or a `Blob` | Local upload, Action binding and readback are verified with the official SDK. The ontology needs attachment-typed properties and Action parameters | Uploaded files stay on the local host and reads follow object visibility after Action binding. Media sets and OAuth Worker uploads remain open. [Local attachment uploads](osdk-loopback-server.md#local-attachment-uploads) |
| G4 `withProperties` | Deferred in Wave 1/2 | TypeScript OSDK compatibility under JUN-1715 | The server supports selection, filtering, sorting, pagination, and aggregation of runtime properties in the authorized Object Set view. See [runtime derived properties](foundry-ontology-v2.md#runtime-derived-properties). Monya and Desktop UI acceptance still needs verification |
| G5 `groupBy duration` / `interval` | Deferred in Wave 1/2. Duration grouping added in JUN-1706 | Time histograms can query UTC duration buckets. Full-text `interval` needs a separate contract | See [duration units and UTC bucket boundaries](foundry-ontology-v2.md#aggregate-objects) |
| G6 `linkTypeSubscriptions` | Deferred in Wave 1/2 | Implemented on loopback under JUN-1663 | The client fetches the initial link state, gets changes over the authenticated socket, and refetches after reconnect. Both ends must be in the resident projection. Token rotation requires restarting the loopback server, which closes existing sockets |
| G7 property display names | Resolved upstream (factory functions); re-vendored in this repository | n/a | See Spec Gap #6 below |
| G8 browser Actions on the public Worker | AWAI-4238 fail-closed is a permanent common spec | Never on the public Worker | `actions/{a}/apply` returns 403 `BrowserActionNotAllowed` for the preflight, the actual request and `VALIDATE_ONLY`, even from an allowed `Origin`. Browser Actions run only through the `127.0.0.1` loopback server or the #431 host-mediated capability bridge: no generic proxy and no distribution of long-lived credentials. Covered by the G8 case in `test/osdk/react-spec-gaps.test.mts` |
| G9 unverified components | Moved to App QA (msg_0818580059e9) as next-slice QA | n/a | n/a |
| G10 ontology-level gaps | Nothing added in Wave 1/2. `delete-*` actions and `create-app-track` are deferred | Business criteria are added only once the adopted Action is fixed | On cancel or deny the UI does not call `applyAction` |

## Spec Gap #3: allowedValues / oneOf enforced server-side

Status: **resolved** in the loopback server.

`fromMakerIr` keeps a parameter's closed value set when the maker definition has `allowedValues: { type: "oneOf" }` with `otherValueAllowed: false` (stored as `oneOf` on the parameter model; open sets are not recorded). `validateAction` rejects any other value, for scalars and for each element of an array:

- `VALIDATE_ONLY` answers 200 with `validation.result = "INVALID"` and the parameter's evaluated constraint `{ "type": "oneOf", "options": [{ "value": ... }], "otherValuesAllowed": false }`.
- Executing (`VALIDATE_AND_EXECUTE`, or no mode) answers 400 `ActionValidationFailed` with the validation in `parameters`. `applyBatch` refuses the whole batch with 400.
- Neither path returns edits or changes stored state.

Acceptance follows Dev msg_86cd11ff1883 (AWAI-4003): for `set-site-permission.decision`, `revoke-site-permission.kind` and `delete-contribution-candidate.scope`, every allowed value is accepted, and an out-of-set value is INVALID under `VALIDATE_ONLY` and 4xx on execute, with the row count, the rows and the bytes in the data directory unchanged. `test/osdk/action-oneof.test.mts` runs these checks against the vendored `itonami-browser` model (from #134) and against `test/osdk/fixtures/oneof-probe`. The probe is a test-only maker ontology with the same action names, parameter names and value sets. Its create actions also store the checked parameter in a property, so a leaked write would show up in the rows.

```sh
node --test test/osdk/action-oneof.test.mts
```

## Spec Gap #6: itonami upstream drift (re-vendored)

Status: **resolved**. `shared/itonami-osdk-react-kit/ontology/ontology.mts` and `kanji/itonami-p0-dapp-ontology/ontology.mts` changed upstream to factory functions for shared property specs (G7). Both copies under `ontology/vendor/` are refreshed and recompiled. The p0 copy was refreshed by #134 when it was renamed to `kanji-itonami-p0-dapps`, and this change refreshed itonami-ui:

| id | upstream sha256 (pinned in `PROVENANCE.json`) | duplicate property display names before → after |
| --- | --- | --- |
| `itonami-ui` | `c404427b8ca3436825e7d5333a60dedb5fd5bbdf8eff760db8afa28da196ff98` | 11 → 0 |
| `kanji-itonami-p0-dapps` (alias `itonami-p0-dapp`) | `43626879703a190190a908835f48059cc65ef1a1a94eda9b1196e3fb0e32ed4e` | 163 → 0 |
| `itonami-browser` (pinned commit `cloud-itonami/app-itonami-browser@9177077b5ff2fb9089f7d75fc36cc1683625c749`, PR #26 head) | `95e9d0297edb8e7c61ea6e4dcac6b411860aa46f224dd4555cf6f6f1a1834625` | 29 → 0 |

Count duplicates in a compiled model (0 means every property of every object type has its own display name):

```sh
jq '[.objectTypes[] | [.properties[].displayName] | length - (unique | length)] | add' src/osdk/fixtures/itonami-ui.model.json
```

### Sync procedure

Run these in a task worktree, never in the resident server's checkout (`osdk:compile` refuses to write there).

1. `pnpm osdk:vendor:check` shows which entries drifted. Upstream folders live under `YATAVERSE_OSDK_WORKSPACES` (default `~/github/workspaces`); on hosts without them the check reports the committed copy and skips.
2. `pnpm osdk:vendor <id>` copies upstream byte for byte and rewrites `PROVENANCE.json` with the new sha256.
3. `pnpm osdk:compile <id>` rebuilds `src/osdk/fixtures/<id>.model.json`. It needs `@osdk/maker`: run `pnpm install`, or, where installs are gated, point `YATAVERSE_OSDK_DEPS_FROM` at another checkout of this repository that has `node_modules` (read-only fallback, `scripts/osdk/deps-fallback.mts`).
4. `pnpm osdk:vendor:check` and `pnpm osdk:compile:check` must both pass, then run `pnpm test:osdk`. Tests that pin upstream content (for example the G7 case) must be updated in the same PR.

The pin is a content hash only: the upstream workspaces are not git repositories, so there is no upstream commit SHA to record. That is the fragile part of the procedure: drift is detected only on a host that has the upstream folders, and CI cannot see it. A move of the upstream sources into a repository with commits would let `PROVENANCE.json` pin a commit as well.
