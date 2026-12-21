# Unified @osdk/react SPA × Awai OS Tauri v3 (AWAI-4649)

`yataverse.com` and the Awai OS Yataverse app (`network.awai.yataverse`) ship
one shared React 19 + `@osdk/react` single-page application. The same
`web/src/spa/` source compiles to the Cloudflare Worker web SPA and to
`app/dist/` for Tauri v3. Design record:
`ontology/app-architecture/unified-spa-decision.mts`
(`yataverse.app.unified-osdk-spa-tauri`, winner
`a-unified-osdk-react-spa-shared-with-tauri`, 140/86/83,
`requiresOwner: false`).

## Route map (web and Tauri)

| Route | Surface | Notes |
|---|---|---|
| `/` | Static home | Server-rendered, `script-src 'none'` (L-2 contract). Unchanged. |
| `/app`, `/app/*` | Unified SPA shell | Enters the shared shell; defaults to Observatory on web and Drive on Tauri. |
| `/ontology/viewer` | ATG 3D Observatory (`ViewerApp`) | Preserves `?cid=`, `?mode=`, `?maxNodes=`. Worker serves the shared SPA html. |
| `/ontology/position-map`, `/ontology/position-map/:rid` | Position Map (`PositionMapViewerApp`) | RID from the last path segment. `?format=svg` and `?format=json` stay server-side. |
| `/ontology/workbench` | OSDK Workbench (`YataverseWorkbenchApp`) | Daicho / SQL / Actions / Metadata tabs. |
| `/drive` | Drive & Private (`DriveView`) | Encrypted Drive / WNFS / Private Ontology. Default home on Tauri. |
| `/ontology/graph`, `/ontology/v1/*` | APIs | Unchanged JSON/CBOR/SQL endpoints. |

Tab switching inside the shell uses `history.pushState` (history mode) or
`hashchange` (hash mode). No full-page reload occurs between Observatory,
Position Map, Workbench and Drive.

## Platform adapter boundary

`web/src/spa/platform-adapter.mts` exposes `YataversePlatformAdapter`.

| Field | web | tauri-android | tauri-desktop |
|---|---|---|---|
| `apiBaseUrl` | `''` (same-origin) | `https://yataverse.com` | `https://yataverse.com` |
| `routingMode` | `history` | `hash` | `hash` |
| `storage.hasNativeKeystore` | false | true | true |
| `storage.hasWnfsSync` / `hasPrivateOntology` | false | true | true |
| consent bridge | fail-closed deny | kotoba runtime broker compatible | kotoba runtime broker compatible |
| file bridge | unsupported (explicit) | Tauri IPC backed | Tauri IPC backed |

`detectPlatformAdapter()` is pure: it reads an injected env or
`window.__TAURI_INTERNALS__` / `__TAURI__`, the protocol and the user agent.
`validateApiBaseUrl()` is SSRF fail-closed (HTTPS only, no credentials, no
query/fragment, no private or loopback hosts, public FQDN required).
Consent denied means 0 network requests: the default bridge throws before
any fetch, and `DriveView` shows the gate state honestly.

## Code-sharing boundary

Shared source (one bundle): SPA shell and navigation, `@osdk/react` and
`@osdk/react-components` theme, ATG deck.gl surfaces (`ViewerApp`,
`PositionMapViewerApp`), the OSDK Workbench, `DriveView` UI, the pure
router and adapter, and domain contracts mirrored from `app/src/`
(`sync-contract.js`, `wnfs-sync.js`, `share-controls.js`,
`organization.mts`, `ontology-platform.mts`).

Platform-specific (never in the web bundle): Android Keystore and macOS
Keychain custody in `app/src-tauri/src/`, Tauri IPC (`drive_call`),
document/file providers, the `kotoba-client-runtime.js` consent broker,
WNFS workers and receipt trust pins. On the public web, `DriveView` shows
"Browser read-only mode — install the Awai OS Yataverse app for local
encrypted WNFS sync and Android Keystore" instead of faking encryption.

## CSP strategy

- Web `/`: `script-src 'none'` (unchanged L-2 contract).
- Web SPA (`/app`, viewer, position-map, workbench html):
  `default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; worker-src 'self'; connect-src 'self' https://yataverse.com;`
  `'unsafe-inline'` on `style-src` is required because
  `@osdk/react-components` and deck.gl inject runtime style elements;
  script execution stays `'self'` with zero `unsafe-eval` and zero CDN.
  `data:` on `img-src` covers inlined SVG icons and deck.gl textures.
- Tauri v3 (`app/src-tauri/tauri.conf.json`):
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; worker-src 'self'; connect-src https://yataverse.com ipc: http://ipc.localhost; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none';`
  The build script rewrites the CSP deterministically from the sync
  descriptor so it always matches the broker contract.

## Awai OS Android APK

```sh
cd app && npm run build            # shared SPA + WNFS/broker assets into app/dist/
npm run build:android              # tauri android build --apk --target aarch64
```

Identifier `network.awai.yataverse`, `frontendDist: ../dist`.
Rebuild the pinned `@awai/ui` vendor tree first when its sources change
(`npm --prefix app/vendor/awai-os/packages/awai-ui ci && npm --prefix app/vendor/awai-os/packages/awai-ui run build`).
Physical-device qualification is tracked separately; this build targets
Android OS (Awai OS / Cuttlefish `aarch64`) and never runs macOS GUI,
Keychain or TCC verification.

## Bundle economics

Before AWAI-4649 the Worker embedded three generated bundles
(`workbench` 2.38 MB, `viewer` 1.55 MB, `position-map` 1.66 MB of generated
`.mts` source). After AWAI-4649 one shared SPA bundle (`SPA_JS`/`SPA_CSS`)
serves every SPA route, and the legacy per-route asset URLs
(`/ontology/viewer/app.js` etc.) redirect to the same shared bundle, so
deck.gl and React ship once. `wrangler deploy --dry-run` reports the exact
before/after upload and gzip sizes.
