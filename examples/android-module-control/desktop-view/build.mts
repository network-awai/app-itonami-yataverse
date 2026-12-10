import * as fs from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { generateClientSdkVersionTwoPointZero, type WireOntologyDefinition } from '@osdk/generator';
import { model, startModuleControl } from '../server.mts';

const output = resolve(process.argv[2] || '.agent-output/awai-desktop-view');
await fs.mkdir(output, { recursive: true });
const workspace = await fs.mkdtemp(join(output, 'build-'));
const token = randomBytes(32).toString('base64url');
const server = await startModuleControl(token);
try {
  const api = new URL(`/api/v2/ontologies/${model.rid}/`, server.url);
  async function capture(path: string, objectType?: string) {
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const response = await fetch(new URL(path, api), objectType ? {
      method: 'POST', headers, body: JSON.stringify({ objectSet: { type: 'base', objectType }, pageSize: 100 }),
    } : { headers });
    if (!response.ok) throw new Error(`OSDK readback failed: ${path} (${response.status})`);
    return response.json();
  }
  const metadata: WireOntologyDefinition = { ...await capture('fullMetadata'), actionTypesFullMetadata: {} };
  const names = ['AndroidDesktopSurface', 'AndroidLauncherRegistration', 'AndroidDesktopAcceptanceTarget', 'AndroidDesktopReferenceMapping', 'AndroidDesktopDesignToken', 'AndroidDesktopDesignComponent', 'AndroidNativeDesignBinding', 'AndroidPreviewSetupStep', 'AndroidPreviewNavigationPolicy', 'AndroidThemeChoice', 'AndroidInitialAppUxSurface', 'AndroidInitialAppUxMetric', 'AndroidInitialAppUxObservation'];
  const objects = Object.fromEntries(await Promise.all(names.map(async name => {
    const page = await capture('objectSets/loadObjects', name);
    if (page.nextPageToken || page.data.length !== server.stores.get(model.id)!.all(name).length) {
      throw new Error(`Incomplete OSDK readback for ${name}`);
    }
    return [name, page];
  })));
  const sdk = join(workspace, 'sdk');
  const archive = join(workspace, 'archive.json');
  await generateClientSdkVersionTwoPointZero(metadata, model.id, fs, sdk, 'module');
  await fs.writeFile(archive, JSON.stringify({ ontology: metadata.ontology, objectTypes: metadata.objectTypes, objects, revision: model.source?.sha256 }));
  const { outputFiles } = await build({
    entryPoints: [join(import.meta.dirname, 'view.tsx')],
    alias: { '@awai/desktop-sdk': join(sdk, 'index.ts'), '@yataverse/snapshot-data': archive },
    bundle: true, platform: 'browser', format: 'iife', target: 'es2022', jsx: 'automatic',
    nodePaths: process.env.NODE_PATH?.split(':').filter(Boolean),
    define: { 'process.env.NODE_ENV': '"production"' }, minify: true, write: false,
  });
  const sourceCss = await fs.readFile(join(import.meta.dirname, 'view.css'), 'utf8');
  const logo = await fs.readFile(join(import.meta.dirname, 'awai-logo.png'));
  type Token = { tokenId: string; cssVariable: string; value: string; darkValue: string; hiruValue: string };
  const tokens: Token[] = objects.AndroidDesktopDesignToken.data;
  const validValue = /^(?:#[a-f0-9]{6}|(?:[0-9]*[.])?[0-9]+(?:rem|px)?)$/;
  const tokenIds = new Set(tokens.map(item => item.tokenId));
  if (tokenIds.size !== tokens.length) throw new Error('Duplicate desktop design tokens');
  for (const { tokenId, cssVariable, value, darkValue, hiruValue } of tokens) {
    const valid = tokenId === 'font-family' ? /^(?:"[A-Za-z ]+", )+(?:[a-z-]+, )*[a-z-]+$/.test(value) : validValue.test(value);
    if (!/^[a-z][a-z0-9-]*$/.test(tokenId) || cssVariable !== `--${tokenId}` ||
        !valid || [darkValue, hiruValue].some(item => item && !validValue.test(item))) {
      throw new Error(`Invalid desktop design token: ${tokenId}`);
    }
  }
  const declarations = (mode: 'value' | 'darkValue' | 'hiruValue') => tokens.filter(item => item[mode])
    .map(item => `${item.cssVariable}:${item[mode]};`).join('');
  const css = sourceCss.replace(/__([a-z-]+)__/g, (_, id) => {
    const token = tokens.find(item => item.tokenId === id);
    if (!token) throw new Error(`Missing breakpoint token: ${id}`);
    return token.value;
  });
  for (const [, id] of css.matchAll(/var\(--([a-z0-9-]+)\)/g)) {
    if (!tokenIds.has(id)) throw new Error(`Unknown CSS token: ${id}`);
  }
  const theme = `:root{${declarations('value')}}
@media (prefers-color-scheme: dark){:root:not([data-theme]){${declarations('darkValue')}}}
:root[data-theme="hiru"]{${declarations('hiruValue')}}
:root[data-theme="yoru"]{${declarations('darkValue')}}`;
  const script = outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const html = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; img-src data:">
<meta name="color-scheme" content="light dark">
<script>try { const value = localStorage.getItem('awai-preview-theme'); if (['asa', 'hiru', 'yoru'].includes(value)) { document.documentElement.dataset.theme = value; document.querySelector('meta[name="color-scheme"]').content = value === 'yoru' ? 'dark' : 'light'; } } catch {}</script>
<title>Awai Desktop — プレビュー</title><style>${theme}
${css}</style></head>
<body><template id="brand-asset"><img class="mark" alt="" src="data:image/png;base64,${logo.toString('base64')}"></template><div id="app"></div><noscript>この画面を操作するには JavaScript が必要です。</noscript><script>${script}</script></body></html>`;
  await fs.writeFile(join(output, 'index.html'), html);
  console.log(join(output, 'index.html'));
} finally {
  await server.close();
}
