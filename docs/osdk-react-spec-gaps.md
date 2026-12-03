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
| G1 | Interface types | `useOsdkObjects` / `ObjectTable` over an interface, `FilterList` on an interface | `GET interfaceTypes/Reviewable`; `POST objectSets/loadObjects {"objectSet":{"type":"interfaceBase","interfaceType":"Reviewable"}}` | 404 `RouteNotFound`; 400 `UnsupportedObjectSetType`. `GET interfaceTypes` lists none. The maker sources define no interfaces |
| G2 | Query types (Functions) | `useOsdkFunction`, `useOsdkFunctions`, `ObjectTable` function-backed columns (`useFunctionColumnsData`) | `POST queries/anyQuery/execute`; `GET queryTypes` | 404; empty list |
| G3 | Attachments and media | `DocumentViewer`, `PdfViewer`, `ImageViewer`, `VideoViewer`, `SpreadsheetViewer`, `EmailViewer`, `XmlViewer`, `MarkdownViewer` fed from object properties; attachment parameters in `ActionForm` | `POST /api/v2/ontologies/attachments/upload`; `GET objects/ItonamiReviewItem/r1/attachments/summary`; `GET objects/ItonamiReviewItem/r1/media/summary/content`; `GET /api/v2/mediasets/x/items/y` | 404 for all four. No property type `attachment` / `mediaReference` is modelled. The viewers still work with a caller-supplied URL or `Blob` |
| G4 | Derived properties | `ObjectTable` `withProperties` and derived columns | `POST objectSets/loadObjects {"objectSet":{"type":"withProperties",...}}` | 400 `UnsupportedObjectSetType` |
| G5 | Time-bucketed aggregation and `interval` filters | `FilterList` `TIMELINE` and date histograms (`groupBy duration`); full-text `interval` filters | `POST objectSets/aggregate` with `groupBy [{"type":"duration",...}]`; a `where {"type":"interval"}` | 400 `UnsupportedGroupByType`; 400 `UnsupportedFilterType`. `LISTOGRAM`, `DATE_RANGE` and `NUMBER_RANGE` (`exact`, `fixedWidth`, `ranges`, `gte`/`lte`) work |
| G6 | Link subscriptions | `useLinks({ streamUpdates: true })` | WebSocket `ontologySubscriptions/ontologies/itonami-ui/linkTypeSubscriptions` | 404 on upgrade. Object-set subscriptions work |
| G7 | Property display names | `ObjectTable` column headers and `ActionForm` field labels repeat one name | `GET objectTypes/ItonamiReviewItem/fullMetadata` → `summary.displayName == "ScreenId"`, `recordedAt.displayName == "UpdatedAt"` | Upstream source issue, in every registered ontology. The sources share one `const string = { type: "string" }` object across properties, and `@osdk/maker` writes the first property's display name onto that shared object. Fix it upstream: use a fresh object per property, or set `displayName`. Then re-run `pnpm osdk:vendor <id>` and `pnpm osdk:compile <id>` |
| G8 | Actions from browsers on the public Worker | A React page calling `https://yataverse.com/api/v2/ontologies/.../actions/{a}/apply` | `OPTIONS` with an allowed `Origin` on `/yataverse/actions/importCar/apply` | 403 `BrowserActionNotAllowed`, kept on purpose since AWAI-4238. Browser Actions go to the loopback server. The Worker serves only its configured snapshot and Android ontologies, not the loopback registry |
| G9 | Not verified yet | `ActionForm` object-reference pickers (modify actions select `objectToModifyParameter`), `ObjectTable` inline editing, `useOsdkAggregation` with multiple metrics in components, `@osdk/react-devtools`, `@osdk/widget.client-react` | n/a | No test drives these components yet. The underlying endpoints (`loadObjects`, `apply`, `aggregate`) are covered |
| G10 | Ontology-level gaps in the two new sources (no server change needed) | Some UI flows have nothing to call | `pnpm osdk:conformance` → `docs/osdk-conformance.md` | Neither ontology has delete actions or submission criteria, so a "reject" path exists only for a missing or duplicate primary key. `kanji-itonami-p0-dapps` can modify `CloudItonamiAppTrack` (`update-app-track-maturity`), but no action creates one, so the UI cannot create the first track. Add these upstream if the UI needs them |

## Browser access (CORS)

Both the loopback server and the Worker route accept exactly these origins: `http://127.0.0.1[:port]`, `http://localhost[:port]`, `tauri://localhost` and `http://tauri.localhost`. The Worker also accepts its configured `FOUNDRY_BROWSER_ORIGIN`. Never `*`, `null` or `https://localhost`. Preflights advertise `GET, POST` and `Authorization, Content-Type, Fetch-User-Agent`. `Fetch-User-Agent` is on the list because `@osdk/client` sends it on every request, and the components add their names to it. Without it, every preflight from the real client fails. See [osdk-loopback-server.md](osdk-loopback-server.md#browser-access-cors).

## Ontologies for React UIs

- `kanji-itonami-p0-dapps` (RID `ri.ontology.yataverse.ontology.kanji-itonami-p0-dapps`; the alias RID `ri.ontology.yataverse.ontology.itonami-p0-dapp` reaches the same store) has 16 object types, 42 directed links and 6 actions. It is the kit's default `DEFAULT_ITONAMI_ONTOLOGY_RID`.
- `itonami-ui` (RID `ri.ontology.yataverse.ontology.itonami-ui`) holds the OSDK React kit's `ItonamiAppScreen` and `ItonamiReviewItem` types, with `create-review-item` and `modify-review-item`.

Both are committed, byte-for-byte copies under `ontology/vendor/<id>/`, and `PROVENANCE.json` records each copy's SHA-256. CI builds them without any other workspace. `pnpm osdk:vendor:check` reports drift from the upstream workspaces on hosts that have them.
