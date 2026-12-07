# Accepting a cloud-itonami ontology into the loopback OSDK server

Yataverse item 543 (Kanji #537). This procedure covers an app's `@osdk/maker` ontology joining the resident server on 21mbp (`127.0.0.1:8788`, see [`ops/launchd/README.md`](../ops/launchd/README.md)). Apps then connect with `@osdk/client` 2.95.0 `createClient`. It applies to the cloud-itonami shipping apps: `itonami-lib`, `app-itonami-browser`, `app-itonami-cloud-itonami-app`, `app-itonami-dougaka`, `app-itonami-mail-relay`, `app-itonami-torihiki`, `app-itonami-kaisha`, `app-itonami-kokyaku` and the others in the ladder. It also applies to Kanji workspace ontologies such as `kanji-itonami-p0-dapps`.

The tool is `pnpm osdk:accept` (`scripts/osdk/accept-ontology.mts`, checks in `src/osdk/acceptance.mts`). It is TypeScript only and runs with pnpm.

## Accepted so far

| Ontology apiName | RID | Source | Types | Links | Actions |
| --- | --- | --- | --- | --- | --- |
| `kanji-itonami-p0-dapps` | `ri.ontology.yataverse.ontology.kanji-itonami-p0-dapps` | workspace `kanji/itonami-p0-dapp-ontology/ontology.mts`, sha256 `43626879…e32ed4e` (maker IR equals the folder's `ontology.json`) | 16 | 21 (42 directed) | 6 |
| `itonami-torihiki` | `ri.ontology.yataverse.ontology.itonami-torihiki` | `cloud-itonami/app-itonami-torihiki@d0775a7d3f64f8707dd004224ab37b22cc2f78b1` `app/osdk/ontology.mts`, sha256 `78067cd6…7358da`, self-contained; no `ontology.json` upstream (maker IR sha256 `c721c509…17a8a8`). Resident profile: no object types, `preview-order-draft` validate-only | 2 | 0 | 1 |
| `itonami-browser` | `ri.ontology.yataverse.ontology.itonami-browser` | `cloud-itonami/app-itonami-browser@54626d9befea9a4921f47d82e15ca89e3f3a8e3c` (PR #27; re-pinned from `5edfc9c` via `9177077` by Yataverse item 630) `ontology/ontology.mts`, sha256 `e4b9ecca…a7931f`, self-contained (no closure); maker IR equals the source's `ontology.json` (sha256 `c878fce7…7054d4`) | 9 | 4 (8 directed) | 17 |
| `syachi` | `ri.ontology.yataverse.ontology.syachi` | `cloud-itonami/app-itonami-syachi@d87cb3e76afe8ade6cc8ec601050af5c277b99fd` (Draft PR #1, Yataverse items 593 and 761) `ontology/ontology.mts`, sha256 `62520c0c…2a92a4`, self-contained; maker IR equals the source's `ontology.json` (sha256 `f3dc8400…5e049d`, vendored beside it). Synthetic conformance only, see gaps 10 to 12 | 9 | 10 (20 directed) | 11 |

Action RIDs are `ri.actions.yataverse.action-type.<ontology>.<action>`.

- `kanji-itonami-p0-dapps`: `record-p0-evidence`, `record-osdk-maturity-assessment`, `register-semantic-operation`, `register-semantic-screen`, `update-app-track-maturity` and `record-p0-inference-action`.
- `syachi`: `create-worktree`, `modify-worktree`, `create-bot`, `create-work-item`, `modify-work-item`, `start-session`, `modify-session`, `post-message`, `create-automation`, `modify-automation` and `record-audit`. `test/osdk/syachi.test.mts` drives `objectSets/loadObjects`, `objectSets/aggregate`, `actionTypes` list and get, and `actions/{action}/apply` with `VALIDATE_ONLY` and `VALIDATE_AND_EXECUTE` over raw HTTP, then the same through `@osdk/client` 2.96.0 (`fetchPage`, `where`, `aggregate`, `$validateOnly`, `$returnEdits`, `fetchOne` readback), on an ephemeral loopback port with the synthetic rows in `test/osdk/fixtures/syachi-synthetic.json`.
- `itonami-browser`: `open-browser-tab`, `navigate-browser-tab`, `select-browser-tab`, `close-browser-tab`, `clear-navigation-history`, `toggle-browser-bookmark`, `set-site-permission`, `revoke-site-permission`, `decide-browser-download`, `search-kumade`, `queue-contribution-candidate`, `delete-contribution-candidate`, `attach-cdp-session`, `detach-cdp-session`, `import-browser-plugin`, `enable-browser-plugin` and `revoke-browser-plugin`. Each one adds an object of its target type (for example `attach-cdp-session` adds a `CdpSession`), keyed by `operationId`. Links: `BrowserTab` to many `NavigationEntry`, `DownloadRequest`, `CdpSession` and `BrowserPluginBinding` (reverse `tab`).

With `@osdk/client` 2.95.0 against an in-process server on a synthetic store, every one of the 23 actions passed both checks:
- `applyAction(params, { $validateOnly: true })` returned `VALID`, and the store's version and rows did not change.
- `applyAction(params, { $returnEdits: true })` returned `type: "edits"` with one added object (one modified object for `update-app-track-maturity`) and committed exactly once.

`test/osdk/acceptance.test.mts` repeats this on every run, together with a missing-parameter dry run that returns `INVALID` and writes nothing.

## Rules an incoming ontology must meet

| Check | Rule | On failure |
| --- | --- | --- |
| Pinned source | `--git <owner/repo>@<40-char sha>:<path>` is read with `gh api` (tree and blobs at that commit; nothing is cloned or written upstream). `--workspace <folder>` is read under `~/github/workspaces` | refused |
| Import closure | Relative imports are followed and vendored byte for byte, and a `.js` specifier falls back to the `.ts` file. Bare imports other than `@osdk/maker` (for example `node:fs` or a network client), imports that leave the repository, missing files and non-literal dynamic imports are refused. The definition runs inside maker at compile time, so it may not reach anything else | refused |
| apiName format | ontology `^[a-z][a-z0-9-]{0,62}$`, object types UpperCamelCase, properties lowerCamelCase, actions kebab-case | refused |
| Namespace | for `cloud-itonami/<repo>`, the apiName is the repo name without `app-` and starts with `itonami-` (`app-itonami-browser` → `itonami-browser`, `itonami-lib` → `itonami-lib`). `--prefix` sets a prefix for workspace sources | refused |
| apiName collision | the apiName is already registered (pass `--update` to refresh the same source), or the same source is already served under another apiName (its rows would split across two stores) | refused |
| IR schema | `ontology.objectTypes` / `actionTypes` exist. Each type has a single primary key and a title property. Every property and parameter type is one the server stores (`string`, `integer`, `short`, `byte`, `long`, `double`, `float`, `decimal`, `boolean`, `timestamp`, `date`, arrays of those, object references). Rules are `addObject`, `modifyObject` or `deleteObject`. The IR converts with `fromMakerIr` | refused |
| Same name in another ontology | object type or action apiNames that another registered ontology also uses. Each ontology has its own RID, so this is legal | warning |
| Unenforced constraints | `allowedValues` other than a closed `oneOf` list (for example a non-empty `range`). A closed `oneOf` list is enforced: a value outside it is `INVALID` with an `oneOf` constraint | warning |
| `ontology.json` beside the source | when present, it must equal what maker compiles now | warning |
| Resident profile | the registry entry's `resident` block lists what the resident server on 8788 serves: `objectTypes` (an allowlist) and `actions: { <apiName>: "validate-only" }`. Every name must exist in the model. A new `cloud-itonami` entry must have one (`--resident '<json>'`, code `resident-required`). Entries without one are served in full, as before. A validate-only action that takes an object reference to a hidden type is a warning | refused (warning for hidden references) |
| Smoke (a) full | an in-process server with synthetic rows and the `full` profile, driven by `@osdk/client` 2.95.0: list every object type, `$validateOnly` on every action (must be `VALID` and must not write), then `$returnEdits` on every action. An action with rules must return `edits` and commit; an action without rules (a preview) must return zero edits and leave the store unchanged | refused |
| Smoke (b) resident | when the entry has a resident profile: the same model on an in-process server with the `resident` profile. Each validate-only action must dry-run `VALID`; its `$returnEdits`, `VALIDATE_AND_EXECUTE` apply and `applyBatch` must be refused (`400 ActionNotPermitted`) and the store's counts, version and rows must not change. Every object type and action outside the profile must be 404. The report carries `residentProfile` and `residentSmoke` | refused |

## Procedure

Run the bot-execution gate before each step that writes or touches the service (`gate.mts admit ... --op edit-existing|test|process-spawn --record --lease`). Proceed only on exit 0, and close each step with `gate.mts receipt`.

### Resident profile

The resident server has one bearer token per start and no user or scope (AWAI-4003, Dev decision f7a48561). It may therefore carry only data cleared for sharing and previews without side effects. Creating or updating drafts, per-user data and anything that executes stay off it; those are tried only on throwaway servers with synthetic data and no outbound traffic.

```json
"resident": { "objectTypes": [], "actions": { "preview-order-draft": "validate-only" } }
```

- `scripts/osdk/serve.mts` (launchd and `pnpm osdk:start`) starts with `--profile resident` by default. Stage, smoke, tests and conformance start in-process servers with the `full` profile.
- Under `resident`, `projectResident` (`src/osdk/model.mts`) limits metadata, object reads, object sets (base, filter, union, searchAround; static and saved sets are refused) and subscriptions to the listed object types and the links whose two ends are listed. Anything else is `404`.
- A `validate-only` action answers only `options.mode: "VALIDATE_ONLY"`. Every other apply and every `applyBatch` is `400 ActionNotPermitted`, refused before validation, so nothing is planned or written.
- The store keeps the full model, so rows of hidden object types stay on disk untouched.
- `live` lists only the profile's object types, dry-runs only its actions, and reads back the hidden names as 404. It never applies anything to them.

### 1. Stage in a task worktree

```sh
pnpm install --frozen-lockfile
pnpm osdk:accept stage --id itonami-browser \
  --git cloud-itonami/app-itonami-browser@54626d9befea9a4921f47d82e15ca89e3f3a8e3c:ontology/ontology.mts --update \
  --display-name "Awai Browser" --description "…"
# a Kanji workspace source, refreshed in place:
pnpm osdk:accept stage --id kanji-itonami-p0-dapps --workspace kanji/itonami-p0-dapp-ontology --update
```

`stage` refuses to run in the resident checkout. Its scratch data goes to `.agent-output/accept/<id>/tmp` inside the worktree, never the system temp folder. It writes three things: `ontology/vendor/<id>/` (the closure plus `PROVENANCE.json` with the commit and each file's sha256), the `src/osdk/registry.json` entry (`vendored`, `entry`, `upstream`) and `src/osdk/fixtures/<id>.model.json`. If compile, validation or the smoke then fails, it puts all three back as they were and exits 2. The report is `.agent-output/accept/<id>/stage-report.json`. It holds the findings, apiName, RIDs and the result of each action. It never holds tokens or row values.

Then:

```sh
pnpm test && pnpm osdk:compile:check && pnpm osdk:vendor:check
```

Commit the three paths and open a PR. Do not merge it from this procedure.

### 2. Switch the resident service (separately approved)

This is the item 535 switchover. It happens only after the PR merges and only when no other item is mid-switch. Check the gate leases and the coordinator first. Never restart the service while another worker's switch is in flight.

```sh
cd ~/github/wt/yataverse/osdk-resident
git rev-parse HEAD                          # record: the rollback commit
pnpm osdk:backup                            # prints <data dir>-backups/<timestamp>; keep it
pnpm osdk:verify-backup -- --from <that dir>
git checkout --detach <merged main sha> && pnpm install --frozen-lockfile
ops/launchd/osdk-resident.sh unload && ops/launchd/osdk-resident.sh load
curl -s http://127.0.0.1:8788/healthz       # lists the new apiName with 0 objects
```

A newly registered ontology starts with an empty store. The other ontologies' stores are not touched.

### 3. Live smoke (read-only)

From any checkout that has the merged models:

```sh
pnpm osdk:accept live --id itonami-browser
```

It refuses if 8788 does not serve the apiName. It runs these steps:
1. Takes an `osdk:backup` of every ontology the server holds (`<data dir>-backups/<timestamp>-accept-<id>`).
2. Lists every object type with `@osdk/client` 2.95.0, using the token from the Keychain.
3. Dry-runs every action with `$validateOnly`.
4. Checks that `/healthz` reports the same object count and version for the ontology before and after.

It never uses `$returnEdits` and never writes. On an empty store, a modify action's dry run is `INVALID`, because its object parameter cannot resolve. That is reported as a warning. A dry run that changes the store is an error. The report lists the backup and the restore commands.

### 4. Rollback

- **Registration.** Move the resident checkout back to the recorded commit, then run `ops/launchd/osdk-resident.sh unload && ops/launchd/osdk-resident.sh load`. The new ontology's store directory stays on disk, unused.
- **Data.**

  ```sh
  ops/launchd/osdk-resident.sh unload
  pnpm osdk:restore -- --from <backup dir> --replace   # moves the current dir aside as <id>.pre-restore-<ts>, never deletes
  ops/launchd/osdk-resident.sh load
  ```

- **Stage.** This is automatic on failure. After a successful stage, use `git checkout -- src/osdk/registry.json` and remove `ontology/vendor/<id>` and `src/osdk/fixtures/<id>.model.json`.

## Client

```ts
import { createClient } from "@osdk/client"; // 2.95.0
const client = createClient("http://127.0.0.1:8788", "ri.ontology.yataverse.ontology.itonami-browser", async () => token);
await client({ type: "action", apiName: "close-browser-tab" } as any)
  .applyAction({ operationId: crypto.randomUUID(), tabId: 3 }, { $validateOnly: true });
```

Read the token from the Keychain (`security find-generic-password -s yataverse-osdk-loopback -a 127.0.0.1:8788 -w`). Never write it to disk or to a log.

## Spec gaps found

1. **`itonami-browser` primary keys are not auto-generated.** Fixed upstream at `9177077` (Yataverse item 630): every action now declares `operationId` as a required `userInput` key, and a dry run without it is `INVALID`.
2. **`allowedValues` are not enforced.** Fixed in this server (Yataverse item 630): a closed `oneOf` list is now carried into the model (`allowedValues`) and checked by `validateAction`. A value outside `set-site-permission.decision`, `revoke-site-permission.kind` or `delete-contribution-candidate.scope` is `INVALID` (`evaluatedConstraints[0].type` `oneOf`) and writes nothing. Other non-empty constraints still raise the acceptance warning.
3. **Display names collide in `itonami-browser`.** Fixed upstream at `9177077`: each property gets a fresh type object, and `operationId` reads "Operation ID".
4. **The p0 apiName was renamed.**
   - PR #132 registered the same Kanji source as `itonami-p0-dapp`. Kanji #537 names it `kanji-itonami-p0-dapps`, and one source must have one apiName, so this change renames the entry and its vendored folder.
   - `shared/itonami-osdk-react-kit` still defaults to `DEFAULT_ITONAMI_ONTOLOGY_RID = "ri.ontology.yataverse.ontology.itonami-p0-dapp"`. So the registry entry carries `"aliases": ["itonami-p0-dapp"]`, and the server resolves that apiName and RID to the same store. `GET /api/v2/ontologies` lists only the canonical name.
   - No store exists under either name yet, because the resident service has not switched. The kit default should move to the new RID, and the alias can then be dropped.
5. **`itonami-ui` drift (resolved).** The itonami-ui upstream moved to factory functions for property specs (#132 G7). It is re-vendored and recompiled, and `pnpm osdk:vendor:check` matches. See [Spec Gap #6](osdk-react-spec-gaps.md#spec-gap-6-itonami-upstream-drift-re-vendored).
6. **Live dry runs of modify actions.** On an empty store, `update-app-track-maturity` cannot validate until a `CloudItonamiAppTrack` exists. No action in the source creates one (#132 G10).
7. **`itonami-browser`'s host adapter rejected this server's RIDs.** Fixed upstream at `9177077`: `ontology/osdk-client.mts` now accepts `ri.ontology.yataverse.ontology.itonami-browser` as well as `ri.ontology.main.ontology.*`.
8. **`itonami-browser` dropped `BrowserActionRequest` (breaking against #134).** Up to `9177077`, every action created a `BrowserActionRequest` envelope. At `54626d9` that object type is gone, and each action adds an object of its target type instead. No action apiName was removed or renamed; the 12 existing ones keep their apiNames and RIDs, and 5 are new. A client that reads `BrowserActionRequest` breaks. The resident server has not switched to any `itonami-browser` model yet (item 535), so no stored row is lost. If one had switched, its `BrowserActionRequest` rows would stay on disk, unserved.
9. **`importClosure` read string data as imports.** `["browser.plugin.import", "import-browser-plugin"]` in the `54626d9` action table was read as `import ", "`. `moduleSpecifiers` now masks string and template literals and skips member names such as `plugin.import` before matching.
10. **`syachi` apiName is outside the cloud-itonami namespace.** The rule expects `itonami-syachi` for `cloud-itonami/app-itonami-syachi`, but the app pins `ri.ontology.yataverse.ontology.syachi` (`DEFAULT_SYACHI_ONTOLOGY_RID`). The entry was vendored by hand at the pinned commit, so `pnpm osdk:accept stage` cannot refresh it until the app or the rule changes. `pnpm osdk:vendor:check` still verifies the copy against `PROVENANCE.json`.
11. **`syachi` create actions did not mark their primary key required (resolved).** At `5208041` every action parameter was optional in the maker IR, the keys too, so `GET actionTypes/<action>` reported `required: false` even though the server refused a create without its key. Upstream fixed this at `d87cb3e`: all seven create actions (`itemId`, `botId`, `worktreeId`, `sessionId`, `messageId`, `automationId`, `auditId`) now carry `parameterConfiguration` with `required: true`, and the metadata says so. `test/osdk/syachi.test.mts` checks the flag for every create action and that a missing or wrongly typed `itemId` is `INVALID` in both `VALIDATE_ONLY` and `VALIDATE_AND_EXECUTE` with no edits and no new object.
12. **`syachi` holds free text that may be personal data (AWAI-4003 v0.2).** `SyachiMessage.body` and `senderName`, `SyachiSession.lastPrompt` and `lastReply`, `SyachiAuditRecord.actorName` and `summary`, `SyachiWorkItem.needsYouQuestion`, and the host paths `rootPath`, `path` and `homePath` are plaintext properties. The Syachi host writes them to `127.0.0.1:8788` by default. The 8788 store may hold only synthetic conformance data and non-PII sealed metadata, so the resident switch for `syachi` waits until these fields are sealed or kept on the client. Until then `syachi` runs only on an isolated loopback port with synthetic rows. Its registry entry carries the empty resident profile `{ "objectTypes": [], "actions": {} }`, which main's rule requires of a new cloud-itonami entry, so a resident (`--profile resident`) server answers `404` for every Syachi object type and action.

## Torihiki (`itonami-torihiki`, Yataverse items 756 and 757)

- Pinned at `cloud-itonami/app-itonami-torihiki@d0775a7d3f64f8707dd004224ab37b22cc2f78b1`. The entry `app/osdk/ontology.mts` (sha256 `78067cd66680e5a13cae62686b75661bc53f1c39d6f0721da3524e13ad7358da`) imports only `@osdk/maker`.
- The operation map is Torihiki's `app/osdk/operations.mts` at the same commit (sha256 `ca6a692651ffa5532254f6a15a415350f3e891a648d97681d5b31892d3218a6e`). Stage reads it as text (`--operation-map`): `previewOp` → `preview-order-draft`, effect `read`, mode `validate-only`. Yataverse does not keep its own copy of the map.
- Object types `OrderDraft` (PK `draftId`) and `Position` (PK `positionId`); one action, `preview-order-draft`, an `addObject OrderDraft` rule with `draftId`, `side` and `quantity` all required. `side` is a closed `oneOf` (`buy`, `sell`) and is enforced. The `draftId` regex and the `quantity` range (1–1000) are declared but not enforced by this server (warnings).
- Maker 0.94.0 refuses an action without rules, so the preview keeps its `addObject` rule. The resident profile is what keeps it side-effect free: `objectTypes: []` (`OrderDraft` and `Position` are per-user data and are 404 on 8788) and `preview-order-draft: validate-only`.
- Order submission, draft create/update and positions are not on the resident server. They wait for Dev's shared authorization contract (an authenticated user or delegate, with scope bound to the operation and account).
