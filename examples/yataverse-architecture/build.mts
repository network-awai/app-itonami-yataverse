import * as fs from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { generateClientSdkVersionTwoPointZero, type WireOntologyDefinition } from '@osdk/generator';
import { verifyOntologySnapshot } from '../../src/ontology.mjs';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { OntologyStore } from '../../src/osdk/store.mts';
import { revision } from './catalog.mts';
import { buildCatalogSnapshot, catalogRows, model } from './snapshot.mts';

const output = resolve(process.argv[2] || '.agent-output/yataverse-architecture');
const readbackCar = process.argv[3];
const local = buildCatalogSnapshot();
const car = readbackCar ? await fs.readFile(readbackCar) : local.carBytes;
const snapshot = verifyOntologySnapshot(car, { expectedBasisCid: local.basisCid });
await fs.mkdir(output, { recursive: true });
await fs.writeFile(join(output, 'yataverse-architecture.car'), car);
const workspace = await fs.mkdtemp(join(output, 'build-'));
const storeDir = join(workspace, 'store');
const store = new OntologyStore(model, storeDir);
store.replaceAll(catalogRows(snapshot));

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
  await fs.writeFile(archive, JSON.stringify({ ontology: metadata.ontology, objectTypes: metadata.objectTypes, objects, revision, basisCid: snapshot.basisCid, readback: Boolean(readbackCar) }));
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
  console.log(JSON.stringify({ path: join(output, 'index.html'), revision, basisCid: snapshot.basisCid, ...snapshot.stats }));
} finally {
  await server.close();
}
