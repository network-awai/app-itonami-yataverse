// AWAI-4649: unified shared @osdk/react SPA x Tauri v3 contracts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  detectPlatformAdapter,
  detectPlatformKind,
  validateApiBaseUrl,
  readApiBaseUrl,
} from '../web/src/spa/platform-adapter.mts';
import { parseSpaRoute, formatSpaRoute, routeForTab } from '../web/src/spa/router.mts';
import {
  unifiedSpaDesignDecision,
  recomputeUnifiedSpaDesignDecision,
  UNIFIED_SPA_DECISION_ID,
  UNIFIED_SPA_OPTION_A,
} from '../ontology/app-architecture/unified-spa-decision.mts';
import { POSITION_MAP_CRITERIA_POLICY_BLOB, POSITION_MAP_CRITERIA_POLICY_SHA256 } from '../ontology/position-map/position-map.mts';

const read = (rel: string) => fs.readFileSync(path.resolve(rel), 'utf8');

test('platform-adapter: detects web, tauri-android and tauri-desktop deterministically', () => {
  assert.equal(detectPlatformKind({ protocol: 'https:', hostname: 'yataverse.com', userAgent: 'Mozilla Chrome' }), 'web');
  assert.equal(detectPlatformKind({ protocol: 'http:', hostname: 'tauri.localhost', hasTauriInternals: true, userAgent: 'Android 16' }), 'tauri-android');
  assert.equal(detectPlatformKind({ protocol: 'tauri:', hostname: 'localhost', hasTauriInternals: true, userAgent: 'Macintosh' }), 'tauri-desktop');
  const web = detectPlatformAdapter({ protocol: 'https:', hostname: 'yataverse.com', userAgent: 'Chrome' });
  assert.equal(web.kind, 'web');
  assert.equal(web.apiBaseUrl, '');
  assert.equal(web.routingMode, 'history');
  assert.equal(web.storage.hasNativeKeystore, false);
  assert.equal(web.storage.hasWnfsSync, false);
  const android = detectPlatformAdapter({ protocol: 'http:', hostname: 'tauri.localhost', hasTauriInternals: true, userAgent: 'Android 16' });
  assert.equal(android.kind, 'tauri-android');
  assert.equal(android.apiBaseUrl, 'https://yataverse.com');
  assert.equal(android.routingMode, 'hash');
  assert.equal(android.storage.hasNativeKeystore, true);
  assert.equal(android.storage.hasWnfsSync, true);
  assert.equal(readApiBaseUrl(android, '/ontology/graph'), 'https://yataverse.com/ontology/graph');
  const desktop = detectPlatformAdapter({ protocol: 'tauri:', hostname: 'localhost', hasTauriCore: true, userAgent: 'Windows' });
  assert.equal(desktop.kind, 'tauri-desktop');
  assert.equal(desktop.label.includes('Desktop'), true);
});

test('platform-adapter: SSRF-blocks non-HTTPS and private apiBaseUrl values fail-closed', () => {
  assert.equal(validateApiBaseUrl(''), '');
  assert.equal(validateApiBaseUrl('https://yataverse.com/'), 'https://yataverse.com');
  for (const bad of [
    'http://yataverse.com',
    'https://10.0.0.5',
    'https://192.168.1.20',
    'https://127.0.0.1',
    'https://172.16.0.9',
    'https://user:pass@yataverse.com',
    'https://yataverse.com/?token=1',
    'https://localhost',
    'https://169.254.169.254',
    'not-a-url',
  ]) {
    assert.throws(() => validateApiBaseUrl(bad), undefined, bad);
  }
  assert.throws(() => detectPlatformAdapter({ protocol: 'tauri:', hostname: 'localhost', hasTauriInternals: true }, 'http://10.0.0.1'));
});

test('platform-adapter: consent-denied makes 0 network calls and files fail honestly', async () => {
  let fetches = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => { fetches += 1; return new Response('x'); }) as typeof fetch;
  try {
    const adapter = detectPlatformAdapter({ protocol: 'https:', hostname: 'yataverse.com', userAgent: 'Chrome' });
    assert.equal(adapter.files.supported, false);
    await assert.rejects(() => adapter.files.pickFile(), /not supported/);
    await assert.rejects(() => adapter.files.saveFile('x.txt', new Uint8Array([1])), /not supported/);
    assert.equal(await adapter.consent.requestConsent('yataverse.store'), false);
    await assert.rejects(() => adapter.consent.fetchWithConsent('https://yataverse.com/ontology/graph'), /consent denied/);
    assert.equal(fetches, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test('router: round-trips every SPA route in history mode preserving viewer query params', () => {
  const cases: [string, string, string][] = [
    ['/app', 'history', '/ontology/map'],
    ['/ontology/map', 'history', '/ontology/map'],
    ['/map', 'history', '/ontology/map'],
    ['/ontology/viewer?cid=bafyabc&mode=adelic-shells&maxNodes=32', 'history', '/ontology/viewer'],
    ['/ontology/position-map/ri.ontology.yataverse.position-map.oac-six-ways', 'history', '/ontology/position-map/ri.ontology.yataverse.position-map.oac-six-ways'],
    ['/ontology/workbench', 'history', '/ontology/workbench'],
    ['/drive', 'history', '/drive'],
  ];
  for (const [input, mode, expectedPath] of cases) {
    const parsed = parseSpaRoute(input, mode as 'history');
    assert.equal(parsed.path, expectedPath, input);
    assert.equal(formatSpaRoute(parsed, mode as 'history'), expectedPath + parsed.search);
  }
  const viewer = parseSpaRoute('/ontology/viewer?cid=bafyabc&mode=adelic-shells&maxNodes=32', 'history');
  assert.equal(viewer.id, 'observatory');
  assert.match(viewer.search, /cid=bafyabc/);
  assert.match(viewer.search, /mode=adelic-shells/);
  const rid = parseSpaRoute('https://yataverse.com/ontology/position-map/ri.ontology.yataverse.position-map.oac-six-ways', 'history');
  assert.equal(rid.rid, 'ri.ontology.yataverse.position-map.oac-six-ways');
});

test('router: hash mode (Tauri) defaults /app to Drive and round-trips deep links', () => {
  assert.deepEqual(parseSpaRoute('/app', 'hash', true), { id: 'drive', path: '/drive', search: '' });
  assert.deepEqual(parseSpaRoute('#/app', 'hash', true), { id: 'drive', path: '/drive', search: '' });
  const deep = parseSpaRoute('#/ontology/viewer?cid=bafyabc&mode=layered-tensor', 'hash', true);
  assert.equal(deep.id, 'observatory');
  assert.equal(formatSpaRoute(deep, 'hash'), '#/ontology/viewer?cid=bafyabc&mode=layered-tensor');
  assert.equal(formatSpaRoute('/drive', 'hash'), '#/drive');
  assert.equal(formatSpaRoute('/drive', 'history'), '/drive');
  assert.equal(routeForTab('drive'), '/drive');
  assert.equal(routeForTab('workbench'), '/ontology/workbench');
});

test('router: unknown routes and invalid RIDs fail safe to the platform default', () => {
  assert.equal(parseSpaRoute('/definitely-not-a-route', 'history').id, 'earth-map');
  assert.equal(parseSpaRoute('/definitely-not-a-route', 'hash', true).id, 'drive');
  const badRid = parseSpaRoute('/ontology/position-map/bafyreiaeuorhqpwue6kob7vofskgcillcu5zjmhu4fhxgqwz6jwuvgmjsu', 'history');
  assert.equal(badRid.id, 'position-map');
  assert.equal(badRid.path, '/ontology/position-map');
  assert.equal(badRid.rid, undefined);
});

test('DesignDecision: yataverse.app.unified-osdk-spa-tauri recomputes with pinned policy and digest', () => {
  const decision = unifiedSpaDesignDecision;
  assert.equal(decision.decisionId, UNIFIED_SPA_DECISION_ID);
  assert.equal(decision.decisionId, 'yataverse.app.unified-osdk-spa-tauri');
  assert.equal(decision.scope, 'codex:AWAI-4649');
  assert.equal(decision.policyRef.blobSha, POSITION_MAP_CRITERIA_POLICY_BLOB);
  assert.equal(decision.policyRef.sha256, POSITION_MAP_CRITERIA_POLICY_SHA256);
  assert.equal(decision.chosenOptionId, UNIFIED_SPA_OPTION_A);
  assert.equal(decision.requiresOwner, false);
  assert.equal(decision.outcome, 'agent-executes');
  assert.match(decision.inputsDigest, /^[0-9a-f]{64}$/);
  const recomputed = recomputeUnifiedSpaDesignDecision(decision);
  assert.deepEqual(recomputed.totals, decision.totals);
  assert.equal(recomputed.winner, UNIFIED_SPA_OPTION_A);
  assert.equal(recomputed.requiresOwner, false);
  assert.equal(recomputed.inputsDigest, decision.inputsDigest);
  const totals = new Map(decision.totals.map((t) => [t.optionId, t.total]));
  assert.ok((totals.get(UNIFIED_SPA_OPTION_A) ?? 0) > (totals.get('b-keep-separate-mpa-and-vanilla-tauri') ?? 0));
  assert.ok((totals.get(UNIFIED_SPA_OPTION_A) ?? 0) > (totals.get('c-tauri-remote-webview-wrapper') ?? 0));
});

test('shared build check: one SPA bundle shape, no node imports, no innerHTML, no secrets in spa sources', () => {
  const spaFiles = [
    'web/src/spa/platform-adapter.mts',
    'web/src/spa/router.mts',
    'web/src/spa/YataverseSpaApp.tsx',
    'web/src/spa/DriveView.tsx',
    'web/src/spa/main.tsx',
    'web/scripts/build.mts',
    'app/scripts/build.mts',
    'worker/src/ontology.mts',
  ];
  for (const rel of spaFiles) assert.ok(fs.existsSync(path.resolve(rel)), rel);
  const spaSource = spaFiles.slice(0, 5).map(read).join('\n');
  assert.ok(!/from\s+['"]node:/.test(spaSource), 'spa sources must not import node:* ');
  assert.ok(!spaSource.includes('dangerouslySetInnerHTML'));
  assert.ok(!/\\u[0-9a-fA-F]{4}/.test(spaSource.replaceAll('http://www.w3.org/2000/svg', '')));
  assert.ok(!/(BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY|sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})/.test(spaSource));
  assert.match(spaSource, /OsdkThemeProvider/);
  assert.match(spaSource, /ViewerApp/);
  assert.match(spaSource, /PositionMapViewerApp/);
  assert.match(spaSource, /YataverseWorkbenchApp/);
  const buildScript = read('web/scripts/build.mts');
  assert.match(buildScript, /spa-assets\.generated\.mts/);
  assert.match(buildScript, /SPA_JS/);
  const appBuild = read('app/scripts/build.mts');
  assert.match(appBuild, /web\/src\/spa|spa\/main/);
  const generated = read('web/generated/spa-assets.generated.mts');
  assert.match(generated, /export const SPA_HTML/);
  assert.match(generated, /export const SPA_JS/);
  assert.match(generated, /export const SPA_CSS/);
  // Bundled React may contain the identifier string; our sources must not call it (checked above).
  assert.ok(generated.length > 1000);
});

test('worker surfaces: shared SPA shell serves viewer, position-map, workbench and /app with strict CSP', async () => {
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const { createDefaultOntologySnapshot } = await import('../src/ontology-viz.mts');
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const env = { ...ENV, ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };
  for (const p of ['/app', '/ontology/viewer', '/ontology/position-map', '/ontology/workbench']) {
    const res = await handle(new Request('https://yataverse.com' + p, { headers: { accept: 'text/html' } }), env, deps);
    assert.equal(res.status, 200, p);
    const body = await res.text();
    assert.match(body, /yataverse-spa-root|yataverse-viewer-root/, p);
    assert.match(body, /\/app\/app\.js|\/ontology\/viewer\/app\.js|app\.js/, p);
    const csp = res.headers.get('content-security-policy') ?? '';
    assert.match(csp, /script-src 'self'/, p);
    assert.doesNotMatch(csp, /unsafe-eval/, p);
  }
  const js = await handle(new Request('https://yataverse.com/app/app.js'), env, deps);
  assert.equal(js.status, 200);
  const jsBody = await js.text();
  assert.ok(jsBody.length > 1000);
  assert.match(jsBody, /Observatory|Workbench|Drive/);
  const root = await handle(new Request('https://yataverse.com/'), env, deps);
  assert.match(root.headers.get('content-security-policy') ?? '', /script-src 'none'/);
});
