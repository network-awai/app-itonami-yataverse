import * as fs from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { generateClientSdkVersionTwoPointZero, type WireOntologyDefinition } from '@osdk/generator';
import type { OntologyModel } from '../../src/osdk/model.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { OntologyStore } from '../../src/osdk/store.mts';
import { createCatalog, revision } from './catalog.mts';

const model: OntologyModel = JSON.parse(await fs.readFile(join(import.meta.dirname, 'yataverse-architecture.model.json'), 'utf8'));
const rows = createCatalog();
const output = resolve(process.argv[2] || '.agent-output/yataverse-architecture');
await fs.mkdir(output, { recursive: true });
const workspace = await fs.mkdtemp(join(output, 'build-'));
const storeDir = join(workspace, 'store');
const store = new OntologyStore(model, storeDir);
store.replaceAll(rows);
if (store.count() !== Object.values(rows).flat().length) throw new Error('Duplicate catalog keys');
for (const link of model.links.filter(link => link.cardinality === 'ONE')) {
  for (const row of store.all(link.sourceType)) {
    const id = row[link.sourceKey];
    if (typeof id !== 'string' || !store.get(link.targetType, id)) {
      throw new Error(`Invalid link ${link.sourceType}.${link.sourceKey}`);
    }
  }
}

const token = randomBytes(32).toString('base64url');
const server = await startOsdkServer({ models: [model], dataDir: storeDir, token, seed: false });
try {
  const api = new URL(`/api/v2/ontologies/${model.rid}/`, server.url);
  async function capture(path: string, objectType?: string) {
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const response = await fetch(new URL(path, api), objectType ? {
      method: 'POST', headers, body: JSON.stringify({ objectSet: { type: 'base', objectType }, pageSize: 100 }),
    } : { headers });
    if (!response.ok) throw new Error(`Catalog read failed for ${path} (${response.status})`);
    return response.json();
  }
  const metadata: WireOntologyDefinition = {
    ...await capture('fullMetadata'),
    actionTypesFullMetadata: {},
  };
  const objects = Object.fromEntries(await Promise.all(Object.keys(model.objectTypes).map(async name => {
    const page = await capture('objectSets/loadObjects', name);
    if (page.nextPageToken || page.data.length !== store.all(name).length) {
      throw new Error(`Incomplete catalog page for ${name}`);
    }
    return [name, page];
  })));
  const sdk = join(workspace, 'sdk');
  const archive = join(workspace, 'archive.json');
  await generateClientSdkVersionTwoPointZero(metadata, 'yataverse-architecture', fs, sdk, 'module');
  await fs.writeFile(archive, JSON.stringify({ ontology: metadata.ontology, objectTypes: metadata.objectTypes, objects, revision }));
  const { outputFiles } = await build({
    entryPoints: [join(import.meta.dirname, 'dashboard.tsx')],
    alias: { '@yataverse/architecture-sdk': join(sdk, 'index.ts'), '@yataverse/architecture-data': archive },
    bundle: true, platform: 'browser', format: 'iife', target: ['es2022'],
    jsx: 'automatic', minify: true, legalComments: 'inline',
    define: { 'process.env.NODE_ENV': '"production"' }, write: false,
  });
  const css = await fs.readFile(join(import.meta.dirname, 'dashboard.css'), 'utf8');
  const script = outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const html = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; img-src data:">
<title>Yataverse 設計と保存</title><style>${css}</style></head>
<body><div id="app"></div><noscript>この閲覧画面には JavaScript が必要です。</noscript><script>${script}</script></body></html>`;
  await fs.writeFile(join(output, 'index.html'), html);
  console.log(JSON.stringify({ path: join(output, 'index.html'), rows: store.count(), revision, types: Object.keys(model.objectTypes).length }));
} finally {
  await server.close();
}
